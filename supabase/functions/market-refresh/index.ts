import { createClient } from "npm:@supabase/supabase-js@2";
import { refresh } from "./handler.ts";
import { captureBackendError, initBackendTracker } from "../_shared/error-tracker.ts";

initBackendTracker();

const ADMIN_ROLES=new Set(["owner","admin","superadmin","manager"]);
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
async function rpc(name:string,args:Record<string,unknown>={}){
  const {data,error}=await db.rpc(name,args);
  if(error){
    console.error(`market-refresh rpc ${name} failed:`,error.message);
    throw new Error(name);
  }
  return data;
}
Deno.serve(async req=>{try{return await refresh(req,{
  rpc,log:console.warn,
  allowed:async request=>{
    const token=request.headers.get("x-cron-token");
    if(token&&await rpc("site_check_cron",{p_token:token})===true)return "cron";
    const jwt=request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1]?.trim();
    if(!jwt)return "unauth";
    const {data:{user},error}=await db.auth.getUser(jwt);
    if(error||!user)return "unauth";
    const {data:staff}=await db.from("staff").select("role,is_active").eq("id",user.id).maybeSingle();
    const normRole=String(staff?.role||"").trim().toLowerCase();
    return !!staff?.is_active&&ADMIN_ROLES.has(normRole);
  },
});}catch(e){console.error(e);await captureBackendError(e,{fn:"market-refresh",req});return new Response(JSON.stringify({error:"Внутренняя ошибка обновления цен"}),{status:500,headers:{"Content-Type":"application/json"}});}});
