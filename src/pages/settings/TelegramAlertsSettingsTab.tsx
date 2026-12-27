import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  NumberInput,
  Paper,
  PasswordInput,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertTriangle,
  BellRing,
  Bot,
  CheckCircle2,
  Info,
  Lock,
  Percent,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { StaffProfile, StorePoint } from '../../api/types';
import { RequirePermission } from '../../auth/permissions';
import {
  canDispatchTelegramWithConfig,
  formatTestTelegramHtml,
  loadTelegramAlertsConfig,
  normalizeTelegramLinksInText,
  parseTelegramChatIds,
  saveTelegramAlertsConfig,
  sendTelegramAlert,
  TELEGRAM_ALERTS_STORAGE_KEY,
  TELEGRAM_ALERTS_UPDATED_EVENT,
  validateTelegramChatTargets,
  verifyTelegramBotConnection,
  type TelegramAlertsConfig,
  type TelegramAlertsEventsConfig,
  type TelegramBotIdentity,
} from '../../features/notifications/telegramBotService';
import { CRM_CONFIG_BACKUP_APPLIED_EVENT } from '../../features/settings/configBackupService';
import { useResponsive } from '../../hooks/useResponsive';
import {
  fetchExtProxyStatusAsync,
  isServerExtProxyPreferred,
  saveExtProxySecretsAsync,
} from '../../utils/extProxyAuth';

export interface TelegramAlertsSettingsTabProps {
  staff: StaffProfile;
  stores?: StorePoint[];
  selectedStoreId?: string | null;
}

const EVENT_TOGGLE_ITEMS: Array<{
  key: keyof TelegramAlertsEventsConfig;
  title: string;
  description: string;
  badge?: string;
  badgeColor?: string;
}> = [
  {
    key: 'onShiftOpen',
    title: 'Открытие смены',
    description: 'Точка, кассир, время начала работы и стартовый остаток наличных в кассе.',
  },
  {
    key: 'onShiftClose',
    title: 'Закрытие смены (Z-отчёт дня)',
    description:
      'Итоговая выручка, разбивка (Нал / Карта / СБП / Trade-In), чеки, возвраты, инкассация, хозрасходы и остаток наличных.',
    badge: 'Главный отчёт',
    badgeColor: 'teal',
  },
  {
    key: 'onCashOut',
    title: '💼 Инкассация и расходы из кассы',
    description:
      'Мгновенный сигнал при передаче наличных в сейф/владельцу или мелком хозрасходе с новым остатком в ящике.',
    badge: 'Контроль кассы',
    badgeColor: 'blue',
  },
  {
    key: 'onRefund',
    title: '🚨 Возвраты чеков',
    description: 'Мгновенный сигнал при полном или частичном возврате с причиной и списком товаров.',
    badge: 'Антифрод',
    badgeColor: 'red',
  },
  {
    key: 'onHighDiscount',
    title: '⚠️ Высокие ручные скидки',
    description: 'Срабатывает, если ручная скидка в чеке или на позицию достигает заданного порога %.',
    badge: 'Антифрод',
    badgeColor: 'orange',
  },
  {
    key: 'onPreorder',
    title: '📦 Новые предзаказы',
    description: 'Оформление предзаказа с моделью, контактом клиента, ценой и суммой предоплаты.',
  },
  {
    key: 'onTradeIn',
    title: '🔄 Выкуп Trade-In',
    description: 'Зачёт устройства клиента в POS-кассе с моделью, IMEI и итоговой суммой выкупа.',
  },
  {
    key: 'onWriteOff',
    title: '🗑️ Списание со склада (антифрод)',
    description:
      'Списание товара со склада с указанием сотрудника, причины, комментария, IMEI и суммы потерь по закупу.',
    badge: 'Антифрод',
    badgeColor: 'red',
  },
  {
    key: 'onStockTransfer',
    title: '🚚 Перемещение между точками и складами',
    description:
      'Контроль перемещений техники и аксессуаров между складами и витринами с номером документа и списком IMEI.',
    badge: 'Склад',
    badgeColor: 'indigo',
  },
];

