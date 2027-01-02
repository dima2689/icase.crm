import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  Divider,
  Group,
  NumberInput,
  Paper,
  Popover,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Database,
  ExternalLink,
  PackagePlus,
  Pencil,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import { useStockList } from '../../api/stock';
import type { PendingPriceMonitorReceiveDraft, StaffProfile } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useModuleConfig } from '../../core/config';
import { SectionSettingsButton } from '../../core/ui';
import { CrmErrorBoundary } from '../../components/CrmErrorBoundary';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useResponsive } from '../../hooks/useResponsive';
import {
  computePresetCompetitorMinus500,
  computePresetCostPlus10Pct,
  DEFAULT_MARKET_SOURCES,
  matchMarketItemsWithCrmCatalog,
  useMarketPricesQuery,
  useRefreshMarketPricesMutation,
  useUpdateMarketCrmPriceMutation,
  type EnrichedMarketComparisonRow,
  type MarketBrandFilter,
} from '../../services/marketPricesService';
import { formatDateTime, formatMoney } from '../../utils/format';
import { buildLayoutVariants, convertKeyboardLayout } from '../../utils/search';
import { SourcesManagerModal } from './SourcesManagerModal';

export interface PriceMonitorPageProps {
  staff: StaffProfile;
  onStartReceiveFromMarket?: (draft: PendingPriceMonitorReceiveDraft) => void;
}

