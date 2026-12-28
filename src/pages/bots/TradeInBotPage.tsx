import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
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
  AlertCircle,
  Bot,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  RefreshCw,
  Repeat,
  RotateCcw,
  Save,
  Search,
  Sliders,
  Smartphone,
} from 'lucide-react';
import {
  formatBotMemoryLabel,
  formatMskDateTime,
  isTelegramPriceBotUnavailableError,
  useSaveTgAdvancedSettings,
  useSaveTgTradeInSettings,
  useTgAdvancedStatus,
  useTgTradeInStatus,
  useTriggerTgTradeInRefresh,
  type TgTradeInRow,
  type TgTradeInRules,
} from '../../api/telegramPriceBot';
import type { StaffProfile } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  HorizontalPillBar,
  SafeNumberInput,
  SafeSelect,
  type HorizontalPillItem,
} from '../../core/ui';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney } from '../../utils/format';

export type TradeInBotTabKey = 'models' | 'rules' | 'sources' | 'advanced';

export interface TradeInBotPageProps {
  staff: StaffProfile;
  onOpenTelegramBot?: () => void;
}

const TRADEIN_KIND_LABELS: Readonly<Record<string, string>> = {
  retail_catalog: 'Розничная цена Б/У',
  buyback_reference: 'Прайс выкупа',
  manual: 'Ручная цена',
};

const MODELS_PAGE_SIZE = 20;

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

