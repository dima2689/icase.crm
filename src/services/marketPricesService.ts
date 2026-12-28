import Fuse from 'fuse.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { mapBackendError, supabase } from '../api/client';
import type { StaffProfile, StockListResponse } from '../api/types';
import { triggerWooSyncInBackground } from '../api/woo';
import { checkPermissionForStaff } from '../auth/permissions';
import {
  isAccessoryOrSparePartName,
  stripRecognizedColorsFromText,
} from './stock/tacDatabase';

export type MarketSourceRole = 'supplier' | 'competitor';
export type MarketSourceType = 'telegram' | 'website';
export type MarketBrandFilter = 'all' | 'Apple' | 'Samsung' | 'Dyson';

export interface MarketPriceSourceConfig {
  id: string;
  name: string;
  type: MarketSourceType;
  target: string;
  enabled: boolean;
}

export interface MarketSourcesConfig {
  suppliers: MarketPriceSourceConfig[];
  competitors: MarketPriceSourceConfig[];
}

export interface MarketSourceStatus {
  id: string;
  name: string;
  role?: MarketSourceRole;
  type?: MarketSourceType;
  target?: string;
  enabled?: boolean;
  ok: boolean;
  itemsCount: number;
  error?: string;
  lastPostDate?: string;
}

export interface MarketSupplierOffer {
  sourceId: string;
  sourceName: string;
  price: number;
  rawLine?: string;
  postedAt?: string;
  simVariant?: string;
}

export interface MarketCompetitorDetail {
  sourceId: string;
  sourceName: string;
  price: number;
  oldPrice?: number | null;
  url?: string;
  postedAt?: string;
}

export interface MarketPriceItem {
  normalizedKey: string;
  brand: 'Apple' | 'Samsung' | 'Dyson' | 'Other' | string;
  category?: string;
  model: string;
  storage: string;
  displayName?: string;
  bestSupplierPrice: number | null;
  bestSupplierName: string | null;
  suppliers: MarketSupplierOffer[];
  competitors: Record<string, number | undefined>;
  competitorDetails?: Record<string, MarketCompetitorDetail>;
  minCompetitorPrice: number | null;
  minCompetitorName?: string | null;
}

export interface MarketPricesPayload {
  updatedAt: string;
  sourcesStatus: MarketSourceStatus[];
  items: MarketPriceItem[];
  sources?: MarketSourcesConfig;
  liveWorkerConnected?: boolean;
}

export interface MatchedCrmCatalogProduct {
  primaryProductId: string;
  allProductIds: string[];
  inStockUnitIds: string[];
  matchedName: string;
  ourPrice: number;
  ourCost: number | null;
  inStockQty: number;
  variantsCount: number;
}

export interface EnrichedMarketComparisonRow extends MarketPriceItem {
  resolvedTitle: string;
  crmMatch: MatchedCrmCatalogProduct | null;
  ourPrice: number | null;
  inStockQty: number;
  /** Наша цена − минимальная цена конкурента (положительное число = мы дороже рынка) */
  diffVsMinCompetitorRub: number | null;
  /** Наша цена − лучший закуп поставщика */
  estimatedMarginRub: number | null;
  /** Маржинальность относительно нашей цены (%) */
  estimatedMarginPct: number | null;
}

export const LOCAL_PRICE_MONITOR_SOURCES_KEY = 'crm_price_monitor_sources_v1';

export const DEFAULT_MARKET_SOURCES: MarketSourcesConfig = {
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

function getCandidateWorkerEndpoints(pathSuffix: string): string[] {
  const endpoints: string[] = [];
  const envBase = String(
    (import.meta.env as Record<string, string | undefined>).VITE_PRICE_MONITOR_API_URL ?? '',
  )
    .trim()
    .replace(/\/+$/, '');
  if (envBase) {
    endpoints.push(`${envBase}${pathSuffix}`);
  }
  // 1. Обратный прокси на том же домене: Nginx /price-monitor/* и /api/market-prices* (-> 127.0.0.1:4090)
  endpoints.push(pathSuffix);
  if (pathSuffix.startsWith('/api/market-prices')) {
    const sub = pathSuffix.slice('/api/market-prices'.length);
    endpoints.push(`/price-monitor${sub || '/prices'}`);
  }

  // 2. Локальный воркер на порту 4090 (только если CRM не открыта по внешнему HTTPS или открыта на localhost)
  if (
    typeof window !== 'undefined' &&
    (window.location.protocol === 'http:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  ) {
    endpoints.push(`http://localhost:4090${pathSuffix}`);
  }
  return endpoints;
}

export function loadLocalSourcesOverride(): MarketSourcesConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_PRICE_MONITOR_SOURCES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MarketSourcesConfig>;
    if (!Array.isArray(parsed.suppliers) || !Array.isArray(parsed.competitors)) return null;
    return {
      suppliers: parsed.suppliers,
      competitors: parsed.competitors,
    };
  } catch {
    return null;
  }
}

