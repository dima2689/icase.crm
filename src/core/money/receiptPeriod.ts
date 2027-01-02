import type { ReceiptRecord } from '../../api/types';
import { fromKopeks, toKopeks } from '../format';

type PeriodReceipt = Pick<ReceiptRecord, 'total' | 'returnedAmountTotal' | 'status'
  | 'tradeInAmount' | 'payments' | 'paymentSummaryMode'>;

// A report by receipt includes that receipt's returns, even from a later shift.
// A report by movement date uses shiftLedger instead.
export function receiptPeriod(receipts: readonly PeriodReceipt[]) {
  let revenue = 0, refunds = 0, count = 0, tradeIn = 0;
  let cash = 0, card = 0, sbp = 0;
  const addPayment = (method: string, amount: number) => {
    if (method === 'cash') cash += amount;
    else if (method === 'card') card += amount;
    else if (method === 'sbp' || method === 'transfer') sbp += amount;
  };
  for (const receipt of receipts) {
    const total = toKopeks(receipt.total);
    const returned = toKopeks(receipt.returnedAmountTotal);
    revenue += Math.max(0, total - returned);
    refunds += returned;
    tradeIn += toKopeks(receipt.tradeInAmount);
    if (receipt.status !== 'returned') count++;
    if (receipt.payments?.length) {
      for (const p of receipt.payments) addPayment(p.method, toKopeks(p.amount));
    } else {
      addPayment(receipt.paymentSummaryMode, total);
    }
  }
  return {
    receiptsCount: count,
    revenueTotal: fromKopeks(revenue),
    averageCheck: fromKopeks(count ? Math.round(revenue / count) : 0),
    cashSales: fromKopeks(cash),
    cardSales: fromKopeks(card),
    sbpSales: fromKopeks(sbp),
    refundsTotal: fromKopeks(refunds),
    tradeInTotal: fromKopeks(tradeIn),
  };
}
