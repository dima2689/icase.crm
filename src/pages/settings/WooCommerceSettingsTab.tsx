import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Code,
  CopyButton,
  Divider,
  Group,
  Image as MantineImage,
  Loader,
  Paper,
  PasswordInput,
  Progress,
  ScrollArea,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  Link2Off,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Wifi,
  XCircle,
} from 'lucide-react';
import {
  resolveWooWebhookEndpointUrl,
  useRunFullWooSync,
  useSaveWooSettings,
  useTestWooConnection,
  useUpdateProductSkuOrPrice,
  useWooAdminState,
  type WooFullSyncResult,
  type WooTestConnectionResult,
  type WooUnmatchedProductItem,
} from '../../api/woo';
import type { StaffProfile } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import {
  isWpMediaConfigured,
  loadWpMediaConfig,
  saveWpMediaConfig,
  syncWpMediaSiteUrlIfEmpty,
  testWordPressMediaAccess,
  type WpMediaAccessCheckResult,
} from '../../services/woocommerce/wpMediaConfig';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabaseConfig } from '../../api/client';
import {
  fetchExtProxyStatusAsync,
  saveExtProxySecretsAsync,
} from '../../utils/extProxyAuth';
import { formatDateTime, formatMoney } from '../../utils/format';

export interface WooCommerceSettingsTabProps {
  staff: StaffProfile;
}

