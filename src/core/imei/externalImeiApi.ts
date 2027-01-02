import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';
import {
  inferBrandFromModelName,
  isValidImeiLuhn,
  rememberCustomTacModel,
} from '../../services/stock/tacDatabase';

export const CRM_IMEI_API_CACHE_KEY = 'crm_imei_api_cache_v1';
export const CRM_IMEI_API_USAGE_KEY = 'crm_imei_api_usage_v1';
export const EXTERNAL_IMEI_TIMEOUT_MS = 5000;
export const EXTERNAL_IMEI_CACHE_MAX_ITEMS = 1000;
export const EXTERNAL_IMEI_CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export type ExternalImeiProvider = 'ifreeicloud' | 'sickw' | 'custom';
export type ExternalImeiLookupMode = 'manual' | 'auto_on_scan';
export type ExternalFmiStatus = 'ON' | 'OFF' | 'UNKNOWN';
export type ExternalSimLockStatus = 'UNLOCKED' | 'LOCKED' | 'UNKNOWN';
export type ExternalSimType = 'eSIM' | 'Dual SIM' | 'SIM + eSIM' | '';

export interface ExternalImeiResult {
  imei: string;
  brand: string;
  modelName: string;
  storage: string;
  color: string;
  simType: ExternalSimType;
  fmiStatus: ExternalFmiStatus;
  simLock: ExternalSimLockStatus;
  warrantyStatus?: string;
  rawModelDescription?: string;
  checkedAt: string;
  source: 'cache' | 'external_api';
}

export interface ExternalImeiLookupOptions {
  endpoint?: string;
  provider?: ExternalImeiProvider;
  timeoutMs?: number;
  bypassCache?: boolean;
  /** Дневной лимит платных сетевых запросов (0 или undefined — без лимита). */
  dailyLimit?: number;
  fetcher?: typeof fetch;
}

export interface ExternalImeiUsageStats {
  dateKey: string;
  todayApiCalls: number;
  todayCacheHits: number;
  totalApiCalls: number;
  totalCacheHits: number;
  todayLimitBlocked: number;
  dailyLimit: number;
  remainingToday: number | null;
  limitReached: boolean;
}

const CachedExternalImeiEntrySchema = z.object({
  imei: z.string(),
  brand: z.string().default(''),
  modelName: z.string().default(''),
  storage: z.string().default(''),
  color: z.string().default(''),
  simType: z.enum(['eSIM', 'Dual SIM', 'SIM + eSIM', '']).default(''),
  fmiStatus: z.enum(['ON', 'OFF', 'UNKNOWN']).default('UNKNOWN'),
  simLock: z.enum(['UNLOCKED', 'LOCKED', 'UNKNOWN']).default('UNKNOWN'),
  warrantyStatus: z.string().optional(),
  rawModelDescription: z.string().optional(),
  checkedAt: z.string(),
});

export type CachedExternalImeiEntry = z.infer<typeof CachedExternalImeiEntrySchema>;

export const imeiCacheSchema = z.record(z.string(), CachedExternalImeiEntrySchema);
export type ExternalImeiCacheMap = z.infer<typeof imeiCacheSchema>;

export const externalImeiCacheSlot = createStorageSlot<ExternalImeiCacheMap>({
  key: CRM_IMEI_API_CACHE_KEY,
  version: 1,
  schema: imeiCacheSchema,
  fallback: {},
});

const ExternalImeiUsageSchema = z.object({
  dateKey: z.string().default(''),
  todayApiCalls: z.number().int().min(0).default(0),
  todayCacheHits: z.number().int().min(0).default(0),
  totalApiCalls: z.number().int().min(0).default(0),
  totalCacheHits: z.number().int().min(0).default(0),
  todayLimitBlocked: z.number().int().min(0).default(0),
});

type ExternalImeiUsageRecord = z.infer<typeof ExternalImeiUsageSchema>;

function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const externalImeiUsageSlot = createStorageSlot<ExternalImeiUsageRecord>({
  key: CRM_IMEI_API_USAGE_KEY,
  version: 1,
  schema: ExternalImeiUsageSchema,
  fallback: {
    dateKey: '',
    todayApiCalls: 0,
    todayCacheHits: 0,
    totalApiCalls: 0,
    totalCacheHits: 0,
    todayLimitBlocked: 0,
  },
});

