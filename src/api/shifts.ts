import { broadcastTabShiftChanged } from '../utils/tabSyncChannel';
import { normalizeApiShift } from '../core/api';
import { invokeIdempotentRpcWithOutbox } from '../services/offlineOutbox';
import { getRecordedPosSaleSerialsMap } from '../services/posSerialPromptConfig';
import { triggerWooSyncInBackground } from './woo';
import { useMutation, useQuery, useQueryClient, type QueryClient, keepPreviousData } from '@tanstack/react-query';
import { formatPhoneDisplay, fromKopeks, generateUuid, toKopeks } from '../utils/format';
import { fetchAllPostgrestRows, mapBackendError, resolveAllowedColumns, safeFetchAllPostgrestRows, supabase } from './client';
import type {
  CashOperationRecord,
  ReceiptLineItem,
  ReceiptPeriodFilter,
  ReceiptRecord,
  ReceiptReturnSummary,
  ShiftKpiMetrics,
  ShiftRecord,
  StaffProfile,
} from './types';

const SAFE_SALE_ITEM_COLUMNS =
  'id,sale_id,product_id,unit_id,name,kind,serial,qty,price,line_discount,warranty_months,condition,battery_health,kit';
const MINIMAL_SALE_ITEM_COLUMNS =
  'id,sale_id,product_id,name,kind,serial,qty,price,line_discount,warranty_months';

function isMissingRpcError(err: unknown): boolean {
  const raw = err as { code?: string; message?: string } | null;
  const code = String(raw?.code ?? '');
  const msg = String(raw?.message ?? '');
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    /could not find the function|function .* does not exist/i.test(msg)
  );
}

export const EMPTY_SHIFT_METRICS: ShiftKpiMetrics = {
  receiptsCount: 0,
  revenueTotal: 0,
  averageCheck: 0,
  cashSales: 0,
  cardSales: 0,
  sbpSales: 0,
  cashInTotal: 0,
  cashOutTotal: 0,
  refundsTotal: 0,
  cashRefundsTotal: 0,
  tradeInTotal: 0,
  expectedCashInDrawer: 0,
};

async function fetchStaffNameMap(staff?: StaffProfile): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (staff) {
    map.set(staff.id, staff.fullName);
  }
  try {
    const { data, error } = await supabase.from('staff').select('id,full_name');
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{ id?: string; full_name?: string }>) {
        if (row.id && row.full_name) {
          map.set(String(row.id), String(row.full_name));
        }
      }
    }
  } catch {
    // Безопасный fallback, если политика RLS ограничивает чтение чужих профилей
  }
  return map;
}

function mapCashOpRow(
  raw: Record<string, unknown>,
  staffMap: Map<string, string>,
): CashOperationRecord {
  const staffId = raw.staff_id ? String(raw.staff_id) : null;
  return {
    id: String(raw.id ?? ''),
    shiftId: raw.shift_id ? String(raw.shift_id) : null,
    pointId: raw.point_id ? String(raw.point_id) : null,
    type: String(raw.type ?? ''),
    method: String(raw.method ?? 'cash'),
    amount: Number(raw.amount ?? 0),
    ref: String(raw.ref ?? ''),
    note: String(raw.note ?? ''),
    staffId,
    staffName: (staffId && staffMap.get(staffId)) || 'Сотрудник',
    createdAt: String(raw.created_at ?? ''),
  };
}

