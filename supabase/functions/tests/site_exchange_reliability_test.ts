import { handle, hmacBase64 } from "../site-api/handler.ts";
import { intakeReadiness, syncRun } from "../site-sync/sync.ts";

function check(value: unknown, detail: string) { if (!value) throw new Error(detail); }
const key = "test-fixture";
const seen: any[] = [];
const rpc = async (fn: string, args: any = {}) => {
  if (fn === "site_config") return { api_key: key, orders: true };
  if (fn === "site_order_upsert") { seen.push(args.p); return null; }
  throw new Error(fn);
};
const woo = async (value: Record<string, unknown>, valid = true) => {
  const body = JSON.stringify({ id: 700001, number: "700001", status: "processing", payment_method: "cod", line_items: [{ id: 1,quantity: 1 }], ...value });
  const sign = valid ? await hmacBase64(key, body) : "invalid";
  return handle(new Request("http://mock/site-api/woo-order", {method:"POST",body,headers:{"X-WC-Webhook-Signature":sign}}),rpc);
};
Deno.test("Woo processing is not a payment and caller flags cannot override it",async()=>{
  check((await woo({icase_payment_confirmed:true})).ok,"accepted unpaid COD webhook");
  check(seen.at(-1)?.status==="processing" && seen.at(-1)?.icase_payment_confirmed===false,"unpaid processing stays unpaid");
  check((await woo({date_paid_gmt:"2026-12-03T11:00:00"})).ok,"recorded payment accepted");
  check(seen.at(-1)?.icase_payment_confirmed===true,"paid date counted");
  await woo({date_paid_gmt:"not a date",status:"completed"});
  check(seen.at(-1)?.icase_payment_confirmed===false,"status alone still not paid");
  const count=seen.length;
  check((await woo({},false)).status===401 && seen.length===count,"bad signature has no effect");
});
Deno.test("Custom API requires an explicit boolean or the observed paid date",async()=>{
  for (const [paid, expected] of [["false",false],[true,true],[false,false]] as const) {
    const body=JSON.stringify({id:900002,paid,customer:{name:"Стенд",phone:"+79000000011"},items:[{sku:"TEST",qty:1,price:100}]});
    check((await handle(new Request("http://mock/site-api/order",{method:"POST",body,headers:{"X-Api-Key":key}}),rpc)).ok,"test order accepted");
    check(seen.at(-1)?.icase_payment_confirmed===expected && seen.at(-1)?.icase_woo_event===false,"payment evidence typed; custom route remains independent");
  }
});
Deno.test("Woo source revision uses modification time in UTC, not delivery time",async()=>{
  check((await woo({date_modified_gmt:"2026-12-03T11:01:00",icase_source_modified_at:"ignored"})).ok,"timestamped event accepted");
  check(seen.at(-1)?.icase_woo_event===true && seen.at(-1)?.icase_source_modified_at==="2026-12-03T11:01:00.000Z","GMT normalized and internal metadata overwritten");
  await woo({date_modified_gmt:"2026-02-30T11:00:00",date_modified:"2026-12-03T14:01:00"});
  check(seen.at(-1)?.icase_source_modified_at===null,"invalid GMT and unzoned local time never become a revision");
});
Deno.test("Partial batch never discards unacknowledged catalogue jobs",async()=>{
  const finished: any[]=[];
  const base={kind:"product",crm_id:"",product_id:"",woo_id:null,sku:"",name:"Тестовый товар",price:100,qty:3,visible:true,category:[]};
  const items=[
    {...base,sku:"NEW",crm_id:"new",product_id:"new"},
    {...base,sku:"OK",crm_id:"ok",product_id:"ok",woo_id:6},
    {...base,sku:"LOST",crm_id:"lost",product_id:"lost",woo_id:8}
  ];
  const mockedRpc=async (fn:string,args:any={})=>{
    if(fn==="site_config")return{sync:true,mode:"woocommerce",fields:{create:{categories:false,attributes:false}}};
    if(fn==="site_jobs_take")return items.map((x,i)=>({id:i+1,action:"sync_product",payload:{product_id:x.product_id}}));
    if(fn==="site_feed")return items;
    if(fn==="site_jobs_finish"){finished.push(args);return}
    if(fn==="site_sync_log")return;
    if(fn==="site_set_woo")throw new Error("Unacknowledged create must never be linked");
    throw new Error(fn);
  };
  const mockedWoo=async (_method:string,path:string,body:any)=>{
    if(path.startsWith("products?sku=")||path.startsWith("products/attributes"))return [];
    if(path==="products/batch"){
      check(body.create.length===1 && body.update.length===2,"intended batch");
      return {create:[],update:[{id:6},{id:9}]}; // missing create, wrong second update
    }
    throw new Error(path);
  };
  const out=await syncRun(mockedRpc,()=>mockedWoo);
  check("failed" in out && out.failed===2 && JSON.stringify(finished[0].p_done)==="[2]","only confirmed job is done");
  check(JSON.stringify(finished[0].p_failed.map((x:any)=>x.id))==="[1,3]","lost rows will be retried");
});

