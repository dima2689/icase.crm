import { JSDOM } from 'jsdom';
import {
  MAX_VALID_DEVICE_PRICE_RUB,
  MIN_VALID_DEVICE_PRICE_RUB,
  isExcludedNoiseLine,
  isValidPriceForDevice,
  normalizeModelLine,
  stripNonPriceNumbersFromText,
} from '../normalizer';
import { assertSafeExternalFetchUrl, type DnsLookupAllFn } from '../ssrfGuard';
import type {
  NormalizedDeviceIdentity,
  PriceSourceConfig,
  RawParsedOffer,
  SourceParseResult,
  SourceRole,
} from '../types';

const DEFAULT_BROWSER_UA =
  process.env.PRICE_MONITOR_USER_AGENT ||
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const REQUEST_TIMEOUT_MS = Math.max(
  3_000,
  Number(process.env.PRICE_MONITOR_HTTP_TIMEOUT_MS || 12_000),
);
const MAX_EXTERNAL_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_SAFE_REDIRECTS = 3;

const IPHORIYA_PATHS: readonly string[] = [
  '/sale/',
  '/product-category/iphone/',
  '/product-category/iphone/iphone-17-pro-max/',
  '/product-category/iphone/iphone-17-pro/',
  '/product-category/iphone/iphone-17/',
  '/product-category/iphone/iphone-16-pro-max/',
  '/product-category/iphone/iphone-16-pro/',
  '/product-category/iphone/iphone-16/',
  '/product-category/iphone/iphone-15/',
  '/product-category/ipad/',
  '/product-category/mac/',
  '/product-category/watch/',
  '/product-category/airpods/',
  '/product-category/samsung/',
  '/product-category/dyson/',
  '/product-category/audio/',
  '/product-category/gadget/',
];

const IPHOMANIA_PATHS: readonly string[] = [
  '/',
  '/catalog/iphone/',
  '/catalog/17-pro-max/',
  '/catalog/17-pro/',
  '/catalog/17/',
  '/catalog/16-pro-max/',
  '/catalog/16-pro/',
  '/catalog/16/',
  '/catalog/15/',
  '/catalog/ipad/',
  '/catalog/macbook/',
  '/catalog/watch/',
  '/catalog/airpods/',
  '/catalog/dyson/',
  '/catalog/samsung/',
  '/catalog/galaxy-buds/',
  '/catalog/naushniki/',
];

function extractValidRubNumbers(rawText: string): number[] {
  if (!rawText) return [];
  const withoutCredit = stripNonPriceNumbersFromText(
    rawText
      .replace(/в\s*кредит[\s\S]*?(?:мес\.?|$)/gi, ' ')
      .replace(/\d[\d\s.,]*₽?\s*\/\s*мес\.?/gi, ' ')
      .replace(/\d[\d\s.,]*балл\w*/gi, ' ')
      .replace(/скидка\s+\d[\d\s.,]*₽/gi, ' '),
  );

  const matches = withoutCredit.match(/[1-9]\d{0,2}(?:[\s\u00A0.,]\d{3})+|[1-9]\d{4,5}/g) ?? [];
  const results: number[] = [];
  for (const token of matches) {
    const num = Number(token.replace(/[\s\u00A0.,]/g, ''));
    if (
      Number.isFinite(num) &&
      num >= MIN_VALID_DEVICE_PRICE_RUB &&
      num <= MAX_VALID_DEVICE_PRICE_RUB
    ) {
      results.push(num);
    }
  }
  return results;
}

/**
 * Извлекает АКТУАЛЬНУЮ СКИДОЧНУЮ цену из карточки товара (игнорируя `<del>`, `<s>`, `.old-price`, зачёркнутые цены и кредит/мес).
 * Возвращает также `oldPrice`, если в карточке присутствовала старая зачёркнутая цена.
 */