export function saveLocalSourcesOverride(config: MarketSourcesConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_PRICE_MONITOR_SOURCES_KEY, JSON.stringify(config));
  } catch {
    // ignore quota limits
  }
}

async function fetchJsonEndpoint<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 8_000,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Защита от SPA fallback (когда сервер отдаёт index.html на неизвестный /api/* путь)
    if (!contentType.includes('json')) {
      const text = await res.text();
      const trimmed = text.trim();
      if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
        return null;
      }
      return JSON.parse(trimmed) as T;
    }
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function mergeSourcesWithStatus(
  snapshot: MarketPricesPayload,
  overrideSources: MarketSourcesConfig | null,
): MarketPricesPayload {
  const effectiveSources = overrideSources ?? snapshot.sources ?? DEFAULT_MARKET_SOURCES;
  const statusById = new Map<string, MarketSourceStatus>();
  for (const st of snapshot.sourcesStatus ?? []) {
    statusById.set(st.id, st);
  }

  const mergedStatuses: MarketSourceStatus[] = [];
  const pushMerged = (list: MarketPriceSourceConfig[], role: MarketSourceRole) => {
    for (const src of list) {
      const prev = statusById.get(src.id);
      mergedStatuses.push({
        id: src.id,
        name: src.name,
        role,
        type: src.type,
        target: src.target,
        enabled: src.enabled,
        ok: src.enabled ? Boolean(prev?.ok) : false,
        itemsCount: src.enabled ? Number(prev?.itemsCount ?? 0) : 0,
        lastPostDate: prev?.lastPostDate,
        error: !src.enabled
          ? 'Отключён в настройках'
          : prev?.error,
      });
    }
  };

  pushMerged(effectiveSources.suppliers, 'supplier');
  pushMerged(effectiveSources.competitors, 'competitor');

  // Фильтруем выключенные источники из расчёта лучшего закупа и мин. конкурента на лету
  const enabledSuppliers = new Set(
    effectiveSources.suppliers.filter((s) => s.enabled).map((s) => s.id),
  );
  const enabledCompetitors = new Set(
    effectiveSources.competitors.filter((c) => c.enabled).map((c) => c.id),
  );

  const recomputedItems: MarketPriceItem[] = (snapshot.items ?? []).map((item) => {
    const activeSuppliers = (item.suppliers ?? [])
      .filter((s) => enabledSuppliers.has(s.sourceId))
      .sort((a, b) => a.price - b.price);

    const activeCompetitors: Record<string, number | undefined> = {};
    let minComp: number | null = null;
    let minCompName: string | null = null;

    for (const [compId, price] of Object.entries(item.competitors ?? {})) {
      if (!enabledCompetitors.has(compId) || price == null || price <= 0) continue;
      activeCompetitors[compId] = price;
      if (minComp === null || price < minComp) {
        minComp = price;
        minCompName =
          item.competitorDetails?.[compId]?.sourceName ||
          effectiveSources.competitors.find((c) => c.id === compId)?.name ||
          compId;
      }
    }

    return {
      ...item,
      bestSupplierPrice: activeSuppliers[0]?.price ?? null,
      bestSupplierName: activeSuppliers[0]?.sourceName ?? null,
      suppliers: activeSuppliers,
      competitors: activeCompetitors,
      minCompetitorPrice: minComp,
      minCompetitorName: minCompName,
    };
  });

  return {
    ...snapshot,
    sourcesStatus: mergedStatuses,
    sources: effectiveSources,
    items: recomputedItems,
  };
}

/**
 * Загружает данные мониторинга цен: сначала пробует HTTP-сервис `:4090` (`/api/market-prices`),
 * при недоступности воркера прозрачно читает статический снимок `/data/market-prices.json`.
 */
export async function fetchMarketPrices(): Promise<MarketPricesPayload> {
  const localOverride = loadLocalSourcesOverride();

  for (const endpoint of getCandidateWorkerEndpoints('/api/market-prices')) {
    const liveData = await fetchJsonEndpoint<MarketPricesPayload>(endpoint, undefined, 4_500);
    if (liveData && Array.isArray(liveData.items)) {
      return mergeSourcesWithStatus(
        { ...liveData, liveWorkerConnected: true },
        liveData.sources ? null : localOverride,
      );
    }
  }

  const staticData = await fetchJsonEndpoint<MarketPricesPayload>(
    `/data/market-prices.json?t=${Date.now()}`,
    undefined,
    6_000,
  );
  if (staticData && Array.isArray(staticData.items)) {
    return mergeSourcesWithStatus(
      { ...staticData, liveWorkerConnected: false },
      localOverride,
    );
  }

  return mergeSourcesWithStatus(
    {
      updatedAt: '',
      sourcesStatus: [],
      items: [],
      liveWorkerConnected: false,
    },
    localOverride,
  );
}

/**
 * Запускает живой пересбор прайсов через `POST /api/market-prices/refresh` (таймаут до 45 сек.),
 * а если локальный воркер не запущен — перечитывает свежий `/data/market-prices.json` и возвращает флаг `usedStaticFallback: true`.
 */
async function getWorkerAuthHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token?.trim();
    if (token) {
      return { Authorization: `Bearer ${token}` };
    }
  } catch {
    // ignore in offline / unauthenticated fallback mode
  }
  return {};
}

