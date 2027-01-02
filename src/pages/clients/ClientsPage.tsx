import { usePermissions } from '../../auth/permissions';
import { MessengerActionMenu } from '../../components/MessengerActionMenu';
import { useModuleConfig } from '../../core/config';
import { SectionSettingsButton } from '../../core/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Avatar,
  Badge,
  Box,
  Button,
  CopyButton,
  Group,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  MantineReactTable,
  useMantineReactTable,
  type MRT_ColumnDef,
  type MRT_Localization,
} from 'mantine-react-table';
import {
  AlertCircle,
  Check,
  Copy,
  RefreshCw,
  Search,
  ShoppingBag,
  TrendingUp,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { matchClientQuery, useClientsList } from '../../api/clients';
import { isEsimEidBarcode } from '../../utils/barcodeClassifier';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import {
  type ClientFilterSegment,
  type ClientRecord,
  type PendingClientContext,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import {
  extractPhone10,
  formatDateShort,
  formatMoney,
  fromKopeks,
  toKopeks,
} from '../../utils/format';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useUrlEntityId } from '../../hooks/useUrlEntityId';
import { ClientDetailsDrawer } from './ClientDetailsDrawer';
import { ClientFormModal } from './ClientFormModal';

const MRT_RU_LOCALIZATION: Partial<MRT_Localization> = {
  noRecordsToDisplay: 'Клиенты по заданному запросу не найдены',
  rowsPerPage: 'Строк на странице',
  of: 'из',
  search: 'Поиск',
  showHideColumns: 'Колонки',
  toggleDensity: 'Плотность строк',
  sortByColumnAsc: 'Сортировать по возрастанию',
  sortByColumnDesc: 'Сортировать по убыванию',
  clearSort: 'Сбросить сортировку',
};

function getInitials(name: string): string {
  const parts = name
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-zА-Яа-яЁё0-9]/g, ''))
    .filter(Boolean);
  if (parts.length === 0) return 'КЛ';
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

interface ClientsPageProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
  onStartPosSaleForClient: (client: PendingClientContext) => void;
  onStartRepairForClient: (client: PendingClientContext) => void;
  onOpenRepairOrder?: (repairId: string) => void;
  pendingOpenClientId?: string | null;
  onConsumePendingOpenClientId?: () => void;
}

