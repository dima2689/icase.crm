import { useSearchParams } from '../../hooks/useUrlEntityId';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AreaChart, BarChart, DonutChart } from '@mantine/charts';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  ColorSwatch,
  Divider,
  Drawer,
  Group,
  Modal,
  NumberInput,
  Paper,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Calculator,
  Calendar,
  Clock,
  Coins,
  CreditCard,
  FileSpreadsheet,
  Filter,
  Layers,
  PackageCheck,
  PieChart as PieChartIcon,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  Trophy,
  Wallet,
} from 'lucide-react';
import {
  ANALYTICS_PERIOD_LABELS,
  DEFAULT_ANALYTICS_SLICE_FILTERS,
  useAnalyticsData,
  type AnalyticsConditionFilter,
  type AnalyticsCustomDateRange,
  type AnalyticsPaymentFilter,
  type AnalyticsPeriod,
  type AnalyticsSliceFilters,
  type AnalyticsStreamFilter,
} from '../../api/analytics';
import type { StaffProfile, StorePoint } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { loadModuleConfig, useModuleConfig } from '../../core/config';
import { SectionSettingsButton } from '../../core/ui';
import { CrmErrorBoundary } from '../../components/CrmErrorBoundary';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useResponsive } from '../../hooks/useResponsive';
import { useVisibleLocations } from '../../hooks/useVisibleLocations';
import {
  ANALYTICS_SETTINGS_STORAGE_KEY,
  ANALYTICS_SETTINGS_UPDATED_EVENT,
  createDefaultAnalyticsSettings,
  formatReceiptsCountRu,
  formatRepairsCountRu,
  loadStoredAnalyticsSettings,
  saveStoredAnalyticsSettings,
  ZERO_COST_MODE_LABELS,
  type AnalyticsSettingsConfig,
  type ZeroCostMode,
} from '../../services/analytics/analyticsSettings';
import { calculatePayroll } from '../../services/analytics/calculatePayroll';
import {
  getPeriodAdjustmentsMap,
  loadStoredPayrollState,
  PAYROLL_STORAGE_KEY,
  PAYROLL_UPDATED_EVENT,
  type StoredPayrollStateV1,
} from '../../services/analytics/payrollRules';
import { exportAnalyticsToExcel } from '../../utils/excelExport';
import { formatDateTime, formatMoney } from '../../utils/format';
import { PayrollTab } from './PayrollTab';

export interface AnalyticsPageProps {
  staff: StaffProfile;
  stores: StorePoint[];
  onNavigateToDeadStock: (locationId?: string) => void;
}

type AnalyticsTabKey = 'overview' | 'payroll';
type ChartCumulativeMode = 'daily' | 'cumulative';
type AbcSortMode = 'revenue' | 'margin' | 'qty';
type AbcClassFilter = 'all' | 'A' | 'B' | 'C';

const PERIOD_OPTIONS: Array<{ value: AnalyticsPeriod; label: string }> = [
  { value: 'today', label: 'Сегодня' },
  { value: '7d', label: '7 дней' },
  { value: '30d', label: '30 дней' },
  { value: '90d', label: '90 дней' },
  { value: 'current_month', label: 'Текущий месяц' },
  { value: 'prev_month', label: 'Прошлый месяц' },
  { value: 'custom', label: 'Даты' },
];

const SWATCH_HEX_BY_MANTINE_COLOR: Record<string, string> = {
  'blue.6': '#228BE6',
  'indigo.5': '#5C7CFA',
  'indigo.6': '#4C6EF5',
  'teal.6': '#12B886',
  'orange.5': '#FF922B',
  'grape.5': '#CC5DE8',
  'cyan.6': '#15AABF',
};

const EXPENSE_PRESETS: Array<{ name: string; amount: number }> = [
  { name: 'Аренда торговой точки', amount: 45_000 },
  { name: 'Реклама и Авито', amount: 15_000 },
  { name: 'Патент / Налоги', amount: 8_000 },
  { name: 'Интернет, связь и сервисы', amount: 3_500 },
];

function getDefaultCustomRange(): AnalyticsCustomDateRange {
  const now = new Date();
  const toYmd = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${da}`;
  };
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: toYmd(from), to: toYmd(now) };
}

function formatAxisRub(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace('.0', '')} млн ₽`;
  }
  if (abs >= 10_000) {
    return `${Math.round(value / 1000).toLocaleString('ru-RU')} тыс ₽`;
  }
  return `${Math.round(value).toLocaleString('ru-RU')} ₽`;
}

function formatTooltipRub(value: number): string {
  return `${Math.round(value).toLocaleString('ru-RU')} ₽`;
}

function DeltaBadge({ deltaPct }: { deltaPct: number | null | undefined }) {
  if (deltaPct == null || !Number.isFinite(deltaPct)) return null;
  if (Math.abs(deltaPct) < 0.1) {
    return (
      <Badge size="xs" variant="light" color="gray" className="tabular-nums">
        0% к прошл.
      </Badge>
    );
  }
  const positive = deltaPct > 0;
  return (
    <Badge
      size="xs"
      variant="light"
      color={positive ? 'teal' : 'red'}
      className="tabular-nums"
      style={{ flexShrink: 0 }}
      leftSection={
        positive ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />
      }
    >
      {positive ? '+' : ''}
      {deltaPct.toFixed(1)}%
    </Badge>
  );
}

