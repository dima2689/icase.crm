import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Divider,
  FileButton,
  Group,
  Paper,
  Radio,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArchiveRestore,
  CheckCircle2,
  Database,
  Download,
  FileJson,
  HardDriveDownload,
  KeyRound,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { StaffProfile, StorePoint } from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { SafeModal } from '../../core/ui';
import {
  applyCrmBackup,
  countTotalLearnedScannerRecords,
  CRM_CONFIG_BACKUP_APPLIED_EVENT,
  exportCrmBackup,
  getCurrentLocalSettingsOverview,
  isOwnerTelegramBackupConfigured,
  parseAndValidateBackup,
  sendCrmBackupToOwnerTelegram,
  type BackupRestoreMode,
  type LocalSettingsOverview,
  type ParsedBackupValidationResult,
} from '../../features/settings/configBackupService';
import { TELEGRAM_ALERTS_UPDATED_EVENT } from '../../features/notifications/telegramBotService';
import { useResponsive } from '../../hooks/useResponsive';
import { formatDateTime } from '../../utils/format';
import {
  clearOfflineCatalogCache,
  formatOfflineSyncTimestamp,
  OFFLINE_IDB_NAME,
} from '../../utils/offlineCache';
import {
  useCrmNetworkStatus,
  useOfflineCacheStats,
  warmAndRefreshOfflineCatalogs,
} from '../../utils/offlineCatalogSync';

export interface BackupAndOfflineCacheTabProps {
  staff: StaffProfile;
  stores: StorePoint[];
  selectedStoreId: string | null;
}

function formatApproxSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 КБ';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function BackupAndOfflineCacheTab({
  staff,
  stores,
  selectedStoreId,
}: BackupAndOfflineCacheTabProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const queryClient = useQueryClient();
  const { online } = useCrmNetworkStatus();
  const cacheStats = useOfflineCacheStats();

  const [includeSecrets, setIncludeSecrets] = useState<boolean>(true);
  const [localOverview, setLocalOverview] = useState<LocalSettingsOverview>(() =>
    getCurrentLocalSettingsOverview(),
  );
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    parsed: ParsedBackupValidationResult;
  } | null>(null);
  const [restoreMode, setRestoreMode] = useState<BackupRestoreMode>('merge');
  const [applyingRestore, setApplyingRestore] = useState<boolean>(false);
  const [sendingTelegramBackup, setSendingTelegramBackup] = useState<boolean>(false);
  const [tgBackupConfigured, setTgBackupConfigured] = useState<boolean>(() =>
    isOwnerTelegramBackupConfigured(),
  );
  const [learnedScannerTotal, setLearnedScannerTotal] = useState<number>(() =>
    countTotalLearnedScannerRecords(),
  );
  const [refreshingCache, setRefreshingCache] = useState<boolean>(false);
  const [clearingCache, setClearingCache] = useState<boolean>(false);

  const currentStore = stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null;

  useEffect(() => {
    const syncOverview = () => {
      setLocalOverview(getCurrentLocalSettingsOverview());
      setTgBackupConfigured(isOwnerTelegramBackupConfigured());
      setLearnedScannerTotal(countTotalLearnedScannerRecords());
    };
    window.addEventListener('storage', syncOverview);
    window.addEventListener(CRM_CONFIG_BACKUP_APPLIED_EVENT, syncOverview);
    window.addEventListener(TELEGRAM_ALERTS_UPDATED_EVENT, syncOverview);
    return () => {
      window.removeEventListener('storage', syncOverview);
      window.removeEventListener(CRM_CONFIG_BACKUP_APPLIED_EVENT, syncOverview);
      window.removeEventListener(TELEGRAM_ALERTS_UPDATED_EVENT, syncOverview);
    };
  }, []);

  if (!perms.canManageSettings) {
    return null;
  }

  const handleSendBackupToTelegram = async () => {
    if (!perms.canManageSettings || sendingTelegramBackup) return;
    if (!online) {
      notifications.show({
        color: 'orange',
        title: 'Нет подключения к интернету',
        message: 'Отправка облачного бэкапа в Telegram требует активного интернет-соединения.',
      });
      return;
    }
    setSendingTelegramBackup(true);
    try {
      const res = await sendCrmBackupToOwnerTelegram({
        includeSecrets,
        storeName: currentStore?.name,
      });
      if (!res.ok) {
        notifications.show({
          color: 'red',
          title: 'Не удалось отправить бэкап в Telegram',
          message: res.error || 'Проверьте настройки бота и Chat ID владельца.',
        });
        return;
      }
      setLocalOverview(getCurrentLocalSettingsOverview());
      setLearnedScannerTotal(countTotalLearnedScannerRecords());
      notifications.show({
        color: 'teal',
        title: 'Облачный бэкап отправлен в Telegram',
        message: `Файл ${res.filename} доставлен владельцу в Telegram (обученная база сканера: ${learnedScannerTotal} зап.).`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка отправки в Telegram',
        message: err instanceof Error ? err.message : 'Не удалось передать документ',
      });
    } finally {
      setSendingTelegramBackup(false);
    }
  };

  const handleDownloadBackup = () => {
    try {
      const { filename } = exportCrmBackup({ includeSecrets });
      setLocalOverview(getCurrentLocalSettingsOverview());
      notifications.show({
        color: 'teal',
        title: 'Резервная копия скачана',
        message: includeSecrets
          ? `Файл ${filename} сохранён (включая секретные токены для быстрого переноса кассы).`
          : `Файл ${filename} сохранён (секретные токены скрыты).`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка экспорта настроек',
        message: err instanceof Error ? err.message : 'Не удалось сформировать JSON-файл',
      });
    }
  };

  const handleSelectBackupFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseAndValidateBackup(text);
      setRestoreMode('merge');
      setPendingImport({
        fileName: file.name,
        parsed,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось прочитать файл резервной копии',
        message: err instanceof Error ? err.message : 'Проверьте формат JSON-файла',
      });
    }
  };

  const handleConfirmApplyBackup = () => {
    if (!pendingImport) return;
    setApplyingRestore(true);
    try {
      const { appliedSectionsCount } = applyCrmBackup(
        pendingImport.parsed.backup,
        restoreMode,
        { queryClient },
      );
      setLocalOverview(getCurrentLocalSettingsOverview());
      setPendingImport(null);
      notifications.show({
        color: 'teal',
        title: 'Настройки кассы восстановлены',
        message:
          restoreMode === 'merge'
            ? `Объединено секций: ${appliedSectionsCount}. Уникальные локальные шаблоны и записи TAC сохранены.`
            : `Полностью перезаписано секций из резервной копии: ${appliedSectionsCount}.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка применения резервной копии',
        message: err instanceof Error ? err.message : 'Не удалось записать настройки в браузер',
      });
    } finally {
      setApplyingRestore(false);
    }
  };

  const handleRefreshOfflineCacheNow = async () => {
    if (!online) {
      notifications.show({
        color: 'orange',
        title: 'Нет подключения к интернету',
        message: 'Обновление офлайн-снимка каталога доступно при активном соединении.',
      });
      return;
    }
    setRefreshingCache(true);
    try {
      const updated = await warmAndRefreshOfflineCatalogs({
        queryClient,
        staff,
        currentStore,
      });
      notifications.show({
        color: 'teal',
        title: 'Офлайн-кэш обновлён',
        message: `В IndexedDB сохранено: ${Math.max(updated.catalogProductsCount, updated.stockRowsCount)} товаров/позиций и ${updated.clientsCount} клиентов.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка обновления офлайн-кэша',
        message: err instanceof Error ? err.message : 'Проверьте соединение с сервером',
      });
    } finally {
      setRefreshingCache(false);
    }
  };

  const handleClearOfflineCache = async () => {
    setClearingCache(true);
    try {
      await clearOfflineCatalogCache(queryClient);
      notifications.show({
        color: 'teal',
        title: 'Офлайн-кэш очищен',
        message: 'Локальная база IndexedDB очищена. Настройки кассы и авторизация сохранены.',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось очистить офлайн-кэш',
        message: err instanceof Error ? err.message : 'Повторите попытку',
      });
    } finally {
      setClearingCache(false);
    }
  };

  const totalTacRecords =
    localOverview.tacEntriesCount + localOverview.quickReceiveEntriesCount;
  const cachedPositionsTotal = Math.max(
    cacheStats.catalogProductsCount,
    cacheStats.stockRowsCount,
  );

  return (
    <RequirePermission permission="canManageSettings">
      <Stack gap="md">
        {/* 1. Блок «Перенос настроек кассы (JSON)» */}
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="md">
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
              <Group gap="sm" align="flex-start" wrap="nowrap">
                <ThemeIcon size={38} radius="md" color="blue" variant="light">
                  <FileJson size={20} />
                </ThemeIcon>
                <Box style={{ minWidth: 0 }}>
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text fw={700} size="md">
                      Перенос настроек кассы (JSON)
                    </Text>
                    <Badge size="xs" color="blue" variant="light">
                      Восстановление за 5 секунд
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed" mt={2}>
                    Единый файл со всеми локальными настройками этой точки: шаблоны печати{' '}
                    <b>pdfme</b>, самообучаемая база <b>TAC</b> и память цен приёмки, принтеры{' '}
                    <b>QZ Tray</b>, правила зарплаты, <b>Telegram</b>, <b>Авито XML</b>, СБП и
                    гарантия.
                  </Text>
                </Box>
              </Group>
            </Group>

            {/* Сводка того, что сейчас настроено в браузере на этом ПК */}
            <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
              <Group gap="xs" wrap="wrap" align="center">
                <Text size="xs" fw={600} c="dimmed">
                  Сейчас на этом ПК:
                </Text>
                <Badge variant="white" color="blue" size="sm" className="tabular-nums">
                  Шаблонов pdfme: {localOverview.pdfmeTemplatesCount}
                </Badge>
                <Badge variant="white" color="indigo" size="sm" className="tabular-nums">
                  База TAC и приёмки: {totalTacRecords}
                </Badge>
                {localOverview.hasPayrollRules && (
                  <Badge variant="white" color="teal" size="sm">
                    Правила зарплаты
                  </Badge>
                )}
                {localOverview.hasTelegramConfig && (
                  <Badge variant="white" color="cyan" size="sm">
                    Telegram-бот
                  </Badge>
                )}
                {localOverview.hasMarketingConfig && (
                  <Badge variant="white" color="grape" size="sm">
                    Канал и Авито
                  </Badge>
                )}
                {localOverview.hasWarrantyDefaults && (
                  <Badge variant="white" color="teal" size="sm">
                    Сроки гарантии
                  </Badge>
                )}
                {localOverview.hasQzPrinters && (
                  <Badge variant="white" color="gray" size="sm">
                    Принтеры QZ Tray
                  </Badge>
                )}
                {(localOverview.archivedLocationsCount > 0 ||
                  localOverview.locationOverridesCount > 0) && (
                  <Badge variant="white" color="orange" size="sm">
                    Точки и архив
                  </Badge>
                )}
              </Group>
            </Paper>

            <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
              <Checkbox
                checked={includeSecrets}
                onChange={(event) => setIncludeSecrets(event.currentTarget.checked)}
                label={
                  <Group gap={6} align="center" wrap="wrap">
                    <KeyRound size={14} color="#2563EB" />
                    <Text size="sm" fw={600}>
                      Включать секретные токены (Telegram Bot Token / ключи)
                    </Text>
                  </Group>
                }
                description="Оставьте включённым при переносе настроек на новый кассовый ПК владельцем. Снимите галочку, если передаёте файл шаблонов другому сотруднику."
              />
            </Paper>

            <Group gap="sm" wrap="wrap">
              <Button
                color="blue"
                className="crm-touch-btn"
                style={{ flex: isMobile ? '1 1 100%' : undefined }}
                leftSection={<Download size={16} />}
                onClick={handleDownloadBackup}
              >
                Скачать резервную копию (.json)
              </Button>

              {perms.canManageSettings && (
                <Tooltip
                  disabled={tgBackupConfigured && online}
                  label={
                    !online
                      ? 'Нет подключения к интернету'
                      : 'Сначала укажите Bot Token и Chat ID владельца во вкладке «Telegram»'
                  }
                  withArrow
                >
                  <Box
                    component="span"
                    style={{
                      display: 'inline-flex',
                      flex: isMobile ? '1 1 100%' : undefined,
                    }}
                  >
                    <Button
                      color="cyan"
                      variant="light"
                      fullWidth={isMobile}
                      className="crm-touch-btn"
                      leftSection={<Send size={16} />}
                      loading={sendingTelegramBackup}
                      disabled={!tgBackupConfigured || !online}
                      data-testid="send-backup-telegram-btn"
                      onClick={() => void handleSendBackupToTelegram()}
                    >
                      Отправить бэкап настроек в Telegram
                    </Button>
                  </Box>
                </Tooltip>
              )}

              <FileButton
                accept="application/json,.json"
                onChange={(file) => void handleSelectBackupFile(file)}
              >
                {(props) => (
                  <Button
                    {...props}
                    variant="default"
                    className="crm-touch-btn"
                    style={{ flex: isMobile ? '1 1 100%' : undefined }}
                    leftSection={<Upload size={16} />}
                  >
                    Восстановить из файла (.json)
                  </Button>
                )}
              </FileButton>
            </Group>
          </Stack>
        </Paper>

        {/* 2. Блок «Офлайн-кэш каталога (IndexedDB)» */}
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="md">
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
              <Group gap="sm" align="flex-start" wrap="nowrap">
                <ThemeIcon size={38} radius="md" color="teal" variant="light">
                  <Database size={20} />
                </ThemeIcon>
                <Box style={{ minWidth: 0 }}>
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text fw={700} size="md">
                      Офлайн-кэш каталога (IndexedDB)
                    </Text>
                    <Badge
                      size="xs"
                      color={online ? 'teal' : 'orange'}
                      variant="light"
                      leftSection={online ? <Wifi size={11} /> : <WifiOff size={11} />}
                    >
                      {online ? 'Сеть активна' : 'Офлайн-режим'}
                    </Badge>
                    <Badge size="xs" color="gray" variant="outline" className="mono-imei">
                      {OFFLINE_IDB_NAME}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed" mt={2}>
                    Автоматически сохраняет каталог моделей, цены, остатки склада, торговые точки и
                    клиентов в локальную базу браузера. При обрыве интернета касса продолжает искать
                    товары и проверять цены без белого экрана.
                  </Text>
                </Box>
              </Group>
            </Group>

            <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="sm">
              <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                <Text size="11px" fw={700} c="dimmed" tt="uppercase">
                  Последнее обновление
                </Text>
                <Text size="md" fw={700} mt={4} className="tabular-nums">
                  {cacheStats.lastSyncedAt
                    ? formatOfflineSyncTimestamp(cacheStats.lastSyncedAt)
                    : 'Ещё не создан'}
                </Text>
                <Text size="11px" c="dimmed" mt={2} className="tabular-nums">
                  {cacheStats.lastSyncedAt
                    ? formatDateTime(cacheStats.lastSyncedAt)
                    : 'Нажмите «Обновить кэш сейчас»'}
                </Text>
              </Paper>

              <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                <Text size="11px" fw={700} c="dimmed" tt="uppercase">
                  Товары и остатки
                </Text>
                <Text size="md" fw={700} c="blue.7" mt={4} className="tabular-nums">
                  {cachedPositionsTotal} поз.
                </Text>
                <Text size="11px" c="dimmed" mt={2} className="tabular-nums">
                  Моделей: {cacheStats.catalogProductsCount} · Строк склада:{' '}
                  {cacheStats.stockRowsCount}
                </Text>
              </Paper>

              <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                <Text size="11px" fw={700} c="dimmed" tt="uppercase">
                  Клиенты и точки
                </Text>
                <Text size="md" fw={700} c="teal.7" mt={4} className="tabular-nums">
                  {cacheStats.clientsCount} кл.
                </Text>
                <Text size="11px" c="dimmed" mt={2} className="tabular-nums">
                  Категорий: {cacheStats.categoriesCount} · Точек: {cacheStats.storesCount}
                </Text>
              </Paper>

              <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                <Text size="11px" fw={700} c="dimmed" tt="uppercase">
                  Объём снимка IndexedDB
                </Text>
                <Text size="md" fw={700} mt={4} className="tabular-nums">
                  {formatApproxSize(cacheStats.approxBytes)}
                </Text>
                <Text size="11px" c="dimmed" mt={2} className="tabular-nums">
                  Таблиц справочников: {cacheStats.queriesCount}
                </Text>
              </Paper>
            </SimpleGrid>

            <Group gap="sm" wrap="wrap">
              <Tooltip
                disabled={online}
                label="Нет подключения к интернету"
                withArrow
              >
                <Box
                  component="span"
                  style={{
                    display: 'inline-flex',
                    flex: isMobile ? '1 1 100%' : undefined,
                  }}
                >
                  <Button
                    color="teal"
                    variant="light"
                    fullWidth={isMobile}
                    className="crm-touch-btn"
                    leftSection={<HardDriveDownload size={16} />}
                    loading={refreshingCache}
                    disabled={!online}
                    onClick={() => void handleRefreshOfflineCacheNow()}
                  >
                    Обновить кэш сейчас
                  </Button>
                </Box>
              </Tooltip>

              <Button
                variant="default"
                color="gray"
                className="crm-touch-btn"
                style={{ flex: isMobile ? '1 1 100%' : undefined }}
                leftSection={<Trash2 size={16} />}
                loading={clearingCache}
                disabled={cacheStats.queriesCount === 0 && !cacheStats.lastSyncedAt}
                onClick={() => void handleClearOfflineCache()}
              >
                Очистить офлайн-кэш
              </Button>
            </Group>
          </Stack>
        </Paper>

        {/* Модалка предпросмотра и подтверждения восстановления из JSON */}
        <SafeModal
          closeOnClickOutside={false}
          opened={Boolean(pendingImport)}
          onClose={() => {
            if (!applyingRestore) setPendingImport(null);
          }}
          fullScreen={isMobile}
          centered
          size="lg"
          title={
            <Group gap="xs" wrap="nowrap">
              <ThemeIcon size={28} radius="md" color="blue" variant="light">
                <ArchiveRestore size={16} />
              </ThemeIcon>
              <Text fw={700} size="md">
                Восстановление настроек кассы из JSON
              </Text>
            </Group>
          }
        >
          {pendingImport && (
            <Stack gap="md">
              <Alert
                color="blue"
                variant="light"
                icon={<CheckCircle2 size={18} />}
                title={pendingImport.parsed.summaryText}
              >
                <Text size="xs">
                  Файл: <b>{pendingImport.fileName}</b> · Создан:{' '}
                  <span className="tabular-nums">
                    {formatDateTime(pendingImport.parsed.backup.exportedAt)}
                  </span>
                </Text>
              </Alert>

              <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                <Stack gap={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Обнаруженные секции ({pendingImport.parsed.sectionItems.length})
                  </Text>
                  {pendingImport.parsed.sectionItems.map((sec) => (
                    <Group
                      key={sec.key}
                      justify="space-between"
                      align="center"
                      wrap="wrap"
                      gap="xs"
                      py={4}
                    >
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Text size="xs" fw={600}>
                          {sec.label}
                        </Text>
                        <Text size="11px" c="dimmed">
                          {sec.detail}
                        </Text>
                      </Box>
                      {sec.containsSecret && (
                        <Badge
                          size="xs"
                          color="teal"
                          variant="light"
                          leftSection={<ShieldCheck size={10} />}
                        >
                          С токеном
                        </Badge>
                      )}
                    </Group>
                  ))}
                </Stack>
              </Paper>

              <Divider color="#E2E8F0" />

              <Radio.Group
                value={restoreMode}
                onChange={(val) => setRestoreMode(val as BackupRestoreMode)}
                label="Режим применения настроек"
                description="Выберите, как поступить с уже существующими записями в этом браузере"
              >
                <Stack gap="xs" mt="xs">
                  <Paper
                    p="sm"
                    style={{
                      border:
                        restoreMode === 'merge' ? '1px solid #2563EB' : '1px solid #E2E8F0',
                      backgroundColor: restoreMode === 'merge' ? '#EFF6FF' : '#FFFFFF',
                      cursor: 'pointer',
                    }}
                    onClick={() => setRestoreMode('merge')}
                  >
                    <Radio
                      value="merge"
                      label={
                        <Text size="sm" fw={600}>
                          Объединить (рекомендуется)
                        </Text>
                      }
                      description="Аккуратно объединяет базу TAC, память приёмки и шаблоны pdfme, не затирая уникальные локальные записи и существующие токены."
                    />
                  </Paper>

                  <Paper
                    p="sm"
                    style={{
                      border:
                        restoreMode === 'replace' ? '1px solid #EA580C' : '1px solid #E2E8F0',
                      backgroundColor: restoreMode === 'replace' ? '#FFF7ED' : '#FFFFFF',
                      cursor: 'pointer',
                    }}
                    onClick={() => setRestoreMode('replace')}
                  >
                    <Radio
                      value="replace"
                      color="orange"
                      label={
                        <Text size="sm" fw={600}>
                          Перезаписать
                        </Text>
                      }
                      description="Полностью восстанавливает все найденные в файле секции один-в-один поверх текущих настроек браузера."
                    />
                  </Paper>
                </Stack>
              </Radio.Group>

              <Group justify="flex-end" grow={isMobile} gap="xs" className="crm-sticky-modal-footer">
                <Button
                  variant="default"
                  className="crm-touch-btn"
                  disabled={applyingRestore}
                  onClick={() => setPendingImport(null)}
                >
                  Отмена
                </Button>
                <Button
                  color={restoreMode === 'replace' ? 'orange' : 'blue'}
                  className="crm-touch-btn"
                  loading={applyingRestore}
                  leftSection={<RefreshCw size={16} />}
                  onClick={handleConfirmApplyBackup}
                >
                  {restoreMode === 'merge' ? 'Объединить и применить' : 'Перезаписать настройки'}
                </Button>
              </Group>
            </Stack>
          )}
        </SafeModal>
      </Stack>
    </RequirePermission>
  );
}
