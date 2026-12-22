import { fieldsOf, shape, slugOf } from "./shape.ts";
import { SiteSaleOrderSchema } from "../_shared/sale.schema.ts";
import {
  resolveWooConfig,
  verifyWooWebhookSignature,
  type WooSyncLogEntry,
} from "../_shared/wooSyncService.ts";
export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<any>;

export interface SiteApiHandleOptions {
  masterKey?: string;
  envOverride?: Partial<Record<"WC_SITE_URL" | "WC_CONSUMER_KEY" | "WC_CONSUMER_SECRET" | "WC_WEBHOOK_SECRET", string>>;
  onWooLog?: (entry: Omit<WooSyncLogEntry, "id" | "at">) => Promise<void>;
  checkOrderExists?: (wooOrderId: number) => Promise<{ id: string; num: string; status: string; woo_status: string | null; paid: boolean } | null>;
}

export const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-api-key, x-wc-webhook-signature, x-wc-webhook-topic" };
const json = (b: unknown, s = 200, cache = false) => new Response(JSON.stringify(b), { status: s,
  headers: { ...cors, "Content-Type": "application/json; charset=utf-8", ...(cache ? { "Cache-Control": "public, max-age=60" } : {}) } });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function hmacBase64(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  let s = ""; for (const b of sig) s += String.fromCharCode(b);
  return btoa(s);
}
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();

export function normalizeOrder(o: any) {
  if (o && Array.isArray(o.line_items)) {
    return {
      ...o,
      source: o.source || (o._custom_site ? "site" : "woocommerce"),
      ext_id: String(o.ext_id ?? o.id ?? o.number ?? "").trim(),
    };
  }
  const c = o?.customer || o?.contact || {};
  const fullName = String(c.name || o?.name || "").trim();
  const [first, ...rest] = fullName.split(/\s+/);
  const rawItems = Array.isArray(o?.items) ? o.items : [];
  const items = rawItems.map((i: any, k: number) => {
    const qty = Math.max(1, Math.floor(Number(i.qty ?? i.quantity ?? 1) || 1));
    const unitPrice = i.price != null
      ? Number(i.price)
      : (i.priceMinor != null ? Number(i.priceMinor) / 100 : (i.amountMinor != null ? Number(i.amountMinor) / 100 : 0));
    const pidRaw = String(i.crm_product_id ?? i.product_id ?? i.providerId ?? "").trim();
    const uidRaw = String(i.crm_unit_id ?? i.unit_id ?? "").trim();
    const wooProd = /^\d+$/.test(String(i.woo_id ?? i.sourceId ?? "")) ? Number(i.woo_id ?? i.sourceId) : 0;
    return {
      id: k + 1,
      sku: String(i.sku || i.code || "").trim(),
      product_id: wooProd,
      crm_product_id: Boolean(pidRaw.match(UUID_RE)) ? pidRaw : null,
      crm_unit_id: Boolean(uidRaw.match(UUID_RE)) ? uidRaw : null,
      quantity: qty,
      total: String(Math.round(unitPrice * qty * 100) / 100),
      name: String(i.name || i.title || i.sku || "Товар").trim(),
    };
  });
  const total = o?.total != null
    ? Number(o.total)
    : (o?.totalMinor != null ? Number(o.totalMinor) / 100 : items.reduce((a: number, i: any) => a + Number(i.total), 0));
  const extId = String(o?.ext_id ?? o?.id ?? o?.number ?? `web-${Date.now()}`).trim();
  const numLabel = String(o?.number ?? extId).trim();
  const source = ["site", "store", "cms", "woocommerce"].includes(String(o?.source || "")) ? String(o.source) : "site";
  return {
    _custom_site: true,
    source,
    ext_id: extId,
    id: extId,
    number: numLabel,
    paid: Boolean(o?.paid),
    status: o?.paid ? "processing" : (o?.status || "pending"),
    billing: {
      first_name: first || "",
      last_name: rest.join(" "),
      phone: String(c.phone || o?.phone || "").trim(),
      email: String(c.email || o?.email || "").trim(),
    },
    shipping: {
      city: String(o?.city || o?.shipping?.city || "").trim(),
      address_1: String(o?.address || o?.shipping?.address || "").trim(),
    },
    shipping_lines: o?.delivery ? [{ method_title: String(o.delivery).trim() }] : [],
    payment_method_title: String(o?.payment || "").trim(),
    customer_note: String(o?.comment || o?.note || "").trim(),
    total: String(Math.round(total * 100) / 100),
    bonus_used: Number(o?.bonus_used || 0) || 0,
    promo_code: o?.promo_code ? String(o.promo_code).trim() : null,
    trade_in: o?.trade_in && typeof o.trade_in === "object" ? o.trade_in : null,
    line_items: items,
  };
}

