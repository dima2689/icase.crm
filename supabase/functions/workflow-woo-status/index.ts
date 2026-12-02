import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./handler.ts";

Deno.serve(async (req) => {
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
    return await handle(req,async (name,args) => {
      const { data,error } = await db.rpc(name,args ?? {});
      if (error) throw Error("Status service unavailable");
      return data;
    });
  } catch {
    return Response.json({error:"unavailable"},{status:503,headers:{"Cache-Control":"private, no-store"}});
  }
});
