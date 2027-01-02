import { useCallback, useEffect, useMemo, useState } from 'react';
import { SafeSelect } from '../../core/ui';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import {
  MantineReactTable,
  useMantineReactTable,
  type MRT_ColumnDef,
  type MRT_Localization,
} from 'mantine-react-table';
import {
  AlertCircle,
  ArrowDownLeft,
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
  Trash2,
  TrendingUp,
  Wallet,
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
import { useModuleConfig } from '../../core/config';
import { SectionSettingsButton } from '../../core/ui';
import {
  areSerialOrImeiCodesEquivalent,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { buildLayoutVariants } from '../../utils/search';
import { normalizeSerialComparisonKey } from '../../services/posSerialPromptConfig';
import { CashOutModal } from '../../features/shifts/CashOutModal';
import {
  cancelCashOutOperation,
  useShiftCashOutSummary,
  type CashOutOperationRecord,
  type CashOutOperationType,
} from '../../services/cashOutService';
import type { OpenWarrantyReceiptTarget } from '../../features/warranty/WarrantyCheckerModal';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useUrlEntityId } from '../../hooks/useUrlEntityId';
import { exportReceiptsToExcel, exportShiftsToExcel } from '../../utils/excelExport';
import { formatDateTime, formatMoney, fromKopeks, toKopeks } from '../../utils/format';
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
  const queryClient = useQueryClient();
  const perms = usePermissions(staff);
  const { sectionConfig: shiftsCfg } = useModuleConfig('shifts');
  const [activeTab, setActiveTab] = usePersistedState<string | null>('crm_page_shifts_tab', 'receipts');
  const [openShiftModal, setOpenShiftModal] = useState(false);
  const [cashOpModal, setCashOpModal] = useState(false);
  const [cashOutModalOpen, setCashOutModalOpen] = useState(false);
  const [cashOutInitialType, setCashOutInitialType] =
    useState<CashOutOperationType>('encashment');
  const [cancellingOpId, setCancellingOpId] = useState<string | null>(null);
  const [closeShiftModal, setCloseShiftModal] = useState(false);
  const [urlShiftEntityId, openShiftEntityInUrl, closeShiftEntityInUrl] = useUrlEntityId('shift');
  const [cachedInspectShift, setCachedInspectShift] = useState<ShiftRecord | null>(null);
  const setSelectedReceiptId = useCallback(
    (id: string | null) => {
      if (id) {
        openShiftEntityInUrl(id);
      } else {
        closeShiftEntityInUrl();
      }
    },
    [openShiftEntityInUrl, closeShiftEntityInUrl],
  );
  const setInspectOpsShift = useCallback(
    (targetShift: ShiftRecord | null) => {
      if (targetShift) {
        setCachedInspectShift(targetShift);
        openShiftEntityInUrl(`shift:${targetShift.id}`);
      } else {
        setCachedInspectShift(null);
        closeShiftEntityInUrl();
      }
    },
    [openShiftEntityInUrl, closeShiftEntityInUrl],
  );
  const [pendingReceiptLookup, setPendingReceiptLookup] =
    useState<OpenWarrantyReceiptTarget | null>(null);
  const [exportingReceiptsExcel, setExportingReceiptsExcel] = useState(false);
  const [exportingShiftsExcel, setExportingShiftsExcel] = useState(false);

  // Фильтры вкладки «История чеков»
  const [receiptSearch, setReceiptSearch] = usePersistedState<string>('crm_page_shifts_search', '');
  const [debouncedSearch] = useDebouncedValue(receiptSearch, 200);
  const [periodFilter, setPeriodFilter] = usePersistedState<ReceiptPeriodFilter>('crm_page_shifts_period', 'today');
  const [paymentFilter, setPaymentFilter] = usePersistedState<ReceiptPaymentFilter>('crm_page_shifts_payment', 'all');
  const [statusFilter, setStatusFilter] = usePersistedState<ReceiptStatusFilter>('crm_page_shifts_status', 'all');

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
  const { summary: drawerSummary } = useShiftCashOutSummary(currentShift, currentStore?.id);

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

  const allShiftsHistory = shiftsHistoryQuery.data ?? [];
  const selectedReceipt = useMemo(() => {
    if (!urlShiftEntityId || urlShiftEntityId.startsWith('shift:')) return null;
    return (
      allReceipts.find(
        (r) => String(r.id) === urlShiftEntityId || String(r.num) === urlShiftEntityId,
      ) ?? null
    );
  }, [allReceipts, urlShiftEntityId]);

  const inspectOpsShift = useMemo(() => {
    if (!perms.canManageShifts || !urlShiftEntityId || selectedReceipt) return null;
    const rawId = urlShiftEntityId.startsWith('shift:')
      ? urlShiftEntityId.slice('shift:'.length)
      : urlShiftEntityId;
    return (
      allShiftsHistory.find((s) => String(s.id) === rawId) ??
      (currentShift && String(currentShift.id) === rawId ? currentShift : null) ??
      (!shiftsHistoryQuery.isSuccess &&
      cachedInspectShift &&
      String(cachedInspectShift.id) === rawId
        ? cachedInspectShift
        : null)
    );
  }, [
    perms.canManageShifts,
    urlShiftEntityId,
    selectedReceipt,
    allShiftsHistory,
    currentShift,
    shiftsHistoryQuery.isSuccess,
    cachedInspectShift,
  ]);

  useEffect(() => {
    if (!urlShiftEntityId) return;
    if (
      receiptsQuery.isLoading ||
      receiptsQuery.isFetching ||
      !receiptsQuery.isSuccess ||
      shiftsHistoryQuery.isLoading ||
      shiftsHistoryQuery.isFetching ||
      !shiftsHistoryQuery.isSuccess ||
      currentShiftQuery.isLoading
    ) {
      return;
    }
    if (!selectedReceipt && !inspectOpsShift) {
      setCachedInspectShift(null);
      closeShiftEntityInUrl();
    }
  }, [
    urlShiftEntityId,
    receiptsQuery.isLoading,
    receiptsQuery.isFetching,
    receiptsQuery.isSuccess,
    shiftsHistoryQuery.isLoading,
    shiftsHistoryQuery.isFetching,
    shiftsHistoryQuery.isSuccess,
    currentShiftQuery.isLoading,
    selectedReceipt,
    inspectOpsShift,
    closeShiftEntityInUrl,
  ]);

  const [visibleMobileReceiptsCount, setVisibleMobileReceiptsCount] = useState(50);
  const [visibleMobileShiftsCount, setVisibleMobileShiftsCount] = useState(30);
  const filteredReceipts = useMemo(() => {
    const rawTrimmed = debouncedSearch.trim();
    const q = rawTrimmed.toLowerCase();
    const qVariants = rawTrimmed
      ? buildLayoutVariants(rawTrimmed).map((v) => v.toLowerCase())
      : [];
    const qSerialNorm = normalizeSerialComparisonKey(rawTrimmed);
    const isSingleToken = !/\s/.test(rawTrimmed) && rawTrimmed.length >= 4;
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
        const serialTokens = rec.allImeisText
          ? rec.allImeisText.split(/[\s,;]+/).filter(Boolean)
          : [];
        const serialHit =
          qSerialNorm.length >= 4 &&
          ((rec.allImeisText &&
            normalizeSerialComparisonKey(rec.allImeisText).includes(qSerialNorm)) ||
            (rec.tradeInImei &&
              (normalizeSerialComparisonKey(rec.tradeInImei).includes(qSerialNorm) ||
                (isSingleToken && areSerialOrImeiCodesEquivalent(rawTrimmed, rec.tradeInImei)))) ||
            (isSingleToken &&
              serialTokens.some((tok) => areSerialOrImeiCodesEquivalent(rawTrimmed, tok))));
        if (serialHit) return true;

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
        if (!qVariants.some((variant) => haystack.includes(variant))) return false;
      }
      return true;
    });
  }, [allReceipts, debouncedSearch, paymentFilter, statusFilter]);

  const handleRefreshAll = () => {
    void currentShiftQuery.refetch();
    void receiptsQuery.refetch();
    void shiftsHistoryQuery.refetch();
  };

  const handleOpenCashOut = (type: CashOutOperationType = 'encashment') => {
    setCashOutInitialType(type);
    setCashOutModalOpen(true);
  };

  const handleCancelCashOutOp = async (record: CashOutOperationRecord) => {
    if (!perms.canManageSettings) return;
    setCancellingOpId(record.id);
    try {
      await cancelCashOutOperation({
        record,
        shift: currentShift,
        staff,
      });
      void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
      void queryClient.invalidateQueries({ queryKey: ['shifts'] });
      notifications.show({
        color: 'blue',
        title: 'Запись отменена',
        message: `Сумма ${formatMoney(record.amount)} возвращена в расчётный остаток кассы`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось отменить запись',
        message: err instanceof Error ? err.message : 'Ошибка отмены кассовой операции',
      });
    } finally {
      setCancellingOpId(null);
    }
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
        header: 'Кассовые операции',
        size: 155,
        Cell: ({ row }) => {
          const opsCount = row.original.operations?.length ?? row.original.manualOps?.length ?? 0;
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

  const closedPeriodMetrics = useMemo(() => {
    let netRevK = 0;
    let cashK = 0;
    let cardK = 0;
    let sbpK = 0;
    let refundsK = 0;
    let tradeInK = 0;
    let validCount = 0;

    for (const rec of allReceipts) {
      const totalK = toKopeks(rec.total);
      const retK = toKopeks(rec.returnedAmountTotal);
      netRevK += Math.max(0, totalK - retK);
      refundsK += retK;
      tradeInK += toKopeks(rec.tradeInAmount);
      if (rec.status !== 'returned') {
        validCount += 1;
      }
      if (rec.payments && rec.payments.length > 0) {
        for (const p of rec.payments) {
          const pk = toKopeks(p.amount);
          if (p.method === 'cash') cashK += pk;
          else if (p.method === 'card') cardK += pk;
          else if (p.method === 'sbp' || p.method === 'transfer') sbpK += pk;
        }
      } else if (rec.paymentSummaryMode === 'cash') {
        cashK += totalK;
      } else if (rec.paymentSummaryMode === 'card') {
        cardK += totalK;
      } else if (rec.paymentSummaryMode === 'sbp') {
        sbpK += totalK;
      }
    }

    const avgK = validCount > 0 ? Math.round(netRevK / validCount) : 0;
    return {
      ...EMPTY_SHIFT_METRICS,
      receiptsCount: validCount,
      revenueTotal: fromKopeks(netRevK),
      averageCheck: fromKopeks(avgK),
      cashSales: fromKopeks(cashK),
      cardSales: fromKopeks(cardK),
      sbpSales: fromKopeks(sbpK),
      refundsTotal: fromKopeks(refundsK),
      tradeInTotal: fromKopeks(tradeInK),
    };
  }, [allReceipts]);

  const displayMetrics = currentShift ? metrics : closedPeriodMetrics;
  const isMidnightOverdueShift = useMemo(() => {
    if (!currentShift || !shiftsCfg.logic.warnMidnightOpenShift) return false;
    const openedTs = Date.parse(currentShift.openedAt);
    if (!Number.isFinite(openedTs)) return false;
    return new Date(openedTs).toDateString() !== new Date().toDateString();
  }, [currentShift, shiftsCfg.logic.warnMidnightOpenShift]);
  const nonCashTotal = displayMetrics.cardSales + displayMetrics.sbpSales;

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
            <SectionSettingsButton section="shifts" staff={staff} />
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
                {(shiftsCfg.toggles.showEncashmentBlock || shiftsCfg.toggles.showExpensesBlock) && (
                  <Button
                    variant="filled"
                    color="blue"
                    className="crm-touch-btn"
                    style={{ flex: isMobile ? '1 1 auto' : undefined }}
                    leftSection={<Wallet size={16} />}
                    onClick={() =>
                      handleOpenCashOut(
                        shiftsCfg.toggles.showEncashmentBlock ? 'encashment' : 'expense',
                      )
                    }
                  >
                    {shiftsCfg.toggles.showEncashmentBlock && shiftsCfg.toggles.showExpensesBlock
                      ? 'Инкассация / Расход'
                      : shiftsCfg.toggles.showEncashmentBlock
                        ? 'Инкассация'
                        : 'Расход из кассы'}
                  </Button>
                )}
                <Button
                  variant="light"
                  color="teal"
                  className="crm-touch-btn"
                  style={{ flex: isMobile ? '1 1 auto' : undefined }}
                  leftSection={<ArrowDownLeft size={16} />}
                  onClick={() => setCashOpModal(true)}
                >
                  Внесение размена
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

      {isMidnightOverdueShift && currentShift && (
        <Alert
          color="orange"
          variant="light"
          icon={<AlertCircle size={18} />}
          title="Незакрытая смена с прошлых суток"
          data-testid="shifts-midnight-warning"
        >
          Текущая смена была открыта {formatDateTime(currentShift.openedAt)}. Рекомендуется закрыть
          Z-отчёт и открыть новую смену на текущий день.
        </Alert>
      )}

      {(currentShiftQuery.isError || receiptsQuery.isError || (perms.canManageShifts && shiftsHistoryQuery.isError)) && (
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
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              {currentShift ? 'Общая выручка' : `Выручка (${PERIOD_LABELS[periodFilter]})`}
            </Text>
            <ThemeIcon size={30} radius="md" variant="light" color="blue" style={{ flexShrink: 0 }}>
              <TrendingUp size={16} />
            </ThemeIcon>
          </Group>
          <Text size="xl" fw={800} c="blue.7" className="tabular-nums">
            {formatMoney(displayMetrics.revenueTotal)}
          </Text>
          <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
            {currentShift ? 'Чеков за смену' : 'Проведено чеков'}:{' '}
            <b>{displayMetrics.receiptsCount}</b> · Средний чек:{' '}
            <b>{formatMoney(displayMetrics.averageCheck)}</b>
          </Text>
        </Paper>

        {/* Карточка 2: Наличные в ящике (с учётом инкассации и хозрасходов) */}
        {shiftsCfg.toggles.showCashReconciliation && (
        <Paper p="md">
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Наличные в ящике
            </Text>
            <ThemeIcon size={30} radius="md" variant="light" color="teal" style={{ flexShrink: 0 }}>
              <Banknote size={16} />
            </ThemeIcon>
          </Group>
          <Text
            size="xl"
            fw={800}
            c={currentShift ? 'teal.7' : 'dimmed'}
            className="tabular-nums"
          >
            {formatMoney(currentShift ? drawerSummary.currentCashInDrawer : 0)}
          </Text>
          {currentShift ? (
            <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
              Старт: {formatMoney(drawerSummary.openCash)} + Нал:{' '}
              <b>{formatMoney(drawerSummary.cashSales)}</b>
              {drawerSummary.cashInTotal > 0 &&
                ` + Внесено: ${formatMoney(drawerSummary.cashInTotal)}`}
              {drawerSummary.cashRefundsTotal > 0 &&
                ` − Возвраты: ${formatMoney(drawerSummary.cashRefundsTotal)}`}
              {drawerSummary.encashmentTotal > 0 &&
                ` − Инкасс.: ${formatMoney(drawerSummary.encashmentTotal)}`}
              {drawerSummary.expensesTotal > 0 &&
                ` − Расходы: ${formatMoney(drawerSummary.expensesTotal)}`}
            </Text>
          ) : (
            <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
              Смена закрыта · Нал ({PERIOD_LABELS[periodFilter]}):{' '}
              <b>{formatMoney(displayMetrics.cashSales)}</b>
            </Text>
          )}
        </Paper>

        )}

        {/* Карточка 3: Безнал (Карта + СБП) */}
        <Paper p="md">
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Безнал (Карта + СБП)
            </Text>
            <ThemeIcon
              size={30}
              radius="md"
              variant="light"
              color="indigo"
              style={{ flexShrink: 0 }}
            >
              <CreditCard size={16} />
            </ThemeIcon>
          </Group>
          <Text size="xl" fw={800} className="tabular-nums">
            {formatMoney(nonCashTotal)}
          </Text>
          <Stack gap={1} mt={4}>
            <Text size="xs" c="dimmed" className="tabular-nums">
              Банковская карта: <b>{formatMoney(displayMetrics.cardSales)}</b>
            </Text>
            <Text size="xs" c="dimmed" className="tabular-nums">
              СБП / Перевод: <b>{formatMoney(displayMetrics.sbpSales)}</b>
            </Text>
          </Stack>
        </Paper>

        {/* Карточка 4: Возвраты и Trade-In */}
        {shiftsCfg.toggles.showReturnsBlock && (
        <Paper p="md">
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Возвраты и Trade-In
            </Text>
            <ThemeIcon
              size={30}
              radius="md"
              variant="light"
              color="orange"
              style={{ flexShrink: 0 }}
            >
              <RotateCcw size={16} />
            </ThemeIcon>
          </Group>
          <Text
            size="xl"
            fw={800}
            c={displayMetrics.refundsTotal > 0 ? 'red.7' : 'dark'}
            className="tabular-nums"
          >
            {displayMetrics.refundsTotal > 0
              ? `−${formatMoney(displayMetrics.refundsTotal)}`
              : formatMoney(0)}
          </Text>
          <Stack gap={1} mt={4}>
            <Text size="xs" c="dimmed" className="tabular-nums">
              {currentShift ? 'Возвраты за смену' : 'Возвраты за период'}:{' '}
              <b>{formatMoney(displayMetrics.refundsTotal)}</b>
            </Text>
            <Text size="xs" c="dimmed" className="tabular-nums">
              Зачёты Trade-In: <b>{formatMoney(displayMetrics.tradeInTotal)}</b>
            </Text>
          </Stack>
        </Paper>
        )}
      </SimpleGrid>

      {/* 2b. Компактная лента / таблица всех инкассаций и хозрасходов за текущую смену */}
      {currentShift && (shiftsCfg.toggles.showEncashmentBlock || shiftsCfg.toggles.showExpensesBlock) && (
        <Paper p="md">
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs" align="center" wrap="wrap">
                <Wallet size={18} color="#2563EB" />
                <Text fw={700} size="sm">
                  Инкассации и хозрасходы текущей смены
                </Text>
                <Badge size="sm" variant="light" color="blue" className="tabular-nums">
                  Инкассировано: {formatMoney(drawerSummary.encashmentTotal)}
                </Badge>
                <Badge size="sm" variant="light" color="orange" className="tabular-nums">
                  Хозрасходы: {formatMoney(drawerSummary.expensesTotal)}
                </Badge>
              </Group>

              <Group gap={6} wrap="wrap">
                {shiftsCfg.toggles.showEncashmentBlock && (
                  <Button
                    size="compact-xs"
                    variant="light"
                    color="blue"
                    leftSection={<Wallet size={13} />}
                    onClick={() => handleOpenCashOut('encashment')}
                  >
                    + Инкассация
                  </Button>
                )}
                {shiftsCfg.toggles.showExpensesBlock && (
                  <Button
                    size="compact-xs"
                    variant="light"
                    color="orange"
                    leftSection={<Receipt size={13} />}
                    onClick={() => handleOpenCashOut('expense')}
                  >
                    + Расход из кассы
                  </Button>
                )}
              </Group>
            </Group>

            {drawerSummary.operations.length === 0 ? (
              <Text size="xs" c="dimmed">
                За текущую смену изъятий и мелких хозрасходов из кассы ещё не было.
              </Text>
            ) : isMobile ? (
              <Stack gap="xs">
                {drawerSummary.operations.map((op) => {
                  const canDelete = perms.canManageSettings && !op.id.startsWith('srv-');
                  return (
                    <Paper
                      key={op.id}
                      p="xs"
                      radius="md"
                      withBorder
                      style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}
                    >
                      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Group gap={6} wrap="wrap" align="center">
                            <Badge
                              size="xs"
                              variant="light"
                              color={op.type === 'encashment' ? 'blue' : 'orange'}
                            >
                              {op.type === 'encashment' ? 'Инкассация' : 'Расход'}
                            </Badge>
                            <Text size="11px" fw={600} c="dimmed">
                              {op.categoryLabel}
                            </Text>
                          </Group>
                          <Text size="xs" fw={600} mt={3} lineClamp={2}>
                            {op.comment || '—'}
                          </Text>
                          <Text size="11px" c="dimmed" mt={2} className="tabular-nums">
                            {formatDateTime(op.createdAt)} · {op.staffName}
                          </Text>
                        </Box>

                        <Group gap={6} align="center" wrap="nowrap" style={{ flexShrink: 0 }}>
                          <Text
                            size="sm"
                            fw={800}
                            c={op.type === 'encashment' ? 'blue.7' : 'orange.7'}
                            className="tabular-nums"
                          >
                            −{formatMoney(op.amount)}
                          </Text>
                          {canDelete && (
                            <Tooltip label="Отменить запись">
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="red"
                                loading={cancellingOpId === op.id}
                                aria-label="Отменить запись инкассации или расхода"
                                onClick={() => void handleCancelCashOutOp(op)}
                              >
                                <Trash2 size={14} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                        </Group>
                      </Group>
                    </Paper>
                  );
                })}
                {(shiftsHistoryQuery.data ?? []).length > visibleMobileShiftsCount && (
                  <Button
                    variant="light"
                    color="gray"
                    size="xs"
                    fullWidth
                    onClick={() => setVisibleMobileShiftsCount((prev) => prev + 30)}
                  >
                    Показать ещё
                  </Button>
                )}
              </Stack>
            ) : (
              <Box style={{ overflowX: 'auto' }}>
                <Table horizontalSpacing="sm" verticalSpacing="xs" highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Время</Table.Th>
                      <Table.Th>Тип</Table.Th>
                      <Table.Th>Категория</Table.Th>
                      <Table.Th>Комментарий / кому выдано</Table.Th>
                      <Table.Th>Кассир</Table.Th>
                      <Table.Th style={{ textAlign: 'right' }}>Сумма</Table.Th>
                      {perms.canManageSettings && <Table.Th style={{ width: 48 }} />}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {drawerSummary.operations.map((op) => {
                      const canDelete = perms.canManageSettings && !op.id.startsWith('srv-');
                      return (
                        <Table.Tr key={op.id}>
                          <Table.Td>
                            <Text size="xs" c="dimmed" className="tabular-nums">
                              {formatDateTime(op.createdAt)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Badge
                              size="xs"
                              variant="light"
                              color={op.type === 'encashment' ? 'blue' : 'orange'}
                            >
                              {op.type === 'encashment' ? 'Инкассация' : 'Расход'}
                            </Badge>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" fw={500}>
                              {op.categoryLabel}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" fw={600} lineClamp={1}>
                              {op.comment || '—'}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" lineClamp={1}>
                              {op.staffName}
                            </Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text
                              size="xs"
                              fw={800}
                              c={op.type === 'encashment' ? 'blue.7' : 'orange.7'}
                              className="tabular-nums"
                            >
                              −{formatMoney(op.amount)}
                            </Text>
                          </Table.Td>
                          {perms.canManageSettings && (
                            <Table.Td style={{ textAlign: 'right' }}>
                              {canDelete && (
                                <Tooltip label="Отменить / удалить запись">
                                  <ActionIcon
                                    size="sm"
                                    variant="subtle"
                                    color="red"
                                    loading={cancellingOpId === op.id}
                                    aria-label="Отменить запись инкассации или расхода"
                                    onClick={() => void handleCancelCashOutOp(op)}
                                  >
                                    <Trash2 size={14} />
                                  </ActionIcon>
                                </Tooltip>
                              )}
                            </Table.Td>
                          )}
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Box>
            )}
          </Stack>
        </Paper>
      )}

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
              <Group gap="xs" wrap="wrap" align="center">
                <TextInput
                  size="sm"
                  style={{ flex: '1 1 230px', minWidth: 0 }}
                  placeholder="Поиск по № чека, клиенту, телефону или IMEI…"
                  leftSection={<Search size={15} />}
                  rightSection={
                    receiptSearch ? (
                      <ActionIcon
                        size="sm"
                        variant="subtle"
                        color="gray"
                        onClick={() => setReceiptSearch('')}
                        aria-label="Очистить поиск чеков"
                      >
                        <X size={14} />
                      </ActionIcon>
                    ) : null
                  }
                  value={receiptSearch}
                  onChange={(e) => {
                    const val = e.currentTarget.value;
                    if (isEsimEidBarcode(val)) {
                      notifications.show({
                        color: 'orange',
                        title: 'Отсканирован EID (eSIM, 32 цифры)',
                        message: 'Для поиска чека отсканируйте штрихкод IMEI (15 цифр) или S/N устройства',
                      });
                      setReceiptSearch('');
                      return;
                    }
                    setReceiptSearch(val);
                  }}
                />

                <Box className="crm-scroll-strip">
                  <SegmentedControl
                    size="sm"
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

                <SafeSelect
                  size="sm"
                  w={{ base: '100%', xs: 165 }}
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
                    size="sm"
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
                  size="sm"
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

            {isMobile ? (
              <Stack gap="xs">
                {receiptsQuery.isLoading ? (
                  <>
                    <Skeleton height={100} radius="md" />
                    <Skeleton height={100} radius="md" />
                    <Skeleton height={100} radius="md" />
                  </>
                ) : filteredReceipts.length === 0 ? (
                  <Paper p="lg" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
                    <Stack align="center" gap="xs">
                      <Text size="sm" fw={600} ta="center">
                        Записи по выбранным фильтрам не найдены
                      </Text>
                      {(receiptSearch || paymentFilter !== 'all' || statusFilter !== 'all' || periodFilter !== 'all') && (
                        <Button
                          size="xs"
                          variant="default"
                          onClick={() => {
                            setReceiptSearch('');
                            setPaymentFilter('all');
                            setStatusFilter('all');
                            setPeriodFilter('all');
                          }}
                        >
                          Показать все чеки
                        </Button>
                      )}
                    </Stack>
                  </Paper>
                ) : (
                  <>
                    {filteredReceipts.slice(0, visibleMobileReceiptsCount).map((rec) => {
                    const payMeta = PAYMENT_BADGE_META[rec.paymentSummaryMode];
                    const stMeta = STATUS_BADGE_META[rec.status];
                    return (
                      <Paper
                        key={rec.id}
                        p="sm"
                        radius="md"
                        withBorder
                        onClick={() => setSelectedReceiptId(rec.id)}
                        style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', cursor: 'pointer' }}
                      >
                        <Stack gap={6}>
                          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                            <Box style={{ minWidth: 0 }}>
                              <Text size="xs" fw={700} className="tabular-nums">
                                №{rec.num}
                              </Text>
                              <Text size="11px" c="dimmed" className="tabular-nums">
                                {formatDateTime(rec.createdAt)}
                              </Text>
                            </Box>
                            <Group gap={6} align="center" wrap="nowrap">
                              <Badge size="xs" variant="light" color={stMeta.color}>
                                {stMeta.label}
                              </Badge>
                              <Text size="sm" fw={800} className="tabular-nums">
                                {formatMoney(rec.total)}
                              </Text>
                            </Group>
                          </Group>

                          <Text size="xs" fw={500} lineClamp={2}>
                            {rec.itemsSummary}
                          </Text>
                          {rec.allImeisText && (
                            <Text size="10px" c="dimmed" lineClamp={1} className="mono-imei">
                              {rec.allImeisText}
                            </Text>
                          )}

                          <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                            <Text size="11px" c="dimmed" lineClamp={1}>
                              {rec.customerName || rec.customerPhone || 'Розничный клиент'}
                            </Text>
                            <Badge size="xs" variant="light" color={payMeta.color}>
                              {payMeta.label}
                            </Badge>
                          </Group>
                        </Stack>
                      </Paper>
                    );
                  })}
                    {filteredReceipts.length > visibleMobileReceiptsCount && (
                      <Button
                        variant="light"
                        color="gray"
                        size="xs"
                        fullWidth
                        onClick={() => setVisibleMobileReceiptsCount((prev) => prev + 50)}
                      >
                        Показать ещё ({Math.min(50, filteredReceipts.length - visibleMobileReceiptsCount)} из{' '}
                        {filteredReceipts.length - visibleMobileReceiptsCount})
                      </Button>
                    )}
                  </>
                )}
              </Stack>
            ) : (
              <MantineReactTable table={receiptsTable} />
            )}
          </Stack>
        </Tabs.Panel>

        <RequirePermission permission="canManageShifts">
          <Tabs.Panel value="shifts">
            {isMobile ? (
              <Stack gap="xs">
                {(shiftsHistoryQuery.data ?? []).slice(0, visibleMobileShiftsCount).map((sh) => {
                  const m = sh.metrics ?? EMPTY_SHIFT_METRICS;
                  const opsCount = sh.operations?.length ?? sh.manualOps?.length ?? 0;
                  return (
                    <Paper
                      key={sh.id}
                      p="sm"
                      radius="md"
                      withBorder
                      style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
                    >
                      <Stack gap={6}>
                        <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                          <Group gap={6} align="center">
                            <Text size="xs" fw={700} className="tabular-nums">
                              {sh.num ? `№${sh.num}` : 'Смена'}
                            </Text>
                            <Badge size="xs" variant="light" color={sh.status === 'open' ? 'teal' : 'gray'}>
                              {sh.status === 'open' ? 'Открыта' : 'Закрыта'}
                            </Badge>
                          </Group>
                          <Text size="sm" fw={800} className="tabular-nums">
                            {formatMoney(m.revenueTotal)}
                          </Text>
                        </Group>
                        <Text size="11px" c="dimmed" className="tabular-nums">
                          Откр.: {formatDateTime(sh.openedAt)} · Чеков: {m.receiptsCount}
                        </Text>
                        <Button
                          size="xs"
                          variant="light"
                          fullWidth
                          color={opsCount > 0 ? 'blue' : 'gray'}
                          leftSection={<ListChecks size={14} />}
                          onClick={() => setInspectOpsShift(sh)}
                        >
                          Операции ({opsCount})
                        </Button>
                      </Stack>
                    </Paper>
                  );
                })}
              </Stack>
            ) : (
              <MantineReactTable table={shiftsTable} />
            )}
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

      <CashOutModal
        opened={cashOutModalOpen}
        onClose={() => setCashOutModalOpen(false)}
        store={currentStore}
        shift={currentShift}
        staff={staff}
        initialType={cashOutInitialType}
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
