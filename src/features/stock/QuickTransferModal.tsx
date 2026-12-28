import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { SafeModal, SafeSelect } from '../../core/ui';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  Progress,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  ArrowLeftRight,
  Barcode,
  Camera,
  CheckCircle2,
  Trash2,
  Truck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useTransferStock } from '../../api/stock';
import type {
  StaffProfile,
  StockRow,
  StorePoint,
  WarehouseRecord,
} from '../../api/types';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { useResponsive } from '../../hooks/useResponsive';
import { CameraScannerModal } from '../../components/scanner/CameraScannerModal';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
  classifyScannedCode,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { cleanImeiDigits, generateUuid } from '../../utils/format';
import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';
import {
  isScannerSoundEnabled,
  playScanError,
  playScanSuccess,
  SCANNER_SOUND_UPDATED_EVENT,
  toggleScannerSound,
} from '../../utils/scannerAudio';
import {
  filterOperationalWarehouses,
  formatOperationalWarehouseLabel,
  useVisibleLocations,
} from '../../hooks/useVisibleLocations';
import { notifyTelegramStockTransfer } from '../../services/telegramBotService';
import { buildUniqueSelectOptions } from '../../services/stock/tacDatabase';

export interface QuickTransferQueueItem {
  rowId: string;
  productId: string;
  unitId: string | null;
  model: string;
  code: string;
  conditionLabel: string;
  color: string;
  isSerialized: boolean;
  maxQty: number;
  qty: number;
}

export type QuickTransferScanResult =
  | {
      ok: true;
      item: QuickTransferQueueItem;
      nextQueue: QuickTransferQueueItem[];
    }
  | {
      ok: false;
      reason: 'empty' | 'duplicate' | 'not_found_on_source';
      message: string;
    };

/**
 * Очищает отсканированный IMEI / S/N от пробелов, дефисов, управляющих символов и префиксов (`IMEI:`, `S/N:`).
 */
