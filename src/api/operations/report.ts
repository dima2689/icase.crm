import { supabase } from '../client';
import { documentGroups, documentPages } from '../documentPages';

type Row = Record<string, unknown>;

// This window uses the same accounting model as Analytics. Returns adjust the original sale.
// Limit the cut to a single point before reading any child rows.
export async function readPointWindow(point: string, start: string, end: string) {
  const [sales, staff, repairs, shifts] = await Promise.all([
    documentPages('sales', (a, b) => supabase.from('sales')
      .select('id,num,point_id,warehouse_id,shift_id,subtotal,discount,tradein_amount,total,status,staff_id,created_at')
      .eq('point_id', point).gte('created_at', start).lt('created_at', end).order('id').range(a, b)),
    documentPages('staff', (a, b) => supabase.from('staff').select('id,full_name,role').order('id').range(a, b)),
    documentPages('repairs', (a, b) => supabase.from('repairs')
      .select('id,num,point_id,status,master_id,master,device,appearance,final_price,approved_sum,estimate,closed_at,created_at')
      .eq('point_id', point).eq('status', 'done').gte('closed_at', start).lt('closed_at', end)
      .order('id').range(a, b)),
    documentPages('shifts', (a, b) => supabase.from('shifts')
      .select('id,num,point_id,status,opened_at,opened_by,closed_at,closed_by')
      .eq('point_id', point).lt('opened_at', end).or('closed_at.is.null,closed_at.gte.' + start)
      .order('id').range(a, b)),
  ]);
  const cash = await documentGroups(shifts.map(s => String(s.id)), ids =>
    documentPages('cash_ops', (a, b) => supabase.from('cash_ops')
      .select('id,shift_id,type,method,amount,ref,note,created_at')
      .in('shift_id', ids).in('type', ['repair', 'cashout']).gte('created_at', start).lt('created_at', end)
      .order('id').range(a, b)));
  const employees = staff.map(row => ({
    id: String(row.id), full_name: String(row.full_name ?? ''), role: String(row.role ?? ''),
  }));
  return [{ data: sales, error: null }, employees, repairs, [] as Row[], shifts, cash,
    new Map<string, number>(), new Map<string, number>()] as const;
}

export async function readReceiptGroup(ids: string[], columns: string) {
  const group = await Promise.all([
    documentPages('sale_items', (a, b) => supabase.from('sale_items').select(columns)
      .in('sale_id', ids).order('id').range(a, b)),
    documentPages('sale_payments', (a, b) => supabase.from('sale_payments').select('id,sale_id,method,amount')
      .in('sale_id', ids).order('id').range(a, b)),
    documentPages('returns', (a, b) => supabase.from('returns')
      .select('id,sale_id,amount,method,created_at,return_items(sale_item_id,qty)')
      .in('sale_id', ids).order('id').range(a, b)),
  ]);
  const seen = new Set(group[0].map(row => String(row.sale_id)));
  if (ids.some(id => !seen.has(id))) throw new Error('В чеке нет строк');
  return group;
}

export async function readCosts(name: 'costs_sale_items' | 'costs_repair_parts', ids: string[], map: Map<string, number>) {
  const rows = await documentGroups(ids, group => documentPages(name, (a, b) =>
    supabase.rpc(name).in('id', group).order('id').range(a, b)));
  for (const row of rows) {
    if (row.cost != null && Number.isFinite(Number(row.cost))) map.set(String(row.id), Number(row.cost));
  }
  if (ids.some(id => !map.has(id))) throw new Error('Недоступна часть себестоимости');
}

export async function readRepairCosts(ids: string[], costs: Map<string, number>) {
  const rows = await documentGroups(ids, group => documentPages('repair_parts', (a, b) =>
    supabase.from('repair_parts').select('id,repair_id,product_id,qty,returned')
      .in('repair_id', group).order('id').range(a, b)));
  await readCosts('costs_repair_parts', rows.filter(r => !r.returned).map(r => String(r.id)), costs);
  return rows;
}
