// Оформление заказа: браузер → сервер Next.js → iCase CRM (цены проверяются по CRM, поддерживается встроенный Trade-In).
import { checkout, type TradeInAttachment } from "@/lib/icase";

export async function POST(req: Request) {
  const form = await req.json().catch(() => null) as {
    id?: string;
    name: string;
    phone: string;
    email?: string;
    delivery?: string;
    city?: string;
    address?: string;
    payment?: string;
    comment?: string;
    promo_code?: string;
    bonus_used?: number;
    trade_in?: TradeInAttachment;
    cart: { sku?: string; id?: string; qty: number; price?: number }[];
  };

  if (!form?.phone || String(form.phone).replace(/\D/g, "").length < 10) {
    return Response.json({ error: "Укажите корректный номер телефона" }, { status: 400 });
  }

  // Keep the same key across retries, even after the last unit has been reserved.
  const key = String(form.id || req.headers.get("Idempotency-Key") || "").trim();
  if (!key || key.length > 150) return Response.json({ error: "Нужен постоянный номер корзины" }, { status: 400 });
  if (!Array.isArray(form.cart) || !form.cart.length || form.cart.some(c => !c || !Number.isSafeInteger(c.qty) || c.qty < 1))
    return Response.json({ error: "Проверьте корзину" }, { status: 400 });

  try {
    const r = await checkout({
      id: key,
      source: "site",
      customer: { name: form.name, phone: form.phone, email: form.email },
      cart: form.cart.map(c => ({ product_id: c.id, sku: c.sku, qty: c.qty, price: c.price })),
      delivery: form.delivery,
      city: form.city,
      address: form.address,
      payment: form.payment,
      comment: form.comment,
      promo_code: form.promo_code,
      bonus_used: form.bonus_used,
      trade_in: form.trade_in,
    });
    return Response.json({ ok: true, num: r.num, status: r.status, total: r.total });
  } catch (e) {
    const status = (e as {status?: number}).status;
    if (status === 400 || status === 409) return Response.json({ error: (e as Error).message }, { status });
    return Response.json({ error: "Заказ не подтверждён. Повторите с тем же номером корзины" }, { status: 502 });
  }
}