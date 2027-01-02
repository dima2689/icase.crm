import { notifyOperationError } from '../../components/notifyOperationError';
import { useEffect, useState } from 'react';
import { Alert, Button, Group, SegmentedControl, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { AlertCircle } from 'lucide-react';
import { useShopSettings } from '../../api/pos';
import { useCancelRepairOrder } from '../../api/repairs';
import { type RepairRecord, type ShiftRecord } from '../../api/types';
import { MoneyInput, SafeModal } from '../../core/ui';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney, fromKopeks, toKopeks } from '../../utils/format';

/* ── Модалка отмены / отказа от ремонта (`repair_cancel`) ──────────────────── */

interface CancelRepairModalProps {
  opened: boolean;
  onClose: () => void;
  repair: RepairRecord;
  alreadyPaid: number;
  currentShift: ShiftRecord | null;
  onRequestOpenShift: () => void;
}

export function CancelRepairModal({
  opened,
  onClose,
  repair,
  alreadyPaid,
  currentShift,
  onRequestOpenShift,
}: CancelRepairModalProps) {
  const { isMobile } = useResponsive();
  const settingsQuery = useShopSettings();
  const requireShift = settingsQuery.data?.requireShift ?? true;
  const cancelMutation = useCancelRepairOrder();

  const [reason, setReason] = useState('Отказ клиента от ремонта');
  const [diagFee, setDiagFee] = useState<number>(0);
  const [method, setMethod] = useState<'cash' | 'card' | 'sbp'>('cash');

  useEffect(() => {
    if (opened) {
      setReason('Отказ клиента от ремонта');
      setDiagFee(0);
      setMethod('cash');
    }
  }, [opened, repair.id]);

  const netCashDiffK = toKopeks(alreadyPaid) - toKopeks(diagFee);
  const hasCashMovement = netCashDiffK !== 0;
  const shiftMissing = (requireShift || method === 'cash') && hasCashMovement && !currentShift;

  const handleConfirmCancel = async () => {
    if (!reason.trim()) {
      notifications.show({
        color: 'orange',
        title: 'Укажите причину отмены',
        message: 'Введите причину отказа для истории заказа',
      });
      return;
    }
    if (shiftMissing) {
      notifications.show({
        color: 'red',
        title: 'Кассовая смена закрыта',
        message: 'Откройте смену на точке для проведения возврата аванса или оплаты диагностики',
      });
      onRequestOpenShift();
      return;
    }

    try {
      await cancelMutation.mutateAsync({
        repairId: repair.id,
        reason: reason.trim(),
        diagnosticFee: diagFee,
        method,
      });
      notifications.show({
        color: 'blue',
        title: `Заказ №${repair.num} отменён`,
        message: 'Статус переведён в «Отменён», установленные запчасти возвращены на склад.',
      });
      onClose();
    } catch (err) {
      notifyOperationError(err, 'Не удалось отменить ремонт', 'Проверьте кассовую смену и права доступа');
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
      title={`Отмена заказа №${repair.num}`}
    >
      <Stack gap="md">
        {shiftMissing && (
          <Alert color="red" variant="light" py="xs" icon={<AlertCircle size={16} />}>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="xs" fw={600}>
                Откройте кассовую смену для возврата предоплаты / приёма оплаты диагностики
              </Text>
              <Button size="compact-xs" color="red" onClick={onRequestOpenShift}>
                Открыть смену
              </Button>
            </Group>
          </Alert>
        )}

        <Textarea
          size="xs"
          label="Причина отмены / отказа"
          placeholder="Например: Клиент отказался после диагностики"
          minRows={2}
          withAsterisk
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />

        <MoneyInput
          size="xs"
          label="Плата за диагностику при отказе (₽, 0 — без оплаты)"
          placeholder="0"
          value={diagFee}
          onChange={(val) => setDiagFee(val)}
        />

        {hasCashMovement && (
          <Stack gap={4}>
            <Text size="xs" fw={600}>
              {netCashDiffK > 0
                ? `К возврату клиенту из предоплаты: ${formatMoney(fromKopeks(netCashDiffK))}`
                : `К доплате за диагностику: ${formatMoney(fromKopeks(Math.abs(netCashDiffK)))}`}
            </Text>
            <SegmentedControl
              fullWidth
              size="xs"
              value={method}
              onChange={(v) => setMethod(v as 'cash' | 'card' | 'sbp')}
              data={[
                { label: 'Наличные', value: 'cash' },
                { label: 'Карта', value: 'card' },
                { label: 'СБП', value: 'sbp' },
              ]}
            />
          </Stack>
        )}

        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            Назад
          </Button>
          <Button
            color="red"
            loading={cancelMutation.isPending}
            data-testid="confirm-cancel-repair-btn"
            onClick={() => void handleConfirmCancel()}
          >
            Подтвердить отмену заказа
          </Button>
        </Group>
      </Stack>
    </SafeModal>
  );
}
