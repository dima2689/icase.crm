import { describe, expect, it } from 'vitest';
import { centerAccess, daysAgo, isQueuedSale, notificationDraft, repairQueue, salesQueue, taskKey } from '../../src/services/operations/queues';
import { purchaseNeeds, purchaseTotals, remainingDebt } from '../../src/services/operations/purchasing';
import { ledgerSummary, operatingResult } from '../../src/services/operations/finance';

const today = '2027-01-03';
const order = { id: 'one', pointId: 'p', status: 'waiting' as const, productName: 'A', displayModelName: '',
  num: 'P1', saleId: null, dueDate: today, createdAt: '2026-12-26T12:00:00', depositPaid: 90,
  productId: 'sku', availableStockQty: 1 };
const part = { product_id: 'sku', qty: 3, received: 2, cost: 0.1 };
const user = { id: 's', isActive: true, role: 'seller' as const, fullName: 'S', deniedAccess: [], phone: '',
  email: '', pointId: 'p', mustChangePassword: false };
const store = { id: 'p', name: 'P', isActive: true, address: '', phone: '', cashWh: 'a', serviceWh: 'b', singleShop: false, sort: 1 };

describe('Контекст центра управления', () => {
  it('ограничивает точку и финансовые сведения независимо от флага', () => {
    expect(centerAccess(user, store)).toMatchObject({ open: true, purchases: false, reports: false });
    expect(centerAccess(user, { ...store, id: 'q' }).open).toBe(false);
    expect(centerAccess({ ...user, pointId: null }, store).open).toBe(false);
    expect(centerAccess({ ...user, role: 'owner' }, store).reports).toBe(true);
    expect(centerAccess({ ...user, role: 'owner' }, { ...store, isActive: false }).open).toBe(false);
  });
  it('учитывает продажи внутри общей очереди RPC без чтения текста документа', () => {
    expect(isQueuedSale({ kind: 'supabase_rpc', payload: { rpcName: 'create_pos_sale_once' } })).toBe(true);
    expect(isQueuedSale({ kind: 'supabase_rpc', payload: { rpcName: 'icase3_checkout' } })).toBe(true);
    expect(isQueuedSale({ kind: 'supabase_rpc', payload: { rpcName: 'save_stock_document' } })).toBe(false);
  });
  it('различает сотрудников, точки и этапы одной задачи', () => {
    const s = salesQueue([order], 'p', today)[0].suggestion;
    const key = taskKey('p', 'a', s);
    expect(taskKey('p', 'a', { ...s, title: 'новая подпись' })).toBe(key);
    expect(taskKey('q', 'a', s)).not.toBe(key);
    expect(taskKey('p', 'b', s)).not.toBe(key);
    expect(taskKey('p', 'a', { ...s, action: 'issue' })).not.toBe(key);
  });
  it('выделяет старые авансы, исключает чужие и закрытые заказы', () => {
    expect(daysAgo(today, 7)).toBe('2026-12-27');
    const queue = salesQueue([order, { ...order, pointId: 'q' }, { ...order, status: 'cancelled' },
      { ...order, status: 'done', saleId: 'sale' }], 'p', today);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ advance: true, late: false, ready: false });
  });
  it('не предлагает кассу при нарушении связи и не включает финансовые данные в напоминание', () => {
    const queue = salesQueue([{ ...order, status: 'arrived', saleId: 'sale' }, { ...order, status: 'done' },
      { ...order, status: 'arrived', id: 'ready' }], 'p', today);
    expect(queue.map(r => r.ready)).toEqual([false, false, true]);
    expect(notificationDraft(order)).toContain('P1');
    expect(notificationDraft(order)).not.toContain('90');
  });
  it('собирает недочёты ремонта без смены статуса', () => {
    const r = { id: 'r', num: 'R', pointId: 'p', diagnosis: '', status: 'ready' as const,
      dueDate: '2027-01-02', paidAmount: 100, computedTotal: 100.01, approved: false, approvedSum: 100, services: [] };
    const list = repairQueue([r, { ...r, status: 'cancel' }, { ...r, pointId: 'q' }], 'p', today);
    expect(list).toHaveLength(1);
    expect(list[0].issues).toEqual(['Срок истёк', 'Нет работ', 'Нет диагностики', 'Проверить согласование',
      'Выше согласованной суммы', 'Сверить оплату']);
    expect(r.status).toBe('ready');
  });
});

describe('Заказы и финансовая сверка', () => {
  it('вычитает общий остаток и неполученные строки ровно один раз', () => {
    const rows = purchaseNeeds([order, order, order, { ...order, status: 'arrived' }, { ...order, pointId: 'q' }], 'p', [part]);
    expect(rows[0]).toMatchObject({ demand: 3, pending: 1, need: 1 });
  });
  it('избыток одной позиции не покрывает недостачу другой', () => {
    expect(purchaseTotals([part, { ...part, product_id: 'other', received: 4 }]))
      .toMatchObject({ total: 60, received: 6, outstanding: 1, discrepancy: true });
    expect(purchaseTotals([]).discrepancy).toBe(true);
  });
  it('учитывает отмену платежа и сохраняет знак переплаты', () => {
    expect(remainingDebt(0.3, [{ amount: 0.31, cancelled_at: null }, { amount: 4, cancelled_at: today }])).toBe(-1);
  });
  it('исключает переводы, отмены и чужую точку, правая граница открыта', () => {
    const e = { kind: 'in' as const, point_id: 'p', amount: 0.3, cancelled_at: null, category_id: null, op_date: today };
    expect(ledgerSummary([e, { ...e, amount: 0.1, kind: 'out' }, { ...e, kind: 'transfer' }, { ...e, point_id: 'q' },
      { ...e, cancelled_at: today }, { ...e, op_date: '2027-01-04' }], 'p', today, '2027-01-04', []))
      .toMatchObject({ income: 30, expense: 10, balance: 20 });
  });
  it('не выдаёт скрытую маржу за нулевую и считает сценарий в копейках', () => {
    expect(operatingResult(null, [], 0)).toBeNull();
    expect(operatingResult(0.3, [0.1, 0.2], 0.01)).toBe(-1);
  });
});
