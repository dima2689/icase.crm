import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { supabase, supabaseConfig } from '../api/client';
import { OFFLINE_OUTBOX_FLUSHED_EVENT } from '../services/offlineOutbox';

export const REALTIME_INVALIDATION_DEBOUNCE_MS = 350;

/**
 * Карта соответствия таблиц PostgreSQL (`supabase_realtime`) и корневых ключей кэша TanStack Query.
 * Коалесцирует пакетные изменения (например, продажу из 5 строк `sales` + `sale_items` + `stock` + `units` + `cash_ops`)
 * в единый debounced-сброс затронутых витрин без шторма сетевых запросов.
 */
export const REALTIME_TABLE_QUERY_KEYS: Readonly<Record<string, ReadonlyArray<string>>> = {
  sales: [
    'receipts',
    'shift',
    'shifts',
    'currentShift',
    'analytics-dashboard-raw',
    'clients',
    'imeiHistory',
    'warranty-lookup',
  ],
  sale_items: ['receipts', 'imeiHistory', 'warranty-lookup'],
  returns: [
    'receipts',
    'shift',
    'shifts',
    'currentShift',
    'analytics-dashboard-raw',
    'imeiHistory',
    'warranty-lookup',
  ],
  return_items: ['receipts', 'imeiHistory', 'warranty-lookup'],
  stock: ['stock', 'stockList', 'posCatalog', 'wooAdminState'],
  units: [
    'stock',
    'stockList',
    'posCatalog',
    'wooAdminState',
    'imeiHistory',
    'warranty-lookup',
  ],
  products: ['stock', 'stockList', 'posCatalog', 'products', 'wooAdminState'],
  categories: ['stock', 'stockList', 'posCatalog'],
  stock_docs: ['stockDocs', 'stock', 'stockList', 'posCatalog'],
  stock_doc_items: ['stockDocs', 'stock', 'stockList'],
  shifts: ['shift', 'shifts', 'currentShift', 'receipts', 'analytics-dashboard-raw'],
  cash_ops: ['shift', 'shifts', 'currentShift', 'receipts', 'analytics-dashboard-raw'],
  repairs: ['repairs', 'warranty-lookup'],
  repair_parts: ['repairs', 'serviceParts', 'stock', 'stockList'],
  repair_services: ['repairs'],
  preorders: ['preorders', 'posCatalog', 'clients', 'analytics-dashboard-raw'],
  site_orders: ['siteOrders', 'wooAdminState', 'stock', 'stockList', 'posCatalog'],
  customers: ['clients', 'customer-lookup'],
  points: ['stores', 'settings'],
  tasks: ['tasks'],
};

const OUTBOX_FLUSH_INVALIDATION_KEYS: ReadonlyArray<string> = [
  'receipts',
  'shift',
  'shifts',
  'currentShift',
  'stock',
  'stockList',
  'posCatalog',
  'analytics-dashboard-raw',
];

export function resolveRealtimeInvalidationKeys(tableName: string): ReadonlyArray<string> {
  const normalized = String(tableName || '')
    .trim()
    .toLowerCase();
  return REALTIME_TABLE_QUERY_KEYS[normalized] ?? [];
}

export interface SupabaseRealtimeClientLike {
  channel?: (name: string) => {
    on: (
      type: 'postgres_changes',
      filter: { event: '*'; schema: 'public' },
      callback: (payload: { table?: string; eventType?: string }) => void,
    ) => {
      subscribe: (statusCallback?: (status: string) => void) => unknown;
    };
    unsubscribe?: () => Promise<unknown> | unknown;
  };
  removeChannel?: (channel: unknown) => Promise<unknown> | unknown;
}

/**
 * Создаёт подписку на PostgreSQL WAL-события `supabase_realtime` с дебаунсом инвалидации TanStack Query.
 * Возвращает функцию корректной очистки таймера и WebSocket-канала.
 */
export function startSupabaseRealtimeSubscription(params: {
  queryClient: QueryClient;
  client?: SupabaseRealtimeClientLike;
  debounceMs?: number;
}): () => void {
  const rtClient = (params.client ?? (supabase as unknown as SupabaseRealtimeClientLike));
  const debounceMs = params.debounceMs ?? REALTIME_INVALIDATION_DEBOUNCE_MS;
  const pendingRoots = new Set<string>();
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const flushPendingInvalidations = () => {
    debounceTimer = null;
    if (disposed || pendingRoots.size === 0) {
      pendingRoots.clear();
      return;
    }
    const keysToInvalidate = Array.from(pendingRoots);
    pendingRoots.clear();
    for (const rootKey of keysToInvalidate) {
      void params.queryClient.invalidateQueries({ queryKey: [rootKey] });
    }
  };

  const scheduleKeys = (keys: ReadonlyArray<string>) => {
    if (disposed || keys.length === 0) return;
    for (const k of keys) {
      pendingRoots.add(k);
    }
    if (debounceTimer === null) {
      debounceTimer = setTimeout(flushPendingInvalidations, debounceMs);
    }
  };

  const handleOutboxFlushed = () => {
    scheduleKeys(OUTBOX_FLUSH_INVALIDATION_KEYS);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(OFFLINE_OUTBOX_FLUSHED_EVENT, handleOutboxFlushed);
  }

  let activeChannel: ReturnType<NonNullable<SupabaseRealtimeClientLike['channel']>> | null = null;
  if (typeof rtClient?.channel === 'function') {
    try {
      const ch = rtClient.channel('crm-realtime-db-sync');
      ch.on('postgres_changes', { event: '*', schema: 'public' }, (payload) => {
        const mappedKeys = resolveRealtimeInvalidationKeys(payload?.table ?? '');
        scheduleKeys(mappedKeys);
      }).subscribe();
      activeChannel = ch;
    } catch {
      // В тестовом окружении или при блокировке WebSocket провайдером продолжаем работу через штатный REST
      activeChannel = null;
    }
  }

  return () => {
    disposed = true;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingRoots.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener(OFFLINE_OUTBOX_FLUSHED_EVENT, handleOutboxFlushed);
    }
    if (activeChannel) {
      try {
        if (typeof rtClient?.removeChannel === 'function') {
          void rtClient.removeChannel(activeChannel);
        } else if (typeof activeChannel.unsubscribe === 'function') {
          void activeChannel.unsubscribe();
        }
      } catch {
        // ignore channel teardown errors
      }
    }
  };
}

/**
 * Хук живой межтерминальной синхронизации через WebSocket `supabase_realtime`.
 * Активируется только для авторизованной сессии при настроенном подключении к Supabase.
 */
export function useSupabaseRealtimeSync(enabled: boolean): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || !supabaseConfig.isConfigured) {
      return undefined;
    }
    return startSupabaseRealtimeSubscription({ queryClient });
  }, [enabled, queryClient]);
}
