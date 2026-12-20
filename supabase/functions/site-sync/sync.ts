import { deliverPhotos, imageSources } from "./photos.ts";
export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<any>;
export type Woo = (method: string, path: string, body?: unknown) => Promise<any>;

export type FeedItem = {
  kind: "product" | "unit"; crm_id: string; unit_id?: string; product_id: string; woo_id: number | null;
  sku: string; barcode?: string | null; name: string; price: number; old_price?: number | null; qty: number;
  visible: boolean; categories: string[]; brand?: string; model?: string; memory?: string;
  color?: string; condition?: string; battery?: number | null; kit?: string; diagnostics?: string | null;
  used?: Record<string, unknown>; attrs?: Record<string, unknown>; description?: string | null;
  photos?: string[]; warranty?: number | null; warehouses?: { id: string; name: string; qty: number }[];
};

import { DEFAULT_FIELDS, fieldsOf, shape, type Fields } from "./shape.ts";
export { DEFAULT_FIELDS, fieldsOf, type Fields };

export function wooClient(baseUrl: string, key: string, secret: string, fetcher: typeof fetch = fetch): Woo {
  const root = baseUrl.replace(/\/+$/, "") + "/wp-json/wc/v3/";
  const auth = "Basic " + btoa(key + ":" + secret);
  return async (method, path, body) => {
    const r = await fetcher(root + path, {
      method, headers: { Authorization: auth, "Content-Type": "application/json", Accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!r.ok) throw new Error(`WooCommerce ${r.status}: ${(data && data.message) || String(text).slice(0, 200)}`);
    return data;
  };
}

const USED_LABELS: Record<string, string> = {
  cycles: "Циклы зарядки", body: "Корпус", screen: "Экран", repair: "Ремонт", parts: "Заменённые детали",
  faceid: "Face ID / Touch ID", truetone: "True Tone", icloud: "iCloud", simlock: "Привязка к оператору",
  region: "Регион", defects: "Особенности",
};
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

const USED_ATTR: Record<string, string> = { cycles: "Циклы зарядки", body: "Корпус", screen: "Экран", repair: "Ремонт", faceid: "Face ID / Touch ID", truetone: "True Tone", region: "Регион" };
export function attributes(it: FeedItem, f: Fields = DEFAULT_FIELDS, globals?: Map<string, number>) {
  const a: { id?: number; name?: string; options: string[]; visible: boolean }[] = [];
  const seen = new Set<string>();
  const add = (on: boolean, name: string, v: unknown) => {
    if (!on || v === null || v === undefined) return;
    const val = Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "да" : "нет") : String(v);
    if (!val.trim() || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    const gid = f.global_attrs && globals ? globals.get(name.toLowerCase()) : undefined;
    a.push(gid ? { id: gid, options: [val], visible: true } : { name, options: [val], visible: true });
  };
  const A = f.attrs;
  add(A.brand, "Бренд", it.brand); add(A.model, "Модель", it.model); add(A.memory, "Память", it.memory); add(A.color, "Цвет", it.color);
  add(A.condition, "Состояние", it.condition);
  add(A.warranty, "Гарантия", it.warranty ? it.warranty + " мес." : null);
  for (const [k, v] of Object.entries(it.attrs || {})) if (typeof v === "string" || typeof v === "number") add(A.extra, k, v);
  if (it.kind === "unit") {
    add(A.battery, "Ёмкость АКБ", it.battery != null ? it.battery + "%" : null); add(A.kit, "Комплект", it.kit);
    for (const [k, v] of Object.entries(it.used || {})) if (USED_ATTR[k]) add(A.used, USED_ATTR[k], v);
  }
  return a;
}

export function unitDescription(it: FeedItem) {
  const rows: string[] = [];
  if (it.condition) rows.push(`<li><b>Состояние:</b> ${esc(it.condition)}</li>`);
  if (it.battery != null) rows.push(`<li><b>Ёмкость АКБ:</b> ${esc(it.battery)}%</li>`);
  if (it.kit) rows.push(`<li><b>Комплект:</b> ${esc(it.kit)}</li>`);
  if (it.diagnostics) rows.push(`<li><b>Диагностика:</b> ${esc(it.diagnostics)}</li>`);
  for (const [k, v] of Object.entries(it.used || {})) {
    const val = Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "да" : "нет") : v;
    if (val !== "" && val != null && USED_LABELS[k]) rows.push(`<li><b>${USED_LABELS[k]}:</b> ${esc(val)}</li>`);
  }
  return (it.description ? `<p>${esc(it.description)}</p>` : "") + (rows.length ? `<ul>${rows.join("")}</ul>` : "") +
    "<p>Устройство прошло диагностику перед продажей.</p>";
}

async function categoryIds(woo: Woo, path: string[], cache: Map<string, number>) {
  let parent = 0; const ids: number[] = [];
  for (const name of path) {
    const key = parent + "/" + name.toLowerCase();
    let id = cache.get(key);
    if (id === undefined) {
      const found: any[] = await woo("GET", `products/categories?per_page=100&search=${encodeURIComponent(name)}`);
      const problem = "Проверьте категорию WooCommerce и её родительский раздел";
      if (!Array.isArray(found)) throw Error(problem);
      const hits = found.filter(c => String(c?.name).toLowerCase() === name.toLowerCase() && (c.parent ?? 0) === parent);
      if (hits.length > 1) throw Error(problem);
      const hit = hits[0];
      id = hit ? hit.id : (await woo("POST", "products/categories", { name, parent })).id;
      if (!Number.isSafeInteger(id) || id! <= 0) throw Error(problem);
      cache.set(key, id!);
    }
    ids.push(id!); parent = id!;
  }
  return ids.length ? [{ id: ids[ids.length - 1] }] : [];
}

export async function updatePayload(it: FeedItem, f: Fields = DEFAULT_FIELDS, ctx?: Ctx) {
  const qty = Math.max(0, Math.floor(it.qty || 0)), U = f.update;
  const p: Record<string, unknown> = {};
  if (U.price) p.regular_price = String(it.price ?? 0);
  if (U.stock) { p.manage_stock = true; p.stock_quantity = qty; p.stock_status = qty > 0 ? "instock" : "outofstock"; }
  if (U.status) {
    if (!it.visible) p.status = "draft";
    else if (it.kind === "unit") p.status = "publish";
  }
  if (U.name) p.name = it.name;
  if (U.categories && ctx) p.categories = await ctx.categories(it.categories || []);
  if (U.attributes) p.attributes = wooAttributes(it, f, ctx);
  if (U.description) p.description = descriptionOf(it);
  if (U.photos && it.photos?.length) p.images = imageSources(it);
  return p;
}
const descriptionOf = (it: FeedItem) => it.kind === "unit" ? unitDescription(it) : (it.description ? `<p>${esc(it.description)}</p>` : "");
export async function createPayload(it: FeedItem, newStatus: string, f: Fields = DEFAULT_FIELDS, ctx?: Ctx) {
  const qty = Math.max(0, Math.floor(it.qty || 0)), C = f.create;
  const p: Record<string, unknown> = {
    name: it.name, sku: it.sku, type: "simple", regular_price: String(it.price ?? 0),
    manage_stock: true, stock_quantity: qty, stock_status: qty > 0 ? "instock" : "outofstock",
    status: it.kind === "unit" ? "publish" : newStatus,
  };
  if (C.categories && ctx) p.categories = await ctx.categories(it.categories || []);
  if (C.attributes) p.attributes = wooAttributes(it, f, ctx);
  if (C.description) p.description = descriptionOf(it);
  if (C.photos && it.photos?.length) p.images = imageSources(it);
  return p;
}

export type Ctx = { categories: (path: string[]) => Promise<{ id: number }[]>; globals?: Map<string, number> | null };
function wooAttributes(it: FeedItem, f: Fields, ctx?: Ctx) {
  const values = attributes(it, f, ctx?.globals ?? undefined);
  // Local text cannot replace a global Woo filter. Keep price-only jobs independent.
  if (values.length && ctx?.globals === null) throw new Error("Не удалось загрузить атрибуты WooCommerce для фильтров каталога");
  return values;
}

export async function makeCtx(woo: Woo, f: Fields): Promise<Ctx> {
  const cache = new Map<string, number>();
  let globals: Ctx["globals"];
  if (f.global_attrs && (f.create.attributes || f.update.attributes)) {
    try {
      const list = await woo("GET", "products/attributes?per_page=100");
      if (!Array.isArray(list) || list.some((x) => !x?.name || !Number.isSafeInteger(x.id) || x.id <= 0))
        throw new Error("Некорректный справочник атрибутов WooCommerce");
      globals = new Map(list.map((x) => [String(x.name).toLowerCase(), x.id]));
    } catch { globals = null; }
  }
  return { categories: (path) => categoryIds(woo, path, cache), globals };
}

export async function cmsRequest(
  cmsRoot: string,
  path: string,
  method: string,
  bodyObj: unknown,
  cfg: any,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const fullUrl = cmsRoot.replace(/\/+$/, "") + path;
  const bodyStr = bodyObj === undefined ? undefined : JSON.stringify(bodyObj);
  const apiKey = String(cfg?.api_key || "");
  const hookSecret = String(cfg?.hook_secret || apiKey || "");
  const wooKey = String(cfg?.woo_key || "");
  const wooSecret = String(cfg?.woo_secret || "");
  const sig = await sign(hookSecret || wooSecret, bodyStr ?? "");
  const base: Record<string, string> = {
    Accept: "application/json",
    ...(bodyStr !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(apiKey ? { "X-Api-Key": apiKey, "X-ICase-Key": apiKey, "X-ICase-Token": apiKey, "X-CRM-Key": apiKey } : {}),
    "X-Icase-Signature": sig,
  };
  const attempts: { url: string; headers: Record<string, string> }[] = [];
  if (wooKey && wooSecret) {
    attempts.push({ url: fullUrl, headers: { ...base, Authorization: "Basic " + btoa(wooKey + ":" + wooSecret) } });
  }
  if (apiKey) {
    attempts.push({ url: fullUrl, headers: { ...base, Authorization: "Bearer " + apiKey } });
  }
  if (hookSecret && hookSecret !== apiKey) {
    attempts.push({
      url: fullUrl,
      headers: { ...base, Authorization: "Bearer " + hookSecret, "X-ICase-Key": hookSecret, "X-ICase-Token": hookSecret },
    });
  }
  if (wooKey && wooSecret) {
    const sep = fullUrl.includes("?") ? "&" : "?";
    attempts.push({
      url: `${fullUrl}${sep}consumer_key=${encodeURIComponent(wooKey)}&consumer_secret=${encodeURIComponent(wooSecret)}`,
      headers: base,
    });
  }
  if (!attempts.length) attempts.push({ url: fullUrl, headers: base });

  let last: Response | null = null;
  for (const att of attempts) {
    last = await fetcher(att.url, { method, headers: att.headers, body: bodyStr, redirect: "error", signal: AbortSignal.timeout(10000) });
    if (last.status !== 401 && last.status !== 403) return last;
  }
  return last!;
}

export async function pullCmsPending(rpc: Rpc, cfg: any, fetcher: typeof fetch = fetch) {
  const cmsRoot = String(cfg?.cms_url || (cfg?.mode === "woocommerce" ? cfg?.url : "") || "").trim().replace(/\/+$/, "");
  if (!cmsRoot || (!cfg.orders && cfg.inquiries === false)) return { pulled: 0, orders: 0, inquiries: 0 };
  let r = await cmsRequest(cmsRoot, "/wp-json/icase/v1/crm/pending", "POST", {}, cfg, fetcher);
  if (r.status === 405) r = await cmsRequest(cmsRoot, "/wp-json/icase/v1/crm/pending", "GET", undefined, cfg, fetcher);
  if (!r.ok) throw new Error(`CMS pending ${r.status}`);
  const raw = await r.json();
  const list: any[] = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.items)
    ? raw.items
    : Array.isArray(raw?.leads)
    ? raw.leads
    : Array.isArray(raw?.pending)
    ? raw.pending
    : Array.isArray(raw?.data)
    ? raw.data
    : [];
  if (!list.length) return { pulled: 0, orders: 0, inquiries: 0 };

  const acked: { id: string | number; crm_id: string | null; num: string | null; kind: string }[] = [];
  let ordersCount = 0;
  let inquiriesCount = 0;

  for (const item of list) {
    const extId = String(item?.id ?? item?.lead_id ?? "").trim();
    if (!extId) continue;
    const rawKind = String(item?.kind || item?._icase_kind || item?.meta?._icase_kind || "").toLowerCase();
    const items = Array.isArray(item?.items) ? item.items : (Array.isArray(item?.cart) ? item.cart : []);
    const customer = {
      name: item?.customer?.name || item?.name || item?.client_name || item?.meta?.name || "",
      phone: item?.customer?.phone || item?.phone || item?.tel || item?.client_phone || item?.meta?.phone || item?.payload?.phone || "",
      email: item?.customer?.email || item?.email || item?.meta?.email || "",
    };
    const phoneDigits = String(customer.phone || "").replace(/\D/g, "");
    if (phoneDigits.length < 10) continue;

    const isOrder = (rawKind === "order" || rawKind === "cart" || (items.length > 0 && !["trade_in", "calc", "quote", "service", "repair", "preorder"].includes(rawKind)));
    if (isOrder && (!cfg.orders || !items.length || items.some((it: any) => {
      const n = Number(it?.qty ?? it?.quantity ?? 1);
      return !it || !Number.isSafeInteger(n) || n < 1;
    }))) continue;
    if (isOrder) {
      const [first, ...rest] = String(customer.name || "").trim().split(/\s+/);
      const lineItems = items.map((it: any, idx: number) => {
        const qty = Number(it.qty ?? it.quantity ?? 1);
        const price = Number(it.price || 0);
        return {
          id: idx + 1,
          sku: String(it.sku || "").trim(),
          product_id: /^\d+$/.test(String(it.woo_id || "")) ? Number(it.woo_id) : 0,
          crm_product_id: it.product_id || null,
          crm_unit_id: it.unit_id || null,
          quantity: qty,
          total: String(Math.round(price * qty * 100) / 100),
          name: String(it.name || it.title || it.sku || "Товар"),
        };
      });
      const total = item.total != null ? Number(item.total) : lineItems.reduce((a: number, x: any) => a + Number(x.total), 0);
      const crmOrderId = await rpc("site_order_upsert", {
        p: {
          _custom_site: true,
          source: "cms",
          ext_id: extId,
          id: extId,
          number: String(item.number || extId),
          paid: Boolean(item.paid),
          status: item.paid ? "processing" : "pending",
          billing: { first_name: first || "", last_name: rest.join(" "), phone: String(customer.phone || ""), email: String(customer.email || "") },
          shipping: { city: String(item.city || ""), address_1: String(item.address || "") },
          shipping_lines: item.delivery ? [{ method_title: String(item.delivery) }] : [],
          payment_method_title: String(item.payment || ""),
          customer_note: String(item.comment || item.note || ""),
          total: String(Math.round(total * 100) / 100),
          trade_in: item.trade_in && typeof item.trade_in === "object" ? item.trade_in : null,
          line_items: lineItems,
        },
      });
      if (!crmOrderId) continue;
      acked.push({ id: item.id ?? extId, crm_id: crmOrderId, num: "С-" + String(item.number || extId), kind: "order" });
      ordersCount++;
    } else if (cfg.inquiries !== false) {
      const mappedKind = ["trade_in", "calc", "quote"].includes(rawKind)
        ? "trade_in"
        : ["service", "repair"].includes(rawKind)
        ? "service"
        : rawKind === "preorder"
        ? "preorder"
        : rawKind === "waitlist"
        ? "waitlist"
        : "callback";
      const res = await rpc("site_inquiry_upsert", {
        p: {
          source: "cms",
          ext_id: extId,
          kind: mappedKind,
          customer: { name: String(customer.name || ""), phone: String(customer.phone || ""), email: String(customer.email || "") },
          title: String(item.title || item.device || item.model || item.service_name || ""),
          sku: item.sku ? String(item.sku) : null,
          product_id: item.product_id ? String(item.product_id) : null,
          unit_id: item.unit_id ? String(item.unit_id) : null,
          estimate: item.estimate ?? item.quote ?? null,
          comment: String(item.comment || item.note || ""),
          payload: typeof item.payload === "object" && item.payload ? item.payload : item,
        },
      });
      if (!res?.id) continue;
      acked.push({ id: item.id ?? extId, crm_id: res?.id || null, num: res?.num || null, kind: mappedKind });
      inquiriesCount++;
    }
  }

  if (acked.length) {
    const ackIds = acked.map((x) => x.id);
    const ackRes = await cmsRequest(
      cmsRoot,
      "/wp-json/icase/v1/crm/ack",
      "POST",
      { ids: ackIds, lead_ids: ackIds, ack: ackIds, results: acked },
      cfg,
      fetcher,
    );
    if (!ackRes.ok) throw new Error(`CMS ack ${ackRes.status}`);
  }

  return { pulled: acked.length, orders: ordersCount, inquiries: inquiriesCount };
}

// Check the saved Woo IDs before any price, stock or visibility write.
// A restored store may reuse an ID for another variant.
async function linkedSkus(woo: Woo, feed: FeedItem[]) {
  const ids = [...new Set(feed.map(it => it.woo_id).filter((id): id is number => id !== null && Number.isSafeInteger(id) && id > 0))];
  const skus = new Map<number, unknown>();
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    const rows = await woo("GET", `products?include=${part.join(",")}&per_page=100&status=any&_fields=id,sku`);
    if (!Array.isArray(rows)) throw new Error("WooCommerce не подтвердил SKU карточек");
    for (const row of rows) {
      if (!part.includes(row?.id) || skus.has(row.id)) throw new Error("Неоднозначный ответ WooCommerce при сверке SKU");
      skus.set(row.id, row.sku);
    }
  }
  return skus;
}