function readNormalizedUsage(now = new Date()): ExternalImeiUsageRecord {
  const today = getLocalDateKey(now);
  const raw = externalImeiUsageSlot.read();
  if (raw.dateKey === today) {
    return raw;
  }
  return {
    dateKey: today,
    todayApiCalls: 0,
    todayCacheHits: 0,
    totalApiCalls: raw.totalApiCalls,
    totalCacheHits: raw.totalCacheHits,
    todayLimitBlocked: 0,
  };
}

function recordUsageEvent(kind: 'api_call' | 'cache_hit' | 'limit_blocked'): void {
  const cur = readNormalizedUsage();
  const next: ExternalImeiUsageRecord = {
    ...cur,
    todayApiCalls: cur.todayApiCalls + (kind === 'api_call' ? 1 : 0),
    totalApiCalls: cur.totalApiCalls + (kind === 'api_call' ? 1 : 0),
    todayCacheHits: cur.todayCacheHits + (kind === 'cache_hit' ? 1 : 0),
    totalCacheHits: cur.totalCacheHits + (kind === 'cache_hit' ? 1 : 0),
    todayLimitBlocked: cur.todayLimitBlocked + (kind === 'limit_blocked' ? 1 : 0),
  };
  externalImeiUsageSlot.write(next);
}

export function getExternalImeiUsageStats(dailyLimit = 0): ExternalImeiUsageStats {
  const cur = readNormalizedUsage();
  const safeLimit = Number.isFinite(dailyLimit) && dailyLimit > 0 ? Math.floor(dailyLimit) : 0;
  const remainingToday = safeLimit > 0 ? Math.max(0, safeLimit - cur.todayApiCalls) : null;
  return {
    ...cur,
    dailyLimit: safeLimit,
    remainingToday,
    limitReached: safeLimit > 0 && cur.todayApiCalls >= safeLimit,
  };
}

export function isExternalImeiDailyLimitReached(dailyLimit = 0): boolean {
  return getExternalImeiUsageStats(dailyLimit).limitReached;
}

export function resetExternalImeiUsageStats(): void {
  externalImeiUsageSlot.write({
    dateKey: getLocalDateKey(),
    todayApiCalls: 0,
    todayCacheHits: 0,
    totalApiCalls: 0,
    totalCacheHits: 0,
    todayLimitBlocked: 0,
  });
}

const KNOWN_COLORS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bdesert\s+titanium\b/i, 'Desert Titanium'],
  [/\bnatural\s+titanium\b/i, 'Natural Titanium'],
  [/\bblack\s+titanium\b/i, 'Black Titanium'],
  [/\bwhite\s+titanium\b/i, 'White Titanium'],
  [/\bblue\s+titanium\b/i, 'Blue Titanium'],
  [/\bcosmic\s+orange\b/i, 'Cosmic Orange'],
  [/\bdeep\s+blue\b/i, 'Deep Blue'],
  [/\bsky\s+blue\b/i, 'Sky Blue'],
  [/\bsierra\s+blue\b/i, 'Sierra Blue'],
  [/\bpacific\s+blue\b/i, 'Pacific Blue'],
  [/\balpine\s+green\b/i, 'Alpine Green'],
  [/\bmidnight\s+green\b/i, 'Midnight Green'],
  [/\bdeep\s+purple\b/i, 'Deep Purple'],
  [/\bspace\s+black\b/i, 'Space Black'],
  [/\bspace\s+gray\b|\bspace\s+grey\b/i, 'Space Gray'],
  [/\brose\s+gold\b/i, 'Rose Gold'],
  [/\bjet\s+black\b/i, 'Jet Black'],
  [/\bultramarine\b/i, 'Ultramarine'],
  [/\bstarlight\b/i, 'Starlight'],
  [/\bmidnight\b/i, 'Midnight'],
  [/\bgraphite\b/i, 'Graphite'],
  [/\bteal\b/i, 'Teal'],
  [/\bpink\b/i, 'Pink'],
  [/\bpurple\b/i, 'Purple'],
  [/\byellow\b/i, 'Yellow'],
  [/\bgreen\b/i, 'Green'],
  [/\bblue\b/i, 'Blue'],
  [/\bred\b|\(product\)\s*red/i, 'Red'],
  [/\bgold\b/i, 'Gold'],
  [/\bsilver\b/i, 'Silver'],
  [/\bwhite\b/i, 'White'],
  [/\bblack\b/i, 'Black'],
  [/\borange\b/i, 'Orange'],
  [/\bcoral\b/i, 'Coral'],
  [/\btitanium\s+gray\b|\btitanium\s+grey\b/i, 'Titanium Gray'],
  [/\btitanium\s+black\b/i, 'Titanium Black'],
  [/\btitanium\s+violet\b/i, 'Titanium Violet'],
  [/\btitanium\s+yellow\b/i, 'Titanium Yellow'],
];

