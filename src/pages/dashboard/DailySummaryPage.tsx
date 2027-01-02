import { isOwnerOrAdminUser } from '../../auth/permissions';
import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  NumberInput,
  Paper,
  Progress,
  Radio,
  ScrollArea,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  Clock,
  BookmarkCheck,
  CalendarCheck,
  CheckCircle2,
  ExternalLink,
  Flame,
  LayoutDashboard,
  PackagePlus,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingCart,
  Store,
  TrendingUp,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useAnalyticsData } from '../../api/analytics';
import { findMatchingPreorderUnitByScan, parsePreorderNote, usePreorders } from '../../api/preorders';
import { isEsimEidBarcode } from '../../utils/barcodeClassifier';
import { useRepairsList } from '../../api/repairs';
import { useReceiptsList } from '../../api/shifts';
import { setStockUnitStatus, useStockList } from '../../api/stock';
import {
  REPAIR_STATUS_META,
  type PendingPreorderCheckoutContext,
  type PreorderAvailableUnitOption,
  type PreorderRecord,
  type RepairRecord,
  type ShiftRecord,
  type StaffProfile,
  type StockRow,
  type StorePoint,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useModuleConfig } from '../../core/config';
import { SectionSettingsButton } from '../../core/ui';
import { MessengerActionMenu } from '../../components/MessengerActionMenu';
import { useDailyRevenuePlan } from '../../services/dailyPlanStorage';
import { useVisibleLocations } from '../../hooks/useVisibleLocations';
import { QuickPreorderModal } from '../../features/preorders/QuickPreorderModal';
import { CashOutModal } from '../../features/shifts/CashOutModal';
import { useShiftCashOutSummary } from '../../services/cashOutService';
import { computeOperationsControlAlerts } from '../../services/operationsAlerts';
import {
  isReservationExpired,
  loadStockReservationsMap,
  removeStockReservation,
  STOCK_RESERVATIONS_UPDATED_EVENT,
  type StockReservationRecord,
  type StockReservationsMap,
} from '../../services/stock/stockReservations';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney, fromKopeks, toKopeks } from '../../utils/format';

export interface DailySummaryPageProps {
  staff: StaffProfile;
  stores: StorePoint[];
  currentStore: StorePoint | null;
  currentShift: ShiftRecord | null;
  onSelectStore: (storeId: string) => void;
  onRequestOpenShift: () => void;
  onOpenPos: () => void;
  onOpenStockReceive: () => void;
  onOpenWarrantyChecker: () => void;
  onIssuePreorderInPos: (ctx: PendingPreorderCheckoutContext) => void;
  onOpenRepairOrder: (repairId: string) => void;
  onOpenStockItem: (row: StockRow | null, fallbackSearch?: string) => void;
}

