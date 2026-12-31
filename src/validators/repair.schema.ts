import { z } from 'zod';
import { extractPhone10, toKopeks } from '../utils/format';

export const REPAIR_PAYMENT_MODES = ['cash', 'card', 'sbp', 'split'] as const;
export type RepairPaymentMode = (typeof REPAIR_PAYMENT_MODES)[number];

export const CreateRepairSchema = z
  .object({
    customerPhone: z.string().trim().min(1, 'Укажите телефон клиента'),
    customerName: z
      .string()
      .trim()
      .min(1, 'Укажите имя клиента')
      .max(120, 'Максимум 120 символов'),
    device: z
      .string()
      .trim()
      .min(1, 'Укажите модель устройства')
      .max(160, 'Максимум 160 символов'),
    imei: z.string().trim().default(''),
    devicePass: z.string().trim().max(160, 'Максимум 160 символов').default(''),
    kit: z.string().trim().max(320, 'Максимум 320 символов').default('Только устройство'),
    problem: z
      .string()
      .trim()
      .min(1, 'Опишите заявленную неисправность')
      .max(1500, 'Максимум 1500 символов'),
    appearance: z.string().trim().max(1000, 'Максимум 1000 символов').default(''),
    estimate: z.coerce
      .number({ invalid_type_error: 'Укажите ориентировочную стоимость' })
      .min(0, 'Стоимость не может быть отрицательной')
      .max(99_999_999, 'Слишком большая сумма')
      .default(0),
    dueDate: z.string().default(''),
  })
  .superRefine((data, ctx) => {
    if (extractPhone10(data.customerPhone).length !== 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customerPhone'],
        message: 'Введите полный номер телефона (+7 и 10 цифр)',
      });
    }

    const upperTrimmed = data.imei.trim().toUpperCase();
    if (upperTrimmed !== '' && upperTrimmed !== 'БЕЗ S/N') {
      const cleanCode = data.imei.replace(/\s+/g, '');
      if (cleanCode.length < 5 || cleanCode.length > 30) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['imei'],
          message: 'IMEI или S/N должен содержать от 5 до 30 символов',
        });
      }
    }
  });

export type CreateRepairFormValues = z.infer<typeof CreateRepairSchema>;

export function createCompleteRepairSchema(params: {
  baseTotal: number;
  alreadyPaid: number;
  allowDiscount: boolean;
}) {
  return z
    .object({
      finalPrice: z.coerce
        .number({ invalid_type_error: 'Укажите итоговую стоимость' })
        .min(0, 'Итоговая стоимость не может быть отрицательной')
        .max(99_999_999, 'Слишком большая сумма')
        .default(params.baseTotal),
      discount: z.coerce
        .number({ invalid_type_error: 'Некорректная скидка' })
        .min(0, 'Скидка не может быть отрицательной')
        .default(0),
      paymentMode: z.enum(REPAIR_PAYMENT_MODES).default('cash'),
      cashReceived: z.union([z.number(), z.string()]).optional().default(''),
      splitCash: z.coerce.number().min(0).default(0),
      splitCard: z.coerce.number().min(0).default(0),
      splitSbp: z.coerce.number().min(0).default(0),
      warrantyDays: z.coerce.number().int().min(0).max(1095).default(90),
    })
    .superRefine((data, ctx) => {
      const baseK = toKopeks(params.baseTotal);
      const finalK = Math.max(0, toKopeks(data.finalPrice));
      const paidK = toKopeks(params.alreadyPaid);

      if (!params.allowDiscount && baseK > 0 && finalK < baseK) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['finalPrice'],
          message: 'Скидку ниже суммы работ оформляет управляющий или владелец',
        });
      }

      const netDueK = finalK - paidK;
      const dueK = Math.max(0, netDueK);

      if (netDueK < 0 && data.paymentMode === 'split') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['paymentMode'],
          message: 'Для возврата переплаты выберите один способ (наличные, карта или СБП)',
        });
      }

      if (data.paymentMode === 'split' && dueK > 0) {
        const splitK =
          toKopeks(data.splitCash) + toKopeks(data.splitCard) + toKopeks(data.splitSbp);
        if (splitK !== dueK) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['splitCash'],
            message: 'Сумма частей сплит-оплаты должна совпадать с остатком к оплате',
          });
        }
      }

      if (data.paymentMode === 'cash' && dueK > 0) {
        const rawCash = String(data.cashReceived ?? '').trim();
        if (rawCash !== '' && toKopeks(rawCash) < dueK) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['cashReceived'],
            message: 'Полученная сумма меньше остатка к оплате',
          });
        }
      }
    });
}

export type CompleteRepairFormValues = z.infer<ReturnType<typeof createCompleteRepairSchema>>;
