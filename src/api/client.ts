import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createTimedFetch } from '../core/api/serverClock';

function resolveSupabaseConfig() {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
  const winCfg = typeof window !== 'undefined' ? window.ICASE_CONFIG : undefined;

  const rawUrl = envUrl || (winCfg?.supabaseUrl ?? '').trim();
  const anonKey = envKey || (winCfg?.supabaseKey ?? '').trim();

  const url =
    rawUrl.startsWith('/') && typeof window !== 'undefined'
      ? `${window.location.origin}${rawUrl}`
      : rawUrl;

  return {
    url,
    anonKey,
    isConfigured: Boolean(
      url &&
        anonKey &&
        !url.includes('SUPABASE_URL.supabase.co') &&
        anonKey !== 'ANON_KEY_PLACEHOLDER',
    ),
  };
}

const IDB_SESSION_GUARD_MS = 1_200;

function readSessionMirror(mirrorKey: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(mirrorKey);
  } catch {
    return null;
  }
}

function writeSessionMirror(mirrorKey: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(mirrorKey, value);
  } catch {
    // ignore storage restrictions
  }
}

function removeSessionMirror(mirrorKey: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(mirrorKey);
  } catch {
    // ignore storage restrictions
  }
}

export function createIndexedDbSessionStorage(dbNamespace: string) {
  const memoryFallback = new Map<string, string>();
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  const mirrorKeyFor = (key: string) => `icase_session_mirror:${dbNamespace}:${key}`;

  function openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = new Promise<IDBDatabase | null>((resolve) => {
        let settled = false;
        const finish = (db: IDBDatabase | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(db);
        };
        const timer = setTimeout(() => {
          dbPromise = null;
          finish(null);
        }, IDB_SESSION_GUARD_MS);

        try {
          const req = indexedDB.open(`icase-session-${dbNamespace}`, 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains('sessions')) {
              req.result.createObjectStore('sessions');
            }
          };
          req.onsuccess = () => {
            const db = req.result;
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
          req.onerror = () => {
            dbPromise = null;
            finish(null);
          };
          req.onblocked = () => {
            dbPromise = null;
            finish(null);
          };
        } catch {
          dbPromise = null;
          finish(null);
        }
      });
    }
    return dbPromise;
  }

  return {
    async getItem(key: string): Promise<string | null> {
      const mKey = mirrorKeyFor(key);
      const db = await openDb();
      if (!db) {
        return memoryFallback.get(key) ?? readSessionMirror(mKey);
      }
      return new Promise((resolve) => {
        let settled = false;
        const finish = (val: string | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        };
        const timer = setTimeout(() => {
          finish(memoryFallback.get(key) ?? readSessionMirror(mKey));
        }, IDB_SESSION_GUARD_MS);

        try {
          const tx = db.transaction('sessions', 'readonly');
          const req = tx.objectStore('sessions').get(key);
          tx.oncomplete = () => {
            const hit = (req.result as string | undefined) ?? null;
            if (hit !== null) {
              memoryFallback.set(key, hit);
              finish(hit);
            } else {
              finish(memoryFallback.get(key) ?? readSessionMirror(mKey));
            }
          };
          tx.onerror = () => finish(memoryFallback.get(key) ?? readSessionMirror(mKey));
          tx.onabort = () => finish(memoryFallback.get(key) ?? readSessionMirror(mKey));
        } catch {
          dbPromise = null;
          finish(memoryFallback.get(key) ?? readSessionMirror(mKey));
        }
      });
    },
    async setItem(key: string, value: string): Promise<void> {
      memoryFallback.set(key, value);
      writeSessionMirror(mirrorKeyFor(key), value);
      const db = await openDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, IDB_SESSION_GUARD_MS);
        try {
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').put(value, key);
          tx.oncomplete = finish;
          tx.onerror = finish;
          tx.onabort = finish;
        } catch {
          dbPromise = null;
          finish();
        }
      });
    },
    async removeItem(key: string): Promise<void> {
      memoryFallback.delete(key);
      removeSessionMirror(mirrorKeyFor(key));
      const db = await openDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, IDB_SESSION_GUARD_MS);
        try {
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').delete(key);
          tx.oncomplete = finish;
          tx.onerror = finish;
          tx.onabort = finish;
        } catch {
          dbPromise = null;
          finish();
        }
      });
    },
  };
}

export const supabaseConfig = resolveSupabaseConfig();

export const supabase: SupabaseClient = createClient(
  supabaseConfig.url || 'http://127.0.0.1:8000',
  supabaseConfig.anonKey || 'public-anon-placeholder',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      storage: createIndexedDbSessionStorage(supabaseConfig.url || 'local'),
    },
    global: {
      fetch: createTimedFetch(),
    },
  },
);

