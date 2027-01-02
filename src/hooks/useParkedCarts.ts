import type { PendingPreorderCheckoutContext } from '../api/types';
import type { CustomFieldValuesMap } from '../core/config/moduleConfig';
import { useWorkspace } from '../core/workspace/Workspace';
import { useMemo, useRef, useState } from 'react';
import { fromKopeks, generateUuid } from '../utils/format';
import {
  calculateReceiptTotals,
  type PaymentMode,
  type SaleFormValues,
  type SaleLineItemForm,
} from '../validators/sale.schema';

export const PARKED_CARTS_STORAGE_KEY = 'pos_parked_carts';

export interface ParkedCartClient {
  name: string;
  phone: string;
}

export interface ParkedCartPaymentSnapshot {
  paymentMode: PaymentMode;
  cashReceived: string | number;
  splitCash: number;
  splitCard: number;
  splitSbp: number;
}

export interface ParkedCartRecord {
  id: string;
  locationId: string;
  seq: number;
  createdAt: string;
  label: string;
  items: SaleLineItemForm[];
  client: ParkedCartClient;
  tradeIn: SaleFormValues['tradeIn'];
  /** Общая сумма скидок и уценки по чеку (₽) */
  discount: number;
  /** Итого к оплате с учётом скидок и Trade-In (₽) */
  totalSum: number;
  payment?: ParkedCartPaymentSnapshot;
  preorder?: PendingPreorderCheckoutContext | null;
  operationId?: string;
  customFields?: CustomFieldValuesMap;
}

function isValidParkedCartRecord(raw: unknown): raw is ParkedCartRecord {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.locationId === 'string' &&
    typeof obj.createdAt === 'string' &&
    typeof obj.label === 'string' &&
    Array.isArray(obj.items) &&
    obj.items.length > 0 &&
    typeof obj.totalSum === 'number'
  );
}

function readAllParkedCarts(): ParkedCartRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PARKED_CARTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidParkedCartRecord);
  } catch {
    return [];
  }
}

function writeAllParkedCarts(records: ParkedCartRecord[]): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(PARKED_CARTS_STORAGE_KEY, JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

function buildParkedRecord(locationId: string, values: SaleFormValues, seq: number): ParkedCartRecord {
  const computed = calculateReceiptTotals(values);
  const cleanName = values.customerName.trim();
  const cleanPhone = values.customerPhone.trim();
  const label =
    cleanName || (cleanPhone.replace(/\D+/g, '').length >= 10 ? cleanPhone : `Чек #${seq}`);

  return {
    id: generateUuid(),
    locationId,
    seq,
    createdAt: new Date().toISOString(),
    label,
    items: values.items.map((item) => ({ ...item })),
    client: {
      name: cleanName,
      phone: values.customerPhone,
    },
    tradeIn: { ...values.tradeIn },
    discount: fromKopeks(computed.totalMarkdownKopeks),
    totalSum: fromKopeks(computed.totalKopeks),
    payment: {
      paymentMode: values.paymentMode,
      cashReceived: values.cashReceived ?? '',
      splitCash: Number(values.splitCash) || 0,
      splitCard: Number(values.splitCard) || 0,
      splitSbp: Number(values.splitSbp) || 0,
    },
  };
}

export function parkedCartToFormValues(cart: ParkedCartRecord): SaleFormValues {
  return {
    items: cart.items.map((item) => ({ ...item })),
    customerName: cart.client?.name ?? '',
    customerPhone: cart.client?.phone ?? '',
    tradeIn: cart.tradeIn
      ? { ...cart.tradeIn }
      : {
          enabled: false,
          device: '',
          imei: '',
          amount: 0,
        },
    prepaidDeposit: cart.preorder?.preorderId ? cart.preorder.depositPaid : 0,
    paymentMode: cart.payment?.paymentMode ?? 'cash',
    cashReceived: cart.payment?.cashReceived ?? '',
    splitCash: cart.payment?.splitCash ?? 0,
    splitCard: cart.payment?.splitCard ?? 0,
    splitSbp: cart.payment?.splitSbp ?? 0,
  };
}

interface CartContext {
  preorder: PendingPreorderCheckoutContext | null;
  operationId: string;
  customFields: CustomFieldValuesMap;
}

export function useParkedCarts(locationId: string | null) {
  const book = useWorkspace()?.drafts;
  const [allCarts, setAllCarts] = useState<ParkedCartRecord[]>(() => {
    if (!book) return readAllParkedCarts();
    const records = book.read<unknown>('parked');
    return Array.isArray(records) ? records.filter(isValidParkedCartRecord) : [];
  });
  const busy = useRef(false);
  const parkedCarts = useMemo(() => allCarts.filter(c => c.locationId === locationId), [allCarts, locationId]);
  const store = async (records: ParkedCartRecord[], cart?: unknown) => {
    if (busy.current) return false;
    busy.current = true;
    try {
      const ok = book ? await book.exchange(cart === undefined
        ? { parked: records } : { parked: records, cart }) : writeAllParkedCarts(records);
      if (ok) setAllCarts(records);
      return ok;
    } finally { busy.current = false; }
  };
  const makeCart = (values: SaleFormValues, context: CartContext): ParkedCartRecord => {
    const seq = parkedCarts.reduce((max, cart) => Math.max(max, Number(cart.seq) || 0), 0) + 1;
    return { ...buildParkedRecord(locationId!, values, seq), ...context };
  };
  const parkCart = async (values: SaleFormValues, context: CartContext) => {
    if (!locationId || !values.items.length) return null;
    const record = makeCart(values, context);
    return await store([...allCarts, record], null) ? record : null;
  };
  const restoreParkedCart = async (id: string, values: SaleFormValues | null, context: CartContext) => {
    const empty = { restored: null, autoParked: null };
    const target = parkedCarts.find(c => c.id === id);
    if (!locationId || !target) return empty;
    const autoParked = values?.items.length ? makeCart(values, context) : null;
    const next = allCarts.filter(c => c.id !== target.id);
    if (autoParked) next.push(autoParked);
    const ok = await store(next, {
      storeId: locationId,
      formValues: parkedCartToFormValues(target),
      activePreorderCheckout: target.preorder ?? null,
      operationId: target.operationId,
      customFields: target.customFields ?? {},
    });
    return ok ? { restored: target, autoParked } : empty;
  };
  const removeParkedCart = async (id: string) => {
    if (parkedCarts.some(c => c.id === id)) await store(allCarts.filter(c => c.id !== id));
  };
  return { parkedCarts, parkCart, restoreParkedCart, removeParkedCart };
}
