/* iCase CRM v3 · запуск */
"use strict";
(function(){
let application,checkout,cart;
const scripts=()=>Array.from(document.querySelectorAll("script[data-src]"),entry=>entry.dataset.src);
const isCart=src=>src.startsWith("js/runtime-cart-");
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
  for(const src of scripts().filter(src=>isCart(src)||isCheckout(src))){
    const hint=document.createElement("link");
    hint.rel="preload";
    hint.as="script";
    hint.fetchPriority=isCart(src)?"high":"auto";
    hint.href=src;
    document.head.append(hint);
  }
};
App.loadCart=()=>{
  if(application)return application;
  if(cart)return cart;
  const src=scripts().find(isCart);
  cart=src?load(src):App.loadApplication();
  return cart;
};
App.loadCheckout=()=>{
  const src=scripts().find(isCheckout);
  if(application)return application;
  if(!src)return App.loadApplication();
  // Preloads overlap. Execute checkout only after the shared draft exists.
  return checkout??=App.loadCart().then(()=>load(src).catch(error=>{
    if(!App.pos.cart.length)throw error;
    return load(src,true);
  }));
};
async function loadRemaining(){
  // Preserve execution order on retry without reloading a cashier's active draft.
  for(const src of scripts().filter(src=>!isCart(src)&&!isCheckout(src))){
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
