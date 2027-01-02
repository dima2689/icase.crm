import type { ImeiHistoryDetails, ImeiTimelineEvent } from '../../api/types';
import { fromKopeks, toKopeks } from '../../utils/format';

type Row = Record<string, unknown>;

// A return belongs to a sale line. Another device on the same receipt keeps its warranty.
export function deviceSales(lines: Row[], sales: Row[], returns: Row[]) {
  const events: ImeiTimelineEvent[] = [];
  let saleInfo: ImeiHistoryDetails['saleInfo'] = null;
  const bySale = new Map(sales.map(row => [String(row.id), row]));
  const returned = new Set<string>();
  const knownLines = new Set(lines.map(row => String(row.id)));
  for (const row of returns) {
    if (!knownLines.has(String(row.sale_item_id))) continue;
    const doc = (Array.isArray(row.returns) ? row.returns[0] : row.returns) as Row | null;
    if (!doc?.id) continue;
    returned.add(String(row.sale_item_id));
    events.push({ id: 'return-' + row.id, kind: 'return', timestamp: String(doc.created_at),
      title: 'Возврат №' + doc.num, ref: String(doc.num), badge: doc.is_defect ? 'Дефект' : 'Возврат',
      subtitle: String(doc.reason || 'Возврат покупателя') });
  }
  const sorted = [...lines].sort((a,b) => {
    const time = (row: Row) => Date.parse(String(bySale.get(String(row.sale_id))?.created_at)) || 0;
    return time(b) - time(a) || Number(b.id) - Number(a.id);
  });
  for (const line of sorted) {
    const saleId = String(line.sale_id);
    const sale = bySale.get(saleId);
    if (!sale) continue;
    const soldAt = String(sale.created_at);
    const warrantyMonths = Number(line.warranty_months || 0);
    const isReturned = returned.has(String(line.id)) || sale.status === 'returned';
    events.push({ id: 'sale-' + line.id, kind: 'sale', title: 'Продажа по чеку №' + sale.num,
      subtitle: warrantyMonths ? 'Гарантия ' + warrantyMonths + ' мес.' : 'Розничная продажа через кассу',
      timestamp: soldAt, ref: String(sale.num), badge: isReturned ? 'Возвращено' : 'Продано' });
    if (line === sorted[0] && !isReturned) {
      let warrantyUntil: string | null = null;
      if (warrantyMonths > 0 && Number.isFinite(Date.parse(soldAt))) {
        const date = new Date(soldAt);
        const day = date.getUTCDate();
        date.setUTCDate(1);
        date.setUTCMonth(date.getUTCMonth() + warrantyMonths + 1, 0);
        date.setUTCDate(Math.min(day, date.getUTCDate()));
        warrantyUntil = date.toISOString();
      }
      saleInfo = { saleId, saleNum: String(sale.num), soldAt, warrantyMonths, warrantyUntil,
        price: fromKopeks(toKopeks(Number(line.price)) - toKopeks(Number(line.line_discount || 0))) };
    }
  }
  return { events, saleInfo };
}
