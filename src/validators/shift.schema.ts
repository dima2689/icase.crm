import { z } from 'zod';
import { toKopeks } from '../utils/format';

export const CASH_OP_KINDS = ['in', 'out'] as const;
export type CashOpKind = (typeof CASH_OP_KINDS)[number];

export const REFUND_METHODS = ['cash', 'card', 'sbp', 'transfer'] as const;
export type RefundPayMethod = (typeof REFUND_METHODS)[number];

export const OpenShiftSchema = z.object({
  openCash: z.coerce
    .number({ invalid_type_error: 'Укажите входящий остаток наличных' })
    .min(0, 'Остаток наличных не может быть меньше 0 ₽')
    .max(999_999_999, 'Слишком большая сумма'),
  note: z.string().trim().max(300, 'Максимум 300 символов').default(''),
});

export type OpenShiftFormValues = z.infer<typeof OpenShiftSchema>;

export const CashOperationSchema = z.object({
  kind: z.enum(CASH_OP_KINDS).default('in'),
  amount: z.coerce
    .number({ invalid_type_error: 'Укажите сумму операции' })
    .gt(0, 'Сумма должна быть строго больше 0 ₽')
    .max(999_999_999, 'Слишком большая сумма'),
  note: z
    .string()
    .trim()
    .min(1, 'Укажите причину или комментарий операции')
    .max(300, 'Максимум 300 символов'),
});

export type CashOperationFormValues = z.infer<typeof CashOperationSchema>;

export function createCloseShiftSchema(expectedCash: number) {
  return z
    .object({
      countedCash: z.coerce
        .number({ invalid_type_error: 'Укажите фактическую сумму наличных в кассе' })
        .min(0, 'Фактическая сумма не может быть меньше 0 ₽')
        .max(999_999_999, 'Слишком большая сумма'),
      note: z.string().max(300, 'Максимум 300 символов').default(''),
    })
    .superRefine((data, ctx) => {
      const diffKopeks = toKopeks(data.countedCash) - toKopeks(expectedCash);
      if (Math.abs(diffKopeks) >= 1 && data.note.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['note'],
          message: 'При расхождении наличных укажите причину в комментарии',
        });
      }
    });
}

export type CloseShiftFormValues = z.infer<ReturnType<typeof createCloseShiftSchema>>;

export function createRefundSchema(options: { hasTradeIn: boolean }) {
  return z
    .object({
      reason: z
        .string()
        .trim()
        .min(1, 'Укажите причину возврата')
        .max(240, 'Максимум 240 символов'),
      method: z.enum(REFUND_METHODS),
      isDefect: z.boolean().default(false),
      note: z.string().max(300, 'Максимум 300 символов').default(''),
      quantities: z.record(z.string(), z.coerce.number().int().min(0)),
    })
    .superRefine((data, ctx) => {
      const totalSelected = Object.values(data.quantities).reduce(
        (acc, q) => acc + (Number.isFinite(q) && q > 0 ? q : 0),
        0,
      );
      if (totalSelected <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['reason'],
          message: 'Выберите хотя бы одну позицию для возврата',
        });
      }

      if (options.hasTradeIn && data.note.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['note'],
          message: 'Для чека с Trade-In укажите решение по зачёту в комментарии',
        });
      }
    });
}

export type RefundFormValues = z.infer<ReturnType<typeof createRefundSchema>>;
