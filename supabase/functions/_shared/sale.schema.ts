import { z } from "./zod/lib/index.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMEI_RE = /^\d{15}$/;
const SERIAL_RE = /^[A-Za-z0-9]{8,14}$/;
export const ALLOWED_PAYMENT_METHODS = ["cash", "card", "sbp", "transfer", "debt"] as const;

export function isValidLuhn(imei: string): boolean {
  const s = String(imei || "").trim();
  if (!IMEI_RE.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let d = Number(s[14 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const isKopek = (v: number) => Number.isFinite(v) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;

export const SiteCartItemSchema = z.object({
  sku: z.string().trim().min(1).optional(),
  product_id: z.string().trim().regex(UUID_RE, "Некорректный UUID товара (product_id)").nullable().optional(),
  unit_id: z.string().trim().regex(UUID_RE, "Некорректный UUID экземпляра (unit_id)").nullable().optional(),
  imei: z.string().trim().regex(IMEI_RE, "IMEI должен содержать 15 цифр").optional(),
  qty: z.coerce.number({ invalid_type_error: "Количество должно быть числом" })
    .int("Количество должно быть целым числом")
    .gt(0, "Количество товара должно быть больше 0"),
  price: z.coerce.number({ invalid_type_error: "Цена должна быть числом" })
    .gt(0, "Цена товара должна быть больше 0")
    .refine(isKopek, "Цена должна быть с точностью до копейки")
    .optional(),
  discount: z.coerce.number({ invalid_type_error: "Скидка должна быть числом" })
    .min(0, "Скидка не может быть отрицательной")
    .refine(isKopek, "Скидка должна быть с точностью до копейки")
    .optional()
    .default(0),
}).superRefine((item, ctx) => {
  if (!item.sku && !item.product_id && !item.unit_id) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Укажите sku, product_id или unit_id позиции корзины",
    });
  }
  if (item.price !== undefined && item.discount > item.price * item.qty) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["discount"],
      message: "Скидка на позицию не может превышать итоговую стоимость позиции",
    });
  }
});

export const SiteOrderLineSchema = z.object({
  sku: z.string().trim().optional(),
  code: z.string().trim().optional(),
  name: z.string().trim().optional(),
  title: z.string().trim().optional(),
  product_id: z.union([z.string(), z.number()]).nullable().optional(),
  crm_product_id: z.string().nullable().optional(),
  unit_id: z.string().nullable().optional(),
  crm_unit_id: z.string().nullable().optional(),
  woo_id: z.union([z.string(), z.number()]).nullable().optional(),
  sourceId: z.union([z.string(), z.number()]).nullable().optional(),
  imei: z.string().trim().optional(),
  qty: z.coerce.number().int("Количество должно быть целым").gt(0, "Количество должно быть больше 0").optional(),
  quantity: z.coerce.number().int("Количество должно быть целым").gt(0, "Количество должно быть больше 0").optional(),
  price: z.coerce.number().gt(0, "Цена товара должна быть больше 0").optional(),
  priceMinor: z.coerce.number().gt(0, "Цена товара должна быть больше 0").optional(),
  amountMinor: z.coerce.number().gt(0, "Цена товара должна быть больше 0").optional(),
  discount: z.coerce.number().min(0, "Скидка не может быть отрицательной").optional().default(0),
}).superRefine((item, ctx) => {
  const qty = item.qty ?? item.quantity ?? 1;
  const unitPrice = item.price ?? (item.priceMinor != null ? item.priceMinor / 100 : (item.amountMinor != null ? item.amountMinor / 100 : undefined));
  if (unitPrice !== undefined && item.discount > unitPrice * qty) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["discount"],
      message: "Скидка на товар не может превышать итоговую цену позиции",
    });
  }
  if (item.imei && !IMEI_RE.test(item.imei)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["imei"],
      message: "Некорректный формат IMEI (ожидается 15 цифр)",
    });
  }
});

export const SiteSaleOrderSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  ext_id: z.union([z.string(), z.number()]).optional(),
  number: z.union([z.string(), z.number()]).optional(),
  source: z.string().optional(),
  phone: z.string().optional(),
  name: z.string().optional(),
  email: z.string().optional(),
  customer: z.object({
    name: z.string().optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
  }).passthrough().optional(),
  contact: z.object({
    name: z.string().optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
  }).passthrough().optional(),
  billing: z.object({
    phone: z.string().optional(),
  }).passthrough().optional(),
  discount: z.coerce.number().min(0, "Скидка не может быть отрицательной").optional().default(0),
  bonus_used: z.coerce.number().min(0, "Бонусы не могут быть отрицательными").optional().default(0),
  total: z.coerce.number().gt(0, "Итоговая сумма заказа должна быть больше 0").optional(),
  totalMinor: z.coerce.number().gt(0, "Итоговая сумма заказа должна быть больше 0").optional(),
  payment_method: z.enum(ALLOWED_PAYMENT_METHODS).optional(),
  trade_in: z.object({
    imei: z.string().trim().optional(),
    estimate: z.coerce.number().min(0, "Оценка Trade-In не может быть отрицательной").optional(),
  }).passthrough().nullable().optional(),
  cart: z.array(SiteCartItemSchema).min(1, "Корзина пуста").max(100, "Слишком много позиций в корзине").optional(),
  items: z.array(SiteOrderLineSchema).min(1, "В заказе нет товаров (items)").optional(),
  line_items: z.array(z.any()).min(1, "В заказе нет товаров (line_items)").optional(),
}).passthrough().superRefine((data, ctx) => {
  const idVal = String(data.id ?? data.number ?? data.ext_id ?? "").trim();
  if (!idVal) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["id"],
      message: "В заказе нет id или number",
    });
  }
  const phoneRaw = String(data.customer?.phone || data.contact?.phone || data.billing?.phone || data.phone || "").replace(/\D/g, "");
  if (phoneRaw.length < 10) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["customer", "phone"],
      message: "Нужен телефон покупателя (не менее 10 цифр)",
    });
  }
  if (!data.cart && !data.items && !data.line_items) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["items"],
      message: "В заказе нет товаров (items)",
    });
  }
  const tiImei = data.trade_in?.imei?.trim();
  if (tiImei) {
    if (/^\d+$/.test(tiImei)) {
      if (!IMEI_RE.test(tiImei) || !isValidLuhn(tiImei)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["trade_in", "imei"],
          message: "Некорректный IMEI устройства Trade-In",
        });
      }
    } else if (!SERIAL_RE.test(tiImei)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["trade_in", "imei"],
        message: "Некорректный серийный номер устройства Trade-In",
      });
    }
  }
  if (data.total !== undefined && data.discount > data.total) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["discount"],
      message: "Скидка не может превышать итоговую сумму заказа",
    });
  }
});
