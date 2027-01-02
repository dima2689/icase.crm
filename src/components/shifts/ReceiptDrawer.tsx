import { recordStaffAudit } from '../../core/telemetry';
import { useShiftCashOutSummary } from '../../services/cashOutService';
import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Chip,
  CopyButton,
  Drawer,
  Group,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useResponsive } from '../../hooks/useResponsive';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Copy,
  FileText,
  Printer,
  RotateCcw,
} from 'lucide-react';
import { computeExactRefundAmount, useRefundReceipt } from '../../api/shifts';
import { notifyTelegramRefund } from '../../services/telegramBotService';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import {
  type CreatedSaleReceipt,
  type ReceiptRecord,
  type ShiftRecord,
  type StaffProfile,
} from '../../api/types';
import {
  receiptToThermalPrintData,
  receiptToWarrantyPrintData,
} from '../../services/printing/presets';
import {
  printByTemplateType,
  printSalesReceipt80mm,
} from '../../services/printing/printEngine';
import { formatDateTime, formatMoney, generateUuid } from '../../utils/format';
import {
  createRefundSchema,
  type RefundFormValues,
  type RefundPayMethod,
} from '../../validators/shift.schema';

const PAY_METHOD_LABELS: Record<string, string> = {
  cash: 'Наличные',
  card: 'Карта',
  sbp: 'СБП',
  transfer: 'Перевод',
  split: 'Сплит',
};

const REFUND_REASON_PRESETS = [
  'Отказ покупателя (14 дней)',
  'Обнаружен заводской дефект',
  'Ошибка кассира в чеке',
  'Обмен на другую модель',
] as const;

const STATUS_BADGE_MAP: Record<ReceiptRecord['status'], { label: string; color: string }> = {
  done: { label: 'Оплачен', color: 'teal' },
  partial: { label: 'Частичный возврат', color: 'orange' },
  returned: { label: 'Возврат', color: 'red' },
};

function mapReceiptToCreatedSaleReceipt(receipt: ReceiptRecord): CreatedSaleReceipt {
  return {
    saleId: receipt.id,
    saleNum: receipt.num,
    createdAt: receipt.createdAt,
    storeName: receipt.pointName,
    storeAddress: '',
    cashierName: receipt.cashierName,
    customerName: receipt.customerName,
    customerPhone: receipt.customerPhone,
    items: receipt.items.map((it) => ({
      kind: it.kind === 'service' ? 'service' : 'product',
      isCustom: !it.productId,
      customKind: !it.productId ? (it.kind === 'goods' ? 'goods' : 'service') : undefined,
      productId: it.productId,
      unitId: it.unitId,
      name: it.name,
      imei: it.serial,
      qty: it.qty,
      price: it.price,
      discount: it.lineDiscount,
      condition: it.condition,
      batteryHealth: it.batteryHealth,
      warrantyMonths: it.warrantyMonths,
    })),
    payments: receipt.payments.map((p) => ({
      method: (p.method === 'card' || p.method === 'sbp' || p.method === 'transfer'
        ? p.method
        : 'cash') as 'cash' | 'card' | 'sbp' | 'transfer',
      amount: p.amount,
    })),
    tradeIn:
      receipt.tradeInAmount > 0 || receipt.tradeInDevice
        ? {
            enabled: true,
            device: receipt.tradeInDevice,
            imei: receipt.tradeInImei,
            amount: receipt.tradeInAmount,
          }
        : null,
    subtotal: receipt.subtotal,
    lineDiscountTotal: receipt.items.reduce((acc, i) => acc + i.lineDiscount, 0),
    total: receipt.total,
    cashReceived: null,
    changeAmount: 0,
  };
}

interface ReceiptDrawerProps {
  receipt: ReceiptRecord | null;
  onClose: () => void;
  staff: StaffProfile;
  currentShift: ShiftRecord | null;
}

