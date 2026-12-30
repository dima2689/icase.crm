import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Collapse,
  Divider,
  Group,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  AlertTriangle,
  ArrowRightLeft,
  Barcode,
  CalendarCheck,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  CreditCard,
  PackagePlus,
  QrCode,
  RotateCcw,
  Search,
  ShoppingBag,
  Sparkles,
  User,
  Wallet,
} from 'lucide-react';
import {
  resolveAllowedColumns,
  SAFE_UNIT_COLUMNS,
  supabase,
} from '../../api/client';
import { fetchPointCatalogAndStock } from '../../api/pos';
import {
  useCreateCatalogCategory,
  useReceiveStock,
  useStockList,
  useTransferStock,
} from '../../api/stock';
import { detectKnownBrandFromText, getVisibleDictionaryLabels, mergeBrandOptions, useModuleConfig } from '../../core/config';
import type {
  CatalogItem,
  CategoryRecord,
  ProductUnit,
  ShiftRecord,
  StaffProfile,
  StockStatusKey,
  StorePoint,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  createOperationId,
  executeIdempotentOperation,
} from '../../core/api/idempotencyGuard';
import {
  CreatableSelect,
  MoneyInput,
  SafeModal,
  SafeNumberInput,
  SafeSelect,
} from '../../core/ui';
import { ReceivingMarketPriceAdvisor } from '../../features/market/ReceivingMarketPriceAdvisor';
import type { ExistingCartSerialRef } from '../../features/pos/PosSerialInputModal';
import type { QuickPreorderInitialModel } from '../../features/preorders/QuickPreorderModal';
import {
  matchDynamicCategoryForDevice,
  persistSmartLearnedDevice,
  resolveDeviceFromScan,
  SIM_TYPE_SELECT_OPTIONS,
  type SmartRecognitionBadgeLabel,
} from '../../features/stock/utils/smartDeviceResolver';
import { playScannerBeep, useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { useResponsive } from '../../hooks/useResponsive';
import {
  findMarketBenchmarkForReceiving,
  useMarketPricesQuery,
} from '../../services/marketPricesService';
import {
  cleanScannedSerialOrImei,
  normalizeSerialComparisonKey,
} from '../../services/posSerialPromptConfig';
import { queryServerDeviceLookup } from '../../services/stock/serverDeviceLookup';
import {
  areColorsEquivalent,
  composeCanonicalDeviceProductName,
  extractColorFromText,
  extractStorageFromText,
  getOfficialModelSpecs,
  inferBrandFromModelName,
  isAccessoryOrSparePartName,
  preloadGsmaTacDatabase,
  saveQuickReceiveMemory,
  STORAGE_CHIP_OPTIONS,
} from '../../services/stock/tacDatabase';
import {
  areSerialOrImeiCodesEquivalent,
  isEsimEidBarcode,
  isValidImeiLuhn,
} from '../../utils/barcodeClassifier';
import {
  cleanImeiDigits,
  extractPhone10,
  formatMoney,
  fromKopeks,
  toKopeks,
} from '../../utils/format';
import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { MaskedTextInput } from '../MaskedTextInput';
import { CameraScannerModal } from '../scanner/CameraScannerModal';

export interface PosQuickReceiveSeed {
  scannedCode?: string;
  searchQuery?: string;
  catalogItem?: CatalogItem | null;
}

export interface PosQuickReceivedCartPayload {
  docNum: string;
  productId: string;
  unit: ProductUnit | null;
  catalogItem: CatalogItem;
  freshCatalog: CatalogItem[];
  qty: number;
  retailPrice: number;
  cost: number | null;
  imei: string;
  serialNo: string;
  trackSerial: boolean;
}

export interface PosQuickReceivedInstantSalePayload extends PosQuickReceivedCartPayload {
  paymentMethod: 'cash' | 'card' | 'sbp';
  customerPhone: string;
  customerName: string;
}

interface ExistingUnitLookupMatch {
  id: string;
  productId: string;
  productName: string;
  imei: string;
  imei2: string;
  serialNo: string;
  status: StockStatusKey;
  saleItemId: string | null;
  warehouseId: string;
  warehouseName: string;
  price: number | null;
  condition: string;
  batteryHealth: number | null;
}

export interface PosQuickReceiveModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  currentStore: StorePoint | null;
  currentShift: ShiftRecord | null;
  requireShift: boolean;
  onRequestOpenShift: () => void;
  catalogItems: CatalogItem[];
  existingCartSerials?: ExistingCartSerialRef[];
  existingCartItemsCount: number;
  /** Сумма уже лежащих в чеке товаров (за вычетом скидок, Trade-In и предоплаты) в копейках */
  existingCartNetKopeks: number;
  isSplitModeActive?: boolean;
  initialPaymentMode: 'cash' | 'card' | 'sbp';
  initialCustomerPhone: string;
  initialCustomerName: string;
  seed: PosQuickReceiveSeed | null;
  onOpenPreorderFallback?: (opts: {
    model?: QuickPreorderInitialModel | null;
    query?: string;
    price?: number;
  }) => void;
  onCompletedAddToCart: (payload: PosQuickReceivedCartPayload) => void;
  onCompletedInstantSale: (payload: PosQuickReceivedInstantSalePayload) => Promise<void>;
}

const DEFAULT_COLOR_CHIPS = [
  'Black',
  'White',
  'Natural Titanium',
  'Desert Titanium',
  'Blue',
  'Silver',
  'Space Black',
  'Midnight',
  'Starlight',
] as const;

function escapeRegExpLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function quotePostgrestLiteral(raw: string): string {
  const safe = raw.replace(/[\u0000-\u001f"\\]/g, '').trim();
  return `"${safe}"`;
}

/**
 * Выделяет чистое базовое имя семейства модели без дублирующихся хвостов памяти и цвета,
 * чтобы при переключении чипсов памяти/цвета никогда не склеивались названия вида «iPhone 16 128GB Black 256GB White».
 */
function stripTrailingStorageAndColor(
  rawName: string,
  storageToStrip?: string,
  colorToStrip?: string,
): string {
  let text = rawName.replace(/\s+/g, ' ').trim();
  if (!text) return '';

  if (colorToStrip?.trim()) {
    const colRx = new RegExp(
      `(?<![a-zа-яё0-9])${escapeRegExpLiteral(colorToStrip.trim())}(?![a-zа-яё0-9])`,
      'giu',
    );
    text = text.replace(colRx, ' ');
  }

  if (storageToStrip?.trim()) {
    const stRx = new RegExp(
      `(?<![a-zа-яё0-9])${escapeRegExpLiteral(storageToStrip.trim())}(?![a-zа-яё0-9])`,
      'giu',
    );
    text = text.replace(stRx, ' ');
  }

  text = text
    .replace(/(?<![a-zа-яё0-9])(64|128|256|512|1024|2048)\s*(gb|гб)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/(?<![a-zа-яё0-9])(1|2|4)\s*(tb|тб)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return text || rawName.trim();
}

function extractCleanSeedModelBase(catItem: CatalogItem, storage: string, color: string): string {
  const rawModelField = (catItem.model ?? '').replace(/\s+/g, ' ').trim();
  const rawBrand = (catItem.brand ?? '').replace(/\s+/g, ' ').trim();
  if (rawModelField && !extractStorageFromText(rawModelField)) {
    if (
      rawBrand &&
      catItem.name.toLowerCase().startsWith(rawBrand.toLowerCase()) &&
      !rawModelField.toLowerCase().startsWith(rawBrand.toLowerCase())
    ) {
      return stripTrailingStorageAndColor(`${rawBrand} ${rawModelField}`, storage, color);
    }
    return stripTrailingStorageAndColor(rawModelField, storage, color);
  }
  return stripTrailingStorageAndColor(catItem.name, storage, color);
}

export function PosQuickReceiveModal({
  opened,
  onClose,
  staff,
  currentStore,
  currentShift,
  requireShift,
  onRequestOpenShift,
  catalogItems,
  existingCartSerials = [],
  existingCartItemsCount,
  existingCartNetKopeks,
  isSplitModeActive = false,
  initialPaymentMode,
  initialCustomerPhone,
  initialCustomerName,
  seed,
  onOpenPreorderFallback,
  onCompletedAddToCart,
  onCompletedInstantSale,
}: PosQuickReceiveModalProps) {
  const { isMobile } = useResponsive();
  const isTouchDevice =
    isMobile ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);

  const { canViewCostPrice, canTransferStock, canManageStock } = usePermissions(staff);

  const stockListQuery = useStockList(staff, { enabled: opened });
  const marketPricesQuery = useMarketPricesQuery(opened && canViewCostPrice);
  const receiveStockMutation = useReceiveStock(staff);
  const transferStockMutation = useTransferStock();

  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);
  const receiveOpIdRef = useRef<string>(createOperationId());
  const lastCheckedCodeRef = useRef<string>('');

  const [cameraOpen, setCameraOpen] = useState(false);
  const [trackingMode, setTrackingMode] = useState<'serial' | 'quantity'>('serial');
  const [condition, setCondition] = useState<'new' | 'used'>('new');
  const [rawCode, setRawCode] = useState('');
  const [eidRejected, setEidRejected] = useState(false);
  const [recognitionBadge, setRecognitionBadge] = useState<SmartRecognitionBadgeLabel | null>(null);

  const createCategoryMutation = useCreateCatalogCategory();
  const { config: moduleConfig, addOption: addModuleOption } = useModuleConfig();
  const [localCategories, setLocalCategories] = useState<CategoryRecord[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [modelName, setModelName] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [brand, setBrand] = useState<string>('');
  const [storage, setStorage] = useState('');
  const [color, setColor] = useState('');
  const [simType, setSimType] = useState('');
  const [boxEan, setBoxEan] = useState('');
  const [boxMpn, setBoxMpn] = useState('');

  const [quantity, setQuantity] = useState<number>(1);
  const [batteryHealth, setBatteryHealth] = useState<number | ''>(92);
  const [note, setNote] = useState('');

  const [retailPrice, setRetailPrice] = useState<number | ''>('');
  const [purchasePrice, setPurchasePrice] = useState<number | ''>('');
  const [supplierId, setSupplierId] = useState<string | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'sbp'>(initialPaymentMode);
  const [clientSectionOpen, setClientSectionOpen] = useState(false);
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerName, setCustomerName] = useState('');

  const [submittingMode, setSubmittingMode] = useState<
    'cart' | 'sell' | 'transfer-cart' | 'transfer-sell' | null
  >(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [existingUnitMatch, setExistingUnitMatch] = useState<ExistingUnitLookupMatch | null>(null);
  const [confirmedSoldReentry, setConfirmedSoldReentry] = useState(false);

  const effectiveCategories = useMemo<CategoryRecord[]>(() => {
    const map = new Map<string, CategoryRecord>();
    if (stockListQuery.data?.categories && stockListQuery.data.categories.length > 0) {
      for (const c of stockListQuery.data.categories) {
        map.set(String(c.id), c);
      }
    } else {
      for (const item of catalogItems) {
        if (item.kind !== 'product' || !item.categoryId) continue;
        if (!map.has(item.categoryId)) {
          map.set(item.categoryId, {
            id: item.categoryId,
            name: item.categoryName || 'Товары',
            parentId: item.parentCategoryId || null,
            isDevice: item.filterGroup === 'new' || item.filterGroup === 'used',
            isUsed: item.filterGroup === 'used',
          });
        }
      }
    }
    for (const lc of localCategories) {
      map.set(String(lc.id), lc);
    }
    return Array.from(map.values());
  }, [stockListQuery.data?.categories, catalogItems, localCategories]);

  const effectiveProducts = useMemo(() => {
    if (stockListQuery.data?.products && stockListQuery.data.products.length > 0) {
      return stockListQuery.data.products;
    }
    return catalogItems
      .filter(
        (c): c is CatalogItem & { productId: string } =>
          c.kind === 'product' && Boolean(c.productId),
      )
      .map((c) => ({
        id: c.productId,
        name: c.name,
        categoryId: c.categoryId || '',
        brand: c.brand,
        model: c.model,
        memory: c.memory,
        color: c.color,
        trackSerial: c.trackSerial,
        barcode: c.barcode,
        condition: c.rawCondition || 'Новый',
        price: c.price,
        cost: canViewCostPrice ? (c.cost ?? null) : null,
      }));
  }, [stockListQuery.data?.products, catalogItems, canViewCostPrice]);

  const categorySelectData = useMemo(
    () =>
      effectiveCategories.map((c) => ({
        value: c.id,
        label: c.name,
      })),
    [effectiveCategories],
  );

  const brandSelectData = useMemo(
    () =>
      mergeBrandOptions(
        getVisibleDictionaryLabels(moduleConfig.stock.dictionaries.brands),
        getVisibleDictionaryLabels(moduleConfig.repairs.dictionaries.brands),
        effectiveProducts.map((pr) => pr.brand),
        brand ? [brand] : undefined,
      ),
    [
      moduleConfig.stock.dictionaries.brands,
      moduleConfig.repairs.dictionaries.brands,
      effectiveProducts,
      brand,
    ],
  );

  const supplierSelectData = useMemo(
    () =>
      (stockListQuery.data?.suppliers ?? []).map((s) => ({
        value: s.id,
        label: s.name,
      })),
    [stockListQuery.data?.suppliers],
  );

  const productTemplateOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: Array<{ value: string; label: string }> = [];
    for (const p of effectiveProducts) {
      if (!p.id || seen.has(p.id)) continue;
      seen.add(p.id);
      const priceHint = p.price > 0 ? ` · ${formatMoney(p.price)}` : '';
      opts.push({
        value: p.id,
        label: `${p.name}${priceHint}`,
      });
      if (opts.length >= 250) break;
    }
    return opts;
  }, [effectiveProducts]);

  const applySmartCodeResolution = useCallback(
    async (incomingRaw: string) => {
      const normalized = normalizeScannerCode(String(incomingRaw ?? '').trim());
      if (!normalized) return;

      if (isEsimEidBarcode(normalized)) {
        playScannerBeep('error');
        setEidRejected(true);
        setRawCode('');
        return;
      }

      setEidRejected(false);
      setFormError(null);
      setConfirmedSoldReentry(false);

      const resolved = resolveDeviceFromScan(normalized, {
        categories: effectiveCategories,
        models: effectiveProducts,
        stockHistory: stockListQuery.data?.rows,
        condition,
      });

      if (resolved.codeType === 'ean' && resolved.cleanedCode) {
        setBoxEan(resolved.cleanedCode);
        if (resolved.trackingType === 'quantity') {
          setTrackingMode('quantity');
          setRawCode(resolved.cleanedCode);
        }
      } else if (resolved.codeType === 'mpn' && resolved.cleanedCode) {
        setBoxMpn(resolved.cleanedCode);
      } else {
        setRawCode(cleanScannedSerialOrImei(normalized));
        if (resolved.trackingType !== 'quantity') {
          setTrackingMode('serial');
        }
      }

      if (resolved.recognized) {
        setRecognitionBadge(resolved.statusBadgeLabel);
        if (resolved.modelId) {
          setSelectedProductId(resolved.modelId);
        }
        if (resolved.modelName) {
          setModelName(
            resolved.trackingType !== 'quantity'
              ? stripTrailingStorageAndColor(
                  resolved.modelName,
                  resolved.storage,
                  resolved.color,
                )
              : resolved.modelName,
          );
        }
        if (resolved.brand) {
          setBrand(resolved.brand);
        }
        if (resolved.categoryId) {
          setCategoryId(resolved.categoryId);
        }
        if (resolved.storage) {
          setStorage(resolved.storage);
        }
        if (resolved.color) {
          setColor(resolved.color);
        }
        if (resolved.simType) {
          setSimType(resolved.simType);
        }
        if (resolved.retailPrice && resolved.retailPrice > 0) {
          setRetailPrice((prev) =>
            prev === '' || Number(prev) <= 0 ? resolved.retailPrice! : prev,
          );
        }
        if (canViewCostPrice && resolved.purchasePrice && resolved.purchasePrice > 0) {
          setPurchasePrice((prev) =>
            prev === '' || Number(prev) <= 0 ? resolved.purchasePrice! : prev,
          );
        }
        playScannerBeep('success');
        return;
      }

      try {
        const serverHint = await queryServerDeviceLookup(normalized);
        if (serverHint?.modelName) {
          setRecognitionBadge('Распознано по IMEI/TAC');
          const cleanServerBase = stripTrailingStorageAndColor(
            serverHint.modelName,
            serverHint.storage || undefined,
            serverHint.color || undefined,
          );
          setModelName((prev) => prev.trim() || cleanServerBase);
          const srvBrand = (serverHint.brand && serverHint.brand !== 'Смартфон' ? serverHint.brand : '') || detectKnownBrandFromText(serverHint.modelName, brandSelectData) || '';
          if (srvBrand) setBrand((prev) => prev || srvBrand);
          if (serverHint.storage) setStorage((prev) => prev || serverHint.storage || '');
          if (serverHint.color) setColor((prev) => prev || serverHint.color || '');
          const matchedCat = matchDynamicCategoryForDevice({
            brand: serverHint.brand || inferBrandFromModelName(serverHint.modelName),
            modelName: serverHint.modelName,
            condition,
            categories: effectiveCategories,
          });
          if (matchedCat) {
            setCategoryId((prev) => prev || matchedCat);
          }
          playScannerBeep('success');
        }
      } catch {
        // ignore offline lookup errors
      }
    },
    [
      effectiveCategories,
      effectiveProducts,
      stockListQuery.data?.rows,
      condition,
      canViewCostPrice,
    ],
  );

  // Инициализация состояния при открытии модалки
  useEffect(() => {
    if (!opened) {
      setCameraOpen(false);
      setSubmittingMode(null);
      setFormError(null);
      setExistingUnitMatch(null);
      setConfirmedSoldReentry(false);
      lastCheckedCodeRef.current = '';
      return;
    }

    void preloadGsmaTacDatabase();
    receiveOpIdRef.current = createOperationId();
    lastCheckedCodeRef.current = '';

    setEidRejected(false);
    setRecognitionBadge(null);
    setFormError(null);
    setExistingUnitMatch(null);
    setConfirmedSoldReentry(false);
    setSubmittingMode(null);
    setQuantity(1);
    setBatteryHealth(92);
    setNote('');
    setBoxEan('');
    setBoxMpn('');
    setSimType('');
    setSupplierId(null);

    setPaymentMethod(initialPaymentMode);
    setCustomerPhone(initialCustomerPhone || '');
    setCustomerName(initialCustomerName || '');
    setClientSectionOpen(Boolean(initialCustomerPhone?.trim() || initialCustomerName?.trim()));

    const catItem = seed?.catalogItem ?? null;
    const incomingScan = normalizeScannerCode(String(seed?.scannedCode ?? '').trim());
    const incomingQuery = String(seed?.searchQuery ?? '').trim();

    if (catItem && catItem.kind === 'product') {
      const isUsedCard = catItem.conditionLabel === 'Б/У';
      const inferredStorage =
        catItem.memory?.trim() || extractStorageFromText(catItem.name) || '';
      const inferredColor =
        catItem.color?.trim() || extractColorFromText(catItem.name) || '';
      const serialTracked =
        catItem.trackSerial ||
        (!isAccessoryOrSparePartName(catItem.name) && catItem.filterGroup !== 'accessories');
      const baseTitle = serialTracked
        ? extractCleanSeedModelBase(catItem, inferredStorage, inferredColor)
        : catItem.name;

      setSelectedProductId(catItem.productId);
      setCondition(isUsedCard ? 'used' : 'new');
      setTrackingMode(serialTracked ? 'serial' : 'quantity');
      setModelName(baseTitle);
      setBrand((catItem.brand && catItem.brand !== 'Смартфон' ? catItem.brand : '') || detectKnownBrandFromText(catItem.name, brandSelectData) || '');
      setCategoryId(catItem.categoryId || null);
      setStorage(serialTracked ? inferredStorage : '');
      setColor(serialTracked ? inferredColor : '');
      setBoxEan(catItem.barcode || '');
      setRetailPrice(catItem.price > 0 ? catItem.price : '');
      setPurchasePrice(
        canViewCostPrice && catItem.cost != null && catItem.cost > 0 ? catItem.cost : '',
      );
      setRawCode(incomingScan ? cleanScannedSerialOrImei(incomingScan) : '');
    } else if (incomingScan) {
      setSelectedProductId(null);
      setCondition('new');
      setTrackingMode('serial');
      setModelName('');
      setBrand('');
      setCategoryId(null);
      setStorage('');
      setColor('');
      setRetailPrice('');
      setPurchasePrice('');
      setRawCode(cleanScannedSerialOrImei(incomingScan));
      void applySmartCodeResolution(incomingScan);
    } else if (incomingQuery) {
      const looksLikePureCode =
        incomingQuery.length >= 6 &&
        !/\s/.test(incomingQuery) &&
        /^[\dA-Za-z-]+$/.test(incomingQuery);
      setSelectedProductId(null);
      setCondition('new');

      if (looksLikePureCode && /\d{6,}/.test(incomingQuery)) {
        setTrackingMode('serial');
        setModelName('');
        setCategoryId(null);
        setStorage('');
        setColor('');
        setRetailPrice('');
        setPurchasePrice('');
        setRawCode(cleanScannedSerialOrImei(incomingQuery));
        void applySmartCodeResolution(incomingQuery);
      } else {
        const isAcc = isAccessoryOrSparePartName(incomingQuery);
        const st = isAcc ? '' : extractStorageFromText(incomingQuery) || '';
        const col = isAcc ? '' : extractColorFromText(incomingQuery) || '';
        const baseClean = isAcc
          ? incomingQuery
          : stripTrailingStorageAndColor(incomingQuery, st, col);
        const matchedCat = matchDynamicCategoryForDevice({
          brand: inferBrandFromModelName(incomingQuery),
          modelName: incomingQuery,
          condition: 'new',
          categories: effectiveCategories,
        });
        setTrackingMode(isAcc ? 'quantity' : 'serial');
        setModelName(baseClean);
        setBrand(detectKnownBrandFromText(incomingQuery, brandSelectData) || '');
        setCategoryId(matchedCat);
        setStorage(st);
        setColor(col);
        setRetailPrice('');
        setPurchasePrice('');
        setRawCode('');
      }
    } else {
      setSelectedProductId(null);
      setCondition('new');
      setTrackingMode('serial');
      setModelName('');
      setBrand('');
      setCategoryId(null);
      setStorage('');
      setColor('');
      setRetailPrice('');
      setPurchasePrice('');
      setRawCode('');
    }

    if (!isTouchDevice) {
      const timer = window.setTimeout(() => {
        if (catItem && !incomingScan) {
          codeInputRef.current?.focus();
        } else if (incomingScan) {
          priceInputRef.current?.focus();
        } else {
          codeInputRef.current?.focus();
        }
      }, 45);
      return () => window.clearTimeout(timer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, seed]);

  // Автоподбор категории при вводе модели
  useEffect(() => {
    if (!opened || categoryId || !modelName.trim() || effectiveCategories.length === 0) return;
    const matched = matchDynamicCategoryForDevice({
      brand: inferBrandFromModelName(modelName),
      modelName,
      condition,
      categories: effectiveCategories,
    });
    if (matched) {
      setCategoryId(matched);
    }
  }, [opened, categoryId, modelName, condition, effectiveCategories]);

  const canonicalPreviewTitle = useMemo(() => {
    const trimmed = modelName.trim();
    if (!trimmed) return '';
    return trackingMode === 'serial'
      ? composeCanonicalDeviceProductName(trimmed, storage, color)
      : trimmed;
  }, [modelName, storage, color, trackingMode]);

  // Автоподтягивание карточки и цены при выборе модификации (модель + память + цвет),
  // а при смене памяти/цвета на отсутствующую модификацию — честный сброс чужого selectedProductId
  useEffect(() => {
    if (!opened || !modelName.trim() || trackingMode !== 'serial') return;
    const canonicalTarget = canonicalPreviewTitle.trim().toLowerCase();
    if (!canonicalTarget) return;

    const exactVariant = effectiveProducts.find((p) => {
      if (!p.trackSerial) return false;
      const pNameLow = p.name.trim().toLowerCase();
      if (pNameLow === canonicalTarget) return true;
      const pMem = extractStorageFromText(p.memory) || extractStorageFromText(p.name) || '';
      const pCol = p.color?.trim() || extractColorFromText(p.name) || '';
      if (storage && pMem.toUpperCase() !== storage.toUpperCase()) return false;
      if (color && pCol && !areColorsEquivalent(pCol, color)) return false;
      if (color && !pCol && !pNameLow.includes(color.trim().toLowerCase())) return false;
      const baseClean = composeCanonicalDeviceProductName(modelName, storage, '')
        .trim()
        .toLowerCase();
      return Boolean(storage && baseClean && pNameLow.includes(baseClean));
    });

    if (exactVariant) {
      if (selectedProductId !== exactVariant.id) {
        setSelectedProductId(exactVariant.id);
        if (exactVariant.price > 0) {
          setRetailPrice(exactVariant.price);
        }
        if (canViewCostPrice && exactVariant.cost != null && exactVariant.cost > 0) {
          setPurchasePrice(exactVariant.cost);
        }
      }
      if (exactVariant.categoryId && !categoryId) {
        setCategoryId(exactVariant.categoryId);
      }
    } else if (selectedProductId) {
      const currentSelected = effectiveProducts.find((p) => p.id === selectedProductId);
      if (currentSelected) {
        const curMem =
          extractStorageFromText(currentSelected.memory) ||
          extractStorageFromText(currentSelected.name) ||
          '';
        const curCol =
          currentSelected.color?.trim() || extractColorFromText(currentSelected.name) || '';
        const memMismatch = Boolean(storage && curMem.toUpperCase() !== storage.toUpperCase());
        const colMismatch = Boolean(color && curCol && !areColorsEquivalent(curCol, color));
        if (memMismatch || colMismatch) {
          setSelectedProductId(null);
        }
      }
    }
  }, [
    opened,
    modelName,
    storage,
    color,
    trackingMode,
    canonicalPreviewTitle,
    effectiveProducts,
    selectedProductId,
    categoryId,
    canViewCostPrice,
  ]);

  const cleanCode = useMemo(() => cleanScannedSerialOrImei(rawCode), [rawCode]);
  const [debouncedCleanCode] = useDebouncedValue(cleanCode, 200);

  const duplicateInActiveCart = useMemo(() => {
    if (trackingMode !== 'serial' || cleanCode.length < 4) return null;
    const targetKey = normalizeSerialComparisonKey(cleanCode);
    if (targetKey.length < 4) return null;
    return (
      existingCartSerials.find(
        (entry) => normalizeSerialComparisonKey(entry.code) === targetKey,
      ) ?? null
    );
  }, [trackingMode, cleanCode, existingCartSerials]);

  /**
   * Детерминированная проверка кода в БД `units` + `local_sold_devices` (с безопасным экранированием PostgREST).
   * Вызывается как по debounce при вводе, так и синхронно перед отправкой формы, исключая гонку быстрого сканера.
   */
  const lookupExistingUnitByCode = useCallback(
    async (targetCleanCode: string): Promise<ExistingUnitLookupMatch | null> => {
      if (targetCleanCode.length < 5) {
        lastCheckedCodeRef.current = targetCleanCode;
        return null;
      }

      const digits = cleanImeiDigits(targetCleanCode);
      const is15 = /^\d{15}$/.test(digits);
      const snUpper = targetCleanCode.replace(/\s+/g, '').toUpperCase();
      const safeWildcardEscaped = snUpper.replace(/[%_]/g, '');

      try {
        const filterExpr = is15
          ? `imei.eq.${quotePostgrestLiteral(digits)},imei2.eq.${quotePostgrestLiteral(digits)},serial_no.eq.${quotePostgrestLiteral(snUpper)}`
          : `serial_no.ilike.${quotePostgrestLiteral(safeWildcardEscaped)},imei.eq.${quotePostgrestLiteral(snUpper)}`;

        const { data: unitRows } = await supabase
          .from('units')
          .select(
            'id,product_id,imei,imei2,serial_no,status,sale_item_id,warehouse_id,price,condition,battery_health',
          )
          .or(filterExpr)
          .in('status', ['in_stock', 'reserved', 'in_repair', 'in_transit', 'sold'])
          .limit(5);

        let pickedRow: Record<string, unknown> | null = null;
        if (Array.isArray(unitRows) && unitRows.length > 0) {
          const typedRows = unitRows as Array<Record<string, unknown>>;
          pickedRow =
            typedRows.find((r) => String(r.status ?? '') !== 'sold') ?? typedRows[0] ?? null;
        }

        // Для роли продавца проданные устройства скрыты из прямого SELECT units (warehouse_id IS NULL),
        // поэтому дополнительно проверяем безопасную RPC local_sold_devices() (миграция 0059)
        if (!pickedRow) {
          try {
            const { data: localSold } = await supabase.rpc('local_sold_devices');
            if (Array.isArray(localSold) && localSold.length > 0) {
              const matchedSold = (localSold as Array<Record<string, unknown>>).find((r) => {
                const rImei = cleanImeiDigits(String(r.imei ?? ''));
                const rImei2 = cleanImeiDigits(String(r.imei2 ?? ''));
                const rSn = String(r.serial_no ?? '').trim().toUpperCase();
                return (
                  (is15 && (rImei === digits || rImei2 === digits)) ||
                  (rSn && rSn === snUpper) ||
                  areSerialOrImeiCodesEquivalent(targetCleanCode, String(r.imei ?? '')) ||
                  areSerialOrImeiCodesEquivalent(targetCleanCode, String(r.serial_no ?? ''))
                );
              });
              if (matchedSold) {
                pickedRow = {
                  ...matchedSold,
                  status: 'sold',
                  warehouse_id: '',
                  price: null,
                  condition: 'Б/у отличное',
                  battery_health: null,
                };
              }
            }
          } catch {
            // ignore if RPC unavailable
          }
        }

        lastCheckedCodeRef.current = targetCleanCode;
        if (!pickedRow) return null;

        const whId = String(pickedRow.warehouse_id ?? '');
        const prodId = String(pickedRow.product_id ?? '');
        const statusVal = String(pickedRow.status ?? 'in_stock') as StockStatusKey;
        const knownWh =
          statusVal === 'sold'
            ? 'Продано ранее'
            : stockListQuery.data?.warehouses.find((w) => w.id === whId)?.name ||
              (whId === currentStore?.cashWh ? currentStore.name : 'Другой склад');
        const knownProd =
          effectiveProducts.find((p) => p.id === prodId)?.name ||
          canonicalPreviewTitle ||
          'Устройство';

        return {
          id: String(pickedRow.id ?? ''),
          productId: prodId,
          productName: knownProd,
          imei: String(pickedRow.imei ?? ''),
          imei2: String(pickedRow.imei2 ?? ''),
          serialNo: String(pickedRow.serial_no ?? ''),
          status: statusVal,
          saleItemId:
            pickedRow.sale_item_id != null && String(pickedRow.sale_item_id) !== ''
              ? String(pickedRow.sale_item_id)
              : null,
          warehouseId: whId,
          warehouseName: knownWh,
          price:
            pickedRow.price != null && Number(pickedRow.price) > 0
              ? Number(pickedRow.price)
              : null,
          condition: String(pickedRow.condition ?? 'Новый'),
          batteryHealth:
            pickedRow.battery_health != null ? Number(pickedRow.battery_health) : null,
        };
      } catch {
        lastCheckedCodeRef.current = targetCleanCode;
        return null;
      }
    },
    [
      stockListQuery.data?.warehouses,
      currentStore?.cashWh,
      currentStore?.name,
      effectiveProducts,
      canonicalPreviewTitle,
    ],
  );

  useEffect(() => {
    if (!opened || trackingMode !== 'serial' || debouncedCleanCode.length < 5) {
      setExistingUnitMatch(null);
      setConfirmedSoldReentry(false);
      return;
    }

    let cancelled = false;
    void lookupExistingUnitByCode(debouncedCleanCode).then((found) => {
      if (!cancelled) {
        setExistingUnitMatch(found);
        setConfirmedSoldReentry(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [opened, trackingMode, debouncedCleanCode, lookupExistingUnitByCode]);

  useBarcodeScanner({
    enabled: opened && !cameraOpen && submittingMode === null,
    minLength: 5,
    onScan: (scanned) => {
      void applySmartCodeResolution(scanned);
    },
  });

  const officialSpecs = useMemo(
    () => (modelName.trim() ? getOfficialModelSpecs(modelName) : null),
    [modelName],
  );

  const storageChipList = useMemo<string[]>(() => {
    if (officialSpecs?.memories && officialSpecs.memories.length > 0) {
      return officialSpecs.memories;
    }
    return STORAGE_CHIP_OPTIONS.map((o) => o.value).slice(0, 6);
  }, [officialSpecs]);

  const colorChipList = useMemo(() => {
    if (officialSpecs?.colors && officialSpecs.colors.length > 0) {
      return officialSpecs.colors.slice(0, 8);
    }
    return Array.from(DEFAULT_COLOR_CHIPS);
  }, [officialSpecs]);

  const marketBenchmark = useMemo(() => {
    if (!canViewCostPrice || !modelName.trim()) return null;
    const items = marketPricesQuery.data?.items ?? [];
    if (items.length === 0) return null;
    return findMarketBenchmarkForReceiving({
      modelName,
      storage: storage || null,
      marketItems: items,
    });
  }, [canViewCostPrice, modelName, storage, marketPricesQuery.data?.items]);

  const isImei15 = /^\d{15}$/.test(cleanCode);
  const isImeiLuhnInvalid = trackingMode === 'serial' && isImei15 && !isValidImeiLuhn(cleanCode);

  const matchedExistingQtyProduct = useMemo(() => {
    if (trackingMode !== 'quantity' || !selectedProductId) return null;
    return effectiveProducts.find((p) => p.id === selectedProductId) ?? null;
  }, [trackingMode, selectedProductId, effectiveProducts]);

  const isSellerExistingQtyPriceLocked =
    !canManageStock &&
    trackingMode === 'quantity' &&
    matchedExistingQtyProduct != null &&
    matchedExistingQtyProduct.price > 0;

  const effectiveRetailPriceNum = isSellerExistingQtyPriceLocked
    ? matchedExistingQtyProduct.price
    : Math.max(0, Number(retailPrice) || 0);
  const effectivePurchasePriceNum = canViewCostPrice ? Math.max(0, Number(purchasePrice) || 0) : 0;
  const effectiveQty =
    trackingMode === 'serial' ? 1 : Math.max(1, Math.trunc(Number(quantity) || 1));

  const liveMarginRub =
    canViewCostPrice && effectiveRetailPriceNum > 0 && effectivePurchasePriceNum > 0
      ? Math.round((effectiveRetailPriceNum - effectivePurchasePriceNum) * effectiveQty)
      : null;
  const liveMarginPct =
    liveMarginRub != null && effectiveRetailPriceNum > 0
      ? Math.round(
          ((effectiveRetailPriceNum - effectivePurchasePriceNum) / effectiveRetailPriceNum) * 1000,
        ) / 10
      : null;

  const projectedCheckoutTotalRub = fromKopeks(
    Math.max(0, existingCartNetKopeks + toKopeks(effectiveRetailPriceNum) * effectiveQty),
  );

  const canInstantSell =
    !isSplitModeActive && Boolean(currentStore?.cashWh) && (!requireShift || Boolean(currentShift));

  const handleSelectStorageChip = (nextStorage: string) => {
    setModelName((prev) => stripTrailingStorageAndColor(prev, storage, undefined));
    setStorage(nextStorage);
  };

  const handleSelectColorChip = (nextColor: string) => {
    setModelName((prev) => stripTrailingStorageAndColor(prev, undefined, color));
    setColor(nextColor);
  };

  const handleSelectExistingTemplate = (prodId: string | null) => {
    setSelectedProductId(prodId);
    if (!prodId) return;
    const found = effectiveProducts.find((p) => p.id === prodId);
    if (!found) return;
    const st = found.memory || extractStorageFromText(found.name) || '';
    const col = found.color || extractColorFromText(found.name) || '';
    setTrackingMode(found.trackSerial ? 'serial' : 'quantity');
    setModelName(
      found.trackSerial ? stripTrailingStorageAndColor(found.name, st, col) : found.name,
    );
    if (found.categoryId) setCategoryId(found.categoryId);
    setStorage(found.trackSerial ? st : '');
    setColor(found.trackSerial ? col : '');
    if (found.price > 0) setRetailPrice(found.price);
    if (canViewCostPrice && found.cost != null && found.cost > 0) {
      setPurchasePrice(found.cost);
    }
  };

  const validateCustomerPhoneBeforeSale = (): boolean => {
    const trimmedPhone = customerPhone.trim();
    if (!trimmedPhone) return true;
    const digits10 = extractPhone10(trimmedPhone);
    if (digits10.length > 0 && digits10.length !== 10) {
      setClientSectionOpen(true);
      setFormError(
        'Введите полный номер телефона покупателя (10 цифр после +7) либо очистите поле телефона',
      );
      return false;
    }
    return true;
  };

  // Сценарий А: Экземпляр уже числится на складе кассы или другом складе сети -> Переместить и в чек / сразу продать
  const handleTransferExistingUnitToPos = async (targetAction: 'cart' | 'sell') => {
    if (!existingUnitMatch || !currentStore?.cashWh || submittingMode !== null) return;
    if (targetAction === 'sell' && !validateCustomerPhoneBeforeSale()) return;
    if (targetAction === 'sell' && requireShift && !currentShift) {
      setFormError('Кассовая смена закрыта — откройте смену либо добавьте товар в чек');
      onRequestOpenShift();
      return;
    }

    setFormError(null);
    setSubmittingMode(targetAction === 'sell' ? 'transfer-sell' : 'transfer-cart');

    try {
      const wasTransferred =
        Boolean(existingUnitMatch.warehouseId) &&
        existingUnitMatch.warehouseId !== currentStore.cashWh;

      let transferDocNum = 'СКЛАД';
      if (wasTransferred) {
        const trRes = await transferStockMutation.mutateAsync({
          requestId: createOperationId(),
          fromWarehouseId: existingUnitMatch.warehouseId,
          toWarehouseId: currentStore.cashWh,
          comment: `Быстрое перемещение в кассу POS (${currentStore.name})`,
          items: [
            {
              rowId: `unit:${existingUnitMatch.id}`,
              productId: existingUnitMatch.productId,
              unitId: existingUnitMatch.id,
              model: existingUnitMatch.productName,
              imei: existingUnitMatch.imei || existingUnitMatch.serialNo,
              qty: 1,
            },
          ],
        });
        transferDocNum = trRes.docNum || 'ПМ';
      }

      const freshCatalog = await fetchPointCatalogAndStock(
        currentStore.id,
        currentStore.cashWh,
        canViewCostPrice,
      );
      const catItem = freshCatalog.find(
        (c) => c.kind === 'product' && c.productId === existingUnitMatch.productId,
      );
      const foundUnit: ProductUnit =
        catItem?.units.find((u) => u.id === existingUnitMatch.id) ?? {
          id: existingUnitMatch.id,
          productId: existingUnitMatch.productId,
          imei: existingUnitMatch.imei,
          imei2: existingUnitMatch.imei2,
          serialNo: existingUnitMatch.serialNo,
          warehouseId: currentStore.cashWh,
          status: 'in_stock',
          condition: existingUnitMatch.condition,
          batteryHealth: existingUnitMatch.batteryHealth,
          kit: '',
          diagnostics: '',
          note: '',
          cost: null,
          price: existingUnitMatch.price ?? catItem?.price ?? effectiveRetailPriceNum,
          photoPaths: [],
          originRef: '',
          lastRef: transferDocNum,
          createdAt: new Date().toISOString(),
        };

      const resolvedPrice = foundUnit.price ?? catItem?.price ?? effectiveRetailPriceNum;
      if (!resolvedPrice || resolvedPrice <= 0) {
        setFormError('У экземпляра не задана розничная цена — укажите цену в карточке склада');
        return;
      }

      const resolvedCatItem: CatalogItem = catItem ?? {
        key: `product:${existingUnitMatch.productId}`,
        kind: 'product',
        filterGroup: existingUnitMatch.condition.toLowerCase().startsWith('б/у') ? 'used' : 'new',
        productId: existingUnitMatch.productId,
        serviceId: null,
        name: existingUnitMatch.productName,
        brand: inferBrandFromModelName(existingUnitMatch.productName) || '',
        model: existingUnitMatch.productName,
        memory: storage,
        color,
        sku: '',
        barcode: '',
        categoryId: categoryId || '',
        parentCategoryId: '',
        categoryName: 'Устройства',
        conditionLabel: existingUnitMatch.condition.toLowerCase().startsWith('б/у')
          ? 'Б/У'
          : 'Новый',
        rawCondition: existingUnitMatch.condition,
        batteryHealth: existingUnitMatch.batteryHealth,
        trackSerial: true,
        availableQty: 1,
        price: resolvedPrice,
        cost: foundUnit.cost ?? null,
        units: [foundUnit],
        imeis: [foundUnit.imei || foundUnit.serialNo].filter(Boolean),
        imeisText: foundUnit.imei || foundUnit.serialNo,
      };

      const payload: PosQuickReceivedCartPayload = {
        docNum: transferDocNum,
        productId: existingUnitMatch.productId,
        unit: foundUnit,
        catalogItem: resolvedCatItem,
        freshCatalog,
        qty: 1,
        retailPrice: resolvedPrice,
        cost: foundUnit.cost ?? resolvedCatItem.cost ?? null,
        imei: /^\d{15}$/.test(foundUnit.imei) ? foundUnit.imei : '',
        serialNo: !/^\d{15}$/.test(foundUnit.imei) ? foundUnit.serialNo || foundUnit.imei : '',
        trackSerial: true,
      };

      if (targetAction === 'sell') {
        await onCompletedInstantSale({
          ...payload,
          paymentMethod,
          customerPhone,
          customerName,
        });
      } else {
        onCompletedAddToCart(payload);
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Не удалось переместить экземпляр на кассу',
      );
    } finally {
      setSubmittingMode(null);
    }
  };

  // Сценарий Б: Проведение приёмки (save_stock_document) + добавление в чек ИЛИ мгновенная продажа
  const executeQuickReceive = async (targetAction: 'cart' | 'sell') => {
    if (submittingMode !== null) return;
    setFormError(null);

    if (!currentStore?.cashWh) {
      setFormError('Для выбранной торговой точки не назначен склад кассы');
      return;
    }

    if (targetAction === 'sell' && !validateCustomerPhoneBeforeSale()) {
      return;
    }

    if (targetAction === 'sell' && requireShift && !currentShift) {
      setFormError('Кассовая смена закрыта — откройте смену либо нажмите «Принять и в чек»');
      onRequestOpenShift();
      return;
    }

    const trimmedModel = modelName.trim();
    if (trimmedModel.length < 2) {
      setFormError('Укажите название модели или выберите товар из справочника');
      modelInputRef.current?.focus();
      return;
    }

    let verifiedExistingUnit = existingUnitMatch;
    if (trackingMode === 'serial') {
      if (cleanCode.length < 4) {
        setFormError('Отсканируйте или введите IMEI (15 цифр) либо серийный номер S/N');
        codeInputRef.current?.focus();
        return;
      }
      if (isEsimEidBarcode(rawCode)) {
        setFormError('Отсканирован 32-значный EID (eSIM). Отсканируйте 15-значный IMEI или S/N');
        return;
      }
      if (isImeiLuhnInvalid) {
        setFormError(
          'Ошибка контрольной суммы 15-значного IMEI (алгоритм Луна) — проверьте цифры',
        );
        codeInputRef.current?.focus();
        return;
      }
      if (duplicateInActiveCart) {
        setFormError(
          `Код ${cleanCode} уже находится в текущем чеке («${duplicateInActiveCart.itemName}»)`,
        );
        return;
      }

      // Синхронная допроверка БД, если пользователь нажал кнопку быстрее 200 мс после аппаратного скана
      if (lastCheckedCodeRef.current !== cleanCode) {
        verifiedExistingUnit = await lookupExistingUnitByCode(cleanCode);
        setExistingUnitMatch(verifiedExistingUnit);
      }

      if (verifiedExistingUnit) {
        if (verifiedExistingUnit.status !== 'sold') {
          setFormError(
            `Экземпляр ${cleanCode} уже числится в базе (${verifiedExistingUnit.warehouseName}). Используйте кнопку действия в плашке выше.`,
          );
          return;
        }
        if (!confirmedSoldReentry) {
          setFormError(
            'Это устройство ранее уже продавалось — отметьте галочку подтверждения повторного приёма выше',
          );
          return;
        }
      }
    }

    if (effectiveRetailPriceNum <= 0) {
      setFormError('Укажите розничную цену продажи больше 0 ₽');
      priceInputRef.current?.focus();
      return;
    }

    if (
      canViewCostPrice &&
      effectivePurchasePriceNum > 0 &&
      effectiveRetailPriceNum < effectivePurchasePriceNum &&
      !canManageStock
    ) {
      setFormError('Розничная цена не может быть ниже закупочной себестоимости');
      return;
    }

    setSubmittingMode(targetAction);
    const currentReceiveOpId = receiveOpIdRef.current;
    const resolvedTrackingType: 'imei' | 'serial' | 'quantity' =
      trackingMode === 'quantity' ? 'quantity' : isImei15 ? 'imei' : 'serial';

    const cleanBaseModel =
      trackingMode === 'serial'
        ? stripTrailingStorageAndColor(trimmedModel, storage, color)
        : trimmedModel;

    try {
      const receiveResult = await executeIdempotentOperation(
        currentReceiveOpId,
        () =>
          receiveStockMutation.mutateAsync({
            requestId: currentReceiveOpId,
            warehouseId: currentStore.cashWh!,
            sourceKind: condition === 'used' ? 'buyout' : 'purchase',
            supplierId: canViewCostPrice && condition === 'new' ? supplierId : null,
            comment: 'Быстрая приёмка из кассы POS',
            lines: [
              {
                modelName: cleanBaseModel,
                productId: selectedProductId,
                categoryId,
                brand: brand.trim() || detectKnownBrandFromText(cleanBaseModel, brandSelectData) || undefined,
                trackingType: resolvedTrackingType,
                serialOrImei: trackingMode === 'serial' ? cleanCode : boxEan,
                imei: resolvedTrackingType === 'imei' ? cleanCode : undefined,
                quantity: effectiveQty,
                condition,
                batteryHealth:
                  condition === 'used' && batteryHealth !== '' ? Number(batteryHealth) : null,
                storage: trackingMode === 'serial' ? storage.trim() : '',
                color: trackingMode === 'serial' ? color.trim() : '',
                simType: trackingMode === 'serial' ? simType.trim() : '',
                note: note.trim(),
                diagnostics: condition === 'used' ? note.trim() : undefined,
                boxEan: boxEan.trim() || undefined,
                boxMpn: boxMpn.trim() || undefined,
                purchasePrice: canViewCostPrice ? effectivePurchasePriceNum : 0,
                retailPrice: effectiveRetailPriceNum,
                ...(trackingMode === 'serial'
                  ? verifiedExistingUnit && verifiedExistingUnit.status === 'sold'
                    ? {
                        expectedUnitId: verifiedExistingUnit.id,
                        expectedUnitStatus: 'sold',
                        expectedSaleItemId: verifiedExistingUnit.saleItemId,
                      }
                    : {
                        expectedUnitId: null,
                      }
                  : {}),
              },
            ],
          }),
        { kind: 'pos_quick_receive', onDuplicate: 'return-cached' },
      );

      receiveOpIdRef.current = createOperationId();

      const resolvedProductId =
        receiveResult.productIds?.[0] || selectedProductId || '';

      const canonicalDisplayTitle =
        trackingMode === 'serial'
          ? composeCanonicalDeviceProductName(cleanBaseModel, storage, color)
          : cleanBaseModel;

      try {
        persistSmartLearnedDevice({
          imei: resolvedTrackingType === 'imei' ? cleanCode : undefined,
          ean: boxEan || undefined,
          mpn: boxMpn || undefined,
          brand: brand.trim() || inferBrandFromModelName(canonicalDisplayTitle) || '',
          modelId: resolvedProductId || null,
          modelName: canonicalDisplayTitle,
          categoryId,
          storage: storage || undefined,
          color: color || undefined,
          simType: simType || undefined,
          purchasePrice: canViewCostPrice ? effectivePurchasePriceNum : undefined,
          retailPrice: effectiveRetailPriceNum,
        });
        if (resolvedProductId) {
          saveQuickReceiveMemory({
            imei: resolvedTrackingType === 'imei' ? cleanCode : undefined,
            modelId: resolvedProductId,
            modelName: canonicalDisplayTitle,
            categoryId: categoryId || '',
            storage: storage || '',
            color: color || '',
            lastPurchasePrice: canViewCostPrice ? effectivePurchasePriceNum : null,
            lastRetailPrice: effectiveRetailPriceNum,
          });
        }
      } catch {
        // non-critical local learning cache
      }

      // Единственный свежий запрос каталога кассы после приёмки (передаётся в PosScreen без повторного refetch)
      let freshCatalog = await fetchPointCatalogAndStock(
        currentStore.id,
        currentStore.cashWh,
        canViewCostPrice,
      );

      let matchedCatItem =
        freshCatalog.find((c) => c.kind === 'product' && c.productId === resolvedProductId) ?? null;

      let createdUnit: ProductUnit | null = null;
      if (trackingMode === 'serial') {
        createdUnit =
          matchedCatItem?.units.find(
            (u) =>
              (isImei15 && cleanImeiDigits(u.imei) === cleanImeiDigits(cleanCode)) ||
              areSerialOrImeiCodesEquivalent(cleanCode, u.imei) ||
              areSerialOrImeiCodesEquivalent(cleanCode, u.serialNo),
          ) ?? null;

        if (!createdUnit && resolvedProductId) {
          const cols = await resolveAllowedColumns();
          const unitSelect = cols.units || SAFE_UNIT_COLUMNS;
          const { data: dbUnits } = await supabase
            .from('units')
            .select(unitSelect)
            .eq('product_id', resolvedProductId)
            .eq('warehouse_id', currentStore.cashWh)
            .in('status', ['in_stock', 'reserved'])
            .order('created_at', { ascending: false })
            .limit(10);

          if (Array.isArray(dbUnits) && dbUnits.length > 0) {
            const rawHit =
              (dbUnits as unknown as Array<Record<string, unknown>>).find((r) => {
                const rImei = String(r.imei ?? '');
                const rSn = String(r.serial_no ?? '');
                return (
                  (isImei15 && cleanImeiDigits(rImei) === cleanImeiDigits(cleanCode)) ||
                  areSerialOrImeiCodesEquivalent(cleanCode, rImei) ||
                  areSerialOrImeiCodesEquivalent(cleanCode, rSn)
                );
              }) ?? (dbUnits[0] as unknown as Record<string, unknown>);

            createdUnit = {
              id: String(rawHit.id ?? ''),
              productId: resolvedProductId,
              imei: String(rawHit.imei ?? ''),
              imei2: String(rawHit.imei2 ?? ''),
              serialNo: String(rawHit.serial_no ?? ''),
              warehouseId: String(rawHit.warehouse_id ?? currentStore.cashWh),
              status: String(rawHit.status ?? 'in_stock') as StockStatusKey,
              condition: String(
                rawHit.condition ?? (condition === 'used' ? 'Б/у отличное' : 'Новый'),
              ),
              batteryHealth:
                rawHit.battery_health != null ? Number(rawHit.battery_health) : null,
              kit: String(rawHit.kit ?? ''),
              diagnostics: String(rawHit.diagnostics ?? ''),
              note: String(rawHit.note ?? ''),
              cost: canViewCostPrice ? effectivePurchasePriceNum : null,
              price:
                rawHit.price != null && Number(rawHit.price) > 0
                  ? Number(rawHit.price)
                  : effectiveRetailPriceNum,
              photoPaths: [],
              originRef: receiveResult.docNum,
              lastRef: receiveResult.docNum,
              createdAt: String(rawHit.created_at ?? new Date().toISOString()),
            };
          }
        }
      }

      if (!matchedCatItem) {
        matchedCatItem = {
          key: `product:${resolvedProductId}`,
          kind: 'product',
          filterGroup:
            condition === 'used' ? 'used' : trackingMode === 'serial' ? 'new' : 'accessories',
          productId: resolvedProductId,
          serviceId: null,
          name: canonicalDisplayTitle,
          brand: brand.trim() || inferBrandFromModelName(canonicalDisplayTitle) || '',
          model: cleanBaseModel,
          memory: storage,
          color,
          sku: '',
          barcode: boxEan,
          categoryId: categoryId || '',
          parentCategoryId: '',
          categoryName:
            effectiveCategories.find((c) => c.id === categoryId)?.name || 'Устройства',
          conditionLabel: condition === 'used' ? 'Б/У' : 'Новый',
          rawCondition: condition === 'used' ? 'Б/у отличное' : 'Новый',
          batteryHealth:
            condition === 'used' && batteryHealth !== '' ? Number(batteryHealth) : null,
          trackSerial: trackingMode === 'serial',
          availableQty: effectiveQty,
          price: effectiveRetailPriceNum,
          cost: canViewCostPrice ? effectivePurchasePriceNum : null,
          units: createdUnit ? [createdUnit] : [],
          imeis: createdUnit ? [createdUnit.imei || createdUnit.serialNo].filter(Boolean) : [],
          imeisText: createdUnit ? createdUnit.imei || createdUnit.serialNo : '',
        };
        freshCatalog = [matchedCatItem, ...freshCatalog];
      }

      const cartPayload: PosQuickReceivedCartPayload = {
        docNum: receiveResult.docNum,
        productId: resolvedProductId,
        unit: createdUnit,
        catalogItem: matchedCatItem,
        freshCatalog,
        qty: effectiveQty,
        retailPrice: effectiveRetailPriceNum,
        cost: canViewCostPrice ? effectivePurchasePriceNum : null,
        imei: resolvedTrackingType === 'imei' ? cleanCode : '',
        serialNo: resolvedTrackingType === 'serial' ? cleanCode : '',
        trackSerial: trackingMode === 'serial',
      };

      // Если триггер БД units_preorder автоматически поставил новый экземпляр в резерв под ожидавший предзаказ,
      // передаём его в штатный диалог резервов корзины вместо прямого списания без ведома кассира
      if (targetAction === 'sell' && createdUnit?.status === 'reserved') {
        notifications.show({
          color: 'yellow',
          title: `Приход ${receiveResult.docNum} проведён (авто-резерв предзаказа)`,
          message:
            'На эту модель был активный предзаказ — подтвердите выдачу клиенту в открывшемся окне кассы.',
        });
        onCompletedAddToCart(cartPayload);
        return;
      }

      if (targetAction === 'sell') {
        await onCompletedInstantSale({
          ...cartPayload,
          paymentMethod,
          customerPhone,
          customerName,
        });
      } else {
        onCompletedAddToCart(cartPayload);
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Не удалось провести быструю приёмку из кассы',
      );
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void executeQuickReceive('cart');
  };

  return (
    <>
      <SafeModal
        closeOnClickOutside={false}
        opened={opened}
        onClose={() => {
          if (submittingMode === null) onClose();
        }}
        closeOnEscape={!cameraOpen && submittingMode === null}
        fullScreen={isMobile}
        trapFocus={!isTouchDevice}
        centered
        size="lg"
        radius="md"
        zIndex={350}
        data-testid="pos-quick-receive-modal"
        title={
          <Group justify="space-between" align="center" gap="xs" wrap="wrap" pr="xs">
            <Group gap={8} align="center" wrap="nowrap">
              <PackagePlus size={19} color="#0D9488" />
              <Box>
                <Text fw={700} size="md" lh={1.2}>
                  Быстрая приёмка и продажа из кассы
                </Text>
                <Text size="xs" c="dimmed" lh={1.25}>
                  Склад точки: <b>{currentStore?.name || 'Не выбрана'}</b>
                </Text>
              </Box>
            </Group>

            {onOpenPreorderFallback && (
              <Button
                type="button"
                size="compact-xs"
                variant="subtle"
                color="indigo"
                leftSection={<CalendarCheck size={13} />}
                onClick={() => {
                  onClose();
                  onOpenPreorderFallback({
                    model: canonicalPreviewTitle
                      ? {
                          productId: selectedProductId,
                          name: canonicalPreviewTitle,
                          memory: storage || undefined,
                          color: color || undefined,
                          price: effectiveRetailPriceNum > 0 ? effectiveRetailPriceNum : undefined,
                        }
                      : null,
                    query: !canonicalPreviewTitle ? rawCode : undefined,
                    price: effectiveRetailPriceNum > 0 ? effectiveRetailPriceNum : undefined,
                  });
                }}
              >
                Под заказ (предзаказ)
              </Button>
            )}
          </Group>
        }
      >
        <form onSubmit={handleFormSubmit}>
          <Stack gap="sm">
            {/* 1. Переключатели типа учёта и состояния */}
            <Group justify="space-between" align="center" gap="xs" wrap="wrap">
              <SegmentedControl
                size="xs"
                radius="md"
                color="teal"
                value={trackingMode}
                onChange={(val) => setTrackingMode(val as 'serial' | 'quantity')}
                data={[
                  { label: 'Устройство (IMEI / S/N)', value: 'serial' },
                  { label: 'По количеству (шт.)', value: 'quantity' },
                ]}
              />

              <SegmentedControl
                size="xs"
                radius="md"
                color={condition === 'used' ? 'orange' : 'blue'}
                value={condition}
                onChange={(val) => setCondition(val as 'new' | 'used')}
                data={[
                  { label: 'Новое', value: 'new' },
                  { label: 'Б/У', value: 'used' },
                ]}
              />
            </Group>

            {/* 2. Скан IMEI / Серийного номера (или количество для аксессуара) */}
            {trackingMode === 'serial' ? (
              <Paper
                p="sm"
                radius="md"
                style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
              >
                <Stack gap={6}>
                  <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                    <Text size="xs" fw={700} c="dark.7">
                      IMEI (15 цифр) или серийный номер S/N *
                    </Text>
                    <Group gap={6} wrap="wrap">
                      {recognitionBadge && (
                        <Badge
                          size="xs"
                          color="teal"
                          variant="light"
                          leftSection={<Sparkles size={10} />}
                        >
                          {recognitionBadge}
                        </Badge>
                      )}
                      {cleanCode.length >= 4 && (
                        <Badge
                          size="xs"
                          variant="light"
                          color={
                            duplicateInActiveCart || isImeiLuhnInvalid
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
                              : 'IMEI · 15 цифр ✓'
                            : `S/N · ${cleanCode.length} симв.`}
                        </Badge>
                      )}
                    </Group>
                  </Group>

                  <Group gap="xs" wrap="nowrap" align="stretch">
                    <TextInput
                      ref={codeInputRef}
                      data-testid="pos-quick-receive-code-input"
                      style={{ flex: 1, minWidth: 0 }}
                      size="sm"
                      placeholder="Отсканируйте штрихкод коробки или введите IMEI / S/N…"
                      aria-label="IMEI или серийный номер устройства"
                      leftSection={<Barcode size={17} color="#0D9488" />}
                      value={rawCode}
                      onChange={(e) => {
                        const val = normalizeScannerCode(e.currentTarget.value);
                        if (isEsimEidBarcode(val)) {
                          playScannerBeep('error');
                          setEidRejected(true);
                          setRawCode('');
                          return;
                        }
                        setEidRejected(false);
                        setConfirmedSoldReentry(false);
                        setRawCode(val);
                      }}
                      onBlur={() => {
                        if (cleanCode.length >= 8 && !modelName.trim()) {
                          void applySmartCodeResolution(cleanCode);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && cleanCode.length >= 6 && !modelName.trim()) {
                          e.preventDefault();
                          void applySmartCodeResolution(cleanCode);
                        }
                      }}
                      styles={{
                        input: {
                          fontFamily:
                            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                          fontVariantNumeric: 'tabular-nums',
                        },
                      }}
                    />
                    <Button
                      type="button"
                      variant="light"
                      color="teal"
                      size="sm"
                      px="sm"
                      style={{ flexShrink: 0 }}
                      leftSection={<Camera size={15} />}
                      onClick={() => setCameraOpen(true)}
                    >
                      Камера
                    </Button>
                  </Group>

                  {eidRejected && (
                    <Alert
                      color="orange"
                      variant="light"
                      py={6}
                      px="sm"
                      icon={<AlertTriangle size={15} />}
                    >
                      <Text size="xs" fw={600}>
                        Отсканирован 32-значный EID (eSIM). Наведите сканер на 15-значный штрихкод IMEI или S/N.
                      </Text>
                    </Alert>
                  )}

                  {duplicateInActiveCart && (
                    <Alert
                      color="orange"
                      variant="light"
                      py={6}
                      px="sm"
                      icon={<AlertTriangle size={15} />}
                      data-testid="pos-quick-receive-cart-dup-alert"
                    >
                      <Text size="xs" fw={600}>
                        Код <span className="mono-imei">{cleanCode}</span> уже добавлен в текущий чек («{duplicateInActiveCart.itemName}»).
                      </Text>
                    </Alert>
                  )}

                  {/* Баннер, если этот IMEI уже числится на складе или ранее продавался (миграция 0065) */}
                  {existingUnitMatch && !duplicateInActiveCart && (
                    <Alert
                      color={
                        existingUnitMatch.status === 'in_stock'
                          ? existingUnitMatch.warehouseId === currentStore?.cashWh
                            ? 'teal'
                            : 'blue'
                          : 'orange'
                      }
                      variant="light"
                      py="xs"
                      px="sm"
                      data-testid="pos-quick-receive-existing-unit-alert"
                    >
                      {existingUnitMatch.status === 'sold' ? (
                        <Stack gap={6}>
                          <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                            <Text size="xs" fw={700}>
                              Устройство «{existingUnitMatch.productName}» ранее уже продавалось в магазине
                            </Text>
                            {condition !== 'used' && (
                              <Button
                                type="button"
                                size="compact-xs"
                                variant="light"
                                color="orange"
                                leftSection={<RotateCcw size={12} />}
                                onClick={() => setCondition('used')}
                              >
                                Переключить в Б/У
                              </Button>
                            )}
                          </Group>
                          <Checkbox
                            size="xs"
                            color="orange"
                            data-testid="pos-quick-receive-confirm-sold-checkbox"
                            checked={confirmedSoldReentry}
                            onChange={(e) => setConfirmedSoldReentry(e.currentTarget.checked)}
                            label="Подтверждаю повторный приём устройства на склад для продажи (выкуп Б/У или возврат)"
                          />
                        </Stack>
                      ) : (
                        <Stack gap={6}>
                          <Text size="xs" fw={700}>
                            {existingUnitMatch.warehouseId === currentStore?.cashWh
                              ? `Экземпляр «${existingUnitMatch.productName}» уже числится на складе этой кассы`
                              : `Экземпляр «${existingUnitMatch.productName}» уже числится на складе «${existingUnitMatch.warehouseName}»`}
                          </Text>
                          {existingUnitMatch.status === 'in_stock' &&
                            (existingUnitMatch.warehouseId === currentStore?.cashWh ||
                              canTransferStock) && (
                              <Group gap="xs" wrap="wrap">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant={canInstantSell ? 'light' : 'filled'}
                                  color={
                                    existingUnitMatch.warehouseId === currentStore?.cashWh
                                      ? 'teal'
                                      : 'blue'
                                  }
                                  loading={submittingMode === 'transfer-cart'}
                                  disabled={
                                    submittingMode !== null && submittingMode !== 'transfer-cart'
                                  }
                                  leftSection={<ArrowRightLeft size={14} />}
                                  onClick={() => void handleTransferExistingUnitToPos('cart')}
                                >
                                  {existingUnitMatch.warehouseId === currentStore?.cashWh
                                    ? 'Добавить найденный экземпляр в чек'
                                    : 'Переместить на эту кассу и добавить в чек'}
                                </Button>

                                {canInstantSell && (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="filled"
                                    color="teal"
                                    loading={submittingMode === 'transfer-sell'}
                                    disabled={
                                      submittingMode !== null && submittingMode !== 'transfer-sell'
                                    }
                                    leftSection={<Check size={14} />}
                                    onClick={() => void handleTransferExistingUnitToPos('sell')}
                                  >
                                    {existingUnitMatch.warehouseId === currentStore?.cashWh
                                      ? 'Сразу пробить в чек'
                                      : 'Переместить и сразу пробить'}
                                  </Button>
                                )}
                              </Group>
                            )}
                        </Stack>
                      )}
                    </Alert>
                  )}
                </Stack>
              </Paper>
            ) : (
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                <SafeNumberInput
                  label="Принимаемое количество, шт. *"
                  min={1}
                  max={500}
                  allowDecimal={false}
                  value={quantity}
                  onChange={(val) => setQuantity(Math.max(1, Math.trunc(Number(val) || 1)))}
                />
                <TextInput
                  label="Штрихкод EAN / UPC (необязательно)"
                  placeholder="Например: 195949036286"
                  value={boxEan}
                  onChange={(e) => setBoxEan(normalizeScannerCode(e.currentTarget.value))}
                />
              </SimpleGrid>
            )}

            {/* 3. Категория, Бренд и Модель (быстрый поиск и добавление в 1 клик) */}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <CreatableSelect
                label="Категория"
                aria-label="Категория"
                data-testid="pos-quick-receive-category-select"
                placeholder="Поиск или новая категория…"
                clearable
                leftSection={<Search size={14} color="#64748B" />}
                data={categorySelectData}
                value={categoryId}
                onChange={(val) => setCategoryId(val)}
                onCreateOption={async (newCatName) => {
                  try {
                    const created = await createCategoryMutation.mutateAsync({
                      name: newCatName,
                      isDevice: trackingMode === 'serial',
                      isUsed: condition === 'used',
                    });
                    setLocalCategories((prev) => [...prev, created]);
                    setCategoryId(String(created.id));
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
                      message: err instanceof Error ? err.message : 'Проверьте доступ',
                    });
                    return null;
                  }
                }}
                creatableLabel={(q) => `+ Добавить новую категорию «${q}»`}
              />

              <CreatableSelect
                label="Бренд"
                aria-label="Бренд"
                data-testid="pos-quick-receive-brand-select"
                placeholder="Поиск или новый бренд…"
                clearable
                leftSection={<Search size={14} color="#64748B" />}
                data={brandSelectData}
                value={brand || null}
                onChange={(val) => setBrand(val ? String(val) : '')}
                onCreateOption={(newBrand) => {
                  addModuleOption('stock', 'brands', newBrand);
                  addModuleOption('repairs', 'brands', newBrand);
                  setBrand(newBrand);
                }}
                creatableLabel={(q) => `+ Добавить новый бренд «${q}»`}
              />
            </SimpleGrid>

            <Box>
              <TextInput
                ref={modelInputRef}
                data-testid="pos-quick-receive-model-input"
                label="Название модели / товара *"
                placeholder="Например: Apple iPhone 16 Pro"
                value={modelName}
                onChange={(e) => {
                  const nextText = e.currentTarget.value;
                  setModelName(nextText);
                  const detBrand = detectKnownBrandFromText(nextText, brandSelectData);
                  if (detBrand && !brand) {
                    setBrand(detBrand);
                  }
                  if (selectedProductId) {
                    setSelectedProductId(null);
                  }
                }}
              />
              {trackingMode === 'serial' &&
                canonicalPreviewTitle &&
                canonicalPreviewTitle !== modelName.trim() && (
                  <Text size="11px" c="dimmed" mt={3} lineClamp={1}>
                    Карточка: <b>{canonicalPreviewTitle}</b>
                  </Text>
                )}
            </Box>

            {productTemplateOptions.length > 0 && (
              <SafeSelect
                size="xs"
                label="Или подставить существующую карточку из каталога CRM"
                placeholder="Поиск по карточкам товаров…"
                searchable
                clearable
                data={productTemplateOptions}
                value={selectedProductId}
                onChange={handleSelectExistingTemplate}
              />
            )}

            {/* 4. Чипсы Памяти, Цвета и SIM (для серийных устройств) */}
            {trackingMode === 'serial' && (
              <Stack gap={6}>
                <Box>
                  <Group justify="space-between" align="center" mb={4}>
                    <Text size="xs" fw={600} c="dimmed">
                      Память
                    </Text>
                    {storage && (
                      <ActionIcon
                        size="xs"
                        variant="subtle"
                        color="gray"
                        aria-label="Сбросить память"
                        onClick={() => handleSelectStorageChip('')}
                      >
                        ×
                      </ActionIcon>
                    )}
                  </Group>
                  <Group gap={5} wrap="wrap">
                    {storageChipList.map((st) => {
                      const active = storage.toUpperCase() === st.toUpperCase();
                      return (
                        <Button
                          key={st}
                          type="button"
                          size="compact-xs"
                          radius="xl"
                          variant={active ? 'filled' : 'default'}
                          color={active ? 'teal' : 'gray'}
                          className="tabular-nums"
                          onClick={() => handleSelectStorageChip(active ? '' : st)}
                        >
                          {st}
                        </Button>
                      );
                    })}
                  </Group>
                </Box>

                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                  <TextInput
                    size="xs"
                    label="Цвет"
                    placeholder="Например: Natural Titanium"
                    value={color}
                    onChange={(e) => handleSelectColorChip(e.currentTarget.value)}
                  />
                  <SafeSelect
                    size="xs"
                    label="Тип SIM"
                    placeholder="Не указан"
                    clearable
                    data={SIM_TYPE_SELECT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                    value={simType || null}
                    onChange={(val) => setSimType(val ?? '')}
                  />
                </SimpleGrid>

                {colorChipList.length > 0 && (
                  <Group gap={5} wrap="wrap">
                    {colorChipList.map((col) => {
                      const active = Boolean(color && areColorsEquivalent(color, col));
                      return (
                        <Button
                          key={col}
                          type="button"
                          size="compact-xs"
                          radius="xl"
                          variant={active ? 'light' : 'subtle'}
                          color={active ? 'blue' : 'gray'}
                          onClick={() => handleSelectColorChip(active ? '' : col)}
                        >
                          {col}
                        </Button>
                      );
                    })}
                  </Group>
                )}
              </Stack>
            )}

            {/* Доп. поля для Б/У устройства */}
            {condition === 'used' && (
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                <SafeNumberInput
                  size="xs"
                  label="Состояние АКБ, %"
                  min={1}
                  max={100}
                  allowDecimal={false}
                  suffix="%"
                  value={batteryHealth}
                  onChange={(val) => setBatteryHealth(val == null ? '' : Number(val))}
                />
                <TextInput
                  size="xs"
                  label="Комплект / заметка по состоянию"
                  placeholder="Коробка, кабель, без следов…"
                  value={note}
                  onChange={(e) => setNote(e.currentTarget.value)}
                />
              </SimpleGrid>
            )}

            {/* 5. Цены и Поставщик (строгая RBAC-изоляция себестоимости для продавца) */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
            >
              <Stack gap="xs">
                <SimpleGrid cols={{ base: 1, sm: canViewCostPrice ? 3 : 1 }} spacing="xs">
                  <MoneyInput
                    ref={priceInputRef}
                    data-testid="pos-quick-receive-retail-price"
                    label="Розничная цена продажи, ₽ *"
                    placeholder="0"
                    min={0}
                    disabled={isSellerExistingQtyPriceLocked}
                    value={
                      isSellerExistingQtyPriceLocked ? matchedExistingQtyProduct.price : retailPrice
                    }
                    onChange={(val) => setRetailPrice(val == null ? '' : Number(val))}
                  />

                  {canViewCostPrice && (
                    <MoneyInput
                      data-testid="pos-quick-receive-cost-price"
                      label="Закупочная цена, ₽"
                      placeholder="0"
                      min={0}
                      value={purchasePrice}
                      onChange={(val) => setPurchasePrice(val == null ? '' : Number(val))}
                    />
                  )}

                  {canViewCostPrice && condition === 'new' && (
                    <SafeSelect
                      label="Поставщик"
                      placeholder="Без поставщика"
                      searchable
                      clearable
                      data={supplierSelectData}
                      value={supplierId}
                      onChange={setSupplierId}
                    />
                  )}
                </SimpleGrid>

                {canViewCostPrice && liveMarginRub != null && liveMarginPct != null && (
                  <Group justify="space-between" align="center">
                    <Text size="xs" c="dimmed">
                      Расчётная маржа с продажи:
                    </Text>
                    <Badge
                      size="sm"
                      variant="light"
                      color={liveMarginRub < 0 ? 'red' : liveMarginRub < 3000 ? 'orange' : 'teal'}
                      className="tabular-nums"
                    >
                      {liveMarginRub >= 0 ? '+' : ''}
                      {formatMoney(liveMarginRub)} ({liveMarginPct}%)
                    </Badge>
                  </Group>
                )}

                {canViewCostPrice && marketBenchmark && (
                  <ReceivingMarketPriceAdvisor
                    benchmark={marketBenchmark}
                    showCost={canViewCostPrice}
                    canViewMarket={canViewCostPrice}
                    condition={condition}
                    activeStorage={storage}
                    currentPurchasePrice={effectivePurchasePriceNum}
                    currentRetailPrice={effectiveRetailPriceNum}
                    onApplyPurchasePrice={(p) => setPurchasePrice(p)}
                    onApplyRetailPrice={(p) => setRetailPrice(p)}
                    onSelectSiblingStorage={(st) => handleSelectStorageChip(st)}
                  />
                )}
              </Stack>
            </Paper>

            {/* 6. Способ оплаты и клиент для мгновенной продажи в 1 шаг */}
            <Paper
              p="sm"
              radius="md"
              style={{ backgroundColor: '#F0FDFA', border: '1px solid #99F6E4' }}
            >
              <Stack gap={8}>
                <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                  <Group gap={6} align="center">
                    <ShoppingBag size={15} color="#0F766E" />
                    <Text size="xs" fw={700} c="#0F172A">
                      Оплата для мгновенной продажи:
                    </Text>
                  </Group>

                  <Button
                    type="button"
                    size="compact-xs"
                    variant="subtle"
                    color="teal"
                    leftSection={<User size={13} />}
                    rightSection={
                      clientSectionOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />
                    }
                    onClick={() => setClientSectionOpen((v) => !v)}
                  >
                    {customerPhone.trim() || customerName.trim()
                      ? `Клиент: ${customerName.trim() || customerPhone.trim()}`
                      : 'Указать клиента'}
                  </Button>
                </Group>

                <SimpleGrid cols={3} spacing={6}>
                  <Button
                    type="button"
                    size="xs"
                    variant={paymentMethod === 'cash' ? 'filled' : 'default'}
                    color={paymentMethod === 'cash' ? 'teal' : 'gray'}
                    leftSection={<Wallet size={14} />}
                    onClick={() => setPaymentMethod('cash')}
                  >
                    Наличные
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={paymentMethod === 'card' ? 'filled' : 'default'}
                    color={paymentMethod === 'card' ? 'teal' : 'gray'}
                    leftSection={<CreditCard size={14} />}
                    onClick={() => setPaymentMethod('card')}
                  >
                    Карта
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={paymentMethod === 'sbp' ? 'filled' : 'default'}
                    color={paymentMethod === 'sbp' ? 'teal' : 'gray'}
                    leftSection={<QrCode size={14} />}
                    onClick={() => setPaymentMethod('sbp')}
                  >
                    СБП
                  </Button>
                </SimpleGrid>

                <Collapse in={clientSectionOpen}>
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" pt={4}>
                    <MaskedTextInput
                      maskPattern="+{7} (000) 000-00-00"
                      normalizeLeadingEight
                      size="xs"
                      label="Телефон покупателя"
                      placeholder="+7 (999) 000-00-00"
                      value={customerPhone}
                      onChange={(maskedVal) => setCustomerPhone(maskedVal)}
                    />
                    <TextInput
                      size="xs"
                      label="Имя покупателя"
                      placeholder="Иван"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.currentTarget.value)}
                    />
                  </SimpleGrid>
                </Collapse>

                {existingCartItemsCount > 0 && (
                  <Text size="11px" c="dimmed" className="tabular-nums">
                    В текущем чеке уже {existingCartItemsCount} поз. — при нажатии «Принять и пробить» они войдут в общий чек ({formatMoney(projectedCheckoutTotalRub)}).
                  </Text>
                )}

                {requireShift && !currentShift && (
                  <Group justify="space-between" align="center" gap="xs">
                    <Text size="11px" c="red.7" fw={600}>
                      Для мгновенного пробития чека нужно открыть кассовую смену (приёмка в корзину доступна сразу).
                    </Text>
                    <Button
                      type="button"
                      size="compact-xs"
                      color="red"
                      variant="light"
                      onClick={onRequestOpenShift}
                    >
                      Открыть смену
                    </Button>
                  </Group>
                )}
              </Stack>
            </Paper>

            {formError && (
              <Alert
                color="red"
                variant="light"
                py="xs"
                px="sm"
                icon={<AlertTriangle size={16} />}
                data-testid="pos-quick-receive-error"
              >
                <Text size="xs" fw={600}>
                  {formError}
                </Text>
              </Alert>
            )}

            <Divider />

            {/* 7. Кнопки действий: «Принять и в чек» + «Принять и пробить» */}
            <Box className={isMobile ? 'crm-modal-sticky-footer' : undefined}>
              <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={submittingMode !== null}
                  onClick={onClose}
                >
                  Отмена
                </Button>

                <Group
                  gap="xs"
                  wrap="wrap"
                  style={{ flex: isMobile ? 1 : undefined }}
                  justify="flex-end"
                >
                  <Button
                    type="submit"
                    variant="light"
                    color="blue"
                    size="sm"
                    data-testid="pos-quick-receive-add-cart-btn"
                    loading={submittingMode === 'cart'}
                    disabled={
                      Boolean(duplicateInActiveCart) ||
                      (submittingMode !== null && submittingMode !== 'cart')
                    }
                    leftSection={<PackagePlus size={16} />}
                  >
                    Принять и в чек
                  </Button>

                  <Button
                    type="button"
                    variant="filled"
                    color="teal"
                    size="sm"
                    data-testid="pos-quick-receive-instant-sell-btn"
                    loading={submittingMode === 'sell'}
                    disabled={
                      !canInstantSell ||
                      Boolean(duplicateInActiveCart) ||
                      (submittingMode !== null && submittingMode !== 'sell')
                    }
                    leftSection={<Check size={16} />}
                    className="tabular-nums"
                    onClick={() => void executeQuickReceive('sell')}
                  >
                    Принять и пробить
                    {effectiveRetailPriceNum > 0
                      ? ` · ${formatMoney(projectedCheckoutTotalRub)}`
                      : ''}
                  </Button>
                </Group>
              </Group>
            </Box>
          </Stack>
        </form>
      </SafeModal>

      <CameraScannerModal
        opened={cameraOpen}
        onClose={() => setCameraOpen(false)}
        closeOnDetect
        zIndex={520}
        onDetected={(code) => {
          const cleaned = cleanScannedSerialOrImei(code);
          void applySmartCodeResolution(code);
          return {
            code: cleaned || code,
            label: isEsimEidBarcode(code)
              ? 'Отклонён 32-значный EID (нужен IMEI или S/N)'
              : 'Код передан в приёмку кассы',
            color: isEsimEidBarcode(code) ? 'orange' : 'teal',
          };
        }}
      />
    </>
  );
}
