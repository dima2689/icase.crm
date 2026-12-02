import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readShowroomStock } from "../lib/icase-stock.server.ts";
process.env.ICASE_WEB_STOCK_URL="https://example.invalid/functions/v1/workflow-web-stock";
process.env.ICASE_WEB_STOCK_SECRET="a-sample-stock-secret-that-is-long-enough";
let items=[{sku:"GLASS",available:2}];
const originalFetch=globalThis.fetch;
globalThis.fetch=async (url,init)=>{
  assert.equal(url,process.env.ICASE_WEB_STOCK_URL);
  assert.equal(init?.cache,"no-store");
  assert.equal(init?.redirect,"error");
  const h=new Headers(init?.headers);
  const body=String(init?.body);
  assert.deepEqual(JSON.parse(body),{skus:["GLASS"]});
  assert.equal(h.get("x-icase-signature"),createHmac("sha256",process.env.ICASE_WEB_STOCK_SECRET!)
    .update("icase-web-stock/v1\n"+h.get("x-icase-time")+"\n"+body).digest("hex"));
  return Response.json({asOf:"2026-12-02T07:00:00Z",items});
};
try {
  assert.deepEqual((await readShowroomStock(["GLASS"]))?.items,items);
  items=[{sku:"OTHER",available:9}];
  assert.equal(await readShowroomStock(["GLASS"]),null);
  assert.equal(await readShowroomStock([]),null);
} finally {
  globalThis.fetch=originalFetch;
}
console.log("Web stock Next.js adapter tests passed");
