/* iCase CRM · service worker: оболочка приложения открывается без сети; данные базы не кэшируются */
const VER="icase-v55";
const SHELL=["./", "index.html", "styles.css?v=55", "manifest.webmanifest", "manifest-pos.webmanifest", "manifest-service.webmanifest", "icons/pos-192.png", "icons/service-192.png", "icons/icon-192.png", "icons/apple-touch-icon.png", "js/vendor/supabase.js", "js/config.js", "js/core.js", "js/brand.js", "icons/logo.svg", "js/db.js?v=55", "js/ui.js?v=55", "js/serial.js?v=55", "js/vendor/qrcode.js", "js/vendor/jsbarcode.min.js", "js/vendor/zxing.min.js", "js/print.js?v=55", "js/pos.js?v=55", "js/stock.js?v=55", "js/market-prices.js?v=55", "js/receive.js?v=55", "js/clients.js", "js/reports.js?v=55", "js/moysklad.js", "js/settings.js?v=55", "js/site.js?v=55", "js/suppliers.js?v=55", "js/printui.js?v=55", "js/finance.js?v=55", "js/finlinks.js", "js/analytics.js?v=55", "js/repairs.js?v=55", "js/purchase.js", "js/payroll.js", "js/docs.js?v=55", "js/links.js?v=55", "js/stage4.js?v=55", "js/evotor.js", "js/imei.js", "js/validate.js?v=55", "js/approval.js", "js/preorder.js?v=55", "js/repair2.js?v=55", "js/workspace.js?v=55", "js/workspace-views.js", "js/help.js", "js/mobile.js", "js/app.js"];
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
