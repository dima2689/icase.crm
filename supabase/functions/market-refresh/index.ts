import { createClient } from "npm:@supabase/supabase-js@2";
import { refresh } from "./handler.ts";

const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const runtime=(globalThis as typeof globalThis & {EdgeRuntime?:{waitUntil(task:Promise<unknown>):void}}).EdgeRuntime;
async function rpc(name:string,args:Record<string,unknown>={}){
  const {data,error}=await db.rpc(name,args);
  if(error)throw Object.assign(new Error(name),{code:error.code});
  return data;
}
Deno.serve(req=>refresh(req,{
  rpc,log:console.warn,
  defer:runtime?task=>runtime.waitUntil(task):undefined,
  allowed:async request=>{
    const token=request.headers.get("x-cron-token");
    if(token&&await rpc("site_check_cron",{p_token:token})===true)return "cron";
    const jwt=request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if(!jwt)return false;
    const {data:{user},error}=await db.auth.getUser(jwt);
    if(error||!user)return false;
    const {data:staff,error:staffError}=await db.from("staff").select("role,is_active").eq("id",user.id).maybeSingle();
    if(staffError)throw Object.assign(new Error("staff role"),{code:staffError.code});
    return !!staff?.is_active&&["owner","manager"].includes(staff.role);
  },
}));
