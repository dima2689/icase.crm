import { getQueryScope, setQueryScope } from '../core/workspace/queryKeys';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

export const OFFLINE_IDB_NAME = 'crm_offline_cache_v1';
export const OFFLINE_IDB_VERSION = 1;
export const OFFLINE_IDB_STORE = 'kv';
export const RQ_CACHE_STORAGE_KEY = 'crm_rq_cache_v1';

const SNAPSHOT_IDB_KEY = 'tanstack_readonly_snapshot_v1';
const STATS_IDB_KEY = 'offline_cache_stats_v1';
const STARTUP_AUTH_PREFIX = 'startup_auth_ctx:';

/** Интервал debounce для фоновой записи снимка QueryCache (4 секунды — не блокирует работу кассира в POS) */
export const OFFLINE_PERSIST_DEBOUNCE_MS = 4_000;
/** Жёсткий троттлинг между записями снимка в IndexedDB: не чаще 1 раза в 10 секунд */
export const OFFLINE_PERSIST_MIN_INTERVAL_MS = 10_000;
/** Максимальный размер персистентного снимка каталогов: 2.5 МБ */
export const OFFLINE_SNAPSHOT_MAX_BYTES = 2_621_440;
/** Таймаут открытия и транзакций IndexedDB: 1200 мс (защита от блокировки другой вкладкой) */
export const OFFLINE_IDB_OPEN_TIMEOUT_MS = 1_200;
/** Максимальное время ожидания гидратации стартового кэша: 1500 мс */
export const RQ_HYDRATION_TIMEOUT_MS = 1_500;

export const OFFLINE_CACHE_UPDATED_EVENT = 'crm-offline-cache-updated';

const ALLOWED_READONLY_ROOTS = new Set<string>([
  'posCatalog',
  'stockList',
  'stores',
  'shopSettings',
  'preorderCatalogModels',
  'servicePriceCatalog',
  'serviceParts',
]);

const COMPACT_PRIORITY_ROOTS = new Set<string>([
  'stores',
  'shopSettings',
  'servicePriceCatalog',
  'preorderCatalogModels',
  'posCatalog',
]);

export interface PersistedQueryRecord {
  queryHash: string;
  queryKey: QueryKey;
  data: unknown;
  dataUpdatedAt: number;
}

export interface PersistedQuerySnapshotV1 {
  version: 1;
  lastSyncedAt: string | null;
  savedAt: string;
  queries: PersistedQueryRecord[];
}

export interface OfflineCacheStats {
  lastSyncedAt: string | null;
  queriesCount: number;
  catalogProductsCount: number;
  stockRowsCount: number;
  categoriesCount: number;
  storesCount: number;
  clientsCount: number;
  totalItemsCount: number;
  approxBytes: number;
}

const EMPTY_STATS: OfflineCacheStats = {
  lastSyncedAt: null,
  queriesCount: 0,
  catalogProductsCount: 0,
  stockRowsCount: 0,
  categoriesCount: 0,
  storesCount: 0,
  clientsCount: 0,
  totalItemsCount: 0,
  approxBytes: 0,
};

const memoryFallbackStore = new Map<string, unknown>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let idbBlocked = false;

const hydratedDataByKeyHash = new Map<string, unknown>();
let currentStats: OfflineCacheStats = { ...EMPTY_STATS };
let isHydratingSnapshot = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let lastPersistExecutedAtMs = 0;
let lastPersistedSignature = '';

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (idbBlocked || typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(guardTimer);
      resolve(db);
    };

    const guardTimer = setTimeout(() => {
      dbPromise = null;
      finish(null);
    }, OFFLINE_IDB_OPEN_TIMEOUT_MS);

    try {
      const request = window.indexedDB.open(OFFLINE_IDB_NAME, OFFLINE_IDB_VERSION);

      request.onupgradeneeded = () => {
        try {
          const db = request.result;
          if (!db.objectStoreNames.contains(OFFLINE_IDB_STORE)) {
            db.createObjectStore(OFFLINE_IDB_STORE);
          }
        } catch {
          // ignore upgrade error and fall back gracefully
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
          dbPromise = null;
        };
        finish(db);
      };

      request.onerror = () => {
        idbBlocked = true;
        dbPromise = null;
        finish(null);
      };

      request.onblocked = () => {
        dbPromise = null;
        finish(null);
      };
    } catch {
      idbBlocked = true;
      dbPromise = null;
      finish(null);
    }
  });

  return dbPromise;
}

