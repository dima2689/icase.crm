import { useEffect, useState, type ReactNode } from 'react';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { useLongRunningSessionGuard } from '../core/boot/useLongRunningSessionGuard';
import {
  evaluateWeeklyBackupReminder,
  markWeeklyBackupReminderShown,
} from '../services/configBackupService';
import { SafeModal, SafeSelect } from '../core/ui';
import {
  ActionIcon,
  AppShell,
  Avatar,
  Badge,
  Box,
  Burger,
  Button,
  Divider,
  Alert,
  Group,
  Kbd,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
  ArrowLeftRight,
  BarChart3,
  CalendarCheck,
  LayoutDashboard,
  LogOut,
  Package,
  Printer,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Store,
  TrendingUp,
  Users,
  AlertTriangle,
  Wrench,
} from 'lucide-react';
import { usePreorders } from '../api/preorders';
import { useResponsive } from '../hooks/useResponsive';
import { useCurrentShift } from '../api/shifts';
import {
  type AppSectionKey,
  type ShiftRecord,
  type StaffProfile,
  type StorePoint,
} from '../api/types';
import { usePermissions } from '../auth/permissions';
import { useCrmNetworkStatus } from '../utils/offlineCatalogSync';
import { getUnsentOutboxCount } from '../services/offlineOutbox';
import { OfflineBanner } from './OfflineBanner';
import { OfflineSyncBadge } from './OfflineSyncBadge';
import { OpenShiftModal } from './shifts/ShiftModals';

interface NavSectionConfig {
  key: AppSectionKey;
  label: string;
  description: string;
  icon: ReactNode;
}

const NAV_SECTIONS: NavSectionConfig[] = [
  {
    key: 'pos',
    label: 'Касса (POS)',
    description: 'Продажи, чеки и Trade-In',
    icon: <ShoppingCart size={18} />,
  },
  {
    key: 'summary',
    label: 'Сводка дня',
    description: 'Выручка, смена и горящие задачи',
    icon: <LayoutDashboard size={18} />,
  },
  {
    key: 'preorders',
    label: 'Предзаказы',
    description: 'Бронь, предоплаты и выдача',
    icon: <CalendarCheck size={18} />,
  },
  {
    key: 'stock',
    label: 'Склад',
    description: 'Остатки, IMEI и приёмка',
    icon: <Package size={18} />,
  },
  {
    key: 'repairs',
    label: 'Ремонты',
    description: 'Сервисный центр и заказы',
    icon: <Wrench size={18} />,
  },
  {
    key: 'shifts',
    label: 'Смены и касса',
    description: 'Открытие, сверка и инкассация',
    icon: <ArrowLeftRight size={18} />,
  },
  {
    key: 'clients',
    label: 'Клиенты',
    description: 'База покупателей и скидки',
    icon: <Users size={18} />,
  },
  {
    key: 'price-monitor',
    label: 'Мониторинг цен',
    description: 'Закуп поставщиков и конкуренты',
    icon: <TrendingUp size={18} />,
  },
  {
    key: 'analytics',
    label: 'Аналитика',
    description: 'Выручка, маржа и дашборд',
    icon: <BarChart3 size={18} />,
  },
  {
    key: 'printing',
    label: 'Редактор шаблонов',
    description: 'Макеты ценников, этикеток и А4',
    icon: <Printer size={18} />,
  },
  {
    key: 'settings',
    label: 'Настройки',
    description: 'Точки, сотрудники и интеграции',
    icon: <Settings size={18} />,
  },
];

interface CrmAppShellProps {
  staff: StaffProfile;
  stores: StorePoint[];
  selectedStoreId: string | null;
  onSelectStore: (storeId: string) => void;
  activeSection: AppSectionKey;
  onSelectSection: (section: AppSectionKey) => void;
  onSignOut: () => Promise<void>;
  onOpenWarrantyChecker?: () => void;
  onOpenSpotlight?: () => void;
  children: (ctx: {
    currentStore: StorePoint | null;
    currentShift: ShiftRecord | null;
    isShiftLoading: boolean;
    onRequestOpenShift: () => void;
  }) => ReactNode;
}

