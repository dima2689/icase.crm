import assert from "node:assert/strict";
import { handle } from "../workflow-woo-order/handler.ts";

const secret = "local-test-secret".repeat(3);
const calls: unknown[] = [];
const orders = new Set<string>();
const rpc = async (name: string, args?: Record<string, unknown>) => {
  if (name === "workflow_woo_config")
    return { icase_workflow_woo_secret: secret, icase_workflow_woo_store: "store", icase_workflow_woo_actor: "actor" };
  assert.equal(name, "workflow_woo_ingest");
  calls.push(args?.p);
  const p = args?.p as { externalId: string; operation: string };
  const replayed = orders.has(p.externalId) && p.operation === "reserve";
  orders.add(p.externalId);
  return { state: p.operation === "cancel" ? "CANCELLED" : "RESERVED", replayed };
};
const url = "https://example.invalid/functions/v1/workflow-woo-order";
async function send(payload: unknown, tampered = false) {
  const body = JSON.stringify(payload);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const signature = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return handle(new Request(url, {
    method: "POST", headers: { "X-WC-Webhook-Signature": signature }, body: body + (tampered ? " " : ""),
  }), rpc);
}
const order = {
  id: 1024, status: "on-hold", date_paid_gmt: null, currency: "RUB",
  total: "203.40", line_items: [{ sku: "BATCH", quantity: 2, total: "203.40" }],
  billing: { phone: "8 (900) 000-01-23", first_name: "Тест", last_name: "Покупатель" },
};
assert.equal((await handle(new Request(url, { method: "POST", body: "webhook_id=11" }), rpc)).status, 200);
assert.equal((await send(order, true)).status, 401);
assert.equal((await send({ ...order, date_paid_gmt: "2026-12-02T01:00:00" })).status, 422);
assert.equal((await send({ ...order, shipping_total: "100.00" })).status, 422);
assert.equal((await send({ ...order, total: "203.41" })).status, 422);
assert.equal((await send({ ...order, line_items: [{ ...order.line_items[0], sku: "" }] })).status, 422);
assert.equal(calls.length, 0);
assert.deepEqual(await (await send(order)).json(), { state: "RESERVED", replayed: false });
assert.deepEqual(calls[0], {
  externalId: "1024", operation: "reserve", phone: "+79000000123", name: "Тест Покупатель",
  items: [{ sku: "BATCH", quantity: 2, unitPriceRub: "101.70" }],
});
assert.deepEqual(await (await send({ ...order, status: "pending" })).json(), { state: "RESERVED", replayed: true });
assert.equal((await (await send({ id: order.id, status: "cancelled" })).json()).state, "CANCELLED");
assert.deepEqual(calls.at(-1), { externalId: "1024", operation: "cancel" });
console.log("Woo webhook tests passed");