export function normalizeImeiOrSerialInput(raw: string): string {
  const trimmed = String(raw ?? '').trim().toUpperCase();
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length === 15 && /^[0-9\s-]+$/.test(trimmed)) {
    return digitsOnly;
  }
  return trimmed.replace(/[\s-]+/g, '');
}

/**
 * Проверяет валидность 15-значного IMEI (алгоритм Луна) или 10–12 символьного Apple S/N.
 */
export function isValidImeiOrAppleSerial(raw: string): boolean {
  const clean = normalizeImeiOrSerialInput(raw);
  if (!clean) return false;
  if (/^\d{15}$/.test(clean)) {
    return isValidImeiLuhn(clean);
  }
  if (/^\d+$/.test(clean)) {
    return false;
  }
  return /^[A-Z0-9]{10,12}$/.test(clean) && /[A-Z]/.test(clean) && /\d/.test(clean);
}

function extractNormalizedStorage(text: string): string {
  const match = text.match(/(?<![a-zа-яё0-9])(64|128|256|512)\s*(?:GB|ГБ)(?![a-zа-яё0-9])|(?<![a-zа-яё0-9])(1|2)\s*(?:TB|ТБ)(?![a-zа-яё0-9])/iu);
  if (!match) return '';
  if (match[1]) return `${match[1]}GB`;
  if (match[2]) return `${match[2]}TB`;
  return '';
}

function extractNormalizedColor(text: string): string {
  for (const [pattern, canonical] of KNOWN_COLORS) {
    if (pattern.test(text)) {
      return canonical;
    }
  }
  return '';
}

export function inferSimTypeFromText(text: string): ExternalSimType {
  const upper = String(text ?? '').toUpperCase();
  if (/\bLL\/A\b|\bUS\b|\bUSA\b|\bESIM\s+ONLY\b/.test(upper)) {
    return 'eSIM';
  }
  if (/\b(CH|ZA)\/A\b|\bDUAL\s*SIM\b|\b2\s*SIM\b/.test(upper)) {
    return 'Dual SIM';
  }
  if (/\bSIM\s*\+\s*ESIM\b/.test(upper)) {
    return 'SIM + eSIM';
  }
  if (/\b[A-Z]{1,2}\/A\b/.test(upper)) {
    return 'SIM + eSIM';
  }
  return '';
}

function cleanModelName(rawDescription: string): string {
  let cleaned = String(rawDescription ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/(?<![a-zа-яё0-9])(64|128|256|512)\s*(?:GB|ГБ)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/(?<![a-zа-яё0-9])(1|2)\s*(?:TB|ТБ)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/\b[A-Z0-9]{1,3}\/A\b/g, ' ')
    .replace(/\bA\d{4}\b/g, ' ')
    .replace(/\b(?:GSM|CDMA|GLOBAL|UNLOCKED|LOCKED|USA|EU|MMWAVE|SUB6|5G|LTE|CELLULAR)\b/gi, ' ');

  for (const [pattern] of KNOWN_COLORS) {
    cleaned = cleaned.replace(pattern, ' ');
  }

  cleaned = cleaned
    .replace(/[(),[\]|/]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (/^iphone\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/^iphone/i, 'iPhone');
  } else if (/^ipad\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/^ipad/i, 'iPad');
  } else if (/^macbook\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/^macbook/i, 'MacBook');
  }

  return cleaned;
}

