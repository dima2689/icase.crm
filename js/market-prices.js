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
const usable=(o,now)=>o.inStock&&o.eligible&&fresh(o.checkedAt,now);
const stamp=t=>t?App.dtt(t):"не указано";
function offerState(o,now){
  if(usable(o,now))return ["Подтверждена","ok"];
  if(o.sourceError)return ["Источник не обновился","warn"];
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
  if(!current||current.user!==App.me.id){++version;current={user:App.me.id,draft:"",query:null,loading:false,response:null,error:"",
    collector:null,collectorUnavailable:false,refreshing:false,refreshMessage:"",
    changing:false,competitorMessage:"",competitorName:"",competitorAddress:""};}
  return current;
}
function results(state,now){
  if(state.error)return {status:state.error,html:""};
  if(state.loading)return {status:state.query?"Ищем предложения…":"Проверяем последнее обновление…",html:""};
  const res=state.response;
  if(res?.noSources)return {status:"Нет активных конкурентов. Включи магазин в списке источников, чтобы начать сбор.",html:""};
  if(!res?.sourceAt)return {status:state.query===null?"":state.collector?.running?"Идёт первый сбор цен.":"Цены ещё не собраны. Проверь статус источников или запусти обновление.",html:""};
  const isFresh=fresh(res.sourceAt,now),items=res.items||[];
  const parts=[`Срез от ${stamp(res.sourceAt)}`];
  if(!isFresh)parts.push("данные устарели");
  if(res.failedSources)parts.push(`источников с ошибками — ${res.failedSources}`);
  if(state.query)parts.push(items.length?`вариантов ${items.length}${res.more?"+ (уточни поиск)":""}`:"ничего не найдено");
  else parts.push("введи модель для поиска");
  return {status:parts.join(" · "),html:cards(items,now,isFresh)};
}
function sourceList(state){
  if(!state.collector)return '<p class="muted">'+esc(progressText(state))+'</p>';
  const sources=state.collector.sources||[];
  const row=s=>{
    const enabled=s.enabled!==false;
    const [label,tone]=!enabled?["Не отслеживается","mute"]:s.status==="ok"?["Обновлён","ok"]:
      s.status==="error"?["Ошибка источника","warn"]:["Ждёт сбора","mute"];
    const action=enabled?"Отключить":"Включить";
    const detail=enabled&&s.status?(s.checkedAt?`Последний успешный сбор ${stamp(s.checkedAt)} · предложений ${Number(s.count)||0}`:"Успешного сбора ещё не было")+(s.error?` · ${s.error}`:""):"";
    return `<li><div class="market-source-info"><strong>${esc(s.name)}</strong><span class="pill ${tone}">${label}</span>
      ${s.kind==="woo-store"?`<small>${esc(s.origin.replace(/^https:\/\//,""))}</small>`:""}${detail?`<small>${esc(detail)}</small>`:""}</div>
      ${App.can("reports")?`<button class="btn market-source-action" type="button" aria-label="${esc(`${action} · ${s.name}`)}" data-source="${esc(s.id)}" data-enable="${!enabled}" ${state.changing?"disabled":""}>${action}</button>`:""}</li>`;
  };
  const list=(items,label)=>items.length?`<ul class="market-sources" aria-label="${label}">${items.map(row).join("")}</ul>`:"";
  return list(sources.filter(s=>s.enabled!==false),"Отслеживаемые конкуренты")+
    list(sources.filter(s=>s.enabled===false),"Отключённые конкуренты");
}
const collectorIssues={collect:"Не удалось обработать собранные цены.",save:"Не удалось сохранить обновление цен.",interrupted:"Предыдущий сбор прервался до сохранения."};
function progressText(state){
  const c=state.collector;
  if(state.collectorUnavailable)return "Статус сборщика временно недоступен.";
  if(!c)return "Проверяем статус сборщика…";
  if(!c.startedAt)return c.collectedAt?"Ждём следующего сбора по обновлённому списку.":"Сбор ещё не запускался.";
  if(c.running)return `Сбор запущен ${stamp(c.startedAt)} и ещё выполняется.`;
  const issue=Object.hasOwn(collectorIssues,c.failureStage)?collectorIssues[c.failureStage]:"";
  const keep=issue&&c.collectedAt?" Показан последний сохранённый прайс.":"";
  return `Последняя попытка ${stamp(c.startedAt)}.${issue?` ${issue}${keep}`:""}`;
}
function setProgress(state,value){state.collector=value;state.collectorUnavailable=false;}
const safeRefreshErrors=new Set(["Нет доступа","Не удалось проверить доступ к сборщику цен","Не удалось запустить сбор цен",
  "Не удалось обработать собранные цены","Не удалось сохранить обновление цен"]);
function repaint(){
  const status=document.getElementById("marketPriceStatus"),block=document.getElementById("marketPriceResults");
  if(!status||!block)return;
  const state=data(),view=results(state,Date.now());
  status.textContent=view.status;block.innerHTML=view.html;
  block.setAttribute("aria-busy",String(state.loading));
  const sourceBlock=document.getElementById("marketSourcesBody"),sourceHtml=sourceList(state);
  const focusId=document.activeElement?.dataset?.source;
  if(sourceBlock.marketHtml!==sourceHtml){sourceBlock.innerHTML=sourceHtml;sourceBlock.marketHtml=sourceHtml;
    if(focusId)[...sourceBlock.querySelectorAll("[data-source]")].find(b=>b.dataset.source===focusId)?.focus();}
  const count=state.collector?.sources?.filter(s=>s.enabled!==false).length;
  document.getElementById("marketSourceCount").textContent=Number.isFinite(count)?` · ${count} активных`:"";
  document.getElementById("marketCompetitorMessage").textContent=state.competitorMessage;
  const addForm=document.getElementById("marketCompetitorForm");
  if(addForm){addForm.querySelector('button[type="submit"]').disabled=state.changing||!state.collector;
    addForm.querySelector('button[type="submit"]').textContent=state.changing?"Сохраняем…":"Добавить";}
  document.getElementById("marketCollectorProgress").textContent=progressText(state);
  const button=document.getElementById("marketRefresh");
  if(button){button.disabled=state.refreshing||count===0;button.textContent=state.refreshing?"Собираем цены…":"Обновить цены";}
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
  if(version!==request||state.user!==App.me?.id)return;
  state.loading=false;
  if(values.status==="fulfilled")state.response=values.value;
  else state.error="Не удалось загрузить цены. Попробуй ещё раз.";
  if(progress.status==="fulfilled")setProgress(state,progress.value);
  else state.collectorUnavailable=true;
  repaint();
}
async function refreshMarket(){
  const state=data();
  if(state.refreshing||!App.can("reports"))return;
  state.refreshing=true;state.refreshMessage="Сбор может занять до минуты.";repaint();
  try{
    const r=await App.api.invoke("market-refresh",{});
    if(state.user!==App.me?.id)return;
    state.refreshMessage=r.noSources?"Нет активных конкурентов.":r.busy?"Цены уже собираются или недавно обновлялись.":r.updated?
      `Обновлено источников — ${r.updated}. Не обновилось — ${r.failed}.`:"Источники не обновились. Последние цены сохранены.";
    await search(state.draft.trim().length===1?(state.query||""):state.draft.trim());
  }catch(error){
    state.refreshMessage=safeRefreshErrors.has(error?.message)?error.message+".":"Не удалось связаться со сборщиком. Попробуй ещё раз.";
    try { setProgress(state,await App.api.rpc("market_collect_status",{})); }
    catch { state.collectorUnavailable=true; }
  }
  finally{if(state.user===App.me?.id){state.refreshing=false;repaint();}}
}
const safeSettingsErrors=new Set(["Нет доступа к настройке конкурентов","Укажи название от 2 до 60 символов","Укажи публичный HTTPS-адрес магазина",
  "Магазин с таким названием или адресом уже есть","Можно отслеживать до трёх добавленных магазинов одновременно","Конкурент не найден"]);
async function saveCompetitor(name,args,message,onSaved){
  const state=data();
  if(state.changing||!App.can("reports"))return;
  state.changing=true;state.competitorMessage="";repaint();
  try{
    await App.api.rpc(name,args);
    if(state.user!==App.me?.id)return;
    onSaved?.();
    state.refreshMessage="";
    state.competitorMessage=message;
    await search(state.query?.length>=2?state.query:"");
  }catch(error){
    state.competitorMessage=safeSettingsErrors.has(error?.message)?error.message+".":"Не удалось сохранить список конкурентов. Попробуй ещё раз.";
  }finally{if(state.user===App.me?.id){state.changing=false;repaint();}}
}
TITLES[VIEW]="Цены конкурентов";
VIEWS[VIEW]={
  ownSearch:true,
  render(){
    const state=data(),view=results(state,Date.now());
    return `<section class="market-page" aria-label="Розничные цены конкурентов">
      <div class="card market-search-panel">
      <p class="muted market-intro">Розничные цены на новые смартфоны из публичных каталогов и прайсов. Сравнивай одинаковые модели, память и версию.</p>
      <form class="market-search" id="marketPriceForm">
        <label class="sr-only" for="marketPriceQuery">Модель, память или версия</label>
        <input id="marketPriceQuery" type="search" maxlength="100" placeholder="Например, iPhone 17 Pro 256" autocomplete="off" value="${esc(state.draft)}">
        <button class="btn pri" type="submit">Найти</button>
      </form>
      <p class="market-status muted" id="marketPriceStatus" role="status">${esc(view.status)}</p>
      </div>
      <div class="card market-sources-panel">
        <p id="marketCollectorProgress" class="market-status muted" role="status">${esc(progressText(state))}</p>
        ${App.can("reports")?`<button id="marketRefresh" class="btn" type="button" ${state.refreshing?"disabled":""}>${state.refreshing?"Собираем цены…":"Обновить цены"}</button>`:""}
        <p id="marketRefreshStatus" class="market-status muted" role="status">${esc(state.refreshMessage)}</p>
        <details id="marketSources">
          <summary><span>Источники цен</span><span id="marketSourceCount" class="muted"></span></summary>
          <div id="marketSourcesBody">${sourceList(state)}</div>
          <p id="marketCompetitorMessage" class="market-status" role="status">${esc(state.competitorMessage)}</p>
          ${App.can("reports")?`<details class="market-add">
            <summary>Добавить конкурента</summary>
            <p class="muted" id="marketAddHint">Поддерживаются магазины с открытым каталогом WooCommerce. Настройка общая для CRM.</p>
            <form class="market-add-form" id="marketCompetitorForm" aria-describedby="marketAddHint">
              <label>Название магазина<input name="name" required minlength="2" maxlength="60" value="${esc(state.competitorName)}"></label>
              <label>Сайт магазина<input name="site" required maxlength="500" inputmode="url" autocomplete="url" placeholder="https://magazin.ru" value="${esc(state.competitorAddress)}"></label>
              <button class="btn pri" type="submit" ${!state.collector||state.changing?"disabled":""}>Добавить</button>
            </form>
          </details>`:""}
        </details>
      </div>
      <div class="market-results" id="marketPriceResults" aria-busy="${state.loading}">${view.html}</div>
    </section>`;
  },
  after(){
    const state=data(),form=document.getElementById("marketPriceForm"),input=document.getElementById("marketPriceQuery");
    input.addEventListener("input",()=>{state.draft=input.value});
    form.addEventListener("submit",e=>{e.preventDefault();search(input.value.trim());});
    document.getElementById("marketRefresh")?.addEventListener("click",refreshMarket);
    document.getElementById("marketSourcesBody").addEventListener("click",e=>{
      const button=e.target.closest("button[data-source]");if(!button)return;
      const enabled=button.dataset.enable==="true";
      saveCompetitor("market_competitor_set_enabled",{p_id:button.dataset.source,p_enabled:enabled},enabled?
        "Конкурент включён. Цены появятся после следующего сбора.":"Конкурент отключён. Его цены больше не участвуют в сравнении.");
    });
    const add=document.getElementById("marketCompetitorForm");
    if(add){
      const name=add.elements.namedItem("name"),site=add.elements.namedItem("site");
      add.addEventListener("input",()=>{state.competitorName=name.value;state.competitorAddress=site.value;});
      add.addEventListener("submit",e=>{
        e.preventDefault();
        let origin;
        try{
          const address=site.value.trim(),u=new URL(address.includes("://")?address:`https://${address}`);
          if(u.protocol!=="https:"||u.username||u.password||u.port)throw Error();
          origin=u.origin;
        }catch{state.competitorMessage="Укажи публичный HTTPS-адрес магазина.";repaint();return;}
        saveCompetitor("market_competitor_add",{p_name:name.value.trim(),p_origin:origin},"Конкурент добавлен. Проверим каталог при следующем сборе.",()=>{
          state.competitorName=state.competitorAddress="";
          add.reset();name.value=site.value="";
        });
      });
    }
    if(state.query===null)search("");
    else repaint();
  }
};
})();
