import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { usePermissions } from '../auth/permissions';
import { fromKopeks, toKopeks } from '../utils/format';
import { getDaysInStock, getStockAgeStatus, type StockAgeStatus } from '../utils/stockAge';
import { mapBackendError, resolveAllowedColumns, supabase } from './client';
import { useStockList } from './stock';
import type { CategoryRecord, StaffProfile, StockRow, StorePoint } from './types';

export type AnalyticsPeriod = 'today' | '7d' | '30d' | '90d';

export const ANALYTICS_PERIOD_LABELS: Record<AnalyticsPeriod, string> = {
  today: 'Сегодня',
  '7d': '7 дней',
  '30d': '30 дней',
  '90d': '90 дней',
};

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
}

interface RawSaleRow {
  id: string;
  num: string;
  pointId: string | null;
  warehouseId: string;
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
  revenue: number;
  partsCost: number;
  closedAt: string;
}

interface AnalyticsRawPayload {
  periodStartIso: string;
  daysCount: number;
  sales: RawSaleRow[];
  saleItems: RawSaleItemRow[];
  salePayments: RawSalePaymentRow[];
  returns: RawReturnRow[];
  doneRepairs: RawRepairDoneRow[];
  staffNames: Record<string, string>;
  saleItemCosts: Record<string, number>;
}

const MINIMAL_ANALYTICS_SALE_ITEM_COLS =
  'id,sale_id,product_id,name,kind,serial,qty,price,line_discount';
const EXTENDED_ANALYTICS_SALE_ITEM_COLS =
  'id,sale_id,product_id,unit_id,name,kind,serial,qty,price,line_discount';

function getPeriodWindow(period: AnalyticsPeriod): { start: Date; daysCount: number } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const daysCount =
    period === 'today' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 90;
  if (daysCount > 1) {
    start.setDate(start.getDate() - (daysCount - 1));
  }
  return { start, daysCount };
}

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

