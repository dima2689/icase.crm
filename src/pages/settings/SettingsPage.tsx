import { useEffect } from 'react';
import { Badge, Box, Group, Paper, Stack, Tabs, Text, Title } from '@mantine/core';
import {
  Activity,
  ClipboardCheck,
  BellRing,
  Building2,
  Coins,
  DatabaseBackup,
  Globe,
  Layers,
  Megaphone,
  Printer,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import type { StaffProfile, StorePoint } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useFeatureFlag } from '../../core/flags/featureFlags';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useResponsive } from '../../hooks/useResponsive';
import { AuditLogSettingsTab } from './AuditLogSettingsTab';
import { BackupAndOfflineCacheTab } from './BackupAndOfflineCacheTab';
import { FlagsAndDiagnosticsTab } from './FlagsAndDiagnosticsTab';
import { LocationsSettingsTab } from './LocationsSettingsTab';
import { MarketingExportSettingsTab } from './MarketingExportSettingsTab';
import { ModuleBuilderSettingsTab } from './ModuleBuilderSettingsTab';
import { PayrollConstructorSettingsTab } from './PayrollConstructorSettingsTab';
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
  const perms = usePermissions(staff);
  const auditLogEnabled = useFeatureFlag('enableStaffAuditLog');
  const { isMobile } = useResponsive();
  const defaultTab = perms.canManageSettings ? 'locations' : 'workstation';
  const [activeTab, setActiveTab] = usePersistedState<string>('crm_page_settings_tab', defaultTab);

  useEffect(() => {
    if (!perms.canManageSettings && activeTab !== 'workstation') {
      setActiveTab('workstation');
    }
  }, [perms.canManageSettings, activeTab, setActiveTab]);

  return (
    <Stack gap="md" className="crm-page-shell">
      <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box style={{ minWidth: 0 }}>
            <Group gap="xs" align="center" wrap="wrap">
              <Settings size={22} color="#2563EB" />
              <Title order={3}>Настройки системы и права доступа</Title>
              <Badge variant="light" color="blue">
                {perms.roleLabel}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed" mt={4}>
              {perms.canManageSettings
                ? 'Управление точками и складами, конструктор разделов и всех справочников CRM, ролевая модель сотрудников (RBAC), интеграция WooCommerce, Telegram-уведомления, публикация в канал и Авито, принтеры QZ Tray, резервное копирование JSON, офлайн-кэш, флаги функций и диагностика.'
                : 'Параметры текущей торговой точки, принтеры QZ Tray и настройки рабочего места.'}
            </Text>
          </Box>
        </Group>
      </Paper>

      <Tabs
        value={activeTab}
        onChange={(v) => setActiveTab(v || defaultTab)}
        variant="outline"
        radius="md"
        keepMounted={false}
      >
        <Box className={isMobile ? 'crm-scroll-strip' : undefined} mb="md">
          <Tabs.List style={{ flexWrap: isMobile ? 'nowrap' : 'wrap', rowGap: 4 }}>
            {perms.canManageSettings && (
              <Tabs.Tab value="locations" leftSection={<Building2 size={15} />}>
                Точки и склады
              </Tabs.Tab>
            )}
            {perms.canManageSettings && (
              <Tabs.Tab
                value="modules"
                leftSection={<Layers size={15} />}
                data-testid="settings-tab-modules"
              >
                Настройка разделов
              </Tabs.Tab>
            )}
            {perms.canManageSettings && (
              <Tabs.Tab value="staff" leftSection={<ShieldCheck size={15} />}>
                Сотрудники и роли
              </Tabs.Tab>
            )}
            {perms.canManageSettings && (
              <Tabs.Tab
                value="payroll"
                leftSection={<Coins size={15} />}
                data-testid="settings-tab-payroll"
              >
                Конструктор зарплат
              </Tabs.Tab>
            )}
            <Tabs.Tab value="workstation" leftSection={<Printer size={15} />}>
              Касса, принтеры и рабочее место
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
            {perms.canManageSettings && auditLogEnabled && (
              <Tabs.Tab
                value="audit"
                leftSection={<ClipboardCheck size={15} />}
                data-testid="settings-tab-audit"
              >
                Журнал действий
              </Tabs.Tab>
            )}
            {perms.canManageSettings && (
              <Tabs.Tab
                value="diagnostics"
                leftSection={<Activity size={15} />}
                data-testid="settings-tab-diagnostics"
              >
                Флаги и диагностика
              </Tabs.Tab>
            )}
          </Tabs.List>
        </Box>

        {perms.canManageSettings && (
          <Tabs.Panel value="locations">
            <LocationsSettingsTab
              staff={staff}
              selectedStoreId={selectedStoreId}
              onSelectStore={onSelectStore}
            />
          </Tabs.Panel>
        )}

        {perms.canManageSettings && (
          <Tabs.Panel value="modules">
            <ModuleBuilderSettingsTab staff={staff} />
          </Tabs.Panel>
        )}

        {perms.canManageSettings && (
          <Tabs.Panel value="staff">
            <StaffSettingsTab staff={staff} stores={stores} />
          </Tabs.Panel>
        )}

        {perms.canManageSettings && (
          <Tabs.Panel value="payroll">
            <PayrollConstructorSettingsTab staff={staff} />
          </Tabs.Panel>
        )}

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

        {perms.canManageSettings && auditLogEnabled && (
          <Tabs.Panel value="audit">
            <AuditLogSettingsTab staff={staff} />
          </Tabs.Panel>
        )}

        {perms.canManageSettings && (
          <Tabs.Panel value="diagnostics">
            <FlagsAndDiagnosticsTab staff={staff} />
          </Tabs.Panel>
        )}
      </Tabs>
    </Stack>
  );
}
