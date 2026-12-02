import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./handler.ts";
import { dispatch } from "./dispatch.ts";

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  try {
    const serve = new URL(req.url).pathname.endsWith("/dispatch") ? dispatch : handle;
    return await serve(req, async (name, args) => {
      const { data, error } = await db.rpc(name, args ?? {});
      if (error) throw new Error("Telegram approval database operation failed");
      return data;
    });
  } catch {
    return new Response(null, { status: 500 });
  }
});
