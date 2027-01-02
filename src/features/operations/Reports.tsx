import { useState } from 'react';
import { Alert, Button, Divider, Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { getPeriodWindow, useAnalyticsData, type AnalyticsAggregatedData } from '../../api/analytics';
import { readLedger } from '../../api/operations/ledger';
import { useModuleConfig } from '../../core/config';
import { formatMoney, formatPercent, fromKopeks } from '../../core/format';
import { MoneyInput } from '../../core/ui';
import { queryKeys } from '../../core/workspace/queryKeys';
import { loadStoredAnalyticsSettings } from '../../services/analytics/analyticsSettings';
import { calculatePayroll } from '../../services/analytics/calculatePayroll';
import { getPeriodAdjustmentsMap, loadStoredPayrollState } from '../../services/analytics/payrollRules';
import { operatingResult } from '../../services/operations/finance';
import { dayKey } from '../../services/operations/queues';
import type { CenterProps } from './OperationsButton';

export type WindowKey = '7d' | '30d' | '90d';

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Paper withBorder p="sm">
      <Text size="xs" c="dimmed">{label}</Text>
      <Text fw={600}>{value}</Text>
    </Paper>
  );
}

function Comparison({ data }: { data: AnalyticsAggregatedData }) {
  const { comparison: c, kpis: k } = data;
  const [loss, setLoss] = useState(false);
  const items = data.topProductsAbc.filter(i => !loss || (i.margin != null && i.margin <= 0));
  const pct = (n: number | null | undefined) => formatPercent(n, { signed: true });
  const peak = [...data.dailySeries].sort((a, b) => b.revenue - a.revenue)[0];
  return (
    <Stack gap="sm">
      <Text size="sm">Изменения к периоду {c?.prevRangeLabel ?? '—'}</Text>
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
        <Metric label={'Выручка · ' + pct(c?.revenueDeltaPct)} value={formatMoney(k.revenue)} />
        <Metric label={'Маржа · ' + pct(c?.marginDeltaPct)} value={formatMoney(k.marginRub)} />
        <Metric label={'Чеки и выдачи · ' + pct(c?.receiptsDeltaPct)} value={String(k.receiptsCount)} />
        <Metric label={'Средний чек · ' + pct(c?.averageCheckDeltaPct)} value={formatMoney(k.averageCheck)} />
      </SimpleGrid>
      {peak && peak.revenue > 0 && <Text size="sm">Лучший день · {peak.date} · {formatMoney(peak.revenue)}</Text>}
      <Text fw={600}>Источники выручки</Text>
      {data.categoriesBreakdown.map(r => <Text key={r.name} size="sm">
        {r.name} · {formatPercent(r.sharePct)} · {formatMoney(r.value)} · маржа {formatMoney(r.margin)}
      </Text>)}
      <Group justify="space-between">
        <Text fw={600}>Топ-30 по выручке</Text>
        <Button size="xs" variant="light" onClick={() => setLoss(!loss)}>{loss ? 'Все позиции' : 'Без прибыли'}</Button>
      </Group>
      {items.length === 0 && <Text size="sm" c="dimmed">Нет позиций по фильтру</Text>}
      {items.map(i => <Paper key={i.key} p="sm" withBorder>
        <Text size="sm" fw={600}>{i.abcClass} · {i.name} × {i.qty}</Text>
        <Text size="sm">Выручка {formatMoney(i.revenue)} · маржа {formatMoney(i.margin)} · доля {formatPercent(i.sharePct)}</Text>
      </Paper>)}
      <Text fw={600}>Медленные остатки от {k.deadStockWarnDays} дней</Text>
      <Text size="sm">{k.deadStock30Units} шт. · по себестоимости {formatMoney(k.deadStock30CostRub)}</Text>
      {data.topDeadStock.map(i => <Text size="sm" key={i.rowId}>{i.model} · {i.days} дн. · {i.qty} шт.</Text>)}
    </Stack>
  );
}

function Ledger({ point, actor, from, until }: { point: string; actor: string; from: string; until: string }) {
  const q = useQuery({ queryKey: queryKeys.operations(point, actor, 'ledger', from, until),
    queryFn: () => readLedger(point, from, until), gcTime: 0, retry: false });
  if (q.isError) return <Alert color="orange">Журнал движения денег недоступен</Alert>;
  if (q.isFetching || !q.data) return <Text size="sm">Читаем журнал…</Text>;
  return (
    <Stack gap="xs">
      <Text fw={600}>Движение денег по точке</Text>
      <Text size="xs" c="dimmed">Отдельная сверка по дате операции. Переводы и отмены исключены. Повторно из прибыли суммы не вычитаются.</Text>
      <Text size="sm">Приход {formatMoney(fromKopeks(q.data.income))} · расход {formatMoney(fromKopeks(q.data.expense))}</Text>
      {q.data.groups.map(([name, value]) => <Text key={name} size="sm">{name} · {formatMoney(fromKopeks(value))}</Text>)}
      <Metric label="Изменение по журналу" value={formatMoney(fromKopeks(q.data.balance))} />
    </Stack>
  );
}

