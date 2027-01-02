import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { AlertTriangle, Check, TrendingUp } from 'lucide-react';
import { useBatchRepriceStockItems } from '../../api/stock';
import type { StaffProfile, StockRow } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { recordStaffAudit } from '../../core/telemetry';
import { useResponsive } from '../../hooks/useResponsive';
import {
  findMarketBenchmarkForReceiving,
  useMarketPricesQuery,
} from '../../services/marketPricesService';
import { formatMoney } from '../../utils/format';

export type RepriceMode = 'percent' | 'amount' | 'fixed' | 'market';
export type RoundingMode = 'none' | '100' | '90' | '990';
export type MarketRowFilter = 'all' | 'above_market' | 'below_market';

const ROUNDING_OPTIONS: Array<{ value: RoundingMode; label: string }> = [
  { value: 'none', label: 'Без округления' },
  { value: '100', label: 'До 100 ₽' },
  { value: '90', label: 'До 90 ₽ (напр. 84 990)' },
  { value: '990', label: 'До 990 ₽' },
];

export function applySmartRounding(rawPrice: number, mode: RoundingMode): number {
  const clamped = Math.max(0, Math.round(rawPrice));
  if (mode === 'none' || clamped === 0) return clamped;
  if (mode === '100') {
    if (clamped < 150) return clamped;
    return Math.max(100, Math.round(clamped / 100) * 100);
  }
  if (mode === '90') {
    if (clamped < 200) return clamped;
    const base = Math.round(clamped / 100) * 100;
    return Math.max(190, base - 10);
  }
  // mode === '990'
  if (clamped < 1500) return clamped;
  const base = Math.max(1000, Math.round(clamped / 1000) * 1000);
  return Math.max(990, base - 10);
}

export function computeBatchRepricePrice(
  oldPrice: number,
  mode: RepriceMode,
  deltaValue: number,
  rounding: RoundingMode,
  marketBenchmarkPrice?: number | null,
): number {
  const safeOld = Math.max(0, Number(oldPrice) || 0);
  const safeDelta = Number(deltaValue) || 0;
  let computed = safeOld;
  if (mode === 'percent') {
    computed = safeOld * (1 + safeDelta / 100);
  } else if (mode === 'amount') {
    computed = safeOld + safeDelta;
  } else if (mode === 'market') {
    if (marketBenchmarkPrice != null && marketBenchmarkPrice > 0) {
      computed = Math.max(0, marketBenchmarkPrice + safeDelta);
    } else {
      return safeOld;
    }
  } else {
    computed = Math.max(0, safeDelta);
  }
  return applySmartRounding(computed, rounding);
}

export interface BatchRepriceModalProps {
  rows: StockRow[];
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  onApplied?: () => void;
}

