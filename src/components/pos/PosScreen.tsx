import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import {
  createOperationId,
  executeIdempotentOperation,
  isDuplicateOperationError,
} from '../../core/api/idempotencyGuard';
import { appendCustomFieldsToText, getVisibleDictionaryItems, useModuleConfig, useTraineeMode, type CustomFieldValuesMap } from '../../core/config';
import { evaluatePosSaleRules } from '../../core/config/moduleConfig';
import { useFeatureFlag } from '../../core/flags';
import { DynamicCustomFields, HorizontalPillBar, type HorizontalPillItem, MoneyInput, SafeDrawer, SafeModal, SectionSettingsButton } from '../../core/ui';
import { canonicalCategoryMergeKey, normalizeCatalogCategoryLabel } from '../../utils/categoryLabel';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
  classifyScannedCode,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { useDuplicatePosTabGuard } from '../../utils/tabSyncChannel';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { recordStaffAudit } from '../../core/telemetry';
import { OfflineQueuedOperationError } from '../../services/offlineOutbox';
import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  Group,
  Kbd,
  Menu,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue, useHotkeys, useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useFieldArray, useForm, type FieldErrors } from 'react-hook-form';
import {
  AlertCircle,
  ArrowRight,
  ArrowRightLeft,
  Barcode,
  BatteryCharging,
  Calculator,
  CalendarCheck,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Globe,
  Clock,
  Minus,
  Monitor,
  PackageOpen,
  PackagePlus,
  PauseCircle,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  User,
  UserCheck,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import {
  useCreateSale,
  useCustomerLookup,
  usePosCatalog,
  useShopSettings,
} from '../../api/pos';
import type {
  CatalogItem,
  CreatedSaleReceipt,
  PendingClientContext,
  PendingPosCartItem,
  PendingPreorderCheckoutContext,
  ProductUnit,
  SalePaymentPayload,
  ShiftRecord,
  StaffProfile,
  StorePoint,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { cleanImeiDigits, extractPhone10, formatMoney, formatPhoneDisplay, fromKopeks, generateUuid, toKopeks } from '../../utils/format';
import { playScanError, playScanSuccess, playScanWarning } from '../../utils/scannerAudio';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import {
  clearPersistedState,
  readPersistedState,
  usePersistedState,
  writePersistedState,
} from '../../hooks/usePersistedState';
import { parkedCartToFormValues, useParkedCarts } from '../../hooks/useParkedCarts';
import { publishCustomerDisplayState } from '../../features/pos/customerDisplaySync';
import { createCatalogFuse, searchCatalogEntriesWithHint } from '../../utils/search';
import {
  calculateReceiptTotals,
  computeDiscountRubles,
  SaleFormSchema,
  type CustomItemFormValues,
  type PaymentMode,
  type SaleFormValues,
  type SaleLineItemForm,
} from '../../validators/sale.schema';
import { MaskedTextInput } from '../MaskedTextInput';
import {
  CrossSellChips,
  isPrimaryDeviceForCrossSell,
  type CrossSellSuggestion,
} from '../../features/pos/CrossSellChips';
import { CartCrossSellBar, type QuickServicePreset } from './CartCrossSellBar';
import { ServicesManagerModal } from '../../features/services/ServicesManagerModal';
import { inferDefaultServiceScope, useServicesCatalog, type ServiceItem } from '../../services/servicesCatalog';
import { CustomItemModal } from './CustomItemModal';
import { EditCartItemModal } from './EditCartItemModal';
import { ImeiPickerModal } from './ImeiPickerModal';
import {
  PosQuickReceiveModal,
  type PosQuickReceiveSeed,
  type PosQuickReceivedCartPayload,
  type PosQuickReceivedInstantSalePayload,
} from './PosQuickReceiveModal';
import { receiptToThermalPrintData } from '../../services/printing/presets';
import { printSalesReceipt80mm } from '../../services/printing/printEngine';
import { useSetStockUnitStatus } from '../../api/stock';
import { usePreorders } from '../../api/preorders';
import {
  QuickPreorderModal,
  type QuickPreorderInitialModel,
} from '../../features/preorders/QuickPreorderModal';
import {
  findReservationForCatalogOrUnit,
  formatReserveUntilBadge,
  loadStockReservationsMap,
  removeStockReservation,
  STOCK_RESERVATIONS_STORAGE_KEY,
  STOCK_RESERVATIONS_UPDATED_EVENT,
  type StockReservationRecord,
  type StockReservationsMap,
} from '../../services/stock/stockReservations';
import { CrmErrorBoundary } from '../CrmErrorBoundary';

const LazyTradeInCalculatorModal = lazyWithRetry(() =>
  import('../../features/tradein/TradeInCalculatorModal').then((m) => ({
    default: m.TradeInCalculatorModal,
  })),
);
import { usePendingSiteOrders } from '../../api/woo';
import {
  notifyTelegramHighDiscount,
  notifyTelegramTradeIn,
} from '../../services/telegramBotService';
import {
  PosSerialInputModal,
  type ExistingCartSerialRef,
} from '../../features/pos/PosSerialInputModal';
import {
  normalizeSerialComparisonKey,
  shouldPromptSerialForItem,
  splitPosSerialOrImei,
  usePosSerialPromptConfig,
} from '../../services/posSerialPromptConfig';
import { SaleSuccessModal } from './SaleSuccessModal';
import { SiteOrdersDrawer } from './SiteOrdersDrawer';

type QuickFilterValue = 'all' | 'new' | 'used' | 'accessories' | 'services';

type PosSerialModalState =
  | { kind: 'add-catalog'; item: CatalogItem }
  | { kind: 'add-pending'; pendingItem: PendingPosCartItem }
  | { kind: 'add-custom'; customItem: CustomItemFormValues }
  | { kind: 'edit-line'; lineIndex: number };

const POS_ACTIVE_CART_STORAGE_KEY = 'crm_pos_active_cart_v1';
const POS_CATALOG_PAGE_STEP = 60;

interface PosPersistedCartDraftV1 {
  storeId: string | null;
  formValues: SaleFormValues;
  activePreorderCheckout: PendingPreorderCheckoutContext | null;
}

const INITIAL_FORM_VALUES: SaleFormValues = {
  items: [],
  customerPhone: '',
  customerName: '',
  tradeIn: {
    enabled: false,
    device: '',
    imei: '',
    amount: 0,
  },
  prepaidDeposit: 0,
  paymentMode: 'cash',
  cashReceived: '',
  splitCash: 0,
  splitCard: 0,
  splitSbp: 0,
};

function sanitizeHydratedPosFormValues(
  raw: Partial<SaleFormValues> | null | undefined,
  allowCost = false,
): SaleFormValues {
  if (!raw || typeof raw !== 'object') return INITIAL_FORM_VALUES;
  const rawTrade = raw.tradeIn && typeof raw.tradeIn === 'object' ? raw.tradeIn : null;
  return {
    items: Array.isArray(raw.items)
      ? raw.items.map((it) => ({
          ...it,
          cost: allowCost ? (it.cost ?? null) : null,
        }))
      : [],
    customerPhone: typeof raw.customerPhone === 'string' ? raw.customerPhone : '',
    customerName: typeof raw.customerName === 'string' ? raw.customerName : '',
    tradeIn: {
      enabled: Boolean(rawTrade?.enabled),
      device: typeof rawTrade?.device === 'string' ? rawTrade.device : '',
      imei: typeof rawTrade?.imei === 'string' ? rawTrade.imei : '',
      amount: typeof rawTrade?.amount === 'number' && Number.isFinite(rawTrade.amount) ? rawTrade.amount : 0,
      alreadyReceivedToStock: Boolean(rawTrade?.alreadyReceivedToStock),
    },
    prepaidDeposit:
      typeof raw.prepaidDeposit === 'number' && Number.isFinite(raw.prepaidDeposit)
        ? raw.prepaidDeposit
        : 0,
    paymentMode:
      raw.paymentMode === 'cash' ||
      raw.paymentMode === 'card' ||
      raw.paymentMode === 'sbp' ||
      raw.paymentMode === 'split'
        ? raw.paymentMode
        : 'cash',
    cashReceived:
      typeof raw.cashReceived === 'string' || typeof raw.cashReceived === 'number'
        ? raw.cashReceived
        : '',
    splitCash: typeof raw.splitCash === 'number' && Number.isFinite(raw.splitCash) ? raw.splitCash : 0,
    splitCard: typeof raw.splitCard === 'number' && Number.isFinite(raw.splitCard) ? raw.splitCard : 0,
    splitSbp: typeof raw.splitSbp === 'number' && Number.isFinite(raw.splitSbp) ? raw.splitSbp : 0,
  };
}

interface PosScreenProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
  currentShift: ShiftRecord | null;
  onRequestOpenShift: () => void;
  pendingPosItem?: PendingPosCartItem | null;
  onConsumePendingPosItem?: () => void;
  pendingCustomer?: PendingClientContext | null;
  onConsumePendingCustomer?: () => void;
  pendingPreorderCheckout?: PendingPreorderCheckoutContext | null;
  onConsumePendingPreorderCheckout?: () => void;
  onNavigateToPreorders?: () => void;
}

export function PosScreen({
  staff,
  currentStore,
  currentShift,
  onRequestOpenShift,
  pendingPosItem,
  onConsumePendingPosItem,
  pendingCustomer,
  onConsumePendingCustomer,
  pendingPreorderCheckout,
  onConsumePendingPreorderCheckout,
  onNavigateToPreorders,
}: PosScreenProps) {
  const isBelowDesktop = useMediaQuery('(max-width: 61.99em)');
  const isMobile = Boolean(useMediaQuery('(max-width: 48em)'));
  const { hasDuplicatePosTab } = useDuplicatePosTabGuard(true);
  const isTouchDevice =
    isMobile ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = usePersistedState<string>('crm_page_pos_search', '');
  const [quickFilter, setQuickFilter] = usePersistedState<QuickFilterValue>('crm_page_pos_quick_filter', 'all');
  const [selectedCategory, setSelectedCategory] = usePersistedState<string>('crm_page_pos_category', 'all');
  const [imeiPickerItem, setImeiPickerItem] = useState<CatalogItem | null>(null);
  const [serialPromptState, setSerialPromptState] = useState<PosSerialModalState | null>(null);
  const { config: serialPromptConfig } = usePosSerialPromptConfig();
  const [reservationsMap, setReservationsMap] = useState<StockReservationsMap>(() =>
    loadStockReservationsMap(),
  );
  const [reservedWarningState, setReservedWarningState] = useState<{
    item: CatalogItem;
    unit: ProductUnit | null;
    reservation: StockReservationRecord | null;
  } | null>(null);
  const unitStatusMutation = useSetStockUnitStatus();

  useEffect(() => {
    const refresh = () =>
      setReservationsMap((prev) => {
        const next = loadStockReservationsMap();
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    const onStorage = (e: StorageEvent) => {
      if (e.key === STOCK_RESERVATIONS_STORAGE_KEY) refresh();
    };
    window.addEventListener(STOCK_RESERVATIONS_UPDATED_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(STOCK_RESERVATIONS_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  const { canViewCostPrice, canManageSettings, canReceiveStock } = usePermissions(staff);
  const { isTraineeMode, setTraineeMode } = useTraineeMode();
  const canManageServices = canViewCostPrice || canManageSettings;
  const [quickReceiveOpen, setQuickReceiveOpen] = useState(false);
  const [quickReceiveSeed, setQuickReceiveSeed] = useState<PosQuickReceiveSeed | null>(null);
  const openPosQuickReceive = useCallback((nextSeed?: PosQuickReceiveSeed) => {
    setQuickReceiveSeed(nextSeed ?? null);
    setQuickReceiveOpen(true);
  }, []);
  const { services: allCatalogServices, posServices: localActiveServices, pinnedServices } = useServicesCatalog();
  const [serviceManagerOpen, setServiceManagerOpen] = useState(false);
  const [customItemModalOpen, setCustomItemModalOpen] = useState(false);
  const [siteOrdersOpen, setSiteOrdersOpen] = useState(false);
  const pendingSiteOrdersQuery = usePendingSiteOrders(true);
  const pendingSiteOrders = pendingSiteOrdersQuery.data ?? [];
  const [quickPreorderOpen, setQuickPreorderOpen] = useState(false);
  const [preorderSeedModel, setPreorderSeedModel] = useState<QuickPreorderInitialModel | null>(null);
  const [preorderSeedQuery, setPreorderSeedQuery] = useState('');
  const [preorderSeedPrice, setPreorderSeedPrice] = useState<number | undefined>(undefined);
  const initialPersistedCart = useMemo(() => {
    const saved = readPersistedState<PosPersistedCartDraftV1 | null>(
      POS_ACTIVE_CART_STORAGE_KEY,
      null,
      'local',
    );
    if (!saved || typeof saved !== 'object') return null;
    if (
      saved.storeId &&
      currentStore?.id &&
      String(saved.storeId) !== String(currentStore.id)
    ) {
      return null;
    }
    return {
      storeId: saved.storeId ?? currentStore?.id ?? null,
      formValues: sanitizeHydratedPosFormValues(saved.formValues, canViewCostPrice),
      activePreorderCheckout: saved.activePreorderCheckout ?? null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [activePreorderCheckout, setActivePreorderCheckout] =
    useState<PendingPreorderCheckoutContext | null>(
      () => initialPersistedCart?.activePreorderCheckout ?? null,
    );

  const preordersPosQuery = usePreorders(currentStore?.id ?? null, currentStore?.cashWh ?? null);
  const readyPreordersCount = useMemo(
    () => (preordersPosQuery.data ?? []).filter((o) => o.status === 'arrived').length,
    [preordersPosQuery.data],
  );

  const openQuickPreorderModal = (opts?: {
    model?: QuickPreorderInitialModel | null;
    query?: string;
    price?: number;
  }) => {
    setPreorderSeedModel(opts?.model ?? null);
    setPreorderSeedQuery(opts?.query ?? '');
    setPreorderSeedPrice(opts?.price);
    setQuickPreorderOpen(true);
  };
  const [editingItemIndex, setEditingItemIndex] = useState<number | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [clientOpen, setClientOpen] = useState<boolean>(() =>
    Boolean(
      initialPersistedCart &&
        (initialPersistedCart.formValues.customerName.trim() ||
          extractPhone10(initialPersistedCart.formValues.customerPhone).length > 0),
    ),
  );
  const [tradeInOpen, setTradeInOpen] = useState<boolean>(() =>
    Boolean(
      initialPersistedCart &&
        initialPersistedCart.formValues.tradeIn.enabled &&
        (initialPersistedCart.formValues.tradeIn.amount > 0 ||
          initialPersistedCart.formValues.tradeIn.device.trim()),
    ),
  );
  const [tradeInCalcOpen, setTradeInCalcOpen] = useState(false);
  const [isCartBumping, setIsCartBumping] = useState(false);
  const [completedReceipt, setCompletedReceipt] = useState<CreatedSaleReceipt | null>(null);

  const requestIdRef = useRef<string>(createOperationId());
  const { config: moduleConfig } = useModuleConfig();
  const posCfg = moduleConfig.pos;
  const [posCustomFieldValues, setPosCustomFieldValues] = useState<CustomFieldValuesMap>({});
  const enablePosQuickCrossSell =
    useFeatureFlag('enablePosQuickCrossSell') && posCfg.toggles.showCrossSellChips;
  const emitPosScanSound = useCallback(
    (kind: 'success' | 'warning' | 'error') => {
      if (!posCfg.logic.scannerSoundEnabled) return;
      if (kind === 'success') playScanSuccess();
      else if (kind === 'warning') playScanWarning();
      else playScanError();
    },
    [posCfg.logic.scannerSoundEnabled],
  );
  const lastDraftSignatureRef = useRef<string>('');

  const { online } = useCrmNetworkStatus();
  const queryClient = useQueryClient();
  const settingsQuery = useShopSettings();
  const stockQuery = usePosCatalog(currentStore?.id ?? null, currentStore?.cashWh ?? null, canViewCostPrice);
  const createSaleMutation = useCreateSale(staff);
  const { parkedCarts, parkCart, restoreParkedCart, removeParkedCart } = useParkedCarts(
    currentStore?.id ?? null,
  );

  const requireShift = (settingsQuery.data?.requireShift ?? true) && moduleConfig.shifts.logic.blockSalesWithoutOpenShift;

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    trigger,
    reset,
    formState: { errors },
  } = useForm<SaleFormValues>({
    resolver: zodResolver(SaleFormSchema),
    defaultValues: initialPersistedCart?.formValues ?? INITIAL_FORM_VALUES,
    mode: 'onChange',
  });

  const { fields, append, remove, update } = useFieldArray({
    control,
    name: 'items',
  });

  const watchedItems = watch('items');
  const watchedPhone = watch('customerPhone');
  const watchedCustomerName = watch('customerName');
  const watchedTradeIn = watch('tradeIn');
  const watchedPrepaidDeposit = watch('prepaidDeposit');
  const watchedPaymentMode = watch('paymentMode');
  const watchedCashReceived = watch('cashReceived');
  const watchedSplitCash = watch('splitCash');
  const watchedSplitCard = watch('splitCard');
  const watchedSplitSbp = watch('splitSbp');

  const draftSignature = useMemo(
    () =>
      JSON.stringify({
        storeId: currentStore?.id,
        items: watchedItems.map((i) => [
          i.isCustom,
          i.customKind,
          i.productId,
          i.unitId,
          i.name,
          i.qty,
          i.basePrice,
          i.price,
          i.discount,
          i.comment,
          i.imei,
          i.serialNo,
        ]),
        tradeIn: watchedTradeIn,
        prepaidDeposit: watchedPrepaidDeposit,
        preorderId: activePreorderCheckout?.preorderId ?? null,
        paymentMode: watchedPaymentMode,
        split: [watchedSplitCash, watchedSplitCard, watchedSplitSbp],
      }),
    [
      currentStore?.id,
      watchedItems,
      watchedTradeIn,
      watchedPrepaidDeposit,
      activePreorderCheckout?.preorderId,
      watchedPaymentMode,
      watchedSplitCash,
      watchedSplitCard,
      watchedSplitSbp,
    ],
  );

  if (draftSignature !== lastDraftSignatureRef.current && !createSaleMutation.isPending) {
    lastDraftSignatureRef.current = draftSignature;
    requestIdRef.current = createOperationId();
  }

  useEffect(() => {
    if (isTouchDevice) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [currentStore?.id, isTouchDevice]);

  useEffect(() => {
    if (completedReceipt) return;
    const currentVals = getValues();
    const hasCartContent =
      currentVals.items.length > 0 ||
      Boolean(currentVals.customerName.trim()) ||
      Boolean(String(currentVals.customerPhone ?? '').trim()) ||
      Boolean(currentVals.tradeIn.enabled) ||
      Boolean(activePreorderCheckout);

    if (!hasCartContent) {
      clearPersistedState(POS_ACTIVE_CART_STORAGE_KEY, 'local');
      return undefined;
    }

    const flushDraft = () => {
      const latestVals = getValues();
      writePersistedState<PosPersistedCartDraftV1>(
        POS_ACTIVE_CART_STORAGE_KEY,
        {
          storeId: currentStore?.id ?? null,
          formValues: latestVals,
          activePreorderCheckout,
        },
        'local',
      );
    };

    const timerId = window.setTimeout(flushDraft, 250);
    window.addEventListener('pagehide', flushDraft);
    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('pagehide', flushDraft);
    };
  }, [
    draftSignature,
    watchedCustomerName,
    watchedPhone,
    watchedCashReceived,
    activePreorderCheckout,
    completedReceipt,
    currentStore?.id,
    getValues,
  ]);

  const prevStoreIdRef = useRef<string | null>(currentStore?.id ?? null);
  useEffect(() => {
    if (prevStoreIdRef.current && currentStore?.id && prevStoreIdRef.current !== currentStore.id) {
      clearPersistedState(POS_ACTIVE_CART_STORAGE_KEY, 'local');
      reset(INITIAL_FORM_VALUES);
      setActivePreorderCheckout(null);
      setClientOpen(false);
      setTradeInOpen(false);
      requestIdRef.current = generateUuid();
    }
    prevStoreIdRef.current = currentStore?.id ?? null;
  }, [currentStore?.id, reset]);

  useEffect(() => {
    if (errors.customerPhone) {
      setClientOpen(true);
    }
  }, [errors.customerPhone]);

  useEffect(() => {
    if (errors.tradeIn?.device || errors.tradeIn?.imei || errors.tradeIn?.amount) {
      setTradeInOpen(true);
    }
  }, [errors.tradeIn?.device, errors.tradeIn?.imei, errors.tradeIn?.amount]);

  // Приём позиции из экрана «Склад» (кнопка «В кассу»)
  useEffect(() => {
    if (!pendingPosItem) return;
    const current = getValues('items');
    if (pendingPosItem.unitId && current.some((i) => i.unitId === pendingPosItem.unitId)) {
      onConsumePendingPosItem?.();
      return;
    }

    if (
      !pendingPosItem.unitId &&
      !pendingPosItem.imei &&
      !pendingPosItem.serialNo &&
      (pendingPosItem.trackSerial ||
        (posCfg.logic.requireImeiForSerial &&
          shouldPromptSerialForItem(
          {
            kind: 'product',
            trackSerial: pendingPosItem.trackSerial,
            categoryId: pendingPosItem.categoryId,
          },
          serialPromptConfig,
        )))
    ) {
      setSerialPromptState({ kind: 'add-pending', pendingItem: pendingPosItem });
      onConsumePendingPosItem?.();
      return;
    }

    const cleanImei = /^\d{15}$/.test(pendingPosItem.imei) ? pendingPosItem.imei : '';
    const resolvedSerialNo = !cleanImei ? pendingPosItem.serialNo || pendingPosItem.imei : '';
    const lockSingleSerial = Boolean(pendingPosItem.trackSerial || cleanImei || resolvedSerialNo);
    append({
      lineId: generateUuid(),
      kind: 'product',
      isCustom: false,
      productId: pendingPosItem.productId,
      unitId: pendingPosItem.unitId,
      name: pendingPosItem.name,
      imei: cleanImei,
      serialNo: resolvedSerialNo,
      trackSerial: lockSingleSerial,
      maxQty: lockSingleSerial ? 1 : Math.max(1, pendingPosItem.maxQty),
      qty: 1,
      basePrice: pendingPosItem.price,
      price: pendingPosItem.price,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: '',
      cost: canViewCostPrice ? (pendingPosItem.cost ?? null) : null,
    });
    if (!isBelowDesktop) {
      notifications.show({
        color: 'blue',
        title: 'Добавлено в чек',
        message: `${pendingPosItem.name}${pendingPosItem.imei ? ` (IMEI: ${pendingPosItem.imei})` : ''}`,
      });
    }
    onConsumePendingPosItem?.();
  }, [
    pendingPosItem,
    append,
    getValues,
    onConsumePendingPosItem,
    isBelowDesktop,
    canViewCostPrice,
    serialPromptConfig,
    posCfg.logic.requireImeiForSerial,
  ]);

  // Перенос предзаказа в корзину POS («Выдать в POS») с автоматическим зачётом предоплаты
  useEffect(() => {
    if (!pendingPreorderCheckout) return;

    const po = pendingPreorderCheckout;
    const cleanImei = /^\d{15}$/.test(po.imei) ? po.imei : '';
    const canSellFromStock =
      po.dbStatus === 'arrived' || (Boolean(po.productId) && po.availableStockQty > 0);
    const useCustomFallback = !canSellFromStock || (po.trackSerial && !po.unitId && po.dbStatus !== 'arrived');

    const poLine: SaleLineItemForm = {
      lineId: generateUuid(),
      kind: 'product',
      isCustom: useCustomFallback,
      customKind: useCustomFallback ? 'goods' : undefined,
      productId: useCustomFallback ? null : po.productId,
      unitId: useCustomFallback ? null : po.unitId,
      name: po.productName,
      imei: useCustomFallback ? '' : cleanImei,
      serialNo: useCustomFallback ? '' : !cleanImei ? po.serialNo || po.imei : '',
      trackSerial: useCustomFallback ? false : po.trackSerial,
      maxQty: 1,
      qty: 1,
      basePrice: po.agreedPrice,
      price: po.agreedPrice,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: `Предзаказ №${po.preorderNum}`,
      cost: null,
    };

    const formattedPhone = po.customerPhone ? formatPhoneDisplay(po.customerPhone) : '';

    const currentDraftValues = getValues();
    if (currentDraftValues.items.length > 0 && !activePreorderCheckout) {
      const autoSaved = parkCart(currentDraftValues, null);
      if (autoSaved) {
        notifications.show({
          color: 'blue',
          title: 'Текущий чек сохранён в отложенные',
          message: `Предыдущая корзина сохранена как «${autoSaved.label}» перед выдачей предзаказа`,
        });
      }
    }

    reset({
      ...INITIAL_FORM_VALUES,
      items: [poLine],
      customerPhone: formattedPhone,
      customerName: po.customerName === 'Без имени' ? '' : po.customerName,
      prepaidDeposit: po.depositPaid,
      paymentMode: 'cash',
    });
    setActivePreorderCheckout(po);
    setClientOpen(Boolean(po.customerName || formattedPhone));
    if (isBelowDesktop) {
      setMobileCartOpen(true);
    }
    requestIdRef.current = generateUuid();

    const rem = Math.max(0, fromKopeks(toKopeks(po.agreedPrice) - toKopeks(po.depositPaid)));
    notifications.show({
      color: 'teal',
      title: `Предзаказ №${po.preorderNum} перенесён в чек`,
      message:
        po.depositPaid > 0
          ? `Зачтена предоплата ${formatMoney(po.depositPaid)} · к доплате ${formatMoney(rem)}`
          : `${po.productName} · к оплате ${formatMoney(rem)}`,
    });

    onConsumePendingPreorderCheckout?.();
  }, [pendingPreorderCheckout, reset, isBelowDesktop, onConsumePendingPreorderCheckout]);

  const [seededClientDiscount, setSeededClientDiscount] = useState<{
    phone10: string;
    discount: number;
  } | null>(null);

  // Автоматическая отвязка предзаказа и его предоплаты, если кассир удалил товар предзаказа из чека
  useEffect(() => {
    if (!activePreorderCheckout) return;
    const poTag = `Предзаказ №${activePreorderCheckout.preorderNum}`;
    const stillInCart = watchedItems.some(
      (it) =>
        Boolean(it.comment && it.comment.includes(poTag)) ||
        (Boolean(activePreorderCheckout.unitId) && it.unitId === activePreorderCheckout.unitId) ||
        (Boolean(activePreorderCheckout.productId) && it.productId === activePreorderCheckout.productId),
    );
    if (!stillInCart) {
      setActivePreorderCheckout(null);
      setValue('prepaidDeposit', 0, { shouldDirty: true, shouldValidate: true });
      notifications.show({
        color: 'gray',
        title: 'Предзаказ отвязан от чека',
        message: `Позиция предзаказа №${activePreorderCheckout.preorderNum} удалена из корзины, аванс сброшен`,
      });
    }
  }, [activePreorderCheckout, watchedItems, setValue]);

  // Предзаполнение клиента при переходе «Новая продажа» из карточки клиента
  useEffect(() => {
    if (!pendingCustomer) return;
    const formattedPhone = pendingCustomer.phone
      ? formatPhoneDisplay(pendingCustomer.phone)
      : '';
    const disc = Math.max(0, Number(pendingCustomer.discount) || 0);
    setSeededClientDiscount(
      disc > 0 ? { phone10: extractPhone10(formattedPhone), discount: disc } : null,
    );
    setValue('customerPhone', formattedPhone, { shouldDirty: true, shouldValidate: true });
    setValue(
      'customerName',
      pendingCustomer.name === 'Без имени' ? '' : pendingCustomer.name,
      { shouldDirty: true, shouldValidate: true },
    );
    setClientOpen(true);
    if (isBelowDesktop) {
      setMobileCartOpen(true);
    }
    notifications.show({
      color: 'blue',
      title: 'Клиент привязан к чеку',
      message: `${pendingCustomer.name}${formattedPhone ? ` · ${formattedPhone}` : ''}${disc > 0 ? ` · скидка ${disc}%` : ''}`,
    });
    onConsumePendingCustomer?.();
  }, [pendingCustomer, setValue, onConsumePendingCustomer, isBelowDesktop]);

  const customerLookupQuery = useCustomerLookup(watchedPhone);
  useEffect(() => {
    const found = customerLookupQuery.data;
    if (found?.name && !getValues('customerName').trim()) {
      setValue('customerName', found.name, { shouldDirty: true });
    }
  }, [customerLookupQuery.data, getValues, setValue]);

  const activeClientDiscountPct = useMemo(() => {
    const phone10 = extractPhone10(watchedPhone);
    const fromDb = Number(customerLookupQuery.data?.discount) || 0;
    if (fromDb > 0) return Math.min(100, fromDb);
    if (seededClientDiscount && seededClientDiscount.phone10 === phone10) {
      return Math.min(100, seededClientDiscount.discount);
    }
    return 0;
  }, [watchedPhone, customerLookupQuery.data?.discount, seededClientDiscount]);

  const handleApplyClientDiscountToCart = () => {
    if (activeClientDiscountPct <= 0 || watchedItems.length === 0) return;
    const sellerLimit =
      !canViewCostPrice && !canManageSettings && posCfg.logic.maxSellerDiscountPct > 0
        ? posCfg.logic.maxSellerDiscountPct
        : 100;
    const pctToApply = Math.min(activeClientDiscountPct, sellerLimit);
    let appliedLines = 0;
    watchedItems.forEach((line, idx) => {
      if (line.comment?.includes('Предзаказ №')) return;
      const qty = Math.max(1, Number(line.qty) || 1);
      const discRub = computeDiscountRubles(line.price, qty, 'percent', pctToApply);
      setValue(`items.${idx}.discountMode`, 'percent', { shouldDirty: true });
      setValue(`items.${idx}.discountInput`, pctToApply, { shouldDirty: true });
      setValue(`items.${idx}.discount`, discRub, { shouldDirty: true, shouldValidate: true });
      appliedLines += 1;
    });
    if (appliedLines > 0) {
      notifications.show({
        color: 'teal',
        title: `Применена скидка клиента −${pctToApply}%`,
        message:
          pctToApply < activeClientDiscountPct
            ? `Ограничена лимитом продавца (${sellerLimit}%) для ${appliedLines} поз.`
            : `Обновлено позиций в чеке: ${appliedLines}`,
      });
    }
  };

  const totals = useMemo(
    () =>
      calculateReceiptTotals({
        items: watchedItems,
        tradeIn: watchedTradeIn,
        prepaidDeposit: watchedPrepaidDeposit,
        paymentMode: watchedPaymentMode,
        cashReceived: watchedCashReceived,
        splitCash: watchedSplitCash,
        splitCard: watchedSplitCard,
        splitSbp: watchedSplitSbp,
      }),
    [
      watchedItems,
      watchedTradeIn,
      watchedTradeIn.enabled,
      watchedTradeIn.amount,
      watchedTradeIn.device,
      watchedTradeIn.imei,
      watchedPrepaidDeposit,
      watchedPaymentMode,
      watchedCashReceived,
      watchedSplitCash,
      watchedSplitCard,
      watchedSplitSbp,
    ],
  );

  const totalItemCount = fields.reduce(
    (acc, _, idx) => acc + (Number(watchedItems[idx]?.qty) || 0),
    0,
  );

  // Синхронизация корзины с экраном покупателя (/customer-display) с лёгким debounce
  useEffect(() => {
    const timerId = window.setTimeout(() => {
      const items = watchedItems.map((line) => {
        const qty = Math.max(1, Number(line.qty) || 1);
        const unitPriceKopeks = toKopeks(line.price);
        const discountKopeks = Math.max(0, toKopeks(line.discount));
        return {
          id: line.lineId,
          name: line.name,
          qty,
          unitPriceKopeks,
          discountKopeks,
          lineTotalKopeks: Math.max(0, unitPriceKopeks * qty - discountKopeks),
          isService: line.kind === 'service',
        };
      });
      publishCustomerDisplayState({
        storeName: currentStore?.name || 'iCase',
        updatedAt: Date.now(),
        status: items.length > 0 ? 'active' : 'idle',
        items,
        grossKopeks: totals.grossKopeks,
        discountKopeks: totals.lineDiscountKopeks,
        tradeInEnabled: Boolean(watchedTradeIn.enabled && totals.tradeInKopeks > 0),
        tradeInDevice: watchedTradeIn.device || '',
        tradeInKopeks: totals.tradeInKopeks,
        totalKopeks: totals.totalKopeks,
        paymentMode: watchedPaymentMode,
      });
    }, 100);
    return () => window.clearTimeout(timerId);
  }, [
    currentStore?.name,
    watchedItems,
    watchedTradeIn.enabled,
    watchedTradeIn.device,
    watchedPaymentMode,
    totals.grossKopeks,
    totals.lineDiscountKopeks,
    totals.tradeInKopeks,
    totals.totalKopeks,
  ]);

  // Лёгкий визуальный отклик на нижней плашке при увеличении числа позиций в чеке
  const prevItemCountRef = useRef(totalItemCount);
  useEffect(() => {
    if (totalItemCount > prevItemCountRef.current) {
      setIsCartBumping(true);
      const t = window.setTimeout(() => setIsCartBumping(false), 240);
      prevItemCountRef.current = totalItemCount;
      return () => window.clearTimeout(t);
    }
    prevItemCountRef.current = totalItemCount;
    return undefined;
  }, [totalItemCount]);

  const selectedUnitIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of watchedItems) {
      if (item.unitId) ids.add(item.unitId);
    }
    return ids;
  }, [watchedItems]);

  const existingCartSerials = useMemo<ExistingCartSerialRef[]>(() => {
    const list: ExistingCartSerialRef[] = [];
    for (const item of watchedItems) {
      const code = String(item.imei || item.serialNo || '').trim();
      if (code) {
        list.push({
          code,
          itemName: item.name,
          lineId: item.lineId,
        });
      }
    }
    return list;
  }, [watchedItems]);

  const cartQtyMaps = useMemo(() => {
    const byProduct = new Map<string, number>();
    const byService = new Map<string, number>();
    for (const line of watchedItems) {
      const q = Number(line.qty) || 0;
      if (q <= 0) continue;
      if (!line.isCustom && line.kind === 'product' && line.productId) {
        byProduct.set(line.productId, (byProduct.get(line.productId) ?? 0) + q);
      } else if (line.kind === 'service') {
        const key = line.name.trim().toLowerCase();
        byService.set(key, (byService.get(key) ?? 0) + q);
      }
    }
    return { byProduct, byService };
  }, [watchedItems]);

  const catalogItems = useMemo<CatalogItem[]>(() => {
    const base = stockQuery.data ?? [];
    const managedIds = new Set(allCatalogServices.map((svc) => String(svc.id)));
    const managedNames = new Set(
      allCatalogServices.map((svc) => svc.name.trim().toLowerCase()),
    );
    const withoutOverriddenDbServices = base.filter((it) => {
      if (it.kind !== 'service') return true;
      const sid = String(it.serviceId ?? '');
      const lowerName = it.name.trim().toLowerCase();
      if (managedIds.has(sid) || managedNames.has(lowerName)) {
        return false;
      }
      // Изоляция кассы: ремонтные услуги из БД никогда не попадают в POS
      const inferredScope = inferDefaultServiceScope(it.categoryName, it.name);
      return inferredScope !== 'repair';
    });
    const localCatalogServices: CatalogItem[] = localActiveServices.map((svc: ServiceItem) => ({
      key: `local-service:${svc.id}`,
      kind: 'service',
      filterGroup: 'services',
      productId: null,
      serviceId: svc.id,
      name: svc.name,
      brand: '',
      model: svc.description || '',
      memory: '',
      color: '',
      sku: '',
      barcode: '',
      categoryId: '',
      parentCategoryId: '',
      categoryName: svc.category,
      conditionLabel: 'Услуга',
      rawCondition: 'Услуга',
      batteryHealth: null,
      trackSerial: false,
      availableQty: 999,
      price: svc.price,
      cost: canViewCostPrice ? (svc.costPrice ?? null) : null,
      units: [],
      imeis: [],
      imeisText: '',
    }));
    return [...withoutOverriddenDbServices, ...localCatalogServices];
  }, [stockQuery.data, allCatalogServices, localActiveServices, canViewCostPrice]);
  const [debouncedSearchQuery] = useDebouncedValue(searchQuery, 150);
  const [instantSubmittedPosQuery, setInstantSubmittedPosQuery] = useState<string | null>(null);
  const effectiveCatalogSearchQuery =
    searchQuery === ''
      ? ''
      : instantSubmittedPosQuery !== null && instantSubmittedPosQuery === searchQuery
        ? instantSubmittedPosQuery
        : debouncedSearchQuery;
  const catalogFuse = useMemo(() => createCatalogFuse(catalogItems), [catalogItems]);

  const posCategoryModel = useMemo(() => {
    const groups: Array<{ primaryId: string; label: string }> = [];
    const primaryByKey = new Map<string, string>();
    const memberIdsByPrimary = new Map<string, Set<string>>();
    const primaryByMember = new Map<string, string>();
    const countsByPrimary = new Map<string, number>();
    let totalCount = 0;

    const hideZeroStock = posCfg.logic.hideOutOfStockInCatalog !== false;

    for (const it of catalogItems) {
      if (it.kind !== 'product') continue;
      const rawUnits = Math.max(0, Number(it.availableQty) || 0);
      const cid = String(it.categoryId ?? '').trim();
      const cname = normalizeCatalogCategoryLabel(it.categoryName);
      if (cid && cname) {
        const key = canonicalCategoryMergeKey(cname) || cid;
        let primaryId = primaryByKey.get(key);
        if (!primaryId) {
          primaryId = cid;
          primaryByKey.set(key, primaryId);
          memberIdsByPrimary.set(primaryId, new Set([cid]));
          groups.push({ primaryId, label: cname });
        } else {
          memberIdsByPrimary.get(primaryId)?.add(cid);
        }
        primaryByMember.set(cid, primaryId);
      }

      if (quickFilter !== 'all' && it.filterGroup !== quickFilter) continue;
      if (hideZeroStock && rawUnits <= 0) continue;
      const units = hideZeroStock ? rawUnits : Math.max(1, rawUnits);
      totalCount += units;
      if (cid) {
        const pId = primaryByMember.get(cid) ?? cid;
        countsByPrimary.set(pId, (countsByPrimary.get(pId) ?? 0) + units);
      }
    }

    const activePrimarySelection =
      selectedCategory === 'all'
        ? 'all'
        : (primaryByMember.get(selectedCategory) ?? selectedCategory);

    const pills: HorizontalPillItem[] = [
      { value: 'all', label: 'Все', count: totalCount },
      ...groups
        .map((g) => ({
          value: g.primaryId,
          label: g.label,
          count: countsByPrimary.get(g.primaryId) ?? 0,
        }))
        .filter((opt) => opt.count > 0 || opt.value === activePrimarySelection),
    ];

    return {
      options: pills,
      memberIdsByPrimary,
      primaryByMember,
    };
  }, [catalogItems, quickFilter, selectedCategory, posCfg.logic.hideOutOfStockInCatalog]);

  const posCategoryOptions = posCategoryModel.options;

  useEffect(() => {
    if (selectedCategory === 'all' || posCategoryOptions.length <= 1) return;
    const mappedPrimary = posCategoryModel.primaryByMember.get(selectedCategory);
    if (mappedPrimary && mappedPrimary !== selectedCategory) {
      setSelectedCategory(mappedPrimary);
      return;
    }
    if (!posCategoryOptions.some((opt) => opt.value === selectedCategory)) {
      setSelectedCategory('all');
    }
  }, [posCategoryModel.primaryByMember, posCategoryOptions, selectedCategory, setSelectedCategory]);

  const catalogSearchOutcome = useMemo(() => {
    const hideZeroStock = posCfg.logic.hideOutOfStockInCatalog !== false;
    const hasActiveQuery = effectiveCatalogSearchQuery.trim().length >= 2;
    const outcome = searchCatalogEntriesWithHint(catalogItems, catalogFuse, effectiveCatalogSearchQuery);
    const byTab =
      quickFilter === 'all'
        ? outcome.items
        : outcome.items.filter((item) => item.filterGroup === quickFilter);
    const activeCatSet =
      selectedCategory !== 'all'
        ? posCategoryModel.memberIdsByPrimary.get(selectedCategory) ?? null
        : null;
    const filtered =
      selectedCategory === 'all' || quickFilter === 'services'
        ? byTab
        : byTab.filter((item) => {
            const itemCid = String(item.categoryId ?? '');
            return activeCatSet ? activeCatSet.has(itemCid) : itemCid === String(selectedCategory);
          });

    if (!hideZeroStock) {
      return {
        items: filtered,
        outOfStockMatches: [] as CatalogItem[],
        correctedQuery: filtered.length > 0 ? outcome.correctedQuery : null,
      };
    }

    const inStockItems: CatalogItem[] = [];
    const zeroStockItems: CatalogItem[] = [];
    for (const item of filtered) {
      const inCart =
        item.kind === 'product'
          ? cartQtyMaps.byProduct.get(item.productId ?? '') ?? 0
          : 0;
      if (item.kind === 'service' || item.availableQty > 0 || inCart > 0) {
        inStockItems.push(item);
      } else if (hasActiveQuery) {
        zeroStockItems.push(item);
      }
    }

    // Если при поиске выбран узкий фильтр, но ничего не нашлось, подхватываем 0-остатки из общей базы поиска
    const fallbackZeroMatches =
      hasActiveQuery && zeroStockItems.length === 0
        ? outcome.items.filter((it) => it.kind === 'product' && it.availableQty <= 0)
        : zeroStockItems;

    return {
      items: inStockItems,
      outOfStockMatches: fallbackZeroMatches.slice(0, 8),
      correctedQuery:
        inStockItems.length > 0 || fallbackZeroMatches.length > 0
          ? outcome.correctedQuery
          : null,
    };
  }, [
    catalogItems,
    catalogFuse,
    effectiveCatalogSearchQuery,
    quickFilter,
    selectedCategory,
    posCategoryModel.memberIdsByPrimary,
    posCfg.logic.hideOutOfStockInCatalog,
    cartQtyMaps.byProduct,
  ]);

  const visibleCatalog = catalogSearchOutcome.items;
  const outOfStockSearchMatches = catalogSearchOutcome.outOfStockMatches;
  const correctedSearchQuery = catalogSearchOutcome.correctedQuery;

  const [renderedCatalogLimit, setRenderedCatalogLimit] = useState<number>(POS_CATALOG_PAGE_STEP);
  useEffect(() => {
    setRenderedCatalogLimit(POS_CATALOG_PAGE_STEP);
  }, [effectiveCatalogSearchQuery, quickFilter, selectedCategory, currentStore?.id]);

  const renderedCatalog = useMemo(
    () =>
      visibleCatalog.length <= renderedCatalogLimit
        ? visibleCatalog
        : visibleCatalog.slice(0, renderedCatalogLimit),
    [visibleCatalog, renderedCatalogLimit],
  );

  const handleCatalogScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      if (renderedCatalogLimit >= visibleCatalog.length) return;
      const target = event.currentTarget;
      if (target.scrollTop + target.clientHeight >= target.scrollHeight - 360) {
        setRenderedCatalogLimit((prev) =>
          prev >= visibleCatalog.length
            ? prev
            : Math.min(visibleCatalog.length, prev + POS_CATALOG_PAGE_STEP),
        );
      }
    },
    [renderedCatalogLimit, visibleCatalog.length],
  );

  const crossSellCatalogPool = useMemo(
    () =>
      catalogItems.filter(
        (it) =>
          (it.kind === 'service' && it.price >= 0) ||
          (it.kind === 'product' &&
            it.availableQty > 0 &&
            it.price > 0 &&
            !isPrimaryDeviceForCrossSell({
              name: it.name,
              kind: it.kind,
              categoryName: it.categoryName,
            })),
      ),
    [catalogItems],
  );

  const effectivePinnedQuickServices = useMemo(() => {
    const out: Array<{ id: string; name: string; price: number }> = [];
    const seen = new Set<string>();
    const hiddenNames = new Set(
      posCfg.dictionaries.quickServices
        .filter((i) => i.hidden)
        .map((i) => (i.name || i.label).trim().toLowerCase()),
    );
    for (const p of pinnedServices) {
      const key = p.name.trim().toLowerCase();
      if (!key || seen.has(key) || hiddenNames.has(key)) continue;
      seen.add(key);
      out.push({ id: p.id, name: p.name, price: p.price });
    }
    for (const cfgItem of getVisibleDictionaryItems(posCfg.dictionaries.quickServices)) {
      const label = (cfgItem.name || cfgItem.label).trim();
      const key = label.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: `cfg-${cfgItem.id}`,
        name: label,
        price: cfgItem.defaultPrice ?? cfgItem.price,
      });
    }
    return out;
  }, [pinnedServices, posCfg.dictionaries.quickServices]);

  const quickServicePresets = useMemo<QuickServicePreset[]>(
    () => effectivePinnedQuickServices.map((p) => ({ name: p.name, price: p.price })),
    [effectivePinnedQuickServices],
  );

  const addUnitToReceipt = (
    item: CatalogItem,
    unit: ProductUnit,
    bypassReservationCheck = false,
  ) => {
    if (!bypassReservationCheck) {
      const activeRes = findReservationForCatalogOrUnit({
        unitId: unit.id,
        productId: item.productId,
        map: reservationsMap,
      });
      if (activeRes || unit.status === 'reserved') {
        setReservedWarningState({
          item,
          unit,
          reservation: activeRes,
        });
        return;
      }
    }
    if (selectedUnitIds.has(unit.id)) {
      emitPosScanSound('error');
      notifications.show({
        color: 'orange',
        title: 'Экземпляр уже в чеке',
        message: `${item.name} (${unit.imei || unit.serialNo}) уже добавлен в текущий чек`,
      });
      return;
    }

    const rawImei = /^\d{15}$/.test(unit.imei) ? unit.imei : '';
    const unitPrice = unit.price != null && unit.price > 0 ? unit.price : item.price;

    append({
      lineId: generateUuid(),
      kind: 'product',
      isCustom: false,
      productId: item.productId,
      unitId: unit.id,
      name: item.name,
      imei: rawImei,
      serialNo: !rawImei ? unit.serialNo || unit.imei : '',
      trackSerial: true,
      maxQty: 1,
      qty: 1,
      basePrice: unitPrice,
      price: unitPrice,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: '',
      cost: canViewCostPrice ? (unit.cost ?? item.cost ?? null) : null,
    });
  };

  const handleCatalogItemClick = (item: CatalogItem) => {
    if (item.kind === 'product') {
      const freeUnits =
        item.units.length > 0
          ? item.units.filter((u) => !selectedUnitIds.has(u.id)).length
          : item.availableQty;
      const inCart = cartQtyMaps.byProduct.get(item.productId ?? '') ?? 0;
      const rem = item.units.length > 0 ? freeUnits : Math.max(0, item.availableQty - inCart);
      if (rem <= 0) {
        if (canReceiveStock) {
          openPosQuickReceive({ catalogItem: item });
        } else {
          openQuickPreorderModal({
            model: {
              productId: item.productId,
              name: item.name,
              memory: item.memory,
              color: item.color,
              price: item.price > 0 ? item.price : undefined,
            },
            price: item.price > 0 ? item.price : undefined,
          });
        }
        return;
      }
    }

    if (item.price <= 0) {
      notifications.show({
        color: 'red',
        title: 'Не задана розничная цена',
        message: `У позиции «${item.name}» цена равна 0 ₽. Установите цену на складе.`,
      });
      return;
    }

    if (item.kind === 'product' && (item.trackSerial || item.units.length > 0)) {
      const freeUnits = item.units.filter((u) => !selectedUnitIds.has(u.id));

      if (item.units.length > 1) {
        setImeiPickerItem(item);
        return;
      }

      if (freeUnits.length === 1) {
        addUnitToReceipt(item, freeUnits[0]);
        return;
      }

      if (item.units.length === 1 && freeUnits.length === 0) {
        notifications.show({
          color: 'orange',
          title: 'Уже добавлено',
          message: `Единственный экземпляр «${item.name}» уже находится в чеке`,
        });
        return;
      }

      if (item.units.length === 0 && item.availableQty > 0) {
        setSerialPromptState({ kind: 'add-catalog', item });
        return;
      }

      notifications.show({
        color: 'red',
        title: 'Нет доступных IMEI',
        message: `Для серийного товара «${item.name}» не найдено свободных экземпляров на складе точки`,
      });
      return;
    }

    if (item.kind === 'product') {
      const nonSerialRes = findReservationForCatalogOrUnit({
        productId: item.productId,
        map: reservationsMap,
      });
      if (nonSerialRes) {
        setReservedWarningState({
          item,
          unit: null,
          reservation: nonSerialRes,
        });
        return;
      }
    }

    if (item.kind === 'product' && posCfg.logic.requireImeiForSerial && shouldPromptSerialForItem(item, serialPromptConfig)) {
      setSerialPromptState({ kind: 'add-catalog', item });
      return;
    }

    appendOrIncrementCatalogLineWithoutSerial(item);
  };

  const handlePosBarcodeOrImeiScan = (rawScanned: string): boolean => {
    const normalizedInput = normalizeScannerCode(String(rawScanned ?? '').trim());
    if (normalizedInput.length < 4) return false;

    if (isEsimEidBarcode(normalizedInput)) {
      emitPosScanSound('error');
      notifications.show({
        color: 'orange',
        title: 'Отсканирован EID (eSIM, 32 цифры)',
        message: 'Наведите сканер на штрихкод IMEI (15 цифр), S/N или EAN/UPC коробки',
      });
      setSearchQuery('');
      return false;
    }

    const classified = classifyScannedCode(normalizedInput);
    const trimmed = classified.value || normalizedInput;
    if (trimmed.length < 4 || /\s/.test(trimmed)) return false;

    const normUpper = trimmed.toUpperCase();
    const digits = cleanImeiDigits(trimmed);
    const is15Digits = classified.type === 'imei' || (/^[\d-]+$/.test(trimmed) && digits.length === 15);

    // 1. Точное совпадение с серийным экземпляром (IMEI / IMEI2 / S/N, включая штрихкод S+Serial на коробках Apple)
    for (const item of catalogItems) {
      if (item.kind !== 'product') continue;
      for (const unit of item.units) {
        const uImeiDigits = cleanImeiDigits(unit.imei);
        const uImei2Digits = cleanImeiDigits(unit.imei2);
        const matched =
          (is15Digits && (uImeiDigits === digits || uImei2Digits === digits)) ||
          areSerialOrImeiCodesEquivalent(normalizedInput, unit.imei) ||
          areSerialOrImeiCodesEquivalent(normalizedInput, unit.imei2) ||
          areSerialOrImeiCodesEquivalent(normalizedInput, unit.serialNo);
        if (matched) {
          if (selectedUnitIds.has(unit.id)) {
            emitPosScanSound('error');
            notifications.show({
              color: 'orange',
              title: 'Экземпляр уже в чеке',
              message: `${item.name} (${unit.imei || unit.serialNo}) уже добавлен в текущий чек`,
            });
          } else {
            emitPosScanSound('success');
            addUnitToReceipt(item, unit);
          }
          setSearchQuery('');
          return true;
        }
      }
    }

    // 2. Совпадение со штрихкодом товара (EAN-13 <-> UPC-A, Apple 1P MPN или внутренний SKU)
    const barcodeItem = catalogItems.find(
      (it) =>
        it.kind === 'product' &&
        ((Boolean(it.barcode) && areProductBarcodesEquivalent(normalizedInput, it.barcode)) ||
          (Boolean(it.sku) &&
            it.sku.replace(/\s+/g, '').toUpperCase() === normUpper &&
            normUpper.length >= 4)),
    );
    if (barcodeItem) {
      const inCart = cartQtyMaps.byProduct.get(barcodeItem.productId ?? '') ?? 0;
      const freeUnits =
        barcodeItem.units.length > 0
          ? barcodeItem.units.filter((u) => !selectedUnitIds.has(u.id)).length
          : Math.max(0, barcodeItem.availableQty - inCart);
      if (freeUnits <= 0) {
        if (canReceiveStock) {
          emitPosScanSound('warning');
          openPosQuickReceive({ catalogItem: barcodeItem });
          setSearchQuery('');
          return true;
        }
        emitPosScanSound('error');
      } else if (barcodeItem.price <= 0) {
        emitPosScanSound('error');
      } else {
        emitPosScanSound('success');
      }
      handleCatalogItemClick(barcodeItem);
      setSearchQuery('');
      return true;
    }

    const scannedSerialKey = normalizeSerialComparisonKey(trimmed);
    if (scannedSerialKey.length >= 4) {
      const alreadyInCart = existingCartSerials.find(
        (entry) => normalizeSerialComparisonKey(entry.code) === scannedSerialKey,
      );
      if (alreadyInCart) {
        emitPosScanSound('error');
        notifications.show({
          color: 'orange',
          title: 'Экземпляр уже в чеке',
          message: `Код «${trimmed}» уже привязан к позиции «${alreadyInCart.itemName}» в текущем чеке`,
        });
        setSearchQuery('');
        return true;
      }
    }

    if (canReceiveStock) {
      emitPosScanSound('warning');
      notifications.show({
        color: 'teal',
        title: 'Нет на остатке кассы — открыта быстрая приёмка',
        message: `Код «${trimmed}» передан в окно приёмки для мгновенного оприходования и продажи`,
      });
      openPosQuickReceive({ scannedCode: normalizedInput });
      setSearchQuery('');
      return true;
    }

    emitPosScanSound('error');
    notifications.show({
      color: 'red',
      title: 'Код не найден на точке',
      message: `Товар или IMEI «${trimmed}» не числится в доступном остатке кассы`,
    });
    return false;
  };

  useBarcodeScanner({
    enabled:
      !imeiPickerItem &&
      !serialPromptState &&
      !reservedWarningState &&
      !serviceManagerOpen &&
      !customItemModalOpen &&
      !siteOrdersOpen &&
      !quickPreorderOpen &&
      !quickReceiveOpen &&
      editingItemIndex === null &&
      !tradeInCalcOpen &&
      !completedReceipt,
    minLength: 6,
    onScan: (code) => {
      if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]')) {
        return;
      }
      handlePosBarcodeOrImeiScan(code);
    },
  });

  const appendOrIncrementCatalogLineWithoutSerial = (item: CatalogItem) => {
    const currentItems = getValues('items');
    const totalProductInCart =
      item.kind === 'product' && item.productId
        ? currentItems.reduce(
            (sum, line) =>
              !line.isCustom && line.kind === 'product' && line.productId === item.productId
                ? sum + (Number(line.qty) || 0)
                : sum,
            0,
          )
        : 0;

    if (item.kind === 'product' && totalProductInCart >= item.availableQty) {
      notifications.show({
        color: 'orange',
        title: 'Достигнут предел остатка',
        message: `На складе точки доступно только ${item.availableQty} шт. «${item.name}»`,
      });
      return;
    }

    const existingIdx = currentItems.findIndex((line) =>
      item.kind === 'product'
        ? !line.isCustom &&
          line.kind === 'product' &&
          line.productId === item.productId &&
          !line.unitId &&
          !line.imei &&
          !line.serialNo
        : !line.isCustom && line.kind === 'service' && line.name === item.name,
    );

    if (existingIdx >= 0) {
      const existing = currentItems[existingIdx];
      const otherLinesQty = totalProductInCart - (Number(existing.qty) || 0);
      const effectiveMaxForLine =
        item.kind === 'product' ? Math.max(1, item.availableQty - otherLinesQty) : 9999;
      const nextQty = existing.qty + 1;
      const nextDisc =
        existing.discountMode === 'percent' && (existing.discountInput ?? 0) > 0
          ? computeDiscountRubles(existing.price, nextQty, 'percent', existing.discountInput ?? 0)
          : existing.discount;
      update(existingIdx, {
        ...existing,
        maxQty: effectiveMaxForLine,
        qty: nextQty,
        discount: nextDisc,
      });
      return;
    }

    const effectiveMaxForNewLine =
      item.kind === 'product' ? Math.max(1, item.availableQty - totalProductInCart) : 9999;

    append({
      lineId: generateUuid(),
      kind: item.kind,
      isCustom: false,
      productId: item.productId,
      unitId: null,
      name: item.name,
      imei: '',
      serialNo: '',
      trackSerial: false,
      maxQty: effectiveMaxForNewLine,
      qty: 1,
      basePrice: item.price,
      price: item.price,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: '',
      cost: canViewCostPrice ? (item.cost ?? null) : null,
    });
  };

  const handleConfirmPosSerialModal = (cleanSerialOrImei: string) => {
    const target = serialPromptState;
    if (!target) return;
    const { imei, serialNo } = splitPosSerialOrImei(cleanSerialOrImei);

    if (target.kind === 'add-catalog') {
      const item = target.item;
      const currentItems = getValues('items');
      const totalProductInCart = item.productId
        ? currentItems.reduce(
            (sum, line) =>
              !line.isCustom && line.kind === 'product' && line.productId === item.productId
                ? sum + (Number(line.qty) || 0)
                : sum,
            0,
          )
        : 0;
      if (totalProductInCart >= item.availableQty) {
        notifications.show({
          color: 'orange',
          title: 'Достигнут предел остатка',
          message: `На складе точки доступно только ${item.availableQty} шт. «${item.name}»`,
        });
        setSerialPromptState(null);
        return;
      }

      append({
        lineId: generateUuid(),
        kind: 'product',
        isCustom: false,
        productId: item.productId,
        unitId: null,
        name: item.name,
        imei,
        serialNo,
        trackSerial: true,
        maxQty: 1,
        qty: 1,
        basePrice: item.price,
        price: item.price,
        discount: 0,
        discountMode: 'rub',
        discountInput: 0,
        comment: '',
        cost: canViewCostPrice ? (item.cost ?? null) : null,
      });
      setSerialPromptState(null);
      return;
    }

    if (target.kind === 'add-custom') {
      const c = target.customItem;
      append({
        lineId: generateUuid(),
        kind: 'product',
        isCustom: true,
        customKind: 'goods',
        productId: null,
        unitId: null,
        name: c.name.trim(),
        imei,
        serialNo,
        trackSerial: true,
        maxQty: 1,
        qty: 1,
        basePrice: c.price,
        price: c.price,
        discount: 0,
        discountMode: 'rub',
        discountInput: 0,
        comment: '',
        cost: null,
      });
      setSerialPromptState(null);
      if (!isBelowDesktop) {
        notifications.show({
          color: 'indigo',
          title: 'Серийный товар добавлен',
          message: `${c.name.trim()} (${imei || serialNo}) — ${formatMoney(c.price)}`,
        });
      }
      return;
    }

    if (target.kind === 'add-pending') {
      const p = target.pendingItem;
      append({
        lineId: generateUuid(),
        kind: 'product',
        isCustom: false,
        productId: p.productId,
        unitId: null,
        name: p.name,
        imei,
        serialNo,
        trackSerial: true,
        maxQty: 1,
        qty: 1,
        basePrice: p.price,
        price: p.price,
        discount: 0,
        discountMode: 'rub',
        discountInput: 0,
        comment: '',
        cost: canViewCostPrice ? (p.cost ?? null) : null,
      });
      setSerialPromptState(null);
      return;
    }

    if (target.kind === 'edit-line') {
      const line = getValues(`items.${target.lineIndex}`);
      if (!line) {
        setSerialPromptState(null);
        return;
      }

      if (line.qty > 1) {
        // Отделяем 1 экземпляр с присвоенным серийным номером от групповой строки
        const remainingQty = line.qty - 1;
        const perUnitRubDiscount =
          line.discountMode === 'percent' && (line.discountInput ?? 0) > 0
            ? computeDiscountRubles(line.price, 1, 'percent', line.discountInput ?? 0)
            : fromKopeks(Math.round(toKopeks(line.discount) / line.qty));
        const remainingDiscount =
          line.discountMode === 'percent' && (line.discountInput ?? 0) > 0
            ? computeDiscountRubles(line.price, remainingQty, 'percent', line.discountInput ?? 0)
            : fromKopeks(Math.max(0, toKopeks(line.discount) - toKopeks(perUnitRubDiscount)));

        update(target.lineIndex, {
          ...line,
          qty: remainingQty,
          maxQty: Math.max(remainingQty, line.maxQty - 1),
          discount: remainingDiscount,
        });

        append({
          ...line,
          lineId: generateUuid(),
          imei,
          serialNo,
          trackSerial: true,
          maxQty: 1,
          qty: 1,
          discount: perUnitRubDiscount,
          discountInput:
            line.discountMode === 'percent' ? line.discountInput : perUnitRubDiscount,
        });
      } else {
        update(target.lineIndex, {
          ...line,
          imei,
          serialNo,
          trackSerial: true,
          maxQty: 1,
          qty: 1,
        });
      }

      setSerialPromptState(null);
      window.setTimeout(() => {
        void trigger();
      }, 0);
    }
  };

  const isSerialPromptRequired =
    serialPromptState?.kind === 'add-custom' ||
    (serialPromptState?.kind === 'add-catalog' && Boolean(serialPromptState.item.trackSerial)) ||
    (serialPromptState?.kind === 'add-pending' && Boolean(serialPromptState.pendingItem.trackSerial)) ||
    (serialPromptState?.kind === 'edit-line' && Boolean(watchedItems[serialPromptState.lineIndex]?.trackSerial));

  const handleSkipPosSerialModal = () => {
    const target = serialPromptState;
    if (!target || isSerialPromptRequired) return;
    setSerialPromptState(null);

    if (target.kind === 'add-catalog') {
      appendOrIncrementCatalogLineWithoutSerial(target.item);
      return;
    }

    if (target.kind === 'add-pending') {
      const p = target.pendingItem;
      append({
        lineId: generateUuid(),
        kind: 'product',
        isCustom: false,
        productId: p.productId,
        unitId: null,
        name: p.name,
        imei: '',
        serialNo: '',
        trackSerial: false,
        maxQty: Math.max(1, p.maxQty),
        qty: 1,
        basePrice: p.price,
        price: p.price,
        discount: 0,
        discountMode: 'rub',
        discountInput: 0,
        comment: '',
        cost: canViewCostPrice ? (p.cost ?? null) : null,
      });
    }
  };

  const handleAddCustomItem = (values: CustomItemFormValues) => {
    if (values.customKind === 'goods' && values.trackSerial) {
      setSerialPromptState({ kind: 'add-custom', customItem: values });
      return;
    }
    append({
      lineId: generateUuid(),
      kind: values.customKind === 'goods' ? 'product' : 'service',
      isCustom: true,
      customKind: values.customKind,
      productId: null,
      unitId: null,
      name: values.name.trim(),
      imei: '',
      serialNo: '',
      trackSerial: false,
      maxQty: 9999,
      qty: values.qty,
      basePrice: values.price,
      price: values.price,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: (values.comment ?? '').trim(),
      cost: null,
    });
    if (!isBelowDesktop) {
      notifications.show({
        color: values.customKind === 'goods' ? 'indigo' : 'grape',
        title: values.customKind === 'goods' ? 'Свой товар добавлен' : 'Услуга добавлена',
        message: `${values.name.trim()} × ${values.qty} — ${formatMoney(values.price * values.qty)}`,
      });
    }
  };

  const handleAddQuickCrossSellService = (service: QuickServicePreset) => {
    const cleanName = service.name.trim();
    const lowerName = cleanName.toLowerCase();
    const currentItems = getValues('items');
    const existingIdx = currentItems.findIndex(
      (line) => line.kind === 'service' && line.name.trim().toLowerCase() === lowerName,
    );

    if (existingIdx >= 0) {
      const existing = currentItems[existingIdx];
      const nextQty = existing.qty + 1;
      const nextDisc =
        existing.discountMode === 'percent' && (existing.discountInput ?? 0) > 0
          ? computeDiscountRubles(existing.price, nextQty, 'percent', existing.discountInput ?? 0)
          : existing.discount;
      update(existingIdx, {
        ...existing,
        qty: nextQty,
        discount: nextDisc,
      });
      return;
    }

    append({
      lineId: generateUuid(),
      kind: 'service',
      isCustom: true,
      customKind: 'service',
      productId: null,
      unitId: null,
      name: cleanName,
      imei: '',
      serialNo: '',
      trackSerial: false,
      maxQty: 9999,
      qty: 1,
      basePrice: service.price,
      price: service.price,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: '',
      cost: null,
    });
  };

  const handleSelectCrossSellSuggestion = (suggestion: CrossSellSuggestion) => {
    if (suggestion.catalogItem) {
      if (suggestion.catalogItem.kind === 'service') {
        handleAddQuickCrossSellService({
          name: suggestion.catalogItem.name,
          price: suggestion.catalogItem.price,
        });
        return;
      }
      if (
        !suggestion.catalogItem.trackSerial &&
        suggestion.catalogItem.units.length === 0
      ) {
        appendOrIncrementCatalogLineWithoutSerial(suggestion.catalogItem);
        return;
      }
      handleCatalogItemClick(suggestion.catalogItem);
      return;
    }

    if (suggestion.fallbackKind === 'service') {
      handleAddQuickCrossSellService({
        name: suggestion.itemName,
        price: suggestion.price,
      });
      return;
    }

    const cleanName = suggestion.itemName.trim();
    const lowerName = cleanName.toLowerCase();
    const currentItems = getValues('items');
    const existingIdx = currentItems.findIndex(
      (line) =>
        line.isCustom &&
        line.kind === 'product' &&
        !line.trackSerial &&
        line.name.trim().toLowerCase() === lowerName,
    );

    if (existingIdx >= 0) {
      const existing = currentItems[existingIdx];
      const nextQty = existing.qty + 1;
      const nextDisc =
        existing.discountMode === 'percent' && (existing.discountInput ?? 0) > 0
          ? computeDiscountRubles(
              existing.price,
              nextQty,
              'percent',
              existing.discountInput ?? 0,
            )
          : existing.discount;
      update(existingIdx, {
        ...existing,
        qty: nextQty,
        discount: nextDisc,
      });
      return;
    }

    append({
      lineId: generateUuid(),
      kind: 'product',
      isCustom: true,
      customKind: 'goods',
      productId: null,
      unitId: null,
      name: cleanName,
      imei: '',
      serialNo: '',
      trackSerial: false,
      maxQty: 9999,
      qty: 1,
      basePrice: suggestion.price,
      price: suggestion.price,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: '',
      cost: null,
    });
  };

  const crossSellHandlersRef = useRef({
    onSelectSuggestion: handleSelectCrossSellSuggestion,
    onAddQuickService: handleAddQuickCrossSellService,
    onCatalogItemClick: handleCatalogItemClick,
  });
  crossSellHandlersRef.current = {
    onSelectSuggestion: handleSelectCrossSellSuggestion,
    onAddQuickService: handleAddQuickCrossSellService,
    onCatalogItemClick: handleCatalogItemClick,
  };

  const stableHandleSelectCrossSellSuggestion = useCallback((suggestion: CrossSellSuggestion) => {
    crossSellHandlersRef.current.onSelectSuggestion(suggestion);
  }, []);

  const stableHandleAddQuickCrossSellService = useCallback((service: QuickServicePreset) => {
    crossSellHandlersRef.current.onAddQuickService(service);
  }, []);

  const stableHandleCatalogItemClick = useCallback((item: CatalogItem) => {
    crossSellHandlersRef.current.onCatalogItemClick(item);
  }, []);

  const adjustItemQty = (index: number, delta: number) => {
    const line = getValues(`items.${index}`);
    if (!line || line.trackSerial) return;
    const nextQty = line.qty + delta;
    if (nextQty < 1) {
      remove(index);
      return;
    }
    if (nextQty > line.maxQty) {
      notifications.show({
        color: 'orange',
        title: 'Недостаточно остатка',
        message: `Максимально доступно: ${line.maxQty} шт.`,
      });
      return;
    }
    const maxAllowedDiscount = fromKopeks(toKopeks(line.price) * nextQty);
    const nextDiscount =
      line.discountMode === 'percent' && (line.discountInput ?? 0) > 0
        ? computeDiscountRubles(line.price, nextQty, 'percent', line.discountInput ?? 0)
        : Math.min(Number(line.discount) || 0, maxAllowedDiscount);
    update(index, {
      ...line,
      qty: nextQty,
      discount: nextDiscount,
    });
  };

  const handleSaveEditedCartItem = (updatedLine: SaleLineItemForm) => {
    if (editingItemIndex === null) return;
    update(editingItemIndex, updatedLine);
    setEditingItemIndex(null);
    // Мгновенно перевалидируем форму (включая контроль суммы при открытой сплит-оплате)
    window.setTimeout(() => {
      void trigger();
    }, 0);
  };

  const handlePaymentModeChange = (nextMode: string) => {
    const mode = nextMode as PaymentMode;
    setValue('paymentMode', mode, { shouldValidate: true });
    if (mode === 'split') {
      const currentSplitSum =
        toKopeks(getValues('splitCash')) +
        toKopeks(getValues('splitCard')) +
        toKopeks(getValues('splitSbp'));
      if (currentSplitSum === 0 && totals.totalKopeks > 0) {
        setValue('splitCard', fromKopeks(totals.totalKopeks), { shouldValidate: true });
      }
    }
  };

  const onValidSubmit = async (
    values: SaleFormValues,
    freshCatalogOverride?: CatalogItem[],
  ) => {
    if (createSaleMutation.isPending) return;
    if (!online) {
      notifications.show({
        color: 'orange',
        title: 'Нет подключения к интернету',
        message: 'Пробитие чеков временно недоступно в офлайн-режиме до восстановления связи.',
      });
      return;
    }
    if (!currentStore) {
      notifications.show({
        color: 'red',
        title: 'Точка не выбрана',
        message: 'Выберите активную торговую точку в верхней панели',
      });
      return;
    }
    if (requireShift && !currentShift) {
      notifications.show({
        color: 'red',
        title: 'Смена закрыта',
        message: 'Откройте кассовую смену перед пробитием чека',
      });
      onRequestOpenShift();
      return;
    }

    const computed = calculateReceiptTotals(values);
    let payments: SalePaymentPayload[] = [];

    if (values.paymentMode === 'split') {
      payments = [
        { method: 'cash' as const, amount: fromKopeks(toKopeks(values.splitCash)) },
        { method: 'card' as const, amount: fromKopeks(toKopeks(values.splitCard)) },
        { method: 'sbp' as const, amount: fromKopeks(toKopeks(values.splitSbp)) },
      ].filter((p) => toKopeks(p.amount) > 0);
    } else if (computed.totalKopeks > 0) {
      payments = [
        {
          method: values.paymentMode,
          amount: fromKopeks(computed.totalKopeks),
        },
      ];
    }

    const saleRuleCheck = evaluatePosSaleRules({
      logic: posCfg.logic,
      customerPhone: values.customerPhone,
      baseGrossKopeks: computed.baseGrossKopeks,
      totalMarkdownKopeks: computed.totalMarkdownKopeks,
      canBypassDiscountLimit: canViewCostPrice || canManageServices,
    });
    if (!saleRuleCheck.allowed) {
      notifications.show({
        color: 'orange',
        title: 'Ограничение правил кассы',
        message: saleRuleCheck.reason ?? 'Продажа заблокирована настройками раздела Касса',
      });
      return;
    }

    const currentSaleOpId = requestIdRef.current;
    try {
      const receipt = await executeIdempotentOperation(
        currentSaleOpId,
        () =>
          createSaleMutation.mutateAsync({
            requestId: currentSaleOpId,
        point: currentStore,
        shiftId: currentShift?.id ?? null,
        requireShift,
        customerPhone: values.customerPhone,
        customerName: values.customerName,
        items: values.items.map((it, lineIdx) => {
          const catalogSource = freshCatalogOverride ?? stockQuery.data ?? [];
          const catItem = !it.isCustom && it.productId
            ? catalogSource.find((c) => c.productId === it.productId)
            : undefined;
          const catUnit = it.unitId
            ? catItem?.units.find((u) => u.id === it.unitId)
            : undefined;
          return {
            kind: it.kind,
            isCustom: Boolean(it.isCustom),
            customKind: it.customKind,
            productId: it.isCustom ? null : it.productId,
            unitId: it.isCustom ? null : it.unitId,
            name: it.name,
            imei: it.imei || it.serialNo,
            qty: it.qty,
            basePrice:
              it.basePrice != null
                ? fromKopeks(toKopeks(it.basePrice))
                : fromKopeks(toKopeks(it.price)),
            price: fromKopeks(toKopeks(it.price)),
            discount: fromKopeks(toKopeks(it.discount)),
            discountMode: it.discountMode,
            discountInput: it.discountInput,
            comment:
              lineIdx === 0 && posCfg.toggles.showCustomFields && posCfg.customFields.length > 0
                ? appendCustomFieldsToText(
                    (it.comment ?? '').trim(),
                    posCfg.customFields,
                    posCustomFieldValues,
                  )
                : (it.comment ?? '').trim(),
            condition:
              catUnit?.condition ||
              catItem?.rawCondition ||
              (catItem?.conditionLabel && catItem.conditionLabel !== 'Услуга'
                ? catItem.conditionLabel
                : undefined),
            batteryHealth: catUnit?.batteryHealth ?? catItem?.batteryHealth ?? null,
          };
        }),
        payments,
        tradeIn: {
          enabled: values.tradeIn.enabled,
          device: values.tradeIn.device,
          imei: values.tradeIn.imei,
          amount: fromKopeks(computed.tradeInKopeks),
          alreadyReceivedToStock: Boolean(values.tradeIn.alreadyReceivedToStock),
        },
        total: fromKopeks(computed.totalKopeks),
        subtotal: fromKopeks(computed.subtotalKopeks),
        lineDiscountTotal: fromKopeks(computed.lineDiscountKopeks),
        cashReceived:
          values.paymentMode === 'cash' && String(values.cashReceived ?? '').trim() !== ''
            ? fromKopeks(computed.cashReceivedKopeks)
            : null,
        changeAmount: fromKopeks(computed.changeKopeks),
        preorderCheckout: activePreorderCheckout,
      }),
        { kind: 'pos_sale', onDuplicate: 'return-cached' },
      );

      requestIdRef.current = createOperationId();

      notifications.show({
        color: 'teal',
        title: `Чек №${receipt.saleNum} проведён`,
        message: `Сумма продажи: ${formatMoney(receipt.total)}. Остатки склада обновлены.`,
      });

      // Асинхронные антифрод-уведомления владельцу в Telegram (fire-and-forget)
      if (computed.totalMarkdownKopeks > 0) {
        const receiptPct =
          computed.baseGrossKopeks > 0
            ? (computed.totalMarkdownKopeks / computed.baseGrossKopeks) * 100
            : 0;
        let maxLinePct = 0;
        const alertItems = values.items.map((it) => {
          const qty = Math.max(1, Number(it.qty) || 1);
          const unitBaseK = toKopeks(it.basePrice != null ? it.basePrice : it.price);
          const unitPriceK = toKopeks(it.price);
          const lineBaseK = unitBaseK * qty;
          const lineDiscK = Math.max(
            toKopeks(it.discount),
            Math.max(0, lineBaseK - (unitPriceK * qty - toKopeks(it.discount))),
          );
          const linePct = lineBaseK > 0 ? (lineDiscK / lineBaseK) * 100 : 0;
          if (linePct > maxLinePct) maxLinePct = linePct;
          const finalLineK = Math.max(0, unitPriceK * qty - toKopeks(it.discount));
          return {
            name: it.name,
            qty,
            finalLineRub: fromKopeks(finalLineK),
            lineDiscountRub: fromKopeks(lineDiscK),
          };
        });
        const effectivePct = Math.round(Math.max(receiptPct, maxLinePct) * 10) / 10;
        notifyTelegramHighDiscount({
          storeName: currentStore.name,
          cashierName: staff.fullName,
          receiptNum: receipt.saleNum,
          discountPercent: effectivePct,
          discountAmountRub: fromKopeks(computed.totalMarkdownKopeks),
          finalTotalRub: receipt.total,
          items: alertItems,
        });
      }

      if (
        values.tradeIn.enabled &&
        computed.tradeInKopeks > 0 &&
        !values.tradeIn.alreadyReceivedToStock
      ) {
        notifyTelegramTradeIn({
          storeName: currentStore.name,
          cashierName: staff.fullName,
          receiptNum: receipt.saleNum,
          deviceModel: values.tradeIn.device.trim(),
          imei: values.tradeIn.imei.trim(),
          tradeInAmountRub: fromKopeks(computed.tradeInKopeks),
        });
      }

      const belowCostLines = values.items.filter((it) => {
        if (it.cost == null || it.cost <= 0) return false;
        const qty = Math.max(1, Number(it.qty) || 1);
        const netUnit = (toKopeks(it.price) * qty - toKopeks(it.discount)) / qty;
        return netUnit < toKopeks(it.cost);
      });
      if (
        computed.totalMarkdownKopeks > 0 ||
        belowCostLines.length > 0 ||
        (values.tradeIn.enabled && computed.effectiveTradeInKopeks > 0)
      ) {
        const parts: string[] = [];
        if (computed.totalMarkdownKopeks > 0) {
          parts.push(`скидка ${formatMoney(fromKopeks(computed.totalMarkdownKopeks))}`);
        }
        if (values.tradeIn.enabled && computed.effectiveTradeInKopeks > 0) {
          parts.push(`Trade-In ${formatMoney(fromKopeks(computed.effectiveTradeInKopeks))}`);
        }
        if (belowCostLines.length > 0) {
          parts.push(`ниже закупки: ${belowCostLines.length} поз.`);
        }
        recordStaffAudit({
          actorName: staff.fullName || staff.email,
          actorRole: staff.role,
          category: 'module_config',
          summary: `Чек №${receipt.saleNum} (${formatMoney(receipt.total)}): ${parts.join(', ')}`,
        });
      }

      clearPersistedState(POS_ACTIVE_CART_STORAGE_KEY, 'local');
      setPosCustomFieldValues({});
      setMobileCartOpen(false);
      setCompletedReceipt(receipt);
      if (posCfg.logic.autoPrintAfterSale) {
        void printSalesReceipt80mm([receiptToThermalPrintData(receipt)]).catch(() => undefined);
      }
    } catch (err) {
      if (err instanceof OfflineQueuedOperationError) {
        handleClearReceipt();
        setPosCustomFieldValues({});
        setMobileCartOpen(false);
        notifications.show({
          color: 'orange',
          title: 'Продажа сохранена в офлайн-очередь',
          message: err.message,
        });
        return;
      }
      if (isDuplicateOperationError(err)) {
        requestIdRef.current = createOperationId();
        notifications.show({
          color: 'blue',
          title: 'Чек уже был проведён',
          message: 'Повторное списание заблокировано защитой идемпотентности.',
        });
        return;
      }
      notifications.show({
        color: 'red',
        title: 'Ошибка проведения продажи',
        message: err instanceof Error ? err.message : 'Не удалось сохранить чек',
      });
    }
  };

  const buildSaleLineFromQuickReceived = (
    payload: PosQuickReceivedCartPayload,
  ): SaleLineItemForm => {
    if (payload.unit) {
      const rawImei = /^\d{15}$/.test(payload.unit.imei) ? payload.unit.imei : '';
      const unitPrice =
        payload.unit.price != null && payload.unit.price > 0
          ? payload.unit.price
          : payload.retailPrice;
      return {
        lineId: generateUuid(),
        kind: 'product',
        isCustom: false,
        productId: payload.productId,
        unitId: payload.unit.id,
        name: payload.catalogItem.name,
        imei: rawImei,
        serialNo: !rawImei ? payload.unit.serialNo || payload.unit.imei : '',
        trackSerial: true,
        maxQty: 1,
        qty: 1,
        basePrice: unitPrice,
        price: unitPrice,
        discount: 0,
        discountMode: 'rub',
        discountInput: 0,
        comment: '',
        cost: canViewCostPrice ? (payload.unit.cost ?? payload.cost ?? null) : null,
      };
    }

    const basePriceVal =
      payload.catalogItem.price > 0 ? payload.catalogItem.price : payload.retailPrice;
    return {
      lineId: generateUuid(),
      kind: 'product',
      isCustom: false,
      productId: payload.productId,
      unitId: null,
      name: payload.catalogItem.name,
      imei: '',
      serialNo: '',
      trackSerial: false,
      maxQty: Math.max(payload.qty, payload.catalogItem.availableQty),
      qty: payload.qty,
      basePrice: basePriceVal,
      price: payload.retailPrice,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: '',
      cost: canViewCostPrice ? (payload.cost ?? payload.catalogItem.cost ?? null) : null,
    };
  };

  const syncPosCatalogCache = (freshCatalog: CatalogItem[]) => {
    if (!currentStore?.id || !currentStore?.cashWh) return;
    queryClient.setQueryData(
      ['posCatalog', currentStore.id, currentStore.cashWh, canViewCostPrice],
      freshCatalog,
    );
  };

  const handleQuickReceivedAddToCart = (payload: PosQuickReceivedCartPayload) => {
    syncPosCatalogCache(payload.freshCatalog);
    setQuickReceiveOpen(false);
    setQuickReceiveSeed(null);
    setSearchQuery('');

    if (payload.unit) {
      addUnitToReceipt(payload.catalogItem, payload.unit);
    } else {
      append(buildSaleLineFromQuickReceived(payload));
    }

    const codeHint = payload.imei || payload.serialNo;
    notifications.show({
      color: 'teal',
      title: `Принято (${payload.docNum}) и добавлено в чек`,
      message: `${payload.catalogItem.name}${codeHint ? ` · ${codeHint}` : ''}`,
    });

    if (isBelowDesktop) {
      setMobileCartOpen(true);
    }
  };

  const handleQuickReceivedInstantSale = async (
    payload: PosQuickReceivedInstantSalePayload,
  ): Promise<void> => {
    syncPosCatalogCache(payload.freshCatalog);
    const newLine = buildSaleLineFromQuickReceived(payload);
    const prevVals = getValues();
    const nextPhone = payload.customerPhone.trim() || prevVals.customerPhone;
    const nextName = payload.customerName.trim() || prevVals.customerName;

    // Сразу фиксируем оприходованный товар в корзине и закрываем окно приёмки,
    // чтобы даже при сетевом сбое или ошибке заполнения других полей чека исключить повторную приёмку
    append(newLine);
    setValue('paymentMode', payload.paymentMethod, { shouldDirty: true, shouldValidate: true });
    if (nextPhone !== prevVals.customerPhone) {
      setValue('customerPhone', nextPhone, { shouldDirty: true, shouldValidate: true });
    }
    if (nextName !== prevVals.customerName) {
      setValue('customerName', nextName, { shouldDirty: true, shouldValidate: true });
    }

    setQuickReceiveOpen(false);
    setQuickReceiveSeed(null);
    setSearchQuery('');
    requestIdRef.current = createOperationId();

    const candidateValues: SaleFormValues = {
      ...prevVals,
      items: [...prevVals.items, newLine],
      paymentMode: payload.paymentMethod,
      customerPhone: nextPhone,
      customerName: nextName,
    };

    const parsed = SaleFormSchema.safeParse(candidateValues);
    if (!parsed.success) {
      const firstIssue =
        parsed.error.issues[0]?.message ||
        'Товар принят и добавлен в чек — проверьте параметры корзины и нажмите «Оформить продажу»';
      if (isBelowDesktop) {
        setMobileCartOpen(true);
      }
      notifications.show({
        color: 'orange',
        title: `Приход ${payload.docNum} проведён · товар в чеке`,
        message: firstIssue,
      });
      void trigger();
      return;
    }

    await onValidSubmit(parsed.data, payload.freshCatalog);
  };

    const onInvalidSubmit = (formErrors: FieldErrors<SaleFormValues>) => {
    const lineIssueMessage = Array.isArray(formErrors.items)
      ? formErrors.items
          .map(
            (ln) =>
              ln?.serialNo?.message ||
              ln?.imei?.message ||
              ln?.qty?.message ||
              ln?.discount?.message ||
              ln?.price?.message ||
              ln?.name?.message,
          )
          .find(Boolean)
      : undefined;

    const firstMessage =
      lineIssueMessage ||
      formErrors.items?.message ||
      formErrors.items?.root?.message ||
      formErrors.customerPhone?.message ||
      formErrors.tradeIn?.device?.message ||
      formErrors.tradeIn?.imei?.message ||
      formErrors.tradeIn?.amount?.message ||
      formErrors.splitCash?.message ||
      formErrors.cashReceived?.message ||
      'Проверьте корректность цен, скидок и суммы оплаты в чеке';

    notifications.show({
      color: 'red',
      title: 'Чек не прошёл проверку',
      message: String(firstMessage),
    });
  };

  const handleClearReceipt = () => {
    clearPersistedState(POS_ACTIVE_CART_STORAGE_KEY, 'local');
    reset(INITIAL_FORM_VALUES);
    setActivePreorderCheckout(null);
    setEditingItemIndex(null);
    setClientOpen(false);
    setTradeInOpen(false);
    requestIdRef.current = createOperationId();
  };

  const handleStartNewReceipt = () => {
    setCompletedReceipt(null);
    handleClearReceipt();
    if (!isTouchDevice) {
      window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 30);
    }
  };

  const submitForm = () => {
    if (createSaleMutation.isPending || completedReceipt) return;
    void handleSubmit((vals) => onValidSubmit(vals), onInvalidSubmit)();
  };

  const handleParkCurrentCart = () => {
    if (createSaleMutation.isPending || completedReceipt) return;
    const currentValues = getValues();
    if (currentValues.items.length === 0) return;

    const parked = parkCart(currentValues, activePreorderCheckout);
    if (!parked) return;

    handleClearReceipt();
    notifications.show({
      color: 'blue',
      title: 'Чек отложен',
      message: `${parked.label} • ${formatMoney(parked.totalSum)}`,
    });
    if (!isTouchDevice) {
      window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 25);
    }
  };

  const handleRestoreParkedCart = (cartId: string, openMobileDrawer = false) => {
    if (createSaleMutation.isPending) return;
    const currentValues = getValues();
    const { restored, autoParked } = restoreParkedCart(
      cartId,
      currentValues.items.length > 0 ? currentValues : null,
      activePreorderCheckout,
    );
    if (!restored) return;

    const restoredForm = sanitizeHydratedPosFormValues(parkedCartToFormValues(restored), canViewCostPrice);
    reset(restoredForm);
    setActivePreorderCheckout(restored.preorderCheckout ?? null);
    setEditingItemIndex(null);
    setClientOpen(
      Boolean(
        restoredForm.customerName.trim() || extractPhone10(restoredForm.customerPhone).length > 0,
      ),
    );
    setTradeInOpen(
      Boolean(
        restoredForm.tradeIn.enabled &&
          (restoredForm.tradeIn.amount > 0 || restoredForm.tradeIn.device.trim()),
      ),
    );
    requestIdRef.current = generateUuid();

    if (openMobileDrawer && isBelowDesktop) {
      setMobileCartOpen(true);
    }

    notifications.show({
      color: 'teal',
      title: autoParked ? 'Чек переключён' : 'Отложенный чек восстановлен',
      message: autoParked
        ? `Открыт «${restored.label}» • предыдущий чек отложен как «${autoParked.label}»`
        : `${restored.label} • ${formatMoney(restored.totalSum)}`,
    });
  };

  const hasBlockingModalOpen = () =>
    editingItemIndex !== null ||
    customItemModalOpen ||
    tradeInCalcOpen ||
    imeiPickerItem !== null ||
    quickReceiveOpen ||
    serialPromptState !== null ||
    completedReceipt !== null ||
    Boolean(typeof document !== 'undefined' && document.querySelector('.mantine-Modal-content'));

  useHotkeys(
    [
      [
        'F2',
        (event) => {
          if (hasBlockingModalOpen()) return;
          event.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        },
      ],
      [
        'F4',
        (event) => {
          if (hasBlockingModalOpen()) return;
          event.preventDefault();
          if (
            getValues('items').length === 0 ||
            createSaleMutation.isPending ||
            !currentStore?.cashWh ||
            (requireShift && !currentShift)
          ) {
            return;
          }
          const liveTotals = calculateReceiptTotals(getValues());
          if (getValues('paymentMode') === 'split' && !liveTotals.isSplitBalanced) {
            return;
          }
          submitForm();
        },
      ],
      [
        'F8',
        (event) => {
          if (hasBlockingModalOpen()) return;
          event.preventDefault();
          if (getValues('items').length > 0) {
            handleParkCurrentCart();
          }
        },
      ],
      [
        'Escape',
        (event) => {
          if (editingItemIndex !== null) {
            event.preventDefault();
            setEditingItemIndex(null);
            return;
          }
          if (customItemModalOpen) {
            event.preventDefault();
            setCustomItemModalOpen(false);
            return;
          }
          if (tradeInCalcOpen) {
            event.preventDefault();
            setTradeInCalcOpen(false);
            return;
          }
          if (imeiPickerItem) {
            event.preventDefault();
            setImeiPickerItem(null);
            return;
          }
          if (completedReceipt) {
            event.preventDefault();
            handleStartNewReceipt();
            return;
          }
          if (hasBlockingModalOpen()) {
            return;
          }
          if (mobileCartOpen) {
            event.preventDefault();
            setMobileCartOpen(false);
            return;
          }
          if (
            typeof document !== 'undefined' &&
            document.activeElement === searchInputRef.current &&
            searchQuery.length > 0
          ) {
            event.preventDefault();
            setSearchQuery('');
            return;
          }
          if (searchQuery.length > 0) {
            event.preventDefault();
            setSearchQuery('');
          }
        },
      ],
    ],
    [],
  );

  const editingLine: SaleLineItemForm | null =
    editingItemIndex !== null ? (watchedItems[editingItemIndex] ?? null) : null;

  const editingCatalogItem: CatalogItem | null = useMemo(() => {
    if (!editingLine || editingLine.isCustom) return null;
    if (editingLine.kind === 'product' && editingLine.productId) {
      return catalogItems.find((c) => c.productId === editingLine.productId) ?? null;
    }
    return (
      catalogItems.find(
        (c) => c.kind === 'service' && c.name.trim() === editingLine.name.trim(),
      ) ?? null
    );
  }, [editingLine, catalogItems]);

  const occupiedOtherUnitIds = useMemo(() => {
    const ids = new Set<string>();
    watchedItems.forEach((it, idx) => {
      if (idx !== editingItemIndex && it.unitId) {
        ids.add(it.unitId);
      }
    });
    return ids;
  }, [watchedItems, editingItemIndex]);

  const isSplitBlocked = watchedPaymentMode === 'split' && !totals.isSplitBalanced;
  const isCheckoutDisabled =
    fields.length === 0 ||
    isSplitBlocked ||
    !currentStore ||
    !currentStore.cashWh ||
    (requireShift && !currentShift);

  const hasCustomerFilled =
    extractPhone10(watchedPhone).length > 0 || watchedCustomerName.trim().length > 0;

  const renderParkedCartsStrip = (openDrawerOnRestore = false) => {
    if (parkedCarts.length === 0) return null;
    return (
      <Box className="pos-parked-strip">
        <div className="pos-parked-scroll">
          <Group gap={6} wrap="nowrap" align="center">
            <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
              <Clock size={12} color="#64748B" />
              <Text size="11px" fw={600} c="dimmed">
                Отложены:
              </Text>
            </Group>
            {parkedCarts.map((cart) => (
              <div
                key={cart.id}
                role="button"
                tabIndex={0}
                className="pos-parked-chip"
                title={`Восстановить «${cart.label}» (${cart.items.length} поз.)`}
                onClick={() => handleRestoreParkedCart(cart.id, openDrawerOnRestore)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleRestoreParkedCart(cart.id, openDrawerOnRestore);
                  }
                }}
              >
                <Text component="span" size="11px" fw={600}>
                  {cart.label}
                </Text>
                <Text component="span" size="11px" c="dimmed">
                  •
                </Text>
                <Text component="span" size="11px" fw={700} c="blue.7" className="tabular-nums">
                  {formatMoney(cart.totalSum)}
                </Text>
                <ActionIcon
                  type="button"
                  size={18}
                  radius="xl"
                  variant="subtle"
                  color="gray"
                  aria-label={`Удалить отложенный чек ${cart.label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    removeParkedCart(cart.id);
                  }}
                >
                  <X size={11} />
                </ActionIcon>
              </div>
            ))}
          </Group>
        </div>
      </Box>
    );
  };

  const renderReceiptContent = (inDrawer: boolean) => (
    <form
      onSubmit={handleSubmit((vals) => onValidSubmit(vals), onInvalidSubmit)}
      className="pos-receipt-form"
    >
      {/* 0. Горизонтальная панель отложенных чеков над шапкой чека */}
      {renderParkedCartsStrip(false)}

      {/* 1. Шапка чека (flex-shrink: 0) */}
      <Box className="pos-receipt-header">
        <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <ShoppingBag size={18} color="#2563EB" />
            <Text fw={700} size="md" lineClamp={1}>
              Чек
            </Text>
            <Badge size="sm" variant="light" color="blue" className="tabular-nums">
              {totalItemCount} поз.
            </Badge>
          </Group>

          <Group gap={4} wrap="nowrap">
            {pendingSiteOrders.length > 0 && (
              <Tooltip label="Интернет-заказы с сайта (в резерве)">
                <Button
                  type="button"
                  variant="light"
                  color="indigo"
                  size="compact-xs"
                  leftSection={<Globe size={13} />}
                  onClick={() => setSiteOrdersOpen(true)}
                >
                  Сайт ({pendingSiteOrders.length})
                </Button>
              </Tooltip>
            )}
            {posCfg.toggles.showArbitraryItemBtn && (
            <Tooltip
              multiline
              w={240}
              withArrow
              label="Произвольная позиция: добавить разовую услугу или товар сразу в чек без карточки склада"
            >
              <ActionIcon
                type="button"
                variant="light"
                color="grape"
                size="sm"
                aria-label="Произвольная позиция — добавить разовую услугу или свой товар в чек"
                onClick={() => setCustomItemModalOpen(true)}
              >
                <Plus size={14} />
              </ActionIcon>
            </Tooltip>
            )}

            {!inDrawer && !isTraineeMode && (
              <Tooltip label="Открыть экран покупателя (/customer-display)">
                <ActionIcon
                  type="button"
                  variant="light"
                  color="gray"
                  size="sm"
                  aria-label="Открыть экран покупателя"
                  onClick={() => {
                    window.open('/customer-display', 'icase-customer-display', 'noopener,noreferrer');
                  }}
                >
                  <Monitor size={14} />
                </ActionIcon>
              </Tooltip>
            )}

            <Button
              type="button"
              variant="light"
              color="blue"
              size="compact-xs"
              disabled={fields.length === 0 || createSaleMutation.isPending}
              leftSection={<PauseCircle size={13} />}
              aria-label="Отложить чек"
              onClick={handleParkCurrentCart}
            >
              <Group gap={4} wrap="nowrap">
                <span>Отложить</span>
                {!inDrawer && (
                  <Box component="span" visibleFrom="md">
                    <Kbd size="xs">F8</Kbd>
                  </Box>
                )}
              </Group>
            </Button>

            {fields.length > 0 && (
              <Button
                type="button"
                variant="subtle"
                color="red"
                size="compact-xs"
                disabled={createSaleMutation.isPending}
                onClick={handleClearReceipt}
              >
                Очистить
              </Button>
            )}
            {inDrawer && (
              <ActionIcon
                type="button"
                variant="subtle"
                color="gray"
                size="md"
                aria-label="Закрыть шторку чека"
                onClick={() => setMobileCartOpen(false)}
              >
                <X size={18} />
              </ActionIcon>
            )}
          </Group>
        </Group>
      </Box>

      {/* 1.5. Закреплённые услуги быстрого доступа в 1 касание над корзиной (компактные чипсы в 1–2 ряда без съедания высоты чека) */}
      {posCfg.toggles.showQuickServices && (effectivePinnedQuickServices.length > 0 || canManageServices) && (
        <Box
          px="xs"
          py={6}
          data-testid="pos-pinned-services-bar"
          style={{
            borderBottom: '1px solid #E2E8F0',
            backgroundColor: '#F8FAFC',
            flexShrink: 0,
            maxHeight: 68,
            overflowY: 'auto',
          }}
        >
          <Group gap={6} wrap="wrap" align="center">
            {effectivePinnedQuickServices.map((svc) => {
              const inCartCount =
                cartQtyMaps.byService.get(svc.name.trim().toLowerCase()) ?? 0;
              const priceLabel = svc.price === 0 ? '0 ₽' : formatMoney(svc.price);
              return (
                <Tooltip key={svc.id} label={`${svc.name} · ${priceLabel}`} openDelay={350} withArrow>
                  <Button
                    type="button"
                    size="compact-xs"
                    h={24}
                    px={8}
                    radius="xl"
                    variant={inCartCount > 0 ? 'filled' : 'default'}
                    color={inCartCount > 0 ? 'blue' : 'gray'}
                    leftSection={<Wrench size={11} />}
                    styles={{
                      root: { maxWidth: '100%', flexShrink: 0 },
                      section: { marginInlineEnd: 4 },
                      label: {
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        overflow: 'hidden',
                      },
                    }}
                    onClick={() =>
                      handleAddQuickCrossSellService({
                        name: svc.name,
                        price: svc.price,
                      })
                    }
                  >
                    <Text
                      component="span"
                      size="11px"
                      fw={500}
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {svc.name}
                    </Text>
                    <Text
                      component="span"
                      size="11px"
                      fw={700}
                      className="tabular-nums"
                      style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                    >
                      · {priceLabel}
                      {inCartCount > 0 ? ` ×${inCartCount}` : ''}
                    </Text>
                  </Button>
                </Tooltip>
              );
            })}
            {canManageServices && !isTraineeMode && (
              <Button
                type="button"
                size="compact-xs"
                h={24}
                px={8}
                radius="xl"
                variant="subtle"
                color="blue"
                leftSection={<Plus size={12} />}
                onClick={() => setServiceManagerOpen(true)}
              >
                Своя услуга
              </Button>
            )}
          </Group>
        </Box>
      )}

      {/* 2. Независимо прокручиваемый список позиций чека (flex: 1, minHeight: 0, overflowY: auto) */}
      <div className="pos-receipt-items">
        {fields.length === 0 ? (
          <Stack align="center" justify="center" gap={6} py="xl" mih={140}>
            <ShoppingBag size={28} color="#94A3B8" />
            <Text size="sm" c="dimmed" ta="center">
              Чек пуст — выберите товар или услугу
            </Text>
            <Text size="xs" c="dimmed" visibleFrom="md">
              Быстрый фокус в поиск: <Kbd size="xs">F2</Kbd>
            </Text>
          </Stack>
        ) : (
          <Stack gap={8}>
            {fields.map((field, index) => {
              const liveItem = watchedItems[index] ?? field;
              const safeQty = Math.max(1, Number(liveItem.qty) || 1);
              const basePriceVal =
                liveItem.basePrice != null ? liveItem.basePrice : liveItem.price;
              const origGross = toKopeks(basePriceVal) * safeQty;
              const lineGross = toKopeks(liveItem.price) * safeQty;
              const discKopeks = toKopeks(liveItem.discount);
              const lineNet = Math.max(0, lineGross - discKopeks);
              const isPriceModified = toKopeks(liveItem.price) !== toKopeks(basePriceVal);
              const hasDiscount = discKopeks > 0;
              const showCrossedOriginal = (isPriceModified || hasDiscount) && origGross !== lineNet;
              const commentText = (liveItem.comment ?? '').trim();
              const itemErrors = errors.items?.[index];

              return (
                <Paper
                  key={field.id}
                  p="xs"
                  style={{
                    backgroundColor: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                  }}
                >
                  <Stack gap={6}>
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
                      <Box
                        style={{ minWidth: 0, flex: 1, cursor: 'pointer' }}
                        onClick={() => setEditingItemIndex(index)}
                      >
                        <Group gap={5} wrap="wrap" align="center">
                          <Text size="xs" fw={600} lineClamp={2} lh={1.25}>
                            {liveItem.name}
                          </Text>
                          {liveItem.isCustom && (
                            <Badge
                              size="xs"
                              radius="sm"
                              variant="light"
                              color={liveItem.customKind === 'goods' ? 'indigo' : 'grape'}
                            >
                              {liveItem.customKind === 'goods' ? 'Свой товар' : 'Услуга'}
                            </Badge>
                          )}
                          {isPriceModified && (
                            <Badge size="xs" radius="sm" variant="light" color="orange">
                              Изм. цена
                            </Badge>
                          )}
                          {hasDiscount && (
                            <Badge
                              size="xs"
                              radius="sm"
                              variant="light"
                              color="teal"
                              className="tabular-nums"
                            >
                              {liveItem.discountMode === 'percent' &&
                              (liveItem.discountInput ?? 0) > 0
                                ? `−${liveItem.discountInput}%`
                                : `−${formatMoney(liveItem.discount)}`}
                            </Badge>
                          )}
                        </Group>
                        {(liveItem.imei || liveItem.serialNo) && (
                          <Group gap={4} mt={2} wrap="nowrap" align="center">
                            <Text
                              size="11px"
                              c={!liveItem.unitId ? 'blue.7' : 'dimmed'}
                              className="mono-imei"
                              style={!liveItem.unitId ? { cursor: 'pointer' } : undefined}
                              title={
                                !liveItem.unitId
                                  ? 'Нажмите, чтобы изменить введённый IMEI / S/N'
                                  : undefined
                              }
                              onClick={
                                !liveItem.unitId
                                  ? (e) => {
                                      e.stopPropagation();
                                      setSerialPromptState({ kind: 'edit-line', lineIndex: index });
                                    }
                                  : undefined
                              }
                            >
                              {liveItem.imei ? `IMEI: ${liveItem.imei}` : liveItem.serialNo ? `SN: ${liveItem.serialNo}` : ''}
                            </Text>
                          </Group>
                        )}
                        {liveItem.kind === 'product' && !liveItem.imei && !liveItem.serialNo && (
                          <Box mt={4} onClick={(e) => e.stopPropagation()}>
                            <Tooltip label="Указать IMEI / S/N" withArrow>
                              <Button
                                type="button"
                                size="compact-xs"
                                variant="light"
                                color="blue"
                                radius="sm"
                                h={22}
                                px={7}
                                leftSection={<Barcode size={12} />}
                                aria-label="Указать IMEI / S/N"
                                onClick={() =>
                                  setSerialPromptState({ kind: 'edit-line', lineIndex: index })
                                }
                              >
                                + S/N
                              </Button>
                            </Tooltip>
                          </Box>
                        )}
                        {commentText && (
                          <Text size="11px" c="dimmed" mt={2} lineClamp={2}>
                            {commentText}
                          </Text>
                        )}
                      </Box>

                      <Group gap={2} wrap="nowrap">
                        <Tooltip label="Редактировать позицию">
                          <ActionIcon
                            variant="subtle"
                            color="blue"
                            size="sm"
                            aria-label="Редактировать позицию"
                            onClick={() => setEditingItemIndex(index)}
                          >
                            <Pencil size={14} />
                          </ActionIcon>
                        </Tooltip>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          size="sm"
                          aria-label="Удалить позицию"
                          onClick={() => remove(index)}
                        >
                          <Trash2 size={14} />
                        </ActionIcon>
                      </Group>
                    </Group>

                    <Group justify="space-between" align="flex-end" wrap="nowrap" gap="xs">
                      <Group gap={4} wrap="nowrap">
                        <ActionIcon
                          variant="default"
                          size={inDrawer ? 34 : 28}
                          radius="sm"
                          disabled={liveItem.trackSerial}
                          onClick={() => adjustItemQty(index, -1)}
                          aria-label="Уменьшить количество"
                        >
                          <Minus size={13} />
                        </ActionIcon>
                        <Text size="xs" fw={700} w={26} ta="center" className="tabular-nums">
                          {liveItem.qty}
                        </Text>
                        <ActionIcon
                          variant="default"
                          size={inDrawer ? 34 : 28}
                          radius="sm"
                          disabled={liveItem.trackSerial || liveItem.qty >= liveItem.maxQty}
                          onClick={() => adjustItemQty(index, 1)}
                          aria-label="Увеличить количество"
                        >
                          <Plus size={13} />
                        </ActionIcon>
                      </Group>

                      <Controller
                        control={control}
                        name={`items.${index}.discount`}
                        render={({ field: discField }) => (
                          <NumberInput
                            size="xs"
                            w={104}
                            placeholder="Скидка ₽"
                            aria-label="Скидка на позицию"
                            thousandSeparator=" "
                            allowNegative={false}
                            min={0}
                            max={fromKopeks(lineGross)}
                            decimalScale={2}
                            hideControls
                            rightSection={
                              <Text size="10px" c="dimmed">
                                −₽
                              </Text>
                            }
                            value={discField.value ?? 0}
                            onChange={(val) => {
                              const nextDisc = Number(val) || 0;
                              discField.onChange(nextDisc);
                              setValue(`items.${index}.discountMode`, 'rub');
                              setValue(`items.${index}.discountInput`, nextDisc);
                            }}
                            error={Boolean(itemErrors?.discount)}
                          />
                        )}
                      />

                      <Box
                        ta="right"
                        miw={78}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setEditingItemIndex(index)}
                      >
                        <Group gap={5} justify="flex-end" align="baseline" wrap="wrap">
                          {showCrossedOriginal && (
                            <Text
                              size="10px"
                              c="dimmed"
                              td="line-through"
                              className="tabular-nums"
                            >
                              {formatMoney(fromKopeks(origGross))}
                            </Text>
                          )}
                          <Text size="xs" fw={700} className="tabular-nums">
                            {formatMoney(fromKopeks(lineNet))}
                          </Text>
                        </Group>
                        {safeQty > 1 && (
                          <Text size="10px" c="dimmed" className="tabular-nums">
                            по {formatMoney(liveItem.price)}
                          </Text>
                        )}
                      </Box>
                    </Group>

                    {(itemErrors?.discount?.message ||
                      itemErrors?.price?.message ||
                      itemErrors?.imei?.message ||
                      itemErrors?.qty?.message) && (
                      <Text size="11px" c="red">
                        {itemErrors?.discount?.message ||
                          itemErrors?.price?.message ||
                          itemErrors?.imei?.message ||
                          itemErrors?.qty?.message}
                      </Text>
                    )}

                    {enablePosQuickCrossSell && (
                      <CrossSellChips
                        deviceLine={liveItem}
                        cartItems={watchedItems}
                        catalogItems={crossSellCatalogPool}
                        onSelectSuggestion={stableHandleSelectCrossSellSuggestion}
                      />
                    )}
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        )}
      </div>

      {/* 2.5. Компактная полоса быстрых допродаж над подвалом оплаты (если в корзине нет основных устройств со встроенными чипсами) */}
      {enablePosQuickCrossSell && !watchedItems.some((it) => isPrimaryDeviceForCrossSell(it)) && (
        <CartCrossSellBar
          cartItems={watchedItems}
          catalogItems={crossSellCatalogPool}
          onAddCatalogAccessory={stableHandleCatalogItemClick}
          onAddQuickService={stableHandleAddQuickCrossSellService}
          quickServices={quickServicePresets}
        />
      )}

      {/* 3. Намертво закреплённый подвал чека (flex-shrink: 0, border-top: 1px solid #E2E8F0) */}
      <div className="pos-receipt-footer">
        <Stack gap={8}>
          <div className="pos-receipt-footer-options">
            <Stack gap={8}>
              {/* Компактные сворачиваемые кнопки: Клиент и Trade-In */}
              <SimpleGrid cols={posCfg.toggles.showTradeInOffset ? 2 : 1} spacing={6}>
                <Button
                  type="button"
                  size="compact-sm"
                  variant={hasCustomerFilled || clientOpen ? 'light' : 'default'}
                  color={customerLookupQuery.data ? 'teal' : 'blue'}
                  justify="space-between"
                  fullWidth
                  leftSection={
                    customerLookupQuery.data ? <UserCheck size={14} /> : <User size={14} />
                  }
                  rightSection={clientOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  onClick={() => setClientOpen((prev) => !prev)}
                >
                  <Text size="xs" fw={600} lineClamp={1}>
                    {customerLookupQuery.data
                      ? customerLookupQuery.data.name || 'Найден'
                      : watchedCustomerName.trim() || 'Клиент'}
                  </Text>
                </Button>

                {posCfg.toggles.showTradeInOffset && (
                <Group gap={4} wrap="nowrap">
                  <Button
                    type="button"
                    size="compact-sm"
                    variant={watchedTradeIn.enabled ? 'light' : 'default'}
                    color={totals.tradeInKopeks > 0 ? 'teal' : 'blue'}
                    justify="space-between"
                    style={{ flex: 1, minWidth: 0 }}
                    leftSection={<ArrowRightLeft size={14} />}
                    rightSection={
                      watchedTradeIn.enabled && tradeInOpen ? (
                        <ChevronUp size={13} />
                      ) : (
                        <ChevronDown size={13} />
                      )
                    }
                    onClick={() => {
                      if (!watchedTradeIn.enabled) {
                        setValue('tradeIn.enabled', true, { shouldValidate: true });
                        setTradeInOpen(true);
                      } else {
                        setTradeInOpen((prev) => !prev);
                      }
                    }}
                  >
                    <Text size="xs" fw={600} lineClamp={1} className="tabular-nums">
                      {totals.tradeInKopeks > 0
                        ? `−${formatMoney(fromKopeks(totals.tradeInKopeks))}`
                        : 'Trade-In'}
                    </Text>
                  </Button>
                  <Tooltip label="Калькулятор выкупа Trade-In и договор А4">
                    <ActionIcon
                      type="button"
                      size={28}
                      variant="light"
                      color="blue"
                      aria-label="Открыть калькулятор Trade-In"
                      onClick={() => setTradeInCalcOpen(true)}
                    >
                      <Calculator size={14} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
                )}
              </SimpleGrid>

              {/* Сворачиваемый блок Клиента */}
              <Collapse in={clientOpen}>
                <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                  <Stack gap={6}>
                    {(customerLookupQuery.data || activeClientDiscountPct > 0) && (
                      <Group justify="space-between" wrap="wrap" gap={4}>
                        <Group gap={4} wrap="wrap">
                          {customerLookupQuery.data && (
                            <Badge
                              size="xs"
                              color="teal"
                              variant="light"
                              leftSection={<UserCheck size={11} />}
                            >
                              Клиент найден в базе
                            </Badge>
                          )}
                          {activeClientDiscountPct > 0 && (
                            <Badge
                              size="xs"
                              color="grape"
                              variant="light"
                              className="tabular-nums"
                              data-testid="pos-client-discount-badge"
                            >
                              Скидка клиента: −{activeClientDiscountPct}%
                            </Badge>
                          )}
                        </Group>
                        {activeClientDiscountPct > 0 && fields.length > 0 && (
                          <Button
                            type="button"
                            size="compact-xs"
                            variant="light"
                            color="grape"
                            data-testid="pos-apply-client-discount-btn"
                            onClick={handleApplyClientDiscountToCart}
                          >
                            Применить −{activeClientDiscountPct}% к чеку
                          </Button>
                        )}
                      </Group>
                    )}
                    <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                      <Controller
                        control={control}
                        name="customerPhone"
                        render={({ field }) => (
                          <MaskedTextInput
                            size="xs"
                            placeholder="+7 (000) 000-00-00"
                            maskPattern="+{7} (000) 000-00-00"
                            normalizeLeadingEight
                            value={field.value}
                            onChange={(masked) => field.onChange(masked)}
                            error={errors.customerPhone?.message}
                          />
                        )}
                      />
                      <TextInput
                        size="xs"
                        placeholder="Имя покупателя"
                        {...register('customerName')}
                      />
                    </SimpleGrid>
                    {posCfg.toggles.showCustomFields && posCfg.customFields.length > 0 && (
                      <DynamicCustomFields
                        fields={posCfg.customFields}
                        values={posCustomFieldValues}
                        onChange={setPosCustomFieldValues}
                        title="Дополнительные поля чека"
                      />
                    )}
                  </Stack>
                </Paper>
              </Collapse>

              {/* Сворачиваемый блок Trade-In */}
              <Collapse in={posCfg.toggles.showTradeInOffset && watchedTradeIn.enabled && tradeInOpen}>
                <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                  <Stack gap="xs">
                    <Group justify="space-between" align="center" wrap="wrap" gap={4}>
                      <Group gap={6} align="center" wrap="wrap">
                        <Text size="xs" fw={600}>
                          Зачёт устройства по Trade-In
                        </Text>
                        {watchedTradeIn.alreadyReceivedToStock && (
                          <Badge size="xs" color="teal" variant="light">
                            Принято на склад Б/У
                          </Badge>
                        )}
                      </Group>
                      <Group gap={4} wrap="nowrap">
                        <Button
                          type="button"
                          variant="light"
                          color="blue"
                          size="compact-xs"
                          leftSection={<Calculator size={12} />}
                          onClick={() => setTradeInCalcOpen(true)}
                        >
                          Калькулятор Trade-In
                        </Button>
                        <Button
                          type="button"
                          variant="subtle"
                          color="red"
                          size="compact-xs"
                          onClick={() => {
                            setValue('tradeIn.enabled', false, { shouldValidate: true });
                            setValue('tradeIn.device', '');
                            setValue('tradeIn.imei', '');
                            setValue('tradeIn.amount', 0);
                            setValue('tradeIn.alreadyReceivedToStock', false);
                            setTradeInOpen(false);
                          }}
                        >
                          Убрать зачёт
                        </Button>
                      </Group>
                    </Group>

                    <TextInput
                      size="xs"
                      label="Модель сдаваемого устройства"
                      placeholder="Например: iPhone 13 128GB"
                      {...register('tradeIn.device')}
                      error={errors.tradeIn?.device?.message}
                    />
                    <SimpleGrid cols={2} spacing="xs">
                      <TextInput
                        size="xs"
                        label="IMEI / S/N"
                        placeholder="356789012345678"
                        className="mono-imei tabular-nums"
                        {...register('tradeIn.imei')}
                        error={errors.tradeIn?.imei?.message}
                      />
                      <Controller
                        control={control}
                        name="tradeIn.amount"
                        render={({ field }) => (
                          <NumberInput
                            size="xs"
                            label="Сумма оценки (₽)"
                            placeholder="0"
                            thousandSeparator=" "
                            allowNegative={false}
                            min={0}
                            decimalScale={2}
                            hideControls
                            value={field.value ?? 0}
                            onChange={(val) => field.onChange(Number(val) || 0)}
                            error={errors.tradeIn?.amount?.message}
                          />
                        )}
                      />
                    </SimpleGrid>
                  </Stack>
                </Paper>
              </Collapse>

              {/* Выбор способа оплаты */}
              <Stack gap={6}>
                <SegmentedControl
                  fullWidth
                  size="xs"
                  radius="md"
                  color="blue"
                  value={watchedPaymentMode}
                  onChange={handlePaymentModeChange}
                  data={[
                    {
                      value: 'cash',
                      label: <CenterLabel icon={<Wallet size={13} />} text="Нал" />,
                    },
                    {
                      value: 'card',
                      label: <CenterLabel icon={<CreditCard size={13} />} text="Карта" />,
                    },
                    {
                      value: 'sbp',
                      label: <CenterLabel icon={<QrCode size={13} />} text="СБП" />,
                    },
                    { value: 'split', label: 'Сплит' },
                  ]}
                />

                {watchedPaymentMode === 'cash' && totals.totalKopeks > 0 && (
                  <Group grow align="flex-start" gap="xs">
                    <Controller
                      control={control}
                      name="cashReceived"
                      render={({ field }) => (
                        <NumberInput
                          size="xs"
                          label="Получено наличными (₽)"
                          placeholder={String(fromKopeks(totals.totalKopeks))}
                          thousandSeparator=" "
                          allowNegative={false}
                          min={0}
                          decimalScale={2}
                          hideControls
                          value={field.value}
                          onChange={(val) => field.onChange(val)}
                          error={errors.cashReceived?.message}
                        />
                      )}
                    />
                    <Box pt={20}>
                      <Paper
                        p={6}
                        style={{
                          backgroundColor: totals.changeKopeks > 0 ? '#ECFDF5' : '#F8FAFC',
                        }}
                      >
                        <Text size="10px" c="dimmed" lh={1.1}>
                          Сдача клиенту
                        </Text>
                        <Text
                          size="sm"
                          fw={700}
                          c={totals.changeKopeks > 0 ? 'teal.7' : 'dark'}
                          className="tabular-nums"
                        >
                          {formatMoney(fromKopeks(totals.changeKopeks))}
                        </Text>
                      </Paper>
                    </Box>
                  </Group>
                )}

                {watchedPaymentMode === 'split' && (
                  <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                    <Stack gap={6}>
                      <SimpleGrid cols={3} spacing={6}>
                        <Controller
                          control={control}
                          name="splitCash"
                          render={({ field }) => (
                            <MoneyInput
                              size="xs"
                              label="Наличные"
                              hideControls
                              value={field.value}
                              onChange={(num) => field.onChange(num)}
                            />
                          )}
                        />
                        <Controller
                          control={control}
                          name="splitCard"
                          render={({ field }) => (
                            <MoneyInput
                              size="xs"
                              label="Карта"
                              hideControls
                              value={field.value}
                              onChange={(num) => field.onChange(num)}
                            />
                          )}
                        />
                        <Controller
                          control={control}
                          name="splitSbp"
                          render={({ field }) => (
                            <MoneyInput
                              size="xs"
                              label="СБП"
                              hideControls
                              value={field.value}
                              onChange={(num) => field.onChange(num)}
                            />
                          )}
                        />
                      </SimpleGrid>

                      {!totals.isSplitBalanced && totals.splitDiffKopeks !== 0 && (
                        <Group gap={4} wrap="wrap">
                          <Text size="11px" c="dimmed">
                            Записать остаток на:
                          </Text>
                          {(
                            [
                              { key: 'splitCash', label: 'Наличные', cur: watchedSplitCash },
                              { key: 'splitCard', label: 'Карту', cur: watchedSplitCard },
                              { key: 'splitSbp', label: 'СБП', cur: watchedSplitSbp },
                            ] as const
                          ).map((btn) => (
                            <Button
                              key={btn.key}
                              type="button"
                              size="compact-xs"
                              variant="light"
                              color="blue"
                              h={20}
                              px={6}
                              data-testid={`pos-split-balance-${btn.key}`}
                              onClick={() => {
                                const nextKopeks = Math.max(
                                  0,
                                  toKopeks(Number(btn.cur) || 0) + totals.splitDiffKopeks,
                                );
                                setValue(btn.key, fromKopeks(nextKopeks), {
                                  shouldDirty: true,
                                  shouldValidate: true,
                                });
                              }}
                            >
                              {btn.label}
                            </Button>
                          ))}
                        </Group>
                      )}

                      <Group justify="space-between">
                        <Text size="11px" c="dimmed">
                          Распределено: {formatMoney(fromKopeks(totals.splitSumKopeks))}
                        </Text>
                        {totals.isSplitBalanced ? (
                          <Badge size="xs" color="teal" variant="light">
                            Сумма совпадает
                          </Badge>
                        ) : (
                          <Text size="11px" fw={600} c="red" className="tabular-nums">
                            {totals.splitDiffKopeks > 0
                              ? `Осталось: ${formatMoney(fromKopeks(totals.splitDiffKopeks))}`
                              : `Переплата: ${formatMoney(fromKopeks(Math.abs(totals.splitDiffKopeks)))}`}
                          </Text>
                        )}
                      </Group>
                    </Stack>
                  </Paper>
                )}
              </Stack>
            </Stack>
          </div>

          {/* Баннер зачёта предоплаты по предзаказу */}
          {activePreorderCheckout && (
            <Paper
              p={8}
              style={{
                backgroundColor: '#F0FDFA',
                border: '1px solid #99F6E4',
              }}
            >
              <Group justify="space-between" align="center" wrap="nowrap" gap={6}>
                <Box style={{ minWidth: 0 }}>
                  <Text size="xs" fw={700} c="teal.9" lineClamp={1}>
                    Выдача предзаказа №{activePreorderCheckout.preorderNum}
                  </Text>
                  <Text size="11px" c="teal.8" className="tabular-nums">
                    {activePreorderCheckout.depositPaid > 0
                      ? `Зачтена предоплата: −${formatMoney(activePreorderCheckout.depositPaid)}`
                      : 'Без предварительного аванса'}
                  </Text>
                </Box>
                <Tooltip label="Отвязать предзаказ от чека">
                  <ActionIcon
                    type="button"
                    size="xs"
                    variant="subtle"
                    color="teal"
                    aria-label="Отвязать предзаказ"
                    onClick={() => {
                      setActivePreorderCheckout(null);
                      setValue('prepaidDeposit', 0, { shouldValidate: true });
                    }}
                  >
                    <X size={13} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            </Paper>
          )}

          {/* Итоги и кнопка «Пробить чек» — всегда намертво внизу */}
          <Stack gap={3}>
            {(totals.totalMarkdownKopeks > 0 ||
              totals.tradeInKopeks > 0 ||
              totals.prepaidDepositKopeks > 0) && (
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Без вычетов
                  {totals.totalMarkdownKopeks > 0
                    ? ` · скидка −${formatMoney(fromKopeks(totals.totalMarkdownKopeks))}`
                    : ''}
                  {totals.tradeInKopeks > 0
                    ? ` · Trade-In −${formatMoney(fromKopeks(totals.tradeInKopeks))}`
                    : ''}
                  {totals.prepaidDepositKopeks > 0
                    ? ` · предоплата −${formatMoney(fromKopeks(totals.prepaidDepositKopeks))}`
                    : ''}
                </Text>
                <Text size="xs" c="dimmed" className="tabular-nums">
                  {formatMoney(fromKopeks(Math.max(totals.baseGrossKopeks, totals.grossKopeks)))}
                </Text>
              </Group>
            )}

            {watchedTradeIn.enabled && totals.tradeInKopeks > 0 && (
              <Group
                justify="space-between"
                align="center"
                wrap="nowrap"
                gap={6}
                data-testid="pos-tradein-summary-row"
              >
                <Text size="xs" fw={600} c="teal.8" lineClamp={1} style={{ minWidth: 0 }}>
                  Зачёт Trade-In ({watchedTradeIn.device.trim() || 'Устройство'}
                  {watchedTradeIn.imei.trim() ? `, IMEI ${watchedTradeIn.imei.trim()}` : ''}):
                </Text>
                <Text
                  size="xs"
                  fw={700}
                  c="teal.8"
                  className="tabular-nums"
                  style={{ flexShrink: 0 }}
                >
                  −{formatMoney(fromKopeks(totals.effectiveTradeInKopeks))}
                </Text>
              </Group>
            )}

            {totals.subtotalKopeks > 0 &&
              totals.tradeInKopeks + totals.prepaidDepositKopeks > totals.subtotalKopeks && (
                <Text size="11px" fw={600} c="orange.8" className="tabular-nums">
                  Зачёт превышает сумму товаров — вычет ограничен суммой чека (
                  {formatMoney(fromKopeks(totals.subtotalKopeks))})
                </Text>
              )}

            <Group justify="space-between" align="baseline">
              <Text size="sm" fw={700}>
                Итого к оплате
              </Text>
              <Text size="xl" fw={800} c="blue.7" className="tabular-nums">
                {formatMoney(fromKopeks(totals.totalKopeks))}
              </Text>
            </Group>
          </Stack>

          {isSplitBlocked && totals.splitBlockHint && (
            <Text
              size="11px"
              fw={600}
              c="red.7"
              ta="center"
              className="tabular-nums"
              data-testid="pos-split-block-hint"
            >
              {totals.splitBlockHint}
            </Text>
          )}

          <Tooltip disabled={online} label="Нет подключения к интернету" withArrow>
            <Box component="span" style={{ display: 'block', width: '100%' }}>
              <Button
                type="submit"
                fullWidth
                size="md"
                mih={46}
                color="teal"
                loading={createSaleMutation.isPending}
                disabled={isCheckoutDisabled || !online}
              >
                <Group gap={6} justify="center" wrap="nowrap">
                  <span>Пробить чек</span>
                  {!inDrawer && (
                    <Box component="span" visibleFrom="md">
                      <Kbd
                        size="xs"
                        style={{
                          backgroundColor: 'rgba(255, 255, 255, 0.92)',
                          color: '#0F172A',
                          borderColor: 'rgba(15, 23, 42, 0.2)',
                        }}
                      >
                        F4
                      </Kbd>
                    </Box>
                  )}
                </Group>
              </Button>
            </Box>
          </Tooltip>
        </Stack>
      </div>
    </form>
  );

  return (
    <>
      <div className="pos-terminal-root">
        {/* ── ЛЕВАЯ КОЛОНКА: Каталог (flex: 1, независимый скролл списка товаров) ── */}
        <div className="pos-catalog-col">
          {/* Верхняя закреплённая часть каталога (flex-shrink: 0) */}
          <div className="pos-catalog-header">
            <Stack gap={8}>
              {!currentStore?.cashWh && (
                <Alert
                  py={6}
                  px="sm"
                  color="orange"
                  variant="light"
                  icon={<AlertCircle size={16} />}
                  title="Не привязан склад кассы"
                >
                  <Text size="xs">
                    Укажите склад кассы (<code>cash_wh</code>) в настройках точки.
                  </Text>
                </Alert>
              )}

              {requireShift && !currentShift && (
                <Alert
                  py={6}
                  px="sm"
                  color="red"
                  variant="light"
                  icon={<AlertCircle size={16} />}
                >
                  <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                    <Text size="xs" fw={600} lineClamp={1}>
                      Кассовая смена на точке «{currentStore?.name}» закрыта
                    </Text>
                    <Button
                      size="compact-xs"
                      color="red"
                      variant="filled"
                      style={{ flexShrink: 0 }}
                      onClick={onRequestOpenShift}
                    >
                      Открыть смену
                    </Button>
                  </Group>
                </Alert>
              )}

              {hasDuplicatePosTab && (
                <Alert
                  color="orange"
                  variant="light"
                  radius="md"
                  py={8}
                  px="sm"
                  data-testid="pos-duplicate-tab-warning"
                >
                  <Text size="xs" fw={600} c="orange.9" lh={1.35}>
                    Внимание: POS-касса одновременно открыта во второй вкладке этого браузера.
                    Закройте дублирующую вкладку, чтобы случайно не пробить чек дважды и не
                    перезаписать корзину.
                  </Text>
                </Alert>
              )}

              {isTraineeMode && (
                <Paper
                  px="xs"
                  py={5}
                  radius="md"
                  withBorder
                  data-testid="pos-trainee-hint-bar"
                  style={{
                    borderColor: '#99F6E4',
                    backgroundColor: '#F0FDFA',
                  }}
                >
                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    <Text size="xs" fw={600} c="teal.9" lh={1.3}>
                      Простой режим «Стажёр»: 1) Отсканируйте IMEI или выберите товар → 2) Выберите оплату в чеке → 3) Пробейте продажу
                    </Text>
                    <Button
                      type="button"
                      size="compact-xs"
                      variant="subtle"
                      color="teal"
                      data-testid="pos-exit-trainee-mode-btn"
                      onClick={() => setTraineeMode(false)}
                    >
                      Полный вид
                    </Button>
                  </Group>
                </Paper>
              )}

              <Group
                gap={6}
                align="center"
                wrap="nowrap"
                data-testid="pos-catalog-top-toolbar"
              >
                <TextInput
                  ref={searchInputRef}
                  className="crm-stock-search-input"
                  style={{ flex: 1, minWidth: 0 }}
                  size="sm"
                  placeholder="Модель, штрихкод или IMEI…"
                  leftSection={<Search size={16} color="#2563EB" />}
                  rightSectionWidth={isBelowDesktop ? (searchQuery ? 32 : 8) : searchQuery ? 84 : 54}
                  styles={{ input: { height: 36, minHeight: 36 } }}
                  rightSection={
                    <Group gap={4} wrap="nowrap">
                      {searchQuery && (
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          size="sm"
                          aria-label="Очистить поиск"
                          onClick={() => {
                            setSearchQuery('');
                            if (!isTouchDevice) {
                              searchInputRef.current?.focus();
                            }
                          }}
                        >
                          <X size={14} />
                        </ActionIcon>
                      )}
                      <Box visibleFrom="md">
                        <Tooltip
                          multiline
                          w={260}
                          withArrow
                          openDelay={250}
                          label="Нажмите F2 или сканируйте штрихкод / IMEI. Если модели нет на точке, поиск предложит принять её сразу в чек."
                        >
                          <Box component="span" style={{ cursor: 'help' }}>
                            <Kbd size="xs">F2</Kbd>
                          </Box>
                        </Tooltip>
                      </Box>
                    </Group>
                  }
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const rawVal = e.currentTarget.value;
                      const candidate = rawVal.trim();
                      e.preventDefault();
                      if (candidate.length >= 6 && !/\s/.test(candidate)) {
                        handlePosBarcodeOrImeiScan(normalizeScannerCode(candidate));
                      } else {
                        setInstantSubmittedPosQuery(rawVal);
                      }
                    }
                  }}
                />

                {canReceiveStock ? (
                  <Tooltip
                    multiline
                    w={275}
                    withArrow
                    openDelay={250}
                    label="Оприходовать новый или Б/У товар на склад точки по IMEI и сразу добавить в текущий чек"
                  >
                    <Button
                      type="button"
                      variant="light"
                      color="teal"
                      size="sm"
                      h={36}
                      px={{ base: 9, sm: 12 }}
                      style={{ flexShrink: 0 }}
                      data-testid="pos-open-quick-receive-btn"
                      leftSection={<PackagePlus size={15} />}
                      onClick={() =>
                        openPosQuickReceive({
                          searchQuery: searchQuery.trim() || undefined,
                        })
                      }
                    >
                      <Box component="span" visibleFrom="sm">
                        + Приёмка
                      </Box>
                      <Box component="span" hiddenFrom="sm">
                        Приход
                      </Box>
                    </Button>
                  </Tooltip>
                ) : (
                  posCfg.toggles.showArbitraryItemBtn && (
                    <Tooltip
                      multiline
                      w={250}
                      withArrow
                      openDelay={250}
                      label="Пробить разовую услугу или аксессуар сразу в чек без карточки склада"
                    >
                      <Button
                        type="button"
                        variant="light"
                        color="grape"
                        size="sm"
                        h={36}
                        px={{ base: 9, sm: 12 }}
                        style={{ flexShrink: 0 }}
                        data-testid="pos-primary-arbitrary-btn"
                        leftSection={<Plus size={15} />}
                        onClick={() => setCustomItemModalOpen(true)}
                      >
                        <Box component="span" visibleFrom="sm">
                          + Своя позиция
                        </Box>
                        <Box component="span" hiddenFrom="sm">
                          + В чек
                        </Box>
                      </Button>
                    </Tooltip>
                  )
                )}

                <Menu
                  shadow="lg"
                  width={332}
                  radius="md"
                  position="bottom-end"
                  withinPortal
                >
                  <Menu.Target>
                    <Tooltip
                      label="Быстрые операции кассы с подсказками: разовая позиция, предзаказ, обновление витрины"
                      openDelay={300}
                      withArrow
                    >
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        h={36}
                        px={{ base: 8, sm: 11 }}
                        style={{ flexShrink: 0 }}
                        data-testid="pos-quick-actions-menu-btn"
                        rightSection={
                          <Group gap={4} wrap="nowrap">
                            {readyPreordersCount > 0 && (
                              <Badge
                                size="xs"
                                color="teal"
                                variant="filled"
                                circle
                                className="tabular-nums"
                              >
                                {readyPreordersCount}
                              </Badge>
                            )}
                            <ChevronDown size={14} color="#64748B" />
                          </Group>
                        }
                      >
                        <Box component="span" visibleFrom="sm">
                          Операции
                        </Box>
                        <Box component="span" hiddenFrom="sm">
                          Ещё
                        </Box>
                      </Button>
                    </Tooltip>
                  </Menu.Target>

                  <Menu.Dropdown data-testid="pos-quick-actions-dropdown">
                    {(posCfg.toggles.showArbitraryItemBtn || posCfg.toggles.showPreorderBtn) && (
                      <>
                        <Menu.Label>Оформление без остатка на витрине</Menu.Label>

                        {posCfg.toggles.showArbitraryItemBtn && (
                          <Menu.Item
                            leftSection={<Plus size={16} color="#9333EA" />}
                            data-testid="pos-menu-arbitrary-item"
                            onClick={() => setCustomItemModalOpen(true)}
                          >
                            <Text size="xs" fw={600} c="dark">
                              Разовая услуга или свой товар
                            </Text>
                            <Text size="11px" c="dimmed" lh={1.3} mt={1}>
                              Поклейка, чистка, доставка или мелочь сразу в чек без склада
                            </Text>
                          </Menu.Item>
                        )}

                        {posCfg.toggles.showPreorderBtn && (
                          <Menu.Item
                            leftSection={<CalendarCheck size={16} color="#2563EB" />}
                            rightSection={
                              readyPreordersCount > 0 ? (
                                <Badge
                                  size="xs"
                                  color="teal"
                                  variant="light"
                                  className="tabular-nums"
                                >
                                  Готово: {readyPreordersCount}
                                </Badge>
                              ) : undefined
                            }
                            data-testid="pos-menu-preorder"
                            onClick={() =>
                              openQuickPreorderModal({
                                query: searchQuery.trim() || undefined,
                              })
                            }
                          >
                            <Text size="xs" fw={600} c="dark">
                              Оформить предзаказ клиенту
                            </Text>
                            <Text size="11px" c="dimmed" lh={1.3} mt={1}>
                              Забронировать модель под заказ и принять предоплату
                            </Text>
                          </Menu.Item>
                        )}

                        {readyPreordersCount > 0 && onNavigateToPreorders && (
                          <Menu.Item
                            leftSection={<PackageOpen size={16} color="#0D9488" />}
                            data-testid="pos-menu-ready-preorders"
                            onClick={() => onNavigateToPreorders()}
                          >
                            <Text size="xs" fw={600} c="teal.8" className="tabular-nums">
                              Выдать готовые предзаказы ({readyPreordersCount})
                            </Text>
                            <Text size="11px" c="dimmed" lh={1.3} mt={1}>
                              Открыть список приехавших заказов, ожидающих клиента
                            </Text>
                          </Menu.Item>
                        )}

                        <Menu.Divider />
                      </>
                    )}

                    <Menu.Label>Витрина и рабочее место</Menu.Label>

                    <Menu.Item
                      leftSection={<RefreshCw size={16} color="#475569" />}
                      data-testid="pos-menu-refresh-catalog"
                      onClick={() => void stockQuery.refetch()}
                    >
                      <Text size="xs" fw={600} c="dark">
                        Обновить остатки и цены точки
                      </Text>
                      <Text size="11px" c="dimmed" lh={1.3} mt={1}>
                        Подтянуть свежие поступления и переоценку со склада
                      </Text>
                    </Menu.Item>

                    {canManageServices && !isTraineeMode && (
                      <Menu.Item
                        leftSection={<Wrench size={16} color="#2563EB" />}
                        data-testid="pos-menu-manage-services"
                        onClick={() => setServiceManagerOpen(true)}
                      >
                        <Text size="xs" fw={600} c="dark">
                          Настроить быстрые услуги над чеком
                        </Text>
                        <Text size="11px" c="dimmed" lh={1.3} mt={1}>
                          Цены и кнопки услуг кассы (стекло, плёнка, перенос данных)
                        </Text>
                      </Menu.Item>
                    )}

                    {!isBelowDesktop && !isTraineeMode && (
                      <Menu.Item
                        leftSection={<Monitor size={16} color="#475569" />}
                        data-testid="pos-menu-customer-display"
                        onClick={() => {
                          window.open(
                            '/customer-display',
                            'icase-customer-display',
                            'noopener,noreferrer',
                          );
                        }}
                      >
                        <Text size="xs" fw={600} c="dark">
                          Открыть экран покупателя
                        </Text>
                        <Text size="11px" c="dimmed" lh={1.3} mt={1}>
                          Вывести состав чека и сумму оплаты на второй монитор
                        </Text>
                      </Menu.Item>
                    )}
                  </Menu.Dropdown>
                </Menu>

                <SectionSettingsButton section="pos" staff={staff} />
              </Group>

              {correctedSearchQuery && (
                <Text size="xs" c="dimmed" lh={1.2}>
                  Показаны результаты для «{correctedSearchQuery}»
                </Text>
              )}

              {parkedCarts.length > 0 && (
                <Box hiddenFrom="md" mx={-12}>
                  {renderParkedCartsStrip(true)}
                </Box>
              )}

              <Group
                justify="space-between"
                align="center"
                wrap={isMobile ? 'wrap' : 'nowrap'}
                gap="xs"
                data-testid="pos-catalog-filter-toolbar"
              >
                <Box
                  className="pos-filter-scroll"
                  style={{ flex: isMobile ? '1 1 100%' : '1 1 0%', minWidth: 0 }}
                >
                  <SegmentedControl
                    size="sm"
                    radius="md"
                    color="blue"
                    styles={{ root: { height: 36 } }}
                    value={quickFilter}
                    onChange={(val) => setQuickFilter(val as QuickFilterValue)}
                    data={[
                      { label: 'Все', value: 'all' },
                      { label: 'Новые', value: 'new' },
                      { label: 'Б/У', value: 'used' },
                      { label: 'Аксессуары', value: 'accessories' },
                      { label: 'Услуги', value: 'services' },
                    ]}
                  />
                </Box>

                <Group gap="xs" align="center" wrap="nowrap" style={{ flexShrink: 0 }}>
                  {canManageServices && !isTraineeMode && (
                    <Button
                      type="button"
                      size="sm"
                      h={36}
                      variant="light"
                      color="blue"
                      style={{ flexShrink: 0 }}
                      leftSection={<Plus size={15} />}
                      onClick={() => setServiceManagerOpen(true)}
                    >
                      Своя услуга
                    </Button>
                  )}
                  <Tooltip
                    label="Количество карточек моделей в выборке (в пилюлях категорий указано общее число штук на остатке)"
                    openDelay={300}
                    withArrow
                  >
                    <Text
                      size="xs"
                      c="dimmed"
                      className="tabular-nums"
                      visibleFrom="sm"
                      style={{ flexShrink: 0, cursor: 'help' }}
                    >
                      Позиций: <b>{visibleCatalog.length}</b>
                    </Text>
                  </Tooltip>
                </Group>
              </Group>

              {quickFilter !== 'services' && posCategoryOptions.length > 2 && (
                <HorizontalPillBar
                  items={posCategoryOptions}
                  value={selectedCategory}
                  onChange={(val) => setSelectedCategory(val ? String(val) : 'all')}
                  ariaLabel="Категория каталога POS"
                  data-testid="pos-category-pills"
                  pillTestIdPrefix="pos-category-pill"
                />
              )}
            </Stack>
          </div>

          {/* Независимо прокручиваемый список товаров каталога (flex: 1, minHeight: 0, overflowY: auto, pb=96 на < md) */}
          <div className="pos-catalog-scroll" onScroll={handleCatalogScroll}>
            {stockQuery.isError && (
              <Alert
                mb="sm"
                color="red"
                variant="light"
                icon={<AlertCircle size={18} />}
                title="Ошибка загрузки каталога"
              >
                {stockQuery.error instanceof Error
                  ? stockQuery.error.message
                  : 'Не удалось получить остатки точки'}
              </Alert>
            )}

            {stockQuery.isLoading ? (
              <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="sm">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <Paper key={idx} p="md">
                    <Skeleton height={18} width="78%" mb="sm" />
                    <Skeleton height={14} width="45%" mb="md" />
                    <Group justify="space-between">
                      <Skeleton height={20} width={75} />
                      <Skeleton height={22} width={90} />
                    </Group>
                  </Paper>
                ))}
              </SimpleGrid>
            ) : visibleCatalog.length === 0 && outOfStockSearchMatches.length === 0 ? (
              <Paper
                p="xl"
                radius="md"
                withBorder
                style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
              >
                <Stack align="center" gap="xs" py="md">
                  <PackageOpen size={36} color="#94A3B8" />
                  <Text fw={600} size="sm" ta="center">
                    {searchQuery
                      ? `По запросу «${searchQuery}» ничего не найдено`
                      : 'В выбранной категории нет товаров в наличии на текущей точке'}
                  </Text>
                  <Group gap="xs" wrap="wrap" justify="center">
                    {(searchQuery || quickFilter !== 'all') && (
                      <Button
                        size="xs"
                        variant="light"
                        onClick={() => {
                          setSearchQuery('');
                          setQuickFilter('all');
                          if (!isTouchDevice) {
                            searchInputRef.current?.focus();
                          }
                        }}
                      >
                        Сбросить фильтры
                      </Button>
                    )}
                    {canReceiveStock && (
                      <Button
                        size="xs"
                        variant="filled"
                        color="teal"
                        data-testid="pos-empty-quick-receive-btn"
                        leftSection={<PackagePlus size={14} />}
                        onClick={() =>
                          openPosQuickReceive({
                            searchQuery: searchQuery.trim() || undefined,
                          })
                        }
                      >
                        {searchQuery.trim()
                          ? `Принять и продать «${searchQuery.trim()}»`
                          : 'Принять товар на склад и продать'}
                      </Button>
                    )}
                    {posCfg.toggles.showPreorderBtn &&
                      (searchQuery.trim() ? (
                        <Button
                          size="xs"
                          variant="light"
                          color="blue"
                          leftSection={<CalendarCheck size={14} />}
                          onClick={() =>
                            openQuickPreorderModal({
                              query: searchQuery.trim(),
                            })
                          }
                        >
                          Оформить предзаказ на «{searchQuery.trim()}»
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          variant="filled"
                          color="blue"
                          leftSection={<CalendarCheck size={14} />}
                          onClick={() => openQuickPreorderModal()}
                        >
                          Оформить предзаказ
                        </Button>
                      ))}
                    {posCfg.toggles.showArbitraryItemBtn && (
                      <Button
                        size="xs"
                        variant="light"
                        color="grape"
                        leftSection={<Plus size={14} />}
                        onClick={() => setCustomItemModalOpen(true)}
                      >
                        Добавить произвольную позицию
                      </Button>
                    )}
                  </Group>
                </Stack>
              </Paper>
            ) : (
              <>
              {visibleCatalog.length > 0 && (
              <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="xs">
                {renderedCatalog.map((item) => {
                  const freeUnitsCount =
                    item.units.length > 0
                      ? item.units.filter((u) => !selectedUnitIds.has(u.id)).length
                      : item.availableQty;

                  const inCartQty =
                    item.kind === 'product'
                      ? cartQtyMaps.byProduct.get(item.productId ?? '') ?? 0
                      : cartQtyMaps.byService.get(item.name.trim().toLowerCase()) ?? 0;

                  const remainingDisplay =
                    item.units.length > 0
                      ? freeUnitsCount
                      : Math.max(0, item.availableQty - inCartQty);

                  return (
                    <Paper
                      key={item.key}
                      p="sm"
                      className="pos-catalog-card"
                      data-in-cart={inCartQty > 0 ? 'true' : 'false'}
                      data-zero-stock={remainingDisplay <= 0 && item.kind === 'product' ? 'true' : 'false'}
                      onClick={() => handleCatalogItemClick(item)}
                    >
                      <Stack gap={6} justify="space-between" h="100%">
                        <Box>
                          <Group
                            justify="space-between"
                            align="flex-start"
                            gap={6}
                            mb={3}
                            wrap="nowrap"
                          >
                            <Group gap={5} wrap="wrap" style={{ minWidth: 0 }}>
                              <Badge
                                size="xs"
                                radius="sm"
                                variant="light"
                                color={
                                  item.conditionLabel === 'Б/У'
                                    ? 'orange'
                                    : item.conditionLabel === 'Услуга'
                                      ? 'grape'
                                      : 'blue'
                                }
                              >
                                {item.conditionLabel}
                              </Badge>
                              {item.batteryHealth != null && (
                                <Badge
                                  size="xs"
                                  radius="sm"
                                  color={item.batteryHealth >= 85 ? 'teal' : 'yellow'}
                                  variant="light"
                                  leftSection={<BatteryCharging size={10} />}
                                  className="tabular-nums"
                                >
                                  {item.batteryHealth}% АКБ
                                </Badge>
                              )}
                              {inCartQty > 0 && (
                                <Badge
                                  size="xs"
                                  radius="sm"
                                  variant="filled"
                                  color="blue"
                                  className="tabular-nums"
                                >
                                  В чеке: {inCartQty}
                                </Badge>
                              )}
                              {(() => {
                                const cardRes = findReservationForCatalogOrUnit({
                                  productId: item.productId,
                                  unitIds: item.units.map((u) => u.id),
                                  map: reservationsMap,
                                });
                                const hasDbReserved = item.units.some((u) => u.status === 'reserved');
                                if (!cardRes && !hasDbReserved) return null;
                                const tip = cardRes
                                  ? `Резерв: ${cardRes.customerName}${cardRes.customerPhone ? ` (${cardRes.customerPhone})` : ''}`
                                  : 'Товар зарезервирован';
                                const lbl = cardRes
                                  ? formatReserveUntilBadge(cardRes.expiresAt)
                                  : 'В резерве';
                                return (
                                  <Tooltip label={tip} withArrow>
                                    <Badge size="xs" radius="sm" variant="filled" color="yellow" c="dark">
                                      {lbl}
                                    </Badge>
                                  </Tooltip>
                                );
                              })()}
                            </Group>

                            {item.kind === 'product' && (
                              <Text
                                size="11px"
                                c="dimmed"
                                fw={600}
                                className="tabular-nums"
                                style={{ flexShrink: 0 }}
                              >
                                {remainingDisplay} шт.
                              </Text>
                            )}
                          </Group>

                          <Text fw={600} size="sm" lineClamp={2} lh={1.3}>
                            {item.name}
                          </Text>

                          {item.units.length === 1 && item.units[0].imei && (
                            <Text
                              size="11px"
                              c="dimmed"
                              className="mono-imei"
                              mt={2}
                              visibleFrom="sm"
                            >
                              IMEI: {item.units[0].imei}
                            </Text>
                          )}
                          {item.units.length > 1 && (
                            <Text size="11px" c="blue" fw={500} mt={2}>
                              Выбрать из {item.units.length} IMEI →
                            </Text>
                          )}
                        </Box>

                        <Group justify="space-between" align="center" pt={2} wrap="nowrap" gap={6}>
                          {item.kind === 'product' && remainingDisplay <= 0 ? (
                            <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                              {canReceiveStock && (
                                <Button
                                  type="button"
                                  size="compact-xs"
                                  variant="light"
                                  color="teal"
                                  data-testid="pos-card-quick-receive-btn"
                                  leftSection={<PackagePlus size={12} />}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openPosQuickReceive({ catalogItem: item });
                                  }}
                                >
                                  Принять
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="compact-xs"
                                variant={canReceiveStock ? 'subtle' : 'light'}
                                color="indigo"
                                leftSection={!canReceiveStock ? <CalendarCheck size={12} /> : undefined}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openQuickPreorderModal({
                                    model: {
                                      productId: item.productId,
                                      name: item.name,
                                      memory: item.memory,
                                      color: item.color,
                                      price: item.price > 0 ? item.price : undefined,
                                    },
                                    price: item.price > 0 ? item.price : undefined,
                                  });
                                }}
                              >
                                {canReceiveStock ? 'ПЗ' : 'Предзаказ'}
                              </Button>
                            </Group>
                          ) : (
                            <Text size="11px" c="dimmed" lineClamp={1} maw="55%">
                              {item.categoryName}
                            </Text>
                          )}
                          <Text
                            fw={700}
                            size="md"
                            c={item.kind === 'product' && remainingDisplay <= 0 ? 'dimmed' : 'blue.7'}
                            className="tabular-nums"
                            style={{ flexShrink: 0 }}
                          >
                            {item.price > 0 ? formatMoney(item.price) : 'Под заказ'}
                          </Text>
                        </Group>
                      </Stack>
                    </Paper>
                  );
                })}
              </SimpleGrid>
              )}
              {visibleCatalog.length > renderedCatalog.length && (
                <Group justify="center" mt="sm" mb="xs">
                  <Button
                    type="button"
                    size="xs"
                    variant="light"
                    color="blue"
                    onClick={() =>
                      setRenderedCatalogLimit((prev) =>
                        Math.min(visibleCatalog.length, prev + POS_CATALOG_PAGE_STEP),
                      )
                    }
                  >
                    Показать ещё ({renderedCatalog.length} из {visibleCatalog.length})
                  </Button>
                </Group>
              )}

              {outOfStockSearchMatches.length > 0 && (
                <Paper
                  p="md"
                  mt={visibleCatalog.length > 0 ? 'sm' : 0}
                  radius="md"
                  withBorder
                  data-testid="pos-search-out-of-stock-panel"
                  style={{
                    borderColor: '#99F6E4',
                    background: 'linear-gradient(180deg, #F0FDFA 0%, #FFFFFF 100%)',
                  }}
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Group gap="xs" align="center" wrap="nowrap">
                        <PackagePlus size={18} color="#0D9488" style={{ flexShrink: 0 }} />
                        <Box>
                          <Group gap={6} align="center" wrap="wrap">
                            <Text size="sm" fw={700} c="#0F172A">
                              Найдено в каталоге (нет на остатке точки)
                            </Text>
                            <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                              {outOfStockSearchMatches.length} мод.
                            </Badge>
                          </Group>
                          <Text size="11px" c="dimmed">
                            Выберите карточку, чтобы мгновенно оприходовать экземпляр на точку и сразу добавить в чек
                          </Text>
                        </Box>
                      </Group>

                      {canReceiveStock && searchQuery.trim() && (
                        <Button
                          type="button"
                          size="xs"
                          variant="subtle"
                          color="teal"
                          leftSection={<Plus size={13} />}
                          onClick={() =>
                            openPosQuickReceive({
                              searchQuery: searchQuery.trim(),
                            })
                          }
                        >
                          Новая модель «{searchQuery.trim()}»
                        </Button>
                      )}
                    </Group>

                    <Stack gap={6}>
                      {outOfStockSearchMatches.map((item) => (
                        <Paper
                          key={`oos-${item.key}`}
                          px="sm"
                          py={8}
                          radius="md"
                          withBorder
                          data-testid={`pos-search-oos-item-${item.productId ?? item.key}`}
                          style={{
                            borderColor: '#E2E8F0',
                            backgroundColor: '#FFFFFF',
                            cursor: canReceiveStock ? 'pointer' : 'default',
                          }}
                          onClick={() => {
                            if (canReceiveStock) {
                              openPosQuickReceive({ catalogItem: item });
                            }
                          }}
                        >
                          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                            <Box style={{ minWidth: 0, flex: '1 1 220px' }}>
                              <Group gap={6} align="center" wrap="wrap">
                                <Badge
                                  size="xs"
                                  variant="light"
                                  color={item.conditionLabel === 'Б/У' ? 'orange' : 'blue'}
                                >
                                  {item.conditionLabel}
                                </Badge>
                                <Text size="sm" fw={600} lineClamp={1}>
                                  {item.name}
                                </Text>
                              </Group>
                              <Text size="11px" c="dimmed" className="tabular-nums">
                                {item.categoryName || 'Каталог'} · Нет в наличии (0 шт.)
                                {item.price > 0 ? ` · Цена в базе: ${formatMoney(item.price)}` : ''}
                              </Text>
                            </Box>

                            <Group
                              gap={6}
                              wrap="nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {canReceiveStock && (
                                <Button
                                  type="button"
                                  size="xs"
                                  color="teal"
                                  data-testid="pos-card-quick-receive-btn"
                                  leftSection={<PackagePlus size={14} />}
                                  onClick={() => openPosQuickReceive({ catalogItem: item })}
                                >
                                  Принять и в чек
                                </Button>
                              )}
                              {posCfg.toggles.showPreorderBtn && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="default"
                                  color="blue"
                                  leftSection={<CalendarCheck size={13} />}
                                  onClick={() =>
                                    openQuickPreorderModal({
                                      model: {
                                        productId: item.productId,
                                        name: item.name,
                                        memory: item.memory,
                                        color: item.color,
                                        price: item.price > 0 ? item.price : undefined,
                                      },
                                      price: item.price > 0 ? item.price : undefined,
                                    })
                                  }
                                >
                                  Предзаказ
                                </Button>
                              )}
                            </Group>
                          </Group>
                        </Paper>
                      ))}
                    </Stack>
                  </Stack>
                </Paper>
              )}
              </>
            )}
          </div>
        </div>

        {/* ── ПРАВАЯ КОЛОНКА (380–440px / 35% на десктопе >= md): Фиксированный чек ── */}
        <Box visibleFrom="md" className="pos-receipt-col">
          {renderReceiptContent(false)}
        </Box>
      </div>

      {/* ── МОБИЛЬНАЯ ПЛАВАЮЩАЯ ПАНЕЛЬ (< md / < 992px) ── */}
      <Box
        hiddenFrom="md"
        className="pos-mobile-bar"
        style={{ cursor: fields.length > 0 ? 'pointer' : 'default' }}
        onClick={() => {
          if (fields.length > 0) setMobileCartOpen(true);
        }}
      >
        <Group justify="space-between" align="center" wrap="nowrap" gap="sm">
          <Group
            gap={8}
            wrap="nowrap"
            align="center"
            className={isCartBumping ? 'pos-cart-bump' : undefined}
            style={{ minWidth: 0 }}
          >
            <Badge
              size="lg"
              radius="md"
              color={totalItemCount > 0 ? 'blue' : 'gray'}
              variant={totalItemCount > 0 ? 'light' : 'outline'}
              className="tabular-nums"
              style={{ flexShrink: 0 }}
            >
              {totalItemCount} поз.
            </Badge>
            <Text
              size="lg"
              fw={800}
              c={totalItemCount > 0 ? 'dark.9' : 'dimmed'}
              className="tabular-nums"
              lineClamp={1}
            >
              {formatMoney(fromKopeks(totals.totalKopeks))}
            </Text>
          </Group>

          <Button
            color="blue"
            size="md"
            mih={46}
            px="md"
            radius="md"
            disabled={fields.length === 0}
            rightSection={fields.length > 0 ? <ArrowRight size={16} /> : undefined}
            style={{ flexShrink: 0 }}
            onClick={(e) => {
              e.stopPropagation();
              if (fields.length > 0) setMobileCartOpen(true);
            }}
          >
            {fields.length > 0 ? 'Оплата' : 'Добавьте товар'}
          </Button>
        </Group>
      </Box>

      {/* ── ВЫДВИЖНАЯ ШТОРКА ЧЕКА (< md, size="92dvh", единый state) ── */}
      <SafeDrawer
        opened={mobileCartOpen}
        onClose={() => setMobileCartOpen(false)}
        position="bottom"
        size="92dvh"
        hiddenFrom="md"
        withCloseButton={false}
        styles={{
          content: {
            display: 'flex',
            flexDirection: 'column',
            borderTopLeftRadius: 16,
            borderTopRightRadius: 16,
            overflow: 'hidden',
          },
          body: {
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            height: '100%',
            minHeight: 0,
            padding: 0,
            overflow: 'hidden',
          },
        }}
      >
        {renderReceiptContent(true)}
      </SafeDrawer>

      <SafeModal
        closeOnClickOutside={false}
        opened={Boolean(reservedWarningState)}
        onClose={() => setReservedWarningState(null)}
        fullScreen={Boolean(isBelowDesktop)}
        size="md"
        radius="md"
        title={
          <Text fw={700} size="md" c="yellow.9">
            Товар находится в резерве
          </Text>
        }
      >
        {reservedWarningState && (
          <Stack gap="md">
            <Paper
              p="sm"
              radius="md"
              withBorder
              style={{ borderColor: '#FDE68A', backgroundColor: '#FEFCE8' }}
            >
              <Stack gap={4}>
                <Text size="sm" fw={700}>
                  {reservedWarningState.item.name}
                </Text>
                {reservedWarningState.unit && (
                  <Text size="xs" c="dimmed" className="mono-imei">
                    IMEI / S/N: {reservedWarningState.unit.imei || reservedWarningState.unit.serialNo || '—'}
                  </Text>
                )}
                {reservedWarningState.reservation ? (
                  <>
                    <Text size="sm" mt={4}>
                      Клиент: <b>{reservedWarningState.reservation.customerName}</b>
                      {reservedWarningState.reservation.customerPhone
                        ? ` (${reservedWarningState.reservation.customerPhone})`
                        : ''}
                    </Text>
                    <Badge color="yellow" variant="filled" c="dark" size="sm" w="fit-content">
                      {formatReserveUntilBadge(reservedWarningState.reservation.expiresAt)}
                    </Badge>
                    {reservedWarningState.reservation.comment && (
                      <Text size="xs" c="dimmed" mt={2}>
                        Комментарий: {reservedWarningState.reservation.comment}
                      </Text>
                    )}
                  </>
                ) : (
                  <Text size="xs" c="dimmed">
                    Экземпляр помечен в базе данных как зарезервированный.
                  </Text>
                )}
              </Stack>
            </Paper>

            <Box className="crm-modal-sticky-footer">
              <Group justify="flex-end" gap="xs" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  size={isBelowDesktop ? 'md' : 'sm'}
                  onClick={() => setReservedWarningState(null)}
                >
                  Отмена
                </Button>
                <Button
                  type="button"
                  variant="light"
                  color="gray"
                  size={isBelowDesktop ? 'md' : 'sm'}
                  loading={unitStatusMutation.isPending}
                  onClick={async () => {
                    const target = reservedWarningState;
                    removeStockReservation({
                      unitId: target.unit?.id ?? null,
                      productId: target.item.productId,
                    });
                    if (target.unit && target.unit.status === 'reserved') {
                      try {
                        await unitStatusMutation.mutateAsync({
                          unitId: target.unit.id,
                          status: 'in_stock',
                          note: '',
                        });
                      } catch {
                        // ignore offline
                      }
                    }
                    setReservedWarningState(null);
                    notifications.show({
                      color: 'teal',
                      title: 'Резерв снят',
                      message: `Товар «${target.item.name}» снят с резерва.`,
                    });
                  }}
                >
                  Снять резерв
                </Button>
                <Button
                  type="button"
                  color="blue"
                  size={isBelowDesktop ? 'md' : 'sm'}
                  loading={unitStatusMutation.isPending}
                  onClick={async () => {
                    const target = reservedWarningState;
                    removeStockReservation({
                      unitId: target.unit?.id ?? null,
                      productId: target.item.productId,
                    });
                    if (target.unit && target.unit.status === 'reserved') {
                      try {
                        await unitStatusMutation.mutateAsync({
                          unitId: target.unit.id,
                          status: 'in_stock',
                          note: '',
                        });
                      } catch {
                        // ignore offline
                      }
                    }
                    setReservedWarningState(null);
                    if (target.unit) {
                      addUnitToReceipt(target.item, { ...target.unit, status: 'in_stock' }, true);
                    } else if (
                      target.item.kind === 'product' &&
                      posCfg.logic.requireImeiForSerial &&
                      shouldPromptSerialForItem(target.item, serialPromptConfig)
                    ) {
                      setSerialPromptState({ kind: 'add-catalog', item: target.item });
                    } else {
                      appendOrIncrementCatalogLineWithoutSerial(target.item);
                    }
                  }}
                >
                  Всё равно добавить (клиент пришёл)
                </Button>
              </Group>
            </Box>
          </Stack>
        )}
      </SafeModal>

      {canManageServices && !isTraineeMode && (
        <ServicesManagerModal
          opened={serviceManagerOpen}
          onClose={() => setServiceManagerOpen(false)}
          staff={staff}
          defaultPinned
          onSaved={(created) => {
            handleAddQuickCrossSellService({
              name: created.name,
              price: created.price,
            });
          }}
        />
      )}

      <CustomItemModal
        opened={customItemModalOpen}
        onClose={() => setCustomItemModalOpen(false)}
        onAdd={handleAddCustomItem}
      />

      <EditCartItemModal
        opened={editingItemIndex !== null}
        line={editingLine}
        catalogItem={editingCatalogItem}
        occupiedOtherUnitIds={occupiedOtherUnitIds}
        onClose={() => setEditingItemIndex(null)}
        onSave={handleSaveEditedCartItem}
      />

      <ImeiPickerModal
        item={imeiPickerItem}
        selectedUnitIds={selectedUnitIds}
        onSelectUnit={addUnitToReceipt}
        onRequestQuickReceive={
          canReceiveStock
            ? (targetItem, code) =>
                openPosQuickReceive({
                  catalogItem: targetItem,
                  scannedCode: code,
                })
            : undefined
        }
        onClose={() => setImeiPickerItem(null)}
      />

      {canReceiveStock && (
        <PosQuickReceiveModal
          opened={quickReceiveOpen}
          onClose={() => {
            setQuickReceiveOpen(false);
            setQuickReceiveSeed(null);
          }}
          staff={staff}
          currentStore={currentStore}
          currentShift={currentShift}
          requireShift={requireShift}
          onRequestOpenShift={onRequestOpenShift}
          catalogItems={catalogItems}
          existingCartSerials={existingCartSerials}
          existingCartItemsCount={totalItemCount}
          existingCartNetKopeks={totals.totalKopeks}
          isSplitModeActive={watchedPaymentMode === 'split'}
          initialPaymentMode={
            watchedPaymentMode === 'card' || watchedPaymentMode === 'sbp'
              ? watchedPaymentMode
              : 'cash'
          }
          initialCustomerPhone={watchedPhone}
          initialCustomerName={watchedCustomerName}
          seed={quickReceiveSeed}
          onOpenPreorderFallback={openQuickPreorderModal}
          onCompletedAddToCart={handleQuickReceivedAddToCart}
          onCompletedInstantSale={handleQuickReceivedInstantSale}
        />
      )}

      <PosSerialInputModal
        opened={serialPromptState !== null}
        mode={serialPromptState?.kind === 'edit-line' ? 'edit' : 'add'}
        required={isSerialPromptRequired}
        itemName={
          serialPromptState?.kind === 'add-catalog'
            ? serialPromptState.item.name
            : serialPromptState?.kind === 'add-pending'
              ? serialPromptState.pendingItem.name
              : serialPromptState?.kind === 'add-custom'
                ? serialPromptState.customItem.name
                : serialPromptState?.kind === 'edit-line'
                  ? (watchedItems[serialPromptState.lineIndex]?.name ?? 'Товар')
                  : ''
        }
        price={
          serialPromptState?.kind === 'add-catalog'
            ? serialPromptState.item.price
            : serialPromptState?.kind === 'add-pending'
              ? serialPromptState.pendingItem.price
              : serialPromptState?.kind === 'add-custom'
                ? serialPromptState.customItem.price
                : serialPromptState?.kind === 'edit-line'
                  ? (watchedItems[serialPromptState.lineIndex]?.price ?? 0)
                  : 0
        }
        initialSerial={
          serialPromptState?.kind === 'edit-line'
            ? (watchedItems[serialPromptState.lineIndex]?.imei ||
                watchedItems[serialPromptState.lineIndex]?.serialNo ||
                '')
            : ''
        }
        editingLineId={
          serialPromptState?.kind === 'edit-line' &&
          (watchedItems[serialPromptState.lineIndex]?.qty ?? 1) <= 1
            ? (watchedItems[serialPromptState.lineIndex]?.lineId ?? null)
            : null
        }
        existingCartSerials={existingCartSerials}
        onConfirm={handleConfirmPosSerialModal}
        onSkip={handleSkipPosSerialModal}
        onClose={() => setSerialPromptState(null)}
      />

      {tradeInCalcOpen && (
        <CrmErrorBoundary compact sectionTitle="Калькулятор выкупа Trade-In">
          <Suspense fallback={null}>
      <LazyTradeInCalculatorModal
        opened={tradeInCalcOpen}
        onClose={() => setTradeInCalcOpen(false)}
        staff={staff}
        currentStore={currentStore}
        storeName={currentStore?.name || settingsQuery.data?.shopName || 'ТЦ Союз'}
        initialDevice={watchedTradeIn.device}
        initialImei={watchedTradeIn.imei}
        initialAmount={watchedTradeIn.amount}
        initialSellerName={watchedCustomerName}
        initialSellerPhone={watchedPhone}
        onApplyToPos={(applied) => {
          setValue(
            'tradeIn',
            {
              enabled: true,
              device: applied.device,
              imei: applied.imei,
              amount: applied.amount,
              alreadyReceivedToStock: Boolean(applied.alreadyReceivedToStock),
            },
            { shouldDirty: true, shouldValidate: true },
          );
          setTradeInOpen(true);

          if (applied.sellerName && !getValues('customerName').trim()) {
            setValue('customerName', applied.sellerName, { shouldDirty: true });
          }
          if (applied.sellerPhone && !extractPhone10(getValues('customerPhone'))) {
            setValue('customerPhone', applied.sellerPhone, {
              shouldDirty: true,
              shouldValidate: true,
            });
          }

          window.setTimeout(() => {
            void trigger();
          }, 0);
        }}
      />
          </Suspense>
        </CrmErrorBoundary>
      )}

      <SaleSuccessModal
        receipt={completedReceipt}
        receiptFooter={settingsQuery.data?.receiptFooter}
        onNewSale={handleStartNewReceipt}
      />

      <SiteOrdersDrawer
        opened={siteOrdersOpen}
        onClose={() => setSiteOrdersOpen(false)}
        orders={pendingSiteOrders}
      />

      <QuickPreorderModal
        opened={quickPreorderOpen}
        onClose={() => setQuickPreorderOpen(false)}
        currentStore={currentStore}
        currentShift={currentShift}
        requireShift={requireShift}
        onRequestOpenShift={onRequestOpenShift}
        initialModel={preorderSeedModel}
        initialQuery={preorderSeedQuery}
        initialPrice={preorderSeedPrice}
        initialCustomer={
          hasCustomerFilled
            ? {
                name: watchedCustomerName,
                phone: watchedPhone,
              }
            : null
        }
      />
    </>
  );
}

function CenterLabel({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <Group gap={4} justify="center" wrap="nowrap">
      {icon}
      <span>{text}</span>
    </Group>
  );
}
