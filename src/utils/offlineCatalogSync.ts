import { queryKeys } from '../core/workspace/queryKeys';
import { useEffect, useState } from 'react';
import { useNetwork } from '@mantine/hooks';
import type { QueryClient } from '@tanstack/react-query';
import { fetchClientsList } from '../api/clients';
import { fetchPointCatalogAndStock, fetchShopSettings, fetchStores } from '../api/pos';
import { fetchAllStoreLocations } from '../hooks/useVisibleLocations';
import { fetchStockList } from '../api/stock';
import type { StaffProfile, StorePoint } from '../api/types';
import { checkPermissionForStaff, checkSectionAccessForStaff, normalizeUserRole } from '../auth/permissions';
import {
  getOfflineCacheStatsSync,
  OFFLINE_CACHE_UPDATED_EVENT,
  persistOfflineQuerySnapshot,
  type OfflineCacheStats,
} from './offlineCache';

/**
 * Единый реактивный статус сети на базе `useNetwork()` из `@mantine/hooks`
 * с синхронной инициализацией от `navigator.onLine`.
 */
export function useCrmNetworkStatus(): { online: boolean } {
  const network = useNetwork();
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOnline = () => setBrowserOnline(true);
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Если любой из сигналов фиксирует потерю сети — считаем режим офлайн
  return {
    online: Boolean(network.online && browserOnline),
  };
}

/**
 * Реактивная подписка на статистику офлайн-кэша IndexedDB (`lastSyncedAt`, количество товаров и клиентов).
 */
export function useOfflineCacheStats(): OfflineCacheStats {
  const [stats, setStats] = useState<OfflineCacheStats>(() => getOfflineCacheStatsSync());

  useEffect(() => {
    setStats(getOfflineCacheStatsSync());
    const handleUpdate = (event: Event) => {
      const custom = event as CustomEvent<OfflineCacheStats>;
      setStats(custom.detail ?? getOfflineCacheStatsSync());
    };
    window.addEventListener(OFFLINE_CACHE_UPDATED_EVENT, handleUpdate);
    return () => {
      window.removeEventListener(OFFLINE_CACHE_UPDATED_EVENT, handleUpdate);
    };
  }, []);

  return stats;
}

/**
 * Принудительно загружает с сервера все безопасные read-only справочники
 * (каталог и цены кассы, остатки склада, категории, торговые точки, базу клиентов)
 * и записывает актуальный снимок в `IndexedDB` (`crm_offline_cache_v1`).
 */
export async function warmAndRefreshOfflineCatalogs(params: {
  queryClient: QueryClient;
  staff: StaffProfile;
  currentStore: StorePoint | null;
}): Promise<OfflineCacheStats> {
  const { queryClient, staff, currentStore } = params;
  const allowCost = checkPermissionForStaff(staff, 'canViewCostPrice');

  const tasks: Array<Promise<unknown>> = [
    queryClient.fetchQuery({
      queryKey: ['stores'] as const,
      queryFn: fetchStores,
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['stores', 'all'] as const,
      queryFn: fetchAllStoreLocations,
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['shopSettings'] as const,
      queryFn: fetchShopSettings,
      staleTime: 0,
    }),
  ];

  if (currentStore?.id && currentStore.cashWh) {
    tasks.push(
      queryClient.fetchQuery({
        queryKey: queryKeys.catalog(currentStore.id, currentStore.cashWh, allowCost),
        queryFn: () =>
          fetchPointCatalogAndStock(currentStore.id, currentStore.cashWh, allowCost),
        staleTime: 0,
      }),
    );
  }

  if (checkSectionAccessForStaff(staff, 'stock')) {
    tasks.push(
      queryClient.fetchQuery({
        queryKey: queryKeys.stock(staff.id, normalizeUserRole(staff) ?? 'seller', allowCost),
        queryFn: () => fetchStockList(staff),
        staleTime: 0,
      }),
    );
  }

  if (checkSectionAccessForStaff(staff, 'clients')) {
    tasks.push(
      queryClient.fetchQuery({
        queryKey: queryKeys.clients(),
        queryFn: fetchClientsList,
        staleTime: 0,
      }),
    );
  }

  await Promise.allSettled(tasks);
  return persistOfflineQuerySnapshot(queryClient, { updateSyncTimestamp: true });
}
