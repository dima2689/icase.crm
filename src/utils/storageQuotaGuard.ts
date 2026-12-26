/**
 * Системная защита от переполнения Web Storage (`QuotaExceededError`) и запрос `navigator.storage.persist()`.
 */

const PROTECTED_STORAGE_KEYS = new Set<string>([
  'crm_offline_outbox_v1',
  'crm_pos_active_cart_v1',
  'crm_draft_receive_v1',
  'icase_inventory_draft_v1',
  'pos_parked_carts',
  'icase_point',
]);

const LEARNED_CACHE_KEYS = [
  'crm_learned_ean_map_v1',
  'crm_learned_tac_map_v1',
] as const;

const MAX_LEARNED_ENTRIES_AFTER_TRIM = 400;

/**
 * Безопасно запрашивает у браузера невытесняемое хранилище (`navigator.storage.persist()`)
 * для защиты `IndexedDB` и `offlineOutbox` от автоматической очистки ОС.
 */
export async function requestPersistentBrowserStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  try {
    if (
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      return await navigator.storage.persist();
    }
  } catch {
    // Безопасно игнорируем в окружениях без Permissions/Storage API
  }
  return false;
}

export function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: number; message?: string };
  if (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.name === ' QuotaExceededError'
  ) {
    return true;
  }
  if (err.code === 22 || err.code === 1014) {
    return true;
  }
  if (typeof err.message === 'string' && /quota|exceeded|storage full/i.test(err.message)) {
    return true;
  }
  return false;
}

function trimLearnedMapInStorage(storage: Storage, storageKey: string, keepCount: number): boolean {
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const entries = Object.entries(parsed as Record<string, { updatedAt?: string }>);
    if (entries.length <= keepCount) return false;

    entries.sort((a, b) => {
      const ta = typeof a[1]?.updatedAt === 'string' ? a[1].updatedAt : '';
      const tb = typeof b[1]?.updatedAt === 'string' ? b[1].updatedAt : '';
      return tb.localeCompare(ta);
    });

    const trimmed = Object.fromEntries(entries.slice(0, keepCount));
    storage.setItem(storageKey, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}

/**
 * Очищает устаревшие позиции скролла и временные кэши при нехватке места в `localStorage` / `sessionStorage`,
 * никогда не затрагивая `offlineOutbox` и активные черновики кассы/приёмки.
 */
export function evictTransientStorageCaches(targetStorage?: Storage): number {
  if (typeof window === 'undefined') return 0;
  let freedCount = 0;

  const storages: Storage[] = [];
  if (targetStorage) {
    storages.push(targetStorage);
  } else {
    try {
      storages.push(window.sessionStorage);
    } catch {
      // ignore
    }
    try {
      storages.push(window.localStorage);
    } catch {
      // ignore
    }
  }

  for (const store of storages) {
    try {
      const removableKeys: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const k = store.key(i);
        if (!k || PROTECTED_STORAGE_KEYS.has(k)) continue;
        if (
          k.startsWith('crm_scroll_') ||
          k.startsWith('crm_temp_') ||
          k === 'crm_chunk_reload_ts'
        ) {
          removableKeys.push(k);
        }
      }
      for (const k of removableKeys) {
        store.removeItem(k);
        freedCount += 1;
      }

      // При нехватке места в localStorage дополнительно ужимаем самые старые записи обученных баз EAN/TAC
      if (typeof window !== 'undefined' && store === window.localStorage) {
        for (const learnedKey of LEARNED_CACHE_KEYS) {
          if (trimLearnedMapInStorage(store, learnedKey, MAX_LEARNED_ENTRIES_AFTER_TRIM)) {
            freedCount += 1;
          }
        }
        // Удаляем второстепенные сохранённые фильтры страниц (crm_page_*), если скролл-ключей оказалось мало
        if (freedCount === 0) {
          const filterKeys: string[] = [];
          for (let i = 0; i < store.length; i += 1) {
            const k = store.key(i);
            if (k && k.startsWith('crm_page_') && !PROTECTED_STORAGE_KEYS.has(k)) {
              filterKeys.push(k);
            }
          }
          for (const k of filterKeys) {
            store.removeItem(k);
            freedCount += 1;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return freedCount;
}

/**
 * Безопасная запись в `localStorage` / `sessionStorage` с автоматическим освобождением временных кэшей
 * и повторной попыткой при `QuotaExceededError`. Никогда не выбрасывает исключение наружу.
 */
export function safeStorageSetItem(
  storage: Storage | null | undefined,
  key: string,
  value: string,
): boolean {
  if (!storage || !key) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      evictTransientStorageCaches(storage);
      try {
        storage.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}