export async function idbGet<T = unknown>(key: string): Promise<T | undefined> {
  const db = await openOfflineDb();
  if (!db) {
    return memoryFallbackStore.get(key) as T | undefined;
  }

  return new Promise<T | undefined>((resolve) => {
    let settled = false;
    const finish = (val: T | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(guardTimer);
      resolve(val);
    };
    const guardTimer = setTimeout(() => {
      finish(memoryFallbackStore.get(key) as T | undefined);
    }, OFFLINE_IDB_OPEN_TIMEOUT_MS);

    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, 'readonly');
      const store = tx.objectStore(OFFLINE_IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        finish(req.result as T | undefined);
      };
      req.onerror = () => {
        finish(memoryFallbackStore.get(key) as T | undefined);
      };
      tx.onabort = () => {
        finish(memoryFallbackStore.get(key) as T | undefined);
      };
    } catch {
      dbPromise = null;
      finish(memoryFallbackStore.get(key) as T | undefined);
    }
  });
}

export async function idbSet<T = unknown>(key: string, value: T): Promise<void> {
  memoryFallbackStore.set(key, value);
  const db = await openOfflineDb();
  if (!db) return;

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guardTimer);
      resolve();
    };
    const guardTimer = setTimeout(finish, OFFLINE_IDB_OPEN_TIMEOUT_MS);

    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, 'readwrite');
      const store = tx.objectStore(OFFLINE_IDB_STORE);
      store.put(value, key);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      dbPromise = null;
      finish();
    }
  });
}

export async function idbDel(key: string): Promise<void> {
  memoryFallbackStore.delete(key);
  const db = await openOfflineDb();
  if (!db) return;

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guardTimer);
      resolve();
    };
    const guardTimer = setTimeout(finish, OFFLINE_IDB_OPEN_TIMEOUT_MS);

    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, 'readwrite');
      const store = tx.objectStore(OFFLINE_IDB_STORE);
      store.delete(key);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      dbPromise = null;
      finish();
    }
  });
}

export async function idbClear(): Promise<void> {
  memoryFallbackStore.clear();
  const db = await openOfflineDb();
  if (!db) return;

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guardTimer);
      resolve();
    };
    const guardTimer = setTimeout(finish, OFFLINE_IDB_OPEN_TIMEOUT_MS);

    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, 'readwrite');
      const store = tx.objectStore(OFFLINE_IDB_STORE);
      store.clear();
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      dbPromise = null;
      finish();
    }
  });
}

export function stableQueryKeyHash(queryKey: QueryKey): string {
  try {
    return JSON.stringify(queryKey);
  } catch {
    return String(queryKey);
  }
}

export function isEligibleOfflineQueryKey(queryKey: QueryKey): boolean {
  if (!Array.isArray(queryKey) || queryKey.length === 0) return false;
  const root = String(queryKey[0] ?? '');
  if (ALLOWED_READONLY_ROOTS.has(root)) {
    return true;
  }
  if (root === 'clients' && queryKey[1] === 'list') {
    return true;
  }
  if (root === 'settings' && queryKey[1] === 'points') {
    return true;
  }
  return false;
}

export function stripHeavyInlineBase64(value: unknown, depth = 0): unknown {
  if (depth > 4 || value == null) return value;
  if (typeof value === 'string') {
    if (value.length > 2048 && value.startsWith('data:image/')) {
      return '';
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (depth >= 3) return value;
    let mutated = false;
    const out = value.map((entry) => {
      const cleaned = stripHeavyInlineBase64(entry, depth + 1);
      if (cleaned !== entry) mutated = true;
      return cleaned;
    });
    return mutated ? out : value;
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    let mutated = false;
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      const cleaned = stripHeavyInlineBase64(v, depth + 1);
      if (cleaned !== v) mutated = true;
      next[k] = cleaned;
    }
    return mutated ? next : value;
  }
  return value;
}

