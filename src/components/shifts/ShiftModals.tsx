import { usePermissions } from '../../auth/permissions';
import {
  createOperationId,
  executeIdempotentOperation,
  isDuplicateOperationError,
} from '../../core/api/idempotencyGuard';
import { kopeksToMoneyExact, moneyToKopeksExact } from '../../core/money/cashMath';
import { MoneyInput, SafeModal } from '../../core/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  Divider,
  Group,
  Paper,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useResponsive } from '../../hooks/useResponsive';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import type { input as FormInput } from 'zod';
import { Controller, useForm } from 'react-hook-form';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Lock,
  PlayCircle,
  Receipt,
} from 'lucide-react';
import { EMPTY_SHIFT_METRICS, useCashOperation, useCloseShift, useOpenShift } from '../../api/shifts';
import {
  notifyTelegramShiftClose,
  notifyTelegramShiftOpen,
} from '../../services/telegramBotService';
import { useShiftCashOutSummary } from '../../services/cashOutService';
import {
  type ShiftRecord,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import { formatDateTime, formatMoney } from '../../utils/format';
import {
  CashOperationSchema,
  createCloseShiftSchema,
  OpenShiftSchema,
  type CashOperationFormValues,
  type CashOpKind,
  type CloseShiftFormValues,
  type OpenShiftFormValues,
} from '../../validators/shift.schema';

const CASH_IN_PRESETS = ['Размен на начало дня', 'Внесение размена', 'Пополнение кассы'] as const;
const CASH_OUT_PRESETS = ['Инкассация выручки', 'Сдача наличных в сейф', 'Хозрасходы точки'] as const;

/* ── 1. Модалка «Открыть смену» ───────────────────────────────────────────── */

interface OpenShiftModalProps {
  opened: boolean;
  onClose: () => void;
  store: StorePoint | null;
  staff?: StaffProfile | null;
}

export function OpenShiftModal({ opened, onClose, store, staff = null }: OpenShiftModalProps) {
  const { isMobile } = useResponsive();
  const requestIdRef = useRef<string>(createOperationId());
  const openShiftMutation = useOpenShift();

  const {
    control,
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormInput<typeof OpenShiftSchema>, unknown, OpenShiftFormValues>({
    resolver: zodResolver(OpenShiftSchema),
    defaultValues: { openCash: 0, note: '' },
  });

  useEffect(() => {
    if (opened) {
      requestIdRef.current = createOperationId();
      reset({ openCash: 0, note: '' });
    }
  }, [opened, reset]);

  const onValid = async (values: OpenShiftFormValues) => {
    if (!store || openShiftMutation.isPending) return;
    const opId = requestIdRef.current;
    try {
      const shiftNum = await executeIdempotentOperation(
        opId,
        () =>
          openShiftMutation.mutateAsync({
            pointId: store.id,
            openCash: values.openCash,
            note: values.note,
            requestId: opId,
          }),
        { kind: 'shift_open' },
      );
      requestIdRef.current = createOperationId();
      notifications.show({
        color: 'teal',
        title: 'Смена открыта',
        message: `Кассовая смена ${shiftNum ? `№${shiftNum} ` : ''}открыта на точке «${store.name}»`,
      });
      notifyTelegramShiftOpen({
        storeName: store.name,
        cashierName: staff?.fullName || 'Сотрудник',
        shiftNum: shiftNum || undefined,
        openCash: values.openCash,
        note: values.note,
      });
      onClose();
    } catch (err) {
      if (isDuplicateOperationError(err)) {
        onClose();
        return;
      }
      notifications.show({
        color: 'red',
        title: 'Не удалось открыть смену',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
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
      size="sm"
      title={
        <Group gap="xs">
          <PlayCircle size={18} color="#0D9488" />
          <Text fw={700} size="md">
            Открыть кассовую смену
          </Text>
        </Group>
      }
    >
      <form onSubmit={handleSubmit(onValid)} noValidate className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          <Text size="xs" c="dimmed">
            Торговая точка: <b>{store?.name || 'Не выбрана'}</b>. Пересчитайте наличные в денежном
            ящике перед началом работы.
          </Text>

          <Controller
            control={control}
            name="openCash"
            render={({ field }) => (
              <MoneyInput
                label="Наличные в кассе на начало смены (₽)"
                placeholder="0"
                data-autofocus
                value={field.value}
                onChange={(num) => field.onChange(num)}
                error={errors.openCash?.message}
              />
            )}
          />

          <TextInput
            label="Комментарий (опционально)"
            placeholder="Например: Принял смену по пересчёту"
            {...register('note')}
            error={errors.note?.message}
          />

        </Stack>
        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end" grow={isMobile} gap="xs">
            <Button variant="default" className="crm-touch-btn" onClick={onClose}>
              Отмена
            </Button>
            <Button
              type="submit"
              color="teal"
              className="crm-touch-btn"
              loading={openShiftMutation.isPending}
              disabled={!store}
            >
              Открыть смену
            </Button>
          </Group>
        </Box>
      </form>
    </SafeModal>
  );
}

/* ── 2. Модалка «Внесение размена / Выемка» ───────────────────────────────── */

interface CashOperationModalProps {
  opened: boolean;
  onClose: () => void;
  store: StorePoint | null;
  shift: ShiftRecord | null;
  staff: StaffProfile;
  initialKind?: CashOpKind;
}

export function CashOperationModal({
  opened,
  onClose,
  store,
  shift,
  staff,
  initialKind = 'in',
}: CashOperationModalProps) {
  const { isMobile } = useResponsive();
  const requestIdRef = useRef<string>(createOperationId());
  const cashOpMutation = useCashOperation();
  const perms = usePermissions(staff);
  const allowCashOut = perms.canPerformCashOut;
  const { summary: drawerSummary } = useShiftCashOutSummary(shift, store?.id);

  const expectedCash = drawerSummary.currentCashInDrawer;

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<FormInput<typeof CashOperationSchema>, unknown, CashOperationFormValues>({
    resolver: zodResolver(CashOperationSchema),
    defaultValues: {
      kind: allowCashOut ? initialKind : 'in',
      amount: 0,
      note: '',
    },
  });

  useEffect(() => {
    if (opened) {
      requestIdRef.current = createOperationId();
      reset({
        kind: allowCashOut ? initialKind : 'in',
        amount: 0,
        note: '',
      });
    }
  }, [opened, initialKind, allowCashOut, reset]);

  const watchedKind = watch('kind');
  const watchedAmount = watch('amount');
  const watchedNote = watch('note');

  const exceedsDrawerBalance =
    watchedKind === 'out' &&
    moneyToKopeksExact(Number(watchedAmount) || 0) > moneyToKopeksExact(expectedCash);

  const presets = watchedKind === 'out' ? CASH_OUT_PRESETS : CASH_IN_PRESETS;

  const onValid = async (values: CashOperationFormValues) => {
    if (!store || !shift || cashOpMutation.isPending) return;
    if (values.kind === 'out' && !allowCashOut) {
      notifications.show({
        color: 'red',
        title: 'Недостаточно прав',
        message: 'Выемку через эту форму может проводить управляющий или владелец',
      });
      return;
    }
    if (
      values.kind === 'out' &&
      moneyToKopeksExact(values.amount) > moneyToKopeksExact(expectedCash)
    ) {
      notifications.show({
        color: 'red',
        title: 'Сумма превышает остаток в кассе',
        message: `Доступно наличных в ящике: ${formatMoney(expectedCash)}`,
      });
      return;
    }

    const opId = requestIdRef.current;
    try {
      await executeIdempotentOperation(
        opId,
        () =>
          cashOpMutation.mutateAsync({
            pointId: store.id,
            shiftId: shift.id,
            kind: values.kind,
            amount: values.amount,
            note: values.note,
            requestId: opId,
          }),
        { kind: `shift_cash_${values.kind}` },
      );
      requestIdRef.current = createOperationId();

      notifications.show({
        color: 'teal',
        title: values.kind === 'in' ? 'Внесение проведено' : 'Выемка проведена',
        message: `${values.kind === 'in' ? '+' : '−'}${formatMoney(values.amount)} · ${values.note.trim()}`,
      });
      onClose();
    } catch (err) {
      if (isDuplicateOperationError(err)) {
        onClose();
        return;
      }
      notifications.show({
        color: 'red',
        title: 'Ошибка кассовой операции',
        message: err instanceof Error ? err.message : 'Не удалось сохранить операцию',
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
      title={
        <Group gap="xs">
          {watchedKind === 'in' ? (
            <ArrowDownLeft size={18} color="#0D9488" />
          ) : (
            <ArrowUpRight size={18} color="#E11D48" />
          )}
          <Text fw={700} size="md">
            Внесение размена в кассу
          </Text>
        </Group>
      }
    >
      <form onSubmit={handleSubmit(onValid)} noValidate className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          <Controller
            control={control}
            name="kind"
            render={({ field }) => (
              <SegmentedControl
                fullWidth
                color={field.value === 'in' ? 'teal' : 'red'}
                value={field.value}
                onChange={(val) => field.onChange(val as CashOpKind)}
                data={[
                  { label: 'Внесение в кассу', value: 'in' },
                  {
                    label: 'Выемка (серверная)',
                    value: 'out',
                    disabled: !allowCashOut,
                  },
                ]}
              />
            )}
          />

          <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
            <Group justify="space-between" align="center">
              <Text size="xs" c="dimmed">
                Текущий остаток наличных в ящике:
              </Text>
              <Text size="sm" fw={700} className="tabular-nums">
                {formatMoney(expectedCash)}
              </Text>
            </Group>
          </Paper>

          {exceedsDrawerBalance && (
            <Alert
              color="red"
              variant="light"
              py="xs"
              icon={<AlertTriangle size={16} />}
              title="Превышен остаток наличных в кассе"
            >
              <Text size="xs">
                Сумма выемки ({formatMoney(Number(watchedAmount) || 0)}) больше расчётного остатка в
                ящике ({formatMoney(expectedCash)}).
              </Text>
            </Alert>
          )}

          <Controller
            control={control}
            name="amount"
            render={({ field }) => (
              <MoneyInput
                label="Сумма операции (₽)"
                placeholder="0"
                withAsterisk
                hideControls
                data-autofocus
                value={field.value === 0 ? '' : field.value}
                onChange={(num) => field.onChange(num)}
                error={errors.amount?.message}
              />
            )}
          />

          <Stack gap={6}>
            <Group gap={6} wrap="wrap">
              {presets.map((preset) => (
                <Chip
                  key={preset}
                  size="xs"
                  variant="light"
                  color={watchedKind === 'in' ? 'teal' : 'red'}
                  checked={watchedNote.trim().toLowerCase() === preset.toLowerCase()}
                  onChange={() => setValue('note', preset, { shouldValidate: true })}
                >
                  {preset}
                </Chip>
              ))}
            </Group>

            <TextInput
              label="Комментарий / причина"
              placeholder={
                watchedKind === 'in'
                  ? 'Например: Размен мелкими купюрами'
                  : 'Например: Вечерняя инкассация выручки'
              }
              withAsterisk
              {...register('note')}
              error={errors.note?.message}
            />
          </Stack>

        </Stack>
        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end" grow={isMobile} gap="xs">
            <Button variant="default" className="crm-touch-btn" onClick={onClose}>
              Отмена
            </Button>
            <Button
              type="submit"
              className="crm-touch-btn"
              color={watchedKind === 'in' ? 'teal' : 'red'}
              loading={cashOpMutation.isPending}
              disabled={!shift || exceedsDrawerBalance}
            >
              {watchedKind === 'in' ? 'Провести внесение' : 'Провести выемку'}
            </Button>
          </Group>
        </Box>
      </form>
    </SafeModal>
  );
}

/* ── 3. Модалка «Закрыть смену (Z-отчёт)» ─────────────────────────────────── */

interface CloseShiftModalProps {
  opened: boolean;
  onClose: () => void;
  store: StorePoint | null;
  shift: ShiftRecord | null;
  staff?: StaffProfile | null;
}

export function CloseShiftModal({ opened, onClose, store, shift, staff = null }: CloseShiftModalProps) {
  const { isMobile } = useResponsive();
  const requestIdRef = useRef<string>(createOperationId());
  const closeShiftMutation = useCloseShift();

  const metrics = shift?.metrics ?? EMPTY_SHIFT_METRICS;
  const { summary: drawerSummary } = useShiftCashOutSummary(shift, store?.id);
  const expectedCash = drawerSummary.currentCashInDrawer;

  const schema = useMemo(() => createCloseShiftSchema(expectedCash), [expectedCash]);

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<FormInput<typeof schema>, unknown, CloseShiftFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      countedCash: expectedCash,
      note: '',
    },
  });

  useEffect(() => {
    if (opened) {
      requestIdRef.current = createOperationId();
      reset({
        countedCash: expectedCash,
        note: '',
      });
    }
  }, [opened, expectedCash, reset]);

  const watchedCounted = watch('countedCash');
  const diffKopeks =
    moneyToKopeksExact(Number(watchedCounted) || 0) - moneyToKopeksExact(expectedCash);
  const diffRub = kopeksToMoneyExact(diffKopeks);

  const onValid = async (values: CloseShiftFormValues) => {
    if (!store || !shift || closeShiftMutation.isPending) return;
    const opId = requestIdRef.current;
    try {
      const hasLocalOnlyOps = drawerSummary.operations.some((op) => !op.syncedToServer);
      const userNote = (values.note ?? '').trim();
      const autoReconcileNote =
        !userNote && hasLocalOnlyOps && (drawerSummary.encashmentTotal > 0 || drawerSummary.expensesTotal > 0)
          ? `Инкассация: ${formatMoney(drawerSummary.encashmentTotal)}, Хозрасходы: ${formatMoney(drawerSummary.expensesTotal)}`
          : userNote;

      const closedNum = await executeIdempotentOperation(
        opId,
        () =>
          closeShiftMutation.mutateAsync({
            pointId: store.id,
            shiftId: shift.id,
            countedCash: values.countedCash,
            expectedCash,
            note: autoReconcileNote,
            requestId: opId,
          }),
        { kind: 'shift_close' },
      );
      requestIdRef.current = createOperationId();

      notifications.show({
        color: 'teal',
        title: `Смена ${closedNum || shift.num ? `№${closedNum || shift.num} ` : ''}закрыта`,
        message: `Факт в кассе: ${formatMoney(values.countedCash)} (расхождение: ${
          diffKopeks > 0 ? `+${formatMoney(diffRub)}` : formatMoney(diffRub)
        })`,
      });
      notifyTelegramShiftClose({
        storeName: store.name,
        cashierName: staff?.fullName || shift.openedByName || 'Сотрудник',
        shiftNum: closedNum || shift.num || undefined,
        revenueTotal: metrics.revenueTotal,
        cashSales: metrics.cashSales,
        cardSales: metrics.cardSales,
        sbpSales: metrics.sbpSales,
        tradeInTotal: metrics.tradeInTotal,
        receiptsCount: metrics.receiptsCount,
        refundsTotal: metrics.refundsTotal,
        encashmentTotal: drawerSummary.encashmentTotal,
        expensesTotal: drawerSummary.expensesTotal,
        countedCash: values.countedCash,
        expectedCash,
        note: userNote || undefined,
      });
      onClose();
    } catch (err) {
      if (isDuplicateOperationError(err)) {
        onClose();
        return;
      }
      notifications.show({
        color: 'red',
        title: 'Не удалось закрыть смену',
        message: err instanceof Error ? err.message : 'Обновите данные смены и повторите попытку',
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
      title={
        <Group gap="xs">
          <Lock size={18} color="#E11D48" />
          <Text fw={700} size="md">
            Закрытие смены (Z-отчёт){shift?.num ? ` · №${shift.num}` : ''}
          </Text>
        </Group>
      }
    >
      <form onSubmit={handleSubmit(onValid)} noValidate className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          {/* Сводка Z-отчёта */}
          <Paper p="sm" withBorder style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}>
            <Stack gap={5}>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Стартовый остаток наличных
                </Text>
                <Text size="xs" fw={600} className="tabular-nums">
                  {formatMoney(shift?.openCash ?? 0)}
                </Text>
              </Group>

              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Выручка (Нал / Карта / СБП)
                </Text>
                <Text size="xs" fw={600} className="tabular-nums">
                  {formatMoney(metrics.cashSales)} / {formatMoney(metrics.cardSales)} /{' '}
                  {formatMoney(metrics.sbpSales)}
                </Text>
              </Group>

              {metrics.cashInTotal > 0 && (
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Внесения размена в кассу
                  </Text>
                  <Text size="xs" fw={600} c="teal.7" className="tabular-nums">
                    +{formatMoney(metrics.cashInTotal)}
                  </Text>
                </Group>
              )}

              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Возвраты за смену (всего / наличными)
                </Text>
                <Text
                  size="xs"
                  fw={600}
                  c={metrics.refundsTotal > 0 ? 'red' : undefined}
                  className="tabular-nums"
                >
                  −{formatMoney(metrics.refundsTotal)} (−{formatMoney(metrics.cashRefundsTotal)} нал)
                </Text>
              </Group>

              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Инкассировано
                </Text>
                <Text
                  size="xs"
                  fw={600}
                  c={drawerSummary.encashmentTotal > 0 ? 'blue.7' : undefined}
                  className="tabular-nums"
                >
                  −{formatMoney(drawerSummary.encashmentTotal)}
                </Text>
              </Group>

              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Хозрасходы из кассы
                </Text>
                <Text
                  size="xs"
                  fw={600}
                  c={drawerSummary.expensesTotal > 0 ? 'orange.7' : undefined}
                  className="tabular-nums"
                >
                  −{formatMoney(drawerSummary.expensesTotal)}
                </Text>
              </Group>

              <Divider my={4} color="#E2E8F0" />

              <Group justify="space-between" align="baseline">
                <Text size="sm" fw={700}>
                  Расчётный остаток наличных в ящике
                </Text>
                <Text size="md" fw={800} c="blue.7" className="tabular-nums">
                  {formatMoney(expectedCash)}
                </Text>
              </Group>
            </Stack>
          </Paper>

          <Stack gap={6}>
            <Group justify="space-between" align="flex-end">
              <Text size="sm" fw={600}>
                Фактически наличных в кассе (₽) <span style={{ color: '#E11D48' }}>*</span>
              </Text>
              <Button
                type="button"
                variant="subtle"
                size="compact-xs"
                className="tabular-nums"
                onClick={() => setValue('countedCash', expectedCash, { shouldValidate: true })}
              >
                Подставить расчёт ({formatMoney(expectedCash)})
              </Button>
            </Group>

            <Controller
              control={control}
              name="countedCash"
              render={({ field }) => (
                <MoneyInput
                  placeholder="0"
                  data-autofocus
                  value={field.value}
                  onChange={(num) => field.onChange(num)}
                  error={errors.countedCash?.message}
                />
              )}
            />
          </Stack>

          {/* Индикатор расхождения */}
          <Paper
            p="xs"
            style={{
              backgroundColor:
                diffKopeks === 0 ? '#ECFDF5' : diffKopeks < 0 ? '#FEF2F2' : '#EFF6FF',
              borderColor:
                diffKopeks === 0 ? '#A7F3D0' : diffKopeks < 0 ? '#FECACA' : '#BFDBFE',
            }}
          >
            <Group justify="space-between" align="center">
              <Group gap={6}>
                {diffKopeks === 0 ? (
                  <CheckCircle2 size={16} color="#059669" />
                ) : (
                  <AlertTriangle size={16} color={diffKopeks < 0 ? '#DC2626' : '#2563EB'} />
                )}
                <Text size="xs" fw={700}>
                  {diffKopeks === 0
                    ? 'Касса сходится ровно'
                    : diffKopeks < 0
                      ? 'Недостача в кассе'
                      : 'Излишек в кассе'}
                </Text>
              </Group>

              <Badge
                size="md"
                variant="filled"
                color={diffKopeks === 0 ? 'teal' : diffKopeks < 0 ? 'red' : 'blue'}
                className="tabular-nums"
              >
                {diffKopeks > 0 ? `+${formatMoney(diffRub)}` : formatMoney(diffRub)}
              </Badge>
            </Group>
          </Paper>

          <TextInput
            label={
              diffKopeks !== 0
                ? 'Причина расхождения (обязательно)'
                : 'Комментарий к Z-отчёту (опционально)'
            }
            withAsterisk={diffKopeks !== 0}
            placeholder={
              diffKopeks !== 0
                ? 'Опишите причину недостачи или излишка'
                : 'Например: Смена сдана без замечаний'
            }
            {...register('note')}
            error={errors.note?.message}
          />

        </Stack>
        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end" grow={isMobile} gap="xs">
            <Button variant="default" className="crm-touch-btn" onClick={onClose}>
              Отмена
            </Button>
            <Button
              type="submit"
              color="red"
              className="crm-touch-btn"
              loading={closeShiftMutation.isPending}
            >
              Закрыть смену
            </Button>
          </Group>
        </Box>
      </form>
    </SafeModal>
  );
}

/* ── 4. Модалка просмотра внесений, инкассаций и расходов за смену ────────── */

interface ShiftOperationsModalProps {
  shift: ShiftRecord | null;
  onClose: () => void;
}

const operationLabels: Record<string, string> = {
  cashin: 'Внесение', cashout: 'Выдача из кассы', sale: 'Продажа',
  prepay: 'Аванс', repair: 'Ремонт', refund: 'Возврат',
};
const methodLabels: Record<string, string> = {
  cash: 'Наличные', card: 'Карта', sbp: 'СБП', transfer: 'Перевод', prepaid: 'Зачёт аванса',
};

export function ShiftOperationsModal({ shift, onClose }: ShiftOperationsModalProps) {
  const [view, setView] = useState('ledger');
  const journal = shift?.operations ?? shift?.manualOps ?? [];
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(50);
  useEffect(() => {
    setView('ledger');
    setSearch('');
    setVisible(50);
  }, [shift?.id]);
  const term = search.trim().toLocaleLowerCase('ru');
  const filtered = !term ? journal : journal.filter(op =>
    [op.ref, op.note, op.staffName, methodLabels[op.method], operationLabels[op.type]]
      .some(value => value?.toLocaleLowerCase('ru').includes(term)));
  const { isMobile } = useResponsive();
  const { summary } = useShiftCashOutSummary(shift, shift?.pointId);
  const cashInOps = useMemo(
    () => (shift?.manualOps ?? []).filter((op) => op.type === 'cashin' || op.amount > 0),
    [shift?.manualOps],
  );
  const totalCount = cashInOps.length + summary.operations.length;

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={Boolean(shift)}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="md"
      title={
        <Group gap="xs">
          <Receipt size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Кассовые операции · Смена {shift?.num ? `№${shift.num}` : ''}
          </Text>
        </Group>
      }
    >
      {shift && (
        <Stack gap="sm">
          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              Открыта: {formatDateTime(shift.openedAt)} · {shift.openedByName || 'Кассир'}
            </Text>
            <Badge size="sm" variant="light" color={shift.status === 'open' ? 'teal' : 'gray'}>
              {shift.status === 'open' ? 'Открыта' : 'Закрыта'}
            </Badge>
          </Group>

          <SegmentedControl
            fullWidth size="xs" value={view} onChange={setView}
            data={[{ value: 'ledger', label: 'Журнал (' + journal.length + ')' },
              { value: 'manual', label: 'Внесения и расходы' }]}
          />
          {view === 'ledger' && journal.length > 0 && (
            <TextInput size="xs" aria-label="Поиск по журналу" placeholder="Документ, сотрудник или способ оплаты"
              value={search} onChange={event => { setSearch(event.currentTarget.value); setVisible(50); }} />
          )}
          <ScrollArea.Autosize mah={360} offsetScrollbars>
            {view === 'ledger' ? (
              <Stack gap="xs">
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">Остаток при открытии</Text>
                  <Text size="sm" fw={600}>{formatMoney(shift.openCash)}</Text>
                </Group>
                {!filtered.length && <Text size="xs" c="dimmed">{term ? 'Совпадений нет' : 'Нет движений за смену'}</Text>}
                {filtered.slice(0, visible).map(op => (
                  <Paper withBorder radius="md" p="sm" key={op.id}>
                    <Group justify="space-between" wrap="wrap" gap="xs">
                      <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>
                        {operationLabels[op.type] ?? op.type} {op.ref}
                      </Text>
                      <Text size="sm" fw={700} className="tabular-nums" c={op.amount < 0 ? 'red' : 'teal'}>
                        {op.amount > 0 ? '+' : ''}{formatMoney(op.amount)}
                      </Text>
                    </Group>
                    <Text size="xs" c="dimmed">
                      {formatDateTime(op.createdAt)} · {methodLabels[op.method] ?? op.method} · {op.staffName}
                    </Text>
                    {op.note && <Text size="xs" style={{ overflowWrap: 'anywhere' }}>{op.note}</Text>}
                  </Paper>
                ))}
                {filtered.length > visible && (
                  <Button size="xs" variant="light" onClick={() => setVisible(n => n + 50)}>Показать ещё</Button>
                )}
                <Group justify="space-between">
                  <Text size="sm">По расчёту за всю смену</Text>
                  <Text size="sm" fw={700}>{formatMoney(shift.expectedCash ?? shift.openCash)}</Text>
                </Group>
                {shift.countedCash != null && (
                  <Text size="xs" c="dimmed">
                    Пересчитано {formatMoney(shift.countedCash)} · Расхождение {formatMoney(shift.diff ?? (shift.countedCash - (shift.expectedCash ?? shift.openCash)))}
                  </Text>
                )}
              </Stack>
            ) : totalCount === 0 ? (
              <Paper p="lg" style={{ backgroundColor: '#F8FAFC' }}>
                <Text size="sm" c="dimmed" ta="center">
                  За эту смену не было внесений, инкассаций или хозрасходов
                </Text>
              </Paper>
            ) : (
              <Stack gap="xs">
                {summary.operations.map((op) => (
                  <Paper key={op.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} align="center" wrap="wrap">
                          <Badge
                            size="xs"
                            variant="light"
                            color={op.type === 'encashment' ? 'blue' : 'orange'}
                          >
                            {op.type === 'encashment' ? 'Инкассация' : 'Расход'}
                          </Badge>
                          {op.type === 'expense' && (
                            <Badge size="xs" variant="outline" color="gray">
                              {op.categoryLabel}
                            </Badge>
                          )}
                          <Text size="11px" c="dimmed" className="tabular-nums">
                            {formatDateTime(op.createdAt)} · {op.staffName}
                          </Text>
                        </Group>
                        <Text size="xs" fw={600} mt={3}>
                          {op.comment || 'Без комментария'}
                        </Text>
                      </Box>

                      <Text
                        size="sm"
                        fw={700}
                        c={op.type === 'encashment' ? 'blue.7' : 'orange.7'}
                        className="tabular-nums"
                        style={{ flexShrink: 0 }}
                      >
                        −{formatMoney(op.amount)}
                      </Text>
                    </Group>
                  </Paper>
                ))}

                {cashInOps.map((op) => (
                  <Paper key={op.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} align="center">
                          <Badge size="xs" variant="light" color="teal">
                            Внесение
                          </Badge>
                          <Text size="11px" c="dimmed" className="tabular-nums">
                            {formatDateTime(op.createdAt)} · {op.staffName}
                          </Text>
                        </Group>
                        <Text size="xs" fw={600} mt={3}>
                          {op.note || 'Без комментария'}
                        </Text>
                      </Box>

                      <Text
                        size="sm"
                        fw={700}
                        c="teal.7"
                        className="tabular-nums"
                        style={{ flexShrink: 0 }}
                      >
                        +{formatMoney(Math.abs(op.amount))}
                      </Text>
                    </Group>
                  </Paper>
                ))}
              </Stack>
            )}
          </ScrollArea.Autosize>

          <Group justify="flex-end" className="crm-sticky-modal-footer">
            <Button variant="default" size="sm" fullWidth={isMobile} className="crm-touch-btn" onClick={onClose}>
              Закрыть
            </Button>
          </Group>
        </Stack>
      )}
    </SafeModal>
  );
}
