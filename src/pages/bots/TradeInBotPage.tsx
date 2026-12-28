import { useEffect, useMemo, useState } from 'react';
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
  Paper,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  MantineReactTable,
  useMantineReactTable,
  type MRT_ColumnDef,
  type MRT_Localization,
  type MRT_PaginationState,
  type MRT_SortingState,
} from 'mantine-react-table';
import {
  AlertCircle,
  Database,
  ExternalLink,
  RefreshCw,
  Repeat,
  RotateCcw,
  Save,
  Search,
  ShoppingCart,
  Sliders,
  SlidersHorizontal,
  Smartphone,
  Wrench,
  X,
} from 'lucide-react';
import { useStockList } from '../../api/stock';
import {
  formatBotMemoryLabel,
  formatMskDateTime,
  useSaveTgAdvancedSettings,
  useSaveTgTradeInSettings,
  useTgAdvancedStatus,
  useTgTradeInStatus,
  useTriggerTgTradeInRefresh,
  type TgTradeInRow,
  type TgTradeInRules,
} from '../../api/telegramPriceBot';
import type { StaffProfile, StorePoint } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { SafeDrawer, SafeNumberInput } from '../../core/ui';
import { usePersistedState } from '../../hooks/usePersistedState';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import { formatMoney } from '../../utils/format';

export type TradeInBotTabKey = 'models' | 'rules' | 'advanced' | 'sources';

export interface TradeInBotPageProps {
  staff: StaffProfile;
  currentStore?: StorePoint | null;
  onOpenPos?: () => void;
}

const MRT_RU_LOCALIZATION: Partial<MRT_Localization> = {
  noRecordsToDisplay: 'Модели по выбранным фильтрам не найдены',
  rowsPerPage: 'Строк на странице',
  of: 'из',
  search: 'Поиск',
  showHideColumns: 'Колонки',
  toggleDensity: 'Плотность строк',
  sortByColumnAsc: 'Сортировать по возрастанию',
  sortByColumnDesc: 'Сортировать по убыванию',
  clearSort: 'Сбросить сортировку',
};

const TRADEIN_KIND_LABELS: Readonly<Record<string, string>> = {
  retail_catalog: 'Розница Б/У',
  buyback_reference: 'Прайс выкупа',
  manual: 'Ручная цена',
};

const DEFAULT_RULES: TgTradeInRules = {
  enabled: true,
  retail_percent: 85,
  min_profit_rub: 3000,
  retail_reserve_rub: 1500,
  reference_percent: 92,
  single_reference_percent: 85,
  reference_reserve_rub: 500,
  good_discount_pct: 5,
  reference_good_discount_pct: 10,
  battery_85_discount_pct: 5,
};

const paperStyle = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E2E8F0',
} as const;

interface CrmUsedStockSummary {
  usedQty: number;
  avgRetailPrice: number;
}

interface EnrichedTradeInRow extends TgTradeInRow {
  sourcesCount: number;
  crmUsed: CrmUsedStockSummary | null;
}

function normalizeIphoneModelMemoryKey(model: string, memoryGb: number | string): string {
  const cleanModel = model
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\bapple\b/giu, ' ')
    .replace(/[^a-z0-9]+/giu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  const memNum = Number(String(memoryGb).replace(/\D/g, '')) || 0;
  const memToken = memNum >= 1024 ? `${Math.round(memNum / 1024)}tb` : `${memNum}gb`;
  return `${cleanModel} ${memToken}`.trim();
}

function formatRub(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return formatMoney(Math.round(val));
}

