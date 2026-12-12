/* iCase CRM · service worker: оболочка приложения открывается без сети; запросы к базе остаются сетевыми */
const VER="icase-v66";
const SHELL=["./", "index.html", "styles.css?v=66", "manifest.webmanifest", "manifest-pos.webmanifest", "manifest-service.webmanifest", "icons/pos-192.png", "icons/service-192.png", "icons/icon-192.png", "icons/apple-touch-icon.png", "icons/logo.svg", "js/vendor/supabase.js", "js/config.js", "js/core.js?v=60", "js/brand.js?v=60", "js/db.js?v=60", "js/ui.js?v=60", "js/workspace.js?v=60", "js/app.js?v=60", "js/serial.js?v=60", "js/vendor/qrcode.js", "js/vendor/jsbarcode.min.js", "js/vendor/zxing.min.js", "js/print.js?v=60", "js/pos-pin.js?v=65", "js/pos-cache.js?v=65", "js/offline-pos.js?v=63", "js/pos.js?v=66", "js/till.js?v=66", "js/stock.js?v=60", "js/market-prices.js?v=60", "js/receive.js?v=60", "js/invoice-ocr.js?v=60", "js/clients.js?v=60", "js/reports.js?v=60", "js/moysklad.js?v=60", "js/settings.js?v=60", "js/site.js?v=60", "js/suppliers.js?v=60", "js/printui.js?v=60", "js/finance.js?v=60", "js/finlinks.js?v=60", "js/analytics.js?v=60", "js/repairs.js?v=60", "js/purchase.js?v=60", "js/payroll.js?v=60", "js/docs.js?v=60", "js/links.js?v=60", "js/stage4.js?v=60", "js/evotor.js?v=60", "js/imei.js?v=60", "js/validate.js?v=60", "js/approval.js?v=60", "js/preorder.js?v=60", "js/repair2.js?v=60", "js/workspace-views.js?v=60", "js/help.js?v=60", "js/mobile.js?v=60"];
const VERSIONED=new Set([]);
self.addEventListener("install",e=>{e.waitUntil(caches.open(VER).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==VER).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
const isScriptOrStyle=response=>response?.ok&&/javascript|text\/css/i.test(response.headers.get("Content-Type")||"");
async function versionedAsset(request){
  const cache=await caches.open(VER).catch(()=>null);
  const hit=cache&&await cache.match(request).catch(()=>null);
  if(isScriptOrStyle(hit))return hit;
  const response=await fetch(request);
  if(cache&&isScriptOrStyle(response))await cache.put(request,response.clone()).catch(()=>{});
  return response;
}
self.addEventListener("fetch",e=>{const r=e.request;if(r.method!=="GET")return;const u=new URL(r.url);
  /* шрифты — из кэша */
  if(u.host==="fonts.googleapis.com"||u.host==="fonts.gstatic.com"){e.respondWith(caches.open(VER).then(c=>c.match(r).then(hit=>hit||fetch(r).then(res=>{if(res.ok||res.type==="opaque")c.put(r,res.clone());return res}))));return}
  if(u.origin!==self.location.origin)return; /* Supabase и прочее — только сеть */
  if(VERSIONED.has(u.pathname.slice(1)+u.search)){e.respondWith(versionedAsset(r));return}
  const versioned=u.searchParams.has("v")&&/\.(?:js|css)$/.test(u.pathname);
  /* свои файлы: сначала сеть (всегда свежая версия), без сети — кэш */
  e.respondWith(fetch(r).then(res=>{if(res.ok&&(!versioned||isScriptOrStyle(res))){const cp=res.clone();caches.open(VER).then(c=>c.put(r,cp))}return res})
    .catch(()=>caches.match(r,{ignoreSearch:!versioned}).then(hit=>hit||(r.mode==="navigate"?caches.match("index.html"):Response.error()))));
});
