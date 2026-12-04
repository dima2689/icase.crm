/* iCase CRM · service worker: оболочка приложения открывается без сети; данные базы не кэшируются */
const VER="icase-v46";
const SHELL=["./", "index.html", "styles.css?v=42", "manifest.webmanifest", "manifest-pos.webmanifest", "manifest-service.webmanifest", "icons/pos-192.png", "icons/service-192.png", "icons/icon-192.png", "icons/apple-touch-icon.png", "js/vendor/supabase.js", "js/config.js", "js/core.js", "js/brand.js", "icons/logo.svg", "js/db.js", "js/ui.js", "js/serial.js", "js/vendor/qrcode.js", "js/vendor/jsbarcode.min.js", "js/vendor/zxing.min.js", "js/print.js", "js/pos.js?v=32", "js/stock.js", "js/market-prices.js", "js/receive.js", "js/clients.js", "js/reports.js", "js/moysklad.js", "js/settings.js", "js/site.js", "js/suppliers.js", "js/printui.js", "js/finance.js", "js/finlinks.js", "js/analytics.js", "js/repairs.js", "js/purchase.js", "js/payroll.js", "js/docs.js", "js/links.js", "js/stage4.js", "js/evotor.js", "js/imei.js", "js/validate.js", "js/approval.js", "js/preorder.js", "js/repair2.js", "js/workspace.js", "js/workspace-views.js", "js/help.js", "js/mobile.js", "js/workstation.js", "js/workstation-pos.js", "js/workstation-trade.js", "js/workstation-modules.js", "js/workstation-receive.js",  "js/app.js"];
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
