import { useMemo, useState } from 'react';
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
  BellRing,
  CheckCircle2,
  Info,
  Percent,
  Save,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type { StaffProfile, StorePoint } from '../../api/types';
import { RequirePermission } from '../../auth/permissions';
import {
  formatTestTelegramHtml,
  loadTelegramAlertsConfig,
  parseTelegramChatIds,
  saveTelegramAlertsConfig,
  sendTelegramAlert,
  type TelegramAlertsConfig,
  type TelegramAlertsEventsConfig,
} from '../../features/notifications/telegramBotService';
import { useResponsive } from '../../hooks/useResponsive';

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
    description: 'Списание товара со склада с указанием сотрудника, причины, комментария, IMEI и суммы потерь по закупу.',
  },
];

export function TelegramAlertsSettingsTab({
  staff,
  stores = [],
  selectedStoreId = null,
}: TelegramAlertsSettingsTabProps) {
  const { isMobile } = useResponsive();
  const [config, setConfig] = useState<TelegramAlertsConfig>(() => loadTelegramAlertsConfig());
  const [sendingTest, setSendingTest] = useState<boolean>(false);

  const activeStoreName = useMemo(() => {
    const found = stores.find((s) => s.id === selectedStoreId) ?? stores[0];
    return found?.name ? `iCase · ${found.name}` : 'iCase CRM';
  }, [stores, selectedStoreId]);

  const parsedChatIds = useMemo(() => parseTelegramChatIds(config.chatId), [config.chatId]);

  const persistPatch = (patch: Partial<TelegramAlertsConfig>) => {
    setConfig((prev) => {
      const next: TelegramAlertsConfig = {
        ...prev,
        ...patch,
        events: patch.events ? { ...prev.events, ...patch.events } : { ...prev.events },
      };
      return saveTelegramAlertsConfig(next);
    });
  };

  const handleToggleEvent = (key: keyof TelegramAlertsEventsConfig, checked: boolean) => {
    persistPatch({
      events: {
        ...config.events,
        [key]: checked,
      },
    });
  };

  const handleManualSave = () => {
    const saved = saveTelegramAlertsConfig(config);
    setConfig(saved);
    notifications.show({
      color: 'teal',
      title: 'Настройки Telegram сохранены',
      message: saved.enabled
        ? `Уведомления включены (получателей: ${parseTelegramChatIds(saved.chatId).length})`
        : 'Уведомления сохранены (сейчас выключены тумблером)',
    });
  };

  const handleSendTest = async () => {
    const saved = saveTelegramAlertsConfig(config);
    setConfig(saved);
    setSendingTest(true);
    try {
      const html = formatTestTelegramHtml(activeStoreName, staff.fullName);
      const res = await sendTelegramAlert(html, {
        ...saved,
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

  const isConfigured = Boolean(config.botToken.trim() && parsedChatIds.length > 0);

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
                    color={config.enabled && isConfigured ? 'teal' : 'gray'}
                    variant="light"
                    leftSection={
                      config.enabled && isConfigured ? <CheckCircle2 size={12} /> : undefined
                    }
                  >
                    {config.enabled
                      ? isConfigured
                        ? `Активно · чатов: ${parsedChatIds.length}`
                        : 'Нужен токен и Chat ID'
                      : 'Выключено'}
                  </Badge>
                </Group>
                <Text size="xs" c="dimmed" mt={4}>
                  Мгновенные отчёты по сменам, инкассациям, хозрасходам, возвратам, высоким ручным
                  скидкам, предзаказам и Trade-In напрямую через Telegram Bot API без замедления
                  работы кассы.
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

            <Divider color="#E2E8F0" />

            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
              <PasswordInput
                label="Bot Token (от @BotFather)"
                placeholder="1234567890:AAH..."
                value={config.botToken}
                onChange={(e) => persistPatch({ botToken: e.currentTarget.value })}
                description="Создайте бота в @BotFather командой /newbot и вставьте полученный HTTP API токен."
              />

              <TextInput
                label="Chat ID получателей (через запятую)"
                placeholder="Например: 123456789, 987654321"
                value={config.chatId}
                onChange={(e) => persistPatch({ chatId: e.currentTarget.value })}
                description="Напишите @userinfobot в Telegram, чтобы узнать свой ID, и обязательно нажмите /start в диалоге с вашим ботом."
              />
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

              <Alert
                color="blue"
                variant="light"
                icon={<Info size={16} />}
                py="xs"
                px="sm"
              >
                <Text size="xs">
                  Все уведомления отправляются фоном (<code>fire-and-forget</code>): отсутствие
                  интернета или ошибка Telegram API никогда не задерживает пробитие чека.
                </Text>
              </Alert>
            </SimpleGrid>
          </Stack>
        </Paper>

        {/* События и антифрод-триггеры */}
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="md">
            <Group gap="xs" align="center">
              <ShieldAlert size={18} color="#EA580C" />
              <Text fw={700} size="sm">
                Отслеживаемые события и антифрод-триггеры
              </Text>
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
                onClick={handleManualSave}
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
