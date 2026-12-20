/* iCase CRM v3 · рабочие места: «Ремонт», «Касса» и полная CRM на одной базе
   Адрес: ?ws=pos | ?ws=service | ?ws=crm. Без параметра — последнее выбранное или по роли:
   продавец → Касса, мастер → Ремонт, остальные → CRM. Каждое место грузит только нужные данные. */
"use strict";
(function(){
const {S,$,esc,ACT}=App;
const WS={
  service:{title:"Ремонт",home:"repairs",need:"repair",
    nav:["repairs","stock","clients","tasks","print","help"],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","log","staffreq","docs","evotor","deals","siteorders","bonusops","lostdemand"]},
  pos:{title:"Касса",home:"pos",need:"sale",
    nav:["pos","sales","preorders","clients","help"],
    skip:["sprices","finaccounts","fincats","finops","finplans","debts","porders","unitcosts","log","staffreq","docs","partcats","partlinks"]},
  crm:{title:"CRM",home:"dashboard",need:null,
    nav:["dashboard","sales","orders","preorders","stock","showcase","pricing","receive","docs","suppliers","market","finance","reports","analytics","clients","tasks","print","settings","help"],
    skip:[]}
};
const catalogNav=["stock","pricing","market","receive","docs","suppliers","print","tasks","help"];
// Existing pilot warehouse links now open the stock section of CRM. The
// restricted warehouse role still gets only its original set of screens.
const warehouseCRM={...WS.crm,home:"stock",nav:catalogNav};
const params=()=>new URLSearchParams(location.search);
const entryWorkspace=window.entryWorkspace;
App.entryTitle=()=>WS[entryWorkspace()]?.title||"CRM";
App.posWorkspaceRequested=(includeDefault=false)=>{
  const ws=entryWorkspace();
  return ws==="pos"||(includeDefault&&!ws);
};
App.workflowPilot=()=>S.points.length>0&&(params().get("pilot")==="1"||params().has("pilot"));
App.WS=WS;
App.ws="crm";
const defaultWs=()=>({seller:"pos",master:"service"})[App.me.role]||"crm";
App.wsAllowed=w=>{
  if(App.restoredPos&&w!=="pos")return false;
  const ws=App.WS[w];
  if(!Object.hasOwn(App.WS,w))return false;
  if(w!=="crm"&&App.denied("view:"+ws.home))return false;
  if(ws===warehouseCRM)return App.can("receive")||App.can("stock")||!["service","pos"].some(key=>App.wsAllowed(key));
  return !ws.need||App.can(ws.need);
};
App.wsList=()=>Object.keys(App.WS).filter(App.wsAllowed);
const wsKey=()=>(App.workflowPilot()?"icase_workflows_":"icase_ws_")+App.me.id;
let skipped=WS.crm.skip, initialWorkspace;
// Shared screens have separate filters and tabs. Records, the current point and
// the checkout draft belong to the session and must never be copied here.
const localKeys=["clientQ","clientTag","clientSort","tkTab","tkWho","tkBucket","tkCat","tkMode","tkColAdd","tkQ","printTab","tagQ","salesTab","salesPeriod","salesQ","salesPay","salesCost","salesBy","pzTab","pzQ","pzPt","helpId"];
const screens=new Map();
const screenState=()=>Object.fromEntries(localKeys.map(k=>[k,App.ui[k]]));
let defaults;
App.captureWorkspaceDefaults=()=>{if(!defaults&&App.VIEWS.clients)defaults=screenState()};
function switchScreens(w){
  App.captureWorkspaceDefaults();
  if(defaults){
    screens.set(App.ws,screenState());
    Object.assign(App.ui,screens.get(w)||defaults);
  }
  routes.length=0;
  if(!$("#scrim").hidden)App.closeModal();
}
App.pickWs=function(preferred,{switching=false}={}){
  const pilot=App.workflowPilot();
  App.WS=pilot&&!App.can("reports")?{...WS,crm:warehouseCRM}:WS;
  document.documentElement.toggleAttribute("data-workflows",pilot);
  let w=preferred||entryWorkspace();
  if(!App.wsAllowed(w)){try{w=localStorage.getItem(wsKey())}catch(e){}}
  if(!App.wsAllowed(w))w=defaultWs();
  if(!App.wsAllowed(w))w=App.wsList()[0];
  if(switching&&w!==App.ws)switchScreens(w);
  App.ws=w;
  // Keep refreshing collections already visible to this employee until the next sign-in.
  if(!switching){initialWorkspace=w;routes.length=0;screens.clear();defaults=null}
  skipped=switching?skipped.filter(c=>App.WS[w].skip.includes(c)):App.WS[w].skip;
  if(!App.restoredPos&&navigator.onLine!==false){
    try{localStorage.setItem(wsKey(),w)}catch(e){}
    // Pin the workspace in this tab even if another tab changes the preference.
    if(location.protocol!=="file:"&&params().get("ws")!==w){
      const url=new URL(location.href);url.searchParams.set("ws",w);
      history.replaceState(history.state,"",url);
    }
  }
  document.documentElement.dataset.ws=w;
  const title=App.WS[w].title;
  window.setWorkspaceIcon?.(w);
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
function allowedHome(w){
  const ws=App.WS[w]||App.WS.crm;
  return App.navAllowed(ws.home,w)?ws.home:ws.nav.find(v=>App.navAllowed(v,w))||"help";
}
App.wsHome=()=>allowedHome(App.ws);
App.wsHas=(view,w=App.ws)=>!!App.WS[w]?.nav?.includes(view);
// Prefer the current workspace for shared views. Stock links from checkout
// refer to retail inventory, never to the repair parts warehouse.
App.menuWorkspace=view=>{
  if(App.singleShop()&&!App.restoredPos){
    const target=view==="repairs"||view==="stock"&&App.me.role==="master"?"service":view==="pos"?"pos":"crm";
    if(App.wsAllowed(target)&&App.navAllowed(view,target))return target;
  }
  return App.workspaceFor(view);
};
App.workspaceFor=view=>{
  if(App.navAllowed(view))return App.ws;
  return ["crm","service","pos"].find(w=>App.wsAllowed(w)&&App.navAllowed(view,w))||null;
};
async function activateWorkspace(w){
  const previous=skipped;
  App.pickWs(w,{switching:true});
  const cols=previous.filter(c=>!App.wsSkip(c));
  await Promise.all([App.route(),cols.length?App.reload(cols):null]);
}
App.changeWorkspace=(w,view,{replace=false}={})=>{
  if(!App.wsAllowed(w)||!App.navAllowed(view,w))return;
  if(w!==App.ws&&$("#modal").hasAttribute("aria-busy"))return;
  const url=new URL(location.href);
  if(location.protocol!=="file:")url.searchParams.set("ws",w);
  url.hash=view;
  if(url.href!==location.href||w!==App.ws)history[replace?"replaceState":"pushState"]({ws:w},"",url);
  return activateWorkspace(w);
};
// Route synchronously before mounting a form. The destination can then load
// supplemental collections without losing the selected record or checkout.
App.enterWorkspace=(w,view=App.WS[w]?.home)=>{
  if(!App.wsAllowed(w)||!App.navAllowed(view,w))return false;
  if(App.ws!==w||App.ui.view!==view)App.changeWorkspace(w,view);
  return App.ws===w&&App.ui.view===view;
};
window.addEventListener("popstate",e=>{
  if(!App.me.role||App.restoredPos||!initialWorkspace)return;
  const w=params().get("ws")||e.state?.ws||initialWorkspace;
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
  return {ws:App.ws,view,tab:tab||(view==="repairs"?"list":"")};
}
const same=(a,b)=>a&&a.ws===b.ws&&a.view===b.view&&a.tab===b.tab;
function previousRoute(){
  while(routes.length>1){
    const target=routes.at(-2);
    if(App.wsAllowed(target.ws)&&App.navAllowed(target.view,target.ws))return target;
    routes.splice(-2,1);
  }
  const view=App.wsHome();
  if(view!==App.ui.view&&App.navAllowed(view))return {ws:App.ws,view,tab:view==="repairs"?"list":""};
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
    if(to.view==="repairs"&&to.tab==="board")App.ui.repFilter="active";
  }
  return App.changeWorkspace(to.ws,to.view,{replace:true});
};
ACT.wsGo=w=>{
  if(!App.wsAllowed(w))return;
  if(w==="service"&&App.ws!==w&&!$("#modal").hasAttribute("aria-busy"))App.startRepairList?.();
  return App.changeWorkspace(w,allowedHome(w));
};
App.wsSwitch=()=>{
  if(App.singleShop())return "";
  const l=App.wsList();
  if(l.length<2)return "";
  if(App.workflowPilot())return `<label class="workspace-choice">Рабочее место<select id="workspaceSelect">${l.map(w=>`<option value="${w}" ${w===App.ws?"selected":""}>${App.WS[w].title}</option>`).join("")}</select></label>`;
  return `<div class="wsswitch" role="group" aria-label="Рабочее место">${l.map(w=>`<button type="button" class="${App.ws===w?"on":""}" data-act="wsGo" data-id="${w}"${App.ws===w?' aria-current="true"':""}>${App.WS[w].title}</button>`).join("")}</div>`;
};
document.addEventListener("change",e=>{if(e.target.id==="workspaceSelect")ACT.wsGo(e.target.value)});
})();