export async function triggerMarketPricesRefresh(): Promise<{
  payload: MarketPricesPayload;
  usedStaticFallback: boolean;
}> {
  const authHeaders = await getWorkerAuthHeaders();
  for (const endpoint of getCandidateWorkerEndpoints('/api/market-prices/refresh')) {
    const refreshed = await fetchJsonEndpoint<MarketPricesPayload>(
      endpoint,
      {
        method: 'POST',
        headers: authHeaders,
      },
      45_000,
    );
    if (refreshed && Array.isArray(refreshed.items)) {
      return {
        payload: mergeSourcesWithStatus(
          { ...refreshed, liveWorkerConnected: true },
          refreshed.sources ? null : loadLocalSourcesOverride(),
        ),
        usedStaticFallback: false,
      };
    }
  }

  const fallbackPayload = await fetchMarketPrices();
  return {
    payload: fallbackPayload,
    usedStaticFallback: true,
  };
}

/**
 * Сохраняет список источников поставщиков и конкурентов в сервис `:4090` (`PUT /api/market-prices/sources`)
 * с резервным сохранением в `localStorage` (`crm_price_monitor_sources_v1`).
 */
export async function saveMarketSourcesConfig(nextSources: MarketSourcesConfig): Promise<{
  sources: MarketSourcesConfig;
  syncedToWorker: boolean;
}> {
  saveLocalSourcesOverride(nextSources);
  const authHeaders = await getWorkerAuthHeaders();

  for (const endpoint of getCandidateWorkerEndpoints('/api/market-prices/sources')) {
    const res = await fetchJsonEndpoint<{ ok?: boolean; sources?: MarketSourcesConfig }>(
      endpoint,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify(nextSources),
      },
      6_000,
    );
    if (res?.ok && res.sources) {
      saveLocalSourcesOverride(res.sources);
      return {
        sources: res.sources,
        syncedToWorker: true,
      };
    }
  }

  return {
    sources: nextSources,
    syncedToWorker: false,
  };
}

// ── Сопоставление позиций рынка с каталогом склада CRM через Fuse.js ──

function isUsedConditionLabel(raw: string | undefined | null): boolean {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return false;
  return (
    s.startsWith('б/у') ||
    s.includes('б.у') ||
    s === 'used' ||
    s.includes('трейд') ||
    s.includes('восстанов')
  );
}

