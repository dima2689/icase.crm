import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  Barcode,
  BatteryCharging,
  Eye,
  LayoutGrid,
  Printer,
  RotateCcw,
  ScanBarcode,
  Scissors,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { usePrintTemplates } from '../../api/printTemplates';
import { buildDefaultPrintTemplates } from '../../services/printing/presets';
import type { StockRow, StorePoint } from '../../api/types';
import { useResponsive } from '../../hooks/useResponsive';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { formatMoney } from '../../utils/format';
import { playScanError, playScanSuccess } from '../../utils/scannerAudio';
import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import {
  A4_HEIGHT_MM,
  A4_WIDTH_MM,
  calculateA4GridStats,
  imposeLabelsOnA4,
  mergeThermalLabelBuffers,
} from './a4GridImposition';
import type { PrintTargetKind } from './PriceTagPrintModal';
import { openQuickPdfPreviewInPlace } from '../../utils/directPdfPrint';
import {
  dispatchPdfBytesToPrinter,
  formatPriceTagInputs,
  generateRawPdfBytes,
  resolveAutoPriceTagTemplate,
  type PriceTagStoreConfig,
} from '../../services/printing/printEngine';
import { loadQzSettings, resolvePreferredPriceTagFormat } from '../../services/printing/qzService';
import type { PrintTemplateRecord } from '../../services/printing/types';

export type BatchPrintOutputMode = 'a4_grid' | 'thermal';

export interface BatchQueueEntry {
  row: StockRow;
  copies: number;
}

export interface BatchPriceTagModalProps {
  opened: boolean;
  initialRows: StockRow[];
  allAvailableRows?: StockRow[];
  currentStore?: StorePoint | null;
  initialPrintKind?: PrintTargetKind;
  zIndex?: number;
  onClose: () => void;
  onClearSelection?: () => void;
}

export type BatchPrintScanOutcome =
  | {
      ok: true;
      action: 'added' | 'incremented';
      entry: BatchQueueEntry;
      nextQueue: BatchQueueEntry[];
    }
  | {
      ok: false;
      reason: 'empty' | 'eid' | 'already_queued_serial' | 'not_found';
      message: string;
    };

function matchesBatchPrintRow(row: StockRow, normalizedScan: string): boolean {
  if (!normalizedScan) return false;
  if (row.imei && areSerialOrImeiCodesEquivalent(normalizedScan, row.imei)) return true;
  if (row.imei2 && areSerialOrImeiCodesEquivalent(normalizedScan, row.imei2)) return true;
  if (row.serialNo && areSerialOrImeiCodesEquivalent(normalizedScan, row.serialNo)) return true;
  if (row.barcode && areProductBarcodesEquivalent(normalizedScan, row.barcode)) return true;
  if (row.sku && row.sku.trim().replace(/\s+/g, '').toUpperCase() === normalizedScan.toUpperCase()) {
    return true;
  }
  return false;
}

/**
 * Чистая функция сканирования штрихкода в очереди массовой печати ценников:
 * - блокирует 32-значный eSIM EID;
 * - конвертирует раскладку ЙЦУКЕН и сопоставляет IMEI, IMEI 2, S+Serial, UPC-A <-> EAN-13 и SKU;
 * - для несерийного товара в очереди увеличивает количество копий (+1 до 50), а для серийного защищает от случайного дубля;
 * - если позиции ещё нет в очереди, находит её в `availableRows` склада и добавляет в начало очереди.
 */
export function applyScanToBatchPrintQueue(params: {
  rawInput: string;
  currentQueue: readonly BatchQueueEntry[];
  availableRows?: readonly StockRow[];
}): BatchPrintScanOutcome {
  const rawTrimmed = String(params.rawInput ?? '').trim();
  if (!rawTrimmed) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Отсканируйте IMEI, S/N или штрихкод товара',
    };
  }
  const normalized = normalizeScannerCode(rawTrimmed);
  if (isEsimEidBarcode(rawTrimmed) || isEsimEidBarcode(normalized)) {
    return {
      ok: false,
      reason: 'eid',
      message: 'Отсканирован 32-значный EID чипа eSIM — наведите сканер на штрихкод IMEI, S/N или EAN/UPC',
    };
  }

  const existingIdx = params.currentQueue.findIndex((entry) =>
    matchesBatchPrintRow(entry.row, normalized),
  );
  if (existingIdx >= 0) {
    const existing = params.currentQueue[existingIdx];
    if (existing.row.isSerialized) {
      return {
        ok: false,
        reason: 'already_queued_serial',
        message: `«${existing.row.model}» (${existing.row.imei || existing.row.serialNo}) уже есть в очереди печати`,
      };
    }
    const updated: BatchQueueEntry = {
      ...existing,
      copies: Math.min(50, existing.copies + 1),
    };
    const nextQueue = [...params.currentQueue];
    nextQueue[existingIdx] = updated;
    return {
      ok: true,
      action: 'incremented',
      entry: updated,
      nextQueue,
    };
  }

  const pool = params.availableRows ?? [];
  const matchedRow = pool.find((r) => matchesBatchPrintRow(r, normalized));
  if (!matchedRow) {
    return {
      ok: false,
      reason: 'not_found',
      message: `Позиция с кодом «${normalized}» не найдена среди доступных остатков`,
    };
  }

  const addedEntry: BatchQueueEntry = {
    row: matchedRow,
    copies: 1,
  };
  return {
    ok: true,
    action: 'added',
    entry: addedEntry,
    nextQueue: [addedEntry, ...params.currentQueue],
  };
}