export async function syncRun(rpc: Rpc, makeWoo: (cfg: any) => Woo | null, log: (m: string) => void = () => {}, fetcher: typeof fetch = fetch) {
  const cfg = await rpc("site_config");
  let cmsPull = { pulled: 0, orders: 0, inquiries: 0 };
  let cmsError = "";
  const explicitCms = Boolean(String(cfg?.cms_url || "").trim());
  if (explicitCms || ((cfg.mode || "custom") === "woocommerce" && String(cfg?.url || "").trim())) {
    try {
      cmsPull = await pullCmsPending(rpc, cfg, fetcher);
    } catch (e) {
      if (explicitCms) {
        const status = /^CMS (pending|ack) (\d{3})/.exec(String((e as Error).message));
        cmsError = status ? status[0] : "Не удалось получить или подтвердить заказы CMS";
        await rpc("site_sync_log", { p_error: cmsError });
        log(JSON.stringify({ cms_error: cmsError }));
      }
    }
  }
  const inbound = cmsError ? { error: cmsError, cms: cmsPull } : cmsPull.pulled ? { cms: cmsPull } : {};
  // Inbound CMS may run independently of outbound catalog delivery.
  if (!cfg.sync) return { jobs: 0, ...inbound, skipped: true };
  const jobs: any[] = await rpc("site_jobs_take", { p_limit: 100 });
  if (!jobs.length) return { jobs: 0, ...inbound };
  const delivery = jobs[0].delivery;
  if (delivery || cmsError) {
    const call = rpc;
    rpc = (fn, args) => {
      if (delivery && fn === "site_jobs_finish") return call("site_jobs_ack", { ...args, p_delivery: delivery });
      if (cmsError && fn === "site_sync_log" && !args?.p_error) return call(fn, { p_error: cmsError });
      return call(fn, args);
    };
  }
  if ((cfg.mode || "custom") === "custom") {
    const res = await notifySite(rpc, cfg, jobs, log, fetcher);
    return { ...inbound, ...res };
  }
  const woo = cfg.sync ? makeWoo(cfg) : null;
  if (!woo) {
    await rpc("site_jobs_finish", { p_done: [], p_failed: jobs.map((j) => ({ id: j.id, error: cfg.sync ? "Нет адреса сайта или ключей WooCommerce" : "Выгрузка на сайт выключена" })) });
    return { jobs: jobs.length, skipped: true };
  }
  const {errors, ...result} = await sendWoo(rpc,woo,jobs,cfg);
  await rpc("site_sync_log", { p_error: errors.length ? errors.slice(0,3).map(x=>x.error).join(" | ") : null });
  log(JSON.stringify(result));
  return {...result,...inbound};
}

