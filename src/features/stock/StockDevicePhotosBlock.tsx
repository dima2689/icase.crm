import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Image,
  Modal,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  CloudUpload,
  Globe,
  ImagePlus,
  Info,
  Star,
  X,
  ZoomIn,
} from 'lucide-react';
import type { StockRow } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useResponsive } from '../../hooks/useResponsive';
import { compressMultiplePhotos, formatFileSize } from '../../utils/imageCompression';
import { useWpMediaConfig } from '../../services/woocommerce/wpMediaConfig';
import {
  stockRowToUsedSyncTarget,
  syncUsedItemPhotosToWooCommerce,
} from '../../services/woocommerce/wpMediaSync';
import {
  appendUnifiedStockItemPhotos,
  deleteUnifiedStockItemPhoto,
  getStockPhotoItemId,
  getUsedItemPhotoSummarySync,
  loadUnifiedStockItemPhotos,
  MAX_STOCK_DEVICE_PHOTOS,
  moveUnifiedStockPhoto,
  setPrimaryUnifiedStockPhoto,
  STOCK_PHOTOS_UPDATED_EVENT,
  type UnifiedStockPhotoEntry,
  useUsedPhotosMetaMap,
} from '../../services/stock/stockPhotoStorage';

export interface StockDevicePhotosBlockProps {
  row: StockRow;
  compact?: boolean;
  /** Явное состояние из формы редактирования ('used' | 'new') */
  effectiveCondition?: 'used' | 'new';
  /** Актуальные несохранённые поля из EditStockItemModal для привязки к WooCommerce */
  draftOverrides?: {
    model?: string;
    sku?: string;
    imei?: string;
    serialNo?: string;
  };
  /** Внешнее управление чекбоксом «Сразу обновить фото на сайте (icase52.ru)» (из EditStockItemModal) */
  autoSyncChecked?: boolean;
  onAutoSyncChange?: (checked: boolean) => void;
  /** Показывать кнопку ручной выгрузки «Отправить фото на сайт» */
  showManualSyncButton?: boolean;
  /** Разрешение на изменение фотографий (по умолчанию canManageStock || canReceiveStock) */
  canEdit?: boolean;
}

interface GalleryPreviewCardItem {
  entry: UnifiedStockPhotoEntry;
  displayUrl: string;
  isObjectUrl: boolean;
}

