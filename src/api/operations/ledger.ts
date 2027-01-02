import { z } from 'zod';
import { supabase } from '../client';
import { documentPages } from '../documentPages';
import { ledgerSummary } from '../../services/operations/finance';

const amount = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)]).transform(Number).pipe(z.number().finite());
const entry = z.object({
  point_id: z.string(), op_date: z.string(), amount, kind: z.enum(['in', 'out', 'transfer']),
  cancelled_at: z.string().nullable(), category_id: z.string().nullable(),
});
const category = z.object({ id: z.string(), name: z.string(), in_pnl: z.boolean() });

export async function readLedger(point: string, from: string, until: string) {
  const [ops, categories] = await Promise.all([
    documentPages('fin_ops', (a, b) => supabase.from('fin_ops')
      .select('id,point_id,op_date,amount,kind,cancelled_at,category_id').eq('point_id', point)
      .gte('op_date', from).lt('op_date', until).order('id').range(a, b)),
    documentPages('fin_categories', (a, b) => supabase.from('fin_categories')
      .select('id,name,in_pnl').order('id').range(a, b)),
  ]);
  return ledgerSummary(ops.map(row => entry.parse(row)), point, from, until, categories.map(c => category.parse(c)));
}

export async function readDiscrepancies(point: string, since: string) {
  const rows = await documentPages('shifts', (a, b) => supabase.from('shifts')
    .select('id,num,point_id,diff,closed_at').eq('point_id', point)
    .eq('status', 'closed').gte('closed_at', since).order('id').range(a, b));
  return rows.filter(r => r.point_id === point && r.diff != null && Number(r.diff) !== 0)
    .map(r => ({ id: String(r.id), num: String(r.num), diff: amount.parse(r.diff) }));
}
