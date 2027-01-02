import { useEffect, useMemo } from 'react';
import { getVisibleDictionaryLabels, useModuleConfig } from '../../core/config';
import { EditableChipGroup, SafeModal, SafeSelect } from '../../core/ui';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { zodResolver } from '@hookform/resolvers/zod';
import type { input as FormInput } from 'zod';
import { Controller, useForm } from 'react-hook-form';
import { AlertTriangle, Pencil, RotateCcw } from 'lucide-react';
import type { CatalogItem, ProductUnit } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney, fromKopeks, toKopeks } from '../../utils/format';
import {
  computeDiscountRubles,
  EditCartItemSchema,
  type DiscountMode,
  type EditCartItemFormValues,
  type SaleLineItemForm,
} from '../../validators/sale.schema';

const COMMENT_QUICK_PRESETS = [
  'Гарантия 1 год',
  'Гарантия 6 мес.',
  'Без коробки',
  'Подарок: стекло',
] as const;

export interface EditCartItemModalProps {
  opened: boolean;
  line: SaleLineItemForm | null;
  catalogItem: CatalogItem | null;
  /** ID экземпляров (unitId), уже занятых в других строках текущего чека */
  occupiedOtherUnitIds: Set<string>;
  onClose: () => void;
  onSave: (updated: SaleLineItemForm) => void;
}