function computeShiftMetricsFromRows(params: {
  openCash: number;
  expectedCashRpc: number | null;
  cashOps: CashOperationRecord[];
  sales: Array<Record<string, unknown>>;
  returns: Array<Record<string, unknown>>;
}): ShiftKpiMetrics {
  const openCashKopeks = toKopeks(params.openCash);

  let revenueKopeks = 0;
  let tradeInKopeks = 0;
  let cashSalesKopeks = 0;
  let cardSalesKopeks = 0;
  let sbpSalesKopeks = 0;
  let hasPaymentRows = false;

  for (const s of params.sales) {
    revenueKopeks += toKopeks(Number(s.total ?? 0));
    tradeInKopeks += toKopeks(Number(s.tradein_amount ?? 0));
    const payments = Array.isArray(s.sale_payments)
      ? (s.sale_payments as Array<{ method?: string; amount?: number }>)
      : [];
    for (const p of payments) {
      hasPaymentRows = true;
      const amtK = toKopeks(Number(p.amount ?? 0));
      const m = String(p.method ?? '');
      if (m === 'cash') cashSalesKopeks += amtK;
      else if (m === 'card') cardSalesKopeks += amtK;
      else if (m === 'sbp' || m === 'transfer') sbpSalesKopeks += amtK;
    }
  }

  let cashInKopeks = 0;
  let cashOutKopeks = 0;
  let cashOpsCashDeltaKopeks = 0;
  let cashOpsSaleCashKopeks = 0;
  let cashOpsSaleCardKopeks = 0;
  let cashOpsSaleSbpKopeks = 0;
  let cashOpsRefundKopeks = 0;
  let cashOpsCashRefundKopeks = 0;

  for (const op of params.cashOps) {
    const amtK = toKopeks(op.amount);
    if (op.method === 'cash') {
      cashOpsCashDeltaKopeks += amtK;
    }
    if (op.type === 'cashin' && amtK > 0) {
      cashInKopeks += amtK;
    } else if (op.type === 'cashout') {
      cashOutKopeks += Math.abs(amtK);
    } else if (op.type === 'sale') {
      if (op.method === 'cash') cashOpsSaleCashKopeks += Math.max(0, amtK);
      else if (op.method === 'card') cashOpsSaleCardKopeks += Math.max(0, amtK);
      else if (op.method === 'sbp' || op.method === 'transfer') {
        cashOpsSaleSbpKopeks += Math.max(0, amtK);
      }
    } else if ((op.type === 'repair' || op.type === 'prepay') && amtK > 0) {
      revenueKopeks += amtK;
      if (op.method === 'cash') {
        cashSalesKopeks += amtK;
        cashOpsSaleCashKopeks += amtK;
      } else if (op.method === 'card') {
        cardSalesKopeks += amtK;
        cashOpsSaleCardKopeks += amtK;
      } else if (op.method === 'sbp' || op.method === 'transfer') {
        sbpSalesKopeks += amtK;
        cashOpsSaleSbpKopeks += amtK;
      }
    } else if (op.type === 'refund') {
      cashOpsRefundKopeks += Math.abs(amtK);
      if (op.method === 'cash') cashOpsCashRefundKopeks += Math.abs(amtK);
    }
  }

  if (!hasPaymentRows) {
    cashSalesKopeks = cashOpsSaleCashKopeks;
    cardSalesKopeks = cashOpsSaleCardKopeks;
    sbpSalesKopeks = cashOpsSaleSbpKopeks;
  }

  let refundsKopeks = 0;
  let cashRefundsKopeks = 0;
  if (params.returns.length > 0) {
    for (const r of params.returns) {
      const rk = toKopeks(Number(r.amount ?? 0));
      refundsKopeks += rk;
      if (String(r.method ?? '') === 'cash') {
        cashRefundsKopeks += rk;
      }
    }
  } else {
    refundsKopeks = cashOpsRefundKopeks;
    cashRefundsKopeks = cashOpsCashRefundKopeks;
  }

  const receiptsCount = params.sales.length;
  const averageCheckKopeks = receiptsCount > 0 ? Math.round(revenueKopeks / receiptsCount) : 0;

  const localExpectedKopeks = openCashKopeks + cashOpsCashDeltaKopeks;
  const expectedCashInDrawer =
    params.expectedCashRpc != null && Number.isFinite(params.expectedCashRpc)
      ? fromKopeks(toKopeks(params.expectedCashRpc))
      : fromKopeks(localExpectedKopeks);

  return {
    receiptsCount,
    revenueTotal: fromKopeks(revenueKopeks),
    averageCheck: fromKopeks(averageCheckKopeks),
    cashSales: fromKopeks(cashSalesKopeks),
    cardSales: fromKopeks(cardSalesKopeks),
    sbpSales: fromKopeks(sbpSalesKopeks),
    cashInTotal: fromKopeks(cashInKopeks),
    cashOutTotal: fromKopeks(cashOutKopeks),
    refundsTotal: fromKopeks(refundsKopeks),
    cashRefundsTotal: fromKopeks(cashRefundsKopeks),
    tradeInTotal: fromKopeks(tradeInKopeks),
    expectedCashInDrawer,
  };
}

