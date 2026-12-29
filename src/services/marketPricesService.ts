import Fuse from 'fuse.js';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
const SESSION_MARKET_SNAPSHOT_CACHE_KEY = 'crm_market_prices_snapshot_l1_v1';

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

function isLocalDevHost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1';
}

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
  endpoints.push(pathSuffix);
  if (pathSuffix.startsWith('/api/market-prices')) {
    const sub = pathSuffix.slice('/api/market-prices'.length);
    const qIdx = sub.indexOf('?');
    const subPath = qIdx >= 0 ? sub.slice(0, qIdx) : sub;
    const queryPart = qIdx >= 0 ? sub.slice(qIdx) : '';
    endpoints.push(`/price-monitor${subPath || '/prices'}${queryPart}`);
  }

  if (isLocalDevHost()) {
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

let inMemoryMarketSnapshotCache: MarketPricesPayload | null = null;

function saveMarketSnapshotL1Cache(payload: MarketPricesPayload): void {
  if (!payload || !Array.isArray(payload.items) || payload.items.length === 0) return;
  inMemoryMarketSnapshotCache = payload;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SESSION_MARKET_SNAPSHOT_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota limits
  }
}

export function loadCachedMarketSnapshot(): MarketPricesPayload | undefined {
  if (inMemoryMarketSnapshotCache && inMemoryMarketSnapshotCache.items.length > 0) {
    return inMemoryMarketSnapshotCache;
  }
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.sessionStorage.getItem(SESSION_MARKET_SNAPSHOT_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as MarketPricesPayload;
    if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
      const merged = mergeSourcesWithStatus(parsed, loadLocalSourcesOverride());
      inMemoryMarketSnapshotCache = merged;
      return merged;
    }
  } catch {
    // ignore corrupt cache
  }
  return undefined;
}

interface EndpointFetchOutcome<T> {
  ok: boolean;
  status: number;
  isHtmlSpaFallback: boolean;
  timedOutOrNetworkError: boolean;
  data: T | null;
  errorMessage: string | null;
}

async function fetchJsonEndpointDetailed<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 5_000,
): Promise<EndpointFetchOutcome<T>> {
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
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text();
    const trimmed = rawText.trim();

    if (!contentType.includes('json') && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      return {
        ok: false,
        status: res.status,
        isHtmlSpaFallback: true,
        timedOutOrNetworkError: false,
        data: null,
        errorMessage: null,
      };
    }

    let parsed: unknown = null;
    if (trimmed) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return {
          ok: false,
          status: res.status,
          isHtmlSpaFallback: !contentType.includes('json'),
          timedOutOrNetworkError: false,
          data: null,
          errorMessage: 'Некорректный JSON-ответ сервиса мониторинга цен',
        };
      }
    }

    if (!res.ok) {
      const errMsg =
        parsed && typeof parsed === 'object' && 'error' in (parsed as Record<string, unknown>)
          ? String((parsed as Record<string, unknown>).error ?? '')
          : `HTTP ${res.status}`;
      return {
        ok: false,
        status: res.status,
        isHtmlSpaFallback: false,
        timedOutOrNetworkError: false,
        data: null,
        errorMessage: errMsg || null,
      };
    }

    return {
      ok: true,
      status: res.status,
      isHtmlSpaFallback: false,
      timedOutOrNetworkError: false,
      data: parsed as T,
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      isHtmlSpaFallback: false,
      timedOutOrNetworkError: true,
      data: null,
      errorMessage: null,
    };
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
        error: !src.enabled ? 'Отключён в настройках' : prev?.error,
      });
    }
  };

  pushMerged(effectiveSources.suppliers, 'supplier');
  pushMerged(effectiveSources.competitors, 'competitor');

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

interface WorkerHealthPayload {
  ok?: boolean;
  service?: string;
  refreshInProgress?: boolean;
  lastRefreshFinishedAt?: string | null;
  lastRefreshError?: string | null;
  updatedAt?: string;
  itemsCount?: number;
}

async function probePriceMonitorHealth(timeoutMs = 2_200): Promise<WorkerHealthPayload | null> {
  const endpoints = getCandidateWorkerEndpoints('/api/market-prices/health');
  for (const ep of endpoints) {
    const res = await fetchJsonEndpointDetailed<WorkerHealthPayload>(ep, undefined, timeoutMs);
    if (res.ok && res.data && res.data.ok) {
      return res.data;
    }
    // Не дублируем ожидание по второму алиасу того же прокси, если первый упал по таймауту или 502
    if (!res.isHtmlSpaFallback && res.status !== 404 && !isLocalDevHost()) {
      break;
    }
  }
  return null;
}

