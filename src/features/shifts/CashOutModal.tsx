import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { AlertTriangle, Banknote, Receipt, Wallet } from 'lucide-react';
import type { ShiftRecord, StaffProfile, StorePoint } from '../../api/types';
import {
  createOperationId,
  isDuplicateOperationError,
} from '../../core/api/idempotencyGuard';
import {
  appendCustomFieldsToText,
  getVisibleDictionaryLabels,
  useModuleConfig,
  type CustomFieldValuesMap,
} from '../../core/config';
import { kopeksToMoneyExact, moneyToKopeksExact } from '../../core/money/cashMath';
import {
  CreatableSelect,
  DynamicCustomFields,
  EditableChipGroup,
  MoneyInput,
  SafeModal,
} from '../../core/ui';
import { useResponsive } from '../../hooks/useResponsive';
import {
  ENCASHMENT_RECIPIENT_CHIPS,
  getExpenseCategoryLabel,
  recordCashOutOperation,
  useShiftCashOutSummary,
  type CashOutOperationType,
} from '../../services/cashOutService';
import { notifyTelegramCashOut } from '../../services/telegramBotService';
import { formatMoney } from '../../utils/format';

export const CashOutFormSchema = z
  .object({
    type: z.enum(['encashment', 'expense']),
    category: z.string().trim().min(1, 'Выберите категорию расхода'),
    amount: z
      .number({ invalid_type_error: 'Укажите сумму' })
      .positive('Сумма должна быть строго больше 0 ₽'),
    comment: z.string(),
  })
  .superRefine((vals, ctx) => {
    const trimmed = vals.comment.trim();
    if (vals.type === 'expense' && trimmed.length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comment'],
        message: 'Для хозрасхода укажите комментарий (минимум 3 символа)',
      });
    }
    if (vals.type === 'encashment' && trimmed.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comment'],
        message: 'Укажите, куда или кому передаются наличные (например: В сейф)',
      });
    }
  });

export type CashOutFormValues = z.infer<typeof CashOutFormSchema>;

export interface CashOutModalProps {
  opened: boolean;
  onClose: () => void;
  store: StorePoint | null;
  shift: ShiftRecord | null;
  staff: StaffProfile;
  initialType?: CashOutOperationType;
}

const DEFAULT_FLOAT_RUB = 5000;