export async function fetchActiveShift(
  pointId: string,
  staff?: StaffProfile,
): Promise<ShiftRecord | null> {
  const { data, error } = await supabase
    .from('shifts')
    .select(
      'id,num,point_id,status,opened_at,opened_by,open_cash,closed_at,closed_by,counted_cash,expected_cash,diff,close_note',
    )
    .eq('point_id', pointId)
    .eq('status', 'open')
    .order('opened_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw mapBackendError(error, 'shifts');
  if (!data) return null;

  const row = data as Record<string, unknown>;
  const shiftId = String(row.id);
  const openCash = Number(row.open_cash ?? 0);

  const [staffMap, expectedRes, cashOpsRes, salesRes, returnsRes] = await Promise.all([
    fetchStaffNameMap(staff),
    supabase
      .rpc('shift_expected_cash', { p_shift: shiftId })
      .then(
        (r) => (!r.error && r.data != null ? Number(r.data) : null),
        () => null,
      ),
    supabase
      .from('cash_ops')
      .select('id,shift_id,point_id,type,method,amount,ref,note,staff_id,created_at')
      .eq('shift_id', shiftId)
      .order('created_at', { ascending: false })
      .limit(500)
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      ),
    supabase
      .from('sales')
      .select('id,num,total,tradein_amount,status,created_at,sale_payments(method,amount)')
      .eq('shift_id', shiftId)
      .limit(1000)
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      ),
    supabase
      .from('returns')
      .select('id,num,amount,method,created_at')
      .eq('shift_id', shiftId)
      .limit(500)
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      ),
  ]);

  const mappedOps = cashOpsRes.map((op) => mapCashOpRow(op, staffMap));
  const manualOps = mappedOps.filter((op) => op.type === 'cashin' || op.type === 'cashout');
  const metrics = computeShiftMetricsFromRows({
    openCash,
    expectedCashRpc: expectedRes,
    cashOps: mappedOps,
    sales: salesRes,
    returns: returnsRes,
  });

  const openedBy = row.opened_by ? String(row.opened_by) : null;

  return normalizeApiShift({
    id: shiftId,
    num: String(row.num ?? ''),
    pointId: String(row.point_id),
    status: 'open' as const,
    openedAt: String(row.opened_at ?? ''),
    openedBy,
    openedByName: (openedBy && staffMap.get(openedBy)) || staff?.fullName || 'Кассир',
    openCash,
    expectedCash: metrics.expectedCashInDrawer,
    metrics,
    manualOps,
  });
}

export async function fetchShiftsHistory(
  pointId: string,
  staff: StaffProfile,
  pointName = 'Точка',
): Promise<ShiftRecord[]> {
  const { data: shiftRows, error } = await supabase
    .from('shifts')
    .select(
      'id,num,point_id,status,opened_at,opened_by,open_cash,closed_at,closed_by,counted_cash,expected_cash,diff,close_note',
    )
    .eq('point_id', pointId)
    .order('opened_at', { ascending: false })
    .limit(80);

  if (error) throw mapBackendError(error, 'shifts');
  const rawShifts = (shiftRows ?? []) as Array<Record<string, unknown>>;
  if (rawShifts.length === 0) return [];

  const shiftIds = rawShifts.map((s) => String(s.id));

  const [staffMap, opsRes, salesRes, returnsRes] = await Promise.all([
    fetchStaffNameMap(staff),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('cash_ops')
        .select('id,shift_id,point_id,type,method,amount,ref,note,staff_id,created_at')
        .in('shift_id', shiftIds)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('sales')
        .select('id,shift_id,total,tradein_amount,sale_payments(method,amount)')
        .in('shift_id', shiftIds)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('returns')
        .select('id,shift_id,amount,method')
        .in('shift_id', shiftIds)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
  ]);

  const opsByShift = new Map<string, CashOperationRecord[]>();
  for (const rawOp of opsRes) {
    const mapped = mapCashOpRow(rawOp, staffMap);
    if (!mapped.shiftId) continue;
    const list = opsByShift.get(mapped.shiftId) ?? [];
    list.push(mapped);
    opsByShift.set(mapped.shiftId, list);
  }

  const salesByShift = new Map<string, Array<Record<string, unknown>>>();
  for (const s of salesRes) {
    const sid = s.shift_id ? String(s.shift_id) : '';
    if (!sid) continue;
    const list = salesByShift.get(sid) ?? [];
    list.push(s);
    salesByShift.set(sid, list);
  }

  const returnsByShift = new Map<string, Array<Record<string, unknown>>>();
  for (const r of returnsRes) {
    const sid = r.shift_id ? String(r.shift_id) : '';
    if (!sid) continue;
    const list = returnsByShift.get(sid) ?? [];
    list.push(r);
    returnsByShift.set(sid, list);
  }

  return rawShifts.map((row) => {
    const id = String(row.id);
    const openCash = Number(row.open_cash ?? 0);
    const shiftOps = opsByShift.get(id) ?? [];
    const shiftSales = salesByShift.get(id) ?? [];
    const shiftReturns = returnsByShift.get(id) ?? [];
    const storedExpected = row.expected_cash != null ? Number(row.expected_cash) : null;

    const metrics = computeShiftMetricsFromRows({
      openCash,
      expectedCashRpc: storedExpected,
      cashOps: shiftOps,
      sales: shiftSales,
      returns: shiftReturns,
    });

    const openedBy = row.opened_by ? String(row.opened_by) : null;
    const closedBy = row.closed_by ? String(row.closed_by) : null;

    return normalizeApiShift({
      id,
      num: String(row.num ?? ''),
      pointId: String(row.point_id),
      pointName,
      status: (row.status === 'open' ? 'open' : 'closed') as 'open' | 'closed',
      openedAt: String(row.opened_at ?? ''),
      openedBy,
      openedByName: (openedBy && staffMap.get(openedBy)) || 'Сотрудник',
      openCash,
      closedAt: row.closed_at ? String(row.closed_at) : null,
      closedBy,
      closedByName: closedBy ? staffMap.get(closedBy) || 'Сотрудник' : undefined,
      countedCash: row.counted_cash != null ? Number(row.counted_cash) : null,
      expectedCash: storedExpected ?? metrics.expectedCashInDrawer,
      diff: row.diff != null ? Number(row.diff) : null,
      closeNote: String(row.close_note ?? ''),
      metrics,
      manualOps: shiftOps.filter((op) => op.type === 'cashin' || op.type === 'cashout'),
    });
  });
}

