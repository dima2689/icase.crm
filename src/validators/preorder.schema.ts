import { z } from 'zod';
import { extractPhone10, toKopeks } from '../utils/format';

export const PREORDER_DEPOSIT_METHODS = ['cash', 'card', 'sbp'] as const;
export type PreorderDepositMethodForm = (typeof PREORDER_DEPOSIT_METHODS)[number];

export const PREORDER_MEMORY_CHIPS = ['128', '256', '512', '1TB'] as const;
export type PreorderMemoryChip = (typeof PREORDER_MEMORY_CHIPS)[number];

export const QuickPreorderFormSchema = z
  .object({
    productId: z.string().nullable().default(null),
    modelName: z
      .string()
      .trim()
      .min(1, 'Укажите модель или выберите товар из каталога')
      .max(160, 'Название модели слишком длинное (макс. 160 символов)'),
    memory: z.string().trim().max(32).default(''),
    color: z.string().trim().max(64).default(''),
    price: z.coerce
      .number({ invalid_type_error: 'Укажите ориентировочную цену' })
      .positive('Ориентировочная цена должна быть больше 0 ₽')
      .max(50_000_000, 'Проверьте цену устройства'),
    customerId: z.string().nullable().default(null),
    customerPhone: z.string().default(''),
    customerName: z.string().trim().max(120, 'Имя слишком длинное').default(''),
    deposit: z.coerce
      .number({ invalid_type_error: 'Укажите сумму предоплаты' })
      .min(0, 'Предоплата не может быть отрицательной')
      .default(0),
    depositMethod: z.enum(PREORDER_DEPOSIT_METHODS).default('cash'),
    dueDate: z.string().trim().default(''),
    comment: z.string().trim().max(240, 'Комментарий не должен превышать 240 символов').default(''),
    printImmediately: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    const phone10 = extractPhone10(data.customerPhone);
    const hasSelectedCustomer = Boolean(data.customerId && data.customerId.trim());

    if (!hasSelectedCustomer && phone10.length !== 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customerPhone'],
        message: 'Введите телефон клиента (+7 и 10 цифр)',
      });
    }

    if (!hasSelectedCustomer && !data.customerName.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customerName'],
        message: 'Укажите имя клиента',
      });
    }

    if (toKopeks(data.deposit) > toKopeks(data.price)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deposit'],
        message: 'Предоплата не может превышать цену товара',
      });
    }
  });

export type QuickPreorderFormValues = z.infer<typeof QuickPreorderFormSchema>;
