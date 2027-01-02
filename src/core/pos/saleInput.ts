import type { CatalogItem, CreateSaleInput } from '../../api/types';
import { calculateReceiptTotals, type SaleFormValues } from '../../validators/sale.schema';
import { fromKopeks, toKopeks } from '../format';
import { settlementPayments } from '../money/settlement';

type SaleContext = Pick<CreateSaleInput, 'requestId' | 'point' | 'shiftId' | 'requireShift' | 'preorderCheckout'>;

// Keep the exact same totals for the API, receipt and discount notifications.
export function buildSaleInput(
  values: SaleFormValues, context: SaleContext, catalogSource: readonly CatalogItem[],
  firstLineComment?: (text: string) => string,
) {
  const computed = calculateReceiptTotals(values);
  const input: CreateSaleInput = {
    ...context,
    customerPhone: values.customerPhone,
    customerName: values.customerName,
    items: values.items.map((it, lineIdx) => {
      const catItem = !it.isCustom && it.productId
        ? catalogSource.find((c) => c.productId === it.productId)
        : undefined;
      const catUnit = it.unitId
        ? catItem?.units.find((u) => u.id === it.unitId)
        : undefined;
      return {
        kind: it.kind,
        isCustom: Boolean(it.isCustom),
        customKind: it.customKind,
        productId: it.isCustom ? null : it.productId,
        unitId: it.isCustom ? null : it.unitId,
        name: it.name,
        imei: it.imei || it.serialNo,
        qty: it.qty,
        basePrice:
          it.basePrice != null
            ? fromKopeks(toKopeks(it.basePrice))
            : fromKopeks(toKopeks(it.price)),
        price: fromKopeks(toKopeks(it.price)),
        discount: fromKopeks(toKopeks(it.discount)),
        discountMode: it.discountMode,
        discountInput: it.discountInput,
        comment: lineIdx === 0 && firstLineComment
          ? firstLineComment((it.comment ?? '').trim())
          : (it.comment ?? '').trim(),
        condition:
          catUnit?.condition ||
          catItem?.rawCondition ||
          (catItem?.conditionLabel && catItem.conditionLabel !== 'Услуга'
            ? catItem.conditionLabel
            : undefined),
        batteryHealth: catUnit?.batteryHealth ?? catItem?.batteryHealth ?? null,
      };
    }),
    payments: settlementPayments(values, computed.totalKopeks),
    tradeIn: {
      enabled: values.tradeIn.enabled,
      device: values.tradeIn.device,
      imei: values.tradeIn.imei,
      amount: fromKopeks(computed.tradeInKopeks),
      alreadyReceivedToStock: Boolean(values.tradeIn.alreadyReceivedToStock),
    },
    total: fromKopeks(computed.totalKopeks),
    subtotal: fromKopeks(computed.subtotalKopeks),
    lineDiscountTotal: fromKopeks(computed.lineDiscountKopeks),
    cashReceived:
      values.paymentMode === 'cash' && String(values.cashReceived ?? '').trim() !== ''
        ? fromKopeks(computed.cashReceivedKopeks)
        : null,
    changeAmount: fromKopeks(computed.changeKopeks),
  };
  return { computed, input };
}