export async function openShiftAction(input: {
  pointId: string;
  openCash: number;
  note?: string;
  requestId?: string;
}): Promise<string> {
  const amount = Math.max(0, toKopeks(input.openCash)) / 100;
  const note = (input.note ?? '').trim();

  const reqId = input.requestId || generateUuid();
  const { data, error } = await invokeIdempotentRpcWithOutbox<string>({
    requestId: reqId,
    rpcName: 'pos_shift_operation',
    title: 'Открытие кассовой смены',
    args: {
      p_request: reqId,
      p_point: input.pointId,
      p_shift: null,
      p_kind: 'open',
      p_amount: amount,
      p_note: note,
      p_expected: null,
    },
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fallback = await supabase
        .from('shifts')
        .insert({ point_id: input.pointId, open_cash: amount })
        .select('num')
        .single();
      if (fallback.error) throw mapBackendError(fallback.error, 'shifts');
      return String((fallback.data as { num?: string })?.num ?? '');
    }
    throw mapBackendError(error, 'pos_shift_operation');
  }

  return String(data ?? '');
}

export async function performCashOperationAction(input: {
  pointId: string;
  shiftId: string;
  kind: 'in' | 'out';
  amount: number;
  note: string;
  requestId?: string;
}): Promise<string> {
  const amountRub = Math.max(1, toKopeks(input.amount)) / 100;
  const cleanNote = input.note.trim();

  const reqId = input.requestId || generateUuid();
  const { data, error } = await invokeIdempotentRpcWithOutbox<string>({
    requestId: reqId,
    rpcName: 'pos_shift_operation',
    title: `${input.kind === 'in' ? 'Внесение в кассу' : 'Изъятие из кассы'} (${Math.round(amountRub)} ₽)`,
    args: {
      p_request: reqId,
      p_point: input.pointId,
      p_shift: input.shiftId,
      p_kind: input.kind,
      p_amount: amountRub,
      p_note: cleanNote,
      p_expected: null,
    },
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await supabase.from('cash_ops').insert({
        point_id: input.pointId,
        shift_id: input.shiftId,
        type: input.kind === 'in' ? 'cashin' : 'cashout',
        method: 'cash',
        amount: input.kind === 'in' ? amountRub : -amountRub,
        note: cleanNote,
      });
      if (fb.error) throw mapBackendError(fb.error, 'cash_ops');
      return '';
    }
    throw mapBackendError(error, 'pos_shift_operation');
  }

  return String(data ?? '');
}

export async function closeShiftAction(input: {
  pointId: string;
  shiftId: string;
  countedCash: number;
  expectedCash: number;
  note?: string;
  requestId?: string;
}): Promise<string> {
  const countedRub = Math.max(0, toKopeks(input.countedCash)) / 100;
  const cleanNote = (input.note ?? '').trim();

  // Читаем свежий расчётный остаток кассы перед блокировкой в pos_shift_operation
  let authoritativeExpected = fromKopeks(toKopeks(input.expectedCash));
  try {
    const expRes = await supabase.rpc('shift_expected_cash', { p_shift: input.shiftId });
    if (!expRes.error && expRes.data != null && Number.isFinite(Number(expRes.data))) {
      authoritativeExpected = fromKopeks(toKopeks(Number(expRes.data)));
    }
  } catch {
    // используем переданное значение expectedCash
  }

  const reqId = input.requestId || generateUuid();
  const { data, error } = await invokeIdempotentRpcWithOutbox<string>({
    requestId: reqId,
    rpcName: 'pos_shift_operation',
    title: 'Закрытие кассовой смены',
    args: {
      p_request: reqId,
      p_point: input.pointId,
      p_shift: input.shiftId,
      p_kind: 'close',
      p_amount: countedRub,
      p_note: cleanNote,
      p_expected: authoritativeExpected,
    },
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await supabase.rpc('close_shift', {
        p_point: input.pointId,
        p_counted: countedRub,
        p_note: cleanNote || null,
      });
      if (fb.error) throw mapBackendError(fb.error, 'close_shift');
      return '';
    }
    throw mapBackendError(error, 'pos_shift_operation');
  }

  return String(data ?? '');
}