function generateRandomSecretHex(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function WooCommerceSettingsTab({ staff }: WooCommerceSettingsTabProps) {
  const perms = usePermissions(staff);
  const canManage = perms.canManageSettings;
  const queryClient = useQueryClient();

  const adminQuery = useWooAdminState(canManage);
  const extProxyStatusQuery = useQuery({
    queryKey: ['extProxyStatus'],
    queryFn: fetchExtProxyStatusAsync,
    enabled: canManage && supabaseConfig.isConfigured,
    staleTime: 60_000,
  });
  const saveSettingsMutation = useSaveWooSettings();
  const testConnectionMutation = useTestWooConnection();
  const fullSyncMutation = useRunFullWooSync();
  const updateSkuMutation = useUpdateProductSkuOrPrice();

  const initialWpMedia = useMemo(() => loadWpMediaConfig(), []);

  const [siteUrl, setSiteUrl] = useState(() => initialWpMedia.siteUrl);
  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [ordersEnabled, setOrdersEnabled] = useState(true);

  // Поля доступа к Медиабиблиотеке WordPress (загрузка фото Б/У товаров)
  const [wpUsername, setWpUsername] = useState(() => initialWpMedia.wpUsername);
  const [wpAppPassword, setWpAppPassword] = useState(() => initialWpMedia.wpAppPassword);
  const [wpMediaTesting, setWpMediaTesting] = useState(false);
  const [wpMediaStatus, setWpMediaStatus] = useState<WpMediaAccessCheckResult | null>(null);

  const [connectionBadge, setConnectionBadge] = useState<WooTestConnectionResult | null>(null);
  const [lastFullSyncReport, setLastFullSyncReport] = useState<WooFullSyncResult | null>(null);
  const [unmatchedSearch, setUnmatchedSearch] = useState('');
  const [onlyInStockUnmatched, setOnlyInStockUnmatched] = useState(false);
  const [draftSkus, setDraftSkus] = useState<Record<string, string>>({});

  useEffect(() => {
    const cfg = adminQuery.data?.config;
    if (!cfg) return;
    if (cfg.siteUrl) {
      syncWpMediaSiteUrlIfEmpty(cfg.siteUrl);
      setSiteUrl((prev) => (prev.trim() ? prev : cfg.siteUrl || ''));
    }
    setSyncEnabled(cfg.syncEnabled);
    setOrdersEnabled(cfg.ordersEnabled);
  }, [adminQuery.data?.config]);

  const webhookUrl = useMemo(() => resolveWooWebhookEndpointUrl(), []);

  const wpMediaConfigured = useMemo(
    () =>
      isWpMediaConfigured(
        {
          siteUrl: siteUrl.trim() || adminQuery.data?.config?.siteUrl || '',
          wpUsername,
          wpAppPassword,
        },
        extProxyStatusQuery.data ?? null,
      ),
    [
      siteUrl,
      adminQuery.data?.config?.siteUrl,
      wpUsername,
      wpAppPassword,
      extProxyStatusQuery.data,
    ],
  );

  const allUnmatchedItems: WooUnmatchedProductItem[] = useMemo(
    () => lastFullSyncReport?.unmatchedItems ?? adminQuery.data?.unmatchedItems ?? [],
    [adminQuery.data?.unmatchedItems, lastFullSyncReport?.unmatchedItems],
  );

  const inStockUnmatchedCount = useMemo(
    () => allUnmatchedItems.filter((it) => it.qty > 0).length,
    [allUnmatchedItems],
  );

  const displayedUnmatched: WooUnmatchedProductItem[] = useMemo(() => {
    const base = onlyInStockUnmatched
      ? allUnmatchedItems.filter((it) => it.qty > 0)
      : allUnmatchedItems;
    const q = unmatchedSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        (it.sku && it.sku.toLowerCase().includes(q)),
    );
  }, [allUnmatchedItems, onlyInStockUnmatched, unmatchedSearch]);

  const displayedLogs = useMemo(
    () => lastFullSyncReport?.logs ?? adminQuery.data?.logs ?? [],
    [adminQuery.data?.logs, lastFullSyncReport?.logs],
  );

  const persistLocalWpMediaSettings = () => {
    const effectiveSiteUrl = siteUrl.trim() || adminQuery.data?.config?.siteUrl || '';
    saveWpMediaConfig({
      siteUrl: effectiveSiteUrl,
      wpUsername: wpUsername.trim(),
      wpAppPassword: wpAppPassword.trim(),
      ...(consumerKey.trim() ? { wcConsumerKey: consumerKey.trim() } : {}),
      ...(consumerSecret.trim() ? { wcConsumerSecret: consumerSecret.trim() } : {}),
    });
  };

  const handleSaveSettings = async () => {
    // Всегда сохраняем локальный конфиг WP Media (даже в автономном / офлайн-режиме стенда)
    persistLocalWpMediaSettings();

    if (!supabaseConfig.isConfigured) {
      notifications.show({
        color: 'teal',
        title: 'Настройки WordPress Media сохранены',
        message: 'Логин и пароль приложения WordPress записаны для выгрузки фото Б/У товаров.',
      });
      return;
    }

    try {
      const effectiveSiteUrl = siteUrl.trim() || adminQuery.data?.config?.siteUrl || '';
      if (wpUsername.trim() && wpAppPassword.trim()) {
        await saveExtProxySecretsAsync({
          siteUrl: effectiveSiteUrl,
          wpUsername: wpUsername.trim(),
          wpAppPassword: wpAppPassword.trim(),
        });
      }
      await saveSettingsMutation.mutateAsync({
        siteUrl: siteUrl.trim(),
        consumerKey: consumerKey.trim() || undefined,
        consumerSecret: consumerSecret.trim() || undefined,
        webhookSecret: webhookSecret.trim() || undefined,
        syncEnabled,
        ordersEnabled,
      });
      void queryClient.invalidateQueries({ queryKey: ['extProxyStatus'] });
      setConsumerKey('');
      setConsumerSecret('');
      setWebhookSecret('');
      notifications.show({
        color: 'teal',
        title: 'Настройки WooCommerce и WordPress Media сохранены',
        message: 'Ключи синхронизации и доступ к Медиабиблиотеке WP готовы к работе',
      });
    } catch (err) {
      notifications.show({
        color: 'orange',
        title: 'Доступ WP Media сохранён локально',
        message:
          err instanceof Error
            ? `Серверная синхронизация вернула ошибку: ${err.message}`
            : 'Проверьте права доступа к серверным настройкам',
      });
    }
  };

  const handleTestWpMediaAccess = async () => {
    const effectiveSiteUrl = siteUrl.trim() || adminQuery.data?.config?.siteUrl || '';
    setWpMediaTesting(true);
    try {
      if (supabaseConfig.isConfigured && wpUsername.trim() && wpAppPassword.trim()) {
        await saveExtProxySecretsAsync({
          siteUrl: effectiveSiteUrl,
          wpUsername: wpUsername.trim(),
          wpAppPassword: wpAppPassword.trim(),
        });
        void queryClient.invalidateQueries({ queryKey: ['extProxyStatus'] });
      }
      const result = await testWordPressMediaAccess({
        siteUrl: effectiveSiteUrl,
        wpUsername: wpUsername.trim(),
        wpAppPassword: wpAppPassword.trim(),
      });
      setWpMediaStatus(result);

      if (result.ok) {
        persistLocalWpMediaSettings();
        notifications.show({
          color: 'teal',
          title: 'Медиабиблиотека WordPress подключена',
          message: `Авторизован пользователь «${result.userName || wpUsername.trim()}» — загрузка фото Б/У активна`,
        });
      } else {
        notifications.show({
          color: 'red',
          title: 'Нет доступа к Медиабиблиотеке WP',
          message: result.error || 'Проверьте логин и Пароль приложения WordPress',
        });
      }
    } finally {
      setWpMediaTesting(false);
    }
  };

  const handleTestConnection = async () => {
    const res = await testConnectionMutation.mutateAsync({
      siteUrl: siteUrl.trim() || undefined,
      consumerKey: consumerKey.trim() || undefined,
      consumerSecret: consumerSecret.trim() || undefined,
    });
    setConnectionBadge(res);
    if (res.ok) {
      notifications.show({
        color: 'teal',
        title: 'Подключение к WooCommerce активно',
        message: res.wcVersion
          ? `WooCommerce ${res.wcVersion}${res.wpVersion ? ` · WordPress ${res.wpVersion}` : ''}`
          : res.note || 'REST API v3 отвечает штатно',
      });
    } else {
      notifications.show({
        color: 'red',
        title: 'Не удалось подключиться к WooCommerce',
        message: res.error || 'Проверьте URL сайта и права ключей Consumer Key / Secret',
      });
    }
  };

  const handleRunFullSync = async () => {
    try {
      const report = await fullSyncMutation.mutateAsync();
      setLastFullSyncReport(report);
      notifications.show({
        color: report.errors.length > 0 && report.updatedCount === 0 ? 'orange' : 'teal',
        title: 'Синхронизация остатков и цен завершена',
        message: `Обновлено на сайте: ${report.updatedCount} · Не найдено по SKU: ${report.unmatchedCount}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка синхронизации с сайтом',
        message: err instanceof Error ? err.message : 'Проверьте подключение к WooCommerce',
      });
    }
  };

  const handleQuickSaveSku = async (productId: string, nextSku: string) => {
    const clean = nextSku.trim();
    if (!clean) return;
    try {
      await updateSkuMutation.mutateAsync({ productId, sku: clean });
      setDraftSkus((prev) => {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      });
      notifications.show({
        color: 'teal',
        title: 'SKU сохранён',
        message: `Артикул «${clean}» записан и отправлен на синхронизацию`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось обновить SKU',
        message: err instanceof Error ? err.message : 'Возможно, такой артикул уже занят',
      });
    }
  };

  const cfgState = adminQuery.data?.config;
  void MantineImage;

  return (
    <RequirePermission
      permission="canManageSettings"
      fallback={
        <Alert color="orange" title="Доступ ограничен" icon={<AlertCircle size={16} />}>
          Управление интеграцией с сайтом доступно только владельцу и управляющему.
        </Alert>
      }
    >
      <Stack gap="md">
        {/* 1. Блок подключения к WooCommerce REST API v3 и WordPress Media */}
        <Paper p="md" radius="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs">
                <Globe size={20} color="#2563EB" />
                <Text fw={700} size="md">
                  Подключение к магазину WooCommerce (REST API v3)
                </Text>
                {cfgState?.isConfigured ? (
                  <Badge color="teal" variant="light">
                    Настроено ({cfgState.source === 'env' ? 'из .env' : 'в CRM'})
                  </Badge>
                ) : (
                  <Badge color="gray" variant="light">
                    Ключи не заданы (штатный автономный режим)
                  </Badge>
                )}
              </Group>

              {connectionBadge && (
                <Badge
                  size="lg"
                  radius="sm"
                  color={connectionBadge.ok ? 'teal' : 'red'}
                  variant="light"
                  leftSection={
                    connectionBadge.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />
                  }
                >
                  {connectionBadge.ok
                    ? `Подключено${connectionBadge.wcVersion ? ` · WC ${connectionBadge.wcVersion}` : ''}`
                    : 'Ошибка подключения'}
                </Badge>
              )}
            </Group>

            <Text size="xs" c="dimmed">
              Значения из формы переопределяют серверные переменные <Code>WC_SITE_URL</Code>,{' '}
              <Code>WC_CONSUMER_KEY</Code>, <Code>WC_CONSUMER_SECRET</Code> и{' '}
              <Code>WC_WEBHOOK_SECRET</Code>. Секреты шифруются на сервере (AES-256-GCM) и никогда
              не передаются в браузер после сохранения.
            </Text>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="URL сайта (WordPress / WooCommerce)"
                placeholder="https://icase52.ru"
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.currentTarget.value)}
              />

              <PasswordInput
                label={
                  <Group gap={6} component="span">
                    <span>Consumer Key</span>
                    {cfgState?.hasConsumerKey && (
                      <Badge size="xs" color="teal" variant="outline">
                        сохранён ({cfgState.consumerKeyPreview})
                      </Badge>
                    )}
                  </Group>
                }
                placeholder={
                  cfgState?.hasConsumerKey
                    ? 'Оставьте пустым, чтобы не менять ключ'
                    : 'ck_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
                }
                value={consumerKey}
                onChange={(e) => setConsumerKey(e.currentTarget.value)}
              />

              <PasswordInput
                label={
                  <Group gap={6} component="span">
                    <span>Consumer Secret</span>
                    {cfgState?.hasConsumerSecret && (
                      <Badge size="xs" color="teal" variant="outline">
                        сохранён
                      </Badge>
                    )}
                  </Group>
                }
                placeholder={
                  cfgState?.hasConsumerSecret
                    ? 'Оставьте пустым, чтобы не менять секрет'
                    : 'cs_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
                }
                value={consumerSecret}
                onChange={(e) => setConsumerSecret(e.currentTarget.value)}
              />

              <Box>
                <Group justify="space-between" align="center" mb={4}>
                  <Group gap={6}>
                    <Text size="sm" fw={500}>
                      Webhook Secret (HMAC-SHA256)
                    </Text>
                    {cfgState?.hasWebhookSecret && (
                      <Badge size="xs" color="teal" variant="outline">
                        активен
                      </Badge>
                    )}
                  </Group>
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="subtle"
                    color="blue"
                    leftSection={<KeyRound size={12} />}
                    onClick={() => setWebhookSecret(generateRandomSecretHex())}
                  >
                    Сгенерировать
                  </Button>
                </Group>
                <PasswordInput
                  aria-label="Webhook Secret"
                  placeholder={
                    cfgState?.hasWebhookSecret
                      ? 'Оставьте пустым, чтобы не менять секрет вебхука'
                      : 'Секрет для проверки x-wc-webhook-signature'
                  }
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.currentTarget.value)}
                />
              </Box>
            </SimpleGrid>

            <Divider color="#E2E8F0" my={4} />

            {/* Секция WordPress Media API (строго для загрузки живых фото Б/У устройств) */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <Stack gap="xs">
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Group gap="xs" wrap="wrap">
                    <Camera size={17} color="#0D9488" />
                    <Text fw={700} size="sm">
                      Медиабиблиотека WordPress (выгрузка реальных фото Б/У устройств)
                    </Text>
                    <Badge color={wpMediaConfigured ? 'teal' : 'gray'} variant="light" size="sm">
                      {wpMediaConfigured ? 'Доступ заполнен' : 'Не настроено'}
                    </Badge>
                    <Badge color="blue" variant="outline" size="xs">
                      Строго только для Б/У
                    </Badge>
                  </Group>

                  {wpMediaStatus && (
                    <Badge
                      size="md"
                      radius="sm"
                      color={wpMediaStatus.ok ? 'teal' : 'red'}
                      variant="light"
                      leftSection={
                        wpMediaStatus.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />
                      }
                    >
                      {wpMediaStatus.ok
                        ? `Доступ активен · ${wpMediaStatus.userName || wpUsername}`
                        : 'Ошибка доступа WP'}
                    </Badge>
                  )}
                </Group>

                <Text size="xs" c="dimmed">
                  Используется для прямой загрузки сжатых JPEG (<Code>POST /wp-json/wp/v2/media</Code>
                  ) и обновления галереи исключительно у <b>Б/У товаров</b>. Студийные фото новых
                  товаров никогда не затрагиваются.
                </Text>

                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <TextInput
                    label="Логин WordPress"
                    placeholder="admin"
                    description="Логин администратора или менеджера магазина в WordPress"
                    value={wpUsername}
                    onChange={(e) => setWpUsername(e.currentTarget.value)}
                  />

                  <PasswordInput
                    label="Пароль приложения WordPress"
                    placeholder="xxxx xxxx xxxx xxxx xxxx xxxx"
                    description="WordPress → Пользователи → Профиль → Пароли приложений"
                    value={wpAppPassword}
                    onChange={(e) => setWpAppPassword(e.currentTarget.value)}
                  />
                </SimpleGrid>

                {wpMediaStatus && !wpMediaStatus.ok && wpMediaStatus.error && (
                  <Alert color="red" variant="light" icon={<AlertCircle size={15} />} py={8}>
                    <Text size="xs">{wpMediaStatus.error}</Text>
                  </Alert>
                )}

                {wpMediaStatus && wpMediaStatus.ok && (
                  <Alert color="teal" variant="light" icon={<CheckCircle2 size={15} />} py={8}>
                    <Text size="xs">
                      Подключение к <Code>{wpMediaStatus.siteUrl}/wp-json/wp/v2/users/me</Code>{' '}
                      успешно (пользователь: <b>{wpMediaStatus.userName}</b>
                      {wpMediaStatus.roles && wpMediaStatus.roles.length > 0
                        ? `, роли: ${wpMediaStatus.roles.join(', ')}`
                        : ''}
                      ).
                    </Text>
                  </Alert>
                )}

                <Group justify="flex-end" wrap="wrap" gap="xs">
                  <Button
                    type="button"
                    size="xs"
                    variant="light"
                    color="teal"
                    leftSection={<Camera size={14} />}
                    loading={wpMediaTesting}
                    onClick={() => void handleTestWpMediaAccess()}
                  >
                    Проверить доступ к Медиабиблиотеке WP
                  </Button>
                </Group>
              </Stack>
            </Paper>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" pt={4}>
              <Switch
                checked={syncEnabled}
                onChange={(e) => setSyncEnabled(e.currentTarget.checked)}
                color="teal"
                label="Авто-выгрузка цен и остатков при продаже, приёмке и возврате"
              />
              <Switch
                checked={ordersEnabled}
                onChange={(e) => setOrdersEnabled(e.currentTarget.checked)}
                color="blue"
                label="Принимать заказы с сайта и резервировать остаток на складе"
              />
            </SimpleGrid>

            {connectionBadge && !connectionBadge.ok && connectionBadge.error && (
              <Alert color="red" variant="light" icon={<AlertCircle size={16} />}>
                {connectionBadge.error}
              </Alert>
            )}

            <Group justify="flex-end" wrap="wrap" gap="xs" pt={4}>
              <Button
                type="button"
                variant="light"
                color="blue"
                leftSection={<Wifi size={16} />}
                loading={testConnectionMutation.isPending}
                onClick={() => void handleTestConnection()}
              >
                Проверить подключение
              </Button>
              <Button
                type="button"
                color="blue"
                leftSection={<Save size={16} />}
                loading={saveSettingsMutation.isPending}
                onClick={() => void handleSaveSettings()}
              >
                Сохранить настройки
              </Button>
            </Group>
          </Stack>
        </Paper>

        {/* 2. Инструкция и готовый URL для WooCommerce Webhooks */}
        <Paper p="md" radius="md" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
          <Stack gap="xs">
            <Group gap="xs">
              <ShieldCheck size={18} color="#0D9488" />
              <Text fw={700} size="sm">
                URL вебхука для приёма заказов из WordPress (WooCommerce → Настройки → Дополнительно → Webhooks)
              </Text>
            </Group>

            <Group gap="xs" align="stretch" wrap="wrap">
              <TextInput
                readOnly
                value={webhookUrl}
                aria-label="URL эндпоинта вебхука"
                className="mono-imei"
                style={{ flex: '1 1 320px', minWidth: 0 }}
                styles={{ input: { backgroundColor: '#FFFFFF', fontWeight: 600 } }}
              />
              <CopyButton value={webhookUrl} timeout={2200}>
                {({ copied, copy }) => (
                  <Button
                    type="button"
                    color={copied ? 'teal' : 'blue'}
                    variant={copied ? 'filled' : 'light'}
                    leftSection={copied ? <Check size={16} /> : <Copy size={16} />}
                    onClick={copy}
                  >
                    {copied ? 'Скопировано' : 'Копировать URL'}
                  </Button>
                )}
              </CopyButton>
            </Group>

            <Text size="xs" c="dimmed">
              Создайте в WooCommerce два вебхука на этот URL с темами <b>«Заказ создан»</b> (
              <Code>order.created</Code>) и <b>«Заказ обновлён»</b> (<Code>order.updated</Code>),
              версия API: <b>WP REST API Integration v3</b>, статус: <b>Активен</b>, Секрет: ваш{' '}
              <b>Webhook Secret</b>. Повторные вызовы идемпотентны по <Code>wc_order_id</Code>, при
              отмене заказа резерв снимается автоматически.
            </Text>
          </Stack>
        </Paper>

        {/* 3. Панель управления синхронизацией остатков и цен */}
        <Paper p="md" radius="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Box>
                <Group gap="xs" align="center">
                  <Sparkles size={18} color="#2563EB" />
                  <Text fw={700} size="md">
                    Синхронизация остатков и цен (POST /wp-json/wc/v3/products/batch)
                  </Text>
                </Group>
                <Text size="xs" c="dimmed" mt={2}>
                  Обновляет на сайте строго <Code>regular_price</Code>, <Code>sale_price</Code>,{' '}
                  <Code>stock_quantity</Code> и <Code>stock_status</Code> по совпадению{' '}
                  <Code>SKU</Code> — описания, галереи и SEO-поля сайта не перезаписываются.
                </Text>
              </Box>

              <Button
                type="button"
                color="teal"
                leftSection={<RefreshCw size={16} />}
                loading={fullSyncMutation.isPending}
                onClick={() => void handleRunFullSync()}
              >
                Синхронизировать остатки и цены сейчас
              </Button>
            </Group>

            {fullSyncMutation.isPending && (
              <Box>
                <Text size="xs" c="dimmed" mb={4}>
                  Сопоставление SKU и пакетная выгрузка цен и остатков в WooCommerce…
                </Text>
                <Progress value={100} animated color="teal" size="sm" radius="xl" />
              </Box>
            )}

            <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="sm">
              <Paper p="sm" radius="md" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                <Text size="xs" c="dimmed">
                  Связано карточек с сайтом
                </Text>
                <Text fw={800} size="xl" className="tabular-nums" mt={2}>
                  {lastFullSyncReport
                    ? lastFullSyncReport.updatedCount
                    : (adminQuery.data?.linkedCount ?? 0)}
                </Text>
              </Paper>

              <Paper p="sm" radius="md" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                <Text size="xs" c="dimmed">
                  Несопоставленные позиции (без пары / SKU)
                </Text>
                <Text fw={800} size="xl" c="orange.7" className="tabular-nums" mt={2}>
                  {lastFullSyncReport
                    ? lastFullSyncReport.unmatchedCount
                    : (adminQuery.data?.unmatchedTotal ?? 0)}
                </Text>
              </Paper>

              <Paper p="sm" radius="md" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                <Text size="xs" c="dimmed">
                  Последний обмен
                </Text>
                <Text fw={700} size="sm" className="tabular-nums" mt={6}>
                  {cfgState?.lastSyncAt ? formatDateTime(cfgState.lastSyncAt) : 'Ещё не запускался'}
                </Text>
              </Paper>
            </SimpleGrid>

            {lastFullSyncReport && (
              <Alert
                color={lastFullSyncReport.errors.length > 0 ? 'orange' : 'teal'}
                variant="light"
                title={`Отчёт прогона: проверено ${lastFullSyncReport.totalChecked} поз.`}
              >
                <Text size="xs">
                  Успешно обновлено в WooCommerce: <b>{lastFullSyncReport.updatedCount}</b> · Не
                  найдено на сайте / не заполнен SKU: <b>{lastFullSyncReport.unmatchedCount}</b>.
                  {lastFullSyncReport.errors.length > 0
                    ? ` Ошибки (${lastFullSyncReport.errors.length}): ${lastFullSyncReport.errors[0]}`
                    : ''}
                </Text>
              </Alert>
            )}
          </Stack>
        </Paper>

        {/* 4. Таблица «Несопоставленные товары» */}
        <Paper p="md" radius="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs" wrap="wrap">
                <Link2Off size={18} color="#D97706" />
                <Text fw={700} size="md">
                  Несопоставленные товары CRM ({displayedUnmatched.length})
                </Text>
                <Badge
                  size="sm"
                  variant="light"
                  color={inStockUnmatchedCount > 0 ? 'orange' : 'teal'}
                >
                  В наличии: {inStockUnmatchedCount}
                </Badge>
              </Group>

              <Group gap="sm" wrap="wrap">
                <Switch
                  size="xs"
                  color="teal"
                  checked={onlyInStockUnmatched}
                  onChange={(e) => setOnlyInStockUnmatched(e.currentTarget.checked)}
                  label="Только в наличии"
                />
                <TextInput
                  size="xs"
                  placeholder="Поиск по названию или SKU…"
                  leftSection={<Search size={14} />}
                  value={unmatchedSearch}
                  onChange={(e) => setUnmatchedSearch(e.currentTarget.value)}
                  style={{ width: 240, maxWidth: '100%' }}
                />
              </Group>
            </Group>

            {adminQuery.isLoading ? (
              <Group justify="center" py="md">
                <Loader size="sm" />
              </Group>
            ) : displayedUnmatched.length === 0 ? (
              <Text size="xs" c="dimmed" py="xs">
                Все активные товары сопоставлены с карточками WooCommerce либо каталог пока пуст.
              </Text>
            ) : (
              <ScrollArea.Autosize mah={280}>
                <Table striped highlightOnHover withTableBorder>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Товар CRM</Table.Th>
                      <Table.Th>Артикул (SKU)</Table.Th>
                      <Table.Th>Остаток / Цена</Table.Th>
                      <Table.Th>Причина</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {displayedUnmatched.slice(0, 80).map((item) => {
                      const draftVal = draftSkus[item.productId] ?? item.sku;
                      const isChanged = draftVal.trim() !== item.sku.trim() && draftVal.trim().length > 0;
                      return (
                        <Table.Tr key={`${item.kind}:${item.crmId}`}>
                          <Table.Td>
                            <Text size="xs" fw={600} lineClamp={2}>
                              {item.name}
                            </Text>
                          </Table.Td>
                          <Table.Td style={{ minWidth: 180 }}>
                            <Group gap={4} wrap="nowrap">
                              <TextInput
                                size="xs"
                                placeholder="Укажите SKU сайта…"
                                className="mono-imei"
                                value={draftVal}
                                onChange={(e) => {
                                  const v = e.currentTarget.value;
                                  setDraftSkus((prev) => ({ ...prev, [item.productId]: v }));
                                }}
                                style={{ flex: 1 }}
                              />
                              {isChanged && (
                                <Tooltip label="Сохранить SKU и связать">
                                  <ActionIcon
                                    color="teal"
                                    variant="filled"
                                    size="sm"
                                    loading={updateSkuMutation.isPending}
                                    onClick={() =>
                                      void handleQuickSaveSku(item.productId, draftVal)
                                    }
                                    aria-label="Сохранить SKU"
                                  >
                                    <Check size={13} />
                                  </ActionIcon>
                                </Tooltip>
                              )}
                            </Group>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" className="tabular-nums">
                              {item.qty} шт. · <b>{formatMoney(item.price)}</b>
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Badge
                              size="xs"
                              variant="light"
                              color={item.reason === 'empty_sku' ? 'gray' : 'orange'}
                            >
                              {item.reason === 'empty_sku'
                                ? 'Не заполнен SKU'
                                : 'SKU не найден на сайте'}
                            </Badge>
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </ScrollArea.Autosize>
            )}
          </Stack>
        </Paper>

        {/* 5. Таблица «Лог синхронизации» (последние 50 событий) */}
        <Paper p="md" radius="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text fw={700} size="md">
                Лог синхронизации (последние 50 событий)
              </Text>
              <Button
                type="button"
                size="xs"
                variant="subtle"
                color="gray"
                leftSection={<RefreshCw size={13} />}
                loading={adminQuery.isFetching}
                onClick={() => void adminQuery.refetch()}
              >
                Обновить лог
              </Button>
            </Group>

            <Divider color="#E2E8F0" />

            {displayedLogs.length === 0 ? (
              <Text size="xs" c="dimmed" py="xs">
                Событий синхронизации пока нет.
              </Text>
            ) : (
              <ScrollArea.Autosize mah={320}>
                <Table striped highlightOnHover withTableBorder>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Дата и время</Table.Th>
                      <Table.Th>Направление</Table.Th>
                      <Table.Th>Событие</Table.Th>
                      <Table.Th>Статус</Table.Th>
                      <Table.Th>Подробности / Ошибка</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {displayedLogs.map((log) => (
                      <Table.Tr key={log.id}>
                        <Table.Td style={{ whiteSpace: 'nowrap' }}>
                          <Text size="xs" c="dimmed" className="tabular-nums">
                            {formatDateTime(log.at)}
                          </Text>
                        </Table.Td>
                        <Table.Td style={{ whiteSpace: 'nowrap' }}>
                          <Badge
                            size="xs"
                            variant="light"
                            color={log.direction === 'CRM→WC' ? 'blue' : 'grape'}
                            leftSection={
                              log.direction === 'CRM→WC' ? (
                                <ArrowUpRight size={10} />
                              ) : (
                                <ArrowDownLeft size={10} />
                              )
                            }
                          >
                            {log.direction}
                          </Badge>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" fw={600}>
                            {log.event}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Badge
                            size="xs"
                            variant="filled"
                            color={log.status === 'OK' ? 'teal' : 'red'}
                          >
                            {log.status}
                          </Badge>
                        </Table.Td>
                        <Table.Td>
                          <Text
                            size="xs"
                            c={log.status === 'ERROR' ? 'red.7' : 'dark'}
                            lineClamp={2}
                          >
                            {log.details}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea.Autosize>
            )}
          </Stack>
        </Paper>
      </Stack>
    </RequirePermission>
  );
}
