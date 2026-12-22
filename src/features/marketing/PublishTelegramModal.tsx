import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Image,
  Modal,
  NumberInput,
  Paper,
  PasswordInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ImagePlus,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import type { StockRow } from '../../api/types';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney } from '../../utils/format';
import {
  isStockRowPublishedToTelegram,
  loadMarketingConfig,
  markStockRowPublishedToTelegram,
  normalizeTelegramBotToken,
  renderTelegramPostTemplate,
  resolveMarketingBotToken,
  saveMarketingConfig,
  type MarketingExportConfig,
} from './marketingConfig';

export interface PublishTelegramModalProps {
  row: StockRow | null;
  opened: boolean;
  onClose: () => void;
  onPublished?: (row: StockRow) => void;
}

interface AttachedPhotoItem {
  id: string;
  file: File;
  previewUrl: string;
}

const MAX_TELEGRAM_PHOTOS = 10;
const TELEGRAM_CAPTION_MAX_LEN = 1024;
const TELEGRAM_UPLOAD_TIMEOUT_MS = 18_000;

function translateTelegramChannelError(rawDescription: string, status?: number): string {
  const desc = rawDescription.toLowerCase();
  if (status === 401 || desc.includes('unauthorized')) {
    return 'Неверный Bot Token. Проверьте токен бота в разделе «Настройки».';
  }
  if (desc.includes('chat not found')) {
    return 'Канал не найден. Проверьте @username / ID канала и убедитесь, что бот добавлен в канал.';
  }
  if (
    desc.includes('need administrator rights') ||
    desc.includes('not enough rights') ||
    desc.includes('bot is not a member')
  ) {
    return 'У бота нет прав публикации в канале. Назначьте бота администратором канала с правом отправки постов.';
  }
  if (status === 429 || desc.includes('too many requests')) {
    return 'Слишком много запросов к Telegram API. Подождите несколько секунд и повторите.';
  }
  return rawDescription || 'Не удалось отправить сообщение через Telegram Bot API.';
}