export function EditCartItemModal({
  opened,
  line,
  catalogItem,
  occupiedOtherUnitIds,
  onClose,
  onSave,
}: EditCartItemModalProps) {
  const { isMobile } = useResponsive();
  const { canViewCostPrice } = usePermissions();
  const { config: moduleConfig, addOption } = useModuleConfig();
  const posCfg = moduleConfig.pos;
  const visibleDiscountPresets = useMemo(
    () => getVisibleDictionaryLabels(posCfg.dictionaries.discountReasons),
    [posCfg.dictionaries.discountReasons],
  );

  const baseCatalogPrice = useMemo(() => {
    if (!line) return 0;
    if (line.basePrice != null) return line.basePrice;
    if (catalogItem && catalogItem.price > 0) return catalogItem.price;
    return line.price;
  }, [line, catalogItem]);

  const effectiveMaxQty = useMemo(() => {
    if (!line) return 1;
    if (line.trackSerial) return 1;
    if (line.isCustom || line.kind === 'service') return 9999;
    return Math.max(1, catalogItem?.availableQty ?? line.maxQty ?? 1);
  }, [line, catalogItem]);

  const selectableUnits = useMemo<ProductUnit[]>(() => {
    if (!line || !line.trackSerial || line.isCustom || !catalogItem) return [];
    return catalogItem.units.filter(
      (u) => u.id === line.unitId || !occupiedOtherUnitIds.has(u.id),
    );
  }, [line, catalogItem, occupiedOtherUnitIds]);

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<FormInput<typeof EditCartItemSchema>, unknown, EditCartItemFormValues>({
    resolver: zodResolver(EditCartItemSchema),
    defaultValues: {
      isCustom: false,
      trackSerial: false,
      maxQty: 1,
      name: '',
      price: 0,
      discountMode: 'rub',
      discountValue: 0,
      qty: 1,
      unitId: null,
      comment: '',
    },
    mode: 'onChange',
  });

  useEffect(() => {
    if (!opened || !line) return;
    const initialMode: DiscountMode = line.discountMode ?? 'rub';
    const initialDiscVal =
      initialMode === 'percent' && (line.discountInput ?? 0) > 0
        ? Number(line.discountInput)
        : Number(line.discount ?? 0);

    reset({
      isCustom: Boolean(line.isCustom),
      trackSerial: Boolean(line.trackSerial),
      maxQty: effectiveMaxQty,
      name: line.name,
      price: line.price,
      discountMode: initialMode,
      discountValue: initialDiscVal,
      qty: line.trackSerial ? 1 : line.qty,
      unitId: line.unitId,
      comment: line.comment ?? '',
    });
  }, [opened, line, effectiveMaxQty, reset]);

  const watchedPrice = watch('price');
  const watchedQty = watch('qty');
  const watchedDiscountMode = watch('discountMode');
  const watchedDiscountValue = watch('discountValue');
  const watchedUnitId = watch('unitId');
  const watchedComment = watch('comment');

  const safeQty = Math.max(1, Math.trunc(Number(watchedQty) || 1));
  const grossKopeks = Math.max(0, toKopeks(watchedPrice) * safeQty);
  const computedDiscountRub = computeDiscountRubles(
    Number(watchedPrice) || 0,
    safeQty,
    watchedDiscountMode,
    Number(watchedDiscountValue) || 0,
  );
  const computedDiscountKopeks = toKopeks(computedDiscountRub);
  const lineNetKopeks = Math.max(0, grossKopeks - computedDiscountKopeks);
  const netUnitKopeks = Math.round(lineNetKopeks / safeQty);

  const isPriceModified = line ? toKopeks(watchedPrice) !== toKopeks(baseCatalogPrice) : false;

  // Себестоимость вычисляется и проверяется СТРОГО только при canViewCostPrice === true
  const resolvedUnitCost = useMemo<number | null>(() => {
    if (!canViewCostPrice || !line || line.isCustom) return null;
    if (watchedUnitId && catalogItem) {
      const matchedUnit = catalogItem.units.find((u) => u.id === watchedUnitId);
      if (matchedUnit?.cost != null) return matchedUnit.cost;
    }
    if (catalogItem?.cost != null) return catalogItem.cost;
    if (line.cost != null) return line.cost;
    return null;
  }, [canViewCostPrice, line, watchedUnitId, catalogItem]);

  const isBelowCostPrice =
    canViewCostPrice &&
    resolvedUnitCost != null &&
    resolvedUnitCost > 0 &&
    netUnitKopeks < toKopeks(resolvedUnitCost);

  const unitSelectData = useMemo(
    () =>
      selectableUnits.map((u) => {
        const codeText = u.imei ? `IMEI ${u.imei}` : `S/N ${u.serialNo || u.id.slice(0, 8)}`;
        const details: string[] = [codeText];
        if (u.batteryHealth != null) details.push(`АКБ ${u.batteryHealth}%`);
        if (u.condition) details.push(u.condition);
        if (u.price != null && u.price > 0) details.push(formatMoney(u.price));
        return {
          value: u.id,
          label: details.join(' · '),
        };
      }),
    [selectableUnits],
  );

  const handleDiscountModeSwitch = (nextRaw: string) => {
    const nextMode = nextRaw as DiscountMode;
    if (nextMode === watchedDiscountMode) return;

    if (nextMode === 'percent') {
      const pct =
        grossKopeks > 0
          ? Math.min(100, Math.round((computedDiscountKopeks / grossKopeks) * 10000) / 100)
          : 0;
      setValue('discountMode', 'percent', { shouldValidate: true });
      setValue('discountValue', pct, { shouldValidate: true });
    } else {
      setValue('discountMode', 'rub', { shouldValidate: true });
      setValue('discountValue', computedDiscountRub, { shouldValidate: true });
    }
  };

  const handleUnitChange = (nextUnitId: string | null) => {
    if (!nextUnitId || !catalogItem) return;
    setValue('unitId', nextUnitId, { shouldValidate: true });
    const nextUnit = catalogItem.units.find((u) => u.id === nextUnitId);
    if (nextUnit && !isPriceModified && nextUnit.price != null && nextUnit.price > 0) {
      setValue('price', nextUnit.price, { shouldValidate: true });
    }
  };

  const handleValidSubmit = (values: EditCartItemFormValues) => {
    if (!line) return;

    const finalQty = line.trackSerial ? 1 : Math.max(1, Math.trunc(values.qty));
    const finalPrice = fromKopeks(Math.max(0, toKopeks(values.price)));
    const finalDiscountRub = computeDiscountRubles(
      finalPrice,
      finalQty,
      values.discountMode,
      values.discountValue,
    );

    let nextImei = line.imei;
    let nextSerialNo = line.serialNo;
    let nextBasePrice = baseCatalogPrice;
    let nextCost = canViewCostPrice ? resolvedUnitCost : null;

    if (line.trackSerial && values.unitId && catalogItem) {
      const chosenUnit = catalogItem.units.find((u) => u.id === values.unitId);
      if (chosenUnit) {
        const cleanImei = /^\d{15}$/.test(chosenUnit.imei) ? chosenUnit.imei : '';
        nextImei = cleanImei;
        nextSerialNo = !cleanImei ? chosenUnit.serialNo || chosenUnit.imei : '';
        if (chosenUnit.price != null && chosenUnit.price > 0) {
          nextBasePrice = chosenUnit.price;
        }
        if (canViewCostPrice && chosenUnit.cost != null) {
          nextCost = chosenUnit.cost;
        }
      }
    }

    onSave({
      ...line,
      name: line.isCustom ? values.name.trim() : line.name,
      unitId: line.trackSerial ? values.unitId : line.unitId,
      imei: nextImei,
      serialNo: nextSerialNo,
      maxQty: effectiveMaxQty,
      qty: finalQty,
      basePrice: nextBasePrice,
      price: finalPrice,
      discount: finalDiscountRub,
      discountMode: values.discountMode,
      discountInput: Number(values.discountValue) || 0,
      comment: values.comment.trim(),
      cost: nextCost,
    });
    onClose();
  };

  return (
    <SafeModal
      opened={opened && Boolean(line)}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="md"
      zIndex={350}
      title={
        <Group gap="xs" wrap="nowrap">
          <Pencil size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Редактировать позицию в чеке
          </Text>
        </Group>
      }
    >
      {line && (
        <form onSubmit={handleSubmit(handleValidSubmit)} noValidate>
          <Stack gap="md">
            {/* Название позиции (редактируемое для произвольных товаров/услуг, информационное для каталожных) */}
            {line.isCustom ? (
              <TextInput
                label="Название позиции"
                placeholder="Укажите название товара или услуги"
                withAsterisk
                {...register('name')}
                error={errors.name?.message}
              />
            ) : (
              <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                <Text fw={700} size="sm" lh={1.3}>
                  {line.name}
                </Text>
                {(line.imei || line.serialNo) && (
                  <Text size="xs" c="dimmed" className="mono-imei" mt={2}>
                    {line.imei ? `IMEI: ${line.imei}` : line.serialNo ? `S/N: ${line.serialNo}` : ''}
                  </Text>
                )}
              </Paper>
            )}

            {/* Быстрая замена экземпляра IMEI / S/N на текущей точке */}
            {line.trackSerial && !line.isCustom && selectableUnits.length > 1 && (
              <Controller
                control={control}
                name="unitId"
                render={({ field }) => (
                  <SafeSelect
                    label="Экземпляр устройства на точке (IMEI / S/N)"
                    description={`Свободных экземпляров этой модели на кассе: ${selectableUnits.length}`}
                    data={unitSelectData}
                    value={field.value}
                    onChange={handleUnitChange}
                    searchable
                    comboboxProps={{ zIndex: 400 }}
                  />
                )}
              />
            )}

            {/* 1. Цена за единицу + кнопка «Сбросить цену» */}
            <Box>
              <Group justify="space-between" align="center" mb={4}>
                <Text size="sm" fw={600}>
                  Цена за единицу
                </Text>
                {isPriceModified && (
                  <Button
                    type="button"
                    variant="subtle"
                    color="blue"
                    size="compact-xs"
                    leftSection={<RotateCcw size={12} />}
                    onClick={() =>
                      setValue('price', baseCatalogPrice, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                  >
                    Сбросить цену ({formatMoney(baseCatalogPrice)})
                  </Button>
                )}
              </Group>

              <Controller
                control={control}
                name="price"
                render={({ field }) => (
                  <NumberInput
                    placeholder="0 ₽"
                    thousandSeparator=" "
                    suffix=" ₽"
                    min={0}
                    decimalScale={2}
                    allowNegative={false}
                    hideControls
                    inputMode="decimal"
                    value={field.value}
                    onChange={(val) => field.onChange(val === '' ? 0 : Number(val))}
                    error={errors.price?.message}
                    styles={{
                      input: {
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums',
                      },
                    }}
                  />
                )}
              />
            </Box>

            {/* 2. Количество и Скидка на позицию (₽ / %) */}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Box>
                <Controller
                  control={control}
                  name="qty"
                  render={({ field }) => (
                    <NumberInput
                      label="Количество"
                      min={1}
                      max={effectiveMaxQty}
                      step={1}
                      allowDecimal={false}
                      allowNegative={false}
                      disabled={line.trackSerial}
                      inputMode="numeric"
                      description={
                        line.trackSerial
                          ? 'Штучный учёт по IMEI / S/N'
                          : !line.isCustom && line.kind === 'product'
                            ? `Доступно на точке: ${effectiveMaxQty} шт.`
                            : 'Целое число ≥ 1'
                      }
                      value={line.trackSerial ? 1 : field.value}
                      onChange={(val) =>
                        field.onChange(val === '' ? 1 : Math.max(1, Math.trunc(Number(val) || 1)))
                      }
                      error={errors.qty?.message}
                      styles={{
                        input: {
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                        },
                      }}
                    />
                  )}
                />
              </Box>

              <Box>
                <Group justify="space-between" align="center" mb={4}>
                  <Text size="sm" fw={600}>
                    Скидка на позицию
                  </Text>
                  <SegmentedControl
                    size="xs"
                    radius="sm"
                    color="teal"
                    value={watchedDiscountMode}
                    onChange={handleDiscountModeSwitch}
                    data={[
                      { label: '₽', value: 'rub' },
                      { label: '%', value: 'percent' },
                    ]}
                  />
                </Group>

                <Controller
                  control={control}
                  name="discountValue"
                  render={({ field }) => (
                    <NumberInput
                      placeholder="0"
                      thousandSeparator=" "
                      suffix={watchedDiscountMode === 'percent' ? ' %' : ' ₽'}
                      min={0}
                      max={
                        watchedDiscountMode === 'percent'
                          ? 100
                          : fromKopeks(grossKopeks)
                      }
                      decimalScale={2}
                      allowNegative={false}
                      hideControls
                      inputMode="decimal"
                      description={
                        watchedDiscountMode === 'percent'
                          ? `Сумма скидки: ${formatMoney(computedDiscountRub)}`
                          : 'Фиксированная скидка на строку'
                      }
                      value={field.value}
                      onChange={(val) => field.onChange(val === '' ? 0 : Number(val))}
                      error={errors.discountValue?.message}
                      styles={{
                        input: {
                          fontWeight: 600,
                          fontVariantNumeric: 'tabular-nums',
                        },
                      }}
                    />
                  )}
                />
              </Box>
            </SimpleGrid>

            {/* 3. Комментарий / гарантия */}
            <Stack gap={6}>
              <TextInput
                label="Комментарий / гарантия"
                placeholder="Например: Гарантия 1 год, Без коробки, Подарок: стекло"
                {...register('comment')}
                error={errors.comment?.message}
              />
              {posCfg.toggles.showDiscountReasons && (
                <EditableChipGroup
                  options={
                    visibleDiscountPresets.length > 0
                      ? visibleDiscountPresets
                      : COMMENT_QUICK_PRESETS
                  }
                  value={watchedComment}
                  allowDeselect
                  activeColor="blue"
                  addButtonLabel="+ Своя"
                  inputPlaceholder="Причина / пометка…"
                  onChange={(nextVal) =>
                    setValue('comment', nextVal, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                  onCreateOption={(newLabel) =>
                    addOption('pos', 'discountReasons', newLabel)
                  }
                  data-testid="pos-cart-discount-reason-chips"
                />
              )}
            </Stack>

            {/* 4. Неблокирующее предупреждение о цене ниже закупочной СТРОГО только при canViewCostPrice === true */}
            {isBelowCostPrice && (
              <Alert
                color="yellow"
                variant="light"
                icon={<AlertTriangle size={16} />}
                title="Цена ниже закупочной"
              >
                <Text size="xs" className="tabular-nums">
                  Итоговая цена за единицу ({formatMoney(fromKopeks(netUnitKopeks))}) ниже
                  себестоимости товара ({formatMoney(resolvedUnitCost)}). Сохранение не
                  заблокировано.
                </Text>
              </Alert>
            )}

            {/* 5. Живой расчёт «Итого по позиции» */}
            <Paper p="sm" style={{ border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC' }}>
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Box>
                  <Text size="xs" c="dimmed">
                    Итого по позиции
                  </Text>
                  <Group gap={6} mt={2}>
                    <Text size="xs" c="dimmed" className="tabular-nums">
                      {formatMoney(Number(watchedPrice) || 0)} × {safeQty} шт.
                    </Text>
                    {computedDiscountKopeks > 0 && (
                      <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                        −{formatMoney(computedDiscountRub)}
                      </Badge>
                    )}
                  </Group>
                </Box>
                <Text fw={800} size="lg" c="blue.7" className="tabular-nums">
                  {formatMoney(fromKopeks(lineNetKopeks))}
                </Text>
              </Group>
            </Paper>

            <Box className="crm-sticky-modal-footer">
              <Group justify="flex-end" gap="sm" grow={isMobile}>
                <Button type="button" variant="default" onClick={onClose} mih={42}>
                  Отмена
                </Button>
                <Button type="submit" color="blue" mih={42}>
                  Сохранить
                </Button>
              </Group>
            </Box>
          </Stack>
        </form>
      )}
    </SafeModal>
  );
}
