/* Подсказки при первом открытии раздела */
(function(){
"use strict";

const HINTS={
  stock_scan: {text:"Отсканируйте штрихкод, чтобы найти товар",target:"#stockQ",side:"bottom"},
  receive_auto: {text:"Если штрихкод подходит только одному товару, он сразу добавится в приёмку",target:"#rcvQ",side:"bottom"},
  pos_customer: {text:"Найдите покупателя по телефону или имени",target:".pos-customer-search input",side:"bottom"},
  client_phone: {text:"Введите телефон, чтобы проверить, есть ли клиент в базе",target:"#cPhone",side:"bottom"},
  stock_drafts: {text:"Отфильтруйте черновики, чтобы удалить несколько сразу",target:'[data-filter-sel="docStatus"]',side:"right"}
};

function showHint(id){
  const hint=HINTS[id];
  if(!hint||document.querySelector('.onboard-hint,.camscrim,dialog[open],#scrim:not([hidden])'))return false;
  try{if(localStorage.getItem('hint_'+id))return false}catch{return false}
  const target=document.querySelector(hint.target);
  if(!target?.getClientRects().length||target.value||document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))return false;
  
  const tooltip=document.createElement("div");
  tooltip.className="onboard-hint "+hint.side;
  tooltip.innerHTML=`<div class="onboard-hint-content">${hint.text}<button type="button" class="onboard-hint-close" aria-label="Закрыть подсказку">×</button></div>`;
  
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
  
  const events=new AbortController();
  const close=()=>{
    clearTimeout(timer);
    events.abort();
    observer.disconnect();
    tooltip.remove();
    try{localStorage.setItem("hint_"+id,"1")}catch{/* Хранилище отключено */}
  };
  const observer=new MutationObserver(close),scrim=document.querySelector('#scrim');
  if(scrim)observer.observe(scrim,{attributes:true,attributeFilter:['hidden']});
  for(const type of ['pointerdown','focusin','input','keydown','scroll','resize','hashchange']){
    window.addEventListener(type,e=>{if(!e.composedPath().includes(tooltip)||e.key==='Escape')close()},{capture:true,signal:events.signal});
  }
  tooltip.querySelector(".onboard-hint-close").addEventListener("click",close);
  const timer=setTimeout(close,10000);
  
  return true;
}

App.hint=showHint;

// Показываем подсказку только на текущем экране.
document.addEventListener("DOMContentLoaded",()=>{
  setTimeout(()=>{
    const path=location.hash;
    if(path.startsWith("#stock"))showHint("stock_scan");
    else if(path.startsWith("#receive"))showHint("receive_auto");
    else if(path.startsWith("#pos"))showHint("pos_customer");
  },1000);
});

})();
