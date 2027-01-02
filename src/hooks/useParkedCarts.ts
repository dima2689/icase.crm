import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PendingPreorderCheckoutContext } from '../api/types';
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
  /** Зачтённая предоплата по предзаказу (₽) */
  prepaidDeposit?: number;
  /** Привязанный контекст выдачи предзаказа */
  preorderCheckout?: PendingPreorderCheckoutContext | null;
  /** Общая сумма скидок и уценки по чеку (₽) */
  discount: number;
  /** Итого к оплате с учётом скидок, предоплаты и Trade-In (₽) */
  totalSum: number;
  payment?: ParkedCartPaymentSnapshot;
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

function writeAllParkedCarts(records: ParkedCartRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PARKED_CARTS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Защита от переполнения квоты localStorage
  }
}

function buildParkedRecord(
  locationId: string,
  values: SaleFormValues,
  seq: number,
  preorderCheckout?: PendingPreorderCheckoutContext | null,
): ParkedCartRecord {
  const computed = calculateReceiptTotals(values);
  const cleanName = values.customerName.trim();
  const cleanPhone = values.customerPhone.trim();
  const poLabel = preorderCheckout ? `ПЗ №${preorderCheckout.preorderNum}` : '';
  const baseLabel =
    cleanName || (cleanPhone.replace(/\D+/g, '').length >= 10 ? cleanPhone : `Чек #${seq}`);
  const label = poLabel && !baseLabel.includes(poLabel) ? `${baseLabel} (${poLabel})` : baseLabel;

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
    prepaidDeposit: Math.max(0, Number(values.prepaidDeposit) || 0),
    preorderCheckout: preorderCheckout ? { ...preorderCheckout } : null,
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
    prepaidDeposit: Math.max(0, Number(cart.prepaidDeposit) || 0),
    paymentMode: cart.payment?.paymentMode ?? 'cash',
    cashReceived: cart.payment?.cashReceived ?? '',
    splitCash: cart.payment?.splitCash ?? 0,
    splitCard: cart.payment?.splitCard ?? 0,
    splitSbp: cart.payment?.splitSbp ?? 0,
  };
}

export function useParkedCarts(locationId: string | null) {
  const [allCarts, setAllCarts] = useState<ParkedCartRecord[]>(() => readAllParkedCarts());

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === PARKED_CARTS_STORAGE_KEY || event.key === null) {
        setAllCarts(readAllParkedCarts());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const parkedCarts = useMemo(() => {
    if (!locationId) return [];
    return allCarts.filter((c) => c.locationId === locationId);
  }, [allCarts, locationId]);

  const parkCart = useCallback(
    (
      values: SaleFormValues,
      preorderCheckout?: PendingPreorderCheckoutContext | null,
    ): ParkedCartRecord | null => {
      if (!locationId || values.items.length === 0) return null;

      const snapshot = readAllParkedCarts();
      const locationCarts = snapshot.filter((c) => c.locationId === locationId);
      const maxSeq = locationCarts.reduce((max, c) => Math.max(max, Number(c.seq) || 0), 0);
      const record = buildParkedRecord(locationId, values, maxSeq + 1, preorderCheckout);
      const next = [...snapshot, record];

      writeAllParkedCarts(next);
      setAllCarts(next);
      return record;
    },
    [locationId],
  );

  /**
   * Восстанавливает выбранный отложенный чек.
   * Если в текущей корзине уже есть позиции (currentValues.items.length > 0),
   * атомарно паркует текущий чек (вместе с привязанным предзаказом и предоплатой) в localStorage.
   */
  const restoreParkedCart = useCallback(
    (
      cartId: string,
      currentValues?: SaleFormValues | null,
      currentPreorderCheckout?: PendingPreorderCheckoutContext | null,
    ): { restored: ParkedCartRecord | null; autoParked: ParkedCartRecord | null } => {
      if (!locationId) return { restored: null, autoParked: null };

      const snapshot = readAllParkedCarts();
      const target = snapshot.find((c) => c.id === cartId && c.locationId === locationId) ?? null;
      if (!target) return { restored: null, autoParked: null };

      let autoParked: ParkedCartRecord | null = null;
      const withoutTarget = snapshot.filter((c) => c.id !== cartId);

      if (currentValues && currentValues.items.length > 0) {
        const locationCarts = snapshot.filter((c) => c.locationId === locationId);
        const maxSeq = locationCarts.reduce((max, c) => Math.max(max, Number(c.seq) || 0), 0);
        autoParked = buildParkedRecord(
          locationId,
          currentValues,
          maxSeq + 1,
          currentPreorderCheckout,
        );
        withoutTarget.push(autoParked);
      }

      writeAllParkedCarts(withoutTarget);
      setAllCarts(withoutTarget);

      return { restored: target, autoParked };
    },
    [locationId],
  );

  const removeParkedCart = useCallback((cartId: string): void => {
    const snapshot = readAllParkedCarts();
    const next = snapshot.filter((c) => c.id !== cartId);
    writeAllParkedCarts(next);
    setAllCarts(next);
  }, []);

  return {
    parkedCarts,
    parkCart,
    restoreParkedCart,
    removeParkedCart,
  };
}