async function sendWoo(rpc: Rpc, woo: Woo, jobs: any[], cfg: any) {
  const done: number[] = []; const failed: { id: number; error: string }[] = [];
  const f = fieldsOf(cfg);
  const stat = { created: 0, updated: 0, linked: 0, orders: 0 };

  for (const j of jobs.filter((j) => j.action === "order_status")) {
    if (!j.payload?.woo_id) { done.push(j.id); continue; }
    try { await woo("PUT", `orders/${j.payload.woo_id}`, { status: j.payload.status }); done.push(j.id); stat.orders++; }
    catch (e) { failed.push({ id: j.id, error: String((e as Error).message || e) }); }
  }

  const pj = jobs.filter((j) => j.action === "sync_product");
  const ids = [...new Set(pj.map((j) => j.payload.product_id))];
  if (ids.length) {
    const errByProduct = new Map<string, string>();
    try {
      const ctx = await makeCtx(woo, f);
      const feed: FeedItem[] = await rpc("site_feed", { p_ids: ids });
      const withPhoto = (it: FeedItem) => it.photos?.length && (f.update.photos || (!it.woo_id && f.create.photos));
      const linked = await linkedSkus(woo, feed.filter(it => !withPhoto(it)));
      const creates: { it: FeedItem; body: any }[] = []; const updates: { it: FeedItem; body: any }[] = [];
      for (const it of feed) {
        try {
          if (withPhoto(it)) {
            try {
              const action = await deliverPhotos(rpc, woo, cfg.url || "", it, f.create.photos, f.update.photos,
                existing => existing ? updatePayload(it, f, ctx) : createPayload(it, cfg.new_status || "draft", f, ctx));
              if (action) {
                stat[action]++;
                if (!it.woo_id && action === "updated") stat.linked++;
              }
            } catch (err) {
              const message = err instanceof Error && /^(Фото не подтверждено|Проверьте артикул|Проверьте ссылки|Проверьте категорию|Не удалось загрузить атрибуты)/.test(err.message)
                ? err.message : "Не удалось подтвердить фото. Сверьте карточку Woo перед повтором.";
              errByProduct.set(it.product_id, it.sku + ": " + message);
            }
            continue;
          }
          let wooId = it.woo_id;
          if (!it.sku?.trim()) throw new Error("Не указан SKU товара");
          // Imported MoySklad references encode the Woo ID instead of the public SKU.
          const imported = /^msi-woo:[^:]+:product:(\d+)$/.exec(it.sku);
          if (wooId && linked.has(wooId)) {
            if (imported ? Number(imported[1]) !== wooId : linked.get(wooId) !== it.sku)
              throw new Error(`${it.sku}: SKU карточки WooCommerce №${wooId} не совпадает. Проверьте привязку`);
          } else {
            const found = await woo("GET", `products?sku=${encodeURIComponent(it.sku)}&status=any`);
            if (!Array.isArray(found) || found.length > 1 || (found.length && (found[0]?.sku !== it.sku ||
              !Number.isSafeInteger(found[0]?.id) || found[0].id <= 0)))
              throw new Error(`${it.sku}: не удалось подтвердить точный SKU в WooCommerce`);
            if (wooId && !found.length) throw new Error(`${it.sku}: карточка WooCommerce №${wooId} не найдена. Проверьте привязку`);
            wooId = found[0]?.id ?? null;
          }
          if (wooId) updates.push({ it, body: { id: wooId, ...(await updatePayload(it, f, ctx)) } });
          else if (it.visible && (it.kind === "product" || it.qty > 0)) creates.push({ it, body: await createPayload(it, cfg.new_status || "draft", f, ctx) });
        } catch (e) { errByProduct.set(it.product_id, String((e as Error).message || e)); }
      }
      for (let i = 0; i < Math.max(creates.length, updates.length); i += 50) {
        const c = creates.slice(i, i + 50), u = updates.slice(i, i + 50);
        if (!c.length && !u.length) continue;
        const res = await woo("POST", "products/batch", { create: c.map((x) => x.body), update: u.map((x) => x.body) });
        for (let k = 0; k < c.length; k++) {
          const r = res?.create?.[k], it = c[k].it;
          if (r?.error || !Number.isSafeInteger(r?.id) || r.id <= 0 || r.sku !== it.sku) {
            errByProduct.set(it.product_id, `${it.sku}: ${r?.error?.message || r?.error?.code || "WooCommerce не подтвердил SKU новой карточки"}`);
            continue;
          }
          await rpc("site_set_woo", { p_kind: it.kind, p_id: it.crm_id, p_woo: r.id });
          stat.created++;
        }
        for (let k = 0; k < u.length; k++) {
          const { it, body } = u[k], r = res?.update?.[k];
          if (r?.error || r?.id !== body.id || (r.sku !== undefined && r.sku !== it.sku && !/^msi-woo:[^:]+:product:\d+$/.test(it.sku))) {
            errByProduct.set(it.product_id, `${it.sku}: ${r?.error?.message || r?.error?.code || "WooCommerce не подтвердил обновление"}`);
            continue;
          }
          if (it.woo_id !== body.id) {
            await rpc("site_set_woo", { p_kind: it.kind, p_id: it.crm_id, p_woo: body.id });
            stat.linked++;
          }
          stat.updated++;
        }
      }
    } catch (e) { for (const id of ids) errByProduct.set(id, String((e as Error).message || e)); }
    for (const j of pj) { const err = errByProduct.get(j.payload.product_id); if (err) failed.push({ id: j.id, error: err }); else done.push(j.id); }
  }
  for (const j of jobs) if (!["order_status", "sync_product"].includes(j.action)) done.push(j.id);

  await rpc("site_jobs_finish", { p_done: done, p_failed: failed });
  return {jobs:jobs.length,...stat,failed:failed.length,errors:failed};
}