function parseFmiStatus(raw: unknown): ExternalFmiStatus {
  if (typeof raw === 'boolean') return raw ? 'ON' : 'OFF';
  const text = String(raw ?? '').trim().toUpperCase();
  if (!text) return 'UNKNOWN';
  if (/(?<![A-ZА-ЯЁ0-9])(ON|TRUE|YES|ENABLED|ACTIVE|ВКЛ|ВКЛЮЧЕН)(?![A-ZА-ЯЁ0-9])/u.test(text)) return 'ON';
  if (/(?<![A-ZА-ЯЁ0-9])(OFF|FALSE|NO|DISABLED|INACTIVE|ВЫКЛ|ВЫКЛЮЧЕН)(?![A-ZА-ЯЁ0-9])/u.test(text)) return 'OFF';
  return 'UNKNOWN';
}

function parseSimLockStatus(raw: unknown): ExternalSimLockStatus {
  if (typeof raw === 'boolean') return raw ? 'LOCKED' : 'UNLOCKED';
  const text = String(raw ?? '').trim().toUpperCase();
  if (!text) return 'UNKNOWN';
  if (/(?<![A-ZА-ЯЁ0-9])(UNLOCKED|FALSE|NO|OFF|FREE|OPEN|НЕТ|СВОБОДЕН)(?![A-ZА-ЯЁ0-9])/u.test(text)) return 'UNLOCKED';
  if (/(?<![A-ZА-ЯЁ0-9])(LOCKED|TRUE|YES|ON|CARRIER|ЗАБЛОКИРОВАН)(?![A-ZА-ЯЁ0-9])/u.test(text)) return 'LOCKED';
  return 'UNKNOWN';
}

function parseKeyValueLinesFromText(rawText: string): Record<string, string> {
  const normalized = rawText
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');

  const map: Record<string, string> = {};
  for (const line of normalized.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key && value && !map[key]) {
      map[key] = value;
    }
  }
  return map;
}

/**
 * Универсальный парсер ответов iFreeiCloud, Sickw и кастомного JSON-прокси.
 */
