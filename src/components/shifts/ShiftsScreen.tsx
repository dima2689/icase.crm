import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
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
  ArrowLeftRight,
  Banknote,
  CreditCard,
  FileSpreadsheet,
  History,
  ListChecks,
  Lock,
  PlayCircle,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  EMPTY_SHIFT_METRICS,
  useCurrentShift,
  useReceiptsList,
  useShiftsHistory,
} from '../../api/shifts';
import type {
  ReceiptPaymentFilter,
  ReceiptPeriodFilter,
  ReceiptRecord,
  ReceiptStatusFilter,
  ShiftRecord,
  StaffProfile,
  StorePoint,
} from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import type { OpenWarrantyReceiptTarget } from '../../features/warranty/WarrantyCheckerModal';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import { exportReceiptsToExcel, exportShiftsToExcel } from '../../utils/excelExport';
import { formatDateTime, formatMoney, toKopeks } from '../../utils/format';
import { ReceiptDrawer } from './ReceiptDrawer';
import {
  CashOperationModal,
  CloseShiftModal,
  OpenShiftModal,
  ShiftOperationsModal,
} from './ShiftModals';

const MRT_RU_LOCALIZATION: Partial<MRT_Localization> = {
  noRecordsToDisplay: 'Записи по выбранным фильтрам не найдены',
  rowsPerPage: 'Строк на странице',
  of: 'из',
  search: 'Поиск',
  showHideColumns: 'Колонки',
  toggleDensity: 'Плотность строк',
  sortByColumnAsc: 'Сортировать по возрастанию',
  sortByColumnDesc: 'Сортировать по убыванию',
  clearSort: 'Сбросить сортировку',
};

const PAYMENT_BADGE_META: Record<
  ReceiptRecord['paymentSummaryMode'],
  { label: string; color: string }
> = {
  cash: { label: 'Наличные', color: 'teal' },
  card: { label: 'Карта', color: 'blue' },
  sbp: { label: 'СБП', color: 'indigo' },
  split: { label: 'Сплит', color: 'grape' },
};

const STATUS_BADGE_META: Record<ReceiptRecord['status'], { label: string; color: string }> = {
  done: { label: 'Оплачен', color: 'teal' },
  partial: { label: 'Частичный возврат', color: 'orange' },
  returned: { label: 'Возврат', color: 'red' },
};

const PERIOD_LABELS: Record<ReceiptPeriodFilter, string> = {
  today: 'Сегодня',
  shift: 'Текущая смена',
  '7d': '7 дней',
  all: 'Все чеки',
};

interface ShiftsScreenProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
  pendingOpenReceipt?: OpenWarrantyReceiptTarget | null;
  onConsumePendingOpenReceipt?: () => void;
}

