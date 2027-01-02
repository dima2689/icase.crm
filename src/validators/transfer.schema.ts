import { z } from 'zod';

export const TransferLineItemSchema = z.object({
  rowId: z.string().min(1),
  productId: z.string().min(1),
  unitId: z.string().nullable(),
  model: z.string().min(1),
  imei: z.string().default(''),
  maxQty: z.number().int().min(1),
  qty: z.coerce.number<number>().int().min(1, 'Минимум 1 шт.'),
});

export const TransferStockSchema = z
  .object({
    fromWarehouseId: z.string().trim().min(1, 'Выберите склад-отправитель'),
    toWarehouseId: z.string().trim().min(1, 'Выберите склад-получатель'),
    comment: z.string().default(''),
    items: z.array(TransferLineItemSchema).min(1, 'Добавьте хотя бы одну позицию для перемещения'),
  })
  .superRefine((data, ctx) => {
    if (
      data.fromWarehouseId &&
      data.toWarehouseId &&
      data.fromWarehouseId === data.toWarehouseId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['toWarehouseId'],
        message: 'Склад-получатель должен отличаться от склада-отправителя',
      });
    }

    data.items.forEach((item, idx) => {
      if (item.qty > item.maxQty) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['items', idx, 'qty'],
          message: `Доступно: ${item.maxQty} шт.`,
        });
      }
    });
  });

export type TransferFormValues = z.infer<typeof TransferStockSchema>;
