import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { MoneyInput, SafeModal, SafeSelect } from '../../core/ui';
import {
  isExternalImeiDailyLimitReached,
  isValidImeiOrAppleSerial,
  lookupExternalImei,
  type ExternalImeiResult,
} from '../../core/imei';
import { appendCustomFieldsToText, detectKnownBrandFromText, getVisibleDictionaryLabels, mergeBrandOptions, useModuleConfig, type CustomFieldValuesMap } from '../../core/config';
import { CreatableSelect, DynamicCustomFields } from '../../core/ui';
import { cleanHardwareScan } from '../../core/scanner/cleanHardwareScan';
import {
  evaluateAutoAddReadiness,
  extractSimTypeFromText,
  inferSimTypeFromMpnOrModel,
  matchDynamicCategoryForDevice,
  persistSmartLearnedDevice,
  receiveAutoAddSlot,
  resolveDeviceFromScan,
  SIM_TYPE_SELECT_OPTIONS,
  type AutoAddMissingFieldKey,
  type SmartRecognitionBadgeLabel,
} from '../../features/stock/utils/smartDeviceResolver';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import {
  classifyWarehouseZone,
  filterOperationalWarehouses,
  formatOperationalWarehouseLabel,
  useVisibleLocations,
} from '../../hooks/useVisibleLocations';
import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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
  Grid,
  Group,
  Image,
  Kbd,
  Loader,
  NumberInput,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
  useCombobox,
} from '@mantine/core';
import { Dropzone } from '@mantine/dropzone';
import {
  createOperationId,
  executeIdempotentOperation,
  isDuplicateOperationError,
} from '../../core/api/idempotencyGuard';
import { useFeatureFlag } from '../../core/flags';
import { IOS_SAFE_IMAGE_ACCEPT_MIMES } from '../../utils/imageCompression';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm, type FieldErrors } from 'react-hook-form';
import {
  AlertTriangle,
  Barcode,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  ImagePlus,
  ListChecks,
  Lock,
  MessageCircle,
  PackagePlus,
  Pencil,
  Send,
  Plus,
  Printer,
  RotateCcw,
  ScanBarcode,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { supabase } from '../../api/client';
import { usePreorders, useTogglePreorderReady } from '../../api/preorders';
import { useCreateCatalogCategory, useReceiveStock, useSetStockUnitStatus, useUploadDevicePhoto } from '../../api/stock';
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
} from '../../services/marketPricesService';
import { ReceivingMarketPriceAdvisor } from '../../features/market/ReceivingMarketPriceAdvisor';
const LazyBatchPriceTagModal = lazyWithRetry(() =>
  import('../../features/printing/BatchPriceTagModal').then((m) => ({
    default: m.BatchPriceTagModal,
  })),
);
const LazyPriceTagPrintModal = lazyWithRetry(() =>
  import('../../features/printing/PriceTagPrintModal').then((m) => ({
    default: m.PriceTagPrintModal,
  })),
);
import type { PrintTargetKind } from '../../features/printing/PriceTagPrintModal';
import { receivedLineToPrintData } from '../../services/printing/presets';
import { printByTemplateType } from '../../services/printing/printEngine';
import {
  areColorsEquivalent,
  buildUniqueSelectOptions,
  composeCanonicalDeviceProductName,
  extractColorFromText,
  extractStorageFromText,
  extractTacFromImei,
  findMatchingSerializedDeviceProducts,
  findSiblingProductForStorage,
  formatSuggestedTacProductName,
  getOfficialModelSpecs,
  inferBrandFromModelName,
  inferReceivingPresetFromName,
  isAccessoryOrSparePartName,
  lookupQuickReceiveMemoryByModelId,
  lookupTacModel,
  preloadGsmaTacDatabase,
  resolveBestCategoryForDevice,
  saveQuickReceiveMemory,
  buildBilingualColorSuggestOptions,
  buildStorageDropdownOptions,
  STORAGE_CHIP_OPTIONS,
} from '../../services/stock/tacDatabase';
import {
  queryServerDeviceLookup,
  syncServerDeviceHints,
} from '../../services/stock/serverDeviceLookup';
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
} from '../../services/stock/batchReceiveQueue';
import {
  lookupDeviceByCode,
} from '../../services/stock/deviceRecognitionDb';
import {
  buildPreorderReadyClientMessage,
  findMatchingPreorders,
  PreorderMatchBanner,
} from '../../features/stock/PreorderMatchBanner';
import {
  computeReservationExpiryIso,
  saveStockReservation,
} from '../../services/stock/stockReservations';
import { UsedConditionChips } from './UsedConditionChips';
import {
  createInitialInspectionState,
  getInspectionValidation,
  syncInspectionDefectsIntoComment,
  UsedInspectionChecklist,
  type UsedInspectionState,
} from './UsedInspectionChecklist';
import {
  buildTelegramPhoneLink,
  buildWhatsAppLink,
  copyTextToClipboardSafe,
} from '../../utils/messengerLinks';
import {
  clearPersistedState,
  readPersistedState,
  writePersistedState,
} from '../../hooks/usePersistedState';
import { useResponsive } from '../../hooks/useResponsive';
import { CameraScannerModal } from '../scanner/CameraScannerModal';
import { cleanImeiDigits, formatMoney, generateUuid } from '../../utils/format';
import {
  createQuickReceiveSchema,
  normalizeTrackingCode,
  type QuickReceiveFormValues,
  type QuickReceiveParsedValues,
} from '../../validators/receiving.schema';
import { QuickCreateModelModal } from './QuickCreateModelModal';

type CatalogProduct = StockListResponse['products'][number];

const ALL_CATEGORIES_VALUE = '__all__';
export const RECEIVE_DRAFT_STORAGE_KEY = 'crm_draft_receive_v1';
export const RECEIVE_PRINT_KIND_STORAGE_KEY = 'crm_receive_print_kind_v1';

interface StagedInvoiceLine {
  id: string;
  line: ReceiveStockLineInput;
  luhnWarning: boolean;
}

