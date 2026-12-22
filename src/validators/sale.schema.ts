import { z } from 'zod';
import { cleanImeiDigits, extractPhone10, toKopeks } from '../utils/format';

export const PAYMENT_MODES = ['cash', 'card', 'sbp', 'split'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const CUSTOM_ITEM_KINDS = ['service', 'goods'] as const;
export type CustomItemKind = (typeof CUSTOM_ITEM_KINDS)[number];

export const CustomItemSchema = z.object({
  customKind: z.enum(CUSTOM_ITEM_KINDS).default('service'),
  name: z
    .string()
    .trim()
    .min(1, 'Укажите название услуги или товара')
    .max(160, 'Название слишком длинное (макс. 160 символов)'),
  price: z.coerce
    .number({ invalid_type_error: 'Укажите цену' })
    .gt(0, 'Цена должна быть больше 0 ₽'),
  qty: z.coerce
    .number({ invalid_type_error: 'Укажите количество' })
    .int('Количество должно быть целым числом')
    .min(1, 'Количество должно быть не меньше 1')
    .max(999, 'Максимальное количество за раз — 999'),
});

export type CustomItemFormValues = z.infer<typeof CustomItemSchema>;

export const SaleLineItemSchema = z
  .object({
    lineId: z.string().min(1),
    kind: z.enum(['product', 'service']),
    isCustom: z.boolean().optional().default(false),
    customKind: z.enum(CUSTOM_ITEM_KINDS).optional(),
    productId: z.string().nullable(),
    unitId: z.string().nullable(),
    name: z.string().trim().min(1, 'Укажите название позиции'),
    imei: z.string().default(''),
    serialNo: z.string().default(''),
    trackSerial: z.boolean().default(false),
    maxQty: z.number().int().min(1).default(9999),
    qty: z.coerce
      .number({ invalid_type_error: 'Укажите количество' })
      .int('Количество должно быть целым числом')
      .min(1, 'Количество должно быть не меньше 1'),
    price: z.coerce
      .number({ invalid_type_error: 'Укажите цену' })
      .gt(0, 'Цена позиции должна быть больше 0 ₽'),
    discount: z.coerce
      .number({ invalid_type_error: 'Некорректная скидка' })
      .min(0, 'Скидка не может быть отрицательной')
      .default(0),
  })
  .superRefine((item, ctx) => {
    const lineGrossKopeks = toKopeks(item.price) * item.qty;
    const lineDiscountKopeks = toKopeks(item.discount);

    if (lineDiscountKopeks > lineGrossKopeks) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discount'],
        message: 'Скидка не может превышать стоимость позиции',
      });
    }

    if (!item.isCustom && item.qty > item.maxQty) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['qty'],
        message: `Доступно на складе: ${item.maxQty} шт.`,
      });
    }

    const rawImei = item.imei.trim();
    if (!item.isCustom && rawImei) {
      const imeiDigits = cleanImeiDigits(rawImei);
      if (imeiDigits.length !== 15 || !/^\d{15}$/.test(rawImei)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['imei'],
          message: 'IMEI должен содержать ровно 15 цифр',
        });
      }
    }
  });

export type SaleLineItemForm = z.infer<typeof SaleLineItemSchema>;

export const TradeInFormSchema = z.object({
  enabled: z.boolean().default(false),
  device: z.string().default(''),
  imei: z.string().default(''),
  amount: z.coerce.number().min(0, 'Сумма зачёта не может быть отрицательной').default(0),
});

