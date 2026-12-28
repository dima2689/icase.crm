import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  CopyButton,
  Divider,
  Group,
  Image as MantineImage,
  Loader,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Inbox,
  Megaphone,
  Phone,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings2,
  Sparkles,
  Tag,
} from 'lucide-react';
import {
  callTgPriceBotApi,
  fetchTgRequestPhotoObjectUrl,
  formatBotMemoryLabel,
  formatMskDateTime,
  isTelegramPriceBotUnavailableError,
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
import type { StaffProfile } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  HorizontalPillBar,
  SafeModal,
  SafeNumberInput,
  SafeSelect,
  type HorizontalPillItem,
} from '../../core/ui';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney } from '../../utils/format';

export type TelegramBotTabKey =
  | 'overview'
  | 'requests'
  | 'smart'
  | 'insights'
  | 'marketing'
  | 'settings';

export interface TelegramBotPageProps {
  staff: StaffProfile;
  onOpenTradeInBot?: () => void;
}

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

const SMART_PAGE_SIZE = 25;

const cardStyle = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E2E8F0',
} as const;

const subtleCardStyle = {
  backgroundColor: '#F8FAFC',
  border: '1px solid #E2E8F0',
} as const;

function formatRub(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return formatMoney(val);
}

export function TelegramBotPage({ staff, onOpenTradeInBot }: TelegramBotPageProps) {
  const perms = usePermissions(staff);
  const { isMobile } = useResponsive();
  const isOwner = perms.isOwner;

  const [activeTab, setActiveTab] = useState<TelegramBotTabKey>('overview');

  // Основные запросы: сериализованы и подгружаются лениво по активной вкладке
  const botStatusQuery = useTgBotStatus(isOwner);
  const requestsStatusQuery = useTgRequestsStatus(
    isOwner && (activeTab === 'overview' || activeTab === 'requests'),
  );

  // Фильтры заявок
  const [reqPage, setReqPage] = useState(0);
  const [reqKind, setReqKind] = useState('');
  const [reqStatus, setReqStatus] = useState('');
  const [reqSearch, setReqSearch] = useState('');
  const requestsListQuery = useTgRequestsList(
    { page: reqPage, kind: reqKind, status: reqStatus, q: reqSearch.trim() },
    isOwner && activeTab === 'requests',
  );

  // Галерея фото заявки
  const [selectedPhotoReqId, setSelectedPhotoReqId] = useState<string>('');
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);

  // Умное ценообразование
  const smartQuery = useTgSmartStatus(isOwner && activeTab === 'smart');
  const [smartSearch, setSmartSearch] = useState('');
  const [smartBrand, setSmartBrand] = useState('');
  const [smartFresh, setSmartFresh] = useState('');
  const [smartPage, setSmartPage] = useState(0);
  const [competitiveEnabled, setCompetitiveEnabled] = useState(false);
  const [competitiveUndercut, setCompetitiveUndercut] = useState<number>(500);
  const [smartDirty, setSmartDirty] = useState(false);

  // Модалка индивидуальной наценки SKU / Модели / Бренда
  const [editingSmartRow, setEditingSmartRow] = useState<TgSmartRow | null>(null);
  const [ruleScopeKey, setRuleScopeKey] = useState('');
  const [ruleMarkupPct, setRuleMarkupPct] = useState<number | ''>('');
  const [smartHistory, setSmartHistory] = useState<TgSmartHistoryResponse | null>(null);
  const [loadingSmartHistory, setLoadingSmartHistory] = useState(false);

  // Аналитика и маркетинг
  const insightsQuery = useTgInsightsStatus(isOwner && activeTab === 'insights');
  const tradeInForInsightsQuery = useTgTradeInStatus(isOwner && activeTab === 'insights');
  const [selectedInsightModelKey, setSelectedInsightModelKey] = useState('');
  const insightsHistoryQuery = useTgInsightsHistory(
    selectedInsightModelKey,
    isOwner && activeTab === 'insights',
  );

  const marketingQuery = useTgMarketingStatus(isOwner && activeTab === 'marketing');
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoDiscountInput, setPromoDiscountInput] = useState<number>(1000);
  const [promoLimitInput, setPromoLimitInput] = useState<number>(10);
  const [promoEnabledInput, setPromoEnabledInput] = useState(true);

  // Форма основных настроек прайса
  const [deliveryRub, setDeliveryRub] = useState<number>(500);
  const [minProfitRub, setMinProfitRub] = useState<number>(1500);
  const [feePercent, setFeePercent] = useState<number>(0);
  const [intervalMinutes, setIntervalMinutes] = useState<number>(15);
  const [paused, setPaused] = useState<boolean>(false);
  const [tierMarkups, setTierMarkups] = useState<number[]>([20, 15, 10, 7, 5]);
  const [settingsDirty, setSettingsDirty] = useState(false);

  // Мутации
  const saveBotSettingsMutation = useSaveTgBotSettings();
  const refreshBotMutation = useTriggerTgBotRefresh();
  const syncRequestsMutation = useTriggerTgRequestsSync();
  const saveSmartMutation = useSaveTgSmartSettings();
  const saveMarketingMutation = useSaveTgMarketingSettings();

  // Гидратация форм из серверного состояния без перетирания несохранённых правок
  useEffect(() => {
    const cfg = botStatusQuery.data?.settings;
    if (!cfg || settingsDirty) return;
    setDeliveryRub(cfg.pricing.delivery_rub);
    setMinProfitRub(cfg.pricing.min_profit_rub);
    setFeePercent(cfg.pricing.fee_percent);
    setIntervalMinutes(Math.max(5, Math.round(cfg.interval_seconds / 60)));
    setPaused(Boolean(cfg.paused));
    if (Array.isArray(cfg.pricing.tiers) && cfg.pricing.tiers.length === 5) {
      setTierMarkups(cfg.pricing.tiers.map((t) => Number(t.markup_percent ?? 0)));
    }
  }, [botStatusQuery.data?.settings, settingsDirty]);

  useEffect(() => {
    const s = smartQuery.data?.settings;
    if (!s || smartDirty) return;
    setCompetitiveEnabled(Boolean(s.competitive));
    setCompetitiveUndercut(Number(s.undercut ?? 0));
  }, [smartQuery.data?.settings, smartDirty]);

  useEffect(() => {
    const rows = tradeInForInsightsQuery.data?.rows;
    if (!rows || rows.length === 0) return;
    if (!selectedInsightModelKey || !rows.some((r) => r.key === selectedInsightModelKey)) {
      setSelectedInsightModelKey(rows[0].key);
    }
  }, [tradeInForInsightsQuery.data?.rows, selectedInsightModelKey]);

  // Загрузка фотографий выбранной заявки с автоматическим освобождением Blob URL
  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    const run = async () => {
      if (!selectedPhotoReqId || activeTab !== 'requests') {
        setPhotoUrls([]);
        return;
      }
      const meta = requestsStatusQuery.data?.photos?.find((p) => p.id === selectedPhotoReqId);
      if (!meta || meta.count <= 0) {
        setPhotoUrls([]);
        return;
      }
      setLoadingPhotos(true);
      try {
        for (let i = 0; i < meta.count; i += 1) {
          if (cancelled) break;
          const url = await fetchTgRequestPhotoObjectUrl(selectedPhotoReqId, i);
          if (url) createdUrls.push(url);
        }
        if (!cancelled) {
          setPhotoUrls([...createdUrls]);
        }
      } catch {
        if (!cancelled) setPhotoUrls([]);
      } finally {
        if (!cancelled) setLoadingPhotos(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [selectedPhotoReqId, activeTab, requestsStatusQuery.data?.photos]);

  const botData = botStatusQuery.data;
  const totalPositions = useMemo(() => {
    const counts = botData?.status.counts ?? {};
    return Object.values(counts).reduce((acc, v) => acc + Number(v || 0), 0);
  }, [botData?.status.counts]);

  const pillItems: HorizontalPillItem[] = useMemo(
    () => [
      { value: 'overview', label: 'Обзор', icon: <Bot size={14} /> },
      {
        value: 'requests',
        label: 'Заявки',
        icon: <Inbox size={14} />,
        count: requestsStatusQuery.data?.sync?.crm_counts?.new ?? null,
      },
      {
        value: 'smart',
        label: 'Цены и наценка',
        icon: <Tag size={14} />,
        count: totalPositions > 0 ? totalPositions : null,
      },
      { value: 'insights', label: 'Аналитика', icon: <BarChart3 size={14} /> },
      { value: 'marketing', label: 'Маркетинг', icon: <Megaphone size={14} /> },
      { value: 'settings', label: 'Настройки прайса', icon: <Settings2 size={14} /> },
    ],
    [requestsStatusQuery.data?.sync?.crm_counts?.new, totalPositions],
  );

  const filteredSmartRows = useMemo(() => {
    const rows = smartQuery.data?.rows ?? [];
    const tokens = smartSearch.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (smartBrand && r.brand !== smartBrand) return false;
      if (smartFresh === 'fresh' && !r.fresh) return false;
      if (smartFresh === 'stale' && r.fresh) return false;
      if (tokens.length > 0) {
        const hay = `${r.name} ${TG_BOT_BRAND_LABELS[r.brand] || r.brand}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [smartQuery.data?.rows, smartSearch, smartBrand, smartFresh]);

  const smartBrandOptions = useMemo(() => {
    const rows = smartQuery.data?.rows ?? [];
    const unique = Array.from(new Set(rows.map((r) => r.brand))).sort();
    return [
      { value: '', label: 'Все бренды' },
      ...unique.map((b) => ({ value: b, label: TG_BOT_BRAND_LABELS[b] || b })),
    ];
  }, [smartQuery.data?.rows]);

  const pagedSmartRows = useMemo(() => {
    const maxPage = Math.max(0, Math.ceil(filteredSmartRows.length / SMART_PAGE_SIZE) - 1);
    const safePage = Math.min(smartPage, maxPage);
    return filteredSmartRows.slice(
      safePage * SMART_PAGE_SIZE,
      (safePage + 1) * SMART_PAGE_SIZE,
    );
  }, [filteredSmartRows, smartPage]);

  const mergedRequests: TgBotRequestItem[] = useMemo(() => {
    const listing = requestsListQuery.data;
    if (!listing) return [];
    const confirmed = new Set((listing.rows ?? []).map((r) => r.ext_id));
    const pendingRows = (listing.pending_rows ?? []).filter((r) => !confirmed.has(r.ext_id));
    return [...pendingRows, ...(listing.rows ?? [])];
  }, [requestsListQuery.data]);

  if (!isOwner) {
    return (
      <Alert color="orange" title="Доступ только для владельца" icon={<AlertCircle size={18} />}>
        Управление прайс-ботом Telegram-канала и правилами наценки доступно исключительно владельцу CRM.
      </Alert>
    );
  }

  const isUnavailable = isTelegramPriceBotUnavailableError(botStatusQuery.error);
  const targetChannelClean = String(botData?.target || '@iCase52').replace(/^@/, '');
  const sourceClean = String(botData?.source || '@ipro_apple77').replace(/^@/, '');
  const phaseKey = botData?.status.phase || 'waiting';
  const phaseLabel = TG_BOT_PHASE_LABELS[phaseKey] || phaseKey;
  const isPausedNow = Boolean(botData?.settings.paused);

  const handleOpenSmartModal = async (row: TgSmartRow) => {
    setEditingSmartRow(row);
    const defaultScope = row.rule || row.rules[0];
    setRuleScopeKey(defaultScope);
    const existingRuleVal = smartQuery.data?.settings.rules?.[defaultScope];
    setRuleMarkupPct(existingRuleVal !== undefined ? existingRuleVal : '');
    setSmartHistory(null);
    setLoadingSmartHistory(true);
    try {
      const hist = await callTgPriceBotApi<TgSmartHistoryResponse>('smart/history', {
        sku: row.sku,
      });
      setSmartHistory(hist);
    } catch {
      setSmartHistory({ history: [] });
    } finally {
      setLoadingSmartHistory(false);
    }
  };

  const handleSaveSmartCompetitive = async (override?: {
    competitive: boolean;
    undercut: number;
  }) => {
    const baseSettings = smartQuery.data?.settings ?? {
      competitive: false,
      undercut: 500,
      rules: {},
    };
    const nextComp = override ? override.competitive : competitiveEnabled;
    const nextUndercut = override ? override.undercut : competitiveUndercut;
    try {
      await saveSmartMutation.mutateAsync({
        ...baseSettings,
        competitive: nextComp,
        undercut: Math.max(0, Math.min(5000, Math.round(nextUndercut))),
      });
      setCompetitiveEnabled(nextComp);
      setCompetitiveUndercut(nextUndercut);
      setSmartDirty(false);
      notifications.show({
        color: 'teal',
        title: 'Умное ценообразование обновлено',
        message: nextComp
          ? `Включена подстройка под конкурентов (−${nextUndercut} ₽ с защитой минимальной прибыли).`
          : 'Конкурентная подстройка отключена — работает базовая шкала наценки.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить настройки цен',
        message: err instanceof Error ? err.message : 'Проверьте связь с сервером',
      });
    }
  };

  const handleSaveIndividualRule = async (resetRule = false) => {
    if (!editingSmartRow || !smartQuery.data) return;
    const nextRules = { ...smartQuery.data.settings.rules };
    if (resetRule || ruleMarkupPct === '') {
      delete nextRules[ruleScopeKey];
    } else {
      nextRules[ruleScopeKey] = Number(ruleMarkupPct);
    }
    try {
      await saveSmartMutation.mutateAsync({
        ...smartQuery.data.settings,
        rules: nextRules,
      });
      setEditingSmartRow(null);
      notifications.show({
        color: 'teal',
        title: resetRule ? 'Индивидуальная наценка сброшена' : 'Индивидуальная наценка сохранена',
        message: 'Новое правило применится при следующем цикле обновления канала.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения правила',
        message: err instanceof Error ? err.message : 'Повторите попытку',
      });
    }
  };

  const handleSaveMainPricing = async () => {
    try {
      await saveBotSettingsMutation.mutateAsync({
        paused,
        interval_seconds: Math.max(5, Math.min(1440, Math.round(intervalMinutes))) * 60,
        pricing: {
          delivery_rub: Math.max(0, Math.round(deliveryRub)),
          min_profit_rub: Math.max(0, Math.round(minProfitRub)),
          fee_percent: Math.max(0, Math.min(30, Number(feePercent))),
          tiers: TG_BOT_PRICE_LEVELS.map((up_to, idx) => ({
            up_to,
            markup_percent: Math.max(0, Math.min(100, Number(tierMarkups[idx] ?? 0))),
          })),
        },
      });
      setSettingsDirty(false);
      notifications.show({
        color: 'teal',
        title: 'Правила наценки и расписание сохранены',
        message: 'Изменения вступят в силу со следующего цикла обновления прайса в канале.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить настройки',
        message: err instanceof Error ? err.message : 'Проверьте соединение с сервером',
      });
    }
  };

  const handleSavePromoCode = async () => {
    const cleanCode = promoCodeInput.trim().toUpperCase();
    if (cleanCode.length < 3 || !/^[A-Z0-9_-]+$/.test(cleanCode)) {
      notifications.show({
        color: 'orange',
        title: 'Проверьте код промокода',
        message: 'Используйте от 3 до 24 латинских букв, цифр, дефис или подчёркивание.',
      });
      return;
    }
    const baseSettings = marketingQuery.data?.settings ?? { deals_enabled: false, codes: {} };
    try {
      await saveMarketingMutation.mutateAsync({
        ...baseSettings,
        codes: {
          ...baseSettings.codes,
          [cleanCode]: {
            discount_rub: Math.max(0, Math.round(promoDiscountInput)),
            limit: Math.max(1, Math.round(promoLimitInput)),
            enabled: promoEnabledInput,
          },
        },
      });
      setPromoCodeInput('');
      notifications.show({
        color: 'teal',
        title: `Промокод ${cleanCode} сохранён`,
        message: 'Скидка действует только при наличии запаса маржи.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения промокода',
        message: err instanceof Error ? err.message : 'Повторите попытку',
      });
    }
  };

  return (
    <Stack gap="md" data-testid="telegram-bot-page">
      {/* Шапка раздела в едином Bento-стиле iCase CRM */}
      <Paper p="md" radius="md" style={cardStyle}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Group gap="sm" align="center" wrap="wrap">
            <ThemeIcon size={40} radius="md" variant="light" color="blue">
              <Send size={20} />
            </ThemeIcon>
            <Box>
              <Group gap="xs" align="center" wrap="wrap">
                <Title order={3} style={{ fontSize: 20 }}>
                  Telegram-бот · Прайс и заявки
                </Title>
                {botData && (
                  <Badge color={isPausedNow ? 'orange' : 'teal'} variant="light" size="md">
                    {isPausedNow ? 'Пауза' : phaseLabel}
                  </Badge>
                )}
                <Badge color="blue" variant="outline" size="sm">
                  @{sourceClean} → @{targetChannelClean}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Автоматический сбор оптового прайса IPRO, расчёт розничной наценки, обновление 58 постоянных сообщений в канале и приём заявок в CRM.
              </Text>
            </Box>
          </Group>

          <Group gap="xs" wrap="wrap">
            {onOpenTradeInBot && (
              <Button
                variant="light"
                color="indigo"
                size="sm"
                onClick={onOpenTradeInBot}
              >
                Trade-in · бот
              </Button>
            )}
            <Button
              variant="light"
              color="teal"
              size="sm"
              leftSection={<RefreshCw size={15} />}
              loading={refreshBotMutation.isPending}
              disabled={isUnavailable || isPausedNow}
              onClick={async () => {
                try {
                  await refreshBotMutation.mutateAsync();
                  notifications.show({
                    color: 'teal',
                    title: 'Обновление прайса запущено',
                    message: 'Бот сверяет свежие позиции IPRO и обновляет постоянные посты в канале.',
                  });
                } catch (err) {
                  notifications.show({
                    color: 'red',
                    title: 'Не удалось запустить обновление',
                    message: err instanceof Error ? err.message : 'Повторите через минуту',
                  });
                }
              }}
            >
              Обновить сейчас
            </Button>
            <Button
              component="a"
              href={`https://t.me/${targetChannelClean}`}
              target="_blank"
              rel="noopener noreferrer"
              variant="default"
              size="sm"
              rightSection={<ExternalLink size={14} />}
            >
              Канал @{targetChannelClean}
            </Button>
          </Group>
        </Group>
      </Paper>

      {/* Полоса вкладок HorizontalPillBar */}
      <HorizontalPillBar
        items={pillItems}
        value={activeTab}
        onChange={(next) => setActiveTab(next as TelegramBotTabKey)}
        accent="blue"
        ariaLabel="Разделы управления Telegram-ботом"
        data-testid="telegram-bot-tabs"
      />

      {isUnavailable ? (
        <Alert color="blue" variant="light" title="Локальный стенд / автономный режим" icon={<Bot size={18} />}>
          Сервис <code>/telegram-price-bot/api/*</code> работает на боевом сервере <code>crm.icase-dzr.ru</code> и автоматически подключается при входе под аккаунтом владельца.
        </Alert>
      ) : botStatusQuery.isError ? (
        <Alert color="red" variant="light" title="Ошибка связи с сервисом Telegram-бота" icon={<AlertCircle size={18} />}>
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Text size="sm">
              {botStatusQuery.error instanceof Error
                ? botStatusQuery.error.message
                : 'Не удалось загрузить состояние бота.'}
            </Text>
            <Button size="xs" variant="light" color="red" onClick={() => void botStatusQuery.refetch()}>
              Повторить
            </Button>
          </Group>
        </Alert>
      ) : null}

      {/* 1. ВКЛАДКА ОБЗОР */}
      {activeTab === 'overview' && (
        <Stack gap="md">
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Состояние цикла
              </Text>
              <Text fw={800} size="xl" mt={4} c={isPausedNow ? 'orange.7' : 'teal.7'}>
                {botStatusQuery.isLoading ? '…' : isPausedNow ? 'На паузе' : phaseLabel}
              </Text>
              <Text size="xs" c="dimmed" mt={4}>
                След. проверка: {formatMskDateTime(botData?.status.next_at)}
              </Text>
            </Paper>

            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Позиций в каталоге
              </Text>
              <Text fw={800} size="xl" mt={4} className="tabular-nums">
                {botStatusQuery.isLoading ? '…' : totalPositions || '—'}
              </Text>
              <Text size="xs" c="dimmed" mt={4}>
                {botData?.status.source_complete === false
                  ? 'Частичная загрузка (кэш сохранён)'
                  : 'Источник IPRO загружен полностью'}
              </Text>
            </Paper>

            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Постоянных прайсов
              </Text>
              <Text fw={800} size="xl" mt={4} className="tabular-nums">
                {botData?.status.pages ?? '—'}
              </Text>
              <Text size="xs" c="dimmed" mt={4}>
                Редактируются без спама в ленте
              </Text>
            </Paper>

            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Последнее обновление
              </Text>
              <Text fw={700} size="md" mt={6} className="tabular-nums">
                {formatMskDateTime(botData?.status.last_success)}
              </Text>
              <Text size="xs" c="dimmed" mt={6}>
                Интервал: каждые {Math.round((botData?.settings.interval_seconds ?? 900) / 60)} мин
              </Text>
            </Paper>
          </SimpleGrid>

          {/* Синхронизация заявок с CRM */}
          <Paper p="md" radius="md" style={cardStyle}>
            <Group justify="space-between" align="center" wrap="wrap" gap="md">
              <Box>
                <Group gap="xs" align="center">
                  <Activity size={18} color="#0D9488" />
                  <Text fw={700} size="md">
                    Синхронизация заявок бота с iCase CRM
                  </Text>
                  <Badge
                    color={requestsStatusQuery.data?.sync?.last_error ? 'orange' : 'teal'}
                    variant="light"
                  >
                    {requestsStatusQuery.data?.sync?.last_error
                      ? 'Повтор подключения'
                      : 'Активна'}
                  </Badge>
                </Group>
                <Text size="xs" c="dimmed" mt={4}>
                  {requestsStatusQuery.data?.sync?.last_success
                    ? `Последний успешный обмен: ${formatMskDateTime(requestsStatusQuery.data.sync.last_success)}`
                    : 'Автоматическая передача заказов и заявок Trade-in из Telegram в CRM'}
                </Text>
              </Box>

              <Group gap="lg">
                <Box>
                  <Text size="xs" c="dimmed">
                    В очереди бота
                  </Text>
                  <Text fw={800} size="lg" className="tabular-nums">
                    {requestsStatusQuery.data?.pending ?? 0}
                  </Text>
                </Box>
                <Box>
                  <Text size="xs" c="dimmed">
                    Доставлено в CRM
                  </Text>
                  <Text fw={800} size="lg" c="teal.7" className="tabular-nums">
                    {requestsStatusQuery.data?.delivered ?? 0}
                  </Text>
                </Box>
                <Button
                  size="xs"
                  variant="light"
                  onClick={() => setActiveTab('requests')}
                  rightSection={<ArrowUpRight size={14} />}
                >
                  К заявкам
                </Button>
              </Group>
            </Group>
          </Paper>

          {/* Техника в каталоге по брендам */}
          <Paper p="md" radius="md" style={cardStyle}>
            <Text fw={700} size="md" mb="sm">
              Техника в опубликованном прайсе по брендам
            </Text>
            {Object.keys(botData?.status.counts ?? {}).length === 0 ? (
              <Text size="sm" c="dimmed">
                Данные о брендах появятся после завершения первого цикла чтения источника.
              </Text>
            ) : (
              <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="xs">
                {Object.entries(botData?.status.counts ?? {})
                  .sort((a, b) => b[1] - a[1])
                  .map(([brandKey, count]) => (
                    <Paper key={brandKey} p="sm" radius="md" style={subtleCardStyle}>
                      <Group justify="space-between" align="center" wrap="nowrap">
                        <Text size="sm" fw={600} truncate>
                          {TG_BOT_BRAND_LABELS[brandKey] || brandKey}
                        </Text>
                        <Badge color="blue" variant="light" className="tabular-nums">
                          {count}
                        </Badge>
                      </Group>
                    </Paper>
                  ))}
              </SimpleGrid>
            )}
          </Paper>

          {/* Журнал работы */}
          <Paper p="md" radius="md" style={cardStyle}>
            <Text fw={700} size="md" mb="xs">
              Журнал последних циклов бота
            </Text>
            {(botData?.events ?? []).length === 0 ? (
              <Text size="xs" c="dimmed">
                Событий пока нет.
              </Text>
            ) : (
              <Stack gap={6}>
                {(botData?.events ?? [])
                  .slice(-12)
                  .reverse()
                  .map((ev, idx) => (
                    <Group
                      key={`${ev.at}-${idx}`}
                      justify="space-between"
                      align="center"
                      py={6}
                      style={{ borderBottom: '1px solid #F1F5F9' }}
                    >
                      <Text size="sm">
                        {EVENT_NAMES[ev.event] || ev.event}
                        {ev.event === 'published' && ev.pages ? ` · ${ev.pages} стр.` : ''}
                      </Text>
                      <Text size="xs" c="dimmed" className="tabular-nums">
                        {formatMskDateTime(ev.at)}
                      </Text>
                    </Group>
                  ))}
              </Stack>
            )}
          </Paper>
        </Stack>
      )}

      {/* 2. ВКЛАДКА ЗАЯВКИ */}
      {activeTab === 'requests' && (
        <Stack gap="md">
          <SimpleGrid cols={{ base: 3 }} spacing="sm">
            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Передано в CRM
              </Text>
              <Text fw={800} size="xl" mt={4} className="tabular-nums">
                {requestsStatusQuery.data?.delivered ?? '—'}
              </Text>
            </Paper>
            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                В очереди отправки
              </Text>
              <Text fw={800} size="xl" mt={4} className="tabular-nums">
                {requestsStatusQuery.data?.pending ?? '—'}
              </Text>
            </Paper>
            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Новые в CRM
              </Text>
              <Text fw={800} size="xl" mt={4} c="teal.7" className="tabular-nums">
                {requestsStatusQuery.data?.sync?.crm_counts?.new ?? 0}
              </Text>
            </Paper>
          </SimpleGrid>

          <Paper p="md" radius="md" style={cardStyle}>
            <Stack gap="sm">
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Box>
                  <Text fw={700} size="md">
                    Входящие заявки из Telegram
                  </Text>
                  <Text size="xs" c="dimmed">
                    {requestsStatusQuery.data?.sync?.last_success
                      ? `Синхронизация активна · ${formatMskDateTime(requestsStatusQuery.data.sync.last_success)}`
                      : 'Прямая передача заявок предзаказа и Trade-in в базу CRM'}
                  </Text>
                </Box>
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<RefreshCw size={14} />}
                  loading={syncRequestsMutation.isPending}
                  onClick={async () => {
                    await syncRequestsMutation.mutateAsync();
                    notifications.show({
                      color: 'teal',
                      title: 'Проверка очереди запущена',
                      message: 'Список заявок обновлён.',
                    });
                  }}
                >
                  Проверить связь
                </Button>
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                <TextInput
                  placeholder="Номер, модель, имя или телефон…"
                  leftSection={<Search size={15} />}
                  value={reqSearch}
                  onChange={(e) => {
                    setReqSearch(e.currentTarget.value);
                    setReqPage(0);
                  }}
                />
                <SafeSelect
                  aria-label="Тип заявки"
                  data={[
                    { value: '', label: 'Все типы заявок' },
                    { value: 'preorder', label: 'Заказ из прайса' },
                    { value: 'trade_in', label: 'Оценка Trade-in' },
                  ]}
                  value={reqKind}
                  onChange={(v) => {
                    setReqKind(v ?? '');
                    setReqPage(0);
                  }}
                />
                <SafeSelect
                  aria-label="Статус заявки"
                  data={[
                    { value: '', label: 'Все статусы' },
                    { value: 'new', label: 'Новые' },
                    { value: 'pending', label: 'В очереди' },
                    { value: 'in_progress', label: 'В работе' },
                    { value: 'converted', label: 'Оформлены' },
                    { value: 'done', label: 'Закрыты' },
                    { value: 'cancelled', label: 'Отменены' },
                  ]}
                  value={reqStatus}
                  onChange={(v) => {
                    setReqStatus(v ?? '');
                    setReqPage(0);
                  }}
                />
              </SimpleGrid>

              {requestsListQuery.isLoading ? (
                <Group justify="center" py="lg">
                  <Loader size="sm" />
                </Group>
              ) : mergedRequests.length === 0 ? (
                <Text size="sm" c="dimmed" ta="center" py="md">
                  По выбранным фильтрам заявок не найдено.
                </Text>
              ) : (
                <Stack gap="xs">
                  {mergedRequests.map((item) => {
                    const stInfo = REQUEST_STATUS_LABELS[item.status || ''] ?? {
                      label: item.status || 'Новая',
                      color: 'gray',
                    };
                    const cleanTitle = String(item.title || 'Заявка').replace(/^Telegram · /, '');
                    const priceValue =
                      item.final_estimate != null ? item.final_estimate : item.estimate;
                    const hasPhotos = Boolean(
                      requestsStatusQuery.data?.photos?.some((p) => p.id === item.ext_id),
                    );
                    const copySummary = [
                      item.num || item.ext_id,
                      cleanTitle,
                      item.name,
                      item.phone,
                      priceValue != null ? formatRub(priceValue) : 'Цена по запросу',
                    ]
                      .filter(Boolean)
                      .join('\n');

                    return (
                      <Paper key={item.ext_id} p="sm" radius="md" style={subtleCardStyle}>
                        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                          <Box>
                            <Group gap="xs" align="center">
                              <Badge size="xs" variant="outline" color="gray" className="tabular-nums">
                                {item.num || item.ext_id.slice(-8).toUpperCase()}
                              </Badge>
                              <Badge
                                size="xs"
                                variant="light"
                                color={item.kind === 'trade_in' ? 'indigo' : 'blue'}
                              >
                                {item.kind === 'trade_in' ? 'Trade-in' : 'Заказ'}
                              </Badge>
                              <Text size="xs" c="dimmed" className="tabular-nums">
                                {formatMskDateTime(item.created_at)}
                              </Text>
                            </Group>
                            <Text fw={700} size="sm" mt={4}>
                              {cleanTitle}
                            </Text>
                            {(item.name || item.phone) && (
                              <Group gap="sm" mt={4}>
                                {item.name && <Text size="xs">{item.name}</Text>}
                                {item.phone && (
                                  <Button
                                    component="a"
                                    href={`tel:${item.phone.replace(/[^+0-9]/g, '')}`}
                                    size="compact-xs"
                                    variant="subtle"
                                    leftSection={<Phone size={12} />}
                                  >
                                    {item.phone}
                                  </Button>
                                )}
                              </Group>
                            )}
                          </Box>

                          <Stack align="flex-end" gap={6}>
                            <Group gap="xs">
                              <Text fw={800} size="md" className="tabular-nums">
                                {priceValue != null ? formatRub(priceValue) : 'По запросу'}
                              </Text>
                              <Badge color={stInfo.color} variant="light">
                                {stInfo.label}
                              </Badge>
                            </Group>
                            <Group gap={6}>
                              {hasPhotos && (
                                <Button
                                  size="compact-xs"
                                  variant="light"
                                  color="teal"
                                  leftSection={<Camera size={12} />}
                                  onClick={() => setSelectedPhotoReqId(item.ext_id)}
                                >
                                  Фото
                                </Button>
                              )}
                              <CopyButton value={copySummary}>
                                {({ copied, copy }) => (
                                  <Button
                                    size="compact-xs"
                                    variant="default"
                                    leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
                                    onClick={copy}
                                  >
                                    {copied ? 'Скопировано' : 'Копировать'}
                                  </Button>
                                )}
                              </CopyButton>
                            </Group>
                          </Stack>
                        </Group>
                      </Paper>
                    );
                  })}
                </Stack>
              )}

              <Group justify="space-between" align="center" pt="xs">
                <Text size="xs" c="dimmed" className="tabular-nums">
                  Страница {reqPage + 1}
                </Text>
                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    disabled={reqPage === 0}
                    onClick={() => setReqPage((p) => Math.max(0, p - 1))}
                  >
                    Назад
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    disabled={!requestsListQuery.data?.more}
                    onClick={() => setReqPage((p) => p + 1)}
                  >
                    Далее
                  </Button>
                </Group>
              </Group>
            </Stack>
          </Paper>

          {/* Блок фото устройств из заявок */}
          {(requestsStatusQuery.data?.photos?.length ?? 0) > 0 && (
            <Paper p="md" radius="md" style={cardStyle}>
              <Stack gap="sm">
                <Text fw={700} size="md">
                  Фотографии устройств из подтверждённых заявок (хранение 90 дней)
                </Text>
                <SafeSelect
                  label="Выберите заявку с фото"
                  data={[
                    { value: '', label: 'Выберите заявку…' },
                    ...(requestsStatusQuery.data?.photos ?? []).map((p) => ({
                      value: p.id,
                      label: `${p.title} (${p.count} фото)`,
                    })),
                  ]}
                  value={selectedPhotoReqId}
                  onChange={(v) => setSelectedPhotoReqId(v ?? '')}
                />
                {loadingPhotos ? (
                  <Group gap="xs">
                    <Loader size="xs" />
                    <Text size="xs" c="dimmed">
                      Загружаем снимки устройства…
                    </Text>
                  </Group>
                ) : photoUrls.length > 0 ? (
                  <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
                    {photoUrls.map((url, idx) => (
                      <MantineImage
                        key={url}
                        src={url}
                        alt={`Фото устройства ${idx + 1}`}
                        radius="md"
                        fit="contain"
                        h={220}
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      />
                    ))}
                  </SimpleGrid>
                ) : null}
              </Stack>
            </Paper>
          )}
        </Stack>
      )}

      {/* 3. ВКЛАДКА ЦЕНЫ И НАЦЕНКА */}
      {activeTab === 'smart' && (
        <Stack gap="md">
          {smartQuery.data && !smartQuery.data.settings.competitive && (
            <Alert
              color="teal"
              variant="light"
              title="Рекомендация настройки: умная конкурентная подстройка цен сейчас выключена"
              icon={<Sparkles size={18} />}
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="sm">
                <Text size="xs">
                  Сейчас прайс в канале считает розницу только по базовой сетке наценки. Включите конкурентное ценообразование (отступ <b>−500 ₽</b> от минимального проверенного конкурента при точной комплектации и обязательной защите минимальной прибыли <b>{formatRub(minProfitRub)}</b>).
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

          {/* Правила конкурентного ценообразования */}
          <Paper p="md" radius="md" style={cardStyle}>
            <Stack gap="sm">
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Box>
                  <Text fw={700} size="md">
                    Правила конкурентного ценообразования
                  </Text>
                  <Text size="xs" c="dimmed">
                    Сравнивается строго совпадающая модификация (модель, память, цвет, SIM и наличие). Защита минимальной прибыли действует всегда.
                  </Text>
                </Box>
                <Badge color={competitiveEnabled ? 'teal' : 'gray'} variant="light">
                  {competitiveEnabled ? `Активно · −${competitiveUndercut} ₽` : 'Только базовая наценка'}
                </Badge>
              </Group>

              <Group align="flex-end" wrap="wrap" gap="md">
                <Switch
                  checked={competitiveEnabled}
                  onChange={(e) => {
                    setCompetitiveEnabled(e.currentTarget.checked);
                    setSmartDirty(true);
                  }}
                  color="teal"
                  label="Использовать рекомендованную цену по проверенным конкурентам"
                />
                <SafeNumberInput
                  label="Ниже конкурента, ₽"
                  min={0}
                  max={5000}
                  step={100}
                  value={competitiveUndercut}
                  onChange={(val) => {
                    setCompetitiveUndercut(typeof val === 'number' ? val : 0);
                    setSmartDirty(true);
                  }}
                  style={{ width: 200 }}
                />
                <Button
                  color="blue"
                  leftSection={<Save size={15} />}
                  loading={saveSmartMutation.isPending}
                  onClick={() => void handleSaveSmartCompetitive()}
                >
                  Сохранить правило
                </Button>
              </Group>
            </Stack>
          </Paper>

          {/* Таблица прайса IPRO, текущей розницы и конкурентов */}
          <Paper p="md" radius="md" style={cardStyle}>
            <Stack gap="sm">
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text fw={700} size="md">
                  Прайс IPRO, розница канала и конкуренты
                </Text>
                <Badge variant="light" color="blue" className="tabular-nums">
                  {filteredSmartRows.length} поз. · {filteredSmartRows.filter((r) => r.fresh).length} свежих
                </Badge>
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                <TextInput
                  placeholder="Модель, память, цвет…"
                  leftSection={<Search size={15} />}
                  value={smartSearch}
                  onChange={(e) => {
                    setSmartSearch(e.currentTarget.value);
                    setSmartPage(0);
                  }}
                />
                <SafeSelect
                  aria-label="Бренд"
                  data={smartBrandOptions}
                  value={smartBrand}
                  onChange={(v) => {
                    setSmartBrand(v ?? '');
                    setSmartPage(0);
                  }}
                />
                <SafeSelect
                  aria-label="Актуальность"
                  data={[
                    { value: '', label: 'Все цены' },
                    { value: 'fresh', label: 'Свежий прайс' },
                    { value: 'stale', label: 'Требуют подтверждения' },
                  ]}
                  value={smartFresh}
                  onChange={(v) => {
                    setSmartFresh(v ?? '');
                    setSmartPage(0);
                  }}
                />
              </SimpleGrid>

              {smartQuery.isLoading ? (
                <Group justify="center" py="lg">
                  <Loader size="sm" />
                </Group>
              ) : pagedSmartRows.length === 0 ? (
                <Text size="sm" c="dimmed" ta="center" py="md">
                  Нет подходящих позиций по фильтру.
                </Text>
              ) : isMobile ? (
                <Stack gap="xs">
                  {pagedSmartRows.map((row) => {
                    const minComp =
                      row.competitors.length > 0
                        ? Math.min(...row.competitors.map((c) => c.price))
                        : null;
                    return (
                      <Paper key={row.sku} p="sm" radius="md" style={subtleCardStyle}>
                        <Group justify="space-between" align="flex-start" gap="xs">
                          <Box style={{ flex: 1, minWidth: 0 }}>
                            <Text fw={700} size="sm">
                              {row.name}
                            </Text>
                            <Badge
                              size="xs"
                              variant="light"
                              color={row.fresh ? 'teal' : 'orange'}
                              mt={4}
                            >
                              {row.fresh ? 'Свежий прайс' : 'Требует проверки'}
                            </Badge>
                          </Box>
                          <Button
                            size="compact-xs"
                            variant="light"
                            onClick={() => void handleOpenSmartModal(row)}
                          >
                            Наценка
                          </Button>
                        </Group>
                        <SimpleGrid cols={2} spacing={6} mt="xs">
                          <Text size="xs" c="dimmed">
                            Закупка: <b className="tabular-nums">{formatRub(row.cost)}</b>
                          </Text>
                          <Text size="xs">
                            Розница: <b className="tabular-nums">{formatRub(row.retail)}</b>
                          </Text>
                          <Text size="xs" c="dimmed">
                            Конкурент: <b className="tabular-nums">{formatRub(minComp)}</b>
                          </Text>
                          <Text size="xs" c="teal.8">
                            Рекоменд.: <b className="tabular-nums">{formatRub(row.recommended)}</b>
                          </Text>
                        </SimpleGrid>
                      </Paper>
                    );
                  })}
                </Stack>
              ) : (
                <ScrollArea>
                  <Table striped highlightOnHover withTableBorder verticalSpacing="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Техника</Table.Th>
                        <Table.Th>Закупка IPRO</Table.Th>
                        <Table.Th>Розница канала</Table.Th>
                        <Table.Th>Мин. конкурент</Table.Th>
                        <Table.Th>Рекомендация</Table.Th>
                        <Table.Th />
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {pagedSmartRows.map((row) => {
                        const minComp =
                          row.competitors.length > 0
                            ? Math.min(...row.competitors.map((c) => c.price))
                            : null;
                        const hasCustomRule = Boolean(
                          row.rule && smartQuery.data?.settings.rules?.[row.rule] !== undefined,
                        );
                        return (
                          <Table.Tr key={row.sku}>
                            <Table.Td>
                              <Text fw={600} size="sm">
                                {row.name}
                              </Text>
                              <Group gap={6} mt={2}>
                                <Text size="xs" c={row.fresh ? 'teal.7' : 'orange.7'}>
                                  {row.fresh ? 'Свежий прайс' : 'Требует подтверждения'}
                                </Text>
                                {hasCustomRule && (
                                  <Badge size="xs" color="indigo" variant="light">
                                    своя наценка
                                  </Badge>
                                )}
                              </Group>
                            </Table.Td>
                            <Table.Td className="tabular-nums">{formatRub(row.cost)}</Table.Td>
                            <Table.Td className="tabular-nums" fw={700}>
                              {formatRub(row.retail)}
                            </Table.Td>
                            <Table.Td className="tabular-nums">{formatRub(minComp)}</Table.Td>
                            <Table.Td className="tabular-nums" c="teal.8" fw={600}>
                              {formatRub(row.recommended)}
                            </Table.Td>
                            <Table.Td>
                              <Button
                                size="xs"
                                variant="default"
                                onClick={() => void handleOpenSmartModal(row)}
                              >
                                Изменить
                              </Button>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              )}

              <Group justify="space-between" align="center" pt="xs">
                <Text size="xs" c="dimmed" className="tabular-nums">
                  {filteredSmartRows.length > 0
                    ? `${smartPage * SMART_PAGE_SIZE + 1}–${Math.min((smartPage + 1) * SMART_PAGE_SIZE, filteredSmartRows.length)} из ${filteredSmartRows.length}`
                    : '0 поз.'}
                </Text>
                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    disabled={smartPage === 0}
                    onClick={() => setSmartPage((p) => Math.max(0, p - 1))}
                  >
                    Назад
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    disabled={(smartPage + 1) * SMART_PAGE_SIZE >= filteredSmartRows.length}
                    onClick={() => setSmartPage((p) => p + 1)}
                  >
                    Далее
                  </Button>
                </Group>
              </Group>
            </Stack>
          </Paper>

          {/* Сигналы резкого снижения закупки */}
          <Paper p="md" radius="md" style={cardStyle}>
            <Text fw={700} size="md" mb="xs">
              Снижение закупочных цен на 10% и более
            </Text>
            {(smartQuery.data?.alerts ?? []).length === 0 ? (
              <Text size="xs" c="dimmed">
                Резких снижений закупочных цен пока не зафиксировано.
              </Text>
            ) : (
              <Stack gap={6}>
                {(smartQuery.data?.alerts ?? []).slice(0, 20).map((al, idx) => (
                  <Group key={`${al.name}-${idx}`} justify="space-between">
                    <Text size="sm">{al.name}</Text>
                    <Badge color="teal" variant="light" className="tabular-nums">
                      {formatRub(al.was)} → {formatRub(al.now)}
                    </Badge>
                  </Group>
                ))}
              </Stack>
            )}
          </Paper>
        </Stack>
      )}

      {/* 4. ВКЛАДКА АНАЛИТИКА */}
      {activeTab === 'insights' && (
        <Stack gap="md">
          <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="sm">
            {[
              ['Запуск Trade-in', insightsQuery.data?.totals?.tradein_open ?? 0],
              ['Расчёты выкупа', insightsQuery.data?.totals?.tradein_result ?? 0],
              ['Заявки Trade-in', insightsQuery.data?.totals?.tradein_request ?? 0],
              ['Заявки заказа', insightsQuery.data?.totals?.order_request ?? 0],
              ['Выбор товара', insightsQuery.data?.totals?.order_result ?? 0],
              ['Точек истории', insightsQuery.data?.history_points ?? 0],
            ].map(([lbl, val]) => (
              <Paper key={String(lbl)} p="sm" radius="md" style={cardStyle}>
                <Text size="xs" c="dimmed" fw={600}>
                  {lbl}
                </Text>
                <Text fw={800} size="xl" mt={4} className="tabular-nums">
                  {insightsQuery.isLoading ? '…' : val}
                </Text>
              </Paper>
            ))}
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
            <Paper p="md" radius="md" style={cardStyle}>
              <Text fw={700} size="sm" mb="xs">
                Популярные модели в калькуляторе Trade-in (30 дней)
              </Text>
              {(insightsQuery.data?.models ?? []).length === 0 ? (
                <Text size="xs" c="dimmed">
                  Пока нет расчётов.
                </Text>
              ) : (
                <Stack gap={4}>
                  {(insightsQuery.data?.models ?? []).slice(0, 10).map((m) => (
                    <Group key={`${m.model}-${m.memory}`} justify="space-between">
                      <Text size="sm">
                        {m.model} {formatBotMemoryLabel(m.memory)}
                      </Text>
                      <Badge variant="light" color="indigo" className="tabular-nums">
                        {m.calculations} расч.
                      </Badge>
                    </Group>
                  ))}
                </Stack>
              )}
            </Paper>

            <Paper p="md" radius="md" style={cardStyle}>
              <Text fw={700} size="sm" mb="xs">
                Покрытие источников рынка Trade-in
              </Text>
              {tradeInForInsightsQuery.data ? (
                <Stack gap={4}>
                  {Object.entries(tradeInForInsightsQuery.data.sources).map(([srcId, srcName]) => {
                    const st = tradeInForInsightsQuery.data?.source_status?.[srcId];
                    return (
                      <Group key={srcId} justify="space-between">
                        <Text size="sm">{srcName}</Text>
                        <Badge
                          variant="light"
                          color={st?.error ? 'orange' : 'teal'}
                          className="tabular-nums"
                        >
                          {st?.count ?? 0} цен
                        </Badge>
                      </Group>
                    );
                  })}
                </Stack>
              ) : (
                <Text size="xs" c="dimmed">
                  Загрузка источников…
                </Text>
              )}
            </Paper>
          </SimpleGrid>

          <Paper p="md" radius="md" style={cardStyle}>
            <Stack gap="sm">
              <Text fw={700} size="md">
                Динамика рынка Б/У техники и спреда выкупа
              </Text>
              <SafeSelect
                label="Модель и память"
                searchable
                data={(tradeInForInsightsQuery.data?.rows ?? []).map((r) => ({
                  value: r.key,
                  label: `${r.model} / ${formatBotMemoryLabel(r.memory)}`,
                }))}
                value={selectedInsightModelKey}
                onChange={(v) => setSelectedInsightModelKey(v ?? '')}
              />

              {insightsHistoryQuery.data && (
                <Alert color="blue" variant="light">
                  <Text size="xs">
                    <b>{insightsHistoryQuery.data.liquidity_signal}</b> ·{' '}
                    {insightsHistoryQuery.data.coverage} · Расчётов за 30 дн.:{' '}
                    <b>{insightsHistoryQuery.data.calculations_30d}</b>, заявок:{' '}
                    <b>{insightsHistoryQuery.data.requests_30d}</b> · Спред розница/выкуп до расходов:{' '}
                    <b className="tabular-nums">
                      {formatRub(insightsHistoryQuery.data.potential_spread)}
                    </b>
                  </Text>
                </Alert>
              )}

              {(insightsHistoryQuery.data?.history ?? []).length > 0 && (
                <ScrollArea>
                  <Table striped withTableBorder verticalSpacing="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Дата среза</Table.Th>
                        <Table.Th>Розница Б/У</Table.Th>
                        <Table.Th>Референс выкупа</Table.Th>
                        <Table.Th>Оценка iCase</Table.Th>
                        <Table.Th>Источников</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {(insightsHistoryQuery.data?.history ?? []).slice(0, 20).map((h, idx) => (
                        <Table.Tr key={`${h.at}-${idx}`}>
                          <Table.Td className="tabular-nums">{formatMskDateTime(h.at)}</Table.Td>
                          <Table.Td className="tabular-nums">{formatRub(h.retail)}</Table.Td>
                          <Table.Td className="tabular-nums">{formatRub(h.buyback)}</Table.Td>
                          <Table.Td className="tabular-nums" fw={700}>
                            {formatRub(h.estimate)}
                          </Table.Td>
                          <Table.Td className="tabular-nums">
                            {h.sources} ({h.offers} предл.)
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              )}
            </Stack>
          </Paper>
        </Stack>
      )}

      {/* 5. ВКЛАДКА МАРКЕТИНГ */}
      {activeTab === 'marketing' && (
        <Stack gap="md">
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Реферальные ссылки
              </Text>
              <Text fw={800} size="xl" mt={4} className="tabular-nums">
                {marketingQuery.data?.stats.referral_links ?? 0}
              </Text>
            </Paper>
            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Переходы по приглашениям
              </Text>
              <Text fw={800} size="xl" mt={4} className="tabular-nums">
                {marketingQuery.data?.stats.referred ?? 0}
              </Text>
            </Paper>
            <Paper p="md" radius="md" style={cardStyle}>
              <Text size="xs" c="dimmed" fw={600}>
                Заявки по ссылкам
              </Text>
              <Text fw={800} size="xl" mt={4} c="teal.7" className="tabular-nums">
                {marketingQuery.data?.stats.referred_requests ?? 0}
              </Text>
            </Paper>
          </SimpleGrid>

          <Paper p="md" radius="md" style={cardStyle}>
            <Stack gap="sm">
              <Box>
                <Text fw={700} size="md">
                  Промокоды для заявок из Telegram-бота
                </Text>
                <Text size="xs" c="dimmed">
                  Скидка по промокоду применяется только при наличии запаса маржи выше защищённого минимума.
                </Text>
              </Box>

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                <TextInput
                  label="Код промокода"
                  placeholder="ICASE1000"
                  value={promoCodeInput}
                  onChange={(e) => setPromoCodeInput(e.currentTarget.value.toUpperCase())}
                />
                <SafeNumberInput
                  label="Скидка, ₽"
                  min={0}
                  max={100000}
                  step={100}
                  value={promoDiscountInput}
                  onChange={(v) => setPromoDiscountInput(typeof v === 'number' ? v : 0)}
                />
                <SafeNumberInput
                  label="Лимит использований"
                  min={1}
                  max={10000}
                  step={1}
                  value={promoLimitInput}
                  onChange={(v) => setPromoLimitInput(typeof v === 'number' ? v : 1)}
                />
              </SimpleGrid>

              <Group justify="space-between" align="center" wrap="wrap">
                <Switch
                  checked={promoEnabledInput}
                  onChange={(e) => setPromoEnabledInput(e.currentTarget.checked)}
                  color="teal"
                  label="Промокод активен"
                />
                <Button
                  color="blue"
                  leftSection={<Save size={15} />}
                  loading={saveMarketingMutation.isPending}
                  onClick={() => void handleSavePromoCode()}
                >
                  Добавить / обновить промокод
                </Button>
              </Group>

              <Divider color="#E2E8F0" />

              {Object.keys(marketingQuery.data?.settings.codes ?? {}).length === 0 ? (
                <Text size="xs" c="dimmed">
                  Активных промокодов пока нет.
                </Text>
              ) : (
                <Stack gap="xs">
                  {Object.entries(marketingQuery.data?.settings.codes ?? {}).map(([code, info]) => {
                    const uses =
                      marketingQuery.data?.stats.promos.find((p) => p.code === code)?.uses ?? 0;
                    return (
                      <Paper key={code} p="sm" radius="md" style={subtleCardStyle}>
                        <Group justify="space-between" align="center">
                          <Group gap="xs">
                            <Text fw={700} size="sm" className="mono-imei">
                              {code}
                            </Text>
                            <Badge color="blue" variant="light" className="tabular-nums">
                              −{formatRub(info.discount_rub)}
                            </Badge>
                            <Badge color={info.enabled ? 'teal' : 'gray'} variant="light">
                              {info.enabled ? 'Активен' : 'Отключён'}
                            </Badge>
                            <Text size="xs" c="dimmed" className="tabular-nums">
                              Использовано: {uses} / {info.limit}
                            </Text>
                          </Group>
                          <Button
                            size="compact-xs"
                            variant="default"
                            onClick={() => {
                              setPromoCodeInput(code);
                              setPromoDiscountInput(info.discount_rub);
                              setPromoLimitInput(info.limit);
                              setPromoEnabledInput(info.enabled);
                            }}
                          >
                            Изменить
                          </Button>
                        </Group>
                      </Paper>
                    );
                  })}
                </Stack>
              )}
            </Stack>
          </Paper>
        </Stack>
      )}

      {/* 6. ВКЛАДКА НАСТРОЙКИ ПРАЙСА */}
      {activeTab === 'settings' && (
        <Paper p="md" radius="md" style={cardStyle}>
          <Stack gap="md">
            <Group justify="space-between" align="center" wrap="wrap">
              <Box>
                <Text fw={700} size="md">
                  Основные правила наценки и расписание публикаций
                </Text>
                <Text size="xs" c="dimmed">
                  Формула расчёта защищённой цены прайса @iCase52 из оптовой закупки @ipro_apple77.
                </Text>
              </Box>
              {settingsDirty && (
                <Badge color="orange" variant="light">
                  Есть несохранённые изменения
                </Badge>
              )}
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
              <SafeNumberInput
                label="Доставка на единицу, ₽"
                min={0}
                max={50000}
                step={100}
                value={deliveryRub}
                onChange={(v) => {
                  setDeliveryRub(typeof v === 'number' ? v : 0);
                  setSettingsDirty(true);
                }}
              />
              <SafeNumberInput
                label="Минимальная прибыль, ₽"
                min={0}
                max={100000}
                step={100}
                value={minProfitRub}
                onChange={(v) => {
                  setMinProfitRub(typeof v === 'number' ? v : 0);
                  setSettingsDirty(true);
                }}
              />
              <SafeNumberInput
                label="Комиссия с продажи, %"
                min={0}
                max={30}
                step={0.1}
                decimalScale={1}
                value={feePercent}
                onChange={(v) => {
                  setFeePercent(typeof v === 'number' ? v : 0);
                  setSettingsDirty(true);
                }}
              />
              <SafeNumberInput
                label="Интервал проверки, минут"
                min={5}
                max={1440}
                step={5}
                value={intervalMinutes}
                onChange={(v) => {
                  setIntervalMinutes(typeof v === 'number' ? v : 15);
                  setSettingsDirty(true);
                }}
              />
            </SimpleGrid>

            <Divider color="#E2E8F0" label="Ступени базовой наценки по закупочной цене (%)" />

            <SimpleGrid cols={{ base: 1, xs: 2, md: 5 }} spacing="sm">
              {TG_BOT_PRICE_LEVELS.map((lvl, idx) => (
                <SafeNumberInput
                  key={lvl ?? 'above'}
                  label={
                    lvl === null
                      ? 'Свыше 100 000 ₽, %'
                      : `До ${lvl.toLocaleString('ru-RU')} ₽, %`
                  }
                  min={0}
                  max={100}
                  step={0.5}
                  decimalScale={1}
                  value={tierMarkups[idx] ?? 0}
                  onChange={(v) => {
                    const num = typeof v === 'number' ? v : 0;
                    setTierMarkups((prev) => prev.map((it, i) => (i === idx ? num : it)));
                    setSettingsDirty(true);
                  }}
                />
              ))}
            </SimpleGrid>

            <Switch
              checked={paused}
              onChange={(e) => {
                setPaused(e.currentTarget.checked);
                setSettingsDirty(true);
              }}
              color="orange"
              label="Приостановить автоматическое обновление прайсов в канале"
            />

            <Group justify="flex-end">
              <Button
                color="blue"
                leftSection={<Save size={16} />}
                loading={saveBotSettingsMutation.isPending}
                onClick={() => void handleSaveMainPricing()}
              >
                Сохранить настройки прайса
              </Button>
            </Group>
          </Stack>
        </Paper>
      )}

      {/* Модальное окно индивидуальной наценки модели / комплектации */}
      <SafeModal
        opened={Boolean(editingSmartRow)}
        onClose={() => setEditingSmartRow(null)}
        title={editingSmartRow?.name || 'Индивидуальная наценка'}
        size="lg"
      >
        {editingSmartRow && (
          <Stack gap="md">
            <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
              {[
                ['Закупка IPRO', editingSmartRow.cost],
                ['Защищённый минимум', editingSmartRow.floor],
                ['Текущая розница', editingSmartRow.retail],
                ['Рекомендация', editingSmartRow.recommended],
              ].map(([lbl, val]) => (
                <Paper key={String(lbl)} p="xs" radius="md" style={subtleCardStyle}>
                  <Text size="xs" c="dimmed">
                    {lbl}
                  </Text>
                  <Text fw={700} size="sm" className="tabular-nums" mt={2}>
                    {formatRub(val as number | null)}
                  </Text>
                </Paper>
              ))}
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <SafeSelect
                label="Область действия правила"
                data={[
                  { value: editingSmartRow.rules[0], label: 'Только эта комплектация' },
                  { value: editingSmartRow.rules[1], label: 'Вся модель целиком' },
                  { value: editingSmartRow.rules[2], label: 'Весь бренд' },
                ]}
                value={ruleScopeKey}
                onChange={(v) => {
                  const nextKey = v ?? editingSmartRow.rules[0];
                  setRuleScopeKey(nextKey);
                  const savedVal = smartQuery.data?.settings.rules?.[nextKey];
                  setRuleMarkupPct(savedVal !== undefined ? savedVal : '');
                }}
              />
              <SafeNumberInput
                label="Индивидуальная наценка, %"
                placeholder="По общей шкале"
                min={0}
                max={100}
                step={0.5}
                decimalScale={1}
                value={ruleMarkupPct}
                onChange={(v) => setRuleMarkupPct(typeof v === 'number' ? v : '')}
              />
            </SimpleGrid>

            <Group justify="space-between">
              <Button
                variant="subtle"
                color="gray"
                loading={saveSmartMutation.isPending}
                onClick={() => void handleSaveIndividualRule(true)}
              >
                Сбросить правило
              </Button>
              <Button
                color="blue"
                leftSection={<CheckCircle2 size={15} />}
                loading={saveSmartMutation.isPending}
                onClick={() => void handleSaveIndividualRule(false)}
              >
                Сохранить наценку
              </Button>
            </Group>

            <Divider color="#E2E8F0" label="Предложения конкурентов" />
            {editingSmartRow.competitors.length === 0 ? (
              <Text size="xs" c="dimmed">
                Точных совпадений у конкурентов не найдено.
              </Text>
            ) : (
              <Stack gap={4}>
                {editingSmartRow.competitors.map((c, idx) => (
                  <Group key={`${c.shop}-${idx}`} justify="space-between">
                    <Text size="sm">{c.shop}</Text>
                    <Group gap="xs">
                      <Text size="sm" fw={700} className="tabular-nums">
                        {formatRub(c.price)}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {formatMskDateTime(c.checked_at)}
                      </Text>
                    </Group>
                  </Group>
                ))}
              </Stack>
            )}

            <Divider color="#E2E8F0" label="История цены позиции" />
            {loadingSmartHistory ? (
              <Loader size="xs" />
            ) : (smartHistory?.history ?? []).length === 0 ? (
              <Text size="xs" c="dimmed">
                История изменений пока не накоплена.
              </Text>
            ) : (
              <Stack gap={4}>
                {(smartHistory?.history ?? []).slice(0, 10).map((h, idx) => (
                  <Group key={`${h.at}-${idx}`} justify="space-between">
                    <Text size="xs" c="dimmed" className="tabular-nums">
                      {formatMskDateTime(h.at)}
                    </Text>
                    <Text size="xs" className="tabular-nums">
                      Закупка {formatRub(h.cost)} → Розница <b>{formatRub(h.retail)}</b>
                    </Text>
                  </Group>
                ))}
              </Stack>
            )}
          </Stack>
        )}
      </SafeModal>
    </Stack>
  );
}

export default TelegramBotPage;