function emitOfflineCacheUpdated(stats: OfflineCacheStats): void {
  currentStats = stats;
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent<OfflineCacheStats>(OFFLINE_CACHE_UPDATED_EVENT, {
          detail: stats,
        }),
      );
    } catch {
      // ignore CustomEvent errors
    }
  }
}

export function getOfflineCacheStatsSync(): OfflineCacheStats {
  return currentStats;
}

function computeStatsFromRecords(
  records: PersistedQueryRecord[],
  lastSyncedAt: string | null,
): OfflineCacheStats {
  const uniqueProductIds = new Set<string>();
  const uniqueCategoryNames = new Set<string>();
  let maxCatalogItems = 0;
  let maxStockRows = 0;
  let maxStores = 0;
  let maxClients = 0;

  for (const rec of records) {
    if (!Array.isArray(rec.queryKey) || rec.queryKey.length === 0) continue;
    const root = String(rec.queryKey[0] ?? '');

    if (root === 'posCatalog' && Array.isArray(rec.data)) {
      maxCatalogItems = Math.max(maxCatalogItems, rec.data.length);
      for (const item of rec.data as Array<Record<string, unknown>>) {
        if (item?.productId) uniqueProductIds.add(String(item.productId));
        else if (item?.id) uniqueProductIds.add(String(item.id));
        if (item?.categoryName) uniqueCategoryNames.add(String(item.categoryName));
      }
    } else if (root === 'stockList' && rec.data && typeof rec.data === 'object') {
      const payload = rec.data as {
        rows?: unknown[];
        categories?: unknown[];
        products?: Array<{ id?: string }>;
      };
      if (Array.isArray(payload.rows)) {
        maxStockRows = Math.max(maxStockRows, payload.rows.length);
      }
      if (Array.isArray(payload.categories)) {
        for (const cat of payload.categories as Array<{ id?: string; name?: string }>) {
          const label = String(cat?.name || cat?.id || '').trim();
          if (label) uniqueCategoryNames.add(label);
        }
      }
      if (Array.isArray(payload.products)) {
        for (const prod of payload.products) {
          if (prod?.id) uniqueProductIds.add(String(prod.id));
        }
      }
    } else if (
      (root === 'stores' || (root === 'settings' && rec.queryKey[1] === 'points')) &&
      Array.isArray(rec.data)
    ) {
      maxStores = Math.max(maxStores, rec.data.length);
    } else if (root === 'clients' && rec.queryKey[1] === 'list' && Array.isArray(rec.data)) {
      maxClients = Math.max(maxClients, rec.data.length);
    }
  }

  const catalogProductsCount = Math.max(uniqueProductIds.size, maxCatalogItems);
  const stockRowsCount = maxStockRows;
  const categoriesCount = uniqueCategoryNames.size;
  const storesCount = maxStores;
  const clientsCount = maxClients;
  const totalItemsCount = Math.max(catalogProductsCount, stockRowsCount) + clientsCount;
  const approxBytes =
    records.length > 0
      ? Math.max(
          512,
          catalogProductsCount * 420 +
            stockRowsCount * 480 +
            clientsCount * 220 +
            storesCount * 180,
        )
      : 0;

  return {
    lastSyncedAt,
    queriesCount: records.length,
    catalogProductsCount,
    stockRowsCount,
    categoriesCount,
    storesCount,
    clientsCount,
    totalItemsCount,
    approxBytes,
  };
}

function enforceSnapshotByteCap(records: PersistedQueryRecord[]): PersistedQueryRecord[] {
  const initialStats = computeStatsFromRecords(records, null);
  if (initialStats.approxBytes <= OFFLINE_SNAPSHOT_MAX_BYTES) {
    return records;
  }
  // Если снимок превышает 2.5 МБ — оставляем только лёгкие приоритетные справочники (точки, прайс услуг, каталог POS)
  const lightRecords = records.filter((rec) => {
    const root = Array.isArray(rec.queryKey) ? String(rec.queryKey[0] ?? '') : '';
    return COMPACT_PRIORITY_ROOTS.has(root) || (root === 'settings' && rec.queryKey[1] === 'points');
  });
  const lightStats = computeStatsFromRecords(lightRecords, null);
  if (lightStats.approxBytes <= OFFLINE_SNAPSHOT_MAX_BYTES) {
    return lightRecords;
  }
  // Экстремально большой каталог POS (> 6000 позиций) — оставляем точки и настройки
  return lightRecords.filter((rec) => {
    const root = Array.isArray(rec.queryKey) ? String(rec.queryKey[0] ?? '') : '';
    return root !== 'posCatalog';
  });
}