function canonicalizeStorageToken(rawText: string): string {
  const norm = rawText
    .replace(/(\d)\s*(?:гб|gb|g)(?![a-zа-яё0-9])/giu, '$1GB')
    .replace(/(\d)\s*(?:тб|tb|t)(?![a-zа-яё0-9])/giu, '$1TB');

  const ramSsd = /\b(8|16|18|24|32|36|48|64)\s*\/\s*(256|512|1024)\s*(?:GB)?\b/i.exec(norm);
  if (ramSsd && /macbook/i.test(rawText)) {
    return `${ramSsd[1]}/${ramSsd[2] === '1024' ? '1TB' : `${ramSsd[2]}GB`}`;
  }
  const tb = /\b(1|2|4)\s*TB\b/i.exec(norm);
  if (tb) return `${tb[1]}TB`;
  if (/\b1024\s*(?:GB)?\b/i.test(norm)) return '1TB';
  const gb = /\b(64|128|256|512)\s*GB\b/i.exec(norm);
  if (gb) return `${gb[1]}GB`;
  const mm = /(?<![a-zа-яё0-9])(40|41|42|44|45|46|49)\s*(?:mm|мм)(?![a-zа-яё0-9])/iu.exec(rawText);
  if (mm) return `${mm[1]}mm`;
  return '';
}

const MARKET_MATCH_STOPWORDS = new Set([
  'наушники',
  'беспроводные',
  'смартфон',
  'телефон',
  'планшет',
  'ноутбук',
  'часы',
  'умные',
  'смарт',
  'ростест',
  'eac',
  'global',
  'dual',
  'sim',
  'esim',
  'nano',
  'black',
  'white',
  'natural',
  'desert',
  'blue',
  'ultramarine',
  'teal',
  'pink',
  'green',
  'yellow',
  'purple',
  'starlight',
  'midnight',
  'silver',
  'gold',
  'space',
  'gray',
  'grey',
  'titanium',
  'sky',
  'cosmic',
  'orange',
  'navy',
  'graphite',
  'чёрный',
  'черный',
  'белый',
  'титан',
  'синий',
  'розовый',
  'зелёный',
  'зеленый',
  'серый',
  'золотой',
  'серебристый',
]);

function stripColorAndNoiseForMatching(rawName: string): string {
  const normalized = stripRecognizedColorsFromText(rawName)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/айфон/g, 'iphone')
    .replace(/макбук/g, 'macbook')
    .replace(/айпад/g, 'ipad')
    .replace(/дайсон/g, 'dyson')
    .replace(/самсунг/g, 'samsung')
    .replace(/эирподс|аирподс|эйрподс/g, 'airpods')
    .replace(/бадс/g, 'buds')
    .replace(/(\d)\s*(?:гб|gb)(?=$|[^a-zа-яё0-9])/g, '$1gb')
    .replace(/(\d)\s*(?:тб|tb)(?=$|[^a-zа-яё0-9])/g, '$1tb')
    .replace(/buds\s*([234])/g, 'buds$1')
    .replace(/[^a-zа-яё0-9/+]+/g, ' ')
    .trim();

  if (!normalized) return '';
  return normalized
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !MARKET_MATCH_STOPWORDS.has(tok))
    .join(' ');
}

interface CrmFuseCandidate {
  groupKey: string;
  searchLabel: string;
  rawRepresentativeName: string;
  storageToken: string;
  modelTokens: string[];
  primaryProductId: string;
  allProductIds: string[];
  inStockUnitIds: string[];
  ourPrice: number;
  ourCost: number | null;
  inStockQty: number;
}

function extractCriticalModelTokens(cleanLabel: string): string[] {
  const critical: string[] = [];
  const patterns = [
    /\b1[12345678]e?\b/g,
    /\bs2[23456]\b/g,
    /\ba[235][456]\b/g,
    /\bfold[34567]?\b/g,
    /\bflip[34567]?\b/g,
    /\bbuds[234]?\b/g,
    /\bfe\b/g,
    /\bse\b/g,
    /\bpro\b/g,
    /\bmax\b/g,
    /\bplus\b/g,
    /\bultra\b/g,
    /\bair\b/g,
    /\bmini\b/g,
    /\banc\b/g,
    /\bm[123456]\b/g,
    /\bhs0[589]\b/g,
    /\bhd[01][56789]\b/g,
    /\bht01\b/g,
  ];
  for (const rx of patterns) {
    const found = cleanLabel.match(rx);
    if (found) critical.push(...found);
  }
  return Array.from(new Set(critical)).sort();
}