async function fetchAnalyticsRaw(params: {
  period: AnalyticsPeriod;
  staff: StaffProfile;
  allowCost: boolean;
}): Promise<AnalyticsRawPayload> {
  const { start, daysCount } = getPeriodWindow(params.period);
  const periodStartIso = start.toISOString();

  const cols = await resolveAllowedColumns();
  const saleItemCols = cols.sale_items || EXTENDED_ANALYTICS_SALE_ITEM_COLS;

  const [salesRes, staffRes, repairsRes, periodReturnsRes, saleItemCostMap, repairPartCostMap] =
    await Promise.all([
      supabase
        .from('sales')
        .select(
          'id,num,point_id,warehouse_id,subtotal,discount,tradein_amount,total,status,staff_id,created_at',
        )
        .gte('created_at', periodStartIso)
        .order('created_at', { ascending: true })
        .limit(5000),
      supabase
        .from('staff')
        .select('id,full_name')
        .then(
          (r) => (Array.isArray(r.data) ? (r.data as Array<{ id?: string; full_name?: string }>) : []),
          () => [] as Array<{ id?: string; full_name?: string }>,
        ),
      supabase
        .from('repairs')
        .select('id,num,point_id,status,master_id,master,final_price,approved_sum,estimate,closed_at,created_at')
        .eq('status', 'done')
        .gte('created_at', new Date(start.getTime() - 60 * 24 * 60 * 60 * 1000).toISOString())
        .limit(2000)
        .then(
          (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
          () => [] as Array<Record<string, unknown>>,
        ),
      supabase
        .from('returns')
        .select('id,sale_id,amount,method,created_at,return_items(sale_item_id,qty)')
        .gte('created_at', periodStartIso)
        .limit(2000)
        .then(
          (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
          () => [] as Array<Record<string, unknown>>,
        ),
      params.allowCost ? fetchNumericRpcCostMap('costs_sale_items') : Promise.resolve(new Map<string, number>()),
      params.allowCost ? fetchNumericRpcCostMap('costs_repair_parts') : Promise.resolve(new Map<string, number>()),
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
      subtotal: Number(s.subtotal ?? 0),
      discount: Number(s.discount ?? 0),
      tradeInAmount: Number(s.tradein_amount ?? 0),
      total: Number(s.total ?? 0),
      status: String(s.status ?? 'done'),
      staffId: s.staff_id ? String(s.staff_id) : null,
      createdAt: String(s.created_at ?? ''),
    }),
  );

  const saleIds = rawSales.map((s) => s.id);

  // Батчинг по 250 ID для надёжной работы PostgREST .in() на больших периодах (90 дней)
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
          const primary = await supabase
            .from('sale_items')
            .select(saleItemCols)
            .in('sale_id', idsChunk)
            .limit(5000);
          if (!primary.error && Array.isArray(primary.data)) {
            return primary.data as unknown as Array<Record<string, unknown>>;
          }
          const fallback = await supabase
            .from('sale_items')
            .select(MINIMAL_ANALYTICS_SALE_ITEM_COLS)
            .in('sale_id', idsChunk)
            .limit(5000);
          return Array.isArray(fallback.data)
            ? (fallback.data as unknown as Array<Record<string, unknown>>)
            : [];
        };

        const [itemsChunk, paymentsChunk, returnsChunk] = await Promise.all([
          fetchChunkItems(),
          supabase
            .from('sale_payments')
            .select('sale_id,method,amount')
            .in('sale_id', idsChunk)
            .limit(5000)
            .then(
              (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
              () => [] as Array<Record<string, unknown>>,
            ),
          supabase
            .from('returns')
            .select('id,sale_id,amount,method,created_at,return_items(sale_item_id,qty)')
            .in('sale_id', idsChunk)
            .limit(2000)
            .then(
              (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
              () => [] as Array<Record<string, unknown>>,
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

  // Выданные ремонты, закрытые в выбранном периоде
  const filteredRepairs = repairsRes.filter((r) => {
    const ts = String(r.closed_at || r.created_at || '');
    if (!ts) return false;
    return new Date(ts).getTime() >= start.getTime();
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
    daysCount,
    sales: rawSales,
    saleItems: rawSaleItems,
    salePayments: rawSalePayments,
    returns: Array.from(returnsMap.values()),
    doneRepairs,
    staffNames,
    saleItemCosts,
  };
}

export interface UseAnalyticsDataParams {
  period: AnalyticsPeriod;
  locationId: 'all' | string;
  staff: StaffProfile;
  stores?: StorePoint[];
}

export function useAnalyticsData({
  period = '30d',
  locationId = 'all',
  staff,
}: UseAnalyticsDataParams) {
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;

  const stockQuery = useStockList(staff);

  const rawQuery = useQuery({
    queryKey: ['analytics-dashboard-raw', period, staff.id, staff.role, showCost],
    queryFn: () =>
      fetchAnalyticsRaw({
        period,
        staff,
        allowCost: showCost,
      }),
    staleTime: 45_000,
  });

  const data = useMemo<AnalyticsAggregatedData>(() => {
    const { start, daysCount } = getPeriodWindow(period);
    const stockData = stockQuery.data;
    const raw = rawQuery.data;

    const warehouses = stockData?.warehouses ?? [];
    const categories = stockData?.categories ?? [];
    const products = stockData?.products ?? [];
    const stockRows = stockData?.rows ?? [];

    const warehousePointMap = new Map<string, string | null>();
    for (const w of warehouses) {
      warehousePointMap.set(w.id, w.pointId);
    }

    const categoryMap = new Map<string, CategoryRecord>(categories.map((c) => [c.id, c]));
    const productCategoryMap = new Map<string, string>();
    const productCostFallbackMap = new Map<string, number>();
    for (const p of products) {
      productCategoryMap.set(p.id, p.categoryId);
      if (showCost && p.cost != null) {
        productCostFallbackMap.set(p.id, p.cost);
      }
    }

    const unitCostFallbackMap = new Map<string, number>();
    if (showCost) {
      for (const r of stockRows) {
        if (r.unitId && r.cost != null) {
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
      if (locationId !== 'all' && rowPointId !== locationId) continue;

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
      };
    }

    // 3. Фильтрация продаж и ремонтов по выбранной точке
    const resolveSalePointId = (s: RawSaleRow): string | null =>
      s.pointId ?? warehousePointMap.get(s.warehouseId) ?? null;

    const scopedSales = raw.sales.filter((s) => {
      if (locationId === 'all') return true;
      return resolveSalePointId(s) === locationId;
    });
    const scopedSaleMap = new Map<string, RawSaleRow>(scopedSales.map((s) => [s.id, s]));

    const scopedRepairs = raw.doneRepairs.filter((r) => {
      if (locationId === 'all') return true;
      return r.pointId === locationId;
    });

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

      for (const it of saleItems) {
        const retQty = Math.min(it.qty, returnedQtyByItemId.get(it.id) ?? 0);
        const effQty = Math.max(0, it.qty - retQty);
        if (effQty <= 0) continue;

        const fullLineNetK = Math.max(0, toKopeks(it.price) * it.qty - toKopeks(it.lineDiscount));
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
          const rpcItemCost = raw.saleItemCosts[String(it.id)];
          const resolvedUnitCost =
            rpcItemCost != null
              ? rpcItemCost
              : it.inlineCost != null
                ? it.inlineCost
                : (it.unitId && unitCostFallbackMap.get(it.unitId)) ??
                  (it.productId && productCostFallbackMap.get(it.productId)) ??
                  0;
          saleRemainingCostK += toKopeks(resolvedUnitCost) * effQty;
        }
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

      // Рейтинг продавцов (учитываем не полностью возвращённые или все проведённые чеки)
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
    }

    // Выданные ремонты добавляем в категорию «Ремонты» и динамику по дням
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
    }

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
    };
  }, [period, locationId, showCost, stockQuery.data, rawQuery.data]);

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
