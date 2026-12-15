/* iCase CRM v3 · рабочие места: «Ремонт», «Касса» и полная CRM на одной базе
   Адрес: ?ws=pos | ?ws=service | ?ws=crm. Без параметра — последнее выбранное или по роли:
   продавец → Касса, мастер → Ремонт, остальные → CRM. Каждое место грузит только нужные данные. */
"use strict";
(function(){
const {S,$,esc,ACT}=App;
const WS={
  service:{title:"Ремонт",home:"repairs",need:"repair",
    nav:["repairs","stock","clients","tasks","print"],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","log","staffreq","docs","evotor","deals","siteorders","bonusops","lostdemand"]},
  pos:{title:"Касса",home:"pos",need:"sale",
    nav:["pos","repairs","preorders","receive","sales","orders","stock","market","pricing","clients","tasks","print"],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","unitcosts","log","staffreq","docs","partcats","partlinks"]},
  crm:{title:"CRM",home:"dashboard",need:null,nav:null,
    skip:[]}
};
const catalogNav=["stock","pricing","market","receive","docs","suppliers","print","tasks","help"];
const workspaces={
  pos:{title:"Торговый зал",home:"pos",need:"sale",nav:["pos","repairs","receive","sales","preorders","orders","clients","stock","market","pricing","tasks","print","help"],skip:WS.pos.skip},
  service:{...WS.service,title:"Сервис",nav:[...WS.service.nav,"help"],skip:WS.service.skip.filter(k=>k!=="bonusops")},
  inventory:{title:"Товар и склад",home:"stock",need:null,nav:catalogNav,skip:[]},
  crm:{title:"Управление и деньги",home:"dashboard",need:"reports",nav:["dashboard","pos","repairs","sales","orders","preorders","stock","pricing","receive","docs","suppliers","market","finance","reports","analytics","clients","tasks","print","settings","help"],skip:[]}
};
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
let skipped=WS.crm.skip, initialWorkspace;
App.pickWs=function(preferred,{switching=false}={}){
  const pilot=App.workflowPilot();
  App.WS=pilot?workspaces:WS;
  document.documentElement.toggleAttribute("data-workflows",pilot);
  let w=preferred||params().get("ws");
  if(!App.wsAllowed(w)){try{w=localStorage.getItem(wsKey())}catch(e){}}
  if(!App.wsAllowed(w))w=defaultWs();
  App.ws=w;
  // Keep refreshing collections already visible to this employee until the next sign-in.
  if(!switching){initialWorkspace=w;routes.length=0}
  skipped=switching?skipped.filter(c=>App.WS[w].skip.includes(c)):App.WS[w].skip;
  // An explicit CRM link can replace a stale preference, never the offline permissions.
  const remembered=App.restoredPos?(params().get("ws")==="crm"&&location.hash==="#pos"?"crm":null):w;
  if(remembered)try{localStorage.setItem(wsKey(),remembered)}catch(e){}
  document.documentElement.dataset.ws=w;
  const title=App.WS[w].title;
  window.setWorkspaceIcon?.(remembered||w);
  document.title="iCase · "+title;
  $(".rail .brand span").textContent=title;
  return w;
};
App.wsSkip=c=>skipped.includes(c);
// Deep links can open screens outside the startup data set. Once loaded,
// keep their collections eligible for realtime updates for this session.
const viewData={
  receive:["docs","porders","sprices","finaccounts"],
  repairs:["partcats","partlinks"],
  stock:["sprices","unitcosts"],
  pricing:["sprices"],
  market:["sprices"]
};
App.loadViewData=view=>{
  if(App.restoredPos||!App.navAllowed(view))return;
  const needs=view==="stock"&&App.ws==="service"?["partcats","partlinks"]:viewData[view]||[];
  const required=needs.filter(App.wsSkip);
  if(!required.length)return;
  skipped=skipped.filter(col=>!required.includes(col));
  return App.reload(required).catch(e=>console.warn(e));
};
App.wsHome=()=>App.WS[App.ws]?.home||App.WS[defaultWs()].home;
App.wsHas=(view,w=App.ws)=>!!App.WS[w]&&(!App.WS[w].nav||App.WS[w].nav.includes(view));
// Repair links always use the service data set, navigation and parts warehouse.
App.workspaceFor=view=>{
  if(view==="repairs"&&App.wsAllowed("service")&&App.navAllowed(view,"service"))return "service";
  return App.navAllowed(view)?App.ws:App.wsList().find(w=>App.navAllowed(view,w))||null;
};
async function activateWorkspace(w){
  const previous=skipped;
  App.pickWs(w,{switching:true});
  const cols=previous.filter(c=>!App.wsSkip(c));
  await Promise.all([App.route(),cols.length?App.reload(cols):null]);
}
App.changeWorkspace=(w,view,{replace=false}={})=>{
  if(!App.wsAllowed(w)||!App.navAllowed(view,w))return;
  if(view==="repairs")w=App.workspaceFor(view);
  const url=new URL(location.href);
  url.searchParams.set("ws",w);
  url.hash=view;
  if(url.href!==location.href)history[replace?"replaceState":"pushState"](null,"",url);
  return activateWorkspace(w);
};
window.addEventListener("popstate",()=>{
  if(!App.me.role||App.restoredPos||!initialWorkspace)return;
  const w=params().get("ws")||initialWorkspace;
  if(w!==App.ws&&App.wsAllowed(w))activateWorkspace(w);
});
// Internal history never follows an external referrer or keeps form contents.
const tabFields={
  settings:"setTab",docs:"docsTab",repairs:"rdMode",finance:"finTab",analytics:"anTab",
  receive:"rcvTab",tasks:"tkTab",sales:"salesTab",print:"printTab",preorders:"pzTab",orders:"soMode"
};
const routes=[];
let routeOwner;
function currentRoute(){
  const {view,sf}=App.ui;
  const tab=view==="stock"&&App.ws!=="service"?sf?.view:
    view==="suppliers"?(App.ui.supTab==="po"?"po":App.ui.spTab||"prices"):App.ui[tabFields[view]];
  return {ws:App.ws,view,tab:tab||(view==="repairs"?"home":"")};
}
const same=(a,b)=>a&&a.ws===b.ws&&a.view===b.view&&a.tab===b.tab;
function previousRoute(){
  while(routes.length>1){
    const target=routes.at(-2);
    if(App.wsAllowed(target.ws)&&App.navAllowed(target.view,target.ws))return target;
    routes.splice(-2,1);
  }
  const view=App.wsHome();
  if(view!==App.ui.view&&App.navAllowed(view))return {ws:App.ws,view,tab:view==="repairs"?"home":""};
}
App.syncBack=()=>{
  const btn=$("#navBack");
  if(!btn)return;
  const owner=App.me.id+"|"+App.me.role;
  if(owner!==routeOwner||App.restoredPos){routes.length=0;routeOwner=owner}
  if(App.restoredPos||!App.me.role||!App.navAllowed(App.ui.view)){btn.hidden=true;return}
  const here=currentRoute();
  if(!same(routes.at(-1),here)){
    if(same(routes.at(-2),here))routes.pop();
    else routes.push(here);
    if(routes.length>64)routes.shift();
  }
  btn.hidden=!previousRoute();
};
ACT.navBack=()=>{
  App.syncBack();
  if($("#navBack").hidden)return;
  const to=previousRoute();
  if(!to)return;
  routes.pop();
  if(to.tab){
    if(to.view==="stock"){
      if(App.ui.view==="stock"&&App.ws===to.ws)return ACT.sfMode(to.tab);
      App.ui.sf.view=to.tab;
    }else if(to.view==="suppliers"){
      App.ui.supTab=to.tab;
      if(to.tab!=="po")App.ui.spTab=to.tab;
    }else if(tabFields[to.view])App.ui[tabFields[to.view]]=to.tab;
    if(to.view==="repairs"&&to.tab!=="home"){
      App.ui.repView=to.tab;
      if(to.tab==="board")App.ui.repFilter="active";
    }
  }
  return App.changeWorkspace(to.ws,to.view,{replace:true});
};
ACT.wsGo=w=>{
  if(w==="service")App.ui.rdMode="home";
  if(App.wsAllowed(w))return App.changeWorkspace(w,App.WS[w].home);
};
App.wsSwitch=()=>{
  const l=App.wsList();
  if(l.length<2)return "";
  if(App.workflowPilot())return `<label class="workspace-choice">Рабочее место<select id="workspaceSelect">${l.map(w=>`<option value="${w}" ${w===App.ws?"selected":""}>${App.WS[w].title}</option>`).join("")}</select></label>`;
  return `<div class="wsswitch" role="group" aria-label="Рабочее место">${l.map(w=>`<button type="button" class="${App.ws===w?"on":""}" data-act="wsGo" data-id="${w}"${App.ws===w?' aria-current="true"':""}>${App.WS[w].title}</button>`).join("")}</div>`;
};
document.addEventListener("change",e=>{if(e.target.id==="workspaceSelect")ACT.wsGo(e.target.value)});
})();
