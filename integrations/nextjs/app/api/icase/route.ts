// Двусторонние уведомления от iCase CRM:
// 1) изменились цены, остатки или товары → сброс кэша каталога и карточек;
// 2) обновились статусы заказов (confirmed / done / cancelled);
// 3) менеджер оценил Trade-In или перевёл заявку в ремонт / предзаказ / выкуп.
import { createHmac, timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { ICASE_TAG } from "@/lib/icase";

export const runtime = "nodejs";

export type CrmWebhookEvent = {
  event: "ping" | "catalog.updated";
  at?: string;
  products?: { id: string; slug: string; sku: string; price: number; qty: number }[];
  removed?: { id: string; slug: string; sku: string }[];
  orders?: {
    id: string | number;
    ext_id?: string | null;
    num?: string | null;
    source?: string;
    status: "processing" | "completed" | "cancelled";
    crm_status?: "confirmed" | "done" | "cancelled" | null;
    paid?: boolean | null;
  }[];
  inquiries?: {
    id: string;
    inquiry_id?: string | null;
    ext_id?: string | null;
    num?: string | null;
    kind: "trade_in" | "service" | "preorder" | "waitlist" | "callback";
    status: "new" | "in_progress" | "converted" | "done" | "cancelled";
    final_estimate?: number | null;
    manager_note?: string | null;
    deal_num?: string | null;
    repair_num?: string | null;
    preorder_num?: string | null;
  }[];
};

export async function POST(req: Request) {
  const secret = process.env.ICASE_HOOK_SECRET || "";
  if (!secret) return Response.json({ error: "ICASE_HOOK_SECRET is not configured" }, { status: 503 });

  const body = await req.text();
  const sig = req.headers.get("x-icase-signature") || "";
  const expected = createHmac("sha256", secret).update(body).digest("base64");
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return Response.json({ error: "bad signature" }, { status: 401 });
  }

  const event = JSON.parse(body) as CrmWebhookEvent;
  if (event.event === "catalog.updated") {
    revalidateTag(ICASE_TAG);
    for (const p of [...(event.products || []), ...(event.removed || [])]) {
      if (p.slug) revalidatePath(`/product/${p.slug}`);
    }
  }
  return Response.json({
    ok: true,
    products: event.products?.length ?? 0,
    removed: event.removed?.length ?? 0,
    orders: event.orders?.length ?? 0,
    inquiries: event.inquiries?.length ?? 0,
  });
}