export function normalizeInquiry(b: any, defaultKind = "callback") {
  const c = b?.customer || b?.contact || {};
  const rawKind = String(b?.kind || defaultKind).trim().toLowerCase();
  const kind = rawKind === "repair"
    ? "service"
    : ["one_click", "quick_order", "lead", "question"].includes(rawKind)
    ? "callback"
    : (["trade_in", "service", "preorder", "waitlist", "callback"].includes(rawKind) ? rawKind : defaultKind);
  const source = ["site", "store", "cms", "woocommerce"].includes(String(b?.source || "")) ? String(b.source) : "site";
  const sub = {
    ...(typeof b?.payload === "object" && b.payload ? b.payload : {}),
    ...(typeof b?.trade_in === "object" && b.trade_in ? b.trade_in : {}),
    ...(typeof b?.service === "object" && b.service ? b.service : {}),
    ...(typeof b?.preorder === "object" && b.preorder ? b.preorder : {}),
    ...(typeof b?.device_info === "object" && b.device_info ? b.device_info : {}),
  } as Record<string, unknown>;
  for (const k of ["brand", "model", "device", "memory", "color", "imei", "battery", "condition", "display_cond", "body_cond",
    "kit", "problem", "service_name", "target_sku", "target_name", "qty", "max_price"]) {
    if (b?.[k] !== undefined && sub[k] === undefined) sub[k] = b[k];
  }
  delete sub.cost;
  const estRaw = b?.estimate ?? (b?.estimateMinor != null ? Number(b.estimateMinor) / 100 : sub.estimate);
  const estimate = estRaw != null && estRaw !== "" && Number.isFinite(Number(estRaw)) ? Number(estRaw) : null;
  const title = String(
    b?.title ||
    b?.device ||
    [sub.brand, sub.model, sub.memory, sub.color].filter(Boolean).join(" ") ||
    sub.service_name ||
    sub.target_name ||
    b?.request ||
    ""
  ).trim();
  return {
    source,
    ext_id: b?.ext_id || b?.id ? String(b.ext_id ?? b.id).trim() : null,
    kind,
    customer: {
      name: String(c.name || b?.name || "").trim(),
      phone: String(c.phone || b?.phone || "").trim(),
      email: String(c.email || b?.email || "").trim(),
    },
    title,
    sku: b?.sku || sub.sku || sub.target_sku ? String(b?.sku ?? sub.sku ?? sub.target_sku).trim() : null,
    product_id: b?.product_id ? String(b.product_id).trim() : null,
    unit_id: b?.unit_id ? String(b.unit_id).trim() : null,
    order_id: b?.order_id ? String(b.order_id).trim() : null,
    point_id: b?.point_id || b?.outlet_id ? String(b.point_id ?? b.outlet_id).trim() : null,
    estimate,
    comment: String(b?.comment || b?.note || "").trim().slice(0, 2000),
    payload: sub,
  };
}