/**
 * Сопоставляет нормализованные позиции рынка с реальным каталогом склада CRM с помощью `Fuse.js`
 * и рассчитывает отклонение от минимальной цены конкурента и маржу от лучшего закупа.
 */
export function matchMarketItemsWithCrmCatalog(
  marketItems: MarketPriceItem[],
  stockData: StockListResponse | undefined,
): EnrichedMarketComparisonRow[] {
  if (!stockData || stockData.products.length === 0) {
    return marketItems.map((item) => ({
      ...item,
      resolvedTitle:
        item.displayName || (item.storage ? `${item.model} ${item.storage}` : item.model),
      crmMatch: null,
      ourPrice: null,
      inStockQty: 0,
      diffVsMinCompetitorRub: null,
      estimatedMarginRub: null,
      estimatedMarginPct: null,
    }));
  }

  // Считаем реальный остаток по каждому productId (только новые товары в наличии или резерве)
  const qtyByProductId = new Map<string, number>();
  const unitIdsByProductId = new Map<string, string[]>();
  const livePriceByProductId = new Map<string, number>();

  for (const row of stockData.rows) {
    if (row.conditionKind === 'used') continue;
    if (row.status === 'in_stock' || row.status === 'reserved') {
      qtyByProductId.set(row.productId, (qtyByProductId.get(row.productId) ?? 0) + row.qty);
      if (row.isSerialized && row.unitId) {
        const list = unitIdsByProductId.get(row.productId) ?? [];
        list.push(row.unitId);
        unitIdsByProductId.set(row.productId, list);
      }
      if (row.price > 0 && !livePriceByProductId.has(row.productId)) {
        livePriceByProductId.set(row.productId, row.price);
      }
    }
  }

  // Группируем цветовые вариации одной и той же новой модели+памяти в CRM
  const groupedCandidates = new Map<string, CrmFuseCandidate>();

  for (const prod of stockData.products) {
    const fullText = [prod.brand, prod.name, prod.model, prod.memory].filter(Boolean).join(' ');
    if (
      isUsedConditionLabel(prod.condition) ||
      isUsedConditionLabel(prod.name) ||
      isAccessoryOrSparePartName(fullText) ||
      /\b(?:case|cover|bumper|sleeve|folio|techwoven|finewoven|rimowa|pitaka|spigen|uag|benks|strap|band|protector|glass)\b/i.test(
        fullText,
      ) ||
      /(?<![a-zа-яё0-9])(для|чехол|стекло|ремешок|кабель|адаптер|пленка|плёнка|брелок|держатель)(?![a-zа-яё0-9])/iu.test(
        fullText,
      )
    ) {
      continue;
    }
    const storageToken = canonicalizeStorageToken(fullText);
    const cleanLabel = stripColorAndNoiseForMatching(fullText);
    if (!cleanLabel) continue;

    const groupKey = `${cleanLabel}::${storageToken}`;
    const prodQty = qtyByProductId.get(prod.id) ?? 0;
    const prodUnits = unitIdsByProductId.get(prod.id) ?? [];
    const effectivePrice =
      prod.price > 0 ? prod.price : (livePriceByProductId.get(prod.id) ?? 0);
    // Все отслеживаемые новые устройства (iPhone, AirPods, Watch, iPad, MacBook, Samsung, Dyson) стоят от 5 000 ₽
    if (effectivePrice < 5_000) continue;

    const existing = groupedCandidates.get(groupKey);
    if (!existing) {
      groupedCandidates.set(groupKey, {
        groupKey,
        searchLabel: cleanLabel,
        rawRepresentativeName: prod.name,
        storageToken,
        modelTokens: extractCriticalModelTokens(cleanLabel),
        primaryProductId: prod.id,
        allProductIds: [prod.id],
        inStockUnitIds: [...prodUnits],
        ourPrice: effectivePrice,
        ourCost: prod.cost ?? null,
        inStockQty: prodQty,
      });
    } else {
      existing.allProductIds.push(prod.id);
      existing.inStockUnitIds.push(...prodUnits);
      existing.inStockQty += prodQty;
      // Если текущая вариация есть в наличии, берём её цену как основную витринную
      if (prodQty > 0 && (existing.inStockQty === prodQty || effectivePrice < existing.ourPrice)) {
        existing.primaryProductId = prod.id;
        existing.ourPrice = effectivePrice;
        existing.rawRepresentativeName = prod.name;
      }
    }
  }

  const candidateList = Array.from(groupedCandidates.values());
  const fuse = new Fuse(candidateList, {
    keys: [
      { name: 'searchLabel', weight: 2.0 },
      { name: 'rawRepresentativeName', weight: 1.2 },
    ],
    threshold: 0.3,
    ignoreLocation: true,
    includeScore: true,
  });

  return marketItems.map((item) => {
    const resolvedTitle =
      item.displayName || (item.storage ? `${item.model} ${item.storage}` : item.model);
    const targetStorage = canonicalizeStorageToken(`${item.model} ${item.storage}`);
    const targetClean = stripColorAndNoiseForMatching(`${item.brand} ${resolvedTitle}`);
    const targetTokens = extractCriticalModelTokens(targetClean);

    let bestCandidate: CrmFuseCandidate | null = null;

    // Поиск через Fuse.js со строгой верификацией памяти и модификаторов (Pro / Pro Max / Plus / Ultra / ANC)
    const hits = fuse.search(targetClean);
    for (const hit of hits) {
      const cand = hit.item;
      if (targetStorage && cand.storageToken && targetStorage !== cand.storageToken) {
        continue;
      }
      if (targetStorage && !cand.storageToken) {
        continue;
      }
      // Проверяем совпадение ключевых маркеров поколения и модификации (чтобы iPhone 16 Pro не склеился с 16 Pro Max)
      const sameTokens =
        targetTokens.length === cand.modelTokens.length &&
        targetTokens.every((t, i) => t === cand.modelTokens[i]);
      if (!sameTokens) continue;

      const refMarketPrice = item.minCompetitorPrice ?? item.bestSupplierPrice ?? null;
      if (refMarketPrice != null && refMarketPrice > 0 && cand.ourPrice < refMarketPrice * 0.35) {
        continue;
      }

      bestCandidate = cand;
      break;
    }

    const crmMatch: MatchedCrmCatalogProduct | null = bestCandidate
      ? {
          primaryProductId: bestCandidate.primaryProductId,
          allProductIds: bestCandidate.allProductIds,
          inStockUnitIds: bestCandidate.inStockUnitIds,
          matchedName: bestCandidate.rawRepresentativeName,
          ourPrice: bestCandidate.ourPrice,
          ourCost: bestCandidate.ourCost,
          inStockQty: bestCandidate.inStockQty,
          variantsCount: bestCandidate.allProductIds.length,
        }
      : null;

    const ourPrice = crmMatch?.ourPrice ?? null;
    const inStockQty = crmMatch?.inStockQty ?? 0;

    const diffVsMinCompetitorRub =
      ourPrice != null && item.minCompetitorPrice != null
        ? Math.round(ourPrice - item.minCompetitorPrice)
        : null;

    const estimatedMarginRub =
      ourPrice != null && item.bestSupplierPrice != null
        ? Math.round(ourPrice - item.bestSupplierPrice)
        : null;

    const estimatedMarginPct =
      estimatedMarginRub != null && ourPrice != null && ourPrice > 0
        ? Math.round((estimatedMarginRub / ourPrice) * 1000) / 10
        : null;

    return {
      ...item,
      resolvedTitle,
      crmMatch,
      ourPrice,
      inStockQty,
      diffVsMinCompetitorRub,
      estimatedMarginRub,
      estimatedMarginPct,
    };
  });
}

