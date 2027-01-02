import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  NumberInput,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { z } from 'zod';
import { AlertTriangle, PackageMinus, Trash2 } from 'lucide-react';
import { useWriteOffStockItems } from '../../api/stock';
import type { StaffProfile, StockRow, StorePoint } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  appendCustomFieldsToText,
  getVisibleDictionaryLabels,
  useModuleConfig,
  type CustomFieldValuesMap,
} from '../../core/config';
import {
  CreatableSelect,
  DynamicCustomFields,
  EditableChipGroup,
  SafeModal,
} from '../../core/ui';
import { useResponsive } from '../../hooks/useResponsive';
import { notifyTelegramWriteOff } from '../../services/telegramBotService';
import { recordStaffAudit } from '../../core/telemetry';
import {
  findReservationForStockRow,
  loadStockReservationsMap,
  removeStockReservation,
} from '../../services/stock/stockReservations';
import { formatMoney, generateUuid } from '../../utils/format';

export const WRITE_OFF_REASONS = [
  'Брак',
  'Разбор на запчасти',
  'Утеря / Недостача',
  'Возврат поставщику',
  'Нужды магазина / Подарок',
] as const;

export const WriteOffFormSchema = z.object({
  reason: z.string().trim().min(1, 'Выберите причину списания'),
  comment: z
    .string()
    .trim()
    .min(3, 'Комментарий должен содержать минимум 3 символа')
    .max(500, 'Максимум 500 символов'),
});

export interface WriteOffModalProps {
  rows: StockRow[];
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  currentStore: StorePoint | null;
  onWrittenOff?: () => void;
}