export function extractDiscountedPriceFromCard(
  cardNode: Element,
  identity?: Pick<NormalizedDeviceIdentity, 'category' | 'model'>,
): { price: number | null; oldPrice: number | null } {
  const card = cardNode.cloneNode(true) as Element;
  const filterNums = (nums: number[]) =>
    identity ? nums.filter((n) => isValidPriceForDevice(identity, n)) : nums;

  card
    .querySelectorAll(
      '[class*="credit"], [class*="installment"], [class*="rassroch"], [class*="cashback"], [class*="bonus"]',
    )
    .forEach((el) => el.remove());

  // 1. Фиксируем старую (зачёркнутую) цену ДО удаления из DOM
  const oldPriceSelector =
    'del, s, strike, .old-price, .price-old, .price__old, .product-price__old, [class*="old-price"], [class*="old_price"], [class*="price-old"], [class*="crossed"], [style*="line-through"]';
  const oldPrices: number[] = [];
  card.querySelectorAll(oldPriceSelector).forEach((el) => {
    oldPrices.push(...filterNums(extractValidRubNumbers(el.textContent ?? '')));
  });
  const oldPrice = oldPrices.length > 0 ? Math.max(...oldPrices) : null;

  // Жёстко удаляем все зачёркнутые / старые цены из клона карточки
  card.querySelectorAll(oldPriceSelector).forEach((el) => el.remove());

  // 2. Приоритет №1: явные теги скидочной цены (<ins>, .sale-price, .new-price, .price--sale, .discount-price)
  const salePrioritySelector =
    'ins .woocommerce-Price-amount, ins, .sale-price, .price-new, .new-price, .price__new, .price--sale, .discount-price, .product-price__current, [class*="sale-price"], [class*="new-price"], [class*="current-price"]';
  const explicitSaleNumbers: number[] = [];
  card.querySelectorAll(salePrioritySelector).forEach((el) => {
    explicitSaleNumbers.push(...filterNums(extractValidRubNumbers(el.textContent ?? '')));
  });
  if (explicitSaleNumbers.length > 0) {
    return {
      price: Math.min(...explicitSaleNumbers),
      oldPrice,
    };
  }

  // 3. Приоритет №2: стандартные контейнеры цены после удаления <del>/<s>/.old-price
  const genericPriceSelector =
    '.woocommerce-Price-amount, .price, .product-price, .product-card__price, .catalog-card__price, [class*="price"]';
  const remainingPriceNumbers: number[] = [];
  card.querySelectorAll(genericPriceSelector).forEach((el) => {
    remainingPriceNumbers.push(...filterNums(extractValidRubNumbers(el.textContent ?? '')));
  });
  if (remainingPriceNumbers.length > 0) {
    return {
      price: Math.min(...remainingPriceNumbers),
      oldPrice,
    };
  }

  // 4. Резерв: если карточка компактная и цена записана прямо в тексте ссылки
  const fallbackNumbers = filterNums(extractValidRubNumbers(card.textContent ?? ''));
  if (fallbackNumbers.length > 0) {
    return {
      price: Math.min(...fallbackNumbers),
      oldPrice,
    };
  }

  return { price: null, oldPrice: null };
}

function registerOffer(
  byKey: Map<string, RawParsedOffer & NormalizedDeviceIdentity>,
  candidate: RawParsedOffer & NormalizedDeviceIdentity,
): void {
  if (!isValidPriceForDevice(candidate, candidate.price)) {
    return;
  }
  const cleanCandidate: RawParsedOffer & NormalizedDeviceIdentity = {
    ...candidate,
    oldPrice:
      candidate.oldPrice &&
      candidate.oldPrice > candidate.price &&
      isValidPriceForDevice(candidate, candidate.oldPrice)
        ? candidate.oldPrice
        : null,
  };
  const prev = byKey.get(cleanCandidate.normalizedKey);
  if (!prev || cleanCandidate.price < prev.price) {
    byKey.set(cleanCandidate.normalizedKey, cleanCandidate);
  }
}

/**
 * Разбирает HTML-страницу каталога сайта конкурента (`iphoriya.ru`, `iphomania.com` или произвольного магазина)
 * с обязательным приоритетом скидочных цен.
 */
