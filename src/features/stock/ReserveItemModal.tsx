import { useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Group,
  Modal,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { z } from 'zod';
import { Bookmark, Clock } from 'lucide-react';
import { useSetStockUnitStatus } from '../../api/stock';
import type { StaffProfile, StockRow } from '../../api/types';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney } from '../../utils/format';
import {
  computeReservationExpiryIso,
  formatReserveUntilBadge,
  saveStockReservation,
  type ReserveDurationPreset,
} from '../../services/stock/stockReservations';

export const ReserveItemFormSchema = z.object({
  customerName: z.string().trim().min(1, 'Укажите имя клиента для резерва'),
  customerPhone: z.string().optional().default(''),
  duration: z.enum(['2h', 'eod', '24h', '3d']).default('eod'),
  comment: z.string().optional().default(''),
});

const DURATION_CHIPS: Array<{ value: ReserveDurationPreset; label: string }> = [
  { value: '2h', label: 'На 2 часа' },
  { value: 'eod', label: 'До конца дня' },
  { value: '24h', label: 'На 24 часа' },
  { value: '3d', label: 'На 3 дня' },
];

export interface ReserveItemModalProps {
  row: StockRow | null;
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  onReserved?: () => void;
}

export function ReserveItemModal({
  row,
  opened,
  onClose,
  staff,
  onReserved,
}: ReserveItemModalProps) {
  const { isMobile } = useResponsive();
  const statusMutation = useSetStockUnitStatus();

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [duration, setDuration] = useState<ReserveDurationPreset>('eod');
  const [comment, setComment] = useState('');
  const [submitAttempted, setSubmitAttempted] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setCustomerName('');
    setCustomerPhone('');
    setDuration('eod');
    setComment('');
    setSubmitAttempted(false);
  }, [opened, row?.rowId]);

  const previewExpiry = computeReservationExpiryIso(duration);
  const previewLabel = formatReserveUntilBadge(previewExpiry);
  const nameError =
    submitAttempted && !customerName.trim() ? 'Укажите имя клиента для резерва' : undefined;

  const handleReserve = async () => {
    setSubmitAttempted(true);
    if (!row) return;
    const cleanName = customerName.trim();
    if (!cleanName) {
      notifications.show({
        color: 'red',
        title: 'Укажите имя клиента',
        message: 'Для постановки товара в резерв необходимо имя клиента.',
      });
      return;
    }

    const expiresAt = computeReservationExpiryIso(duration);
    const label = formatReserveUntilBadge(expiresAt);

    // 1. Мгновенно сохраняем метаданные резерва в crm_stock_reservations_v1 (синхронизируется в JSON-бэкапе)
    saveStockReservation({
      rowId: row.rowId,
      unitId: row.unitId,
      productId: row.productId,
      imei: row.imei || row.serialNo || undefined,
      model: row.model,
      customerName: cleanName,
      customerPhone: customerPhone.trim(),
      reservedAt: new Date().toISOString(),
      expiresAt,
      durationPreset: duration,
      comment: comment.trim(),
      staffName: staff.fullName,
    });

    // 2. Для серийных экземпляров обновляем статус в БД (units.status = 'reserved')
    if (row.isSerialized && row.unitId) {
      const reserveNote = `${label}: ${cleanName}${customerPhone.trim() ? ` (${customerPhone.trim()})` : ''}${comment.trim() ? ` — ${comment.trim()}` : ''}`;
      try {
        await statusMutation.mutateAsync({
          unitId: row.unitId,
          status: 'reserved',
          note: reserveNote,
        });
      } catch {
        // Клиентский резерв уже зафиксирован, даже если БД в офлайне
      }
    }

    notifications.show({
      color: 'yellow',
      title: 'Товар поставлен в резерв',
      message: `«${row.model}» — ${label} под клиента ${cleanName}.`,
    });
    onReserved?.();
    onClose();
  };

  return (
    <Modal
      closeOnClickOutside={false}
      opened={opened && Boolean(row)}
      onClose={onClose}
      fullScreen={isMobile}
      size="md"
      radius="md"
      title={
        <Group gap="xs" align="center">
          <Bookmark size={18} color="#D97706" />
          <Text fw={700} size="md">
            Быстрый резерв под клиента
          </Text>
        </Group>
      }
      styles={{
        body: { paddingBottom: 12 },
      }}
    >
      {row && (
        <Box className="crm-modal-form">
          <Stack gap="md" className="crm-modal-body">
            <Paper
              p="sm"
              radius="md"
              withBorder
              style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
            >
              <Group justify="space-between" align="flex-start" gap="xs" wrap="wrap">
                <Box style={{ minWidth: 0, flex: 1 }}>
                  <Text size="sm" fw={700} lineClamp={2}>
                    {row.model}
                  </Text>
                  {(row.imei || row.serialNo) && (
                    <Text size="xs" c="dimmed" className="mono-imei" mt={2}>
                      IMEI / S/N: {row.imei || row.serialNo}
                    </Text>
                  )}
                </Box>
                <Badge size="md" variant="light" color="blue" className="tabular-nums">
                  {formatMoney(row.price)}
                </Badge>
              </Group>
            </Paper>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="Имя клиента"
                required
                size={isMobile ? 'md' : 'sm'}
                placeholder="Например: Алексей"
                value={customerName}
                onChange={(e) => setCustomerName(e.currentTarget.value)}
                error={nameError}
              />
              <TextInput
                label="Телефон"
                size={isMobile ? 'md' : 'sm'}
                placeholder="+7 (999) 000-00-00"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.currentTarget.value)}
              />
            </SimpleGrid>

            <Box>
              <Group justify="space-between" align="center" mb={6}>
                <Text size="xs" fw={600}>
                  Срок резерва
                </Text>
                <Badge
                  size="sm"
                  color="yellow"
                  variant="light"
                  leftSection={<Clock size={11} />}
                >
                  {previewLabel}
                </Badge>
              </Group>
              <Group gap={6} wrap="wrap">
                {DURATION_CHIPS.map((chip) => {
                  const active = duration === chip.value;
                  return (
                    <Button
                      key={chip.value}
                      type="button"
                      size="compact-sm"
                      radius="xl"
                      color={active ? 'yellow' : 'gray'}
                      variant={active ? 'filled' : 'default'}
                      onClick={() => setDuration(chip.value)}
                    >
                      {chip.label}
                    </Button>
                  );
                })}
              </Group>
            </Box>

            <Textarea
              label="Комментарий"
              size={isMobile ? 'md' : 'sm'}
              minRows={2}
              autosize
              placeholder="Клиент заедет после 18:00, попросил отложить в чехле..."
              value={comment}
              onChange={(e) => setComment(e.currentTarget.value)}
            />
          </Stack>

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
                type="button"
                color="yellow"
                c="dark"
                size={isMobile ? 'md' : 'sm'}
                leftSection={<Bookmark size={15} />}
                loading={statusMutation.isPending}
                onClick={() => void handleReserve()}
              >
                Поставить в резерв
              </Button>
            </Group>
          </Box>
        </Box>
      )}
    </Modal>
  );
}