export function parseExternalImeiResponse(
  rawPayload: unknown,
  imeiOrSerial = '',
): ExternalImeiResult | null {
  if (rawPayload == null) return null;
  const checkedAt = new Date().toISOString();
  const normalizedImei = normalizeImeiOrSerialInput(imeiOrSerial);

  // Вариант 1: строка (Sickw plain/HTML)
  if (typeof rawPayload === 'string') {
    const kv = parseKeyValueLinesFromText(rawPayload);
    const modelDesc =
      kv['model description'] ||
      kv['model'] ||
      kv['device'] ||
      kv['product description'] ||
      '';
    if (!modelDesc) return null;
    const modelName = cleanModelName(modelDesc);
    if (!modelName) return null;
    const brand = inferBrandFromModelName(modelName);
    const storage = extractNormalizedStorage(modelDesc) || extractNormalizedStorage(kv['capacity'] || '');
    const color = extractNormalizedColor(modelDesc) || extractNormalizedColor(kv['color'] || '');
    const simType =
      inferSimTypeFromText(modelDesc) ||
      inferSimTypeFromText(kv['model number'] || kv['region'] || '');
    const fmiStatus = parseFmiStatus(
      kv['find my iphone'] ?? kv['find my'] ?? kv['fmi'] ?? kv['icloud lock'],
    );
    const simLock = parseSimLockStatus(
      kv['sim-lock'] ?? kv['sim lock'] ?? kv['simlock'] ?? kv['carrier lock'],
    );
    const warrantyStatus = kv['warranty status'] || kv['repairs and service coverage'] || kv['coverage'];

    return {
      imei: normalizedImei,
      brand,
      modelName,
      storage,
      color,
      simType,
      fmiStatus,
      simLock,
      warrantyStatus: warrantyStatus || undefined,
      rawModelDescription: modelDesc,
      checkedAt,
      source: 'external_api',
    };
  }

  if (typeof rawPayload !== 'object') return null;
  const root = rawPayload as Record<string, unknown>;

  if (root.success === false || String(root.status ?? '').toLowerCase() === 'error') {
    return null;
  }

  // Вариант 2: Sickw JSON { result: "Model Description: ...<br>Find My iPhone: OFF" }
  if (typeof root.result === 'string' && root.result.trim()) {
    const parsedFromSickw = parseExternalImeiResponse(root.result, normalizedImei);
    if (parsedFromSickw) {
      return {
        ...parsedFromSickw,
        imei: normalizedImei || normalizeImeiOrSerialInput(String(root.imei ?? '')),
      };
    }
  }

  // Вариант 3: iFreeiCloud { success: true, object: { model, appleModel, fmiOn, simLock, ... } }
  const obj: Record<string, unknown> =
    root.object && typeof root.object === 'object'
      ? (root.object as Record<string, unknown>)
      : root.data && typeof root.data === 'object'
        ? (root.data as Record<string, unknown>)
        : root;

  const rawModelDesc = String(
    obj.modelDescription ??
      obj.model_description ??
      obj.model ??
      obj.modelName ??
      obj.model_name ??
      obj.appleModel ??
      obj.device ??
      '',
  ).trim();

  const rawAppleModel = String(obj.appleModel ?? obj.modelNumber ?? obj.region ?? '').trim();
  const combinedDesc = [rawModelDesc, rawAppleModel].filter(Boolean).join(' ');

  if (!rawModelDesc && !obj.brand) {
    return null;
  }

  const modelName = cleanModelName(rawModelDesc || rawAppleModel);
  if (!modelName) return null;

  const brand =
    (typeof obj.brand === 'string' && obj.brand.trim()) || inferBrandFromModelName(modelName);
  const storage =
    (typeof obj.storage === 'string' && extractNormalizedStorage(obj.storage)) ||
    extractNormalizedStorage(combinedDesc) ||
    (typeof obj.capacity === 'string' ? extractNormalizedStorage(obj.capacity) : '');
  const color =
    (typeof obj.color === 'string' && (extractNormalizedColor(obj.color) || obj.color.trim())) ||
    extractNormalizedColor(combinedDesc);

  const explicitSimType = String(obj.simType ?? obj.sim_type ?? '').trim();
  const simType: ExternalSimType =
    explicitSimType === 'eSIM' ||
    explicitSimType === 'Dual SIM' ||
    explicitSimType === 'SIM + eSIM'
      ? explicitSimType
      : inferSimTypeFromText(combinedDesc);

  const fmiStatus = parseFmiStatus(
    obj.fmiStatus ?? obj.fmi_status ?? obj.fmiOn ?? obj.fmi ?? obj.findMyIphone ?? obj.findMy,
  );
  const simLock = parseSimLockStatus(
    obj.simLock ?? obj.sim_lock ?? obj.simlock ?? obj.carrierLock,
  );
  const warrantyStatus =
    typeof obj.warrantyStatus === 'string'
      ? obj.warrantyStatus.trim()
      : typeof obj.warranty_status === 'string'
        ? obj.warranty_status.trim()
        : typeof obj.coverage === 'string'
          ? obj.coverage.trim()
          : undefined;

  return {
    imei: normalizedImei || normalizeImeiOrSerialInput(String(obj.imei ?? root.imei ?? '')),
    brand,
    modelName,
    storage,
    color,
    simType,
    fmiStatus,
    simLock,
    warrantyStatus: warrantyStatus || undefined,
    rawModelDescription: rawModelDesc || undefined,
    checkedAt,
    source: 'external_api',
  };
}

function pruneCacheEntries(map: ExternalImeiCacheMap, nowMs = Date.now()): ExternalImeiCacheMap {
  const validEntries = Object.entries(map).filter(([, entry]) => {
    const ts = Date.parse(entry.checkedAt);
    if (!Number.isFinite(ts)) return false;
    return nowMs - ts <= EXTERNAL_IMEI_CACHE_TTL_MS;
  });

  if (validEntries.length <= EXTERNAL_IMEI_CACHE_MAX_ITEMS) {
    return Object.fromEntries(validEntries);
  }

  validEntries.sort((a, b) => Date.parse(b[1].checkedAt) - Date.parse(a[1].checkedAt));
  return Object.fromEntries(validEntries.slice(0, EXTERNAL_IMEI_CACHE_MAX_ITEMS));
}

