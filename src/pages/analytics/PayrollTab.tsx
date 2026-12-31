import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Drawer,
  Group,
  Modal,
  NumberInput,
  Paper,
  Progress,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Table,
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
  Award,
  Briefcase,
  CalendarCheck,
  Check,
  ChevronRight,
  Coins,
  FileSpreadsheet,
  Pencil,
  Percent,
  Receipt,
  RotateCcw,
  SlidersHorizontal,
  Target,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  ANALYTICS_PERIOD_LABELS,
  type AnalyticsPayrollSourceData,
  type AnalyticsPeriod,
} from '../../api/analytics';
import type { StaffProfile } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import {
  formatReceiptsCountRu,
  formatRepairsCountRu,
  formatShiftsCountRu,
} from '../../services/analytics/analyticsSettings';
import {
  calculatePayroll,
  type SellerPayrollSummary,
} from '../../services/analytics/calculatePayroll';
import {
  COMMISSION_MODE_LABELS,
  createDefaultPayrollRules,
  formatCategoryRuleBadge,
  getPeriodAdjustmentsMap,
  loadStoredPayrollState,
  PAYROLL_CATEGORY_ORDER,
  PAYROLL_STORAGE_KEY,
  PAYROLL_UPDATED_EVENT,
  saveStoredPayrollState,
  upsertPeriodAdjustment,
  type CommissionMode,
  type PayrollCategoryKey,
  type PayrollRulesConfig,
  type StaffPayrollOverride,
  type StoredPayrollStateV1,
} from '../../services/analytics/payrollRules';
import { useResponsive } from '../../hooks/useResponsive';
import { exportPayrollToExcel } from '../../utils/excelExport';
import { formatDateTime, formatMoney } from '../../utils/format';

export interface PayrollTabProps {
  staff: StaffProfile;
  period: AnalyticsPeriod;
  onChangePeriod: (next: AnalyticsPeriod) => void;
  locationLabel: string;
  storeNetRevenue: number;
  payrollSource: AnalyticsPayrollSourceData;
  isLoading: boolean;
}

interface AdjustmentDraft {
  sellerId: string;
  sellerName: string;
  baseBeforeAdjustments: number;
  planBonus: number;
  bonus: number;
  penalty: number;
  comment: string;
}

const MODE_SELECT_DATA: Array<{ value: CommissionMode; label: string }> = [
  { value: 'percent_revenue', label: COMMISSION_MODE_LABELS.percent_revenue },
  { value: 'percent_margin', label: COMMISSION_MODE_LABELS.percent_margin },
  { value: 'fixed_per_unit', label: COMMISSION_MODE_LABELS.fixed_per_unit },
];

const CATEGORY_BADGE_COLORS: Record<PayrollCategoryKey, string> = {
  new_devices: 'blue',
  used_devices: 'indigo',
  accessories: 'teal',
  services: 'grape',
  repairs: 'orange',
};

