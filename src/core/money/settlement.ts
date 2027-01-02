import type { SalePaymentPayload } from '../../api/types';
import { fromKopeks, toKopeks } from '../format';

interface PaymentForm {
  paymentMode: 'cash' | 'card' | 'sbp' | 'split';
  splitCash: number;
  splitCard: number;
  splitSbp: number;
}

export function splitAmountKopeks(values: PaymentForm) {
  return toKopeks(values.splitCash) + toKopeks(values.splitCard) + toKopeks(values.splitSbp);
}

export function repairBalance(finalPrice: number, alreadyPaid: number) {
  const finalKopeks = Math.max(0, toKopeks(finalPrice));
  const netDueKopeks = finalKopeks - toKopeks(alreadyPaid);
  return {
    finalKopeks, netDueKopeks,
    dueKopeks: Math.max(0, netDueKopeks),
    refundKopeks: Math.max(0, -netDueKopeks),
  };
}

// Call after validation. A negative balance is a single-method refund, zero is already settled.
export function settlementPayments(values: PaymentForm, balanceKopeks: number): SalePaymentPayload[] {
  if (balanceKopeks === 0) return [];
  if (values.paymentMode !== 'split') {
    return [{ method: values.paymentMode, amount: fromKopeks(balanceKopeks) }];
  }
  if (balanceKopeks < 0 || splitAmountKopeks(values) !== balanceKopeks) {
    throw new Error('Проверьте распределение оплаты по способам.');
  }
  const lines: SalePaymentPayload[] = [
    { method: 'cash', amount: fromKopeks(toKopeks(values.splitCash)) },
    { method: 'card', amount: fromKopeks(toKopeks(values.splitCard)) },
    { method: 'sbp', amount: fromKopeks(toKopeks(values.splitSbp)) },
  ];
  if (lines.some(line => line.amount < 0)) throw new Error('Проверьте суммы оплаты.');
  return lines.filter(line => line.amount > 0);
}
