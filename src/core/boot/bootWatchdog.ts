import type { QueryClient } from '@tanstack/react-query';
import { ENTITY_QUERY_PARAM_KEYS, readMergedSearchString, replaceSpaHistoryUrl } from '../../hooks/useUrlEntityId';
import { OFFLINE_OUTBOX_STORAGE_KEY } from '../../services/offlineOutbox';
import { clearOfflineCatalogCache, RQ_CACHE_STORAGE_KEY } from '../../utils/offlineCache';

export const BOOT_HYDRATION_WATCHDOG_MS = 1_500;
export const BOOT_EMERGENCY_BUTTON_DELAY_MS = 4_000;

/**
 * Ключи критичных пользовательских данных, которые НИКОГДА не удаляются при аварийном сбросе временного кэша.
 */
const PROTECTED_LOCAL_STORAGE_KEYS = new Set<string>([
  OFFLINE_OUTBOX_STORAGE_KEY,
  'icase_point',
  'icase_qz_routing_v1',
  'icase_qz_settings_v1',
  'icase_print_templates_v1',
  'icase_inventory_draft_v1',
]);

function isProtectedStorageKey(key: string): boolean {
  if (PROTECTED_LOCAL_STORAGE_KEYS.has(key)) return true;
  if (key.startsWith('icase_session_mirror:')) return true;
  if (key.startsWith('icase_pos_draft')) return true;
  if (key.startsWith('sb-') && key.endsWith('-auth-token')) return true;
  return false;
}

export interface EmergencyCacheResetResult {
  removedLocalStorageKeys: string[];
  preservedOutboxPresent: boolean;
}

/**
 * Аварийный сброс временных UI-кэшей и снимков запросов без выхода из сессии
 * и со 100% гарантией сохранности неотправленной офлайн-очереди `crm_offline_outbox_v1`.
 */
export async function resetTemporaryCachesPreservingOutbox(options?: {
  queryClient?: QueryClient;
}): Promise<EmergencyCacheResetResult> {
  const removedLocalStorageKeys: string[] = [];
  let outboxBackup: string | null = null;

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      outboxBackup = window.localStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY);

      const candidates: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (!k || isProtectedStorageKey(k)) continue;
        if (
          k === RQ_CACHE_STORAGE_KEY ||
          k.startsWith('crm_rq_cache') ||
          k.startsWith('crm_scroll_') ||
          k.startsWith('crm_page_') ||
          k.startsWith('crm_temp_')
        ) {
          candidates.push(k);
        }
      }

      for (const key of candidates) {
        window.localStorage.removeItem(key);
        removedLocalStorageKeys.push(key);
      }
    } catch {
      // ignore storage errors
    }
  }

  try {
    await clearOfflineCatalogCache(options?.queryClient);
  } catch {
    // ignore IDB errors during emergency reset
  }

  // Железобетонная гарантия восстановления crm_offline_outbox_v1
  if (outboxBackup !== null && typeof window !== 'undefined' && window.localStorage) {
    try {
      if (window.localStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY) !== outboxBackup) {
        window.localStorage.setItem(OFFLINE_OUTBOX_STORAGE_KEY, outboxBackup);
      }
    } catch {
      // ignore
    }
  }

  return {
    removedLocalStorageKeys,
    preservedOutboxPresent: outboxBackup !== null,
  };
}

/**
 * Запускает стартовую гидратацию кэшей с жёстким сторожевым таймером `1500 мс`.
 * Если IndexedDB заблокирована другой вкладкой или кэш повреждён — не вешает белый экран,
 * а запускает фоновое самоисцеление временного кэша с сохранением `crm_offline_outbox_v1`.
 */
export async function hydrateBootCachesWithWatchdog(
  tasks: ReadonlyArray<Promise<unknown>>,
  options?: { timeoutMs?: number; queryClient?: QueryClient },
): Promise<{ timedOut: boolean }> {
  const timeoutMs = Math.max(100, options?.timeoutMs ?? BOOT_HYDRATION_WATCHDOG_MS);
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const allWork = Promise.allSettled(tasks).then(() => ({ timedOut: false }));
  const watchdog = new Promise<{ timedOut: boolean }>((resolve) => {
    timerId = setTimeout(() => {
      timedOut = true;
      resolve({ timedOut: true });
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([allWork, watchdog]);
    if (timedOut || result.timedOut) {
      void resetTemporaryCachesPreservingOutbox({ queryClient: options?.queryClient });
    }
    return result;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

const ZONE_KEY_PREFIXES: Record<string, readonly string[]> = {
  pos: ['crm_page_pos', 'crm_scroll_/pos'],
  summary: ['crm_page_summary', 'crm_scroll_/summary'],
  preorders: ['crm_page_preorders', 'crm_scroll_/preorders', 'icase_preorders_'],
  stock: ['crm_page_stock', 'crm_scroll_/stock', 'icase_stock_filter'],
  repairs: ['crm_page_repairs', 'crm_scroll_/repairs', 'icase_repairs_'],
  shifts: ['crm_page_shifts', 'crm_scroll_/shifts', 'icase_shifts_'],
  clients: ['crm_page_clients', 'crm_scroll_/clients', 'icase_clients_'],
  'price-monitor': ['crm_page_price', 'crm_scroll_/price-monitor', 'icase_market_'],
  'telegram-bot': ['crm_page_telegram_bot', 'crm_scroll_/telegram-bot'],
  'tradein-bot': ['crm_page_tradein_bot', 'crm_scroll_/tradein-bot'],
  analytics: ['crm_page_analytics', 'crm_scroll_/analytics'],
  printing: ['crm_page_printing', 'crm_scroll_/printing'],
  settings: ['crm_page_settings', 'crm_scroll_/settings'],
};

/**
 * Изолированный сброс локальных фильтров, скролла и URL-параметра открытой шторки
 * только одного упавшего раздела (не затрагивает соседние модули, сессию и `crm_offline_outbox_v1`).
 */
export function resetZoneLocalFilters(zoneKey: string): string[] {
  const normalizedZone = zoneKey.trim().toLowerCase();
  const prefixes = ZONE_KEY_PREFIXES[normalizedZone] ?? [
    `crm_page_${normalizedZone}`,
    `crm_scroll_/${normalizedZone}`,
  ];
  const cleared: string[] = [];

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (!key || isProtectedStorageKey(key)) continue;
        if (prefixes.some((p) => key.startsWith(p))) {
          toRemove.push(key);
        }
      }
      for (const k of toRemove) {
        window.localStorage.removeItem(k);
        cleared.push(k);
      }
    } catch {
      // ignore
    }
  }

  // Очищаем URL-параметр открытой шторки (?item=, ?repair=, ?preorder=, ?client=, ?shift=), если именно карточка вызвала сбой
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(readMergedSearchString());
      let mutated = false;
      for (const entityParam of ENTITY_QUERY_PARAM_KEYS) {
        if (params.has(entityParam)) {
          params.delete(entityParam);
          mutated = true;
        }
      }
      if (mutated) {
        const nextSearch = params.toString();
        const target = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        replaceSpaHistoryUrl(target);
      }
    } catch {
      // ignore
    }
  }

  return cleared;
}
