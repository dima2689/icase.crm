// Калькулятор и заявки Trade-In:
//   GET  /api/tradein — список моделей, объёмов памяти и ориентиров цен из CRM
//   POST /api/tradein — отправка заявки оценки устройства клиента в раздел «Трейд-ин» CRM
import { createTradeInRequest, getTradeInCatalog } from "@/lib/icase";

export async function GET() {
  try {
    const data = await getTradeInCatalog();
    return Response.json(data);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const form = await req.json() as {
    id?: string;
    name: string;
    phone: string;
    email?: string;
    brand?: string;
    model: string;
    memory?: string;
    color?: string;
    imei?: string;
    battery?: number;
    display_cond?: string;
    body_cond?: string;
    kit?: string | string[];
    estimate?: number;
    target_sku?: string;
    target_name?: string;
    comment?: string;
  };

  if (!form.phone || String(form.phone).replace(/\D/g, "").length < 10) {
    return Response.json({ error: "Укажите телефон для связи" }, { status: 400 });
  }
  if (!form.model || !String(form.model).trim()) {
    return Response.json({ error: "Укажите модель устройства" }, { status: 400 });
  }

  try {
    const r = await createTradeInRequest({
      id: form.id || `ti-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      source: "site",
      customer: { name: form.name || "", phone: form.phone, email: form.email },
      brand: form.brand || "Apple",
      model: form.model,
      memory: form.memory,
      color: form.color,
      imei: form.imei,
      battery: form.battery,
      display_cond: form.display_cond,
      body_cond: form.body_cond,
      kit: form.kit,
      estimate: form.estimate,
      sku: form.target_sku,
      comment: form.comment,
      payload: {
        target_sku: form.target_sku || null,
        target_name: form.target_name || null,
      },
    });
    return Response.json({ ok: true, num: r.num, status: r.status, estimate: r.estimate });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}