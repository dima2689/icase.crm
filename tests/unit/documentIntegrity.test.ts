import { afterEach, describe, expect, it, vi } from 'vitest';
import { shiftLedger, repairsInShift } from '../../src/core/money/shiftLedger';
import { deviceSales } from '../../src/core/workspace/deviceHistory';
import { documentGroups, documentPages } from '../../src/api/documentPages';
import { buildRepricePlan, batchRepriceStockItems } from '../../src/api/stock';
import { supabase } from '../../src/api/client';
import { completeRepairAction, createRepairOrder } from '../../src/api/repairs';
import { createPosSale } from '../../src/api/pos';
import { resetAllFeatureFlags, setFeatureFlag } from '../../src/core/flags/featureFlags';
import type { CashOperationRecord, StaffProfile, StockRow, StorePoint, CreateSaleInput } from '../../src/api/types';

const staff = { id: 'alice', role: 'owner', fullName: 'QA' } as StaffProfile;
const point = { id: 'shop', cashWh: 'main', name: 'QA' } as StorePoint;
const requestId = 'c0ffee00-1000-4321-8000-000000000033';
afterEach(() => {
  vi.restoreAllMocks();
  resetAllFeatureFlags();
});

describe('Журнал смены', () => {
  it('учитывает аванс один раз, отделяет выручку от денег и связывает возвраты с продажами', () => {
    const op = (id: number, type: string, method: string, amount: number) => ({
      id: String(id), type, method, amount, createdAt: '2027-01-02T10:00:00Z',
    }) as CashOperationRecord;
    const { metrics, operations } = shiftLedger({
      openCash: 100, expectedCashRpc: null,
      sales: [{ id: 'a', total: 120.01 }, { id: 'b', total: 10, status: 'returned' }],
      returns: [{ sale_id: 'a', amount: 20.01 }, { sale_id: 'b', amount: 10 }, { sale_id: 'old', amount: 5 }],
      issuedRepairs: [{ final_price: 50 }],
      cashOps: [
        op(1, 'prepay', 'cash', 20), op(2, 'sale', 'cash', 50.01), op(3, 'sale', 'card', 50),
        op(4, 'sale', 'sbp', 10), op(5, 'refund', 'cash', -20.01), op(6, 'refund', 'sbp', -10),
        op(7, 'refund', 'card', -5), op(8, 'repair', 'card', 50),
        op(9, 'cashin', 'cash', 75), op(10, 'cashout', 'cash', -25), op(11, 'refund', 'cash', -2),
      ],
    });
    expect(operations[0].id).toBe('11');
    expect(metrics).toMatchObject({ revenueTotal: 145, receiptsCount: 1, averageCheck: 100,
      cashSales: 70.01, cardSales: 100, sbpSales: 10, refundsTotal: 37.01, cashRefundsTotal: 22.01,
      expectedCashInDrawer: 198 });
  });

  it('возврат в другой смене не переписывает число чеков и средний чек исходной смены', () => {
    const common = { openCash: 0, expectedCashRpc: null, cashOps: [], issuedRepairs: [] };
    const sale = { id: 'a', total: 130, status: 'returned' };
    const original = shiftLedger({ ...common, sales: [sale], returns: [] });
    const later = shiftLedger({ ...common, sales: [], returns: [{ sale_id: 'a', amount: 130 }] });
    expect(original.metrics).toMatchObject({ averageCheck: 130, receiptsCount: 1, revenueTotal: 130 });
    expect(later.metrics).toMatchObject({ averageCheck: 0, receiptsCount: 0, revenueTotal: -130 });
  });

  it('относит выдачу к одной точке и одной смене даже на границе смен', () => {
    const shift = { point_id: 'a', opened_at: '2027-01-02T00:00Z', closed_at: '2027-01-02T10:00Z' };
    const a = { point_id: 'a', status: 'done', closed_at: shift.opened_at };
    expect(repairsInShift([a, { ...a, closed_at: shift.closed_at }, { ...a, status: 'cancel' },
      { ...a, point_id: 'b' }], shift)).toEqual([a]);
  });

  it('собирает все страницы и не возвращает частичные итоги после сбоя', async () => {
    const rows = Array.from({ length: 1501 }, (_, id) => ({ id }));
    const read = async (start: number, end: number) => ({ data: rows.slice(start, end + 1), error: null });
    await expect(documentPages('sales', read)).resolves.toHaveLength(1501);
    await expect(documentPages('sales', (from, to) => from === 500
      ? Promise.resolve({ data: null, error: { message: 'disconnected' } }) : read(from, to))).rejects.toThrow();
    await expect(documentPages('sales', () => read(0, 499))).rejects.toThrow('изменился');
    const groups: number[] = [];
    await documentGroups(rows.slice(0, 165).map(r => String(r.id)), async ids => { groups.push(ids.length); return []; });
    expect(groups).toEqual([80, 80, 5]);
  });
});

