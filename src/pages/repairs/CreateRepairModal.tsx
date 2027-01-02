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
  Check,
  Clock,
  Droplets,
  History,
  ImagePlus,
  KeyRound,
  MessageCircle,
  Plus,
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
  persistCustomServiceToDbIfPermitted,
  useCreateRepair,
  useRepairStaffOptions,
  useRepairSuppliers,
  useServicePriceCatalog,
  useUpdateRepairIntake,
  useUploadRepairPhoto,
} from '../../api/repairs';
import {
  REPAIR_STATUS_META,
  type PendingClientContext,
  type RepairCustomPartLine,
  type RepairRecord,
  type RepairStatusKey,
  type StaffProfile,
  type StorePoint,
  type UploadedDevicePhoto,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import { CameraScannerModal } from '../../components/scanner/CameraScannerModal';
import {
  appendCustomFieldsToText,
  extractCustomFieldsFromText,
  getVisibleDictionaryItems,
  detectKnownBrandFromText,
  getVisibleDictionaryLabels,
  mergeBrandOptions,
  useModuleConfig,
  type CustomFieldValuesMap,
} from '../../core/config';
import {
  isExternalImeiDailyLimitReached,
  isValidImeiOrAppleSerial,
  lookupExternalImei,
  type ExternalImeiResult,
} from '../../core/imei';
import { useFeatureFlag } from '../../core/flags';
import {
  CreatableSelect,
  DynamicCustomFields,
  MoneyInput,
  SafeModal,
  SafeMultiSelect,
  SafeNumberInput,
  SafeSelect,
} from '../../core/ui';
import {
  learnRepairTacFromSavedOrder,
  normalizeRepairScanInput,
  resolveRepairImeiRecognition,
  type RepairImeiRecognitionResult,
} from '../../features/repairs/utils/repairImeiLookup';
import {
  ALL_REPAIR_FAULT_CHIPS,
  buildRepairLegalDisclaimer,
  calculateRepairIntakeTotals,
  computeRepairDueDateIso,
  NO_POWER_CONDITION_CHIP,
  NO_SERIAL_PLACEHOLDER,
  parseProblemField,
  parseRepairRecordToIntakeSnapshot,
  PASSCODE_NOT_PROVIDED_LABEL,
  REPAIR_FAULT_GROUPS,
  serializeAppearanceField,
  serializeDevicePassField,
  sumCustomPartsClientPriceRub,
  sumCustomPartsPurchaseCostRub,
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
import {
  formatMoney,
  formatPhoneDisplay,
  fromKopeks,
  generateUuid,
  toKopeks,
} from '../../utils/format';
import { IOS_SAFE_IMAGE_ACCEPT_MIMES } from '../../utils/imageCompression';
import {
  buildTelegramPhoneLink,
  buildWhatsAppLink,
  copyTextToClipboardSafe,
  normalizeMessengerPhone,
  renderMessengerTemplate,
} from '../../utils/messengerLinks';
import {
  CreateRepairSchema,
  type CreateRepairFormValues,
} from '../../validators/repair.schema';

const MAX_REPAIR_PHOTOS = 5;

const DEVICE_CATALOG_BY_BRAND: ReadonlyArray<{
  brand: string;
  category: string;
  model: string;
}> = [
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 16 Pro Max' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 16 Pro' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 16 Plus' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 16' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 16e' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 15 Pro Max' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 15 Pro' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 15 Plus' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 15' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 14 Pro Max' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 14 Pro' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 14' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 13 Pro Max' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 13 Pro' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 13' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 12 Pro' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 12' },
  { brand: 'Apple', category: 'Смартфоны', model: 'Apple iPhone 11' },
  { brand: 'Apple', category: 'Планшеты', model: 'Apple iPad Pro 11"' },
  { brand: 'Apple', category: 'Планшеты', model: 'Apple iPad Air' },
  { brand: 'Apple', category: 'Ноутбуки', model: 'Apple MacBook Air M2' },
  { brand: 'Apple', category: 'Ноутбуки', model: 'Apple MacBook Pro 14"' },
  { brand: 'Apple', category: 'Смарт-часы', model: 'Apple Watch Series 9' },
  { brand: 'Apple', category: 'Наушники', model: 'Apple AirPods Pro 2' },
  { brand: 'Samsung', category: 'Смартфоны', model: 'Samsung Galaxy S25 Ultra' },
  { brand: 'Samsung', category: 'Смартфоны', model: 'Samsung Galaxy S24 Ultra' },
  { brand: 'Samsung', category: 'Смартфоны', model: 'Samsung Galaxy S24' },
  { brand: 'Samsung', category: 'Смартфоны', model: 'Samsung Galaxy S23 Ultra' },
  { brand: 'Samsung', category: 'Смартфоны', model: 'Samsung Galaxy A55' },
  { brand: 'Samsung', category: 'Смартфоны', model: 'Samsung Galaxy A35' },
  { brand: 'Samsung', category: 'Смартфоны', model: 'Samsung Galaxy Z Flip 6' },
  { brand: 'Xiaomi', category: 'Смартфоны', model: 'Xiaomi 14T Pro' },
  { brand: 'Redmi', category: 'Смартфоны', model: 'Redmi Note 13 Pro' },
  { brand: 'Poco', category: 'Смартфоны', model: 'Poco X6 Pro' },
  { brand: 'Dyson', category: 'Фены и стайлеры', model: 'Dyson Airwrap HS05' },
  { brand: 'Dyson', category: 'Фены и стайлеры', model: 'Dyson Supersonic HD07' },
  { brand: 'Dyson', category: 'Пылесосы', model: 'Dyson V15 Detect' },
  { brand: 'Honor', category: 'Смартфоны', model: 'Honor 200 Pro' },
  { brand: 'Huawei', category: 'Смартфоны', model: 'Huawei Pura 70' },
  { brand: 'Realme', category: 'Смартфоны', model: 'Realme 12 Pro+' },
  { brand: 'OnePlus', category: 'Смартфоны', model: 'OnePlus 12' },
  { brand: 'Google', category: 'Смартфоны', model: 'Google Pixel 9 Pro' },
  { brand: 'ASUS', category: 'Ноутбуки', model: 'ASUS Vivobook / ROG' },
  { brand: 'Sony', category: 'Игровые приставки', model: 'Sony PlayStation 5 (DualSense)' },
];

function inferRepairCategoryFromDevice(deviceText: string): string | null {
  const lower = deviceText.trim().toLowerCase();
  if (!lower) return null;
  if (/(?<![a-zа-яё0-9])(?:ipad|tab|планшет|matepad)/iu.test(lower)) return 'Планшеты';
  if (/(?<![a-zа-яё0-9])(?:macbook|vivobook|thinkpad|ideapad|ноутбук|imac)/iu.test(lower)) {
    return 'Ноутбуки';
  }
  if (/(?<![a-zа-яё0-9])(?:watch|часы|garmin|whoop)/iu.test(lower)) return 'Смарт-часы';
  if (/(?<![a-zа-яё0-9])(?:airpods|buds|наушник)/iu.test(lower)) return 'Наушники';
  if (/(?<![a-zа-яё0-9])(?:airwrap|supersonic|airstrait|corrale|фен|стайлер)/iu.test(lower)) {
    return 'Фены и стайлеры';
  }
  if (/(?<![a-zа-яё0-9])(?:v15|v12|v11|detect|пылесос|roborock|dreame)/iu.test(lower)) {
    return 'Пылесосы';
  }
  if (/(?<![a-zа-яё0-9])(?:playstation|ps5|ps4|dualsense|xbox|nintendo|switch|steam deck|приставк)/iu.test(lower)) {
    return 'Игровые приставки';
  }
  if (/(?<![a-zа-яё0-9])(?:jbl|homepod|колонк|динамик)/iu.test(lower)) {
    return 'Колонки и аудио';
  }
  if (
    /(?<![a-zа-яё0-9])(?:iphone|galaxy|xiaomi|redmi|poco|pixel|honor|huawei|realme|oneplus|nothing|смартфон|телефон)/iu.test(
      lower,
    )
  ) {
    return 'Смартфоны';
  }
  return null;
}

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

const EDITABLE_REPAIR_STATUS_OPTIONS: Array<{
  value: Exclude<RepairStatusKey, 'done' | 'cancel'>;
  label: string;
}> = [
  { value: 'new', label: 'Принят' },
  { value: 'diag', label: 'Диагностика' },
  { value: 'approve', label: 'Согласование' },
  { value: 'work', label: 'В работе' },
  { value: 'parts', label: 'Ждёт запчасть' },
  { value: 'ready', label: 'Готов к выдаче' },
];

export interface RepairIntakeWorkLine {
  uid: string;
  existingDbLineId?: number;
  originalPrice?: number;
  catalogId: string | null;
  dbServiceId: string | null;
  name: string;
  price: number;
  qty: number;
}

function sumWorkLinesRub(lines: ReadonlyArray<RepairIntakeWorkLine>): number {
  const totalK = lines.reduce(
    (acc, line) => acc + Math.max(0, toKopeks(line.price)) * Math.max(1, Math.round(line.qty || 1)),
    0,
  );
  return fromKopeks(totalK);
}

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
  const { config: moduleConfig, addOption } = useModuleConfig();
  const repairsCfg = moduleConfig.repairs;

  const requestIdRef = useRef<string>(generateUuid());
  const submitIntentRef = useRef<SubmitIntent>('save');

  const isEditMode = Boolean(editingRepair);

  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedBrand, setSelectedBrand] = useState<string | null>(null);
  const [photos, setPhotos] = useState<UploadedDevicePhoto[]>([]);
  const [selectedKitChips, setSelectedKitChips] = useState<RepairKitChip[]>([
    'Только устройство',
  ]);
  const [customKitNote, setCustomKitNote] = useState<string>('');
  const [addingKitChip, setAddingKitChip] = useState<boolean>(false);
  const [newKitChipDraft, setNewKitChipDraft] = useState<string>('');

  const [conditionChips, setConditionChips] = useState<RepairConditionChip[]>([]);
  const [customAppearanceNote, setCustomAppearanceNote] = useState<string>('');
  const [addingCondChip, setAddingCondChip] = useState<boolean>(false);
  const [newCondChipDraft, setNewCondChipDraft] = useState<string>('');

  const [addingFaultChip, setAddingFaultChip] = useState<boolean>(false);
  const [newFaultChipDraft, setNewFaultChipDraft] = useState<string>('');

  const [fmiDisabled, setFmiDisabled] = useState<boolean>(false);
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [passcodeNotProvided, setPasscodeNotProvided] = useState<boolean>(false);
  const [duePresetLabel, setDuePresetLabel] = useState<string>('');
  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldValuesMap>({});

  // Список добавленных работ/услуг (как из справочника, так и произвольных)
  const [workLines, setWorkLines] = useState<RepairIntakeWorkLine[]>([]);
  const [arbitraryServiceOpen, setArbitraryServiceOpen] = useState<boolean>(false);
  const [arbitraryServiceName, setArbitraryServiceName] = useState<string>('');
  const [arbitraryServicePrice, setArbitraryServicePrice] = useState<number>(0);
  const [saveArbitraryToCatalog, setSaveArbitraryToCatalog] = useState<boolean>(true);

  const [arbitraryServiceQty, setArbitraryServiceQty] = useState<number>(1);
  const [servicesCostRub, setServicesCostRub] = useState<number>(0);
  const [partsCostRub, setPartsCostRub] = useState<number>(0);
  const [prepaymentRub, setPrepaymentRub] = useState<number>(0);
  const [prepayMethod, setPrepayMethod] = useState<'cash' | 'card' | 'sbp'>('cash');

  const perms = usePermissions(staff);
  const canViewCost = perms.canViewCostPrice || perms.canInstallRepairParts;

  const [extraContact, setExtraContact] = useState<string>('');
  const [customParts, setCustomParts] = useState<RepairCustomPartLine[]>([]);
  const [customPartFormOpen, setCustomPartFormOpen] = useState<boolean>(false);
  const [customPartName, setCustomPartName] = useState<string>('');
  const [customPartSupplier, setCustomPartSupplier] = useState<string>('');
  const [customPartCost, setCustomPartCost] = useState<number>(0);
  const [customPartClientPrice, setCustomPartClientPrice] = useState<number>(0);
  const [customPartQty, setCustomPartQty] = useState<number>(1);

  const [editStatus, setEditStatus] = useState<Exclude<RepairStatusKey, 'done' | 'cancel'>>('new');
  const [editMasterId, setEditMasterId] = useState<string>('__none__');
  const [editSellerId, setEditSellerId] = useState<string>(staff.id || '__none__');
  const [editDiagnosis, setEditDiagnosis] = useState<string>('');
  const [editWarrantyDays, setEditWarrantyDays] = useState<number>(90);
  const [editApproved, setEditApproved] = useState<boolean>(false);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [printingReceipt, setPrintingReceipt] = useState(false);
  const [serverModelHint, setServerModelHint] = useState<string | null>(null);
  const [externalImeiLoading, setExternalImeiLoading] = useState(false);
  const [externalImeiResult, setExternalImeiResult] = useState<ExternalImeiResult | null>(null);

  const autoRecognizedDeviceRef = useRef<string>('');
  const appliedDossierCodeRef = useRef<string>('');
  const lastServerDigitsRef = useRef<string>('');

  const { activeServices: localCatalogServices } = useServicesCatalog();
  const dbServicesQuery = useServicePriceCatalog();
  const staffOptionsQuery = useRepairStaffOptions(opened);
  const suppliersQuery = useRepairSuppliers(opened);

  const createRepairMutation = useCreateRepair(staff);
  const updateRepairIntakeMutation = useUpdateRepairIntake();
  const uploadPhotoMutation = useUploadRepairPhoto();

  const repairBrandOptions = useMemo(
    () =>
      mergeBrandOptions(
        getVisibleDictionaryLabels(repairsCfg.dictionaries.brands),
        getVisibleDictionaryLabels(moduleConfig.stock.dictionaries.brands),
        selectedBrand ? [selectedBrand] : undefined,
      ),
    [repairsCfg.dictionaries.brands, moduleConfig.stock.dictionaries.brands, selectedBrand],
  );

  const repairCategoryOptions = useMemo(
    () =>
      mergeBrandOptions(
        getVisibleDictionaryLabels(repairsCfg.dictionaries.deviceCategories),
        selectedCategory ? [selectedCategory] : undefined,
      ),
    [repairsCfg.dictionaries.deviceCategories, selectedCategory],
  );

  const visibleFaultChips = useMemo(
    () => getVisibleDictionaryLabels(repairsCfg.dictionaries.faultChips),
    [repairsCfg.dictionaries.faultChips],
  );
  const visibleConditionChips = useMemo(
    () => getVisibleDictionaryLabels(repairsCfg.dictionaries.conditionChips),
    [repairsCfg.dictionaries.conditionChips],
  );
  const visibleEquipmentChips = useMemo(
    () => getVisibleDictionaryLabels(repairsCfg.dictionaries.equipmentChips),
    [repairsCfg.dictionaries.equipmentChips],
  );
  const visibleDeadlinePresets = useMemo(
    () => getVisibleDictionaryItems(repairsCfg.dictionaries.deadlinePresets),
    [repairsCfg.dictionaries.deadlinePresets],
  );

  const visibleFaultSetLower = useMemo(
    () => new Set(visibleFaultChips.map((c) => c.toLowerCase())),
    [visibleFaultChips],
  );

  const extraUserFaultChips = useMemo(() => {
    const builtinSet = new Set(ALL_REPAIR_FAULT_CHIPS.map((c) => c.toLowerCase()));
    return visibleFaultChips.filter((c) => !builtinSet.has(c.toLowerCase()));
  }, [visibleFaultChips]);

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
  const parsedProblem = useMemo(
    () => parseProblemField(watchedProblem, visibleFaultChips),
    [watchedProblem, visibleFaultChips],
  );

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

  const appearanceNoteWithCustomFields = useMemo(
    () =>
      repairsCfg.toggles.showCustomFields
        ? appendCustomFieldsToText(customAppearanceNote, repairsCfg.customFields, customFieldValues)
        : customAppearanceNote,
    [
      repairsCfg.toggles.showCustomFields,
      repairsCfg.customFields,
      customAppearanceNote,
      customFieldValues,
    ],
  );

  const resolvedSellerOption = useMemo(() => {
    if (!editSellerId || editSellerId === '__none__') return { id: null, name: '' };
    if (editSellerId === staff.id) return { id: staff.id, name: staff.fullName };
    const found = (staffOptionsQuery.data ?? []).find((s) => s.id === editSellerId);
    if (found) return { id: found.id, name: found.fullName };
    if (editingRepair?.sellerId === editSellerId) {
      return { id: editSellerId, name: editingRepair.sellerName || '' };
    }
    return { id: editSellerId, name: '' };
  }, [editSellerId, staff.id, staff.fullName, staffOptionsQuery.data, editingRepair]);

  const customPartsPurchaseTotalRub = useMemo(
    () => sumCustomPartsPurchaseCostRub(customParts),
    [customParts],
  );

  const serializedAppearance = useMemo(
    () =>
      serializeAppearanceField({
        conditionChips,
        customAppearanceNote: appearanceNoteWithCustomFields,
        fmiDisabled,
        partsCost: totals.partsCostRub,
        customParts,
        extraContact,
        sellerId: resolvedSellerOption.id,
        sellerName: resolvedSellerOption.name,
        prepayment: totals.prepaymentRub,
        duePresetLabel,
        extraConditionChips: visibleConditionChips,
      }),
    [
      conditionChips,
      appearanceNoteWithCustomFields,
      fmiDisabled,
      totals.partsCostRub,
      customParts,
      extraContact,
      resolvedSellerOption.id,
      resolvedSellerOption.name,
      totals.prepaymentRub,
      duePresetLabel,
      visibleConditionChips,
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
    const seedDevice = (editingRepair?.device || initialWarrantyDraft?.device || '').trim();
    const seedBrand = seedDevice ? detectKnownBrandFromText(seedDevice, repairBrandOptions) : null;
    const seedCategory = seedDevice ? inferRepairCategoryFromDevice(seedDevice) : null;
    setSelectedBrand(seedBrand);
    setSelectedCategory(seedCategory);
    setPrepayMethod('cash');
    setAddingKitChip(false);
    setNewKitChipDraft('');
    setAddingCondChip(false);
    setNewCondChipDraft('');
    setAddingFaultChip(false);
    setNewFaultChipDraft('');
    setArbitraryServiceOpen(false);
    setArbitraryServiceName('');
    setArbitraryServiceQty(1);
    setArbitraryServicePrice(0);
    setSaveArbitraryToCatalog(true);
    autoRecognizedDeviceRef.current = '';
    appliedDossierCodeRef.current = '';
    lastServerDigitsRef.current = '';

    const extraDicts = {
      extraFaultChips: visibleFaultChips,
      extraKitChips: visibleEquipmentChips,
      extraConditionChips: visibleConditionChips,
    };

    if (editingRepair) {
      const snap = parseRepairRecordToIntakeSnapshot(editingRepair, extraDicts);
      const extracted = extractCustomFieldsFromText(
        snap.customAppearanceNote,
        repairsCfg.customFields,
      );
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
      setCustomAppearanceNote(extracted.cleanText);
      setCustomFieldValues(extracted.values);
      setFmiDisabled(snap.fmiDisabled);
      setPasscodeInput(snap.passcode);
      setPasscodeNotProvided(snap.passcodeNotProvided);
      setDuePresetLabel(snap.duePresetLabel);
      const existingWorkLines: RepairIntakeWorkLine[] = (editingRepair.services ?? []).map(
        (svc) => ({
          uid: `db-line-${svc.id}`,
          existingDbLineId: svc.id,
          originalPrice: Number(svc.price) || 0,
          catalogId: svc.serviceId ? `db:${svc.serviceId}` : null,
          dbServiceId: svc.serviceId ?? null,
          name: svc.name,
          price: Number(svc.price) || 0,
          qty: Math.max(1, Number(svc.qty) || 1),
        }),
      );
      setWorkLines(existingWorkLines);
      setServicesCostRub(
        existingWorkLines.length > 0 ? sumWorkLinesRub(existingWorkLines) : snap.servicesSumRub,
      );
      setPartsCostRub(snap.partsCostRub);
      setPrepaymentRub(snap.prepaymentRub);
      setEditStatus(
        editingRepair.status !== 'done' && editingRepair.status !== 'cancel'
          ? editingRepair.status
          : 'ready',
      );
      setExtraContact(snap.extraContact || '');
      setCustomParts(snap.customParts ?? []);
      setCustomPartFormOpen(false);
      setEditMasterId(editingRepair.masterId || '__none__');
      setEditSellerId(snap.sellerId || '__none__');
      setEditDiagnosis(editingRepair.diagnosis || '');
      setEditWarrantyDays(editingRepair.warrantyDays ?? 90);
      setEditApproved(Boolean(editingRepair.approved));
      setPhotos([]);
    } else if (initialWarrantyDraft) {
      const snap = parseRepairRecordToIntakeSnapshot(
        {
          problem: initialWarrantyDraft.warrantyNote || '',
          kit: initialWarrantyDraft.kit || 'Только устройство',
          appearance: '',
          devicePass: '',
          estimate: 0,
          computedTotal: 0,
          paidAmount: 0,
          services: [],
          parts: [],
        },
        extraDicts,
      );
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
      setCustomFieldValues({});
      setFmiDisabled(false);
      setPasscodeInput('');
      setPasscodeNotProvided(false);
      setDuePresetLabel('');
      setWorkLines([]);
      setServicesCostRub(0);
      setPartsCostRub(0);
      setPrepaymentRub(0);
      setExtraContact('');
      setCustomParts([]);
      setCustomPartFormOpen(false);
      setEditMasterId('__none__');
      setEditSellerId(staff.id || '__none__');
      setEditDiagnosis('');
      setEditWarrantyDays(90);
      setEditApproved(false);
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
      setCustomFieldValues({});
      setFmiDisabled(false);
      setPasscodeInput('');
      setPasscodeNotProvided(false);
      setDuePresetLabel('');
      setWorkLines([]);
      setServicesCostRub(0);
      setPartsCostRub(0);
      setPrepaymentRub(0);
      setExtraContact('');
      setCustomParts([]);
      setCustomPartFormOpen(false);
      setEditMasterId('__none__');
      setEditSellerId(staff.id || '__none__');
      setEditDiagnosis('');
      setEditWarrantyDays(90);
      setEditApproved(false);
      setPhotos([]);
    }

    void preloadGsmaTacDatabase();
    void syncServerDeviceHints();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        const detBrand = detectKnownBrandFromText(rec.autoFillModel, repairBrandOptions);
        if (detBrand) setSelectedBrand((prev) => prev || detBrand);
        const detCat = inferRepairCategoryFromDevice(rec.autoFillModel);
        if (detCat) setSelectedCategory((prev) => prev || detCat);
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
      setExternalImeiResult(null);
      const serverHit = await queryServerDeviceLookup(scanInfo.imeiDigits);
      if (cancelled) return;

      const rawServerName = serverHit?.existingUnit?.name || serverHit?.modelName || '';
      const serverModel = [serverHit?.brand ?? '', rawServerName]
        .filter(Boolean)
        .join(' ')
        .replace(/^(Apple)\s+Apple\s+/i, '$1 ')
        .replace(/^(Samsung)\s+Samsung\s+/i, '$1 ')
        .trim();

      if (serverModel && !isAccessoryOrSparePartName(serverModel)) {
        const latestDevice = getValues('device').trim();
        if (
          (!latestDevice || latestDevice === autoRecognizedDeviceRef.current) &&
          latestDevice !== serverModel
        ) {
          autoRecognizedDeviceRef.current = serverModel;
          setValue('device', serverModel, { shouldDirty: true, shouldValidate: true });
          const detBrand = detectKnownBrandFromText(serverModel, repairBrandOptions);
          if (detBrand) setSelectedBrand((prev) => prev || detBrand);
          const detCat = inferRepairCategoryFromDevice(serverModel);
          if (detCat) setSelectedCategory((prev) => prev || detCat);
          setServerModelHint(`Модель определена по базе IMEI: ${serverModel}`);
        }
        return;
      }

      // Внешний IMEI-API fallback (строго в режиме auto_on_scan), если устройство не найдено в CRM / локальной базе
      const stockLogic = moduleConfig.stock.logic;
      if (!stockLogic.externalImeiEnabled || stockLogic.externalImeiMode !== 'auto_on_scan') return;

      setExternalImeiLoading(true);
      try {
        const extRes = await lookupExternalImei(scanInfo.imeiDigits, {
          endpoint: stockLogic.externalImeiEndpoint,
          provider: stockLogic.externalImeiProvider,
          dailyLimit: stockLogic.externalImeiDailyLimit,
        });
        if (cancelled || !extRes) return;
        setExternalImeiResult(extRes);

        if (extRes.fmiStatus === 'OFF') {
          setFmiDisabled(true);
        }

        const extModel = [extRes.brand, extRes.modelName, extRes.storage]
          .filter(Boolean)
          .join(' ')
          .replace(/^(Apple)\s+Apple\s+/i, '$1 ')
          .replace(/^(Samsung)\s+Samsung\s+/i, '$1 ')
          .trim();

        if (extModel && !isAccessoryOrSparePartName(extModel)) {
          const latestDevice = getValues('device').trim();
          if (
            (!latestDevice || latestDevice === autoRecognizedDeviceRef.current) &&
            latestDevice !== extModel
          ) {
            autoRecognizedDeviceRef.current = extModel;
            setValue('device', extModel, { shouldDirty: true, shouldValidate: true });
            const detBrand = detectKnownBrandFromText(extModel, repairBrandOptions);
            if (detBrand) setSelectedBrand((prev) => prev || detBrand);
            const detCat = inferRepairCategoryFromDevice(extModel);
            if (detCat) setSelectedCategory((prev) => prev || detCat);
            setServerModelHint(
              `Определено через ${extRes.source === 'cache' ? 'IMEI-кэш' : 'IMEI-API'}: ${extModel}`,
            );
          }
        }
      } finally {
        if (!cancelled) {
          setExternalImeiLoading(false);
        }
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
    moduleConfig.stock.logic.externalImeiEnabled,
    moduleConfig.stock.logic.externalImeiMode,
    moduleConfig.stock.logic.externalImeiEndpoint,
    moduleConfig.stock.logic.externalImeiProvider,
    getValues,
    setValue,
  ]);

  const handleManualExternalImeiCheck = async () => {
    const stockLogic = moduleConfig.stock.logic;
    if (!stockLogic.externalImeiEnabled) return;
    const rawCode = String(getValues('imei') ?? '').trim();
    if (!isValidImeiOrAppleSerial(rawCode)) {
      notifications.show({
        color: 'orange',
        title: 'Неверный код для IMEI-API',
        message: 'Введите 15-значный IMEI или серийный номер Apple (10–12 символов).',
      });
      return;
    }

    setExternalImeiLoading(true);
    try {
      const extRes = await lookupExternalImei(rawCode, {
        endpoint: stockLogic.externalImeiEndpoint,
        provider: stockLogic.externalImeiProvider,
        dailyLimit: stockLogic.externalImeiDailyLimit,
      });
      setExternalImeiResult(extRes);
      if (!extRes) {
        const limitHit = isExternalImeiDailyLimitReached(stockLogic.externalImeiDailyLimit);
        notifications.show({
          color: limitHit ? 'orange' : 'yellow',
          title: limitHit ? 'Достигнут дневной лимит IMEI-API' : 'IMEI-API недоступен',
          message: limitHit
            ? `Исчерпан дневной лимит (${stockLogic.externalImeiDailyLimit} запросов/день). Повторные IMEI продолжают работать из кэша.`
            : 'Не удалось получить данные от внешнего провайдера — используется локальная база TAC.',
        });
        return;
      }
      if (extRes.fmiStatus === 'OFF') {
        setFmiDisabled(true);
      } else if (extRes.fmiStatus === 'ON') {
        setFmiDisabled(false);
      }
      const extModel = [extRes.brand, extRes.modelName, extRes.storage]
        .filter(Boolean)
        .join(' ')
        .replace(/^(Apple)\s+Apple\s+/i, '$1 ')
        .replace(/^(Samsung)\s+Samsung\s+/i, '$1 ')
        .trim();
      if (extModel && !isAccessoryOrSparePartName(extModel)) {
        autoRecognizedDeviceRef.current = extModel;
        setValue('device', extModel, { shouldDirty: true, shouldValidate: true });
        const detBrand = detectKnownBrandFromText(extModel, repairBrandOptions);
        if (detBrand) setSelectedBrand((prev) => prev || detBrand);
        const detCat = inferRepairCategoryFromDevice(extModel);
        if (detCat) setSelectedCategory((prev) => prev || detCat);
        setServerModelHint(
          `Определено через ${extRes.source === 'cache' ? 'IMEI-кэш' : 'IMEI-API'}: ${extModel}`,
        );
      }
    } finally {
      setExternalImeiLoading(false);
    }
  };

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
    let list = DEVICE_CATALOG_BY_BRAND;
    if (selectedBrand) {
      const bLower = selectedBrand.trim().toLowerCase();
      list = list.filter(
        (item) =>
          item.brand.toLowerCase() === bLower || item.model.toLowerCase().includes(bLower),
      );
    }
    if (selectedCategory) {
      const cLower = selectedCategory.trim().toLowerCase();
      const byCat = list.filter((item) => item.category.toLowerCase() === cLower);
      if (byCat.length > 0) {
        list = byCat;
      }
    }
    return Array.from(new Set(list.map((item) => item.model)));
  }, [selectedBrand, selectedCategory]);

  // Единый неограниченный справочник услуг ремонта (moduleConfig + локальный каталог + прайс БД)
  const availableRepairServices = useMemo(() => {
    const list: Array<{
      id: string;
      name: string;
      category: string;
      price: number;
      dbServiceId: string | null;
    }> = [];
    const seenLower = new Set<string>();

    for (const dbSvc of dbServicesQuery.data ?? []) {
      const key = dbSvc.name.trim().toLowerCase();
      if (!key || seenLower.has(key)) continue;
      seenLower.add(key);
      list.push({
        id: `db:${dbSvc.id}`,
        name: dbSvc.name.trim(),
        category: 'Ремонт и диагностика',
        price: dbSvc.price,
        dbServiceId: dbSvc.id,
      });
    }

    for (const cfgSvc of getVisibleDictionaryItems(repairsCfg.dictionaries.services)) {
      const key = cfgSvc.label.trim().toLowerCase();
      if (!key || seenLower.has(key)) continue;
      seenLower.add(key);
      list.push({
        id: `cfg:${cfgSvc.id}`,
        name: cfgSvc.label.trim(),
        category: 'Справочник ремонтов',
        price: cfgSvc.price,
        dbServiceId: null,
      });
    }

    for (const svc of localCatalogServices) {
      const key = svc.name.trim().toLowerCase();
      if (!key || seenLower.has(key)) continue;
      seenLower.add(key);
      list.push({
        id: `local:${svc.id}`,
        name: svc.name.trim(),
        category: svc.category,
        price: svc.price,
        dbServiceId: null,
      });
    }

    return list;
  }, [repairsCfg.dictionaries.services, localCatalogServices, dbServicesQuery.data]);

  const availableCatalogIdSet = useMemo(
    () => new Set(availableRepairServices.map((s) => s.id)),
    [availableRepairServices],
  );

  const selectedCatalogIds = useMemo(
    () =>
      Array.from(
        new Set(
          workLines
            .map((line) => line.catalogId)
            .filter((cid): cid is string => typeof cid === "string" && cid.length > 0 && availableCatalogIdSet.has(cid)),
        ),
      ),
    [workLines, availableCatalogIdSet],
  );

  const commitWorkLinesUpdate = (nextLines: RepairIntakeWorkLine[]) => {
    setWorkLines(nextLines);
    const nextServicesRub = sumWorkLinesRub(nextLines);
    setServicesCostRub(nextServicesRub);
    setValue('estimate', nextServicesRub + partsCostRub, {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  const commitCustomPartsUpdate = (nextCustomParts: RepairCustomPartLine[]) => {
    setCustomParts(nextCustomParts);
    const nextClientPartsRub = sumCustomPartsClientPriceRub(nextCustomParts);
    if (nextCustomParts.length > 0 && nextClientPartsRub > 0) {
      setPartsCostRub(nextClientPartsRub);
      setValue('estimate', servicesCostRub + nextClientPartsRub, {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
  };

  const handleAddIntakeCustomPart = () => {
    const cleanName = customPartName.trim();
    if (!cleanName) {
      notifications.show({
        color: 'orange',
        title: 'Укажите название запчасти',
        message: 'Введите наименование детали (например: Дисплей iPhone 14 Pro)',
      });
      return;
    }
    const newLine: RepairCustomPartLine = {
      id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      supplier: customPartSupplier.trim(),
      cost: Math.max(0, customPartCost),
      clientPrice: Math.max(0, customPartClientPrice),
      qty: Math.max(1, Math.round(customPartQty || 1)),
    };
    commitCustomPartsUpdate([...customParts, newLine]);
    setCustomPartName('');
    setCustomPartCost(0);
    setCustomPartClientPrice(0);
    setCustomPartQty(1);
    setCustomPartFormOpen(false);
  };

  const handleSelectCatalogServices = (nextIds: string[]) => {
    const nextIdSet = new Set(nextIds);
    // Оставляем произвольные/существующие строки без catalogId (или ещё не загруженные в справочник) и отмеченные позиции
    const keptLines = workLines.filter(
      (line) =>
        !line.catalogId ||
        !availableCatalogIdSet.has(line.catalogId) ||
        nextIdSet.has(line.catalogId),
    );
    const existingCatalogSet = new Set(
      keptLines.map((l) => l.catalogId).filter((cid): cid is string => Boolean(cid)),
    );

    const addedLines: RepairIntakeWorkLine[] = [];
    for (const cid of nextIds) {
      if (existingCatalogSet.has(cid)) continue;
      const found = availableRepairServices.find((x) => x.id === cid);
      if (!found) continue;
      addedLines.push({
        uid: `cat-${cid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        catalogId: found.id,
        dbServiceId: found.dbServiceId,
        name: found.name,
        price: found.price,
        qty: 1,
      });
    }

    commitWorkLinesUpdate([...keptLines, ...addedLines]);
  };

  const handleAddArbitraryService = () => {
    const cleanName = arbitraryServiceName.trim();
    if (!cleanName) {
      notifications.show({
        color: 'orange',
        title: 'Введите название услуги',
        message: 'Укажите наименование работы или услуги для добавления в заказ',
      });
      return;
    }

    const cleanPrice = Number.isFinite(arbitraryServicePrice)
      ? Math.max(0, fromKopeks(toKopeks(arbitraryServicePrice)))
      : 0;

    const cleanQty = Math.max(1, Math.min(999, Math.round(Number(arbitraryServiceQty) || 1)));
    if (saveArbitraryToCatalog) {
      addOption('repairs', 'services', cleanName, { price: cleanPrice });
      void persistCustomServiceToDbIfPermitted({ name: cleanName, price: cleanPrice });
    }

    const matchedDb = (dbServicesQuery.data ?? []).find(
      (s) => s.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );

    const newLine: RepairIntakeWorkLine = {
      uid: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      catalogId: null,
      dbServiceId: matchedDb?.id ?? null,
      name: cleanName,
      price: cleanPrice,
      qty: cleanQty,
    };

    commitWorkLinesUpdate([...workLines, newLine]);
    setArbitraryServiceName('');
    setArbitraryServiceQty(1);
    setArbitraryServicePrice(0);
    setArbitraryServiceOpen(false);
  };

  const handleUpdateWorkLineName = (uid: string, nextName: string) => {
    setWorkLines((prev) =>
      prev.map((line) => (line.uid === uid ? { ...line, name: nextName } : line)),
    );
  };

  const handleUpdateWorkLineQty = (uid: string, nextQty: number) => {
    const safeQty = Math.max(1, Math.min(999, Math.round(Number(nextQty) || 1)));
    const nextLines = workLines.map((line) =>
      line.uid === uid ? { ...line, qty: safeQty } : line,
    );
    commitWorkLinesUpdate(nextLines);
  };

  const handleUpdateWorkLinePrice = (uid: string, nextPrice: number) => {
    const safePrice = Number.isFinite(nextPrice) ? Math.max(0, nextPrice) : 0;
    const nextLines = workLines.map((line) =>
      line.uid === uid ? { ...line, price: safePrice } : line,
    );
    commitWorkLinesUpdate(nextLines);
  };

  const handleRemoveWorkLine = (uid: string) => {
    const nextLines = workLines.filter((line) => line.uid !== uid);
    commitWorkLinesUpdate(nextLines);
  };

  const handleToggleFaultChip = (chipLabel: string) => {
    const nextProblem = toggleFaultChipInProblemText(
      getValues('problem'),
      chipLabel,
      visibleFaultChips,
    );
    setValue('problem', nextProblem, { shouldDirty: true, shouldValidate: true });
  };

  const handleCreateCustomFaultChip = () => {
    const clean = newFaultChipDraft.trim();
    if (!clean) {
      setAddingFaultChip(false);
      return;
    }
    addOption('repairs', 'faultChips', clean);
    const currentProblem = getValues('problem');
    const alreadySelected = parsedProblem.selectedChips.some(
      (c) => c.toLowerCase() === clean.toLowerCase(),
    );
    if (!alreadySelected) {
      const nextProblem = toggleFaultChipInProblemText(currentProblem, clean, [
        ...visibleFaultChips,
        clean,
      ]);
      setValue('problem', nextProblem, { shouldDirty: true, shouldValidate: true });
    }
    setNewFaultChipDraft('');
    setAddingFaultChip(false);
  };

  const handleKitChipsChange = (nextRaw: string[]) => {
    const next = toggleKitChipSelection(selectedKitChips, nextRaw, visibleEquipmentChips);
    setSelectedKitChips(next);
    setValue(
      'kit',
      serializeKitField({ kitChips: next, customKitNote }),
      { shouldDirty: true },
    );
  };

  const handleCreateCustomKitChip = () => {
    const clean = newKitChipDraft.trim();
    if (!clean) {
      setAddingKitChip(false);
      return;
    }
    addOption('repairs', 'equipmentChips', clean);
    const next = toggleKitChipSelection(
      selectedKitChips,
      [...selectedKitChips, clean],
      [...visibleEquipmentChips, clean],
    );
    setSelectedKitChips(next);
    setValue(
      'kit',
      serializeKitField({ kitChips: next, customKitNote }),
      { shouldDirty: true },
    );
    setNewKitChipDraft('');
    setAddingKitChip(false);
  };

  const handleCreateCustomConditionChip = () => {
    const clean = newCondChipDraft.trim();
    if (!clean) {
      setAddingCondChip(false);
      return;
    }
    addOption('repairs', 'conditionChips', clean);
    if (!conditionChips.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setConditionChips([...conditionChips, clean]);
    }
    setNewCondChipDraft('');
    setAddingCondChip(false);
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
    const acceptedTpl = repairsCfg.logic.statusMessageTemplates.accepted?.trim();
    const greeting = acceptedTpl
      ? renderMessengerTemplate(acceptedTpl, {
          clientName: watchedCustomerName.trim(),
          model: watchedDevice.trim(),
          orderNumber: editingRepair?.num ?? 'новый',
          sum: totals.totalEstimateRub,
          storeName: storeTitle,
        })
      : `Здравствуйте${watchedCustomerName.trim() ? `, ${watchedCustomerName.trim()}` : ''}! Сервисный центр ${storeTitle}${watchedDevice.trim() ? ` по поводу ремонта ${watchedDevice.trim()}` : ''}.`;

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

    const rawDeviceText = values.device.trim();
    const cleanSelectedBrand = (selectedBrand ?? '').trim();
    const finalDevice =
      cleanSelectedBrand &&
      rawDeviceText &&
      !rawDeviceText.toLowerCase().includes(cleanSelectedBrand.toLowerCase())
        ? `${cleanSelectedBrand} ${rawDeviceText}`
        : rawDeviceText;
    const finalImei = values.imei.trim();
    const finalKit = repairsCfg.toggles.showKit ? serializedKit : values.kit || 'Только устройство';
    const finalAppearance = serializedAppearance;
    const finalDevicePass = serializedDevicePass;
    const finalEstimateRub = totals.totalEstimateRub;

    try {
      let savedRecord: RepairRecord;

      const preparedWorkDrafts = workLines
        .filter((wl) => wl.name.trim().length > 0)
        .map((wl) => ({
          existingDbLineId: wl.existingDbLineId,
          name: wl.name.trim(),
          price: wl.price,
          qty: Math.max(1, Math.round(wl.qty || 1)),
          serviceId: wl.dbServiceId,
        }));

      if (editingRepair) {
        const isClosedEdit =
          editingRepair.status === 'done' || editingRepair.status === 'cancel';
        await updateRepairIntakeMutation.mutateAsync({
          repairId: editingRepair.id,
          customerId: editingRepair.customerId,
          customerPhone: values.customerPhone,
          customerName: values.customerName,
          device: finalDevice,
          imei: finalImei,
          devicePass: finalDevicePass,
          kit: finalKit,
          problem: values.problem,
          appearance: finalAppearance,
          estimate: finalEstimateRub,
          dueDate: repairsCfg.toggles.showDueDate ? values.dueDate : editingRepair.dueDate ?? '',
          status: isClosedEdit ? undefined : editStatus,
          masterId: editMasterId === '__none__' ? null : editMasterId,
          diagnosis: editDiagnosis,
          warrantyDays: editWarrantyDays,
          approved: editApproved,
          approvedSum: editApproved ? finalEstimateRub : null,
          existingServices: editingRepair.services ?? [],
          workLines: preparedWorkDrafts,
          uploadedPhotos: repairsCfg.toggles.showPhotos ? photos : [],
          staffId: staff.id,
        });

        savedRecord = {
          ...editingRepair,
          customerName: values.customerName.trim(),
          customerPhone: formatPhoneDisplay(values.customerPhone),
          device: finalDevice,
          imei: finalImei,
          devicePass: finalDevicePass,
          kit: finalKit,
          problem: values.problem.trim(),
          appearance: finalAppearance,
          status: isClosedEdit ? editingRepair.status : editStatus,
          diagnosis: editDiagnosis.trim(),
          warrantyDays: editWarrantyDays,
          approved: editApproved,
          approvedSum: editApproved ? finalEstimateRub : null,
          estimate: finalEstimateRub,
          computedTotal: finalEstimateRub,
          dueDate: values.dueDate || null,
          services: preparedWorkDrafts.map((wl, idx) => ({
            id: wl.existingDbLineId ?? idx + 1,
            repairId: editingRepair.id,
            serviceId: wl.serviceId ?? null,
            name: wl.name,
            price: wl.price,
            qty: wl.qty,
          })),
        };

        if (repairsCfg.logic.autoLearnTac) {
          learnRepairTacFromSavedOrder({
            imei: finalImei,
            deviceModel: finalDevice,
          });
        }

        notifications.show({
          color: 'teal',
          title: `Заказ №${editingRepair.num} обновлён`,
          message: 'Данные заказа, работ и стоимости сохранены',
        });
      } else {
        const created = await createRepairMutation.mutateAsync({
          requestId: requestIdRef.current,
          point: currentStore!,
          customerPhone: values.customerPhone,
          customerName: values.customerName,
          device: finalDevice,
          imei: finalImei,
          devicePass: finalDevicePass,
          kit: finalKit,
          problem: values.problem,
          appearance: finalAppearance,
          estimate: finalEstimateRub,
          prepay: totals.prepaymentRub,
          prepayMethod,
          dueDate: repairsCfg.toggles.showDueDate ? values.dueDate : '',
          masterId: editMasterId !== '__none__' ? editMasterId : undefined,
          warrantyDays: editWarrantyDays,
          workLines: preparedWorkDrafts,
          uploadedPhotos: repairsCfg.toggles.showPhotos ? photos : [],
        });

        if (repairsCfg.logic.autoLearnTac) {
          learnRepairTacFromSavedOrder({
            imei: finalImei,
            deviceModel: finalDevice,
          });
        }

        savedRecord = created;

        notifications.show({
          color: 'teal',
          title: `Заказ №${created.num} принят в ремонт`,
          message: `${created.device} зарегистрирован в точке «${currentStore!.name}»`,
        });
      }

      if (intent === 'save_and_print' || (!isEditMode && repairsCfg.logic.autoPrintA4OnSave)) {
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
              ? `Редактирование заказа №${editingRepair?.num}`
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
              {repairsCfg.toggles.showImeiLookup && (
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

                    <Group gap={4} wrap="nowrap">
                      {moduleConfig.stock.logic.externalImeiEnabled && (
                        <Button
                          type="button"
                          size="compact-xs"
                          variant="light"
                          color="violet"
                          loading={externalImeiLoading}
                          disabled={
                            externalImeiLoading ||
                            !isValidImeiOrAppleSerial(String(watch('imei') ?? ''))
                          }
                          data-testid="repair-external-imei-btn"
                          onClick={() => void handleManualExternalImeiCheck()}
                        >
                          {externalImeiLoading ? 'Проверка...' : 'Проверить IMEI'}
                        </Button>
                      )}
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

                  {/* Индикатор распознавания модели / покупки у нас / гарантии / внешнего IMEI-API */}
                  {(recognizedBadgeLabel || externalImeiLoading || externalImeiResult) && (
                    <Group gap={6} wrap="wrap" align="center">
                      {recognizedBadgeLabel && (
                        <Badge
                          size="sm"
                          variant="light"
                          color={recognition.saleMatch?.isPossibleWarranty ? 'teal' : 'blue'}
                          leftSection={<Sparkles size={11} />}
                          data-testid="repair-imei-recognized-badge"
                        >
                          {recognizedBadgeLabel}
                        </Badge>
                      )}
                      {externalImeiLoading && (
                        <Badge size="sm" variant="light" color="violet">
                          Проверка IMEI...
                        </Badge>
                      )}
                      {externalImeiResult?.fmiStatus === 'OFF' && (
                        <Badge
                          size="sm"
                          variant="light"
                          color="teal"
                          data-testid="repair-api-fmi-off"
                        >
                          FMI Выключен (API)
                        </Badge>
                      )}
                    </Group>
                  )}

                  {externalImeiResult?.fmiStatus === 'ON' && (
                    <Alert
                      variant="filled"
                      color="red"
                      py={6}
                      px="xs"
                      icon={<AlertTriangle size={15} />}
                      data-testid="repair-api-fmi-on"
                    >
                      <Text size="xs" fw={700} c="white">
                        Внимание: по данным IMEI-API включён Найти iPhone (FMI ON)!
                      </Text>
                    </Alert>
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
              )}

              {/* 2. Бренд / Модель устройства и Комплектация */}
              <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                <Stack gap="xs">
                  <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                    2. Устройство{repairsCfg.toggles.showKit ? ' и комплектация' : ''}
                  </Text>

                  <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                    <CreatableSelect
                      label="Категория"
                      aria-label="Категория ремонта"
                      data-testid="repair-category-select"
                      placeholder="Категория…"
                      size="sm"
                      clearable
                      value={selectedCategory}
                      onChange={(val) => setSelectedCategory(val)}
                      onCreateOption={(newCat) => {
                        addOption('repairs', 'deviceCategories', newCat);
                      }}
                      creatableLabel={(q) => `+ Добавить новую категорию «${q}»`}
                      data={repairCategoryOptions}
                    />

                    <CreatableSelect
                      label="Бренд"
                      aria-label="Бренд ремонта"
                      data-testid="repair-brand-select"
                      placeholder="Бренд…"
                      size="sm"
                      clearable
                      value={selectedBrand}
                      onChange={(val) => setSelectedBrand(val)}
                      onCreateOption={(newBrand) => {
                        addOption('repairs', 'brands', newBrand);
                        addOption('stock', 'brands', newBrand);
                      }}
                      creatableLabel={(q) => `+ Добавить новый бренд «${q}»`}
                      data={repairBrandOptions}
                    />
                  </SimpleGrid>

                  <Controller
                    control={control}
                    name="device"
                    render={({ field }) => (
                      <Autocomplete
                        label="Модель устройства"
                        placeholder="iPhone 15 Pro, Dyson…"
                        withAsterisk
                        size="sm"
                        data={filteredDeviceSuggestions}
                        value={field.value}
                        onChange={(nextVal) => {
                          field.onChange(nextVal);
                          const detBrand = detectKnownBrandFromText(nextVal, repairBrandOptions);
                          if (detBrand && !selectedBrand) {
                            setSelectedBrand(detBrand);
                          }
                          const detCat = inferRepairCategoryFromDevice(nextVal);
                          if (detCat && !selectedCategory) {
                            setSelectedCategory(detCat);
                          }
                        }}
                        error={errors.device?.message}
                      />
                    )}
                  />

                  {repairsCfg.toggles.showKit && (
                    <Box
                      data-testid="repair-kit-section"
                      pt={8}
                      mt={2}
                      style={{ borderTop: '1px solid #F1F5F9' }}
                    >
                      <Group justify="space-between" align="center" mb={6} wrap="nowrap">
                        <Text size="xs" fw={600} c="#475569">
                          Комплектация при приёме
                        </Text>
                        {!addingKitChip && (
                          <Button
                            type="button"
                            size="compact-xs"
                            radius="xl"
                            variant="subtle"
                            color="blue"
                            px={8}
                            leftSection={<Plus size={11} />}
                            onClick={() => setAddingKitChip(true)}
                            data-testid="repair-add-kit-chip-btn"
                          >
                            Свой вариант
                          </Button>
                        )}
                      </Group>

                      {addingKitChip && (
                        <Group gap={6} mb={8} wrap="nowrap">
                          <TextInput
                            size="xs"
                            style={{ flex: 1 }}
                            autoFocus
                            placeholder="Новый элемент комплекта…"
                            value={newKitChipDraft}
                            onChange={(e) => setNewKitChipDraft(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleCreateCustomKitChip();
                              } else if (e.key === 'Escape') {
                                setNewKitChipDraft('');
                                setAddingKitChip(false);
                              }
                            }}
                          />
                          <ActionIcon
                            type="button"
                            size="sm"
                            color="teal"
                            variant="filled"
                            aria-label="Сохранить вариант комплектации"
                            onClick={handleCreateCustomKitChip}
                          >
                            <Check size={13} />
                          </ActionIcon>
                          <ActionIcon
                            type="button"
                            size="sm"
                            color="gray"
                            variant="subtle"
                            aria-label="Отменить"
                            onClick={() => {
                              setNewKitChipDraft('');
                              setAddingKitChip(false);
                            }}
                          >
                            <X size={13} />
                          </ActionIcon>
                        </Group>
                      )}

                      <Chip.Group
                        multiple
                        value={selectedKitChips}
                        onChange={handleKitChipsChange}
                      >
                        <Group gap={6} wrap="wrap">
                          {Array.from(
                            new Set([...visibleEquipmentChips, ...selectedKitChips]),
                          ).map((kitChip) => (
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
                        mt={8}
                        size="xs"
                        placeholder="Примечание к комплекту…"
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
                  )}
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

                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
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

                  <TextInput
                    size="xs"
                    label="Дополнительный контакт (второй телефон / чей номер / @telegram)"
                    placeholder="Напр.: +7 (920) 036-67-73 (муж Андрей) или @username"
                    value={extraContact}
                    data-testid="repair-extra-contact-input"
                    onChange={(e) => setExtraContact(e.currentTarget.value)}
                  />
                </Stack>
              </Paper>

              {/* 4. Обещанный срок готовности */}
              {repairsCfg.toggles.showDueDate && (
                <Paper
                  p="sm"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#E2E8F0' }}
                  data-testid="repair-due-date-section"
                >
                  <Stack gap={6}>
                    <Group gap={6} align="center">
                      <Clock size={14} color="#2563EB" />
                      <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                        4. Обещанный срок готовности
                      </Text>
                    </Group>

                    <Group gap={6} wrap="wrap">
                      {visibleDeadlinePresets.map((preset) => {
                        const targetIso = computeRepairDueDateIso(preset.offsetDays);
                        const isActive =
                          duePresetLabel === preset.label ||
                          (!duePresetLabel &&
                            watchedDueDate === targetIso &&
                            preset.offsetDays <= 1);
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
              )}

              {/* Произвольные поля раздела «Ремонты» из Конструктора */}
              {repairsCfg.toggles.showCustomFields && (
                <DynamicCustomFields
                  fields={repairsCfg.customFields}
                  values={customFieldValues}
                  onChange={setCustomFieldValues}
                  title="Дополнительные поля ремонта"
                  data-testid="repair-custom-fields-block"
                />
              )}
            </Stack>

            {/* ══ ПРАВАЯ КОЛОНКА: Чипсы симптомов, Осмотр/Доступ и Стоимость ══ */}
            <Stack gap="sm">
              {/* 5. Неисправность устройства (свободный ввод + настраиваемые чипсы + «+ Своя») */}
              <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                <Stack gap="xs">
                  <Group justify="space-between" align="center" wrap="wrap">
                    <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                      5. Неисправность устройства
                    </Text>
                    {parsedProblem.selectedChips.length > 0 && (
                      <Badge size="xs" color="indigo" variant="light">
                        Выбрано: {parsedProblem.selectedChips.length}
                      </Badge>
                    )}
                  </Group>

                  <Stack gap={6}>
                    {REPAIR_FAULT_GROUPS.map((group) => {
                      const groupChips = group.chips.filter(
                        (c) =>
                          visibleFaultSetLower.has(c.toLowerCase()) ||
                          parsedProblem.selectedChips.some(
                            (sel) => sel.toLowerCase() === c.toLowerCase(),
                          ),
                      );
                      if (groupChips.length === 0) return null;
                      return (
                        <Box key={group.id}>
                          <Text size="11px" fw={600} c="dimmed" mb={3}>
                            {group.title}:
                          </Text>
                          <Group gap={5} wrap="wrap">
                            {groupChips.map((chipLabel) => {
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
                      );
                    })}

                    {/* Пользовательские чипсы неисправностей + кнопка «+ Своя» */}
                    <Box>
                      {extraUserFaultChips.length > 0 && (
                        <Text size="11px" fw={600} c="dimmed" mb={3}>
                          Дополнительные чипсы:
                        </Text>
                      )}
                      <Group gap={5} wrap="wrap" align="center">
                        {extraUserFaultChips.map((chipLabel) => {
                          const isChecked = parsedProblem.selectedChips.some(
                            (c) => c.toLowerCase() === chipLabel.toLowerCase(),
                          );
                          return (
                            <Chip
                              key={chipLabel}
                              size="xs"
                              variant="light"
                              color="indigo"
                              checked={isChecked}
                              onChange={() => handleToggleFaultChip(chipLabel)}
                              data-testid={`repair-fault-chip-${chipLabel}`}
                            >
                              {chipLabel}
                            </Chip>
                          );
                        })}

                        {addingFaultChip ? (
                          <Group gap={4} wrap="nowrap">
                            <TextInput
                              size="xs"
                              w={175}
                              autoFocus
                              placeholder="Своя неисправность…"
                              value={newFaultChipDraft}
                              data-testid="repair-custom-fault-input"
                              onChange={(e) => setNewFaultChipDraft(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleCreateCustomFaultChip();
                                } else if (e.key === 'Escape') {
                                  setNewFaultChipDraft('');
                                  setAddingFaultChip(false);
                                }
                              }}
                            />
                            <ActionIcon
                              type="button"
                              size="sm"
                              color="teal"
                              variant="filled"
                              aria-label="Добавить чипс неисправности"
                              data-testid="repair-custom-fault-confirm"
                              onClick={handleCreateCustomFaultChip}
                            >
                              <Check size={13} />
                            </ActionIcon>
                            <ActionIcon
                              type="button"
                              size="sm"
                              color="gray"
                              variant="subtle"
                              aria-label="Отменить"
                              onClick={() => {
                                setNewFaultChipDraft('');
                                setAddingFaultChip(false);
                              }}
                            >
                              <X size={13} />
                            </ActionIcon>
                          </Group>
                        ) : (
                          <Button
                            type="button"
                            size="compact-xs"
                            radius="xl"
                            variant="light"
                            color="indigo"
                            leftSection={<Plus size={11} />}
                            onClick={() => setAddingFaultChip(true)}
                            data-testid="repair-add-fault-chip-btn"
                          >
                            Своя
                          </Button>
                        )}
                      </Group>
                    </Box>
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

              {/* 6. Первичный осмотр и доступ (защита от претензий) */}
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

                  {repairsCfg.toggles.showAppearance && (
                    <Box data-testid="repair-appearance-section">
                      <Text size="11px" fw={600} c="dimmed" mb={4}>
                        Внешнее состояние при приёме (защита от претензий):
                      </Text>
                      <Group gap={5} wrap="wrap" align="center">
                        <Chip.Group
                          multiple
                          value={conditionChips}
                          onChange={(vals) => setConditionChips(vals)}
                        >
                          <Group gap={5} wrap="wrap">
                            {Array.from(
                              new Set([...visibleConditionChips, ...conditionChips]),
                            ).map((condChip) => {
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

                        {addingCondChip ? (
                          <Group gap={4} wrap="nowrap">
                            <TextInput
                              size="xs"
                              w={150}
                              autoFocus
                              placeholder="Новое замечание…"
                              value={newCondChipDraft}
                              onChange={(e) => setNewCondChipDraft(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleCreateCustomConditionChip();
                                } else if (e.key === 'Escape') {
                                  setNewCondChipDraft('');
                                  setAddingCondChip(false);
                                }
                              }}
                            />
                            <ActionIcon
                              type="button"
                              size="sm"
                              color="teal"
                              variant="filled"
                              aria-label="Сохранить чипс состояния"
                              onClick={handleCreateCustomConditionChip}
                            >
                              <Check size={13} />
                            </ActionIcon>
                            <ActionIcon
                              type="button"
                              size="sm"
                              color="gray"
                              variant="subtle"
                              aria-label="Отменить"
                              onClick={() => {
                                setNewCondChipDraft('');
                                setAddingCondChip(false);
                              }}
                            >
                              <X size={13} />
                            </ActionIcon>
                          </Group>
                        ) : (
                          <Button
                            type="button"
                            size="compact-xs"
                            radius="xl"
                            variant="light"
                            color="gray"
                            leftSection={<Plus size={11} />}
                            onClick={() => setAddingCondChip(true)}
                            data-testid="repair-add-condition-chip-btn"
                          >
                            Своё
                          </Button>
                        )}
                      </Group>

                      <TextInput
                        mt={6}
                        size="xs"
                        placeholder="Дополнительные отметки внешнего вида (например: скол правого нижнего угла)…"
                        value={customAppearanceNote}
                        onChange={(e) => setCustomAppearanceNote(e.currentTarget.value)}
                      />
                    </Box>
                  )}

                  {(repairsCfg.toggles.showPasscode || repairsCfg.toggles.showFmiCheck) && (
                  <SimpleGrid
                    cols={{
                      base: 1,
                      sm:
                        repairsCfg.toggles.showPasscode && repairsCfg.toggles.showFmiCheck
                          ? 2
                          : 1,
                    }}
                    spacing="xs"
                    style={{ alignItems: 'end' }}
                  >
                    {repairsCfg.toggles.showPasscode && (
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
                    )}

                    {repairsCfg.toggles.showFmiCheck && (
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
                    )}
                  </SimpleGrid>
                  )}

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

              {/* 7. Услуги и работы (без лимитов + произвольная услуга), запчасти, предоплата и фото */}
              <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                <Stack gap="xs">
                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    <Text size="xs" fw={700} c="dark.7" tt="uppercase">
                      7. Услуги, работы и финансы
                    </Text>

                    <Button
                      type="button"
                      size="compact-xs"
                      variant={arbitraryServiceOpen ? 'filled' : 'light'}
                      color="blue"
                      leftSection={<Plus size={12} />}
                      onClick={() => setArbitraryServiceOpen((prev) => !prev)}
                      data-testid="repair-add-arbitrary-service-toggle"
                    >
                      Произвольная услуга
                    </Button>
                  </Group>

                  <SafeMultiSelect
                    size="xs"
                    label="Работы из справочника услуг"
                    placeholder="Выберите услуги — сумма работ пересчитается автоматически"
                    searchable
                    clearable
                    value={selectedCatalogIds}
                    onChange={handleSelectCatalogServices}
                    data={availableRepairServices.map((svc) => ({
                      value: String(svc.id),
                      label: `${svc.name} — ${svc.price === 0 ? '0 ₽ (бесплатно)' : formatMoney(svc.price)}`,
                    }))}
                  />

                  {/* Инлайн-конструктор произвольной услуги с галочкой «Сохранить в справочник» */}
                  {arbitraryServiceOpen && (
                    <Paper
                      p="xs"
                      radius="sm"
                      withBorder
                      data-testid="repair-arbitrary-service-form"
                      style={{ borderColor: '#BFDBFE', backgroundColor: '#EFF6FF' }}
                    >
                      <Stack gap={6}>
                        <TextInput
                          size="xs"
                          w="100%"
                          label="Название работы / услуги"
                          placeholder="Например: Восстановление сети / модема"
                          value={arbitraryServiceName}
                          data-testid="repair-arbitrary-service-name"
                          onChange={(e) => setArbitraryServiceName(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddArbitraryService();
                            }
                          }}
                        />
                        <Group gap={6} align="flex-end" wrap="wrap">
                          <SafeNumberInput
                            size="xs"
                            w={68}
                            label="Кол-во"
                            min={1}
                            max={999}
                            allowDecimal={false}
                            hideControls
                            value={arbitraryServiceQty}
                            onChange={(val) =>
                              setArbitraryServiceQty(Math.max(1, Math.round(Number(val) || 1)))
                            }
                          />
                          <MoneyInput
                            size="xs"
                            style={{ flex: '1 1 110px', minWidth: 0 }}
                            label="Цена ₽"
                            placeholder="0"
                            hideControls
                            currencySymbol="₽"
                            rightSectionPointerEvents="none"
                            value={arbitraryServicePrice}
                            data-testid="repair-arbitrary-service-price"
                            onChange={(val) => setArbitraryServicePrice(val)}
                          />
                          <Button
                            type="button"
                            size="xs"
                            color="blue"
                            style={{ flexShrink: 0 }}
                            leftSection={<Plus size={13} />}
                            onClick={handleAddArbitraryService}
                            data-testid="repair-arbitrary-service-submit"
                          >
                            Добавить
                          </Button>
                        </Group>

                        <Checkbox
                          size="xs"
                          label="Сохранить в справочник услуг для следующих ремонтов"
                          checked={saveArbitraryToCatalog}
                          data-testid="repair-arbitrary-service-save"
                          onChange={(e) => setSaveArbitraryToCatalog(e.currentTarget.checked)}
                        />
                      </Stack>
                    </Paper>
                  )}

                  {/* Добавленные услуги в заказ с инлайн-редактированием названия, кол-ва, цены и удалением */}
                  {workLines.length > 0 && (
                    <Stack gap={4} data-testid="repair-work-lines-list">
                      {workLines.map((line) => (
                        <Paper
                          key={line.uid}
                          px="xs"
                          py={6}
                          radius="sm"
                          withBorder
                          style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                        >
                          <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                            <TextInput
                              size="xs"
                              style={{ flex: '1 1 150px', minWidth: 0 }}
                              aria-label={`Название услуги ${line.name}`}
                              value={line.name}
                              onChange={(e) =>
                                handleUpdateWorkLineName(line.uid, e.currentTarget.value)
                              }
                            />
                            <Group gap={6} wrap="nowrap">
                              <SafeNumberInput
                                size="xs"
                                w={58}
                                min={1}
                                max={999}
                                allowDecimal={false}
                                hideControls
                                aria-label={`Количество услуги ${line.name}`}
                                value={line.qty}
                                onChange={(val) => handleUpdateWorkLineQty(line.uid, val)}
                              />
                              <MoneyInput
                                size="xs"
                                w={105}
                                aria-label={`Цена услуги ${line.name}`}
                                value={line.price}
                                onChange={(val) => handleUpdateWorkLinePrice(line.uid, val)}
                              />
                              <ActionIcon
                                type="button"
                                size="sm"
                                color="red"
                                variant="subtle"
                                aria-label={`Удалить услугу ${line.name}`}
                                onClick={() => handleRemoveWorkLine(line.uid)}
                              >
                                <X size={14} />
                              </ActionIcon>
                            </Group>
                          </Group>
                        </Paper>
                      ))}
                    </Stack>
                  )}

                  {/* Произвольные запчасти с поставщиком и себестоимостью (вычитается из суммы ремонта) */}
                  {repairsCfg.toggles.showPartsCost && (
                  <Paper
                    p="xs"
                    radius="sm"
                    withBorder
                    style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                    data-testid="repair-intake-custom-parts-block"
                  >
                    <Stack gap={6}>
                      <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                        <Box>
                          <Text size="xs" fw={700}>
                            Запчасти и себестоимость
                          </Text>
                          {canViewCost && customPartsPurchaseTotalRub > 0 && (
                            <Text size="10px" c="teal.8" className="tabular-nums">
                              Себестоимость запчастей: {formatMoney(customPartsPurchaseTotalRub)}{' '}
                              (автоматически вычитается из стоимости ремонта)
                            </Text>
                          )}
                        </Box>
                        <Button
                          type="button"
                          size="compact-xs"
                          variant={customPartFormOpen ? 'filled' : 'light'}
                          color="teal"
                          leftSection={<Plus size={12} />}
                          onClick={() => setCustomPartFormOpen((o) => !o)}
                          data-testid="repair-intake-add-custom-part-toggle"
                        >
                          Добавить запчасть
                        </Button>
                      </Group>

                      {customPartFormOpen && (
                        <Paper
                          p="xs"
                          radius="sm"
                          withBorder
                          style={{ borderColor: '#99F6E4', backgroundColor: '#F0FDFA' }}
                        >
                          <Stack gap={6}>
                            <SimpleGrid
                              cols={{ base: 1, sm: 2 }}
                              spacing={6}
                              style={{ alignItems: 'end' }}
                            >
                              <TextInput
                                size="xs"
                                label="Название запчасти"
                                placeholder="Дисплей iPhone 14 Pro Original"
                                value={customPartName}
                                data-testid="repair-intake-part-name"
                                onChange={(e) => setCustomPartName(e.currentTarget.value)}
                              />
                              <Autocomplete
                                size="xs"
                                label="Поставщик (от кого)"
                                placeholder="GreenSpark, Профи, Донор…"
                                data={suppliersQuery.data ?? []}
                                value={customPartSupplier}
                                data-testid="repair-intake-part-supplier"
                                onChange={setCustomPartSupplier}
                              />
                            </SimpleGrid>
                            <Group gap={6} align="flex-end" wrap="wrap">
                              {canViewCost && (
                                <MoneyInput
                                  size="xs"
                                  style={{ flex: '1 1 120px' }}
                                  label="Себестоимость (закуп ₽)"
                                  placeholder="0"
                                  value={customPartCost}
                                  data-testid="repair-intake-part-cost"
                                  onChange={setCustomPartCost}
                                />
                              )}
                              <MoneyInput
                                size="xs"
                                style={{ flex: '1 1 120px' }}
                                label="Доп. цена клиенту (₽)"
                                placeholder="0 (вкл. в работу)"
                                value={customPartClientPrice}
                                onChange={setCustomPartClientPrice}
                              />
                              <SafeNumberInput
                                size="xs"
                                w={64}
                                label="Шт."
                                min={1}
                                max={999}
                                allowDecimal={false}
                                hideControls
                                value={customPartQty}
                                onChange={(v) =>
                                  setCustomPartQty(Math.max(1, Math.round(Number(v) || 1)))
                                }
                              />
                              <Button
                                type="button"
                                size="xs"
                                color="teal"
                                onClick={handleAddIntakeCustomPart}
                                data-testid="repair-intake-part-submit"
                              >
                                Добавить
                              </Button>
                            </Group>
                          </Stack>
                        </Paper>
                      )}

                      {customParts.length > 0 && (
                        <Stack gap={4}>
                          {customParts.map((cp) => (
                            <Paper
                              key={cp.id}
                              px="xs"
                              py={4}
                              radius="sm"
                              withBorder
                              style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
                            >
                              <Group justify="space-between" align="center" wrap="nowrap" gap={6}>
                                <Box style={{ minWidth: 0, flex: 1 }}>
                                  <Text size="xs" fw={600} lineClamp={1}>
                                    {cp.name} {cp.qty > 1 ? `× ${cp.qty}` : ''}
                                  </Text>
                                  <Text size="10px" c="dimmed" className="tabular-nums">
                                    {cp.supplier ? `Поставщик: ${cp.supplier}` : 'Без поставщика'}
                                    {canViewCost ? ` · Закуп: ${formatMoney(cp.cost * cp.qty)}` : ''}
                                    {cp.clientPrice > 0
                                      ? ` · Клиенту: +${formatMoney(cp.clientPrice * cp.qty)}`
                                      : ' · Входит в стоимость ремонта'}
                                  </Text>
                                </Box>
                                <ActionIcon
                                  type="button"
                                  size="xs"
                                  color="red"
                                  variant="subtle"
                                  aria-label={`Удалить запчасть ${cp.name}`}
                                  onClick={() =>
                                    commitCustomPartsUpdate(
                                      customParts.filter((item) => item.id !== cp.id),
                                    )
                                  }
                                >
                                  <X size={13} />
                                </ActionIcon>
                              </Group>
                            </Paper>
                          ))}
                        </Stack>
                      )}
                    </Stack>
                  </Paper>
                  )}

                  <SimpleGrid
                    cols={{
                      base: 1,
                      sm:
                        1 +
                        (repairsCfg.toggles.showPartsCost ? 1 : 0) +
                        (repairsCfg.toggles.showPrepayment ? 1 : 0),
                    }}
                    spacing="xs"
                    style={{ alignItems: 'end' }}
                  >
                    <MoneyInput
                      size="xs"
                      label="Работы / услуги"
                      placeholder="0"
                      disabled={workLines.length > 0}
                      description={
                        workLines.length > 0 ? 'Сумма по строкам работ' : undefined
                      }
                      value={servicesCostRub}
                      onChange={(safeVal) => {
                        if (workLines.length > 0) return;
                        setServicesCostRub(safeVal);
                        setValue('estimate', safeVal + partsCostRub, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }}
                    />

                    {repairsCfg.toggles.showPartsCost && (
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
                    )}

                    {repairsCfg.toggles.showPrepayment && (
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
                    )}
                  </SimpleGrid>

                  {repairsCfg.toggles.showPrepayment && !isEditMode && totals.prepaymentRub > 0 && (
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

                  <Paper
                    p="xs"
                    radius="sm"
                    withBorder
                    style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                    data-testid="repair-staff-payroll-card"
                  >
                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
                      <SafeSelect
                        size="xs"
                        label="Мастер (кто выполняет работу — в ЗП)"
                        allowDeselect={false}
                        value={editMasterId}
                        data-testid="repair-intake-master-select"
                        onChange={(val) => setEditMasterId(val || '__none__')}
                        data={[
                          { value: '__none__', label: 'Не назначен' },
                          ...(staffOptionsQuery.data ?? []).map((s) => ({
                            value: s.id,
                            label: s.fullName,
                          })),
                        ]}
                      />
                      <SafeSelect
                        size="xs"
                        label="Продавец / приёмщик (в ЗП)"
                        allowDeselect={false}
                        value={editSellerId}
                        data-testid="repair-intake-seller-select"
                        onChange={(val) => setEditSellerId(val || '__none__')}
                        data={[
                          { value: '__none__', label: 'Не указан' },
                          ...(staff.id &&
                          !(staffOptionsQuery.data ?? []).some((s) => s.id === staff.id)
                            ? [{ value: staff.id, label: staff.fullName }]
                            : []),
                          ...(staffOptionsQuery.data ?? []).map((s) => ({
                            value: s.id,
                            label: s.fullName,
                          })),
                        ]}
                      />
                    </SimpleGrid>
                  </Paper>

                  {isEditMode && editingRepair && (
                    <Paper
                      p="xs"
                      radius="sm"
                      withBorder
                      style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                      data-testid="repair-edit-order-workflow-card"
                    >
                      <Stack gap="xs">
                        <Text size="11px" fw={700} c="dimmed" tt="uppercase">
                          Статус, диагностика и гарантия
                        </Text>
                        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
                          {editingRepair.status !== 'done' && editingRepair.status !== 'cancel' ? (
                            <SafeSelect
                              size="xs"
                              label="Статус заказа"
                              allowDeselect={false}
                              value={editStatus}
                              onChange={(val) => {
                                if (val) {
                                  setEditStatus(
                                    val as Exclude<RepairStatusKey, 'done' | 'cancel'>,
                                  );
                                }
                              }}
                              data={EDITABLE_REPAIR_STATUS_OPTIONS}
                            />
                          ) : (
                            <Box>
                              <Text size="xs" fw={600} mb={4}>
                                Статус заказа
                              </Text>
                              <Badge
                                size="md"
                                color={REPAIR_STATUS_META[editingRepair.status].color}
                                variant="light"
                              >
                                {REPAIR_STATUS_META[editingRepair.status].label}
                              </Badge>
                            </Box>
                          )}



                          <SafeNumberInput
                            size="xs"
                            label="Гарантия (дней)"
                            min={0}
                            max={1095}
                            allowDecimal={false}
                            value={editWarrantyDays}
                            onChange={(val) =>
                              setEditWarrantyDays(Math.max(0, Math.round(Number(val) || 0)))
                            }
                          />
                        </SimpleGrid>

                        <Checkbox
                          size="xs"
                          label="Стоимость ремонта согласована с клиентом"
                          checked={editApproved}
                          onChange={(e) => setEditApproved(e.currentTarget.checked)}
                        />

                        <Textarea
                          size="xs"
                          label="Результат диагностики / комментарий мастера"
                          placeholder="Заключение мастера по итогам диагностики…"
                          minRows={2}
                          autosize
                          value={editDiagnosis}
                          onChange={(e) => setEditDiagnosis(e.currentTarget.value)}
                        />
                      </Stack>
                    </Paper>
                  )}

                  {repairsCfg.toggles.showPhotos && (
                    <Box pt={2} data-testid="repair-photos-section">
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
