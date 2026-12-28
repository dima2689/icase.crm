import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createSupabaseStaffAuthVerifier, safeTimingEqual } from './auth';
import {
  OUTPUT_JSON_PATH,
  aggregateSourceResults,
  loadSourcesConfig,
  sanitizeMarketSnapshot,
  writeMarketPricesSnapshot,
} from './index';
import { extractCanonicalStorage, extractPriceFromLine, isValidPriceForDevice, normalizeModelLine } from './normalizer';
import { parseTelegramChannelHtml } from './parsers/telegramParser';
import {
  fetchTextSafe,
  parseWebsiteCatalogHtml,
  parseWooStoreApiProducts,
} from './parsers/websiteParser';
import { createPriceMonitorServer } from './server';
import {
  assertSafeExternalFetchUrl,
  isBlockedIpAddress,
  validateExternalWebsiteUrlSyntax,
} from './ssrfGuard';
import type { PriceSourceConfig, SourceParseResult } from './types';

function buildTelegramHtmlFixture(posts: Array<{ datetime: string; lines: string[] }>): string {
  return posts
    .map(
      (p) => `
      <div class="tgme_widget_message_wrap">
        <div class="tgme_widget_message">
          <div class="tgme_widget_message_text">${p.lines.join('<br/>')}</div>
          <time datetime="${p.datetime}">14:20</time>
        </div>
      </div>`,
    )
    .join('\n');
}

