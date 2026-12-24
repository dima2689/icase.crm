import { createClient, type SupabaseClient } from '@supabase/supabase-js';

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

function createIndexedDbSessionStorage(dbNamespace: string) {
  const memoryFallback = new Map<string, string>();
  let dbPromise: Promise<IDBDatabase | null> | null = null;

  function openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = new Promise<IDBDatabase | null>((resolve) => {
        try {
          const req = indexedDB.open(`icase-session-${dbNamespace}`, 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains('sessions')) {
              req.result.createObjectStore('sessions');
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return dbPromise;
  }

  return {
    async getItem(key: string): Promise<string | null> {
      const db = await openDb();
      if (!db) return memoryFallback.get(key) ?? null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('sessions', 'readonly');
          const req = tx.objectStore('sessions').get(key);
          tx.oncomplete = () => resolve((req.result as string | undefined) ?? null);
          tx.onerror = () => resolve(memoryFallback.get(key) ?? null);
        } catch {
          resolve(memoryFallback.get(key) ?? null);
        }
      });
    },
    async setItem(key: string, value: string): Promise<void> {
      memoryFallback.set(key, value);
      const db = await openDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    },
    async removeItem(key: string): Promise<void> {
      memoryFallback.delete(key);
      const db = await openDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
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
  },
);

export const SAFE_PRODUCT_COLUMNS =
  'id,name,category_id,brand,condition,sku,barcode,serial,price,old_price,min_qty,warranty_months,battery_health,diagnostics,kit,track_serial,attrs,catalog_id,model,memory,color,woo_id,on_site,is_archived,created_at';
export const SAFE_UNIT_COLUMNS =
  'id,product_id,imei,imei2,serial_no,part_no,warehouse_id,status,condition,battery_health,diagnostics,kit,price,note,sale_item_id,last_ref,origin_ref,woo_id,on_site,attrs,created_at,updated_at';

let cachedAllowedColumns: Record<string, string> | null = null;

export async function resolveAllowedColumns(): Promise<Record<string, string>> {
  if (cachedAllowedColumns) return cachedAllowedColumns;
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
  }
  return {};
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
  if (/Failed to fetch|NetworkError|Load failed|timed? ?out/i.test(msg)) {
    return new Error('Нет связи с сервером базы данных. Проверьте интернет');
  }
  return new Error(msg);
}

export interface PostgrestPageResult {
  data: unknown[] | null;
  error: unknown;
}

/**
 * Загружает все строки таблицы PostgREST страницами по `pageSize = 1000` (`.range(from, to)`),
 * чтобы дефолтный лимит `PGRST_DB_MAX_ROWS=1000` никогда не обрезал номенклатуру (например, Samsung и кириллицу после Apple).
 */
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

/**
 * Безопасный вариант пагинации PostgREST: при ошибке доступа или отсутствующей таблице возвращает `[]`.
 */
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
