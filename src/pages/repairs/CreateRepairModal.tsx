import { useEffect, useMemo, useRef, useState } from 'react';
import { SafeModal, SafeMultiSelect } from '../../core/ui';
import {
  ActionIcon,
  Alert,
  Autocomplete,
  Badge,
  Box,
  Button,
  Chip,
  Divider,
  Group,
  Image,
  NumberInput,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
} from '@mantine/core';
import { Dropzone } from '@mantine/dropzone';
import { IOS_SAFE_IMAGE_ACCEPT_MIMES } from '../../utils/imageCompression';
import { useResponsive } from '../../hooks/useResponsive';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import {
  Camera,
  CheckCircle2,
  FileText,
  ImagePlus,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { useCustomerLookup } from '../../api/pos';
import { addRepairWorkAction, useCreateRepair, useServicePriceCatalog, useUploadRepairPhoto } from '../../api/repairs';
import { useServicesCatalog } from '../../features/services/servicesCatalog';
import type {
  PendingClientContext,
  RepairRecord,
  StaffProfile,
  StorePoint,
  UploadedDevicePhoto,
} from '../../api/types';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import { repairToIntakeActPrintData } from '../../features/printing/presets';
import { printRepairActA4 } from '../../features/printing/printEngine';
import {
  formatSuggestedTacProductName,
  isAccessoryOrSparePartName,
  lookupTacModel,
  preloadGsmaTacDatabase,
} from '../../features/stock/tacDatabase';
import { queryServerDeviceLookup, syncServerDeviceHints } from '../../features/stock/serverDeviceLookup';
import {
  normalizeWarrantyCode,
  useWarrantyLookup,
  type PendingWarrantyRepairDraft,
} from '../../features/warranty/useWarrantyLookup';
import { playScannerBeep, useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { CameraScannerModal } from '../stock/CameraScannerModal';
import {
  classifyScannedCode,
  isEsimEidBarcode,
  isValidImeiLuhn,
} from '../../utils/barcodeClassifier';
import { cleanImeiDigits, formatMoney, formatPhoneDisplay, generateUuid } from '../../utils/format';
import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import {
  CreateRepairSchema,
  type CreateRepairFormValues,
} from '../../validators/repair.schema';

const MAX_REPAIR_PHOTOS = 5;

const POPULAR_DEVICE_SUGGESTIONS = [
  'Apple iPhone 16 Pro Max',
  'Apple iPhone 16 Pro',
  'Apple iPhone 15 Pro Max',
  'Apple iPhone 15 Pro',
  'Apple iPhone 15',
  'Apple iPhone 14 Pro Max',
  'Apple iPhone 14 Pro',
  'Apple iPhone 13 Pro',
  'Apple iPhone 13',
  'Apple iPhone 12',
  'Apple iPhone 11',
  'Apple iPad Pro 11"',
  'Apple MacBook Air M2',
  'Apple MacBook Pro 14"',
  'Apple Watch Series 9',
  'Dyson Airwrap HS05',
  'Dyson Supersonic HD07',
];

const KIT_PRESETS = [
  'Только устройство',
  'Чехол',
  'SIM-лоток',
  'Коробка',
  'Зарядка',
] as const;

const PROBLEM_PRESETS = [
  'Разбит дисплей / стекло',
  'Быстро разряжается АКБ',
  'Не заряжается (разъём)',
  'Не включается',
  'Попадание влаги',
] as const;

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

interface CreateRepairModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  currentStore: StorePoint | null;
  initialCustomer?: PendingClientContext | null;
  initialWarrantyDraft?: PendingWarrantyRepairDraft | null;
}

export function CreateRepairModal({
  opened,
  onClose,
  staff,
  currentStore,
  initialCustomer,
  initialWarrantyDraft,
}: CreateRepairModalProps) {
  const { isMobile } = useResponsive();
  const requestIdRef = useRef<string>(generateUuid());

  const [photos, setPhotos] = useState<UploadedDevicePhoto[]>([]);
  const [selectedKitChips, setSelectedKitChips] = useState<string[]>(['Только устройство']);
  const [createdOrder, setCreatedOrder] = useState<RepairRecord | null>(null);
  const [printingAct, setPrintingAct] = useState(false);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [recognizedHint, setRecognizedHint] = useState<string | null>(null);
  const autoRecognizedDeviceRef = useRef<string>('');
  const lastEvaluatedCodeRef = useRef<string>('');
  const { activeServices: localCatalogServices } = useServicesCatalog();
  const dbServicesQuery = useServicePriceCatalog();

  const createRepairMutation = useCreateRepair(staff);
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
  const watchedProblem = watch('problem');
  const watchedImei = watch('imei');

  const normalizedLookupCode = normalizeWarrantyCode(watchedImei);
  const imeiDigits = cleanImeiDigits(watchedImei);
  const is15DigitImei = /^\d{15}$/.test(normalizedLookupCode) || imeiDigits.length === 15;
  const imeiLuhnOk = is15DigitImei ? isValidImeiLuhn(imeiDigits.slice(0, 15)) : null;

  const warrantyHistoryLookup = useWarrantyLookup(
    opened && !initialWarrantyDraft && normalizedLookupCode.length >= 8 ? normalizedLookupCode : '',
    {
      staff,
      stores: currentStore ? [currentStore] : [],
    },
  );

  const customerLookupQuery = useCustomerLookup(watchedPhone);
  useEffect(() => {
    const found = customerLookupQuery.data;
    if (found?.name && !getValues('customerName').trim()) {
      setValue('customerName', found.name, { shouldValidate: true });
    }
  }, [customerLookupQuery.data, getValues, setValue]);

  useEffect(() => {
    if (opened) {
      requestIdRef.current = generateUuid();
      if (initialWarrantyDraft) {
        const kitStr = initialWarrantyDraft.kit?.trim() || 'Только устройство';
        const matchedPresets = KIT_PRESETS.filter((preset) =>
          kitStr.toLowerCase().includes(preset.toLowerCase()),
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
          kit: kitStr,
          problem: initialWarrantyDraft.warrantyNote || '',
          estimate: 0,
        });
        setSelectedKitChips(
          matchedPresets.length > 0 ? [...matchedPresets] : ['Только устройство'],
        );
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
      }
      setPhotos([]);
      setSelectedServiceIds([]);
      setCreatedOrder(null);
      setCameraOpen(false);
      setRecognizedHint(null);
      autoRecognizedDeviceRef.current = '';
      lastEvaluatedCodeRef.current = '';
      void preloadGsmaTacDatabase();
      void syncServerDeviceHints();
    }
  }, [opened, initialCustomer, initialWarrantyDraft, reset]);

  const applyScannedOrTypedRepairCode = (rawInput: string) => {
    const trimmed = String(rawInput ?? '').trim();
    if (!trimmed) return;

    if (isEsimEidBarcode(trimmed)) {
      playScannerBeep('error');
      notifications.show({
        color: 'orange',
        title: 'Отсканирован EID (eSIM, 32 цифры)',
        message: 'Отсканируйте штрихкод IMEI (15 цифр) или серийный номер S/N устройства',
      });
      setValue('imei', '', { shouldValidate: true });
      return;
    }

    const normalized = !/\s/.test(trimmed) ? normalizeScannerCode(trimmed) : trimmed;
    const classified = classifyScannedCode(normalized);
    const canonicalValue =
      classified.type === 'imei' || classified.type === 'serial'
        ? classified.value
        : normalizeWarrantyCode(normalized) || normalized;
    setValue('imei', canonicalValue, { shouldDirty: true, shouldValidate: true });
  };

  // Глобальный перехват USB / Bluetooth сканера в модалке приёма ремонта
  useBarcodeScanner({
    enabled: opened && !cameraOpen && !createdOrder,
    minLength: 8,
    onScan: (scanned) => {
      playScannerBeep('success');
      applyScannedOrTypedRepairCode(scanned);
    },
  });

  // 1. Приоритет №1: история продаж / склада CRM по точному 15-значному IMEI или серийному номеру
  useEffect(() => {
    if (!opened || initialWarrantyDraft) return;
    const dossier = warrantyHistoryLookup.dossier;
    if (!dossier || dossier.status === 'not_found') return;

    const historyModel = (dossier.device?.model ?? '').trim();
    if (historyModel && !isAccessoryOrSparePartName(historyModel)) {
      const currentDevice = getValues('device').trim();
      const canUpgradeDevice =
        !currentDevice ||
        currentDevice === autoRecognizedDeviceRef.current ||
        historyModel.toLowerCase().startsWith(currentDevice.toLowerCase());
      if (canUpgradeDevice && currentDevice !== historyModel) {
        autoRecognizedDeviceRef.current = historyModel;
        setValue('device', historyModel, { shouldDirty: true, shouldValidate: true });
      }
    }

    const sale = dossier.sale;
    if (sale) {
      if (
        sale.customerPhone &&
        !getValues('customerPhone').replace(/\D+/g, '').trim()
      ) {
        setValue('customerPhone', formatPhoneDisplay(sale.customerPhone), {
          shouldDirty: true,
          shouldValidate: true,
        });
      }
      if (
        sale.customerName &&
        sale.customerName !== 'Розничный покупатель' &&
        sale.customerName !== 'Без имени' &&
        !getValues('customerName').trim()
      ) {
        setValue('customerName', sale.customerName, {
          shouldDirty: true,
          shouldValidate: true,
        });
      }
      setRecognizedHint(
        `Найдено в истории продаж CRM: чек №${sale.saleNum} (${dossier.statusTitle})`,
      );
    } else if (historyModel && !isAccessoryOrSparePartName(historyModel)) {
      setRecognizedHint(`Устройство найдено в базе CRM: ${historyModel}`);
    }
  }, [opened, initialWarrantyDraft, warrantyHistoryLookup.dossier, getValues, setValue]);

  // 2. Приоритет №2: 78 038 TAC GSMA + серверный public.device_lookup (строго без выдумывания памяти/цвета и без аксессуаров)
  useEffect(() => {
    if (!opened || initialWarrantyDraft) return;
    const raw = String(watchedImei ?? '').trim();
    if (!raw) {
      lastEvaluatedCodeRef.current = '';
      setRecognizedHint(null);
      return;
    }

    if (isEsimEidBarcode(raw)) {
      applyScannedOrTypedRepairCode(raw);
      return;
    }

    const digits = cleanImeiDigits(raw);
    if (digits.length !== 15) return;
    if (lastEvaluatedCodeRef.current === digits) return;
    lastEvaluatedCodeRef.current = digits;

    const currentDevice = getValues('device').trim();
    const canAutoSetModel = !currentDevice || currentDevice === autoRecognizedDeviceRef.current;

    const localTacHit = lookupTacModel(digits);
    if (localTacHit && !isAccessoryOrSparePartName(localTacHit.model)) {
      const cleanName = formatSuggestedTacProductName(localTacHit);
      if (cleanName && canAutoSetModel && currentDevice !== cleanName) {
        autoRecognizedDeviceRef.current = cleanName;
        setValue('device', cleanName, { shouldDirty: true, shouldValidate: true });
        setRecognizedHint((prev) => prev ?? `Модель определена по TAC ${digits.slice(0, 8)}: ${cleanName}`);
      }
    }

    let cancelled = false;
    void (async () => {
      const serverHit = await queryServerDeviceLookup(digits);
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
      if ((!latestDevice || latestDevice === autoRecognizedDeviceRef.current) && latestDevice !== serverModel) {
        autoRecognizedDeviceRef.current = serverModel;
        setValue('device', serverModel, { shouldDirty: true, shouldValidate: true });
        setRecognizedHint((prev) => prev ?? `Модель определена по базе IMEI: ${serverModel}`);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [opened, initialWarrantyDraft, watchedImei, getValues, setValue]);

  const handleKitChipsChange = (nextChips: string[]) => {
    let cleaned = nextChips;
    if (nextChips.includes('Только устройство') && !selectedKitChips.includes('Только устройство')) {
      cleaned = ['Только устройство'];
    } else if (nextChips.length > 1 && nextChips.includes('Только устройство')) {
      cleaned = nextChips.filter((c) => c !== 'Только устройство');
    }
    setSelectedKitChips(cleaned);
    if (cleaned.length > 0) {
      setValue('kit', cleaned.join(', '), { shouldDirty: true });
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
    const prevSum = selectedServiceIds.reduce((acc, id) => {
      const hit = availableRepairServices.find((x) => x.id === id);
      return acc + (hit?.price ?? 0);
    }, 0);
    const nextSum = nextIds.reduce((acc, id) => {
      const hit = availableRepairServices.find((x) => x.id === id);
      return acc + (hit?.price ?? 0);
    }, 0);
    setSelectedServiceIds(nextIds);

    const curEstimate = Number(getValues('estimate')) || 0;
    const manualDelta = Math.max(0, curEstimate - prevSum);
    setValue('estimate', manualDelta + nextSum, { shouldDirty: true, shouldValidate: true });
  };

  const handleCloseAll = () => {
    setCreatedOrder(null);
    onClose();
  };

  const onValid = async (values: CreateRepairFormValues) => {
    if (createRepairMutation.isPending) return;
    if (!currentStore) {
      notifications.show({
        color: 'red',
        title: 'Точка не выбрана',
        message: 'Выберите торговую точку перед приёмкой устройства в ремонт',
      });
      return;
    }

    try {
      const created = await createRepairMutation.mutateAsync({
        requestId: requestIdRef.current,
        point: currentStore,
        customerPhone: values.customerPhone,
        customerName: values.customerName,
        device: values.device,
        imei: values.imei,
        devicePass: values.devicePass,
        kit: values.kit,
        problem: values.problem,
        appearance: values.appearance,
        estimate: values.estimate,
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
            // если таблица работ недоступна офлайн — предварительная сумма уже сохранена в estimate
          }
        }
      }

      notifications.show({
        color: 'teal',
        title: `Заказ №${created.num} создан`,
        message: `${created.device} принят в сервисный центр «${currentStore.name}»`,
      });
      setCreatedOrder(created);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось создать заказ на ремонт',
        message: err instanceof Error ? err.message : 'Проверьте заполнение полей',
      });
    }
  };

  const handlePrintAct = async () => {
    if (!createdOrder) return;
    setPrintingAct(true);
    try {
      await printRepairActA4([
        repairToIntakeActPrintData(createdOrder, currentStore?.name || 'iCase'),
      ]);
    } catch {
      // уведомление уже показано printEngine
    } finally {
      setPrintingAct(false);
    }
  };

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={handleCloseAll}
      fullScreen={isMobile}
      centered
      size={createdOrder ? 'md' : 'lg'}
      title={
        createdOrder ? (
          <Group gap="xs">
            <ThemeIcon size={28} radius="xl" color="teal" variant="light">
              <CheckCircle2 size={18} />
            </ThemeIcon>
            <Text fw={700} size="md">
              Устройство принято в ремонт
            </Text>
          </Group>
        ) : (
          <Group gap="xs">
            {initialWarrantyDraft ? (
              <ShieldCheck size={18} color="#0D9488" />
            ) : (
              <Wrench size={18} color="#2563EB" />
            )}
            <Text fw={700} size="md">
              {initialWarrantyDraft
                ? 'Принять устройство в гарантийный ремонт'
                : 'Принять устройство в ремонт'}
            </Text>
          </Group>
        )
      }
    >
      {createdOrder ? (
        <Stack gap="md">
          <Paper p="md" style={{ backgroundColor: '#F8FAFC' }}>
            <Group justify="space-between" align="flex-start">
              <Box>
                <Text size="xs" c="dimmed">
                  Номер заказа
                </Text>
                <Text size="lg" fw={800} className="tabular-nums">
                  №{createdOrder.num}
                </Text>
                <Text size="xs" c="dimmed" mt={2}>
                  {createdOrder.customerName} ({createdOrder.customerPhone})
                </Text>
              </Box>
              <Badge size="lg" color="blue" variant="light" className="tabular-nums">
                {createdOrder.estimate > 0
                  ? `~ ${formatMoney(createdOrder.estimate)}`
                  : 'По диагностике'}
              </Badge>
            </Group>

            <Divider my="xs" color="#E2E8F0" />

            <Stack gap={4}>
              <Text size="xs">
                Устройство: <b>{createdOrder.device}</b>
                {createdOrder.imei ? ` (${createdOrder.imei})` : ''}
              </Text>
              <Text size="xs">
                Неисправность: <b>{createdOrder.problem}</b>
              </Text>
              <Text size="xs" c="dimmed">
                Комплектность: {createdOrder.kit || 'Только устройство'}
              </Text>
            </Stack>
          </Paper>

          <Stack gap="xs">
            <Button
              color="blue"
              fullWidth
              size="md"
              leftSection={<FileText size={16} />}
              loading={printingAct}
              onClick={() => void handlePrintAct()}
              data-autofocus
            >
              Печать акта приёма (А4)
            </Button>
            <Button variant="default" fullWidth onClick={handleCloseAll}>
              Готово
            </Button>
          </Stack>
        </Stack>
      ) : (
        <form onSubmit={handleSubmit(onValid)} noValidate className="crm-modal-form">
          <Stack gap="md" className="crm-modal-body">
            {initialWarrantyDraft && (
              <Alert
                variant="light"
                color="teal"
                icon={<ShieldCheck size={16} />}
                title="Гарантийное обращение из чекера IMEI"
              >
                Данные устройства, IMEI, клиента и пометка «{initialWarrantyDraft.warrantyNote}»
                подставлены автоматически. Дополните описание дефекта со слов клиента.
              </Alert>
            )}

            {/* 1. Клиент */}
            <Paper p="sm" style={{ backgroundColor: '#F8FAFC' }}>
              <Stack gap="xs">
                <Group justify="space-between" align="center">
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    1. Клиент
                  </Text>
                  {customerLookupQuery.data && (
                    <Badge
                      size="xs"
                      color="teal"
                      variant="light"
                      leftSection={<UserCheck size={11} />}
                    >
                      Найден в базе клиентов
                    </Badge>
                  )}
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
                        data-autofocus
                        value={field.value}
                        onChange={(masked) => field.onChange(masked)}
                        error={errors.customerPhone?.message}
                      />
                    )}
                  />

                  <TextInput
                    label="Имя клиента"
                    placeholder="Например: Алексей Смирнов"
                    withAsterisk
                    {...register('customerName')}
                    error={errors.customerName?.message}
                  />
                </SimpleGrid>
              </Stack>
            </Paper>

            {/* 2. Устройство и комплектность */}
            <Stack gap="xs">
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                2. Устройство и комплектность
              </Text>

              <SafeMultiSelect
                label="Добавить работы из справочника услуг"
                placeholder="Выберите одну или несколько услуг — сумма посчитается автоматически"
                searchable
                clearable
                value={selectedServiceIds}
                onChange={handleSelectCatalogServices}
                data={availableRepairServices.map((svc) => ({
                  value: String(svc.id),
                  label: `${svc.name} — ${svc.price === 0 ? '0 ₽ (бесплатно)' : formatMoney(svc.price)}`,
                }))}
              />

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                <Controller
                  control={control}
                  name="device"
                  render={({ field }) => (
                    <Autocomplete
                      label="Модель устройства"
                      placeholder="iPhone 15 Pro, Dyson…"
                      withAsterisk
                      data={POPULAR_DEVICE_SUGGESTIONS}
                      value={field.value}
                      onChange={field.onChange}
                      error={errors.device?.message}
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="imei"
                  render={({ field }) => (
                    <TextInput
                      label={
                        <Group gap={6} component="span" align="center" wrap="nowrap">
                          <span>IMEI / Серийный номер</span>
                          {imeiLuhnOk === true && (
                            <Badge size="xs" color="teal" variant="light">
                              ✓ Luhn OK
                            </Badge>
                          )}
                          {imeiLuhnOk === false && (
                            <Badge size="xs" color="orange" variant="light">
                              Проверьте Luhn
                            </Badge>
                          )}
                        </Group>
                      }
                      placeholder="Скан или ввод IMEI / S/N"
                      className="mono-imei"
                      value={field.value}
                      onChange={(e) => {
                        const rawVal = e.currentTarget.value;
                        if (isEsimEidBarcode(rawVal)) {
                          applyScannedOrTypedRepairCode(rawVal);
                          return;
                        }
                        const nextVal =
                          rawVal && !/\s/.test(rawVal)
                            ? normalizeScannerCode(rawVal)
                            : rawVal;
                        field.onChange(nextVal);
                      }}
                      onBlur={() => {
                        field.onBlur();
                        if (field.value?.trim()) {
                          applyScannedOrTypedRepairCode(field.value);
                        }
                      }}
                      rightSection={
                        <ActionIcon
                          variant="subtle"
                          color="blue"
                          size="sm"
                          aria-label="Сканировать IMEI камерой"
                          onClick={() => setCameraOpen(true)}
                        >
                          <Camera size={15} />
                        </ActionIcon>
                      }
                      error={errors.imei?.message}
                    />
                  )}
                />

                <TextInput
                  label="Пароль / ПИН экрана"
                  placeholder="Например: 123456 (опционально)"
                  {...register('devicePass')}
                  error={errors.devicePass?.message}
                />
              </SimpleGrid>

              {recognizedHint && (
                <Group gap={6} align="center">
                  <Badge
                    size="sm"
                    variant="light"
                    color="teal"
                    leftSection={<Sparkles size={11} />}
                    data-testid="repair-imei-recognized-badge"
                  >
                    {recognizedHint}
                  </Badge>
                </Group>
              )}

              <Stack gap={6}>
                <Text size="xs" fw={600} c="dimmed">
                  Быстрый выбор комплектности
                </Text>
                <Chip.Group multiple value={selectedKitChips} onChange={handleKitChipsChange}>
                  <Group gap={6} wrap="wrap">
                    {KIT_PRESETS.map((preset) => (
                      <Chip key={preset} value={preset} size="xs" variant="light" color="blue">
                        {preset}
                      </Chip>
                    ))}
                  </Group>
                </Chip.Group>

                <TextInput
                  size="xs"
                  placeholder="Комплектность при приёме"
                  {...register('kit')}
                  error={errors.kit?.message}
                />
              </Stack>
            </Stack>

            {/* 3. Неисправность и предварительная оценка */}
            <Stack gap="xs">
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                3. Неисправность и оценка
              </Text>

              <Group gap={6} wrap="wrap">
                {PROBLEM_PRESETS.map((preset) => (
                  <Chip
                    key={preset}
                    size="xs"
                    variant="light"
                    color="indigo"
                    checked={watchedProblem.toLowerCase().includes(preset.toLowerCase())}
                    onChange={() => {
                      const cur = getValues('problem').trim();
                      const next = cur ? `${cur}; ${preset}` : preset;
                      setValue('problem', next, { shouldValidate: true });
                    }}
                  >
                    {preset}
                  </Chip>
                ))}
              </Group>

              <Textarea
                label="Описание неисправности (со слов клиента)"
                placeholder="Подробно опишите дефект и симптомы…"
                withAsterisk
                minRows={2}
                autosize
                {...register('problem')}
                error={errors.problem?.message}
              />

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                <Controller
                  control={control}
                  name="estimate"
                  render={({ field }) => (
                    <NumberInput
                      label="Ориентировочная стоимость (₽)"
                      placeholder="0 (по диагностике)"
                      thousandSeparator=" "
                      allowNegative={false}
                      min={0}
                      decimalScale={2}
                      hideControls
                      value={field.value}
                      onChange={(val) => field.onChange(val === '' ? 0 : Number(val))}
                      error={errors.estimate?.message}
                    />
                  )}
                />

                <TextInput
                  label="Плановый срок готовности"
                  type="date"
                  {...register('dueDate')}
                />

                <TextInput
                  label="Внешнее состояние / царапины"
                  placeholder="Потёртости на рамке, скол угла"
                  {...register('appearance')}
                  error={errors.appearance?.message}
                />
              </SimpleGrid>
            </Stack>

            {/* 4. Фото состояния до ремонта (до 5 фото с авто-сжатием compressorjs) */}
            <Paper p="sm" style={{ backgroundColor: '#F8FAFC' }}>
              <Stack gap="xs">
                <Group justify="space-between" align="center">
                  <Group gap={6}>
                    <ImagePlus size={16} color="#2563EB" />
                    <Text size="xs" fw={700}>
                      Фото состояния до ремонта (до {MAX_REPAIR_PHOTOS} фото, авто-сжатие JPEG)
                    </Text>
                  </Group>
                  <Badge size="xs" variant="light" color={photos.length > 0 ? 'teal' : 'gray'}>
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
                        message: 'Выберите фотографию в формате JPEG, PNG или WebP (до 15 МБ).',
                      });
                    }}
                    accept={[...IOS_SAFE_IMAGE_ACCEPT_MIMES]}
                    maxSize={15 * 1024 * 1024}
                    loading={uploadPhotoMutation.isPending}
                    radius="md"
                    p="sm"
                    style={{ backgroundColor: '#FFFFFF', border: '1px dashed #CBD5E1' }}
                  >
                    <Group justify="center" gap="xs" mih={40} style={{ pointerEvents: 'none' }}>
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
                        Загрузите фото сколов, трещин или следов вскрытия до начала работ
                      </Text>
                    </Group>
                  </Dropzone>
                )}

                {photos.length > 0 && (
                  <Group gap="xs" wrap="wrap">
                    {photos.map((ph) => (
                      <Paper key={ph.id} p={4} pos="relative" w={86}>
                        <Image
                          src={ph.previewUrl}
                          alt={ph.name}
                          h={60}
                          w={76}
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
          </Stack>

          <Box className="crm-sticky-modal-footer">
            <Group justify="flex-end" grow={isMobile} gap="xs">
              <Button variant="default" className="crm-touch-btn" onClick={handleCloseAll}>
                Отмена
              </Button>
              <Button
                type="submit"
                color="blue"
                className="crm-touch-btn"
                loading={createRepairMutation.isPending}
                leftSection={<Wrench size={16} />}
              >
                Создать заказ и акт
              </Button>
            </Group>
          </Box>
        </form>
      )}

      {cameraOpen && (
        <CameraScannerModal
          opened={cameraOpen}
          onClose={() => setCameraOpen(false)}
          closeOnDetect
          onDetected={(code: string) => {
            playScannerBeep('success');
            applyScannedOrTypedRepairCode(code);
          }}
        />
      )}
    </SafeModal>
  );
}
