import {
  classifyWarehouseZone,
  filterOperationalWarehouses,
  formatOperationalWarehouseLabel,
  useVisibleLocations,
} from '../../features/locations/useVisibleLocations';
import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Collapse,
  Combobox,
  Divider,
  Group,
  Image,
  Kbd,
  Modal,
  NumberInput,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
  useCombobox,
} from '@mantine/core';
import { Dropzone, IMAGE_MIME_TYPE } from '@mantine/dropzone';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm, type FieldErrors } from 'react-hook-form';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  ImagePlus,
  Lock,
  MessageCircle,
  PackagePlus,
  Send,
  Plus,
  Printer,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { supabase } from '../../api/client';
import { usePreorders, useTogglePreorderReady } from '../../api/preorders';
import { useReceiveStock, useSetStockUnitStatus, useUploadDevicePhoto } from '../../api/stock';
import {
  STOCK_STATUS_LABELS,
  type CategoryRecord,
  type ReceiveStockLineInput,
  type ReceivingTrackingType,
  type PreorderRecord,
  type StaffProfile,
  type StockListResponse,
  type StockRow,
  type StorePoint,
  type UploadedDevicePhoto,
  type WarehouseRecord,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  findMarketBenchmarkForReceiving,
  useMarketPricesQuery,
} from '../../features/market/marketPricesService';
import { ReceivingMarketPriceAdvisor } from '../../features/market/ReceivingMarketPriceAdvisor';
const LazyBatchPriceTagModal = lazy(() =>
  import('../../features/printing/BatchPriceTagModal').then((m) => ({
    default: m.BatchPriceTagModal,
  })),
);
const LazyPriceTagPrintModal = lazy(() =>
  import('../../features/printing/PriceTagPrintModal').then((m) => ({
    default: m.PriceTagPrintModal,
  })),
);
import { receivedLineToPrintData } from '../../features/printing/presets';
import { printByTemplateType } from '../../features/printing/printEngine';
import {
  buildUniqueSelectOptions,
  extractColorFromText,
  extractStorageFromText,
  extractTacFromImei,
  findCatalogProductForTac,
  findSiblingProductForStorage,
  formatSuggestedTacProductName,
  inferReceivingPresetFromName,
  lookupQuickReceiveMemoryByModelId,
  lookupQuickReceiveMemoryByTac,
  lookupTacModel,
  saveQuickReceiveMemory,
  STORAGE_CHIP_OPTIONS,
} from '../../features/stock/tacDatabase';
import {
  useBarcodeScanner,
} from '../../hooks/useBarcodeScanner';
import {
  classifyScannedCode as classifySmartCode,
  isValidImeiLuhn,
} from '../../utils/barcodeClassifier';
import {
  isScannerSoundEnabled,
  playScanError,
  playScanSuccess,
  playScanWarning,
  SCANNER_SOUND_UPDATED_EVENT,
  toggleScannerSound,
} from '../../utils/scannerAudio';
import {
  addScannedCodeToBatchQueue,
  isReceiveAutoPrintEnabled,
  removeBatchQueueItem,
  setReceiveAutoPrintEnabled,
  type BatchStreamQueueItem,
} from '../../features/stock/batchReceiveQueue';
import {
  learnDeviceFromReceipt,
  lookupDeviceByCode,
} from '../../features/stock/deviceRecognitionDb';
import {
  buildPreorderReadyClientMessage,
  findMatchingPreorders,
  PreorderMatchBanner,
} from '../../features/stock/PreorderMatchBanner';
import {
  computeReservationExpiryIso,
  saveStockReservation,
} from '../../features/stock/stockReservations';
import { UsedConditionChips } from '../../features/stock/UsedConditionChips';
import {
  createInitialInspectionState,
  getInspectionValidation,
  syncInspectionDefectsIntoComment,
  UsedInspectionChecklist,
  type UsedInspectionState,
} from '../../features/stock/UsedInspectionChecklist';
import {
  buildTelegramPhoneLink,
  buildWhatsAppLink,
  copyTextToClipboardSafe,
} from '../../utils/messengerLinks';
import { useResponsive } from '../../hooks/useResponsive';
import { CameraScannerModal } from '../../pages/stock/CameraScannerModal';
import { cleanImeiDigits, formatMoney, generateUuid } from '../../utils/format';
import {
  createQuickReceiveSchema,
  normalizeTrackingCode,
  type QuickReceiveFormValues,
  type QuickReceiveParsedValues,
} from '../../validators/receiving.schema';
import { QuickCreateProductModal } from './QuickCreateProductModal';

type CatalogProduct = StockListResponse['products'][number];

const ALL_CATEGORIES_VALUE = '__all__';

type DetectionStatusState =
  | {
      kind: 'crm_history';
      label: string;
      alreadyInStock: boolean;
    }
  | {
      kind: 'memory_tac';
      tac: string;
      label: string;
    }
  | {
      kind: 'builtin_tac';
      tac: string;
      label: string;
    }
  | {
      kind: 'barcode';
      label: string;
    }
  | {
      kind: 'unmatched';
      tac?: string;
      suggestedName: string;
      message: string;
    };

interface SessionAcceptedEntry {
  id: string;
  docNum: string;
  storeName: string;
  modelName: string;
  trackingType: ReceivingTrackingType;
  serialOrImei: string;
  quantity: number;
  condition: 'new' | 'used';
  batteryHealth: number | null;
  storage: string;
  purchasePrice: number;
  retailPrice: number;
  acceptedAt: string;
}

interface ScannedBoxState {
  ean?: string;
  mpn?: string;
  codeValue: string;
  codeType: 'ean' | 'mpn';
  matched: boolean;
  summaryText: string;
}

function inferTrackingType(
  product: CatalogProduct,
  categoryMap: Map<string, CategoryRecord>,
): ReceivingTrackingType {
  if (!product.trackSerial) return 'quantity';
  const catName = (categoryMap.get(String(product.categoryId))?.name ?? '').toLowerCase();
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

export interface BulkReceivingPreset {
  product?: CatalogProduct | null;
  modelQuery?: string;
  suggestedPurchasePrice?: number | null;
  suggestedRetailPrice?: number | null;
  suggestedSupplierName?: string | null;
}

export interface BulkReceivingModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  currentStore?: StorePoint | null;
  defaultWarehouseId: string | null;
  warehouses: WarehouseRecord[];
  categories: CategoryRecord[];
  suppliers: StockListResponse['suppliers'];
  existingProducts: CatalogProduct[];
  existingRows?: StockRow[];
  activeImeis: string[];
  initialPreset?: BulkReceivingPreset | null;
  onReceived?: (info: {
    warehouseId: string;
    conditions: Array<'new' | 'used'>;
    categoryIds: string[];
  }) => void;
}

