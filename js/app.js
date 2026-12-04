/* iCase CRM v3 · запуск */
"use strict";
(function(){
let application;
App.loadApplication=()=>application??=Promise.all(
  Array.from(document.querySelectorAll("script[data-src]"),entry=>new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.async=false;
    script.src=entry.dataset.src;
    script.onload=resolve;
    script.onerror=()=>reject(new Error("Не загрузился код приложения. Обновите страницу."));
    document.head.append(script);
  }))
);
document.addEventListener("DOMContentLoaded",()=>{
  App.start().catch(e=>{console.error(e);App.showLogin("",{error:e.message||String(e)})});
},{once:true});
})();
