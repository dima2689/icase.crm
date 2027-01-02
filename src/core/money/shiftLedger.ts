import type { CashOperationRecord, ShiftKpiMetrics } from '../../api/types';
import { fromKopeks, toKopeks } from '../../utils/format';

type Row = Record<string, unknown>;
export function shiftLedger(input: {
  openCash: number;
  expectedCashRpc: number | null;
  cashOps: CashOperationRecord[];
  sales: Row[];
  returns: Row[];
  issuedRepairs: Row[];
}): { operations: CashOperationRecord[]; metrics: ShiftKpiMetrics } {
  const operations = [...input.cashOps].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id, 'en', { numeric: true }));
  const sum = (rows: Row[], key: string) =>
    rows.reduce((total, row) => total + toKopeks(Number(row[key] ?? 0)), 0);
  const gross = sum(input.sales, 'total');
  const returned = sum(input.returns, 'amount');
  const repairs = sum(input.issuedRepairs, 'final_price');
  const paid = { cash: 0, card: 0, sbp: 0 };
  let incoming = 0, outgoing = 0, refunded = 0, cashRefunded = 0;
  let cash = toKopeks(input.openCash);
  // Only money that actually moved affects the drawer. A prepaid settlement is not a new payment.
  for (const op of operations) {
    const amount = toKopeks(op.amount);
    if (op.method === 'cash') cash += amount;
    if (op.type === 'cashin') incoming += amount;
    if (op.type === 'cashout') outgoing += Math.abs(amount);
    if (op.type === 'refund') {
      refunded += Math.abs(amount);
      if (op.method === 'cash') cashRefunded += Math.abs(amount);
    }
    if (op.type === 'sale' || op.type === 'prepay' || op.type === 'repair') {
      if (op.method === 'cash' || op.method === 'card') paid[op.method] += amount;
      if (op.method === 'sbp' || op.method === 'transfer') paid.sbp += amount;
    }
  }
  const expected = input.expectedCashRpc;
  // Returns can relate to a previous shift. They affect period revenue but not today's basket size.
  const bySale = new Map<string, number>();
  for (const r of input.returns) {
    const key = String(r.sale_id);
    bySale.set(key, (bySale.get(key) ?? 0) + toKopeks(Number(r.amount)));
  }
  // The sale's current status can reflect a refund from a later shift.
  const active = input.sales.filter(row => {
    const total = toKopeks(Number(row.total));
    const inShift = bySale.get(String(row.id));
    return inShift == null || inShift < total;
  });
  const netBaskets = active.reduce((total, row) =>
    total + Math.max(0, toKopeks(Number(row.total)) - (bySale.get(String(row.id)) ?? 0)), 0);
  return { operations, metrics: {
    receiptsCount: active.length,
    averageCheck: fromKopeks(active.length ? Math.round(netBaskets / active.length) : 0),
    revenueTotal: fromKopeks(gross - returned + repairs),
    tradeInTotal: fromKopeks(sum(input.sales, 'tradein_amount')),
    cashSales: fromKopeks(paid.cash), cardSales: fromKopeks(paid.card), sbpSales: fromKopeks(paid.sbp),
    cashInTotal: fromKopeks(incoming), cashOutTotal: fromKopeks(outgoing),
    refundsTotal: fromKopeks(refunded), cashRefundsTotal: fromKopeks(cashRefunded),
    expectedCashInDrawer: fromKopeks(expected != null && Number.isFinite(expected) ? toKopeks(expected) : cash),
  } };
}

export function repairsInShift(rows: Row[], shift: Row): Row[] {
  const from = Date.parse(String(shift.opened_at));
  const until = shift.closed_at ? Date.parse(String(shift.closed_at)) : Infinity;
  return rows.filter(r => {
    const t = Date.parse(String(r.closed_at));
    return r.point_id === shift.point_id && r.status === 'done' && t >= from && t < until;
  });
}
