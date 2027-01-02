import { getQueryScope } from '../core/workspace/queryKeys';
import { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { usePermissions } from '../auth/permissions';
import {
  createDefaultAnalyticsSettings,
  type AnalyticsSettingsConfig,
  type ZeroCostMode,
} from '../services/analytics/analyticsSettings';
import type {
  PayrollReceiptInput,
  PayrollReceiptLineInput,
  PayrollShiftInput,
} from '../services/analytics/calculatePayroll';
import type { PayrollCategoryKey } from '../services/analytics/payrollRules';
import { parseAppearanceField } from '../services/repairs/repairIntakeCodec';
import { fromKopeks, toKopeks } from '../utils/format';
import { getDaysInStock, type StockAgeStatus } from '../utils/stockAge';
import {
  fetchAllPostgrestRows,
  mapBackendError,
  resolveAllowedColumns,
  safeFetchAllPostgrestRows,
  supabase,
} from './client';
import { useStockList } from './stock';
import type { CategoryRecord, StaffProfile, StockRow, StorePoint } from './types';

export type AnalyticsPeriod =
  | 'today'
  | '7d'
  | '30d'
  | '90d'
  | 'current_month'
  | 'prev_month'
  | 'custom';

export const ANALYTICS_PERIOD_LABELS: Record<AnalyticsPeriod, string> = {
  today: 'Сегодня',
  '7d': '7 дней',
  '30d': '30 дней',
  '90d': '90 дней',
  current_month: 'Текущий месяц',
  prev_month: 'Прошлый месяц',
  custom: 'Произвольный период',
};

const RU_MONTH_NAMES = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

export interface AnalyticsCustomDateRange {
  /** YYYY-MM-DD */
  from: string;
  /** YYYY-MM-DD */
  to: string;
}

export type AnalyticsStreamFilter = 'all' | 'retail' | 'service';
export type AnalyticsConditionFilter = 'all' | 'new' | 'used';
export type AnalyticsPaymentFilter = 'all' | 'cash' | 'card' | 'sbp' | 'tradein';

export interface AnalyticsSliceFilters {
  stream: AnalyticsStreamFilter;
  condition: AnalyticsConditionFilter;
  sellerId: 'all' | string;
  paymentMethod: AnalyticsPaymentFilter;
}

export const DEFAULT_ANALYTICS_SLICE_FILTERS: AnalyticsSliceFilters = {
  stream: 'all',
  condition: 'all',
  sellerId: 'all',
  paymentMethod: 'all',
};

export interface AnalyticsPeriodWindowInfo {
  start: Date;
  endExclusive: Date;
  daysCount: number;
  periodKey: string;
  rangeLabel: string;
  isFullCalendarMonth: boolean;
}

export interface AnalyticsDailyPoint {
  date: string;
  isoDate: string;
  revenue: number;
  margin: number;
}

export type AnalyticsCategoryGroupName =
  | 'Смартфоны'
  | 'Техника / Dyson'
  | 'Аксессуары'
  | 'Ремонты'
  | 'Услуги / Прочее';

export interface AnalyticsCategorySlice {
  name: AnalyticsCategoryGroupName;
  value: number;
  margin: number | null;
  qty: number;
  color: string;
  sharePct: number;
}

export interface AnalyticsPaymentBar {
  method: 'Наличные' | 'Карта' | 'СБП' | 'Trade-In';
  /** Чистая сумма поступлений по способу за вычетом возвратов */
  amount: number;
  /** Валовая сумма оплат до вычета возвратов */
  grossAmount: number;
  /** Сумма возвратов по данному способу */
  refundedAmount: number;
  /** Расчётная комиссия эквайринга (₽) */
  acquiringFee: number;
  color: string;
  sharePct: number;
}

export interface AnalyticsSellerRow {
  staffId: string;
  name: string;
  isOwnerAccount: boolean;
  /** Общее число оплаченных заказов (активные чеки POS + выданные ремонты) */
  receiptsCount: number;
  posReceiptsCount: number;
  repairsCount: number;
  returnedReceiptsCount: number;
  revenue: number;
  averageCheck: number;
  margin: number | null;
  marginPct: number | null;
  sharePct: number;
}

export interface AnalyticsDeadStockItem {
  rowId: string;
  model: string;
  codeDisplay: string;
  pointName: string;
  days: number;
  ageStatus: StockAgeStatus;
  price: number;
  cost: number | null;
  qty: number;
}

export interface AnalyticsTopProductAbcRow {
  key: string;
  name: string;
  category: AnalyticsCategoryGroupName;
  isUsed: boolean;
  qty: number;
  revenue: number;
  cost: number | null;
  margin: number | null;
  marginPct: number | null;
  sharePct: number;
  cumulativeSharePct: number;
  abcClass: 'A' | 'B' | 'C';
}

export interface AnalyticsZeroCostAuditItem {
  id: string;
  saleId: string;
  saleNum: string;
  createdAt: string;
  sellerName: string;
  itemName: string;
  serial: string;
  qty: number;
  revenueRub: number;
  recoveredUnitCostRub: number | null;
  status: 'recovered_from_stock' | 'excluded_from_margin' | 'zero_cost_100_margin';
}

export interface AnalyticsCashoutExpenseRow {
  id: string;
  createdAt: string;
  amount: number;
  method: string;
  note: string;
}

export interface AnalyticsPeriodComparison {
  prevRangeLabel: string;
  prevRevenue: number;
  revenueDeltaPct: number | null;
  prevMarginRub: number | null;
  marginDeltaPct: number | null;
  prevReceiptsCount: number;
  receiptsDeltaPct: number | null;
  prevAverageCheck: number;
  averageCheckDeltaPct: number | null;
}

export interface AnalyticsOperatingExpensesSummary {
  cogsRub: number | null;
  acquiringFeeRub: number;
  cardAcquiringFeeRub: number;
  sbpAcquiringFeeRub: number;
  cashoutExpensesRub: number;
  cashoutItems: AnalyticsCashoutExpenseRow[];
  fixedOpexProratedRub: number;
  fixedOpexBreakdown: Array<{ id: string; name: string; periodAmountRub: number }>;
  periodRevenueTargetRub: number;
  revenueTargetCompletionPct: number | null;
}

export interface AnalyticsPayrollSourceData {
  periodKey: string;
  rangeLabel: string;
  daysCount: number;
  receipts: PayrollReceiptInput[];
  shifts: PayrollShiftInput[];
  coveredRetailShiftDaysBySeller?: Record<string, string[]>;
}

export interface AnalyticsAggregatedData {
  kpis: {
    revenue: number;
    grossRevenueBeforeRefunds: number;
    refundsTotal: number;
    /** Количество активных оплаченных заказов (чеки POS без полных возвратов + выданные ремонты) */
    receiptsCount: number;
    posReceiptsCount: number;
    repairsCount: number;
    returnedReceiptsCount: number;
    averageCheck: number;
    marginRub: number | null;
    marginPct: number | null;
    deadStockWarnDays: number;
    deadStockCritDays: number;
    deadStock30Count: number;
    deadStock30Units: number;
    deadStock30RetailRub: number;
    deadStock30CostRub: number | null;
    deadStock60Count: number;
    deadStock60RetailRub: number;
  };
  comparison: AnalyticsPeriodComparison | null;
  operatingExpenses: AnalyticsOperatingExpensesSummary;
  hasSalesData: boolean;
  dailySeries: AnalyticsDailyPoint[];
  categoriesBreakdown: AnalyticsCategorySlice[];
  paymentsBreakdown: AnalyticsPaymentBar[];
  sellersLeaderboard: AnalyticsSellerRow[];
  availableSellers: Array<{ staffId: string; name: string }>;
  topProductsAbc: AnalyticsTopProductAbcRow[];
  zeroCostItems: AnalyticsZeroCostAuditItem[];
  topDeadStock: AnalyticsDeadStockItem[];
  payrollSource: AnalyticsPayrollSourceData;
}

interface RawSaleRow {
  id: string;
  num: string;
  pointId: string | null;
  warehouseId: string;
  shiftId: string | null;
  subtotal: number;
  discount: number;
  tradeInAmount: number;
  total: number;
  status: string;
  staffId: string | null;
  createdAt: string;
}

interface RawSaleItemRow {
  id: number;
  saleId: string;
  productId: string | null;
  unitId: string | null;
  name: string;
  kind: string | null;
  serial: string;
  condition: string;
  qty: number;
  price: number;
  lineDiscount: number;
  inlineCost: number | null;
}

interface RawSalePaymentRow {
  saleId: string;
  method: string;
  amount: number;
}

interface RawReturnRow {
  id: string;
  saleId: string;
  amount: number;
  method: string;
  createdAt: string;
  items: Array<{ saleItemId: number; qty: number }>;
}

interface RawRepairDoneRow {
  id: string;
  num: string;
  pointId: string | null;
  masterId: string | null;
  masterName: string;
  intakeSellerId: string | null;
  intakeSellerName: string;
  device: string;
  revenue: number;
  partsCost: number;
  closedAt: string;
}

interface RawShiftRow {
  id: string;
  num: string;
  pointId: string | null;
  status: 'open' | 'closed';
  openedAt: string;
  openedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
}

interface RawCashOpRow {
  id: string;
  shiftId: string | null;
  type: 'repair' | 'cashout' | string;
  method: string;
  amount: number;
  ref: string;
  note: string;
  createdAt: string;
}

interface AnalyticsRawPayload {
  fetchStartIso: string;
  periodStartIso: string;
  periodEndExclusiveIso: string;
  daysCount: number;
  sales: RawSaleRow[];
  saleItems: RawSaleItemRow[];
  salePayments: RawSalePaymentRow[];
  returns: RawReturnRow[];
  doneRepairs: RawRepairDoneRow[];
  shifts: RawShiftRow[];
  cashOps: RawCashOpRow[];
  staffNames: Record<string, string>;
  staffOwnerFlags: Record<string, boolean>;
  saleItemCosts: Record<string, number>;
}

const MINIMAL_ANALYTICS_SALE_ITEM_COLS =
  'id,sale_id,product_id,name,kind,serial,qty,price,line_discount';
const EXTENDED_ANALYTICS_SALE_ITEM_COLS =
  'id,sale_id,product_id,unit_id,name,kind,serial,condition,qty,price,line_discount';

function toLocalDayKey(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (!Number.isFinite(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseIsoDayLocal(ymd: string | undefined | null): Date | null {
  const raw = String(ymd ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const da = Number(m[3]);
  const dt = new Date(y, mo, da, 0, 0, 0, 0);
  if (!Number.isFinite(dt.getTime()) || dt.getFullYear() !== y || dt.getMonth() !== mo || dt.getDate() !== da) {
    return null;
  }
  return dt;
}

function formatDayShort(dayKey: string): string {
  const parts = dayKey.split('-');
  if (parts.length !== 3) return dayKey;
  return `${parts[2]}.${parts[1]}`;
}

function formatFullDayRu(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

export function getPeriodWindow(
  period: AnalyticsPeriod,
  customRange?: AnalyticsCustomDateRange,
  nowOverride?: Date,
): AnalyticsPeriodWindowInfo {
  const now = nowOverride ?? new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);

  if (period === 'custom') {
    const parsedFrom = parseIsoDayLocal(customRange?.from);
    const parsedTo = parseIsoDayLocal(customRange?.to);
    let fromDate = parsedFrom ?? new Date(todayStart.getTime() - 6 * 24 * 60 * 60 * 1000);
    let toDate = parsedTo ?? todayStart;
    if (fromDate.getTime() > toDate.getTime()) {
      const tmp = fromDate;
      fromDate = toDate;
      toDate = tmp;
    }
    const diffDays = Math.round((toDate.getTime() - fromDate.getTime()) / (24 * 60 * 60 * 1000)) + 1;
    const daysCount = Math.min(366, Math.max(1, diffDays));
    if (diffDays > 366) {
      fromDate = new Date(toDate);
      fromDate.setDate(toDate.getDate() - 365);
    }
    const endExclusive = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1, 0, 0, 0, 0);
    const fromKey = toLocalDayKey(fromDate);
    const toKey = toLocalDayKey(toDate);
    return {
      start: fromDate,
      endExclusive,
      daysCount,
      periodKey: `custom:${fromKey}..${toKey}`,
      rangeLabel:
        daysCount === 1
          ? formatFullDayRu(fromDate)
          : `${formatFullDayRu(fromDate)} — ${formatFullDayRu(toDate)}`,
      isFullCalendarMonth: false,
    };
  }

  if (period === 'current_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);
    const daysCount = Math.max(1, now.getDate());
    const yyyy = start.getFullYear();
    const mm = String(start.getMonth() + 1).padStart(2, '0');
    const monthTitle = `${RU_MONTH_NAMES[start.getMonth()]} ${yyyy}`;
    return {
      start,
      endExclusive: nextMonthStart,
      daysCount,
      periodKey: `month:${yyyy}-${mm}`,
      rangeLabel: `${formatFullDayRu(start)} — ${formatFullDayRu(todayStart)} (${monthTitle})`,
      isFullCalendarMonth: true,
    };
  }

  if (period === 'prev_month') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const curMonthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const lastDayPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0, 0, 0, 0, 0);
    const daysCount = Math.max(1, lastDayPrevMonth.getDate());
    const yyyy = start.getFullYear();
    const mm = String(start.getMonth() + 1).padStart(2, '0');
    const monthTitle = `${RU_MONTH_NAMES[start.getMonth()]} ${yyyy}`;
    return {
      start,
      endExclusive: curMonthStart,
      daysCount,
      periodKey: `month:${yyyy}-${mm}`,
      rangeLabel: `${formatFullDayRu(start)} — ${formatFullDayRu(lastDayPrevMonth)} (${monthTitle})`,
      isFullCalendarMonth: true,
    };
  }

  const start = new Date(todayStart);
  const daysCount =
    period === 'today' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 90;
  if (daysCount > 1) {
    start.setDate(start.getDate() - (daysCount - 1));
  }

  const periodKey =
    period === 'today' ? `day:${toLocalDayKey(todayStart)}` : `rolling:${period}`;
  const rangeLabel =
    daysCount === 1
      ? formatFullDayRu(todayStart)
      : `${formatFullDayRu(start)} — ${formatFullDayRu(todayStart)}`;

  return {
    start,
    endExclusive: tomorrowStart,
    daysCount,
    periodKey,
    rangeLabel,
    isFullCalendarMonth: false,
  };
}

export function getPreviousPeriodWindow(win: AnalyticsPeriodWindowInfo): {
  start: Date;
  endExclusive: Date;
  daysCount: number;
  rangeLabel: string;
} {
  const prevEndExclusive = new Date(win.start.getTime());
  const prevStart = new Date(win.start);
  prevStart.setDate(prevStart.getDate() - win.daysCount);
  const prevLastDay = new Date(prevEndExclusive);
  prevLastDay.setDate(prevLastDay.getDate() - 1);
  const rangeLabel =
    win.daysCount === 1
      ? formatFullDayRu(prevStart)
      : `${formatFullDayRu(prevStart)} — ${formatFullDayRu(prevLastDay)}`;
  return {
    start: prevStart,
    endExclusive: prevEndExclusive,
    daysCount: win.daysCount,
    rangeLabel,
  };
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (Math.abs(previous) < 0.01) {
    return current > 0 ? 100 : 0;
  }
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

async function fetchNumericRpcCostMap(
  rpcName: 'costs_sale_items' | 'costs_repair_parts',
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const { data, error } = await supabase.rpc(rpcName);
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{ id?: number | string; cost?: number | null }>) {
        if (row.id != null && row.cost != null) {
          map.set(String(row.id), Number(row.cost));
        }
      }
    }
  } catch {
    // Безопасный fallback, если RPC недоступен
  }
  return map;
}

