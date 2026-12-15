/* Онбординг — підказки для новачків */
(function(){
"use strict";

const HINTS={
  stock_scan: {text:"Відскануйте штрих-код для швидкого пошуку товару",target:"#stockQ",side:"bottom"},
  receive_auto: {text:"При скануванні унікального штрих-коду товар додається автоматично",target:"#rcvQ",side:"bottom"},
  pos_customer: {text:"Введіть телефон або ім'я клієнта для пошуку",target:".pos-customer-search input",side:"bottom"},
  client_phone: {text:"При введенні телефону система перевірить наявність дублів",target:"#cPhone",side:"bottom"},
  stock_drafts: {text:"Чорнові документи можна видалити масово через фільтр",target:'[data-filter-sel="docStatus"]',side:"right"}
};

function showHint(id){
  const hint=HINTS[id];
  if(!hint||localStorage.getItem("hint_"+id))return false;
  const target=document.querySelector(hint.target);
  if(!target)return false;
  
  const tooltip=document.createElement("div");
  tooltip.className="onboard-hint "+hint.side;
  tooltip.innerHTML=`<div class="onboard-hint-content">${hint.text}<button type="button" class="onboard-hint-close" aria-label="Зрозуміло">×</button></div>`;
  
  const rect=target.getBoundingClientRect();
  tooltip.style.position="fixed";
  
  if(hint.side==="bottom"){
    tooltip.style.top=rect.bottom+8+"px";
    tooltip.style.left=rect.left+"px";
  }else if(hint.side==="right"){
    tooltip.style.top=rect.top+"px";
    tooltip.style.left=rect.right+8+"px";
  }
  
  document.body.appendChild(tooltip);
  
  const close=()=>{
    tooltip.remove();
    localStorage.setItem("hint_"+id,"1");
  };
  
  tooltip.querySelector(".onboard-hint-close").addEventListener("click",close);
  setTimeout(close,10000);
  
  return true;
}

App.hint=showHint;

// Автопоказ підказок залежно від поточного екрану
document.addEventListener("DOMContentLoaded",()=>{
  setTimeout(()=>{
    const path=location.hash;
    if(path.startsWith("#stock"))showHint("stock_scan");
    else if(path.startsWith("#receive"))showHint("receive_auto");
    else if(path.startsWith("#pos"))showHint("pos_customer");
  },1000);
});

})();
