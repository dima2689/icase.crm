/* iCase CRM v3 · рабочие места: «Касса», «Сервис» и полная CRM на одной базе
   Адрес: ?ws=pos | ?ws=service | ?ws=crm. Без параметра — последнее выбранное или по роли:
   продавец → Касса, мастер → Сервис, остальные → CRM. Каждое место грузит только нужные данные. */
"use strict";
(function(){
const {S,$,esc,ACT}=App;
const WS={
  pos:{title:"Касса",home:"pos",need:"sale",
    nav:["pos","repairs","preorders","receive","sales","orders","stock","market","clients","tasks","print"],
    tabs:[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["clients","Клиенты"],["__more","Ещё"]],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","unitcosts","log","staffreq","docs"]},
  service:{title:"Сервис",home:"repairs",need:"repair",
    nav:["repairs","stock","clients","tasks","print"],
    tabs:[["repairs","Ремонт"],["stock","Запчасти"],["__scan","Скан"],["tasks","Задачи"],["__more","Ещё"]],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","log","staffreq","docs","evotor","deals","siteorders","bonusops","lostdemand"]},
  crm:{title:"CRM",home:"dashboard",need:null,nav:null,
    tabs:[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["tasks","Задачи"],["__more","Ещё"]],skip:[]}
};
const catalogNav=["stock","market","receive","docs","suppliers","print","tasks","help"];
const workspaces={
  pos:{title:"Торговый зал",home:"pos",need:"sale",nav:["pos","sales","preorders","orders","clients","stock","market","tasks","print","help"],skip:WS.pos.skip},
  service:{...WS.service,title:"Сервис",nav:[...WS.service.nav,"help"],skip:WS.service.skip.filter(k=>k!=="bonusops")},
  inventory:{title:"Товар и склад",home:"stock",need:null,nav:catalogNav,skip:[]},
  crm:{title:"Управление и деньги",home:"dashboard",need:"reports",nav:["dashboard","analytics","market","finance","reports","settings","tasks","clients","help"],skip:[]}
};
const mobileTabs=[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["tasks","Задачи"],["__more","Меню"]];
const params=()=>new URLSearchParams(location.search);
App.workflowPilot=()=>S.points.length>0&&params().get("classic")!=="1"&&
  App.point()?.id==="69cd3890-5578-4228-bde5-6428708b4f48";
App.WS=WS;
App.ws="crm";
const defaultWs=()=>({seller:"pos",master:"service",storekeeper:App.workflowPilot()?"inventory":"crm"})[App.me.role]||"crm";
App.wsAllowed=w=>{
  const ws=App.WS[w];
  if(!ws)return false;
  if(w==="inventory")return App.can("receive")||App.can("stock");
  return !ws.need||App.can(ws.need);
};
App.wsList=()=>Object.keys(App.WS).filter(App.wsAllowed);
const wsKey=()=>(App.workflowPilot()?"icase_workflows_":"icase_ws_")+App.me.id;
App.pickWs=function(preferred){
  const pilot=App.workflowPilot();
  App.WS=pilot?workspaces:WS;
  document.documentElement.toggleAttribute("data-workflows",pilot);
  let w=preferred||params().get("ws");
  if(!App.wsAllowed(w)){try{w=localStorage.getItem(wsKey())}catch(e){}}
  if(!App.wsAllowed(w))w=defaultWs();
  App.ws=w;
  try{localStorage.setItem(wsKey(),w)}catch(e){}
  document.documentElement.dataset.ws=w;
  const title=App.WS[w].title;
  document.title="iCase · "+title;
  $(".rail .brand span").textContent=title;
  if(pilot&&!document.querySelector("#workflow-font")){
    const font=document.createElement("link");
    font.id="workflow-font";font.rel="stylesheet";
    font.href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;700&display=swap";
    document.head.append(font);
  }
  return w;
};
App.wsSkip=c=>(App.WS[App.ws]||WS.crm).skip.includes(c);
App.wsHome=()=>App.WS[App.ws]?.home||App.WS[defaultWs()].home;
App.wsHas=v=>!App.WS[App.ws]?.nav||App.WS[App.ws].nav.includes(v);
App.wsTabs=()=>App.workflowPilot()?mobileTabs:App.WS[App.ws].tabs;
App.workspaceFor=view=>{
  const nav=App.NAV.find(n=>n[0]===view);
  if(!nav||!App.VIEWS[view]||(nav[3]&&!App.can(nav[3])))return null;
  if(App.wsHas(view))return App.ws;
  return App.wsList().find(w=>App.WS[w].nav?.includes(view))||null;
};
let switching=0;
App.changeWorkspace=async(w,view)=>{
  if(!App.wsAllowed(w)||!App.WS[w].nav?.includes(view))return;
  const seq=++switching;
  App.pickWs(w);
  const url=new URL(location.href);url.searchParams.set("ws",w);url.hash=view;
  history.replaceState(null,"",url);
  App.ui.view=view;App.menuSet(false);
  await App.reload(App.COLS);
  if(seq===switching)App.route();
};
ACT.wsGo=w=>{
  if(!App.wsAllowed(w))return;
  if(App.workflowPilot())return App.changeWorkspace(w,App.WS[w].home);
  const url=new URL(location.href);url.searchParams.set("ws",w);url.hash=App.WS[w].home;
  location.href=url;
};
App.wsSwitch=()=>{const l=App.wsList();if(l.length<2)return "";
  if(App.workflowPilot())return `<label class="workspace-choice">Рабочее место<select id="workspaceSelect">${l.map(w=>`<option value="${w}" ${w===App.ws?"selected":""}>${App.WS[w].title}</option>`).join("")}</select></label>`;
  return `<div class="wsswitch" role="group" aria-label="Рабочее место">${l.map(w=>`<button type="button" class="${App.ws===w?"on":""}" data-act="wsGo" data-id="${w}"${App.ws===w?' aria-current="true"':""}>${App.WS[w].title}</button>`).join("")}</div>`;
};
document.addEventListener("change",e=>{if(e.target.id==="workspaceSelect")ACT.wsGo(e.target.value)});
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
  if(App.workflowPilot()&&canS){
    const atPoint=f=>App.byId("warehouses",f.wh)?.pointId===pt;
    for(const order of S.siteorders.filter(o=>o.status==="confirmed"&&o.items?.some(i=>i.from?.some(atPoint)))){
      wait.push(`<button class="wchip" data-act="openSO" data-id="${esc(order.id)}">Заказ сайта ${esc(order.num)}</button>`);
    }
  }
  const bar=wait.length?`<div class="posquick pos-issue"><div class="pq-w"><span class="muted">Ждут выдачи:</span>${(App.workflowPilot()?wait:wait.slice(0,6)).join("")}${ready.length&&wait.length>6?'<a class="btn sm ghost" href="#repairs">Все ремонты</a>':""}${pz.length&&wait.length>6?'<a class="btn sm ghost" href="#preorders">Все предзаказы</a>':""}</div></div>`:"";
  return (!App.workflowPilot()&&App.ws!=="crm"&&App.installCard?App.installCard():"")+bar+html}}
const managementTabs=[["dashboard","","Пульс дня"],["finance","report","P&L"],["analytics","prod","Товары и склад"],["analytics","team","Персонал и клиенты"]];
const warehouseTabs=[["stock","","Каталог и остатки"],["docs","","Документы"],["suppliers","","Закупки и прайсы"],["print","","Ценники"]];
for(const [key,tabs] of [["crm",managementTabs],["inventory",warehouseTabs]]){
  for(const view of new Set(tabs.map(t=>t[0]))){
    const v=App.VIEWS[view],render=v.render.bind(v);
    v.render=function(){
      const body=render();
      if(!App.workflowPilot()||App.ws!==key)return body;
      return `<nav class="workflow-actions" aria-label="Разделы рабочего места">${tabs.filter(([id])=>App.navAllowed(id)).map(([id,tab,title])=>
        `<button class="btn" data-act="workflowTab" data-id="${id}|${tab}">${title}</button>`).join("")}</nav>${body}`;
    };
  }
}
ACT.workflowTab=value=>{
  const [view,tab]=value.split("|");
  if(!App.navAllowed(view))return;
  if(view==="analytics")App.ui.anTab=tab;
  if(view==="finance")App.ui.finTab=tab;
  if(view==="print")App.ui.printTab="tags";
  if(App.ui.view===view)App.render();else location.hash=view;
};
const rv=App.VIEWS.repairs;
if(rv){const r1=rv.render.bind(rv);rv.render=function(){return (App.ws==="service"&&App.installCard?App.installCard():"")+r1.apply(this,arguments)}}
})();
