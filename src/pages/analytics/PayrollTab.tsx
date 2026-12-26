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
  ScrollArea,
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
  TrendingUp,
  UserCheck,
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
  calculatePayroll,
  type SellerPayrollSummary,
} from '../../features/analytics/calculatePayroll';
import {
  COMMISSION_MODE_LABELS,
  createDefaultPayrollRules,
  formatCategoryRuleBadge,
  getPeriodAdjustmentsMap,
  loadStoredPayrollState,
  PAYROLL_CATEGORY_ORDER,
  PAYROLL_STORAGE_KEY,
  saveStoredPayrollState,
  upsertPeriodAdjustment,
  type CommissionMode,
  type PayrollCategoryKey,
  type PayrollRulesConfig,
  type StoredPayrollStateV1,
} from '../../features/analytics/payrollRules';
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

  // Синхронизация между вкладками браузера по ключу crm_payroll_rules_v1
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PAYROLL_STORAGE_KEY) {
        setStoredState(loadStoredPayrollState());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const persistState = useCallback((updater: (prev: StoredPayrollStateV1) => StoredPayrollStateV1) => {
    setStoredState((prev) => {
      const next = updater(prev);
      saveStoredPayrollState(next);
      return next;
    });
  }, []);

  const updateRulesLive = useCallback(
    (patcher: (prevRules: PayrollRulesConfig) => PayrollRulesConfig) => {
      persistState((prev) => ({
        ...prev,
        rules: patcher(prev.rules),
      }));
    },
    [persistState],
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
        storeNetRevenueOverride: storeNetRevenue,
      }),
    [
      payrollSource.receipts,
      payrollSource.shifts,
      payrollSource.periodKey,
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
    const baseBeforeAdj = seller.shiftPay + seller.totalCommission - seller.refundDeduction;
    setAdjustmentDraft({
      sellerId: seller.sellerId,
      sellerName: seller.sellerName,
      baseBeforeAdjustments: baseBeforeAdj,
      bonus: seller.bonus,
      penalty: seller.penalty,
      comment: seller.adjustmentComment,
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
  const { totals } = payroll;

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
      ? 'Нет продаж'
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
            <Stack gap={4} style={{ minWidth: 0, flex: '1 1 240px' }}>
              <Group gap="xs" wrap="wrap" align="center">
                <Title order={5} lh={1.25}>
                  Расчёт зарплаты и мотивации продавцов
                </Title>
                <Badge variant="light" color="blue" className="tabular-nums">
                  {payrollSource.rangeLabel}
                </Badge>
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
              </Group>
            </Stack>

            <Group
              gap="xs"
              wrap="wrap"
              style={{ width: isMobile ? '100%' : 'auto', minWidth: 0 }}
            >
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

        {/* 2. Сводные KPI-карточки (SimpleGrid cols={{ base: 1, sm: 3 }}) */}
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          {/* Карточка 1: Общий фонд оплаты (ФОТ) */}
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
              Сотрудников: <b>{totals.sellersCount}</b> · Выходов/смен:{' '}
              <b>{totals.totalShiftsCount}</b>
            </Text>
          </Paper>

          {/* Карточка 2: Доля ФОТ от выручки */}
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

          {/* Карточка 3: Всего начислено комиссий */}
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
              {totals.totalRefundDeduction > 0
                ? ` · Возвраты: −${formatMoney(totals.totalRefundDeduction)}`
                : ''}
            </Text>
          </Paper>
        </SimpleGrid>

        {/* 3. Таблица начислений по продавцам (Десктоп: Table, Мобильный: адаптивные карточки) */}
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
                  Нажмите на строку продавца, чтобы открыть детализацию его смен и каждого чека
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
              <Stack align="center" gap="xs" maw={420} mx="auto">
                <ThemeIcon size={44} radius="xl" variant="light" color="gray">
                  <Briefcase size={22} />
                </ThemeIcon>
                <Text fw={700} size="sm" ta="center">
                  За выбранный период нет открытых смен и проведённых продаж
                </Text>
                <Text size="xs" c="dimmed" ta="center">
                  Выберите «Текущий месяц», «Прошлый месяц» или горизонт «90 дней», чтобы
                  сформировать расчётную ведомость по сотрудникам.
                </Text>
                <Group gap="xs" wrap="wrap" justify="center">
                  {period !== 'current_month' && (
                    <Button
                      size="xs"
                      variant="light"
                      color="blue"
                      onClick={() => onChangePeriod('current_month')}
                    >
                      Текущий месяц
                    </Button>
                  )}
                  {period !== 'prev_month' && (
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => onChangePeriod('prev_month')}
                    >
                      Прошлый месяц
                    </Button>
                  )}
                  {period !== '90d' && (
                    <Button
                      size="xs"
                      variant="subtle"
                      color="gray"
                      onClick={() => onChangePeriod('90d')}
                    >
                      За 90 дней
                    </Button>
                  )}
                </Group>
              </Stack>
            </Paper>
          ) : isMobile ? (
            /* Мобильные адаптивные карточки без горизонтального переполнения на 375px */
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
                          <Text fw={700} size="sm" lineClamp={1}>
                            {seller.sellerName}
                          </Text>
                          <Text size="11px" c="dimmed" className="tabular-nums">
                            Чеков: {seller.receiptsCount}
                            {seller.repairsCount > 0 ? ` · Ремонтов: ${seller.repairsCount}` : ''}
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
                            Смен (Фикс)
                          </Text>
                          <Text size="xs" fw={700} className="tabular-nums" lineClamp={1}>
                            {seller.shiftsCount} · {formatMoney(seller.shiftPay)}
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
                            Аксессуары и Услуги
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
            /* Десктопная таблица начислений */
            <Box style={{ overflowX: 'auto', maxWidth: '100%' }}>
              <Table verticalSpacing="sm" highlightOnHover style={{ minWidth: 780 }}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Сотрудник</Table.Th>
                    <Table.Th ta="right">Смен (Фикс ₽)</Table.Th>
                    <Table.Th ta="right">Смартфоны/Техника</Table.Th>
                    <Table.Th ta="right">Б/У</Table.Th>
                    <Table.Th ta="right">Аксессуары и Услуги</Table.Th>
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
                          <Group gap={6} wrap="nowrap" justify="space-between">
                            <Box style={{ minWidth: 0 }}>
                              <Text size="sm" fw={700} lineClamp={1}>
                                {seller.sellerName}
                              </Text>
                              <Group gap={6} wrap="wrap">
                                <Text size="11px" c="dimmed" className="tabular-nums">
                                  Чеков: {seller.receiptsCount}
                                  {seller.repairsCount > 0
                                    ? ` · Ремонтов: ${seller.repairsCount}`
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
                          </Group>
                        </Table.Td>

                        <Table.Td ta="right" className="tabular-nums">
                          <Text size="xs" fw={700}>
                            {formatMoney(seller.shiftPay)}
                          </Text>
                          <Text size="11px" c="dimmed">
                            {seller.shiftsCount} смен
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
                        {totals.totalShiftsCount} смен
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

        {/* 4. Модалка «Настройка ставок и правил мотивации» (мгновенный пересчёт) */}
        <Modal
      closeOnClickOutside={false}
          opened={rulesModalOpen}
          onClose={() => setRulesModalOpen(false)}
          fullScreen={isMobile}
          size="lg"
          title={
            <Group gap="xs">
              <ThemeIcon size={28} radius="md" variant="light" color="blue">
                <SlidersHorizontal size={15} />
              </ThemeIcon>
              <Text fw={700} size="sm">
                Правила мотивации и ставки комиссий
              </Text>
            </Group>
          }
        >
          <Stack gap="md">
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" style={{ alignItems: 'center' }}>
                <NumberInput
                  label="Фикс за выход / смену (₽)"
                  description="Начисляется за каждую отработанную смену за период"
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

                <Box pt={isMobile ? 0 : 12}>
                  <Switch
                    size="md"
                    color="teal"
                    checked={rules.deductRefunds}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      updateRulesLive((prev) => ({
                        ...prev,
                        deductRefunds: checked,
                      }));
                    }}
                    label="Вычитать возвраты из продаж продавца"
                    description="Автоматически удерживает комиссию по возвращённым товарам"
                  />
                </Box>
              </SimpleGrid>
            </Paper>

            <Stack gap="xs">
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                Ставки по товарным категориям и услугам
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

                      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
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

        {/* 5. Быстрая модалка редактирования Премии / Аванса за период в 1 клик */}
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
              <NumberInput
                label="Премия / Бонус за период (₽)"
                description="Перевыполнение плана, старший смены, конкурс продаж"
                min={0}
                max={10000000}
                step={500}
                thousandSeparator=" "
                suffix=" ₽"
                value={adjustmentDraft.bonus}
                onChange={(val) =>
                  setAdjustmentDraft((prev) =>
                    prev
                      ? { ...prev, bonus: Math.max(0, typeof val === 'number' ? val : Number(val) || 0) }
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

              <Group justify="space-between" wrap="wrap" gap="xs" className="crm-sticky-modal-footer">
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
          scrollAreaComponent={ScrollArea.Autosize}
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
              {/* Верхняя сводка по сотруднику */}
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
                    <Text size="11px" c="dimmed">
                      {selectedSeller.shiftsCount} × {formatMoney(rules.shiftFixRate)}
                    </Text>
                  </Box>

                  <Box>
                    <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                      Чистая комиссия
                    </Text>
                    <Text size="sm" fw={700} c="teal.8" className="tabular-nums">
                      {formatMoney(selectedSeller.netCommission)}
                    </Text>
                    <Text size="11px" c="dimmed">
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
                    <Text size="11px" c="dimmed">
                      Чеков: {selectedSeller.receiptsCount}
                    </Text>
                  </Box>
                </SimpleGrid>
              </Paper>

              {/* Разбивка по 5 категориям мотивации */}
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

              {/* Список смен / выходов */}
              <Box>
                <Group justify="space-between" align="center" mb={6}>
                  <Group gap={6}>
                    <CalendarCheck size={15} color="#2563EB" />
                    <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                      Отработанные смены ({selectedSeller.shiftsCount})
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

              {/* Почековая детализация продаж */}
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
                                    {item.soldQty > 1 ? ` ×${item.soldQty}` : ''}
                                  </Text>
                                  <Group gap={6} wrap="wrap" mt={2}>
                                    <Badge
                                      size="xs"
                                      variant="outline"
                                      color={CATEGORY_BADGE_COLORS[item.category]}
                                    >
                                      {item.categoryLabel} · {item.ruleBadge}
                                    </Badge>
                                    {item.serial && (
                                      <Text size="10px" c="dimmed" className="mono-imei">
                                        {item.serial}
                                      </Text>
                                    )}
                                    {(item.statusLabel === 'Возврат' ||
                                      item.statusLabel === 'Частичный возврат') && (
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
                                    c={item.netCommission > 0 ? 'teal.8' : 'dimmed'}
                                    className="tabular-nums"
                                  >
                                    +{formatMoney(item.netCommission)}
                                  </Text>
                                  <Text size="10px" c="dimmed" className="tabular-nums">
                                    {formatMoney(item.effectiveRevenue)}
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

export default PayrollTab;