it('история экземпляра сохраняет обе продажи, исключает чужой возврат и закрывает старую гарантию', () => {
  const lines = [{ id: 1, sale_id: 'a', warranty_months: 12, price: 90 },
    { id: 2, sale_id: 'b', warranty_months: 1, price: 88 }];
  const sales = [{ id: 'a', num: 'A', created_at: '2026-10-10T00:00Z', status: 'partial' },
    { id: 'b', num: 'B', created_at: '2027-01-31T00:00Z', status: 'done' }];
  const returned = { id: 'r', sale_item_id: 1, returns: { id: 42, num: 'R', created_at: '2026-12-01T10:00Z' } };
  const history = deviceSales(lines, sales, [returned, { ...returned, sale_item_id: 99 }]);
  expect(history.events.map(e => e.id).sort()).toEqual(['return-r', 'sale-1', 'sale-2']);
  expect(history.saleInfo).toMatchObject({ saleId: 'b', warrantyUntil: '2027-02-28T00:00:00.000Z' });
  expect(deviceSales(lines.slice(0, 1), sales, [returned]).saleInfo).toBeNull();
});

it('переоценка разделяет IMEI одной модели и проверяет пакет до отправки', async () => {
  const row = { productId: 'p', unitId: 'one', warehouseId: 'wh', isSerialized: true, price: 100 } as StockRow;
  const entry = { row, newPrice: 99.99 };
  const two = { row: { ...row, unitId: 'two' }, newPrice: 88.88 };
  expect(buildRepricePlan([entry, entry, two])).toHaveLength(2);
  expect(() => buildRepricePlan([entry, { row, newPrice: 89 }])).toThrow('разные цены');
  expect(() => buildRepricePlan([{ row, newPrice: NaN }])).toThrow();
  setFeatureFlag('enableTransactionalDocuments', true);
  const rpc = vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: 1, error: null } as never);
  await expect(batchRepriceStockItems([entry, two], staff)).rejects.toThrow('не подтвердил');
  expect(rpc).toHaveBeenCalledWith('icase3_reprice', { p_rows: buildRepricePlan([entry, two]) });
});

it('ошибка кассы при приёмке не запускает повтор без аванса', async () => {
  const from = vi.spyOn(supabase, 'from').mockImplementation((() => {
    const query = { insert: () => query, select: () => query, single: async () => ({ data: { id: 'customer' }, error: null }) };
    return query;
  }) as never);
  const rpc = vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: null, error: { message: 'Откройте кассовую смену' } } as never);
  await expect(createRepairOrder({ point, requestId, customerPhone: '', customerName: 'QA',
    device: 'QA', imei: '', kit: '', devicePass: '', appearance: '', problem: 'QA',
    estimate: 150, prepay: 50, uploadedPhotos: [] }, staff)).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(from).toHaveBeenCalledTimes(1);
});

