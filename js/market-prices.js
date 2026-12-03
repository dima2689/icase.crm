/* Розничные цены из среза Telegram-бота. Только чтение. */
"use strict";
(function(){
const {VIEWS,TITLES,esc}=App;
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
const VIEW="market";
let current,version=0;
function data(){
  if(!current||current.user!==App.me.id){++version;current={user:App.me.id,draft:"",query:null,loading:false,response:null,error:""};}
  return current;
}
function results(state,now){
  if(state.error)return {status:state.error,html:""};
  if(state.loading)return {status:state.query?"Ищем предложения…":"Проверяем обновление из бота…",html:""};
  const res=state.response;
  if(!res?.sourceAt)return {status:state.query===null?"":"Бот ещё не передал цены в CRM. Попробуй после следующего обновления.",html:""};
  const isFresh=fresh(res.sourceAt,now),items=res.items||[];
  const parts=[`Срез от ${stamp(res.sourceAt)}`];
  if(!isFresh)parts.push("данные устарели");
  if(res.failedSources)parts.push(`источников с ошибками — ${res.failedSources}`);
  if(state.query)parts.push(items.length?`вариантов ${items.length}${res.more?"+ (уточни поиск)":""}`:"ничего не найдено");
  else parts.push("введи модель для поиска");
  return {status:parts.join(" · "),html:cards(items,now,isFresh)};
}
function repaint(){
  const status=document.getElementById("marketPriceStatus"),block=document.getElementById("marketPriceResults");
  if(!status||!block)return;
  const state=data(),view=results(state,Date.now());
  status.textContent=view.status;block.innerHTML=view.html;
  block.setAttribute("aria-busy",String(state.loading));
}
async function search(query){
  const state=data(),request=++version;
  state.query=query;state.response=null;state.error="";
  if(query.length===1){state.loading=false;state.error="Введи хотя бы два символа.";repaint();return;}
  state.loading=true;repaint();
  try{
    const response=await App.api.rpc("market_prices_search",{p_query:query});
    if(version===request&&state.user===App.me.id)state.response=response;
  }catch{
    if(version===request&&state.user===App.me.id)state.error="Не удалось загрузить цены. Попробуй ещё раз.";
  }finally{
    if(version===request&&state.user===App.me.id){state.loading=false;repaint();}
  }
}
TITLES[VIEW]="Цены конкурентов";
VIEWS[VIEW]={
  ownSearch:true,
  render(){
    const state=data(),view=results(state,Date.now());
    return `<section class="market-page" aria-label="Розничные цены конкурентов">
      <div class="card market-search-panel">
      <p class="muted market-intro">Розничные предложения из Telegram-бота. Сравнивай одинаковые модели, память и версию.</p>
      <form class="market-search" id="marketPriceForm">
        <label class="sr-only" for="marketPriceQuery">Модель, память или версия</label>
        <input id="marketPriceQuery" type="search" maxlength="100" placeholder="Например, iPhone 17 Pro 256" autocomplete="off" value="${esc(state.draft)}">
        <button class="btn pri" type="submit">Найти</button>
      </form>
      <p class="market-status muted" id="marketPriceStatus" role="status">${esc(view.status)}</p>
      </div>
      <div class="market-results" id="marketPriceResults" aria-busy="${state.loading}">${view.html}</div>
    </section>`;
  },
  after(){
    const state=data(),form=document.getElementById("marketPriceForm"),input=document.getElementById("marketPriceQuery");
    input.addEventListener("input",()=>{state.draft=input.value});
    form.addEventListener("submit",e=>{e.preventDefault();search(input.value.trim());});
    if(state.query===null)search("");
  }
};
})();
