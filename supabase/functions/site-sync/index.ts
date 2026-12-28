import { createClient } from "npm:@supabase/supabase-js@2";
import { captureBackendError, initBackendTracker } from "../_shared/error-tracker.ts";
import {
  decryptExtProxySecrets,
  encryptExtProxySecrets,
  handleExtProxyHttpRequest,
  matchExtProxyPath,
} from "../_shared/extProxyHandler.ts";
import { createOfficialWooTransport } from "../_shared/wooRestClient.ts";
import {
  decryptWooSecretsFromSettings,
  encryptWooSecretsForSettings,
  extractWooSyncLog,
  prependWooSyncLog,
  resolveWooConfig,
  WooSyncService,
  type WooSyncItemInput,
  type WooSyncLogEntry,
  type WooUnmatchedItem,
} from "../_shared/wooSyncService.ts";
import {
  cmsRequest,
  linkExisting,
  postHook,
  preview,
  syncRun,
  testConnection,
  wooClient,
} from "./sync.ts";

initBackendTracker();

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, content-disposition, x-client-info, x-cron-token",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), {
    status: s,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });

function maskSecretPreview(secret: string): string {
  const s = secret.trim();
  if (!s) return "";
  if (s.length <= 8) return "••••••••";
  return `${s.slice(0, 5)}••••${s.slice(-4)}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const rpc = async (fn: string, args?: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, args || {});
    if (error) throw new Error(fn + ": " + error.message);
    return data;
  };

  // Авторизация проверяется ДО чтения тела запроса, чтобы бинарные потоки /ext/wp-media и /ext/telegram не повреждались
  const cronToken = req.headers.get("x-cron-token");
  const isCronAllowed = cronToken ? Boolean(await rpc("site_check_cron", { p_token: cronToken })) : false;

  let staffRole: string | null = null;
  let isAuthenticated = false;
  if (!isCronAllowed) {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (jwt) {
      const { data: userRes } = await db.auth.getUser(jwt);
      if (userRes?.user) {
        isAuthenticated = true;
        const { data: st } = await db
          .from("staff")
          .select("role,is_active")
          .eq("id", userRes.user.id)
          .maybeSingle();
        if (st && st.is_active !== false) {
          staffRole = String(st.role || "").trim().toLowerCase();
        }
      }
    }
  }

  const isAdminAllowed =
    isCronAllowed ||
    (staffRole !== null && ["owner", "admin", "superadmin", "manager"].includes(staffRole));

  const reqUrl = new URL(req.url);
  if (matchExtProxyPath(reqUrl.pathname)) {
    try {
      const [{ data: stRow }, dbSiteCfg] = await Promise.all([
        db.from("settings").select("site_fields").eq("id", 1).maybeSingle(),
        rpc("site_config").catch(() => null),
      ]);
      const siteFields = (
        stRow?.site_fields && typeof stRow.site_fields === "object" ? stRow.site_fields : {}
      ) as Record<string, unknown>;
      return await handleExtProxyHttpRequest({
        req,
        corsHeaders: cors,
        caller: {
          isAuthenticated,
          staffRole,
          isAdmin: isAdminAllowed,
        },
        siteFields,
        dbSiteConfig: (dbSiteCfg && typeof dbSiteCfg === "object" ? dbSiteCfg : null) as Record<
          string,
          any
        > | null,
        masterKey: serviceRoleKey,
      });
    } catch (e) {
      await captureBackendError(e, { fn: "site-sync:ext-proxy", req });
      return json({ error: String((e as Error).message || e) }, 502);
    }
  }

  let body: Record<string, any> = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    body = {};
  }

  const action = typeof body.action === "string" ? body.action : "";
  const isStaffProxyStatusAllowed =
    isAuthenticated && staffRole !== null && action === "ext_get_proxy_status";
  const isBackgroundStaffAllowed =
    isAdminAllowed ||
    isStaffProxyStatusAllowed ||
    (staffRole !== null && ["storekeeper", "seller"].includes(staffRole) && action === "woo_background_trigger");

  if (!isBackgroundStaffAllowed) {
    return isAuthenticated
      ? json({ error: "Нет доступа" }, 403)
      : json({ error: "Нужно войти" }, 401);
  }

  const appendLog = async (entry: Omit<WooSyncLogEntry, "id" | "at">): Promise<WooSyncLogEntry[]> => {
    const { data: stRow } = await db.from("settings").select("site_fields").eq("id", 1).maybeSingle();
    const curFields = (stRow?.site_fields && typeof stRow.site_fields === "object"
      ? stRow.site_fields
      : {}) as Record<string, unknown>;
    const updatedFields = prependWooSyncLog(curFields, entry);
    await db.from("settings").update({ site_fields: updatedFields }).eq("id", 1);
    return extractWooSyncLog(updatedFields);
  };

  /**
   * Формирует список актуальных остатков и цен из БД CRM для синхронизации с WooCommerce
   * (включая как серийные Б/У поштучно, так и новые модели / аксессуары).
   */
  const collectCrmItemsForWoo = async (
    filterProductIds?: string[],
  ): Promise<{ items: WooSyncItemInput[]; unmatchedPreview: WooUnmatchedItem[] }> => {
    const { data: stRow } = await db
      .from("settings")
      .select("site_warehouses")
      .eq("id", 1)
      .maybeSingle();

    const { data: whRows } = await db
      .from("warehouses")
      .select("id,name,kind,is_active")
      .eq("is_active", true);

    const retailWhIds = new Set<string>(
      (whRows ?? [])
        .filter((w: any) => String(w.kind || "") !== "Резерв" && !/сервис|ремонт|запчаст/i.test(String(w.name || "")))
        .map((w: any) => String(w.id)),
    );

    const configuredWhs: string[] = Array.isArray(stRow?.site_warehouses)
      ? stRow.site_warehouses.map(String).filter((id: string) => retailWhIds.has(id))
      : [];
    const effectiveWhSet = configuredWhs.length > 0 ? new Set(configuredWhs) : retailWhIds;

    const fetchAllSyncRows = async (
      buildPage: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>,
      maxRows = 25000,
    ): Promise<any[]> => {
      const pageSize = 1000;
      const out: any[] = [];
      for (let offset = 0; offset < maxRows; offset += pageSize) {
        const end = Math.min(offset + pageSize - 1, maxRows - 1);
        const { data, error } = await buildPage(offset, end);
        if (error) throw error;
        const batch = Array.isArray(data) ? data : [];
        out.push(...batch);
        if (batch.length < pageSize) break;
      }
      return out;
    };

    const [products, { data: categories }, stockRows, unitRows] = await Promise.all([
      fetchAllSyncRows((from, to) => {
        let q = db
          .from("products")
          .select("id,name,sku,barcode,price,old_price,woo_id,track_serial,condition,category_id,on_site,is_archived")
          .eq("is_archived", false)
          .order("name", { ascending: true })
          .order("id", { ascending: true });
        if (filterProductIds && filterProductIds.length > 0) {
          q = q.in("id", filterProductIds);
        }
        return q.range(from, to);
      }),
      db.from("categories").select("id,is_used,parent_id"),
      filterProductIds && filterProductIds.length > 0
        ? fetchAllSyncRows((from, to) =>
            db
              .from("stock")
              .select("product_id,warehouse_id,qty")
              .in("product_id", filterProductIds)
              .order("product_id", { ascending: true })
              .order("warehouse_id", { ascending: true })
              .range(from, to),
          )
        : fetchAllSyncRows((from, to) =>
            db
              .from("stock")
              .select("product_id,warehouse_id,qty")
              .order("product_id", { ascending: true })
              .order("warehouse_id", { ascending: true })
              .range(from, to),
          ),
      filterProductIds && filterProductIds.length > 0
        ? fetchAllSyncRows((from, to) =>
            db
              .from("units")
              .select("id,product_id,imei,serial_no,warehouse_id,status,condition,price,woo_id,on_site")
              .in("product_id", filterProductIds)
              .order("id", { ascending: true })
              .range(from, to),
          )
        : fetchAllSyncRows((from, to) =>
            db
              .from("units")
              .select("id,product_id,imei,serial_no,warehouse_id,status,condition,price,woo_id,on_site")
              .order("id", { ascending: true })
              .range(from, to),
          ),
    ]);

    const catById = new Map<string, { is_used: boolean; parent_id: string | null }>();
    for (const c of categories ?? []) {
      catById.set(String(c.id), {
        is_used: Boolean(c.is_used),
        parent_id: c.parent_id ? String(c.parent_id) : null,
      });
    }

    const isUsedCategory = (catId: string | null | undefined): boolean => {
      if (!catId) return false;
      const cat = catById.get(String(catId));
      if (!cat) return false;
      if (cat.is_used) return true;
      if (cat.parent_id) return Boolean(catById.get(cat.parent_id)?.is_used);
      return false;
    };

    const stockQtyByProduct = new Map<string, number>();
    for (const st of stockRows ?? []) {
      if (!effectiveWhSet.has(String(st.warehouse_id))) continue;
      const pid = String(st.product_id);
      stockQtyByProduct.set(pid, (stockQtyByProduct.get(pid) ?? 0) + Math.max(0, Number(st.qty) || 0));
    }

    const unitsByProduct = new Map<string, any[]>();
    for (const u of unitRows ?? []) {
      const pid = String(u.product_id);
      const list = unitsByProduct.get(pid) ?? [];
      list.push(u);
      unitsByProduct.set(pid, list);
    }

    const items: WooSyncItemInput[] = [];
    const unmatchedPreview: WooUnmatchedItem[] = [];

    for (const p of products ?? []) {
      const pid = String(p.id);
      const prodUnits = unitsByProduct.get(pid) ?? [];
      const trackSerial = Boolean(p.track_serial);
      const condText = String(p.condition ?? "").toLowerCase();
      const isUsedProd =
        isUsedCategory(p.category_id ? String(p.category_id) : null) ||
        condText.startsWith("б/у") ||
        condText.includes("бу");

      if (trackSerial && isUsedProd && prodUnits.some((u) => u.woo_id != null)) {
        for (const u of prodUnits) {
          const unitInStock =
            String(u.status) === "in_stock" &&
            u.on_site !== false &&
            effectiveWhSet.has(String(u.warehouse_id));
          const unitSku = `U-${String(u.imei || u.serial_no || String(u.id).slice(0, 8)).trim()}`;
          if (!u.woo_id && !unitInStock) continue;
          items.push({
            kind: "unit",
            crmId: String(u.id),
            productId: pid,
            unitId: String(u.id),
            wooId: u.woo_id != null ? Number(u.woo_id) : null,
            sku: unitSku,
            name: String(p.name || "Устройство Б/У"),
            price: Number(u.price ?? p.price ?? 0),
            oldPrice: p.old_price != null ? Number(p.old_price) : null,
            qty: unitInStock ? 1 : 0,
            visible: p.on_site !== false || u.woo_id != null,
            isSerializedUsed: true,
          });
        }
      }

      const rawSku = String(p.sku || p.barcode || "").trim();
      const activeSerialCount = prodUnits.filter(
        (u) => String(u.status) === "in_stock" && effectiveWhSet.has(String(u.warehouse_id)),
      ).length;
      const qty = trackSerial ? activeSerialCount : (stockQtyByProduct.get(pid) ?? 0);
      const wooId = p.woo_id != null ? Number(p.woo_id) : null;

      items.push({
        kind: "product",
        crmId: pid,
        productId: pid,
        wooId,
        sku: rawSku,
        name: String(p.name || "Товар"),
        price: Number(p.price ?? 0),
        oldPrice: p.old_price != null ? Number(p.old_price) : null,
        qty,
        visible: true,
        isSerializedUsed: trackSerial && isUsedProd,
      });

      if (!wooId) {
        unmatchedPreview.push({
          crmId: pid,
          productId: pid,
          kind: "product",
          name: String(p.name || "Товар"),
          sku: rawSku,
          price: Number(p.price ?? 0),
          qty,
          reason: rawSku ? "not_found_in_wc" : "empty_sku",
        });
      }
    }

    unmatchedPreview.sort(
      (a, b) =>
        (b.qty > 0 ? 1 : 0) - (a.qty > 0 ? 1 : 0) ||
        b.qty - a.qty ||
        a.name.localeCompare(b.name, "ru"),
    );
    return { items, unmatchedPreview };
  };

  try {
    // ── 1. Состояние админки Настройки -> Сайт (WooCommerce) ──
    if (action === "woo_get_admin_state") {
      if (!isAdminAllowed) return json({ error: "Нет доступа" }, 403);
      const cfg = await rpc("site_config");
      const resolved = resolveWooConfig(cfg, serviceRoleKey);
      const logs = extractWooSyncLog(cfg?.fields);
      const { unmatchedPreview } = await collectCrmItemsForWoo();
      const [{ count: linkedCount }, { data: siteOrders }, { data: stMeta }] = await Promise.all([
        db
          .from("products")
          .select("id", { count: "exact", head: true })
          .eq("is_archived", false)
          .not("woo_id", "is", null),
        db
          .from("site_orders")
          .select("id,woo_id,num,status,woo_status,name,phone,total,paid,problems,items,created_at")
          .order("created_at", { ascending: false })
          .limit(25),
        db
          .from("settings")
          .select("site_last_sync,site_last_error,site_sync,site_orders")
          .eq("id", 1)
          .maybeSingle(),
      ]);

      return json({
        ok: true,
        config: {
          siteUrl: resolved.siteUrl,
          hasConsumerKey: Boolean(resolved.consumerKey),
          hasConsumerSecret: Boolean(resolved.consumerSecret),
          hasWebhookSecret: resolved.hasWebhookSecret,
          consumerKeyPreview: maskSecretPreview(resolved.consumerKey),
          webhookSecretPreview: maskSecretPreview(resolved.webhookSecret),
          isConfigured: resolved.isConfigured,
          syncEnabled: Boolean(stMeta?.site_sync ?? resolved.syncEnabled),
          ordersEnabled: Boolean(stMeta?.site_orders ?? resolved.ordersEnabled),
          source: resolved.source,
          lastSyncAt: stMeta?.site_last_sync ?? null,
          lastError: stMeta?.site_last_error ?? null,
        },
        linkedCount: linkedCount ?? 0,
        unmatchedItems: unmatchedPreview.slice(0, 200),
        unmatchedTotal: unmatchedPreview.length,
        recentOrders: siteOrders ?? [],
        logs,
      });
    }

    // ── 2. Сохранение настроек подключения WooCommerce ──
    if (action === "woo_save_settings") {
      if (!isAdminAllowed) return json({ error: "Нет доступа" }, 403);
      const cfg = await rpc("site_config");
      const prevDecrypted = decryptWooSecretsFromSettings(
        cfg?.fields?._wc_encrypted_creds,
        serviceRoleKey,
      );

      const nextUrl = String(body.siteUrl ?? "").trim().replace(/\/+$/, "");
      const nextKey =
        body.consumerKey !== undefined && String(body.consumerKey).trim() !== ""
          ? String(body.consumerKey).trim()
          : prevDecrypted.consumerKey || String(cfg?.woo_key ?? "");
      const nextSecret =
        body.consumerSecret !== undefined && String(body.consumerSecret).trim() !== ""
          ? String(body.consumerSecret).trim()
          : prevDecrypted.consumerSecret || String(cfg?.woo_secret ?? "");
      const nextWebhookSecret =
        body.webhookSecret !== undefined && String(body.webhookSecret).trim() !== ""
          ? String(body.webhookSecret).trim()
          : prevDecrypted.webhookSecret;

      const syncEnabled = body.syncEnabled !== undefined ? Boolean(body.syncEnabled) : true;
      const ordersEnabled = body.ordersEnabled !== undefined ? Boolean(body.ordersEnabled) : true;

      const { data: stRow } = await db
        .from("settings")
        .select("site_fields,site_warehouses")
        .eq("id", 1)
        .maybeSingle();

      let siteWarehouses: string[] = Array.isArray(stRow?.site_warehouses)
        ? stRow.site_warehouses.map(String)
        : [];
      if (siteWarehouses.length === 0) {
        const { data: whs } = await db
          .from("warehouses")
          .select("id,name,kind,is_active")
          .eq("is_active", true);
        siteWarehouses = (whs ?? [])
          .filter(
            (w: any) =>
              String(w.kind || "") !== "Резерв" &&
              !/сервис|ремонт|запчаст/i.test(String(w.name || "")),
          )
          .map((w: any) => String(w.id));
      }

      const curFields = (stRow?.site_fields && typeof stRow.site_fields === "object"
        ? { ...stRow.site_fields }
        : {}) as Record<string, unknown>;

      curFields._wc_encrypted_creds = encryptWooSecretsForSettings(
        {
          consumerKey: nextKey,
          consumerSecret: nextSecret,
          webhookSecret: nextWebhookSecret,
        },
        serviceRoleKey,
      );

      const { error: updErr } = await db
        .from("settings")
        .update({
          site_url: nextUrl || null,
          site_mode: "woocommerce",
          site_sync: syncEnabled,
          site_orders: ordersEnabled,
          site_warehouses: siteWarehouses,
          site_fields: curFields,
        })
        .eq("id", 1);

      if (updErr) throw new Error(updErr.message);

      await appendLog({
        direction: "CRM→WC",
        event: "Сохранены настройки WooCommerce",
        status: "OK",
        details: `URL: ${nextUrl || "(из .env)"} · Выгрузка: ${syncEnabled ? "ВКЛ" : "ВЫКЛ"} · Заказы: ${ordersEnabled ? "ВКЛ" : "ВЫКЛ"}`,
      });

      return json({ ok: true });
    }

    // ── 2a. Безопасная проверка статуса серверных ключей прокси (только boolean-флаги, без секретов) ──
    if (action === "ext_get_proxy_status") {
      const { data: stRow } = await db.from("settings").select("site_fields").eq("id", 1).maybeSingle();
      const curFields = (
        stRow?.site_fields && typeof stRow.site_fields === "object" ? stRow.site_fields : {}
      ) as Record<string, unknown>;
      const stored = decryptExtProxySecrets(curFields._ext_proxy_encrypted_creds, serviceRoleKey);
      const envTg = (Deno.env.get("TELEGRAM_BOT_TOKEN") || "").trim();
      return json({
        ok: true,
        hasWpCredentials: Boolean(stored.wpUsername && stored.wpAppPassword),
        hasTelegramBotToken: Boolean(stored.telegramBotToken || envTg),
        telegramSource: stored.telegramBotToken ? "encrypted_db" : envTg ? "env" : "none",
      });
    }

    // ── 2b. Сохранение зашифрованных серверных ключей прокси (/ext/wp-media и /ext/telegram) ──
    if (action === "ext_save_proxy_secrets") {
      if (!isAdminAllowed) return json({ error: "Нет доступа" }, 403);
      const { data: stRow } = await db.from("settings").select("site_fields").eq("id", 1).maybeSingle();
      const curFields = (
        stRow?.site_fields && typeof stRow.site_fields === "object" ? stRow.site_fields : {}
      ) as Record<string, unknown>;
      const prev = decryptExtProxySecrets(curFields._ext_proxy_encrypted_creds, serviceRoleKey);
      const rawTgToken =
        typeof body.telegramBotToken === "string"
          ? body.telegramBotToken.trim().replace(/^bot(\d+:)/i, "$1")
          : "";
      const nextTelegramToken =
        body.clearTelegramBotToken === true
          ? ""
          : rawTgToken
            ? rawTgToken
            : prev.telegramBotToken;
      const merged = {
        siteUrl:
          typeof body.siteUrl === "string" && body.siteUrl.trim() ? body.siteUrl.trim() : prev.siteUrl,
        wpUsername:
          typeof body.wpUsername === "string" && body.wpUsername.trim()
            ? body.wpUsername.trim()
            : prev.wpUsername,
        wpAppPassword:
          typeof body.wpAppPassword === "string" && body.wpAppPassword.trim()
            ? body.wpAppPassword.trim()
            : prev.wpAppPassword,
        telegramBotToken: nextTelegramToken,
      };
      const nextFields = {
        ...curFields,
        _ext_proxy_encrypted_creds: encryptExtProxySecrets(merged, serviceRoleKey),
      };
      const { error: updErr } = await db
        .from("settings")
        .update({ site_fields: nextFields })
        .eq("id", 1);
      if (updErr) throw new Error(updErr.message);
      const envTg = (Deno.env.get("TELEGRAM_BOT_TOKEN") || "").trim();
      return json({
        ok: true,
        hasWpCredentials: Boolean(merged.wpUsername && merged.wpAppPassword),
        hasTelegramBotToken: Boolean(merged.telegramBotToken || envTg),
        telegramSource: merged.telegramBotToken ? "encrypted_db" : envTg ? "env" : "none",
      });
    }

    // ── 3. Тест подключения к /wp-json/wc/v3/system_status ──
    if (action === "woo_test_connection") {
      if (!isAdminAllowed) return json({ error: "Нет доступа" }, 403);
      const cfg = await rpc("site_config");
      const resolved = resolveWooConfig(cfg, serviceRoleKey);

      const testUrl = String(body.siteUrl || resolved.siteUrl || "").trim().replace(/\/+$/, "");
      const testKey = String(body.consumerKey || resolved.consumerKey || "").trim();
      const testSecret = String(body.consumerSecret || resolved.consumerSecret || "").trim();

      if (!testUrl || !testKey || !testSecret) {
        return json({
          ok: false,
          error: "Укажите URL сайта, Consumer Key и Consumer Secret (или задайте WC_* в .env)",
        });
      }

      try {
        const transport = createOfficialWooTransport({
          siteUrl: testUrl,
          consumerKey: testKey,
          consumerSecret: testSecret,
          timeoutMs: 12_000,
        });
        const service = new WooSyncService(transport);
        const res = await service.testConnection();
        await appendLog({
          direction: "CRM→WC",
          event: "Проверка подключения WooCommerce",
          status: "OK",
          details: `Успешно (${testUrl}${res.wcVersion ? `, WC ${res.wcVersion}` : ""})`,
        });
        return json({ ok: true, ...res });
      } catch (err) {
        const errMsg = String((err as Error)?.message ?? err);
        await appendLog({
          direction: "CRM→WC",
          event: "Проверка подключения WooCommerce",
          status: "ERROR",
          details: errMsg,
        });
        return json({ ok: false, error: errMsg });
      }
    }

    // ── 4. Полная ручная синхронизация остатков и цен (POST /wp-json/wc/v3/products/batch) ──
    if (action === "woo_sync_all_now") {
      if (!isAdminAllowed) return json({ error: "Нет доступа" }, 403);
      const cfg = await rpc("site_config");
      const resolved = resolveWooConfig(cfg, serviceRoleKey);
      if (!resolved.isConfigured) {
        return json(
          {
            ok: false,
            error: "Интеграция WooCommerce не настроена: укажите URL сайта и ключи API",
          },
          400,
        );
      }

      const transport = createOfficialWooTransport({
        siteUrl: resolved.siteUrl,
        consumerKey: resolved.consumerKey,
        consumerSecret: resolved.consumerSecret,
        timeoutMs: 25_000,
      });
      const service = new WooSyncService(transport);
      const { items } = await collectCrmItemsForWoo();

      const syncRes = await service.syncStockAndPrices(items, {
        onLinkedWooId: async (item, wooId) => {
          await rpc("site_set_woo", {
            p_kind: item.kind,
            p_id: item.crmId,
            p_woo: wooId,
          });
        },
      });

      const hasErr = syncRes.errors.length > 0;
      await rpc("site_sync_log", {
        p_error: hasErr ? syncRes.errors.slice(0, 2).join(" | ") : null,
      }).catch(() => undefined);

      const logs = await appendLog({
        direction: "CRM→WC",
        event: "Полная синхронизация остатков и цен",
        status: hasErr && syncRes.updatedCount === 0 ? "ERROR" : "OK",
        details: hasErr
          ? `Обновлено: ${syncRes.updatedCount}, не сопоставлено: ${syncRes.unmatchedCount}. Ошибки: ${syncRes.errors[0]}`
          : `Обновлено на сайте: ${syncRes.updatedCount} из ${syncRes.totalChecked} (не сопоставлено по SKU: ${syncRes.unmatchedCount})`,
      });

      return json({
        ok: true,
        ...syncRes,
        logs,
      });
    }

    // ── 5. Асинхронный фоновый триггер от кассы / приёмки / возврата / смены цены ──
    if (action === "woo_background_trigger") {
      const cfg = await rpc("site_config");
      const resolved = resolveWooConfig(cfg, serviceRoleKey);
      // При пустых ключах WC_* тихо выходим без ошибок!
      if (!resolved.isConfigured) {
        return json({ ok: true, skipped: true, reason: "unconfigured" });
      }
      // Если выгрузка остатков выключена и нет точечного обновления статуса интернет-заказа — не захватываем очередь integration_jobs
      if (!resolved.syncEnabled && !body.wcOrderId) {
        return json({ ok: true, skipped: true, reason: "sync_disabled" });
      }

      const transport = createOfficialWooTransport({
        siteUrl: resolved.siteUrl,
        consumerKey: resolved.consumerKey,
        consumerSecret: resolved.consumerSecret,
        timeoutMs: 12_000,
      });
      const service = new WooSyncService(transport);

      const reasonLabels: Record<string, string> = {
        receiving: "Авто-выгрузка после приёмки на склад",
        pos_sale: "Авто-выгрузка после продажи на POS-кассе",
        pos_refund: "Авто-выгрузка после возврата чека",
        price_change: "Авто-выгрузка после изменения цены",
        order_complete: "Пробитие интернет-заказа на кассе",
        order_cancel: "Отмена интернет-заказа в CRM",
      };
      const reasonKey = String(body.reason || "pos_sale");
      const eventTitle = reasonLabels[reasonKey] || "Фоновая синхронизация CRM → WooCommerce";

      let didExchange = false;
      let syncLogError: string | null = null;

      // 5a. Обратная отправка статуса заказа (PUT /wp-json/wc/v3/orders/{wc_order_id})
      if (body.wcOrderId) {
        const desiredStatus = body.orderStatus === "cancelled" ? "cancelled" : "completed";
        try {
          const ordRes = await service.updateOrderStatus(body.wcOrderId, desiredStatus);
          didExchange = true;
          await appendLog({
            direction: "CRM→WC",
            event: `${eventTitle} (#${ordRes.id})`,
            status: "OK",
            details: `Статус заказа WooCommerce #${ordRes.id} обновлён на «${ordRes.status}»`,
          });
        } catch (err) {
          const errMsg = String((err as Error)?.message ?? err);
          syncLogError = errMsg;
          didExchange = true;
          await appendLog({
            direction: "CRM→WC",
            event: `${eventTitle} (#${body.wcOrderId})`,
            status: "ERROR",
            details: errMsg,
          });
        }
      }

      // 5b. Разбираем накопленные задания integration_jobs только когда выгрузка включена
      const pendingJobs: any[] = resolved.syncEnabled
        ? await rpc("site_jobs_take", { p_limit: 50 }).catch(() => [])
        : [];
      const deliveryToken = pendingJobs[0]?.delivery;
      const doneJobIds: number[] = [];
      const failedJobs: Array<{ id: number; error: string }> = [];

      for (const j of pendingJobs.filter((x) => x.action === "order_status")) {
        if (!j.payload?.woo_id) {
          doneJobIds.push(j.id);
          continue;
        }
        try {
          await service.updateOrderStatus(
            j.payload.woo_id,
            j.payload.status === "cancelled" ? "cancelled" : "completed",
          );
          didExchange = true;
          doneJobIds.push(j.id);
        } catch (err) {
          const errMsg = String((err as Error)?.message ?? err);
          syncLogError = syncLogError || errMsg;
          didExchange = true;
          failedJobs.push({ id: j.id, error: errMsg });
        }
      }

      const explicitProductIds = Array.isArray(body.productIds)
        ? body.productIds.map(String).filter((id: string) => /^[0-9a-f-]{36}$/i.test(id))
        : [];
      const jobProductIds = pendingJobs
        .filter((x) => x.action === "sync_product" && x.payload?.product_id)
        .map((x) => String(x.payload.product_id));
      const targetProductIds = Array.from(new Set([...explicitProductIds, ...jobProductIds]));

      let updatedCount = 0;
      if (targetProductIds.length > 0 && resolved.syncEnabled) {
        const { items } = await collectCrmItemsForWoo(targetProductIds);
        const syncRes = await service.syncStockAndPrices(items, {
          onLinkedWooId: async (item, wooId) => {
            await rpc("site_set_woo", {
              p_kind: item.kind,
              p_id: item.crmId,
              p_woo: wooId,
            });
          },
        });
        updatedCount = syncRes.updatedCount;

        const hasErr = syncRes.errors.length > 0;
        for (const pj of pendingJobs.filter((x) => x.action === "sync_product")) {
          if (hasErr && syncRes.updatedCount === 0) {
            failedJobs.push({ id: pj.id, error: syncRes.errors[0] });
          } else {
            doneJobIds.push(pj.id);
          }
        }

        if (syncRes.matchedCount > 0 || hasErr) {
          didExchange = true;
          if (hasErr && syncRes.updatedCount === 0) {
            syncLogError = syncLogError || syncRes.errors[0];
          }
          await appendLog({
            direction: "CRM→WC",
            event: eventTitle,
            status: hasErr ? "ERROR" : "OK",
            details: hasErr
              ? syncRes.errors[0]
              : `Обновлено карточек в WooCommerce: ${syncRes.updatedCount}`,
          });
        }
      }

      if (pendingJobs.length > 0) {
        if (deliveryToken) {
          await rpc("site_jobs_ack", {
            p_delivery: deliveryToken,
            p_done: doneJobIds,
            p_failed: failedJobs,
          }).catch(() => undefined);
        } else {
          await rpc("site_jobs_finish", {
            p_done: doneJobIds,
            p_failed: failedJobs,
          }).catch(() => undefined);
        }
      }

      if (didExchange) {
        await rpc("site_sync_log", { p_error: syncLogError }).catch(() => undefined);
      }

      return json({ ok: true, updatedCount });
    }

    // ── Совместимость с существующими эндпоинтами и pg_cron ──
    if (body && body.preview) return json(await preview(rpc, String(body.preview)));
    if (body && body.link) {
      const cfg = await rpc("site_config");
      const resolved = resolveWooConfig(cfg, serviceRoleKey);
      if (!resolved.isConfigured) {
        return json({ error: "Не заданы адрес сайта или ключи WooCommerce" }, 400);
      }
      const { data: rows, error } = await db
        .from("products")
        .select("id,sku")
        .is("woo_id", null)
        .not("sku", "is", null)
        .eq("is_archived", false);
      if (error) throw new Error(error.message);
      const r = await linkExisting(
        wooClient(resolved.siteUrl, resolved.consumerKey, resolved.consumerSecret),
        rows || [],
      );
      for (const l of r.links) {
        await rpc("site_set_woo", { p_kind: "product", p_id: l.id, p_woo: l.woo });
      }
      return json({ ok: true, ...r.stat });
    }
    if (body && body["test"]) {
      const cfg = await rpc("site_config");
      const resolved = resolveWooConfig(cfg, serviceRoleKey);
      let cmsNote = "";
      let cmsOk = false;
      const cmsRoot = String(
        cfg.cms_url || (cfg.mode === "woocommerce" ? resolved.siteUrl : "") || "",
      )
        .trim()
        .replace(/\/+$/, "");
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
      if ((cfg.mode || "custom") === "custom" && !resolved.isConfigured) {
        if (!cfg.hook_url) {
          return json({
            ok: true,
            mode: "custom",
            cms: cmsOk,
            note: (
              "Адрес уведомлений сайта не задан — сайт обновит данные по таймеру кэша." + cmsNote
            ).trim(),
          });
        }
        try {
          await postHook(cfg, { event: "ping", at: new Date().toISOString() });
          return json({ ok: true, mode: "custom", hook: true, cms: cmsOk, cms_note: cmsNote });
        } catch (e) {
          return json({ ok: false, error: String((e as Error).message || e) });
        }
      }
      if (!resolved.isConfigured) {
        return json({ ok: false, error: "Не заданы адрес сайта или ключи WooCommerce" });
      }
      try {
        const wooRes = await testConnection(
          wooClient(resolved.siteUrl, resolved.consumerKey, resolved.consumerSecret),
        );
        return json({ ...wooRes, cms: cmsOk, cms_note: cmsNote });
      } catch (e) {
        return json({ ok: false, error: String((e as Error).message || e) });
      }
    }

    let total = { jobs: 0 } as Record<string, unknown>;
    for (let i = 0; i < 5; i++) {
      const r = await syncRun(
        rpc,
        (cfg) => {
          const resCfg = resolveWooConfig(cfg, serviceRoleKey);
          return resCfg.isConfigured
            ? wooClient(resCfg.siteUrl, resCfg.consumerKey, resCfg.consumerSecret)
            : null;
        },
        console.log,
      );
      total = { ...r, jobs: Number(total.jobs) + Number(r.jobs) };
      if (!r.jobs || (r as any).skipped || Number(r.jobs) < 100) break;
    }
    return json(total);
  } catch (e) {
    await captureBackendError(e, { fn: "site-sync", req });
    await rpc("site_sync_log", { p_error: String((e as Error).message || e) }).catch(() => {});
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
