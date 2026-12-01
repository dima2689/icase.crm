/* iCase CRM v3 · рабочие места: «Касса», «Сервис» и полная CRM на одной базе
   Адрес: ?ws=pos | ?ws=service | ?ws=crm. Без параметра — последнее выбранное или по роли:
   продавец → Касса, мастер → Сервис, остальные → CRM. Каждое место грузит только нужные данные. */
"use strict";
(function(){
const {S,$,esc,ACT}=App;
const WS={
  pos:{title:"Касса",home:"pos",need:"sale",
    nav:["pos","repairs","preorders","receive","sales","orders","stock","clients","tasks","print"],
    tabs:[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["clients","Клиенты"],["__more","Ещё"]],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","unitcosts","log","staffreq","docs"]},
  service:{title:"Сервис",home:"repairs",need:"repair",
    nav:["repairs","stock","clients","tasks","print"],
    tabs:[["repairs","Ремонт"],["stock","Запчасти"],["__scan","Скан"],["tasks","Задачи"],["__more","Ещё"]],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","log","staffreq","docs","evotor","deals","siteorders","bonusops","lostdemand"]},
  crm:{title:"CRM",home:"dashboard",need:null,nav:null,
    tabs:[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["tasks","Задачи"],["__more","Ещё"]],skip:[]}
};
App.WS=WS;
const DEF={seller:"pos",master:"service"};
App.wsAllowed=w=>!!WS[w]&&(!WS[w].need||App.can(WS[w].need));
App.wsList=()=>Object.keys(WS).filter(App.wsAllowed);
const param=()=>{try{return new URLSearchParams(location.search).get("ws")||""}catch(e){return ""}};
App.ws="crm";
App.pickWs=()=>{let w=param();const key="icase_ws_"+(App.me.id||"");
  if(!App.wsAllowed(w)){try{w=localStorage.getItem(key)||""}catch(e){w=""}}
  if(!App.wsAllowed(w))w=DEF[App.me.role]&&App.wsAllowed(DEF[App.me.role])?DEF[App.me.role]:"crm";
  try{localStorage.setItem(key,w)}catch(e){}
  App.ws=w;document.documentElement.dataset.ws=w;
  document.title=(document.title.startsWith("Демо")?"Демо · ":"")+"iCase "+WS[w].title;
  const br=document.querySelector(".rail .brand span");if(br)br.textContent=WS[w].title;
  return w};
App.wsSkip=c=>WS[App.ws].skip.includes(c);
App.wsHome=()=>{const h=WS[App.ws].home;return App.VIEWS[h]&&App.navAllowed(h)?h:"dashboard"};
App.wsHas=v=>!WS[App.ws].nav||WS[App.ws].nav.includes(v);
App.wsTabs=()=>WS[App.ws].tabs;
/* переход в другое рабочее место — с перезагрузкой, чтобы подгрузились нужные данные */
ACT.wsGo=w=>{if(!App.wsAllowed(w))return;try{localStorage.setItem("icase_ws_"+App.me.id,w)}catch(e){}
  location.href=location.pathname+"?ws="+w+"#"+WS[w].home};
App.wsSwitch=()=>{const l=App.wsList();if(l.length<2)return "";
  return `<div class="wsswitch" role="group" aria-label="Рабочее место">${l.map(w=>`<button type="button" class="${App.ws===w?"on":""}" data-act="wsGo" data-id="${w}"${App.ws===w?' aria-current="true"':""}>${WS[w].title}</button>`).join("")}</div>`};

/* ---------- касса: приём и выдача ремонта прямо с экрана продажи ---------- */
const pv=App.VIEWS.pos;
/* касса: одна строка быстрых действий — принять ремонт или предзаказ и выдать то, что ждёт клиента */
if(pv){
const a0=pv.actions.bind(pv);
pv.actions=function(){
  const actions=a0();
  const point=App.point();
  if(!point)return actions;
  const repairs=App.can("repair")?S.repairs.filter(r=>r.status==="ready"&&(!r.pointId||r.pointId===point.id)).length:0;
  const preorders=App.can("sale")&&App.pzArrived?App.pzArrived(point.id).length:0;
  return `${App.can("repair")?`<button class="btn pos-act-repair" data-act="newRepair">Ремонт${repairs?` (${repairs})`:""}</button>`:""}${App.can("sale")&&App.pzStrip?`<button class="btn pos-act-preorder" data-act="pzNew">Предзаказ${preorders?` (${preorders})`:""}</button>`:""}${actions}`;
};
const r0=pv.render.bind(pv);pv.render=function(){const html=r0();if(!App.point())return html;
  const pt=(App.point()||{}).id,canR=App.can("repair"),canS=App.can("sale");
  const ready=canR?S.repairs.filter(r=>r.status==="ready"&&(!r.pointId||r.pointId===pt)).sort((a,b)=>String(a.readyAt||"").localeCompare(String(b.readyAt||""))):[];
  const pz=canS&&App.pzArrived?App.pzArrived(pt):[];
  const first=x=>esc((x||"").split(" ")[0]||"");
  const wait=[...ready.map(r=>`<button class="wchip" data-act="repIssue" data-id="${esc(r.id)}" title="${esc(r.device)}"><i>ремонт</i>${esc(r.num)} · ${first((App.cust(r.customerId)||{}).name)||esc(r.device)}</button>`),
    ...pz.map(o=>`<button class="wchip pz" data-act="pzOpen" data-id="${esc(o.id)}"><i>предзаказ</i>${esc(o.num)} · ${first((App.cust(o.customerId)||{}).name)}</button>`)];
  const bar=wait.length?`<div class="posquick pos-issue"><div class="pq-w"><span class="muted">Ждут выдачи:</span>${wait.slice(0,6).join("")}${ready.length&&wait.length>6?'<a class="btn sm ghost" href="#repairs">Все ремонты</a>':""}${pz.length&&wait.length>6?'<a class="btn sm ghost" href="#preorders">Все предзаказы</a>':""}</div></div>`:"";
  return (App.ws!=="crm"&&App.installCard?App.installCard():"")+bar+html}}
const rv=App.VIEWS.repairs;
if(rv){const r1=rv.render.bind(rv);rv.render=function(){return (App.ws==="service"&&App.installCard?App.installCard():"")+r1.apply(this,arguments)}}
})();