export function Reports({ context, period, finance }: {
  context: CenterProps; period: WindowKey; finance: boolean;
}) {
  const { store, stores, staff, archivedIds } = context;
  const [settings] = useState(loadStoredAnalyticsSettings);
  const [pay] = useState(loadStoredPayrollState);
  const [extra, change] = useState(0);
  const { config } = useModuleConfig();
  const q = useAnalyticsData({ period, staff, locationId: store.id, stores, archivedIds, settings, operationsReport: true });
  if (q.isError) return <Alert color="orange">Не удалось сверить все документы и себестоимость. Обновите отчёт.</Alert>;
  if (q.isLoading || q.isFetching) return <Text size="sm">Считаем показатели…</Text>;
  const { kpis: k, payrollSource: src, operatingExpenses: e } = q.data;
  if (!finance) return <Comparison data={q.data} />;
  const window = getPeriodWindow(period);
  const payroll = settings.includePayrollInPnl ? calculatePayroll({
    receipts: src.receipts, shifts: src.shifts, rules: pay.rules,
    adjustments: getPeriodAdjustmentsMap(pay.adjustments, src.periodKey),
    periodKey: src.periodKey, daysCount: src.daysCount, storeNetRevenueOverride: k.revenue,
    coveredRetailShiftDaysBySeller: src.coveredRetailShiftDaysBySeller,
  }).totals.totalPayout : 0;
  const cashEnabled = settings.includeCashoutInPnl && config.analytics.logic.deductExpensesFromNetProfit;
  const cash = cashEnabled ? e.cashoutExpensesRub : 0;
  const costs = [e.acquiringFeeRub, payroll, cash, e.fixedOpexProratedRub];
  const net = operatingResult(k.marginRub, costs, 0);
  const scenario = operatingResult(k.marginRub, costs, extra);
  return (
    <Stack gap="sm">
      <Text size="sm">Оценка по настройкам аналитики · продаж {k.posReceiptsCount} · выдач сервиса {k.repairsCount}</Text>
      <Text size="xs" c="dimmed">Возвраты отнесены к исходной продаже. Зарплата, корректировки и постоянные расходы взяты из общих настроек. Сверьте распределение между точками.</Text>
      {q.data.zeroCostItems.length > 0 && <Alert color="orange">
        Проверьте себестоимость позиций без закупочной цены · {q.data.zeroCostItems.length}
      </Alert>}
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
        <Metric label="Продажи и ремонты" value={formatMoney(k.grossRevenueBeforeRefunds)} />
        <Metric label="Возвраты" value={formatMoney(k.refundsTotal)} />
        <Metric label="Выручка после возвратов" value={formatMoney(k.revenue)} />
        <Metric label="Себестоимость с запчастями" value={formatMoney(e.cogsRub)} />
        <Metric label="Маржа" value={formatMoney(k.marginRub)} />
        <Metric label="Эквайринг" value={formatMoney(e.acquiringFeeRub)} />
        <Metric label="Зарплата" value={settings.includePayrollInPnl ? formatMoney(payroll) : 'Отключена'} />
        <Metric label="Расходы кассы" value={cashEnabled ? formatMoney(cash) : 'Отключены'} />
      </SimpleGrid>
      <Text size="sm" fw={600}>Постоянные расходы · {formatMoney(e.fixedOpexProratedRub)}</Text>
      {e.fixedOpexBreakdown.map(r => <Text size="sm" key={r.id}>{r.name} · {formatMoney(r.periodAmountRub)}</Text>)}
      <Metric label="Расчётный результат" value={formatMoney(net == null ? null : fromKopeks(net))} />
      <MoneyInput label="Дополнительный расход для проверки сценария" description="Только для расчёта, без проводки"
        max={999999999} value={extra} onChange={change} />
      {extra > 0 && <Text size="sm">После расхода · {formatMoney(scenario == null ? null : fromKopeks(scenario))}</Text>}
      <Divider />
      <Ledger point={store.id} actor={staff.id} from={dayKey(window.start)} until={dayKey(window.endExclusive)} />
    </Stack>
  );
}
