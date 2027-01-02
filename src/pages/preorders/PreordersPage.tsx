import { useEffect, useCallback, useMemo, useRef, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { MoneyInput, SafeModal } from '../../core/ui';
import { getVisibleDictionaryLabels, useModuleConfig, useTraineeMode } from '../../core/config';
import { CreatableSelect, EditableChipGroup, SavedViewsBar, SectionSettingsButton, TableColumnsDesignerButton } from '../../core/ui';
import { useTableColumnsConfig } from '../../core/config';
import { useFeatureFlag } from '../../core/flags/featureFlags';
import { usePermissions } from '../../auth/permissions';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  Radio,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  X,
  XCircle,
} from 'lucide-react';
import {
  findMatchingPreorderUnitByScan,
  matchPreorderQuery,
  parsePreorderNote,
  useCancelPreorder,
  usePreorders,
  useTogglePreorderReady,
} from '../../api/preorders';
import { isEsimEidBarcode } from '../../utils/barcodeClassifier';
import {
  PREORDER_PAYMENT_METHOD_LABELS,
  PREORDER_STATUS_META,
  type PendingPreorderCheckoutContext,
  type PreorderAvailableUnitOption,
  type PreorderDepositMethod,
  type PreorderRecord,
  type ShiftRecord,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import { MessengerActionMenu } from '../../components/MessengerActionMenu';
import { useVisibleLocations } from '../../hooks/useVisibleLocations';
import { QuickPreorderModal } from '../../features/preorders/QuickPreorderModal';
import { EditPreorderModal } from './EditPreorderModal';
import { preorderToReceiptPrintData } from '../../services/printing/presets';
import { printPreorderReceiptA4 } from '../../services/printing/printEngine';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useUrlEntityId } from '../../hooks/useUrlEntityId';
import { useResponsive } from '../../hooks/useResponsive';
import { formatDateTime, formatMoney } from '../../utils/format';

type PreorderTabValue = 'all' | 'waiting' | 'arrived' | 'done' | 'cancelled';

export interface PreordersPageProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
  currentShift: ShiftRecord | null;
  requireShift?: boolean;
  onRequestOpenShift: () => void;
  onIssueInPos: (ctx: PendingPreorderCheckoutContext) => void;
}

function formatDueDateBadge(
  dueDate: string | null,
  highlightOverdueDays = 1,
): { text: string; isOverdue: boolean } | null {
  if (!dueDate) return null;
  const parsed = new Date(`${dueDate}T23:59:59`);
  if (Number.isNaN(parsed.getTime())) return null;
  const diffDays = (Date.now() - parsed.getTime()) / (24 * 60 * 60 * 1000);
  const threshold = Math.max(0, Number(highlightOverdueDays) || 0);
  const isOverdue = threshold === 0 ? diffDays > 0 : diffDays >= threshold;
  const formatted = new Date(`${dueDate}T00:00:00`).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
  });
  return { text: `до ${formatted}`, isOverdue };
}