export function CrmAppShell({
  staff,
  stores,
  selectedStoreId,
  onSelectSection,
  activeSection,
  onSelectStore,
  onSignOut,
  onOpenWarrantyChecker,
  onOpenSpotlight,
  children,
}: CrmAppShellProps) {
  const [mobileNavOpened, { toggle: toggleMobileNav, close: closeMobileNav }] = useDisclosure(false);
  const [openShiftModal, { open: showOpenShiftModal, close: hideOpenShiftModal }] = useDisclosure(false);
  const { online: isOnline } = useCrmNetworkStatus();
  const { isMobile } = useResponsive();
  const [signingOut, setSigningOut] = useState(false);
  const [logoutWarningCount, setLogoutWarningCount] = useState<number | null>(null);

  const queryClient = useQueryClient();
  const currentStore = stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null;
  const shiftQuery = useCurrentShift(currentStore?.id ?? null, staff);
  const sessionGuard = useLongRunningSessionGuard({
    queryClient,
    currentShift: shiftQuery.data ?? null,
  });

  const perms = usePermissions(staff);

  useEffect(() => {
    if (!perms.canManageSettings) return undefined;
    const timerId = window.setTimeout(() => {
      const check = evaluateWeeklyBackupReminder();
      if (!check.shouldRemind) return;
      markWeeklyBackupReminderShown();
      notifications.show({
        id: 'crm-weekly-backup-reminder',
        color: 'blue',
        autoClose: 10_000,
        title: 'Резервная копия настроек и базы сканера',
        message: `База обученных штрихкодов выросла (+${check.addedLearnedCount} зап.). Рекомендуем отправить облачный бэкап в «Настройки → Бэкап».`,
      });
    }, 3000);
    return () => window.clearTimeout(timerId);
  }, [perms.canManageSettings]);
  const canSeePreorders = perms.canAccessSection('preorders');
  const preordersNavQuery = usePreorders(
    canSeePreorders ? (currentStore?.id ?? null) : null,
    currentStore?.cashWh ?? null,
  );
  const readyPreordersCount = canSeePreorders
    ? (preordersNavQuery.data ?? []).filter((o) => o.status === 'arrived').length
    : 0;
  const visibleSections = NAV_SECTIONS.filter((sec) => perms.canAccessSection(sec.key));
  const canSwitchStore = perms.canSwitchStore;
  const canManageShift = perms.canAccessSection('shifts');

  const executeLogoutNow = async () => {
    setLogoutWarningCount(null);
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  const handleLogout = async () => {
    const unsentCount = getUnsentOutboxCount();
    if (unsentCount > 0) {
      setLogoutWarningCount(unsentCount);
      return;
    }
    await executeLogoutNow();
  };

  const initials = staff.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <>
      <AppShell
        header={{ height: 64 }}
        navbar={{
          width: 248,
          breakpoint: 'md',
          collapsed: { mobile: !mobileNavOpened },
        }}
        padding={activeSection === 'pos' ? 0 : { base: 'sm', md: 'lg' }}
        styles={{
          main: {
            backgroundColor: '#F8FAFC',
            overflowX: 'hidden',
            maxWidth: '100vw',
            minWidth: 0,
          },
          header: { backgroundColor: '#FFFFFF', borderBottom: '1px solid #E2E8F0' },
          navbar: { backgroundColor: '#FFFFFF', borderRight: '1px solid #E2E8F0' },
        }}
      >
        <AppShell.Header px={{ base: 'xs', sm: 'md' }}>
          <Group h="100%" justify="space-between" wrap="nowrap" gap={6}>
            <Group gap={6} wrap="nowrap" style={{ minWidth: 0, flex: '1 1 auto' }}>
              <Burger
                opened={mobileNavOpened}
                onClick={toggleMobileNav}
                hiddenFrom="md"
                size="sm"
                aria-label="Открыть меню разделов"
              />
              <Group gap="xs" wrap="nowrap" visibleFrom="sm">
                <ThemeIcon size={34} radius="md" color="blue" variant="filled">
                  <Store size={18} />
                </ThemeIcon>
                <Box visibleFrom="md">
                  <Text fw={700} size="sm" lh={1.15}>
                    iCase CRM
                  </Text>
                  <Text size="xs" c="dimmed" lh={1.1}>
                    POS & Склад
                  </Text>
                </Box>
              </Group>

              <Divider orientation="vertical" h={28} visibleFrom="sm" />

              <SafeSelect
                aria-label="Текущая торговая точка"
                placeholder="Точка"
                size="sm"
                style={{ minWidth: 0, flex: '1 1 auto', maxWidth: 220 }}
                allowDeselect={false}
                disabled={!canSwitchStore || stores.length <= 1}
                value={currentStore?.id ?? null}
                onChange={(val) => {
                  if (val) onSelectStore(val);
                }}
                data={stores.map((st) => {
                  const isDef =
                    'isDefault' in st && Boolean((st as { isDefault?: boolean }).isDefault);
                  return {
                    value: String(st.id),
                    label: isDef && stores.length > 1 ? `★ ${st.name}` : st.name,
                  };
                })}
              />
            </Group>

            <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
              {onOpenSpotlight && (
                <>
                  <Tooltip label="Глобальный поиск и быстрые команды (Ctrl+K / Cmd+K)">
                    <Button
                      visibleFrom="sm"
                      variant="default"
                      size="sm"
                      px="xs"
                      onClick={onOpenSpotlight}
                      leftSection={<Search size={15} color="#64748B" />}
                      rightSection={
                        <Kbd size="xs" style={{ fontSize: 10 }}>
                          Ctrl + K
                        </Kbd>
                      }
                      styles={{
                        root: {
                          backgroundColor: '#F8FAFC',
                          borderColor: '#E2E8F0',
                          color: '#64748B',
                          fontWeight: 500,
                        },
                      }}
                    >
                      Поиск...
                    </Button>
                  </Tooltip>
                  <Tooltip label="Глобальный поиск (Ctrl+K)">
                    <ActionIcon
                      hiddenFrom="sm"
                      variant="default"
                      size="md"
                      onClick={onOpenSpotlight}
                      aria-label="Глобальный поиск"
                      styles={{
                        root: {
                          backgroundColor: '#F8FAFC',
                          borderColor: '#E2E8F0',
                          color: '#475569',
                        },
                      }}
                    >
                      <Search size={16} />
                    </ActionIcon>
                  </Tooltip>
                </>
              )}

              {onOpenWarrantyChecker && (
                <>
                  <Tooltip label="Гарантийный чекер по IMEI / S/N (горячая клавиша F9)">
                    <Button
                      visibleFrom="sm"
                      variant="light"
                      color="teal"
                      size="sm"
                      px="xs"
                      leftSection={<ShieldCheck size={15} />}
                      rightSection={<Kbd size="xs">F9</Kbd>}
                      onClick={onOpenWarrantyChecker}
                    >
                      Проверка гарантии
                    </Button>
                  </Tooltip>
                  <Tooltip label="Проверка гарантии по IMEI / S/N">
                    <ActionIcon
                      hiddenFrom="sm"
                      variant="light"
                      color="teal"
                      size="md"
                      onClick={onOpenWarrantyChecker}
                      aria-label="Проверка гарантии"
                    >
                      <ShieldCheck size={16} />
                    </ActionIcon>
                  </Tooltip>
                </>
              )}

              {shiftQuery.data ? (
                <>
                  <Badge
                    visibleFrom="sm"
                    color="teal"
                    variant="light"
                    size="lg"
                    radius="md"
                    className="tabular-nums"
                  >
                    Смена открыта{shiftQuery.data.num ? ` · №${shiftQuery.data.num}` : ''}
                  </Badge>
                  <Badge
                    hiddenFrom="sm"
                    color="teal"
                    variant="light"
                    size="sm"
                    radius="md"
                    className="tabular-nums"
                  >
                    {shiftQuery.data.num ? `№${shiftQuery.data.num}` : 'Открыта'}
                  </Badge>
                </>
              ) : (
                <Tooltip
                  label={
                    !isOnline
                      ? 'Нет подключения к интернету'
                      : canManageShift
                        ? 'Нажмите, чтобы открыть кассовую смену на точке'
                        : 'Кассовая смена на точке закрыта'
                  }
                >
                  <Box component="span" style={{ display: 'inline-flex' }}>
                    <Badge
                      visibleFrom="sm"
                      color="red"
                      variant="light"
                      size="lg"
                      radius="md"
                      style={{ cursor: canManageShift && isOnline ? 'pointer' : 'default' }}
                      onClick={canManageShift && isOnline ? showOpenShiftModal : undefined}
                    >
                      Смена закрыта
                    </Badge>
                    <Badge
                      hiddenFrom="sm"
                      color="red"
                      variant="light"
                      size="sm"
                      radius="md"
                      style={{ cursor: canManageShift && isOnline ? 'pointer' : 'default' }}
                      onClick={canManageShift && isOnline ? showOpenShiftModal : undefined}
                    >
                      Закрыта
                    </Badge>
                  </Box>
                </Tooltip>
              )}

              <OfflineSyncBadge staff={staff} currentStore={currentStore} />

              <Divider orientation="vertical" h={28} visibleFrom="md" />

              <Group gap={8} wrap="nowrap" visibleFrom="md">
                <Avatar size={32} radius="xl" color="blue">
                  {initials || 'IC'}
                </Avatar>
                <Box>
                  <Text size="xs" fw={600} lh={1.2} lineClamp={1} maw={150}>
                    {staff.fullName}
                  </Text>
                  <Text size="11px" c="dimmed" lh={1.1}>
                    {perms.roleLabel}
                  </Text>
                </Box>
              </Group>

              <Tooltip label="Выйти из учётной записи">
                <Button
                  visibleFrom="sm"
                  variant="subtle"
                  color="gray"
                  size="sm"
                  px="xs"
                  loading={signingOut}
                  onClick={handleLogout}
                  leftSection={<LogOut size={15} />}
                >
                  Выход
                </Button>
              </Tooltip>
              <Tooltip label="Выйти из учётной записи">
                <ActionIcon
                  hiddenFrom="sm"
                  variant="subtle"
                  color="gray"
                  size="md"
                  loading={signingOut}
                  onClick={handleLogout}
                  aria-label="Выйти из учётной записи"
                >
                  <LogOut size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>
        </AppShell.Header>

        <AppShell.Navbar p="sm">
          <AppShell.Section grow component={ScrollArea} scrollbarSize={6} type="hover">
            <Stack gap={4}>
              <Text size="11px" fw={700} c="dimmed" tt="uppercase" px="sm" py={6}>
                Разделы CRM
              </Text>
              {visibleSections.map((sec) => (
                <NavLink
                  key={sec.key}
                  active={activeSection === sec.key}
                  label={sec.label}
                  description={sec.description}
                  leftSection={sec.icon}
                  rightSection={
                    sec.key === 'preorders' && readyPreordersCount > 0 ? (
                      <Badge size="xs" color="teal" variant="filled" className="tabular-nums">
                        {readyPreordersCount}
                      </Badge>
                    ) : undefined
                  }
                  color="blue"
                  variant="light"
                  style={{ borderRadius: 8, fontWeight: 500, minHeight: 44 }}
                  onClick={() => {
                    onSelectSection(sec.key);
                    closeMobileNav();
                  }}
                />
              ))}
            </Stack>
          </AppShell.Section>

          <AppShell.Section>
            <Divider my="xs" color="#E2E8F0" />
            <Box px="xs" py={4}>
              <Text size="xs" fw={600} lineClamp={1}>
                {currentStore?.name || 'Точка не выбрана'}
              </Text>
              {currentStore?.address && (
                <Text size="11px" c="dimmed" lineClamp={1}>
                  {currentStore.address}
                </Text>
              )}
            </Box>
          </AppShell.Section>
        </AppShell.Navbar>

        <AppShell.Main className={activeSection === 'pos' ? 'pos-app-main' : undefined}>
          <OfflineBanner
            staff={staff}
            currentStore={currentStore}
            compactFlush={activeSection === 'pos'}
          />
          {sessionGuard.isYesterdayShiftOpen && sessionGuard.bannerMessage && (
            <Alert
              color="orange"
              variant="filled"
              radius={activeSection === 'pos' ? 0 : 'md'}
              mb={activeSection === 'pos' ? 0 : 'sm'}
              py="xs"
              icon={<AlertTriangle size={18} />}
              data-testid="yesterday-open-shift-banner"
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text size="xs" fw={700} c="white">
                  {sessionGuard.bannerMessage}
                </Text>
                {canManageShift && activeSection !== 'shifts' && (
                  <Button
                    size="compact-xs"
                    variant="white"
                    color="orange"
                    onClick={() => onSelectSection('shifts')}
                  >
                    Закрыть смену
                  </Button>
                )}
              </Group>
            </Alert>
          )}
          {children({
            currentStore,
            currentShift: shiftQuery.data ?? null,
            isShiftLoading: shiftQuery.isLoading,
            onRequestOpenShift: showOpenShiftModal,
          })}
        </AppShell.Main>
      </AppShell>

      <OpenShiftModal
        opened={openShiftModal}
        onClose={hideOpenShiftModal}
        store={currentStore}
        staff={staff}
      />

      <SafeModal
        closeOnClickOutside={false}
        fullScreen={isMobile}
        opened={logoutWarningCount !== null}
        onClose={() => setLogoutWarningCount(null)}
        centered
        size="md"
        radius="md"
        title={
          <Group gap="xs">
            <AlertTriangle size={18} color="#D97706" />
            <Text fw={700} size="md">
              Неотправленные операции в очереди
            </Text>
          </Group>
        }
      >
        <Stack gap="md">
          <Alert color="orange" variant="light" icon={<AlertTriangle size={16} />}>
            <Text size="sm" fw={700}>
              В очереди есть неотправленные операции ({logoutWarningCount ?? 0} шт.)
            </Text>
            <Text size="xs" mt={4}>
              При выходе из аккаунта все сохранённые операции останутся в защищённой очереди на
              этом устройстве и будут отправлены после повторного входа.
            </Text>
          </Alert>

          <Group justify="flex-end" gap="xs" className="crm-sticky-modal-footer">
            <Button variant="default" size="sm" onClick={() => setLogoutWarningCount(null)}>
              Остаться
            </Button>
            <Button
              color="orange"
              size="sm"
              loading={signingOut}
              onClick={() => void executeLogoutNow()}
              data-testid="confirm-logout-with-outbox-btn"
            >
              Выйти, сохранив очередь
            </Button>
          </Group>
        </Stack>
      </SafeModal>
    </>
  );
}