// The single-product path never calls syncRun, polls CMS or leases a batch.
export async function sendOne(rpc: Rpc, makeWoo: (cfg: any) => Woo, product: string, stamp: string) {
  const review = { ok: false, message: "Данные изменились или очередь занята. Откройте предпросмотр заново." };
  if (!product || typeof stamp !== "string" || !/^[a-f0-9]{64}$/.test(stamp)) return review;
  const cfg = await rpc("site_config");
  if (!cfg.sync || cfg.mode !== "woocommerce" || !cfg.url || !cfg.woo_key || !cfg.woo_secret) return review;
  const view = await rpc("site_one_product", {p_product:product});
  if (!view || view.stamp !== stamp || view.url !== cfg.url || view.item.product_id !== product) return review;
  const one = await rpc("site_one_product", {p_product:product,p_confirm:stamp});
  if (!one?.delivery || one.job !== view.job || one.item.product_id !== product) return review;
  const target = makeWoo({...cfg, fields:one.fields, new_status:one.new_status});
  const job = {id:one.job,action:"sync_product",payload:{product_id:product}};
  let reason = "";
  // A prior create may have returned attachment IDs before the gallery
  // became readable. Only that recorded product may resume this delivery.
  let verifiedId = one.item.woo_id;
  const scoped: Rpc = async (fn, args) => {
    if (fn === "site_feed") return [one.item];
    if (fn === "site_jobs_finish") {
      const failure = (args?.p_failed as {error:string}[])?.[0];
      if (failure) reason = failure.error;
      return rpc("site_jobs_ack", {...args,p_delivery:one.delivery});
    }
    if (fn === "site_photo_state") {
      const state = await rpc(fn,args);
      if (!verifiedId && state?.woo && state.media?.length) verifiedId = state.woo;
      return state;
    }
    if (fn === "site_set_woo") return rpc(fn,args);
    throw Error("Операция вне выбранной карточки");
  };
  const start = performance.now();
  const woo: Woo = async (method,path,body) => {
    if (performance.now()-start >= 240000) throw Error("Истекло время проверки Woo");
    if (method !== "GET" && path !== "products" && path !== "products/batch" && path !== "products/"+verifiedId)
      throw Error("Сначала сверьте категорию WooCommerce");
    const r = await target(method,path,body);
    if (performance.now()-start >= 240000) throw Error("Сверьте результат в Woo перед повтором");
    if (path.startsWith("products?sku=") && (one.item.woo_id || (r?.length && r[0].id !== verifiedId)))
      throw Error("Проверьте привязку SKU в WooCommerce");
    return r;
  };
  const result = await sendWoo(scoped,woo,[job],{...cfg,fields:one.fields,new_status:one.new_status});
  const ok = !result.failed && result.created + result.updated === 1;
  return {ok, message: ok ? "Woo подтвердил запись карточки. Проверьте её на витрине." :
    /фото/i.test(reason) ? "Фото не подтверждено. Сверьте галерею Woo по артикулу." :
    "Отправка не подтверждена. Проверьте очередь и привязку товара в Woo."};
}