export function parseWebsiteCatalogHtml(
  html: string,
  pageUrl: string,
  source: PriceSourceConfig,
  role: SourceRole,
): Array<RawParsedOffer & NormalizedDeviceIdentity> {
  // A detached fragment has no browsing context, script execution or resource loader.
  const document = JSDOM.fragment(html);
  const byKey = new Map<string, RawParsedOffer & NormalizedDeviceIdentity>();
  const nowIso = new Date().toISOString();

  // А) Извлечение из JSON-LD (Product / ItemList / AggregateOffer)
  document.querySelectorAll('script[type="application/ld+json"]').forEach((scriptEl) => {
    const rawJson = (scriptEl.textContent ?? '').trim();
    if (!rawJson) return;
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        const obj = node as Record<string, unknown>;
        if (Array.isArray(obj['@graph'])) queue.push(...obj['@graph']);
        if (Array.isArray(obj.itemListElement)) queue.push(...obj.itemListElement);
        if (obj.item && typeof obj.item === 'object') queue.push(obj.item);

        const nodeType = String(obj['@type'] ?? '');
        if (/product/i.test(nodeType) && typeof obj.name === 'string') {
          const name = obj.name.trim();
          if (isExcludedNoiseLine(name)) continue;
          const identity = normalizeModelLine(name);
          if (!identity) continue;

          const offersRaw = obj.offers;
          const offerList = Array.isArray(offersRaw)
            ? offersRaw
            : offersRaw && typeof offersRaw === 'object'
              ? [offersRaw]
              : [];
          const offerPrices: number[] = [];
          for (const off of offerList) {
            if (!off || typeof off !== 'object') continue;
            const o = off as Record<string, unknown>;
            for (const field of ['salePrice', 'lowPrice', 'price']) {
              const val = Number(String(o[field] ?? '').replace(/[^\d.]/g, ''));
              if (
                Number.isFinite(val) &&
                val >= MIN_VALID_DEVICE_PRICE_RUB &&
                val <= MAX_VALID_DEVICE_PRICE_RUB
              ) {
                offerPrices.push(Math.round(val));
              }
            }
          }
          if (offerPrices.length > 0) {
            registerOffer(byKey, {
              ...identity,
              sourceId: source.id,
              sourceName: source.name,
              sourceRole: role,
              rawTitle: name,
              price: Math.min(...offerPrices),
              url: typeof obj.url === 'string' ? obj.url : pageUrl,
              postedAt: nowIso,
            });
          }
        }
      }
    } catch {
      // игнорируем невалидный JSON-LD блок
    }
  });

  // Б) Карточки товаров WooCommerce (iphoriya.ru), 1С-Битрикс / кастомной сетки (iphomania.com) и общих витрин
  const cardSelector = [
    'li.product',
    '.type-product',
    '.wc-block-grid__product',
    '.product-card',
    '.catalog-card',
    '.catalog-item',
    '.product-item',
    '.js-product',
    '[data-product-id]',
    '[itemtype*="schema.org/Product"]',
  ].join(', ');

  document.querySelectorAll(cardSelector).forEach((cardEl) => {
    const linkHref = cardEl.querySelector('a[href]')?.getAttribute('href') || '';
    if (/\/used\/|\/repair\/|\/skupka/i.test(linkHref)) return;

    const titleText = (
      cardEl
        .querySelector(
          '.woocommerce-loop-product__title, .wc-block-grid__product-title, .product-card__title, .product-title, .catalog-item__title, [itemprop="name"], h2, h3, h4',
        )
        ?.textContent ||
      cardEl.querySelector('a[title]')?.getAttribute('title') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    if (!titleText || isExcludedNoiseLine(titleText)) return;
    const identity = normalizeModelLine(titleText);
    if (!identity) return;

    const { price, oldPrice } = extractDiscountedPriceFromCard(cardEl, identity);
    if (!price) return;

    let resolvedUrl = pageUrl;
    if (linkHref) {
      try {
        resolvedUrl = new URL(linkHref, pageUrl).toString();
      } catch {
        resolvedUrl = pageUrl;
      }
    }

    registerOffer(byKey, {
      ...identity,
      sourceId: source.id,
      sourceName: source.name,
      sourceRole: role,
      rawTitle: titleText,
      price,
      oldPrice,
      url: resolvedUrl,
      postedAt: nowIso,
    });
  });

  // В) Текстовые строки матриц объёмов памяти на страницах моделей iphomania.com
  document.querySelectorAll('li, p, tr, .variant-row, .model-price-row, a').forEach((rowEl) => {
    if (rowEl.children.length > 5) return;
    const href = rowEl.getAttribute('href') || rowEl.querySelector('a[href]')?.getAttribute('href') || '';
    if (/\/used\/|\/repair\/|\/skupka/i.test(href)) return;

    const clone = rowEl.cloneNode(true) as Element;
    clone.querySelectorAll('del, s, strike, .old-price, .price-old, [style*="line-through"]').forEach((el) => el.remove());
    const text = (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 10 || text.length > 160 || !/(?:₽|руб)/i.test(text)) return;
    if (isExcludedNoiseLine(text)) return;

    const identity = normalizeModelLine(text);
    if (!identity) return;

    const nums = extractValidRubNumbers(text).filter((n) => isValidPriceForDevice(identity, n));
    if (nums.length === 0) return;

    const activeDiscountedPrice = Math.min(...nums);
    registerOffer(byKey, {
      ...identity,
      sourceId: source.id,
      sourceName: source.name,
      sourceRole: role,
      rawTitle: text,
      price: activeDiscountedPrice,
      url: pageUrl,
      postedAt: nowIso,
    });
  });

  return Array.from(byKey.values());
}