let sessionRevision = 0;
const snapshotId = (scope: string) => scope ? SNAPSHOT_IDB_KEY + ':' + scope : SNAPSHOT_IDB_KEY;
const statsId = (scope: string) => scope ? STATS_IDB_KEY + ':' + scope : STATS_IDB_KEY;

// Смена сеанса инвалидирует и незавершённые чтения, даже при повторном входе того же сотрудника.
export function switchOfflineSession(client: QueryClient, next: string): void {
  if (next === getQueryScope() && next) return;
  const previous = getQueryScope();
  ++sessionRevision;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  hydratedDataByKeyHash.clear();
  lastPersistExecutedAtMs = 0;
  lastPersistedSignature = '';
  isHydratingSnapshot = false;
  client.clear();
  setQueryScope(next);
  emitOfflineCacheUpdated({ ...EMPTY_STATS });
  if (previous) {
    void idbDel(snapshotId(previous));
    void idbDel(statsId(previous));
  }
}

export async function persistOfflineQuerySnapshot(
  queryClient: QueryClient,
  options?: { updateSyncTimestamp?: boolean; force?: boolean },
): Promise<OfflineCacheStats> {
  const revision = sessionRevision;
  const scope = getQueryScope();
  const allQueries = queryClient.getQueryCache().getAll();
  const rawRecords: PersistedQueryRecord[] = [];
  const sigParts: string[] = [];

  for (const q of allQueries) {
    if (!isEligibleOfflineQueryKey(q.queryKey)) continue;
    if (q.state.status !== 'success' || q.state.data === undefined) continue;
    const hash = stableQueryKeyHash(q.queryKey);
    const updatedAt = q.state.dataUpdatedAt || 0;
    sigParts.push(`${hash}@${updatedAt}`);
    const sanitizedData = stripHeavyInlineBase64(q.state.data);
    hydratedDataByKeyHash.set(hash, sanitizedData);
    rawRecords.push({
      queryHash: hash,
      queryKey: q.queryKey,
      data: sanitizedData,
      dataUpdatedAt: updatedAt || Date.now(),
    });
  }

  const nextSignature = sigParts.sort().join('|');
  if (!options?.force && !options?.updateSyncTimestamp && nextSignature === lastPersistedSignature) {
    return currentStats;
  }

  const records = enforceSnapshotByteCap(rawRecords);
  lastPersistedSignature = nextSignature;
  lastPersistExecutedAtMs = Date.now();

  const nextSyncedAt =
    options?.updateSyncTimestamp || (!currentStats.lastSyncedAt && records.length > 0)
      ? new Date().toISOString()
      : currentStats.lastSyncedAt;

  const snapshot: PersistedQuerySnapshotV1 = {
    version: 1,
    lastSyncedAt: nextSyncedAt,
    savedAt: new Date().toISOString(),
    queries: records,
  };

  await idbSet(snapshotId(scope), snapshot);
  if (revision !== sessionRevision) return currentStats;
  const nextStats = computeStatsFromRecords(records, nextSyncedAt);
  await idbSet(statsId(scope), nextStats);
  if (revision === sessionRevision) emitOfflineCacheUpdated(nextStats);
  return nextStats;
}

