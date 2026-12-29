import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  isExcludedNoiseLine,
  isValidPriceForDevice,
  normalizeModelLine,
} from './normalizer';
import {
  normalizeTelegramUsername,
  parseTelegramSource,
} from './parsers/telegramParser';
import { parseWebsiteSource } from './parsers/websiteParser';
import { validateExternalWebsiteUrlSyntax } from './ssrfGuard';
import type {
  CompetitorOfferDetail,
  MarketPricesSnapshot,
  NormalizedMarketItem,
  PriceSourceConfig,
  SourceParseResult,
  SourceRole,
  SourcesConfigFile,
  SourceStatusEntry,
  SupplierOfferEntry,
} from './types';

export const SERVICE_ROOT_DIR = path.resolve(__dirname, '..');
export const BUNDLED_SOURCES_CONFIG_PATH = path.resolve(SERVICE_ROOT_DIR, 'sources.json');
export const BUNDLED_OUTPUT_JSON_PATH = path.resolve(
  SERVICE_ROOT_DIR,
  '../../public/data/market-prices.json',
);

export const SOURCES_CONFIG_PATH = process.env.PRICE_MONITOR_SOURCES_PATH
  ? path.resolve(process.env.PRICE_MONITOR_SOURCES_PATH)
  : BUNDLED_SOURCES_CONFIG_PATH;

export const OUTPUT_JSON_PATH = process.env.PRICE_MONITOR_OUTPUT_PATH
  ? path.resolve(process.env.PRICE_MONITOR_OUTPUT_PATH)
  : BUNDLED_OUTPUT_JSON_PATH;

export const MIRROR_OUTPUT_JSON_PATH = process.env.PRICE_MONITOR_MIRROR_OUTPUT_PATH
  ? path.resolve(process.env.PRICE_MONITOR_MIRROR_OUTPUT_PATH)
  : '';

export const MAX_CONFIGURED_SOURCES_PER_ROLE = 50;

const DEFAULT_SOURCES: SourcesConfigFile = {
  suppliers: [
    {
      id: 'ipro_apple77',
      name: '@ipro_apple77',
      type: 'telegram',
      target: '@ipro_apple77',
      enabled: true,
    },
    {
      id: 'GorbushkaN135',
      name: '@GorbushkaN135',
      type: 'telegram',
      target: '@GorbushkaN135',
      enabled: true,
    },
    {
      id: 'goodprice_telephone',
      name: '@goodprice_telephone',
      type: 'telegram',
      target: '@goodprice_telephone',
      enabled: true,
    },
    {
      id: 'optomtel',
      name: '@optomtel',
      type: 'telegram',
      target: '@optomtel',
      enabled: true,
    },
    {
      id: 'resaletop',
      name: '@resaletop',
      type: 'telegram',
      target: '@resaletop',
      enabled: true,
    },
  ],
  competitors: [
    {
      id: 'GStore52',
      name: 'GStore52',
      type: 'telegram',
      target: '@GStore52',
      enabled: true,
    },
    {
      id: 'iphomania',
      name: 'iphomania',
      type: 'website',
      target: 'https://iphomania.com/',
      enabled: true,
    },
    {
      id: 'iphoriya',
      name: 'iphoriya',
      type: 'website',
      target: 'https://iphoriya.ru/',
      enabled: true,
    },
  ],
};

function isLikelyUrlScheme(target: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(target);
}

function isTelegramUrl(target: string): boolean {
  return /^https?:\/\/(?:www\.)?t\.me\//i.test(target);
}

export function validateSourcesPayload(
  raw: unknown,
): { ok: true } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      error: 'Ожидался JSON-объект со списками suppliers и competitors',
    };
  }
  const obj = raw as Record<string, unknown>;
  for (const key of ['suppliers', 'competitors'] as const) {
    const list = obj[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      return { ok: false, error: `Поле ${key} должно быть массивом источников` };
    }
    if (list.length > MAX_CONFIGURED_SOURCES_PER_ROLE) {
      return {
        ok: false,
        error: `Превышен лимит источников в группе ${key} (максимум ${MAX_CONFIGURED_SOURCES_PER_ROLE})`,
      };
    }
    for (const entry of list) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { ok: false, error: 'Некорректный формат элемента источника' };
      }
      const item = entry as Record<string, unknown>;
      const target = String(item.target ?? '').trim();
      if (!target) {
        return { ok: false, error: 'Укажите адрес сайта или @канал Telegram' };
      }
      const isWebsite =
        item.type === 'website' || (isLikelyUrlScheme(target) && !isTelegramUrl(target));
      if (isWebsite) {
        const urlCheck = validateExternalWebsiteUrlSyntax(target);
        if (!urlCheck.ok) {
          return { ok: false, error: urlCheck.error };
        }
      } else {
        const username = normalizeTelegramUsername(target);
        if (!username || username.length < 3 || username.length > 64) {
          return {
            ok: false,
            error: `Некорректный username Telegram-канала: ${target}`,
          };
        }
      }
    }
  }
  return { ok: true };
}

