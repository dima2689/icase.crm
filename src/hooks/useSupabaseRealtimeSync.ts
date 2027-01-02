import { changeRoots } from '../core/workspace/queryKeys';
import { useEffect, useSyncExternalStore } from 'react';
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
  sales: changeRoots.sale,
  sale_items: ['receipts', 'imeiHistory', 'warranty-lookup'],
  returns: changeRoots.refund,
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
  stock_docs: changeRoots.receive,
  stock_doc_items: ['stockDocs', 'stock', 'stockList'],
  shifts: ['shift', 'shifts', 'currentShift', 'receipts', 'analytics-dashboard-raw'],
  cash_ops: ['shift', 'shifts', 'currentShift', 'receipts', 'analytics-dashboard-raw'],
  repairs: changeRoots.repairPayment,
  repair_parts: changeRoots.repairStock,
  repair_services: changeRoots.repair,
  preorders: ['preorders', 'posCatalog', 'clients', 'analytics-dashboard-raw'],
  site_orders: ['siteOrders', 'wooAdminState', 'stock', 'stockList', 'posCatalog'],
  customers: changeRoots.customer,
  points: ['stores', 'settings'],
  tasks: ['tasks'],
};

const OUTBOX_FLUSH_INVALIDATION_KEYS = changeRoots.replay;
const refreshRoots = [...new Set(Object.values(REALTIME_TABLE_QUERY_KEYS).flat())];

export type RealtimeStatus = 'idle' | 'connecting' | 'connected' | 'disconnected';
let status: RealtimeStatus = 'idle';
const observers = new Set<() => void>();
function setStatus(value: RealtimeStatus): void {
  if (status === value) return;
  status = value;
  observers.forEach(callback => callback());
}
function watchStatus(callback: () => void) {
  observers.add(callback);
  return () => { observers.delete(callback); };
}
export function useRealtimeStatus(): RealtimeStatus {
  return useSyncExternalStore(watchStatus, () => status, () => 'idle');
}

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

  let interrupted = false;
  const onStatus = (value: string) => {
    if (disposed) return;
    if (value === 'SUBSCRIBED') {
      setStatus('connected');
      if (interrupted) scheduleKeys(refreshRoots);
      interrupted = false;
    } else if (['CLOSED', 'TIMED_OUT', 'CHANNEL_ERROR'].includes(value)) {
      interrupted = true;
      setStatus('disconnected');
    }
  };
  const recover = () => scheduleKeys(refreshRoots);
  const onFocus = () => { if (status !== 'connected') recover(); };
  const handleOutboxFlushed = () => {
    scheduleKeys(OUTBOX_FLUSH_INVALIDATION_KEYS);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(OFFLINE_OUTBOX_FLUSHED_EVENT, handleOutboxFlushed);
    window.addEventListener('online', recover);
    window.addEventListener('focus', onFocus);
  }

  let activeChannel: ReturnType<NonNullable<SupabaseRealtimeClientLike['channel']>> | null = null;
  setStatus(typeof rtClient?.channel === 'function' ? 'connecting' : 'disconnected');
  if (typeof rtClient?.channel === 'function') {
    try {
      const ch = rtClient.channel('crm-realtime-db-sync');
      ch.on('postgres_changes', { event: '*', schema: 'public' }, (payload) => {
        const mappedKeys = resolveRealtimeInvalidationKeys(payload?.table ?? '');
        scheduleKeys(mappedKeys);
      }).subscribe(onStatus);
      activeChannel = ch;
    } catch {
      // В тестовом окружении или при блокировке WebSocket провайдером продолжаем работу через штатный REST
      onStatus('CHANNEL_ERROR');
      activeChannel = null;
    }
  }

  return () => {
    disposed = true;
    setStatus('idle');
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingRoots.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener(OFFLINE_OUTBOX_FLUSHED_EVENT, handleOutboxFlushed);
      window.removeEventListener('online', recover);
      window.removeEventListener('focus', onFocus);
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
