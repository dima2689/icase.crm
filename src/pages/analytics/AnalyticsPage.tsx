import { useEffect, useMemo, useState } from 'react';
import { AreaChart, BarChart, DonutChart } from '@mantine/charts';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  ColorSwatch,
  Group,
  Paper,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Tabs,
  Text,
  ThemeIcon,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Clock,
  Coins,
  CreditCard,
  FileSpreadsheet,
  PackageCheck,
  PieChart as PieChartIcon,
  Receipt,
  RefreshCw,
  TrendingUp,
  Trophy,
  Wallet,
} from 'lucide-react';
import {
  ANALYTICS_PERIOD_LABELS,
  useAnalyticsData,
  type AnalyticsPeriod,
} from '../../api/analytics';
import type { StaffProfile, StorePoint } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { useVisibleLocations } from '../../hooks/useVisibleLocations';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useResponsive } from '../../hooks/useResponsive';
import { exportAnalyticsToExcel } from '../../utils/excelExport';
import { formatMoney } from '../../utils/format';
import { CrmErrorBoundary } from '../../components/CrmErrorBoundary';
import { PayrollTab } from './PayrollTab';

export interface AnalyticsPageProps {
  staff: StaffProfile;
  stores: StorePoint[];
  onNavigateToDeadStock: (locationId?: string) => void;
}

type AnalyticsTabKey = 'overview' | 'payroll';

