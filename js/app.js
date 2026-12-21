/* iCase CRM v3 · запуск */
"use strict";
(function(){
App.initErrorTracker?.();
let application,checkout,cart;
const scripts=()=>Array.from(document.querySelectorAll("script[data-src]"),entry=>entry.dataset.src);
const isCart=src=>src.startsWith("js/runtime-cart-");
const isCheckout=src=>src.startsWith("js/runtime-pos-");
// Keep optional font files out of the cart and payment downloads.
function loadFonts(){
  for(const font of document.querySelectorAll("link#appFont[data-href]:not([href])")){
    font.href=font.dataset.href;
  }
}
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
  const src=scripts().find(isCart);
  if(!src)return App.loadApplication();
  return cart??=load(src);
};
App.loadCheckout=()=>{
  const src=scripts().find(isCheckout);
  if(application)return application;
  if(!src)return App.loadApplication();
  // Preloads overlap. Execute checkout only after the shared draft exists.
  return checkout??=App.loadCart().then(async()=>{
    try{await load(src)}
    catch(error){
      if(!App.pos.cart.length)throw error;
      // A transient failure gets one automatic retry. Keep the same startup
      // promise and draft alive for user-triggered retries on longer outages.
      while(true){
        try{await load(src,true);return}
        catch{
          await new Promise(resolve=>{
            App.ACT.retryCheckout=()=>{
              delete App.ACT.retryCheckout;
              App.schedule();
              resolve();
            };
            App.schedule();
          });
        }
      }
    }
  }).then(loadFonts);
};
async function loadRemaining(){
  // Preserve execution order on retry without reloading a cashier's active draft.
  for(const src of scripts().filter(src=>!isCart(src)&&!isCheckout(src))){
    await load(src,true).catch(()=>load(src,true));
  }
}
App.loadApplication=()=>{
  if(!checkout)loadFonts();
  return application??=(checkout
    ?checkout.then(loadRemaining)
    :Promise.all(scripts().map(src=>isCart(src)?App.loadCart():load(src))))
    .then(()=>App.guardForms?.());
};
document.addEventListener("DOMContentLoaded",()=>{
  App.start().catch(e=>{console.error(e);App.showLogin("",{error:e.message||String(e)})}).finally(loadFonts);
},{once:true});
})();