export function PayrollTab({
  staff,
  period,
  onChangePeriod,
  locationLabel,
  storeNetRevenue,
  payrollSource,
  isLoading,
}: PayrollTabProps) {
  const { isMobile, drawerSize } = useResponsive();
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;

  const [storedState, setStoredState] = useState<StoredPayrollStateV1>(() =>
    loadStoredPayrollState(),
  );
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [selectedSellerId, setSelectedSellerId] = useState<string | null>(null);
  const [adjustmentDraft, setAdjustmentDraft] = useState<AdjustmentDraft | null>(null);
  const [exportingXlsx, setExportingXlsx] = useState(false);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PAYROLL_STORAGE_KEY) {
        setStoredState(loadStoredPayrollState());
      }
    };
    const onCustomSync = () => {
      setStoredState(loadStoredPayrollState());
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(PAYROLL_UPDATED_EVENT, onCustomSync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(PAYROLL_UPDATED_EVENT, onCustomSync);
    };
  }, []);

  const persistState = useCallback(
    (updater: (prev: StoredPayrollStateV1) => StoredPayrollStateV1) => {
      setStoredState((prev) => {
        const next = updater(prev);
        saveStoredPayrollState(next);
        return next;
      });
    },
    [],
  );

  const updateRulesLive = useCallback(
    (patcher: (prevRules: PayrollRulesConfig) => PayrollRulesConfig) => {
      persistState((prev) => ({
        ...prev,
        rules: patcher(prev.rules),
      }));
    },
    [persistState],
  );

  const updateStaffOverrideLive = useCallback(
    (
      targetStaffId: string,
      patch: Partial<StaffPayrollOverride>,
    ) => {
      updateRulesLive((prev) => {
        const existing: StaffPayrollOverride = prev.staffOverrides[targetStaffId] ?? {
          customShiftFixRate: null,
          commissionMultiplierPct: 100,
          excludedFromPayroll: false,
        };
        const merged: StaffPayrollOverride = {
          ...existing,
          ...patch,
        };
        const nextMap = { ...prev.staffOverrides };
        const hasCatOv =
          merged.categoryOverrides && Object.keys(merged.categoryOverrides).length > 0;
        if (
          merged.customShiftFixRate === null &&
          merged.commissionMultiplierPct === 100 &&
          !merged.excludedFromPayroll &&
          !hasCatOv &&
          (merged.customRepairSellerPercent === null ||
            merged.customRepairSellerPercent === undefined)
        ) {
          delete nextMap[targetStaffId];
        } else {
          nextMap[targetStaffId] = merged;
        }
        return {
          ...prev,
          staffOverrides: nextMap,
        };
      });
    },
    [updateRulesLive],
  );

  const handleResetDefaultRules = () => {
    persistState((prev) => ({
      ...prev,
      rules: createDefaultPayrollRules(),
    }));
    notifications.show({
      color: 'blue',
      title: 'Ставки сброшены к стандарту',
      message: 'Применены базовые правила мотивации магазина техники',
    });
  };

  const periodAdjustments = useMemo(
    () => getPeriodAdjustmentsMap(storedState.adjustments, payrollSource.periodKey),
    [storedState.adjustments, payrollSource.periodKey],
  );

  const payroll = useMemo(
    () =>
      calculatePayroll({
        receipts: payrollSource.receipts,
        shifts: payrollSource.shifts,
        rules: storedState.rules,
        adjustments: periodAdjustments,
        periodKey: payrollSource.periodKey,
        daysCount: payrollSource.daysCount,
        storeNetRevenueOverride: storeNetRevenue,
        coveredRetailShiftDaysBySeller: payrollSource.coveredRetailShiftDaysBySeller,
      }),
    [
      payrollSource.receipts,
      payrollSource.shifts,
      payrollSource.periodKey,
      payrollSource.daysCount,
      payrollSource.coveredRetailShiftDaysBySeller,
      storedState.rules,
      periodAdjustments,
      storeNetRevenue,
    ],
  );

  const selectedSeller = useMemo<SellerPayrollSummary | null>(() => {
    if (!selectedSellerId) return null;
    return payroll.sellers.find((s) => s.sellerId === selectedSellerId) ?? null;
  }, [payroll.sellers, selectedSellerId]);

  const openAdjustmentEditor = (seller: SellerPayrollSummary) => {
    const baseBeforeAdj =
      seller.shiftPay +
      seller.totalCommission -
      seller.refundDeduction +
      seller.planBonus;
    setAdjustmentDraft({
      sellerId: seller.sellerId,
      sellerName: seller.sellerName,
      baseBeforeAdjustments: baseBeforeAdj,
      planBonus: seller.planBonus,
      bonus: seller.manualBonus,
      penalty: seller.penalty,
      comment:
        seller.planBonus > 0
          ? seller.adjustmentComment
              .replace(' · +План точки', '')
              .replace('Автопремия за план точки', '')
          : seller.adjustmentComment,
    });
  };

  const handleSaveAdjustment = () => {
    if (!adjustmentDraft) return;
    persistState((prev) =>
      upsertPeriodAdjustment(prev, {
        sellerId: adjustmentDraft.sellerId,
        periodKey: payrollSource.periodKey,
        bonus: adjustmentDraft.bonus,
        penalty: adjustmentDraft.penalty,
        comment: adjustmentDraft.comment,
      }),
    );
    notifications.show({
      color: 'teal',
      title: 'Корректировка сохранена',
      message: `${adjustmentDraft.sellerName} · ${ANALYTICS_PERIOD_LABELS[period]}`,
    });
    setAdjustmentDraft(null);
  };

  const handleClearAdjustment = () => {
    if (!adjustmentDraft) return;
    persistState((prev) =>
      upsertPeriodAdjustment(prev, {
        sellerId: adjustmentDraft.sellerId,
        periodKey: payrollSource.periodKey,
        bonus: 0,
        penalty: 0,
        comment: '',
      }),
    );
    setAdjustmentDraft(null);
  };

  const handleExportPayroll = async () => {
    setExportingXlsx(true);
    try {
      await exportPayrollToExcel({
        periodLabel: ANALYTICS_PERIOD_LABELS[period],
        rangeLabel: payrollSource.rangeLabel,
        locationLabel,
        canViewCostPrice: showCost,
        rules: storedState.rules,
        payroll,
      });
      notifications.show({
        color: 'teal',
        title: 'Расчётная ведомость выгружена (.xlsx)',
        message: `2 листа («Ведомость к выплате» + «Детализация продаж») · ${ANALYTICS_PERIOD_LABELS[period]}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка выгрузки ведомости',
        message: err instanceof Error ? err.message : 'Не удалось сформировать .xlsx файл',
      });
    } finally {
      setExportingXlsx(false);
    }
  };

  const hasMarginModeWithoutCostAccess = useMemo(
    () =>
      !showCost &&
      PAYROLL_CATEGORY_ORDER.some(
        (key) => storedState.rules.categories[key].mode === 'percent_margin',
      ),
    [showCost, storedState.rules.categories],
  );

  if (!perms.canViewAnalytics) {
    return null;
  }

  const { rules } = storedState;
  const { totals, planStatus } = payroll;
  const customOverridesCount = Object.keys(rules.staffOverrides).length;

  const shareBadgeColor =
    totals.payrollSharePct <= 0
      ? 'gray'
      : totals.payrollSharePct <= 12
        ? 'teal'
        : totals.payrollSharePct <= 20
          ? 'blue'
          : 'orange';

  const shareBadgeText =
    totals.payrollSharePct <= 0
      ? '0% от выручки'
      : totals.payrollSharePct <= 12
        ? 'Оптимально'
        : totals.payrollSharePct <= 20
          ? 'В норме'
          : 'Повышенная доля';

  return (
    <RequirePermission permission="canViewAnalytics">
      <Stack gap="md" style={{ minWidth: 0, maxWidth: '100%' }}>
        {/* 1. Панель управления расчётом зарплаты */}
        <Paper
          p="md"
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            minWidth: 0,
          }}
        >
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Stack gap={6} style={{ minWidth: 0, flex: '1 1 260px' }}>
              <Group gap="xs" wrap="wrap" align="center">
                <Title order={5} lh={1.25}>
                  Расчёт зарплаты и мотивации сотрудников
                </Title>
                <Badge variant="light" color="blue" className="tabular-nums">
                  {payrollSource.rangeLabel}
                </Badge>
                {totals.excludedSellersCount > 0 && (
                  <Badge variant="light" color="gray" className="tabular-nums">
                    Скрыто из ФОТ: {totals.excludedSellersCount} чел.
                  </Badge>
                )}
              </Group>

              <Group gap={6} wrap="wrap" align="center">
                <Badge size="xs" variant="outline" color="gray" className="tabular-nums">
                  Выход: {formatMoney(rules.shiftFixRate)}
                </Badge>
                <Badge
                  size="xs"
                  variant="light"
                  color={rules.deductRefunds ? 'teal' : 'gray'}
                >
                  Возвраты: {rules.deductRefunds ? 'вычитаются' : 'не вычитаются'}
                </Badge>
                <Badge size="xs" variant="light" color="indigo" className="tabular-nums">
                  Новые: {formatCategoryRuleBadge(rules.categories.new_devices)}
                </Badge>
                <Badge size="xs" variant="light" color="teal" className="tabular-nums">
                  Акс.: {formatCategoryRuleBadge(rules.categories.accessories)}
                </Badge>
                {customOverridesCount > 0 && (
                  <Badge size="xs" variant="light" color="grape" className="tabular-nums">
                    Индив. ставки: {customOverridesCount}
                  </Badge>
                )}
              </Group>
            </Stack>

            <Group
              gap="xs"
              wrap="wrap"
              align="center"
              style={{ width: isMobile ? '100%' : 'auto', minWidth: 0 }}
            >
              <Paper
                px="xs"
                py={6}
                radius="md"
                style={{
                  backgroundColor: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                <Switch
                  size="xs"
                  color="blue"
                  checked={rules.includeOwnerInPayroll}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    updateRulesLive((prev) => ({
                      ...prev,
                      includeOwnerInPayroll: checked,
                    }));
                  }}
                  label="Владелец в ФОТ"
                  aria-label="Учитывать Владельца в ФОТ"
                />
              </Paper>

              {period !== 'current_month' && period !== 'prev_month' && (
                <Group gap={6} wrap="wrap" style={{ width: isMobile ? '100%' : 'auto' }}>
                  <Button
                    size="xs"
                    variant="default"
                    color="blue"
                    className="crm-touch-btn"
                    style={{ flex: isMobile ? '1 1 130px' : undefined }}
                    onClick={() => onChangePeriod('current_month')}
                  >
                    Текущий месяц
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    color="blue"
                    className="crm-touch-btn"
                    style={{ flex: isMobile ? '1 1 130px' : undefined }}
                    onClick={() => onChangePeriod('prev_month')}
                  >
                    Прошлый месяц
                  </Button>
                </Group>
              )}

              <Button
                size="xs"
                variant="light"
                color="blue"
                className="crm-touch-btn"
                style={{ flex: isMobile ? '1 1 150px' : undefined }}
                leftSection={<SlidersHorizontal size={15} />}
                onClick={() => setRulesModalOpen(true)}
              >
                Настроить ставки
              </Button>

              <Button
                size="xs"
                variant="filled"
                color="teal"
                className="crm-touch-btn"
                style={{ flex: isMobile ? '1 1 170px' : undefined }}
                leftSection={<FileSpreadsheet size={15} />}
                loading={exportingXlsx}
                onClick={() => void handleExportPayroll()}
              >
                Экспорт ведомости (.xlsx)
              </Button>
            </Group>
          </Group>

          {planStatus.enabled && (
            <Paper
              p="xs"
              mt="sm"
              radius="md"
              style={{
                backgroundColor: planStatus.achieved ? '#F0FDF4' : '#F8FAFC',
                border: `1px solid ${planStatus.achieved ? '#BBF7D0' : '#E2E8F0'}`,
              }}
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs" mb={4}>
                <Group gap={6} align="center">
                  <Target size={14} color={planStatus.achieved ? '#15803D' : '#2563EB'} />
                  <Text size="xs" fw={700}>
                    План выручки точки за период:{' '}
                    <span className="tabular-nums">
                      {formatMoney(planStatus.actualRevenueRub)} из{' '}
                      {formatMoney(planStatus.periodTargetRub)}
                    </span>
                  </Text>
                </Group>
                <Badge
                  size="xs"
                  variant="light"
                  color={planStatus.achieved ? 'teal' : 'blue'}
                  className="tabular-nums"
                >
                  {planStatus.achieved
                    ? `Выполнен (${planStatus.completionPct}%) · +${formatMoney(planStatus.bonusPerSellerRub)}/чел.`
                    : `${planStatus.completionPct}% (премия +${formatMoney(planStatus.bonusPerSellerRub)} при 100%)`}
                </Badge>
              </Group>
              <Progress
                size="xs"
                radius="xl"
                color={planStatus.achieved ? 'teal' : 'blue'}
                value={Math.min(100, Math.max(2, planStatus.completionPct))}
              />
            </Paper>
          )}
        </Paper>

        {hasMarginModeWithoutCostAccess && (
          <Alert
            color="orange"
            variant="light"
            icon={<AlertCircle size={16} />}
            title="Ограничен доступ к закупочной себестоимости"
          >
            В правилах мотивации выбран режим «% от маржи», однако у текущего профиля отключено
            право просмотра закупочных цен. Для расчёта от маржи войдите под профилем с доступом к
            себестоимости или переключите ставку на «% от выручки».
          </Alert>
        )}

        {/* 2. Сводные KPI-карточки */}
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
            <Group justify="space-between" align="flex-start" mb={6}>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                Общий фонд оплаты (ФОТ)
              </Text>
              <ThemeIcon size={30} radius="md" variant="light" color="blue">
                <Wallet size={16} />
              </ThemeIcon>
            </Group>
            {isLoading ? (
              <Skeleton height={32} radius="sm" />
            ) : (
              <Text size="xl" fw={800} c="blue.7" className="tabular-nums">
                {formatMoney(totals.totalPayout)}
              </Text>
            )}
            <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
              В ведомости: <b>{totals.sellersCount} чел.</b> ·{' '}
              <b>{formatShiftsCountRu(totals.totalShiftsCount)}</b>
            </Text>
          </Paper>

          <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
            <Group justify="space-between" align="flex-start" mb={6}>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                Доля ФОТ от выручки
              </Text>
              <ThemeIcon size={30} radius="md" variant="light" color={shareBadgeColor}>
                <Percent size={16} />
              </ThemeIcon>
            </Group>
            {isLoading ? (
              <Skeleton height={32} radius="sm" />
            ) : (
              <Group gap="xs" align="center" wrap="wrap">
                <Text size="xl" fw={800} className="tabular-nums">
                  {totals.payrollSharePct.toFixed(1)}%
                </Text>
                <Badge size="sm" variant="light" color={shareBadgeColor}>
                  {shareBadgeText}
                </Badge>
              </Group>
            )}
            <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
              Чистая выручка периода: <b>{formatMoney(storeNetRevenue)}</b>
            </Text>
          </Paper>

          <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
            <Group justify="space-between" align="flex-start" mb={6}>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                Всего начислено комиссий
              </Text>
              <ThemeIcon size={30} radius="md" variant="light" color="teal">
                <Coins size={16} />
              </ThemeIcon>
            </Group>
            {isLoading ? (
              <Skeleton height={32} radius="sm" />
            ) : (
              <Text size="xl" fw={800} c="teal.7" className="tabular-nums">
                {formatMoney(totals.totalNetCommission)}
              </Text>
            )}
            <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
              Фикс за смены: <b>{formatMoney(totals.totalShiftPay)}</b>
              {totals.totalPlanBonus > 0
                ? ` · План: +${formatMoney(totals.totalPlanBonus)}`
                : ''}
              {totals.totalRefundDeduction > 0
                ? ` · Возвраты: −${formatMoney(totals.totalRefundDeduction)}`
                : ''}
            </Text>
          </Paper>
        </SimpleGrid>

        {/* 3. Таблица начислений по продавцам */}
        <Paper
          p="md"
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            minWidth: 0,
            maxWidth: '100%',
          }}
        >
          <Group justify="space-between" align="center" mb="sm" wrap="wrap" gap="xs">
            <Group gap={8}>
              <ThemeIcon size={28} radius="md" variant="light" color="indigo">
                <UserCheck size={15} />
              </ThemeIcon>
              <Box>
                <Title order={5}>Расчётная ведомость по сотрудникам</Title>
                <Text size="xs" c="dimmed">
                  Нажмите на строку сотрудника, чтобы открыть детализацию его смен и каждого чека
                </Text>
              </Box>
            </Group>
            <Badge variant="light" color="gray" className="tabular-nums">
              {payroll.sellers.length} чел.
            </Badge>
          </Group>

          {isLoading ? (
            <Stack gap="xs">
              <Skeleton height={48} radius="sm" />
              <Skeleton height={48} radius="sm" />
              <Skeleton height={48} radius="sm" />
            </Stack>
          ) : payroll.sellers.length === 0 ? (
            <Paper
              p="xl"
              radius="md"
              style={{
                backgroundColor: '#F8FAFC',
                border: '1px dashed #CBD5E1',
              }}
            >
              <Stack align="center" gap="xs" maw={440} mx="auto">
                <ThemeIcon size={44} radius="xl" variant="light" color="gray">
                  <Briefcase size={22} />
                </ThemeIcon>
                <Text fw={700} size="sm" ta="center">
                  {totals.excludedSellersCount > 0
                    ? 'Все активные сотрудники этого периода скрыты настройками ФОТ'
                    : 'За выбранный период нет открытых смен и проведённых продаж'}
                </Text>
                <Text size="xs" c="dimmed" ta="center">
                  {totals.excludedSellersCount > 0
                    ? 'Включите переключатель «Владелец в ФОТ» или проверьте индивидуальные настройки сотрудников в окне «Настроить ставки».'
                    : 'Выберите другой период или торговую точку, чтобы сформировать расчётную ведомость.'}
                </Text>
                <Group gap="xs" wrap="wrap" justify="center">
                  {!rules.includeOwnerInPayroll && totals.excludedSellersCount > 0 && (
                    <Button
                      size="xs"
                      variant="light"
                      color="blue"
                      onClick={() =>
                        updateRulesLive((prev) => ({ ...prev, includeOwnerInPayroll: true }))
                      }
                    >
                      Вернуть Владельца в ФОТ
                    </Button>
                  )}
                  {totals.excludedSellersCount > 0 && (
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => setRulesModalOpen(true)}
                    >
                      Настроить ставки
                    </Button>
                  )}
                </Group>
              </Stack>
            </Paper>
          ) : isMobile ? (
            <Stack gap="sm" style={{ minWidth: 0, maxWidth: '100%' }}>
              {payroll.sellers.map((seller) => {
                const accAndServicesNet =
                  seller.categories.accessories.netCommission +
                  seller.categories.services.netCommission +
                  seller.categories.repairs.netCommission;
                const accAndServicesQty =
                  seller.categories.accessories.effectiveQty +
                  seller.categories.services.effectiveQty +
                  seller.categories.repairs.effectiveQty;
                const netAdj = seller.bonus - seller.penalty;
                const hasCustomRate =
                  seller.effectiveShiftFixRate !== rules.shiftFixRate ||
                  seller.commissionMultiplierPct !== 100;

                return (
                  <Paper
                    key={seller.sellerId}
                    p="sm"
                    radius="md"
                    style={{
                      backgroundColor: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      minWidth: 0,
                      maxWidth: '100%',
                    }}
                  >
                    <Stack gap="xs" style={{ minWidth: 0 }}>
                      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                        <Box style={{ minWidth: 0, flex: '1 1 auto' }}>
                          <Group gap={6} wrap="wrap" align="center">
                            <Text fw={700} size="sm" lineClamp={1}>
                              {seller.sellerName}
                            </Text>
                            {hasCustomRate && (
                              <Badge size="xs" variant="light" color="grape" className="tabular-nums">
                                Индив. ставка
                              </Badge>
                            )}
                          </Group>
                          <Text size="11px" c="dimmed" className="tabular-nums">
                            {formatReceiptsCountRu(seller.receiptsCount)}
                            {seller.repairsCount > 0
                              ? ` · ${formatRepairsCountRu(seller.repairsCount)}`
                              : ''}
                            {' · '}Выручка: {formatMoney(seller.netRevenue)}
                          </Text>
                        </Box>
                        <Box ta="right" style={{ flexShrink: 0 }}>
                          <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                            К выплате
                          </Text>
                          <Text
                            size="md"
                            fw={800}
                            c={seller.totalPayout >= 0 ? 'blue.7' : 'red.7'}
                            className="tabular-nums"
                          >
                            {formatMoney(seller.totalPayout)}
                          </Text>
                        </Box>
                      </Group>

                      <SimpleGrid cols={2} spacing={6}>
                        <Paper
                          p={6}
                          radius="sm"
                          style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                        >
                          <Text size="10px" c="dimmed" fw={600}>
                            Выходы (Фикс)
                          </Text>
                          <Text size="xs" fw={700} className="tabular-nums" lineClamp={1}>
                            {formatShiftsCountRu(seller.shiftsCount)} · {formatMoney(seller.shiftPay)}
                          </Text>
                        </Paper>

                        <Paper
                          p={6}
                          radius="sm"
                          style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                        >
                          <Text size="10px" c="dimmed" fw={600}>
                            Смартфоны / Техника
                          </Text>
                          <Text size="xs" fw={700} className="tabular-nums" lineClamp={1}>
                            {seller.categories.new_devices.effectiveQty} шт. ·{' '}
                            {formatMoney(seller.categories.new_devices.netCommission)}
                          </Text>
                        </Paper>

                        <Paper
                          p={6}
                          radius="sm"
                          style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                        >
                          <Text size="10px" c="dimmed" fw={600}>
                            Б/У устройства
                          </Text>
                          <Text size="xs" fw={700} className="tabular-nums" lineClamp={1}>
                            {seller.categories.used_devices.effectiveQty} шт. ·{' '}
                            {formatMoney(seller.categories.used_devices.netCommission)}
                          </Text>
                        </Paper>

                        <Paper
                          p={6}
                          radius="sm"
                          style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                        >
                          <Text size="10px" c="dimmed" fw={600}>
                            Аксессуары и Сервис
                          </Text>
                          <Text size="xs" fw={700} className="tabular-nums" lineClamp={1}>
                            {accAndServicesQty} шт. · {formatMoney(accAndServicesNet)}
                          </Text>
                        </Paper>
                      </SimpleGrid>

                      {seller.refundDeduction > 0 && (
                        <Badge
                          size="xs"
                          color="red"
                          variant="light"
                          className="tabular-nums"
                          style={{ alignSelf: 'flex-start' }}
                        >
                          Удержано за возвраты: −{formatMoney(seller.refundDeduction)}
                        </Badge>
                      )}

                      <Group gap="xs" wrap="nowrap">
                        <Button
                          size="xs"
                          variant="default"
                          className="crm-touch-btn"
                          style={{ flex: '1 1 50%', minWidth: 0 }}
                          leftSection={<Pencil size={13} />}
                          onClick={() => openAdjustmentEditor(seller)}
                        >
                          {netAdj !== 0
                            ? `${netAdj > 0 ? '+' : '−'}${formatMoney(Math.abs(netAdj))}`
                            : 'Премия / Аванс'}
                        </Button>
                        <Button
                          size="xs"
                          variant="light"
                          color="blue"
                          className="crm-touch-btn"
                          style={{ flex: '1 1 50%', minWidth: 0 }}
                          rightSection={<ChevronRight size={14} />}
                          onClick={() => setSelectedSellerId(seller.sellerId)}
                        >
                          Детализация
                        </Button>
                      </Group>
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          ) : (
            <Box style={{ overflowX: 'auto', maxWidth: '100%' }}>
              <Table verticalSpacing="sm" highlightOnHover style={{ minWidth: 780 }}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Сотрудник</Table.Th>
                    <Table.Th ta="right">Смены (Фикс ₽)</Table.Th>
                    <Table.Th ta="right">Смартфоны/Техника</Table.Th>
                    <Table.Th ta="right">Б/У</Table.Th>
                    <Table.Th ta="right">Аксессуары и Сервис</Table.Th>
                    <Table.Th ta="center">Премия / Аванс</Table.Th>
                    <Table.Th ta="right">К выплате (₽)</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {payroll.sellers.map((seller) => {
                    const accAndSvcNet =
                      seller.categories.accessories.netCommission +
                      seller.categories.services.netCommission +
                      seller.categories.repairs.netCommission;
                    const accAndSvcQty =
                      seller.categories.accessories.effectiveQty +
                      seller.categories.services.effectiveQty +
                      seller.categories.repairs.effectiveQty;
                    const hasAdj = seller.bonus > 0 || seller.penalty > 0;

                    return (
                      <Table.Tr
                        key={seller.sellerId}
                        onClick={() => setSelectedSellerId(seller.sellerId)}
                        style={{ cursor: 'pointer' }}
                      >
                        <Table.Td>
                          <Box style={{ minWidth: 0 }}>
                            <Group gap={6} wrap="wrap" align="center">
                              <Text size="sm" fw={700} lineClamp={1}>
                                {seller.sellerName}
                              </Text>
                              {seller.effectiveShiftFixRate !== rules.shiftFixRate && (
                                <Badge size="xs" variant="light" color="grape" className="tabular-nums">
                                  выход {formatMoney(seller.effectiveShiftFixRate)}
                                </Badge>
                              )}
                              {seller.commissionMultiplierPct !== 100 && (
                                <Badge size="xs" variant="light" color="indigo" className="tabular-nums">
                                  комиссия ×{seller.commissionMultiplierPct}%
                                </Badge>
                              )}
                            </Group>
                            <Group gap={6} wrap="wrap" mt={2}>
                              <Text size="11px" c="dimmed" className="tabular-nums">
                                {formatReceiptsCountRu(seller.receiptsCount)}
                                {seller.repairsCount > 0
                                  ? ` · ${formatRepairsCountRu(seller.repairsCount)}`
                                  : ''}
                                {' · '}Выручка: {formatMoney(seller.netRevenue)}
                              </Text>
                              {seller.refundDeduction > 0 && (
                                <Badge
                                  size="xs"
                                  color="red"
                                  variant="light"
                                  className="tabular-nums"
                                >
                                  возвраты −{formatMoney(seller.refundDeduction)}
                                </Badge>
                              )}
                            </Group>
                          </Box>
                        </Table.Td>

                        <Table.Td ta="right" className="tabular-nums">
                          <Text size="xs" fw={700}>
                            {formatMoney(seller.shiftPay)}
                          </Text>
                          <Text size="11px" c="dimmed">
                            {formatShiftsCountRu(seller.shiftsCount)}
                          </Text>
                        </Table.Td>

                        <Table.Td ta="right" className="tabular-nums">
                          <Text size="xs" fw={700}>
                            {formatMoney(seller.categories.new_devices.netCommission)}
                          </Text>
                          <Text size="11px" c="dimmed">
                            {seller.categories.new_devices.effectiveQty} шт.
                          </Text>
                        </Table.Td>

                        <Table.Td ta="right" className="tabular-nums">
                          <Text size="xs" fw={700}>
                            {formatMoney(seller.categories.used_devices.netCommission)}
                          </Text>
                          <Text size="11px" c="dimmed">
                            {seller.categories.used_devices.effectiveQty} шт.
                          </Text>
                        </Table.Td>

                        <Table.Td ta="right" className="tabular-nums">
                          <Text size="xs" fw={700} c="teal.8">
                            {formatMoney(accAndSvcNet)}
                          </Text>
                          <Text size="11px" c="dimmed">
                            {accAndSvcQty} поз.
                            {seller.categories.repairs.netCommission > 0
                              ? ` (в т.ч. рем. ${formatMoney(seller.categories.repairs.netCommission)})`
                              : ''}
                          </Text>
                        </Table.Td>

                        <Table.Td
                          ta="center"
                          onClick={(e) => {
                            e.stopPropagation();
                            openAdjustmentEditor(seller);
                          }}
                        >
                          <Tooltip
                            label={
                              seller.adjustmentComment
                                ? `${seller.adjustmentComment} (нажмите для изменения)`
                                : 'Нажмите, чтобы добавить премию или аванс/штраф'
                            }
                            withArrow
                          >
                            <Button
                              size="compact-xs"
                              variant={hasAdj ? 'light' : 'subtle'}
                              color={
                                seller.bonus >= seller.penalty && seller.bonus > 0
                                  ? 'teal'
                                  : seller.penalty > 0
                                    ? 'orange'
                                    : 'gray'
                              }
                              leftSection={<Pencil size={12} />}
                              className="tabular-nums"
                            >
                              {hasAdj ? (
                                <Group gap={4} wrap="nowrap">
                                  {seller.bonus > 0 && (
                                    <Text span size="xs" fw={700} c="teal.8">
                                      +{formatMoney(seller.bonus)}
                                    </Text>
                                  )}
                                  {seller.penalty > 0 && (
                                    <Text span size="xs" fw={700} c="red.7">
                                      −{formatMoney(seller.penalty)}
                                    </Text>
                                  )}
                                </Group>
                              ) : (
                                'Изменить'
                              )}
                            </Button>
                          </Tooltip>
                        </Table.Td>

                        <Table.Td ta="right" className="tabular-nums">
                          <Group gap={6} justify="flex-end" wrap="nowrap">
                            <Text
                              size="sm"
                              fw={800}
                              c={seller.totalPayout >= 0 ? 'blue.8' : 'red.7'}
                            >
                              {formatMoney(seller.totalPayout)}
                            </Text>
                            <ChevronRight size={15} color="#64748B" />
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
                <Table.Tfoot>
                  <Table.Tr style={{ backgroundColor: '#F8FAFC', fontWeight: 700 }}>
                    <Table.Td>
                      <Text size="xs" fw={800} tt="uppercase">
                        Итого по ведомости ({totals.sellersCount} чел.)
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right" className="tabular-nums">
                      <Text size="xs" fw={800}>
                        {formatMoney(totals.totalShiftPay)}
                      </Text>
                      <Text size="10px" c="dimmed">
                        {formatShiftsCountRu(totals.totalShiftsCount)}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right" className="tabular-nums">
                      <Text size="xs" fw={700}>
                        {formatMoney(
                          payroll.sellers.reduce(
                            (a, s) => a + s.categories.new_devices.netCommission,
                            0,
                          ),
                        )}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right" className="tabular-nums">
                      <Text size="xs" fw={700}>
                        {formatMoney(
                          payroll.sellers.reduce(
                            (a, s) => a + s.categories.used_devices.netCommission,
                            0,
                          ),
                        )}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right" className="tabular-nums">
                      <Text size="xs" fw={700} c="teal.8">
                        {formatMoney(
                          payroll.sellers.reduce(
                            (a, s) =>
                              a +
                              s.categories.accessories.netCommission +
                              s.categories.services.netCommission +
                              s.categories.repairs.netCommission,
                            0,
                          ),
                        )}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="center" className="tabular-nums">
                      <Text size="xs" fw={700}>
                        +{formatMoney(totals.totalBonus)} / −{formatMoney(totals.totalPenalty)}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right" className="tabular-nums">
                      <Text size="sm" fw={800} c="blue.8">
                        {formatMoney(totals.totalPayout)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                </Table.Tfoot>
              </Table>
            </Box>
          )}
        </Paper>

        {/* 4. Модалка «Настройка ставок, планов и индивидуальных условий» */}
        <Modal
          closeOnClickOutside={false}
          opened={rulesModalOpen}
          onClose={() => setRulesModalOpen(false)}
          fullScreen={isMobile}
          size="xl"
          title={
            <Group gap="xs">
              <ThemeIcon size={28} radius="md" variant="light" color="blue">
                <SlidersHorizontal size={15} />
              </ThemeIcon>
              <Text fw={700} size="sm">
                Правила мотивации, план точки и индивидуальные ставки
              </Text>
            </Group>
          }
        >
          <Stack gap="md">
            {/* Базовые параметры смен и учёта Владельца */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" style={{ alignItems: 'center' }}>
                <NumberInput
                  label="Базовый фикс за выход / смену (₽)"
                  description="Общая ставка за смену (можно переопределить по сотрудникам ниже)"
                  min={0}
                  max={500000}
                  step={100}
                  thousandSeparator=" "
                  suffix=" ₽"
                  value={rules.shiftFixRate}
                  onChange={(val) => {
                    const num = typeof val === 'number' ? val : Number(val) || 0;
                    updateRulesLive((prev) => ({
                      ...prev,
                      shiftFixRate: Math.max(0, num),
                    }));
                  }}
                />

                <Stack gap="xs">
                  <Switch
                    size="sm"
                    color="teal"
                    checked={rules.deductRefunds}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      updateRulesLive((prev) => ({
                        ...prev,
                        deductRefunds: checked,
                      }));
                    }}
                    label="Вычитать возвраты из комиссий"
                    description="Удерживает комиссию по возвращённым товарам"
                  />
                  <Switch
                    size="sm"
                    color="blue"
                    checked={rules.includeOwnerInPayroll}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      updateRulesLive((prev) => ({
                        ...prev,
                        includeOwnerInPayroll: checked,
                      }));
                    }}
                    label="Учитывать Владельца в ведомости ФОТ"
                    description="Отключите, чтобы видеть чистые расходы только на наёмный персонал"
                  />
                </Stack>
              </SimpleGrid>
            </Paper>

            {/* План выручки точки и автопремия */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <Group gap={6} mb={6} align="center">
                <Target size={15} color="#2563EB" />
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  План продаж точки и автопремия за выполнение
                </Text>
              </Group>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <NumberInput
                  size="xs"
                  label="Месячный план выручки точки (₽)"
                  description="0 = автопремия отключена. Масштабируется под длину выбранного периода"
                  min={0}
                  max={500000000}
                  step={50000}
                  thousandSeparator=" "
                  suffix=" ₽"
                  value={rules.monthlyPlanTargetRub}
                  onChange={(val) => {
                    const num = typeof val === 'number' ? val : Number(val) || 0;
                    updateRulesLive((prev) => ({
                      ...prev,
                      monthlyPlanTargetRub: Math.max(0, num),
                    }));
                  }}
                />
                <NumberInput
                  size="xs"
                  label="Автопремия каждому сотруднику при 100% плана (₽)"
                  description="Начисляется автоматически активным сотрудникам ведомости"
                  min={0}
                  max={5000000}
                  step={500}
                  thousandSeparator=" "
                  suffix=" ₽"
                  value={rules.planCompletionBonusRub}
                  onChange={(val) => {
                    const num = typeof val === 'number' ? val : Number(val) || 0;
                    updateRulesLive((prev) => ({
                      ...prev,
                      planCompletionBonusRub: Math.max(0, num),
                    }));
                  }}
                />
              </SimpleGrid>
            </Paper>

            {/* Индивидуальные ставки по сотрудникам */}
            {payroll.knownStaff.length > 0 && (
              <Paper
                p="sm"
                radius="md"
                style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
              >
                <Group justify="space-between" align="center" mb={8} wrap="wrap" gap="xs">
                  <Group gap={6} align="center">
                    <Users size={15} color="#4C6EF5" />
                    <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                      Индивидуальные условия по сотрудникам ({payroll.knownStaff.length})
                    </Text>
                  </Group>
                  {customOverridesCount > 0 && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="gray"
                      onClick={() =>
                        updateRulesLive((prev) => ({ ...prev, staffOverrides: {} }))
                      }
                    >
                      Сбросить индив. ставки
                    </Button>
                  )}
                </Group>

                <Stack gap="xs">
                  {payroll.knownStaff.map((member) => {
                    const ov = rules.staffOverrides[member.sellerId];
                    const customFix = ov?.customShiftFixRate ?? null;
                    const multPct = ov?.commissionMultiplierPct ?? 100;
                    const isOwnerHiddenByGlobal =
                      member.isOwnerAccount && !rules.includeOwnerInPayroll;

                    return (
                      <Paper
                        key={member.sellerId}
                        p="xs"
                        radius="sm"
                        style={{
                          backgroundColor: member.isExcluded ? '#F8FAFC' : '#FFFFFF',
                          border: '1px solid #E2E8F0',
                        }}
                      >
                        <SimpleGrid
                          cols={{ base: 1, sm: 3 }}
                          spacing="xs"
                          style={{ alignItems: 'center' }}
                        >
                          <Box style={{ minWidth: 0 }}>
                            <Group gap={6} wrap="wrap">
                              <Text size="xs" fw={700} lineClamp={1}>
                                {member.sellerName}
                              </Text>
                              {member.isOwnerAccount && (
                                <Badge size="xs" variant="light" color="blue">
                                  Владелец
                                </Badge>
                              )}
                            </Group>
                            <Switch
                              mt={4}
                              size="xs"
                              color="teal"
                              disabled={isOwnerHiddenByGlobal}
                              checked={!member.isExcluded}
                              onChange={(event) => {
                                const includePerson = event.currentTarget.checked;
                                updateStaffOverrideLive(member.sellerId, {
                                  excludedFromPayroll: !includePerson,
                                });
                              }}
                              label={
                                isOwnerHiddenByGlobal
                                  ? 'Скрыт общим правилом Владельца'
                                  : member.isExcluded
                                    ? 'Исключён из ФОТ'
                                    : 'Участвует в ФОТ'
                              }
                            />
                          </Box>

                          <NumberInput
                            size="xs"
                            label="Своя ставка за смену (₽)"
                            placeholder={`Общая (${rules.shiftFixRate} ₽)`}
                            min={0}
                            max={500000}
                            step={100}
                            thousandSeparator=" "
                            suffix=" ₽"
                            value={customFix === null ? '' : customFix}
                            onChange={(val) => {
                              if (val === '' || val === undefined || val === null) {
                                updateStaffOverrideLive(member.sellerId, {
                                  customShiftFixRate: null,
                                });
                              } else {
                                const num = typeof val === 'number' ? val : Number(val);
                                updateStaffOverrideLive(member.sellerId, {
                                  customShiftFixRate: Number.isFinite(num)
                                    ? Math.max(0, num)
                                    : null,
                                });
                              }
                            }}
                          />

                          <NumberInput
                            size="xs"
                            label="Коэффициент комиссий (%)"
                            description="100% — база, 120% — старший, 0% — без %"
                            min={0}
                            max={500}
                            step={5}
                            suffix="%"
                            value={multPct}
                            onChange={(val) => {
                              const num =
                                typeof val === 'number'
                                  ? val
                                  : val === ''
                                    ? 100
                                    : Number(val);
                              updateStaffOverrideLive(member.sellerId, {
                                commissionMultiplierPct: Number.isFinite(num)
                                  ? Math.max(0, Math.min(500, num))
                                  : 100,
                              });
                            }}
                          />
                        </SimpleGrid>
                      </Paper>
                    );
                  })}
                </Stack>
              </Paper>
            )}

            {/* Ставки по 5 категориям */}
            <Stack gap="xs">
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                Базовые ставки по товарным категориям и услугам
              </Text>

              {PAYROLL_CATEGORY_ORDER.map((catKey) => {
                const catRule = rules.categories[catKey];
                const isFixed = catRule.mode === 'fixed_per_unit';

                return (
                  <Paper
                    key={catKey}
                    p="sm"
                    radius="md"
                    style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                  >
                    <Stack gap={8}>
                      <Group justify="space-between" align="flex-start" wrap="wrap" gap={6}>
                        <Box style={{ flex: '1 1 220px', minWidth: 0 }}>
                          <Group gap={6} align="center">
                            <Badge
                              size="xs"
                              variant="light"
                              color={CATEGORY_BADGE_COLORS[catKey]}
                            >
                              {catRule.shortLabel}
                            </Badge>
                            <Text size="sm" fw={700}>
                              {catRule.label}
                            </Text>
                          </Group>
                          <Text size="11px" c="dimmed" mt={2}>
                            {catRule.description}
                          </Text>
                        </Box>

                        <Badge
                          size="sm"
                          variant="outline"
                          color={CATEGORY_BADGE_COLORS[catKey]}
                          className="tabular-nums"
                        >
                          {formatCategoryRuleBadge(catRule)}
                        </Badge>
                      </Group>

                      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
                        <Select
                          size="xs"
                          label="Режим расчёта"
                          allowDeselect={false}
                          data={MODE_SELECT_DATA}
                          value={catRule.mode}
                          onChange={(nextMode) => {
                            if (!nextMode) return;
                            const mode = nextMode as CommissionMode;
                            updateRulesLive((prev) => {
                              const prevCat = prev.categories[catKey];
                              let adjustedVal = prevCat.value;
                              if (mode !== 'fixed_per_unit' && adjustedVal > 100) {
                                adjustedVal = catKey === 'used_devices' ? 15 : 10;
                              } else if (
                                mode === 'fixed_per_unit' &&
                                prevCat.mode !== 'fixed_per_unit' &&
                                adjustedVal <= 25
                              ) {
                                adjustedVal = 500;
                              }
                              return {
                                ...prev,
                                categories: {
                                  ...prev.categories,
                                  [catKey]: {
                                    ...prevCat,
                                    mode,
                                    value: adjustedVal,
                                  },
                                },
                              };
                            });
                          }}
                        />

                        <NumberInput
                          size="xs"
                          label={isFixed ? 'Ставка за 1 шт. (₽)' : 'Процент ставки (%)'}
                          aria-label={`Ставка: ${catRule.label}`}
                          min={0}
                          max={isFixed ? 1000000 : 100}
                          step={isFixed ? 100 : 1}
                          decimalScale={isFixed ? 0 : 2}
                          thousandSeparator=" "
                          suffix={isFixed ? ' ₽' : '%'}
                          value={catRule.value}
                          onChange={(val) => {
                            const num = typeof val === 'number' ? val : Number(val) || 0;
                            const clamped = isFixed
                              ? Math.max(0, Math.min(1_000_000, num))
                              : Math.max(0, Math.min(100, num));
                            updateRulesLive((prev) => ({
                              ...prev,
                              categories: {
                                ...prev.categories,
                                [catKey]: {
                                  ...prev.categories[catKey],
                                  value: clamped,
                                },
                              },
                            }));
                          }}
                        />
                      </SimpleGrid>

                      {catKey === 'repairs' && (
                        <Paper
                          p="xs"
                          radius="sm"
                          style={{ backgroundColor: '#FFFBEB', border: '1px solid #FED7AA' }}
                        >
                          <Stack gap={6}>
                            <Switch
                              size="xs"
                              color="orange"
                              checked={
                                Boolean(rules.deductRepairPartsCost) ||
                                catRule.mode === 'percent_margin'
                              }
                              onChange={(event) => {
                                const checked = event.currentTarget.checked;
                                updateRulesLive((prev) => ({
                                  ...prev,
                                  deductRepairPartsCost: checked,
                                  repairSellerDeductPartsCost: checked,
                                  categories: {
                                    ...prev.categories,
                                    repairs: {
                                      ...prev.categories.repairs,
                                      mode: checked ? 'percent_margin' : 'percent_revenue',
                                    },
                                  },
                                }));
                              }}
                              label="Автоматически вычитать себестоимость запчастей из стоимости ремонта"
                            />
                            <NumberInput
                              size="xs"
                              label="Дополнительный % продавцу за приём заказа на ремонт (%)"
                              min={0}
                              max={100}
                              step={1}
                              decimalScale={2}
                              suffix="%"
                              value={rules.repairSellerPercent ?? 0}
                              onChange={(val) => {
                                const num = typeof val === 'number' ? val : Number(val) || 0;
                                updateRulesLive((prev) => ({
                                  ...prev,
                                  repairSellerPercent: Math.max(0, Math.min(100, num)),
                                }));
                              }}
                            />
                          </Stack>
                        </Paper>
                      )}
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>

            <Group
              justify="space-between"
              wrap="wrap"
              gap="xs"
              className="crm-sticky-modal-footer"
            >
              <Button
                size="xs"
                variant="default"
                leftSection={<RotateCcw size={14} />}
                onClick={handleResetDefaultRules}
              >
                Сбросить к стандарту
              </Button>

              <Button
                size="xs"
                color="blue"
                leftSection={<Check size={15} />}
                onClick={() => setRulesModalOpen(false)}
              >
                Готово (пересчитано: {formatMoney(totals.totalPayout)})
              </Button>
            </Group>
          </Stack>
        </Modal>

        {/* 5. Быстрая модалка редактирования Премии / Аванса за период */}
        <Modal
          closeOnClickOutside={false}
          opened={Boolean(adjustmentDraft)}
          onClose={() => setAdjustmentDraft(null)}
          fullScreen={isMobile}
          size="md"
          title={
            <Group gap="xs">
              <ThemeIcon size={28} radius="md" variant="light" color="teal">
                <Award size={15} />
              </ThemeIcon>
              <Box>
                <Text fw={700} size="sm" lh={1.2}>
                  Премия и аванс / удержание
                </Text>
                <Text size="11px" c="dimmed">
                  {adjustmentDraft?.sellerName} · {ANALYTICS_PERIOD_LABELS[period]}
                </Text>
              </Box>
            </Group>
          }
        >
          {adjustmentDraft && (
            <Stack gap="sm">
              {adjustmentDraft.planBonus > 0 && (
                <Alert color="teal" variant="light" p="xs">
                  <Text size="xs">
                    Автопремия за выполнение плана точки:{' '}
                    <b>+{formatMoney(adjustmentDraft.planBonus)}</b> (уже включена в расчёт).
                  </Text>
                </Alert>
              )}

              <NumberInput
                label="Ручная премия / Бонус за период (₽)"
                description="Перевыполнение личного плана, старший смены, конкурс продаж"
                min={0}
                max={10000000}
                step={500}
                thousandSeparator=" "
                suffix=" ₽"
                value={adjustmentDraft.bonus}
                onChange={(val) =>
                  setAdjustmentDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          bonus: Math.max(0, typeof val === 'number' ? val : Number(val) || 0),
                        }
                      : null,
                  )
                }
              />
              <Group gap={6} wrap="wrap">
                {[1000, 3000, 5000].map((preset) => (
                  <Button
                    key={preset}
                    size="compact-xs"
                    variant="light"
                    color="teal"
                    onClick={() =>
                      setAdjustmentDraft((prev) =>
                        prev ? { ...prev, bonus: prev.bonus + preset } : null,
                      )
                    }
                  >
                    +{preset.toLocaleString('ru-RU')} ₽
                  </Button>
                ))}
              </Group>

              <NumberInput
                label="Аванс / Штраф / Удержание (₽)"
                description="Выплаченный аванс в течение месяца или удержание по инвентаризации"
                min={0}
                max={10000000}
                step={500}
                thousandSeparator=" "
                suffix=" ₽"
                value={adjustmentDraft.penalty}
                onChange={(val) =>
                  setAdjustmentDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          penalty: Math.max(0, typeof val === 'number' ? val : Number(val) || 0),
                        }
                      : null,
                  )
                }
              />
              <Group gap={6} wrap="wrap">
                {[5000, 10000, 15000].map((preset) => (
                  <Button
                    key={preset}
                    size="compact-xs"
                    variant="light"
                    color="orange"
                    onClick={() =>
                      setAdjustmentDraft((prev) =>
                        prev ? { ...prev, penalty: prev.penalty + preset } : null,
                      )
                    }
                  >
                    +{preset.toLocaleString('ru-RU')} ₽ аванс
                  </Button>
                ))}
              </Group>

              <TextInput
                label="Комментарий к начислению"
                placeholder="Например: Аванс 15-го числа / Бонус за аксессуары"
                maxLength={240}
                value={adjustmentDraft.comment}
                onChange={(event) => {
                  const text = event.currentTarget.value;
                  setAdjustmentDraft((prev) => (prev ? { ...prev, comment: text } : null));
                }}
              />

              <Paper
                p="sm"
                radius="md"
                style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
              >
                <Group justify="space-between" align="center">
                  <Text size="xs" c="dimmed" fw={600}>
                    Итого к выплате с учётом корректировки:
                  </Text>
                  <Text size="md" fw={800} c="blue.8" className="tabular-nums">
                    {formatMoney(
                      adjustmentDraft.baseBeforeAdjustments +
                        adjustmentDraft.bonus -
                        adjustmentDraft.penalty,
                    )}
                  </Text>
                </Group>
              </Paper>

              <Group
                justify="space-between"
                wrap="wrap"
                gap="xs"
                className="crm-sticky-modal-footer"
              >
                <Button size="sm" variant="subtle" color="gray" onClick={handleClearAdjustment}>
                  Очистить
                </Button>
                <Group gap="xs">
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() => setAdjustmentDraft(null)}
                  >
                    Отмена
                  </Button>
                  <Button size="sm" color="teal" onClick={handleSaveAdjustment}>
                    Сохранить
                  </Button>
                </Group>
              </Group>
            </Stack>
          )}
        </Modal>

        {/* 6. Правый Drawer «Детализация начислений: Имя» */}
        <Drawer
          opened={Boolean(selectedSeller)}
          onClose={() => setSelectedSellerId(null)}
          position="right"
          size={drawerSize}
          padding="md"
          title={
            <Group gap="xs" wrap="nowrap">
              <ThemeIcon size={30} radius="md" variant="light" color="blue">
                <TrendingUp size={16} />
              </ThemeIcon>
              <Box style={{ minWidth: 0 }}>
                <Text fw={700} size="sm" lineClamp={1}>
                  Детализация начислений: {selectedSeller?.sellerName ?? ''}
                </Text>
                <Text size="11px" c="dimmed">
                  {ANALYTICS_PERIOD_LABELS[period]} ({payrollSource.rangeLabel}) · {locationLabel}
                </Text>
              </Box>
            </Group>
          }
        >
          {selectedSeller && (
            <Stack gap="md" pb="xl">
              <Paper
                p="sm"
                radius="md"
                style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
              >
                <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
                  <Box>
                    <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                      Фикс за смены
                    </Text>
                    <Text size="sm" fw={700} className="tabular-nums">
                      {formatMoney(selectedSeller.shiftPay)}
                    </Text>
                    <Text size="11px" c="dimmed" className="tabular-nums">
                      {selectedSeller.shiftsCount} ×{' '}
                      {formatMoney(selectedSeller.effectiveShiftFixRate)}
                    </Text>
                  </Box>

                  <Box>
                    <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                      Чистая комиссия
                    </Text>
                    <Text size="sm" fw={700} c="teal.8" className="tabular-nums">
                      {formatMoney(selectedSeller.netCommission)}
                    </Text>
                    <Text size="11px" c="dimmed" className="tabular-nums">
                      {selectedSeller.refundDeduction > 0
                        ? `удержано −${formatMoney(selectedSeller.refundDeduction)}`
                        : `с выручки ${formatMoney(selectedSeller.netRevenue)}`}
                    </Text>
                  </Box>

                  <Box>
                    <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                      Премия / Аванс
                    </Text>
                    <Group gap={4} align="center">
                      <Text size="sm" fw={700} className="tabular-nums">
                        {formatMoney(selectedSeller.bonus - selectedSeller.penalty)}
                      </Text>
                      <ActionIcon
                        size="xs"
                        variant="subtle"
                        color="blue"
                        aria-label="Редактировать премию или аванс"
                        onClick={() => openAdjustmentEditor(selectedSeller)}
                      >
                        <Pencil size={12} />
                      </ActionIcon>
                    </Group>
                    <Text size="11px" c="dimmed" lineClamp={1}>
                      {selectedSeller.adjustmentComment || 'Без комментария'}
                    </Text>
                  </Box>

                  <Box>
                    <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                      Итого к выплате
                    </Text>
                    <Text size="md" fw={800} c="blue.8" className="tabular-nums">
                      {formatMoney(selectedSeller.totalPayout)}
                    </Text>
                    <Text size="11px" c="dimmed" className="tabular-nums">
                      {formatReceiptsCountRu(selectedSeller.receiptsCount)}
                      {selectedSeller.repairsCount > 0
                        ? ` · ${formatRepairsCountRu(selectedSeller.repairsCount)}`
                        : ''}
                    </Text>
                  </Box>
                </SimpleGrid>
              </Paper>

              <Box>
                <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={6}>
                  Начисления по категориям
                </Text>
                <Stack gap={6}>
                  {PAYROLL_CATEGORY_ORDER.map((catKey) => {
                    const cat = selectedSeller.categories[catKey];
                    return (
                      <Paper
                        key={catKey}
                        p="xs"
                        radius="sm"
                        style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                      >
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                          <Box style={{ minWidth: 0 }}>
                            <Group gap={6} align="center" wrap="wrap">
                              <Text size="xs" fw={700}>
                                {cat.label}
                              </Text>
                              <Badge
                                size="xs"
                                variant="light"
                                color={CATEGORY_BADGE_COLORS[catKey]}
                                className="tabular-nums"
                              >
                                {cat.ruleBadge}
                              </Badge>
                            </Group>
                            <Text size="11px" c="dimmed" className="tabular-nums">
                              Учтено: {cat.effectiveQty} шт. · Выручка:{' '}
                              {formatMoney(cat.effectiveRevenue)}
                              {showCost && cat.effectiveMargin != null
                                ? ` · Маржа: ${formatMoney(cat.effectiveMargin)}`
                                : ''}
                              {cat.refundCommissionDeduction > 0
                                ? ` · Возврат: −${formatMoney(cat.refundCommissionDeduction)}`
                                : ''}
                            </Text>
                          </Box>

                          <Text size="xs" fw={800} c="teal.8" className="tabular-nums">
                            +{formatMoney(cat.netCommission)}
                          </Text>
                        </Group>
                      </Paper>
                    );
                  })}
                </Stack>
              </Box>

              <Divider />

              <Box>
                <Group justify="space-between" align="center" mb={6}>
                  <Group gap={6}>
                    <CalendarCheck size={15} color="#2563EB" />
                    <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                      Отработанные выходы ({formatShiftsCountRu(selectedSeller.shiftsCount)})
                    </Text>
                  </Group>
                  {selectedSeller.shiftsSource === 'receipt_days' && (
                    <Badge size="xs" variant="light" color="gray">
                      По дням с чеками
                    </Badge>
                  )}
                </Group>

                {selectedSeller.shifts.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    За выбранный период выходов не зафиксировано.
                  </Text>
                ) : (
                  <Stack gap={6}>
                    {selectedSeller.shifts.map((sh) => (
                      <Paper
                        key={sh.id}
                        p="xs"
                        radius="sm"
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      >
                        <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                          <Box style={{ minWidth: 0 }}>
                            <Text size="xs" fw={700} lineClamp={1}>
                              {sh.label} · {sh.pointName}
                            </Text>
                            <Text size="11px" c="dimmed" className="tabular-nums">
                              {formatDateTime(sh.openedAt)}
                              {sh.closedAt ? ` — ${formatDateTime(sh.closedAt)}` : ''}
                            </Text>
                          </Box>
                          <Text size="xs" fw={700} className="tabular-nums">
                            +{formatMoney(sh.fixPay)}
                          </Text>
                        </Group>
                      </Paper>
                    ))}
                  </Stack>
                )}
              </Box>

              <Divider />

              <Box>
                <Group gap={6} mb={6}>
                  <Receipt size={15} color="#0D9488" />
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Чеки и позиции ({selectedSeller.receipts.length})
                  </Text>
                </Group>

                {selectedSeller.receipts.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    У сотрудника нет проведённых продаж или закрытых ремонтов в этом периоде.
                  </Text>
                ) : (
                  <Stack gap="xs">
                    {selectedSeller.receipts.map((rec) => (
                      <Paper
                        key={rec.receiptId}
                        p="xs"
                        radius="md"
                        style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                      >
                        <Group
                          justify="space-between"
                          align="center"
                          mb={6}
                          wrap="wrap"
                          gap={6}
                        >
                          <Group gap={6} align="center">
                            <Badge
                              size="xs"
                              variant="light"
                              color={rec.sourceType === 'repair' ? 'orange' : 'blue'}
                              className="tabular-nums"
                            >
                              {rec.sourceType === 'repair'
                                ? `Ремонт №${rec.receiptNum}`
                                : `Чек №${rec.receiptNum}`}
                            </Badge>
                            <Text size="11px" c="dimmed" className="tabular-nums">
                              {formatDateTime(rec.createdAt)} · {rec.pointName}
                            </Text>
                          </Group>

                          <Group gap={6} align="center">
                            <Text size="11px" c="dimmed" className="tabular-nums">
                              Сумма: {formatMoney(rec.effectiveTotal)}
                            </Text>
                            <Badge
                              size="sm"
                              variant="light"
                              color="teal"
                              className="tabular-nums"
                            >
                              +{formatMoney(rec.netCommission)}
                            </Badge>
                          </Group>
                        </Group>

                        <Stack gap={4}>
                          {rec.items.map((item) => (
                            <UnstyledButton
                              key={item.id}
                              style={{
                                display: 'block',
                                width: '100%',
                                cursor: 'default',
                                padding: '6px 8px',
                                borderRadius: 6,
                                backgroundColor: '#F8FAFC',
                              }}
                            >
                              <Group
                                justify="space-between"
                                align="flex-start"
                                wrap="nowrap"
                                gap="xs"
                              >
                                <Box style={{ minWidth: 0, flex: '1 1 auto' }}>
                                  <Text size="xs" fw={600} lineClamp={1}>
                                    {item.modelName}
                                  </Text>
                                  <Group gap={6} wrap="wrap" mt={2}>
                                    <Badge
                                      size="xs"
                                      variant="light"
                                      color={CATEGORY_BADGE_COLORS[item.category]}
                                    >
                                      {item.categoryLabel}
                                    </Badge>
                                    <Text size="10px" c="dimmed" className="tabular-nums">
                                      {item.effectiveQty} шт. · {formatMoney(item.effectiveRevenue)}
                                      {item.serial ? ` · ${item.serial}` : ''}
                                    </Text>
                                    {item.statusLabel !== 'Продажа' &&
                                      item.statusLabel !== 'Ремонт выдан' && (
                                        <Badge size="xs" color="red" variant="light">
                                          {item.statusLabel}
                                        </Badge>
                                      )}
                                  </Group>
                                </Box>

                                <Box ta="right" style={{ flexShrink: 0 }}>
                                  <Text
                                    size="xs"
                                    fw={700}
                                    c="teal.8"
                                    className="tabular-nums"
                                  >
                                    +{formatMoney(item.netCommission)}
                                  </Text>
                                  <Text size="10px" c="dimmed" className="tabular-nums">
                                    {item.ruleBadge}
                                  </Text>
                                </Box>
                              </Group>
                            </UnstyledButton>
                          ))}
                        </Stack>
                      </Paper>
                    ))}
                  </Stack>
                )}
              </Box>
            </Stack>
          )}
        </Drawer>
      </Stack>
    </RequirePermission>
  );
}
