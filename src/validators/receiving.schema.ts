import { z } from 'zod';
import { isValidImeiLuhn } from '../features/stock/tacDatabase';
import { cleanImeiDigits } from '../utils/format';

export const TRACKING_TYPES = ['imei', 'serial', 'quantity'] as const;
export type ReceivingTrackingType = (typeof TRACKING_TYPES)[number];

/** Нормализация IMEI / S/N для сравнения без учёта регистра, пробелов и скрытых символов сканера */
export function normalizeTrackingCode(value: string): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF\s]+/g, '')
    .toUpperCase();
}

const optionalNonNegativeNumber = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === '' || val === null || val === undefined) return 0;
    const cleaned = String(val).replace(/\s+/g, '').replace(',', '.');
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : NaN;
  })
  .refine((n) => !Number.isNaN(n) && n >= 0, 'Закупочная цена не может быть меньше 0 ₽');

const requiredPositivePrice = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === '' || val === null || val === undefined) return 0;
    const cleaned = String(val).replace(/\s+/g, '').replace(',', '.');
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : NaN;
  })
  .refine((n) => !Number.isNaN(n) && n > 0, 'Укажите цену продажи больше 0 ₽');

const coercedPositiveIntQty = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === '' || val === null || val === undefined) return 1;
    const n = Number(val);
    return Number.isFinite(n) ? Math.trunc(n) : NaN;
  })
  .refine((n) => !Number.isNaN(n) && n >= 1, 'Количество должно быть не меньше 1 шт.');

const optionalBatteryPercent = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .optional()
  .transform((val) => {
    if (val === '' || val === null || val === undefined) return null;
    const n = Number(val);
    return Number.isFinite(n) ? Math.trunc(n) : NaN;
  });

export const ReceivingLineSchema = z
  .object({
    lineKey: z.string().min(1),
    modelId: z.string().nullable().optional(),
    modelName: z.string().trim().min(1, 'Выберите модель или создайте новую'),
    categoryId: z.string().nullable().optional(),
    trackingType: z.enum(TRACKING_TYPES).default('imei'),
    serialOrImei: z.string().default(''),
    quantity: coercedPositiveIntQty.default(1),
    condition: z.enum(['new', 'used']).default('new'),
    battery: optionalBatteryPercent,
    storage: z.string().optional().default(''),
    color: z.string().optional().default(''),
    notes: z.string().optional().default(''),
    purchasePrice: optionalNonNegativeNumber.default(0),
    retailPrice: requiredPositivePrice,
    photos: z.array(z.string()).optional().default([]),
  })
  .superRefine((line, ctx) => {
    const rawCode = line.serialOrImei.trim();

    if (line.trackingType === 'imei') {
      const digits = cleanImeiDigits(rawCode);
      const onlyDigitsAndSeparators = /^[\d\s\-]+$/.test(rawCode);
      if (!rawCode || !onlyDigitsAndSeparators || digits.length !== 15) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serialOrImei'],
          message: 'IMEI должен содержать ровно 15 цифр',
        });
      } else if (!isValidImeiLuhn(digits)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serialOrImei'],
          message: 'Контрольная сумма IMEI (алгоритм Луна) не совпадает — проверьте цифры',
        });
      }
    } else if (line.trackingType === 'serial') {
      const normalized = normalizeTrackingCode(rawCode);
      if (normalized.length < 6 || normalized.length > 30) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serialOrImei'],
          message: 'Серийный номер (S/N) должен быть от 6 до 30 символов',
        });
      } else if (!/^[A-Z0-9][A-Z0-9\-_./]*$/.test(normalized)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serialOrImei'],
          message: 'Используйте латинские буквы, цифры или дефис',
        });
      }
    }

    if (line.condition === 'used' && line.trackingType !== 'quantity' && line.battery !== null) {
      if (Number.isNaN(line.battery) || line.battery < 0 || line.battery > 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['battery'],
          message: 'АКБ должен быть от 0 до 100%',
        });
      }
    }
  });

export type ReceivingLineParsed = z.output<typeof ReceivingLineSchema>;

/**
 * Zod-схема формы быстрой приёмки в режиме «2 касания» (синхронизирована с триггером guard_unit_labels 0065_unit_identity.sql).
 */
