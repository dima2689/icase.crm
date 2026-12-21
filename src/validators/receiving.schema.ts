import { z } from 'zod';
import { cleanImeiDigits } from '../utils/format';

export const ReceivingLineSchema = z
  .object({
    lineKey: z.string().min(1),
    modelName: z.string().trim().min(1, 'Укажите модель устройства'),
    productId: z.string().nullable().optional(),
    categoryId: z.string().nullable().optional(),
    imei: z.string().trim().min(1, 'Введите 15-значный IMEI'),
    condition: z.enum(['new', 'used']),
    batteryHealth: z
      .union([z.number(), z.string(), z.null()])
      .optional()
      .transform((val) => {
        if (val === '' || val === null || val === undefined) return null;
        const n = Number(val);
        return Number.isFinite(n) ? Math.trunc(n) : NaN;
      }),
    note: z.string().default(''),
    purchasePrice: z.coerce
      .number({ invalid_type_error: 'Укажите цену закупки' })
      .min(0, 'Закупочная цена не может быть меньше 0 ₽'),
    retailPrice: z.coerce
      .number({ invalid_type_error: 'Укажите розничную цену' })
      .gt(0, 'Розничная цена должна быть больше 0 ₽'),
  })
  .superRefine((line, ctx) => {
    const digits = cleanImeiDigits(line.imei);
    if (digits.length !== 15 || !/^\d{15}$/.test(line.imei.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imei'],
        message: 'IMEI должен состоять ровно из 15 цифр',
      });
    }

    if (line.condition === 'used' && line.batteryHealth !== null) {
      if (Number.isNaN(line.batteryHealth) || line.batteryHealth < 0 || line.batteryHealth > 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['batteryHealth'],
          message: 'АКБ должен быть от 0 до 100%',
        });
      }
    }
  });

export function createReceivingSchema(activeImeisOnStock: Set<string>) {
  return z
    .object({
      warehouseId: z.string().trim().min(1, 'Выберите точку / склад приёмки'),
      sourceKind: z.enum(['purchase', 'buyout']),
      supplierId: z.string().default(''),
      comment: z.string().default(''),
      lines: z.array(ReceivingLineSchema).min(1, 'Добавьте хотя бы одно устройство по IMEI'),
    })
    .superRefine((data, ctx) => {
      const seenInInvoice = new Map<string, number>();

      data.lines.forEach((line, idx) => {
        const cleanImei = cleanImeiDigits(line.imei);
        if (cleanImei.length !== 15) return;

        // 1. Запрет дублей IMEI внутри текущей накладной
        const firstIdx = seenInInvoice.get(cleanImei);
        if (firstIdx !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['lines', idx, 'imei'],
            message: `Дубликат IMEI в накладной (совпадает со строкой №${firstIdx + 1})`,
          });
        } else {
          seenInInvoice.set(cleanImei, idx);
        }

        // 2. Проверка против уже активных IMEI на складе
        if (activeImeisOnStock.has(cleanImei)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['lines', idx, 'imei'],
            message: 'Этот IMEI уже числится активным на складе',
          });
        }
      });
    });
}

export type ReceivingFormValues = z.input<ReturnType<typeof createReceivingSchema>>;
export type ReceivingParsedValues = z.output<ReturnType<typeof createReceivingSchema>>;