export function ReceiptDrawer({
  receipt,
  onClose,
  staff,
  currentShift,
}: ReceiptDrawerProps) {
  const { isMobile } = useResponsive();
  const { online } = useCrmNetworkStatus();
  const [printingDoc, setPrintingDoc] = useState(false);
  const [printingReceipt, setPrintingReceipt] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);

  const hasTradeIn = Boolean(
    receipt && (receipt.tradeInAmount > 0 || receipt.tradeInDevice.length > 0),
  );
  const hasRemainingItems = Boolean(receipt?.items.some((it) => it.remainingQty > 0));
  const isRefundable = Boolean(receipt && receipt.status !== 'returned' && hasRemainingItems);
  const perms = usePermissions(staff);
  const roleAllowsRefund = perms.canRefundSpecificReceipt(hasTradeIn);

  const handleReprintDocument = async () => {
    if (!receipt) return;
    setPrintingDoc(true);
    try {
      const mapped = mapReceiptToCreatedSaleReceipt(receipt);
      await printByTemplateType('document', [receiptToWarrantyPrintData(mapped)]);
    } catch {
      // уведомление уже показано printDocuments
    } finally {
      setPrintingDoc(false);
    }
  };

  const handlePrintThermalReceipt = async () => {
    if (!receipt) return;
    setPrintingReceipt(true);
    try {
      const mapped = mapReceiptToCreatedSaleReceipt(receipt);
      await printSalesReceipt80mm([receiptToThermalPrintData(mapped)]);
    } catch {
      // уведомление уже показано printDocuments
    } finally {
      setPrintingReceipt(false);
    }
  };

  const statusMeta = receipt ? STATUS_BADGE_MAP[receipt.status] : STATUS_BADGE_MAP.done;

  return (
    <>
      <Drawer
        opened={Boolean(receipt)}
        onClose={onClose}
        position="right"
        size={isMobile ? '100%' : 'lg'}
        title={
          receipt ? (
            <Group gap="xs" wrap="nowrap">
              <Text fw={700} size="md" className="tabular-nums">
                Чек №{receipt.num}
              </Text>
              <Badge size="sm" variant="light" color={statusMeta.color}>
                {statusMeta.label}
              </Badge>
            </Group>
          ) : null
        }
        styles={{
          body: {
            display: 'flex',
            flexDirection: 'column',
            height: 'calc(100% - 60px)',
            padding: '0 16px 16px',
            overflow: 'hidden',
          },
        }}
      >
        {receipt && (
          <>
            <ScrollArea style={{ flex: 1, minHeight: 0 }} offsetScrollbars pr={4}>
              <Stack gap="sm" py="xs">
                <Paper p="sm" style={{ backgroundColor: '#F8FAFC' }}>
                  <Group justify="space-between" align="flex-start">
                    <Box>
                      <Text size="xs" c="dimmed">
                        {formatDateTime(receipt.createdAt)} · {receipt.pointName}
                      </Text>
                      <Text size="xs" c="dimmed" mt={2}>
                        Кассир: <b>{receipt.cashierName}</b>
                      </Text>
                      {(receipt.customerName || receipt.customerPhone) && (
                        <Text size="xs" mt={4}>
                          Клиент: <b>{receipt.customerName || 'Покупатель'}</b>
                          {receipt.customerPhone ? ` (${receipt.customerPhone})` : ''}
                        </Text>
                      )}
                    </Box>

                    <Box ta="right">
                      <Text size="11px" c="dimmed">
                        Итого по чеку
                      </Text>
                      <Text size="lg" fw={800} c="blue.7" className="tabular-nums">
                        {formatMoney(receipt.total)}
                      </Text>
                    </Box>
                  </Group>
                </Paper>

                {/* Состав чека */}
                <Stack gap={6}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Позиции чека ({receipt.items.length})
                  </Text>

                  {receipt.items.map((item) => (
                    <Paper key={item.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                      <Stack gap={4}>
                        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                          <Box style={{ minWidth: 0, flex: 1 }}>
                            <Group gap={6} wrap="wrap" align="center">
                              <Text size="xs" fw={600}>
                                {item.name}
                              </Text>
                              {!item.productId && (
                                <Badge
                                  size="xs"
                                  variant="light"
                                  color={item.kind === 'goods' ? 'indigo' : 'grape'}
                                >
                                  {item.kind === 'goods' ? 'Свой товар' : 'Услуга'}
                                </Badge>
                              )}
                              {item.returnedQty > 0 && (
                                <Badge size="xs" variant="light" color="red">
                                  Возвращено: {item.returnedQty} из {item.qty}
                                </Badge>
                              )}
                            </Group>

                            {item.serial && (
                              <Group gap={4} mt={2} align="center">
                                <Text size="11px" c="dimmed" className="mono-imei">
                                  IMEI / S/N: {item.serial}
                                </Text>
                                <CopyButton value={item.serial} timeout={1500}>
                                  {({ copied, copy }) => (
                                    <Tooltip label={copied ? 'Скопировано' : 'Копировать код'}>
                                      <ActionIcon
                                        size="xs"
                                        variant="subtle"
                                        color={copied ? 'teal' : 'gray'}
                                        onClick={copy}
                                        aria-label="Скопировать IMEI"
                                      >
                                        {copied ? <Check size={12} /> : <Copy size={12} />}
                                      </ActionIcon>
                                    </Tooltip>
                                  )}
                                </CopyButton>
                              </Group>
                            )}
                          </Box>

                          <Box ta="right" style={{ flexShrink: 0 }}>
                            <Text size="xs" fw={700} className="tabular-nums">
                              {formatMoney(item.netTotal)}
                            </Text>
                            <Text size="10px" c="dimmed" className="tabular-nums">
                              {item.qty} × {formatMoney(item.price)}
                              {item.lineDiscount > 0 ? ` (−${formatMoney(item.lineDiscount)})` : ''}
                            </Text>
                          </Box>
                        </Group>
                      </Stack>
                    </Paper>
                  ))}
                </Stack>

                {/* Блок Trade-In */}
                {(receipt.tradeInAmount > 0 || receipt.tradeInDevice) && (
                  <Paper p="xs" style={{ backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }}>
                    <Group justify="space-between" align="center">
                      <Group gap={6}>
                        <ArrowRightLeft size={14} color="#0D9488" />
                        <Box>
                          <Text size="xs" fw={600}>
                            Trade-In: {receipt.tradeInDevice || 'Устройство'}
                          </Text>
                          {receipt.tradeInImei && (
                            <Text size="11px" c="dimmed" className="mono-imei">
                              IMEI: {receipt.tradeInImei}
                            </Text>
                          )}
                        </Box>
                      </Group>
                      <Text size="xs" fw={700} c="teal.7" className="tabular-nums">
                        −{formatMoney(receipt.tradeInAmount)}
                      </Text>
                    </Group>
                  </Paper>
                )}

                {/* Разбивка оплаты */}
                <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                  <Stack gap={4}>
                    <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                      Оплата
                    </Text>
                    {receipt.payments.length === 0 ? (
                      <Text size="xs" c="dimmed">
                        Без денежной доплаты (покрыто зачётом)
                      </Text>
                    ) : (
                      receipt.payments.map((p, idx) => (
                        <Group key={`${p.method}-${idx}`} justify="space-between">
                          <Text size="xs">{PAY_METHOD_LABELS[p.method] ?? p.method}</Text>
                          <Text size="xs" fw={600} className="tabular-nums">
                            {formatMoney(p.amount)}
                          </Text>
                        </Group>
                      ))
                    )}
                  </Stack>
                </Paper>

                {/* Ранее проведённые возвраты */}
                {receipt.returns.length > 0 && (
                  <Paper p="xs" style={{ backgroundColor: '#FEF2F2', borderColor: '#FECACA' }}>
                    <Stack gap={6}>
                      <Text size="xs" fw={700} c="red.8" tt="uppercase">
                        Оформленные возвраты ({formatMoney(receipt.returnedAmountTotal)})
                      </Text>
                      {receipt.returns.map((ret) => (
                        <Group key={ret.id} justify="space-between" align="flex-start">
                          <Box style={{ minWidth: 0, flex: 1 }}>
                            <Text size="xs" fw={600}>
                              {ret.num || 'Возврат'} · {formatDateTime(ret.createdAt)}
                            </Text>
                            <Text size="11px" c="dimmed">
                              {ret.reason}
                              {ret.isDefect ? ' · Списано в брак' : ''}
                            </Text>
                          </Box>
                          <Text size="xs" fw={700} c="red.7" className="tabular-nums">
                            −{formatMoney(ret.amount)}
                          </Text>
                        </Group>
                      ))}
                    </Stack>
                  </Paper>
                )}
              </Stack>
            </ScrollArea>

            {/* Закреплённые действия внизу шторки */}
            <Box pt="xs" style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}>
              <Stack gap="xs">
                <Group grow gap="xs">
                  <Button
                    variant="light"
                    color="indigo"
                    leftSection={<FileText size={15} />}
                    loading={printingDoc}
                    onClick={() => void handleReprintDocument()}
                  >
                    Повторная печать
                  </Button>
                  <Button
                    variant="default"
                    leftSection={<Printer size={15} />}
                    loading={printingReceipt}
                    onClick={() => void handlePrintThermalReceipt()}
                  >
                    Чек (80 мм)
                  </Button>
                </Group>

                <RequirePermission permission="canRefundReceipt">
                  {isRefundable && (
                    <Tooltip
                      disabled={online && roleAllowsRefund}
                      label={
                        !online
                          ? 'Нет подключения к интернету'
                          : 'Возврат чека с зачётом Trade-In оформляет управляющий или владелец'
                      }
                      withArrow
                    >
                      <Box component="span" style={{ display: 'block', width: '100%' }}>
                        <Button
                          color="red"
                          variant="outline"
                          fullWidth
                          className="crm-touch-btn"
                          disabled={!online || !roleAllowsRefund}
                          leftSection={<RotateCcw size={15} />}
                          onClick={() => setRefundOpen(true)}
                        >
                          Оформить возврат
                        </Button>
                      </Box>
                    </Tooltip>
                  )}
                </RequirePermission>
              </Stack>
            </Box>
          </>
        )}
      </Drawer>

      {/* Скрытый термочек для fallback-печати через window.print() */}
      {receipt && (
        <div className="printable-receipt" aria-hidden="true">
          <div style={{ maxWidth: 320, margin: '0 auto' }}>
            <div style={{ fontWeight: 700, fontSize: 15, textAlign: 'center' }}>
              iCase · {receipt.pointName}
            </div>
            <div>
              Копия чека №{receipt.num} от {formatDateTime(receipt.createdAt)}
            </div>
            <div>Кассир: {receipt.cashierName}</div>
            <hr />
            {receipt.items.map((it) => (
              <div key={it.id} style={{ marginBottom: 4 }}>
                <div>{it.name}</div>
                {it.serial && <div>IMEI/SN: {it.serial}</div>}
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>
                    {it.qty} × {formatMoney(it.price)}
                  </span>
                  <b>{formatMoney(it.netTotal)}</b>
                </div>
              </div>
            ))}
            <hr />
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              ИТОГО: {formatMoney(receipt.total)}
            </div>
          </div>
        </div>
      )}

      {receipt && (
        <RefundReceiptModal
          opened={refundOpen}
          onClose={() => setRefundOpen(false)}
          onRefundSuccess={() => {
            setRefundOpen(false);
            onClose();
          }}
          receipt={receipt}
          currentShift={currentShift}
          staff={staff}
        />
      )}
    </>
  );
}

