import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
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
  useReceiveStock,
  useStockList,
  useTransferStock,
} from '../../api/stock';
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
  MoneyInput,
  SafeModal,
  SafeNumberInput,
  SafeSelect,
} from '../../core/ui';
import { ReceivingMarketPriceAdvisor } from '../../features/market/ReceivingMarketPriceAdvisor';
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
import { cleanScannedSerialOrImei } from '../../services/posSerialPromptConfig';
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

export function PosQuickReceiveModal({
  opened,
  onClose,
  staff,
  currentStore,
  currentShift,
  requireShift,
  onRequestOpenShift,
  catalogItems,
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

  const [cameraOpen, setCameraOpen] = useState(false);
  const [trackingMode, setTrackingMode] = useState<'serial' | 'quantity'>('serial');
  const [condition, setCondition] = useState<'new' | 'used'>('new');
  const [rawCode, setRawCode] = useState('');
  const [eidRejected, setEidRejected] = useState(false);
  const [recognitionBadge, setRecognitionBadge] = useState<SmartRecognitionBadgeLabel | null>(null);

  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [modelName, setModelName] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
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

  const [submittingMode, setSubmittingMode] = useState<'cart' | 'sell' | 'transfer' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [existingUnitMatch, setExistingUnitMatch] = useState<ExistingUnitLookupMatch | null>(null);

  // Категории: берём из stockList или мгновенно собираем из POS-каталога до загрузки stockList
  const effectiveCategories = useMemo<CategoryRecord[]>(() => {
    if (stockListQuery.data?.categories && stockListQuery.data.categories.length > 0) {
      return stockListQuery.data.categories;
    }
    const map = new Map<string, CategoryRecord>();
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
    return Array.from(map.values());
  }, [stockListQuery.data?.categories, catalogItems]);

  const effectiveProducts = useMemo(() => {
    if (stockListQuery.data?.products && stockListQuery.data.products.length > 0) {
      return stockListQuery.data.products;
    }
    return catalogItems
      .filter((c): c is CatalogItem & { productId: string } => c.kind === 'product' && Boolean(c.productId))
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
          setModelName(resolved.modelName);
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
          setRetailPrice((prev) => (prev === '' || Number(prev) <= 0 ? resolved.retailPrice! : prev));
        }
        if (canViewCostPrice && resolved.purchasePrice && resolved.purchasePrice > 0) {
          setPurchasePrice((prev) =>
            prev === '' || Number(prev) <= 0 ? resolved.purchasePrice! : prev,
          );
        }
        playScannerBeep('success');
        return;
      }

      // Дополнительный серверный справочник TAC/EAN (best-effort)
      try {
        const serverHint = await queryServerDeviceLookup(normalized);
        if (serverHint?.modelName) {
          setRecognitionBadge('Распознано по IMEI/TAC');
          setModelName((prev) => prev.trim() || serverHint.modelName || '');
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
      return;
    }

    void preloadGsmaTacDatabase();
    receiveOpIdRef.current = createOperationId();

    setEidRejected(false);
    setRecognitionBadge(null);
    setFormError(null);
    setExistingUnitMatch(null);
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

      setSelectedProductId(catItem.productId);
      setCondition(isUsedCard ? 'used' : 'new');
      setTrackingMode(serialTracked ? 'serial' : 'quantity');
      setModelName(catItem.name);
      setCategoryId(catItem.categoryId || null);
      setStorage(inferredStorage);
      setColor(inferredColor);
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
      setCategoryId(null);
      setStorage('');
      setColor('');
      setRetailPrice('');
      setPurchasePrice('');
      setRawCode(cleanScannedSerialOrImei(incomingScan));
      void applySmartCodeResolution(incomingScan);
    } else if (incomingQuery) {
      const looksLikePureCode =
        incomingQuery.length >= 6 && !/\s/.test(incomingQuery) && /^[\dA-Za-z-]+$/.test(incomingQuery);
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
        const st = extractStorageFromText(incomingQuery) || '';
        const col = extractColorFromText(incomingQuery) || '';
        const matchedCat = matchDynamicCategoryForDevice({
          brand: inferBrandFromModelName(incomingQuery),
          modelName: incomingQuery,
          condition: 'new',
          categories: effectiveCategories,
        });
        setTrackingMode(isAcc ? 'quantity' : 'serial');
        setModelName(incomingQuery);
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

  // Автоподбор категории при ручном вводе названия модели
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

  // Автоподтягивание карточки и цены при выборе модификации (модель + память + цвет)
  useEffect(() => {
    if (!opened || !modelName.trim() || trackingMode !== 'serial') return;
    const canonicalTarget = composeCanonicalDeviceProductName(modelName, storage, color)
      .trim()
      .toLowerCase();
    if (!canonicalTarget) return;

    const exactVariant = effectiveProducts.find((p) => {
      if (!p.trackSerial) return false;
      const pNameLow = p.name.trim().toLowerCase();
      if (pNameLow === canonicalTarget) return true;
      const pMem = extractStorageFromText(p.memory) || extractStorageFromText(p.name) || '';
      const pCol = p.color?.trim() || extractColorFromText(p.name) || '';
      if (storage && pMem.toUpperCase() !== storage.toUpperCase()) return false;
      if (color && pCol && !areColorsEquivalent(pCol, color)) return false;
      const baseClean = composeCanonicalDeviceProductName(modelName, storage, '').trim().toLowerCase();
      return Boolean(storage && baseClean && pNameLow.includes(baseClean));
    });

    if (exactVariant) {
      setSelectedProductId(exactVariant.id);
      if (exactVariant.categoryId && !categoryId) {
        setCategoryId(exactVariant.categoryId);
      }
      if (exactVariant.price > 0) {
        setRetailPrice((prev) => (prev === '' || Number(prev) <= 0 ? exactVariant.price : prev));
      }
      if (canViewCostPrice && exactVariant.cost != null && exactVariant.cost > 0) {
        setPurchasePrice((prev) =>
          prev === '' || Number(prev) <= 0 ? exactVariant.cost! : prev,
        );
      }
    }
  }, [
    opened,
    modelName,
    storage,
    color,
    trackingMode,
    effectiveProducts,
    categoryId,
    canViewCostPrice,
  ]);

  const cleanCode = useMemo(() => cleanScannedSerialOrImei(rawCode), [rawCode]);
  const [debouncedCleanCode] = useDebouncedValue(cleanCode, 220);

  // Живая проверка: не числится ли уже этот IMEI / S/N в базе units (на этом или соседнем складе)
  useEffect(() => {
    if (!opened || trackingMode !== 'serial' || debouncedCleanCode.length < 5) {
      setExistingUnitMatch(null);
      return;
    }

    let cancelled = false;
    const digits = cleanImeiDigits(debouncedCleanCode);
    const isImei15 = /^\d{15}$/.test(digits);
    const snUpper = debouncedCleanCode.replace(/\s+/g, '').toUpperCase();

    void (async () => {
      try {
        const filterExpr = isImei15
          ? `imei.eq.${digits},imei2.eq.${digits},serial_no.ilike.${snUpper}`
          : `serial_no.ilike.${snUpper},imei.eq.${snUpper}`;

        const { data: unitRows } = await supabase
          .from('units')
          .select('id,product_id,imei,imei2,serial_no,status,warehouse_id,price,condition,battery_health')
          .or(filterExpr)
          .in('status', ['in_stock', 'reserved', 'in_repair', 'in_transit'])
          .limit(3);

        if (cancelled) return;
        if (!Array.isArray(unitRows) || unitRows.length === 0) {
          setExistingUnitMatch(null);
          return;
        }

        const hit = unitRows[0] as Record<string, unknown>;
        const whId = String(hit.warehouse_id ?? '');
        const prodId = String(hit.product_id ?? '');
        const knownWh =
          stockListQuery.data?.warehouses.find((w) => w.id === whId)?.name ||
          (whId === currentStore?.cashWh ? currentStore.name : 'Другой склад');
        const knownProd =
          effectiveProducts.find((p) => p.id === prodId)?.name || modelName || 'Устройство';

        setExistingUnitMatch({
          id: String(hit.id ?? ''),
          productId: prodId,
          productName: knownProd,
          imei: String(hit.imei ?? ''),
          imei2: String(hit.imei2 ?? ''),
          serialNo: String(hit.serial_no ?? ''),
          status: String(hit.status ?? 'in_stock') as StockStatusKey,
          warehouseId: whId,
          warehouseName: knownWh,
          price: hit.price != null && Number(hit.price) > 0 ? Number(hit.price) : null,
          condition: String(hit.condition ?? 'Новый'),
          batteryHealth: hit.battery_health != null ? Number(hit.battery_health) : null,
        });
      } catch {
        if (!cancelled) {
          setExistingUnitMatch(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    opened,
    trackingMode,
    debouncedCleanCode,
    stockListQuery.data?.warehouses,
    currentStore?.cashWh,
    currentStore?.name,
    effectiveProducts,
    modelName,
  ]);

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

  // Для продавца (!canManageStock) у существующего несерийного товара розничная цена в БД фиксирована (скидка проводится отдельно в чеке)
  const isSellerExistingQtyPriceLocked =
    !canManageStock &&
    trackingMode === 'quantity' &&
    matchedExistingQtyProduct != null &&
    matchedExistingQtyProduct.price > 0;

  const effectiveRetailPriceNum = isSellerExistingQtyPriceLocked
    ? matchedExistingQtyProduct.price
    : Math.max(0, Number(retailPrice) || 0);
  const effectivePurchasePriceNum = canViewCostPrice ? Math.max(0, Number(purchasePrice) || 0) : 0;
  const effectiveQty = trackingMode === 'serial' ? 1 : Math.max(1, Math.trunc(Number(quantity) || 1));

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

  const handleSelectExistingTemplate = (prodId: string | null) => {
    setSelectedProductId(prodId);
    if (!prodId) return;
    const found = effectiveProducts.find((p) => p.id === prodId);
    if (!found) return;
    setModelName(found.name);
    if (found.categoryId) setCategoryId(found.categoryId);
    const st = found.memory || extractStorageFromText(found.name) || '';
    const col = found.color || extractColorFromText(found.name) || '';
    if (st) setStorage(st);
    if (col) setColor(col);
    setTrackingMode(found.trackSerial ? 'serial' : 'quantity');
    if (found.price > 0) setRetailPrice(found.price);
    if (canViewCostPrice && found.cost != null && found.cost > 0) {
      setPurchasePrice(found.cost);
    }
  };

  // Сценарий А: Экземпляр уже числится на другом складе -> Переместить на кассу и добавить в чек
  const handleTransferExistingUnitToPos = async () => {
    if (!existingUnitMatch || !currentStore?.cashWh || submittingMode !== null) return;
    setFormError(null);
    setSubmittingMode('transfer');

    try {
      if (
        existingUnitMatch.warehouseId &&
        existingUnitMatch.warehouseId !== currentStore.cashWh
      ) {
        await transferStockMutation.mutateAsync({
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
      }

      const freshCatalog = await fetchPointCatalogAndStock(
        currentStore.id,
        currentStore.cashWh,
        canViewCostPrice,
      );
      const catItem = freshCatalog.find(
        (c) => c.kind === 'product' && c.productId === existingUnitMatch.productId,
      );
      const foundUnit =
        catItem?.units.find((u) => u.id === existingUnitMatch.id) ?? {
          id: existingUnitMatch.id,
          productId: existingUnitMatch.productId,
          imei: existingUnitMatch.imei,
          imei2: existingUnitMatch.imei2,
          serialNo: existingUnitMatch.serialNo,
          warehouseId: currentStore.cashWh,
          status: 'in_stock' as const,
          condition: existingUnitMatch.condition,
          batteryHealth: existingUnitMatch.batteryHealth,
          kit: '',
          diagnostics: '',
          note: '',
          cost: null,
          price: existingUnitMatch.price ?? catItem?.price ?? effectiveRetailPriceNum,
          photoPaths: [],
          originRef: '',
          lastRef: '',
          createdAt: new Date().toISOString(),
        };

      const resolvedCatItem: CatalogItem = catItem ?? {
        key: `product:${existingUnitMatch.productId}`,
        kind: 'product',
        filterGroup: 'new',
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
        conditionLabel: existingUnitMatch.condition.toLowerCase().startsWith('б/у') ? 'Б/У' : 'Новый',
        rawCondition: existingUnitMatch.condition,
        batteryHealth: existingUnitMatch.batteryHealth,
        trackSerial: true,
        availableQty: 1,
        price: foundUnit.price ?? effectiveRetailPriceNum,
        cost: null,
        units: [foundUnit],
        imeis: [foundUnit.imei || foundUnit.serialNo].filter(Boolean),
        imeisText: foundUnit.imei || foundUnit.serialNo,
      };

      onCompletedAddToCart({
        docNum:
          existingUnitMatch.warehouseId === currentStore.cashWh ? 'СКЛАД' : 'ПЕРЕМЕЩЕНИЕ',
        productId: existingUnitMatch.productId,
        unit: foundUnit,
        catalogItem: resolvedCatItem,
        qty: 1,
        retailPrice: foundUnit.price ?? resolvedCatItem.price,
        cost: foundUnit.cost ?? resolvedCatItem.cost ?? null,
        imei: /^\d{15}$/.test(foundUnit.imei) ? foundUnit.imei : '',
        serialNo: !/^\d{15}$/.test(foundUnit.imei) ? foundUnit.serialNo || foundUnit.imei : '',
        trackSerial: true,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Не удалось переместить экземпляр на кассу');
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
        setFormError('Ошибка контрольной суммы 15-значного IMEI (алгоритм Луна) — проверьте цифры');
        codeInputRef.current?.focus();
        return;
      }
      if (existingUnitMatch) {
        setFormError(
          `Экземпляр ${cleanCode} уже числится в базе (${existingUnitMatch.warehouseName}). Используйте кнопку выше.`,
        );
        return;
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
                modelName: trimmedModel,
                productId: selectedProductId,
                categoryId,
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
              },
            ],
          }),
        { kind: 'pos_quick_receive', onDuplicate: 'return-cached' },
      );

      // Генерируем новый ключ для следующих операций
      receiveOpIdRef.current = createOperationId();

      const resolvedProductId =
        receiveResult.productIds?.[0] || selectedProductId || '';

      // Сохраняем выученные подсказки TAC / EAN для будущих мгновенных сканов
      const canonicalDisplayTitle =
        trackingMode === 'serial'
          ? composeCanonicalDeviceProductName(trimmedModel, storage, color)
          : trimmedModel;
      try {
        persistSmartLearnedDevice({
          imei: resolvedTrackingType === 'imei' ? cleanCode : undefined,
          ean: boxEan || undefined,
          mpn: boxMpn || undefined,
          brand: inferBrandFromModelName(canonicalDisplayTitle) || '',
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

      // Получаем свежий каталог кассы и точный созданный unit_id из БД
      const freshCatalog = await fetchPointCatalogAndStock(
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
          filterGroup: condition === 'used' ? 'used' : trackingMode === 'serial' ? 'new' : 'accessories',
          productId: resolvedProductId,
          serviceId: null,
          name: canonicalDisplayTitle,
          brand: inferBrandFromModelName(canonicalDisplayTitle) || '',
          model: trimmedModel,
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
      }

      const cartPayload: PosQuickReceivedCartPayload = {
        docNum: receiveResult.docNum,
        productId: resolvedProductId,
        unit: createdUnit,
        catalogItem: matchedCatItem,
        qty: effectiveQty,
        retailPrice: effectiveRetailPriceNum,
        cost: canViewCostPrice ? effectivePurchasePriceNum : null,
        imei: resolvedTrackingType === 'imei' ? cleanCode : '',
        serialNo: resolvedTrackingType === 'serial' ? cleanCode : '',
        trackSerial: trackingMode === 'serial',
      };

      // Если триггер БД автоматически поставил экземпляр в резерв под ожидавший предзаказ (status='reserved'),
      // передаём его в штатный обработчик резервов корзины вместо прямого списания без подтверждения.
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

  const canInstantSell =
    !isSplitModeActive && Boolean(currentStore?.cashWh) && (!requireShift || Boolean(currentShift));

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
                    model: modelName.trim()
                      ? {
                          productId: selectedProductId,
                          name: modelName.trim(),
                          memory: storage || undefined,
                          color: color || undefined,
                          price: effectiveRetailPriceNum > 0 ? effectiveRetailPriceNum : undefined,
                        }
                      : null,
                    query: !modelName.trim() ? rawCode : undefined,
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
                            isImeiLuhnInvalid ? 'orange' : isImei15 ? 'teal' : 'blue'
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

                  {/* Баннер, если этот IMEI уже числится на складе кассы или на соседнем складе */}
                  {existingUnitMatch && (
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
                      <Stack gap={6}>
                        <Text size="xs" fw={700}>
                          {existingUnitMatch.warehouseId === currentStore?.cashWh
                            ? `Экземпляр «${existingUnitMatch.productName}» уже числится на складе этой кассы`
                            : `Экземпляр «${existingUnitMatch.productName}» уже числится на складе «${existingUnitMatch.warehouseName}»`}
                        </Text>
                        {existingUnitMatch.status === 'in_stock' &&
                          (existingUnitMatch.warehouseId === currentStore?.cashWh ||
                            canTransferStock) && (
                            <Group gap="xs">
                              <Button
                                type="button"
                                size="xs"
                                color={
                                  existingUnitMatch.warehouseId === currentStore?.cashWh
                                    ? 'teal'
                                    : 'blue'
                                }
                                loading={submittingMode === 'transfer'}
                                leftSection={<ArrowRightLeft size={14} />}
                                onClick={() => void handleTransferExistingUnitToPos()}
                              >
                                {existingUnitMatch.warehouseId === currentStore?.cashWh
                                  ? 'Добавить найденный экземпляр в чек'
                                  : 'Переместить на эту кассу и добавить в чек'}
                              </Button>
                            </Group>
                          )}
                      </Stack>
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

            {/* 3. Модель, справочник и категория */}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <TextInput
                ref={modelInputRef}
                data-testid="pos-quick-receive-model-input"
                label="Название модели / товара *"
                placeholder="Например: Apple iPhone 16 Pro"
                value={modelName}
                onChange={(e) => {
                  setModelName(e.currentTarget.value);
                  if (selectedProductId) {
                    setSelectedProductId(null);
                  }
                }}
              />

              <SafeSelect
                label="Категория"
                placeholder="Автоподбор или выберите…"
                searchable
                clearable
                data={categorySelectData}
                value={categoryId}
                onChange={(val) => setCategoryId(val)}
              />
            </SimpleGrid>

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
                        onClick={() => setStorage('')}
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
                          onClick={() => setStorage(active ? '' : st)}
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
                    onChange={(e) => setColor(e.currentTarget.value)}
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
                          onClick={() => setColor(active ? '' : col)}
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
                  onChange={(val) =>
                    setBatteryHealth(val == null ? '' : Number(val))
                  }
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
                    value={isSellerExistingQtyPriceLocked ? matchedExistingQtyProduct.price : retailPrice}
                    onChange={(val) =>
                      setRetailPrice(val == null ? '' : Number(val))
                    }
                  />

                  {canViewCostPrice && (
                    <MoneyInput
                      data-testid="pos-quick-receive-cost-price"
                      label="Закупочная цена, ₽"
                      placeholder="0"
                      min={0}
                      value={purchasePrice}
                      onChange={(val) =>
                        setPurchasePrice(val == null ? '' : Number(val))
                      }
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
                    onSelectSiblingStorage={(st) => setStorage(st)}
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
                    В текущем чеке уже {existingCartItemsCount} поз. — при нажатии «Принять и пробить чек» они войдут в общий чек ({formatMoney(projectedCheckoutTotalRub)}).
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

            {/* 7. Кнопки действий: «Принять и в чек» (для допродаж/сплита/Trade-In) + «Принять и сразу пробить чек» */}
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

                <Group gap="xs" wrap="wrap" style={{ flex: isMobile ? 1 : undefined }} justify="flex-end">
                  <Button
                    type="submit"
                    variant="light"
                    color="blue"
                    size="sm"
                    data-testid="pos-quick-receive-add-cart-btn"
                    loading={submittingMode === 'cart'}
                    disabled={submittingMode !== null && submittingMode !== 'cart'}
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
                      !canInstantSell || (submittingMode !== null && submittingMode !== 'sell')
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