Deno.test("Malformed baskets cannot reach the reservation RPC",async()=>{
  const send=(value:unknown)=>handle(new Request("http://mock/site-api/order",{method:"POST",body:JSON.stringify(value),headers:{"X-Api-Key":key}}),rpc);
  const count=seen.length;
  check((await send({id:900003,customer:{phone:"+79000000011"},items:{}})).status===400,"malformed items");
  check((await send({id:900004,customer:{phone:"+79000000011"},items:[{sku:"X",qty:0}]})).status===400,"zero not converted to one");
  check((await woo({line_items:[{quantity:-1}]})).status===400 && seen.length===count,"bad quantities stopped at the edge");
});
Deno.test("Woo empty basket cannot create a CRM order; cancellation does not require items",async()=>{
  const count=seen.length;
  const empty=await woo({line_items:[]});
  check(empty.status===400 && seen.length===count,"empty active basket must not be stored");
  const cancelled=await woo({status:"cancelled",line_items:[]});
  check(cancelled.ok && seen.length===count+1 && seen.at(-1)?.status==="cancelled","existing order can release its reserve without incoming lines");
});
Deno.test("Ambiguous SKU never gets linked or written",async()=>{
  const done: any[]=[];
  const cfg = {sync:true,mode:"woocommerce",fields:{create:{categories:false,attributes:false}}};
  const item = {kind:"product",crm_id:"test",product_id:"test",woo_id:null,sku:"ONE",name:"Тест",price:10,qty:1,visible:true};
  const r=await syncRun(async(fn,args)=>{
    if(fn==="site_config")return cfg;
    if(fn==="site_jobs_take")return [{id:12,action:"sync_product",payload:{product_id:"test"}}];
    if(fn==="site_feed")return [item];
    if(fn==="site_jobs_finish"){done.push(args);return}
    if(fn==="site_sync_log")return;
    throw new Error("Ambiguous SKU attempted "+fn);
  },()=>async(method,path)=>{
    if(method==="GET"&&path.startsWith("products?sku="))return [{id:1,sku:"ONE"},{id:2,sku:"ONE"}];
    if(method==="GET"&&path.startsWith("products/attributes"))return [];
    throw new Error("Ambiguous SKU attempted "+method+" "+path);
  });
  check("failed" in r && r.failed===1 && done[0].p_done.length===0 && done[0].p_failed[0].id===12,"held for correction, not arbitrary link");
});

Deno.test("intake readiness separates CRM prerequisites from webhook delivery and hides keys",()=>{
  const cfg={mode:"woocommerce",orders:false,api_key:"synthetic-key-never-project"};
  const wh=[{id:"source",is_active:true},{id:"reserve",is_active:true},{id:"archived",is_active:false}];
  const ready=intakeReadiness(cfg,{site_warehouses:["source","source"],site_reserve_wh:"reserve"},wh);
  check(ready.ready_in_crm && !ready.enabled && ready.sources===1,"complete config can remain disabled");
  check(!JSON.stringify(ready).includes(cfg.api_key)&&!Object.hasOwn(ready,"api_key"),"secret is not projected");
  check(!intakeReadiness(cfg,{site_warehouses:["source","archived"],site_reserve_wh:"reserve"},wh).ready_in_crm,"inactive warehouse blocks readiness");
  check(!intakeReadiness(cfg,{site_warehouses:["source","reserve"],site_reserve_wh:"reserve"},wh).ready_in_crm,"reserve is never a source");
  check(!intakeReadiness({...cfg,api_key:""},{site_warehouses:["source"],site_reserve_wh:"reserve"},wh).ready_in_crm,"key required");
});

Deno.test("Website identity stays opaque and cannot be injected into Woo events", async () => {
  await woo({ icase_web_external_id: "700001" });
  check(seen.at(-1)?.icase_web_external_id === null, "signed Woo event cannot enter website namespace");
  const send = (id: unknown, fields = {}) => handle(new Request("http://mock/site-api/order", {
    method: "POST", headers: { "X-Api-Key": key },
    body: JSON.stringify({ id, number: "700001", customer: { phone: "+79000000011" }, items: [{ sku: "TEST", qty: 1 }], ...fields })
  }), rpc);
  for (const bad of [undefined, 0, -1, 1.5, 9007199254740992, [], "x\n", "x".repeat(81)]) {
    const count = seen.length;
    check((await send(bad)).status === 400 && seen.length === count, "an unstable website ID must not reach the database");
  }
  for (const id of [700001, "0700001", "web:test-A"]) {
    check((await send(id, { icase_woo_event: true, icase_web_external_id: "forged" })).ok, "valid stable website ID");
    check(seen.at(-1)?.icase_web_external_id === String(id) && seen.at(-1)?.icase_woo_event === false,
      "the route controls identity and preserves distinct text IDs");
  }
});