export async function fetchReceiptsList(params: {
  pointId: string;
  cashWhId?: string | null;
  shiftId?: string | null;
  period: ReceiptPeriodFilter;
  pointName?: string;
  staff: StaffProfile;
}): Promise<ReceiptRecord[]> {
  if (params.period === 'shift' && !params.shiftId) {
    return [];
  }

  const cols = await resolveAllowedColumns();
  const saleItemCols = cols.sale_items || SAFE_SALE_ITEM_COLUMNS;

  let query = supabase
    .from('sales')
    .select(
      'id,num,point_id,warehouse_id,shift_id,customer_id,channel,subtotal,discount,tradein_device,tradein_imei,imei,tradein_amount,total,status,staff_id,created_at',
    )
    .order('created_at', { ascending: false })
    .limit(300);

  if (params.period === 'shift' && params.shiftId) {
    query = query.eq('shift_id', params.shiftId);
  } else {
    if (params.cashWhId) {
      query = query.or(`point_id.eq.${params.pointId},warehouse_id.eq.${params.cashWhId}`);
    } else {
      query = query.eq('point_id', params.pointId);
    }

    if (params.period === 'today') {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      query = query.gte('created_at', startOfToday.toISOString());
    } else if (params.period === '7d') {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      sevenDaysAgo.setHours(0, 0, 0, 0);
      query = query.gte('created_at', sevenDaysAgo.toISOString());
    }
  }

  const { data: salesRows, error: salesErr } = await query;
  if (salesErr) throw mapBackendError(salesErr, 'sales');

  const rawSales = (salesRows ?? []) as Array<Record<string, unknown>>;
  if (rawSales.length === 0) return [];

  const saleIds = rawSales.map((s) => String(s.id));
  const customerIds = Array.from(
    new Set(rawSales.map((s) => (s.customer_id ? String(s.customer_id) : '')).filter(Boolean)),
  );

  const fetchItemsSafe = async () => {
    try {
      return await fetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
        supabase
          .from('sale_items')
          .select(saleItemCols)
          .in('sale_id', saleIds)
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
      );
    } catch {
      return fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('sale_items')
            .select(MINIMAL_SALE_ITEM_COLUMNS)
            .in('sale_id', saleIds)
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { context: 'sale_items' },
      );
    }
  };

  const [staffMap, rawItems, rawPayments, rawCustomers, rawReturns] = await Promise.all([
    fetchStaffNameMap(params.staff),
    fetchItemsSafe(),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('sale_payments')
        .select('id,sale_id,method,amount')
        .in('sale_id', saleIds)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    customerIds.length > 0
      ? supabase
          .from('customers')
          .select('id,name,phone')
          .in('id', customerIds)
          .then(
            (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
            () => [] as Array<Record<string, unknown>>,
          )
      : Promise.resolve([] as Array<Record<string, unknown>>),
    supabase
      .from('returns')
      .select(
        'id,num,sale_id,amount,method,reason,note,is_defect,created_at,return_items(sale_item_id,qty)',
      )
      .in('sale_id', saleIds)
      .order('created_at', { ascending: false })
      .limit(1000)
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      ),
  ]);

  const customerMap = new Map<string, { name: string; phone: string }>();
  for (const c of rawCustomers) {
    customerMap.set(String(c.id), {
      name: String(c.name ?? ''),
      phone: c.phone ? formatPhoneDisplay(String(c.phone)) : '',
    });
  }

  const returnedQtyByItemId = new Map<number, number>();
  const returnsBySaleId = new Map<string, ReceiptReturnSummary[]>();
  for (const ret of rawReturns) {
    const sid = String(ret.sale_id ?? '');
    const retItems = Array.isArray(ret.return_items)
      ? (ret.return_items as Array<{ sale_item_id?: number; qty?: number }>)
      : [];
    for (const ri of retItems) {
      const itemId = Number(ri.sale_item_id ?? 0);
      if (itemId > 0) {
        returnedQtyByItemId.set(
          itemId,
          (returnedQtyByItemId.get(itemId) ?? 0) + Number(ri.qty ?? 0),
        );
      }
    }
    if (sid) {
      const arr = returnsBySaleId.get(sid) ?? [];
      arr.push({
        id: String(ret.id),
        num: String(ret.num ?? ''),
        amount: Number(ret.amount ?? 0),
        method: String(ret.method ?? 'cash'),
        reason: String(ret.reason ?? ''),
        note: String(ret.note ?? ''),
        isDefect: Boolean(ret.is_defect),
        createdAt: String(ret.created_at ?? ''),
      });
      returnsBySaleId.set(sid, arr);
    }
  }

  const recordedSaleSerialsMap = getRecordedPosSaleSerialsMap();
  const consumedRecordedIdxBySale = new Map<string, Set<number>>();

  const itemsBySaleId = new Map<string, ReceiptLineItem[]>();
  for (const it of rawItems) {
    const sid = String(it.sale_id ?? '');
    const itemId = Number(it.id ?? 0);
    const qty = Number(it.qty ?? 1);
    const price = Number(it.price ?? 0);
    const lineDiscount = Number(it.line_discount ?? 0);
    const returnedQty = Math.min(qty, returnedQtyByItemId.get(itemId) ?? 0);
    const netTotal = fromKopeks(Math.max(0, toKopeks(price) * qty - toKopeks(lineDiscount)));
    const productId = it.product_id ? String(it.product_id) : null;
    const itemName = String(it.name ?? 'Позиция');
    let resolvedSerial = String(it.serial ?? '').trim();

    if (!resolvedSerial && sid && recordedSaleSerialsMap[sid]) {
      const localLines = recordedSaleSerialsMap[sid].lines;
      const usedSet = consumedRecordedIdxBySale.get(sid) ?? new Set<number>();
      const matchIdx = localLines.findIndex(
        (cand, idx) =>
          !usedSet.has(idx) &&
          ((productId && cand.productId === productId) ||
            (!productId && cand.name.trim().toLowerCase() === itemName.trim().toLowerCase())),
      );
      if (matchIdx >= 0) {
        usedSet.add(matchIdx);
        consumedRecordedIdxBySale.set(sid, usedSet);
        resolvedSerial = localLines[matchIdx].serial;
      }
    }

    const mapped: ReceiptLineItem = {
      id: itemId,
      saleId: sid,
      productId,
      unitId: it.unit_id ? String(it.unit_id) : null,
      name: itemName,
      kind: it.kind === 'goods' || it.kind === 'service' ? it.kind : null,
      serial: resolvedSerial,
      qty,
      returnedQty,
      remainingQty: Math.max(0, qty - returnedQty),
      price,
      lineDiscount,
      netTotal,
      warrantyMonths: Number(it.warranty_months ?? 0),
      condition: String(it.condition ?? ''),
      batteryHealth: it.battery_health != null ? Number(it.battery_health) : null,
    };

    const list = itemsBySaleId.get(sid) ?? [];
    list.push(mapped);
    itemsBySaleId.set(sid, list);
  }

  const paymentsBySaleId = new Map<string, Array<{ method: string; amount: number }>>();
  for (const p of rawPayments) {
    const sid = String(p.sale_id ?? '');
    const list = paymentsBySaleId.get(sid) ?? [];
    list.push({
      method: String(p.method ?? 'cash'),
      amount: Number(p.amount ?? 0),
    });
    paymentsBySaleId.set(sid, list);
  }

  return rawSales.map((s) => {
    const id = String(s.id);
    const items = itemsBySaleId.get(id) ?? [];
    const payments = paymentsBySaleId.get(id) ?? [];
    const returns = returnsBySaleId.get(id) ?? [];
    const returnedAmountTotal = fromKopeks(
      returns.reduce((acc, r) => acc + toKopeks(r.amount), 0),
    );

    let paymentSummaryMode: 'cash' | 'card' | 'sbp' | 'split' = 'cash';
    if (payments.length > 1) {
      paymentSummaryMode = 'split';
    } else if (payments.length === 1) {
      const m = payments[0].method;
      if (m === 'card') paymentSummaryMode = 'card';
      else if (m === 'sbp' || m === 'transfer') paymentSummaryMode = 'sbp';
      else paymentSummaryMode = 'cash';
    }

    const firstItem = items[0];
    const itemsSummary = !firstItem
      ? 'Без позиций'
      : items.length === 1
        ? `${firstItem.name}${firstItem.qty > 1 ? ` ×${firstItem.qty}` : ''}`
        : `${firstItem.name} и ещё ${items.length - 1} поз.`;

    const customerId = s.customer_id ? String(s.customer_id) : null;
    const customer = customerId ? customerMap.get(customerId) : undefined;
    const cashierId = s.staff_id ? String(s.staff_id) : null;

    const tradeInImei = String(s.tradein_imei || s.imei || '').trim();
    const allImeisText = [
      ...items.map((i) => i.serial),
      tradeInImei,
    ]
      .filter(Boolean)
      .join(' ');

    const rawStatus = String(s.status ?? 'done');
    const status: ReceiptRecord['status'] =
      rawStatus === 'returned' || rawStatus === 'partial' ? rawStatus : 'done';

    return {
      id,
      num: String(s.num ?? id.slice(0, 8).toUpperCase()),
      createdAt: String(s.created_at ?? ''),
      pointId: s.point_id ? String(s.point_id) : params.pointId,
      pointName: params.pointName || 'Точка',
      warehouseId: String(s.warehouse_id ?? ''),
      shiftId: s.shift_id ? String(s.shift_id) : null,
      status,
      subtotal: Number(s.subtotal ?? 0),
      discount: Number(s.discount ?? 0),
      total: Number(s.total ?? 0),
      returnedAmountTotal,
      tradeInDevice: String(s.tradein_device ?? '').trim(),
      tradeInImei,
      tradeInAmount: Number(s.tradein_amount ?? 0),
      customerId,
      customerName: customer?.name || '',
      customerPhone: customer?.phone || '',
      cashierId,
      cashierName: (cashierId && staffMap.get(cashierId)) || 'Кассир',
      paymentSummaryMode,
      payments,
      items,
      itemsSummary,
      allImeisText,
      returns,
    };
  });
}

