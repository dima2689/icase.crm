import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Chip,
  Divider,
  Group,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { Calculator, Check, Printer, RotateCcw } from 'lucide-react';
import { z } from 'zod';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import { useResponsive } from '../../hooks/useResponsive';
import { cleanImeiDigits, formatMoney, fromKopeks, toKopeks } from '../../utils/format';
import { tradeInToContractPrintData } from '../printing/presets';
import { printTradeInContractA4 } from '../printing/printEngine';
import {
  loadTradeInChecklistPresets,
  resetTradeInChecklistPresets,
  saveTradeInChecklistPresets,
} from './tradeInChecklist';

const KIT_QUICK_OPTIONS = ['Только устройство', 'Коробка + кабель', 'Полный комплект'] as const;

const TradeInChecklistRowSchema = z.object({
  id: z.string(),
  label: z.string(),
  checked: z.boolean(),
  deductionRub: z.coerce.number().min(0).default(0),
});

const TradeInCalculatorFormSchema = z.object({
  model: z.string().trim().min(1, 'Укажите модель выкупаемого устройства').max(140),
  memoryColor: z.string().max(100).default(''),
  imeiOrSerial: z.string().max(64).default(''),
  batteryPercent: z.union([z.number().min(0).max(100), z.literal('')]).default(''),
  completeness: z.string().max(140).default('Только устройство'),
  basePrice: z.coerce.number().min(0, 'Базовая цена не может быть отрицательной').default(0),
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
}

export interface TradeInCalculatorModalProps {
  opened: boolean;
  onClose: () => void;
  storeName?: string;
  initialDevice?: string;
  initialImei?: string;
  initialAmount?: number;
  initialSellerName?: string;
  initialSellerPhone?: string;
  /** Если передан — в футере отображается кнопка «Применить в чек (Trade-In)» */
  onApplyToPos?: (payload: AppliedTradeInPayload) => void;
}

function generateBuyoutContractNumber(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const suffix = String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
  return `ДВ-${y}${m}${d}-${suffix}`;
}

export function TradeInCalculatorModal({
  opened,
  onClose,
  storeName = 'iCase',
  initialDevice = '',
  initialImei = '',
  initialAmount = 0,
  initialSellerName = '',
  initialSellerPhone = '',
  onApplyToPos,
}: TradeInCalculatorModalProps) {
  const { isMobile } = useResponsive();
  const [printingContract, setPrintingContract] = useState(false);
  const [docNumber, setDocNumber] = useState<string>(() => generateBuyoutContractNumber());

  const {
    control,
    register,
    watch,
    setValue,
    getValues,
    trigger,
    reset,
    formState: { errors },
  } = useForm<TradeInCalculatorFormValues>({
    resolver: zodResolver(TradeInCalculatorFormSchema),
    defaultValues: {
      model: '',
      memoryColor: '',
      imeiOrSerial: '',
      batteryPercent: '',
      completeness: 'Только устройство',
      basePrice: 0,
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
    setDocNumber(generateBuyoutContractNumber());
    reset({
      model: initialDevice.trim(),
      memoryColor: '',
      imeiOrSerial: initialImei.trim(),
      batteryPercent: '',
      completeness: 'Только устройство',
      basePrice: initialAmount > 0 ? initialAmount : 0,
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
    reset,
  ]);

  const watchedBasePrice = watch('basePrice');
  const watchedChecklist = watch('checklist');
  const watchedCustomMode = watch('customAdjustMode');
  const watchedCustomAmount = watch('customAdjustAmount');
  const watchedCustomComment = watch('customAdjustComment');
  const watchedManualFinal = watch('manualFinalPrice');
  const watchedCompleteness = watch('completeness');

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

  const buildCheckedDefectsSummary = (values: TradeInCalculatorFormValues): string => {
    const parts: string[] = [];
    for (const item of values.checklist) {
      if (item.checked) {
        parts.push(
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
      parts.push(customAmt > 0 ? `${label} (${sign}${formatMoney(customAmt)})` : label);
    }
    return parts.length > 0 ? parts.join('; ') : 'Дефектов по чек-листу не выявлено';
  };

  const handlePrintContractA4 = async () => {
    const valid = await trigger('model');
    if (!valid) {
      notifications.show({
        color: 'orange',
        title: 'Заполните модель устройства',
        message: 'Укажите модель устройства перед печатью договора выкупа А4',
      });
      return;
    }

    const values = getValues();
    setPrintingContract(true);
    try {
      const printData = tradeInToContractPrintData({
        docNumber,
        storeName: storeName && !storeName.toLowerCase().includes('icase') ? `iCase · ${storeName}` : storeName || 'iCase',
        model: values.model,
        memoryColor: values.memoryColor,
        imeiOrSerial: values.imeiOrSerial,
        batteryPercent:
          values.batteryPercent === '' ? null : Number(values.batteryPercent),
        completeness: values.completeness,
        checkedDefectsSummary: buildCheckedDefectsSummary(values),
        basePriceRub: calculation.baseRub,
        finalPriceRub: calculation.finalRub,
        sellerName: values.sellerName,
        sellerPhone: values.sellerPhone,
        passportSeriesNumber: values.passportSeriesNumber,
        passportIssuedBy: values.passportIssuedBy,
      });
      await printTradeInContractA4([printData]);
    } catch {
      // Уведомление об ошибке уже показано printEngine
    } finally {
      setPrintingContract(false);
    }
  };

  const handleApplyToReceipt = async () => {
    if (!onApplyToPos) return;
    const valid = await trigger('model');
    if (!valid) return;

    const values = getValues();
    if (calculation.finalRub <= 0) {
      notifications.show({
        color: 'orange',
        title: 'Сумма выкупа равна 0 ₽',
        message: 'Укажите базовую цену выкупа или итоговую сумму зачёта больше 0 ₽',
      });
      return;
    }

    const fullDevice = [values.model.trim(), values.memoryColor.trim()]
      .filter(Boolean)
      .join(' ');
    const digits = cleanImeiDigits(values.imeiOrSerial);
    const validPosImei = digits.length === 15 ? digits : '';

    onApplyToPos({
      device: fullDevice,
      imei: validPosImei,
      amount: calculation.finalRub,
      sellerName: values.sellerName.trim(),
      sellerPhone: values.sellerPhone.trim(),
    });

    notifications.show({
      color: 'teal',
      title: 'Trade-In применён в чек',
      message: `${fullDevice} — зачёт −${formatMoney(calculation.finalRub)}`,
    });
    onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="lg"
      zIndex={340}
      title={
        <Group gap="xs" wrap="nowrap">
          <Calculator size={19} color="#2563EB" />
          <Text fw={700} size="md">
            Калькулятор выкупа Trade-In
          </Text>
          <Badge size="xs" variant="light" color="gray" className="tabular-nums">
            {docNumber}
          </Badge>
        </Group>
      }
    >
      <Stack gap="md">
        {/* 1. Данные оцениваемого устройства */}
        <Paper p="sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
          <Stack gap="xs">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              1. Данные устройства
            </Text>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <TextInput
                label="Модель устройства"
                placeholder="Например: iPhone 14 Pro"
                withAsterisk
                {...register('model')}
                error={errors.model?.message}
              />
              <TextInput
                label="Память и цвет"
                placeholder="Например: 256GB Deep Purple"
                {...register('memoryColor')}
              />
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
              <TextInput
                label="IMEI / Серийный номер"
                placeholder="350000000000000"
                className="mono-imei"
                {...register('imeiOrSerial')}
              />

              <Controller
                control={control}
                name="batteryPercent"
                render={({ field }) => (
                  <NumberInput
                    label="Состояние АКБ (%)"
                    placeholder="88%"
                    min={0}
                    max={100}
                    suffix="%"
                    allowDecimal={false}
                    allowNegative={false}
                    hideControls
                    inputMode="numeric"
                    value={field.value}
                    onChange={(val) => {
                      const next = val === '' ? '' : Math.min(100, Math.max(0, Number(val)));
                      field.onChange(next);
                      if (typeof next === 'number') {
                        const rows = getValues('checklist');
                        const idx80 = rows.findIndex((r) => r.id === 'bat_under_80');
                        const idx85 = rows.findIndex((r) => r.id === 'bat_under_85');
                        if (next > 0 && next < 80 && idx80 >= 0) {
                          setValue(`checklist.${idx80}.checked`, true);
                          if (idx85 >= 0) setValue(`checklist.${idx85}.checked`, false);
                        } else if (next >= 80 && next < 85 && idx85 >= 0) {
                          setValue(`checklist.${idx85}.checked`, true);
                          if (idx80 >= 0) setValue(`checklist.${idx80}.checked`, false);
                        }
                      }
                    }}
                  />
                )}
              />

              <Controller
                control={control}
                name="basePrice"
                render={({ field }) => (
                  <NumberInput
                    label="Базовая цена выкупа"
                    placeholder="50 000 ₽"
                    thousandSeparator=" "
                    suffix=" ₽"
                    min={0}
                    decimalScale={0}
                    allowNegative={false}
                    hideControls
                    inputMode="numeric"
                    value={field.value === 0 ? '' : field.value}
                    onChange={(val) => field.onChange(val === '' ? 0 : Number(val))}
                    styles={{
                      input: {
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums',
                      },
                    }}
                  />
                )}
              />
            </SimpleGrid>

            <Stack gap={4}>
              <TextInput
                size="xs"
                label="Комплектность при приёме"
                placeholder="Только устройство / коробка / кабель"
                {...register('completeness')}
              />
              <Group gap={6} wrap="wrap">
                {KIT_QUICK_OPTIONS.map((kit) => (
                  <Chip
                    key={kit}
                    size="xs"
                    variant="light"
                    color="blue"
                    checked={watchedCompleteness.trim() === kit}
                    onChange={() => {
                      setValue('completeness', kit, { shouldDirty: true });
                      const missingIdx = getValues('checklist').findIndex(
                        (r) => r.id === 'missing_box_cable',
                      );
                      if (missingIdx >= 0) {
                        setValue(`checklist.${missingIdx}.checked`, kit === 'Только устройство');
                      }
                    }}
                  >
                    {kit}
                  </Chip>
                ))}
              </Group>
            </Stack>
          </Stack>
        </Paper>

        {/* 2. Чек-лист технического состояния и дефектов */}
        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="xs">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                2. Чек-лист дефектов и вычетов
              </Text>
              <Tooltip label="Восстановить суммы вычетов по умолчанию">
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
              </Tooltip>
            </Group>

            <Stack gap={6}>
              {fields.map((field, index) => {
                const isChecked = Boolean(watchedChecklist?.[index]?.checked);
                return (
                  <Group
                    key={field.id}
                    justify="space-between"
                    align="center"
                    wrap="nowrap"
                    gap="xs"
                    py={4}
                    px={8}
                    style={{
                      borderRadius: 8,
                      backgroundColor: isChecked ? '#FEF2F2' : '#F8FAFC',
                      border: isChecked ? '1px solid #FECACA' : '1px solid #E2E8F0',
                    }}
                  >
                    <Controller
                      control={control}
                      name={`checklist.${index}.checked`}
                      render={({ field: chk }) => (
                        <Checkbox
                          size="sm"
                          color="red"
                          checked={Boolean(chk.value)}
                          onChange={(e) => chk.onChange(e.currentTarget.checked)}
                          label={
                            <Text size="xs" fw={isChecked ? 600 : 500} lh={1.25}>
                              {watchedChecklist?.[index]?.label ?? field.label}
                            </Text>
                          }
                          styles={{ body: { alignItems: 'center' } }}
                          style={{ flex: 1, minWidth: 0 }}
                        />
                      )}
                    />

                    <Controller
                      control={control}
                      name={`checklist.${index}.deductionRub`}
                      render={({ field: ded }) => (
                        <NumberInput
                          size="xs"
                          w={118}
                          aria-label={`Сумма вычета: ${field.label}`}
                          thousandSeparator=" "
                          prefix="−"
                          suffix=" ₽"
                          min={0}
                          decimalScale={0}
                          allowNegative={false}
                          hideControls
                          inputMode="numeric"
                          value={ded.value}
                          onChange={(val) => {
                            const nextNum = val === '' ? 0 : Math.max(0, Math.round(Number(val) || 0));
                            ded.onChange(nextNum);
                            const updated = [...getValues('checklist')];
                            if (updated[index]) {
                              updated[index] = { ...updated[index], deductionRub: nextNum };
                              persistChecklistAmounts(updated);
                            }
                          }}
                          styles={{
                            input: {
                              textAlign: 'right',
                              fontWeight: 700,
                              fontVariantNumeric: 'tabular-nums',
                              color: isChecked ? '#DC2626' : '#475569',
                            },
                          }}
                        />
                      )}
                    />
                  </Group>
                );
              })}
            </Stack>

            <Divider my={4} color="#E2E8F0" label="Свой вычет / доплата" labelPosition="left" />

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
              <Controller
                control={control}
                name="customAdjustMode"
                render={({ field }) => (
                  <SegmentedControl
                    size="xs"
                    radius="md"
                    color={field.value === 'bonus' ? 'teal' : 'red'}
                    value={field.value}
                    onChange={(val) => field.onChange(val as 'deduct' | 'bonus')}
                    data={[
                      { label: 'Вычет (−)', value: 'deduct' },
                      { label: 'Доплата (+)', value: 'bonus' },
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
                    aria-label="Сумма своего вычета или доплаты"
                    thousandSeparator=" "
                    prefix={watchedCustomMode === 'bonus' ? '+' : '−'}
                    suffix=" ₽"
                    min={0}
                    decimalScale={0}
                    allowNegative={false}
                    hideControls
                    inputMode="numeric"
                    value={field.value === 0 ? '' : field.value}
                    onChange={(val) => field.onChange(val === '' ? 0 : Number(val))}
                    styles={{
                      input: {
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums',
                      },
                    }}
                  />
                )}
              />

              <TextInput
                size="xs"
                placeholder="Комментарий (напр. хрипит динамик)"
                aria-label="Комментарий к вычету или доплате"
                {...register('customAdjustComment')}
              />
            </SimpleGrid>

            {(Number(watchedCustomAmount) > 0 || watchedCustomComment.trim().length > 0) && (
              <Text size="11px" c="dimmed">
                Учтено в акте осмотра:{' '}
                <b>
                  {watchedCustomComment.trim() ||
                    (watchedCustomMode === 'bonus' ? 'Индивидуальная доплата' : 'Доп. вычет')}
                </b>
              </Text>
            )}
          </Stack>
        </Paper>

        {/* 3. Данные продавца (клиента) для договора А4 */}
        <Paper p="sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
          <Stack gap="xs">
            <Group justify="space-between" align="center" wrap="wrap">
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                3. Данные продавца (для договора выкупа А4)
              </Text>
              <Text size="11px" c="dimmed">
                Паспорт заполняется опционально для печати договора
              </Text>
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <TextInput
                size="xs"
                label="ФИО продавца"
                placeholder="Иванов Иван Иванович"
                {...register('sellerName')}
              />
              <Controller
                control={control}
                name="sellerPhone"
                render={({ field }) => (
                  <MaskedTextInput
                    size="xs"
                    label="Телефон продавца"
                    placeholder="+7 (000) 000-00-00"
                    maskPattern="+{7} (000) 000-00-00"
                    normalizeLeadingEight
                    value={field.value}
                    onChange={(masked) => field.onChange(masked)}
                  />
                )}
              />
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <TextInput
                size="xs"
                label="Паспорт: серия и номер"
                placeholder="22 18 № 654321"
                {...register('passportSeriesNumber')}
              />
              <TextInput
                size="xs"
                label="Кем и когда выдан"
                placeholder="ГУ МВД России по Нижегородской обл., 14.05.2020"
                {...register('passportIssuedBy')}
              />
            </SimpleGrid>
          </Stack>
        </Paper>

        {/* 4. Живой расчёт итоговой цены выкупа + ручная корректировка */}
        <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #93C5FD' }}>
          <Stack gap="xs">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs" wrap="wrap">
                <Text size="xs" c="dimmed" className="tabular-nums">
                  База: <b>{formatMoney(calculation.baseRub)}</b>
                </Text>
                {calculation.totalDeductionsRub > 0 && (
                  <Badge size="sm" color="red" variant="light" className="tabular-nums">
                    Вычеты: −{formatMoney(calculation.totalDeductionsRub)}
                  </Badge>
                )}
                {calculation.bonusRub > 0 && (
                  <Badge size="sm" color="teal" variant="light" className="tabular-nums">
                    Доплата: +{formatMoney(calculation.bonusRub)}
                  </Badge>
                )}
                {calculation.hasManualOverride && (
                  <Badge size="sm" color="orange" variant="light">
                    Скорректировано вручную
                  </Badge>
                )}
              </Group>

              <Group gap={6} wrap="nowrap">
                <Controller
                  control={control}
                  name="manualFinalPrice"
                  render={({ field }) => (
                    <NumberInput
                      size="xs"
                      w={165}
                      placeholder="Ручная цена (₽)"
                      aria-label="Ручная корректировка итоговой цены"
                      thousandSeparator=" "
                      suffix=" ₽"
                      min={0}
                      decimalScale={0}
                      allowNegative={false}
                      hideControls
                      inputMode="numeric"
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
                    color="blue"
                    onClick={() => setValue('manualFinalPrice', '')}
                  >
                    По чек-листу
                  </Button>
                )}
              </Group>
            </Group>

            <Group justify="space-between" align="baseline">
              <Text size="sm" fw={700}>
                Итоговая цена выкупа:
              </Text>
              <Text size="xl" fw={800} c="blue.7" className="tabular-nums">
                {formatMoney(calculation.finalRub)}
              </Text>
            </Group>
          </Stack>
        </Paper>

        {/* 5. Футер действий */}
        <Box className="crm-sticky-modal-footer">
          <Group justify="space-between" gap="xs" wrap="wrap">
            <Button
              type="button"
              variant="default"
              leftSection={<Printer size={16} />}
              loading={printingContract}
              onClick={() => void handlePrintContractA4()}
              style={{ flex: isMobile ? '1 1 100%' : undefined }}
              mih={42}
            >
              Печать договора выкупа (А4)
            </Button>

            <Group gap="xs" style={{ flex: isMobile ? '1 1 100%' : undefined }} grow={isMobile}>
              <Button type="button" variant="subtle" color="gray" onClick={onClose} mih={42}>
                Закрыть
              </Button>
              {onApplyToPos && (
                <Button
                  type="button"
                  color="teal"
                  leftSection={<Check size={16} />}
                  onClick={() => void handleApplyToReceipt()}
                  mih={42}
                >
                  Применить в чек (Trade-In)
                </Button>
              )}
            </Group>
          </Group>
        </Box>
      </Stack>
    </Modal>
  );
}