export function StockDevicePhotosBlock({
  row,
  compact = false,
  effectiveCondition,
  draftOverrides,
  autoSyncChecked,
  onAutoSyncChange,
  showManualSyncButton = true,
  canEdit: canEditProp,
}: StockDevicePhotosBlockProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions();
  const canEdit = canEditProp ?? (perms.canManageStock || perms.canReceiveStock);

  const resolvedCondition = effectiveCondition ?? row.conditionKind;
  const itemId = getStockPhotoItemId(row);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const { config: wpConfig, isConfigured: wpConfigured, updateConfig } = useWpMediaConfig();
  const metaMap = useUsedPhotosMetaMap();

  const [entries, setEntries] = useState<UnifiedStockPhotoEntry[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [compressing, setCompressing] = useState<{ done: number; total: number } | null>(null);
  const [syncingProgress, setSyncingProgress] = useState<{
    phase: 'upload' | 'bind';
    done: number;
    total: number;
  } | null>(null);
  const [zoomedPhoto, setZoomedPhoto] = useState<{ url: string; caption: string } | null>(null);

  const [internalAutoSync, setInternalAutoSync] = useState<boolean>(
    () => wpConfigured && wpConfig.autoSyncUsedPhotos,
  );

  useEffect(() => {
    setInternalAutoSync(wpConfigured && wpConfig.autoSyncUsedPhotos);
  }, [wpConfigured, wpConfig.autoSyncUsedPhotos]);

  const effectiveAutoSync =
    wpConfigured && (autoSyncChecked !== undefined ? autoSyncChecked : internalAutoSync);

  const handleToggleAutoSync = (checked: boolean) => {
    if (onAutoSyncChange) {
      onAutoSyncChange(checked);
    } else {
      setInternalAutoSync(checked);
    }
    if (wpConfigured) {
      updateConfig({ autoSyncUsedPhotos: checked });
    }
  };

  useEffect(() => {
    if (resolvedCondition !== 'used') {
      setEntries([]);
      return;
    }

    let active = true;
    const refresh = () => {
      void loadUnifiedStockItemPhotos({
        ...row,
        conditionKind: 'used',
      }).then((loaded) => {
        if (active) setEntries(loaded);
      });
    };
    refresh();

    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ itemId?: string }>).detail;
      if (!detail?.itemId || detail.itemId === itemId) {
        refresh();
      }
    };

    window.addEventListener(STOCK_PHOTOS_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(STOCK_PHOTOS_UPDATED_EVENT, onUpdated);
    };
  }, [itemId, resolvedCondition, row]);

  const previewItems = useMemo<GalleryPreviewCardItem[]>(
    () =>
      entries.map((entry) => {
        if (entry.blob instanceof Blob) {
          return {
            entry,
            displayUrl: URL.createObjectURL(entry.blob),
            isObjectUrl: true,
          };
        }
        return {
          entry,
          displayUrl: entry.url || '',
          isObjectUrl: false,
        };
      }),
    [entries],
  );

  useEffect(() => {
    return () => {
      for (const item of previewItems) {
        if (item.isObjectUrl && item.displayUrl) {
          URL.revokeObjectURL(item.displayUrl);
        }
      }
    };
  }, [previewItems]);

  const summary = useMemo(
    () =>
      getUsedItemPhotoSummarySync(
        {
          ...row,
          conditionKind: resolvedCondition === 'used' ? 'used' : 'new',
        },
        metaMap,
      ),
    [row, resolvedCondition, metaMap],
  );

  const savingsStats = useMemo(() => {
    let orig = 0;
    let comp = 0;
    for (const rec of entries) {
      orig += rec.originalSize || rec.blob?.size || 0;
      comp += rec.compressedSize || rec.blob?.size || 0;
    }
    const pct = orig > 0 && comp > 0 ? Math.max(0, Math.round((1 - comp / orig) * 100)) : 0;
    return { orig, comp, pct };
  }, [entries]);

  // Жёсткая защита: для новых товаров блок синхронизации фото с сайтом никогда не рендерится
  if (resolvedCondition !== 'used') {
    return null;
  }

  const runSiteSync = async (targetEntries?: UnifiedStockPhotoEntry[]) => {
    if (!canEdit) return;
    const listToSync = targetEntries ?? entries;
    if (listToSync.length === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Нет фотографий для выгрузки',
        message: 'Сначала добавьте хотя бы одно фото Б/У устройства.',
      });
      return;
    }

    setSyncingProgress({ phase: 'upload', done: 0, total: listToSync.length });
    try {
      const target = stockRowToUsedSyncTarget(row, {
        condition: 'used',
        model: draftOverrides?.model?.trim() || row.model,
        sku: draftOverrides?.sku !== undefined ? draftOverrides.sku.trim() : row.sku,
        imei: draftOverrides?.imei !== undefined ? draftOverrides.imei.trim() : row.imei,
        serialNo:
          draftOverrides?.serialNo !== undefined ? draftOverrides.serialNo.trim() : row.serialNo,
      });

      const res = await syncUsedItemPhotosToWooCommerce(target, listToSync, {
        onProgress: (info) => setSyncingProgress(info),
      });

      setEntries(res.photos);
      notifications.show({
        color: 'teal',
        title: 'Фотографии Б/У обновлены на сайте',
        message: `Загружено ${res.totalGalleryCount} фото на сайт (обложка + галерея обновлены)`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось отправить фото на сайт',
        message:
          err instanceof Error
            ? err.message
            : 'Проверьте настройки WordPress Media и SKU товара',
      });
    } finally {
      setSyncingProgress(null);
    }
  };

  const handleFilesSelected = async (fileList: FileList | File[] | null) => {
    if (!canEdit || !fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList).filter(
      (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name),
    );
    if (incoming.length === 0) return;

    const slotsLeft = Math.max(0, MAX_STOCK_DEVICE_PHOTOS - entries.length);
    if (slotsLeft === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Достигнут лимит галереи',
        message: `Максимум ${MAX_STOCK_DEVICE_PHOTOS} фотографий на одно Б/У устройство.`,
      });
      return;
    }

    const batch = incoming.slice(0, slotsLeft);
    setCompressing({ done: 0, total: batch.length });

    try {
      const result = await compressMultiplePhotos(batch, 'stock', (done, total) => {
        setCompressing({ done, total });
      });

      let updatedList = entries;
      if (result.results.length > 0) {
        updatedList = await appendUnifiedStockItemPhotos(
          {
            ...row,
            conditionKind: 'used',
            sku: draftOverrides?.sku !== undefined ? draftOverrides.sku : row.sku,
            imei: draftOverrides?.imei !== undefined ? draftOverrides.imei : row.imei,
          },
          result.results,
        );
        setEntries(updatedList);
      }

      if (result.failedFiles.length > 0) {
        notifications.show({
          color: 'orange',
          title: 'Часть снимков не удалось обработать',
          message: result.failedFiles.map((f) => f.reason).join('; '),
        });
      }

      // Если блок открыт в шторке Склада (не внутри несохранённой формы EditStockItemModal) и включено автообновление — сразу отправляем на сайт
      if (
        result.results.length > 0 &&
        effectiveAutoSync &&
        wpConfigured &&
        onAutoSyncChange === undefined
      ) {
        await runSiteSync(updatedList);
      }
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка обработки фото',
        message:
          err instanceof Error
            ? err.message
            : 'Не удалось обработать выбранное изображение',
      });
    } finally {
      setCompressing(null);
    }
  };

  const handleDrop = (ev: DragEvent<HTMLDivElement>) => {
    ev.preventDefault();
    setIsDragOver(false);
    if (!canEdit) return;
    if (ev.dataTransfer?.files?.length) {
      void handleFilesSelected(ev.dataTransfer.files);
    }
  };

  const handleMakePrimary = async (photoId: string) => {
    if (!canEdit) return;
    const next = await setPrimaryUnifiedStockPhoto({ ...row, conditionKind: 'used' }, photoId);
    setEntries(next);
  };

  const handleMove = async (photoId: string, direction: 'left' | 'right') => {
    if (!canEdit) return;
    const next = await moveUnifiedStockPhoto(
      { ...row, conditionKind: 'used' },
      photoId,
      direction,
    );
    setEntries(next);
  };

  const handleDelete = async (photoId: string) => {
    if (!canEdit) return;
    const next = await deleteUnifiedStockItemPhoto({ ...row, conditionKind: 'used' }, photoId);
    setEntries(next);
  };

  const siteHostLabel = useMemo(() => {
    try {
      if (wpConfig.siteUrl) {
        return new URL(wpConfig.siteUrl).hostname;
      }
    } catch {
      // ignore invalid URL
    }
    return 'icase52.ru';
  }, [wpConfig.siteUrl]);

  const hasUnsyncedChanges = entries.length > 0 && !summary.allSynced;
  const isBusy = Boolean(compressing) || Boolean(syncingProgress);

  return (
    <Paper
      withBorder
      radius="md"
      p={compact ? 'sm' : 'md'}
      style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
      data-testid="used-device-photos-block"
    >
      <Stack gap="xs">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          style={{ display: 'none' }}
          aria-label="Добавить фото Б/У товара"
          onChange={(e) => {
            void handleFilesSelected(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          style={{ display: 'none' }}
          aria-label="Сфотографировать Б/У устройство камерой"
          onChange={(e) => {
            void handleFilesSelected(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />

        {/* Заголовок блока и кнопки добавления фото */}
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Group gap={6} wrap="wrap" align="center">
            <Camera size={16} color="#0D9488" />
            <Text size="xs" fw={700} tt="uppercase" c="dark">
              Фотографии для сайта (Б/У)
            </Text>
            <Badge size="xs" variant="light" color="blue" className="tabular-nums">
              {entries.length}/{MAX_STOCK_DEVICE_PHOTOS}
            </Badge>
            {entries.length > 0 && (
              <Badge
                size="xs"
                variant="light"
                color={summary.allSynced ? 'teal' : 'gray'}
                leftSection={summary.allSynced ? <CheckCircle2 size={10} /> : <Globe size={10} />}
              >
                {summary.allSynced
                  ? 'Синхронизировано с сайтом'
                  : summary.syncedCount > 0
                    ? `На сайте: ${summary.syncedCount}/${entries.length} (обновите порядок)`
                    : 'Локально (не отправлено)'}
              </Badge>
            )}
          </Group>

          {canEdit && (
            <Group gap={6} wrap="wrap">
              {isMobile && (
                <Button
                  type="button"
                  size="compact-xs"
                  variant="light"
                  color="blue"
                  leftSection={<Camera size={13} />}
                  disabled={isBusy || entries.length >= MAX_STOCK_DEVICE_PHOTOS}
                  onClick={() => cameraInputRef.current?.click()}
                >
                  Камера
                </Button>
              )}
              <Button
                type="button"
                size="compact-xs"
                variant="light"
                color="teal"
                leftSection={<ImagePlus size={13} />}
                loading={Boolean(compressing)}
                disabled={isBusy || entries.length >= MAX_STOCK_DEVICE_PHOTOS}
                onClick={() => fileInputRef.current?.click()}
              >
                Добавить фото
              </Button>
            </Group>
          )}
        </Group>

        {/* Зона Drag-and-Drop / быстрой загрузки с телефона */}
        {canEdit && entries.length < MAX_STOCK_DEVICE_PHOTOS && (
          <Paper
            p="xs"
            radius="md"
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            onClick={() => {
              if (!isBusy) fileInputRef.current?.click();
            }}
            style={{
              cursor: isBusy ? 'default' : 'pointer',
              backgroundColor: isDragOver ? '#F0FDFA' : '#F8FAFC',
              border: isDragOver ? '1.5px dashed #0D9488' : '1.5px dashed #CBD5E1',
              transition: 'border-color 120ms ease, background-color 120ms ease',
            }}
          >
            <Group justify="space-between" align="center" wrap="wrap" gap={6}>
              <Text size="xs" c="dimmed">
                {isMobile
                  ? 'Нажмите, чтобы снять Б/У устройство на телефон или выбрать фото из галереи (автосжатие JPEG до 350 КБ)'
                  : 'Перетащите реальные фото Б/У устройства сюда или нажмите «Добавить фото» (автосжатие JPEG до 350 КБ, 1600px, EXIF)'}
              </Text>
            </Group>
          </Paper>
        )}

        {/* Прогресс сжатия */}
        {compressing && (
          <Box>
            <Text size="xs" fw={600} c="teal.8" mb={4} className="tabular-nums">
              Сжимаем... ({Math.min(compressing.done + 1, compressing.total)} из{' '}
              {compressing.total})
            </Text>
            <Progress
              size="sm"
              color="teal"
              animated
              value={Math.round((compressing.done / Math.max(1, compressing.total)) * 100)}
            />
          </Box>
        )}

        {/* Прогресс выгрузки в WordPress / WooCommerce */}
        {syncingProgress && (
          <Box>
            <Text size="xs" fw={600} c="blue.7" mb={4} className="tabular-nums">
              {syncingProgress.phase === 'upload'
                ? `Загрузка в Медиабиблиотеку WordPress (${syncingProgress.done}/${syncingProgress.total})...`
                : 'Обновление обложки и галереи товара в WooCommerce...'}
            </Text>
            <Progress
              size="sm"
              color="blue"
              animated
              value={
                syncingProgress.phase === 'bind'
                  ? 95
                  : Math.max(
                      12,
                      Math.round(
                        (syncingProgress.done / Math.max(1, syncingProgress.total)) * 88,
                      ),
                    )
              }
            />
          </Box>
        )}

        {/* Сетка миниатюр с выбором главного фото, сортировкой ← / →, лайтбоксом и статусами */}
        {previewItems.length > 0 && (
          <SimpleGrid cols={{ base: 2, xs: 3, sm: compact ? 4 : 3 }} spacing="xs">
            {previewItems.map(({ entry, displayUrl }, idx) => {
              const isCover = idx === 0;
              const isOnSite = Boolean(entry.isSynced && (entry.wpMediaId || entry.url));

              return (
                <Paper
                  key={entry.id}
                  p={6}
                  radius="md"
                  withBorder
                  style={{
                    borderColor: isCover ? '#0D9488' : '#E2E8F0',
                    backgroundColor: isCover ? '#F0FDFA' : '#FFFFFF',
                  }}
                >
                  <Stack gap={6}>
                    <Box
                      pos="relative"
                      style={{
                        width: '100%',
                        aspectRatio: '1 / 1',
                        borderRadius: 6,
                        overflow: 'hidden',
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#F1F5F9',
                        cursor: displayUrl ? 'zoom-in' : 'default',
                      }}
                      onClick={() => {
                        if (displayUrl) {
                          setZoomedPhoto({
                            url: displayUrl,
                            caption: `${row.model} — фото ${idx + 1}${isCover ? ' (Главное)' : ''}`,
                          });
                        }
                      }}
                    >
                      {displayUrl && (
                        <Image
                          src={displayUrl}
                          alt={`${row.model} фото ${idx + 1}`}
                          w="100%"
                          h="100%"
                          fit="cover"
                        />
                      )}

                      {/* Бейдж «Главное» на первом кадре (обложка карточки на сайте) */}
                      {isCover && (
                        <Badge
                          size="xs"
                          color="teal"
                          variant="filled"
                          pos="absolute"
                          top={4}
                          left={4}
                          style={{ pointerEvents: 'none', boxShadow: '0 2px 6px rgba(0,0,0,0.22)' }}
                        >
                          Главное
                        </Badge>
                      )}

                      {/* Кнопка × (удалить) */}
                      {canEdit && (
                        <ActionIcon
                          type="button"
                          size={22}
                          radius="xl"
                          color="red"
                          variant="filled"
                          pos="absolute"
                          top={4}
                          right={4}
                          disabled={isBusy}
                          aria-label={`Удалить фото ${idx + 1}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(entry.id);
                          }}
                        >
                          <X size={12} />
                        </ActionIcon>
                      )}

                      {/* Мини-статус: зелёная точка/бейдж «На сайте» или серый «Не отправлено» */}
                      <Box
                        pos="absolute"
                        bottom={4}
                        left={4}
                        right={26}
                        style={{ pointerEvents: 'none' }}
                      >
                        <Badge
                          size="xs"
                          variant="filled"
                          color={isOnSite ? 'teal' : 'dark'}
                          styles={{
                            root: {
                              backgroundColor: isOnSite
                                ? 'rgba(13, 148, 136, 0.92)'
                                : 'rgba(51, 65, 85, 0.85)',
                              maxWidth: '100%',
                            },
                          }}
                        >
                          {isOnSite ? '● На сайте' : 'Не отправлено'}
                        </Badge>
                      </Box>

                      <Box
                        pos="absolute"
                        bottom={4}
                        right={4}
                        style={{
                          backgroundColor: 'rgba(15, 23, 42, 0.58)',
                          borderRadius: 4,
                          padding: 3,
                          display: 'flex',
                          pointerEvents: 'none',
                        }}
                      >
                        <ZoomIn size={11} color="#FFFFFF" />
                      </Box>
                    </Box>

                    {/* Панель управления порядком и главным фото */}
                    {canEdit && (
                      <Group justify="space-between" gap={4} wrap="nowrap">
                        <Tooltip label="Сдвинуть влево (←)" withArrow>
                          <ActionIcon
                            type="button"
                            size="sm"
                            variant="default"
                            disabled={idx === 0 || isBusy}
                            aria-label={`Сдвинуть фото ${idx + 1} влево`}
                            onClick={() => void handleMove(entry.id, 'left')}
                          >
                            <ArrowLeft size={13} />
                          </ActionIcon>
                        </Tooltip>

                        <Tooltip
                          label={
                            isCover
                              ? 'Главное фото (обложка на сайте)'
                              : 'Сделать главным (обложкой на сайте)'
                          }
                          withArrow
                        >
                          <ActionIcon
                            type="button"
                            size="sm"
                            variant={isCover ? 'filled' : 'light'}
                            color={isCover ? 'teal' : 'yellow'}
                            disabled={isCover || isBusy}
                            aria-label={`Сделать главным фото ${idx + 1}`}
                            onClick={() => void handleMakePrimary(entry.id)}
                          >
                            <Star size={13} fill={isCover ? 'currentColor' : 'none'} />
                          </ActionIcon>
                        </Tooltip>

                        <Tooltip label="Сдвинуть вправо (→)" withArrow>
                          <ActionIcon
                            type="button"
                            size="sm"
                            variant="default"
                            disabled={idx === previewItems.length - 1 || isBusy}
                            aria-label={`Сдвинуть фото ${idx + 1} вправо`}
                            onClick={() => void handleMove(entry.id, 'right')}
                          >
                            <ArrowRight size={13} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    )}
                  </Stack>
                </Paper>
              );
            })}
          </SimpleGrid>
        )}

        {/* Статистика сжатия и синхронизация с сайтом */}
        {entries.length > 0 && savingsStats.comp > 0 && (
          <Group gap={6} wrap="wrap" align="center">
            <Badge
              size="sm"
              variant="light"
              color="teal"
              leftSection={<CheckCircle2 size={12} />}
              className="tabular-nums"
            >
              {savingsStats.pct > 0
                ? `Сжато JPEG: ${formatFileSize(savingsStats.orig)} → ${formatFileSize(savingsStats.comp)} (−${savingsStats.pct}%)`
                : `Вес галереи: ${formatFileSize(savingsStats.comp)} (JPEG)`}
            </Badge>
            <Text size="11px" c="dimmed">
              Автоподстановка в сайт, Авито XML и Telegram
            </Text>
          </Group>
        )}

        {canEdit && (
          <Stack gap="xs" pt={2}>
            {wpConfigured ? (
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Checkbox
                  size="xs"
                  color="teal"
                  checked={effectiveAutoSync}
                  onChange={(e) => handleToggleAutoSync(e.currentTarget.checked)}
                  label={`Сразу обновить фото на сайте (${siteHostLabel})`}
                />

                {showManualSyncButton && entries.length > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    color={hasUnsyncedChanges ? 'blue' : 'teal'}
                    variant={hasUnsyncedChanges ? 'filled' : 'light'}
                    leftSection={<CloudUpload size={14} />}
                    loading={Boolean(syncingProgress)}
                    disabled={isBusy}
                    onClick={() => void runSiteSync()}
                  >
                    Отправить фото на сайт
                  </Button>
                )}
              </Group>
            ) : (
              <Alert
                color="blue"
                variant="light"
                icon={<Info size={15} />}
                py={8}
                px="xs"
              >
                <Text size="xs">
                  Настройте пароль приложения WordPress в Настройках для автовыгрузки на сайт.
                  Загруженные снимки уже сжаты и надёжно сохранены локально (доступны для Telegram).
                </Text>
              </Alert>
            )}
          </Stack>
        )}
      </Stack>

      <Modal
        closeOnClickOutside={false}
        opened={Boolean(zoomedPhoto)}
        onClose={() => setZoomedPhoto(null)}
        size="lg"
        fullScreen={isMobile}
        centered
        title={zoomedPhoto?.caption || row.model}
      >
        {zoomedPhoto && (
          <Image
            src={zoomedPhoto.url}
            alt={zoomedPhoto.caption}
            fit="contain"
            mah="76vh"
            radius="md"
          />
        )}
      </Modal>
    </Paper>
  );
}
