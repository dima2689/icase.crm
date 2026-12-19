// Run only against the isolated database created by check.sh. No external fetch.
import {execFile,execFileSync} from "node:child_process";
import {promisify} from "node:util";
import assert from "node:assert/strict";
import {handle,hmacBase64} from "../../supabase/functions/site-api/handler.ts";
import {syncRun} from "../../supabase/functions/site-sync/sync.ts";

const cid=process.argv[2];
assert.match(cid,/^[a-f0-9]{64}$/);
assert.equal(execFileSync("docker",["inspect","-f",'{{index .Config.Labels "icase"}}:{{.HostConfig.NetworkMode}}',cid]).toString().trim(),"pilot-fixture:none");
const sql=async q=>(await promisify(execFile)("docker",["exec",cid,"psql","-XqAt","-v","ON_ERROR_STOP=1","-U","postgres","-d","exchangeqa","-c",q])).stdout.trim();
const types={site_config:[],site_feed:["uuid[]"],site_jobs_take:["int"],site_jobs_ack:["bigint[]","jsonb","uuid"],site_sync_log:["text"],site_checkout:["jsonb","jsonb"],site_order_cancel_ext:["text","text","text"]};
const rpc=async(fn,args={})=>{
  const params=Object.entries(args).map(([k,v],i)=>{
    const t=types[fn][i];
    const raw=t.endsWith("[]")?"{"+v.join(",")+"}":t==="jsonb"?JSON.stringify(v):String(v);
    return k+"=>"+(v===null?"null":"'"+raw.replaceAll("'","''")+"'")+"::"+t;
  });
  const str=await sql("set role service_role;select to_jsonb("+fn+"("+params.join(",")+"))");
  return str?JSON.parse(str):null;
};
const key="a".repeat(48),secret="b".repeat(48);
await sql(`delete from vault.secrets where name in ('icase_site_api_key','icase_site_hook_secret'); insert into vault.secrets(name,decrypted_secret) values ('icase_site_api_key','${key}'),('icase_site_hook_secret','${secret}');
  update settings set site_mode='custom',site_hook_url='https://shop.invalid/api/icase',site_cms_url=null where id=1;
  update products set price=789.25 where name='Shop QA'`);
const site=(path,data)=>handle(new Request("https://crm.invalid/functions/v1/site-api/"+path,{headers:{"X-Api-Key":key},method:data?"POST":"GET",body:JSON.stringify(data)}),rpc);
// Exercise the supplied Next routes. Only framework cache calls are recorded.
import {registerHooks} from "node:module";
process.env.ICASE_API_KEY=key;
process.env.ICASE_API_URL="https://crm.invalid/functions/v1/site-api";
process.env.ICASE_HOOK_SECRET=secret;
globalThis.fetch=async (url,options)=>{
  assert.ok(String(url).startsWith(process.env.ICASE_API_URL+"/"));
  return handle(new Request(url,options),rpc);
};
globalThis.invalidations=[];
registerHooks({resolve(spec,ctx,next){
  if(spec==="@/lib/icase")return {shortCircuit:true,url:new URL("../../integrations/nextjs/lib/icase.ts",import.meta.url).href};
  if(spec==="server-only")return {shortCircuit:true,url:"data:text/javascript,export {}"};
  if(spec==="next/cache")return {shortCircuit:true,url:"data:text/javascript,export const revalidateTag=t=>globalThis.invalidations.push(t),revalidatePath=p=>globalThis.invalidations.push(p)"};
  return next(spec,ctx);
}});
const {POST:notify}=await import("../../integrations/nextjs/app/api/icase/route.ts");
const {POST:checkout}=await import("../../integrations/nextjs/app/api/order/route.ts");
const {ICASE_TAG}=await import("../../integrations/nextjs/lib/icase.ts");
assert.equal((await notify(new Request("https://shop.invalid",{method:"POST",body:"{}"}))).status,401);
const submit=(id,qty,price)=>checkout(new Request("https://shop.invalid/api/order",{method:"POST",
  body:JSON.stringify({name:"QA",phone:"9900000031",id,cart:[{id:product.id,qty,price}]})}));
const delivered=[];
let offline=true;
const tick=()=>syncRun(rpc,()=>null,()=>{},async(url,init)=>{
  assert.equal(url,"https://shop.invalid/api/icase");
  assert.equal(new Headers(init.headers).get("x-icase-signature"),await hmacBase64(secret,init.body));
  if(offline)return new Response("",{status:503});
  delivered.push(JSON.parse(init.body));
  return notify(new Request(url,init));
});
assert.ok((await tick()).failed);
offline=false;
assert.ok((await tick()).notified);
const product=delivered.at(-1).products.find(p=>p.name==="Shop QA");
assert.equal(product.price,789.25);
assert.equal(product.qty,2);
assert.equal(product.cost,undefined);
assert.ok(globalThis.invalidations.includes(ICASE_TAG));
assert.equal((await submit("",1,789.25)).status,400);
assert.equal((await submit("too-many",3,789.25)).status,409);
assert.equal((await submit("price-change",1,789)).status,409);
const order={source:"site",id:"checkout-test",customer:{phone:"9900000031"},cart:[{product_id:product.id,qty:2,price:789.25}]};
assert.equal((await site("order",{...order,cart:[{...order.cart[0],price:100}]})).status,409);
const results=await Promise.all([site("order",order),site("order",order)]);
const [a,b]=await Promise.all(results.map(r=>r.json()));
assert.ok(a.crm_order);
assert.deepEqual(a,b);
assert.equal(a.total,1578.5);
assert.equal((await (await submit(order.id,2,789.25)).json()).num,a.num);
assert.equal((await submit(order.id,1,789.25)).status,409);
assert.equal(await sql("select count(*) from site_orders where ext_id='checkout-test'"),"1");
assert.equal((await site("order",{...order,id:"sold-out"})).status,409);
await tick();
assert.equal(delivered.at(-1).products.find(p=>p.id===product.id).qty,0);
assert.equal((await site("order-cancel",{id:order.id,source:"site"})).status,200);
await tick();
assert.equal(delivered.at(-1).products.find(p=>p.id===product.id).qty,2);
await sql("update products set on_site=false where name='Shop QA'");
await tick();
assert.ok(delivered.at(-1).removed.some(p=>p.id===product.id));
assert.equal((await tick()).jobs,0);
console.log("PASS signed delivery, retry, checkout race, price, reserve, cancel, removal");