export const SAFE_PRODUCT_COLUMNS =
  'id,name,category_id,brand,condition,sku,barcode,serial,price,old_price,min_qty,warranty_months,battery_health,diagnostics,kit,track_serial,attrs,catalog_id,model,memory,color,woo_id,on_site,is_archived,created_at';
export const SAFE_UNIT_COLUMNS =
  'id,product_id,imei,imei2,serial_no,part_no,warehouse_id,status,condition,battery_health,diagnostics,kit,price,note,sale_item_id,last_ref,origin_ref,woo_id,on_site,attrs,created_at,updated_at';

let cachedAllowedColumns: Record<string, string> | null = null;
let inFlightAllowedColumnsPromise: Promise<Record<string, string>> | null = null;

export async function resolveAllowedColumns(): Promise<Record<string, string>> {
  if (cachedAllowedColumns) return cachedAllowedColumns;
  if (inFlightAllowedColumnsPromise) return inFlightAllowedColumnsPromise;

  inFlightAllowedColumnsPromise = (async () => {
    try {
      const { data, error } = await supabase.rpc('api_cols', {
        p_tables: ['products', 'units', 'sale_items', 'stock_doc_lines', 'repair_parts'],
      });
      if (!error && data && typeof data === 'object' && Object.keys(data as object).length > 0) {
        cachedAllowedColumns = data as Record<string, string>;
        return cachedAllowedColumns;
      }
    } catch {
      // fallback на явные списки разрешённых колонок без себестоимости
    } finally {
      inFlightAllowedColumnsPromise = null;
    }
    return {};
  })();

  return inFlightAllowedColumnsPromise;
}

export function mapBackendError(err: unknown, context?: string): Error {
  const raw = err as {
    message?: string;
    error_description?: string;
    details?: string;
    code?: string;
    status?: number;
  } | null;
  const msg = String(raw?.message || raw?.error_description || raw?.details || err || 'Ошибка запроса');

  if (/Invalid login credentials/i.test(msg)) return new Error('Неверный email или пароль');
  if (/Email not confirmed/i.test(msg)) return new Error('Подтвердите email по ссылке из письма');
  if (raw?.code === '42501' && msg.startsWith('Операция запрещена')) return new Error(msg);
  if (/JWT|not authenticated/i.test(msg) || raw?.status === 401 || raw?.status === 403) {
    return new Error('Сессия истекла или нет доступа. Войдите снова');
  }
  if (/row-level security|permission denied/i.test(msg)) {
    return new Error(`Недостаточно прав для операции${context ? ` (${context})` : ''}`);
  }
  if (/duplicate key.*customers_phone/i.test(msg)) {
    return new Error('Клиент с таким телефоном уже есть в базе');
  }
  if (/duplicate key.*(sku|barcode|serial|imei)/i.test(msg)) {
    return new Error('Устройство с таким IMEI или штрихкодом уже числится в базе');
  }
  if (/duplicate key.*one_open_shift/i.test(msg)) {
    return new Error('На выбранной точке уже открыта смена');
  }
  if (/Failed to fetch|NetworkError|Load failed|timed? ?out|Превышено время ожидания/i.test(msg)) {
    return new Error('Нет связи с сервером базы данных. Проверьте интернет');
  }
  return new Error(msg);
}

export interface PostgrestPageResult {
  data: unknown[] | null;
  error: unknown;
}

export async function fetchAllPostgrestRows<T = Record<string, unknown>>(
  fetchPage: (from: number, to: number) => PromiseLike<PostgrestPageResult>,
  options?: { pageSize?: number; maxRows?: number; context?: string },
): Promise<T[]> {
  const pageSize = Math.max(1, options?.pageSize ?? 1000);
  const maxRows = Math.max(pageSize, options?.maxRows ?? 25_000);
  const allRows: T[] = [];

  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const end = Math.min(offset + pageSize - 1, maxRows - 1);
    const { data, error } = await fetchPage(offset, end);
    if (error) {
      throw mapBackendError(error, options?.context);
    }
    const batch = Array.isArray(data) ? (data as T[]) : [];
    allRows.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
  }

  return allRows;
}

export async function safeFetchAllPostgrestRows<T = Record<string, unknown>>(
  fetchPage: (from: number, to: number) => PromiseLike<PostgrestPageResult>,
  options?: { pageSize?: number; maxRows?: number; context?: string },
): Promise<T[]> {
  try {
    return await fetchAllPostgrestRows<T>(fetchPage, options);
  } catch {
    return [];
  }
}