/**
 * Повторяет точную копеечную формулу PostgreSQL `create_return` (0026_register_return_kopeks.sql),
 * чтобы полный и частичный возвраты проходили серверную проверку у любой роли с точностью до копейки.
 */
export function computeExactRefundAmount(
  receipt: ReceiptRecord,
  quantitiesByItemId: Record<string, number>,
): number {
  const sortedItems = [...receipt.items].sort((a, b) => a.id - b.id);
  const netCents = BigInt(toKopeks(receipt.total) + toKopeks(receipt.tradeInAmount));
  const alreadyReturnedCents = BigInt(toKopeks(receipt.returnedAmountTotal));
  const remainingCents = netCents > alreadyReturnedCents ? netCents - alreadyReturnedCents : 0n;

  const grosses = sortedItems.map((it) => {
    const g = toKopeks(it.price) * it.qty - toKopeks(it.lineDiscount);
    return BigInt(Math.max(0, g));
  });
  const subtotalCents = grosses.reduce((acc, g) => acc + g, 0n);

  let running = 0n;
  let previousCents = 0n;
  let maxCents = 0n;

  sortedItems.forEach((it, idx) => {
    running += grosses[idx];
    const assignedCents =
      subtotalCents > 0n ? (2n * running * netCents + subtotalCents) / (2n * subtotalCents) : 0n;
    const lineCents = assignedCents - previousCents;
    previousCents = assignedCents;

    const rawReq = Number(quantitiesByItemId[String(it.id)] ?? 0);
    const requested = Math.max(0, Math.min(it.remainingQty, Math.trunc(rawReq)));
    if (requested <= 0) return;

    const doneQty = BigInt(it.returnedQty);
    const reqBig = BigInt(requested);
    const lineQty = BigInt(Math.max(1, it.qty));

    const endPart = (2n * lineCents * (doneQty + reqBig) + lineQty) / (2n * lineQty);
    const startPart = (2n * lineCents * doneQty + lineQty) / (2n * lineQty);
    maxCents += endPart - startPart;
  });

  const clamped = maxCents < remainingCents ? maxCents : remainingCents;
  return fromKopeks(Number(clamped > 0n ? clamped : 0n));
}

