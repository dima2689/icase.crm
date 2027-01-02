import type { PreorderRecord } from '../../api/types';
import { toKopeks } from '../../core/format';

type Demand = Pick<PreorderRecord, 'pointId' | 'status' | 'saleId' | 'productId' | 'productName' | 'availableStockQty'>;
export interface PurchaseLine { product_id: string; qty: number; received: number; cost: number }

export function purchaseTotals(lines: PurchaseLine[]) {
  let total = 0, outstanding = 0, units = 0, received = 0;
  let discrepancy = !lines.length;
  for (const row of lines) {
    total += toKopeks(row.cost) * row.qty;
    units += row.qty;
    received += row.received;
    outstanding += Math.max(0, row.qty - row.received);
    if (row.received > row.qty || row.received < 0 || row.cost <= 0) discrepancy = true;
  }
  return { total, outstanding, units, received, discrepancy };
}

// Stock availability is a snapshot per product, repeated for each preorder.
export function purchaseNeeds(orders: Demand[], point: string, incoming: PurchaseLine[]) {
  const transit = new Map<string, number>();
  for (const line of incoming) {
    const left = Math.max(0, line.qty - Math.max(0, line.received));
    transit.set(line.product_id, (transit.get(line.product_id) ?? 0) + left);
  }
  const groups = new Map<string, { id: string; name: string; demand: number; available: number }>();
  for (const o of orders) {
    if (o.pointId !== point || o.status !== 'waiting' || o.saleId) continue;
    const id = o.productId;
    if (!id) continue;
    const row = groups.get(id) ?? { id, name: o.productName, demand: 0, available: 0 };
    row.demand++;
    row.available = Math.max(row.available, o.availableStockQty);
    groups.set(id, row);
  }
  return Array.from(groups.values(), g => {
    const pending = transit.get(g.id) ?? 0;
    return { ...g, pending, need: Math.max(0, g.demand - g.available - pending) };
  }).sort((a, b) => b.need - a.need);
}

export function remainingDebt(amount: number, payments: { amount: number; cancelled_at: string | null }[]) {
  return payments.reduce((left, op) => op.cancelled_at ? left : left - toKopeks(op.amount), toKopeks(amount));
}
