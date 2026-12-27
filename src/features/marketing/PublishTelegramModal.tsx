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
  Progress,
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
  X,
} from 'lucide-react';
import type { StockRow } from '../../api/types';
import { isClientSecretAccessBlocked } from '../../utils/clientSecretHygiene';
import {
  fetchExtProxyStatusAsync,
  getExtProxyAuthHeaders,
  isServerExtProxyPreferred,
  saveExtProxySecretsAsync,
} from '../../utils/extProxyAuth';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney } from '../../utils/format';
import { compressMultiplePhotos, formatFileSize } from '../../utils/imageCompression';
import {
  loadUnifiedStockItemPhotos,
} from '../../services/stock/stockPhotoStorage';
import {
  isStockRowPublishedToTelegram,
  loadMarketingConfig,
  markStockRowPublishedToTelegram,
  normalizeTelegramBotToken,
  normalizeTelegramChannelId,
  renderTelegramPostTemplate,
  resolveMarketingBotToken,
  saveMarketingConfig,
  type MarketingExportConfig,
} from '../../services/marketingConfig';

export interface PublishTelegramModalProps {
  row: StockRow | null;
  opened: boolean;
  onClose: () => void;
  onPublished?: (row: StockRow) => void;
  /** Готовая карточка PNG из генератора AvitoCardGeneratorModal для прикрепления первым кадром */
  initialInjectedPhotoFile?: File | null;
}

export interface TelegramMediaUploadItem {
  file?: File | null;
  remoteUrl?: string;
}

interface AttachedPhotoItem {
  id: string;
  file?: File | null;
  remoteUrl?: string;
  previewUrl: string;
  originalSize: number;
  compressedSize: number;
  fromStockCard?: boolean;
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

function isTelegramChannelProxyDefaultEnabled(): boolean {
  return isServerExtProxyPreferred();
}

function isTelegramChannelProxyUnavailable(res: Response, rawText: string): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const trimmed = rawText.trim();
  if (ct.includes('text/html') || /^<!doctype\s+html/i.test(trimmed) || /^<html/i.test(trimmed)) {
    return true;
  }
  if (res.status === 405 || res.status === 502 || res.status === 503 || res.status === 504) {
    return true;
  }
  if (res.status === 404 && !(trimmed.startsWith('{') && trimmed.includes('"error_code"'))) {
    return true;
  }
  return false;
}

