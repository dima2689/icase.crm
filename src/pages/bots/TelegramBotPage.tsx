import { useEffect, useMemo, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  CopyButton,
  Divider,
  Group,
  Image as MantineImage,
  Loader,
  Paper,
  Popover,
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
  BarChart3,
  CalendarCheck,
  Camera,
  Check,
  Copy,
  ExternalLink,
  History,
  Inbox,
  PackagePlus,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings2,
  ShoppingCart,
  Sparkles,
  Tag,
  TrendingUp,
  X,
} from 'lucide-react';
import { useClientsList } from '../../api/clients';
import { useStockList } from '../../api/stock';
import {
  callTgPriceBotApi,
  fetchTgRequestPhotoObjectUrl,
  formatBotMemoryLabel,
  formatMskDateTime,
  TG_BOT_BRAND_LABELS,
  TG_BOT_PHASE_LABELS,
  TG_BOT_PRICE_LEVELS,
  useSaveTgBotSettings,
  useSaveTgMarketingSettings,
  useSaveTgSmartSettings,
  useTgBotStatus,
  useTgInsightsHistory,
  useTgInsightsStatus,
  useTgMarketingStatus,
  useTgRequestsList,
  useTgRequestsStatus,
  useTgSmartStatus,
  useTgTradeInStatus,
  useTriggerTgBotRefresh,
  useTriggerTgRequestsSync,
  type TgBotRequestItem,
  type TgSmartHistoryResponse,
  type TgSmartRow,
} from '../../api/telegramPriceBot';
import type {
  ClientRecord,
  PendingClientContext,
  PendingPriceMonitorReceiveDraft,
  StaffProfile,
  StorePoint,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { MessengerActionMenu } from '../../components/MessengerActionMenu';
import { SafeDrawer, SafeNumberInput, SafeSelect } from '../../core/ui';
import { usePersistedState } from '../../hooks/usePersistedState';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import { extractPhone10, formatMoney } from '../../utils/format';

export type TelegramBotTabKey = 'smart' | 'requests' | 'settings' | 'insights';

export interface TelegramBotPageProps {
  staff: StaffProfile;
  currentStore?: StorePoint | null;
  onStartReceiveFromMarket?: (draft: PendingPriceMonitorReceiveDraft) => void;
  onStartPosForClient?: (client: PendingClientContext) => void;
  onOpenPreorders?: () => void;
}

const MRT_RU_LOCALIZATION: Partial<MRT_Localization> = {
  noRecordsToDisplay: 'Позиции по выбранным фильтрам не найдены',
  rowsPerPage: 'Строк на странице',
  of: 'из',
  search: 'Поиск',
  showHideColumns: 'Колонки',
  toggleDensity: 'Плотность строк',
  sortByColumnAsc: 'Сортировать по возрастанию',
  sortByColumnDesc: 'Сортировать по убыванию',
  clearSort: 'Сбросить сортировку',
};

const MRT_REQ_LOCALIZATION: Partial<MRT_Localization> = {
  ...MRT_RU_LOCALIZATION,
  noRecordsToDisplay: 'Заявки из Telegram-бота по выбранному фильтру не найдены',
};

const REQUEST_STATUS_LABELS: Readonly<Record<string, { label: string; color: string }>> = {
  new: { label: 'Новая', color: 'teal' },
  pending: { label: 'В очереди', color: 'orange' },
  in_progress: { label: 'В работе', color: 'blue' },
  converted: { label: 'Оформлена', color: 'indigo' },
  done: { label: 'Закрыта', color: 'gray' },
  cancelled: { label: 'Отменена', color: 'red' },
};

const EVENT_NAMES: Readonly<Record<string, string>> = {
  'tradein-settings': 'Настройки Trade-in сохранены',
  'tradein-refresh': 'Запрошено обновление источников Trade-in',
  settings: 'Обновлены правила наценки прайса',
  refresh: 'Запущено внеочередное обновление прайса',
  published: 'Прайсы в канале обновлены',
  error: 'Сбой цикла — запланирована повторная проверка',
};

const paperStyle = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E2E8F0',
} as const;

interface CrmCatalogMatchSummary {
  totalQty: number;
  ourPrice: number;
  modelName: string;
}

interface EnrichedChannelRow extends TgSmartRow {
  minCompetitorPrice: number | null;
  minCompetitorShop: string | null;
  diffVsCompetitorRub: number | null;
  crmMatch: CrmCatalogMatchSummary | null;
  marginRub: number | null;
}

function normalizeModelMatchKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/(?<![a-zа-я0-9])(apple|смартфон|телефон|новый|new|global|ru|rst)(?![a-zа-я0-9])/giu, ' ')
    .replace(/(\d+)\s*(гб|gb)/giu, '$1gb')
    .replace(/(\d+)\s*(тб|tb)/giu, '$1tb')
    .replace(/[^a-zа-я0-9]+/giu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function formatRub(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return formatMoney(Math.round(val));
}

function ChannelPriceRulePopover({
  row,
  ruleOverride,
  isSaving,
  onSelectRule,
}: {
  row: EnrichedChannelRow;
  ruleOverride: number | undefined;
  isSaving: boolean;
  onSelectRule: (sku: string, nextValue: number | null) => Promise<void>;
}) {
  const [opened, setOpened] = useState(false);
  const [customDraft, setCustomDraft] = useState<number | string>(
    ruleOverride != null && ruleOverride > 0 ? ruleOverride : (row.retail ?? ''),
  );

  const handleOpen = (next: boolean) => {
    setOpened(next);
    if (next) {
      setCustomDraft(
        ruleOverride != null && ruleOverride > 0 ? ruleOverride : (row.retail ?? ''),
      );
    }
  };

  const activeLabel =
    ruleOverride == null
      ? 'По сетке'
      : ruleOverride === -1
        ? 'По рынку'
        : ruleOverride === -2
          ? 'Мин. порог'
          : 'Фикс. цена';

  return (
    <Popover
      opened={opened}
      onChange={handleOpen}
      position="bottom-end"
      width={280}
      shadow="md"
      withArrow
    >
      <Popover.Target>
        <Button
          type="button"
          size="compact-xs"
          variant={ruleOverride != null ? 'filled' : 'light'}
          color={ruleOverride != null ? 'indigo' : 'blue'}
          leftSection={<Pencil size={12} />}
          onClick={() => handleOpen(!opened)}
        >
          {activeLabel}
        </Button>
      </Popover.Target>

      <Popover.Dropdown p="sm" style={paperStyle}>
        <Stack gap="xs">
          <Box>
            <Text size="xs" fw={700} lineClamp={1}>
              {row.name}
            </Text>
            <Text size="11px" c="dimmed">
              В канале: <b>{formatRub(row.retail)}</b> · Мин. порог: <b>{formatRub(row.floor)}</b>
            </Text>
          </Box>

          <Stack gap={5}>
            <Button
              type="button"
              size="compact-xs"
              variant={ruleOverride == null ? 'filled' : 'light'}
              color="blue"
              justify="space-between"
              fullWidth
              disabled={isSaving}
              onClick={async () => {
                await onSelectRule(row.sku, null);
                setOpened(false);
              }}
            >
              Автоматически по сетке наценки
            </Button>

            {row.recommended != null && (
              <Button
                type="button"
                size="compact-xs"
                variant={ruleOverride === -1 ? 'filled' : 'light'}
                color="teal"
                justify="space-between"
                fullWidth
                disabled={isSaving}
                rightSection={
                  <Text component="span" size="11px" fw={700} className="tabular-nums">
                    {formatRub(row.recommended)}
                  </Text>
                }
                onClick={async () => {
                  await onSelectRule(row.sku, -1);
                  setOpened(false);
                }}
              >
                По мин. конкуренту (с отступом)
              </Button>
            )}

            {row.floor != null && (
              <Button
                type="button"
                size="compact-xs"
                variant={ruleOverride === -2 ? 'filled' : 'light'}
                color="orange"
                justify="space-between"
                fullWidth
                disabled={isSaving}
                rightSection={
                  <Text component="span" size="11px" fw={700} className="tabular-nums">
                    {formatRub(row.floor)}
                  </Text>
                }
                onClick={async () => {
                  await onSelectRule(row.sku, -2);
                  setOpened(false);
                }}
              >
                По минимальному порогу прибыли
              </Button>
            )}
          </Stack>

          <Divider label="Своя цена в канале" labelPosition="center" />

          <Group gap={6} align="flex-end" wrap="nowrap">
            <SafeNumberInput
              size="xs"
              min={row.floor ?? 0}
              step={100}
              thousandSeparator=" "
              suffix=" ₽"
              value={customDraft}
              onChange={setCustomDraft}
              style={{ flex: 1 }}
            />
            <Button
              size="xs"
              color="blue"
              loading={isSaving}
              disabled={!customDraft || Number(customDraft) <= 0}
              onClick={async () => {
                await onSelectRule(row.sku, Math.round(Number(customDraft)));
                setOpened(false);
              }}
            >
              Применить
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

export function TelegramBotPage({
  staff,
  currentStore,
  onStartReceiveFromMarket,
  onStartPosForClient,
  onOpenPreorders,
}: TelegramBotPageProps) {
  const perms = usePermissions(staff);
  const { isMobile } = useResponsive();

  const [activeTab, setActiveTab] = usePersistedState<TelegramBotTabKey>(
    'crm_page_telegram_bot_tab',
    'smart',
  );
  const [smartSearch, setSmartSearch] = usePersistedState<string>(
    'crm_page_telegram_bot_search',
    '',
  );
  const [debouncedSmartSearch] = useDebouncedValue(smartSearch, 180);
  const [smartBrand, setSmartBrand] = usePersistedState<string>(
    'crm_page_telegram_bot_brand',
    'all',
  );
  const [smartQuickFilter, setSmartQuickFilter] = usePersistedState<
    'all' | 'in_crm' | 'missing_crm' | 'higher_market'
  >('crm_page_telegram_bot_filter', 'all');

  const [sorting, setSorting] = useState<MRT_SortingState>([]);
  const [pagination, setPagination] = useState<MRT_PaginationState>({
    pageIndex: 0,
    pageSize: 25,
  });

  // Заявки
  const [reqKind, setReqKind] = useState<string>('all');
  const [reqStatus, setReqStatus] = useState<string>('all');
  const [reqSearch, setReqSearch] = useState<string>('');
  const [debouncedReqSearch] = useDebouncedValue(reqSearch, 220);
  const [reqSorting, setReqSorting] = useState<MRT_SortingState>([]);
  const [reqPagination, setReqPagination] = useState<MRT_PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  });

  // Шторки SafeDrawer (история цены позиции и фото заявки)
  const [historyModalRow, setHistoryModalRow] = useState<EnrichedChannelRow | null>(null);
  const [historyData, setHistoryData] = useState<TgSmartHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [photoDrawerReq, setPhotoDrawerReq] = useState<{
    id: string;
    title: string;
    count: number;
  } | null>(null);
  const [photoObjectUrls, setPhotoObjectUrls] = useState<string[]>([]);
  const [photosLoading, setPhotosLoading] = useState(false);

  // Редактирование правил конкурентного ценообразования
  const [competitiveEnabled, setCompetitiveEnabled] = useState(false);
  const [competitiveUndercut, setCompetitiveUndercut] = useState<number>(500);
  const [smartRulesMap, setSmartRulesMap] = useState<Record<string, number>>({});
  const [smartDirty, setSmartDirty] = useState(false);

  // Сетка базовой наценки и цикла
  const [pausedDraft, setPausedDraft] = useState(false);
  const [intervalMinutesDraft, setIntervalMinutesDraft] = useState<number>(15);
  const [deliveryRubDraft, setDeliveryRubDraft] = useState<number>(500);
  const [minProfitRubDraft, setMinProfitRubDraft] = useState<number>(1500);
  const [feePercentDraft, setFeePercentDraft] = useState<number>(0);
  const [tierPercentsDraft, setTierPercentsDraft] = useState<number[]>([20, 15, 10, 7, 5]);
  const [settingsDirty, setSettingsDirty] = useState(false);

  // Аналитика и промокоды
  const [selectedInsightKey, setSelectedInsightKey] = useState<string | null>(null);
  const [dealsEnabledDraft, setDealsEnabledDraft] = useState(false);
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoDiscountInput, setPromoDiscountInput] = useState<number>(1000);
  const [promoLimitInput, setPromoLimitInput] = useState<number>(20);

  const isAllowed = perms.canAccessSection('telegram-bot');

  // Кэши самой CRM для сквозной интеграции со Складом и Клиентами
  const stockQuery = useStockList(staff);
  const clientsQuery = useClientsList();

  // Запросы к сервису бота
  const botStatusQuery = useTgBotStatus(isAllowed);
  const requestsStatusQuery = useTgRequestsStatus(isAllowed);
  const smartQuery = useTgSmartStatus(isAllowed && activeTab === 'smart');
  const requestsListQuery = useTgRequestsList(
    {
      page: 0,
      kind: reqKind === 'all' ? '' : reqKind,
      status: reqStatus === 'all' ? '' : reqStatus,
      q: debouncedReqSearch,
    },
    isAllowed && activeTab === 'requests',
  );
  const insightsQuery = useTgInsightsStatus(isAllowed && activeTab === 'insights');
  const tradeInModelsForInsights = useTgTradeInStatus(isAllowed && activeTab === 'insights');
  const insightHistoryQuery = useTgInsightsHistory(
    selectedInsightKey ?? '',
    isAllowed && activeTab === 'insights' && Boolean(selectedInsightKey),
  );
  const marketingQuery = useTgMarketingStatus(isAllowed && activeTab === 'insights');

  const refreshBotMutation = useTriggerTgBotRefresh();
  const syncRequestsMutation = useTriggerTgRequestsSync();
  const saveSmartMutation = useSaveTgSmartSettings();
  const saveSettingsMutation = useSaveTgBotSettings();
  const saveMarketingMutation = useSaveTgMarketingSettings();

  useEffect(() => {
    const s = botStatusQuery.data?.settings;
    if (!s || settingsDirty) return;
    setPausedDraft(Boolean(s.paused));
    setIntervalMinutesDraft(Math.max(5, Math.round((s.interval_seconds || 900) / 60)));
    setDeliveryRubDraft(Number(s.pricing?.delivery_rub ?? 500));
    setMinProfitRubDraft(Number(s.pricing?.min_profit_rub ?? 1500));
    setFeePercentDraft(Number(s.pricing?.fee_percent ?? 0));

    const tierMap = new Map<string, number>();
    for (const t of s.pricing?.tiers ?? []) {
      tierMap.set(t.up_to === null ? 'max' : String(t.up_to), Number(t.markup_percent ?? 0));
    }
    setTierPercentsDraft(
      TG_BOT_PRICE_LEVELS.map((lvl, idx) => {
        const key = lvl === null ? 'max' : String(lvl);
        return tierMap.get(key) ?? [20, 15, 10, 7, 5][idx] ?? 10;
      }),
    );
  }, [botStatusQuery.data?.settings, settingsDirty]);

  useEffect(() => {
    const sm = smartQuery.data?.settings;
    if (!sm || smartDirty) return;
    setCompetitiveEnabled(Boolean(sm.competitive));
    setCompetitiveUndercut(Number(sm.undercut ?? 0) || 500);
    setSmartRulesMap({ ...(sm.rules ?? {}) });
  }, [smartQuery.data?.settings, smartDirty]);

  useEffect(() => {
    if (marketingQuery.data?.settings) {
      setDealsEnabledDraft(Boolean(marketingQuery.data.settings.deals_enabled));
    }
  }, [marketingQuery.data?.settings]);

  useEffect(() => {
    if (!selectedInsightKey && (tradeInModelsForInsights.data?.rows?.length ?? 0) > 0) {
      setSelectedInsightKey(tradeInModelsForInsights.data?.rows[0]?.key ?? null);
    }
  }, [selectedInsightKey, tradeInModelsForInsights.data?.rows]);

  // Загрузка фотографий заявки в правый SafeDrawer
  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    async function loadPhotos() {
      if (!photoDrawerReq || photoDrawerReq.count <= 0) {
        setPhotoObjectUrls([]);
        return;
      }
      setPhotosLoading(true);
      try {
        const loaded: string[] = [];
        for (let i = 0; i < photoDrawerReq.count; i += 1) {
          const objUrl = await fetchTgRequestPhotoObjectUrl(photoDrawerReq.id, i);
          if (objUrl) {
            createdUrls.push(objUrl);
            loaded.push(objUrl);
          }
        }
        if (!cancelled) {
          setPhotoObjectUrls(loaded);
        }
      } catch {
        if (!cancelled) {
          setPhotoObjectUrls([]);
        }
      } finally {
        if (!cancelled) {
          setPhotosLoading(false);
        }
      }
    }

    void loadPhotos();
    return () => {
      cancelled = true;
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [photoDrawerReq]);

  // Индекс наличия товаров на складе самой CRM (для живого сопоставления прайса канала со складом CRM)
  const crmCatalogIndex = useMemo(() => {
    const map = new Map<string, CrmCatalogMatchSummary>();
    for (const row of stockQuery.data?.rows ?? []) {
      if (row.status === 'sold') continue;
      if (row.price > 0 && row.price < 5000) continue;
      if (/(?<![a-zа-яё0-9])(чехол|чехлы|стекло|стекла|пленк|кабель|шнур|ремешок|адаптер|держатель|брелок|запчаст|аккумулятор)(?![a-zа-яё0-9])/iu.test(`${row.model} ${row.categoryName || ''}`)) continue;
      const fullSpec = [row.model, row.memory, row.color].filter(Boolean).join(' ');
      const keys = [normalizeModelMatchKey(fullSpec), normalizeModelMatchKey(row.model)];
      for (const k of keys) {
        if (!k) continue;
        const prev = map.get(k);
        const addQty = row.qty > 0 ? row.qty : 0;
        if (!prev) {
          map.set(k, {
            totalQty: addQty,
            ourPrice: row.price,
            modelName: row.model,
          });
        } else {
          map.set(k, {
            totalQty: prev.totalQty + addQty,
            ourPrice: row.price > 0 ? Math.min(prev.ourPrice || row.price, row.price) : prev.ourPrice,
            modelName: prev.modelName,
          });
        }
      }
    }
    return map;
  }, [stockQuery.data?.rows]);

  // Индекс клиентов CRM по 10 цифрам телефона для связки заявок Telegram с карточками покупателей
  const crmClientsByPhone = useMemo(() => {
    const map = new Map<string, ClientRecord>();
    for (const c of clientsQuery.data ?? []) {
      const p1 = extractPhone10(c.phone ?? '');
      if (p1.length === 10) map.set(p1, c);
      const p2 = extractPhone10(c.phone2 ?? '');
      if (p2.length === 10 && !map.has(p2)) map.set(p2, c);
    }
    return map;
  }, [clientsQuery.data]);

  const enrichedChannelRows = useMemo<EnrichedChannelRow[]>(() => {
    const rawRows = smartQuery.data?.rows ?? [];
    return rawRows.map((row) => {
      let minComp: number | null = null;
      let minShop: string | null = null;
      for (const c of row.competitors ?? []) {
        if (c.price > 0 && (minComp == null || c.price < minComp)) {
          minComp = c.price;
          minShop = c.shop;
        }
      }
      const normKey = normalizeModelMatchKey(row.name);
      const crmMatch = normKey ? (crmCatalogIndex.get(normKey) ?? null) : null;
      const diffVsCompetitorRub =
        row.retail != null && minComp != null ? row.retail - minComp : null;
      const marginRub =
        row.retail != null && row.cost != null ? row.retail - row.cost : null;

      return {
        ...row,
        minCompetitorPrice: minComp,
        minCompetitorShop: minShop,
        diffVsCompetitorRub,
        crmMatch,
        marginRub,
      };
    });
  }, [smartQuery.data?.rows, crmCatalogIndex]);

  const filteredChannelRows = useMemo(() => {
    const q = debouncedSmartSearch.trim().toLowerCase();
    return enrichedChannelRows.filter((row) => {
      if (smartBrand !== 'all' && row.brand !== smartBrand) return false;
      if (smartQuickFilter === 'in_crm' && (!row.crmMatch || row.crmMatch.totalQty <= 0)) {
        return false;
      }
      if (smartQuickFilter === 'missing_crm' && row.crmMatch && row.crmMatch.totalQty > 0) {
        return false;
      }
      if (
        smartQuickFilter === 'higher_market' &&
        (row.diffVsCompetitorRub == null || row.diffVsCompetitorRub <= 0)
      ) {
        return false;
      }
      if (!q) return true;
      return `${row.name} ${row.sku} ${row.brand}`.toLowerCase().includes(q);
    });
  }, [enrichedChannelRows, debouncedSmartSearch, smartBrand, smartQuickFilter]);

  useEffect(() => {
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }, [debouncedSmartSearch, smartBrand, smartQuickFilter]);

  const botData = botStatusQuery.data;
  const countsObj = botData?.status?.counts ?? {};
  const totalPositions = useMemo(() => {
    const sum = Object.values(countsObj).reduce((acc, n) => acc + Number(n || 0), 0);
    return sum > 0 ? sum : enrichedChannelRows.length;
  }, [countsObj, enrichedChannelRows.length]);

  const matchedWithCrmCount = useMemo(
    () => enrichedChannelRows.filter((r) => r.crmMatch && r.crmMatch.totalQty > 0).length,
    [enrichedChannelRows],
  );
  const higherThanMarketCount = useMemo(
    () =>
      enrichedChannelRows.filter(
        (r) => r.diffVsCompetitorRub != null && r.diffVsCompetitorRub > 0,
      ).length,
    [enrichedChannelRows],
  );

  const sourceChannelClean = (botData?.source || '@ipro_apple77').replace(/^@+/, '');
  const targetChannelClean = (botData?.target || '@iCase52').replace(/^@+/, '');
  const isPausedNow = Boolean(botData?.settings?.paused);
  const phaseLabel =
    TG_BOT_PHASE_LABELS[botData?.status?.phase ?? ''] || botData?.status?.phase || 'Работает';
  const minProfitRub = botData?.settings?.pricing?.min_profit_rub ?? 1500;
  const totalRequestsDelivered =
    (requestsStatusQuery.data?.delivered ?? 0) + (requestsStatusQuery.data?.pending ?? 0);

  const handleSaveSmartCompetitive = async (override?: {
    competitive: boolean;
    undercut: number;
    nextRules?: Record<string, number>;
  }) => {
    const nextComp = override ? override.competitive : competitiveEnabled;
    const nextUndercut = override ? override.undercut : competitiveUndercut;
    const nextRules = override?.nextRules ?? smartRulesMap;
    try {
      await saveSmartMutation.mutateAsync({
        competitive: nextComp,
        undercut: Math.max(0, Math.round(nextUndercut)),
        rules: nextRules,
      });
      setCompetitiveEnabled(nextComp);
      setCompetitiveUndercut(nextUndercut);
      setSmartRulesMap(nextRules);
      setSmartDirty(false);
      notifications.show({
        color: 'teal',
        title: 'Правила ценообразования сохранены',
        message: nextComp
          ? `Включена конкурентная подстройка (−${nextUndercut} ₽ к рынку с защитой минимальной прибыли ${formatRub(minProfitRub)}).`
          : 'Конкурентная подстройка отключена — действует базовая сетка наценки.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения правил',
        message: err instanceof Error ? err.message : 'Не удалось сохранить настройки',
      });
    }
  };

  const handleSelectRowRule = async (sku: string, nextValue: number | null) => {
    const updated = { ...smartRulesMap };
    if (nextValue == null) {
      delete updated[sku];
    } else {
      updated[sku] = nextValue;
    }
    await handleSaveSmartCompetitive({
      competitive: competitiveEnabled,
      undercut: competitiveUndercut,
      nextRules: updated,
    });
  };

  const handleOpenPriceHistory = async (row: EnrichedChannelRow) => {
    setHistoryModalRow(row);
    setHistoryData(null);
    setHistoryLoading(true);
    try {
      const res = await callTgPriceBotApi<TgSmartHistoryResponse>(
        `smart/history?sku=${encodeURIComponent(row.sku)}`,
      );
      setHistoryData(res);
    } catch {
      setHistoryData({ history: [] });
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleSaveBasePricing = async () => {
    try {
      const tiers = TG_BOT_PRICE_LEVELS.map((upTo, idx) => ({
        up_to: upTo,
        markup_percent: Math.max(0, Number(tierPercentsDraft[idx] ?? 10)),
      }));
      await saveSettingsMutation.mutateAsync({
        paused: pausedDraft,
        interval_seconds: Math.max(300, Math.round(intervalMinutesDraft * 60)),
        pricing: {
          delivery_rub: Math.max(0, Math.round(deliveryRubDraft)),
          min_profit_rub: Math.max(0, Math.round(minProfitRubDraft)),
          fee_percent: Math.max(0, Number(feePercentDraft)),
          tiers,
        },
      });
      setSettingsDirty(false);
      notifications.show({
        color: 'teal',
        title: 'Сетка наценки сохранена',
        message: 'Новые ступени наценки применятся при ближайшем обновлении прайсов канала.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения',
        message: err instanceof Error ? err.message : 'Проверьте введённые значения',
      });
    }
  };

  // Колонки MantineReactTable для вкладки «Цены канала и склад CRM»
  const smartColumns = useMemo<MRT_ColumnDef<EnrichedChannelRow>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Модель в канале',
        size: 220,
        Cell: ({ row }) => {
          const item = row.original;
          const brandLabel = TG_BOT_BRAND_LABELS[item.brand] || item.brand;
          return (
            <Box>
              <Text size="sm" fw={700} lineClamp={2}>
                {item.name}
              </Text>
              <Group gap={6} mt={3}>
                <Badge size="xs" variant="light" color="gray">
                  {brandLabel}
                </Badge>
                {!item.fresh && (
                  <Badge size="xs" variant="light" color="orange">
                    Из кэша
                  </Badge>
                )}
              </Group>
            </Box>
          );
        },
      },
      {
        accessorKey: 'cost',
        header: `Закуп (@${sourceChannelClean})`,
        size: 135,
        Cell: ({ row }) => (
          <Stack gap={2}>
            <Text size="sm" fw={700} className="tabular-nums">
              {formatRub(row.original.cost)}
            </Text>
            <Text size="11px" c="dimmed" className="tabular-nums">
              Порог: {formatRub(row.original.floor)}
            </Text>
          </Stack>
        ),
      },
      {
        accessorKey: 'retail',
        header: `В канале @${targetChannelClean}`,
        size: 145,
        Cell: ({ row }) => {
          const item = row.original;
          const margin = item.marginRub;
          return (
            <Stack gap={2}>
              <Text size="sm" fw={800} c="blue.7" className="tabular-nums">
                {formatRub(item.retail)}
              </Text>
              {margin != null && (
                <Text
                  size="11px"
                  fw={600}
                  c={margin < minProfitRub ? 'orange.8' : 'teal.8'}
                  className="tabular-nums"
                >
                  Маржа: +{formatRub(margin)}
                </Text>
              )}
            </Stack>
          );
        },
      },
      {
        accessorKey: 'minCompetitorPrice',
        header: 'Конкуренты НН',
        size: 145,
        Cell: ({ row }) => {
          const item = row.original;
          if (item.minCompetitorPrice == null) {
            return (
              <Text size="xs" c="dimmed">
                Нет совпадений
              </Text>
            );
          }
          const diff = item.diffVsCompetitorRub;
          return (
            <Stack gap={3}>
              <Group gap={6} wrap="nowrap">
                <Text size="xs" c="dimmed" lineClamp={1}>
                  {item.minCompetitorShop}:
                </Text>
                <Text size="sm" fw={700} className="tabular-nums">
                  {formatRub(item.minCompetitorPrice)}
                </Text>
              </Group>
              {diff != null && (
                <Badge
                  size="xs"
                  radius="sm"
                  variant="light"
                  color={diff > 0 ? 'red' : diff < 0 ? 'teal' : 'gray'}
                  w="fit-content"
                  className="tabular-nums"
                >
                  {diff > 0
                    ? `+${formatRub(diff)} дороже`
                    : diff < 0
                      ? `−${formatRub(Math.abs(diff))} выгоднее`
                      : 'В рынке (0 ₽)'}
                </Badge>
              )}
            </Stack>
          );
        },
      },
      {
        id: 'crmStock',
        header: 'Склад CRM',
        size: 140,
        accessorFn: (r) => r.crmMatch?.totalQty ?? -1,
        Cell: ({ row }) => {
          const match = row.original.crmMatch;
          if (!match || match.totalQty <= 0) {
            return (
              <Text size="xs" c="dimmed">
                Под заказ (0 шт.)
              </Text>
            );
          }
          return (
            <Stack gap={2}>
              <Badge size="xs" variant="light" color="teal" w="fit-content" className="tabular-nums">
                В наличии: {match.totalQty} шт.
              </Badge>
              <Text size="xs" fw={600} className="tabular-nums">
                CRM: {formatRub(match.ourPrice)}
              </Text>
            </Stack>
          );
        },
      },
      {
        id: 'actions',
        header: 'Действия',
        size: 195,
        enableSorting: false,
        Cell: ({ row }) => {
          const item = row.original;
          return (
            <Group gap={6} wrap="wrap" onClick={(e) => e.stopPropagation()}>
              <ChannelPriceRulePopover
                row={item}
                ruleOverride={smartRulesMap[item.sku]}
                isSaving={saveSmartMutation.isPending}
                onSelectRule={handleSelectRowRule}
              />

              {onStartReceiveFromMarket && (!item.crmMatch || item.crmMatch.totalQty <= 0) && (
                <Tooltip label="Открыть приёмку на склад CRM с подставленным закупом и розницей канала">
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="light"
                    color="teal"
                    leftSection={<PackagePlus size={12} />}
                    onClick={() =>
                      onStartReceiveFromMarket({
                        modelQuery: item.name,
                        productId: null,
                        suggestedPurchasePrice: item.cost,
                        suggestedRetailPrice: item.retail,
                        suggestedSupplierName: `@${sourceChannelClean}`,
                      })
                    }
                  >
                    + В CRM
                  </Button>
                </Tooltip>
              )}

              <Tooltip label="История закупа и розничной цены">
                <ActionIcon
                  variant="default"
                  size="sm"
                  aria-label="История цены"
                  onClick={() => void handleOpenPriceHistory(item)}
                >
                  <History size={13} />
                </ActionIcon>
              </Tooltip>
            </Group>
          );
        },
      },
    ],
    [
      sourceChannelClean,
      targetChannelClean,
      minProfitRub,
      smartRulesMap,
      saveSmartMutation.isPending,
      onStartReceiveFromMarket,
    ],
  );

  const mobileHiddenSmartCols = useMemo(
    () => ({
      minCompetitorPrice: false,
      crmStock: false,
    }),
    [],
  );
  const smartMrtState = useResponsiveMrtState(mobileHiddenSmartCols, isMobile);

  const smartTable = useMantineReactTable({
    columns: smartColumns,
    data: filteredChannelRows,
    localization: MRT_RU_LOCALIZATION,
    getRowId: (r) => r.sku,
    autoResetPageIndex: false,
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    onDensityChange: smartMrtState.onDensityChange,
    onColumnVisibilityChange: smartMrtState.onColumnVisibilityChange,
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
      density: smartMrtState.density,
      columnVisibility: smartMrtState.columnVisibility,
      isLoading: smartQuery.isLoading,
      showProgressBars: smartQuery.isFetching,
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
        void handleOpenPriceHistory(row.original);
      },
      style: { cursor: 'pointer' },
    }),
    renderTopToolbarCustomActions: () => (
      <Group gap="xs" wrap="wrap" align="center">
        <Badge variant="light" color="blue" size="md" className="tabular-nums">
          Позиций: {filteredChannelRows.length}
        </Badge>
        <Badge variant="light" color="teal" size="md" className="tabular-nums">
          На складе CRM: {matchedWithCrmCount}
        </Badge>
      </Group>
    ),
  });

  // Объединённый список заявок Telegram-бота
  const allRequestRows = useMemo<TgBotRequestItem[]>(() => {
    const delivered = requestsListQuery.data?.rows ?? [];
    const pending = requestsListQuery.data?.pending_rows ?? [];
    const seen = new Set<string>();
    const merged: TgBotRequestItem[] = [];
    for (const r of [...pending, ...delivered]) {
      const key = r.ext_id || `${r.num ?? ''}-${r.created_at ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
    }
    return merged;
  }, [requestsListQuery.data]);

  const photoMapById = useMemo(() => {
    const map = new Map<string, { id: string; title: string; count: number }>();
    for (const p of requestsStatusQuery.data?.photos ?? []) {
      map.set(p.id, p);
    }
    return map;
  }, [requestsStatusQuery.data?.photos]);

  const requestColumns = useMemo<MRT_ColumnDef<TgBotRequestItem>[]>(
    () => [
      {
        accessorKey: 'num',
        header: '№ и дата',
        size: 140,
        Cell: ({ row }) => {
          const item = row.original;
          const isTradeIn = item.kind === 'trade_in';
          return (
            <Stack gap={3}>
              <Group gap={6} wrap="nowrap">
                <Text size="sm" fw={700} className="tabular-nums">
                  {item.num || item.ext_id.slice(0, 8)}
                </Text>
                <Badge size="xs" variant="light" color={isTradeIn ? 'indigo' : 'blue'}>
                  {isTradeIn ? 'Trade-in' : 'Заказ'}
                </Badge>
              </Group>
              <Text size="11px" c="dimmed" className="tabular-nums">
                {formatMskDateTime(item.created_at)}
              </Text>
            </Stack>
          );
        },
      },
      {
        accessorKey: 'title',
        header: 'Устройство / заявка',
        size: 250,
        Cell: ({ row }) => (
          <Text size="sm" fw={600} lineClamp={2}>
            {row.original.title || 'Заявка из Telegram'}
          </Text>
        ),
      },
      {
        id: 'customer',
        header: 'Клиент и база CRM',
        size: 210,
        accessorFn: (r) => r.name || r.phone || '',
        Cell: ({ row }) => {
          const item = row.original;
          const phone10 = extractPhone10(item.phone || '');
          const crmClient = phone10.length === 10 ? crmClientsByPhone.get(phone10) : undefined;
          return (
            <Stack gap={2}>
              <Group gap={6} wrap="wrap">
                <Text size="sm" fw={600}>
                  {crmClient?.name || item.name || 'Клиент Telegram'}
                </Text>
                {crmClient && (
                  <Badge size="xs" variant="light" color="teal">
                    В базе CRM{crmClient.discount > 0 ? ` −${crmClient.discount}%` : ''}
                  </Badge>
                )}
              </Group>
              <Text size="xs" c="dimmed" className="tabular-nums">
                {item.phone || 'Телефон не указан'}
              </Text>
            </Stack>
          );
        },
      },
      {
        id: 'amount',
        header: 'Сумма / оценка',
        size: 140,
        accessorFn: (r) => r.final_estimate ?? r.estimate ?? 0,
        Cell: ({ row }) => {
          const val = row.original.final_estimate ?? row.original.estimate;
          const stInfo = REQUEST_STATUS_LABELS[row.original.status || 'new'] ?? {
            label: row.original.status || 'Новая',
            color: 'gray',
          };
          return (
            <Stack gap={3}>
              <Text size="sm" fw={800} className="tabular-nums">
                {val != null ? formatRub(val) : 'По запросу'}
              </Text>
              <Badge size="xs" variant="light" color={stInfo.color} w="fit-content">
                {stInfo.label}
              </Badge>
            </Stack>
          );
        },
      },
      {
        id: 'reqActions',
        header: 'Действия в CRM',
        size: 260,
        enableSorting: false,
        Cell: ({ row }) => {
          const item = row.original;
          const phone10 = extractPhone10(item.phone || '');
          const crmClient = phone10.length === 10 ? crmClientsByPhone.get(phone10) : undefined;
          const photoEntry = photoMapById.get(item.ext_id);
          const storeName = currentStore?.name || 'iCase';
          const priceVal = item.final_estimate ?? item.estimate ?? 0;

          return (
            <Group gap={6} wrap="wrap" onClick={(e) => e.stopPropagation()}>
              {item.phone && (
                <MessengerActionMenu
                  phone={item.phone}
                  context="preorder"
                  variables={{
                    clientName: crmClient?.name || item.name || 'Клиент',
                    model: item.title || 'устройство',
                    orderNumber: item.num || item.ext_id,
                    sum: priceVal,
                    remainingSum: priceVal,
                    storeName,
                  }}
                />
              )}

              {onStartPosForClient && (
                <Tooltip label="Перейти в POS-кассу с подставленным клиентом">
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="filled"
                    color="blue"
                    leftSection={<ShoppingCart size={12} />}
                    onClick={() =>
                      onStartPosForClient({
                        id: crmClient?.id ?? '',
                        name: crmClient?.name || item.name || 'Клиент Telegram',
                        phone: item.phone || '',
                        discount: crmClient?.discount ?? 0,
                      })
                    }
                  >
                    В POS
                  </Button>
                </Tooltip>
              )}

              {onOpenPreorders && (
                <Tooltip label="Открыть раздел Предзаказы">
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="default"
                    leftSection={<CalendarCheck size={12} />}
                    onClick={onOpenPreorders}
                  >
                    Предзаказы
                  </Button>
                </Tooltip>
              )}

              {photoEntry && photoEntry.count > 0 && (
                <Button
                  type="button"
                  size="compact-xs"
                  variant="light"
                  color="teal"
                  leftSection={<Camera size={12} />}
                  onClick={() => setPhotoDrawerReq(photoEntry)}
                >
                  Фото ({photoEntry.count})
                </Button>
              )}

              <CopyButton
                value={`${item.num || item.ext_id} · ${item.title || ''} · ${item.name || ''} ${item.phone || ''}`.trim()}
              >
                {({ copied, copy }) => (
                  <ActionIcon
                    variant="default"
                    size="sm"
                    aria-label="Скопировать заявку"
                    onClick={copy}
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                  </ActionIcon>
                )}
              </CopyButton>
            </Group>
          );
        },
      },
    ],
    [crmClientsByPhone, photoMapById, currentStore?.name, onStartPosForClient, onOpenPreorders],
  );

  const reqMrtState = useResponsiveMrtState({}, isMobile);
  const requestsTable = useMantineReactTable({
    columns: requestColumns,
    data: allRequestRows,
    localization: MRT_REQ_LOCALIZATION,
    getRowId: (r) => r.ext_id,
    onSortingChange: setReqSorting,
    onPaginationChange: setReqPagination,
    onDensityChange: reqMrtState.onDensityChange,
    onColumnVisibilityChange: reqMrtState.onColumnVisibilityChange,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableDensityToggle: true,
    enableFullScreenToggle: false,
    initialState: { density: isMobile ? 'xs' : 'md' },
    state: {
      sorting: reqSorting,
      pagination: reqPagination,
      density: reqMrtState.density,
      columnVisibility: reqMrtState.columnVisibility,
      isLoading: requestsListQuery.isLoading,
      showProgressBars: requestsListQuery.isFetching,
    },
    mantinePaperProps: {
      shadow: 'none',
      radius: 'md',
      withBorder: true,
      style: { ...paperStyle, maxWidth: '100%' },
    },
    mantineTableContainerProps: {
      style: RESPONSIVE_MRT_CONTAINER_PROPS.style,
    },
    mantineTableProps: {
      highlightOnHover: true,
      striped: false,
      withColumnBorders: false,
    },
  });

  if (!isAllowed) {
    return (
      <Alert color="orange" title="Доступ ограничен" icon={<AlertCircle size={18} />}>
        Раздел управления Telegram-ботом доступен только владельцу CRM.
      </Alert>
    );
  }

  const brandFilterOptions = [
    { value: 'all', label: 'Все' },
    { value: 'apple', label: 'Apple' },
    { value: 'samsung', label: 'Samsung' },
    { value: 'dyson', label: 'Dyson' },
    { value: 'xiaomi', label: 'Xiaomi' },
    { value: 'pixel', label: 'Pixel' },
    { value: 'sony', label: 'Sony' },
  ];

  const hasApiError = botStatusQuery.isError;

  return (
    <Stack gap="md" className="crm-page-shell" data-testid="telegram-bot-page">
      {/* 1. Шапка раздела — единый эталон с PriceMonitorPage и SettingsPage */}
      <Paper p={{ base: 'sm', md: 'md' }} style={paperStyle}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box style={{ minWidth: 0 }}>
            <Group gap="xs" align="center" wrap="wrap">
              <Send size={22} color="#2563EB" />
              <Title order={3}>Telegram-бот канала и заявок</Title>
              <Badge
                variant="light"
                color={
                  hasApiError && !botData
                    ? 'orange'
                    : botStatusQuery.isLoading && !botData
                      ? 'gray'
                      : isPausedNow
                        ? 'orange'
                        : 'teal'
                }
              >
                {hasApiError && !botData
                  ? 'Ожидание связи'
                  : botStatusQuery.isLoading && !botData
                    ? 'Загрузка…'
                    : isPausedNow
                      ? 'На паузе'
                      : phaseLabel}
              </Badge>
              <Badge variant="light" color="blue" className="tabular-nums">
                @{sourceChannelClean} → @{targetChannelClean}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed" mt={4}>
              Автоматический парсинг оптового прайса @{sourceChannelClean}, расчёт розницы с контролем конкурентов и наличия на складе CRM, публикация в @{targetChannelClean} и приём заявок.
            </Text>
          </Box>

          <Group gap="xs" wrap="wrap">
            <Button
              component="a"
              href={`https://t.me/${targetChannelClean}`}
              target="_blank"
              rel="noopener noreferrer"
              variant="default"
              size="sm"
              rightSection={<ExternalLink size={14} />}
            >
              @{targetChannelClean}
            </Button>

            <Button
              type="button"
              color="blue"
              size="sm"
              leftSection={<RefreshCw size={15} />}
              loading={refreshBotMutation.isPending}
              disabled={isPausedNow}
              onClick={async () => {
                try {
                  await refreshBotMutation.mutateAsync();
                  notifications.show({
                    color: 'teal',
                    title: 'Обновление прайса запущено',
                    message: 'Бот сверяет свежие позиции поставщика и обновляет посты в канале.',
                  });
                } catch (err) {
                  notifications.show({
                    color: 'red',
                    title: 'Не удалось запустить обновление',
                    message: err instanceof Error ? err.message : 'Проверьте соединение с сервисом бота',
                  });
                }
              }}
            >
              Обновить прайсы
            </Button>
          </Group>
        </Group>

        {hasApiError && (
          <Alert
            mt="sm"
            py="xs"
            color="orange"
            variant="light"
            icon={<AlertCircle size={16} />}
          >
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="xs">
                {botStatusQuery.error instanceof Error
                  ? botStatusQuery.error.message
                  : 'Ожидание ответа прокси /telegram-price-bot/api/*.'}
              </Text>
              <Button
                size="compact-xs"
                variant="light"
                color="orange"
                onClick={() => {
                  void botStatusQuery.refetch();
                  void requestsStatusQuery.refetch();
                  void smartQuery.refetch();
                }}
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
            Позиций в канале
          </Text>
          {botStatusQuery.isLoading ? (
            <Skeleton height={24} width={80} mt={4} />
          ) : (
            <Text size="lg" fw={800} mt={2} className="tabular-nums">
              {totalPositions}
            </Text>
          )}
          <Text size="11px" c="dimmed" className="tabular-nums">
            Постоянных постов: {botData?.status?.pages ?? 0} · в CRM: {matchedWithCrmCount}
          </Text>
        </Paper>

        <Paper p="sm" style={paperStyle}>
          <Text size="xs" c="dimmed">
            Умное ценообразование
          </Text>
          {botStatusQuery.isLoading && smartQuery.isLoading ? (
            <Skeleton height={24} width={110} mt={4} />
          ) : (
            <Text
              size="lg"
              fw={800}
              mt={2}
              c={competitiveEnabled ? 'teal.7' : 'dark.9'}
              className="tabular-nums"
            >
              {competitiveEnabled ? `−${competitiveUndercut} ₽ к рынку` : 'Базовая сетка'}
            </Text>
          )}
          <Text size="11px" c="dimmed" className="tabular-nums">
            Защита мин. маржи: {formatRub(minProfitRub)}{higherThanMarketCount > 0 ? ` · выше рынка: ${higherThanMarketCount}` : ''}
          </Text>
        </Paper>

        <Paper p="sm" style={paperStyle}>
          <Text size="xs" c="dimmed">
            Заявки из Telegram в CRM
          </Text>
          {requestsStatusQuery.isLoading ? (
            <Skeleton height={24} width={64} mt={4} />
          ) : (
            <Text size="lg" fw={800} mt={2} c="teal.8" className="tabular-nums">
              {requestsStatusQuery.data?.delivered ?? 0}
            </Text>
          )}
          <Text size="11px" c="dimmed" className="tabular-nums">
            В очереди синка: {requestsStatusQuery.data?.pending ?? 0}
          </Text>
        </Paper>

        <Paper p="sm" style={paperStyle}>
          <Text size="xs" c="dimmed">
            Последнее обновление
          </Text>
          {botStatusQuery.isLoading ? (
            <Skeleton height={24} width={120} mt={4} />
          ) : (
            <Text size="lg" fw={800} mt={2} className="tabular-nums">
              {formatMskDateTime(botData?.status?.last_success)}
            </Text>
          )}
          <Text size="11px" c="dimmed" className="tabular-nums">
            Цикл каждые {Math.round((botData?.settings?.interval_seconds ?? 900) / 60)} мин
          </Text>
        </Paper>
      </SimpleGrid>

      {/* 3. Нативные вкладки Mantine Tabs (1-в-1 как в SettingsPage) */}
      <Tabs
        value={activeTab}
        onChange={(v) => setActiveTab((v as TelegramBotTabKey) || 'smart')}
        variant="outline"
        radius="md"
        keepMounted={false}
      >
        <Box className="crm-scroll-strip" mb="md">
          <Tabs.List style={{ flexWrap: 'nowrap' }} data-testid="telegram-bot-tabs">
            <Tabs.Tab value="smart" leftSection={<TrendingUp size={15} />}>
              Цены и наценка ({totalPositions})
            </Tabs.Tab>
            <Tabs.Tab value="requests" leftSection={<Inbox size={15} />}>
              Заявки в CRM ({totalRequestsDelivered})
            </Tabs.Tab>
            <Tabs.Tab value="settings" leftSection={<Settings2 size={15} />}>
              Сетка наценки и цикл
            </Tabs.Tab>
            <Tabs.Tab value="insights" leftSection={<BarChart3 size={15} />}>
              Аналитика и промокоды
            </Tabs.Tab>
          </Tabs.List>
        </Box>

        {/* ВКЛАДКА 1: ЦЕНЫ И НАЦЕНКА + СКЛАД CRM */}
        <Tabs.Panel value="smart">
          <Stack gap="md">
            {smartQuery.data && !smartQuery.data.settings.competitive && (
              <Alert
                color="teal"
                variant="light"
                title="Конкурентная подстройка цен сейчас выключена"
                icon={<Sparkles size={18} />}
              >
                <Group justify="space-between" align="center" wrap="wrap" gap="sm">
                  <Text size="xs">
                    Включите автоматический отступ <b>−500 ₽</b> от минимальной цены проверенного конкурента при полном совпадении модификации (защита минимальной прибыли <b>{formatRub(minProfitRub)}</b> действует всегда).
                  </Text>
                  <Button
                    size="xs"
                    color="teal"
                    loading={saveSmartMutation.isPending}
                    onClick={() =>
                      void handleSaveSmartCompetitive({ competitive: true, undercut: 500 })
                    }
                  >
                    Включить (−500 ₽ к рынку)
                  </Button>
                </Group>
              </Alert>
            )}

            <Paper p={{ base: 'sm', md: 'md' }} style={paperStyle}>
              <Stack gap="sm">
                <Group justify="space-between" align="center" wrap="wrap" gap="sm">
                  <Switch
                    checked={competitiveEnabled}
                    onChange={(e) => {
                      setCompetitiveEnabled(e.currentTarget.checked);
                      setSmartDirty(true);
                    }}
                    color="blue"
                    label="Автоподстройка под минимального конкурента (с защитой мин. прибыли)"
                  />

                  <Group gap="xs" align="center" wrap="wrap">
                    <SafeNumberInput
                      aria-label="Ниже конкурента, ₽"
                      size="xs"
                      min={0}
                      max={5000}
                      step={100}
                      suffix=" ₽"
                      thousandSeparator=" "
                      value={competitiveUndercut}
                      onChange={(val) => {
                        setCompetitiveUndercut(typeof val === 'number' ? val : 0);
                        setSmartDirty(true);
                      }}
                      style={{ width: 130 }}
                    />
                    <Button
                      size="xs"
                      color="blue"
                      leftSection={<Save size={14} />}
                      loading={saveSmartMutation.isPending}
                      onClick={() => void handleSaveSmartCompetitive()}
                    >
                      Сохранить правило
                    </Button>
                  </Group>
                </Group>

                <Divider />

                <Group gap="sm" wrap="wrap" align="center">
                  <TextInput
                    style={{ flex: '1 1 240px', minWidth: 0 }}
                    size="sm"
                    placeholder="Поиск модели в прайсе канала (iPhone 16 Pro 256, Dyson HS08, S25 Ultra)…"
                    leftSection={<Search size={16} color="#2563EB" />}
                    rightSection={
                      smartSearch ? (
                        <ActionIcon
                          size="sm"
                          variant="subtle"
                          color="gray"
                          aria-label="Очистить поиск"
                          onClick={() => setSmartSearch('')}
                        >
                          <X size={14} />
                        </ActionIcon>
                      ) : undefined
                    }
                    value={smartSearch}
                    onChange={(e) => setSmartSearch(e.currentTarget.value)}
                  />

                  <Box className="crm-scroll-strip" style={{ maxWidth: '100%' }}>
                    <SegmentedControl
                      size="xs"
                      radius="md"
                      color="blue"
                      value={smartBrand}
                      onChange={setSmartBrand}
                      data={brandFilterOptions}
                    />
                  </Box>
                </Group>

                <Chip.Group
                  multiple={false}
                  value={smartQuickFilter}
                  onChange={(v) =>
                    setSmartQuickFilter(
                      (v as 'all' | 'in_crm' | 'missing_crm' | 'higher_market') || 'all',
                    )
                  }
                >
                  <Group gap={6} wrap="wrap">
                    <Chip value="all" size="xs" variant="light">
                      Все ({enrichedChannelRows.length})
                    </Chip>
                    <Chip value="in_crm" size="xs" variant="light" color="teal">
                      Есть на складе CRM ({matchedWithCrmCount})
                    </Chip>
                    <Chip value="missing_crm" size="xs" variant="light" color="blue">
                      Нет на складе CRM ({Math.max(0, enrichedChannelRows.length - matchedWithCrmCount)})
                    </Chip>
                    <Chip value="higher_market" size="xs" variant="light" color="red">
                      Дороже конкурентов ({higherThanMarketCount})
                    </Chip>
                  </Group>
                </Chip.Group>
              </Stack>
            </Paper>

            <MantineReactTable table={smartTable} />
          </Stack>
        </Tabs.Panel>

        {/* ВКЛАДКА 2: ЗАЯВКИ В CRM */}
        <Tabs.Panel value="requests">
          <Stack gap="md">
            <Paper p={{ base: 'sm', md: 'md' }} style={paperStyle}>
              <Group justify="space-between" align="center" wrap="wrap" gap="sm">
                <Group gap="sm" wrap="wrap" style={{ flex: '1 1 320px' }}>
                  <TextInput
                    style={{ flex: '1 1 220px', minWidth: 0 }}
                    size="sm"
                    placeholder="Поиск по № ЗС, модели, имени или телефону…"
                    leftSection={<Search size={16} color="#2563EB" />}
                    rightSection={
                      reqSearch ? (
                        <ActionIcon
                          size="sm"
                          variant="subtle"
                          color="gray"
                          aria-label="Очистить поиск"
                          onClick={() => setReqSearch('')}
                        >
                          <X size={14} />
                        </ActionIcon>
                      ) : undefined
                    }
                    value={reqSearch}
                    onChange={(e) => setReqSearch(e.currentTarget.value)}
                  />

                  <SegmentedControl
                    size="xs"
                    radius="md"
                    color="blue"
                    value={reqKind}
                    onChange={setReqKind}
                    data={[
                      { value: 'all', label: 'Все' },
                      { value: 'preorder', label: 'Заказы' },
                      { value: 'trade_in', label: 'Trade-in' },
                    ]}
                  />

                  <SafeSelect
                    aria-label="Статус заявки"
                    size="xs"
                    style={{ width: 150 }}
                    value={reqStatus}
                    onChange={(v) => setReqStatus(v || 'all')}
                    data={[
                      { value: 'all', label: 'Все статусы' },
                      { value: 'new', label: 'Новые' },
                      { value: 'in_progress', label: 'В работе' },
                      { value: 'converted', label: 'Оформлены' },
                      { value: 'done', label: 'Закрыты' },
                    ]}
                  />
                </Group>

                <Button
                  size="sm"
                  color="blue"
                  variant="light"
                  leftSection={<RefreshCw size={15} />}
                  loading={syncRequestsMutation.isPending}
                  onClick={async () => {
                    try {
                      await syncRequestsMutation.mutateAsync();
                      notifications.show({
                        color: 'teal',
                        title: 'Синхронизация выполнена',
                        message: 'Новые заявки из Telegram переданы в CRM.',
                      });
                    } catch (err) {
                      notifications.show({
                        color: 'red',
                        title: 'Ошибка синхронизации',
                        message: err instanceof Error ? err.message : 'Повторите попытку',
                      });
                    }
                  }}
                >
                  Синхронизировать с CRM
                </Button>
              </Group>
            </Paper>

            <MantineReactTable table={requestsTable} />
          </Stack>
        </Tabs.Panel>

        {/* ВКЛАДКА 3: СЕТКА НАЦЕНКИ И ЦИКЛ */}
        <Tabs.Panel value="settings">
          <Stack gap="md">
            <Paper p="md" style={paperStyle}>
              <Stack gap="md">
                <Group justify="space-between" align="center" wrap="wrap">
                  <Box>
                    <Text fw={700} size="md">
                      Базовая сетка наценки и интервал обновления @{targetChannelClean}
                    </Text>
                    <Text size="xs" c="dimmed">
                      К оптовой цене @{sourceChannelClean} прибавляется доставка, затем ступень наценки (не ниже порога минимальной прибыли) с округлением вверх до 100 ₽.
                    </Text>
                  </Box>
                  <Switch
                    checked={pausedDraft}
                    onChange={(e) => {
                      setPausedDraft(e.currentTarget.checked);
                      setSettingsDirty(true);
                    }}
                    color="orange"
                    label="Поставить автообновление канала на паузу"
                  />
                </Group>

                <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
                  <SafeNumberInput
                    label="Доставка к закупу, ₽"
                    min={0}
                    step={100}
                    thousandSeparator=" "
                    value={deliveryRubDraft}
                    onChange={(v) => {
                      setDeliveryRubDraft(typeof v === 'number' ? v : 0);
                      setSettingsDirty(true);
                    }}
                  />
                  <SafeNumberInput
                    label="Минимальная прибыль, ₽"
                    min={0}
                    step={100}
                    thousandSeparator=" "
                    value={minProfitRubDraft}
                    onChange={(v) => {
                      setMinProfitRubDraft(typeof v === 'number' ? v : 0);
                      setSettingsDirty(true);
                    }}
                  />
                  <SafeNumberInput
                    label="Доп. комиссия, %"
                    min={0}
                    max={50}
                    step={0.5}
                    decimalScale={1}
                    value={feePercentDraft}
                    onChange={(v) => {
                      setFeePercentDraft(typeof v === 'number' ? v : 0);
                      setSettingsDirty(true);
                    }}
                  />
                  <SafeNumberInput
                    label="Интервал проверки, мин"
                    min={5}
                    max={180}
                    step={5}
                    value={intervalMinutesDraft}
                    onChange={(v) => {
                      setIntervalMinutesDraft(typeof v === 'number' ? v : 15);
                      setSettingsDirty(true);
                    }}
                  />
                </SimpleGrid>

                <Divider label="Ступени наценки по закупочной цене" labelPosition="left" />

                <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="sm">
                  {TG_BOT_PRICE_LEVELS.map((lvl, idx) => (
                    <SafeNumberInput
                      key={lvl === null ? 'max' : String(lvl)}
                      label={
                        lvl === null
                          ? 'Свыше 100 000 ₽, %'
                          : `До ${lvl.toLocaleString('ru-RU')} ₽, %`
                      }
                      min={0}
                      max={100}
                      step={1}
                      value={tierPercentsDraft[idx] ?? 10}
                      onChange={(v) => {
                        const next = [...tierPercentsDraft];
                        next[idx] = typeof v === 'number' ? v : 0;
                        setTierPercentsDraft(next);
                        setSettingsDirty(true);
                      }}
                    />
                  ))}
                </SimpleGrid>

                <Group justify="flex-end">
                  <Button
                    color="blue"
                    leftSection={<Save size={15} />}
                    loading={saveSettingsMutation.isPending}
                    onClick={() => void handleSaveBasePricing()}
                  >
                    Сохранить настройки прайса
                  </Button>
                </Group>
              </Stack>
            </Paper>

            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
              <Paper p="md" style={paperStyle}>
                <Text fw={700} size="sm" mb="xs">
                  Распределение позиций в канале по брендам
                </Text>
                <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
                  {Object.entries(TG_BOT_BRAND_LABELS).map(([key, label]) => (
                    <Group
                      key={key}
                      justify="space-between"
                      p="xs"
                      style={{
                        borderRadius: 8,
                        backgroundColor: '#F8FAFC',
                        border: '1px solid #E2E8F0',
                      }}
                    >
                      <Text size="xs" fw={600}>
                        {label}
                      </Text>
                      <Badge variant="light" color="blue" className="tabular-nums">
                        {countsObj[key] ?? 0}
                      </Badge>
                    </Group>
                  ))}
                </SimpleGrid>
              </Paper>

              <Paper p="md" style={paperStyle}>
                <Text fw={700} size="sm" mb="xs">
                  Журнал последних циклов бота
                </Text>
                {(botData?.events?.length ?? 0) === 0 ? (
                  <Text size="xs" c="dimmed">
                    События появятся после очередного цикла публикации.
                  </Text>
                ) : (
                  <Stack gap={6}>
                    {(botData?.events ?? []).slice(0, 6).map((ev, idx) => (
                      <Group
                        key={`${ev.at}-${idx}`}
                        justify="space-between"
                        py={4}
                        style={{ borderBottom: '1px solid #F1F5F9' }}
                      >
                        <Text size="xs">
                          {EVENT_NAMES[ev.event] || ev.event}
                          {ev.pages ? ` (${ev.pages} постов)` : ''}
                        </Text>
                        <Text size="11px" c="dimmed" className="tabular-nums">
                          {formatMskDateTime(ev.at)}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                )}
              </Paper>
            </SimpleGrid>
          </Stack>
        </Tabs.Panel>

        {/* ВКЛАДКА 4: АНАЛИТИКА И ПРОМОКОДЫ */}
        <Tabs.Panel value="insights">
          <Stack gap="md">
            <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
              <Paper p="sm" style={paperStyle}>
                <Text size="xs" c="dimmed">
                  Открытий калькулятора (30 дн.)
                </Text>
                <Text size="lg" fw={800} mt={2} className="tabular-nums">
                  {insightsQuery.data?.totals?.tradein_open ?? 0}
                </Text>
              </Paper>
              <Paper p="sm" style={paperStyle}>
                <Text size="xs" c="dimmed">
                  Расчётов стоимости
                </Text>
                <Text size="lg" fw={800} mt={2} className="tabular-nums">
                  {insightsQuery.data?.totals?.tradein_result ?? 0}
                </Text>
              </Paper>
              <Paper p="sm" style={paperStyle}>
                <Text size="xs" c="dimmed">
                  Заявок Trade-in / Заказов
                </Text>
                <Text size="lg" fw={800} mt={2} c="teal.8" className="tabular-nums">
                  {(insightsQuery.data?.totals?.tradein_request ?? 0) +
                    (insightsQuery.data?.totals?.order_request ?? 0)}
                </Text>
              </Paper>
              <Paper p="sm" style={paperStyle}>
                <Text size="xs" c="dimmed">
                  Реферальных переходов
                </Text>
                <Text size="lg" fw={800} mt={2} className="tabular-nums">
                  {marketingQuery.data?.stats?.referred ?? 0}
                </Text>
              </Paper>
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
              <Paper p="md" style={paperStyle}>
                <Stack gap="sm">
                  <Text fw={700} size="sm">
                    Ликвидность и спред модели (Telegram + продажи CRM)
                  </Text>
                  <SafeSelect
                    label="Модель iPhone"
                    searchable
                    value={selectedInsightKey}
                    onChange={setSelectedInsightKey}
                    data={(tradeInModelsForInsights.data?.rows ?? []).map((r) => ({
                      value: r.key,
                      label: `${r.model} ${formatBotMemoryLabel(r.memory)}`,
                    }))}
                  />
                  {insightHistoryQuery.isLoading ? (
                    <Skeleton height={72} />
                  ) : insightHistoryQuery.data ? (
                    <SimpleGrid cols={2} spacing="xs">
                      <Paper p="xs" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                        <Text size="11px" c="dimmed">
                          Сигнал ликвидности
                        </Text>
                        <Text size="xs" fw={700} mt={2}>
                          {insightHistoryQuery.data.liquidity_signal || 'Стабильный спрос'}
                        </Text>
                      </Paper>
                      <Paper p="xs" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                        <Text size="11px" c="dimmed">
                          Потенциальный спред
                        </Text>
                        <Text size="xs" fw={800} c="teal.8" mt={2} className="tabular-nums">
                          {formatRub(insightHistoryQuery.data.potential_spread)}
                        </Text>
                      </Paper>
                      <Paper p="xs" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                        <Text size="11px" c="dimmed">
                          Продано в CRM (180 дн.)
                        </Text>
                        <Text size="xs" fw={700} mt={2} className="tabular-nums">
                          {insightHistoryQuery.data.sold_180d ?? 0} шт. · На складе:{' '}
                          {insightHistoryQuery.data.in_stock ?? 0} шт.
                        </Text>
                      </Paper>
                      <Paper p="xs" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                        <Text size="11px" c="dimmed">
                          Расчётов / заявок (30 дн.)
                        </Text>
                        <Text size="xs" fw={700} mt={2} className="tabular-nums">
                          {insightHistoryQuery.data.calculations_30d} /{' '}
                          {insightHistoryQuery.data.requests_30d}
                        </Text>
                      </Paper>
                    </SimpleGrid>
                  ) : null}
                </Stack>
              </Paper>

              <Paper p="md" style={paperStyle}>
                <Stack gap="sm">
                  <Group justify="space-between" align="center">
                    <Group gap="xs">
                      <Tag size={16} color="#2563EB" />
                      <Text fw={700} size="sm">
                        Промокоды и подборки выгодных цен в боте
                      </Text>
                    </Group>
                    <Switch
                      size="xs"
                      checked={dealsEnabledDraft}
                      onChange={async (e) => {
                        const next = e.currentTarget.checked;
                        setDealsEnabledDraft(next);
                        try {
                          await saveMarketingMutation.mutateAsync({ deals_enabled: next, codes: marketingQuery.data?.settings?.codes ?? {} });
                        } catch {
                          setDealsEnabledDraft(!next);
                        }
                      }}
                      label="Подборки снижения цен"
                    />
                  </Group>

                  <Group gap="xs" align="flex-end" wrap="wrap">
                    <TextInput
                      label="Код"
                      size="xs"
                      placeholder="ICASE1000"
                      value={promoCodeInput}
                      onChange={(e) => setPromoCodeInput(e.currentTarget.value.toUpperCase())}
                      style={{ flex: '1 1 110px' }}
                    />
                    <SafeNumberInput
                      label="Скидка, ₽"
                      size="xs"
                      min={100}
                      step={100}
                      value={promoDiscountInput}
                      onChange={(v) => setPromoDiscountInput(typeof v === 'number' ? v : 500)}
                      style={{ width: 110 }}
                    />
                    <SafeNumberInput
                      label="Лимит"
                      size="xs"
                      min={1}
                      step={1}
                      value={promoLimitInput}
                      onChange={(v) => setPromoLimitInput(typeof v === 'number' ? v : 10)}
                      style={{ width: 85 }}
                    />
                    <Button
                      size="xs"
                      color="blue"
                      loading={saveMarketingMutation.isPending}
                      disabled={!promoCodeInput.trim()}
                      onClick={async () => {
                        const code = promoCodeInput.trim().toUpperCase();
                        if (!code) return;
                        try {
                          await saveMarketingMutation.mutateAsync({
                            deals_enabled: dealsEnabledDraft,
                            codes: {
                              ...(marketingQuery.data?.settings?.codes ?? {}),
                              [code]: {
                                discount_rub: promoDiscountInput,
                                limit: promoLimitInput,
                                enabled: true,
                              },
                            },
                          });
                          setPromoCodeInput('');
                          notifications.show({
                            color: 'teal',
                            title: `Промокод ${code} сохранён`,
                            message: `Скидка ${formatRub(promoDiscountInput)}, лимит ${promoLimitInput}.`,
                          });
                        } catch (err) {
                          notifications.show({
                            color: 'red',
                            title: 'Ошибка сохранения промокода',
                            message: err instanceof Error ? err.message : 'Повторите попытку',
                          });
                        }
                      }}
                    >
                      Добавить
                    </Button>
                  </Group>

                  {Object.entries(marketingQuery.data?.settings?.codes ?? {}).length === 0 ? (
                    <Text size="xs" c="dimmed">
                      Активных промокодов пока нет.
                    </Text>
                  ) : (
                    <Stack gap={6}>
                      {Object.entries(marketingQuery.data?.settings?.codes ?? {}).map(
                        ([code, cfg]) => (
                          <Group
                            key={code}
                            justify="space-between"
                            p="xs"
                            style={{
                              borderRadius: 8,
                              backgroundColor: '#F8FAFC',
                              border: '1px solid #E2E8F0',
                            }}
                          >
                            <Group gap="xs">
                              <Badge color={cfg.enabled ? 'blue' : 'gray'} variant="light">
                                {code}
                              </Badge>
                              <Text size="xs" fw={600} className="tabular-nums">
                                −{formatRub(cfg.discount_rub)} · лимит {cfg.limit}
                              </Text>
                            </Group>
                          </Group>
                        ),
                      )}
                    </Stack>
                  )}
                </Stack>
              </Paper>
            </SimpleGrid>
          </Stack>
        </Tabs.Panel>
      </Tabs>

      {/* Правая шторка SafeDrawer: история цен модели и конкуренты */}
      <SafeDrawer
        opened={Boolean(historyModalRow)}
        onClose={() => setHistoryModalRow(null)}
        position="right"
        size="md"
        title={
          <Text fw={700} size="sm" lineClamp={1}>
            {historyModalRow?.name || 'История цены позиции'}
          </Text>
        }
      >
        {historyModalRow && (
          <Stack gap="md">
            <SimpleGrid cols={2} spacing="xs">
              <Paper p="xs" style={paperStyle}>
                <Text size="11px" c="dimmed">
                  Закуп @{sourceChannelClean}
                </Text>
                <Text size="sm" fw={800} className="tabular-nums">
                  {formatRub(historyModalRow.cost)}
                </Text>
              </Paper>
              <Paper p="xs" style={paperStyle}>
                <Text size="11px" c="dimmed">
                  Цена в @{targetChannelClean}
                </Text>
                <Text size="sm" fw={800} c="blue.7" className="tabular-nums">
                  {formatRub(historyModalRow.retail)}
                </Text>
              </Paper>
            </SimpleGrid>

            {(historyModalRow.competitors?.length ?? 0) > 0 && (
              <Box>
                <Text size="xs" fw={700} mb={6}>
                  Предложения конкурентов
                </Text>
                <Stack gap={4}>
                  {historyModalRow.competitors.map((c, idx) => (
                    <Group
                      key={`${c.shop}-${idx}`}
                      justify="space-between"
                      p="xs"
                      style={{
                        borderRadius: 8,
                        backgroundColor: '#F8FAFC',
                        border: '1px solid #E2E8F0',
                      }}
                    >
                      <Text size="xs" fw={600}>
                        {c.shop}
                      </Text>
                      <Text size="xs" fw={700} className="tabular-nums">
                        {formatRub(c.price)}
                      </Text>
                    </Group>
                  ))}
                </Stack>
              </Box>
            )}

            <Box>
              <Text size="xs" fw={700} mb={6}>
                Динамика закупа и розницы
              </Text>
              {historyLoading ? (
                <Group justify="center" py="md">
                  <Loader size="sm" />
                </Group>
              ) : (historyData?.history?.length ?? 0) === 0 ? (
                <Text size="xs" c="dimmed">
                  Записей об изменении цены по этой модификации пока не накоплено.
                </Text>
              ) : (
                <Table withTableBorder striped>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Дата</Table.Th>
                      <Table.Th>Закуп</Table.Th>
                      <Table.Th>В канале</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {(historyData?.history ?? []).slice(0, 20).map((pt, i) => (
                      <Table.Tr key={`${pt.at}-${i}`}>
                        <Table.Td className="tabular-nums">{formatMskDateTime(pt.at)}</Table.Td>
                        <Table.Td className="tabular-nums">{formatRub(pt.cost)}</Table.Td>
                        <Table.Td className="tabular-nums" fw={700}>
                          {formatRub(pt.retail)}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Box>
          </Stack>
        )}
      </SafeDrawer>

      {/* Правая шторка SafeDrawer: фотографии устройства из заявки */}
      <SafeDrawer
        opened={Boolean(photoDrawerReq)}
        onClose={() => setPhotoDrawerReq(null)}
        position="right"
        size="lg"
        title={
          <Text fw={700} size="sm">
            Фотографии заявки: {photoDrawerReq?.title || ''}
          </Text>
        }
      >
        {photosLoading ? (
          <Group justify="center" py="xl">
            <Loader size="sm" />
          </Group>
        ) : photoObjectUrls.length === 0 ? (
          <Text size="xs" c="dimmed">
            Фотографии недоступны или срок хранения (90 дней) истёк.
          </Text>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            {photoObjectUrls.map((src, idx) => (
              <MantineImage
                key={src}
                src={src}
                alt={`Фото устройства ${idx + 1}`}
                radius="md"
                fit="contain"
                h={240}
                style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
              />
            ))}
          </SimpleGrid>
        )}
      </SafeDrawer>
    </Stack>
  );
}
