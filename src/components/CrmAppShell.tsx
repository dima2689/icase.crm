import { useEffect, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  AppShell,
  Avatar,
  Badge,
  Box,
  Burger,
  Button,
  Divider,
  Group,
  Modal,
  NavLink,
  NumberInput,
  Select,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  ArrowLeftRight,
  LogOut,
  Package,
  Printer,
  Settings,
  ShoppingCart,
  Store,
  Users,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { useCurrentShift, useOpenShift } from '../api/pos';
import {
  canAccessSection,
  ROLE_LABELS,
  type AppSectionKey,
  type ShiftRecord,
  type StaffProfile,
  type StorePoint,
} from '../api/types';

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
    key: 'printing',
    label: 'Печать и шаблоны',
    description: 'Этикетки IMEI, ценники и А4',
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
  children,
}: CrmAppShellProps) {
  const [mobileNavOpened, { toggle: toggleMobileNav, close: closeMobileNav }] = useDisclosure(false);
  const [openShiftModal, { open: showOpenShiftModal, close: hideOpenShiftModal }] = useDisclosure(false);
  const [openCashAmount, setOpenCashAmount] = useState<number | string>(0);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const currentStore = stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null;
  const shiftQuery = useCurrentShift(currentStore?.id ?? null);
  const openShiftMutation = useOpenShift();

  const visibleSections = NAV_SECTIONS.filter((sec) => canAccessSection(staff, sec.key));
  const canSwitchStore =
    staff.role === 'owner' || staff.role === 'manager' || !staff.pointId || stores.length > 1;
  const canManageShift = canAccessSection(staff, 'shifts');

  const handleOpenShiftSubmit = async () => {
    if (!currentStore) return;
    try {
      const shiftNum = await openShiftMutation.mutateAsync({
        pointId: currentStore.id,
        openCash: Number(openCashAmount) || 0,
      });
      notifications.show({
        color: 'teal',
        title: 'Смена открыта',
        message: `Кассовая смена ${shiftNum ? `№${shiftNum}` : ''} открыта на точке «${currentStore.name}»`,
      });
      hideOpenShiftModal();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось открыть смену',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
  };

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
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
        padding={activeSection === 'pos' ? 0 : { base: 'xs', sm: 'md' }}
        styles={{
          main: { backgroundColor: '#F8FAFC', overflowX: 'hidden' },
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

              <Select
                aria-label="Текущая торговая точка"
                placeholder="Точка"
                size="xs"
                style={{ minWidth: 0, flex: '1 1 auto', maxWidth: 220 }}
                allowDeselect={false}
                disabled={!canSwitchStore || stores.length <= 1}
                value={currentStore?.id ?? null}
                onChange={(val) => {
                  if (val) onSelectStore(val);
                }}
                data={stores.map((st) => ({
                  value: st.id,
                  label: st.name,
                }))}
              />
            </Group>

            <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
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
                    canManageShift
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
                      style={{ cursor: canManageShift ? 'pointer' : 'default' }}
                      onClick={canManageShift ? showOpenShiftModal : undefined}
                    >
                      Смена закрыта
                    </Badge>
                    <Badge
                      hiddenFrom="sm"
                      color="red"
                      variant="light"
                      size="sm"
                      radius="md"
                      style={{ cursor: canManageShift ? 'pointer' : 'default' }}
                      onClick={canManageShift ? showOpenShiftModal : undefined}
                    >
                      Закрыта
                    </Badge>
                  </Box>
                </Tooltip>
              )}

              <Badge
                visibleFrom="sm"
                color={isOnline ? 'green' : 'red'}
                variant="dot"
                size="md"
                leftSection={isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
              >
                {isOnline ? 'Онлайн' : 'Офлайн'}
              </Badge>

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
                    {ROLE_LABELS[staff.role] ?? staff.role}
                  </Text>
                </Box>
              </Group>

              <Tooltip label="Выйти из учётной записи">
                <Button
                  visibleFrom="sm"
                  variant="subtle"
                  color="gray"
                  size="xs"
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
          <AppShell.Section grow>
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
                  color="blue"
                  variant="light"
                  style={{ borderRadius: 8, fontWeight: 500 }}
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
          {children({
            currentStore,
            currentShift: shiftQuery.data ?? null,
            isShiftLoading: shiftQuery.isLoading,
            onRequestOpenShift: showOpenShiftModal,
          })}
        </AppShell.Main>
      </AppShell>

      <Modal
        opened={openShiftModal}
        onClose={hideOpenShiftModal}
        title="Открытие кассовой смены"
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            Точка: <b>{currentStore?.name}</b>. Укажите входящий остаток наличных в денежном ящике.
          </Text>
          <NumberInput
            label="Наличные в кассе на начало смены (₽)"
            thousandSeparator=" "
            min={0}
            allowNegative={false}
            decimalScale={2}
            value={openCashAmount}
            onChange={setOpenCashAmount}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={hideOpenShiftModal}>
              Отмена
            </Button>
            <Button
              color="teal"
              loading={openShiftMutation.isPending}
              onClick={handleOpenShiftSubmit}
            >
              Открыть смену
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