export async function publishPostToTelegramChannel(params: {
  botToken: string;
  channelId: string;
  text: string;
  photos?: File[];
  mediaItems?: TelegramMediaUploadItem[];
  useServerProxy?: boolean;
  fetcher?: typeof fetch;
}): Promise<{ ok: boolean; error?: string }> {
  const fetcher: typeof fetch =
    params.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const token = normalizeTelegramBotToken(params.botToken);
  const preferProxy = Boolean(
    params.useServerProxy ?? isTelegramChannelProxyDefaultEnabled(),
  );
  const chatId = normalizeTelegramChannelId(params.channelId);
  const cleanText = params.text.trim();
  const rawItems: TelegramMediaUploadItem[] =
    params.mediaItems && params.mediaItems.length > 0
      ? params.mediaItems
      : (params.photos ?? []).map((f) => ({ file: f }));
  const files = rawItems
    .filter((it) => it.file instanceof File || (it.remoteUrl && /^https?:\/\//i.test(it.remoteUrl)))
    .slice(0, MAX_TELEGRAM_PHOTOS);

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

  const proxyBase = '/ext/telegram';
  const directBase = token ? `https://api.telegram.org/bot${token}` : '';
  const baseCandidates =
    preferProxy || !directBase
      ? [proxyBase, ...(directBase ? [directBase] : [])]
      : [directBase, proxyBase];

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), TELEGRAM_UPLOAD_TIMEOUT_MS);

  const invokeTelegramMethod = async (
    methodName: 'sendMessage' | 'sendPhoto' | 'sendMediaGroup',
    buildInit: () => RequestInit,
  ): Promise<{ ok: boolean; error?: string }> => {
    for (let idx = 0; idx < baseCandidates.length; idx += 1) {
      const base = baseCandidates[idx];
      const isProxy = base.startsWith('/');
      try {
        const reqInit = buildInit();
        const proxyAuth = isProxy ? await getExtProxyAuthHeaders() : {};
        const mergedHeaders = {
          ...((reqInit.headers as Record<string, string> | undefined) ?? {}),
          ...proxyAuth,
        };
        const res = await fetcher(`${base}/${methodName}`, {
          ...reqInit,
          ...(Object.keys(mergedHeaders).length > 0 ? { headers: mergedHeaders } : {}),
          signal: controller.signal,
        });
        const rawText = await res.text();
        if (
          isProxy &&
          (isTelegramChannelProxyUnavailable(res, rawText) ||
            ((res.status === 401 || res.status === 403) && Boolean(token)))
        ) {
          if (idx + 1 < baseCandidates.length) {
            continue;
          }
          if (!token) {
            return {
              ok: false,
              error:
                'Не задан Bot Token. Укажите его в Настройках или активируйте серверный прокси /ext/telegram в Nginx.',
            };
          }
        }
        let data: { ok?: boolean; description?: string } = {};
        try {
          data = rawText ? (JSON.parse(rawText) as { ok?: boolean; description?: string }) : {};
        } catch {
          data = {};
        }
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            error: translateTelegramChannelError(data.description || `HTTP ${res.status}`, res.status),
          };
        }
        return { ok: true };
      } catch (err) {
        if (err instanceof TypeError && idx + 1 < baseCandidates.length) {
          continue;
        }
        throw err;
      }
    }
    return {
      ok: false,
      error: 'Не задан Bot Token. Укажите его в Настройках или в поле быстрого подключения ниже.',
    };
  };

  const sendTextOnly = (messageText: string): Promise<{ ok: boolean; error?: string }> =>
    invokeTelegramMethod('sendMessage', () => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: messageText,
        disable_web_page_preview: true,
      }),
    }));

  try {
    // Режим 1: без фото -> sendMessage
    if (files.length === 0) {
      return await sendTextOnly(cleanText);
    }

    const fitsInCaption = cleanText.length <= TELEGRAM_CAPTION_MAX_LEN;

    // Режим 2: 1 фото -> sendPhoto (FormData для локального File или JSON для публичного URL сайта)
    if (files.length === 1) {
      const single = files[0];
      const photoOutcome = await invokeTelegramMethod('sendPhoto', () => {
        if (single.file instanceof File) {
          const formData = new FormData();
          formData.append('chat_id', chatId);
          formData.append('photo', single.file, single.file.name || 'device-photo.jpg');
          if (cleanText && fitsInCaption) {
            formData.append('caption', cleanText);
          }
          return { method: 'POST', body: formData };
        }
        return {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            photo: single.remoteUrl,
            ...(cleanText && fitsInCaption ? { caption: cleanText } : {}),
          }),
        };
      });
      if (!photoOutcome.ok) {
        return photoOutcome;
      }

      if (cleanText && !fitsInCaption) {
        return await sendTextOnly(cleanText);
      }
      return { ok: true };
    }

    // Режим 3: 2..10 фото -> sendMediaGroup (FormData + attach://photo_i или публичный URL с сайта)
    const groupOutcome = await invokeTelegramMethod('sendMediaGroup', () => {
      const formData = new FormData();
      formData.append('chat_id', chatId);
      const mediaSpec = files.map((item, idx) => {
        if (item.file instanceof File) {
          const fieldName = `photo_${idx}`;
          formData.append(fieldName, item.file, item.file.name || `device-photo-${idx + 1}.jpg`);
          return {
            type: 'photo',
            media: `attach://${fieldName}`,
            ...(idx === 0 && cleanText && fitsInCaption ? { caption: cleanText } : {}),
          };
        }
        return {
          type: 'photo',
          media: String(item.remoteUrl || ''),
          ...(idx === 0 && cleanText && fitsInCaption ? { caption: cleanText } : {}),
        };
      });
      formData.append('media', JSON.stringify(mediaSpec));
      return { method: 'POST', body: formData };
    });

    if (!groupOutcome.ok) {
      return groupOutcome;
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
    globalThis.clearTimeout(timeoutId);
  }
}