export function WriteOffModal({
  rows,
  opened,
  onClose,
  staff,
  currentStore,
  onWrittenOff,
}: WriteOffModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const canWriteOff = perms.canWriteOffStock;
  const writeOffMutation = useWriteOffStockItems(staff);
  const { config: moduleConfig, addOption } = useModuleConfig();
  const stockCfg = moduleConfig.stock;

  const visibleReasons = useMemo(
    () => getVisibleDictionaryLabels(stockCfg.dictionaries.writeOffReasons),
    [stockCfg.dictionaries.writeOffReasons],
  );

  const eligibleRows = useMemo(
    () => rows.filter((r) => r.status === 'in_stock' && r.qty > 0),
    [rows],
  );

  const [reason, setReason] = useState<string>('');
  const [comment, setComment] = useState<string>('');
  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldValuesMap>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [confirmReservedOverride, setConfirmReservedOverride] = useState(false);
  const [requestId, setRequestId] = useState<string>(() => generateUuid());

  const reservedMatches = useMemo(() => {
    if (!opened) return [];
    const map = loadStockReservationsMap();
    return eligibleRows
      .map((row) => ({ row, reservation: findReservationForStockRow(row, map) }))
      .filter((x): x is { row: typeof eligibleRows[number]; reservation: NonNullable<typeof x.reservation> } => Boolean(x.reservation));
  }, [opened, eligibleRows]);

  useEffect(() => {
    if (!opened) return;
    setReason('');
    setConfirmReservedOverride(false);
    setComment('');
    setCustomFieldValues({});
    setSubmitAttempted(false);
    setRequestId(generateUuid());
    const initial: Record<string, number> = {};
    for (const r of eligibleRows) {
      initial[r.rowId] = 1;
    }
    setQtyMap(initial);
  }, [opened, eligibleRows]);

  const totalUnitsCount = useMemo(
    () =>
      eligibleRows.reduce(
        (acc, r) =>
          acc + (r.isSerialized ? 1 : Math.max(1, Math.min(r.qty, qtyMap[r.rowId] ?? 1))),
        0,
      ),
    [eligibleRows, qtyMap],
  );

  const totalCostLoss = useMemo(
    () =>
      eligibleRows.reduce((acc, r) => {
        const q = r.isSerialized ? 1 : Math.max(1, Math.min(r.qty, qtyMap[r.rowId] ?? 1));
        return acc + (r.cost ?? 0) * q;
      }, 0),
    [eligibleRows, qtyMap],
  );

  const validation = WriteOffFormSchema.safeParse({ reason, comment });
  const reasonError =
    submitAttempted && !reason.trim() ? 'Выберите причину списания' : undefined;
  const commentError =
    (submitAttempted || comment.length > 0) && comment.trim().length < 3
      ? 'Комментарий должен содержать минимум 3 символа'
      : undefined;

  const handleCreateWriteOffReason = (newLabel: string) => {
    addOption('stock', 'writeOffReasons', newLabel);
  };

  const handleConfirmWriteOff = async () => {
    setSubmitAttempted(true);
    if (!canWriteOff || eligibleRows.length === 0 || writeOffMutation.isPending) return;
    if (!validation.success) return;
    if (reservedMatches.length > 0 && !confirmReservedOverride) return;

    const payloadItems = eligibleRows.map((r) => ({
      row: r,
      qty: r.isSerialized ? 1 : Math.max(1, Math.min(r.qty, qtyMap[r.rowId] ?? 1)),
    }));

    const finalComment = stockCfg.toggles.showCustomFields
      ? appendCustomFieldsToText(comment.trim(), stockCfg.customFields, customFieldValues)
      : comment.trim();

    try {
      const result = await writeOffMutation.mutateAsync({
        items: payloadItems,
        reason: reason.trim(),
        comment: finalComment,
        requestId,
      });

      // Асинхронный антифрод-алерт владельцу в Telegram (fire-and-forget)
      void notifyTelegramWriteOff({
        staffName: staff.fullName,
        pointName: currentStore?.name || eligibleRows[0]?.pointName || 'Не указана',
        reason: reason.trim(),
        comment: finalComment,
        items: payloadItems.map((it) => ({
          model: it.row.model,
          code: it.row.imei || it.row.serialNo || it.row.sku || undefined,
          qty: it.qty,
          costPerUnit: it.row.cost ?? null,
        })),
        totalCostLoss: result.totalCostLoss,
        docNum: result.docNums.join(', ') || undefined,
      }).catch(() => {
        // Ошибка Telegram не блокирует списание
      });

      for (const { row } of reservedMatches) {
        removeStockReservation({
          rowId: row.rowId,
          unitId: row.unitId,
          productId: row.productId,
        });
      }
      recordStaffAudit({
        actorName: staff.fullName || staff.email,
        actorRole: perms.roleLabel,
        category: 'module_config',
        summary: `Списание со склада: ${result.writtenOffCount} шт., причина «${reason.trim()}»${result.docNums.length > 0 ? ` (${result.docNums.join(', ')})` : ''}`,
      });

      notifications.show({
        color: 'orange',
        title: 'Списание проведено',
        message: `Списано ${result.writtenOffCount} шт. Причина: «${reason}». Остатки на сайте обновляются в фоне.`,
      });
      onWrittenOff?.();
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка списания',
        message: err instanceof Error ? err.message : 'Не удалось провести акт списания',
      });
    }
  };

  if (!canWriteOff) return null;

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      radius="md"
      title={
        <Group gap="xs" align="center">
          <PackageMinus size={18} color="#DC2626" />
          <Text fw={700} size="md" c="red.7">
            Списание товара со склада
          </Text>
          <Badge color="red" variant="light" className="tabular-nums">
            {eligibleRows.length} поз.
          </Badge>
        </Group>
      }
      styles={{
        body: { paddingBottom: 12 },
      }}
    >
      <Box className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          {eligibleRows.length === 0 ? (
            <Alert color="orange" icon={<AlertTriangle size={16} />} title="Нет доступных позиций">
              Списать можно только позиции в статусе «В наличии» с остатком больше 0.
            </Alert>
          ) : (
            <>
              {reservedMatches.length > 0 && (
                <Alert
                  color="orange"
                  variant="light"
                  icon={<AlertTriangle size={16} />}
                  title={`Внимание: в списке есть товар в резерве (${reservedMatches.length} шт.)`}
                  data-testid="writeoff-reserved-warning"
                >
                  <Stack gap={6}>
                    <Text size="xs">
                      Зарезервировано под клиента:{' '}
                      {reservedMatches
                        .map(
                          ({ row, reservation }) =>
                            `${row.model} (${reservation.customerName || reservation.customerPhone || 'клиент'})`,
                        )
                        .join(', ')}
                      .
                    </Text>
                    <Checkbox
                      size="xs"
                      color="orange"
                      checked={confirmReservedOverride}
                      onChange={(e) => setConfirmReservedOverride(e.currentTarget.checked)}
                      label="Подтверждаю снятие резерва и списание этой позиции"
                    />
                  </Stack>
                </Alert>
              )}

              {/* Список списываемых позиций */}
              <Box>
                <Text size="xs" fw={600} c="dimmed" mb={6}>
                  Позиции к списанию
                </Text>
                <ScrollArea.Autosize mah={220} offsetScrollbars>
                  <Stack gap="xs">
                    {eligibleRows.map((item) => (
                      <Paper
                        key={item.rowId}
                        p="sm"
                        radius="md"
                        withBorder
                        style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                      >
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                          <Box style={{ minWidth: 0, flex: '1 1 200px' }}>
                            <Text size="sm" fw={600} lineClamp={1}>
                              {item.model}
                            </Text>
                            <Group gap={6} mt={2} wrap="wrap">
                              <Text size="xs" c="dimmed">
                                {item.warehouseName}
                              </Text>
                              {(item.imei || item.serialNo) && (
                                <Text size="xs" c="dimmed" className="mono-imei">
                                  · {item.imei || item.serialNo}
                                </Text>
                              )}
                              {item.cost != null && (
                                <Text size="xs" c="dimmed" className="tabular-nums">
                                  · Закуп: {formatMoney(item.cost)}
                                </Text>
                              )}
                            </Group>
                          </Box>

                          {item.isSerialized ? (
                            <Badge color="gray" variant="light" size="md" className="tabular-nums">
                              1 шт.
                            </Badge>
                          ) : (
                            <Group gap={6} align="center" wrap="nowrap">
                              <NumberInput
                                size="xs"
                                w={84}
                                min={1}
                                max={item.qty}
                                allowDecimal={false}
                                classNames={{ input: 'tabular-nums' }}
                                value={qtyMap[item.rowId] ?? 1}
                                onChange={(val) =>
                                  setQtyMap((prev) => ({
                                    ...prev,
                                    [item.rowId]: Math.max(
                                      1,
                                      Math.min(item.qty, Math.trunc(Number(val) || 1)),
                                    ),
                                  }))
                                }
                              />
                              <Text size="xs" c="dimmed" className="tabular-nums">
                                из {item.qty}
                              </Text>
                            </Group>
                          )}
                        </Group>
                      </Paper>
                    ))}
                  </Stack>
                </ScrollArea.Autosize>
              </Box>

              {/* Настраиваемые причины списания (чипсы + поиск/добавление своей причины) */}
              <Stack gap={6}>
                <CreatableSelect
                  label="Причина списания"
                  withAsterisk
                  clearable
                  data={visibleReasons}
                  value={reason}
                  onChange={(val) => setReason(val ?? '')}
                  onCreateOption={handleCreateWriteOffReason}
                  placeholder="Выберите или введите свою причину списания…"
                  error={reasonError}
                  data-testid="writeoff-reason-select"
                />

                <EditableChipGroup
                  options={visibleReasons}
                  value={reason}
                  onChange={(nextVal) => setReason(nextVal)}
                  onCreateOption={handleCreateWriteOffReason}
                  activeColor="red"
                  addButtonLabel="+ Своя"
                  inputPlaceholder="Своя причина…"
                  data-testid="writeoff-reason-chips"
                />
              </Stack>

              {/* Обязательный комментарий */}
              <Textarea
                label="Комментарий к акту списания"
                required
                size={isMobile ? 'md' : 'sm'}
                minRows={2}
                autosize
                placeholder="Опишите причину подробно (минимум 3 символа)..."
                value={comment}
                onChange={(e) => setComment(e.currentTarget.value)}
                error={commentError}
              />

              {stockCfg.toggles.showCustomFields && (
                <DynamicCustomFields
                  fields={stockCfg.customFields}
                  values={customFieldValues}
                  onChange={setCustomFieldValues}
                />
              )}

              {/* Сводка потерь */}
              <Paper
                p="sm"
                radius="md"
                withBorder
                style={{ borderColor: '#FECACA', backgroundColor: '#FEF2F2' }}
              >
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Stack gap={2}>
                    <Text size="xs" fw={600} c="red.8">
                      Итоговая сводка потерь (антифрод-контроль)
                    </Text>
                    <Text size="xs" c="red.7">
                      Списывается единиц: <b className="tabular-nums">{totalUnitsCount} шт.</b> ·
                      Уведомление будет отправлено владельцу в Telegram
                    </Text>
                  </Stack>
                  <Text fw={800} size="lg" c="red.8" className="tabular-nums">
                    {formatMoney(totalCostLoss)}
                  </Text>
                </Group>
              </Paper>
            </>
          )}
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
              color="red"
              size={isMobile ? 'md' : 'sm'}
              leftSection={<Trash2 size={15} />}
              loading={writeOffMutation.isPending}
              disabled={eligibleRows.length === 0 || writeOffMutation.isPending}
              onClick={() => void handleConfirmWriteOff()}
            >
              Подтвердить списание
            </Button>
          </Group>
        </Box>
      </Box>
    </SafeModal>
  );
}