export function TradeInBotPage({ staff, onOpenTelegramBot }: TradeInBotPageProps) {
  const perms = usePermissions(staff);
  const { isMobile } = useResponsive();
  const isOwner = perms.isOwner;

  const [activeTab, setActiveTab] = useState<TradeInBotTabKey>('models');

  const tradeInQuery = useTgTradeInStatus(isOwner);
  const advancedQuery = useTgAdvancedStatus(isOwner && activeTab === 'advanced');

  const saveTradeInMutation = useSaveTgTradeInSettings();
  const refreshSourcesMutation = useTriggerTgTradeInRefresh();
  const saveAdvancedMutation = useSaveTgAdvancedSettings();

  // Фильтры таблицы моделей
  const [searchQuery, setSearchQuery] = useState('');
  const [generationFilter, setGenerationFilter] = useState('');
  const [modeFilter, setModeFilter] = useState('');
  const [page, setPage] = useState(0);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [manualDrafts, setManualDrafts] = useState<Record<string, number | ''>>({});

  // Форма правил оценки выкупа
  const [rulesDraft, setRulesDraft] = useState<TgTradeInRules>(DEFAULT_RULES);
  const [rulesDirty, setRulesDirty] = useState(false);

  // Индивидуальные условия моделей
  const [selectedAdvModel, setSelectedAdvModel] = useState('');
  const [advPercent, setAdvPercent] = useState<number | ''>('');
  const [advBatteryReserve, setAdvBatteryReserve] = useState<number | ''>('');
  const [advRepairReserve, setAdvRepairReserve] = useState<number | ''>('');

  useEffect(() => {
    const incomingRules = tradeInQuery.data?.settings?.rules;
    if (!incomingRules || rulesDirty) return;
    setRulesDraft({ ...DEFAULT_RULES, ...incomingRules });
  }, [tradeInQuery.data?.settings?.rules, rulesDirty]);

  useEffect(() => {
    const adv = advancedQuery.data;
    if (!adv || adv.models.length === 0) return;
    const targetModel =
      selectedAdvModel && adv.models.includes(selectedAdvModel)
        ? selectedAdvModel
        : adv.models[0];
    if (targetModel !== selectedAdvModel) {
      setSelectedAdvModel(targetModel);
    }
    setAdvPercent(adv.settings.model_percent?.[targetModel] ?? '');
    setAdvBatteryReserve(adv.settings.battery_cost?.[targetModel] ?? '');
    setAdvRepairReserve(adv.settings.repair_cost?.[targetModel] ?? '');
  }, [advancedQuery.data, selectedAdvModel]);

  const data = tradeInQuery.data;

  const coveredCount = useMemo(
    () => (data?.rows ?? []).filter((r) => r.automatic !== null).length,
    [data?.rows],
  );

  const activeSourcesCount = useMemo(
    () =>
      Object.values(data?.source_status ?? {}).filter((s) => Number(s?.count ?? 0) > 0).length,
    [data?.source_status],
  );

  const manualOverridesCount = useMemo(
    () => Object.keys(data?.settings?.overrides ?? {}).length,
    [data?.settings?.overrides],
  );

  const generationOptions = useMemo(() => {
    const opts = [{ value: '', label: 'Все поколения' }];
    for (let g = 18; g >= 11; g -= 1) {
      opts.push({ value: String(g), label: `iPhone ${g}` });
    }
    return opts;
  }, []);

  const filteredRows = useMemo(() => {
    const rows = data?.rows ?? [];
    const words = searchQuery
      .toLowerCase()
      .trim()
      .replace(/,/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

    return rows.filter((r) => {
      if (generationFilter && String(r.generation) !== generationFilter) return false;
      if (modeFilter === 'manual' && r.manual === null) return false;
      if (modeFilter === 'missing' && r.effective !== null) return false;
      if (words.length > 0) {
        const hay = `${r.model} ${formatBotMemoryLabel(r.memory)} ${r.memory}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) return false;
      }
      return true;
    });
  }, [data?.rows, searchQuery, generationFilter, modeFilter]);

  const pagedRows = useMemo(() => {
    const maxPage = Math.max(0, Math.ceil(filteredRows.length / MODELS_PAGE_SIZE) - 1);
    const safePage = Math.min(page, maxPage);
    return filteredRows.slice(safePage * MODELS_PAGE_SIZE, (safePage + 1) * MODELS_PAGE_SIZE);
  }, [filteredRows, page]);

  const pillItems: HorizontalPillItem[] = useMemo(
    () => [
      {
        value: 'models',
        label: 'Цены по моделям',
        icon: <Smartphone size={14} />,
        count: data?.rows?.length ?? null,
      },
      {
        value: 'rules',
        label: 'Правила оценки выкупа',
        icon: <Sliders size={14} />,
      },
      {
        value: 'sources',
        label: 'Источники рынка',
        icon: <Database size={14} />,
        count: activeSourcesCount > 0 ? activeSourcesCount : null,
      },
      {
        value: 'advanced',
        label: 'Индивидуальные условия',
        icon: <Bot size={14} />,
      },
    ],
    [data?.rows?.length, activeSourcesCount],
  );

  if (!isOwner) {
    return (
      <Alert color="orange" title="Доступ только для владельца" icon={<AlertCircle size={18} />}>
        Настройка калькулятора выкупа Trade-in в Telegram-боте доступна исключительно владельцу CRM.
      </Alert>
    );
  }

  const isUnavailable = isTelegramPriceBotUnavailableError(tradeInQuery.error);
  const isEnabled = Boolean(data?.settings?.rules?.enabled ?? rulesDraft.enabled);

  const handleSaveManualPrice = async (row: TgTradeInRow, manualVal: number | null) => {
    if (!data) return;
    if (rulesDirty) {
      notifications.show({
        color: 'orange',
        title: 'Сначала сохраните правила выкупа',
        message: 'Во вкладке «Правила оценки выкупа» есть несохранённые изменения.',
      });
      return;
    }
    const nextOverrides = { ...data.settings.overrides };
    if (manualVal === null) {
      delete nextOverrides[row.key];
    } else {
      nextOverrides[row.key] = Math.max(500, Math.min(500_000, Math.round(manualVal)));
    }
    try {
      await saveTradeInMutation.mutateAsync({
        ...data.settings,
        overrides: nextOverrides,
      });
      setManualDrafts((prev) => {
        const copy = { ...prev };
        delete copy[row.key];
        return copy;
      });
      notifications.show({
        color: 'teal',
        title: manualVal === null ? 'Возвращена автооценка' : 'Ручная цена выкупа сохранена',
        message: `${row.model} ${formatBotMemoryLabel(row.memory)} обновлена в боте.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить цену',
        message: err instanceof Error ? err.message : 'Проверьте соединение с сервером',
      });
    }
  };

  const handleSaveRules = async () => {
    if (!data) return;
    try {
      await saveTradeInMutation.mutateAsync({
        ...data.settings,
        rules: rulesDraft,
      });
      setRulesDirty(false);
      notifications.show({
        color: 'teal',
        title: 'Правила оценки Trade-in сохранены',
        message: 'Новые коэффициенты выкупа и поправки уже действуют в Telegram-калькуляторе.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения правил',
        message: err instanceof Error ? err.message : 'Повторите попытку',
      });
    }
  };

  const handleSaveAdvancedModel = async () => {
    if (!advancedQuery.data || !selectedAdvModel) return;
    const next = {
      model_percent: { ...advancedQuery.data.settings.model_percent },
      battery_cost: { ...advancedQuery.data.settings.battery_cost },
      repair_cost: { ...advancedQuery.data.settings.repair_cost },
    };
    if (advPercent === '') delete next.model_percent[selectedAdvModel];
    else next.model_percent[selectedAdvModel] = Number(advPercent);

    if (advBatteryReserve === '') delete next.battery_cost[selectedAdvModel];
    else next.battery_cost[selectedAdvModel] = Math.round(Number(advBatteryReserve));

    if (advRepairReserve === '') delete next.repair_cost[selectedAdvModel];
    else next.repair_cost[selectedAdvModel] = Math.round(Number(advRepairReserve));

    try {
      await saveAdvancedMutation.mutateAsync(next);
      notifications.show({
        color: 'teal',
        title: `Условия для ${selectedAdvModel} сохранены`,
        message: 'Индивидуальные резервы и процент выкупа применены.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить условия модели',
        message: err instanceof Error ? err.message : 'Проверьте связь с сервером',
      });
    }
  };

  const renderRowSourcesBreakdown = (row: TgTradeInRow) => {
    const sourcesMap = data?.sources ?? {};
    return (
      <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="xs">
        {Object.entries(sourcesMap).map(([srcKey, srcLabel]) => {
          const offers = (row.sources?.[srcKey] ?? []).slice().sort((a, b) => a.price - b.price);
          return (
            <Paper key={srcKey} p="xs" radius="md" style={cardStyle}>
              <Group justify="space-between" align="center" mb={4}>
                <Text fw={700} size="xs">
                  {srcLabel}
                </Text>
                <Badge
                  size="xs"
                  variant="light"
                  color={offers.length > 0 ? 'teal' : 'gray'}
                  className="tabular-nums"
                >
                  {offers.length > 0 ? `${offers.length} цен` : 'Нет данных'}
                </Badge>
              </Group>
              {offers.length > 0 && (
                <Stack gap={4}>
                  {offers.slice(0, 4).map((off, idx) => (
                    <Box
                      key={`${srcKey}-${idx}`}
                      style={{
                        borderTop: idx > 0 ? '1px solid #F1F5F9' : undefined,
                        paddingTop: idx > 0 ? 4 : 0,
                      }}
                    >
                      <Text fw={700} size="xs" className="tabular-nums">
                        {formatRub(off.price)}
                      </Text>
                      <Text size="xs" c="dimmed" style={{ fontSize: 11 }}>
                        {TRADEIN_KIND_LABELS[off.kind] || off.kind}
                        {off.sim && off.sim !== 'unspecified' ? ` · ${off.sim}` : ''}
                        {off.battery != null ? ` · АКБ ${off.battery}%` : ''}
                        {off.good_price ? ` · Хорошее: ${formatRub(off.good_price)}` : ''}
                        {off.fresh === false ? ' · устарела' : ''}
                        {' · '}
                        {formatMskDateTime(off.checked_at)}
                      </Text>
                    </Box>
                  ))}
                </Stack>
              )}
            </Paper>
          );
        })}
      </SimpleGrid>
    );
  };

  return (
    <Stack gap="md" data-testid="tradein-bot-page">
      {/* Шапка раздела */}
      <Paper p="md" radius="md" style={cardStyle}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Group gap="sm" align="center" wrap="wrap">
            <ThemeIcon size={40} radius="md" variant="light" color="indigo">
              <Repeat size={20} />
            </ThemeIcon>
            <Box>
              <Group gap="xs" align="center" wrap="wrap">
                <Title order={3} style={{ fontSize: 20 }}>
                  Trade-in · бот (оценка выкупа и правила)
                </Title>
                {data && (
                  <Badge color={isEnabled ? 'teal' : 'orange'} variant="light" size="md">
                    {isEnabled ? 'Калькулятор активен' : 'На паузе'}
                  </Badge>
                )}
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Автоматический расчёт выкупных цен Б/У iPhone по 9 рыночным источникам с защитой минимальной прибыли, резервами на АКБ/ремонт и ручными ценами.
              </Text>
            </Box>
          </Group>

          <Group gap="xs" wrap="wrap">
            {onOpenTelegramBot && (
              <Button variant="light" color="blue" size="sm" onClick={onOpenTelegramBot}>
                Прайс и заявки
              </Button>
            )}
            <Button
              variant="light"
              color="teal"
              size="sm"
              leftSection={<RefreshCw size={15} />}
              loading={refreshSourcesMutation.isPending || Boolean(data?.refreshing)}
              disabled={isUnavailable}
              onClick={async () => {
                try {
                  await refreshSourcesMutation.mutateAsync();
                  notifications.show({
                    color: 'teal',
                    title: 'Обновление источников запущено',
                    message: 'Свежие цены Б/У рынка и прайсов выкупа подтянутся в течение минуты.',
                  });
                } catch (err) {
                  notifications.show({
                    color: 'red',
                    title: 'Ошибка запуска обновления',
                    message: err instanceof Error ? err.message : 'Повторите позже',
                  });
                }
              }}
            >
              Обновить источники
            </Button>
            <Button
              component="a"
              href="https://t.me/iCase52PriceBot?start=tradein"
              target="_blank"
              rel="noopener noreferrer"
              variant="default"
              size="sm"
              rightSection={<ExternalLink size={14} />}
            >
              Открыть калькулятор
            </Button>
          </Group>
        </Group>
      </Paper>

      {/* KPI-карточки */}
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        <Paper p="md" radius="md" style={cardStyle}>
          <Text size="xs" c="dimmed" fw={600}>
            Автооценки моделей
          </Text>
          <Text fw={800} size="xl" mt={4} className="tabular-nums">
            {tradeInQuery.isLoading ? '…' : data ? `${coveredCount} / ${data.rows.length}` : '—'}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            Отличное сост., АКБ 95–100%
          </Text>
        </Paper>

        <Paper p="md" radius="md" style={cardStyle}>
          <Text size="xs" c="dimmed" fw={600}>
            Активных источников
          </Text>
          <Text fw={800} size="xl" mt={4} c="teal.7" className="tabular-nums">
            {tradeInQuery.isLoading ? '…' : data ? activeSourcesCount : '—'}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            Обход каждые 6 часов (свежесть 24ч)
          </Text>
        </Paper>

        <Paper p="md" radius="md" style={cardStyle}>
          <Text size="xs" c="dimmed" fw={600}>
            Ручных цен
          </Text>
          <Text fw={800} size="xl" mt={4} className="tabular-nums">
            {tradeInQuery.isLoading ? '…' : data ? manualOverridesCount : '—'}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            Приоритет над автоматикой
          </Text>
        </Paper>

        <Paper p="md" radius="md" style={cardStyle}>
          <Text size="xs" c="dimmed" fw={600}>
            Статус выкупа
          </Text>
          <Text fw={800} size="xl" mt={4} c={isEnabled ? 'teal.7' : 'orange.7'}>
            {tradeInQuery.isLoading ? '…' : isEnabled ? 'Включён' : 'Пауза'}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            Мин. прибыль: {formatRub(data?.settings?.rules?.min_profit_rub ?? rulesDraft.min_profit_rub)}
          </Text>
        </Paper>
      </SimpleGrid>

      <HorizontalPillBar
        items={pillItems}
        value={activeTab}
        onChange={(next) => setActiveTab(next as TradeInBotTabKey)}
        accent="blue"
        ariaLabel="Разделы управления Trade-in ботом"
        data-testid="tradein-bot-tabs"
      />

      {isUnavailable ? (
        <Alert color="blue" variant="light" title="Локальный стенд / автономный режим" icon={<Bot size={18} />}>
          Калькулятор выкупа <code>/telegram-price-bot/api/tradein/*</code> работает на боевом сервере <code>crm.icase-dzr.ru</code> и автоматически загружает матрицу из 104 моделей и 9 источников при входе владельца.
        </Alert>
      ) : tradeInQuery.isError ? (
        <Alert color="red" variant="light" title="Не удалось загрузить матрицу Trade-in" icon={<AlertCircle size={18} />}>
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Text size="sm">
              {tradeInQuery.error instanceof Error
                ? tradeInQuery.error.message
                : 'Ошибка соединения с сервисом Trade-in бота.'}
            </Text>
            <Button size="xs" variant="light" color="red" onClick={() => void tradeInQuery.refetch()}>
              Повторить загрузку
            </Button>
          </Group>
        </Alert>
      ) : null}

      {/* 1. ЦЕНЫ ПО МОДЕЛЯМ */}
      {activeTab === 'models' && (
        <Paper p="md" radius="md" style={cardStyle}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Box>
                <Text fw={700} size="md">
                  Матрица выкупных цен по моделям
                </Text>
                <Text size="xs" c="dimmed">
                  Базовая оценка рассчитана для отличного состояния (АКБ 95–100%, без ремонта). Ручная цена перекрывает автоматику до сброса.
                </Text>
              </Box>
              <Badge variant="light" color="indigo" className="tabular-nums">
                {filteredRows.length} поз.
              </Badge>
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <TextInput
                placeholder="Поиск: iPhone 15 Pro 256…"
                leftSection={<Search size={15} />}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.currentTarget.value);
                  setPage(0);
                }}
              />
              <SafeSelect
                aria-label="Поколение iPhone"
                data={generationOptions}
                value={generationFilter}
                onChange={(v) => {
                  setGenerationFilter(v ?? '');
                  setPage(0);
                }}
              />
              <SafeSelect
                aria-label="Режим цены"
                data={[
                  { value: '', label: 'Все позиции' },
                  { value: 'manual', label: 'Только ручные цены' },
                  { value: 'missing', label: 'Без автооценки' },
                ]}
                value={modeFilter}
                onChange={(v) => {
                  setModeFilter(v ?? '');
                  setPage(0);
                }}
              />
            </SimpleGrid>

            {tradeInQuery.isLoading ? (
              <Group justify="center" py="lg">
                <Loader size="sm" />
              </Group>
            ) : pagedRows.length === 0 ? (
              <Text size="sm" c="dimmed" ta="center" py="md">
                Нет моделей, подходящих под выбранный фильтр.
              </Text>
            ) : isMobile ? (
              <Stack gap="xs">
                {pagedRows.map((row) => {
                  const draftVal =
                    manualDrafts[row.key] !== undefined
                      ? manualDrafts[row.key]
                      : (row.manual ?? '');
                  const isExp = Boolean(expandedKeys[row.key]);
                  return (
                    <Paper key={row.key} p="sm" radius="md" style={subtleCardStyle}>
                      <Group justify="space-between" align="flex-start">
                        <Box>
                          <Text fw={700} size="sm">
                            {row.model}
                          </Text>
                          <Badge size="xs" variant="outline" color="gray" mt={2}>
                            {formatBotMemoryLabel(row.memory)}
                          </Badge>
                        </Box>
                        <Box ta="right">
                          <Text fw={800} size="md" c="indigo.7" className="tabular-nums">
                            {formatRub(row.effective)}
                          </Text>
                          <Text size="xs" c="dimmed" className="tabular-nums">
                            Авто: {formatRub(row.automatic)}
                          </Text>
                        </Box>
                      </Group>

                      <Group gap="xs" mt="xs" align="flex-end">
                        <SafeNumberInput
                          aria-label={`Ручная цена ${row.model}`}
                          placeholder="Авторасчёт"
                          min={500}
                          max={500000}
                          value={draftVal}
                          onChange={(v) =>
                            setManualDrafts((prev) => ({
                              ...prev,
                              [row.key]: typeof v === 'number' ? v : '',
                            }))
                          }
                          style={{ flex: 1 }}
                        />
                        <Button
                          size="xs"
                          color="blue"
                          disabled={draftVal === ''}
                          loading={saveTradeInMutation.isPending}
                          onClick={() =>
                            typeof draftVal === 'number' && void handleSaveManualPrice(row, draftVal)
                          }
                        >
                          ОК
                        </Button>
                        {row.manual !== null && (
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => void handleSaveManualPrice(row, null)}
                          >
                            Сброс
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="light"
                          onClick={() =>
                            setExpandedKeys((prev) => ({ ...prev, [row.key]: !isExp }))
                          }
                        >
                          {isExp ? 'Скрыть' : 'Источники'}
                        </Button>
                      </Group>

                      {isExp && <Box mt="xs">{renderRowSourcesBreakdown(row)}</Box>}
                    </Paper>
                  );
                })}
              </Stack>
            ) : (
              <ScrollArea>
                <Table striped highlightOnHover withTableBorder verticalSpacing="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Модель / память</Table.Th>
                      <Table.Th>Автооценка</Table.Th>
                      <Table.Th>Цена в боте</Table.Th>
                      <Table.Th style={{ width: 170 }}>Ручная цена, ₽</Table.Th>
                      <Table.Th>Действия</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {pagedRows.map((row) => {
                      const draftVal =
                        manualDrafts[row.key] !== undefined
                          ? manualDrafts[row.key]
                          : (row.manual ?? '');
                      const isExp = Boolean(expandedKeys[row.key]);
                      return (
                        <Fragment key={row.key}>
                          <Table.Tr>
                            <Table.Td>
                              <Text fw={700} size="sm">
                                {row.model}
                              </Text>
                              <Text size="xs" c="dimmed">
                                {formatBotMemoryLabel(row.memory)}
                              </Text>
                            </Table.Td>
                            <Table.Td className="tabular-nums">{formatRub(row.automatic)}</Table.Td>
                            <Table.Td>
                              <Text fw={800} size="sm" className="tabular-nums">
                                {formatRub(row.effective)}
                              </Text>
                              <Text size="xs" c={row.manual !== null ? 'indigo.7' : 'dimmed'}>
                                {row.effective != null
                                  ? TRADEIN_KIND_LABELS[row.kind || ''] || 'Автооценка'
                                  : 'Оценка менеджером'}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <SafeNumberInput
                                size="xs"
                                placeholder="Авто"
                                min={500}
                                max={500000}
                                step={500}
                                value={draftVal}
                                onChange={(v) =>
                                  setManualDrafts((prev) => ({
                                    ...prev,
                                    [row.key]: typeof v === 'number' ? v : '',
                                  }))
                                }
                              />
                            </Table.Td>
                            <Table.Td>
                              <Group gap={6} wrap="nowrap">
                                <Button
                                  size="xs"
                                  color="blue"
                                  disabled={draftVal === ''}
                                  loading={saveTradeInMutation.isPending}
                                  onClick={() =>
                                    typeof draftVal === 'number' &&
                                    void handleSaveManualPrice(row, draftVal)
                                  }
                                >
                                  Сохранить
                                </Button>
                                <Button
                                  size="xs"
                                  variant="default"
                                  disabled={row.manual === null}
                                  onClick={() => void handleSaveManualPrice(row, null)}
                                  leftSection={<RotateCcw size={12} />}
                                >
                                  Сброс
                                </Button>
                                <Button
                                  size="xs"
                                  variant="light"
                                  color="gray"
                                  rightSection={
                                    isExp ? <ChevronUp size={13} /> : <ChevronDown size={13} />
                                  }
                                  onClick={() =>
                                    setExpandedKeys((prev) => ({ ...prev, [row.key]: !isExp }))
                                  }
                                >
                                  Источники
                                </Button>
                              </Group>
                            </Table.Td>
                          </Table.Tr>
                          {isExp && (
                            <Table.Tr style={{ backgroundColor: '#F8FAFC' }}>
                              <Table.Td colSpan={5} p="sm">
                                {renderRowSourcesBreakdown(row)}
                              </Table.Td>
                            </Table.Tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            )}

            <Group justify="space-between" align="center" pt="xs">
              <Text size="xs" c="dimmed" className="tabular-nums">
                {filteredRows.length > 0
                  ? `${page * MODELS_PAGE_SIZE + 1}–${Math.min((page + 1) * MODELS_PAGE_SIZE, filteredRows.length)} из ${filteredRows.length}`
                  : '0 поз.'}
              </Text>
              <Group gap="xs">
                <Button
                  size="xs"
                  variant="default"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  Назад
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  disabled={(page + 1) * MODELS_PAGE_SIZE >= filteredRows.length}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Далее
                </Button>
              </Group>
            </Group>
          </Stack>
        </Paper>
      )}

      {/* 2. ПРАВИЛА ОЦЕНКИ ВЫКУПА */}
      {activeTab === 'rules' && (
        <Paper p="md" radius="md" style={cardStyle}>
          <Stack gap="md">
            <Group justify="space-between" align="center" wrap="wrap">
              <Box>
                <Text fw={700} size="md">
                  Формулы и поправки оценки выкупа Б/У устройств
                </Text>
                <Text size="xs" c="dimmed">
                  Применяются мгновенно в Telegram-калькуляторе и никогда не превышают текущую розничную цену iCase.
                </Text>
              </Box>
              {rulesDirty && (
                <Badge color="orange" variant="light">
                  Есть несохранённые изменения
                </Badge>
              )}
            </Group>

            <Switch
              checked={rulesDraft.enabled}
              onChange={(e) => {
                setRulesDraft((prev) => ({ ...prev, enabled: e.currentTarget.checked }));
                setRulesDirty(true);
              }}
              color="teal"
              label="Автоматическая оценка и ручные цены выкупа включены в боте"
            />

            <Divider color="#E2E8F0" label="1. Расчёт от розничных цен Б/У рынка" />
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <SafeNumberInput
                label="Процент выкупа от розницы Б/У, %"
                min={0}
                max={100}
                step={0.5}
                decimalScale={1}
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
                label="Минимальная прибыль, ₽"
                min={0}
                max={100000}
                step={500}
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
                label="Страховой резерв, ₽"
                min={0}
                max={100000}
                step={500}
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

            <Divider color="#E2E8F0" label="2. Расчёт от прайсов выкупа Trade-in конкурентов" />
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <SafeNumberInput
                label="Процент выкупа (2+ источника), %"
                min={0}
                max={100}
                step={0.5}
                decimalScale={1}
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
                label="Процент выкупа (1 источник), %"
                min={0}
                max={100}
                step={0.5}
                decimalScale={1}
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
                label="Резерв к прайсу выкупа, ₽"
                min={0}
                max={100000}
                step={500}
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

            <Divider color="#E2E8F0" label="3. Скидки на состояние и износ АКБ" />
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <SafeNumberInput
                label="Хорошее состояние (от розницы), −%"
                min={0}
                max={100}
                step={0.5}
                decimalScale={1}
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
                label="Хорошее состояние (от прайса выкупа), −%"
                min={0}
                max={100}
                step={0.5}
                decimalScale={1}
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
                label="Ёмкость АКБ 85–89%, −%"
                min={0}
                max={100}
                step={0.5}
                decimalScale={1}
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

            <Text size="xs" c="dimmed">
              При ремонте, видимых дефектах или ёмкости АКБ ниже 85% бот автоматически переводит заявку на живую диагностику мастера.
            </Text>

            <Group justify="flex-end">
              <Button
                color="blue"
                leftSection={<Save size={16} />}
                loading={saveTradeInMutation.isPending}
                onClick={() => void handleSaveRules()}
              >
                Сохранить правила оценки
              </Button>
            </Group>
          </Stack>
        </Paper>
      )}

      {/* 3. ИСТОЧНИКИ РЫНКА */}
      {activeTab === 'sources' && (
        <Paper p="md" radius="md" style={cardStyle}>
          <Stack gap="md">
            <Group justify="space-between" align="center" wrap="wrap">
              <Box>
                <Text fw={700} size="md">
                  Подключённые источники рынка Б/У и прайсов Trade-in
                </Text>
                <Text size="xs" c="dimmed">
                  Автоматический обход каждые 6 часов. Котировки старше 24 часов исключаются из расчёта.
                </Text>
              </Box>
              <Button
                size="xs"
                variant="light"
                color="teal"
                leftSection={<RefreshCw size={14} />}
                loading={refreshSourcesMutation.isPending || Boolean(data?.refreshing)}
                onClick={() => void refreshSourcesMutation.mutateAsync()}
              >
                Обновить сейчас
              </Button>
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
              {Object.entries(data?.sources ?? {}).map(([srcKey, srcName]) => {
                const st = data?.source_status?.[srcKey];
                const lastChecked =
                  st?.checked_at ||
                  Object.values(st?.pages ?? {})
                    .map((p) => p.checked_at)
                    .filter(Boolean)
                    .sort()
                    .at(-1);
                const hasError = Boolean(st?.error);
                const count = Number(st?.count ?? 0);

                return (
                  <Paper key={srcKey} p="sm" radius="md" style={subtleCardStyle}>
                    <Group justify="space-between" align="center">
                      <Text fw={700} size="sm">
                        {srcName}
                      </Text>
                      <Badge
                        size="sm"
                        variant="light"
                        color={hasError ? 'red' : count > 0 ? 'teal' : 'gray'}
                      >
                        {hasError ? 'Сбой' : count > 0 ? 'Доступен' : 'Нет данных'}
                      </Badge>
                    </Group>
                    <Group justify="space-between" mt="xs">
                      <Text size="xs" fw={600} className="tabular-nums">
                        {count} цен
                      </Text>
                      <Text size="xs" c="dimmed" className="tabular-nums">
                        {formatMskDateTime(lastChecked)}
                      </Text>
                    </Group>
                  </Paper>
                );
              })}
            </SimpleGrid>
          </Stack>
        </Paper>
      )}

      {/* 4. ИНДИВИДУАЛЬНЫЕ УСЛОВИЯ МОДЕЛЕЙ */}
      {activeTab === 'advanced' && (
        <Paper p="md" radius="md" style={cardStyle}>
          <Stack gap="md">
            <Box>
              <Text fw={700} size="md">
                Индивидуальные коэффициенты и резервы по моделям
              </Text>
              <Text size="xs" c="dimmed">
                Позволяет задать особый процент выкупа или фиксированный вычет на замену аккумулятора (&lt; 85%) и предыдущий ремонт для конкретной линейки iPhone. Пустые поля оставляют общую формулу.
              </Text>
            </Box>

            <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
              <SafeSelect
                label="Модель iPhone"
                searchable
                data={(advancedQuery.data?.models ?? []).map((m) => ({ value: m, label: m }))}
                value={selectedAdvModel}
                onChange={(v) => setSelectedAdvModel(v ?? '')}
              />
              <SafeNumberInput
                label="Процент выкупа от рынка, %"
                placeholder="Общий процент"
                min={0}
                max={100}
                step={0.5}
                decimalScale={1}
                value={advPercent}
                onChange={(v) => setAdvPercent(typeof v === 'number' ? v : '')}
              />
              <SafeNumberInput
                label="Вычет на АКБ < 85%, ₽"
                placeholder="Оценка менеджера"
                min={0}
                max={100000}
                step={500}
                value={advBatteryReserve}
                onChange={(v) => setAdvBatteryReserve(typeof v === 'number' ? v : '')}
              />
              <SafeNumberInput
                label="Вычет за прошлый ремонт, ₽"
                placeholder="Оценка менеджера"
                min={0}
                max={100000}
                step={500}
                value={advRepairReserve}
                onChange={(v) => setAdvRepairReserve(typeof v === 'number' ? v : '')}
              />
            </SimpleGrid>

            <Group justify="flex-end">
              <Button
                color="blue"
                leftSection={<Save size={16} />}
                loading={saveAdvancedMutation.isPending}
                disabled={!selectedAdvModel}
                onClick={() => void handleSaveAdvancedModel()}
              >
                Сохранить условия модели
              </Button>
            </Group>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}

export default TradeInBotPage;
