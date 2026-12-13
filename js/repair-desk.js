/* Service home, quick order lookup and the repair discussion. */
"use strict";
(function(){
const {S,ACT,ui,$,esc,money,ico,kopeks}=App;
const view=App.VIEWS.repairs,register=view.render.bind(view);
const service=()=>App.ws==="service"&&App.can("repair")&&!App.restoredPos;
const orders=()=>S.repairs.filter(r=>App.can("allPoints")||!!App.point()?.id&&r.pointId===App.point().id);
const active=r=>App.ACTIVE.includes(r.status);
const master=r=>r.masterId?App.nameOf(r.masterId):r.master||"Не назначен";
const colors={new:"#437cf7",diag:"#4ab8ec",approve:"#f4b14b",work:"#6854d8",parts:"#ed8c60",ready:"#22ae86",done:"#33a185",cancel:"#99a3b5"};
const statuses=App.RSTAT.map(([id])=>id);
const status=r=>`<span class="rd-state" style="--mark:${colors[r.status]||'#8893a4'}">${esc(App.RS[r.status]?.label||r.status)}</span>`;
const button=(action,id,body,cls="")=>`<button type="button" class="${cls}" data-act="${action}" data-id="${esc(id)}">${body}</button>`;
const arrow='<span class="rd-arrow" aria-hidden="true">›</span>';
Object.assign(App.ICO,{
  rdFind:'<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
  rdNote:'<path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/>',
  rdPlus:'<path d="M12 4v16M4 12h16"/>',
  rdLaptop:'<rect x="4" y="4" width="16" height="13" rx="2"/><path d="M4 17 1 20h22l-3-3M10 18h4"/>',
  rdApple:'<rect x="5" y="1.5" width="14" height="21" rx="3"/><path d="M10 4h4M10 20h4"/>',
  rdPhone:'<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M5 18h14M12 20h.01M12 4h.01"/>',
  rdAndroid:'<path d="m7 7-2-4m12 4 2-4M4 12a8 7 0 0 1 16 0v5H4zM8 10h.1m7.9 0h.1M8 17v4m8-4v4"/>',
  rdGame:'<path d="M8 6h8c4 0 5 4 6 12 0 3-3 3-6-2H8c-3 5-6 5-6 2C3 10 4 6 8 6ZM6 11h4M8 9v4m7-1h.1m2-2h.1"/>',
  rdTools:'<path d="m4 3 4 2 1 3 11 11-2 2L7 10l-3-1-2-4zM14 8a5 5 0 0 1 6-6l-3 4 2 2 3-2a5 5 0 0 1-6 6M9 13l-6 6 2 2 6-6"/>'
});
function device(name){
  if(/ноут|macbook|laptop|vivobook|thinkpad|ideapad|zenbook|asus tuf|acer aspire|lenovo (loq|l[0-9])/i.test(name))return ["rdLaptop","Ноутбук"];
  if(/iphone|айфон/i.test(name))return ["rdApple","iPhone"];
  if(/playstation|xbox|nintendo|dualsense|геймпад|приставк|консол|^ps[345]/i.test(name))return ["rdGame","Консоль"];
  if(/android|андроид|xiaomi|samsung|galaxy|huawei|realme|redmi|poco|honor|oppo|pixel|oneplus|vivo|самсунг/i.test(name))return ["rdAndroid","Android"];
  if(/телефон|смартфон|ipad|планшет/i.test(name))return ["rdPhone","Мобильное"];
  return ["rdTools","Другое"];
}
function badge(r){
  const [icon,label]=device(r.device);
  return `<span class="rd-device ${icon}" title="${label}" role="img" aria-label="${label}">${ico(icon)}</span>`;
}
function row(r,amount=App.repairTotal(r)){
  const c=App.cust(r.customerId)||{};
  return button("rdPreview",r.id,`${badge(r)}
    <span><strong>${esc(r.device)}</strong><small>${esc(r.num)} · ${esc(c.name||"Без имени")}</small></span>
    <span class="rd-end">${status(r)}<small>${money(amount)}</small></span>${arrow}`,"rd-row");
}
App.repairDeskRows=list=>`<div class="rd-register">
  <div class="rd-labels"><span>Заказ</span><span>Клиент</span><span>Устройство</span><span>Статус</span><span>Срок</span><span>Мастер</span><span>Стоимость</span></div>
  ${list.map(r=>{
    const c=App.cust(r.customerId)||{};
    return button("openRepair",r.id,`<span><b>${esc(r.num)}</b><small>${App.dt(r.createdAt)}</small></span>
      <span>${esc(c.name||"—")}<small>${esc(App.fmtPhone(c.phone)||c.phone||"")}</small></span>
      <span class="rd-line">${badge(r)}<span>${esc(r.device)}<small>${esc(r.problem)}</small></span></span>
      <span>${status(r)}<small>${r.warrantyOf?"Гарантия":"Платный"}</small></span>
      <span class="${App.isLate(r)?"badc":""}">${r.dueDate?App.dt(r.dueDate):"—"}${App.isLate(r)?"<small>Просрочен</small>":""}</span>
      <span>${esc(master(r))}</span><b>${money(App.repairTotal(r))}</b>`,"rd-record")
  }).join("")}</div>`;

const monthStart=()=>{const d=new Date();return new Date(d.getFullYear(),d.getMonth(),1)};
const inMonth=at=>at&&+new Date(at)>=+monthStart()&&+new Date(at)<=Date.now();
function metrics(rows){
  const ids=new Set(rows.map(r=>r.num)),days=Array(14).fill(0);
  let received=0,refunded=0;
  const dates=days.map((_,i)=>{const d=new Date();d.setDate(d.getDate()+i-13);return d.toDateString()});
  for(const o of S.cashops){
    if(!ids.has(o.ref)||!["prepay","repair","refund"].includes(o.type))continue;
    const amount=kopeks(o.amount),index=dates.indexOf(new Date(o.at).toDateString());
    if(index>=0)days[index]+=amount;
    if(inMonth(o.at)){if(amount<0)refunded-=amount;else received+=amount}
  }
  return {days,received,refunded};
}
function graph(days,variant="revenue"){
  const min=Math.min(0,...days),span=Math.max(0,...days)-min||1;
  const path=days.map((v,i)=>`${i?"L":"M"}${i*30} ${43-Math.round((v-min)*39/span)}`).join(" ");
  return `<svg class="rd-chart" viewBox="0 0 390 51" preserveAspectRatio="none" aria-label="${variant==="orders"?"Принятые заказы":"Поступления за вычетом возвратов"} за 14 дней">
    <defs><linearGradient id="rdGlow${variant}" x2="0" y2="1"><stop stop-color="white" stop-opacity=".34"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient></defs>
    <path d="${path} L390 51 H0Z" fill="url(#rdGlow${variant})"/><path d="${path}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
}
const labels={active:"В работе",today:"Заявки сегодня",late:"Просрочены",stored:"Не забирают",completed:"Выданы за месяц",recent:"Последние заказы",payments:"Оплаты за месяц",refunds:"Возвраты за месяц",net:"Выручка за месяц",day:"Выручка сегодня"};
function paymentTotals(id){
  if(!App.can("reports")||!["day","net","payments","refunds"].includes(id))return null;
  const amounts=new Map();
  for(const o of S.cashops){
    if(!["prepay","repair","refund"].includes(o.type))continue;
    if(!(id==="day"?App.sameDay(o.at,new Date()):inMonth(o.at)))continue;
    const amount=kopeks(o.amount);
    if(id==="refunds"&&amount>=0||id==="payments"&&amount<0)continue;
    amounts.set(o.ref,(amounts.get(o.ref)||0)+amount);
  }
  return amounts;
}
function group(id,rows){
  if(id.startsWith("master:"))return rows.filter(r=>r.masterId===id.slice(7)&&r.status==="done"&&inMonth(r.closedAt));
  if(id==="active")return rows.filter(active);
  if(id==="today")return rows.filter(r=>App.sameDay(r.createdAt,new Date()));
  if(id==="late")return rows.filter(App.isLate);
  if(id==="stored")return rows.filter(App.isStored);
  if(id==="completed")return rows.filter(r=>r.status==="done"&&inMonth(r.closedAt));
  if(id==="recent")return rows;
  return rows.filter(r=>r.status===id);
}
let concealed=true;
function home(){
  const rows=orders(),counts={},staff=new Map(),finance=App.can("reports");
  for(const r of rows)counts[r.status]=(counts[r.status]||0)+1;
  const open=group("active",rows).length,totals=metrics(rows),finished=group("completed",rows);
  for(const r of finished)if(r.masterId)staff.set(r.masterId,(staff.get(r.masterId)||0)+1);
  const shortcuts=[["newRepair","rdPlus","Приём"],...(App.wsAllowed("pos")?[["wsGo","cart","Касса","pos"]]:[]),
    ...(App.navAllowed("stock")?[["rdGo","rdTools","Запчасти","stock"]]:[]),App.can("reports")&&App.wsAllowed("crm")?["rdReports","file","Отчёты"]:["rdSearch","rdFind","Поиск"]];
  let offset=0;
  const stops=App.ACTIVE.map(k=>{const start=offset;offset+=(counts[k]||0)*100/(open||1);return colors[k]+" "+start+"% "+offset+"%"}).join(",");
  const groupBtn=(key,label,cls="")=>button("rdGroup",key,label,cls);
  const count=(key,title)=>groupBtn(key,`<span>${title} ${arrow}</span><strong>${group(key,rows).length}</strong>`,"rd-card rd-count rd-"+key);
  const title=(label,action,id,more)=>`<header><h3>${label}</h3>${button(action,id,more+" "+arrow)}</header>`;
  return `<div class="rd-home">
    <div class="rd-hero">
      <section class="rd-card rd-revenue">
        ${finance?button("rdMask","",ico("eye")+"<span>"+(concealed?"Показать":"Скрыть")+"</span>","rd-eye"):""}
        ${groupBtn(finance?"day":"today",`<span>${finance?"Выручка сегодня":"Принято сегодня"} ${arrow}</span><strong>${finance?concealed?"•••• ₽":money(totals.days.at(-1)/100):group("today",rows).length}</strong>`,"rd-number")}
        ${finance?graph(totals.days):graph(Array.from({length:14},(_,i)=>{const d=new Date();d.setDate(d.getDate()+i-13);return rows.filter(r=>App.sameDay(r.createdAt,d)).length}),"orders")}
        <div class="rd-short">${shortcuts.map(([a,i,t,id])=>button(a,id||"",ico(i)+"<span>"+t+"</span>")).join("")}</div>
      </section>
      ${groupBtn("active",`<span>В работе ${arrow}</span><div class="rd-ring" style="background:conic-gradient(${open?stops:"#e6ecf6"})"><span><b>${open}</b>${App.plural(open,"заказ","заказа","заказов")}</span></div>
        <small><span>Диагностика ${counts.diag||0}</span><span>Ремонт ${counts.work||0}</span></small>`,"rd-card rd-open")}
      <div class="rd-side">${count("today","Заявки сегодня")}${count("ready","Готовы к выдаче")}</div>
    </div>
    <div class="rd-fast">${[["late","Просрочены"],["parts","Ждут запчасть"],["approve","Согласование"],["stored","Не забирают"]].map(([k,l])=>groupBtn(k,`${l} <b>${group(k,rows).length}</b>`,"rd-chip rd-"+k)).join("")}</div>
    <div class="rd-panels">
      <section class="rd-card">${title("Заказы по статусам","repView","list","Все заказы")}
        ${statuses.map(k=>groupBtn(k,`<span>${App.RS[k].label}</span><i><i style="width:${(counts[k]||0)*100/Math.max(1,...Object.values(counts))}%;background:${colors[k]}"></i></i><b>${counts[k]||0}</b>`,"rd-bar")).join("")}
      </section>
      ${finance?`<section class="rd-card">${title("Финансы","rdGroup","net","За месяц")}
        <div class="rd-fin">${[["payments","Приход",totals.received],["refunds","Возвраты",totals.refunded],["net","Итого",totals.received-totals.refunded]].map(([k,l,v])=>groupBtn(k,`<span>${l}</span><b>${concealed?"•••• ₽":money(v/100)}</b>`)).join("")}</div>
        <div class="rd-trend">${graph(totals.days,"monthly")}</div><small>Поступления за вычетом возвратов · 14 дней</small>
        ${button("rdMask","",ico("eye")+(concealed?" Показать суммы":" Скрыть суммы"),"rd-reveal")}
      </section>`:""}
      <section class="rd-card">${title("Последние заказы","rdGroup","recent","Все")}
        ${rows.slice(0,5).map(r=>row(r)).join("")||'<p class="rd-muted">Пока нет заказов</p>'}
      </section>
      <section class="rd-card">${title("Мастера за месяц","rdGroup","completed","Выдано "+finished.length)}
        ${[...staff].sort((a,b)=>b[1]-a[1]).map(([id,n])=>groupBtn("master:"+id,`<span class="rd-avatar">${esc(App.nameOf(id).slice(0,1))}</span><span>${esc(App.nameOf(id))}<small>${App.nw(n,"заказ","заказа","заказов")}</small></span>${arrow}`,"rd-person")).join("")||'<p class="rd-muted">В этом месяце ещё нет выданных заказов с мастером.</p>'}
      </section>
    </div></div>`;
}
const toolBar=()=>`<div class="rd-toolbar">
  ${button("rdSearch","",ico("rdFind")+" Заказы, клиенты и запчасти <kbd>Ctrl K</kbd>","rd-search")}
  <div class="rd-tabs">${[["home","Главная"],["list","Заказы"],["board","Доска"]].map(([key,label])=>button("repView",key,label,(ui.rdMode||"home")===key?"selected":"")).join("")}</div></div>`;
view.render=function(){
  if(!service())return register();
  return toolBar()+(!ui.rdMode||ui.rdMode==="home"?home():register());
};
const prevFilter=ACT.repFilter,prevView=ACT.repView;
ACT.repFilter=k=>{if(service())ui.rdMode=k==="active"&&ui.repView==="board"?"board":"list";prevFilter(k)};
ACT.repView=k=>{
  if(service()){
    if(k==="home"){ui.rdMode=k;App.render();return}
    if(!ui.rdMode||ui.rdMode==="home"){ui.repQ="";ui.repMaster="";ui.repFilter=k==="board"?"active":"all"}
    ui.rdMode=k;
  }
  prevView(k);
};
ACT.rdReports=()=>{if(App.can("reports"))App.changeWorkspace("crm","reports")};
ACT.rdMask=()=>{concealed=!concealed;App.render()};
ACT.rdGo=id=>{if(App.navAllowed(id)){App.closeModal();location.hash=id}};


let recent=[],scope="";
function history(){
  const key=App.me.id+":"+App.point()?.id;
  if(scope!==key){scope=key;recent=[]}
  return recent;
}
function remember(id){recent=[id,...history().filter(x=>x!==id)].slice(0,6)}
function matches(r,q){
  const c=App.cust(r.customerId)||{},digits=q.replace(/\D/g,"");
  return [r.num,r.device,r.problem,r.imei,master(r),c.name,c.phone,r.diagnosis].join(" ").toLowerCase().includes(q)||
    digits.length>=4&&App.phoneKey(c.phone).includes(App.phoneKey(digits));
}
function lookup(title,rows,search=false,extra="",amounts=null){
  App.openModal(App.head(ico(search?"rdFind":"file")+" "+esc(title))+`<div class="rd-lookup">${extra}
    <input id="rdQuery" type="search" aria-label="${search?"Заказ, клиент, запчасть или команда":"Номер, устройство или клиент"}" placeholder="${search?"Заказ, клиент, запчасть":"№, устройство, клиент"}" autocomplete="off">
    <div id="rdResults"></div><small class="rd-hint">↑ ↓ Выбор · Enter Открыть · Esc Закрыть</small></div>`);
  const input=$("#rdQuery"),out=$("#rdResults");
  let index=0,limit=40;
  function render(){
    const q=input.value.trim().toLowerCase(),list=rows.filter(r=>matches(r,q));
    const section=(heading,content)=>content?`<h4>${esc(heading)}</h4>${content}`:"";
    const action=(name,id,label,icon)=>button(name,id,ico(icon)+`<span>${esc(label)}</span>`+arrow,"rd-option");
    let html="";
    if(!search||q){
      html=section("Заказы · "+list.length,list.slice(0,limit).map(r=>row(r,amounts?amounts.get(r.num)/100:undefined)).join(""));
      if(list.length>limit)html+='<button class="rd-option" id="rdMore">Показать ещё</button>';
    }else{
      const items=history().map(id=>rows.find(r=>r.id===id)).filter(Boolean);
      html=section(items.length?"Недавно открытые":"Последние заказы",(items.length?items:rows.slice(0,3)).map(r=>row(r)).join(""));
      if(items.length)html+='<button class="rd-clear" id="rdClear">Очистить историю</button>';
    }
    if(search){
      if(q){
        const digits=q.replace(/\D/g,"");
        if(App.can("clients"))html+=section("Клиенты",S.customers.filter(c=>!c.mergedInto&&(
          [c.name,c.phone].join(" ").toLowerCase().includes(q)||digits.length>=4&&App.phoneKey(c.phone).includes(App.phoneKey(digits))
        )).slice(0,6).map(c=>action("openClient",c.id,[c.name,App.fmtPhone(c.phone)].filter(Boolean).join(" · "),"file")).join(""));
        html+=section("Запчасти",App.searchProducts(q,{limit:8,accept:p=>App.servicePart(p,App.serviceWh())}).map(p=>action("rdStock",p.id,p.name+" · "+money(p.price),"rdTools")).join(""));
      }
      const commands=[["newRepair","","Создать заказ","rdPlus"],["repView","home","Главная","file"],["repView","list","Все заказы","file"],
        ["repView","board","Доска заказов","file"],["rdGroup","ready","Готовы к выдаче","clock"],
        ...[["stock","Запчасти"],["clients","Клиенты"],["tasks","Задачи"],["print","Печать"]].filter(([id])=>App.navAllowed(id)).map(([id,label])=>["rdGo",id,label,"file"])];
      html+=section("Команды",commands.filter(x=>x[2].toLowerCase().includes(q)).map(x=>action(...x)).join(""));
    }
    out.innerHTML=html||'<p class="rd-muted">Ничего не найдено</p>';
    const more=$("#rdMore"),clear=$("#rdClear");
    if(more)more.onclick=()=>{const y=out.scrollTop;limit+=40;render();out.scrollTop=y};
    if(clear)clear.onclick=()=>{recent=[];render();input.focus()};
    index=0;highlight();
  }
  function highlight(){
    [...out.querySelectorAll("button")].forEach((b,i)=>b.classList.toggle("rd-current",i===index));
  }
  input.oninput=()=>{limit=40;render();out.scrollTop=0};
  input.onkeydown=e=>{
    const bs=out.querySelectorAll("button");if(!bs.length)return;
    if(e.key==="Enter"){e.preventDefault();bs[index]?.click();return}
    if(!["ArrowDown","ArrowUp"].includes(e.key))return;
    e.preventDefault();index=(index+(e.key==="ArrowDown"?1:-1)+bs.length)%bs.length;
    highlight();bs[index].scrollIntoView({block:"nearest"});
  };
  out.addEventListener("click",e=>{
    const a=e.target.closest("button")?.dataset.act;
    if(a==="repView"||a==="newRepair")App.closeModal();
  });
  render();input.focus();
}
ACT.rdStock=id=>{
  const p=App.byId("products",id);
  const wh=App.serviceWh();
  if(!App.servicePart(p,wh))return App.toast("Запчасть недоступна");
  overlay(p.name,`<div class="rd-preview"><p>Цена · ${money(p.price)}</p><p>${esc(App.whName(wh))} · ${App.qtyIn(p,wh)} шт.</p></div>`);
};
ACT.rdSearch=()=>lookup("Поиск в ремонте",orders(),true);
ACT.rdGroup=id=>{
  const amounts=paymentTotals(id),all=orders();
  const rows=amounts?all.filter(r=>amounts.has(r.num)):group(id,all);
  const who=id.startsWith("master:")&&App.byId("staff",id.slice(7));
  const title=who?who.fullName:labels[id]||App.RS[id]?.label||"Заказы";
  let extra="";
  if(who){
    const works=rows.reduce((n,r)=>n+kopeks(App.repairWorksSum(r)),0);
    const pay=(App.can("finance")||who.id===App.me.id)&&App.payCalcRange?.(who,[monthStart(),new Date()]);
    extra=`<div class="rd-master">Работы за месяц · ${money(works/100)}${pay&&!pay.r.none?"<br>Начислено за работы · "+money(kopeks(pay.parts.works)/100):""}</div>`;
  }
  lookup(title+" · "+rows.length,rows,false,extra,amounts);
};
document.addEventListener("keydown",e=>{
  if(!service()||ui.view!=="repairs"||!$("#scrim").hidden||document.querySelector(".rd-dialog"))return;
  if((e.metaKey||e.ctrlKey)&&(e.code==="KeyK"||e.key.toLowerCase()==="k")){
    e.preventDefault();ACT.rdSearch();
  }
},true);

// Keep the results and any unsaved order fields mounted underneath the top dialog.
App.clearRepairDesk=()=>{
  App.repairInbox?.reset();
  recent=[];concealed=true;
  for(const d of document.querySelectorAll(".rd-dialog")){d.close();d.remove()}
  if($("#modal .rd-identity")||$("#modal .rd-lookup"))App.closeModal();
};
function overlay(title,body){
  const d=document.createElement("dialog");
  d.className="rd-dialog";d.setAttribute("aria-label",title);
  d.innerHTML=`<header><h2>${esc(title)}</h2><button type="button" data-rd="close" aria-label="Закрыть">${ico("x")}</button></header>${body}`;
  document.body.append(d);
  d.onkeydown=e=>{if(d.open)e.stopPropagation()};
  d.querySelector('[data-rd="close"]').onclick=()=>d.close();
  d.oncancel=e=>{if(d.getAttribute("aria-busy"))e.preventDefault()};
  const watcher=new MutationObserver(()=>{
    if($("#scrim").hidden||!$("#login").hidden){d.close();d.remove()}
  });
  for(const el of [$("#scrim"),$("#login")])watcher.observe(el,{attributeFilter:["hidden"]});
  d.onclose=()=>{watcher.disconnect();d.remove()};
  d.showModal();
  return d;
}
ACT.rdPreview=id=>{
  const r=orders().find(r=>r.id===id);
  if(!r)return App.toast("Заказ недоступен");
  remember(id);
  const c=App.cust(r.customerId)||{},lines=[...(r.services||[]),...(r.parts||[]).filter(p=>!p.returned)];
  const d=overlay("Заказ "+r.num,`<div class="rd-preview">
    <div class="rd-line">${status(r)}<small>${App.dtt(r.createdAt)}</small>
      <button type="button" data-rd="full">Открыть заказ ↗</button></div>
    <div class="rd-pair"><div><small>Клиент</small><b>${esc(c.name||"—")}</b>${c.phone?`<a href="tel:+7${App.phoneKey(c.phone)}">${esc(App.fmtPhone(c.phone)||c.phone)}</a>`:""}</div>
      <div><small>Устройство</small><b>${esc(r.device)}</b>${esc(r.problem)}</div></div>
    <div class="rd-pair"><div><small>Мастер</small>${esc(master(r))}</div><div><small>Срок готовности</small>${r.dueDate?App.dt(r.dueDate):"—"}</div>
      <div><small>Принял</small>${esc(App.nameOf(r.by))}</div><div><small>Выдан</small>${r.closedAt&&r.status==="done"?App.dt(r.closedAt):"—"}</div></div>
    <h3>Работы и запчасти</h3>
    ${lines.map(l=>`<p>${esc(l.name||App.byId("products",l.productId)?.name||"Запчасть")} × ${+l.qty||1}</p>`).join("")||"<small>Пока не добавлены</small>"}
    <div class="rd-balance"><span>Стоимость <b>${money(App.repairTotal(r))}</b></span><span>Оплачено <b>${money(App.repairPaid(r))}</b></span></div>
    ${active(r)?`<footer><button class="btn" data-rd="add">Добавить работу / запчасть</button>
      <button class="btn pri" data-rd="pay">${r.status==="ready"?"Выдать и рассчитать":"Принять оплату"}</button></footer>`:""}
    </div>`);
  d.querySelector("header").insertAdjacentHTML("afterbegin",badge(r));
  d.addEventListener("click",e=>{
    const key=e.target.closest("button")?.dataset.rd;
    if(!["full","add","pay"].includes(key))return;
    d.close();App.closeModal();
    const current=orders().find(x=>x.id===id);
    if(!current)return App.toast("Заказ недоступен");
    if(key==="pay"&&active(current))return current.status==="ready"?ACT.repIssue(id):ACT.repPay(id);
    ACT.openRepair(id);
    if(key==="add")$("#rsName")?.focus();
  });
};
App.repairDeskHeader=r=>{
  remember(r.id);
  return `<div class="rd-identity">${badge(r)}<div><b>${esc(r.device)}</b><small>${esc(r.problem)}</small></div>
    ${button("rdComments",r.id,ico("rdNote")+" Комментарии","btn")}</div>`;
};
ACT.rdComments=id=>{
  const operator=App.me.id;
  const authorized=()=>operator&&operator===App.me.id&&operator===App.sessionOperator&&service();
  if(!authorized())return App.toast("Войдите заново, чтобы открыть комментарии");
  const r=orders().find(x=>x.id===id);if(!r)return App.toast("Нет доступа к заказу");
  const canPost=active(r)||App.can("del"),contacts=App.repairContacts(r);
  const d=overlay("Комментарии · "+r.num,`<div class="rd-notes">
    <div class="rd-thread"></div>
    ${canPost?`<form><label for="rdNote">Комментарий</label><textarea id="rdNote" rows="4" maxlength="4000" placeholder="Напишите комментарий" aria-label="Комментарий"></textarea>
      <div class="rd-mention"><select id="rdTag" aria-label="Упомянуть сотрудника"><option value="">@ Упомянуть</option>
      ${contacts.map(s=>`<option value="${esc(s.id)}">${esc(s.label)}</option>`).join("")}</select><small>Ctrl / ⌘ + Enter</small></div>
      <small id="rdRecipients" aria-live="polite" hidden></small>
      <footer><label><input type="checkbox" id="rdPrivate"> Личный комментарий</label>
      <button class="btn pri" id="rdSend" type="submit" disabled>Отправить</button></footer>
      <small id="rdPrivacy" hidden>Доступен только вам и владельцу</small>
      <div id="rdError" role="alert"></div></form>`:""}</div>`);
  const feed=d.querySelector(".rd-thread");
  let sequence=0;
  async function read(){
    if(!d.open||!authorized())return;
    const seq=++sequence;
    let notes=[],unavailable=false;
    try{notes=await App.api.rpc("repair_private_list",{p_id:id})||[]}
    catch(e){unavailable=true}
    if(!d.open||seq!==sequence||!authorized())return;
    const shared=(App.byId("repairs",id)?.history||[]).filter(h=>h.note);
    const entries=shared.concat(notes.map(n=>({note:n.body,by:n.author_id,at:n.created_at,private:true})));
    feed.innerHTML=(unavailable?"<small>Не удалось загрузить личные записи</small>":"")+entries.sort((a,b)=>new Date(b.at)-new Date(a.at)).map(h=>
      `<article><small>${esc(App.nameOf(h.by))} · ${App.dtt(h.at)}${h.private?" · Личный":""}</small><p>${esc(h.note)}</p></article>`).join("");
  }
  read();
  if(!canPost)return;
  const form=d.querySelector("form"),field=$("#rdNote"),send=$("#rdSend"),privateBox=$("#rdPrivate"),tag=$("#rdTag");
  let retry;
  const recipients=App.bindRepairMentions(contacts,field,tag,privateBox,send);
  field.onkeydown=e=>{if((e.metaKey||e.ctrlKey)&&e.key==="Enter"){e.preventDefault();if(!send.disabled)form.requestSubmit()}};
  form.onsubmit=async e=>{
    e.preventDefault();
    const body=field.value.trim(),secret=privateBox.checked;
    if(!d.open||!body||send.disabled||!authorized())return;
    if(!retry||retry.body!==body)retry={body,key:App.uuid()};
    const err=d.querySelector("#rdError");err.textContent="";
    d.setAttribute("aria-busy","true");send.disabled=true;field.readOnly=true;privateBox.disabled=tag.disabled=d.querySelector("header button").disabled=true;
    try{
      if(secret)await App.api.rpc("repair_private_add",{p_id:id,p_body:body,p_request:retry.key});
      else if(recipients().length)await App.api.rpc("repair_mention_add",{
        p_id:id,p_request:retry.key,p_body:body,p_recipients:recipients()
      },["repair_history"]);
      else await App.api.rpc("repair_update",{p_id:id,p:{note:body}},["repair_history"]);
      field.value="";retry=null;
      if(!secret&&await App.reload(["repairs"])===false)err.textContent="Отправлено. Обновите историю заказа";
      await read();
    }catch(e){err.textContent=field.value?e.message:"Отправлено. Обновите историю заказа"}
    finally{
      d.removeAttribute("aria-busy");field.readOnly=false;privateBox.disabled=tag.disabled=d.querySelector("header button").disabled=false;field.oninput();field.focus();
    }
  };
  field.focus();
};
})();
