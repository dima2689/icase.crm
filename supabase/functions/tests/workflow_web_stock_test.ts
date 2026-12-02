import assert from "node:assert/strict";
import { handle } from "../workflow-web-stock/handler.ts";
const url = "https://example.invalid/functions/v1/workflow-web-stock";
const secret="a-dedicated-secret-only-for-stock".repeat(2), now=1796184000000;
const time=String(now/1000), calls:unknown[]=[];
const rpc=(name:string,args?:Record<string,unknown>)=>{
  calls.push([name,args]);
  return Promise.resolve(name==="workflow_web_stock_config"
    ? {icase_workflow_web_stock_secret:secret,icase_workflow_woo_store:"store",icase_workflow_web_stock_skus:'["GLASS"]'}
    : {asOf:"2026-12-02T00:00:00Z",items:[{sku:"GLASS",available:0}]});
};
const enc=new TextEncoder();
const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
async function signed(body:string,ts=time) {
  const mac=await crypto.subtle.sign("HMAC",key,enc.encode("icase-web-stock/v1\n"+ts+"\n"+body));
  return Array.from(new Uint8Array(mac),v=>v.toString(16).padStart(2,"0")).join("");
}
async function send(body:string,ts=time,signature?:string) {
  const stream=new ReadableStream({start(c){c.enqueue(enc.encode(body));c.close();}});
  const init={method:"POST",body:stream,duplex:"half" as const,headers:{
    "x-icase-time":ts,"x-icase-signature":signature??await signed(body,ts),
  }};
  return handle(new Request(url,init),rpc,now);
}
assert.equal((await send("x".repeat(32769))).status,413);
assert.equal((await send('{"skus":["GLASS"]}',String(Number(time)-91))).status,401);
assert.equal(calls.length,0);
assert.equal((await send('{"skus":["OTHER"]}',time,await signed('{"skus":["GLASS"]}'))).status,401);
assert.deepEqual(calls,[["workflow_web_stock_config",undefined]]);
assert.equal((await send('{"skus":[" GLASS"]}')).status,422);
assert.equal((await send(JSON.stringify({skus:Array(51).fill("GLASS")}))).status,422);
const r=await send('{"skus":["GLASS","GLASS"]}');
assert.equal(r.headers.get("cache-control"),"private, no-store");
assert.equal(r.status,200);
assert.deepEqual(calls.at(-1),["workflow_web_stock",{p_skus:["GLASS"]}]);
assert.deepEqual((await r.json()).items,[{sku:"GLASS",available:0}]);
console.log("Web stock edge tests passed");
