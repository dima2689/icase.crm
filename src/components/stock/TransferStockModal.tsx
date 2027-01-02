import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { SafeModal, SafeSelect } from '../../core/ui';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import type { input as FormInput } from 'zod';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { ArrowLeftRight, Barcode, Trash2 } from 'lucide-react';
import { useTransferStock } from '../../api/stock';
import { filterOperationalWarehouses, formatOperationalWarehouseLabel, useVisibleLocations } from '../../hooks/useVisibleLocations';
import { useResponsive } from '../../hooks/useResponsive';
import type { StaffProfile, StockRow, WarehouseRecord } from '../../api/types';
import { notifyTelegramStockTransfer } from '../../services/telegramBotService';
import { normalizeTransferScanCode } from '../../features/stock/QuickTransferModal';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { generateUuid } from '../../utils/format';
import { playScanError, playScanSuccess } from '../../utils/scannerAudio';
import { TransferStockSchema, type TransferFormValues } from '../../validators/transfer.schema';

interface TransferStockModalProps {
  opened: boolean;
  onClose: () => void;
  staff?: StaffProfile | null;
  initialRows: StockRow[];
  allInStockRows: StockRow[];
  warehouses: WarehouseRecord[];
  defaultFromWarehouseId: string | null;
  onTransferred?: () => void;
}