export function scheduleOfflineSnapshotPersist(
  queryClient: QueryClient,
  updateSyncTimestamp = false,
): void {
  if (isHydratingSnapshot) return;
  const shouldBumpSync =
    updateSyncTimestamp && (typeof navigator === 'undefined' || navigator.onLine);

  if (persistTimer) {
    clearTimeout(persistTimer);
  }

  const elapsedSinceLast = Date.now() - lastPersistExecutedAtMs;
  const minThrottleWait =
    lastPersistExecutedAtMs > 0
      ? Math.max(0, OFFLINE_PERSIST_MIN_INTERVAL_MS - elapsedSinceLast)
      : 0;
  const waitMs = Math.max(OFFLINE_PERSIST_DEBOUNCE_MS, minThrottleWait);

  persistTimer = setTimeout(() => {
    persistTimer = null;
    const runPersist = () => {
      void persistOfflineQuerySnapshot(queryClient, {
        updateSyncTimestamp: shouldBumpSync,
      });
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (
        window as Window & {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(runPersist, { timeout: 2500 });
    } else {
      runPersist();
    }
  }, waitMs);
}

/**
 * Гидратирует QueryClient из IndexedDB при старте приложения со сторожевым таймером 1500 мс.
 * При повреждённом снимке очищает только временный кэш запросов (НЕ затрагивая `crm_offline_outbox_v1`).
 */
export async function hydrateOfflineQueryCache(
  queryClient: QueryClient,
): Promise<OfflineCacheStats> {
  const scope = getQueryScope();
  const revision = sessionRevision;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const hydrateWork = (async (): Promise<OfflineCacheStats> => {
    try {
      // Самоисцеление устаревшего/битого localStorage-ключа crm_rq_cache_v1, если он остался от старых сборок
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          const rawRq = window.localStorage.getItem(RQ_CACHE_STORAGE_KEY);
          if (rawRq) {
            if (rawRq.length > OFFLINE_SNAPSHOT_MAX_BYTES) {
              window.localStorage.removeItem(RQ_CACHE_STORAGE_KEY);
            } else {
              JSON.parse(rawRq);
            }
          }
        } catch {
          try {
            window.localStorage.removeItem(RQ_CACHE_STORAGE_KEY);
          } catch {
            // ignore
          }
        }
      }

      const snapshot = await idbGet<PersistedQuerySnapshotV1>(snapshotId(scope));
      if (timedOut || revision !== sessionRevision) return currentStats;

      if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.queries)) {
        if (snapshot !== undefined) {
          // Снимок повреждён или имеет несовместимую схему — удаляем только временный снимок
          void idbDel(snapshotId(scope));
        }
        const savedStats = await idbGet<OfflineCacheStats>(statsId(scope));
        if (timedOut || revision !== sessionRevision) return currentStats;
        if (savedStats && typeof savedStats === 'object') {
          emitOfflineCacheUpdated(savedStats);
          return savedStats;
        }
        return currentStats;
      }

      isHydratingSnapshot = true;
      try {
        for (const entry of snapshot.queries) {
          if (
            !entry ||
            typeof entry !== 'object' ||
            !isEligibleOfflineQueryKey(entry.queryKey) ||
            entry.data === undefined
          ) {
            continue;
          }
          const hash = entry.queryHash || stableQueryKeyHash(entry.queryKey);
          hydratedDataByKeyHash.set(hash, entry.data);
          queryClient.setQueryData(entry.queryKey, entry.data, {
            updatedAt: entry.dataUpdatedAt || Date.now(),
          });
        }
      } finally {
        isHydratingSnapshot = false;
      }

      const stats = computeStatsFromRecords(snapshot.queries, snapshot.lastSyncedAt ?? null);
      emitOfflineCacheUpdated(stats);
      return stats;
    } catch {
      if (revision !== sessionRevision) return currentStats;
      isHydratingSnapshot = false;
      void idbDel(snapshotId(scope));
      return currentStats;
    }
  })();

  const timeoutGuard = new Promise<OfflineCacheStats>((resolve) => {
    watchdogTimer = setTimeout(() => {
      timedOut = true;
      isHydratingSnapshot = false;
      resolve(currentStats);
    }, RQ_HYDRATION_TIMEOUT_MS);
  });

  try {
    return await Promise.race([hydrateWork, timeoutGuard]);
  } finally {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
    }
  }
}