export function normalizeTransferScanCode(rawInput: string): string {
  const printable = String(rawInput ?? '')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]+/g, '')
    .trim();
  if (!printable) return '';

  const withoutPrefix = printable
    .replace(
      /^(?:(?:\(s\)\s*)?(?:imei(?:\s*\/\s*meid)?\s*[12]?|имей\s*[12]?|s\/n|с\/н|sn|сн|ser(?:ial)?(?:\s*no\.?|\s*number)?)\s*[:#\-=]?\s*)/i,
      '',
    )
    .trim();

  if (!withoutPrefix) return '';

  const normalizedLayout = !/\s/.test(withoutPrefix)
    ? normalizeScannerCode(withoutPrefix)
    : withoutPrefix;

  const classified = classifyScannedCode(normalizedLayout);
  if ((classified.type === 'imei' || classified.type === 'serial') && classified.value) {
    return classified.value;
  }

  return normalizedLayout.replace(/[\s\-–—]+/g, '').toUpperCase();
}

export function stockRowToQuickTransferItem(row: StockRow): QuickTransferQueueItem {
  const imei1Digits = cleanImeiDigits(row.imei);
  const imei2Digits = cleanImeiDigits(row.imei2);
  const code =
    imei1Digits.length === 15
      ? imei1Digits
      : imei2Digits.length === 15
        ? imei2Digits
        : (row.serialNo || row.imei || row.imei2 || row.barcode || row.codeDisplay || '').trim();

  return {
    rowId: row.rowId,
    productId: String(row.productId),
    unitId: row.unitId ? String(row.unitId) : null,
    model: row.model,
    code: code && code !== '—' && code !== 'Без IMEI' ? code : '',
    conditionLabel: row.conditionKind === 'used' ? 'Б/У' : 'Новый',
    color: (row.color ?? '').trim(),
    isSerialized: Boolean(row.isSerialized || row.unitId),
    maxQty: row.isSerialized ? 1 : Math.max(1, Number(row.qty) || 1),
    qty: 1,
  };
}

function matchesRowByNormalizedCode(row: StockRow, normalizedCode: string): boolean {
  if (!normalizedCode) return false;
  const digits = cleanImeiDigits(normalizedCode);
  const is15Digits = digits.length === 15 && /^\d{15}$/.test(normalizedCode);

  const imei1 = cleanImeiDigits(row.imei);
  const imei2 = cleanImeiDigits(row.imei2);
  if (is15Digits && (imei1 === digits || imei2 === digits)) {
    return true;
  }

  const rowImeiNorm = normalizeTransferScanCode(row.imei || '');
  const rowImei2Norm = normalizeTransferScanCode(row.imei2 || '');
  const rowSerialNorm = normalizeTransferScanCode(row.serialNo || '');
  const rowBarcodeNorm = normalizeTransferScanCode(row.barcode || '');
  const rowSkuNorm = normalizeTransferScanCode(row.sku || '');
  const rowDisplayNorm = normalizeTransferScanCode(row.codeDisplay || '');

  return (
    (rowImeiNorm.length >= 4 &&
      (rowImeiNorm === normalizedCode || areSerialOrImeiCodesEquivalent(normalizedCode, row.imei))) ||
    (rowImei2Norm.length >= 4 &&
      (rowImei2Norm === normalizedCode ||
        areSerialOrImeiCodesEquivalent(normalizedCode, row.imei2))) ||
    (rowSerialNorm.length >= 4 &&
      (rowSerialNorm === normalizedCode ||
        areSerialOrImeiCodesEquivalent(normalizedCode, row.serialNo))) ||
    (rowBarcodeNorm.length >= 4 &&
      (rowBarcodeNorm === normalizedCode ||
        areProductBarcodesEquivalent(normalizedCode, row.barcode))) ||
    (rowSkuNorm.length >= 4 && rowSkuNorm === normalizedCode) ||
    (rowDisplayNorm.length >= 4 &&
      rowDisplayNorm !== 'БЕЗIMEI' &&
      rowDisplayNorm === normalizedCode)
  );
}

/**
 * Чистая функция проверки и добавления отсканированного IMEI / S/N в очередь перемещения:
 * 1) очищает код;
 * 2) блокирует дубликаты в текущей очереди;
 * 3) проверяет фактическое наличие (`status === 'in_stock'`) строго на складе `fromWarehouseId`.
 */
export function tryAddScannedRowToTransferQueue(params: {
  rawInput: string;
  fromWarehouseId: string;
  allInStockRows: readonly StockRow[];
  currentQueue: readonly QuickTransferQueueItem[];
}): QuickTransferScanResult {
  if (isEsimEidBarcode(params.rawInput)) {
    return {
      ok: false,
      reason: 'not_found_on_source',
      message:
        'Отсканирован EID (eSIM, 32 цифры) — отсканируйте штрихкод IMEI (15 цифр), S/N или EAN/UPC товара',
    };
  }
  const cleanCode = normalizeTransferScanCode(params.rawInput);
  if (!cleanCode) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Введите или отсканируйте IMEI / серийный номер товара',
    };
  }

  const sourceWhId = String(params.fromWarehouseId ?? '').trim();
  if (!sourceWhId) {
    return {
      ok: false,
      reason: 'not_found_on_source',
      message: 'Сначала выберите точку / склад отправления («Откуда»)',
    };
  }

  // 1. Проверка дубля серийного номера / IMEI в текущей очереди
  const alreadyQueuedSerial = params.currentQueue.find((queued) => {
    if (!queued.isSerialized) return false;
    const queuedNorm = normalizeTransferScanCode(queued.code);
    return queuedNorm === cleanCode;
  });

  if (alreadyQueuedSerial) {
    return {
      ok: false,
      reason: 'duplicate',
      message: `Дубликат: «${alreadyQueuedSerial.model}» (${alreadyQueuedSerial.code}) уже добавлен в очередь перемещения`,
    };
  }

  // 2. Поиск позиции в наличии строго на выбранной точке «Откуда»
  const foundOnSource = params.allInStockRows.find(
    (row) =>
      row.status === 'in_stock' &&
      row.qty > 0 &&
      String(row.warehouseId) === sourceWhId &&
      matchesRowByNormalizedCode(row, cleanCode),
  );

  if (!foundOnSource) {
    // Проверяем, не числится ли этот IMEI на другой точке, чтобы дать точную подсказку
    const foundElsewhere = params.allInStockRows.find(
      (row) =>
        row.status === 'in_stock' &&
        row.qty > 0 &&
        String(row.warehouseId) !== sourceWhId &&
        matchesRowByNormalizedCode(row, cleanCode),
    );
    if (foundElsewhere) {
      const otherPoint = foundElsewhere.pointName || foundElsewhere.warehouseName || 'другом складе';
      return {
        ok: false,
        reason: 'not_found_on_source',
        message: `Товар «${foundElsewhere.model}» (${cleanCode}) числится на складе «${otherPoint}», а не на выбранной точке отправления`,
      };
    }

    return {
      ok: false,
      reason: 'not_found_on_source',
      message: `Товар с IMEI / кодом «${cleanCode}» не найден в наличии на точке отправления`,
    };
  }

  // Если товар серийный и уже есть в очереди по rowId
  const existingIdx = params.currentQueue.findIndex((q) => q.rowId === foundOnSource.rowId);
  if (existingIdx >= 0) {
    const existingItem = params.currentQueue[existingIdx];
    if (existingItem.isSerialized || existingItem.qty >= existingItem.maxQty) {
      return {
        ok: false,
        reason: 'duplicate',
        message: foundOnSource.isSerialized
          ? `Дубликат: «${foundOnSource.model}» уже находится в очереди перемещения`
          : `Достигнут доступный остаток на точке (${existingItem.maxQty} шт.) для «${foundOnSource.model}»`,
      };
    }

    const updatedItem: QuickTransferQueueItem = {
      ...existingItem,
      qty: existingItem.qty + 1,
    };
    const nextQueue = [...params.currentQueue];
    nextQueue[existingIdx] = updatedItem;
    return {
      ok: true,
      item: updatedItem,
      nextQueue,
    };
  }

  const newItem = stockRowToQuickTransferItem(foundOnSource);
  return {
    ok: true,
    item: newItem,
    nextQueue: [...params.currentQueue, newItem],
  };
}