function sanitizeSourceItem(raw: unknown): PriceSourceConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const target = String(obj.target ?? '').trim();
  if (!target) return null;

  const isWebsite =
    obj.type === 'website' || (isLikelyUrlScheme(target) && !isTelegramUrl(target));
  const type = isWebsite ? 'website' : 'telegram';

  let normalizedTarget = target;
  if (type === 'website') {
    const check = validateExternalWebsiteUrlSyntax(target);
    if (!check.ok) return null;
    normalizedTarget = check.url.toString();
  } else {
    const username = normalizeTelegramUsername(target);
    if (!username || username.length < 3 || username.length > 64) return null;
    normalizedTarget = `@${username}`;
  }

  const rawId = String(obj.id ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);
  const derivedId =
    rawId ||
    (type === 'telegram'
      ? normalizedTarget.replace(/^@+/, '')
      : normalizedTarget.replace(/^https?:\/\/(?:www\.)?/i, '').split(/[/.]/)[0]) ||
    `src_${Date.now()}`;

  const name =
    String(obj.name ?? '')
      .trim()
      .slice(0, 80) ||
    (type === 'telegram' ? `@${derivedId.replace(/^@+/, '')}` : derivedId);

  return {
    id: derivedId,
    name,
    type,
    target: normalizedTarget,
    enabled: obj.enabled !== false,
  };
}

export function normalizeSourcesConfig(raw: unknown): SourcesConfigFile {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_SOURCES;
  }
  const obj = raw as Record<string, unknown>;
  const rawSuppliers = Array.isArray(obj.suppliers) ? obj.suppliers : DEFAULT_SOURCES.suppliers;
  const rawCompetitors = Array.isArray(obj.competitors)
    ? obj.competitors
    : DEFAULT_SOURCES.competitors;

  const suppliers = rawSuppliers
    .slice(0, MAX_CONFIGURED_SOURCES_PER_ROLE)
    .map(sanitizeSourceItem)
    .filter((s): s is PriceSourceConfig => Boolean(s));
  const competitors = rawCompetitors
    .slice(0, MAX_CONFIGURED_SOURCES_PER_ROLE)
    .map(sanitizeSourceItem)
    .filter((s): s is PriceSourceConfig => Boolean(s));

  return {
    suppliers,
    competitors,
  };
}

export function loadSourcesConfig(configPath = SOURCES_CONFIG_PATH): SourcesConfigFile {
  try {
    const candidatePath = fs.existsSync(configPath)
      ? configPath
      : configPath === SOURCES_CONFIG_PATH && fs.existsSync(BUNDLED_SOURCES_CONFIG_PATH)
        ? BUNDLED_SOURCES_CONFIG_PATH
        : '';
    if (!candidatePath) {
      return DEFAULT_SOURCES;
    }
    const rawText = fs.readFileSync(candidatePath, 'utf-8');
    return normalizeSourcesConfig(JSON.parse(rawText));
  } catch {
    return DEFAULT_SOURCES;
  }
}

