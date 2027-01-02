import { toKopeks } from '../../core/format';

export function operatingResult(margin: number | null, expenses: number[], extra: number) {
  if (margin == null || ![margin, ...expenses, extra].every(Number.isFinite)) return null;
  return expenses.reduce((net, value) => net - toKopeks(value), toKopeks(margin) - toKopeks(extra));
}

export interface Entry {
  point_id: string;
  op_date: string;
  kind: 'in' | 'out' | 'transfer';
  amount: number;
  cancelled_at: string | null;
  category_id: string | null;
}

export function ledgerSummary(rows: Entry[], point: string, from: string, until: string,
  categories: { id: string; name: string; in_pnl: boolean }[]) {
  const groups = new Map<string, number>();
  const byId = new Map(categories.map(c => [c.id, c]));
  let income = 0, expense = 0;
  for (const r of rows) {
    if (r.point_id !== point || r.op_date < from || r.op_date >= until || r.cancelled_at || r.kind === 'transfer') continue;
    const amount = toKopeks(r.amount);
    if (r.kind === 'in') income += amount;
    else expense += amount;
    const c = byId.get(r.category_id ?? '');
    const key = (r.kind === 'in' ? 'Приход · ' : 'Расход · ') + (c?.name ?? 'Без статьи')
      + (c && !c.in_pnl ? ' · вне результата' : '');
    groups.set(key, (groups.get(key) ?? 0) + amount);
  }
  return { income, expense, balance: income - expense, groups: [...groups.entries()] };
}
