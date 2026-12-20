import { createClient } from "npm:@supabase/supabase-js@2";
import { cmsRequest, linkExisting, postHook, preview, sendOne, syncRun, testConnection, wooClient } from "./sync.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-token" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const rpc = async (fn: string, args?: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, args || {});
    if (error) throw new Error(fn + ": " + error.message);
    return data;
  };
  const token = req.headers.get("x-cron-token");
  let allowed = token ? await rpc("site_check_cron", { p_token: token }) : false;
  if (!allowed) {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (jwt) {
      const { data } = await db.auth.getUser(jwt);
      if (data && data.user) {
        const { data: st } = await db.from("staff").select("role,is_active").eq("id", data.user.id).maybeSingle();
        allowed = !!st && st.is_active !== false && ["owner", "manager"].includes(st.role);
      }
    }
  }
  if (!allowed) return json({ error: "Нет доступа" }, 401);
  let body: any = {};
  try { body = await req.json(); } catch {
    if (!token) return json({error:"Проверьте параметры обмена"},400);
  }
  if (body && Object.hasOwn(body,"one")) {
    if (token || !body.preview || typeof body.preview !== "string") return json({error:"Нужен ручной предпросмотр"},400);
    try {
      const signal = AbortSignal.timeout(240000);
      return json(await sendOne(rpc, cfg => wooClient(cfg.url,cfg.woo_key,cfg.woo_secret,
        (url,init) => fetch(url,{...init,signal})),body.preview,body.one));
    } catch {
      return json({ok:false,message:"Нет подтверждения. Сверьте карточку и очередь перед повтором."});
    }
  }
  try {
    if (body && body.preview) return json(await preview(rpc, String(body.preview)));
    if (body && body.link) {
      const cfg = await rpc("site_config");
      if (!cfg.url || !cfg.woo_key || !cfg.woo_secret) return json({ error: "Не заданы адрес сайта или ключи WooCommerce" }, 400);
      const { data: rows, error } = await db.from("products").select("id,sku").is("woo_id", null).not("sku", "is", null).eq("is_archived", false);
      if (error) throw new Error(error.message);
      const r = await linkExisting(wooClient(cfg.url, cfg.woo_key, cfg.woo_secret), rows || []);
      for (const l of r.links) await rpc("site_set_woo", { p_kind: "product", p_id: l.id, p_woo: l.woo });
      return json({ ok: true, ...r.stat });
    }
    if (body && body["test"]) {
      const cfg = await rpc("site_config");
      let cmsNote = "";
      let cmsOk = false;
      const cmsRoot = String(cfg.cms_url || (cfg.mode === "woocommerce" ? cfg.url : "") || "").trim().replace(/\/+$/, "");
      if (cmsRoot) {
        try {
          const r = await cmsRequest(cmsRoot, "/wp-json/icase/v1/connection", "GET", undefined, cfg);
          if (r.ok) {
            cmsOk = true;
            cmsNote = " Мост заявок icase-bridge подключён.";
          } else if ((cfg.mode || "custom") === "custom" && cfg.cms_url) {
            return json({ ok: false, error: `CMS ответила ${r.status}` });
          } else if (r.status !== 404) {
            cmsNote = ` Мост icase-bridge ответил ${r.status} (проверьте ключ CRM в настройках плагина WordPress).`;
          }
        } catch (e) {
          if ((cfg.mode || "custom") === "custom" && cfg.cms_url) {
            return json({ ok: false, error: String((e as Error).message || e) });
          }
        }
      }
      if ((cfg.mode || "custom") === "custom") {
        if (!cfg.hook_url) {
          return json({ ok: true, mode: "custom", cms: cmsOk, note: ("Адрес уведомлений сайта не задан — сайт обновит данные по таймеру кэша." + cmsNote).trim() });
        }
        try {
          await postHook(cfg, { event: "ping", at: new Date().toISOString() });
          return json({ ok: true, mode: "custom", hook: true, cms: cmsOk, cms_note: cmsNote });
        } catch (e) {
          return json({ ok: false, error: String((e as Error).message || e) });
        }
      }
      if (!cfg.url || !cfg.woo_key || !cfg.woo_secret) return json({ ok: false, error: "Не заданы адрес сайта или ключи WooCommerce" });
      try {
        const wooRes = await testConnection(wooClient(cfg.url, cfg.woo_key, cfg.woo_secret));
        return json({ ...wooRes, cms: cmsOk, cms_note: cmsNote });
      } catch (e) { return json({ ok: false, error: String((e as Error).message || e) }); }
    }
    let total = { jobs: 0 } as Record<string, unknown>;
    for (let i = 0; i < 5; i++) {
      const r = await syncRun(rpc, (cfg) => cfg.url && cfg.woo_key && cfg.woo_secret ? wooClient(cfg.url, cfg.woo_key, cfg.woo_secret) : null, console.log);
      total = { ...r, jobs: Number(total.jobs) + Number(r.jobs) };
      if (!r.jobs || (r as any).skipped || Number(r.jobs) < 100) break;
    }
    return json(total);
  } catch (e) {
    await rpc("site_sync_log", { p_error: String((e as Error).message || e) }).catch(() => {});
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