export function ShiftsScreen({
  staff,
  currentStore,
  pendingOpenReceipt,
  onConsumePendingOpenReceipt,
}: ShiftsScreenProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const [activeTab, setActiveTab] = useState<string | null>('receipts');
  const [openShiftModal, setOpenShiftModal] = useState(false);
  const [cashOpModal, setCashOpModal] = useState(false);
  const [closeShiftModal, setCloseShiftModal] = useState(false);
  const [inspectOpsShift, setInspectOpsShift] = useState<ShiftRecord | null>(null);
  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);
  const [pendingReceiptLookup, setPendingReceiptLookup] =
    useState<OpenWarrantyReceiptTarget | null>(null);
  const [exportingReceiptsExcel, setExportingReceiptsExcel] = useState(false);
  const [exportingShiftsExcel, setExportingShiftsExcel] = useState(false);

  // Фильтры вкладки «История чеков»
  const [receiptSearch, setReceiptSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(receiptSearch, 200);
  const [periodFilter, setPeriodFilter] = useState<ReceiptPeriodFilter>('today');
  const [paymentFilter, setPaymentFilter] = useState<ReceiptPaymentFilter>('all');
  const [statusFilter, setStatusFilter] = useState<ReceiptStatusFilter>('all');

  useEffect(() => {
    if (!pendingOpenReceipt) return;
    setActiveTab('receipts');
    setPeriodFilter('all');
    setPaymentFilter('all');
    setStatusFilter('all');
    setReceiptSearch(pendingOpenReceipt.saleNum || '');
    setPendingReceiptLookup(pendingOpenReceipt);
    onConsumePendingOpenReceipt?.();
  }, [pendingOpenReceipt, onConsumePendingOpenReceipt]);

  const currentShiftQuery = useCurrentShift(currentStore?.id ?? null, staff);
  const currentShift = currentShiftQuery.data ?? null;
  const metrics = currentShift?.metrics ?? EMPTY_SHIFT_METRICS;

  const receiptsQuery = useReceiptsList({
    pointId: currentStore?.id ?? null,
    cashWhId: currentStore?.cashWh ?? null,
    shiftId: currentShift?.id ?? null,
    period: periodFilter,
    pointName: currentStore?.name,
    staff,
  });

  const shiftsHistoryQuery = useShiftsHistory(
    currentStore?.id ?? null,
    staff,
    currentStore?.name,
    perms.canManageShifts,
  );

  useEffect(() => {
    if (!perms.canManageShifts && activeTab === 'shifts') {
      setActiveTab('receipts');
    }
  }, [perms.canManageShifts, activeTab]);

  const allReceipts = receiptsQuery.data ?? [];

  useEffect(() => {
    if (!pendingReceiptLookup) return;
    const found = allReceipts.find(
      (r) =>
        r.id === pendingReceiptLookup.saleId ||
        (Boolean(pendingReceiptLookup.saleNum) && r.num === pendingReceiptLookup.saleNum),
    );
    if (found) {
      setSelectedReceiptId(found.id);
      setPendingReceiptLookup(null);
    }
  }, [pendingReceiptLookup, allReceipts]);

  const selectedReceipt = useMemo(
    () => allReceipts.find((r) => r.id === selectedReceiptId) ?? null,
    [allReceipts, selectedReceiptId],
  );

  const filteredReceipts = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return allReceipts.filter((rec) => {
      if (paymentFilter !== 'all' && rec.paymentSummaryMode !== paymentFilter) {
        return false;
      }
      if (statusFilter === 'paid' && rec.status !== 'done') {
        return false;
      }
      if (statusFilter === 'refunded' && rec.status === 'done') {
        return false;
      }
      if (q) {
        const haystack = [
          rec.num,
          rec.customerName,
          rec.customerPhone,
          rec.customerPhone.replace(/\D+/g, ''),
          rec.allImeisText,
          rec.itemsSummary,
          rec.cashierName,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [allReceipts, debouncedSearch, paymentFilter, statusFilter]);

  const handleRefreshAll = () => {
    void currentShiftQuery.refetch();
    void receiptsQuery.refetch();
    void shiftsHistoryQuery.refetch();
  };

  const handleExportReceiptsExcel = async () => {
    if (filteredReceipts.length === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Нет чеков для экспорта',
        message: 'По выбранным фильтрам список чеков пуст',
      });
      return;
    }
    setExportingReceiptsExcel(true);
    try {
      await exportReceiptsToExcel(filteredReceipts, {
        storeLabel: currentStore?.name,
        periodLabel: PERIOD_LABELS[periodFilter],
      });
      notifications.show({
        color: 'teal',
        title: 'Excel (.xlsx) выгружен',
        message: `Экспортировано чеков: ${filteredReceipts.length}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка экспорта чеков',
        message: err instanceof Error ? err.message : 'Не удалось сформировать .xlsx файл',
      });
    } finally {
      setExportingReceiptsExcel(false);
    }
  };

  const handleExportShiftsExcel = async () => {
    const list = shiftsHistoryQuery.data ?? [];
    if (list.length === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Нет смен для экспорта',
        message: 'История смен пуста',
      });
      return;
    }
    setExportingShiftsExcel(true);
    try {
      await exportShiftsToExcel(list, {
        storeLabel: currentStore?.name,
      });
      notifications.show({
        color: 'teal',
        title: 'Excel (.xlsx) выгружен',
        message: `Экспортировано смен: ${list.length}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка экспорта смен',
        message: err instanceof Error ? err.message : 'Не удалось сформировать .xlsx файл',
      });
    } finally {
      setExportingShiftsExcel(false);
    }
  };

  /* ── Таблица 1: История чеков ───────────────────────────────────────────── */
  const receiptColumns = useMemo<MRT_ColumnDef<ReceiptRecord>[]>(
    () => [
      {
        accessorKey: 'num',
        header: '№ чека и дата',
        size: 160,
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
        accessorKey: 'itemsSummary',
        header: 'Состав',
        size: 240,
        Cell: ({ row }) => (
          <Box>
            <Text size="xs" fw={500} lineClamp={1}>
              {row.original.itemsSummary}
            </Text>
            {row.original.allImeisText && (
              <Text size="10px" c="dimmed" lineClamp={1} className="mono-imei">
                {row.original.allImeisText}
              </Text>
            )}
          </Box>
        ),
      },
      {
        accessorKey: 'customerName',
        header: 'Клиент',
        size: 165,
        Cell: ({ row }) =>
          row.original.customerName || row.original.customerPhone ? (
            <Box>
              <Text size="xs" fw={500} lineClamp={1}>
                {row.original.customerName || 'Покупатель'}
              </Text>
              {row.original.customerPhone && (
                <Text size="11px" c="dimmed" className="tabular-nums">
                  {row.original.customerPhone}
                </Text>
              )}
            </Box>
          ) : (
            <Text size="xs" c="dimmed">
              Розничный клиент
            </Text>
          ),
      },
      {
        accessorKey: 'paymentSummaryMode',
        header: 'Оплата',
        size: 115,
        Cell: ({ row }) => {
          const meta = PAYMENT_BADGE_META[row.original.paymentSummaryMode];
          return (
            <Badge size="xs" variant="light" color={meta.color}>
              {meta.label}
            </Badge>
          );
        },
      },
      {
        accessorKey: 'total',
        header: 'Сумма',
        size: 130,
        Cell: ({ row }) => (
          <Box>
            <Text size="xs" fw={700} className="tabular-nums">
              {formatMoney(row.original.total)}
            </Text>
            {row.original.returnedAmountTotal > 0 && (
              <Text size="10px" c="red" className="tabular-nums">
                возврат −{formatMoney(row.original.returnedAmountTotal)}
              </Text>
            )}
          </Box>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Статус',
        size: 135,
        Cell: ({ row }) => {
          const meta = STATUS_BADGE_META[row.original.status];
          return (
            <Badge size="xs" variant="light" color={meta.color}>
              {meta.label}
            </Badge>
          );
        },
      },
      {
        accessorKey: 'cashierName',
        header: 'Кассир',
        size: 140,
        Cell: ({ row }) => (
          <Text size="xs" lineClamp={1}>
            {row.original.cashierName}
          </Text>
        ),
      },
    ],
    [],
  );

  const mobileHiddenReceiptCols = useMemo(
    () => ({ itemsSummary: false, cashierName: false }),
    [],
  );
  const receiptsMrtState = useResponsiveMrtState(mobileHiddenReceiptCols, isMobile);

  const receiptsTable = useMantineReactTable({
    columns: receiptColumns,
    data: filteredReceipts,
    localization: MRT_RU_LOCALIZATION,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableDensityToggle: true,
    enableFullScreenToggle: false,
    enableHiding: true,
    onDensityChange: receiptsMrtState.onDensityChange,
    onColumnVisibilityChange: receiptsMrtState.onColumnVisibilityChange,
    initialState: {
      density: isMobile ? 'xs' : 'md',
      pagination: { pageIndex: 0, pageSize: 20 },
    },
    state: {
      density: receiptsMrtState.density,
      columnVisibility: receiptsMrtState.columnVisibility,
      isLoading: receiptsQuery.isLoading,
      showProgressBars: receiptsQuery.isFetching,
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
      onClick: () => setSelectedReceiptId(row.original.id),
      style: { cursor: 'pointer' },
    }),
    renderTopToolbarCustomActions: () => (
      <Group gap="xs" align="center" wrap="wrap">
        <Badge variant="light" color="blue" size="md" className="tabular-nums">
          Чеков: {filteredReceipts.length}
        </Badge>
        {!isMobile && (
          <Text size="xs" c="dimmed">
            Нажмите на строку чека для деталей, печати или возврата
          </Text>
        )}
      </Group>
    ),
  });

  /* ── Таблица 2: История смен и операций ─────────────────────────────────── */
  const shiftsColumns = useMemo<MRT_ColumnDef<ShiftRecord>[]>(
    () => [
      {
        accessorKey: 'num',
        header: 'Смена и период',
        size: 195,
        Cell: ({ row }) => {
          const sh = row.original;
          return (
            <Box>
              <Group gap={6} align="center">
                <Text size="xs" fw={700} className="tabular-nums">
                  {sh.num ? `№${sh.num}` : 'Смена'}
                </Text>
                <Badge
                  size="xs"
                  variant="light"
                  color={sh.status === 'open' ? 'teal' : 'gray'}
                >
                  {sh.status === 'open' ? 'Открыта' : 'Закрыта'}
                </Badge>
              </Group>
              <Text size="11px" c="dimmed" className="tabular-nums">
                Откр.: {formatDateTime(sh.openedAt)}
              </Text>
              {sh.closedAt && (
                <Text size="11px" c="dimmed" className="tabular-nums">
                  Закр.: {formatDateTime(sh.closedAt)}
                </Text>
              )}
            </Box>
          );
        },
      },
      {
        accessorKey: 'openedByName',
        header: 'Кассир / Точка',
        size: 165,
        Cell: ({ row }) => (
          <Box>
            <Text size="xs" fw={500} lineClamp={1}>
              {row.original.openedByName || 'Сотрудник'}
            </Text>
            <Text size="11px" c="dimmed" lineClamp={1}>
              {row.original.pointName || currentStore?.name || 'Точка'}
            </Text>
          </Box>
        ),
      },
      {
        id: 'revenue',
        header: 'Выручка смены',
        size: 145,
        Cell: ({ row }) => {
          const m = row.original.metrics ?? EMPTY_SHIFT_METRICS;
          return (
            <Box>
              <Text size="xs" fw={700} className="tabular-nums">
                {formatMoney(m.revenueTotal)}
              </Text>
              <Text size="11px" c="dimmed" className="tabular-nums">
                Чеков: {m.receiptsCount}
              </Text>
            </Box>
          );
        },
      },
      {
        id: 'cashVsNonCash',
        header: 'Нал / Безнал',
        size: 175,
        Cell: ({ row }) => {
          const m = row.original.metrics ?? EMPTY_SHIFT_METRICS;
          return (
            <Box>
              <Text size="xs" className="tabular-nums">
                Нал: <b>{formatMoney(m.cashSales)}</b>
              </Text>
              <Text size="11px" c="dimmed" className="tabular-nums">
                Безнал: {formatMoney(m.cardSales + m.sbpSales)}
              </Text>
            </Box>
          );
        },
      },
      {
        id: 'diff',
        header: 'Расхождение Z-отчёта',
        size: 160,
        Cell: ({ row }) => {
          const sh = row.original;
          if (sh.status === 'open') {
            return (
              <Badge size="xs" variant="light" color="teal">
                В работе
              </Badge>
            );
          }
          const diffVal = sh.diff ?? 0;
          const diffK = toKopeks(diffVal);
          const color = diffK === 0 ? 'teal' : diffK < 0 ? 'red' : 'yellow';
          const prefix = diffK > 0 ? '+' : '';
          return (
            <Box>
              <Badge size="xs" variant="light" color={color} className="tabular-nums">
                {diffK === 0 ? '0 ₽ (ровно)' : `${prefix}${formatMoney(diffVal)}`}
              </Badge>
              {sh.closeNote && (
                <Text size="10px" c="dimmed" lineClamp={1} mt={2}>
                  {sh.closeNote}
                </Text>
              )}
            </Box>
          );
        },
      },
      {
        id: 'ops',
        header: 'Внесения / Выемки',
        size: 155,
        Cell: ({ row }) => {
          const opsCount = row.original.manualOps?.length ?? 0;
          return (
            <Button
              size="compact-xs"
              variant="light"
              color={opsCount > 0 ? 'blue' : 'gray'}
              leftSection={<ListChecks size={13} />}
              onClick={() => setInspectOpsShift(row.original)}
            >
              Операции ({opsCount})
            </Button>
          );
        },
      },
    ],
    [currentStore?.name],
  );

  const mobileHiddenShiftCols = useMemo(
    () => ({ openedByName: false, cashVsNonCash: false }),
    [],
  );
  const shiftsMrtState = useResponsiveMrtState(mobileHiddenShiftCols, isMobile);

  const shiftsTable = useMantineReactTable({
    columns: shiftsColumns,
    data: shiftsHistoryQuery.data ?? [],
    localization: MRT_RU_LOCALIZATION,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableDensityToggle: true,
    enableFullScreenToggle: false,
    enableHiding: true,
    onDensityChange: shiftsMrtState.onDensityChange,
    onColumnVisibilityChange: shiftsMrtState.onColumnVisibilityChange,
    initialState: {
      density: isMobile ? 'xs' : 'md',
      pagination: { pageIndex: 0, pageSize: 15 },
    },
    state: {
      density: shiftsMrtState.density,
      columnVisibility: shiftsMrtState.columnVisibility,
      isLoading: shiftsHistoryQuery.isLoading,
      showProgressBars: shiftsHistoryQuery.isFetching,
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
    mantineTableBodyRowProps: () => ({
      className: 'crm-mrt-row',
    }),
    renderTopToolbarCustomActions: () => (
      <Group gap="xs" align="center" wrap="wrap">
        <Badge variant="light" color="blue" size="md" className="tabular-nums">
          Всего смен: {(shiftsHistoryQuery.data ?? []).length}
        </Badge>
        <Button
          size="xs"
          variant="light"
          color="green"
          leftSection={<FileSpreadsheet size={14} />}
          loading={exportingShiftsExcel}
          onClick={() => void handleExportShiftsExcel()}
        >
          Экспорт Excel (.xlsx)
        </Button>
      </Group>
    ),
  });

  const nonCashTotal = metrics.cardSales + metrics.sbpSales;

  return (
    <Stack gap="md" className="crm-page-shell">
      {/* 1. Шапка управления текущей сменой */}
      <Paper p="md">
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box>
            <Group gap="xs" align="center" wrap="wrap">
              <Title order={3}>Смены и касса</Title>
              {currentShift ? (
                <Badge color="teal" variant="light" size="lg" radius="md" className="tabular-nums">
                  Смена открыта{currentShift.num ? ` · №${currentShift.num}` : ''}
                </Badge>
              ) : (
                <Badge color="red" variant="light" size="lg" radius="md">
                  Смена закрыта
                </Badge>
              )}
            </Group>

            <Text size="xs" c="dimmed" mt={4}>
              {currentShift
                ? `Точка «${currentStore?.name ?? '—'}» · Открыта ${formatDateTime(currentShift.openedAt)} · Кассир: ${currentShift.openedByName || staff.fullName}`
                : `Точка «${currentStore?.name ?? '—'}» · Откройте кассовую смену для приёма наличных и учёта продаж`}
            </Text>
          </Box>

          <Group gap="xs" wrap="wrap" style={{ width: isMobile ? '100%' : 'auto' }}>
            <Tooltip label="Обновить сводку смены и чеков">
              <ActionIcon
                variant="default"
                size="lg"
                className="crm-touch-icon"
                onClick={handleRefreshAll}
                loading={
                  currentShiftQuery.isFetching ||
                  receiptsQuery.isFetching ||
                  shiftsHistoryQuery.isFetching
                }
                aria-label="Обновить данные смены"
              >
                <RefreshCw size={16} />
              </ActionIcon>
            </Tooltip>

            {!currentShift ? (
              <Button
                color="teal"
                className="crm-touch-btn"
                style={{ flex: isMobile ? 1 : undefined }}
                leftSection={<PlayCircle size={16} />}
                disabled={!currentStore}
                onClick={() => setOpenShiftModal(true)}
              >
                Открыть смену
              </Button>
            ) : (
              <>
                <Button
                  variant="light"
                  color="blue"
                  className="crm-touch-btn"
                  style={{ flex: isMobile ? '1 1 auto' : undefined }}
                  leftSection={<ArrowLeftRight size={16} />}
                  onClick={() => setCashOpModal(true)}
                >
                  Внесение / Выемка
                </Button>
                <Button
                  variant="outline"
                  color="red"
                  className="crm-touch-btn"
                  style={{ flex: isMobile ? '1 1 100%' : undefined }}
                  leftSection={<Lock size={16} />}
                  onClick={() => setCloseShiftModal(true)}
                >
                  Закрыть смену (Z-отчёт)
                </Button>
              </>
            )}
          </Group>
        </Group>
      </Paper>

      {(currentShiftQuery.isError || receiptsQuery.isError) && (
        <Alert color="red" variant="light" icon={<AlertCircle size={18} />} title="Ошибка загрузки данных">
          {(currentShiftQuery.error instanceof Error && currentShiftQuery.error.message) ||
            (receiptsQuery.error instanceof Error && receiptsQuery.error.message) ||
            'Не удалось получить данные смены с сервера'}
        </Alert>
      )}

      {/* 2. KPI-карточки текущей смены */}
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
        {/* Карточка 1: Общая выручка */}
        <Paper p="md">
          <Group justify="space-between" align="flex-start" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Общая выручка
            </Text>
            <ThemeIcon size={30} radius="md" variant="light" color="blue">
              <TrendingUp size={16} />
            </ThemeIcon>
          </Group>
          <Text size="xl" fw={800} c="blue.7" className="tabular-nums">
            {formatMoney(metrics.revenueTotal)}
          </Text>
          <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
            Чеков за смену: <b>{metrics.receiptsCount}</b> · Средний чек:{' '}
            <b>{formatMoney(metrics.averageCheck)}</b>
          </Text>
        </Paper>

        {/* Карточка 2: Наличные */}
        <Paper p="md">
          <Group justify="space-between" align="flex-start" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Наличные в ящике
            </Text>
            <ThemeIcon size={30} radius="md" variant="light" color="teal">
              <Banknote size={16} />
            </ThemeIcon>
          </Group>
          <Text size="xl" fw={800} c="teal.7" className="tabular-nums">
            {formatMoney(metrics.expectedCashInDrawer)}
          </Text>
          <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
            Продажи нал: <b>{formatMoney(metrics.cashSales)}</b> · Старт:{' '}
            {formatMoney(currentShift?.openCash ?? 0)}
            {(metrics.cashInTotal > 0 || metrics.cashOutTotal > 0) &&
              ` (+${formatMoney(metrics.cashInTotal)} / −${formatMoney(metrics.cashOutTotal)})`}
          </Text>
        </Paper>

        {/* Карточка 3: Безнал (Карта + СБП) */}
        <Paper p="md">
          <Group justify="space-between" align="flex-start" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Безнал (Карта + СБП)
            </Text>
            <ThemeIcon size={30} radius="md" variant="light" color="indigo">
              <CreditCard size={16} />
            </ThemeIcon>
          </Group>
          <Text size="xl" fw={800} className="tabular-nums">
            {formatMoney(nonCashTotal)}
          </Text>
          <Stack gap={1} mt={4}>
            <Text size="xs" c="dimmed" className="tabular-nums">
              Банковская карта: <b>{formatMoney(metrics.cardSales)}</b>
            </Text>
            <Text size="xs" c="dimmed" className="tabular-nums">
              СБП / Перевод: <b>{formatMoney(metrics.sbpSales)}</b>
            </Text>
          </Stack>
        </Paper>

        {/* Карточка 4: Возвраты и Trade-In */}
        <Paper p="md">
          <Group justify="space-between" align="flex-start" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Возвраты и Trade-In
            </Text>
            <ThemeIcon size={30} radius="md" variant="light" color="orange">
              <RotateCcw size={16} />
            </ThemeIcon>
          </Group>
          <Text
            size="xl"
            fw={800}
            c={metrics.refundsTotal > 0 ? 'red.7' : 'dark'}
            className="tabular-nums"
          >
            {metrics.refundsTotal > 0
              ? `−${formatMoney(metrics.refundsTotal)}`
              : formatMoney(0)}
          </Text>
          <Stack gap={1} mt={4}>
            <Text size="xs" c="dimmed" className="tabular-nums">
              Возвраты за смену: <b>{formatMoney(metrics.refundsTotal)}</b>
            </Text>
            <Text size="xs" c="dimmed" className="tabular-nums">
              Зачёты Trade-In: <b>{formatMoney(metrics.tradeInTotal)}</b>
            </Text>
          </Stack>
        </Paper>
      </SimpleGrid>

      {/* 3. Вкладки: История чеков и История смен */}
      <Tabs value={activeTab} onChange={setActiveTab} variant="default" radius="md">
        <Box className="crm-scroll-strip" mb="sm">
          <Tabs.List style={{ flexWrap: 'nowrap' }}>
            <Tabs.Tab value="receipts" leftSection={<Receipt size={15} />}>
              История чеков
            </Tabs.Tab>
            <RequirePermission permission="canManageShifts">
              <Tabs.Tab value="shifts" leftSection={<History size={15} />}>
                История смен и операций
              </Tabs.Tab>
            </RequirePermission>
          </Tabs.List>
        </Box>

        <Tabs.Panel value="receipts">
          <Stack gap="sm">
            {/* Панель фильтров чеков */}
            <Paper p="sm">
              <Group gap="xs" wrap="wrap" align="flex-end">
                <TextInput
                  size="xs"
                  style={{ flex: '1 1 230px' }}
                  placeholder="Поиск по № чека, клиенту, телефону или IMEI…"
                  leftSection={<Search size={15} />}
                  rightSection={
                    receiptSearch ? (
                      <ActionIcon
                        size="xs"
                        variant="subtle"
                        color="gray"
                        onClick={() => setReceiptSearch('')}
                        aria-label="Очистить поиск чеков"
                      >
                        <X size={13} />
                      </ActionIcon>
                    ) : null
                  }
                  value={receiptSearch}
                  onChange={(e) => setReceiptSearch(e.currentTarget.value)}
                />

                <Box className="crm-scroll-strip">
                  <SegmentedControl
                    size="xs"
                    color="blue"
                    value={periodFilter}
                    onChange={(v) => setPeriodFilter(v as ReceiptPeriodFilter)}
                    data={[
                      { label: 'Сегодня', value: 'today' },
                      { label: 'Текущая смена', value: 'shift' },
                      { label: '7 дней', value: '7d' },
                      { label: 'Все', value: 'all' },
                    ]}
                  />
                </Box>

                <Select
                  size="xs"
                  w={{ base: '100%', xs: 155 }}
                  allowDeselect={false}
                  aria-label="Фильтр способа оплаты"
                  value={paymentFilter}
                  onChange={(v) => setPaymentFilter((v as ReceiptPaymentFilter) || 'all')}
                  data={[
                    { label: 'Оплата: Все', value: 'all' },
                    { label: 'Наличные', value: 'cash' },
                    { label: 'Карта', value: 'card' },
                    { label: 'СБП', value: 'sbp' },
                    { label: 'Сплит', value: 'split' },
                  ]}
                />

                <Box className="crm-scroll-strip">
                  <SegmentedControl
                    size="xs"
                    value={statusFilter}
                    onChange={(v) => setStatusFilter(v as ReceiptStatusFilter)}
                    data={[
                      { label: 'Все', value: 'all' },
                      { label: 'Оплачен', value: 'paid' },
                      { label: 'Возврат', value: 'refunded' },
                    ]}
                  />
                </Box>

                <Button
                  size="xs"
                  variant="light"
                  color="green"
                  style={{ width: isMobile ? '100%' : undefined }}
                  leftSection={<FileSpreadsheet size={15} />}
                  loading={exportingReceiptsExcel}
                  onClick={() => void handleExportReceiptsExcel()}
                >
                  Экспорт Excel (.xlsx)
                </Button>
              </Group>
            </Paper>

            <MantineReactTable table={receiptsTable} />
          </Stack>
        </Tabs.Panel>

        <RequirePermission permission="canManageShifts">
          <Tabs.Panel value="shifts">
            <MantineReactTable table={shiftsTable} />
          </Tabs.Panel>
        </RequirePermission>
      </Tabs>

      {/* Модалки и правая шторка чека */}
      <OpenShiftModal
        opened={openShiftModal}
        onClose={() => setOpenShiftModal(false)}
        store={currentStore}
        staff={staff}
      />

      <CashOperationModal
        opened={cashOpModal}
        onClose={() => setCashOpModal(false)}
        store={currentStore}
        shift={currentShift}
        staff={staff}
      />

      <CloseShiftModal
        opened={closeShiftModal}
        onClose={() => setCloseShiftModal(false)}
        store={currentStore}
        shift={currentShift}
        staff={staff}
      />

      <ShiftOperationsModal
        shift={inspectOpsShift}
        onClose={() => setInspectOpsShift(null)}
      />

      <ReceiptDrawer
        receipt={selectedReceipt}
        onClose={() => setSelectedReceiptId(null)}
        staff={staff}
        currentShift={currentShift}
      />
    </Stack>
  );
}
