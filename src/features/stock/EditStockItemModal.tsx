import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { useEffect, useMemo, useState } from 'react';
import { CreatableSelect, SafeModal } from '../../core/ui';
import { getVisibleDictionaryLabels, mergeBrandOptions, useModuleConfig } from '../../core/config';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { AlertCircle, BatteryCharging, Globe, Pencil, Save, Search } from 'lucide-react';
import { useCreateCatalogCategory, useUpdateStockItem } from '../../api/stock';
import type { CategoryRecord, StaffProfile, StockRow } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useResponsive } from '../../hooks/useResponsive';
import { isEsimEidBarcode } from '../../utils/barcodeClassifier';
import { cleanScannedSerialOrImei } from '../../services/posSerialPromptConfig';
import {
  areColorsEquivalent,
  getOfficialModelSpecs,
  isValidImeiLuhn,
} from '../../services/stock/tacDatabase';
import { cleanImeiDigits, formatMoney } from '../../utils/format';
import { isWpMediaConfigured, loadWpMediaConfig } from '../../services/woocommerce/wpMediaConfig';
import {
  stockRowToUsedSyncTarget,
  syncUsedItemPhotosToWooCommerce,
} from '../../services/woocommerce/wpMediaSync';
import { StockDevicePhotosBlock } from './StockDevicePhotosBlock';
import { UsedConditionChips } from '../../components/stock/UsedConditionChips';
import {
  getUsedItemPhotoSummarySync,
  loadUnifiedStockItemPhotos,
} from '../../services/stock/stockPhotoStorage';

const MEMORY_CHIPS = [
  { label: '64', value: '64GB' },
  { label: '128', value: '128GB' },
  { label: '256', value: '256GB' },
  { label: '512', value: '512GB' },
  { label: '1TB', value: '1TB' },
  { label: '2TB', value: '2TB' },
] as const;

export const EditStockItemSchema = z
  .object({
    model: z.string().trim().min(2, 'Введите название модели (минимум 2 символа)'),
    categoryId: z
      .union([z.string(), z.number()])
      .nullable()
      .transform((v) => (v === null || String(v).trim() === '' ? null : String(v))),
    brand: z.string().optional(),
    sku: z.string().optional(),
    imei: z.string().optional(),
    serialNo: z.string().optional(),
    conditionLabel: z.enum(['Новый', 'Б/У']),
    memory: z.string().optional(),
    color: z.string().optional(),
    batteryHealth: z.number().min(1, 'От 1%').max(100, 'До 100%').nullable().optional(),
    comment: z.string().optional(),
    price: z
      .number({ invalid_type_error: 'Укажите розничную цену' })
      .min(0, 'Цена не может быть отрицательной'),
    oldPrice: z.number().min(0, 'Старая цена не может быть отрицательной').nullable().optional(),
    cost: z.number().min(0, 'Закуп не может быть отрицательным').nullable().optional(),
    qty: z.number().int().min(0, 'Количество >= 0').optional(),
    onSite: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    const rawImei = (val.imei ?? '').trim();
    if (rawImei) {
      const digits = cleanImeiDigits(rawImei);
      if (!/^[\d\s\-]+$/.test(rawImei) || digits.length !== 15) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['imei'],
          message: 'IMEI должен содержать ровно 15 цифр',
        });
      } else if (!isValidImeiLuhn(digits)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['imei'],
          message: 'Контрольная сумма IMEI (алгоритм Луна) не совпадает — проверьте цифры',
        });
      }
    }
  });

export type EditStockItemFormValues = z.infer<typeof EditStockItemSchema>;