export async function sign(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  let s = ""; for (const b of sig) s += String.fromCharCode(b);
  return btoa(s);
}
export async function postHook(cfg: any, payload: unknown, fetcher: typeof fetch = fetch) {
  const body = JSON.stringify(payload);
  const r = await fetcher(cfg.hook_url, { method: "POST", signal: AbortSignal.timeout(15000), redirect: "error", body, headers: { "Content-Type": "application/json",
    "X-Icase-Event": String((payload as any).event || ""), "X-Icase-Signature": await sign(cfg.hook_secret || "", body) } });
  if (!r.ok) throw new Error(`Сайт ответил ${r.status}`);
  return true;
}
export async function notifySite(rpc: Rpc, cfg: any, jobs: any[], log: (m: string) => void = () => {}, fetcher: typeof fetch = fetch) {
  const f = fieldsOf(cfg);
  const ids = [...new Set(jobs.filter((j) => j.action === "sync_product").map((j) => j.payload.product_id))];
  const orders = jobs.filter((j) => j.action === "order_status").map((j) => ({
    id: j.payload.id ?? j.payload.ext_id ?? j.payload.woo_id,
    ext_id: j.payload.ext_id ?? null,
    woo_id: j.payload.woo_id ?? null,
    num: j.payload.num ?? null,
    source: j.payload.source ?? "site",
    status: j.payload.status,
    crm_status: j.payload.crm_status ?? null,
    paid: j.payload.paid ?? null,
  }));
  const inquiries = jobs.filter((j) => j.action === "inquiry_status").map((j) => ({
    id: j.payload.id ?? j.payload.ext_id ?? j.payload.inquiry_id,
    inquiry_id: j.payload.inquiry_id ?? null,
    ext_id: j.payload.ext_id ?? null,
    num: j.payload.num ?? null,
    source: j.payload.source ?? "site",
    kind: j.payload.kind,
    status: j.payload.status,
    final_estimate: j.payload.final_estimate ?? null,
    manager_note: j.payload.manager_note ?? null,
    deal_num: j.payload.deal_num ?? null,
    repair_num: j.payload.repair_num ?? null,
    preorder_num: j.payload.preorder_num ?? null,
    waitlist_id: j.payload.waitlist_id ?? null,
  }));
  const all = jobs.map((j) => j.id);
  try {
    if (!cfg.hook_url || !cfg.hook_secret) throw Error("Укажите адрес и секрет уведомлений сайта");
    const feed: any[] = ids.length ? await rpc("site_feed", { p_ids: ids }) : [];
    const products = feed.map((i) => shape(i, f));
    await postHook(cfg, {
      event: "catalog.updated",
      at: new Date().toISOString(),
      products: products.filter((p: any) => p.visible),
      removed: products.filter((p: any) => !p.visible).map((p: any) => ({ id: p.id, sku: p.sku, slug: p.slug })),
      orders,
      inquiries,
    }, fetcher);
    await rpc("site_jobs_finish", { p_done: all, p_failed: [] });
    await rpc("site_sync_log", { p_error: null });
    log(JSON.stringify({ notified: products.length, orders: orders.length, inquiries: inquiries.length }));
    return { jobs: jobs.length, notified: true, products: products.length, orders: orders.length, inquiries: inquiries.length };
  } catch (e) {
    const err = String((e as Error).message || e);
    await rpc("site_jobs_finish", { p_done: [], p_failed: jobs.map((j) => ({ id: j.id, error: err })) });
    await rpc("site_sync_log", { p_error: err });
    return { jobs: jobs.length, notified: false, failed: jobs.length, error: err };
  }
}

