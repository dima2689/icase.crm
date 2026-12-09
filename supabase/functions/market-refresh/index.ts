import { createClient } from "npm:@supabase/supabase-js@2";
import { refresh } from "./handler.ts";

const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
async function rpc(name:string,args:Record<string,unknown>={}){
  const {data,error}=await db.rpc(name,args);
  if(error)throw new Error(name);
  return data;
}
// pg_net в 10_cron.sql сам выполняет HTTP-запрос асинхронно с таймаутом 55с;
// удерживаем воркер живым до завершения market_collect_finish без раннего закрытия изолята.
Deno.serve(req=>refresh(req,{
  rpc,log:console.warn,
  allowed:async request=>{
    const token=request.headers.get("x-cron-token");
    if(token&&await rpc("site_check_cron",{p_token:token})===true)return "cron";
    const jwt=request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if(!jwt)return false;
    const {data:{user},error}=await db.auth.getUser(jwt);
    if(error||!user)return false;
    const {data:staff}=await db.from("staff").select("role,is_active").eq("id",user.id).maybeSingle();
    return !!staff?.is_active&&["owner","manager"].includes(staff.role);
  },
}));