interface WooStoreApiProduct {
  name?: string;
  permalink?: string;
  is_in_stock?: boolean;
  prices?: {
    price?: string;
    regular_price?: string;
    sale_price?: string;
    currency_minor_unit?: number;
  };
}

/**
 * Разбирает ответ публичного WooCommerce Store API (`/wp-json/wc/store/v1/products`) для `iphoriya.ru`
 * со строгим приоритетом `prices.sale_price` над `regular_price`.
 */
export function parseWooStoreApiProducts(
  payload: unknown,
  source: PriceSourceConfig,
  role: SourceRole,
): Array<RawParsedOffer & NormalizedDeviceIdentity> {
  if (!Array.isArray(payload)) return [];
  const byKey = new Map<string, RawParsedOffer & NormalizedDeviceIdentity>();
  const nowIso = new Date().toISOString();

  for (const raw of payload as WooStoreApiProduct[]) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.is_in_stock === false) continue;
    const name = String(raw.name ?? '').trim();
    if (!name || isExcludedNoiseLine(name)) continue;

    const identity = normalizeModelLine(name);
    if (!identity) continue;

    const minor = Number(raw.prices?.currency_minor_unit ?? 0);
    const divisor = minor > 0 ? 10 ** minor : 1;

    const parseMinor = (v?: string): number | null => {
      if (!v) return null;
      const num = Math.round(Number(v) / divisor);
      return Number.isFinite(num) &&
        num >= MIN_VALID_DEVICE_PRICE_RUB &&
        num <= MAX_VALID_DEVICE_PRICE_RUB
        ? num
        : null;
    };

    const salePrice = parseMinor(raw.prices?.sale_price);
    const currentPrice = parseMinor(raw.prices?.price);
    const regularPrice = parseMinor(raw.prices?.regular_price);

    const activePrice =
      salePrice && (!currentPrice || salePrice <= currentPrice)
        ? salePrice
        : (currentPrice ?? regularPrice);
    if (!activePrice) continue;

    registerOffer(byKey, {
      ...identity,
      sourceId: source.id,
      sourceName: source.name,
      sourceRole: role,
      rawTitle: name,
      price: activePrice,
      oldPrice: regularPrice && regularPrice > activePrice ? regularPrice : null,
      url: raw.permalink,
      postedAt: nowIso,
    });
  }

  return Array.from(byKey.values());
}

async function readResponseTextBounded(
  res: Response,
  maxBytes = MAX_EXTERNAL_RESPONSE_BYTES,
): Promise<string | null> {
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    return null;
  }
  if (!res.body) {
    const text = await res.text();
    return Buffer.byteLength(text, 'utf-8') <= maxBytes ? text : null;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf-8');
}

/**
 * Безопасная загрузка внешней веб-страницы с защитой от SSRF, проверкой каждого редиректа и лимитом памяти 4 МБ.
 */
