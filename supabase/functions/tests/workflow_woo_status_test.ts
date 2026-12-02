import assert from "node:assert/strict";
import { handle } from "../workflow-woo-status/handler.ts";

const url = "https://example.invalid/functions/v1/workflow-woo-status";
const secret = "word-separate-status-read-key".repeat(2);
const now = 1796184000000, time = String(now/1000), id = "803";
const calls: string[] = [];
const rpc = (name: string, args?: Record<string, unknown>) => {
  calls.push(name);
  return Promise.resolve(name === "workflow_woo_status_config"
    ? {icase_workflow_woo_status_secret:secret,icase_workflow_woo_store:"store"}
    : args?.p_external_id === id ? {id,fulfillment:"collected"} : null);
};
const enc = new TextEncoder();
const key = await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
async function sign(requestId: string, timestamp: string) {
  const bytes = await crypto.subtle.sign("HMAC",key,enc.encode("icase-woo-status/v1\n"+timestamp+"\n"+requestId));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
async function send(requestId: string, timestamp = time, sig?: string) {
  return handle(new Request(url,{method:"POST",headers:{
    "x-icase-order":requestId,"x-icase-time":timestamp,"x-icase-signature":sig??await sign(requestId,timestamp),
  }}),rpc,now);
}
assert.equal((await handle(new Request(url),rpc,now)).status,405);
assert.equal((await send(id,String(Number(time)-91))).status,401);
assert.equal((await send("0803")).status,401);
assert.equal(calls.length,0);
assert.equal((await send("804",time,await sign(id,time))).status,401);
assert.deepEqual(calls,["workflow_woo_status_config"]);
assert.equal((await send("804")).status,404);
const r = await send(id);
assert.equal(r.headers.get("cache-control"),"private, no-store");
assert.deepEqual(await r.json(),{id,fulfillment:"collected"});
console.log("Woo status edge tests passed");