export function CashOutModal({
  opened,
  onClose,
  store,
  shift,
  staff,
  initialType = 'encashment',
}: CashOutModalProps) {
  const { isMobile } = useResponsive();
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const operationIdRef = useRef<string>(createOperationId());
  const queryClient = useQueryClient();
  const { summary } = useShiftCashOutSummary(shift, store?.id);
  const currentCash = summary.currentCashInDrawer;
  const { config: moduleConfig, addOption } = useModuleConfig();
  const shiftsCfg = moduleConfig.shifts;

  const visibleExpenseCategories = useMemo(
    () => getVisibleDictionaryLabels(shiftsCfg.dictionaries.expenseCategories),
    [shiftsCfg.dictionaries.expenseCategories],
  );

  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldValuesMap>({});

  const defaultExpenseCategory = visibleExpenseCategories[0] || 'Пакеты/расходники';

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CashOutFormValues>({
    resolver: zodResolver(CashOutFormSchema),
    defaultValues: {
      type: initialType,
      category: defaultExpenseCategory,
      amount: 0,
      comment: initialType === 'encashment' ? 'В сейф' : '',
    },
  });

  useEffect(() => {
    if (opened) {
      operationIdRef.current = createOperationId();
      setCustomFieldValues({});
      reset({
        type: initialType,
        category: defaultExpenseCategory,
        amount: 0,
        comment: initialType === 'encashment' ? 'В сейф' : '',
      });
      const timer = window.setTimeout(() => {
        amountInputRef.current?.focus();
      }, 35);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [opened, initialType, defaultExpenseCategory, reset]);

  const watchedType = watch('type');
  const watchedCategory = watch('category');
  const watchedAmount = Number(watch('amount') || 0);
  const watchedComment = watch('comment');

  const currentCashK = moneyToKopeksExact(currentCash);
  const amountK = moneyToKopeksExact(watchedAmount);
  const exceedsDrawer = amountK > 0 && amountK > currentCashK;
  const remainingAfterOp = useMemo(
    () => kopeksToMoneyExact(Math.max(0, currentCashK - Math.max(0, amountK))),
    [currentCashK, amountK],
  );

  const leaveChangeAmount = useMemo(() => {
    const diffK = currentCashK - moneyToKopeksExact(DEFAULT_FLOAT_RUB);
    return diffK > 0 ? kopeksToMoneyExact(diffK) : 0;
  }, [currentCashK]);

  const handleTypeSwitch = (nextType: CashOutOperationType) => {
    setValue('type', nextType, { shouldValidate: false });
    if (nextType === 'encashment' && !watchedComment.trim()) {
      setValue('comment', 'В сейф', { shouldValidate: false });
    } else if (
      nextType === 'expense' &&
      (ENCASHMENT_RECIPIENT_CHIPS as readonly string[]).includes(watchedComment.trim())
    ) {
      setValue('comment', '', { shouldValidate: false });
    }
  };

  const handleCreateExpenseCategory = (newLabel: string) => {
    addOption('shifts', 'expenseCategories', newLabel);
  };

  const onSubmit = async (values: CashOutFormValues) => {
    if (!store || !shift) return;
    if (moneyToKopeksExact(values.amount) > moneyToKopeksExact(currentCash)) {
      notifications.show({
        color: 'red',
        title: 'Недостаточно наличных в кассе',
        message: `Доступно в денежном ящике: ${formatMoney(currentCash)}`,
      });
      return;
    }

    const finalComment = shiftsCfg.toggles.showCustomFields
      ? appendCustomFieldsToText(values.comment, shiftsCfg.customFields, customFieldValues)
      : values.comment;

    try {
      const record = await recordCashOutOperation({
        operationId: operationIdRef.current,
        shift,
        locationId: store.id,
        staff,
        type: values.type,
        category: values.type === 'encashment' ? 'encashment' : values.category,
        amount: values.amount,
        comment: finalComment,
      });

      operationIdRef.current = createOperationId();

      const nextBalance = kopeksToMoneyExact(
        Math.max(0, moneyToKopeksExact(currentCash) - moneyToKopeksExact(record.amount)),
      );

      notifyTelegramCashOut({
        type: record.type,
        storeName: store.name,
        cashierName: staff.fullName || 'Сотрудник',
        amountRub: record.amount,
        categoryLabel:
          record.type === 'expense'
            ? record.categoryLabel || getExpenseCategoryLabel(values.category)
            : undefined,
        comment: record.comment,
        remainingCashRub: nextBalance,
        shiftNum: shift.num || undefined,
        createdAtIso: record.createdAt,
      });

      void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
      void queryClient.invalidateQueries({ queryKey: ['shifts'] });

      notifications.show({
        color: 'teal',
        title:
          record.type === 'encashment'
            ? 'Инкассация проведена'
            : 'Хозрасход из кассы записан',
        message: `−${formatMoney(record.amount)} · Остаток в ящике: ${formatMoney(nextBalance)}`,
      });

      onClose();
    } catch (err) {
      if (isDuplicateOperationError(err)) {
        operationIdRef.current = createOperationId();
        onClose();
        return;
      }
      notifications.show({
        color: 'red',
        title: 'Не удалось провести операцию',
        message: err instanceof Error ? err.message : 'Ошибка записи кассовой операции',
      });
    }
  };

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="md"
      radius="md"
      title={
        <Group gap="xs" align="center">
          <Wallet size={18} color={watchedType === 'encashment' ? '#2563EB' : '#EA580C'} />
          <Text fw={700} size="md">
            Инкассация и расход из кассы
          </Text>
        </Group>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          {/* 1. Переключатель типа операции */}
          <SegmentedControl
            fullWidth
            radius="md"
            color={watchedType === 'encashment' ? 'blue' : 'orange'}
            value={watchedType}
            onChange={(val) => handleTypeSwitch(val as CashOutOperationType)}
            data={[
              { label: 'Инкассация (в сейф)', value: 'encashment' },
              { label: 'Расход из кассы', value: 'expense' },
            ]}
          />

          {/* 2. Живой бейдж текущего остатка наличных в кассе */}
          <Paper
            p="sm"
            radius="md"
            withBorder
            style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}
          >
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap={6} wrap="nowrap">
                <Banknote size={16} color="#0D9488" />
                <Text size="xs" fw={600} c="dimmed">
                  Сейчас наличных в кассе:
                </Text>
              </Group>
              <Badge
                size="lg"
                variant="light"
                color={currentCash > 0 ? 'teal' : 'gray'}
                radius="md"
                className="tabular-nums"
              >
                {formatMoney(currentCash)}
              </Badge>
            </Group>

            {watchedAmount > 0 && !exceedsDrawer && (
              <Group justify="space-between" mt={6}>
                <Text size="11px" c="dimmed">
                  Останется в ящике после операции:
                </Text>
                <Text size="xs" fw={700} c="blue.7" className="tabular-nums">
                  {formatMoney(remainingAfterOp)}
                </Text>
              </Group>
            )}
          </Paper>

          {/* 3. Расширяемая категория для хозрасходов */}
          {watchedType === 'expense' && (
            <Stack gap={6}>
              <CreatableSelect
                label="Категория расхода"
                data={visibleExpenseCategories}
                value={watchedCategory}
                onChange={(val) =>
                  setValue('category', val || defaultExpenseCategory, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
                onCreateOption={handleCreateExpenseCategory}
                error={errors.category?.message}
                data-testid="cashout-expense-category-select"
              />

              <EditableChipGroup
                options={visibleExpenseCategories}
                value={watchedCategory}
                activeColor="orange"
                addButtonLabel="+ Своя"
                inputPlaceholder="Новая категория…"
                onChange={(val) =>
                  setValue('category', val, { shouldDirty: true, shouldValidate: true })
                }
                onCreateOption={handleCreateExpenseCategory}
                data-testid="cashout-expense-category-chips"
              />
            </Stack>
          )}

          {/* 4. Поле Сумма + быстрые чипсы для инкассации */}
          <Stack gap={6}>
            <Controller
              control={control}
              name="amount"
              render={({ field }) => (
                <MoneyInput
                  ref={amountInputRef}
                  label="Сумма (₽)"
                  placeholder="0"
                  withAsterisk
                  suffix=" ₽"
                  hideControls
                  data-autofocus
                  value={field.value === 0 ? '' : field.value}
                  onChange={(num) => field.onChange(num)}
                  error={errors.amount?.message}
                />
              )}
            />

            {watchedType === 'encashment' && (
              <Group gap={6} wrap="wrap">
                <Button
                  type="button"
                  size="compact-xs"
                  variant="light"
                  color="blue"
                  disabled={leaveChangeAmount <= 0}
                  className="tabular-nums"
                  onClick={() =>
                    setValue('amount', leaveChangeAmount, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                >
                  Оставить размен 5 000 ₽
                  {leaveChangeAmount > 0 ? ` (${formatMoney(leaveChangeAmount)})` : ''}
                </Button>
                <Button
                  type="button"
                  size="compact-xs"
                  variant="light"
                  color="teal"
                  disabled={currentCash <= 0}
                  className="tabular-nums"
                  onClick={() =>
                    setValue('amount', Math.max(0, currentCash), {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                >
                  Забрать всю наличку
                </Button>
              </Group>
            )}
          </Stack>

          {exceedsDrawer && (
            <Alert
              color="red"
              variant="light"
              py="xs"
              icon={<AlertTriangle size={16} />}
              title="Сумма превышает остаток наличных в кассе"
            >
              <Text size="xs" className="tabular-nums">
                В ящике сейчас {formatMoney(currentCash)}, нельзя изъять{' '}
                {formatMoney(watchedAmount)}. Уменьшите сумму операции.
              </Text>
            </Alert>
          )}

          {/* 5. Поле Комментарий / кому выдано + быстрые чипсы для инкассации */}
          <Stack gap={6}>
            {watchedType === 'encashment' && (
              <Group gap={6} wrap="wrap">
                {ENCASHMENT_RECIPIENT_CHIPS.map((preset) => {
                  const active = watchedComment.trim().toLowerCase() === preset.toLowerCase();
                  return (
                    <Button
                      key={preset}
                      type="button"
                      size="compact-xs"
                      radius="xl"
                      variant={active ? 'filled' : 'default'}
                      color={active ? 'blue' : 'gray'}
                      onClick={() =>
                        setValue('comment', preset, { shouldDirty: true, shouldValidate: true })
                      }
                    >
                      {preset}
                    </Button>
                  );
                })}
              </Group>
            )}

            <TextInput
              label={
                watchedType === 'encashment'
                  ? 'Кому / куда передано'
                  : 'Комментарий / кому выдано'
              }
              withAsterisk
              placeholder={
                watchedType === 'encashment'
                  ? 'Например: В сейф / Владельцу / Сдача в банк'
                  : 'Например: Пакеты майка 200 шт. / Курьер СДЭК'
              }
              leftSection={watchedType === 'expense' ? <Receipt size={15} /> : undefined}
              {...register('comment')}
              error={errors.comment?.message}
            />
          </Stack>

          {shiftsCfg.toggles.showCustomFields && (
            <DynamicCustomFields
              fields={shiftsCfg.customFields}
              values={customFieldValues}
              onChange={setCustomFieldValues}
            />
          )}
        </Stack>

        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end" wrap="nowrap" gap="xs">
            <Button
              variant="default"
              className="crm-touch-btn"
              style={{ flex: isMobile ? '0 0 auto' : undefined }}
              onClick={onClose}
            >
              Отмена
            </Button>
            <Button
              type="submit"
              className="crm-touch-btn"
              style={{ flex: isMobile ? '1 1 auto' : undefined, minWidth: 0 }}
              color={watchedType === 'encashment' ? 'blue' : 'orange'}
              loading={isSubmitting}
              disabled={!shift || !store || exceedsDrawer}
            >
              {watchedType === 'encashment' ? 'Провести инкассацию' : 'Записать расход'}
            </Button>
          </Group>
        </Box>
      </form>
    </SafeModal>
  );
}