/**
 * Загружает данные мониторинга цен без двойных каскадных таймаутов:
 * 1) запрашивает `/api/market-prices` (быстрый таймаут 3.2 с),
 * 2) при подвисании мобильной сети / VPN мгновенно отдаёт `/data/market-prices.json`,
 *    параллельно проверяя `/health`, чтобы не показывать ложную ошибку неактивного воркера.
 */
export async function fetchMarketPrices(): Promise<MarketPricesPayload> {
  const localOverride = loadLocalSourcesOverride();
  const candidates = getCandidateWorkerEndpoints('/api/market-prices');

  for (const endpoint of candidates) {
    const outcome = await fetchJsonEndpointDetailed<MarketPricesPayload>(
      endpoint,
      undefined,
      3_200,
    );
    if (outcome.ok && outcome.data && Array.isArray(outcome.data.items)) {
      const merged = mergeSourcesWithStatus(
        { ...outcome.data, liveWorkerConnected: true },
        outcome.data.sources ? null : localOverride,
      );
      saveMarketSnapshotL1Cache(merged);
      return merged;
    }
    // Если сервер ответил 502/503 или произошёл таймаут на основном домене — не ждём второй алиас того же самого прокси!
    if (!outcome.isHtmlSpaFallback && outcome.status !== 404 && !isLocalDevHost()) {
      break;
    }
  }

  const [staticOutcome, health] = await Promise.all([
    fetchJsonEndpointDetailed<MarketPricesPayload>(
      `/data/market-prices.json?t=${Date.now()}`,
      undefined,
      4_500,
    ),
    probePriceMonitorHealth(1_800),
  ]);

  const workerAlive = Boolean(health?.ok);

  if (staticOutcome.ok && staticOutcome.data && Array.isArray(staticOutcome.data.items)) {
    const merged = mergeSourcesWithStatus(
      { ...staticOutcome.data, liveWorkerConnected: workerAlive },
      localOverride,
    );
    saveMarketSnapshotL1Cache(merged);
    return merged;
  }

  const cachedL1 = loadCachedMarketSnapshot();
  if (cachedL1) {
    return {
      ...cachedL1,
      liveWorkerConnected: workerAlive,
    };
  }

  return mergeSourcesWithStatus(
    {
      updatedAt: '',
      sourcesStatus: [],
      items: [],
      liveWorkerConnected: workerAlive,
    },
    localOverride,
  );
}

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

interface AsyncRefreshAcceptedPayload extends Partial<MarketPricesPayload> {
  accepted?: boolean;
  refreshInProgress?: boolean;
}

/**
 * Запускает живой пересбор прайсов через неблокирующий `POST /api/market-prices/refresh?async=1` (HTTP 202)
 * с коротким опросом `/health`, чтобы мобильные браузеры и VPN никогда не обрывали долгий POST-запрос.
 */
export async function triggerMarketPricesRefresh(): Promise<{
  payload: MarketPricesPayload;
  usedStaticFallback: boolean;
}> {
  const authHeaders = await getWorkerAuthHeaders();
  const candidates = getCandidateWorkerEndpoints('/api/market-prices/refresh?async=1');

  for (const endpoint of candidates) {
    const outcome = await fetchJsonEndpointDetailed<AsyncRefreshAcceptedPayload>(
      endpoint,
      {
        method: 'POST',
        headers: {
          'X-Async-Refresh': '1',
          ...authHeaders,
        },
      },
      12_000,
    );

    if (outcome.status === 401 || outcome.status === 403) {
      throw new Error(
        outcome.errorMessage ||
          (outcome.status === 401
            ? 'Сессия авторизации истекла — обновите страницу и повторите'
            : 'Недостаточно прав для запуска обновления прайсов'),
      );
    }

    if (outcome.ok && outcome.data) {
      // 1) Синхронный ответ (200 OK с готовым массивом items — совместимость со старым сервером и тестами)
      if (!outcome.data.accepted && Array.isArray(outcome.data.items)) {
        const full = outcome.data as MarketPricesPayload;
        const merged = mergeSourcesWithStatus(
          { ...full, liveWorkerConnected: true },
          full.sources ? null : loadLocalSourcesOverride(),
        );
        saveMarketSnapshotL1Cache(merged);
        return {
          payload: merged,
          usedStaticFallback: false,
        };
      }

      // 2) Асинхронный ответ (202 Accepted) — ждём завершения фонового парсинга короткими запросами к /health
      const deadline = Date.now() + 75_000;
      while (Date.now() < deadline) {
        await new Promise((r) => globalThis.setTimeout(r, 1_800));
        const health = await probePriceMonitorHealth(2_500);
        if (health && !health.refreshInProgress) {
          if (health.lastRefreshError) {
            throw new Error(health.lastRefreshError);
          }
          break;
        }
      }

      const freshPayload = await fetchMarketPrices();
      return {
        payload: { ...freshPayload, liveWorkerConnected: true },
        usedStaticFallback: false,
      };
    }

    if (!outcome.isHtmlSpaFallback && outcome.status !== 404 && !isLocalDevHost()) {
      break;
    }
  }

  // Если короткий POST не прошёл из-за временного скачка сети, проверяем живой /health перед показом баннера fallback
  const healthAfterFail = await probePriceMonitorHealth(2_000);
  if (healthAfterFail?.ok) {
    if (healthAfterFail.refreshInProgress) {
      const deadline = Date.now() + 45_000;
      while (Date.now() < deadline) {
        await new Promise((r) => globalThis.setTimeout(r, 2_000));
        const h = await probePriceMonitorHealth(2_500);
        if (h && !h.refreshInProgress) break;
      }
    }
    const livePayload = await fetchMarketPrices();
    return {
      payload: { ...livePayload, liveWorkerConnected: true },
      usedStaticFallback: false,
    };
  }

  const fallbackPayload = await fetchMarketPrices();
  return {
    payload: fallbackPayload,
    usedStaticFallback: !fallbackPayload.liveWorkerConnected,
  };
}

