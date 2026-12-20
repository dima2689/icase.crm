// Run only against the isolated database created by check.sh. No external fetch.
import {execFile,execFileSync} from "node:child_process";
import {promisify} from "node:util";
import assert from "node:assert/strict";
import {handle,hmacBase64} from "../../supabase/functions/site-api/handler.ts";
import {syncRun,preview,sendOne} from "../../supabase/functions/site-sync/sync.ts";

const cid=process.argv[2];
assert.match(cid,/^[a-f0-9]{64}$/);
assert.equal(execFileSync("docker",["inspect","-f",'{{index .Config.Labels "icase"}}:{{.HostConfig.NetworkMode}}',cid]).toString().trim(),"pilot-fixture:none");
const sql=async q=>(await promisify(execFile)("docker",["exec",cid,"psql","-XqAt","-v","ON_ERROR_STOP=1","-U","postgres","-d","exchangeqa","-c",q])).stdout.trim();
const types={site_one_product:["uuid","text"],site_set_woo:["text","uuid","bigint"],site_config:[],site_feed:["uuid[]"],site_jobs_take:["int"],site_jobs_ack:["bigint[]","jsonb","uuid"],site_sync_log:["text"],site_checkout:["jsonb","jsonb"],site_order_cancel_ext:["text","text","text"]};
const rpc=async(fn,args={})=>{
  const params=Object.entries(args).map(([k,v],i)=>{
    const t=fn==="site_photo_state"?({p_key:"text",p_claim:"boolean",p_woo:"bigint",p_media:"bigint[]"})[k]:types[fn][i];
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

// Use the real feed, delivery leases and CRM link with an in-memory Woo recipient.
const sku="QA-256-BLUE-ESIM";
await sql(`do $$
declare pt points; family uuid; leaf uuid; pid uuid;
begin
  select * into strict pt from points where single_shop;
  update warehouses set name='Союз' where id=pt.cash_wh;
  insert into categories(name) values ('QA Смартфоны') returning id into family;
  insert into categories(name,parent_id) values ('QA Модель',family) returning id into leaf;
  insert into products(name,sku,category_id,brand,model,memory,color,attrs,photos,price,on_site)
    values ('QA Blue 256','QA-256-BLUE-ESIM',leaf,'QA Mobile','M1','256 ГБ','Синий','{"SIM":"eSIM"}',
      array['https://media.invalid/blue.jpg'],79990,false) returning id into pid;
  insert into stock_movements(product_id,warehouse_id,type,qty,ref) values
    (pid,pt.cash_wh,'in',1,'QA'),(pid,pt.service_wh,'in',7,'QA');
  update products set on_site=true where id=pid;
end $$`);
const cards=[], categories=[{id:11,parent:0,name:"QA Смартфоны"},{id:12,parent:11,name:"QA Модель"}];
let writes=0,uploads=0;
const recipient=async(method,path,body)=>{
  if(method==="GET"&&path.startsWith("products/categories?"))return categories;
  if(method==="GET"&&path.startsWith("products?sku="))return cards.filter(c=>c.sku===sku);
  if(method==="GET"&&path.startsWith("products?include="))return cards;
  if(method==="GET"&&path==="products/51")return cards[0];
  if(method==="GET"&&path.startsWith("products/attributes?"))return [{id:71,name:"Бренд"}];
  writes++;
  if(method==="POST"&&path==="products"){
    uploads+=body.images.length;
    cards.push({...body,id:51,images:body.images.map(x=>({...x,id:81}))});
    throw Error("QA reply lost after Woo create");
  }
  if(method==="PUT"&&path==="products/51"){
    assert.ok(!("images" in body));
    return Object.assign(cards[0],body);
  }
  assert.equal(method,"POST");assert.equal(path,"products/batch");
  assert.equal(body.create.length,0);
  for(const entry of body.update){
    assert.ok(!("images" in entry));
    Object.assign(cards.find(c=>c.id===entry.id),entry);
  }
  return {create:[],update:body.update.map(({id})=>({id}))};
};
const wooTick=()=>syncRun((fn,args)=>fn==="site_config"
  ?Promise.resolve({mode:"woocommerce",sync:true,new_status:"publish",fields:{global_attrs:true}})
  :rpc(fn,args),()=>recipient,()=>{},async()=>{throw Error("External requests disabled")});
const queue=()=>sql("select status from integration_jobs where target='woocommerce' and payload->>'product_id'=(select id::text from products where sku='QA-256-BLUE-ESIM') order by id desc limit 1");
const first=await wooTick();
assert.equal(first.failed,1);assert.equal(await queue(),"pending");
assert.equal(cards.length,1);
const card=cards[0];
assert.equal(card.sku,sku);assert.equal(card.regular_price,"79990");
assert.equal(card.status,"publish");assert.equal(card.stock_quantity,1);assert.equal(card.stock_status,"instock");
assert.deepEqual(card.categories,[{id:12}]);assert.deepEqual(card.images,[{id:81,src:"https://media.invalid/blue.jpg"}]);
for(const [name,value] of Object.entries({"Бренд":"QA Mobile","Модель":"M1","Цвет":"Синий","Память":"256 ГБ",SIM:"eSIM"}))
  assert.deepEqual(card.attributes.find(a=>name==="Бренд"?a.id===71:a.name===name)?.options,[value]);
const original=card.images;
card.images=[];
assert.equal((await wooTick()).failed,1);
assert.equal(await queue(),"pending");assert.equal(writes,1);
card.images=original;
const retry=await wooTick();
assert.equal(retry.linked,1);assert.equal(retry.updated,1);assert.equal(cards.length,1);
assert.equal(await sql("select woo_id from products where sku='QA-256-BLUE-ESIM'"),"51");
await sql("update products set price=80990 where sku='QA-256-BLUE-ESIM'");
assert.equal((await wooTick()).updated,1);assert.equal(card.regular_price,"80990");
assert.equal(uploads,1);assert.deepEqual(card.images,original);
assert.equal(cards.length,1);assert.equal(await queue(),"done");
card.sku="QA-128-BLUE-SIM";
await sql("update products set price=81990 where sku='QA-256-BLUE-ESIM'");
const before=writes;
assert.equal((await wooTick()).failed,1);assert.equal(writes,before);assert.equal(card.regular_price,"80990");
assert.equal(await queue(),"pending");
assert.match(await sql("select site_last_error from settings where id=1"),/SKU/);
console.log("PASS Woo Soyuz stock 1, service 7 excluded, variant, category, photo, price, retry one card, wrong SKU blocked");

// The pilot must never pull inbound events or even acquire another product's lease.
await sql(`update settings set site_mode='woocommerce',site_sync=true,site_url='https://qa.invalid' where id=1;
  do $$declare i int; pid uuid; leaf uuid;
  begin
    insert into categories(name) values('QA Cases') returning id into leaf;
    for i in 1..3 loop
      insert into products(name,sku,category_id,price,on_site)
        values ('QA Pilot '||i,'QA-PILOT-'||i,leaf,990+i,false) returning id into pid;
      insert into stock_movements(product_id,warehouse_id,type,qty,ref)
        select pid,site_warehouses[1],'in',i,'QA' from settings where id=1;
      update products set on_site=true where id=pid;
    end loop;
    assert not has_function_privilege('authenticated','public.site_one_product(uuid,text)','execute');
  end $$`);
const targetId=await sql("select id from products where sku='QA-PILOT-2'");
const snapshot=()=>sql(`select jsonb_agg(to_jsonb(j) order by j.id) from integration_jobs j`);
const other=()=>sql(`select jsonb_agg(to_jsonb(j) order by j.id) from integration_jobs j
  where payload->>'product_id' is distinct from '${targetId}'`);
const oneRpc=async(fn,args)=>{
  if(fn==="site_config")return {...await rpc(fn,args),woo_key:"fixture",woo_secret:"fixture"};
  assert.ok(["site_one_product","site_feed","site_jobs_ack","site_set_woo"].includes(fn),fn);
  return rpc(fn,args);
};
let sent=0;
const oneWoo=()=>async(method,path,body)=>{
  if(method==="GET"&&path==="products?sku=QA-PILOT-2&status=any")return [];
  if(method==="GET"&&path.startsWith("products/categories?"))return [{name:"QA Cases",id:22,parent:0}];
  if(method==="GET"&&path.startsWith("products/attributes?"))return [];
  assert.equal(path,"products/batch");assert.equal(method,"POST");
  assert.equal(body.create.length,1);assert.equal(body.update.length,0);
  assert.equal(body.create[0].sku,"QA-PILOT-2");assert.equal(body.create[0].stock_quantity,2);
  sent++;
  return {create:[{id:902,sku:"QA-PILOT-2"}]};
};
const initial=await snapshot();
const plan=(await preview(oneRpc,targetId)).one;
assert.equal(plan.sku,"QA-PILOT-2");assert.equal(plan.qty,2);
assert.equal(plan.warehouse,await sql("select name from warehouses where id=(select site_warehouses[1] from settings where id=1)"));
assert.equal(await snapshot(),initial);
assert.equal((await sendOne(oneRpc,oneWoo,targetId,"bad")).ok,false);
assert.equal(await snapshot(),initial);
await sql(`update products set price=1992 where id='${targetId}'`);
assert.equal((await sendOne(oneRpc,oneWoo,targetId,plan.stamp)).ok,false);
assert.equal(sent,0);
const current=(await preview(oneRpc,targetId)).one;
const others=await other();
const pair=await Promise.all([1,2].map(()=>sendOne(oneRpc,oneWoo,targetId,current.stamp)));
assert.equal(pair.filter(x=>x.ok).length,1);
assert.equal((await sendOne(oneRpc,oneWoo,targetId,current.stamp)).ok,false);
assert.equal(sent,1);assert.equal(await other(),others);
assert.equal(await sql("select string_agg(coalesce(woo_id::text,'-'),',' order by sku) from products where sku like 'QA-PILOT-%'"),"-,902,-");
assert.equal(await sql(`select status from integration_jobs where payload->>'product_id'='${targetId}' order by id desc limit 1`),"done");
console.log("PASS one SKU",plan.sku,plan.warehouse,"qty",plan.qty,"dry run, stale price, concurrent submit, replay, other jobs unchanged");

// Isolated photo retry
{
  const pilotPhotoId=await sql("select id from products where sku='QA-PILOT-1'");
  const config=(fn,a)=>fn==='site_photo_state'?rpc(fn,a):oneRpc(fn,a);
  const show=async()=>(await preview(config,pilotPhotoId)).one;
  const other=()=>sql("select jsonb_agg(to_jsonb(j) order by j.id) from integration_jobs j where payload->>'product_id' is distinct from '"+pilotPhotoId+"'");
  const orig=await other();
  const first=await show();

  await sql("update warehouses set name='Союз QA' where id=(select site_warehouses[1] from settings where id=1)");
  assert.equal((await sendOne(config,()=>{throw Error('unexpected')},pilotPhotoId,first.stamp)).ok,false);
  console.log("warehouse renamed: stale preview refused");
  await sql("update products set photos=array['https://media.invalid/pilot.webp'],brand='Test' where id='"+pilotPhotoId+"'");
  const view=await show();
  assert.equal(view.warehouse,"Союз QA");
  let posted=0,media=0,card=null;
  const woo=()=>async(method,path,b)=>{
   if(path.startsWith("products/categories?"))return [{name:"QA Cases",id:22,parent:0}];
   if(path.startsWith("products/attributes?"))return [{name:"Бренд",id:7}];
   if(path.startsWith("products?sku="))return card?[card]:[];
   if(path==="products"&&method==="POST"){
    posted++;media+=b.images.length;
    card={...b,id:1301,images:[]};
    return {...card,images:[{id:91,src:"https://cdn.invalid/converted.webp"}]};
   }
   if(path==="products/1301"&&method==="GET")return card;
   if(path==="products/1301"&&method==="PUT"){
    assert.ok(!b.images);return Object.assign(card,b);
   }
   throw Error(method+" "+path);
  };
  const firstSend=await sendOne(config,woo,pilotPhotoId,view.stamp);
  assert.equal(firstSend.ok,false);
  assert.match(firstSend.message,/Фото/);
  console.log("empty gallery kept for review",firstSend.message);
  assert.equal((await sendOne(config,woo,pilotPhotoId,view.stamp)).ok,false);
  card.images=[{id:92,src:"https://cdn.invalid/converted.webp"}];
  assert.equal((await sendOne(config,woo,pilotPhotoId,(await show()).stamp)).ok,false);
  assert.equal(posted,1);
  const second=await show();
  assert.notEqual(second.stamp,view.stamp);
  card.images=[{id:91,src:"https://cdn.invalid/converted.webp"}];
  const result=await sendOne(config,woo,pilotPhotoId,second.stamp);
  assert.equal(card.sku,"QA-PILOT-1");
  assert.equal(result.ok,true);
  assert.equal(posted,1);assert.equal(media,1);
  assert.equal(await other(),orig);
  console.log("PASS single SKU late gallery, wrong attachment refused, one product and one uploaded image");
}