export async function handle(
  req: Request,
  rpc: Rpc,
  opts?: SiteApiHandleOptions,
): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const cleanPathname = url.pathname.replace(/\/+$/, "");
  const isWooOrderWebhookPath =
    cleanPathname.endsWith("/webhooks/woocommerce/order") ||
    cleanPathname.endsWith("/woo-order");
  const route = isWooOrderWebhookPath ? "woo-order" : cleanPathname.split("/").pop();
  const cfg = await rpc("site_config");

  if (route === "woo-order" && req.method === "POST") {
    const raw = await req.text();
    // Ping-проверка WordPress при сохранении вебхука в админке WooCommerce
    if (/^webhook_id=\d+/.test(raw.trim())) {
      return json({ ok: true, ping: true });
    }

    const wooCfg = resolveWooConfig(cfg, opts?.masterKey ?? "", opts?.envOverride);
    if (!wooCfg.webhookSecret) {
      return json(
        { error: "Не задан секрет вебхука WooCommerce (WC_WEBHOOK_SECRET или Настройки → Сайт)" },
        503,
      );
    }

    const sig = req.headers.get("x-wc-webhook-signature") || "";
    if (!verifyWooWebhookSignature(raw, sig, wooCfg.webhookSecret)) {
      await opts?.onWooLog?.({
        direction: "WC→CRM",
        event: "Вебхук заказа WooCommerce",
        status: "ERROR",
        details: "Отклонено (401): неверная HMAC-SHA256 подпись x-wc-webhook-signature",
      }).catch(() => undefined);
      return json({ error: "Неверная подпись вебхука (x-wc-webhook-signature)" }, 401);
    }

    if (cfg.orders === false && !opts?.envOverride?.WC_WEBHOOK_SECRET && !wooCfg.siteUrl) {
      return json({ ok: false, error: "Приём заказов выключен в CRM" }, 409);
    }

    let order: any;
    try {
      order = JSON.parse(raw);
    } catch {
      return json({ error: "Ожидается JSON заказа WooCommerce" }, 400);
    }
    if (!order || (!order.id && !order.number)) {
      return json({ error: "В заказе отсутствует id или number" }, 400);
    }

    const numericWooId = Number(order.id);
    const incomingStatus = String(order.status || "pending").toLowerCase();
    const isCancelOrRefund = ["cancelled", "refunded", "failed"].includes(incomingStatus);

    // Проверка идемпотентности по wc_order_id до повторного создания
    const existingOrder =
      Number.isFinite(numericWooId) && numericWooId > 0 && opts?.checkOrderExists
        ? await opts.checkOrderExists(numericWooId).catch(() => null)
        : null;

    if (existingOrder && !isCancelOrRefund && existingOrder.woo_status === incomingStatus) {
      await opts?.onWooLog?.({
        direction: "WC→CRM",
        event: `Повторный вебхук заказа #${order.number || order.id}`,
        status: "OK",
        details: `Идемпотентный пропуск дубля (${existingOrder.num}, статус ${incomingStatus})`,
      }).catch(() => undefined);
      return json({
        ok: true,
        duplicate: true,
        crm_order: existingOrder.id,
        num: existingOrder.num,
        status: existingOrder.status,
        paid: existingOrder.paid,
      });
    }

    const payload = {
      ...order,
      source: "woocommerce",
      ext_id: String(order.id ?? order.number),
    };
    const crmOrderId = await rpc("site_order_upsert", { p: payload });
    const orderNumLabel = "С-" + String(order.number ?? order.id);
    const publicState = crmOrderId
      ? await rpc("site_order_public", {
          p_num: orderNumLabel,
          p_phone4: String(order.billing?.phone || ""),
        }).catch(() => null)
      : null;

    await opts?.onWooLog?.({
      direction: "WC→CRM",
      event: isCancelOrRefund
        ? `Отмена/возврат заказа #${order.number || order.id}`
        : existingOrder
          ? `Обновление заказа #${order.number || order.id}`
          : `Принят заказ #${order.number || order.id}`,
      status: "OK",
      details: isCancelOrRefund
        ? `Резерв снят (${orderNumLabel}, статус WC: ${incomingStatus})`
        : `Заказ ${orderNumLabel} сохранён и зарезервирован на складе`,
    }).catch(() => undefined);

    return json({
      ok: true,
      duplicate: Boolean(existingOrder),
      crm_order: crmOrderId,
      num: publicState ? publicState.num : orderNumLabel,
      status: publicState ? publicState.status : isCancelOrRefund ? "cancelled" : "new",
      paid: publicState ? publicState.paid : Boolean(order.paid || ["processing", "completed"].includes(incomingStatus)),
    });
  }

  if (!cfg.api_key) return json({ error: "Обмен с сайтом не настроен: создайте ключ в CRM (Настройки → Сайт)" }, 503);
  const apiKey = req.headers.get("x-api-key") || url.searchParams.get("key") || "";
  const authed = safeEq(apiKey, cfg.api_key);
  const f = fieldsOf(cfg);
  const P = url.searchParams;

  if (req.method === "GET" && ["catalog", "product", "categories", "feed"].includes(route || "")) {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    const items = (await rpc("site_feed", { p_ids: null }) as any[]).filter((i) => i.visible).map((i) => shape(i, f));
    if (route === "feed") return json({ updated_at: new Date().toISOString(), count: items.length, items }, 200, true);
    if (route === "product") {
      const it = items.find((i: any) =>
        (P.get("slug") && i.slug === P.get("slug")) ||
        (P.get("sku") && i.sku === P.get("sku")) ||
        (P.get("id") && (i.id === P.get("id") || i.product_id === P.get("id") || i.unit_id === P.get("id"))) ||
        (P.get("woo_id") && String(i.woo_id ?? "") === P.get("woo_id")));
      return it ? json(it, 200, true) : json({ error: "Товар не найден или снят с продажи" }, 404);
    }
    if (route === "categories") {
      const tree: Record<string, { name: string; count: number; children: Record<string, number> }> = {};
      for (const i of items as any[]) {
        const [top, sub] = (i.category || ["Без категории"]) as string[];
        const t = (tree[top] ||= { name: top, count: 0, children: {} });
        if (i.in_stock) { t.count++; if (sub) t.children[sub] = (t.children[sub] || 0) + 1; }
        else if (sub && !(sub in t.children)) t.children[sub] = 0;
      }
      return json(Object.values(tree).map((t) => ({ name: t.name, slug: slugOf(t.name, ""), count: t.count,
        children: Object.entries(t.children).map(([name, count]) => ({ name, slug: slugOf(name, ""), count })) })), 200, true);
    }
    let list = items as any[];
    const q = norm(P.get("q")); if (q) { const w = q.split(" "); list = list.filter((i) => w.every((x) => norm([i.name, i.sku, ...(i.specs || []).map((s: any) => s.value)].join(" ")).includes(x))); }
    const cat = P.get("category"); if (cat) { const c = norm(cat); list = list.filter((i) => (i.category || []).some((x: string) => norm(x) === c || slugOf(x, "") === cat)); }
    if (P.get("in_stock") === "1") list = list.filter((i) => i.in_stock);
    const type = P.get("type"); if (type) list = list.filter((i) => i.type === type);
    const sort = P.get("sort") || "";
    if (sort === "price") list.sort((a, b) => a.price - b.price); else if (sort === "-price") list.sort((a, b) => b.price - a.price);
    else if (sort === "name") list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    else list.sort((a, b) => Number(b.in_stock) - Number(a.in_stock));
    const per = Math.min(200, Math.max(1, Number(P.get("per_page")) || 50)), page = Math.max(1, Number(P.get("page")) || 1);
    return json({ total: list.length, page, per_page: per, items: list.slice((page - 1) * per, page * per) }, 200, true);
  }

  if (req.method === "GET" && route === "tradein-catalog") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    return json(await rpc("site_tradein_catalog"), 200, true);
  }
  if (req.method === "GET" && route === "customer") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    const phone = String(P.get("phone") || "").trim();
    if (phone.replace(/\D/g, "").length < 10) return json({ error: "Укажите телефон (10 цифр)" }, 400);
    return json(await rpc("site_customer_lookup", { p_phone: phone }));
  }

  if (req.method === "GET" && route?.startsWith("provider-")) {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    if (route === "provider-lookups") return json(await rpc("site_provider_lookups"));
    if (route === "provider-catalog") {
      const offset = Math.min(Math.max(Number.parseInt(P.get("offset") || "0", 10) || 0, 0), 1000000);
      const limit = Math.min(Math.max(Number.parseInt(P.get("limit") || "100", 10) || 100, 1), 1000);
      return json(await rpc("site_provider_catalog", { p_offset: offset, p_limit: limit }));
    }
    if (route === "provider-stock") {
      const ids = String(P.get("ids") || "").split(",").filter(Boolean);
      if (!ids.length || ids.length > 100 || ids.some((x) => !x.match(UUID_RE)) || new Set(ids).size !== ids.length) {
        return json({ error: "ids: от 1 до 100 разных UUID" }, 400);
      }
      return json({ observedAt: new Date().toISOString(), items: await rpc("site_provider_stock", { p_ids: ids }) });
    }
  }

  if (req.method === "GET" && route === "order-status") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    if (!(await rpc("api_throttle_hit", { p_key: "order:" + String(P.get("num") || "").toUpperCase(), p_limit: 20, p_window_s: 3600 }))) {
      return json({ error: "Слишком много попыток. Попробуйте через час или позвоните в магазин" }, 429);
    }
    const r = await rpc("site_order_public", { p_num: P.get("num") || "", p_phone4: P.get("phone") || "" });
    return r ? json(r) : json({ error: "Заказ не найден" }, 404);
  }
  if (req.method === "POST" && route === "order-cancel") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    let b: any; try { b = await req.json(); } catch { return json({ error: "Ожидается JSON" }, 400); }
    const extId = String(b?.ext_id ?? b?.id ?? b?.num ?? "").trim();
    if (!extId) return json({ error: "Укажите id или num заказа" }, 400);
    const r = await rpc("site_order_cancel_ext", { p_source: String(b?.source || "site"), p_ext_id: extId, p_reason: b?.reason ? String(b.reason).slice(0, 300) : null });
    return r ? json({ ok: true, ...r }) : json({ error: "Заказ не найден" }, 404);
  }
  if (req.method === "POST" && route === "order-payment") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    let b: any; try { b = await req.json(); } catch { return json({ error: "Ожидается JSON" }, 400); }
    const extId = String(b?.ext_id ?? b?.id ?? b?.num ?? "").trim();
    if (!extId) return json({ error: "Укажите id или num заказа" }, 400);
    const r = await rpc("site_order_set_paid", {
      p_source: String(b?.source || "site"),
      p_ext_id: extId,
      p_paid: b?.paid !== false,
      p_payment: b?.payment ? String(b.payment).slice(0, 120) : null,
    });
    return r ? json({ ok: true, ...r }) : json({ error: "Заказ не найден" }, 404);
  }

  if (req.method === "POST" && ["inquiry", "tradein", "preorder", "lead"].includes(route || "")) {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    if (cfg.inquiries === false) return json({ ok: false, error: "Приём заявок с сайта выключен в CRM" }, 409);
    let b: any; try { b = await req.json(); } catch { return json({ error: "Ожидается JSON заявки" }, 400); }
    const defaultKind = route === "tradein" ? "trade_in" : route === "preorder" ? "preorder" : "callback";
    const inq = normalizeInquiry(b, defaultKind);
    if (String(inq.customer.phone).replace(/\D/g, "").length < 10) {
      return json({ error: "Нужен телефон клиента (customer.phone, не менее 10 цифр)" }, 400);
    }
    const r = await rpc("site_inquiry_upsert", { p: inq });
    return json({ ok: true, ...r });
  }
  if (req.method === "GET" && route === "inquiry-status") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    const extId = P.get("id") || P.get("ext_id") || "";
    if (extId) {
      const r = await rpc("site_inquiry_public", { p_num: "", p_phone4: "", p_source: P.get("source") || "", p_ext_id: extId });
      return r ? json(r) : json({ error: "Заявка не найдена" }, 404);
    }
    const num = String(P.get("num") || "");
    if (!(await rpc("api_throttle_hit", { p_key: "inq:" + num.toUpperCase(), p_limit: 20, p_window_s: 3600 }))) {
      return json({ error: "Слишком много попыток. Попробуйте через час или позвоните в магазин" }, 429);
    }
    const r = await rpc("site_inquiry_public", { p_num: num, p_phone4: P.get("phone") || "", p_source: null, p_ext_id: null });
    return r ? json(r) : json({ error: "Заявка не найдена" }, 404);
  }

  if (req.method === "GET" && route === "repair-status") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    if (!(await rpc("api_throttle_hit", { p_key: "repair:" + String(P.get("num") || "").toUpperCase(), p_limit: 20, p_window_s: 3600 }))) {
      return json({ error: "Слишком много попыток. Попробуйте через час или позвоните в магазин" }, 429);
    }
    const r = await rpc("repair_public", { p_num: P.get("num") || "", p_phone4: P.get("phone") || "" });
    if (!r) return json({ error: "Ремонт не найден — проверьте номер квитанции и последние 4 цифры телефона" }, 404);
    const L: Record<string, string> = { new: "Принят", diag: "Диагностика", approve: "Ждём вашего согласия", work: "В работе", parts: "Ждём запчасть", ready: "Готов — можно забирать", done: "Выдан", cancel: "Отказ от ремонта" };
    return json({ ...r, status_label: L[r.status] || r.status, history: (r.history || []).map((h: any) => ({ ...h, label: L[h.status] || h.status })) });
  }
  if (req.method === "GET" && route === "repair-quote") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    const r = await rpc("repair_quote", { p_num: P.get("num") || "", p_token: P.get("t") || "" });
    return r ? json(r) : json({ error: "Ссылка недействительна" }, 404);
  }
  if (req.method === "POST" && route === "repair-decide") {
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    let b: any; try { b = await req.json(); } catch { return json({ error: "Ожидается JSON" }, 400); }
    if (!["yes", "no"].includes(b?.decision)) return json({ error: "decision: yes или no" }, 400);
    try {
      const r = await rpc("repair_client_decide", { p_num: String(b.num || ""), p_token: String(b.t || ""), p_decision: b.decision, p_comment: String(b.comment || "").slice(0, 500) });
      return json({ ok: true, ...r });
    } catch (e) { return json({ error: (e as Error).message || "Не удалось сохранить решение" }, 409); }
  }

  if (route === "order" && req.method === "POST") {
    const raw = await req.text();
    if (!authed) return json({ error: "Неверный ключ" }, 401);
    if (!cfg.orders) return json({ ok: false, error: "Приём заказов выключен в CRM" }, 409);
    let order: any;
    try { order = JSON.parse(raw); } catch { return json({ error: "Ожидается JSON заказа" }, 400); }
    if (!order || (!order.id && !order.number && !order.ext_id)) return json({ error: "В заказе нет id или number" }, 400);
    if (route === "order") {
      const parsedOrder = SiteSaleOrderSchema.safeParse(order);
      if (!parsedOrder.success) {
        const firstMsg = parsedOrder.error.issues[0]?.message || "Проверьте данные заказа";
        return json({
          error: firstMsg,
          issues: parsedOrder.error.issues.map((iss: { path: (string | number)[]; message: string }) => ({
            path: iss.path.join("."),
            message: iss.message,
          })),
        }, 400);
      }
      const cart = order.cart;
      order = normalizeOrder(order);
      if (cart !== undefined) {
        if (!Array.isArray(cart) || !cart.length || cart.length > 100 ||
            cart.some(i => !i || !(i.sku || i.product_id || i.unit_id) ||
              !Number.isSafeInteger(i.qty) || i.qty < 1 ||
              [i.product_id, i.unit_id].some(id => id != null && !UUID_RE.test(id)) ||
              (i.price != null && (!Number.isFinite(i.price) || i.price <= 0))) ||
            String(order.billing?.phone || "").replace(/\D/g, "").length < 10) {
          return json({ error: "Проверьте корзину и телефон" }, 400);
        }
        try {
          return json(await rpc("site_checkout", { p: order, p_cart: cart }));
        } catch (e) {
          const message = String((e as Error).message);
          if (/Цена изменилась|Товар недоступен|Номер заказа уже использован|Корзина недоступна/.test(message))
            return json({ error: message.split(": ").pop() }, 409);
          throw e;
        }
      }
      if (!order.line_items.length) return json({ error: "В заказе нет товаров (items)" }, 400);
      if (String(order.billing.phone).replace(/\D/g, "").length < 10) return json({ error: "Нужен телефон покупателя (customer.phone)" }, 400);
    } else {
      order = { ...order, source: "woocommerce", ext_id: String(order.id ?? order.number) };
    }
    const id = await rpc("site_order_upsert", { p: order });
    const st = id ? await rpc("site_order_public", { p_num: "С-" + order.number, p_phone4: String(order.billing?.phone || "") }) : null;
    return json({ ok: true, crm_order: id, num: st ? st.num : ("С-" + order.number), status: st ? st.status : "new", paid: st ? st.paid : Boolean(order.paid) });
  }

  return json({
    error: "Неизвестный адрес. Доступно: GET catalog, product, categories, tradein-catalog, customer, order-status, inquiry-status, repair-status, repair-quote, feed, provider-lookups, provider-catalog, provider-stock; POST order, order-cancel, order-payment, inquiry, tradein, preorder, lead, woo-order, repair-decide",
  }, 404);
}