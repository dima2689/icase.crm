import { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { usePermissions } from '../auth/permissions';
import type {
  PayrollReceiptInput,
  PayrollReceiptLineInput,
  PayrollShiftInput,
} from '../services/analytics/calculatePayroll';
import type { PayrollCategoryKey } from '../services/analytics/payrollRules';
import { fromKopeks, toKopeks } from '../utils/format';
import { getDaysInStock, getStockAgeStatus, type StockAgeStatus } from '../utils/stockAge';
import { fetchAllPostgrestRows, mapBackendError, resolveAllowedColumns, safeFetchAllPostgrestRows, supabase } from './client';
import { useStockList } from './stock';
import type { CategoryRecord, StaffProfile, StockRow, StorePoint } from './types';

export type AnalyticsPeriod =
  | 'today'
  | '7d'
  | '30d'
  | '90d'
  | 'current_month'
  | 'prev_month';

export const ANALYTICS_PERIOD_LABELS: Record<AnalyticsPeriod, string> = {
  today: 'Сегодня',
  '7d': '7 дней',
  '30d': '30 дней',
  '90d': '90 дней',
  current_month: 'Текущий месяц',
  prev_month: 'Прошлый месяц',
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

export interface AnalyticsPeriodWindowInfo {
  start: Date;
  endExclusive: Date;
  daysCount: number;
  periodKey: string;
  rangeLabel: string;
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
  color: string;
  sharePct: number;
}

export interface AnalyticsPaymentBar {
  method: 'Наличные' | 'Карта' | 'СБП' | 'Trade-In';
  amount: number;
  color: string;
  sharePct: number;
}

export interface AnalyticsSellerRow {
  staffId: string;
  name: string;
  receiptsCount: number;
  revenue: number;
  averageCheck: number;
  margin: number | null;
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

export interface AnalyticsPayrollSourceData {
  periodKey: string;
  rangeLabel: string;
  receipts: PayrollReceiptInput[];
  shifts: PayrollShiftInput[];
}

export interface AnalyticsAggregatedData {
  kpis: {
    revenue: number;
    grossRevenueBeforeRefunds: number;
    refundsTotal: number;
    receiptsCount: number;
    averageCheck: number;
    marginRub: number | null;
    marginPct: number | null;
    deadStock30Count: number;
    deadStock30Units: number;
    deadStock30RetailRub: number;
    deadStock30CostRub: number | null;
    deadStock60Count: number;
    deadStock60RetailRub: number;
  };
  hasSalesData: boolean;
  dailySeries: AnalyticsDailyPoint[];
  categoriesBreakdown: AnalyticsCategorySlice[];
  paymentsBreakdown: AnalyticsPaymentBar[];
  sellersLeaderboard: AnalyticsSellerRow[];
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

interface AnalyticsRawPayload {
  periodStartIso: string;
  periodEndExclusiveIso: string;
  daysCount: number;
  sales: RawSaleRow[];
  saleItems: RawSaleItemRow[];
  salePayments: RawSalePaymentRow[];
  returns: RawReturnRow[];
  doneRepairs: RawRepairDoneRow[];
  shifts: RawShiftRow[];
  staffNames: Record<string, string>;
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

export function getPeriodWindow(period: AnalyticsPeriod): AnalyticsPeriodWindowInfo {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);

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
  };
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

async function fetchAnalyticsRaw(params: {
  period: AnalyticsPeriod;
  staff: StaffProfile;
  allowCost: boolean;
}): Promise<AnalyticsRawPayload> {
  const { start, endExclusive, daysCount } = getPeriodWindow(params.period);
  const periodStartIso = start.toISOString();
  const periodEndExclusiveIso = endExclusive.toISOString();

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
            .gte('created_at', periodStartIso)
            .lt('created_at', periodEndExclusiveIso)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 25_000, context: 'sales' },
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
            .gte('created_at', periodStartIso)
            .lt('created_at', periodEndExclusiveIso)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 25_000, context: 'sales' },
      );
      return { data: rows, error: null };
    }
  };

  const fetchRepairsSafe = async (): Promise<Array<Record<string, unknown>>> => {
    const lookbackIso = new Date(start.getTime() - 60 * 24 * 60 * 60 * 1000).toISOString();
    try {
      return await fetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
        supabase
          .from('repairs')
          .select(
            'id,num,point_id,status,master_id,master,device,final_price,approved_sum,estimate,closed_at,created_at',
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
            'id,num,point_id,status,master,device,final_price,approved_sum,estimate,closed_at,created_at',
          )
          .eq('status', 'done')
          .gte('created_at', lookbackIso)
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
      );
    }
  };

  const [
    salesRes,
    staffRes,
    repairsRes,
    periodReturnsRes,
    shiftsRes,
    saleItemCostMap,
    repairPartCostMap,
  ] = await Promise.all([
    fetchSalesSafe(),
    supabase
      .from('staff')
      .select('id,full_name')
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as Array<{ id?: string; full_name?: string }>) : []),
        () => [] as Array<{ id?: string; full_name?: string }>,
      ),
    fetchRepairsSafe().catch(() => [] as Array<Record<string, unknown>>),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('returns')
        .select('id,sale_id,amount,method,created_at,return_items(sale_item_id,qty)')
        .gte('created_at', periodStartIso)
        .lt('created_at', periodEndExclusiveIso)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('shifts')
        .select('id,num,point_id,status,opened_at,opened_by,closed_at,closed_by')
        .gte('opened_at', periodStartIso)
        .lt('opened_at', periodEndExclusiveIso)
        .order('opened_at', { ascending: true })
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
  for (const s of staffRes) {
    if (s.id && s.full_name) {
      staffNames[String(s.id)] = String(s.full_name);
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

  const saleIds = rawSales.map((s) => s.id);

  // Батчинг по 250 ID для надёжной работы PostgREST .in() на больших периодах (90 дней / месяц)
  const chunkIds = <T,>(arr: T[], size: number): T[][] => {
    const res: T[][] = [];
    for (let i = 0; i < arr.length; i += size) {
      res.push(arr.slice(i, i + size));
    }
    return res;
  };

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

        const [itemsChunk, paymentsChunk, returnsChunk] = await Promise.all([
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

  // Дедупликация возвратов по id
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

  // Выданные ремонты, закрытые строго внутри окна [start, endExclusive)
  const startMs = start.getTime();
  const endMs = endExclusive.getTime();
  const filteredRepairs = repairsRes.filter((r) => {
    const ts = String(r.closed_at || r.created_at || '');
    if (!ts) return false;
    const ms = new Date(ts).getTime();
    return Number.isFinite(ms) && ms >= startMs && ms < endMs;
  });

  const repairIds = filteredRepairs.map((r) => String(r.id ?? '')).filter(Boolean);
  const repairPartsCostByRepairId = new Map<string, number>();

  if (params.allowCost && repairIds.length > 0) {
    const partsRes = await supabase
      .from('repair_parts')
      .select('id,repair_id,qty,returned')
      .in('repair_id', repairIds.slice(0, 250))
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      );
    for (const rp of partsRes) {
      if (rp.returned) continue;
      const repId = String(rp.repair_id ?? '');
      const partCost = repairPartCostMap.get(String(rp.id ?? '')) ?? 0;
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
    return {
      id,
      num: String(r.num ?? ''),
      pointId: r.point_id ? String(r.point_id) : null,
      masterId: r.master_id ? String(r.master_id) : null,
      masterName: String(r.master ?? '').trim(),
      device: String(r.device ?? '').trim(),
      revenue: Math.max(0, revenue),
      partsCost: repairPartsCostByRepairId.get(id) ?? 0,
      closedAt: String(r.closed_at || r.created_at || ''),
    };
  });

  const saleItemCosts: Record<string, number> = {};
  if (params.allowCost) {
    for (const [k, v] of saleItemCostMap.entries()) {
      saleItemCosts[k] = v;
    }
  }

  return {
    periodStartIso,
    periodEndExclusiveIso,
    daysCount,
    sales: rawSales,
    saleItems: rawSaleItems,
    salePayments: rawSalePayments,
    returns: Array.from(returnsMap.values()),
    doneRepairs,
    shifts: rawShifts,
    staffNames,
    saleItemCosts,
  };
}

export interface UseAnalyticsDataParams {
  period: AnalyticsPeriod;
  locationId: 'all' | string;
  staff: StaffProfile;
  stores?: StorePoint[];
  archivedIds?: string[];
}

export function useAnalyticsData({
  period = '30d',
  locationId = 'all',
  staff,
  stores,
  archivedIds,
}: UseAnalyticsDataParams) {
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;

  const stockQuery = useStockList(staff);

  const rawQuery = useQuery({
    queryKey: ['analytics-dashboard-raw', period, staff.id, perms.role ?? 'seller', showCost],
    queryFn: () =>
      fetchAnalyticsRaw({
        period,
        staff,
        allowCost: showCost,
      }),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  const data = useMemo<AnalyticsAggregatedData>(() => {
    const { start, daysCount, periodKey, rangeLabel } = getPeriodWindow(period);
    const stockData = stockQuery.data;
    const raw = rawQuery.data;

    const warehouses = stockData?.warehouses ?? [];
    const categories = stockData?.categories ?? [];
    const products = stockData?.products ?? [];
    const stockRows = stockData?.rows ?? [];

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
    const productUsedMap = new Map<string, boolean>();
    const productTrackSerialMap = new Map<string, boolean>();

    for (const p of products) {
      productCategoryMap.set(p.id, p.categoryId);
      productUsedMap.set(p.id, isUsedConditionValue(p.condition));
      productTrackSerialMap.set(p.id, Boolean(p.trackSerial));
      if (showCost && p.cost != null) {
        productCostFallbackMap.set(p.id, p.cost);
      }
    }

    const unitCostFallbackMap = new Map<string, number>();
    const unitUsedMap = new Map<string, boolean>();
    for (const r of stockRows) {
      if (r.unitId) {
        unitUsedMap.set(r.unitId, r.conditionKind === 'used');
        if (showCost && r.cost != null) {
          unitCostFallbackMap.set(r.unitId, r.cost);
        }
      }
    }

    // 1. Dead Stock агрегация по текущим остаткам склада (с фильтром по точке)
    let dead30Count = 0;
    let dead30Units = 0;
    let dead30RetailKopeks = 0;
    let dead30CostKopeks = 0;
    let dead60Count = 0;
    let dead60RetailKopeks = 0;

    const activeAgingCandidates: Array<{ row: StockRow; days: number }> = [];

    for (const row of stockRows) {
      if (row.status === 'sold' || row.qty <= 0) continue;
      const rowPointId = row.pointId ?? warehousePointMap.get(row.warehouseId) ?? null;
      if (!isPointAllowedInScope(rowPointId, row.warehouseId)) continue;

      const days = getDaysInStock(row.createdAt);
      if (days == null) continue;

      if (days >= 30) {
        const qty = row.isSerialized ? 1 : Math.max(1, row.qty);
        dead30Count += 1;
        dead30Units += qty;
        dead30RetailKopeks += toKopeks(row.price) * qty;
        if (showCost && row.cost != null) {
          dead30CostKopeks += toKopeks(row.cost) * qty;
        }
        if (days >= 60) {
          dead60Count += 1;
          dead60RetailKopeks += toKopeks(row.price) * qty;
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
        ageStatus: getStockAgeStatus(days),
        price: row.price,
        cost: showCost ? row.cost : null,
        qty: row.qty,
      }));

    // 2. Инициализация сетки дней периода
    const dayBuckets = new Map<
      string,
      { date: string; isoDate: string; revenueKopeks: number; marginKopeks: number }
    >();
    const orderedDayKeys: string[] = [];
    for (let i = 0; i < daysCount; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = toLocalDayKey(d);
      orderedDayKeys.push(key);
      dayBuckets.set(key, {
        date: formatDayShort(key),
        isoDate: key,
        revenueKopeks: 0,
        marginKopeks: 0,
      });
    }

    if (!raw) {
      return {
        kpis: {
          revenue: 0,
          grossRevenueBeforeRefunds: 0,
          refundsTotal: 0,
          receiptsCount: 0,
          averageCheck: 0,
          marginRub: showCost ? 0 : null,
          marginPct: showCost ? 0 : null,
          deadStock30Count: dead30Count,
          deadStock30Units: dead30Units,
          deadStock30RetailRub: fromKopeks(dead30RetailKopeks),
          deadStock30CostRub: showCost ? fromKopeks(dead30CostKopeks) : null,
          deadStock60Count: dead60Count,
          deadStock60RetailRub: fromKopeks(dead60RetailKopeks),
        },
        hasSalesData: false,
        dailySeries: orderedDayKeys.map((k) => {
          const b = dayBuckets.get(k)!;
          return { date: b.date, isoDate: b.isoDate, revenue: 0, margin: 0 };
        }),
        categoriesBreakdown: [],
        paymentsBreakdown: [],
        sellersLeaderboard: [],
        topDeadStock,
        payrollSource: {
          periodKey,
          rangeLabel,
          receipts: [],
          shifts: [],
        },
      };
    }

    // 3. Фильтрация продаж, смен и ремонтов по выбранной точке
    const resolveSalePointId = (s: RawSaleRow): string | null =>
      s.pointId ?? warehousePointMap.get(s.warehouseId) ?? null;

    const scopedSales = raw.sales.filter((s) =>
      isPointAllowedInScope(resolveSalePointId(s), s.warehouseId),
    );
    const scopedSaleMap = new Map<string, RawSaleRow>(scopedSales.map((s) => [s.id, s]));

    const scopedRepairs = raw.doneRepairs.filter((r) =>
      isPointAllowedInScope(r.pointId, null),
    );

    const scopedShifts = raw.shifts.filter((sh) =>
      isPointAllowedInScope(sh.pointId, null),
    );

    // Индексируем возвраты по позициям и чекам
    const returnedQtyByItemId = new Map<number, number>();
    const returnsForScopedSales: RawReturnRow[] = [];

    for (const ret of raw.returns) {
      if (!scopedSaleMap.has(ret.saleId)) continue;
      returnsForScopedSales.push(ret);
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
      if (!scopedSaleMap.has(it.saleId)) continue;
      const arr = itemsBySaleId.get(it.saleId) ?? [];
      arr.push(it);
      itemsBySaleId.set(it.saleId, arr);
    }

    const paymentsBySaleId = new Map<string, RawSalePaymentRow[]>();
    for (const p of raw.salePayments) {
      if (!scopedSaleMap.has(p.saleId)) continue;
      const arr = paymentsBySaleId.get(p.saleId) ?? [];
      arr.push(p);
      paymentsBySaleId.set(p.saleId, arr);
    }

    const returnsBySaleId = new Map<string, RawReturnRow[]>();
    for (const ret of returnsForScopedSales) {
      const arr = returnsBySaleId.get(ret.saleId) ?? [];
      arr.push(ret);
      returnsBySaleId.set(ret.saleId, arr);
    }

    let grossSalesKopeks = 0;
    let totalRefundsKopeks = 0;
    let totalNetRevenueKopeks = 0;
    let totalNetMarginKopeks = 0;

    const categoryKopeks: Record<AnalyticsCategoryGroupName, number> = {
      Смартфоны: 0,
      'Техника / Dyson': 0,
      Аксессуары: 0,
      Ремонты: 0,
      'Услуги / Прочее': 0,
    };

    const paymentKopeks: Record<'Наличные' | 'Карта' | 'СБП' | 'Trade-In', number> = {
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
        receiptsCount: number;
        revenueKopeks: number;
        marginKopeks: number;
      }
    >();

    const payrollReceipts: PayrollReceiptInput[] = [];

    for (const sale of scopedSales) {
      const saleItems = itemsBySaleId.get(sale.id) ?? [];
      const salePayments = paymentsBySaleId.get(sale.id) ?? [];
      const saleReturns = returnsBySaleId.get(sale.id) ?? [];

      // Полная сумма чека = оплата деньгами (total) + зачёт устройства по Trade-In (tradeInAmount)
      const saleFullGrossK = toKopeks(sale.total) + toKopeks(sale.tradeInAmount);
      const saleReturnedK = saleReturns.reduce((acc, r) => acc + toKopeks(r.amount), 0);
      const saleNetRevenueK = Math.max(0, saleFullGrossK - saleReturnedK);

      grossSalesKopeks += saleFullGrossK;
      totalRefundsKopeks += saleReturnedK;
      totalNetRevenueKopeks += saleNetRevenueK;

      // Способы оплаты (с вычетом возвратов по соответствующему способу)
      if (salePayments.length > 0) {
        for (const p of salePayments) {
          const pk = toKopeks(p.amount);
          if (p.method === 'card') paymentKopeks.Карта += pk;
          else if (p.method === 'sbp' || p.method === 'transfer') paymentKopeks.СБП += pk;
          else paymentKopeks.Наличные += pk;
        }
      } else if (sale.total > 0) {
        paymentKopeks.Наличные += toKopeks(sale.total);
      }

      if (sale.tradeInAmount > 0) {
        paymentKopeks['Trade-In'] += toKopeks(sale.tradeInAmount);
      }

      for (const ret of saleReturns) {
        const rk = toKopeks(ret.amount);
        if (ret.method === 'card') {
          paymentKopeks.Карта = Math.max(0, paymentKopeks.Карта - rk);
        } else if (ret.method === 'sbp' || ret.method === 'transfer') {
          paymentKopeks.СБП = Math.max(0, paymentKopeks.СБП - rk);
        } else {
          paymentKopeks.Наличные = Math.max(0, paymentKopeks.Наличные - rk);
        }
      }

      // Расчёт себестоимости и разбивки по категориям для невозвращённых позиций чека
      let saleRemainingItemsGrossK = 0;
      let saleRemainingCostK = 0;
      const itemNetBuckets: Array<{ group: AnalyticsCategoryGroupName; lineNetK: number }> = [];

      // Подготовка строк для модуля расчёта зарплаты (с учётом пропорциональной скидки чека)
      const rawLinesGrossK = saleItems.map((it) =>
        Math.max(0, toKopeks(it.price) * it.qty - toKopeks(it.lineDiscount)),
      );
      const sumRawLinesGrossK = rawLinesGrossK.reduce((a, b) => a + b, 0);
      const payrollLines: PayrollReceiptLineInput[] = [];
      let allocatedPayrollGrossK = 0;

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

        let resolvedUnitCost: number | null = null;
        if (showCost) {
          const rpcItemCost = raw.saleItemCosts[String(it.id)];
          resolvedUnitCost =
            rpcItemCost != null
              ? rpcItemCost
              : it.inlineCost != null
                ? it.inlineCost
                : (it.unitId ? unitCostFallbackMap.get(it.unitId) : undefined) ??
                  (it.productId ? productCostFallbackMap.get(it.productId) : undefined) ??
                  (it.kind === 'service' ? 0 : null);
        }

        const payrollCat = classifyPayrollCategory({
          item: it,
          productCategoryMap,
          categoryMap,
          unitUsedMap,
          productUsedMap,
          productTrackSerialMap,
        });

        const lineRetRevK =
          retQty > 0 && it.qty > 0 ? Math.round((scaledFullGrossK * retQty) / it.qty) : 0;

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

        if (effQty > 0) {
          const effLineNetK =
            it.qty > 0 ? Math.round((fullLineNetK * effQty) / it.qty) : 0;
          saleRemainingItemsGrossK += effLineNetK;

          const group = classifyItemCategory({
            itemName: it.name,
            itemKind: it.kind,
            productId: it.productId,
            productCategoryMap,
            categoryMap,
          });
          itemNetBuckets.push({ group, lineNetK: effLineNetK });

          if (showCost) {
            saleRemainingCostK += toKopeks(resolvedUnitCost ?? 0) * effQty;
          }
        }
      }

      if (payrollLines.length === 0 && saleFullGrossK > 0) {
        payrollLines.push({
          id: `sale-summary-${sale.id}`,
          name: `Чек №${sale.num || sale.id.slice(0, 8)}`,
          serial: '',
          category: 'services',
          qty: 1,
          returnedQty: saleReturnedK >= saleFullGrossK ? 1 : 0,
          grossRevenue: fromKopeks(saleFullGrossK),
          returnedRevenue: fromKopeks(Math.min(saleFullGrossK, saleReturnedK)),
          unitCost: showCost ? 0 : null,
        });
      }

      // Пропорционально распределяем чековую скидку по оставшимся позициям для точной суммы категорий
      if (itemNetBuckets.length > 0 && saleRemainingItemsGrossK > 0) {
        for (const b of itemNetBuckets) {
          const scaledK = Math.round((saleNetRevenueK * b.lineNetK) / saleRemainingItemsGrossK);
          categoryKopeks[b.group] += scaledK;
        }
      } else if (saleNetRevenueK > 0) {
        categoryKopeks['Услуги / Прочее'] += saleNetRevenueK;
      }

      const saleMarginK = showCost ? saleNetRevenueK - saleRemainingCostK : 0;
      if (showCost) {
        totalNetMarginKopeks += saleMarginK;
      }

      const dayKey = toLocalDayKey(sale.createdAt);
      const dayBucket = dayBuckets.get(dayKey);
      if (dayBucket) {
        dayBucket.revenueKopeks += saleNetRevenueK;
        if (showCost) {
          dayBucket.marginKopeks += saleMarginK;
        }
      }

      const sellerKey = sale.staffId || 'unknown-cashier';
      const sellerName =
        (sale.staffId && raw.staffNames[sale.staffId]) || 'Кассир точки';

      const existingSeller = sellerStats.get(sellerKey) ?? {
        staffId: sellerKey,
        name: sellerName,
        receiptsCount: 0,
        revenueKopeks: 0,
        marginKopeks: 0,
      };
      existingSeller.receiptsCount += 1;
      existingSeller.revenueKopeks += saleNetRevenueK;
      if (showCost) {
        existingSeller.marginKopeks += saleMarginK;
      }
      sellerStats.set(sellerKey, existingSeller);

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
        grossTotal: fromKopeks(saleFullGrossK),
        returnedTotal: fromKopeks(Math.min(saleFullGrossK, saleReturnedK)),
        items: payrollLines,
      });
    }

    // Индекс имён сотрудников для сопоставления ремонтов без master_id
    const staffIdByLowerName = new Map<string, { id: string; name: string }>();
    for (const [sid, sname] of Object.entries(raw.staffNames)) {
      if (sname.trim()) {
        staffIdByLowerName.set(sname.trim().toLowerCase(), { id: sid, name: sname });
      }
    }

    // Выданные ремонты добавляем в категорию «Ремонты», динамику по дням и ведомость зарплаты
    for (const rep of scopedRepairs) {
      const repRevK = toKopeks(rep.revenue);
      if (repRevK <= 0) continue;
      const repCostK = showCost ? toKopeks(rep.partsCost) : 0;
      const repMarginK = showCost ? repRevK - repCostK : 0;

      grossSalesKopeks += repRevK;
      totalNetRevenueKopeks += repRevK;
      if (showCost) {
        totalNetMarginKopeks += repMarginK;
      }

      categoryKopeks.Ремонты += repRevK;

      const dayKey = toLocalDayKey(rep.closedAt);
      const dayBucket = dayBuckets.get(dayKey);
      if (dayBucket) {
        dayBucket.revenueKopeks += repRevK;
        if (showCost) {
          dayBucket.marginKopeks += repMarginK;
        }
      }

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

      const repPointName =
        (rep.pointId && pointNameMap.get(rep.pointId)) || 'Сервис';

      payrollReceipts.push({
        id: `repair-${rep.id}`,
        num: rep.num ? `Р-${rep.num}` : rep.id.slice(0, 8).toUpperCase(),
        sourceType: 'repair',
        createdAt: rep.closedAt,
        pointId: rep.pointId,
        pointName: repPointName,
        shiftId: null,
        sellerId: repairSellerId,
        sellerName: repairSellerName,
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
    }

    const payrollShifts: PayrollShiftInput[] = scopedShifts.map((sh) => {
      const ownerId = sh.openedBy || sh.closedBy || null;
      return {
        id: sh.id,
        num: sh.num,
        pointId: sh.pointId,
        pointName: (sh.pointId && pointNameMap.get(sh.pointId)) || 'Точка',
        openedAt: sh.openedAt,
        closedAt: sh.closedAt,
        status: sh.status,
        staffId: ownerId,
        staffName: (ownerId && raw.staffNames[ownerId]) || 'Сотрудник',
      };
    });

    const totalOrdersCount = scopedSales.length;
    const netRevenueRub = fromKopeks(totalNetRevenueKopeks);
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

    const totalCatK = Object.values(categoryKopeks).reduce((a, b) => a + Math.max(0, b), 0);
    const categoriesBreakdown: AnalyticsCategorySlice[] = (
      Object.entries(categoryKopeks) as Array<[AnalyticsCategoryGroupName, number]>
    )
      .filter(([, k]) => k > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([name, k]) => ({
        name,
        value: fromKopeks(k),
        color: CATEGORY_COLORS[name],
        sharePct: totalCatK > 0 ? Number(((k / totalCatK) * 100).toFixed(1)) : 0,
      }));

    const PAYMENT_COLORS: Record<'Наличные' | 'Карта' | 'СБП' | 'Trade-In', string> = {
      Наличные: 'teal.6',
      Карта: 'blue.6',
      СБП: 'indigo.6',
      'Trade-In': 'cyan.6',
    };

    const totalPayK = Object.values(paymentKopeks).reduce((a, b) => a + Math.max(0, b), 0);
    const paymentsBreakdown: AnalyticsPaymentBar[] = (
      ['Наличные', 'Карта', 'СБП', 'Trade-In'] as const
    ).map((method) => {
      const k = Math.max(0, paymentKopeks[method]);
      return {
        method,
        amount: fromKopeks(k),
        color: PAYMENT_COLORS[method],
        sharePct: totalPayK > 0 ? Number(((k / totalPayK) * 100).toFixed(1)) : 0,
      };
    });

    const totalSellerRevK = Array.from(sellerStats.values()).reduce(
      (acc, s) => acc + Math.max(0, s.revenueKopeks),
      0,
    );

    const sellersLeaderboard: AnalyticsSellerRow[] = Array.from(sellerStats.values())
      .sort((a, b) => b.revenueKopeks - a.revenueKopeks)
      .map((s) => ({
        staffId: s.staffId,
        name: s.name,
        receiptsCount: s.receiptsCount,
        revenue: fromKopeks(s.revenueKopeks),
        averageCheck:
          s.receiptsCount > 0
            ? fromKopeks(Math.round(s.revenueKopeks / s.receiptsCount))
            : 0,
        margin: showCost ? fromKopeks(s.marginKopeks) : null,
        sharePct:
          totalSellerRevK > 0
            ? Number(((Math.max(0, s.revenueKopeks) / totalSellerRevK) * 100).toFixed(1))
            : 0,
      }));

    const hasSalesData =
      scopedSales.length > 0 || scopedRepairs.length > 0 || totalNetRevenueKopeks > 0;

    return {
      kpis: {
        revenue: netRevenueRub,
        grossRevenueBeforeRefunds: fromKopeks(grossSalesKopeks),
        refundsTotal: fromKopeks(totalRefundsKopeks),
        receiptsCount: totalOrdersCount,
        averageCheck: averageCheckRub,
        marginRub,
        marginPct,
        deadStock30Count: dead30Count,
        deadStock30Units: dead30Units,
        deadStock30RetailRub: fromKopeks(dead30RetailKopeks),
        deadStock30CostRub: showCost ? fromKopeks(dead30CostKopeks) : null,
        deadStock60Count: dead60Count,
        deadStock60RetailRub: fromKopeks(dead60RetailKopeks),
      },
      hasSalesData,
      dailySeries,
      categoriesBreakdown,
      paymentsBreakdown,
      sellersLeaderboard,
      topDeadStock,
      payrollSource: {
        periodKey,
        rangeLabel,
        receipts: payrollReceipts,
        shifts: payrollShifts,
      },
    };
  }, [period, locationId, showCost, stores, archivedIds, stockQuery.data, rawQuery.data]);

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
