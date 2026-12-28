import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useLongRunningSessionGuard } from '../core/boot/useLongRunningSessionGuard';
import { createStorageSlot } from '../core/storage/createStorageSlot';
import {
  evaluateWeeklyBackupReminder,
  markWeeklyBackupReminderShown,
} from '../services/configBackupService';
import { SafeModal, SafeSelect } from '../core/ui';
import {
  ActionIcon,
  Alert,
  AppShell,
  Avatar,
  Badge,
  Box,
  Burger,
  Button,
  Divider,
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
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  CalendarCheck,
  LayoutDashboard,
  LogOut,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Store,
  TrendingUp,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { usePreorders } from '../api/preorders';
import { useCurrentShift } from '../api/shifts';
import {
  type AppSectionKey,
  type ShiftRecord,
  type StaffProfile,
  type StorePoint,
} from '../api/types';
import { usePermissions } from '../auth/permissions';
import { useResponsive } from '../hooks/useResponsive';
import { getUnsentOutboxCount } from '../services/offlineOutbox';
import { useCrmNetworkStatus } from '../utils/offlineCatalogSync';
import { OfflineBanner } from './OfflineBanner';
import { OfflineSyncBadge } from './OfflineSyncBadge';
import { OpenShiftModal } from './shifts/ShiftModals';

export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'crm_sidebar_collapsed_v1';

export const sidebarCollapsedSlot = createStorageSlot<boolean>({
  key: SIDEBAR_COLLAPSED_STORAGE_KEY,
  version: 1,
  schema: z.boolean(),
  fallback: false,
  migrate: (oldData) => Boolean(oldData),
});

export interface NavSectionConfig {
  key: AppSectionKey;
  label: string;
  description: string;
  icon: ReactNode;
}

export const NAV_SECTIONS: readonly NavSectionConfig[] = [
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

function mapRouteSegmentAlias(segment: string): string {
  if (segment === 'print') return 'printing';
  if (segment === 'dashboard') return 'summary';
  if (segment === 'market' || segment === 'prices') return 'price-monitor';
  return segment;
}

/**
 * Приводит любой SPA-путь или hash-маршрут (`/`, `/pos`, `/#stock/inventory?item=1`, `/print`)
 * к каноническому нормализованному пути (`/pos`, `/stock/inventory`, `/printing`).
 */
export function normalizeNavRoutePath(rawRoute: string | null | undefined): string {
  const cleaned = String(rawRoute ?? '')
    .trim()
    .replace(/^\/?#\/?/, '')
    .split('?')[0]
    .split('#')[0]
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();

  if (!cleaned) {
    return '/pos';
  }

  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) {
    return '/pos';
  }

  segments[0] = mapRouteSegmentAlias(segments[0]);
  return `/${segments.join('/')}`;
}

/**
 * Проверяет активность пункта меню:
 * - точное совпадение (`/pos` -> только `pos`, `/` -> только `pos`);
 * - вложенный подроут (`/stock/inventory` -> подсвечивает раздел `stock`, не затрагивая остальные).
 */
export function isNavSectionActive(
  sectionKey: AppSectionKey,
  currentRoutePath: string | null | undefined,
): boolean {
  const normalizedPath = normalizeNavRoutePath(currentRoutePath);
  const targetPrefix = `/${sectionKey}`;
  return normalizedPath === targetPrefix || normalizedPath.startsWith(`${targetPrefix}/`);
}

interface CrmAppShellProps {
  staff: StaffProfile;
  stores: StorePoint[];
  selectedStoreId: string | null;
  onSelectStore: (storeId: string) => void;
  activeSection: AppSectionKey;
  currentRoutePath?: string;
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
  currentRoutePath,
  onSelectStore,
  onSignOut,
  onOpenWarrantyChecker,
  onOpenSpotlight,
  children,
}: CrmAppShellProps) {
  const [mobileNavOpened, { toggle: toggleMobileNav, close: closeMobileNav }] =
    useDisclosure(false);
  const [openShiftModal, { open: showOpenShiftModal, close: hideOpenShiftModal }] =
    useDisclosure(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(() =>
    sidebarCollapsedSlot.read(),
  );
  const { online: isOnline } = useCrmNetworkStatus();
  const { isMobile, isTablet } = useResponsive();
  const [signingOut, setSigningOut] = useState(false);
  const [logoutWarningCount, setLogoutWarningCount] = useState<number | null>(null);

  useEffect(() => {
    return sidebarCollapsedSlot.subscribe((nextVal) => {
      setDesktopCollapsed(nextVal);
    });
  }, []);

  const toggleDesktopCollapsed = useCallback(() => {
    const next = !sidebarCollapsedSlot.read();
    sidebarCollapsedSlot.write(next);
    setDesktopCollapsed(next);
  }, []);

  const effectiveRoutePath = useMemo(
    () => normalizeNavRoutePath(currentRoutePath ?? `/${activeSection}`),
    [currentRoutePath, activeSection],
  );

  // Закрытие мобильного сайдбара по клавише Escape
  useEffect(() => {
    if (!mobileNavOpened) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeMobileNav();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileNavOpened, closeMobileNav]);

  // Автозакрытие мобильного меню при переходе на десктопную ширину (>= md)
  useEffect(() => {
    if (!isTablet && mobileNavOpened) {
      closeMobileNav();
    }
  }, [isTablet, mobileNavOpened, closeMobileNav]);

  // Автозакрытие мобильного меню при внешней смене маршрута (кнопка «Назад», Spotlight и т.д.)
  useEffect(() => {
    closeMobileNav();
  }, [effectiveRoutePath, closeMobileNav]);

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
  const visibleSections = useMemo(
    () => NAV_SECTIONS.filter((sec) => perms.canAccessSection(sec.key)),
    [perms],
  );
  const canSwitchStore = perms.canSwitchStore;
  const canManageShift = perms.canAccessSection('shifts');

  const storeSelectData = useMemo(
    () =>
      stores.map((st) => {
        const isDef = 'isDefault' in st && Boolean((st as { isDefault?: boolean }).isDefault);
        return {
          value: String(st.id),
          label: isDef && stores.length > 1 ? `★ ${st.name}` : st.name,
        };
      }),
    [stores],
  );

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
    closeMobileNav();
    const unsentCount = getUnsentOutboxCount();
    if (unsentCount > 0) {
      setLogoutWarningCount(unsentCount);
      return;
    }
    await executeLogoutNow();
  };

  const handleNavItemClick = (event: MouseEvent<HTMLAnchorElement>, targetKey: AppSectionKey) => {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return;
    }
    event.preventDefault();

    // Если пользователь уже находится ровно на этом маршруте (не на вложенном подроуте вроде /stock/inventory),
    // просто закрываем мобильное меню без сброса URL query-параметров (?item=ID, ?repair=ID и т.д.).
    const isExactCurrentRoute = effectiveRoutePath === `/${targetKey}`;
    closeMobileNav();
    if (isExactCurrentRoute && activeSection === targetKey) {
      return;
    }
    onSelectSection(targetKey);
  };

  const initials = staff.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const isRailMode = desktopCollapsed && !isTablet;
  const shiftOpenData = shiftQuery.data ?? null;
  const displayStaffName = (staff.fullName || '').trim() || perms.roleLabel;
  const isStaffNameSameAsRole =
    displayStaffName.toLowerCase().replace(/ё/g, 'е') ===
    (perms.roleLabel || '').trim().toLowerCase().replace(/ё/g, 'е');

  return (
    <>
      <AppShell
        zIndex={120}
        header={{ height: 64 }}
        navbar={{
          width: { base: 304, md: desktopCollapsed ? 72 : 252 },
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
          navbar: {
            backgroundColor: '#FFFFFF',
            borderRight: '1px solid #E2E8F0',
            display: 'flex',
            flexDirection: 'column',
            height:
              'calc(100dvh - var(--app-shell-header-offset, var(--app-shell-header-height, 64px)))',
            maxHeight:
              'calc(100dvh - var(--app-shell-header-offset, var(--app-shell-header-height, 64px)))',
            overflow: 'hidden',
          },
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
                w={42}
                h={42}
                data-testid="crm-mobile-burger"
                aria-expanded={mobileNavOpened}
                aria-label="Открыть меню разделов"
                style={{
                  minWidth: 42,
                  minHeight: 42,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 8,
                  flexShrink: 0,
                }}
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
                data={storeSelectData}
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

              {shiftOpenData ? (
                <>
                  <Badge
                    visibleFrom="sm"
                    color="teal"
                    variant="light"
                    size="lg"
                    radius="md"
                    className="tabular-nums"
                  >
                    Смена открыта{shiftOpenData.num ? ` · №${shiftOpenData.num}` : ''}
                  </Badge>
                  <Badge
                    hiddenFrom="sm"
                    color="teal"
                    variant="light"
                    size="sm"
                    radius="md"
                    className="tabular-nums"
                  >
                    {shiftOpenData.num ? `№${shiftOpenData.num}` : 'Открыта'}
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

              <Group gap={8} align="center" wrap="nowrap" visibleFrom="md" data-testid="header-user-profile">
                <Avatar size={32} radius="xl" color="blue" style={{ flexShrink: 0 }}>
                  {initials || 'IC'}
                </Avatar>
                <Box style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <Text size="xs" fw={600} lh={1.2} lineClamp={1} maw={150}>
                    {displayStaffName}
                  </Text>
                  {!isStaffNameSameAsRole && (
                    <Text size="11px" c="dimmed" lh={1.1}>
                      {perms.roleLabel}
                    </Text>
                  )}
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
                  onClick={() => void handleLogout()}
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
                  onClick={() => void handleLogout()}
                  aria-label="Выйти из учётной записи"
                >
                  <LogOut size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>
        </AppShell.Header>

        {/* Затемнённый фон под открытым мобильным сайдбаром (< md) для закрытия в 1 тап мимо меню */}
        {mobileNavOpened && (
          <Box
            hiddenFrom="md"
            data-testid="crm-mobile-navbar-backdrop"
            aria-hidden="true"
            onClick={closeMobileNav}
            style={{
              position: 'fixed',
              top: 'var(--app-shell-header-offset, 64px)',
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 120,
              backgroundColor: 'rgba(15, 23, 42, 0.38)',
              backdropFilter: 'blur(1.5px)',
              WebkitBackdropFilter: 'blur(1.5px)',
            }}
          />
        )}

        <AppShell.Navbar p={0} className="crm-app-navbar" data-testid="crm-app-navbar">
          {/* 1. Верхняя фиксированная секция: активная точка / бренд и кнопка сворачивания меню */}
          <AppShell.Section
            data-testid="sidebar-top-section"
            style={{
              flexShrink: 0,
              borderBottom: '1px solid #E2E8F0',
              backgroundColor: '#FFFFFF',
            }}
            px={isRailMode ? 8 : 'sm'}
            py={8}
          >
            {isRailMode ? (
              <Stack gap={6} align="center">
                <Tooltip
                  label={`Точка: ${currentStore?.name || 'Не выбрана'}${currentStore?.address ? ` (${currentStore.address})` : ''}`}
                  position="right"
                  withArrow
                >
                  <ThemeIcon size={34} radius="md" color="blue" variant="light">
                    <Store size={17} />
                  </ThemeIcon>
                </Tooltip>
                <Tooltip label="Развернуть боковое меню" position="right" withArrow>
                  <ActionIcon
                    visibleFrom="md"
                    variant="subtle"
                    color="gray"
                    size={34}
                    radius="md"
                    onClick={toggleDesktopCollapsed}
                    data-testid="sidebar-collapse-toggle"
                    aria-label="Развернуть боковое меню"
                  >
                    <PanelLeftOpen size={17} />
                  </ActionIcon>
                </Tooltip>
              </Stack>
            ) : (
              <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                  <ThemeIcon
                    size={30}
                    radius="md"
                    color="blue"
                    variant="light"
                    style={{ flexShrink: 0 }}
                  >
                    <Store size={15} />
                  </ThemeIcon>
                  <Box style={{ minWidth: 0, flex: 1 }}>
                    <Text size="xs" fw={700} c="#0F172A" lineClamp={1} lh={1.2}>
                      {currentStore?.name || 'Точка не выбрана'}
                    </Text>
                    <Text size="10.5px" c="dimmed" lineClamp={1} lh={1.15}>
                      {currentStore?.address || 'Навигация разделов CRM'}
                    </Text>
                  </Box>
                </Group>

                <Tooltip label="Свернуть боковое меню в иконки" position="right" withArrow>
                  <ActionIcon
                    visibleFrom="md"
                    variant="subtle"
                    color="gray"
                    size={32}
                    radius="md"
                    onClick={toggleDesktopCollapsed}
                    data-testid="sidebar-collapse-toggle"
                    aria-label="Свернуть боковое меню"
                    style={{ flexShrink: 0 }}
                  >
                    <PanelLeftClose size={16} />
                  </ActionIcon>
                </Tooltip>

                <ActionIcon
                  hiddenFrom="md"
                  variant="subtle"
                  color="gray"
                  size={40}
                  radius="md"
                  onClick={closeMobileNav}
                  data-testid="sidebar-mobile-close-btn"
                  aria-label="Закрыть меню разделов"
                  style={{ minWidth: 40, minHeight: 40, flexShrink: 0 }}
                >
                  <X size={18} />
                </ActionIcon>
              </Group>
            )}
          </AppShell.Section>

          {/* 2. Средняя прокручиваемая секция со списком разделов (flex: 1 1 0%, minHeight: 0) */}
          <AppShell.Section
            grow
            component={ScrollArea}
            type="scroll"
            scrollbarSize={6}
            offsetScrollbars
            className="crm-app-navbar-scroll"
            data-testid="sidebar-nav-scroll"
            style={{
              flex: '1 1 0%',
              minHeight: 0,
            }}
          >
            <Stack gap={4} px={isRailMode ? 8 : 'sm'} py="xs">
              {!isRailMode && (
                <Text size="11px" fw={700} c="dimmed" tt="uppercase" px="xs" py={4}>
                  Разделы CRM
                </Text>
              )}

              {visibleSections.map((sec) => {
                const isActive = isNavSectionActive(sec.key, effectiveRoutePath);
                const sectionHref = `/#${sec.key}`;
                const hasPreorderBadge = sec.key === 'preorders' && readyPreordersCount > 0;

                const navItem = (
                  <NavLink
                    key={sec.key}
                    component="a"
                    href={sectionHref}
                    active={isActive}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={sec.label}
                    data-testid={`sidebar-nav-link-${sec.key}`}
                    label={sec.label}
                    description={sec.description}
                    leftSection={sec.icon}
                    rightSection={
                      hasPreorderBadge ? (
                        <Badge size="xs" color="teal" variant="filled" className="tabular-nums">
                          {readyPreordersCount}
                        </Badge>
                      ) : undefined
                    }
                    color="blue"
                    variant="light"
                    style={{
                      borderRadius: 8,
                      fontWeight: 500,
                      minHeight: 44,
                    }}
                    onClick={(event) => handleNavItemClick(event, sec.key)}
                  />
                );

                if (isRailMode) {
                  return (
                    <Tooltip
                      key={sec.key}
                      label={
                        hasPreorderBadge
                          ? `${sec.label} (${readyPreordersCount})`
                          : sec.label
                      }
                      position="right"
                      withArrow
                      openDelay={60}
                    >
                      <Box style={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
                        <NavLink
                          component="a"
                          href={sectionHref}
                          active={isActive}
                          aria-current={isActive ? 'page' : undefined}
                          aria-label={sec.label}
                          data-testid={`sidebar-nav-link-${sec.key}`}
                          leftSection={sec.icon}
                          color="blue"
                          variant="light"
                          style={{
                            borderRadius: 10,
                            minHeight: 44,
                            width: 48,
                            padding: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                          styles={{
                            section: { marginInlineEnd: 0 },
                            body: { display: 'none' },
                          }}
                          onClick={(event) => handleNavItemClick(event, sec.key)}
                        />
                        {hasPreorderBadge && (
                          <Badge
                            size="xs"
                            color="teal"
                            variant="filled"
                            circle
                            className="tabular-nums"
                            style={{
                              position: 'absolute',
                              top: 2,
                              right: 4,
                              pointerEvents: 'none',
                            }}
                          >
                            {readyPreordersCount}
                          </Badge>
                        )}
                      </Box>
                    </Tooltip>
                  );
                }

                return navItem;
              })}
            </Stack>
          </AppShell.Section>

          {/* 3. Нижняя прижатая секция: профиль сотрудника, статус смены/сети и кнопка «Выйти» */}
          <AppShell.Section
            data-testid="sidebar-bottom-section"
            style={{
              flexShrink: 0,
              borderTop: '1px solid #E2E8F0',
              backgroundColor: '#FFFFFF',
              paddingTop: 8,
              paddingLeft: isRailMode ? 8 : 12,
              paddingRight: isRailMode ? 8 : 12,
              paddingBottom: 'calc(8px + env(safe-area-inset-bottom, 0px))',
            }}
          >
            {isRailMode ? (
              <Stack gap={6} align="center">
                <Tooltip
                  label={`${staff.fullName} · ${perms.roleLabel} · ${shiftOpenData ? 'Смена открыта' : 'Смена закрыта'}`}
                  position="right"
                  withArrow
                >
                  <Avatar size={32} radius="xl" color="blue">
                    {initials || 'IC'}
                  </Avatar>
                </Tooltip>
                <Tooltip label="Выйти из учётной записи" position="right" withArrow>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size={36}
                    radius="md"
                    loading={signingOut}
                    onClick={() => void handleLogout()}
                    data-testid="sidebar-logout-btn"
                    aria-label="Выйти из профиля"
                  >
                    <LogOut size={16} />
                  </ActionIcon>
                </Tooltip>
              </Stack>
            ) : (
              <Stack gap={8}>
                <Group justify="space-between" align="center" wrap="nowrap" gap={6}>
                  <Badge
                    size="xs"
                    radius="sm"
                    variant="light"
                    color={shiftOpenData ? 'teal' : 'red'}
                    className="tabular-nums"
                    style={{
                      cursor: !shiftOpenData && canManageShift && isOnline ? 'pointer' : 'default',
                    }}
                    onClick={
                      !shiftOpenData && canManageShift && isOnline
                        ? () => {
                            closeMobileNav();
                            showOpenShiftModal();
                          }
                        : undefined
                    }
                  >
                    {shiftOpenData
                      ? `Смена${shiftOpenData.num ? ` №${shiftOpenData.num}` : ' открыта'}`
                      : 'Смена закрыта'}
                  </Badge>

                  <Box
                    component="span"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      height: 22,
                      paddingInline: 8,
                      borderRadius: 999,
                      backgroundColor: isOnline ? '#ECFDF5' : '#FFF7ED',
                      border: `1px solid ${isOnline ? '#A7F3D0' : '#FED7AA'}`,
                      color: isOnline ? '#047857' : '#C2410C',
                      flexShrink: 0,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Box
                      component="span"
                      aria-hidden="true"
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        backgroundColor: isOnline ? '#10B981' : '#F97316',
                        flexShrink: 0,
                      }}
                    />
                    <Text component="span" size="11px" fw={600} lh={1} style={{ whiteSpace: 'nowrap' }}>
                      {isOnline ? 'Онлайн' : 'Офлайн'}
                    </Text>
                  </Box>
                </Group>

                <Group justify="space-between" align="center" wrap="nowrap" gap={8}>
                  <Group gap={8} align="center" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                    <Avatar size={30} radius="xl" color="blue" style={{ flexShrink: 0 }}>
                      {initials || 'IC'}
                    </Avatar>
                    <Box style={{ minWidth: 0, flex: 1 }}>
                      <Text size="xs" fw={600} lh={1.2} lineClamp={1}>
                        {displayStaffName}
                      </Text>
                      {!isStaffNameSameAsRole && (
                        <Text size="10.5px" c="dimmed" lh={1.15} lineClamp={1}>
                          {perms.roleLabel}
                        </Text>
                      )}
                    </Box>
                  </Group>

                  <Button
                    variant="light"
                    color="gray"
                    size="compact-xs"
                    loading={signingOut}
                    onClick={() => void handleLogout()}
                    leftSection={<LogOut size={13} />}
                    data-testid="sidebar-logout-btn"
                    style={{ minHeight: 32, flexShrink: 0 }}
                  >
                    Выйти
                  </Button>
                </Group>
              </Stack>
            )}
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
