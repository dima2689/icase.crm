import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  Stack,
  Text,
} from '@mantine/core';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { AlertCircle, Camera, CheckCircle2, X } from 'lucide-react';
import { useResponsive } from '../../hooks/useResponsive';

const SCAN_COOLDOWN_MS = 1500;

const SUPPORTED_BARCODE_FORMATS: Html5QrcodeSupportedFormats[] = [
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
];

export interface LastCameraScanStatus {
  code: string;
  label: string;
  color: 'teal' | 'yellow' | 'orange' | 'red';
}

interface CameraScannerModalProps {
  opened: boolean;
  onClose: () => void;
  onDetected: (rawCode: string) => LastCameraScanStatus | void;
  closeOnDetect?: boolean;
  zIndex?: number;
}

export function CameraScannerModal({
  opened,
  onClose,
  onDetected,
  closeOnDetect = false,
  zIndex = 450,
}: CameraScannerModalProps) {
  const { isMobile } = useResponsive();
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const containerId = `icase-qr-reader-${reactId}`;

  const [starting, setStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [lastScan, setLastScan] = useState<LastCameraScanStatus | null>(null);
  const [scanCounter, setScanCounter] = useState(0);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lifecycleChainRef = useRef<Promise<void>>(Promise.resolve());
  const lastSeenMapRef = useRef<Map<string, number>>(new Map());
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const forceReleaseContainerStreams = useCallback(() => {
    if (typeof document === 'undefined') return;
    const host = document.getElementById(containerId);
    if (!host) return;
    const videos = host.querySelectorAll('video');
    videos.forEach((video) => {
      try {
        const stream = video.srcObject as MediaStream | null;
        if (stream) {
          stream.getTracks().forEach((track) => {
            try {
              track.stop();
            } catch {
              // ignore track stop error
            }
          });
        }
        video.srcObject = null;
      } catch {
        // ignore video cleanup error
      }
    });
  }, [containerId]);

  const teardownScanner = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
      } catch {
        // ignore stop errors if stream already ended
      }
      try {
        instance.clear();
      } catch {
        // ignore clear errors if DOM node already unmounted
      }
    }
    forceReleaseContainerStreams();
  }, [forceReleaseContainerStreams]);

  useEffect(() => {
    if (!opened) {
      lifecycleChainRef.current = lifecycleChainRef.current.then(() => teardownScanner());
      return;
    }

    let cancelled = false;
    setCameraError(null);
    setStarting(true);
    lastSeenMapRef.current.clear();

    const startTask = async () => {
      await teardownScanner();
      // Ждём монтирования портала Modal с контейнером containerId
      await new Promise<void>((resolve) => window.setTimeout(resolve, 60));
      if (cancelled) return;

      const host = document.getElementById(containerId);
      if (!host) {
        if (!cancelled) setStarting(false);
        return;
      }

      const scanner = new Html5Qrcode(containerId, {
        formatsToSupport: SUPPORTED_BARCODE_FORMATS,
        verbose: false,
      });
      scannerRef.current = scanner;

      const handleSuccess = (decodedText: string) => {
        if (cancelled) return;
        const cleaned = decodedText.trim();
        if (!cleaned) return;

        const now = Date.now();
        const key = cleaned.toUpperCase();
        const prevTs = lastSeenMapRef.current.get(key) ?? 0;
        if (now - prevTs < SCAN_COOLDOWN_MS) {
          return;
        }
        lastSeenMapRef.current.set(key, now);

        const status = onDetectedRef.current(cleaned);
        setScanCounter((c) => c + 1);
        if (closeOnDetect) {
          window.setTimeout(() => {
            handleSafeClose();
          }, 120);
          return;
        }
        if (status) {
          setLastScan(status);
        } else {
          setLastScan({
            code: cleaned,
            label: 'Код обработан',
            color: 'teal',
          });
        }
      };

      const scanConfig = {
        fps: 12,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
          const width = Math.max(180, Math.min(320, Math.floor(viewfinderWidth * 0.82)));
          const height = Math.max(100, Math.min(180, Math.floor(viewfinderHeight * 0.48)));
          return { width, height };
        },
        aspectRatio: 1.333334,
      };

      try {
        await scanner.start({ facingMode: 'environment' }, scanConfig, handleSuccess, () => {
          // frame without barcode — ignore
        });
      } catch {
        // Fallback на первую доступную камеру (например, фронтальная веб-камера ноутбука)
        try {
          const cameras = await Html5Qrcode.getCameras();
          if (!cameras || cameras.length === 0) {
            throw new Error('Камера не обнаружена на устройстве');
          }
          await scanner.start(cameras[0].id, scanConfig, handleSuccess, () => undefined);
        } catch (err) {
          await teardownScanner();
          if (!cancelled) {
            setCameraError(
              err instanceof Error
                ? err.message
                : 'Не удалось получить доступ к камере. Проверьте разрешения браузера (HTTPS).',
            );
          }
        }
      } finally {
        if (!cancelled) {
          setStarting(false);
        }
      }
    };

    lifecycleChainRef.current = lifecycleChainRef.current.then(startTask);

    const handlePageHide = () => {
      void teardownScanner();
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', handlePageHide);
      lifecycleChainRef.current = lifecycleChainRef.current.then(() => teardownScanner());
    };
  }, [opened, containerId, teardownScanner]);

  const handleSafeClose = () => {
    lifecycleChainRef.current = lifecycleChainRef.current.then(() => teardownScanner());
    onClose();
  };

  return (
    <Modal
      closeOnClickOutside={false}
      opened={opened}
      onClose={handleSafeClose}
      fullScreen={isMobile}
      size="md"
      zIndex={zIndex}
      title={
        <Group gap="xs" align="center">
          <Camera size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Потоковое сканирование камерой
          </Text>
          {scanCounter > 0 && (
            <Badge size="sm" color="teal" variant="light" className="tabular-nums">
              Сканов: {scanCounter}
            </Badge>
          )}
        </Group>
      }
    >
      <Stack gap="sm">
        <Text size="xs" c="dimmed">
          Наведите камеру на штрихкод IMEI / S/N коробки или штрихкод аксессуара. Повторное
          срабатывание одного кода заблокировано на 1,5 сек.
        </Text>

        <Paper
          p="xs"
          style={{
            border: '1px solid #E2E8F0',
            backgroundColor: '#0F172A',
            minHeight: 240,
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          {starting && (
            <Group
              justify="center"
              align="center"
              gap="xs"
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 5,
                backgroundColor: 'rgba(15, 23, 42, 0.78)',
              }}
            >
              <Loader size="sm" color="blue" />
              <Text size="xs" c="white">
                Подключение задней камеры…
              </Text>
            </Group>
          )}
          <Box id={containerId} style={{ width: '100%', minHeight: 220 }} />
        </Paper>

        {cameraError && (
          <Alert color="red" variant="light" icon={<AlertCircle size={16} />} title="Камера недоступна">
            {cameraError}
          </Alert>
        )}

        {lastScan && (
          <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap={6} wrap="nowrap">
                <CheckCircle2 size={15} color="#0D9488" />
                <Text size="xs" fw={700} className="mono-imei">
                  {lastScan.code}
                </Text>
              </Group>
              <Badge size="sm" variant="light" color={lastScan.color}>
                {lastScan.label}
              </Badge>
            </Group>
          </Paper>
        )}

        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end">
            <Button
              variant="default"
              leftSection={<X size={15} />}
              onClick={handleSafeClose}
            >
              Остановить камеру и закрыть
            </Button>
          </Group>
        </Box>
      </Stack>
    </Modal>
  );
}
