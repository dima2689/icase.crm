import { flushOutbox } from '../services/offlineOutbox';
import { useEffect, useRef } from 'react';
import { Box, Group, Text, ThemeIcon } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw, WifiOff } from 'lucide-react';
import type { StaffProfile, StorePoint } from '../api/types';
import { formatOfflineSyncTimestamp, persistOfflineQuerySnapshot } from '../utils/offlineCache';
import {
  useCrmNetworkStatus,
  useOfflineCacheStats,
  warmAndRefreshOfflineCatalogs,
} from '../utils/offlineCatalogSync';

export interface OfflineBannerProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
  compactFlush?: boolean;
}

export function OfflineBanner({
  staff,
  currentStore,
  compactFlush = false,
}: OfflineBannerProps) {
  const queryClient = useQueryClient();
  const { online } = useCrmNetworkStatus();
  const cacheStats = useOfflineCacheStats();
  const wasOfflineRef = useRef<boolean>(!online);
  const warmedForStoreRef = useRef<string>('');

  // Автоматическая реакция на потерю и восстановление связи
  useEffect(() => {
    if (!online) {
      wasOfflineRef.current = true;
      return;
    }

    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      notifications.show({
        id: 'crm-network-restored',
        color: 'teal',
        icon: <RefreshCw size={16} />,
        title: 'Связь восстановлена • Обновляем остатки...',
        message: 'Синхронизируем актуальный каталог, цены, склад и кассовую смену с сервером.',
        autoClose: 4500,
      });

      void flushOutbox();
      void queryClient
        .invalidateQueries()
        .then(() => persistOfflineQuerySnapshot(queryClient, { updateSyncTimestamp: true }))
        .catch(() => undefined);
    }
  }, [online, queryClient]);

  // Фоновый прогрев офлайн-снимка (каталог кассы, склад, точки, клиенты) после входа онлайн
  useEffect(() => {
    if (!online || !staff?.id) return undefined;
    const storeKey = `${staff.id}:${currentStore?.id ?? 'none'}`;
    if (warmedForStoreRef.current === storeKey) return undefined;

    const timer = window.setTimeout(() => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      warmedForStoreRef.current = storeKey;
      void warmAndRefreshOfflineCatalogs({
        queryClient,
        staff,
        currentStore,
      }).catch(() => undefined);
    }, 1200);

    return () => {
      window.clearTimeout(timer);
    };
  }, [online, staff, currentStore, queryClient]);

  if (online) {
    return null;
  }

  const syncLabel = formatOfflineSyncTimestamp(cacheStats.lastSyncedAt);

  return (
    <Box
      role="status"
      aria-live="polite"
      data-testid="crm-offline-banner"
      px={{ base: 'xs', sm: 'md' }}
      py={8}
      mb={compactFlush ? 0 : 'sm'}
      style={{
        backgroundColor: '#FFF7ED',
        borderBottom: compactFlush ? '1px solid #FDBA74' : undefined,
        border: compactFlush ? undefined : '1px solid #FDBA74',
        borderRadius: compactFlush ? 0 : 10,
        flexShrink: 0,
      }}
    >
      <Group gap="xs" wrap="nowrap" align="center">
        <ThemeIcon size={26} radius="md" color="orange" variant="light" style={{ flexShrink: 0 }}>
          <WifiOff size={15} />
        </ThemeIcon>
        <Text size="xs" fw={600} c="#9A3412" lh={1.35} className="tabular-nums">
          Нет интернета • Офлайн-режим (каталог и цены актуальны на {syncLabel}). Пробитие чеков и
          приёмка временно недоступны до восстановления связи.
        </Text>
      </Group>
    </Box>
  );
}
