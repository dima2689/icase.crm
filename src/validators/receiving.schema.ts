import { z } from 'zod';
import { cleanImeiDigits } from '../utils/format';

export const TRACKING_TYPES = ['imei', 'serial', 'quantity'] as const;
export type ReceivingTrackingType = (typeof TRACKING_TYPES)[number];

/** Нормализация IMEI / S/N для сравнения без учёта регистра и пробелов */
export function normalizeTrackingCode(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

export const ReceivingLineSchema = z
  .object({
    lineKey: z.string().min(1),
    modelId: z.string().nullable().optional(),
    modelName: z.string().trim().min(1, 'Укажите модель или товар'),
    categoryId: z.string().nullable().optional(),
    trackingType: z.enum(TRACKING_TYPES).default('imei'),
    serialOrImei: z.string().default(''),
    quantity: z.coerce
      .number({ invalid_type_error: 'Укажите количество' })
      .int('Количество должно быть целым числом')
      .min(1, 'Количество должно быть не меньше 1')
      .default(1),
    condition: z.enum(['new', 'used']).default('new'),
    battery: z
      .union([z.number(), z.string(), z.null()])
      .optional()
      .transform((val) => {
        if (val === '' || val === null || val === undefined) return null;
        const n = Number(val);
        return Number.isFinite(n) ? Math.trunc(n) : NaN;
      }),
    notes: z.string().default(''),
    purchasePrice: z.coerce
      .number({ invalid_type_error: 'Укажите цену закупки' })
      .min(0, 'Закупочная цена не может быть меньше 0 ₽'),
    retailPrice: z.coerce
      .number({ invalid_type_error: 'Укажите розничную цену' })
      .gt(0, 'Розничная цена должна быть больше 0 ₽'),
    photos: z.array(z.string()).optional().default([]),
  })
  .superRefine((line, ctx) => {
    const rawCode = line.serialOrImei.trim();

    if (line.trackingType === 'imei') {
      const digits = cleanImeiDigits(rawCode);
      if (digits.length !== 15 || !/^\d{15}$/.test(rawCode.replace(/\s+/g, ''))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serialOrImei'],
          message: 'IMEI должен состоять ровно из 15 цифр',
        });
      }
      if (line.quantity !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['quantity'],
          message: 'Для учёта по IMEI количество всегда равно 1',
        });
      }
    } else if (line.trackingType === 'serial') {
      const normalized = normalizeTrackingCode(rawCode);
      if (normalized.length < 5 || normalized.length > 30) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serialOrImei'],
          message: 'Серийный номер должен быть от 5 до 30 символов',
        });
      } else if (!/^[A-Z0-9][A-Z0-9\-_./]*$/.test(normalized)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serialOrImei'],
          message: 'Используйте латинские буквы, цифры или дефис',
        });
      }
      if (line.quantity !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['quantity'],
          message: 'Для учёта по S/N количество всегда равно 1',
        });
      }
    } else if (line.trackingType === 'quantity') {
      if (!Number.isInteger(line.quantity) || line.quantity < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['quantity'],
          message: 'Укажите целое количество не меньше 1 шт.',
        });
      }
    }

    if (line.condition === 'used' && line.battery !== null) {
      if (Number.isNaN(line.battery) || line.battery < 0 || line.battery > 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['battery'],
          message: 'АКБ должен быть от 0 до 100%',
        });
      }
    }
  });

export function createReceivingSchema(activeCodesOnStock: Set<string>) {
  const normalizedActiveSet = new Set<string>();
  for (const code of activeCodesOnStock) {
    const norm = normalizeTrackingCode(code);
    if (norm) normalizedActiveSet.add(norm);
  }

  return z
    .object({
      warehouseId: z.string().trim().min(1, 'Выберите точку / склад приёмки'),
      sourceKind: z.enum(['purchase', 'buyout']),
      supplierId: z.string().default(''),
      comment: z.string().default(''),
      lines: z.array(ReceivingLineSchema).min(1, 'Добавьте хотя бы одну позицию в накладную'),
    })
    .superRefine((data, ctx) => {
      const seenInInvoice = new Map<string, number>();

      data.lines.forEach((line, idx) => {
        if (line.trackingType === 'quantity') return;

        const normCode = normalizeTrackingCode(line.serialOrImei);
        if (!normCode) return;

        // Для IMEI проверяем, только если формат валиден (15 цифр), для S/N — от 5 символов
        if (line.trackingType === 'imei' && !/^\d{15}$/.test(normCode)) return;
        if (line.trackingType === 'serial' && normCode.length < 5) return;

        // 1. Запрет дублей IMEI / S/N внутри текущей накладной
        const firstIdx = seenInInvoice.get(normCode);
        if (firstIdx !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['lines', idx, 'serialOrImei'],
            message: `Дубликат ${line.trackingType === 'imei' ? 'IMEI' : 'S/N'} в накладной (строка №${firstIdx + 1})`,
          });
        } else {
          seenInInvoice.set(normCode, idx);
        }

        // 2. Проверка против уже активных IMEI / S/N на складе
        if (normalizedActiveSet.has(normCode)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['lines', idx, 'serialOrImei'],
            message: `Этот ${line.trackingType === 'imei' ? 'IMEI' : 'S/N'} уже числится активным на складе`,
          });
        }
      });
    });
}

export type ReceivingFormValues = z.input<ReturnType<typeof createReceivingSchema>>;
export type ReceivingParsedValues = z.output<ReturnType<typeof createReceivingSchema>>;
