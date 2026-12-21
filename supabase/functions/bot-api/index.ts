// Edge-функция bot-api: бот Telegram магазина ↔ CRM. Доступ — по ключу бота (X-Bot-Key).
import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./handler.ts";
import { captureBackendError, initBackendTracker } from "../_shared/error-tracker.ts";

initBackendTracker();

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const rpc = async (fn: string, args?: Record<string, unknown>) => {
  const { data, error } = await db.rpc(fn, args || {});
  if (error) throw new Error(error.message);
  return data;
};

Deno.serve(async (req) => {
  try { return await handle(req, rpc); }
  catch (e) {
    console.error(e);
    await captureBackendError(e, { fn: "bot-api", req });
    const msg = String((e as Error).message || e);
    return new Response(JSON.stringify({ error: /[А-Яа-яЁё]/.test(msg) ? msg : "Внутренняя ошибка CRM" }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
