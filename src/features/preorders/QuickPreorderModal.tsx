import { useEffect, useMemo, useRef, useState } from 'react';
import { CreatableSelect, DynamicCustomFields, SafeModal } from '../../core/ui';
import { appendCustomFieldsToText, getVisibleDictionaryLabels, useModuleConfig, type CustomFieldValuesMap } from '../../core/config';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Combobox,
  Group,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  useCombobox,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import type { input as FormInput } from 'zod';
import { Controller, useForm } from 'react-hook-form';
import {
  AlertCircle,
  CalendarCheck,
  CreditCard,
  Printer,
  QrCode,
  Sparkles,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useCustomerLookup } from '../../api/pos';
import {
  composePreorderModelTitle,
  extractMemoryChipFromText,
  useCreatePreorder,
  usePreorderCatalogModels,
  usePreorderCustomerSearch,
} from '../../api/preorders';
import type {
  PreorderCatalogModelOption,
  PreorderRecord,
  ShiftRecord,
  StorePoint,
} from '../../api/types';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import {
  areColorsEquivalent,
  extractColorFromText,
  getOfficialModelSpecs,
  stripRecognizedColorsFromText,
} from '../../services/stock/tacDatabase';
import { notifyTelegramPreorder } from '../../services/telegramBotService';
import { preorderToReceiptPrintData } from '../../services/printing/presets';
import { printPreorderReceiptA4 } from '../../services/printing/printEngine';
import { useResponsive } from '../../hooks/useResponsive';
import { extractPhone10, formatMoney, fromKopeks, toKopeks } from '../../utils/format';
import {
  PREORDER_MEMORY_CHIPS,
  QuickPreorderFormSchema,
  type QuickPreorderFormValues,
} from '../../validators/preorder.schema';

export interface QuickPreorderInitialModel {
  productId?: string | null;
  name: string;
  memory?: string;
  color?: string;
  price?: number;
}

export interface QuickPreorderModalProps {
  opened: boolean;
  onClose: () => void;
  currentStore: StorePoint | null;
  currentShift: ShiftRecord | null;
  requireShift?: boolean;
  onRequestOpenShift?: () => void;
  initialModel?: QuickPreorderInitialModel | null;
  initialQuery?: string;
  initialPrice?: number;
  initialCustomer?: {
    id?: string | null;
    name?: string;
    phone?: string;
  } | null;
  onCreated?: (preorder: PreorderRecord) => void;
}