export function TelegramAlertsSettingsTab({
  staff,
  stores = [],
  selectedStoreId = null,
}: TelegramAlertsSettingsTabProps) {
  const { isMobile } = useResponsive();
  const [config, setConfig] = useState<TelegramAlertsConfig>(() => loadTelegramAlertsConfig());
  const [botTokenDraft, setBotTokenDraft] = useState<string>(() => loadTelegramAlertsConfig().botToken);
  const [chatIdDraft, setChatIdDraft] = useState<string>(() => loadTelegramAlertsConfig().chatId);

  const [serverTokenStored, setServerTokenStored] = useState<boolean>(
    () => Boolean(loadTelegramAlertsConfig().hasServerBotToken),
  );
  const [verifiedBot, setVerifiedBot] = useState<TelegramBotIdentity | null>(null);
  const [verifiedViaProxy, setVerifiedViaProxy] = useState<boolean>(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyingBot, setVerifyingBot] = useState<boolean>(false);
  const [sendingTest, setSendingTest] = useState<boolean>(false);

  const selfSavingRef = useRef(false);

  const reloadFromStorage = useCallback(() => {
    if (selfSavingRef.current) return;
    const fresh = loadTelegramAlertsConfig();
    setConfig(fresh);
    setBotTokenDraft(fresh.botToken);
    setChatIdDraft(fresh.chatId);
    if (fresh.hasServerBotToken) {
      setServerTokenStored(true);
    }
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === TELEGRAM_ALERTS_STORAGE_KEY) {
        reloadFromStorage();
      }
    };
    window.addEventListener(TELEGRAM_ALERTS_UPDATED_EVENT, reloadFromStorage);
    window.addEventListener(CRM_CONFIG_BACKUP_APPLIED_EVENT, reloadFromStorage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(TELEGRAM_ALERTS_UPDATED_EVENT, reloadFromStorage);
      window.removeEventListener(CRM_CONFIG_BACKUP_APPLIED_EVENT, reloadFromStorage);
      window.removeEventListener('storage', onStorage);
    };
  }, [reloadFromStorage]);

  useEffect(() => {
    let active = true;
    const initial = loadTelegramAlertsConfig();

    const probeInitialStatus = async () => {
      let hasRemoteToken = Boolean(initial.hasServerBotToken);
      if (isServerExtProxyPreferred()) {
        const proxyStatus = await fetchExtProxyStatusAsync();
        if (!active) return;
        if (proxyStatus?.hasTelegramBotToken) {
          hasRemoteToken = true;
          setServerTokenStored(true);
          if (!initial.hasServerBotToken) {
            selfSavingRef.current = true;
            try {
              const synced = saveTelegramAlertsConfig(
                { ...loadTelegramAlertsConfig(), hasServerBotToken: true },
                { skipCloudSync: true },
              );
              setConfig(synced);
            } finally {
              selfSavingRef.current = false;
            }
          }
        }
      }

      if (initial.botToken || hasRemoteToken) {
        const checkRes = await verifyTelegramBotConnection({
          botToken: initial.botToken || undefined,
        });
        if (!active) return;
        if (checkRes.ok && checkRes.bot) {
          setVerifiedBot(checkRes.bot);
          setVerifiedViaProxy(Boolean(checkRes.viaProxy));
          setVerifyError(null);
          if (checkRes.viaProxy) {
            setServerTokenStored(true);
          }
        } else if (!checkRes.unconfigured && checkRes.error) {
          setVerifyError(checkRes.error);
        }
      }
    };

    void probeInitialStatus();
    return () => {
      active = false;
    };
  }, []);

  const activeStoreName = useMemo(() => {
    const found = stores.find((s) => s.id === selectedStoreId) ?? stores[0];
    const rawName = found?.name?.trim() || '';
    if (!rawName) return 'iCase CRM';
    if (/^icase(?![a-zа-яё0-9])/iu.test(rawName)) {
      return rawName;
    }
    return `iCase · ${rawName}`;
  }, [stores, selectedStoreId]);

  const parsedChatIds = useMemo(() => parseTelegramChatIds(chatIdDraft), [chatIdDraft]);
  const chatValidation = useMemo(() => validateTelegramChatTargets(chatIdDraft), [chatIdDraft]);

  const saveConfigSafely = useCallback(
    (next: TelegramAlertsConfig, clearServerToken = false): TelegramAlertsConfig => {
      selfSavingRef.current = true;
      try {
        const saved = saveTelegramAlertsConfig(next, { clearServerToken });
        setConfig(saved);
        return saved;
      } finally {
        selfSavingRef.current = false;
      }
    },
    [],
  );

  const buildCurrentMergedConfig = useCallback(
    (patch?: Partial<TelegramAlertsConfig>): TelegramAlertsConfig => ({
      ...config,
      botToken: botTokenDraft,
      chatId: chatIdDraft,
      hasServerBotToken: Boolean(
        botTokenDraft.trim() || serverTokenStored || config.hasServerBotToken,
      ),
      ...patch,
      events: patch?.events ? { ...config.events, ...patch.events } : { ...config.events },
    }),
    [config, botTokenDraft, chatIdDraft, serverTokenStored],
  );

  const persistPatch = (patch: Partial<TelegramAlertsConfig>) => {
    const merged = buildCurrentMergedConfig(patch);
    const saved = saveConfigSafely(merged);
    if (patch.botToken !== undefined) {
      setBotTokenDraft(saved.botToken);
    }
    if (patch.chatId !== undefined) {
      setChatIdDraft(saved.chatId);
    }
  };

  const handleChatIdBlur = () => {
    const normalizedText = normalizeTelegramLinksInText(chatIdDraft).trim();
    setChatIdDraft(normalizedText);
    saveConfigSafely(buildCurrentMergedConfig({ chatId: normalizedText }));
  };

  const handleBotTokenBlur = async () => {
    const trimmed = botTokenDraft.trim();
    const saved = saveConfigSafely(buildCurrentMergedConfig({ botToken: trimmed }));
    setBotTokenDraft(saved.botToken);
    if (saved.botToken) {
      const serverRes = await saveExtProxySecretsAsync({ telegramBotToken: saved.botToken });
      if (serverRes?.hasTelegramBotToken) {
        setServerTokenStored(true);
      }
    }
  };

  const handleToggleEvent = (key: keyof TelegramAlertsEventsConfig, checked: boolean) => {
    persistPatch({
      events: {
        ...config.events,
        [key]: checked,
      },
    });
  };

  const handleApplyEventsPreset = (mode: 'all' | 'antifraud') => {
    const nextEvents: TelegramAlertsEventsConfig =
      mode === 'all'
        ? {
            onShiftOpen: true,
            onShiftClose: true,
            onCashOut: true,
            onRefund: true,
            onHighDiscount: true,
            onPreorder: true,
            onTradeIn: true,
            onWriteOff: true,
            onStockTransfer: true,
          }
        : {
            onShiftOpen: false,
            onShiftClose: true,
            onCashOut: true,
            onRefund: true,
            onHighDiscount: true,
            onPreorder: false,
            onTradeIn: false,
            onWriteOff: true,
            onStockTransfer: true,
          };
    persistPatch({ events: nextEvents });
  };

  const handleClearBotToken = async () => {
    setBotTokenDraft('');
    setVerifiedBot(null);
    setVerifiedViaProxy(false);
    setVerifyError(null);
    setServerTokenStored(false);
    saveConfigSafely(
      {
        ...config,
        botToken: '',
        hasServerBotToken: false,
      },
      true,
    );
    await saveExtProxySecretsAsync({ clearTelegramBotToken: true });
    notifications.show({
      color: 'blue',
      title: 'Токен бота очищен',
      message: 'Локальный и зашифрованный серверный токен сброшены',
    });
  };

  const handleVerifyBot = async () => {
    const merged = buildCurrentMergedConfig();
    const saved = saveConfigSafely(merged);
    setBotTokenDraft(saved.botToken);
    setChatIdDraft(saved.chatId);
    setVerifyingBot(true);
    setVerifyError(null);

    try {
      if (saved.botToken) {
        const proxySaved = await saveExtProxySecretsAsync({ telegramBotToken: saved.botToken });
        if (proxySaved?.hasTelegramBotToken) {
          setServerTokenStored(true);
        }
      }

      const res = await verifyTelegramBotConnection({
        botToken: saved.botToken || undefined,
      });

      if (res.ok && res.bot) {
        setVerifiedBot(res.bot);
        setVerifiedViaProxy(Boolean(res.viaProxy));
        setVerifyError(null);
        if (res.viaProxy || saved.botToken) {
          setServerTokenStored(true);
          saveConfigSafely({ ...saved, hasServerBotToken: true });
        }
        notifications.show({
          color: 'teal',
          title: `Бот @${res.bot.username || res.bot.firstName} подключён`,
          message: res.viaProxy
            ? 'Серверный прокси /ext/telegram (AES-256-GCM) работает штатно'
            : 'Прямое соединение с Telegram Bot API проверено',
        });
      } else {
        setVerifiedBot(null);
        setVerifyError(res.error || 'Не удалось проверить токен бота');
        notifications.show({
          color: 'red',
          title: 'Ошибка проверки бота',
          message: res.error || 'Проверьте Bot Token от @BotFather',
        });
      }
    } finally {
      setVerifyingBot(false);
    }
  };

  const handleManualSave = async () => {
    const merged = buildCurrentMergedConfig();
    const saved = saveConfigSafely(merged);
    setBotTokenDraft(saved.botToken);
    setChatIdDraft(saved.chatId);

    if (saved.botToken) {
      const serverRes = await saveExtProxySecretsAsync({ telegramBotToken: saved.botToken });
      if (serverRes?.hasTelegramBotToken) {
        setServerTokenStored(true);
        saveConfigSafely({ ...saved, hasServerBotToken: true });
      }
    }

    notifications.show({
      color: 'teal',
      title: 'Настройки Telegram сохранены',
      message: saved.enabled
        ? `Уведомления синхронизированы для всех касс (получателей: ${parseTelegramChatIds(saved.chatId).length})`
        : 'Настройки сохранены и синхронизированы (уведомления выключены тумблером)',
    });
  };

  const handleSendTest = async () => {
    const merged = buildCurrentMergedConfig();
    const saved = saveConfigSafely(merged);
    setBotTokenDraft(saved.botToken);
    setChatIdDraft(saved.chatId);
    setSendingTest(true);

    try {
      // Гарантируем, что новый токен записан в зашифрованное хранилище ДО вызова /ext/telegram/sendMessage
      if (saved.botToken) {
        const proxySaved = await saveExtProxySecretsAsync({ telegramBotToken: saved.botToken });
        if (proxySaved?.hasTelegramBotToken) {
          setServerTokenStored(true);
          saveConfigSafely({ ...saved, hasServerBotToken: true });
        }
      }

      const html = formatTestTelegramHtml(activeStoreName, staff.fullName);
      const res = await sendTelegramAlert(html, {
        ...saved,
        hasServerBotToken: Boolean(saved.hasServerBotToken || serverTokenStored),
        ignoreEnabledFlag: true,
      });

      if (res.ok) {
        notifications.show({
          color: 'teal',
          title: 'Тестовое сообщение доставлено в Telegram',
          message: res.error
            ? res.error
            : `Успешно отправлено получателям (${res.sentCount ?? parsedChatIds.length}).`,
        });
      } else {
        notifications.show({
          color: 'red',
          title: 'Не удалось отправить тестовое сообщение',
          message: res.error || 'Проверьте Bot Token и Chat ID',
        });
      }
    } finally {
      setSendingTest(false);
    }
  };

  const hasBotCredential = Boolean(
    botTokenDraft.trim() ||
      serverTokenStored ||
      config.hasServerBotToken ||
      verifiedBot ||
      canDispatchTelegramWithConfig({
        botToken: botTokenDraft,
        hasServerBotToken: Boolean(serverTokenStored || config.hasServerBotToken),
      }),
  );
  const hasExplicitOrStoredBot = Boolean(
    botTokenDraft.trim() || serverTokenStored || config.hasServerBotToken || verifiedBot,
  );
  const isConfigured = Boolean(
    hasBotCredential && parsedChatIds.length > 0 && chatValidation.invalidIds.length === 0,
  );

  return (
    <RequirePermission permission="canManageSettings">
      <Stack gap="md">
        {/* Главная карточка включения и параметров бота */}
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="md">
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
              <Box style={{ minWidth: 0, flex: '1 1 260px' }}>
                <Group gap="xs" align="center" wrap="wrap">
                  <BellRing size={19} color="#2563EB" />
                  <Text fw={700} size="md">
                    Telegram-уведомления владельцу (антифрод и контроль смен)
                  </Text>
                  <Badge
                    color={
                      config.enabled
                        ? isConfigured && hasExplicitOrStoredBot
                          ? 'teal'
                          : 'orange'
                        : 'gray'
                    }
                    variant="light"
                    leftSection={
                      config.enabled && isConfigured && hasExplicitOrStoredBot ? (
                        <CheckCircle2 size={12} />
                      ) : undefined
                    }
                  >
                    {config.enabled
                      ? isConfigured && hasExplicitOrStoredBot
                        ? `Активно · чатов: ${parsedChatIds.length}`
                        : !hasExplicitOrStoredBot
                          ? 'Укажите Bot Token'
                          : chatValidation.invalidIds.length > 0
                            ? 'Проверьте формат Chat ID'
                            : 'Укажите Chat ID'
                      : 'Выключено'}
                  </Badge>
                  {(serverTokenStored || config.hasServerBotToken || verifiedViaProxy) && (
                    <Badge
                      color="indigo"
                      variant="light"
                      leftSection={<Lock size={11} />}
                    >
                      AES-256-GCM прокси активен
                    </Badge>
                  )}
                </Group>
                <Text size="xs" c="dimmed" mt={4}>
                  Мгновенные отчёты по сменам, инкассациям, хозрасходам, возвратам, высоким ручным
                  скидкам, предзаказам, Trade-In и перемещениям склада через защищённый серверный
                  шлюз <code>/ext/telegram</code> на всех кассах магазина.
                </Text>
              </Box>

              <Switch
                size="md"
                color="teal"
                checked={config.enabled}
                onChange={(e) => persistPatch({ enabled: e.currentTarget.checked })}
                label="Включить уведомления владельцу"
              />
            </Group>

            {verifiedBot && (
              <Alert
                color="teal"
                variant="light"
                icon={<Bot size={17} />}
                py="xs"
                px="sm"
              >
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Text size="xs">
                    Подключён бот:{' '}
                    <b>{verifiedBot.username ? `@${verifiedBot.username}` : verifiedBot.firstName}</b>
                    {verifiedBot.username && verifiedBot.firstName
                      ? ` (${verifiedBot.firstName})`
                      : ''}{' '}
                    ·{' '}
                    {verifiedViaProxy || serverTokenStored
                      ? 'токен зашифрован на сервере и работает у всех продавцов без хранения ключа в их браузере'
                      : 'прямое подключение к api.telegram.org'}
                  </Text>
                  <Badge size="xs" color="teal" variant="outline">
                    Онлайн
                  </Badge>
                </Group>
              </Alert>
            )}

            {verifyError && !verifiedBot && (
              <Alert
                color="orange"
                variant="light"
                icon={<AlertTriangle size={16} />}
                py="xs"
                px="sm"
              >
                <Text size="xs">{verifyError}</Text>
              </Alert>
            )}

            <Divider color="#E2E8F0" />

            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
              <Stack gap={6}>
                <PasswordInput
                  label="Bot Token (от @BotFather)"
                  placeholder={
                    serverTokenStored || config.hasServerBotToken
                      ? 'Токен сохранён на сервере (введите новый для замены)'
                      : '1234567890:AAH...'
                  }
                  value={botTokenDraft}
                  onChange={(e) => setBotTokenDraft(e.currentTarget.value)}
                  onBlur={() => void handleBotTokenBlur()}
                  description="Создайте бота в @BotFather командой /newbot. Токен шифруется на сервере (AES-256-GCM) и автоматически используется для касс и Telegram-канала."
                />
                <Group gap="xs" wrap="wrap">
                  <Button
                    size="compact-xs"
                    variant="light"
                    color="indigo"
                    data-testid="verify-telegram-bot-btn"
                    leftSection={<RefreshCw size={12} />}
                    loading={verifyingBot}
                    onClick={() => void handleVerifyBot()}
                  >
                    Проверить бота
                  </Button>
                  {(botTokenDraft.trim() || serverTokenStored || config.hasServerBotToken) && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="red"
                      leftSection={<Trash2 size={12} />}
                      onClick={() => void handleClearBotToken()}
                    >
                      Сбросить токен
                    </Button>
                  )}
                </Group>
              </Stack>

              <Stack gap={6}>
                <TextInput
                  label="Chat ID получателей (через запятую)"
                  placeholder="Например: 123456789, -100987654321"
                  value={chatIdDraft}
                  onChange={(e) => setChatIdDraft(e.currentTarget.value)}
                  onBlur={handleChatIdBlur}
                  error={
                    chatValidation.invalidIds.length > 0
                      ? `Проверьте формат: ${chatValidation.invalidIds.join(', ')}. Укажите числовой ID (от @userinfobot) или публичный @канал.`
                      : undefined
                  }
                  description="Напишите @userinfobot в Telegram, чтобы узнать свой числовой ID, и обязательно нажмите /start в диалоге с вашим ботом."
                />
                {chatValidation.validIds.length > 0 && (
                  <Group gap={6} wrap="wrap">
                    <Text size="11px" c="dimmed">
                      Получатели ({chatValidation.validIds.length}):
                    </Text>
                    {chatValidation.validIds.map((target) => (
                      <Badge
                        key={target}
                        size="xs"
                        color="blue"
                        variant="light"
                        className="tabular-nums"
                        style={{ textTransform: 'none' }}
                      >
                        {target}
                      </Badge>
                    ))}
                  </Group>
                )}
              </Stack>
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" style={{ alignItems: 'end' }}>
              <NumberInput
                label="Порог ручной скидки для антифрод-алерта (%)"
                leftSection={<Percent size={15} />}
                min={1}
                max={100}
                step={1}
                value={config.discountThresholdPercent}
                onChange={(val) =>
                  persistPatch({
                    discountThresholdPercent: Number.isFinite(Number(val)) ? Number(val) : 10,
                  })
                }
                description="Если ручная скидка в чеке или на отдельную позицию >= этого порога, владельцу уйдёт сигнал."
                className="tabular-nums"
              />

              <Alert color="blue" variant="light" icon={<Info size={16} />} py="xs" px="sm">
                <Text size="xs">
                  Настройки синхронизируются между всеми рабочими местами через облако без передачи
                  сырого токена кассирам. Ошибки сети не задерживают пробитие чека.
                </Text>
              </Alert>
            </SimpleGrid>
          </Stack>
        </Paper>

        {/* События и антифрод-триггеры */}
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="md">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs" align="center">
                <ShieldAlert size={18} color="#EA580C" />
                <Text fw={700} size="sm">
                  Отслеживаемые события и антифрод-триггеры
                </Text>
              </Group>

              <Group gap={6} wrap="wrap">
                <Button
                  size="compact-xs"
                  variant="default"
                  onClick={() => handleApplyEventsPreset('all')}
                >
                  Включить все ({EVENT_TOGGLE_ITEMS.length})
                </Button>
                <Button
                  size="compact-xs"
                  variant="light"
                  color="orange"
                  onClick={() => handleApplyEventsPreset('antifraud')}
                >
                  Только антифрод и Z-отчёт
                </Button>
              </Group>
            </Group>

            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
              {EVENT_TOGGLE_ITEMS.map((item) => {
                const checked = config.events[item.key];
                return (
                  <Paper
                    key={item.key}
                    p="sm"
                    radius="md"
                    style={{
                      border: checked ? '1px solid #99F6E4' : '1px solid #E2E8F0',
                      backgroundColor: checked ? '#F0FDFA' : '#F8FAFC',
                    }}
                  >
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} wrap="wrap" align="center">
                          <Text size="sm" fw={700}>
                            {item.title}
                          </Text>
                          {item.badge && (
                            <Badge size="xs" color={item.badgeColor || 'blue'} variant="light">
                              {item.badge}
                            </Badge>
                          )}
                        </Group>
                        <Text size="xs" c="dimmed" mt={3}>
                          {item.description}
                        </Text>
                      </Box>

                      <Switch
                        size="md"
                        color="teal"
                        checked={checked}
                        onChange={(e) =>
                          handleToggleEvent(item.key, e.currentTarget.checked)
                        }
                        aria-label={item.title}
                      />
                    </Group>
                  </Paper>
                );
              })}
            </SimpleGrid>

            <Divider color="#E2E8F0" />

            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Button
                variant="light"
                color="blue"
                className="crm-touch-btn"
                fullWidth={isMobile}
                leftSection={<Send size={15} />}
                loading={sendingTest}
                onClick={() => void handleSendTest()}
              >
                Отправить тестовое сообщение
              </Button>

              <Button
                color="teal"
                className="crm-touch-btn"
                fullWidth={isMobile}
                leftSection={<Save size={15} />}
                onClick={() => void handleManualSave()}
              >
                Сохранить настройки
              </Button>
            </Group>
          </Stack>
        </Paper>
      </Stack>
    </RequirePermission>
  );
}