const PERIOD_OPTIONS: Array<{ value: AnalyticsPeriod; label: string }> = [
  { value: 'today', label: 'Сегодня' },
  { value: '7d', label: '7 дней' },
  { value: '30d', label: '30 дней' },
  { value: '90d', label: '90 дней' },
  { value: 'current_month', label: 'Текущий месяц' },
  { value: 'prev_month', label: 'Прошлый месяц' },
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

export function AnalyticsPage({
  staff,
  stores: storesProp,
  onNavigateToDeadStock,
}: AnalyticsPageProps) {
  const { locations: stores, archivedIdsSet } = useVisibleLocations(storesProp);
  const archivedIdsList = useMemo(() => Array.from(archivedIdsSet), [archivedIdsSet]);
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;

  const [activeTab, setActiveTab] = usePersistedState<AnalyticsTabKey>('crm_page_analytics_tab', 'overview');
  const [period, setPeriod] = usePersistedState<AnalyticsPeriod>('crm_page_analytics_period', '30d');
  const [locationId, setLocationId] = usePersistedState<string>('crm_page_analytics_location', 'all');
  const [exportingExcel, setExportingExcel] = useState(false);

  useEffect(() => {
    if (
      locationId !== 'all' &&
      stores.length > 0 &&
      !stores.some((st) => st.id === locationId)
    ) {
      setLocationId('all');
    }
  }, [locationId, stores]);

  const analyticsQuery = useAnalyticsData({
    period,
    locationId,
    staff,
    stores,
    archivedIds: archivedIdsList,
  });

  const { data, isLoading, isFetching, isError, error, refetch } = analyticsQuery;
  const { kpis } = data;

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

  const selectedLocationLabel = useMemo(() => {
    if (locationId === 'all') return 'Все активные точки';
    return stores.find((s) => s.id === locationId)?.name || 'Выбранная точка';
  }, [locationId, stores]);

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

  const hasPaymentActivity = useMemo(
    () => data.paymentsBreakdown.some((p) => p.amount > 0),
    [data.paymentsBreakdown],
  );

  const handleExportSummary = async () => {
    setExportingExcel(true);
    try {
      await exportAnalyticsToExcel({
        periodLabel: ANALYTICS_PERIOD_LABELS[period],
        locationLabel: selectedLocationLabel,
        canViewCostPrice: showCost,
        kpis,
        dailySeries: data.dailySeries,
        categoriesBreakdown: data.categoriesBreakdown,
        paymentsBreakdown: data.paymentsBreakdown,
        sellersLeaderboard: data.sellersLeaderboard,
        topDeadStock: data.topDeadStock,
      });
      notifications.show({
        color: 'teal',
        title: 'Сводка аналитики выгружена (.xlsx)',
        message: `Период: ${ANALYTICS_PERIOD_LABELS[period]} · ${selectedLocationLabel}`,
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

  if (!perms.canViewAnalytics) {
    return null;
  }

  return (
    <RequirePermission permission="canViewAnalytics">
      <Stack gap="md" className="crm-page-shell" style={{ minWidth: 0, maxWidth: '100%' }}>
        {/* 1. Верхняя панель управления + Вкладки «Обзор и графики» | «Зарплата и KPI» */}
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
                  <Title order={3} lh={1.2}>
                    Аналитика
                  </Title>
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
                    Экспорт сводки (.xlsx)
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
              </Group>
            </Group>

            <Tabs
              value={activeTab}
              onChange={(val) => setActiveTab((val as AnalyticsTabKey) || 'overview')}
              color="blue"
            >
              <Tabs.List style={{ flexWrap: 'wrap' }}>
                <Tabs.Tab value="overview" leftSection={<BarChart3 size={15} />}>
                  Обзор и графики
                </Tabs.Tab>
                {perms.canViewAnalytics && (
                  <Tabs.Tab value="payroll" leftSection={<Coins size={15} />}>
                    Зарплата и KPI
                  </Tabs.Tab>
                )}
              </Tabs.List>
            </Tabs>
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
            {/* 2. Сетка KPI-карточек */}
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
              {/* Карточка 1: Выручка */}
              <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Выручка
                  </Text>
                  <ThemeIcon size={30} radius="md" variant="light" color="blue" style={{ flexShrink: 0 }}>
                    <TrendingUp size={16} />
                  </ThemeIcon>
                </Group>
                {isLoading ? (
                  <Skeleton height={32} radius="sm" />
                ) : (
                  <Text size="xl" fw={800} c="blue.7" className="tabular-nums">
                    {formatMoney(kpis.revenue)}
                  </Text>
                )}
                <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
                  Возвраты за период:{' '}
                  <Text span fw={600} c={kpis.refundsTotal > 0 ? 'red.7' : 'dimmed'}>
                    {formatMoney(kpis.refundsTotal)}
                  </Text>
                </Text>
              </Paper>

              {/* Карточка 2: Валовая маржа */}
              <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Валовая маржа
                  </Text>
                  <ThemeIcon size={30} radius="md" variant="light" color="teal" style={{ flexShrink: 0 }}>
                    <Wallet size={16} />
                  </ThemeIcon>
                </Group>
                {isLoading ? (
                  <Skeleton height={32} radius="sm" />
                ) : showCost && kpis.marginRub != null ? (
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text
                      size="xl"
                      fw={800}
                      c={kpis.marginRub >= 0 ? 'teal.7' : 'red.7'}
                      className="tabular-nums"
                    >
                      {formatMoney(kpis.marginRub)}
                    </Text>
                    <Badge
                      size="md"
                      variant="light"
                      color={(kpis.marginPct ?? 0) >= 15 ? 'teal' : 'orange'}
                      className="tabular-nums"
                    >
                      {(kpis.marginPct ?? 0).toFixed(1)}%
                    </Badge>
                  </Group>
                ) : (
                  <Badge color="gray" variant="light" size="md">
                    Доступ к себестоимости ограничен
                  </Badge>
                )}
                <Text size="xs" c="dimmed" mt={6}>
                  {showCost
                    ? 'Чистая прибыль с продаж и выданных ремонтов'
                    : 'Включите право просмотра закупки для расчёта маржи'}
                </Text>
              </Paper>

              {/* Карточка 3: Продажи и средний чек */}
              <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Продажи и средний чек
                  </Text>
                  <ThemeIcon size={30} radius="md" variant="light" color="indigo" style={{ flexShrink: 0 }}>
                    <Receipt size={16} />
                  </ThemeIcon>
                </Group>
                {isLoading ? (
                  <Skeleton height={32} radius="sm" />
                ) : (
                  <Text size="xl" fw={800} className="tabular-nums">
                    {formatMoney(kpis.averageCheck)}
                  </Text>
                )}
                <Text size="xs" c="dimmed" mt={6} className="tabular-nums">
                  Проведено чеков: <b>{kpis.receiptsCount} шт.</b>
                </Text>
              </Paper>

              {/* Карточка 4: Залежавшийся товар (30+ дн.) — кликабельный переход на /stock */}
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
                      Залежавшийся товар (30+ дн.)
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
                        ? `Критично 60+ дн.: ${kpis.deadStock60Count} поз.`
                        : 'Открыть фильтр 30+ дн. на Складе'}
                    </Text>
                    <ArrowRight size={14} color="#EA580C" style={{ flexShrink: 0 }} />
                  </Group>
                </Paper>
              </UnstyledButton>
            </SimpleGrid>

            {/* 3. Основной график — «Динамика выручки и маржи» (AreaChart) */}
            <Paper
              p="md"
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', minWidth: 0 }}
            >
              <Group justify="space-between" align="center" mb="md" wrap="wrap" gap="xs">
                <Box>
                  <Title order={5}>Динамика выручки и маржи</Title>
                  <Text size="xs" c="dimmed">
                    Ежедневная чистая выручка (за вычетом возвратов)
                    {showCost ? ' и валовая прибыль' : ''}
                  </Text>
                </Box>
                <Badge variant="light" color="blue" className="tabular-nums">
                  {ANALYTICS_PERIOD_LABELS[period]}
                </Badge>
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
                  <Stack align="center" gap="xs" maw={360}>
                    <ThemeIcon size={44} radius="xl" variant="light" color="gray">
                      <BarChart3 size={22} />
                    </ThemeIcon>
                    <Text fw={700} size="sm" ta="center">
                      За выбранный период нет продаж
                    </Text>
                    <Text size="xs" c="dimmed" ta="center">
                      Попробуйте переключить горизонт на «Текущий месяц», «Прошлый месяц» или
                      «90 дней», либо выбрать «Все точки».
                    </Text>
                    {period !== '90d' && (
                      <Button
                        size="xs"
                        variant="light"
                        color="blue"
                        onClick={() => setPeriod('90d')}
                      >
                        Показать за 90 дней
                      </Button>
                    )}
                  </Stack>
                </Paper>
              ) : (
                <CrmErrorBoundary compact resetKey={`${period}:${locationId}`} sectionTitle="График динамики выручки">
                  <Box style={{ width: '100%', minWidth: 0 }}>
                    <AreaChart
                      h={300}
                      data={data.dailySeries}
                      dataKey="date"
                      series={areaSeries}
                      curveType="monotone"
                      withLegend
                      withGradient
                      withDots={data.dailySeries.length <= 14}
                      gridAxis="xy"
                      tickLine="y"
                      yAxisProps={{
                        width: isMobile ? 58 : 84,
                        tickFormatter: formatAxisRub,
                      }}
                      valueFormatter={formatTooltipRub}
                    />
                  </Box>
                </CrmErrorBoundary>
              )}
            </Paper>

            {/* 4. Два графика в ряд: «Выручка по категориям» (DonutChart) и «Способы оплаты» (BarChart) */}
            <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="sm">
              {/* Слева — «Выручка по категориям» */}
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
                        Структура продаж по ключевым направлениям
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
                    <CrmErrorBoundary compact resetKey={`${period}:${locationId}`} sectionTitle="Диаграмма категорий">
                      <Box style={{ display: 'flex', justifyContent: 'center', flex: '0 0 auto' }}>
                        <DonutChart
                          size={isMobile ? 168 : 196}
                          thickness={26}
                          paddingAngle={2}
                          data={data.categoriesBreakdown}
                          tooltipDataSource="segment"
                          chartLabel={formatAxisRub(kpis.revenue)}
                          valueFormatter={formatTooltipRub}
                        />
                      </Box>
                    </CrmErrorBoundary>

                    <Stack gap={8} style={{ flex: '1 1 210px', minWidth: 0 }}>
                      {data.categoriesBreakdown.map((cat) => (
                        <Group
                          key={cat.name}
                          justify="space-between"
                          align="center"
                          wrap="nowrap"
                          gap="xs"
                        >
                          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
                            <ColorSwatch
                              size={12}
                              color={SWATCH_HEX_BY_MANTINE_COLOR[cat.color] || '#228BE6'}
                            />
                            <Text size="xs" fw={600} lineClamp={1}>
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

              {/* Справа — «Способы оплаты» */}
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
                        Наличные, банковские карты, СБП и зачёт Trade-In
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
                        resetKey={`${period}:${locationId}`}
                        sectionTitle="График способов оплаты"
                      >
                        <BarChart
                          h={210}
                          data={data.paymentsBreakdown}
                          dataKey="method"
                          series={[{ name: 'amount', label: 'Сумма', color: 'blue.6' }]}
                          gridAxis="y"
                          tickLine="y"
                          maxBarWidth={48}
                          barProps={{ radius: [6, 6, 0, 0] }}
                          yAxisProps={{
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
                          <Text size="10px" c="dimmed" fw={600}>
                            {p.method} · {p.sharePct.toFixed(0)}%
                          </Text>
                          <Text size="xs" fw={700} className="tabular-nums" lineClamp={1}>
                            {formatMoney(p.amount)}
                          </Text>
                        </Paper>
                      ))}
                    </SimpleGrid>
                  </Stack>
                )}
              </Paper>
            </SimpleGrid>

            {/* 5. Нижний блок таблиц: «Рейтинг продавцов» и «Требуют внимания (Dead Stock)» */}
            <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="sm">
              {/* Слева — «Рейтинг продавцов» */}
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
                      <Title order={5}>Рейтинг продавцов</Title>
                      <Text size="xs" c="dimmed">
                        Вклад сотрудников в выручку и средний чек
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
                      За выбранный период нет проведённых чеков по сотрудникам
                    </Text>
                  </Paper>
                ) : (
                  <Box style={{ overflowX: 'auto', maxWidth: '100%' }}>
                    <Table verticalSpacing="xs" highlightOnHover style={{ minWidth: 420 }}>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>Продавец и доля</Table.Th>
                          <Table.Th ta="right">Чеки</Table.Th>
                          <Table.Th ta="right">Ср. чек</Table.Th>
                          <Table.Th ta="right">Выручка</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {data.sellersLeaderboard.map((seller, idx) => (
                          <Table.Tr key={seller.staffId}>
                            <Table.Td style={{ minWidth: 160 }}>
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
                        Топ-10 самых залежавшихся позиций на складе (30+ дн.)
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
                        Неликвидных остатков (30+ дн.) не обнаружено
                      </Text>
                      <Text size="xs" c="teal.8" ta="center">
                        Все товары на выбранном складе поступили менее 30 дней назад.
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
          </Stack>
        )}
      </Stack>
    </RequirePermission>
  );
}

export default AnalyticsPage;