export async function saveMarketSourcesConfig(nextSources: MarketSourcesConfig): Promise<{
  sources: MarketSourcesConfig;
  syncedToWorker: boolean;
}> {
  saveLocalSourcesOverride(nextSources);
  const authHeaders = await getWorkerAuthHeaders();

  for (const endpoint of getCandidateWorkerEndpoints('/api/market-prices/sources')) {
    const outcome = await fetchJsonEndpointDetailed<{
      ok?: boolean;
      sources?: MarketSourcesConfig;
    }>(
      endpoint,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify(nextSources),
      },
      5_000,
    );
    if (outcome.ok && outcome.data?.ok && outcome.data.sources) {
      saveLocalSourcesOverride(outcome.data.sources);
      return {
        sources: outcome.data.sources,
        syncedToWorker: true,
      };
    }
    if (!outcome.isHtmlSpaFallback && outcome.status !== 404 && !isLocalDevHost()) {
      break;
    }
  }

  return {
    sources: nextSources,
    syncedToWorker: false,
  };
}

// ── Мгновенное индексированное сопоставление позиций рынка с каталогом CRM (O(1) + Fuse fallback) ──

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
  const mm = /(?<![a-zа-яё0-9])(40|41|42|44|45|46|49)\s*(?:mm|мм)(?![a-zа-яё0-9])/iu.exec(
    rawText,
  );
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
  return Array.from(
    new Set(
      normalized
        .split(/\s+/)
        .filter((tok) => tok.length > 0 && !MARKET_MATCH_STOPWORDS.has(tok)),
    ),
  ).join(' ');
}

function stripLeadingBrandPrefix(cleanLabel: string): string {
  return cleanLabel
    .replace(/^(?:apple|samsung|dyson)\s+/i, '')
    .trim();
}

interface CrmFuseCandidate {
  groupKey: string;
  searchLabel: string;
  rawRepresentativeName: string;
  storageToken: string;
  tokensSignature: string;
  modelTokens: string[];
  primaryProductId: string;
  allProductIds: string[];
  inStockUnitIds: string[];
  ourPrice: number;
  ourCost: number | null;
  inStockQty: number;
}

interface IndexedCrmMarketCatalog {
  exactMap: Map<string, CrmFuseCandidate>;
  byStorageAndSigMap: Map<string, CrmFuseCandidate[]>;
  bySigMap: Map<string, CrmFuseCandidate[]>;
  bucketFuseCache: Map<string, Fuse<CrmFuseCandidate>>;
  fuzzyHitsCache: Map<string, CrmFuseCandidate[]>;
}

const BUCKET_FUSE_OPTIONS = {
  keys: [
    { name: 'searchLabel', weight: 2.0 },
    { name: 'rawRepresentativeName', weight: 1.2 },
  ],
  threshold: 0.3,
  ignoreLocation: true,
  includeScore: true,
};

const crmCatalogIndexCache = new WeakMap<StockListResponse, IndexedCrmMarketCatalog>();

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