function formatUpdatedClock(iso: string): string {
  if (!iso) return 'не обновлялось';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'не обновлялось';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface RepricePopoverProps {
  row: EnrichedMarketComparisonRow;
  canEditPrice: boolean;
  isSaving: boolean;
  markupPresets?: Array<{ id: string; label: string; hidden?: boolean }>;
  onApplyPrice: (row: EnrichedMarketComparisonRow, newPrice: number) => Promise<void>;
  onStartReceive?: (draft: PendingPriceMonitorReceiveDraft) => void;
}

function computePresetFromLabel(bestSupplierPrice: number | null, label: string): number | null {
  if (bestSupplierPrice == null || bestSupplierPrice <= 0) return null;
  const pctMatch = label.match(/([+-]?\d+(?:[.,]\d+)?)\s*%/);
  if (pctMatch) {
    const pct = Number(pctMatch[1].replace(',', '.'));
    if (Number.isFinite(pct)) {
      return Math.max(100, Math.round((bestSupplierPrice * (1 + pct / 100)) / 100) * 100);
    }
  }
  const rubMatch = label.replace(/\s+/g, '').match(/([+-]?\d+)(?:₽|р)/i);
  if (rubMatch) {
    const rub = Number(rubMatch[1]);
    if (Number.isFinite(rub)) {
      return Math.max(100, Math.round((bestSupplierPrice + rub) / 100) * 100);
    }
  }
  return null;
}

function RepriceActionPopover({
  row,
  canEditPrice,
  isSaving,
  markupPresets,
  onApplyPrice,
  onStartReceive,
}: RepricePopoverProps) {
  const [opened, setOpened] = useState(false);
  const [draftPrice, setDraftPrice] = useState<number | string>(row.ourPrice ?? '');

  const handleOpenChange = (nextOpen: boolean) => {
    setOpened(nextOpen);
    if (nextOpen) {
      setDraftPrice(
        row.ourPrice ??
          (row.minCompetitorPrice
            ? computePresetCompetitorMinus500(row.minCompetitorPrice)
            : row.bestSupplierPrice
              ? computePresetCostPlus10Pct(row.bestSupplierPrice)
              : ''),
      );
    }
  };

  const suggestedRetailForNew =
    row.minCompetitorPrice != null
      ? computePresetCompetitorMinus500(row.minCompetitorPrice)
      : row.bestSupplierPrice != null
        ? computePresetCostPlus10Pct(row.bestSupplierPrice)
        : null;

  if (!row.crmMatch) {
    if (canEditPrice && onStartReceive) {
      return (
        <Button
          type="button"
          size="compact-xs"
          variant="light"
          color="teal"
          leftSection={<PackagePlus size={12} />}
          onClick={() =>
            onStartReceive({
              modelQuery: row.resolvedTitle,
              productId: null,
              suggestedPurchasePrice: row.bestSupplierPrice,
              suggestedRetailPrice: suggestedRetailForNew,
              suggestedSupplierName: row.bestSupplierName || null,
            })
          }
        >
          + Принять в CRM
        </Button>
      );
    }
    return (
      <Button size="compact-xs" variant="subtle" color="gray" disabled>
        Нет в CRM
      </Button>
    );
  }

  if (!canEditPrice) {
    return null;
  }

  // Ленивое монтирование FloatingUI/Popover только для открытой строки (ноль лишней нагрузки на CPU при открытии вкладки)
  if (!opened) {
    return (
      <Button
        type="button"
        size="compact-xs"
        variant="light"
        color="blue"
        leftSection={<Pencil size={12} />}
        onClick={() => handleOpenChange(true)}
      >
        Изменить цену
      </Button>
    );
  }

  const presetCompMinus500 =
    row.minCompetitorPrice != null
      ? computePresetCompetitorMinus500(row.minCompetitorPrice)
      : null;


  const numericDraft = Math.round(Number(draftPrice) || 0);
  const previewMargin =
    numericDraft > 0 && row.bestSupplierPrice != null
      ? numericDraft - row.bestSupplierPrice
      : null;

  const submitPrice = async (targetPrice: number) => {
    if (targetPrice <= 0) return;
    await onApplyPrice(row, targetPrice);
    setOpened(false);
  };

  return (
    <Popover
      opened={opened}
      onChange={handleOpenChange}
      position="bottom-end"
      width={290}
      shadow="md"
      withArrow
    >
      <Popover.Target>
        <Button
          type="button"
          size="compact-xs"
          variant="light"
          color="blue"
          leftSection={<Pencil size={12} />}
          onClick={() => handleOpenChange(false)}
        >
          Изменить цену
        </Button>
      </Popover.Target>

      <Popover.Dropdown p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Stack gap="xs">
          <Box>
            <Text size="xs" fw={700} lineClamp={1}>
              {row.resolvedTitle}
            </Text>
            <Text size="11px" c="dimmed">
              В CRM: <b>{formatMoney(row.crmMatch.ourPrice)}</b>
              {row.crmMatch.variantsCount > 1
                ? ` (${row.crmMatch.variantsCount} цвет. вар.)`
                : ''}
            </Text>
          </Box>

          <Stack gap={5}>
            {presetCompMinus500 != null && (
              <Button
                type="button"
                size="compact-xs"
                variant="light"
                color="teal"
                justify="space-between"
                fullWidth
                disabled={isSaving}
                rightSection={
                  <Text component="span" size="11px" fw={700} className="tabular-nums">
                    {formatMoney(presetCompMinus500)}
                  </Text>
                }
                onClick={() => void submitPrice(presetCompMinus500)}
              >
                Как у мин. конкурента − 500 ₽
              </Button>
            )}

            {(markupPresets && markupPresets.length > 0
              ? markupPresets.filter((p) => !p.hidden)
              : [{ id: 'default-10', label: '+10%' }]
            ).map((preset) => {
              const target = computePresetFromLabel(row.bestSupplierPrice, preset.label);
              if (target == null) return null;
              return (
                <Button
                  key={preset.id}
                  type="button"
                  size="compact-xs"
                  variant="light"
                  color="indigo"
                  justify="space-between"
                  fullWidth
                  disabled={isSaving}
                  rightSection={
                    <Text component="span" size="11px" fw={700} className="tabular-nums">
                      {formatMoney(target)}
                    </Text>
                  }
                  onClick={() => void submitPrice(target)}
                >
                  Закуп {preset.label}
                </Button>
              );
            })}
          </Stack>

          <Divider label="Или вручную" labelPosition="center" color="#E2E8F0" />

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (numericDraft > 0) {
                void submitPrice(numericDraft);
              }
            }}
          >
            <Stack gap={6}>
              <Group gap={6} wrap="nowrap" align="flex-end">
                <NumberInput
                  size="xs"
                  style={{ flex: 1 }}
                  label="Новая розничная цена, ₽"
                  placeholder="Например, 99 990"
                  thousandSeparator=" "
                  allowNegative={false}
                  decimalScale={0}
                  hideControls
                  value={draftPrice}
                  onChange={setDraftPrice}
                />
                <Button
                  type="submit"
                  size="xs"
                  color="blue"
                  loading={isSaving}
                  disabled={numericDraft <= 0}
                  leftSection={<Check size={13} />}
                >
                  ОК
                </Button>
              </Group>

              {previewMargin != null && (
                <Text
                  size="11px"
                  c={previewMargin < 5000 ? 'orange.8' : 'teal.8'}
                  className="tabular-nums"
                >
                  Расчётная маржа:{' '}
                  <b>
                    {previewMargin >= 0
                      ? `+${formatMoney(previewMargin)}`
                      : formatMoney(previewMargin)}
                  </b>
                </Text>
              )}
            </Stack>
          </form>

          {onStartReceive && (
            <>
              <Divider color="#E2E8F0" />
              <Button
                type="button"
                size="compact-xs"
                variant="subtle"
                color="teal"
                fullWidth
                leftSection={<PackagePlus size={13} />}
                onClick={() => {
                  setOpened(false);
                  onStartReceive({
                    modelQuery: row.resolvedTitle,
                    productId: row.crmMatch?.primaryProductId ?? null,
                    suggestedPurchasePrice: row.bestSupplierPrice,
                    suggestedRetailPrice: row.ourPrice ?? suggestedRetailForNew,
                    suggestedSupplierName: row.bestSupplierName || null,
                  });
                }}
              >
                Оприходовать поставку на склад
              </Button>
            </>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

function SupplierBreakdownPopover({ row }: { row: EnrichedMarketComparisonRow }) {
  const [opened, setOpened] = useState(false);

  if (row.bestSupplierPrice == null || row.suppliers.length === 0) {
    return (
      <Text size="xs" c="dimmed">
        Нет в опте
      </Text>
    );
  }

  const triggerElement = (
    <Box
      role="button"
      tabIndex={0}
      onClick={() => setOpened((o) => !o)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setOpened((o) => !o);
        }
      }}
      style={{ cursor: 'pointer', display: 'inline-block' }}
    >
      <Group gap={5} wrap="nowrap" align="center">
        <Text size="sm" fw={700} c="dark.9" className="tabular-nums">
          {formatMoney(row.bestSupplierPrice)}
        </Text>
        <ChevronDown size={13} color="#64748B" />
      </Group>
      <Group gap={4} mt={2} wrap="wrap">
        <Badge size="xs" variant="light" color="indigo">
          {row.bestSupplierName}
        </Badge>
        {row.suppliers.length > 1 && (
          <Text size="10px" c="dimmed" className="tabular-nums">
            +{row.suppliers.length - 1} кан.
          </Text>
        )}
      </Group>
    </Box>
  );

  // Ленивое монтирование Popover только при клике пользователя
  if (!opened) {
    return triggerElement;
  }

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      width={310}
      shadow="md"
      withArrow
    >
      <Popover.Target>{triggerElement}</Popover.Target>

      <Popover.Dropdown p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Stack gap={6}>
          <Text size="xs" fw={700}>
            Предложения поставщиков ({row.suppliers.length})
          </Text>
          {row.suppliers.map((sup, idx) => (
            <Paper
              key={`${sup.sourceId}-${idx}`}
              p={6}
              style={{
                backgroundColor: idx === 0 ? '#F0FDF4' : '#F8FAFC',
                border: `1px solid ${idx === 0 ? '#BBF7D0' : '#E2E8F0'}`,
              }}
            >
              <Group justify="space-between" wrap="nowrap" gap="xs">
                <Group gap={5} wrap="wrap" style={{ minWidth: 0 }}>
                  <Badge size="xs" variant="light" color={idx === 0 ? 'teal' : 'gray'}>
                    {sup.sourceName}
                  </Badge>
                  {sup.simVariant && (
                    <Badge size="xs" variant="outline" color="blue">
                      {sup.simVariant}
                    </Badge>
                  )}
                </Group>
                <Text
                  size="xs"
                  fw={700}
                  c={idx === 0 ? 'teal.9' : 'dark.8'}
                  className="tabular-nums"
                  style={{ flexShrink: 0 }}
                >
                  {formatMoney(sup.price)}
                </Text>
              </Group>
              {sup.postedAt && (
                <Text size="10px" c="dimmed" mt={2} className="tabular-nums">
                  Пост: {formatDateTime(sup.postedAt)}
                </Text>
              )}
              {sup.rawLine && (
                <Text size="10px" c="dimmed" lineClamp={1} mt={1}>
                  {sup.rawLine}
                </Text>
              )}
            </Paper>
          ))}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

export function PriceMonitorPage({ staff, onStartReceiveFromMarket }: PriceMonitorPageProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const { config: moduleConfig } = useModuleConfig();
  const priceMonitorCfg = moduleConfig.priceMonitor;
  const hasPageAccess = perms.canViewCostPrice || perms.canViewAnalytics;
  const canEditPrice = perms.canViewCostPrice || perms.canManageStock;

  const [searchQuery, setSearchQuery] = usePersistedState<string>('crm_page_market_search', '');
  const [debouncedMarketQuery] = useDebouncedValue(searchQuery, 180);
  const [instantMarketQuery, setInstantMarketQuery] = useState<string | null>(null);
  const effectiveMarketQuery =
    searchQuery === ''
      ? ''
      : instantMarketQuery !== null && instantMarketQuery === searchQuery
        ? instantMarketQuery
        : debouncedMarketQuery;

  const [brandFilter, setBrandFilter] = usePersistedState<MarketBrandFilter>(
    'crm_page_market_brand',
    'all',
  );
  const [onlyMoreExpensive, setOnlyMoreExpensive] = usePersistedState<boolean>(
    'crm_page_market_more_expensive',
    false,
  );
  const [onlyInStock, setOnlyInStock] = usePersistedState<boolean>(
    'crm_page_market_in_stock',
    false,
  );
  const [onlyLowMargin, setOnlyLowMargin] = usePersistedState<boolean>(
    'crm_page_market_low_margin',
    false,
  );
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false);
  const [showStaticFallbackHint, setShowStaticFallbackHint] = useState(false);

  const marketQuery = useMarketPricesQuery(hasPageAccess);
  const stockQuery = useStockList(staff);
  const refreshMutation = useRefreshMarketPricesMutation();
  const updatePriceMutation = useUpdateMarketCrmPriceMutation(staff);

  const payload = marketQuery.data;
  const deferredStockData = useDeferredValue(stockQuery.data);
  const deferredMarketItems = useDeferredValue(payload?.items);

  // Автоматически скрываем информационную плашку статического снимка, как только воркер на связи
  useEffect(() => {
    if (payload?.liveWorkerConnected) {
      setShowStaticFallbackHint(false);
    }
  }, [payload?.liveWorkerConnected]);

  const defaultBatchSize = isMobile ? 24 : 48;
  const [visibleRowsCount, setVisibleRowsCount] = useState(defaultBatchSize);

  useEffect(() => {
    setVisibleRowsCount(isMobile ? 24 : 48);
  }, [
    isMobile,
    brandFilter,
    onlyMoreExpensive,
    onlyInStock,
    onlyLowMargin,
    effectiveMarketQuery,
  ]);

  const configuredSources = payload?.sources ?? DEFAULT_MARKET_SOURCES;
  const sourcesStatus = payload?.sourcesStatus ?? [];
  const totalSourcesCount =
    configuredSources.suppliers.length + configuredSources.competitors.length;
  const okSourcesCount = sourcesStatus.filter((s) => s.ok).length;

  const enabledCompetitorColumns = useMemo(
    () => configuredSources.competitors.filter((c) => c.enabled),
    [configuredSources.competitors],
  );

  const enrichedRows = useMemo(
    () => matchMarketItemsWithCrmCatalog(deferredMarketItems ?? [], deferredStockData),
    [deferredMarketItems, deferredStockData],
  );

  const kpiSummary = useMemo(() => {
    let matchedCount = 0;
    let weAreMoreExpensiveCount = 0;
    let lowMarginCount = 0;
    let marginSum = 0;
    let marginItems = 0;

    for (const row of enrichedRows) {
      if (row.crmMatch) matchedCount += 1;
      if (row.diffVsMinCompetitorRub != null && row.diffVsMinCompetitorRub > 0) {
        weAreMoreExpensiveCount += 1;
      }
      if (row.estimatedMarginRub != null) {
        marginSum += row.estimatedMarginRub;
        marginItems += 1;
        if (row.estimatedMarginRub < 5000) {
          lowMarginCount += 1;
        }
      }
    }

    return {
      totalModels: enrichedRows.length,
      matchedCount,
      weAreMoreExpensiveCount,
      lowMarginCount,
      avgMarginRub: marginItems > 0 ? Math.round(marginSum / marginItems) : null,
    };
  }, [enrichedRows]);

  const { filteredRows, correctedQuery } = useMemo(() => {
    let list = enrichedRows;

    if (brandFilter !== 'all') {
      list = list.filter((r) => r.brand === brandFilter);
    }
    if (onlyMoreExpensive) {
      list = list.filter(
        (r) => r.diffVsMinCompetitorRub != null && r.diffVsMinCompetitorRub > 0,
      );
    }
    if (onlyInStock) {
      list = list.filter((r) => r.inStockQty > 0);
    }
    if (onlyLowMargin) {
      list = list.filter((r) => r.estimatedMarginRub != null && r.estimatedMarginRub < 5000);
    }

    const q = effectiveMarketQuery.trim();
    if (!q) {
      return { filteredRows: list, correctedQuery: null };
    }

    const variants = buildLayoutVariants(q);
    const converted = convertKeyboardLayout(q).trim();

    const matchesText = (row: EnrichedMarketComparisonRow, term: string): boolean => {
      const hay = `${row.brand} ${row.resolvedTitle} ${row.category ?? ''} ${row.crmMatch?.matchedName ?? ''}`.toLowerCase();
      const tokens = term.toLowerCase().split(/\s+/).filter(Boolean);
      return tokens.every((t) => hay.includes(t));
    };

    const directMatches = list.filter((r) => matchesText(r, q));
    if (directMatches.length > 0) {
      return { filteredRows: directMatches, correctedQuery: null };
    }

    for (const v of variants) {
      if (v.toLowerCase() === q.toLowerCase()) continue;
      const layoutMatches = list.filter((r) => matchesText(r, v));
      if (layoutMatches.length > 0) {
        return {
          filteredRows: layoutMatches,
          correctedQuery:
            converted && converted.toLowerCase() !== q.toLowerCase() ? converted : v,
        };
      }
    }

    return { filteredRows: [], correctedQuery: null };
  }, [
    enrichedRows,
    brandFilter,
    onlyMoreExpensive,
    onlyInStock,
    onlyLowMargin,
    effectiveMarketQuery,
  ]);

  if (!hasPageAccess) {
    return null;
  }

  const handleRefreshPrices = async () => {
    try {
      const result = await refreshMutation.mutateAsync();
      setShowStaticFallbackHint(result.usedStaticFallback);
      if (result.usedStaticFallback) {
        notifications.show({
          id: 'market-refresh-toast',
          color: 'blue',
          title: 'Загружен сохранённый снимок цен',
          message:
            'Сервис фонового парсинга временно недоступен — таблица обновлена из последнего снимка сервера.',
        });
      } else {
        notifications.show({
          id: 'market-refresh-toast',
          color: 'teal',
          title: 'Прайсы обновлены',
          message: `Собрано моделей: ${result.payload.items.length}`,
        });
      }
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось запустить обновление прайсов',
        message: err instanceof Error ? err.message : 'Проверьте соединение и повторите попытку',
      });
    }
  };

  const handleApplyNewCrmPrice = async (
    row: EnrichedMarketComparisonRow,
    newPrice: number,
  ) => {
    if (!row.crmMatch) return;
    try {
      const res = await updatePriceMutation.mutateAsync({
        productIds: row.crmMatch.allProductIds,
        inStockUnitIds: row.crmMatch.inStockUnitIds,
        newPrice,
      });
      notifications.show({
        color: 'teal',
        title: 'Цена в CRM обновлена',
        message: `${row.resolvedTitle}: установлена цена ${formatMoney(newPrice)} (обновлено позиций: ${res.updatedProductsCount}, отправлено в WooCommerce)`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось изменить цену',
        message: err instanceof Error ? err.message : 'Ошибка обновления цены товара',
      });
    }
  };

  const renderCompetitorsBlock = (row: EnrichedMarketComparisonRow) => {
    const entries = enabledCompetitorColumns
      .map((comp) => ({
        id: comp.id,
        label: comp.name,
        price: row.competitors?.[comp.id],
        detail: row.competitorDetails?.[comp.id],
      }))
      .filter(
        (e): e is typeof e & { price: number } => typeof e.price === 'number' && e.price > 0,
      );

    if (entries.length === 0) {
      return (
        <Text size="xs" c="dimmed">
          Нет данных
        </Text>
      );
    }

    return (
      <Stack gap={3}>
        {entries.map((entry) => {
          const isLowest =
            row.minCompetitorPrice != null && entry.price <= row.minCompetitorPrice;
          const oldPrice = entry.detail?.oldPrice;
          return (
            <Group key={entry.id} justify="space-between" gap={8} wrap="nowrap">
              <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
                <Text
                  size="11px"
                  c={isLowest ? 'teal.8' : 'dimmed'}
                  fw={isLowest ? 700 : 500}
                  lineClamp={1}
                >
                  {entry.label}
                </Text>
                {entry.detail?.url && (
                  <Box
                    component="a"
                    href={entry.detail.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    c="dimmed"
                    style={{ display: 'inline-flex', alignItems: 'center' }}
                    aria-label={`Открыть ${entry.label}`}
                  >
                    <ExternalLink size={10} />
                  </Box>
                )}
              </Group>

              <Group gap={5} wrap="nowrap" style={{ flexShrink: 0 }}>
                {oldPrice != null && oldPrice > entry.price && (
                  <Tooltip label={`Старая цена без скидки: ${formatMoney(oldPrice)}`} withArrow>
                    <Text
                      size="10px"
                      c="dimmed"
                      td="line-through"
                      className="tabular-nums"
                    >
                      {formatMoney(oldPrice)}
                    </Text>
                  </Tooltip>
                )}
                <Badge
                  size="sm"
                  radius="sm"
                  variant={isLowest ? 'light' : 'transparent'}
                  color={isLowest ? 'teal' : 'gray'}
                  px={isLowest ? 6 : 0}
                  className="tabular-nums"
                  style={{
                    fontWeight: isLowest ? 700 : 600,
                    color: isLowest ? undefined : '#334155',
                  }}
                >
                  {formatMoney(entry.price)}
                </Badge>
              </Group>
            </Group>
          );
        })}
      </Stack>
    );
  };

  const renderOurPriceBlock = (row: EnrichedMarketComparisonRow) => {
    if (row.ourPrice == null) {
      return (
        <Text size="xs" c="dimmed">
          Не сопоставлено
        </Text>
      );
    }

    const diff = row.diffVsMinCompetitorRub;
    const isHigher = diff != null && diff > 0;
    const isLower = diff != null && diff < 0;
    const diffPct =
      diff != null && row.minCompetitorPrice != null && row.minCompetitorPrice > 0
        ? (Math.abs(diff) / row.minCompetitorPrice) * 100
        : 0;
    const exceedsAlertPct =
      isHigher && diffPct >= Math.max(0, priceMonitorCfg.logic.priceDiffAlertPercent);

    return (
      <Stack gap={3}>
        <Text size="sm" fw={700} className="tabular-nums">
          {formatMoney(row.ourPrice)}
        </Text>
        {priceMonitorCfg.toggles.showCompetitorDiffBadge && diff != null && (
          <Badge
            size="xs"
            radius="sm"
            variant={exceedsAlertPct ? 'filled' : 'light'}
            color={isHigher ? 'red' : isLower ? 'teal' : 'gray'}
            w="fit-content"
            className="tabular-nums"
          >
            {diff > 0
              ? `+${formatMoney(diff)}`
              : diff < 0
                ? `−${formatMoney(Math.abs(diff))}`
                : 'В рынке (0 ₽)'}
          </Badge>
        )}
      </Stack>
    );
  };

  const renderMarginBlock = (row: EnrichedMarketComparisonRow) => {
    if (row.estimatedMarginRub == null) {
      return (
        <Text size="xs" c="dimmed">
          —
        </Text>
      );
    }
    const isLow = row.estimatedMarginRub < 5000;
    const isNegative = row.estimatedMarginRub < 0;
    return (
      <Stack gap={2}>
        <Text
          size="sm"
          fw={700}
          c={isNegative ? 'red.7' : isLow ? 'orange.8' : 'teal.8'}
          className="tabular-nums"
        >
          {row.estimatedMarginRub >= 0
            ? `+${formatMoney(row.estimatedMarginRub)}`
            : `−${formatMoney(Math.abs(row.estimatedMarginRub))}`}
        </Text>
        {row.estimatedMarginPct != null && (
          <Text size="11px" c="dimmed" className="tabular-nums">
            {row.estimatedMarginPct.toFixed(1)}%
          </Text>
        )}
      </Stack>
    );
  };

  return (
    <Stack gap="md" className="crm-page-shell">
      {/* 1. Шапка и статусы источников */}
      <Paper
        p={{ base: 'sm', md: 'md' }}
        style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
      >
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box style={{ minWidth: 0 }}>
            <Group gap="xs" align="center" wrap="wrap">
              <TrendingUp size={22} color="#2563EB" />
              <Title order={3}>Мониторинг цен поставщиков и конкурентов</Title>
              <Badge
                variant="light"
                color="blue"
                className="tabular-nums"
                title={payload?.updatedAt ? formatDateTime(payload.updatedAt) : undefined}
              >
                Обновлено: {formatUpdatedClock(payload?.updatedAt ?? '')}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed" mt={4}>
              Сравнение лучшего оптового закупа (Горбушка / ТГ-каналы), актуальных скидочных цен
              конкурентов Нижнего Новгорода и розничных цен нашего склада CRM.
            </Text>
          </Box>

          <Group gap="xs" wrap="wrap">
            <Button
              type="button"
              variant="default"
              size="sm"
              leftSection={<SlidersHorizontal size={15} />}
              rightSection={
                <Badge
                  size="xs"
                  variant="light"
                  color={okSourcesCount > 0 ? 'teal' : 'gray'}
                  className="tabular-nums"
                >
                  {okSourcesCount}/{totalSourcesCount}
                </Badge>
              }
              onClick={() => setSourcesModalOpen(true)}
            >
              Источники ({totalSourcesCount})
            </Button>

            <Button
              type="button"
              color="blue"
              size="sm"
              leftSection={<RefreshCw size={15} />}
              loading={refreshMutation.isPending}
              onClick={() => void handleRefreshPrices()}
            >
              {refreshMutation.isPending ? 'Сбор прайсов…' : 'Обновить прайсы'}
            </Button>
            <SectionSettingsButton section="priceMonitor" staff={staff} />
          </Group>
        </Group>

        {showStaticFallbackHint && (
          <Alert
            mt="sm"
            py="xs"
            color="blue"
            variant="light"
            icon={<Database size={16} />}
            withCloseButton
            onClose={() => setShowStaticFallbackHint(false)}
          >
            <Text size="xs">
              Отображается последний сохранённый снимок цен сервера. Фоновый сервис парсинга сейчас
              недоступен или перезапускается — сравнение цен и переоценка товаров в CRM работают в
              штатном режиме.
            </Text>
          </Alert>
        )}

        {marketQuery.isError && (
          <Alert
            mt="sm"
            py="xs"
            color="red"
            variant="light"
            icon={<AlertCircle size={16} />}
          >
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="xs">
                Не удалось загрузить свежие данные мониторинга (проверьте интернет или VPN).
              </Text>
              <Button
                size="compact-xs"
                color="red"
                variant="light"
                onClick={() => void marketQuery.refetch()}
              >
                Повторить
              </Button>
            </Group>
          </Alert>
        )}
      </Paper>

      {/* Быстрые KPI */}
      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Text size="xs" c="dimmed">
            Моделей в мониторинге
          </Text>
          <Text size="lg" fw={800} mt={2} className="tabular-nums">
            {kpiSummary.totalModels}
          </Text>
          <Text size="11px" c="dimmed" className="tabular-nums">
            Сопоставлено с CRM: {kpiSummary.matchedCount}
          </Text>
        </Paper>

        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Text size="xs" c="dimmed">
            Мы дороже конкурентов
          </Text>
          <Text
            size="lg"
            fw={800}
            mt={2}
            c={kpiSummary.weAreMoreExpensiveCount > 0 ? 'red.7' : 'teal.7'}
            className="tabular-nums"
          >
            {kpiSummary.weAreMoreExpensiveCount}
          </Text>
          <Text size="11px" c="dimmed">
            выше мин. цены на рынке
          </Text>
        </Paper>

        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Text size="xs" c="dimmed">
            Низкая маржа (&lt; 5 000 ₽)
          </Text>
          <Text
            size="lg"
            fw={800}
            mt={2}
            c={kpiSummary.lowMarginCount > 0 ? 'orange.8' : 'dark.9'}
            className="tabular-nums"
          >
            {kpiSummary.lowMarginCount}
          </Text>
          <Text size="11px" c="dimmed">
            требуют проверки наценки
          </Text>
        </Paper>

        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Text size="xs" c="dimmed">
            Средняя расчётная маржа
          </Text>
          <Text size="lg" fw={800} mt={2} c="teal.8" className="tabular-nums">
            {kpiSummary.avgMarginRub != null ? formatMoney(kpiSummary.avgMarginRub) : '—'}
          </Text>
          <Text size="11px" c="dimmed">
            Наша цена − лучший закуп
          </Text>
        </Paper>
      </SimpleGrid>

      {/* 2. Панель фильтров */}
      <Paper
        p={{ base: 'sm', md: 'md' }}
        style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
      >
        <Stack gap="sm">
          <Group gap="sm" wrap="wrap" align="center">
            <TextInput
              style={{ flex: '1 1 240px', minWidth: 0 }}
              size="sm"
              placeholder="Поиск модели (например: iPhone 16 Pro 256, HS08, S25 Ultra)…"
              leftSection={<Search size={16} color="#2563EB" />}
              rightSection={
                searchQuery ? (
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="gray"
                    aria-label="Очистить поиск"
                    onClick={() => setSearchQuery('')}
                  >
                    <X size={14} />
                  </ActionIcon>
                ) : undefined
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setInstantMarketQuery(e.currentTarget.value);
                }
              }}
            />

            <Box style={{ overflowX: 'auto', maxWidth: '100%' }}>
              <SegmentedControl
                size="sm"
                radius="md"
                color="blue"
                value={brandFilter}
                onChange={(val) => setBrandFilter(val as MarketBrandFilter)}
                data={[
                  { label: 'Все', value: 'all' },
                  { label: 'Apple', value: 'Apple' },
                  { label: 'Samsung', value: 'Samsung' },
                  { label: 'Dyson', value: 'Dyson' },
                ]}
              />
            </Box>
          </Group>

          {correctedQuery && (
            <Text size="xs" c="dimmed">
              Показаны результаты для «<b>{correctedQuery}</b>»
            </Text>
          )}

          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Group gap={8} wrap="wrap">
              <Chip
                size="xs"
                color="red"
                variant="light"
                checked={onlyMoreExpensive}
                onChange={setOnlyMoreExpensive}
              >
                Мы дороже конкурентов
              </Chip>
              <Chip
                size="xs"
                color="teal"
                variant="light"
                checked={onlyInStock}
                onChange={setOnlyInStock}
              >
                Есть на складе
              </Chip>
              <Chip
                size="xs"
                color="orange"
                variant="light"
                checked={onlyLowMargin}
                onChange={setOnlyLowMargin}
              >
                Низкая маржа (&lt; 5 000 ₽)
              </Chip>
            </Group>

            <Text size="xs" c="dimmed" className="tabular-nums">
              Найдено позиций: <b>{filteredRows.length}</b>
            </Text>
          </Group>
        </Stack>
      </Paper>

      {/* 3. Таблица сравнения (десктоп) / Адаптивные карточки (мобильный) */}
      <CrmErrorBoundary compact sectionTitle="Таблица мониторинга цен">
        {marketQuery.isLoading && !payload ? (
          <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
            <Stack gap="sm">
              {Array.from({ length: 6 }).map((_, idx) => (
                <Skeleton key={idx} height={52} radius="sm" />
              ))}
            </Stack>
          </Paper>
        ) : filteredRows.length === 0 ? (
          <Paper p="xl" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
            <Stack align="center" gap="xs">
              <AlertTriangle size={28} color="#94A3B8" />
              <Text size="sm" fw={600} ta="center">
                По выбранным фильтрам позиции не найдены
              </Text>
              <Button
                size="xs"
                variant="light"
                onClick={() => {
                  setSearchQuery('');
                  setBrandFilter('all');
                  setOnlyMoreExpensive(false);
                  setOnlyInStock(false);
                  setOnlyLowMargin(false);
                }}
              >
                Сбросить все фильтры
              </Button>
            </Stack>
          </Paper>
        ) : isMobile ? (
          <Stack gap="sm">
            {filteredRows.slice(0, visibleRowsCount).map((row) => {
              const isOverpriced =
                row.diffVsMinCompetitorRub != null && row.diffVsMinCompetitorRub > 0;
              return (
                <Paper
                  key={row.normalizedKey}
                  p="sm"
                  style={{
                    backgroundColor: '#FFFFFF',
                    border: `1px solid ${isOverpriced ? '#FECACA' : '#E2E8F0'}`,
                  }}
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} wrap="wrap" align="center">
                          <Text size="sm" fw={700}>
                            {row.model}
                          </Text>
                          {row.storage && (
                            <Badge size="xs" variant="light" color="blue">
                              {row.storage}
                            </Badge>
                          )}
                        </Group>
                        <Group gap={6} mt={3} wrap="wrap">
                          <Text size="11px" c="dimmed">
                            {row.brand}
                          </Text>
                          {row.inStockQty > 0 ? (
                            <Badge size="xs" variant="light" color="teal" className="tabular-nums">
                              На складе: {row.inStockQty} шт.
                            </Badge>
                          ) : row.crmMatch ? (
                            <Badge size="xs" variant="outline" color="gray">
                              0 шт.
                            </Badge>
                          ) : null}
                        </Group>
                      </Box>

                      <RepriceActionPopover
                        row={row}
                        canEditPrice={canEditPrice}
                        isSaving={updatePriceMutation.isPending}
                        markupPresets={priceMonitorCfg.dictionaries.markupPresets}
                        onApplyPrice={handleApplyNewCrmPrice}
                        onStartReceive={onStartReceiveFromMarket}
                      />
                    </Group>

                    <SimpleGrid cols={2} spacing="xs">
                      <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                        <Text size="10px" c="dimmed" tt="uppercase" fw={700} mb={2}>
                          Лучший закуп
                        </Text>
                        <SupplierBreakdownPopover row={row} />
                      </Paper>

                      <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                        <Text size="10px" c="dimmed" tt="uppercase" fw={700} mb={2}>
                          Наша цена и маржа
                        </Text>
                        {renderOurPriceBlock(row)}
                        {row.estimatedMarginRub != null && (
                          <Text
                            size="11px"
                            mt={3}
                            fw={600}
                            c={row.estimatedMarginRub < 5000 ? 'orange.8' : 'teal.8'}
                            className="tabular-nums"
                          >
                            Маржа: {row.estimatedMarginRub >= 0 ? '+' : ''}
                            {formatMoney(row.estimatedMarginRub)}
                            {row.estimatedMarginPct != null
                              ? ` (${row.estimatedMarginPct.toFixed(1)}%)`
                              : ''}
                          </Text>
                        )}
                      </Paper>
                    </SimpleGrid>

                    <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                      <Text size="10px" c="dimmed" tt="uppercase" fw={700} mb={4}>
                        Цены конкурентов
                      </Text>
                      {renderCompetitorsBlock(row)}
                    </Paper>
                  </Stack>
                </Paper>
              );
            })}
            {filteredRows.length > visibleRowsCount && (
              <Button
                variant="light"
                color="gray"
                size="xs"
                fullWidth
                onClick={() => setVisibleRowsCount((prev) => prev + 36)}
              >
                Показать ещё ({Math.min(36, filteredRows.length - visibleRowsCount)} из{' '}
                {filteredRows.length - visibleRowsCount})
              </Button>
            )}
          </Stack>
        ) : (
          <Paper
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', overflow: 'hidden' }}
          >
            <ScrollArea>
              <Table verticalSpacing="xs" horizontalSpacing="md" highlightOnHover>
                <Table.Thead style={{ backgroundColor: '#F8FAFC' }}>
                  <Table.Tr>
                    <Table.Th>Модель и память</Table.Th>
                    <Table.Th>Лучший закуп</Table.Th>
                    <Table.Th miw={220}>Конкуренты</Table.Th>
                    <Table.Th>Наша цена (CRM)</Table.Th>
                    <Table.Th>Расчётная маржа</Table.Th>
                    <Table.Th ta="right">Действие</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {filteredRows.slice(0, visibleRowsCount).map((row) => {
                    const isOverpriced =
                      row.diffVsMinCompetitorRub != null && row.diffVsMinCompetitorRub > 0;
                    return (
                      <Table.Tr
                        key={row.normalizedKey}
                        style={
                          isOverpriced
                            ? { backgroundColor: 'rgba(254, 242, 242, 0.45)' }
                            : undefined
                        }
                      >
                        <Table.Td>
                          <Group gap={6} wrap="wrap" align="center">
                            <Text size="sm" fw={700}>
                              {row.model}
                            </Text>
                            {row.storage && (
                              <Badge size="xs" variant="light" color="blue">
                                {row.storage}
                              </Badge>
                            )}
                          </Group>
                          <Group gap={6} mt={3} wrap="wrap">
                            <Text size="11px" c="dimmed">
                              {row.brand}
                              {row.category && row.category !== row.brand
                                ? ` · ${row.category}`
                                : ''}
                            </Text>
                            {row.inStockQty > 0 ? (
                              <Badge
                                size="xs"
                                variant="light"
                                color="teal"
                                className="tabular-nums"
                              >
                                В наличии: {row.inStockQty} шт.
                              </Badge>
                            ) : row.crmMatch ? (
                              <Badge size="xs" variant="outline" color="gray">
                                Нет в наличии
                              </Badge>
                            ) : null}
                          </Group>
                        </Table.Td>

                        <Table.Td>
                          <SupplierBreakdownPopover row={row} />
                        </Table.Td>

                        <Table.Td>{renderCompetitorsBlock(row)}</Table.Td>

                        <Table.Td>{renderOurPriceBlock(row)}</Table.Td>

                        <Table.Td>{renderMarginBlock(row)}</Table.Td>

                        <Table.Td ta="right">
                          <RepriceActionPopover
                            row={row}
                            canEditPrice={canEditPrice}
                            isSaving={updatePriceMutation.isPending}
                            markupPresets={priceMonitorCfg.dictionaries.markupPresets}
                            onApplyPrice={handleApplyNewCrmPrice}
                            onStartReceive={onStartReceiveFromMarket}
                          />
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            {filteredRows.length > visibleRowsCount && (
              <Group justify="center" p="sm" style={{ borderTop: '1px solid #E2E8F0' }}>
                <Button
                  variant="light"
                  color="blue"
                  size="xs"
                  onClick={() => setVisibleRowsCount((prev) => prev + 60)}
                >
                  Показать ещё ({Math.min(60, filteredRows.length - visibleRowsCount)} из{' '}
                  {filteredRows.length - visibleRowsCount})
                </Button>
              </Group>
            )}
          </Paper>
        )}
      </CrmErrorBoundary>

      <SourcesManagerModal
        opened={sourcesModalOpen}
        onClose={() => setSourcesModalOpen(false)}
        sources={configuredSources}
        sourcesStatus={sourcesStatus}
        liveWorkerConnected={Boolean(payload?.liveWorkerConnected)}
      />
    </Stack>
  );
}
