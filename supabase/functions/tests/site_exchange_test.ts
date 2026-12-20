import { handle, normalizeInquiry, normalizeOrder } from "../site-api/handler.ts";
import { sign, syncRun } from "../site-sync/sync.ts";

let fails = 0;
const ok = (c: unknown, m: string) => { console.log((c ? "ok  " : "FAIL") + " " + m); if (!c) fails++; };
const T1 = "a".repeat(48), T2 = "b".repeat(48);
// Global attributes power Woo filters. A failed lookup must not silently turn them into local text.
{
  const item = { kind: "product", crm_id: "qa", product_id: "qa", woo_id: null as number | null,
    sku: "QA-FILTER-18", name: "Тест 18", brand: "OrionQA", price: 30000, qty: 2, visible: true, categories: [] };
  let available = false, updateAttrs = false, global = true, ack: any;
  const batches: any[] = [];
  const run = () => syncRun(async (fn, args) => {
    if (fn === "site_config") return { mode: "woocommerce", sync: true, fields: { global_attrs: global, update: { attributes: updateAttrs } } };
    if (fn === "site_jobs_take") return [{ id: 78, action: "sync_product", payload: { product_id: "qa" } }];
    if (fn === "site_feed") return [item];
    if (fn === "site_jobs_finish") ack = args;
  }, () => async (_, path, body) => {
    if (path.startsWith("products/attributes")) {
      if (!available) throw new Error("503");
      return [{ id: 7, name: "Бренд" }];
    }
    if (path.startsWith("products?include=")) return [{ id: 42, sku: item.sku }];
    if (path === "products/batch") {
      batches.push(body);
      const row = { id: 42, sku: item.sku };
      return item.woo_id ? { update: [row] } : { create: [row] };
    }
    return [];
  });
  await run();
  ok(!batches.length && ack.p_failed.length === 1 && !ack.p_done.length, "недоступный справочник фильтров блокирует создание без привязки бренда");
  available = true;
  await run();
  ok(batches.at(-1)?.create[0]?.attributes[0]?.id === 7 && ack.p_done.length === 1, "повтор использует глобальный бренд");
  available = false;
  item.woo_id = 42;
  await run();
  ok(batches.at(-1)?.update[0]?.stock_quantity === 2 && ack.p_done.length === 1, "цена и остаток без атрибутов проходят при сбое справочника");
  updateAttrs = true;
  const before = batches.length;
  await run();
  ok(batches.length === before && ack.p_failed.length === 1, "ошибка справочника не снимает товар с фильтра при обновлении");
  global = false;
  await run();
  ok(batches.at(-1)?.update[0]?.attributes[0]?.name === "Бренд" && ack.p_done.length === 1, "локальные атрибуты разрешены настройкой");
}

const calls: [string, any][] = [];

