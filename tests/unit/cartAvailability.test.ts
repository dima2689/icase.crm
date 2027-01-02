import { describe, expect, it } from 'vitest';
import type { CatalogItem, StorePoint } from '../../src/api/types';
import type { SaleLineItemForm } from '../../src/validators/sale.schema';
import { catalogAvailability, indexCart, preorderFromCatalog } from '../../src/core/pos/cartAvailability';
import { buildSaleInput } from '../../src/core/pos/saleInput';
import { INITIAL_FORM_VALUES, sanitizeHydratedPosFormValues } from '../../src/components/pos/posDraft';

const line = {
  lineId: 'line', kind: 'product', name: 'QA', productId: 'p', unitId: 'a', qty: 1, basePrice: 100.01,
  price: 100.01, discount: 0, imei: '012345678901234', serialNo: '', trackSerial: true, cost: 44,
} as SaleLineItemForm;
const phone = { kind: 'product', name: 'QA', productId: 'p', price: 100.01, availableQty: 3,
  units: [{ id: 'a', batteryHealth: 91, condition: 'QA condition' }, { id: 'b' }],
} as CatalogItem;

describe('Остаток для поиска, сканера и карточки товара', () => {
  it('считает экземпляры по идентификатору и сохраняет ведущий ноль IMEI', () => {
    const cart = indexCart([line]);
    expect(catalogAvailability(phone, cart)).toEqual({ remaining: 1, inCartQty: 1 });
    expect(cart.existingCartSerials).toEqual([{ lineId: 'line', code: '012345678901234', itemName: 'QA' }]);
    expect(catalogAvailability(phone, indexCart([line, { ...line, unitId: 'b' }])).remaining).toBe(0);
  });

  it('группирует услуги по названию и исключает произвольные товары из складского остатка', () => {
    const cart = indexCart([{ ...line, unitId: null, qty: 2 },
      { ...line, isCustom: true, unitId: null }, { ...line, kind: 'service', unitId: null, name: ' QA ' }]);
    expect(catalogAvailability({ ...phone, units: [] }, cart)).toEqual({ remaining: 1, inCartQty: 2 });
    expect(catalogAvailability({ ...phone, units: [], kind: 'service' }, cart).inCartQty).toBe(1);
    expect(preorderFromCatalog({ ...phone, price: 0 }).price).toBeUndefined();
  });

  it('при восстановлении скрывает себестоимость от продавца, не изменяя исходный чек', () => {
    const raw = { ...INITIAL_FORM_VALUES, items: [line], prepaidDeposit: 50 };
    const restored = sanitizeHydratedPosFormValues(raw, false);
    expect(restored.items[0].cost).toBeNull();
    expect(restored.prepaidDeposit).toBe(50);
    expect(sanitizeHydratedPosFormValues(raw, true).items[0].cost).toBe(44);
  });

  it('переносит данные конкретного экземпляра и согласует аванс, чек и платежи до копейки', () => {
    const { input, computed } = buildSaleInput({
      ...INITIAL_FORM_VALUES, items: [line], paymentMode: 'split', splitCash: 20, splitCard: 30.01, prepaidDeposit: 50,
    }, { requestId: 'request', point: { id: 'shop' } as StorePoint, shiftId: 'shift', requireShift: true },
    [phone], comment => comment + 'QA');
    expect(computed.totalKopeks).toBe(5001);
    expect(input.total).toBe(50.01);
    expect(input.payments).toEqual([{ method: 'cash', amount: 20 }, { method: 'card', amount: 30.01 }]);
    expect(input.items[0]).toMatchObject({ unitId: 'a', batteryHealth: 91, condition: 'QA condition', comment: 'QA' });
    expect(input).toMatchObject({ requestId: 'request', shiftId: 'shift' });
  });
});
