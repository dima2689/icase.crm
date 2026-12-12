/* iCase CRM v3 · рабочие места: «Касса», «Сервис» и полная CRM на одной базе
   Адрес: ?ws=pos | ?ws=service | ?ws=crm. Без параметра — последнее выбранное или по роли:
   продавец → Касса, мастер → Сервис, остальные → CRM. Каждое место грузит только нужные данные. */
"use strict";
(function(){
const {S,$,esc,ACT}=App;
const WS={
  pos:{title:"Касса",home:"pos",need:"sale",
    nav:["pos","repairs","preorders","receive","sales","orders","stock","market","pricing","clients","tasks","print"],
    tabs:[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["clients","Клиенты"],["__more","Ещё"]],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","unitcosts","log","staffreq","docs"]},
  service:{title:"Сервис",home:"repairs",need:"repair",
    nav:["repairs","stock","clients","tasks","print"],
    tabs:[["repairs","Ремонт"],["stock","Запчасти"],["__scan","Скан"],["tasks","Задачи"],["__more","Ещё"]],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","log","staffreq","docs","evotor","deals","siteorders","bonusops","lostdemand"]},
  crm:{title:"CRM",home:"dashboard",need:null,nav:null,
    tabs:[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["tasks","Задачи"],["__more","Ещё"]],skip:[]}
};
const catalogNav=["stock","pricing","market","receive","docs","suppliers","print","tasks","help"];
const workspaces={
  pos:{title:"Торговый зал",home:"pos",need:"sale",nav:["pos","repairs","receive","sales","preorders","orders","clients","stock","market","pricing","tasks","print","help"],skip:WS.pos.skip},
  service:{...WS.service,title:"Сервис",nav:[...WS.service.nav,"help"],skip:WS.service.skip.filter(k=>k!=="bonusops")},
  inventory:{title:"Товар и склад",home:"stock",need:null,nav:catalogNav,skip:[]},
  crm:{title:"Управление и деньги",home:"dashboard",need:"reports",nav:["dashboard","pos","repairs","sales","orders","preorders","stock","pricing","receive","docs","suppliers","market","finance","reports","analytics","clients","tasks","print","settings","help"],skip:[]}
};
const mobileTabs=[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["tasks","Задачи"],["__more","Меню"]];
const params=()=>new URLSearchParams(location.search);
App.posWorkspaceRequested=(includeDefault=false)=>{
  const ws=params().get("ws");
  return ws==="pos"||((ws==="crm"||!ws)&&location.hash==="#pos")||(includeDefault&&!ws);
};
App.workflowPilot=()=>S.points.length>0&&(params().get("pilot")==="1"||params().has("pilot"));
App.WS=WS;
App.ws="crm";
const defaultWs=()=>({seller:"pos",master:"service",storekeeper:App.workflowPilot()?"inventory":"crm"})[App.me.role]||"crm";
App.wsAllowed=w=>{
  if(App.restoredPos&&w!=="pos")return false;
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
  // An explicit CRM link can replace a stale preference, never the offline permissions.
  const remembered=App.restoredPos?(params().get("ws")==="crm"&&location.hash==="#pos"?"crm":null):w;
  if(remembered)try{localStorage.setItem(wsKey(),remembered)}catch(e){}
  document.documentElement.dataset.ws=w;
  const title=App.WS[w].title;
  document.title="iCase · "+title;
  $(".rail .brand span").textContent=title;
  if(pilot&&!document.querySelector("#workflow-font")){
    const font=document.createElement("link");
    font.id="workflow-font";font.rel="stylesheet";
    font.dataset.href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;700&display=swap";
    if(w!=="pos"||App.posStartup!=="core")font.href=font.dataset.href;
    document.head.append(font);
  }
  return w;
};
App.wsSkip=c=>(App.WS[App.ws]||WS.crm).skip.includes(c);
App.wsHome=()=>App.WS[App.ws]?.home||App.WS[defaultWs()].home;
App.wsHas=v=>!App.WS[App.ws]?.nav||App.WS[App.ws].nav.includes(v);
App.wsTabs=()=>App.restoredPos?[["pos","Касса"],["__scan","Скан"]]:App.workflowPilot()?mobileTabs:App.WS[App.ws].tabs;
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
  App.ui.view=view;App.menuSet(false);App.route();
  try{const cols=Array.isArray(App.COLS)?App.COLS:(typeof L!=="undefined"?Object.keys(L):[]);if(cols.length&&typeof App.reload==="function"){await App.reload(cols);if(seq===switching)App.route();}}catch(e){console.warn(e);}
};
ACT.wsGo=w=>{
  if(!App.wsAllowed(w))return;
  if(App.workflowPilot())return App.changeWorkspace(w,App.WS[w].home);
  const url=new URL(location.href);url.searchParams.set("ws",w);url.hash=App.WS[w].home;
  location.href=url;
};
App.wsSwitch=()=>{
  // In CRM the register is already a tab. Switching workspaces would reload the active receipt.
  const l=App.wsList().filter(w=>w!=="pos"||App.ws!=="crm"||!App.wsHas("pos"));
  if(l.length<2)return "";
  if(App.workflowPilot())return `<label class="workspace-choice">Рабочее место<select id="workspaceSelect">${l.map(w=>`<option value="${w}" ${w===App.ws?"selected":""}>${App.WS[w].title}</option>`).join("")}</select></label>`;
  return `<div class="wsswitch" role="group" aria-label="Рабочее место">${l.map(w=>`<button type="button" class="${App.ws===w?"on":""}" data-act="wsGo" data-id="${w}"${App.ws===w?' aria-current="true"':""}>${App.WS[w].title}</button>`).join("")}</div>`;
};
document.addEventListener("change",e=>{if(e.target.id==="workspaceSelect")ACT.wsGo(e.target.value)});
})();