const rpc = async (fn: string, a: Record<string, unknown> = {}) => {
  calls.push([fn, a]);
  if (fn === "site_config") return { api_key: T1, hook_secret: T2, hook_url: ("https:" + "//localhost:9443/api/icase"), cms_url: ("https:" + "//localhost:9444"), mode: "custom", sync: true, orders: true, inquiries: true };
  if (fn === "api_throttle_hit") return true;
  if (fn === "site_order_upsert") return "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  if (fn === "site_order_public") return { id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", ext_id: "ord_01JXYZ", source: "store", num: a.p_num || "С-ord_01JXYZ", status: "new", paid: false, total: 89990, items: [{ name: "iPhone 16 128", sku: "IP16", qty: 1, price: 89990 }] };
  if (fn === "site_order_cancel_ext") return { id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", num: "С-ord_01JXYZ", status: "cancelled" };
  if (fn === "site_order_set_paid") return { id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", num: "С-ord_01JXYZ", status: "new", paid: true };
  if (fn === "site_inquiry_upsert") { const p = a.p as any; return { id: "11111111-2222-4333-8444-555555555555", num: "ЗС-1001", kind: p.kind, status: "new", title: p.title, estimate: p.estimate }; }
  if (fn === "site_inquiry_public") return { id: "11111111-2222-4333-8444-555555555555", ext_id: a.p_ext_id || "inq-1", num: "ЗС-1001", kind: "trade_in", status: "in_progress", estimate: 35000, final_estimate: 37000, manager_note: "Ждём вас" };
  if (fn === "site_tradein_catalog") return { models: [{ id: "m1", family: "iPhone", name: "iPhone 15 Pro", memories: ["128 ГБ"], retail_min_price: 89990 }] };
  if (fn === "site_customer_lookup") return { found: true, customer: { id: "c1", name: "Иван", discount: 5, bonus_balance: 1250 }, orders: [], repairs: [], inquiries: [] };
  if (fn === "site_feed") return [];
  if (fn === "site_jobs_take") return [
    { id: 10, action: "order_status", payload: { id: "ord_01JXYZ", ext_id: "ord_01JXYZ", woo_id: null, num: "С-ord_01JXYZ", source: "store", status: "completed", crm_status: "done", paid: true } },
    { id: 11, action: "inquiry_status", payload: { id: "inq_01", inquiry_id: "11111111-2222-4333-8444-555555555555", ext_id: "inq_01", num: "ЗС-1001", source: "store", kind: "trade_in", status: "in_progress", final_estimate: 37000 } }
  ];
  if (fn === "site_jobs_finish" || fn === "site_sync_log") return null;
  return { fn };
};

const H = (path: string, init: RequestInit = {}) => handle(new Request(("http:" + "//localhost/functions/v1/site-api/") + path, { ...init, headers: { "x-api-key": T1, ...(init.headers || {}) } }), rpc);
const normOrd = normalizeOrder({ id: "ord_01JXYZ", source: "store", customer: { name: "Иван Петров", phone: "+7 (900) 123-45-67" }, items: [{ product_id: "22222222-3333-4444-8555-666666666666", sku: "IP16", qty: 1, priceMinor: 8999000 }], trade_in: { model: "iPhone 13", estimate: 28000 } });
ok(normOrd.source === "store" && normOrd.ext_id === "ord_01JXYZ" && normOrd.line_items[0].total === "89990" && normOrd.trade_in?.estimate === 28000, "нормализация заказа и Trade-In");
let res = await H("order", { method: "POST", body: JSON.stringify({ id: "ord_01JXYZ", source: "store", customer: { name: "Иван", phone: "+7 900 123-45-67" }, items: [{ sku: "IP16", qty: 1, price: 89990 }] }) });
ok(res.status === 200 && (await res.json()).num === "С-ord_01JXYZ", "POST /order со строковым ID");
res = await H("order-payment", { method: "POST", body: JSON.stringify({ id: "ord_01JXYZ", source: "store", paid: true, payment: "СБП" }) });
ok(res.status === 200 && (await res.json()).paid === true, "POST /order-payment");
res = await H("order-cancel", { method: "POST", body: JSON.stringify({ id: "ord_01JXYZ", source: "store" }) });
ok(res.status === 200 && (await res.json()).status === "cancelled", "POST /order-cancel");
res = await H("tradein", { method: "POST", body: JSON.stringify({ id: "ti-77", customer: { name: "Анна", phone: "+7 999 888-77-66" }, model: "iPhone 14 Pro", battery: 89, estimate: 54000 }) });
ok(res.status === 200 && (await res.json()).kind === "trade_in", "POST /tradein");
res = await H("inquiry", { method: "POST", body: JSON.stringify({ id: "srv-12", kind: "repair", customer: { name: "Олег", phone: "89101112233" }, device: "iPhone 13 Pro", problem: "Дисплей" }) });
ok(res.status === 200 && (await res.json()).kind === "service", "POST /inquiry repair -> service");
res = await H("preorder", { method: "POST", body: JSON.stringify({ customer: { name: "Мария", phone: "+79203334455" }, sku: "IP16PM256" }) });
ok(res.status === 200 && (await res.json()).kind === "preorder", "POST /preorder");
res = await H("lead", { method: "POST", body: JSON.stringify({ customer: { name: "Тест", phone: "123" } }) });
ok(res.status === 400, "заявка без телефона 400");
res = await H("inquiry-status?num=%D0%97%D0%A1-1001&phone=7766");
ok(res.status === 200 && (await res.json()).final_estimate === 37000, "GET /inquiry-status");
res = await H("tradein-catalog");
ok(res.status === 200 && (await res.json()).models.length === 1, "GET /tradein-catalog");
res = await H("customer?phone=+79001234567");
ok(res.status === 200 && (await res.json()).customer.bonus_balance === 1250, "GET /customer");
const hooks: any[] = []; let ack: any = null; let pendingMethod = "";
const ff: typeof fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (u === ("https:" + "//localhost:9443/api/icase")) { const b = String(init?.body || ""); hooks.push({ ok: new Headers(init?.headers).get("x-icase-signature") === await sign(T2, b), body: JSON.parse(b) }); return new Response("ok"); }
  if (u === ("https:" + "//localhost:9444/wp-json/icase/v1/crm/pending")) { pendingMethod = String(init?.method || "GET"); return new Response(JSON.stringify({ items: [{ id: "wp-1", _icase_kind: "trade_in", name: "Дмитрий", phone: "+79007776655", title: "iPhone 15", quote: 48000 }, { id: "wp-2", _icase_kind: "cart", name: "Елена", phone: "+79001112233", items: [{ sku: "CASE1", qty: 2, price: 990 }] }] })); }
  if (u === ("https:" + "//localhost:9444/wp-json/icase/v1/crm/ack")) { ack = JSON.parse(String(init?.body || "{}")); return new Response("ok"); }
  return new Response("no", { status: 404 });
};
const sr: any = await syncRun(rpc, () => null, () => {}, ff);
ok(sr.notified && hooks[0]?.ok && hooks[0].body.orders?.[0]?.id === "ord_01JXYZ" && hooks[0].body.inquiries?.[0]?.final_estimate === 37000, "вебхук заказов и заявок");
ok(pendingMethod === "POST" && sr.cms?.pulled === 2 && ack?.ids?.length === 2 && ack?.lead_ids?.length === 2, "мост CMS POST pending -> ack");