it('приёмка с работой и фотографией, выдача с гарантией передают по одной команде', async () => {
  setFeatureFlag('enableTransactionalDocuments', true);
  const rpc = vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({ data: {
    id: requestId, customer_id: 'c', num: 'QA-1', created_at: '2027-01-02', paid: 25, photos: 1,
    works: [{ id: 1, price: 100, name: 'QA', qty: 1 }],
  }, error: null } as never).mockResolvedValueOnce({ data: requestId, error: null } as never);
  const repair = await createRepairOrder({ point, requestId, customerPhone: '', customerName: 'QA',
    device: 'QA', imei: '', kit: '', devicePass: '', appearance: '', problem: 'QA',
    estimate: 100, prepay: 25, workLines: [{ name: 'QA', price: 100 }],
    uploadedPhotos: [{ storagePath: 'intake/QA.jpg', previewUrl: 'blob:qa', id: 'qa' }] }, staff);
  expect(repair.paidAmount).toBe(25);
  expect(repair.services).toHaveLength(1);
  await completeRepairAction({ repairId: requestId, requestId: 'close', warrantyDays: 0,
    finalPrice: 100, payments: [{ method: 'cash', amount: 75 }] });
  expect(rpc.mock.calls.map(c => c[0])).toEqual(['icase3_intake', 'icase3_issue']);
  expect(rpc.mock.calls[1][1]).toMatchObject({ p_id: requestId, p_warranty: 0, p_request: 'close' });
});

it('при отказе выдачи с допродажей нет повторной записи через прежний API', async () => {
  setFeatureFlag('enableTransactionalDocuments', true);
  const rpc = vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: null, error: { code: '23514', message: 'Резерв изменился' } } as never);
  const line = { kind: 'product', name: 'QA', qty: 1, price: 100, discount: 0, productId: 'p', unitId: 'u', imei: '' };
  const input = { point, shiftId: 'sh', requestId, customerPhone: '', customerName: 'QA',
    items: [line, { ...line, productId: 'c', unitId: null }], total: 180, tradeIn: { enabled: false },
    payments: [{ method: 'cash', amount: 180 }], preorderCheckout: { preorderId: 'po', productId: 'p',
      unitId: 'u', customerId: 'cid', agreedPrice: 100, depositPaid: 20 } } as CreateSaleInput;
  await expect(createPosSale(input, staff)).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls[0][0]).toBe('icase3_checkout');
  expect(rpc.mock.calls[0][1]).toMatchObject({ p_request: requestId, p_shift: 'sh', p: {
    preorder: { id: 'po', index: 0, deposit: 20 }, p_items: [{ price: 100 }, { price: 100 }],
  } });
});

it('касса без пилотного режима проверяет актуальный предзаказ до создания клиента и записи продажи', async () => {
  setFeatureFlag('enableTransactionalDocuments', false);
  const input = { point, shiftId: 'sh', requestId, customerPhone: '', customerName: 'QA',
    items: [{ kind: 'product', name: 'QA', qty: 1, price: 100, discount: 0, productId: 'p', unitId: 'u', imei: '' }],
    total: 100, tradeIn: { enabled: false }, payments: [{ method: 'cash', amount: 100 }],
    preorderCheckout: { preorderId: 'po', productId: 'p', unitId: 'u', dbStatus: 'arrived',
      customerId: 'cid', agreedPrice: 100, depositPaid: 0 } } as CreateSaleInput;
  const live = { id: 'po', point_id: point.id, customer_id: 'cid', product_id: 'p', unit_id: 'u', price: 100 };
  const maybeSingle = vi.fn()
    .mockResolvedValueOnce({ data: null, error: { message: 'offline' } })
    .mockResolvedValueOnce({ data: { ...live, status: 'done' } })
    .mockResolvedValueOnce({ data: { ...live, status: 'arrived', price: 101 } })
    .mockResolvedValueOnce({ data: { ...live, status: 'arrived', unit_id: 'other' } });
  const from = vi.spyOn(supabase, 'from').mockImplementation((() => {
    const query = { select: () => query, eq: () => query, maybeSingle };
    return query;
  }) as never);
  const rpc = vi.spyOn(supabase, 'rpc');
  for (let i = 0; i < 4; i++) await expect(createPosSale(input, staff)).rejects.toThrow(/редзаказ/);
  expect(from.mock.calls.map(c => c[0])).toEqual(Array(4).fill('preorders'));
  expect(rpc).not.toHaveBeenCalled();
});
