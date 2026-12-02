import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./handler.ts";
Deno.serve(async (req) => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  try {
    return await handle(req, async (fn,args) => {
      const { data,error } = await db.rpc(fn,args ?? {});
      if (error) throw Object.assign(new Error("WooCommerce database operation failed"), { code:error.code });
      return data;
    });
  } catch {
    return Response.json({ error: "Приём заказов временно недоступен" }, { status: 500 });
  }
});