export function PreordersPage({
  staff,
  currentStore,
  currentShift,
  requireShift = true,
  onRequestOpenShift,
  onIssueInPos,
}: PreordersPageProps) {
  const { isMobile } = useResponsive();
  const { config: moduleConfig, addOption } = useModuleConfig();
  const preordersCfg = moduleConfig.preorders;
  const visibleCancelReasons = useMemo(
    () => getVisibleDictionaryLabels(preordersCfg.dictionaries.cancelReasons),
    [preordersCfg.dictionaries.cancelReasons],
  );
  const perms = usePermissions(staff);
  const columnDesignerEnabled = useFeatureFlag('enableTableColumnDesigner');
  const savedViewsEnabled = useFeatureFlag('enableSavedViews');
  const { isTraineeMode } = useTraineeMode();
  const { columns: preorderCols } = useTableColumnsConfig('preorders');
  const activePreorderCols = useMemo(
    () =>
      columnDesignerEnabled && !isTraineeMode
        ? preorderCols.filter((c) => c.visible)
        : preorderCols,
    [columnDesignerEnabled, isTraineeMode, preorderCols],
  );
  const [activeTab, setActiveTab] = usePersistedState<PreorderTabValue>('crm_page_preorders_tab', 'all');
  const [searchQuery, setSearchQuery] = usePersistedState<string>('crm_page_preorders_search', '');
  const [debouncedPreorderQuery] = useDebouncedValue(searchQuery, 180);
  const [instantPreorderQuery, setInstantPreorderQuery] = useState<string | null>(null);
  const effectivePreorderQuery =
    searchQuery === ''
      ? ''
      : instantPreorderQuery !== null && instantPreorderQuery === searchQuery
        ? instantPreorderQuery
        : debouncedPreorderQuery;
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [urlPreorderId, openPreorderInUrl, closePreorderInUrl] = useUrlEntityId('preorder');
  const [cachedEditingOrder, setCachedEditingOrder] = useState<PreorderRecord | null>(null);
  const setEditingOrder = useCallback(
    (nextOrder: PreorderRecord | null) => {
      if (nextOrder) {
        setCachedEditingOrder(nextOrder);
        openPreorderInUrl(String(nextOrder.id));
      } else {
        setCachedEditingOrder(null);
        closePreorderInUrl();
      }
    },
    [openPreorderInUrl, closePreorderInUrl],
  );
  const [cancellingOrder, setCancellingOrder] = useState<PreorderRecord | null>(null);
  const [refundAmount, setRefundAmount] = useState<number>(0);
  const [refundMethod, setRefundMethod] = useState<PreorderDepositMethod>('cash');
  const [cancelReason, setCancelReason] = useState('');
  const [unitPickerOrder, setUnitPickerOrder] = useState<PreorderRecord | null>(null);
  const [selectedUnitIdForPos, setSelectedUnitIdForPos] = useState<string>('');
  const [unitScanQuery, setUnitScanQuery] = useState<string>('');
  const lastWarnedPreorderEidRef = useRef<string>('');

  const preordersQuery = usePreorders(currentStore?.id ?? null, currentStore?.cashWh ?? null);
  const toggleReadyMutation = useTogglePreorderReady();
  const cancelMutation = useCancelPreorder();

  const { locations: visibleStores, archivedIdsSet } = useVisibleLocations();
  const orders = useMemo(
    () =>
      (preordersQuery.data ?? []).filter(
        (o) => !o.pointId || !archivedIdsSet.has(o.pointId),
      ),
    [preordersQuery.data, archivedIdsSet],
  );

  const editingOrder = useMemo(() => {
    if (!urlPreorderId) return null;
    const found = (preordersQuery.data ?? []).find(
      (o) => String(o.id) === urlPreorderId || String(o.num) === urlPreorderId,
    );
    if (found) return found;
    if (
      !preordersQuery.isSuccess &&
      cachedEditingOrder &&
      String(cachedEditingOrder.id) === urlPreorderId
    ) {
      return cachedEditingOrder;
    }
    return null;
  }, [urlPreorderId, preordersQuery.data, preordersQuery.isSuccess, cachedEditingOrder]);

  useEffect(() => {
    if (!urlPreorderId) return;
    if (preordersQuery.isLoading || preordersQuery.isFetching || !preordersQuery.isSuccess) return;
    if (!editingOrder) {
      setCachedEditingOrder(null);
      closePreorderInUrl();
    }
  }, [
    urlPreorderId,
    preordersQuery.isLoading,
    preordersQuery.isFetching,
    preordersQuery.isSuccess,
    editingOrder,
    closePreorderInUrl,
  ]);

  const tabCounts = useMemo(() => {
    const counts = {
      all: orders.length,
      waiting: 0,
      arrived: 0,
      done: 0,
      cancelled: 0,
      activeDepositsRub: 0,
    };
    for (const o of orders) {
      counts[o.status] += 1;
      if (o.status === 'waiting' || o.status === 'arrived') {
        counts.activeDepositsRub += o.depositPaid;
      }
    }
    return counts;
  }, [orders]);

  const [visibleOrdersCount, setVisibleOrdersCount] = useState(60);
  const filteredOrders = useMemo(() => {
    const q = effectivePreorderQuery.trim();
    return orders.filter((o) => {
      if (activeTab !== 'all' && o.status !== activeTab) return false;
      if (!q) return true;
      return matchPreorderQuery(o, q);
    });
  }, [orders, activeTab, effectivePreorderQuery]);

  const handleMarkArrived = async (order: PreorderRecord, nextReady: boolean) => {
    try {
      await toggleReadyMutation.mutateAsync({
        preorder: order,
        ready: nextReady,
      });
      notifications.show({
        color: nextReady ? 'teal' : 'blue',
        title: nextReady
          ? `Предзаказ №${order.num} готов к выдаче`
          : `Предзаказ №${order.num} возвращён в ожидание`,
        message: nextReady
          ? `${order.displayModelName} · отправьте уведомление клиенту в 1 клик`
          : order.displayModelName,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось обновить статус',
        message: err instanceof Error ? err.message : 'Ошибка обновления предзаказа',
      });
    }
  };

  const handlePrintReceipt = async (order: PreorderRecord) => {
    try {
      const data = preorderToReceiptPrintData(order, currentStore?.name || order.pointName || 'iCase');
      await printPreorderReceiptA4([data]);
    } catch {
      // Уведомление об ошибке показывает printEngine
    }
  };

  const buildCheckoutContext = (
    order: PreorderRecord,
    chosenUnit: PreorderAvailableUnitOption | null,
  ): PendingPreorderCheckoutContext => {
    const parsed = parsePreorderNote(order.rawNote);
    return {
      preorderId: order.id,
      preorderNum: order.num,
      dbStatus: order.dbStatus,
      rawNote: order.rawNote,
      cleanComment: parsed.cleanComment,
      noteMeta: parsed.meta,
      productId: chosenUnit?.productId || order.productId,
      productName: order.displayModelName,
      unitId: chosenUnit?.unitId ?? order.unitId,
      imei: chosenUnit?.imei ?? order.reservedImei,
      serialNo: chosenUnit?.serialNo ?? order.reservedSerialNo,
      trackSerial: order.trackSerial,
      availableStockQty: order.availableStockQty,
      agreedPrice: order.price,
      depositPaid: order.depositPaid,
      customerId: order.customerId,
      customerName: order.customerName,
      customerPhone: order.customerPhoneDisplay !== '—' ? order.customerPhoneDisplay : order.customerPhone,
    };
  };

  const handleIssueClick = (order: PreorderRecord) => {
    if (order.availableUnits.length > 1) {
      const defaultUnit =
        order.availableUnits.find((u) => u.unitId === order.unitId) ?? order.availableUnits[0];
      setSelectedUnitIdForPos(defaultUnit?.unitId ?? '');
      setUnitScanQuery('');
      setUnitPickerOrder(order);
      return;
    }

    const singleUnit =
      order.availableUnits.find((u) => u.unitId === order.unitId) ??
      order.availableUnits[0] ??
      null;
    onIssueInPos(buildCheckoutContext(order, singleUnit));
  };

  const openCancelDialog = (order: PreorderRecord) => {
    setCancellingOrder(order);
    setRefundAmount(order.depositPaid);
    setRefundMethod(order.depositMethod ?? 'cash');
    setCancelReason('');
  };

  const handleConfirmCancel = async () => {
    if (!cancellingOrder || cancelMutation.isPending) return;

    if (refundAmount > 0 && !currentShift && (requireShift || refundMethod === 'cash')) {
      notifications.show({
        color: 'red',
        title: 'Смена закрыта',
        message: 'Откройте кассовую смену перед возвратом предоплаты клиенту',
      });
      onRequestOpenShift();
      return;
    }

    try {
      await cancelMutation.mutateAsync({
        preorderId: cancellingOrder.id,
        refundAmount,
        refundMethod,
        reason: cancelReason.trim() || 'Отмена предзаказа',
      });
      notifications.show({
        color: 'gray',
        title: `Предзаказ №${cancellingOrder.num} отменён`,
        message:
          refundAmount > 0
            ? `Возврат предоплаты ${formatMoney(refundAmount)} отражён в кассовой смене`
            : 'Резерв снят',
      });
      setCancellingOrder(null);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка отмены предзаказа',
        message: err instanceof Error ? err.message : 'Не удалось отменить предзаказ',
      });
    }
  };

  const renderRowActions = (order: PreorderRecord, compact = false) => {
    const isOpen = order.status === 'waiting' || order.status === 'arrived';
    const storeLabel = currentStore?.name || order.pointName || 'iCase';

    return (
      <Group
        gap={6}
        wrap="wrap"
        justify={compact ? 'flex-start' : 'flex-end'}
        onClick={(e) => e.stopPropagation()}
      >
        <Tooltip label="Редактировать карточку предзаказа">
          <ActionIcon
            type="button"
            size="sm"
            variant="default"
            aria-label="Редактировать предзаказ"
            data-testid={`edit-preorder-btn-${order.id}`}
            onClick={(e) => {
              e.stopPropagation();
              setEditingOrder(order);
            }}
          >
            <Pencil size={13} />
          </ActionIcon>
        </Tooltip>

        {order.status === 'waiting' && (
          <Tooltip label="Отметить поступление товара (Готов к выдаче)">
            <Button
              type="button"
              size="compact-xs"
              variant="light"
              color="teal"
              loading={toggleReadyMutation.isPending}
              leftSection={<PackageCheck size={13} />}
              onClick={(e) => {
                e.stopPropagation();
                void handleMarkArrived(order, true);
              }}
            >
              Товар приехал
            </Button>
          </Tooltip>
        )}

        {order.status === 'arrived' && order.manualReady && order.dbStatus === 'waiting' && (
          <Tooltip label="Вернуть статус «В пути / Ожидает»">
            <ActionIcon
              type="button"
              size="sm"
              variant="subtle"
              color="orange"
              aria-label="Вернуть в ожидание"
              onClick={(e) => {
                e.stopPropagation();
                void handleMarkArrived(order, false);
              }}
            >
              <RotateCcw size={13} />
            </ActionIcon>
          </Tooltip>
        )}

        {isOpen && (
          <Button
            type="button"
            size="compact-xs"
            variant="filled"
            color="blue"
            leftSection={<ShoppingCart size={13} />}
            onClick={(e) => {
              e.stopPropagation();
              handleIssueClick(order);
            }}
          >
            Выдать в POS
          </Button>
        )}

        <MessengerActionMenu
          phone={order.customerPhoneDisplay !== '—' ? order.customerPhoneDisplay : order.customerPhone}
          context="preorder"
          defaultTemplateId="preorder_arrived"
          variables={{
            clientName: order.customerName,
            model: order.displayModelName,
            orderNumber: order.num,
            remainingSum: order.remainingAmount,
            sum: order.remainingAmount,
            storeName: storeLabel,
          }}
        />

        <Tooltip label="Печать бланка предзаказа / расписки (А4)">
          <Button
            type="button"
            size="compact-xs"
            variant="default"
            leftSection={<Printer size={13} />}
            onClick={(e) => {
              e.stopPropagation();
              void handlePrintReceipt(order);
            }}
          >
            {compact ? 'Бланк' : 'Печать бланка'}
          </Button>
        </Tooltip>

        {isOpen && (
          <Tooltip label="Отменить предзаказ">
            <Button
              type="button"
              size="compact-xs"
              variant="subtle"
              color="red"
              leftSection={<XCircle size={13} />}
              onClick={(e) => {
                e.stopPropagation();
                openCancelDialog(order);
              }}
            >
              Отменить
            </Button>
          </Tooltip>
        )}
      </Group>
    );
  };

  return (
    <Stack gap="md" className="crm-page-shell">
      {/* Шапка раздела */}
      <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box style={{ minWidth: 0 }}>
            <Group gap="xs" align="center" wrap="wrap">
              <CalendarCheck size={22} color="#2563EB" />
              <Title order={3}>Предзаказы</Title>
              {tabCounts.arrived > 0 && (
                <Badge color="teal" variant="filled" className="tabular-nums">
                  Готовы к выдаче: {tabCounts.arrived}
                </Badge>
              )}
              {tabCounts.waiting > 0 && (
                <Badge color="orange" variant="light" className="tabular-nums">
                  В пути: {tabCounts.waiting}
                </Badge>
              )}
              {tabCounts.activeDepositsRub > 0 && (
                <Badge color="blue" variant="light" className="tabular-nums">
                  Предоплаты: {formatMoney(tabCounts.activeDepositsRub)}
                </Badge>
              )}
            </Group>
            <Text size="xs" c="dimmed" mt={4}>
              Быстрое бронирование товаров под заказ, учёт предоплаты в кассовой смене, печать
              расписки А4, уведомления WhatsApp / Telegram и выдача на POS с зачётом аванса.
            </Text>
          </Box>

          <Group gap="xs" wrap="nowrap">
            {!isMobile && columnDesignerEnabled && (
              <TableColumnsDesignerButton
                tableId="preorders"
                actorName={staff.fullName || staff.email}
                actorRole={perms.roleLabel}
              />
            )}
            <SectionSettingsButton section="preorders" staff={staff} />
            <Tooltip label="Обновить очередь предзаказов">
              <ActionIcon
                variant="default"
                size={38}
                radius="md"
                aria-label="Обновить предзаказы"
                loading={preordersQuery.isFetching}
                onClick={() => void preordersQuery.refetch()}
              >
                <RefreshCw size={16} />
              </ActionIcon>
            </Tooltip>
            <Button
              color="blue"
              leftSection={<Plus size={16} />}
              onClick={() => setCreateModalOpen(true)}
            >
              Оформить предзаказ
            </Button>
          </Group>
        </Group>
      </Paper>

      {/* Вкладки статусов и строка поиска */}
      <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Stack gap="sm">
          <Tabs
            value={activeTab}
            onChange={(val) => setActiveTab((val as PreorderTabValue) || 'all')}
            variant="pills"
            radius="md"
          >
            <Box className="crm-scroll-strip">
              <Tabs.List style={{ flexWrap: 'nowrap', gap: 6 }}>
                <Tabs.Tab value="all">
                  Все{' '}
                  <Badge
                    size="xs"
                    ml={4}
                    variant={activeTab === 'all' ? 'white' : 'light'}
                    color={activeTab === 'all' ? 'blue' : 'gray'}
                    className="tabular-nums"
                  >
                    {tabCounts.all}
                  </Badge>
                </Tabs.Tab>
                <Tabs.Tab value="waiting">
                  В пути / Ожидает{' '}
                  <Badge
                    size="xs"
                    ml={4}
                    variant={activeTab === 'waiting' ? 'white' : 'light'}
                    color={activeTab === 'waiting' ? 'blue' : 'orange'}
                    className="tabular-nums"
                  >
                    {tabCounts.waiting}
                  </Badge>
                </Tabs.Tab>
                <Tabs.Tab value="arrived">
                  Готов к выдаче{' '}
                  <Badge
                    size="xs"
                    ml={4}
                    variant={activeTab === 'arrived' ? 'white' : 'light'}
                    color={activeTab === 'arrived' ? 'blue' : 'teal'}
                    className="tabular-nums"
                  >
                    {tabCounts.arrived}
                  </Badge>
                </Tabs.Tab>
                <Tabs.Tab value="done">
                  Выдан{' '}
                  <Badge
                    size="xs"
                    ml={4}
                    variant={activeTab === 'done' ? 'white' : 'light'}
                    color="blue"
                    className="tabular-nums"
                  >
                    {tabCounts.done}
                  </Badge>
                </Tabs.Tab>
                <Tabs.Tab value="cancelled">
                  Отменён{' '}
                  <Badge
                    size="xs"
                    ml={4}
                    variant={activeTab === 'cancelled' ? 'white' : 'light'}
                    color={activeTab === 'cancelled' ? 'blue' : 'gray'}
                    className="tabular-nums"
                  >
                    {tabCounts.cancelled}
                  </Badge>
                </Tabs.Tab>
              </Tabs.List>
            </Box>
          </Tabs>

          <TextInput
            size="sm"
            placeholder="Поиск по № ПЗ, имени или телефону клиента, модели или IMEI…"
            leftSection={<Search size={16} color="#64748B" />}
            rightSection={
              searchQuery ? (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  aria-label="Очистить фильтр"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={14} />
                </ActionIcon>
              ) : undefined
            }
            value={searchQuery}
            onChange={(e) => {
              const val = e.currentTarget.value;
              setSearchQuery(val);
              const trimmed = val.trim();
              if (!trimmed) {
                lastWarnedPreorderEidRef.current = '';
              } else if (
                isEsimEidBarcode(trimmed) &&
                lastWarnedPreorderEidRef.current !== trimmed
              ) {
                lastWarnedPreorderEidRef.current = trimmed;
                notifications.show({
                  color: 'orange',
                  title: 'Отсканирован 32-значный EID чипа eSIM',
                  message:
                    'Для поиска предзаказа отсканируйте 15-значный штрихкод IMEI или серийный номер S/N с коробки.',
                });
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                setInstantPreorderQuery(e.currentTarget.value);
              }
            }}
          />

          {savedViewsEnabled && (
            <SavedViewsBar
              scope="preorders"
              actorName={staff.fullName || staff.email}
              actorRole={perms.roleLabel}
              currentFilters={{
                searchQuery,
                activeTab,
              }}
              onApplyView={(f) => {
                if (f.searchQuery !== undefined) setSearchQuery(f.searchQuery);
                if (f.activeTab !== undefined) setActiveTab(f.activeTab as PreorderTabValue);
              }}
            />
          )}
        </Stack>
      </Paper>

      {preordersQuery.isError && (
        <Alert color="red" variant="light" icon={<AlertCircle size={18} />} title="Ошибка загрузки">
          {preordersQuery.error instanceof Error
            ? preordersQuery.error.message
            : 'Не удалось загрузить список предзаказов'}
        </Alert>
      )}

      {/* Контент: загрузка / пусто / карточки (мобильный) / таблица (десктоп) */}
      {preordersQuery.isLoading ? (
        <Stack gap="xs">
          {Array.from({ length: 4 }).map((_, i) => (
            <Paper key={i} p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
              <Skeleton height={18} width="45%" mb="xs" />
              <Skeleton height={14} width="72%" />
            </Paper>
          ))}
        </Stack>
      ) : filteredOrders.length === 0 ? (
        <Paper p="xl" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack align="center" gap="xs" py="md">
            <CalendarCheck size={36} color="#94A3B8" />
            <Text fw={600} size="sm" ta="center">
              {searchQuery || activeTab !== 'all'
                ? 'По выбранным фильтрам предзаказов не найдено'
                : 'Предзаказов пока нет — оформите первый заказ за 2 клика'}
            </Text>
            <Group gap="xs" justify="center" wrap="wrap">
              {(searchQuery || activeTab !== 'all') && (
                <Button
                  size="xs"
                  variant="light"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveTab('all');
                  }}
                >
                  Сбросить фильтры
                </Button>
              )}
              <Button
                size="xs"
                color="blue"
                leftSection={<Plus size={14} />}
                onClick={() => setCreateModalOpen(true)}
              >
                Оформить предзаказ
              </Button>
            </Group>
          </Stack>
        </Paper>
      ) : isMobile ? (
        <Stack gap="xs">
          {filteredOrders.slice(0, visibleOrdersCount).map((order) => {
            const statusMeta = PREORDER_STATUS_META[order.status] ?? PREORDER_STATUS_META.waiting;
            const dueMeta = formatDueDateBadge(order.dueDate, preordersCfg.logic.highlightOverdueDays);

            return (
              <Paper
                key={order.id}
                p="sm"
                data-testid={`preorder-card-${order.id}`}
                onClick={() => setEditingOrder(order)}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  cursor: 'pointer',
                }}
              >
                <Stack gap={8}>
                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    <Group gap={6} wrap="wrap">
                      <Text fw={800} size="sm" className="tabular-nums">
                        {order.num}
                      </Text>
                      <Badge size="sm" variant="light" color={statusMeta.color}>
                        {statusMeta.label}
                      </Badge>
                      {dueMeta && (
                        <Badge
                          size="xs"
                          variant="outline"
                          color={
                            dueMeta.isOverdue && order.status === 'waiting' ? 'red' : 'gray'
                          }
                          className="tabular-nums"
                        >
                          {dueMeta.text}
                        </Badge>
                      )}
                    </Group>
                    <Text size="11px" c="dimmed" className="tabular-nums">
                      {formatDateTime(order.createdAt)}
                    </Text>
                  </Group>

                  <Box>
                    <Text fw={700} size="sm" lineClamp={2}>
                      {order.displayModelName}
                    </Text>
                    {order.reservedImei && (
                      <Text size="11px" c="teal.7" fw={600} className="mono-imei">
                        Резерв IMEI: {order.reservedImei}
                      </Text>
                    )}
                    {order.comment && (
                      <Text size="xs" c="dimmed" lineClamp={2} mt={2}>
                        {order.comment}
                      </Text>
                    )}
                  </Box>

                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    <Box style={{ minWidth: 0 }}>
                      <Text size="xs" fw={600} lineClamp={1}>
                        {order.customerName}
                      </Text>
                      <Text size="xs" c="dimmed" className="tabular-nums">
                        {order.customerPhoneDisplay}
                      </Text>
                    </Box>
                  </Group>

                  <SimpleGrid
                    cols={3}
                    spacing={6}
                    p={8}
                    style={{
                      backgroundColor: '#F8FAFC',
                      borderRadius: 8,
                      border: '1px solid #E2E8F0',
                    }}
                  >
                    <Box>
                      <Text size="10px" c="dimmed">
                        Цена
                      </Text>
                      <Text size="xs" fw={700} className="tabular-nums">
                        {formatMoney(order.price)}
                      </Text>
                    </Box>
                    <Box>
                      <Text size="10px" c="dimmed">
                        Предоплата
                      </Text>
                      <Text
                        size="xs"
                        fw={700}
                        c={order.depositPaid > 0 ? 'teal.7' : 'dimmed'}
                        className="tabular-nums"
                      >
                        {formatMoney(order.depositPaid)}
                      </Text>
                    </Box>
                    <Box>
                      <Text size="10px" c="dimmed">
                        К доплате
                      </Text>
                      <Text size="xs" fw={800} c="blue.7" className="tabular-nums">
                        {formatMoney(order.remainingAmount)}
                      </Text>
                    </Box>
                  </SimpleGrid>

                  {renderRowActions(order, true)}
                </Stack>
              </Paper>
            );
          })}
          {filteredOrders.length > visibleOrdersCount && (
            <Button
              variant="light"
              color="gray"
              size="xs"
              fullWidth
              onClick={() => setVisibleOrdersCount((prev) => prev + 60)}
            >
              Показать ещё ({Math.min(60, filteredOrders.length - visibleOrdersCount)} из{' '}
              {filteredOrders.length - visibleOrdersCount})
            </Button>
          )}
        </Stack>
      ) : (
        <Paper style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', overflow: 'hidden' }}>
          <Table.ScrollContainer minWidth={920}>
            <Table verticalSpacing="sm" horizontalSpacing="sm" highlightOnHover>
              <Table.Thead style={{ backgroundColor: '#F8FAFC' }}>
                <Table.Tr>
                  {activePreorderCols.map((col) => {
                    const rightAligned =
                      col.id === 'price' ||
                      col.id === 'deposit' ||
                      col.id === 'remaining' ||
                      col.id === 'actions';
                    return (
                      <Table.Th
                        key={col.id}
                        ta={rightAligned ? 'right' : undefined}
                        style={{
                          whiteSpace:
                            rightAligned || col.id === 'status' ? 'nowrap' : undefined,
                          minWidth: col.id === 'status' ? 112 : undefined,
                        }}
                      >
                        {col.label}
                      </Table.Th>
                    );
                  })}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {filteredOrders.slice(0, visibleOrdersCount).map((order) => {
                  const statusMeta =
                    PREORDER_STATUS_META[order.status] ?? PREORDER_STATUS_META.waiting;
                  const dueMeta = formatDueDateBadge(
                    order.dueDate,
                    preordersCfg.logic.highlightOverdueDays,
                  );

                  return (
                    <Table.Tr
                      key={order.id}
                      data-testid={`preorder-row-${order.id}`}
                      onClick={() => setEditingOrder(order)}
                      style={{ cursor: 'pointer' }}
                    >
                      {activePreorderCols.map((col) => {
                        switch (col.id) {
                          case 'numDate':
                            return (
                              <Table.Td key={col.id}>
                                <Text fw={700} size="xs" className="tabular-nums">
                                  {order.num}
                                </Text>
                                <Text size="11px" c="dimmed" className="tabular-nums">
                                  {formatDateTime(order.createdAt)}
                                </Text>
                                {dueMeta && (
                                  <Badge
                                    size="xs"
                                    mt={3}
                                    variant="outline"
                                    color={
                                      dueMeta.isOverdue && order.status === 'waiting'
                                        ? 'red'
                                        : 'gray'
                                    }
                                    className="tabular-nums"
                                  >
                                    {dueMeta.text}
                                  </Badge>
                                )}
                              </Table.Td>
                            );
                          case 'client':
                            return (
                              <Table.Td key={col.id}>
                                <Text fw={600} size="xs" lineClamp={1}>
                                  {order.customerName}
                                </Text>
                                <Text size="11px" c="dimmed" className="tabular-nums">
                                  {order.customerPhoneDisplay}
                                </Text>
                              </Table.Td>
                            );
                          case 'product':
                            return (
                              <Table.Td key={col.id} maw={260}>
                                <Text fw={600} size="xs" lineClamp={2}>
                                  {order.displayModelName}
                                </Text>
                                {order.reservedImei && (
                                  <Text size="11px" c="teal.7" fw={600} className="mono-imei">
                                    IMEI: {order.reservedImei}
                                  </Text>
                                )}
                                {order.comment && (
                                  <Text size="11px" c="dimmed" lineClamp={1}>
                                    {order.comment}
                                  </Text>
                                )}
                              </Table.Td>
                            );
                          case 'price':
                            return (
                              <Table.Td key={col.id} ta="right">
                                <Text size="xs" fw={600} className="tabular-nums">
                                  {formatMoney(order.price)}
                                </Text>
                              </Table.Td>
                            );
                          case 'deposit':
                            return (
                              <Table.Td key={col.id} ta="right">
                                <Text
                                  size="xs"
                                  fw={700}
                                  c={order.depositPaid > 0 ? 'teal.7' : 'dimmed'}
                                  className="tabular-nums"
                                >
                                  {formatMoney(order.depositPaid)}
                                </Text>
                                {order.depositPaid > 0 && order.depositMethod && (
                                  <Text size="10px" c="dimmed">
                                    {PREORDER_PAYMENT_METHOD_LABELS[order.depositMethod]}
                                  </Text>
                                )}
                              </Table.Td>
                            );
                          case 'remaining':
                            return (
                              <Table.Td key={col.id} ta="right">
                                <Text size="xs" fw={800} c="blue.7" className="tabular-nums">
                                  {formatMoney(order.remainingAmount)}
                                </Text>
                              </Table.Td>
                            );
                          case 'status':
                            return (
                              <Table.Td key={col.id} style={{ whiteSpace: 'nowrap' }}>
                                <Badge
                                  size="sm"
                                  variant="light"
                                  color={statusMeta.color}
                                  styles={{
                                    root: { flexShrink: 0 },
                                    label: { whiteSpace: 'nowrap', overflow: 'visible' },
                                  }}
                                >
                                  {statusMeta.label}
                                </Badge>
                                {order.fulfilledSaleNum && (
                                  <Text size="10px" c="dimmed" mt={2} className="tabular-nums">
                                    Чек №{order.fulfilledSaleNum}
                                  </Text>
                                )}
                              </Table.Td>
                            );
                          case 'actions':
                          default:
                            return (
                              <Table.Td key={col.id} ta="right">
                                {renderRowActions(order, false)}
                              </Table.Td>
                            );
                        }
                      })}
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {filteredOrders.length > visibleOrdersCount && (
            <Group justify="center" p="sm" style={{ borderTop: '1px solid #E2E8F0' }}>
              <Button
                variant="light"
                color="blue"
                size="xs"
                onClick={() => setVisibleOrdersCount((prev) => prev + 60)}
              >
                Показать ещё ({Math.min(60, filteredOrders.length - visibleOrdersCount)} из{' '}
                {filteredOrders.length - visibleOrdersCount})
              </Button>
            </Group>
          )}
        </Paper>
      )}

      {/* Модалка просмотра и редактирования карточки предзаказа */}
      <EditPreorderModal
        order={editingOrder}
        opened={Boolean(editingOrder)}
        staff={staff}
        stores={visibleStores}
        currentStore={currentStore}
        currentShift={currentShift}
        requireShift={requireShift}
        onClose={() => setEditingOrder(null)}
        onRequestOpenShift={onRequestOpenShift}
        onRequestCancel={(target) => openCancelDialog(target)}
        onIssueInPos={(target) => handleIssueClick(target)}
      />

      {/* Модалка оформления нового предзаказа */}
      <QuickPreorderModal
        opened={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        currentStore={currentStore}
        currentShift={currentShift}
        requireShift={requireShift}
        onRequestOpenShift={onRequestOpenShift}
      />

      {/* Модалка выбора поступившего IMEI перед выдачей в POS */}
      <SafeModal
        opened={Boolean(unitPickerOrder)}
        onClose={() => setUnitPickerOrder(null)}
        fullScreen={isMobile}
        centered
        size="md"
        title={
          <Group gap="xs">
            <CheckCircle2 size={18} color="#0D9488" />
            <Text fw={700} size="md">
              Выберите экземпляр для выдачи ({unitPickerOrder?.num})
            </Text>
          </Group>
        }
      >
        {unitPickerOrder && (
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              На складе найдено несколько экземпляров «{unitPickerOrder.displayModelName}».
              Отсканируйте штрихкод IMEI / S/N с коробки или выберите вручную:
            </Text>

            <TextInput
              size="sm"
              data-autofocus
              leftSection={<Search size={15} color="#64748B" />}
              placeholder="Сканируйте IMEI / IMEI 2 / S/N с коробки…"
              value={unitScanQuery}
              onChange={(e) => {
                const val = e.currentTarget.value;
                setUnitScanQuery(val);
                const trimmed = val.trim();
                if (!trimmed) return;
                if (isEsimEidBarcode(trimmed)) {
                  notifications.show({
                    color: 'orange',
                    title: 'Это 32-значный EID чипа eSIM',
                    message: 'Отсканируйте 15-значный IMEI или серийный номер S/N с коробки.',
                  });
                  setUnitScanQuery('');
                  return;
                }
                const exactHit = findMatchingPreorderUnitByScan(
                  unitPickerOrder.availableUnits,
                  trimmed,
                  false,
                );
                if (exactHit) {
                  setSelectedUnitIdForPos(exactHit.unitId);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const hit = findMatchingPreorderUnitByScan(
                    unitPickerOrder.availableUnits,
                    unitScanQuery,
                    true,
                  );
                  if (hit) {
                    setSelectedUnitIdForPos(hit.unitId);
                  }
                }
              }}
              rightSection={
                unitScanQuery ? (
                  <ActionIcon
                    size="xs"
                    variant="subtle"
                    color="gray"
                    aria-label="Очистить скан"
                    onClick={() => setUnitScanQuery('')}
                  >
                    <X size={13} />
                  </ActionIcon>
                ) : undefined
              }
            />

            <Radio.Group value={selectedUnitIdForPos} onChange={setSelectedUnitIdForPos}>
              <Stack gap="xs">
                {unitPickerOrder.availableUnits.map((u) => (
                  <Paper
                    key={u.unitId}
                    p="xs"
                    style={{
                      border:
                        selectedUnitIdForPos === u.unitId
                          ? '1px solid #2563EB'
                          : '1px solid #E2E8F0',
                      backgroundColor: selectedUnitIdForPos === u.unitId ? '#EFF6FF' : '#FFFFFF',
                      cursor: 'pointer',
                    }}
                    onClick={() => setSelectedUnitIdForPos(u.unitId)}
                  >
                    <Group justify="space-between" wrap="nowrap">
                      <Radio
                        value={u.unitId}
                        label={
                          <Box>
                            <Text size="xs" fw={700} className="mono-imei">
                              {u.imei || u.serialNo || u.unitId.slice(0, 8)}
                            </Text>
                            {u.imei2 && u.imei2 !== u.imei && (
                              <Text size="11px" c="dimmed" className="mono-imei">
                                IMEI 2: {u.imei2}
                              </Text>
                            )}
                          </Box>
                        }
                      />
                      <Badge
                        size="xs"
                        variant="light"
                        color={u.status === 'reserved' ? 'teal' : 'blue'}
                      >
                        {u.status === 'reserved' ? 'В резерве под заказ' : 'Свободен на складе'}
                      </Badge>
                    </Group>
                  </Paper>
                ))}
              </Stack>
            </Radio.Group>

            <Group justify="flex-end" gap="xs" grow={isMobile} className="crm-sticky-modal-footer">
              <Button variant="default" onClick={() => setUnitPickerOrder(null)}>
                Отмена
              </Button>
              <Button
                color="blue"
                leftSection={<ShoppingCart size={15} />}
                onClick={() => {
                  const chosen =
                    unitPickerOrder.availableUnits.find((u) => u.unitId === selectedUnitIdForPos) ??
                    unitPickerOrder.availableUnits[0] ??
                    null;
                  const ctx = buildCheckoutContext(unitPickerOrder, chosen);
                  setUnitPickerOrder(null);
                  onIssueInPos(ctx);
                }}
              >
                Перенести в POS-чек
              </Button>
            </Group>
          </Stack>
        )}
      </SafeModal>

      {/* Модалка отмены предзаказа с предупреждением о возврате предоплаты */}
      <SafeModal
        opened={Boolean(cancellingOrder)}
        onClose={() => setCancellingOrder(null)}
        fullScreen={isMobile}
        centered
        size="md"
        title={
          <Group gap="xs">
            <AlertTriangle size={18} color="#DC2626" />
            <Text fw={700} size="md">
              Отмена предзаказа {cancellingOrder?.num}
            </Text>
          </Group>
        }
      >
        {cancellingOrder && (
          <Stack gap="sm">
            {cancellingOrder.depositPaid > 0 ? (
              <Alert color="orange" variant="light" icon={<AlertTriangle size={18} />}>
                <Text size="xs" fw={600}>
                  Внимание: по предзаказу внесена предоплата{' '}
                  <span className="tabular-nums">{formatMoney(cancellingOrder.depositPaid)}</span>.
                  Не забудьте вернуть средства клиенту — операция возврата будет записана в текущую
                  кассовую смену.
                </Text>
              </Alert>
            ) : (
              <Text size="xs" c="dimmed">
                Предзаказ «{cancellingOrder.displayModelName}» оформлен без предоплаты. При отмене
                резерв товара будет снят.
              </Text>
            )}

            {cancellingOrder.depositPaid > 0 && (
              <>
                <MoneyInput
                  size="sm"
                  label="Сумма возврата предоплаты клиенту (₽)"
                  min={0}
                  max={cancellingOrder.depositPaid}
                  decimalScale={2}
                  hideControls
                  value={refundAmount}
                  onChange={(safeVal) => setRefundAmount(safeVal)}
                />

                {refundAmount > 0 && (
                  <Box>
                    <Text size="xs" fw={500} mb={4}>
                      Способ возврата
                    </Text>
                    <SegmentedControl
                      fullWidth
                      size="xs"
                      value={refundMethod}
                      onChange={(val) => setRefundMethod(val as PreorderDepositMethod)}
                      data={[
                        { value: 'cash', label: 'Наличные' },
                        { value: 'card', label: 'Карта' },
                        { value: 'sbp', label: 'СБП' },
                      ]}
                    />
                  </Box>
                )}
              </>
            )}

            <Stack gap={6}>
              <CreatableSelect
                size="sm"
                label="Причина отмены"
                clearable
                placeholder="Выберите или введите причину отмены…"
                data={visibleCancelReasons}
                value={cancelReason}
                onChange={(val) => setCancelReason(val ?? '')}
                onCreateOption={(newReason) =>
                  addOption('preorders', 'cancelReasons', newReason)
                }
                data-testid="preorder-cancel-reason-select"
              />
              {preordersCfg.toggles.showPreorderCancelChips && (
                <EditableChipGroup
                  options={visibleCancelReasons}
                  value={cancelReason}
                  allowDeselect
                  activeColor="red"
                  addButtonLabel="+ Своя"
                  inputPlaceholder="Своя причина…"
                  onChange={(val) => setCancelReason(val)}
                  onCreateOption={(newReason) =>
                    addOption('preorders', 'cancelReasons', newReason)
                  }
                  data-testid="preorder-cancel-reason-chips"
                />
              )}
            </Stack>

            <Group justify="flex-end" gap="xs" grow={isMobile} className="crm-sticky-modal-footer">
              <Button variant="default" onClick={() => setCancellingOrder(null)}>
                Назад
              </Button>
              <Button
                color="red"
                loading={cancelMutation.isPending}
                onClick={() => void handleConfirmCancel()}
              >
                {refundAmount > 0
                  ? `Отменить и вернуть ${formatMoney(refundAmount)}`
                  : 'Подтвердить отмену'}
              </Button>
            </Group>
          </Stack>
        )}
      </SafeModal>
    </Stack>
  );
}
