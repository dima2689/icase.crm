import { handle, hmacBase64 } from "../site-api/handler.ts";
import { syncRun } from "../site-sync/sync.ts";

function check(value: unknown, detail: string) { if (!value) throw new Error(detail); }
const key = "test-fixture";
const seen: any[] = [];
const rpc = async (fn: string, args: any = {}) => {
  if (fn === "site_config") return { api_key: key, orders: true };
  if (fn === "site_order_upsert") { seen.push(args.p); return null; }
  throw new Error(fn);
};
const woo = async (value: Record<string, unknown>, valid = true) => {
  const body = JSON.stringify({ id: 700001, number: "700001", status: "processing", payment_method: "cod", ...value });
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
    check(seen.at(-1)?.icase_payment_confirmed===expected,"payment evidence typed");
  }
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