function classifyItemCategory(params: {
  itemName: string;
  itemKind: string | null;
  productId: string | null;
  productCategoryMap: Map<string, string>;
  categoryMap: Map<string, CategoryRecord>;
}): AnalyticsCategoryGroupName {
  if (params.itemKind === 'service') {
    const lowerSvc = params.itemName.toLowerCase();
    if (
      lowerSvc.includes('ремонт') ||
      lowerSvc.includes('замена дисплея') ||
      lowerSvc.includes('замена экрана') ||
      lowerSvc.includes('замена акб') ||
      lowerSvc.includes('пайка') ||
      lowerSvc.includes('диагностик')
    ) {
      return 'Ремонты';
    }
    return 'Услуги / Прочее';
  }

  let catTrail = '';
  if (params.productId) {
    let curCatId: string | null = params.productCategoryMap.get(params.productId) ?? null;
    let guard = 0;
    while (curCatId && guard < 5) {
      const cat = params.categoryMap.get(curCatId);
      if (!cat) break;
      catTrail += ` ${cat.name}`;
      curCatId = cat.parentId;
      guard += 1;
    }
  }

  const combined = `${catTrail} ${params.itemName}`.toLowerCase();

  if (
    combined.includes('ремонт') ||
    combined.includes('запчаст') ||
    combined.includes('модуль диспл')
  ) {
    return 'Ремонты';
  }

  if (
    combined.includes('чехол') ||
    combined.includes('стекло') ||
    combined.includes('пленк') ||
    combined.includes('плёнк') ||
    combined.includes('кабель') ||
    combined.includes('заряд') ||
    combined.includes('адаптер') ||
    combined.includes('блок питан') ||
    combined.includes('ремешок') ||
    combined.includes('аксессуар') ||
    combined.includes('держател') ||
    combined.includes('powerbank') ||
    combined.includes('повербанк') ||
    combined.includes('картхолдер')
  ) {
    return 'Аксессуары';
  }

  if (
    combined.includes('dyson') ||
    combined.includes('стайлер') ||
    combined.includes('фен') ||
    combined.includes('выпрямител') ||
    combined.includes('пылесос') ||
    combined.includes('macbook') ||
    combined.includes('ноутбук') ||
    combined.includes('ipad') ||
    combined.includes('планшет') ||
    combined.includes('airpods') ||
    combined.includes('наушник') ||
    combined.includes('apple watch') ||
    combined.includes('galaxy watch') ||
    combined.includes('часы') ||
    combined.includes('playstation') ||
    combined.includes('ps5') ||
    combined.includes('xbox') ||
    combined.includes('nintendo') ||
    combined.includes('приставк') ||
    combined.includes('колонк') ||
    combined.includes('яндекс станц') ||
    combined.includes('техник')
  ) {
    return 'Техника / Dyson';
  }

  if (
    combined.includes('iphone') ||
    combined.includes('смартфон') ||
    combined.includes('телефон') ||
    combined.includes('samsung') ||
    combined.includes('galaxy s') ||
    combined.includes('galaxy a') ||
    combined.includes('galaxy z') ||
    combined.includes('xiaomi') ||
    combined.includes('redmi') ||
    combined.includes('poco') ||
    combined.includes('pixel') ||
    combined.includes('honor') ||
    combined.includes('huawei') ||
    combined.includes('realme') ||
    combined.includes('oneplus') ||
    combined.includes('nothing phone')
  ) {
    return 'Смартфоны';
  }

  if (params.productId) {
    const catId = params.productCategoryMap.get(params.productId);
    const cat = catId ? params.categoryMap.get(catId) : undefined;
    if (cat?.isDevice) return 'Смартфоны';
  }

  return 'Услуги / Прочее';
}

function isUsedConditionValue(raw: string | null | undefined): boolean {
  const val = String(raw ?? '').trim().toLowerCase();
  if (!val) return false;
  if (
    val === 'new' ||
    val === 'новый' ||
    val === 'новое' ||
    val === 'новая' ||
    val === 'service' ||
    val === 'услуга'
  ) {
    return false;
  }
  return (
    val === 'used' ||
    val === 'bu' ||
    val === 'b/u' ||
    val.includes('б/у') ||
    val.includes('б.у') ||
    val.includes('used') ||
    val.includes('trade') ||
    val.includes('трейд') ||
    val.startsWith('grade')
  );
}

function classifyPayrollCategory(params: {
  item: RawSaleItemRow;
  productCategoryMap: Map<string, string>;
  categoryMap: Map<string, CategoryRecord>;
  unitUsedMap: Map<string, boolean>;
  productUsedMap: Map<string, boolean>;
  productTrackSerialMap: Map<string, boolean>;
}): PayrollCategoryKey {
  const {
    item,
    productCategoryMap,
    categoryMap,
    unitUsedMap,
    productUsedMap,
    productTrackSerialMap,
  } = params;

  const lowerName = item.name.toLowerCase();

  if (item.kind === 'service') {
    if (
      lowerName.includes('ремонт') ||
      lowerName.includes('замена дисплея') ||
      lowerName.includes('замена экрана') ||
      lowerName.includes('замена акб') ||
      lowerName.includes('пайка') ||
      lowerName.includes('диагностик') ||
      lowerName.includes('чистка динамик')
    ) {
      return 'repairs';
    }
    return 'services';
  }

  let catTrail = '';
  let catIsUsed = false;
  let catIsDevice = false;

  if (item.productId) {
    let curCatId: string | null = productCategoryMap.get(item.productId) ?? null;
    let guard = 0;
    while (curCatId && guard < 5) {
      const cat = categoryMap.get(curCatId);
      if (!cat) break;
      catTrail += ` ${cat.name}`;
      if (cat.isUsed) catIsUsed = true;
      if (cat.isDevice) catIsDevice = true;
      curCatId = cat.parentId;
      guard += 1;
    }
  }

  const combined = `${catTrail} ${item.name}`.toLowerCase();

  const isUsed =
    isUsedConditionValue(item.condition) ||
    (item.unitId ? Boolean(unitUsedMap.get(item.unitId)) : false) ||
    (item.productId ? Boolean(productUsedMap.get(item.productId)) : false) ||
    catIsUsed ||
    /(?:^|[\s([•·/-])(б\/у|б\.у\.|used|trade-in|трейд-ин)(?:$|[\s)\]•·,.-])/i.test(combined);

  if (isUsed) {
    return 'used_devices';
  }

  if (
    combined.includes('ремонт') ||
    combined.includes('запчаст') ||
    combined.includes('модуль диспл')
  ) {
    return 'repairs';
  }

  if (
    combined.includes('поклейк') ||
    combined.includes('перенос данн') ||
    combined.includes('настройк') ||
    combined.includes('активаци') ||
    combined.includes('установка прилож') ||
    combined.includes('создание apple id')
  ) {
    return 'services';
  }

  if (
    combined.includes('чехол') ||
    combined.includes('стекло') ||
    combined.includes('пленк') ||
    combined.includes('плёнк') ||
    combined.includes('кабель') ||
    combined.includes('заряд') ||
    combined.includes('адаптер') ||
    combined.includes('блок питан') ||
    combined.includes('ремешок') ||
    combined.includes('аксессуар') ||
    combined.includes('держател') ||
    combined.includes('powerbank') ||
    combined.includes('повербанк') ||
    combined.includes('картхолдер') ||
    combined.includes('стилус') ||
    combined.includes('переходник') ||
    combined.includes('защита камер')
  ) {
    return 'accessories';
  }

  const isDeviceOrTech =
    catIsDevice ||
    Boolean(item.unitId) ||
    Boolean(item.serial) ||
    (item.productId ? Boolean(productTrackSerialMap.get(item.productId)) : false) ||
    combined.includes('iphone') ||
    combined.includes('смартфон') ||
    combined.includes('телефон') ||
    combined.includes('samsung') ||
    combined.includes('galaxy') ||
    combined.includes('xiaomi') ||
    combined.includes('redmi') ||
    combined.includes('poco') ||
    combined.includes('pixel') ||
    combined.includes('honor') ||
    combined.includes('huawei') ||
    combined.includes('realme') ||
    combined.includes('oneplus') ||
    combined.includes('nothing') ||
    combined.includes('dyson') ||
    combined.includes('стайлер') ||
    combined.includes('фен') ||
    combined.includes('выпрямител') ||
    combined.includes('пылесос') ||
    combined.includes('macbook') ||
    combined.includes('ноутбук') ||
    combined.includes('ipad') ||
    combined.includes('планшет') ||
    combined.includes('airpods') ||
    combined.includes('наушник') ||
    combined.includes('apple watch') ||
    combined.includes('часы') ||
    combined.includes('playstation') ||
    combined.includes('ps5') ||
    combined.includes('xbox') ||
    combined.includes('nintendo') ||
    combined.includes('steam deck') ||
    combined.includes('приставк') ||
    combined.includes('колонк') ||
    combined.includes('яндекс станц') ||
    combined.includes('техник');

  if (isDeviceOrTech) {
    return 'new_devices';
  }

  if (item.price >= 10_000) {
    return 'new_devices';
  }

  return 'accessories';
}