export function AnalyticsPage({
  staff,
  stores: storesProp,
  onNavigateToDeadStock,
}: AnalyticsPageProps) {
  const { locations: stores, archivedIdsSet } = useVisibleLocations(storesProp);
  const archivedIdsList = useMemo(() => Array.from(archivedIdsSet), [archivedIdsSet]);
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const { config: moduleConfig } = useModuleConfig();
  const analyticsCfg = moduleConfig.analytics;
  const showCost = perms.canViewCostPrice;

  const [savedTab, setSavedTab] = usePersistedState<AnalyticsTabKey>(
    'crm_page_analytics_tab',
    'overview',
  );
  const [tabParams, setTabParams] = useSearchParams();
  const requestedTab = tabParams.get('analyticsTab');
  const activeTab = requestedTab === 'payroll' || requestedTab === 'overview'
    ? requestedTab
    : savedTab;
  const setActiveTab = (next: AnalyticsTabKey) => {
    setSavedTab(next);
    setTabParams(prev => {
      prev.set('analyticsTab', next);
      return prev;
    });
  };
  const [period, setPeriod] = usePersistedState<AnalyticsPeriod>(
    'crm_page_analytics_period',
    loadModuleConfig().analytics.logic.defaultPeriod,
  );
  const [customRange, setCustomRange] = usePersistedState<AnalyticsCustomDateRange>(
    'crm_page_analytics_custom_range',
    getDefaultCustomRange(),
  );
  const [locationId, setLocationId] = usePersistedState<string>(
    'crm_page_analytics_location',
    'all',
  );
  const [slices, setSlices] = useState<AnalyticsSliceFilters>(DEFAULT_ANALYTICS_SLICE_FILTERS);
  const [chartMode, setChartMode] = useState<ChartCumulativeMode>('daily');
  const [abcSort, setAbcSort] = useState<AbcSortMode>('revenue');
  const [abcClassFilter, setAbcClassFilter] = useState<AbcClassFilter>('all');

  const [settings, setSettings] = useState<AnalyticsSettingsConfig>(() =>
    loadStoredAnalyticsSettings(),
  );
  const [payrollState, setPayrollState] = useState<StoredPayrollStateV1>(() =>
    loadStoredPayrollState(),
  );

  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [zeroCostModalOpen, setZeroCostModalOpen] = useState(false);
  const [newExpenseName, setNewExpenseName] = useState('');
  const [newExpenseAmount, setNewExpenseAmount] = useState<number>(0);
  const [exportingExcel, setExportingExcel] = useState(false);

  // Синхронизация облачных/локальных настроек аналитики и ФОТ
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === ANALYTICS_SETTINGS_STORAGE_KEY) {
        setSettings(loadStoredAnalyticsSettings());
      } else if (e.key === PAYROLL_STORAGE_KEY) {
        setPayrollState(loadStoredPayrollState());
      }
    };
    const onAnalyticsUpdated = () => setSettings(loadStoredAnalyticsSettings());
    const onPayrollUpdated = () => setPayrollState(loadStoredPayrollState());

    window.addEventListener('storage', onStorage);
    window.addEventListener(ANALYTICS_SETTINGS_UPDATED_EVENT, onAnalyticsUpdated);
    window.addEventListener(PAYROLL_UPDATED_EVENT, onPayrollUpdated);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(ANALYTICS_SETTINGS_UPDATED_EVENT, onAnalyticsUpdated);
      window.removeEventListener(PAYROLL_UPDATED_EVENT, onPayrollUpdated);
    };
  }, []);

  const updateSettingsLive = useCallback(
    (updater: (prev: AnalyticsSettingsConfig) => AnalyticsSettingsConfig) => {
      setSettings((prev) => {
        const next = updater(prev);
        return saveStoredAnalyticsSettings(next);
      });
    },
    [],
  );

  useEffect(() => {
    if (
      locationId !== 'all' &&
      stores.length > 0 &&
      !stores.some((st) => st.id === locationId)
    ) {
      setLocationId('all');
    }
  }, [locationId, stores, setLocationId]);

  const analyticsQuery = useAnalyticsData({
    period,
    customRange,
    locationId,
    slices,
    settings,
    staff,
    stores,
    archivedIds: archivedIdsList,
  });

  const { data, isLoading, isFetching, isError, error, refetch } = analyticsQuery;
  const { kpis, comparison, operatingExpenses } = data;

  // Сброс фильтра продавца, если его нет в новом периоде
  useEffect(() => {
    if (
      slices.sellerId !== 'all' &&
      data.availableSellers.length > 0 &&
      !data.availableSellers.some((s) => s.staffId === slices.sellerId)
    ) {
      setSlices((prev) => ({ ...prev, sellerId: 'all' }));
    }
  }, [slices.sellerId, data.availableSellers]);

  // Живой расчёт ФОТ для интеграции в P&L
  const livePayroll = useMemo(() => {
    const periodAdj = getPeriodAdjustmentsMap(
      payrollState.adjustments,
      data.payrollSource.periodKey,
    );
    return calculatePayroll({
      receipts: data.payrollSource.receipts,
      shifts: data.payrollSource.shifts,
      rules: payrollState.rules,
      adjustments: periodAdj,
      periodKey: data.payrollSource.periodKey,
      daysCount: data.payrollSource.daysCount,
      storeNetRevenueOverride: kpis.revenue,
      coveredRetailShiftDaysBySeller: data.payrollSource.coveredRetailShiftDaysBySeller,
    });
  }, [data.payrollSource, payrollState, kpis.revenue]);

  const pnlSummary = useMemo(() => {
    if (!showCost || kpis.marginRub == null) return null;
    const grossMarginRub = kpis.marginRub;
    const acquiringFeeRub = operatingExpenses.acquiringFeeRub;
    const payrollRub = settings.includePayrollInPnl ? livePayroll.totals.totalPayout : 0;
    const cashoutRub =
      settings.includeCashoutInPnl && analyticsCfg.logic.deductExpensesFromNetProfit
        ? operatingExpenses.cashoutExpensesRub
        : 0;
    const fixedOpexRub = operatingExpenses.fixedOpexProratedRub;
    const totalOpexRub = acquiringFeeRub + payrollRub + cashoutRub + fixedOpexRub;
    const netProfitRub = Math.round((grossMarginRub - totalOpexRub) * 100) / 100;
    const netProfitPct =
      kpis.revenue > 0 ? Number(((netProfitRub / kpis.revenue) * 100).toFixed(1)) : 0;
    return {
      grossMarginRub,
      acquiringFeeRub,
      payrollRub,
      cashoutRub,
      fixedOpexRub,
      totalOpexRub,
      netProfitRub,
      netProfitPct,
    };
  }, [
    showCost,
    kpis.marginRub,
    kpis.revenue,
    operatingExpenses,
    settings.includePayrollInPnl,
    settings.includeCashoutInPnl,
    analyticsCfg.logic.deductExpensesFromNetProfit,
    livePayroll.totals.totalPayout,
  ]);

  const storeOptions = useMemo(
    () => [
      { value: 'all', label: 'Все активные точки' },
      ...stores.map((st) => ({
        value: String(st.id),
        label: st.name,
      })),
    ],
    [stores],
  );

  const sellerFilterOptions = useMemo(
    () => [
      { value: 'all', label: 'Все сотрудники' },
      ...data.availableSellers.map((s) => ({
        value: s.staffId,
        label: s.name,
      })),
    ],
    [data.availableSellers],
  );

  const selectedLocationLabel = useMemo(() => {
    if (locationId === 'all') return 'Все активные точки';
    return stores.find((s) => s.id === locationId)?.name || 'Выбранная точка';
  }, [locationId, stores]);

  const activeSlicesCount = useMemo(() => {
    let cnt = 0;
    if (slices.stream !== 'all') cnt += 1;
    if (slices.condition !== 'all') cnt += 1;
    if (slices.sellerId !== 'all') cnt += 1;
    if (slices.paymentMethod !== 'all') cnt += 1;
    return cnt;
  }, [slices]);

  const activeSlicesSummaryText = useMemo(() => {
    const parts: string[] = [];
    if (slices.stream === 'retail') parts.push('Розница POS');
    if (slices.stream === 'service') parts.push('Сервис');
    if (slices.condition === 'new') parts.push('Новые');
    if (slices.condition === 'used') parts.push('Б/У · Trade-in');
    if (slices.paymentMethod !== 'all') {
      const map: Record<string, string> = {
        cash: 'Наличные',
        card: 'Карта',
        sbp: 'СБП',
        tradein: 'Trade-In',
      };
      parts.push(map[slices.paymentMethod] || slices.paymentMethod);
    }
    if (slices.sellerId !== 'all') {
      const found = data.availableSellers.find((s) => s.staffId === slices.sellerId);
      if (found) parts.push(found.name);
    }
    return parts.join(' · ');
  }, [slices, data.availableSellers]);

  const chartData = useMemo(() => {
    if (chartMode === 'daily') return data.dailySeries;
    let runRev = 0;
    let runMar = 0;
    return data.dailySeries.map((pt) => {
      runRev = Math.round((runRev + pt.revenue) * 100) / 100;
      runMar = Math.round((runMar + pt.margin) * 100) / 100;
      return {
        ...pt,
        revenue: runRev,
        margin: runMar,
      };
    });
  }, [data.dailySeries, chartMode]);

  const xAxisTickInterval = useMemo(() => {
    const len = chartData.length;
    if (len > 60) return 9;
    if (len > 35) return 5;
    if (len > 16) return 2;
    return 0;
  }, [chartData.length]);

  const areaSeries = useMemo(
    () =>
      showCost
        ? [
            { name: 'revenue', label: 'Выручка', color: 'blue.6' },
            { name: 'margin', label: 'Маржа', color: 'teal.6' },
          ]
        : [{ name: 'revenue', label: 'Выручка', color: 'blue.6' }],
    [showCost],
  );

  const filteredAbcRows = useMemo(() => {
    const base =
      abcClassFilter === 'all'
        ? [...data.topProductsAbc]
        : data.topProductsAbc.filter((r) => r.abcClass === abcClassFilter);
    if (abcSort === 'qty') {
      base.sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);
    } else if (abcSort === 'margin' && showCost) {
      base.sort((a, b) => (b.margin ?? 0) - (a.margin ?? 0));
    } else {
      base.sort((a, b) => b.revenue - a.revenue);
    }
    return base.slice(0, 15);
  }, [data.topProductsAbc, abcClassFilter, abcSort, showCost]);

  const zeroCostStats = useMemo(() => {
    let recoveredCount = 0;
    let unresolvedCount = 0;
    let unresolvedRevenueRub = 0;
    for (const item of data.zeroCostItems) {
      if (item.status === 'recovered_from_stock') {
        recoveredCount += 1;
      } else {
        unresolvedCount += 1;
        unresolvedRevenueRub += item.revenueRub;
      }
    }
    return { recoveredCount, unresolvedCount, unresolvedRevenueRub };
  }, [data.zeroCostItems]);

  const hasPaymentActivity = useMemo(
    () => data.paymentsBreakdown.some((p) => p.amount > 0),
    [data.paymentsBreakdown],
  );

  const handleAddFixedExpense = (nameArg?: string, amountArg?: number) => {
    const cleanName = (nameArg ?? newExpenseName).trim();
    const cleanAmt = amountArg ?? newExpenseAmount;
    if (!cleanName || cleanAmt <= 0) return;
    updateSettingsLive((prev) => ({
      ...prev,
      fixedMonthlyExpenses: [
        ...prev.fixedMonthlyExpenses,
        {
          id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName,
          monthlyAmountRub: cleanAmt,
          enabled: true,
        },
      ],
    }));
    if (!nameArg) {
      setNewExpenseName('');
      setNewExpenseAmount(0);
    }
  };

  const handleExportSummary = async () => {
    setExportingExcel(true);
    try {
      const periodTitle =
        period === 'custom'
          ? `${ANALYTICS_PERIOD_LABELS.custom} (${data.payrollSource.rangeLabel})`
          : ANALYTICS_PERIOD_LABELS[period];
      await exportAnalyticsToExcel({
        periodLabel: periodTitle,
        locationLabel: selectedLocationLabel,
        slicesLabel: activeSlicesSummaryText || undefined,
        canViewCostPrice: showCost,
        kpis,
        pnlSummary,
        dailySeries: data.dailySeries,
        categoriesBreakdown: data.categoriesBreakdown,
        paymentsBreakdown: data.paymentsBreakdown,
        sellersLeaderboard: data.sellersLeaderboard,
        topDeadStock: data.topDeadStock,
        topProductsAbc: data.topProductsAbc,
      });
      notifications.show({
        color: 'teal',
        title: 'Сводка аналитики выгружена (.xlsx)',
        message: `${periodTitle} · ${selectedLocationLabel}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка экспорта сводки',
        message: err instanceof Error ? err.message : 'Не удалось сформировать .xlsx отчёт',
      });
    } finally {
      setExportingExcel(false);
    }
  };

  const ordersBreakdownSubtitle = useMemo(() => {
    const parts: string[] = [];
    if (kpis.posReceiptsCount > 0 || kpis.repairsCount === 0) {
      parts.push(formatReceiptsCountRu(kpis.posReceiptsCount));
    }
    if (kpis.repairsCount > 0) {
      parts.push(formatRepairsCountRu(kpis.repairsCount));
    }
    if (kpis.returnedReceiptsCount > 0) {
      parts.push(`возвратов: ${kpis.returnedReceiptsCount}`);
    }
    return parts.join(' · ');
  }, [kpis.posReceiptsCount, kpis.repairsCount, kpis.returnedReceiptsCount]);

  if (!perms.canViewAnalytics) {
    return null;
  }

  return (
    <RequirePermission permission="canViewAnalytics">
      <Stack gap="md" className="crm-page-shell" style={{ minWidth: 0, maxWidth: '100%' }}>
        {/* 1. Верхняя панель управления + Вкладки + Срезы */}
        <Paper
          p="md"
          style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
        >
          <Stack gap="sm" style={{ minWidth: 0 }}>
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Group gap="xs" align="center" wrap="wrap" style={{ minWidth: 0 }}>
                <ThemeIcon size={36} radius="md" variant="light" color="blue">
                  <BarChart3 size={20} />
                </ThemeIcon>
                <Box style={{ minWidth: 0 }}>
                  <Group gap={6} align="center" wrap="wrap">
                    <Title order={3} lh={1.2}>
                      Аналитика
                    </Title>
                    {activeSlicesCount > 0 && (
                      <Badge size="xs" variant="light" color="indigo">
                        Срезы: {activeSlicesCount}
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed" lineClamp={1}>
                    {selectedLocationLabel} · {ANALYTICS_PERIOD_LABELS[period]} (
                    {data.payrollSource.rangeLabel})
                  </Text>
                </Box>
              </Group>

              <Group
                gap="xs"
                wrap="wrap"
                style={{ width: isMobile ? '100%' : 'auto', minWidth: 0 }}
              >
                {isMobile ? (
                  <Group gap={6} wrap="wrap" style={{ width: '100%', minWidth: 0 }}>
                    {PERIOD_OPTIONS.map((opt) => (
                      <Button
                        key={opt.value}
                        size="compact-xs"
                        variant={period === opt.value ? 'filled' : 'default'}
                        color="blue"
                        onClick={() => setPeriod(opt.value)}
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </Group>
                ) : (
                  <Box className="crm-scroll-strip" style={{ maxWidth: '100%' }}>
                    <SegmentedControl
                      size="sm"
                      color="blue"
                      value={period}
                      onChange={(val) => setPeriod(val as AnalyticsPeriod)}
                      data={PERIOD_OPTIONS}
                    />
                  </Box>
                )}

                <Select
                  size="sm"
                  aria-label="Фильтр торговой точки"
                  allowDeselect={false}
                  value={locationId}
                  onChange={(val) => setLocationId(val || 'all')}
                  data={storeOptions}
                  style={{
                    flex: isMobile ? '1 1 160px' : undefined,
                    width: isMobile ? undefined : 195,
                  }}
                />

                <Button
                  size="sm"
                  variant="default"
                  className="crm-touch-btn"
                  style={{ flex: isMobile ? '1 1 auto' : undefined }}
                  leftSection={<SlidersHorizontal size={15} />}
                  onClick={() => setSettingsDrawerOpen(true)}
                >
                  Настройки
                </Button>

                {activeTab === 'overview' && (
                  <Button
                    size="sm"
                    color="green"
                    variant="light"
                    className="crm-touch-btn"
                    style={{ flex: isMobile ? '1 1 auto' : undefined }}
                    leftSection={<FileSpreadsheet size={15} />}
                    loading={exportingExcel}
                    onClick={() => void handleExportSummary()}
                  >
                    Экспорт (.xlsx)
                  </Button>
                )}

                <Tooltip label="Обновить данные аналитики" withArrow>
                  <ActionIcon
                    variant="default"
                    size="lg"
                    className="crm-touch-icon"
                    loading={isFetching}
                    onClick={refetch}
                    aria-label="Обновить аналитику"
                  >
                    <RefreshCw size={15} />
                  </ActionIcon>
                </Tooltip>
                <SectionSettingsButton section="analytics" staff={staff} />
              </Group>
            </Group>

            {/* Календарь произвольного диапазона дат */}
            {period === 'custom' && (
              <Paper
                p="xs"
                radius="md"
                style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
              >
                <Group gap="xs" wrap="wrap" align="flex-end">
                  <Group gap={6} align="center">
                    <Calendar size={15} color="#2563EB" />
                    <Text size="xs" fw={700}>
                      Диапазон дат:
                    </Text>
                  </Group>
                  <TextInput
                    size="xs"
                    type="date"
                    aria-label="Дата начала периода"
                    value={customRange.from}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      if (val) setCustomRange({ ...customRange, from: val });
                    }}
                    style={{ width: 145 }}
                  />
                  <Text size="xs" c="dimmed">
                    —
                  </Text>
                  <TextInput
                    size="xs"
                    type="date"
                    aria-label="Дата окончания периода"
                    value={customRange.to}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      if (val) setCustomRange({ ...customRange, to: val });
                    }}
                    style={{ width: 145 }}
                  />
                  <Badge variant="light" color="blue" className="tabular-nums">
                    {data.payrollSource.daysCount} дн.
                  </Badge>
                </Group>
              </Paper>
            )}

            <Tabs
              value={activeTab}
              onChange={(val) => setActiveTab((val as AnalyticsTabKey) || 'overview')}
              color="blue"
            >
              <Tabs.List style={{ flexWrap: 'wrap' }}>
                <Tabs.Tab value="overview" leftSection={<BarChart3 size={15} />}>
                  Обзор, P&L и графики
                </Tabs.Tab>
                {perms.canViewAnalytics && (
                  <Tabs.Tab value="payroll" leftSection={<Coins size={15} />}>
                    Зарплата и KPI
                  </Tabs.Tab>
                )}
              </Tabs.List>
            </Tabs>

            {/* Гибкая панель аналитических срезов */}
            {activeTab === 'overview' && (
              <Group
                gap="xs"
                wrap="wrap"
                align="center"
                pt={2}
                style={{ minWidth: 0 }}
              >
                <Group gap={4} align="center">
                  <Filter size={13} color="#64748B" />
                  <Text size="xs" fw={600} c="dimmed">
                    Срезы:
                  </Text>
                </Group>

                <SegmentedControl
                  size="xs"
                  value={slices.stream}
                  onChange={(val) =>
                    setSlices((prev) => ({ ...prev, stream: val as AnalyticsStreamFilter }))
                  }
                  data={[
                    { value: 'all', label: 'Все потоки' },
                    { value: 'retail', label: 'Розница POS' },
                    { value: 'service', label: 'Сервис' },
                  ]}
                />

                <SegmentedControl
                  size="xs"
                  value={slices.condition}
                  disabled={slices.stream === 'service'}
                  onChange={(val) =>
                    setSlices((prev) => ({
                      ...prev,
                      condition: val as AnalyticsConditionFilter,
                    }))
                  }
                  data={[
                    { value: 'all', label: 'Все товары' },
                    { value: 'new', label: 'Новые' },
                    { value: 'used', label: 'Б/У · Trade-in' },
                  ]}
                />

                <Select
                  size="xs"
                  aria-label="Срез по сотруднику"
                  allowDeselect={false}
                  value={slices.sellerId}
                  onChange={(val) =>
                    setSlices((prev) => ({ ...prev, sellerId: val || 'all' }))
                  }
                  data={sellerFilterOptions}
                  style={{ width: isMobile ? '100%' : 175 }}
                />

                <Select
                  size="xs"
                  aria-label="Срез по способу оплаты"
                  allowDeselect={false}
                  value={slices.paymentMethod}
                  onChange={(val) =>
                    setSlices((prev) => ({
                      ...prev,
                      paymentMethod: (val as AnalyticsPaymentFilter) || 'all',
                    }))
                  }
                  data={[
                    { value: 'all', label: 'Все способы оплаты' },
                    { value: 'cash', label: 'Наличные' },
                    { value: 'card', label: 'Банковские карты' },
                    { value: 'sbp', label: 'СБП / Перевод' },
                    { value: 'tradein', label: 'Зачёт Trade-In' },
                  ]}
                  style={{ width: isMobile ? '100%' : 180 }}
                />

                {activeSlicesCount > 0 && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="red"
                    leftSection={<RotateCcw size={12} />}
                    onClick={() => setSlices(DEFAULT_ANALYTICS_SLICE_FILTERS)}
                  >
                    Сбросить срезы
                  </Button>
                )}
              </Group>
            )}
          </Stack>
        </Paper>

        {isError && (
          <Alert
            color="red"
            variant="light"
            icon={<AlertCircle size={18} />}
            title="Не удалось загрузить аналитические данные"
          >
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="sm">
                {error instanceof Error
                  ? error.message
                  : 'Проверьте соединение с сервером и повторите запрос.'}
              </Text>
              <Button size="xs" color="red" variant="light" onClick={refetch}>
                Повторить
              </Button>
            </Group>
          </Alert>
        )}

        {activeTab === 'payroll' && perms.canViewAnalytics ? (
          <PayrollTab
            staff={staff}
            period={period}
            onChangePeriod={setPeriod}
            locationLabel={selectedLocationLabel}
            storeNetRevenue={kpis.revenue}
            payrollSource={data.payrollSource}
            isLoading={isLoading}
          />
        ) : (
          <Stack gap="md" style={{ minWidth: 0, maxWidth: '100%' }}>
            {/* 2. Сетка главных KPI-карточек (с Δ% к прошлому периоду и планом выручки) */}
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
              {/* Карточка 1: Выручка */}
              {analyticsCfg.toggles.showRevenueWidget && (
              <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Чистая выручка
                  </Text>
                  <ThemeIcon
                    size={30}
                    radius="md"
                    variant="light"
                    color="blue"
                    style={{ flexShrink: 0 }}
                  >
                    <TrendingUp size={16} />
                  </ThemeIcon>
                </Group>
                {isLoading ? (
                  <Skeleton height={32} radius="sm" />
                ) : (
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text size="xl" fw={800} c="blue.7" className="tabular-nums">
                      {formatMoney(kpis.revenue)}
                    </Text>
                    {comparison && <DeltaBadge deltaPct={comparison.revenueDeltaPct} />}
                  </Group>
                )}
                <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
                  Возвраты:{' '}
                  <Text span fw={600} c={kpis.refundsTotal > 0 ? 'red.7' : 'dimmed'}>
                    {formatMoney(kpis.refundsTotal)}
                  </Text>
                </Text>
                {(() => {
                  const effectiveTarget =
                    analyticsCfg.logic.monthlyRevenueTarget > 0
                      ? analyticsCfg.logic.monthlyRevenueTarget
                      : operatingExpenses.periodRevenueTargetRub;
                  if (effectiveTarget <= 0 || isLoading) return null;
                  const completionPct =
                    effectiveTarget > 0 ? Math.round((kpis.revenue / effectiveTarget) * 100) : 0;
                  return (
                    <Box mt={8}>
                      <Group justify="space-between" mb={3}>
                        <Text size="10px" c="dimmed" fw={600}>
                          План периода ({formatAxisRub(effectiveTarget)})
                        </Text>
                        <Text size="10px" fw={700} c="blue.7" className="tabular-nums">
                          {completionPct.toFixed(0)}%
                        </Text>
                      </Group>
                      <Progress
                        size="xs"
                        radius="xl"
                        color={completionPct >= 100 ? 'teal' : 'blue'}
                        value={Math.min(100, Math.max(2, completionPct))}
                      />
                    </Box>
                  );
                })()}
              </Paper>

              )}

              {/* Карточка 2: Валовая маржа */}
              {analyticsCfg.toggles.showMarginWidget && (
              <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Валовая маржа
                  </Text>
                  <ThemeIcon
                    size={30}
                    radius="md"
                    variant="light"
                    color="teal"
                    style={{ flexShrink: 0 }}
                  >
                    <Wallet size={16} />
                  </ThemeIcon>
                </Group>
                {isLoading ? (
                  <Skeleton height={32} radius="sm" />
                ) : showCost && kpis.marginRub != null ? (
                  <Group gap={6} align="center" wrap="wrap">
                    <Text
                      size="xl"
                      fw={800}
                      c={kpis.marginRub >= 0 ? 'teal.7' : 'red.7'}
                      className="tabular-nums"
                    >
                      {formatMoney(kpis.marginRub)}
                    </Text>
                    <Badge
                      size="sm"
                      variant="light"
                      color={
                        (kpis.marginPct ?? 0) >= settings.targetMarginPct ? 'teal' : 'orange'
                      }
                      className="tabular-nums"
                    >
                      {(kpis.marginPct ?? 0).toFixed(1)}%
                    </Badge>
                    {comparison && <DeltaBadge deltaPct={comparison.marginDeltaPct} />}
                  </Group>
                ) : (
                  <Badge color="gray" variant="light" size="md">
                    Доступ к себестоимости ограничен
                  </Badge>
                )}
                <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
                  {showCost
                    ? `Себестоимость закупки: ${formatMoney(operatingExpenses.cogsRub ?? 0)}`
                    : 'Включите право просмотра закупки для расчёта маржи'}
                </Text>
              </Paper>

              )}

              {/* Карточка 3: Продажи и честный средний чек */}
              {analyticsCfg.toggles.showTopSalesWidget && (
              <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Средний чек
                  </Text>
                  <ThemeIcon
                    size={30}
                    radius="md"
                    variant="light"
                    color="indigo"
                    style={{ flexShrink: 0 }}
                  >
                    <Receipt size={16} />
                  </ThemeIcon>
                </Group>
                {isLoading ? (
                  <Skeleton height={32} radius="sm" />
                ) : (
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text size="xl" fw={800} className="tabular-nums">
                      {formatMoney(kpis.averageCheck)}
                    </Text>
                    {comparison && <DeltaBadge deltaPct={comparison.averageCheckDeltaPct} />}
                  </Group>
                )}
                <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
                  Оплачено: <b>{kpis.receiptsCount}</b> ({ordersBreakdownSubtitle})
                </Text>
              </Paper>

              )}

              {/* Карточка 4: Залежавшийся товар (настраиваемый порог дней) */}
              {analyticsCfg.toggles.showStockValueWidget && (
              <UnstyledButton
                onClick={() => onNavigateToDeadStock(locationId)}
                aria-label="Перейти к залежавшимся товарам на складе"
                style={{ display: 'block', width: '100%', textAlign: 'left' }}
              >
                <Paper
                  p="md"
                  style={{
                    height: '100%',
                    backgroundColor: kpis.deadStock60Count > 0 ? '#FFFBEB' : '#FFFFFF',
                    border: `1px solid ${kpis.deadStock30Count > 0 ? '#FED7AA' : '#E2E8F0'}`,
                    transition: 'border-color 140ms ease, transform 140ms ease',
                  }}
                >
                  <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
                    <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                      Неликвид ({kpis.deadStockWarnDays}+ дн.)
                    </Text>
                    <ThemeIcon
                      size={30}
                      radius="md"
                      variant="light"
                      color={kpis.deadStock60Count > 0 ? 'red' : 'orange'}
                      style={{ flexShrink: 0 }}
                    >
                      <Clock size={16} />
                    </ThemeIcon>
                  </Group>
                  {isLoading ? (
                    <Skeleton height={32} radius="sm" />
                  ) : (
                    <Group gap="xs" align="baseline" wrap="wrap">
                      <Text
                        size="xl"
                        fw={800}
                        c={kpis.deadStock30Count > 0 ? 'orange.8' : 'teal.7'}
                        className="tabular-nums"
                      >
                        {formatMoney(kpis.deadStock30RetailRub)}
                      </Text>
                      <Badge
                        size="sm"
                        variant="light"
                        color={kpis.deadStock30Count > 0 ? 'orange' : 'teal'}
                        className="tabular-nums"
                      >
                        {kpis.deadStock30Count} поз.
                      </Badge>
                    </Group>
                  )}
                  <Group justify="space-between" align="center" wrap="nowrap" mt={6} gap={6}>
                    <Text size="xs" c="dimmed" className="tabular-nums" style={{ minWidth: 0 }}>
                      {kpis.deadStock60Count > 0
                        ? `Критично ${kpis.deadStockCritDays}+ дн.: ${kpis.deadStock60Count} поз.`
                        : `Открыть фильтр ${kpis.deadStockWarnDays}+ дн. на Складе`}
                    </Text>
                    <ArrowRight size={14} color="#EA580C" style={{ flexShrink: 0 }} />
                  </Group>
                </Paper>
              </UnstyledButton>
              )}
            </SimpleGrid>

            {/* Контроль позиций с 0 ₽ себестоимости в чеке */}
            {showCost &&
              settings.widgets.showZeroCostAlert &&
              !isLoading &&
              data.zeroCostItems.length > 0 && (
                <Paper
                  p="sm"
                  radius="md"
                  style={{
                    backgroundColor:
                      zeroCostStats.unresolvedCount > 0 ? '#FFFBEB' : '#F8FAFC',
                    border: `1px solid ${zeroCostStats.unresolvedCount > 0 ? '#FDE68A' : '#E2E8F0'}`,
                  }}
                >
                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Group gap="xs" align="center" style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <ThemeIcon
                        size={28}
                        radius="md"
                        variant="light"
                        color={zeroCostStats.unresolvedCount > 0 ? 'orange' : 'teal'}
                      >
                        <AlertTriangle size={15} />
                      </ThemeIcon>
                      <Box style={{ minWidth: 0 }}>
                        <Text size="xs" fw={700}>
                          Контроль закупочной себестоимости ({data.zeroCostItems.length} поз. с 0 ₽ в чеке)
                        </Text>
                        <Text size="11px" c="dimmed" className="tabular-nums">
                          {zeroCostStats.recoveredCount > 0
                            ? `Автовосстановлено со склада: ${zeroCostStats.recoveredCount} поз.`
                            : ''}
                          {zeroCostStats.recoveredCount > 0 && zeroCostStats.unresolvedCount > 0
                            ? ' · '
                            : ''}
                          {zeroCostStats.unresolvedCount > 0
                            ? `Без закупочной цены: ${zeroCostStats.unresolvedCount} поз. на ${formatMoney(zeroCostStats.unresolvedRevenueRub)} (${ZERO_COST_MODE_LABELS[settings.zeroCostMode]})`
                            : 'Все позиции успешно получили закупочную цену из карточек склада'}
                        </Text>
                      </Box>
                    </Group>

                    <Group gap={6} wrap="wrap">
                      <Button
                        size="compact-xs"
                        variant="light"
                        color={zeroCostStats.unresolvedCount > 0 ? 'orange' : 'blue'}
                        onClick={() => setZeroCostModalOpen(true)}
                      >
                        Список чеков ({data.zeroCostItems.length})
                      </Button>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        color="gray"
                        onClick={() => setSettingsDrawerOpen(true)}
                      >
                        Режим учёта
                      </Button>
                    </Group>
                  </Group>
                </Paper>
              )}

            {/* Блок P&L: Чистая операционная прибыль (Валовая маржа − Эквайринг − ФОТ − Расходы) */}
            {showCost && settings.widgets.showPnlBlock && pnlSummary && (
              <Paper
                p="md"
                style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
              >
                <Group justify="space-between" align="center" mb="sm" wrap="wrap" gap="xs">
                  <Group gap={8}>
                    <ThemeIcon size={28} radius="md" variant="light" color="teal">
                      <Calculator size={15} />
                    </ThemeIcon>
                    <Box>
                      <Title order={5}>Управленческий P&L и чистая прибыль</Title>
                      <Text size="xs" c="dimmed">
                        Валовая маржа за вычетом эквайринга, ФОТ и операционных расходов за период
                      </Text>
                    </Box>
                  </Group>

                  <Group gap={6} wrap="wrap">
                    <Button
                      size="compact-xs"
                      variant="light"
                      color="blue"
                      onClick={() => setSettingsDrawerOpen(true)}
                    >
                      Настроить эквайринг и OPEX
                    </Button>
                  </Group>
                </Group>

                {isLoading ? (
                  <Skeleton height={76} radius="md" />
                ) : (
                  <SimpleGrid cols={{ base: 1, sm: 2, lg: 5 }} spacing="xs">
                    <Paper
                      p="xs"
                      radius="md"
                      style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                    >
                      <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                        1. Валовая маржа
                      </Text>
                      <Text size="md" fw={800} c="teal.7" className="tabular-nums" mt={2}>
                        {formatMoney(pnlSummary.grossMarginRub)}
                      </Text>
                      <Text size="11px" c="dimmed" className="tabular-nums">
                        Рентабельность {(kpis.marginPct ?? 0).toFixed(1)}%
                      </Text>
                    </Paper>

                    <Paper
                      p="xs"
                      radius="md"
                      style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                    >
                      <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                        2. Эквайринг и СБП
                      </Text>
                      <Text size="md" fw={800} c="gray.8" className="tabular-nums" mt={2}>
                        −{formatMoney(pnlSummary.acquiringFeeRub)}
                      </Text>
                      <Text size="11px" c="dimmed" className="tabular-nums">
                        Карта {settings.cardAcquiringPct}% · СБП {settings.sbpAcquiringPct}%
                      </Text>
                    </Paper>

                    <Paper
                      p="xs"
                      radius="md"
                      style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                    >
                      <Group justify="space-between" align="center" wrap="nowrap">
                        <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                          3. Начисленный ФОТ
                        </Text>
                        <UnstyledButton
                          onClick={() => setActiveTab('payroll')}
                          style={{ fontSize: 10, color: '#2563EB', fontWeight: 600 }}
                        >
                          К ФОТ →
                        </UnstyledButton>
                      </Group>
                      <Text size="md" fw={800} c="gray.8" className="tabular-nums" mt={2}>
                        {settings.includePayrollInPnl
                          ? `−${formatMoney(pnlSummary.payrollRub)}`
                          : 'Не учитывается'}
                      </Text>
                      <Text size="11px" c="dimmed" className="tabular-nums">
                        {payrollState.rules.includeOwnerInPayroll
                          ? `С Владельцем (${livePayroll.totals.sellersCount} чел.)`
                          : `Без Владельца (${livePayroll.totals.sellersCount} чел.)`}
                      </Text>
                    </Paper>

                    <Paper
                      p="xs"
                      radius="md"
                      style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                    >
                      <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                        4. Расходы кассы и OPEX
                      </Text>
                      <Text size="md" fw={800} c="gray.8" className="tabular-nums" mt={2}>
                        −{formatMoney(pnlSummary.cashoutRub + pnlSummary.fixedOpexRub)}
                      </Text>
                      <Text size="11px" c="dimmed" className="tabular-nums">
                        Касса: {formatMoney(pnlSummary.cashoutRub)} · Пост.:{' '}
                        {formatMoney(pnlSummary.fixedOpexRub)}
                      </Text>
                    </Paper>

                    <Paper
                      p="xs"
                      radius="md"
                      style={{
                        backgroundColor:
                          pnlSummary.netProfitRub >= 0 ? '#F0FDF4' : '#FEF2F2',
                        border: `1px solid ${pnlSummary.netProfitRub >= 0 ? '#BBF7D0' : '#FECACA'}`,
                      }}
                    >
                      <Group justify="space-between" align="center" wrap="wrap" gap={4}>
                        <Text
                          size="10px"
                          c={pnlSummary.netProfitRub >= 0 ? 'teal.9' : 'red.9'}
                          tt="uppercase"
                          fw={800}
                          style={{ minWidth: 0 }}
                        >
                          5. Чистая прибыль
                        </Text>
                        <Badge
                          size="xs"
                          variant="filled"
                          color={pnlSummary.netProfitRub >= 0 ? 'teal' : 'red'}
                          className="tabular-nums"
                          style={{ flexShrink: 0 }}
                        >
                          {pnlSummary.netProfitPct.toFixed(1)}%
                        </Badge>
                      </Group>
                      <Text
                        size="lg"
                        fw={900}
                        c={pnlSummary.netProfitRub >= 0 ? 'teal.9' : 'red.8'}
                        className="tabular-nums"
                        mt={2}
                      >
                        {formatMoney(pnlSummary.netProfitRub)}
                      </Text>
                      <Text
                        size="11px"
                        c={pnlSummary.netProfitRub >= 0 ? 'teal.8' : 'red.7'}
                        className="tabular-nums"
                      >
                        На руки после всех статей
                      </Text>
                    </Paper>
                  </SimpleGrid>
                )}
              </Paper>
            )}

            {/* 3. Основной график — «Динамика выручки и маржи» (без провала кривой ниже 0 ₽) */}
            {settings.widgets.showDynamicsChart && (
              <Paper
                p="md"
                style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
              >
                <Group justify="space-between" align="center" mb="md" wrap="wrap" gap="xs">
                  <Box>
                    <Title order={5}>Динамика выручки и маржи</Title>
                    <Text size="xs" c="dimmed">
                      {chartMode === 'daily'
                        ? `Ежедневная чистая выручка (за вычетом возвратов)${showCost ? ' и валовая прибыль' : ''}`
                        : `Накопительный итог выручки${showCost ? ' и маржи' : ''} с начала периода`}
                    </Text>
                  </Box>
                  <Group gap="xs" wrap="wrap">
                    <SegmentedControl
                      size="xs"
                      value={chartMode}
                      onChange={(val) => setChartMode(val as ChartCumulativeMode)}
                      data={[
                        { value: 'daily', label: 'По дням' },
                        { value: 'cumulative', label: 'Накопительно' },
                      ]}
                    />
                    <Badge variant="light" color="blue" className="tabular-nums">
                      {ANALYTICS_PERIOD_LABELS[period]}
                    </Badge>
                  </Group>
                </Group>

                {isLoading ? (
                  <Skeleton height={300} radius="md" />
                ) : !data.hasSalesData ? (
                  <Paper
                    p="xl"
                    radius="md"
                    style={{
                      backgroundColor: '#F8FAFC',
                      border: '1px dashed #CBD5E1',
                      minHeight: 240,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Stack align="center" gap="xs" maw={400}>
                      <ThemeIcon size={44} radius="xl" variant="light" color="gray">
                        <BarChart3 size={22} />
                      </ThemeIcon>
                      <Text fw={700} size="sm" ta="center">
                        {activeSlicesCount > 0
                          ? 'По выбранным фильтрам срезов нет продаж за этот период'
                          : 'За выбранный период нет продаж'}
                      </Text>
                      <Text size="xs" c="dimmed" ta="center">
                        {activeSlicesCount > 0
                          ? `Активный фильтр: ${activeSlicesSummaryText}. Сбросьте срезы или расширьте диапазон дат.`
                          : period === 'prev_month'
                            ? 'В прошлом месяце продажи не проводились. Переключите период на «Текущий месяц» или «30 дней».'
                            : 'Переключите горизонт на «Текущий месяц» или «90 дней» для просмотра истории продаж.'}
                      </Text>
                      <Group gap="xs" wrap="wrap" justify="center">
                        {activeSlicesCount > 0 && (
                          <Button
                            size="xs"
                            variant="light"
                            color="indigo"
                            onClick={() => setSlices(DEFAULT_ANALYTICS_SLICE_FILTERS)}
                          >
                            Сбросить срезы
                          </Button>
                        )}
                        {period !== 'current_month' && (
                          <Button
                            size="xs"
                            variant="light"
                            color="blue"
                            onClick={() => setPeriod('current_month')}
                          >
                            Текущий месяц
                          </Button>
                        )}
                        {period !== '30d' && period !== '90d' && (
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => setPeriod('30d')}
                          >
                            За 30 дней
                          </Button>
                        )}
                        {locationId !== 'all' && (
                          <Button
                            size="xs"
                            variant="subtle"
                            color="gray"
                            onClick={() => setLocationId('all')}
                          >
                            Все точки
                          </Button>
                        )}
                      </Group>
                    </Stack>
                  </Paper>
                ) : (
                  <CrmErrorBoundary
                    compact
                    resetKey={`${period}:${locationId}:${chartMode}:${activeSlicesSummaryText}`}
                    sectionTitle="График динамики выручки"
                  >
                    <Box style={{ width: '100%', minWidth: 0 }}>
                      <AreaChart
                        h={300}
                        data={chartData}
                        dataKey="date"
                        series={areaSeries}
                        curveType="linear"
                        withLegend
                        withGradient
                        withDots={chartData.length <= 14}
                        gridAxis="xy"
                        tickLine="y"
                        xAxisProps={{
                          interval: xAxisTickInterval,
                        }}
                        yAxisProps={{
                          domain: [0, 'auto'],
                          width: isMobile ? 58 : 84,
                          tickFormatter: formatAxisRub,
                        }}
                        valueFormatter={formatTooltipRub}
                      />
                    </Box>
                  </CrmErrorBoundary>
                )}
              </Paper>
            )}

            {/* 4. Два графика в ряд: «Выручка по категориям» (DonutChart) и «Способы оплаты» (BarChart) */}
            {settings.widgets.showCategoriesAndPayments && (
              <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="sm">
                {/* Слева — «Выручка по категориям» (без обрезки Техника / Dyson) */}
                <Paper
                  p="md"
                  style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
                >
                  <Group justify="space-between" align="center" mb="md" wrap="wrap" gap="xs">
                    <Group gap={8}>
                      <ThemeIcon size={28} radius="md" variant="light" color="indigo">
                        <PieChartIcon size={15} />
                      </ThemeIcon>
                      <Box>
                        <Title order={5}>Выручка по категориям</Title>
                        <Text size="xs" c="dimmed">
                          Структура продаж и сервиса по направлениям
                        </Text>
                      </Box>
                    </Group>
                  </Group>

                  {isLoading ? (
                    <Skeleton height={220} radius="md" />
                  ) : data.categoriesBreakdown.length === 0 ? (
                    <Paper
                      p="lg"
                      radius="md"
                      style={{
                        backgroundColor: '#F8FAFC',
                        border: '1px dashed #CBD5E1',
                        minHeight: 210,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text size="xs" c="dimmed" ta="center">
                        Нет данных по категориям за выбранный период
                      </Text>
                    </Paper>
                  ) : (
                    <Group
                      align="center"
                      justify={isMobile ? 'center' : 'space-between'}
                      wrap="wrap"
                      gap="md"
                    >
                      <CrmErrorBoundary
                        compact
                        resetKey={`${period}:${locationId}:${activeSlicesSummaryText}`}
                        sectionTitle="Диаграмма категорий"
                      >
                        <Box style={{ display: 'flex', justifyContent: 'center', flex: '0 0 auto' }}>
                          <DonutChart
                            size={isMobile ? 168 : 186}
                            thickness={26}
                            paddingAngle={2}
                            data={data.categoriesBreakdown}
                            tooltipDataSource="segment"
                            chartLabel={formatAxisRub(kpis.revenue)}
                            valueFormatter={formatTooltipRub}
                          />
                        </Box>
                      </CrmErrorBoundary>

                      <Stack gap={8} style={{ flex: '1 1 240px', minWidth: 0 }}>
                        {data.categoriesBreakdown.map((cat) => (
                          <Group
                            key={cat.name}
                            justify="space-between"
                            align="center"
                            wrap="nowrap"
                            gap="xs"
                          >
                            <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: '1 1 auto' }}>
                              <ColorSwatch
                                size={12}
                                style={{ flexShrink: 0 }}
                                color={SWATCH_HEX_BY_MANTINE_COLOR[cat.color] || '#228BE6'}
                              />
                              <Text size="xs" fw={600} style={{ whiteSpace: 'normal', lineHeight: 1.25 }}>
                                {cat.name}
                              </Text>
                            </Group>
                            <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
                              <Badge size="xs" variant="light" color="gray" className="tabular-nums">
                                {cat.sharePct.toFixed(1)}%
                              </Badge>
                              <Text size="xs" fw={700} className="tabular-nums">
                                {formatMoney(cat.value)}
                              </Text>
                            </Group>
                          </Group>
                        ))}
                      </Stack>
                    </Group>
                  )}
                </Paper>

                {/* Справа — «Способы оплаты» (чистые поступления + эквайринг + ремонты) */}
                <Paper
                  p="md"
                  style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
                >
                  <Group justify="space-between" align="center" mb="md" wrap="wrap" gap="xs">
                    <Group gap={8}>
                      <ThemeIcon size={28} radius="md" variant="light" color="teal">
                        <CreditCard size={15} />
                      </ThemeIcon>
                      <Box>
                        <Title order={5}>Способы оплаты</Title>
                        <Text size="xs" c="dimmed">
                          Чистая выручка по каналам за вычетом возвратов (включая сервис)
                        </Text>
                      </Box>
                    </Group>
                  </Group>

                  {isLoading ? (
                    <Skeleton height={220} radius="md" />
                  ) : !hasPaymentActivity ? (
                    <Paper
                      p="lg"
                      radius="md"
                      style={{
                        backgroundColor: '#F8FAFC',
                        border: '1px dashed #CBD5E1',
                        minHeight: 210,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text size="xs" c="dimmed" ta="center">
                        Оплаты за выбранный период отсутствуют
                      </Text>
                    </Paper>
                  ) : (
                    <Stack gap="sm" style={{ minWidth: 0 }}>
                      <Box style={{ width: '100%', minWidth: 0 }}>
                        <CrmErrorBoundary
                          compact
                          resetKey={`${period}:${locationId}:${activeSlicesSummaryText}`}
                          sectionTitle="График способов оплаты"
                        >
                          <BarChart
                            h={200}
                            data={data.paymentsBreakdown}
                            dataKey="method"
                            series={[{ name: 'amount', label: 'Чистая сумма', color: 'blue.6' }]}
                            gridAxis="y"
                            tickLine="y"
                            maxBarWidth={48}
                            barProps={{ radius: [6, 6, 0, 0] }}
                            yAxisProps={{
                              domain: [0, 'auto'],
                              width: isMobile ? 58 : 84,
                              tickFormatter: formatAxisRub,
                            }}
                            valueFormatter={formatTooltipRub}
                          />
                        </CrmErrorBoundary>
                      </Box>

                      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing={6}>
                        {data.paymentsBreakdown.map((p) => (
                          <Paper
                            key={p.method}
                            p={6}
                            radius="sm"
                            style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                          >
                            <Text size="10px" c="dimmed" fw={600} className="tabular-nums">
                              {p.method} · {p.sharePct.toFixed(0)}%
                            </Text>
                            <Text size="xs" fw={700} className="tabular-nums" lineClamp={1}>
                              {formatMoney(p.amount)}
                            </Text>
                            {p.refundedAmount > 0 && (
                              <Text size="10px" c="red.7" className="tabular-nums">
                                возврат −{formatMoney(p.refundedAmount)}
                              </Text>
                            )}
                            {showCost && p.acquiringFee > 0 && (
                              <Text size="10px" c="dimmed" className="tabular-nums">
                                комиссия −{formatMoney(p.acquiringFee)}
                              </Text>
                            )}
                          </Paper>
                        ))}
                      </SimpleGrid>
                    </Stack>
                  )}
                </Paper>
              </SimpleGrid>
            )}

            {/* 5. Новый модуль: Топ товаров и услуг (ABC-анализ) */}
            {settings.widgets.showTopProductsAbc && (
              <Paper
                p="md"
                style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
              >
                <Group justify="space-between" align="center" mb="sm" wrap="wrap" gap="xs">
                  <Group gap={8}>
                    <ThemeIcon size={28} radius="md" variant="light" color="grape">
                      <Layers size={15} />
                    </ThemeIcon>
                    <Box>
                      <Title order={5}>Топ товаров и услуг · ABC-анализ</Title>
                      <Text size="xs" c="dimmed">
                        Класс A формирует 80% выручки, B — следующие 15%, C — оставшиеся 5%
                      </Text>
                    </Box>
                  </Group>

                  <Group gap="xs" wrap="wrap">
                    <SegmentedControl
                      size="xs"
                      value={abcClassFilter}
                      onChange={(val) => setAbcClassFilter(val as AbcClassFilter)}
                      data={[
                        { value: 'all', label: 'Все' },
                        { value: 'A', label: 'A (80%)' },
                        { value: 'B', label: 'B (15%)' },
                        { value: 'C', label: 'C (5%)' },
                      ]}
                    />
                    <SegmentedControl
                      size="xs"
                      value={abcSort}
                      onChange={(val) => setAbcSort(val as AbcSortMode)}
                      data={[
                        { value: 'revenue', label: 'По выручке' },
                        ...(showCost ? [{ value: 'margin', label: 'По марже' }] : []),
                        { value: 'qty', label: 'По шт.' },
                      ]}
                    />
                  </Group>
                </Group>

                {isLoading ? (
                  <Stack gap="xs">
                    <Skeleton height={36} radius="sm" />
                    <Skeleton height={36} radius="sm" />
                    <Skeleton height={36} radius="sm" />
                  </Stack>
                ) : filteredAbcRows.length === 0 ? (
                  <Paper
                    p="lg"
                    radius="md"
                    style={{ backgroundColor: '#F8FAFC', border: '1px dashed #CBD5E1' }}
                  >
                    <Text size="xs" c="dimmed" ta="center">
                      Нет проданных товаров для выбранного ABC-класса и периода
                    </Text>
                  </Paper>
                ) : (
                  <Box style={{ overflowX: 'auto', maxWidth: '100%' }}>
                    <Table verticalSpacing="xs" highlightOnHover style={{ minWidth: 580 }}>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th style={{ width: 64 }}>ABC</Table.Th>
                          <Table.Th>Модель / Услуга</Table.Th>
                          <Table.Th ta="right">Шт.</Table.Th>
                          <Table.Th ta="right">Выручка и доля</Table.Th>
                          {showCost && <Table.Th ta="right">Маржа</Table.Th>}
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {filteredAbcRows.map((row) => (
                          <Table.Tr key={row.key}>
                            <Table.Td>
                              <Badge
                                size="sm"
                                variant="light"
                                color={
                                  row.abcClass === 'A'
                                    ? 'teal'
                                    : row.abcClass === 'B'
                                      ? 'blue'
                                      : 'gray'
                                }
                              >
                                {row.abcClass}
                              </Badge>
                            </Table.Td>
                            <Table.Td style={{ minWidth: 200 }}>
                              <Group gap={6} wrap="wrap" align="center">
                                <Text size="xs" fw={600} lineClamp={1}>
                                  {row.name}
                                </Text>
                                {row.isUsed && (
                                  <Badge size="xs" variant="light" color="indigo">
                                    Б/У
                                  </Badge>
                                )}
                              </Group>
                              <Text size="10px" c="dimmed">
                                {row.category}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right" className="tabular-nums">
                              <Text size="xs" fw={600}>
                                {row.qty}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right" className="tabular-nums">
                              <Text size="xs" fw={700}>
                                {formatMoney(row.revenue)}
                              </Text>
                              <Text size="10px" c="dimmed">
                                {row.sharePct.toFixed(1)}% от оборота
                              </Text>
                            </Table.Td>
                            {showCost && (
                              <Table.Td ta="right" className="tabular-nums">
                                <Text
                                  size="xs"
                                  fw={700}
                                  c={(row.margin ?? 0) >= 0 ? 'teal.7' : 'red.7'}
                                >
                                  {formatMoney(row.margin ?? 0)}
                                </Text>
                                <Text size="10px" c="dimmed">
                                  {(row.marginPct ?? 0).toFixed(1)}%
                                </Text>
                              </Table.Td>
                            )}
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Box>
                )}
              </Paper>
            )}

            {/* 6. Нижний блок таблиц: «Рейтинг сотрудников» и «Требуют внимания (Dead Stock)» */}
            {settings.widgets.showSellersAndDeadStock && (
              <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="sm">
                {/* Слева — «Рейтинг сотрудников» (POS + Сервис со сквозной суммой) */}
                <Paper
                  p="md"
                  style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
                >
                  <Group justify="space-between" align="center" mb="sm" wrap="wrap" gap="xs">
                    <Group gap={8}>
                      <ThemeIcon size={28} radius="md" variant="light" color="blue">
                        <Trophy size={15} />
                      </ThemeIcon>
                      <Box>
                        <Title order={5}>Рейтинг сотрудников</Title>
                        <Text size="xs" c="dimmed">
                          Вклад в общую выручку (продажи POS + выданные ремонты)
                        </Text>
                      </Box>
                    </Group>
                    <Badge variant="light" color="gray" className="tabular-nums">
                      {data.sellersLeaderboard.length} чел.
                    </Badge>
                  </Group>

                  {isLoading ? (
                    <Stack gap="xs">
                      <Skeleton height={38} radius="sm" />
                      <Skeleton height={38} radius="sm" />
                      <Skeleton height={38} radius="sm" />
                    </Stack>
                  ) : data.sellersLeaderboard.length === 0 ? (
                    <Paper
                      p="lg"
                      radius="md"
                      style={{ backgroundColor: '#F8FAFC', border: '1px dashed #CBD5E1' }}
                    >
                      <Text size="xs" c="dimmed" ta="center">
                        За выбранный период нет проведённых продаж и ремонтов по сотрудникам
                      </Text>
                    </Paper>
                  ) : (
                    <Box style={{ overflowX: 'auto', maxWidth: '100%' }}>
                      <Table verticalSpacing="xs" highlightOnHover style={{ minWidth: 440 }}>
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th>Сотрудник и доля</Table.Th>
                            <Table.Th ta="right">Заказы</Table.Th>
                            <Table.Th ta="right">Ср. чек</Table.Th>
                            <Table.Th ta="right">Выручка</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {data.sellersLeaderboard.map((seller, idx) => (
                            <Table.Tr key={seller.staffId}>
                              <Table.Td style={{ minWidth: 165 }}>
                                <Group justify="space-between" gap={6} mb={4} wrap="nowrap">
                                  <Text size="xs" fw={600} lineClamp={1}>
                                    {idx + 1}. {seller.name}
                                  </Text>
                                  <Text size="11px" c="dimmed" className="tabular-nums">
                                    {seller.sharePct.toFixed(1)}%
                                  </Text>
                                </Group>
                                <Progress
                                  size="xs"
                                  radius="xl"
                                  color={idx === 0 ? 'blue' : 'teal'}
                                  value={Math.min(100, Math.max(2, seller.sharePct))}
                                />
                              </Table.Td>
                              <Table.Td ta="right" className="tabular-nums">
                                <Text size="xs" fw={600}>
                                  {seller.receiptsCount}
                                </Text>
                                {seller.repairsCount > 0 && (
                                  <Text size="10px" c="dimmed">
                                    {seller.posReceiptsCount} ч. · {seller.repairsCount} рем.
                                  </Text>
                                )}
                              </Table.Td>
                              <Table.Td ta="right" className="tabular-nums">
                                <Text size="xs" c="dimmed">
                                  {formatMoney(seller.averageCheck)}
                                </Text>
                              </Table.Td>
                              <Table.Td ta="right" className="tabular-nums">
                                <Text size="xs" fw={700}>
                                  {formatMoney(seller.revenue)}
                                </Text>
                                {showCost && seller.margin != null && (
                                  <Text size="10px" c="teal.7" className="tabular-nums">
                                    маржа {formatMoney(seller.margin)}
                                  </Text>
                                )}
                              </Table.Td>
                            </Table.Tr>
                          ))}
                        </Table.Tbody>
                      </Table>
                    </Box>
                  )}
                </Paper>

                {/* Справа — «Требуют внимания (Dead Stock)» */}
                <Paper
                  p="md"
                  style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
                >
                  <Group justify="space-between" align="center" mb="sm" wrap="wrap" gap="xs">
                    <Group gap={8}>
                      <ThemeIcon
                        size={28}
                        radius="md"
                        variant="light"
                        color={data.topDeadStock.length > 0 ? 'orange' : 'teal'}
                      >
                        {data.topDeadStock.length > 0 ? (
                          <AlertTriangle size={15} />
                        ) : (
                          <PackageCheck size={15} />
                        )}
                      </ThemeIcon>
                      <Box>
                        <Title order={5}>Требуют внимания (Dead Stock)</Title>
                        <Text size="xs" c="dimmed">
                          Топ-10 залежавшихся позиций на складе ({kpis.deadStockWarnDays}+ дн.)
                        </Text>
                      </Box>
                    </Group>

                    <Button
                      size="compact-xs"
                      variant="light"
                      color="orange"
                      onClick={() => onNavigateToDeadStock(locationId)}
                    >
                      Весь неликвид →
                    </Button>
                  </Group>

                  {isLoading ? (
                    <Stack gap="xs">
                      <Skeleton height={38} radius="sm" />
                      <Skeleton height={38} radius="sm" />
                      <Skeleton height={38} radius="sm" />
                    </Stack>
                  ) : data.topDeadStock.length === 0 ? (
                    <Paper
                      p="lg"
                      radius="md"
                      style={{ backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0' }}
                    >
                      <Stack align="center" gap={4}>
                        <Text size="sm" fw={700} c="teal.9">
                          Неликвидных остатков ({kpis.deadStockWarnDays}+ дн.) не обнаружено
                        </Text>
                        <Text size="xs" c="teal.8" ta="center">
                          Все товары на выбранном складе поступили менее {kpis.deadStockWarnDays}{' '}
                          дней назад.
                        </Text>
                      </Stack>
                    </Paper>
                  ) : (
                    <Box style={{ overflowX: 'auto', maxWidth: '100%' }}>
                      <Table verticalSpacing="xs" highlightOnHover style={{ minWidth: 440 }}>
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th>Модель и IMEI / S/N</Table.Th>
                            <Table.Th>Точка</Table.Th>
                            <Table.Th ta="center">Срок</Table.Th>
                            <Table.Th ta="right">Цена</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {data.topDeadStock.map((item) => (
                            <Table.Tr key={item.rowId}>
                              <Table.Td style={{ maxWidth: 210 }}>
                                <Text size="xs" fw={600} lineClamp={1}>
                                  {item.model}
                                </Text>
                                <Text size="10px" c="dimmed" className="mono-imei" lineClamp={1}>
                                  {item.codeDisplay}
                                </Text>
                              </Table.Td>
                              <Table.Td>
                                <Text size="xs" c="dimmed" lineClamp={1}>
                                  {item.pointName}
                                </Text>
                              </Table.Td>
                              <Table.Td ta="center">
                                <Badge
                                  size="sm"
                                  variant="light"
                                  color={item.ageStatus === 'dead' ? 'red' : 'orange'}
                                  className="tabular-nums"
                                >
                                  {item.days} дн.
                                </Badge>
                              </Table.Td>
                              <Table.Td ta="right" className="tabular-nums">
                                <Text size="xs" fw={700}>
                                  {formatMoney(item.price)}
                                </Text>
                              </Table.Td>
                            </Table.Tr>
                          ))}
                        </Table.Tbody>
                      </Table>
                    </Box>
                  )}
                </Paper>
              </SimpleGrid>
            )}
          </Stack>
        )}

        {/* Правый Drawer «Гибкие настройки аналитики» (синхронизируется в облаке) */}
        <Drawer
          opened={settingsDrawerOpen}
          onClose={() => setSettingsDrawerOpen(false)}
          position="right"
          size={isMobile ? '100%' : 500}
          padding="md"
          title={
            <Group gap="xs">
              <ThemeIcon size={28} radius="md" variant="light" color="blue">
                <SlidersHorizontal size={15} />
              </ThemeIcon>
              <Box>
                <Text fw={700} size="sm">
                  Гибкие настройки аналитики
                </Text>
                <Text size="11px" c="dimmed">
                  Синхронизируются между устройствами в облаке
                </Text>
              </Box>
            </Group>
          }
        >
          <Stack gap="md" pb="xl">
            {/* Секция 1: Планы и сравнение периодов */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={8}>
                Планы и динамика (Δ%)
              </Text>
              <Stack gap="xs">
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                  <NumberInput
                    size="xs"
                    label="Месячный план выручки (₽)"
                    description="0 — скрыть шкалу плана"
                    min={0}
                    max={500000000}
                    step={50000}
                    thousandSeparator=" "
                    suffix=" ₽"
                    value={settings.monthlyRevenueTargetRub}
                    onChange={(val) => {
                      const num = typeof val === 'number' ? val : Number(val) || 0;
                      updateSettingsLive((prev) => ({
                        ...prev,
                        monthlyRevenueTargetRub: Math.max(0, num),
                      }));
                    }}
                  />
                  <NumberInput
                    size="xs"
                    label="Целевая валовая маржа (%)"
                    description="Порог зелёного индикатора"
                    min={0}
                    max={100}
                    step={1}
                    suffix="%"
                    value={settings.targetMarginPct}
                    onChange={(val) => {
                      const num = typeof val === 'number' ? val : Number(val) || 0;
                      updateSettingsLive((prev) => ({
                        ...prev,
                        targetMarginPct: Math.max(0, Math.min(100, num)),
                      }));
                    }}
                  />
                </SimpleGrid>

                <Switch
                  size="xs"
                  color="blue"
                  checked={settings.compareWithPrevPeriod}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettingsLive((prev) => ({
                      ...prev,
                      compareWithPrevPeriod: checked,
                    }));
                  }}
                  label="Показывать сравнение Δ% с предыдущим периодом"
                />
              </Stack>
            </Paper>

            {/* Секция 2: Режим себестоимости при 0 ₽ в чеке */}
            {showCost && (
              <Paper
                p="sm"
                radius="md"
                style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
              >
                <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={6}>
                  Учёт товаров с нулевой закупкой (0 ₽ в чеке)
                </Text>
                <Select
                  size="xs"
                  allowDeselect={false}
                  value={settings.zeroCostMode}
                  onChange={(val) => {
                    if (!val) return;
                    updateSettingsLive((prev) => ({
                      ...prev,
                      zeroCostMode: val as ZeroCostMode,
                    }));
                  }}
                  data={[
                    {
                      value: 'auto_fallback',
                      label: ZERO_COST_MODE_LABELS.auto_fallback,
                    },
                    {
                      value: 'strict_exclude',
                      label: ZERO_COST_MODE_LABELS.strict_exclude,
                    },
                    {
                      value: 'as_is_zero',
                      label: ZERO_COST_MODE_LABELS.as_is_zero,
                    },
                  ]}
                />
                <Text size="11px" c="dimmed" mt={6}>
                  При «Автоподхвате» система берёт реальную закупку из карточки товара или серийного
                  IMEI на складе, если в момент продажи закупка в чеке была равна 0 ₽.
                </Text>
              </Paper>
            )}

            {/* Секция 3: Эквайринг и статьи расходов P&L */}
            {showCost && (
              <Paper
                p="sm"
                radius="md"
                style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
              >
                <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={8}>
                  Эквайринг и операционные расходы (P&L)
                </Text>
                <Stack gap="xs">
                  <SimpleGrid cols={2} spacing="xs">
                    <NumberInput
                      size="xs"
                      label="Эквайринг по картам (%)"
                      min={0}
                      max={30}
                      step={0.1}
                      decimalScale={2}
                      suffix="%"
                      value={settings.cardAcquiringPct}
                      onChange={(val) => {
                        const num = typeof val === 'number' ? val : Number(val) || 0;
                        updateSettingsLive((prev) => ({
                          ...prev,
                          cardAcquiringPct: Math.max(0, Math.min(30, num)),
                        }));
                      }}
                    />
                    <NumberInput
                      size="xs"
                      label="Комиссия СБП / QR (%)"
                      min={0}
                      max={30}
                      step={0.1}
                      decimalScale={2}
                      suffix="%"
                      value={settings.sbpAcquiringPct}
                      onChange={(val) => {
                        const num = typeof val === 'number' ? val : Number(val) || 0;
                        updateSettingsLive((prev) => ({
                          ...prev,
                          sbpAcquiringPct: Math.max(0, Math.min(30, num)),
                        }));
                      }}
                    />
                  </SimpleGrid>

                  <Switch
                    size="xs"
                    color="teal"
                    checked={settings.includePayrollInPnl}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      updateSettingsLive((prev) => ({
                        ...prev,
                        includePayrollInPnl: checked,
                      }));
                    }}
                    label="Вычитать начисленный ФОТ из чистой прибыли"
                  />

                  <Switch
                    size="xs"
                    color="teal"
                    checked={settings.includeCashoutInPnl}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      updateSettingsLive((prev) => ({
                        ...prev,
                        includeCashoutInPnl: checked,
                      }));
                    }}
                    label="Вычитать кассовые расходы (изъятия на хознужды)"
                  />

                  <Divider my={4} label="Постоянные расходы в месяц (OPEX)" labelPosition="left" />

                  <Group gap={6} wrap="wrap">
                    {EXPENSE_PRESETS.map((pr) => (
                      <Button
                        key={pr.name}
                        size="compact-xs"
                        variant="default"
                        leftSection={<Plus size={11} />}
                        onClick={() => handleAddFixedExpense(pr.name, pr.amount)}
                      >
                        {pr.name}
                      </Button>
                    ))}
                  </Group>

                  {settings.fixedMonthlyExpenses.length > 0 && (
                    <Stack gap={6}>
                      {settings.fixedMonthlyExpenses.map((exp) => (
                        <Paper
                          key={exp.id}
                          p={6}
                          radius="sm"
                          style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                        >
                          <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                            <Switch
                              size="xs"
                              color="teal"
                              checked={exp.enabled}
                              onChange={(e) => {
                                const checked = e.currentTarget.checked;
                                updateSettingsLive((prev) => ({
                                  ...prev,
                                  fixedMonthlyExpenses: prev.fixedMonthlyExpenses.map((item) =>
                                    item.id === exp.id ? { ...item, enabled: checked } : item,
                                  ),
                                }));
                              }}
                              label={exp.name}
                              style={{ flex: '1 1 auto', minWidth: 0 }}
                            />
                            <NumberInput
                              size="xs"
                              min={0}
                              max={50000000}
                              step={1000}
                              thousandSeparator=" "
                              suffix=" ₽"
                              value={exp.monthlyAmountRub}
                              onChange={(val) => {
                                const num = typeof val === 'number' ? val : Number(val) || 0;
                                updateSettingsLive((prev) => ({
                                  ...prev,
                                  fixedMonthlyExpenses: prev.fixedMonthlyExpenses.map((item) =>
                                    item.id === exp.id
                                      ? { ...item, monthlyAmountRub: Math.max(0, num) }
                                      : item,
                                  ),
                                }));
                              }}
                              style={{ width: 125, flexShrink: 0 }}
                            />
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color="red"
                              aria-label={`Удалить статью ${exp.name}`}
                              onClick={() =>
                                updateSettingsLive((prev) => ({
                                  ...prev,
                                  fixedMonthlyExpenses: prev.fixedMonthlyExpenses.filter(
                                    (item) => item.id !== exp.id,
                                  ),
                                }))
                              }
                            >
                              <Trash2 size={13} />
                            </ActionIcon>
                          </Group>
                        </Paper>
                      ))}
                    </Stack>
                  )}

                  <Group gap="xs" align="flex-end" wrap="nowrap">
                    <TextInput
                      size="xs"
                      placeholder="Своя статья (напр. Охрана)"
                      value={newExpenseName}
                      onChange={(e) => setNewExpenseName(e.currentTarget.value)}
                      style={{ flex: '1 1 auto' }}
                    />
                    <NumberInput
                      size="xs"
                      placeholder="Сумма/мес"
                      min={0}
                      step={1000}
                      thousandSeparator=" "
                      suffix=" ₽"
                      value={newExpenseAmount || ''}
                      onChange={(val) =>
                        setNewExpenseAmount(typeof val === 'number' ? val : Number(val) || 0)
                      }
                      style={{ width: 120 }}
                    />
                    <Button
                      size="xs"
                      variant="light"
                      color="blue"
                      disabled={!newExpenseName.trim() || newExpenseAmount <= 0}
                      onClick={() => handleAddFixedExpense()}
                    >
                      Добавить
                    </Button>
                  </Group>
                </Stack>
              </Paper>
            )}

            {/* Секция 4: Пороги залежавшегося товара (Dead Stock) */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
            >
              <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={8}>
                Пороги неликвида (Dead Stock)
              </Text>
              <SimpleGrid cols={2} spacing="xs">
                <NumberInput
                  size="xs"
                  label="Внимание (дней)"
                  min={3}
                  max={365}
                  step={5}
                  suffix=" дн."
                  value={settings.deadStockWarnDays}
                  onChange={(val) => {
                    const num = typeof val === 'number' ? val : Number(val) || 30;
                    updateSettingsLive((prev) => ({
                      ...prev,
                      deadStockWarnDays: Math.max(3, num),
                      deadStockCritDays: Math.max(num + 5, prev.deadStockCritDays),
                    }));
                  }}
                />
                <NumberInput
                  size="xs"
                  label="Критично (дней)"
                  min={7}
                  max={730}
                  step={5}
                  suffix=" дн."
                  value={settings.deadStockCritDays}
                  onChange={(val) => {
                    const num = typeof val === 'number' ? val : Number(val) || 60;
                    updateSettingsLive((prev) => ({
                      ...prev,
                      deadStockCritDays: Math.max(prev.deadStockWarnDays + 1, num),
                    }));
                  }}
                />
              </SimpleGrid>
            </Paper>

            {/* Секция 5: Конструктор блоков дашборда */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={8}>
                Отображаемые блоки на экране
              </Text>
              <Stack gap="xs">
                {showCost && (
                  <Switch
                    size="xs"
                    checked={settings.widgets.showPnlBlock}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      updateSettingsLive((prev) => ({
                        ...prev,
                        widgets: { ...prev.widgets, showPnlBlock: checked },
                      }));
                    }}
                    label="Управленческий P&L и чистая прибыль"
                  />
                )}
                <Switch
                  size="xs"
                  checked={settings.widgets.showDynamicsChart}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettingsLive((prev) => ({
                      ...prev,
                      widgets: { ...prev.widgets, showDynamicsChart: checked },
                    }));
                  }}
                  label="График динамики выручки и маржи"
                />
                <Switch
                  size="xs"
                  checked={settings.widgets.showCategoriesAndPayments}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettingsLive((prev) => ({
                      ...prev,
                      widgets: { ...prev.widgets, showCategoriesAndPayments: checked },
                    }));
                  }}
                  label="Категории продаж и способы оплаты"
                />
                <Switch
                  size="xs"
                  checked={settings.widgets.showTopProductsAbc}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettingsLive((prev) => ({
                      ...prev,
                      widgets: { ...prev.widgets, showTopProductsAbc: checked },
                    }));
                  }}
                  label="Топ товаров и услуг (ABC-анализ)"
                />
                <Switch
                  size="xs"
                  checked={settings.widgets.showSellersAndDeadStock}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateSettingsLive((prev) => ({
                      ...prev,
                      widgets: { ...prev.widgets, showSellersAndDeadStock: checked },
                    }));
                  }}
                  label="Рейтинг сотрудников и Dead Stock"
                />
                {showCost && (
                  <Switch
                    size="xs"
                    checked={settings.widgets.showZeroCostAlert}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      updateSettingsLive((prev) => ({
                        ...prev,
                        widgets: { ...prev.widgets, showZeroCostAlert: checked },
                      }));
                    }}
                    label="Индикатор контроля нулевой себестоимости"
                  />
                )}
              </Stack>
            </Paper>

            <Group justify="space-between" wrap="wrap" gap="xs">
              <Button
                size="xs"
                variant="default"
                leftSection={<RotateCcw size={14} />}
                onClick={() => {
                  updateSettingsLive(() => createDefaultAnalyticsSettings());
                  notifications.show({
                    color: 'blue',
                    title: 'Настройки аналитики сброшены',
                    message: 'Восстановлены стандартные параметры дашборда',
                  });
                }}
              >
                Сбросить по умолчанию
              </Button>
              <Button
                size="xs"
                color="blue"
                onClick={() => setSettingsDrawerOpen(false)}
              >
                Готово
              </Button>
            </Group>
          </Stack>
        </Drawer>

        {/* Модалка со списком продаж с 0 ₽ закупки в чеке */}
        <Modal
          closeOnClickOutside={false}
          opened={zeroCostModalOpen}
          onClose={() => setZeroCostModalOpen(false)}
          fullScreen={isMobile}
          size="lg"
          title={
            <Group gap="xs">
              <ThemeIcon size={28} radius="md" variant="light" color="orange">
                <AlertTriangle size={15} />
              </ThemeIcon>
              <Text fw={700} size="sm">
                Позиции с нулевой себестоимостью в чеке ({data.zeroCostItems.length})
              </Text>
            </Group>
          }
        >
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              Текущий режим: <b>{ZERO_COST_MODE_LABELS[settings.zeroCostMode]}</b>. Если у товара на
              складе заполнена закупочная цена, система подхватывает её автоматически.
            </Text>
            <Box style={{ overflowX: 'auto', maxWidth: '100%' }}>
              <Table verticalSpacing="xs" highlightOnHover style={{ minWidth: 520 }}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Чек и дата</Table.Th>
                    <Table.Th>Товар</Table.Th>
                    <Table.Th ta="right">Выручка</Table.Th>
                    <Table.Th ta="right">Применённая закупка</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.zeroCostItems.map((zc) => (
                    <Table.Tr key={zc.id}>
                      <Table.Td>
                        <Text size="xs" fw={700} className="tabular-nums">
                          №{zc.saleNum}
                        </Text>
                        <Text size="10px" c="dimmed" className="tabular-nums">
                          {formatDateTime(zc.createdAt)} · {zc.sellerName}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" fw={600} lineClamp={1}>
                          {zc.itemName} ({zc.qty} шт.)
                        </Text>
                        {zc.serial && (
                          <Text size="10px" c="dimmed" className="mono-imei">
                            {zc.serial}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td ta="right" className="tabular-nums">
                        <Text size="xs" fw={700}>
                          {formatMoney(zc.revenueRub)}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right" className="tabular-nums">
                        {zc.status === 'recovered_from_stock' &&
                        zc.recoveredUnitCostRub != null ? (
                          <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                            Со склада: {formatMoney(zc.recoveredUnitCostRub * zc.qty)}
                          </Badge>
                        ) : zc.status === 'excluded_from_margin' ? (
                          <Badge size="xs" color="blue" variant="light">
                            Маржа = 0 ₽ (исключена)
                          </Badge>
                        ) : (
                          <Badge size="xs" color="orange" variant="light">
                            0 ₽ (маржа 100%)
                          </Badge>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Box>
          </Stack>
        </Modal>
      </Stack>
    </RequirePermission>
  );
}

export default AnalyticsPage;
