import { useState } from 'react';
import { SafeSelect } from '../../core/ui';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { Eraser, Info, Monitor, Store } from 'lucide-react';
import type { StaffProfile, StorePoint } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { PosSerialPromptSettingsCard } from '../../features/pos/PosSerialPromptSettingsCard';
import { QzSettingsTab } from '../../components/printing/QzSettingsTab';

const DEFAULT_POINT_STORAGE_KEY = 'icase_point';

interface WorkstationSettingsTabProps {
  staff: StaffProfile;
  stores: StorePoint[];
  selectedStoreId: string | null;
  onSelectStore: (storeId: string) => void;
}

export function WorkstationSettingsTab({
  staff,
  stores,
  selectedStoreId,
  onSelectStore,
}: WorkstationSettingsTabProps) {
  const queryClient = useQueryClient();
  const [clearingCache, setClearingCache] = useState(false);

  const activeStores = stores.filter((s) => s.isActive);
  const storeOptions = (activeStores.length > 0 ? activeStores : stores).map((s) => ({
    value: String(s.id),
    label: s.address ? `${s.name} — ${s.address}` : s.name,
  }));

  const perms = usePermissions(staff);
  const isSellerBoundToPoint = perms.isBoundToAssignedPoint;

  const handleDefaultPointChange = (nextStoreId: string | null) => {
    if (!nextStoreId) return;
    onSelectStore(nextStoreId);
    const matched = stores.find((s) => s.id === nextStoreId);
    notifications.show({
      color: 'teal',
      title: 'Точка рабочего места сохранена',
      message: matched
        ? `По умолчанию на этом устройстве выбрана «${matched.name}»`
        : 'Выбор точки сохранён в браузере',
    });
  };

  const handleResetLocalCache = async () => {
    setClearingCache(true);
    try {
      // Очищаем кэш запросов TanStack Query и временные UI-ключи, не затрагивая авторизацию (IndexedDB)
      queryClient.clear();

      try {
        const preservedKeys = new Set<string>([
          DEFAULT_POINT_STORAGE_KEY,
          'icase_qz_routing_v1',
          'icase_qz_settings_v1',
          'icase_print_templates_v1',
          'icase_inventory_draft_v1',
          'crm_offline_outbox_v1',
        ]);
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i);
          if (!key || preservedKeys.has(key)) continue;
          if (
            key.startsWith('crm_scroll_') ||
            key.startsWith('crm_page_') ||
            key.startsWith('crm_rq_cache') ||
            key.startsWith('crm_temp_') ||
            key.startsWith('icase_stock_filter') ||
            key.startsWith('icase_repairs_') ||
            key.startsWith('icase_preorders_') ||
            key.startsWith('icase_shifts_') ||
            key.startsWith('icase_clients_') ||
            key.startsWith('icase_market_')
          ) {
            keysToRemove.push(key);
          }
        }
        for (const key of keysToRemove) {
          localStorage.removeItem(key);
        }
      } catch {
        // ignore storage restrictions
      }

      await queryClient.invalidateQueries();

      notifications.show({
        color: 'teal',
        title: 'Локальный кэш сброшен',
        message:
          'Кэш справочников, остатков и таблиц перезагружен с сервера без выхода из аккаунта',
      });
    } finally {
      setClearingCache(false);
    }
  };

  return (
    <Stack gap="md">
      <RequirePermission permission="canManageSettings">
        <PosSerialPromptSettingsCard staff={staff} />
      </RequirePermission>

      <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="md">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box>
              <Group gap="xs" align="center" wrap="wrap">
                <Monitor size={18} color="#2563EB" />
                <Text fw={700} size="sm">
                  Параметры этого рабочего места
                </Text>
                <Badge size="xs" variant="light" color="blue">
                  Локально в браузере
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Настройки привязки кассового ПК или планшета к торговой точке и обслуживание кэша
              </Text>
            </Box>
          </Group>

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
              <Stack gap="xs">
                <Group gap={6} align="center">
                  <Store size={15} color="#2563EB" />
                  <Text fw={600} size="sm">
                    Точка по умолчанию на этом ПК
                  </Text>
                </Group>
                <Text size="xs" c="dimmed">
                  Подставляется автоматически при запуске CRM на данном компьютере или планшете
                </Text>
                <SafeSelect
                  placeholder="Выберите торговую точку"
                  data={storeOptions}
                  value={selectedStoreId}
                  onChange={handleDefaultPointChange}
                  disabled={isSellerBoundToPoint}
                  searchable
                />
                {isSellerBoundToPoint && (
                  <Alert color="blue" variant="light" p="xs" icon={<Info size={14} />}>
                    <Text size="xs">
                      Для роли продавца точка фиксируется автоматически по профилю сотрудника.
                    </Text>
                  </Alert>
                )}
              </Stack>
            </Paper>

            <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
              <Stack gap="xs" justify="space-between" style={{ height: '100%' }}>
                <Box>
                  <Group gap={6} align="center">
                    <Eraser size={15} color="#2563EB" />
                    <Text fw={600} size="sm">
                      Обслуживание локального кэша
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed" mt={4}>
                    Очищает оперативный кэш TanStack Query и локальные состояния списков, сразу
                    запрашивая актуальные данные из базы. Текущая авторизация и привязка принтеров
                    сохраняются.
                  </Text>
                </Box>
                <Group justify="flex-start" mt="xs">
                  <Button
                    variant="default"
                    size="sm"
                    leftSection={<Eraser size={15} />}
                    loading={clearingCache}
                    onClick={() => void handleResetLocalCache()}
                  >
                    Сбросить локальный кэш
                  </Button>
                </Group>
              </Stack>
            </Paper>
          </SimpleGrid>
        </Stack>
      </Paper>

      <QzSettingsTab />
    </Stack>
  );
}