export function createQuickReceiveSchema(
  activeCodesOnStock: Set<string>,
  queuedCodes: Set<string> = new Set(),
) {
  const normalizedActiveSet = new Set<string>();
  for (const code of activeCodesOnStock) {
    const norm = normalizeTrackingCode(code);
    if (norm) normalizedActiveSet.add(norm);
    const digits = cleanImeiDigits(code);
    if (digits.length === 15) normalizedActiveSet.add(digits);
  }

  const normalizedQueuedSet = new Set<string>();
  for (const code of queuedCodes) {
    const norm = normalizeTrackingCode(code);
    if (norm) normalizedQueuedSet.add(norm);
  }

  return z
    .object({
      warehouseId: z.string().trim().min(1, 'Выберите точку / склад приёмки'),
      trackingType: z.enum(TRACKING_TYPES).default('imei'),
      serialOrImei: z.string().default(''),
      modelId: z.string().nullable().optional(),
      modelName: z.string().trim().min(1, 'Выберите модель из списка или создайте новую'),
      categoryId: z.string().nullable().optional(),
      condition: z.enum(['new', 'used']).default('new'),
      battery: optionalBatteryPercent,
      storage: z.string().optional().default(''),
      quantity: coercedPositiveIntQty.default(1),
      purchasePrice: optionalNonNegativeNumber.default(0),
      retailPrice: requiredPositivePrice,
      color: z.string().optional().default(''),
      sourceKind: z.enum(['purchase', 'buyout']).default('purchase'),
      supplierId: z.string().optional().default(''),
      comment: z.string().optional().default(''),
      notes: z.string().optional().default(''),
    })
    .superRefine((val, ctx) => {
      const rawCode = val.serialOrImei.trim();

      if (val.trackingType === 'imei') {
        const digits = cleanImeiDigits(rawCode);
        const onlyDigitsAndSeparators = /^[\d\s\-]+$/.test(rawCode);
        if (!rawCode || !onlyDigitsAndSeparators || digits.length !== 15) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serialOrImei'],
            message: 'Введите или отсканируйте 15-значный IMEI',
          });
          return;
        }
        if (!isValidImeiLuhn(digits)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serialOrImei'],
            message: 'Контрольная сумма IMEI (алгоритм Луна) не совпадает — проверьте цифры',
          });
          return;
        }
        if (normalizedQueuedSet.has(digits)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serialOrImei'],
            message: 'Этот IMEI уже добавлен в текущую накладную',
          });
        } else if (normalizedActiveSet.has(digits)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serialOrImei'],
            message: 'Этот IMEI уже числится в наличии на складе',
          });
        }
      } else if (val.trackingType === 'serial') {
        const normalized = normalizeTrackingCode(rawCode);
        if (normalized.length < 6 || normalized.length > 30) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serialOrImei'],
            message: 'Серийный номер (S/N) должен быть от 6 до 30 символов',
          });
          return;
        }
        if (!/^[A-Z0-9][A-Z0-9\-_./]*$/.test(normalized)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serialOrImei'],
            message: 'Используйте латинские буквы, цифры или дефис',
          });
          return;
        }
        if (normalizedQueuedSet.has(normalized)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serialOrImei'],
            message: 'Этот S/N уже добавлен в текущую накладную',
          });
        } else if (normalizedActiveSet.has(normalized)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serialOrImei'],
            message: 'Этот S/N уже числится в наличии на складе',
          });
        }
      }

      if (val.condition === 'used' && val.trackingType !== 'quantity' && val.battery !== null) {
        if (Number.isNaN(val.battery) || val.battery < 0 || val.battery > 100) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['battery'],
            message: 'АКБ должен быть от 0 до 100%',
          });
        }
      }
    });
}

export function createReceivingSchema(activeCodesOnStock: Set<string>) {
  const normalizedActiveSet = new Set<string>();
  for (const code of activeCodesOnStock) {
    const norm = normalizeTrackingCode(code);
    if (norm) normalizedActiveSet.add(norm);
    const digits = cleanImeiDigits(code);
    if (digits.length === 15) normalizedActiveSet.add(digits);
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

        const normCode =
          line.trackingType === 'imei'
            ? cleanImeiDigits(line.serialOrImei)
            : normalizeTrackingCode(line.serialOrImei);
        if (!normCode) return;

        if (line.trackingType === 'imei' && normCode.length !== 15) return;
        if (line.trackingType === 'serial' && normCode.length < 6) return;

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

export type QuickReceiveFormValues = z.input<ReturnType<typeof createQuickReceiveSchema>>;
export type QuickReceiveParsedValues = z.output<ReturnType<typeof createQuickReceiveSchema>>;
export type ReceivingFormValues = z.input<ReturnType<typeof createReceivingSchema>>;
export type ReceivingParsedValues = z.output<ReturnType<typeof createReceivingSchema>>;