export async function fetchTextSafe(
  rawUrl: string,
  options?: { fetcher?: typeof fetch; dnsLookup?: DnsLookupAllFn },
): Promise<string | null> {
  const fetcher = options?.fetcher ?? fetch;
  let currentUrl = rawUrl;

  try {
    for (let hop = 0; hop <= MAX_SAFE_REDIRECTS; hop += 1) {
      const safeUrl = await assertSafeExternalFetchUrl(currentUrl, options?.dnsLookup);
      const res = await fetcher(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': DEFAULT_BROWSER_UA,
          Accept: 'text/html,application/json,application/xhtml+xml,*/*;q=0.8',
          'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.7',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === MAX_SAFE_REDIRECTS) return null;
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      if (!res.ok) return null;
      return await readResponseTextBounded(res);
    }
    return null;
  } catch {
    return null;
  }
}

export async function parseWebsiteSource(
  source: PriceSourceConfig,
  role: SourceRole,
  options?: { fetcher?: typeof fetch; dnsLookup?: DnsLookupAllFn },
): Promise<SourceParseResult> {
  let validatedBaseUrl: URL;
  try {
    validatedBaseUrl = await assertSafeExternalFetchUrl(source.target, options?.dnsLookup);
  } catch (err) {
    return {
      source,
      role,
      ok: false,
      offers: [],
      error: err instanceof Error ? err.message : `Запрещённый или некорректный URL: ${source.target}`,
    };
  }

  const baseOrigin = validatedBaseUrl.origin;
  const host = validatedBaseUrl.hostname.toLowerCase();
  const mergedByKey = new Map<string, RawParsedOffer & NormalizedDeviceIdentity>();
  let anyResponseOk = false;

  try {
    // 1. Для WooCommerce-магазинов (включая iphoriya.ru) проверяем публичный Store REST API со скидочными ценами
    if (host.includes('iphoriya.ru') || !host.includes('iphomania.com')) {
      for (let page = 1; page <= 4; page += 1) {
        const apiUrl = `${baseOrigin}/wp-json/wc/store/v1/products?per_page=100&page=${page}`;
        const rawJson = await fetchTextSafe(apiUrl, options);
        if (!rawJson) break;
        try {
          const parsed = JSON.parse(rawJson) as unknown;
          if (!Array.isArray(parsed) || parsed.length === 0) break;
          anyResponseOk = true;
          for (const item of parseWooStoreApiProducts(parsed, source, role)) {
            registerOffer(mergedByKey, item);
          }
          if (parsed.length < 100) break;
        } catch {
          break;
        }
      }
    }

    // 2. Обход HTML-категорий каталога через Cheerio
    const pathsToScan: readonly string[] = host.includes('iphoriya.ru')
      ? IPHORIYA_PATHS
      : host.includes('iphomania.com')
        ? IPHOMANIA_PATHS
        : [validatedBaseUrl.pathname || '/'];

    const batchSize = 4;
    for (let i = 0; i < pathsToScan.length; i += batchSize) {
      const slice = pathsToScan.slice(i, i + batchSize);
      const htmlBatch = await Promise.all(
        slice.map(async (relPath) => {
          const fullUrl = new URL(relPath, baseOrigin).toString();
          const html = await fetchTextSafe(fullUrl, options);
          return { fullUrl, html };
        }),
      );

      for (const { fullUrl, html } of htmlBatch) {
        if (!html) continue;
        anyResponseOk = true;
        await new Promise<void>((resolve) => setImmediate(resolve));
        for (const offer of parseWebsiteCatalogHtml(html, fullUrl, source, role)) {
          registerOffer(mergedByKey, offer);
        }
      }
    }

    if (!anyResponseOk) {
      return {
        source,
        role,
        ok: false,
        offers: [],
        error: `Сайт ${baseOrigin} не ответил в течение 10 сек.`,
      };
    }

    return {
      source,
      role,
      ok: true,
      offers: Array.from(mergedByKey.values()),
      lastPostDate: new Date().toISOString(),
    };
  } catch (err) {
    return {
      source,
      role,
      ok: false,
      offers: [],
      error: err instanceof Error ? err.message : `Ошибка парсинга ${baseOrigin}`,
    };
  }
}
