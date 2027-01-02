import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createOperationId,
  executeIdempotentOperation,
  isDuplicateOperationError,
} from '../../core/api/idempotencyGuard';
import {
  appendCustomFieldsToText,
  useModuleConfig,
  type CustomFieldValuesMap,
} from '../../core/config';
import {
  isExternalImeiDailyLimitReached,
  isValidImeiOrAppleSerial,
  lookupExternalImei,
  type ExternalImeiResult,
} from '../../core/imei';
import { DynamicCustomFields, SafeModal, SafeSelect, SectionSettingsButton } from '../../core/ui';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Collapse,
  Divider,
  Group,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calculator,
  ChevronDown,
  ChevronUp,
  PackagePlus,
  Printer,
  RotateCcw,
  Sparkles,
  User,
} from 'lucide-react';
import { z } from 'zod';
import { useReceiveStock, useStockList } from '../../api/stock';
import type { ReceivingTrackingType, StaffProfile, StorePoint } from '../../api/types';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { useResponsive } from '../../hooks/useResponsive';
import { classifyScannedCode, isValidImeiLuhn } from '../../utils/barcodeClassifier';
import {
  cleanImeiDigits,
  formatMoney,
  fromKopeks,
  generateUuid,
  toKopeks,
} from '../../utils/format';
import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';
import { playScanError, playScanSuccess } from '../../utils/scannerAudio';
import {
  classifyWarehouseZone,
  filterOperationalWarehouses,
  formatOperationalWarehouseLabel,
  useVisibleLocations,
} from '../../hooks/useVisibleLocations';
import { notifyTelegramTradeIn } from '../../services/telegramBotService';
import { tradeInToContractPrintData } from '../../services/printing/presets';
import { printTradeInContractA4 } from '../../services/printing/printEngine';
import { learnDeviceFromReceipt, lookupDeviceByCode } from '../../services/stock/deviceRecognitionDb';
import {
  areColorsEquivalent,
  buildUniqueSelectOptions,
  extractColorFromText,
  extractStorageFromText,
  formatSuggestedTacProductName,
  getOfficialModelSpecs,
  inferReceivingPresetFromName,
  isAccessoryOrSparePartName,
  lookupTacModel,
  preloadGsmaTacDatabase,
  STORAGE_CHIP_OPTIONS,
} from '../../services/stock/tacDatabase';
import { queryServerDeviceLookup, syncServerDeviceHints } from '../../services/stock/serverDeviceLookup';
import { parseUsedComment, UsedConditionChips } from '../../components/stock/UsedConditionChips';
import {
  createInitialInspectionState,
  formatInspectionSummaryForAct,
  getInspectionValidation,
  syncInspectionDefectsIntoComment,
  UsedInspectionChecklist,
  type UsedInspectionState,
} from '../../components/stock/UsedInspectionChecklist';
import {
  loadTradeInChecklistPresets,
  resetTradeInChecklistPresets,
  saveTradeInChecklistPresets,
} from '../../services/tradeInChecklist';