function getTodayIsoDateLocal(now = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatRussianFullDate(now = new Date()): string {
  return now.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function classifyDueDateUrgency(
  dueDateRaw: string | null | undefined,
  todayIso: string,
): 'overdue' | 'today' | 'future' | 'none' {
  if (!dueDateRaw) return 'none';
  const clean = String(dueDateRaw).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 'none';
  if (clean < todayIso) return 'overdue';
  if (clean === todayIso) return 'today';
  return 'future';
}

function classifyReservationUrgency(
  expiresAtIso: string,
  nowMs: number,
  todayIso: string,
): { urgency: 'expired' | 'today' | 'active'; label: string; color: string } {
  const dt = new Date(expiresAtIso);
  if (Number.isNaN(dt.getTime())) {
    return { urgency: 'active', label: 'В резерве', color: 'blue' };
  }
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  if (dt.getTime() <= nowMs) {
    const dd = String(dt.getDate()).padStart(2, '0');
    const mo = String(dt.getMonth() + 1).padStart(2, '0');
    return { urgency: 'expired', label: `Просрочен (${dd}.${mo} ${hh}:${mm})`, color: 'red' };
  }
  const expIso = getTodayIsoDateLocal(dt);
  if (expIso === todayIso) {
    return { urgency: 'today', label: `Истекает сегодня до ${hh}:${mm}`, color: 'yellow' };
  }
  const dd = String(dt.getDate()).padStart(2, '0');
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  return { urgency: 'active', label: `Резерв до ${dd}.${mo} ${hh}:${mm}`, color: 'blue' };
}

function CalmEmptyState() {
  return (
    <Paper
      p="md"
      radius="md"
      style={{
        backgroundColor: '#F8FAFC',
        border: '1px dashed #CBD5E1',
      }}
    >
      <Group gap="xs" justify="center" align="center" py="xs">
        <CheckCircle2 size={18} color="#0D9488" />
        <Text size="xs" fw={600} c="dimmed">
          Всё спокойно — горящих задач нет
        </Text>
      </Group>
    </Paper>
  );
}

export function DailySummaryPage({
  staff,
  stores,
  currentStore,
  currentShift,
  onSelectStore,
  onRequestOpenShift,
  onOpenPos,
  onOpenStockReceive,
  onOpenWarrantyChecker,
  onIssuePreorderInPos,
  onOpenRepairOrder,
  onOpenStockItem,
}: DailySummaryPageProps) {
  const { isMobile } = useResponsive();
  const queryClient = useQueryClient();
  const perms = usePermissions(staff);
  const { config: moduleConfig } = useModuleConfig();
  const summaryCfg = moduleConfig.summary;
  const { locations: visibleStores, config: locConfig, archivedIdsSet } = useVisibleLocations(stores);
  const archivedIds = locConfig.archivedIds;

  const [cashOutModalOpen, setCashOutModalOpen] = useState(false);
  const [quickPreorderOpen, setQuickPreorderOpen] = useState(false);
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planInputValue, setPlanInputValue] = useState<number>(150_000);
  const [unitPickerOrder, setUnitPickerOrder] = useState<PreorderRecord | null>(null);
  const [selectedUnitIdForPos, setSelectedUnitIdForPos] = useState<string>('');
  const [unitScanQuery, setUnitScanQuery] = useState<string>('');
  const [reservationsMap, setReservationsMap] = useState<StockReservationsMap>(() =>
    loadStockReservationsMap(),
  );

  useEffect(() => {
    const syncReservations = () => setReservationsMap(loadStockReservationsMap());
    window.addEventListener(STOCK_RESERVATIONS_UPDATED_EVENT, syncReservations);
    window.addEventListener('storage', syncReservations);
    window.addEventListener('crm-config-backup-applied', syncReservations);
    return () => {
      window.removeEventListener(STOCK_RESERVATIONS_UPDATED_EVENT, syncReservations);
      window.removeEventListener('storage', syncReservations);
      window.removeEventListener('crm-config-backup-applied', syncReservations);
    };
  }, []);

  const canSwitchStore =
    isOwnerOrAdminUser(staff) || !staff.pointId || visibleStores.length > 1;
  const sellerLockedSingleStore = perms.isBoundToAssignedPoint;

  // Строгий RBAC для маржи и редактирования дневного плана выручки
  const canSeeMargin =
    summaryCfg.toggles.showMarginWidget &&
    perms.canViewCostPrice &&
    (perms.canViewCostPrice || perms.canViewAnalytics);
  const canEditDailyPlan =
    (perms.canViewCostPrice || perms.canViewAnalytics) &&
    (perms.canViewAnalytics || perms.canManageSettings);

  const { planAmountRub: storedPlanAmountRub, updatePlan } = useDailyRevenuePlan(currentStore?.id);
  const planAmountRub =
    summaryCfg.logic.dailyRevenueTarget > 0
      ? summaryCfg.logic.dailyRevenueTarget
      : storedPlanAmountRub;
  const { summary: drawerSummary } = useShiftCashOutSummary(currentShift, currentStore?.id);

  // Запросы операционных данных текущей активной точки
  const canSeeShifts = perms.canAccessSection('shifts');
  const canSeePreorders = perms.canAccessSection('preorders');
  const canSeeRepairs = perms.canAccessSection('repairs') && summaryCfg.toggles.showActiveRepairsWidget;
  const canSeeStock = perms.canAccessSection('stock') && summaryCfg.toggles.showStockValueWidget;

  const todayReceiptsQuery = useReceiptsList({
    pointId: canSeeShifts ? (currentStore?.id ?? null) : null,
    cashWhId: currentStore?.cashWh ?? null,
    shiftId: currentShift?.id ?? null,
    period: 'today',
    pointName: currentStore?.name,
    staff,
  });

  const preordersQuery = usePreorders(
    canSeePreorders ? (currentStore?.id ?? null) : null,
    currentStore?.cashWh ?? null,
  );

  const repairsEnabled = Boolean(canSeeRepairs && (currentStore?.id || visibleStores.length === 0));
  const repairsQuery = useRepairsList(
    canSeeRepairs ? (currentStore?.id ?? null) : null,
    visibleStores,
    repairsEnabled,
  );

  const stockQuery = useStockList(staff);

  const opsAlerts = useMemo(
    () =>
      computeOperationsControlAlerts({
        repairs: repairsQuery.data ?? [],
        preorders: preordersQuery.data ?? [],
        stockRows: stockQuery.data?.rows ?? [],
      }),
    [repairsQuery.data, preordersQuery.data, stockQuery.data?.rows],
  );

  const analyticsToday = useAnalyticsData({
    period: 'today',
    locationId: currentStore?.id ?? 'all',
    staff,
    stores: visibleStores,
    archivedIds,
  });

  const todayIso = getTodayIsoDateLocal();
  const formattedToday = useMemo(() => formatRussianFullDate(), []);

  // KPI 1 & 2: Выручка сегодня, Чеки сегодня, Средний чек
  const todayKpis = useMemo(() => {
    const receipts = (todayReceiptsQuery.data ?? []).filter(
      (r) => !r.pointId || !archivedIdsSet.has(r.pointId),
    );
    if (receipts.length > 0) {
      let netRevK = 0;
      let validCount = 0;
      for (const rec of receipts) {
        const net = Math.max(0, toKopeks(rec.total) - toKopeks(rec.returnedAmountTotal));
        netRevK += net;
        if (rec.status !== 'returned') {
          validCount += 1;
        }
      }
      const revenueRub = fromKopeks(netRevK);
      const avgRub = validCount > 0 ? fromKopeks(Math.round(netRevK / validCount)) : 0;
      return {
        revenueRub,
        receiptsCount: validCount,
        averageCheckRub: avgRub,
      };
    }

    // Fallback на метрики открытой смены или аналитики за сегодня
    const shiftRev = currentShift?.metrics?.revenueTotal ?? 0;
    const shiftCnt = currentShift?.metrics?.receiptsCount ?? 0;
    const shiftAvg = currentShift?.metrics?.averageCheck ?? 0;
    if (shiftRev > 0 || shiftCnt > 0) {
      return {
        revenueRub: shiftRev,
        receiptsCount: shiftCnt,
        averageCheckRub: shiftAvg,
      };
    }

    return {
      revenueRub: analyticsToday.data.kpis.revenue,
      receiptsCount: analyticsToday.data.kpis.receiptsCount,
      averageCheckRub: analyticsToday.data.kpis.averageCheck,
    };
  }, [todayReceiptsQuery.data, archivedIdsSet, currentShift, analyticsToday.data.kpis]);

  const planCompletionPct = useMemo(() => {
    if (planAmountRub <= 0) return 0;
    return Math.min(100, Math.round((todayKpis.revenueRub / planAmountRub) * 100));
  }, [todayKpis.revenueRub, planAmountRub]);

  const todayMarginRub = canSeeMargin ? (analyticsToday.data.kpis.marginRub ?? 0) : null;

  // Карточка 1: Предзаказы (сначала Готовы к выдаче, затем Просрочены / Ожидаются сегодня)
  const operationalPreorders = useMemo(() => {
    const all = (preordersQuery.data ?? []).filter(
      (o) => !o.pointId || !archivedIdsSet.has(o.pointId),
    );
    const items: Array<{
      order: PreorderRecord;
      badgeLabel: string;
      badgeColor: string;
      priority: number;
    }> = [];

    for (const order of all) {
      if (order.status === 'arrived') {
        items.push({
          order,
          badgeLabel: 'Готов к выдаче',
          badgeColor: 'teal',
          priority: 1,
        });
      } else if (order.status === 'waiting') {
        const urgency = classifyDueDateUrgency(order.dueDate, todayIso);
        if (urgency === 'overdue') {
          items.push({
            order,
            badgeLabel: 'Просрочен',
            badgeColor: 'red',
            priority: 2,
          });
        } else if (urgency === 'today') {
          items.push({
            order,
            badgeLabel: 'Ожидается сегодня',
            badgeColor: 'orange',
            priority: 3,
          });
        }
      }
    }

    return items.sort((a, b) => a.priority - b.priority);
  }, [preordersQuery.data, archivedIdsSet, todayIso]);

  // Карточка 2: Ремонты (сначала Готовы к выдаче, затем Просрочены / В работе)
  const operationalRepairs = useMemo(() => {
    const all = (repairsQuery.data ?? []).filter(
      (r) =>
        (!r.pointId || !archivedIdsSet.has(r.pointId)) &&
        (!currentStore?.id || !r.pointId || r.pointId === currentStore.id),
    );

    const items: Array<{
      repair: RepairRecord;
      badgeLabel: string;
      badgeColor: string;
      priority: number;
      isHot: boolean;
    }> = [];

    for (const rep of all) {
      if (rep.status === 'done' || rep.status === 'cancel') continue;
      if (rep.status === 'ready') {
        items.push({
          repair: rep,
          badgeLabel: 'Готов к выдаче',
          badgeColor: 'teal',
          priority: 1,
          isHot: true,
        });
        continue;
      }

      const urgency = classifyDueDateUrgency(rep.dueDate, todayIso);
      const statusMeta = REPAIR_STATUS_META[rep.status];
      if (urgency === 'overdue') {
        items.push({
          repair: rep,
          badgeLabel: `Просрочен · ${statusMeta.label}`,
          badgeColor: 'red',
          priority: 2,
          isHot: true,
        });
      } else if (urgency === 'today') {
        items.push({
          repair: rep,
          badgeLabel: `Срок сегодня · ${statusMeta.label}`,
          badgeColor: 'orange',
          priority: 3,
          isHot: true,
        });
      } else {
        items.push({
          repair: rep,
          badgeLabel: statusMeta.label,
          badgeColor: statusMeta.color,
          priority: 4,
          isHot: false,
        });
      }
    }

    return items.sort((a, b) => a.priority - b.priority);
  }, [repairsQuery.data, archivedIdsSet, currentStore?.id, todayIso]);

  // Карточка 3: Резервы IMEI (с подсветкой истекающих сегодня и просроченных)
  const operationalReservations = useMemo(() => {
    const stockRows = stockQuery.data?.rows ?? [];
    const rowByUnitId = new Map<string, StockRow>();
    const rowByRowId = new Map<string, StockRow>();
    for (const r of stockRows) {
      rowByRowId.set(r.rowId, r);
      if (r.unitId) rowByUnitId.set(r.unitId, r);
    }

    const nowMs = Date.now();
    const list: Array<{
      storageKey: string;
      record: StockReservationRecord;
      stockRow: StockRow | null;
      badgeLabel: string;
      badgeColor: string;
      isUrgent: boolean;
      priority: number;
    }> = [];

    for (const [key, rec] of Object.entries(reservationsMap)) {
      const matchedRow =
        (rec.unitId && rowByUnitId.get(rec.unitId)) || rowByRowId.get(rec.rowId) || null;
      if (matchedRow) {
        if (matchedRow.status === 'sold') continue;
        if (matchedRow.pointId && archivedIdsSet.has(matchedRow.pointId)) continue;
        if (
          currentStore?.id &&
          matchedRow.pointId &&
          matchedRow.pointId !== currentStore.id
        ) {
          continue;
        }
      }

      const cls = classifyReservationUrgency(rec.expiresAt, nowMs, todayIso);
      const priority = cls.urgency === 'expired' ? 1 : cls.urgency === 'today' ? 2 : 3;
      list.push({
        storageKey: key,
        record: rec,
        stockRow: matchedRow,
        badgeLabel: cls.label,
        badgeColor: cls.color,
        isUrgent: cls.urgency === 'expired' || cls.urgency === 'today',
        priority,
      });
    }

    return list.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return (Date.parse(a.record.expiresAt) || 0) - (Date.parse(b.record.expiresAt) || 0);
    });
  }, [reservationsMap, stockQuery.data?.rows, archivedIdsSet, currentStore?.id, todayIso]);

  const hotTasksTotal = useMemo(() => {
    const hotRepairsCount = operationalRepairs.filter((r) => r.isHot).length;
    const hotReservesCount = operationalReservations.filter(
      (r) => r.isUrgent || isReservationExpired(r.record),
    ).length;
    return operationalPreorders.length + hotRepairsCount + hotReservesCount;
  }, [operationalPreorders.length, operationalRepairs, operationalReservations]);

  const handleRefreshAll = () => {
    void todayReceiptsQuery.refetch();
    void preordersQuery.refetch();
    void repairsQuery.refetch();
    void stockQuery.refetch();
    void analyticsToday.refetch();
    void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
  };

  const handleCashOutButtonClick = () => {
    if (!currentShift) {
      notifications.show({
        color: 'orange',
        title: 'Кассовая смена закрыта',
        message: 'Откройте смену на точке, чтобы провести инкассацию или хозрасход',
      });
      onRequestOpenShift();
      return;
    }
    setCashOutModalOpen(true);
  };

  const buildPreorderCheckoutContext = (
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
      customerPhone:
        order.customerPhoneDisplay !== '—' ? order.customerPhoneDisplay : order.customerPhone,
    };
  };

  const handleIssuePreorderClick = (order: PreorderRecord) => {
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
    onIssuePreorderInPos(buildPreorderCheckoutContext(order, singleUnit));
  };

  const handleReleaseReservation = async (
    rec: StockReservationRecord,
    matchedRow: StockRow | null,
  ) => {
    removeStockReservation({
      rowId: rec.rowId,
      unitId: rec.unitId,
      productId: rec.productId,
    });
    setReservationsMap(loadStockReservationsMap());

    if (rec.unitId && matchedRow?.status === 'reserved') {
      try {
        await setStockUnitStatus({
          unitId: rec.unitId,
          status: 'in_stock',
          note: 'Резерв снят из Сводки дня',
        });
        void queryClient.invalidateQueries({ queryKey: ['stock'] });
        void queryClient.invalidateQueries({ queryKey: ['stockList'] });
        void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      } catch {
        // Локальная бронь уже снята
      }
    }

    notifications.show({
      color: 'teal',
      title: 'Резерв снят',
      message: `${rec.model || matchedRow?.model || 'Устройство'} снова доступно для продажи`,
    });
  };

  const handleOpenEditPlan = () => {
    if (!canEditDailyPlan) return;
    setPlanInputValue(planAmountRub);
    setPlanModalOpen(true);
  };

  const handleSaveDailyPlan = () => {
    if (!canEditDailyPlan) return;
    const clean = Math.max(1_000, Math.round(Number(planInputValue) || 150_000));
    updatePlan(clean);
    setPlanModalOpen(false);
    notifications.show({
      color: 'teal',
      title: 'Дневной план обновлён',
      message: `Новый план выручки на день: ${formatMoney(clean)}`,
    });
  };

  const storeLabel = currentStore?.name || 'iCase';

  return (
    <Stack gap="md" style={{ minWidth: 0, maxWidth: '100%' }}>
      {/* 1. ШАПКА И БЫСТРЫЕ ДЕЙСТВИЯ */}
      <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Group gap="xs" align="center" wrap="wrap">
              <ThemeIcon size={34} radius="md" color="blue" variant="light">
                <LayoutDashboard size={18} />
              </ThemeIcon>
              <Box>
                <Title order={3} style={{ lineHeight: 1.2 }}>
                  Сводка дня • {formattedToday}
                </Title>
                <Text size="xs" c="dimmed">
                  Операционная панель точки «{currentStore?.name ?? 'Не выбрана'}»
                </Text>
              </Box>
            </Group>

            <Group gap="xs" wrap="nowrap" style={{ width: isMobile && visibleStores.length > 1 ? '100%' : 'auto' }}>
              {visibleStores.length > 1 && (
                <Select
                  size="sm"
                  aria-label="Выбор торговой точки для сводки дня"
                  leftSection={<Store size={14} />}
                  allowDeselect={false}
                  disabled={!canSwitchStore || sellerLockedSingleStore}
                  style={{ flex: 1, minWidth: 180, maxWidth: isMobile ? '100%' : 240 }}
                  value={currentStore ? String(currentStore.id) : null}
                  onChange={(val) => {
                    if (val) onSelectStore(val);
                  }}
                  data={visibleStores.map((st) => ({
                    value: String(st.id),
                    label: st.name,
                  }))}
                />
              )}

              <Tooltip label="Обновить показатели сводки дня">
                <ActionIcon
                  variant="default"
                  size="lg"
                  aria-label="Обновить сводку дня"
                  onClick={handleRefreshAll}
                  loading={
                    todayReceiptsQuery.isFetching ||
                    preordersQuery.isFetching ||
                    repairsQuery.isFetching
                  }
                >
                  <RefreshCw size={15} />
                </ActionIcon>
              </Tooltip>
              <SectionSettingsButton section="summary" staff={staff} />
            </Group>
          </Group>

          {/* Ряд быстрых операционных кнопок */}
          <Group gap="xs" wrap="wrap">
            {perms.canAccessSection('pos') && (
              <Button
                size="sm"
                color="blue"
                leftSection={<ShoppingCart size={15} />}
                onClick={onOpenPos}
              >
                Открыть POS
              </Button>
            )}

            {canSeeStock && perms.canManageStock && (
              <Button
                size="sm"
                variant="light"
                color="teal"
                leftSection={<PackagePlus size={15} />}
                onClick={onOpenStockReceive}
              >
                Приёмка
              </Button>
            )}

            <Button
              size="sm"
              variant="light"
              color="cyan"
              leftSection={<ShieldCheck size={15} />}
              onClick={onOpenWarrantyChecker}
            >
              Проверка гарантии
            </Button>

            {canSeeShifts && (
              <Button
                size="sm"
                variant="light"
                color="indigo"
                leftSection={<Wallet size={15} />}
                onClick={handleCashOutButtonClick}
              >
                Инкассация / Расход
              </Button>
            )}

            {canSeePreorders && (
              <Button
                size="sm"
                variant="light"
                color="grape"
                leftSection={<Plus size={15} />}
                onClick={() => setQuickPreorderOpen(true)}
              >
                Предзаказ
              </Button>
            )}
          </Group>
        </Stack>
      </Paper>

      {/* 2. ВЕРХНЯЯ ПОЛОСА KPI */}
      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        {/* KPI 1: Выручка сегодня + прогресс дневного плана */}
        {summaryCfg.toggles.showRevenueWidget && (
        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap={4} mb={4}>
            <Text
              size={isMobile ? '10px' : '11px'}
              fw={700}
              c="dimmed"
              tt="uppercase"
              lh={1.2}
              style={{ letterSpacing: isMobile ? '-0.02em' : undefined }}
            >
              Выручка сегодня
            </Text>
            <ThemeIcon
              size={isMobile ? 24 : 26}
              radius="md"
              variant="light"
              color="blue"
              style={{ flexShrink: 0 }}
            >
              <TrendingUp size={14} />
            </ThemeIcon>
          </Group>

          {todayReceiptsQuery.isLoading && analyticsToday.isLoading && todayKpis.revenueRub === 0 ? (
            <Skeleton height={28} width={115} radius="sm" />
          ) : (
            <Text size={isMobile ? 'lg' : 'xl'} fw={800} c="blue.7" className="tabular-nums">
              {formatMoney(todayKpis.revenueRub)}
            </Text>
          )}

          <Progress
            mt={8}
            size="xs"
            radius="xl"
            color={planCompletionPct >= 100 ? 'teal' : 'blue'}
            value={planCompletionPct}
          />

          <Group justify="space-between" align="center" wrap="nowrap" mt={5} gap={4}>
            <Text size={isMobile ? '10.5px' : '11px'} c="dimmed" lh={1.25} className="tabular-nums">
              План: {formatMoney(planAmountRub)} ({planCompletionPct}%)
            </Text>
            {canEditDailyPlan && (
              <Tooltip label="Изменить дневной план выручки">
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Изменить дневной план выручки"
                  onClick={handleOpenEditPlan}
                >
                  <Pencil size={12} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        </Paper>

        )}

        {/* KPI 2: Чеки сегодня */}
        {summaryCfg.toggles.showTopSalesWidget && (
        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap={4} mb={4}>
            <Text
              size={isMobile ? '10px' : '11px'}
              fw={700}
              c="dimmed"
              tt="uppercase"
              lh={1.2}
              style={{ letterSpacing: isMobile ? '-0.02em' : undefined }}
            >
              Чеки сегодня
            </Text>
            <ThemeIcon
              size={isMobile ? 24 : 26}
              radius="md"
              variant="light"
              color="indigo"
              style={{ flexShrink: 0 }}
            >
              <Receipt size={14} />
            </ThemeIcon>
          </Group>

          {todayReceiptsQuery.isLoading && analyticsToday.isLoading && todayKpis.receiptsCount === 0 ? (
            <Skeleton height={28} width={64} radius="sm" />
          ) : (
            <Text size={isMobile ? 'lg' : 'xl'} fw={800} className="tabular-nums">
              {todayKpis.receiptsCount}
            </Text>
          )}

          <Text
            size={isMobile ? '10.5px' : '11px'}
            c="dimmed"
            mt={10}
            lh={1.25}
            className="tabular-nums"
          >
            Средний чек: <b>{formatMoney(todayKpis.averageCheckRub)}</b>
          </Text>
        </Paper>

        )}

        {/* KPI 3: Наличные в кассе */}
        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap={4} mb={4}>
            <Text
              size={isMobile ? '10px' : '11px'}
              fw={700}
              c="dimmed"
              tt="uppercase"
              lh={1.2}
              style={{ letterSpacing: isMobile ? '-0.02em' : undefined }}
            >
              Наличные в кассе
            </Text>
            <ThemeIcon
              size={isMobile ? 24 : 26}
              radius="md"
              variant="light"
              color="teal"
              style={{ flexShrink: 0 }}
            >
              <Banknote size={14} />
            </ThemeIcon>
          </Group>

          <Text
            size={isMobile ? 'lg' : 'xl'}
            fw={800}
            c={currentShift ? 'teal.7' : 'dimmed'}
            className="tabular-nums"
          >
            {formatMoney(currentShift ? drawerSummary.currentCashInDrawer : 0)}
          </Text>

          <Group justify="space-between" align="center" wrap="wrap" gap={4} mt={8}>
            <Badge
              size="xs"
              variant="light"
              color={currentShift ? 'teal' : 'red'}
              style={{ cursor: !currentShift && canSeeShifts ? 'pointer' : 'default' }}
              onClick={!currentShift && canSeeShifts ? onRequestOpenShift : undefined}
            >
              {currentShift ? 'Открыта' : 'Закрыта'}
            </Badge>
            {currentShift && drawerSummary.totalCashOut > 0 && (
              <Text size="10px" c="dimmed" className="tabular-nums">
                изъято −{formatMoney(drawerSummary.totalCashOut)}
              </Text>
            )}
          </Group>
        </Paper>

        {/* KPI 4: Горящие задачи (+ Маржа за сегодня только по RBAC) */}
        <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap={4} mb={4}>
            <Text
              size={isMobile ? '10px' : '11px'}
              fw={700}
              c="dimmed"
              tt="uppercase"
              lh={1.2}
              style={{ letterSpacing: isMobile ? '-0.02em' : undefined }}
            >
              Горящие задачи
            </Text>
            <ThemeIcon
              size={isMobile ? 24 : 26}
              radius="md"
              variant="light"
              color={hotTasksTotal > 0 ? 'orange' : 'teal'}
              style={{ flexShrink: 0 }}
            >
              <Flame size={14} />
            </ThemeIcon>
          </Group>

          <Text
            size={isMobile ? 'lg' : 'xl'}
            fw={800}
            c={hotTasksTotal > 0 ? 'orange.7' : 'teal.7'}
            className="tabular-nums"
          >
            {hotTasksTotal}
          </Text>

          {canSeeMargin && todayMarginRub !== null ? (
            <Text
              size={isMobile ? '10.5px' : '11px'}
              fw={600}
              c="teal.7"
              mt={10}
              lh={1.25}
              className="tabular-nums"
            >
              Маржа за сегодня: {formatMoney(todayMarginRub)}
            </Text>
          ) : (
            <Text size={isMobile ? '10.5px' : '11px'} c="dimmed" mt={10} lh={1.25}>
              {hotTasksTotal > 0 ? 'Требуют внимания сегодня' : 'Все очереди в норме'}
            </Text>
          )}
        </Paper>
      </SimpleGrid>

      {/* 2.5 ОПЕРАЦИОННЫЙ КОНТРОЛЬ ЗАВИСШИХ РЕМОНТОВ И ПРЕДЗАКАЗОВ В НАЛИЧИИ */}
      {opsAlerts.totalAlertsCount > 0 && (
        <Paper
          p="md"
          radius="md"
          withBorder
          style={{ borderColor: '#FED7AA', backgroundColor: '#FFFBEB' }}
        >
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap={8} align="center" wrap="nowrap">
                <ThemeIcon size={28} radius="md" variant="light" color="orange">
                  <AlertTriangle size={15} />
                </ThemeIcon>
                <Box>
                  <Text fw={700} size="sm">
                    Контроль зависших ремонтов и предзаказов
                  </Text>
                  <Text size="xs" c="dimmed">
                    Требуют звонка клиенту или выдачи со склада
                  </Text>
                </Box>
              </Group>
              <Badge color="orange" variant="filled" className="tabular-nums">
                {opsAlerts.totalAlertsCount} событий
              </Badge>
            </Group>

            <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="sm">
              {opsAlerts.staleInProgressRepairs.length > 0 && (
                <Paper p="sm" radius="md" withBorder style={{ borderColor: '#FDE68A', backgroundColor: '#FFFFFF' }}>
                  <Group justify="space-between" mb={6}>
                    <Group gap={6}>
                      <Clock size={14} color="#D97706" />
                      <Text size="xs" fw={700}>
                        В работе ≥ 3 дн.
                      </Text>
                    </Group>
                    <Badge size="xs" color="orange" variant="light" className="tabular-nums">
                      {opsAlerts.staleInProgressRepairs.length}
                    </Badge>
                  </Group>
                  <Stack gap={6}>
                    {opsAlerts.staleInProgressRepairs.slice(0, 4).map(({ repair, daysElapsed }) => (
                      <Group key={repair.id} justify="space-between" gap={6} wrap="nowrap">
                        <Box
                          style={{ minWidth: 0, flex: 1, cursor: 'pointer' }}
                          onClick={() => onOpenRepairOrder(repair.id)}
                        >
                          <Text size="xs" fw={600} lineClamp={1}>
                            №{repair.num} · {repair.device}
                          </Text>
                          <Text size="11px" c="dimmed" lineClamp={1}>
                            {repair.customerName || 'Клиент'} · {daysElapsed} дн.
                          </Text>
                        </Box>
                        <Group gap={4} wrap="nowrap">
                          {repair.customerPhone && (
                            <MessengerActionMenu
                              phone={repair.customerPhone}
                              context="repair"
                              variables={{
                                clientName: repair.customerName,
                                model: repair.device,
                                orderNumber: repair.num,
                                sum: repair.estimate ?? undefined,
                                storeName: storeLabel,
                              }}
                            />
                          )}
                          <ActionIcon
                            size="sm"
                            variant="subtle"
                            color="blue"
                            aria-label={`Открыть ремонт №${repair.num}`}
                            onClick={() => onOpenRepairOrder(repair.id)}
                          >
                            <ExternalLink size={13} />
                          </ActionIcon>
                        </Group>
                      </Group>
                    ))}
                  </Stack>
                </Paper>
              )}

              {opsAlerts.unclaimedReadyRepairs.length > 0 && (
                <Paper p="sm" radius="md" withBorder style={{ borderColor: '#FECACA', backgroundColor: '#FFFFFF' }}>
                  <Group justify="space-between" mb={6}>
                    <Group gap={6}>
                      <Wrench size={14} color="#DC2626" />
                      <Text size="xs" fw={700}>
                        Готовы ≥ 7 дн. (не забрали)
                      </Text>
                    </Group>
                    <Badge size="xs" color="red" variant="light" className="tabular-nums">
                      {opsAlerts.unclaimedReadyRepairs.length}
                    </Badge>
                  </Group>
                  <Stack gap={6}>
                    {opsAlerts.unclaimedReadyRepairs.slice(0, 4).map(({ repair, daysElapsed }) => (
                      <Group key={repair.id} justify="space-between" gap={6} wrap="nowrap">
                        <Box
                          style={{ minWidth: 0, flex: 1, cursor: 'pointer' }}
                          onClick={() => onOpenRepairOrder(repair.id)}
                        >
                          <Text size="xs" fw={600} lineClamp={1}>
                            №{repair.num} · {repair.device}
                          </Text>
                          <Text size="11px" c="dimmed" lineClamp={1}>
                            {repair.customerName || 'Клиент'} · ждёт {daysElapsed} дн.
                          </Text>
                        </Box>
                        <Group gap={4} wrap="nowrap">
                          {repair.customerPhone && (
                            <MessengerActionMenu
                              phone={repair.customerPhone}
                              context="repair"
                              defaultTemplateId="repair_ready"
                              variables={{
                                clientName: repair.customerName,
                                model: repair.device,
                                orderNumber: repair.num,
                                sum: repair.estimate ?? undefined,
                                storeName: storeLabel,
                              }}
                            />
                          )}
                          <ActionIcon
                            size="sm"
                            variant="subtle"
                            color="blue"
                            aria-label={`Открыть ремонт №${repair.num}`}
                            onClick={() => onOpenRepairOrder(repair.id)}
                          >
                            <ExternalLink size={13} />
                          </ActionIcon>
                        </Group>
                      </Group>
                    ))}
                  </Stack>
                </Paper>
              )}

              {opsAlerts.matchedPreordersInStock.length > 0 && (
                <Paper p="sm" radius="md" withBorder style={{ borderColor: '#A7F3D0', backgroundColor: '#FFFFFF' }}>
                  <Group justify="space-between" mb={6}>
                    <Group gap={6}>
                      <BookmarkCheck size={14} color="#059669" />
                      <Text size="xs" fw={700}>
                        Предзаказы уже на складе
                      </Text>
                    </Group>
                    <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                      {opsAlerts.matchedPreordersInStock.length}
                    </Badge>
                  </Group>
                  <Stack gap={6}>
                    {opsAlerts.matchedPreordersInStock
                      .slice(0, 4)
                      .map(({ preorder, matchedStockRows, totalAvailableQty }) => {
                        const modelTitle = preorder.displayModelName || preorder.productName;
                        return (
                          <Group key={preorder.id} justify="space-between" gap={6} wrap="nowrap">
                            <Box
                              style={{ minWidth: 0, flex: 1, cursor: 'pointer' }}
                              onClick={() =>
                                onOpenStockItem(matchedStockRows[0] ?? null, modelTitle)
                              }
                            >
                              <Text size="xs" fw={600} lineClamp={1}>
                                {modelTitle}
                              </Text>
                              <Text size="11px" c="dimmed" lineClamp={1}>
                                {preorder.customerName || 'Клиент'} · на складе {totalAvailableQty} шт.
                              </Text>
                            </Box>
                            <Group gap={4} wrap="nowrap">
                              {preorder.customerPhone && (
                                <MessengerActionMenu
                                  phone={preorder.customerPhone}
                                  context="preorder"
                                  defaultTemplateId="preorder_arrived"
                                  variables={{
                                    clientName: preorder.customerName,
                                    model: modelTitle,
                                    orderNumber: preorder.num,
                                    remainingSum: preorder.remainingAmount,
                                    sum: preorder.remainingAmount,
                                    storeName: storeLabel,
                                  }}
                                />
                              )}
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="teal"
                                aria-label={`Открыть товар ${modelTitle}`}
                                onClick={() =>
                                  onOpenStockItem(matchedStockRows[0] ?? null, modelTitle)
                                }
                              >
                                <ExternalLink size={13} />
                              </ActionIcon>
                            </Group>
                          </Group>
                        );
                      })}
                  </Stack>
                </Paper>
              )}
            </SimpleGrid>
          </Stack>
        </Paper>
      )}

      {/* 3. ТРИ ОПЕРАЦИОННЫЕ КАРТОЧКИ */}
      <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="md">
        {/* КАРТОЧКА 1 — ПРЕДЗАКАЗЫ */}
        <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="nowrap">
              <Group gap={8} align="center" wrap="nowrap">
                <ThemeIcon size={28} radius="md" variant="light" color="grape">
                  <CalendarCheck size={15} />
                </ThemeIcon>
                <Text fw={700} size="sm">
                  Предзаказы
                </Text>
              </Group>
              <Badge
                size="sm"
                variant="light"
                color={operationalPreorders.length > 0 ? 'teal' : 'gray'}
                className="tabular-nums"
              >
                {operationalPreorders.length}
              </Badge>
            </Group>

            {preordersQuery.isLoading ? (
              <Stack gap="xs">
                <Skeleton height={68} radius="md" />
                <Skeleton height={68} radius="md" />
              </Stack>
            ) : operationalPreorders.length === 0 ? (
              <CalmEmptyState />
            ) : (
              <ScrollArea.Autosize mah={420} offsetScrollbars>
                <Stack gap="xs">
                  {operationalPreorders.map(({ order, badgeLabel, badgeColor }) => (
                    <Paper
                      key={order.id}
                      p="xs"
                      radius="md"
                      withBorder
                      style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}
                    >
                      <Stack gap={6}>
                        <Group justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
                          <Text size="xs" fw={700} lineClamp={2} style={{ flex: 1, minWidth: 0 }}>
                            {order.displayModelName}
                          </Text>
                          <Badge
                            size="xs"
                            variant="light"
                            color={badgeColor}
                            style={{ flexShrink: 0 }}
                          >
                            {badgeLabel}
                          </Badge>
                        </Group>

                        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                          <Text size="11px" c="dimmed" lineClamp={1}>
                            {order.customerName || 'Клиент'}
                            {order.customerPhoneDisplay && order.customerPhoneDisplay !== '—'
                              ? ` · ${order.customerPhoneDisplay}`
                              : ''}
                          </Text>
                          <Text
                            size="xs"
                            fw={700}
                            c="blue.7"
                            className="tabular-nums"
                            style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                          >
                            К доплате: {formatMoney(order.remainingAmount)}
                          </Text>
                        </Group>

                        <Divider color="#E2E8F0" />

                        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                          <Group gap={4} align="center" wrap="nowrap">
                            <Text size="10px" c="dimmed">
                              Написать:
                            </Text>
                            <MessengerActionMenu
                              phone={
                                order.customerPhoneDisplay !== '—'
                                  ? order.customerPhoneDisplay
                                  : order.customerPhone
                              }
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
                          </Group>

                          {perms.canAccessSection('pos') && (
                            <Button
                              size="compact-xs"
                              color="blue"
                              leftSection={<ShoppingCart size={12} />}
                              onClick={() => handleIssuePreorderClick(order)}
                            >
                              Выдать в POS
                            </Button>
                          )}
                        </Group>
                      </Stack>
                    </Paper>
                  ))}
                </Stack>
              </ScrollArea.Autosize>
            )}
          </Stack>
        </Paper>

        {/* КАРТОЧКА 2 — РЕМОНТЫ */}
        <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="nowrap">
              <Group gap={8} align="center" wrap="nowrap">
                <ThemeIcon size={28} radius="md" variant="light" color="orange">
                  <Wrench size={15} />
                </ThemeIcon>
                <Text fw={700} size="sm">
                  Ремонты
                </Text>
              </Group>
              <Badge
                size="sm"
                variant="light"
                color={operationalRepairs.length > 0 ? 'orange' : 'gray'}
                className="tabular-nums"
              >
                {operationalRepairs.length}
              </Badge>
            </Group>

            {repairsEnabled && repairsQuery.isLoading && !repairsQuery.isError ? (
              <Stack gap="xs">
                <Skeleton height={68} radius="md" />
                <Skeleton height={68} radius="md" />
              </Stack>
            ) : operationalRepairs.length === 0 ? (
              <CalmEmptyState />
            ) : (
              <ScrollArea.Autosize mah={420} offsetScrollbars>
                <Stack gap="xs">
                  {operationalRepairs.slice(0, 15).map(({ repair, badgeLabel, badgeColor }) => (
                    <Paper
                      key={repair.id}
                      p="xs"
                      radius="md"
                      withBorder
                      style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}
                    >
                      <Stack gap={6}>
                        <Group justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
                          <Text size="xs" fw={700} lineClamp={2} style={{ flex: 1, minWidth: 0 }}>
                            {repair.device || 'Устройство'}
                          </Text>
                          <Badge
                            size="xs"
                            variant="light"
                            color={badgeColor}
                            style={{ flexShrink: 0 }}
                          >
                            {badgeLabel}
                          </Badge>
                        </Group>

                        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                          <Text size="11px" c="dimmed" lineClamp={1}>
                            {repair.customerName || 'Клиент'}
                            {repair.num ? ` · №${repair.num}` : ''}
                          </Text>
                          <Text size="xs" fw={700} className="tabular-nums">
                            {formatMoney(repair.computedTotal)}
                          </Text>
                        </Group>

                        <Divider color="#E2E8F0" />

                        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                          <MessengerActionMenu
                            phone={repair.customerPhone}
                            context="repair"
                            defaultTemplateId={
                              repair.status === 'ready' ? 'repair_ready' : 'general_client'
                            }
                            variables={{
                              clientName: repair.customerName,
                              model: repair.device,
                              orderNumber: repair.num,
                              sum: repair.computedTotal,
                              remainingSum: Math.max(0, repair.computedTotal - repair.paidAmount),
                              storeName: storeLabel,
                            }}
                          />

                          {canSeeRepairs && (
                            <Button
                              size="compact-xs"
                              variant="light"
                              color="blue"
                              rightSection={<ExternalLink size={12} />}
                              onClick={() => onOpenRepairOrder(repair.id)}
                            >
                              К заявке
                            </Button>
                          )}
                        </Group>
                      </Stack>
                    </Paper>
                  ))}
                </Stack>
              </ScrollArea.Autosize>
            )}
          </Stack>
        </Paper>

        {/* КАРТОЧКА 3 — РЕЗЕРВЫ IMEI */}
        <Paper p="md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="nowrap">
              <Group gap={8} align="center" wrap="nowrap">
                <ThemeIcon size={28} radius="md" variant="light" color="blue">
                  <BookmarkCheck size={15} />
                </ThemeIcon>
                <Text fw={700} size="sm">
                  Резервы IMEI
                </Text>
              </Group>
              <Badge
                size="sm"
                variant="light"
                color={operationalReservations.length > 0 ? 'blue' : 'gray'}
                className="tabular-nums"
              >
                {operationalReservations.length}
              </Badge>
            </Group>

            {stockQuery.isLoading ? (
              <Stack gap="xs">
                <Skeleton height={68} radius="md" />
                <Skeleton height={68} radius="md" />
              </Stack>
            ) : operationalReservations.length === 0 ? (
              <CalmEmptyState />
            ) : (
              <ScrollArea.Autosize mah={420} offsetScrollbars>
                <Stack gap="xs">
                  {operationalReservations.map(
                    ({ storageKey, record, stockRow, badgeLabel, badgeColor }) => {
                      const imeiOrCode =
                        record.imei || stockRow?.imei || stockRow?.serialNo || stockRow?.sku || '';
                      const displayModel =
                        record.model || stockRow?.model || 'Зарезервированный товар';

                      return (
                        <Paper
                          key={storageKey}
                          p="xs"
                          radius="md"
                          withBorder
                          style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}
                        >
                          <Stack gap={6}>
                            <Group
                              justify="space-between"
                              align="flex-start"
                              wrap="nowrap"
                              gap={6}
                            >
                              <Box style={{ flex: 1, minWidth: 0 }}>
                                <Text size="xs" fw={700} lineClamp={2}>
                                  {displayModel}
                                </Text>
                                {imeiOrCode && (
                                  <Text size="11px" c="dimmed" className="mono-imei">
                                    IMEI: {imeiOrCode}
                                  </Text>
                                )}
                              </Box>
                              <Badge
                                size="xs"
                                variant="light"
                                color={badgeColor}
                                style={{ flexShrink: 0 }}
                                className="tabular-nums"
                              >
                                {badgeLabel}
                              </Badge>
                            </Group>

                            <Text size="11px" c="dimmed" lineClamp={1}>
                              Клиент: <b>{record.customerName}</b>
                              {record.customerPhone ? ` · ${record.customerPhone}` : ''}
                            </Text>

                            <Divider color="#E2E8F0" />

                            <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                color="red"
                                leftSection={<X size={12} />}
                                onClick={() => void handleReleaseReservation(record, stockRow)}
                              >
                                Снять резерв
                              </Button>

                              {canSeeStock && (
                                <Button
                                  size="compact-xs"
                                  variant="light"
                                  color="blue"
                                  rightSection={<ExternalLink size={12} />}
                                  onClick={() =>
                                    onOpenStockItem(stockRow, imeiOrCode || displayModel)
                                  }
                                >
                                  Открыть
                                </Button>
                              )}
                            </Group>
                          </Stack>
                        </Paper>
                      );
                    },
                  )}
                </Stack>
              </ScrollArea.Autosize>
            )}
          </Stack>
        </Paper>
      </SimpleGrid>

      {/* МОДАЛКА ИНКАССАЦИИ И ХОЗРАСХОДОВ */}
      <CashOutModal
        opened={cashOutModalOpen}
        onClose={() => setCashOutModalOpen(false)}
        store={currentStore}
        shift={currentShift}
        staff={staff}
      />

      {/* МОДАЛКА БЫСТРОГО ПРЕДЗАКАЗА */}
      <QuickPreorderModal
        opened={quickPreorderOpen}
        onClose={() => setQuickPreorderOpen(false)}
        currentStore={currentStore}
        currentShift={currentShift}
        requireShift={false}
      />

      {/* МОДАЛКА НАСТРОЙКИ ДНЕВНОГО ПЛАНА ВЫРУЧКИ (RBAC) */}
      {canEditDailyPlan && (
        <Modal
      closeOnClickOutside={false}
          opened={planModalOpen}
          onClose={() => setPlanModalOpen(false)}
          fullScreen={isMobile}
          centered
          size="sm"
          title={
            <Group gap="xs">
              <TrendingUp size={18} color="#2563EB" />
              <Text fw={700} size="md">
                Дневной план выручки
              </Text>
            </Group>
          }
        >
          <Stack gap="md">
            <Text size="xs" c="dimmed">
              Целевой план выручки на день для точки «{currentStore?.name ?? 'Основная'}».
            </Text>

            <NumberInput
              label="План выручки на день (₽)"
              thousandSeparator=" "
              suffix=" ₽"
              min={1000}
              step={10000}
              allowNegative={false}
              hideControls
              data-autofocus
              classNames={{ input: 'tabular-nums' }}
              value={planInputValue}
              onChange={(val) => setPlanInputValue(Number(val) || 0)}
            />

            <Group gap={6} wrap="wrap">
              {[100_000, 150_000, 250_000, 500_000].map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  size="compact-xs"
                  variant={planInputValue === preset ? 'filled' : 'default'}
                  color={planInputValue === preset ? 'blue' : 'gray'}
                  className="tabular-nums"
                  onClick={() => setPlanInputValue(preset)}
                >
                  {formatMoney(preset)}
                </Button>
              ))}
            </Group>

            <Box className="crm-sticky-modal-footer">
              <Group justify="flex-end" grow={isMobile} gap="xs">
                <Button variant="default" onClick={() => setPlanModalOpen(false)}>
                  Отмена
                </Button>
                <Button color="blue" onClick={handleSaveDailyPlan}>
                  Сохранить план
                </Button>
              </Group>
            </Box>
          </Stack>
        </Modal>
      )}

      {/* МОДАЛКА ВЫБОРА КОНКРЕТНОГО УСТРОЙСТВА (IMEI) ПРИ ВЫДАЧЕ ПРЕДЗАКАЗА В POS */}
      <Modal
      closeOnClickOutside={false}
        opened={Boolean(unitPickerOrder)}
        onClose={() => setUnitPickerOrder(null)}
        fullScreen={isMobile}
        centered
        size="md"
        title={
          <Text fw={700} size="md">
            Выберите экземпляр (IMEI) для выдачи предзаказа
          </Text>
        }
      >
        {unitPickerOrder && (
          <Stack gap="md">
            <Text size="xs" c="dimmed">
              {unitPickerOrder.displayModelName} · Клиент: <b>{unitPickerOrder.customerName}</b>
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
                    radius="md"
                    withBorder
                    style={{
                      borderColor: selectedUnitIdForPos === u.unitId ? '#2563EB' : '#E2E8F0',
                      backgroundColor: selectedUnitIdForPos === u.unitId ? '#EFF6FF' : '#FFFFFF',
                      cursor: 'pointer',
                    }}
                    onClick={() => setSelectedUnitIdForPos(u.unitId)}
                  >
                    <Radio
                      value={u.unitId}
                      label={
                        <Group gap="xs" wrap="wrap">
                          <Text size="xs" fw={600} className="mono-imei">
                            {u.imei || u.serialNo || u.unitId}
                          </Text>
                          {u.imei2 && u.imei2 !== u.imei && (
                            <Text size="11px" c="dimmed" className="mono-imei">
                              IMEI 2: {u.imei2}
                            </Text>
                          )}
                          {u.price != null && (
                            <Text size="xs" c="dimmed" className="tabular-nums">
                              {formatMoney(u.price)}
                            </Text>
                          )}
                        </Group>
                      }
                    />
                  </Paper>
                ))}
              </Stack>
            </Radio.Group>

            <Box className="crm-sticky-modal-footer">
              <Group justify="flex-end" grow={isMobile} gap="xs">
                <Button variant="default" onClick={() => setUnitPickerOrder(null)}>
                  Отмена
                </Button>
                <Button
                  color="blue"
                  onClick={() => {
                    const chosen =
                      unitPickerOrder.availableUnits.find(
                        (u) => u.unitId === selectedUnitIdForPos,
                      ) ??
                      unitPickerOrder.availableUnits[0] ??
                      null;
                    const ctx = buildPreorderCheckoutContext(unitPickerOrder, chosen);
                    setUnitPickerOrder(null);
                    onIssuePreorderInPos(ctx);
                  }}
                >
                  Перейти к выдаче в POS
                </Button>
              </Group>
            </Box>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
