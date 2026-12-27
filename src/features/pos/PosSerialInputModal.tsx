import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { AlertTriangle, Barcode, Camera, Check } from 'lucide-react';
import { playScannerBeep, useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { useResponsive } from '../../hooks/useResponsive';
import { CameraScannerModal } from '../../components/scanner/CameraScannerModal';
import { isEsimEidBarcode, isValidImeiLuhn } from '../../utils/barcodeClassifier';
import { formatMoney } from '../../utils/format';
import {
  cleanScannedSerialOrImei,
  normalizeSerialComparisonKey,
} from '../../services/posSerialPromptConfig';

export interface ExistingCartSerialRef {
  code: string;
  itemName: string;
  lineId?: string;
}

export interface PosSerialInputModalProps {
  opened: boolean;
  mode?: 'add' | 'edit';
  required?: boolean;
  itemName: string;
  price: number;
  initialSerial?: string;
  editingLineId?: string | null;
  existingCartSerials: ExistingCartSerialRef[];
  onConfirm: (cleanSerialOrImei: string) => void;
  onSkip: () => void;
  onClose: () => void;
}

export function PosSerialInputModal({
  opened,
  mode = 'add',
  required = false,
  itemName,
  price,
  initialSerial = '',
  editingLineId = null,
  existingCartSerials,
  onConfirm,
  onSkip,
  onClose,
}: PosSerialInputModalProps) {
  const { isMobile } = useResponsive();
  const isTouchDevice =
    isMobile ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [rawValue, setRawValue] = useState(initialSerial);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [eidRejectedWarning, setEidRejectedWarning] = useState(false);

  useEffect(() => {
    if (!opened) {
      setCameraOpen(false);
      return;
    }
    setEidRejectedWarning(false);
    setRawValue(initialSerial ? cleanScannedSerialOrImei(initialSerial) : '');
    if (isTouchDevice) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      if (initialSerial) {
        inputRef.current?.select();
      }
    }, 35);
    return () => window.clearTimeout(timer);
  }, [opened, initialSerial, itemName, isTouchDevice]);

  const cleanValue = useMemo(() => cleanScannedSerialOrImei(rawValue), [rawValue]);
  const normalizedKey = useMemo(
    () => normalizeSerialComparisonKey(cleanValue),
    [cleanValue],
  );

  const duplicateInCart = useMemo(() => {
    if (normalizedKey.length < 4) return null;
    return (
      existingCartSerials.find((entry) => {
        if (editingLineId && entry.lineId === editingLineId) return false;
        return normalizeSerialComparisonKey(entry.code) === normalizedKey;
      }) ?? null
    );
  }, [normalizedKey, existingCartSerials, editingLineId]);

  const checkDuplicateForCandidate = useCallback(
    (candidateClean: string): ExistingCartSerialRef | null => {
      const key = normalizeSerialComparisonKey(candidateClean);
      if (key.length < 4) return null;
      return (
        existingCartSerials.find((entry) => {
          if (editingLineId && entry.lineId === editingLineId) return false;
          return normalizeSerialComparisonKey(entry.code) === key;
        }) ?? null
      );
    },
    [existingCartSerials, editingLineId],
  );

  const handleIncomingScannedCode = useCallback(
    (scannedRaw: string) => {
      if (isEsimEidBarcode(scannedRaw)) {
        playScannerBeep('error');
        setEidRejectedWarning(true);
        setRawValue('');
        return;
      }
      setEidRejectedWarning(false);
      const cleaned = cleanScannedSerialOrImei(scannedRaw);
      if (!cleaned) return;
      setRawValue(cleaned);

      if (cleaned.length < 4) {
        playScannerBeep('warning');
        return;
      }

      if (/^\d{15}$/.test(cleaned) && !isValidImeiLuhn(cleaned)) {
        playScannerBeep('error');
        return;
      }

      const dup = checkDuplicateForCandidate(cleaned);
      if (dup) {
        playScannerBeep('error');
        return;
      }

      playScannerBeep('success');
      setCameraOpen(false);
      onConfirm(cleaned);
    },
    [checkDuplicateForCandidate, onConfirm],
  );

  useBarcodeScanner({
    enabled: opened && !cameraOpen,
    minLength: 4,
    onScan: handleIncomingScannedCode,
  });

  const isEidInput = isEsimEidBarcode(rawValue);
  const isImei15 = /^\d{15}$/.test(cleanValue);
  const isImeiLuhnInvalid = isImei15 && !isValidImeiLuhn(cleanValue);
  const canConfirm = cleanValue.length >= 4 && !duplicateInCart && !isEidInput && !isImeiLuhnInvalid;

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canConfirm) return;
    onConfirm(cleanValue);
  };

  return (
    <>
      <Modal
      closeOnClickOutside={false}
        opened={opened}
        onClose={onClose}
        size="sm"
        centered
        fullScreen={isMobile}
        trapFocus={!isTouchDevice}
        closeOnEscape={!cameraOpen}
        radius="md"
        zIndex={360}
        title={
          <Box>
            <Group gap={6} align="center" wrap="wrap">
              <Text fw={700} size="md" lh={1.25}>
                Указать IMEI или серийный номер
              </Text>
              {required && (
                <Badge size="xs" color="red" variant="light">
                  Обязательно
                </Badge>
              )}
            </Group>
            <Text size="xs" c="dimmed" mt={2} lineClamp={2} className="tabular-nums">
              {itemName} • {formatMoney(price)}
            </Text>
          </Box>
        }
        styles={{
          content: {
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
          },
          header: {
            backgroundColor: '#FFFFFF',
            borderBottom: '1px solid #F1F5F9',
            paddingBottom: 10,
          },
          body: {
            paddingTop: 14,
          },
        }}
      >
        <form onSubmit={handleFormSubmit}>
          <Stack gap="md">
            <Stack gap={6}>
              <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                <Text size="xs" fw={600} c="dark.7">
                  IMEI (15 цифр) или S/N с коробки
                </Text>
                {cleanValue.length >= 4 && !isEidInput && (
                  <Badge
                    size="xs"
                    variant="light"
                    color={
                      duplicateInCart || isImeiLuhnInvalid
                        ? 'orange'
                        : isImei15
                          ? 'teal'
                          : 'blue'
                    }
                    className="tabular-nums"
                  >
                    {isImei15
                      ? isImeiLuhnInvalid
                        ? 'IMEI · ошибка Luhn'
                        : 'IMEI · 15 цифр ✓ Luhn'
                      : `S/N · ${cleanValue.length} симв.`}
                  </Badge>
                )}
              </Group>

              <Group gap="xs" wrap="nowrap" align="stretch">
                <TextInput
                  ref={inputRef}
                  {...(!isTouchDevice ? { 'data-autofocus': true } : {})}
                  style={{ flex: 1, minWidth: 0 }}
                  size="md"
                  placeholder="Отсканируйте или введите IMEI / S/N…"
                  aria-label="IMEI или серийный номер"
                  leftSection={<Barcode size={18} color="#2563EB" />}
                  value={rawValue}
                  onChange={(event) => {
                    const val = normalizeScannerCode(event.currentTarget.value);
                    if (isEsimEidBarcode(val)) {
                      playScannerBeep('error');
                      setEidRejectedWarning(true);
                      setRawValue('');
                      return;
                    }
                    setEidRejectedWarning(false);
                    setRawValue(val);
                  }}
                  styles={{
                    input: {
                      fontFamily:
                        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                      fontVariantNumeric: 'tabular-nums',
                      letterSpacing: '0.02em',
                    },
                  }}
                />
                <Button
                  type="button"
                  variant="light"
                  color="blue"
                  size="md"
                  px="sm"
                  style={{ flexShrink: 0 }}
                  leftSection={<Camera size={16} />}
                  onClick={() => setCameraOpen(true)}
                  aria-label="Сканировать камерой"
                >
                  Камера
                </Button>
              </Group>

              <Text size="11px" c="dimmed" lh={1.35}>
                {required ? (
                  <>
                    Для серийного товара продажа без IMEI или S/N запрещена. Отсканируйте штрихкод либо введите минимум 4 символа вручную.
                  </>
                ) : (
                  <>
                    Поддерживается USB-сканер штрихкодов (автодобавление после скана), камера телефона и ручной ввод. Номер сохранится в чеке, гарантийном талоне и поиске по <b>F9</b>.
                  </>
                )}
              </Text>
            </Stack>

            {(eidRejectedWarning || isEidInput) && (
              <Alert
                variant="light"
                color="orange"
                radius="md"
                py="xs"
                px="sm"
                icon={<AlertTriangle size={16} />}
                data-testid="pos-serial-eid-warning"
              >
                <Text size="xs" fw={600}>
                  Отсканирован 32-значный EID (eSIM), а не IMEI. Наведите сканер на штрихкод IMEI (15 цифр) или S/N.
                </Text>
              </Alert>
            )}

            {isImeiLuhnInvalid && (
              <Alert
                variant="light"
                color="orange"
                radius="md"
                py="xs"
                px="sm"
                icon={<AlertTriangle size={16} />}
                data-testid="pos-serial-luhn-warning"
              >
                <Text size="xs" fw={600}>
                  Контрольная сумма 15-значного IMEI (алгоритм Луна) не сходится — проверьте цифры или отсканируйте штрихкод.
                </Text>
              </Alert>
            )}

            {duplicateInCart && (
              <Alert
                color="orange"
                variant="light"
                py="xs"
                px="sm"
                icon={<AlertTriangle size={16} />}
                title="Дубликат номера в текущей корзине"
              >
                <Text size="xs">
                  Код <b className="mono-imei">{cleanValue}</b> уже привязан к позиции «{duplicateInCart.itemName}» в этом чеке. Отсканируйте другой экземпляр.
                </Text>
              </Alert>
            )}

            <Box className={isMobile ? 'crm-modal-sticky-footer' : undefined}>
              <Group justify="space-between" gap="xs" wrap="nowrap">
                {required ? (
                  <Button
                    type="button"
                    variant="default"
                    size={isMobile ? 'md' : 'sm'}
                    onClick={onClose}
                    style={{ flex: isMobile ? 1 : undefined }}
                  >
                    Отмена
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    size={isMobile ? 'md' : 'sm'}
                    onClick={onSkip}
                    style={{ flex: isMobile ? 1 : undefined }}
                  >
                    Пропустить
                  </Button>
                )}

                <Button
                  type="submit"
                  color="blue"
                  size={isMobile ? 'md' : 'sm'}
                  disabled={!canConfirm}
                  leftSection={<Check size={15} />}
                  style={{ flex: isMobile ? 1.35 : undefined }}
                >
                  {mode === 'edit' ? 'Сохранить номер' : 'Добавить с номером'}
                </Button>
              </Group>
            </Box>
          </Stack>
        </form>
      </Modal>

      <CameraScannerModal
        opened={cameraOpen}
        onClose={() => setCameraOpen(false)}
        closeOnDetect
        zIndex={520}
        onDetected={(code) => {
          const cleaned = cleanScannedSerialOrImei(code);
          const dup = checkDuplicateForCandidate(cleaned);
          handleIncomingScannedCode(code);
          if (!cleaned || cleaned.length < 4) {
            return {
              code: cleaned || code,
              label: 'Слишком короткий код (минимум 4 символа)',
              color: 'orange',
            };
          }
          if (dup) {
            return {
              code: cleaned,
              label: `Уже в корзине: ${dup.itemName}`,
              color: 'orange',
            };
          }
          return {
            code: cleaned,
            label: `${itemName} · номер принят`,
            color: 'teal',
          };
        }}
      />
    </>
  );
}
