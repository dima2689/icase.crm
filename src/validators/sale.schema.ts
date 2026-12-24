import { z } from 'zod';
import { cleanImeiDigits, extractPhone10, fromKopeks, toKopeks } from '../utils/format';

export const PAYMENT_MODES = ['cash', 'card', 'sbp', 'split'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const CUSTOM_ITEM_KINDS = ['service', 'goods'] as const;
export type CustomItemKind = (typeof CUSTOM_ITEM_KINDS)[number];

export const DISCOUNT_MODES = ['rub', 'percent'] as const;
export type DiscountMode = (typeof DISCOUNT_MODES)[number];

export const CustomItemSchema = z.object({
  customKind: z.enum(CUSTOM_ITEM_KINDS).default('service'),
  name: z
    .string()
    .trim()
    .min(1, 'Укажите название услуги или товара')
    .max(160, 'Название слишком длинное (макс. 160 символов)'),
  price: z.coerce
    .number({ invalid_type_error: 'Укажите цену' })
    .min(0, 'Цена не может быть отрицательной'),
  qty: z.coerce
    .number({ invalid_type_error: 'Укажите количество' })
    .int('Количество должно быть целым числом')
    .min(1, 'Количество должно быть не меньше 1')
    .max(999, 'Максимальное количество за раз — 999'),
  trackSerial: z.boolean().optional().default(false),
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
    name: z
      .string()
      .trim()
      .min(1, 'Укажите название позиции')
      .max(160, 'Название слишком длинное (макс. 160 символов)'),
    imei: z.string().default(''),
    serialNo: z.string().default(''),
    trackSerial: z.boolean().default(false),
    maxQty: z.number().int().min(1).default(9999),
    qty: z.coerce
      .number({ invalid_type_error: 'Укажите количество' })
      .int('Количество должно быть целым числом')
      .min(1, 'Количество должно быть не меньше 1'),
    basePrice: z.coerce.number().min(0).optional(),
    price: z.coerce
      .number({ invalid_type_error: 'Укажите цену' })
      .min(0, 'Цена позиции не может быть отрицательной'),
    discount: z.coerce
      .number({ invalid_type_error: 'Некорректная скидка' })
      .min(0, 'Скидка не может быть отрицательной')
      .default(0),
    discountMode: z.enum(DISCOUNT_MODES).optional().default('rub'),
    discountInput: z.coerce.number().min(0).optional().default(0),
    comment: z
      .string()
      .max(240, 'Комментарий слишком длинный (макс. 240 символов)')
      .optional()
      .default(''),
    cost: z.number().nullable().optional(),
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

    if (item.trackSerial && item.qty !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['qty'],
        message: 'Устройство с серийным учётом продаётся по 1 шт.',
      });
    }

    if (item.trackSerial && !item.imei.trim() && !item.serialNo.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['serialNo'],
        message: `Укажите IMEI или серийный номер для серийного товара «${item.name}»`,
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

export const EditCartItemSchema = z
  .object({
    isCustom: z.boolean(),
    trackSerial: z.boolean(),
    maxQty: z.number().int().min(1),
    name: z
      .string()
      .trim()
      .min(1, 'Укажите название позиции')
      .max(160, 'Название слишком длинное (макс. 160 символов)'),
    price: z.coerce
      .number({ invalid_type_error: 'Укажите цену' })
      .min(0, 'Цена не может быть отрицательной'),
    discountMode: z.enum(DISCOUNT_MODES),
    discountValue: z.coerce
      .number({ invalid_type_error: 'Укажите скидку' })
      .min(0, 'Скидка не может быть отрицательной'),
    qty: z.coerce
      .number({ invalid_type_error: 'Укажите количество' })
      .int('Количество должно быть целым числом')
      .min(1, 'Количество должно быть не меньше 1'),
    unitId: z.string().nullable(),
    comment: z
      .string()
      .max(240, 'Комментарий слишком длинный (макс. 240 символов)')
      .default(''),
  })
  .superRefine((data, ctx) => {
    if (data.trackSerial && data.qty !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['qty'],
        message: 'Штучный учёт по IMEI / S/N допускает только 1 шт.',
      });
    } else if (!data.isCustom && data.qty > data.maxQty) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['qty'],
        message: `На складе точки доступно максимум ${data.maxQty} шт.`,
      });
    }

    const grossKopeks = toKopeks(data.price) * data.qty;

    if (data.discountMode === 'percent') {
      if (data.discountValue > 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['discountValue'],
          message: 'Процент скидки не может превышать 100%',
        });
      }
    } else {
      const discKopeks = toKopeks(data.discountValue);
      if (discKopeks > grossKopeks) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['discountValue'],
          message: 'Сумма скидки не может превышать стоимость позиции',
        });
      }
    }
  });

