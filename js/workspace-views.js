"use strict";
(function(){
const {S,esc,ACT}=App;
/* Касса: выдача предзаказов. Ремонты открываются в сервисе. */
const pv=App.VIEWS.pos;
if(pv){
const r0=pv.render.bind(pv);pv.render=function(){const html=r0();if(!App.point())return html;
  const pt=App.point().id,canS=App.can("sale");
  const pz=canS&&App.pzArrived?App.pzArrived(pt):[];
  const first=x=>esc((x||"").split(" ")[0]||"");
  const wait=pz.map(o=>`<button class="wchip pz" data-act="pzOpen" data-id="${esc(o.id)}"><i>предзаказ</i>${esc(o.num)} · ${first((App.cust(o.customerId)||{}).name)}</button>`);
  let review=false;
  if(App.workflowPilot()&&canS&&App.navAllowed("orders","crm")&&App.dataReady("siteorders")){
    const atPoint=f=>App.byId("warehouses",f.wh)?.pointId===pt;
    for(const order of S.siteorders.filter(o=>o.status==="confirmed"&&o.items?.some(i=>i.from?.some(atPoint)))){
      const check=App.sitePaymentReview(order);
      const hold=App.siteReserveReview(order);
      if(check||hold)review=true;
      wait.push(`<button class="wchip" data-act="openSO" data-id="${esc(order.id)}">${check?"Сверить оплату ·":hold?"Сверить резерв ·":"Заказ сайта"} ${esc(order.num)}</button>`);
    }
  }
  const bar=wait.length?`<div class="posquick pos-issue"><div class="pq-w"><span class="muted">${review?"Заказы":"Ждут выдачи:"}</span>${(App.workflowPilot()?wait:wait.slice(0,6)).join("")}${pz.length>6?'<a class="btn sm ghost" href="#preorders">Все предзаказы</a>':""}</div></div>`:"";
  return (!App.workflowPilot()&&App.ws!=="crm"&&App.installCard?App.installCard():"")+bar+html}}
const managementTabs=[["dashboard","","Пульс дня"],["finance","report","P&L"],["analytics","prod","Товары и склад"],["analytics","team","Персонал и клиенты"]];
for(const view of new Set(managementTabs.map(t=>t[0]))){
  const v=App.VIEWS[view],render=v.render.bind(v);
  v.render=function(){
    const body=render();
    if(!App.workflowPilot()||App.ws!=="crm")return body;
    return `<nav class="workflow-actions workflow-segmented" role="tablist" aria-label="Разделы рабочего места">${managementTabs.filter(([id])=>App.navAllowed(id)).map(([id,tab,title])=>{const isActive=view===id&&(!tab||(id==="analytics"?(tab==="team"?(App.ui.anTab==="team"||App.ui.anTab==="cust"):(tab==="prod"?(App.ui.anTab==="prod"||App.ui.anTab==="stock"):(App.ui.anTab!=="team"&&App.ui.anTab!=="cust"))):true));return `<button type="button" role="tab" aria-selected="${isActive?"true":"false"}" aria-current="${isActive?"page":"false"}" class="btn workflow-tab${isActive?"  active is-active":""}" data-act="workflowTab" data-id="${id}|${tab}">${title}</button>`;}).join("")}</nav>`+body;
  };
}
ACT.workflowTab=value=>{
  const [view,tab]=value.split("|");
  if(!App.navAllowed(view))return;
  if(view==="analytics")App.ui.anTab=tab;
  if(view==="finance")App.ui.finTab=tab;
  if(App.ui.view===view)App.render();else location.hash=view;
};
const rv=App.VIEWS.repairs;
if(rv){const r1=rv.render.bind(rv);rv.render=function(){return (App.ws==="service"&&App.installCard?App.installCard():"")+r1.apply(this,arguments)}}
})();
