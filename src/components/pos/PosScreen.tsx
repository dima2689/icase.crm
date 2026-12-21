import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  Divider,
  Group,
  Kbd,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useFieldArray, useForm, type FieldErrors } from 'react-hook-form';
import {
  AlertCircle,
  ArrowRightLeft,
  BatteryCharging,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Minus,
  PackageOpen,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  useCreateSale,
  useCustomerLookup,
  usePosCatalog,
  useShopSettings,
} from '../../api/pos';
import type {
  CatalogItem,
  CreatedSaleReceipt,
  PendingPosCartItem,
  ProductUnit,
  SalePaymentPayload,
  ShiftRecord,
  StaffProfile,
  StorePoint,
} from '../../api/types';
import { formatMoney, fromKopeks, generateUuid, toKopeks } from '../../utils/format';
import { createCatalogFuse, searchCatalogEntries } from '../../utils/search';
import {
  calculateReceiptTotals,
  SaleFormSchema,
  type PaymentMode,
  type SaleFormValues,
} from '../../validators/sale.schema';
import { MaskedTextInput } from '../MaskedTextInput';
import { ImeiPickerModal } from './ImeiPickerModal';
import { SaleSuccessModal } from './SaleSuccessModal';

type QuickFilterValue = 'all' | 'new' | 'used' | 'accessories' | 'services';

const INITIAL_FORM_VALUES: SaleFormValues = {
  items: [],
  customerPhone: '',
  customerName: '',
  tradeIn: {
    enabled: false,
    device: '',
    imei: '',
    amount: 0,
  },
  paymentMode: 'cash',
  cashReceived: '',
  splitCash: 0,
  splitCard: 0,
  splitSbp: 0,
};

interface PosScreenProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
  currentShift: ShiftRecord | null;
  onRequestOpenShift: () => void;
  pendingPosItem?: PendingPosCartItem | null;
  onConsumePendingPosItem?: () => void;
}