export async function preview(rpc: Rpc, productId: string) {
  const cfg = await rpc("site_config");
  const ctx: Ctx = { categories: async (path) => path.length ? [{ id: 0, name: path.join(" / ") } as any] : [] };
  const feed: FeedItem[] = await rpc("site_feed", { p_ids: [productId] });
  if ((cfg.mode || "custom") === "custom") {
    const f = fieldsOf(cfg);
    return { mode: "custom", fields: f, items: feed.map(it => ({ kind: it.kind, sku: it.sku, visible: it.visible, api: shape(it, f) })) };
  }
  const snapshot = cfg.sync && cfg.woo_key && cfg.woo_secret && cfg.url
    ? await rpc("site_one_product",{p_product:productId}) : null;
  const one = snapshot && snapshot.url === cfg.url ? {
    stamp:snapshot.stamp, warehouse:snapshot.warehouse.name, sku:snapshot.item.sku,
    qty:snapshot.item.qty, host:new URL(cfg.url).host,
  } : null;
  const f = fieldsOf(one ? snapshot : cfg);
  const out = [];
  for (const it of (one ? [snapshot.item] : feed)) out.push({ kind: it.kind, sku: it.sku, woo_id: it.woo_id, visible: it.visible,
    create: await createPayload(it, (one ? snapshot : cfg).new_status || "draft", f, ctx), update: await updatePayload(it, f, ctx) });
  return { fields: f, items: out, one };
}
export async function testConnection(woo: Woo) {
  const products: any[] = await woo("GET", "products?per_page=1");
  let attrs: any[] = [];
  try { attrs = await woo("GET", "products/attributes?per_page=100"); } catch {}
  return { ok: true, sample: products && products[0] ? products[0].name : null, global_attributes: (attrs || []).map((a) => a.name) };
}