export function readCachedExternalImei(
  rawImei: string,
  nowMs = Date.now(),
): ExternalImeiResult | null {
  const key = normalizeImeiOrSerialInput(rawImei);
  if (!key) return null;
  const current = externalImeiCacheSlot.read();
  const entry = current[key];
  if (!entry) return null;

  const ts = Date.parse(entry.checkedAt);
  if (!Number.isFinite(ts) || nowMs - ts > EXTERNAL_IMEI_CACHE_TTL_MS) {
    const pruned = pruneCacheEntries(current, nowMs);
    externalImeiCacheSlot.write(pruned);
    return null;
  }

  return {
    ...entry,
    source: 'cache',
  };
}

export function saveExternalImeiToCache(result: ExternalImeiResult): void {
  const key = normalizeImeiOrSerialInput(result.imei);
  if (!key) return;
  const current = externalImeiCacheSlot.read();
  const next: ExternalImeiCacheMap = {
    ...current,
    [key]: {
      imei: key,
      brand: result.brand,
      modelName: result.modelName,
      storage: result.storage,
      color: result.color,
      simType: result.simType,
      fmiStatus: result.fmiStatus,
      simLock: result.simLock,
      warrantyStatus: result.warrantyStatus,
      rawModelDescription: result.rawModelDescription,
      checkedAt: result.checkedAt,
    },
  };
  externalImeiCacheSlot.write(pruneCacheEntries(next));
}

export function getExternalImeiCacheStats(nowMs = Date.now()): {
  count: number;
  oldestCheckedAt: string | null;
} {
  const current = pruneCacheEntries(externalImeiCacheSlot.read(), nowMs);
  const values = Object.values(current);
  if (values.length === 0) {
    return { count: 0, oldestCheckedAt: null };
  }
  values.sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt));
  return {
    count: values.length,
    oldestCheckedAt: values[0]?.checkedAt ?? null,
  };
}

export function clearExternalImeiCache(): void {
  externalImeiCacheSlot.write({});
}

const inFlightExternalImeiRequests = new Map<string, Promise<ExternalImeiResult | null>>();

/**
 * Гарантирует, что запросы внешнего IMEI-API идут строго через локальный Nginx-прокси
 * (`/ext/...` или `/api/...`), исключая прямые CORS-вызовы и утечку ключей из браузера.
 */
export function normalizeLocalProxyEndpoint(rawEndpoint?: string): string {
  const trimmed = String(rawEndpoint ?? '').trim();
  if (!trimmed) return '/ext/imei-check';
  if (/^\/(ext|api)\//i.test(trimmed) && !trimmed.startsWith('//') && !/^[a-z]+:/i.test(trimmed)) {
    return trimmed;
  }
  return '/ext/imei-check';
}