function normalizeRepairRef(rawRef: string): string {
  return rawRef
    .trim()
    .toUpperCase()
    .replace(/^Р-/, '')
    .replace(/^R-/, '');
}

function mapRawPayMethodToBucket(method: string): 'Наличные' | 'Карта' | 'СБП' {
  const low = method.trim().toLowerCase();
  if (low === 'card') return 'Карта';
  if (low === 'sbp' || low === 'transfer') return 'СБП';
  return 'Наличные';
}

function mapBucketToPaymentFilter(
  bucket: 'Наличные' | 'Карта' | 'СБП' | 'Trade-In',
): Exclude<AnalyticsPaymentFilter, 'all'> {
  if (bucket === 'Карта') return 'card';
  if (bucket === 'СБП') return 'sbp';
  if (bucket === 'Trade-In') return 'tradein';
  return 'cash';
}

async function fetchAnalyticsRaw(params: {
  period: AnalyticsPeriod;
  customRange?: AnalyticsCustomDateRange;
  staff: StaffProfile;
  allowCost: boolean;
  isCurrentStaffOwner: boolean;
  reportPoint?: string;
}): Promise<AnalyticsRawPayload> {
  const win = getPeriodWindow(params.period, params.customRange);
  const prevWin = getPreviousPeriodWindow(win);
  // Загружаем текущее + предыдущее окно одним запросом для мгновенного расчёта Δ% без лишних RTT
  const fetchStartIso = prevWin.start.toISOString();
  const periodStartIso = win.start.toISOString();
  const periodEndExclusiveIso = win.endExclusive.toISOString();

  const cols = await resolveAllowedColumns();
  const saleItemCols = cols.sale_items || EXTENDED_ANALYTICS_SALE_ITEM_COLS;

  const fetchSalesSafe = async (): Promise<{ data: Array<Record<string, unknown>>; error: null }> => {
    try {
      const rows = await fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('sales')
            .select(
              'id,num,point_id,warehouse_id,shift_id,subtotal,discount,tradein_amount,total,status,staff_id,created_at',
            )
            .gte('created_at', fetchStartIso)
            .lt('created_at', periodEndExclusiveIso)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 35_000, context: 'sales' },
      );
      return { data: rows, error: null };
    } catch {
      const rows = await fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('sales')
            .select(
              'id,num,point_id,warehouse_id,subtotal,discount,tradein_amount,total,status,staff_id,created_at',
            )
            .gte('created_at', fetchStartIso)
            .lt('created_at', periodEndExclusiveIso)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 35_000, context: 'sales' },
      );
      return { data: rows, error: null };
    }
  };

  const fetchStaffSafe = async (): Promise<
    Array<{ id?: string; full_name?: string; role?: string }>
  > => {
    try {
      const r = await supabase.from('staff').select('id,full_name,role');
      if (!r.error && Array.isArray(r.data)) {
        return r.data as Array<{ id?: string; full_name?: string; role?: string }>;
      }
    } catch {
      // fallback
    }
    try {
      const r2 = await supabase.from('staff').select('id,full_name');
      if (!r2.error && Array.isArray(r2.data)) {
        return r2.data as Array<{ id?: string; full_name?: string }>;
      }
    } catch {
      // ignore
    }
    return [];
  };

  const fetchRepairsSafe = async (): Promise<Array<Record<string, unknown>>> => {
    const lookbackIso = new Date(prevWin.start.getTime() - 60 * 24 * 60 * 60 * 1000).toISOString();
    try {
      return await fetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
        supabase
          .from('repairs')
          .select(
            'id,num,point_id,status,master_id,master,device,appearance,final_price,approved_sum,estimate,closed_at,created_at',
          )
          .eq('status', 'done')
          .gte('created_at', lookbackIso)
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
      );
    } catch {
      return safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
        supabase
          .from('repairs')
          .select(
            'id,num,point_id,status,master,device,appearance,final_price,approved_sum,estimate,closed_at,created_at',
          )
          .eq('status', 'done')
          .gte('created_at', lookbackIso)
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
      );
    }
  };

  const strict = params.reportPoint ? await import('./operations/report') : null;
  const [
    salesRes,
    staffRes,
    repairsRes,
    periodReturnsRes,
    shiftsRes,
    cashOpsRes,
    saleItemCostMap,
    repairPartCostMap,
  ] = strict && params.reportPoint
    ? await strict.readPointWindow(params.reportPoint, fetchStartIso, periodEndExclusiveIso)
    : await Promise.all([
    fetchSalesSafe(),
    fetchStaffSafe(),
    fetchRepairsSafe().catch(() => [] as Array<Record<string, unknown>>),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('returns')
        .select('id,sale_id,amount,method,created_at,return_items(sale_item_id,qty)')
        .gte('created_at', fetchStartIso)
        .lt('created_at', periodEndExclusiveIso)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('shifts')
        .select('id,num,point_id,status,opened_at,opened_by,closed_at,closed_by')
        .gte('opened_at', fetchStartIso)
        .lt('opened_at', periodEndExclusiveIso)
        .order('opened_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('cash_ops')
        .select('id,shift_id,type,method,amount,ref,note,created_at')
        .in('type', ['repair', 'cashout'])
        .gte('created_at', fetchStartIso)
        .lt('created_at', periodEndExclusiveIso)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    params.allowCost
      ? fetchNumericRpcCostMap('costs_sale_items')
      : Promise.resolve(new Map<string, number>()),
    params.allowCost
      ? fetchNumericRpcCostMap('costs_repair_parts')
      : Promise.resolve(new Map<string, number>()),
  ]);

  if (salesRes.error) throw mapBackendError(salesRes.error, 'sales');

  const staffNames: Record<string, string> = {
    [params.staff.id]: params.staff.fullName,
  };
  const staffOwnerFlags: Record<string, boolean> = {
    [params.staff.id]: params.isCurrentStaffOwner,
  };

  for (const s of staffRes) {
    if (s.id) {
      const sid = String(s.id);
      if (s.full_name) {
        staffNames[sid] = String(s.full_name);
      }
      const staffRoleVal = typeof s.role === 'string' ? s.role.trim().toLowerCase() : '';
      if (staffRoleVal === 'owner') {
        staffOwnerFlags[sid] = true;
      }
    }
  }

  const rawSales = ((salesRes.data ?? []) as Array<Record<string, unknown>>).map(
    (s): RawSaleRow => ({
      id: String(s.id ?? ''),
      num: String(s.num ?? ''),
      pointId: s.point_id ? String(s.point_id) : null,
      warehouseId: String(s.warehouse_id ?? ''),
      shiftId: s.shift_id ? String(s.shift_id) : null,
      subtotal: Number(s.subtotal ?? 0),
      discount: Number(s.discount ?? 0),
      tradeInAmount: Number(s.tradein_amount ?? 0),
      total: Number(s.total ?? 0),
      status: String(s.status ?? 'done'),
      staffId: s.staff_id ? String(s.staff_id) : null,
      createdAt: String(s.created_at ?? ''),
    }),
  );

  const rawShifts: RawShiftRow[] = shiftsRes.map((sh) => ({
    id: String(sh.id ?? ''),
    num: String(sh.num ?? ''),
    pointId: sh.point_id ? String(sh.point_id) : null,
    status: sh.status === 'open' ? 'open' : 'closed',
    openedAt: String(sh.opened_at ?? ''),
    openedBy: sh.opened_by ? String(sh.opened_by) : null,
    closedAt: sh.closed_at ? String(sh.closed_at) : null,
    closedBy: sh.closed_by ? String(sh.closed_by) : null,
  }));

  const rawCashOps: RawCashOpRow[] = cashOpsRes.map((op) => ({
    id: String(op.id ?? ''),
    shiftId: op.shift_id ? String(op.shift_id) : null,
    type: String(op.type ?? ''),
    method: String(op.method ?? 'cash'),
    amount: Number(op.amount ?? 0),
    ref: String(op.ref ?? '').trim(),
    note: String(op.note ?? '').trim(),
    createdAt: String(op.created_at ?? ''),
  }));

  const saleIds = rawSales.map((s) => s.id);

  const chunkIds = <T,>(arr: T[], size: number): T[][] => {
    const res: T[][] = [];
    for (let i = 0; i < arr.length; i += size) {
      res.push(arr.slice(i, i + size));
    }
    return res;
  };
  const saleIdChunks = chunkIds(saleIds, strict ? 80 : 250);
  const saleIdChunks = chunkIds(saleIds, 250);

  const rawSaleItems: RawSaleItemRow[] = [];
  const rawSalePayments: RawSalePaymentRow[] = [];
  const saleReturnsList: Array<Record<string, unknown>> = [];

  if (saleIdChunks.length > 0) {
    await Promise.all(
      saleIdChunks.map(async (idsChunk) => {
        const fetchChunkItems = async () => {
          try {
            return await fetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
              supabase
                .from('sale_items')
                .select(saleItemCols)
                .in('sale_id', idsChunk)
                .order('id', { ascending: true })
                .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
            );
          } catch {
            return safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
              supabase
                .from('sale_items')
                .select(MINIMAL_ANALYTICS_SALE_ITEM_COLS)
                .in('sale_id', idsChunk)
                .order('id', { ascending: true })
                .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
            );
          }
        };

        const [itemsChunk, paymentsChunk, returnsChunk] = strict
          ? await strict.readReceiptGroup(idsChunk, saleItemCols)
          : await Promise.all([
          fetchChunkItems(),
          safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
            supabase
              .from('sale_payments')
              .select('sale_id,method,amount')
              .in('sale_id', idsChunk)
              .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
          ),
          safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
            supabase
              .from('returns')
              .select('id,sale_id,amount,method,created_at,return_items(sale_item_id,qty)')
              .in('sale_id', idsChunk)
              .order('id', { ascending: true })
              .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
          ),
        ]);

        for (const it of itemsChunk) {
          rawSaleItems.push({
            id: Number(it.id ?? 0),
            saleId: String(it.sale_id ?? ''),
            productId: it.product_id ? String(it.product_id) : null,
            unitId: it.unit_id ? String(it.unit_id) : null,
            name: String(it.name ?? 'Позиция'),
            kind: it.kind ? String(it.kind) : null,
            serial: String(it.serial ?? '').trim(),
            condition: String(it.condition ?? '').trim(),
            qty: Math.max(1, Number(it.qty ?? 1)),
            price: Number(it.price ?? 0),
            lineDiscount: Number(it.line_discount ?? 0),
            inlineCost: params.allowCost && it.cost != null ? Number(it.cost) : null,
          });
        }

        for (const p of paymentsChunk) {
          rawSalePayments.push({
            saleId: String(p.sale_id ?? ''),
            method: String(p.method ?? 'cash'),
            amount: Number(p.amount ?? 0),
          });
        }

        for (const ret of returnsChunk) {
          saleReturnsList.push(ret);
        }
      }),
    );
  }

  const returnsMap = new Map<string, RawReturnRow>();
  for (const rawRet of [...periodReturnsRes, ...saleReturnsList]) {
    const id = String(rawRet.id ?? '');
    if (!id || returnsMap.has(id)) continue;
    const retItems = Array.isArray(rawRet.return_items)
      ? (rawRet.return_items as Array<{ sale_item_id?: number; qty?: number }>).map((ri) => ({
          saleItemId: Number(ri.sale_item_id ?? 0),
          qty: Number(ri.qty ?? 0),
        }))
      : [];
    returnsMap.set(id, {
      id,
      saleId: String(rawRet.sale_id ?? ''),
      amount: Number(rawRet.amount ?? 0),
      method: String(rawRet.method ?? 'cash'),
      createdAt: String(rawRet.created_at ?? ''),
      items: retItems,
    });
  }

  const fetchStartMs = prevWin.start.getTime();
  const endMs = win.endExclusive.getTime();
  const filteredRepairs = repairsRes.filter((r) => {
    const ts = String(r.closed_at || r.created_at || '');
    if (!ts) return false;
    const ms = new Date(ts).getTime();
    return Number.isFinite(ms) && ms >= fetchStartMs && ms < endMs;
  });

  const repairIds = filteredRepairs.map((r) => String(r.id ?? '')).filter(Boolean);
  const repairPartsCostByRepairId = new Map<string, number>();

  if (params.allowCost && repairIds.length > 0) {
    const partsRes = strict ? await strict.readRepairCosts(repairIds, repairPartCostMap) : await supabase
      .from('repair_parts')
      .select('id,repair_id,product_id,qty,returned')
      .in('repair_id', repairIds.slice(0, 250))
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      );
    const missingProdIds = Array.from(
      new Set(
        partsRes
          .filter((rp) => !rp.returned && !repairPartCostMap.has(String(rp.id ?? '')) && rp.product_id)
          .map((rp) => String(rp.product_id)),
      ),
    );
    const fallbackProdCost = new Map<string, number>();
    if (missingProdIds.length > 0) {
      const prodRows = await supabase
        .from('products')
        .select('id,cost')
        .in('id', missingProdIds)
        .then(
          (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
          () => [] as Array<Record<string, unknown>>,
        );
      for (const pr of prodRows) {
        if (pr.cost != null) {
          fallbackProdCost.set(String(pr.id ?? ''), Math.max(0, Number(pr.cost) || 0));
        }
      }
    }
    for (const rp of partsRes) {
      if (rp.returned) continue;
      const repId = String(rp.repair_id ?? '');
      const partCost =
        repairPartCostMap.get(String(rp.id ?? '')) ??
        (rp.product_id ? (fallbackProdCost.get(String(rp.product_id)) ?? 0) : 0);
      const qty = Math.max(1, Number(rp.qty ?? 1));
      repairPartsCostByRepairId.set(
        repId,
        (repairPartsCostByRepairId.get(repId) ?? 0) + partCost * qty,
      );
    }
  }

  const doneRepairs: RawRepairDoneRow[] = filteredRepairs.map((r) => {
    const id = String(r.id ?? '');
    const finalPrice = Number(r.final_price ?? 0);
    const approvedSum = r.approved_sum != null ? Number(r.approved_sum) : 0;
    const estimate = Number(r.estimate ?? 0);
    const revenue = finalPrice > 0 ? finalPrice : approvedSum > 0 ? approvedSum : estimate;
    const parsedApp = parseAppearanceField(String(r.appearance ?? ''));
    const whPartsCost = repairPartsCostByRepairId.get(id) ?? 0;
    const totalPartsCost = params.allowCost
      ? fromKopeks(toKopeks(whPartsCost) + toKopeks(parsedApp.customPartsPurchaseCost))
      : 0;
    return {
      id,
      num: String(r.num ?? ''),
      pointId: r.point_id ? String(r.point_id) : null,
      masterId: r.master_id ? String(r.master_id) : null,
      masterName: String(r.master ?? '').trim(),
      intakeSellerId: parsedApp.sellerId,
      intakeSellerName: parsedApp.sellerName,
      device: String(r.device ?? '').trim(),
      revenue: Math.max(0, revenue),
      partsCost: totalPartsCost,
      closedAt: String(r.closed_at || r.created_at || ''),
    };
  });

  if (strict && params.allowCost) {
    await strict.readCosts('costs_sale_items', rawSaleItems.map(row => String(row.id)), saleItemCostMap);
  }
  const saleItemCosts: Record<string, number> = {};
  if (params.allowCost) {
    for (const [k, v] of saleItemCostMap.entries()) {
      saleItemCosts[k] = v;
    }
  }

  return {
    fetchStartIso,
    periodStartIso,
    periodEndExclusiveIso,
    daysCount: win.daysCount,
    sales: rawSales,
    saleItems: rawSaleItems,
    salePayments: rawSalePayments,
    returns: Array.from(returnsMap.values()),
    doneRepairs,
    shifts: rawShifts,
    cashOps: rawCashOps,
    staffNames,
    staffOwnerFlags,
    saleItemCosts,
  };
}