export interface UpdateMatchedMarketPriceInput {
  productIds: string[];
  inStockUnitIds?: string[];
  newPrice: number;
}

/**
 * Обновляет розничную цену у существующего товара (и его новых складских экземпляров) в CRM без пересоздания
 * и запускает фоновую синхронизацию цены с сайтом WooCommerce.
 */
export async function updateMatchedCrmProductPrice(
  input: UpdateMatchedMarketPriceInput,
  staff: StaffProfile,
): Promise<{ updatedProductsCount: number }> {
  const canReprice =
    checkPermissionForStaff(staff, 'canViewCostPrice') ||
    checkPermissionForStaff(staff, 'canManageStock');
  if (!canReprice) {
    throw new Error('Недостаточно прав для изменения розничных цен в каталоге CRM');
  }

  const cleanPrice = Math.max(0, Math.round(Number(input.newPrice)));
  if (!Number.isFinite(cleanPrice) || cleanPrice <= 0) {
    throw new Error('Укажите корректную розничную цену больше 0 ₽');
  }

  const uniqueProductIds = Array.from(new Set(input.productIds.filter(Boolean)));
  if (uniqueProductIds.length === 0) {
    throw new Error('Товар не сопоставлен с каталогом CRM');
  }

  const { error: prodErr } = await supabase
    .from('products')
    .update({ price: cleanPrice })
    .in('id', uniqueProductIds);
  if (prodErr) {
    throw mapBackendError(prodErr, 'products');
  }

  const uniqueUnitIds = Array.from(new Set((input.inStockUnitIds ?? []).filter(Boolean)));
  if (uniqueUnitIds.length > 0) {
    const { error: unitErr } = await supabase
      .from('units')
      .update({ price: cleanPrice })
      .in('id', uniqueUnitIds);
    if (unitErr) {
      throw mapBackendError(unitErr, 'units');
    }
  }

  triggerWooSyncInBackground({
    reason: 'price_change',
    productIds: uniqueProductIds,
  });

  return { updatedProductsCount: uniqueProductIds.length };
}

