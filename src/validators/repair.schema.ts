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
    devicePass: z.string().trim().max(80, 'Максимум 80 символов').default(''),
    kit: z.string().trim().max(240, 'Максимум 240 символов').default('Только устройство'),
    problem: z
      .string()
      .trim()
      .min(1, 'Опишите заявленную неисправность')
      .max(1000, 'Максимум 1000 символов'),
    appearance: z.string().trim().max(400, 'Максимум 400 символов').default(''),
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

    const cleanCode = data.imei.replace(/\s+/g, '');
    if (cleanCode.length > 0 && (cleanCode.length < 5 || cleanCode.length > 30)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imei'],
        message: 'IMEI или S/N должен содержать от 5 до 30 символов',
      });
    }
  });

export type CreateRepairFormValues = z.infer<typeof CreateRepairSchema>;

export const AddRepairWorkSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Укажите название работы')
    .max(180, 'Максимум 180 символов'),
  price: z.coerce
    .number({ invalid_type_error: 'Укажите стоимость работы' })
    .min(0, 'Стоимость не может быть отрицательной')
    .max(9_999_999, 'Слишком большая сумма'),
});

export type AddRepairWorkFormValues = z.infer<typeof AddRepairWorkSchema>;

export function createCompleteRepairSchema(params: {
  baseTotal: number;
  alreadyPaid: number;
  allowDiscount: boolean;
}) {
  return z
    .object({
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
      const discK = toKopeks(data.discount);
      const paidK = toKopeks(params.alreadyPaid);

      if (!params.allowDiscount && discK > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['discount'],
          message: 'Скидку на ремонт оформляет управляющий или владелец',
        });
      }

      if (discK > baseK) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['discount'],
          message: 'Скидка не может превышать стоимость ремонта',
        });
      }

      const finalK = Math.max(0, baseK - discK);
      const dueK = Math.max(0, finalK - paidK);

      if (data.paymentMode === 'split') {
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