export function BulkReceivingModal({
  opened,
  onClose,
  staff,
  currentStore = null,
  defaultWarehouseId,
  warehouses: rawWarehousesProp,
  categories,
  suppliers,
  existingProducts,
  existingRows = [],
  activeImeis,
  initialPreset = null,
  onReceived,
}: BulkReceivingModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;
  const canViewMarket = perms.canViewCostPrice || perms.canViewAnalytics;
  const marketPricesQuery = useMarketPricesQuery(opened && canViewMarket);

  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const modelSelectRef = useRef<HTMLInputElement | null>(null);
  const retailInputRef = useRef<HTMLInputElement | null>(null);
  const modelCombobox = useCombobox({
    onDropdownClose: () => modelCombobox.resetSelectedOption(),
  });

  const [batchStreamMode, setBatchStreamMode] = useState(false);
  const [batchQueue, setBatchQueue] = useState<BatchStreamQueueItem[]>([]);
  const [batchSaveProgress, setBatchSaveProgress] = useState<{ done: number; total: number } | null>(null);
  const [scannerSoundOn, setScannerSoundOn] = useState<boolean>(() => isScannerSoundEnabled());
  const [autoPrintEnabled, setAutoPrintEnabled] = useState<boolean>(() => isReceiveAutoPrintEnabled());
  const [scanErrorFlash, setScanErrorFlash] = useState(false);
  const scanFlashTimerRef = useRef<number | null>(null);
  const [autoPrintSingleRows, setAutoPrintSingleRows] = useState<StockRow[]>([]);
  const [autoPrintBatchRows, setAutoPrintBatchRows] = useState<StockRow[]>([]);

  const [manualTrackingTouched, setManualTrackingTouched] = useState(false);
  const [autoModeReason, setAutoModeReason] = useState<string | null>(null);
  const [extrasOpened, setExtrasOpened] = useState(false);
  const [historyOpened, setHistoryOpened] = useState(false);
  const [cameraOpened, setCameraOpened] = useState(false);
  const [printingLabels, setPrintingLabels] = useState(false);

  const [localProducts, setLocalProducts] = useState<CatalogProduct[]>([]);
  const [uploadedPhotos, setUploadedPhotos] = useState<UploadedDevicePhoto[]>([]);
  const [detectionStatus, setDetectionStatus] = useState<DetectionStatusState | null>(null);
  const [smartBoxInput, setSmartBoxInput] = useState('');
  const [scannedBoxState, setScannedBoxState] = useState<ScannedBoxState | null>(null);
  const [sessionAccepted, setSessionAccepted] = useState<SessionAcceptedEntry[]>([]);
  const [sessionAcceptedCodes, setSessionAcceptedCodes] = useState<string[]>([]);

  const [createModalState, setCreateModalState] = useState<{
    opened: boolean;
    initialName: string;
    initialTrackingType: ReceivingTrackingType;
  }>({
    opened: false,
    initialName: '',
    initialTrackingType: 'imei',
  });

  const { online } = useCrmNetworkStatus();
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
  const receiveMutation = useReceiveStock(staff);
  const uploadPhotoMutation = useUploadDevicePhoto();
  const setUnitStatusMutation = useSetStockUnitStatus();
  const togglePreorderReadyMutation = useTogglePreorderReady();
  const preordersQuery = usePreorders(null, null);

  const [selectedPreorderId, setSelectedPreorderId] = useState<string | null>(null);
  const [reserveForPreorder, setReserveForPreorder] = useState(false);
  const [fulfilledPreorderIds, setFulfilledPreorderIds] = useState<Set<string>>(() => new Set());
  const [usedInspectionOpen, setUsedInspectionOpen] = useState(false);
  const [usedInspectionState, setUsedInspectionState] = useState<UsedInspectionState>(() =>
    createInitialInspectionState(),
  );
  const [usedInspectionShowWarning, setUsedInspectionShowWarning] = useState(false);
  const [usedInspectionOverride, setUsedInspectionOverride] = useState(false);

  // Все Select-опции гарантированно приведены к String(id) без дублей
  const warehouseOptions = useMemo(
    () =>
      buildUniqueSelectOptions(
        warehouses,
        (w) => w.id,
        (w) => formatOperationalWarehouseLabel(w),
      ),
    [warehouses],
  );
  const warehouseZoneById = useMemo(
    () => new Map(warehouses.map((w) => [String(w.id), classifyWarehouseZone(w)])),
    [warehouses],
  );
  const warehouseOptionSet = useMemo(
    () => new Set(warehouseOptions.map((o) => o.value)),
    [warehouseOptions],
  );

  const categoryBaseOptions = useMemo(
    () => buildUniqueSelectOptions(categories, (c) => c.id, (c) => c.name),
    [categories],
  );
  const categorySelectOptions = useMemo(
    () => [{ value: ALL_CATEGORIES_VALUE, label: 'Все категории' }, ...categoryBaseOptions],
    [categoryBaseOptions],
  );
  const categoryIdSet = useMemo(
    () => new Set(categoryBaseOptions.map((o) => o.value)),
    [categoryBaseOptions],
  );

  const supplierOptions = useMemo(
    () => buildUniqueSelectOptions(suppliers, (s) => s.id, (s) => s.name),
    [suppliers],
  );
  const supplierIdSet = useMemo(
    () => new Set(supplierOptions.map((o) => o.value)),
    [supplierOptions],
  );

  const allProducts = useMemo(() => {
    const map = new Map<string, CatalogProduct>();
    for (const p of existingProducts) {
      const id = String(p.id ?? '').trim();
      if (id) map.set(id, { ...p, id, categoryId: p.categoryId ? String(p.categoryId).trim() : '' });
    }
    for (const p of localProducts) {
      const id = String(p.id ?? '').trim();
      if (id) map.set(id, { ...p, id, categoryId: p.categoryId ? String(p.categoryId).trim() : '' });
    }
    return Array.from(map.values());
  }, [existingProducts, localProducts]);

  const productById = useMemo(
    () => new Map<string, CatalogProduct>(allProducts.map((p) => [String(p.id), p])),
    [allProducts],
  );

  const categoryMap = useMemo(
    () => new Map<string, CategoryRecord>(categories.map((c) => [String(c.id), c])),
    [categories],
  );

  // Индексы для Уровня 1 (история и текущие остатки CRM по IMEI и S/N)
  const crmHistoryByImei = useMemo(() => {
    const map = new Map<string, StockRow>();
    for (const row of existingRows) {
      const imei1 = cleanImeiDigits(row.imei);
      if (imei1.length === 15 && !map.has(imei1)) {
        map.set(imei1, row);
      }
      const imei2 = cleanImeiDigits(row.imei2);
      if (imei2.length === 15 && !map.has(imei2)) {
        map.set(imei2, row);
      }
    }
    return map;
  }, [existingRows]);

  const crmHistoryBySerial = useMemo(() => {
    const map = new Map<string, StockRow>();
    for (const row of existingRows) {
      if (!row.isSerialized || !row.serialNo) continue;
      const norm = normalizeTrackingCode(row.serialNo);
      if (norm.length >= 6 && !map.has(norm)) {
        map.set(norm, row);
      }
    }
    return map;
  }, [existingRows]);

  const activeCodeSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of activeImeis) {
      const norm = normalizeTrackingCode(c);
      if (norm) set.add(norm);
      const digits = cleanImeiDigits(c);
      if (digits.length === 15) set.add(digits);
    }
    for (const c of sessionAcceptedCodes) {
      const norm = normalizeTrackingCode(c);
      if (norm) set.add(norm);
      const digits = cleanImeiDigits(c);
      if (digits.length === 15) set.add(digits);
    }
    return set;
  }, [activeImeis, sessionAcceptedCodes]);

  const queuedCodeSet = useMemo(() => {
    const set = new Set<string>();
    for (const item of batchQueue) {
      const norm =
        item.trackingType === 'imei'
          ? cleanImeiDigits(item.code)
          : normalizeTrackingCode(item.code);
      if (norm) set.add(norm);
    }
    return set;
  }, [batchQueue]);

  const triggerScanErrorFlash = useCallback(() => {
    if (scanFlashTimerRef.current !== null) {
      window.clearTimeout(scanFlashTimerRef.current);
    }
    setScanErrorFlash(true);
    scanFlashTimerRef.current = window.setTimeout(() => {
      setScanErrorFlash(false);
      scanFlashTimerRef.current = null;
    }, 400);
  }, []);

  useEffect(() => {
    return () => {
      if (scanFlashTimerRef.current !== null) {
        window.clearTimeout(scanFlashTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const syncSound = () => setScannerSoundOn(isScannerSoundEnabled());
    window.addEventListener(SCANNER_SOUND_UPDATED_EVENT, syncSound);
    window.addEventListener('storage', syncSound);
    return () => {
      window.removeEventListener(SCANNER_SOUND_UPDATED_EVENT, syncSound);
      window.removeEventListener('storage', syncSound);
    };
  }, []);

  const schema = useMemo(
    () => createQuickReceiveSchema(activeCodeSet, queuedCodeSet),
    [activeCodeSet, queuedCodeSet],
  );

  const initialWh = useMemo(() => {
    const preferred = defaultWarehouseId ? String(defaultWarehouseId) : '';
    if (
      preferred &&
      warehouseOptionSet.has(preferred) &&
      warehouseZoneById.get(preferred) === 'retail'
    ) {
      return preferred;
    }
    const firstRetail = warehouses.find((w) => classifyWarehouseZone(w) === 'retail');
    if (firstRetail) return String(firstRetail.id);
    if (preferred && warehouseOptionSet.has(preferred)) return preferred;
    return warehouseOptions[0]?.value ?? '';
  }, [defaultWarehouseId, warehouseOptionSet, warehouseZoneById, warehouses, warehouseOptions]);

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    reset,
    clearErrors,
    formState: { errors },
  } = useForm<QuickReceiveFormValues, unknown, QuickReceiveParsedValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      warehouseId: initialWh,
      trackingType: 'imei',
      serialOrImei: '',
      modelId: '',
      modelName: '',
      categoryId: '',
      condition: 'new',
      battery: null,
      storage: '',
      quantity: 1,
      purchasePrice: '',
      retailPrice: '',
      color: '',
      sourceKind: 'purchase',
      supplierId: '',
      comment: '',
      notes: '',
    },
    mode: 'onChange',
  });

  const watchedWarehouseId = watch('warehouseId');
  const watchedTrackingType = (watch('trackingType') ?? 'imei') as ReceivingTrackingType;
  const watchedSerialOrImei = watch('serialOrImei') ?? '';
  const watchedModelId = watch('modelId') ?? '';
  const watchedModelName = watch('modelName') ?? '';
  const watchedCategoryId = watch('categoryId') ?? '';
  const watchedCondition = watch('condition') ?? 'new';
  const watchedBattery = watch('battery');
  const watchedStorage = watch('storage') ?? '';
  const watchedSourceKind = watch('sourceKind') ?? 'purchase';
  const watchedSupplierId = watch('supplierId') ?? '';
  const watchedColor = watch('color') ?? '';
  const watchedComment = watch('comment') ?? '';
  const watchedNotes = watch('notes') ?? '';
  const watchedPurchasePrice = Number(watch('purchasePrice')) || 0;
  const watchedRetailPrice = Number(watch('retailPrice')) || 0;
  const showBuyoutOrCostPrice =
    showCost || watchedCondition === 'used' || watchedSourceKind === 'buyout';

  const usedInspectionValidation = useMemo(
    () => getInspectionValidation(usedInspectionState),
    [usedInspectionState],
  );

  const handleUsedInspectionChange = useCallback(
    (nextState: UsedInspectionState) => {
      setUsedInspectionState(nextState);
      const nextNotes = syncInspectionDefectsIntoComment(getValues('notes'), nextState);
      setValue('notes', nextNotes, { shouldValidate: true, shouldDirty: true });
      if (!getInspectionValidation(nextState).hasCriticalWarning) {
        setUsedInspectionShowWarning(false);
        setUsedInspectionOverride(false);
      }
    },
    [getValues, setValue],
  );

  const waitingPreorders = useMemo(
    () =>
      (preordersQuery.data ?? []).filter(
        (po) => po.status === 'waiting' && !fulfilledPreorderIds.has(String(po.id)),
      ),
    [preordersQuery.data, fulfilledPreorderIds],
  );

  const matchingPreorders = useMemo<PreorderRecord[]>(
    () =>
      findMatchingPreorders(
        {
          modelId: watchedModelId || null,
          modelName: watchedModelName || null,
          storage: watchedStorage || null,
          color: watchedColor || null,
        },
        waitingPreorders,
      ),
    [watchedModelId, watchedModelName, watchedStorage, watchedColor, waitingPreorders],
  );

  const activeMatchedPreorder = useMemo<PreorderRecord | null>(() => {
    if (matchingPreorders.length === 0) return null;
    if (selectedPreorderId) {
      const found = matchingPreorders.find((po) => String(po.id) === String(selectedPreorderId));
      if (found) return found;
    }
    return matchingPreorders[0];
  }, [matchingPreorders, selectedPreorderId]);

  useEffect(() => {
    if (matchingPreorders.length === 0) {
      if (selectedPreorderId !== null) setSelectedPreorderId(null);
      if (reserveForPreorder) setReserveForPreorder(false);
      return;
    }
    if (
      !selectedPreorderId ||
      !matchingPreorders.some((po) => String(po.id) === String(selectedPreorderId))
    ) {
      setSelectedPreorderId(String(matchingPreorders[0].id));
    }
  }, [matchingPreorders, reserveForPreorder, selectedPreorderId]);

  const marketBenchmark = useMemo(
    () =>
      canViewMarket
        ? findMarketBenchmarkForReceiving({
            modelName: watchedModelName,
            storage: watchedStorage,
            marketItems: marketPricesQuery.data?.items ?? [],
          })
        : null,
    [canViewMarket, watchedModelName, watchedStorage, marketPricesQuery.data?.items],
  );

  const focusScannerInput = useCallback(() => {
    window.setTimeout(() => {
      if (codeInputRef.current) {
        codeInputRef.current.focus();
      }
    }, 35);
  }, []);

  const applySmartPresetFromModelText = useCallback(
    (rawText: string) => {
      const inferred = inferReceivingPresetFromName(rawText, categories);
      if (!inferred) {
        setAutoModeReason(null);
        return;
      }
      setAutoModeReason(inferred.reasonLabel);
      const currentSerial = String(getValues('serialOrImei') ?? '').trim();
      const hasEnteredSerial =
        cleanImeiDigits(currentSerial).length >= 8 || currentSerial.length >= 6;

      if (!manualTrackingTouched && !hasEnteredSerial) {
        setValue('trackingType', inferred.trackingType, {
          shouldValidate: true,
          shouldDirty: true,
        });
        clearErrors('serialOrImei');
        if (inferred.trackingType !== 'quantity') {
          setValue('quantity', 1, { shouldValidate: true });
        }
      }

      const curCat = String(getValues('categoryId') ?? '').trim();
      if (
        (!curCat || curCat === ALL_CATEGORIES_VALUE) &&
        inferred.matchedCategoryId &&
        categoryIdSet.has(String(inferred.matchedCategoryId))
      ) {
        setValue('categoryId', String(inferred.matchedCategoryId), {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
    },
    [categories, categoryIdSet, clearErrors, getValues, manualTrackingTouched, setValue],
  );

  // Список моделей фильтруется по выбранной категории, но ВСЕГДА сохраняет текущую выбранную модель в data
  const filteredModelProducts = useMemo(() => {
    const activeCat = watchedCategoryId ? String(watchedCategoryId).trim() : '';
    const activeModel = watchedModelId ? String(watchedModelId).trim() : '';
    if (!activeCat || activeCat === ALL_CATEGORIES_VALUE) {
      return allProducts;
    }
    return allProducts.filter(
      (p) => String(p.categoryId) === activeCat || (activeModel && String(p.id) === activeModel),
    );
  }, [allProducts, watchedCategoryId, watchedModelId]);

  const modelSelectOptions = useMemo(
    () =>
      buildUniqueSelectOptions(
        filteredModelProducts,
        (p) => p.id,
        (p) => (p.price > 0 ? `${p.name} · ${formatMoney(p.price)}` : p.name),
      ),
    [filteredModelProducts],
  );
  const modelOptionSet = useMemo(
    () => new Set(modelSelectOptions.map((o) => o.value)),
    [modelSelectOptions],
  );

  const comboboxFilteredProducts = useMemo(() => {
    const q = watchedModelName.trim().toLowerCase();
    if (!q) {
      return filteredModelProducts.slice(0, 35);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const matched = filteredModelProducts.filter((p) => {
      const hay = `${p.name} ${p.brand ?? ''} ${p.model ?? ''} ${p.barcode ?? ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
    return matched.slice(0, 35);
  }, [filteredModelProducts, watchedModelName]);

  /**
   * Автозаполнение полей React Hook Form из карточки товара каталога + памяти последних приёмок.
   */
  const applyProductAutofill = useCallback(
    (
      product: CatalogProduct,
      opts?: {
        forcedTrackingType?: ReceivingTrackingType;
        overrideCategoryId?: string | null;
        overridePurchasePrice?: number | null;
        overrideRetailPrice?: number | null;
        overrideStorage?: string | null;
        overrideColor?: string | null;
        overrideCondition?: 'new' | 'used';
        overrideBattery?: number | null;
        preserveCode?: boolean;
      },
    ) => {
      const prodId = String(product.id);
      const modelMem = lookupQuickReceiveMemoryByModelId(prodId);

      const resolvedCatId =
        (opts?.overrideCategoryId && categoryIdSet.has(String(opts.overrideCategoryId))
          ? String(opts.overrideCategoryId)
          : '') ||
        (product.categoryId && categoryIdSet.has(String(product.categoryId))
          ? String(product.categoryId)
          : '') ||
        (modelMem?.categoryId && categoryIdSet.has(String(modelMem.categoryId))
          ? String(modelMem.categoryId)
          : '');

      setValue('modelId', String(prodId), { shouldValidate: true, shouldDirty: true, shouldTouch: true });
      setValue('modelName', product.name, { shouldValidate: true, shouldDirty: true, shouldTouch: true });
      if (resolvedCatId) {
        setValue('categoryId', String(resolvedCatId), { shouldValidate: true, shouldDirty: true, shouldTouch: true });
      }

      const currentCode = String(getValues('serialOrImei') ?? '').trim();
      const has15Digits = /^\d{15}$/.test(cleanImeiDigits(currentCode)) && /^[\d\s\-]+$/.test(currentCode);
      const nextTracking =
        opts?.forcedTrackingType ??
        (has15Digits && product.trackSerial ? 'imei' : inferTrackingType(product, categoryMap));

      setValue('trackingType', nextTracking, { shouldValidate: true, shouldDirty: true });
      if (nextTracking !== 'quantity') {
        setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
      } else if (!opts?.preserveCode) {
        setValue('serialOrImei', product.barcode || '', { shouldValidate: true });
      }

      const resolvedStorage =
        extractStorageFromText(opts?.overrideStorage) ||
        extractStorageFromText(product.memory) ||
        extractStorageFromText(product.name) ||
        extractStorageFromText(modelMem?.storage) ||
        '';
      if (resolvedStorage) {
        setValue('storage', resolvedStorage, { shouldValidate: true, shouldDirty: true });
      }

      const resolvedColor =
        opts?.overrideColor?.trim() ||
        product.color?.trim() ||
        extractColorFromText(product.name) ||
        modelMem?.color?.trim() ||
        '';
      if (resolvedColor) {
        setValue('color', resolvedColor, { shouldValidate: true, shouldDirty: true });
      }

      if (opts?.overrideCondition) {
        setValue('condition', opts.overrideCondition, { shouldValidate: true, shouldDirty: true });
      }
      if (opts?.overrideBattery !== undefined) {
        setValue('battery', opts.overrideBattery, { shouldValidate: true, shouldDirty: true });
      }

      const nextRetail =
        (opts?.overrideRetailPrice && opts.overrideRetailPrice > 0
          ? opts.overrideRetailPrice
          : null) ??
        (modelMem?.lastRetailPrice && modelMem.lastRetailPrice > 0
          ? modelMem.lastRetailPrice
          : null) ??
        (product.price > 0 ? product.price : null);

      if (nextRetail && nextRetail > 0) {
        setValue('retailPrice', nextRetail, { shouldValidate: true, shouldDirty: true });
      }

      if (showCost) {
        const nextPurchase =
          (opts?.overridePurchasePrice && opts.overridePurchasePrice > 0
            ? opts.overridePurchasePrice
            : null) ??
          (modelMem?.lastPurchasePrice && modelMem.lastPurchasePrice > 0
            ? modelMem.lastPurchasePrice
            : null) ??
          (product.cost != null && product.cost > 0 ? product.cost : null);

        if (nextPurchase && nextPurchase > 0) {
          setValue('purchasePrice', nextPurchase, { shouldValidate: true, shouldDirty: true });
        }
      }
    },
    [categoryIdSet, categoryMap, getValues, setValue, showCost],
  );

  const appliedPresetRef = useRef<string>('');
  const wasOpenedRef = useRef<boolean>(false);
  useEffect(() => {
    if (!opened) {
      wasOpenedRef.current = false;
      appliedPresetRef.current = '';
      return;
    }
    const justOpened = !wasOpenedRef.current;
    wasOpenedRef.current = true;
    const curWh = getValues('warehouseId');
    if (!curWh || !warehouseOptionSet.has(String(curWh))) {
      setValue('warehouseId', String(initialWh), { shouldValidate: true, shouldDirty: true, shouldTouch: true });
    }

    const presetKey = initialPreset?.product
      ? `prod:${initialPreset.product.id}:${initialPreset.suggestedPurchasePrice ?? ''}:${initialPreset.suggestedRetailPrice ?? ''}`
      : initialPreset?.modelQuery
        ? `q:${initialPreset.modelQuery}:${initialPreset.suggestedPurchasePrice ?? ''}:${initialPreset.suggestedRetailPrice ?? ''}`
        : '';

    if (presetKey && appliedPresetRef.current !== presetKey) {
      appliedPresetRef.current = presetKey;
      setManualTrackingTouched(false);

      if (initialPreset?.suggestedSupplierName) {
        const supQuery = initialPreset.suggestedSupplierName.trim().toLowerCase();
        const matchedSup = suppliers.find((s) => s.name.trim().toLowerCase() === supQuery);
        if (matchedSup) {
          setValue('supplierId', String(matchedSup.id), { shouldValidate: true, shouldDirty: true });
        } else {
          setValue('comment', `Поставщик: ${initialPreset.suggestedSupplierName.trim()}`, {
            shouldValidate: true,
            shouldDirty: true,
          });
        }
      }

      if (initialPreset?.product) {
        const inferred = inferReceivingPresetFromName(initialPreset.product.name, categories);
        const forcedMode: ReceivingTrackingType | undefined =
          !initialPreset.product.trackSerial || inferred?.trackingType === 'quantity'
            ? 'quantity'
            : inferred?.trackingType;
        applyProductAutofill(initialPreset.product, {
          forcedTrackingType: forcedMode,
          preserveCode: false,
          overridePurchasePrice: initialPreset.suggestedPurchasePrice ?? undefined,
          overrideRetailPrice: initialPreset.suggestedRetailPrice ?? undefined,
        });
        window.setTimeout(() => {
          if ((initialPreset.suggestedRetailPrice ?? initialPreset.product?.price ?? 0) <= 0) {
            retailInputRef.current?.focus();
          } else if (forcedMode === 'quantity') {
            retailInputRef.current?.focus();
          } else {
            codeInputRef.current?.focus();
          }
        }, 50);
        return;
      }

      if (initialPreset?.modelQuery) {
        const q = initialPreset.modelQuery.trim();
        setValue('modelId', '', { shouldValidate: true });
        setValue('modelName', q, { shouldValidate: true, shouldDirty: true });
        const extractedMem = extractStorageFromText(q);
        if (extractedMem) {
          setValue('storage', extractedMem, { shouldValidate: true, shouldDirty: true });
        }
        const extractedCol = extractColorFromText(q);
        if (extractedCol) {
          setValue('color', extractedCol, { shouldValidate: true, shouldDirty: true });
        }
        applySmartPresetFromModelText(q);
        if (showCost && initialPreset.suggestedPurchasePrice && initialPreset.suggestedPurchasePrice > 0) {
          setValue('purchasePrice', initialPreset.suggestedPurchasePrice, {
            shouldValidate: true,
            shouldDirty: true,
          });
        }
        if (initialPreset.suggestedRetailPrice && initialPreset.suggestedRetailPrice > 0) {
          setValue('retailPrice', initialPreset.suggestedRetailPrice, {
            shouldValidate: true,
            shouldDirty: true,
          });
        }
        window.setTimeout(() => {
          codeInputRef.current?.focus();
        }, 50);
        return;
      }
    }

    if (!presetKey && justOpened) {
      focusScannerInput();
    }
  }, [
    opened,
    initialWh,
    warehouseOptionSet,
    getValues,
    setValue,
    focusScannerInput,
    initialPreset,
    categories,
    suppliers,
    showCost,
    applyProductAutofill,
    applySmartPresetFromModelText,
  ]);


  /**
   * 3-уровневое распознавание IMEI / S/N:
   * Уровень 1 -> Своя база CRM (остатки и история продаж)
   * Уровень 2 -> Самообучаемая память `stock_quick_receive_memory` в localStorage
   * Уровень 3 -> Встроенный словарь `tacDatabase.ts` + нечёткий поиск `fuse.js`
   */
  const runThreeLevelAutofill = useCallback(
    (rawCode: string, mode: ReceivingTrackingType): boolean => {
      if (mode === 'imei') {
        const digits = cleanImeiDigits(rawCode);
        if (digits.length !== 15) {
          setDetectionStatus(null);
          return false;
        }

        // Уровень 1: Своя база CRM (история / остатки)
        const historyRow = crmHistoryByImei.get(digits);
        if (historyRow) {
          const alreadyActive = activeCodeSet.has(digits);
          const matchedProd = productById.get(String(historyRow.productId));
          if (matchedProd) {
            applyProductAutofill(matchedProd, {
              forcedTrackingType: 'imei',
              overrideCategoryId: historyRow.categoryId || matchedProd.categoryId,
              overrideRetailPrice: historyRow.price > 0 ? historyRow.price : matchedProd.price,
              overridePurchasePrice:
                showCost && historyRow.cost != null && historyRow.cost > 0
                  ? historyRow.cost
                  : undefined,
              overrideStorage:
                historyRow.memory || extractStorageFromText(historyRow.model) || undefined,
              overrideColor:
                historyRow.color || extractColorFromText(historyRow.model) || undefined,
              overrideCondition: alreadyActive ? historyRow.conditionKind : 'used',
              overrideBattery:
                historyRow.batteryHealth ??
                (historyRow.conditionKind === 'used' ? 90 : null),
              preserveCode: true,
            });
          } else {
            setValue('modelName', historyRow.model, { shouldValidate: true, shouldDirty: true });
            if (historyRow.categoryId && categoryIdSet.has(String(historyRow.categoryId))) {
              setValue('categoryId', String(historyRow.categoryId), {
                shouldValidate: true,
                shouldDirty: true,
              });
            }
            if (historyRow.price > 0) {
              setValue('retailPrice', historyRow.price, {
                shouldValidate: true,
                shouldDirty: true,
              });
            }
          }
          setDetectionStatus({
            kind: 'crm_history',
            label: historyRow.model,
            alreadyInStock: alreadyActive,
          });
          return Boolean(matchedProd || historyRow.model);
        }

        // Уровень 2: Самообучаемый кэш магазина (`crm_learned_tac_map_v1` / `stock_quick_receive_memory`) и расширенная база `tacDatabase.json`
        const tac = extractTacFromImei(digits) ?? '';
        const learnedOrExpanded = lookupDeviceByCode(digits, allProducts, categories);
        if (learnedOrExpanded && learnedOrExpanded.source === 'learned_tac' && learnedOrExpanded.matchedProduct) {
          applyProductAutofill(learnedOrExpanded.matchedProduct, {
            forcedTrackingType: 'imei',
            overrideCategoryId: learnedOrExpanded.categoryId ?? undefined,
            overridePurchasePrice: learnedOrExpanded.purchasePrice ?? undefined,
            overrideRetailPrice: learnedOrExpanded.retailPrice ?? undefined,
            overrideStorage: learnedOrExpanded.storage || undefined,
            overrideColor: learnedOrExpanded.color || undefined,
            preserveCode: true,
          });
          setDetectionStatus({
            kind: 'memory_tac',
            tac,
            label: learnedOrExpanded.matchedProduct.name,
          });
          return true;
        }
        const quickMem = lookupQuickReceiveMemoryByTac(digits);
        if (quickMem) {
          const memProd = quickMem.modelId ? productById.get(String(quickMem.modelId)) : undefined;
          if (memProd) {
            applyProductAutofill(memProd, {
              forcedTrackingType: 'imei',
              overrideCategoryId: quickMem.categoryId || memProd.categoryId,
              overridePurchasePrice: quickMem.lastPurchasePrice,
              overrideRetailPrice: quickMem.lastRetailPrice,
              overrideStorage: quickMem.storage,
              overrideColor: quickMem.color,
              preserveCode: true,
            });
            setDetectionStatus({
              kind: 'memory_tac',
              tac,
              label: memProd.name,
            });
            return true;
          }
        }

        // Уровень 3: Словарь TAC (`tacDatabase.ts`) + нечёткий поиск `fuse.js` по каталогу CRM
        const tacHit = lookupTacModel(digits);
        if (tacHit) {
          const catalogMatch = findCatalogProductForTac(tacHit, allProducts);
          if (catalogMatch) {
            applyProductAutofill(catalogMatch, {
              forcedTrackingType: 'imei',
              overrideCategoryId: tacHit.customCategoryId || catalogMatch.categoryId,
              overridePurchasePrice: tacHit.lastPurchasePrice,
              overrideRetailPrice: tacHit.lastRetailPrice,
              overrideStorage: tacHit.storage,
              overrideColor: tacHit.color,
              preserveCode: true,
            });
            setDetectionStatus({
              kind: tacHit.source === 'custom' ? 'memory_tac' : 'builtin_tac',
              tac: tacHit.tac,
              label: catalogMatch.name,
            });
            return true;
          }

          const suggestedName = formatSuggestedTacProductName(tacHit);
          setDetectionStatus({
            kind: 'unmatched',
            tac: tacHit.tac,
            suggestedName,
            message: `По TAC ${tacHit.tac} распознан «${suggestedName}», но карточки ещё нет в каталоге`,
          });
          return false;
        }

        // 15-значный IMEI не найден ни на одном уровне -> показываем кнопку "+ Создать модель"
        setDetectionStatus({
          kind: 'unmatched',
          tac,
          suggestedName: '',
          message: `Новый TAC ${tac} — выберите модель вручную или создайте карточку`,
        });
        return false;
      }

      if (mode === 'serial') {
        const normSerial = normalizeTrackingCode(rawCode);
        if (normSerial.length < 6) {
          setDetectionStatus(null);
          return false;
        }

        const historyRow = crmHistoryBySerial.get(normSerial);
        if (historyRow) {
          const alreadyActive = activeCodeSet.has(normSerial);
          const matchedProd = productById.get(String(historyRow.productId));
          if (matchedProd) {
            applyProductAutofill(matchedProd, {
              forcedTrackingType: 'serial',
              overrideCategoryId: historyRow.categoryId || matchedProd.categoryId,
              overrideRetailPrice: historyRow.price > 0 ? historyRow.price : matchedProd.price,
              overridePurchasePrice:
                showCost && historyRow.cost != null && historyRow.cost > 0
                  ? historyRow.cost
                  : undefined,
              overrideStorage:
                historyRow.memory || extractStorageFromText(historyRow.model) || undefined,
              overrideColor:
                historyRow.color || extractColorFromText(historyRow.model) || undefined,
              overrideCondition: alreadyActive ? historyRow.conditionKind : 'used',
              preserveCode: true,
            });
          }
          setDetectionStatus({
            kind: 'crm_history',
            label: historyRow.model,
            alreadyInStock: alreadyActive,
          });
          return true;
        }

        if (!getValues('modelId')) {
          setDetectionStatus({
            kind: 'unmatched',
            suggestedName: '',
            message: 'S/N считан — выберите модель или создайте новую',
          });
        }
      }

      return false;
    },
    [
      activeCodeSet,
      allProducts,
      applyProductAutofill,
      categories,
      categoryIdSet,
      crmHistoryByImei,
      crmHistoryBySerial,
      getValues,
      productById,
      setValue,
      showCost,
    ],
  );

  const processBatchQueueScan = useCallback(
    (rawCandidate: string): boolean => {
      const result = addScannedCodeToBatchQueue({
        rawCode: rawCandidate,
        currentQueue: batchQueue,
        activeCodes: activeCodeSet,
        existingRows,
        idGenerator: generateUuid,
      });

      if (!result.ok) {
        playScanError();
        triggerScanErrorFlash();
        notifications.show({
          color: 'red',
          title:
            result.reason === 'duplicate_in_queue' || result.reason === 'duplicate_in_stock'
              ? 'Дубликат заблокирован'
              : 'Ошибка сканирования кода',
          message: result.message,
        });
        setValue('serialOrImei', '', { shouldValidate: false });
        clearErrors('serialOrImei');
        focusScannerInput();
        return false;
      }

      if (result.sound === 'warning') {
        playScanWarning();
      } else {
        playScanSuccess();
      }

      setBatchQueue(result.nextQueue);
      setValue('serialOrImei', '', { shouldValidate: false });
      clearErrors('serialOrImei');
      focusScannerInput();
      return true;
    },
    [
      activeCodeSet,
      batchQueue,
      clearErrors,
      existingRows,
      focusScannerInput,
      setValue,
      triggerScanErrorFlash,
    ],
  );

  /**
   * Единый обработчик сканирования от USB/Bluetooth-сканера и камеры телефона.
   */
  const handleExternalScan = useCallback(
    (rawScanned: string) => {
      const classified = classifySmartCode(rawScanned);
      if (!classified.value || classified.type === 'unknown') {
        // Fallback: проверим точное совпадение с нестандартным штрихкодом аксессуара в каталоге
        const cleanedFallback = String(rawScanned ?? '').trim();
        const directBarcodeHit = cleanedFallback
          ? allProducts.find(
              (p) => p.barcode && p.barcode.trim().toLowerCase() === cleanedFallback.toLowerCase(),
            )
          : undefined;
        if (!directBarcodeHit) {
          playScanError();
          triggerScanErrorFlash();
          notifications.show({
            color: 'red',
            title: 'Код не распознан',
            message: 'Ожидается EAN-13 / Part Number (MPN) коробки, 15-значный IMEI или S/N',
          });
          return;
        }
        playScanSuccess();
        applyProductAutofill(directBarcodeHit, { forcedTrackingType: 'quantity', preserveCode: false });
        setDetectionStatus({ kind: 'barcode', label: directBarcodeHit.name });
        return;
      }

      clearErrors('serialOrImei');
      setSmartBoxInput('');

      // === СКАН №1: Коробка устройства или аксессуар (EAN-13 / UPC-A или Apple/Samsung MPN) ===
      if (classified.type === 'ean' || classified.type === 'mpn') {
        const match = lookupDeviceByCode(classified, allProducts, categories);

        // Если включена Поточная приёмка, модель партии уже закреплена, а код с дефисом не найден в базе MPN — принимаем его как серийный номер S/N в очередь!
        if (
          batchStreamMode &&
          classified.type === 'mpn' &&
          !match &&
          Boolean(String(getValues('modelName') ?? '').trim())
        ) {
          processBatchQueueScan(rawScanned);
          return;
        }

        playScanSuccess();

        if (match) {
          // Если это несерийный аксессуар (например, адаптер 20W или чехол по EAN) — заполняем количественный режим
          const nonSerialProd = match.matchedProduct;
          if (nonSerialProd && !nonSerialProd.trackSerial) {
            const currentModelId = String(getValues('modelId') ?? '');
            const matchedId = String(nonSerialProd.id);
            setValue('trackingType', 'quantity', { shouldValidate: true, shouldDirty: true });
            setValue('serialOrImei', classified.value, { shouldValidate: true });
            if (currentModelId === matchedId && getValues('trackingType') === 'quantity') {
              const nextQty = Math.max(1, Number(getValues('quantity')) || 1) + 1;
              setValue('quantity', nextQty, { shouldValidate: true, shouldDirty: true });
              setDetectionStatus({
                kind: 'barcode',
                label: `${nonSerialProd.name} (${nextQty} шт.)`,
              });
            } else {
              applyProductAutofill(nonSerialProd, {
                forcedTrackingType: 'quantity',
                overrideCategoryId: match.categoryId ?? undefined,
                overrideRetailPrice: match.retailPrice ?? undefined,
                overridePurchasePrice: match.purchasePrice ?? undefined,
                preserveCode: true,
              });
              setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
              setDetectionStatus({
                kind: 'barcode',
                label: nonSerialProd.name,
              });
            }
            setScannedBoxState((prev) => ({
              ean: classified.type === 'ean' ? classified.value : prev?.ean,
              mpn: classified.type === 'mpn' ? classified.value : prev?.mpn,
              codeValue: classified.value,
              codeType: classified.type as 'ean' | 'mpn',
              matched: true,
              summaryText: nonSerialProd.name,
            }));
            return;
          }

          // Серийное устройство («2 скана»): Скан №1 автозаполняет Категорию, Модель String(id), Память, Цвет и Цену!
          const inferredPreset = inferReceivingPresetFromName(match.modelName, categories);
          const targetTracking: ReceivingTrackingType =
            inferredPreset?.trackingType === 'serial' ? 'serial' : 'imei';

          if (match.matchedProduct) {
            applyProductAutofill(match.matchedProduct, {
              forcedTrackingType: targetTracking,
              overrideCategoryId: match.categoryId ?? undefined,
              overrideStorage: match.storage || undefined,
              overrideColor: match.color || undefined,
              overrideRetailPrice: match.retailPrice ?? undefined,
              overridePurchasePrice: match.purchasePrice ?? undefined,
              preserveCode: true,
            });
          } else {
            setValue('modelId', '', { shouldValidate: false });
            setValue('modelName', match.modelName, {
              shouldValidate: true,
              shouldDirty: true,
              shouldTouch: true,
            });
            if (match.categoryId && categoryIdSet.has(String(match.categoryId))) {
              setValue('categoryId', String(match.categoryId), {
                shouldValidate: true,
                shouldDirty: true,
                shouldTouch: true,
              });
            }
            setValue('trackingType', targetTracking, { shouldValidate: true, shouldDirty: true });
            setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
            if (match.storage) {
              setValue('storage', match.storage, { shouldValidate: true, shouldDirty: true });
            }
            if (match.color) {
              setValue('color', match.color, { shouldValidate: true, shouldDirty: true });
            }
            if (match.retailPrice && match.retailPrice > 0) {
              setValue('retailPrice', match.retailPrice, { shouldValidate: true, shouldDirty: true });
            }
            if (showCost && match.purchasePrice && match.purchasePrice > 0) {
              setValue('purchasePrice', match.purchasePrice, { shouldValidate: true, shouldDirty: true });
            }
          }

          const titleParts = [match.modelName];
          if (match.storage && !match.modelName.toLowerCase().includes(match.storage.toLowerCase())) {
            titleParts.push(match.storage);
          }
          if (match.color && !match.modelName.toLowerCase().includes(match.color.toLowerCase())) {
            titleParts.push(match.color);
          }
          const summaryLabel = titleParts.join(' ').trim();

          setScannedBoxState((prev) => ({
            ean: classified.type === 'ean' ? classified.value : prev?.ean,
            mpn: classified.type === 'mpn' ? classified.value : prev?.mpn,
            codeValue: classified.value,
            codeType: classified.type as 'ean' | 'mpn',
            matched: true,
            summaryText: summaryLabel,
          }));
          focusScannerInput();
          return;
        }

        // Новый незнакомый EAN / MPN — сохраняем код для автообучения при сохранении приёмки
        setScannedBoxState((prev) => ({
          ean: classified.type === 'ean' ? classified.value : prev?.ean,
          mpn: classified.type === 'mpn' ? classified.value : prev?.mpn,
          codeValue: classified.value,
          codeType: classified.type as 'ean' | 'mpn',
          matched: false,
          summaryText: classified.value,
        }));
        if (!String(getValues('modelName') ?? '').trim()) {
          window.setTimeout(() => {
            modelSelectRef.current?.focus();
          }, 30);
        } else {
          focusScannerInput();
        }
        return;
      }

      // === СКАН №2 (или единственный скан Б/У): 15-значный IMEI ===
      if (classified.type === 'imei') {
        if (batchStreamMode) {
          const hasLockedModel =
            Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim());
          if (!hasLockedModel) {
            runThreeLevelAutofill(classified.value, 'imei');
          }
          processBatchQueueScan(classified.value);
          return;
        }

        const isDup = activeCodeSet.has(classified.value) || queuedCodeSet.has(classified.value);
        if (isDup) {
          playScanError();
          triggerScanErrorFlash();
        } else if (!classified.luhnValid) {
          playScanWarning();
        } else {
          playScanSuccess();
        }
        setValue('trackingType', 'imei', { shouldValidate: true, shouldDirty: true });
        setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
        setValue('serialOrImei', classified.value, { shouldValidate: true, shouldDirty: true });

        // Если модель ещё не заполнена Сканом №1 (например, Б/У без коробки) — автозаполняем по TAC
        const alreadyHasModel =
          Boolean(scannedBoxState?.matched) &&
          (Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim()));
        if (!alreadyHasModel) {
          runThreeLevelAutofill(classified.value, 'imei');
        }
        focusScannerInput();
        return;
      }

      // === СКАН №2 (или единственный скан): Серийный номер S/N ===
      if (classified.type === 'serial') {
        if (batchStreamMode) {
          const hasLockedModel =
            Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim());
          if (!hasLockedModel) {
            runThreeLevelAutofill(classified.value, 'serial');
          }
          processBatchQueueScan(classified.value);
          return;
        }

        const isDup = activeCodeSet.has(classified.value) || queuedCodeSet.has(classified.value);
        if (isDup) {
          playScanError();
          triggerScanErrorFlash();
        } else {
          playScanSuccess();
        }
        setValue('trackingType', 'serial', { shouldValidate: true, shouldDirty: true });
        setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
        setValue('serialOrImei', classified.value, { shouldValidate: true, shouldDirty: true });

        const alreadyHasModel =
          Boolean(scannedBoxState?.matched) &&
          (Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim()));
        if (!alreadyHasModel) {
          runThreeLevelAutofill(classified.value, 'serial');
        }
        focusScannerInput();
      }
    },
    [
      activeCodeSet,
      allProducts,
      applyProductAutofill,
      batchStreamMode,
      categories,
      categoryIdSet,
      clearErrors,
      focusScannerInput,
      getValues,
      processBatchQueueScan,
      queuedCodeSet,
      runThreeLevelAutofill,
      scannedBoxState,
      setValue,
      showCost,
      triggerScanErrorFlash,
    ],
  );

  // Глобальный перехват USB / Bluetooth сканера (активен без клика в поле IMEI!)
  useBarcodeScanner({
    enabled: opened && !createModalState.opened && !cameraOpened,
    onScan: handleExternalScan,
  });

  const handleStorageChipClick = (chipVal: string) => {
    const nextStorage = watchedStorage === chipVal ? '' : chipVal;
    setValue('storage', nextStorage, { shouldValidate: true, shouldDirty: true });

    if (nextStorage && watchedModelId) {
      const currentProd = productById.get(String(watchedModelId)) ?? null;
      const sibling = findSiblingProductForStorage(currentProd, nextStorage, allProducts);
      if (sibling && String(sibling.id) !== String(watchedModelId)) {
        applyProductAutofill(sibling, {
          forcedTrackingType: watchedTrackingType,
          overrideStorage: nextStorage,
          preserveCode: true,
        });
      }
    }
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

  const buildLinePayload = (parsed: QuickReceiveParsedValues): ReceiveStockLineInput => {
    const selectedProd = parsed.modelId ? productById.get(String(parsed.modelId)) : undefined;
    const resolvedProductId = selectedProd ? String(selectedProd.id) : null;
    const resolvedCategoryId =
      (parsed.categoryId && categoryIdSet.has(String(parsed.categoryId))
        ? String(parsed.categoryId)
        : null) ||
      (selectedProd?.categoryId ? String(selectedProd.categoryId) : null);

    const photoPaths = uploadedPhotos.map((p) => p.storagePath);
    const cleanCode =
      parsed.trackingType === 'imei'
        ? cleanImeiDigits(parsed.serialOrImei)
        : normalizeTrackingCode(parsed.serialOrImei);

    return {
      modelName: parsed.modelName.trim(),
      productId: resolvedProductId,
      categoryId: resolvedCategoryId,
      trackingType: parsed.trackingType,
      serialOrImei: cleanCode,
      quantity: parsed.trackingType === 'quantity' ? parsed.quantity : 1,
      imei: parsed.trackingType === 'imei' ? cleanCode : '',
      condition: parsed.condition,
      batteryHealth: parsed.condition === 'used' ? parsed.battery : null,
      storage: parsed.storage?.trim() || undefined,
      color: parsed.color?.trim() || undefined,
      note: parsed.notes?.trim() || undefined,
      purchasePrice:
        showCost || parsed.condition === 'used' || parsed.sourceKind === 'buyout'
          ? parsed.purchasePrice
          : 0,
      retailPrice: parsed.retailPrice,
      photoPaths: parsed.condition === 'used' ? photoPaths : [],
    };
  };

  const persistLearnedMemoryForLine = (
    line: ReceiveStockLineInput,
    boxCodes?: { ean?: string; mpn?: string },
  ) => {
    const resolvedStorage = line.storage ?? extractStorageFromText(line.modelName);
    const resolvedColor = line.color ?? extractColorFromText(line.modelName);

    // Новое автообучение магазина (crm_learned_ean_map_v1 + crm_learned_tac_map_v1)
    learnDeviceFromReceipt({
      ean: boxCodes?.ean ?? (line.trackingType === 'quantity' && /^\d{12,13}$/.test(line.serialOrImei) ? line.serialOrImei : undefined),
      mpn: boxCodes?.mpn,
      imei: line.trackingType === 'imei' ? line.serialOrImei : undefined,
      modelId: line.productId,
      modelName: line.modelName,
      categoryId: line.categoryId,
      storage: resolvedStorage,
      color: resolvedColor,
      retailPrice: line.retailPrice,
      purchasePrice: showCost ? line.purchasePrice : undefined,
    });

    if (!line.productId) return;
    saveQuickReceiveMemory({
      imei: line.trackingType === 'imei' ? line.serialOrImei : null,
      modelId: line.productId,
      modelName: line.modelName,
      categoryId: line.categoryId ?? '',
      lastPurchasePrice: showCost ? line.purchasePrice : undefined,
      lastRetailPrice: line.retailPrice,
      storage: resolvedStorage,
      color: resolvedColor,
    });
  };

  const buildAutoPrintStockRows = (
    warehouseId: string,
    docNum: string,
    acceptedLines: ReceiveStockLineInput[],
  ): StockRow[] => {
    const whObj = warehouses.find((w) => String(w.id) === String(warehouseId));
    const whName = whObj?.name || 'Склад';
    const pointId = whObj?.pointId ? String(whObj.pointId) : null;
    const pointName = whObj?.pointName || whObj?.name || 'iCase';
    const nowIso = new Date().toISOString();

    return acceptedLines.map((line, index) => {
      const prod = line.productId ? productById.get(String(line.productId)) : undefined;
      const catName =
        (line.categoryId ? categoryMap.get(String(line.categoryId))?.name : '') || '';
      const isSerialized = line.trackingType !== 'quantity';
      const cleanCode = (line.serialOrImei || line.imei || '').trim();
      const isImei15 = line.trackingType === 'imei' && /^\d{15}$/.test(cleanCode);
      const memory = line.storage || prod?.memory || extractStorageFromText(line.modelName) || '';
      const color = line.color || prod?.color || extractColorFromText(line.modelName) || '';

      return {
        rowId: `received-${docNum}-${index}-${generateUuid()}`,
        isSerialized,
        unitId: null,
        productId: String(line.productId ?? ''),
        model: line.modelName,
        sku: prod?.barcode || '',
        barcode: prod?.barcode || (line.trackingType === 'quantity' ? cleanCode : ''),
        imei: isImei15 ? cleanCode : '',
        serialNo: isSerialized && !isImei15 ? cleanCode : '',
        codeDisplay: cleanCode,
        conditionKind: line.condition,
        conditionLabel: line.condition === 'used' ? 'Б/У' : 'Новый',
        rawCondition: line.condition === 'used' ? 'Б/У • Проверено' : 'Новый',
        batteryHealth: line.condition === 'used' ? (line.batteryHealth ?? null) : null,
        status: 'in_stock',
        warehouseId: String(warehouseId),
        warehouseName: whName,
        pointId,
        pointName,
        categoryId: String(line.categoryId ?? ''),
        categoryName: catName,
        cost: showCost ? line.purchasePrice : null,
        price: line.retailPrice,
        qty: isSerialized ? 1 : Math.max(1, line.quantity),
        note: line.note || '',
        kit: line.note || '',
        diagnostics: '',
        photoPaths: line.photoPaths ?? [],
        originRef: docNum,
        lastRef: docNum,
        createdAt: nowIso,
        brand: prod?.brand || '',
        memory,
        color,
      };
    });
  };

  const fulfillPreorderReservationAfterReceive = async (
    preorder: PreorderRecord,
    acceptedLines: ReceiveStockLineInput[],
    storeLabelRaw: string,
  ) => {
    const firstAccepted = acceptedLines[0];
    if (!firstAccepted) return;

    const cleanCode = (firstAccepted.serialOrImei || firstAccepted.imei || '').trim();
    let resolvedUnitId: string | null = null;
    let resolvedProductId = String(firstAccepted.productId || preorder.productId || '');

    if (cleanCode && firstAccepted.trackingType !== 'quantity') {
      try {
        const filterExpr =
          firstAccepted.trackingType === 'imei'
            ? `imei.eq.${cleanImeiDigits(cleanCode)}`
            : `serial_no.eq.${cleanCode.toUpperCase()}`;
        const { data: unitRow } = await supabase
          .from('units')
          .select('id,product_id,status')
          .or(filterExpr)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (unitRow && typeof unitRow === 'object') {
          const u = unitRow as { id?: string; product_id?: string; status?: string };
          if (u.id) resolvedUnitId = String(u.id);
          if (u.product_id) resolvedProductId = String(u.product_id);
        }
      } catch {
        // Офлайн / mock fallback: резерв всё равно сохраняется по коду и модели
      }
    }

    const rowKey = resolvedUnitId || cleanCode || `po-${preorder.id}-${Date.now()}`;
    const expiresAt = computeReservationExpiryIso('3d');
    const reserveComment = `Предзаказ ${preorder.num ? `№${preorder.num}` : ''}`.trim();

    saveStockReservation({
      rowId: rowKey,
      unitId: resolvedUnitId,
      productId: resolvedProductId,
      imei: cleanCode || undefined,
      model: firstAccepted.modelName,
      customerName: preorder.customerName,
      customerPhone: preorder.customerPhoneDisplay !== '—' ? preorder.customerPhoneDisplay : preorder.customerPhone,
      reservedAt: new Date().toISOString(),
      expiresAt,
      durationPreset: '3d',
      comment: reserveComment,
      staffName: staff.fullName,
    });

    if (resolvedUnitId) {
      try {
        await setUnitStatusMutation.mutateAsync({
          unitId: resolvedUnitId,
          status: 'reserved',
          note: `${reserveComment}: ${preorder.customerName}`,
        });
      } catch {
        // Статус резерва в локальном реестре уже сохранён
      }
    }

    try {
      await togglePreorderReadyMutation.mutateAsync({
        preorder,
        ready: true,
      });
    } catch {
      // Игнорируем сетевой сбой RPC, если предзаказ уже был переведён триггером БД
    }

    setFulfilledPreorderIds((prev) => {
      const next = new Set(prev);
      next.add(String(preorder.id));
      return next;
    });
    setReserveForPreorder(false);

    const readyMessage = buildPreorderReadyClientMessage({
      clientName: preorder.customerName,
      modelName: preorder.displayModelName || firstAccepted.modelName,
      storeName: resolvedCurrentStore?.name || storeLabelRaw,
    });
    const waUrl = buildWhatsAppLink(preorder.customerPhone, readyMessage);
    const tgUrl = buildTelegramPhoneLink(preorder.customerPhone);

    notifications.show({
      color: 'teal',
      autoClose: 15000,
      title: `Отложено в резерв по предзаказу ${preorder.num ? `№${preorder.num}` : ''}`.trim(),
      message: (
        <Stack gap={8} mt={4}>
          <Text size="xs">
            Клиент <b>{preorder.customerName}</b> · статус переведён в «Готов к выдаче».
          </Text>
          <Group gap={6} wrap="wrap">
            {waUrl && (
              <Button
                component="a"
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                size="compact-xs"
                color="teal"
                variant="filled"
                leftSection={<MessageCircle size={13} />}
              >
                Написать в WhatsApp
              </Button>
            )}
            {tgUrl && (
              <Button
                component="a"
                href={tgUrl}
                target="_blank"
                rel="noopener noreferrer"
                size="compact-xs"
                color="blue"
                variant="light"
                leftSection={<Send size={13} />}
                onClick={() => {
                  void copyTextToClipboardSafe(readyMessage);
                }}
              >
                Написать в Telegram
              </Button>
            )}
          </Group>
        </Stack>
      ),
    });
  };

  const finalizeAcceptedLines = (
    warehouseId: string,
    docNum: string,
    acceptedLines: ReceiveStockLineInput[],
    options?: { keepBatchLock?: boolean },
  ) => {
    if (acceptedLines.length === 0) return;

    for (const line of acceptedLines) {
      persistLearnedMemoryForLine(line, {
        ean: scannedBoxState?.ean,
        mpn: scannedBoxState?.mpn,
      });
    }

    onReceived?.({
      warehouseId: String(warehouseId),
      conditions: Array.from(new Set(acceptedLines.map((l) => l.condition))),
      categoryIds: Array.from(
        new Set(acceptedLines.map((l) => String(l.categoryId ?? '').trim()).filter(Boolean)),
      ),
    });

    const whObj = warehouses.find((w) => String(w.id) === String(warehouseId));
    const storeName = whObj?.pointName || whObj?.name || 'iCase';

    const newAcceptedEntries: SessionAcceptedEntry[] = acceptedLines.map((line) => ({
      id: generateUuid(),
      docNum,
      storeName,
      modelName: line.modelName,
      trackingType: line.trackingType,
      serialOrImei: line.serialOrImei,
      quantity: line.trackingType === 'quantity' ? line.quantity : 1,
      condition: line.condition,
      batteryHealth: line.batteryHealth ?? null,
      storage: line.storage ?? '',
      purchasePrice: line.purchasePrice,
      retailPrice: line.retailPrice,
      acceptedAt: new Date().toISOString(),
    }));

    setSessionAccepted((prev) => [...newAcceptedEntries, ...prev]);
    setSessionAcceptedCodes((prev) => [
      ...prev,
      ...acceptedLines
        .filter((l) => l.trackingType !== 'quantity' && l.serialOrImei)
        .map((l) => l.serialOrImei),
    ]);

    const firstLine = acceptedLines[0];
    const totalAcceptedNow = acceptedLines.reduce(
      (sum, l) => sum + (l.trackingType === 'quantity' ? l.quantity : 1),
      0,
    );

    notifications.show({
      color: 'teal',
      title:
        acceptedLines.length === 1
          ? `Принято: ${firstLine.modelName}`
          : `Приход №${docNum}: принято ${totalAcceptedNow} шт.`,
      message:
        acceptedLines.length === 1
          ? `Док. №${docNum}${firstLine.serialOrImei ? ` · ${firstLine.serialOrImei}` : ` · ${firstLine.quantity} шт.`}`
          : `Склад «${storeName}» · позиций: ${acceptedLines.length}`,
    });

    if (reserveForPreorder && activeMatchedPreorder) {
      void fulfillPreorderReservationAfterReceive(
        activeMatchedPreorder,
        acceptedLines,
        storeName,
      );
    }

    // Сбрасываем ТОЛЬКО код IMEI/S/N, фото и заметку — точка, модель, категория, чипсы и цены закреплены!
    setValue('serialOrImei', '', { shouldValidate: false });
    setValue('notes', '', { shouldValidate: false });
    if (firstLine.trackingType === 'quantity') {
      setValue('quantity', 1, { shouldValidate: false });
    }
    clearErrors('serialOrImei');
    if (!options?.keepBatchLock) {
      setDetectionStatus(null);
      setScannedBoxState(null);
      setSmartBoxInput('');
      setManualTrackingTouched(false);
      setAutoModeReason(null);
    }
    setUploadedPhotos([]);
    setUsedInspectionState(createInitialInspectionState());
    setUsedInspectionShowWarning(false);
    setUsedInspectionOverride(false);

    // Авто-печать ценников pdfme строго на только что принятые позиции
    if (autoPrintEnabled) {
      const printRows = buildAutoPrintStockRows(warehouseId, docNum, acceptedLines);
      if (printRows.length === 1) {
        setAutoPrintBatchRows([]);
        setAutoPrintSingleRows(printRows);
      } else if (printRows.length > 1) {
        setAutoPrintSingleRows([]);
        setAutoPrintBatchRows(printRows);
      }
    } else {
      focusScannerInput();
    }
  };

  const postLinesToBackend = async (
    warehouseId: string,
    sourceKind: 'purchase' | 'buyout',
    supplierId: string | null,
    comment: string,
    linesToPost: ReceiveStockLineInput[],
  ) => {
    if (receiveMutation.isPending || linesToPost.length === 0) return;
    if (!online) {
      notifications.show({
        color: 'orange',
        title: 'Нет подключения к интернету',
        message: 'Проведение приёмки временно недоступно в офлайн-режиме.',
      });
      return;
    }

    const photoPaths = uploadedPhotos.map((p) => p.storagePath);
    const res = await receiveMutation.mutateAsync({
      requestId: generateUuid(),
      warehouseId,
      sourceKind,
      supplierId,
      comment,
      uploadedPhotoPaths: photoPaths,
      lines: linesToPost,
    });

    finalizeAcceptedLines(warehouseId, res.docNum, linesToPost);
  };

  const handleSaveBatchStream = async () => {
    if (receiveMutation.isPending || batchSaveProgress !== null || batchQueue.length === 0) return;
    if (!online) {
      notifications.show({
        color: 'orange',
        title: 'Нет подключения к интернету',
        message: 'Проведение партии временно недоступно в офлайн-режиме.',
      });
      return;
    }

    const warehouseId = String(getValues('warehouseId') ?? '').trim();
    const modelName = String(getValues('modelName') ?? '').trim();
    const retailPrice = Number(getValues('retailPrice')) || 0;
    const condition = (getValues('condition') ?? 'new') as 'new' | 'used';
    const currentSourceKind = ((getValues('sourceKind') as 'purchase' | 'buyout') || 'purchase');
    const purchasePrice =
      showCost || condition === 'used' || currentSourceKind === 'buyout'
        ? Math.max(0, Number(getValues('purchasePrice')) || 0)
        : 0;
    const rawBattery = getValues('battery');
    const batteryHealth =
      condition === 'used' && rawBattery !== null && rawBattery !== undefined && rawBattery !== ''
        ? Number(rawBattery)
        : null;

    if (!warehouseId) {
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Выберите точку приёмки',
        message: 'Укажите точку / склад перед приёмкой партии',
      });
      return;
    }
    if (modelName.length < 2) {
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Укажите модель партии',
        message: 'Выберите модель или отсканируйте штрихкод коробки (Скан 1)',
      });
      modelSelectRef.current?.focus();
      return;
    }
    if (retailPrice <= 0) {
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Укажите цену продажи',
        message: 'Розничная цена партии должна быть больше 0 ₽',
      });
      retailInputRef.current?.focus();
      return;
    }

    if (condition === 'used') {
      const inspectionCheck = getInspectionValidation(usedInspectionState);
      if (inspectionCheck.hasCriticalWarning && !usedInspectionOverride) {
        setUsedInspectionOpen(true);
        setUsedInspectionShowWarning(true);
        playScanError();
        notifications.show({
          color: 'red',
          title: 'Проверьте чек-лист Б/У (FMI Off)',
          message: inspectionCheck.warningMessage,
        });
        return;
      }
    }

    const modelIdVal = String(getValues('modelId') ?? '').trim();
    const selectedProd = modelIdVal ? productById.get(modelIdVal) : undefined;
    const resolvedProductId = selectedProd ? String(selectedProd.id) : null;
    const rawCat = String(getValues('categoryId') ?? '').trim();
    const resolvedCategoryId =
      (rawCat && categoryIdSet.has(rawCat) ? rawCat : null) ||
      (selectedProd?.categoryId ? String(selectedProd.categoryId) : null);
    const storageVal = String(getValues('storage') ?? '').trim() || undefined;
    const colorVal = String(getValues('color') ?? '').trim() || undefined;
    const noteVal = String(getValues('notes') ?? '').trim() || undefined;
    const sourceKind = ((getValues('sourceKind') as 'purchase' | 'buyout') || 'purchase');
    const supplierId = String(getValues('supplierId') ?? '').trim() || null;
    const comment = String(getValues('comment') ?? '').trim();
    const photoPaths = condition === 'used' ? uploadedPhotos.map((p) => p.storagePath) : [];

    const queueSnapshot = [...batchQueue];
    const lineForQueueItem = (item: BatchStreamQueueItem): ReceiveStockLineInput => ({
      modelName,
      productId: resolvedProductId,
      categoryId: resolvedCategoryId,
      trackingType: item.submitTrackingType,
      serialOrImei: item.code,
      quantity: 1,
      imei: item.submitTrackingType === 'imei' ? item.code : '',
      condition,
      batteryHealth,
      storage: storageVal,
      color: colorVal,
      note: noteVal,
      purchasePrice,
      retailPrice,
      photoPaths,
    });

    const batchLines = queueSnapshot.map(lineForQueueItem);
    setBatchSaveProgress({ done: 0, total: batchLines.length });

    try {
      const res = await receiveMutation.mutateAsync({
        requestId: generateUuid(),
        warehouseId,
        sourceKind,
        supplierId,
        comment,
        uploadedPhotoPaths: photoPaths,
        lines: batchLines,
      });
      setBatchSaveProgress({ done: batchLines.length, total: batchLines.length });
      setBatchQueue([]);
      finalizeAcceptedLines(warehouseId, res.docNum, batchLines, { keepBatchLock: true });
    } catch (batchErr) {
      if (queueSnapshot.length <= 1) {
        playScanError();
        notifications.show({
          color: 'red',
          title: 'Ошибка проведения партии',
          message: batchErr instanceof Error ? batchErr.message : 'Проверьте данные и повторите попытку',
        });
        return;
      }

      // Безопасный поштучный fallback с прогресс-баром, чтобы принятые позиции не дублировались при повторе
      const succeededLines: ReceiveStockLineInput[] = [];
      const failedItems: BatchStreamQueueItem[] = [];
      let lastDocNum = 'ПН';
      let firstErrorMsg = '';

      for (let idx = 0; idx < queueSnapshot.length; idx += 1) {
        const qItem = queueSnapshot[idx];
        const singleLine = batchLines[idx];
        setBatchSaveProgress({ done: idx + 1, total: queueSnapshot.length });
        const settled = await Promise.allSettled([
          receiveMutation.mutateAsync({
            requestId: generateUuid(),
            warehouseId,
            sourceKind,
            supplierId,
            comment,
            uploadedPhotoPaths: photoPaths,
            lines: [singleLine],
          }),
        ]);
        const outcome = settled[0];
        if (outcome.status === 'fulfilled') {
          lastDocNum = outcome.value.docNum;
          succeededLines.push(singleLine);
        } else {
          failedItems.push(qItem);
          if (!firstErrorMsg) {
            firstErrorMsg =
              outcome.reason instanceof Error
                ? outcome.reason.message
                : 'Ошибка сохранения позиции';
          }
        }
      }

      setBatchQueue(failedItems);
      if (succeededLines.length > 0) {
        finalizeAcceptedLines(warehouseId, lastDocNum, succeededLines, { keepBatchLock: true });
      }
      if (failedItems.length > 0) {
        playScanError();
        notifications.show({
          color: 'orange',
          title: `Принято ${succeededLines.length} из ${queueSnapshot.length} шт.`,
          message: `Не прошли проверку ${failedItems.length} шт. (${firstErrorMsg}). Принятые убраны из очереди — можно исправить оставшиеся и повторить без дублей.`,
        });
      }
    } finally {
      setBatchSaveProgress(null);
    }
  };

  const onSubmitValid = async (parsed: QuickReceiveParsedValues) => {
    if (batchStreamMode) {
      await handleSaveBatchStream();
      return;
    }
    if (parsed.condition === 'used') {
      const inspectionCheck = getInspectionValidation(usedInspectionState);
      if (inspectionCheck.hasCriticalWarning && !usedInspectionOverride) {
        setUsedInspectionOpen(true);
        setUsedInspectionShowWarning(true);
        playScanError();
        notifications.show({
          color: 'red',
          title: 'Проверьте чек-лист Б/У (FMI Off)',
          message: inspectionCheck.warningMessage,
        });
        return;
      }
    }
    try {
      const currentLine = buildLinePayload(parsed);
      await postLinesToBackend(
        parsed.warehouseId,
        parsed.sourceKind,
        parsed.supplierId || null,
        parsed.comment || '',
        [currentLine],
      );
    } catch (err) {
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Ошибка проведения приёмки',
        message: err instanceof Error ? err.message : 'Проверьте данные и повторите попытку',
      });
    }
  };

  const onSubmitInvalid = (fieldErrors: FieldErrors<QuickReceiveFormValues>) => {
    if (fieldErrors.serialOrImei) {
      triggerScanErrorFlash();
    }
    const fieldOrder: Array<{
      key: keyof QuickReceiveFormValues;
      label: string;
      focus?: () => void;
    }> = [
      { key: 'warehouseId', label: 'Точка приёмки' },
      {
        key: 'serialOrImei',
        label: watchedTrackingType === 'imei' ? 'IMEI' : 'Серийный номер (S/N)',
        focus: () => codeInputRef.current?.focus(),
      },
      {
        key: 'modelName',
        label: 'Модель',
        focus: () => modelSelectRef.current?.focus(),
      },
      {
        key: 'retailPrice',
        label: 'Цена продажи',
        focus: () => retailInputRef.current?.focus(),
      },
      { key: 'purchasePrice', label: 'Цена закупки' },
      { key: 'quantity', label: 'Количество' },
      { key: 'battery', label: 'АКБ %' },
    ];

    for (const item of fieldOrder) {
      const errObj = fieldErrors[item.key];
      if (errObj?.message) {
        playScanError();
        notifications.show({
          color: 'red',
          title: `Проверьте поле «${item.label}»`,
          message: String(errObj.message),
        });
        item.focus?.();
        return;
      }
    }

    playScanError();
    notifications.show({
      color: 'red',
      title: 'Проверьте форму приёмки',
      message: 'Заполните обязательные поля перед проведением',
    });
  };

  const handleCodeInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();

    const raw = event.currentTarget.value.trim();
    if (batchStreamMode) {
      if (!raw) return;
      const digits = cleanImeiDigits(raw);
      const hasLockedModel =
        Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim());
      if (!hasLockedModel) {
        if (digits.length === 15) {
          runThreeLevelAutofill(digits, 'imei');
        } else {
          runThreeLevelAutofill(raw, 'serial');
        }
      }
      processBatchQueueScan(raw);
      return;
    }

    if (!raw) return;

    if (watchedTrackingType === 'imei') {
      const digits = cleanImeiDigits(raw);
      if (digits.length === 15) {
        runThreeLevelAutofill(digits, 'imei');
      }
    } else if (watchedTrackingType === 'serial') {
      runThreeLevelAutofill(raw, 'serial');
    }

    // Проверяем актуальные значения после автоподстановки
    window.setTimeout(() => {
      const currentModel = String(getValues('modelName') ?? '').trim();
      const currentRetail = Number(getValues('retailPrice')) || 0;
      if (!currentModel) {
        modelSelectRef.current?.focus();
        return;
      }
      if (currentRetail <= 0) {
        retailInputRef.current?.focus();
        return;
      }
      void handleSubmit(onSubmitValid, onSubmitInvalid)();
    }, 0);
  };

  const handlePrintSessionLabels = async () => {
    const printable = sessionAccepted.filter(
      (item) => item.trackingType !== 'quantity' || item.serialOrImei.trim(),
    );
    if (printable.length === 0) return;

    setPrintingLabels(true);
    try {
      const dataList = printable.map((entry) =>
        receivedLineToPrintData(
          {
            modelName: entry.modelName,
            trackingType: entry.trackingType,
            serialOrImei: entry.serialOrImei,
            quantity: entry.quantity,
            imei: entry.serialOrImei,
            condition: entry.condition,
            batteryHealth: entry.batteryHealth,
            note: entry.storage,
            purchasePrice: entry.purchasePrice,
            retailPrice: entry.retailPrice,
          },
          entry.storeName,
          entry.docNum,
        ),
      );
      await printByTemplateType('label', dataList);
    } catch {
      // ошибка печати уже отображена движком
    } finally {
      setPrintingLabels(false);
    }
  };

  const handleCloseModal = () => {
    reset({
      warehouseId: initialWh,
      trackingType: 'imei',
      serialOrImei: '',
      modelId: '',
      modelName: '',
      categoryId: '',
      condition: 'new',
      battery: null,
      storage: '',
      quantity: 1,
      purchasePrice: '',
      retailPrice: '',
      color: '',
      sourceKind: 'purchase',
      supplierId: '',
      comment: '',
      notes: '',
    });
    setDetectionStatus(null);
    setScannedBoxState(null);
    setSmartBoxInput('');
    setUploadedPhotos([]);
    setBatchQueue([]);
    setBatchSaveProgress(null);
    setReserveForPreorder(false);
    setSelectedPreorderId(null);
    setFulfilledPreorderIds(new Set());
    setScanErrorFlash(false);
    setSessionAccepted([]);
    setSessionAcceptedCodes([]);
    setUsedInspectionOpen(false);
    setUsedInspectionState(createInitialInspectionState());
    setUsedInspectionShowWarning(false);
    setUsedInspectionOverride(false);
    setExtrasOpened(false);
    setHistoryOpened(false);
    onClose();
  };

  const safeWarehouseValue =
    watchedWarehouseId && warehouseOptionSet.has(String(watchedWarehouseId))
      ? String(watchedWarehouseId)
      : null;

  const resolvedCurrentStore = useMemo<StorePoint | null>(() => {
    const whObj = safeWarehouseValue
      ? warehouses.find((w) => String(w.id) === safeWarehouseValue)
      : null;
    if (whObj?.pointId) {
      const matchedLoc = visibleLocations.find((loc) => String(loc.id) === String(whObj.pointId));
      if (matchedLoc) return matchedLoc;
    }
    return currentStore ?? null;
  }, [currentStore, safeWarehouseValue, visibleLocations, warehouses]);

  const totalBatchPurchaseRub = useMemo(
    () => (showCost ? batchQueue.length * Math.max(0, Number(watchedPurchasePrice) || 0) : 0),
    [batchQueue.length, showCost, watchedPurchasePrice],
  );

  const batchLuhnWarningsCount = useMemo(
    () => batchQueue.filter((item) => item.luhnWarning).length,
    [batchQueue],
  );

  const safeModelValue =
    watchedModelId && modelOptionSet.has(String(watchedModelId))
      ? String(watchedModelId)
      : null;

  const safeCategoryValue =
    watchedCategoryId && categoryIdSet.has(String(watchedCategoryId))
      ? String(watchedCategoryId)
      : ALL_CATEGORIES_VALUE;

  const safeSupplierValue =
    watchedSupplierId && supplierIdSet.has(String(watchedSupplierId))
      ? String(watchedSupplierId)
      : null;

  const sessionTotalUnits = useMemo(
    () => sessionAccepted.reduce((sum, e) => sum + e.quantity, 0),
    [sessionAccepted],
  );

  const extrasFilledCount = [
    watchedColor.trim(),
    watchedSupplierId.trim(),
    watchedComment.trim(),
    uploadedPhotos.length > 0 ? 'photos' : '',
    watchedSourceKind === 'buyout' ? 'buyout' : '',
  ].filter(Boolean).length;

  const currentBatteryNum =
    watchedBattery !== null && watchedBattery !== undefined && watchedBattery !== ''
      ? Number(watchedBattery)
      : null;

  const liveCleanImeiDigits =
    watchedTrackingType === 'imei' ? cleanImeiDigits(watchedSerialOrImei) : '';
  const showLiveLuhnWarning =
    watchedTrackingType === 'imei' &&
    liveCleanImeiDigits.length === 15 &&
    !isValidImeiLuhn(liveCleanImeiDigits);

  const liveDuplicateStockInfo = useMemo(() => {
    if (watchedTrackingType === 'quantity') return null;
    const normCode =
      watchedTrackingType === 'imei'
        ? cleanImeiDigits(watchedSerialOrImei)
        : normalizeTrackingCode(watchedSerialOrImei);
    if (!normCode || (watchedTrackingType === 'imei' ? normCode.length !== 15 : normCode.length < 6)) {
      return null;
    }
    if (queuedCodeSet.has(normCode)) {
      return {
        kind: 'queued' as const,
        message: `Код ${normCode} уже добавлен в текущую очередь накладной`,
      };
    }
    const activeMatch = existingRows.find((r) => {
      if (r.status === 'sold' || r.qty <= 0) return false;
      if (watchedTrackingType === 'imei') {
        return cleanImeiDigits(r.imei) === normCode || cleanImeiDigits(r.imei2) === normCode;
      }
      return Boolean(r.serialNo && normalizeTrackingCode(r.serialNo) === normCode);
    });
    if (activeMatch) {
      const statusLabel = STOCK_STATUS_LABELS[activeMatch.status]?.label ?? activeMatch.status;
      const locLabel = activeMatch.pointName || activeMatch.warehouseName || 'Склад';
      return {
        kind: 'stock' as const,
        message: `Дубликат на складе: «${activeMatch.model}» · точка «${locLabel}» · статус «${statusLabel}»`,
      };
    }
    if (activeCodeSet.has(normCode)) {
      return {
        kind: 'session' as const,
        message: `Код ${normCode} уже числится принятым на складе`,
      };
    }
    return null;
  }, [watchedTrackingType, watchedSerialOrImei, queuedCodeSet, existingRows, activeCodeSet]);

  return (
    <>
      <Modal
        opened={opened}
        onClose={handleCloseModal}
        fullScreen={isMobile}
        size="lg"
        centered
        title={
          <Group gap="xs" align="center">
            <PackagePlus size={20} color="#2563EB" />
            <Text fw={700} size="lg">
              Быстрая приёмка
            </Text>
            <Badge size="sm" variant="light" color="teal" leftSection={<Zap size={11} />}>
              2 касания
            </Badge>
          </Group>
        }
      >
        <form
          onSubmit={handleSubmit(onSubmitValid, onSubmitInvalid)}
          className="crm-modal-form"
          noValidate
        >
          <Stack gap="sm" className="crm-modal-body">
            {/* 1. Компактная шапка: Точка + Режим (IMEI | S/N | Кол-во) + Потоковый режим */}
            <Paper
              p="xs"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <Stack gap="xs">
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Controller
                    control={control}
                    name="warehouseId"
                    render={({ field }) => (
                      <Select
                        size="xs"
                        aria-label="Точка приёмки"
                        placeholder="Выберите точку / склад"
                        style={{ flex: '1 1 210px', minWidth: 0 }}
                        comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                        value={safeWarehouseValue}
                        onChange={(val) => field.onChange(val ? String(val) : '')}
                        data={warehouseOptions}
                        error={errors.warehouseId?.message}
                      />
                    )}
                  />

                  <Group gap="xs" wrap="nowrap" align="center">
                    <Switch
                      size="sm"
                      color="teal"
                      data-testid="batch-stream-switch"
                      checked={batchStreamMode}
                      onChange={(e) => {
                        const enabled = e.currentTarget.checked;
                        setBatchStreamMode(enabled);
                        if (enabled && getValues('trackingType') === 'quantity') {
                          setValue('trackingType', 'imei', {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                        }
                        focusScannerInput();
                      }}
                      label={
                        <Text size="xs" fw={700}>
                          Поточная приёмка (партия)
                        </Text>
                      }
                    />

                    <Tooltip
                      label={
                        scannerSoundOn
                          ? 'Звук сканера включён (нажмите, чтобы выключить)'
                          : 'Звук сканера выключен (нажмите, чтобы включить)'
                      }
                      withArrow
                    >
                      <ActionIcon
                        type="button"
                        variant={scannerSoundOn ? 'light' : 'default'}
                        color={scannerSoundOn ? 'teal' : 'gray'}
                        size="md"
                        radius="md"
                        data-testid="scanner-sound-toggle"
                        aria-label={scannerSoundOn ? 'Звук сканера вкл' : 'Звук сканера выкл'}
                        onClick={() => {
                          const next = toggleScannerSound();
                          setScannerSoundOn(next);
                          if (next) {
                            playScanSuccess();
                          }
                        }}
                      >
                        {scannerSoundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Group>

                {batchStreamMode && (
                  <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                    <Badge
                      size="sm"
                      color="teal"
                      variant="light"
                      leftSection={<Lock size={11} />}
                      data-testid="batch-lock-badge"
                      styles={{ root: { textTransform: 'none' } }}
                    >
                      🔒 Параметры партии закреплены
                    </Badge>
                    <Text size="11px" c="dimmed">
                      Модель, память, цвет и цены сохраняются между сканами
                    </Text>
                  </Group>
                )}

                {safeWarehouseValue && warehouseZoneById.get(safeWarehouseValue) === 'service' && (
                  <Alert color="orange" variant="light" p="xs" radius="sm" icon={<AlertTriangle size={15} />}>
                    <Text size="xs" fw={600}>
                      Выбран склад запчастей сервиса: принятые сюда позиции предназначены для ремонтов и не отображаются на витрине Кассы и сайта icase52.ru.
                    </Text>
                  </Alert>
                )}

                <Controller
                  control={control}
                  name="trackingType"
                  render={({ field }) => (
                    <SegmentedControl
                      fullWidth
                      size="xs"
                      color="blue"
                      value={field.value ?? 'imei'}
                      onChange={(val) => {
                        setManualTrackingTouched(true);
                        const nextMode = val as ReceivingTrackingType;
                        field.onChange(nextMode);
                        clearErrors('serialOrImei');
                        if (nextMode !== 'quantity') {
                          setValue('quantity', 1, { shouldValidate: true });
                        }
                        if (nextMode === 'imei') {
                          const cleaned = cleanImeiDigits(getValues('serialOrImei') ?? '');
                          setValue('serialOrImei', cleaned, { shouldValidate: false });
                          if (cleaned.length === 15) {
                            runThreeLevelAutofill(cleaned, 'imei');
                          } else {
                            setDetectionStatus(null);
                          }
                        } else if (nextMode === 'quantity') {
                          setDetectionStatus(null);
                        }
                        focusScannerInput();
                      }}
                      data={[
                        { label: 'По IMEI', value: 'imei' },
                        { label: 'По S/N', value: 'serial' },
                        { label: 'По кол-ву (шт.)', value: 'quantity' },
                      ]}
                    />
                  )}
                />
              </Stack>
            </Paper>

            {/* 2. Главный блок сканирования: «2 скана» (EAN / Артикул коробки -> IMEI / S/N) и «1 скан» (Б/У по TAC) */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
            >
              <Stack gap={8}>
                {/* Умное поле Скана №1 (EAN-13 / Part Number коробки или прямой скан IMEI) */}
                <Box>
                  <Group gap="xs" align="flex-end" wrap="nowrap">
                    <TextInput
                      size="xs"
                      data-testid="smart-box-scan-input"
                      style={{ flex: 1, minWidth: 0 }}
                      label={
                        <Group justify="space-between" gap="xs">
                          <span>Сканировать коробку (EAN / Артикул) или IMEI</span>
                          {scannedBoxState && (
                            <Badge size="xs" variant="outline" color={scannedBoxState.matched ? 'teal' : 'blue'}>
                              {scannedBoxState.codeType === 'mpn' ? 'MPN' : 'EAN'}: {scannedBoxState.codeValue}
                            </Badge>
                          )}
                        </Group>
                      }
                      styles={{ label: { width: '100%' } }}
                      placeholder="Скан 1: EAN-13 или Part Number (MYND3ZP/A, SM-S928B…) либо сразу IMEI…"
                      value={smartBoxInput}
                      onChange={(e) => setSmartBoxInput(e.currentTarget.value)}
                      onPaste={(e) => {
                        const pasted = e.clipboardData.getData('text').trim();
                        if (pasted.length >= 6) {
                          e.preventDefault();
                          handleExternalScan(pasted);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const val = smartBoxInput.trim();
                          if (val) {
                            handleExternalScan(val);
                          }
                        }
                      }}
                      rightSection={
                        smartBoxInput || scannedBoxState ? (
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            size="xs"
                            aria-label="Сбросить штрихкод коробки"
                            onClick={() => {
                              setSmartBoxInput('');
                              setScannedBoxState(null);
                            }}
                          >
                            <X size={13} />
                          </ActionIcon>
                        ) : undefined
                      }
                    />
                    {smartBoxInput.trim().length >= 5 && (
                      <Button
                        type="button"
                        size="xs"
                        variant="light"
                        color="teal"
                        onClick={() => handleExternalScan(smartBoxInput.trim())}
                      >
                        Распознать
                      </Button>
                    )}
                  </Group>

                  {scannedBoxState?.matched && (
                    <Alert
                      mt={6}
                      py={6}
                      px="xs"
                      radius="sm"
                      color="teal"
                      variant="light"
                      icon={<CheckCircle2 size={15} />}
                      data-testid="scan1-matched-badge"
                    >
                      <Text size="xs" fw={600} c="teal.9">
                        ✓ Скан 1: {scannedBoxState.summaryText} — теперь отсканируйте IMEI / S/N
                      </Text>
                    </Alert>
                  )}

                  {scannedBoxState && !scannedBoxState.matched && (
                    <Alert
                      mt={6}
                      py={6}
                      px="xs"
                      radius="sm"
                      color="blue"
                      variant="light"
                      icon={<Sparkles size={15} />}
                      data-testid="scan1-new-code-hint"
                    >
                      <Text size="xs" fw={600} c="blue.9">
                        Новый штрихкод {scannedBoxState.codeValue} — выберите модель один раз, и CRM запомнит её навсегда
                      </Text>
                    </Alert>
                  )}
                </Box>
                {watchedTrackingType !== 'quantity' ? (
                  <Group align="flex-start" gap="xs" wrap="nowrap">
                    <Controller
                      control={control}
                      name="serialOrImei"
                      render={({ field }) => (
                        <TextInput
                          ref={codeInputRef}
                          data-scanner-input="true"
                          data-scan-flash={scanErrorFlash ? 'error' : 'idle'}
                          size="md"
                          style={{ flex: 1, minWidth: 0 }}
                          className="mono-imei"
                          label={
                            <Group justify="space-between" gap="xs">
                              <span>
                                {batchStreamMode
                                  ? 'Сканировать IMEI / S/N'
                                  : watchedTrackingType === 'imei'
                                    ? 'IMEI устройства (15 цифр)'
                                    : 'Серийный номер (S/N)'}
                              </span>
                              <Text span size="xs" c="dimmed" fw={400} visibleFrom="xs">
                                USB-сканер активен
                              </Text>
                            </Group>
                          }
                          styles={{
                            label: { width: '100%' },
                            input: scanErrorFlash
                              ? {
                                  borderColor: '#EF4444',
                                  borderWidth: 2,
                                  backgroundColor: '#FEF2F2',
                                  boxShadow: '0 0 0 3px rgba(239, 68, 68, 0.22)',
                                  transition: 'all 120ms ease',
                                }
                              : {
                                  transition: 'all 160ms ease',
                                },
                          }}
                          placeholder={
                            batchStreamMode
                              ? 'Сканируйте IMEI / S/N подряд (Enter)…'
                              : watchedTrackingType === 'imei'
                                ? 'Сканируйте или введите 15 цифр…'
                                : 'Сканируйте или введите S/N (от 6 симв.)…'
                          }
                          value={field.value ?? ''}
                          onChange={(e) => {
                            const raw = e.currentTarget.value;
                            // Если в поле IMEI отсканировали или вставили штрихкод коробки (MPN вида MYND3ZP/A / SM-S928B... или EAN-13 из 12–13 цифр при пустом поле) — обрабатываем как Скан №1!
                            const maybeBox = classifySmartCode(raw);
                            if (
                              maybeBox.type === 'mpn' ||
                              (maybeBox.type === 'ean' && String(field.value ?? '').length === 0)
                            ) {
                              handleExternalScan(raw);
                              return;
                            }
                            // Если пользователь сразу начал печатать русское название («наушники...») или название из слов («samsung buds») в поле сканера — переносим в поле «Модель / Товар» без потери букв!
                            if (/[а-яё]/i.test(raw) || /^[a-z]{3,}\s+[a-z0-9]/i.test(raw.trim())) {
                              field.onChange('');
                              clearErrors('serialOrImei');
                              setValue('modelId', '', { shouldValidate: false });
                              setValue('modelName', raw, { shouldValidate: true, shouldDirty: true });
                              applySmartPresetFromModelText(raw);
                              window.setTimeout(() => {
                                modelSelectRef.current?.focus();
                                modelCombobox.openDropdown();
                              }, 20);
                              return;
                            }
                            if (watchedTrackingType === 'imei') {
                              const digits = cleanImeiDigits(raw);
                              field.onChange(digits);
                              if (digits.length === 15) {
                                runThreeLevelAutofill(digits, 'imei');
                              } else {
                                setDetectionStatus(null);
                              }
                            } else {
                              const norm = normalizeTrackingCode(raw);
                              field.onChange(norm);
                              if (norm.length < 6) {
                                setDetectionStatus(null);
                              }
                            }
                          }}
                          onBlur={() => {
                            const cur = String(field.value ?? '').trim();
                            if (!cur) return;
                            runThreeLevelAutofill(cur, watchedTrackingType);
                          }}
                          onKeyDown={handleCodeInputKeyDown}
                          rightSection={
                            field.value ? (
                              <ActionIcon
                                variant="subtle"
                                color="gray"
                                size="sm"
                                aria-label="Очистить код"
                                onClick={() => {
                                  field.onChange('');
                                  clearErrors('serialOrImei');
                                  setDetectionStatus(null);
                                  focusScannerInput();
                                }}
                              >
                                <X size={15} />
                              </ActionIcon>
                            ) : undefined
                          }
                          error={errors.serialOrImei?.message}
                        />
                      )}
                    />

                    {batchStreamMode && watchedSerialOrImei.trim().length >= 5 && (
                      <Button
                        type="button"
                        variant="filled"
                        color="teal"
                        size="md"
                        mt={24}
                        px="xs"
                        className="crm-touch-btn"
                        aria-label="Добавить код в очередь партии"
                        onClick={() => {
                          const candidate = watchedSerialOrImei.trim();
                          if (!candidate) return;
                          const digits = cleanImeiDigits(candidate);
                          const hasLockedModel =
                            Boolean(getValues('modelId')) ||
                            Boolean(String(getValues('modelName') ?? '').trim());
                          if (!hasLockedModel && digits.length === 15) {
                            runThreeLevelAutofill(digits, 'imei');
                          }
                          processBatchQueueScan(candidate);
                        }}
                      >
                        <Plus size={18} />
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant="light"
                      color="blue"
                      size="md"
                      mt={24}
                      px={isMobile ? 'xs' : 'sm'}
                      className="crm-touch-btn"
                      leftSection={<Camera size={18} />}
                      onClick={() => setCameraOpened(true)}
                      aria-label="Сканировать камерой"
                    >
                      Камера
                    </Button>
                  </Group>
                ) : (
                  <Group align="flex-end" gap="xs" wrap="nowrap">
                    <Controller
                      control={control}
                      name="serialOrImei"
                      render={({ field }) => (
                        <TextInput
                          ref={codeInputRef}
                          data-scanner-input="true"
                          size="sm"
                          style={{ flex: 1, minWidth: 0 }}
                          label="Штрихкод EAN / артикул (необязательно)"
                          placeholder="Можно оставить пустым или отсканировать коробку…"
                          value={field.value ?? ''}
                          onChange={(e) => field.onChange(e.currentTarget.value)}
                          rightSection={
                            field.value ? (
                              <ActionIcon
                                variant="subtle"
                                color="gray"
                                size="sm"
                                aria-label="Очистить штрихкод"
                                onClick={() => field.onChange('')}
                              >
                                <X size={14} />
                              </ActionIcon>
                            ) : undefined
                          }
                        />
                      )}
                    />
                    <Button
                      type="button"
                      variant="light"
                      color="blue"
                      size="sm"
                      className="crm-touch-btn"
                      leftSection={<Camera size={16} />}
                      onClick={() => setCameraOpened(true)}
                    >
                      Камера
                    </Button>
                  </Group>
                )}

                {showLiveLuhnWarning && (
                  <Alert
                    py={6}
                    px="xs"
                    radius="sm"
                    color="yellow"
                    variant="light"
                    icon={<AlertTriangle size={15} />}
                    data-testid="imei-luhn-warning"
                  >
                    <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                      <Text size="xs" fw={600} c="yellow.9">
                        Контрольная цифра IMEI (Luhn) не совпадает — проверьте, нет ли опечатки
                      </Text>
                      <Button
                        type="button"
                        size="compact-xs"
                        variant="subtle"
                        color="orange"
                        onClick={() => {
                          setValue('trackingType', 'serial', { shouldValidate: true, shouldDirty: true });
                          clearErrors('serialOrImei');
                        }}
                      >
                        Принять как S/N
                      </Button>
                    </Group>
                  </Alert>
                )}

                {liveDuplicateStockInfo && (
                  <Alert
                    py={6}
                    px="xs"
                    radius="sm"
                    color="orange"
                    variant="light"
                    icon={<AlertTriangle size={15} />}
                    data-testid="imei-duplicate-warning"
                  >
                    <Text size="xs" fw={600} c="orange.9">
                      {liveDuplicateStockInfo.message}
                    </Text>
                  </Alert>
                )}

                {/* Мгновенный статус-бейдж распознавания или кнопка "+ Создать модель" */}
                {detectionStatus && (
                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    {detectionStatus.kind === 'builtin_tac' && (
                      <Badge
                        size="md"
                        color="teal"
                        variant="light"
                        leftSection={<Check size={12} />}
                        styles={{ root: { textTransform: 'none', maxWidth: '100%' } }}
                      >
                        Определено по TAC: {detectionStatus.label}
                      </Badge>
                    )}

                    {detectionStatus.kind === 'memory_tac' && (
                      <Badge
                        size="md"
                        color="teal"
                        variant="light"
                        leftSection={<Sparkles size={12} />}
                        styles={{ root: { textTransform: 'none', maxWidth: '100%' } }}
                      >
                        Определено по TAC ({detectionStatus.tac}): {detectionStatus.label}
                      </Badge>
                    )}

                    {detectionStatus.kind === 'crm_history' && (
                      <Badge
                        size="md"
                        color={detectionStatus.alreadyInStock ? 'orange' : 'blue'}
                        variant="light"
                        leftSection={
                          detectionStatus.alreadyInStock ? (
                            <AlertTriangle size={12} />
                          ) : (
                            <Check size={12} />
                          )
                        }
                        styles={{ root: { textTransform: 'none', maxWidth: '100%' } }}
                      >
                        {detectionStatus.alreadyInStock
                          ? `Уже в наличии на складе: ${detectionStatus.label}`
                          : `Найдено в истории CRM: ${detectionStatus.label}`}
                      </Badge>
                    )}

                    {detectionStatus.kind === 'barcode' && (
                      <Badge
                        size="md"
                        color="blue"
                        variant="light"
                        leftSection={<Check size={12} />}
                        styles={{ root: { textTransform: 'none', maxWidth: '100%' } }}
                      >
                        Штрихкод: {detectionStatus.label}
                      </Badge>
                    )}

                    {detectionStatus.kind === 'unmatched' && (
                      <Group gap="xs" wrap="wrap" align="center">
                        <Text size="xs" c="dimmed">
                          {detectionStatus.message}
                        </Text>
                        <Button
                          type="button"
                          size="compact-xs"
                          variant="light"
                          color="teal"
                          leftSection={<Plus size={12} />}
                          onClick={() =>
                            setCreateModalState({
                              opened: true,
                              initialName: detectionStatus.suggestedName,
                              initialTrackingType: watchedTrackingType,
                            })
                          }
                        >
                          {detectionStatus.suggestedName
                            ? `+ Создать модель «${detectionStatus.suggestedName}»`
                            : '+ Создать модель'}
                        </Button>
                      </Group>
                    )}
                  </Group>
                )}


              </Stack>
            </Paper>

            {/* 2b. Компактная очередь поточной приёмки «Очередь партии (N шт.)» */}
            {batchStreamMode && (
              <Paper
                p="xs"
                radius="md"
                data-testid="batch-queue-panel"
                style={{
                  backgroundColor: '#F0FDFA',
                  border: '1px solid #99F6E4',
                }}
              >
                <Stack gap={6}>
                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Group gap={6} wrap="wrap" align="center">
                      <Text size="xs" fw={800} c="teal.9" className="tabular-nums">
                        Очередь партии ({batchQueue.length} шт.)
                      </Text>
                      {batchLuhnWarningsCount > 0 && (
                        <Badge size="xs" color="yellow" variant="filled" className="tabular-nums">
                          Luhn ⚠: {batchLuhnWarningsCount}
                        </Badge>
                      )}
                      {showCost && totalBatchPurchaseRub > 0 && (
                        <Badge size="xs" color="teal" variant="outline" className="tabular-nums">
                          Закуп: {formatMoney(totalBatchPurchaseRub)}
                        </Badge>
                      )}
                    </Group>

                    {batchQueue.length > 0 && batchSaveProgress === null && (
                      <Button
                        type="button"
                        size="compact-xs"
                        variant="subtle"
                        color="red"
                        onClick={() => {
                          setBatchQueue([]);
                          focusScannerInput();
                        }}
                      >
                        Очистить
                      </Button>
                    )}
                  </Group>

                  {batchSaveProgress !== null && (
                    <Box>
                      <Group justify="space-between" mb={3}>
                        <Text size="11px" fw={700} c="teal.9" className="tabular-nums">
                          Сохраняем {batchSaveProgress.done} из {batchSaveProgress.total}…
                        </Text>
                        <Text size="11px" c="dimmed" className="tabular-nums">
                          {Math.round(
                            (batchSaveProgress.done / Math.max(1, batchSaveProgress.total)) * 100,
                          )}
                          %
                        </Text>
                      </Group>
                      <Progress
                        size="sm"
                        radius="xl"
                        color="teal"
                        animated
                        value={
                          (batchSaveProgress.done / Math.max(1, batchSaveProgress.total)) * 100
                        }
                      />
                    </Box>
                  )}

                  {batchQueue.length === 0 ? (
                    <Text size="xs" c="dimmed">
                      Отсканируйте IMEI или S/N подряд — каждый уникальный код мгновенно попадёт в список партии
                    </Text>
                  ) : (
                    <ScrollArea.Autosize mah={168} type="scroll">
                      <Stack gap={4}>
                        {batchQueue.map((item, idx) => (
                          <Group
                            key={item.id}
                            justify="space-between"
                            wrap="nowrap"
                            gap="xs"
                            px={8}
                            py={4}
                            data-testid={`batch-queue-row-${idx}`}
                            style={{
                              backgroundColor: '#FFFFFF',
                              borderRadius: 6,
                              border: item.luhnWarning
                                ? '1px solid #FDE047'
                                : '1px solid #CCFBF1',
                            }}
                          >
                            <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                              <Text
                                size="xs"
                                fw={700}
                                c="dimmed"
                                className="tabular-nums"
                                style={{ flexShrink: 0 }}
                              >
                                #{idx + 1}
                              </Text>
                              <Text
                                size="xs"
                                fw={700}
                                className="mono-imei"
                                lineClamp={1}
                                style={{ minWidth: 0 }}
                              >
                                {item.code}
                              </Text>
                              {item.luhnWarning && (
                                <Badge
                                  size="xs"
                                  color="yellow"
                                  variant="light"
                                  style={{ flexShrink: 0 }}
                                  data-testid={`batch-queue-luhn-badge-${idx}`}
                                >
                                  Luhn ⚠
                                </Badge>
                              )}
                            </Group>

                            <ActionIcon
                              type="button"
                              size="xs"
                              color="red"
                              variant="subtle"
                              aria-label={`Удалить ${item.code} из очереди`}
                              data-testid={`batch-queue-remove-${idx}`}
                              disabled={batchSaveProgress !== null}
                              onClick={() => {
                                setBatchQueue((prev) => removeBatchQueueItem(prev, item.id));
                                focusScannerInput();
                              }}
                            >
                              <X size={13} />
                            </ActionIcon>
                          </Group>
                        ))}
                      </Stack>
                    </ScrollArea.Autosize>
                  )}
                </Stack>
              </Paper>
            )}

            {/* 3. Модель и Категория (компактная строка, String(id) без дублей, zIndex: 1000) */}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <Box>
                <Group justify="space-between" align="center" mb={4}>
                  <Text size="xs" fw={600}>
                    Модель / Товар <Text span c="red">*</Text>
                  </Text>
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="subtle"
                    color="blue"
                    leftSection={<Plus size={12} />}
                    onClick={() => {
                      const typedName =
                        watchedModelName.trim() ||
                        (detectionStatus?.kind === 'unmatched'
                          ? detectionStatus.suggestedName
                          : '');
                      const inferred = inferReceivingPresetFromName(typedName, categories);
                      setCreateModalState({
                        opened: true,
                        initialName: typedName,
                        initialTrackingType: inferred?.trackingType ?? watchedTrackingType,
                      });
                    }}
                  >
                    Расширенная карточка
                  </Button>
                </Group>

                <Combobox
                  store={modelCombobox}
                  withinPortal
                  zIndex={1000}
                  onOptionSubmit={(val) => {
                    if (val === '__create_inline__') {
                      modelCombobox.closeDropdown();
                      window.setTimeout(() => retailInputRef.current?.focus(), 20);
                      return;
                    }
                    const selected = productById.get(String(val));
                    if (selected) {
                      applyProductAutofill(selected, { preserveCode: true });
                      setAutoModeReason(null);
                    }
                    modelCombobox.closeDropdown();
                  }}
                >
                  <Combobox.Target>
                    <TextInput
                      ref={modelSelectRef}
                      size="sm"
                      aria-label="Модель"
                      placeholder="Введите название (напр. Samsung Buds4 Pro) или выберите из списка…"
                      value={watchedModelName}
                      onFocus={() => modelCombobox.openDropdown()}
                      onClick={() => modelCombobox.openDropdown()}
                      onBlur={() => modelCombobox.closeDropdown()}
                      onChange={(e) => {
                        const nextText = e.currentTarget.value;
                        setValue('modelId', '', { shouldValidate: false, shouldDirty: true });
                        setValue('modelName', nextText, {
                          shouldValidate: true,
                          shouldDirty: true,
                        });
                        applySmartPresetFromModelText(nextText);
                        modelCombobox.openDropdown();
                        modelCombobox.updateSelectedOptionIndex();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && watchedModelName.trim()) {
                          e.preventDefault();
                          modelCombobox.closeDropdown();
                          retailInputRef.current?.focus();
                        }
                      }}
                      rightSection={
                        watchedModelName ? (
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            size="sm"
                            aria-label="Очистить модель"
                            onClick={() => {
                              setValue('modelId', '', { shouldValidate: true, shouldDirty: true });
                              setValue('modelName', '', { shouldValidate: true, shouldDirty: true });
                              setAutoModeReason(null);
                              modelSelectRef.current?.focus();
                            }}
                          >
                            <X size={14} />
                          </ActionIcon>
                        ) : undefined
                      }
                      error={errors.modelName?.message}
                    />
                  </Combobox.Target>

                  <Combobox.Dropdown>
                    <Combobox.Options>
                      <ScrollArea.Autosize mah={240} type="scroll">
                        {!safeModelValue && watchedModelName.trim().length >= 2 && (
                          <Combobox.Option
                            value="__create_inline__"
                            style={{
                              backgroundColor: '#F0FDF4',
                              borderBottom: '1px solid #BBF7D0',
                            }}
                          >
                            <Group gap={6} wrap="nowrap">
                              <Plus size={14} color="#0D9488" style={{ flexShrink: 0 }} />
                              <Box style={{ minWidth: 0 }}>
                                <Text size="xs" fw={700} c="teal.9" lineClamp={1}>
                                  Принять новую модель «{watchedModelName.trim()}»
                                </Text>
                                <Text size="11px" c="dimmed">
                                  Карточка создастся автоматически при нажатии «Провести приёмку»
                                </Text>
                              </Box>
                            </Group>
                          </Combobox.Option>
                        )}

                        {comboboxFilteredProducts.length === 0 ? (
                          <Combobox.Empty>
                            Совпадений в каталоге нет — просто укажите цену ниже и нажмите «Провести приёмку»
                          </Combobox.Empty>
                        ) : (
                          comboboxFilteredProducts.map((prod) => (
                            <Combobox.Option key={prod.id} value={String(prod.id)}>
                              <Group justify="space-between" gap="xs" wrap="nowrap">
                                <Text size="xs" fw={500} lineClamp={1} style={{ flex: 1 }}>
                                  {prod.name}
                                </Text>
                                {prod.price > 0 && (
                                  <Text size="xs" fw={700} c="blue.7" className="tabular-nums">
                                    {formatMoney(prod.price)}
                                  </Text>
                                )}
                              </Group>
                            </Combobox.Option>
                          ))
                        )}
                      </ScrollArea.Autosize>
                    </Combobox.Options>
                  </Combobox.Dropdown>
                </Combobox>

                {watchedModelName.trim().length >= 2 && (
                  <Group gap={6} mt={4} wrap="wrap">
                    {safeModelValue ? (
                      <Badge size="xs" variant="light" color="blue">
                        Карточка из каталога
                      </Badge>
                    ) : (
                      <Badge size="xs" variant="light" color="teal">
                        Новая карточка — создастся автоматически в 1 шаг
                      </Badge>
                    )}
                    {autoModeReason && !safeModelValue && (
                      <Text size="11px" c="dimmed">
                        {autoModeReason}
                      </Text>
                    )}
                  </Group>
                )}
              </Box>

              <Box>
                <Group justify="space-between" align="center" mb={4}>
                  <Text size="xs" fw={600}>
                    Категория
                  </Text>
                  {watchedCategoryId && safeCategoryValue !== ALL_CATEGORIES_VALUE && (
                    <Text size="11px" c="dimmed">
                      Фильтр моделей активен
                    </Text>
                  )}
                </Group>

                <Select
                  size="sm"
                  aria-label="Категория"
                  placeholder="Все категории"
                  searchable
                  clearable
                  comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                  value={safeCategoryValue}
                  onChange={(val) => {
                    const nextCat =
                      !val || val === ALL_CATEGORIES_VALUE ? '' : String(val);
                    setValue('categoryId', nextCat, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                  }}
                  data={categorySelectOptions}
                />
              </Box>
            </SimpleGrid>

            {/* 3b. Умный баннер активного предзаказа при совпадении модели / памяти */}
            {matchingPreorders.length > 0 && (
              <PreorderMatchBanner
                matches={matchingPreorders}
                selectedPreorderId={selectedPreorderId}
                onSelectPreorderId={(id) => setSelectedPreorderId(String(id))}
                reserveOnSave={reserveForPreorder}
                onReserveOnSaveChange={setReserveForPreorder}
              />
            )}

            {/* 4. Быстрые чипсы в 1 тап: Состояние (+ чипсы Б/У и АКБ) и Память */}
            {watchedTrackingType !== 'quantity' && (
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
            >
              <Stack gap="xs">
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                  {(
                    <Box>
                      <Text size="xs" fw={600} mb={4}>
                        Состояние
                      </Text>
                      <Controller
                        control={control}
                        name="condition"
                        render={({ field }) => (
                          <SegmentedControl
                            fullWidth
                            size="xs"
                            color={field.value === 'used' ? 'orange' : 'blue'}
                            value={field.value ?? 'new'}
                            onChange={(val) => {
                              const nextCond = val as 'new' | 'used';
                              field.onChange(nextCond);
                              if (nextCond === 'new') {
                                setValue('battery', null, { shouldValidate: true });
                              } else if (getValues('battery') == null) {
                                setValue('battery', 90, { shouldValidate: true });
                              }
                            }}
                            data={[
                              { label: 'Новый', value: 'new' },
                              { label: 'Б/У', value: 'used' },
                            ]}
                          />
                        )}
                      />
                    </Box>
                  )}

                  {(
                    <Box>
                      <Text size="xs" fw={600} mb={4}>
                        Память
                      </Text>
                      <Group gap={6} wrap="wrap">
                        {STORAGE_CHIP_OPTIONS.map((chip) => {
                          const active = watchedStorage === chip.value;
                          return (
                            <Button
                              key={chip.value}
                              type="button"
                              size="compact-sm"
                              radius="md"
                              variant={active ? 'filled' : 'default'}
                              color={active ? 'blue' : 'gray'}
                              className="tabular-nums"
                              style={{ flex: '1 1 48px' }}
                              onClick={() => handleStorageChipClick(chip.value)}
                            >
                              {chip.label}
                            </Button>
                          );
                        })}
                      </Group>
                    </Box>
                  )}
                </SimpleGrid>

                {/* Быстрые чипсы Б/У (Состояние, Комплектация, АКБ %) и автосборка комментария */}
                {watchedCondition === 'used' && (
                  <Stack gap="xs" pt={2}>
                    <UsedConditionChips
                      comment={watchedNotes}
                      onCommentChange={(nextComment) =>
                        setValue('notes', nextComment, {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                      battery={currentBatteryNum}
                      onBatteryChange={(pct) =>
                        setValue('battery', pct, {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                      batteryTrailingSlot={
                        <Controller
                          control={control}
                          name="battery"
                          render={({ field }) => (
                            <NumberInput
                              size="xs"
                              aria-label="Точный процент АКБ"
                              placeholder="Точно %"
                              w={86}
                              min={0}
                              max={100}
                              suffix="%"
                              allowNegative={false}
                              hideControls
                              className="tabular-nums"
                              value={field.value ?? ''}
                              onChange={(v) =>
                                field.onChange(v === '' || v === null ? null : Number(v))
                              }
                              error={errors.battery?.message}
                            />
                          )}
                        />
                      }
                    />

                    <TextInput
                      size="xs"
                      label="Комментарий Б/У (для ценника и Telegram)"
                      placeholder="Допишите особенности (например: царапина на рамке сверху)…"
                      {...register('notes')}
                    />

                    <Box>
                      <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                        <Button
                          type="button"
                          variant="light"
                          color={
                            usedInspectionShowWarning && usedInspectionValidation.hasCriticalWarning
                              ? 'red'
                              : 'blue'
                          }
                          size="compact-xs"
                          data-testid="toggle-used-inspection-collapse"
                          rightSection={
                            usedInspectionOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />
                          }
                          onClick={() => setUsedInspectionOpen((o) => !o)}
                        >
                          Чек-лист диагностики Б/У ({usedInspectionValidation.checkedCount}/
                          {usedInspectionValidation.totalCount})
                        </Button>

                        {usedInspectionValidation.fmiNotConfirmed ? (
                          <Badge size="xs" color="red" variant="light">
                            FMI Off не подтверждён
                          </Badge>
                        ) : (
                          <Badge size="xs" color="teal" variant="light">
                            FMI Off OK
                          </Badge>
                        )}
                      </Group>

                      <Collapse in={usedInspectionOpen}>
                        <Box mt={6}>
                          <UsedInspectionChecklist
                            value={usedInspectionState}
                            onChange={handleUsedInspectionChange}
                            showWarningAlert={usedInspectionShowWarning}
                            overrideConfirmed={usedInspectionOverride}
                            onOverrideConfirmedChange={setUsedInspectionOverride}
                            compact
                          />
                        </Box>
                      </Collapse>
                    </Box>
                  </Stack>
                )}
              </Stack>
            </Paper>
            )}

            {/* 5. Цены в 1 строку: Закупка / Цена выкупа (₽) + Продажа (₽) (+ Кол-во для режима Количество) */}
            <SimpleGrid
              cols={{
                base:
                  watchedTrackingType === 'quantity'
                    ? showBuyoutOrCostPrice
                      ? 3
                      : 2
                    : showBuyoutOrCostPrice
                      ? 2
                      : 1,
              }}
              spacing="xs"
            >
              {watchedTrackingType === 'quantity' && (
                <Controller
                  control={control}
                  name="quantity"
                  render={({ field }) => (
                    <NumberInput
                      size="sm"
                      label="Кол-во (шт.)"
                      onFocus={() => modelCombobox.closeDropdown()}
                      min={1}
                      allowNegative={false}
                      allowDecimal={false}
                      className="tabular-nums"
                      value={field.value ?? 1}
                      onChange={(v) => field.onChange(v === '' ? '' : Number(v))}
                      error={errors.quantity?.message}
                    />
                  )}
                />
              )}

              {showBuyoutOrCostPrice && (
                <Controller
                  control={control}
                  name="purchasePrice"
                  render={({ field }) => (
                    <NumberInput
                      size="sm"
                      label={showCost ? 'Закупка (₽)' : 'Цена выкупа (₽)'}
                      onFocus={() => modelCombobox.closeDropdown()}
                      placeholder="0"
                      thousandSeparator=" "
                      allowNegative={false}
                      min={0}
                      decimalScale={2}
                      hideControls
                      className="tabular-nums"
                      value={field.value ?? ''}
                      onChange={(v) => field.onChange(v === '' ? '' : Number(v))}
                      error={errors.purchasePrice?.message}
                    />
                  )}
                />
              )}

              <Controller
                control={control}
                name="retailPrice"
                render={({ field }) => (
                  <NumberInput
                    ref={retailInputRef}
                    size="sm"
                    label="Продажа (₽)"
                    onFocus={() => modelCombobox.closeDropdown()}
                    placeholder="Укажите цену"
                    withAsterisk
                    thousandSeparator=" "
                    allowNegative={false}
                    min={0}
                    decimalScale={2}
                    hideControls
                    className="tabular-nums"
                    value={field.value ?? ''}
                    onChange={(v) => field.onChange(v === '' ? '' : Number(v))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSubmit(onSubmitValid, onSubmitInvalid)();
                      }
                    }}
                    error={errors.retailPrice?.message}
                  />
                )}
              />
            </SimpleGrid>

            <ReceivingMarketPriceAdvisor
              benchmark={marketBenchmark}
              showCost={showCost}
              canViewMarket={canViewMarket}
              condition={watchedCondition}
              activeStorage={watchedStorage}
              currentPurchasePrice={watchedPurchasePrice}
              currentRetailPrice={watchedRetailPrice}
              onApplyPurchasePrice={(priceVal) =>
                setValue('purchasePrice', priceVal, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
              onApplyRetailPrice={(priceVal) =>
                setValue('retailPrice', priceVal, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
              onSelectSiblingStorage={(storageVal) => handleStorageChipClick(storageVal)}
            />

            {/* 6. Свёрнутый блок «Дополнительно» (цвет, поставщик, комментарий, фото) */}
            <Box>
              <Button
                type="button"
                variant="subtle"
                color="gray"
                size="compact-xs"
                rightSection={
                  extrasOpened ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                }
                onClick={() => setExtrasOpened((o) => !o)}
              >
                Дополнительно{extrasFilledCount > 0 ? ` (${extrasFilledCount})` : ''}
              </Button>

              <Collapse in={extrasOpened}>
                <Paper
                  mt={6}
                  p="sm"
                  radius="md"
                  style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <Stack gap="xs">
                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                      <TextInput
                        size="xs"
                        label="Цвет"
                        placeholder="Например: Natural Titanium"
                        {...register('color')}
                      />

                      <Box>
                        <Text size="xs" fw={500} mb={4}>
                          Источник поступления
                        </Text>
                        <Controller
                          control={control}
                          name="sourceKind"
                          render={({ field }) => (
                            <SegmentedControl
                              fullWidth
                              size="xs"
                              value={field.value ?? 'purchase'}
                              onChange={(val) => {
                                field.onChange(val);
                                if (val === 'buyout') {
                                  setValue('condition', 'used', { shouldValidate: true });
                                }
                              }}
                              data={[
                                { label: 'Закупка', value: 'purchase' },
                                { label: 'Выкуп Б/У', value: 'buyout' },
                              ]}
                            />
                          )}
                        />
                      </Box>

                      {watchedSourceKind === 'purchase' && (
                        <Select
                          size="xs"
                          label="Поставщик"
                          placeholder="Не выбран (опционально)"
                          clearable
                          searchable
                          comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                          value={safeSupplierValue}
                          onChange={(val) =>
                            setValue('supplierId', val ? String(val) : '', {
                              shouldDirty: true,
                            })
                          }
                          data={supplierOptions}
                        />
                      )}

                      <TextInput
                        size="xs"
                        label="Комментарий / № накладной"
                        placeholder="Например: Поставка от поставщика"
                        {...register('comment')}
                      />
                    </SimpleGrid>

                    {watchedCondition === 'used' && (
                      <Stack gap={6}>
                        <Dropzone
                          onDrop={(files) => void handleDropPhotos(files)}
                          accept={IMAGE_MIME_TYPE}
                          maxSize={15 * 1024 * 1024}
                          loading={uploadPhotoMutation.isPending}
                          radius="md"
                          p="xs"
                          style={{ backgroundColor: '#FFFFFF', border: '1px dashed #CBD5E1' }}
                        >
                          <Group justify="center" gap="xs" mih={36} style={{ pointerEvents: 'none' }}>
                            <Dropzone.Accept>
                              <Upload size={16} color="#2563EB" />
                            </Dropzone.Accept>
                            <Dropzone.Reject>
                              <X size={16} color="#EF4444" />
                            </Dropzone.Reject>
                            <Dropzone.Idle>
                              <ImagePlus size={16} color="#64748B" />
                            </Dropzone.Idle>
                            <Text size="xs" c="dimmed">
                              Прикрепить фото состояния Б/У устройства
                            </Text>
                          </Group>
                        </Dropzone>

                        {uploadedPhotos.length > 0 && (
                          <Group gap="xs" wrap="wrap">
                            {uploadedPhotos.map((ph) => (
                              <Paper key={ph.id} p={3} pos="relative" w={72} withBorder>
                                <Image
                                  src={ph.previewUrl}
                                  alt={ph.name}
                                  h={48}
                                  w={64}
                                  radius="xs"
                                  fit="cover"
                                />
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
                    )}
                  </Stack>
                </Paper>
              </Collapse>
            </Box>

            {/* Компактный счётчик и история «Принято за сессию: N шт.» */}
            {sessionAccepted.length > 0 && (
              <Paper
                p="xs"
                radius="md"
                style={{ backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0' }}
              >
                <Stack gap={6}>
                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Group gap={6}>
                      <CheckCircle2 size={16} color="#0D9488" />
                      <Text size="xs" fw={700} c="#0F172A" className="tabular-nums">
                        Принято за сессию: {sessionTotalUnits} шт.
                      </Text>
                    </Group>

                    <Group gap={6}>
                      <Button
                        type="button"
                        size="compact-xs"
                        variant="white"
                        color="blue"
                        loading={printingLabels}
                        leftSection={<Printer size={12} />}
                        onClick={() => void handlePrintSessionLabels()}
                      >
                        Этикетки ({sessionAccepted.length})
                      </Button>
                      <Button
                        type="button"
                        size="compact-xs"
                        variant="subtle"
                        color="teal"
                        leftSection={<History size={12} />}
                        onClick={() => setHistoryOpened((o) => !o)}
                      >
                        {historyOpened ? 'Скрыть' : 'История'}
                      </Button>
                    </Group>
                  </Group>

                  <Collapse in={historyOpened}>
                    <Divider color="#BBF7D0" mb={6} />
                    <ScrollArea.Autosize mah={120}>
                      <Stack gap={4}>
                        {sessionAccepted.slice(0, 15).map((entry) => (
                          <Group
                            key={entry.id}
                            justify="space-between"
                            wrap="nowrap"
                            gap="xs"
                            px={6}
                            py={3}
                            style={{ backgroundColor: '#FFFFFF', borderRadius: 6 }}
                          >
                            <Box style={{ minWidth: 0, flex: 1 }}>
                              <Text size="xs" fw={600} lineClamp={1}>
                                {entry.modelName}
                                {entry.storage ? ` · ${entry.storage}` : ''}
                              </Text>
                              <Text size="11px" c="dimmed" className="mono-imei" lineClamp={1}>
                                {entry.docNum} ·{' '}
                                {entry.serialOrImei || `${entry.quantity} шт.`}
                              </Text>
                            </Box>
                            <Text
                              size="xs"
                              fw={700}
                              c="teal.8"
                              className="tabular-nums"
                              style={{ whiteSpace: 'nowrap' }}
                            >
                              {formatMoney(entry.retailPrice)}
                            </Text>
                          </Group>
                        ))}
                      </Stack>
                    </ScrollArea.Autosize>
                  </Collapse>
                </Stack>
              </Paper>
            )}
          </Stack>

          {/* 7. Закреплённый футер с авто-печатью ценников pdfme и главной кнопкой сохранения */}
          <Box className="crm-sticky-modal-footer">
            <Stack gap={8}>
              <Checkbox
                size="xs"
                color="teal"
                data-testid="receive-autoprint-checkbox"
                checked={autoPrintEnabled}
                onChange={(e) => {
                  const next = setReceiveAutoPrintEnabled(e.currentTarget.checked);
                  setAutoPrintEnabled(next);
                }}
                label={
                  <Text size="xs" fw={600}>
                    Сразу открыть печать ценников
                  </Text>
                }
              />

              <Group justify="space-between" align="center" gap="xs" wrap="nowrap">
                <Button
                  type="button"
                  variant="default"
                  size={isMobile ? 'sm' : 'md'}
                  className="crm-touch-btn"
                  style={{ flexShrink: 0 }}
                  onClick={handleCloseModal}
                >
                  Закрыть
                </Button>

                <Tooltip disabled={online} label="Нет подключения к интернету" withArrow>
                  <Box
                    component="span"
                    style={{ display: 'inline-flex', flex: 1, justifyContent: 'flex-end', minWidth: 0 }}
                  >
                    {batchStreamMode ? (
                      <Button
                        type="button"
                        color="teal"
                        size={isMobile ? 'sm' : 'md'}
                        fullWidth={isMobile}
                        className="crm-touch-btn tabular-nums"
                        data-testid="batch-receive-submit-btn"
                        loading={receiveMutation.isPending || batchSaveProgress !== null}
                        disabled={!online || batchQueue.length === 0 || batchSaveProgress !== null}
                        onClick={() => void handleSaveBatchStream()}
                      >
                        {showCost && totalBatchPurchaseRub > 0 && !isMobile
                          ? `Принять партию (${batchQueue.length} шт.) · ${formatMoney(totalBatchPurchaseRub)}`
                          : `Принять партию (${batchQueue.length} шт.)`}
                      </Button>
                    ) : (
                      <Button
                        type="submit"
                        color="teal"
                        size={isMobile ? 'sm' : 'md'}
                        fullWidth={isMobile}
                        className="crm-touch-btn"
                        loading={receiveMutation.isPending}
                        disabled={!online}
                      >
                        <Group gap={6} wrap="nowrap">
                          <span>Провести приёмку</span>
                          {!isMobile && (
                            <Kbd size="xs" style={{ backgroundColor: 'rgba(255,255,255,0.9)' }}>
                              Enter
                            </Kbd>
                          )}
                        </Group>
                      </Button>
                    )}
                  </Box>
                </Tooltip>
              </Group>
            </Stack>
          </Box>
        </form>
      </Modal>

      {/* Модалка быстрого создания новой модели в каталог */}
      <QuickCreateProductModal
        opened={createModalState.opened}
        initialName={createModalState.initialName}
        initialCategoryId={watchedCategoryId || null}
        initialRetailPrice={Number(watch('retailPrice')) || 0}
        initialPurchasePrice={Number(watch('purchasePrice')) || 0}
        initialTrackingType={createModalState.initialTrackingType}
        defaultWarehouseId={safeWarehouseValue}
        categories={categories}
        staff={staff}
        onClose={() => setCreateModalState((prev) => ({ ...prev, opened: false }))}
        onCreatedAndReceived={(docNum, productName, qty) => {
          const whObj = warehouses.find((w) => String(w.id) === String(safeWarehouseValue));
          const storeName = whObj?.pointName || whObj?.name || 'iCase';
          setSessionAccepted((prev) => [
            {
              id: generateUuid(),
              docNum,
              storeName,
              modelName: productName,
              trackingType: 'quantity',
              serialOrImei: '',
              quantity: qty,
              condition: 'new',
              batteryHealth: null,
              storage: '',
              purchasePrice: Number(watch('purchasePrice')) || 0,
              retailPrice: Number(watch('retailPrice')) || 0,
              acceptedAt: new Date().toISOString(),
            },
            ...prev,
          ]);
          setValue('modelId', '', { shouldValidate: false });
          setValue('modelName', '', { shouldValidate: false });
          setValue('serialOrImei', '', { shouldValidate: false });
        }}
        onCreated={(createdProduct, selectedTracking) => {
          const normalizedProd: CatalogProduct = {
            ...createdProduct,
            id: String(createdProduct.id),
            categoryId: createdProduct.categoryId ? String(createdProduct.categoryId) : '',
          };
          setLocalProducts((prev) => {
            if (prev.some((p) => String(p.id) === normalizedProd.id)) return prev;
            return [normalizedProd, ...prev];
          });
          applyProductAutofill(normalizedProd, {
            forcedTrackingType: selectedTracking,
            preserveCode: true,
          });
          setDetectionStatus({
            kind: 'builtin_tac',
            tac: cleanImeiDigits(watchedSerialOrImei).slice(0, 8),
            label: normalizedProd.name,
          });
          focusScannerInput();
        }}
      />

      {/* Сканирование камерой телефона через html5-qrcode */}
      <CameraScannerModal
        opened={cameraOpened}
        onClose={() => setCameraOpened(false)}
        closeOnDetect
        zIndex={460}
        onDetected={(code) => {
          handleExternalScan(code);
          return {
            code,
            label: 'Код подставлен в приёмку',
            color: 'teal',
          };
        }}
      />

      {/* Авто-печать ценника pdfme на 1 только что принятую позицию */}
      {autoPrintSingleRows.length > 0 && (
        <Suspense fallback={null}>
          <LazyPriceTagPrintModal
            opened={autoPrintSingleRows.length > 0}
            rows={autoPrintSingleRows}
            currentStore={resolvedCurrentStore}
            zIndex={360}
            onClose={() => {
              setAutoPrintSingleRows([]);
              if (opened) {
                focusScannerInput();
              }
            }}
          />
        </Suspense>
      )}

      {/* Пакетная авто-печать ценников pdfme (сетка А4 / термолента) на партию > 1 шт. */}
      {autoPrintBatchRows.length > 0 && (
        <Suspense fallback={null}>
          <LazyBatchPriceTagModal
            opened={autoPrintBatchRows.length > 0}
            initialRows={autoPrintBatchRows}
            currentStore={resolvedCurrentStore}
            zIndex={360}
            onClose={() => {
              setAutoPrintBatchRows([]);
              if (opened) {
                focusScannerInput();
              }
            }}
          />
        </Suspense>
      )}
    </>
  );
}
