import { useState } from 'react';
import { Badge, Box, Group, Paper, Stack, Tabs, Text, Title } from '@mantine/core';
import {
  BellRing,
  Building2,
  DatabaseBackup,
  Globe,
  Megaphone,
  Printer,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { ROLE_LABELS, type StaffProfile, type StorePoint } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { BackupAndOfflineCacheTab } from './BackupAndOfflineCacheTab';
import { MarketingExportSettingsTab } from './MarketingExportSettingsTab';
import { PointsSettingsTab } from './PointsSettingsTab';
import { StaffSettingsTab } from './StaffSettingsTab';
import { TelegramAlertsSettingsTab } from './TelegramAlertsSettingsTab';
import { WooCommerceSettingsTab } from './WooCommerceSettingsTab';
import { WorkstationSettingsTab } from './WorkstationSettingsTab';

export interface SettingsPageProps {
  staff: StaffProfile;
  stores: StorePoint[];
  selectedStoreId: string | null;
  onSelectStore: (storeId: string) => void;
}

export function SettingsPage({
  staff,
  stores,
  selectedStoreId,
  onSelectStore,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<string>('points');
  const perms = usePermissions(staff);

  return (
    <Stack gap="md" className="crm-page-shell">
      <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box style={{ minWidth: 0 }}>
            <Group gap="xs" align="center" wrap="wrap">
              <Settings size={22} color="#2563EB" />
              <Title order={3}>Настройки системы и права доступа</Title>
              <Badge variant="light" color="blue">
                {ROLE_LABELS[staff.role] ?? staff.role}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed" mt={4}>
              {perms.canManageSettings
                ? 'Управление торговыми точками и складами, ролевая модель сотрудников (RBAC), интеграция с магазином WooCommerce, Telegram-уведомления владельцу, публикация в Telegram-канал и Авито, принтеры QZ Tray, резервное копирование JSON и офлайн-кэш каталога.'
                : 'Параметры текущей торговой точки, принтеры QZ Tray и настройки рабочего места.'}
            </Text>
          </Box>
        </Group>
      </Paper>

      <Tabs
        value={activeTab}
        onChange={(v) => setActiveTab(v || 'points')}
        variant="outline"
        radius="md"
        keepMounted={false}
      >
        <Box className="crm-scroll-strip" mb="md">
          <Tabs.List style={{ flexWrap: 'nowrap' }}>
            <Tabs.Tab value="points" leftSection={<Building2 size={15} />}>
              Торговые точки
            </Tabs.Tab>
            <Tabs.Tab value="staff" leftSection={<ShieldCheck size={15} />}>
              Сотрудники и роли
            </Tabs.Tab>
            <Tabs.Tab value="workstation" leftSection={<Printer size={15} />}>
              Принтеры и рабочее место
            </Tabs.Tab>
            {perms.canManageSettings && (
              <Tabs.Tab value="woocommerce" leftSection={<Globe size={15} />}>
                Сайт (WooCommerce)
              </Tabs.Tab>
            )}
            {perms.canManageSettings && (
              <Tabs.Tab value="telegram" leftSection={<BellRing size={15} />}>
                Telegram-уведомления
              </Tabs.Tab>
            )}
            {perms.canManageSettings && (
              <Tabs.Tab value="marketing" leftSection={<Megaphone size={15} />}>
                Публикация (Telegram-канал и Авито)
              </Tabs.Tab>
            )}
            {perms.canManageSettings && (
              <Tabs.Tab value="backup" leftSection={<DatabaseBackup size={15} />}>
                Резервная копия и офлайн-кэш
              </Tabs.Tab>
            )}
          </Tabs.List>
        </Box>

        <Tabs.Panel value="points">
          <PointsSettingsTab
            staff={staff}
            selectedStoreId={selectedStoreId}
            onSelectStore={onSelectStore}
          />
        </Tabs.Panel>

        <Tabs.Panel value="staff">
          <StaffSettingsTab staff={staff} stores={stores} />
        </Tabs.Panel>

        <Tabs.Panel value="workstation">
          <WorkstationSettingsTab
            staff={staff}
            stores={stores}
            selectedStoreId={selectedStoreId}
            onSelectStore={onSelectStore}
          />
        </Tabs.Panel>

        {perms.canManageSettings && (
          <Tabs.Panel value="woocommerce">
            <WooCommerceSettingsTab staff={staff} />
          </Tabs.Panel>
        )}

        {perms.canManageSettings && (
          <Tabs.Panel value="telegram">
            <TelegramAlertsSettingsTab
              staff={staff}
              stores={stores}
              selectedStoreId={selectedStoreId}
            />
          </Tabs.Panel>
        )}

        {perms.canManageSettings && (
          <Tabs.Panel value="marketing">
            <MarketingExportSettingsTab staff={staff} />
          </Tabs.Panel>
        )}

        {perms.canManageSettings && (
          <Tabs.Panel value="backup">
            <BackupAndOfflineCacheTab
              staff={staff}
              stores={stores}
              selectedStoreId={selectedStoreId}
            />
          </Tabs.Panel>
        )}
      </Tabs>
    </Stack>
  );
}
