import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  FileButton,
  Group,
  Image,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  Check,
  Copy,
  Download,
  ImagePlus,
  Send,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { StockRow } from '../../api/types';
import { useModuleConfig } from '../../core/config';
import { MoneyInput, SafeModal } from '../../core/ui';
import { useResponsive } from '../../hooks/useResponsive';
import {
  AVITO_CARD_FORMATS,
  buildAvitoCardFilename,
  exportCanvasToPngBlob,
  extractAvitoConditionBadge,
  extractAvitoSubtitleFromRow,
  loadCorsSafeImage,
  releaseCanvasMemory,
  renderAvitoCardToCanvas,
  type AvitoCardFormat,
} from './avitoCardCanvas';
import { loadUnifiedStockItemPhotos } from '../../services/stock/stockPhotoStorage';

export interface AvitoCardGeneratorModalProps {
  row: StockRow | null;
  opened: boolean;
  onClose: () => void;
  extraPhotoUrls?: string[];
  storeAddressLabel?: string;
  /** Передаёт сгенерированный PNG File в PublishTelegramModal */
  onSendToTelegram?: (row: StockRow, generatedCardFile: File) => void;
}

interface SelectableCardPhoto {
  id: string;
  label: string;
  blob: Blob | null;
  remoteUrl?: string;
  thumbUrl: string;
  ownsObjectUrl: boolean;
}

