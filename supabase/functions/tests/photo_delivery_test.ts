// Offline fixture. An image URL may change during import. A 2xx alone proves nothing.
import { syncRun } from "../site-sync/sync.ts";
const src="https://example.invalid/test/front.webp", scaled="https://example.invalid/woo/converted.jpg";
const photo={id:81,src}, converted={id:81,src:scaled};
const check=(value:unknown,label:string)=>{if(!value)throw Error(label);console.log("ok",label)};
function fixture(create=false){
  let binding:number|null=create?null:42;
  const state:any={rows:new Map(),posted:0,media:0,created:0,images:[],mode:"empty",exists:!create,sku:"TEST-PHOTO",
    photos:[src],enabled:true,attempt:0};
  const rpc=async(fn:string,a:any={})=>{
    if(fn==="site_config")return {mode:"woocommerce",sync:true,url:"",fields:{global_attrs:false,update:{photos:state.enabled}}};
    if(fn==="site_jobs_take")return [{action:"sync_product",id:1,delivery:"local",attempts:++state.attempt,payload:{product_id:"p"}}];
    if(fn==="site_feed")return [{kind:"product",product_id:"p",crm_id:"p",sku:"TEST-PHOTO",woo_id:binding,name:"Test",price:990,qty:2,visible:true,categories:[],photos:state.photos}];
    if(fn==="site_set_woo"){binding=a.p_woo;state.link=binding;return}
    if(fn==="site_jobs_ack"){state.ack=a;return}
    if(fn==="site_sync_log")return;
    if(fn==="site_photo_state"){
      const prev=state.rows.get(a.p_key);
      if(a.p_media){state.rows.set(a.p_key,{woo:a.p_woo,media:a.p_media});return true}
      if(!prev&&a.p_claim){state.rows.set(a.p_key,{pending:true});return {first:true}}
      return prev||{};
    }
    throw Error(fn);
  };
  const woo=async(method:string,path:string,body:any)=>{
    const row=()=>({id:42,sku:state.sku,images:state.images});
    if(method==="GET")return path.startsWith("products?")?(state.exists?[row()]:[]):row();
    const payload=body.update?.[0]||body.create?.[0]||body;
    state.posted++;state.payload=payload;
    if(!state.exists){state.exists=true;state.created++}
    if(payload.images){
      state.media+=payload.images.filter((x:any)=>x.src).length;
      if(state.mode==="lost"){state.images=[photo];throw Error("response lost")}
      if(state.mode==="converted")state.images=[converted];
      if(state.mode==="error")return {...row(),error:{code:"invalid"}};
      if(state.mode==="wrong")state.sku="OTHER";
    }
    const reply=state.mode==="delayed"?{...row(),images:[converted]}:row();
    return path==="products/batch"?{create:body.create.map(()=>reply),update:body.update.map(()=>reply)}:reply;
  };
  state.run=async()=>{await syncRun(rpc,()=>woo);return state.ack.p_done.length===1&&!state.ack.p_failed.length};
  return state;
}
{
 const f=fixture();
 check(!await f.run()&&f.media===1,"empty Woo gallery cannot confirm upload");
 check(!await f.run()&&f.media===1,"retry never uploads uncertain media twice");
 f.images=[photo];
 check(await f.run()&&f.media===1,"late exact image resolves the pending job");
}
{
 const f=fixture();f.mode="delayed";
 check(!await f.run(),"read back before confirming converted media");
 f.images=[converted];
 check(await f.run()&&f.media===1,"stable attachment id confirms changed URL after delay");
}
{
 const f=fixture();f.images=[photo];
 check(await f.run()&&!f.media&&!f.payload.images&&f.payload.stock_quantity===2,"already attached photo only updates other fields");
}
{
 const f=fixture();f.mode="converted";
 check(await f.run()&&await f.run()&&f.media===1,"converted media is not uploaded again");
}
{
 const f=fixture(true);f.mode="lost";
 check(!await f.run(),"lost create response");
 check(await f.run()&&f.created===1&&f.media===1&&f.link===42,"recover created product by SKU, no duplicate");
}
{
 const f=fixture();f.sku="OTHER";
 check(!await f.run()&&!f.posted,"wrong SKU refused before upload");
 const g=fixture();g.mode="wrong";
 check(!await g.run(),"wrong SKU in response refused");
}
{
 const f=fixture();f.enabled=false;
 check(await f.run()&&f.payload.regular_price==="990"&&!f.payload.images,"price/stock only");
 const g=fixture();g.photos=[];g.images=[photo];
 check(await g.run()&&!g.payload.images,"empty source never erases gallery");
 const h=fixture();h.photos=["invalid"];
 check(!await h.run()&&!h.posted,"invalid photo cannot replace gallery");
}
{
 const f=fixture(true);f.mode="converted";f.enabled=false;
 check(await f.run()&&await f.run()&&f.media===1&&f.created===1&&f.link===42,"creation only photo policy");
 const g=fixture();g.images=[{id:77,src:scaled}];
 check(!await g.run()&&!await g.run()&&g.media===1,"unchanged unrelated attachment cannot confirm upload");
 const h=fixture();h.mode="error";
 check(!await h.run()&&!await h.run()&&h.media===1,"embedded error is not confirmation");
 const j=fixture();j.photos=[src,""];
 check(!await j.run()&&!j.posted,"partial invalid gallery preserved");
 const k=fixture();k.mode="delayed";
 check(!await k.run(),"awaiting converted upload");
 k.images=[{id:82,src:scaled}];
 check(!await k.run()&&k.media===1,"different attachment id after delay is not proof");
}

{
 const f=fixture(true);f.enabled=false;f.exists=true;f.images=undefined;
 check(await f.run()&&f.link===42&&!f.media&&!f.payload.images&&f.payload.stock_quantity===2,"link an existing SKU with stock only, no gallery required");
}
