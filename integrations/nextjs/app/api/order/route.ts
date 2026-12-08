// Оформление заказа: браузер → сервер Next.js → iCase CRM (цены проверяются по CRM, поддерживается встроенный Trade-In).
import { createOrder, getProductById, getProductBySku, type TradeInAttachment } from "@/lib/icase";

export async function POST(req: Request) {
  const form = await req.json() as {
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
    cart: { sku?: string; id?: string; qty: number }[];
  };

  if (!form.phone || String(form.phone).replace(/\D/g, "").length < 10) {
    return Response.json({ error: "Укажите корректный номер телефона" }, { status: 400 });
  }

  const items = [];
  for (const c of form.cart || []) {
    const p = c.sku ? await getProductBySku(c.sku) : (c.id ? await getProductById(c.id) : null);
    if (!p || !p.in_stock) {
      return Response.json({ error: `Товара «${c.sku || c.id || ""}» уже нет в наличии` }, { status: 409 });
    }
    const qty = Math.min(Math.max(1, c.qty | 0), p.qty);
    items.push({
      sku: p.sku,
      product_id: p.product_id,
      unit_id: p.unit_id || undefined,
      name: p.name,
      qty,
      price: p.price,
    });
  }
  if (!items.length) return Response.json({ error: "Корзина пуста" }, { status: 400 });

  try {
    const r = await createOrder({
      id: form.id || `web-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      source: "site",
      customer: { name: form.name, phone: form.phone, email: form.email },
      items,
      delivery: form.delivery,
      city: form.city,
      address: form.address,
      payment: form.payment,
      comment: form.comment,
      promo_code: form.promo_code,
      bonus_used: form.bonus_used,
      trade_in: form.trade_in,
    });
    return Response.json({ ok: true, num: r.num, status: r.status });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}