/* ── Модалка подтверждения и оформления возврата чека ─────────────────────── */

interface RefundReceiptModalProps {
  opened: boolean;
  onClose: () => void;
  onRefundSuccess: () => void;
  receipt: ReceiptRecord;
  currentShift: ShiftRecord | null;
  staff?: StaffProfile | null;
}

export function RefundReceiptModal({
  opened,
  onClose,
  onRefundSuccess,
  receipt,
  currentShift,
  staff = null,
}: RefundReceiptModalProps) {
  const { isMobile } = useResponsive();
  const requestIdRef = useRef<string>(generateUuid());
  const { online } = useCrmNetworkStatus();
  const refundMutation = useRefundReceipt();

  const hasTradeIn = receipt.tradeInAmount > 0 || receipt.tradeInDevice.length > 0;
  const schema = useMemo(() => createRefundSchema({ hasTradeIn }), [hasTradeIn]);

  const defaultMethod: RefundPayMethod = useMemo(() => {
    const first = receipt.payments[0]?.method;
    if (first === 'card' || first === 'sbp' || first === 'transfer') return first;
    return 'cash';
  }, [receipt.payments]);

  const buildDefaultQuantities = () => {
    const map: Record<string, number> = {};
    for (const it of receipt.items) {
      if (it.remainingQty > 0) {
        map[String(it.id)] = it.remainingQty;
      }
    }
    return map;
  };

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<RefundFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      reason: '',
      method: defaultMethod,
      isDefect: false,
      note: '',
      quantities: buildDefaultQuantities(),
    },
  });

  useEffect(() => {
    if (opened) {
      requestIdRef.current = generateUuid();
      reset({
        reason: '',
        method: defaultMethod,
        isDefect: false,
        note: '',
        quantities: buildDefaultQuantities(),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, receipt.id, defaultMethod]);

  const watchedQuantities = watch('quantities');
  const watchedMethod = watch('method');
  const watchedReason = watch('reason');

  const computedAmount = useMemo(
    () => computeExactRefundAmount(receipt, watchedQuantities ?? {}),
    [receipt, watchedQuantities],
  );

  const { summary: liveDrawerSummary } = useShiftCashOutSummary(currentShift, receipt.pointId);
  const expectedDrawerCash = currentShift ? liveDrawerSummary.currentCashInDrawer : 0;

  const cashShortageWarning =
    watchedMethod === 'cash' && (!currentShift || computedAmount > expectedDrawerCash);

  const onValid = async (values: RefundFormValues) => {
    if (refundMutation.isPending || !receipt.pointId) return;

    const itemsPayload = receipt.items
      .map((it) => {
        const q = Math.max(
          0,
          Math.min(it.remainingQty, Math.trunc(Number(values.quantities[String(it.id)] ?? 0))),
        );
        return { sale_item_id: it.id, qty: q };
      })
      .filter((x) => x.qty > 0);

    if (itemsPayload.length === 0) return;

    const exactAmount = computeExactRefundAmount(receipt, values.quantities);

    try {
      await refundMutation.mutateAsync({
        requestId: requestIdRef.current,
        pointId: receipt.pointId,
        shiftId: currentShift?.id ?? null,
        saleId: receipt.id,
        warehouseId: receipt.warehouseId,
        items: itemsPayload,
        amount: exactAmount,
        method: values.method,
        reason: values.reason,
        isDefect: values.isDefect,
        note: values.note,
      });

      notifications.show({
        color: 'teal',
        title: `Возврат по чеку №${receipt.num} оформлен`,
        message: `Сумма возврата: ${formatMoney(exactAmount)}. Остатки склада и кассы обновлены.`,
      });

      const methodLabels: Record<string, string> = {
        cash: 'Наличные',
        card: 'Карта',
        sbp: 'СБП',
        transfer: 'Перевод',
      };
      const returnedItems = itemsPayload.map((entry) => {
        const matched = receipt.items.find((ri) => ri.id === entry.sale_item_id);
        return {
          name: matched?.name || `Позиция #${entry.sale_item_id}`,
          qty: entry.qty,
          serial: matched?.serial || undefined,
        };
      });
      notifyTelegramRefund({
        storeName: receipt.pointName,
        cashierName: staff?.fullName || receipt.cashierName || 'Сотрудник',
        receiptNum: receipt.num,
        refundAmount: exactAmount,
        refundMethodLabel: methodLabels[values.method] || values.method,
        reason: [values.reason.trim(), values.note.trim()].filter(Boolean).join(' · '),
        isDefect: values.isDefect,
        items: returnedItems,
      });

      recordStaffAudit({
        actorName: staff?.fullName || staff?.email || receipt.cashierName || 'Сотрудник',
        actorRole: staff?.role,
        category: 'module_config',
        summary: `Возврат по чеку №${receipt.num}: ${formatMoney(exactAmount)} (${methodLabels[values.method] || values.method}${values.isDefect ? ', брак' : ''})`,
      });
      onRefundSuccess();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка оформления возврата',
        message: err instanceof Error ? err.message : 'Не удалось провести возврат чека',
      });
    }
  };

  const refundableItems = receipt.items.filter((it) => it.remainingQty > 0);

  return (
    <Modal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="lg"
      zIndex={320}
      title={
        <Group gap="xs">
          <RotateCcw size={18} color="#E11D48" />
          <Text fw={700} size="md">
            Возврат по чеку №{receipt.num}
          </Text>
        </Group>
      }
    >
      <form onSubmit={handleSubmit(onValid)} noValidate className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          <Stack gap={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Возвращаемые позиции
            </Text>
            <ScrollArea.Autosize mah={220} offsetScrollbars>
              <Stack gap={6}>
                {refundableItems.map((item) => {
                  const key = String(item.id);
                  const curQty = Number(watchedQuantities?.[key] ?? 0);
                  const checked = curQty > 0;

                  return (
                    <Paper key={item.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                      <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                        <Checkbox
                          checked={checked}
                          onChange={(e) => {
                            setValue(
                              `quantities.${key}`,
                              e.currentTarget.checked ? item.remainingQty : 0,
                              { shouldValidate: true },
                            );
                          }}
                          label={
                            <Box>
                              <Text size="xs" fw={600}>
                                {item.name}
                              </Text>
                              {item.serial && (
                                <Text size="11px" c="dimmed" className="mono-imei">
                                  {item.serial}
                                </Text>
                              )}
                            </Box>
                          }
                        />

                        <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
                          {item.remainingQty > 1 ? (
                            <NumberInput
                              size="xs"
                              w={78}
                              min={0}
                              max={item.remainingQty}
                              allowNegative={false}
                              allowDecimal={false}
                              value={curQty}
                              onChange={(v) =>
                                setValue(
                                  `quantities.${key}`,
                                  Math.min(item.remainingQty, Math.max(0, Number(v) || 0)),
                                  { shouldValidate: true },
                                )
                              }
                            />
                          ) : (
                            <Badge size="xs" variant="light" color="gray">
                              1 шт.
                            </Badge>
                          )}

                          <Text size="xs" fw={700} miw={74} ta="right" className="tabular-nums">
                            {formatMoney(item.price)}
                          </Text>
                        </Group>
                      </Group>
                    </Paper>
                  );
                })}
              </Stack>
            </ScrollArea.Autosize>
          </Stack>

          <Stack gap={6}>
            <Text size="xs" fw={600} c="dimmed">
              Быстрый выбор причины
            </Text>
            <Group gap={6} wrap="wrap">
              {REFUND_REASON_PRESETS.map((preset) => (
                <Chip
                  key={preset}
                  size="xs"
                  variant="light"
                  color="red"
                  checked={watchedReason.trim().toLowerCase() === preset.toLowerCase()}
                  onChange={() => setValue('reason', preset, { shouldValidate: true })}
                >
                  {preset}
                </Chip>
              ))}
            </Group>

            <TextInput
              label="Причина возврата"
              placeholder="Укажите основание для возврата товара"
              withAsterisk
              {...register('reason')}
              error={errors.reason?.message}
            />
          </Stack>

          <Box>
            <Text size="sm" fw={500} mb={4}>
              Способ возврата денежных средств
            </Text>
            <Controller
              control={control}
              name="method"
              render={({ field }) => (
                <>
                  {receipt.payments.length > 1 && (
                    <Text size="11px" c="dimmed" mb={4} className="tabular-nums">
                      Исходная оплата чека:{' '}
                      {receipt.payments
                        .map((p) => `${({ cash: 'Наличные', card: 'Карта', sbp: 'СБП', transfer: 'Перевод' }[p.method] || p.method)}: ${formatMoney(p.amount)}`)
                        .join(' · ')}
                    </Text>
                  )}
                  <SegmentedControl
                    fullWidth
                    size="xs"
                    color="blue"
                    value={field.value}
                  onChange={(v) => field.onChange(v as RefundPayMethod)}
                  data={[
                    { label: 'Наличные', value: 'cash' },
                    { label: 'Карта', value: 'card' },
                    { label: 'СБП', value: 'sbp' },
                    { label: 'Перевод', value: 'transfer' },
                  ]}
                />
                </>
              )}
            />
          </Box>

          {cashShortageWarning && (
            <Alert
              color="orange"
              variant="light"
              py="xs"
              icon={<AlertTriangle size={16} />}
              title={!currentShift ? 'Смена закрыта' : 'Проверьте наличные в кассе'}
            >
              <Text size="xs">
                {!currentShift
                  ? 'Для возврата наличными должна быть открыта кассовая смена на точке.'
                  : `В денежном ящике числится ${formatMoney(expectedDrawerCash)}, сумма возврата — ${formatMoney(computedAmount)}.`}
              </Text>
            </Alert>
          )}

          <Controller
            control={control}
            name="isDefect"
            render={({ field }) => (
              <Checkbox
                checked={field.value}
                onChange={(e) => field.onChange(e.currentTarget.checked)}
                label="Возврат по браку (не возвращать в продажу на витрину, списать в брак)"
              />
            )}
          />

          <TextInput
            label={
              hasTradeIn
                ? 'Решение по зачёту Trade-In (обязательно)'
                : 'Комментарий (опционально)'
            }
            withAsterisk={hasTradeIn}
            placeholder={
              hasTradeIn
                ? 'Например: Сданное устройство возвращено клиенту / компенсировано деньгами'
                : 'Дополнительная пометка к акту возврата'
            }
            {...register('note')}
            error={errors.note?.message}
          />

        </Stack>

        <Box className="crm-sticky-modal-footer">
          <Stack gap="xs">
            <Paper p="sm" style={{ backgroundColor: '#FEF2F2', borderColor: '#FECACA' }}>
              <Group justify="space-between" align="baseline">
                <Text size="sm" fw={700}>
                  Сумма к возврату клиенту
                </Text>
                <Text size="lg" fw={800} c="red.7" className="tabular-nums">
                  {formatMoney(computedAmount)}
                </Text>
              </Group>
            </Paper>

            <Group justify="flex-end" grow={isMobile} gap="xs">
              <Button variant="default" className="crm-touch-btn" onClick={onClose}>
                Отмена
              </Button>
              <Tooltip disabled={online} label="Нет подключения к интернету" withArrow>
                <Box
                  component="span"
                  style={{ display: 'inline-flex', flex: isMobile ? 1 : undefined }}
                >
                  <Button
                    type="submit"
                    color="red"
                    fullWidth={isMobile}
                    className="crm-touch-btn"
                    loading={refundMutation.isPending}
                    disabled={
                      !online ||
                      (watchedMethod === 'cash' && !currentShift) ||
                      (computedAmount <= 0 && refundableItems.every((i) => i.price > 0))
                    }
                  >
                    Подтвердить возврат
                  </Button>
                </Box>
              </Tooltip>
            </Group>
          </Stack>
        </Box>
      </form>
    </Modal>
  );
}
