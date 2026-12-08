// Универсальный роут заявок с сайта: ремонт/сервис, предзаказ отсутствующей модели,
// покупка б/у устройства в 1 клик, лист ожидания и обратный звонок + проверка статуса заявки.
import { createInquiry, getInquiryStatus, type InquiryKind } from "@/lib/icase";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const num = url.searchParams.get("num") || "";
  const phone = url.searchParams.get("phone") || "";
  if (!num || phone.replace(/\D/g, "").length < 4) {
    return Response.json({ error: "Укажите номер заявки (ЗС-…) и последние 4 цифры телефона" }, { status: 400 });
  }
  try {
    const status = await getInquiryStatus(num, phone);
    return status ? Response.json(status) : Response.json({ error: "Заявка не найдена" }, { status: 404 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const form = await req.json() as {
    id?: string;
    kind?: InquiryKind;
    name: string;
    phone: string;
    email?: string;
    title?: string;
    sku?: string;
    product_id?: string;
    unit_id?: string;
    estimate?: number;
    comment?: string;
    payload?: Record<string, unknown>;
  };

  if (!form.phone || String(form.phone).replace(/\D/g, "").length < 10) {
    return Response.json({ error: "Укажите корректный номер телефона" }, { status: 400 });
  }

  try {
    const r = await createInquiry({
      id: form.id || `inq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      source: "site",
      kind: form.kind || "callback",
      customer: { name: form.name || "", phone: form.phone, email: form.email },
      title: form.title,
      sku: form.sku,
      product_id: form.product_id,
      unit_id: form.unit_id,
      estimate: form.estimate,
      comment: form.comment,
      payload: form.payload,
    });
    return Response.json({ ok: true, num: r.num, kind: r.kind, status: r.status });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}