const AUTO_TEMPLATE_VALUE = 'auto';

export function BatchPriceTagModal({
  opened,
  initialRows,
  allAvailableRows = [],
  currentStore = null,
  initialPrintKind = 'price_tag',
  zIndex,
  onClose,
  onClearSelection,
}: BatchPriceTagModalProps) {
  const { isMobile } = useResponsive();
  const templatesQuery = usePrintTemplates();
  const fallbackDefaults = useMemo(() => buildDefaultPrintTemplates(), []);
  const allTemplates = templatesQuery.data && templatesQuery.data.length > 0 ? templatesQuery.data : fallbackDefaults;

  const qzSettings = useMemo(() => loadQzSettings(), [opened]);

  const [printKind, setPrintKind] = useState<PrintTargetKind>(initialPrintKind);
  const [outputMode, setOutputMode] = useState<BatchPrintOutputMode>('a4_grid');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(AUTO_TEMPLATE_VALUE);
  const [selectedLabelTemplateId, setSelectedLabelTemplateId] = useState<string>('');
  const [marginMm, setMarginMm] = useState<number>(8);
  const [gapMm, setGapMm] = useState<number>(3);
  const [drawCutLines, setDrawCutLines] = useState<boolean>(true);
  const [clearSelectionOnPrint, setClearSelectionOnPrint] = useState<boolean>(false);
  const [queue, setQueue] = useState<BatchQueueEntry[]>([]);
  const [scanInput, setScanInput] = useState<string>('');
  const [busyAction, setBusyAction] = useState<'print' | 'preview' | null>(null);
  const [inlinePreviewUrl, setInlinePreviewUrl] = useState<string | null>(null);

  const selectableTemplates = useMemo(
    () =>
      allTemplates.filter(
        (t) =>
          t.type === 'price_tag' ||
          t.type === 'label' ||
          t.purpose === 'price_new' ||
          t.purpose === 'price_used' ||
          t.purpose === 'imei_label',
      ),
    [allTemplates],
  );

  const labelTemplates = useMemo(() => {
    const found = selectableTemplates.filter(
      (t) =>
        (t.type === 'label' || t.purpose === 'imei_label') &&
        t.purpose !== 'price_new' &&
        t.purpose !== 'price_used',
    );
    if (found.length > 0) return found;
    return fallbackDefaults.filter(
      (t) =>
        (t.type === 'label' || t.purpose === 'imei_label') &&
        t.purpose !== 'price_new' &&
        t.purpose !== 'price_used',
    );
  }, [selectableTemplates, fallbackDefaults]);

  // Инициализация очереди и режима вывода при открытии модалки
  useEffect(() => {
    if (!opened) {
      setInlinePreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }

    setPrintKind(initialPrintKind);
    const preferred = resolvePreferredPriceTagFormat(loadQzSettings());
    setOutputMode(
      initialPrintKind === 'label' || preferred === 'thermal' ? 'thermal' : 'a4_grid',
    );
    setSelectedTemplateId(AUTO_TEMPLATE_VALUE);
    setScanInput('');
    setQueue(
      initialRows.map((r) => ({
        row: r,
        copies: 1,
      })),
    );
  }, [opened, initialRows, initialPrintKind]);

  useEffect(() => {
    if (!opened || labelTemplates.length === 0) return;
    setSelectedLabelTemplateId((prev) => {
      if (prev && labelTemplates.some((t) => String(t.id) === prev)) return prev;
      const def = labelTemplates.find((t) => t.isDefault) ?? labelTemplates[0];
      return def ? String(def.id) : '';
    });
  }, [opened, labelTemplates]);

  const handlePrintKindChange = (nextKind: PrintTargetKind) => {
    setPrintKind(nextKind);
    if (nextKind === 'label') {
      setOutputMode('thermal');
    } else {
      const preferred = resolvePreferredPriceTagFormat(qzSettings);
      setOutputMode(preferred === 'thermal' ? 'thermal' : 'a4_grid');
    }
  };

  const templateSelectData = useMemo(() => {
    const priceTags = selectableTemplates
      .filter((t) => t.type === 'price_tag' || t.purpose === 'price_new' || t.purpose === 'price_used')
      .map((t) => ({
        value: String(t.id),
        label: `${t.name} (${t.widthMm}×${t.heightMm} мм)`,
      }));

    const labels = labelTemplates.map((t) => ({
      value: String(t.id),
      label: `${t.name} (${t.widthMm}×${t.heightMm} мм)`,
    }));

    return [
      {
        group: 'Умный подбор по состоянию товара',
        items: [
          {
            value: AUTO_TEMPLATE_VALUE,
            label: 'Авто (Новый → Новый, Б/У → Б/У)',
          },
        ],
      },
      ...(priceTags.length > 0
        ? [
            {
              group: 'Шаблоны ценников',
              items: priceTags,
            },
          ]
        : []),
      ...(labels.length > 0
        ? [
            {
              group: 'Термоэтикетки IMEI',
              items: labels,
            },
          ]
        : []),
    ];
  }, [selectableTemplates, labelTemplates]);

  const labelSelectData = useMemo(
    () =>
      labelTemplates.map((t) => ({
        value: String(t.id),
        label: `${t.name} (${t.widthMm}×${t.heightMm} мм)`,
      })),
    [labelTemplates],
  );

  const activeLabelTemplate: PrintTemplateRecord | null = useMemo(
    () =>
      labelTemplates.find((t) => String(t.id) === selectedLabelTemplateId) ??
      labelTemplates.find((t) => t.isDefault) ??
      labelTemplates[0] ??
      null,
    [labelTemplates, selectedLabelTemplateId],
  );

  /**
   * Определяет шаблон ценника для конкретной строки очереди:
   * - в режиме «Авто» подбирает витринный (для А4) или термо-шаблон (для термопринтера)
   *   строго по состоянию товара (new -> price_new, used -> price_used);
   * - при ручном выборе шаблона применяет выбранный шаблон ко всей очереди.
   */
  const resolveTemplateForRow = (row: StockRow): PrintTemplateRecord | null => {
    if (allTemplates.length === 0) return null;
    if (printKind === 'label') {
      return activeLabelTemplate;
    }
    if (selectedTemplateId !== AUTO_TEMPLATE_VALUE) {
      return (
        selectableTemplates.find((t) => String(t.id) === selectedTemplateId) ??
        selectableTemplates[0] ??
        null
      );
    }
    const targetFormat = outputMode === 'a4_grid' ? 'showcase' : 'thermal';
    return resolveAutoPriceTagTemplate(row.conditionKind, allTemplates, {
      ...qzSettings,
      priceTagFormat: targetFormat,
    });
  };

  const totalCopies = useMemo(
    () => queue.reduce((acc, item) => acc + Math.max(1, Math.min(50, item.copies)), 0),
    [queue],
  );

  const queueConditionCounts = useMemo(() => {
    let newCount = 0;
    let usedCount = 0;
    for (const item of queue) {
      if (item.row.conditionKind === 'used') usedCount += item.copies;
      else newCount += item.copies;
    }
    return { newCount, usedCount };
  }, [queue]);

  const referenceDimensions = useMemo(() => {
    if (printKind === 'label' && activeLabelTemplate) {
      return {
        widthMm: activeLabelTemplate.widthMm,
        heightMm: activeLabelTemplate.heightMm,
        templateName: activeLabelTemplate.name,
      };
    }
    const firstRow = queue[0]?.row;
    if (firstRow) {
      const tpl = resolveTemplateForRow(firstRow);
      if (tpl) {
        return { widthMm: tpl.widthMm, heightMm: tpl.heightMm, templateName: tpl.name };
      }
    }
    return outputMode === 'a4_grid'
      ? { widthMm: 75, heightMm: 120, templateName: '75×120 мм' }
      : { widthMm: 58, heightMm: 40, templateName: '58×40 мм' };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, printKind, activeLabelTemplate, selectedTemplateId, outputMode, allTemplates, qzSettings]);

  const gridStats = useMemo(
    () =>
      calculateA4GridStats(
        referenceDimensions.widthMm,
        referenceDimensions.heightMm,
        totalCopies,
        {
          marginMm,
          gapMm,
          drawCutLines,
          orientation: 'portrait',
        },
      ),
    [referenceDimensions.widthMm, referenceDimensions.heightMm, totalCopies, marginMm, gapMm, drawCutLines],
  );

  const storeConfig: PriceTagStoreConfig = useMemo(
    () => ({
      storeName: currentStore?.name
        ? currentStore.name.toLowerCase().includes('icase')
          ? currentStore.name
          : `iCase · ${currentStore.name}`
        : 'iCase',
      storeAddress: currentStore?.address || '',
      storePhone: currentStore?.phone || '',
      siteUrl: qzSettings.siteUrl || '',
    }),
    [currentStore, qzSettings.siteUrl],
  );

  const handleCopiesChange = (rowId: string, rawVal: number | string) => {
    const parsed = typeof rawVal === 'number' ? rawVal : Number(rawVal);
    const clamped = Number.isFinite(parsed)
      ? Math.max(1, Math.min(50, Math.round(parsed)))
      : 1;
    setQueue((prev) =>
      prev.map((entry) =>
        entry.row.rowId === rowId ? { ...entry, copies: clamped } : entry,
      ),
    );
  };

  const handleResetAllCopiesToOne = () => {
    setQueue((prev) => prev.map((entry) => ({ ...entry, copies: 1 })));
  };

  const handleRemoveFromQueue = (rowId: string) => {
    setQueue((prev) => prev.filter((entry) => entry.row.rowId !== rowId));
  };

  const handleScanAddOrBump = (rawCode: string) => {
    const outcome = applyScanToBatchPrintQueue({
      rawInput: rawCode,
      currentQueue: queue,
      availableRows: allAvailableRows,
    });
    if (!outcome.ok) {
      if (outcome.reason !== 'empty') {
        playScanError();
        notifications.show({
          color: 'orange',
          title:
            outcome.reason === 'eid'
              ? 'Отсканирован EID чипа eSIM'
              : outcome.reason === 'already_queued_serial'
                ? 'Уже в очереди печати'
                : 'Код не найден',
          message: outcome.message,
        });
      }
      setScanInput('');
      return;
    }

    playScanSuccess();
    setQueue(outcome.nextQueue);
    setScanInput('');
    notifications.show({
      color: 'teal',
      title:
        outcome.action === 'added'
          ? 'Добавлено в очередь печати'
          : `Копий: ${outcome.entry.copies} шт.`,
      message: outcome.entry.row.model,
    });
  };

  /**
   * Формирует итоговый векторный PDF (сеткой на А4 через imposeLabelsOnA4 или многостраничной лентой для термопринтера).
   */
  const buildBatchPdfOutput = async (): Promise<{
    pdfBytes: Uint8Array;
    widthMm: number;
    heightMm: number;
    pagesCount: number;
    routeType: 'document' | 'price_tag' | 'label';
    jobTitle: string;
  }> => {
    if (queue.length === 0 || totalCopies === 0) {
      throw new Error('Список выбранных товаров пуст');
    }

    // Даём браузеру отрисовать состояние loading перед векторной генерацией большого пакета
    await new Promise<void>((resolve) => window.setTimeout(resolve, 20));

    if (printKind === 'label') {
      if (!activeLabelTemplate) {
        throw new Error('Не найден шаблон этикетки для печати');
      }
      const labelBuffers: Uint8Array[] = [];
      for (const entry of queue) {
        const formattedInput = formatPriceTagInputs(entry.row, storeConfig);
        const singlePdf = await generateRawPdfBytes(activeLabelTemplate, [formattedInput]);
        const copies = Math.max(1, Math.min(50, entry.copies));
        for (let i = 0; i < copies; i += 1) {
          labelBuffers.push(singlePdf);
        }
      }
      if (outputMode === 'a4_grid') {
        const a4Bytes = await imposeLabelsOnA4(labelBuffers, {
          marginMm,
          gapMm,
          drawCutLines,
          orientation: 'portrait',
        });
        return {
          pdfBytes: a4Bytes,
          widthMm: A4_WIDTH_MM,
          heightMm: A4_HEIGHT_MM,
          pagesCount: gridStats.totalPages,
          routeType: 'document',
          jobTitle: `Этикетки сеткой на А4 (${totalCopies} шт. · листов: ${gridStats.totalPages})`,
        };
      }
      const mergedThermal = await mergeThermalLabelBuffers(labelBuffers);
      return {
        pdfBytes: mergedThermal.pdfBytes,
        widthMm: mergedThermal.widthMm,
        heightMm: mergedThermal.heightMm,
        pagesCount: mergedThermal.pageCount,
        routeType: 'label',
        jobTitle: `Термоэтикетки IMEI (${totalCopies} шт. · ${mergedThermal.widthMm}×${mergedThermal.heightMm} мм)`,
      };
    }

    const priceTagBuffersInOrder: Uint8Array[] = [];
    const thermalInterleavedBuffers: Uint8Array[] = [];
    const separateLabelBuffers: Uint8Array[] = [];

    for (const entry of queue) {
      const tpl = resolveTemplateForRow(entry.row);
      if (!tpl) {
        throw new Error('Не найден шаблон для генерации ценника');
      }
      const formattedInput = formatPriceTagInputs(entry.row, storeConfig);
      const singlePriceTagPdf = await generateRawPdfBytes(tpl, [formattedInput]);
      const singleLabelPdf =
        printKind === 'both' && activeLabelTemplate
          ? await generateRawPdfBytes(activeLabelTemplate, [formattedInput])
          : null;
      const copies = Math.max(1, Math.min(50, entry.copies));
      for (let i = 0; i < copies; i += 1) {
        priceTagBuffersInOrder.push(singlePriceTagPdf);
        thermalInterleavedBuffers.push(singlePriceTagPdf);
        if (singleLabelPdf) {
          thermalInterleavedBuffers.push(singleLabelPdf);
          separateLabelBuffers.push(singleLabelPdf);
        }
      }
    }

    if (outputMode === 'a4_grid') {
      const a4Bytes = await imposeLabelsOnA4(priceTagBuffersInOrder, {
        marginMm,
        gapMm,
        drawCutLines,
        orientation: 'portrait',
      });
      if (printKind === 'both' && separateLabelBuffers.length > 0) {
        const mergedCombined = await mergeThermalLabelBuffers([
          a4Bytes,
          ...separateLabelBuffers,
        ]);
        return {
          pdfBytes: mergedCombined.pdfBytes,
          widthMm: A4_WIDTH_MM,
          heightMm: A4_HEIGHT_MM,
          pagesCount: mergedCombined.pageCount,
          routeType: 'document',
          jobTitle: `Ценники А4 + термоэтикетки (${totalCopies} компл. · стр.: ${mergedCombined.pageCount})`,
        };
      }
      return {
        pdfBytes: a4Bytes,
        widthMm: A4_WIDTH_MM,
        heightMm: A4_HEIGHT_MM,
        pagesCount: gridStats.totalPages,
        routeType: 'document',
        jobTitle: `Ценники сеткой на А4 (${totalCopies} шт. · листов: ${gridStats.totalPages})`,
      };
    }

    const buffersForThermal =
      printKind === 'both' ? thermalInterleavedBuffers : priceTagBuffersInOrder;
    const mergedThermal = await mergeThermalLabelBuffers(buffersForThermal);
    return {
      pdfBytes: mergedThermal.pdfBytes,
      widthMm: mergedThermal.widthMm,
      heightMm: mergedThermal.heightMm,
      pagesCount: mergedThermal.pageCount,
      routeType: 'price_tag',
      jobTitle:
        printKind === 'both'
          ? `Ценники + этикетки (${totalCopies} компл. · стр.: ${mergedThermal.pageCount})`
          : `Термоценники (${totalCopies} шт. · ${mergedThermal.widthMm}×${mergedThermal.heightMm} мм)`,
    };
  };

  const handlePreview = async () => {
    if (queue.length === 0) return;
    setBusyAction('preview');
    try {
      const built = await buildBatchPdfOutput();
      openQuickPdfPreviewInPlace(built.pdfBytes, built.jobTitle);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка формирования предпросмотра PDF',
        message: err instanceof Error ? err.message : 'Не удалось собрать PDF для печати',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrint = async () => {
    if (queue.length === 0) return;
    setBusyAction('print');
    try {
      const built = await buildBatchPdfOutput();
      await dispatchPdfBytesToPrinter(built.pdfBytes, {
        routeType: built.routeType,
        widthMm: built.widthMm,
        heightMm: built.heightMm,
        jobTitle: built.jobTitle,
        pagesCount: built.pagesCount,
        silentNotifications: true,
      });

      if (clearSelectionOnPrint && onClearSelection) {
        onClearSelection();
      }

      const notifId = `batch-print-done-${Date.now()}`;
      notifications.show({
        id: notifId,
        color: 'teal',
        autoClose: 8000,
        title:
          printKind === 'label'
            ? 'Этикетки отправлены на печать'
            : printKind === 'both'
              ? 'Ценники и этикетки отправлены на печать'
              : 'Ценники отправлены на печать',
        message: (
          <Stack gap={6} mt={2}>
            <Text size="xs">
              {built.jobTitle}
              {clearSelectionOnPrint ? ' · выделение в таблице снято.' : ''}
            </Text>
            {!clearSelectionOnPrint && onClearSelection && (
              <Group gap="xs">
                <Button
                  size="compact-xs"
                  variant="light"
                  color="teal"
                  onClick={() => {
                    onClearSelection();
                    notifications.hide(notifId);
                  }}
                >
                  Сбросить выделение в таблице
                </Button>
              </Group>
            )}
          </Stack>
        ),
      });

      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка массовой печати',
        message: err instanceof Error ? err.message : 'Не удалось отправить PDF на печать',
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <>
      <Modal
        closeOnClickOutside={false}
        opened={opened}
        onClose={onClose}
        fullScreen={isMobile}
        size="xl"
        centered
        zIndex={zIndex}
        title={
          <Group gap="xs" align="center" wrap="wrap">
            <Printer size={19} color="#0D9488" />
            <Text fw={700} size="md">
              Массовая печать ценников
            </Text>
            <Badge color="teal" variant="light" className="tabular-nums">
              Позиций: {queue.length} · Копий: {totalCopies}
            </Badge>
          </Group>
        }
      >
        <Stack gap="md">
          {/* 0. Выбор типа печатной формы: Ценники / Этикетки / Ценник + этикетка */}
          <Box>
            <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={6}>
              Что печатаем
            </Text>
            <SegmentedControl
              fullWidth
              size="sm"
              color="teal"
              data-testid="batch-print-target-kind"
              value={printKind}
              onChange={(val) => handlePrintKindChange(val as PrintTargetKind)}
              data={[
                { value: 'price_tag', label: 'Ценники' },
                { value: 'label', label: 'Этикетки' },
                { value: 'both', label: 'Ценник + этикетка' },
              ]}
            />
          </Box>

          {/* 1. Выбор режима вывода */}
          <Box>
            <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={6}>
              Режим вывода печати
            </Text>
            <SegmentedControl
              fullWidth
              size="sm"
              color="teal"
              value={outputMode}
              onChange={(val) => setOutputMode(val as BatchPrintOutputMode)}
              data={[
                {
                  value: 'a4_grid',
                  label: 'Сетка на лист А4',
                },
                {
                  value: 'thermal',
                  label: 'Термопринтер (по 1 шт.)',
                },
              ]}
            />
          </Box>

          {/* 2. Выбор шаблона ценника и/или этикетки */}
          {printKind !== 'label' && (
            <Select
              label="Шаблон ценника"
              leftSection={<Sparkles size={15} color="#0D9488" />}
              data={templateSelectData}
              value={selectedTemplateId || AUTO_TEMPLATE_VALUE}
              onChange={(val) => setSelectedTemplateId(val || AUTO_TEMPLATE_VALUE)}
              searchable
              allowDeselect={false}
              comboboxProps={{ withinPortal: true, zIndex: (zIndex ?? 200) + 60 }}
              description={
                selectedTemplateId === AUTO_TEMPLATE_VALUE
                  ? outputMode === 'a4_grid'
                    ? 'Новые товары получат витринный шаблон «Новая техника (75×120)», Б/У — «Б/У техника (75×120)» на одном листе А4.'
                    : 'Новые товары получат Ч/Б шаблон «Термоценник — Новая техника (58×40)», Б/У — «Термоценник — Б/У (58×40)».'
                  : 'Все выбранные позиции будут напечатаны по указанному шаблону.'
              }
            />
          )}

          {printKind !== 'price_tag' && labelSelectData.length > 0 && (
            <Select
              label="Шаблон этикетки (штрихкод / IMEI)"
              leftSection={<Barcode size={15} color="#2563EB" />}
              data={labelSelectData}
              value={selectedLabelTemplateId || labelSelectData[0]?.value || ''}
              onChange={(val) => setSelectedLabelTemplateId(val || labelSelectData[0]?.value || '')}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true, zIndex: (zIndex ?? 200) + 60 }}
              description="Этикетка со штрихкодом и IMEI / серийным номером для маркировки коробки или витрины."
            />
          )}

          {/* 3. Настройки сетки А4 (видны только в режиме Сетка на лист А4) */}
          {outputMode === 'a4_grid' && (
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <Stack gap="xs">
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Group gap={6} wrap="nowrap">
                    <LayoutGrid size={15} color="#2563EB" />
                    <Text size="xs" fw={700}>
                      Параметры раскладки на листе А4 (210×297 мм)
                    </Text>
                  </Group>

                  <Badge
                    size="md"
                    color="blue"
                    variant="light"
                    className="tabular-nums"
                  >
                    {gridStats.perPage} шт. на листе ({gridStats.cols}×{gridStats.rows}) • Всего
                    листов А4: {gridStats.totalPages}
                  </Badge>
                </Group>

                <SimpleGrid cols={{ base: 2, sm: 2 }} spacing="xs">
                  <NumberInput
                    size="xs"
                    label="Поля листа (мм)"
                    min={0}
                    max={30}
                    step={1}
                    value={marginMm}
                    onChange={(v) => setMarginMm(Number.isFinite(Number(v)) ? Number(v) : 8)}
                    className="tabular-nums"
                  />
                  <NumberInput
                    size="xs"
                    label="Отступ между ценниками (мм)"
                    min={0}
                    max={20}
                    step={1}
                    value={gapMm}
                    onChange={(v) => setGapMm(Number.isFinite(Number(v)) ? Number(v) : 3)}
                    className="tabular-nums"
                  />
                </SimpleGrid>

                <Checkbox
                  size="xs"
                  color="teal"
                  checked={drawCutLines}
                  onChange={(e) => setDrawCutLines(e.currentTarget.checked)}
                  label={
                    <Group gap={5} wrap="nowrap">
                      <Scissors size={13} color="#64748B" />
                      <Text size="xs" fw={600}>
                        Печатать линии реза (пунктир)
                      </Text>
                    </Group>
                  }
                />
              </Stack>
            </Paper>
          )}

          {/* 4. Список выбранных товаров с прокруткой и количеством копий */}
          <Box>
            <Group justify="space-between" align="center" mb={6} wrap="wrap" gap="xs">
              <Group gap="xs" wrap="wrap">
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  Очередь печати ({queue.length})
                </Text>
                {queueConditionCounts.newCount > 0 && (
                  <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                    Новых: {queueConditionCounts.newCount} шт.
                  </Badge>
                )}
                {queueConditionCounts.usedCount > 0 && (
                  <Badge size="xs" color="orange" variant="light" className="tabular-nums">
                    Б/У: {queueConditionCounts.usedCount} шт.
                  </Badge>
                )}
              </Group>

              {queue.length > 0 && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  leftSection={<RotateCcw size={12} />}
                  onClick={handleResetAllCopiesToOne}
                >
                  По 1 шт. всем
                </Button>
              )}
            </Group>

            <Group gap="xs" mb={8} wrap="nowrap">
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                leftSection={<ScanBarcode size={14} color="#0D9488" />}
                placeholder="Сканируйте IMEI / S/N / EAN для добавления позиции или +1 копии…"
                value={scanInput}
                onChange={(e) => setScanInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleScanAddOrBump(scanInput);
                  }
                }}
              />
              <Button
                size="xs"
                variant="light"
                color="teal"
                disabled={!scanInput.trim()}
                onClick={() => handleScanAddOrBump(scanInput)}
              >
                Добавить
              </Button>
            </Group>

            {queue.length === 0 ? (
              <Alert
                color="yellow"
                variant="light"
                icon={<AlertCircle size={16} />}
                title="Очередь печати пуста"
              >
                Все позиции были удалены из списка. Закройте окно и отметьте нужные товары
                галочками на Складе.
              </Alert>
            ) : (
              <Paper
                radius="md"
                style={{
                  border: '1px solid #E2E8F0',
                  backgroundColor: '#FFFFFF',
                  maxHeight: isMobile ? '36vh' : 290,
                  overflowY: 'auto',
                }}
              >
                <Stack gap={0}>
                  {queue.map((entry, idx) => {
                    const { row, copies } = entry;
                    const codeText = row.imei || row.imei2 || row.serialNo || row.barcode || row.sku || '';
                    return (
                      <Box
                        key={row.rowId}
                        px="sm"
                        py={8}
                        style={{
                          borderBottom:
                            idx < queue.length - 1 ? '1px solid #F1F5F9' : 'none',
                        }}
                      >
                        <Group
                          justify="space-between"
                          align="center"
                          wrap="nowrap"
                          gap="xs"
                        >
                          <Box style={{ minWidth: 0, flex: 1 }}>
                            <Group gap={6} wrap="wrap" align="center">
                              <Text size="sm" fw={600} lineClamp={1}>
                                {row.model}
                              </Text>
                            </Group>
                            <Group gap={6} mt={2} wrap="wrap" align="center">
                              <Badge
                                size="xs"
                                variant="light"
                                color={row.conditionKind === 'used' ? 'orange' : 'teal'}
                              >
                                {row.conditionKind === 'used' ? 'Б/У' : 'Новый'}
                              </Badge>
                              {row.batteryHealth != null && row.batteryHealth > 0 && (
                                <Badge
                                  size="xs"
                                  variant="outline"
                                  color="teal"
                                  leftSection={<BatteryCharging size={10} />}
                                  className="tabular-nums"
                                >
                                  {Math.round(row.batteryHealth)}%
                                </Badge>
                              )}
                              {codeText && (
                                <Text size="11px" c="dimmed" className="mono-imei">
                                  {codeText}
                                </Text>
                              )}
                            </Group>
                          </Box>

                          <Group gap="xs" wrap="nowrap" align="center">
                            <Text
                              size="sm"
                              fw={700}
                              className="tabular-nums"
                              style={{ whiteSpace: 'nowrap' }}
                            >
                              {formatMoney(row.price)}
                            </Text>

                            <NumberInput
                              size="xs"
                              min={1}
                              max={50}
                              step={1}
                              allowDecimal={false}
                              value={copies}
                              onChange={(val) => handleCopiesChange(row.rowId, val)}
                              aria-label={`Количество копий для ${row.model}`}
                              styles={{
                                input: {
                                  width: 66,
                                  textAlign: 'center',
                                  fontWeight: 700,
                                  fontVariantNumeric: 'tabular-nums',
                                },
                              }}
                            />

                            <Tooltip label="Убрать из очереди печати" withArrow>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="gray"
                                onClick={() => handleRemoveFromQueue(row.rowId)}
                                aria-label={`Удалить ${row.model} из очереди печати`}
                              >
                                <X size={15} />
                              </ActionIcon>
                            </Tooltip>
                          </Group>
                        </Group>
                      </Box>
                    );
                  })}
                </Stack>
              </Paper>
            )}
          </Box>

          {onClearSelection && queue.length > 0 && (
            <Checkbox
              size="xs"
              color="teal"
              checked={clearSelectionOnPrint}
              onChange={(e) => setClearSelectionOnPrint(e.currentTarget.checked)}
              label="Автоматически снять выделение галочек в таблице после отправки на печать"
            />
          )}

          {/* 5. Футер действий */}
          <Group
            justify="space-between"
            align="center"
            wrap="wrap"
            gap="xs"
            className="crm-sticky-modal-footer"
          >
            <Button
              variant="default"
              size="sm"
              className="crm-touch-btn"
              leftSection={<Eye size={15} />}
              loading={busyAction === 'preview'}
              disabled={queue.length === 0 || busyAction === 'print'}
              onClick={() => void handlePreview()}
            >
              Предпросмотр PDF
            </Button>

            <Group gap="xs" wrap="wrap">
              <Button
                variant="subtle"
                color="gray"
                size="sm"
                className="crm-touch-btn"
                disabled={busyAction !== null}
                onClick={onClose}
              >
                Отмена
              </Button>
              <Button
                color="teal"
                size="sm"
                className="crm-touch-btn"
                leftSection={<Printer size={16} />}
                loading={busyAction === 'print'}
                disabled={queue.length === 0 || busyAction === 'preview'}
                onClick={() => void handlePrint()}
              >
                {printKind === 'label'
                  ? `Печатать этикетки (${totalCopies} шт.)`
                  : printKind === 'both'
                    ? `Печатать комплекты (${totalCopies} шт.)`
                    : `Печатать (всего ${totalCopies} шт.)`}
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>

      {/* Резервное встроенное окно PDF-предпросмотра, если браузер заблокировал всплывающую вкладку */}
      <Modal
        closeOnClickOutside={false}
        opened={Boolean(inlinePreviewUrl)}
        onClose={() =>
          setInlinePreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
          })
        }
        fullScreen={isMobile}
        size="xl"
        centered
        zIndex={zIndex ? zIndex + 20 : undefined}
        title={
          <Group gap="xs">
            <Tag size={17} color="#2563EB" />
            <Text fw={700} size="md">
              Предпросмотр PDF ({totalCopies} шт.)
            </Text>
          </Group>
        }
      >
        {inlinePreviewUrl && (
          <Stack gap="sm">
            <Box
              style={{
                border: '1px solid #E2E8F0',
                borderRadius: 8,
                overflow: 'hidden',
                height: isMobile ? '74vh' : '68vh',
                backgroundColor: '#F8FAFC',
              }}
            >
              <iframe
                src={inlinePreviewUrl}
                title="Предпросмотр PDF ценников"
                style={{ width: '100%', height: '100%', border: 0 }}
              />
            </Box>
            <Group justify="flex-end">
              <Button
                variant="default"
                size="xs"
                onClick={() => {
                  const link = document.createElement('a');
                  link.href = inlinePreviewUrl;
                  link.download = 'icase-batch-price-tags.pdf';
                  document.body.appendChild(link);
                  link.click();
                  document.body.removeChild(link);
                }}
              >
                Скачать PDF
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}
