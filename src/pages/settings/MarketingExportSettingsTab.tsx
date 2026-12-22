import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  PasswordInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  Check,
  CheckCircle2,
  FileCode2,
  Info,
  RotateCcw,
  Send,
} from 'lucide-react';
import type { StaffProfile } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import {
  createDefaultMarketingConfig,
  DEFAULT_NEW_POST_TEMPLATE,
  DEFAULT_USED_POST_TEMPLATE,
  loadMarketingConfig,
  resolveMarketingBotToken,
  saveMarketingConfig,
  TELEGRAM_TEMPLATE_VARIABLES,
  type AvitoListingFeeMode,
  type MarketingExportConfig,
} from '../../features/marketing/marketingConfig';

export interface MarketingExportSettingsTabProps {
  staff: StaffProfile;
}

const LISTING_FEE_OPTIONS: Array<{ value: AvitoListingFeeMode; label: string }> = [
  { value: 'Package', label: 'Package (размещение из пакета тарифа)' },
  { value: 'PackageSingle', label: 'PackageSingle (пакет, при исчерпании — разово)' },
  { value: 'Single', label: 'Single (разовое платное размещение)' },
];

export function MarketingExportSettingsTab({ staff }: MarketingExportSettingsTabProps) {
  const perms = usePermissions(staff);
  const [form, setForm] = useState<MarketingExportConfig>(() => loadMarketingConfig());

  const tokenInfo = useMemo(() => resolveMarketingBotToken(form), [form]);

  if (!perms.canManageSettings) {
    return null;
  }

  const handleSave = () => {
    const saved = saveMarketingConfig(form);
    setForm(saved);
    notifications.show({
      color: 'teal',
      title: 'Настройки публикации сохранены',
      message: 'Шаблоны Telegram-канала и реквизиты Авито XML обновлены',
    });
  };

  const handleResetTemplates = () => {
    setForm((prev) => ({
      ...prev,
      newPostTemplate: DEFAULT_NEW_POST_TEMPLATE,
      usedPostTemplate: DEFAULT_USED_POST_TEMPLATE,
    }));
    notifications.show({
      color: 'blue',
      title: 'Шаблоны восстановлены',
      message: 'Подставлены стандартные продающие шаблоны для Новых и Б/У устройств',
    });
  };

  const handleResetAll = () => {
    const defaults = createDefaultMarketingConfig();
    const next: MarketingExportConfig = {
      ...defaults,
      publishedTelegramMap: form.publishedTelegramMap,
    };
    const saved = saveMarketingConfig(next);
    setForm(saved);
    notifications.show({
      color: 'blue',
      title: 'Настройки сброшены к стандарту',
      message: 'Восстановлены базовые параметры магазина iCase',
    });
  };

  const appendVariableToTemplate = (target: 'newPostTemplate' | 'usedPostTemplate', token: string) => {
    setForm((prev) => ({
      ...prev,
      [target]: `${prev[target]}${prev[target].endsWith(' ') || prev[target].endsWith('\n') ? '' : ' '}${token}`,
    }));
  };

  return (
    <RequirePermission permission="canManageSettings">
      <Stack gap="md" style={{ minWidth: 0, maxWidth: '100%' }}>
        {/* 1. Настройки Telegram-канала и шаблонов постов */}
        <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="md">
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
              <Group gap="xs" align="center">
                <ThemeIcon size={34} radius="md" variant="light" color="blue">
                  <Send size={18} />
                </ThemeIcon>
                <Box>
                  <Title order={5}>Публикация товаров в Telegram-канал</Title>
                  <Text size="xs" c="dimmed">
                    Мгновенная отправка карточки нового или Б/У устройства со Склада с фото и ценой
                  </Text>
                </Box>
              </Group>

              <Badge
                variant="light"
                color={tokenInfo.token && form.channelId.trim() ? 'teal' : 'orange'}
              >
                {tokenInfo.token && form.channelId.trim()
                  ? 'Канал готов к публикации'
                  : 'Укажите @канал и токен бота'}
              </Badge>
            </Group>

            <Alert
              color={tokenInfo.source !== 'none' ? 'teal' : 'blue'}
              variant="light"
              icon={tokenInfo.source !== 'none' ? <CheckCircle2 size={16} /> : <Info size={16} />}
            >
              {tokenInfo.source === 'shared_alerts' ? (
                <Text size="xs">
                  Автоматически используется <b>Bot Token</b> из вкладки «Telegram-уведомления».
                  Убедитесь, что этот бот добавлен в администраторы вашего Telegram-канала с правом
                  публикации сообщений.
                </Text>
              ) : tokenInfo.source === 'custom' ? (
                <Text size="xs">
                  Используется отдельный <b>Bot Token</b> для Telegram-канала. Бот должен быть
                  администратором канала.
                </Text>
              ) : (
                <Text size="xs">
                  Задайте Bot Token во вкладке «Telegram-уведомления» или укажите отдельный токен
                  бота ниже, затем добавьте бота администратором в ваш Telegram-канал.
                </Text>
              )}
            </Alert>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="ID или @username Telegram-канала"
                description="Публичный @username_канала или приватный ID вида -1001234567890"
                placeholder="@icase152"
                value={form.channelId}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, channelId: val }));
                }}
              />

              <PasswordInput
                label="Отдельный Bot Token для канала (необязательно)"
                description="Оставьте пустым, чтобы использовать общий токен из Telegram-уведомлений"
                placeholder="Используется общий токен бота CRM"
                value={form.customBotToken}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, customBotToken: val }));
                }}
              />
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <TextInput
                label="Название магазина"
                placeholder="iCase"
                value={form.storeName}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, storeName: val }));
                }}
              />

              <TextInput
                label="Адрес магазина в посте"
                placeholder="Дзержинск, ТЦ Союз, Циолковского 76А, 1 этаж"
                value={form.storeAddress}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, storeAddress: val }));
                }}
              />

              <TextInput
                label="Контакт менеджера для брони"
                placeholder="@icase_manager или +7 (986) 152-52-52"
                value={form.managerContact}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, managerContact: val }));
                }}
              />
            </SimpleGrid>

            <Box>
              <Group justify="space-between" align="center" mb={6} wrap="wrap" gap="xs">
                <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                  Доступные переменные шаблонов (пустые строки удаляются автоматически)
                </Text>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  leftSection={<RotateCcw size={12} />}
                  onClick={handleResetTemplates}
                >
                  Восстановить шаблоны по умолчанию
                </Button>
              </Group>

              <Group gap={6} wrap="wrap" mb="sm">
                {TELEGRAM_TEMPLATE_VARIABLES.map((v) => (
                  <Badge
                    key={v.token}
                    size="sm"
                    variant="outline"
                    color="blue"
                    style={{ textTransform: 'none', fontWeight: 600 }}
                  >
                    {v.token} — {v.label}
                  </Badge>
                ))}
              </Group>

              <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="sm">
                <Stack gap={6}>
                  <Textarea
                    label="Шаблон поста: Новая техника"
                    autosize
                    minRows={9}
                    maxRows={15}
                    value={form.newPostTemplate}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      setForm((prev) => ({ ...prev, newPostTemplate: val }));
                    }}
                  />
                  <Group gap={4} wrap="wrap">
                    {TELEGRAM_TEMPLATE_VARIABLES.slice(0, 6).map((v) => (
                      <Button
                        key={v.token}
                        size="compact-xs"
                        variant="default"
                        onClick={() => appendVariableToTemplate('newPostTemplate', v.token)}
                      >
                        + {v.label}
                      </Button>
                    ))}
                  </Group>
                </Stack>

                <Stack gap={6}>
                  <Textarea
                    label="Шаблон поста: Б/У устройства"
                    autosize
                    minRows={9}
                    maxRows={15}
                    value={form.usedPostTemplate}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      setForm((prev) => ({ ...prev, usedPostTemplate: val }));
                    }}
                  />
                  <Group gap={4} wrap="wrap">
                    {TELEGRAM_TEMPLATE_VARIABLES.slice(0, 7).map((v) => (
                      <Button
                        key={v.token}
                        size="compact-xs"
                        variant="default"
                        onClick={() => appendVariableToTemplate('usedPostTemplate', v.token)}
                      >
                        + {v.label}
                      </Button>
                    ))}
                  </Group>
                </Stack>
              </SimpleGrid>
            </Box>
          </Stack>
        </Paper>

        {/* 2. Настройки автозагрузки Авито XML (formatVersion="3") */}
        <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="md">
            <Group gap="xs" align="center">
              <ThemeIcon size={34} radius="md" variant="light" color="teal">
                <FileCode2 size={18} />
              </ThemeIcon>
              <Box>
                <Title order={5}>Автозагрузка Авито (XML-фид v3)</Title>
                <Text size="xs" c="dimmed">
                  Реквизиты магазина, подставляемые в каждое объявление &lt;Ad&gt; при выгрузке со
                  Склада
                </Text>
              </Box>
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="Точный адрес объявления для Авито (<Address>)"
                placeholder="Нижегородская область, Дзержинск, проспект Циолковского, 76А"
                value={form.avitoAddress}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, avitoAddress: val }));
                }}
              />

              <Select
                label="Способ списания размещения (<ListingFee>)"
                allowDeselect={false}
                data={LISTING_FEE_OPTIONS}
                value={form.avitoListingFee}
                onChange={(val) => {
                  if (!val) return;
                  setForm((prev) => ({
                    ...prev,
                    avitoListingFee: val as AvitoListingFeeMode,
                  }));
                }}
              />
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 4 }} spacing="sm">
              <TextInput
                label="Контактный телефон (<ContactPhone>)"
                placeholder="+7 (986) 152-52-52"
                value={form.avitoContactPhone}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, avitoContactPhone: val }));
                }}
              />

              <TextInput
                label="Имя менеджера (<ManagerName>)"
                placeholder="Менеджер iCase"
                value={form.avitoManagerName}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, avitoManagerName: val }));
                }}
              />

              <TextInput
                label="Тег состояния (Новое)"
                placeholder="Новое"
                value={form.avitoConditionNew}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, avitoConditionNew: val }));
                }}
              />

              <TextInput
                label="Тег состояния (Б/У)"
                placeholder="Б/у"
                value={form.avitoConditionUsed}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, avitoConditionUsed: val }));
                }}
              />
            </SimpleGrid>

            <Group justify="space-between" wrap="wrap" gap="xs" pt="xs">
              <Button
                size="xs"
                variant="default"
                leftSection={<RotateCcw size={14} />}
                onClick={handleResetAll}
              >
                Сбросить к стандарту
              </Button>

              <Button
                size="sm"
                color="teal"
                leftSection={<Check size={16} />}
                onClick={handleSave}
              >
                Сохранить настройки публикации
              </Button>
            </Group>
          </Stack>
        </Paper>
      </Stack>
    </RequirePermission>
  );
}

export default MarketingExportSettingsTab;
