import {
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Paper,
  Popover,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { ChevronDown, Sparkles, TrendingUp } from 'lucide-react';
import { formatMoney } from '../../utils/format';
import type { ReceivingMarketBenchmarkResult } from '../../services/marketPricesService';

export interface ReceivingMarketPriceAdvisorProps {
  benchmark: ReceivingMarketBenchmarkResult | null;
  showCost: boolean;
  canViewMarket: boolean;
  condition?: 'new' | 'used';
  activeStorage?: string;
  currentPurchasePrice: number;
  currentRetailPrice: number;
  onApplyPurchasePrice?: (price: number) => void;
  onApplyRetailPrice: (price: number) => void;
  onSelectSiblingStorage?: (storage: string) => void;
}

export function ReceivingMarketPriceAdvisor({
  benchmark,
  showCost,
  canViewMarket,
  condition = 'new',
  activeStorage = '',
  currentPurchasePrice,
  currentRetailPrice,
  onApplyPurchasePrice,
  onApplyRetailPrice,
  onSelectSiblingStorage,
}: ReceivingMarketPriceAdvisorProps) {
  if (!canViewMarket || !benchmark) {
    return null;
  }

  const { matchedItem, resolvedTitle, presetCompetitorMinus500, presetCostPlus10Pct, siblingStorages } =
    benchmark;

  const bestSupplierPrice = showCost ? matchedItem.bestSupplierPrice : null;
  const minCompetitorPrice = matchedItem.minCompetitorPrice;

  if (bestSupplierPrice == null && minCompetitorPrice == null) {
    return null;
  }

  const effectiveCostBasis =
    showCost && currentPurchasePrice > 0
      ? currentPurchasePrice
      : bestSupplierPrice != null && bestSupplierPrice > 0
        ? bestSupplierPrice
        : 0;

  const liveMarginRub =
    showCost && currentRetailPrice > 0 && effectiveCostBasis > 0
      ? Math.round(currentRetailPrice - effectiveCostBasis)
      : null;

  const liveMarginPct =
    liveMarginRub != null && currentRetailPrice > 0
      ? Math.round((liveMarginRub / currentRetailPrice) * 1000) / 10
      : null;

  const diffVsCompetitorRub =
    currentRetailPrice > 0 && minCompetitorPrice != null
      ? Math.round(currentRetailPrice - minCompetitorPrice)
      : null;

  const overpaySupplierRub =
    showCost &&
    bestSupplierPrice != null &&
    currentPurchasePrice > bestSupplierPrice + 1000
      ? Math.round(currentPurchasePrice - bestSupplierPrice)
      : null;

  const competitorEntries = Object.entries(matchedItem.competitors ?? {})
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0)
    .sort((a, b) => a[1] - b[1]);

  return (
    <Paper
      p="xs"
      radius="md"
      data-testid="receiving-market-advisor"
      style={{
        backgroundColor: '#F8FAFC',
        border: '1px solid #BFDBFE',
      }}
    >
      <Stack gap={6}>
        {/* 1. Заголовок найденной рыночной позиции + живая маржа и позиция к рынку */}
        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
          <Group gap={6} align="center" wrap="wrap">
            <TrendingUp size={14} color="#2563EB" style={{ flexShrink: 0 }} />
            <Text size="xs" fw={700} c="#0F172A">
              Рынок: {resolvedTitle}
            </Text>
            {condition === 'used' && (
              <Badge size="xs" variant="outline" color="orange">
                Ориентир за Новый
              </Badge>
            )}
          </Group>

          <Group gap={6} align="center" wrap="wrap">
            {liveMarginRub != null && liveMarginPct != null && (
              <Badge
                size="xs"
                variant="light"
                color={liveMarginRub < 0 ? 'red' : liveMarginRub < 3000 ? 'orange' : 'teal'}
                className="tabular-nums"
              >
                Маржа: {liveMarginRub >= 0 ? `+${formatMoney(liveMarginRub)}` : formatMoney(liveMarginRub)} ({liveMarginPct}%)
              </Badge>
            )}

            {diffVsCompetitorRub != null && (
              <Badge
                size="xs"
                variant="light"
                color={diffVsCompetitorRub > 500 ? 'orange' : diffVsCompetitorRub < 0 ? 'teal' : 'blue'}
                className="tabular-nums"
              >
                {diffVsCompetitorRub === 0
                  ? 'В рынке'
                  : diffVsCompetitorRub > 0
                    ? `+${formatMoney(diffVsCompetitorRub)} к рынку`
                    : `${formatMoney(diffVsCompetitorRub)} к рынку`}
              </Badge>
            )}
          </Group>
        </Group>

        {/* 2. Сводка «Лучший закуп» и «Мин. конкурент» с Popover-детализацией по источникам */}
        <Group gap="sm" align="center" wrap="wrap">
          {bestSupplierPrice != null && (
            <Popover position="bottom-start" width={270} shadow="md" withArrow withinPortal zIndex={1100}>
              <Popover.Target>
                <UnstyledButton
                  type="button"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 8px',
                    borderRadius: 6,
                    backgroundColor: '#EEF2FF',
                    border: '1px solid #C7D2FE',
                  }}
                >
                  <Text size="xs" c="indigo.9" className="tabular-nums">
                    Лучший закуп: <b>{formatMoney(bestSupplierPrice)}</b>
                    {matchedItem.bestSupplierName ? ` (${matchedItem.bestSupplierName})` : ''}
                  </Text>
                  {matchedItem.suppliers.length > 1 && <ChevronDown size={12} color="#3730A3" />}
                </UnstyledButton>
              </Popover.Target>

              {matchedItem.suppliers.length > 0 && (
                <Popover.Dropdown p="xs" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                  <Stack gap={4}>
                    <Text size="11px" fw={700} c="dimmed">
                      Прайсы поставщиков ({matchedItem.suppliers.length}):
                    </Text>
                    {matchedItem.suppliers.map((sup, idx) => (
                      <Group key={`${sup.sourceId}-${idx}`} justify="space-between" gap="xs" wrap="nowrap">
                        <Text size="xs" lineClamp={1}>
                          {sup.sourceName}
                          {sup.simVariant ? ` · ${sup.simVariant}` : ''}
                        </Text>
                        <Text size="xs" fw={700} c={idx === 0 ? 'indigo.8' : 'dark'} className="tabular-nums">
                          {formatMoney(sup.price)}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                </Popover.Dropdown>
              )}
            </Popover>
          )}

          {minCompetitorPrice != null && (
            <Popover position="bottom-start" width={250} shadow="md" withArrow withinPortal zIndex={1100}>
              <Popover.Target>
                <UnstyledButton
                  type="button"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 8px',
                    borderRadius: 6,
                    backgroundColor: '#ECFEFF',
                    border: '1px solid #A5F3FC',
                  }}
                >
                  <Text size="xs" c="cyan.9" className="tabular-nums">
                    Мин. конкурент: <b>{formatMoney(minCompetitorPrice)}</b>
                    {matchedItem.minCompetitorName ? ` (${matchedItem.minCompetitorName})` : ''}
                  </Text>
                  {competitorEntries.length > 1 && <ChevronDown size={12} color="#155E75" />}
                </UnstyledButton>
              </Popover.Target>

              {competitorEntries.length > 0 && (
                <Popover.Dropdown p="xs" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                  <Stack gap={4}>
                    <Text size="11px" fw={700} c="dimmed">
                      Цены конкурентов ({competitorEntries.length}):
                    </Text>
                    {competitorEntries.map(([compId, compPrice], idx) => {
                      const label =
                        matchedItem.competitorDetails?.[compId]?.sourceName || compId;
                      return (
                        <Group key={compId} justify="space-between" gap="xs" wrap="nowrap">
                          <Text size="xs" lineClamp={1}>
                            {label}
                          </Text>
                          <Text size="xs" fw={700} c={idx === 0 ? 'teal.8' : 'dark'} className="tabular-nums">
                            {formatMoney(compPrice)}
                          </Text>
                        </Group>
                      );
                    })}
                  </Stack>
                </Popover.Dropdown>
              )}
            </Popover>
          )}
        </Group>

        {overpaySupplierRub != null && (
          <Text size="11px" c="orange.8" className="tabular-nums">
            Введённая закупка выше лучшего прайса на +{formatMoney(overpaySupplierRub)}
          </Text>
        )}

        {/* 3. Быстрая подстановка цен в 1 клик */}
        <Group gap={6} wrap="wrap" align="center">
          {bestSupplierPrice != null && onApplyPurchasePrice && (
            <Button
              type="button"
              size="compact-xs"
              variant="light"
              color="indigo"
              className="tabular-nums"
              onClick={() => onApplyPurchasePrice(bestSupplierPrice)}
            >
              В закупку: {formatMoney(bestSupplierPrice)}
            </Button>
          )}

          {presetCompetitorMinus500 != null && (
            <Button
              type="button"
              size="compact-xs"
              variant="light"
              color="teal"
              leftSection={<Sparkles size={11} />}
              className="tabular-nums"
              onClick={() => onApplyRetailPrice(presetCompetitorMinus500)}
            >
              Конкурент − 500 ₽ ({formatMoney(presetCompetitorMinus500)})
            </Button>
          )}

          {minCompetitorPrice != null && (
            <Button
              type="button"
              size="compact-xs"
              variant="default"
              className="tabular-nums"
              onClick={() => onApplyRetailPrice(minCompetitorPrice)}
            >
              Как у конкурента ({formatMoney(minCompetitorPrice)})
            </Button>
          )}

          {showCost && presetCostPlus10Pct != null && (
            <Button
              type="button"
              size="compact-xs"
              variant="light"
              color="blue"
              className="tabular-nums"
              onClick={() => onApplyRetailPrice(presetCostPlus10Pct)}
            >
              Закуп + 10% ({formatMoney(presetCostPlus10Pct)})
            </Button>
          )}
        </Group>

        {/* 4. Быстрое переключение памяти, если для линейки найдено несколько объёмов в прайсах */}
        {siblingStorages.length > 1 && onSelectSiblingStorage && (
          <>
            <Divider color="#E2E8F0" />
            <Group gap={6} wrap="wrap" align="center">
              <Text size="11px" c="dimmed">
                Объёмы в прайсах:
              </Text>
              {siblingStorages.map((sib) => {
                const isSelected =
                  activeStorage.trim().toUpperCase() === sib.storage.toUpperCase() ||
                  matchedItem.storage.toUpperCase() === sib.storage.toUpperCase();
                return (
                  <Box key={sib.storage}>
                    <Button
                      type="button"
                      size="compact-xs"
                      radius="xl"
                      variant={isSelected ? 'filled' : 'subtle'}
                      color={isSelected ? 'blue' : 'gray'}
                      className="tabular-nums"
                      onClick={() => onSelectSiblingStorage(sib.storage)}
                    >
                      {sib.storage}
                      {showCost && sib.bestSupplierPrice != null
                        ? ` · ${formatMoney(sib.bestSupplierPrice)}`
                        : sib.minCompetitorPrice != null
                          ? ` · ${formatMoney(sib.minCompetitorPrice)}`
                          : ''}
                    </Button>
                  </Box>
                );
              })}
            </Group>
          </>
        )}
      </Stack>
    </Paper>
  );
}