export interface QuickTransferModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  currentStore?: StorePoint | null;
  initialRows?: StockRow[];
  allInStockRows: StockRow[];
  warehouses: WarehouseRecord[];
  defaultFromWarehouseId?: string | null;
  onTransferred?: () => void;
}

export function QuickTransferModal({
  opened,
  onClose,
  staff,
  currentStore = null,
  initialRows = [],
  allInStockRows,
  warehouses: rawWarehousesProp,
  defaultFromWarehouseId = null,
  onTransferred,
}: QuickTransferModalProps) {
  const { isMobile } = useResponsive();
  const { online } = useCrmNetworkStatus();
  const transferMutation = useTransferStock();

  const {
    locations: visibleLocations,
    archivedIdsSet,
    allPointIdsSet,
  } = useVisibleLocations();

  const warehouses = useMemo(
    () =>
      filterOperationalWarehouses(
        rawWarehousesProp,
        visibleLocations,
        archivedIdsSet,
        allPointIdsSet,
      ),
    [rawWarehousesProp, visibleLocations, archivedIdsSet, allPointIdsSet],
  );

  const warehouseOptions = useMemo(
    () =>
      buildUniqueSelectOptions(
        warehouses,
        (w) => w.id,
        (w) => formatOperationalWarehouseLabel(w),
      ),
    [warehouses],
  );

  const warehouseById = useMemo(
    () => new Map(warehouses.map((w) => [String(w.id), w])),
    [warehouses],
  );

  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const requestIdRef = useRef<string>(generateUuid());

  const [fromWarehouseId, setFromWarehouseId] = useState<string>('');
  const [toWarehouseId, setToWarehouseId] = useState<string>('');
  const [scanInput, setScanInput] = useState<string>('');
  const [queue, setQueue] = useState<QuickTransferQueueItem[]>([]);
  const [scanErrorMessage, setScanErrorMessage] = useState<string | null>(null);
  const [errorFlash, setErrorFlash] = useState<boolean>(false);
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isScannerSoundEnabled());

  useEffect(() => {
    const onSoundSync = () => setSoundEnabled(isScannerSoundEnabled());
    window.addEventListener(SCANNER_SOUND_UPDATED_EVENT, onSoundSync);
    return () => {
      window.removeEventListener(SCANNER_SOUND_UPDATED_EVENT, onSoundSync);
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const focusScanInput = useCallback(() => {
    window.setTimeout(() => {
      scanInputRef.current?.focus();
    }, 35);
  }, []);

  const triggerErrorFlash = useCallback(() => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    setErrorFlash(true);
    flashTimerRef.current = window.setTimeout(() => {
      setErrorFlash(false);
      flashTimerRef.current = null;
    }, 420);
  }, []);

  // Инициализация направления и предзаполненных позиций при открытии модалки
  useEffect(() => {
    if (!opened) return;

    const validSeeds = initialRows.filter((r) => r.status === 'in_stock' && r.qty > 0);
    const seedWh = validSeeds[0]?.warehouseId ? String(validSeeds[0].warehouseId) : '';
    const storeCashWh = currentStore?.cashWh ? String(currentStore.cashWh) : '';
    const fallbackDef = defaultFromWarehouseId ? String(defaultFromWarehouseId) : '';

    const knownIds = new Set(warehouseOptions.map((o) => o.value));
    const resolvedFrom =
      (seedWh && knownIds.has(seedWh) ? seedWh : '') ||
      (storeCashWh && knownIds.has(storeCashWh) ? storeCashWh : '') ||
      (fallbackDef && knownIds.has(fallbackDef) ? fallbackDef : '') ||
      warehouseOptions[0]?.value ||
      '';

    const resolvedTo =
      warehouseOptions.find((o) => o.value !== resolvedFrom)?.value || '';

    const matchingSeeds = validSeeds
      .filter((r) => String(r.warehouseId) === resolvedFrom)
      .map(stockRowToQuickTransferItem);

    setFromWarehouseId(resolvedFrom);
    setToWarehouseId(resolvedTo);
    setQueue(matchingSeeds);
    setScanInput('');
    setScanErrorMessage(null);
    setErrorFlash(false);
    requestIdRef.current = generateUuid();
    focusScanInput();
  }, [
    opened,
    initialRows,
    currentStore?.cashWh,
    defaultFromWarehouseId,
    warehouseOptions,
    focusScanInput,
  ]);

  const toWarehouseOptions = useMemo(
    () => warehouseOptions.filter((opt) => opt.value !== fromWarehouseId),
    [warehouseOptions, fromWarehouseId],
  );

  const safeFromValue = useMemo(
    () =>
      warehouseOptions.some((o) => o.value === fromWarehouseId) ? fromWarehouseId : null,
    [warehouseOptions, fromWarehouseId],
  );

  const safeToValue = useMemo(
    () =>
      toWarehouseOptions.some((o) => o.value === toWarehouseId) ? toWarehouseId : null,
    [toWarehouseOptions, toWarehouseId],
  );

  const handleChangeFromWarehouse = (nextFrom: string | null) => {
    const cleanFrom = nextFrom ? String(nextFrom) : '';
    setFromWarehouseId(cleanFrom);
    setScanErrorMessage(null);

    if (cleanFrom && cleanFrom === toWarehouseId) {
      const firstOther = warehouseOptions.find((o) => o.value !== cleanFrom)?.value ?? '';
      setToWarehouseId(firstOther);
    }

    // Оставляем в очереди только позиции, реально принадлежащие новому складу отправления
    setQueue((prev) => {
      if (prev.length === 0) return prev;
      const validIdsOnNewFrom = new Set(
        allInStockRows
          .filter((r) => r.status === 'in_stock' && String(r.warehouseId) === cleanFrom)
          .map((r) => r.rowId),
      );
      return prev.filter((item) => validIdsOnNewFrom.has(item.rowId));
    });
    focusScanInput();
  };

  const processScannedCode = useCallback(
    (rawCode: string) => {
      const result = tryAddScannedRowToTransferQueue({
        rawInput: rawCode,
        fromWarehouseId,
        allInStockRows,
        currentQueue: queue,
      });

      if (!result.ok) {
        playScanError();
        triggerErrorFlash();
        setScanErrorMessage(result.message);
        setScanInput('');
        focusScanInput();
        return;
      }

      playScanSuccess();
      setQueue(result.nextQueue);
      setScanErrorMessage(null);
      setScanInput('');
      focusScanInput();
    },
    [fromWarehouseId, allInStockRows, queue, triggerErrorFlash, focusScanInput],
  );

  // Поддержка USB / Bluetooth сканера штрихкодов без обязательного клика в инпут
  useBarcodeScanner({
    enabled: opened && !cameraOpen,
    minLength: 5,
    onScan: (scanned) => {
      processScannedCode(scanned);
    },
  });

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!scanInput.trim()) return;
      processScannedCode(scanInput);
    }
  };

  const handleRemoveQueueItem = (rowId: string) => {
    setQueue((prev) => prev.filter((item) => item.rowId !== rowId));
    focusScanInput();
  };

  const totalUnitsCount = useMemo(
    () => queue.reduce((sum, item) => sum + Math.max(1, item.qty), 0),
    [queue],
  );

  const sourceCountAvailable = useMemo(
    () =>
      allInStockRows.filter(
        (r) => r.status === 'in_stock' && r.qty > 0 && String(r.warehouseId) === fromWarehouseId,
      ).length,
    [allInStockRows, fromWarehouseId],
  );

  const handleExecuteTransfer = async () => {
    if (transferMutation.isPending || queue.length === 0) return;

    if (!safeFromValue || !safeToValue || safeFromValue === safeToValue) {
      playScanError();
      setScanErrorMessage('Выберите различные точки отправления («Откуда») и назначения («Куда»)');
      return;
    }

    if (!online) {
      notifications.show({
        color: 'orange',
        title: 'Нет подключения к интернету',
        message: 'Проведение перемещения требует активного соединения с сервером.',
      });
      return;
    }

    const fromWh = warehouseById.get(safeFromValue);
    const toWh = warehouseById.get(safeToValue);
    const fromLocationLabel =
      fromWh?.pointName || fromWh?.name || 'Склад отправления';
    const targetLocationLabel =
      toWh?.pointName || toWh?.name || 'Склад назначения';

    try {
      const res = await transferMutation.mutateAsync({
        requestId: requestIdRef.current,
        fromWarehouseId: safeFromValue,
        toWarehouseId: safeToValue,
        comment: `Быстрое перемещение по IMEI (${fromLocationLabel} → ${targetLocationLabel})`,
        items: queue.map((q) => ({
          rowId: q.rowId,
          productId: q.productId,
          unitId: q.unitId,
          model: q.model,
          imei: q.code,
          qty: q.qty,
        })),
      });

      playScanSuccess();

      notifications.show({
        color: 'teal',
        title: `Перемещение №${res.docNum} выполнено`,
        message: `Успешно перемещено ${totalUnitsCount} товаров на точку ${targetLocationLabel}`,
      });

      notifyTelegramStockTransfer({
        fromLocation: fromLocationLabel,
        toLocation: targetLocationLabel,
        staffName: staff.fullName,
        docNum: res.docNum,
        items: queue.map((q) => ({
          model: q.model,
          code: q.code || undefined,
          qty: q.qty,
        })),
        totalUnits: totalUnitsCount,
      });

      onTransferred?.();
      onClose();
    } catch (err) {
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Ошибка перемещения товаров',
        message:
          err instanceof Error
            ? err.message
            : 'Не удалось провести документ перемещения между точками',
      });
    }
  };

  return (
    <>
      <SafeModal
        opened={opened}
        onClose={onClose}
        fullScreen={isMobile}
        size="lg"
        centered={!isMobile}
        title={
          <Group gap={8} wrap="wrap">
            <Truck size={19} color="#2563EB" />
            <Text fw={700} size="md">
              Быстрое перемещение по скану IMEI
            </Text>
          </Group>
        }
      >
        <Stack gap="sm">
          {/* 1. Верхняя панель выбора направления Откуда -> Куда + Звук сканера */}
          <Paper
            p="sm"
            radius="md"
            style={{
              backgroundColor: '#F8FAFC',
              border: '1px solid #E2E8F0',
            }}
          >
            <Stack gap="xs">
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Group gap={6} align="center">
                  <ArrowLeftRight size={15} color="#2563EB" />
                  <Text size="xs" fw={700} c="#0F172A">
                    Направление перемещения
                  </Text>
                  <Badge size="xs" variant="light" color="gray" className="tabular-nums">
                    Доступно на точке: {sourceCountAvailable} поз.
                  </Badge>
                </Group>

                <Tooltip
                  label={
                    soundEnabled
                      ? 'Звук сканера включён (нажмите, чтобы выключить)'
                      : 'Звук сканера выключен (нажмите, чтобы включить)'
                  }
                >
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="light"
                    color={soundEnabled ? 'blue' : 'gray'}
                    leftSection={
                      soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />
                    }
                    data-testid="quick-transfer-sound-toggle"
                    onClick={() => setSoundEnabled(toggleScannerSound())}
                  >
                    Звук сканера
                  </Button>
                </Tooltip>
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                <SafeSelect
                  size="xs"
                  label="Откуда (склад отправления)"
                  placeholder="Выберите склад"
                  required
                  searchable
                  comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                  data={warehouseOptions}
                  value={safeFromValue}
                  data-testid="quick-transfer-from-select"
                  onChange={handleChangeFromWarehouse}
                />

                <SafeSelect
                  size="xs"
                  label="Куда (целевая точка)"
                  placeholder={
                    toWarehouseOptions.length === 0
                      ? 'Нет других активных складов'
                      : 'Выберите целевую точку'
                  }
                  required
                  searchable
                  comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                  data={toWarehouseOptions}
                  value={safeToValue}
                  data-testid="quick-transfer-to-select"
                  onChange={(val) => {
                    setToWarehouseId(val ? String(val) : '');
                    focusScanInput();
                  }}
                />
              </SimpleGrid>
            </Stack>
          </Paper>

          {/* 2. Поле беспрерывного сканирования IMEI / S/N */}
          <Paper
            p="sm"
            radius="md"
            style={{
              backgroundColor: errorFlash ? '#FEF2F2' : '#FFFFFF',
              border: `1.5px solid ${errorFlash ? '#EF4444' : '#CBD5E1'}`,
              transition: 'border-color 140ms ease, background-color 140ms ease',
            }}
          >
            <Stack gap="xs">
              <Group gap="xs" align="flex-end" wrap="wrap">
                <TextInput
                  ref={scanInputRef}
                  data-autofocus
                  size="sm"
                  style={{ flex: '1 1 210px' }}
                  label="Беспрерывное сканирование IMEI / S/N"
                  placeholder="Отсканируйте штрихкод IMEI / S/N или введите и нажмите Enter…"
                  leftSection={<Barcode size={17} color="#2563EB" />}
                  className="mono-imei tabular-nums"
                  data-testid="quick-transfer-scan-input"
                  value={scanInput}
                  onChange={(e) => {
                    setScanInput(normalizeScannerCode(e.currentTarget.value));
                    if (scanErrorMessage) setScanErrorMessage(null);
                  }}
                  onKeyDown={handleInputKeyDown}
                />

                <Group gap={6} wrap="nowrap" style={{ flex: isMobile ? '1 1 100%' : undefined }}>
                  <Button
                    type="button"
                    size="sm"
                    variant="light"
                    color="blue"
                    data-testid="quick-transfer-add-btn"
                    onClick={() => processScannedCode(scanInput)}
                    style={{ flex: isMobile ? 1 : undefined }}
                  >
                    Добавить
                  </Button>

                  <Tooltip label="Сканировать камерой">
                    <ActionIcon
                      type="button"
                      size={36}
                      variant="default"
                      aria-label="Сканировать камерой"
                      onClick={() => setCameraOpen(true)}
                    >
                      <Camera size={17} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
              </Group>

              {scanErrorMessage && (
                <Alert
                  color="red"
                  variant="light"
                  radius="md"
                  p="xs"
                  icon={<AlertCircle size={16} />}
                  data-testid="quick-transfer-error-alert"
                >
                  <Text size="xs" fw={600} c="red.9">
                    {scanErrorMessage}
                  </Text>
                </Alert>
              )}
            </Stack>
          </Paper>

          {/* 3. Таблица / карточки отсканированных позиций */}
          <Paper
            p="xs"
            radius="md"
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
            }}
          >
            {queue.length === 0 ? (
              <Stack align="center" justify="center" py="lg" gap={4}>
                <Barcode size={26} color="#94A3B8" />
                <Text size="sm" fw={600} c="dimmed" ta="center">
                  Очередь перемещения пуста
                </Text>
                <Text size="xs" c="dimmed" ta="center">
                  Сканируйте IMEI или S/N подряд — позиции будут мгновенно добавляться в список
                </Text>
              </Stack>
            ) : isMobile ? (
              <Stack gap={6} data-testid="quick-transfer-queue-list">
                {queue.map((item, idx) => (
                  <Paper
                    key={item.rowId}
                    p="xs"
                    radius="sm"
                    style={{
                      backgroundColor: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                    }}
                  >
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Text size="xs" fw={700} lineClamp={2}>
                          {idx + 1}. {item.model}
                        </Text>
                        <Text size="11px" c="dimmed" className="mono-imei tabular-nums" mt={2}>
                          {item.code || `Кол-во: ${item.qty} шт.`}
                        </Text>
                        <Group gap={5} mt={4} wrap="wrap">
                          <Badge
                            size="xs"
                            variant="light"
                            color={item.conditionLabel === 'Б/У' ? 'orange' : 'blue'}
                          >
                            {item.conditionLabel}
                          </Badge>
                          {item.color && (
                            <Badge size="xs" variant="outline" color="gray">
                              {item.color}
                            </Badge>
                          )}
                          {!item.isSerialized && item.qty > 1 && (
                            <Badge size="xs" color="teal" className="tabular-nums">
                              ×{item.qty} шт.
                            </Badge>
                          )}
                        </Group>
                      </Box>

                      <ActionIcon
                        type="button"
                        size="sm"
                        color="red"
                        variant="subtle"
                        aria-label={`Удалить ${item.model}`}
                        onClick={() => handleRemoveQueueItem(item.rowId)}
                      >
                        <X size={15} />
                      </ActionIcon>
                    </Group>
                  </Paper>
                ))}
              </Stack>
            ) : (
              <ScrollArea.Autosize mah={280}>
                <Table
                  striped
                  highlightOnHover
                  verticalSpacing={6}
                  horizontalSpacing="xs"
                  data-testid="quick-transfer-queue-list"
                >
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th style={{ width: 38 }}>#</Table.Th>
                      <Table.Th>Модель</Table.Th>
                      <Table.Th>IMEI / S/N</Table.Th>
                      <Table.Th>Статус / Цвет</Table.Th>
                      <Table.Th style={{ width: 44 }} />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {queue.map((item, idx) => (
                      <Table.Tr key={item.rowId}>
                        <Table.Td>
                          <Text size="xs" c="dimmed" className="tabular-nums">
                            {idx + 1}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" fw={600} lineClamp={1}>
                            {item.model}
                            {!item.isSerialized && item.qty > 1 ? ` (×${item.qty})` : ''}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" className="mono-imei tabular-nums">
                            {item.code || '—'}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={5} wrap="nowrap">
                            <Badge
                              size="xs"
                              variant="light"
                              color={item.conditionLabel === 'Б/У' ? 'orange' : 'blue'}
                            >
                              {item.conditionLabel}
                            </Badge>
                            {item.color && (
                              <Text size="xs" c="dimmed" lineClamp={1}>
                                {item.color}
                              </Text>
                            )}
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <ActionIcon
                            type="button"
                            size="sm"
                            color="red"
                            variant="subtle"
                            aria-label={`Удалить ${item.model}`}
                            onClick={() => handleRemoveQueueItem(item.rowId)}
                          >
                            <Trash2 size={14} />
                          </ActionIcon>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea.Autosize>
            )}

            <Group
              justify="space-between"
              align="center"
              mt="xs"
              pt="xs"
              wrap="wrap"
              gap="xs"
              style={{ borderTop: '1px solid #E2E8F0' }}
            >
              <Group gap={6}>
                <CheckCircle2 size={15} color="#0D9488" />
                <Text
                  size="xs"
                  fw={700}
                  className="tabular-nums"
                  data-testid="quick-transfer-total-badge"
                >
                  Всего к перемещению: {totalUnitsCount} шт.
                </Text>
              </Group>

              {queue.length > 0 && (
                <Button
                  type="button"
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  onClick={() => {
                    setQueue([]);
                    setScanErrorMessage(null);
                    focusScanInput();
                  }}
                >
                  Очистить очередь
                </Button>
              )}
            </Group>
          </Paper>

          {transferMutation.isPending && (
            <Progress value={100} animated size="sm" radius="xl" color="blue" />
          )}

          {/* 4. Закреплённый футер исполнения */}
          <Box className="crm-sticky-modal-footer">
            <Group justify="flex-end" gap="xs" wrap="wrap">
              <Button
                type="button"
                variant="default"
                onClick={onClose}
                disabled={transferMutation.isPending}
                style={{ flex: isMobile ? '1 1 100%' : undefined }}
                mih={42}
              >
                Отмена
              </Button>

              <Button
                type="button"
                color="blue"
                leftSection={<Truck size={16} />}
                loading={transferMutation.isPending}
                disabled={
                  queue.length === 0 ||
                  !safeFromValue ||
                  !safeToValue ||
                  safeFromValue === safeToValue ||
                  !online
                }
                data-testid="quick-transfer-submit-btn"
                onClick={() => void handleExecuteTransfer()}
                style={{ flex: isMobile ? '1 1 100%' : undefined }}
                className="tabular-nums"
                mih={42}
              >
                Переместить ({totalUnitsCount} шт.)
              </Button>
            </Group>
          </Box>
        </Stack>
      </SafeModal>

      <CameraScannerModal
        opened={cameraOpen}
        onClose={() => {
          setCameraOpen(false);
          focusScanInput();
        }}
        onDetected={(detectedCode) => {
          setCameraOpen(false);
          processScannedCode(detectedCode);
        }}
      />
    </>
  );
}