export function useMarketPricesQuery(enabled = true) {
  return useQuery({
    queryKey: ['marketPrices'],
    queryFn: fetchMarketPrices,
    enabled,
    staleTime: 60_000,
  });
}

export function useRefreshMarketPricesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: triggerMarketPricesRefresh,
    onSuccess: (result) => {
      queryClient.setQueryData(['marketPrices'], result.payload);
    },
  });
}

export function useSaveMarketSourcesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: saveMarketSourcesConfig,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['marketPrices'] });
    },
  });
}

export function useUpdateMarketCrmPriceMutation(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateMatchedMarketPriceInput) =>
      updateMatchedCrmProductPrice(input, staff),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
    },
  });
}

export function computePresetCompetitorMinus500(minCompetitorPrice: number): number {
  return Math.max(100, Math.round(minCompetitorPrice - 500));
}

export function computePresetCostPlus10Pct(bestSupplierPrice: number): number {
  // Округляем до красивых десятков рублей (например, 92 900 * 1.10 = 102 190 ₽)
  return Math.max(100, Math.round((bestSupplierPrice * 1.1) / 10) * 10);
}

export interface ReceivingMarketBenchmarkResult {
  matchedItem: MarketPriceItem;
  resolvedTitle: string;
  presetCompetitorMinus500: number | null;
  presetCostPlus10Pct: number | null;
  siblingStorages: Array<{
    storage: string;
    bestSupplierPrice: number | null;
    minCompetitorPrice: number | null;
  }>;
}

const STORAGE_SORT_WEIGHT: Record<string, number> = {
  '64GB': 64,
  '128GB': 128,
  '256GB': 256,
  '512GB': 512,
  '1TB': 1024,
  '2TB': 2048,
  '4TB': 4096,
};