export const SaleFormSchema = z
  .object({
    items: z.array(SaleLineItemSchema).min(1, 'Добавьте хотя бы один товар или услугу в чек'),
    customerPhone: z.string().default(''),
    customerName: z.string().default(''),
    tradeIn: TradeInFormSchema,
    paymentMode: z.enum(PAYMENT_MODES),
    cashReceived: z.union([z.number(), z.string()]).optional().default(''),
    splitCash: z.coerce.number().min(0, 'Сумма не может быть отрицательной').default(0),
    splitCard: z.coerce.number().min(0, 'Сумма не может быть отрицательной').default(0),
    splitSbp: z.coerce.number().min(0, 'Сумма не может быть отрицательной').default(0),
  })
  .superRefine((data, ctx) => {
    const rawPhoneDigits = data.customerPhone.replace(/\D+/g, '');
    const hasUserPhoneDigits =
      rawPhoneDigits.length > 0 && !(rawPhoneDigits === '7' && data.customerPhone.trim().startsWith('+7'));
    if (hasUserPhoneDigits && extractPhone10(data.customerPhone).length !== 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customerPhone'],
        message: 'Введите полный номер телефона (+7 и 10 цифр)',
      });
    }

    const subtotalKopeks = data.items.reduce(
      (acc, it) => acc + toKopeks(it.price) * it.qty - toKopeks(it.discount),
      0,
    );

    const tiAmountKopeks = data.tradeIn.enabled ? toKopeks(data.tradeIn.amount) : 0;
    const tiDevice = data.tradeIn.enabled ? data.tradeIn.device.trim() : '';
    const tiImeiDigits = data.tradeIn.enabled ? cleanImeiDigits(data.tradeIn.imei) : '';
    const tiRawImei = data.tradeIn.enabled ? data.tradeIn.imei.trim() : '';

    if (data.tradeIn.enabled) {
      if ((tiAmountKopeks > 0 || tiRawImei.length > 0) && !tiDevice) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tradeIn', 'device'],
          message: 'Укажите модель сдаваемого устройства',
        });
      }
      if (tiDevice && tiAmountKopeks <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tradeIn', 'amount'],
          message: 'Укажите сумму оценки Trade-In больше 0 ₽',
        });
      }
      if (tiRawImei.length > 0 && tiImeiDigits.length !== 15) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tradeIn', 'imei'],
          message: 'IMEI устройства Trade-In должен состоять из 15 цифр',
        });
      }
      if (tiAmountKopeks > subtotalKopeks) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tradeIn', 'amount'],
          message: 'Сумма зачёта Trade-In не может превышать сумму чека',
        });
      }
    }

    const totalKopeks = Math.max(0, subtotalKopeks - tiAmountKopeks);

    if (data.paymentMode === 'split') {
      const splitSumKopeks =
        toKopeks(data.splitCash) + toKopeks(data.splitCard) + toKopeks(data.splitSbp);
      if (splitSumKopeks !== totalKopeks) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['splitCash'],
          message: 'Сумма частей сплит-оплаты должна точно совпадать с итогом чека',
        });
      }
    }

    if (data.paymentMode === 'cash' && totalKopeks > 0) {
      const rawCash = String(data.cashReceived ?? '').trim();
      if (rawCash !== '') {
        const receivedKopeks = toKopeks(rawCash);
        if (receivedKopeks < totalKopeks) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['cashReceived'],
            message: 'Полученная сумма меньше итога к оплате',
          });
        }
      }
    }
  });

export type SaleFormValues = z.infer<typeof SaleFormSchema>;

export function calculateReceiptTotals(
  values: Pick<
    SaleFormValues,
    'items' | 'tradeIn' | 'paymentMode' | 'cashReceived' | 'splitCash' | 'splitCard' | 'splitSbp'
  >,
) {
  const grossKopeks = values.items.reduce(
    (sum, item) => sum + toKopeks(item.price) * (Number(item.qty) || 0),
    0,
  );
  const lineDiscountKopeks = values.items.reduce((sum, item) => sum + toKopeks(item.discount), 0);
  const subtotalKopeks = Math.max(0, grossKopeks - lineDiscountKopeks);
  const tradeInKopeks = values.tradeIn.enabled ? Math.max(0, toKopeks(values.tradeIn.amount)) : 0;
  const totalKopeks = Math.max(0, subtotalKopeks - tradeInKopeks);

  const splitSumKopeks =
    toKopeks(values.splitCash) + toKopeks(values.splitCard) + toKopeks(values.splitSbp);
  const splitDiffKopeks = totalKopeks - splitSumKopeks;

  const cashReceivedStr = String(values.cashReceived ?? '').trim();
  const cashReceivedKopeks = cashReceivedStr === '' ? totalKopeks : toKopeks(cashReceivedStr);
  const changeKopeks =
    values.paymentMode === 'cash' && cashReceivedStr !== ''
      ? Math.max(0, cashReceivedKopeks - totalKopeks)
      : 0;

  return {
    grossKopeks,
    lineDiscountKopeks,
    subtotalKopeks,
    tradeInKopeks,
    totalKopeks,
    splitSumKopeks,
    splitDiffKopeks,
    isSplitBalanced: splitDiffKopeks === 0,
    cashReceivedKopeks,
    changeKopeks,
  };
}
