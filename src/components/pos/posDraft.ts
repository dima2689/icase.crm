import { type CustomFieldValuesMap } from '../../core/config';
import type { PendingPreorderCheckoutContext } from '../../api/types';
import { generateUuid } from '../../utils/format';
import { type SaleFormValues, type SaleLineItemForm } from '../../validators/sale.schema';
import { type PosQuickReceivedCartPayload } from './PosQuickReceiveModal';

export interface PosPersistedCartDraftV1 {
  operationId?: string;
  customFields?: CustomFieldValuesMap;
  storeId: string | null;
  formValues: SaleFormValues;
  activePreorderCheckout: PendingPreorderCheckoutContext | null;
}

export const INITIAL_FORM_VALUES: SaleFormValues = {
  items: [],
  customerPhone: '',
  customerName: '',
  tradeIn: {
    enabled: false,
    device: '',
    imei: '',
    amount: 0,
  },
  prepaidDeposit: 0,
  paymentMode: 'cash',
  cashReceived: '',
  splitCash: 0,
  splitCard: 0,
  splitSbp: 0,
};

export function sanitizeHydratedPosFormValues(
  raw: Partial<SaleFormValues> | null | undefined,
  allowCost = false,
): SaleFormValues {
  if (!raw || typeof raw !== 'object') return INITIAL_FORM_VALUES;
  const rawTrade = raw.tradeIn && typeof raw.tradeIn === 'object' ? raw.tradeIn : null;
  return {
    items: Array.isArray(raw.items)
      ? raw.items.map((it) => ({
          ...it,
          cost: allowCost ? (it.cost ?? null) : null,
        }))
      : [],
    customerPhone: typeof raw.customerPhone === 'string' ? raw.customerPhone : '',
    customerName: typeof raw.customerName === 'string' ? raw.customerName : '',
    tradeIn: {
      enabled: Boolean(rawTrade?.enabled),
      device: typeof rawTrade?.device === 'string' ? rawTrade.device : '',
      imei: typeof rawTrade?.imei === 'string' ? rawTrade.imei : '',
      amount: typeof rawTrade?.amount === 'number' && Number.isFinite(rawTrade.amount) ? rawTrade.amount : 0,
      alreadyReceivedToStock: Boolean(rawTrade?.alreadyReceivedToStock),
    },
    prepaidDeposit:
      typeof raw.prepaidDeposit === 'number' && Number.isFinite(raw.prepaidDeposit)
        ? raw.prepaidDeposit
        : 0,
    paymentMode:
      raw.paymentMode === 'cash' ||
      raw.paymentMode === 'card' ||
      raw.paymentMode === 'sbp' ||
      raw.paymentMode === 'split'
        ? raw.paymentMode
        : 'cash',
    cashReceived:
      typeof raw.cashReceived === 'string' || typeof raw.cashReceived === 'number'
        ? raw.cashReceived
        : '',
    splitCash: typeof raw.splitCash === 'number' && Number.isFinite(raw.splitCash) ? raw.splitCash : 0,
    splitCard: typeof raw.splitCard === 'number' && Number.isFinite(raw.splitCard) ? raw.splitCard : 0,
    splitSbp: typeof raw.splitSbp === 'number' && Number.isFinite(raw.splitSbp) ? raw.splitSbp : 0,
  };
}

export function buildSaleLineFromQuickReceived(
  payload: PosQuickReceivedCartPayload,
  canViewCostPrice: boolean,
): SaleLineItemForm {
  if (payload.unit) {
    const rawImei = /^\d{15}$/.test(payload.unit.imei) ? payload.unit.imei : '';
    const unitPrice =
      payload.unit.price != null && payload.unit.price > 0
        ? payload.unit.price
        : payload.retailPrice;
    return {
      lineId: generateUuid(),
      kind: 'product',
      isCustom: false,
      productId: payload.productId,
      unitId: payload.unit.id,
      name: payload.catalogItem.name,
      imei: rawImei,
      serialNo: !rawImei ? payload.unit.serialNo || payload.unit.imei : '',
      trackSerial: true,
      maxQty: 1,
      qty: 1,
      basePrice: unitPrice,
      price: unitPrice,
      discount: 0,
      discountMode: 'rub',
      discountInput: 0,
      comment: '',
      cost: canViewCostPrice ? (payload.unit.cost ?? payload.cost ?? null) : null,
    };
  }

  const basePriceVal =
    payload.catalogItem.price > 0 ? payload.catalogItem.price : payload.retailPrice;
  return {
    lineId: generateUuid(),
    kind: 'product',
    isCustom: false,
    productId: payload.productId,
    unitId: null,
    name: payload.catalogItem.name,
    imei: '',
    serialNo: '',
    trackSerial: false,
    maxQty: Math.max(payload.qty, payload.catalogItem.availableQty),
    qty: payload.qty,
    basePrice: basePriceVal,
    price: payload.retailPrice,
    discount: 0,
    discountMode: 'rub',
    discountInput: 0,
    comment: '',
    cost: canViewCostPrice ? (payload.cost ?? payload.catalogItem.cost ?? null) : null,
  };
}
