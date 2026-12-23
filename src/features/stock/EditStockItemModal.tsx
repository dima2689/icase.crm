import { useEffect, useMemo } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { AlertCircle, BatteryCharging, Pencil, Save } from 'lucide-react';
import { useUpdateStockItem } from '../../api/stock';
import type { CategoryRecord, StaffProfile, StockRow } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useResponsive } from '../../hooks/useResponsive';
import { cleanImeiDigits, formatMoney } from '../../utils/format';
import { StockDevicePhotosBlock } from './StockDevicePhotosBlock';

const MEMORY_CHIPS = ['64GB', '128GB', '256GB', '512GB', '1TB'] as const;

const EditStockItemSchema = z.object({
  model: z.string().trim().min(2, 'Введите название модели (минимум 2 символа)'),
  categoryId: z.string().nullable(),
  imei: z.string().optional(),
  serialNo: z.string().optional(),
  conditionLabel: z.enum(['Новый', 'Б/У']),
  memory: z.string().optional(),
  color: z.string().optional(),
  batteryHealth: z.number().min(1, 'От 1%').max(100, 'До 100%').nullable().optional(),
  comment: z.string().optional(),
  price: z.number().min(0, 'Цена не может быть отрицательной'),
  cost: z.number().min(0, 'Закуп не может быть отрицательным').nullable().optional(),
  qty: z.number().int().min(0, 'Количество >= 0').optional(),
});

type EditStockItemFormValues = z.infer<typeof EditStockItemSchema>;

export interface EditStockItemModalProps {
  row: StockRow | null;
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  categories: CategoryRecord[];
  allRows: StockRow[];
  onSaved?: () => void;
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
  const canEditProtected = perms.canViewCostPrice;
  const updateMutation = useUpdateStockItem(staff);