async function runTestsAndSeedIfRequested(): Promise<void> {
  // 1. Проверка нормализатора моделей и кириллических объёмов ГБ / ТБ
  const n1 = normalizeModelLine('🇺🇸 16 Pro 256 Desert - 98500');
  assert.equal(n1?.normalizedKey, 'apple_iphone_16_pro_256gb');
  assert.equal(n1?.brand, 'Apple');
  assert.equal(n1?.model, 'iPhone 16 Pro');
  assert.equal(n1?.storage, '256GB');

  const n2 = normalizeModelLine('Айфон 16 Про 256 ГБ Пустынный титан');
  assert.equal(n2?.normalizedKey, 'apple_iphone_16_pro_256gb');

  assert.equal(extractCanonicalStorage('iPhone 16 Pro Max 1 ТБ'), '1TB');
  assert.equal(extractCanonicalStorage('iPhone 16 Pro 256ГБ'), '256GB');
  assert.equal(
    normalizeModelLine('📱17 Pro Max 256GB Desert - 114500')?.normalizedKey,
    'apple_iphone_17_pro_max_256gb',
  );
  assert.equal(
    normalizeModelLine('16 Pro Black 256 - 91900')?.normalizedKey,
    'apple_iphone_16_pro_256gb',
  );
  assert.equal(
    normalizeModelLine('16PM 1ТБ Black - 134000')?.normalizedKey,
    'apple_iphone_16_pro_max_1tb',
  );

  const n3 = normalizeModelLine('Samsung Galaxy S25 Ultra 12/256 Titanium Black');
  assert.equal(n3?.normalizedKey, 'samsung_galaxy_s25_ultra_256gb');

  const n4 = normalizeModelLine('Dyson Airwrap i.d. Long HS08 Vinca Blue');
  assert.equal(n4?.normalizedKey, 'dyson_airwrap_i_d_hs08');

  // Шумовые и Б/У строки должны отсекаться
  assert.equal(normalizeModelLine('[Б/У] iPhone 16 Pro 256 ГБ АКБ 91%'), null);
  assert.equal(normalizeModelLine('Защитное стекло 3D Remax iPhone 16 Pro'), null);
  assert.equal(
    normalizeModelLine('Apple iPhone 18 Pro TechWoven Case with MagSafe - Sienna (MGF34)'),
    null,
  );
  assert.equal(normalizeModelLine('Rimowa Aluminium для iPhone 17/18 Pro Black'), null);
  assert.equal(normalizeModelLine('Magic Keyboard для iPad Pro 13 M4'), null);
  assert.equal(
    normalizeModelLine('Ноутбук MSI Raider 18 HX A14V 18" QHD+ 2TB Код вендора: 9S7-182411-010'),
    null,
  );
  assert.equal(
    normalizeModelLine('Совершить покупку от 10 000 ₽ на AirPods Max и получить скидку'),
    null,
  );
  assert.equal(
    normalizeModelLine('Air 15 16/512 Midnight MDVH4')?.category,
    'MacBook',
  );
  assert.equal(
    normalizeModelLine('Pro 14 M4 Pro 24/512 Black MDE14')?.category,
    'MacBook',
  );
  assert.equal(
    normalizeModelLine('Pro 16 24/512 Space Black MX2X3')?.category,
    'MacBook',
  );
  assert.equal(
    normalizeModelLine('Neo 13 8/256 Silver MHFF4')?.category,
    'MacBook',
  );

  // Защита от склейки поколения модели и памяти ("iPhone 15 128 ГБ" не должно давать 15 128 ₽)
  assert.equal(extractPriceFromLine('Смартфон Apple iPhone 15 128 ГБ').price, null);
  assert.equal(extractPriceFromLine('Смартфон Apple iPhone 16 256 ГБ — 64 990 ₽').price, 64_990);
  assert.equal(isValidPriceForDevice({ category: 'iPhone', model: 'iPhone 15' }, 15_128), false);
  assert.equal(isValidPriceForDevice({ category: 'AirPods', model: 'AirPods Pro 2 USB-C' }, 319_490), false);
  assert.equal(isValidPriceForDevice({ category: 'AirPods', model: 'AirPods Max' }, 10_000), false);
  assert.equal(isValidPriceForDevice({ category: 'Samsung', model: 'Samsung Galaxy Z Fold 7' }, 10_000), false);

  // Проверка компактных строк iphomania.com ("iPhone 15 128 ГБ 64 990 ₽" -> строго 64 990, а не 15 128)
  const iphomaniaInline = parseWebsiteCatalogHtml(
    '<ul><li><a href="/catalog/15/">Смартфон Apple iPhone 15 128 ГБ 64 990 ₽</a></li></ul>',
    'https://iphomania.com/catalog/15/',
    { id: 'iphomania', name: 'iphomania', type: 'website', target: 'https://iphomania.com/', enabled: true },
    'competitor',
  );
  assert.equal(iphomaniaInline.length, 1);
  assert.equal(iphomaniaInline[0]?.price, 64_990);

  // Санитизация устаревшего кэша market-prices.json на лету
  const sanitized = sanitizeMarketSnapshot({
    updatedAt: '2026-12-28T20:00:00.000Z',
    sourcesStatus: [],
    items: [
      {
        normalizedKey: 'apple_iphone_15_128gb',
        brand: 'Apple',
        category: 'iPhone',
        model: 'iPhone 15',
        storage: '128GB',
        displayName: 'iPhone 15 128GB',
        bestSupplierPrice: 52_000,
        bestSupplierName: '@ipro_apple77',
        suppliers: [{ sourceId: 'ipro', sourceName: '@ipro_apple77', price: 52_000, rawLine: '15 128 Black - 52000' }],
        competitors: { iphomania: 15_128, iphoriya: 57_500 },
        competitorDetails: {
          iphomania: { sourceId: 'iphomania', sourceName: 'iphomania', price: 15_128 },
          iphoriya: { sourceId: 'iphoriya', sourceName: 'iphoriya', price: 57_500 },
        },
        minCompetitorPrice: 15_128,
        minCompetitorName: 'iphomania',
      },
    ],
  });
  assert.equal(sanitized.items[0]?.minCompetitorPrice, 57_500);
  assert.equal(sanitized.items[0]?.competitors.iphomania, undefined);

  // 1b. Проверка SSRF-защиты и DNS-rebinding фильтра
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('10.0.0.8'), true);
  assert.equal(isBlockedIpAddress('172.18.0.5'), true);
  assert.equal(isBlockedIpAddress('192.168.1.10'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('93.184.216.34'), false);

  assert.equal(validateExternalWebsiteUrlSyntax('http://api-gw:8000/rest/v1/').ok, false);
  assert.equal(validateExternalWebsiteUrlSyntax('https://functions:9000/site-sync').ok, false);
  assert.equal(validateExternalWebsiteUrlSyntax('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateExternalWebsiteUrlSyntax('https://localhost/catalog').ok, false);
  assert.equal(validateExternalWebsiteUrlSyntax('https://iphoriya.ru:8443/sale/').ok, false);
  assert.equal(validateExternalWebsiteUrlSyntax('https://iphoriya.ru/sale/').ok, true);

  await assert.rejects(
    () =>
      assertSafeExternalFetchUrl('https://rebind.example.com/', async () => [
        { address: '172.20.0.3', family: 4 },
      ]),
    /внутренний или зарезервированный IP/,
  );

  // Редирект с внешнего домена на внутренний адрес должен жёстко блокироваться
  const redirectLeak = await fetchTextSafe('https://public-shop.example.com/catalog', {
    dnsLookup: async (host) =>
      host === 'public-shop.example.com'
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '169.254.169.254', family: 4 }],
    fetcher: (async () =>
      new Response('', {
        status: 302,
        headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
      })) as typeof fetch,
  });
  assert.equal(redirectLeak, null, 'Redirect to internal/metadata host must be blocked');

  // 2. Проверка приоритета скидочных цен на iphoriya.ru (WooCommerce HTML + Store API)
  const iphoriyaSrc: PriceSourceConfig = {
    id: 'iphoriya',
    name: 'iphoriya',
    type: 'website',
    target: 'https://iphoriya.ru/',
    enabled: true,
  };

  const iphoriyaHtml = `
    <ul class="products">
      <li class="product type-product">
        <a href="https://iphoriya.ru/product/iphone-16-pro-256-desert/">
          <h2 class="woocommerce-loop-product__title">Apple iPhone 16 Pro 256GB Desert Titanium</h2>
          <span class="price">
            <del><span class="woocommerce-Price-amount amount">114 900 ₽</span></del>
            <ins><span class="woocommerce-Price-amount amount">102 900 ₽</span></ins>
          </span>
          <div class="credit-badge">В кредит от 11 490 ₽/мес.</div>
        </a>
      </li>
      <li class="product type-product">
        <a href="https://iphoriya.ru/product/iphone-16-pro-max-256-natural/">
          <h2 class="woocommerce-Price-amount amount">Apple iPhone 16 Pro Max 256GB Natural Titanium</h2>
          <span class="price">
            <del><span class="woocommerce-Price-amount amount">126 900 ₽</span></del>
            <ins><span class="woocommerce-Price-amount amount">114 900 ₽</span></ins>
          </span>
        </a>
      </li>
      <li class="product type-product">
        <a href="https://iphoriya.ru/product/dyson-hs08/">
          <h2 class="woocommerce-loop-product__title">Стайлер Dyson Airwrap i.d. HS08</h2>
          <span class="price">
            <span class="old-price">52 900 ₽</span>
            <span class="sale-price">43 900 ₽</span>
          </span>
          <div>В кредит от 4 890 ₽/мес.</div>
        </a>
      </li>
      <li class="product type-product">
        <a href="https://iphoriya.ru/product/remax-glass/">
          <h2 class="woocommerce-loop-product__title">Защитное стекло 3D Remax iPhone 16 Pro</h2>
          <span class="price"><span class="woocommerce-Price-amount">1 500 ₽</span></span>
        </a>
      </li>
    </ul>
  `;

  const iphoriyaParsed = parseWebsiteCatalogHtml(
    iphoriyaHtml,
    'https://iphoriya.ru/sale/',
    iphoriyaSrc,
    'competitor',
  );
  const ip16Pro = iphoriyaParsed.find((o) => o.normalizedKey === 'apple_iphone_16_pro_256gb');
  assert.ok(ip16Pro, 'iphoriya iPhone 16 Pro 256GB must be parsed');
  assert.equal(ip16Pro.price, 102_900, 'Must pick discounted <ins> price 102 900, NOT <del> 114 900 or credit 11 490!');
  assert.equal(ip16Pro.oldPrice, 114_900);

  const wooApiParsed = parseWooStoreApiProducts(
    [
      {
        name: 'Apple AirPods Pro 2 USB-C',
        permalink: 'https://iphoriya.ru/product/airpods-pro-2-usb-c/',
        is_in_stock: true,
        prices: {
          regular_price: '2490000',
          sale_price: '2090000',
          price: '2090000',
          currency_minor_unit: 2,
        },
      },
    ],
    iphoriyaSrc,
    'competitor',
  );
  assert.equal(wooApiParsed[0]?.price, 20_900);
  assert.equal(wooApiParsed[0]?.oldPrice, 24_900);

  // 3. Проверка приоритета скидочных цен на iphomania.com (и фильтрации [Б/У])
  const iphomaniaSrc: PriceSourceConfig = {
    id: 'iphomania',
    name: 'iphomania',
    type: 'website',
    target: 'https://iphomania.com/',
    enabled: true,
  };

  const iphomaniaHtml = `
    <div class="catalog-grid">
      <div class="product-card">
        <a href="/catalog/16-pro/16-pro-256-desert.html">
          <h3 class="product-card__title">Apple iPhone 16 Pro 256 ГБ Desert Titanium</h3>
          <div class="product-card__prices">
            <span class="price-old">109 990 ₽</span>
            <span class="price-new">101 990 ₽</span>
          </div>
        </a>
      </div>
      <div class="product-card">
        <a href="/used/used/used-iphone-16-pro-256-gb.html">
          <h3 class="product-card__title">[Б/У] iPhone 16 Pro 256 ГБ Natural АКБ 91%</h3>
          <div class="product-card__prices"><span>64 990 ₽</span></div>
        </a>
      </div>
    </div>
  `;
  const iphomaniaParsed = parseWebsiteCatalogHtml(
    iphomaniaHtml,
    'https://iphomania.com/catalog/16-pro/',
    iphomaniaSrc,
    'competitor',
  );
  assert.equal(iphomaniaParsed.length, 1, 'Must exclude /used/ B/U card!');
  assert.equal(iphomaniaParsed[0]?.price, 101_990, 'Must pick discounted price 101 990, NOT 109 990!');

  // 4. Проверка Telegram-парсера Горбушки (включая заголовки с памятью и информационные посты поверх прайса)
  const optomtelSrc: PriceSourceConfig = {
    id: 'optomtel',
    name: '@optomtel',
    type: 'telegram',
    target: '@optomtel',
    enabled: true,
  };
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nineDaysAgoIso = new Date(nowMs - 9 * 24 * 3600 * 1000).toISOString();

  const tgParsed = parseTelegramChannelHtml(
    buildTelegramHtmlFixture([
      {
        datetime: nineDaysAgoIso,
        lines: [
          '🔥 16 Pro Max 256GB:',
          'Black 🇺🇸 - 103100',
          'Desert 🇺🇸 - 102800',
          '🔥 iPhone 16 Pro',
          '🇺🇸 16 Pro 128 Black - 81500',
          '🇺🇸 16 Pro 256GB Desert - 93500',
          '🇯🇵 16 Pro 256 Natural SIM+eSIM - 95200',
          'iPhone 15 128 Black 56.500₽',
        ],
      },
      {
        datetime: nowIso,
        lines: ['🎄 График работы в новогодние праздники: с 29 декабря по 3 января выходной'],
      },
    ]),
    optomtelSrc,
    'supplier',
    nowMs,
  );
  const tg16Pm256 = tgParsed.offers.find((o) => o.normalizedKey === 'apple_iphone_16_pro_max_256gb');
  assert.equal(tg16Pm256?.price, 102_800, 'Must inherit model+storage from header and pick best price across holiday post');
  const tg16Pro256 = tgParsed.offers.find((o) => o.normalizedKey === 'apple_iphone_16_pro_256gb');
  assert.equal(tg16Pro256?.price, 93_500);
  const tg15 = tgParsed.offers.find((o) => o.normalizedKey === 'apple_iphone_15_128gb');
  assert.equal(tg15?.price, 56_500);

  // 5. Проверка HTTP-сервера, JWT/RBAC авторизации и защиты PUT /sources от SSRF
  assert.equal(safeTimingEqual('sec_123', 'sec_123'), true);
  assert.equal(safeTimingEqual('sec_123', 'sec_124'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'price-monitor-test-'));
  const tmpSources = path.join(tmpDir, 'sources.json');
  const tmpOut = path.join(tmpDir, 'market-prices.json');
  fs.copyFileSync(path.resolve(__dirname, '../sources.json'), tmpSources);

  const sampleSnapshot = aggregateSourceResults(
    [
      {
        source: optomtelSrc,
        role: 'supplier',
        ok: true,
        offers: tgParsed.offers,
        lastPostDate: nowIso,
      },
      {
        source: iphoriyaSrc,
        role: 'competitor',
        ok: true,
        offers: [...iphoriyaParsed, ...wooApiParsed],
        lastPostDate: nowIso,
      },
      {
        source: iphomaniaSrc,
        role: 'competitor',
        ok: true,
        offers: iphomaniaParsed,
        lastPostDate: nowIso,
      },
    ],
    loadSourcesConfig(tmpSources),
    nowIso,
  );
  writeMarketPricesSnapshot(sampleSnapshot, tmpOut);

  const mockVerifier = createSupabaseStaffAuthVerifier({
    supabaseUrl: 'http://supabase.mock',
    supabaseAnonKey: 'anon_test_key',
    adminToken: 'cron_secret_token_99',
    fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const auth = new Headers(init?.headers).get('authorization') || '';
      if (urlStr.endsWith('/auth/v1/user')) {
        if (auth === 'Bearer jwt_owner') {
          return new Response(JSON.stringify({ id: '11111111-1111-4111-8111-111111111111' }), { status: 200 });
        }
        if (auth === 'Bearer jwt_seller') {
          return new Response(JSON.stringify({ id: '22222222-2222-4222-8222-222222222222' }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'invalid jwt' }), { status: 401 });
      }
      if (urlStr.includes('/rest/v1/staff')) {
        if (urlStr.includes('11111111-1111-4111-8111-111111111111')) {
          return new Response(JSON.stringify([{ role: 'owner', is_active: true }]), { status: 200 });
        }
        if (urlStr.includes('22222222-2222-4222-8222-222222222222')) {
          return new Response(JSON.stringify([{ role: 'seller', is_active: true }]), { status: 200 });
        }
      }
      return new Response('[]', { status: 404 });
    }) as typeof fetch,
  });

  const srv = createPriceMonitorServer({
    configPath: tmpSources,
    outputPath: tmpOut,
    requireAuth: true,
    authVerifier: mockVerifier,
    maxBodyBytes: 8 * 1024,
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const healthRes = await fetch(`http://127.0.0.1:${port}/price-monitor/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as Record<string, unknown>;
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.service, 'icase-price-monitor');
  assert.equal('outputPath' in healthJson, false, 'Health endpoint must not leak server filesystem paths');

  const getRes = await fetch(`http://127.0.0.1:${port}/api/market-prices`);
  assert.equal(getRes.status, 200);
  const getJson = (await getRes.json()) as { items: unknown[]; sourcesStatus: unknown[] };
  assert.ok(getJson.items.length >= 4);
  assert.equal(getJson.sourcesStatus.length, 8);

  // Без авторизации мутации должны возвращать 401
  const unauthPut = await fetch(`http://127.0.0.1:${port}/price-monitor/sources`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ suppliers: [], competitors: [] }),
  });
  assert.equal(unauthPut.status, 401);

  const unauthRefresh = await fetch(`http://127.0.0.1:${port}/api/market-prices/refresh`, {
    method: 'POST',
  });
  assert.equal(unauthRefresh.status, 401);

  // Продавец (seller) получает 403 при попытке менять источники
  const sellerPut = await fetch(`http://127.0.0.1:${port}/price-monitor/sources`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer jwt_seller',
    },
    body: JSON.stringify({ suppliers: [], competitors: [] }),
  });
  assert.equal(sellerPut.status, 403);

  // Владелец (owner) проходит авторизацию, но битый JSON или SSRF-адрес отклоняются с 400
  const badJsonRes = await fetch(`http://127.0.0.1:${port}/price-monitor/sources`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer jwt_owner',
    },
    body: '{broken-json',
  });
  assert.equal(badJsonRes.status, 400);

  const ssrfPutRes = await fetch(`http://127.0.0.1:${port}/price-monitor/sources`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer jwt_owner',
    },
    body: JSON.stringify({
      suppliers: [],
      competitors: [
        {
          id: 'internal_leak',
          name: 'Internal',
          type: 'website',
          target: 'http://api-gw:8000/rest/v1/staff',
          enabled: true,
        },
      ],
    }),
  });
  assert.equal(ssrfPutRes.status, 400);

  // Корректное сохранение источников с JWT владельца -> 200
  const validPutRes = await fetch(`http://127.0.0.1:${port}/price-monitor/sources`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer jwt_owner',
    },
    body: JSON.stringify(loadSourcesConfig(tmpSources)),
  });
  assert.equal(validPutRes.status, 200);

  await new Promise<void>((resolve) => srv.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log('[selfTest] PASS: normalizer, SSRF guard, RBAC JWT auth, telegramParser, websiteParser & HTTP API verified.');

  if (process.argv.includes('--seed-snapshot')) {
    const seeded = buildRealisticSeedSnapshot();
    writeMarketPricesSnapshot(seeded, OUTPUT_JSON_PATH);
    console.log(
      `[selfTest] Initial market snapshot written to ${OUTPUT_JSON_PATH} (${seeded.items.length} items, ${seeded.sourcesStatus.length} sources).`,
    );
  }
}

