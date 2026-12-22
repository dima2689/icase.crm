import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ActionIcon,
  Autocomplete,
  Badge,
  Box,
  Button,
  Group,
  Image,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { Dropzone, IMAGE_MIME_TYPE } from '@mantine/dropzone';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import {
  Barcode,
  CheckCircle2,
  ImagePlus,
  PackagePlus,
  Plus,
  Printer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { receivedLineToPrintData } from '../../features/printing/presets';
import { printByTemplateType } from '../../features/printing/printEngine';
import {
  findCatalogProductForTac,
  formatSuggestedTacProductName,
  lookupTacModel,
  rememberCustomTacModel,
} from '../../features/stock/tacDatabase';
import { useReceiveStock, useUploadDevicePhoto } from '../../api/stock';
import { usePermissions } from '../../auth/permissions';
import { useResponsive } from '../../hooks/useResponsive';
import {
  type CategoryRecord,
  type ReceivingTrackingType,
  type StaffProfile,
  type StockListResponse,
  type UploadedDevicePhoto,
  type WarehouseRecord,
} from '../../api/types';
import { cleanImeiDigits, formatMoney, generateUuid } from '../../utils/format';
import {
  createReceivingSchema,
  normalizeTrackingCode,
  type ReceivingFormValues,
  type ReceivingParsedValues,
} from '../../validators/receiving.schema';
import { MaskedTextInput } from '../MaskedTextInput';
import { ModelCombobox, type ModelTacBadgeHint } from './ModelCombobox';
import { QuickCreateProductModal } from './QuickCreateProductModal';

type CatalogProduct = StockListResponse['products'][number];

function inferTrackingType(
  product: CatalogProduct,
  categoryMap: Map<string, CategoryRecord>,
): ReceivingTrackingType {
  if (!product.trackSerial) return 'quantity';
  const catName = (categoryMap.get(product.categoryId)?.name ?? '').toLowerCase();
  const prodName = product.name.toLowerCase();
  const combined = `${catName} ${prodName}`;

  if (
    combined.includes('dyson') ||
    combined.includes('macbook') ||
    combined.includes('ноутбук') ||
    combined.includes('laptop') ||
    combined.includes('airpods') ||
    combined.includes('наушник') ||
    combined.includes('ipad') ||
    combined.includes('планшет') ||
    combined.includes('приставк') ||
    combined.includes('playstation') ||
    combined.includes('ps5') ||
    combined.includes('xbox') ||
    combined.includes('watch') ||
    combined.includes('часы') ||
    combined.includes('стайлер') ||
    combined.includes('фен')
  ) {
    return 'serial';
  }
  return 'imei';
}

interface BulkReceivingModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  defaultWarehouseId: string | null;
  warehouses: WarehouseRecord[];
  categories: CategoryRecord[];
  suppliers: StockListResponse['suppliers'];
  existingProducts: CatalogProduct[];
  activeImeis: string[];
}