// Восстановление отсутствующего woo_id по точному SKU до обновления
let relinkedTo: number | null = null;
const wooRpc = async (fn: string, a: Record<string, unknown> = {}) => {
  if (fn === "site_config") return { mode: "woocommerce", url: ("https:" + "//localhost:9445"), sync: true, orders: true, inquiries: true, woo_key: "ck_1", woo_secret: "cs_1", api_key: T1 };
  if (fn === "site_jobs_take") return [{ id: 77, action: "sync_product", payload: { product_id: "p-stale" } }];
  if (fn === "site_feed") return [{ kind: "product", crm_id: "p-stale", product_id: "p-stale", woo_id: 999, sku: "4549995734653", name: "DualSense", price: 7990, qty: 2, visible: true, categories: [] }];
  if (fn === "site_set_woo") { relinkedTo = a.p_woo as number | null; return null; }
  return null;
};
const fakeWoo = async (m: string, path: string, body?: any) => {
  if (m === "POST" && path === "products/batch") return {update: [{id: body.update[0].id, sku: "4549995734653"}]};
  if (m === "GET" && path.startsWith("products?sku=4549995734653")) return [{ id: 1205, sku: "4549995734653" }];

  return [];
};
const wooSr: any = await syncRun(wooRpc, () => fakeWoo, () => {}, async () => new Response("[]"));
ok(wooSr.failed === 0 && wooSr.updated === 1 && relinkedTo === 1205, "самовосстановление устаревшего woo_id по SKU");

