/* iCase CRM · service worker: оболочка приложения открывается без сети; запросы к базе остаются сетевыми */
const VER="icase-v234";
const SHELL=["./", "index.html", "js/vendor/tabulator.min.css?v=6.3.1", "styles.css?v=230", "manifest.webmanifest", "manifest-pos.webmanifest", "manifest-service.webmanifest", "icons/pos-192.png", "icons/service-192.png", "icons/icon-192.png", "icons/apple-touch-icon.png", "icons/logo.svg", "js/vendor/supabase.js", "js/config.js", "js/lib/sentry.min.js", "js/lib/zod.min.js", "js/core.js?v=228", "js/utils/error-tracker.js?v=1", "js/validators/sale.schema.js?v=1", "js/brand.js?v=60", "js/db.js?v=221", "js/ui.js?v=221", "js/lib/fuse.min.js", "js/lib/imask.min.js", "js/lib/tinykeys.min.js", "js/utils/search.js?v=1", "js/utils/masks.js?v=1", "js/utils/hotkeys.js?v=1", "js/workspace.js?v=224", "js/pos-cache.js?v=221", "js/app.js?v=149", "js/serial.js?v=179", "js/offline-pos.js?v=203", "js/pos-cart.js?v=174", "js/vendor/qrcode.js", "js/vendor/jsbarcode.min.js", "js/lib/tabulator.min.js", "js/print.js?v=218", "js/pos-pin.js?v=84", "js/pos.js?v=234", "js/till.js?v=216", "js/service-stock.js?v=196", "js/stock.js?v=231", "js/inventory.js?v=169", "js/shipments.js?v=175", "js/market-prices.js?v=189", "js/receive.js?v=228", "js/invoice-ocr.js?v=228", "js/clients.js?v=215", "js/reports.js?v=224", "js/moysklad.js?v=161", "js/settings.js?v=220", "js/site.js?v=218", "js/suppliers.js?v=176", "js/printui.js?v=217", "js/finance.js?v=167", "js/finlinks.js?v=86", "js/analytics.js?v=190", "js/repairs.js?v=196", "js/purchase.js?v=211", "js/payroll.js?v=60", "js/docs.js?v=217", "js/lib/compressor.min.js", "js/utils/image-compress.js?v=1", "js/lib/pdf-fonts.min.js", "js/lib/pdfme.min.js", "js/utils/pdf-docs.js?v=2", "js/links.js?v=211", "js/stage4.js?v=219", "js/evotor.js?v=61", "js/imei.js?v=170", "js/validate.js?v=214", "js/approval.js?v=86", "js/preorder.js?v=213", "js/repair2.js?v=196", "js/control.js?v=167", "js/repair-mentions.js?v=185", "js/repair-desk.js?v=191", "js/workspace-views.js?v=185", "js/onboarding.js?v=178", "js/help.js?v=216", "js/mobile.js?v=185", "js/vendor/fonts/type.css?v=103", "js/vendor/fonts/inter-cyrillic.woff2", "js/vendor/fonts/inter-latin.woff2", "js/vendor/fonts/jetbrainsmono-cyrillic.woff2", "js/vendor/fonts/jetbrainsmono-latin.woff2", "js/vendor/fonts/dejavu-sans-regular.ttf", "js/vendor/fonts/dejavu-sans-bold.ttf"];
const VERSIONED=new Set([]);
const configPath=SHELL.find(path=>path.split("?")[0]==="js/config.js");
const appRoot=new URL("./",self.location.href).pathname;
const isScriptOrStyle=response=>response?.ok&&/javascript|text\/css/i.test(response.headers.get("Content-Type")||"");

// HTML and configuration block parsing before the register can check its local shift.
// A successful fetch only guarantees headers. Check the complete body before using it.
async function completeShell(response,html){
  if(!response?.ok||response.redirected)return false;
  const type=response.headers.get("Content-Type")||"";
  const expected=html?/text\/html/i:/javascript/i;
  if(!expected.test(type))return false;
  const body=await response.clone().text();
  return html?body.includes("js/config.js")&&body.includes("</html>"):
    body.includes("window.ICASE_CONFIG")&&body.includes("supabaseUrl")&&body.includes("supabaseKey")&&/}\s*;?\s*$/.test(body);
}
async function installShell(){
  const cache=await caches.open(VER);
  await cache.addAll(SHELL);
  const assets=await Promise.all([...VERSIONED].map(path=>cache.match(path)));
  if(!assets.every(isScriptOrStyle)||
     !await completeShell(await cache.match("index.html"),true)||
     !await completeShell(await cache.match(configPath),false)){
    throw new Error("Получена неполная версия приложения");
  }
  await self.skipWaiting();
}
self.addEventListener("install",e=>e.waitUntil(installShell()));
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==VER).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("message",e=>{if(e.data==="SKIP_WAITING")self.skipWaiting()});
async function loadShell(request,html){
  // Use only the installed pair. Never overwrite it with a partial or newer navigation.
  const saved=await caches.match(html?"index.html":configPath,{cacheName:VER}).catch(()=>null);
  if(!saved)return fetch(request);
  if(self.navigator.onLine===false)return saved;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),1500);
  try{
    const response=await fetch(request,{signal:controller.signal});
    if(response.status===401||response.status===403)return response;
    return await completeShell(response,html)?response:saved;
  }catch{
    return saved;
  }finally{
    clearTimeout(timer);
  }
}
async function versionedAsset(request){
  const cache=await caches.open(VER).catch(()=>null);
  const hit=cache&&await cache.match(request).catch(()=>null);
  if(isScriptOrStyle(hit))return hit;
  const response=await fetch(request);
  if(cache&&isScriptOrStyle(response))await cache.put(request,response.clone()).catch(()=>{});
  return response;
}
const isGlitchTipUrl=u=>/\/api\/(?:\d+|0)\/(?:envelope|store|security)\/?$/i.test(u.pathname)||u.searchParams.has("sentry_key")||u.searchParams.has("sentry_version");
self.addEventListener("fetch",e=>{const r=e.request;const u=new URL(r.url);
  /* Запросы к GlitchTip / Sentry (envelope, store) никогда не перехватываются кэшем SW */
  if(isGlitchTipUrl(u)||r.method!=="GET")return;
  /* шрифты хранятся вместе с версией оболочки */
  if(u.origin!==self.location.origin||!u.pathname.startsWith(appRoot))return; /* Supabase, GlitchTip и прочее — только сеть */
  const path=u.pathname.slice(appRoot.length);
  if(path.startsWith("js/vendor/fonts/")){
    e.respondWith(caches.match(r,{cacheName:VER}).then(hit=>hit||fetch(r)));return;
  }
  if(r.mode==="navigate"&&(path===""||path==="index.html")){
    e.respondWith(loadShell(r,true));return;
  }
  if(path==="js/config.js"){
    e.respondWith(loadShell(r,false));return;
  }
  if(VERSIONED.has(path+u.search)){e.respondWith(versionedAsset(r));return}
  const versioned=u.searchParams.has("v")&&/\.(?:js|css)$/.test(u.pathname);
  /* свои файлы: сначала сеть (всегда свежая версия), без сети — кэш */
  e.respondWith(fetch(r).then(res=>{if(res.ok&&(!versioned||isScriptOrStyle(res))){const cp=res.clone();caches.open(VER).then(c=>c.put(r,cp))}return res})
    .catch(()=>caches.match(r,{ignoreSearch:!versioned}).then(hit=>hit||(r.mode==="navigate"?caches.match("index.html"):Response.error()))));
});
