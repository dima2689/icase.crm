/* Розничные цены из среза Telegram-бота. Только чтение. */
"use strict";
(function(){
const {ACT,esc}=App;
const rub=new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",minimumFractionDigits:0,maximumFractionDigits:2});
const DAY=86400000;
const fresh=(stamp,now)=>{
  const age=now-Date.parse(stamp);
  return age>=0&&age<=DAY;
};
const usable=(o,now)=>o.inStock&&o.eligible&&fresh(o.checkedAt,now);
const stamp=t=>t?App.dtt(t):"не указано";
function offerState(o,now){
  if(usable(o,now))return ["Подтверждена","ok"];
  if(!fresh(o.checkedAt,now))return ["Устарела или не проверена","warn"];
  if(!o.inStock)return ["Нет в наличии","mute"];
  return ["Условия не подтверждены","warn"];
}
function cards(items,now,snapshotFresh){
  return items.map(item=>{
    const offers=[...item.offers].sort((a,b)=>Number(usable(b,now))-Number(usable(a,now))||a.price-b.price||a.shop.localeCompare(b.shop));
    const best=offers.find(o=>usable(o,now));
    const specs=[item.memory,item.variant,item.color].filter(Boolean).join(" · ");
    return `<details class="market-card">
      <summary><span class="market-name"><strong>${esc(item.model)}</strong>${specs?`<small>${esc(specs)}</small>`:""}</span>
        <span class="market-best">${best?`<strong>${esc(rub.format(best.price))}</strong><small>от ${esc(best.shop)}</small>`:'<small>Нет подтверждённой цены</small>'}</span>
      </summary>
      ${item.ourPrice?`<p class="market-ours">Цена iCase в срезе <strong>${esc(rub.format(item.ourPrice))}</strong>${
        best&&snapshotFresh?`<small>${item.ourPrice===best.price?"Совпадает с ценой конкурента":`На ${esc(rub.format(Math.abs(item.ourPrice-best.price)))} ${item.ourPrice>best.price?"дороже":"дешевле"} минимума`}</small>`:""
      }</p>`:""}
      <ul class="market-offers" aria-label="Предложения магазинов">${offers.map(o=>{
        const [label,style]=offerState(o,now);
        return `<li><div><strong>${esc(o.shop)}</strong><small>Проверено ${esc(stamp(o.checkedAt))}</small></div>
          <div class="market-offer-price"><strong>${esc(rub.format(o.price))}</strong><span class="pill ${style}">${label}</span></div></li>`;
      }).join("")}</ul>
    </details>`;
  }).join("");
}
ACT.marketPrices=()=>{
  if(!App.can("marketPrices"))return;
  App.openModal(App.head("Цены конкурентов")+`
    <p class="muted market-intro">Розничные предложения из Telegram-бота. Сравнивай одинаковые модели, память и версию.</p>
    <form class="market-search" id="marketPriceForm">
      <label class="sr-only" for="marketPriceQuery">Модель, память или версия</label>
      <input id="marketPriceQuery" type="search" maxlength="100" placeholder="Например, iPhone 17 Pro 256" autocomplete="off">
      <button class="btn pri" type="submit">Найти</button>
    </form>
    <div class="market-status muted" id="marketPriceStatus" role="status"></div>
    <div class="market-results" id="marketPriceResults"></div>`,{wide:true});
  const form=document.getElementById("marketPriceForm"),input=document.getElementById("marketPriceQuery");
  const status=document.getElementById("marketPriceStatus"),result=document.getElementById("marketPriceResults");
  let version=0;
  const run=async query=>{
    const request=++version;
    status.textContent=query?"Ищем предложения…":"Проверяем обновление из бота…";
    result.replaceChildren();result.setAttribute("aria-busy","true");
    try{
      const state=await App.api.rpc("market_prices_search",{p_query:query});
      if(version!==request||!form.isConnected)return;
      if(!state?.sourceAt){
        status.textContent="Бот ещё не передал цены в CRM. Попробуй после следующего обновления.";
        return;
      }
      const now=Date.now(),items=state.items||[];
      const parts=[`Срез от ${stamp(state.sourceAt)}`];
      if(!fresh(state.sourceAt,now))parts.push("данные устарели");
      if(state.failedSources)parts.push(`источников с ошибками — ${state.failedSources}`);
      if(query)parts.push(items.length?`вариантов ${items.length}${state.more?"+ (уточни поиск)":""}`:"ничего не найдено");
      else parts.push("введи модель для поиска");
      status.textContent=parts.join(" · ");
      result.innerHTML=cards(items,now,fresh(state.sourceAt,now));
    }catch{
      if(version===request&&form.isConnected)status.textContent="Не удалось загрузить цены. Попробуй ещё раз.";
    }finally{
      if(version===request&&form.isConnected)result.removeAttribute("aria-busy");
    }
  };
  form.addEventListener("submit",e=>{
    e.preventDefault();
    const query=input.value.trim();
    if(query.length===1){
      ++version;result.replaceChildren();result.removeAttribute("aria-busy");
      status.textContent="Введи хотя бы два символа.";input.focus();return;
    }
    run(query);
  });
  run("");
};
})();
