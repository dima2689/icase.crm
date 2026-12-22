// Edge-функция site-api: сайт → CRM (вебхук заказов WooCommerce POST /api/webhooks/woocommerce/order, каталог и заявки).
import { createClient } from "npm:@supabase/supabase-js@2";
import { cors, handle } from "./handler.ts";
import { captureBackendError, initBackendTracker } from "../_shared/error-tracker.ts";
import { prependWooSyncLog, type WooSyncLogEntry } from "../_shared/wooSyncService.ts";

initBackendTracker();

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const db = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

const rpc = async (fn: string, args?: Record<string, unknown>) => {
  const { data, error } = await db.rpc(fn, args || {});
  if (error) throw new Error(error.message);
  return data;
};

async function appendSyncLogToSettings(entry: Omit<WooSyncLogEntry, "id" | "at">): Promise<void> {
  const { data } = await db.from("settings").select("site_fields").eq("id", 1).maybeSingle();
  const nextFields = prependWooSyncLog(
    (data?.site_fields && typeof data.site_fields === "object"
      ? data.site_fields
      : {}) as Record<string, unknown>,
    entry,
  );
  await db.from("settings").update({ site_fields: nextFields }).eq("id", 1);
}

async function findExistingWooOrder(wooOrderId: number) {
  const { data } = await db
    .from("site_orders")
    .select("id,num,status,woo_status,paid")
    .eq("woo_id", wooOrderId)
    .maybeSingle();
  if (!data) return null;
  return {
    id: String(data.id),
    num: String(data.num),
    status: String(data.status),
    woo_status: data.woo_status ? String(data.woo_status) : null,
    paid: Boolean(data.paid),
  };
}

Deno.serve(async (req) => {
  try {
    return await handle(req, rpc, {
      masterKey: serviceRoleKey,
      onWooLog: appendSyncLogToSettings,
      checkOrderExists: findExistingWooOrder,
    });
  } catch (e) {
    console.error(e);
    await captureBackendError(e, { fn: "site-api", req });
    const msg = String((e as Error).message || e);
    return new Response(
      JSON.stringify({
        error: /[А-Яа-яЁё]/.test(msg) ? msg : "Внутренняя ошибка CRM. Попробуйте позже",
      }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } },
    );
  }
});