export function ClientsPage({
  staff,
  currentStore,
  onStartPosSaleForClient,
  onStartRepairForClient,
  onOpenRepairOrder,
  pendingOpenClientId,
  onConsumePendingOpenClientId,
}: ClientsPageProps) {
  const { isMobile } = useResponsive();
  const { sectionConfig: clientsCfg } = useModuleConfig('clients');
  const [searchInput, setSearchInput] = usePersistedState<string>('crm_page_clients_search', '');
  const [debouncedSearch] = useDebouncedValue(searchInput, 200);
  const lastWarnedEidRef = useRef<string>('');

  const handleClientSearchChange = useCallback(
    (nextVal: string) => {
      setSearchInput(nextVal);
      const trimmed = nextVal.trim();
      if (!trimmed) {
        lastWarnedEidRef.current = '';
        return;
      }
      if (isEsimEidBarcode(trimmed) && lastWarnedEidRef.current !== trimmed) {
        lastWarnedEidRef.current = trimmed;
        notifications.show({
          color: 'orange',
          title: 'Отсканирован 32-значный EID чипа eSIM',
          message:
            'EID не привязан к чеку или ремонту. Отсканируйте 15-значный IMEI или серийный номер S/N устройства.',
        });
      }
    },
    [setSearchInput],
  );
  const [segment, setSegment] = usePersistedState<ClientFilterSegment>('crm_page_clients_segment', 'all');

  const [formOpened, setFormOpened] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);
  const [selectedClientId, openClientInUrl, closeClientInUrl] = useUrlEntityId('client');
  const setSelectedClientId = useCallback(
    (id: string | null) => {
      if (id) {
        openClientInUrl(id);
      } else {
        closeClientInUrl();
      }
    },
    [openClientInUrl, closeClientInUrl],
  );

  useEffect(() => {
    if (!pendingOpenClientId) return;
    setSelectedClientId(pendingOpenClientId);
    onConsumePendingOpenClientId?.();
  }, [pendingOpenClientId, onConsumePendingOpenClientId]);

  // Базовый список всех клиентов для KPI, счётчиков сегментов и проверки дубликатов телефона
  const allClientsQuery = useClientsList();
  const allClients = allClientsQuery.data ?? [];

  const { canManageClients: allowClientWrite } = usePermissions(staff);

  const searchedWithMatches = useMemo(() => {
    const q = debouncedSearch.trim();
    const matchedCodeById = new Map<string, string>();
    const list: ClientRecord[] = [];

    for (const c of allClients) {
      if (!q) {
        list.push(c);
        continue;
      }
      const res = matchClientQuery(c, q);
      if (res.matched) {
        list.push(c);
        if (res.matchedCode) {
          matchedCodeById.set(c.id, res.matchedCode);
        }
      }
    }

    return { list, matchedCodeById };
  }, [allClients, debouncedSearch]);

  const segmentCounts = useMemo(() => {
    const src = searchedWithMatches.list;
    let purchases = 0;
    let repairs = 0;
    let tradein = 0;
    for (const c of src) {
      if (c.purchasesCount > 0) purchases += 1;
      if (c.repairsCount > 0) repairs += 1;
      if (c.tradeInCount > 0) tradein += 1;
    }
    return {
      all: src.length,
      purchases,
      repairs,
      tradein,
    };
  }, [searchedWithMatches.list]);

  const [visibleMobileClientsCount, setVisibleMobileClientsCount] = useState(50);
  const filteredClients = useMemo(() => {
    return searchedWithMatches.list.filter((c) => {
      if (segment === 'with_purchases') return c.purchasesCount > 0;
      if (segment === 'with_repairs') return c.repairsCount > 0;
      if (segment === 'with_tradein') return c.tradeInCount > 0;
      return true;
    });
  }, [searchedWithMatches.list, segment]);

  const kpiMetrics = useMemo(() => {
    let withPurchases = 0;
    let withRepairs = 0;
    let totalSalesKopeks = 0;
    for (const c of allClients) {
      if (c.purchasesCount > 0) withPurchases += 1;
      if (c.repairsCount > 0) withRepairs += 1;
      totalSalesKopeks += toKopeks(c.totalPurchasesAmount);
    }
    return {
      totalClients: allClients.length,
      withPurchases,
      withRepairs,
      totalPurchasesAmount: fromKopeks(totalSalesKopeks),
    };
  }, [allClients]);

  const selectedClient = useMemo(
    () => allClients.find((c) => c.id === selectedClientId) ?? null,
    [allClients, selectedClientId],
  );

  useEffect(() => {
    if (!selectedClientId) return;
    if (allClientsQuery.isLoading || allClientsQuery.isFetching || !allClientsQuery.isSuccess) {
      return;
    }
    if (!selectedClient) {
      closeClientInUrl();
    }
  }, [
    selectedClientId,
    allClientsQuery.isLoading,
    allClientsQuery.isFetching,
    allClientsQuery.isSuccess,
    selectedClient,
    closeClientInUrl,
  ]);

  const handleOpenCreate = () => {
    setEditingClient(null);
    setFormOpened(true);
  };

  const handleOpenEdit = (client: ClientRecord) => {
    setEditingClient(client);
    setFormOpened(true);
  };

  const columns = useMemo<MRT_ColumnDef<ClientRecord>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Имя / ФИО',
        size: 215,
        Cell: ({ row }) => {
          const c = row.original;
          const matchedCode = searchedWithMatches.matchedCodeById.get(c.id);
          return (
            <Group gap="sm" wrap="nowrap">
              <Avatar
                size={36}
                radius="md"
                color={c.blacklisted ? 'red' : 'blue'}
                variant="light"
              >
                {getInitials(c.name)}
              </Avatar>
              <Box style={{ minWidth: 0 }}>
                <Group gap={6} wrap="wrap">
                  <Text fw={600} size="sm" lh={1.25}>
                    {c.name}
                  </Text>
                  {c.discount > 0 && (
                    <Badge size="xs" color="blue" variant="light" className="tabular-nums">
                      −{c.discount}%
                    </Badge>
                  )}
                  {c.blacklisted && (
                    <Badge size="xs" color="red" variant="filled">
                      ЧС
                    </Badge>
                  )}
                </Group>
                {matchedCode && (
                  <Badge
                    mt={3}
                    size="xs"
                    color="indigo"
                    variant="light"
                    className="mono-imei"
                  >
                    IMEI/SN: {matchedCode}
                  </Badge>
                )}
              </Box>
            </Group>
          );
        },
      },
      {
        accessorKey: 'phone',
        header: 'Телефон',
        size: 185,
        Cell: ({ row }) => {
          const c = row.original;
          if (!c.phoneDisplay) {
            return (
              <Text size="sm" c="dimmed">
                —
              </Text>
            );
          }
          const key10 = extractPhone10(c.phone);
          const copyVal = key10.length === 10 ? `+7${key10}` : c.phoneDisplay;
          return (
            <Group gap={6} wrap="nowrap">
              <Text size="sm" fw={500} className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                {c.phoneDisplay}
              </Text>
              <CopyButton value={copyVal} timeout={1400}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? 'Скопировано' : 'Копировать номер'} withArrow>
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      color={copied ? 'teal' : 'gray'}
                      onClick={(e) => {
                        e.stopPropagation();
                        copy();
                      }}
                      aria-label="Копировать телефон"
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </ActionIcon>
                  </Tooltip>
                )}
              </CopyButton>
              {clientsCfg.toggles.showQuickMessengers && (
                <Box onClick={(e) => e.stopPropagation()}>
                  <MessengerActionMenu phone={c.phone} variables={{ clientName: c.name }} />
                </Box>
              )}
            </Group>
          );
        },
      },
      ...((clientsCfg.toggles.showPurchaseHistoryCol || clientsCfg.toggles.showRepairsHistoryCol)
        ? [
            {
              id: 'activityCounters',
              accessorFn: (r: ClientRecord) => r.purchasesCount + r.repairsCount,
              header: 'Покупок / Ремонтов',
              size: 170,
              Cell: ({ row }: { row: { original: ClientRecord } }) => {
                const c = row.original;
                return (
                  <Group gap={6} wrap="wrap">
                    {clientsCfg.toggles.showPurchaseHistoryCol && (
                      <Badge
                        size="sm"
                        variant={c.purchasesCount > 0 ? 'light' : 'outline'}
                        color={c.purchasesCount > 0 ? 'blue' : 'gray'}
                        className="tabular-nums"
                      >
                        Покупок: {c.purchasesCount}
                      </Badge>
                    )}
                    {clientsCfg.toggles.showRepairsHistoryCol && (
                      <Badge
                        size="sm"
                        variant={c.repairsCount > 0 ? 'light' : 'outline'}
                        color={c.repairsCount > 0 ? 'indigo' : 'gray'}
                        className="tabular-nums"
                      >
                        Ремонтов: {c.repairsCount}
                      </Badge>
                    )}
                    {c.tradeInCount > 0 && (
                      <Badge size="xs" variant="light" color="teal" className="tabular-nums">
                        Trade-In: {c.tradeInCount}
                      </Badge>
                    )}
                  </Group>
                );
              },
            } as MRT_ColumnDef<ClientRecord>,
          ]
        : []),
      ...(clientsCfg.toggles.showTotalSpentCol
        ? [
            {
              accessorKey: 'totalPurchasesAmount',
              header: 'Сумма покупок',
              size: 145,
              Cell: ({ row }: { row: { original: ClientRecord } }) => {
                const amt = row.original.totalPurchasesAmount;
                return (
                  <Text
                    size="sm"
                    fw={amt > 0 ? 700 : 500}
                    c={amt > 0 ? 'dark.9' : 'dimmed'}
                    className="tabular-nums"
                  >
                    {formatMoney(amt)}
                  </Text>
                );
              },
            } as MRT_ColumnDef<ClientRecord>,
          ]
        : []),
      {
        accessorKey: 'lastVisitAt',
        header: 'Последний визит',
        size: 130,
        Cell: ({ row }) => (
          <Text size="sm" c="dark.7" className="tabular-nums">
            {formatDateShort(row.original.lastVisitAt)}
          </Text>
        ),
      },
      {
        accessorKey: 'note',
        header: 'Заметка',
        size: 175,
        Cell: ({ row }) => {
          const c = row.original;
          if (!c.note && c.tags.length === 0) {
            return (
              <Text size="xs" c="dimmed">
                —
              </Text>
            );
          }
          return (
            <Stack gap={4}>
              {c.tags.length > 0 && (
                <Group gap={4} wrap="wrap">
                  {c.tags.slice(0, 3).map((tag) => (
                    <Badge key={tag} size="xs" variant="outline" color="blue">
                      {tag}
                    </Badge>
                  ))}
                </Group>
              )}
              {c.note && (
                <Text size="xs" c="dark.6" lineClamp={2}>
                  {c.note}
                </Text>
              )}
            </Stack>
          );
        },
      },
    ],
    [
      searchedWithMatches.matchedCodeById,
      clientsCfg.toggles.showQuickMessengers,
      clientsCfg.toggles.showPurchaseHistoryCol,
      clientsCfg.toggles.showRepairsHistoryCol,
      clientsCfg.toggles.showTotalSpentCol,
    ],
  );

  const mobileHiddenClientCols = useMemo(
    () => ({ note: false, lastVisitAt: false }),
    [],
  );
  const mrtState = useResponsiveMrtState(mobileHiddenClientCols, isMobile);

  const table = useMantineReactTable({
    columns,
    data: filteredClients,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableDensityToggle: true,
    enableFullScreenToggle: false,
    enableHiding: true,
    enableStickyHeader: !isMobile,
    onDensityChange: mrtState.onDensityChange,
    onColumnVisibilityChange: mrtState.onColumnVisibilityChange,
    initialState: {
      pagination: { pageIndex: 0, pageSize: 25 },
      density: isMobile ? 'xs' : 'md',
    },
    state: {
      density: mrtState.density,
      columnVisibility: mrtState.columnVisibility,
      isLoading: allClientsQuery.isLoading,
      showProgressBars: allClientsQuery.isFetching,
    },
    localization: MRT_RU_LOCALIZATION,
    mantinePaperProps: {
      shadow: 'none',
      radius: 'md',
      style: {
        border: '1px solid #E2E8F0',
        backgroundColor: '#FFFFFF',
        maxWidth: '100%',
      },
    },
    mantineTableContainerProps: {
      style: {
        ...RESPONSIVE_MRT_CONTAINER_PROPS.style,
        maxHeight: isMobile ? undefined : 'calc(100dvh - 340px)',
        minHeight: isMobile ? undefined : 320,
      },
    },
    mantineTableBodyRowProps: ({ row }) => ({
      className: 'crm-mrt-row',
      onClick: () => setSelectedClientId(row.original.id),
      style: {
        cursor: 'pointer',
        backgroundColor:
          selectedClientId === row.original.id ? '#EFF6FF' : undefined,
      },
    }),
  });

  return (
    <Box className="crm-page-shell" maw={1440} mx="auto">
      <Stack gap="md">
        {/* Заголовок и основная кнопка */}
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box>
            <Title order={3} fw={700} c="dark.9">
              Клиенты
            </Title>
            <Text size="sm" c="dimmed">
              Единый справочник покупателей, история чеков, гарантий, ремонтов и Trade-In
            </Text>
          </Box>

          <Group gap="xs" wrap="nowrap" style={{ width: isMobile ? '100%' : 'auto' }}>
            <SectionSettingsButton section="clients" staff={staff} />
            <Tooltip label="Обновить базу клиентов" withArrow>
              <ActionIcon
                variant="default"
                size="lg"
                className="crm-touch-icon"
                onClick={() => void allClientsQuery.refetch()}
                loading={allClientsQuery.isFetching}
                aria-label="Обновить список клиентов"
              >
                <RefreshCw size={16} />
              </ActionIcon>
            </Tooltip>

            {allowClientWrite && (
              <Button
                color="blue"
                className="crm-touch-btn"
                style={{ flex: isMobile ? 1 : undefined }}
                leftSection={<UserPlus size={16} />}
                onClick={handleOpenCreate}
              >
                + Новый клиент
              </Button>
            )}
          </Group>
        </Group>

        {/* KPI-карточки */}
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
          <Paper
            p="md"
            radius="md"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
          >
            <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
              <Box style={{ minWidth: 0 }}>
                <Text size="xs" c="dimmed" fw={600} tt="uppercase">
                  Всего клиентов
                </Text>
                <Text fw={700} size="xl" mt={4} className="tabular-nums">
                  {kpiMetrics.totalClients}
                </Text>
              </Box>
              <Avatar size={36} radius="md" color="blue" variant="light" style={{ flexShrink: 0 }}>
                <Users size={18} />
              </Avatar>
            </Group>
          </Paper>

          <Paper
            p="md"
            radius="md"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
          >
            <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
              <Box style={{ minWidth: 0 }}>
                <Text size="xs" c="dimmed" fw={600} tt="uppercase">
                  С покупками
                </Text>
                <Text fw={700} size="xl" mt={4} className="tabular-nums">
                  {kpiMetrics.withPurchases}
                </Text>
              </Box>
              <Avatar size={36} radius="md" color="teal" variant="light" style={{ flexShrink: 0 }}>
                <ShoppingBag size={18} />
              </Avatar>
            </Group>
          </Paper>

          <Paper
            p="md"
            radius="md"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
          >
            <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
              <Box style={{ minWidth: 0 }}>
                <Text size="xs" c="dimmed" fw={600} tt="uppercase">
                  С ремонтами
                </Text>
                <Text fw={700} size="xl" mt={4} className="tabular-nums">
                  {kpiMetrics.withRepairs}
                </Text>
              </Box>
              <Avatar size={36} radius="md" color="indigo" variant="light" style={{ flexShrink: 0 }}>
                <Wrench size={18} />
              </Avatar>
            </Group>
          </Paper>

          <Paper
            p="md"
            radius="md"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
          >
            <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
              <Box style={{ minWidth: 0 }}>
                <Text size="xs" c="dimmed" fw={600} tt="uppercase">
                  Сумма покупок базы
                </Text>
                <Text
                  fw={700}
                  size="xl"
                  mt={4}
                  className="tabular-nums"
                  c="blue.7"
                  style={{ whiteSpace: 'nowrap' }}
                >
                  {formatMoney(kpiMetrics.totalPurchasesAmount)}
                </Text>
              </Box>
              <Avatar size={36} radius="md" color="blue" variant="light" style={{ flexShrink: 0 }}>
                <TrendingUp size={18} />
              </Avatar>
            </Group>
          </Paper>
        </SimpleGrid>

        {/* Панель поиска и фильтрации */}
        <Paper
          p="sm"
          radius="md"
          style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
        >
          <Group justify="space-between" align="center" gap="sm" wrap="wrap">
            <TextInput
              size="sm"
              style={{ flex: '1 1 240px', minWidth: 0, width: isMobile ? '100%' : 'auto' }}
              placeholder="Поиск по имени, телефону, IMEI или S/N…"
              leftSection={<Search size={16} />}
              value={searchInput}
              onChange={(e) => handleClientSearchChange(e.currentTarget.value)}
              rightSection={
                searchInput ? (
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="gray"
                    onClick={() => handleClientSearchChange('')}
                    aria-label="Очистить поиск"
                  >
                    <X size={14} />
                  </ActionIcon>
                ) : undefined
              }
            />

            <Box className="crm-scroll-strip" style={{ width: isMobile ? '100%' : 'auto' }}>
              <SegmentedControl
                size="sm"
                value={segment}
                onChange={(v) => setSegment(v as ClientFilterSegment)}
                data={[
                  { label: `Все (${segmentCounts.all})`, value: 'all' },
                  { label: `С покупками (${segmentCounts.purchases})`, value: 'with_purchases' },
                  { label: `С ремонтами (${segmentCounts.repairs})`, value: 'with_repairs' },
                  { label: `Trade-In (${segmentCounts.tradein})`, value: 'with_tradein' },
                ]}
              />
            </Box>
          </Group>
        </Paper>

        {allClientsQuery.isError && (
          <Alert
            color="red"
            variant="light"
            icon={<AlertCircle size={16} />}
            title="Ошибка загрузки списка клиентов"
          >
            <Group justify="space-between" align="center">
              <Text size="sm">
                {allClientsQuery.error instanceof Error
                  ? allClientsQuery.error.message
                  : 'Не удалось получить данные из базы'}
              </Text>
              <Button
                size="xs"
                variant="light"
                color="red"
                onClick={() => void allClientsQuery.refetch()}
              >
                Повторить
              </Button>
            </Group>
          </Alert>
        )}

        {/* Таблица клиентов / Мобильные карточки */}
        {isMobile ? (
          <Stack gap="xs">
            {allClientsQuery.isLoading ? (
              <>
                <Skeleton height={92} radius="md" />
                <Skeleton height={92} radius="md" />
                <Skeleton height={92} radius="md" />
              </>
            ) : filteredClients.length === 0 ? (
              <Paper p="lg" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
                <Stack align="center" gap="xs">
                  <Text size="sm" fw={600} ta="center">
                    {searchInput || segment !== 'all'
                      ? 'Клиенты по выбранным фильтрам не найдены'
                      : 'База клиентов пока пуста'}
                  </Text>
                  <Group gap="xs" justify="center" wrap="wrap">
                    {(searchInput || segment !== 'all') && (
                      <Button
                        size="xs"
                        variant="default"
                        onClick={() => {
                          setSearchInput('');
                          setSegment('all');
                        }}
                      >
                        Сбросить фильтры
                      </Button>
                    )}
                    {allowClientWrite && (
                      <Button size="xs" color="blue" onClick={handleOpenCreate}>
                        + Добавить клиента
                      </Button>
                    )}
                  </Group>
                </Stack>
              </Paper>
            ) : (
              <>
                {filteredClients.slice(0, visibleMobileClientsCount).map((c) => (
                <Paper
                  key={c.id}
                  p="sm"
                  radius="md"
                  withBorder
                  onClick={() => setSelectedClientId(c.id)}
                  style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', cursor: 'pointer' }}
                >
                  <Stack gap={6}>
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                      <Box style={{ minWidth: 0 }}>
                        <Text size="xs" fw={700} lineClamp={1}>
                          {c.name}
                        </Text>
                        <Text size="11px" c="dimmed" className="tabular-nums">
                          {c.phoneDisplay || '—'}
                        </Text>
                      </Box>
                      <Text size="xs" fw={800} className="tabular-nums">
                        {formatMoney(c.totalPurchasesAmount)}
                      </Text>
                    </Group>
                    <Group gap={6} wrap="wrap">
                      <Badge size="xs" variant="light" color={c.purchasesCount > 0 ? 'blue' : 'gray'} className="tabular-nums">
                        Покупок: {c.purchasesCount}
                      </Badge>
                      <Badge size="xs" variant="light" color={c.repairsCount > 0 ? 'indigo' : 'gray'} className="tabular-nums">
                        Ремонтов: {c.repairsCount}
                      </Badge>
                    </Group>
                  </Stack>
                </Paper>
                ))}
                {filteredClients.length > visibleMobileClientsCount && (
                  <Button
                    variant="light"
                    color="gray"
                    size="xs"
                    fullWidth
                    onClick={() => setVisibleMobileClientsCount((prev) => prev + 50)}
                  >
                    Показать ещё ({Math.min(50, filteredClients.length - visibleMobileClientsCount)} из{' '}
                    {filteredClients.length - visibleMobileClientsCount})
                  </Button>
                )}
              </>
            )}
          </Stack>
        ) : (
          <MantineReactTable table={table} />
        )}
      </Stack>

      {/* Правая шторка карточки клиента */}
      <ClientDetailsDrawer
        client={selectedClient}
        opened={Boolean(selectedClient)}
        onClose={() => setSelectedClientId(null)}
        staff={staff}
        onEditClient={(client) => handleOpenEdit(client)}
        onStartSaleForClient={(client) => {
          onStartPosSaleForClient({
            id: client.id,
            name: client.name,
            phone: client.phone,
            discount: client.discount,
          });
        }}
        onStartRepairForClient={(client) => {
          onStartRepairForClient({
            id: client.id,
            name: client.name,
            phone: client.phone,
            discount: client.discount,
          });
        }}
        onOpenRepairOrder={
          onOpenRepairOrder
            ? (repairId) => {
                onOpenRepairOrder(repairId);
              }
            : undefined
        }
      />

      {/* Модалка создания / редактирования клиента */}
      <ClientFormModal
        opened={formOpened}
        onClose={() => {
          setFormOpened(false);
          setEditingClient(null);
        }}
        staff={staff}
        currentStore={currentStore}
        editingClient={editingClient}
        existingClients={allClients}
        onSaved={(saved) => {
          setSelectedClientId(saved.id);
        }}
        onSelectDuplicate={(dup) => {
          setSelectedClientId(dup.id);
        }}
      />
    </Box>
  );
}