export async function refundReceiptAction(input: {
  requestId?: string;
  pointId: string;
  shiftId: string | null;
  saleId: string;
  warehouseId: string;
  items: Array<{ sale_item_id: number; qty: number }>;
  amount: number;
  method: 'cash' | 'card' | 'sbp' | 'transfer';
  reason: string;
  isDefect: boolean;
  note?: string;
}): Promise<string> {
  if (input.items.length === 0) {
    throw new Error('Выберите позиции для оформления возврата');
  }
  const amountRub = Math.max(0, toKopeks(input.amount)) / 100;
  const cleanReason = input.reason.trim();
  const cleanNote = (input.note ?? '').trim() || null;

  // Проверяем актуальную открытую смену точки для блокировки pos_return_once
  let activeShiftId = input.shiftId;
  try {
    const shRes = await supabase
      .from('shifts')
      .select('id')
      .eq('point_id', input.pointId)
      .eq('status', 'open')
      .limit(1)
      .maybeSingle();
    if (!shRes.error) {
      activeShiftId = shRes.data ? String((shRes.data as { id: string }).id) : null;
    }
  } catch {
    // оставляем переданный shiftId
  }

  const reqId = input.requestId || generateUuid();
  const { data, error } = await invokeIdempotentRpcWithOutbox<string>({
    requestId: reqId,
    rpcName: 'pos_return_once',
    title: `Возврат по чеку (${Math.round(amountRub)} ₽)`,
    args: {
      p_request: reqId,
      p_shift: activeShiftId,
      p_sale: input.saleId,
      p_items: input.items,
      p_amount: amountRub,
      p_method: input.method,
      p_reason: cleanReason,
      p_wh: input.warehouseId || null,
      p_defect: input.isDefect,
      p_note: cleanNote,
    },
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await supabase.rpc('create_return', {
        p_sale: input.saleId,
        p_items: input.items,
        p_amount: amountRub,
        p_method: input.method,
        p_reason: cleanReason,
        p_wh: input.warehouseId || null,
        p_defect: input.isDefect,
        p_note: cleanNote,
      });
      if (fb.error) throw mapBackendError(fb.error, 'create_return');
      return String(fb.data ?? '');
    }
    throw mapBackendError(error, 'pos_return_once');
  }

  return String(data ?? '');
}

