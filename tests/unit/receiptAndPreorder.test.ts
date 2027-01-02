import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { PreorderRecord } from '../../src/api/types';
import { receiptPeriod } from '../../src/core/money/receiptPeriod';
import { encodePreorderNote, parsePreorderNote, preferredUnit } from '../../src/core/preorders/checkout';
import { usePreorderCheckout } from '../../src/hooks/usePreorderCheckout';

describe('Сводка и история чеков', () => {
  const receipt = { total: 99.99, tradeInAmount: 12.01, payments: [],
    status: 'done' as const, returnedAmountTotal: 0, paymentSummaryMode: 'cash' as const };

  it('суммирует в копейках, исключает возвращённый чек из среднего и не считает аванс оплатой дважды', () => {
    const totals = receiptPeriod([
      receipt,
      { ...receipt, status: 'partial', total: 100.02, returnedAmountTotal: 50,
        paymentSummaryMode: 'split', payments: [
          { method: 'card', amount: 40.01 }, { method: 'transfer', amount: 20.01 },
          { method: 'sbp', amount: 30 }, { method: 'prepaid', amount: 10 },
        ] },
      { ...receipt, status: 'returned', total: 5, returnedAmountTotal: 5, paymentSummaryMode: 'card' },
    ]);
    expect(totals).toEqual({ receiptsCount: 2, revenueTotal: 150.01, averageCheck: 75.01,
      cashSales: 99.99, cardSales: 45.01, sbpSales: 50.01, refundsTotal: 55, tradeInTotal: 36.03 });
  });

  it('возвращает нулевое среднее за пустой период и при полном возврате', () => {
    expect(receiptPeriod([])).toMatchObject({ receiptsCount: 0, averageCheck: 0, revenueTotal: 0 });
    expect(receiptPeriod([{ ...receipt, status: 'returned', returnedAmountTotal: 99.99 }]))
      .toMatchObject({ receiptsCount: 0, averageCheck: 0, revenueTotal: 0, refundsTotal: 99.99 });
  });
});

describe('Выдача предзаказа из сводки и списка заказов', () => {
  const first = { unitId: 'u1', productId: 'p1', imei: 'i1', serialNo: 's1' };
  const second = { unitId: 'u2', productId: 'p2', imei: 'i2', serialNo: 's2' };
  const order = { id: 'order', num: 'PO-1', dbStatus: 'arrived', customerPhoneDisplay: '—',
    customerPhone: '9000000000', customerId: 'c', depositPaid: 110.01, price: 250.5,
    rawNote: encodePreorderNote('Проверка', { color: 'Blue', depositMethod: 'card' }),
    productId: 'p', unitId: 'u2', availableUnits: [first, second] } as PreorderRecord;

  it('сохраняет исходную заметку, включая неизвестную разметку', () => {
    expect(parsePreorderNote(order.rawNote)).toEqual({
      cleanComment: 'Проверка', meta: { color: 'Blue', depositMethod: 'card' },
    });
    const text = 'Заказ <!--icase-po:broken-->';
    expect(parsePreorderNote(text)).toEqual({ cleanComment: text, meta: {} });
  });

  it('выбирает резерв, позволяет поменять экземпляр, сохраняет клиента, цену и способ аванса', () => {
    const submit = vi.fn();
    const { result } = renderHook(() => usePreorderCheckout(submit));
    act(() => result.current.issue(order));
    expect(result.current.selectedUnitIdForPos).toBe('u2');
    expect(submit).not.toHaveBeenCalled();
    act(() => result.current.setSelectedUnitIdForPos('u1'));
    act(() => result.current.confirm());
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      ...first, customerId: 'c', customerPhone: '9000000000', depositPaid: 110.01, agreedPrice: 250.5,
      noteMeta: { color: 'Blue', depositMethod: 'card' }, preorderId: 'order',
    }));
    expect(result.current.unitPickerOrder).toBeNull();
    act(() => result.current.confirm());
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('при отмене либо неизвестном номере не подставляет чужой экземпляр', () => {
    const submit = vi.fn();
    const { result } = renderHook(() => usePreorderCheckout(submit));
    act(() => result.current.issue(order));
    act(() => result.current.setSelectedUnitIdForPos('missing'));
    act(() => result.current.confirm());
    act(() => result.current.close());
    expect(submit).not.toHaveBeenCalled();
    expect(result.current.unitPickerOrder).toBeNull();
  });

  it('отправляет единственный экземпляр без окна выбора и поддерживает несерийный товар', () => {
    const submit = vi.fn();
    const { result } = renderHook(() => usePreorderCheckout(submit));
    act(() => result.current.issue({ ...order, availableUnits: order.availableUnits.slice(1) }));
    expect(submit.mock.calls[0][0].unitId).toBe('u2');
    const plain = { ...order, unitId: null, availableUnits: [] };
    expect(preferredUnit(plain)).toBeNull();
    act(() => result.current.issue(plain));
    expect(submit.mock.calls[1][0]).toMatchObject({ unitId: null, productId: 'p', depositPaid: 110.01 });
  });
});
