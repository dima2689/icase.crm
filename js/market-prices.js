/* Розничные цены из самостоятельного сборщика CRM. */
"use strict";
(function(){
const {VIEWS,TITLES,esc}=App;
const rub=new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",minimumFractionDigits:0,maximumFractionDigits:2});
const DAY=86400000;
const fresh=(stamp,now)=>{
  const age=now-Date.parse(stamp);
  return age>=0&&age<=DAY;
};
const offerCondition=o=>o.condition==="Без RuStore"?o.condition:
  o.condition==="Оплата не проверена"||o.shop==="iPhoriya"?"Оплата не проверена":"";
const usable=(o,now)=>o.inStock&&o.eligible&&!offerCondition(o)&&fresh(o.checkedAt,now);
const stamp=t=>t?App.dtt(t):"не указано";
function offerState(o,now){
  if(usable(o,now))return ["Подтверждена","ok"];
  if(o.sourceError)return ["Источник не обновился","warn"];
  if(!fresh(o.checkedAt,now))return ["Устарела или не проверена","warn"];
  if(!o.inStock)return ["Нет в наличии","mute"];
  const condition=offerCondition(o);
  return [condition?`${condition} · вне минимума`:"Условия не подтверждены","warn"];
}
function cards(items,now,snapshotFresh){
  return items.map(item=>{
    const offers=[...item.offers].sort((a,b)=>Number(usable(b,now))-Number(usable(a,now))||a.price-b.price||a.shop.localeCompare(b.shop));
    const best=offers.find(o=>usable(o,now));
    const specs=[item.memory,item.variant,item.color].filter(Boolean).join(" · ");
    return `<details class="market-card">
      <summary><span class="market-name"><strong>${esc(item.model)}</strong>${specs?`<small>${esc(specs)}</small>`:""}</span>
        <span class="market-best">${best?`<strong>${esc(rub.format(best.price))}</strong><small>Минимум · ${esc(best.shop)}</small>`:'<small>Нет подтверждённой цены</small>'}</span>
      </summary>
      ${item.ourPrice?`<p class="market-ours">Цена iCase в срезе <strong>${esc(rub.format(item.ourPrice))}</strong>${
        best&&snapshotFresh?`<small>${item.ourPrice===best.price?"Совпадает с ценой конкурента":`На ${esc(rub.format(Math.abs(item.ourPrice-best.price)))} ${item.ourPrice>best.price?"дороже":"дешевле"} минимума`}</small>`:""
      }</p>`:""}
      <ul class="market-offers" aria-label="Предложения магазинов">${offers.map(o=>{
        const [label,style]=offerState(o,now);
        return `<li><div><strong>${esc(o.shop)}</strong><small>Проверено ${esc(stamp(o.checkedAt))}</small></div>
          <div class="market-offer-price"><strong>${esc(rub.format(o.price))}</strong><span class="pill ${style}">${esc(label)}</span></div></li>`;
      }).join("")}</ul>
    </details>`;
  }).join("");
}
const VIEW="market";
let current,version=0;
function data(){
  if(!current||current.user!==App.me.id){++version;current={user:App.me.id,draft:"",query:null,loading:false,response:null,error:"",
    sources:[],refreshing:false,refreshMessage:""};}
  return current;
}
function results(state,now){
  if(state.error)return {status:state.error,html:""};
  if(state.loading)return {status:state.query?"Ищем предложения…":"Проверяем последнее обновление…",html:""};
  const res=state.response;
  if(!res?.sourceAt)return {status:state.query===null?"":"Цены ещё не собраны. Проверьте статус источников или запустите обновление.",html:""};
  const isFresh=fresh(res.sourceAt,now),items=res.items||[];
  const parts=[`Срез от ${stamp(res.sourceAt)}`];
  if(!isFresh)parts.push("данные устарели");
  if(res.failedSources)parts.push(`источников с ошибками — ${res.failedSources}`);
  if(state.query)parts.push(items.length?`вариантов ${items.length}${res.more?"+ (уточни поиск)":""}`:"ничего не найдено");
  else parts.push("введи модель для поиска");
  return {status:parts.join(" · "),html:cards(items,now,isFresh)};
}
function sourceList(sources){
  if(!sources?.length)return `<ul class="market-sources">${["iPhoriya","Upgrade","HiStore","GStore52"].map(n=>`<li><strong>${esc(n)}</strong><span class="pill">Ожидает первого сбора</span><small>Источник подключён</small></li>`).join("")}</ul>`;
  return `<ul class="market-sources">${sources.map(s=>`<li><strong>${esc(s.name)}</strong>
    <span class="pill ${s.status==="ok"?"ok":"warn"}">${s.status==="ok"?"Обновлён":"Ошибка источника"}</span>
    <small>${s.checkedAt?`Последний успешный сбор ${esc(stamp(s.checkedAt))} · предложений ${Number(s.count)||0}`:"Успешного сбора ещё не было"}${s.error?` · ${esc(s.error)}`:""}</small>
  </li>`).join("")}</ul>`;
}
function repaint(){
  const status=document.getElementById("marketPriceStatus"),block=document.getElementById("marketPriceResults");
  if(!status||!block)return;
  const state=data(),view=results(state,Date.now());
  status.textContent=view.status;block.innerHTML=view.html;
  block.setAttribute("aria-busy",String(state.loading));
  document.getElementById("marketSourcesBody").innerHTML=sourceList(state.sources);
  const button=document.getElementById("marketRefresh");
  if(button){button.disabled=state.refreshing;button.textContent=state.refreshing?"Собираем цены…":"Обновить цены";}
  document.getElementById("marketRefreshStatus").textContent=state.refreshMessage;
}
async function search(query){
  const state=data(),request=++version;
  state.query=query;state.response=null;state.error="";
  if(query.length===1){state.loading=false;state.error="Введи хотя бы два символа.";repaint();return;}
  state.loading=true;repaint();
  const [values,progress]=await Promise.allSettled([
    App.api.rpc("market_prices_search",{p_query:query}),
    App.api.rpc("market_collect_status",{}),
  ]);
  if(version!==request||state.user!==App.me.id)return;
  state.loading=false;
  if(values.status==="fulfilled")state.response=values.value;
  else state.error="Не удалось загрузить цены. Попробуй ещё раз.";
  if(progress.status==="fulfilled")state.sources=progress.value?.sources||[];
  repaint();
}
async function refreshMarket(){
  const state=data();
  if(state.refreshing||!App.can("reports"))return;
  state.refreshing=true;state.refreshMessage="Сбор может занять до минуты.";repaint();
  try{
    const r=await App.api.invoke("market-refresh",{});
    if(state.user!==App.me.id)return;
    state.refreshMessage=r.busy?"Цены уже собираются или недавно обновлялись.":r.updated?
      `Обновлено источников — ${r.updated}. Не обновилось — ${r.failed}.`:"Источники не обновились. Последние цены сохранены.";
    await search(state.draft.trim().length===1?(state.query||""):state.draft.trim());
  }catch(e){const code=e?.code||e?.status||e?.context?.status,msg=String(e?.message||e?.error||e?.context?.statusText||"").trim(),detail=[code&&`код ${code}`,msg].filter(Boolean).join(": ");state.refreshMessage=detail?`Не удалось обновить цены (${detail}). Попробуйте позже.`:"Не удалось обновить цены. Попробуйте позже.";}
  finally{if(state.user===App.me.id){state.refreshing=false;repaint();}}
}
TITLES[VIEW]="Цены конкурентов";
VIEWS[VIEW]={
  ownSearch:true,
  render(){
    const state=data(),view=results(state,Date.now());
    return `<section class="market-page" aria-label="Розничные цены конкурентов">
      <div class="card market-search-panel">
      <p class="muted market-intro">Розничные цены на новые смартфоны из публичных каталогов и прайсов. Минимум рассчитан по всем источникам. Самовывоз сегодня в Дзержинске не проверяется.</p>
      <form class="market-search" id="marketPriceForm">
        <label class="sr-only" for="marketPriceQuery">Модель, память или версия</label>
        <input id="marketPriceQuery" type="search" maxlength="100" placeholder="Например, iPhone 17 Pro 256" autocomplete="off" value="${esc(state.draft)}">
        <button class="btn pri" type="submit">Найти</button>
      </form>
      <p class="market-status muted" id="marketPriceStatus" role="status">${esc(view.status)}</p>
      </div>
      <details class="card market-sources-panel" id="marketSources">
        <summary>Источники цен</summary>
        <div id="marketSourcesBody">${sourceList(state.sources)}</div>
        ${App.can("reports")?`<button id="marketRefresh" class="btn" type="button" ${state.refreshing?"disabled":""}>${state.refreshing?"Собираем цены…":"Обновить цены"}</button>`:""}
        <p id="marketRefreshStatus" class="market-status muted" role="status">${esc(state.refreshMessage)}</p>
      </details>
      <div class="market-results" id="marketPriceResults" aria-busy="${state.loading}">${view.html}</div>
    </section>`;
  },
  after(){
    const state=data(),form=document.getElementById("marketPriceForm"),input=document.getElementById("marketPriceQuery");
    input.addEventListener("input",()=>{state.draft=input.value});
    form.addEventListener("submit",e=>{e.preventDefault();search(input.value.trim());});
    document.getElementById("marketRefresh")?.addEventListener("click",refreshMarket);
    if(state.query===null)search("");
  }
};
})();