function getOrBuildCrmMarketIndex(stockData: StockListResponse): IndexedCrmMarketCatalog {
  const cached = crmCatalogIndexCache.get(stockData);
  if (cached) return cached;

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
    if (effectivePrice < 5_000) continue;

    const existing = groupedCandidates.get(groupKey);
    if (!existing) {
      const modelTokens = extractCriticalModelTokens(cleanLabel);
      groupedCandidates.set(groupKey, {
        groupKey,
        searchLabel: cleanLabel,
        rawRepresentativeName: prod.name,
        storageToken,
        modelTokens,
        tokensSignature: modelTokens.join('|'),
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
      if (prodQty > 0 && (existing.inStockQty === prodQty || effectivePrice < existing.ourPrice)) {
        existing.primaryProductId = prod.id;
        existing.ourPrice = effectivePrice;
        existing.rawRepresentativeName = prod.name;
      }
    }
  }

  const candidateList = Array.from(groupedCandidates.values());
  const exactMap = new Map<string, CrmFuseCandidate>();
  const byStorageAndSigMap = new Map<string, CrmFuseCandidate[]>();
  const bySigMap = new Map<string, CrmFuseCandidate[]>();

  for (const cand of candidateList) {
    const stUpper = cand.storageToken.toUpperCase();
    exactMap.set(`${cand.searchLabel}::${stUpper}`, cand);
    const noBrand = stripLeadingBrandPrefix(cand.searchLabel);
    if (noBrand && !exactMap.has(`${noBrand}::${stUpper}`)) {
      exactMap.set(`${noBrand}::${stUpper}`, cand);
    }

    const bucketKey = `${stUpper}::${cand.tokensSignature}`;
    const arr = byStorageAndSigMap.get(bucketKey);
    if (arr) arr.push(cand);
    else byStorageAndSigMap.set(bucketKey, [cand]);

    const sigArr = bySigMap.get(cand.tokensSignature);
    if (sigArr) sigArr.push(cand);
    else bySigMap.set(cand.tokensSignature, [cand]);
  }

  const built: IndexedCrmMarketCatalog = {
    exactMap,
    byStorageAndSigMap,
    bySigMap,
    bucketFuseCache: new Map(),
    fuzzyHitsCache: new Map(),
  };
  crmCatalogIndexCache.set(stockData, built);
  return built;
}

/**
 * Мгновенно сопоставляет нормализованные позиции рынка с каталогом склада CRM:
 * сначала O(1) точное совпадение по хэш-таблице (без нагрузки на CPU), затем Fuse.js только для оставшихся позиций.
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

  const {
    exactMap,
    byStorageAndSigMap,
    bySigMap,
    bucketFuseCache,
    fuzzyHitsCache,
  } = getOrBuildCrmMarketIndex(stockData);

  return marketItems.map((item) => {
    const resolvedTitle =
      item.displayName || (item.storage ? `${item.model} ${item.storage}` : item.model);
    const targetStorage = canonicalizeStorageToken(`${item.model} ${item.storage}`);
    const targetStorageUpper = targetStorage.toUpperCase();
    const targetClean = stripColorAndNoiseForMatching(`${item.brand} ${resolvedTitle}`);
    const targetNoBrand = stripLeadingBrandPrefix(targetClean);
    const targetTokens = extractCriticalModelTokens(targetClean);
    const targetSig = targetTokens.join('|');
    const refMarketPrice = item.minCompetitorPrice ?? item.bestSupplierPrice ?? null;

    const isPricePlausible = (cand: CrmFuseCandidate): boolean =>
      !(refMarketPrice != null && refMarketPrice > 0 && cand.ourPrice < refMarketPrice * 0.35);

    let bestCandidate: CrmFuseCandidate | null = null;

    // 1. O(1) быстрый путь по хэш-таблице (без запуска Fuse.js)
    const directHit =
      exactMap.get(`${targetClean}::${targetStorageUpper}`) ??
      exactMap.get(`${targetNoBrand}::${targetStorageUpper}`) ??
      null;

    if (
      directHit &&
      directHit.tokensSignature === targetSig &&
      isPricePlausible(directHit)
    ) {
      bestCandidate = directHit;
    } else {
      // 2. Узкий бакетный Fuse.js ТОЛЬКО внутри совпадающей корзины (память + сигнатура модели)
      const bucketKey = targetStorage ? `${targetStorageUpper}::${targetSig}` : `*::${targetSig}`;
      const bucket = targetStorage
        ? byStorageAndSigMap.get(`${targetStorageUpper}::${targetSig}`)
        : bySigMap.get(targetSig);

      if (bucket && bucket.length > 0) {
        const hitCacheKey = `${bucketKey}::${targetClean}`;
        let rankedCandidates = fuzzyHitsCache.get(hitCacheKey);
        if (!rankedCandidates) {
          let bucketFuse = bucketFuseCache.get(bucketKey);
          if (!bucketFuse) {
            bucketFuse = new Fuse(bucket, BUCKET_FUSE_OPTIONS);
            bucketFuseCache.set(bucketKey, bucketFuse);
          }
          rankedCandidates = bucketFuse.search(targetClean).map((h) => h.item);
          fuzzyHitsCache.set(hitCacheKey, rankedCandidates);
        }

        for (const cand of rankedCandidates) {
          if (isPricePlausible(cand)) {
            bestCandidate = cand;
            break;
          }
        }
      }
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
    placeholderData: (prev) => prev ?? loadCachedMarketSnapshot() ?? keepPreviousData(prev),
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