export async function publishPostToTelegramChannel(params: {
  botToken: string;
  channelId: string;
  text: string;
  photos: File[];
}): Promise<{ ok: boolean; error?: string }> {
  const token = normalizeTelegramBotToken(params.botToken);
  const chatId = params.channelId.trim();
  const cleanText = params.text.trim();
  const files = params.photos.slice(0, MAX_TELEGRAM_PHOTOS);

  if (!token) {
    return {
      ok: false,
      error: 'Не задан Bot Token. Укажите его в Настройках или в поле быстрого подключения ниже.',
    };
  }
  if (!chatId) {
    return {
      ok: false,
      error: 'Укажите @username или ID Telegram-канала (например, @icase152).',
    };
  }
  if (!cleanText && files.length === 0) {
    return {
      ok: false,
      error: 'Введите текст поста или прикрепите фотографию.',
    };
  }

  const baseUrl = `https://api.telegram.org/bot${token}`;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), TELEGRAM_UPLOAD_TIMEOUT_MS);

  const sendTextOnly = async (messageText: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch(`${baseUrl}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: messageText,
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: translateTelegramChannelError(data.description || `HTTP ${res.status}`, res.status),
      };
    }
    return { ok: true };
  };

  try {
    // Режим 1: без фото -> sendMessage
    if (files.length === 0) {
      return await sendTextOnly(cleanText);
    }

    const fitsInCaption = cleanText.length <= TELEGRAM_CAPTION_MAX_LEN;

    // Режим 2: 1 фото -> sendPhoto (FormData)
    if (files.length === 1) {
      const formData = new FormData();
      formData.append('chat_id', chatId);
      formData.append('photo', files[0], files[0].name || 'device-photo.jpg');
      if (cleanText && fitsInCaption) {
        formData.append('caption', cleanText);
      }

      const res = await fetch(`${baseUrl}/sendPhoto`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
      };
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: translateTelegramChannelError(
            data.description || `HTTP ${res.status}`,
            res.status,
          ),
        };
      }

      if (cleanText && !fitsInCaption) {
        return await sendTextOnly(cleanText);
      }
      return { ok: true };
    }

    // Режим 3: 2..10 фото -> sendMediaGroup (FormData + attach://photo_i)
    const formData = new FormData();
    formData.append('chat_id', chatId);
    const mediaSpec = files.map((file, idx) => {
      const fieldName = `photo_${idx}`;
      formData.append(fieldName, file, file.name || `device-photo-${idx + 1}.jpg`);
      return {
        type: 'photo',
        media: `attach://${fieldName}`,
        ...(idx === 0 && cleanText && fitsInCaption ? { caption: cleanText } : {}),
      };
    });
    formData.append('media', JSON.stringify(mediaSpec));

    const res = await fetch(`${baseUrl}/sendMediaGroup`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: translateTelegramChannelError(data.description || `HTTP ${res.status}`, res.status),
      };
    }

    if (cleanText && !fitsInCaption) {
      return await sendTextOnly(cleanText);
    }
    return { ok: true };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? 'Превышено время ожидания ответа Telegram API (проверьте интернет или размер фото).'
        : 'Ошибка сети при обращении к api.telegram.org. Вы можете скопировать готовый текст поста кнопкой ниже.',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function PublishTelegramModal({
  row,
  opened,
  onClose,
  onPublished,
}: PublishTelegramModalProps) {
  const { isMobile } = useResponsive();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [config, setConfig] = useState<MarketingExportConfig>(() => loadMarketingConfig());
  const [templateKind, setTemplateKind] = useState<'new' | 'used'>('new');
  const [oldPrice, setOldPrice] = useState<number | string>('');
  const [postText, setPostText] = useState<string>('');
  const [photos, setPhotos] = useState<AttachedPhotoItem[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);

  const [quickChannelId, setQuickChannelId] = useState('');
  const [quickBotToken, setQuickBotToken] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const photosRef = useRef<AttachedPhotoItem[]>([]);
  photosRef.current = photos;

  const revokeAllPreviews = (items: AttachedPhotoItem[]) => {
    for (const item of items) {
      if (item.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
  };

  useEffect(() => {
    return () => {
      revokeAllPreviews(photosRef.current);
    };
  }, []);

  useEffect(() => {
    if (!opened || !row) return;
    const freshConfig = loadMarketingConfig();
    setConfig(freshConfig);
    setQuickChannelId(freshConfig.channelId);
    setQuickBotToken(freshConfig.customBotToken);
    setSendError(null);
    setOldPrice('');

    const detectedKind: 'new' | 'used' = row.conditionKind === 'used' ? 'used' : 'new';
    setTemplateKind(detectedKind);

    const tpl =
      detectedKind === 'used' ? freshConfig.usedPostTemplate : freshConfig.newPostTemplate;
    setPostText(renderTelegramPostTemplate(tpl, row, freshConfig, { oldPrice: '' }));

    setPhotos((prev) => {
      revokeAllPreviews(prev);
      return [];
    });
  }, [opened, row]);

  const tokenInfo = useMemo(() => resolveMarketingBotToken(config), [config]);
  const effectiveBotToken = normalizeTelegramBotToken(quickBotToken) || tokenInfo.token;
  const effectiveChannelId = quickChannelId.trim() || config.channelId.trim();

  const alreadyPublished = useMemo(
    () => (row ? isStockRowPublishedToTelegram(row, config.publishedTelegramMap) : false),
    [row, config.publishedTelegramMap],
  );

  const rebuildFromTemplate = (nextKind: 'new' | 'used', nextOldPrice: number | string) => {
    if (!row) return;
    const tpl = nextKind === 'used' ? config.usedPostTemplate : config.newPostTemplate;
    setPostText(
      renderTelegramPostTemplate(tpl, row, config, {
        oldPrice: nextOldPrice,
      }),
    );
  };

  const appendImageFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
    if (incoming.length === 0) return;

    setPhotos((prev) => {
      const slotsLeft = Math.max(0, MAX_TELEGRAM_PHOTOS - prev.length);
      const accepted = incoming.slice(0, slotsLeft).map((file, idx) => ({
        id: `${Date.now()}-${idx}-${file.name}`,
        file,
        previewUrl: URL.createObjectURL(file),
      }));
      return [...prev, ...accepted];
    });
  };

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target && target.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    if (event.dataTransfer?.files?.length) {
      appendImageFiles(event.dataTransfer.files);
    }
  };

  const handleCopyText = async () => {
    const clean = postText.trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
    } catch {
      const area = document.createElement('textarea');
      area.value = clean;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    notifications.show({
      color: 'blue',
      title: 'Текст поста скопирован',
      message: 'Готовый пост сохранён в буфер обмена',
    });
  };

  const handlePublish = async () => {
    if (!row) return;
    setSendError(null);
    setSending(true);

    try {
      // Сохраняем введённый @канал / токен, если пользователь заполнил их прямо в модалке
      if (
        quickChannelId.trim() !== config.channelId ||
        quickBotToken.trim() !== config.customBotToken
      ) {
        const updated = saveMarketingConfig({
          ...config,
          channelId: quickChannelId.trim(),
          customBotToken: quickBotToken.trim(),
        });
        setConfig(updated);
      }

      const result = await publishPostToTelegramChannel({
        botToken: effectiveBotToken,
        channelId: effectiveChannelId,
        text: postText,
        photos: photos.map((p) => p.file),
      });

      if (!result.ok) {
        setSendError(result.error || 'Не удалось опубликовать пост в Telegram-канал');
        return;
      }

      const nextCfg = markStockRowPublishedToTelegram(row);
      setConfig(nextCfg);

      notifications.show({
        color: 'teal',
        title: 'Опубликовано в Telegram-канал',
        message: `${row.model} · ${effectiveChannelId}`,
      });

      onPublished?.(row);
      onClose();
    } finally {
      setSending(false);
    }
  };

  const needsInlineChannelSetup = !effectiveChannelId || !effectiveBotToken;

  return (
    <Modal
      opened={opened && Boolean(row)}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      title={
        <Group gap="xs" wrap="nowrap">
          <ThemeIcon size={30} radius="md" variant="light" color="blue">
            <Send size={16} />
          </ThemeIcon>
          <Box style={{ minWidth: 0 }}>
            <Group gap={6} align="center" wrap="wrap">
              <Text fw={700} size="sm" lineClamp={1}>
                Публикация в Telegram-канал
              </Text>
              {alreadyPublished && (
                <Badge size="xs" color="teal" variant="light">
                  Опубликовано в TG
                </Badge>
              )}
            </Group>
            {row && (
              <Text size="11px" c="dimmed" lineClamp={1} className="tabular-nums">
                {row.model} · {formatMoney(row.price)}
              </Text>
            )}
          </Box>
        </Group>
      }
    >
      {row && (
        <Stack gap="sm" style={{ minWidth: 0, maxWidth: '100%' }}>
          {/* Быстрое подключение канала, если ещё не заполнено в Настройках */}
          {needsInlineChannelSetup ? (
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A' }}
            >
              <Stack gap="xs">
                <Text size="xs" fw={700} c="orange.9">
                  Быстрое подключение Telegram-канала (сохранится для следующих публикаций)
                </Text>
                <SimpleGrid cols={{ base: 1, sm: !tokenInfo.token ? 2 : 1 }} spacing="xs">
                  <TextInput
                    size="xs"
                    label="@username или ID канала"
                    placeholder="@icase152 или -1001234567890"
                    value={quickChannelId}
                    onChange={(e) => setQuickChannelId(e.currentTarget.value)}
                  />
                  {!tokenInfo.token && (
                    <PasswordInput
                      size="xs"
                      label="Bot Token (от @BotFather)"
                      placeholder="123456789:AAH..."
                      value={quickBotToken}
                      onChange={(e) => setQuickBotToken(e.currentTarget.value)}
                    />
                  )}
                </SimpleGrid>
              </Stack>
            </Paper>
          ) : (
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap={6} align="center">
                <CheckCircle2 size={15} color="#0D9488" />
                <Text size="xs" c="dimmed">
                  Канал назначения:{' '}
                  <Text span fw={700} c="dark">
                    {effectiveChannelId}
                  </Text>
                </Text>
              </Group>
              <Badge size="xs" variant="light" color="blue">
                {photos.length === 0
                  ? 'Текстовый пост (sendMessage)'
                  : photos.length === 1
                    ? 'Фото + подпись (sendPhoto)'
                    : `Альбом из ${photos.length} фото (sendMediaGroup)`}
              </Badge>
            </Group>
          )}

          {sendError && (
            <Alert
              color="red"
              variant="light"
              icon={<AlertCircle size={16} />}
              title="Ошибка отправки в Telegram"
            >
              <Text size="xs">{sendError}</Text>
            </Alert>
          )}

          {/* Переключатель шаблона (Новый / Б/У) + опциональная Старая цена */}
          <Paper
            p="xs"
            radius="md"
            style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
          >
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
              <Box>
                <Text size="11px" fw={600} c="dimmed" mb={4}>
                  Шаблон оформления поста
                </Text>
                <SegmentedControl
                  size="xs"
                  fullWidth
                  color="blue"
                  value={templateKind}
                  onChange={(val) => {
                    const nextKind = val as 'new' | 'used';
                    setTemplateKind(nextKind);
                    rebuildFromTemplate(nextKind, oldPrice);
                  }}
                  data={[
                    { value: 'new', label: 'Новая техника' },
                    { value: 'used', label: 'Б/У • Проверено' },
                  ]}
                />
              </Box>

              <Group gap={6} align="flex-end" wrap="nowrap">
                <NumberInput
                  size="xs"
                  style={{ flex: 1, minWidth: 0 }}
                  label="Старая цена (для скидки, ₽)"
                  placeholder="Не указывать"
                  min={0}
                  step={1000}
                  thousandSeparator=" "
                  value={oldPrice}
                  onChange={(val) => {
                    setOldPrice(val);
                    rebuildFromTemplate(templateKind, val);
                  }}
                />
                <Tooltip label="Пересобрать текст из шаблона" withArrow>
                  <ActionIcon
                    size="lg"
                    variant="default"
                    aria-label="Сбросить текст по шаблону"
                    onClick={() => rebuildFromTemplate(templateKind, oldPrice)}
                  >
                    <RefreshCw size={14} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            </SimpleGrid>
          </Paper>

          {/* Редактируемый текст поста */}
          <Box>
            <Group justify="space-between" align="center" mb={4}>
              <Text size="xs" fw={600}>
                Текст публикации (живое превью — можно дополнить перед отправкой)
              </Text>
              <Text
                size="11px"
                c={
                  photos.length > 0 && postText.length > TELEGRAM_CAPTION_MAX_LEN
                    ? 'orange.7'
                    : 'dimmed'
                }
                className="tabular-nums"
              >
                {postText.length} симв.
              </Text>
            </Group>
            <Textarea
              aria-label="Текст поста для Telegram"
              autosize
              minRows={8}
              maxRows={14}
              value={postText}
              onChange={(e) => setPostText(e.currentTarget.value)}
            />
          </Box>

          {/* Загрузка 1 или нескольких фото (Drag & Drop + выбор файла с телефона/ПК) */}
          <Box>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              aria-label="Прикрепить фото товара"
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.currentTarget.files?.length) {
                  appendImageFiles(e.currentTarget.files);
                  e.currentTarget.value = '';
                }
              }}
            />

            <Paper
              p="sm"
              radius="md"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              style={{
                cursor: 'pointer',
                backgroundColor: isDragOver ? '#EFF6FF' : '#F8FAFC',
                border: isDragOver ? '1.5px dashed #2563EB' : '1.5px dashed #CBD5E1',
                transition: 'border-color 120ms ease, background-color 120ms ease',
              }}
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Group gap="xs" wrap="nowrap" style={{ minWidth: 0, flex: '1 1 200px' }}>
                  <ThemeIcon size={34} radius="md" variant="light" color="blue">
                    <ImagePlus size={18} />
                  </ThemeIcon>
                  <Box style={{ minWidth: 0 }}>
                    <Text size="xs" fw={700}>
                      Прикрепить живые фото товара ({photos.length}/{MAX_TELEGRAM_PHOTOS})
                    </Text>
                    <Text size="11px" c="dimmed">
                      Перетащите сюда снимки или нажмите для выбора с телефона / компьютера
                    </Text>
                  </Box>
                </Group>

                <Button
                  size="compact-xs"
                  variant="light"
                  color="blue"
                  onClick={(e) => {
                    e.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                >
                  Выбрать фото
                </Button>
              </Group>
            </Paper>

            {photos.length > 0 && (
              <SimpleGrid cols={{ base: 3, sm: 5 }} spacing="xs" mt="xs">
                {photos.map((ph, idx) => (
                  <Paper
                    key={ph.id}
                    p={4}
                    radius="sm"
                    pos="relative"
                    style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}
                  >
                    <Image
                      src={ph.previewUrl}
                      alt={`Фото ${idx + 1}`}
                      h={72}
                      radius="xs"
                      fit="cover"
                    />
                    <ActionIcon
                      size="xs"
                      color="red"
                      variant="filled"
                      pos="absolute"
                      top={6}
                      right={6}
                      aria-label={`Удалить фото ${idx + 1}`}
                      onClick={() => handleRemovePhoto(ph.id)}
                    >
                      <Trash2 size={11} />
                    </ActionIcon>
                  </Paper>
                ))}
              </SimpleGrid>
            )}
          </Box>

          {/* Футер модалки */}
          <Group
            justify="space-between"
            wrap="wrap"
            gap="xs"
            className="crm-sticky-modal-footer"
          >
            <Button
              size="xs"
              variant="default"
              className="crm-touch-btn"
              style={{ flex: isMobile ? '1 1 140px' : undefined }}
              leftSection={<Copy size={14} />}
              onClick={() => void handleCopyText()}
            >
              Скопировать текст
            </Button>

            <Button
              size="xs"
              color="blue"
              className="crm-touch-btn"
              style={{ flex: isMobile ? '1 1 180px' : undefined }}
              leftSection={<Send size={14} />}
              loading={sending}
              onClick={() => void handlePublish()}
            >
              Опубликовать в канал
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

export default PublishTelegramModal;