export function TransferStockModal({
  opened,
  onClose,
  staff = null,
  initialRows,
  allInStockRows,
  warehouses: rawWarehousesProp,
  defaultFromWarehouseId,
  onTransferred,
}: TransferStockModalProps) {
  const { isMobile } = useResponsive();
  const {
    locations: visibleLocations,
    archivedIdsSet,
    allPointIdsSet,
  } = useVisibleLocations();
  const warehouses = useMemo(
    () =>
      filterOperationalWarehouses(
        rawWarehousesProp,
        visibleLocations,
        archivedIdsSet,
        allPointIdsSet,
      ),
    [rawWarehousesProp, visibleLocations, archivedIdsSet, allPointIdsSet],
  );
  const requestIdRef = useRef<string>(generateUuid());
  const [scanInput, setScanInput] = useState('');

  const transferMutation = useTransferStock();

  const {
    control,
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<FormInput<typeof TransferStockSchema>, unknown, TransferFormValues>({
    resolver: zodResolver(TransferStockSchema),
    defaultValues: {
      fromWarehouseId: '',
      toWarehouseId: '',
      comment: '',
      items: [],
    },
    mode: 'onChange',
  });

  const { fields, append, remove, update } = useFieldArray({
    control,
    name: 'items',
  });

  useEffect(() => {
    if (!opened) return;
    const eligible = initialRows.filter((r) => r.status === 'in_stock');
    const inferredFrom =
      eligible[0]?.warehouseId || defaultFromWarehouseId || warehouses[0]?.id || '';
    const sameWhRows = eligible.filter((r) => r.warehouseId === inferredFrom);
    const defaultTo = warehouses.find((w) => w.id !== inferredFrom)?.id || '';

    reset({
      fromWarehouseId: inferredFrom,
      toWarehouseId: defaultTo,
      comment: '',
      items: sameWhRows.map((row) => ({
        rowId: row.rowId,
        productId: row.productId,
        unitId: row.unitId,
        model: row.model,
        imei: row.imei || row.serialNo,
        maxQty: row.isSerialized ? 1 : Math.max(1, row.qty),
        qty: 1,
      })),
    });
    requestIdRef.current = generateUuid();
    setScanInput('');
  }, [opened, initialRows, defaultFromWarehouseId, warehouses, reset]);

  const fromWarehouseId = watch('fromWarehouseId');
  const watchedItems = watch('items');

  const sourceCandidates = useMemo(
    () => allInStockRows.filter((r) => r.status === 'in_stock' && r.warehouseId === fromWarehouseId),
    [allInStockRows, fromWarehouseId],
  );

  const matchesStockCandidate = (r: StockRow, rawScan: string, cleanUpper: string): boolean => {
    if (r.imei && areSerialOrImeiCodesEquivalent(rawScan, r.imei)) return true;
    if (r.imei2 && areSerialOrImeiCodesEquivalent(rawScan, r.imei2)) return true;
    if (r.serialNo && areSerialOrImeiCodesEquivalent(rawScan, r.serialNo)) return true;
    if (r.barcode && areProductBarcodesEquivalent(rawScan, r.barcode)) return true;
    if (r.sku && normalizeTransferScanCode(r.sku) === cleanUpper) return true;
    return false;
  };

  const handleScanAdd = () => {
    const rawTrimmed = scanInput.trim();
    if (!rawTrimmed) return;

    if (isEsimEidBarcode(rawTrimmed)) {
      playScanError();
      notifications.show({
        color: 'orange',
        title: 'Отсканирован EID (eSIM, 32 цифры)',
        message: 'Отсканируйте 15-значный штрихкод IMEI, серийный номер S/N или EAN/UPC товара.',
      });
      setScanInput('');
      return;
    }

    const cleanUpper = normalizeTransferScanCode(rawTrimmed);
    if (!cleanUpper) return;

    const found = sourceCandidates.find((r) => matchesStockCandidate(r, cleanUpper, cleanUpper));

    if (!found) {
      playScanError();
      const elsewhere = allInStockRows.find(
        (r) =>
          r.status === 'in_stock' &&
          r.qty > 0 &&
          r.warehouseId !== fromWarehouseId &&
          matchesStockCandidate(r, cleanUpper, cleanUpper),
      );
      if (elsewhere) {
        const otherLoc = elsewhere.pointName || elsewhere.warehouseName || 'другом складе';
        notifications.show({
          color: 'orange',
          title: 'Товар числится на другом складе',
          message: `«${elsewhere.model}» (${cleanUpper}) находится на складе «${otherLoc}», а не на складе-отправителе`,
        });
      } else {
        notifications.show({
          color: 'orange',
          title: 'Позиция не найдена на складе-отправителе',
          message: `Код «${cleanUpper}» отсутствует в наличии на выбранном складе`,
        });
      }
      return;
    }

    const existingIdx = watchedItems.findIndex((it) => it.rowId === found.rowId);
    if (existingIdx >= 0) {
      const existing = watchedItems[existingIdx];
      const maxAllowed = found.isSerialized ? 1 : Math.max(1, found.qty);
      if (found.isSerialized || existing.qty >= maxAllowed) {
        playScanError();
        notifications.show({
          color: 'orange',
          title: found.isSerialized ? 'Уже в списке' : 'Достигнут остаток склада',
          message: found.isSerialized
            ? `${found.model} (${found.codeDisplay}) уже добавлен в перемещение`
            : `${found.model}: доступно на складе максимум ${maxAllowed} шт.`,
        });
        setScanInput('');
        return;
      }

      playScanSuccess();
      update(existingIdx, {
        ...existing,
        maxQty: maxAllowed,
        qty: existing.qty + 1,
      });
      setScanInput('');
      return;
    }

    playScanSuccess();
    append({
      rowId: found.rowId,
      productId: found.productId,
      unitId: found.unitId,
      model: found.model,
      imei: found.imei || found.imei2 || found.serialNo,
      maxQty: found.isSerialized ? 1 : Math.max(1, found.qty),
      qty: 1,
    });
    setScanInput('');
  };

  const handleScanKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleScanAdd();
    }
  };

  const onSubmitValid = async (values: TransferFormValues) => {
    if (transferMutation.isPending) return;
    try {
      const res = await transferMutation.mutateAsync({
        requestId: requestIdRef.current,
        fromWarehouseId: values.fromWarehouseId,
        toWarehouseId: values.toWarehouseId,
        comment: values.comment,
        items: values.items,
      });

      const totalUnitsMoved = values.items.reduce((a, b) => a + b.qty, 0);
      const fromWh = warehouses.find((w) => String(w.id) === String(values.fromWarehouseId));
      const toWh = warehouses.find((w) => String(w.id) === String(values.toWarehouseId));

      notifications.show({
        color: 'teal',
        title: `Перемещение №${res.docNum} проведено`,
        message: `Перемещено позиций: ${totalUnitsMoved} шт.`,
      });

      notifyTelegramStockTransfer({
        fromLocation: fromWh?.pointName || fromWh?.name || 'Склад отправления',
        toLocation: toWh?.pointName || toWh?.name || 'Склад назначения',
        staffName: staff?.fullName || 'Сотрудник склада',
        docNum: res.docNum,
        items: values.items.map((it) => ({
          model: it.model,
          code: it.imei || undefined,
          qty: it.qty,
        })),
        totalUnits: totalUnitsMoved,
      });

      onTransferred?.();
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка перемещения',
        message: err instanceof Error ? err.message : 'Не удалось провести документ перемещения',
      });
    }
  };

  const warehouseOptions = warehouses.map((w) => ({
    value: String(w.id),
    label: formatOperationalWarehouseLabel(w),
  }));

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <ArrowLeftRight size={19} color="#2563EB" />
          <Text fw={700} size="lg">
            Перемещение между точками и складами
          </Text>
        </Group>
      }
      size="lg"
      fullScreen={isMobile}
      centered
    >
      <form onSubmit={handleSubmit(onSubmitValid)} noValidate className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Controller
              control={control}
              name="fromWarehouseId"
              render={({ field }) => (
                <SafeSelect
                  label="Откуда (склад-отправитель)"
                  placeholder="Выберите склад"
                  required
                  value={field.value}
                  onChange={(val) => field.onChange(val ?? '')}
                  data={warehouseOptions}
                  error={errors.fromWarehouseId?.message}
                />
              )}
            />

            <Controller
              control={control}
              name="toWarehouseId"
              render={({ field }) => (
                <SafeSelect
                  label="Куда (склад-получатель)"
                  placeholder="Выберите склад назначения"
                  required
                  value={field.value}
                  onChange={(val) => field.onChange(val ?? '')}
                  data={warehouseOptions}
                  error={errors.toWarehouseId?.message}
                />
              )}
            />
          </SimpleGrid>

          <TextInput
            label="Комментарий к перемещению"
            placeholder="Например: Подкрепление витрины ТЦ Союз"
            {...register('comment')}
          />

          <Group gap="xs" align="flex-end" wrap="nowrap">
            <TextInput
              style={{ flex: 1 }}
              label="Добавить по сканеру (IMEI / S/N / штрихкод + Enter)"
              placeholder="Отсканируйте IMEI со склада-отправителя…"
              leftSection={<Barcode size={16} />}
              className="mono-imei"
              value={scanInput}
              onChange={(e) => setScanInput(e.currentTarget.value)}
              onKeyDown={handleScanKeyDown}
            />
            <Button type="button" variant="light" onClick={handleScanAdd}>
              Добавить
            </Button>
          </Group>

          <ScrollArea.Autosize mah={280} offsetScrollbars>
            {fields.length === 0 ? (
              <Paper p="md" style={{ backgroundColor: '#F8FAFC' }}>
                <Text size="sm" c="dimmed" ta="center">
                  Отметьте позиции галочками в таблице склада или отсканируйте IMEI выше
                </Text>
              </Paper>
            ) : (
              <Stack gap={6}>
                {fields.map((field, idx) => {
                  const row = watchedItems[idx] ?? field;
                  return (
                    <Paper key={field.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                      <Group justify="space-between" wrap="nowrap" gap="sm">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Text size="xs" fw={600} lineClamp={1}>
                            {row.model}
                          </Text>
                          {row.imei && (
                            <Text size="11px" c="dimmed" className="mono-imei">
                              {row.imei}
                            </Text>
                          )}
                        </Box>

                        {row.unitId ? (
                          <Badge size="sm" variant="light" color="blue">
                            1 экз.
                          </Badge>
                        ) : (
                          <Controller
                            control={control}
                            name={`items.${idx}.qty`}
                            render={({ field: qtyField }) => (
                              <NumberInput
                                size="xs"
                                w={86}
                                min={1}
                                max={row.maxQty}
                                allowNegative={false}
                                value={qtyField.value}
                                onChange={(v) => qtyField.onChange(Number(v) || 1)}
                                error={Boolean(errors.items?.[idx]?.qty)}
                              />
                            )}
                          />
                        )}

                        <ActionIcon
                          variant="subtle"
                          color="red"
                          onClick={() => remove(idx)}
                          aria-label="Убрать из перемещения"
                        >
                          <Trash2 size={15} />
                        </ActionIcon>
                      </Group>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </ScrollArea.Autosize>

          {errors.items?.message && (
            <Text size="xs" c="red">
              {errors.items.message}
            </Text>
          )}

        </Stack>

        <Box className="crm-sticky-modal-footer">
          <Stack gap="xs">
            <Text size="sm" className="tabular-nums">
              К перемещению: <b>{watchedItems.reduce((a, b) => a + (Number(b.qty) || 0), 0)} шт.</b>
            </Text>
            <Group justify="flex-end" grow={isMobile} gap="xs">
              <Button variant="default" className="crm-touch-btn" onClick={onClose}>
                Отмена
              </Button>
              <Button
                type="submit"
                color="blue"
                className="crm-touch-btn"
                loading={transferMutation.isPending}
                disabled={fields.length === 0 || fromWarehouseId === watch('toWarehouseId')}
              >
                Переместить
              </Button>
            </Group>
          </Stack>
        </Box>
      </form>
    </SafeModal>
  );
}