interface PersistedReceivingDraftV1 {
  batchStreamMode: boolean;
  formValues: QuickReceiveFormValues;
  batchQueue: BatchStreamQueueItem[];
  invoiceLines?: StagedInvoiceLine[];
  scannedBoxState: ScannedBoxState | null;
  usedInspectionState: UsedInspectionState;
  usedInspectionOpen: boolean;
}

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
  simType?: string;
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
  categories: rawCategoriesProp,
  suppliers,
  existingProducts,
  existingRows = [],
  activeImeis,
  initialPreset = null,
  onReceived,
}: BulkReceivingModalProps) {
  const { isMobile } = useResponsive();
  const { config: moduleConfig, addOption: addModuleOption } = useModuleConfig();
  const stockCfg = moduleConfig.stock;
  const [receiveCustomFields, setReceiveCustomFields] = useState<CustomFieldValuesMap>({});
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;
  const canViewMarket = perms.canViewCostPrice || perms.canViewAnalytics;
  const marketPricesQuery = useMarketPricesQuery(opened && canViewMarket);

  const smartScannerRef = useRef<HTMLInputElement | null>(null);
  const modelLockedByUserRef = useRef<boolean>(false);
  const lastAutofilledCodeRef = useRef<string>('');
  const [tacDbRevision, setTacDbRevision] = useState<number>(0);
  const categorySelectInputRef = useRef<HTMLInputElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const modelSelectRef = useRef<HTMLInputElement | null>(null);
  const retailInputRef = useRef<HTMLInputElement | null>(null);
  const modelCombobox = useCombobox({
    onDropdownClose: () => modelCombobox.resetSelectedOption(),
  });

  const initialReceiveDraft = useMemo(() => {
    if (initialPreset?.product || initialPreset?.modelQuery) return null;
    const saved = readPersistedState<PersistedReceivingDraftV1 | null>(
      RECEIVE_DRAFT_STORAGE_KEY,
      null,
      'local',
    );
    if (!saved || typeof saved !== 'object' || !saved.formValues) return null;
    const fv = saved.formValues;
    const hasMeaningfulContent = Boolean(
      saved.batchStreamMode ||
        (Array.isArray(saved.batchQueue) && saved.batchQueue.length > 0) ||
        (Array.isArray(saved.invoiceLines) && saved.invoiceLines.length > 0) ||
        saved.scannedBoxState ||
        String(fv.modelName ?? '').trim() ||
        String(fv.serialOrImei ?? '').trim() ||
        String(fv.storage ?? '').trim() ||
        String(fv.color ?? '').trim() ||
        Number(fv.retailPrice) > 0 ||
        Number(fv.purchasePrice) > 0,
    );
    if (!hasMeaningfulContent) return null;
    return saved;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [batchStreamMode, setBatchStreamMode] = useState<boolean>(
    () => Boolean(initialReceiveDraft?.batchStreamMode),
  );
  const [batchQueue, setBatchQueue] = useState<BatchStreamQueueItem[]>(() =>
    Array.isArray(initialReceiveDraft?.batchQueue) ? initialReceiveDraft.batchQueue : [],
  );
  const [invoiceLines, setInvoiceLines] = useState<StagedInvoiceLine[]>(() =>
    Array.isArray(initialReceiveDraft?.invoiceLines) ? initialReceiveDraft.invoiceLines : [],
  );
  const [batchSaveProgress, setBatchSaveProgress] = useState<{ done: number; total: number } | null>(null);
  const [scannerSoundOn, setScannerSoundOn] = useState<boolean>(() => isScannerSoundEnabled());
  const [autoPrintEnabled, setAutoPrintEnabled] = useState<boolean>(() => isReceiveAutoPrintEnabled());
  const [autoAddEnabled, setAutoAddEnabled] = useState<boolean>(() => {
    if (
      typeof window !== 'undefined' &&
      window.localStorage.getItem(receiveAutoAddSlot.key) === null
    ) {
      return stockCfg.logic.defaultAutoAddOnScan;
    }
    return receiveAutoAddSlot.read();
  });
  const [autoAddMissingFields, setAutoAddMissingFields] = useState<string[]>([]);
  const [autoAddMissingKeys, setAutoAddMissingKeys] = useState<AutoAddMissingFieldKey[]>([]);
  const [extraFieldsOpen, setExtraFieldsOpen] = useState<boolean>(() =>
    Boolean(
      initialReceiveDraft?.formValues?.supplierId || initialReceiveDraft?.formValues?.comment,
    ),
  );
  const [scanErrorFlash, setScanErrorFlash] = useState(false);
  const scanFlashTimerRef = useRef<number | null>(null);
  const [autoPrintSingleRows, setAutoPrintSingleRows] = useState<StockRow[]>([]);
  const [autoPrintBatchRows, setAutoPrintBatchRows] = useState<StockRow[]>([]);
  const [receivePrintKind, setReceivePrintKind] = useState<PrintTargetKind>(() => {
    const saved = readPersistedState<string>(RECEIVE_PRINT_KIND_STORAGE_KEY, 'price_tag', 'local');
    return saved === 'label' || saved === 'both' || saved === 'price_tag' ? saved : 'price_tag';
  });
  const [activePrintModalKind, setActivePrintModalKind] = useState<PrintTargetKind>('price_tag');
  const handleReceivePrintKindChange = useCallback((nextKind: PrintTargetKind) => {
    setReceivePrintKind(nextKind);
    writePersistedState<PrintTargetKind>(RECEIVE_PRINT_KIND_STORAGE_KEY, nextKind, 'local');
  }, []);

  const [manualTrackingTouched, setManualTrackingTouched] = useState(false);
  const [autoModeReason, setAutoModeReason] = useState<string | null>(null);
  const [historyOpened, setHistoryOpened] = useState(false);
  const [cameraOpened, setCameraOpened] = useState(false);
  const [printingLabels, setPrintingLabels] = useState(false);

  const [localProducts, setLocalProducts] = useState<CatalogProduct[]>([]);
  const [localCategories, setLocalCategories] = useState<CategoryRecord[]>([]);
  const [selectedBrand, setSelectedBrand] = useState<string>('');
  const categories = useMemo(() => {
    const map = new Map<string, CategoryRecord>();
    for (const c of rawCategoriesProp) map.set(String(c.id), c);
    for (const c of localCategories) map.set(String(c.id), c);
    return Array.from(map.values());
  }, [rawCategoriesProp, localCategories]);
  const [uploadedPhotos, setUploadedPhotos] = useState<UploadedDevicePhoto[]>([]);
  const [detectionStatus, setDetectionStatus] = useState<DetectionStatusState | null>(null);
  const [externalImeiLoading, setExternalImeiLoading] = useState(false);
  const externalImeiLoadingRef = useRef(false);
  const [externalImeiResult, setExternalImeiResult] = useState<ExternalImeiResult | null>(null);
  const externalImeiResultRef = useRef<ExternalImeiResult | null>(null);
  const [smartBoxInput, setSmartBoxInput] = useState('');
  const [scannedBoxState, setScannedBoxState] = useState<ScannedBoxState | null>(() => initialReceiveDraft?.scannedBoxState ?? null);
  const [sessionAccepted, setSessionAccepted] = useState<SessionAcceptedEntry[]>([]);
  const [sessionAcceptedCodes, setSessionAcceptedCodes] = useState<string[]>([]);

  const [createModalState, setCreateModalState] = useState<{
    opened: boolean;
    initialName: string;
    initialBrand: string | null;
    initialSerialEnabled: boolean;
  }>({
    opened: false,
    initialName: '',
    initialBrand: null,
    initialSerialEnabled: true,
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
  const createCategoryMutation = useCreateCatalogCategory();
  const uploadPhotoMutation = useUploadDevicePhoto();
  const setUnitStatusMutation = useSetStockUnitStatus();
  const togglePreorderReadyMutation = useTogglePreorderReady();
  const preordersQuery = usePreorders(null, null);

  const [selectedPreorderId, setSelectedPreorderId] = useState<string | null>(null);
  const [reserveForPreorder, setReserveForPreorder] = useState(false);
  const [fulfilledPreorderIds, setFulfilledPreorderIds] = useState<Set<string>>(() => new Set());
  const [usedInspectionOpen, setUsedInspectionOpen] = useState<boolean>(
    () => Boolean(initialReceiveDraft?.usedInspectionOpen),
  );
  const [usedInspectionState, setUsedInspectionState] = useState<UsedInspectionState>(() =>
    initialReceiveDraft?.usedInspectionState &&
    typeof initialReceiveDraft.usedInspectionState === 'object'
      ? { ...createInitialInspectionState(), ...initialReceiveDraft.usedInspectionState }
      : createInitialInspectionState(),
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
  const categorySelectOptions = categoryBaseOptions;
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

  const brandSelectOptions = useMemo(
    () =>
      mergeBrandOptions(
        getVisibleDictionaryLabels(stockCfg.dictionaries.brands),
        getVisibleDictionaryLabels(moduleConfig.repairs.dictionaries.brands),
        allProducts.map((pr) => pr.brand),
        selectedBrand ? [selectedBrand] : undefined,
      ),
    [
      stockCfg.dictionaries.brands,
      moduleConfig.repairs.dictionaries.brands,
      allProducts,
      selectedBrand,
    ],
  );

  const categoryMap = useMemo(
    () => new Map<string, CategoryRecord>(categories.map((c) => [String(c.id), c])),
    [categories],
  );

  // История и текущие остатки CRM по IMEI и S/N обрабатываются единым резолвером resolveDeviceFromScan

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
    for (const staged of invoiceLines) {
      if (staged.line.trackingType === 'quantity') continue;
      const norm =
        staged.line.trackingType === 'imei'
          ? cleanImeiDigits(staged.line.serialOrImei)
          : normalizeTrackingCode(staged.line.serialOrImei);
      if (norm) set.add(norm);
    }
    return set;
  }, [batchQueue, invoiceLines]);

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
      warehouseId:
        initialReceiveDraft?.formValues?.warehouseId &&
        warehouseOptionSet.has(String(initialReceiveDraft.formValues.warehouseId))
          ? String(initialReceiveDraft.formValues.warehouseId)
          : initialWh,
      trackingType: initialReceiveDraft?.formValues?.trackingType ?? 'imei',
      serialOrImei: initialReceiveDraft?.formValues?.serialOrImei ?? '',
      modelId: initialReceiveDraft?.formValues?.modelId ?? '',
      modelName: initialReceiveDraft?.formValues?.modelName ?? '',
      categoryId: initialReceiveDraft?.formValues?.categoryId ?? '',
      condition: initialReceiveDraft?.formValues?.condition ?? 'new',
      battery: initialReceiveDraft?.formValues?.battery ?? null,
      storage: initialReceiveDraft?.formValues?.storage ?? '',
      quantity: initialReceiveDraft?.formValues?.quantity ?? 1,
      purchasePrice: showCost ? (initialReceiveDraft?.formValues?.purchasePrice ?? '') : '',
      retailPrice: initialReceiveDraft?.formValues?.retailPrice ?? '',
      color: initialReceiveDraft?.formValues?.color ?? '',
      simType: initialReceiveDraft?.formValues?.simType ?? '',
      sourceKind: initialReceiveDraft?.formValues?.sourceKind ?? 'purchase',
      supplierId: initialReceiveDraft?.formValues?.supplierId ?? '',
      comment: initialReceiveDraft?.formValues?.comment ?? '',
      notes: initialReceiveDraft?.formValues?.notes ?? '',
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
  const watchedSupplierId = watch('supplierId') ?? '';
  const watchedColor = watch('color') ?? '';
  const watchedSimType = watch('simType') ?? '';
  const watchedComment = watch('comment') ?? '';
  const watchedNotes = watch('notes') ?? '';
  const watchedQuantity = Math.max(1, Number(watch('quantity')) || 1);
  const watchedPurchasePrice = Number(watch('purchasePrice')) || 0;
  const watchedRetailPrice = Number(watch('retailPrice')) || 0;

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
    if (isMobile) return;
    window.setTimeout(() => {
      // Не перехватываем фокус на лету, если оператор уже начал печатать следующий код в верхнюю строку сканера
      if (
        smartScannerRef.current &&
        document.activeElement === smartScannerRef.current &&
        smartScannerRef.current.value.trim().length > 0
      ) {
        return;
      }
      if (!batchStreamMode && codeInputRef.current) {
        codeInputRef.current.focus();
      } else if (smartScannerRef.current) {
        smartScannerRef.current.focus();
      }
    }, 35);
  }, [batchStreamMode, isMobile]);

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
    const brandLower = selectedBrand.trim().toLowerCase();
    const pool = brandLower
      ? filteredModelProducts.filter((p) => {
          const hay = `${p.brand ?? ''} ${p.name}`.toLowerCase();
          return hay.includes(brandLower);
        })
      : filteredModelProducts;
    const effectivePool = pool.length > 0 ? pool : filteredModelProducts;

    const q = watchedModelName.trim().toLowerCase();
    if (!q) {
      return effectivePool.slice(0, 35);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const matched = effectivePool.filter((p) => {
      const hay = `${p.name} ${p.brand ?? ''} ${p.model ?? ''} ${p.barcode ?? ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
    return matched.slice(0, 35);
  }, [filteredModelProducts, watchedModelName, selectedBrand]);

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
        overrideSimType?: string | null;
        overrideCondition?: 'new' | 'used';
        overrideBattery?: number | null;
        preserveCode?: boolean;
      },
    ) => {
      const prodId = String(product.id);
      const modelMem = lookupQuickReceiveMemoryByModelId(prodId);

      const activeCondition = (opts?.overrideCondition ?? getValues('condition') ?? 'new') as
        | 'new'
        | 'used';
      const inferredCatId = resolveBestCategoryForDevice({
        brand: product.brand,
        modelName: product.name,
        condition: activeCondition,
        categories,
      });
      const resolvedCatId =
        (opts?.overrideCategoryId && categoryIdSet.has(String(opts.overrideCategoryId))
          ? String(opts.overrideCategoryId)
          : '') ||
        (product.categoryId && categoryIdSet.has(String(product.categoryId))
          ? String(product.categoryId)
          : '') ||
        (modelMem?.categoryId && categoryIdSet.has(String(modelMem.categoryId))
          ? String(modelMem.categoryId)
          : '') ||
        (inferredCatId && categoryIdSet.has(String(inferredCatId)) ? String(inferredCatId) : '');

      setValue('modelId', String(prodId), { shouldValidate: true, shouldDirty: true, shouldTouch: true });
      setValue('modelName', product.name, { shouldValidate: true, shouldDirty: true, shouldTouch: true });
      const prodBrand = ((product.brand && product.brand !== 'Смартфон' ? product.brand : '') || detectKnownBrandFromText(product.name, brandSelectOptions) || '').trim();
      if (prodBrand) setSelectedBrand(prodBrand);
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
      setValue('storage', resolvedStorage, { shouldValidate: true, shouldDirty: true });

      const resolvedColor =
        opts?.overrideColor?.trim() ||
        product.color?.trim() ||
        extractColorFromText(product.name) ||
        modelMem?.color?.trim() ||
        '';
      if (resolvedColor) {
        setValue('color', resolvedColor, { shouldValidate: true, shouldDirty: true });
      }

      const resolvedSimType =
        nextTracking === 'quantity'
          ? ''
          : opts?.overrideSimType !== undefined && opts.overrideSimType !== null
            ? opts.overrideSimType.trim()
            : extractSimTypeFromText(product.name) ||
              inferSimTypeFromMpnOrModel({
                modelName: product.name,
                brand: product.brand,
              });
      setValue('simType', resolvedSimType, { shouldValidate: false, shouldDirty: true });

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

        setValue('purchasePrice', nextPurchase && nextPurchase > 0 ? nextPurchase : '', {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
    },
    [
      canViewMarket,
      categories,
      categoryIdSet,
      categoryMap,
      getValues,
      marketPricesQuery.data?.items,
      setValue,
      showCost,
    ],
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
    if ((!curWh || !warehouseOptionSet.has(String(curWh))) && String(curWh ?? '') !== String(initialWh)) {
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
      const savedDraft = readPersistedState<PersistedReceivingDraftV1 | null>(
        RECEIVE_DRAFT_STORAGE_KEY,
        null,
        'local',
      );
      if (savedDraft && savedDraft.formValues) {
        const fv = savedDraft.formValues;
        const hasRealDraft = Boolean(
          savedDraft.batchStreamMode ||
            (Array.isArray(savedDraft.batchQueue) && savedDraft.batchQueue.length > 0) ||
            (Array.isArray(savedDraft.invoiceLines) && savedDraft.invoiceLines.length > 0) ||
            savedDraft.scannedBoxState ||
            String(fv.modelName ?? '').trim() ||
            String(fv.serialOrImei ?? '').trim(),
        );
        if (!hasRealDraft) {
          window.setTimeout(() => {
            smartScannerRef.current?.focus();
          }, 35);
          return;
        }
        setBatchStreamMode(Boolean(savedDraft.batchStreamMode));
        setBatchQueue(Array.isArray(savedDraft.batchQueue) ? savedDraft.batchQueue : []);
        setInvoiceLines(Array.isArray(savedDraft.invoiceLines) ? savedDraft.invoiceLines : []);
        setScannedBoxState(savedDraft.scannedBoxState ?? null);
        setUsedInspectionOpen(Boolean(savedDraft.usedInspectionOpen));
        setUsedInspectionState(
          savedDraft.usedInspectionState && typeof savedDraft.usedInspectionState === 'object'
            ? { ...createInitialInspectionState(), ...savedDraft.usedInspectionState }
            : createInitialInspectionState(),
        );
        reset({
          warehouseId:
            fv.warehouseId && warehouseOptionSet.has(String(fv.warehouseId))
              ? String(fv.warehouseId)
              : String(initialWh),
          trackingType: fv.trackingType ?? 'imei',
          serialOrImei: fv.serialOrImei ?? '',
          modelId: fv.modelId ?? '',
          modelName: fv.modelName ?? '',
          categoryId: fv.categoryId ?? '',
          condition: fv.condition ?? 'new',
          battery: fv.battery ?? null,
          storage: fv.storage ?? '',
          quantity: fv.quantity ?? 1,
          purchasePrice: showCost ? (fv.purchasePrice ?? '') : '',
          retailPrice: fv.retailPrice ?? '',
          color: fv.color ?? '',
          simType: fv.simType ?? '',
          sourceKind: fv.sourceKind ?? 'purchase',
          supplierId: fv.supplierId ?? '',
          comment: fv.comment ?? '',
          notes: fv.notes ?? '',
        });
        // Не блокируем автозаполнение нового IMEI старым черновиком из localStorage
        modelLockedByUserRef.current = false;
      }
      window.setTimeout(() => {
        smartScannerRef.current?.focus();
      }, 35);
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
    reset,
  ]);


  /**
   * Автозаполняет все поля формы приёмки, даже если карточки распознанной модели ещё нет в каталоге
   * (карточка автоматически создастся при нажатии «Принять на склад»).
   */
  const applyInlineModelAutofill = useCallback(
    (params: {
      brand: string;
      modelName: string;
      trackingType: ReceivingTrackingType;
      preferredCategoryId?: string | null;
      storage?: string | null;
      color?: string | null;
      simType?: string | null;
      purchasePrice?: number | null;
      retailPrice?: number | null;
    }) => {
      const cleanName = params.modelName.trim();
      if (!cleanName) return;

      setValue('modelId', '', { shouldValidate: false });
      setValue('modelName', cleanName, {
        shouldValidate: true,
        shouldDirty: true,
        shouldTouch: true,
      });
      setValue('trackingType', params.trackingType, { shouldValidate: true, shouldDirty: true });
      if (params.trackingType !== 'quantity') {
        setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
      }

      const activeCondition = (getValues('condition') ?? 'new') as 'new' | 'used';
      const resolvedCatId =
        matchDynamicCategoryForDevice({
          brand: params.brand,
          modelName: cleanName,
          preferredCategoryId: params.preferredCategoryId,
          condition: activeCondition,
          categories,
        }) || '';
      setValue('categoryId', resolvedCatId, {
        shouldValidate: true,
        shouldDirty: true,
        shouldTouch: Boolean(resolvedCatId),
      });

      const resolvedStorage =
        extractStorageFromText(params.storage) || extractStorageFromText(cleanName) || '';
      setValue('storage', resolvedStorage, { shouldValidate: false, shouldDirty: true });

      const resolvedColor = params.color?.trim() || extractColorFromText(cleanName) || '';
      setValue('color', resolvedColor, { shouldValidate: false, shouldDirty: true });

      const resolvedSim =
        params.trackingType === 'quantity'
          ? ''
          : params.simType !== undefined && params.simType !== null
            ? params.simType.trim()
            : inferSimTypeFromMpnOrModel({
                modelName: cleanName,
                brand: params.brand,
              });
      setValue('simType', resolvedSim, { shouldValidate: false, shouldDirty: true });

      const nextRetail = params.retailPrice && params.retailPrice > 0 ? params.retailPrice : '';
      setValue('retailPrice', nextRetail, { shouldValidate: false, shouldDirty: true });

      if (showCost) {
        const nextPurchase =
          params.purchasePrice && params.purchasePrice > 0 ? params.purchasePrice : '';
        setValue('purchasePrice', nextPurchase, { shouldValidate: false, shouldDirty: true });
      }
    },
    [
      canViewMarket,
      categories,
      categoryIdSet,
      getValues,
      marketPricesQuery.data?.items,
      setValue,
      showCost,
    ],
  );

  /**
   * Проверка IMEI / Apple S/N через внешний IMEI-API (с локальным кэшем 90 дней и таймаутом 5с).
   */
  const runExternalImeiLookup = useCallback(
    async (
      rawCode: string,
      mode: ReceivingTrackingType,
      options?: { manual?: boolean },
    ): Promise<ExternalImeiResult | null> => {
      const stockLogic = moduleConfig.stock.logic;
      if (!stockLogic.externalImeiEnabled) return null;
      const cleanCode =
        mode === 'imei' ? cleanImeiDigits(rawCode) : normalizeTrackingCode(rawCode);
      if (!isValidImeiOrAppleSerial(cleanCode)) {
        if (options?.manual) {
          notifications.show({
            color: 'orange',
            title: 'Неверный код для IMEI-API',
            message: 'Введите корректный 15-значный IMEI или серийный номер Apple (10–12 символов).',
          });
        }
        return null;
      }

      externalImeiLoadingRef.current = true;
      setExternalImeiLoading(true);
      try {
        const res = await lookupExternalImei(cleanCode, {
          endpoint: stockLogic.externalImeiEndpoint,
          provider: stockLogic.externalImeiProvider,
          dailyLimit: stockLogic.externalImeiDailyLimit,
        });

        const currentEntered =
          mode === 'imei'
            ? cleanImeiDigits(getValues('serialOrImei') ?? '')
            : normalizeTrackingCode(getValues('serialOrImei') ?? '');
        if (currentEntered && currentEntered !== cleanCode) {
          return res;
        }

        externalImeiResultRef.current = res;
        setExternalImeiResult(res);

        if (!res) {
          if (options?.manual) {
            const limitHit = isExternalImeiDailyLimitReached(stockLogic.externalImeiDailyLimit);
            notifications.show({
              color: limitHit ? 'orange' : 'yellow',
              title: limitHit ? 'Достигнут дневной лимит IMEI-API' : 'IMEI-API недоступен',
              message: limitHit
                ? `Исчерпан дневной лимит (${stockLogic.externalImeiDailyLimit} запросов/день). Ранее проверенные IMEI по-прежнему работают из кэша.`
                : 'Внешний провайдер не ответил — используйте локальную базу TAC или ручной ввод.',
            });
          }
          return null;
        }

        const displayTitle = formatSuggestedTacProductName({
          brand: res.brand,
          model: res.modelName,
        });
        if (displayTitle) {
          applyInlineModelAutofill({
            brand: res.brand,
            modelName: displayTitle,
            trackingType: mode,
            storage: res.storage || null,
            color: res.color || null,
            simType: res.simType || undefined,
          });
          lastAutofilledCodeRef.current = cleanCode;
          modelLockedByUserRef.current = false;
          setDetectionStatus({
            kind: 'builtin_tac',
            tac: cleanCode.slice(0, 8),
            label: `${displayTitle} (${res.source === 'cache' ? 'IMEI-кэш' : 'IMEI-API'})`,
          });
        } else {
          if (res.storage) {
            setValue('storage', res.storage, { shouldValidate: true, shouldDirty: true });
          }
          if (res.color) {
            setValue('color', res.color, { shouldValidate: true, shouldDirty: true });
          }
          if (res.simType) {
            setValue('simType', res.simType, { shouldValidate: true, shouldDirty: true });
          }
        }

        if (res.fmiStatus === 'ON' || res.simLock === 'LOCKED') {
          notifications.show({
            color: 'red',
            title: 'Блокировка устройства (IMEI-API)',
            message:
              res.fmiStatus === 'ON' && res.simLock === 'LOCKED'
                ? 'Включён Find My iPhone (FMI ON) и SIM-Lock. Автодобавление заблокировано.'
                : res.fmiStatus === 'ON'
                  ? 'Включён Find My iPhone (FMI ON). Автодобавление заблокировано.'
                  : 'Устройство имеет операторский SIM-Lock. Автодобавление заблокировано.',
          });
        }

        return res;
      } finally {
        externalImeiLoadingRef.current = false;
        setExternalImeiLoading(false);
      }
    },
    [applyInlineModelAutofill, getValues, moduleConfig.stock.logic, setValue],
  );

  /**
   * Серверное дообогащение по PostgreSQL RPC `public.device_lookup(p_code)` (`tac_db` + `device_hints` + `units`)
   * с автоматическим fallback на внешний IMEI-API при включённом режиме `auto_on_scan`.
   */
  const enrichFromServerDeviceLookup = useCallback(
    async (digitsOrCode: string, mode: ReceivingTrackingType) => {
      externalImeiResultRef.current = null;
      setExternalImeiResult(null);

      const serverRes = await queryServerDeviceLookup(digitsOrCode);
      const stockLogic = moduleConfig.stock.logic;
      const shouldCallExternalAuto =
        stockLogic.externalImeiEnabled &&
        stockLogic.externalImeiMode === 'auto_on_scan' &&
        isValidImeiOrAppleSerial(digitsOrCode);

      if (!serverRes) {
        if (shouldCallExternalAuto) {
          const ext = await runExternalImeiLookup(digitsOrCode, mode);
          if (ext && ext.fmiStatus !== 'ON' && ext.simLock !== 'LOCKED') {
            tryAutoAddScannedDeviceRef.current();
          }
        }
        return;
      }

      const currentEntered =
        mode === 'imei'
          ? cleanImeiDigits(getValues('serialOrImei') ?? '')
          : normalizeTrackingCode(getValues('serialOrImei') ?? '');
      if (currentEntered !== digitsOrCode) return;

      if (serverRes.existingUnit?.productId) {
        const existingProd = productById.get(String(serverRes.existingUnit.productId));
        const alreadyActive =
          activeCodeSet.has(digitsOrCode) ||
          ['in_stock', 'reserved', 'in_repair'].includes(serverRes.existingUnit.status);
        if (existingProd) {
          applyProductAutofill(existingProd, {
            forcedTrackingType: mode,
            overrideStorage: serverRes.storage || undefined,
            overrideColor: serverRes.color || undefined,
            overrideCondition: alreadyActive ? undefined : 'used',
            preserveCode: true,
          });
        } else if (serverRes.existingUnit.name) {
          applyInlineModelAutofill({
            brand: serverRes.brand,
            modelName: serverRes.existingUnit.name,
            trackingType: mode,
            storage: serverRes.storage,
            color: serverRes.color,
          });
        }
        lastAutofilledCodeRef.current = digitsOrCode;
        modelLockedByUserRef.current = false;
        setDetectionStatus({
          kind: 'crm_history',
          label: serverRes.existingUnit.name || serverRes.modelName,
          alreadyInStock: alreadyActive,
        });
        return;
      }

      if (!serverRes.modelName) {
        if (shouldCallExternalAuto) {
          const ext = await runExternalImeiLookup(digitsOrCode, mode);
          if (ext && ext.fmiStatus !== 'ON' && ext.simLock !== 'LOCKED') {
            tryAutoAddScannedDeviceRef.current();
          }
        }
        return;
      }

      // Если локально модель уже нашлась — мягко дополняем только пустые Память и Цвет из серверной статистики
      const curModelName = String(getValues('modelName') ?? '').trim();
      if (curModelName) {
        if (!String(getValues('storage') ?? '').trim() && serverRes.storage) {
          setValue('storage', serverRes.storage, { shouldValidate: true, shouldDirty: true });
        }
        if (!String(getValues('color') ?? '').trim() && serverRes.color) {
          setValue('color', serverRes.color, { shouldValidate: true, shouldDirty: true });
        }
        return;
      }

      const syntheticTacHit = {
        tac: serverRes.tac || digitsOrCode.slice(0, 8),
        brand: serverRes.brand,
        model: serverRes.modelName,
        source: 'custom' as const,
        storage: serverRes.storage || undefined,
        color: serverRes.color || undefined,
      };
      const displayTitle = formatSuggestedTacProductName({
        brand: serverRes.brand,
        model: serverRes.modelName,
      });
      const deviceMatches = findMatchingSerializedDeviceProducts(
        syntheticTacHit,
        allProducts,
        categories,
      );
      const exactGenericCard =
        deviceMatches.find(
          (p) => !extractStorageFromText(p.name) && !extractColorFromText(p.name),
        ) ?? null;

      if (exactGenericCard) {
        applyProductAutofill(exactGenericCard, {
          forcedTrackingType: mode,
          overrideStorage: serverRes.storage || undefined,
          overrideColor: serverRes.color || undefined,
          preserveCode: true,
        });
        lastAutofilledCodeRef.current = digitsOrCode;
        modelLockedByUserRef.current = false;
        setDetectionStatus({
          kind: 'builtin_tac',
          tac: syntheticTacHit.tac,
          label: exactGenericCard.name,
        });
      } else {
        applyInlineModelAutofill({
          brand: serverRes.brand,
          modelName: displayTitle,
          trackingType: mode,
          storage: serverRes.storage || null,
          color: serverRes.color || null,
        });
        lastAutofilledCodeRef.current = digitsOrCode;
        modelLockedByUserRef.current = false;
        setDetectionStatus({
          kind: 'builtin_tac',
          tac: syntheticTacHit.tac,
          label: displayTitle,
        });
      }
    },
    [
      activeCodeSet,
      allProducts,
      applyInlineModelAutofill,
      applyProductAutofill,
      categories,
      getValues,
      moduleConfig.stock.logic,
      productById,
      runExternalImeiLookup,
      setValue,
    ],
  );

  /**
   * 4-уровневое распознавание IMEI / S/N с полным автозаполнением всех полей:
   * Уровень 1 -> Своя база CRM (остатки и история продаж)
   * Уровень 2 -> Самообучаемая память (`crm_learned_tac_map_v1`, `stock_quick_receive_memory`, `public.device_hints`)
   * Уровень 3 -> Полный справочник GSMA TAC (78 000+ реальных кодов) + нечёткий поиск `fuse.js` или inline-автозаполнение новой карточки
   * Уровень 4 -> Серверный RPC `public.device_lookup` (PostgreSQL `tac_db` + `device_hints` + `units`)
   */
  const runThreeLevelAutofill = useCallback(
    (rawCode: string, mode: ReceivingTrackingType): boolean => {
      const activeCondition = (getValues('condition') ?? 'new') as 'new' | 'used';

      if (mode === 'imei') {
        const digits = cleanImeiDigits(rawCode);
        if (digits.length !== 15) {
          setDetectionStatus(null);
          return false;
        }

        const resolved = resolveDeviceFromScan(digits, {
          categories,
          models: allProducts,
          stockHistory: existingRows,
          condition: activeCondition,
        });

        if (resolved.recognized) {
          const effectiveSim = scannedBoxState?.simType || resolved.simType || '';
          if (resolved.matchedModel) {
            applyProductAutofill(resolved.matchedModel, {
              forcedTrackingType: 'imei',
              overrideCategoryId: resolved.categoryId,
              overrideStorage: resolved.storage,
              overrideColor: resolved.color,
              overrideSimType: effectiveSim,
              overrideRetailPrice: resolved.retailPrice,
              overridePurchasePrice: showCost ? resolved.purchasePrice : undefined,
              overrideCondition:
                resolved.source === 'stock_history'
                  ? activeCodeSet.has(digits)
                    ? resolved.conditionHint
                    : 'used'
                  : undefined,
              overrideBattery:
                resolved.source === 'stock_history' ? resolved.batteryHint : undefined,
              preserveCode: true,
            });
          } else {
            applyInlineModelAutofill({
              brand: resolved.brand,
              modelName: resolved.modelName,
              trackingType: 'imei',
              preferredCategoryId: resolved.categoryId,
              storage: resolved.storage || null,
              color: resolved.color || null,
              simType: effectiveSim,
              purchasePrice: showCost ? resolved.purchasePrice : null,
              retailPrice: resolved.retailPrice,
            });
          }

          lastAutofilledCodeRef.current = digits;
          modelLockedByUserRef.current = false;

          if (resolved.source === 'stock_history') {
            setDetectionStatus({
              kind: 'crm_history',
              label: resolved.modelName,
              alreadyInStock: activeCodeSet.has(digits) || resolved.alreadyInStock,
            });
          } else {
            setDetectionStatus({
              kind: resolved.source === 'learned_tac' ? 'memory_tac' : 'builtin_tac',
              tac: resolved.tac ?? digits.slice(0, 8),
              label: resolved.modelName,
            });
            void enrichFromServerDeviceLookup(digits, 'imei');
          }
          return true;
        }

        const tac = extractTacFromImei(digits) ?? digits.slice(0, 8);
        void enrichFromServerDeviceLookup(digits, 'imei');
        setDetectionStatus({
          kind: 'unmatched',
          tac,
          suggestedName: '',
          message: `Новый TAC ${tac} — выберите модель вручную один раз, и CRM запомнит её`,
        });
        return false;
      }

      if (mode === 'serial') {
        const cleanedSerial = cleanHardwareScan(rawCode) || normalizeTrackingCode(rawCode);
        const normSerial = normalizeTrackingCode(cleanedSerial);
        if (normSerial.length < 6) {
          setDetectionStatus(null);
          return false;
        }

        const resolved = resolveDeviceFromScan(normSerial, {
          categories,
          models: allProducts,
          stockHistory: existingRows,
          condition: activeCondition,
        });

        if (resolved.recognized && resolved.source === 'stock_history') {
          const alreadyActive = activeCodeSet.has(normSerial) || resolved.alreadyInStock;
          if (resolved.matchedModel) {
            applyProductAutofill(resolved.matchedModel, {
              forcedTrackingType: 'serial',
              overrideCategoryId: resolved.categoryId,
              overrideRetailPrice: resolved.retailPrice,
              overridePurchasePrice: showCost ? resolved.purchasePrice : undefined,
              overrideStorage: resolved.storage || undefined,
              overrideColor: resolved.color || undefined,
              overrideSimType: resolved.simType,
              overrideCondition: alreadyActive ? resolved.conditionHint : 'used',
              preserveCode: true,
            });
          } else {
            applyInlineModelAutofill({
              brand: resolved.brand,
              modelName: resolved.modelName,
              trackingType: 'serial',
              preferredCategoryId: resolved.categoryId,
              storage: resolved.storage || null,
              color: resolved.color || null,
              simType: resolved.simType,
              retailPrice: resolved.retailPrice,
              purchasePrice: showCost ? resolved.purchasePrice : null,
            });
          }
          setDetectionStatus({
            kind: 'crm_history',
            label: resolved.modelName,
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
      applyInlineModelAutofill,
      applyProductAutofill,
      categories,
      enrichFromServerDeviceLookup,
      existingRows,
      getValues,
      scannedBoxState?.simType,
      showCost,
    ],
  );

  // Предзагрузка полного справочника 78 000+ GSMA TAC и серверной истории public.device_hints при открытии Приёмки
  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    void Promise.all([preloadGsmaTacDatabase(), syncServerDeviceHints()]).then(([gsmaCount, hintsCount]) => {
      if (!cancelled && (gsmaCount > 0 || hintsCount > 0)) {
        setTacDbRevision((prev) => prev + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [opened]);

  // Если сотрудник ввёл IMEI в первые миллисекунды открытия модалки до распаковки GSMA-индекса — дозаполняем автоматически
  useEffect(() => {
    if (!opened || tacDbRevision === 0 || batchStreamMode) return;
    if (watchedTrackingType !== 'imei') return;
    const digits = cleanImeiDigits(watchedSerialOrImei);
    if (digits.length !== 15) return;
    const curModel = String(getValues('modelName') ?? '').trim();
    if (!curModel || detectionStatus?.kind === 'unmatched') {
      runThreeLevelAutofill(digits, 'imei');
    }
  }, [
    opened,
    tacDbRevision,
    batchStreamMode,
    watchedTrackingType,
    watchedSerialOrImei,
    detectionStatus?.kind,
    getValues,
    runThreeLevelAutofill,
  ]);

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
      const compactDigitsOnly = String(rawScanned ?? '').replace(/[\s\-–—]+/g, '');
      if (/^(?:EID[:#\-=]?\s*)?89\d{28,32}$/i.test(compactDigitsOnly)) {
        playScanWarning();
        setSmartBoxInput('');
        notifications.show({
          color: 'yellow',
          title: 'Отсканирован код eSIM (EID)',
          message:
            'На стикере коробки Apple верхний длинный штрихкод (32 цифры) — это eSIM EID. Наведите сканер чуть ниже на штрихкод IMEI или справа на UPC.',
        });
        focusScannerInput();
        return;
      }
      const normalizedScanCandidate = cleanHardwareScan(rawScanned) || rawScanned;
      const classified = classifySmartCode(normalizedScanCandidate);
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
        const smartBoxResolved = resolveDeviceFromScan(normalizedScanCandidate, {
          categories,
          models: allProducts,
          stockHistory: existingRows,
          condition: (getValues('condition') ?? 'new') as 'new' | 'used',
        });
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
          // Если это несерийный аксессуар (например, адаптер 20W, стекло или чехол по EAN) — переключаем в ветку «Аксессуар»
          const nonSerialProd = match.matchedProduct;
          if (
            nonSerialProd &&
            (!nonSerialProd.trackSerial || isAccessoryOrSparePartName(nonSerialProd.name))
          ) {
            const currentModelId = String(getValues('modelId') ?? '');
            const prevTrackingType = getValues('trackingType');
            const matchedId = String(nonSerialProd.id);
            setValue('condition', 'new', { shouldValidate: true, shouldDirty: true });
            setValue('sourceKind', 'purchase', { shouldDirty: true });
            setValue('battery', null, { shouldValidate: true });
            setValue('storage', '', { shouldValidate: false });
            setValue('color', '', { shouldValidate: false });
            setValue('trackingType', 'quantity', { shouldValidate: true, shouldDirty: true });
            setValue('serialOrImei', classified.value, { shouldValidate: true });
            if (currentModelId === matchedId && prevTrackingType === 'quantity') {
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

          const resolvedBoxSim = smartBoxResolved.simType || match.simType || '';
          const resolvedBoxCat = smartBoxResolved.categoryId ?? match.categoryId;
          if (match.matchedProduct) {
            applyProductAutofill(match.matchedProduct, {
              forcedTrackingType: targetTracking,
              overrideCategoryId: resolvedBoxCat ?? undefined,
              overrideStorage: match.storage || undefined,
              overrideColor: match.color || undefined,
              overrideSimType: resolvedBoxSim,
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
            setValue(
              'categoryId',
              resolvedBoxCat && categoryIdSet.has(String(resolvedBoxCat))
                ? String(resolvedBoxCat)
                : '',
              {
                shouldValidate: true,
                shouldDirty: true,
                shouldTouch: Boolean(resolvedBoxCat),
              },
            );
            setValue('trackingType', targetTracking, { shouldValidate: true, shouldDirty: true });
            setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
            if (match.storage) {
              setValue('storage', match.storage, { shouldValidate: true, shouldDirty: true });
            }
            if (match.color) {
              setValue('color', match.color, { shouldValidate: true, shouldDirty: true });
            }
            setValue('simType', resolvedBoxSim, { shouldValidate: false, shouldDirty: true });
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
            simType: resolvedBoxSim || prev?.simType,
          }));
          // Если в форме уже был отсканирован IMEI перед сканом коробки — проверяем автодобавление
          if (tryAutoAddScannedDeviceRef.current()) {
            return;
          }
          focusScannerInput();
          return;
        }

        // Новый незнакомый EAN / MPN — сохраняем код для автообучения (и региональный SIM, если определён по суффиксу LL/A, CH/A, ZA/A)
        if (smartBoxResolved.simType) {
          setValue('simType', smartBoxResolved.simType, { shouldValidate: false, shouldDirty: true });
        }
        setScannedBoxState((prev) => ({
          ean: classified.type === 'ean' ? classified.value : prev?.ean,
          mpn: classified.type === 'mpn' ? classified.value : prev?.mpn,
          codeValue: classified.value,
          codeType: classified.type as 'ean' | 'mpn',
          matched: false,
          summaryText: classified.value,
          simType: smartBoxResolved.simType || prev?.simType,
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

        // Если модель не закреплена Сканом №1 коробки (или пользователем вручную перед сканом IMEI) — автозаполняем все поля по TAC
        const lockedByBoxScan =
          Boolean(scannedBoxState?.matched) &&
          (Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim()));
        const lockedManuallyBeforeFirstImei =
          modelLockedByUserRef.current &&
          lastAutofilledCodeRef.current === '' &&
          (Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim()));
        if (!lockedByBoxScan && !lockedManuallyBeforeFirstImei) {
          runThreeLevelAutofill(classified.value, 'imei');
        } else if (scannedBoxState?.simType && !String(getValues('simType') ?? '').trim()) {
          setValue('simType', scannedBoxState.simType, { shouldValidate: false, shouldDirty: true });
        }
        if (tryAutoAddScannedDeviceRef.current()) {
          return;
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
          (Boolean(scannedBoxState?.matched) || modelLockedByUserRef.current) &&
          (Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim()));
        if (!alreadyHasModel) {
          runThreeLevelAutofill(classified.value, 'serial');
        }
        if (tryAutoAddScannedDeviceRef.current()) {
          return;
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
      existingRows,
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

  const tryMatchCatalogVariantBySpecs = useCallback(
    (targetStorage: string, targetColor: string) => {
      const modelTitle = String(getValues('modelName') ?? '').trim();
      if (!modelTitle) return;
      const brand = inferBrandFromModelName(modelTitle);
      const candidates = findMatchingSerializedDeviceProducts(
        {
          tac: '00000000',
          brand,
          model: modelTitle,
          source: 'builtin',
          storage: targetStorage || undefined,
          color: targetColor || undefined,
        },
        allProducts,
        categories,
      );
      const filtered = candidates.filter((cand) => {
        const candMem = extractStorageFromText(cand.memory) || extractStorageFromText(cand.name);
        if (targetStorage && candMem && candMem !== targetStorage) return false;
        if (targetStorage && !candMem) return false;
        if (targetColor) {
          const colLower = targetColor.toLowerCase();
          const candColorRaw = cand.color || extractColorFromText(cand.name);
          const matchesCol =
            cand.name.toLowerCase().includes(colLower) ||
            areColorsEquivalent(candColorRaw, targetColor);
          if (!matchesCol) return false;
        }
        return true;
      });
      // Подставляем карточку каталога только если она однозначно подходит под выбранные память/цвет
      if (filtered.length === 1 || (targetStorage && targetColor && filtered.length >= 1)) {
        applyProductAutofill(filtered[0], {
          forcedTrackingType: watchedTrackingType,
          overrideStorage: targetStorage || undefined,
          overrideColor: targetColor || undefined,
          preserveCode: true,
        });
        return true;
      }
      return false;
    },
    [allProducts, applyProductAutofill, categories, getValues, watchedTrackingType],
  );

  const handleStorageChipClick = (chipVal: string, allowToggleOff = true) => {
    const nextStorage = allowToggleOff && watchedStorage === chipVal ? '' : chipVal;
    setValue('storage', nextStorage, { shouldValidate: true, shouldDirty: true });

    if (!nextStorage) return;

    if (watchedModelId) {
      const currentProd = productById.get(String(watchedModelId)) ?? null;
      const sibling = findSiblingProductForStorage(currentProd, nextStorage, allProducts);
      if (sibling && String(sibling.id) !== String(watchedModelId)) {
        applyProductAutofill(sibling, {
          forcedTrackingType: watchedTrackingType,
          overrideStorage: nextStorage,
          preserveCode: true,
        });
        return;
      }
    }

    const matched = tryMatchCatalogVariantBySpecs(nextStorage, watchedColor.trim());
    if (!matched && watchedModelId) {
      const curProd = productById.get(String(watchedModelId));
      const curProdMem =
        extractStorageFromText(curProd?.memory) || extractStorageFromText(curProd?.name);
      if (curProdMem && curProdMem !== nextStorage) {
        const strippedTitle = watchedModelName
          .replace(/(?<![a-zа-яё0-9])(?:64|128|256|512|1024)\s*(?:gb|гб)(?![a-zа-яё0-9])/giu, '')
          .replace(/(?<![a-zа-яё0-9])[12]\s*(?:tb|тб)(?![a-zа-яё0-9])/giu, '')
          .replace(/\s+/g, ' ')
          .trim();
        setValue('modelId', '', { shouldValidate: false, shouldDirty: true });
        if (strippedTitle) {
          setValue('modelName', strippedTitle, { shouldValidate: true, shouldDirty: true });
        }
      }
    }
  };

  const handleColorChipClick = (colorVal: string, allowToggleOff = false) => {
    const trimmedNext = colorVal.trim();
    const isSame = trimmedNext.length > 0 && areColorsEquivalent(watchedColor.trim(), trimmedNext);
    const nextColor = allowToggleOff && isSame ? '' : colorVal;
    setValue('color', nextColor, { shouldValidate: true, shouldDirty: true });
    if (nextColor) {
      const matched = tryMatchCatalogVariantBySpecs(watchedStorage.trim(), nextColor);
      if (!matched && watchedModelId) {
        const curProd = productById.get(String(watchedModelId));
        const curProdCol = curProd?.color || extractColorFromText(curProd?.name);
        if (curProdCol && !areColorsEquivalent(curProdCol, nextColor)) {
          setValue('modelId', '', { shouldValidate: false, shouldDirty: true });
        }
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

    const isAccessoryLine = parsed.trackingType === 'quantity';
    const effectiveCondition: 'new' | 'used' = isAccessoryLine ? 'new' : parsed.condition;
    const trimmedNotes = parsed.notes?.trim() || undefined;

    const canonicalModelName =
      !isAccessoryLine && !resolvedProductId
        ? composeCanonicalDeviceProductName(parsed.modelName, parsed.storage, parsed.color)
        : parsed.modelName.trim();

    return {
      modelName: canonicalModelName,
      productId: resolvedProductId,
      categoryId: resolvedCategoryId,
      brand: selectedBrand.trim() || detectKnownBrandFromText(canonicalModelName, brandSelectOptions) || undefined,
      trackingType: parsed.trackingType,
      serialOrImei: cleanCode,
      quantity: isAccessoryLine ? parsed.quantity : 1,
      imei: parsed.trackingType === 'imei' ? cleanCode : '',
      condition: effectiveCondition,
      batteryHealth: effectiveCondition === 'used' ? parsed.battery : null,
      storage: isAccessoryLine ? undefined : parsed.storage?.trim() || undefined,
      color: isAccessoryLine ? undefined : parsed.color?.trim() || undefined,
      simType: isAccessoryLine ? undefined : parsed.simType?.trim() || undefined,
      note: trimmedNotes,
      diagnostics: effectiveCondition === 'used' ? trimmedNotes : undefined,
      boxEan:
        scannedBoxState?.ean ||
        (isAccessoryLine && /^\d{8,14}$/.test(cleanCode) ? cleanCode : undefined),
      boxMpn: scannedBoxState?.mpn || undefined,
      purchasePrice: showCost ? parsed.purchasePrice : 0,
      retailPrice: parsed.retailPrice,
      photoPaths: effectiveCondition === 'used' ? photoPaths : [],
    };
  };

  const persistLearnedMemoryForLine = (
    line: ReceiveStockLineInput,
    boxCodes?: { ean?: string; mpn?: string },
  ) => {
    const resolvedStorage = line.storage ?? extractStorageFromText(line.modelName);
    const resolvedColor = line.color ?? extractColorFromText(line.modelName);

    // Новое автообучение магазина (crm_learned_ean_map_v1 + crm_learned_tac_map_v1 со слотом createStorageSlot и типом SIM)
    persistSmartLearnedDevice({
      ean: boxCodes?.ean ?? (line.trackingType === 'quantity' && /^\d{12,13}$/.test(line.serialOrImei) ? line.serialOrImei : undefined),
      mpn: boxCodes?.mpn,
      imei: line.trackingType === 'imei' ? line.serialOrImei : undefined,
      modelId: line.productId,
      modelName: line.modelName,
      categoryId: line.categoryId,
      storage: resolvedStorage,
      color: resolvedColor,
      simType: line.simType,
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

  const justSavedCleanRef = useRef<boolean>(false);
  const receivingOperationIdRef = useRef<string>(createOperationId());
  const enableMarketPriceAdvisor = useFeatureFlag('enableMarketPriceAdvisor');

  useEffect(() => {
    if (opened) {
      receivingOperationIdRef.current = createOperationId();
    }
  }, [opened]);

  const finalizeAcceptedLines = (
    warehouseId: string,
    docNum: string,
    acceptedLines: ReceiveStockLineInput[],
    options?: { keepBatchLock?: boolean },
  ) => {
    if (acceptedLines.length === 0) return;
    justSavedCleanRef.current = true;
    receivingOperationIdRef.current = createOperationId();
    clearPersistedState(RECEIVE_DRAFT_STORAGE_KEY, 'local');

    setInvoiceLines([]);
    for (const line of acceptedLines) {
      persistLearnedMemoryForLine(line, {
        ean: line.boxEan ?? scannedBoxState?.ean,
        mpn: line.boxMpn ?? scannedBoxState?.mpn,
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
      modelLockedByUserRef.current = false;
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

    // Авто-печать ценников / этикеток строго на только что принятые позиции
    if (autoPrintEnabled) {
      const printRows = buildAutoPrintStockRows(warehouseId, docNum, acceptedLines);
      setActivePrintModalKind(receivePrintKind);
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
    const opId = receivingOperationIdRef.current;
    try {
      const res = await executeIdempotentOperation(
        opId,
        () =>
          receiveMutation.mutateAsync({
            requestId: opId,
            warehouseId,
            sourceKind,
            supplierId,
            comment,
            uploadedPhotoPaths: photoPaths,
            lines: linesToPost,
          }),
        { kind: 'stock_receive', onDuplicate: 'return-cached' },
      );

      finalizeAcceptedLines(warehouseId, res.docNum, linesToPost);
    } catch (err) {
      if (isDuplicateOperationError(err)) {
        receivingOperationIdRef.current = createOperationId();
        return;
      }
      throw err;
    }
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
    const purchasePrice = showCost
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
    const simTypeVal = String(getValues('simType') ?? '').trim() || undefined;
    const noteVal = String(getValues('notes') ?? '').trim() || undefined;
    const sourceKind = ((getValues('sourceKind') as 'purchase' | 'buyout') || 'purchase');
    const supplierId = String(getValues('supplierId') ?? '').trim() || null;
    const comment = String(getValues('comment') ?? '').trim();
    const photoPaths = condition === 'used' ? uploadedPhotos.map((p) => p.storagePath) : [];

    const canonicalBatchModelName = !resolvedProductId
      ? composeCanonicalDeviceProductName(modelName, storageVal, colorVal)
      : modelName;
    const queueSnapshot = [...batchQueue];
    const lineForQueueItem = (item: BatchStreamQueueItem): ReceiveStockLineInput => ({
      modelName: canonicalBatchModelName,
      productId: resolvedProductId,
      categoryId: resolvedCategoryId,
      brand: selectedBrand.trim() || detectKnownBrandFromText(canonicalBatchModelName, brandSelectOptions) || undefined,
      trackingType: item.submitTrackingType,
      serialOrImei: item.code,
      quantity: 1,
      imei: item.submitTrackingType === 'imei' ? item.code : '',
      condition,
      batteryHealth,
      storage: storageVal,
      color: colorVal,
      simType: simTypeVal,
      note: noteVal,
      diagnostics: condition === 'used' ? noteVal : undefined,
      boxEan: scannedBoxState?.ean || undefined,
      boxMpn: scannedBoxState?.mpn || undefined,
      purchasePrice,
      retailPrice,
      photoPaths,
    });

    const batchLines = queueSnapshot.map(lineForQueueItem);
    const allLinesToPost =
      invoiceLines.length > 0
        ? [...invoiceLines.map((entry) => entry.line), ...batchLines]
        : batchLines;
    const effectiveSourceKind: 'purchase' | 'buyout' = allLinesToPost.every(
      (l) => l.trackingType !== 'quantity' && l.condition === 'used',
    )
      ? 'buyout'
      : sourceKind;
    setBatchSaveProgress({ done: 0, total: allLinesToPost.length });

    const batchOpId = receivingOperationIdRef.current;
    try {
      const res = await executeIdempotentOperation(
        batchOpId,
        () =>
          receiveMutation.mutateAsync({
            requestId: batchOpId,
            warehouseId,
            sourceKind: effectiveSourceKind,
            supplierId,
            comment,
            uploadedPhotoPaths: photoPaths,
            lines: allLinesToPost,
          }),
        { kind: 'stock_receive_batch', onDuplicate: 'return-cached' },
      );
      setBatchSaveProgress({ done: allLinesToPost.length, total: allLinesToPost.length });
      setBatchQueue([]);
      finalizeAcceptedLines(warehouseId, res.docNum, allLinesToPost, { keepBatchLock: true });
    } catch (batchErr) {
      if (isDuplicateOperationError(batchErr)) {
        receivingOperationIdRef.current = createOperationId();
        setBatchSaveProgress(null);
        return;
      }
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

  const resetItemFieldsForNextInvoiceLine = useCallback(() => {
    modelLockedByUserRef.current = false;
    lastAutofilledCodeRef.current = '';
    setValue('serialOrImei', '', { shouldValidate: false });
    setValue('modelId', '', { shouldValidate: false });
    setValue('modelName', '', { shouldValidate: false });
    setValue('categoryId', '', { shouldValidate: false });
    setSelectedBrand('');
    setValue('storage', '', { shouldValidate: false });
    setValue('color', '', { shouldValidate: false });
    setValue('simType', '', { shouldValidate: false });
    setValue('quantity', 1, { shouldValidate: false });
    setValue('retailPrice', '', { shouldValidate: false });
    if (showCost) {
      setValue('purchasePrice', '', { shouldValidate: false });
    }
    setValue('notes', '', { shouldValidate: false });
    const curCond = getValues('condition');
    setValue('battery', curCond === 'used' ? 90 : null, { shouldValidate: false });
    clearErrors();
    setDetectionStatus(null);
    setScannedBoxState(null);
    setSmartBoxInput('');
    setUploadedPhotos([]);
    setUsedInspectionState(createInitialInspectionState());
    setUsedInspectionShowWarning(false);
    setUsedInspectionOverride(false);
    setManualTrackingTouched(false);
    setAutoModeReason(null);
    setAutoAddMissingFields([]);
    setAutoAddMissingKeys([]);
    window.setTimeout(() => {
      smartScannerRef.current?.focus();
    }, 30);
  }, [clearErrors, getValues, setValue, showCost]);

  /**
   * Режим «Автодобавление при распознавании» (`crm_receive_auto_add_v1`):
   * вызывается строго событийно после скана IMEI / S/N (без `useEffect`-циклов).
   * Если заполнены все обязательные поля (IMEI/S/N, Категория, Модель, Цена продажи) —
   * мгновенно переносит устройство в список приёмки, подаёт звуковой сигнал + тост и очищает сканер.
   * Если не хватает цены или категории/модели — плавно переводит фокус на первое пустое поле и подсвечивает его.
   */
  const tryAutoAddScannedDeviceRef = useRef<() => boolean>(() => false);
  tryAutoAddScannedDeviceRef.current = () => {
    if (!autoAddEnabled || batchStreamMode) return false;

    const snapshot = getValues();
    const tracking = (snapshot.trackingType ?? 'imei') as ReceivingTrackingType;
    const rawSerial = String(snapshot.serialOrImei ?? '').trim();
    const normCode =
      tracking === 'imei' ? cleanImeiDigits(rawSerial) : normalizeTrackingCode(rawSerial);

    const codeEntered =
      tracking === 'imei'
        ? normCode.length === 15
        : tracking === 'serial'
          ? normCode.length >= 6
          : Boolean(String(snapshot.modelName ?? '').trim());
    if (!codeEntered) return false;

    const luhnOk = tracking === 'imei' ? isValidImeiLuhn(normCode) : true;
    const isDup =
      tracking !== 'quantity' &&
      (activeCodeSet.has(normCode) || queuedCodeSet.has(normCode));

    if (!luhnOk || isDup) {
      return false;
    }

    const cond = (snapshot.condition ?? 'new') as 'new' | 'used';
    const inspectionWarn =
      cond === 'used' &&
      getInspectionValidation(usedInspectionState).hasCriticalWarning &&
      !usedInspectionOverride;

    const activeExtImei = externalImeiResultRef.current;
    const extMatchesCurrent =
      Boolean(activeExtImei) &&
      activeExtImei?.imei === (tracking === 'imei' ? normCode : normalizeTrackingCode(rawSerial));

    const readiness = evaluateAutoAddReadiness({
      trackingType: tracking,
      serialOrImei: rawSerial,
      luhnValid: luhnOk,
      isDuplicate: isDup,
      categoryId: snapshot.categoryId,
      validCategoryIds: categoryIdSet,
      modelName: snapshot.modelName,
      retailPrice: snapshot.retailPrice,
      condition: cond,
      hasUnconfirmedFmiWarning: inspectionWarn,
      externalImeiFmiStatus: extMatchesCurrent ? activeExtImei?.fmiStatus : null,
      externalImeiSimLock: extMatchesCurrent ? activeExtImei?.simLock : null,
      externalImeiPending: externalImeiLoadingRef.current,
    });

    if (!readiness.ready) {
      setAutoAddMissingFields(readiness.missingLabels);
      setAutoAddMissingKeys(readiness.missingKeys);
      window.setTimeout(() => {
        if (readiness.firstMissingKey === 'category') {
          categorySelectInputRef.current?.focus();
        } else if (readiness.firstMissingKey === 'model') {
          modelSelectRef.current?.focus();
        } else if (readiness.firstMissingKey === 'retailPrice') {
          retailInputRef.current?.focus();
        } else if (readiness.firstMissingKey === 'fmiChecklist') {
          setUsedInspectionOpen(true);
          setUsedInspectionShowWarning(true);
        }
      }, 30);
      return false;
    }

    const parsedCheck = schema.safeParse(snapshot);
    if (!parsedCheck.success) {
      return false;
    }

    const builtLine = buildLinePayload(parsedCheck.data);
    setInvoiceLines((prev) => [
      ...prev,
      {
        id: generateUuid(),
        line: builtLine,
        luhnWarning: false,
      },
    ]);
    justSavedCleanRef.current = false;
    playScanSuccess();
    notifications.show({
      color: 'teal',
      title: 'Добавлено в список приёмки',
      message: `${builtLine.modelName}${builtLine.serialOrImei ? ` • ${builtLine.serialOrImei}` : ''}`,
    });
    resetItemFieldsForNextInvoiceLine();
    return true;
  };

  const onAddInvoiceLineValid = (parsed: QuickReceiveParsedValues) => {
    if (parsed.trackingType !== 'quantity' && parsed.condition === 'used') {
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

    const builtLine = buildLinePayload(parsed);
    const luhnWarning =
      builtLine.trackingType === 'imei' &&
      /^\d{15}$/.test(builtLine.serialOrImei) &&
      !isValidImeiLuhn(builtLine.serialOrImei);

    setInvoiceLines((prev) => {
      if (builtLine.trackingType === 'quantity') {
        const mergeIdx = prev.findIndex(
          (item) =>
            item.line.trackingType === 'quantity' &&
            ((builtLine.productId && item.line.productId === builtLine.productId) ||
              item.line.modelName.toLowerCase() === builtLine.modelName.toLowerCase()) &&
            item.line.serialOrImei === builtLine.serialOrImei &&
            item.line.retailPrice === builtLine.retailPrice &&
            item.line.purchasePrice === builtLine.purchasePrice,
        );
        if (mergeIdx >= 0) {
          const next = [...prev];
          const target = next[mergeIdx];
          next[mergeIdx] = {
            ...target,
            line: {
              ...target.line,
              quantity: target.line.quantity + builtLine.quantity,
            },
          };
          return next;
        }
      }
      return [
        ...prev,
        {
          id: generateUuid(),
          line: builtLine,
          luhnWarning,
        },
      ];
    });

    justSavedCleanRef.current = false;
    playScanSuccess();
    resetItemFieldsForNextInvoiceLine();
  };

  const handleAddCurrentToInvoice = () => {
    if (batchStreamMode) return;
    void handleSubmit(onAddInvoiceLineValid, onSubmitInvalid)();
  };

  const handleAddBatchQueueToInvoice = () => {
    if (batchQueue.length === 0) return;
    const modelName = String(getValues('modelName') ?? '').trim();
    const retailPrice = Number(getValues('retailPrice')) || 0;
    const condition = (getValues('condition') ?? 'new') as 'new' | 'used';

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
    const simTypeVal = String(getValues('simType') ?? '').trim() || undefined;
    const noteVal = String(getValues('notes') ?? '').trim() || undefined;
    const purchasePrice = showCost
      ? Math.max(0, Number(getValues('purchasePrice')) || 0)
      : 0;
    const rawBattery = getValues('battery');
    const batteryHealth =
      condition === 'used' && rawBattery !== null && rawBattery !== undefined && rawBattery !== ''
        ? Number(rawBattery)
        : null;
    const photoPaths = condition === 'used' ? uploadedPhotos.map((p) => p.storagePath) : [];
    const canonicalBatchTitle = !resolvedProductId
      ? composeCanonicalDeviceProductName(modelName, storageVal, colorVal)
      : modelName;

    const stagedFromBatch: StagedInvoiceLine[] = batchQueue.map((item) => ({
      id: generateUuid(),
      luhnWarning: Boolean(item.luhnWarning),
      line: {
        modelName: canonicalBatchTitle,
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
        simType: simTypeVal,
        note: noteVal,
        diagnostics: condition === 'used' ? noteVal : undefined,
        boxEan: scannedBoxState?.ean || undefined,
        boxMpn: scannedBoxState?.mpn || undefined,
        purchasePrice,
        retailPrice,
        photoPaths,
      },
    }));

    setInvoiceLines((prev) => [...prev, ...stagedFromBatch]);
    setBatchQueue([]);
    justSavedCleanRef.current = false;
    playScanSuccess();
    resetItemFieldsForNextInvoiceLine();
  };

  const handleRemoveInvoiceLine = (lineId: string) => {
    setInvoiceLines((prev) => prev.filter((item) => item.id !== lineId));
  };

  const handleReturnInvoiceLineToForm = (lineId: string) => {
    const target = invoiceLines.find((item) => item.id === lineId);
    if (!target) return;
    const { line } = target;
    setInvoiceLines((prev) => prev.filter((item) => item.id !== lineId));
    modelLockedByUserRef.current = true;
    lastAutofilledCodeRef.current = '';
    setValue('trackingType', line.trackingType, { shouldValidate: true, shouldDirty: true });
    setValue('condition', line.condition, { shouldValidate: true, shouldDirty: true });
    setValue('sourceKind', line.condition === 'used' ? 'buyout' : 'purchase', {
      shouldDirty: true,
    });
    setValue('modelId', line.productId ? String(line.productId) : '', { shouldValidate: false });
    setValue('modelName', line.modelName, { shouldValidate: true, shouldDirty: true });
    setValue('categoryId', line.categoryId ? String(line.categoryId) : '', {
      shouldValidate: true,
      shouldDirty: true,
    });
    setValue('serialOrImei', line.serialOrImei, { shouldValidate: true, shouldDirty: true });
    setValue('quantity', line.trackingType === 'quantity' ? line.quantity : 1, {
      shouldValidate: true,
      shouldDirty: true,
    });
    setValue('storage', line.storage ?? '', { shouldValidate: false, shouldDirty: true });
    setValue('color', line.color ?? '', { shouldValidate: false, shouldDirty: true });
    setValue('simType', line.simType ?? '', { shouldValidate: false, shouldDirty: true });
    setValue('battery', line.condition === 'used' ? (line.batteryHealth ?? 90) : null, {
      shouldValidate: true,
    });
    setValue('notes', line.note ?? '', { shouldValidate: false, shouldDirty: true });
    setValue('retailPrice', line.retailPrice > 0 ? line.retailPrice : '', {
      shouldValidate: true,
      shouldDirty: true,
    });
    if (showCost) {
      setValue('purchasePrice', line.purchasePrice > 0 ? line.purchasePrice : '', {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
    setScannedBoxState(
      line.boxEan || line.boxMpn
        ? {
            ean: line.boxEan,
            mpn: line.boxMpn,
            codeValue: line.boxMpn || line.boxEan || '',
            codeType: line.boxMpn ? 'mpn' : 'ean',
            matched: true,
            summaryText: line.modelName,
          }
        : null,
    );
    clearErrors();
  };

  const handlePostStagedInvoice = async () => {
    if (receiveMutation.isPending || invoiceLines.length === 0) return;

    const warehouseId = String(getValues('warehouseId') ?? '').trim();
    if (!warehouseId) {
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Выберите точку приёмки',
        message: 'Укажите точку / склад перед проведением накладной',
      });
      return;
    }

    const linesToCommit: ReceiveStockLineInput[] = invoiceLines.map((item) => item.line);
    const hasPendingFormInput = Boolean(
      String(getValues('modelName') ?? '').trim() ||
        String(getValues('serialOrImei') ?? '').trim(),
    );

    if (hasPendingFormInput) {
      const candidateParse = schema.safeParse(getValues());
      if (!candidateParse.success) {
        void handleSubmit(() => undefined, onSubmitInvalid)();
        return;
      }
      const parsedPending = candidateParse.data;
      if (parsedPending.trackingType !== 'quantity' && parsedPending.condition === 'used') {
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
      linesToCommit.push(buildLinePayload(parsedPending));
    }

    const allUsed = linesToCommit.every(
      (l) => l.trackingType !== 'quantity' && l.condition === 'used',
    );
    const resolvedSourceKind: 'purchase' | 'buyout' = allUsed ? 'buyout' : 'purchase';
    const supplierId = String(getValues('supplierId') ?? '').trim() || null;
    const comment = String(getValues('comment') ?? '').trim();

    try {
      await postLinesToBackend(
        warehouseId,
        resolvedSourceKind,
        supplierId,
        comment,
        linesToCommit,
      );
      resetItemFieldsForNextInvoiceLine();
    } catch (err) {
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Ошибка проведения накладной',
        message: err instanceof Error ? err.message : 'Проверьте позиции накладной и повторите попытку',
      });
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
      const combinedLines =
        invoiceLines.length > 0
          ? [...invoiceLines.map((item) => item.line), currentLine]
          : [currentLine];
      const allUsed = combinedLines.every(
        (l) => l.trackingType !== 'quantity' && l.condition === 'used',
      );
      await postLinesToBackend(
        parsed.warehouseId,
        allUsed ? 'buyout' : 'purchase',
        parsed.supplierId || null,
        parsed.comment || '',
        combinedLines,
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

    const lockedModelPresent =
      (Boolean(scannedBoxState?.matched) || modelLockedByUserRef.current) &&
      (Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim()));
    if (!lockedModelPresent) {
      if (watchedTrackingType === 'imei') {
        const digits = cleanImeiDigits(raw);
        if (digits.length === 15) {
          runThreeLevelAutofill(digits, 'imei');
        }
      } else if (watchedTrackingType === 'serial') {
        runThreeLevelAutofill(raw, 'serial');
      }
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

  const buildSessionAcceptedStockRows = (): StockRow[] => {
    if (sessionAccepted.length === 0) return [];
    const whId = String(getValues('warehouseId') ?? '').trim() || String(initialWh);
    const asLines: ReceiveStockLineInput[] = sessionAccepted.map((entry) => ({
      modelName: entry.modelName,
      productId: null,
      categoryId: null,
      trackingType: entry.trackingType,
      serialOrImei: entry.serialOrImei,
      quantity: entry.quantity,
      imei: entry.trackingType === 'imei' ? entry.serialOrImei : '',
      condition: entry.condition,
      batteryHealth: entry.batteryHealth,
      storage: entry.storage || undefined,
      purchasePrice: entry.purchasePrice,
      retailPrice: entry.retailPrice,
    }));
    return buildAutoPrintStockRows(whId, sessionAccepted[0]?.docNum || 'ПН', asLines);
  };

  const openReceivePrintModalForRows = (rowsToPrint: StockRow[], targetKind: PrintTargetKind) => {
    if (rowsToPrint.length === 0) return;
    setActivePrintModalKind(targetKind);
    if (rowsToPrint.length === 1) {
      setAutoPrintBatchRows([]);
      setAutoPrintSingleRows(rowsToPrint);
    } else {
      setAutoPrintSingleRows([]);
      setAutoPrintBatchRows(rowsToPrint);
    }
  };

  const handleOpenSessionPrintModal = (overrideKind?: PrintTargetKind) => {
    const rowsToPrint = buildSessionAcceptedStockRows();
    if (rowsToPrint.length === 0) return;
    openReceivePrintModalForRows(rowsToPrint, overrideKind ?? receivePrintKind);
  };

  const handleOpenManualReceivePrint = (overrideKind?: PrintTargetKind) => {
    const targetKind = overrideKind ?? receivePrintKind;
    const draftLines: ReceiveStockLineInput[] = invoiceLines.map((item) => item.line);

    const rawModelId = String(getValues('modelId') ?? '').trim();
    const selectedProd = rawModelId ? productById.get(rawModelId) : undefined;
    const rawModelName =
      String(getValues('modelName') ?? '').trim() || selectedProd?.name?.trim() || '';
    const tracking = (getValues('trackingType') ?? 'imei') as ReceivingTrackingType;
    const condition = (getValues('condition') ?? 'new') as 'new' | 'used';
    const storageVal =
      String(getValues('storage') ?? '').trim() || selectedProd?.memory?.trim() || undefined;
    const colorVal =
      String(getValues('color') ?? '').trim() || selectedProd?.color?.trim() || undefined;
    const simTypeVal = String(getValues('simType') ?? '').trim() || undefined;
    const noteVal = String(getValues('notes') ?? '').trim() || undefined;
    const rawCat = String(getValues('categoryId') ?? '').trim();
    const resolvedCategoryId =
      (rawCat && categoryIdSet.has(rawCat) ? rawCat : null) ||
      (selectedProd?.categoryId ? String(selectedProd.categoryId) : null);
    const rawRetail = Number(getValues('retailPrice')) || 0;
    const effectiveRetail = rawRetail > 0 ? rawRetail : (selectedProd?.price ?? 0);
    const effectivePurchase = showCost
      ? Math.max(0, Number(getValues('purchasePrice')) || 0)
      : 0;
    const rawBattery = getValues('battery');
    const batteryHealth =
      condition === 'used' && rawBattery !== null && rawBattery !== undefined && rawBattery !== ''
        ? Number(rawBattery)
        : null;

    if (batchStreamMode) {
      if (rawModelName) {
        const canonicalTitle = !selectedProd
          ? composeCanonicalDeviceProductName(rawModelName, storageVal, colorVal)
          : rawModelName;
        if (batchQueue.length > 0) {
          for (const qItem of batchQueue) {
            draftLines.push({
              modelName: canonicalTitle,
              productId: selectedProd ? String(selectedProd.id) : null,
              categoryId: resolvedCategoryId,
              trackingType: qItem.submitTrackingType,
              serialOrImei: qItem.code,
              quantity: 1,
              imei: qItem.submitTrackingType === 'imei' ? qItem.code : '',
              condition,
              batteryHealth,
              storage: storageVal,
              color: colorVal,
              simType: simTypeVal,
              note: noteVal,
              purchasePrice: effectivePurchase,
              retailPrice: effectiveRetail,
            });
          }
        } else {
          draftLines.push({
            modelName: canonicalTitle,
            productId: selectedProd ? String(selectedProd.id) : null,
            categoryId: resolvedCategoryId,
            trackingType: tracking,
            serialOrImei: '',
            quantity: 1,
            imei: '',
            condition,
            batteryHealth,
            storage: storageVal,
            color: colorVal,
            simType: simTypeVal,
            note: noteVal,
            purchasePrice: effectivePurchase,
            retailPrice: effectiveRetail,
          });
        }
      }
    } else if (rawModelName) {
      const rawCode = String(getValues('serialOrImei') ?? '').trim();
      const normCode =
        tracking === 'imei'
          ? cleanImeiDigits(rawCode)
          : tracking === 'serial'
            ? normalizeTrackingCode(rawCode)
            : rawCode || selectedProd?.barcode || '';
      const canonicalTitle =
        !selectedProd && tracking !== 'quantity'
          ? composeCanonicalDeviceProductName(rawModelName, storageVal, colorVal)
          : rawModelName;
      const qty = tracking === 'quantity' ? Math.max(1, Number(getValues('quantity')) || 1) : 1;

      draftLines.push({
        modelName: canonicalTitle,
        productId: selectedProd ? String(selectedProd.id) : null,
        categoryId: resolvedCategoryId,
        trackingType: tracking,
        serialOrImei: normCode,
        quantity: qty,
        imei: tracking === 'imei' ? normCode : '',
        condition,
        batteryHealth,
        storage: storageVal,
        color: colorVal,
        simType: simTypeVal,
        note: noteVal,
        purchasePrice: effectivePurchase,
        retailPrice: effectiveRetail,
      });
    }

    if (draftLines.length > 0) {
      const whId = String(getValues('warehouseId') ?? '').trim() || String(initialWh);
      const printRows = buildAutoPrintStockRows(whId, 'ПРИЕМКА', draftLines);
      openReceivePrintModalForRows(printRows, targetKind);
      return;
    }

    if (sessionAccepted.length > 0) {
      openReceivePrintModalForRows(buildSessionAcceptedStockRows(), targetKind);
      return;
    }

    notifications.show({
      color: 'orange',
      title: 'Сначала выберите или отсканируйте товар',
      message:
        'Отсканируйте штрихкод / IMEI или выберите модель, чтобы открыть печать ценника или этикетки.',
    });
    if (modelSelectRef.current) {
      modelSelectRef.current.focus();
    } else {
      smartScannerRef.current?.focus();
    }
  };

  const hasReceiveDraftContent = useMemo(
    () =>
      Boolean(
        batchStreamMode ||
          batchQueue.length > 0 ||
          invoiceLines.length > 0 ||
          scannedBoxState ||
          watchedModelName.trim() ||
          watchedSerialOrImei.trim() ||
          watchedStorage.trim() ||
          watchedColor.trim() ||
          watchedSupplierId.trim() ||
          watchedComment.trim() ||
          watchedNotes.trim() ||
          watchedCondition === 'used' ||
          watchedPurchasePrice > 0 ||
          watchedRetailPrice > 0 ||
          usedInspectionValidation.checkedCount > 0,
      ),
    [
      batchQueue.length,
      batchStreamMode,
      invoiceLines.length,
      scannedBoxState,
      usedInspectionValidation.checkedCount,
      watchedColor,
      watchedComment,
      watchedCondition,
      watchedModelName,
      watchedNotes,
      watchedPurchasePrice,
      watchedRetailPrice,
      watchedSerialOrImei,
      watchedStorage,
      watchedSupplierId,
    ],
  );

  const flushReceiveDraftRef = useRef<() => void>(() => undefined);
  flushReceiveDraftRef.current = () => {
    if (justSavedCleanRef.current) return;
    if (!hasReceiveDraftContent) {
      clearPersistedState(RECEIVE_DRAFT_STORAGE_KEY, 'local');
      return;
    }
    const snapshotValues = getValues();
    writePersistedState<PersistedReceivingDraftV1>(
      RECEIVE_DRAFT_STORAGE_KEY,
      {
        batchStreamMode,
        formValues: {
          ...snapshotValues,
          purchasePrice: showCost ? snapshotValues.purchasePrice : '',
        },
        batchQueue,
        invoiceLines,
        scannedBoxState,
        usedInspectionState,
        usedInspectionOpen,
      },
      'local',
    );
  };

  // Автосохранение черновика незавершённой приёмки в localStorage (crm_draft_receive_v1) с debounce 220мс
  useEffect(() => {
    if (!opened) return undefined;
    if (justSavedCleanRef.current) {
      if (watchedSerialOrImei.trim() || batchQueue.length > 0 || invoiceLines.length > 0 || watchedNotes.trim()) {
        justSavedCleanRef.current = false;
      } else {
        return undefined;
      }
    }

    if (!hasReceiveDraftContent) {
      clearPersistedState(RECEIVE_DRAFT_STORAGE_KEY, 'local');
      return undefined;
    }

    const onPageHide = () => flushReceiveDraftRef.current();
    const timerId = window.setTimeout(onPageHide, 220);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [
    opened,
    hasReceiveDraftContent,
    batchStreamMode,
    batchQueue,
    invoiceLines,
    scannedBoxState,
    usedInspectionState,
    usedInspectionOpen,
    watchedWarehouseId,
    watchedTrackingType,
    watchedSerialOrImei,
    watchedModelId,
    watchedModelName,
    watchedCategoryId,
    watchedCondition,
    watchedBattery,
    watchedStorage,
    watchedQuantity,
    watchedPurchasePrice,
    watchedRetailPrice,
    watchedColor,
    watchedSupplierId,
    watchedComment,
    watchedNotes,
    showCost,
    getValues,
  ]);

  const handleClearReceiveForm = useCallback(() => {
    justSavedCleanRef.current = false;
    clearPersistedState(RECEIVE_DRAFT_STORAGE_KEY, 'local');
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
      simType: '',
      sourceKind: 'purchase',
      supplierId: '',
      comment: '',
      notes: '',
    });
    modelLockedByUserRef.current = false;
    lastAutofilledCodeRef.current = '';
    setSelectedBrand('');
    setBatchStreamMode(false);
    setBatchQueue([]);
    setInvoiceLines([]);
    setDetectionStatus(null);
    setScannedBoxState(null);
    setSmartBoxInput('');
    setUploadedPhotos([]);
    setReserveForPreorder(false);
    setSelectedPreorderId(null);
    setScanErrorFlash(false);
    setUsedInspectionOpen(false);
    setUsedInspectionState(createInitialInspectionState());
    setUsedInspectionShowWarning(false);
    setUsedInspectionOverride(false);
    setManualTrackingTouched(false);
    setAutoModeReason(null);
    setAutoAddMissingFields([]);
    setAutoAddMissingKeys([]);
    window.setTimeout(() => {
      smartScannerRef.current?.focus();
    }, 30);
  }, [initialWh, reset]);

  const handleCloseModal = () => {
    // Если форма была только что успешно проведена на склад — сбрасываем остаточные поля сессии.
    // Если приёмка НЕ завершена — синхронно сбрасываем накопленный черновик crm_draft_receive_v1 в localStorage!
    if (justSavedCleanRef.current) {
      handleClearReceiveForm();
    } else {
      flushReceiveDraftRef.current();
    }
    setSmartBoxInput('');
    setBatchSaveProgress(null);
    setScanErrorFlash(false);
    setSessionAccepted([]);
    setSessionAcceptedCodes([]);
    setFulfilledPreorderIds(new Set());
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
      : null;

  const safeSupplierValue =
    watchedSupplierId && supplierIdSet.has(String(watchedSupplierId))
      ? String(watchedSupplierId)
      : null;

  const sessionTotalUnits = useMemo(
    () => sessionAccepted.reduce((sum, e) => sum + e.quantity, 0),
    [sessionAccepted],
  );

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
  const showLiveLuhnValid =
    watchedTrackingType === 'imei' &&
    liveCleanImeiDigits.length === 15 &&
    isValidImeiLuhn(liveCleanImeiDigits);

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

  const marginSummary = useMemo(() => {
    if (!showCost || watchedRetailPrice <= 0 || watchedPurchasePrice <= 0) return null;
    const diffRub = Math.round(watchedRetailPrice - watchedPurchasePrice);
    const pct = Math.round(((watchedRetailPrice - watchedPurchasePrice) / watchedRetailPrice) * 100);
    const color: 'teal' | 'yellow' | 'red' =
      diffRub <= 0 ? 'red' : pct < 12 ? 'yellow' : 'teal';
    const sign = diffRub >= 0 ? '+' : '−';
    return {
      diffRub,
      pct,
      color,
      label: `${sign}${formatMoney(Math.abs(diffRub))} • ${pct}%`,
    };
  }, [showCost, watchedPurchasePrice, watchedRetailPrice]);

  const activeOfficialSpecs = useMemo(
    () => getOfficialModelSpecs(watchedModelName),
    [watchedModelName],
  );

  const configuredSimTypes = useMemo(() => {
    const fromCfg = getVisibleDictionaryLabels(stockCfg.dictionaries.simTypes);
    return fromCfg.length > 0 ? fromCfg : SIM_TYPE_SELECT_OPTIONS.map((o) => o.value);
  }, [stockCfg.dictionaries.simTypes]);

  const configuredSupplierHints = useMemo(
    () => getVisibleDictionaryLabels(stockCfg.dictionaries.suppliers),
    [stockCfg.dictionaries.suppliers],
  );

  const quickStorageChips = useMemo(() => {
    const cfgMemories = getVisibleDictionaryLabels(stockCfg.dictionaries.memories);
    if (activeOfficialSpecs && activeOfficialSpecs.memories.length > 0) {
      const officialFiltered = STORAGE_CHIP_OPTIONS.filter((chip) =>
        activeOfficialSpecs.memories.includes(chip.value),
      );
      const knownStandard = new Set(STORAGE_CHIP_OPTIONS.map((c) => c.value.toLowerCase()));
      const extraUserMemories = cfgMemories
        .filter((m) => !knownStandard.has(m.toLowerCase()))
        .map((m) => ({ value: m, label: m }));
      return [...officialFiltered, ...extraUserMemories];
    }
    if (cfgMemories.length > 0) {
      return cfgMemories.map((m) => {
        const std = STORAGE_CHIP_OPTIONS.find((c) => c.value.toLowerCase() === m.toLowerCase());
        return std ?? { value: m, label: m };
      });
    }
    return [...STORAGE_CHIP_OPTIONS];
  }, [activeOfficialSpecs, stockCfg.dictionaries.memories]);

  const storageDropdownOptions = useMemo(
    () => buildStorageDropdownOptions(quickStorageChips),
    [quickStorageChips],
  );

  const colorSuggestOptions = useMemo(
    () =>
      buildBilingualColorSuggestOptions({
        officialColors: activeOfficialSpecs?.colors,
        configuredColors: getVisibleDictionaryLabels(stockCfg.dictionaries.colors),
        catalogColors: allProducts.map((pr) => pr.color),
      }),
    [activeOfficialSpecs, stockCfg.dictionaries.colors, allProducts],
  );

  const selectedWarehouseDisplay = useMemo(() => {
    const found = safeWarehouseValue
      ? warehouses.find((w) => String(w.id) === String(safeWarehouseValue))
      : null;
    return found ? formatOperationalWarehouseLabel(found) : resolvedCurrentStore?.name || 'Точка не выбрана';
  }, [resolvedCurrentStore?.name, safeWarehouseValue, warehouses]);

  const activeProductBranch: 'new' | 'used' | 'accessory' =
    !batchStreamMode && watchedTrackingType === 'quantity'
      ? 'accessory'
      : watchedCondition === 'used'
        ? 'used'
        : 'new';

  const singleLineUnits = watchedTrackingType === 'quantity' ? watchedQuantity : 1;
  const singleLineTotalRub = singleLineUnits * Math.max(0, watchedRetailPrice);
  const batchTotalRetailRub = batchQueue.length * Math.max(0, watchedRetailPrice);
  const invoiceTotalUnits = useMemo(
    () =>
      invoiceLines.reduce(
        (sum, item) => sum + (item.line.trackingType === 'quantity' ? item.line.quantity : 1),
        0,
      ),
    [invoiceLines],
  );
  const invoiceTotalRetailRub = useMemo(
    () =>
      invoiceLines.reduce(
        (sum, item) =>
          sum +
          (item.line.trackingType === 'quantity' ? item.line.quantity : 1) *
            Math.max(0, item.line.retailPrice),
        0,
      ),
    [invoiceLines],
  );
  const invoiceTotalPurchaseRub = useMemo(
    () =>
      showCost
        ? invoiceLines.reduce(
            (sum, item) =>
              sum +
              (item.line.trackingType === 'quantity' ? item.line.quantity : 1) *
                Math.max(0, item.line.purchasePrice),
            0,
          )
        : 0,
    [invoiceLines, showCost],
  );
  const invoiceLuhnWarningsCount = useMemo(
    () => invoiceLines.filter((item) => item.luhnWarning).length,
    [invoiceLines],
  );

  const handleSmartScannerEnter = useCallback(
    (rawInput: string) => {
      const val = rawInput.trim();
      if (!val) return;
      if (batchStreamMode) {
        const classified = classifySmartCode(val);
        const isKnownBox =
          classified.type === 'ean' ||
          (classified.type === 'mpn' &&
            Boolean(lookupDeviceByCode(classified, allProducts, categories)));
        if (isKnownBox) {
          handleExternalScan(val);
          return;
        }
        const digits = cleanImeiDigits(val);
        const hasLockedModel =
          Boolean(getValues('modelId')) || Boolean(String(getValues('modelName') ?? '').trim());
        if (!hasLockedModel && digits.length === 15) {
          runThreeLevelAutofill(digits, 'imei');
        }
        setSmartBoxInput('');
        processBatchQueueScan(val);
        return;
      }
      handleExternalScan(val);
    },
    [
      allProducts,
      batchStreamMode,
      categories,
      getValues,
      handleExternalScan,
      processBatchQueueScan,
      runThreeLevelAutofill,
    ],
  );

  const openQuickCreateModel = useCallback(
    (overrideName?: string) => {
      const candidateName = (
        overrideName ??
        (watchedModelName.trim() ||
          (detectionStatus?.kind === 'unmatched' ? detectionStatus.suggestedName : ''))
      ).trim();
      const digits = cleanImeiDigits(watchedSerialOrImei);
      const tacBrand = digits.length >= 8 ? (lookupTacModel(digits)?.brand ?? null) : null;
      const inferred = inferReceivingPresetFromName(candidateName, categories);
      const serialDefault = inferred
        ? inferred.trackingType !== 'quantity'
        : watchedTrackingType !== 'quantity';

      modelCombobox.closeDropdown();
      setCreateModalState({
        opened: true,
        initialName: candidateName,
        initialBrand: selectedBrand.trim() || tacBrand || detectKnownBrandFromText(candidateName, brandSelectOptions) || null,
        initialSerialEnabled: serialDefault,
      });
    },
    [
      categories,
      detectionStatus,
      modelCombobox,
      watchedModelName,
      watchedSerialOrImei,
      watchedTrackingType,
    ],
  );

  const scannerRecognitionBadge = useMemo<{
    label: SmartRecognitionBadgeLabel;
    color: 'teal' | 'blue' | 'orange' | 'gray';
  } | null>(() => {
    if (scannedBoxState?.matched) {
      return {
        label: scannedBoxState.codeType === 'mpn' ? 'Распознано по MPN' : 'Распознано по EAN',
        color: 'teal',
      };
    }
    if (scannedBoxState && !scannedBoxState.matched) {
      return { label: 'Новое устройство', color: 'blue' };
    }
    if (detectionStatus) {
      if (detectionStatus.kind === 'builtin_tac' || detectionStatus.kind === 'memory_tac') {
        return { label: 'Распознано по IMEI/TAC', color: 'teal' };
      }
      if (detectionStatus.kind === 'crm_history') {
        return {
          label: 'Распознано по истории CRM',
          color: detectionStatus.alreadyInStock ? 'orange' : 'blue',
        };
      }
      if (detectionStatus.kind === 'barcode') {
        return { label: 'Распознано по EAN', color: 'teal' };
      }
      if (detectionStatus.kind === 'unmatched') {
        return { label: 'Новое устройство', color: 'gray' };
      }
    }
    return null;
  }, [detectionStatus, scannedBoxState]);

  const hasScannerStatusBanner = Boolean(
    scannedBoxState ||
      (!batchStreamMode && showLiveLuhnWarning) ||
      (!batchStreamMode && liveDuplicateStockInfo) ||
      detectionStatus ||
      externalImeiLoading ||
      externalImeiResult ||
      (autoAddEnabled && autoAddMissingFields.length > 0) ||
      (safeWarehouseValue && warehouseZoneById.get(safeWarehouseValue) === 'service'),
  );

  return (
    <>
      <SafeModal
      closeOnClickOutside={false}
        opened={opened}
        onClose={handleCloseModal}
        fullScreen={isMobile}
        size={1080}
        padding={0}
        withCloseButton={false}
        centered={!isMobile}
        radius={isMobile ? 0 : 'lg'}
        styles={{
          content: {
            display: 'flex',
            flexDirection: 'column',
            maxHeight: isMobile ? '100dvh' : 'calc(100dvh - 32px)',
            overflow: 'hidden',
            backgroundColor: '#F8FAFC',
            border: isMobile ? 'none' : '1px solid #E2E8F0',
          },
          body: {
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            minHeight: 0,
            padding: 0,
            overflow: 'hidden',
          },
        }}
      >
        <form
          onSubmit={handleSubmit(onSubmitValid, onSubmitInvalid)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              if (batchStreamMode && batchQueue.length > 0) {
                void handleSaveBatchStream();
              } else if (invoiceLines.length > 0) {
                void handlePostStagedInvoice();
              } else {
                void handleSubmit(onSubmitValid, onSubmitInvalid)();
              }
            }
          }}
          noValidate
          style={{
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          {/* ═══ ШАГ 1: Фиксированная шапка + Умная полоса сканера («Scanner-First») ═══ */}
          <Box
            style={{
              flexShrink: 0,
              backgroundColor: '#FFFFFF',
              borderBottom: '1px solid #E2E8F0',
            }}
          >
            {/* 1. Компактная шапка (в 1 строку на десктопе) */}
            <Box
              px={isMobile ? 12 : 20}
              py={isMobile ? 10 : 12}
              style={{ borderBottom: '1px solid #F1F5F9' }}
            >
              {isMobile ? (
                <Stack gap={8}>
                  <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                    <Group gap={8} align="center" wrap="nowrap" style={{ minWidth: 0 }}>
                      <PackagePlus size={19} color="#2563EB" style={{ flexShrink: 0 }} />
                      <Text fw={700} size="md" c="#0F172A" truncate>
                        Приёмка товара
                      </Text>
                    </Group>

                    <Group gap={6} wrap="nowrap">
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
                          if (next) playScanSuccess();
                        }}
                      >
                        {scannerSoundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
                      </ActionIcon>

                      <ActionIcon
                        type="button"
                        variant="subtle"
                        color="gray"
                        size="md"
                        radius="md"
                        aria-label="Закрыть окно приёмки"
                        onClick={handleCloseModal}
                      >
                        <X size={18} />
                      </ActionIcon>
                    </Group>
                  </Group>

                  <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                    <SegmentedControl
                      style={{ flex: '1 0 auto' }}
                      size="xs"
                      radius="md"
                      color={batchStreamMode ? 'teal' : 'blue'}
                      data-testid="receiving-mode-segmented"
                      value={batchStreamMode ? 'batch' : 'single'}
                      onChange={(val) => {
                        const enabled = val === 'batch';
                        setBatchStreamMode(enabled);
                        if (enabled && getValues('trackingType') === 'quantity') {
                          setValue('trackingType', 'imei', {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                        }
                        window.setTimeout(() => {
                          smartScannerRef.current?.focus();
                        }, 35);
                      }}
                      data={[
                        { label: 'Одиночная', value: 'single' },
                        { label: 'Поточная партия', value: 'batch' },
                      ]}
                    />

                    <Switch
                      size="xs"
                      color="teal"
                      checked={autoAddEnabled}
                      data-testid="receive-auto-add-switch"
                      aria-label="Автодобавление"
                      label={
                        <Text size="xs" fw={600} c="#334155">
                          Автодобавление
                        </Text>
                      }
                      onChange={(e) => {
                        const next = e.currentTarget.checked;
                        setAutoAddEnabled(next);
                        receiveAutoAddSlot.write(next);
                        if (!next) {
                          setAutoAddMissingFields([]);
                          setAutoAddMissingKeys([]);
                        }
                      }}
                    />
                  </Group>

                  <Controller
                    control={control}
                    name="warehouseId"
                    render={({ field }) => (
                      <SafeSelect
                        size="xs"
                        aria-label="Точка приёмки"
                        placeholder="Выберите точку / склад"
                        comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                        value={safeWarehouseValue}
                        onChange={(val) => field.onChange(val ? String(val) : '')}
                        data={warehouseOptions}
                        error={errors.warehouseId?.message}
                      />
                    )}
                  />
                </Stack>
              ) : (
                <Group justify="space-between" align="center" wrap="nowrap" gap="sm">
                  <Group gap="sm" align="center" wrap="nowrap" style={{ minWidth: 0 }}>
                    <Group gap={8} align="center" wrap="nowrap">
                      <PackagePlus size={20} color="#2563EB" style={{ flexShrink: 0 }} />
                      <Text fw={700} size="lg" c="#0F172A" style={{ whiteSpace: 'nowrap' }}>
                        Приёмка товара
                      </Text>
                    </Group>

                    <SegmentedControl
                      size="xs"
                      radius="md"
                      color={batchStreamMode ? 'teal' : 'blue'}
                      data-testid="receiving-mode-segmented"
                      value={batchStreamMode ? 'batch' : 'single'}
                      onChange={(val) => {
                        const enabled = val === 'batch';
                        setBatchStreamMode(enabled);
                        if (enabled && getValues('trackingType') === 'quantity') {
                          setValue('trackingType', 'imei', {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                        }
                        window.setTimeout(() => {
                          smartScannerRef.current?.focus();
                        }, 35);
                      }}
                      data={[
                        { label: 'Одиночная', value: 'single' },
                        { label: 'Поточная партия', value: 'batch' },
                      ]}
                    />

                    <Tooltip
                      label="При распознавании IMEI и заполненной цене сразу добавляет устройство в список приёмки"
                      withArrow
                    >
                      <Box>
                        <Switch
                          size="xs"
                          color="teal"
                          checked={autoAddEnabled}
                          data-testid="receive-auto-add-switch"
                          aria-label="Автодобавление"
                          label={
                            <Text size="xs" fw={600} c="#334155" style={{ whiteSpace: 'nowrap' }}>
                              Автодобавление
                            </Text>
                          }
                          onChange={(e) => {
                            const next = e.currentTarget.checked;
                            setAutoAddEnabled(next);
                            receiveAutoAddSlot.write(next);
                            if (!next) {
                              setAutoAddMissingFields([]);
                              setAutoAddMissingKeys([]);
                            }
                          }}
                        />
                      </Box>
                    </Tooltip>
                  </Group>

                  <Group gap="xs" align="center" wrap="nowrap">
                    <Controller
                      control={control}
                      name="warehouseId"
                      render={({ field }) => (
                        <SafeSelect
                          size="xs"
                          w={240}
                          aria-label="Точка приёмки"
                          placeholder="Выберите точку / склад"
                          comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                          value={safeWarehouseValue}
                          onChange={(val) => field.onChange(val ? String(val) : '')}
                          data={warehouseOptions}
                          error={errors.warehouseId?.message}
                        />
                      )}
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
                          if (next) playScanSuccess();
                        }}
                      >
                        {scannerSoundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
                      </ActionIcon>
                    </Tooltip>

                    <ActionIcon
                      type="button"
                      variant="subtle"
                      color="gray"
                      size="md"
                      radius="md"
                      aria-label="Закрыть окно приёмки"
                      onClick={handleCloseModal}
                    >
                      <X size={18} />
                    </ActionIcon>
                  </Group>
                </Group>
              )}
            </Box>

            {/* 2. Умная полоса сканера на всю ширину: инпут и кнопка «Камера» строго в одну горизонтальную линию 36px */}
            <Box px={isMobile ? 12 : 20} py={isMobile ? 8 : 10}>
              <Group gap={8} align="center" wrap="nowrap" data-testid="receive-scanner-bar-row">
                <TextInput
                  ref={smartScannerRef}
                  {...(!isMobile ? { 'data-autofocus': true } : {})}
                  data-testid="smart-box-scan-input"
                  data-scanner-input={batchStreamMode ? 'true' : undefined}
                  data-scan-flash={batchStreamMode ? (scanErrorFlash ? 'error' : 'idle') : undefined}
                  size="sm"
                  radius="md"
                  style={{ flex: 1, minWidth: 0 }}
                  leftSection={<ScanBarcode size={17} color="#2563EB" />}
                  placeholder={
                    isMobile
                      ? 'Сканируйте IMEI, S/N или коробку…'
                      : 'Сканируйте IMEI, S/N или штрихкод коробки…'
                  }
                  value={smartBoxInput}
                  onChange={(e) => {
                    const nextCode = normalizeScannerCode(e.currentTarget.value);
                    setSmartBoxInput(nextCode);
                    if (!batchStreamMode) {
                      const liveClassified = classifySmartCode(nextCode);
                      if (liveClassified.type === 'imei') {
                        clearErrors('serialOrImei');
                        setValue('trackingType', 'imei', { shouldValidate: true, shouldDirty: true });
                        setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
                        setValue('serialOrImei', liveClassified.value, {
                          shouldValidate: true,
                          shouldDirty: true,
                        });
                        const lockedByBoxScan =
                          Boolean(scannedBoxState?.matched) &&
                          (Boolean(getValues('modelId')) ||
                            Boolean(String(getValues('modelName') ?? '').trim()));
                        const lockedManuallyBeforeFirstImei =
                          modelLockedByUserRef.current &&
                          lastAutofilledCodeRef.current === '' &&
                          (Boolean(getValues('modelId')) ||
                            Boolean(String(getValues('modelName') ?? '').trim()));
                        if (!lockedByBoxScan && !lockedManuallyBeforeFirstImei) {
                          runThreeLevelAutofill(liveClassified.value, 'imei');
                        } else if (
                          scannedBoxState?.simType &&
                          !String(getValues('simType') ?? '').trim()
                        ) {
                          setValue('simType', scannedBoxState.simType, {
                            shouldValidate: false,
                            shouldDirty: true,
                          });
                        }
                        if (autoAddEnabled) {
                          tryAutoAddScannedDeviceRef.current();
                        }
                      }
                    }
                  }}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData('text').trim();
                    if (pasted.length >= 6) {
                      e.preventDefault();
                      handleSmartScannerEnter(pasted);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                      e.preventDefault();
                      handleSmartScannerEnter(
                        normalizeScannerCode(e.currentTarget.value || smartBoxInput),
                      );
                    }
                  }}
                  rightSectionPointerEvents="all"
                  rightSectionWidth={smartBoxInput || scannedBoxState ? 34 : 0}
                  rightSection={
                    smartBoxInput || scannedBoxState ? (
                      <ActionIcon
                        type="button"
                        variant="subtle"
                        color="gray"
                        size="sm"
                        aria-label="Сбросить скан"
                        onClick={() => {
                          setSmartBoxInput('');
                          setScannedBoxState(null);
                          smartScannerRef.current?.focus();
                        }}
                      >
                        <X size={14} />
                      </ActionIcon>
                    ) : undefined
                  }
                  styles={{
                    input:
                      batchStreamMode && scanErrorFlash
                        ? {
                            height: 36,
                            minHeight: 36,
                            backgroundColor: '#FEF2F2',
                            borderColor: '#EF4444',
                            borderWidth: 2,
                            boxShadow: '0 0 0 3px rgba(239, 68, 68, 0.2)',
                            transition: 'all 120ms ease',
                          }
                        : {
                            height: 36,
                            minHeight: 36,
                            backgroundColor: '#F8FAFC',
                            borderColor: '#CBD5E1',
                            transition: 'all 150ms ease',
                          },
                  }}
                />

                <Button
                  type="button"
                  size="sm"
                  h={36}
                  px={isMobile ? 10 : 14}
                  variant="light"
                  color="blue"
                  radius="md"
                  style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                  leftSection={<Camera size={15} />}
                  aria-label="Сканировать камерой"
                  data-testid="receive-camera-scan-btn"
                  onClick={() => setCameraOpened(true)}
                >
                  Камера
                </Button>

                {moduleConfig.stock.logic.externalImeiEnabled && (
                  <Button
                    type="button"
                    size="sm"
                    h={36}
                    px={isMobile ? 10 : 12}
                    variant="light"
                    color="violet"
                    radius="md"
                    style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                    leftSection={<Sparkles size={14} />}
                    loading={externalImeiLoading}
                    disabled={
                      externalImeiLoading ||
                      !isValidImeiOrAppleSerial(String(watchedSerialOrImei ?? ''))
                    }
                    data-testid="receive-external-imei-btn"
                    onClick={() => {
                      const mode = (getValues('trackingType') ?? 'imei') as ReceivingTrackingType;
                      void runExternalImeiLookup(String(getValues('serialOrImei') ?? ''), mode, {
                        manual: true,
                      });
                    }}
                  >
                    Проверить по IMEI
                  </Button>
                )}
              </Group>

              {/* Компактная статус-строка (появляется ТОЛЬКО при скане, предупреждении или ошибке) */}
              {hasScannerStatusBanner && (
                <Stack gap={6} mt={8}>
                  {scannerRecognitionBadge && (
                    <Group gap={6} align="center" wrap="wrap">
                      <Badge
                        size="sm"
                        variant="light"
                        color={scannerRecognitionBadge.color}
                        data-testid="scanner-recognition-badge"
                        styles={{ root: { textTransform: 'none' } }}
                      >
                        {scannerRecognitionBadge.label}
                      </Badge>
                      {watchedSimType && watchedTrackingType !== 'quantity' && (
                        <Badge
                          size="sm"
                          variant="outline"
                          color="blue"
                          data-testid="scanner-sim-badge"
                          styles={{ root: { textTransform: 'none' } }}
                        >
                          {watchedSimType}
                        </Badge>
                      )}
                    </Group>
                  )}

                  {externalImeiLoading && (
                    <Group gap={6} align="center" data-testid="receive-external-imei-loading">
                      <Loader size={12} color="violet" />
                      <Text size="xs" fw={600} c="violet.8">
                        Проверка IMEI...
                      </Text>
                    </Group>
                  )}

                  {externalImeiResult &&
                    (externalImeiResult.fmiStatus === 'ON' ||
                      externalImeiResult.simLock === 'LOCKED') && (
                      <Alert
                        py={8}
                        px="xs"
                        radius="sm"
                        color="red"
                        variant="filled"
                        icon={<AlertTriangle size={16} />}
                        data-testid="receive-external-imei-lock-alert"
                      >
                        <Text size="xs" fw={700} c="white">
                          {externalImeiResult.fmiStatus === 'ON' &&
                          externalImeiResult.simLock === 'LOCKED'
                            ? 'ОПАСНО: включён Найти iPhone (FMI ON) и SIM-Lock оператора! Автодобавление заблокировано.'
                            : externalImeiResult.fmiStatus === 'ON'
                              ? 'ОПАСНО: включён Найти iPhone (FMI ON)! Автодобавление заблокировано.'
                              : 'ВНИМАНИЕ: операторская блокировка (SIM-Lock)! Автодобавление заблокировано.'}
                        </Text>
                      </Alert>
                    )}

                  {externalImeiResult &&
                    externalImeiResult.fmiStatus === 'OFF' &&
                    externalImeiResult.simLock !== 'LOCKED' && (
                      <Group gap={6} wrap="wrap">
                        <Badge
                          size="sm"
                          variant="light"
                          color="teal"
                          data-testid="receive-external-imei-ok-badge"
                          styles={{ root: { textTransform: 'none' } }}
                        >
                          FMI Выключен ({externalImeiResult.source === 'cache' ? 'кэш' : 'API'})
                          {externalImeiResult.simLock === 'UNLOCKED' ? ' · Unlocked' : ''}
                        </Badge>
                      </Group>
                    )}

                  {autoAddEnabled && autoAddMissingFields.length > 0 && (
                    <Alert
                      py={6}
                      px="xs"
                      radius="sm"
                      color="orange"
                      variant="light"
                      icon={<AlertTriangle size={15} />}
                      data-testid="auto-add-missing-hint"
                    >
                      <Text size="xs" fw={600} c="orange.9">
                        Автодобавление ожидает заполнения: {autoAddMissingFields.join(', ')}
                      </Text>
                    </Alert>
                  )}
                  {scannedBoxState?.matched && (
                    <Group
                      gap={8}
                      px={10}
                      py={6}
                      wrap="wrap"
                      data-testid="scan1-matched-badge"
                      style={{
                        backgroundColor: '#F0FDFA',
                        border: '1px solid #99F6E4',
                        borderRadius: 8,
                      }}
                    >
                      <CheckCircle2 size={15} color="#0D9488" style={{ flexShrink: 0 }} />
                      <Text size="xs" fw={700} c="teal.9" style={{ flex: 1, minWidth: 0 }}>
                        ✓ {scannedBoxState.summaryText} •{' '}
                        {scannedBoxState.codeType === 'mpn' ? 'MPN' : 'EAN'} найден
                      </Text>
                      <Badge size="xs" variant="white" color="teal">
                        {scannedBoxState.codeValue}
                      </Badge>
                    </Group>
                  )}

                  {scannedBoxState && !scannedBoxState.matched && (
                    <Group
                      gap={8}
                      px={10}
                      py={6}
                      wrap="wrap"
                      data-testid="scan1-new-code-hint"
                      style={{
                        backgroundColor: '#EFF6FF',
                        border: '1px solid #BFDBFE',
                        borderRadius: 8,
                      }}
                    >
                      <Sparkles size={15} color="#2563EB" style={{ flexShrink: 0 }} />
                      <Text size="xs" fw={600} c="blue.9" style={{ flex: 1, minWidth: 0 }}>
                        Новый штрихкод {scannedBoxState.codeValue} — выберите модель один раз, и CRM запомнит её
                      </Text>
                    </Group>
                  )}

                  {!scannedBoxState?.matched && detectionStatus && (
                    <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                      {(detectionStatus.kind === 'builtin_tac' ||
                        detectionStatus.kind === 'memory_tac') && (
                        <Badge
                          size="md"
                          color="teal"
                          variant="light"
                          leftSection={<Check size={12} />}
                          styles={{ root: { textTransform: 'none', maxWidth: '100%' } }}
                        >
                          ✓ {detectionStatus.label} • TAC найден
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
                            : `✓ ${detectionStatus.label} • История CRM`}
                        </Badge>
                      )}

                      {detectionStatus.kind === 'barcode' && (
                        <Badge
                          size="md"
                          color="teal"
                          variant="light"
                          leftSection={<Check size={12} />}
                          styles={{ root: { textTransform: 'none', maxWidth: '100%' } }}
                        >
                          ✓ {detectionStatus.label} • Штрихкод найден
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
                            data-testid="scanner-unmatched-create-model-btn"
                            onClick={() => openQuickCreateModel(detectionStatus.suggestedName)}
                          >
                            {detectionStatus.suggestedName
                              ? `Создать модель «${detectionStatus.suggestedName}»`
                              : 'Создать модель'}
                          </Button>
                        </Group>
                      )}
                    </Group>
                  )}

                  {!batchStreamMode && showLiveLuhnWarning && (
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
                            setValue('trackingType', 'serial', {
                              shouldValidate: true,
                              shouldDirty: true,
                            });
                            clearErrors('serialOrImei');
                          }}
                        >
                          Принять как S/N
                        </Button>
                      </Group>
                    </Alert>
                  )}

                  {!batchStreamMode && liveDuplicateStockInfo && (
                    <Alert
                      py={6}
                      px="xs"
                      radius="sm"
                      color="red"
                      variant="light"
                      icon={<AlertTriangle size={15} />}
                      data-testid="imei-duplicate-warning"
                    >
                      <Text size="xs" fw={600} c="red.9">
                        {liveDuplicateStockInfo.message}
                      </Text>
                    </Alert>
                  )}

                  {safeWarehouseValue && warehouseZoneById.get(safeWarehouseValue) === 'service' && (
                    <Alert
                      color="orange"
                      variant="light"
                      py={6}
                      px="xs"
                      radius="sm"
                      icon={<AlertTriangle size={15} />}
                    >
                      <Text size="xs" fw={600}>
                        Склад запчастей сервиса: позиции предназначены для ремонтов и скрыты с витрины POS.
                      </Text>
                    </Alert>
                  )}
                </Stack>
              )}
            </Box>
          </Box>

          {/* ═══ ШАГ 2: Прокручиваемое тело — 2-колоночная Bento-сетка (#F8FAFC) ═══ */}
          <Box
            style={{
              flex: '1 1 auto',
              minHeight: 0,
              overflowY: 'auto',
              overflowX: 'hidden',
              backgroundColor: '#F8FAFC',
            }}
            p={isMobile ? 12 : 16}
          >
            <Grid gutter="sm" align="stretch">
              {/* ─── Левая колонка (span 7): Устройство и цены ─── */}
              <Grid.Col span={{ base: 12, md: 7 }}>
                <Stack gap="sm">
                  {/* Карточка 1 — Модель и характеристики */}
                  <Paper
                    p={isMobile ? 'sm' : 'md'}
                    radius="md"
                    style={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                    }}
                  >
                    <Stack gap="sm">
                      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                        <Controller
                          control={control}
                          name="condition"
                          render={({ field }) => (
                            <SegmentedControl
                              size="xs"
                              radius="md"
                              color={
                                activeProductBranch === 'used'
                                  ? 'orange'
                                  : activeProductBranch === 'accessory'
                                    ? 'teal'
                                    : 'blue'
                              }
                              data-testid="condition-segmented"
                              value={activeProductBranch}
                              onChange={(val) => {
                                if (val === 'accessory') {
                                  setManualTrackingTouched(true);
                                  field.onChange('new');
                                  setValue('sourceKind', 'purchase', { shouldDirty: true });
                                  setValue('battery', null, { shouldValidate: true });
                                  setValue('storage', '', { shouldValidate: false });
                                  setValue('color', '', { shouldValidate: false });
                                  setValue('trackingType', 'quantity', {
                                    shouldValidate: true,
                                    shouldDirty: true,
                                  });
                                  clearErrors('serialOrImei');
                                  setDetectionStatus(null);
                                  focusScannerInput();
                                  return;
                                }
                                const nextCond = val as 'new' | 'used';
                                field.onChange(nextCond);
                                if (getValues('trackingType') === 'quantity') {
                                  const inferred = inferReceivingPresetFromName(
                                    String(getValues('modelName') ?? ''),
                                    categories,
                                  );
                                  const restoredTracking: ReceivingTrackingType =
                                    inferred?.trackingType === 'serial' ? 'serial' : 'imei';
                                  setValue('trackingType', restoredTracking, {
                                    shouldValidate: true,
                                    shouldDirty: true,
                                  });
                                  setValue('quantity', 1, { shouldValidate: true });
                                  clearErrors('serialOrImei');
                                }
                                setValue(
                                  'sourceKind',
                                  nextCond === 'used' ? 'buyout' : 'purchase',
                                  { shouldDirty: true },
                                );
                                if (nextCond === 'new') {
                                  setValue('battery', null, { shouldValidate: true });
                                } else if (getValues('battery') == null) {
                                  setValue('battery', 90, { shouldValidate: true });
                                }
                              }}
                              data={
                                batchStreamMode
                                  ? [
                                      { label: 'Новое', value: 'new' },
                                      { label: 'Б/У', value: 'used' },
                                    ]
                                  : [
                                      { label: 'Новое', value: 'new' },
                                      { label: 'Б/У', value: 'used' },
                                      { label: 'Аксессуар', value: 'accessory' },
                                    ]
                              }
                              style={{ flex: isMobile ? '1 1 100%' : '0 0 auto', minWidth: 164 }}
                            />
                          )}
                        />

                        <Controller
                          control={control}
                          name="trackingType"
                          render={({ field }) => (
                            <SegmentedControl
                              size="xs"
                              radius="md"
                              color="gray"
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
                              data={
                                batchStreamMode
                                  ? [
                                      { label: 'IMEI', value: 'imei' },
                                      { label: 'S/N', value: 'serial' },
                                    ]
                                  : [
                                      { label: 'IMEI', value: 'imei' },
                                      { label: 'S/N', value: 'serial' },
                                      { label: 'Кол-во', value: 'quantity' },
                                    ]
                              }
                              style={{ flex: isMobile ? '1 1 100%' : '0 0 auto' }}
                            />
                          )}
                        />
                      </Group>

                      {/* Ряд 1: Категория + Бренд + Модель (поиск и добавление в 1 клик, единая высота заголовков h={24} без ступеньки) */}
                      <Box
                        style={{
                          display: 'grid',
                          gridTemplateColumns: isMobile ? '1fr' : '1fr 0.88fr 1.45fr',
                          gap: 10,
                          alignItems: 'start',
                        }}
                      >
                        <Box>
                          <Group h={24} mb={4} align="center" justify="space-between" wrap="nowrap">
                            <Text size="xs" fw={600} c="#334155" lh={1}>
                              Категория
                            </Text>
                          </Group>
                          <CreatableSelect
                            ref={categorySelectInputRef}
                            size="sm"
                            aria-label="Категория"
                            data-testid="receive-category-select"
                            placeholder="Категория…"
                            clearable
                            withinPortal
                            zIndex={1000}
                            value={safeCategoryValue}
                            styles={
                              autoAddMissingKeys.includes('category')
                                ? {
                                    input: {
                                      borderColor: '#F59E0B',
                                      backgroundColor: '#FFFBEB',
                                    },
                                  }
                                : undefined
                            }
                            onChange={(val) => {
                              const nextCat =
                                !val || val === ALL_CATEGORIES_VALUE ? '' : String(val);
                              setValue('categoryId', nextCat, {
                                shouldValidate: true,
                                shouldDirty: true,
                              });
                              if (nextCat) {
                                setAutoAddMissingKeys((prev) =>
                                  prev.filter((k) => k !== 'category'),
                                );
                                setAutoAddMissingFields((prev) =>
                                  prev.filter((f) => f !== 'Категория'),
                                );
                              }
                            }}
                            onCreateOption={async (newCatName) => {
                              try {
                                const created = await createCategoryMutation.mutateAsync({
                                  name: newCatName,
                                  isDevice: watchedTrackingType !== 'quantity',
                                  isUsed:
                                    watchedTrackingType !== 'quantity' &&
                                    watchedCondition === 'used',
                                });
                                setLocalCategories((prev) => [...prev, created]);
                                setValue('categoryId', String(created.id), {
                                  shouldValidate: true,
                                  shouldDirty: true,
                                });
                                setAutoAddMissingKeys((prev) =>
                                  prev.filter((k) => k !== 'category'),
                                );
                                setAutoAddMissingFields((prev) =>
                                  prev.filter((f) => f !== 'Категория'),
                                );
                                notifications.show({
                                  color: 'teal',
                                  title: 'Категория добавлена',
                                  message: `Создана категория «${created.name}»`,
                                });
                                return String(created.id);
                              } catch (err) {
                                notifications.show({
                                  color: 'red',
                                  title: 'Не удалось создать категорию',
                                  message:
                                    err instanceof Error ? err.message : 'Проверьте права доступа',
                                });
                                return null;
                              }
                            }}
                            creatableLabel={(q) => `+ Добавить новую категорию «${q}»`}
                            data={categorySelectOptions}
                          />
                        </Box>

                        <Box>
                          <Group h={24} mb={4} align="center" justify="space-between" wrap="nowrap">
                            <Text size="xs" fw={600} c="#334155" lh={1}>
                              Бренд
                            </Text>
                          </Group>
                          <CreatableSelect
                            size="sm"
                            aria-label={
                              createModalState.opened
                                ? 'Производитель позиции приёмки'
                                : 'Бренд'
                            }
                            data-testid="receive-brand-select"
                            placeholder="Бренд…"
                            clearable
                            withinPortal
                            zIndex={1000}
                            value={selectedBrand || null}
                            onChange={(val) => setSelectedBrand(val ? String(val) : '')}
                            onCreateOption={(newBrand) => {
                              addModuleOption('stock', 'brands', newBrand);
                              addModuleOption('repairs', 'brands', newBrand);
                              setSelectedBrand(newBrand);
                            }}
                            creatableLabel={(q) => `+ Добавить новый бренд «${q}»`}
                            data={brandSelectOptions}
                          />
                        </Box>

                        <Box>
                          <Group h={24} justify="space-between" align="center" mb={4} wrap="nowrap">
                            <Text size="xs" fw={600} c="#334155" lh={1}>
                              Модель <Text span c="red">*</Text>
                            </Text>
                            <Button
                              type="button"
                              size="compact-xs"
                              h={22}
                              variant="light"
                              color="blue"
                              px={8}
                              data-testid="quick-create-model-btn"
                              leftSection={<Plus size={13} />}
                              onClick={() => openQuickCreateModel()}
                            >
                              Создать
                            </Button>
                          </Group>

                          <Combobox
                            store={modelCombobox}
                            withinPortal
                            zIndex={1000}
                            onOptionSubmit={(val) => {
                              if (val === '__open_create_modal__') {
                                openQuickCreateModel();
                                return;
                              }
                              if (val === '__create_inline__') {
                                modelCombobox.closeDropdown();
                                window.setTimeout(() => retailInputRef.current?.focus(), 20);
                                return;
                              }
                              const selected = productById.get(String(val));
                              if (selected) {
                                modelLockedByUserRef.current = true;
                                lastAutofilledCodeRef.current = '';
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
                                placeholder="Модель устройства…"
                                value={watchedModelName}
                                onFocus={() => modelCombobox.openDropdown()}
                                onClick={() => modelCombobox.openDropdown()}
                                onBlur={() => modelCombobox.closeDropdown()}
                                onChange={(e) => {
                                  const nextText = e.currentTarget.value;
                                  modelLockedByUserRef.current = nextText.trim().length >= 2;
                                  lastAutofilledCodeRef.current = '';
                                  setValue('modelId', '', {
                                    shouldValidate: false,
                                    shouldDirty: true,
                                  });
                                  setValue('modelName', nextText, {
                                    shouldValidate: true,
                                    shouldDirty: true,
                                  });
                                  const detBrand = detectKnownBrandFromText(nextText, brandSelectOptions);
                                  if (detBrand && !selectedBrand) setSelectedBrand(detBrand);
                                  applySmartPresetFromModelText(nextText);
                                  modelCombobox.openDropdown();
                                  modelCombobox.updateSelectedOptionIndex();
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && watchedModelName.trim()) {
                                    e.preventDefault();
                                    modelCombobox.closeDropdown();
                                    retailInputRef.current?.focus();
                                  }
                                }}
                                rightSection={
                                  watchedModelName ? (
                                    <ActionIcon
                                      type="button"
                                      variant="subtle"
                                      color="gray"
                                      size="sm"
                                      aria-label="Очистить модель"
                                      onClick={() => {
                                        modelLockedByUserRef.current = false;
                                        setValue('modelId', '', {
                                          shouldValidate: true,
                                          shouldDirty: true,
                                        });
                                        setValue('modelName', '', {
                                          shouldValidate: true,
                                          shouldDirty: true,
                                        });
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
                                  {comboboxFilteredProducts.length === 0 ? (
                                    <Combobox.Empty>
                                      <Stack gap={6} py={4}>
                                        <Text size="xs" c="dimmed">
                                          Модель не найдена в каталоге
                                        </Text>
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="light"
                                          color="blue"
                                          fullWidth
                                          leftSection={<Plus size={14} />}
                                          data-testid="quick-create-model-empty-btn"
                                          onMouseDown={(e) => e.preventDefault()}
                                          onClick={() => openQuickCreateModel()}
                                        >
                                          {(
                                            watchedModelName.trim() ||
                                            (detectionStatus?.kind === 'unmatched'
                                              ? detectionStatus.suggestedName
                                              : '')
                                          )
                                            ? `Создать модель «${
                                                watchedModelName.trim() ||
                                                (detectionStatus?.kind === 'unmatched'
                                                  ? detectionStatus.suggestedName
                                                  : '')
                                              }»`
                                            : 'Создать модель'}
                                        </Button>
                                      </Stack>
                                    </Combobox.Empty>
                                  ) : (
                                    <>
                                      {!safeModelValue && watchedModelName.trim().length >= 2 && (
                                        <Combobox.Option
                                          value="__open_create_modal__"
                                          style={{
                                            backgroundColor: '#EFF6FF',
                                            borderBottom: '1px solid #BFDBFE',
                                          }}
                                        >
                                          <Group gap={6} wrap="nowrap">
                                            <Plus
                                              size={14}
                                              color="#2563EB"
                                              style={{ flexShrink: 0 }}
                                            />
                                            <Text size="xs" fw={700} c="blue.8" lineClamp={1}>
                                              Создать модель «{watchedModelName.trim()}»
                                            </Text>
                                          </Group>
                                        </Combobox.Option>
                                      )}
                                      {
                                    comboboxFilteredProducts.map((prod) => (
                                      <Combobox.Option key={prod.id} value={String(prod.id)}>
                                        <Group justify="space-between" gap="xs" wrap="nowrap">
                                          <Text
                                            size="xs"
                                            fw={500}
                                            lineClamp={1}
                                            style={{ flex: 1 }}
                                          >
                                            {prod.name}
                                          </Text>
                                          {prod.price > 0 && (
                                            <Text
                                              size="xs"
                                              fw={700}
                                              c="blue.7"
                                              className="tabular-nums"
                                            >
                                              {formatMoney(prod.price)}
                                            </Text>
                                          )}
                                        </Group>
                                      </Combobox.Option>
                                    ))}
                                    </>
                                  )}
                                </ScrollArea.Autosize>
                              </Combobox.Options>
                            </Combobox.Dropdown>
                          </Combobox>

                          {watchedModelName.trim().length >= 2 && !safeModelValue && (
                            <Text size="11px" c="teal.7" fw={600} mt={3}>
                              Новая карточка создастся автоматически{autoModeReason ? ` • ${autoModeReason}` : ''}
                            </Text>
                          )}
                        </Box>
                      </Box>

                      {/* Ряд 2: Чистая строка характеристик Память (выпадающий список) + Цвет (подсказки с первых букв) + SIM / eSIM */}
                      {watchedTrackingType !== 'quantity' && (
                        <SimpleGrid
                          cols={{ base: 1, sm: stockCfg.toggles.showSimType ? 3 : 2 }}
                          spacing="xs"
                        >
                          <Box>
                            <Text size="xs" fw={600} mb={4} c="#334155">
                              Память
                            </Text>
                            <CreatableSelect
                              size="sm"
                              aria-label="Память"
                              data-testid="receive-storage-select"
                              className="tabular-nums"
                              placeholder="64GB … 2TB"
                              clearable
                              withinPortal
                              zIndex={1000}
                              value={watchedStorage ? watchedStorage : null}
                              onChange={(val) => handleStorageChipClick(val ? String(val) : '', false)}
                              onCreateOption={(newMem) => {
                                addModuleOption('stock', 'memories', newMem);
                                handleStorageChipClick(newMem, false);
                              }}
                              creatableLabel={(q) => `+ Добавить объём «${q}»`}
                              data={storageDropdownOptions}
                            />
                          </Box>

                          <Box>
                            <Text size="xs" fw={600} mb={4} c="#334155">
                              Цвет
                            </Text>
                            <CreatableSelect
                              size="sm"
                              aria-label="Цвет"
                              data-testid="receive-color-input"
                              placeholder="Введите цвет…"
                              clearable
                              withinPortal
                              zIndex={1000}
                              openOnFocus={false}
                              hideChevron
                              commitFreeTextOnChange
                              value={watchedColor ? watchedColor : null}
                              onChange={(val) => handleColorChipClick(val ? String(val) : '', false)}
                              onCreateOption={(newCol) => {
                                addModuleOption('stock', 'colors', newCol);
                                handleColorChipClick(newCol, false);
                              }}
                              creatableLabel={(q) => `+ Добавить цвет «${q}»`}
                              data={colorSuggestOptions}
                            />
                          </Box>

                          {stockCfg.toggles.showSimType && (
                            <Box>
                              <Text size="xs" fw={600} mb={4} c="#334155">
                                SIM / eSIM
                              </Text>
                              <CreatableSelect
                                size="sm"
                                aria-label="SIM / eSIM"
                                data-testid="receive-sim-type-select"
                                placeholder="Тип SIM"
                                clearable
                                withinPortal
                                zIndex={1000}
                                value={watchedSimType ? watchedSimType : null}
                                onChange={(val) =>
                                  setValue('simType', val ? String(val) : '', {
                                    shouldValidate: false,
                                    shouldDirty: true,
                                  })
                                }
                                onCreateOption={(newSim) =>
                                  addModuleOption('stock', 'simTypes', newSim)
                                }
                                data={configuredSimTypes}
                              />
                            </Box>
                          )}
                        </SimpleGrid>
                      )}

                      {/* Поле IMEI / S/N (в одиночном режиме) или Кол-во (шт.) */}
                      {!batchStreamMode &&
                        (watchedTrackingType !== 'quantity' ? (
                          <Controller
                            control={control}
                            name="serialOrImei"
                            render={({ field }) => (
                              <TextInput
                                ref={codeInputRef}
                                data-scanner-input="true"
                                data-scan-flash={scanErrorFlash ? 'error' : 'idle'}
                                size="sm"
                                className="mono-imei"
                                label={
                                  <Group justify="space-between" align="center" gap="xs">
                                    <span>
                                      {watchedTrackingType === 'imei'
                                        ? 'IMEI (15 цифр)'
                                        : 'Серийный номер (S/N)'}
                                    </span>
                                    {showLiveLuhnValid && (
                                      <Badge size="xs" color="teal" variant="light">
                                        ✓ Luhn OK
                                      </Badge>
                                    )}
                                    {showLiveLuhnWarning && (
                                      <Badge size="xs" color="yellow" variant="filled">
                                        ⚠ Luhn
                                      </Badge>
                                    )}
                                  </Group>
                                }
                                styles={{
                                  label: { width: '100%' },
                                  input: scanErrorFlash
                                    ? {
                                        borderColor: '#EF4444',
                                        borderWidth: 2,
                                        backgroundColor: '#FEF2F2',
                                        boxShadow: '0 0 0 3px rgba(239, 68, 68, 0.2)',
                                        transition: 'all 120ms ease',
                                      }
                                    : {
                                        transition: 'all 150ms ease',
                                      },
                                }}
                                placeholder={
                                  watchedTrackingType === 'imei'
                                    ? 'Отсканируйте или введите 15 цифр IMEI…'
                                    : 'Отсканируйте или введите S/N (от 6 симв.)…'
                                }
                                value={field.value ?? ''}
                                onChange={(e) => {
                                  const rawInput = e.currentTarget.value;
                                  if (
                                    /^[а-яё]{3,}\s+\S/i.test(rawInput.trim()) ||
                                    /^[a-z]{3,}\s+[a-z0-9]/i.test(rawInput.trim())
                                  ) {
                                    field.onChange('');
                                    clearErrors('serialOrImei');
                                    setValue('modelId', '', { shouldValidate: false });
                                    setValue('modelName', rawInput, {
                                      shouldValidate: true,
                                      shouldDirty: true,
                                    });
                                    applySmartPresetFromModelText(rawInput);
                                    window.setTimeout(() => {
                                      modelSelectRef.current?.focus();
                                      modelCombobox.openDropdown();
                                    }, 20);
                                    return;
                                  }
                                  const raw = normalizeScannerCode(rawInput);
                                  const maybeBox = classifySmartCode(raw);
                                  if (
                                    maybeBox.type === 'mpn' ||
                                    (maybeBox.type === 'ean' &&
                                      String(field.value ?? '').length === 0)
                                  ) {
                                    handleExternalScan(raw);
                                    return;
                                  }
                                  if (watchedTrackingType === 'imei' && /[A-Z]/.test(raw) && raw.length >= 4) {
                                    setValue('trackingType', 'serial', { shouldDirty: true });
                                    const normSerial = normalizeTrackingCode(raw);
                                    field.onChange(normSerial);
                                    return;
                                  }
                                  if (watchedTrackingType === 'imei') {
                                    const digits = cleanImeiDigits(raw);
                                    field.onChange(digits);
                                    const lockedByBoxScan =
                                      Boolean(scannedBoxState?.matched) &&
                                      (Boolean(getValues('modelId')) ||
                                        Boolean(String(getValues('modelName') ?? '').trim()));
                                    const lockedManuallyBeforeFirstImei =
                                      modelLockedByUserRef.current &&
                                      lastAutofilledCodeRef.current === '' &&
                                      (Boolean(getValues('modelId')) ||
                                        Boolean(String(getValues('modelName') ?? '').trim()));
                                    const keepExistingModel =
                                      lockedByBoxScan || lockedManuallyBeforeFirstImei;
                                    if (digits.length === 15) {
                                      if (!keepExistingModel) {
                                        runThreeLevelAutofill(digits, 'imei');
                                      }
                                      if (autoAddEnabled) {
                                        tryAutoAddScannedDeviceRef.current();
                                      }
                                    } else if (!keepExistingModel) {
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
                                  const hasLockedModel =
                                    (Boolean(scannedBoxState?.matched) ||
                                      modelLockedByUserRef.current) &&
                                    (Boolean(getValues('modelId')) ||
                                      Boolean(String(getValues('modelName') ?? '').trim()));
                                  if (!hasLockedModel) {
                                    runThreeLevelAutofill(cur, watchedTrackingType);
                                  }
                                }}
                                onKeyDown={handleCodeInputKeyDown}
                                rightSection={
                                  field.value ? (
                                    <ActionIcon
                                      type="button"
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
                                      <X size={14} />
                                    </ActionIcon>
                                  ) : undefined
                                }
                                error={errors.serialOrImei?.message}
                              />
                            )}
                          />
                        ) : (
                          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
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

                            <Controller
                              control={control}
                              name="serialOrImei"
                              render={({ field }) => (
                                <TextInput
                                  ref={codeInputRef}
                                  data-scanner-input="true"
                                  size="sm"
                                  label="Штрихкод EAN / Артикул"
                                  placeholder="Необязательно"
                                  value={field.value ?? ''}
                                  onChange={(e) => field.onChange(normalizeScannerCode(e.currentTarget.value))}
                                  rightSection={
                                    field.value ? (
                                      <ActionIcon
                                        type="button"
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
                          </SimpleGrid>
                        ))}
                    </Stack>
                  </Paper>

                  {/* Карточка 2 — Цены и поставщик */}
                  <Paper
                    p={isMobile ? 'sm' : 'md'}
                    radius="md"
                    style={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                    }}
                  >
                    <Stack gap="sm">
                      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                        <Text size="xs" fw={700} tt="uppercase" c="#64748B">
                          Цены и поставщик
                        </Text>

                        {showCost && marginSummary && (
                          <Badge
                            size="sm"
                            variant="light"
                            color={marginSummary.color}
                            className="tabular-nums"
                            data-testid="receiving-margin-badge"
                            styles={{ root: { textTransform: 'none' } }}
                          >
                            Маржа: {marginSummary.label}
                          </Badge>
                        )}
                      </Group>

                      <SimpleGrid cols={{ base: 1, sm: showCost ? 2 : 1 }} spacing="xs">
                        {showCost && (
                          <Controller
                            control={control}
                            name="purchasePrice"
                            render={({ field }) => (
                              <MoneyInput
                                size="sm"
                                label="Цена закупки (₽)"
                                onFocus={() => modelCombobox.closeDropdown()}
                                placeholder="0"
                                hideControls
                                value={field.value ?? ''}
                                onChange={(v) => field.onChange(v > 0 ? v : '')}
                                error={errors.purchasePrice?.message}
                              />
                            )}
                          />
                        )}

                        <Controller
                          control={control}
                          name="retailPrice"
                          render={({ field }) => (
                            <MoneyInput
                              ref={retailInputRef}
                              size="sm"
                              label="Розничная цена (₽)"
                              onFocus={() => modelCombobox.closeDropdown()}
                              placeholder="Укажите цену"
                              withAsterisk
                              hideControls
                              value={field.value ?? ''}
                              styles={
                                autoAddMissingKeys.includes('retailPrice')
                                  ? {
                                      input: {
                                        borderColor: '#F59E0B',
                                        backgroundColor: '#FFFBEB',
                                      },
                                    }
                                  : undefined
                              }
                              onChange={(v) => {
                                field.onChange(v > 0 ? v : '');
                                if (v > 0) {
                                  setAutoAddMissingKeys((prev) =>
                                    prev.filter((k) => k !== 'retailPrice'),
                                  );
                                  setAutoAddMissingFields((prev) =>
                                    prev.filter((f) => f !== 'Розничная цена'),
                                  );
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !batchStreamMode) {
                                  e.preventDefault();
                                  if (autoAddEnabled && tryAutoAddScannedDeviceRef.current()) {
                                    return;
                                  }
                                  void handleSubmit(onSubmitValid, onSubmitInvalid)();
                                }
                              }}
                              error={errors.retailPrice?.message}
                            />
                          )}
                        />
                      </SimpleGrid>

                      {enableMarketPriceAdvisor && stockCfg.toggles.showPricePreviewInReceive && (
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
                      )}

                      {/* Второстепенные поля («Поставщик» и «Комментарий») убраны под компактную кнопку «Дополнительно» */}
                      <Box>
                        <Button
                          type="button"
                          variant="subtle"
                          color="gray"
                          size="compact-xs"
                          px={6}
                          data-testid="toggle-receive-extra-fields"
                          rightSection={
                            extraFieldsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />
                          }
                          onClick={() => setExtraFieldsOpen((o) => !o)}
                        >
                          Дополнительно
                          {watchedSupplierId || watchedComment.trim() ? ' • заполнено' : ''}
                        </Button>

                        <Collapse in={extraFieldsOpen}>
                          <Stack gap="xs" mt="xs">
                            <SimpleGrid
                              cols={{
                                base: 1,
                                sm: stockCfg.toggles.showSupplierInReceive ? 2 : 1,
                              }}
                              spacing="xs"
                            >
                              {stockCfg.toggles.showSupplierInReceive && (
                              <SafeSelect
                                size="sm"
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
                                size="sm"
                                label="Комментарий"
                                placeholder="№ накладной или заметка…"
                                {...register('comment')}
                              />
                            </SimpleGrid>

                            {stockCfg.toggles.showSupplierInReceive &&
                              configuredSupplierHints.length > 0 && (
                              <Group gap={5} wrap="wrap">
                                {configuredSupplierHints.map((supHint) => (
                                  <Button
                                    key={supHint}
                                    type="button"
                                    size="compact-xs"
                                    radius="xl"
                                    variant="light"
                                    color="gray"
                                    onClick={() => {
                                      const hit = suppliers.find(
                                        (s) =>
                                          s.name.trim().toLowerCase() === supHint.toLowerCase(),
                                      );
                                      if (hit) {
                                        setValue('supplierId', String(hit.id), {
                                          shouldDirty: true,
                                        });
                                      } else {
                                        const cur = String(getValues('comment') ?? '').trim();
                                        const nextComment = cur
                                          ? `${cur} · Поставщик: ${supHint}`
                                          : `Поставщик: ${supHint}`;
                                        setValue('comment', nextComment, { shouldDirty: true });
                                      }
                                    }}
                                  >
                                    {supHint}
                                  </Button>
                                ))}
                              </Group>
                            )}

                            {stockCfg.toggles.showCustomFields && (
                              <DynamicCustomFields
                                fields={stockCfg.customFields}
                                values={receiveCustomFields}
                                onChange={(nextVals) => {
                                  setReceiveCustomFields(nextVals);
                                  const nextComment = appendCustomFieldsToText(
                                    String(getValues('comment') ?? ''),
                                    stockCfg.customFields,
                                    nextVals,
                                  );
                                  setValue('comment', nextComment, { shouldDirty: true });
                                }}
                                title="Дополнительные поля приёмки"
                              />
                            )}
                          </Stack>
                        </Collapse>
                      </Box>
                    </Stack>
                  </Paper>
                </Stack>
              </Grid.Col>

              {/* ─── Правая колонка (span 5): Контекстная панель (выровнена по верхнему и нижнему краю с левой колонкой) ─── */}
              <Grid.Col span={{ base: 12, md: 5 }} style={{ display: 'flex', flexDirection: 'column' }}>
                <Stack gap="sm" style={{ flex: 1 }}>
                  {/* 1. Сверху: Умный баннер активного предзаказа (если найдено совпадение) */}
                  {matchingPreorders.length > 0 && (
                    <PreorderMatchBanner
                      matches={matchingPreorders}
                      selectedPreorderId={selectedPreorderId}
                      onSelectPreorderId={(id) => setSelectedPreorderId(String(id))}
                      reserveOnSave={reserveForPreorder}
                      onReserveOnSaveChange={setReserveForPreorder}
                    />
                  )}

                  {/* 2. Если включена «Поточная партия»: карточка «Очередь партии (N шт.)» */}
                  {batchStreamMode && (
                    <Paper
                      p={isMobile ? 'sm' : 'md'}
                      radius="md"
                      data-testid="batch-queue-panel"
                      style={{
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                      }}
                    >
                      <Stack gap="xs">
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                          <Text size="sm" fw={700} c="#0F172A" className="tabular-nums">
                            Очередь партии ({batchQueue.length} шт.)
                          </Text>

                          <Badge
                            size="xs"
                            color="teal"
                            variant="light"
                            leftSection={<Lock size={10} />}
                            data-testid="batch-lock-badge"
                            styles={{ root: { textTransform: 'none' } }}
                          >
                            🔒 Параметры закреплены
                          </Badge>
                        </Group>

                        {(batchLuhnWarningsCount > 0 || (showCost && totalBatchPurchaseRub > 0)) && (
                          <Group gap={6} wrap="wrap">
                            {batchLuhnWarningsCount > 0 && (
                              <Badge
                                size="xs"
                                color="yellow"
                                variant="filled"
                                className="tabular-nums"
                              >
                                Luhn ⚠: {batchLuhnWarningsCount}
                              </Badge>
                            )}
                            {showCost && totalBatchPurchaseRub > 0 && (
                              <Badge
                                size="xs"
                                color="teal"
                                variant="outline"
                                className="tabular-nums"
                              >
                                Закуп: {formatMoney(totalBatchPurchaseRub)}
                              </Badge>
                            )}
                          </Group>
                        )}

                        {batchSaveProgress !== null && (
                          <Box>
                            <Group justify="space-between" mb={3}>
                              <Text size="11px" fw={700} c="teal.9" className="tabular-nums">
                                Сохраняем {batchSaveProgress.done} из {batchSaveProgress.total}…
                              </Text>
                              <Text size="11px" c="dimmed" className="tabular-nums">
                                {Math.round(
                                  (batchSaveProgress.done /
                                    Math.max(1, batchSaveProgress.total)) *
                                    100,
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
                                (batchSaveProgress.done / Math.max(1, batchSaveProgress.total)) *
                                100
                              }
                            />
                          </Box>
                        )}

                        {batchQueue.length === 0 ? (
                          <Paper
                            p="sm"
                            radius="sm"
                            style={{
                              backgroundColor: '#F8FAFC',
                              border: '1px dashed #CBD5E1',
                            }}
                          >
                            <Text size="xs" c="dimmed">
                              Отсканируйте коробку (Скан 1), затем сканируйте IMEI / S/N подряд в верхнюю полосу сканера — каждый уникальный код мгновенно попадёт в очередь.
                            </Text>
                          </Paper>
                        ) : (
                          <>
                            <ScrollArea.Autosize mah={220} type="scroll">
                              <Stack gap={4}>
                                {batchQueue.map((item, idx) => (
                                  <Group
                                    key={item.id}
                                    justify="space-between"
                                    wrap="nowrap"
                                    gap="xs"
                                    px={8}
                                    py={5}
                                    data-testid={`batch-queue-row-${idx}`}
                                    style={{
                                      backgroundColor: item.luhnWarning ? '#FEFCE8' : '#F8FAFC',
                                      borderRadius: 6,
                                      border: item.luhnWarning
                                        ? '1px solid #FDE047'
                                        : '1px solid #E2E8F0',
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
                                        setBatchQueue((prev) =>
                                          removeBatchQueueItem(prev, item.id),
                                        );
                                        focusScannerInput();
                                      }}
                                    >
                                      <X size={13} />
                                    </ActionIcon>
                                  </Group>
                                ))}
                              </Stack>
                            </ScrollArea.Autosize>

                            {batchSaveProgress === null && (
                              <Group justify="space-between" gap="xs" wrap="wrap">
                                <Button
                                  type="button"
                                  size="compact-xs"
                                  variant="light"
                                  color="teal"
                                  leftSection={<Plus size={12} />}
                                  data-testid="batch-add-to-invoice-btn"
                                  onClick={handleAddBatchQueueToInvoice}
                                >
                                  {`В накладную (${batchQueue.length} шт.)`}
                                </Button>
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
                                  Очистить очередь
                                </Button>
                              </Group>
                            )}
                          </>
                        )}
                      </Stack>
                    </Paper>
                  )}

                  {/* 3. Если выбрано состояние «Б/У»: чипсы Б/У + сворачиваемый чек-лист (X/11) + фото Б/У */}
                  {watchedCondition === 'used' && (
                    <>
                      <Paper
                        p={isMobile ? 'sm' : 'md'}
                        radius="md"
                        style={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                        }}
                      >
                        <Stack gap="xs">
                          <Text size="xs" fw={700} tt="uppercase" c="#64748B">
                            Состояние и комплект Б/У
                          </Text>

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
                                    w={84}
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
                            placeholder="Особенности (напр. царапина на рамке сверху)…"
                            {...register('notes')}
                          />
                        </Stack>
                      </Paper>

                      {/* Сворачиваемый блок «Чек-лист диагностики (X/11)» с индикатором FMI Off */}
                      {stockCfg.toggles.showUsedChecklist && (
                      <Paper
                        p={isMobile ? 'sm' : 'md'}
                        radius="md"
                        style={{
                          backgroundColor: '#FFFFFF',
                          border: usedInspectionValidation.fmiNotConfirmed
                            ? '1px solid #FECACA'
                            : '1px solid #E2E8F0',
                        }}
                      >
                        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                          <Button
                            type="button"
                            variant="subtle"
                            color={
                              usedInspectionShowWarning &&
                              usedInspectionValidation.hasCriticalWarning
                                ? 'red'
                                : 'dark'
                            }
                            size="compact-xs"
                            px={4}
                            data-testid="toggle-used-inspection-collapse"
                            rightSection={
                              usedInspectionOpen ? (
                                <ChevronUp size={14} />
                              ) : (
                                <ChevronDown size={14} />
                              )
                            }
                            onClick={() => setUsedInspectionOpen((o) => !o)}
                          >
                            Чек-лист диагностики ({usedInspectionValidation.checkedCount}/
                            {usedInspectionValidation.totalCount})
                          </Button>

                          {usedInspectionValidation.fmiNotConfirmed ? (
                            <Badge size="xs" color="red" variant="filled">
                              ⚠ FMI Off не подтверждён
                            </Badge>
                          ) : (
                            <Badge size="xs" color="teal" variant="light">
                              ✓ FMI Off OK
                            </Badge>
                          )}
                        </Group>

                        <Collapse in={usedInspectionOpen}>
                          <Box mt="xs">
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
                      </Paper>
                      )}

                      {/* Быстрый блок загрузки/превью фото Б/У */}
                      <Paper
                        p="sm"
                        radius="md"
                        style={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                        }}
                      >
                        <Stack gap={8}>
                          <Dropzone
                            onDrop={(files) => void handleDropPhotos(files)}
                            onReject={() => {
                              notifications.show({
                                color: 'orange',
                                title: 'Формат файла не поддерживается',
                                message: 'Выберите фотографию в формате JPEG, PNG или WebP (до 15 МБ).',
                              });
                            }}
                            accept={[...IOS_SAFE_IMAGE_ACCEPT_MIMES]}
                            maxSize={15 * 1024 * 1024}
                            loading={uploadPhotoMutation.isPending}
                            radius="md"
                            p="xs"
                            style={{
                              backgroundColor: '#F8FAFC',
                              border: '1px dashed #CBD5E1',
                            }}
                          >
                            <Group
                              justify="center"
                              gap="xs"
                              mih={32}
                              style={{ pointerEvents: 'none' }}
                            >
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
                                Фото Б/У устройства (перетащите или нажмите)
                              </Text>
                            </Group>
                          </Dropzone>

                          {uploadedPhotos.length > 0 && (
                            <Group gap="xs" wrap="wrap">
                              {uploadedPhotos.map((ph) => (
                                <Paper key={ph.id} p={3} pos="relative" w={68} withBorder>
                                  <Image
                                    src={ph.previewUrl}
                                    alt={ph.name}
                                    h={46}
                                    w={60}
                                    radius="xs"
                                    fit="cover"
                                  />
                                  <ActionIcon
                                    type="button"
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
                    </>
                  )}

                  {/* 3.5. Сформированная смешанная накладная приёмки (Новый + Б/У + Аксессуар + Партии): проверка всех позиций перед проведением */}
                  {invoiceLines.length > 0 && (
                    <Paper
                      p={isMobile ? 'sm' : 'md'}
                      radius="md"
                      data-testid="staged-invoice-panel"
                      style={{
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #99F6E4',
                      }}
                    >
                      <Stack gap="xs">
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                          <Group gap={6} align="center" wrap="nowrap">
                            <ListChecks size={16} color="#0D9488" />
                            <Text size="sm" fw={700} c="#0F172A" className="tabular-nums">
                              Накладная ({invoiceLines.length} поз. · {invoiceTotalUnits} шт.)
                            </Text>
                          </Group>

                          <Badge
                            size="sm"
                            color="teal"
                            variant="light"
                            className="tabular-nums"
                            styles={{ root: { textTransform: 'none' } }}
                          >
                            {formatMoney(invoiceTotalRetailRub)}
                          </Badge>
                        </Group>

                        {(invoiceLuhnWarningsCount > 0 ||
                          (showCost && invoiceTotalPurchaseRub > 0)) && (
                          <Group gap={6} wrap="wrap">
                            {invoiceLuhnWarningsCount > 0 && (
                              <Badge
                                size="xs"
                                color="yellow"
                                variant="filled"
                                className="tabular-nums"
                              >
                                Luhn ⚠: {invoiceLuhnWarningsCount}
                              </Badge>
                            )}
                            {showCost && invoiceTotalPurchaseRub > 0 && (
                              <Badge
                                size="xs"
                                color="gray"
                                variant="outline"
                                className="tabular-nums"
                              >
                                Закуп: {formatMoney(invoiceTotalPurchaseRub)}
                              </Badge>
                            )}
                          </Group>
                        )}

                        <ScrollArea.Autosize mah={230} type="scroll">
                          <Stack gap={6}>
                            {invoiceLines.map((entry, idx) => {
                              const isAcc = entry.line.trackingType === 'quantity';
                              const isUsed = !isAcc && entry.line.condition === 'used';
                              const specParts = [
                                entry.line.storage,
                                entry.line.color,
                                entry.line.simType,
                              ].filter(Boolean);
                              return (
                                <Paper
                                  key={entry.id}
                                  p={8}
                                  radius="sm"
                                  data-testid={`staged-invoice-row-${idx}`}
                                  style={{
                                    backgroundColor: '#F8FAFC',
                                    border: '1px solid #E2E8F0',
                                  }}
                                >
                                  <Group
                                    justify="space-between"
                                    align="flex-start"
                                    wrap="nowrap"
                                    gap={8}
                                  >
                                    <Box style={{ minWidth: 0, flex: 1 }}>
                                      <Group gap={6} wrap="wrap" mb={2}>
                                        <Badge
                                          size="xs"
                                          color={isAcc ? 'teal' : isUsed ? 'orange' : 'blue'}
                                          variant="light"
                                        >
                                          {isAcc
                                            ? `Аксессуар · ${entry.line.quantity} шт.`
                                            : isUsed
                                              ? `Б/У${entry.line.batteryHealth != null ? ` · ${entry.line.batteryHealth}%` : ''}`
                                              : 'Новый'}
                                        </Badge>
                                        {entry.luhnWarning && (
                                          <Badge size="xs" color="yellow" variant="filled">
                                            ⚠ Luhn
                                          </Badge>
                                        )}
                                      </Group>

                                      <Text size="xs" fw={700} c="#0F172A" lineClamp={1}>
                                        {entry.line.modelName}
                                        {specParts.length > 0 ? ` · ${specParts.join(' · ')}` : ''}
                                      </Text>

                                      <Text
                                        size="11px"
                                        c="dimmed"
                                        className="mono-imei"
                                        lineClamp={1}
                                      >
                                        {isAcc
                                          ? entry.line.serialOrImei
                                            ? `EAN: ${entry.line.serialOrImei}`
                                            : `Кол-во: ${entry.line.quantity} шт.`
                                          : entry.line.serialOrImei}
                                        {entry.line.diagnostics
                                          ? ` · ${entry.line.diagnostics}`
                                          : ''}
                                      </Text>
                                    </Box>

                                    <Stack gap={4} align="flex-end" style={{ flexShrink: 0 }}>
                                      <Text
                                        size="xs"
                                        fw={700}
                                        c="#0F172A"
                                        className="tabular-nums"
                                      >
                                        {formatMoney(
                                          entry.line.retailPrice *
                                            (isAcc ? entry.line.quantity : 1),
                                        )}
                                      </Text>
                                      <Group gap={2} wrap="nowrap">
                                        <ActionIcon
                                          type="button"
                                          size="xs"
                                          variant="subtle"
                                          color="blue"
                                          aria-label="Вернуть позицию в форму"
                                          onClick={() => handleReturnInvoiceLineToForm(entry.id)}
                                        >
                                          <Pencil size={12} />
                                        </ActionIcon>
                                        <ActionIcon
                                          type="button"
                                          size="xs"
                                          variant="subtle"
                                          color="red"
                                          aria-label="Удалить из накладной"
                                          onClick={() => handleRemoveInvoiceLine(entry.id)}
                                        >
                                          <Trash2 size={12} />
                                        </ActionIcon>
                                      </Group>
                                    </Stack>
                                  </Group>
                                </Paper>
                              );
                            })}
                          </Stack>
                        </ScrollArea.Autosize>
                      </Stack>
                    </Paper>
                  )}

                  {/* 4. Если режим «Одиночная» + «Новое / Аксессуар»: карточка-сводка и быстрый запуск печати */}
                  {!batchStreamMode &&
                    watchedCondition === 'new' && (
                      <Paper
                        p={isMobile ? 'sm' : 'md'}
                        radius="md"
                        data-testid="receiving-tag-preview-card"
                        style={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                          flex:
                            invoiceLines.length === 0 &&
                            sessionAccepted.length === 0 &&
                            matchingPreorders.length === 0
                              ? 1
                              : undefined,
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                        }}
                      >
                        <Stack gap="sm">
                          <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                            <Group gap={6} align="center" wrap="nowrap">
                              {receivePrintKind === 'label' ? (
                                <Barcode size={15} color="#0D9488" />
                              ) : (
                                <Tag size={15} color="#2563EB" />
                              )}
                              <Text size="xs" fw={700} tt="uppercase" c="#64748B">
                                {receivePrintKind === 'label'
                                  ? 'Предпросмотр этикетки'
                                  : receivePrintKind === 'both'
                                    ? 'Ценник и этикетка'
                                    : 'Предпросмотр ценника'}
                              </Text>
                            </Group>
                            <Badge
                              size="xs"
                              color={activeProductBranch === 'accessory' ? 'teal' : 'blue'}
                              variant="light"
                            >
                              {activeProductBranch === 'accessory' ? 'Аксессуар' : 'Новое'}
                            </Badge>
                          </Group>

                          <SegmentedControl
                            fullWidth
                            size="xs"
                            color="teal"
                            radius="md"
                            data-testid="receive-print-kind-segmented"
                            value={receivePrintKind}
                            onChange={(val) => handleReceivePrintKindChange(val as PrintTargetKind)}
                            data={[
                              { value: 'price_tag', label: 'Ценник' },
                              { value: 'label', label: 'Этикетка' },
                              { value: 'both', label: 'Ценник + этикетка' },
                            ]}
                          />

                          <Paper
                            p="sm"
                            radius="md"
                            style={{
                              backgroundColor: '#F8FAFC',
                              border: '1px dashed #CBD5E1',
                            }}
                          >
                            <Stack gap={6}>
                              <Group justify="space-between" align="center" gap={6} wrap="nowrap">
                                <Text size="11px" c="dimmed" fw={600} lineClamp={1} style={{ flex: 1 }}>
                                  {selectedWarehouseDisplay}
                                </Text>
                                {receivePrintKind !== 'price_tag' && (
                                  <Badge size="xs" variant="light" color="teal" className="tabular-nums">
                                    Штрихкод 58×40
                                  </Badge>
                                )}
                              </Group>

                              <Text
                                size="sm"
                                fw={700}
                                c={watchedModelName.trim() ? '#0F172A' : 'dimmed'}
                                lineClamp={2}
                              >
                                {watchedModelName.trim() || 'Модель появится после скана или выбора'}
                              </Text>

                              {(watchedStorage || watchedColor || watchedSimType) && (
                                <Group gap={6} wrap="wrap">
                                  {watchedStorage && (
                                    <Badge size="xs" variant="outline" color="gray">
                                      {watchedStorage}
                                    </Badge>
                                  )}
                                  {watchedColor && (
                                    <Badge size="xs" variant="outline" color="gray">
                                      {watchedColor}
                                    </Badge>
                                  )}
                                  {watchedSimType && (
                                    <Badge size="xs" variant="outline" color="blue">
                                      {watchedSimType}
                                    </Badge>
                                  )}
                                </Group>
                              )}

                              <Divider color="#E2E8F0" />

                              <Group justify="space-between" align="flex-end" wrap="wrap" gap="xs">
                                <Box style={{ minWidth: 0 }}>
                                  <Text size="10px" tt="uppercase" c="dimmed" fw={600}>
                                    {watchedTrackingType === 'quantity'
                                      ? 'Количество'
                                      : watchedTrackingType === 'imei'
                                        ? 'IMEI'
                                        : 'Серийный №'}
                                  </Text>
                                  <Text
                                    size="xs"
                                    fw={600}
                                    c={
                                      watchedTrackingType === 'quantity' ||
                                      watchedSerialOrImei.trim()
                                        ? '#0F172A'
                                        : 'dimmed'
                                    }
                                    className="mono-imei"
                                    lineClamp={1}
                                  >
                                    {watchedTrackingType === 'quantity'
                                      ? `${watchedQuantity} шт.`
                                      : watchedSerialOrImei.trim() || 'Ожидание скана…'}
                                  </Text>
                                </Box>

                                {receivePrintKind !== 'label' && (
                                  <Text
                                    size="lg"
                                    fw={800}
                                    c={watchedRetailPrice > 0 ? '#0F172A' : 'dimmed'}
                                    className="tabular-nums"
                                  >
                                    {watchedRetailPrice > 0 ? formatMoney(watchedRetailPrice) : '— ₽'}
                                  </Text>
                                )}
                              </Group>
                            </Stack>
                          </Paper>

                          <Button
                            type="button"
                            fullWidth
                            size="sm"
                            variant="light"
                            color={receivePrintKind === 'label' ? 'teal' : 'blue'}
                            leftSection={<Printer size={15} />}
                            data-testid="receive-preview-print-btn"
                            onClick={() => handleOpenManualReceivePrint()}
                          >
                            {receivePrintKind === 'label'
                              ? 'Напечатать этикетку'
                              : receivePrintKind === 'both'
                                ? 'Напечатать ценник и этикетку'
                                : 'Напечатать ценник'}
                          </Button>

                          <Text size="11px" c="dimmed">
                            Скан коробки (EAN / MPN) → скан IMEI автоматически заполнит карточку в 2 касания.
                          </Text>
                        </Stack>
                      </Paper>
                    )}

                  {/* 5. Компактный счётчик принятых позиций за текущую сессию */}
                  {sessionAccepted.length > 0 && (
                    <Paper
                      p="sm"
                      radius="md"
                      style={{
                        backgroundColor: '#F0FDF4',
                        border: '1px solid #BBF7D0',
                      }}
                    >
                      <Stack gap={6}>
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                          <Group gap={6}>
                            <CheckCircle2 size={16} color="#0D9488" />
                            <Text size="xs" fw={700} c="#0F172A" className="tabular-nums">
                              Принято за сессию: {sessionTotalUnits} шт.
                            </Text>
                          </Group>

                          <Group gap={6} wrap="wrap">
                            <Button
                              type="button"
                              size="compact-xs"
                              variant="white"
                              color="teal"
                              leftSection={<Tag size={12} />}
                              data-testid="receive-session-print-tags-btn"
                              onClick={() => handleOpenSessionPrintModal()}
                            >
                              Ценники ({sessionAccepted.length})
                            </Button>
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
                                    <Text
                                      size="11px"
                                      c="dimmed"
                                      className="mono-imei"
                                      lineClamp={1}
                                    >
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
              </Grid.Col>
            </Grid>
          </Box>

          {/* ═══ ШАГ 3: Закреплённый футер действий (#FFFFFF) ═══ */}
          <Box
            px={isMobile ? 12 : 20}
            py={isMobile ? 10 : 12}
            style={{
              flexShrink: 0,
              backgroundColor: '#FFFFFF',
              borderTop: '1px solid #E2E8F0',
              paddingBottom: isMobile
                ? 'calc(10px + env(safe-area-inset-bottom, 0px))'
                : '12px',
            }}
          >
            {isMobile ? (
              <Stack gap={8}>
                <Group justify="space-between" align="center" gap="xs" wrap="wrap">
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
                      <Text size="xs" fw={600} c="#334155">
                        Сразу открыть печать ценников
                      </Text>
                    }
                  />

                  <Text
                    size="xs"
                    fw={700}
                    c="#0F172A"
                    className="tabular-nums"
                    data-testid="receive-footer-summary"
                  >
                    {batchStreamMode
                      ? `Партия: ${batchQueue.length} шт.`
                      : invoiceLines.length > 0
                        ? `Накладная: ${invoiceLines.length} поз. (${invoiceTotalUnits} шт.) • ${formatMoney(invoiceTotalRetailRub)}`
                        : `${singleLineUnits === 1 ? '1 позиция' : `${singleLineUnits} шт.`} • ${formatMoney(singleLineTotalRub)}`}
                  </Text>
                </Group>

                <Group justify="space-between" align="center" gap={6} wrap="wrap">
                  <SegmentedControl
                    size="xs"
                    color="teal"
                    radius="md"
                    data-testid="receive-footer-print-kind"
                    value={receivePrintKind}
                    onChange={(val) => handleReceivePrintKindChange(val as PrintTargetKind)}
                    data={[
                      { value: 'price_tag', label: 'Ценник' },
                      { value: 'label', label: 'Этикетка' },
                      { value: 'both', label: 'Оба' },
                    ]}
                  />

                  <Button
                    type="button"
                    variant="light"
                    color={receivePrintKind === 'label' ? 'teal' : 'blue'}
                    size="compact-xs"
                    leftSection={<Printer size={12} />}
                    data-testid="receive-open-print-btn"
                    onClick={() => handleOpenManualReceivePrint()}
                  >
                    {receivePrintKind === 'label'
                      ? 'Напечатать этикетку'
                      : receivePrintKind === 'both'
                        ? 'Ценник + этикетка'
                        : 'Напечатать ценник'}
                  </Button>
                </Group>

                {(!batchStreamMode || hasReceiveDraftContent) && (
                  <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                    {!batchStreamMode ? (
                      <Button
                        type="button"
                        variant="light"
                        color="teal"
                        size="compact-xs"
                        leftSection={<Plus size={12} />}
                        data-testid="add-to-invoice-btn"
                        onClick={handleAddCurrentToInvoice}
                      >
                        В накладную
                      </Button>
                    ) : (
                      <span />
                    )}

                    {hasReceiveDraftContent && (
                      <Button
                        type="button"
                        variant="subtle"
                        color="red"
                        size="compact-xs"
                        leftSection={<RotateCcw size={12} />}
                        data-testid="receive-clear-form-btn"
                        onClick={handleClearReceiveForm}
                      >
                        Очистить форму
                      </Button>
                    )}
                  </Group>
                )}

                <Group justify="space-between" align="center" gap="xs" wrap="nowrap">
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    className="crm-touch-btn"
                    style={{ flexShrink: 0 }}
                    onClick={handleCloseModal}
                  >
                    Отмена
                  </Button>

                  {batchStreamMode && (batchQueue.length > 0 || invoiceLines.length === 0) ? (
                    <Button
                      type="button"
                      color="teal"
                      size="sm"
                      style={{ flex: 1, minWidth: 0 }}
                      className="crm-touch-btn tabular-nums"
                      data-testid="batch-receive-submit-btn"
                      loading={receiveMutation.isPending || batchSaveProgress !== null}
                      disabled={!online || batchQueue.length === 0 || batchSaveProgress !== null}
                      onClick={() => void handleSaveBatchStream()}
                    >
                      {invoiceLines.length > 0
                        ? `Провести всё (${invoiceTotalUnits + batchQueue.length} шт.)`
                        : `Принять партию (${batchQueue.length} шт.)`}
                    </Button>
                  ) : invoiceLines.length > 0 ? (
                    <Button
                      type="button"
                      color="teal"
                      size="sm"
                      style={{ flex: 1, minWidth: 0 }}
                      className="crm-touch-btn tabular-nums"
                      data-testid="post-invoice-submit-btn"
                      loading={receiveMutation.isPending}
                      disabled={!online}
                      onClick={() => void handlePostStagedInvoice()}
                    >
                      {`Провести накладную (${invoiceTotalUnits} шт.)`}
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      color="blue"
                      size="sm"
                      style={{ flex: 1, minWidth: 0 }}
                      className="crm-touch-btn"
                      data-testid="single-receive-submit-btn"
                      loading={receiveMutation.isPending}
                      disabled={!online}
                    >
                      Принять на склад
                    </Button>
                  )}
                </Group>
              </Stack>
            ) : (
              <Stack gap={8}>
                <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                  <Group gap="sm" align="center" wrap="wrap" style={{ minWidth: 0 }}>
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
                        <Text size="xs" fw={600} c="#334155">
                          Сразу открыть печать ценников
                        </Text>
                      }
                    />

                    <SegmentedControl
                      size="xs"
                      color="teal"
                      radius="md"
                      data-testid="receive-footer-print-kind"
                      value={receivePrintKind}
                      onChange={(val) => handleReceivePrintKindChange(val as PrintTargetKind)}
                      data={[
                        { value: 'price_tag', label: 'Ценник' },
                        { value: 'label', label: 'Этикетка' },
                        { value: 'both', label: 'Ценник + этикетка' },
                      ]}
                    />
                  </Group>

                  <Group gap="xs" align="center" wrap="wrap">
                    <Badge
                      size="md"
                      variant="light"
                      color={invoiceLines.length > 0 && !batchStreamMode ? 'teal' : 'gray'}
                      className="tabular-nums"
                      data-testid="receive-footer-summary"
                      styles={{ root: { textTransform: 'none' } }}
                    >
                      {batchStreamMode
                        ? batchTotalRetailRub > 0
                          ? `Партия: ${batchQueue.length} шт. • ${formatMoney(batchTotalRetailRub)}`
                          : `Партия: ${batchQueue.length} шт.`
                        : invoiceLines.length > 0
                          ? `Накладная: ${invoiceLines.length} поз. (${invoiceTotalUnits} шт.) • ${formatMoney(invoiceTotalRetailRub)}`
                          : `${singleLineUnits === 1 ? '1 позиция' : `${singleLineUnits} шт.`} • ${formatMoney(singleLineTotalRub)}`}
                    </Badge>

                    {hasReceiveDraftContent && (
                      <Button
                        type="button"
                        variant="subtle"
                        color="red"
                        size="compact-xs"
                        leftSection={<RotateCcw size={13} />}
                        data-testid="receive-clear-form-btn"
                        onClick={handleClearReceiveForm}
                      >
                        Очистить форму
                      </Button>
                    )}
                  </Group>
                </Group>

                <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                  <Button
                    type="button"
                    variant="light"
                    color={receivePrintKind === 'label' ? 'teal' : 'blue'}
                    size="sm"
                    leftSection={<Printer size={15} />}
                    data-testid="receive-open-print-btn"
                    onClick={() => handleOpenManualReceivePrint()}
                  >
                    {receivePrintKind === 'label'
                      ? 'Напечатать этикетку'
                      : receivePrintKind === 'both'
                        ? 'Напечатать ценник и этикетку'
                        : 'Напечатать ценник'}
                  </Button>

                  <Group gap="xs" align="center" wrap="nowrap">
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      onClick={handleCloseModal}
                    >
                      Отмена
                    </Button>

                  {!batchStreamMode && (
                    <Button
                      type="button"
                      variant="light"
                      color="teal"
                      size="sm"
                      leftSection={<Plus size={14} />}
                      data-testid="add-to-invoice-btn"
                      onClick={handleAddCurrentToInvoice}
                    >
                      В накладную
                    </Button>
                  )}

                  <Tooltip disabled={online} label="Нет подключения к интернету" withArrow>
                    <Box component="span" style={{ display: 'inline-flex' }}>
                      {batchStreamMode && (batchQueue.length > 0 || invoiceLines.length === 0) ? (
                        <Button
                          type="button"
                          color="teal"
                          size="sm"
                          className="tabular-nums"
                          data-testid="batch-receive-submit-btn"
                          loading={receiveMutation.isPending || batchSaveProgress !== null}
                          disabled={!online || batchQueue.length === 0 || batchSaveProgress !== null}
                          onClick={() => void handleSaveBatchStream()}
                        >
                          <Group gap={8} wrap="nowrap">
                            <span>
                              {invoiceLines.length > 0
                                ? `Провести всё (${invoiceTotalUnits + batchQueue.length} шт.)`
                                : `Принять партию (${batchQueue.length} шт.)`}
                            </span>
                            <Kbd
                              size="xs"
                              style={{
                                backgroundColor: 'rgba(255,255,255,0.92)',
                                color: '#0F172A',
                              }}
                            >
                              Ctrl+Enter
                            </Kbd>
                          </Group>
                        </Button>
                      ) : invoiceLines.length > 0 ? (
                        <Button
                          type="button"
                          color="teal"
                          size="sm"
                          className="tabular-nums"
                          data-testid="post-invoice-submit-btn"
                          loading={receiveMutation.isPending}
                          disabled={!online}
                          onClick={() => void handlePostStagedInvoice()}
                        >
                          <Group gap={8} wrap="nowrap">
                            <span>{`Провести накладную (${invoiceTotalUnits} шт.)`}</span>
                            <Kbd
                              size="xs"
                              style={{
                                backgroundColor: 'rgba(255,255,255,0.92)',
                                color: '#0F172A',
                              }}
                            >
                              Ctrl+Enter
                            </Kbd>
                          </Group>
                        </Button>
                      ) : (
                        <Button
                          type="submit"
                          color="blue"
                          size="sm"
                          data-testid="single-receive-submit-btn"
                          loading={receiveMutation.isPending}
                          disabled={!online}
                        >
                          <Group gap={8} wrap="nowrap">
                            <span>Принять на склад</span>
                            <Kbd
                              size="xs"
                              style={{
                                backgroundColor: 'rgba(255,255,255,0.92)',
                                color: '#0F172A',
                              }}
                            >
                              Ctrl+Enter
                            </Kbd>
                          </Group>
                        </Button>
                      )}
                    </Box>
                  </Tooltip>
                  </Group>
                </Group>
              </Stack>
            )}
          </Box>
        </form>
      </SafeModal>

      {/* Вложенная мини-модалка создания новой модели в каталог в 1 клик */}
      <QuickCreateModelModal
        opened={createModalState.opened}
        initialName={createModalState.initialName}
        initialCategoryId={
          watchedCategoryId && categoryIdSet.has(String(watchedCategoryId))
            ? String(watchedCategoryId)
            : null
        }
        initialBrand={createModalState.initialBrand}
        initialRetailPrice={watchedRetailPrice > 0 ? watchedRetailPrice : 0}
        initialSerialEnabled={createModalState.initialSerialEnabled}
        categories={categories}
        staff={staff}
        onClose={() => setCreateModalState((prev) => ({ ...prev, opened: false }))}
        onCreated={(createdProduct, selectedTracking) => {
          modelLockedByUserRef.current = true;
          lastAutofilledCodeRef.current = '';
          if (createdProduct.brand?.trim()) setSelectedBrand(createdProduct.brand.trim());
          const createdIdStr = String(createdProduct.id);
          const createdCatStr = createdProduct.categoryId
            ? String(createdProduct.categoryId)
            : '';
          const normalizedProd: CatalogProduct = {
            ...createdProduct,
            id: createdIdStr,
            categoryId: createdCatStr,
          };

          setLocalProducts((prev) => {
            const withoutDup = prev.filter((p) => String(p.id) !== createdIdStr);
            return [normalizedProd, ...withoutDup];
          });

          // Строго выбираем String(created.id) и категорию с флагами shouldValidate / shouldDirty / shouldTouch
          setValue('modelId', createdIdStr, {
            shouldValidate: true,
            shouldDirty: true,
            shouldTouch: true,
          });
          setValue('modelName', normalizedProd.name, {
            shouldValidate: true,
            shouldDirty: true,
            shouldTouch: true,
          });
          if (createdCatStr && categoryIdSet.has(createdCatStr)) {
            setValue('categoryId', createdCatStr, {
              shouldValidate: true,
              shouldDirty: true,
              shouldTouch: true,
            });
          }

          setValue('trackingType', selectedTracking, {
            shouldValidate: true,
            shouldDirty: true,
            shouldTouch: true,
          });
          if (selectedTracking !== 'quantity') {
            setValue('quantity', 1, { shouldValidate: true, shouldDirty: true });
          }

          // Подставляем базовую цену только если поле розничной цены в форме приёмки пустое
          const currentRetail = Number(getValues('retailPrice')) || 0;
          if (currentRetail <= 0 && normalizedProd.price > 0) {
            setValue('retailPrice', normalizedProd.price, {
              shouldValidate: true,
              shouldDirty: true,
              shouldTouch: true,
            });
          }

          if (!String(getValues('storage') ?? '').trim()) {
            const inferredMem =
              extractStorageFromText(normalizedProd.memory) ||
              extractStorageFromText(normalizedProd.name);
            if (inferredMem) {
              setValue('storage', inferredMem, { shouldValidate: true, shouldDirty: true });
            }
          }
          if (!String(getValues('color') ?? '').trim()) {
            const inferredCol =
              normalizedProd.color?.trim() || extractColorFromText(normalizedProd.name);
            if (inferredCol) {
              setValue('color', inferredCol, { shouldValidate: true, shouldDirty: true });
            }
          }

          // Сохраняем отсканированный EAN / MPN / TAC, чтобы при сохранении приёмки записалась связка в самообучаемый кэш
          setScannedBoxState((prev) =>
            prev
              ? {
                  ...prev,
                  matched: true,
                  summaryText: normalizedProd.name,
                }
              : null,
          );

          const currentImeiDigits = cleanImeiDigits(getValues('serialOrImei') ?? '');
          if (currentImeiDigits.length === 15) {
            setDetectionStatus({
              kind: 'builtin_tac',
              tac: currentImeiDigits.slice(0, 8),
              label: normalizedProd.name,
            });
          } else {
            setDetectionStatus(null);
          }
          setAutoModeReason(null);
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

      {/* Печать ценника / этикетки на 1 позицию (вручную или авто-печать после приёмки) */}
      {autoPrintSingleRows.length > 0 && (
        <Suspense fallback={null}>
          <LazyPriceTagPrintModal
            opened={autoPrintSingleRows.length > 0}
            rows={autoPrintSingleRows}
            currentStore={resolvedCurrentStore}
            initialPrintKind={activePrintModalKind}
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

      {/* Пакетная печать ценников / этикеток (сетка А4 / термолента) на партию > 1 шт. */}
      {autoPrintBatchRows.length > 0 && (
        <Suspense fallback={null}>
          <LazyBatchPriceTagModal
            opened={autoPrintBatchRows.length > 0}
            initialRows={autoPrintBatchRows}
            currentStore={resolvedCurrentStore}
            initialPrintKind={activePrintModalKind}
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