  const categoryOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ value: string; label: string }> = [];
    for (const c of categories) {
      const val = String(c.id);
      if (!val || seen.has(val)) continue;
      seen.add(val);
      list.push({ value: val, label: c.name });
    }
    return list;
  }, [categories]);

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
      imei: '',
      serialNo: '',
      conditionLabel: 'Новый',
      memory: '',
      color: '',
      batteryHealth: null,
      comment: '',
      price: 0,
      cost: null,
      qty: 1,
    },
  });

  useEffect(() => {
    if (!opened || !row) return;
    reset({
      model: row.model,
      categoryId: row.categoryId ? String(row.categoryId) : null,
      imei: row.imei || '',
      serialNo: row.serialNo || '',
      conditionLabel: row.conditionKind === 'used' ? 'Б/У' : 'Новый',
      memory: row.memory || '',
      color: row.color || '',
      batteryHealth: row.batteryHealth ?? (row.conditionKind === 'used' ? 90 : null),
      comment: row.note || row.kit || '',
      price: Number(row.price ?? 0),
      cost: canEditProtected ? (row.cost ?? null) : null,
      qty: row.qty,
    });
  }, [opened, row, canEditProtected, reset]);

  const watchedCondition = watch('conditionLabel');
  const watchedMemory = watch('memory') || '';
  const watchedImei = watch('imei') || '';
  const watchedSerial = watch('serialNo') || '';
  const watchedPrice = watch('price');
  const watchedCost = watch('cost');

  // Проверка дубля IMEI / S/N среди других активных остатков
  const duplicateCodeMatch = useMemo(() => {
    if (!row || !row.isSerialized || !canEditProtected) return null;
    const cleanImei = cleanImeiDigits(watchedImei);
    const cleanSn = watchedSerial.trim().toUpperCase();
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
  }, [row, canEditProtected, watchedImei, watchedSerial, allRows]);

  const marginPreview = useMemo(() => {
    if (!canEditProtected || watchedCost == null || !Number.isFinite(watchedCost)) return null;
    return Number(watchedPrice || 0) - Number(watchedCost);
  }, [canEditProtected, watchedPrice, watchedCost]);

  const onSubmit = async (values: EditStockItemFormValues) => {
    if (!row) return;
    if (duplicateCodeMatch) {
      notifications.show({
        color: 'red',
        title: 'Дубликат IMEI / S/N',
        message: duplicateCodeMatch,
      });
      return;
    }

    try {
      const res = await updateMutation.mutateAsync({
        row,
        model: values.model,
        categoryId: values.categoryId,
        imei: canEditProtected ? values.imei : undefined,
        serialNo: canEditProtected ? values.serialNo : undefined,
        conditionLabel: values.conditionLabel,
        memory: values.memory,
        color: values.color,
        batteryHealth: values.conditionLabel === 'Б/У' ? values.batteryHealth ?? null : null,
        comment: values.comment,
        price: values.price,
        cost: canEditProtected ? (values.cost ?? null) : undefined,
        qty: !row.isSerialized ? values.qty : undefined,
      });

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
    <Modal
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
        body: { paddingBottom: 12 },
      }}
    >
      {row && (
        <form onSubmit={handleSubmit(onSubmit)} className="crm-modal-form">
          <Stack gap="md" className="crm-modal-body">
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
                  {row.isSerialized ? 'Серийный (IMEI / S/N)' : 'Количественный'}
                </Badge>
              </Group>
            </Paper>

            {/* Модель и Категория */}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="Модель / Наименование"
                required
                size={isMobile ? 'md' : 'sm'}
                {...register('model')}
                error={errors.model?.message}
              />

              <Controller
                control={control}
                name="categoryId"
                render={({ field }) => (
                  <Select
                    label="Категория"
                    size={isMobile ? 'md' : 'sm'}
                    data={categoryOptions}
                    value={field.value ? String(field.value) : null}
                    onChange={(val) => field.onChange(val ? String(val) : null)}
                    searchable
                    clearable
                    placeholder="Выберите категорию"
                  />
                )}
              />
            </SimpleGrid>

            {/* IMEI / S/N (строго только при canViewCostPrice) */}
            {row.isSerialized && canEditProtected && (
              <Stack gap="xs">
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <TextInput
                    label="IMEI"
                    size={isMobile ? 'md' : 'sm'}
                    placeholder="15 цифр IMEI"
                    classNames={{ input: 'mono-imei' }}
                    {...register('imei')}
                  />
                  <TextInput
                    label="Серийный номер (S/N)"
                    size={isMobile ? 'md' : 'sm'}
                    placeholder="Серийный номер"
                    classNames={{ input: 'mono-imei' }}
                    {...register('serialNo')}
                  />
                </SimpleGrid>
                {duplicateCodeMatch && (
                  <Alert color="red" variant="light" icon={<AlertCircle size={16} />}>
                    {duplicateCodeMatch}
                  </Alert>
                )}
              </Stack>
            )}

            {/* Состояние + Быстрые чипсы памяти */}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" style={{ alignItems: 'end' }}>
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

              <TextInput
                label="Цвет"
                size={isMobile ? 'md' : 'sm'}
                placeholder="Например: Natural Titanium"
                {...register('color')}
              />
            </SimpleGrid>

            <Box>
              <Text size="xs" fw={600} mb={6}>
                Память (быстрый выбор)
              </Text>
              <Group gap={6} wrap="wrap">
                {MEMORY_CHIPS.map((mem) => {
                  const active = watchedMemory.trim().toUpperCase() === mem;
                  return (
                    <Button
                      key={mem}
                      type="button"
                      size="compact-sm"
                      radius="xl"
                      variant={active ? 'filled' : 'default'}
                      color={active ? 'blue' : 'gray'}
                      onClick={() => setValue('memory', active ? '' : mem, { shouldDirty: true })}
                    >
                      {mem}
                    </Button>
                  );
                })}
                <TextInput
                  size="xs"
                  w={110}
                  placeholder="Другая..."
                  value={watchedMemory}
                  onChange={(e) => setValue('memory', e.currentTarget.value, { shouldDirty: true })}
                />
              </Group>
            </Box>

            {/* АКБ (только для Б/У) */}
            {watchedCondition === 'Б/У' && (
              <Controller
                control={control}
                name="batteryHealth"
                render={({ field }) => (
                  <NumberInput
                    label="Состояние АКБ (%)"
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

            {/* Цены (закуп строго скрыт при !canViewCostPrice) и Количество (для несерийных) */}
            <SimpleGrid cols={{ base: 1, sm: canEditProtected ? 2 : 1 }} spacing="sm">
              <Controller
                control={control}
                name="price"
                render={({ field }) => (
                  <NumberInput
                    label="Розничная цена (₽)"
                    required
                    size={isMobile ? 'md' : 'sm'}
                    min={0}
                    thousandSeparator=" "
                    suffix=" ₽"
                    classNames={{ input: 'tabular-nums' }}
                    value={field.value}
                    onChange={(val) => field.onChange(Number(val) || 0)}
                    error={errors.price?.message}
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
                      min={0}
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

            {!row.isSerialized && (
              <Controller
                control={control}
                name="qty"
                render={({ field }) => (
                  <NumberInput
                    label="Количество на складе (шт.)"
                    size={isMobile ? 'md' : 'sm'}
                    min={0}
                    allowDecimal={false}
                    classNames={{ input: 'tabular-nums' }}
                    value={field.value ?? row.qty}
                    onChange={(val) => field.onChange(Math.max(0, Math.trunc(Number(val) || 0)))}
                    error={errors.qty?.message}
                  />
                )}
              />
            )}

            <Textarea
              label="Комментарий / Комплектация"
              size={isMobile ? 'md' : 'sm'}
              minRows={2}
              autosize
              placeholder="Коробка, кабель, царапины, особенности экземпляра..."
              {...register('comment')}
            />
          </Stack>

          {/* Закреплённый футер модалки */}
            {watchedCondition === 'Б/У' && <StockDevicePhotosBlock row={row} compact />}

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
                loading={updateMutation.isPending}
                disabled={Boolean(duplicateCodeMatch)}
              >
                Сохранить изменения
              </Button>
            </Group>
          </Box>
        </form>
      )}
    </Modal>
  );
}