function computeDueDateIso(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function stripVariantSpecTokens(name: string): string {
  const withoutColors = stripRecognizedColorsFromText(name);
  const cleaned = withoutColors
    .replace(/(?<![a-zа-яё0-9])(?:64|128|256|512|1024|2048)(?:\s*(?:gb|гб))?(?![a-zа-яё0-9])/giu, ' ')
    .replace(/(?<![a-zа-яё0-9])[12]\s*(?:tb|тб)(?![a-zа-яё0-9])/giu, ' ');
  return cleaned.replace(/\s+/g, ' ').trim().toLowerCase();
}

function officialStorageToPreorderChip(storage: string): string {
  const clean = storage.trim().toUpperCase();
  if (clean === '1TB' || clean === '2TB') return clean;
  return clean.replace(/GB$/i, '');
}

export function QuickPreorderModal({
  opened,
  onClose,
  currentStore,
  currentShift,
  requireShift = true,
  onRequestOpenShift,
  initialModel,
  initialQuery,
  initialPrice,
  initialCustomer,
  onCreated,
}: QuickPreorderModalProps) {
  const { isMobile } = useResponsive();
  const modelCombobox = useCombobox({
    onDropdownClose: () => modelCombobox.resetSelectedOption(),
  });
  const clientCombobox = useCombobox({
    onDropdownClose: () => clientCombobox.resetSelectedOption(),
  });

  const { config: moduleConfig, addOption } = useModuleConfig();
  const preordersCfg = moduleConfig.preorders;
  const effectiveRequireShift = requireShift && moduleConfig.shifts.logic.blockSalesWithoutOpenShift;
  const visibleLeadSources = useMemo(
    () => getVisibleDictionaryLabels(preordersCfg.dictionaries.leadSources),
    [preordersCfg.dictionaries.leadSources],
  );
  const [leadSource, setLeadSource] = useState('');
  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldValuesMap>({});
  const [isFullDepositMode, setIsFullDepositMode] = useState(false);
  const [etaChip, setEtaChip] = useState<'tomorrow' | '2_3_days' | 'week' | null>('2_3_days');
  const userToggledPrintRef = useRef(false);

  const catalogModelsQuery = usePreorderCatalogModels(currentStore?.cashWh ?? null, opened);
  const catalogModels = catalogModelsQuery.data ?? [];
  const createPreorderMutation = useCreatePreorder(currentStore?.cashWh ?? null);

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    reset,
    formState: { errors },
  } = useForm<FormInput<typeof QuickPreorderFormSchema>, unknown, QuickPreorderFormValues>({
    resolver: zodResolver(QuickPreorderFormSchema),
    defaultValues: {
      productId: null,
      modelName: '',
      memory: '',
      color: '',
      price: 0,
      customerId: null,
      customerPhone: '',
      customerName: '',
      deposit: 0,
      depositMethod: 'cash',
      dueDate: computeDueDateIso(3),
      comment: '',
      printImmediately: false,
    },
    mode: 'onChange',
  });

  const watchedProductId = watch('productId');
  const watchedModelName = watch('modelName');
  const watchedMemory = watch('memory');
  const watchedColor = watch('color');
  const watchedPrice = watch('price');
  const watchedCustomerId = watch('customerId');
  const watchedCustomerPhone = watch('customerPhone');
  const watchedCustomerName = watch('customerName');
  const watchedDeposit = watch('deposit');
  const watchedDepositMethod = watch('depositMethod');
  const watchedDueDate = watch('dueDate');
  const watchedPrintImmediately = watch('printImmediately');

  useEffect(() => {
    if (!opened) return;
    userToggledPrintRef.current = false;
    setIsFullDepositMode(false);
    setEtaChip('2_3_days');
    setLeadSource('');
    setCustomFieldValues({});

    const seedName = (initialModel?.name || initialQuery || '').trim();
    const detectedMem =
      (initialModel?.memory || '').replace(/GB$/i, '').trim() ||
      extractMemoryChipFromText(seedName);
    const seedPrice =
      initialModel?.price && initialModel.price > 0
        ? initialModel.price
        : initialPrice && initialPrice > 0
          ? initialPrice
          : 0;

    reset({
      productId: initialModel?.productId ?? null,
      modelName: seedName,
      memory: detectedMem,
      color: initialModel?.color ?? '',
      price: seedPrice,
      customerId: initialCustomer?.id ?? null,
      customerPhone: initialCustomer?.phone ?? '',
      customerName: initialCustomer?.name ?? '',
      deposit: 0,
      depositMethod: 'cash',
      dueDate: computeDueDateIso(3),
      comment: '',
      printImmediately: false,
    });
  }, [
    opened,
    initialModel?.productId,
    initialModel?.name,
    initialModel?.memory,
    initialModel?.color,
    initialModel?.price,
    initialQuery,
    initialPrice,
    initialCustomer?.id,
    initialCustomer?.name,
    initialCustomer?.phone,
    reset,
  ]);

  // Автоподстановка клиента по полному номеру телефона
  const phoneLookupQuery = useCustomerLookup(watchedCustomerPhone);
  useEffect(() => {
    const found = phoneLookupQuery.data;
    if (!found || !opened) return;
    if (!getValues('customerId')) {
      setValue('customerId', found.id, { shouldDirty: true, shouldValidate: true });
    }
    if (found.name && found.name !== 'Без имени' && !getValues('customerName').trim()) {
      setValue('customerName', found.name, { shouldDirty: true, shouldValidate: true });
    }
  }, [phoneLookupQuery.data, opened, getValues, setValue]);

  // Живой поиск клиентов по имени или части телефона
  const clientSearchTerm = useMemo(() => {
    const digits = watchedCustomerPhone.replace(/\D+/g, '');
    if (watchedCustomerName.trim().length >= 2) return watchedCustomerName.trim();
    if (digits.length >= 4) return digits;
    return '';
  }, [watchedCustomerName, watchedCustomerPhone]);

  const clientSearchQuery = usePreorderCustomerSearch(clientSearchTerm, opened);
  const clientSuggestions = clientSearchQuery.data ?? [];

  // Синхронизация 100% предоплаты при изменении цены
  useEffect(() => {
    if (!isFullDepositMode) return;
    const safePrice = Math.max(0, Number(watchedPrice) || 0);
    if (Number(getValues('deposit')) !== safePrice) {
      setValue('deposit', safePrice, { shouldValidate: true });
    }
  }, [isFullDepositMode, watchedPrice, getValues, setValue]);

  // Автоматическое включение чекбокса печати при предоплате > 0
  const depositKopeks = Math.max(0, toKopeks(watchedDeposit));
  useEffect(() => {
    if (userToggledPrintRef.current) return;
    const nextPrint = depositKopeks > 0;
    if (Boolean(getValues('printImmediately')) !== nextPrint) {
      setValue('printImmediately', nextPrint, { shouldDirty: false });
    }
  }, [depositKopeks, getValues, setValue]);

  const priceKopeks = Math.max(0, toKopeks(watchedPrice));
  const remainingKopeks = Math.max(0, priceKopeks - depositKopeks);
  const remainingRub = fromKopeks(remainingKopeks);

  const filteredModels = useMemo(() => {
    const q = watchedModelName.trim().toLowerCase();
    if (!q) return catalogModels.slice(0, 35);
    const tokens = q.split(/\s+/).filter(Boolean);
    return catalogModels
      .filter((m) => {
        const hay = `${m.name} ${m.brand} ${m.model} ${m.memory} ${m.color}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 35);
  }, [catalogModels, watchedModelName]);

  const hasExactCatalogMatch = useMemo(() => {
    const q = watchedModelName.trim().toLowerCase();
    if (!q) return true;
    return catalogModels.some((m) => m.name.trim().toLowerCase() === q);
  }, [catalogModels, watchedModelName]);

  const applyCatalogModel = (item: PreorderCatalogModelOption) => {
    setValue('productId', item.id, { shouldDirty: true, shouldValidate: true });
    setValue('modelName', item.name, { shouldDirty: true, shouldValidate: true });
    const detectedMem =
      item.memory.replace(/GB$/i, '').trim() || extractMemoryChipFromText(item.name);
    if (detectedMem) {
      setValue('memory', detectedMem, { shouldDirty: true });
    }
    if (item.color && !getValues('color').trim()) {
      setValue('color', item.color, { shouldDirty: true });
    }
    if (item.price > 0) {
      setValue('price', item.price, { shouldDirty: true, shouldValidate: true });
    }
  };

  const officialSpecs = useMemo(
    () => getOfficialModelSpecs(watchedModelName),
    [watchedModelName],
  );

  const effectiveMemoryChips = useMemo<readonly string[]>(() => {
    if (officialSpecs && officialSpecs.memories.length > 0) {
      return officialSpecs.memories.map(officialStorageToPreorderChip);
    }
    return PREORDER_MEMORY_CHIPS;
  }, [officialSpecs]);

  const syncSiblingCatalogVariant = (targetMemoryChip: string, targetColor: string) => {
    if (!watchedModelName.trim()) return;
    const baseStem = stripVariantSpecTokens(watchedModelName);
    if (!baseStem) return;

    const sibling = catalogModels.find((cand) => {
      if (stripVariantSpecTokens(cand.name) !== baseStem) return false;
      if (targetMemoryChip) {
        const candChip =
          cand.memory.replace(/GB$/i, '').trim().toUpperCase() ||
          extractMemoryChipFromText(cand.name).toUpperCase();
        if (candChip !== targetMemoryChip.toUpperCase()) return false;
      }
      if (targetColor.trim()) {
        const candColor = (cand.color || extractColorFromText(cand.name)).trim();
        if (candColor && !areColorsEquivalent(candColor, targetColor)) return false;
      }
      return true;
    });

    if (sibling) {
      setValue('productId', sibling.id, { shouldDirty: true });
      setValue('modelName', sibling.name, { shouldDirty: true, shouldValidate: true });
      if (sibling.price > 0) {
        setValue('price', sibling.price, { shouldDirty: true, shouldValidate: true });
      }
    } else if (watchedProductId) {
      setValue('productId', null, { shouldDirty: true });
    }
  };

  const handleSelectMemoryChip = (chip: string) => {
    const nextMem = watchedMemory.toUpperCase() === chip.toUpperCase() ? '' : chip;
    setValue('memory', nextMem, { shouldDirty: true });
    if (nextMem) {
      syncSiblingCatalogVariant(nextMem, watchedColor);
    }
  };

  const handleSelectOfficialColorChip = (colorOption: string) => {
    const isSame = Boolean(watchedColor.trim()) && areColorsEquivalent(watchedColor, colorOption);
    const nextColor = isSame ? '' : colorOption;
    setValue('color', nextColor, { shouldDirty: true });
    syncSiblingCatalogVariant(watchedMemory, nextColor);
  };

  const handleDepositChip = (preset: 'zero' | '5000' | '10000' | 'full') => {
    const currentPrice = Math.max(0, Number(getValues('price')) || 0);
    if (preset === 'zero') {
      setIsFullDepositMode(false);
      setValue('deposit', 0, { shouldDirty: true, shouldValidate: true });
      return;
    }
    if (preset === 'full') {
      setIsFullDepositMode(true);
      setValue('deposit', currentPrice, { shouldDirty: true, shouldValidate: true });
      return;
    }
    setIsFullDepositMode(false);
    const target = preset === '5000' ? 5000 : 10000;
    const clamped = currentPrice > 0 ? Math.min(currentPrice, target) : target;
    setValue('deposit', clamped, { shouldDirty: true, shouldValidate: true });
  };

  const handleEtaChip = (chip: 'tomorrow' | '2_3_days' | 'week') => {
    setEtaChip(chip);
    const days = chip === 'tomorrow' ? 1 : chip === '2_3_days' ? 3 : 7;
    setValue('dueDate', computeDueDateIso(days), { shouldDirty: true });
  };

  const shiftRequiredForDeposit =
    depositKopeks > 0 && !currentShift && (effectiveRequireShift || watchedDepositMethod === 'cash');

  const composedPreviewName = useMemo(
    () => composePreorderModelTitle(watchedModelName || 'Модель не выбрана', watchedMemory, watchedColor),
    [watchedModelName, watchedMemory, watchedColor],
  );

  const onSubmit = async (values: QuickPreorderFormValues) => {
    if (createPreorderMutation.isPending) return;

    if (preordersCfg.logic.requirePrepaymentOnCreate && toKopeks(values.deposit) <= 0) {
      notifications.show({
        color: 'orange',
        title: 'Требуется предоплата',
        message: 'По настройкам раздела «Предзаказы» необходимо указать сумму предоплаты больше 0 ₽',
      });
      return;
    }

    if (
      toKopeks(values.deposit) > 0 &&
      !currentShift &&
      (effectiveRequireShift || values.depositMethod === 'cash')
    ) {
      notifications.show({
        color: 'red',
        title: 'Смена закрыта',
        message: 'Для приёма предоплаты в кассу сначала откройте кассовую смену на точке',
      });
      onRequestOpenShift?.();
      return;
    }

    try {
      const created = await createPreorderMutation.mutateAsync({
        pointId: currentStore?.id ?? null,
        productId: values.productId,
        modelName: values.modelName,
        memory: values.memory,
        color: values.color,
        price: values.price,
        customerId: values.customerId,
        customerName: values.customerName,
        customerPhone: values.customerPhone,
        deposit: values.deposit,
        depositMethod: values.depositMethod,
        dueDate: preordersCfg.toggles.showExpectedDate ? values.dueDate || null : null,
        comment: (() => {
          const baseParts: string[] = [];
          if (preordersCfg.toggles.showSupplierNote && values.comment.trim()) {
            baseParts.push(values.comment.trim());
          }
          if (preordersCfg.toggles.showLeadSource && leadSource.trim()) {
            baseParts.push(`[Источник: ${leadSource.trim()}]`);
          }
          const baseStr = baseParts.join(' ');
          return preordersCfg.toggles.showCustomFields
            ? appendCustomFieldsToText(baseStr, preordersCfg.customFields, customFieldValues)
            : baseStr;
        })(),
      });

      notifications.show({
        color: 'teal',
        title: `Предзаказ №${created.num} оформлен`,
        message:
          created.depositPaid > 0
            ? `${created.displayModelName} · предоплата ${formatMoney(created.depositPaid)} внесена в смену`
            : `${created.displayModelName} · бронь без предоплаты`,
      });

      notifyTelegramPreorder({
        storeName: created.pointName || currentStore?.name || 'iCase',
        preorderNum: created.num,
        modelName: created.displayModelName,
        customerName: created.customerName,
        customerPhone: created.customerPhoneDisplay,
        priceRub: created.price,
        depositRub: created.depositPaid,
      });

      if (values.printImmediately) {
        try {
          const printData = preorderToReceiptPrintData(
            created,
            currentStore?.name || 'iCase',
          );
          await printPreorderReceiptA4([printData]);
        } catch {
          // Уведомление об ошибке печати уже показывает printEngine
        }
      }

      onCreated?.(created);
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось оформить предзаказ',
        message: err instanceof Error ? err.message : 'Проверьте заполнение полей',
      });
    }
  };

  return (
    <SafeModal
      boundaryTitle="Оформление предзаказа"
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="lg"
      zIndex={340}
      title={
        <Group gap="xs" wrap="nowrap">
          <CalendarCheck size={20} color="#2563EB" />
          <Text fw={700} size="md">
            Оформить предзаказ
          </Text>
          {currentStore?.name && (
            <Badge size="sm" variant="light" color="blue">
              {currentStore.name}
            </Badge>
          )}
        </Group>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Stack gap="sm">
          {/* 1. ТОВАР */}
          <Paper p="sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <Stack gap="xs">
              <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                <Text size="xs" fw={700} c="dark.7">
                  1. Товар и конфигурация
                </Text>
                {watchedModelName.trim() && (
                  <Badge
                    size="xs"
                    variant="light"
                    color={watchedProductId ? 'teal' : 'indigo'}
                    leftSection={!watchedProductId ? <Sparkles size={10} /> : undefined}
                  >
                    {watchedProductId ? 'Из каталога' : 'Свободная позиция'}
                  </Badge>
                )}
              </Group>

              <Combobox
                store={modelCombobox}
                withinPortal
                zIndex={1000}
                onOptionSubmit={(val) => {
                  if (val === '__custom__') {
                    setValue('productId', null, { shouldDirty: true });
                    modelCombobox.closeDropdown();
                    return;
                  }
                  const hit = catalogModels.find((m) => m.id === val);
                  if (hit) {
                    applyCatalogModel(hit);
                  }
                  modelCombobox.closeDropdown();
                }}
              >
                <Combobox.Target>
                  <TextInput
                    size="sm"
                    label="Модель (из каталога или новое название)"
                    placeholder="Например: iPhone 16 Pro Max"
                    value={watchedModelName}
                    error={errors.modelName?.message}
                    rightSection={
                      watchedModelName ? (
                        <Button
                          type="button"
                          variant="subtle"
                          color="gray"
                          size="compact-xs"
                          px={4}
                          aria-label="Очистить модель"
                          onClick={() => {
                            setValue('productId', null);
                            setValue('modelName', '', { shouldValidate: true });
                            modelCombobox.openDropdown();
                          }}
                        >
                          <X size={13} />
                        </Button>
                      ) : (
                        <Combobox.Chevron />
                      )
                    }
                    onChange={(e) => {
                      const next = e.currentTarget.value;
                      setValue('modelName', next, { shouldDirty: true, shouldValidate: true });
                      setValue('productId', null, { shouldDirty: true });
                      modelCombobox.openDropdown();
                      modelCombobox.updateSelectedOptionIndex();
                    }}
                    onClick={() => modelCombobox.openDropdown()}
                    onFocus={() => modelCombobox.openDropdown()}
                    onBlur={() => modelCombobox.closeDropdown()}
                  />
                </Combobox.Target>

                <Combobox.Dropdown>
                  <Combobox.Options>
                    <ScrollArea.Autosize mah={220} type="scroll">
                      {!hasExactCatalogMatch && watchedModelName.trim().length > 0 && (
                        <Combobox.Option value="__custom__">
                          <Group justify="space-between" wrap="nowrap" gap="xs">
                            <Text size="xs" fw={600} c="blue.7" lineClamp={1}>
                              + Оформить на «{watchedModelName.trim()}»
                            </Text>
                            <Badge size="xs" variant="light" color="indigo">
                              Новая модель
                            </Badge>
                          </Group>
                        </Combobox.Option>
                      )}
                      {filteredModels.map((item) => (
                        <Combobox.Option value={item.id} key={item.id}>
                          <Group justify="space-between" wrap="nowrap" gap="xs">
                            <Box style={{ minWidth: 0, flex: 1 }}>
                              <Text size="xs" fw={600} lineClamp={1}>
                                {item.name}
                              </Text>
                            </Box>
                            <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
                              <Badge
                                size="xs"
                                variant="light"
                                color={item.availableQty > 0 ? 'teal' : 'gray'}
                                className="tabular-nums"
                              >
                                {item.availableQty} шт.
                              </Badge>
                              {item.price > 0 && (
                                <Text size="xs" fw={700} c="blue.7" className="tabular-nums">
                                  {formatMoney(item.price)}
                                </Text>
                              )}
                            </Group>
                          </Group>
                        </Combobox.Option>
                      ))}
                      {filteredModels.length === 0 && !watchedModelName.trim() && (
                        <Combobox.Empty>Введите название модели</Combobox.Empty>
                      )}
                    </ScrollArea.Autosize>
                  </Combobox.Options>
                </Combobox.Dropdown>
              </Combobox>

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                <Box>
                  <Text size="xs" fw={500} mb={4}>
                    {officialSpecs ? 'Память (офиц.)' : 'Память (1 тап)'}
                  </Text>
                  <Group gap={4} wrap="wrap">
                    {effectiveMemoryChips.map((chip) => {
                      const active = watchedMemory.toUpperCase() === chip.toUpperCase();
                      return (
                        <Button
                          key={chip}
                          type="button"
                          size="compact-xs"
                          radius="md"
                          variant={active ? 'filled' : 'default'}
                          color={active ? 'blue' : 'gray'}
                          className="tabular-nums"
                          data-testid={`preorder-memory-chip-${chip}`}
                          onClick={() => handleSelectMemoryChip(chip)}
                        >
                          {chip}
                        </Button>
                      );
                    })}
                  </Group>
                </Box>

                <Box>
                  <TextInput
                    size="xs"
                    label="Цвет (необязательно)"
                    placeholder="Desert / Black…"
                    {...register('color')}
                    error={errors.color?.message}
                  />
                  {officialSpecs && officialSpecs.colors.length > 0 && (
                    <Group gap={4} mt={4} wrap="wrap">
                      {officialSpecs.colors.map((col) => {
                        const active =
                          Boolean(watchedColor.trim()) && areColorsEquivalent(watchedColor, col);
                        return (
                          <Badge
                            key={col}
                            size="xs"
                            variant={active ? 'filled' : 'outline'}
                            color={active ? 'blue' : 'gray'}
                            style={{ cursor: 'pointer', textTransform: 'none' }}
                            data-testid={`preorder-color-chip-${col}`}
                            onClick={() => handleSelectOfficialColorChip(col)}
                          >
                            {col}
                          </Badge>
                        );
                      })}
                    </Group>
                  )}
                </Box>

                <Controller
                  control={control}
                  name="price"
                  render={({ field }) => (
                    <NumberInput
                      size="xs"
                      label="Ориентировочная цена (₽)"
                      placeholder="89 990"
                      thousandSeparator=" "
                      allowNegative={false}
                      min={0}
                      decimalScale={0}
                      hideControls
                      className="tabular-nums"
                      value={field.value || ''}
                      onChange={(val) => field.onChange(Number(val) || 0)}
                      error={errors.price?.message}
                    />
                  )}
                />
              </SimpleGrid>

              {watchedModelName.trim() && (
                <Text size="11px" c="dimmed">
                  Итоговая позиция: <b>{composedPreviewName}</b>
                </Text>
              )}
            </Stack>
          </Paper>

          {/* 2. КЛИЕНТ */}
          <Paper p="sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <Stack gap="xs">
              <Group justify="space-between" align="center" gap="xs">
                <Text size="xs" fw={700} c="dark.7">
                  2. Клиент (поиск в базе или новый)
                </Text>
                {(watchedCustomerId || phoneLookupQuery.data) && (
                  <Group gap={4} wrap="nowrap">
                    <Badge
                      size="xs"
                      color="teal"
                      variant="light"
                      leftSection={<UserCheck size={11} />}
                    >
                      Найден в базе
                    </Badge>
                    <Button
                      type="button"
                      size="compact-xs"
                      variant="subtle"
                      color="gray"
                      px={4}
                      onClick={() => {
                        setValue('customerId', null);
                        setValue('customerName', '');
                        setValue('customerPhone', '');
                      }}
                    >
                      Сбросить
                    </Button>
                  </Group>
                )}
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                <Controller
                  control={control}
                  name="customerPhone"
                  render={({ field }) => (
                    <MaskedTextInput
                      size="sm"
                      label="Телефон"
                      placeholder="+7 (999) 000-00-00"
                      maskPattern="+{7} (000) 000-00-00"
                      normalizeLeadingEight
                      value={field.value}
                      onChange={(masked) => {
                        if (watchedCustomerId && extractPhone10(masked) !== extractPhone10(field.value)) {
                          setValue('customerId', null);
                        }
                        field.onChange(masked);
                      }}
                      error={errors.customerPhone?.message}
                    />
                  )}
                />

                <Combobox
                  store={clientCombobox}
                  withinPortal
                  zIndex={1000}
                  onOptionSubmit={(cid) => {
                    const hit = clientSuggestions.find((c) => c.id === cid);
                    if (hit) {
                      setValue('customerId', hit.id, { shouldDirty: true, shouldValidate: true });
                      setValue('customerName', hit.name === 'Без имени' ? '' : hit.name, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                      if (hit.phone) {
                        setValue('customerPhone', hit.phone, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }
                    }
                    clientCombobox.closeDropdown();
                  }}
                >
                  <Combobox.Target>
                    <TextInput
                      size="sm"
                      label="Имя клиента"
                      placeholder="Алексей Смирнов"
                      value={watchedCustomerName}
                      error={errors.customerName?.message}
                      onChange={(e) => {
                        setValue('customerName', e.currentTarget.value, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                        clientCombobox.openDropdown();
                      }}
                      onFocus={() => {
                        if (clientSuggestions.length > 0) clientCombobox.openDropdown();
                      }}
                      onBlur={() => clientCombobox.closeDropdown()}
                    />
                  </Combobox.Target>

                  {clientSuggestions.length > 0 && (
                    <Combobox.Dropdown>
                      <Combobox.Options>
                        <ScrollArea.Autosize mah={180}>
                          {clientSuggestions.map((c) => (
                            <Combobox.Option value={c.id} key={c.id}>
                              <Group justify="space-between" wrap="nowrap" gap="xs">
                                <Text size="xs" fw={600} lineClamp={1}>
                                  {c.name}
                                </Text>
                                <Text size="xs" c="dimmed" className="tabular-nums">
                                  {c.phone || 'Без телефона'}
                                </Text>
                              </Group>
                            </Combobox.Option>
                          ))}
                        </ScrollArea.Autosize>
                      </Combobox.Options>
                    </Combobox.Dropdown>
                  )}
                </Combobox>
              </SimpleGrid>
            </Stack>
          </Paper>

          {/* 3. ПРЕДОПЛАТА В 1 КАСАНИЕ */}
          {(preordersCfg.toggles.showPrepayment || preordersCfg.logic.requirePrepaymentOnCreate) && (
          <Paper p="sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <Stack gap="xs">
              <Text size="xs" fw={700} c="dark.7">
                3. Предоплата в 1 касание
              </Text>

              <Group gap={6} wrap="wrap">
                <Button
                  type="button"
                  size="compact-sm"
                  radius="md"
                  variant={depositKopeks === 0 && !isFullDepositMode ? 'filled' : 'default'}
                  color={depositKopeks === 0 && !isFullDepositMode ? 'blue' : 'gray'}
                  onClick={() => handleDepositChip('zero')}
                >
                  0 ₽ (без предоплаты)
                </Button>
                <Button
                  type="button"
                  size="compact-sm"
                  radius="md"
                  variant={!isFullDepositMode && watchedDeposit === 5000 ? 'filled' : 'default'}
                  color={!isFullDepositMode && watchedDeposit === 5000 ? 'blue' : 'gray'}
                  className="tabular-nums"
                  onClick={() => handleDepositChip('5000')}
                >
                  5 000 ₽
                </Button>
                <Button
                  type="button"
                  size="compact-sm"
                  radius="md"
                  variant={!isFullDepositMode && watchedDeposit === 10000 ? 'filled' : 'default'}
                  color={!isFullDepositMode && watchedDeposit === 10000 ? 'blue' : 'gray'}
                  className="tabular-nums"
                  onClick={() => handleDepositChip('10000')}
                >
                  10 000 ₽
                </Button>
                <Button
                  type="button"
                  size="compact-sm"
                  radius="md"
                  variant={
                    isFullDepositMode || (priceKopeks > 0 && depositKopeks === priceKopeks)
                      ? 'filled'
                      : 'default'
                  }
                  color={
                    isFullDepositMode || (priceKopeks > 0 && depositKopeks === priceKopeks)
                      ? 'teal'
                      : 'gray'
                  }
                  className="tabular-nums"
                  onClick={() => handleDepositChip('full')}
                >
                  100%
                </Button>
              </Group>

              <SimpleGrid cols={{ base: 1, sm: depositKopeks > 0 ? 2 : 1 }} spacing="xs">
                <Controller
                  control={control}
                  name="deposit"
                  render={({ field }) => (
                    <NumberInput
                      size="xs"
                      label="Сумма предоплаты (₽)"
                      placeholder="0"
                      thousandSeparator=" "
                      allowNegative={false}
                      min={0}
                      max={Math.max(0, Number(watchedPrice) || 50_000_000)}
                      decimalScale={0}
                      hideControls
                      className="tabular-nums"
                      value={field.value ?? 0}
                      onChange={(val) => {
                        setIsFullDepositMode(false);
                        field.onChange(Number(val) || 0);
                      }}
                      error={errors.deposit?.message}
                    />
                  )}
                />

                {depositKopeks > 0 && (
                  <Box>
                    <Text size="xs" fw={500} mb={4}>
                      Способ внесения в кассу
                    </Text>
                    <Controller
                      control={control}
                      name="depositMethod"
                      render={({ field }) => (
                        <SegmentedControl
                          fullWidth
                          size="xs"
                          radius="md"
                          color="blue"
                          value={field.value}
                          onChange={(val) => field.onChange(val)}
                          data={[
                            {
                              value: 'cash',
                              label: (
                                <Group gap={4} justify="center" wrap="nowrap">
                                  <Wallet size={12} />
                                  <span>Наличные</span>
                                </Group>
                              ),
                            },
                            {
                              value: 'card',
                              label: (
                                <Group gap={4} justify="center" wrap="nowrap">
                                  <CreditCard size={12} />
                                  <span>Карта</span>
                                </Group>
                              ),
                            },
                            {
                              value: 'sbp',
                              label: (
                                <Group gap={4} justify="center" wrap="nowrap">
                                  <QrCode size={12} />
                                  <span>СБП</span>
                                </Group>
                              ),
                            },
                          ]}
                        />
                      )}
                    />
                  </Box>
                )}
              </SimpleGrid>

              {shiftRequiredForDeposit && (
                <Alert
                  py={6}
                  px="xs"
                  color="orange"
                  variant="light"
                  icon={<AlertCircle size={15} />}
                >
                  <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                    <Text size="xs" fw={600}>
                      Для приёма предоплаты откройте кассовую смену на точке
                    </Text>
                    {onRequestOpenShift && (
                      <Button
                        type="button"
                        size="compact-xs"
                        color="orange"
                        variant="filled"
                        onClick={onRequestOpenShift}
                      >
                        Открыть смену
                      </Button>
                    )}
                  </Group>
                </Alert>
              )}

              <Paper
                p="xs"
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #CBD5E1',
                }}
              >
                <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                  <Text size="xs" fw={600} c="dark.7">
                    Остаток к доплате при получении:
                  </Text>
                  <Text size="md" fw={800} c="blue.7" className="tabular-nums">
                    {formatMoney(remainingRub)}
                  </Text>
                </Group>
              </Paper>
            </Stack>
          </Paper>

          )}

          {/* 4. СРОК И КОММЕНТАРИЙ */}
          {(preordersCfg.toggles.showExpectedDate ||
            preordersCfg.toggles.showSupplierNote ||
            preordersCfg.toggles.showLeadSource ||
            (preordersCfg.toggles.showCustomFields && preordersCfg.customFields.length > 0)) && (
          <Paper p="sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <Stack gap="xs">
              <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                <Text size="xs" fw={700} c="dark.7">
                  4. Ориентировочный срок и комментарий
                </Text>
                {preordersCfg.toggles.showExpectedDate && (
                <Group gap={4} wrap="wrap">
                  <Button
                    type="button"
                    size="compact-xs"
                    radius="md"
                    variant={etaChip === 'tomorrow' ? 'filled' : 'default'}
                    color={etaChip === 'tomorrow' ? 'blue' : 'gray'}
                    onClick={() => handleEtaChip('tomorrow')}
                  >
                    Завтра
                  </Button>
                  <Button
                    type="button"
                    size="compact-xs"
                    radius="md"
                    variant={etaChip === '2_3_days' ? 'filled' : 'default'}
                    color={etaChip === '2_3_days' ? 'blue' : 'gray'}
                    onClick={() => handleEtaChip('2_3_days')}
                  >
                    2–3 дня
                  </Button>
                  <Button
                    type="button"
                    size="compact-xs"
                    radius="md"
                    variant={etaChip === 'week' ? 'filled' : 'default'}
                    color={etaChip === 'week' ? 'blue' : 'gray'}
                    onClick={() => handleEtaChip('week')}
                  >
                    Неделя
                  </Button>
                </Group>
                )}
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                {preordersCfg.toggles.showExpectedDate && (
                  <TextInput
                    size="xs"
                    type="date"
                    label="Ожидаемая дата поставки"
                    value={watchedDueDate}
                    onChange={(e) => {
                      setEtaChip(null);
                      setValue('dueDate', e.currentTarget.value, { shouldDirty: true });
                    }}
                  />
                )}
                {preordersCfg.toggles.showSupplierNote && (
                  <TextInput
                    size="xs"
                    label="Комментарий / заметка поставщику"
                    placeholder="SIM + eSIM, позвонить после 18:00…"
                    {...register('comment')}
                    error={errors.comment?.message}
                  />
                )}
                {preordersCfg.toggles.showLeadSource && (
                  <CreatableSelect
                    size="xs"
                    label="Источник обращения"
                    clearable
                    placeholder="Авито, Сайт, ТЦ Союз…"
                    data={visibleLeadSources}
                    value={leadSource}
                    onChange={(val) => setLeadSource(val ?? '')}
                    onCreateOption={(newSrc) => addOption('preorders', 'leadSources', newSrc)}
                    data-testid="preorder-lead-source-select"
                  />
                )}
              </SimpleGrid>

              {preordersCfg.toggles.showCustomFields && preordersCfg.customFields.length > 0 && (
                <DynamicCustomFields
                  fields={preordersCfg.customFields}
                  values={customFieldValues}
                  onChange={setCustomFieldValues}
                />
              )}
            </Stack>
          </Paper>
          )}

          {/* 5. ФУТЕР */}
          <Box className="crm-sticky-modal-footer">
            <Stack gap="xs">
              <Checkbox
                size="xs"
                checked={watchedPrintImmediately}
                onChange={(e) => {
                  userToggledPrintRef.current = true;
                  setValue('printImmediately', e.currentTarget.checked, { shouldDirty: true });
                }}
                label={
                  <Group gap={5} wrap="nowrap">
                    <Printer size={13} color="#475569" />
                    <Text size="xs" fw={500}>
                      Сразу распечатать бланк предзаказа (А4)
                    </Text>
                  </Group>
                }
              />

              <Group justify="flex-end" gap="xs" wrap={isMobile ? 'wrap' : 'nowrap'}>
                <Button
                  type="button"
                  variant="default"
                  fullWidth={isMobile}
                  onClick={onClose}
                >
                  Отмена
                </Button>
                <Button
                  type="submit"
                  color="blue"
                  size="md"
                  fullWidth={isMobile}
                  loading={createPreorderMutation.isPending}
                  leftSection={<CalendarCheck size={17} />}
                >
                  Оформить предзаказ
                </Button>
              </Group>
            </Stack>
          </Box>
        </Stack>
      </form>
    </SafeModal>
  );
}