export async function linkExisting(woo: Woo, rows: { id: string; sku: string }[]) {
  const stat = { checked: rows.length, by_ms: 0, by_sku: 0, not_found: 0 };
  const links: { id: string; woo: number }[] = [];
  const msi = new Map<number, string>(), bySku = new Map<string, string>();
  for (const r of rows) {
    const m = /^msi-woo:[^:]+:product:(\d+)$/.exec(r.sku || "");
    if (m) msi.set(Number(m[1]), r.id); else if (r.sku) bySku.set(r.sku, r.id);
  }
  const ids = [...msi.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    const found: any[] = await woo("GET", `products?include=${part.join(",")}&per_page=100&status=any`);
    const ok = new Set((found || []).map((p: any) => Number(p.id)));
    for (const id of part) if (ok.has(id)) { links.push({ id: msi.get(id)!, woo: id }); stat.by_ms++; } else stat.not_found++;
  }
  const skus = [...bySku.keys()];
  for (let i = 0; i < skus.length; i += 50) {
    const part = skus.slice(i, i + 50);
    const found: any[] = await woo("GET", `products?sku=${encodeURIComponent(part.join(","))}&per_page=100&status=any`);
    const got = new Map((found || []).filter((p: any) => p.sku).map((p: any) => [String(p.sku), Number(p.id)]));
    for (const s of part) { const w = got.get(s); if (w) { links.push({ id: bySku.get(s)!, woo: w }); stat.by_sku++; } else stat.not_found++; }
  }
  return { stat, links };
}