interface WindowAggregationResult {
  grossSalesKopeks: number;
  totalRefundsKopeks: number;
  totalNetRevenueKopeks: number;
  totalNetCogsKopeks: number;
  totalNetMarginKopeks: number;
  posActiveReceiptsCount: number;
  returnedReceiptsCount: number;
  repairsCount: number;
  totalOrdersCount: number;
  averageCheckRub: number;
  marginRub: number | null;
  marginPct: number | null;
  dailySeries: AnalyticsDailyPoint[];
  categoriesBreakdown: AnalyticsCategorySlice[];
  paymentsBreakdown: AnalyticsPaymentBar[];
  sellersLeaderboard: AnalyticsSellerRow[];
  availableSellers: Array<{ staffId: string; name: string }>;
  topProductsAbc: AnalyticsTopProductAbcRow[];
  zeroCostItems: AnalyticsZeroCostAuditItem[];
  cashoutExpensesRub: number;
  cashoutItems: AnalyticsCashoutExpenseRow[];
  acquiringFeeRub: number;
  cardAcquiringFeeRub: number;
  sbpAcquiringFeeRub: number;
  payrollReceipts: PayrollReceiptInput[];
  payrollShifts: PayrollShiftInput[];
  coveredRetailShiftDaysBySeller: Record<string, string[]>;
}

export interface UseAnalyticsDataParams {
  period: AnalyticsPeriod;
  customRange?: AnalyticsCustomDateRange;
  locationId: 'all' | string;
  slices?: Partial<AnalyticsSliceFilters>;
  settings?: AnalyticsSettingsConfig;
  staff: StaffProfile;
  stores?: StorePoint[];
  archivedIds?: string[];
  /** Strict point-scoped reads for the opt-in operations report only. */
  operationsReport?: boolean;
}

