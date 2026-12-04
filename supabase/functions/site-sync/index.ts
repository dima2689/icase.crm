// Edge-функция site-sync: запускается по расписанию (pg_cron, заголовок x-cron-token)
// или вручную из CRM владельцем/управляющим (кнопка «Выгрузить сейчас»).
import { createClient } from "npm:@supabase/supabase-js@2";
import { intakeReadiness, linkExisting, postHook, preview, syncRun, testConnection, wooClient } from "./sync.ts";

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
  // кто вызывает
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
  try { body = await req.json(); } catch { body = {}; }
  try {
    if (body && body.intake === true) {
      const cfg = await rpc("site_config");
      const { data: settings, error } = await db.from("settings").select("site_warehouses,site_reserve_wh").eq("id", 1).single();
      if (error || !settings) return json({ error: "Не удалось прочитать настройки приёма" }, 500);
      const ids = [...new Set([...(settings.site_warehouses || []), settings.site_reserve_wh].filter(Boolean))];
      const { data: warehouses, error: whError } = ids.length
        ? await db.from("warehouses").select("id,is_active").in("id", ids)
        : { data: [], error: null };
      if (whError) return json({ error: "Не удалось проверить склады для сайта" }, 500);
      return json(intakeReadiness(cfg, settings, warehouses || []));
    }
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
    if (body && body.test) {
      const cfg = await rpc("site_config");
      if ((cfg.mode || "custom") === "custom") {
        if (!cfg.hook_url) return json({ ok: true, mode: "custom", note: "Адрес уведомлений сайта не задан — сайт обновит данные сам по таймеру кэша" });
        try { await postHook(cfg, { event: "ping", at: new Date().toISOString() }); return json({ ok: true, mode: "custom", hook: true }); }
        catch (e) { return json({ ok: false, error: String((e as Error).message || e) }); }
      }
      if (!cfg.url || !cfg.woo_key || !cfg.woo_secret) return json({ ok: false, error: "Не заданы адрес сайта или ключи WooCommerce" });
      try { return json(await testConnection(wooClient(cfg.url, cfg.woo_key, cfg.woo_secret))); }
      catch (e) { return json({ ok: false, error: String((e as Error).message || e) }); }
    }
    let total = { jobs: 0 } as Record<string, unknown>;
    for (let i = 0; i < 5; i++) {                       // до 500 заданий за запуск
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