function createAbortTimeoutSignal(timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return {
      signal: AbortSignal.timeout(timeoutMs),
      cleanup: () => {},
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

/**
 * Проверяет IMEI / Apple S/N через локальный кэш `crm_imei_api_cache_v1` или внешний прокси `/ext/imei-check`.
 * Жёсткий таймаут 5000ms; при любой сетевой ошибке возвращает `null` для мгновенного отката на локальную базу TAC.
 */
export async function lookupExternalImei(
  rawImei: string,
  options: ExternalImeiLookupOptions = {},
): Promise<ExternalImeiResult | null> {
  const normalized = normalizeImeiOrSerialInput(rawImei);
  if (!isValidImeiOrAppleSerial(normalized)) {
    return null;
  }

  if (!options.bypassCache) {
    const cached = readCachedExternalImei(normalized);
    if (cached) {
      recordUsageEvent('cache_hit');
      return cached;
    }
  }

  const safeDailyLimit =
    typeof options.dailyLimit === 'number' && options.dailyLimit > 0
      ? Math.floor(options.dailyLimit)
      : 0;
  if (safeDailyLimit > 0 && isExternalImeiDailyLimitReached(safeDailyLimit)) {
    recordUsageEvent('limit_blocked');
    return null;
  }

  const endpoint = normalizeLocalProxyEndpoint(options.endpoint);
  const separator = endpoint.includes('?') ? '&' : '?';
  const providerParam = options.provider ? `&provider=${encodeURIComponent(options.provider)}` : '';
  const url = `${endpoint}${separator}imei=${encodeURIComponent(normalized)}${providerParam}`;
  const inFlightKey = `${endpoint}|${options.provider ?? ''}|${normalized}`;

  if (!options.bypassCache) {
    const existingInFlight = inFlightExternalImeiRequests.get(inFlightKey);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? Math.min(options.timeoutMs, EXTERNAL_IMEI_TIMEOUT_MS)
      : EXTERNAL_IMEI_TIMEOUT_MS;

  const fetchImpl = options.fetcher ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) return null;

  const requestPromise = (async (): Promise<ExternalImeiResult | null> => {
    const { signal, cleanup } = createAbortTimeoutSignal(timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json, text/plain;q=0.9',
        },
        signal,
      });
      if (!response.ok) {
        return null;
      }

      const contentType = response.headers.get('content-type') || '';
      const rawPayload: unknown = contentType.includes('application/json')
        ? await response.json()
        : await response.text().then((txt) => {
            try {
              return JSON.parse(txt) as unknown;
            } catch {
              return txt;
            }
          });

      const parsed = parseExternalImeiResponse(rawPayload, normalized);
      if (!parsed) {
        return null;
      }

      const nginxCacheHeader = (response.headers.get('x-imei-cache') || '').trim().toUpperCase();
      const servedFromServerCache = nginxCacheHeader === 'HIT';
      const finalResult: ExternalImeiResult = servedFromServerCache
        ? { ...parsed, source: 'cache' }
        : parsed;

      recordUsageEvent(servedFromServerCache ? 'cache_hit' : 'api_call');
      saveExternalImeiToCache(finalResult);

      // Автоматическое обучение локального словаря TAC -> Модель для 15-значных IMEI
      if (/^\d{15}$/.test(normalized) && finalResult.modelName) {
        rememberCustomTacModel(normalized, {
          brand: finalResult.brand,
          modelName: finalResult.modelName,
          storage: finalResult.storage || undefined,
          color: finalResult.color || undefined,
        });
      }

      return finalResult;
    } catch {
      return null;
    } finally {
      cleanup();
      inFlightExternalImeiRequests.delete(inFlightKey);
    }
  })();

  if (!options.bypassCache) {
    inFlightExternalImeiRequests.set(inFlightKey, requestPromise);
  }
  return requestPromise;
}

export async function testExternalImeiConnection(
  endpoint = '/ext/imei-check',
  provider: ExternalImeiProvider = 'ifreeicloud',
  fetcher?: typeof fetch,
): Promise<{ ok: boolean; status?: number; message: string; latencyMs: number }> {
  const startedAt = Date.now();
  const cleanEndpoint = normalizeLocalProxyEndpoint(endpoint);
  const separator = cleanEndpoint.includes('?') ? '&' : '?';
  const url = `${cleanEndpoint}${separator}ping=1&provider=${encodeURIComponent(provider)}`;
  const fetchImpl = fetcher ?? (typeof fetch === 'function' ? fetch : null);

  if (!fetchImpl) {
    return {
      ok: false,
      message: 'Fetch API недоступен в текущем окружении',
      latencyMs: 0,
    };
  }

  const { signal, cleanup } = createAbortTimeoutSignal(EXTERNAL_IMEI_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json, text/plain;q=0.9' },
      signal,
    });
    const latencyMs = Date.now() - startedAt;
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        message: `Прокси ${cleanEndpoint} отвечает (HTTP ${res.status}, ${latencyMs} мс)`,
        latencyMs,
      };
    }
    if (res.status === 400 || res.status === 422) {
      return {
        ok: true,
        status: res.status,
        message: `Прокси ${cleanEndpoint} доступен (HTTP ${res.status} на тестовый ping, ${latencyMs} мс)`,
        latencyMs,
      };
    }
    return {
      ok: false,
      status: res.status,
      message: `Прокси вернул HTTP ${res.status} — проверьте блок location /ext/imei-check в Nginx`,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    return {
      ok: false,
      message:
        err instanceof Error && err.name === 'TimeoutError'
          ? 'Таймаут 5000 мс — провайдер или прокси не отвечает'
          : 'Не удалось подключиться к /ext/imei-check — проверьте Nginx и доступность провайдера',
      latencyMs,
    };
  } finally {
    cleanup();
  }
}