export function useAnalyticsData({
  period = '30d',
  customRange,
  locationId = 'all',
  slices: slicesProp,
  settings: settingsProp,
  staff,
  stores,
  archivedIds,
  operationsReport = false,
}: UseAnalyticsDataParams) {
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;
  const isCurrentStaffOwner = perms.role === 'owner';

  const effectiveSettings = useMemo(
    () => settingsProp ?? createDefaultAnalyticsSettings(),
    [settingsProp],
  );

  const slices: AnalyticsSliceFilters = useMemo(
    () => ({
      stream: slicesProp?.stream ?? 'all',
      condition: slicesProp?.condition ?? 'all',
      sellerId: slicesProp?.sellerId ?? 'all',
      paymentMethod: slicesProp?.paymentMethod ?? 'all',
    }),
    [slicesProp?.stream, slicesProp?.condition, slicesProp?.sellerId, slicesProp?.paymentMethod],
  );

  const stockQuery = useStockList(staff);

  const customRangeKey =
    period === 'custom' ? `${customRange?.from ?? ''}..${customRange?.to ?? ''}` : '';

  const rawQuery = useQuery({
    queryKey: [
      'analytics-dashboard-raw',
      period,
      customRangeKey,
      staff.id,
      perms.role ?? 'seller',
      showCost,
      ...(operationsReport ? ['operations', locationId, getQueryScope()] : []),
    ],
    queryFn: () =>
      fetchAnalyticsRaw({
        period,
        customRange,
        staff,
        allowCost: showCost,
        isCurrentStaffOwner,
        reportPoint: operationsReport ? locationId : undefined,
      }),
    staleTime: 60_000,
    placeholderData: operationsReport ? undefined : keepPreviousData,
    ...(operationsReport ? { gcTime: 0, retry: false } : {}),
  });

  const data = useMemo<AnalyticsAggregatedData>(() => {
    const win = getPeriodWindow(period, customRange);
    const prevWin = getPreviousPeriodWindow(win);
    const { start, endExclusive, daysCount, periodKey, rangeLabel, isFullCalendarMonth } = win;

    const stockData = stockQuery.data;
    const raw = rawQuery.data;

    const warehouses = stockData?.warehouses ?? [];
    const categories = stockData?.categories ?? [];
    const products = stockData?.products ?? [];
    const stockRows = stockData?.rows ?? [];

    const warnDays = Math.max(3, effectiveSettings.deadStockWarnDays || 30);
    const critDays = Math.max(warnDays + 1, effectiveSettings.deadStockCritDays || 60);

    const archivedSet = new Set<string>(archivedIds ?? []);
    const visiblePointIdSet = new Set<string>();
    const pointNameMap = new Map<string, string>();
    for (const st of stores ?? []) {
      visiblePointIdSet.add(st.id);
      pointNameMap.set(st.id, st.name);
    }

    const isPointAllowedInScope = (
      ptId: string | null | undefined,
      whId?: string | null,
    ): boolean => {
      if (whId && archivedSet.has(whId)) return false;
      if (ptId && archivedSet.has(ptId)) return false;
      if (locationId !== 'all') {
        return ptId === locationId;
      }
      if (ptId && visiblePointIdSet.size > 0 && !visiblePointIdSet.has(ptId)) {
        return false;
      }
      return true;
    };

    const warehousePointMap = new Map<string, string | null>();
    for (const st of stores ?? []) {
      if (st.cashWh) warehousePointMap.set(st.cashWh, st.id);
      if (st.serviceWh) warehousePointMap.set(st.serviceWh, st.id);
    }
    for (const w of warehouses) {
      warehousePointMap.set(w.id, w.pointId);
      if (w.pointId && w.pointName && !pointNameMap.has(w.pointId)) {
        pointNameMap.set(w.pointId, w.pointName);
      }
    }

    const categoryMap = new Map<string, CategoryRecord>(categories.map((c) => [c.id, c]));
    const productCategoryMap = new Map<string, string>();
    const productCostFallbackMap = new Map<string, number>();
    const productCostByNameMap = new Map<string, number>();
    const productUsedMap = new Map<string, boolean>();
    const productTrackSerialMap = new Map<string, boolean>();

    for (const p of products) {
      productCategoryMap.set(p.id, p.categoryId);
      productUsedMap.set(p.id, isUsedConditionValue(p.condition));
      productTrackSerialMap.set(p.id, Boolean(p.trackSerial));
      if (showCost && p.cost != null && p.cost > 0) {
        productCostFallbackMap.set(p.id, p.cost);
        const lowName = p.name.trim().toLowerCase();
        if (lowName && !productCostByNameMap.has(lowName)) {
          productCostByNameMap.set(lowName, p.cost);
        }
      }
    }

    const unitCostFallbackMap = new Map<string, number>();
    const unitCostBySerialMap = new Map<string, number>();
    const unitUsedMap = new Map<string, boolean>();
    for (const r of stockRows) {
      if (r.unitId) {
        unitUsedMap.set(r.unitId, r.conditionKind === 'used');
        if (showCost && r.cost != null && r.cost > 0) {
          unitCostFallbackMap.set(r.unitId, r.cost);
        }
      }
      if (showCost && r.cost != null && r.cost > 0) {
        const ser = (r.imei || r.serialNo || '').trim().toLowerCase();
        if (ser && !unitCostBySerialMap.has(ser)) {
          unitCostBySerialMap.set(ser, r.cost);
        }
      }
    }

    // 1. Dead Stock агрегация с учётом настраиваемых порогов warnDays / critDays
    let deadWarnCount = 0;
    let deadWarnUnits = 0;
    let deadWarnRetailKopeks = 0;
    let deadWarnCostKopeks = 0;
    let deadCritCount = 0;
    let deadCritRetailKopeks = 0;

    const activeAgingCandidates: Array<{ row: StockRow; days: number }> = [];

    for (const row of stockRows) {
      if (row.status === 'sold' || row.qty <= 0) continue;
      const rowPointId = row.pointId ?? warehousePointMap.get(row.warehouseId) ?? null;
      if (!isPointAllowedInScope(rowPointId, row.warehouseId)) continue;
      if (slices.condition === 'new' && row.conditionKind === 'used') continue;
      if (slices.condition === 'used' && row.conditionKind !== 'used') continue;

      const days = getDaysInStock(row.createdAt);
      if (days == null) continue;

      if (days >= warnDays) {
        const qty = row.isSerialized ? 1 : Math.max(1, row.qty);
        deadWarnCount += 1;
        deadWarnUnits += qty;
        deadWarnRetailKopeks += toKopeks(row.price) * qty;
        if (showCost && row.cost != null) {
          deadWarnCostKopeks += toKopeks(row.cost) * qty;
        }
        if (days >= critDays) {
          deadCritCount += 1;
          deadCritRetailKopeks += toKopeks(row.price) * qty;
        }
        activeAgingCandidates.push({ row, days });
      }
    }

    activeAgingCandidates.sort((a, b) => {
      if (b.days !== a.days) return b.days - a.days;
      return b.row.price - a.row.price;
    });

    const topDeadStock: AnalyticsDeadStockItem[] = activeAgingCandidates
      .slice(0, 10)
      .map(({ row, days }) => ({
        rowId: row.rowId,
        model: row.model,
        codeDisplay: row.imei || row.serialNo || row.barcode || 'Без IMEI',
        pointName: row.pointName,
        days,
        ageStatus: days >= critDays ? 'dead' : 'aging',
        price: row.price,
        cost: showCost ? row.cost : null,
        qty: row.qty,
      }));

    // Постоянные расходы периода и план выручки из настроек Аналитики
    const fixedOpexBreakdown: Array<{ id: string; name: string; periodAmountRub: number }> = [];
    let fixedOpexProratedK = 0;
    for (const exp of effectiveSettings.fixedMonthlyExpenses) {
      if (!exp.enabled || exp.monthlyAmountRub <= 0) continue;
      const periodRub = isFullCalendarMonth
        ? exp.monthlyAmountRub
        : fromKopeks(Math.round((toKopeks(exp.monthlyAmountRub) * daysCount) / 30));
      fixedOpexBreakdown.push({
        id: exp.id,
        name: exp.name,
        periodAmountRub: periodRub,
      });
      fixedOpexProratedK += toKopeks(periodRub);
    }

    const monthlyTargetRub = Math.max(0, effectiveSettings.monthlyRevenueTargetRub || 0);
    const periodRevenueTargetRub =
      monthlyTargetRub > 0
        ? isFullCalendarMonth
          ? monthlyTargetRub
          : Math.round((monthlyTargetRub * daysCount) / 30)
        : 0;

    if (!raw) {
      const emptyDays: AnalyticsDailyPoint[] = [];
      for (let i = 0; i < daysCount; i += 1) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        const key = toLocalDayKey(d);
        emptyDays.push({
          date: formatDayShort(key),
          isoDate: key,
          revenue: 0,
          margin: 0,
        });
      }
      return {
        kpis: {
          revenue: 0,
          grossRevenueBeforeRefunds: 0,
          refundsTotal: 0,
          receiptsCount: 0,
          posReceiptsCount: 0,
          repairsCount: 0,
          returnedReceiptsCount: 0,
          averageCheck: 0,
          marginRub: showCost ? 0 : null,
          marginPct: showCost ? 0 : null,
          deadStockWarnDays: warnDays,
          deadStockCritDays: critDays,
          deadStock30Count: deadWarnCount,
          deadStock30Units: deadWarnUnits,
          deadStock30RetailRub: fromKopeks(deadWarnRetailKopeks),
          deadStock30CostRub: showCost ? fromKopeks(deadWarnCostKopeks) : null,
          deadStock60Count: deadCritCount,
          deadStock60RetailRub: fromKopeks(deadCritRetailKopeks),
        },
        comparison: null,
        operatingExpenses: {
          cogsRub: showCost ? 0 : null,
          acquiringFeeRub: 0,
          cardAcquiringFeeRub: 0,
          sbpAcquiringFeeRub: 0,
          cashoutExpensesRub: 0,
          cashoutItems: [],
          fixedOpexProratedRub: fromKopeks(fixedOpexProratedK),
          fixedOpexBreakdown,
          periodRevenueTargetRub,
          revenueTargetCompletionPct: periodRevenueTargetRub > 0 ? 0 : null,
        },
        hasSalesData: false,
        dailySeries: emptyDays,
        categoriesBreakdown: [],
        paymentsBreakdown: [],
        sellersLeaderboard: [],
        availableSellers: [],
        topProductsAbc: [],
        zeroCostItems: [],
        topDeadStock,
        payrollSource: {
          periodKey,
          rangeLabel,
          daysCount,
          receipts: [],
          shifts: [],
        },
      };
    }

    const resolveSalePointId = (s: RawSaleRow): string | null =>
      s.pointId ?? warehousePointMap.get(s.warehouseId) ?? null;

    const shiftPointById = new Map<string, string | null>();
    for (const sh of raw.shifts) {
      shiftPointById.set(sh.id, sh.pointId);
    }

    // Индекс способов оплаты выданных ремонтов из cash_ops (type = 'repair')
    const repairPayMethodByNormRef = new Map<string, 'Наличные' | 'Карта' | 'СБП'>();
    for (const op of raw.cashOps) {
      if (op.type === 'repair' && op.ref) {
        repairPayMethodByNormRef.set(normalizeRepairRef(op.ref), mapRawPayMethodToBucket(op.method));
      }
    }

    const staffIdByLowerName = new Map<string, { id: string; name: string }>();
    for (const [sid, sname] of Object.entries(raw.staffNames)) {
      if (sname.trim()) {
        staffIdByLowerName.set(sname.trim().toLowerCase(), { id: sid, name: sname });
      }
    }

    const aggregateWindow = (
      winStart: Date,
      winEndExclusive: Date,
      winDaysCount: number,
      collectPayroll: boolean,
    ): WindowAggregationResult => {
      const winStartMs = winStart.getTime();
      const winEndMs = winEndExclusive.getTime();
      const inTimeWindow = (iso: string): boolean => {
        if (!iso) return false;
        const ms = new Date(iso).getTime();
        return Number.isFinite(ms) && ms >= winStartMs && ms < winEndMs;
      };

      const dayBuckets = new Map<
        string,
        { date: string; isoDate: string; revenueKopeks: number; marginKopeks: number }
      >();
      const orderedDayKeys: string[] = [];
      for (let i = 0; i < winDaysCount; i += 1) {
        const d = new Date(winStart);
        d.setDate(winStart.getDate() + i);
        const key = toLocalDayKey(d);
        orderedDayKeys.push(key);
        dayBuckets.set(key, {
          date: formatDayShort(key),
          isoDate: key,
          revenueKopeks: 0,
          marginKopeks: 0,
        });
      }

      const pointSales = raw.sales.filter(
        (s) =>
          inTimeWindow(s.createdAt) &&
          isPointAllowedInScope(resolveSalePointId(s), s.warehouseId),
      );
      const pointSaleMap = new Map<string, RawSaleRow>(pointSales.map((s) => [s.id, s]));

      const pointRepairs = raw.doneRepairs.filter(
        (r) => inTimeWindow(r.closedAt) && isPointAllowedInScope(r.pointId, null),
      );

      const pointShifts = raw.shifts.filter(
        (sh) => inTimeWindow(sh.openedAt) && isPointAllowedInScope(sh.pointId, null),
      );

      // Список доступных сотрудников в данном окне (до фильтра по конкретному сотруднику)
      const availableSellersMap = new Map<string, string>();
      for (const s of pointSales) {
        const sk = s.staffId || 'unknown-cashier';
        const sn = (s.staffId && raw.staffNames[s.staffId]) || 'Кассир точки';
        availableSellersMap.set(sk, sn);
      }
      for (const r of pointRepairs) {
        if (r.revenue <= 0) continue;
        let rId = 'unassigned-master';
        let rName = 'Мастер сервиса';
        if (r.masterId) {
          rId = r.masterId;
          rName = raw.staffNames[r.masterId] || r.masterName || 'Мастер сервиса';
        } else if (r.masterName && r.masterName !== 'Не назначен') {
          const matched = staffIdByLowerName.get(r.masterName.toLowerCase());
          if (matched) {
            rId = matched.id;
            rName = matched.name;
          } else {
            rId = `master:${r.masterName.toLowerCase()}`;
            rName = r.masterName;
          }
        }
        availableSellersMap.set(rId, rName);
      }

      const returnedQtyByItemId = new Map<number, number>();
      const returnsBySaleId = new Map<string, RawReturnRow[]>();

      for (const ret of raw.returns) {
        if (!pointSaleMap.has(ret.saleId)) continue;
        const arr = returnsBySaleId.get(ret.saleId) ?? [];
        arr.push(ret);
        returnsBySaleId.set(ret.saleId, arr);
        for (const ri of ret.items) {
          if (ri.saleItemId > 0 && ri.qty > 0) {
            returnedQtyByItemId.set(
              ri.saleItemId,
              (returnedQtyByItemId.get(ri.saleItemId) ?? 0) + ri.qty,
            );
          }
        }
      }

      const itemsBySaleId = new Map<string, RawSaleItemRow[]>();
      for (const it of raw.saleItems) {
        if (!pointSaleMap.has(it.saleId)) continue;
        const arr = itemsBySaleId.get(it.saleId) ?? [];
        arr.push(it);
        itemsBySaleId.set(it.saleId, arr);
      }

      const paymentsBySaleId = new Map<string, RawSalePaymentRow[]>();
      for (const p of raw.salePayments) {
        if (!pointSaleMap.has(p.saleId)) continue;
        const arr = paymentsBySaleId.get(p.saleId) ?? [];
        arr.push(p);
        paymentsBySaleId.set(p.saleId, arr);
      }

      let grossSalesKopeks = 0;
      let totalRefundsKopeks = 0;
      let totalNetRevenueKopeks = 0;
      let totalNetCogsKopeks = 0;
      let totalNetMarginKopeks = 0;
      let posActiveReceiptsCount = 0;
      let returnedReceiptsCount = 0;
      let repairsCount = 0;

      const categoryStats: Record<
        AnalyticsCategoryGroupName,
        { revK: number; marginK: number; qty: number }
      > = {
        Смартфоны: { revK: 0, marginK: 0, qty: 0 },
        'Техника / Dyson': { revK: 0, marginK: 0, qty: 0 },
        Аксессуары: { revK: 0, marginK: 0, qty: 0 },
        Ремонты: { revK: 0, marginK: 0, qty: 0 },
        'Услуги / Прочее': { revK: 0, marginK: 0, qty: 0 },
      };

      const paymentNetK: Record<'Наличные' | 'Карта' | 'СБП' | 'Trade-In', number> = {
        Наличные: 0,
        Карта: 0,
        СБП: 0,
        'Trade-In': 0,
      };
      const paymentGrossK: Record<'Наличные' | 'Карта' | 'СБП' | 'Trade-In', number> = {
        Наличные: 0,
        Карта: 0,
        СБП: 0,
        'Trade-In': 0,
      };
      const paymentRefundK: Record<'Наличные' | 'Карта' | 'СБП' | 'Trade-In', number> = {
        Наличные: 0,
        Карта: 0,
        СБП: 0,
        'Trade-In': 0,
      };

      const sellerStats = new Map<
        string,
        {
          staffId: string;
          name: string;
          isOwnerAccount: boolean;
          posReceiptsCount: number;
          repairsCount: number;
          returnedReceiptsCount: number;
          revenueKopeks: number;
          marginKopeks: number;
        }
      >();

      const productAbcMap = new Map<
        string,
        {
          key: string;
          name: string;
          category: AnalyticsCategoryGroupName;
          isUsed: boolean;
          qty: number;
          revK: number;
          costK: number;
        }
      >();

      const zeroCostItems: AnalyticsZeroCostAuditItem[] = [];
      const payrollReceipts: PayrollReceiptInput[] = [];
      const zeroCostMode: ZeroCostMode = effectiveSettings.zeroCostMode;

      // Обработка розничных продаж POS (если срез потока не ограничен только Сервисом)
      if (slices.stream !== 'service') {
        for (const sale of pointSales) {
          const sellerKey = sale.staffId || 'unknown-cashier';
          const sellerName = (sale.staffId && raw.staffNames[sale.staffId]) || 'Кассир точки';
          const isSellerOwner =
            Boolean(sale.staffId && raw.staffOwnerFlags[sale.staffId]) ||
            sellerName.trim().toLowerCase() === 'владелец';

          if (slices.sellerId !== 'all' && sellerKey !== slices.sellerId) {
            continue;
          }

          const saleItems = itemsBySaleId.get(sale.id) ?? [];
          const salePayments = paymentsBySaleId.get(sale.id) ?? [];
          const saleReturns = returnsBySaleId.get(sale.id) ?? [];

          // Локальная разбивка оплат данного чека
          const salePayGross: Record<'Наличные' | 'Карта' | 'СБП' | 'Trade-In', number> = {
            Наличные: 0,
            Карта: 0,
            СБП: 0,
            'Trade-In': 0,
          };
          const salePayRet: Record<'Наличные' | 'Карта' | 'СБП' | 'Trade-In', number> = {
            Наличные: 0,
            Карта: 0,
            СБП: 0,
            'Trade-In': 0,
          };

          if (salePayments.length > 0) {
            for (const p of salePayments) {
              const pk = Math.max(0, toKopeks(p.amount));
              const bucket = mapRawPayMethodToBucket(p.method);
              salePayGross[bucket] += pk;
            }
          } else if (sale.total > 0) {
            salePayGross.Наличные += toKopeks(sale.total);
          }

          if (sale.tradeInAmount > 0) {
            salePayGross['Trade-In'] += toKopeks(sale.tradeInAmount);
          }

          for (const ret of saleReturns) {
            const rk = Math.max(0, toKopeks(ret.amount));
            const bucket = mapRawPayMethodToBucket(ret.method);
            salePayRet[bucket] += rk;
          }

          // Если включён срез по способу оплаты — проверяем наличие оплаты данным способом
          if (slices.paymentMethod !== 'all') {
            const targetBucket =
              slices.paymentMethod === 'card'
                ? 'Карта'
                : slices.paymentMethod === 'sbp'
                  ? 'СБП'
                  : slices.paymentMethod === 'tradein'
                    ? 'Trade-In'
                    : 'Наличные';
            if (salePayGross[targetBucket] <= 0) {
              continue;
            }
          }

          const saleFullGrossK = toKopeks(sale.total) + toKopeks(sale.tradeInAmount);
          const saleReturnedK = saleReturns.reduce((acc, r) => acc + toKopeks(r.amount), 0);
          const saleFullNetK = Math.max(0, saleFullGrossK - saleReturnedK);

          const rawLinesGrossK = saleItems.map((it) =>
            Math.max(0, toKopeks(it.price) * it.qty - toKopeks(it.lineDiscount)),
          );
          const sumRawLinesGrossK = rawLinesGrossK.reduce((a, b) => a + b, 0);
          const payrollLines: PayrollReceiptLineInput[] = [];
          let allocatedPayrollGrossK = 0;

          let allRemainingItemsGrossK = 0;
          let matchedRemainingItemsGrossK = 0;
          let matchedGrossLinesK = 0;
          let matchedRetLinesK = 0;
          let matchedCostK = 0;
          let hasAnyConditionMatchedItem = saleItems.length === 0 && slices.condition === 'all';

          const matchedItemBuckets: Array<{
            it: RawSaleItemRow;
            group: AnalyticsCategoryGroupName;
            isUsed: boolean;
            effQty: number;
            lineNetK: number;
            lineCostK: number;
            rawRecordedCost: number | null;
            warehouseFallbackCost: number | null;
            isServiceItem: boolean;
            excludedFromMargin: boolean;
          }> = [];

          for (let idx = 0; idx < saleItems.length; idx += 1) {
            const it = saleItems[idx];
            const fullLineNetK = rawLinesGrossK[idx];

            let scaledFullGrossK = fullLineNetK;
            if (sumRawLinesGrossK > 0 && sumRawLinesGrossK !== saleFullGrossK) {
              if (idx === saleItems.length - 1) {
                scaledFullGrossK = Math.max(0, saleFullGrossK - allocatedPayrollGrossK);
              } else {
                scaledFullGrossK = Math.round((saleFullGrossK * fullLineNetK) / sumRawLinesGrossK);
                allocatedPayrollGrossK += scaledFullGrossK;
              }
            }

            const retQty = Math.min(it.qty, returnedQtyByItemId.get(it.id) ?? 0);
            const effQty = Math.max(0, it.qty - retQty);

            const payrollCat = classifyPayrollCategory({
              item: it,
              productCategoryMap,
              categoryMap,
              unitUsedMap,
              productUsedMap,
              productTrackSerialMap,
            });

            const isUsedItem = payrollCat === 'used_devices';
            const isServiceItem =
              it.kind === 'service' || payrollCat === 'services' || payrollCat === 'repairs';

            // Определяем закупочную себестоимость с умным автоподхватом при sale_items.cost <= 0
            let resolvedUnitCost: number | null = null;
            let rawRecordedCost: number | null = null;
            let warehouseFallbackCost: number | null = null;
            let excludedFromMargin = false;

            if (showCost) {
              const rpcVal = raw.saleItemCosts[String(it.id)];
              rawRecordedCost =
                rpcVal != null ? rpcVal : it.inlineCost != null ? it.inlineCost : null;

              warehouseFallbackCost =
                (it.unitId ? unitCostFallbackMap.get(it.unitId) : undefined) ??
                (it.serial ? unitCostBySerialMap.get(it.serial.toLowerCase()) : undefined) ??
                (it.productId ? productCostFallbackMap.get(it.productId) : undefined) ??
                productCostByNameMap.get(it.name.trim().toLowerCase()) ??
                null;

              if (isServiceItem) {
                resolvedUnitCost =
                  rawRecordedCost != null && rawRecordedCost > 0 ? rawRecordedCost : 0;
              } else if (rawRecordedCost != null && rawRecordedCost > 0) {
                resolvedUnitCost = rawRecordedCost;
              } else if (zeroCostMode === 'as_is_zero') {
                resolvedUnitCost = 0;
              } else if (warehouseFallbackCost != null && warehouseFallbackCost > 0) {
                resolvedUnitCost = warehouseFallbackCost;
              } else if (zeroCostMode === 'strict_exclude') {
                resolvedUnitCost = null;
                excludedFromMargin = true;
              } else {
                resolvedUnitCost = 0;
              }
            }

            const lineRetRevK =
              retQty > 0 && it.qty > 0 ? Math.round((scaledFullGrossK * retQty) / it.qty) : 0;

            const matchesCondition =
              slices.condition === 'all' ||
              (slices.condition === 'used' && isUsedItem) ||
              (slices.condition === 'new' && !isUsedItem);

            if (matchesCondition) {
              hasAnyConditionMatchedItem = true;
              matchedGrossLinesK += scaledFullGrossK;
              matchedRetLinesK += lineRetRevK;

              if (collectPayroll) {
                payrollLines.push({
                  id: `sale-item-${it.id || `${sale.id}-${idx}`}`,
                  name: it.name,
                  serial: it.serial,
                  category: payrollCat,
                  qty: it.qty,
                  returnedQty: retQty,
                  grossRevenue: fromKopeks(scaledFullGrossK),
                  returnedRevenue: fromKopeks(lineRetRevK),
                  unitCost: resolvedUnitCost,
                });
              }
            }

            if (effQty > 0) {
              const effLineNetK =
                it.qty > 0 ? Math.round((fullLineNetK * effQty) / it.qty) : 0;
              allRemainingItemsGrossK += effLineNetK;

              if (matchesCondition) {
                matchedRemainingItemsGrossK += effLineNetK;
                const group = classifyItemCategory({
                  itemName: it.name,
                  itemKind: it.kind,
                  productId: it.productId,
                  productCategoryMap,
                  categoryMap,
                });

                const lineCostK = showCost
                  ? excludedFromMargin
                    ? effLineNetK
                    : toKopeks(resolvedUnitCost ?? 0) * effQty
                  : 0;

                matchedItemBuckets.push({
                  it,
                  group,
                  isUsed: isUsedItem,
                  effQty,
                  lineNetK: effLineNetK,
                  lineCostK,
                  rawRecordedCost,
                  warehouseFallbackCost,
                  isServiceItem,
                  excludedFromMargin,
                });
              }
            }
          }

          if (!hasAnyConditionMatchedItem) {
            continue;
          }

          // Масштабируем выручку чека под выбранный срез состояния (если в чеке были и новые, и Б/У товары)
          const conditionShareRatio =
            slices.condition === 'all'
              ? 1
              : allRemainingItemsGrossK > 0
                ? matchedRemainingItemsGrossK / allRemainingItemsGrossK
                : saleFullGrossK > 0
                  ? matchedGrossLinesK / saleFullGrossK
                  : 0;

          const effectiveSaleGrossK =
            slices.condition === 'all' ? saleFullGrossK : matchedGrossLinesK;
          const effectiveSaleReturnedK =
            slices.condition === 'all'
              ? saleReturnedK
              : Math.max(matchedRetLinesK, Math.round(saleReturnedK * conditionShareRatio));
          const effectiveSaleNetK =
            slices.condition === 'all'
              ? saleFullNetK
              : Math.max(0, Math.round(saleFullNetK * conditionShareRatio));

          const isFullyReturnedSale =
            sale.status === 'returned' ||
            (effectiveSaleGrossK > 0 &&
              effectiveSaleNetK === 0 &&
              effectiveSaleReturnedK >= effectiveSaleGrossK);

          grossSalesKopeks += effectiveSaleGrossK;
          totalRefundsKopeks += effectiveSaleReturnedK;
          totalNetRevenueKopeks += effectiveSaleNetK;

          if (isFullyReturnedSale) {
            returnedReceiptsCount += 1;
          } else {
            posActiveReceiptsCount += 1;
          }

          // Распределяем оплаты пропорционально доле среза
          for (const methodKey of ['Наличные', 'Карта', 'СБП', 'Trade-In'] as const) {
            if (
              slices.paymentMethod !== 'all' &&
              mapBucketToPaymentFilter(methodKey) !== slices.paymentMethod
            ) {
              continue;
            }
            const gK = Math.round(salePayGross[methodKey] * conditionShareRatio);
            const rK = Math.round(salePayRet[methodKey] * conditionShareRatio);
            paymentGrossK[methodKey] += gK;
            paymentRefundK[methodKey] += rK;
            paymentNetK[methodKey] = Math.max(0, paymentNetK[methodKey] + gK - rK);
          }

          // Распределяем чистую выручку и себестоимость по категориям, ABC-товарам и аудиту 0 ₽ закупки
          if (matchedItemBuckets.length > 0 && matchedRemainingItemsGrossK > 0) {
            for (const b of matchedItemBuckets) {
              const scaledRevK = Math.round(
                (effectiveSaleNetK * b.lineNetK) / matchedRemainingItemsGrossK,
              );
              const scaledCostK = showCost
                ? b.excludedFromMargin
                  ? scaledRevK
                  : b.lineCostK
                : 0;
              const scaledMarginK = showCost ? scaledRevK - scaledCostK : 0;

              matchedCostK += scaledCostK;

              categoryStats[b.group].revK += scaledRevK;
              categoryStats[b.group].marginK += scaledMarginK;
              categoryStats[b.group].qty += b.effQty;

              // ABC-агрегация по модели
              const cleanModel = b.it.name.trim() || 'Товар';
              const abcKey = `${cleanModel.toLowerCase()}::${b.isUsed ? 'used' : 'new'}`;
              const prevAbc = productAbcMap.get(abcKey) ?? {
                key: abcKey,
                name: cleanModel,
                category: b.group,
                isUsed: b.isUsed,
                qty: 0,
                revK: 0,
                costK: 0,
              };
              prevAbc.qty += b.effQty;
              prevAbc.revK += scaledRevK;
              prevAbc.costK += scaledCostK;
              productAbcMap.set(abcKey, prevAbc);

              // Аудит позиций, у которых в чеке была записана нулевая себестоимость
              if (
                collectPayroll &&
                showCost &&
                !b.isServiceItem &&
                scaledRevK > 0 &&
                (b.rawRecordedCost == null || b.rawRecordedCost <= 0)
              ) {
                const status: AnalyticsZeroCostAuditItem['status'] =
                  b.warehouseFallbackCost != null &&
                  b.warehouseFallbackCost > 0 &&
                  zeroCostMode !== 'as_is_zero'
                    ? 'recovered_from_stock'
                    : b.excludedFromMargin
                      ? 'excluded_from_margin'
                      : 'zero_cost_100_margin';

                zeroCostItems.push({
                  id: `zc-${sale.id}-${b.it.id}`,
                  saleId: sale.id,
                  saleNum: sale.num || sale.id.slice(0, 8).toUpperCase(),
                  createdAt: sale.createdAt,
                  sellerName,
                  itemName: cleanModel,
                  serial: b.it.serial,
                  qty: b.effQty,
                  revenueRub: fromKopeks(scaledRevK),
                  recoveredUnitCostRub:
                    b.warehouseFallbackCost != null && b.warehouseFallbackCost > 0
                      ? b.warehouseFallbackCost
                      : null,
                  status,
                });
              }
            }
          } else if (effectiveSaleNetK > 0) {
            categoryStats['Услуги / Прочее'].revK += effectiveSaleNetK;
            categoryStats['Услуги / Прочее'].marginK += showCost ? effectiveSaleNetK : 0;
            categoryStats['Услуги / Прочее'].qty += 1;
          }

          const saleMarginK = showCost ? effectiveSaleNetK - matchedCostK : 0;
          if (showCost) {
            totalNetCogsKopeks += matchedCostK;
            totalNetMarginKopeks += saleMarginK;
          }

          const dayKey = toLocalDayKey(sale.createdAt);
          const dayBucket = dayBuckets.get(dayKey);
          if (dayBucket) {
            dayBucket.revenueKopeks += effectiveSaleNetK;
            if (showCost) {
              dayBucket.marginKopeks += saleMarginK;
            }
          }

          const existingSeller = sellerStats.get(sellerKey) ?? {
            staffId: sellerKey,
            name: sellerName,
            isOwnerAccount: isSellerOwner,
            posReceiptsCount: 0,
            repairsCount: 0,
            returnedReceiptsCount: 0,
            revenueKopeks: 0,
            marginKopeks: 0,
          };
          if (isFullyReturnedSale) {
            existingSeller.returnedReceiptsCount += 1;
          } else {
            existingSeller.posReceiptsCount += 1;
          }
          existingSeller.revenueKopeks += effectiveSaleNetK;
          if (showCost) {
            existingSeller.marginKopeks += saleMarginK;
          }
          sellerStats.set(sellerKey, existingSeller);

          if (collectPayroll) {
            if (payrollLines.length === 0 && effectiveSaleGrossK > 0) {
              payrollLines.push({
                id: `sale-summary-${sale.id}`,
                name: `Чек №${sale.num || sale.id.slice(0, 8)}`,
                serial: '',
                category: 'services',
                qty: 1,
                returnedQty: effectiveSaleReturnedK >= effectiveSaleGrossK ? 1 : 0,
                grossRevenue: fromKopeks(effectiveSaleGrossK),
                returnedRevenue: fromKopeks(
                  Math.min(effectiveSaleGrossK, effectiveSaleReturnedK),
                ),
                unitCost: showCost ? 0 : null,
              });
            }

            const resolvedPtId = resolveSalePointId(sale);
            const resolvedPtName =
              (resolvedPtId && pointNameMap.get(resolvedPtId)) || 'Точка';

            payrollReceipts.push({
              id: sale.id,
              num: sale.num || sale.id.slice(0, 8).toUpperCase(),
              sourceType: 'sale',
              createdAt: sale.createdAt,
              pointId: resolvedPtId,
              pointName: resolvedPtName,
              shiftId: sale.shiftId,
              sellerId: sellerKey,
              sellerName,
              isOwnerAccount: isSellerOwner,
              grossTotal: fromKopeks(effectiveSaleGrossK),
              returnedTotal: fromKopeks(Math.min(effectiveSaleGrossK, effectiveSaleReturnedK)),
              items: payrollLines,
            });
          }
        }
      }

      // Обработка выданных ремонтов (сквозное включение в способы оплаты, продавцов, категории, ABC и ФОТ)
      if (slices.stream !== 'retail' && slices.condition === 'all') {
        for (const rep of pointRepairs) {
          const repRevK = toKopeks(rep.revenue);
          if (repRevK <= 0) continue;

          let repairSellerId = 'unassigned-master';
          let repairSellerName = 'Мастер сервиса';
          if (rep.masterId) {
            repairSellerId = rep.masterId;
            repairSellerName = raw.staffNames[rep.masterId] || rep.masterName || 'Мастер сервиса';
          } else if (rep.masterName && rep.masterName !== 'Не назначен') {
            const matched = staffIdByLowerName.get(rep.masterName.toLowerCase());
            if (matched) {
              repairSellerId = matched.id;
              repairSellerName = matched.name;
            } else {
              repairSellerId = `master:${rep.masterName.toLowerCase()}`;
              repairSellerName = rep.masterName;
            }
          }

          if (slices.sellerId !== 'all' && repairSellerId !== slices.sellerId) {
            continue;
          }

          const repPayBucket =
            (rep.num && repairPayMethodByNormRef.get(normalizeRepairRef(rep.num))) ||
            'Наличные';

          if (
            slices.paymentMethod !== 'all' &&
            mapBucketToPaymentFilter(repPayBucket) !== slices.paymentMethod
          ) {
            continue;
          }

          const isMasterOwner =
            Boolean(raw.staffOwnerFlags[repairSellerId]) ||
            repairSellerName.trim().toLowerCase() === 'владелец';

          const repCostK = showCost ? toKopeks(rep.partsCost) : 0;
          const repMarginK = showCost ? repRevK - repCostK : 0;

          repairsCount += 1;
          grossSalesKopeks += repRevK;
          totalNetRevenueKopeks += repRevK;
          if (showCost) {
            totalNetCogsKopeks += repCostK;
            totalNetMarginKopeks += repMarginK;
          }

          // Сквозная стыковка 1: добавляем оплату ремонта в Способы оплаты
          paymentGrossK[repPayBucket] += repRevK;
          paymentNetK[repPayBucket] += repRevK;

          // Категория «Ремонты»
          categoryStats.Ремонты.revK += repRevK;
          categoryStats.Ремонты.marginK += repMarginK;
          categoryStats.Ремонты.qty += 1;

          // Сквозная стыковка 2: добавляем выданный ремонт в Рейтинг сотрудников
          const existingMaster = sellerStats.get(repairSellerId) ?? {
            staffId: repairSellerId,
            name: repairSellerName,
            isOwnerAccount: isMasterOwner,
            posReceiptsCount: 0,
            repairsCount: 0,
            returnedReceiptsCount: 0,
            revenueKopeks: 0,
            marginKopeks: 0,
          };
          existingMaster.repairsCount += 1;
          existingMaster.revenueKopeks += repRevK;
          if (showCost) {
            existingMaster.marginKopeks += repMarginK;
          }
          sellerStats.set(repairSellerId, existingMaster);

          // ABC-позиция ремонта
          const repTitle = rep.device ? `Ремонт: ${rep.device}` : 'Сервисный ремонт';
          const repAbcKey = `repair::${repTitle.toLowerCase()}`;
          const prevRepAbc = productAbcMap.get(repAbcKey) ?? {
            key: repAbcKey,
            name: repTitle,
            category: 'Ремонты' as const,
            isUsed: false,
            qty: 0,
            revK: 0,
            costK: 0,
          };
          prevRepAbc.qty += 1;
          prevRepAbc.revK += repRevK;
          prevRepAbc.costK += repCostK;
          productAbcMap.set(repAbcKey, prevRepAbc);

          const dayKey = toLocalDayKey(rep.closedAt);
          const dayBucket = dayBuckets.get(dayKey);
          if (dayBucket) {
            dayBucket.revenueKopeks += repRevK;
            if (showCost) {
              dayBucket.marginKopeks += repMarginK;
            }
          }

          if (collectPayroll) {
            const repPointName =
              (rep.pointId && pointNameMap.get(rep.pointId)) || 'Сервис';

            payrollReceipts.push({
              id: `repair-${rep.id}`,
              num: rep.num ? `Р-${rep.num}` : rep.id.slice(0, 8).toUpperCase(),
              sourceType: 'repair',
              repairRole: 'master',
              createdAt: rep.closedAt,
              pointId: rep.pointId,
              pointName: repPointName,
              shiftId: null,
              sellerId: repairSellerId,
              sellerName: repairSellerName,
              isOwnerAccount: isMasterOwner,
              grossTotal: rep.revenue,
              returnedTotal: 0,
              items: [
                {
                  id: `repair-line-${rep.id}`,
                  name: rep.device ? `Ремонт: ${rep.device}` : `Ремонт №${rep.num}`,
                  serial: '',
                  category: 'repairs',
                  qty: 1,
                  returnedQty: 0,
                  grossRevenue: rep.revenue,
                  returnedRevenue: 0,
                  unitCost: showCost ? rep.partsCost : null,
                },
              ],
            });

            if (rep.intakeSellerId) {
              const intakeId = rep.intakeSellerId;
              const intakeName =
                raw.staffNames[intakeId] || rep.intakeSellerName || 'Продавец';
              const isIntakeOwner =
                Boolean(raw.staffOwnerFlags[intakeId]) ||
                intakeName.trim().toLowerCase() === 'владелец';
              payrollReceipts.push({
                id: `repair-seller-${rep.id}`,
                num: rep.num ? `Р-${rep.num}` : rep.id.slice(0, 8).toUpperCase(),
                sourceType: 'repair',
                repairRole: 'repair_seller',
                excludeFromStoreRevenue: true,
                createdAt: rep.closedAt,
                pointId: rep.pointId,
                pointName: repPointName,
                shiftId: null,
                sellerId: intakeId,
                sellerName: intakeName,
                isOwnerAccount: isIntakeOwner,
                grossTotal: rep.revenue,
                returnedTotal: 0,
                items: [
                  {
                    id: `repair-seller-line-${rep.id}`,
                    name: rep.device
                      ? `Приём ремонта: ${rep.device}`
                      : `Приём ремонта №${rep.num}`,
                    serial: '',
                    category: 'repairs',
                    qty: 1,
                    returnedQty: 0,
                    grossRevenue: rep.revenue,
                    returnedRevenue: 0,
                    unitCost: showCost ? rep.partsCost : null,
                  },
                ],
              });
            }
          }
        }
      }

      const coveredRetailShiftDaysBySeller: Record<string, string[]> = {};
      if (collectPayroll && slices.stream === 'service') {
        for (const sh of pointShifts) {
          const ownerId = sh.openedBy || sh.closedBy || null;
          const dKey = toLocalDayKey(sh.openedAt);
          if (ownerId && dKey) {
            const list = coveredRetailShiftDaysBySeller[ownerId] ?? [];
            if (!list.includes(dKey)) list.push(dKey);
            coveredRetailShiftDaysBySeller[ownerId] = list;
          }
        }
      }

      const payrollShifts: PayrollShiftInput[] =
        collectPayroll && slices.stream !== 'service'
          ? pointShifts
              .filter((sh) => {
                const ownerId = sh.openedBy || sh.closedBy || null;
                return slices.sellerId === 'all' || ownerId === slices.sellerId;
              })
              .map((sh) => {
                const ownerId = sh.openedBy || sh.closedBy || null;
                const stName = (ownerId && raw.staffNames[ownerId]) || 'Сотрудник';
                const isOw =
                  Boolean(ownerId && raw.staffOwnerFlags[ownerId]) ||
                  stName.trim().toLowerCase() === 'владелец';
                return {
                  id: sh.id,
                  num: sh.num,
                  pointId: sh.pointId,
                  pointName: (sh.pointId && pointNameMap.get(sh.pointId)) || 'Точка',
                  openedAt: sh.openedAt,
                  closedAt: sh.closedAt,
                  status: sh.status,
                  staffId: ownerId,
                  staffName: stName,
                  isOwnerAccount: isOw,
                };
              })
          : [];

      // Кассовые расходы розничной кассы (cashout) за окно по сменам выбранной точки (не относятся к срезу «Сервис»)
      let cashoutK = 0;
      const cashoutItems: AnalyticsCashoutExpenseRow[] = [];
      for (const op of slices.stream === 'service' ? [] : raw.cashOps) {
        if (op.type !== 'cashout') continue;
        if (!inTimeWindow(op.createdAt)) continue;
        const opPointId = op.shiftId ? (shiftPointById.get(op.shiftId) ?? null) : null;
        if (op.shiftId && !isPointAllowedInScope(opPointId, null)) continue;
        if (!op.shiftId && locationId !== 'all') continue;
        const absRub = Math.abs(op.amount);
        if (absRub <= 0) continue;
        cashoutK += toKopeks(absRub);
        cashoutItems.push({
          id: op.id || `co-${cashoutItems.length + 1}`,
          createdAt: op.createdAt,
          amount: absRub,
          method: op.method,
          note: op.note || op.ref || 'Кассовый расход',
        });
      }

      const totalOrdersCount = posActiveReceiptsCount + repairsCount;
      const averageCheckRub =
        totalOrdersCount > 0
          ? fromKopeks(Math.round(totalNetRevenueKopeks / totalOrdersCount))
          : 0;

      const marginRub = showCost ? fromKopeks(totalNetMarginKopeks) : null;
      const marginPct =
        showCost && totalNetRevenueKopeks > 0
          ? Number(((totalNetMarginKopeks / totalNetRevenueKopeks) * 100).toFixed(1))
          : showCost
            ? 0
            : null;

      const dailySeries: AnalyticsDailyPoint[] = orderedDayKeys.map((k) => {
        const b = dayBuckets.get(k)!;
        return {
          date: b.date,
          isoDate: b.isoDate,
          revenue: fromKopeks(b.revenueKopeks),
          margin: showCost ? fromKopeks(b.marginKopeks) : 0,
        };
      });

      const CATEGORY_COLORS: Record<AnalyticsCategoryGroupName, string> = {
        Смартфоны: 'blue.6',
        'Техника / Dyson': 'indigo.5',
        Аксессуары: 'teal.6',
        Ремонты: 'orange.5',
        'Услуги / Прочее': 'grape.5',
      };

      const totalCatK = Object.values(categoryStats).reduce(
        (a, c) => a + Math.max(0, c.revK),
        0,
      );
      const categoriesBreakdown: AnalyticsCategorySlice[] = (
        Object.entries(categoryStats) as Array<
          [AnalyticsCategoryGroupName, { revK: number; marginK: number; qty: number }]
        >
      )
        .filter(([, c]) => c.revK > 0)
        .sort((a, b) => b[1].revK - a[1].revK)
        .map(([name, c]) => ({
          name,
          value: fromKopeks(c.revK),
          margin: showCost ? fromKopeks(c.marginK) : null,
          qty: c.qty,
          color: CATEGORY_COLORS[name],
          sharePct: totalCatK > 0 ? Number(((c.revK / totalCatK) * 100).toFixed(1)) : 0,
        }));

      const PAYMENT_COLORS: Record<'Наличные' | 'Карта' | 'СБП' | 'Trade-In', string> = {
        Наличные: 'teal.6',
        Карта: 'blue.6',
        СБП: 'indigo.6',
        'Trade-In': 'cyan.6',
      };

      const cardAcqK = Math.round(
        (Math.max(0, paymentNetK.Карта) * effectiveSettings.cardAcquiringPct) / 100,
      );
      const sbpAcqK = Math.round(
        (Math.max(0, paymentNetK.СБП) * effectiveSettings.sbpAcquiringPct) / 100,
      );
      const acquiringFeeK = cardAcqK + sbpAcqK;

      const totalPayK = Object.values(paymentNetK).reduce((a, b) => a + Math.max(0, b), 0);
      const paymentsBreakdown: AnalyticsPaymentBar[] = (
        ['Наличные', 'Карта', 'СБП', 'Trade-In'] as const
      ).map((method) => {
        const netK = Math.max(0, paymentNetK[method]);
        const acqK = method === 'Карта' ? cardAcqK : method === 'СБП' ? sbpAcqK : 0;
        return {
          method,
          amount: fromKopeks(netK),
          grossAmount: fromKopeks(Math.max(0, paymentGrossK[method])),
          refundedAmount: fromKopeks(Math.max(0, paymentRefundK[method])),
          acquiringFee: fromKopeks(acqK),
          color: PAYMENT_COLORS[method],
          sharePct: totalPayK > 0 ? Number(((netK / totalPayK) * 100).toFixed(1)) : 0,
        };
      });

      const totalSellerRevK = Array.from(sellerStats.values()).reduce(
        (acc, s) => acc + Math.max(0, s.revenueKopeks),
        0,
      );

      const sellersLeaderboard: AnalyticsSellerRow[] = Array.from(sellerStats.values())
        .sort((a, b) => b.revenueKopeks - a.revenueKopeks)
        .map((s) => {
          const activeOrders = s.posReceiptsCount + s.repairsCount;
          return {
            staffId: s.staffId,
            name: s.name,
            isOwnerAccount: s.isOwnerAccount,
            receiptsCount: activeOrders,
            posReceiptsCount: s.posReceiptsCount,
            repairsCount: s.repairsCount,
            returnedReceiptsCount: s.returnedReceiptsCount,
            revenue: fromKopeks(s.revenueKopeks),
            averageCheck:
              activeOrders > 0 ? fromKopeks(Math.round(s.revenueKopeks / activeOrders)) : 0,
            margin: showCost ? fromKopeks(s.marginKopeks) : null,
            marginPct:
              showCost && s.revenueKopeks > 0
                ? Number(((s.marginKopeks / s.revenueKopeks) * 100).toFixed(1))
                : showCost
                  ? 0
                  : null,
            sharePct:
              totalSellerRevK > 0
                ? Number(((Math.max(0, s.revenueKopeks) / totalSellerRevK) * 100).toFixed(1))
                : 0,
          };
        });

      // ABC-рейтинг моделей и товаров
      const sortedAbc = Array.from(productAbcMap.values())
        .filter((p) => p.revK > 0)
        .sort((a, b) => b.revK - a.revK);
      const totalAbcRevK = sortedAbc.reduce((acc, p) => acc + p.revK, 0);
      let runningAbcK = 0;
      const topProductsAbc: AnalyticsTopProductAbcRow[] = sortedAbc
        .slice(0, 30)
        .map((p, idx) => {
          const prevSharePct = totalAbcRevK > 0 ? (runningAbcK / totalAbcRevK) * 100 : 0;
          runningAbcK += p.revK;
          const sharePct = totalAbcRevK > 0 ? Number(((p.revK / totalAbcRevK) * 100).toFixed(1)) : 0;
          const cumulativeSharePct =
            totalAbcRevK > 0 ? Number(((runningAbcK / totalAbcRevK) * 100).toFixed(1)) : 0;
          const abcClass: 'A' | 'B' | 'C' =
            idx === 0 || prevSharePct < 80 ? 'A' : prevSharePct < 95 ? 'B' : 'C';
          const marginK = p.revK - p.costK;
          return {
            key: p.key,
            name: p.name,
            category: p.category,
            isUsed: p.isUsed,
            qty: p.qty,
            revenue: fromKopeks(p.revK),
            cost: showCost ? fromKopeks(p.costK) : null,
            margin: showCost ? fromKopeks(marginK) : null,
            marginPct:
              showCost && p.revK > 0
                ? Number(((marginK / p.revK) * 100).toFixed(1))
                : showCost
                  ? 0
                  : null,
            sharePct,
            cumulativeSharePct,
            abcClass,
          };
        });

      const availableSellers = Array.from(availableSellersMap.entries())
        .map(([staffId, name]) => ({ staffId, name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru-RU'));

      zeroCostItems.sort((a, b) => b.revenueRub - a.revenueRub);

      return {
        grossSalesKopeks,
        totalRefundsKopeks,
        totalNetRevenueKopeks,
        totalNetCogsKopeks,
        totalNetMarginKopeks,
        posActiveReceiptsCount,
        returnedReceiptsCount,
        repairsCount,
        totalOrdersCount,
        averageCheckRub,
        marginRub,
        marginPct,
        dailySeries,
        categoriesBreakdown,
        paymentsBreakdown,
        sellersLeaderboard,
        availableSellers,
        topProductsAbc,
        zeroCostItems,
        cashoutExpensesRub: fromKopeks(cashoutK),
        cashoutItems,
        acquiringFeeRub: fromKopeks(acquiringFeeK),
        cardAcquiringFeeRub: fromKopeks(cardAcqK),
        sbpAcquiringFeeRub: fromKopeks(sbpAcqK),
        payrollReceipts,
        payrollShifts,
        coveredRetailShiftDaysBySeller,
      };
    };

    const currentAgg = aggregateWindow(start, endExclusive, daysCount, true);
    const prevAgg = effectiveSettings.compareWithPrevPeriod
      ? aggregateWindow(prevWin.start, prevWin.endExclusive, prevWin.daysCount, false)
      : null;

    const netRevenueRub = fromKopeks(currentAgg.totalNetRevenueKopeks);
    const prevNetRevenueRub = prevAgg ? fromKopeks(prevAgg.totalNetRevenueKopeks) : 0;

    const comparison: AnalyticsPeriodComparison | null = prevAgg
      ? {
          prevRangeLabel: prevWin.rangeLabel,
          prevRevenue: prevNetRevenueRub,
          revenueDeltaPct: calcDeltaPct(netRevenueRub, prevNetRevenueRub),
          prevMarginRub: prevAgg.marginRub,
          marginDeltaPct:
            showCost && currentAgg.marginRub != null && prevAgg.marginRub != null
              ? calcDeltaPct(currentAgg.marginRub, prevAgg.marginRub)
              : null,
          prevReceiptsCount: prevAgg.totalOrdersCount,
          receiptsDeltaPct: calcDeltaPct(
            currentAgg.totalOrdersCount,
            prevAgg.totalOrdersCount,
          ),
          prevAverageCheck: prevAgg.averageCheckRub,
          averageCheckDeltaPct: calcDeltaPct(
            currentAgg.averageCheckRub,
            prevAgg.averageCheckRub,
          ),
        }
      : null;

    const revenueTargetCompletionPct =
      periodRevenueTargetRub > 0
        ? Number(((netRevenueRub / periodRevenueTargetRub) * 100).toFixed(1))
        : null;

    const hasSalesData =
      currentAgg.totalOrdersCount > 0 ||
      currentAgg.returnedReceiptsCount > 0 ||
      currentAgg.totalNetRevenueKopeks > 0;

    return {
      kpis: {
        revenue: netRevenueRub,
        grossRevenueBeforeRefunds: fromKopeks(currentAgg.grossSalesKopeks),
        refundsTotal: fromKopeks(currentAgg.totalRefundsKopeks),
        receiptsCount: currentAgg.totalOrdersCount,
        posReceiptsCount: currentAgg.posActiveReceiptsCount,
        repairsCount: currentAgg.repairsCount,
        returnedReceiptsCount: currentAgg.returnedReceiptsCount,
        averageCheck: currentAgg.averageCheckRub,
        marginRub: currentAgg.marginRub,
        marginPct: currentAgg.marginPct,
        deadStockWarnDays: warnDays,
        deadStockCritDays: critDays,
        deadStock30Count: deadWarnCount,
        deadStock30Units: deadWarnUnits,
        deadStock30RetailRub: fromKopeks(deadWarnRetailKopeks),
        deadStock30CostRub: showCost ? fromKopeks(deadWarnCostKopeks) : null,
        deadStock60Count: deadCritCount,
        deadStock60RetailRub: fromKopeks(deadCritRetailKopeks),
      },
      comparison,
      operatingExpenses: {
        cogsRub: showCost ? fromKopeks(currentAgg.totalNetCogsKopeks) : null,
        acquiringFeeRub: currentAgg.acquiringFeeRub,
        cardAcquiringFeeRub: currentAgg.cardAcquiringFeeRub,
        sbpAcquiringFeeRub: currentAgg.sbpAcquiringFeeRub,
        cashoutExpensesRub: currentAgg.cashoutExpensesRub,
        cashoutItems: currentAgg.cashoutItems,
        fixedOpexProratedRub: fromKopeks(fixedOpexProratedK),
        fixedOpexBreakdown,
        periodRevenueTargetRub,
        revenueTargetCompletionPct,
      },
      hasSalesData,
      dailySeries: currentAgg.dailySeries,
      categoriesBreakdown: currentAgg.categoriesBreakdown,
      paymentsBreakdown: currentAgg.paymentsBreakdown,
      sellersLeaderboard: currentAgg.sellersLeaderboard,
      availableSellers: currentAgg.availableSellers,
      topProductsAbc: currentAgg.topProductsAbc,
      zeroCostItems: currentAgg.zeroCostItems,
      topDeadStock,
      payrollSource: {
        periodKey,
        rangeLabel,
        daysCount,
        receipts: currentAgg.payrollReceipts,
        shifts: currentAgg.payrollShifts,
        coveredRetailShiftDaysBySeller: currentAgg.coveredRetailShiftDaysBySeller,
      },
    };
  }, [
    period,
    customRange,
    locationId,
    slices,
    effectiveSettings,
    showCost,
    stores,
    archivedIds,
    stockQuery.data,
    rawQuery.data,
  ]);

  return {
    data,
    isLoading: rawQuery.isLoading || stockQuery.isLoading,
    isFetching: rawQuery.isFetching || stockQuery.isFetching,
    isError: rawQuery.isError || stockQuery.isError,
    error: rawQuery.error ?? stockQuery.error,
    refetch: () => {
      void rawQuery.refetch();
      void stockQuery.refetch();
    },
  };
}