export function PosScreen({
  staff,
  currentStore,
  currentShift,
  onRequestOpenShift,
  pendingPosItem,
  onConsumePendingPosItem,
}: PosScreenProps) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilterValue>('all');
  const [imeiPickerItem, setImeiPickerItem] = useState<CatalogItem | null>(null);
  const [completedReceipt, setCompletedReceipt] = useState<CreatedSaleReceipt | null>(null);

  const requestIdRef = useRef<string>(generateUuid());
  const lastDraftSignatureRef = useRef<string>('');

  const settingsQuery = useShopSettings();
  const stockQuery = usePosCatalog(currentStore?.id ?? null, currentStore?.cashWh ?? null);
  const createSaleMutation = useCreateSale(staff);

  const requireShift = settingsQuery.data?.requireShift ?? true;

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    reset,
    formState: { errors },
  } = useForm<SaleFormValues>({
    resolver: zodResolver(SaleFormSchema),
    defaultValues: INITIAL_FORM_VALUES,
    mode: 'onChange',
  });

  const { fields, append, remove, update } = useFieldArray({
    control,
    name: 'items',
  });

  const watchedItems = watch('items');
  const watchedPhone = watch('customerPhone');
  const watchedTradeIn = watch('tradeIn');
  const watchedPaymentMode = watch('paymentMode');
  const watchedCashReceived = watch('cashReceived');
  const watchedSplitCash = watch('splitCash');
  const watchedSplitCard = watch('splitCard');
  const watchedSplitSbp = watch('splitSbp');

  const draftSignature = JSON.stringify({
    storeId: currentStore?.id,
    items: watchedItems.map((i) => [i.productId, i.unitId, i.name, i.qty, i.price, i.discount]),
    tradeIn: watchedTradeIn,
    paymentMode: watchedPaymentMode,
    split: [watchedSplitCash, watchedSplitCard, watchedSplitSbp],
  });

  if (draftSignature !== lastDraftSignatureRef.current && !createSaleMutation.isPending) {
    lastDraftSignatureRef.current = draftSignature;
    requestIdRef.current = generateUuid();
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [currentStore?.id]);

  const prevStoreIdRef = useRef<string | null>(currentStore?.id ?? null);
  useEffect(() => {
    if (prevStoreIdRef.current && currentStore?.id && prevStoreIdRef.current !== currentStore.id) {
      reset(INITIAL_FORM_VALUES);
      requestIdRef.current = generateUuid();
    }
    prevStoreIdRef.current = currentStore?.id ?? null;
  }, [currentStore?.id, reset]);

  // Приём позиции из экрана «Склад» (кнопка «В кассу»)
  useEffect(() => {
    if (!pendingPosItem) return;
    const current = getValues('items');
    if (pendingPosItem.unitId && current.some((i) => i.unitId === pendingPosItem.unitId)) {
      onConsumePendingPosItem?.();
      return;
    }
    const cleanImei = /^\d{15}$/.test(pendingPosItem.imei) ? pendingPosItem.imei : '';
    append({
      lineId: generateUuid(),
      kind: 'product',
      productId: pendingPosItem.productId,
      unitId: pendingPosItem.unitId,
      name: pendingPosItem.name,
      imei: cleanImei,
      serialNo: !cleanImei ? pendingPosItem.serialNo || pendingPosItem.imei : '',
      trackSerial: pendingPosItem.trackSerial,
      maxQty: pendingPosItem.trackSerial ? 1 : Math.max(1, pendingPosItem.maxQty),
      qty: 1,
      price: pendingPosItem.price,
      discount: 0,
    });
    notifications.show({
      color: 'blue',
      title: 'Добавлено в чек',
      message: `${pendingPosItem.name}${pendingPosItem.imei ? ` (IMEI: ${pendingPosItem.imei})` : ''}`,
    });
    onConsumePendingPosItem?.();
  }, [pendingPosItem, append, getValues, onConsumePendingPosItem]);

  const customerLookupQuery = useCustomerLookup(watchedPhone);
  useEffect(() => {
    const found = customerLookupQuery.data;
    if (found?.name && !getValues('customerName').trim()) {
      setValue('customerName', found.name, { shouldDirty: true });
    }
  }, [customerLookupQuery.data, getValues, setValue]);

  const totals = useMemo(
    () =>
      calculateReceiptTotals({
        items: watchedItems,
        tradeIn: watchedTradeIn,
        paymentMode: watchedPaymentMode,
        cashReceived: watchedCashReceived,
        splitCash: watchedSplitCash,
        splitCard: watchedSplitCard,
        splitSbp: watchedSplitSbp,
      }),
    [
      watchedItems,
      watchedTradeIn,
      watchedPaymentMode,
      watchedCashReceived,
      watchedSplitCash,
      watchedSplitCard,
      watchedSplitSbp,
    ],
  );

  const selectedUnitIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of watchedItems) {
      if (item.unitId) ids.add(item.unitId);
    }
    return ids;
  }, [watchedItems]);

  const catalogItems = stockQuery.data ?? [];
  const catalogFuse = useMemo(() => createCatalogFuse(catalogItems), [catalogItems]);

  const visibleCatalog = useMemo(() => {
    const searched = searchCatalogEntries(catalogItems, catalogFuse, searchQuery);
    if (quickFilter === 'all') return searched;
    return searched.filter((item) => item.filterGroup === quickFilter);
  }, [catalogItems, catalogFuse, searchQuery, quickFilter]);

  const addUnitToReceipt = (item: CatalogItem, unit: ProductUnit) => {
    if (selectedUnitIds.has(unit.id)) {
      notifications.show({
        color: 'orange',
        title: 'Экземпляр уже в чеке',
        message: `${item.name} (${unit.imei || unit.serialNo}) уже добавлен в текущий чек`,
      });
      return;
    }

    const rawImei = /^\d{15}$/.test(unit.imei) ? unit.imei : '';
    const unitPrice = unit.price != null && unit.price > 0 ? unit.price : item.price;

    append({
      lineId: generateUuid(),
      kind: 'product',
      productId: item.productId,
      unitId: unit.id,
      name: item.name,
      imei: rawImei,
      serialNo: !rawImei ? unit.serialNo || unit.imei : '',
      trackSerial: true,
      maxQty: 1,
      qty: 1,
      price: unitPrice,
      discount: 0,
    });
  };

  const handleCatalogItemClick = (item: CatalogItem) => {
    if (item.price <= 0) {
      notifications.show({
        color: 'red',
        title: 'Не задана розничная цена',
        message: `У позиции «${item.name}» цена равна 0 ₽. Установите цену на складе.`,
      });
      return;
    }

    if (item.kind === 'product' && (item.trackSerial || item.units.length > 0)) {
      const freeUnits = item.units.filter((u) => !selectedUnitIds.has(u.id));

      if (item.units.length > 1) {
        setImeiPickerItem(item);
        return;
      }

      if (freeUnits.length === 1) {
        addUnitToReceipt(item, freeUnits[0]);
        return;
      }

      if (item.units.length === 1 && freeUnits.length === 0) {
        notifications.show({
          color: 'orange',
          title: 'Уже добавлено',
          message: `Единственный экземпляр «${item.name}» уже находится в чеке`,
        });
        return;
      }

      notifications.show({
        color: 'red',
        title: 'Нет доступных IMEI',
        message: `Для серийного товара «${item.name}» не найдено свободных экземпляров на складе точки`,
      });
      return;
    }

    const currentItems = getValues('items');
    const existingIdx = currentItems.findIndex((line) =>
      item.kind === 'product'
        ? line.kind === 'product' && line.productId === item.productId && !line.unitId
        : line.kind === 'service' && line.name === item.name,
    );

    if (existingIdx >= 0) {
      const existing = currentItems[existingIdx];
      if (item.kind === 'product' && existing.qty >= item.availableQty) {
        notifications.show({
          color: 'orange',
          title: 'Достигнут предел остатка',
          message: `На складе точки доступно только ${item.availableQty} шт. «${item.name}»`,
        });
        return;
      }
      update(existingIdx, {
        ...existing,
        maxQty: item.availableQty,
        qty: existing.qty + 1,
      });
      return;
    }

    append({
      lineId: generateUuid(),
      kind: item.kind,
      productId: item.productId,
      unitId: null,
      name: item.name,
      imei: '',
      serialNo: '',
      trackSerial: false,
      maxQty: item.availableQty,
      qty: 1,
      price: item.price,
      discount: 0,
    });
  };

  const adjustItemQty = (index: number, delta: number) => {
    const line = getValues(`items.${index}`);
    if (!line || line.trackSerial) return;
    const nextQty = line.qty + delta;
    if (nextQty < 1) {
      remove(index);
      return;
    }
    if (nextQty > line.maxQty) {
      notifications.show({
        color: 'orange',
        title: 'Недостаточно остатка',
        message: `Максимально доступно: ${line.maxQty} шт.`,
      });
      return;
    }
    const maxAllowedDiscount = fromKopeks(toKopeks(line.price) * nextQty);
    update(index, {
      ...line,
      qty: nextQty,
      discount: Math.min(Number(line.discount) || 0, maxAllowedDiscount),
    });
  };

  const handlePaymentModeChange = (nextMode: string) => {
    const mode = nextMode as PaymentMode;
    setValue('paymentMode', mode, { shouldValidate: true });
    if (mode === 'split') {
      const currentSplitSum =
        toKopeks(getValues('splitCash')) +
        toKopeks(getValues('splitCard')) +
        toKopeks(getValues('splitSbp'));
      if (currentSplitSum === 0 && totals.totalKopeks > 0) {
        setValue('splitCard', fromKopeks(totals.totalKopeks), { shouldValidate: true });
      }
    }
  };

  const onValidSubmit = async (values: SaleFormValues) => {
    if (createSaleMutation.isPending) return;
    if (!currentStore) {
      notifications.show({
        color: 'red',
        title: 'Точка не выбрана',
        message: 'Выберите активную торговую точку в верхней панели',
      });
      return;
    }
    if (requireShift && !currentShift) {
      notifications.show({
        color: 'red',
        title: 'Смена закрыта',
        message: 'Откройте кассовую смену перед пробитием чека',
      });
      onRequestOpenShift();
      return;
    }

    const computed = calculateReceiptTotals(values);
    let payments: SalePaymentPayload[] = [];

    if (values.paymentMode === 'split') {
      payments = [
        { method: 'cash' as const, amount: fromKopeks(toKopeks(values.splitCash)) },
        { method: 'card' as const, amount: fromKopeks(toKopeks(values.splitCard)) },
        { method: 'sbp' as const, amount: fromKopeks(toKopeks(values.splitSbp)) },
      ].filter((p) => toKopeks(p.amount) > 0);
    } else if (computed.totalKopeks > 0) {
      payments = [
        {
          method: values.paymentMode,
          amount: fromKopeks(computed.totalKopeks),
        },
      ];
    }

    try {
      const receipt = await createSaleMutation.mutateAsync({
        requestId: requestIdRef.current,
        point: currentStore,
        shiftId: currentShift?.id ?? null,
        requireShift,
        customerPhone: values.customerPhone,
        customerName: values.customerName,
        items: values.items.map((it) => ({
          kind: it.kind,
          productId: it.productId,
          unitId: it.unitId,
          name: it.name,
          imei: it.imei || it.serialNo,
          qty: it.qty,
          price: fromKopeks(toKopeks(it.price)),
          discount: fromKopeks(toKopeks(it.discount)),
        })),
        payments,
        tradeIn: {
          enabled: values.tradeIn.enabled,
          device: values.tradeIn.device,
          imei: values.tradeIn.imei,
          amount: fromKopeks(computed.tradeInKopeks),
        },
        total: fromKopeks(computed.totalKopeks),
        subtotal: fromKopeks(computed.subtotalKopeks),
        lineDiscountTotal: fromKopeks(computed.lineDiscountKopeks),
        cashReceived:
          values.paymentMode === 'cash' && String(values.cashReceived ?? '').trim() !== ''
            ? fromKopeks(computed.cashReceivedKopeks)
            : null,
        changeAmount: fromKopeks(computed.changeKopeks),
      });

      notifications.show({
        color: 'teal',
        title: `Чек №${receipt.saleNum} проведён`,
        message: `Сумма продажи: ${formatMoney(receipt.total)}. Остатки склада обновлены.`,
      });

      setCompletedReceipt(receipt);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка проведения продажи',
        message: err instanceof Error ? err.message : 'Не удалось сохранить чек',
      });
    }
  };

  const onInvalidSubmit = (formErrors: FieldErrors<SaleFormValues>) => {
    const firstMessage =
      formErrors.items?.message ||
      formErrors.items?.root?.message ||
      formErrors.customerPhone?.message ||
      formErrors.tradeIn?.device?.message ||
      formErrors.tradeIn?.imei?.message ||
      formErrors.tradeIn?.amount?.message ||
      formErrors.splitCash?.message ||
      formErrors.cashReceived?.message ||
      'Проверьте корректность цен, скидок и суммы оплаты в чеке';

    notifications.show({
      color: 'red',
      title: 'Чек не прошёл проверку',
      message: String(firstMessage),
    });
  };

  const handleStartNewReceipt = () => {
    setCompletedReceipt(null);
    reset(INITIAL_FORM_VALUES);
    requestIdRef.current = generateUuid();
    window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);
  };

  const submitForm = () => {
    if (createSaleMutation.isPending || completedReceipt) return;
    void handleSubmit(onValidSubmit, onInvalidSubmit)();
  };

  useHotkeys(
    [
      [
        'F2',
        (event) => {
          event.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        },
      ],
      [
        'F4',
        (event) => {
          event.preventDefault();
          submitForm();
        },
      ],
      [
        'Escape',
        () => {
          if (imeiPickerItem) {
            setImeiPickerItem(null);
          } else if (completedReceipt) {
            handleStartNewReceipt();
          }
        },
      ],
    ],
    [],
  );

  const isSplitBlocked = watchedPaymentMode === 'split' && !totals.isSplitBalanced;
  const isCheckoutDisabled =
    fields.length === 0 ||
    isSplitBlocked ||
    !currentStore ||
    !currentStore.cashWh ||
    (requireShift && !currentShift);

  return (
    <>
      {!currentStore?.cashWh && (
        <Alert
          mb="md"
          color="orange"
          variant="light"
          icon={<AlertCircle size={18} />}
          title="Не привязан склад кассы"
        >
          Для выбранной торговой точки не указан склад кассы (<code>cash_wh</code>). Назначьте склад в
          настройках точки.
        </Alert>
      )}

      {requireShift && !currentShift && (
        <Alert
          mb="md"
          color="red"
          variant="light"
          icon={<AlertCircle size={18} />}
          title="Кассовая смена закрыта"
        >
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Text size="sm">
              Для проведения продаж на точке «{currentStore?.name}» необходимо открыть кассовую смену.
            </Text>
            <Button size="xs" color="red" variant="filled" onClick={onRequestOpenShift}>
              Открыть смену
            </Button>
          </Group>
        </Alert>
      )}

      <div className="pos-grid">
        {/* ── ЛЕВАЯ КОЛОНКА (65%): Подбор товара ── */}
        <Stack gap="sm">
          <Paper p="md">
            <Stack gap="sm">
              <Group gap="xs" wrap="nowrap">
                <TextInput
                  ref={searchInputRef}
                  style={{ flex: 1 }}
                  size="md"
                  placeholder="Поиск по модели, штрихкоду или 15-значному IMEI (авто-раскладка EN ↔ RU)…"
                  leftSection={<Search size={18} color="#2563EB" />}
                  rightSectionWidth={searchQuery ? 84 : 52}
                  rightSection={
                    <Group gap={4} wrap="nowrap">
                      {searchQuery && (
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          size="sm"
                          aria-label="Очистить поиск"
                          onClick={() => {
                            setSearchQuery('');
                            searchInputRef.current?.focus();
                          }}
                        >
                          <X size={14} />
                        </ActionIcon>
                      )}
                      <Kbd size="xs">F2</Kbd>
                    </Group>
                  }
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.currentTarget.value)}
                />

                <Tooltip label="Обновить остатки точки">
                  <ActionIcon
                    variant="default"
                    size={42}
                    radius="md"
                    aria-label="Обновить каталог"
                    loading={stockQuery.isFetching}
                    onClick={() => void stockQuery.refetch()}
                  >
                    <RefreshCw size={17} />
                  </ActionIcon>
                </Tooltip>
              </Group>

              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <SegmentedControl
                  size="xs"
                  radius="md"
                  color="blue"
                  value={quickFilter}
                  onChange={(val) => setQuickFilter(val as QuickFilterValue)}
                  data={[
                    { label: 'Все', value: 'all' },
                    { label: 'Новые', value: 'new' },
                    { label: 'Б/У', value: 'used' },
                    { label: 'Аксессуары', value: 'accessories' },
                    { label: 'Услуги', value: 'services' },
                  ]}
                />

                <Text size="xs" c="dimmed" className="tabular-nums">
                  Доступно позиций: <b>{visibleCatalog.length}</b>
                </Text>
              </Group>
            </Stack>
          </Paper>

          {stockQuery.isError && (
            <Alert color="red" variant="light" icon={<AlertCircle size={18} />} title="Ошибка загрузки каталога">
              {stockQuery.error instanceof Error
                ? stockQuery.error.message
                : 'Не удалось получить остатки точки'}
            </Alert>
          )}

          {stockQuery.isLoading ? (
            <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="sm">
              {Array.from({ length: 9 }).map((_, idx) => (
                <Paper key={idx} p="md">
                  <Skeleton height={18} width="78%" mb="sm" />
                  <Skeleton height={14} width="45%" mb="md" />
                  <Group justify="space-between">
                    <Skeleton height={20} width={75} />
                    <Skeleton height={22} width={90} />
                  </Group>
                </Paper>
              ))}
            </SimpleGrid>
          ) : visibleCatalog.length === 0 ? (
            <Paper p="xl">
              <Stack align="center" gap="xs" py="md">
                <PackageOpen size={36} color="#94A3B8" />
                <Text fw={600} size="sm">
                  {searchQuery
                    ? `По запросу «${searchQuery}» ничего не найдено`
                    : 'В выбранной категории нет товаров в наличии на текущей точке'}
                </Text>
                {(searchQuery || quickFilter !== 'all') && (
                  <Button
                    size="xs"
                    variant="light"
                    onClick={() => {
                      setSearchQuery('');
                      setQuickFilter('all');
                      searchInputRef.current?.focus();
                    }}
                  >
                    Сбросить фильтры
                  </Button>
                )}
              </Stack>
            </Paper>
          ) : (
            <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="sm">
              {visibleCatalog.map((item) => {
                const freeUnitsCount =
                  item.units.length > 0
                    ? item.units.filter((u) => !selectedUnitIds.has(u.id)).length
                    : item.availableQty;

                return (
                  <Paper
                    key={item.key}
                    p="sm"
                    className="pos-catalog-card"
                    data-disabled={freeUnitsCount <= 0 ? 'true' : 'false'}
                    onClick={() => handleCatalogItemClick(item)}
                  >
                    <Stack gap={8} justify="space-between" h="100%">
                      <Box>
                        <Group justify="space-between" align="flex-start" gap={6} mb={4}>
                          <Group gap={5} wrap="wrap">
                            <Badge
                              size="xs"
                              radius="sm"
                              variant="light"
                              color={
                                item.conditionLabel === 'Б/У'
                                  ? 'orange'
                                  : item.conditionLabel === 'Услуга'
                                    ? 'grape'
                                    : 'blue'
                              }
                            >
                              {item.conditionLabel}
                            </Badge>
                            {item.batteryHealth != null && (
                              <Badge
                                size="xs"
                                radius="sm"
                                color={item.batteryHealth >= 85 ? 'teal' : 'yellow'}
                                variant="light"
                                leftSection={<BatteryCharging size={10} />}
                                className="tabular-nums"
                              >
                                {item.batteryHealth}% АКБ
                              </Badge>
                            )}
                          </Group>

                          {item.kind === 'product' && (
                            <Text size="11px" c="dimmed" fw={600} className="tabular-nums">
                              {freeUnitsCount} шт.
                            </Text>
                          )}
                        </Group>

                        <Text fw={600} size="sm" lineClamp={2} lh={1.3}>
                          {item.name}
                        </Text>

                        {item.units.length === 1 && item.units[0].imei && (
                          <Text size="11px" c="dimmed" className="mono-imei" mt={3}>
                            IMEI: {item.units[0].imei}
                          </Text>
                        )}
                        {item.units.length > 1 && (
                          <Text size="11px" c="blue" fw={500} mt={3}>
                            Выбрать из {item.units.length} IMEI →
                          </Text>
                        )}
                      </Box>

                      <Group justify="space-between" align="center" pt={4}>
                        <Text size="11px" c="dimmed" lineClamp={1} maw="52%">
                          {item.categoryName}
                        </Text>
                        <Text fw={700} size="md" c="blue.7" className="tabular-nums">
                          {formatMoney(item.price)}
                        </Text>
                      </Group>
                    </Stack>
                  </Paper>
                );
              })}
            </SimpleGrid>
          )}
        </Stack>

        {/* ── ПРАВАЯ КОЛОНКА (35%): Закреплённый чек на React Hook Form + Zod ── */}
        <Paper p="md" className="pos-receipt-sticky">
          <form
            onSubmit={handleSubmit(onValidSubmit, onInvalidSubmit)}
            style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}
          >
            <Group justify="space-between" align="center" mb="xs">
              <Group gap="xs">
                <ShoppingBag size={18} color="#2563EB" />
                <Text fw={700} size="md">
                  Текущий чек
                </Text>
                <Badge size="sm" variant="light" color="blue" className="tabular-nums">
                  {fields.reduce((acc, _, idx) => acc + (Number(watchedItems[idx]?.qty) || 0), 0)} поз.
                </Badge>
              </Group>

              {fields.length > 0 && (
                <Button
                  variant="subtle"
                  color="red"
                  size="compact-xs"
                  disabled={createSaleMutation.isPending}
                  onClick={() => {
                    reset(INITIAL_FORM_VALUES);
                    requestIdRef.current = generateUuid();
                  }}
                >
                  Очистить
                </Button>
              )}
            </Group>

            <Divider color="#E2E8F0" mb="xs" />

            <ScrollArea.Autosize mah="calc(100vh - 300px)" offsetScrollbars pr={2}>
              <Stack gap="sm">
                {fields.length === 0 ? (
                  <Box py="lg" ta="center">
                    <Text size="sm" c="dimmed">
                      Чек пуст — выберите товар или услугу слева
                    </Text>
                    <Text size="xs" c="dimmed" mt={4}>
                      Быстрый фокус в поиск: <Kbd size="xs">F2</Kbd>
                    </Text>
                  </Box>
                ) : (
                  <Stack gap={8}>
                    {fields.map((field, index) => {
                      const liveItem = watchedItems[index] ?? field;
                      const lineGross = toKopeks(liveItem.price) * (Number(liveItem.qty) || 1);
                      const lineNet = Math.max(0, lineGross - toKopeks(liveItem.discount));
                      const itemErrors = errors.items?.[index];

                      return (
                        <Paper key={field.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                          <Stack gap={6}>
                            <Group justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
                              <Box style={{ minWidth: 0, flex: 1 }}>
                                <Text size="xs" fw={600} lineClamp={2} lh={1.25}>
                                  {liveItem.name}
                                </Text>
                                {(liveItem.imei || liveItem.serialNo) && (
                                  <Text size="11px" c="dimmed" className="mono-imei" mt={2}>
                                    {liveItem.imei ? `IMEI: ${liveItem.imei}` : `SN: ${liveItem.serialNo}`}
                                  </Text>
                                )}
                              </Box>

                              <ActionIcon
                                variant="subtle"
                                color="red"
                                size="sm"
                                aria-label="Удалить позицию"
                                onClick={() => remove(index)}
                              >
                                <Trash2 size={14} />
                              </ActionIcon>
                            </Group>

                            <Group justify="space-between" align="flex-end" wrap="nowrap" gap="xs">
                              <Group gap={4} wrap="nowrap">
                                <ActionIcon
                                  variant="default"
                                  size={28}
                                  radius="sm"
                                  disabled={liveItem.trackSerial}
                                  onClick={() => adjustItemQty(index, -1)}
                                  aria-label="Уменьшить количество"
                                >
                                  <Minus size={13} />
                                </ActionIcon>
                                <Text
                                  size="xs"
                                  fw={700}
                                  w={26}
                                  ta="center"
                                  className="tabular-nums"
                                >
                                  {liveItem.qty}
                                </Text>
                                <ActionIcon
                                  variant="default"
                                  size={28}
                                  radius="sm"
                                  disabled={liveItem.trackSerial || liveItem.qty >= liveItem.maxQty}
                                  onClick={() => adjustItemQty(index, 1)}
                                  aria-label="Увеличить количество"
                                >
                                  <Plus size={13} />
                                </ActionIcon>
                              </Group>

                              <Controller
                                control={control}
                                name={`items.${index}.discount`}
                                render={({ field: discField }) => (
                                  <NumberInput
                                    size="xs"
                                    w={118}
                                    placeholder="Скидка ₽"
                                    aria-label="Скидка на позицию"
                                    thousandSeparator=" "
                                    allowNegative={false}
                                    min={0}
                                    max={fromKopeks(lineGross)}
                                    decimalScale={2}
                                    hideControls
                                    rightSection={
                                      <Text size="10px" c="dimmed">
                                        −₽
                                      </Text>
                                    }
                                    value={discField.value ?? 0}
                                    onChange={(val) => discField.onChange(Number(val) || 0)}
                                    error={Boolean(itemErrors?.discount)}
                                  />
                                )}
                              />

                              <Box ta="right" miw={78}>
                                <Text size="xs" fw={700} className="tabular-nums">
                                  {formatMoney(fromKopeks(lineNet))}
                                </Text>
                                {liveItem.qty > 1 && (
                                  <Text size="10px" c="dimmed" className="tabular-nums">
                                    по {formatMoney(liveItem.price)}
                                  </Text>
                                )}
                              </Box>
                            </Group>

                            {(itemErrors?.discount?.message ||
                              itemErrors?.price?.message ||
                              itemErrors?.imei?.message ||
                              itemErrors?.qty?.message) && (
                              <Text size="11px" c="red">
                                {itemErrors?.discount?.message ||
                                  itemErrors?.price?.message ||
                                  itemErrors?.imei?.message ||
                                  itemErrors?.qty?.message}
                              </Text>
                            )}
                          </Stack>
                        </Paper>
                      );
                    })}
                  </Stack>
                )}

                <Divider color="#E2E8F0" />

                {/* Клиент */}
                <Stack gap={6}>
                  <Group justify="space-between" align="center">
                    <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                      Клиент
                    </Text>
                    {customerLookupQuery.data && (
                      <Badge
                        size="xs"
                        color="teal"
                        variant="light"
                        leftSection={<UserCheck size={11} />}
                      >
                        Найден в базе
                      </Badge>
                    )}
                  </Group>

                  <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                    <Controller
                      control={control}
                      name="customerPhone"
                      render={({ field }) => (
                        <MaskedTextInput
                          size="xs"
                          placeholder="+7 (000) 000-00-00"
                          maskPattern="+{7} (000) 000-00-00"
                          normalizeLeadingEight
                          value={field.value}
                          onChange={(masked) => field.onChange(masked)}
                          error={errors.customerPhone?.message}
                        />
                      )}
                    />
                    <TextInput
                      size="xs"
                      placeholder="Имя покупателя"
                      {...register('customerName')}
                    />
                  </SimpleGrid>
                </Stack>

                {/* Сворачиваемый блок Trade-In / Зачёт */}
                <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                  <Group
                    justify="space-between"
                    style={{ cursor: 'pointer' }}
                    onClick={() =>
                      setValue('tradeIn.enabled', !watchedTradeIn.enabled, { shouldValidate: true })
                    }
                  >
                    <Group gap={6}>
                      <ArrowRightLeft size={15} color="#2563EB" />
                      <Text size="xs" fw={600}>
                        Trade-In / Зачёт устройства
                      </Text>
                      {totals.tradeInKopeks > 0 && (
                        <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                          −{formatMoney(fromKopeks(totals.tradeInKopeks))}
                        </Badge>
                      )}
                    </Group>
                    {watchedTradeIn.enabled ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </Group>

                  <Collapse in={watchedTradeIn.enabled}>
                    <Stack gap="xs" mt="xs">
                      <TextInput
                        size="xs"
                        label="Модель сдаваемого устройства"
                        placeholder="Например: iPhone 13 128GB"
                        {...register('tradeIn.device')}
                        error={errors.tradeIn?.device?.message}
                      />
                      <SimpleGrid cols={2} spacing="xs">
                        <Controller
                          control={control}
                          name="tradeIn.imei"
                          render={({ field }) => (
                            <MaskedTextInput
                              size="xs"
                              label="IMEI (15 цифр)"
                              placeholder="000000000000000"
                              maskPattern="000000000000000"
                              className="mono-imei"
                              value={field.value}
                              onChange={(masked) => field.onChange(masked)}
                              error={errors.tradeIn?.imei?.message}
                            />
                          )}
                        />
                        <Controller
                          control={control}
                          name="tradeIn.amount"
                          render={({ field }) => (
                            <NumberInput
                              size="xs"
                              label="Сумма оценки (₽)"
                              placeholder="0"
                              thousandSeparator=" "
                              allowNegative={false}
                              min={0}
                              decimalScale={2}
                              hideControls
                              value={field.value ?? 0}
                              onChange={(val) => field.onChange(Number(val) || 0)}
                              error={errors.tradeIn?.amount?.message}
                            />
                          )}
                        />
                      </SimpleGrid>
                    </Stack>
                  </Collapse>
                </Paper>

                {/* Оплата */}
                <Stack gap="xs">
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    Способ оплаты
                  </Text>

                  <SegmentedControl
                    fullWidth
                    size="xs"
                    radius="md"
                    color="blue"
                    value={watchedPaymentMode}
                    onChange={handlePaymentModeChange}
                    data={[
                      {
                        value: 'cash',
                        label: <CenterLabel icon={<Wallet size={13} />} text="Наличные" />,
                      },
                      {
                        value: 'card',
                        label: <CenterLabel icon={<CreditCard size={13} />} text="Карта" />,
                      },
                      {
                        value: 'sbp',
                        label: <CenterLabel icon={<QrCode size={13} />} text="СБП" />,
                      },
                      { value: 'split', label: 'Сплит' },
                    ]}
                  />

                  {watchedPaymentMode === 'cash' && totals.totalKopeks > 0 && (
                    <Group grow align="flex-start" gap="xs">
                      <Controller
                        control={control}
                        name="cashReceived"
                        render={({ field }) => (
                          <NumberInput
                            size="xs"
                            label="Получено наличными (₽)"
                            placeholder={String(fromKopeks(totals.totalKopeks))}
                            thousandSeparator=" "
                            allowNegative={false}
                            min={0}
                            decimalScale={2}
                            hideControls
                            value={field.value}
                            onChange={(val) => field.onChange(val)}
                            error={errors.cashReceived?.message}
                          />
                        )}
                      />
                      <Box pt={20}>
                        <Paper
                          p={7}
                          style={{
                            backgroundColor: totals.changeKopeks > 0 ? '#ECFDF5' : '#F8FAFC',
                          }}
                        >
                          <Text size="10px" c="dimmed" lh={1.1}>
                            Сдача клиенту
                          </Text>
                          <Text
                            size="sm"
                            fw={700}
                            c={totals.changeKopeks > 0 ? 'teal.7' : 'dark'}
                            className="tabular-nums"
                          >
                            {formatMoney(fromKopeks(totals.changeKopeks))}
                          </Text>
                        </Paper>
                      </Box>
                    </Group>
                  )}

                  {watchedPaymentMode === 'split' && (
                    <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                      <Stack gap={6}>
                        <SimpleGrid cols={3} spacing={6}>
                          <Controller
                            control={control}
                            name="splitCash"
                            render={({ field }) => (
                              <NumberInput
                                size="xs"
                                label="Наличные"
                                thousandSeparator=" "
                                allowNegative={false}
                                min={0}
                                decimalScale={2}
                                hideControls
                                value={field.value}
                                onChange={(v) => field.onChange(Number(v) || 0)}
                              />
                            )}
                          />
                          <Controller
                            control={control}
                            name="splitCard"
                            render={({ field }) => (
                              <NumberInput
                                size="xs"
                                label="Карта"
                                thousandSeparator=" "
                                allowNegative={false}
                                min={0}
                                decimalScale={2}
                                hideControls
                                value={field.value}
                                onChange={(v) => field.onChange(Number(v) || 0)}
                              />
                            )}
                          />
                          <Controller
                            control={control}
                            name="splitSbp"
                            render={({ field }) => (
                              <NumberInput
                                size="xs"
                                label="СБП"
                                thousandSeparator=" "
                                allowNegative={false}
                                min={0}
                                decimalScale={2}
                                hideControls
                                value={field.value}
                                onChange={(v) => field.onChange(Number(v) || 0)}
                              />
                            )}
                          />
                        </SimpleGrid>

                        <Group justify="space-between">
                          <Text size="11px" c="dimmed">
                            Распределено: {formatMoney(fromKopeks(totals.splitSumKopeks))}
                          </Text>
                          {totals.isSplitBalanced ? (
                            <Badge size="xs" color="teal" variant="light">
                              Сумма совпадает
                            </Badge>
                          ) : (
                            <Text size="11px" fw={600} c="red" className="tabular-nums">
                              {totals.splitDiffKopeks > 0
                                ? `Осталось: ${formatMoney(fromKopeks(totals.splitDiffKopeks))}`
                                : `Переплата: ${formatMoney(fromKopeks(Math.abs(totals.splitDiffKopeks)))}`}
                            </Text>
                          )}
                        </Group>
                      </Stack>
                    </Paper>
                  )}
                </Stack>
              </Stack>
            </ScrollArea.Autosize>

            {/* Фиксированный футер чека */}
            <Box mt="sm" pt="xs" style={{ borderTop: '1px solid #E2E8F0' }}>
              <Stack gap={4} mb="sm">
                {(totals.lineDiscountKopeks > 0 || totals.tradeInKopeks > 0) && (
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      Сумма без вычетов
                    </Text>
                    <Text size="xs" c="dimmed" className="tabular-nums">
                      {formatMoney(fromKopeks(totals.grossKopeks))}
                    </Text>
                  </Group>
                )}
                {totals.lineDiscountKopeks > 0 && (
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      Скидки по позициям
                    </Text>
                    <Text size="xs" c="red" fw={600} className="tabular-nums">
                      −{formatMoney(fromKopeks(totals.lineDiscountKopeks))}
                    </Text>
                  </Group>
                )}
                {totals.tradeInKopeks > 0 && (
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      Зачёт Trade-In
                    </Text>
                    <Text size="xs" c="teal" fw={600} className="tabular-nums">
                      −{formatMoney(fromKopeks(totals.tradeInKopeks))}
                    </Text>
                  </Group>
                )}
                <Group justify="space-between" align="baseline">
                  <Text size="sm" fw={700}>
                    Итого к оплате
                  </Text>
                  <Text size="xl" fw={700} c="blue.7" className="tabular-nums">
                    {formatMoney(fromKopeks(totals.totalKopeks))}
                  </Text>
                </Group>
              </Stack>

              <Button
                type="submit"
                fullWidth
                size="md"
                color="teal"
                loading={createSaleMutation.isPending}
                disabled={isCheckoutDisabled}
              >
                Пробить чек (F4)
              </Button>
            </Box>
          </form>
        </Paper>
      </div>

      <ImeiPickerModal
        item={imeiPickerItem}
        selectedUnitIds={selectedUnitIds}
        onSelectUnit={addUnitToReceipt}
        onClose={() => setImeiPickerItem(null)}
      />

      <SaleSuccessModal
        receipt={completedReceipt}
        receiptFooter={settingsQuery.data?.receiptFooter}
        onNewSale={handleStartNewReceipt}
      />
    </>
  );
}

function CenterLabel({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <Group gap={4} justify="center" wrap="nowrap">
      {icon}
      <span>{text}</span>
    </Group>
  );
}
