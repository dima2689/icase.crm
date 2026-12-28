import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  CopyButton,
  Group,
  Paper,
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
  AlertCircle,
  Check,
  Copy,
  Droplets,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  MantineReactTable,
  useMantineReactTable,
  type MRT_ColumnDef,
  type MRT_Localization,
} from 'mantine-react-table';
import { useRepairsList } from '../../api/repairs';
import {
  REPAIR_STATUS_META,
  type PendingClientContext,
  type RepairRecord,
  type RepairStatusKey,
  type ShiftRecord,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import { isOwnerOrAdminUser } from '../../auth/permissions';
import { cleanHardwareScan } from '../../core/scanner/cleanHardwareScan';
import { SafeSelect } from '../../core/ui';
import { parseProblemField } from '../../features/repairs/utils/repairIntakeCodec';
import { usePersistedState } from '../../hooks/usePersistedState';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import { useUrlEntityId } from '../../hooks/useUrlEntityId';
import { useVisibleLocations } from '../../hooks/useVisibleLocations';
import type { PendingWarrantyRepairDraft } from '../../hooks/useWarrantyLookup';
import { normalizeSerialComparisonKey } from '../../services/posSerialPromptConfig';
import {
  areSerialOrImeiCodesEquivalent,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { formatDateTime, formatMoney } from '../../utils/format';
import { buildLayoutVariants } from '../../utils/search';
import { CreateRepairModal } from './CreateRepairModal';
import { RepairDetailsDrawer } from './RepairDetailsDrawer';

const MRT_RU_LOCALIZATION: Partial<MRT_Localization> = {
  noRecordsToDisplay: 'Заказы на ремонт по выбранным фильтрам не найдены',
  rowsPerPage: 'Строк на странице',
  of: 'из',
  search: 'Поиск',
  showHideColumns: 'Колонки',
  toggleDensity: 'Плотность строк',
  sortByColumnAsc: 'Сортировать по возрастанию',
  sortByColumnDesc: 'Сортировать по убыванию',
  clearSort: 'Сбросить сортировку',
};

type StatusTabKey = 'all' | RepairStatusKey;

const PRIMARY_STATUS_TABS: Array<{ key: StatusTabKey; label: string }> = [
  { key: 'all', label: 'Все' },
  { key: 'new', label: 'Принят' },
  { key: 'diag', label: 'Диагностика' },
  { key: 'work', label: 'В работе' },
  { key: 'parts', label: 'Ждёт запчасть' },
  { key: 'ready', label: 'Готов' },
  { key: 'done', label: 'Выдан' },
];

interface RepairsPageProps {
  staff: StaffProfile;
  stores: StorePoint[];
  currentStore: StorePoint | null;
  currentShift: ShiftRecord | null;
  onRequestOpenShift: () => void;
  pendingCustomer?: PendingClientContext | null;
  onConsumePendingCustomer?: () => void;
  pendingOpenRepairId?: string | null;
  onConsumePendingOpenRepairId?: () => void;
  pendingWarrantyRepair?: PendingWarrantyRepairDraft | null;
  onConsumePendingWarrantyRepair?: () => void;
  onOpenWarrantyChecker?: () => void;
  pendingOpenCreate?: boolean;
  onConsumePendingOpenCreate?: () => void;
}

export function RepairsPage({
  staff,
  stores: storesProp,
  currentStore,
  currentShift,
  onRequestOpenShift,
  pendingCustomer,
  onConsumePendingCustomer,
  pendingOpenRepairId,
  onConsumePendingOpenRepairId,
  pendingWarrantyRepair,
  onConsumePendingWarrantyRepair,
  onOpenWarrantyChecker,
  pendingOpenCreate,
  onConsumePendingOpenCreate,
}: RepairsPageProps) {
  const { isMobile } = useResponsive();
  const {
    locations: stores,
    defaultLocation,
    archivedIdsSet,
  } = useVisibleLocations(storesProp);
  const canViewAllPoints = isOwnerOrAdminUser(staff) || !staff.pointId;

  const [pointFilter, setPointFilter] = usePersistedState<string>(
    'crm_page_repairs_point',
    () => currentStore?.id || stores[0]?.id || 'all',
  );
  const [statusTab, setStatusTab] = usePersistedState<StatusTabKey>(
    'crm_page_repairs_status_tab',
    'all',
  );
  const [searchQuery, setSearchQuery] = usePersistedState<string>(
    'crm_page_repairs_search',
    '',
  );
  const [debouncedSearch] = useDebouncedValue(searchQuery, 200);
  const [intakeOpened, setIntakeOpened] = useState(false);
  const [intakePrefillCustomer, setIntakePrefillCustomer] =
    useState<PendingClientContext | null>(null);
  const [intakeWarrantyDraft, setIntakeWarrantyDraft] =
    useState<PendingWarrantyRepairDraft | null>(null);
  const [urlRepairId, openRepairInUrl, closeRepairInUrl] = useUrlEntityId('repair');
  const setSelectedRepairId = useCallback(
    (id: string | null) => {
      if (id) {
        openRepairInUrl(id);
      } else {
        closeRepairInUrl();
      }
    },
    [openRepairInUrl, closeRepairInUrl],
  );

  useEffect(() => {
    if (!pendingCustomer) return;
    setIntakeWarrantyDraft(null);
    setIntakePrefillCustomer(pendingCustomer);
    setIntakeOpened(true);
    onConsumePendingCustomer?.();
  }, [pendingCustomer, onConsumePendingCustomer]);

  useEffect(() => {
    if (!pendingWarrantyRepair) return;
    setIntakePrefillCustomer(null);
    setIntakeWarrantyDraft(pendingWarrantyRepair);
    setIntakeOpened(true);
    onConsumePendingWarrantyRepair?.();
  }, [pendingWarrantyRepair, onConsumePendingWarrantyRepair]);

  useEffect(() => {
    if (!pendingOpenRepairId) return;
    setSelectedRepairId(pendingOpenRepairId);
    onConsumePendingOpenRepairId?.();
  }, [pendingOpenRepairId, onConsumePendingOpenRepairId, setSelectedRepairId]);

  useEffect(() => {
    if (!pendingOpenCreate) return;
    setIntakeOpened(true);
    onConsumePendingOpenCreate?.();
  }, [pendingOpenCreate, onConsumePendingOpenCreate]);

  useEffect(() => {
    if (currentStore?.id && pointFilter !== 'all') {
      setPointFilter(currentStore.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStore?.id]);

  const repairsQuery = useRepairsList(pointFilter, stores);
  useEffect(() => {
    if (
      pointFilter !== 'all' &&
      stores.length > 0 &&
      !stores.some((s) => s.id === pointFilter)
    ) {
      setPointFilter(defaultLocation?.id || stores[0]?.id || 'all');
    }
  }, [pointFilter, stores, defaultLocation, setPointFilter]);

  const visibleStoreIds = useMemo(() => new Set(stores.map((s) => s.id)), [stores]);
  const allRepairs = useMemo(() => {
    const list = repairsQuery.data ?? [];
    return list.filter((r) => {
      if (r.pointId && archivedIdsSet.has(r.pointId)) return false;
      if (pointFilter === 'all' && r.pointId && visibleStoreIds.size > 0) {
        return visibleStoreIds.has(r.pointId);
      }
      return true;
    });
  }, [repairsQuery.data, archivedIdsSet, pointFilter, visibleStoreIds]);

  const searchedRepairs = useMemo(() => {
    const rawTrimmed = debouncedSearch.trim();
    const q = rawTrimmed.toLowerCase();
    if (!q) return allRepairs;
    const hwCleaned = !/\s/.test(rawTrimmed)
      ? cleanHardwareScan(rawTrimmed, { field: 'auto', strictLatinField: false })
      : rawTrimmed;
    const qVariants = Array.from(
      new Set([
        ...buildLayoutVariants(rawTrimmed).map((v) => v.toLowerCase()),
        hwCleaned.toLowerCase(),
      ]),
    );
    const qDigits = q.replace(/\D+/g, '');
    const qSerialNorm = normalizeSerialComparisonKey(hwCleaned);
    const isSingleToken = !/\s/.test(rawTrimmed) && rawTrimmed.length >= 4;
    return allRepairs.filter((rep) => {
      const phoneDigits = rep.customerPhone.replace(/\D+/g, '');
      if (qDigits.length >= 4 && phoneDigits.includes(qDigits)) return true;
      if (
        qSerialNorm.length >= 4 &&
        rep.imei &&
        (normalizeSerialComparisonKey(rep.imei).includes(qSerialNorm) ||
          (isSingleToken && areSerialOrImeiCodesEquivalent(hwCleaned, rep.imei)))
      ) {
        return true;
      }
      const haystack = [
        rep.num,
        rep.customerName,
        rep.customerPhone,
        rep.device,
        rep.imei,
        rep.problem,
        rep.masterName,
      ]
        .join(' ')
        .toLowerCase();
      return qVariants.some((variant) => haystack.includes(variant));
    });
  }, [allRepairs, debouncedSearch]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: searchedRepairs.length };
    for (const r of searchedRepairs) {
      counts[r.status] = (counts[r.status] ?? 0) + 1;
    }
    return counts;
  }, [searchedRepairs]);

  const visibleTabs = useMemo(() => {
    const tabs = [...PRIMARY_STATUS_TABS];
    if ((statusCounts.approve ?? 0) > 0 || statusTab === 'approve') {
      tabs.splice(3, 0, { key: 'approve', label: 'Согласование' });
    }
    if ((statusCounts.cancel ?? 0) > 0 || statusTab === 'cancel') {
      tabs.push({ key: 'cancel', label: 'Отменён' });
    }
    return tabs;
  }, [statusCounts.approve, statusCounts.cancel, statusTab]);

  const [visibleMobileRepairsCount, setVisibleMobileRepairsCount] = useState(50);
  const filteredRows = useMemo(() => {
    if (statusTab === 'all') return searchedRepairs;
    return searchedRepairs.filter((r) => r.status === statusTab);
  }, [searchedRepairs, statusTab]);

  const selectedFallbackRepair = useMemo(
    () =>
      urlRepairId
        ? (allRepairs.find(
            (r) => String(r.id) === urlRepairId || String(r.num) === urlRepairId,
          ) ?? null)
        : null,
    [allRepairs, urlRepairId],
  );
  const selectedRepairId = selectedFallbackRepair
    ? selectedFallbackRepair.id
    : repairsQuery.isLoading
      ? urlRepairId
      : null;

  useEffect(() => {
    if (!urlRepairId) return;
    if (repairsQuery.isLoading || repairsQuery.isFetching || !repairsQuery.isSuccess) return;
    if (!selectedFallbackRepair) {
      closeRepairInUrl();
    }
  }, [
    urlRepairId,
    repairsQuery.isLoading,
    repairsQuery.isFetching,
    repairsQuery.isSuccess,
    selectedFallbackRepair,
    closeRepairInUrl,
  ]);

  const activeIntakeStore = useMemo(
    () =>
      (pointFilter !== 'all' ? stores.find((s) => s.id === pointFilter) : null) ??
      currentStore ??
      stores[0] ??
      null,
    [pointFilter, stores, currentStore],
  );

  const columns = useMemo<MRT_ColumnDef<RepairRecord>[]>(
    () => [
      {
        accessorKey: 'num',
        header: '№ заказа и дата',
        size: 155,
        Cell: ({ row }) => (
          <Box>
            <Text size="xs" fw={700} className="tabular-nums">
              №{row.original.num}
            </Text>
            <Text size="11px" c="dimmed" className="tabular-nums">
              {formatDateTime(row.original.createdAt)}
            </Text>
          </Box>
        ),
      },
      {
        accessorKey: 'customerName',
        header: 'Клиент и телефон',
        size: 175,
        Cell: ({ row }) => (
          <Box>
            <Text size="xs" fw={600} lineClamp={1}>
              {row.original.customerName}
            </Text>
            {row.original.customerPhone ? (
              <Text size="11px" c="dimmed" className="tabular-nums">
                {row.original.customerPhone}
              </Text>
            ) : (
              <Text size="11px" c="dimmed">
                Без телефона
              </Text>
            )}
          </Box>
        ),
      },
      {
        accessorKey: 'device',
        header: 'Устройство (IMEI / S/N)',
        size: 215,
        Cell: ({ row }) => (
          <Box>
            <Text size="xs" fw={600} lineClamp={1}>
              {row.original.device}
            </Text>
            {row.original.imei && row.original.imei.toUpperCase() !== 'БЕЗ S/N' ? (
              <Group gap={4} wrap="nowrap" align="center">
                <Text size="11px" c="dimmed" lineClamp={1} className="mono-imei">
                  {row.original.imei}
                </Text>
                <CopyButton value={row.original.imei} timeout={1500}>
                  {({ copied, copy }) => (
                    <Tooltip label={copied ? 'Скопировано' : 'Копировать IMEI / S/N'}>
                      <ActionIcon
                        size="xs"
                        variant="subtle"
                        color={copied ? 'teal' : 'gray'}
                        onClick={(e) => {
                          e.stopPropagation();
                          copy();
                        }}
                        aria-label="Скопировать IMEI"
                      >
                        {copied ? <Check size={11} /> : <Copy size={11} />}
                      </ActionIcon>
                    </Tooltip>
                  )}
                </CopyButton>
              </Group>
            ) : (
              <Text size="11px" c="dimmed">
                Без серийника
              </Text>
            )}
          </Box>
        ),
      },
      {
        accessorKey: 'problem',
        header: 'Неисправность',
        size: 240,
        Cell: ({ row }) => {
          const parsed = parseProblemField(row.original.problem);
          return (
            <Stack gap={2}>
              {parsed.hasWaterDamage && (
                <Group gap={4}>
                  <Badge
                    size="xs"
                    color="orange"
                    variant="light"
                    leftSection={<Droplets size={9} />}
                  >
                    После влаги
                  </Badge>
                </Group>
              )}
              <Text size="xs" lineClamp={2} lh={1.3}>
                {row.original.problem}
              </Text>
            </Stack>
          );
        },
      },
      {
        accessorKey: 'status',
        header: 'Статус',
        size: 135,
        Cell: ({ row }) => {
          const meta = REPAIR_STATUS_META[row.original.status];
          return (
            <Badge size="xs" variant="light" color={meta.color}>
              {meta.label}
            </Badge>
          );
        },
      },
      {
        accessorKey: 'computedTotal',
        header: 'Сумма',
        size: 135,
        Cell: ({ row }) => {
          const r = row.original;
          const isEstimated =
            r.status !== 'done' &&
            (r.services?.length ?? 0) === 0 &&
            (r.parts?.filter((p) => !p.returned).length ?? 0) === 0;

          if (r.computedTotal <= 0 && r.status !== 'done') {
            return (
              <Text size="xs" c="dimmed">
                По диагностике
              </Text>
            );
          }

          return (
            <Box>
              <Text size="xs" fw={700} className="tabular-nums">
                {isEstimated ? `~ ${formatMoney(r.computedTotal)}` : formatMoney(r.computedTotal)}
              </Text>
              {isEstimated && (
                <Text size="10px" c="dimmed">
                  ориентировочно
                </Text>
              )}
            </Box>
          );
        },
      },
      {
        accessorKey: 'masterName',
        header: 'Мастер',
        size: 140,
        Cell: ({ row }) => (
          <Text
            size="xs"
            c={row.original.masterName === 'Не назначен' ? 'dimmed' : undefined}
            lineClamp={1}
          >
            {row.original.masterName}
          </Text>
        ),
      },
    ],
    [],
  );

  const mobileHiddenRepairCols = useMemo(
    () => ({ problem: false, masterName: false }),
    [],
  );
  const mrtState = useResponsiveMrtState(mobileHiddenRepairCols, isMobile);

  const table = useMantineReactTable({
    columns,
    data: filteredRows,
    localization: MRT_RU_LOCALIZATION,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableDensityToggle: true,
    enableFullScreenToggle: false,
    enableHiding: true,
    onDensityChange: mrtState.onDensityChange,
    onColumnVisibilityChange: mrtState.onColumnVisibilityChange,
    initialState: {
      density: isMobile ? 'xs' : 'md',
      pagination: { pageIndex: 0, pageSize: 25 },
    },
    state: {
      density: mrtState.density,
      columnVisibility: mrtState.columnVisibility,
      isLoading: repairsQuery.isLoading,
      showProgressBars: repairsQuery.isFetching,
    },
    mantinePaperProps: {
      shadow: 'none',
      radius: 'md',
      withBorder: true,
      style: { borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', maxWidth: '100%' },
    },
    mantineTableContainerProps: RESPONSIVE_MRT_CONTAINER_PROPS,
    mantineTableProps: {
      highlightOnHover: true,
      withColumnBorders: false,
    },
    mantineTableBodyRowProps: ({ row }) => ({
      className: 'crm-mrt-row',
      onClick: (event) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, a, input')) return;
        setSelectedRepairId(row.original.id);
      },
      style: { cursor: 'pointer' },
    }),
    renderTopToolbarCustomActions: () => (
      <Group gap="xs" align="center">
        <Badge variant="light" color="blue" size="md" className="tabular-nums">
          Заказов: {filteredRows.length}
        </Badge>
        {!isMobile && (
          <Text size="xs" c="dimmed">
            Нажмите на заказ для смены статуса, добавления работ/запчастей и выдачи
          </Text>
        )}
      </Group>
    ),
  });

  const pointSelectOptions = useMemo(() => {
    const opts = stores.map((s) => ({
      value: String(s.id),
      label: s.serviceWh ? `${s.name} (Сервис)` : s.name,
    }));
    if (canViewAllPoints && stores.length > 1) {
      opts.unshift({ value: 'all', label: 'Все точки сети' });
    }
    return opts;
  }, [stores, canViewAllPoints]);

  return (
    <Stack gap="md" className="crm-page-shell">
      {/* 1. Верхняя панель управления сервисным центром */}
      <Paper p="md">
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box>
              <Title order={3}>Ремонты и сервисный центр</Title>
              <Text size="xs" c="dimmed" mt={2}>
                Быстрая Bento-приёмка по IMEI/TAC, чек-лист осмотра, печать квитанции в 1 клик и
                выдача через кассу
              </Text>
            </Box>

            <Group gap="xs" wrap="wrap" style={{ width: isMobile ? '100%' : 'auto' }}>
              <Tooltip label="Обновить список ремонтов">
                <ActionIcon
                  variant="default"
                  size="lg"
                  className="crm-touch-icon"
                  onClick={() => void repairsQuery.refetch()}
                  loading={repairsQuery.isFetching}
                  aria-label="Обновить список заказов"
                >
                  <RefreshCw size={16} />
                </ActionIcon>
              </Tooltip>

              {onOpenWarrantyChecker && (
                <Button
                  variant="light"
                  color="teal"
                  className="crm-touch-btn"
                  style={{ flex: isMobile ? '1 1 auto' : undefined }}
                  leftSection={<ShieldCheck size={16} />}
                  onClick={onOpenWarrantyChecker}
                >
                  Проверка гарантии
                </Button>
              )}

              <Button
                color="blue"
                className="crm-touch-btn"
                style={{ flex: isMobile ? '1 1 100%' : undefined }}
                leftSection={<Plus size={16} />}
                onClick={() => {
                  setIntakeWarrantyDraft(null);
                  setIntakePrefillCustomer(null);
                  setIntakeOpened(true);
                }}
              >
                + Принять в ремонт
              </Button>
            </Group>
          </Group>

          <Group gap="xs" wrap="wrap">
            <TextInput
              size="sm"
              style={{ flex: '1 1 260px' }}
              placeholder="Поиск по № заказа, телефону, имени клиента, модели или IMEI / S/N…"
              leftSection={<Search size={16} color="#2563EB" />}
              rightSection={
                searchQuery ? (
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="gray"
                    onClick={() => setSearchQuery('')}
                    aria-label="Очистить поиск"
                  >
                    <X size={14} />
                  </ActionIcon>
                ) : null
              }
              value={searchQuery}
              onChange={(e) => {
                const val = e.currentTarget.value;
                if (isEsimEidBarcode(val)) {
                  notifications.show({
                    color: 'orange',
                    title: 'Отсканирован EID (eSIM, 32 цифры)',
                    message:
                      'Для поиска ремонта отсканируйте штрихкод IMEI (15 цифр) или S/N устройства',
                  });
                  setSearchQuery('');
                  return;
                }
                setSearchQuery(val);
              }}
            />

            <SafeSelect
              size="sm"
              w={{ base: '100%', xs: 230 }}
              allowDeselect={false}
              disabled={!canViewAllPoints && stores.length <= 1}
              aria-label="Фильтр точки сервиса"
              value={pointFilter}
              onChange={(val) => {
                if (val) setPointFilter(val);
              }}
              data={pointSelectOptions}
            />
          </Group>

          {/* 2. Горизонтально прокручиваемые вкладки статусов со счётчиками */}
          <Box className="crm-scroll-strip">
            <Group gap={6} wrap="nowrap">
              {visibleTabs.map((tab) => {
                const active = statusTab === tab.key;
                const count = statusCounts[tab.key] ?? 0;
                const badgeColor =
                  tab.key === 'all' ? 'blue' : REPAIR_STATUS_META[tab.key].color;

                return (
                  <Button
                    key={tab.key}
                    size="xs"
                    radius="md"
                    variant={active ? 'filled' : 'default'}
                    color={active ? 'blue' : 'gray'}
                    style={{ flexShrink: 0 }}
                    onClick={() => setStatusTab(tab.key)}
                    rightSection={
                      <Badge
                        size="xs"
                        radius="xl"
                        variant={active ? 'white' : 'light'}
                        color={active ? 'blue' : badgeColor}
                        className="tabular-nums"
                      >
                        {count}
                      </Badge>
                    }
                  >
                    {tab.label}
                  </Button>
                );
              })}
            </Group>
          </Box>
        </Stack>
      </Paper>

      {repairsQuery.isError && (
        <Alert
          color="red"
          variant="light"
          icon={<AlertCircle size={18} />}
          title="Не удалось загрузить заказы сервиса"
        >
          {repairsQuery.error instanceof Error
            ? repairsQuery.error.message
            : 'Проверьте соединение с сервером'}
        </Alert>
      )}

      {/* 3. Таблица заказов на ремонт / Мобильные карточки */}
      {isMobile ? (
        <Stack gap="xs">
          {repairsQuery.isLoading ? (
            <>
              <Skeleton height={108} radius="md" />
              <Skeleton height={108} radius="md" />
              <Skeleton height={108} radius="md" />
            </>
          ) : filteredRows.length === 0 ? (
            <Paper
              p="lg"
              radius="md"
              withBorder
              style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
            >
              <Stack align="center" gap="xs">
                <Text size="sm" fw={600} ta="center">
                  {searchQuery || statusTab !== 'all'
                    ? 'Заказы по выбранным фильтрам не найдены'
                    : 'В сервисном центре пока нет активных заказов'}
                </Text>
                <Group gap="xs" justify="center" wrap="wrap">
                  {(searchQuery || statusTab !== 'all') && (
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => {
                        setSearchQuery('');
                        setStatusTab('all');
                      }}
                    >
                      Сбросить фильтры
                    </Button>
                  )}
                  <Button
                    size="xs"
                    color="blue"
                    onClick={() => {
                      setIntakeWarrantyDraft(null);
                      setIntakePrefillCustomer(null);
                      setIntakeOpened(true);
                    }}
                  >
                    + Принять в ремонт
                  </Button>
                </Group>
              </Stack>
            </Paper>
          ) : (
            <>
              {filteredRows.slice(0, visibleMobileRepairsCount).map((r) => {
                const meta = REPAIR_STATUS_META[r.status];
                const parsed = parseProblemField(r.problem);
                return (
                  <Paper
                    key={r.id}
                    p="sm"
                    radius="md"
                    withBorder
                    onClick={() => setSelectedRepairId(r.id)}
                    style={{
                      borderColor: '#E2E8F0',
                      backgroundColor: '#FFFFFF',
                      cursor: 'pointer',
                    }}
                  >
                    <Stack gap={6}>
                      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                        <Box style={{ minWidth: 0 }}>
                          <Text size="xs" fw={700} className="tabular-nums">
                            №{r.num}
                          </Text>
                          <Text size="11px" c="dimmed" className="tabular-nums">
                            {formatDateTime(r.createdAt)}
                          </Text>
                        </Box>
                        <Group gap={4} wrap="nowrap">
                          {parsed.hasWaterDamage && (
                            <Badge size="xs" color="orange" variant="light">
                              После влаги
                            </Badge>
                          )}
                          <Badge size="xs" variant="light" color={meta.color}>
                            {meta.label}
                          </Badge>
                        </Group>
                      </Group>

                      <Box>
                        <Text size="xs" fw={700} lineClamp={1}>
                          {r.device}
                        </Text>
                        {r.imei && r.imei.toUpperCase() !== 'БЕЗ S/N' && (
                          <Text size="11px" c="dimmed" className="mono-imei" lineClamp={1}>
                            {r.imei}
                          </Text>
                        )}
                        <Text size="xs" c="dark.6" lineClamp={2} mt={2}>
                          {r.problem}
                        </Text>
                      </Box>

                      <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                        <Text size="11px" c="dimmed" lineClamp={1}>
                          {r.customerName}
                          {r.customerPhone ? ` · ${r.customerPhone}` : ''}
                        </Text>
                        <Text size="xs" fw={800} className="tabular-nums">
                          {r.computedTotal > 0 ? formatMoney(r.computedTotal) : 'По диагностике'}
                        </Text>
                      </Group>
                    </Stack>
                  </Paper>
                );
              })}
              {filteredRows.length > visibleMobileRepairsCount && (
                <Button
                  variant="light"
                  color="gray"
                  size="xs"
                  fullWidth
                  onClick={() => setVisibleMobileRepairsCount((prev) => prev + 50)}
                >
                  Показать ещё ({Math.min(50, filteredRows.length - visibleMobileRepairsCount)} из{' '}
                  {filteredRows.length - visibleMobileRepairsCount})
                </Button>
              )}
            </>
          )}
        </Stack>
      ) : (
        <MantineReactTable table={table} />
      )}

      {/* Модалка приёмки в ремонт + печать Акта приёма А4 */}
      <CreateRepairModal
        opened={intakeOpened}
        onClose={() => {
          setIntakeOpened(false);
          setIntakePrefillCustomer(null);
          setIntakeWarrantyDraft(null);
        }}
        staff={staff}
        currentStore={activeIntakeStore}
        initialCustomer={intakePrefillCustomer}
        initialWarrantyDraft={intakeWarrantyDraft}
        pastRepairs={allRepairs}
      />

      {/* Правая шторка карточки ремонта */}
      <RepairDetailsDrawer
        repairId={selectedRepairId}
        fallbackRepair={selectedFallbackRepair}
        onClose={() => setSelectedRepairId(null)}
        staff={staff}
        points={stores}
        currentShift={currentShift}
        onRequestOpenShift={onRequestOpenShift}
        pastRepairs={allRepairs}
      />
    </Stack>
  );
}
