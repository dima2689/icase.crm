import { repairBalance, settlementPayments, splitAmountKopeks } from '../../core/money/settlement';
import { notifyOperationError } from '../../components/notifyOperationError';
import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import type { input as FormInput } from 'zod';
import { Alert, Badge, Box, Button, Group, Paper, SegmentedControl, SimpleGrid, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { AlertCircle, CheckCircle2, Printer } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { useShopSettings } from '../../api/pos';
import { useCompleteRepair } from '../../api/repairs';
import { type RepairRecord, type ShiftRecord, type StaffProfile } from '../../api/types';
import { isOwnerOrAdminUser } from '../../auth/permissions';
import { MoneyInput, SafeModal, SafeNumberInput } from '../../core/ui';
import { useResponsive } from '../../hooks/useResponsive';
import { repairToWarrantyPrintData } from '../../services/printing/presets';
import { printByTemplateType } from '../../services/printing/printEngine';
import { formatMoney, fromKopeks, generateUuid, toKopeks } from '../../utils/format';
import { createCompleteRepairSchema, type CompleteRepairFormValues, type RepairPaymentMode } from '../../validators/repair.schema';

/* ── Модалка выдачи и оплаты ремонта (`repair_issue`) ─────────────────────── */

interface CompleteRepairModalProps {
  opened: boolean;
  onClose: () => void;
  repair: RepairRecord;
  baseTotal: number;
  alreadyPaid: number;
  staff: StaffProfile;
  currentShift: ShiftRecord | null;
  onRequestOpenShift: () => void;
}

export function CompleteRepairModal({
  opened,
  onClose,
  repair,
  baseTotal,
  alreadyPaid,
  staff,
  currentShift,
  onRequestOpenShift,
}: CompleteRepairModalProps) {
  const { isMobile } = useResponsive();
  const settingsQuery = useShopSettings();
  const requireShift = settingsQuery.data?.requireShift ?? true;
  const completeMutation = useCompleteRepair();
  const issueRequest = useMemo(() => generateUuid(), [repair.id, opened]);

  const allowDiscount = isOwnerOrAdminUser(staff);
  const [issuedDone, setIssuedDone] = useState(false);
  const [issuedFinalPrice, setIssuedFinalPrice] = useState(baseTotal);
  const [printingWarranty, setPrintingWarranty] = useState(false);

  const schema = useMemo(
    () =>
      createCompleteRepairSchema({
        baseTotal,
        alreadyPaid,
        allowDiscount,
      }),
    [baseTotal, alreadyPaid, allowDiscount],
  );

  const {
    control,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<FormInput<typeof schema>, unknown, CompleteRepairFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      finalPrice: baseTotal,
      discount: 0,
      paymentMode: 'cash',
      cashReceived: '',
      splitCash: 0,
      splitCard: 0,
      splitSbp: 0,
      warrantyDays: repair.warrantyDays ?? 90,
    },
  });

  useEffect(() => {
    if (opened) {
      setIssuedDone(false);
      reset({
        finalPrice: baseTotal,
        discount: 0,
        paymentMode: 'cash',
        cashReceived: '',
        splitCash: 0,
        splitCard: 0,
        splitSbp: 0,
        warrantyDays: repair.warrantyDays ?? 90,
      });
    }
  }, [opened, repair.id, repair.warrantyDays, baseTotal, reset]);

  const watchedFinalPrice = watch('finalPrice');
  const watchedMode = watch('paymentMode');
  const watchedCashReceived = watch('cashReceived');
  const watchedSplitCash = watch('splitCash');
  const watchedSplitCard = watch('splitCard');
  const watchedSplitSbp = watch('splitSbp');
  const watchedWarranty = watch('warrantyDays');

  const { netDueKopeks, dueKopeks, refundKopeks } =
    repairBalance(Number(watchedFinalPrice) || 0, alreadyPaid);
  const dueRub = fromKopeks(dueKopeks);
  const refundRub = fromKopeks(refundKopeks);

  const cashReceivedStr = String(watchedCashReceived ?? '').trim();
  const changeKopeks =
    watchedMode === 'cash' && cashReceivedStr !== '' && dueKopeks > 0
      ? Math.max(0, toKopeks(cashReceivedStr) - dueKopeks)
      : 0;

  const splitSumKopeks = splitAmountKopeks({
    paymentMode: watchedMode, splitCash: watchedSplitCash, splitCard: watchedSplitCard, splitSbp: watchedSplitSbp,
  });
  const splitDiffKopeks = dueKopeks - splitSumKopeks;

  const shiftMissing =
    (requireShift || watchedMode === 'cash') && netDueKopeks !== 0 && !currentShift;

  const onValid = async (values: CompleteRepairFormValues) => {
    if (completeMutation.isPending) return;
    if (shiftMissing) {
      notifications.show({
        color: 'red',
        title: 'Кассовая смена закрыта',
        message: 'Откройте смену на точке перед проведением расчёта за ремонт',
      });
      onRequestOpenShift();
      return;
    }

    const { finalKopeks, netDueKopeks: netDiffK } = repairBalance(values.finalPrice, alreadyPaid);
    const finalPriceRub = fromKopeks(finalKopeks);
    try {
      const payments = settlementPayments(values, netDiffK);
      await completeMutation.mutateAsync({
        requestId: issueRequest,
        repairId: repair.id,
        finalPrice: finalPriceRub,
        payments,
        warrantyDays: values.warrantyDays,
      });

      setIssuedFinalPrice(finalPriceRub);
      setIssuedDone(true);
      notifications.show({
        color: 'teal',
        title: `Ремонт №${repair.num} выдан`,
        message:
          netDiffK < 0
            ? `Возвращено клиенту: ${formatMoney(Math.abs(fromKopeks(netDiffK)))}. Заказ закрыт.`
            : `Оплачено при выдаче: ${formatMoney(fromKopeks(Math.max(0, netDiffK)))}. Заказ закрыт.`,
      });
    } catch (err) {
      notifyOperationError(err, 'Ошибка выдачи ремонта', 'Не удалось провести оплату ремонта');
    }
  };

  const handlePrintWarranty = async () => {
    setPrintingWarranty(true);
    try {
      await printByTemplateType('document', [
        repairToWarrantyPrintData(repair, issuedFinalPrice, Number(watchedWarranty ?? 90)),
      ]);
    } catch {
      // уведомление показано printEngine
    } finally {
      setPrintingWarranty(false);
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
      zIndex={340}
      title={
        <Group gap="xs">
          <CheckCircle2 size={18} color="#0D9488" />
          <Text fw={700} size="md">
            {issuedDone
              ? `Заказ №${repair.num} выдан клиенту`
              : `Выдача и оплата ремонта №${repair.num}`}
          </Text>
        </Group>
      }
    >
      {issuedDone ? (
        <Stack gap="md">
          <Paper p="md" style={{ backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }}>
            <Text fw={700} size="sm">
              {repair.device} успешно переведён в статус «Выдан»
            </Text>
            <Text size="xs" c="dimmed" mt={4}>
              Итоговая стоимость ремонта: <b>{formatMoney(issuedFinalPrice)}</b> · Гарантия:{' '}
              <b>{watchedWarranty} дн.</b>
            </Text>
          </Paper>

          <Stack gap="xs">
            <Button
              color="indigo"
              fullWidth
              leftSection={<Printer size={16} />}
              loading={printingWarranty}
              onClick={() => void handlePrintWarranty()}
              data-autofocus
            >
              Печать гарантийного талона (А4)
            </Button>
            <Button variant="default" fullWidth onClick={onClose}>
              Закрыть
            </Button>
          </Stack>
        </Stack>
      ) : (
        <form onSubmit={handleSubmit(onValid)} noValidate className="crm-modal-form">
          <Stack gap="md" className="crm-modal-body">
            {shiftMissing && (
              <Alert color="red" variant="light" py="xs" icon={<AlertCircle size={16} />}>
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Text size="xs" fw={600}>
                    Откройте кассовую смену на точке для приёма оплаты
                  </Text>
                  <Button size="compact-xs" color="red" onClick={onRequestOpenShift}>
                    Открыть смену
                  </Button>
                </Group>
              </Alert>
            )}

            <Controller
              control={control}
              name="finalPrice"
              render={({ field }) => (
                <MoneyInput
                  size="sm"
                  label="Итоговая стоимость ремонта (₽)"
                  placeholder="0"
                  value={field.value}
                  data-testid="complete-repair-final-price"
                  onChange={(safeVal) => {
                    field.onChange(safeVal);
                    const computedDisc = fromKopeks(
                      Math.max(0, toKopeks(baseTotal) - toKopeks(safeVal)),
                    );
                    setValue('discount', computedDisc, { shouldValidate: false });
                  }}
                  error={errors.finalPrice?.message}
                />
              )}
            />

            <SimpleGrid cols={2} spacing="xs">
              <Controller
                control={control}
                name="discount"
                render={({ field }) => (
                  <MoneyInput
                    size="xs"
                    label="Скидка от сметы (₽)"
                    placeholder="0"
                    disabled={!allowDiscount || baseTotal <= 0}
                    description={!allowDiscount ? 'Доступно управляющему' : undefined}
                    max={baseTotal}
                    value={field.value}
                    onChange={(safeVal) => {
                      field.onChange(safeVal);
                      const nextFinal = fromKopeks(
                        Math.max(0, toKopeks(baseTotal) - toKopeks(safeVal)),
                      );
                      setValue('finalPrice', nextFinal, { shouldValidate: true });
                    }}
                    error={errors.discount?.message}
                  />
                )}
              />

              <Controller
                control={control}
                name="warrantyDays"
                render={({ field }) => (
                  <SafeNumberInput
                    size="xs"
                    label="Гарантия на ремонт (дней)"
                    allowDecimal={false}
                    min={0}
                    max={1095}
                    value={field.value}
                    onChange={(safeVal) => field.onChange(safeVal)}
                  />
                )}
              />
            </SimpleGrid>

            <Box>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
                {refundKopeks > 0 ? 'Способ возврата переплаты' : 'Способ оплаты'}
              </Text>
              <Controller
                control={control}
                name="paymentMode"
                render={({ field }) => (
                  <SegmentedControl
                    fullWidth
                    size="xs"
                    color="blue"
                    value={field.value}
                    onChange={(val) => {
                      const mode = val as RepairPaymentMode;
                      field.onChange(mode);
                      if (mode === 'split' && splitSumKopeks === 0 && dueRub > 0) {
                        setValue('splitCard', dueRub, { shouldValidate: true });
                      }
                    }}
                    data={
                      refundKopeks > 0
                        ? [
                            { label: 'Наличные', value: 'cash' },
                            { label: 'Карта', value: 'card' },
                            { label: 'СБП', value: 'sbp' },
                          ]
                        : [
                            { label: 'Наличные', value: 'cash' },
                            { label: 'Карта', value: 'card' },
                            { label: 'СБП', value: 'sbp' },
                            { label: 'Сплит', value: 'split' },
                          ]
                    }
                  />
                )}
              />
            </Box>

            {watchedMode === 'cash' && dueKopeks > 0 && (
              <Group grow align="flex-start" gap="xs">
                <Controller
                  control={control}
                  name="cashReceived"
                  render={({ field }) => (
                    <SafeNumberInput
                      size="xs"
                      label="Получено наличными (₽)"
                      placeholder={String(dueRub)}
                      thousandSeparator=" "
                      min={0}
                      hideControls
                      value={field.value}
                      onChange={(safeVal) => field.onChange(safeVal === 0 ? '' : safeVal)}
                      error={errors.cashReceived?.message}
                    />
                  )}
                />
                <Box pt={20}>
                  <Paper
                    p={7}
                    style={{
                      backgroundColor: changeKopeks > 0 ? '#ECFDF5' : '#F8FAFC',
                    }}
                  >
                    <Text size="10px" c="dimmed">
                      Сдача клиенту
                    </Text>
                    <Text
                      size="sm"
                      fw={700}
                      c={changeKopeks > 0 ? 'teal.7' : 'dark'}
                      className="tabular-nums"
                    >
                      {formatMoney(fromKopeks(changeKopeks))}
                    </Text>
                  </Paper>
                </Box>
              </Group>
            )}

            {watchedMode === 'split' && dueKopeks > 0 && (
              <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                <Stack gap={6}>
                  <SimpleGrid cols={{ base: 1, xs: 3 }} spacing={6}>
                    <Controller
                      control={control}
                      name="splitCash"
                      render={({ field }) => (
                        <MoneyInput
                          size="xs"
                          label="Наличные"
                          value={field.value}
                          onChange={(v) => field.onChange(v)}
                        />
                      )}
                    />
                    <Controller
                      control={control}
                      name="splitCard"
                      render={({ field }) => (
                        <MoneyInput
                          size="xs"
                          label="Карта"
                          value={field.value}
                          onChange={(v) => field.onChange(v)}
                        />
                      )}
                    />
                    <Controller
                      control={control}
                      name="splitSbp"
                      render={({ field }) => (
                        <MoneyInput
                          size="xs"
                          label="СБП"
                          value={field.value}
                          onChange={(v) => field.onChange(v)}
                        />
                      )}
                    />
                  </SimpleGrid>

                  <Group justify="space-between">
                    <Text size="11px" c="dimmed">
                      Распределено: {formatMoney(fromKopeks(splitSumKopeks))}
                    </Text>
                    {splitDiffKopeks === 0 ? (
                      <Badge size="xs" color="teal" variant="light">
                        Сумма совпадает
                      </Badge>
                    ) : (
                      <Text size="11px" fw={600} c="red" className="tabular-nums">
                        {splitDiffKopeks > 0
                          ? `Осталось: ${formatMoney(fromKopeks(splitDiffKopeks))}`
                          : `Переплата: ${formatMoney(fromKopeks(Math.abs(splitDiffKopeks)))}`}
                      </Text>
                    )}
                  </Group>
                </Stack>
              </Paper>
            )}
          </Stack>

          <Box className="crm-sticky-modal-footer">
            <Stack gap="xs">
              <Group justify="space-between" align="baseline">
                <Text size="sm" fw={700}>
                  {refundKopeks > 0 ? 'К возврату клиенту' : 'К оплате при выдаче'}
                </Text>
                <Text
                  size="xl"
                  fw={800}
                  c={refundKopeks > 0 ? 'orange.7' : 'teal.7'}
                  className="tabular-nums"
                >
                  {formatMoney(refundKopeks > 0 ? refundRub : dueRub)}
                </Text>
              </Group>

              <Group justify="flex-end" grow={isMobile} gap="xs">
                <Button variant="default" className="crm-touch-btn" onClick={onClose}>
                  Отмена
                </Button>
                <Button
                  type="submit"
                  color="teal"
                  className="crm-touch-btn"
                  loading={completeMutation.isPending}
                  disabled={watchedMode === 'split' && dueKopeks > 0 && splitDiffKopeks !== 0}
                >
                  Подтвердить выдачу
                </Button>
              </Group>
            </Stack>
          </Box>
        </form>
      )}
    </SafeModal>
  );
}