/* ── Инвалидация кэша TanStack Query ──────────────────────────────────────── */

function invalidateShiftQueries(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['shift'] });
  void queryClient.invalidateQueries({ queryKey: ['shifts'] });
  void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
  void queryClient.invalidateQueries({ queryKey: ['receipts'] });
  void queryClient.invalidateQueries({ queryKey: ['analytics-dashboard-raw'] });
}

function invalidateRefundQueries(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['receipts'] });
  void queryClient.invalidateQueries({ queryKey: ['shift'] });
  void queryClient.invalidateQueries({ queryKey: ['shifts'] });
  void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
  void queryClient.invalidateQueries({ queryKey: ['stock'] });
  void queryClient.invalidateQueries({ queryKey: ['stockList'] });
  void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
  void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
  void queryClient.invalidateQueries({ queryKey: ['analytics-dashboard-raw'] });
  void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
}

/* ── Хуки TanStack Query ──────────────────────────────────────────────────── */

export function useCurrentShift(pointId: string | null, staff?: StaffProfile) {
  return useQuery({
    queryKey: ['shift', 'current', pointId],
    queryFn: () => fetchActiveShift(pointId!, staff),
    enabled: Boolean(pointId),
    refetchInterval: 45_000,
  });
}

export function useShiftsHistory(
  pointId: string | null,
  staff: StaffProfile,
  pointName?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: ['shifts', 'history', pointId],
    queryFn: () => fetchShiftsHistory(pointId!, staff, pointName),
    enabled: Boolean(pointId && enabled),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useOpenShift() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      pointId: string;
      openCash: number;
      note?: string;
      requestId?: string;
    }) => openShiftAction(input),
    onSuccess: (_data, vars) => {
      invalidateShiftQueries(queryClient);
      broadcastTabShiftChanged(vars.pointId, 'opened');
    },
  });
}

export function useCloseShift() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      pointId: string;
      shiftId: string;
      countedCash: number;
      expectedCash: number;
      note?: string;
      requestId?: string;
    }) => closeShiftAction(input),
    onSuccess: (_data, vars) => {
      invalidateShiftQueries(queryClient);
      broadcastTabShiftChanged(vars.pointId, 'closed');
    },
  });
}

export function useCashOperation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      pointId: string;
      shiftId: string;
      kind: 'in' | 'out';
      amount: number;
      note: string;
      requestId?: string;
    }) => performCashOperationAction(input),
    onSuccess: () => {
      invalidateShiftQueries(queryClient);
    },
  });
}

export function useReceiptsList(params: {
  pointId: string | null;
  cashWhId?: string | null;
  shiftId?: string | null;
  period: ReceiptPeriodFilter;
  pointName?: string;
  staff: StaffProfile;
}) {
  return useQuery({
    queryKey: ['receipts', params.pointId, params.cashWhId, params.period, params.shiftId],
    queryFn: () =>
      fetchReceiptsList({
        pointId: params.pointId!,
        cashWhId: params.cashWhId,
        shiftId: params.shiftId,
        period: params.period,
        pointName: params.pointName,
        staff: params.staff,
      }),
    enabled: Boolean(params.pointId),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useRefundReceipt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: refundReceiptAction,
    onSuccess: () => {
      triggerWooSyncInBackground({ reason: 'pos_refund' });
      invalidateRefundQueries(queryClient);
    },
  });
}
