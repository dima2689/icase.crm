// Mixed lease, no real Woo or CRM. A failed dependency must not silently
// downgrade a filter or hold independent price/stock updates hostage.
import { syncRun } from "../site-sync/sync.ts";
const check = (v: unknown, label: string) => { if (!v) throw Error(label); console.log("ok", label); };
const source = "https://media.invalid/qa.webp?signature=synthetic&expires=123";
const items = [1,2,3,4].map(n => ({
  kind:"product", product_id:String(n), crm_id:String(n), sku:"QA-"+n, name:"Test "+n,
  price:990+n, qty:n, visible:true, woo_id:n===1?null:n,
  photos:n===1?[source]:[], categories:["Cases"], brand:"Test",
}));
let jobs = items.map((x,i)=>({action:"sync_product",delivery:"qa",id:i+1,payload:{product_id:x.product_id}}));
let ack:any, available=false, malformed=false, card:any, uploads=0, link=0;
const rpc = async (fn:string, a:any={}) => {
  if(fn==="site_config")return {sync:true,mode:"woocommerce",fields:{global_attrs:true}};
  if(fn==="site_jobs_take")return jobs;
  if(fn==="site_feed")return items.filter(x=>a.p_ids.includes(x.product_id));
  if(fn==="site_jobs_ack"){ack=a;return;}
  if(fn==="site_sync_log")return;
  if(fn==="site_set_woo"){link=a.p_woo;return;}
  if(fn==="site_photo_state"){
    if(a.p_media)throw Error("no verified media");
    if(uploads)return {pending:true};
    return a.p_claim?{first:true}:{};
  }
  throw Error(fn);
};
const batches:any[]=[];
const run=()=>syncRun(rpc,()=>async (method,path,body:any)=>{
  if(path.startsWith("products/attributes?")){
    if(!available)throw Error("directory unavailable");
    return [{id:7,name:"Бренд"}];
  }
  if(path.startsWith("products/categories?"))return [{id:malformed?0:12,parent:0,name:"Cases"}];
  if(path.startsWith("products?include="))return [{id:2,sku:"QA-2"},{id:3,sku:"OTHER"},{id:4,sku:"QA-4"}];
  if(path==="products/batch"){batches.push(body);return {update:body.update.map((x:any)=>({id:x.id,sku:"QA-"+x.id}))};}
  if(path.startsWith("products?sku="))return card?[card]:[];
  if(path==="products/51"&&method==="GET")return card;
  if(path==="products"&&method==="POST"){
    if(body.images[0].src!==source)throw Error("source changed");
    uploads++;
    card={...body,id:51,images:[{id:81,src:"https://cdn.invalid/converted.webp"}]};
    throw Error("response lost");
  }
  throw Error(method+" "+path);
});
await run();
check(ack.p_done.join(",")==="2,4"&&ack.p_failed.map((x:any)=>x.id).join(",")==="1,3"&&!uploads,
  "two independent updates complete despite attribute failure and wrong variant");
check(batches.length===1&&batches[0].update.map((x:any)=>x.id).join(",")==="2,4"&&
  batches[0].update.every((x:any)=>x.stock_quantity===x.id&&x.regular_price===String(990+x.id)&&!("images" in x)),
  "mixed queue sends only allowed prices and stock");
jobs=jobs.slice(0,1);
available=true;malformed=true;
await run();
check(!uploads&&ack.p_failed.length===1,"invalid category id stops upload before media claim");
malformed=false;
await run();
check(uploads===1&&card.categories[0].id===12&&card.attributes[0].id===7&&ack.p_failed.length===1,
  "recovered category and brand, lost result remains unconfirmed");
await run();
check(uploads===1&&!link&&ack.p_failed.length===1&&!ack.p_done.length,
  "transformed signed URL without returned attachment proof stays in review");
