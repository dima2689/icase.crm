import { useEffect, useMemo, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ActionIcon,
  Alert,
  Autocomplete,
  Badge,
  Box,
  Button,
  Checkbox,
  Chip,
  Group,
  Image,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { Dropzone } from '@mantine/dropzone';
import { notifications } from '@mantine/notifications';
import {
  AlertTriangle,
  Camera,
  Clock,
  Droplets,
  History,
  ImagePlus,
  KeyRound,
  MessageCircle,
  Printer,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { useCustomerLookup, useShopSettings } from '../../api/pos';
import {
  addRepairWorkAction,
  useCreateRepair,
  useServicePriceCatalog,
  useUpdateRepairIntake,
  useUploadRepairPhoto,
} from '../../api/repairs';
import type {
  PendingClientContext,
  RepairRecord,
  StaffProfile,
  StorePoint,
  UploadedDevicePhoto,
} from '../../api/types';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import { CameraScannerModal } from '../../components/scanner/CameraScannerModal';
import { useFeatureFlag } from '../../core/flags';
import { MoneyInput, SafeModal, SafeMultiSelect, SafeSelect } from '../../core/ui';
import {
  learnRepairTacFromSavedOrder,
  normalizeRepairScanInput,
  resolveRepairImeiRecognition,
  type RepairImeiRecognitionResult,
} from '../../features/repairs/utils/repairImeiLookup';
import {
  buildRepairLegalDisclaimer,
  calculateRepairIntakeTotals,
  computeRepairDueDateIso,
  NO_POWER_CONDITION_CHIP,
  NO_SERIAL_PLACEHOLDER,
  parseProblemField,
  parseRepairRecordToIntakeSnapshot,
  PASSCODE_NOT_PROVIDED_LABEL,
  REPAIR_CONDITION_CHIPS,
  REPAIR_DUE_DATE_PRESETS,
  REPAIR_FAULT_GROUPS,
  REPAIR_KIT_CHIPS,
  serializeAppearanceField,
  serializeDevicePassField,
  serializeKitField,
  toggleFaultChipInProblemText,
  toggleKitChipSelection,
  WATER_DAMAGE_CHIP,
  type RepairConditionChip,
  type RepairKitChip,
} from '../../features/repairs/utils/repairIntakeCodec';
import { playScannerBeep, useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { useResponsive } from '../../hooks/useResponsive';
import {
  normalizeWarrantyCode,
  useWarrantyLookup,
  type PendingWarrantyRepairDraft,
} from '../../hooks/useWarrantyLookup';
import { repairToIntakeActPrintData } from '../../services/printing/presets';
import { printRepairActA4 } from '../../services/printing/printEngine';
import { useServicesCatalog } from '../../services/servicesCatalog';
import {
  queryServerDeviceLookup,
  syncServerDeviceHints,
} from '../../services/stock/serverDeviceLookup';
import {
  isAccessoryOrSparePartName,
  preloadGsmaTacDatabase,
} from '../../services/stock/tacDatabase';
import { formatMoney, formatPhoneDisplay, generateUuid } from '../../utils/format';
import { IOS_SAFE_IMAGE_ACCEPT_MIMES } from '../../utils/imageCompression';
import {
  buildTelegramPhoneLink,
  buildWhatsAppLink,
  copyTextToClipboardSafe,
  normalizeMessengerPhone,
} from '../../utils/messengerLinks';
import {
  CreateRepairSchema,
  type CreateRepairFormValues,
} from '../../validators/repair.schema';

const MAX_REPAIR_PHOTOS = 5;

const BRAND_FILTER_OPTIONS = [
  { value: 'all', label: 'Все бренды' },
  { value: 'Apple', label: 'Apple' },
  { value: 'Samsung', label: 'Samsung' },
  { value: 'Xiaomi', label: 'Xiaomi / Redmi / Poco' },
  { value: 'Dyson', label: 'Dyson' },
  { value: 'Honor', label: 'Honor / Huawei' },
  { value: 'Realme', label: 'Realme / OnePlus' },
  { value: 'Other', label: 'Ноутбуки / Другое' },
] as const;

const DEVICE_CATALOG_BY_BRAND: ReadonlyArray<{ brand: string; model: string }> = [
  { brand: 'Apple', model: 'Apple iPhone 16 Pro Max' },
  { brand: 'Apple', model: 'Apple iPhone 16 Pro' },
  { brand: 'Apple', model: 'Apple iPhone 16 Plus' },
  { brand: 'Apple', model: 'Apple iPhone 16' },
  { brand: 'Apple', model: 'Apple iPhone 16e' },
  { brand: 'Apple', model: 'Apple iPhone 15 Pro Max' },
  { brand: 'Apple', model: 'Apple iPhone 15 Pro' },
  { brand: 'Apple', model: 'Apple iPhone 15 Plus' },
  { brand: 'Apple', model: 'Apple iPhone 15' },
  { brand: 'Apple', model: 'Apple iPhone 14 Pro Max' },
  { brand: 'Apple', model: 'Apple iPhone 14 Pro' },
  { brand: 'Apple', model: 'Apple iPhone 14' },
  { brand: 'Apple', model: 'Apple iPhone 13 Pro Max' },
  { brand: 'Apple', model: 'Apple iPhone 13 Pro' },
  { brand: 'Apple', model: 'Apple iPhone 13' },
  { brand: 'Apple', model: 'Apple iPhone 12 Pro' },
  { brand: 'Apple', model: 'Apple iPhone 12' },
  { brand: 'Apple', model: 'Apple iPhone 11' },
  { brand: 'Apple', model: 'Apple iPad Pro 11"' },
  { brand: 'Apple', model: 'Apple iPad Air' },
  { brand: 'Apple', model: 'Apple MacBook Air M2' },
  { brand: 'Apple', model: 'Apple MacBook Pro 14"' },
  { brand: 'Apple', model: 'Apple Watch Series 9' },
  { brand: 'Apple', model: 'Apple AirPods Pro 2' },
  { brand: 'Samsung', model: 'Samsung Galaxy S25 Ultra' },
  { brand: 'Samsung', model: 'Samsung Galaxy S24 Ultra' },
  { brand: 'Samsung', model: 'Samsung Galaxy S24' },
  { brand: 'Samsung', model: 'Samsung Galaxy S23 Ultra' },
  { brand: 'Samsung', model: 'Samsung Galaxy A55' },
  { brand: 'Samsung', model: 'Samsung Galaxy A35' },
  { brand: 'Samsung', model: 'Samsung Galaxy Z Flip 6' },
  { brand: 'Xiaomi', model: 'Xiaomi 14T Pro' },
  { brand: 'Xiaomi', model: 'Redmi Note 13 Pro' },
  { brand: 'Xiaomi', model: 'Poco X6 Pro' },
  { brand: 'Dyson', model: 'Dyson Airwrap HS05' },
  { brand: 'Dyson', model: 'Dyson Supersonic HD07' },
  { brand: 'Dyson', model: 'Dyson V15 Detect' },
  { brand: 'Honor', model: 'Honor 200 Pro' },
  { brand: 'Honor', model: 'Huawei Pura 70' },
  { brand: 'Realme', model: 'Realme 12 Pro+' },
  { brand: 'Realme', model: 'OnePlus 12' },
  { brand: 'Other', model: 'Ноутбук ASUS / Lenovo' },
  { brand: 'Other', model: 'Sony PlayStation 5 (DualSense)' },
];

const DEFAULT_VALUES: CreateRepairFormValues = {
  customerPhone: '',
  customerName: '',
  device: '',
  imei: '',
  devicePass: '',
  kit: 'Только устройство',
  problem: '',
  appearance: '',
  estimate: 0,
  dueDate: '',
};

type SubmitIntent = 'save' | 'save_and_print';

export interface CreateRepairModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  currentStore: StorePoint | null;
  initialCustomer?: PendingClientContext | null;
  initialWarrantyDraft?: PendingWarrantyRepairDraft | null;
  pastRepairs?: readonly RepairRecord[];
  editingRepair?: RepairRecord | null;
}

export function CreateRepairModal({
  opened,
  onClose,
  staff,
  currentStore,
  initialCustomer,
  initialWarrantyDraft,
  pastRepairs = [],
  editingRepair = null,
}: CreateRepairModalProps) {
  const { isMobile } = useResponsive();
  const smartBentoEnabled = useFeatureFlag('enableRepairSmartIntake');
  const shopSettingsQuery = useShopSettings();
  const requestIdRef = useRef<string>(generateUuid());
  const submitIntentRef = useRef<SubmitIntent>('save');

  const isEditMode = Boolean(editingRepair);

  const [selectedBrand, setSelectedBrand] = useState<string>('all');
  const [photos, setPhotos] = useState<UploadedDevicePhoto[]>([]);
  const [selectedKitChips, setSelectedKitChips] = useState<RepairKitChip[]>([
    'Только устройство',
  ]);
  const [customKitNote, setCustomKitNote] = useState<string>('');

  const [conditionChips, setConditionChips] = useState<RepairConditionChip[]>([]);
  const [customAppearanceNote, setCustomAppearanceNote] = useState<string>('');
  const [fmiDisabled, setFmiDisabled] = useState<boolean>(false);
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [passcodeNotProvided, setPasscodeNotProvided] = useState<boolean>(false);
  const [duePresetLabel, setDuePresetLabel] = useState<string>('');

  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [servicesCostRub, setServicesCostRub] = useState<number>(0);
  const [partsCostRub, setPartsCostRub] = useState<number>(0);
  const [prepaymentRub, setPrepaymentRub] = useState<number>(0);
  const [prepayMethod, setPrepayMethod] = useState<'cash' | 'card' | 'sbp'>('cash');

  const [cameraOpen, setCameraOpen] = useState(false);
  const [printingReceipt, setPrintingReceipt] = useState(false);
  const [serverModelHint, setServerModelHint] = useState<string | null>(null);

  const autoRecognizedDeviceRef = useRef<string>('');
  const appliedDossierCodeRef = useRef<string>('');
  const lastServerDigitsRef = useRef<string>('');

  const { activeServices: localCatalogServices } = useServicesCatalog();
  const dbServicesQuery = useServicePriceCatalog();

  const createRepairMutation = useCreateRepair(staff);
  const updateRepairIntakeMutation = useUpdateRepairIntake();
  const uploadPhotoMutation = useUploadRepairPhoto();

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    reset,
    formState: { errors },
  } = useForm<CreateRepairFormValues>({
    resolver: zodResolver(CreateRepairSchema),
    defaultValues: DEFAULT_VALUES,
  });

  const watchedPhone = watch('customerPhone');
  const watchedCustomerName = watch('customerName');
  const watchedDevice = watch('device');
  const watchedProblem = watch('problem');
  const watchedImei = watch('imei');
  const watchedDueDate = watch('dueDate');

  // Детерминированный парсинг выбранных чипсов неисправностей напрямую из `problem` (0 useEffect)
  const parsedProblem = useMemo(() => parseProblemField(watchedProblem), [watchedProblem]);

  // Детерминированный расчёт стоимости услуг + запчастей − предоплаты (0 useEffect, 0 NaN)
  const totals = useMemo(
    () =>
      calculateRepairIntakeTotals({
        servicesSum: servicesCostRub,
        partsCost: partsCostRub,
        prepayment: prepaymentRub,
      }),
    [servicesCostRub, partsCostRub, prepaymentRub],
  );

  const serializedKit = useMemo(
    () =>
      serializeKitField({
        kitChips: selectedKitChips,
        customKitNote,
      }),
    [selectedKitChips, customKitNote],
  );

  const serializedAppearance = useMemo(
    () =>
      serializeAppearanceField({
        conditionChips,
        customAppearanceNote,
        fmiDisabled,
        partsCost: totals.partsCostRub,
        prepayment: totals.prepaymentRub,
        duePresetLabel,
      }),
    [
      conditionChips,
      customAppearanceNote,
      fmiDisabled,
      totals.partsCostRub,
      totals.prepaymentRub,
      duePresetLabel,
    ],
  );

  const serializedDevicePass = useMemo(
    () =>
      serializeDevicePassField({
        passcode: passcodeInput,
        passcodeNotProvided,
      }),
    [passcodeInput, passcodeNotProvided],
  );

  const legalDisclaimer = useMemo(
    () =>
      buildRepairLegalDisclaimer({
        problem: watchedProblem,
        appearance: serializedAppearance,
      }),
    [watchedProblem, serializedAppearance],
  );

  const scanInfo = useMemo(() => normalizeRepairScanInput(watchedImei), [watchedImei]);
  const normalizedLookupCode =
    !scanInfo.isNoSerialPlaceholder && !scanInfo.isEsimEid
      ? normalizeWarrantyCode(scanInfo.normalizedCode)
      : '';

  const warrantyHistoryLookup = useWarrantyLookup(
    opened && !isEditMode && !initialWarrantyDraft && normalizedLookupCode.length >= 6
      ? normalizedLookupCode
      : '',
    {
      staff,
      stores: currentStore ? [currentStore] : [],
    },
  );

  const recognition: RepairImeiRecognitionResult = useMemo(
    () =>
      resolveRepairImeiRecognition(watchedImei, {
        excludeRepairId: editingRepair?.id ?? null,
        warrantyDossier: warrantyHistoryLookup.dossier,
        pastRepairs,
      }),
    [watchedImei, editingRepair?.id, warrantyHistoryLookup.dossier, pastRepairs],
  );

  const recognizedBadgeLabel = recognition.recognizedBadgeText ?? serverModelHint;

  const customerLookupQuery = useCustomerLookup(watchedPhone);
  useEffect(() => {
    if (!opened || isEditMode) return;
    const found = customerLookupQuery.data;
    if (found?.name && !getValues('customerName').trim()) {
      setValue('customerName', found.name, { shouldValidate: true });
    }
  }, [opened, isEditMode, customerLookupQuery.data, getValues, setValue]);

  // Инициализация состояния при открытии модалки (создание / гарантия / редактирование)
  useEffect(() => {
    if (!opened) return;
    requestIdRef.current = generateUuid();
    submitIntentRef.current = 'save';
    setCameraOpen(false);
    setPrintingReceipt(false);
    setServerModelHint(null);
    setSelectedBrand('all');
    setPrepayMethod('cash');
    autoRecognizedDeviceRef.current = '';
    appliedDossierCodeRef.current = '';
    lastServerDigitsRef.current = '';

    if (editingRepair) {
      const snap = parseRepairRecordToIntakeSnapshot(editingRepair);
      reset({
        customerPhone: editingRepair.customerPhone
          ? formatPhoneDisplay(editingRepair.customerPhone)
          : '',
        customerName:
          editingRepair.customerName && editingRepair.customerName !== 'Без имени'
            ? editingRepair.customerName
            : '',
        device: editingRepair.device || '',
        imei: editingRepair.imei || '',
        devicePass: editingRepair.devicePass || '',
        kit: editingRepair.kit || 'Только устройство',
        problem: editingRepair.problem || '',
        appearance: editingRepair.appearance || '',
        estimate: snap.totalEstimateRub,
        dueDate: editingRepair.dueDate ? editingRepair.dueDate.slice(0, 10) : '',
      });
      setSelectedKitChips(snap.kitChips);
      setCustomKitNote(snap.customKitNote);
      setConditionChips(snap.conditionChips);
      setCustomAppearanceNote(snap.customAppearanceNote);
      setFmiDisabled(snap.fmiDisabled);
      setPasscodeInput(snap.passcode);
      setPasscodeNotProvided(snap.passcodeNotProvided);
      setDuePresetLabel(snap.duePresetLabel);
      setSelectedServiceIds([]);
      setServicesCostRub(snap.servicesSumRub);
      setPartsCostRub(snap.partsCostRub);
      setPrepaymentRub(snap.prepaymentRub);
      setPhotos([]);
    } else if (initialWarrantyDraft) {
      const snap = parseRepairRecordToIntakeSnapshot({
        problem: initialWarrantyDraft.warrantyNote || '',
        kit: initialWarrantyDraft.kit || 'Только устройство',
        appearance: '',
        devicePass: '',
        estimate: 0,
        computedTotal: 0,
        paidAmount: 0,
        services: [],
        parts: [],
      });
      reset({
        ...DEFAULT_VALUES,
        customerPhone: initialWarrantyDraft.customerPhone
          ? formatPhoneDisplay(initialWarrantyDraft.customerPhone)
          : '',
        customerName:
          initialWarrantyDraft.customerName &&
          initialWarrantyDraft.customerName !== 'Без имени'
            ? initialWarrantyDraft.customerName
            : '',
        device: initialWarrantyDraft.device || '',
        imei: initialWarrantyDraft.imei || '',
        kit: initialWarrantyDraft.kit?.trim() || 'Только устройство',
        problem: initialWarrantyDraft.warrantyNote || '',
        estimate: 0,
      });
      setSelectedKitChips(snap.kitChips);
      setCustomKitNote(snap.customKitNote);
      setConditionChips([]);
      setCustomAppearanceNote('');
      setFmiDisabled(false);
      setPasscodeInput('');
      setPasscodeNotProvided(false);
      setDuePresetLabel('');
      setSelectedServiceIds([]);
      setServicesCostRub(0);
      setPartsCostRub(0);
      setPrepaymentRub(0);
      setPhotos([]);
    } else {
      reset({
        ...DEFAULT_VALUES,
        customerPhone: initialCustomer?.phone
          ? formatPhoneDisplay(initialCustomer.phone)
          : '',
        customerName:
          initialCustomer?.name && initialCustomer.name !== 'Без имени'
            ? initialCustomer.name
            : '',
      });
      setSelectedKitChips(['Только устройство']);
      setCustomKitNote('');
      setConditionChips([]);
      setCustomAppearanceNote('');
      setFmiDisabled(false);
      setPasscodeInput('');
      setPasscodeNotProvided(false);
      setDuePresetLabel('');
      setSelectedServiceIds([]);
      setServicesCostRub(0);
      setPartsCostRub(0);
      setPrepaymentRub(0);
      setPhotos([]);
    }

    void preloadGsmaTacDatabase();
    void syncServerDeviceHints();
  }, [opened, editingRepair, initialCustomer, initialWarrantyDraft, reset]);

  const applyRecognitionAutofill = (rec: RepairImeiRecognitionResult) => {
    if (rec.autoFillModel) {
      const currentDevice = getValues('device').trim();
      const canSetDevice =
        !currentDevice ||
        currentDevice === autoRecognizedDeviceRef.current ||
        rec.autoFillModel.toLowerCase().startsWith(currentDevice.toLowerCase());
      if (canSetDevice && currentDevice !== rec.autoFillModel) {
        autoRecognizedDeviceRef.current = rec.autoFillModel;
        setValue('device', rec.autoFillModel, { shouldDirty: true, shouldValidate: true });
      }
    }

    if (
      rec.autoFillCustomerPhone &&
      !getValues('customerPhone').replace(/\D+/g, '').trim()
    ) {
      setValue('customerPhone', rec.autoFillCustomerPhone, {
        shouldDirty: true,
        shouldValidate: true,
      });
    }

    if (rec.autoFillCustomerName && !getValues('customerName').trim()) {
      setValue('customerName', rec.autoFillCustomerName, {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
  };

  const handleImeiOrSerialInput = (rawVal: string, interKeyMs?: number) => {
    const trimmed = String(rawVal ?? '');
    if (!trimmed.trim()) {
      setServerModelHint(null);
      setValue('imei', '', { shouldDirty: true, shouldValidate: true });
      return;
    }

    const scan = normalizeRepairScanInput(trimmed, { interKeyMs });
    if (scan.isEsimEid) {
      playScannerBeep('error');
      notifications.show({
        color: 'orange',
        title: 'Отсканирован EID (eSIM, 32 цифры)',
        message: 'Отсканируйте штрихкод IMEI (15 цифр) или серийный номер S/N устройства',
      });
      setValue('imei', '', { shouldValidate: true });
      return;
    }

    const nextValue = !/\s/.test(trimmed.trim()) ? scan.normalizedCode : trimmed;
    setValue('imei', nextValue, { shouldDirty: true, shouldValidate: true });

    if (!isEditMode && !initialWarrantyDraft) {
      const immediateRec = resolveRepairImeiRecognition(nextValue, {
        interKeyMs,
        excludeRepairId: null,
        warrantyDossier: warrantyHistoryLookup.dossier,
        pastRepairs,
      });
      applyRecognitionAutofill(immediateRec);
    }
  };

  // Глобальный перехват USB / Bluetooth 2D-сканера в модалке приёма ремонта
  useBarcodeScanner({
    enabled: opened && !cameraOpen,
    minLength: 8,
    onScan: (scanned) => {
      playScannerBeep('success');
      handleImeiOrSerialInput(scanned, 10);
    },
  });

  // Асинхронная дозагрузка истории продаж / склада из Supabase dossier (однократно на код)
  useEffect(() => {
    if (!opened || isEditMode || initialWarrantyDraft) return;
    const dossier = warrantyHistoryLookup.dossier;
    if (!dossier || dossier.status === 'not_found') return;
    const dossierKey = `${dossier.normalizedCode}:${dossier.sale?.saleId ?? ''}:${dossier.device?.model ?? ''}`;
    if (appliedDossierCodeRef.current === dossierKey) return;
    appliedDossierCodeRef.current = dossierKey;

    const rec = resolveRepairImeiRecognition(getValues('imei'), {
      warrantyDossier: dossier,
      pastRepairs,
    });
    applyRecognitionAutofill(rec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, isEditMode, initialWarrantyDraft, warrantyHistoryLookup.dossier]);

  // Асинхронный серверный fallback `public.device_lookup` для редких 15-значных IMEI
  useEffect(() => {
    if (!opened || isEditMode || initialWarrantyDraft) return;
    if (!scanInfo.is15DigitImei || !scanInfo.imeiDigits) return;
    if (recognition.autoFillModel) return;
    if (lastServerDigitsRef.current === scanInfo.imeiDigits) return;
    lastServerDigitsRef.current = scanInfo.imeiDigits;

    let cancelled = false;
    void (async () => {
      const serverHit = await queryServerDeviceLookup(scanInfo.imeiDigits);
      if (cancelled || !serverHit) return;
      const rawServerName = serverHit.existingUnit?.name || serverHit.modelName;
      const serverModel = [serverHit.brand, rawServerName]
        .filter(Boolean)
        .join(' ')
        .replace(/^(Apple)\s+Apple\s+/i, '$1 ')
        .replace(/^(Samsung)\s+Samsung\s+/i, '$1 ')
        .trim();
      if (!serverModel || isAccessoryOrSparePartName(serverModel)) return;
      const latestDevice = getValues('device').trim();
      if (
        (!latestDevice || latestDevice === autoRecognizedDeviceRef.current) &&
        latestDevice !== serverModel
      ) {
        autoRecognizedDeviceRef.current = serverModel;
        setValue('device', serverModel, { shouldDirty: true, shouldValidate: true });
        setServerModelHint(`Модель определена по базе IMEI: ${serverModel}`);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    opened,
    isEditMode,
    initialWarrantyDraft,
    scanInfo.is15DigitImei,
    scanInfo.imeiDigits,
    recognition.autoFillModel,
    getValues,
    setValue,
  ]);

  const handleApplyRepeatRepairAutofill = () => {
    const rep = recognition.repeatRepairMatch;
    if (!rep) return;
    if (rep.device) {
      autoRecognizedDeviceRef.current = rep.device;
      setValue('device', rep.device, { shouldDirty: true, shouldValidate: true });
    }
    if (rep.customerPhone) {
      setValue('customerPhone', rep.customerPhone, { shouldDirty: true, shouldValidate: true });
    }
    if (rep.customerName) {
      setValue('customerName', rep.customerName, { shouldDirty: true, shouldValidate: true });
    }
    notifications.show({
      color: 'teal',
      title: 'Данные подставлены',
      message: `Модель и контакты перенесены из прошлого заказа №${rep.repairNum}`,
    });
  };

  const filteredDeviceSuggestions = useMemo(() => {
    const base =
      selectedBrand === 'all'
        ? DEVICE_CATALOG_BY_BRAND
        : DEVICE_CATALOG_BY_BRAND.filter((item) => item.brand === selectedBrand);
    return Array.from(new Set(base.map((item) => item.model)));
  }, [selectedBrand]);

  const availableRepairServices = useMemo(() => {
    const map = new Map<string, { id: string; name: string; category: string; price: number }>();
    for (const svc of localCatalogServices) {
      map.set(`local:${svc.id}`, {
        id: `local:${svc.id}`,
        name: svc.name,
        category: svc.category,
        price: svc.price,
      });
    }
    const localNames = new Set(localCatalogServices.map((x) => x.name.trim().toLowerCase()));
    for (const dbSvc of dbServicesQuery.data ?? []) {
      if (localNames.has(dbSvc.name.trim().toLowerCase())) continue;
      map.set(`db:${dbSvc.id}`, {
        id: `db:${dbSvc.id}`,
        name: dbSvc.name,
        category: 'Ремонт и диагностика',
        price: dbSvc.price,
      });
    }
    return Array.from(map.values());
  }, [localCatalogServices, dbServicesQuery.data]);

  const handleSelectCatalogServices = (nextIds: string[]) => {
    const prevCatalogSum = selectedServiceIds.reduce((acc, id) => {
      const hit = availableRepairServices.find((x) => x.id === id);
      return acc + (hit?.price ?? 0);
    }, 0);
    const nextCatalogSum = nextIds.reduce((acc, id) => {
      const hit = availableRepairServices.find((x) => x.id === id);
      return acc + (hit?.price ?? 0);
    }, 0);

    setSelectedServiceIds(nextIds);
    const manualServicesDelta = Math.max(0, servicesCostRub - prevCatalogSum);
    const updatedServicesRub = manualServicesDelta + nextCatalogSum;
    setServicesCostRub(updatedServicesRub);
    setValue('estimate', updatedServicesRub + partsCostRub, {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  const handleToggleFaultChip = (chipLabel: string) => {
    const nextProblem = toggleFaultChipInProblemText(getValues('problem'), chipLabel);
    setValue('problem', nextProblem, { shouldDirty: true, shouldValidate: true });
  };

  const handleKitChipsChange = (nextRaw: string[]) => {
    const next = toggleKitChipSelection(selectedKitChips, nextRaw);
    setSelectedKitChips(next);
    setValue(
      'kit',
      serializeKitField({ kitChips: next, customKitNote }),
      { shouldDirty: true },
    );
  };

  const handleSelectDuePreset = (presetLabel: string, offsetDays: number) => {
    const targetIso = computeRepairDueDateIso(offsetDays);
    setDuePresetLabel(presetLabel);
    setValue('dueDate', targetIso, { shouldDirty: true });
  };

  const handleQuickMessengerOpen = async (channel: 'whatsapp' | 'telegram') => {
    const normPhone = normalizeMessengerPhone(watchedPhone);
    if (!normPhone) {
      notifications.show({
        color: 'orange',
        title: 'Укажите телефон клиента',
        message: 'Введите 10 цифр номера телефона перед открытием чата',
      });
      return;
    }
    const storeTitle = currentStore?.name
      ? `${shopSettingsQuery.data?.shopName || 'iCase'} (${currentStore.name})`
      : shopSettingsQuery.data?.shopName || 'iCase';
    const greeting = `Здравствуйте${watchedCustomerName.trim() ? `, ${watchedCustomerName.trim()}` : ''}! Сервисный центр ${storeTitle}${watchedDevice.trim() ? ` по поводу ремонта ${watchedDevice.trim()}` : ''}.`;

    if (channel === 'whatsapp') {
      const url = buildWhatsAppLink(watchedPhone, greeting);
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }

    const tgUrl = buildTelegramPhoneLink(watchedPhone);
    if (tgUrl) {
      await copyTextToClipboardSafe(greeting);
      notifications.show({
        color: 'blue',
        title: 'Приветствие скопировано',
        message: `Открыт чат Telegram +${normPhone} — вставьте текст сообщения.`,
      });
      window.open(tgUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleDropPhotos = async (files: File[]) => {
    const remainingSlots = MAX_REPAIR_PHOTOS - photos.length;
    if (remainingSlots <= 0) {
      notifications.show({
        color: 'orange',
        title: 'Лимит фотографий',
        message: `Можно прикрепить не более ${MAX_REPAIR_PHOTOS} фото состояния до ремонта`,
      });
      return;
    }

    const slice = files.slice(0, remainingSlots);
    for (const file of slice) {
      try {
        const uploaded = await uploadPhotoMutation.mutateAsync(file);
        setPhotos((prev) => [...prev, uploaded]);
      } catch (err) {
        notifications.show({
          color: 'red',
          title: 'Ошибка сжатия / загрузки фото',
          message: err instanceof Error ? err.message : 'Проверьте формат изображения',
        });
      }
    }
  };

  const photosRef = useRef(photos);
  photosRef.current = photos;
  useEffect(() => {
    return () => {
      for (const photo of photosRef.current) {
        if (photo.previewUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(photo.previewUrl);
        }
      }
    };
  }, []);

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => {
      const found = prev.find((p) => p.id === id);
      if (found?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(found.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const isSubmitting =
    createRepairMutation.isPending ||
    updateRepairIntakeMutation.isPending ||
    printingReceipt;

  const executeIntakeSubmit = async (
    values: CreateRepairFormValues,
    intent: SubmitIntent,
  ) => {
    if (isSubmitting) return;
    if (!currentStore && !editingRepair) {
      notifications.show({
        color: 'red',
        title: 'Точка не выбрана',
        message: 'Выберите торговую точку перед приёмкой устройства в ремонт',
      });
      return;
    }

    if (totals.isOverpaid) {
      notifications.show({
        color: 'orange',
        title: 'Проверьте сумму предоплаты',
        message: 'Предоплата не может превышать общую стоимость работ и запчастей',
      });
      return;
    }

    const finalImei = values.imei.trim();
    const finalKit = serializedKit;
    const finalAppearance = serializedAppearance;
    const finalDevicePass = serializedDevicePass;
    const finalEstimateRub = totals.totalEstimateRub;

    try {
      let savedRecord: RepairRecord;

      if (editingRepair) {
        await updateRepairIntakeMutation.mutateAsync({
          repairId: editingRepair.id,
          customerId: editingRepair.customerId,
          customerPhone: values.customerPhone,
          customerName: values.customerName,
          device: values.device,
          imei: finalImei,
          devicePass: finalDevicePass,
          kit: finalKit,
          problem: values.problem,
          appearance: finalAppearance,
          estimate: finalEstimateRub,
          dueDate: values.dueDate,
        });

        savedRecord = {
          ...editingRepair,
          customerName: values.customerName.trim(),
          customerPhone: formatPhoneDisplay(values.customerPhone),
          device: values.device.trim(),
          imei: finalImei,
          devicePass: finalDevicePass,
          kit: finalKit,
          problem: values.problem.trim(),
          appearance: finalAppearance,
          estimate: finalEstimateRub,
          computedTotal:
            (editingRepair.services?.length ?? 0) > 0 || (editingRepair.parts ?? []).some((p) => !p.returned)
              ? editingRepair.computedTotal
              : finalEstimateRub,
          dueDate: values.dueDate || null,
        };

        learnRepairTacFromSavedOrder({
          imei: finalImei,
          deviceModel: values.device,
        });

        notifications.show({
          color: 'teal',
          title: `Заказ №${editingRepair.num} обновлён`,
          message: 'Данные приёмки, осмотра и стоимости сохранены',
        });
      } else {
        const created = await createRepairMutation.mutateAsync({
          requestId: requestIdRef.current,
          point: currentStore!,
          customerPhone: values.customerPhone,
          customerName: values.customerName,
          device: values.device,
          imei: finalImei,
          devicePass: finalDevicePass,
          kit: finalKit,
          problem: values.problem,
          appearance: finalAppearance,
          estimate: finalEstimateRub,
          prepay: totals.prepaymentRub,
          prepayMethod,
          dueDate: values.dueDate,
          uploadedPhotos: photos,
        });

        if (selectedServiceIds.length > 0) {
          for (const sid of selectedServiceIds) {
            const svc = availableRepairServices.find((x) => x.id === sid);
            if (!svc) continue;
            try {
              await addRepairWorkAction({
                repairId: created.id,
                name: svc.name,
                price: svc.price,
                serviceId: sid.startsWith('db:') ? sid.slice(3) : null,
              });
            } catch {
              // предварительная сумма уже сохранена в estimate
            }
          }
        }

        learnRepairTacFromSavedOrder({
          imei: finalImei,
          deviceModel: values.device,
        });

        savedRecord = created;

        notifications.show({
          color: 'teal',
          title: `Заказ №${created.num} принят в ремонт`,
          message: `${created.device} зарегистрирован в точке «${currentStore!.name}»`,
        });
      }

      if (intent === 'save_and_print') {
        setPrintingReceipt(true);
        try {
          await printRepairActA4([
            repairToIntakeActPrintData(
              savedRecord,
              currentStore?.name || savedRecord.pointName || 'iCase',
            ),
          ]);
        } catch {
          // уведомление об ошибке печати показано printEngine
        } finally {
          setPrintingReceipt(false);
        }
      }

      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: isEditMode ? 'Не удалось обновить заказ' : 'Не удалось создать заказ на ремонт',
        message: err instanceof Error ? err.message : 'Проверьте заполнение обязательных полей',
      });
    }
  };

  const onFormValid = async (values: CreateRepairFormValues) => {
    const intent = submitIntentRef.current;
    submitIntentRef.current = 'save';
    await executeIntakeSubmit(values, intent);
  };

  const isClientPhoneReady = Boolean(normalizeMessengerPhone(watchedPhone));

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size={smartBentoEnabled ? 'xl' : 'lg'}
      title={
        <Group gap="xs" wrap="nowrap">
          {initialWarrantyDraft ? (
            <ShieldCheck size={18} color="#0D9488" />
          ) : (
            <Wrench size={18} color="#2563EB" />
          )}
          <Text fw={700} size="md">
            {isEditMode
              ? `Редактирование приёмки №${editingRepair?.num}`
              : initialWarrantyDraft
                ? 'Принять устройство в гарантийный ремонт'
                : 'Быстрая приёмка устройства в ремонт'}
          </Text>
          {legalDisclaimer.hasWaterDamage && (
            <Badge size="xs" color="orange" variant="filled">
              После влаги
            </Badge>
          )}
        </Group>
      }
    >
      <form
        onSubmit={handleSubmit(onFormValid)}
        noValidate
        className="crm-modal-form"
      >
        <Stack gap="sm" className="crm-modal-body">
          {initialWarrantyDraft && (
            <Alert
              variant="light"
              color="teal"
              py={8}
              icon={<ShieldCheck size={16} />}
              title="Гарантийное обращение из чекера IMEI"
            >
              Данные устройства, IMEI и клиента подставлены автоматически. Отметьте симптомы и
              состояние корпуса при приёме.
            </Alert>
          )}

          <SimpleGrid
            cols={{ base: 1, md: smartBentoEnabled ? 2 : 1 }}
            spacing="md"
            style={{ alignItems: 'start' }}
          >
            {/* ══ ЛЕВАЯ КОЛОНКА: Устройство (IMEI №1), Модель/Комплект, Клиент, Сроки ══ */}
            <Stack gap="sm">
              {/* 1. IMEI / S/N — самое первое поле формы */}
              <Paper
                p="sm"
                radius="md"
                withBorder
                style={{ borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' }}
              >
                <Stack gap={6}>
                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    <Group gap={6} align="center">
                      <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                        1. IMEI / Серийный номер
                      </Text>
                      {scanInfo.luhnValid === true && (
                        <Badge size="xs" color="teal" variant="light">
                          ✓ Luhn OK
                        </Badge>
                      )}
                      {scanInfo.luhnValid === false && (
                        <Badge size="xs" color="orange" variant="light">
                          Проверьте Luhn
                        </Badge>
                      )}
                    </Group>

                    <Button
                      type="button"
                      size="compact-xs"
                      variant={scanInfo.isNoSerialPlaceholder ? 'filled' : 'subtle'}
                      color={scanInfo.isNoSerialPlaceholder ? 'gray' : 'blue'}
                      onClick={() => {
                        const nextVal = scanInfo.isNoSerialPlaceholder
                          ? ''
                          : NO_SERIAL_PLACEHOLDER;
                        setValue('imei', nextVal, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }}
                    >
                      Без S/N
                    </Button>
                  </Group>

                  <Controller
                    control={control}
                    name="imei"
                    render={({ field }) => (
                      <TextInput
                        placeholder="Скан или ввод IMEI / S/N"
                        aria-label="IMEI / Серийный номер"
                        data-autofocus={!isEditMode}
                        className="mono-imei"
                        value={field.value}
                        onChange={(e) => handleImeiOrSerialInput(e.currentTarget.value)}
                        onBlur={() => {
                          field.onBlur();
                          if (field.value?.trim()) {
                            handleImeiOrSerialInput(field.value);
                          }
                        }}
                        rightSectionWidth={64}
                        rightSection={
                          <Group gap={2} wrap="nowrap">
                            {field.value && (
                              <ActionIcon
                                variant="subtle"
                                color="gray"
                                size="sm"
                                aria-label="Очистить IMEI"
                                onClick={() => handleImeiOrSerialInput('')}
                              >
                                <X size={14} />
                              </ActionIcon>
                            )}
                            <Tooltip label="Сканировать камерой">
                              <ActionIcon
                                variant="subtle"
                                color="blue"
                                size="sm"
                                aria-label="Сканировать IMEI камерой"
                                onClick={() => setCameraOpen(true)}
                              >
                                <Camera size={15} />
                              </ActionIcon>
                            </Tooltip>
                          </Group>
                        }
                        error={errors.imei?.message}
                      />
                    )}
                  />

                  {/* Индикатор распознавания модели / покупки у нас / гарантии */}
                  {recognizedBadgeLabel && (
                    <Group gap={6} wrap="wrap" align="center">
                      <Badge
                        size="sm"
                        variant="light"
                        color={recognition.saleMatch?.isPossibleWarranty ? 'teal' : 'blue'}
                        leftSection={<Sparkles size={11} />}
                        data-testid="repair-imei-recognized-badge"
                      >
                        {recognizedBadgeLabel}
                      </Badge>
                    </Group>
                  )}

                  {recognition.saleMatch && (
                    <Alert
                      variant="light"
                      color={recognition.saleMatch.isPossibleWarranty ? 'teal' : 'blue'}
                      py={6}
                      px="xs"
                      icon={<ShieldCheck size={15} />}
                      data-testid="repair-sale-history-banner"
                    >
                      <Group justify="space-between" align="center" wrap="wrap" gap={4}>
                        <Text size="xs" fw={700}>
                          {recognition.saleMatch.badgeText}
                          {recognition.saleMatch.saleNum
                            ? ` (чек №${recognition.saleMatch.saleNum})`
                            : ''}
                        </Text>
                        {recognition.saleMatch.isPossibleWarranty && (
                          <Badge size="xs" color="teal" variant="filled">
                            Возможна гарантия (&lt; 365 дн.)
                          </Badge>
                        )}
                      </Group>
                    </Alert>
                  )}

                  {recognition.repeatRepairMatch && (
                    <Alert
                      variant="light"
                      color="orange"
                      py={6}
                      px="xs"
                      icon={<History size={15} />}
                      data-testid="repair-repeat-visit-banner"
                    >
                      <Stack gap={4}>
                        <Text size="xs" fw={700}>
                          {recognition.repeatRepairMatch.bannerText}
                        </Text>
                        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                          <Text size="11px" c="dimmed">
                            Заказ №{recognition.repeatRepairMatch.repairNum} ·{' '}
                            {recognition.repeatRepairMatch.device}
                          </Text>
                          <Button
                            type="button"
                            size="compact-xs"
                            variant="light"
                            color="orange"
                            onClick={handleApplyRepeatRepairAutofill}
                            data-testid="repair-repeat-autofill-btn"
                          >
                            Подставить клиента и модель
                          </Button>
                        </Group>
                      </Stack>
                    </Alert>
                  )}
                </Stack>
              </Paper>

              {/* 2. Бренд / Модель устройства и Комплектация */}
              <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                <Stack gap="xs">
                  <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                    2. Устройство и комплектация
                  </Text>

                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                    <SafeSelect
                      label="Бренд / категория"
                      size="sm"
                      searchable
                      allowDeselect={false}
                      value={selectedBrand}
                      onChange={(val) => setSelectedBrand(val || 'all')}
                      data={[...BRAND_FILTER_OPTIONS]}
                    />

                    <Controller
                      control={control}
                      name="device"
                      render={({ field }) => (
                        <Autocomplete
                          label="Модель устройства"
                          placeholder="iPhone 15 Pro, Dyson…"
                          withAsterisk
                          data={filteredDeviceSuggestions}
                          value={field.value}
                          onChange={field.onChange}
                          error={errors.device?.message}
                        />
                      )}
                    />
                  </SimpleGrid>

                  <Box>
                    <Text size="xs" fw={600} c="dimmed" mb={4}>
                      Комплектация при приёме
                    </Text>
                    <Chip.Group
                      multiple
                      value={selectedKitChips}
                      onChange={handleKitChipsChange}
                    >
                      <Group gap={6} wrap="wrap">
                        {REPAIR_KIT_CHIPS.map((kitChip) => (
                          <Chip
                            key={kitChip}
                            value={kitChip}
                            size="xs"
                            variant="light"
                            color="blue"
                          >
                            {kitChip}
                          </Chip>
                        ))}
                      </Group>
                    </Chip.Group>

                    <TextInput
                      mt={6}
                      size="xs"
                      placeholder="Дополнительно к комплекту (например: оригинальный чехол MagSafe)…"
                      value={customKitNote}
                      onChange={(e) => {
                        const val = e.currentTarget.value;
                        setCustomKitNote(val);
                        setValue(
                          'kit',
                          serializeKitField({
                            kitChips: selectedKitChips,
                            customKitNote: val,
                          }),
                          { shouldDirty: true },
                        );
                      }}
                    />
                  </Box>
                </Stack>
              </Paper>

              {/* 3. Клиент + быстрые иконки WhatsApp / Telegram */}
              <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                <Stack gap="xs">
                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    <Group gap={6} align="center">
                      <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                        3. Клиент
                      </Text>
                      {customerLookupQuery.data && (
                        <Badge
                          size="xs"
                          color="teal"
                          variant="light"
                          leftSection={<UserCheck size={11} />}
                        >
                          В базе клиентов
                        </Badge>
                      )}
                    </Group>

                    <Group gap={4} wrap="nowrap">
                      <Tooltip
                        label={
                          isClientPhoneReady
                            ? 'Открыть чат WhatsApp с клиентом'
                            : 'Сначала введите телефон клиента'
                        }
                      >
                        <ActionIcon
                          type="button"
                          size="sm"
                          variant="light"
                          color="green"
                          disabled={!isClientPhoneReady}
                          aria-label="Быстрый чат WhatsApp"
                          onClick={() => void handleQuickMessengerOpen('whatsapp')}
                        >
                          <MessageCircle size={14} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip
                        label={
                          isClientPhoneReady
                            ? 'Открыть чат Telegram с клиентом'
                            : 'Сначала введите телефон клиента'
                        }
                      >
                        <ActionIcon
                          type="button"
                          size="sm"
                          variant="light"
                          color="blue"
                          disabled={!isClientPhoneReady}
                          aria-label="Быстрый чат Telegram"
                          onClick={() => void handleQuickMessengerOpen('telegram')}
                        >
                          <Send size={14} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Group>

                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                    <Controller
                      control={control}
                      name="customerPhone"
                      render={({ field }) => (
                        <MaskedTextInput
                          label="Телефон клиента"
                          placeholder="+7 (000) 000-00-00"
                          maskPattern="+{7} (000) 000-00-00"
                          normalizeLeadingEight
                          withAsterisk
                          value={field.value}
                          onChange={(masked) => field.onChange(masked)}
                          error={errors.customerPhone?.message}
                        />
                      )}
                    />

                    <TextInput
                      label="Имя клиента"
                      placeholder="Алексей Смирнов"
                      withAsterisk
                      {...register('customerName')}
                      error={errors.customerName?.message}
                    />
                  </SimpleGrid>
                </Stack>
              </Paper>

              {/* 4. Обещанный срок готовности */}
              <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                <Stack gap={6}>
                  <Group gap={6} align="center">
                    <Clock size={14} color="#2563EB" />
                    <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                      4. Обещанный срок готовности
                    </Text>
                  </Group>

                  <Group gap={6} wrap="wrap">
                    {REPAIR_DUE_DATE_PRESETS.map((preset) => {
                      const targetIso = computeRepairDueDateIso(preset.offsetDays);
                      const isActive =
                        duePresetLabel === preset.label ||
                        (!duePresetLabel && watchedDueDate === targetIso && preset.offsetDays <= 1);
                      return (
                        <Chip
                          key={preset.id}
                          size="xs"
                          variant="light"
                          color="blue"
                          checked={isActive}
                          onChange={() =>
                            handleSelectDuePreset(preset.label, preset.offsetDays)
                          }
                        >
                          {preset.label}
                        </Chip>
                      );
                    })}
                  </Group>

                  <TextInput
                    size="xs"
                    type="date"
                    aria-label="Плановая дата готовности"
                    value={watchedDueDate}
                    onChange={(e) => {
                      setDuePresetLabel('');
                      setValue('dueDate', e.currentTarget.value, { shouldDirty: true });
                    }}
                  />
                </Stack>
              </Paper>
            </Stack>

            {/* ══ ПРАВАЯ КОЛОНКА: Чипсы симптомов, Осмотр/Доступ и Стоимость ══ */}
            <Stack gap="sm">
              {/* 1. Матрица типовых неисправностей в 1 клик */}
              <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                <Stack gap="xs">
                  <Group justify="space-between" align="center" wrap="wrap">
                    <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                      5. Матрица неисправностей в 1 клик
                    </Text>
                    {parsedProblem.selectedChips.length > 0 && (
                      <Badge size="xs" color="indigo" variant="light">
                        Выбрано: {parsedProblem.selectedChips.length}
                      </Badge>
                    )}
                  </Group>

                  <Stack gap={6}>
                    {REPAIR_FAULT_GROUPS.map((group) => (
                      <Box key={group.id}>
                        <Text size="11px" fw={600} c="dimmed" mb={3}>
                          {group.title}:
                        </Text>
                        <Group gap={5} wrap="wrap">
                          {group.chips.map((chipLabel) => {
                            const isWater = chipLabel === WATER_DAMAGE_CHIP;
                            const isChecked = parsedProblem.selectedChips.some(
                              (c) => c.toLowerCase() === chipLabel.toLowerCase(),
                            );
                            return (
                              <Chip
                                key={chipLabel}
                                size="xs"
                                variant={isWater && isChecked ? 'filled' : 'light'}
                                color={isWater ? 'orange' : 'indigo'}
                                checked={isChecked}
                                onChange={() => handleToggleFaultChip(chipLabel)}
                                data-testid={`repair-fault-chip-${chipLabel}`}
                              >
                                {isWater ? `⚠ ${chipLabel}` : chipLabel}
                              </Chip>
                            );
                          })}
                        </Group>
                      </Box>
                    ))}
                  </Stack>

                  <Textarea
                    label="Описание неисправности (со слов клиента)"
                    placeholder="Выберите чипсы выше или допишите детали неисправности вручную…"
                    withAsterisk
                    minRows={2}
                    autosize
                    {...register('problem')}
                    error={errors.problem?.message}
                  />
                </Stack>
              </Paper>

              {/* 2. Первичный осмотр и доступ (защита от претензий) */}
              <Paper
                p="sm"
                radius="md"
                withBorder
                style={{
                  borderColor: legalDisclaimer.requiresSpecialDisclaimer
                    ? '#FDBA74'
                    : '#E2E8F0',
                  backgroundColor: legalDisclaimer.requiresSpecialDisclaimer
                    ? '#FFFBEB'
                    : '#FFFFFF',
                }}
              >
                <Stack gap="xs">
                  <Group justify="space-between" align="center" wrap="wrap">
                    <Group gap={6} align="center">
                      <ShieldAlert
                        size={15}
                        color={
                          legalDisclaimer.requiresSpecialDisclaimer ? '#EA580C' : '#2563EB'
                        }
                      />
                      <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                        6. Первичный осмотр и доступ
                      </Text>
                    </Group>
                  </Group>

                  <Box>
                    <Text size="11px" fw={600} c="dimmed" mb={4}>
                      Внешнее состояние при приёме (защита от претензий):
                    </Text>
                    <Chip.Group
                      multiple
                      value={conditionChips}
                      onChange={(vals) => setConditionChips(vals as RepairConditionChip[])}
                    >
                      <Group gap={5} wrap="wrap">
                        {REPAIR_CONDITION_CHIPS.map((condChip) => {
                          const isNoPowerCond = condChip === NO_POWER_CONDITION_CHIP;
                          return (
                            <Chip
                              key={condChip}
                              value={condChip}
                              size="xs"
                              variant="light"
                              color={isNoPowerCond ? 'orange' : 'gray'}
                              data-testid={`repair-condition-chip-${condChip}`}
                            >
                              {condChip}
                            </Chip>
                          );
                        })}
                      </Group>
                    </Chip.Group>

                    <TextInput
                      mt={6}
                      size="xs"
                      placeholder="Дополнительные отметки внешнего вида (например: скол правого нижнего угла)…"
                      value={customAppearanceNote}
                      onChange={(e) => setCustomAppearanceNote(e.currentTarget.value)}
                    />
                  </Box>

                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
                    <Stack gap={4}>
                      <Group justify="space-between" align="center">
                        <Text size="xs" fw={600}>
                          Код-пароль устройства
                        </Text>
                        <Chip
                          size="xs"
                          variant="light"
                          color="gray"
                          checked={passcodeNotProvided}
                          onChange={(checked) => {
                            setPasscodeNotProvided(checked);
                            if (checked) {
                              setPasscodeInput('');
                            }
                          }}
                          data-testid="repair-passcode-not-provided-chip"
                        >
                          {PASSCODE_NOT_PROVIDED_LABEL}
                        </Chip>
                      </Group>
                      <TextInput
                        size="xs"
                        leftSection={<KeyRound size={13} />}
                        placeholder={
                          passcodeNotProvided
                            ? PASSCODE_NOT_PROVIDED_LABEL
                            : 'ПИН / графический код (например: 258085)'
                        }
                        disabled={passcodeNotProvided}
                        value={passcodeNotProvided ? '' : passcodeInput}
                        onChange={(e) => setPasscodeInput(e.currentTarget.value)}
                        aria-label="Код-пароль устройства"
                      />
                    </Stack>

                    <Paper
                      p="xs"
                      radius="sm"
                      withBorder
                      style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                    >
                      <Checkbox
                        size="xs"
                        label="FMI (Найти iPhone) отключён"
                        checked={fmiDisabled}
                        onChange={(e) => setFmiDisabled(e.currentTarget.checked)}
                        data-testid="repair-fmi-disabled-checkbox"
                      />
                    </Paper>
                  </SimpleGrid>

                  {legalDisclaimer.requiresSpecialDisclaimer && (
                    <Alert
                      color="orange"
                      variant="light"
                      py={6}
                      px="xs"
                      icon={
                        legalDisclaimer.hasWaterDamage ? (
                          <Droplets size={15} />
                        ) : (
                          <AlertTriangle size={15} />
                        )
                      }
                      data-testid="repair-legal-disclaimer-alert"
                    >
                      <Text size="11px" fw={600}>
                        В печатную квитанцию автоматически включён юридический дисклеймер о риске
                        скрытых дефектов (после влаги / без проверки функций).
                      </Text>
                    </Alert>
                  )}
                </Stack>
              </Paper>

              {/* 3. Работы, запчасти, предоплата и фото */}
              <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                <Stack gap="xs">
                  <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                    7. Работы, запчасти и финансы
                  </Text>

                  {!isEditMode && (
                    <SafeMultiSelect
                      size="xs"
                      label="Работы из справочника услуг"
                      placeholder="Выберите услуги — сумма работ подставится автоматически"
                      searchable
                      clearable
                      value={selectedServiceIds}
                      onChange={handleSelectCatalogServices}
                      data={availableRepairServices.map((svc) => ({
                        value: String(svc.id),
                        label: `${svc.name} — ${svc.price === 0 ? '0 ₽ (бесплатно)' : formatMoney(svc.price)}`,
                      }))}
                    />
                  )}

                  <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                    <MoneyInput
                      size="xs"
                      label="Работы / услуги"
                      placeholder="0"
                      value={servicesCostRub}
                      onChange={(safeVal) => {
                        setServicesCostRub(safeVal);
                        setValue('estimate', safeVal + partsCostRub, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }}
                    />

                    <MoneyInput
                      size="xs"
                      label="Запчасти"
                      placeholder="0"
                      value={partsCostRub}
                      onChange={(safeVal) => {
                        setPartsCostRub(safeVal);
                        setValue('estimate', servicesCostRub + safeVal, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }}
                    />

                    <MoneyInput
                      size="xs"
                      label="Предоплата"
                      placeholder="0"
                      value={prepaymentRub}
                      onChange={(safeVal) => setPrepaymentRub(safeVal)}
                      error={
                        totals.isOverpaid ? 'Больше общей суммы' : undefined
                      }
                    />
                  </SimpleGrid>

                  {!isEditMode && totals.prepaymentRub > 0 && (
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Text size="11px" c="dimmed" fw={600}>
                        Способ приёма предоплаты:
                      </Text>
                      <SegmentedControl
                        size="xs"
                        value={prepayMethod}
                        onChange={(v) => setPrepayMethod(v as 'cash' | 'card' | 'sbp')}
                        data={[
                          { label: 'Наличные', value: 'cash' },
                          { label: 'Карта', value: 'card' },
                          { label: 'СБП', value: 'sbp' },
                        ]}
                      />
                    </Group>
                  )}

                  {!isEditMode && (
                    <Box pt={2}>
                      <Group justify="space-between" align="center" mb={4}>
                        <Group gap={5}>
                          <ImagePlus size={14} color="#2563EB" />
                          <Text size="11px" fw={600} c="dimmed">
                            Фото до ремонта (до {MAX_REPAIR_PHOTOS} шт., JPEG)
                          </Text>
                        </Group>
                        <Badge
                          size="xs"
                          variant="light"
                          color={photos.length > 0 ? 'teal' : 'gray'}
                        >
                          {photos.length} / {MAX_REPAIR_PHOTOS}
                        </Badge>
                      </Group>

                      {photos.length < MAX_REPAIR_PHOTOS && (
                        <Dropzone
                          onDrop={(files) => void handleDropPhotos(files)}
                          onReject={() => {
                            notifications.show({
                              color: 'orange',
                              title: 'Формат файла не поддерживается',
                              message: 'Выберите фото JPEG, PNG или WebP (до 15 МБ).',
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
                            mih={28}
                            style={{ pointerEvents: 'none' }}
                          >
                            <Dropzone.Accept>
                              <Upload size={15} color="#2563EB" />
                            </Dropzone.Accept>
                            <Dropzone.Reject>
                              <X size={15} color="#EF4444" />
                            </Dropzone.Reject>
                            <Dropzone.Idle>
                              <ImagePlus size={15} color="#64748B" />
                            </Dropzone.Idle>
                            <Text size="11px" c="dimmed">
                              Прикрепить фото сколов, трещин или пломб
                            </Text>
                          </Group>
                        </Dropzone>
                      )}

                      {photos.length > 0 && (
                        <Group gap="xs" mt={6} wrap="wrap">
                          {photos.map((ph) => (
                            <Paper key={ph.id} p={3} pos="relative" w={76} withBorder>
                              <Image
                                src={ph.previewUrl}
                                alt={ph.name}
                                h={52}
                                w={68}
                                radius="sm"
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
                    </Box>
                  )}
                </Stack>
              </Paper>
            </Stack>
          </SimpleGrid>
        </Stack>

        {/* Закреплённый подвал модалки: слева сумма к оплате, справа Сохранить и Сохранить + Печать */}
        <Box className="crm-sticky-modal-footer">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box>
              <Text size="11px" c="dimmed" fw={600}>
                {totals.prepaymentRub > 0
                  ? `Итого ${formatMoney(totals.totalEstimateRub)} − аванс ${formatMoney(totals.prepaymentRub)}`
                  : 'Итого к оплате (предварительно)'}
              </Text>
              <Text
                size="lg"
                fw={800}
                c="blue.7"
                className="tabular-nums"
                data-testid="repair-intake-remaining-due"
              >
                {totals.totalEstimateRub > 0
                  ? formatMoney(totals.remainingDueRub)
                  : 'По диагностике'}
              </Text>
            </Box>

            <Group gap="xs" wrap="wrap" style={{ flex: isMobile ? '1 1 100%' : undefined }}>
              <Button
                type="button"
                variant="default"
                className="crm-touch-btn"
                onClick={onClose}
              >
                Отмена
              </Button>

              <Button
                type="submit"
                variant="light"
                color="blue"
                className="crm-touch-btn"
                loading={
                  (createRepairMutation.isPending || updateRepairIntakeMutation.isPending) &&
                  submitIntentRef.current === 'save'
                }
                leftSection={<Save size={15} />}
                onClick={() => {
                  submitIntentRef.current = 'save';
                }}
              >
                Сохранить
              </Button>

              <Button
                type="button"
                color="blue"
                className="crm-touch-btn"
                loading={
                  printingReceipt ||
                  ((createRepairMutation.isPending || updateRepairIntakeMutation.isPending) &&
                    submitIntentRef.current === 'save_and_print')
                }
                leftSection={<Printer size={15} />}
                onClick={() => {
                  submitIntentRef.current = 'save_and_print';
                  void handleSubmit(onFormValid)();
                }}
                data-testid="repair-save-and-print-btn"
              >
                Сохранить и печатать квитанцию
              </Button>
            </Group>
          </Group>
        </Box>
      </form>

      {cameraOpen && (
        <CameraScannerModal
          opened={cameraOpen}
          onClose={() => setCameraOpen(false)}
          closeOnDetect
          onDetected={(code: string) => {
            playScannerBeep('success');
            handleImeiOrSerialInput(code, 10);
          }}
        />
      )}
    </SafeModal>
  );
}

export interface EditRepairModalProps {
  opened: boolean;
  onClose: () => void;
  repair: RepairRecord | null;
  staff: StaffProfile;
  currentStore: StorePoint | null;
  pastRepairs?: readonly RepairRecord[];
}

export function EditRepairModal({
  opened,
  onClose,
  repair,
  staff,
  currentStore,
  pastRepairs = [],
}: EditRepairModalProps) {
  return (
    <CreateRepairModal
      opened={opened && Boolean(repair)}
      onClose={onClose}
      staff={staff}
      currentStore={currentStore}
      pastRepairs={pastRepairs}
      editingRepair={repair}
    />
  );
}