export function TradeInBotPage({ staff, onOpenPos }: TradeInBotPageProps) {
  const perms = usePermissions(staff);
  const { isMobile } = useResponsive();

  const [activeTab, setActiveTab] = usePersistedState<TradeInBotTabKey>(
    'crm_page_tradein_bot_tab',
    'models',
  );
  const [searchQuery, setSearchQuery] = usePersistedState<string>(
    'crm_page_tradein_bot_search',
    '',
  );
  const [debouncedSearch] = useDebouncedValue(searchQuery, 180);
  const [genFilter, setGenFilter] = usePersistedState<string>(
    'crm_page_tradein_bot_gen',
    'all',
  );
  const [modeFilter, setModeFilter] = usePersistedState<
    'all' | 'manual' | 'in_crm_used' | 'missing'
  >('crm_page_tradein_bot_mode', 'all');

  const [sorting, setSorting] = useState<MRT_SortingState>([]);
  const [pagination, setPagination] = useState<MRT_PaginationState>({
    pageIndex: 0,
    pageSize: 25,
  });

  // Ручные цены по строкам
  const [manualInputs, setManualInputs] = useState<Record<string, number | string>>({});
  const [selectedDrawerRowKey, setSelectedDrawerRowKey] = useState<string | null>(null);

  // Правила оценки
  const [rulesDraft, setRulesDraft] = useState<TgTradeInRules>(DEFAULT_RULES);
  const [rulesDirty, setRulesDirty] = useState(false);

  // Индивидуальные вычеты по моделям
  const [advSearch, setAdvSearch] = useState('');
  const [advPercentDraft, setAdvPercentDraft] = useState<Record<string, number | string>>({});
  const [advBatteryDraft, setAdvBatteryDraft] = useState<Record<string, number | string>>({});
  const [advRepairDraft, setAdvRepairDraft] = useState<Record<string, number | string>>({});
  const [advDirty, setAdvDirty] = useState(false);

  const isAllowed = perms.canAccessSection('tradein-bot');

  // Склад самой CRM для сверки Б/У остатков и розницы
  const stockQuery = useStockList(staff);
  const tradeInQuery = useTgTradeInStatus(isAllowed);
  const advancedQuery = useTgAdvancedStatus(isAllowed && activeTab === 'advanced');

  const refreshMutation = useTriggerTgTradeInRefresh();
  const saveSettingsMutation = useSaveTgTradeInSettings();
  const saveAdvancedMutation = useSaveTgAdvancedSettings();

  const data = tradeInQuery.data;

  useEffect(() => {
    if (!data?.settings?.rules || rulesDirty) return;
    setRulesDraft({
      ...DEFAULT_RULES,
      ...data.settings.rules,
    });
  }, [data?.settings?.rules, rulesDirty]);

  useEffect(() => {
    if (!data?.rows) return;
    const nextInputs: Record<string, number | string> = {};
    for (const r of data.rows) {
      if (r.manual != null && r.manual > 0) {
        nextInputs[r.key] = r.manual;
      }
    }
    setManualInputs(nextInputs);
  }, [data?.rows, data?.settings?.revision]);

  useEffect(() => {
    const adv = advancedQuery.data?.settings;
    if (!adv || advDirty) return;
    setAdvPercentDraft({ ...(adv.model_percent ?? {}) });
    setAdvBatteryDraft({ ...(adv.battery_cost ?? {}) });
    setAdvRepairDraft({ ...(adv.repair_cost ?? {}) });
  }, [advancedQuery.data?.settings, advDirty]);

  // Индекс Б/У остатков iPhone на складах самой CRM
  const crmUsedStockIndex = useMemo(() => {
    const acc = new Map<string, { qty: number; sumPrice: number; countPrice: number }>();
    for (const row of stockQuery.data?.rows ?? []) {
      if (row.status === 'sold' || row.qty <= 0) continue;
      const isUsedItem =
        row.conditionLabel !== 'Новый' || /б\/у|бу|used|trade/iu.test(row.categoryName || '');
      if (!isUsedItem) continue;

      const memNum =
        Number(String(row.memory || '').replace(/\D/g, '')) ||
        Number((/(?<![a-zа-я0-9])(64|128|256|512|1024)\s*(?:gb|гб)(?![a-zа-я0-9])/iu.exec(row.model)?.[1]) ?? 0) ||
        (/(?<![a-zа-я0-9])1\s*(?:tb|тб)(?![a-zа-я0-9])/iu.test(`${row.model} ${row.memory}`) ? 1024 : 0);
      if (!memNum) continue;

      const baseModel = row.model
        .replace(/(?<![a-zа-я0-9])(64|128|256|512|1024)\s*(?:gb|гб)(?![a-zа-я0-9])/giu, '')
        .replace(/(?<![a-zа-я0-9])1\s*(?:tb|тб)(?![a-zа-я0-9])/giu, '')
        .trim();
      const key = normalizeIphoneModelMemoryKey(baseModel, memNum);
      const prev = acc.get(key) ?? { qty: 0, sumPrice: 0, countPrice: 0 };
      acc.set(key, {
        qty: prev.qty + row.qty,
        sumPrice: prev.sumPrice + (row.price > 0 ? row.price * row.qty : 0),
        countPrice: prev.countPrice + (row.price > 0 ? row.qty : 0),
      });
    }

    const res = new Map<string, CrmUsedStockSummary>();
    for (const [k, v] of acc.entries()) {
      res.set(k, {
        usedQty: v.qty,
        avgRetailPrice: v.countPrice > 0 ? Math.round(v.sumPrice / v.countPrice) : 0,
      });
    }
    return res;
  }, [stockQuery.data?.rows]);

  const enrichedRows = useMemo<EnrichedTradeInRow[]>(() => {
    return (data?.rows ?? []).map((r) => {
      const srcKeys = Object.keys(r.sources ?? {}).filter(
        (k) => (r.sources?.[k]?.length ?? 0) > 0,
      );
      const matchKey = normalizeIphoneModelMemoryKey(r.model, r.memory);
      return {
        ...r,
        sourcesCount: srcKeys.length,
        crmUsed: crmUsedStockIndex.get(matchKey) ?? null,
      };
    });
  }, [data?.rows, crmUsedStockIndex]);

  const filteredRows = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return enrichedRows.filter((row) => {
      if (genFilter !== 'all' && String(row.generation) !== genFilter) return false;
      if (modeFilter === 'manual' && (row.manual == null || row.manual <= 0)) return false;
      if (modeFilter === 'in_crm_used' && (!row.crmUsed || row.crmUsed.usedQty <= 0)) {
        return false;
      }
      if (modeFilter === 'missing' && row.effective != null && row.effective > 0) return false;
      if (!q) return true;
      const hay = `${row.model} ${row.memory} ${formatBotMemoryLabel(row.memory)} ${row.key}`.toLowerCase();
      return hay.includes(q);
    });
  }, [enrichedRows, debouncedSearch, genFilter, modeFilter]);

  useEffect(() => {
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }, [debouncedSearch, genFilter, modeFilter]);

  const coveredCount = useMemo(
    () => enrichedRows.filter((r) => r.effective != null && r.effective > 0).length,
    [enrichedRows],
  );
  const manualOverridesCount = useMemo(
    () => enrichedRows.filter((r) => r.manual != null && r.manual > 0).length,
    [enrichedRows],
  );
  const inCrmUsedModelsCount = useMemo(
    () => enrichedRows.filter((r) => r.crmUsed && r.crmUsed.usedQty > 0).length,
    [enrichedRows],
  );
  const totalUsedUnitsInCrm = useMemo(
    () => enrichedRows.reduce((acc, r) => acc + (r.crmUsed?.usedQty ?? 0), 0),
    [enrichedRows],
  );

  const sourceEntries = useMemo(() => {
    const names = data?.sources ?? {};
    const statuses = data?.source_status ?? {};
    const keys = Array.from(new Set([...Object.keys(names), ...Object.keys(statuses)]));
    return keys.map((k) => ({
      key: k,
      title: names[k] || k,
      health: statuses[k] ?? {},
    }));
  }, [data?.sources, data?.source_status]);

  const activeSourcesCount = useMemo(
    () => sourceEntries.filter((s) => !s.health.error && (s.health.count ?? 0) > 0).length,
    [sourceEntries],
  );

  const selectedDrawerRow = useMemo(
    () => enrichedRows.find((r) => r.key === selectedDrawerRowKey) ?? null,
    [enrichedRows, selectedDrawerRowKey],
  );

  const handleSaveOverride = async (rowKey: string, nextValue: number | null) => {
    const currentOverrides = { ...(data?.settings?.overrides ?? {}) };
    if (nextValue == null || nextValue <= 0) {
      delete currentOverrides[rowKey];
    } else {
      currentOverrides[rowKey] = Math.round(nextValue);
    }

    try {
      await saveSettingsMutation.mutateAsync({
        revision: data?.settings?.revision,
        rules: rulesDraft,
        overrides: currentOverrides,
      });
      if (nextValue == null) {
        setManualInputs((prev) => {
          const copy = { ...prev };
          delete copy[rowKey];
          return copy;
        });
      }
      notifications.show({
        color: 'teal',
        title: nextValue == null ? 'Ручная цена сброшена' : 'Ручная цена сохранена',
        message:
          nextValue == null
            ? 'Модель переведена обратно на автоматический расчёт по рынку.'
            : `В калькуляторе выкупа зафиксирована цена ${formatRub(nextValue)}.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения цены',
        message: err instanceof Error ? err.message : 'Обновите страницу и повторите',
      });
    }
  };

  const handleSaveRules = async () => {
    try {
      await saveSettingsMutation.mutateAsync({
        revision: data?.settings?.revision,
        rules: rulesDraft,
        overrides: data?.settings?.overrides ?? {},
      });
      setRulesDirty(false);
      notifications.show({
        color: 'teal',
        title: 'Правила оценки выкупа сохранены',
        message: 'Формулы пересчитаны для всех 104 модификаций.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения правил',
        message: err instanceof Error ? err.message : 'Проверьте введённые значения',
      });
    }
  };

  const handleSaveAdvanced = async () => {
    const cleanNumericMap = (src: Record<string, number | string>) => {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(src)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) {
          out[k] = Math.round(n);
        }
      }
      return out;
    };

    try {
      await saveAdvancedMutation.mutateAsync({
        model_percent: cleanNumericMap(advPercentDraft),
        battery_cost: cleanNumericMap(advBatteryDraft),
        repair_cost: cleanNumericMap(advRepairDraft),
      });
      setAdvDirty(false);
      notifications.show({
        color: 'teal',
        title: 'Индивидуальные вычеты сохранены',
        message: 'Стоимость замены АКБ и ремонта по моделям обновлена.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения',
        message: err instanceof Error ? err.message : 'Повторите попытку',
      });
    }
  };

  const columns = useMemo<MRT_ColumnDef<EnrichedTradeInRow>[]>(
    () => [
      {
        accessorKey: 'model',
        header: 'Модель и память',
        size: 195,
        Cell: ({ row }) => {
          const item = row.original;
          return (
            <Box>
              <Text size="sm" fw={700}>
                {item.model} {formatBotMemoryLabel(item.memory)}
              </Text>
              <Text size="11px" c="dimmed" className="tabular-nums">
                Источников с ценой: {item.sourcesCount}
              </Text>
            </Box>
          );
        },
      },
      {
        accessorKey: 'automatic',
        header: 'Автооценка',
        size: 120,
        Cell: ({ row }) => (
          <Text size="sm" fw={600} className="tabular-nums">
            {formatRub(row.original.automatic)}
          </Text>
        ),
      },
      {
        accessorKey: 'effective',
        header: 'Цена выкупа в боте',
        size: 150,
        Cell: ({ row }) => {
          const item = row.original;
          const isManual = item.manual != null && item.manual > 0;
          const kindLabel =
            TRADEIN_KIND_LABELS[isManual ? 'manual' : (item.kind ?? '')] || 'Авто';
          return (
            <Stack gap={2}>
              <Text
                size="sm"
                fw={800}
                c={isManual ? 'indigo.7' : 'teal.8'}
                className="tabular-nums"
              >
                {formatRub(item.effective)}
              </Text>
              <Badge
                size="xs"
                variant="light"
                color={isManual ? 'indigo' : 'blue'}
                w="fit-content"
              >
                {kindLabel}
              </Badge>
            </Stack>
          );
        },
      },
      {
        id: 'crmUsedStock',
        header: 'Б/У на складе CRM',
        size: 150,
        accessorFn: (r) => r.crmUsed?.usedQty ?? 0,
        Cell: ({ row }) => {
          const item = row.original;
          if (!item.crmUsed || item.crmUsed.usedQty <= 0) {
            return (
              <Text size="xs" c="dimmed">
                0 шт. на витрине
              </Text>
            );
          }
          const spread =
            item.crmUsed.avgRetailPrice > 0 && item.effective
              ? item.crmUsed.avgRetailPrice - item.effective
              : null;
          return (
            <Stack gap={2}>
              <Badge size="xs" variant="light" color="teal" w="fit-content" className="tabular-nums">
                В наличии: {item.crmUsed.usedQty} шт.
              </Badge>
              {item.crmUsed.avgRetailPrice > 0 && (
                <Text size="11px" c="dimmed" className="tabular-nums">
                  Витрина: {formatRub(item.crmUsed.avgRetailPrice)}
                  {spread != null && spread > 0 ? ` (+${formatRub(spread)})` : ''}
                </Text>
              )}
            </Stack>
          );
        },
      },
      {
        id: 'manualControl',
        header: 'Ручная цена выкупа, ₽',
        size: 265,
        enableSorting: false,
        Cell: ({ row }) => {
          const item = row.original;
          const draftVal = manualInputs[item.key] ?? '';
          const numericVal = Number(draftVal);
          const hasChanged =
            Number.isFinite(numericVal) &&
            numericVal > 0 &&
            Math.round(numericVal) !== (item.manual ?? -1);

          return (
            <Group gap={6} wrap="nowrap" onClick={(e) => e.stopPropagation()}>
              <SafeNumberInput
                aria-label={`Ручная цена ${item.model} ${item.memory}`}
                size="xs"
                placeholder="Авто"
                min={0}
                step={500}
                thousandSeparator=" "
                value={draftVal}
                onChange={(v) =>
                  setManualInputs((prev) => ({
                    ...prev,
                    [item.key]: v,
                  }))
                }
                style={{ width: 115 }}
              />
              <Button
                type="button"
                size="compact-xs"
                color="blue"
                disabled={!hasChanged || saveSettingsMutation.isPending}
                onClick={() => void handleSaveOverride(item.key, numericVal)}
              >
                Сохранить
              </Button>
              <Tooltip label="Сбросить ручную цену к автоматике">
                <ActionIcon
                  variant="default"
                  size="sm"
                  disabled={item.manual == null || saveSettingsMutation.isPending}
                  aria-label="Сбросить ручную цену"
                  onClick={() => void handleSaveOverride(item.key, null)}
                >
                  <RotateCcw size={13} />
                </ActionIcon>
              </Tooltip>
              <Button
                type="button"
                size="compact-xs"
                variant="light"
                color="gray"
                onClick={() => setSelectedDrawerRowKey(item.key)}
              >
                Источники ({item.sourcesCount})
              </Button>
            </Group>
          );
        },
      },
    ],
    [manualInputs, saveSettingsMutation.isPending, rulesDraft, data?.settings],
  );

  const mobileHiddenCols = useMemo(
    () => ({
      automatic: false,
      crmUsedStock: false,
    }),
    [],
  );
  const mrtState = useResponsiveMrtState(mobileHiddenCols, isMobile);

  const table = useMantineReactTable({
    columns,
    data: filteredRows,
    localization: MRT_RU_LOCALIZATION,
    getRowId: (r) => r.key,
    autoResetPageIndex: false,
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    onDensityChange: mrtState.onDensityChange,
    onColumnVisibilityChange: mrtState.onColumnVisibilityChange,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableDensityToggle: true,
    enableFullScreenToggle: false,
    enableHiding: true,
    enableStickyHeader: !isMobile,
    initialState: {
      density: isMobile ? 'xs' : 'md',
    },
    state: {
      sorting,
      pagination,
      density: mrtState.density,
      columnVisibility: mrtState.columnVisibility,
      isLoading: tradeInQuery.isLoading,
      showProgressBars: tradeInQuery.isFetching,
    },
    mantinePaperProps: {
      shadow: 'none',
      radius: 'md',
      withBorder: true,
      style: {
        ...paperStyle,
        maxWidth: '100%',
      },
    },
    mantineTableContainerProps: {
      style: {
        ...RESPONSIVE_MRT_CONTAINER_PROPS.style,
        maxHeight: isMobile ? undefined : 'calc(100dvh - 360px)',
      },
    },
    mantineTableProps: {
      highlightOnHover: true,
      striped: false,
      withColumnBorders: false,
    },
    mantineTableBodyRowProps: ({ row }) => ({
      className: 'crm-mrt-row',
      onClick: (event) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, input, a')) return;
        setSelectedDrawerRowKey(row.original.key);
      },
      style: { cursor: 'pointer' },
    }),
    renderTopToolbarCustomActions: () => (
      <Group gap="xs" wrap="wrap" align="center">
        <Badge variant="light" color="blue" size="md" className="tabular-nums">
          Моделей: {filteredRows.length}
        </Badge>
        <Badge variant="light" color="teal" size="md" className="tabular-nums">
          Б/У на складе CRM: {totalUsedUnitsInCrm} шт.
        </Badge>
      </Group>
    ),
  });

  if (!isAllowed) {
    return (
      <Alert color="orange" title="Доступ ограничен" icon={<AlertCircle size={18} />}>
        Раздел управления Trade-in ботом доступен только владельцу CRM.
      </Alert>
    );
  }

  const isEnabled = Boolean(data?.settings?.rules?.enabled ?? rulesDraft.enabled);

  return (
    <Stack gap="md" className="crm-page-shell" data-testid="tradein-bot-page">
      {/* 1. Шапка раздела — 1-в-1 в стилистике PriceMonitorPage и SettingsPage */}
      <Paper p={{ base: 'sm', md: 'md' }} style={paperStyle}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box style={{ minWidth: 0 }}>
            <Group gap="xs" align="center" wrap="wrap">
              <Repeat size={22} color="#2563EB" />
              <Title order={3}>Trade-in · бот и матрица выкупа</Title>
              <Badge
                variant="light"
                color={
                  tradeInQuery.isError && !data
                    ? 'orange'
                    : tradeInQuery.isLoading && !data
                      ? 'gray'
                      : isEnabled
                        ? 'teal'
                        : 'orange'
                }
              >
                {tradeInQuery.isError && !data
                  ? 'Ожидание связи'
                  : tradeInQuery.isLoading && !data
                    ? 'Загрузка…'
                    : isEnabled
                      ? 'Выкуп активен'
                      : 'На паузе'}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed" mt={4}>
              Автоматический расчёт выкупных цен Б/У iPhone по {sourceEntries.length || 9} рыночным источникам с сверкой Б/У остатков нашего склада CRM, защитой минимальной прибыли и уценками по АКБ.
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
                  color={activeSourcesCount > 0 ? 'teal' : 'gray'}
                  className="tabular-nums"
                >
                  {activeSourcesCount}/{sourceEntries.length || 9}
                </Badge>
              }
              onClick={() => setActiveTab('sources')}
            >
              Источники ({sourceEntries.length || 9})
            </Button>

            {onOpenPos && (
              <Button
                type="button"
                variant="default"
                size="sm"
                leftSection={<ShoppingCart size={15} />}
                onClick={onOpenPos}
              >
                Выкуп в POS
              </Button>
            )}

            <Button
              component="a"
              href="https://t.me/iCase52PriceBot?start=tradein"
              target="_blank"
              rel="noopener noreferrer"
              variant="default"
              size="sm"
              rightSection={<ExternalLink size={14} />}
            >
              Бот @iCase52PriceBot
            </Button>

            <Button
              type="button"
              color="blue"
              size="sm"
              leftSection={<RefreshCw size={15} />}
              loading={refreshMutation.isPending}
              onClick={async () => {
                try {
                  await refreshMutation.mutateAsync();
                  notifications.show({
                    color: 'teal',
                    title: 'Обновление источников запущено',
                    message: 'Свежие прайсы скупок и Б/У витрин подтянутся в течение минуты.',
                  });
                } catch (err) {
                  notifications.show({
                    color: 'red',
                    title: 'Ошибка запуска обхода',
                    message: err instanceof Error ? err.message : 'Проверьте соединение с сервисом бота',
                  });
                }
              }}
            >
              Обновить источники
            </Button>
          </Group>
        </Group>

        {tradeInQuery.isError && (
          <Alert
            mt="sm"
            py="xs"
            color="orange"
            variant="light"
            icon={<AlertCircle size={16} />}
          >
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="xs">
                {tradeInQuery.error instanceof Error
                  ? tradeInQuery.error.message
                  : 'Не удалось загрузить матрицу выкупа /telegram-price-bot/api/tradein/status.'}
              </Text>
              <Button
                size="compact-xs"
                variant="light"
                color="orange"
                onClick={() => void tradeInQuery.refetch()}
              >
                Повторить
              </Button>
            </Group>
          </Alert>
        )}
      </Paper>

      {/* 2. Единая полоса из 4 KPI-карточек (1-в-1 как в Мониторинге цен) */}
      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <Paper p="sm" style={paperStyle}>
          <Text size="xs" c="dimmed">
            Автооценки моделей
          </Text>
          {tradeInQuery.isLoading ? (
            <Skeleton height={24} width={90} mt={4} />
          ) : (
            <Text size="lg" fw={800} mt={2} className="tabular-nums">
              {coveredCount} / {enrichedRows.length}
            </Text>
          )}
          <Text size="11px" c="dimmed">
            Отличное сост., АКБ 95–100%
          </Text>
        </Paper>

        <Paper p="sm" style={paperStyle}>
          <Text size="xs" c="dimmed">
            Активных источников
          </Text>
          {tradeInQuery.isLoading ? (
            <Skeleton height={24} width={60} mt={4} />
          ) : (
            <Text size="lg" fw={800} mt={2} c="teal.7" className="tabular-nums">
              {activeSourcesCount}
            </Text>
          )}
          <Text size="11px" c="dimmed">
            Обход каждые 6 часов (свежесть 24 ч)
          </Text>
        </Paper>

        <Paper p="sm" style={paperStyle}>
          <Text size="xs" c="dimmed">
            Б/У iPhone на складе CRM
          </Text>
          {stockQuery.isLoading ? (
            <Skeleton height={24} width={70} mt={4} />
          ) : (
            <Text size="lg" fw={800} mt={2} className="tabular-nums">
              {totalUsedUnitsInCrm} шт.
            </Text>
          )}
          <Text size="11px" c="dimmed" className="tabular-nums">
            Ручных фикс-цен в боте: {manualOverridesCount}
          </Text>
        </Paper>

        <Paper p="sm" style={paperStyle}>
          <Text size="xs" c="dimmed">
            Защита минимальной маржи
          </Text>
          {tradeInQuery.isLoading ? (
            <Skeleton height={24} width={95} mt={4} />
          ) : (
            <Text size="lg" fw={800} mt={2} c="teal.8" className="tabular-nums">
              {formatRub(data?.settings?.rules?.min_profit_rub ?? rulesDraft.min_profit_rub)}
            </Text>
          )}
          <Text size="11px" c="dimmed" className="tabular-nums">
            Резерв Б/У: {formatRub(data?.settings?.rules?.retail_reserve_rub ?? rulesDraft.retail_reserve_rub)}
          </Text>
        </Paper>
      </SimpleGrid>

      {/* 3. Нативные вкладки Mantine Tabs (1-в-1 как в SettingsPage) */}
      <Tabs
        value={activeTab}
        onChange={(v) => setActiveTab((v as TradeInBotTabKey) || 'models')}
        variant="outline"
        radius="md"
        keepMounted={false}
      >
        <Box className="crm-scroll-strip" mb="md">
          <Tabs.List style={{ flexWrap: 'nowrap' }} data-testid="tradein-bot-tabs">
            <Tabs.Tab value="models" leftSection={<Smartphone size={15} />}>
              Матрица выкупа ({enrichedRows.length})
            </Tabs.Tab>
            <Tabs.Tab value="rules" leftSection={<Sliders size={15} />}>
              Правила оценки выкупа
            </Tabs.Tab>
            <Tabs.Tab value="advanced" leftSection={<Wrench size={15} />}>
              Индивидуальные вычеты
            </Tabs.Tab>
            <Tabs.Tab value="sources" leftSection={<Database size={15} />}>
              Источники рынка ({sourceEntries.length})
            </Tabs.Tab>
          </Tabs.List>
        </Box>

        {/* ВКЛАДКА 1: МАТРИЦА ВЫКУПА */}
        <Tabs.Panel value="models">
          <Stack gap="md">
            <Paper p={{ base: 'sm', md: 'md' }} style={paperStyle}>
              <Stack gap="sm">
                <Group gap="sm" wrap="wrap" align="center">
                  <TextInput
                    style={{ flex: '1 1 240px', minWidth: 0 }}
                    size="sm"
                    placeholder="Поиск модели iPhone (например: iPhone 15 Pro 256, 16 Pro Max)…"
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
                  />

                  <Box className="crm-scroll-strip" style={{ maxWidth: '100%' }}>
                    <SegmentedControl
                      size="xs"
                      radius="md"
                      color="blue"
                      value={genFilter}
                      onChange={setGenFilter}
                      data={[
                        { value: 'all', label: 'Все серии' },
                        { value: '16', label: 'iPhone 16' },
                        { value: '15', label: 'iPhone 15' },
                        { value: '14', label: 'iPhone 14' },
                        { value: '13', label: 'iPhone 13' },
                        { value: '12', label: 'iPhone 12' },
                        { value: '11', label: 'iPhone 11' },
                      ]}
                    />
                  </Box>
                </Group>

                <Chip.Group
                  multiple={false}
                  value={modeFilter}
                  onChange={(v) =>
                    setModeFilter(
                      (v as 'all' | 'manual' | 'in_crm_used' | 'missing') || 'all',
                    )
                  }
                >
                  <Group gap={6} wrap="wrap">
                    <Chip value="all" size="xs" variant="light">
                      Все модели ({enrichedRows.length})
                    </Chip>
                    <Chip value="in_crm_used" size="xs" variant="light" color="teal">
                      Есть Б/У на складе CRM ({inCrmUsedModelsCount})
                    </Chip>
                    <Chip value="manual" size="xs" variant="light" color="indigo">
                      Ручная цена ({manualOverridesCount})
                    </Chip>
                    <Chip value="missing" size="xs" variant="light" color="orange">
                      Без автооценки ({Math.max(0, enrichedRows.length - coveredCount)})
                    </Chip>
                  </Group>
                </Chip.Group>
              </Stack>
            </Paper>

            <MantineReactTable table={table} />
          </Stack>
        </Tabs.Panel>

        {/* ВКЛАДКА 2: ПРАВИЛА ОЦЕНКИ ВЫКУПА */}
        <Tabs.Panel value="rules">
          <Paper p="md" style={paperStyle}>
            <Stack gap="md">
              <Group justify="space-between" align="center" wrap="wrap">
                <Box>
                  <Text fw={700} size="md">
                    Формулы расчёта выкупной цены и уценки по состоянию / АКБ
                  </Text>
                  <Text size="xs" c="dimmed">
                    Бот выбирает ориентир по свежим прайсам выкупа или Б/У витринам конкурентов и вычитает резервы и минимальную прибыль магазина.
                  </Text>
                </Box>
                <Switch
                  checked={rulesDraft.enabled}
                  onChange={(e) => {
                    setRulesDraft((prev) => ({ ...prev, enabled: e.currentTarget.checked }));
                    setRulesDirty(true);
                  }}
                  color="teal"
                  label="Калькулятор выкупа в Telegram включён"
                />
              </Group>

              <Divider label="Расчёт от розничных витрин Б/У" labelPosition="left" />

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                <SafeNumberInput
                  label="Доля от Б/У розницы рынка, %"
                  min={40}
                  max={98}
                  step={1}
                  value={rulesDraft.retail_percent}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      retail_percent: typeof v === 'number' ? v : 85,
                    }));
                    setRulesDirty(true);
                  }}
                />
                <SafeNumberInput
                  label="Минимальная прибыль магазина, ₽"
                  min={0}
                  step={500}
                  thousandSeparator=" "
                  value={rulesDraft.min_profit_rub}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      min_profit_rub: typeof v === 'number' ? v : 3000,
                    }));
                    setRulesDirty(true);
                  }}
                />
                <SafeNumberInput
                  label="Резерв на подготовку Б/У, ₽"
                  min={0}
                  step={500}
                  thousandSeparator=" "
                  value={rulesDraft.retail_reserve_rub}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      retail_reserve_rub: typeof v === 'number' ? v : 1500,
                    }));
                    setRulesDirty(true);
                  }}
                />
              </SimpleGrid>

              <Divider label="Расчёт от прайсов скупок конкурентов" labelPosition="left" />

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                <SafeNumberInput
                  label="От медианы при 2+ источниках, %"
                  min={50}
                  max={100}
                  step={1}
                  value={rulesDraft.reference_percent}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      reference_percent: typeof v === 'number' ? v : 92,
                    }));
                    setRulesDirty(true);
                  }}
                />
                <SafeNumberInput
                  label="При 1 источнике скупки, %"
                  min={50}
                  max={100}
                  step={1}
                  value={rulesDraft.single_reference_percent}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      single_reference_percent: typeof v === 'number' ? v : 85,
                    }));
                    setRulesDirty(true);
                  }}
                />
                <SafeNumberInput
                  label="Доп. резерв от прайса скупки, ₽"
                  min={0}
                  step={250}
                  thousandSeparator=" "
                  value={rulesDraft.reference_reserve_rub}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      reference_reserve_rub: typeof v === 'number' ? v : 500,
                    }));
                    setRulesDirty(true);
                  }}
                />
              </SimpleGrid>

              <Divider label="Уценка за следы носки и износ аккумулятора" labelPosition="left" />

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                <SafeNumberInput
                  label="Хорошее сост. (от Б/У розницы), −%"
                  min={0}
                  max={40}
                  step={1}
                  value={rulesDraft.good_discount_pct}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      good_discount_pct: typeof v === 'number' ? v : 5,
                    }));
                    setRulesDirty(true);
                  }}
                />
                <SafeNumberInput
                  label="Хорошее сост. (от прайса скупки), −%"
                  min={0}
                  max={40}
                  step={1}
                  value={rulesDraft.reference_good_discount_pct}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      reference_good_discount_pct: typeof v === 'number' ? v : 10,
                    }));
                    setRulesDirty(true);
                  }}
                />
                <SafeNumberInput
                  label="Износ АКБ 85–89%, −%"
                  min={0}
                  max={35}
                  step={1}
                  value={rulesDraft.battery_85_discount_pct}
                  onChange={(v) => {
                    setRulesDraft((p) => ({
                      ...p,
                      battery_85_discount_pct: typeof v === 'number' ? v : 5,
                    }));
                    setRulesDirty(true);
                  }}
                />
              </SimpleGrid>

              <Group justify="flex-end">
                <Button
                  color="blue"
                  leftSection={<Save size={15} />}
                  loading={saveSettingsMutation.isPending}
                  onClick={() => void handleSaveRules()}
                >
                  Сохранить правила оценки
                </Button>
              </Group>
            </Stack>
          </Paper>
        </Tabs.Panel>

        {/* ВКЛАДКА 3: ИНДИВИДУАЛЬНЫЕ ВЫЧЕТЫ ПО МОДЕЛЯМ */}
        <Tabs.Panel value="advanced">
          <Paper p="md" style={paperStyle}>
            <Stack gap="sm">
              <Group justify="space-between" align="center" wrap="wrap" gap="sm">
                <Box>
                  <Text fw={700} size="md">
                    Индивидуальные коэффициенты и стоимость замены АКБ / ремонта по линейкам
                  </Text>
                  <Text size="xs" c="dimmed">
                    Если поле пустое — применяется общее базовое правило. Заполненные суммы вычитаются при износе АКБ &lt; 85% или дефектах.
                  </Text>
                </Box>
                <Button
                  color="blue"
                  size="sm"
                  leftSection={<Save size={15} />}
                  loading={saveAdvancedMutation.isPending}
                  onClick={() => void handleSaveAdvanced()}
                >
                  Сохранить вычеты
                </Button>
              </Group>

              <TextInput
                size="sm"
                placeholder="Фильтр линейки (iPhone 15 Pro, iPhone 16)…"
                leftSection={<Search size={16} color="#2563EB" />}
                value={advSearch}
                onChange={(e) => setAdvSearch(e.currentTarget.value)}
              />

              <Box style={{ overflowX: 'auto' }}>
                <Table withTableBorder highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Линейка iPhone</Table.Th>
                      <Table.Th style={{ width: 170 }}>Свой % от рынка</Table.Th>
                      <Table.Th style={{ width: 190 }}>Вычет замены АКБ, ₽</Table.Th>
                      <Table.Th style={{ width: 190 }}>Базовый вычет ремонта, ₽</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {(advancedQuery.data?.models ?? [])
                      .filter((m) =>
                        advSearch.trim()
                          ? m.toLowerCase().includes(advSearch.trim().toLowerCase())
                          : true,
                      )
                      .map((modelName) => (
                        <Table.Tr key={modelName}>
                          <Table.Td fw={600}>{modelName}</Table.Td>
                          <Table.Td>
                            <SafeNumberInput
                              size="xs"
                              placeholder="По правилу"
                              min={40}
                              max={99}
                              value={advPercentDraft[modelName] ?? ''}
                              onChange={(v) => {
                                setAdvPercentDraft((p) => ({ ...p, [modelName]: v }));
                                setAdvDirty(true);
                              }}
                            />
                          </Table.Td>
                          <Table.Td>
                            <SafeNumberInput
                              size="xs"
                              placeholder="Авто"
                              min={0}
                              step={500}
                              thousandSeparator=" "
                              value={advBatteryDraft[modelName] ?? ''}
                              onChange={(v) => {
                                setAdvBatteryDraft((p) => ({ ...p, [modelName]: v }));
                                setAdvDirty(true);
                              }}
                            />
                          </Table.Td>
                          <Table.Td>
                            <SafeNumberInput
                              size="xs"
                              placeholder="Авто"
                              min={0}
                              step={500}
                              thousandSeparator=" "
                              value={advRepairDraft[modelName] ?? ''}
                              onChange={(v) => {
                                setAdvRepairDraft((p) => ({ ...p, [modelName]: v }));
                                setAdvDirty(true);
                              }}
                            />
                          </Table.Td>
                        </Table.Tr>
                      ))}
                  </Table.Tbody>
                </Table>
              </Box>
            </Stack>
          </Paper>
        </Tabs.Panel>

        {/* ВКЛАДКА 4: ИСТОЧНИКИ РЫНКА (9 ИСТОЧНИКОВ) */}
        <Tabs.Panel value="sources">
          <Paper p="md" style={paperStyle}>
            <Stack gap="md">
              <Group justify="space-between" align="center" wrap="wrap">
                <Box>
                  <Text fw={700} size="md">
                    Подключённые рыночные источники выкупа и Б/У витрин
                  </Text>
                  <Text size="xs" c="dimmed">
                    Автоматический сбор и кросс-проверка цен каждые 6 часов. Устаревшие записи старше 24 часов исключаются из расчёта.
                  </Text>
                </Box>
                <Badge variant="light" color="teal" size="lg" className="tabular-nums">
                  Доступно: {activeSourcesCount} из {sourceEntries.length}
                </Badge>
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
                {sourceEntries.map((src) => {
                  const hasError = Boolean(src.health.error);
                  const count = src.health.count ?? 0;
                  return (
                    <Paper
                      key={src.key}
                      p="sm"
                      style={{
                        borderRadius: 10,
                        backgroundColor: '#F8FAFC',
                        border: '1px solid #E2E8F0',
                      }}
                    >
                      <Group justify="space-between" align="flex-start" wrap="nowrap">
                        <Box style={{ minWidth: 0 }}>
                          <Text size="sm" fw={700} lineClamp={1}>
                            {src.title}
                          </Text>
                          <Text size="11px" c="dimmed" mt={2} className="tabular-nums">
                            Проверен: {formatMskDateTime(src.health.checked_at)}
                          </Text>
                        </Box>
                        <Badge
                          size="xs"
                          variant="light"
                          color={hasError ? 'red' : count > 0 ? 'teal' : 'gray'}
                        >
                          {hasError ? 'Ошибка' : 'Доступен'}
                        </Badge>
                      </Group>

                      <Group justify="space-between" mt="xs">
                        <Text size="xs" c="dimmed">
                          Найдено цен моделей:
                        </Text>
                        <Text size="sm" fw={800} className="tabular-nums">
                          {count}
                        </Text>
                      </Group>
                      {src.health.error && (
                        <Text size="11px" c="red.7" mt={4} lineClamp={2}>
                          {src.health.error}
                        </Text>
                      )}
                    </Paper>
                  );
                })}
              </SimpleGrid>
            </Stack>
          </Paper>
        </Tabs.Panel>
      </Tabs>

      {/* Правая шторка SafeDrawer: детальная карточка модели по 9 источникам и состояниям */}
      <SafeDrawer
        opened={Boolean(selectedDrawerRow)}
        onClose={() => setSelectedDrawerRowKey(null)}
        position="right"
        size="md"
        title={
          <Text fw={700} size="sm">
            {selectedDrawerRow
              ? `${selectedDrawerRow.model} ${formatBotMemoryLabel(selectedDrawerRow.memory)}`
              : 'Источники оценки модели'}
          </Text>
        }
      >
        {selectedDrawerRow && (
          <Stack gap="md">
            <SimpleGrid cols={3} spacing="xs">
              <Paper p="xs" style={paperStyle}>
                <Text size="11px" c="dimmed">
                  Отличное (95–100%)
                </Text>
                <Text size="sm" fw={800} c="teal.8" className="tabular-nums">
                  {formatRub(selectedDrawerRow.effective)}
                </Text>
              </Paper>
              <Paper p="xs" style={paperStyle}>
                <Text size="11px" c="dimmed">
                  Хорошее сост.
                </Text>
                <Text size="sm" fw={700} className="tabular-nums">
                  {selectedDrawerRow.effective
                    ? formatRub(
                        Math.round(
                          (selectedDrawerRow.effective *
                            (100 -
                              (selectedDrawerRow.kind === 'buyback_reference'
                                ? rulesDraft.reference_good_discount_pct
                                : rulesDraft.good_discount_pct))) /
                            100 /
                            500,
                        ) * 500,
                      )
                    : '—'}
                </Text>
              </Paper>
              <Paper p="xs" style={paperStyle}>
                <Text size="11px" c="dimmed">
                  АКБ 85–89%
                </Text>
                <Text size="sm" fw={700} className="tabular-nums">
                  {selectedDrawerRow.effective
                    ? formatRub(
                        Math.round(
                          (selectedDrawerRow.effective *
                            (100 - rulesDraft.battery_85_discount_pct)) /
                            100 /
                            500,
                        ) * 500,
                      )
                    : '—'}
                </Text>
              </Paper>
            </SimpleGrid>

            {selectedDrawerRow.crmUsed && selectedDrawerRow.crmUsed.usedQty > 0 && (
              <Alert color="teal" variant="light" py="xs">
                <Text size="xs">
                  На складах CRM сейчас в наличии <b>{selectedDrawerRow.crmUsed.usedQty} шт.</b> Б/У этой модификации (средняя цена витрины:{' '}
                  <b>{formatRub(selectedDrawerRow.crmUsed.avgRetailPrice)}</b>).
                </Text>
              </Alert>
            )}

            <Box>
              <Text size="xs" fw={700} mb={6}>
                Цены в рыночных источниках ({selectedDrawerRow.sourcesCount})
              </Text>
              {selectedDrawerRow.sourcesCount === 0 ? (
                <Text size="xs" c="dimmed">
                  По этой модификации пока нет активных котировок в источниках.
                </Text>
              ) : (
                <Stack gap={6}>
                  {Object.entries(selectedDrawerRow.sources ?? {}).flatMap(([srcKey, offers]) =>
                    (offers ?? []).map((off, idx) => (
                      <Paper
                        key={`${srcKey}-${idx}`}
                        p="xs"
                        style={{
                          borderRadius: 8,
                          backgroundColor: '#F8FAFC',
                          border: '1px solid #E2E8F0',
                        }}
                      >
                        <Group justify="space-between" align="center">
                          <Box>
                            <Text size="xs" fw={700}>
                              {data?.sources?.[srcKey] || srcKey}
                            </Text>
                            <Text size="11px" c="dimmed">
                              {TRADEIN_KIND_LABELS[off.kind] || off.kind}
                              {off.sim ? ` · ${off.sim}` : ''}
                              {off.battery ? ` · АКБ ${off.battery}%` : ''}
                            </Text>
                          </Box>
                          <Stack gap={2} align="flex-end">
                            <Text size="sm" fw={800} className="tabular-nums">
                              {formatRub(off.price)}
                            </Text>
                            {off.good_price != null && (
                              <Text size="11px" c="dimmed" className="tabular-nums">
                                Хор.: {formatRub(off.good_price)}
                              </Text>
                            )}
                          </Stack>
                        </Group>
                      </Paper>
                    )),
                  )}
                </Stack>
              )}
            </Box>
          </Stack>
        )}
      </SafeDrawer>
    </Stack>
  );
}