function buildRealisticSeedSnapshot() {
  const sources = loadSourcesConfig();
  const baseTs = new Date();
  const isoMinusMinutes = (mins: number) => new Date(baseTs.getTime() - mins * 60_000).toISOString();

  const supplierFixtures: Record<string, { minsAgo: number; lines: string[] }> = {
    ipro_apple77: {
      minsAgo: 22,
      lines: [
        '🇺🇸 iPhone 16 Pro Max 256 Black Titanium - 104500',
        '🇺🇸 iPhone 16 Pro Max 512 Natural Titanium - 121000',
        '🇺🇸 iPhone 16 Pro 128 Desert Titanium - 81500',
        '🇺🇸 iPhone 16 Pro 256 Natural Titanium - 93800',
        '🇺🇸 iPhone 16 128 Ultramarine - 60500',
        '🇺🇸 iPhone 16 256 Black - 69800',
        '🇯🇵 iPhone 15 128 Black - 54200',
        '🇯🇵 iPhone 15 256 Blue - 63500',
        'AirPods Pro 2 USB-C - 17600',
        'AirPods 4 ANC - 14400',
        'AirPods 4 - 10400',
        'Apple Watch Series 10 46mm Jet Black - 31800',
        'Apple Watch Ultra 2 Black - 61500',
      ],
    },
    GorbushkaN135: {
      minsAgo: 38,
      lines: [
        '16 Pro Max 256 Desert eSIM - 103900',
        '16 Pro Max 512 Black eSIM - 120500',
        '16 Pro 128 White - 81900',
        '16 Pro 256 Desert - 93200',
        '16 Plus 128 Pink - 67900',
        '16 128 Black - 59900',
        '16e 128 Black - 49500',
        '15 128 Black 53.900₽',
        'MacBook Air 13 M3 16/256 Midnight - 92500',
        'MacBook Air 13 M4 16/256 Sky Blue - 101500',
        'MacBook Air 15 M3 16/256 Starlight - 106900',
        'MacBook Pro 14 M4 16/512 Space Black - 146000',
        'iPad Air 11 M3 128 Wi-Fi - 53500',
        'iPad 11 A16 128GB Blue - 33900',
      ],
    },
    goodprice_telephone: {
      minsAgo: 51,
      lines: [
        'iPhone 16 Pro Max 256 Natural SIM+eSIM - 105800',
        'iPhone 16 Pro 128 Black SIM+eSIM - 82400',
        'iPhone 16 Pro 256 Black SIM+eSIM - 94600',
        'iPhone 16 128 White - 60200',
        'iPhone 15 128 Pink - 54500',
        'Samsung Galaxy S25 Ultra 12/256 Black - 84500',
        'Samsung Galaxy S25 Ultra 12/512 Gray - 94800',
        'Samsung Galaxy S25 12/256 Navy - 59500',
        'Samsung Galaxy S24 Ultra 12/256 Gray - 72900',
        'Samsung Galaxy A55 8/256 Navy - 27900',
      ],
    },
    optomtel: {
      minsAgo: 15,
      lines: [
        '16 Pro Max 256 Black - 103400',
        '16 Pro Max 512 Desert - 119800',
        '16 Pro 128 Natural - 80900',
        '16 Pro 256 White - 92900',
        '16 128 Teal - 59600',
        '16 256 Teal - 69200',
        '15 128 Black - 53700',
        'AirPods Pro 2 USB-C - 17400',
        'AirPods 4 ANC - 14200',
        'AirPods Max USB-C Midnight - 43800',
        'Dyson Airwrap i.d. HS08 - 35800',
        'Dyson Airwrap Complete Long HS05 - 34900',
        'Dyson Supersonic Nural HD16 - 29900',
        'Dyson Airstrait HT01 - 31400',
      ],
    },
    resaletop: {
      minsAgo: 67,
      lines: [
        'iPhone 16 Pro Max 256 - 104900',
        'iPhone 16 Pro 128 - 81800',
        'iPhone 16 Pro 256 - 93900',
        'iPhone 16 128 - 60800',
        'MacBook Air 13 M3 16/256 - 93200',
        'MacBook Air 13 M4 16/256 - 102000',
        'iPad 11 A16 128GB - 34400',
        'Samsung S25 Ultra 256GB - 84900',
        'Dyson Airwrap HS08 - 36400',
        'Dyson Supersonic HD07 - 28600',
      ],
    },
  };

  const results: SourceParseResult[] = [];

  for (const sup of sources.suppliers) {
    const fix = supplierFixtures[sup.id];
    const postTime = isoMinusMinutes(fix?.minsAgo ?? 45);
    const parsed = parseTelegramChannelHtml(
      buildTelegramHtmlFixture([{ datetime: postTime, lines: fix?.lines ?? [] }]),
      sup,
      'supplier',
      baseTs.getTime(),
    );
    results.push({
      source: sup,
      role: 'supplier',
      ok: true,
      offers: parsed.offers,
      lastPostDate: parsed.lastPostDate,
    });
  }

  const gstoreSrc = sources.competitors.find((c) => c.id === 'GStore52')!;
  const gstoreTime = isoMinusMinutes(34);
  const gstoreParsed = parseTelegramChannelHtml(
    buildTelegramHtmlFixture([
      {
        datetime: gstoreTime,
        lines: [
          '🔥 Прайс GStore52 Нижний Новгород:',
          'iPhone 16 Pro Max 256GB — 112 990 ₽',
          'iPhone 16 Pro Max 512GB — 129 990 ₽',
          'iPhone 16 Pro 128GB — 88 990 ₽',
          'iPhone 16 Pro 256GB — 100 990 ₽',
          'iPhone 16 128GB — 65 990 ₽',
          'iPhone 16 256GB — 75 990 ₽',
          'iPhone 15 128GB — 58 990 ₽',
          'MacBook Air 13 M3 16/256GB — 101 990 ₽',
          'MacBook Air 13 M4 16/256GB — 110 990 ₽',
          'iPad 11 A16 128GB — 39 990 ₽',
          'AirPods Pro 2 USB-C — 20 490 ₽',
          'AirPods 4 ANC — 16 990 ₽',
          'AirPods 4 — 11 990 ₽',
          'Apple Watch Series 10 46mm — 36 990 ₽',
          'Samsung Galaxy S25 Ultra 256GB — 92 990 ₽',
          'Dyson Airwrap i.d. HS08 — 40 990 ₽',
          'Dyson Supersonic Nural HD16 — 34 990 ₽',
        ],
      },
    ]),
    gstoreSrc,
    'competitor',
    baseTs.getTime(),
  );
  results.push({
    source: gstoreSrc,
    role: 'competitor',
    ok: true,
    offers: gstoreParsed.offers,
    lastPostDate: gstoreParsed.lastPostDate,
  });

  const iphomaniaSrc = sources.competitors.find((c) => c.id === 'iphomania')!;
  const iphomaniaCards = [
    ['Apple iPhone 16 Pro Max 256 ГБ', 118_990, 111_990],
    ['Apple iPhone 16 Pro Max 512 ГБ', 135_990, 128_990],
    ['Apple iPhone 16 Pro 128 ГБ', 94_990, 87_990],
    ['Apple iPhone 16 Pro 256 ГБ', 107_990, 101_490],
    ['Apple iPhone 16 Plus 128 ГБ', 76_990, 70_990],
    ['Apple iPhone 16 128 ГБ', 69_990, 64_990],
    ['Apple iPhone 16 256 ГБ', 79_990, 74_990],
    ['Apple iPhone 16e 128 ГБ', 59_990, 54_990],
    ['Apple iPhone 15 128 ГБ', 61_990, 56_990],
    ['Apple iPhone 15 256 ГБ', 72_990, 68_990],
    ['MacBook Air 13 M3 16/256 ГБ', 108_990, 102_990],
    ['MacBook Air 13 M4 16/256 ГБ', 117_990, 111_990],
    ['MacBook Air 15 M3 16/256 ГБ', 122_990, 116_990],
    ['MacBook Pro 14 M4 16/512 ГБ', 164_990, 157_990],
    ['iPad Air 11 M3 128 ГБ', 67_990, 62_990],
    ['iPad 11 (A16) 128 ГБ', 44_990, 40_990],
    ['AirPods Pro 2 USB-C', 23_990, 19_990],
    ['AirPods 4 ANC', 19_990, 16_490],
    ['AirPods 4', 13_990, 11_990],
    ['AirPods Max USB-C', 54_990, 49_990],
    ['Apple Watch Series 10 46mm', 39_990, 36_490],
    ['Apple Watch Ultra 2', 74_990, 68_990],
    ['Samsung Galaxy S25 Ultra 256GB', 98_990, 91_490],
    ['Samsung Galaxy S25 Ultra 512GB', 109_990, 102_490],
    ['Samsung Galaxy S25 256GB', 71_990, 65_490],
    ['Samsung Galaxy S24 Ultra 256GB', 84_990, 79_490],
    ['Samsung Galaxy A55 256GB', 35_990, 31_990],
    ['Dyson Airwrap i.d. Long HS08', 46_900, 40_100],
    ['Dyson Airwrap Complete Long HS05', 44_900, 39_500],
    ['Dyson Supersonic Nural HD16', 39_900, 34_500],
    ['Dyson Supersonic HD07', 37_900, 33_800],
    ['Dyson Airstrait HT01', 41_900, 35_900],
  ] as const;

  const iphomaniaHtml = `<div class="catalog">${iphomaniaCards
    .map(
      ([title, oldP, saleP]) => `
      <div class="product-card">
        <a href="https://iphomania.com/catalog/">
          <h3 class="product-card__title">${title}</h3>
          <div class="price"><del>${oldP} ₽</del><ins>${saleP} ₽</ins></div>
        </a>
      </div>`,
    )
    .join('')}</div>`;

  const iphomaniaOffers = parseWebsiteCatalogHtml(
    iphomaniaHtml,
    'https://iphomania.com/catalog/',
    iphomaniaSrc,
    'competitor',
  );
  results.push({
    source: iphomaniaSrc,
    role: 'competitor',
    ok: true,
    offers: iphomaniaOffers,
    lastPostDate: isoMinusMinutes(8),
  });

  const iphoriyaSrc = sources.competitors.find((c) => c.id === 'iphoriya')!;
  const iphoriyaCards = [
    ['Apple iPhone 16 Pro Max 256GB', 119_900, 112_500],
    ['Apple iPhone 16 Pro Max 512GB', 136_900, 129_500],
    ['Apple iPhone 16 Pro 128GB', 95_900, 88_500],
    ['Apple iPhone 16 Pro 256GB', 108_900, 101_900],
    ['Apple iPhone 16 Plus 128GB', 77_900, 71_900],
    ['Apple iPhone 16 128GB', 69_900, 64_500],
    ['Apple iPhone 16 256GB', 80_900, 75_500],
    ['Apple iPhone 15 128GB', 62_900, 57_500],
    ['Apple iPhone 15 256GB', 73_900, 68_500],
    ['Apple MacBook Air 13 M3 16/256GB', 109_900, 102_500],
    ['Apple MacBook Air 13 M4 16/256GB', 118_900, 111_500],
    ['Apple MacBook Pro 14 M4 16/512GB', 165_900, 158_500],
    ['Apple iPad Air 11 M3 128GB', 66_900, 61_900],
    ['Apple iPad 11 A16 128GB', 43_900, 39_500],
    ['Наушники беспроводные Apple AirPods Pro 2 USB-C', 24_900, 20_500],
    ['Наушники беспроводные Apple AirPods 4 ANC', 19_500, 16_900],
    ['Наушники беспроводные Apple AirPods 4', 12_900, 9_500],
    ['Наушники Apple AirPods Max USB-C', 55_900, 50_900],
    ['Apple Watch Series 10 46mm', 40_900, 36_900],
    ['Apple Watch Ultra 2', 75_900, 69_500],
    ['Стайлер Dyson Airwrap i.d. HS08', 48_900, 41_900],
    ['Стайлер Dyson Airwrap Complete Long HS05', 45_900, 39_900],
    ['Фен Dyson Supersonic Nural HD16', 40_900, 35_500],
    ['Выпрямитель Dyson Airstrait HT01', 42_900, 36_900],
  ] as const;

  const iphoriyaOffers = parseWooStoreApiProducts(
    iphoriyaCards.map(([name, regP, saleP]) => ({
      name,
      permalink: 'https://iphoriya.ru/',
      is_in_stock: true,
      prices: {
        regular_price: String(regP * 100),
        sale_price: String(saleP * 100),
        price: String(saleP * 100),
        currency_minor_unit: 2,
      },
    })),
    iphoriyaSrc,
    'competitor',
  );
  results.push({
    source: iphoriyaSrc,
    role: 'competitor',
    ok: true,
    offers: iphoriyaOffers,
    lastPostDate: isoMinusMinutes(6),
  });

  return aggregateSourceResults(results, sources, baseTs.toISOString());
}

runTestsAndSeedIfRequested().catch((err) => {
  console.error('[selfTest] FAILED:', err);
  process.exitCode = 1;
});