export function findDuplicateStockCode(params: {
  row: Pick<StockRow, 'rowId' | 'productId' | 'unitId' | 'isSerialized'> | null;
  canEditProtected: boolean;
  sku?: string;
  imei?: string;
  serialNo?: string;
  allRows: ReadonlyArray<
    Pick<
      StockRow,
      'rowId' | 'productId' | 'unitId' | 'model' | 'sku' | 'imei' | 'serialNo' | 'status'
    >
  >;
}): string | null {
  const { row, canEditProtected, sku = '', imei = '', serialNo = '', allRows } = params;
  if (!row) return null;

  const cleanSku = sku.trim().toUpperCase();
  if (cleanSku) {
    for (const candidate of allRows) {
      if (candidate.productId === row.productId) continue;
      if (candidate.sku && candidate.sku.trim().toUpperCase() === cleanSku) {
        return `Артикул (SKU) «${cleanSku}» уже используется товаром «${candidate.model}»`;
      }
    }
  }

  if (!row.isSerialized || !canEditProtected) return null;
  const cleanImei = cleanImeiDigits(imei);
  const cleanSn = serialNo.trim().toUpperCase();
  if (!cleanImei && !cleanSn) return null;

  for (const candidate of allRows) {
    if (candidate.rowId === row.rowId) continue;
    if (row.unitId && candidate.unitId === row.unitId) continue;
    if (candidate.status === 'sold') continue;
    if (cleanImei && cleanImeiDigits(candidate.imei) === cleanImei) {
      return `IMEI ${cleanImei} уже числится на складе (${candidate.model})`;
    }
    if (cleanSn && candidate.serialNo && candidate.serialNo.trim().toUpperCase() === cleanSn) {
      return `S/N ${cleanSn} уже числится на складе (${candidate.model})`;
    }
  }
  return null;
}

export interface EditStockItemModalProps {
  row: StockRow | null;
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  categories: CategoryRecord[];
  allRows: StockRow[];
  onSaved?: () => void;
}

function isMemoryChipSelected(currentRaw: string, chipValue: string, chipLabel: string): boolean {
  const norm = currentRaw.trim().toUpperCase().replace(/\s+/g, '');
  if (!norm) return false;
  return norm === chipValue || norm === chipLabel || norm === `${chipLabel}ГБ`;
}