export type EditCartItemFormValues = z.infer<typeof EditCartItemSchema>;

export function computeDiscountRubles(
  price: number,
  qty: number,
  discountMode: DiscountMode,
  discountValue: number,
): number {
  const safeQty = Math.max(1, Math.trunc(Number(qty) || 1));
  const grossKopeks = Math.max(0, toKopeks(price) * safeQty);
  const safeVal = Math.max(0, Number(discountValue) || 0);

  if (discountMode === 'percent') {
    const clampedPct = Math.min(100, safeVal);
    const discKopeks = Math.min(grossKopeks, Math.round((grossKopeks * clampedPct) / 100));
    return fromKopeks(discKopeks);
  }

  return fromKopeks(Math.min(grossKopeks, toKopeks(safeVal)));
}

export const TradeInFormSchema = z.object({
  enabled: z.boolean().default(false),
  device: z.string().default(''),
  imei: z.string().default(''),
  amount: z.coerce.number().min(0, 'Сумма зачёта не может быть отрицательной').default(0),
  alreadyReceivedToStock: z.boolean().optional(),
});

export const SaleFormSchema = z
  .object({
    items: z.array(SaleLineItemSchema).min(1, 'Добавьте хотя бы один товар или услугу в чек'),
    customerPhone: z.string().default(''),
    customerName: z.string().default(''),
    tradeIn: TradeInFormSchema,
    prepaidDeposit: z.coerce.number().min(0).default(0),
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
      const isAlphaSerial = /[A-Za-z]/.test(tiRawImei);
      if (tiRawImei.length > 0) {
        if (isAlphaSerial) {
          if (tiRawImei.replace(/\s+/g, '').length < 6) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['tradeIn', 'imei'],
              message: 'Серийный номер (S/N) устройства Trade-In должен содержать от 6 символов',
            });
          }
        } else if (tiImeiDigits.length !== 15) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['tradeIn', 'imei'],
            message: 'IMEI устройства Trade-In должен состоять из 15 цифр',
          });
        }
      }
    }

    const prepaidKopeks = Math.max(0, toKopeks(data.prepaidDeposit ?? 0));
    const totalKopeks = Math.max(0, subtotalKopeks - tiAmountKopeks - prepaidKopeks);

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
  > & { prepaidDeposit?: number },
) {
  const baseGrossKopeks = values.items.reduce((sum, item) => {
    const base = item.basePrice != null ? item.basePrice : item.price;
    return sum + toKopeks(base) * (Number(item.qty) || 0);
  }, 0);
  const grossKopeks = values.items.reduce(
    (sum, item) => sum + toKopeks(item.price) * (Number(item.qty) || 0),
    0,
  );
  const lineDiscountKopeks = values.items.reduce((sum, item) => sum + toKopeks(item.discount), 0);
  const subtotalKopeks = Math.max(0, grossKopeks - lineDiscountKopeks);
  const totalMarkdownKopeks = Math.max(lineDiscountKopeks, baseGrossKopeks - subtotalKopeks);
  const tradeInKopeks = values.tradeIn.enabled ? Math.max(0, toKopeks(values.tradeIn.amount)) : 0;
  const prepaidDepositKopeks = Math.max(0, toKopeks(values.prepaidDeposit ?? 0));
  const totalKopeks = Math.max(0, subtotalKopeks - tradeInKopeks - prepaidDepositKopeks);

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
    baseGrossKopeks,
    grossKopeks,
    lineDiscountKopeks,
    totalMarkdownKopeks,
    subtotalKopeks,
    tradeInKopeks,
    prepaidDepositKopeks,
    totalKopeks,
    splitSumKopeks,
    splitDiffKopeks,
    isSplitBalanced: splitDiffKopeks === 0,
    cashReceivedKopeks,
    changeKopeks,
  };
}