const FALLBACK_TRADEIN_STAFF: StaffProfile = {
  id: 'tradein-local-staff',
  fullName: 'Кассир',
  email: '',
  phone: '',
  role: 'seller',
  pointId: null,
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const TradeInChecklistRowSchema = z.object({
  id: z.string(),
  label: z.string(),
  checked: z.boolean(),
  deductionRub: z.coerce.number().min(0).default(0),
});

const TradeInCalculatorFormSchema = z.object({
  warehouseId: z.string().default(''),
  model: z.string().trim().min(1, 'Укажите модель выкупаемого устройства').max(140),
  storage: z.string().max(40).default(''),
  color: z.string().max(80).default(''),
  imeiOrSerial: z.string().trim().max(64).default(''),
  batteryPercent: z.union([z.number().min(0).max(100), z.literal('')]).default(90),
  usedComment: z.string().max(320).default('Состояние: Отличное • Комплект: Только устройство'),
  basePrice: z.coerce.number().min(0, 'Сумма выкупа не может быть отрицательной').default(0),
  retailPrice: z.union([z.number().min(0), z.literal('')]).default(''),
  checklist: z.array(TradeInChecklistRowSchema),
  customAdjustMode: z.enum(['deduct', 'bonus']).default('deduct'),
  customAdjustAmount: z.coerce.number().min(0).default(0),
  customAdjustComment: z.string().max(160).default(''),
  manualFinalPrice: z.union([z.number().min(0), z.literal('')]).default(''),
  sellerName: z.string().max(140).default(''),
  sellerPhone: z.string().max(40).default(''),
  passportSeriesNumber: z.string().max(80).default(''),
  passportIssuedBy: z.string().max(220).default(''),
});

type TradeInCalculatorFormValues = z.infer<typeof TradeInCalculatorFormSchema>;

export interface AppliedTradeInPayload {
  device: string;
  imei: string;
  amount: number;
  sellerName: string;
  sellerPhone: string;
  alreadyReceivedToStock?: boolean;
  receivedDocNum?: string;
}

export interface TradeInCalculatorModalProps {
  opened: boolean;
  onClose: () => void;
  staff?: StaffProfile;
  currentStore?: StorePoint | null;
  storeName?: string;
  initialDevice?: string;
  initialImei?: string;
  initialAmount?: number;
  initialSellerName?: string;
  initialSellerPhone?: string;
  /** Если передан — в футере отображается кнопка «Оформить обмен (в Склад + зачесть в POS)» */
  onApplyToPos?: (payload: AppliedTradeInPayload) => void;
}

function generateBuyoutContractNumber(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const suffix =
    String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
  return `АВ-${y}${m}${d}-${suffix}`;
}

export function suggestUsedRetailPrice(buybackRub: number): number {
  if (!Number.isFinite(buybackRub) || buybackRub <= 0) return 0;
  return Math.max(1000, Math.ceil((buybackRub * 1.18) / 500) * 500 - 10);
}

function normalizeSerialCode(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

export function TradeInCalculatorModal({
  opened,
  onClose,
  staff,
  currentStore = null,
  storeName = 'iCase',
  initialDevice = '',
  initialImei = '',
  initialAmount = 0,
  initialSellerName = '',
  initialSellerPhone = '',
  onApplyToPos,
}: TradeInCalculatorModalProps) {
  const { isMobile } = useResponsive();
  const { online } = useCrmNetworkStatus();
  const effectiveStaff = staff ?? FALLBACK_TRADEIN_STAFF;
  const { config: moduleConfig } = useModuleConfig();
  const tradeInCfg = moduleConfig.tradeIn;
  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldValuesMap>({});

  const stockQuery = useStockList(effectiveStaff, {
    enabled: Boolean(opened && staff),
  });
  const receiveMutation = useReceiveStock(effectiveStaff);

  const [printingContract, setPrintingContract] = useState(false);
  const [submittingMode, setSubmittingMode] = useState<'stock_only' | 'pos_exchange' | null>(null);
  const [docNumber, setDocNumber] = useState<string>(() => generateBuyoutContractNumber());
  const [deductionsOpened, setDeductionsOpened] = useState(false);
  const [clientOpened, setClientOpened] = useState(false);
  const [retailTouched, setRetailTouched] = useState(false);
  const [autoPrintAct, setAutoPrintAct] = useState(true);
  const [recognizedHint, setRecognizedHint] = useState<string | null>(null);
  const [externalImeiLoading, setExternalImeiLoading] = useState(false);
  const [externalImeiResult, setExternalImeiResult] = useState<ExternalImeiResult | null>(null);

  const [inspectionState, setInspectionState] = useState<UsedInspectionState>(() =>
    createInitialInspectionState(),
  );
  const [showInspectionWarning, setShowInspectionWarning] = useState(false);
  const [inspectionOverride, setInspectionOverride] = useState(false);

  const {
    locations: visibleLocations,
    archivedIdsSet,
    allPointIdsSet,
  } = useVisibleLocations();

  const operationalWarehouses = useMemo(
    () =>
      filterOperationalWarehouses(
        stockQuery.data?.warehouses ?? [],
        visibleLocations,
        archivedIdsSet,
        allPointIdsSet,
      ),
    [stockQuery.data?.warehouses, visibleLocations, archivedIdsSet, allPointIdsSet],
  );

  const warehouseOptions = useMemo(() => {
    const base = buildUniqueSelectOptions(
      operationalWarehouses,
      (w) => w.id,
      (w) => formatOperationalWarehouseLabel(w),
    );
    if (base.length > 0) return base;
    if (currentStore?.cashWh) {
      return [
        {
          value: String(currentStore.cashWh),
          label: `Витрина • ${currentStore.name || storeName}`,
        },
      ];
    }
    return [];
  }, [operationalWarehouses, currentStore, storeName]);

  const warehouseOptionSet = useMemo(
    () => new Set(warehouseOptions.map((o) => o.value)),
    [warehouseOptions],
  );

  const defaultRetailWarehouseId = useMemo(() => {
    if (currentStore?.cashWh && warehouseOptionSet.has(String(currentStore.cashWh))) {
      return String(currentStore.cashWh);
    }
    if (currentStore?.id) {
      const storeRetail = operationalWarehouses.find(
        (w) =>
          String(w.pointId ?? '') === String(currentStore.id) &&
          classifyWarehouseZone(w) === 'retail',
      );
      if (storeRetail) return String(storeRetail.id);
    }
    const anyRetail = operationalWarehouses.find((w) => classifyWarehouseZone(w) === 'retail');
    if (anyRetail) return String(anyRetail.id);
    if (currentStore?.cashWh) return String(currentStore.cashWh);
    return warehouseOptions[0]?.value ?? '';
  }, [currentStore, operationalWarehouses, warehouseOptionSet, warehouseOptions]);

  const buyoutOperationIdRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : generateUuid(),
  );

  useEffect(() => {
    if (!opened) return;
    buyoutOperationIdRef.current =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : generateUuid();
    void preloadGsmaTacDatabase();
    void syncServerDeviceHints();
  }, [opened]);

  const activeCodeSet = useMemo(() => {
    const set = new Set<string>();
    for (const raw of stockQuery.data?.activeImeis ?? []) {
      const norm = normalizeSerialCode(raw);
      if (norm) set.add(norm);
      const digits = cleanImeiDigits(raw);
      if (digits.length === 15) set.add(digits);
    }
    return set;
  }, [stockQuery.data?.activeImeis]);

  const {
    control,
    register,
    watch,
    setValue,
    getValues,
    trigger,
    setError,
    clearErrors,
    reset,
    formState: { errors },
  } = useForm<TradeInCalculatorFormValues>({
    resolver: zodResolver(TradeInCalculatorFormSchema),
    defaultValues: {
      warehouseId: '',
      model: '',
      storage: '',
      color: '',
      imeiOrSerial: '',
      batteryPercent: 90,
      usedComment: 'Состояние: Отличное • Комплект: Только устройство',
      basePrice: 0,
      retailPrice: '',
      checklist: [],
      customAdjustMode: 'deduct',
      customAdjustAmount: 0,
      customAdjustComment: '',
      manualFinalPrice: '',
      sellerName: '',
      sellerPhone: '',
      passportSeriesNumber: '',
      passportIssuedBy: '',
    },
    mode: 'onChange',
  });

  const { fields } = useFieldArray({
    control,
    name: 'checklist',
  });

  useEffect(() => {
    if (!opened) return;
    const presets = loadTradeInChecklistPresets();
    const extractedMem = extractStorageFromText(initialDevice) || '';
    const extractedCol = extractColorFromText(initialDevice) || '';
    setDocNumber(generateBuyoutContractNumber());
    setInspectionState(createInitialInspectionState());
    setShowInspectionWarning(false);
    setInspectionOverride(false);
    setRetailTouched(false);
    setRecognizedHint(null);
    setDeductionsOpened(false);
    setClientOpened(Boolean(initialSellerName.trim() || initialSellerPhone.trim()));

    const seedBuyback = initialAmount > 0 ? initialAmount : 0;
    reset({
      warehouseId: defaultRetailWarehouseId,
      model: initialDevice.trim(),
      storage: extractedMem,
      color: extractedCol,
      imeiOrSerial: initialImei.trim(),
      batteryPercent: 90,
      usedComment: 'Состояние: Отличное • Комплект: Только устройство',
      basePrice: seedBuyback,
      retailPrice: seedBuyback > 0 ? suggestUsedRetailPrice(seedBuyback) : '',
      checklist: presets.map((item) => ({
        id: item.id,
        label: item.label,
        checked: false,
        deductionRub: item.deductionRub,
      })),
      customAdjustMode: 'deduct',
      customAdjustAmount: 0,
      customAdjustComment: '',
      manualFinalPrice: '',
      sellerName: initialSellerName.trim(),
      sellerPhone: initialSellerPhone.trim(),
      passportSeriesNumber: '',
      passportIssuedBy: '',
    });
  }, [
    opened,
    initialDevice,
    initialImei,
    initialAmount,
    initialSellerName,
    initialSellerPhone,
    defaultRetailWarehouseId,
    reset,
  ]);

  useEffect(() => {
    if (!opened) return;
    const curWh = getValues('warehouseId');
    if ((!curWh || !warehouseOptionSet.has(String(curWh))) && defaultRetailWarehouseId) {
      setValue('warehouseId', String(defaultRetailWarehouseId), { shouldValidate: false });
    }
  }, [opened, defaultRetailWarehouseId, warehouseOptionSet, getValues, setValue]);

  const watchedWarehouseId = watch('warehouseId');
  const watchedModel = watch('model');
  const watchedColor = watch('color');
  const watchedStorage = watch('storage');
  const officialModelSpecs = useMemo(() => getOfficialModelSpecs(watchedModel), [watchedModel]);
  const watchedImeiOrSerial = watch('imeiOrSerial');
  const watchedBattery = watch('batteryPercent');
  const watchedUsedComment = watch('usedComment');
  const watchedBasePrice = watch('basePrice');
  const watchedChecklist = watch('checklist');
  const watchedCustomMode = watch('customAdjustMode');
  const watchedCustomAmount = watch('customAdjustAmount');
  const watchedManualFinal = watch('manualFinalPrice');

  const safeWarehouseValue =
    watchedWarehouseId && warehouseOptionSet.has(String(watchedWarehouseId))
      ? String(watchedWarehouseId)
      : defaultRetailWarehouseId && warehouseOptionSet.has(String(defaultRetailWarehouseId))
        ? String(defaultRetailWarehouseId)
        : null;

  const calculation = useMemo(() => {
    const baseK = Math.max(0, toKopeks(Number(watchedBasePrice) || 0));
    let checklistDeductionsK = 0;

    for (const row of watchedChecklist ?? []) {
      if (row.checked) {
        checklistDeductionsK += Math.max(0, toKopeks(Number(row.deductionRub) || 0));
      }
    }

    const customK = Math.max(0, toKopeks(Number(watchedCustomAmount) || 0));
    const totalDeductionsK =
      checklistDeductionsK + (watchedCustomMode === 'deduct' ? customK : 0);
    const bonusK = watchedCustomMode === 'bonus' ? customK : 0;

    const autoFinalK = Math.max(0, baseK - totalDeductionsK + bonusK);
    const hasManualOverride =
      watchedManualFinal !== '' &&
      watchedManualFinal !== null &&
      watchedManualFinal !== undefined &&
      Number.isFinite(Number(watchedManualFinal));
    const effectiveFinalK = hasManualOverride
      ? Math.max(0, toKopeks(Number(watchedManualFinal)))
      : autoFinalK;

    return {
      baseRub: fromKopeks(baseK),
      totalDeductionsRub: fromKopeks(totalDeductionsK),
      bonusRub: fromKopeks(bonusK),
      autoFinalRub: fromKopeks(autoFinalK),
      hasManualOverride,
      finalRub: fromKopeks(effectiveFinalK),
    };
  }, [
    watchedBasePrice,
    watchedChecklist,
    watchedCustomMode,
    watchedCustomAmount,
    watchedManualFinal,
  ]);

  // Автоматическое обновление рекомендуемой розничной цены витрины Б/У, пока кассир не ввёл свою
  useEffect(() => {
    if (!opened || retailTouched) return;
    const nextRetail =
      calculation.finalRub > 0 ? suggestUsedRetailPrice(calculation.finalRub) : '';
    if (getValues('retailPrice') !== nextRetail) {
      setValue('retailPrice', nextRetail, {
        shouldValidate: false,
      });
    }
  }, [opened, retailTouched, calculation.finalRub, getValues, setValue]);

  const runExternalImeiLookup = useCallback(
    async (rawCode: string, options?: { manual?: boolean }) => {
      const stockLogic = moduleConfig.stock.logic;
      if (!stockLogic.externalImeiEnabled) return null;
      const cleanCode =
        cleanImeiDigits(rawCode).length === 15
          ? cleanImeiDigits(rawCode)
          : rawCode.trim().toUpperCase().replace(/[\s-]+/g, '');
      if (!isValidImeiOrAppleSerial(cleanCode)) {
        if (options?.manual) {
          notifications.show({
            color: 'orange',
            title: 'Неверный код для IMEI-API',
            message: 'Введите 15-значный IMEI или серийный номер Apple (10–12 символов).',
          });
        }
        return null;
      }

      setExternalImeiLoading(true);
      try {
        const res = await lookupExternalImei(cleanCode, {
          endpoint: stockLogic.externalImeiEndpoint,
          provider: stockLogic.externalImeiProvider,
          dailyLimit: stockLogic.externalImeiDailyLimit,
        });
        const currentInput = getValues('imeiOrSerial') ?? '';
        const currentNorm =
          cleanImeiDigits(currentInput).length === 15
            ? cleanImeiDigits(currentInput)
            : currentInput.trim().toUpperCase().replace(/[\s-]+/g, '');
        if (currentNorm && currentNorm !== cleanCode) return res;

        setExternalImeiResult(res);
        if (res?.fmiStatus === 'ON') {
          setInspectionState((prev) => ({ ...prev, fmiOff: false }));
          setShowInspectionWarning(true);
        } else if (res?.fmiStatus === 'OFF') {
          setInspectionState((prev) => ({ ...prev, fmiOff: true }));
        }
        if (!res) {
          if (options?.manual) {
            const limitHit = isExternalImeiDailyLimitReached(stockLogic.externalImeiDailyLimit);
            notifications.show({
              color: limitHit ? 'orange' : 'yellow',
              title: limitHit ? 'Достигнут дневной лимит IMEI-API' : 'IMEI-API недоступен',
              message: limitHit
                ? `Исчерпан дневной лимит (${stockLogic.externalImeiDailyLimit} запросов/день). Повторные IMEI продолжают работать из кэша.`
                : 'Не удалось получить данные от внешнего провайдера — используется локальная база TAC.',
            });
          }
          return null;
        }

        const fullModel = formatSuggestedTacProductName({
          brand: res.brand,
          model: res.modelName,
        });
        if (fullModel) {
          setValue('model', fullModel, { shouldValidate: true, shouldDirty: true });
        }
        if (res.storage) {
          setValue('storage', res.storage, { shouldValidate: true, shouldDirty: true });
        }
        if (res.color) {
          setValue('color', res.color, { shouldValidate: true, shouldDirty: true });
        }
        if (res.simType) {
          const prevComment = String(getValues('usedComment') ?? '').trim();
          if (!prevComment.toLowerCase().includes(res.simType.toLowerCase())) {
            setValue(
              'usedComment',
              prevComment ? `${prevComment} | ${res.simType}` : res.simType,
              { shouldDirty: true },
            );
          }
        }
        if (fullModel) {
          setRecognizedHint(
            `${fullModel}${res.simType ? ` · ${res.simType}` : ''} (${res.source === 'cache' ? 'IMEI-кэш' : 'IMEI-API'})`,
          );
        }
        return res;
      } finally {
        setExternalImeiLoading(false);
      }
    },
    [getValues, moduleConfig.stock.logic, setValue],
  );

  const tryRecognizeDeviceCode = useCallback(
    (rawInput: string) => {
      setExternalImeiResult(null);
      const trimmed = rawInput.trim();
      if (!trimmed) {
        setRecognizedHint(null);
        return;
      }

      const products = stockQuery.data?.products ?? [];
      const categories = stockQuery.data?.categories ?? [];
      const classified = classifyScannedCode(trimmed);

      if (classified.type === 'ean' || classified.type === 'mpn') {
        const found = lookupDeviceByCode(classified.value, products, categories);
        if (found) {
          setValue('model', found.modelName, { shouldValidate: true, shouldDirty: true });
          if (found.storage) {
            setValue('storage', found.storage, { shouldValidate: true, shouldDirty: true });
          }
          if (found.color) {
            setValue('color', found.color, { shouldValidate: true, shouldDirty: true });
          }
          setRecognizedHint(`Распознан код коробки: ${found.modelName}`);
          playScanSuccess();
        }
        return;
      }

      if (classified.type === 'imei' && classified.luhnValid) {
        const digits = classified.value;
        if (activeCodeSet.has(digits)) {
          setError('imeiOrSerial', {
            type: 'manual',
            message: 'Устройство с этим IMEI уже числится на складе',
          });
          playScanError();
          return;
        }
        clearErrors('imeiOrSerial');

        // 1) Точное совпадение этого 15-значного IMEI в истории продаж / остатках CRM
        const historyUnit = (stockQuery.data?.rows ?? []).find(
          (r) =>
            (cleanImeiDigits(r.imei) === digits || cleanImeiDigits(r.imei2) === digits) &&
            !isAccessoryOrSparePartName(r.model),
        );
        if (historyUnit) {
          setValue('model', historyUnit.model, { shouldValidate: true, shouldDirty: true });
          const histMem = historyUnit.memory || extractStorageFromText(historyUnit.model);
          const histCol = historyUnit.color || extractColorFromText(historyUnit.model);
          if (histMem) {
            setValue('storage', histMem, { shouldValidate: true, shouldDirty: true });
          }
          if (histCol) {
            setValue('color', histCol, { shouldValidate: true, shouldDirty: true });
          }
          setRecognizedHint(`Найден в истории CRM: ${historyUnit.model}`);
          return;
        }

        // 2) База 78 000+ GSMA TAC (строго без аксессуаров и без угадывания памяти/цвета по голому TAC)
        const tacMatch = lookupTacModel(digits);
        if (tacMatch && !isAccessoryOrSparePartName(tacMatch.model)) {
          const specs = getOfficialModelSpecs(tacMatch.model);
          const hasMultiVariants =
            Boolean(specs) &&
            ((specs?.memories.length ?? 0) > 1 || (specs?.colors.length ?? 0) > 1);
          const cleanTitle = formatSuggestedTacProductName({
            brand: tacMatch.brand,
            model: hasMultiVariants
              ? tacMatch.model
                  .replace(/(?<![a-zа-яё0-9])(?:64|128|256|512|1024)\s*(?:gb|гб)(?![a-zа-яё0-9])/giu, '')
                  .replace(/(?<![a-zа-яё0-9])[12]\s*(?:tb|тб)(?![a-zа-яё0-9])/giu, '')
                  .replace(/\s+/g, ' ')
                  .trim()
              : tacMatch.model,
          });
          if (!getValues('model').trim()) {
            setValue('model', cleanTitle, { shouldValidate: true, shouldDirty: true });
          }
          setRecognizedHint(`По базе IMEI определён: ${cleanTitle}`);
        }

        // 3) Серверное дообогащение через PostgreSQL public.device_lookup + fallback на внешний IMEI-API
        void queryServerDeviceLookup(digits).then((srv) => {
          if (cleanImeiDigits(getValues('imeiOrSerial')) !== digits) return;
          if (srv?.existingUnit?.name && !isAccessoryOrSparePartName(srv.existingUnit.name)) {
            setValue('model', srv.existingUnit.name, { shouldValidate: true, shouldDirty: true });
            if (srv.storage && !getValues('storage').trim()) {
              setValue('storage', srv.storage, { shouldValidate: true, shouldDirty: true });
            }
            if (srv.color && !getValues('color').trim()) {
              setValue('color', srv.color, { shouldValidate: true, shouldDirty: true });
            }
            setRecognizedHint(`Найден в истории CRM: ${srv.existingUnit.name}`);
            return;
          }
          if (srv?.modelName && !isAccessoryOrSparePartName(srv.modelName) && !getValues('model').trim()) {
            setValue('model', srv.modelName, { shouldValidate: true, shouldDirty: true });
            setRecognizedHint(`По базе IMEI определён: ${srv.modelName}`);
          }
          if (
            moduleConfig.stock.logic.externalImeiEnabled &&
            moduleConfig.stock.logic.externalImeiMode === 'auto_on_scan'
          ) {
            void runExternalImeiLookup(digits);
          }
        });
      } else if (classified.type === 'imei' && !classified.luhnValid) {
        setError('imeiOrSerial', {
          type: 'manual',
          message: 'Ошибка контрольной цифры IMEI (алгоритм Луна) — проверьте ввод',
        });
      }
    },
    [
      activeCodeSet,
      clearErrors,
      getValues,
      moduleConfig.stock.logic.externalImeiEnabled,
      moduleConfig.stock.logic.externalImeiMode,
      runExternalImeiLookup,
      setError,
      setValue,
      stockQuery.data?.categories,
      stockQuery.data?.products,
      stockQuery.data?.rows,
    ],
  );

  useBarcodeScanner({
    enabled: opened,
    onScan: (scanned) => {
      const classified = classifyScannedCode(scanned);
      if (classified.type === 'ean' || classified.type === 'mpn') {
        tryRecognizeDeviceCode(classified.value);
        return;
      }
      setValue('imeiOrSerial', classified.value, { shouldValidate: true, shouldDirty: true });
      tryRecognizeDeviceCode(classified.value);
    },
  });

  const handleInspectionChange = (nextState: UsedInspectionState) => {
    setInspectionState(nextState);
    const updatedComment = syncInspectionDefectsIntoComment(getValues('usedComment'), nextState);
    setValue('usedComment', updatedComment, { shouldDirty: true });

    if (!getInspectionValidation(nextState).hasCriticalWarning) {
      setShowInspectionWarning(false);
      setInspectionOverride(false);
    }
  };

  const persistChecklistAmounts = (rows: TradeInCalculatorFormValues['checklist']) => {
    saveTradeInChecklistPresets(
      rows.map((r) => ({
        id: r.id,
        label: r.label,
        deductionRub: Math.max(0, Math.round(Number(r.deductionRub) || 0)),
      })),
    );
  };

  const handleResetPresets = () => {
    const defaults = resetTradeInChecklistPresets();
    const currentChecked = new Map(
      (getValues('checklist') ?? []).map((r) => [r.id, Boolean(r.checked)]),
    );
    setValue(
      'checklist',
      defaults.map((d) => ({
        id: d.id,
        label: d.label,
        checked: currentChecked.get(d.id) ?? false,
        deductionRub: d.deductionRub,
      })),
      { shouldDirty: true },
    );
    notifications.show({
      color: 'blue',
      title: 'Вычеты сброшены',
      message: 'Восстановлены стандартные суммы вычетов Trade-In',
    });
  };

  const composeFullDeviceTitle = (values: TradeInCalculatorFormValues): string => {
    const baseModel = values.model.trim();
    const mem = values.storage.trim();
    const col = values.color.trim();
    const lowerBase = baseModel.toLowerCase();
    const parts = [baseModel];
    if (mem && !lowerBase.includes(mem.toLowerCase())) {
      parts.push(mem);
    }
    if (col && !lowerBase.includes(col.toLowerCase())) {
      parts.push(col);
    }
    return parts.filter(Boolean).join(' ');
  };

  const buildBuyoutActSummary = (values: TradeInCalculatorFormValues): string => {
    const deductionParts: string[] = [];
    for (const item of values.checklist) {
      if (item.checked) {
        deductionParts.push(
          item.deductionRub > 0
            ? `${item.label} (−${formatMoney(item.deductionRub)})`
            : item.label,
        );
      }
    }
    const customAmt = Number(values.customAdjustAmount) || 0;
    const customNote = values.customAdjustComment.trim();
    if (customAmt > 0 || customNote) {
      const sign = values.customAdjustMode === 'bonus' ? '+' : '−';
      const label = customNote || (values.customAdjustMode === 'bonus' ? 'Доплата' : 'Доп. вычет');
      deductionParts.push(customAmt > 0 ? `${label} (${sign}${formatMoney(customAmt)})` : label);
    }

    const parsedUsed = parseUsedComment(values.usedComment);
    const extraParts = [
      parsedUsed.condition ? `Состояние: ${parsedUsed.condition}` : '',
      deductionParts.length > 0 ? `Вычеты оценки: ${deductionParts.join('; ')}` : '',
    ].filter(Boolean);

    return formatInspectionSummaryForAct(inspectionState, extraParts.join(' • '));
  };

  const buildContractPrintPayload = (
    values: TradeInCalculatorFormValues,
    overrideDocNum?: string,
  ) => {
    const parsedUsed = parseUsedComment(values.usedComment);
    const resolvedStoreLabel = currentStore?.name || storeName || 'ТЦ Союз';
    const memoryColor = [values.storage.trim(), values.color.trim()].filter(Boolean).join(' ');
    const cleanCode = values.imeiOrSerial.trim();

    return tradeInToContractPrintData({
      docNumber: overrideDocNum || docNumber,
      storeName: resolvedStoreLabel,
      model: values.model.trim(),
      memoryColor,
      imeiOrSerial: cleanCode,
      batteryPercent:
        values.batteryPercent === '' || values.batteryPercent === null
          ? null
          : Number(values.batteryPercent),
      completeness:
        parsedUsed.kit.length > 0 ? parsedUsed.kit.join(', ') : 'Только устройство',
      checkedDefectsSummary: buildBuyoutActSummary(values),
      basePriceRub: calculation.baseRub > 0 ? calculation.baseRub : calculation.finalRub,
      finalPriceRub: calculation.finalRub,
      sellerName: values.sellerName,
      sellerPhone: values.sellerPhone,
      passportSeriesNumber: values.passportSeriesNumber,
      passportIssuedBy: values.passportIssuedBy,
    });
  };

  const handlePrintContractA4 = async () => {
    const valid = await trigger('model');
    if (!valid) {
      notifications.show({
        color: 'orange',
        title: 'Заполните модель устройства',
        message: 'Укажите модель устройства перед печатью Акта выкупа А4',
      });
      return;
    }

    const values = getValues();
    setPrintingContract(true);
    try {
      const printData = buildContractPrintPayload(values);
      await printTradeInContractA4([printData]);
    } finally {
      setPrintingContract(false);
    }
  };

  const resolveUsedCategoryId = (fullTitle: string): string | null => {
    const categories = stockQuery.data?.categories ?? [];
    const dedicatedUsed = categories.find(
      (c) => c.isUsed || /(?<![a-zа-яё0-9])б\/?у(?![a-zа-яё0-9])|trade[\s-]?in/iu.test(c.name),
    );
    if (dedicatedUsed) return String(dedicatedUsed.id);

    const inferred = inferReceivingPresetFromName(fullTitle, categories);
    if (inferred?.matchedCategoryId) {
      return String(inferred.matchedCategoryId);
    }
    return null;
  };

  const handleCompleteBuyout = async (mode: 'stock_only' | 'pos_exchange') => {
    if (submittingMode !== null || receiveMutation.isPending) return;

    const modelValid = await trigger('model');
    if (!modelValid) {
      playScanError();
      return;
    }

    const values = getValues();
    const rawCode = values.imeiOrSerial.trim();
    const digits = cleanImeiDigits(rawCode);
    const isNumericCandidate = /^[\d\s-]+$/.test(rawCode);

    if (!rawCode) {
      setError('imeiOrSerial', {
        type: 'manual',
        message: 'Укажите 15-значный IMEI или серийный номер (S/N) выкупаемого устройства',
      });
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Укажите IMEI / S/N',
        message: 'Для оприходования Б/У устройства на склад необходим IMEI или серийный номер',
      });
      return;
    }

    let trackingType: ReceivingTrackingType = 'imei';
    let normalizedCode = digits;

    if (isNumericCandidate) {
      if (digits.length !== 15) {
        setError('imeiOrSerial', {
          type: 'manual',
          message: 'IMEI должен состоять ровно из 15 цифр',
        });
        playScanError();
        return;
      }
      if (!isValidImeiLuhn(digits)) {
        setError('imeiOrSerial', {
          type: 'manual',
          message: 'Ошибка контрольной цифры IMEI (алгоритм Луна) — проверьте цифры',
        });
        playScanError();
        return;
      }
      trackingType = 'imei';
      normalizedCode = digits;
    } else {
      const serialClean = normalizeSerialCode(rawCode);
      if (serialClean.length < 6) {
        setError('imeiOrSerial', {
          type: 'manual',
          message: 'Серийный номер (S/N) должен содержать минимум 6 символов',
        });
        playScanError();
        return;
      }
      trackingType = 'serial';
      normalizedCode = serialClean;
    }

    if (activeCodeSet.has(normalizedCode)) {
      setError('imeiOrSerial', {
        type: 'manual',
        message: 'Устройство с этим IMEI / S/N уже числится на складе магазина',
      });
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Дубликат IMEI / S/N на складе',
        message: `Код ${normalizedCode} уже активен в остатках склада.`,
      });
      return;
    }

    clearErrors('imeiOrSerial');

    if (calculation.finalRub <= 0) {
      playScanError();
      notifications.show({
        color: 'orange',
        title: 'Укажите сумму выкупа',
        message: 'Сумма выкупа (зачёта) Trade-In должна быть больше 0 ₽',
      });
      return;
    }

    // Блокировка выкупа при подтверждённом FMI ON по данным внешнего IMEI-API
    if (
      externalImeiResult?.fmiStatus === 'ON' &&
      tradeInCfg.logic.blockBuybackWithoutFmiOff
    ) {
      setShowInspectionWarning(true);
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Выкуп заблокирован: включён Найти iPhone (FMI ON)',
        message:
          'Внешний IMEI-API подтвердил активный Find My iPhone. Отключите FMI на устройстве клиента перед выкупом.',
      });
      return;
    }

    // Обязательная защита чек-листа Б/У (FMI Off / выход из iCloud и критичные пункты)
    const inspectionCheck = getInspectionValidation(inspectionState);
    if (
      tradeInCfg.logic.blockBuybackWithoutFmiOff &&
      inspectionCheck.hasCriticalWarning
    ) {
      setShowInspectionWarning(true);
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Выкуп заблокирован: не подтверждён FMI Off',
        message: inspectionCheck.warningMessage,
      });
      return;
    }
    if (inspectionCheck.hasCriticalWarning && !inspectionOverride && tradeInCfg.toggles.showFmiWarning) {
      setShowInspectionWarning(true);
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Не подтверждён выход из iCloud / FMI Off',
        message: inspectionCheck.warningMessage,
      });
      return;
    }

    const targetWarehouseId = String(
      safeWarehouseValue || currentStore?.cashWh || defaultRetailWarehouseId || '',
    ).trim();

    if (!targetWarehouseId) {
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Не выбран склад точки',
        message: 'Выберите активную торговую точку или склад оприходования Б/У',
      });
      return;
    }

    if (!online) {
      notifications.show({
        color: 'orange',
        title: 'Нет подключения к интернету',
        message: 'Оприходование выкупленного устройства требует подключения к сети.',
      });
      return;
    }

    const fullDeviceTitle = composeFullDeviceTitle(values);
    const effectiveRetailRub =
      values.retailPrice !== '' && Number(values.retailPrice) > 0
        ? Number(values.retailPrice)
        : suggestUsedRetailPrice(calculation.finalRub);
    const batteryVal =
      values.batteryPercent === '' || values.batteryPercent === null
        ? null
        : Math.min(100, Math.max(0, Math.round(Number(values.batteryPercent))));
    const baseSyncedNote = syncInspectionDefectsIntoComment(values.usedComment, inspectionState);
    const syncedNote = tradeInCfg.toggles.showCustomFields
      ? appendCustomFieldsToText(baseSyncedNote, tradeInCfg.customFields, customFieldValues)
      : baseSyncedNote;
    const resolvedCategoryId = resolveUsedCategoryId(fullDeviceTitle);

    setSubmittingMode(mode);
    const currentBuyoutOpId = buyoutOperationIdRef.current;
    try {
      const receiveRes = await executeIdempotentOperation(
        currentBuyoutOpId,
        () =>
          receiveMutation.mutateAsync({
            requestId: currentBuyoutOpId,
            warehouseId: targetWarehouseId,
        sourceKind: 'buyout',
        supplierId: null,
        comment: `Trade-In ${docNumber}${values.sellerName.trim() ? ` · ${values.sellerName.trim()}` : ''}`,
        lines: [
          {
            modelName: fullDeviceTitle,
            productId: null,
            categoryId: resolvedCategoryId,
            trackingType,
            serialOrImei: normalizedCode,
            quantity: 1,
            imei: trackingType === 'imei' ? normalizedCode : '',
            condition: 'used',
            batteryHealth: batteryVal,
            storage: values.storage.trim() || undefined,
            color: values.color.trim() || undefined,
            note: syncedNote || undefined,
            purchasePrice: calculation.finalRub,
            retailPrice: effectiveRetailRub,
          },
        ],
      }),
        { kind: 'tradein_buyout', onDuplicate: 'return-cached' },
      );

      buyoutOperationIdRef.current = createOperationId();

      learnDeviceFromReceipt({
        imei: trackingType === 'imei' ? normalizedCode : undefined,
        modelId: null,
        modelName: fullDeviceTitle,
        categoryId: resolvedCategoryId,
        storage: values.storage.trim() || undefined,
        color: values.color.trim() || undefined,
        retailPrice: effectiveRetailRub,
        purchasePrice: calculation.finalRub,
      });

      const resolvedStoreName = currentStore?.name || storeName || 'ТЦ Союз';

      // Асинхронный fire-and-forget Telegram-алерт о выкупе Б/У
      notifyTelegramTradeIn({
        storeName: resolvedStoreName,
        cashierName: effectiveStaff.fullName,
        receiptNum: receiveRes.docNum,
        deviceModel: fullDeviceTitle,
        imei: normalizedCode,
        tradeInAmountRub: calculation.finalRub,
      });

      const printData = buildContractPrintPayload(values, receiveRes.docNum || docNumber);

      if (mode === 'pos_exchange' && onApplyToPos) {
        onApplyToPos({
          device: fullDeviceTitle,
          imei: normalizedCode,
          amount: calculation.finalRub,
          sellerName: values.sellerName.trim(),
          sellerPhone: values.sellerPhone.trim(),
          alreadyReceivedToStock: true,
          receivedDocNum: receiveRes.docNum,
        });
      }

      playScanSuccess();

      notifications.show({
        color: 'teal',
        autoClose: 14000,
        title:
          mode === 'pos_exchange'
            ? `Trade-In принят на склад и зачтён (−${formatMoney(calculation.finalRub)})`
            : `Выкуп Б/У принят на склад (док. №${receiveRes.docNum})`,
        message: (
          <Stack gap={8} mt={4}>
            <Text size="xs">
              <b>{fullDeviceTitle}</b> · {normalizedCode} · выкуп{' '}
              <b>{formatMoney(calculation.finalRub)}</b>
            </Text>
            <Group gap={6}>
              <Button
                type="button"
                size="compact-xs"
                color="teal"
                variant="filled"
                leftSection={<Printer size={13} />}
                data-testid="toast-print-buyout-act-btn"
                onClick={() => {
                  void printTradeInContractA4([printData]);
                }}
              >
                Печать Акта выкупа (PDF)
              </Button>
            </Group>
          </Stack>
        ),
      });

      onClose();

      if (autoPrintAct) {
        void printTradeInContractA4([printData], { silentNotifications: true });
      }
    } catch (err) {
      if (isDuplicateOperationError(err)) {
        buyoutOperationIdRef.current = createOperationId();
        onClose();
        return;
      }
      playScanError();
      notifications.show({
        color: 'red',
        title: 'Ошибка проведения выкупа Trade-In',
        message:
          err instanceof Error ? err.message : 'Не удалось принять Б/У устройство на склад',
      });
    } finally {
      setSubmittingMode(null);
    }
  };

  const currentBatteryNum =
    watchedBattery !== '' && watchedBattery !== null && Number.isFinite(Number(watchedBattery))
      ? Number(watchedBattery)
      : null;

  const trimmedCode = (watchedImeiOrSerial ?? '').trim();
  const codeDigits = cleanImeiDigits(trimmedCode);
  const isCodeValid15Luhn =
    /^[\d\s-]+$/.test(trimmedCode) && codeDigits.length === 15 && isValidImeiLuhn(codeDigits);

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      centered={!isMobile}
      title={
        <Group gap={8} wrap="wrap" justify="space-between" style={{ width: '100%' }}>
          <Group gap={8} wrap="wrap">
            <Calculator size={18} color="#2563EB" />
            <Text fw={700} size="md">
              Оформление выкупа Б/У / Trade-In
            </Text>
          </Group>
          <SectionSettingsButton section="tradeIn" staff={effectiveStaff} />
          <Badge size="sm" variant="light" color="blue" className="tabular-nums">
            {docNumber}
          </Badge>
        </Group>
      }
    >
      <Stack gap="sm">
        {/* 1. Устройство клиента + IMEI / S/N с автоопределением */}
        <Paper p="sm" withBorder style={{ backgroundColor: '#F8FAFC' }}>
          <Stack gap="xs">
            <Group justify="space-between" align="center" wrap="wrap" gap={6}>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                1. Устройство клиента (приёмка на склад Б/У)
              </Text>
              <Group gap={6} wrap="wrap">
                {recognizedHint && (
                  <Badge
                    size="xs"
                    color="teal"
                    variant="light"
                    leftSection={<Sparkles size={11} />}
                  >
                    {recognizedHint}
                  </Badge>
                )}
                {externalImeiResult?.fmiStatus === 'OFF' && (
                  <Badge
                    size="xs"
                    color="teal"
                    variant="filled"
                    data-testid="tradein-api-fmi-off"
                  >
                    FMI Выключен (API)
                  </Badge>
                )}
                {externalImeiResult?.simType && (
                  <Badge size="xs" color="blue" variant="light">
                    {externalImeiResult.simType}
                  </Badge>
                )}
                {moduleConfig.stock.logic.externalImeiEnabled && (
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="light"
                    color="violet"
                    loading={externalImeiLoading}
                    disabled={
                      externalImeiLoading ||
                      !isValidImeiOrAppleSerial(String(watch('imeiOrSerial') ?? ''))
                    }
                    data-testid="tradein-external-imei-btn"
                    onClick={() => {
                      void runExternalImeiLookup(String(getValues('imeiOrSerial') ?? ''), {
                        manual: true,
                      });
                    }}
                  >
                    {externalImeiLoading ? 'Проверка IMEI...' : 'Проверить IMEI'}
                  </Button>
                )}
              </Group>
            </Group>

            {externalImeiResult?.fmiStatus === 'ON' && (
              <Alert
                color="red"
                variant="filled"
                py={6}
                px="xs"
                icon={<AlertTriangle size={15} />}
                data-testid="tradein-api-fmi-on"
              >
                <Text size="xs" fw={700} c="white">
                  Внимание: включён Найти iPhone! Не принимайте устройство без отключения FMI.
                </Text>
              </Alert>
            )}
            {externalImeiResult?.simLock === 'LOCKED' && (
              <Alert
                color="red"
                variant="light"
                py={6}
                px="xs"
                icon={<AlertTriangle size={15} />}
                data-testid="tradein-api-simlock"
              >
                <Text size="xs" fw={600}>
                  Внимание: обнаружена операторская блокировка (SIM-Lock).
                </Text>
              </Alert>
            )}

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <TextInput
                size="xs"
                label="IMEI (15 цифр) или Серийный номер (S/N)"
                placeholder="Отсканируйте или введите IMEI / S/N"
                required
                data-testid="tradein-imei-input"
                className="mono-imei tabular-nums"
                rightSectionWidth={isCodeValid15Luhn ? 66 : undefined}
                rightSection={
                  isCodeValid15Luhn ? (
                    <Badge size="xs" color="teal" variant="light">
                      Luhn OK
                    </Badge>
                  ) : undefined
                }
                {...register('imeiOrSerial', {
                  onChange: (e) => {
                    tryRecognizeDeviceCode(String(e.target.value ?? ''));
                  },
                })}
                error={errors.imeiOrSerial?.message}
              />

              {warehouseOptions.length > 0 && (
                <SafeSelect
                  size="xs"
                  label="Склад оприходования Б/У"
                  data={warehouseOptions}
                  value={safeWarehouseValue}
                  comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                  onChange={(val) => {
                    if (val) {
                      setValue('warehouseId', String(val), { shouldDirty: true });
                    }
                  }}
                />
              )}
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
              <Box style={{ gridColumn: isMobile ? undefined : 'span 2' }}>
                <TextInput
                  size="xs"
                  label="Модель устройства"
                  placeholder="Например: Apple iPhone 14 Pro"
                  required
                  data-testid="tradein-model-input"
                  {...register('model')}
                  error={errors.model?.message}
                />
              </Box>
              <Box>
                <TextInput
                  size="xs"
                  label="Цвет"
                  placeholder="Например: Space Black"
                  data-testid="tradein-color-input"
                  {...register('color')}
                />
                {(officialModelSpecs?.colors ?? []).length > 0 && (
                  <Group gap={4} mt={5} wrap="wrap" data-testid="tradein-official-color-chips">
                    {(officialModelSpecs?.colors ?? []).map((col) => {
                      const active = areColorsEquivalent(watchedColor, col);
                      return (
                        <Button
                          key={col}
                          type="button"
                          size="compact-xs"
                          radius="xl"
                          px={7}
                          variant={active ? 'filled' : 'default'}
                          color={active ? 'blue' : 'gray'}
                          onClick={() =>
                            setValue('color', active ? '' : col, { shouldDirty: true })
                          }
                        >
                          {col}
                        </Button>
                      );
                    })}
                  </Group>
                )}
              </Box>
            </SimpleGrid>

            <Box>
              <Text size="xs" fw={500} mb={4}>
                Память
              </Text>
              <Group gap={5} wrap="wrap">
                {(officialModelSpecs && officialModelSpecs.memories.length > 0
                  ? STORAGE_CHIP_OPTIONS.filter((c) => officialModelSpecs.memories.includes(c.value))
                  : STORAGE_CHIP_OPTIONS
                ).map((chip) => {
                  const active =
                    (watchedStorage ?? '').trim().toLowerCase() === chip.value.toLowerCase();
                  return (
                    <Button
                      key={chip.value}
                      type="button"
                      size="compact-xs"
                      radius="xl"
                      variant={active ? 'filled' : 'default'}
                      color={active ? 'blue' : 'gray'}
                      className="tabular-nums"
                      onClick={() =>
                        setValue('storage', active ? '' : chip.value, {
                          shouldDirty: true,
                        })
                      }
                    >
                      {chip.label}
                    </Button>
                  );
                })}
              </Group>
            </Box>

            {/* Быстрые чипсы Б/У (Состояние, Комплектация, АКБ %) */}
            <UsedConditionChips
              comment={watchedUsedComment ?? ''}
              onCommentChange={(nextComment) =>
                setValue('usedComment', nextComment, { shouldDirty: true })
              }
              battery={tradeInCfg.toggles.showBatteryHealth ? currentBatteryNum : null}
              onBatteryChange={(pct) => {
                if (tradeInCfg.toggles.showBatteryHealth) {
                  setValue('batteryPercent', pct, { shouldDirty: true });
                }
              }}
              batteryTrailingSlot={
                tradeInCfg.toggles.showBatteryHealth ? (
                <Controller
                  control={control}
                  name="batteryPercent"
                  render={({ field }) => (
                    <NumberInput
                      size="xs"
                      aria-label="Точный процент АКБ Trade-In"
                      placeholder="%"
                      w={82}
                      min={0}
                      max={100}
                      suffix="%"
                      allowNegative={false}
                      hideControls
                      className="tabular-nums"
                      value={field.value}
                      onChange={(v) => field.onChange(v === '' || v === null ? '' : Number(v))}
                    />
                  )}
                />
                ) : undefined
              }
            />

            <TextInput
              size="xs"
              label="Комментарий состояния Б/У (для карточки склада, ценника и Акта выкупа)"
              placeholder="Состояние, комплект и замечания…"
              data-testid="tradein-used-comment-input"
              {...register('usedComment')}
            />
          </Stack>
        </Paper>

        {/* 2. Интерактивный чек-лист диагностики Б/У (11 пунктов + защита FMI Off) */}
        {tradeInCfg.toggles.showInspectionChecklist && (
          <UsedInspectionChecklist
            value={inspectionState}
            onChange={handleInspectionChange}
            showWarningAlert={showInspectionWarning}
            overrideConfirmed={inspectionOverride}
            onOverrideConfirmedChange={setInspectionOverride}
            compact
          />
        )}

        {tradeInCfg.toggles.showCustomFields && (
          <DynamicCustomFields
            fields={tradeInCfg.customFields}
            values={customFieldValues}
            onChange={(nextVals) => {
              setCustomFieldValues(nextVals);
              const updatedComment = appendCustomFieldsToText(
                getValues('usedComment'),
                tradeInCfg.customFields,
                nextVals,
              );
              setValue('usedComment', updatedComment, { shouldDirty: true });
            }}
            title="Дополнительные поля оценки Trade-In"
          />
        )}

        {/* 3. Сумма выкупа (зачёта) + рекомендуемая цена витрины Б/У */}
        <Paper
          p="sm"
          withBorder
          style={{
            backgroundColor: '#EFF6FF',
            borderColor: '#BFDBFE',
          }}
        >
          <Stack gap="xs">
            <Group justify="space-between" align="center" wrap="wrap" gap={6}>
              <Text size="xs" fw={700} c="blue.9" tt="uppercase">
                3. Сумма выкупа (зачёта) и цена витрины Б/У
              </Text>
              {tradeInCfg.toggles.showDeductionsChecklist && (
                <Button
                  type="button"
                  size="compact-xs"
                  variant="subtle"
                  color="blue"
                  rightSection={
                    deductionsOpened ? <ChevronUp size={13} /> : <ChevronDown size={13} />
                  }
                  onClick={() => setDeductionsOpened((o) => !o)}
                >
                  Калькулятор вычетов на ремонт
                  {calculation.totalDeductionsRub > 0
                    ? ` (−${formatMoney(calculation.totalDeductionsRub)})`
                    : ''}
                </Button>
              )}
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <Controller
                control={control}
                name="basePrice"
                render={({ field }) => (
                  <NumberInput
                    size="sm"
                    label={
                      deductionsOpened
                        ? 'Базовая оценка идеала, ₽'
                        : 'Сумма выкупа (зачёта клиенту), ₽'
                    }
                    placeholder="Например: 42 000"
                    required
                    data-testid="tradein-buyback-price-input"
                    thousandSeparator=" "
                    suffix=" ₽"
                    min={0}
                    decimalScale={0}
                    allowNegative={false}
                    hideControls
                    inputMode="numeric"
                    className="tabular-nums"
                    value={field.value}
                    onChange={(val) => field.onChange(Number(val) || 0)}
                    error={errors.basePrice?.message}
                  />
                )}
              />

              <Controller
                control={control}
                name="retailPrice"
                render={({ field }) => (
                  <NumberInput
                    size="sm"
                    label="Цена продажи Б/У на витрину, ₽"
                    placeholder="Авто-расчёт (+18%)"
                    data-testid="tradein-retail-price-input"
                    thousandSeparator=" "
                    suffix=" ₽"
                    min={0}
                    decimalScale={0}
                    allowNegative={false}
                    hideControls
                    inputMode="numeric"
                    className="tabular-nums"
                    value={field.value}
                    onChange={(val) => {
                      setRetailTouched(true);
                      field.onChange(val === '' ? '' : Number(val));
                    }}
                  />
                )}
              />
            </SimpleGrid>

            <Collapse in={tradeInCfg.toggles.showDeductionsChecklist && deductionsOpened}>
              <Paper p="xs" radius="md" withBorder style={{ backgroundColor: '#FFFFFF' }}>
                <Stack gap={6}>
                  <Group justify="space-between" align="center" wrap="wrap">
                    <Text size="xs" fw={600} c="dimmed">
                      Вычеты по прайсу ремонта (сохраняются на кассе)
                    </Text>
                    <Button
                      type="button"
                      variant="subtle"
                      color="gray"
                      size="compact-xs"
                      leftSection={<RotateCcw size={12} />}
                      onClick={handleResetPresets}
                    >
                      Сбросить суммы
                    </Button>
                  </Group>

                  {fields.map((fieldItem, idx) => {
                    const rowWatched = watchedChecklist?.[idx];
                    const isChecked = Boolean(rowWatched?.checked);
                    return (
                      <Group
                        key={fieldItem.id}
                        justify="space-between"
                        align="center"
                        wrap="nowrap"
                        gap="xs"
                        py={2}
                      >
                        <Controller
                          control={control}
                          name={`checklist.${idx}.checked`}
                          render={({ field }) => (
                            <Checkbox
                              size="xs"
                              checked={field.value}
                              onChange={(e) => field.onChange(e.currentTarget.checked)}
                              label={<Text size="xs">{fieldItem.label}</Text>}
                              style={{ flex: 1, minWidth: 0 }}
                            />
                          )}
                        />
                        <Controller
                          control={control}
                          name={`checklist.${idx}.deductionRub`}
                          render={({ field }) => (
                            <NumberInput
                              size="xs"
                              w={112}
                              min={0}
                              step={500}
                              thousandSeparator=" "
                              prefix="−"
                              suffix=" ₽"
                              decimalScale={0}
                              allowNegative={false}
                              hideControls
                              className="tabular-nums"
                              value={field.value}
                              onChange={(val) => {
                                const numVal = Math.max(0, Number(val) || 0);
                                field.onChange(numVal);
                                const nextRows = [...getValues('checklist')];
                                if (nextRows[idx]) {
                                  nextRows[idx] = { ...nextRows[idx], deductionRub: numVal };
                                  persistChecklistAmounts(nextRows);
                                }
                              }}
                              styles={{
                                input: {
                                  textAlign: 'right',
                                  fontWeight: isChecked ? 700 : 500,
                                },
                              }}
                            />
                          )}
                        />
                      </Group>
                    );
                  })}

                  <Divider variant="dashed" />

                  <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                    <Controller
                      control={control}
                      name="customAdjustMode"
                      render={({ field }) => (
                        <SegmentedControl
                          size="xs"
                          value={field.value}
                          onChange={(val) => field.onChange(val as 'deduct' | 'bonus')}
                          data={[
                            { label: '− Вычет', value: 'deduct' },
                            { label: '+ Бонус', value: 'bonus' },
                          ]}
                        />
                      )}
                    />
                    <Controller
                      control={control}
                      name="customAdjustAmount"
                      render={({ field }) => (
                        <NumberInput
                          size="xs"
                          placeholder="Сумма (₽)"
                          thousandSeparator=" "
                          suffix=" ₽"
                          min={0}
                          decimalScale={0}
                          allowNegative={false}
                          hideControls
                          className="tabular-nums"
                          value={field.value}
                          onChange={(val) => field.onChange(Number(val) || 0)}
                        />
                      )}
                    />
                    <TextInput
                      size="xs"
                      placeholder="Причина корректировки"
                      {...register('customAdjustComment')}
                    />
                  </SimpleGrid>

                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Text size="xs" c="dimmed" className="tabular-nums">
                      По формуле: {formatMoney(calculation.autoFinalRub)}
                    </Text>
                    <Group gap={6} wrap="nowrap">
                      <Controller
                        control={control}
                        name="manualFinalPrice"
                        render={({ field }) => (
                          <NumberInput
                            size="xs"
                            w={155}
                            placeholder="Ручной итог (₽)"
                            thousandSeparator=" "
                            suffix=" ₽"
                            min={0}
                            decimalScale={0}
                            allowNegative={false}
                            hideControls
                            className="tabular-nums"
                            value={field.value}
                            onChange={(val) => field.onChange(val === '' ? '' : Number(val))}
                          />
                        )}
                      />
                      {calculation.hasManualOverride && (
                        <Button
                          type="button"
                          size="compact-xs"
                          variant="subtle"
                          onClick={() => setValue('manualFinalPrice', '')}
                        >
                          Сброс
                        </Button>
                      )}
                    </Group>
                  </Group>
                </Stack>
              </Paper>
            </Collapse>

            <Group justify="space-between" align="baseline">
              <Text size="sm" fw={700} c="#0F172A">
                Итого к выкупу / зачёту:
              </Text>
              <Text
                size="xl"
                fw={800}
                c="blue.7"
                className="tabular-nums"
                data-testid="tradein-final-amount"
              >
                {formatMoney(calculation.finalRub)}
              </Text>
            </Group>
          </Stack>
        </Paper>

        {/* 4. Паспортные и контактные данные клиента (опционально, для Акта выкупа PDF) */}
        <Paper p="xs" withBorder>
          <Stack gap="xs">
            <Group justify="space-between" align="center">
              <Button
                type="button"
                variant="subtle"
                color="dark"
                size="compact-xs"
                leftSection={<User size={14} />}
                rightSection={clientOpened ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                onClick={() => setClientOpened((o) => !o)}
              >
                Данные клиента для Акта выкупа (ФИО, телефон, паспорт — опционально)
              </Button>
            </Group>

            <Collapse in={clientOpened}>
              <Stack gap="xs" pt={4}>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                  <TextInput
                    size="xs"
                    label="ФИО клиента (Продавца)"
                    placeholder="Иванов Иван Иванович"
                    data-testid="tradein-client-name-input"
                    {...register('sellerName')}
                  />
                  <Controller
                    control={control}
                    name="sellerPhone"
                    render={({ field }) => (
                      <MaskedTextInput
                        size="xs"
                        label="Телефон клиента"
                        placeholder="+7 (900) 000-00-00"
                        maskPattern="+{7} (000) 000-00-00"
                        normalizeLeadingEight
                        value={field.value}
                        onChange={(masked) => field.onChange(masked)}
                      />
                    )}
                  />
                </SimpleGrid>

                {tradeInCfg.toggles.showSellerPassport && (
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                    <TextInput
                      size="xs"
                      label="Паспорт РФ (серия и номер)"
                      placeholder="2218 123456"
                      {...register('passportSeriesNumber')}
                    />
                    <TextInput
                      size="xs"
                      label="Кем и когда выдан паспорт"
                      placeholder="ГУ МВД России по Нижегородской обл., 12.05.2020"
                      {...register('passportIssuedBy')}
                    />
                  </SimpleGrid>
                )}
              </Stack>
            </Collapse>
          </Stack>
        </Paper>

        {!online && (
          <Alert color="orange" variant="light">
            Нет подключения к сети — оприходование Б/У устройства на склад временно недоступно.
          </Alert>
        )}

        {/* 5. Закреплённый футер сквозного оформления */}
        <Box className="crm-sticky-modal-footer">
          <Stack gap={8}>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Checkbox
                size="xs"
                checked={autoPrintAct}
                onChange={(e) => setAutoPrintAct(e.currentTarget.checked)}
                data-testid="tradein-autoprint-checkbox"
                label="Сразу открыть печать Акта выкупа (PDF)"
              />
              <Button
                type="button"
                size="compact-xs"
                variant="subtle"
                color="gray"
                leftSection={<Printer size={14} />}
                loading={printingContract}
                onClick={() => void handlePrintContractA4()}
              >
                Предпросмотр Акта (А4)
              </Button>
            </Group>

            <Group justify="space-between" gap="xs" wrap="wrap">
              <Button
                type="button"
                variant="default"
                leftSection={<PackagePlus size={16} />}
                loading={submittingMode === 'stock_only'}
                disabled={submittingMode !== null || !online}
                data-testid="tradein-buyout-only-btn"
                onClick={() => void handleCompleteBuyout('stock_only')}
                style={{ flex: isMobile ? '1 1 100%' : undefined }}
                mih={42}
              >
                Только выкуп (на склад)
              </Button>

              {onApplyToPos ? (
                <Button
                  type="button"
                  color="teal"
                  leftSection={<ArrowRightLeft size={16} />}
                  loading={submittingMode === 'pos_exchange'}
                  disabled={submittingMode !== null || !online}
                  data-testid="tradein-exchange-pos-btn"
                  onClick={() => void handleCompleteBuyout('pos_exchange')}
                  style={{ flex: isMobile ? '1 1 100%' : '1 1 auto' }}
                  mih={42}
                >
                  Оформить обмен (в Склад + зачесть в POS)
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="subtle"
                  color="gray"
                  onClick={onClose}
                  style={{ flex: isMobile ? '1 1 100%' : undefined }}
                  mih={42}
                >
                  Закрыть
                </Button>
              )}
            </Group>
          </Stack>
        </Box>
      </Stack>
    </SafeModal>
  );
}