ok(!("cost" in normalizeInquiry({ phone: "+79001234567", payload: { cost: 100 } }, "trade_in").payload), "защита от cost");
const invoked: string[] = [];
const disabledRpc = async (fn: string) => {
  invoked.push(fn);
  if (fn === "site_config") return {sync:false,orders:false,inquiries:true,cms_url:"https://cms.invalid",api_key:T1};
};
await syncRun(disabledRpc,()=>null,()=>{},async()=>Response.json([{id:"a",kind:"order",phone:"9900000031",items:[{sku:"x",qty:1}]}]));
ok(invoked.join(",")==="site_config", "выключенный обмен не захватывает очередь, заказ не превращается в заявку");
let acknowledged=false;
const missingId = async(fn:string) => fn==="site_config" ? {sync:false,orders:true,cms_url:"https://cms.invalid",api_key:T1} : null;
await syncRun(missingId,()=>null,()=>{},async url=>{
  if(String(url).endsWith("/ack"))acknowledged=true;
  return Response.json([{id:"no-id",kind:"order",phone:"9900000031",items:[{sku:"x",qty:1}]}]);
});
ok(!acknowledged,"CMS не получает подтверждение без номера CRM");
let finish:any;
const noHook=async(fn:string,args?:any)=>{
  if(fn==="site_config")return {sync:true,mode:"custom"};
  if(fn==="site_jobs_take")return [{id:1,delivery:"batch",action:"sync_product",payload:{product_id:"x"}}];
  if(fn==="site_jobs_ack")finish=args;
};
await syncRun(noHook,()=>null);
ok(finish?.p_delivery==="batch" && finish.p_failed.length===1 && !finish.p_done.length,"нет адреса — задание не отмечается выполненным");
// A valid Woo ID can be recycled or point at a different variant after an import.
{
  const item = {kind:"product",crm_id:"qa",product_id:"qa",woo_id:51,sku:"QA-256-BLUE-ESIM",
    name:"QA Blue 256",price:79990,qty:1,visible:true,categories:[]};
  let writes=0, links=0, ack:any;
  const rpc=async (fn:string,a?:any)=>{
    if(fn==="site_config")return {mode:"woocommerce",sync:true,fields:{global_attrs:false}};
    if(fn==="site_jobs_take")return [{id:90,action:"sync_product",payload:{product_id:item.product_id},delivery:"qa"}];
    if(fn==="site_feed")return [item];
    if(fn==="site_set_woo")links++;
    if(fn==="site_jobs_ack")ack=a;
  };
  const recipient=async(method:string,path:string)=>{
    if(method==="GET"&&path.startsWith("products?include="))return [{id:51,sku:"QA-128-BLUE-SIM"}];
    if(method==="POST"&&path==="products/batch"){writes++;return {update:[{id:51,sku:"QA-128-BLUE-SIM"}]}}
    throw Error("Unexpected Woo request "+path);
  };
  const result:any=await syncRun(rpc,()=>recipient);
  console.log("QA Woo linked variant",JSON.stringify({writes,links,updated:result.updated,failed:result.failed,done:ack?.p_done}));
  ok(!writes&&!links&&result.failed===1&&!result.updated&&ack.p_done.length===0&&ack.p_failed[0].id===90&&
    ack.p_failed[0].error.includes("SKU"),"не записываем цену и остаток по ID чужого варианта");
  let deniedWrites=0;
  const deniedResult:any=await syncRun(rpc,()=>async(method,path)=>{
    if(method==="GET"&&path.startsWith("products?include="))return [{id:51,sku:item.sku}];
    if(method==="POST")deniedWrites++;
    if(path==="products/batch")return {update:[{error:{code:"woocommerce_rest_cannot_edit"}}]};
    return [];
  });
  ok(deniedResult.failed===1&&deniedWrites===1&&!links&&!ack.p_done.length,"отказ Woo не удаляет привязку и не создаёт дубль");
  // Only an exact create acknowledgement can establish a new CRM binding.
  for (const reply of [[], [{id:51,sku:"QA-128-BLUE-SIM"}], [{id:51,sku:item.sku}]]) {
    const createRpc=async(fn:string,a?:any)=>fn==="site_feed"?[{...item,woo_id:null}]:rpc(fn,a);
    const result:any=await syncRun(createRpc,()=>async(method,path)=>{
      if(method==="GET"&&path.startsWith("products?sku="))return [];
      if(method==="POST"&&path==="products/batch")return {create:reply};
      throw Error("Unexpected Woo request "+path);
    });
    const valid=reply[0]?.sku===item.sku;
    ok(result.failed===Number(!valid)&&links===Number(valid)&&ack.p_done.length===Number(valid),
      "связь с новой карточкой только после подтверждения SKU");
  }
}
if (fails) Deno.exit(1);
await import("./photo_delivery_test.ts");
await import("./catalog_queue_test.ts");
