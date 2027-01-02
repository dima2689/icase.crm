import { z } from 'zod';
import { supabase } from '../client';
import { documentGroups, documentPages } from '../documentPages';
import { purchaseTotals, remainingDebt } from '../../services/operations/purchasing';
import { daysAgo, dayKey } from '../../services/operations/queues';

const id = z.string().min(1);
const money = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)]).transform(Number).pipe(z.number().finite());
const order = z.object({
  id, num: id, wh_id: id, supplier_id: id.nullable(), expected_date: id.nullable(),
  status: z.enum(['draft', 'sent', 'partial', 'done']),
});
const line = z.object({ po_id: id, product_id: id, qty: z.number().int().positive(), received: z.number().int(), cost: money });
const supplier = z.object({ id, name: id, price_updated_at: id.nullable() });
const document = z.object({ id, num: id, po_id: id.nullable(), supplier_id: id.nullable(),
  type: z.enum(['in', 'supret']), wh_to: id.nullable(), wh_from: id.nullable() });
const debt = z.object({ id, doc_id: id, amount: money });
const payment = z.object({ debt_id: id, amount: money, cancelled_at: id.nullable() });

export async function readPurchases(warehouse: string, today: string) {
  if (!warehouse) throw new Error('Нет склада');
  const [headers, receipts, returns, vendors] = await Promise.all([
    documentPages('purchase_orders', (a, b) => supabase.from('purchase_orders')
      .select('id,num,wh_id,supplier_id,status,expected_date').eq('wh_id', warehouse)
      .in('status', ['draft', 'sent', 'partial', 'done']).order('id').range(a, b)),
    documentPages('stock_docs', (a, b) => supabase.from('stock_docs')
      .select('id,num,type,wh_to,wh_from,po_id,supplier_id').eq('wh_to', warehouse)
      .eq('status', 'posted').eq('type', 'in').order('id').range(a, b)),
    documentPages('stock_docs', (a, b) => supabase.from('stock_docs')
      .select('id,num,type,wh_to,wh_from,po_id,supplier_id').eq('wh_from', warehouse)
      .eq('status', 'posted').eq('type', 'supret').order('id').range(a, b)),
    documentPages('suppliers', (a, b) => supabase.from('suppliers')
      .select('id,name,price_updated_at').order('id').range(a, b)),
  ]);
  const orders = headers.filter(h => h.wh_id === warehouse).map(h => order.parse(h));
  const docs = receipts.filter(d => d.wh_to === warehouse && d.type === 'in').map(d => document.parse(d));
  const sentBack = returns.filter(d => d.wh_from === warehouse && d.type === 'supret').map(d => document.parse(d));
  const [lines, debts] = await Promise.all([
    documentGroups(orders.map(o => o.id), ids => documentPages('purchase_order_lines', (a, b) =>
      supabase.from('purchase_order_lines').select('id,po_id,product_id,qty,received,cost')
        .in('po_id', ids).order('id').range(a, b))),
    documentGroups(docs.map(d => d.id), ids => documentPages('debts', (a, b) =>
      supabase.from('debts').select('id,doc_id,amount').in('doc_id', ids)
        .eq('kind', 'supplier').eq('direction', 'out').neq('status', 'cancelled').order('id').range(a, b))),
  ]);
  const payments = await documentGroups(debts.map(d => String(d.id)), ids => documentPages('fin_ops', (a, b) =>
    supabase.from('fin_ops').select('id,debt_id,amount,cancelled_at').in('debt_id', ids)
      .order('id').range(a, b)));
  const paid = payments.map(op => payment.parse(op));
  const vendorMap = new Map(vendors.map(v => {
    const row = supplier.parse(v);
    return [row.id, { ...row, stale: !row.price_updated_at ||
      dayKey(new Date(row.price_updated_at)) < daysAgo(today, 30) }] as const;
  }));
  const items = lines.map(l => line.parse(l));
  const balances = debts.map(d => debt.parse(d)).map(d => ({
    ...d, left: remainingDebt(d.amount, paid.filter(op => op.debt_id === d.id)),
  }));
  const incoming = docs.map(d => ({ ...d, debts: balances.filter(b => b.doc_id === d.id) }));
  const list = orders.map(o => {
    const rows = items.filter(l => l.po_id === o.id);
    const totals = purchaseTotals(rows);
    return { ...o, rows, totals, docs: incoming.filter(d => d.po_id === o.id),
      late: !!o.expected_date && o.expected_date < today && ['sent', 'partial'].includes(o.status),
      mismatch: totals.discrepancy || (o.status === 'done' && totals.outstanding > 0) };
  }).sort((a, b) => Number(b.late) - Number(a.late) || (a.expected_date || '9999').localeCompare(b.expected_date || '9999'));
  return { orders: list, incoming, sentBack, vendors: [...vendorMap.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}
