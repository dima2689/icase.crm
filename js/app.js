/* iCase CRM v3 · запуск */
"use strict";
(function(){
let application,checkout;
const scripts=()=>Array.from(document.querySelectorAll("script[data-src]"),entry=>entry.dataset.src);
const isCheckout=src=>src.startsWith("js/runtime-pos-");
function load(src,background=false){
  return new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.async=false;
    if(background)script.dataset.background="1";
    script.src=src;
    script.onload=resolve;
    script.onerror=()=>reject(new Error("Не загрузился код приложения. Обновите страницу."));
    document.head.append(script);
  });
}
App.preloadCheckout=()=>{
  const src=scripts().find(isCheckout);
  if(!src)return;
  const hint=document.createElement("link");
  hint.rel="preload";
  hint.as="script";
  hint.fetchPriority="high";
  hint.href=src;
  document.head.append(hint);
};
App.loadCheckout=()=>{
  const src=scripts().find(isCheckout);
  if(application)return application;
  if(!src)return App.loadApplication();
  return checkout??=load(src);
};
async function loadRemaining(){
  // Preserve execution order on retry without reloading a cashier's active draft.
  for(const src of scripts().filter(src=>!isCheckout(src))){
    await load(src,true).catch(()=>load(src,true));
  }
}
App.loadApplication=()=>application??=checkout
  ?checkout.then(loadRemaining)
  :Promise.all(scripts().map(src=>load(src)));
document.addEventListener("DOMContentLoaded",()=>{
  App.start().catch(e=>{console.error(e);App.showLogin("",{error:e.message||String(e)})});
},{once:true});
})();