export function BulkReceivingModal({
  opened,
  onClose,
  staff,
  defaultWarehouseId,
  warehouses,
  categories,
  suppliers,
  existingProducts,
  activeImeis,
}: BulkReceivingModalProps) {
  const { isMobile } = useResponsive();
  const scannerInputRef = useRef<HTMLInputElement | null>(null);
  const requestIdRef = useRef<string>(generateUuid());

  const [quickModelName, setQuickModelName] = useState('');
  const [quickCondition, setQuickCondition] = useState<'new' | 'used'>('new');
  const [quickPurchasePrice, setQuickPurchasePrice] = useState<number>(0);
  const [quickRetailPrice, setQuickRetailPrice] = useState<number>(0);
  const [scanBuffer, setScanBuffer] = useState('');
  const [uploadedPhotos, setUploadedPhotos] = useState<UploadedDevicePhoto[]>([]);
  const [localProducts, setLocalProducts] = useState<CatalogProduct[]>([]);
  const [tacHintsByLineKey, setTacHintsByLineKey] = useState<
    Record<string, ModelTacBadgeHint>
  >({});
  const [createModalState, setCreateModalState] = useState<{
    opened: boolean;
    rowIndex: number | null;
    initialName: string;
    initialTrackingType: ReceivingTrackingType;
  }>({
    opened: false,
    rowIndex: null,
    initialName: '',
    initialTrackingType: 'imei',
  });
  const [completedBatch, setCompletedBatch] = useState<{
    docNum: string;
    storeName: string;
    lines: ReceivingParsedValues['lines'];
  } | null>(null);
  const [printingLabels, setPrintingLabels] = useState(false);

  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;
  const activeCodeSet = useMemo(() => new Set(activeImeis), [activeImeis]);
  const schema = useMemo(() => createReceivingSchema(activeCodeSet), [activeCodeSet]);

  const receiveMutation = useReceiveStock(staff);
  const uploadPhotoMutation = useUploadDevicePhoto();

  const initialWh = defaultWarehouseId || warehouses[0]?.id || '';

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    reset,
    formState: { errors },
  } = useForm<ReceivingFormValues, unknown, ReceivingParsedValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      warehouseId: initialWh,
      sourceKind: 'purchase',
      supplierId: '',
      comment: '',
      lines: [],
    },
    mode: 'onChange',
  });

  const { fields, append, remove, update } = useFieldArray({
    control,
    name: 'lines',
  });

  useEffect(() => {
    if (opened) {
      setValue('warehouseId', defaultWarehouseId || warehouses[0]?.id || '');
      window.setTimeout(() => {
        scannerInputRef.current?.focus();
      }, 60);
    }
  }, [opened, defaultWarehouseId, warehouses, setValue]);

  const allProducts = useMemo(() => {
    const map = new Map<string, CatalogProduct>();
    for (const p of existingProducts) map.set(p.id, p);
    for (const p of localProducts) map.set(p.id, p);
    return Array.from(map.values());
  }, [existingProducts, localProducts]);

  const categoryMap = useMemo(
    () => new Map<string, CategoryRecord>(categories.map((c) => [c.id, c])),
    [categories],
  );

  const productByName = useMemo(() => {
    const map = new Map<string, CatalogProduct>();
    for (const p of allProducts) {
      map.set(p.name.trim().toLowerCase(), p);
    }
    return map;
  }, [allProducts]);

  const productByBarcode = useMemo(() => {
    const map = new Map<string, CatalogProduct>();
    for (const p of allProducts) {
      if (p.barcode) {
        map.set(normalizeTrackingCode(p.barcode), p);
      }
    }
    return map;
  }, [allProducts]);

  const modelSuggestions = useMemo(
    () => Array.from(new Set(allProducts.map((p) => p.name))).slice(0, 150),
    [allProducts],
  );

  const watchedSourceKind = watch('sourceKind');
  const watchedLines = watch('lines');

  const hasUsedItems =
    watchedSourceKind === 'buyout' ||
    quickCondition === 'used' ||
    watchedLines.some((l) => l.condition === 'used');

  const handleQuickModelChange = (val: string) => {
    setQuickModelName(val);
    const match = productByName.get(val.trim().toLowerCase());
    if (match) {
      if (match.price > 0) setQuickRetailPrice(match.price);
      if (showCost && match.cost != null && match.cost > 0) setQuickPurchasePrice(match.cost);
    }
  };

  const applyProductToRow = (
    index: number,
    product: CatalogProduct,
    forcedType?: ReceivingTrackingType,
    options?: { keepTacBadge?: boolean },
  ) => {
    const nextTracking = forcedType ?? inferTrackingType(product, categoryMap);
    const currentLine = getValues(`lines.${index}`);
    setValue(`lines.${index}.modelId`, product.id, { shouldValidate: true });
    setValue(`lines.${index}.modelName`, product.name, { shouldValidate: true });
    setValue(`lines.${index}.categoryId`, product.categoryId || null);
    setValue(`lines.${index}.trackingType`, nextTracking, { shouldValidate: true });
    if (nextTracking === 'quantity') {
      setValue(`lines.${index}.serialOrImei`, product.barcode || '');
      if (!Number(currentLine?.quantity) || Number(currentLine?.quantity) < 1) {
        setValue(`lines.${index}.quantity`, 1, { shouldValidate: true });
      }
    } else {
      setValue(`lines.${index}.quantity`, 1, { shouldValidate: true });
    }
    if (!Number(currentLine?.retailPrice) && product.price > 0) {
      setValue(`lines.${index}.retailPrice`, product.price, { shouldValidate: true });
    }
    if (showCost && !Number(currentLine?.purchasePrice) && product.cost != null && product.cost > 0) {
      setValue(`lines.${index}.purchasePrice`, product.cost, { shouldValidate: true });
    }

    // Самообучение TAC-базы: если в строке уже введён IMEI (>= 8 цифр), запоминаем привязку к выбранной модели каталога
    const currentDigits = cleanImeiDigits(currentLine?.serialOrImei ?? '');
    if (nextTracking === 'imei' && currentDigits.length >= 8) {
      rememberCustomTacModel(currentDigits, {
        modelId: product.id,
        modelName: product.name,
      });
    }

    if (currentLine?.lineKey && !options?.keepTacBadge) {
      setTacHintsByLineKey((prev) => {
        const existing = prev[currentLine.lineKey];
        if (!existing) return prev;
        if (!existing.matchedCatalog) {
          return {
            ...prev,
            [currentLine.lineKey]: {
              ...existing,
              suggestedModelName: product.name,
              matchedCatalog: true,
            },
          };
        }
        return prev;
      });
    }
  };

  /**
   * Автоопределение модели по локальной базе TAC-кодов при ручном вводе 15-значного IMEI в строке.
   */
  const handleRowImeiChanged = (index: number, maskedImei: string) => {
    const digits = cleanImeiDigits(maskedImei);
    if (digits.length !== 15 || activeCodeSet.has(digits)) return;

    const currentLine = getValues(`lines.${index}`);
    if (!currentLine) return;

    // Если модель уже выбрана вручную, просто обучаем TAC-кэш
    if (currentLine.modelName.trim()) {
      if (currentLine.modelId) {
        rememberCustomTacModel(digits, {
          modelId: currentLine.modelId,
          modelName: currentLine.modelName.trim(),
        });
      }
      return;
    }

    const tacHit = lookupTacModel(digits);
    if (!tacHit) return;

    const catalogMatch = findCatalogProductForTac(tacHit, allProducts);
    if (catalogMatch) {
      setTacHintsByLineKey((prev) => ({
        ...prev,
        [currentLine.lineKey]: {
          tac: tacHit.tac,
          brand: tacHit.brand,
          suggestedModelName: catalogMatch.name,
          matchedCatalog: true,
        },
      }));
      applyProductToRow(index, catalogMatch, 'imei', { keepTacBadge: true });
    } else {
      const suggestedName = formatSuggestedTacProductName(tacHit);
      setTacHintsByLineKey((prev) => ({
        ...prev,
        [currentLine.lineKey]: {
          tac: tacHit.tac,
          brand: tacHit.brand,
          suggestedModelName: suggestedName,
          matchedCatalog: false,
        },
      }));
    }
  };

  const handleSmartScan = (rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed) return;

    const normalized = normalizeTrackingCode(trimmed);
    const digitsOnly = cleanImeiDigits(trimmed);

    // 1. Ровно 15 цифр -> IMEI (+ локальное автоопределение по TAC-базе, если шаблон не задан и IMEI новый)
    if (/^\d{15}$/.test(normalized)) {
      const lineKey = generateUuid();
      const explicitTemplateName = quickModelName.trim();
      let resolvedProd = explicitTemplateName
        ? productByName.get(explicitTemplateName.toLowerCase()) ?? null
        : null;
      let resolvedModelName = explicitTemplateName || resolvedProd?.name || '';

      if (!explicitTemplateName && !activeCodeSet.has(digitsOnly)) {
        const tacHit = lookupTacModel(digitsOnly);
        if (tacHit) {
          const tacCatalogProd = findCatalogProductForTac(tacHit, allProducts);
          if (tacCatalogProd) {
            resolvedProd = tacCatalogProd;
            resolvedModelName = tacCatalogProd.name;
            setTacHintsByLineKey((prev) => ({
              ...prev,
              [lineKey]: {
                tac: tacHit.tac,
                brand: tacHit.brand,
                suggestedModelName: tacCatalogProd.name,
                matchedCatalog: true,
              },
            }));
          } else {
            const suggestedName = formatSuggestedTacProductName(tacHit);
            setTacHintsByLineKey((prev) => ({
              ...prev,
              [lineKey]: {
                tac: tacHit.tac,
                brand: tacHit.brand,
                suggestedModelName: suggestedName,
                matchedCatalog: false,
              },
            }));
          }
        }
      }

      append({
        lineKey,
        modelId: resolvedProd?.id ?? null,
        modelName: resolvedModelName,
        categoryId: resolvedProd?.categoryId || null,
        trackingType: 'imei',
        serialOrImei: digitsOnly,
        quantity: 1,
        condition: watchedSourceKind === 'buyout' ? 'used' : quickCondition,
        battery: watchedSourceKind === 'buyout' || quickCondition === 'used' ? 90 : null,
        notes: '',
        purchasePrice: showCost
          ? quickPurchasePrice > 0
            ? quickPurchasePrice
            : (resolvedProd?.cost ?? 0)
          : 0,
        retailPrice: quickRetailPrice > 0 ? quickRetailPrice : resolvedProd?.price ?? 0,
        photos: [],
      });
      setScanBuffer('');
      window.setTimeout(() => scannerInputRef.current?.focus(), 10);
      return;
    }

    // 2. Совпадение со штрихкодом количественного товара -> режим quantity (+1 если уже в накладной)
    const barcodeProd = productByBarcode.get(normalized);
    if (barcodeProd && !barcodeProd.trackSerial) {
      const currentLines = getValues('lines');
      const existingIdx = currentLines.findIndex(
        (l) => l.trackingType === 'quantity' && l.modelId === barcodeProd.id,
      );
      if (existingIdx >= 0) {
        const existing = currentLines[existingIdx];
        update(existingIdx, {
          ...existing,
          quantity: (Number(existing.quantity) || 1) + 1,
        });
        notifications.show({
          color: 'blue',
          title: 'Количество увеличено',
          message: `${barcodeProd.name}: ${(Number(existing.quantity) || 1) + 1} шт.`,
        });
      } else {
        append({
          lineKey: generateUuid(),
          modelId: barcodeProd.id,
          modelName: barcodeProd.name,
          categoryId: barcodeProd.categoryId || null,
          trackingType: 'quantity',
          serialOrImei: barcodeProd.barcode || trimmed,
          quantity: 1,
          condition: 'new',
          battery: null,
          notes: '',
          purchasePrice: showCost ? (barcodeProd.cost ?? quickPurchasePrice) : 0,
          retailPrice: barcodeProd.price > 0 ? barcodeProd.price : quickRetailPrice,
          photos: [],
        });
      }
      setScanBuffer('');
      window.setTimeout(() => scannerInputRef.current?.focus(), 10);
      return;
    }

    // 3. Буквенно-цифровой код 5-30 символов -> серийный номер (S/N)
    if (normalized.length >= 5 && normalized.length <= 30 && /^[A-Z0-9][A-Z0-9\-_./]*$/.test(normalized)) {
      const matchedProd = productByName.get(quickModelName.trim().toLowerCase());
      append({
        lineKey: generateUuid(),
        modelId: matchedProd?.id ?? null,
        modelName: quickModelName.trim() || matchedProd?.name || '',
        categoryId: matchedProd?.categoryId || null,
        trackingType: 'serial',
        serialOrImei: normalized,
        quantity: 1,
        condition: watchedSourceKind === 'buyout' ? 'used' : quickCondition,
        battery: watchedSourceKind === 'buyout' || quickCondition === 'used' ? 90 : null,
        notes: '',
        purchasePrice: showCost ? quickPurchasePrice : 0,
        retailPrice: quickRetailPrice > 0 ? quickRetailPrice : matchedProd?.price ?? 0,
        photos: [],
      });
      setScanBuffer('');
      window.setTimeout(() => scannerInputRef.current?.focus(), 10);
      return;
    }

    notifications.show({
      color: 'orange',
      title: 'Не распознан код',
      message: 'Ожидается 15-значный IMEI, серийный номер (5–30 лат. символов/цифр) или штрихкод товара',
    });
  };

  const handleScannerKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSmartScan(scanBuffer);
    }
  };

  const handleAddQuantityRow = () => {
    const matchedProd = productByName.get(quickModelName.trim().toLowerCase());
    const autoType = matchedProd ? inferTrackingType(matchedProd, categoryMap) : 'quantity';
    append({
      lineKey: generateUuid(),
      modelId: matchedProd?.id ?? null,
      modelName: quickModelName.trim(),
      categoryId: matchedProd?.categoryId || null,
      trackingType: autoType,
      serialOrImei: autoType === 'quantity' ? matchedProd?.barcode || '' : '',
      quantity: 1,
      condition: watchedSourceKind === 'buyout' ? 'used' : quickCondition,
      battery: watchedSourceKind === 'buyout' || quickCondition === 'used' ? 90 : null,
      notes: '',
      purchasePrice: showCost ? quickPurchasePrice : 0,
      retailPrice: quickRetailPrice > 0 ? quickRetailPrice : matchedProd?.price ?? 0,
      photos: [],
    });
  };

  const handleDropPhotos = async (files: File[]) => {
    for (const file of files) {
      try {
        const uploaded = await uploadPhotoMutation.mutateAsync(file);
        setUploadedPhotos((prev) => [...prev, uploaded]);
      } catch (err) {
        notifications.show({
          color: 'red',
          title: 'Ошибка обработки фото',
          message: err instanceof Error ? err.message : 'Не удалось сжать изображение',
        });
      }
    }
  };

  const handleRemovePhoto = (id: string) => {
    setUploadedPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleResetAndClose = () => {
    reset({
      warehouseId: initialWh,
      sourceKind: 'purchase',
      supplierId: '',
      comment: '',
      lines: [],
    });
    setScanBuffer('');
    setUploadedPhotos([]);
    setTacHintsByLineKey({});
    setCompletedBatch(null);
    requestIdRef.current = generateUuid();
    onClose();
  };

  const onSubmitValid = async (parsed: ReceivingParsedValues) => {
    if (receiveMutation.isPending) return;
    try {
      const photoPaths = uploadedPhotos.map((p) => p.storagePath);
      const res = await receiveMutation.mutateAsync({
        requestId: requestIdRef.current,
        warehouseId: parsed.warehouseId,
        sourceKind: parsed.sourceKind,
        supplierId: parsed.supplierId || null,
        comment: parsed.comment,
        uploadedPhotoPaths: photoPaths,
        lines: parsed.lines.map((line) => {
          const prod = productByName.get(line.modelName.trim().toLowerCase());
          const resolvedProductId = line.modelId || prod?.id || null;
          if (line.trackingType === 'imei' && cleanImeiDigits(line.serialOrImei).length === 15) {
            rememberCustomTacModel(line.serialOrImei, {
              modelId: resolvedProductId,
              modelName: line.modelName.trim(),
            });
          }
          return {
            modelName: line.modelName,
            productId: resolvedProductId,
            categoryId: line.categoryId || prod?.categoryId || null,
            trackingType: line.trackingType,
            serialOrImei: line.serialOrImei,
            quantity: line.trackingType === 'quantity' ? line.quantity : 1,
            imei: line.trackingType === 'imei' ? line.serialOrImei : '',
            condition: line.condition,
            batteryHealth: line.battery,
            note: line.notes,
            purchasePrice: showCost ? line.purchasePrice : 0,
            retailPrice: line.retailPrice,
            photoPaths: line.condition === 'used' ? photoPaths : [],
          };
        }),
      });

      const totalUnitsCount = parsed.lines.reduce(
        (sum, l) => sum + (l.trackingType === 'quantity' ? l.quantity : 1),
        0,
      );

      notifications.show({
        color: 'teal',
        title: `Приход №${res.docNum} проведён`,
        message: `Принято единиц на склад: ${totalUnitsCount} шт.`,
      });

      const whName =
        warehouses.find((w) => w.id === parsed.warehouseId)?.pointName ||
        warehouses.find((w) => w.id === parsed.warehouseId)?.name ||
        'iCase';
      setCompletedBatch({
        docNum: res.docNum,
        storeName: whName,
        lines: parsed.lines,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка проведения приёмки',
        message: err instanceof Error ? err.message : 'Проверьте данные накладной',
      });
    }
  };

  const totalUnits = watchedLines.reduce(
    (acc, l) => acc + (l.trackingType === 'quantity' ? Math.max(1, Number(l.quantity) || 1) : 1),
    0,
  );
  const totalRetail = watchedLines.reduce(
    (acc, l) =>
      acc +
      (Number(l.retailPrice) || 0) *
        (l.trackingType === 'quantity' ? Math.max(1, Number(l.quantity) || 1) : 1),
    0,
  );
  const totalPurchase = watchedLines.reduce(
    (acc, l) =>
      acc +
      (Number(l.purchasePrice) || 0) *
        (l.trackingType === 'quantity' ? Math.max(1, Number(l.quantity) || 1) : 1),
    0,
  );

  const printableLines = completedBatch
    ? completedBatch.lines.filter((l) => l.trackingType !== 'quantity' || l.serialOrImei.trim())
    : [];

  return (
    <>
      <Modal
        opened={opened}
        onClose={handleResetAndClose}
        title={
          <Group gap="xs">
            <PackagePlus size={20} color="#2563EB" />
            <Text fw={700} size="lg">
              Массовая приёмка товара (IMEI, S/N, кол-во)
            </Text>
          </Group>
        }
        fullScreen={isMobile}
        size="94%"
        centered
      >
        {completedBatch ? (
          <Stack gap="md" py="sm">
            <Paper p="lg" style={{ backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0' }}>
              <Group gap="sm" align="flex-start">
                <CheckCircle2 size={28} color="#0D9488" />
                <Box>
                  <Text fw={700} size="lg">
                    Приход №{completedBatch.docNum} успешно проведён
                  </Text>
                  <Text size="sm" c="dimmed" mt={2}>
                    На склад «{completedBatch.storeName}» принято единиц:{' '}
                    <b className="tabular-nums">
                      {completedBatch.lines.reduce(
                        (s, l) => s + (l.trackingType === 'quantity' ? l.quantity : 1),
                        0,
                      )}{' '}
                      шт.
                    </b>{' '}
                    ({completedBatch.lines.length} поз. в накладной)
                  </Text>
                </Box>
              </Group>
            </Paper>

            <Group justify="flex-end" gap="sm">
              <Button variant="default" onClick={handleResetAndClose}>
                Закрыть
              </Button>
              {printableLines.length > 0 && (
                <Button
                  color="blue"
                  leftSection={<Printer size={16} />}
                  loading={printingLabels}
                  onClick={async () => {
                    setPrintingLabels(true);
                    try {
                      const dataList = printableLines.map((line) =>
                        receivedLineToPrintData(
                          {
                            modelName: line.modelName,
                            trackingType: line.trackingType,
                            serialOrImei: line.serialOrImei,
                            quantity: line.trackingType === 'quantity' ? line.quantity : 1,
                            imei: line.serialOrImei,
                            condition: line.condition,
                            batteryHealth: line.battery,
                            note: line.notes,
                            purchasePrice: line.purchasePrice,
                            retailPrice: line.retailPrice,
                          },
                          completedBatch.storeName,
                          completedBatch.docNum,
                        ),
                      );
                      await printByTemplateType('label', dataList);
                    } catch {
                      // уведомление об ошибке уже показано
                    } finally {
                      setPrintingLabels(false);
                    }
                  }}
                >
                  Распечатать этикетки ({printableLines.length})
                </Button>
              )}
            </Group>
          </Stack>
        ) : (
          <form onSubmit={handleSubmit(onSubmitValid)} className="crm-modal-form">
            <Stack gap="md" className="crm-modal-body">
              {/* Шапка приходной накладной */}
              <Paper p="sm" style={{ backgroundColor: '#F8FAFC' }}>
                <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
                  <Controller
                    control={control}
                    name="warehouseId"
                    render={({ field }) => (
                      <Select
                        label="Точка / Склад приёмки"
                        placeholder="Выберите склад"
                        required
                        value={field.value}
                        onChange={(v) => field.onChange(v ?? '')}
                        data={warehouses.map((w) => ({
                          value: w.id,
                          label: `${w.pointName} — ${w.name}`,
                        }))}
                        error={errors.warehouseId?.message}
                      />
                    )}
                  />

                  <Box>
                    <Text size="sm" fw={500} mb={4}>
                      Источник поступления
                    </Text>
                    <Controller
                      control={control}
                      name="sourceKind"
                      render={({ field }) => (
                        <SegmentedControl
                          fullWidth
                          color="blue"
                          value={field.value}
                          onChange={(val) => {
                            field.onChange(val);
                            if (val === 'buyout') setQuickCondition('used');
                          }}
                          data={[
                            { label: 'Закупка', value: 'purchase' },
                            { label: 'Выкуп Б/У', value: 'buyout' },
                          ]}
                        />
                      )}
                    />
                  </Box>

                  {watchedSourceKind === 'purchase' ? (
                    <Controller
                      control={control}
                      name="supplierId"
                      render={({ field }) => (
                        <Select
                          label="Поставщик"
                          placeholder="Не выбран (опционально)"
                          clearable
                          searchable
                          value={field.value || null}
                          onChange={(v) => field.onChange(v ?? '')}
                          data={suppliers.map((s) => ({ value: s.id, label: s.name }))}
                        />
                      )}
                    />
                  ) : (
                    <Box>
                      <Text size="sm" fw={500} mb={4}>
                        Режим выкупа
                      </Text>
                      <Badge color="orange" variant="light" size="lg" mt={4}>
                        Приём Б/У с АКБ и фото
                      </Badge>
                    </Box>
                  )}

                  <TextInput
                    label="Комментарий / № накладной"
                    placeholder="Например: Поставка от 22.12"
                    {...register('comment')}
                  />
                </SimpleGrid>
              </Paper>

              {/* Панель потокового сканирования «Сканируй IMEI / S/N / штрихкод + Enter» */}
              <Paper p="sm">
                <Stack gap="xs">
                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Group gap={6}>
                      <Barcode size={17} color="#2563EB" />
                      <Text size="sm" fw={700}>
                        Потоковое сканирование (IMEI, S/N или штрихкод)
                      </Text>
                    </Group>
                    <Button
                      type="button"
                      size="xs"
                      variant="light"
                      leftSection={<Plus size={14} />}
                      onClick={handleAddQuantityRow}
                    >
                      + Добавить товар / аксессуар
                    </Button>
                  </Group>

                  <SimpleGrid cols={{ base: 1, sm: 2, md: showCost ? 5 : 4 }} spacing="xs">
                    <Autocomplete
                      size="xs"
                      label="Шаблон модели"
                      placeholder="Авто по TAC или укажите вручную…"
                      data={modelSuggestions}
                      value={quickModelName}
                      onChange={handleQuickModelChange}
                    />

                    <Box>
                      <Text size="xs" fw={500} mb={3}>
                        Состояние по умолчанию
                      </Text>
                      <SegmentedControl
                        fullWidth
                        size="xs"
                        value={watchedSourceKind === 'buyout' ? 'used' : quickCondition}
                        onChange={(v) => setQuickCondition(v as 'new' | 'used')}
                        data={[
                          { label: 'Новый', value: 'new' },
                          { label: 'Б/У', value: 'used' },
                        ]}
                      />
                    </Box>

                    {showCost && (
                      <NumberInput
                        size="xs"
                        label="Закупка по умолч. (₽)"
                        thousandSeparator=" "
                        allowNegative={false}
                        min={0}
                        hideControls
                        value={quickPurchasePrice}
                        onChange={(v) => setQuickPurchasePrice(Number(v) || 0)}
                      />
                    )}

                    <NumberInput
                      size="xs"
                      label="Розница по умолч. (₽)"
                      thousandSeparator=" "
                      allowNegative={false}
                      min={0}
                      hideControls
                      value={quickRetailPrice}
                      onChange={(v) => setQuickRetailPrice(Number(v) || 0)}
                    />

                    <TextInput
                      ref={scannerInputRef}
                      size="xs"
                      label="Сканируй IMEI / S/N / штрихкод + Enter"
                      placeholder="IMEI, S/N или EAN ↵"
                      className="mono-imei"
                      value={scanBuffer}
                      onChange={(e) => setScanBuffer(e.currentTarget.value)}
                      onKeyDown={handleScannerKeyDown}
                    />
                  </SimpleGrid>
                </Stack>
              </Paper>

              {/* Список строк приёмки: на мобильном — карточки Paper withBorder p="sm", на десктопе — компактные строки */}
              <ScrollArea.Autosize mah={isMobile ? undefined : 340} offsetScrollbars={!isMobile}>
                {fields.length === 0 ? (
                  <Paper p="lg" style={{ backgroundColor: '#F8FAFC' }}>
                    <Text size="sm" c="dimmed" ta="center">
                      Отсканируйте IMEI, S/N или штрихкод сканером (модель смартфона определяется автоматически по базе TAC-кодов IMEI)
                    </Text>
                  </Paper>
                ) : (
                  <Stack gap="xs">
                    {fields.map((field, index) => {
                      const rowValues = watchedLines[index];
                      const lineKey = rowValues?.lineKey || field.lineKey;
                      const rowTacHint = lineKey ? tacHintsByLineKey[lineKey] ?? null : null;
                      const trackingType: ReceivingTrackingType = rowValues?.trackingType ?? 'imei';
                      const isUsedRow = rowValues?.condition === 'used';
                      const rowErr = errors.lines?.[index];

                      if (isMobile) {
                        return (
                          <Paper
                            key={field.id}
                            withBorder
                            p="sm"
                            radius="md"
                            style={{ backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }}
                          >
                            <Stack gap="xs">
                              <Group justify="space-between" align="center">
                                <Badge variant="light" color="blue" className="tabular-nums">
                                  Позиция #{index + 1}
                                </Badge>
                                <ActionIcon
                                  color="red"
                                  variant="light"
                                  size="lg"
                                  className="crm-touch-icon"
                                  onClick={() => remove(index)}
                                  aria-label="Удалить строку"
                                >
                                  <Trash2 size={16} />
                                </ActionIcon>
                              </Group>

                              <Controller
                                control={control}
                                name={`lines.${index}.modelName`}
                                render={({ field: modelField }) => (
                                  <ModelCombobox
                                    style={{ width: '100%' }}
                                    products={allProducts}
                                    value={modelField.value ?? ''}
                                    tacHint={rowTacHint}
                                    error={rowErr?.modelName?.message}
                                    onChange={(val) => {
                                      modelField.onChange(val);
                                      const found = productByName.get(val.trim().toLowerCase());
                                      if (found) {
                                        applyProductToRow(index, found);
                                      } else {
                                        setValue(`lines.${index}.modelId`, null);
                                        if (lineKey && rowTacHint?.matchedCatalog) {
                                          setTacHintsByLineKey((prev) => {
                                            const copy = { ...prev };
                                            delete copy[lineKey];
                                            return copy;
                                          });
                                        }
                                      }
                                    }}
                                    onSelectProduct={(prod) => applyProductToRow(index, prod)}
                                    onCreateNew={(query) => {
                                      setCreateModalState({
                                        opened: true,
                                        rowIndex: index,
                                        initialName: query,
                                        initialTrackingType: trackingType,
                                      });
                                    }}
                                  />
                                )}
                              />

                              <Box>
                                <Text size="xs" fw={500} mb={3}>
                                  Тип учёта
                                </Text>
                                <Controller
                                  control={control}
                                  name={`lines.${index}.trackingType`}
                                  render={({ field: typeField }) => (
                                    <SegmentedControl
                                      fullWidth
                                      size="xs"
                                      value={typeField.value}
                                      onChange={(val) => {
                                        const next = val as ReceivingTrackingType;
                                        typeField.onChange(next);
                                        if (next !== 'quantity') {
                                          setValue(`lines.${index}.quantity`, 1, {
                                            shouldValidate: true,
                                          });
                                        }
                                        if (next === 'imei') {
                                          const cur = getValues(`lines.${index}.serialOrImei`);
                                          const cleaned = cleanImeiDigits(cur);
                                          setValue(`lines.${index}.serialOrImei`, cleaned, {
                                            shouldValidate: true,
                                          });
                                          handleRowImeiChanged(index, cleaned);
                                        }
                                      }}
                                      data={[
                                        { label: 'IMEI', value: 'imei' },
                                        { label: 'S/N', value: 'serial' },
                                        { label: 'Кол-во', value: 'quantity' },
                                      ]}
                                    />
                                  )}
                                />
                              </Box>

                              <SimpleGrid cols={trackingType !== 'quantity' ? 2 : 1} spacing="xs">
                                {trackingType === 'imei' && (
                                  <Controller
                                    control={control}
                                    name={`lines.${index}.serialOrImei`}
                                    render={({ field: codeField }) => (
                                      <MaskedTextInput
                                        size="sm"
                                        label="IMEI (15 цифр)"
                                        placeholder="000000000000000"
                                        maskPattern="000000000000000"
                                        className="mono-imei"
                                        value={codeField.value ?? ''}
                                        onChange={(masked) => {
                                          codeField.onChange(masked);
                                          handleRowImeiChanged(index, masked);
                                        }}
                                        error={rowErr?.serialOrImei?.message}
                                      />
                                    )}
                                  />
                                )}

                                {trackingType === 'serial' && (
                                  <Controller
                                    control={control}
                                    name={`lines.${index}.serialOrImei`}
                                    render={({ field: codeField }) => (
                                      <TextInput
                                        size="sm"
                                        label="Серийный номер (S/N)"
                                        placeholder="C02Z1234ABCD"
                                        className="mono-imei"
                                        value={codeField.value ?? ''}
                                        onChange={(e) =>
                                          codeField.onChange(e.currentTarget.value.toUpperCase())
                                        }
                                        error={rowErr?.serialOrImei?.message}
                                      />
                                    )}
                                  />
                                )}

                                {trackingType === 'quantity' && (
                                  <Controller
                                    control={control}
                                    name={`lines.${index}.quantity`}
                                    render={({ field: qtyField }) => (
                                      <NumberInput
                                        size="sm"
                                        label="Количество (шт.)"
                                        min={1}
                                        allowNegative={false}
                                        allowDecimal={false}
                                        value={qtyField.value}
                                        onChange={(v) => qtyField.onChange(v === '' ? 1 : Number(v))}
                                        error={rowErr?.quantity?.message}
                                      />
                                    )}
                                  />
                                )}

                                {trackingType !== 'quantity' && (
                                  <Box>
                                    <Text size="xs" fw={500} mb={5}>
                                      Состояние
                                    </Text>
                                    <Controller
                                      control={control}
                                      name={`lines.${index}.condition`}
                                      render={({ field: condField }) => (
                                        <SegmentedControl
                                          fullWidth
                                          size="sm"
                                          value={condField.value}
                                          onChange={(val) => condField.onChange(val)}
                                          data={[
                                            { label: 'Новый', value: 'new' },
                                            { label: 'Б/У', value: 'used' },
                                          ]}
                                        />
                                      )}
                                    />
                                  </Box>
                                )}
                              </SimpleGrid>

                              {trackingType !== 'quantity' && isUsedRow && (
                                <SimpleGrid cols={2} spacing="xs">
                                  <Controller
                                    control={control}
                                    name={`lines.${index}.battery`}
                                    render={({ field: battField }) => (
                                      <NumberInput
                                        size="sm"
                                        label="АКБ %"
                                        placeholder="92"
                                        min={0}
                                        max={100}
                                        allowNegative={false}
                                        hideControls
                                        value={battField.value ?? ''}
                                        onChange={(v) =>
                                          battField.onChange(v === '' ? null : Number(v))
                                        }
                                        error={rowErr?.battery?.message}
                                      />
                                    )}
                                  />
                                  <TextInput
                                    size="sm"
                                    label="Заметка / Комплект"
                                    placeholder="Коробка, без царапин"
                                    {...register(`lines.${index}.notes`)}
                                  />
                                </SimpleGrid>
                              )}

                              <SimpleGrid cols={showCost ? 2 : 1} spacing="xs">
                                {showCost && (
                                  <Controller
                                    control={control}
                                    name={`lines.${index}.purchasePrice`}
                                    render={({ field: costField }) => (
                                      <NumberInput
                                        size="sm"
                                        label="Закупка (₽)"
                                        thousandSeparator=" "
                                        allowNegative={false}
                                        min={0}
                                        decimalScale={2}
                                        hideControls
                                        value={costField.value}
                                        onChange={(v) => costField.onChange(Number(v) || 0)}
                                        error={rowErr?.purchasePrice?.message}
                                      />
                                    )}
                                  />
                                )}

                                <Controller
                                  control={control}
                                  name={`lines.${index}.retailPrice`}
                                  render={({ field: priceField }) => (
                                    <NumberInput
                                      size="sm"
                                      label="Розница (₽)"
                                      thousandSeparator=" "
                                      allowNegative={false}
                                      min={0}
                                      decimalScale={2}
                                      hideControls
                                      value={priceField.value}
                                      onChange={(v) => priceField.onChange(Number(v) || 0)}
                                      error={rowErr?.retailPrice?.message}
                                    />
                                  )}
                                />
                              </SimpleGrid>
                            </Stack>
                          </Paper>
                        );
                      }

                      return (
                        <Paper key={field.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                          <Group align="flex-start" gap="xs" wrap="wrap">
                            <Badge variant="light" color="gray" mt={24} className="tabular-nums">
                              #{index + 1}
                            </Badge>

                            <Controller
                              control={control}
                              name={`lines.${index}.modelName`}
                              render={({ field: modelField }) => (
                                <ModelCombobox
                                  style={{ flex: '2 1 200px', minWidth: 190 }}
                                  products={allProducts}
                                  value={modelField.value ?? ''}
                                  tacHint={rowTacHint}
                                  error={rowErr?.modelName?.message}
                                  onChange={(val) => {
                                    modelField.onChange(val);
                                    const found = productByName.get(val.trim().toLowerCase());
                                    if (found) {
                                      applyProductToRow(index, found);
                                    } else {
                                      setValue(`lines.${index}.modelId`, null);
                                      if (lineKey && rowTacHint?.matchedCatalog) {
                                        setTacHintsByLineKey((prev) => {
                                          const copy = { ...prev };
                                          delete copy[lineKey];
                                          return copy;
                                        });
                                      }
                                    }
                                  }}
                                  onSelectProduct={(prod) => applyProductToRow(index, prod)}
                                  onCreateNew={(query) => {
                                    setCreateModalState({
                                      opened: true,
                                      rowIndex: index,
                                      initialName: query,
                                      initialTrackingType: trackingType,
                                    });
                                  }}
                                />
                              )}
                            />

                            <Box w={172}>
                              <Text size="xs" fw={500} mb={3}>
                                Тип учёта
                              </Text>
                              <Controller
                                control={control}
                                name={`lines.${index}.trackingType`}
                                render={({ field: typeField }) => (
                                  <SegmentedControl
                                    fullWidth
                                    size="xs"
                                    value={typeField.value}
                                    onChange={(val) => {
                                      const next = val as ReceivingTrackingType;
                                      typeField.onChange(next);
                                      if (next !== 'quantity') {
                                        setValue(`lines.${index}.quantity`, 1, {
                                          shouldValidate: true,
                                        });
                                      }
                                      if (next === 'imei') {
                                        const cur = getValues(`lines.${index}.serialOrImei`);
                                        const cleaned = cleanImeiDigits(cur);
                                        setValue(`lines.${index}.serialOrImei`, cleaned, {
                                          shouldValidate: true,
                                        });
                                        handleRowImeiChanged(index, cleaned);
                                      }
                                    }}
                                    data={[
                                      { label: 'IMEI', value: 'imei' },
                                      { label: 'S/N', value: 'serial' },
                                      { label: 'Кол-во', value: 'quantity' },
                                    ]}
                                  />
                                )}
                              />
                            </Box>

                            {trackingType === 'imei' && (
                              <Controller
                                control={control}
                                name={`lines.${index}.serialOrImei`}
                                render={({ field: codeField }) => (
                                  <MaskedTextInput
                                    size="xs"
                                    label="IMEI (15 цифр)"
                                    placeholder="000000000000000"
                                    maskPattern="000000000000000"
                                    className="mono-imei"
                                    w={165}
                                    value={codeField.value ?? ''}
                                    onChange={(masked) => {
                                      codeField.onChange(masked);
                                      handleRowImeiChanged(index, masked);
                                    }}
                                    error={rowErr?.serialOrImei?.message}
                                  />
                                )}
                              />
                            )}

                            {trackingType === 'serial' && (
                              <Controller
                                control={control}
                                name={`lines.${index}.serialOrImei`}
                                render={({ field: codeField }) => (
                                  <TextInput
                                    size="xs"
                                    label="Серийный номер (S/N)"
                                    placeholder="C02Z1234ABCD"
                                    className="mono-imei"
                                    w={165}
                                    value={codeField.value ?? ''}
                                    onChange={(e) =>
                                      codeField.onChange(e.currentTarget.value.toUpperCase())
                                    }
                                    error={rowErr?.serialOrImei?.message}
                                  />
                                )}
                              />
                            )}

                            {trackingType === 'quantity' && (
                              <Controller
                                control={control}
                                name={`lines.${index}.quantity`}
                                render={({ field: qtyField }) => (
                                  <NumberInput
                                    size="xs"
                                    label="Кол-во (шт.)"
                                    w={105}
                                    min={1}
                                    allowNegative={false}
                                    allowDecimal={false}
                                    value={qtyField.value}
                                    onChange={(v) => qtyField.onChange(v === '' ? 1 : Number(v))}
                                    error={rowErr?.quantity?.message}
                                  />
                                )}
                              />
                            )}

                            {trackingType !== 'quantity' && (
                              <Box w={116}>
                                <Text size="xs" fw={500} mb={3}>
                                  Состояние
                                </Text>
                                <Controller
                                  control={control}
                                  name={`lines.${index}.condition`}
                                  render={({ field: condField }) => (
                                    <SegmentedControl
                                      fullWidth
                                      size="xs"
                                      value={condField.value}
                                      onChange={(val) => condField.onChange(val)}
                                      data={[
                                        { label: 'Новый', value: 'new' },
                                        { label: 'Б/У', value: 'used' },
                                      ]}
                                    />
                                  )}
                                />
                              </Box>
                            )}

                            {trackingType !== 'quantity' && isUsedRow && (
                              <>
                                <Controller
                                  control={control}
                                  name={`lines.${index}.battery`}
                                  render={({ field: battField }) => (
                                    <NumberInput
                                      size="xs"
                                      label="АКБ %"
                                      placeholder="92"
                                      w={74}
                                      min={0}
                                      max={100}
                                      allowNegative={false}
                                      hideControls
                                      value={battField.value ?? ''}
                                      onChange={(v) =>
                                        battField.onChange(v === '' ? null : Number(v))
                                      }
                                      error={rowErr?.battery?.message}
                                    />
                                  )}
                                />
                                <TextInput
                                  size="xs"
                                  label="Заметка / Комплект"
                                  placeholder="Коробка, без царапин"
                                  style={{ flex: '1 1 130px' }}
                                  {...register(`lines.${index}.notes`)}
                                />
                              </>
                            )}

                            {showCost && (
                              <Controller
                                control={control}
                                name={`lines.${index}.purchasePrice`}
                                render={({ field: costField }) => (
                                  <NumberInput
                                    size="xs"
                                    label="Закупка (₽)"
                                    w={112}
                                    thousandSeparator=" "
                                    allowNegative={false}
                                    min={0}
                                    decimalScale={2}
                                    hideControls
                                    value={costField.value}
                                    onChange={(v) => costField.onChange(Number(v) || 0)}
                                    error={rowErr?.purchasePrice?.message}
                                  />
                                )}
                              />
                            )}

                            <Controller
                              control={control}
                              name={`lines.${index}.retailPrice`}
                              render={({ field: priceField }) => (
                                <NumberInput
                                  size="xs"
                                  label="Розница (₽)"
                                  w={112}
                                  thousandSeparator=" "
                                  allowNegative={false}
                                  min={0}
                                  decimalScale={2}
                                  hideControls
                                  value={priceField.value}
                                  onChange={(v) => priceField.onChange(Number(v) || 0)}
                                  error={rowErr?.retailPrice?.message}
                                />
                              )}
                            />

                            <ActionIcon
                              color="red"
                              variant="subtle"
                              mt={22}
                              onClick={() => remove(index)}
                              aria-label="Удалить строку"
                            >
                              <Trash2 size={16} />
                            </ActionIcon>
                          </Group>
                        </Paper>
                      );
                    })}
                  </Stack>
                )}
              </ScrollArea.Autosize>

              {errors.lines?.message && (
                <Text size="xs" c="red">
                  {errors.lines.message}
                </Text>
              )}

              {/* Фотографии Б/У устройств */}
              {hasUsedItems && (
                <Paper p="sm" style={{ backgroundColor: '#F8FAFC' }}>
                  <Stack gap="xs">
                    <Group justify="space-between">
                      <Group gap={6}>
                        <ImagePlus size={16} color="#2563EB" />
                        <Text size="xs" fw={700}>
                          Фотографии Б/У устройств (авто-сжатие до 1600px JPEG, качество 0.78)
                        </Text>
                      </Group>
                      {uploadedPhotos.length > 0 && (
                        <Badge size="xs" color="teal" variant="light">
                          Загружено: {uploadedPhotos.length} фото
                        </Badge>
                      )}
                    </Group>

                    <Dropzone
                      onDrop={(files) => void handleDropPhotos(files)}
                      accept={IMAGE_MIME_TYPE}
                      maxSize={15 * 1024 * 1024}
                      loading={uploadPhotoMutation.isPending}
                      radius="md"
                      p="sm"
                      style={{ backgroundColor: '#FFFFFF', border: '1px dashed #CBD5E1' }}
                    >
                      <Group justify="center" gap="xs" mih={44} style={{ pointerEvents: 'none' }}>
                        <Dropzone.Accept>
                          <Upload size={18} color="#2563EB" />
                        </Dropzone.Accept>
                        <Dropzone.Reject>
                          <X size={18} color="#EF4444" />
                        </Dropzone.Reject>
                        <Dropzone.Idle>
                          <ImagePlus size={18} color="#64748B" />
                        </Dropzone.Idle>
                        <Text size="xs" c="dimmed">
                          Перетащите фото состояния Б/У техники сюда или нажмите для выбора файлов
                        </Text>
                      </Group>
                    </Dropzone>

                    {uploadedPhotos.length > 0 && (
                      <Group gap="xs" wrap="wrap">
                        {uploadedPhotos.map((ph) => (
                          <Paper key={ph.id} p={4} pos="relative" w={84}>
                            <Image
                              src={ph.previewUrl}
                              alt={ph.name}
                              h={58}
                              w={74}
                              radius="sm"
                              fit="cover"
                            />
                            <Text size="9px" c="dimmed" ta="center" mt={2} className="tabular-nums">
                              {Math.max(1, Math.round(ph.sizeBytes / 1024))} КБ
                            </Text>
                            <ActionIcon
                              size="xs"
                              color="red"
                              variant="filled"
                              radius="xl"
                              pos="absolute"
                              top={2}
                              right={2}
                              onClick={() => handleRemovePhoto(ph.id)}
                              aria-label="Удалить фото"
                            >
                              <X size={10} />
                            </ActionIcon>
                          </Paper>
                        ))}
                      </Group>
                    )}
                  </Stack>
                </Paper>
              )}
            </Stack>

            <Box className="crm-sticky-modal-footer">
              <Stack gap="xs">
                <Group gap="md" wrap="wrap">
                  <Text size="sm" className="tabular-nums">
                    Позиций: <b>{fields.length}</b> · Единиц: <b>{totalUnits} шт.</b>
                  </Text>
                  {showCost && (
                    <Text size="sm" c="dimmed" className="tabular-nums">
                      Закупка: <b>{formatMoney(totalPurchase)}</b>
                    </Text>
                  )}
                  <Text size="sm" className="tabular-nums">
                    Розница: <b style={{ color: '#2563EB' }}>{formatMoney(totalRetail)}</b>
                  </Text>
                </Group>

                <Group justify="flex-end" grow={isMobile} gap="xs">
                  <Button
                    variant="default"
                    className="crm-touch-btn"
                    onClick={handleResetAndClose}
                  >
                    Отмена
                  </Button>
                  <Button
                    type="submit"
                    color="teal"
                    className="crm-touch-btn"
                    loading={receiveMutation.isPending}
                    disabled={fields.length === 0}
                  >
                    Провести приход
                  </Button>
                </Group>
              </Stack>
            </Box>
          </form>
        )}
      </Modal>

      <QuickCreateProductModal
        opened={createModalState.opened}
        initialName={createModalState.initialName}
        initialTrackingType={createModalState.initialTrackingType}
        categories={categories}
        staff={staff}
        onClose={() =>
          setCreateModalState((prev) => ({ ...prev, opened: false, rowIndex: null }))
        }
        onCreated={(createdProduct, selectedTracking) => {
          setLocalProducts((prev) => {
            if (prev.some((p) => p.id === createdProduct.id)) return prev;
            return [createdProduct, ...prev];
          });
          if (createModalState.rowIndex !== null) {
            applyProductToRow(createModalState.rowIndex, createdProduct, selectedTracking);
          }
        }}
      />
    </>
  );
}