export function saveSourcesConfig(
  nextConfig: unknown,
  configPath = SOURCES_CONFIG_PATH,
): SourcesConfigFile {
  const normalized = normalizeSourcesConfig(nextConfig);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmpPath = `${configPath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmpPath, configPath);
  return normalized;
}

function writeSnapshotAtomic(snapshot: MarketPricesSnapshot, targetPath: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmpPath, targetPath);
}

export function writeMarketPricesSnapshot(
  snapshot: MarketPricesSnapshot,
  outputPath = OUTPUT_JSON_PATH,
): void {
  writeSnapshotAtomic(snapshot, outputPath);
  if (
    outputPath === OUTPUT_JSON_PATH &&
    MIRROR_OUTPUT_JSON_PATH &&
    MIRROR_OUTPUT_JSON_PATH !== outputPath
  ) {
    try {
      writeSnapshotAtomic(snapshot, MIRROR_OUTPUT_JSON_PATH);
    } catch (err) {
      console.warn('[price-monitor] Не удалось синхронизировать зеркальный снимок:', err);
    }
  }
}


/**
 * Очищает существующий снимок цен от устаревших ложных срабатываний (склейки "15 128" -> 15128 ₽,
 * чехлов, ноутбуков Windows/MacBook в слоте iPhone и промо-строк по 10 000 ₽).
 */
export function sanitizeMarketSnapshot(snapshot: MarketPricesSnapshot): MarketPricesSnapshot {
  if (!snapshot || !Array.isArray(snapshot.items)) return snapshot;
  const cleanedItems: NormalizedMarketItem[] = [];

  for (const item of snapshot.items) {
    if (!item || isExcludedNoiseLine(item.displayName || item.model || '')) continue;
    const identity = { category: item.category, model: item.model };

    const validSuppliers = (item.suppliers ?? []).filter((sup) => {
      if (!sup || !isValidPriceForDevice(identity, sup.price)) return false;
      if (sup.rawLine) {
        if (isExcludedNoiseLine(sup.rawLine)) return false;
        const reNorm = normalizeModelLine(sup.rawLine);
        if (reNorm && reNorm.category !== item.category) return false;
      }
      return true;
    });
    validSuppliers.sort((a, b) => a.price - b.price);
    const bestSup = validSuppliers[0] ?? null;

    const validCompetitors: Record<string, number | undefined> = {};
    const validCompDetails: Record<string, CompetitorOfferDetail> = {};
    let minCompPrice: number | null = null;
    let minCompName: string | null = null;

    for (const [compKey, rawVal] of Object.entries(item.competitors ?? {})) {
      if (typeof rawVal !== 'number' || !isValidPriceForDevice(identity, rawVal)) continue;
      validCompetitors[compKey] = rawVal;
      const det = item.competitorDetails?.[compKey];
      if (det) {
        validCompDetails[compKey] = {
          ...det,
          price: rawVal,
          oldPrice:
            det.oldPrice && det.oldPrice > rawVal && isValidPriceForDevice(identity, det.oldPrice)
              ? det.oldPrice
              : null,
        };
      }
      const label = det?.sourceName || compKey;
      if (minCompPrice === null || rawVal < minCompPrice) {
        minCompPrice = rawVal;
        minCompName = label;
      }
    }

    if (validSuppliers.length === 0 && minCompPrice === null) {
      continue;
    }

    cleanedItems.push({
      ...item,
      bestSupplierPrice: bestSup ? bestSup.price : null,
      bestSupplierName: bestSup ? bestSup.sourceName : null,
      suppliers: validSuppliers,
      competitors: validCompetitors,
      competitorDetails: validCompDetails,
      minCompetitorPrice: minCompPrice,
      minCompetitorName: minCompName,
    });
  }

  return {
    ...snapshot,
    items: cleanedItems,
  };
}

interface SnapshotRamCacheEntry {
  filePath: string;
  mtimeMs: number;
  size: number;
  sanitized: MarketPricesSnapshot;
}

const snapshotRamCache = new Map<string, SnapshotRamCacheEntry>();

export function readExistingMarketPricesSnapshot(
  outputPath = OUTPUT_JSON_PATH,
): MarketPricesSnapshot | null {
  const candidates = [outputPath];
  if (outputPath === OUTPUT_JSON_PATH) {
    if (MIRROR_OUTPUT_JSON_PATH) candidates.push(MIRROR_OUTPUT_JSON_PATH);
    if (BUNDLED_OUTPUT_JSON_PATH !== outputPath) candidates.push(BUNDLED_OUTPUT_JSON_PATH);
  }
  for (const filePath of candidates) {
    try {
      if (!filePath || !fs.existsSync(filePath)) continue;
      const stat = fs.statSync(filePath);
      const cached = snapshotRamCache.get(filePath);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        return cached.sanitized;
      }
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as MarketPricesSnapshot;
      if (parsed && Array.isArray(parsed.items)) {
        const sanitized = sanitizeMarketSnapshot(parsed);
        snapshotRamCache.set(filePath, {
          filePath,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          sanitized,
        });
        return sanitized;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

/**
 * Схлопывает результаты всех поставщиков и конкурентов по `normalizedKey` в единый снимок `MarketPricesSnapshot`.
 */
export function aggregateSourceResults(
  results: SourceParseResult[],
  allSources?: SourcesConfigFile,
  updatedAt = new Date().toISOString(),
): MarketPricesSnapshot {
  const sourcesStatus: SourceStatusEntry[] = [];
  const processedIds = new Set<string>();

  for (const res of results) {
    processedIds.add(`${res.role}:${res.source.id}`);
    sourcesStatus.push({
      id: res.source.id,
      name: res.source.name,
      role: res.role,
      type: res.source.type,
      target: res.source.target,
      enabled: res.source.enabled,
      ok: res.ok,
      itemsCount: res.offers.length,
      ...(res.error ? { error: res.error } : {}),
      ...(res.lastPostDate ? { lastPostDate: res.lastPostDate } : {}),
    });
  }

  if (allSources) {
    const appendDisabled = (list: PriceSourceConfig[], role: SourceRole) => {
      for (const src of list) {
        if (processedIds.has(`${role}:${src.id}`)) continue;
        sourcesStatus.push({
          id: src.id,
          name: src.name,
          role,
          type: src.type,
          target: src.target,
          enabled: src.enabled,
          ok: false,
          itemsCount: 0,
          error: src.enabled ? 'Не опрошен' : 'Отключён в настройках',
        });
      }
    };
    appendDisabled(allSources.suppliers, 'supplier');
    appendDisabled(allSources.competitors, 'competitor');
  }

  const itemsMap = new Map<
    string,
    {
      identity: Pick<
        NormalizedMarketItem,
        'normalizedKey' | 'brand' | 'category' | 'model' | 'storage' | 'displayName'
      >;
      suppliersBySource: Map<string, SupplierOfferEntry>;
      competitorsBySource: Map<string, CompetitorOfferDetail>;
    }
  >();

  for (const res of results) {
    if (!res.ok) continue;
    for (const offer of res.offers) {
      let bucket = itemsMap.get(offer.normalizedKey);
      if (!bucket) {
        bucket = {
          identity: {
            normalizedKey: offer.normalizedKey,
            brand: offer.brand,
            category: offer.category,
            model: offer.model,
            storage: offer.storage,
            displayName: offer.displayName,
          },
          suppliersBySource: new Map(),
          competitorsBySource: new Map(),
        };
        itemsMap.set(offer.normalizedKey, bucket);
      }

      if (res.role === 'supplier') {
        const prev = bucket.suppliersBySource.get(res.source.id);
        if (!prev || offer.price < prev.price) {
          bucket.suppliersBySource.set(res.source.id, {
            sourceId: res.source.id,
            sourceName: res.source.name,
            price: offer.price,
            rawLine: offer.rawTitle,
            postedAt: offer.postedAt,
            simVariant: offer.simVariant,
          });
        }
      } else {
        const prev = bucket.competitorsBySource.get(res.source.id);
        if (!prev || offer.price < prev.price) {
          bucket.competitorsBySource.set(res.source.id, {
            sourceId: res.source.id,
            sourceName: res.source.name,
            price: offer.price,
            oldPrice: offer.oldPrice ?? null,
            url: offer.url,
            postedAt: offer.postedAt,
          });
        }
      }
    }
  }

  const items: NormalizedMarketItem[] = [];
  for (const bucket of itemsMap.values()) {
    const suppliers = Array.from(bucket.suppliersBySource.values()).sort(
      (a, b) => a.price - b.price,
    );
    const bestSupplier = suppliers[0] ?? null;

    const competitors: Record<string, number | undefined> = {};
    const competitorDetails: Record<string, CompetitorOfferDetail> = {};
    let minCompetitorPrice: number | null = null;
    let minCompetitorName: string | null = null;

    for (const [compId, detail] of bucket.competitorsBySource.entries()) {
      competitors[compId] = detail.price;
      competitorDetails[compId] = detail;
      if (minCompetitorPrice === null || detail.price < minCompetitorPrice) {
        minCompetitorPrice = detail.price;
        minCompetitorName = detail.sourceName;
      }
    }

    items.push({
      ...bucket.identity,
      bestSupplierPrice: bestSupplier ? bestSupplier.price : null,
      bestSupplierName: bestSupplier ? bestSupplier.sourceName : null,
      suppliers,
      competitors,
      competitorDetails,
      minCompetitorPrice,
      minCompetitorName,
    });
  }

  const brandPriority: Record<string, number> = {
    Apple: 1,
    Samsung: 2,
    Dyson: 3,
    Other: 4,
  };

  items.sort((a, b) => {
    const bp = (brandPriority[a.brand] ?? 9) - (brandPriority[b.brand] ?? 9);
    if (bp !== 0) return bp;
    const cp = a.category.localeCompare(b.category, 'ru');
    if (cp !== 0) return cp;
    return a.displayName.localeCompare(b.displayName, 'ru', { numeric: true });
  });

  return {
    updatedAt,
    sourcesStatus,
    items,
  };
}

async function parseSingleConfiguredSource(
  source: PriceSourceConfig,
  role: SourceRole,
): Promise<SourceParseResult> {
  if (source.type === 'telegram') {
    return parseTelegramSource(source, role);
  }
  return parseWebsiteSource(source, role);
}

/**
 * Основной цикл сбора прайсов со всех включённых источников и сохранения в `public/data/market-prices.json`.
 */
export async function runPriceMonitorParse(options?: {
  configPath?: string;
  outputPath?: string;
}): Promise<MarketPricesSnapshot> {
  const configPath = options?.configPath ?? SOURCES_CONFIG_PATH;
  const outputPath = options?.outputPath ?? OUTPUT_JSON_PATH;
  const sources = loadSourcesConfig(configPath);

  const telegramQueue: Array<{ s: PriceSourceConfig; role: SourceRole }> = [];
  const websiteTasks: Array<Promise<SourceParseResult>> = [];

  for (const sup of sources.suppliers) {
    if (!sup.enabled) continue;
    if (sup.type === 'telegram') telegramQueue.push({ s: sup, role: 'supplier' });
    else websiteTasks.push(parseSingleConfiguredSource(sup, 'supplier'));
  }
  for (const comp of sources.competitors) {
    if (!comp.enabled) continue;
    if (comp.type === 'telegram') telegramQueue.push({ s: comp, role: 'competitor' });
    else websiteTasks.push(parseSingleConfiguredSource(comp, 'competitor'));
  }

  const runTelegramControlled = async (): Promise<SourceParseResult[]> => {
    const out: SourceParseResult[] = [];
    for (let i = 0; i < telegramQueue.length; i += 2) {
      const pair = telegramQueue.slice(i, i + 2);
      const pairSettled = await Promise.all(
        pair.map(({ s, role }) =>
          parseSingleConfiguredSource(s, role).catch((err): SourceParseResult => ({
            source: s,
            role,
            ok: false,
            offers: [],
            error: err instanceof Error ? err.message : 'Неизвестная ошибка Telegram-источника',
          })),
        ),
      );
      out.push(...pairSettled);
      if (i + 2 < telegramQueue.length) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    return out;
  };

  const [tgResults, webSettled] = await Promise.all([
    runTelegramControlled(),
    Promise.all(
      websiteTasks.map((p) =>
        p.catch((err): SourceParseResult => ({
          source: { id: 'web', name: 'web', type: 'website', target: '', enabled: true },
          role: 'competitor',
          ok: false,
          offers: [],
          error: err instanceof Error ? err.message : 'Ошибка сайта',
        })),
      ),
    ),
  ]);

  const results: SourceParseResult[] = [...tgResults, ...webSettled];

  const snapshot = aggregateSourceResults(results, sources);

  const existing = readExistingMarketPricesSnapshot(outputPath);
  if (snapshot.items.length === 0 && existing && existing.items.length > 0) {
    const preserved: MarketPricesSnapshot = {
      updatedAt: existing.updatedAt,
      sourcesStatus: snapshot.sourcesStatus,
      items: existing.items,
    };
    writeMarketPricesSnapshot(preserved, outputPath);
    return preserved;
  }

  writeMarketPricesSnapshot(snapshot, outputPath);
  return snapshot;
}

if (require.main === module) {
  runPriceMonitorParse()
    .then((snap) => {
      const okCount = snap.sourcesStatus.filter((s) => s.ok).length;
      console.log(
        `[price-monitor] Снимок обновлён (${snap.updatedAt}): позиций=${snap.items.length}, успешных источников=${okCount}/${snap.sourcesStatus.length}`,
      );
      console.log(`[price-monitor] Файл: ${OUTPUT_JSON_PATH}`);
    })
    .catch((err) => {
      console.error('[price-monitor] Критическая ошибка:', err);
      process.exitCode = 1;
    });
}
