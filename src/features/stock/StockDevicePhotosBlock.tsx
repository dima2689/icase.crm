import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Image,
  Modal,
  Paper,
  Progress,
  Stack,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { Camera, CheckCircle2, X, ZoomIn } from 'lucide-react';
import type { StockRow } from '../../api/types';
import {
  compressMultiplePhotos,
  formatFileSize,
} from '../../utils/imageCompression';
import {
  appendStockItemPhotos,
  deleteStockItemPhoto,
  getStockPhotoItemId,
  loadStockItemPhotos,
  MAX_STOCK_DEVICE_PHOTOS,
  STOCK_PHOTOS_UPDATED_EVENT,
  type StoredStockPhotoRecord,
} from './stockPhotoStorage';

export interface StockDevicePhotosBlockProps {
  row: StockRow;
  compact?: boolean;
}

interface PhotoPreviewEntry {
  record: StoredStockPhotoRecord;
  url: string;
}

export function StockDevicePhotosBlock({ row, compact = false }: StockDevicePhotosBlockProps) {
  const itemId = getStockPhotoItemId(row);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [records, setRecords] = useState<StoredStockPhotoRecord[]>([]);
  const [compressing, setCompressing] = useState<{ done: number; total: number } | null>(null);
  const [zoomedUrl, setZoomedUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void loadStockItemPhotos(itemId).then((loaded) => {
        if (active) setRecords(loaded);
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
  }, [itemId]);

  const previews = useMemo<PhotoPreviewEntry[]>(
    () =>
      records.map((record) => ({
        record,
        url: URL.createObjectURL(record.blob),
      })),
    [records],
  );

  useEffect(() => {
    return () => {
      for (const p of previews) {
        URL.revokeObjectURL(p.url);
      }
    };
  }, [previews]);

  const savingsStats = useMemo(() => {
    let orig = 0;
    let comp = 0;
    for (const rec of records) {
      orig += rec.originalSize || rec.blob.size;
      comp += rec.compressedSize || rec.blob.size;
    }
    const pct = orig > 0 ? Math.max(0, Math.round((1 - comp / orig) * 100)) : 0;
    return { orig, comp, pct };
  }, [records]);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList).filter(
      (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name),
    );
    if (incoming.length === 0) return;

    const slotsLeft = Math.max(0, MAX_STOCK_DEVICE_PHOTOS - records.length);
    if (slotsLeft === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Достигнут лимит фото',
        message: `Максимум ${MAX_STOCK_DEVICE_PHOTOS} фотографий на одно устройство.`,
      });
      return;
    }

    const batch = incoming.slice(0, slotsLeft);
    setCompressing({ done: 0, total: batch.length });

    try {
      const result = await compressMultiplePhotos(batch, 'stock', (done, total) => {
        setCompressing({ done, total });
      });

      if (result.results.length > 0) {
        const next = await appendStockItemPhotos(itemId, result.results);
        setRecords(next);
      }

      if (result.failedFiles.length > 0) {
        notifications.show({
          color: 'orange',
          title: 'Часть фото не удалось обработать',
          message: result.failedFiles.map((f) => f.reason).join('; '),
        });
      }
    } finally {
      setCompressing(null);
    }
  };

  const handleDelete = async (photoId: string) => {
    const next = await deleteStockItemPhoto(itemId, photoId);
    setRecords(next);
  };

  return (
    <Paper
      withBorder
      radius="md"
      p={compact ? 'xs' : 'sm'}
      style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
    >
      <Stack gap="xs">
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          aria-label="Загрузить фото устройства"
          onChange={(e) => {
            void handleFilesSelected(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />

        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Group gap={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Фотографии устройства ({records.length}/{MAX_STOCK_DEVICE_PHOTOS})
            </Text>
          </Group>
          <Button
            size="compact-xs"
            variant="light"
            color="teal"
            leftSection={<Camera size={13} />}
            loading={Boolean(compressing)}
            disabled={records.length >= MAX_STOCK_DEVICE_PHOTOS}
            onClick={() => inputRef.current?.click()}
          >
            Загрузить фото
          </Button>
        </Group>

        {compressing && (
          <Box>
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

        {previews.length > 0 ? (
          <>
            <Group gap="xs" wrap="wrap">
              {previews.map(({ record, url }, idx) => (
                <Box
                  key={record.id}
                  pos="relative"
                  style={{
                    width: 72,
                    height: 72,
                    borderRadius: 8,
                    overflow: 'hidden',
                    border: '1px solid #E2E8F0',
                    cursor: 'zoom-in',
                    flexShrink: 0,
                  }}
                  onClick={() => setZoomedUrl(url)}
                >
                  <Image
                    src={url}
                    alt={`${row.model} фото ${idx + 1}`}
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
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDelete(record.id);
                    }}
                  >
                    <X size={11} />
                  </ActionIcon>
                  <Box
                    pos="absolute"
                    bottom={3}
                    left={3}
                    style={{
                      backgroundColor: 'rgba(15, 23, 42, 0.55)',
                      borderRadius: 4,
                      padding: 2,
                      display: 'flex',
                    }}
                  >
                    <ZoomIn size={10} color="#FFFFFF" />
                  </Box>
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
                {savingsStats.pct > 0
                  ? `Сжато: ${formatFileSize(savingsStats.orig)} → ${formatFileSize(savingsStats.comp)} (-${savingsStats.pct}%)`
                  : `Размер: ${formatFileSize(savingsStats.comp)} (JPEG)`}
              </Badge>
              <Text size="11px" c="dimmed">
                Подтянутся автоматически при нажатии «В Telegram»
              </Text>
            </Group>
          </>
        ) : (
          <Text size="xs" c="dimmed">
            Загрузите фото Б/У устройства — они автоматически сожмутся до 250 КБ и подставятся в пост Telegram.
          </Text>
        )}
      </Stack>

      <Modal
        opened={Boolean(zoomedUrl)}
        onClose={() => setZoomedUrl(null)}
        size="lg"
        centered
        title={row.model}
      >
        {zoomedUrl && (
          <Image src={zoomedUrl} alt={row.model} fit="contain" mah="75vh" radius="md" />
        )}
      </Modal>
    </Paper>
  );
}