export function EditStockItemModal({
  row,
  opened,
  onClose,
  staff,
  categories,
  allRows,
  onSaved,
}: EditStockItemModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const canEditProtected = perms.canViewCostPrice || perms.isOwnerOrAdmin;
  const canEditCatalog = perms.canEditStock || perms.canManageStock || perms.isOwnerOrAdmin;
  const canEditPhotos = canEditCatalog || perms.canReceiveStock;
  const updateMutation = useUpdateStockItem(staff);
  const createCategoryMutation = useCreateCatalogCategory();
  const { config: moduleConfig, addOption: addModuleOption } = useModuleConfig();
  const [localCategories, setLocalCategories] = useState<CategoryRecord[]>([]);
  const [autoSyncSitePhotos, setAutoSyncSitePhotos] = useState<boolean>(() => {
    const wpCfg = loadWpMediaConfig();
    return isWpMediaConfigured(wpCfg) && wpCfg.autoSyncUsedPhotos;
  });
  const [syncingPhotosOnSave, setSyncingPhotosOnSave] = useState(false);

  const categoryOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ value: string; label: string }> = [];
    for (const c of [...categories, ...localCategories]) {
      const val = String(c.id);
      if (!val || seen.has(val)) continue;
      seen.add(val);
      list.push({ value: val, label: c.name });
    }
    return list;
  }, [categories, localCategories]);

  const brandOptions = useMemo(
    () =>
      mergeBrandOptions(
        getVisibleDictionaryLabels(moduleConfig.stock.dictionaries.brands),
        getVisibleDictionaryLabels(moduleConfig.repairs.dictionaries.brands),
        allRows.map((r) => r.brand),
        row?.brand ? [row.brand] : undefined,
      ),
    [moduleConfig.stock.dictionaries.brands, moduleConfig.repairs.dictionaries.brands, allRows, row?.brand],
  );

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<EditStockItemFormValues>({
    resolver: zodResolver(EditStockItemSchema),
    defaultValues: {
      model: '',
      categoryId: null,
      brand: '',
      sku: '',
      imei: '',
      serialNo: '',
      conditionLabel: 'Новый',
      memory: '',
      color: '',
      batteryHealth: null,
      comment: '',
      price: 0,
      oldPrice: null,
      cost: null,
      qty: 1,
      onSite: false,
    },
  });

  useEffect(() => {
    if (!opened || !row) return;
    const wpCfg = loadWpMediaConfig();
    setAutoSyncSitePhotos(isWpMediaConfigured(wpCfg) && wpCfg.autoSyncUsedPhotos);
    reset({
      model: row.model,
      categoryId: row.categoryId ? String(row.categoryId) : null,
      brand: row.brand || '',
      sku: row.sku || '',
      imei: row.imei || '',
      serialNo: row.isSerialized ? row.serialNo || '' : '',
      conditionLabel: row.conditionKind === 'used' ? 'Б/У' : 'Новый',
      memory: row.memory || '',
      color: row.color || '',
      batteryHealth: row.batteryHealth ?? (row.conditionKind === 'used' ? 90 : null),
      comment: row.note || row.kit || '',
      price: Number(row.price ?? 0),
      oldPrice: row.oldPrice && row.oldPrice > 0 ? Number(row.oldPrice) : null,
      cost: canEditProtected ? (row.cost ?? null) : null,
      qty: row.qty,
      onSite: Boolean(row.onSite),
    });
  }, [opened, row, canEditProtected, reset]);

  const watchedModel = watch('model') || '';
  const watchedCondition = watch('conditionLabel');
  const watchedMemory = watch('memory') || '';
  const watchedColor = watch('color') || '';

  const officialModelSpecs = useMemo(
    () => getOfficialModelSpecs(watchedModel),
    [watchedModel],
  );
  const effectiveMemoryChips = useMemo(() => {
    if (officialModelSpecs && officialModelSpecs.memories.length > 0) {
      return officialModelSpecs.memories.map((mem) => ({
        label: mem === '1TB' || mem === '2TB' ? mem : mem.replace(/GB$/i, ''),
        value: mem,
      }));
    }
    return MEMORY_CHIPS;
  }, [officialModelSpecs]);
  const watchedSku = watch('sku') || '';
  const watchedImei = watch('imei') || '';
  const watchedSerial = watch('serialNo') || '';
  const watchedPrice = watch('price');
  const watchedOldPrice = watch('oldPrice');
  const watchedCost = watch('cost');
  const watchedComment = watch('comment') || '';
  const watchedBatteryHealth = watch('batteryHealth') ?? null;

  const duplicateCodeMatch = useMemo(
    () =>
      findDuplicateStockCode({
        row,
        canEditProtected,
        sku: watchedSku,
        imei: watchedImei,
        serialNo: watchedSerial,
        allRows,
      }),
    [row, canEditProtected, watchedSku, watchedImei, watchedSerial, allRows],
  );

  const marginPreview = useMemo(() => {
    if (!canEditProtected || watchedCost == null || !Number.isFinite(watchedCost)) return null;
    return Number(watchedPrice || 0) - Number(watchedCost);
  }, [canEditProtected, watchedPrice, watchedCost]);

  const discountPreview = useMemo(() => {
    if (watchedOldPrice == null || !Number.isFinite(watchedOldPrice)) return null;
    if (watchedOldPrice <= Number(watchedPrice || 0)) return null;
    return Number(watchedOldPrice) - Number(watchedPrice || 0);
  }, [watchedOldPrice, watchedPrice]);

  const onSubmit = async (values: EditStockItemFormValues) => {
    if (!row) return;
    if (duplicateCodeMatch) {
      notifications.show({
        color: 'red',
        title: 'Обнаружен дубликат кода',
        message: duplicateCodeMatch,
      });
      return;
    }

    try {
      const res = await updateMutation.mutateAsync({
        row,
        model: values.model,
        categoryId: values.categoryId,
        brand: values.brand,
        sku: values.sku,
        imei: canEditProtected ? values.imei : undefined,
        serialNo: canEditProtected ? values.serialNo : undefined,
        conditionLabel: values.conditionLabel,
        memory: values.memory,
        color: values.color,
        batteryHealth: values.conditionLabel === 'Б/У' ? (values.batteryHealth ?? null) : null,
        comment: values.comment,
        price: values.price,
        oldPrice: values.oldPrice ?? null,
        cost: canEditProtected ? (values.cost ?? null) : undefined,
        qty: !row.isSerialized ? values.qty : undefined,
        onSite:
          canEditCatalog &&
          row.warehouseZone !== 'service' &&
          Boolean(values.onSite) !== Boolean(row.onSite)
            ? Boolean(values.onSite)
            : undefined,
      });

      // Автовыгрузка фото на сайт (СТРОГО только для Б/У товаров и никогда для Новых)
      if (
        values.conditionLabel === 'Б/У' &&
        canEditPhotos &&
        autoSyncSitePhotos &&
        isWpMediaConfigured()
      ) {
        const storedPhotos = await loadUnifiedStockItemPhotos({
          ...row,
          conditionKind: 'used',
        });
        const photoSummary = getUsedItemPhotoSummarySync({
          ...row,
          conditionKind: 'used',
        });

        if (storedPhotos.length > 0 && !photoSummary.allSynced) {
          setSyncingPhotosOnSave(true);
          try {
            const syncRes = await syncUsedItemPhotosToWooCommerce(
              stockRowToUsedSyncTarget(row, {
                condition: 'used',
                model: values.model,
                sku: values.sku,
                imei: canEditProtected ? values.imei : row.imei,
                serialNo: canEditProtected ? values.serialNo : row.serialNo,
              }),
              storedPhotos,
            );
            notifications.show({
              color: 'teal',
              title: 'Фотографии Б/У обновлены на сайте',
              message: `Загружено ${syncRes.totalGalleryCount} фото на сайт (обложка + галерея обновлены)`,
            });
          } catch (syncErr) {
            notifications.show({
              color: 'orange',
              title: 'Карточка сохранена, но фото не отправлены на сайт',
              message:
                syncErr instanceof Error
                  ? syncErr.message
                  : 'Откройте товар и нажмите «Отправить фото на сайт»',
            });
          } finally {
            setSyncingPhotosOnSave(false);
          }
        }
      }

      notifications.show({
        color: 'teal',
        title: 'Товар обновлён',
        message: res.priceChanged
          ? `Изменения по «${values.model}» сохранены. Новая цена отправлена в фоновую синхронизацию с сайтом.`
          : `Карточка товара «${values.model}» успешно обновлена.`,
      });
      onSaved?.();
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить изменения',
        message: err instanceof Error ? err.message : 'Проверьте соединение с сервером',
      });
    }
  };

  return (
    <SafeModal
      opened={opened && Boolean(row)}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      radius="md"
      title={
        <Group gap="xs" align="center">
          <Pencil size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Редактировать товар на складе
          </Text>
        </Group>
      }
      styles={{
        body: { paddingBottom: 0 },
      }}
    >
      {row && (
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="crm-modal-form">
          <Stack gap="md" pb="sm" className="crm-modal-body">
            {/* Контекстная шапка */}
            <Paper
              p="sm"
              radius="md"
              withBorder
              style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Box style={{ minWidth: 0 }}>
                  <Text size="xs" c="dimmed">
                    Склад: <b>{row.warehouseName}</b> ({row.pointName})
                  </Text>
                  {row.codeDisplay && (
                    <Text size="xs" c="dimmed" className="mono-imei">
                      Код: {row.codeDisplay}
                    </Text>
                  )}
                </Box>
                <Badge size="sm" variant="light" color={row.isSerialized ? 'blue' : 'gray'}>
                  {row.isSerialized ? 'Серийный (IMEI / S/N)' : 'Количественный товар'}
                </Badge>
              </Group>
            </Paper>

            {/* 1. ОСНОВНОЕ */}
            <Stack gap="xs">
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                1. Основное
              </Text>
              <TextInput
                label="Название / Модель"
                required
                size={isMobile ? 'md' : 'sm'}
                placeholder="Например: iPhone 16 Pro 256GB"
                {...register('model')}
                error={errors.model?.message}
              />

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <Controller
                  control={control}
                  name="categoryId"
                  render={({ field }) => (
                    <CreatableSelect
                      label="Категория"
                      aria-label="Категория"
                      size={isMobile ? 'md' : 'sm'}
                      leftSection={<Search size={14} color="#64748B" />}
                      data={categoryOptions}
                      value={field.value ? String(field.value) : null}
                      onChange={(val) => field.onChange(val ? String(val) : null)}
                      onCreateOption={async (newCatName) => {
                        try {
                          const created = await createCategoryMutation.mutateAsync({
                            name: newCatName,
                            isDevice: Boolean(row?.isSerialized),
                            isUsed: watchedCondition === 'Б/У',
                          });
                          setLocalCategories((prev) => [...prev, created]);
                          field.onChange(String(created.id));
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
                      clearable
                      placeholder="Поиск или новая категория…"
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="brand"
                  render={({ field }) => (
                    <CreatableSelect
                      label="Бренд"
                      aria-label="Бренд"
                      size={isMobile ? 'md' : 'sm'}
                      leftSection={<Search size={14} color="#64748B" />}
                      data={brandOptions}
                      value={field.value ? String(field.value) : null}
                      onChange={(val) => field.onChange(val ? String(val) : '')}
                      onCreateOption={(newBrand) => {
                        addModuleOption('stock', 'brands', newBrand);
                        addModuleOption('repairs', 'brands', newBrand);
                        field.onChange(newBrand);
                      }}
                      creatableLabel={(q) => `+ Добавить новый бренд «${q}»`}
                      clearable
                      placeholder="Поиск или новый бренд…"
                    />
                  )}
                />
              </SimpleGrid>

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" style={{ alignItems: 'end' }}>
                <TextInput
                  label="Артикул (SKU)"
                  size={isMobile ? 'md' : 'sm'}
                  placeholder="Например: IP16P-256-NT"
                  classNames={{ input: 'mono-imei' }}
                  {...register('sku', { onChange: (e) => setValue('sku', normalizeScannerCode(e.target.value), { shouldDirty: true }) })}
                />

                <Box>
                  <Text size="xs" fw={600} mb={4}>
                    Состояние
                  </Text>
                  <Controller
                    control={control}
                    name="conditionLabel"
                    render={({ field }) => (
                      <SegmentedControl
                        fullWidth
                        size={isMobile ? 'md' : 'sm'}
                        value={field.value}
                        onChange={(val) => field.onChange(val as 'Новый' | 'Б/У')}
                        data={[
                          { value: 'Новый', label: 'Новый' },
                          { value: 'Б/У', label: 'Б/У' },
                        ]}
                      />
                    )}
                  />
                </Box>
              </SimpleGrid>
            </Stack>

            {duplicateCodeMatch && (
              <Alert color="red" variant="light" icon={<AlertCircle size={16} />}>
                {duplicateCodeMatch}
              </Alert>
            )}

            <Divider color="#E2E8F0" />

            {/* 2. ХАРАКТЕРИСТИКИ */}
            <Stack gap="xs">
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                2. Характеристики
              </Text>

              {row.isSerialized && canEditProtected && (
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <TextInput
                    label="IMEI"
                    size={isMobile ? 'md' : 'sm'}
                    placeholder="15 цифр IMEI"
                    classNames={{ input: 'mono-imei' }}
                    error={errors.imei?.message}
                    {...register('imei', {
                      onChange: (e) => {
                        const raw = String(e.target.value ?? '');
                        if (isEsimEidBarcode(raw)) {
                          notifications.show({
                            color: 'orange',
                            title: 'Отсканирован EID (eSIM, 32 цифры)',
                            message: 'Отсканируйте штрихкод IMEI (15 цифр), а не EID',
                          });
                          setValue('imei', '', { shouldDirty: true, shouldValidate: true });
                          return;
                        }
                        setValue('imei', normalizeScannerCode(raw), { shouldDirty: true });
                      },
                    })}
                  />
                  <TextInput
                    label="Серийный номер (S/N)"
                    size={isMobile ? 'md' : 'sm'}
                    placeholder="Серийный номер"
                    classNames={{ input: 'mono-imei' }}
                    {...register('serialNo', {
                      onChange: (e) => {
                        const raw = String(e.target.value ?? '');
                        if (isEsimEidBarcode(raw)) {
                          notifications.show({
                            color: 'orange',
                            title: 'Отсканирован EID (eSIM, 32 цифры)',
                            message: 'Отсканируйте штрихкод серийного номера S/N',
                          });
                          setValue('serialNo', '', { shouldDirty: true });
                          return;
                        }
                        setValue('serialNo', cleanScannedSerialOrImei(raw), { shouldDirty: true });
                      },
                    })}
                  />
                </SimpleGrid>
              )}

              <Box>
                <Text size="xs" fw={600} mb={6}>
                  {officialModelSpecs ? 'Память (официальные объёмы модели)' : 'Память (быстрые чипсы)'}
                </Text>
                <Group gap={6} wrap="wrap">
                  {effectiveMemoryChips.map((chip) => {
                    const active = isMemoryChipSelected(watchedMemory, chip.value, chip.label);
                    return (
                      <Button
                        key={chip.value}
                        type="button"
                        size="compact-sm"
                        radius="xl"
                        variant={active ? 'filled' : 'default'}
                        color={active ? 'blue' : 'gray'}
                        onClick={() =>
                          setValue('memory', active ? '' : chip.value, { shouldDirty: true })
                        }
                      >
                        {chip.label}
                      </Button>
                    );
                  })}
                  <TextInput
                    size="xs"
                    w={118}
                    placeholder="Своя (2TB...)"
                    value={watchedMemory}
                    onChange={(e) =>
                      setValue('memory', e.currentTarget.value, { shouldDirty: true })
                    }
                  />
                </Group>
              </Box>

              <SimpleGrid
                cols={{ base: 1, sm: watchedCondition === 'Б/У' ? 2 : 1 }}
                spacing="sm"
              >
                <Box>
                  <TextInput
                    label="Цвет"
                    size={isMobile ? 'md' : 'sm'}
                    placeholder="Например: Natural Titanium"
                    {...register('color')}
                  />
                  {officialModelSpecs && officialModelSpecs.colors.length > 0 && (
                    <Group gap={4} mt={4} wrap="wrap">
                      {officialModelSpecs.colors.map((col) => {
                        const active =
                          Boolean(watchedColor.trim()) && areColorsEquivalent(watchedColor, col);
                        return (
                          <Badge
                            key={col}
                            size="xs"
                            variant={active ? 'filled' : 'outline'}
                            color={active ? 'blue' : 'gray'}
                            style={{ cursor: 'pointer', textTransform: 'none' }}
                            onClick={() =>
                              setValue('color', active ? '' : col, { shouldDirty: true })
                            }
                          >
                            {col}
                          </Badge>
                        );
                      })}
                    </Group>
                  )}
                </Box>

                {watchedCondition === 'Б/У' && (
                  <Controller
                    control={control}
                    name="batteryHealth"
                    render={({ field }) => (
                      <NumberInput
                        label="Процент АКБ (%)"
                        size={isMobile ? 'md' : 'sm'}
                        min={1}
                        max={100}
                        suffix="%"
                        leftSection={<BatteryCharging size={15} />}
                        value={field.value ?? ''}
                        onChange={(val) => field.onChange(val === '' ? null : Number(val))}
                        error={errors.batteryHealth?.message}
                      />
                    )}
                  />
                )}
              </SimpleGrid>
            </Stack>

            <Divider color="#E2E8F0" />

            {/* 3. ЦЕНЫ И ОСТАТОК */}
            <Stack gap="xs">
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                3. Цены и остаток
              </Text>

              <SimpleGrid
                cols={{ base: 1, sm: canEditProtected ? 3 : 2 }}
                spacing="sm"
              >
                <Controller
                  control={control}
                  name="price"
                  render={({ field }) => (
                    <NumberInput
                      label="Розничная цена (₽)"
                      required
                      size={isMobile ? 'md' : 'sm'}
                      thousandSeparator=" "
                      suffix=" ₽"
                      classNames={{ input: 'tabular-nums' }}
                      value={field.value}
                      onChange={(val) => field.onChange(val === '' ? 0 : Number(val))}
                      error={errors.price?.message}
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="oldPrice"
                  render={({ field }) => (
                    <NumberInput
                      label="Старая цена (₽, опц.)"
                      placeholder="Для скидки на ценнике"
                      size={isMobile ? 'md' : 'sm'}
                      min={0}
                      thousandSeparator=" "
                      suffix=" ₽"
                      classNames={{ input: 'tabular-nums' }}
                      value={field.value ?? ''}
                      onChange={(val) =>
                        field.onChange(val === '' || Number(val) <= 0 ? null : Number(val))
                      }
                      error={errors.oldPrice?.message}
                    />
                  )}
                />

                {canEditProtected && (
                  <Controller
                    control={control}
                    name="cost"
                    render={({ field }) => (
                      <NumberInput
                        label="Цена закупки (₽)"
                        size={isMobile ? 'md' : 'sm'}
                        thousandSeparator=" "
                        suffix=" ₽"
                        classNames={{ input: 'tabular-nums' }}
                        value={field.value ?? ''}
                        onChange={(val) => field.onChange(val === '' ? null : Number(val))}
                        error={errors.cost?.message}
                      />
                    )}
                  />
                )}
              </SimpleGrid>

              <Group gap="md" wrap="wrap">
                {canEditProtected && marginPreview !== null && (
                  <Text
                    size="xs"
                    fw={600}
                    c={marginPreview < 0 ? 'red.7' : 'teal.7'}
                    className="tabular-nums"
                  >
                    Расчётная маржа: {formatMoney(marginPreview)}
                    {marginPreview < 0 ? ' (ниже закупочной!)' : ''}
                  </Text>
                )}
                {discountPreview !== null && (
                  <Text size="xs" fw={600} c="blue.7" className="tabular-nums">
                    Скидка на ценнике: −{formatMoney(discountPreview)}
                  </Text>
                )}
              </Group>

              {!row.isSerialized && (
                <Controller
                  control={control}
                  name="qty"
                  render={({ field }) => (
                    <NumberInput
                      label="Количество на складе (шт.)"
                      description="Изменение проведёт складской документ корректировки остатка"
                      size={isMobile ? 'md' : 'sm'}
                      min={0}
                      allowDecimal={false}
                      classNames={{ input: 'tabular-nums' }}
                      value={field.value ?? row.qty}
                      onChange={(val) =>
                        field.onChange(Math.max(0, Math.trunc(Number(val) || 0)))
                      }
                      error={errors.qty?.message}
                    />
                  )}
                />
              )}

              {canEditCatalog && (
                <Paper withBorder radius="md" p="sm" bg="gray.0">
                  <Group justify="space-between" align="center" wrap="nowrap">
                    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                      <Globe size={17} color="#0F766E" style={{ flexShrink: 0 }} />
                      <Box style={{ minWidth: 0 }}>
                        <Text size="sm" fw={600}>
                          Опубликовать на витрине сайта icase52.ru
                        </Text>
                        <Text size="xs" c="dimmed">
                          {row.warehouseZone === 'service'
                            ? 'Запчасть склада сервиса нельзя разместить на сайте'
                            : 'Автоматически синхронизирует цену и наличие с интернет-магазином'}
                        </Text>
                      </Box>
                    </Group>
                    <Controller
                      control={control}
                      name="onSite"
                      render={({ field }) => (
                        <Switch
                          color="teal"
                          size="md"
                          disabled={row.warehouseZone === 'service'}
                          checked={Boolean(field.value)}
                          onChange={(e) => field.onChange(e.currentTarget.checked)}
                          aria-label="Опубликовать на сайте"
                        />
                      )}
                    />
                  </Group>
                </Paper>
              )}
            </Stack>

            {/* 4. КОММЕНТАРИЙ / КОМПЛЕКТАЦИЯ И ФОТО Б/У */}
            {watchedCondition === 'Б/У' && (
              <UsedConditionChips
                comment={watchedComment}
                onCommentChange={(nextComment) =>
                  setValue('comment', nextComment, { shouldDirty: true, shouldValidate: true })
                }
                battery={watchedBatteryHealth}
                onBatteryChange={(pct) =>
                  setValue('batteryHealth', pct, { shouldDirty: true, shouldValidate: true })
                }
              />
            )}

            <Textarea
              label="Комментарий / комплектация"
              description="Печатается на ценнике Б/У и подставляется в пост Telegram"
              size={isMobile ? 'md' : 'sm'}
              minRows={2}
              autosize
              placeholder="Коробка, кабель, состояние корпуса, особенности экземпляра..."
              {...register('comment')}
            />

            {watchedCondition === 'Б/У' && (
              <StockDevicePhotosBlock
                row={row}
                compact
                effectiveCondition="used"
                draftOverrides={{
                  model: watchedModel,
                  sku: watchedSku,
                  imei: canEditProtected ? watchedImei : row.imei,
                  serialNo: canEditProtected ? watchedSerial : row.serialNo,
                }}
                autoSyncChecked={autoSyncSitePhotos}
                onAutoSyncChange={setAutoSyncSitePhotos}
                showManualSyncButton
                canEdit={canEditPhotos}
              />
            )}
          </Stack>

          {/* Закреплённый футер модалки */}
          <Box className="crm-modal-sticky-footer">
            <Group justify="flex-end" gap="sm" wrap="wrap">
              <Button
                type="button"
                variant="default"
                size={isMobile ? 'md' : 'sm'}
                onClick={onClose}
              >
                Отмена
              </Button>
              <Button
                type="submit"
                color="blue"
                size={isMobile ? 'md' : 'sm'}
                leftSection={<Save size={15} />}
                loading={updateMutation.isPending || syncingPhotosOnSave}
                disabled={Boolean(duplicateCodeMatch)}
              >
                Сохранить изменения
              </Button>
            </Group>
          </Box>
        </form>
      )}
    </SafeModal>
  );
}