export function BatchRepriceModal({
  rows,
  opened,
  onClose,
  staff,
  onApplied,
}: BatchRepriceModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const canReprice = perms.canViewCostPrice;
  const repriceMutation = useBatchRepriceStockItems(staff);
  const marketQuery = useMarketPricesQuery(opened && canReprice);
  const marketItems = marketQuery.data?.items ?? [];

  const [mode, setMode] = useState<RepriceMode>('percent');
  const [deltaValue, setDeltaValue] = useState<number>(5);
  const [rounding, setRounding] = useState<RoundingMode>('90');
  const [marketFilter, setMarketFilter] = useState<MarketRowFilter>('all');
  const [allowBelowCost, setAllowBelowCost] = useState<boolean>(false);
  const [updateCatalogBasePrice, setUpdateCatalogBasePrice] = useState<boolean>(false);
  const hasSerializedRows = useMemo(() => rows.some((r) => r.isSerialized), [rows]);

  useEffect(() => {
    if (!opened) return;
    setMode('percent');
    setDeltaValue(5);
    setRounding('90');
    setMarketFilter('all');
    setAllowBelowCost(false);
    setUpdateCatalogBasePrice(false);
  }, [opened]);

  const allPreviewRows = useMemo(() => {
    return rows.map((row) => {
      const oldPrice = Number(row.price ?? 0);
      const benchmark =
        marketItems.length > 0
          ? findMarketBenchmarkForReceiving({
              modelName: row.model,
              storage: row.memory,
              marketItems,
            })
          : null;
      const marketPrice = benchmark?.matchedItem.minCompetitorPrice ?? null;
      const newPrice = computeBatchRepricePrice(
        oldPrice,
        mode,
        deltaValue,
        rounding,
        marketPrice,
      );
      const diff = newPrice - oldPrice;
      const belowCost = row.cost != null && newPrice < row.cost;
      const newMargin = row.cost != null ? newPrice - row.cost : null;
      const vsMarket = marketPrice != null ? oldPrice - marketPrice : null;
      return {
        row,
        oldPrice,
        newPrice,
        diff,
        belowCost,
        marketPrice,
        marketSource: benchmark?.matchedItem.minCompetitorName ?? null,
        newMargin,
        vsMarket,
      };
    });
  }, [rows, mode, deltaValue, rounding, marketItems]);

  const marketStats = useMemo(() => {
    let matched = 0;
    let above = 0;
    let below = 0;
    for (const item of allPreviewRows) {
      if (item.marketPrice == null) continue;
      matched += 1;
      if (item.oldPrice > item.marketPrice) above += 1;
      else if (item.oldPrice < item.marketPrice) below += 1;
    }
    return { matched, above, below };
  }, [allPreviewRows]);

  const previewRows = useMemo(() => {
    if (marketFilter === 'above_market') {
      return allPreviewRows.filter(
        (item) => item.marketPrice != null && item.oldPrice > item.marketPrice,
      );
    }
    if (marketFilter === 'below_market') {
      return allPreviewRows.filter(
        (item) => item.marketPrice != null && item.oldPrice < item.marketPrice,
      );
    }
    return allPreviewRows;
  }, [allPreviewRows, marketFilter]);

  const belowCostCount = useMemo(
    () => previewRows.filter((item) => item.belowCost).length,
    [previewRows],
  );

  const changedCount = useMemo(
    () => previewRows.filter((item) => item.diff !== 0).length,
    [previewRows],
  );

  const canSubmit =
    canReprice &&
    previewRows.length > 0 &&
    changedCount > 0 &&
    (belowCostCount === 0 || allowBelowCost) &&
    !repriceMutation.isPending;

  const handleApply = async () => {
    if (!canSubmit) return;
    try {
      const entries = previewRows
        .filter((item) => item.diff !== 0)
        .map((item) => ({
          row: item.row,
          newPrice: item.newPrice,
        }));
      const res = await repriceMutation.mutateAsync({
        entries,
        options: { updateCatalogBasePrice },
      });
      recordStaffAudit({
        actorName: staff.fullName || staff.email,
        actorRole: perms.roleLabel,
        category: 'reprice',
        summary: `Массовая переоценка: обновлено ${res.updatedCount} поз. (режим: ${mode})`,
      });
      notifications.show({
        color: 'teal',
        title: 'Массовая переоценка выполнена',
        message: `Обновлены цены для ${res.updatedCount} поз. Синхронизация с WooCommerce запущена в фоне.`,
      });
      onApplied?.();
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось применить переоценку',
        message: err instanceof Error ? err.message : 'Проверьте права доступа и соединение',
      });
    }
  };

  if (!canReprice) return null;

  return (
    <Modal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="xl"
      radius="md"
      title={
        <Group gap="xs" align="center">
          <TrendingUp size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Массовая переоценка
          </Text>
          <Badge color="blue" variant="light" className="tabular-nums">
            {rows.length} поз.
          </Badge>
          {marketStats.matched > 0 && (
            <Badge color="indigo" variant="light" className="tabular-nums">
              Рынок найден: {marketStats.matched}
            </Badge>
          )}
        </Group>
      }
      styles={{
        body: { paddingBottom: 12 },
      }}
    >
      <Box className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          {/* 1. Режим переоценки */}
          <Box>
            <Text size="xs" fw={600} mb={6}>
              Способ расчёта новой цены
            </Text>
            <SegmentedControl
              fullWidth
              size={isMobile ? 'md' : 'sm'}
              value={mode}
              onChange={(val) => {
                const next = val as RepriceMode;
                setMode(next);
                if (next === 'percent') setDeltaValue(5);
                else if (next === 'amount') setDeltaValue(1000);
                else if (next === 'market') setDeltaValue(-500);
                else setDeltaValue(rows[0]?.price ?? 0);
              }}
              data={[
                { value: 'percent', label: 'На %' },
                { value: 'amount', label: 'На сумму (₽)' },
                { value: 'market', label: 'По рынку (±₽)' },
                { value: 'fixed', label: 'Единая цена' },
              ]}
            />
          </Box>

          {/* 2. Значение и умное округление */}
          <Paper
            p="sm"
            radius="md"
            withBorder
            style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
          >
            <Stack gap="sm">
              <Group align="flex-end" wrap="wrap" gap="sm">
                <NumberInput
                  label={
                    mode === 'percent'
                      ? 'Процент изменения (можно со знаком «-»)'
                      : mode === 'amount'
                        ? 'Сумма изменения в ₽ (можно со знаком «-»)'
                        : mode === 'market'
                          ? 'Сдвиг от мин. цены конкурентов (₽)'
                          : 'Новая единая розничная цена (₽)'
                  }
                  size={isMobile ? 'md' : 'sm'}
                  w={isMobile ? '100%' : 280}
                  min={mode === 'fixed' ? 0 : undefined}
                  thousandSeparator={mode === 'percent' ? undefined : ' '}
                  suffix={mode === 'percent' ? '%' : ' ₽'}
                  classNames={{ input: 'tabular-nums' }}
                  value={deltaValue}
                  onChange={(val) => setDeltaValue(Number(val) || 0)}
                />

                {mode === 'percent' && (
                  <Group gap={6} wrap="wrap">
                    {[-10, -5, 5, 10].map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        size="xs"
                        variant={deltaValue === preset ? 'filled' : 'default'}
                        color={preset < 0 ? 'orange' : 'teal'}
                        onClick={() => setDeltaValue(preset)}
                      >
                        {preset > 0 ? `+${preset}%` : `${preset}%`}
                      </Button>
                    ))}
                  </Group>
                )}

                {mode === 'amount' && (
                  <Group gap={6} wrap="wrap">
                    {[-2000, -1000, 1000, 2000].map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        size="xs"
                        variant={deltaValue === preset ? 'filled' : 'default'}
                        color={preset < 0 ? 'orange' : 'teal'}
                        onClick={() => setDeltaValue(preset)}
                      >
                        {preset > 0 ? `+${preset} ₽` : `${preset} ₽`}
                      </Button>
                    ))}
                  </Group>
                )}

                {mode === 'market' && (
                  <Group gap={6} wrap="wrap">
                    {[-1000, -500, 0, 500, 1000].map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        size="xs"
                        variant={deltaValue === preset ? 'filled' : 'default'}
                        color={preset < 0 ? 'orange' : preset === 0 ? 'blue' : 'teal'}
                        onClick={() => setDeltaValue(preset)}
                      >
                        {preset === 0 ? 'В рынок' : preset > 0 ? `+${preset} ₽` : `${preset} ₽`}
                      </Button>
                    ))}
                  </Group>
                )}
              </Group>

              {mode === 'market' && marketStats.matched === 0 && !marketQuery.isLoading && (
                <Text size="xs" c="orange.7">
                  По выбранным товарам не найдены ориентиры в Мониторинге цен — их цены останутся без изменений.
                </Text>
              )}

              <Box>
                <Text size="xs" fw={600} mb={6}>
                  Умное округление
                </Text>
                <Group gap={6} wrap="wrap">
                  {ROUNDING_OPTIONS.map((opt) => (
                    <Button
                      key={opt.value}
                      type="button"
                      size="compact-sm"
                      radius="xl"
                      variant={rounding === opt.value ? 'filled' : 'default'}
                      color={rounding === opt.value ? 'blue' : 'gray'}
                      onClick={() => setRounding(opt.value)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </Group>
              </Box>
            </Stack>
          </Paper>

          {hasSerializedRows && (
            <Checkbox
              size="xs"
              checked={updateCatalogBasePrice}
              onChange={(e) => setUpdateCatalogBasePrice(e.currentTarget.checked)}
              data-testid="batch-reprice-update-catalog-checkbox"
              label="Обновить также базовую цену карточки модели (для сайта и будущих приходов; при переоценке отдельных Б/У устройств оставьте выключенным)"
            />
          )}

          {/* Предупреждение о цене ниже закупочной */}
          {belowCostCount > 0 && (
            <Alert
              color="red"
              variant="light"
              icon={<AlertTriangle size={16} />}
              title={`Внимание: ${belowCostCount} поз. окажутся ниже закупочной цены`}
            >
              <Stack gap="xs">
                <Text size="xs">
                  По части выбранных товаров новая розничная цена меньше себестоимости закупки.
                  Подтвердите ниже, если вы действительно хотите продавать в минус (например, распродажа залежавшихся остатков).
                </Text>
                <Checkbox
                  size="sm"
                  color="red"
                  checked={allowBelowCost}
                  onChange={(e) => setAllowBelowCost(e.currentTarget.checked)}
                  label="Подтверждаю установку цены ниже закупочной"
                />
              </Stack>
            </Alert>
          )}

          {/* 3. Таблица предпросмотра Было -> Стало */}
          <Box>
            <Group justify="space-between" align="center" mb={6} wrap="wrap" gap="xs">
              <Group gap={6} wrap="wrap">
                <Text size="xs" fw={600} c="dimmed">
                  Предпросмотр «Было → Стало»
                </Text>
                {marketStats.matched > 0 && (
                  <Group gap={4}>
                    <Button
                      type="button"
                      size="compact-xs"
                      radius="xl"
                      variant={marketFilter === 'all' ? 'filled' : 'default'}
                      color="blue"
                      onClick={() => {
                        setMarketFilter('all');
                        setAllowBelowCost(false);
                      }}
                    >
                      Все ({allPreviewRows.length})
                    </Button>
                    <Button
                      type="button"
                      size="compact-xs"
                      radius="xl"
                      variant={marketFilter === 'above_market' ? 'filled' : 'default'}
                      color="orange"
                      onClick={() => {
                        setMarketFilter('above_market');
                        setAllowBelowCost(false);
                      }}
                    >
                      Выше рынка ({marketStats.above})
                    </Button>
                    <Button
                      type="button"
                      size="compact-xs"
                      radius="xl"
                      variant={marketFilter === 'below_market' ? 'filled' : 'default'}
                      color="teal"
                      onClick={() => {
                        setMarketFilter('below_market');
                        setAllowBelowCost(false);
                      }}
                    >
                      Ниже рынка ({marketStats.below})
                    </Button>
                  </Group>
                )}
              </Group>
              <Badge size="sm" variant="light" color="teal" className="tabular-nums">
                Изменится: {changedCount} из {previewRows.length}
              </Badge>
            </Group>

            <Paper
              p={0}
              radius="md"
              withBorder
              style={{ borderColor: '#E2E8F0', overflow: 'hidden' }}
            >
              <ScrollArea.Autosize mah={280}>
                <Table verticalSpacing="xs" horizontalSpacing="sm" highlightOnHover>
                  <Table.Thead style={{ backgroundColor: '#F8FAFC' }}>
                    <Table.Tr>
                      <Table.Th>Модель / IMEI</Table.Th>
                      <Table.Th style={{ textAlign: 'right' }}>Закуп</Table.Th>
                      <Table.Th style={{ textAlign: 'right' }}>Рынок</Table.Th>
                      <Table.Th style={{ textAlign: 'right' }}>Было</Table.Th>
                      <Table.Th style={{ textAlign: 'right' }}>Стало</Table.Th>
                      <Table.Th style={{ textAlign: 'right' }}>Новая маржа</Table.Th>
                      <Table.Th style={{ textAlign: 'right' }}>Разница</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {previewRows.map(
                      ({ row, oldPrice, newPrice, diff, belowCost, marketPrice, newMargin }) => (
                        <Table.Tr
                          key={row.rowId}
                          style={{
                            backgroundColor: belowCost ? '#FEF2F2' : undefined,
                          }}
                        >
                          <Table.Td>
                            <Text size="xs" fw={600} lineClamp={1}>
                              {row.model}
                            </Text>
                            {(row.imei || row.serialNo) && (
                              <Text size="11px" c="dimmed" className="mono-imei">
                                {row.imei || row.serialNo}
                              </Text>
                            )}
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text size="xs" c="dimmed" className="tabular-nums">
                              {row.cost != null ? formatMoney(row.cost) : '—'}
                            </Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text size="xs" c={marketPrice != null ? 'indigo.7' : 'dimmed'} className="tabular-nums">
                              {marketPrice != null ? formatMoney(marketPrice) : '—'}
                            </Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text size="xs" c="dimmed" className="tabular-nums">
                              {formatMoney(oldPrice)}
                            </Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text
                              size="xs"
                              fw={700}
                              c={belowCost ? 'red.7' : 'dark'}
                              className="tabular-nums"
                            >
                              {formatMoney(newPrice)}
                            </Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text
                              size="xs"
                              fw={600}
                              c={
                                newMargin == null
                                  ? 'dimmed'
                                  : newMargin < 0
                                    ? 'red.7'
                                    : 'teal.7'
                              }
                              className="tabular-nums"
                            >
                              {newMargin != null ? formatMoney(newMargin) : '—'}
                            </Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Badge
                              size="xs"
                              variant="light"
                              color={diff > 0 ? 'teal' : diff < 0 ? 'orange' : 'gray'}
                              className="tabular-nums"
                            >
                              {diff > 0 ? `+${formatMoney(diff)}` : formatMoney(diff)}
                            </Badge>
                          </Table.Td>
                        </Table.Tr>
                      ),
                    )}
                  </Table.Tbody>
                </Table>
              </ScrollArea.Autosize>
            </Paper>
          </Box>
        </Stack>

        <Box className="crm-modal-sticky-footer">
          <Group justify="flex-end" gap="sm" wrap="wrap">
            <Button
              type="button"
              variant="default"
              size={isMobile ? 'md' : 'sm'}
              onClick={onClose}
            >
              Отмена
            </Button>
            <Button
              type="button"
              color="blue"
              size={isMobile ? 'md' : 'sm'}
              leftSection={<Check size={15} />}
              loading={repriceMutation.isPending}
              disabled={!canSubmit}
              onClick={() => void handleApply()}
            >
              Применить цены ({changedCount})
            </Button>
          </Group>
        </Box>
      </Box>
    </Modal>
  );
}