function buildDefaultCardTitle(row: StockRow): string {
  const base = row.model.trim();
  const lower = base.toLowerCase();
  const parts = [base];
  if (row.memory?.trim() && !lower.includes(row.memory.trim().toLowerCase())) {
    parts.push(row.memory.trim());
  }
  if (row.color?.trim() && !lower.includes(row.color.trim().toLowerCase())) {
    parts.push(row.color.trim());
  }
  return parts.join(' ').replace(/\s*\(Б\/У\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
}

export function AvitoCardGeneratorModal({
  row,
  opened,
  onClose,
  extraPhotoUrls = [],
  storeAddressLabel = 'Дзержинск • ТЦ «Союз», 1 этаж',
  onSendToTelegram,
}: AvitoCardGeneratorModalProps) {
  const { isMobile } = useResponsive();
  const { sectionConfig: tradeInCfg } = useModuleConfig('tradeIn');
  const resolvedFooterText = (tradeInCfg.logic.avitoDefaultFooterText || storeAddressLabel)
    .replace(/\u0440\u0430\u0441\u0441\u0440\u043e\u0447\u043a[\u0430-\u044f\u0451]*/giu, '')
    .trim();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [format, setFormat] = useState<AvitoCardFormat>('avito_4_3');
  const [title, setTitle] = useState('');
  const [priceRub, setPriceRub] = useState<number>(0);
  const [batteryPercent, setBatteryPercent] = useState<number | string>('');
  const [subtitle, setSubtitle] = useState('');
  const [conditionBadge, setConditionBadge] = useState('Отличное');

  const [showWarranty, setShowWarranty] = useState(true);
  const [showDataTransfer, setShowDataTransfer] = useState(true);
  const [showAddress, setShowAddress] = useState(true);
  const [showBatteryBadge, setShowBatteryBadge] = useState(true);

  const [photoOptions, setPhotoOptions] = useState<SelectableCardPhoto[]>([]);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [imageLoadError, setImageLoadError] = useState<string | null>(null);
  const [exportingAction, setExportingAction] = useState<
    'download' | 'copy' | 'telegram' | null
  >(null);

  const photoOptionsRef = useRef<SelectableCardPhoto[]>([]);
  photoOptionsRef.current = photoOptions;

  const revokePhotoThumbs = useCallback((items: SelectableCardPhoto[]) => {
    for (const item of items) {
      if (item.ownsObjectUrl && item.thumbUrl.startsWith('blob:')) {
        URL.revokeObjectURL(item.thumbUrl);
      }
    }
  }, []);

  useEffect(() => {
    if (!opened) {
      if (photoOptionsRef.current.length > 0) {
        revokePhotoThumbs(photoOptionsRef.current);
        setPhotoOptions([]);
      }
      setLoadedImage(null);
      releaseCanvasMemory(canvasRef.current);
    }
  }, [opened, revokePhotoThumbs]);

  useEffect(() => {
    const canvasEl = canvasRef.current;
    return () => {
      revokePhotoThumbs(photoOptionsRef.current);
      releaseCanvasMemory(canvasEl);
    };
  }, [revokePhotoThumbs]);

  // Инициализация полей и загрузка галереи Б/У (сначала локальный сжатый Blob из IndexedDB, затем URL)
  useEffect(() => {
    if (!opened || !row) return;

    setFormat('avito_4_3');
    setTitle(buildDefaultCardTitle(row));
    setPriceRub(Math.max(0, Number(row.price) || 0));
    setBatteryPercent(
      row.batteryHealth != null && row.batteryHealth > 0 ? row.batteryHealth : '',
    );
    setSubtitle(extractAvitoSubtitleFromRow(row));
    setConditionBadge(
      extractAvitoConditionBadge(row.note || row.kit, row.rawCondition || row.conditionLabel),
    );
    setShowWarranty(true);
    setShowDataTransfer(true);
    setShowAddress(true);
    setShowBatteryBadge(true);
    setLoadedImage(null);
    setImageLoadError(null);

    let cancelled = false;

    void loadUnifiedStockItemPhotos({
      ...row,
      conditionKind: 'used',
    }).then((unified) => {
      if (cancelled) return;

      const nextList: SelectableCardPhoto[] = [];
      const seenUrls = new Set<string>();

      unified.forEach((entry, idx) => {
        if (entry.blob instanceof Blob) {
          const objUrl = URL.createObjectURL(entry.blob);
          if (entry.url) seenUrls.add(entry.url);
          nextList.push({
            id: entry.id || `idb-${idx}`,
            label: entry.name || `Фото ${idx + 1}`,
            blob: entry.blob,
            remoteUrl: entry.url,
            thumbUrl: objUrl,
            ownsObjectUrl: true,
          });
        } else if (entry.url && /^https?:\/\/\S+$/i.test(entry.url)) {
          seenUrls.add(entry.url);
          nextList.push({
            id: entry.id || `url-${idx}`,
            label: entry.name || `Фото ${idx + 1}`,
            blob: null,
            remoteUrl: entry.url,
            thumbUrl: entry.url,
            ownsObjectUrl: false,
          });
        }
      });

      extraPhotoUrls.forEach((url, idx) => {
        const clean = String(url ?? '').trim();
        if (!clean || seenUrls.has(clean)) return;
        seenUrls.add(clean);
        nextList.push({
          id: `history-url-${idx}`,
          label: `Фото ${nextList.length + 1}`,
          blob: null,
          remoteUrl: clean,
          thumbUrl: clean,
          ownsObjectUrl: false,
        });
      });

      setPhotoOptions((prev) => {
        revokePhotoThumbs(prev);
        return nextList;
      });
      setSelectedPhotoId(nextList[0]?.id ?? null);
    });

    return () => {
      cancelled = true;
    };
  }, [opened, row, extraPhotoUrls, revokePhotoThumbs]);

  const activePhotoOption = useMemo(
    () => photoOptions.find((p) => p.id === selectedPhotoId) ?? null,
    [photoOptions, selectedPhotoId],
  );

  // Загрузка выбранного фото в HTMLImageElement с защитой от CORS taint
  useEffect(() => {
    if (!opened) return;
    if (!activePhotoOption) {
      setLoadedImage(null);
      setImageLoadError(null);
      return;
    }

    let cancelled = false;
    setImageLoadError(null);

    const source =
      activePhotoOption.blob instanceof Blob
        ? activePhotoOption.blob
        : activePhotoOption.remoteUrl || '';

    if (!source) {
      setLoadedImage(null);
      return;
    }

    void loadCorsSafeImage(source)
      .then((img) => {
        if (!cancelled) {
          setLoadedImage(img);
          setImageLoadError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedImage(null);
          setImageLoadError(
            'Внешнее фото недоступно по CORS — выберите локальный файл кнопкой «Загрузить другое фото».',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [opened, activePhotoOption]);

  // Живая перерисовка HTML5 <canvas> при любом изменении настроек или фото
  const redrawCanvas = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!opened || !canvas) return;

    await renderAvitoCardToCanvas(canvas, {
      format,
      title,
      priceRub,
      batteryPercent,
      conditionBadge,
      subtitle,
      image: loadedImage,
      showWarranty,
      showDataTransfer,
      showAddress,
      showBatteryBadge,
      addressText: resolvedFooterText || storeAddressLabel,
    });
  }, [
    opened,
    format,
    title,
    priceRub,
    batteryPercent,
    conditionBadge,
    subtitle,
    loadedImage,
    showWarranty,
    showDataTransfer,
    showAddress,
    showBatteryBadge,
    resolvedFooterText,
    storeAddressLabel,
  ]);

  useEffect(() => {
    void redrawCanvas();
  }, [redrawCanvas]);

  const handleUploadLocalFile = (file: File | null) => {
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    const customId = `local-custom-${Date.now()}`;
    const newEntry: SelectableCardPhoto = {
      id: customId,
      label: file.name || 'Своё фото',
      blob: file,
      thumbUrl: objUrl,
      ownsObjectUrl: true,
    };
    setPhotoOptions((prev) => [newEntry, ...prev]);
    setSelectedPhotoId(customId);
  };

  const targetFilename = useMemo(
    () =>
      buildAvitoCardFilename(
        title || row?.model || 'device',
        row?.imei || row?.serialNo || row?.codeDisplay || '',
      ),
    [title, row],
  );

  const produceFreshCardBlob = async (): Promise<Blob> => {
    const canvas = canvasRef.current;
    if (!canvas) {
      throw new Error('Холст предпросмотра ещё не инициализирован');
    }
    await redrawCanvas();
    return exportCanvasToPngBlob(canvas, {
      format,
      title,
      priceRub,
      batteryPercent,
      conditionBadge,
      subtitle,
      image: null,
      showWarranty,
      showDataTransfer,
      showAddress,
      showBatteryBadge,
      addressText: storeAddressLabel,
    });
  };

  const handleDownloadPng = async () => {
    if (exportingAction) return;
    setExportingAction('download');
    try {
      const blob = await produceFreshCardBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = targetFilename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);

      notifications.show({
        color: 'teal',
        title: 'Карточка для Авито сохранена',
        message: targetFilename,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось скачать PNG',
        message: err instanceof Error ? err.message : 'Проверьте загруженную фотографию',
      });
    } finally {
      setExportingAction(null);
    }
  };

  const handleCopyImageToClipboard = async () => {
    if (exportingAction) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard?.write ||
      typeof ClipboardItem === 'undefined'
    ) {
      notifications.show({
        color: 'yellow',
        title: 'Копирование картинки не поддерживается браузером',
        message: 'Используйте кнопку «Скачать PNG», чтобы сохранить готовую карточку.',
      });
      return;
    }

    setExportingAction('copy');
    try {
      const blob = await produceFreshCardBlob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      notifications.show({
        color: 'teal',
        title: 'Карточка скопирована в буфер обмена',
        message: 'Вставьте изображение (Cmd+V / Ctrl+V) прямо в объявление или чат.',
      });
    } catch {
      notifications.show({
        color: 'yellow',
        title: 'Буфер обмена заблокирован браузером',
        message: 'Нажмите «Скачать PNG», чтобы сохранить изображение файлом.',
      });
    } finally {
      setExportingAction(null);
    }
  };

  const handleSendToTelegramPost = async () => {
    if (!row || !onSendToTelegram || exportingAction) return;
    setExportingAction('telegram');
    try {
      const blob = await produceFreshCardBlob();
      const pngFile = new File([blob], targetFilename, {
        type: 'image/png',
        lastModified: Date.now(),
      });
      onSendToTelegram(row, pngFile);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось передать карточку в Telegram',
        message: err instanceof Error ? err.message : 'Ошибка формирования PNG',
      });
    } finally {
      setExportingAction(null);
    }
  };

  const currentDims = AVITO_CARD_FORMATS[format];

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened && Boolean(row)}
      onClose={onClose}
      fullScreen={isMobile}
      size="xl"
      centered={!isMobile}
      title={
        <Group gap={8} wrap="wrap">
          <Sparkles size={18} color="#4D7C0F" />
          <Text fw={700} size="md">
            Генератор карточки для Авито и соцсетей
          </Text>
          <Badge
            size="sm"
            radius="xl"
            className="tabular-nums"
            style={{ backgroundColor: '#A3E635', color: '#0F172A' }}
          >
            {currentDims.width}×{currentDims.height} PNG
          </Badge>
        </Group>
      }
    >
      {row && (
        <Stack gap="md">
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            {/* Левая колонка: живой предпросмотр HTML5 <canvas> */}
            <Paper
              p="xs"
              radius="md"
              withBorder
              style={{
                backgroundColor: '#F1F5F9',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
              }}
            >
              <Stack gap={8}>
                <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Живой предпросмотр карточки
                  </Text>
                  <Text size="11px" c="dimmed" className="tabular-nums">
                    {targetFilename}
                  </Text>
                </Group>

                <Box
                  style={{
                    width: '100%',
                    borderRadius: 14,
                    overflow: 'hidden',
                    border: '1px solid #CBD5E1',
                    backgroundColor: '#F8FAFC',
                    boxShadow: '0 6px 20px rgba(15, 23, 42, 0.06)',
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    width={currentDims.width}
                    height={currentDims.height}
                    data-testid="avito-card-canvas"
                    style={{
                      width: '100%',
                      height: 'auto',
                      display: 'block',
                      aspectRatio: format === 'avito_4_3' ? '4 / 3' : '1 / 1',
                    }}
                  />
                </Box>

                {imageLoadError && (
                  <Text size="xs" c="red.7" fw={500}>
                    {imageLoadError}
                  </Text>
                )}
              </Stack>
            </Paper>

            {/* Правая колонка: быстрые настройки карточки */}
            <Stack gap="sm">
              <Box>
                <Text size="xs" fw={600} mb={4}>
                  Формат карточки
                </Text>
                <SegmentedControl
                  fullWidth
                  size="xs"
                  value={format}
                  onChange={(val) => setFormat(val as AvitoCardFormat)}
                  data-testid="avito-format-control"
                  data={[
                    { label: 'Авито (4:3)', value: 'avito_4_3' },
                    { label: 'Квадрат (1:1)', value: 'square_1_1' },
                  ]}
                />
              </Box>

              {/* Галерея фото Б/У товара + загрузка локального фото */}
              <Paper p="xs" radius="md" withBorder style={{ backgroundColor: '#F8FAFC' }}>
                <Stack gap={8}>
                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    <Group gap={6}>
                      <ImagePlus size={15} color="#2563EB" />
                      <Text size="xs" fw={700}>
                        Фото устройства ({photoOptions.length})
                      </Text>
                    </Group>

                    <FileButton
                      onChange={handleUploadLocalFile}
                      accept="image/jpeg,image/png,image/webp"
                    >
                      {(props) => (
                        <Button
                          {...props}
                          type="button"
                          size="compact-xs"
                          variant="light"
                          color="blue"
                          leftSection={<Upload size={13} />}
                          data-testid="avito-upload-custom-photo-btn"
                        >
                          Загрузить другое фото
                        </Button>
                      )}
                    </FileButton>
                  </Group>

                  {photoOptions.length > 0 ? (
                    <Group gap={8} wrap="wrap">
                      {photoOptions.map((ph) => {
                        const isSelected = ph.id === selectedPhotoId;
                        return (
                          <Box
                            key={ph.id}
                            component="button"
                            type="button"
                            onClick={() => setSelectedPhotoId(ph.id)}
                            aria-label={`Выбрать ${ph.label}`}
                            style={{
                              position: 'relative',
                              width: 58,
                              height: 58,
                              padding: 0,
                              borderRadius: 10,
                              overflow: 'hidden',
                              cursor: 'pointer',
                              border: isSelected
                                ? '2.5px solid #2563EB'
                                : '1px solid #CBD5E1',
                              backgroundColor: '#FFFFFF',
                            }}
                          >
                            <Image
                              src={ph.thumbUrl}
                              alt={ph.label}
                              w={58}
                              h={58}
                              fit="cover"
                            />
                            {isSelected && (
                              <Box
                                style={{
                                  position: 'absolute',
                                  right: 3,
                                  bottom: 3,
                                  width: 18,
                                  height: 18,
                                  borderRadius: 9,
                                  backgroundColor: '#2563EB',
                                  color: '#FFFFFF',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                              >
                                <Check size={11} />
                              </Box>
                            )}
                          </Box>
                        );
                      })}
                    </Group>
                  ) : (
                    <Text size="xs" c="dimmed">
                      У товара пока нет прикреплённых фото — нажмите «Загрузить другое фото», чтобы
                      выбрать кадр с компьютера или телефона.
                    </Text>
                  )}
                </Stack>
              </Paper>

              {/* Редактируемые поля карточки */}
              <TextInput
                size="xs"
                label="Заголовок модели"
                placeholder="iPhone 15 Pro 256GB Natural Titanium"
                data-testid="avito-title-input"
                value={title}
                onChange={(e) => setTitle(e.currentTarget.value)}
              />

              <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                <MoneyInput
                  size="xs"
                  label="Цена (₽)"
                  placeholder="74 990"
                  suffix=" ₽"
                  decimalScale={0}
                  data-testid="avito-price-input"
                  value={priceRub}
                  onChange={(num) => setPriceRub(num)}
                />

                <NumberInput
                  size="xs"
                  label="АКБ (%)"
                  placeholder="Не указывать"
                  suffix="%"
                  min={1}
                  max={100}
                  decimalScale={0}
                  allowNegative={false}
                  hideControls
                  className="tabular-nums"
                  data-testid="avito-battery-input"
                  value={batteryPercent}
                  onChange={(val) =>
                    setBatteryPercent(val === '' || val === null ? '' : Number(val))
                  }
                />
              </SimpleGrid>

              <TextInput
                size="xs"
                label="Подпись / комплект"
                placeholder="Комплект: Коробка + кабель • Без ремонтов"
                data-testid="avito-subtitle-input"
                value={subtitle}
                onChange={(e) => setSubtitle(e.currentTarget.value)}
              />

              {/* Тумблеры плашек (все включены по умолчанию) */}
              <Paper p="xs" radius="md" withBorder>
                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                  <Switch
                    size="xs"
                    color="lime"
                    checked={showWarranty}
                    onChange={(e) => setShowWarranty(e.currentTarget.checked)}
                    label="Гарантия 1 год"
                  />
                  <Switch
                    size="xs"
                    color="blue"
                    checked={showDataTransfer}
                    onChange={(e) => setShowDataTransfer(e.currentTarget.checked)}
                    label="Перенос данных в подарок"
                  />
                  <Switch
                    size="xs"
                    color="blue"
                    checked={showAddress}
                    onChange={(e) => setShowAddress(e.currentTarget.checked)}
                    label="Адрес: ТЦ «Союз»"
                  />
                  <Switch
                    size="xs"
                    color="lime"
                    checked={showBatteryBadge}
                    onChange={(e) => setShowBatteryBadge(e.currentTarget.checked)}
                    label="Плашка АКБ"
                  />
                </SimpleGrid>
              </Paper>
            </Stack>
          </SimpleGrid>

          {/* Закреплённый футер действий */}
          <Box className="crm-sticky-modal-footer">
            <Group justify="space-between" gap="xs" wrap="wrap">
              <Group gap="xs" wrap="wrap" style={{ flex: isMobile ? '1 1 100%' : undefined }}>
                <Button
                  type="button"
                  leftSection={<Download size={16} />}
                  loading={exportingAction === 'download'}
                  disabled={exportingAction !== null}
                  data-testid="avito-download-png-btn"
                  onClick={() => void handleDownloadPng()}
                  style={{
                    backgroundColor: '#A3E635',
                    color: '#0F172A',
                    fontWeight: 700,
                    flex: isMobile ? '1 1 100%' : undefined,
                  }}
                  mih={42}
                >
                  Скачать PNG
                </Button>

                <Button
                  type="button"
                  variant="default"
                  leftSection={<Copy size={16} />}
                  loading={exportingAction === 'copy'}
                  disabled={exportingAction !== null}
                  data-testid="avito-copy-image-btn"
                  onClick={() => void handleCopyImageToClipboard()}
                  style={{ flex: isMobile ? '1 1 100%' : undefined }}
                  mih={42}
                >
                  Скопировать картинку
                </Button>
              </Group>

              <Group gap="xs" wrap="wrap" style={{ flex: isMobile ? '1 1 100%' : undefined }}>
                {onSendToTelegram && (
                  <Button
                    type="button"
                    color="blue"
                    leftSection={<Send size={16} />}
                    loading={exportingAction === 'telegram'}
                    disabled={exportingAction !== null}
                    data-testid="avito-send-telegram-btn"
                    onClick={() => void handleSendToTelegramPost()}
                    style={{ flex: isMobile ? '1 1 100%' : undefined }}
                    mih={42}
                  >
                    В пост Telegram
                  </Button>
                )}

                <Button
                  type="button"
                  variant="subtle"
                  color="gray"
                  onClick={onClose}
                  style={{ flex: isMobile ? '1 1 100%' : undefined }}
                  mih={42}
                >
                  Закрыть
                </Button>
              </Group>
            </Group>
          </Box>
        </Stack>
      )}
    </SafeModal>
  );
}