function stripStorageForFamilyKey(cleanText: string): string {
  return cleanText
    .replace(/\b(?:64|128|256|512|1024)\s*gb\b/gi, ' ')
    .replace(/\b[124]\s*tb\b/gi, ' ')
    .replace(/(?<![a-zа-яё0-9])(?:40|41|42|44|45|46|49)\s*(?:mm|мм)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Находит для вводимой или отсканированной в приёмке модели (`modelName` + `storage`)
 * точный рыночный ориентир из Мониторинга цен (лучший закуп поставщика и минимальную цену конкурента)
 * со строгой защитой от склеивания `Pro` vs `Pro Max`, `15` vs `16`, `Buds3` vs `Buds4`.
 */
export function findMarketBenchmarkForReceiving(params: {
  modelName: string;
  storage?: string | null;
  marketItems: MarketPriceItem[];
}): ReceivingMarketBenchmarkResult | null {
  const rawModel = String(params.modelName ?? '').trim();
  if (
    rawModel.length < 3 ||
    isAccessoryOrSparePartName(rawModel) ||
    !Array.isArray(params.marketItems) ||
    params.marketItems.length === 0
  ) {
    return null;
  }

  const explicitStorage = canonicalizeStorageToken(String(params.storage ?? ''));
  const targetStorage = explicitStorage || canonicalizeStorageToken(rawModel);
  const targetCleanWithStorage = stripColorAndNoiseForMatching(
    explicitStorage ? `${rawModel} ${explicitStorage}` : rawModel,
  );
  const targetFamilyClean = stripStorageForFamilyKey(targetCleanWithStorage);
  if (targetFamilyClean.length < 2) return null;

  const targetTokens = extractCriticalModelTokens(targetFamilyClean);

  const indexed = params.marketItems
    .filter((it) => it.bestSupplierPrice != null || it.minCompetitorPrice != null)
    .map((item) => {
      const resolvedTitle =
        item.displayName || (item.storage ? `${item.model} ${item.storage}` : item.model);
      const storageToken = canonicalizeStorageToken(`${item.model} ${item.storage}`);
      const fullClean = stripColorAndNoiseForMatching(`${item.brand} ${resolvedTitle}`);
      const familyClean = stripStorageForFamilyKey(fullClean);
      const modelWithoutBrandClean = stripStorageForFamilyKey(
        stripColorAndNoiseForMatching(resolvedTitle),
      );
      return {
        item,
        resolvedTitle,
        storageToken,
        fullClean,
        familyClean,
        modelWithoutBrandClean,
        modelTokens: extractCriticalModelTokens(familyClean),
      };
    });

  if (indexed.length === 0) return null;

  const fuse = new Fuse(indexed, {
    keys: [
      { name: 'familyClean', weight: 2.0 },
      { name: 'modelWithoutBrandClean', weight: 1.8 },
      { name: 'fullClean', weight: 1.2 },
    ],
    threshold: 0.42,
    ignoreLocation: true,
    includeScore: true,
  });

  const hits = fuse.search(targetFamilyClean);
  const matchingFamilyCandidates: typeof indexed = [];

  for (const hit of hits) {
    const cand = hit.item;
    const sameTokens =
      targetTokens.length === cand.modelTokens.length &&
      targetTokens.every((t, idx) => t === cand.modelTokens[idx]);
    if (!sameTokens) continue;
    matchingFamilyCandidates.push(cand);
  }

  if (matchingFamilyCandidates.length === 0) {
    return null;
  }

  let chosen = matchingFamilyCandidates[0];
  if (targetStorage) {
    const exactStorageHit = matchingFamilyCandidates.find(
      (c) => c.storageToken.toUpperCase() === targetStorage.toUpperCase(),
    );
    if (!exactStorageHit) {
      return null;
    }
    chosen = exactStorageHit;
  }

  // Собираем все объёмы памяти этой же базовой модели (для переключения чипсов памяти в 1 клик)
  const chosenFamilyKey = chosen.familyClean;
  const siblingMap = new Map<
    string,
    { storage: string; bestSupplierPrice: number | null; minCompetitorPrice: number | null }
  >();
  for (const cand of indexed) {
    if (cand.familyClean !== chosenFamilyKey || !cand.storageToken) continue;
    if (!siblingMap.has(cand.storageToken)) {
      siblingMap.set(cand.storageToken, {
        storage: cand.storageToken,
        bestSupplierPrice: cand.item.bestSupplierPrice,
        minCompetitorPrice: cand.item.minCompetitorPrice,
      });
    }
  }

  const siblingStorages = Array.from(siblingMap.values()).sort(
    (a, b) =>
      (STORAGE_SORT_WEIGHT[a.storage.toUpperCase()] ?? 9999) -
      (STORAGE_SORT_WEIGHT[b.storage.toUpperCase()] ?? 9999),
  );

  return {
    matchedItem: chosen.item,
    resolvedTitle: chosen.resolvedTitle,
    presetCompetitorMinus500:
      chosen.item.minCompetitorPrice != null
        ? computePresetCompetitorMinus500(chosen.item.minCompetitorPrice)
        : null,
    presetCostPlus10Pct:
      chosen.item.bestSupplierPrice != null
        ? computePresetCostPlus10Pct(chosen.item.bestSupplierPrice)
        : null,
    siblingStorages,
  };
}
