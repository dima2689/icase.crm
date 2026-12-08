"use strict";
(function(){
const {S,esc,ACT}=App;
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
      return `<nav class="workflow-actions workflow-segmented" role="tablist" aria-label="Разделы рабочего места">${tabs.filter(([id])=>App.navAllowed(id)).map(([id,tab,title])=>{const isActive=view===id&&(!tab||(id==="analytics"?(tab==="team"?(App.ui.anTab==="team"||App.ui.anTab==="cust"):(tab==="prod"?(App.ui.anTab==="prod"||App.ui.anTab==="stock"):(App.ui.anTab!=="team"&&App.ui.anTab!=="cust"))):true));return `<button type="button" role="tab" aria-selected="${isActive?"true":"false"}" aria-current="${isActive?"page":"false"}" class="btn workflow-tab${isActive?"  active is-active":""}" data-act="workflowTab" data-id="${id}|${tab}">${title}</button>`;}).join("")}</nav>`+body;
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