export function subscribeOfflineQueryCache(queryClient: QueryClient): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (isHydratingSnapshot) return;
    if (!event?.query || !isEligibleOfflineQueryKey(event.query.queryKey)) return;

    if (
      event.type === 'updated' &&
      event.action?.type === 'success' &&
      event.query.state.data !== undefined
    ) {
      const hash = stableQueryKeyHash(event.query.queryKey);
      hydratedDataByKeyHash.set(hash, event.query.state.data);
      const isOnlineNow = typeof navigator === 'undefined' || navigator.onLine;
      scheduleOfflineSnapshotPersist(queryClient, isOnlineNow);
    }
  });
}

export function isLikelyNetworkOfflineError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return true;
  }
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : String(error ?? '');
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet_disconnected|err_network|network error|превышено время ожидания/i.test(
    msg,
  );
}

async function readSingleCachedQueryFromIdb<T>(queryHash: string): Promise<T | undefined> {
  const revision = sessionRevision;
  const scope = getQueryScope();
  const mem = hydratedDataByKeyHash.get(queryHash);
  if (mem !== undefined) return mem as T;

  const snapshot = await idbGet<PersistedQuerySnapshotV1>(snapshotId(scope));
  if (revision !== sessionRevision || !snapshot?.queries) return undefined;
  const hit = snapshot.queries.find((q) => q.queryHash === queryHash);
  if (hit && hit.data !== undefined) {
    hydratedDataByKeyHash.set(queryHash, hit.data);
    return hit.data as T;
  }
  return undefined;
}

export async function withOfflineQueryFallback<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  fetcher: () => Promise<T>,
): Promise<T> {
  const revision = sessionRevision;
  const hash = stableQueryKeyHash(queryKey);
  const eligible = isEligibleOfflineQueryKey(queryKey);
  const existingInClient = queryClient.getQueryData<T>(queryKey);
  const existingInMem =
    existingInClient !== undefined
      ? existingInClient
      : (hydratedDataByKeyHash.get(hash) as T | undefined);

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    if (existingInMem !== undefined) {
      return existingInMem;
    }
    if (eligible) {
      const fromIdb = await readSingleCachedQueryFromIdb<T>(hash);
      if (fromIdb !== undefined) {
        return fromIdb;
      }
    }
  }

  try {
    const fresh = await fetcher();
    if (revision !== sessionRevision) throw new Error('Рабочий сеанс изменился');
    if (eligible) {
      hydratedDataByKeyHash.set(hash, fresh);
      scheduleOfflineSnapshotPersist(queryClient, true);
    }
    return fresh;
  } catch (err) {
    if (revision !== sessionRevision) throw err;
    if (isLikelyNetworkOfflineError(err)) {
      if (existingInMem !== undefined) {
        return existingInMem;
      }
      if (eligible) {
        const fromIdb = await readSingleCachedQueryFromIdb<T>(hash);
        if (fromIdb !== undefined) {
          return fromIdb;
        }
      }
    }
    throw err;
  }
}

export async function clearOfflineCatalogCache(
  queryClient?: QueryClient,
): Promise<OfflineCacheStats> {
  const scope = getQueryScope();
  ++sessionRevision;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  lastPersistedSignature = '';
  lastPersistExecutedAtMs = 0;
  hydratedDataByKeyHash.clear();
  await idbDel(snapshotId(scope));
  await idbDel(statsId(scope));

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(RQ_CACHE_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  if (queryClient && (typeof navigator === 'undefined' || navigator.onLine)) {
    queryClient.removeQueries({
      predicate: (q) => isEligibleOfflineQueryKey(q.queryKey),
    });
  }

  const cleared: OfflineCacheStats = { ...EMPTY_STATS };
  emitOfflineCacheUpdated(cleared);
  return cleared;
}

export async function saveCachedStartupAuthContext<T>(
  userId: string,
  context: T,
): Promise<void> {
  if (!userId) return;
  await idbSet(`${STARTUP_AUTH_PREFIX}${userId}`, {
    savedAt: new Date().toISOString(),
    context,
  });
}

export async function loadCachedStartupAuthContext<T>(userId: string): Promise<T | undefined> {
  if (!userId) return undefined;
  const wrapped = await idbGet<{ savedAt?: string; context?: T }>(
    `${STARTUP_AUTH_PREFIX}${userId}`,
  );
  return wrapped?.context;
}

export function formatOfflineSyncTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'ранее в этой смене';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'ранее в этой смене';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