export function PublishTelegramModal({
  row,
  opened,
  onClose,
  onPublished,
  initialInjectedPhotoFile = null,
}: PublishTelegramModalProps) {
  const { isMobile } = useResponsive();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [config, setConfig] = useState<MarketingExportConfig>(() => loadMarketingConfig());
  const [templateKind, setTemplateKind] = useState<'new' | 'used'>('new');
  const [oldPrice, setOldPrice] = useState<number | string>('');
  const [postText, setPostText] = useState<string>('');
  const [photos, setPhotos] = useState<AttachedPhotoItem[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [compressing, setCompressing] = useState<{ done: number; total: number } | null>(null);

  const [quickChannelId, setQuickChannelId] = useState('');
  const [quickBotToken, setQuickBotToken] = useState('');
  const [serverProxyHasToken, setServerProxyHasToken] = useState(false);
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

    const seedInjected: AttachedPhotoItem[] =
      initialInjectedPhotoFile instanceof File
        ? [
            {
              id: `avito-card-${Date.now()}`,
              file: initialInjectedPhotoFile,
              previewUrl: URL.createObjectURL(initialInjectedPhotoFile),
              originalSize: initialInjectedPhotoFile.size,
              compressedSize: initialInjectedPhotoFile.size,
              fromStockCard: false,
            },
          ]
        : [];

    setPhotos((prev) => {
      revokeAllPreviews(prev);
      return seedInjected;
    });
    setCompressing(null);

    // Автоматически подтягиваем локальные сжатые фото и/или публичные URL фото Б/У с сайта
    let cancelled = false;
    if (row.conditionKind === 'used') {
      void loadUnifiedStockItemPhotos(row).then(async (unified) => {
        if (cancelled || unified.length === 0) return;
        const maxExtra = Math.max(0, MAX_TELEGRAM_PHOTOS - seedInjected.length);
        const bounded = unified.slice(0, maxExtra);
        const nextItems: AttachedPhotoItem[] = [];

        for (let idx = 0; idx < bounded.length; idx += 1) {
          const item = bounded[idx];
          if (item.blob instanceof Blob) {
            const file =
              item.blob instanceof File
                ? item.blob
                : new File([item.blob], item.name || `used-photo-${idx + 1}.jpg`, {
                    type: item.blob.type || 'image/jpeg',
                    lastModified: Date.parse(item.createdAt) || Date.now(),
                  });
            nextItems.push({
              id: `stock-${item.id}`,
              file,
              remoteUrl: item.url,
              previewUrl: URL.createObjectURL(file),
              originalSize: item.originalSize || file.size,
              compressedSize: item.compressedSize || file.size,
              fromStockCard: true,
            });
          } else if (item.url && /^https?:\/\//i.test(item.url)) {
            let fetchedFile: File | null = null;
            try {
              const resp = await fetch(item.url);
              if (resp.ok) {
                const b = await resp.blob();
                if (b.size > 0) {
                  fetchedFile = new File([b], item.name || `site-photo-${idx + 1}.jpg`, {
                    type: b.type || 'image/jpeg',
                  });
                }
              }
            } catch {
              fetchedFile = null;
            }
            nextItems.push({
              id: `stock-${item.id}`,
              file: fetchedFile,
              remoteUrl: item.url,
              previewUrl: fetchedFile ? URL.createObjectURL(fetchedFile) : item.url,
              originalSize: item.originalSize || fetchedFile?.size || 0,
              compressedSize: item.compressedSize || fetchedFile?.size || 0,
              fromStockCard: true,
            });
          }
        }

        if (!cancelled && nextItems.length > 0) {
          setPhotos((prev) => {
            if (initialInjectedPhotoFile instanceof File && prev.length > 0) {
              const firstCard = prev[0];
              const restOld = prev.slice(1);
              revokeAllPreviews(restOld);
              return [firstCard, ...nextItems];
            }
            revokeAllPreviews(prev);
            return nextItems;
          });
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [opened, row, initialInjectedPhotoFile]);

  const tokenInfo = useMemo(() => resolveMarketingBotToken(config), [config]);
  const effectiveBotToken = normalizeTelegramBotToken(quickBotToken) || tokenInfo.token;
  const effectiveChannelId =
    normalizeTelegramChannelId(quickChannelId) || normalizeTelegramChannelId(config.channelId);

  useEffect(() => {
    if (!opened || tokenInfo.hasServerToken || !isServerExtProxyPreferred()) return;
    let active = true;
    void fetchExtProxyStatusAsync().then((st) => {
      if (active && st?.hasTelegramBotToken) {
        setServerProxyHasToken(true);
      }
    });
    return () => {
      active = false;
    };
  }, [opened, tokenInfo.hasServerToken]);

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

  const appendImageFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter(
      (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name),
    );
    if (incoming.length === 0) return;

    const slotsLeft = Math.max(0, MAX_TELEGRAM_PHOTOS - photosRef.current.length);
    if (slotsLeft === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Достигнут лимит фото',
        message: `В один пост Telegram можно прикрепить до ${MAX_TELEGRAM_PHOTOS} фотографий.`,
      });
      return;
    }

    const batch = incoming.slice(0, slotsLeft);
    setCompressing({ done: 0, total: batch.length });

    try {
      const result = await compressMultiplePhotos(batch, 'telegram', (done, total) => {
        setCompressing({ done, total });
      });

      if (result.results.length > 0) {
        setPhotos((prev) => {
          const remaining = Math.max(0, MAX_TELEGRAM_PHOTOS - prev.length);
          const accepted: AttachedPhotoItem[] = result.results
            .slice(0, remaining)
            .map((item, idx) => ({
              id: `${Date.now()}-${idx}-${item.file.name}`,
              file: item.file,
              previewUrl: URL.createObjectURL(item.file),
              originalSize: item.originalSize,
              compressedSize: item.compressedSize,
            }));
          return [...prev, ...accepted];
        });
      }

      if (result.failedFiles.length > 0) {
        notifications.show({
          color: 'orange',
          title: 'Часть фото не удалось сжать',
          message: result.failedFiles.map((f) => f.reason).join('; '),
        });
      }
    } finally {
      setCompressing(null);
    }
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
      void appendImageFiles(event.dataTransfer.files);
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
      const normalizedQuickToken = normalizeTelegramBotToken(quickBotToken);
      const normalizedQuickChannel = normalizeTelegramChannelId(quickChannelId);
      if (normalizedQuickToken) {
        await saveExtProxySecretsAsync({ telegramBotToken: normalizedQuickToken });
      }
      // Сохраняем введённый @канал / токен, если пользователь заполнил их прямо в модалке
      if (
        normalizedQuickChannel !== config.channelId ||
        normalizedQuickToken !== config.customBotToken
      ) {
        const updated = saveMarketingConfig({
          ...config,
          channelId: normalizedQuickChannel,
          customBotToken: normalizedQuickToken,
          hasServerBotToken: Boolean(
            normalizedQuickToken || config.hasServerBotToken || serverProxyHasToken,
          ),
        });
        setConfig(updated);
      }

      const result = await publishPostToTelegramChannel({
        botToken: effectiveBotToken,
        channelId: effectiveChannelId,
        text: postText,
        mediaItems: photos.map((p) => ({
          file: p.file ?? null,
          remoteUrl: p.remoteUrl,
        })),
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

  const compressionStats = useMemo(() => {
    let original = 0;
    let compressed = 0;
    let fromStockCount = 0;
    for (const ph of photos) {
      original += ph.originalSize || ph.file?.size || 0;
      compressed += ph.compressedSize || ph.file?.size || 0;
      if (ph.fromStockCard) fromStockCount += 1;
    }
    const savedPercent =
      original > 0 ? Math.max(0, Math.round((1 - compressed / original) * 100)) : 0;
    return { original, compressed, savedPercent, fromStockCount };
  }, [photos]);

  const hasServerOrLocalBotAuth = Boolean(
    effectiveBotToken || tokenInfo.hasServerToken || serverProxyHasToken,
  );
  const canEditSecrets = !isClientSecretAccessBlocked();
  const needsInlineChannelSetup =
    !effectiveChannelId || (!hasServerOrLocalBotAuth && canEditSecrets);

  return (
    <Modal
      closeOnClickOutside={false}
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
                <SimpleGrid
                  cols={{ base: 1, sm: !hasServerOrLocalBotAuth && canEditSecrets ? 2 : 1 }}
                  spacing="xs"
                >
                  <TextInput
                    size="xs"
                    label="@username или ID канала"
                    placeholder="@iCase152 или -1001234567890"
                    value={quickChannelId}
                    onChange={(e) => setQuickChannelId(e.currentTarget.value)}
                  />
                  {!hasServerOrLocalBotAuth && canEditSecrets && (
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
              accept="image/jpeg,image/png,image/webp"
              multiple
              aria-label="Прикрепить фото товара"
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.currentTarget.files?.length) {
                  void appendImageFiles(e.currentTarget.files);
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

            {compressing && (
              <Box mt="xs">
                <Text size="xs" c="dimmed" mb={4}>
                  Сжимаем фото {Math.min(compressing.done + 1, compressing.total)} из {compressing.total}...
                </Text>
                <Progress
                  size="sm"
                  color="teal"
                  animated
                  value={Math.round((compressing.done / Math.max(1, compressing.total)) * 100)}
                />
              </Box>
            )}

            {photos.length > 0 && (
              <Stack gap="xs" mt="xs">
                <Group gap="xs" wrap="wrap">
                  {photos.map((ph, idx) => (
                    <Box
                      key={ph.id}
                      pos="relative"
                      style={{
                        width: 72,
                        height: 72,
                        borderRadius: 8,
                        overflow: 'hidden',
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#FFFFFF',
                        flexShrink: 0,
                      }}
                    >
                      <Image
                        src={ph.previewUrl}
                        alt={`Фото ${idx + 1}`}
                        w={72}
                        h={72}
                        fit="cover"
                      />
                      <ActionIcon
                        size={18}
                        radius="xl"
                        color="red"
                        variant="filled"
                        pos="absolute"
                        top={3}
                        right={3}
                        aria-label={`Удалить фото ${idx + 1}`}
                        onClick={() => handleRemovePhoto(ph.id)}
                      >
                        <X size={11} />
                      </ActionIcon>
                    </Box>
                  ))}
                </Group>

                <Group gap={6} wrap="wrap">
                  <Badge
                    size="sm"
                    variant="light"
                    color="teal"
                    leftSection={<CheckCircle2 size={12} />}
                    className="tabular-nums"
                  >
                    {compressionStats.savedPercent > 0
                      ? `Сжато: ${formatFileSize(compressionStats.original)} → ${formatFileSize(compressionStats.compressed)} (-${compressionStats.savedPercent}%)`
                      : `Готово к отправке: ${formatFileSize(compressionStats.compressed)}`}
                  </Badge>
                  {compressionStats.fromStockCount > 0 && (
                    <Badge size="sm" variant="light" color="blue">
                      Подтянуто из карточки склада ({compressionStats.fromStockCount})
                    </Badge>
                  )}
                </Group>
              </Stack>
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
