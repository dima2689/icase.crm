/* iCase CRM v3 · сводка, касса, смены, продажи, возвраты (Supabase) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
/* широкий экран кассы: список товаров слева всегда открыт, чек справа */
const WIDE=matchMedia("(min-width:961px)");
App.posWide=()=>WIDE.matches;
WIDE.addEventListener("change",()=>{if(location.hash.replace("#","").split("/")[0]==="pos")App.render()});

/* ======================= СВОДКА ======================= */
function setupPoint(){
  const manage=App.can("settings"),existing=S.points.length>0;
  const description=!manage?"Попросите владельца назначить вам действующую точку в настройках сотрудников.":
    existing?"Проверьте в настройках, какие точки открыты и какие склады к ним привязаны.":
    "Для магазина и сервиса создадим отдельные склады. После настройки можно принять товар или оформить ремонт.";
  const next=existing?'data-act="settingsTab" data-id="points"':'data-act="pointForm" data-setup="first"';
  return `<section class="card pilot-setup"><h2>${manage&&!existing?"Создайте первую точку":"Нет доступной точки"}</h2>
    <p>${description}</p>
    ${manage&&ACT.pointForm?`<button class="btn pri" ${next}>${existing?"Точки и склады":"Создать точку"}</button>`:""}</section>`;
}
TITLES.dashboard="Сводка";
VIEWS.dashboard={
  actions:()=>"",
  render(){
    if(!App.point()&&App.can("settings"))return setupPoint();
    const now=new Date(),d0=new Date(now.toDateString()),m0=new Date(now.getFullYear(),now.getMonth(),1),tom=new Date(+d0+864e5);
    const ptF=App.can("allPoints")?null:(App.point()||{}).id;const t=App.periodStats(d0,tom,ptF),m=App.periodStats(m0,tom,ptF);const hasRep=App.wsAllowed("service")&&!!App.VIEWS.repairs;
    const act=hasRep?S.repairs.filter(r=>App.canViewRepair(r)&&App.ACTIVE.includes(r.status)):[];
    const ready=[],stored=[],late=act.filter(App.isLate),waitParts=act.filter(r=>r.status==="parts");
    for(const r of act)if(r.status==="ready")(App.isStored(r)?stored:ready).push(r);
    const readyCount=ready.length+stored.length;
    const low=S.products.filter(App.isLow),sh=App.openShift();
    const days=[];for(let i=13;i>=0;i--){const d=new Date(d0);d.setDate(d.getDate()-i);days.push(d)}
    const vals=days.map(d=>App.periodStats(d,new Date(+d+864e5),ptF).rev);
    const bd=S.customers.filter(c=>c.birthday&&!c.mergedInto&&c.birthday.slice(5)===now.toISOString().slice(5,10));
    const drafts=S.docs.filter(d=>d.status==="draft");
    const attention=waitParts.length||stored.length||drafts.length||bd.length;
    const reqs=App.can("staff")?S.staffreq.filter(r=>!App.byId("staff",r.id)):[];
    const showProfit=App.can("cost");
    return `
    ${reqs.length?`<div class="banner info">Новые сотрудники ждут назначения роли: ${reqs.length}. <a href="#settings" data-act="settingsTab" data-id="staff">Назначить</a></div>`:""}
    ${sh&&!App.sameDay(sh.openedAt,now)?`<div class="banner warn">Смена ${esc(sh.num)} открыта ${App.dtt(sh.openedAt)} и не закрыта. ${App.can("shift")?'<a class="btn sm" href="#pos">Перейти в кассу</a>':""}</div>`:""}
    <div class="tiles dash dash-hero">
      <div class="tile dash-revenue"><span>Выручка сегодня</span><b>${money(t.rev)}</b><small>${ptF?esc(App.pointName(ptF)):"Все точки"} · ${App.nw(t.count,"чек","чека","чеков")}${t.reps.length?" · "+App.nw(t.reps.length,"ремонт","ремонта","ремонтов"):""}</small></div>
      ${App.can("sale")?`<a class="tile click" href="#pos"><span>Касса</span><b>${sh?money(App.shiftTotals(sh).expectedCash):"Закрыта"}</b><small>${sh?"наличных в смене "+esc(sh.num):"Перейти к кассе"}</small></a>`:""}
    </div>
    ${App.control?.banner()||''}
    <div class="tiles dash dash-stats">
      <div class="tile"><span>Выручка за месяц</span><b>${money(m.rev)}</b><small>${showProfit?"прибыль "+money(m.profit):"средний чек "+money(m.avg)}</small></div>
      ${hasRep?`<button class="tile click" data-act="repFilter" data-id="active"><span>Ремонт в работе</span><b>${act.length}</b><small>${[readyCount?"готово "+readyCount:"",waitParts.length?"ждут запчасть "+waitParts.length:""].filter(Boolean).join(" · ")||"К заказам"}</small></button>
      <button class="tile click ${late.length?"alert":""}" data-act="repFilter" data-id="late"><span>Просроченные ремонты</span><b>${late.length}</b><small>${late.length?"срок ремонта истёк":"всё в срок"}</small></button>`:""}
      ${App.tasksDue?`<a class="tile click" href="#tasks"><span>Задачи на сегодня</span><b>${App.tasksDue()}</b><small>${S.waitlist.filter(w=>w.status==="ready").length?"звонков "+S.waitlist.filter(w=>w.status==="ready").length:"напоминания и звонки"}</small></a>`:""}
      ${App.apprTile?App.apprTile():""}<button class="tile click ${low.length?"warn":""}" data-act="lowStock"><span>Заканчиваются товары</span><b>${low.length}</b><small>ниже минимума</small></button>
    </div>
    <div class="grid ${vals.some(Boolean)&&(!hasRep||ready.length)?'g2':''}">
      ${vals.some(Boolean)?`<section class="card"><div class="card-h"><h2>Выручка за 14 дней</h2></div>${App.barChart(days,vals)}</section>`:""}
      ${ready.length?`<section class="card"><div class="card-h"><h2>Готовы к выдаче</h2><button class="btn sm" data-act="repFilter" data-id="ready">Все · ${readyCount}</button></div>
        <div class="list-mini">${ready.slice(0,5).map(App.repMini).join("")}</div>
      </section>`:''}
      ${hasRep?'':`<section class="card"><div class="card-h"><h2>Точки сегодня</h2></div><div class="list-mini">${App.myPoints().map(p=>{const s2=App.openShift(p.id);const r=App.periodStats(d0,tom,p.id);return `<div class="lrow"><span><b>${esc(p.name)}</b><small>${r.count} чеков${s2?" · наличных "+money(App.shiftTotals(s2).expectedCash):""}</small></span><span class="row-f"><b class="num">${money(r.rev)}</b><span class="pill ${s2?"ok":"mute"}">${s2?"смена открыта":"закрыта"}</span></span></div>`}).join("")||'<div class="empty sm">Точек нет. Добавьте их в настройках</div>'}</div></section>`}
    </div>
    ${S.sales.length||attention?`<div class="grid ${S.sales.length&&attention?'g2':''}">
      ${S.sales.length?`<section class="card"><div class="card-h"><h2>Последние продажи</h2><a class="btn sm" href="#sales">Все</a></div>
        <div class="list-mini">${App.sortDesc(S.sales).slice(0,6).map(App.saleMini).join("")}</div></section>`:''}
      ${attention?`<section class="card"><div class="card-h"><h2>Внимание</h2></div>
        <div class="list-mini">
          ${waitParts.map(r=>`<button data-act="openRepair" data-id="${esc(r.id)}"><span>${esc(r.num)}<small>${esc(r.device)}</small></span>${App.statusPill(r.status)}</button>`).join("")}
          ${stored.map(r=>`<button data-act="openRepair" data-id="${esc(r.id)}"><span>${esc(r.num)} не забирают<small>готов с ${App.dt(r.readyAt)}</small></span><span class="pill warn">хранение</span></button>`).join("")}
          ${drafts.map(d=>`<button data-act="openDoc" data-id="${esc(d.id)}"><span>${esc(App.DOCT[d.type].one)} ${esc(d.num)} ${({transfer:"не проведено",writeoff:"не проведено",inventory:"не проведена"}[d.type]||"не проведён")}<small>${App.dt(d.createdAt)}</small></span><span class="pill mute">черновик</span></button>`).join("")}
          ${bd.map(c=>`<button data-act="openClient" data-id="${esc(c.id)}"><span>День рождения: ${esc(c.name)}<small>${esc(c.phone)}</small></span><span class="pill ok">сегодня</span></button>`).join("")}
        </div></section>`:''}
    </div>`:''}`;
  }
};
App.saleMini = s=>{const c=App.cust(s.customerId);return `<button data-act="openSale" data-id="${esc(s.id)}"><span>${esc(s.num)} · ${esc((s.items||[]).map(i=>i.name).join(", "))}<small>${esc(c?c.name:"Без клиента")} · ${App.dtt(s.createdAt)}${s.status&&s.status!=="done"?" · возврат":""}</small></span><b class="num">${money(s.total)}</b></button>`};
App.barChart = function(days,vals){
  const W=560,H=180,pl=44,pb=22,pt=10,max=Math.max(1,...vals.map(v=>Math.abs(v)));
  const raw=max/4,p=Math.pow(10,Math.floor(Math.log10(raw))),n=raw/p,step=(n<=1?1:n<=2?2:n<=5?5:10)*p,top=Math.ceil(max/step)*step;
  const bw=(W-pl-8)/days.length;let g="";
  for(let v=0;v<=top;v+=step){const y=pt+(H-pt-pb)*(1-v/top);g+=`<line x1="${pl}" x2="${W}" y1="${y}" y2="${y}" class="gl"/><text x="${pl-6}" y="${y+4}" text-anchor="end">${v>=1000?Math.round(v/1000)+"к":v}</text>`}
  days.forEach((d,i)=>{const v=Math.max(0,vals[i]),h=(H-pt-pb)*(v/top),x=pl+i*bw+3,y=H-pb-h,last=i===days.length-1;
    g+=`<rect x="${x}" y="${y}" width="${bw-6}" height="${h}" rx="4" class="${last?"bar-last":"bar"}"><title>${d.toLocaleDateString("ru-RU")}: ${money(vals[i])}</title></rect>`;
    if((days.length-1-i)%2===0)g+=`<text x="${x+(bw-6)/2}" y="${H-6}" text-anchor="middle">${d.getDate()}</text>`});
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Выручка по дням">${g}</svg>`;
};
ACT.lowStock=()=>{Object.assign(App.ui.sf,{avail:"low",cat:""});location.hash="stock";App.render()};

/* ======================= КАССА ======================= */
const P=App.pos;
const {posAdd,posCatalogWarranty,posCents,posMoney,percentDiscount,posTotals,POS_WAREHOUSE_ERROR}=App.posCart;
App.pointWhOpts=()=>{const p=App.point();const ws=App.whs().filter(w=>p&&w.pointId===p.id);return (ws.length?ws:App.whs()).map(w=>[w.id,w.name])};
const POS_WAREHOUSE_CHANGED="Точка или склад изменились. Откройте оплату заново";
const posWh=App.posWarehouse;
function canOperatePos(){
  if(App.posOperationsReady?.()!==false)return true;
  App.toast("Данные кассы ещё не готовы. Дождитесь загрузки или повторите запрос.");
  return false;
}
App.canOperatePos=canOperatePos;
/* выручка точки за сегодня: продажи минус возвраты, по способам оплаты */
App.posToday=pid=>{const now=new Date(),r={cash:0,non:0,n:0,ret:0,debt:0};
  S.sales.filter(x=>x.pointId===pid&&App.sameDay(x.createdAt,now)).forEach(x=>{r.n++;(x.payments||[]).forEach(p=>{if(p.method==="cash")r.cash+=posCents(p.amount);else if(p.method==="debt")r.debt+=posCents(p.amount);else r.non+=posCents(p.amount)})});
  S.returns.filter(x=>App.sameDay(x.createdAt,now)&&((App.byId("sales",x.saleId)||{}).pointId===pid)).forEach(x=>{r.ret+=posCents(x.amount);if(x.method==="cash")r.cash-=posCents(x.amount);else r.non-=posCents(x.amount)});
  r.total=r.cash+r.non;for(const k of ["total","cash","non","ret","debt"])r[k]/=100;return r};
const posHistoryReady=()=>App.posSalesReady?.()!==false;
const posHistoryNotice=()=>App.restoredPos?"История доступна после подключения":App.posHistoryPending?.()?"Загружаем историю продаж…":"История продаж недоступна. Повторите запрос.";
/* проверки чека перед оплатой: цена, trade-in */
function checkStock(){
  const {issues}=App.posCart.cartStock();
  if(!issues.size)return true;
  const [k,message]=issues.entries().next().value;
  const paid=$('#externalPaid')?.checked?posPayment(posTotals().totalCents).payments
    .filter(p=>needsConfirmation([p])).reduce((a,p)=>a+posCents(p.amount),0):0;
  if(!$("#scrim").hidden)App.closeModal();
  ACT.posStep('cart');
  const line=$(`.clist [data-act=tEdit][data-id="${k}"]`);
  line?.focus({preventScroll:true});line?.scrollIntoView({block:'nearest'});
  if(paid){
    App.openModal(App.head('Сверьте безналичную оплату')+`<section id="posPaidConflict" role="alert">
      <p>${esc(P.cart[k].name)}: ${esc(message)}</p>
      <p>В кассе отмечена оплата <strong class="num">${posMoney(paid/100)}</strong>. Продажа не проведена.</p>
      <p>Не принимайте деньги повторно. Проверьте операцию на терминале или в банке и согласуйте разницу с управляющим.</p>
      <div class="acts"><button class="btn pri" data-act="close">Вернуться к чеку</button></div></section>`);
    return false;
  }
  App.toast(P.cart[k].name+': '+message);
  return false;
}
function posCheck(){
  const z=P.cart.find(i=>!(num(i.price)>0));if(z)return App.can("price")?"Укажите цену «"+z.name+"» в чеке":"У «"+z.name+"» не указана цена — попросите управляющего поставить цену";
  if(P.phone&&!App.validPhone(P.phone))return "Укажите телефон покупателя из 10 цифр";
  const invalid=P.cart.find(i=>!Number.isInteger(i.qty)||i.qty<1||!App.isAmount(num(i.price))||!App.isAmount(num(i.disc))||posCents(i.disc)>posCents(i.price)*i.qty);
  if(invalid)return "Проверьте количество и скидку «"+invalid.name+"»";
  const ti=num(P.tiAmt),dev=String(P.tiDev||"").trim(),code=String(P.tiImei||"").trim();
  if(ti<0)return "Зачёт trade-in не может быть меньше нуля";
  if(dev&&!(ti>0))return "Укажите сумму зачёта trade-in";
  if((ti>0||code)&&!dev)return "Укажите устройство, принятое в trade-in";
  if(code){const e=/^\d+$/.test(code)?(code.length!==15?"IMEI trade-in — 15 цифр":App.luhnOk&&!App.luhnOk(code)?"IMEI trade-in с ошибкой: не сходится контрольная цифра":""):(/^[A-Za-z0-9]{8,14}$/.test(code)?"":"Серийный номер trade-in: 8–14 латинских букв и цифр");if(e)return e}
  if(!App.isAmount(ti)||!App.isAmount(num(P.discSum))||!App.isAmount(num(P.discPct))||num(P.discPct)>100)return "Проверьте скидку и сумму зачёта";
  const t=posTotals(),sub=(posCents(t.sub)-posCents(t.disc))/100;
  if(t.disc>t.sub)return "Скидка больше суммы чека";
  if(ti>sub)return "Зачёт trade-in ("+money(ti)+") больше суммы покупки ("+money(sub)+"). Уменьшите зачёт или оформите устройство через «Выкуп»";
  return ""}

/* отложенные чеки: хранятся в этом браузере, по точке */
const parkKey=()=>"icase_parked_"+((App.point()||{}).id||"");
const allParked=()=>{try{const list=JSON.parse(localStorage.getItem(parkKey())||"[]");return Array.isArray(list)?list:[]}catch(e){return []}};
const parked=()=>App.restoredPos?allParked().filter(x=>x.by===App.me.id):allParked();
const parkSave=l=>{
  if(App.restoredPos)l=l.concat(allParked().filter(x=>x.by!==App.me.id));
  try{localStorage.setItem(parkKey(),JSON.stringify(l));return true}catch(e){App.toast("Не удалось сохранить отложенный чек в браузере");return false}};
const draftFields=["cart","phone","name","discPct","discSum","tiDev","tiAmt","tiImei","manualPct","comment"];
function parkSnapshot(){
  const at=Date.now();
  const state=Object.fromEntries(draftFields.map(key=>[key,P[key]]));
  return {id:App.uid("park"),at,by:App.me.id,name:P.name,phone:P.phone,total:posTotals().total,state};
}
// A local draft may contain customer data. Only log the receipt reference and totals.
function draftEvent(action,draft,lost=0){
  const lines=draft.state?.cart?.length||0;
  App.cashierEvent(action,`${lost?'До восстановления: ':''}${money(draft.total)} · строк: ${lines}${lost?' · пропущено: '+lost:''} · ${draft.id}`);
}
function parkedHtml(){
  const l=parked(),notice=App.ui.posParkNotice;
  if(!l.length&&notice?.scope!==parkKey())return "";
  return `<div class="pos-drafts">
    ${notice?.scope===parkKey()?`<p class="pos-draft-note" role="status">${esc(notice.text)}</p>`:""}
    ${l.length?`<h3>Отложенные чеки <span>${l.length}</span></h3><ul aria-label="Отложенные чеки">${l.map(x=>`<li>
      <button type="button" class="pos-draft-restore" data-act="posAskResume" data-id="${esc(x.id)}">
        <span><b>${esc(x.name||x.phone||"Без клиента")}</b><small>Вернуть · ${App.tm?App.tm(x.at):new Date(x.at).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"})}</small></span><strong>${money(x.total)}</strong>
      </button>
      <button type="button" class="btn ghost danger pos-draft-delete" data-act="posAskParkDel" data-id="${esc(x.id)}" aria-label="Удалить отложенный чек">${App.ico("x","sm")}</button>
    </li>`).join("")}</ul>`:""}
  </div>`;
}
App.posParkedCount=()=>parked().length;
App.posDraftsHtml=parkedHtml;
ACT.posPark=()=>{
  if(!P.cart.length)return;
  if(inFlightSale||(App.point()&&pendingSale(App.point()))){
    App.toast("Сначала проверьте последнюю продажу");return false;
  }
  const draft=parkSnapshot();
  if(!parkSave([draft,...parked()]))return false;
  draftEvent('чек отложен',draft);
  ACT.posClear();App.toast("Чек отложен. Его можно вернуть в разделе «Чек»");
  requestAnimationFrame(()=>{if(App.ui.view==="pos")$("#posQ")?.focus({preventScroll:true})});
  return true;
};
ACT.posAskResume=id=>{
  if(!parked().some(x=>x.id===id))return;
  if(!P.cart.length){if(ACT.posResume(id)&&$("#modal .pos-drafts"))App.closeModal();return}
  const scope=parkKey();
  App.openModal(App.head("Вернуть отложенный чек?")+`<p>Текущий чек останется в списке отложенных.</p>
    <div class="acts"><button type="button" class="btn" id="posResumeCancel" data-act="close">Отмена</button>
    <button type="button" class="btn pri" data-act="posConfirmResume" data-id="${esc(id)}" data-scope="${esc(scope)}">Вернуть чек</button></div>`);
  $("#posResumeCancel")?.focus();
};
ACT.posConfirmResume=(id,button)=>{
  if(button?.dataset.scope!==parkKey()){App.closeModal();return App.toast("Точка изменилась. Выберите чек заново")}
  if(ACT.posResume(id))App.closeModal();
};
ACT.posResume=id=>{
  const l=parked(),x=l.find(y=>y.id===id);
  if(!x||!Array.isArray(x.state?.cart))return false;
  const rest=l.filter(y=>y.id!==id),current=P.cart.length?parkSnapshot():null;
  if(current)rest.unshift(current);
  const st={comment:'',...x.state};let lost=0;
  st.cart=st.cart.filter(i=>{
    const p=i.productId&&App.byId("products",i.productId);
    if((i.unitId&&App.posCart.unitIssue(i,posWh()))||(i.productId&&(!p||p.archived))){lost++;return false}
    return true;
  });
  if(!parkSave(rest))return false;
  Object.assign(P,st);App.ui.posCustQ="";
  if(current)draftEvent('чек отложен',current);
  draftEvent('возвращён в кассу отложенный чек',x,lost);
  const message=lost?"Чек восстановлен частично: отсутствующих позиций — "+lost+". Проверьте сумму.":"";
  App.ui.posParkNotice=message?{scope:parkKey(),text:message}:null;
  App.ui.posStep="cart";
  App.schedule();App.toast(message||"Чек возвращён в кассу");
  requestAnimationFrame(()=>{if(App.ui.view==="pos")$("#pos-panel-cart")?.focus({preventScroll:true})});
  return true;
};
ACT.posAskParkDel=id=>{
  if(!parked().some(x=>x.id===id))return;
  const scope=parkKey();
  App.openModal(App.head("Удалить отложенный чек?")+`<p>Текущий чек не изменится.</p>
    <div class="acts"><button type="button" class="btn" id="posDeleteCancel" data-act="close">Отмена</button>
    <button type="button" class="btn danger" data-act="posConfirmParkDel" data-id="${esc(id)}" data-scope="${esc(scope)}">Удалить чек</button></div>`);
  $("#posDeleteCancel")?.focus();
};
ACT.posConfirmParkDel=(id,button)=>{
  if(button?.dataset.scope!==parkKey()){App.closeModal();return App.toast("Точка изменилась. Выберите чек заново")}
  const list=parked(),draft=list.find(y=>y.id===id);
  if(!draft){App.closeModal();return App.toast('Чек уже не в списке отложенных')}
  if(!parkSave(list.filter(y=>y.id!==id)))return;
  draftEvent('удалён отложенный чек',draft);
  App.closeModal();App.schedule();
  requestAnimationFrame(()=>{if(App.ui.view==="pos")($("#pos-panel-cart [data-act=posAskResume]")||$("#pos-panel-cart"))?.focus({preventScroll:true})});
};
/* В основном приложении хоткеи обслуживает tinykeys (js/utils/hotkeys.js); локальный слушатель оставлен для изолированных стендов */
document.addEventListener("keydown",e=>{
  if(App.hotkeys?.active)return;
  if(App.ui.view!=="pos"||!["F2","F4","F8","F9"].includes(e.key)||!$("#scrim").hidden||document.querySelector(".camscrim"))return;
  if(e.key!=="F2"&&App.posOperationsReady?.()===false)return;
  e.preventDefault();
  if(e.key==="F2"){
    if($('.till.mp'))return ACT.mpTab('search');
    const q=$("#posQ");
    if(q&&!q.getClientRects().length)ACT.posStep("catalog");
    $("#posQ")?.focus();
  }
  if(e.key==="F4")ACT.posPark();
  if(e.key==="F8")ACT.posPay("cash");
  if(e.key==="F9")ACT.posPay("noncash");
});


/* подсказка клиента по имени или телефону */
function custMatches(q){
  if(App.fuzzySearch?.searchCustomers)return App.fuzzySearch.searchCustomers(S.customers,q,{limit:6});
  q=String(q||"").trim().toLowerCase();const d=q.replace(/\D/g,"");if(q.length<2&&d.length<3)return [];
  return S.customers.filter(c=>!c.mergedInto&&((d.length>=3&&App.phoneKey(c.phone).includes(d))||(q.length>=2&&/[a-zа-яё]/i.test(q)&&String(c.name||"").toLowerCase().includes(q)))).slice(0,6);
}
function custPhoneQuery(){
  const d=String(P.phone||"").replace(/\D/g,"");
  return d.length>=3&&!App.findCustomerByPhone(P.phone)?d.slice(-10):"";
}
function custBox(){
  const keepPhonePick=document.activeElement?.id==="posPhone"&&$("#posCustPick")?.hidden===false;
  const q=App.ui.posCustQ||(keepPhonePick?custPhoneQuery():""),m=custMatches(q);
  return `<div class="pick custpick" id="posCustPick" ${m.length?"":"hidden"}>${m.map(c=>`<button type="button" data-act="posCustPick" data-id="${esc(c.id)}"><span><b>${esc(c.name)}</b><small> · ${esc(c.phone?App.fmtPhone(c.phone):"без телефона")}${num(c.discount)?" · скидка "+num(c.discount)+"%":""}</small></span></button>`).join("")}</div>`;
}
ACT.posCustPick=id=>{App.ui.posCustQ="";const c=App.cust(id);if(!c)return;P.phone=c.phone||"";P.name=c.name||"";if(!P.manualPct)P.discPct=num(c.discount);const b=document.getElementById("posCustPick");if(b)b.hidden=true;App.schedule()};

const posScanIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H4v4m12-4h4v4M4 17v4h4m12-4v4h-4M7 9v6m4-6v6m3-6v6m3-6v6"/></svg>';

/* Только просмотр цены из кассового каталога, без изменения чека. */
ACT.posQuote=()=>{
  App.openModal(App.head("Узнать цену")+`<p class="muted">Цена продажи без скидок. Наличие только в выбранной точке.</p>
    <div class="pos-quote-search"><label for="posQuoteQ">Модель, артикул или IMEI</label>
      <input type="search" id="posQuoteQ" maxlength="100" autocomplete="off" placeholder="iPhone 18 Pro 256 Glacier"></div>
    <div id="posQuoteResults" class="pos-quote-results" role="status" aria-live="polite"></div>`);
  const input=$("#posQuoteQ"),out=$("#posQuoteResults");
  const message=s=>{out.innerHTML=`<p class="muted">${esc(s)}</p>`};
  const draw=()=>{
    if(!input.isConnected)return;
    const wh=posWh(),query=input.value.trim(),key=query.toLowerCase();
    if(!wh)return message("У этой точки не настроен склад кассы.");
    if(navigator.onLine===false||App.posStartup==="core"||App.posStartup==="search"||App.posCatalogueReady?.()===false)
      return message("Каталог не подтверждён. Дождитесь загрузки или обновите данные.");
    if(query.length<2)return message("Введите модель, артикул или точный IMEI.");
    const matches=S.units.filter(u=>[u.imei,u.imei2,u.serialNo].some(x=>x&&String(x).toLowerCase()===key));
    if(matches.length>1)return message("Найдено несколько экземпляров с этим кодом. Уточните IMEI.");
    const unit=matches[0],product=unit&&App.byId("products",unit.productId);
    const codes=unit?[]:S.products.filter(p=>App.retailProduct(p)&&[p.barcode,p.sku,p.serial].some(x=>x&&String(x).toLowerCase()===key));
    const found=unit?(App.retailProduct(product)?[product]:[]):codes.length?codes.slice(0,9):App.searchProducts(query,{limit:9,accept:App.retailProduct});
    if(!found.length)return message("Не найдено. Уточните модель, память, цвет или тип SIM. Цену под заказ не обещайте.");
    const rows=found.slice(0,8).map(p=>{
      const balance=App.stockBalance(p,wh),qty=balance.free;
      const serialized=Boolean(unit||p.trackSerial);
      const localUnits=serialized?App.grpOf(S.units,'productId',p.id).filter(u=>u.whId===wh&&u.status==='in_stock'&&!App.localPos?.held(u.id)):[];
      const eligibleUnit=!unit||localUnits.includes(unit);
      const prices=serialized?(unit?[unit]:localUnits).map(u=>App.unitPrice?.(u,p)):[num(p.price)];
      let note="",price=null;
      if(p.approval==="pending_create")note="Позиция ещё не подтверждена";
      else if(!eligibleUnit)note=unit.whId!==wh?"Экземпляр не на складе этой точки":"Экземпляр недоступен к продаже";
      else if(serialized&&balance.unmatched)note="Остаток по экземплярам требует сверки";
      else if(qty<=0)note=localUnits.length?"Складской остаток требует сверки":"Нет в наличии в этой точке";
      else if(serialized&&localUnits.length!==qty)note="Остаток по экземплярам требует сверки";
      else if(!prices.length||prices.some(x=>!Number.isFinite(x)||x<=0))note="Цена продажи не задана";
      else if(new Set(prices).size!==1)note="Цены различаются. Введите IMEI экземпляра";
      else {price=prices[0];note=unit?"Этот экземпляр в наличии":`В наличии: ${qty} шт.`;}
      return `<li><div><strong>${esc(p.name)}</strong><small>${esc([p.sku&&"Арт. "+p.sku,note].filter(Boolean).join(" · "))}</small></div>${price!==null?`<b>${money(price)}</b>`:""}</li>`;
    });
    out.innerHTML=`<ul aria-label="Цены в этой точке">${rows.join("")}</ul>${found.length>8?'<p class="muted">Уточните поиск, чтобы увидеть нужную комплектацию.</p>':""}`;
  };
  App.modalRefresh=draw;
  input.addEventListener("input",draw);
  draw();
};
TITLES.pos="Касса";
// Pending payments are tracked by request ID, never as new drafts.
const pendingKey=point=>"icase_pending_sale:"+App.me.id+":"+point.id;
let inFlightSale=null,unconfirmedCart=null,missingSale=null;
// An absent result can precede a slow original POST. Reuse its ID on retry.
function retryId(key){
  try{
    const value=localStorage.getItem(key);
    return value?.startsWith("retry:")?value.slice(6):null;
  }catch{return null}
}
function markRetry(key,id){
  try{
    if(localStorage.getItem(key)!==id)return false;
    localStorage.setItem(key,"retry:"+id);
    if(unconfirmedCart?.id===id)unconfirmedCart=null;
    return true;
  }catch{return false}
}
function pendingSale(point){
  const key=pendingKey(point);
  if(unconfirmedCart?.key===key)return unconfirmedCart.id;
  try{const id=localStorage.getItem(key);return id?.startsWith("retry:")?id.slice(6):id}catch{return null}
}
function forgetRequest(key,id){
  try{const saved=localStorage.getItem(key);if(saved===id||saved==="retry:"+id)localStorage.removeItem(key)}catch{}
  if(unconfirmedCart?.id===id)unconfirmedCart=null;
}
function checkSaleView(id){
  return `<section class="card pilot-setup" role="status"><h2>Проверьте последнюю продажу</h2>
    <p>Ответ от сервера не получен. Не принимайте деньги повторно. Проверка не создаёт новую продажу.</p>
    <small>Код операции <code>${esc(id)}</code></small>
    <button class="btn pri" data-act="posCheckSale">Проверить продажу</button>
    ${missingSale===id?`<p>Запись пока не найдена. Сверьте историю кассы и факт оплаты. Если деньги получены или есть сомнения, обратитесь к управляющему.</p>
    <button class="btn" data-act="posResolveSale" data-id="${esc(id)}">Сверено, деньги не получены — закрыть попытку</button>`:""}</section>`;
}
ACT.posCheckSale=(_,btn)=>checkOnlineSale(btn);
ACT.posResolveSale=(id,btn)=>checkOnlineSale(btn,id);
async function checkOnlineSale(btn,resolveId){
  const point=App.point(),id=point&&pendingSale(point);
  if(!id)return App.render();
  if(inFlightSale||btn.disabled||!App.can("sale"))return;
  if(App.localPos?.offline()||App.restoredPos)return App.toast("Для проверки продажи подключитесь к сети");
  const key=pendingKey(point);
  btn.disabled=true;
  try{
    if(resolveId && (resolveId!==id||missingSale!==id))return;
    const sale=resolveId
      ?await App.api.rpc("pos_resolve_sale",{p_request:id,p_point:point.id})
      :await App.api.rpc("pos_register_result",{p_request:id});
    if(point.id!==App.point()?.id||key!==pendingKey(point)||pendingSale(point)!==id)return;
    if(sale===null&&!resolveId){
      missingSale=id;
      App.render();
      return;
    }
    if(sale!=="closed"&&!App.posDocumentId(sale))throw new Error("Unexpected sale result");
    if(unconfirmedCart?.id===id&&unconfirmedCart.receipt===JSON.stringify(P))ACT.posClear();
    forgetRequest(key,id);
    missingSale=null;
    App.render();
    if(sale==="closed"){
      await reloadAfterCommit(["shifts","sales","cashops","products","units"],"Попытка закрыта");
      return App.toast("Попытка закрыта. Продажа не проведена");
    }
    App.toast("Продажа подтверждена");
    const ok=await reloadAfterCommit(["sales","products","cashops","units","debts","bonusops","deals"],"Продажа подтверждена");
    if(ok&&App.byId("sales",sale)&&App.ui.view==="pos"&&$("#scrim").hidden)ACT.openSale(sale);
  }catch{App.toast("Статус неизвестен. Повторите проверку после подключения")}
  finally{btn.disabled=false}
};
// One-use tab snapshot. A duplicated/new tab must never inherit an active sale.
const reloadKey="icase_reload_draft";
let reloadDraft=null,renderedScope="";
// Keep only an opaque tab identifier in window.name across offline reloads.
// Never claim a named window belonging to another application.
const tabPrefix=reloadKey+":";
const tabKey=()=>window.name.startsWith(tabPrefix)?window.name:"";
async function tabStorage(key,snapshot){
  const db=await App.posCache.database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("register","readwrite",{durability:"strict"});
    const store=tx.objectStore("register");
    const result=snapshot?store.put(snapshot,key):store.get(key);
    if(!snapshot)store.delete(key);
    if(snapshot){
      const cursor=store.openCursor(window.IDBKeyRange.bound(tabPrefix,tabPrefix+"~"));
      cursor.onsuccess=()=>{
        const row=cursor.result;
        if(!row)return;
        if(!freshDraft(row.value?.at))row.delete();
        row.continue();
      };
    }
    tx.oncomplete=()=>resolve(result.result);
    tx.onabort=()=>reject(tx.error);
  });
}
function discardTab(){
  const key=tabKey();
  if(!key)return;
  window.name="";
  void tabStorage(key).catch(()=>{});
}
function tabDraft(snapshot){
  if(!snapshot)return discardTab();
  if(window.name&&!tabKey())return;
  if(!window.name)window.name=tabPrefix+crypto.randomUUID();
  void tabStorage(tabKey(),snapshot).catch(()=>App.toast("Резервная копия чека недоступна"));
}
function saveDraft(snapshot){
  const {state}=snapshot;
  // Do not race tab teardown with a second write of the same checkout.
  const stored=sessionStorage.getItem(reloadKey);
  if(stored){
    let previous;
    try{previous=JSON.parse(stored)}catch{}
    if(previous?.scope===snapshot.scope&&freshDraft(previous.at)&&
       JSON.stringify(previous.state)===JSON.stringify(state))return;
  }
  const anonymous=App.restoredPos&&!state.phone&&!state.name&&!state.comment&&!state.tiDev&&!state.tiImei&&!state.tiAmt&&
    state.cart.every(i=>i.productId&&!i.unitId&&!i.serial&&!i.cost);
  tabDraft(anonymous?snapshot:null);
  sessionStorage.setItem(reloadKey,JSON.stringify(snapshot));
}
const reloading=performance.getEntriesByType("navigation")[0]?.type==="reload";
try{
  const raw=sessionStorage.getItem(reloadKey);
  sessionStorage.removeItem(reloadKey);
  if(reloading&&raw)reloadDraft=JSON.parse(raw);
}catch{/* Explicit parking still reports storage errors. */}
if(tabKey()){
  const key=tabKey();
  window.name="";
  const backup=tabStorage(key).catch(()=>null);
  if(reloading)App.restoreTabDraft=async()=>{
    const draft=await backup;
    if(draft&&(!reloadDraft||draft.at>reloadDraft.at))reloadDraft=draft;
    App.restoreTabDraft=null;
  };
}
function draftScope(){
  const point=App.point(),shift=App.openShift(),wh=posWh(point);
  return App.me?.id&&point?.id&&shift?.id&&wh&&App.can("sale")
    ?JSON.stringify([App.me.id,App.me.role,point.id,wh,shift.id]):"";
}
function freshDraft(at){
  const age=Date.now()-at;
  return Number.isFinite(at)&&age>=0&&age<12*3600000;
}
function recoverDraft(){
  if(App.posOperationsReady?.()===false)return;
  renderedScope=draftScope();
  if(!renderedScope||!reloadDraft)return;
  const {scope,state,at}=reloadDraft;
  reloadDraft=null;
  if(scope!==renderedScope||P.cart.length||pendingSale(App.point())||
     !freshDraft(at)||!Array.isArray(state?.cart)||
     !state.cart.length||!state.cart.every(i=>i&&Number.isInteger(i.qty)&&i.qty>0&&Number.isFinite(i.price)))return;
  for(const field of draftFields)if(Object.hasOwn(state,field))P[field]=state[field];
  App.ui.posParkNotice={scope:parkKey(),text:"Чек восстановлен. Проверьте позиции и сумму перед оплатой."};
  App.ui.posStep="cart";
}
function forgetDraft(){
  discardTab();
  try{sessionStorage.removeItem(reloadKey)}catch{}
}
function checkpointDraft(event={}){
  // Replace atomically. Never expose a delete/write gap to the reloading tab.
  if(event.persisted||App.sessionOperator===null)return forgetDraft();
  // A second reload can interrupt startup before a shift is available.
  // Carry only the original snapshot, with its original timestamp and scope.
  if(reloadDraft&&!renderedScope&&!P.cart.length&&freshDraft(reloadDraft.at)){
    try{saveDraft(reloadDraft)}
    catch{App.toast("Не удалось сохранить чек перед обновлением")}
    return;
  }
  if(!P.cart.length||!renderedScope||renderedScope!==draftScope()||
     inFlightSale||pendingSale(App.point())||$("#modal")?.hasAttribute("aria-busy"))return forgetDraft();
  try{
    const {state,at}=parkSnapshot();
    saveDraft({scope:renderedScope,state,at});
  }catch{forgetDraft();App.toast("Не удалось сохранить чек перед обновлением")}
}
// Start before teardown. Some offline reloads miss the final pagehide write.
window.addEventListener("beforeunload",checkpointDraft);
window.addEventListener("pagehide",checkpointDraft);
VIEWS.pos={
  ownSearch:true,
  actions(){const p=App.point();return p&&!pendingSale(p)?App.till.actions():""},
  render(){
    recoverDraft();
    const point=App.point(),sh=App.openShift(),wh=posWh(point),t=posTotals(),c=App.findCustomerByPhone(P.phone);
    const st=App.settings();
    if(!point)return setupPoint();
    const pending=pendingSale(point);
    if(pending&&!inFlightSale)return checkSaleView(pending);
    const sortProd=(a,b)=>App.catName(a).localeCompare(App.catName(b))||App.coll(a.name,b.name);
    const activeProds=S.products.filter(App.retailProduct);
    const unitsByProduct=new Map();
    for(const u of S.units){
      if(u.status!=="in_stock"||App.localPos?.held(u.id))continue;
      if(!unitsByProduct.has(u.productId))unitsByProduct.set(u.productId,new Map());
      const byWarehouse=unitsByProduct.get(u.productId);
      if(!byWarehouse.has(u.whId))byWarehouse.set(u.whId,[]);
      byWarehouse.get(u.whId).push(u);
    }
    const stockUnits=(p,w)=>p.trackSerial?(unitsByProduct.get(p.id)?.get(w)||[]):[];
    const allCatalog=activeProds.slice().sort(sortProd);
    const activeServices=(S.services||[]).filter(saleService);

    const nPos=P.cart.reduce((a,i)=>a+num(i.qty),0);
    const parkedCount=parked().length;
    const cartByPid=Object.create(null);
    P.cart.forEach(i=>{if(i.productId)cartByPid[i.productId]=(cartByPid[i.productId]||0)+num(i.qty)});

    // Карточка клиента и программа лояльности
    const initials=c?String(c.name||"К").trim().split(/\s+/).slice(0,2).map(w=>w[0]||"").join("").toUpperCase()||"К":"";
    const custSalesCnt=c&&posHistoryReady()?S.sales.filter(s=>s.customerId===c.id).length:0;
    const custBonus=c&&App.bonusOn&&App.bonusOn()?App.bonusBal(c.id):0;
    const readyPreorders=c?S.preorders.filter(o=>o.customerId===c.id&&o.status==="arrived"&&(!o.pointId||o.pointId===point.id)):[];

    const clientPanel=`<div class="posclient">
          <div class="pos-customer-search">${App.posSearchIcon}${App.inp("posCustQ",App.ui.posCustQ||"","search","Имя или телефон",'aria-label="Поиск клиента по имени или телефону" autocomplete="off" data-nodirty')}${custBox()}</div>
          <div class="pos-phone-row">
            ${App.inp("posPhone",P.phone,"tel","Телефон (+7…)",'data-pos="phone" aria-label="Телефон клиента" autocomplete="off"')}
            ${(P.phone||P.name)?`<button type="button" class="btn sm ghost pos-cust-clear" data-act="posCustClear" aria-label="Отвязать клиента от чека" title="Очистить клиента">${App.ico("x","sm")}</button>`:""}
          </div>
          ${c?`<div class="pos-client-card ${c.blacklisted?"is-bad":""}">
            <div class="pcc-top">
              <span class="pcc-ava" aria-hidden="true">${esc(initials)}</span>
              <div class="pcc-info">
                <b>${esc(c.name)}</b>
                <small>${[c.phone&&App.fmtPhone(c.phone),posHistoryReady()?(custSalesCnt?App.nw(custSalesCnt,"покупка","покупки","покупок"):"новый"):""].filter(Boolean).map(esc).join(" · ")}</small>
              </div>
            </div>
            <div class="pcc-badges">
              ${c.blacklisted?`<span class="pill bad">Чёрный список${c.blackReason?": "+esc(c.blackReason):""}</span>`:""}
              ${num(c.discount)?`<span class="pill ok">Скидка клиента ${num(c.discount)}%</span>`:""}
              ${App.bonusOn&&App.bonusOn()?`<span class="pill info num">Бонусы: ${custBonus}</span>`:""}
              <button type="button" class="btn sm pcc-open" data-act="openClient" ${ACT.openClient?"":'disabled title="Карточка ещё загружается"'} data-id="${esc(c.id)}">Карточка клиента</button>
            </div>
            ${readyPreorders.length?`<div class="pcc-alerts">
              ${readyPreorders.map(o=>`<button type="button" class="chip warn" data-act="pzOpen" data-id="${esc(o.id)}">Приехал предзаказ ${esc(o.num)}</button>`).join("")}
            </div>`:""}
          </div>`
          :`<details class="pos-client-more" id="posClientMore" ${P.name?"open":""}><summary>Добавить имя нового клиента <span aria-hidden="true">+</span></summary>
            ${App.fld("posName","Имя",App.inp("posName",P.name,"text","Как обращаться",'data-pos="name" autocomplete="off"'))}
          </details>
          ${App.phoneKey(P.phone).length===10?'<div class="hint ok">Новый клиент автоматически сохранится при продаже</div>':""}`}
        </div>`;

    const trade=`              <div class="pos-ti-box">
                <span class="pos-ti-title">Зачёт устройства Trade-In</span>
                <div class="fld full">
                  <label for="posTiI">Trade-in: IMEI или серийный номер</label>
                  <div class="row-f nowrap scan-entry">
                    ${App.inp("posTiI",P.tiImei,"text","15 цифр IMEI или S/N",'data-pos="tiImei" autocomplete="off" class="mono"')}
                    <button type="button" class="btn scanbtn" data-act="camScan" data-id="posTiI" aria-label="Сканировать IMEI trade-in" title="Сканировать IMEI">${posScanIcon}</button>
                  </div>
                </div>
                <div class="pos-two-cols">
                  ${App.fld("posTi","Устройство",App.inp("posTi",P.tiDev,"text","iPhone 14 128…",'data-pos="tiDev"'))}
                  ${App.fld("posTiA","Зачёт, ₽",App.inp("posTiA",P.tiAmt||"","money","0",'data-pos="tiAmt" min="0"'))}
                </div>
              </div>`;
    return (App.localPos?.notice()||"")+App.till.render({
      point,sh,st,wh,nPos,t,clientPanel,trade,parkedCount,cartByPid,allCatalog,activeServices,stockUnits,
      totals:posTotals,pct:percentDiscount,warranty:posCatalogWarranty,drafts:parkedHtml,
      issues:wh?App.posCart.cartStock(wh).issues:new Map(),
      history:posHistoryReady(),notice:posHistoryNotice(),
      parkNotice:App.ui.posParkNotice?.scope===parkKey()?App.ui.posParkNotice.text:""
    });
  },
  after(){
    if(!$("#posQ"))return;
    if($(".till"))App.till.after();
    const mainSearch=$("#posQ");
    App.bindPosSearch((product,unit)=>posAdd(product.id,unit),{
      matches(raw){
        if(App.fuzzySearch?.searchServices)return App.fuzzySearch.searchServices(S.services||[],raw,{limit:12,accept:saleService});
        const text=raw.trim().toLowerCase();
        if(!text||/^\d+$/.test(text))return [];
        const words=text.split(/\s+/),hits=[];
        for(const s of S.services||[]){
          if(!saleService(s))continue;
          const name=s.name.toLowerCase();
          if(words.every(w=>name.includes(w)))hits.push(s);
          if(hits.length===12)break;
        }
        return hits;
      },
      pick(id){App.ui.posSearch="";ACT.posQuickService(id)}
    });
    if(App.workflowPilot?.()&&mainSearch){
      const lookup=raw=>{
        const code=raw.trim().toUpperCase();
        if(!code||App.findByCode(code)||App.findUnit?.(code))return null;
        const here=App.point()?.id;
        const jobs=[[S.preorders.filter(o=>o.pointId===here),"pzOpen"]];
        if(App.navAllowed("orders","crm"))jobs.push([S.siteorders,"openSO"],[S.siteinquiries||[],"openSI"]);
        for(const [list,action] of jobs){
          const record=list.find(x=>String(x.num||"").toUpperCase()===code);
          if(record)return {action,id:record.id,label:record.num};
        }
        const digits=code.replace(/[^0-9]/g,"");
        const customer=/^[+0-9() -]+$/.test(code)&&/^(?:[78]\d{10}|\d{10})$/.test(digits)&&App.findCustomerByPhone(code);
        if(customer)return {action:"posCustPick",id:customer.id,label:customer.name+" · "+App.fmtPhone(customer.phone)};
        return null;
      };
      const box=$("#posPick");
      mainSearch.addEventListener("input",()=>{
        const hit=lookup(mainSearch.value);
        if(hit){box.innerHTML=`<button type="button" data-work-hit>${esc(hit.label)}</button>`;box.hidden=false}
      });
      const choose=hit=>{
        App.ui.posSearch=mainSearch.value="";mainSearch.dispatchEvent(new Event("input"));box.hidden=true;
        if(hit.action==="posCustPick")App.ui.posStep="pay";
        ACT[hit.action](hit.id);
      };
      mainSearch.addEventListener("keydown",e=>{
        if(e.key!=="Enter")return;
        const hit=lookup(mainSearch.value);
        if(hit){e.preventDefault();e.stopImmediatePropagation();choose(hit)}
      },true);
      box.addEventListener("click",e=>{if(e.target.closest("[data-work-hit]")){const hit=lookup(mainSearch.value);if(hit)choose(hit)}});
    }
    const customerSearch=$("#posCustQ"),custPick=$("#posCustPick"),phoneInput=$("#posPhone");
    if(customerSearch&&custPick){
      const renderCustList=qVal=>{
        const m=custMatches(qVal);
        custPick.innerHTML=m.map(c=>`<button type="button" data-act="posCustPick" data-id="${esc(c.id)}"><span><b>${esc(c.name)}</b><small> · ${esc(c.phone?App.fmtPhone(c.phone):"без телефона")}${num(c.discount)?" · скидка "+num(c.discount)+"%":""}</small></span></button>`).join("");
        custPick.hidden=!m.length;
      };
      const drawCust=()=>{
        App.ui.posCustQ=customerSearch.value;
        renderCustList(App.ui.posCustQ);
      };
      customerSearch.addEventListener("input",drawCust);
      customerSearch.addEventListener("focus",()=>{if(customerSearch.value.trim())drawCust()});
      if(phoneInput){
        phoneInput.addEventListener("input",()=>{
          const d=String(phoneInput.value||"").replace(/\D/g,"");
          if(d.length>=3&&!App.findCustomerByPhone(phoneInput.value))renderCustList(d.slice(-10));
          else custPick.hidden=true;
        });
        phoneInput.addEventListener("keydown",e=>{
          if(e.key==="Escape"&&!custPick.hidden){e.preventDefault();e.stopPropagation();custPick.hidden=true}
        });
      }
      custPick.addEventListener("pointerdown",()=>{custPick._picking=true;setTimeout(()=>{custPick._picking=false},400)});
      custPick.addEventListener("mousedown",e=>{if(e.target.closest("button"))e.preventDefault()});
      const clientBox=customerSearch.closest(".posclient")||customerSearch.closest(".pos-customer-search");
      clientBox.addEventListener("focusout",e=>{
        if(custPick._picking)return;
        if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget)){
          App.ui.posCustQ="";
          customerSearch.value="";
          custPick.hidden=true;
        }
      });
      customerSearch.addEventListener("keydown",e=>{
        if(e.key==="Escape"&&!custPick.hidden){e.preventDefault();e.stopPropagation();App.ui.posCustQ="";customerSearch.value="";custPick.hidden=true}
        if(e.key==="Enter"){const first=$("#posCustPick:not([hidden]) button");if(first){e.preventDefault();first.click()}}
      });
    }
    document.querySelectorAll("[data-pos]").forEach(el=>el.addEventListener("input",()=>{const f=el.dataset.pos;
      const previous=f==="phone"?App.findCustomerByPhone(P.phone):null;
      P[f]=["discPct","discSum","tiAmt"].includes(f)?num(el.value):el.value;
      if(f==="phone"){
        const c=App.findCustomerByPhone(P.phone);
        if(previous&&previous!==c){
          P.name="";
          if(!P.manualPct&&num(P.discPct)===num(previous.discount))P.discPct=0;
        }
        if(c){if(!P.name)P.name=c.name;if(!P.manualPct)P.discPct=num(c.discount)}
      }
      if(f==="discPct")P.manualPct=true;
      if(f==="whId"){P.cart=P.cart.filter(i=>{const p=App.byId("products",i.productId);if(i.unitId){const u=App.byId("units",i.unitId);return u&&u.status==="in_stock"&&u.whId===el.value}return p&&App.qtyIn(p,el.value)>=num(i.qty)});}
      App.schedule()}));
  }
};

ACT.posCustClear=()=>{
  const oldC=App.findCustomerByPhone(P.phone);
  P.phone="";P.name="";App.ui.posCustQ="";
  if(oldC&&!P.manualPct&&num(P.discPct)===num(oldC.discount))P.discPct=0;
  App.schedule();
};
/* Быстрое переключение склада кассы прямо с экрана кассы (для владельца/управляющего) */
ACT.posWhDlg=()=>{
  if(!App.can("settings"))return;
  const pt=App.point();if(!pt)return;
  const whs=App.whs().filter(w=>w.pointId===pt.id&&App.saleWh(w.id));
  App.openModal(App.head("Склад кассы · "+esc(pt.name))+`
    <p class="muted">Выберите склад, с которого касса показывает наличие и списывает продажи этой точки.</p>
    <div class="whlist">${whs.map(w=>{
      const available=S.products.filter(p=>!p.archived).map(p=>App.freeQty(p,w.id)).filter(Boolean);
      const cnt=available.length,pcs=available.reduce((s,n)=>s+n,0);
      const cur=pt.cashWh===w.id&&w.pointId===pt.id;
      return `<div class="whr"><div class="whr-main" style="cursor:default"><b>${esc(w.name)} ${cur?'<span class="pill ok">текущий</span>':""}</b><small>${w.pointId?`Точка: ${esc(App.pointName(w.pointId))}`:"Общий склад"} · ${cnt} поз. (${pcs} шт.)</small></div>
        <button type="button" class="btn sm ${cur?"":"pri"}" data-act="posWhSet" data-id="${esc(w.id)}" ${cur?"disabled":""}>${cur?"Выбран":"Выбрать"}</button></div>`;
    }).join("")||'<div class="empty">Нет активных складов</div>'}</div>
    <div class="acts"><button type="button" class="btn" data-act="close">Закрыть</button></div>`);
};
ACT.posWhSet=async(whId,btn)=>{
  if(!App.can("settings")||btn?.disabled)return;
  const pt=App.point(),w=App.byId("warehouses",whId);if(!pt||!w)return;
  btn.disabled=true;
  try{
    if(w.pointId!==pt.id||!App.saleWh(w.id))return App.toast("Выберите склад магазина этой точки");
    await App.api.update("points",pt.id,{cash_wh:w.id});
    await App.reload(["points","warehouses","products"]);
    App.ui.posScope="here";
    App.closeModal();
    App.toast("Склад кассы: "+w.name);
  }catch(e){btn.disabled=false;App.toast(e.message)}
};

/* Быстрое перемещение с другого склада или оприходование товара прямо в чек */
App.openPosStockHelper=(p,wh)=>{
  const canMove=App.can("stock");
  const canRcv=App.can("receive");
  const otherWhs=App.whs().filter(w=>App.saleWh(w.id)&&w.id!==wh&&App.freeQty(p,w.id)>0);
  if((!canMove&&!canRcv)||p.trackSerial){
    const o=App.whereElse(p,wh);
    return App.toast("Нет на складе «"+App.whName(wh)+"»"+(o?". Есть: "+o+" — сделайте перемещение":""));
  }
  const mode=canMove&&otherWhs.length?"transfer":"in";
  App.openModal(App.head("Нет на складе кассы")+`
    <p style="margin:0"><b>${esc(p.name)}</b> отсутствует на складе «${esc(App.whName(wh))}».</p>
    <div class="form" style="margin-top:10px">
      ${canMove&&otherWhs.length?App.fld("psfFrom","Переместить со склада",App.sel("psfFrom",otherWhs.map(w=>[w.id,`${w.name} (свободно: ${App.freeQty(p,w.id)} шт.)`]),otherWhs[0].id),"full"):""}
      ${App.fld("psfQty","Количество для кассы, шт.",App.inp("psfQty","1","number","1",'min="1"'))}
      ${App.fld("psfPrice","Цена продажи, ₽",App.inp("psfPrice",num(p.price)||"","money","0",App.can("price")?"":"disabled"))}
    </div>
    <p class="muted" style="margin:8px 0 0">${mode==="transfer"?"Создастся и проведётся документ перемещения на склад кассы, после чего товар сразу добавится в чек.":"Создастся и проведётся быстрый приход на склад кассы, после чего товар сразу добавится в чек."}</p>
    <div class="acts">
      <button type="button" class="btn" data-act="close">Отмена</button>
      ${App.can("settings")&&otherWhs.length?`<button type="button" class="btn" data-act="posWhSet" data-id="${esc(otherWhs[0].id)}">Сделать «${esc(otherWhs[0].name)}» складом кассы</button>`:""}
      <button type="button" class="btn pri" data-act="posStockFixOk" data-id="${esc(p.id)}|${mode}">${mode==="transfer"?"Переместить и в чек":"Оприходовать и в чек"}</button>
    </div>`);
};
ACT.posStockFixOk=async(arg,btn)=>{
  if(btn?.disabled)return;
  const [pid,mode]=String(arg).split("|");
  const p=App.byId("products",pid),wh=posWh();
  if(!p||!wh)return App.toast(POS_WAREHOUSE_ERROR);
  if(p.trackSerial||!(mode==="transfer"?App.can("stock"):mode==="in"&&App.can("receive")))return App.toast("Операция недоступна");
  const qty=$("#psfQty").valueAsNumber,price=App.can("price")?num(App.val("psfPrice")):num(p.price);
  if(App.can("price")&&!validTender($("#psfPrice")))return App.toast("Проверьте цену продажи");
  if(!Number.isSafeInteger(qty)||qty<1)return App.toast("Укажите целое количество от 1");
  if(!App.isAmount(price)||price<=0)return App.toast("Укажите цену продажи до копейки");
  btn.disabled=true;
  try{
    const fromWh=mode==="transfer"?App.val("psfFrom"):null;
    if(mode==="transfer"){
      if(fromWh===wh||!App.whs().some(w=>w.id===fromWh&&App.saleWh(w.id)))throw new Error("Выберите склад-источник");
      if(qty>App.freeQty(p,fromWh))throw new Error("На выбранном складе свободно только "+App.freeQty(p,fromWh)+" шт.");
    }
    if(App.can("price")&&price!==num(p.price))await App.api.update("products",p.id,{price});
    await App.api.doc(
      {type:mode,wh_from:fromWh,wh_to:wh,reason:mode==="transfer"?"Быстрое перемещение на кассу":"Быстрый приход с кассы",note:"Из экрана кассы"},
      [{product_id:p.id,qty,cost:num(p.cost),new_units:[],unit_ids:[],found_codes:[]}],
      true
    );
    await App.reload(["products","docs","movements"]);
    App.ui.posScope="here";
    App.closeModal();
    posAdd(p.id);
    App.toast((mode==="transfer"?"Перемещено":"Оприходовано")+" и добавлено в чек");
  }catch(e){btn.disabled=false;App.toast(e.message)}
};

/* Быстрый журнал чеков точки и возврат прямо из интерфейса кассы */
function saleRowActions(s,compact=false){
  const canRet=App.can("ret")&&(s.items||[]).some(i=>num(i.qty)-App.returnedQty(s.id,i.productId,i.line)>0);
  const quick=[
    ["printReceipt",s.id+"|80","printer","Печать чека 80 мм","Печать"],
    canRet&&["returnDlg",s.id,"undo","Оформить возврат","Возврат"]
  ];
  return App.rowActions(s.num,compact?[]:[["openSale",s.id,"eye","Открыть чек","Чек"],...quick],[
    ["printReceipt",s.id+"|a4","receipt","Товарный чек A4"],
    ["printWarranty",s.id,"file","Гарантийный талон"],
    ["pdfWarranty",s.id,"file","Гарантийный талон PDF"],
    ["saleReceipt",s.id,"copy","Текст чека"],
    ...(compact?quick:[])
  ]);
}
ACT.posSalesDlg=()=>{
  if(!posHistoryReady())return App.toast(posHistoryNotice());
  const pt=App.point();
  const mobileHistory=!!$('.till.mp');
  const draw=(qText="")=>{
    const q=qText.trim().toLowerCase();
    const amount=q.replace(/\s/g,"").replace(",",".").replace(/₽$/,"");
    const matchAmount=/^\d+(?:\.\d{1,2})?$/.test(amount);
    const list=App.sortDesc(S.sales.filter(s=>(!pt||s.pointId===pt.id)&&(!q||matchAmount&&posCents(s.total)===posCents(amount)||[s.num,(App.cust(s.customerId)||{}).name,(App.cust(s.customerId)||{}).phone,(s.items||[]).map(i=>i.name+" "+i.serial).join(" ")].join(" ").toLowerCase().includes(q)))).slice(0,40);
    let group=null;
    const rows=list.map(s=>{
      const shift=s.shiftId&&App.byId("shifts",s.shiftId);
      const heading=shift&&group!==s.shiftId?`<tr><th colspan="4">Смена ${esc(shift.num)} · ${App.dtt(shift.openedAt)}</th></tr>`:"";
      group=s.shiftId;
      const c=App.cust(s.customerId);
      if(mobileHistory){
        const status=s.status==='returned'?'Возврат':s.status==='partial'?'Частичный возврат':'Продажа';
        return (heading?`<div class="mp-shift">Смена №${esc(shift.num)} · ${App.dtt(shift.openedAt)}</div>`:'')+
          `<button data-act="openSale" data-id="${esc(s.id)}"><span>${status} №${esc(s.num)}<small>${App.dtt(s.createdAt)}${c?' · '+esc(c.name):''}</small></span>
            <span><b>${posMoney(s.total)}</b><small>${esc((s.payments||[]).map(x=>App.payLabel(x.method)).join(' + '))}</small></span></button>`;
      }
      const stBadge=s.status==="returned"?'<span class="pill bad">возврат</span>':s.status==="partial"?'<span class="pill warn">част. возврат</span>':'<span class="pill ok">проведён</span>';
      return heading+`<tr>
        <td><b>${esc(s.num)}</b> ${stBadge}<span class="sub">${App.dtt(s.createdAt)}</span></td>
        <td><span class="clamp2">${esc((s.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", ")||"—")}</span>${c?`<span class="sub">${esc(c.name)} · ${esc(c.phone)}</span>`:""}</td>
        <td class="n"><b>${money(s.total)}</b><span class="sub">${esc(App.paysText(s.payments))}</span></td>
        <td class="n row-ops">${saleRowActions(s)}</td>
      </tr>`;
    }).join("");
    if(mobileHistory){
      if(!$('#mpHistory')){
        App.openModal(App.head('История / Возврат')+`<input id="posSalesQ" type="search" aria-label="Поиск по чекам" placeholder="№, товар, сумма, клиент" autocomplete="off"><div id="mpHistory"></div>`);
        $('#posSalesQ').oninput=e=>draw(e.target.value);
      }
      $('#mpHistory').innerHTML=rows||`<p class="empty">${q?'Чеки не найдены':'Чеков по этой точке пока нет'}</p>`;
      return;
    }
    const tableRows=rows||'<tr><td colspan="4" class="empty">Чеков по этой точке пока нет</td></tr>';
    const bodyHtml=App.head("Чеки и возврат"+(pt?" · "+esc(pt.name):""))+`
      <div class="row-f"><input id="posSalesQ" type="search" aria-label="Поиск по чекам" value="${esc(qText)}" placeholder="№, товар, сумма, клиент" autocomplete="off" style="flex:1"></div>
      <div class="tbl-wrap"><table><thead><tr><th>Чек</th><th>Товары и клиент</th><th class="n">Сумма</th><th class="n">Действия</th></tr></thead><tbody>${tableRows}</tbody></table></div>
      <div class="acts"><button type="button" class="btn" data-act="close">Закрыть</button></div>`;
    if(!$("#scrim").hidden&&$("#posSalesQ")){
      const table=$("#modal table");table.tBodies[0].innerHTML=tableRows;
      delete table.dataset.st;App.stackTables($("#modal"));
    }
    else{
      App.openModal(bodyHtml,{wide:true});
      $("#posSalesQ")?.addEventListener("input",e=>draw(e.target.value));
    }
  };
  draw("");
};

ACT.posAdd=id=>posAdd(id);

ACT.posPickL=id=>posAdd(id);
/* произвольная позиция: услуга или товар, которого нет в справочнике (без списания со склада) */
const PC={kind:"service"},PC_FALLBACK_SVC=[{name:"Наклейка защитного стекла",price:500},{name:"Наклейка гидрогелевой плёнки",price:1000},{name:"Перенос данных",price:1500},{name:"Настройка устройства",price:1000}];
ACT.posCustom=()=>{
  const cost=App.can("cost"),svcList=()=>(S.services&&S.services.length?S.services.filter(s=>s.active!==false):PC_FALLBACK_SVC);
  if((!S.services||!S.services.length)&&App.reload)App.reload(["services"]).then(()=>{const el=document.getElementById("pcName");if(el&&document.activeElement===el)el.dispatchEvent(new Event("focus"))}).catch(()=>{});
  App.openModal(App.head("Вне каталога")+`
    <div class="chips pc-kind">${[["goods","Товар"],["service","Услуга"]].map(([id,label])=>`<button class="chip ${PC.kind===id?"on":""}" data-act="pcKind" data-id="${id}" aria-pressed="${PC.kind===id}">${label}</button>`).join("")}</div>
    <div class="form pc-fields">
      ${App.fld("pcName","Название",App.inp("pcName","","text",PC.kind==="service"?"Наклейка плёнки":"Чехол без штрихкода",'autocomplete="off"'),"full")}
      ${App.fld("pcPrice","Цена за ед., ₽",App.inp("pcPrice","","money","0"))}${App.fld("pcQty","Количество",App.inp("pcQty","1","number","1",'min="1"'))}
      <details id="pcExtra"><summary>Гарантия${PC.kind==="goods"?", серийный номер":""}${cost?", себестоимость":""}</summary>
        ${App.fld("pcWar","Гарантия, мес.",App.inp("pcWar","","number","0",'min="0" max="60"'))}
        ${PC.kind==="goods"?App.fld("pcSn","Серийный номер",App.inp("pcSn","","text","",'autocomplete="off"'),"full"):""}
        ${cost?App.fld("pcCost","Себестоимость, ₽",App.inp("pcCost","","money","0")):""}
      </details>
    </div>
    <p class="muted pc-note">Позиция попадёт в чек и выручку без списания со склада.</p>
    <div class="acts"><button class="btn pri" data-act="pcAdd">Добавить в чек <span id="pcSum" aria-live="polite"></span></button></div>`);
  const nm=document.getElementById("pcName");
  if(App.comboPicker)App.comboPicker("pcName",()=>(PC.kind==="service"?svcList():S.products.filter(App.retailProduct).slice(0,60)).map(x=>({value:x.name,label:x.name,sub:money(x.price),price:x.price})),{onPick:it=>{const pr=document.getElementById("pcPrice");if(pr&&it&&it.price!=null)pr.value=num(it.price)||""}});
  nm.addEventListener("input",()=>{const x=PC.kind==="service"&&svcList().find(x=>x.name===nm.value);const pr=document.getElementById("pcPrice");if(x&&pr&&!pr.value)pr.value=x.price});
  $(".pc-fields").addEventListener("input",()=>{
    const q=num(App.val("pcQty")),price=num(App.val("pcPrice"));
    $("#pcSum").textContent=Number.isInteger(q)&&q>0&&validTender($("#pcPrice"))&&price>0?posMoney(posCents(price)*q/100):"";
  });
};
ACT.pcKind=k=>{
  if(k===PC.kind)return;
  const expanded=$("#pcExtra").open,fields=["pcName","pcPrice","pcQty","pcCost","pcWar"].map(id=>[id,App.val(id)]);
  PC.kind=k;ACT.posCustom();
  for(const [id,value] of fields){const el=document.getElementById(id);if(el)el.value=value}
  $("#pcExtra").open=expanded;
  $("#pcPrice").dispatchEvent(new Event("input",{bubbles:true}));
};
ACT.pcAdd=()=>{
  if(!canOperatePos())return;
  const name=App.val("pcName"),price=num(App.val("pcPrice")),qty=num(App.val("pcQty"));
  if(!Number.isInteger(qty)||qty<1)return App.toast("Укажите целое количество больше нуля");
  if(!validTender($("#pcPrice")))return App.toast("Проверьте цену");
  if($("#pcCost")&&!validTender($("#pcCost"))){$("#pcExtra").open=true;return App.toast("Проверьте себестоимость")}
  if(!name)return App.toast("Укажите название");
  if(price<=0)return App.toast("Укажите цену больше нуля");
  const warranty=num(App.val("pcWar"));
  if(!$("#pcWar").validity.valid||!Number.isInteger(warranty)){$("#pcExtra").open=true;return App.toast("Укажите гарантию от 0 до 60 месяцев")}
  P.cart.push({line:App.uid("ln"),productId:null,kind:PC.kind,name,qty,price:posCents(price)/100,cost:App.can("cost")?posCents(App.val("pcCost"))/100:0,disc:0,serial:App.val("pcSn").toUpperCase(),warranty});
  App.closeModal();App.schedule();
};
// Only explicit edits, never the reset after checkout or parking. No customer data.
App.cashierEvent=(action,details)=>{
  const point=App.point(),shift=App.openShift();
  const ref=[point?.name,shift?.num].filter(Boolean).join(' · ');
  if(App.me.id&&App.can('sale')&&navigator.onLine!==false&&!App.restoredPos)
    App.api?.audit?.('Касса: '+action,ref,details,shift?.id);
};
const lineInfo=i=>`${i.name} × ${i.qty} (${posMoney((posCents(i.price)*i.qty-posCents(i.disc))/100)})`;
ACT.posDel=k=>{const i=P.cart[+k];if(!i)return;
  App.cashierEvent('удалена позиция',lineInfo(i)+' · чек до удаления '+posMoney(posTotals().total));
  P.cart.splice(+k,1);App.schedule()};
ACT.posQty=v=>{
  if(!canOperatePos())return;
  const [k,d]=v.split("|"),i=P.cart[+k];if(!i)return;
  const wh=i.productId?posWh():null;
  if(i.productId&&!wh)return App.toast(POS_WAREHOUSE_ERROR);
  let q=num(i.qty)+ +d;if(q<1)return ACT.posDel(k);
  if(i.productId){
    const max=App.posCart.cartStock(wh).limits.get(+k)||0;
    if(q>max){App.toast("На складе только "+max);if(max<1)return;q=max}
  }
  if(i.unitId&&q!==1)return App.toast("Добавьте другой экземпляр");
  if(posCents(i.disc)>posCents(i.price)*q)return App.toast("Сначала уменьшите скидку позиции");
  i.qty=q;App.schedule();
};
ACT.posClear=()=>{forgetDraft();App.till?.reset();App.ui.posStep="catalog";App.ui.posCustQ="";App.ui.posParkNotice=null;Object.assign(P,{cart:[],phone:"",name:"",discPct:0,discSum:0,tiDev:"",tiAmt:0,tiImei:"",manualPct:false});App.schedule()};
ACT.posAskClear=()=>{
  if(!P.cart.length)return;
  App.openModal(App.head("Очистить чек?")+`
    <p>Позиции, данные покупателя и скидки будут удалены из текущего чека.</p>
    <div class="acts"><button class="btn" id="posKeepDraft" data-act="close">Оставить чек</button><button class="btn danger" data-act="posClearConfirmed">Очистить</button></div>`);
  $("#posKeepDraft")?.focus();
};
ACT.posClearConfirmed=()=>{
  if(P.cart.length)App.cashierEvent('очищен неоплаченный чек',posMoney(posTotals().total)+' · '+P.cart.map(lineInfo).join('; '));
  App.closeModal();
  ACT.posClear();
  requestAnimationFrame(()=>{
    if(App.ui.view!=="pos")return;
    $("#main").scrollTop=0;
    $("#posQ")?.focus();
  });
};
function saleService(s){return s&&s.active!==false&&num(s.price)>0&&String(s.name||"").trim()}
ACT.posQuickService=id=>{
  if(!canOperatePos())return;
  const svc=App.byId("services",id);
  if(!saleService(svc))return App.toast("Услуга недоступна");
  const ex=P.cart.find(i=>!i.productId&&i.kind==="service"&&i.name===svc.name&&num(i.price)===num(svc.price)&&!num(i.disc));
  if(ex)ex.qty=num(ex.qty)+1;
  else P.cart.push({line:App.uid("ln"),productId:null,kind:"service",name:svc.name,qty:1,price:App.kopeks(svc.price)/100,cost:0,disc:0,warranty:0});
  App.schedule();
};
ACT.posStep=(key,trigger)=>{
  if(!["catalog","cart","pay"].includes(key)||App.ui.view!=="pos")return;
  App.ui.posStep=key;
  App.render();
  $("#main").scrollTop=0;
  if(trigger)$("#pos-panel-"+key)?.focus({preventScroll:true});
};

ACT.saleFor=id=>{
  if(!App.can("sale")||!canOperatePos())return;
  if(inFlightSale||(App.point()&&pendingSale(App.point())))return App.toast("Сначала проверьте последнюю продажу");
  if(!App.cust(id))return App.toast("Клиент не найден");
  ACT.posCustPick(id);
  App.ui.posStep=P.cart.length?"cart":"catalog";
  App.closeModal();
  return App.changeWorkspace("pos","pos");
};

const PAYK=()=>Object.keys(App.PAY).concat($("#pay_debt")?["debt"]:[]);
function validTender(el){
  const raw=el.value.trim();
  if(!el.validity.valid||!raw)return el.validity.valid;
  return App.amountCents(raw)<=1e10;
}
function posPayment(totalCents){
  const methods=PAYK(),amount=m=>posCents(App.val("pay_"+m));
  const payments=methods.map(method=>({method,amount:amount(method)/100})).filter(p=>p.amount);
  const bonus=num(App.val("pay_bonus")),paid=methods.reduce((a,m)=>a+amount(m),0);
  const left=totalCents-posCents(bonus)-paid,cash=amount("cash"),got=posCents(App.val("payGot"));
  const received=App.val("payGot")!==""&&validTender($("#payGot"));
  let error="";
  if([...methods.map(m=>$("#pay_"+m)),$("#pay_bonus")].some(el=>el&&!validTender(el))||!Number.isInteger(bonus))error="Проверьте суммы оплаты и бонусов";
  else if(left!==0)error=paid||bonus?(left>0?"Осталось распределить":"Распределено лишнее"):"Выберите способ оплаты";
  else if(cash&&!App.openShift())error="Для оплаты наличными откройте смену";
  else if(cash&&!validTender($("#payGot")))error="Проверьте сумму полученных наличных";
  else if(cash&&!received)error="Укажите полученные наличные";
  else if(cash&&cash>got)error="Недостаточно полученных наличных";
  return {payments,bonus,left,cash,got,received,error};
}
function localRestriction(payments,bonus){
  if(!App.localPos?.available())return "Хранилище недоступно. Нужна связь с сервером";
  if(!App.openShift())return "Без сети нужна открытая смена";
  if(bonus||P.tiDev||P.tiImei||num(P.tiAmt)||!payments.length||payments.some(p=>!["cash","card","sbp"].includes(p.method)))
    return "Без сети доступны наличные, карта и СБП без бонусов и trade-in";
  if((P.phone||P.name)&&!App.findCustomerByPhone(P.phone))return "Для нового клиента нужна сеть. Можно оформить без клиента";
  return "";
}
const externalTender=p=>["card","sbp","transfer"].includes(p.method)&&p.amount>0;
const needsConfirmation=payments=>payments.some(externalTender);
function offlinePaymentError(payments,bonus){
  const limitation=localRestriction(payments,bonus);
  if(limitation&&App.localPos?.offline())return limitation;
  if(needsConfirmation(payments)&&!$("#externalPaid")?.checked)
    return "Подтвердите поступление безналичной оплаты";
  return "";
}
ACT.posPay=mode=>{
  if(!canOperatePos()||inFlightSale)return;
  if(App.point()&&pendingSale(App.point())){App.closeModal();App.render();return}
  if(!App.can("sale"))return App.toast("Нет права проводить продажи");
  if(!P.cart.length)return;
  const point=App.point(),wh=posWh(point);
  if(!wh)return App.toast(POS_WAREHOUSE_ERROR);
  if(!checkStock())return;
  {const bad=posCheck();if(bad)return App.toast(bad)}
  const sh=App.openShift();if(!sh&&App.settings().requireShift)return App.toast("Сначала откройте смену");
  const t=posTotals();
  for(const i of P.cart){const p=App.byId("products",i.productId);if(p&&num(i.price)-num(i.disc)/Math.max(1,num(i.qty))<num(i.unitId?i.cost:p.cost)&&!App.can("belowCost"))return App.toast("«"+i.name+"» дешевле закупки: продать так может только управляющий")}
  const c=App.findCustomerByPhone(P.phone);
  const bal=c&&App.bonusOn&&App.bonusOn()?App.bonusBal(c.id):0;
  const limit=App.kopeks(App.settings().loyalty?.max_pay_pct??100);
  const bmax=bal?Math.min(bal,Math.floor(App.kopeks(t.total)*limit/1000000)):0;
  const phone=!!$('.till.mp');
  App.openModal(App.head('Оплата',c&&!P.name&&!P.phone?`<span class="pill ok">${esc(c.name)}</span>`:"")+`
    <div id="posPayment">
    <div id="localPayment" class="fbox" hidden><span id="localMode">Без сети · чек останется на устройстве до отправки.</span>
      <label id="externalLabel" hidden><input type="checkbox" id="externalPaid"><span><strong id="externalAmounts"></strong>Вижу подтверждение оплаты на терминале или в банке</span></label>
    </div>
    ${bmax>0?`<div class="fbox bonusbox"><div class="fld"><label for="pay_bonus">Списать бонусы клиента <small class="muted">доступно ${bal}, можно списать до ${bmax}</small></label><div class="row-f">${App.inp("pay_bonus","","number","0",'min="0" max="'+bmax+'"')}<button type="button" class="btn sm" data-act="payBonusMax">Максимум (−${bmax} ₽)</button></div></div></div>`:""}
    ${c&&c.blacklisted?`<div class="banner err">Клиент в чёрном списке: ${esc(c.blackReason||"без причины")}</div>`:""}
    <div class="sale-extras"><button type="button" data-act="tSection" data-id="customer">${App.till.icon("person")} ${esc(P.name||P.phone||"Покупатель")}</button><button type="button" data-act="tDiscount">${App.ico("tag")} Скидка</button></div><div class="mp-due">${phone?"Итого:":"К оплате"} ${posMoney(t.total)}</div>
    <div class="paym">${phone?'<button type="button" id="mpExact" aria-pressed="false">Без сдачи</button>':''}${Object.entries(App.PAY).map(([m,l])=>`${phone&&m==="card"?'<small class="sale-noncash">Картой и онлайн</small>':""}<button type="button" class="paybtn" data-act="payOne" data-id="${m}" aria-pressed="false">${phone&&m==='cash'?'Другая сумма':phone&&m==='card'?'Картой':l}</button>`).join("")}</div>
    <p class="muted" id="paySbpHint" hidden>Подтвердите поступление оплаты по СБП в терминале или приложении банка.</p>
    <div class="paycash" id="payCash" hidden>
      <div class="fld"><label for="payGot">Получено наличными от клиента, ₽</label>${App.inp("payGot","","money","например "+Math.ceil(Math.max(1000,t.total)/1000)*1000)}
        <div class="qk" id="payNotes"></div>
      </div>
      <div class="fld"><label>Сдача клиенту</label><b id="payChange" class="big-n num">—</b></div>
    </div>
    <details class="paysplit" id="paySplit" ${mode==="split"?"open":""}><summary>Смешанная оплата${App.phoneKey(P.phone).length===10?" или в долг":""}</summary>
    <div class="paygrid">${Object.entries(App.PAY).map(([m,l])=>`<div class="fld"><label for="pay_${m}">${l}</label><div class="row-f">${App.inp("pay_"+m,"","money","0")}<button type="button" class="btn sm" data-act="payAll" data-id="${m}">Всё</button></div></div>`).join("")}</div>
    ${App.phoneKey(P.phone).length===10?`<div class="paydebt"><div class="fld"><label for="pay_debt">В долг</label><div class="row-f">${App.inp("pay_debt","","money","0")}<button type="button" class="btn sm" data-act="payAll" data-id="debt">Всё</button></div></div>
      <div id="payDueField" hidden>${App.fld("payDue","Вернуть до",App.inp("payDue","","date"))}</div></div>`:`<p class="muted paydebt-hint">Для продажи в долг укажите телефон покупателя в чеке.</p>`}</details>
    <p id="payFailure" class="warn" role="alert" hidden></p>
    <div class="total pos-modal-total" role="status"><span id="payLeftL"></span><b id="payLeft" class="num"></b></div>
    <div class="acts"><button type="button" class="btn" data-act="close">Отмена</button><button type="button" class="btn pri" data-act="posConfirm" id="payOk" data-shift="${esc(sh?.id||"")}" data-point="${esc(point.id)}" data-warehouse="${esc(wh)}" data-total="${t.totalCents}" disabled>Провести продажу</button></div></div>`);
  const form=$("#posPayment");
  if(phone){
    const confirm=$("#externalLabel");
    const split=$("#paySplit");
    const placeConfirmation=()=>{
      if(split.open)split.after(confirm);
      else $("#paySbpHint").after(confirm);
    };
    placeConfirmation();
    split.addEventListener("toggle",placeConfirmation);
    confirm.classList.add("pay-confirm");
  }
  form.receipt=JSON.stringify(P);
  form.reviewedCustomer=c?.id||null;
  form.request=App.uuid();
  let exact=false,autoCash=null;
  const bon=()=>Math.max(0,Math.min(bmax,num(App.val("pay_bonus"))));
  const upd=event=>{
    const received=$("#payGot");
    if(event?.target===received)autoCash=null;
    if(autoCash!==null&&autoCash!==posCents($("#pay_cash").value)){
      received.value="";
      autoCash=null;
    }
    const payment=posPayment(t.totalCents),{cash,got}=payment;
    if($("#payDueField"))$("#payDueField").hidden=!payment.payments.some(p=>p.method==="debt");
    $("#payLeft").textContent=payment.left&&(payment.payments.length||payment.bonus)?posMoney(Math.abs(payment.left)/100):"";
    $("#payLeft").className="num "+(payment.error?"bad":"ok");
    $("#payLeftL").textContent=payment.error||"Оплата распределена";
    for(const button of form.querySelectorAll('#paySplit [data-act=payAll]')){
      const other=payment.payments.some(p=>p.method!==button.dataset.id);
      const useRest=other&&payment.left>0;
      button.textContent=useRest?"Остаток":"Всё";
      button.dataset.rest=useRest?"1":"";
    }
    const exactButton=form.querySelector("#mpExact");
    if(exact&&(cash!==got||cash<=0||payment.payments.length!==1||payment.error))exact=false;
    exactButton?.setAttribute("aria-pressed",String(exact));
    form.classList.toggle("awaiting-tender",phone&&t.totalCents>0&&!payment.payments.length&&!payment.bonus&&!$("#payOk").pendingRequest);
    form.querySelectorAll(".paybtn").forEach(b=>{
      const v=num(App.val("pay_"+b.dataset.id));
      const selected=v>0&&!exact;
      b.classList.toggle("on",selected);
      b.setAttribute("aria-pressed",String(selected));
      b.querySelector("small")?.remove();
      if(v>0&&posCents(v)<t.totalCents-posCents(bon()))b.insertAdjacentHTML("beforeend",`<small>${posMoney(v)}</small>`);
    });
    $("#paySbpHint").hidden=!payment.payments.some(p=>p.method==="sbp");
    $("#payCash").hidden=cash<=0||exact;
    if(cash>0){
      const notes=[...new Set([cash,...[100,500,1000,5000].map(n=>Math.ceil(cash/(n*100))*n*100)])];
      const nb=$("#payNotes");
      if(nb.dataset.k!==String(cash)){
        nb.dataset.k=cash;
        nb.innerHTML=notes.map(v=>`<button type="button" class="chip" data-act="payGotQ" data-id="${v/100}">${v===cash?"Без сдачи":posMoney(v/100)}</button>`).join("");
      }
    }
    const short=cash>got&&payment.received;
    $("#payChange").textContent=payment.received?(short?"не хватает "+posMoney((cash-got)/100):posMoney((got-cash)/100)):"—";
    $("#payChange").className="big-n num "+(short?"badc":payment.received?"okc":"");
    const ok=$("#payOk");
    if($("#modal").hasAttribute("aria-busy"))return;
    const local=App.localPos?.offline(),external=$("#externalPaid");
    const confirm=needsConfirmation(payment.payments);
    $("#localPayment").hidden=!local&&(phone||!confirm);
    const needsNetwork=local&&(form.onlineOnly||ok.pendingRequest);
    $("#localMode").hidden=!local;
    $("#localMode").textContent=needsNetwork?"Для проверки и повтора нужна связь. Не принимайте оплату повторно.":"Без сети · чек останется на устройстве до отправки.";
    $("#externalLabel").hidden=!confirm;
    const key=JSON.stringify([confirm,payment.payments]);
    if(external.dataset.key!==key){
      external.dataset.key=key;
      external.checked=false;
      $("#externalAmounts").textContent=payment.payments.filter(externalTender)
        .map(p=>App.PAY[p.method]+" · "+posMoney(p.amount)).join(" + ");
    }
    const reason=offlinePaymentError(payment.payments,payment.bonus);
    if(reason&&!payment.error)$("#payLeftL").textContent=reason;
    if(ok.pendingRequest){
      $("#payLeftL").textContent="Статус неизвестен. Не принимайте оплату повторно. Код "+form.request;
      ok.disabled=!!needsNetwork;ok.textContent="Проверить продажу";return;
    }
    if(needsNetwork){
      $("#payLeftL").textContent="Для повтора нужна связь с сервером";
      ok.disabled=true;ok.textContent="Нет связи";return;
    }
    ok.disabled=Boolean(payment.error||reason);
    if(local){ok.textContent="Сохранить на устройстве · "+posMoney(t.total);return}
    ok.textContent=payment.error?"Провести продажу":"Провести продажу · "+posMoney(t.total);
  };
  form.addEventListener("input",upd);
  form.addEventListener("keydown",e=>{
    if(e.key==="Enter"&&!e.shiftKey&&e.target.matches("input")&&!$("#payOk").disabled){
      e.preventDefault();
      $("#payOk").click();
    }
  });
  ACT.payAll=(m,button)=>{
    const field=$("#pay_"+m);
    if(button?.dataset.rest){
      const payment=posPayment(t.totalCents);
      if(payment.left<=0||PAYK().some(k=>!validTender($("#pay_"+k))))return upd();
      field.value=(posCents(field.value)+payment.left)/100;
    }else{
      PAYK().forEach(k=>{$("#pay_"+k).value=k===m?(t.totalCents-posCents(bon()))/100:""});
    }
    upd();
  };
  ACT.payOne=(m,button)=>{
    exact=false;
    $("#paySplit").open=false;
    $("#payGot").value="";
    ACT.payAll(m);
    if(m==="cash"){$("#payGot").focus();upd()}
    else if(phone&&button&&!$("#externalLabel").hidden){
      form.scrollIntoView({block:"end"});
      $("#externalLabel").scrollIntoView({block:"nearest"});
    }
  };
  ACT.payGotQ=v=>{
    $("#payGot").value=v;
    autoCash=posCents(v)===posCents($("#pay_cash").value)?posCents(v):null;
    upd();
  };
  if(phone){
    const split=$("#paySplit");
    split.addEventListener("toggle",()=>{
      if(split.open&&exact){exact=false;upd()}
    });
    $("#mpExact").onclick=()=>{
      split.open=false;
      ACT.payAll("cash");
      ACT.payGotQ($("#pay_cash").value);
      exact=true;
      upd();
      $("#payOk").scrollIntoView({block:"nearest"});
    };
  }
  ACT.payBonusMax=()=>{$("#pay_bonus").value=bmax;const filled=PAYK().filter(k=>num(App.val("pay_"+k)));if(filled.length===1)ACT.payAll(filled[0]);else upd()};
  if(mode==="exact"&&t.total>0){ACT.payAll("cash");ACT.payGotQ($("#pay_cash").value);exact=phone;$(phone?"#mpExact":"#modal .paybtn[data-id=cash]")?.focus({preventScroll:true})}
  else if(mode==="cash"&&t.total>0){ACT.payAll("cash");$("#payGot").focus({preventScroll:true})}
  else if(mode==="noncash"&&t.total>0){ACT.payOne("card");$("#modal .paybtn[data-id=card]")?.focus({preventScroll:phone})}
  else if(mode==="sbp"&&t.total>0){ACT.payOne("sbp");$("#modal .paybtn[data-id=sbp]")?.focus({preventScroll:phone})}
  else if(mode==="split")$("#paySplit summary")?.focus({preventScroll:true});
  upd();
  checkpointDraft();
};
async function reloadAfterCommit(cols,message){
  try{if(await App.reload(cols)!==false)return true}
  catch(e){console.warn("Не удалось обновить кассу",e)}
  App.toast(message+". Обновите данные кассы");
  return false;
}
// The original operation may already have changed stock, cash or the active shift.
async function reconcile(btn){
  const pending=btn.pendingRequest,modal=$("#modal");
  btn.disabled=true;modal.inert=true;modal.setAttribute("aria-busy","true");
  let result;
  try{
    result=await App.api.rpc("pos_register_result",{p_request:pending.id});
    if(pending.key&&result!==null&&!(pending.sale&&result==="closed")&&!App.posDocumentId(result))throw new Error("Неизвестный результат операции");
  }catch(e){
    App.toast("Не удалось проверить операцию. Повторите проверку после подключения");
    return true;
  }finally{btn.disabled=false;modal.inert=false;modal.removeAttribute("aria-busy")}
  if(pending.sale && (result===null||result==="closed")){
    // closeModal ignores requests while the payment dialog is busy.
    App.closeModal();
    if(result===null)missingSale=pending.id;
    App.render();
    if(result==="closed")App.toast("Попытка уже закрыта. Проверьте статус продажи");
    return true;
  }
  if(pending.key){
    if(result!=null)forgetRequest(pending.key,pending.id);
    else if(!markRetry(pending.key,pending.id)){
      App.toast("Обновите кассу и проверьте операцию");
      return true;
    }
  }
  delete btn.pendingRequest;
  if(result==null)return false;
  await pending.done(result);
  return true;
}
ACT.posConfirm=async(_,btn)=>{
  if(inFlightSale||btn.disabled||!canOperatePos())return;
  if(btn.pendingRequest){
    if(await reconcile(btn))return;
    $("#posPayment").dispatchEvent(new Event("input"));
    if(btn.disabled)return;
  }
  const point=App.point(),wh=posWh(point);
  if(btn.dataset.shift!==(App.openShift()?.id||"")){
    App.closeModal();return App.toast("Смена изменилась. Проверьте чек и откройте оплату заново");
  }
  if(!wh||btn.dataset.point!==point.id||btn.dataset.warehouse!==wh){
    App.closeModal();
    return App.toast(wh?POS_WAREHOUSE_CHANGED:POS_WAREHOUSE_ERROR);
  }
  if(pendingSale(point)){App.closeModal();App.render();return}
  const modal=$("#modal"),form=$("#posPayment");
  const customer=App.findCustomerByPhone(P.phone)?.id||null;
  if(form.receipt!==JSON.stringify(P)||customer!==(form.customerId&&App.phoneKey(P.phone).length===10?form.customerId:form.reviewedCustomer)){
    App.closeModal();return App.toast("Чек изменился. Проверьте позиции и покупателя");
  }
  if(!checkStock())return;
  const t=posTotals(),bad=posCheck();
  if(bad){App.closeModal();return App.toast(bad)}
  if(t.totalCents!==Number(btn.dataset.total)){App.closeModal();return App.toast("Сумма чека изменилась. Откройте оплату заново")}
  const {payments,bonus,cash,got,error}=posPayment(t.totalCents);
  if(error)return App.toast(error);
  const restriction=offlinePaymentError(payments,bonus);
  if(restriction)return App.toast(restriction);
  const debt=payments.some(p=>p.method==="debt");
  if(debt&&App.phoneKey(P.phone).length!==10)return App.toast("Для продажи в долг укажите телефон покупателя");
  if(!App.openShift()&&App.settings().requireShift)return App.toast("Для этой оплаты нужна открытая смена");
  const rawItems=P.cart.map(i=>{
    if(i.productId){
      const prod=App.byId("products",i.productId);
      const unit=i.unitId?App.byId("units",i.unitId):null;
      return {
        product_id:i.productId,
        unit_id:i.unitId||null,
        qty:i.qty,
        price:posCents(i.price)/100,
        discount:posCents(i.disc)/100,
        _meta:{
          trackSerial:Boolean(prod?.trackSerial),
          imeiRequired:Boolean(prod?.trackSerial&&App.isPhone?.(prod)),
          imei:unit?.imei||null,
          serialNo:unit?.serialNo||null,
          itemName:i.name||prod?.name||""
        }
      };
    }
    return {
      product_id:null,
      name:i.name,
      kind:i.kind,
      serial:i.serial||null,
      qty:i.qty,
      price:posCents(i.price)/100,
      discount:posCents(i.disc)/100,
      cost:i.cost??0,
      warranty:i.warranty??0,
      _meta:{itemName:i.name||""}
    };
  });
  const change=cash?Math.max(0,got-cash)/100:0,phone=App.masks&&P.phone?App.masks.unmaskPhone(P.phone)||P.phone:P.phone,name=P.name;
  const cleanTiImei=App.masks?App.masks.unmaskImei(P.tiImei):String(P.tiImei||"").trim();
  let args={p_wh:wh,p_customer:null,p_items:rawItems.map(it=>{const c=Object.assign({},it);delete c._meta;return c}),p_payments:payments,p_discount:t.disc,p_tradein_device:P.tiDev||null,p_tradein_amount:posCents(P.tiAmt)/100,p_tradein_imei:cleanTiImei||null};
  if(debt)args.p_due=App.val("payDue")||null;
  if(App.SaleSchema){
    const parsedSale=App.SaleSchema.safeParse({
      p_request:form.request,
      p_point:point.id,
      p_operator:App.me?.id||"",
      p_shift:btn.dataset.shift||null,
      require_shift:Boolean(App.settings().requireShift),
      p_bonus:bonus,
      p:Object.assign({},args,{p_items:rawItems})
    });
    if(!parsedSale.success){
      const msg=parsedSale.error.issues[0]?.message||"Проверьте корректность данных чека";
      const failure=form.querySelector("#payFailure");
      if(failure){failure.textContent=msg;failure.hidden=false;failure.scrollIntoView({block:"nearest"})}
      return App.toast(msg);
    }
    const cleanItems=parsedSale.data.p.p_items.map(it=>{const copy=Object.assign({},it);delete copy._meta;return copy});
    args=Object.assign({},parsedSale.data.p,{p_items:cleanItems});
    if(!debt&&args.p_due===undefined)delete args.p_due;
  }
  forgetDraft();
  btn.disabled=true;btn.textContent="Проводим…";
  form.inert=true;
  modal.setAttribute("aria-busy","true");
  let id;
  try{
    const refresh=["sales","stock","stock_movements","cash_ops","products","audit_log","units","debts"];
    // Never switch a submitted online request to a different retry queue.
    if(!form.onlineOnly&&!localRestriction(payments,bonus)){
      args.p_customer=customer;
      const result=await App.localPos.checkout(args,point,App.openShift(),t.total,change,P.cart);
      if(result.pending){
        modal.removeAttribute("aria-busy");
        ACT.posClear();App.closeModal();App.localPos.showCopy(result.pending);
        return;
      }
      id=result.id;
      App.refresh(...refresh);
    }else{
      form.onlineOnly=true;
      if(App.localPos?.offline())throw new Error("Для повтора этой оплаты нужна связь");
      if(phone||name){
        form.customerId ||= await App.api.customer(phone,name,"Магазин");
        args.p_customer=form.customerId;
      }
      if(bonus)refresh.push("bonus_ops");
      const key=pendingKey(point);
      if(pendingSale(point))throw Error("Сначала проверьте предыдущую продажу");
      try{localStorage.setItem(key,form.request)}catch{throw Error("Браузер не сохранил код операции. Продажа не отправлена")}
      btn.pendingRequest={id:form.request,done:finish,key,sale:true};
      inFlightSale=form.request;
      unconfirmedCart={key,id:form.request,receipt:form.receipt};
      id=await App.api.rpc("create_pos_sale_once",{p_request:form.request,p_point:point.id,p_shift:btn.dataset.shift||null,p:args,p_bonus:bonus},refresh);
      if(!App.posDocumentId(id))throw new Error("Нет подтверждения продажи. Проверьте операцию");
      inFlightSale=null;forgetRequest(key,form.request);
    }
  }catch(e){
    App.captureError?.(e,{flow:"pos_checkout",pointId:point?.id,requestId:form.request,offline:!!App.localPos?.offline()});
    if(inFlightSale===form.request)inFlightSale=null;
    const shiftRejected=e.message==="Смена изменилась. Проверьте чек"||
      e.message==="Исходная смена закрыта или изменилась. Нужна сверка"||e.message==="Откройте кассовую смену";
    if(btn.pendingRequest?.key){
      if(shiftRejected||e.message===POS_WAREHOUSE_ERROR)forgetRequest(btn.pendingRequest.key,form.request);
      else App.render();
    }
    modal.removeAttribute("aria-busy");
    if(shiftRejected){
      if(btn.isConnected)App.closeModal();
      const message="Продажа отклонена. Проверьте смену и чек. Не принимайте деньги повторно";
      await reloadAfterCommit(["shifts","settings","points","warehouses"],message);
      return App.toast(message);
    }
    if(e.message===POS_WAREHOUSE_ERROR){
      if(btn.isConnected)App.closeModal();
      await App.reload(["points","warehouses"]);
      return App.toast(POS_WAREHOUSE_CHANGED);
    }
    form.inert=false;
    form.dispatchEvent(new Event("input"));
    const failure=form.querySelector("#payFailure");
    failure.textContent=(e.message||"Ошибка продажи")+(needsConfirmation(payments)?" Не принимайте деньги повторно.":"");
    failure.hidden=false;
    failure.scrollIntoView({block:"nearest"});
    return App.toast(e.message||"Ошибка продажи");
  }
  modal.removeAttribute("aria-busy");
  await finish(id);
  async function finish(id){
    if(form.receipt===JSON.stringify(P))ACT.posClear();
    App.closeModal();
    App.toast("Продажа проведена"+(change?" · сдача "+posMoney(change):""));
    if(!await reloadAfterCommit(["sales","products","cashops","units","debts","bonusops","deals"],"Продажа проведена"))return;
    if(App.ui.view==="pos"&&!P.cart.length&&$("#scrim").hidden&&App.byId("sales",id))App.saleDone(id,change);
  }
};
/* экран «Продано»: итог крупно, сдача, печать одним нажатием, «Следующий покупатель» */
App.saleDone=function(id,change){
  const s=App.byId("sales",id);if(!s)return;
  const dev=(s.items||[]).some(i=>num(i.warranty)>0||i.serial);
  App.openModal(`<div class="sdone"><div class="sd-ok" aria-hidden="true">${App.ico("check")}</div><h2 id="modalTitle">Продано · ${esc(s.num)}</h2>
    <div class="sd-sum num">${posMoney(s.total)}</div><div class="muted">${esc(App.paysText(s.payments))}</div>
    ${change?`<div class="sd-change">Сдача <b class="num">${posMoney(change)}</b></div>`:""}
    <div class="sd-print"><span class="muted">Печать:</span>${(s.items||[]).length||dev?`<button class="btn" data-act="printWarranty" data-id="${esc(id)}">Гарантийный талон</button><button class="btn" data-act="pdfWarranty" data-id="${esc(id)}">Печать PDF</button>`:""}<button class="btn" data-act="printReceipt" data-id="${esc(id)}|80">Чек 80 мм</button><button class="btn" data-act="printReceipt" data-id="${esc(id)}|a4">Товарный чек A4</button></div>
    <div class="acts"><button class="btn ghost" data-act="openSale" data-id="${esc(id)}">Чек / Возврат</button><button class="btn pri big" data-act="saleNext" id="sdNext">Следующий покупатель</button></div></div>`);
  setTimeout(()=>{const b=document.getElementById("sdNext");if(b)b.focus()},50);
};
ACT.saleNext=()=>{App.closeModal();window.scrollTo({top:0});if(!matchMedia("(max-width:700px)").matches)setTimeout(()=>{const q=document.getElementById("posQ");if(q)q.focus()},60)};
App.saleText=function(s){
  const st=App.settings(),c=App.cust(s.customerId)||{};
  const lines=(s.items||[]).map(i=>`${i.name}${i.serial?" ("+App.codeLbl(i.productId)+" "+i.serial+")":""}\n   ${i.qty} × ${money(i.price)}${num(i.disc)?" − "+money(i.disc):""} = ${money(i.qty*i.price-num(i.disc))}${i.warranty?"  гарантия "+i.warranty+" мес.":""}`).join("\n");
  return [[st.shopName,st.city,st.address,st.phone].filter(Boolean).join(" · "),st.inn?"ИНН "+st.inn:"",
    `ТОВАРНЫЙ ЧЕК № ${s.num} от ${App.dtt(s.createdAt)}`,c.name?`Покупатель: ${c.name} ${c.phone||""}`:"","",lines,"",
    num(s.discount)?`Скидка: −${money(s.discount)}`:"",s.tradeIn?`Trade-in (${s.tradeIn.device}): −${money(s.tradeIn.amount)}`:"",
    `ИТОГО: ${money(s.total)}`,`Оплата: ${App.paysText(s.payments)||"—"}`,`Продавец: ${App.nameOf(s.by)}`,"",st.receiptFooter].filter((x,i,a)=>x!==""||a[i-1]!=="").join("\n");
};

/* ---------- смены ---------- */
function bindShiftForm(button,kind,sh,expected=null){
  const btn=$(button);
  btn.operator=App.me.id;
  btn.operation={p_request:App.uuid(),p_point:App.point().id,p_shift:sh?.id||null,p_kind:kind,p_expected:expected};
}
async function submitShift(btn,field,note){
  if(btn.disabled||!canOperatePos())return;
  const op=btn.operation,sh=App.openShift();
  if(btn.operator!==App.me.id||!App.can("shift")||op?.p_kind==="out"&&!App.can("cashout"))return App.toast("Проверьте права на операцию со сменой");
  if(App.restoredPos||App.localPos?.offline())return App.toast("Для операций со сменой нужна связь");
  if(btn.pendingRequest&&await reconcile(btn))return;
  if(!op||op.p_point!==App.point()?.id||op.p_shift!==(sh?.id||null)){
    App.closeModal();return App.toast("Смена изменилась. Откройте операцию заново");
  }
  const kind=op.p_kind,amount=num(App.val(field)),text=App.val(note);
  if(App.val(field)===""||!validTender($("#"+field))||!App.isAmount(amount))return App.toast("Проверьте сумму наличных");
  if(kind==="in"||kind==="out"){
    if(!amount||!text)return App.toast("Укажите сумму и основание");
    if(kind==="out"&&amount>App.shiftTotals(sh).expectedCash)return App.toast("В кассе нет столько наличных");
  }
  if(kind==="close"){
    if(App.localPos?.forShift(sh))return App.toast("Сначала отправьте чеки с этого устройства");
    if(op.p_expected!==App.shiftTotals(sh).expectedCash){
      App.closeModal();return App.toast("Остаток изменился. Пересчитайте наличные");
    }
    if(Math.abs(posCents(amount)-posCents(op.p_expected))>=100&&!text)return App.toast("Опишите причину расхождения");
  }
  const modal=$("#modal"),refresh=["shifts","cashops"];
  btn.disabled=true;modal.setAttribute("aria-busy","true");modal.inert=true;
  btn.pendingRequest={id:op.p_request,done:finishShift};
  let number;
  try{
    number=await App.api.rpc("pos_shift_operation",{...op,p_amount:amount,p_note:text},["shifts","cash_ops","audit_log"]);
  }catch(e){btn.disabled=false;return App.toast(e.message||"Ошибка кассовой операции")}
  finally{modal.inert=false;modal.removeAttribute("aria-busy")}
  await finishShift(number);
  async function finishShift(number){
    App.closeModal();
    if(kind==="close"&&App.openShift()?.id===op.p_shift){
      App.openShift().status="closed";
      App.schedule();
      try{await App.posCache?.invalidate()}catch(e){console.warn("Не удалось обновить сохранённую смену",e)}
    }
    App.toast(kind==="open"?"Смена "+number+" открыта":kind==="close"?"Смена "+number+" закрыта":"Проведено");
    await reloadAfterCommit(refresh,"Операция проведена");
  }
}
ACT.openShiftDlg=()=>{
  if(App.ws!=="pos"&&!App.enterWorkspace("pos"))return;
  if(!canOperatePos())return;
  if(!App.point())return App.toast("Нет торговой точки");
  if(!App.can("shift"))return App.toast("Нет права открывать смену");
  if(App.openShift())return App.toast("Смена уже открыта");
  const last=App.sortDesc(S.shifts.filter(s=>s.pointId===App.point().id),"closedAt").find(s=>s.status==="closed");
  App.openModal(App.head("Открыть смену")+`<p class="shift-point">${esc(App.point().name)}</p><div class="form shift-fields">${App.fld("shCash","Наличные на начало, ₽",App.inp("shCash",last?num(last.countedCash):0,"money"))}${App.fld("shNote","Комментарий",App.inp("shNote"))}</div>
  ${last?`<p class="muted">При закрытии прошлой смены ${esc(last.num)} было ${money(last.countedCash)}.</p>`:""}
  <div class="acts shift-acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="openShiftOk">Открыть смену</button></div>`);
  bindShiftForm("[data-act=openShiftOk]","open",null);
};
ACT.openShiftOk=(_,btn)=>submitShift(btn,"shCash","shNote");
ACT.cmNoteQ=v=>{const i=document.getElementById("cmNote");if(i)i.value=v};
ACT.cashMove=dir=>{
  if(App.ws!=="pos"&&!App.enterWorkspace("pos"))return;
  if(!canOperatePos())return;
  const sh=App.openShift();if(!sh)return App.toast("Смена закрыта");
  if(dir==="out"&&!App.can("cashout"))return App.toast("Изъятие делает управляющий или владелец");
  App.openModal(App.head(dir==="in"?"Внесение наличных":"Изъятие наличных")+`<div class="form shift-fields">${App.fld("cmSum","Сумма, ₽",App.inp("cmSum","","money"))}${App.fld("cmNote","Основание",App.inp("cmNote","","text",dir==="in"?"Размен":"Инкассация, курьер"))}</div>
  <div class="qk">${(dir==="in"?["Размен","Возврат из инкассации","Внёс владелец"]:["Инкассация","Оплата курьеру","Хозяйственные расходы"]).map(x=>`<button type="button" class="chip" data-act="cmNoteQ" data-id="${esc(x)}">${esc(x)}</button>`).join("")}</div>
  <div class="acts shift-acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="cashMoveOk" data-id="${dir}">Провести</button></div>`);
  bindShiftForm("[data-act=cashMoveOk]",dir,sh);
};
ACT.cashMoveOk=(_,btn)=>submitShift(btn,"cmSum","cmNote");
function shiftReport(sh,title){
  const t=App.shiftTotals(sh);
  return [title,`Открыта: ${App.dtt(sh.openedAt)} · ${App.nameOf(sh.openedBy)}`,sh.closedAt?`Закрыта: ${App.dtt(sh.closedAt)} · ${App.nameOf(sh.closedBy)}`:"","",
    `Чеков продажи: ${t.count}`,`Продажи: ${money(t.sales)}`,`Возвраты: −${money(t.refunds)}`,`Оплаты и предоплаты за услуги: ${money(t.repairs)}`,...(t.preorders?[`Предоплаты за предзаказы: ${money(t.preorders)}`]:[]),"",
    "По способам оплаты:",...Object.entries(App.PAY).map(([m,l])=>`  ${l}: ${money(t.byPay[m]||0)}`),"",
    `Наличные на начало: ${money(sh.openCash)}`,`Внесения: ${money(t.cashin)}`,`Изъятия: −${money(t.cashout)}`,`Должно быть наличных: ${money(t.expectedCash)}`,
    sh.status==="closed"?`Пересчитано: ${money(sh.countedCash)} · расхождение: ${money(sh.diff)}`:""].filter(x=>x!=="" ).join("\n");
}
/* отчёт смены таблицей — читается быстрее, чем текст */
function shiftHtml(sh){const t=App.shiftTotals(sh),R=(l,v,cls="")=>`<div class="srow ${cls}"><span>${l}</span><b>${v}</b></div>`;
  const pays=Object.entries(App.PAY).filter(([m])=>num(t.byPay[m])).map(([m,l])=>R(l,money(t.byPay[m])));
  return `<div class="srep"><p class="muted">Открыта ${App.dtt(sh.openedAt)} · ${esc(App.nameOf(sh.openedBy))}${sh.closedAt?` · закрыта ${App.dtt(sh.closedAt)} · ${esc(App.nameOf(sh.closedBy))}`:""}</p>
    <section><h3>Выручка</h3>${R("Продажи · "+App.nw(t.count,"чек","чека","чеков"),money(t.sales))}${t.refunds?R("Возвраты","−"+money(t.refunds),"badc"):""}${t.repairs?R("Оплаты и предоплаты за услуги",money(t.repairs)):""}${t.preorders?R("Предоплаты за предзаказы",money(t.preorders)):""}</section>
    ${pays.length?`<section><h3>Как платили клиенты</h3>${pays.join("")}</section>`:""}${t.payouts?`<section><h3>Выплаты не из кассы</h3>${R("Выкуп, комиссия и др. безналом",money(t.payouts))}</section>`:""}
    <section><h3>Наличные в кассе</h3>${R("На начало смены",money(sh.openCash))}${t.cashin?R("Внесли",money(t.cashin)):""}${t.cashout?R("Изъяли","−"+money(t.cashout)):""}${R("Должно быть в ящике",money(t.expectedCash),"tot")}
      ${sh.status==="closed"?R("Пересчитали",money(sh.countedCash))+R("Расхождение",(sh.diff>0?"+":"")+money(sh.diff),posCents(sh.diff)===0?"okc":"badc"):""}</section>
    ${sh.closeNote?`<p class="muted">Комментарий: ${esc(sh.closeNote)}</p>`:""}</div>`}
App.shiftModal=(sh,title)=>App.openModal(App.head(esc(title))+shiftHtml(sh)+`<pre id="copytext" hidden>${esc(shiftReport(sh,title)+(sh.closeNote?"\nКомментарий: "+sh.closeNote:""))}</pre>
  <div class="acts">${App.can('log')?`<button class="btn" data-act="cashierHistory" data-id="${esc(sh.id)}">Действия кассира</button>`:''}<button class="btn" data-act="printShift" data-id="${esc(sh.id)}">Печать A4</button><button class="btn" data-act="copy">Скопировать текстом</button><button class="btn pri" data-act="close">Готово</button></div>`);
ACT.xReport=()=>{const sh=App.openShift();if(sh)App.shiftModal(sh,"X-отчёт · смена "+sh.num)};
ACT.closeShift=()=>{
  if(App.ws!=="pos"&&!App.enterWorkspace("pos"))return;
  if(App.localPos?.forShift(App.openShift()))return App.toast("Сначала отправьте чеки с этого устройства");
  if(!canOperatePos())return;
  const sh=App.openShift();if(!sh)return;
  const t=App.shiftTotals(sh);
  App.openModal(App.head("Закрыть смену "+esc(sh.num))+`${shiftHtml(sh)}
  <div class="form shift-fields">${App.fld("csCash","Пересчитанные наличные, ₽",App.inp("csCash","","money",String(t.expectedCash)))}<div class="fld"><label>Расхождение</label><b id="csDiff" class="big-n" role="status">—</b></div>
  ${App.fld("csNote","Комментарий (обязателен при расхождении от 1 ₽)",App.inp("csNote"),"full")}</div>
  <div class="acts shift-acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="closeShiftOk">Закрыть смену</button></div>`);
  bindShiftForm("[data-act=closeShiftOk]","close",sh,t.expectedCash);
  $("#csCash").addEventListener("input",()=>{
    const field=$("#csCash"),out=$("#csDiff");
    if(!field.value.trim()||!validTender(field)){
      out.textContent="—";out.className="big-n";return;
    }
    const d=posCents(field.value)-posCents(t.expectedCash);
    out.textContent=(d>0?"+":"")+money(d/100)+(d===0?" · сходится":d>0?" · излишек":" · недостача");
    out.className="big-n "+(d===0?"ok":"bad");
  });
};
ACT.closeShiftOk=(_,btn)=>submitShift(btn,"csCash","csNote");
ACT.openShift=id=>{const sh=App.byId("shifts",id);if(sh)App.shiftModal(sh,(sh.status==="open"?"X-отчёт":"Z-отчёт")+" · смена "+sh.num)};

/* ======================= ПРОДАЖИ ======================= */
TITLES.sales="Продажи";
App.ui.salesPeriod="month";App.ui.salesQ="";App.ui.salesPay="";App.ui.salesCost="";App.ui.salesBy="";App.ui.salesTab="sales";
App.periodRange=function(p,from,to){
  const d0=new Date();d0.setHours(0,0,0,0);const tom=App.shiftCalendarDays(d0,1);
  switch(p){case"today":return[d0,tom];case"yesterday":return[App.shiftCalendarDays(d0,-1),d0];case"7d":return[App.shiftCalendarDays(d0,-6),tom];
    case"month":return[new Date(d0.getFullYear(),d0.getMonth(),1),tom];case"prev":return[new Date(d0.getFullYear(),d0.getMonth()-1,1),new Date(d0.getFullYear(),d0.getMonth(),1)];
    case"custom":return App.customPeriod(from,to,new Date(0),tom);default:return[new Date(0),tom]}
};
App.PERIODS=[["today","Сегодня"],["yesterday","Вчера"],["7d","7 дней"],["month","Этот месяц"],["prev","Прошлый месяц"],["all","Всё время"]];
const phoneSales=matchMedia('(max-width:760px)');
phoneSales.addEventListener('change',()=>{if(App.ui.view==='sales')App.render()});
function receiptLine(s,c){
  const names=(s.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", ");
  const payment=(s.payments||[]).filter(p=>num(p.amount)).map(p=>App.payLabel(p.method)).join(" + ");
  return `<tr class="sale-line" data-id="${esc(s.id)}">
    <td colspan="7"><button class="sale-open" type="button" data-act="openSale" data-id="${esc(s.id)}">
      <span class="sale-ref">${esc(s.num)} · ${App.dtt(s.createdAt)}</span><b>${money(s.total)}</b>
      <strong>${esc(names||"Чек")}</strong>
      <span>${esc([c?.name,payment,s.tradeIn?"Trade-in":""].filter(Boolean).join(" · "))}</span>
      ${s.status==="returned"?'<span class="pill bad">Возврат</span>':s.status==="partial"?'<span class="pill warn">Частичный возврат</span>':""}
    </button></td><td class="row-ops">${saleRowActions(s,true)}</td></tr>`;
}
VIEWS.sales={
  ownSearch:true,
  actions:()=>(App.ws==="crm"&&App.can("settings")?'<button class="btn" data-act="openDocTpl" data-id="receipt">Шаблоны чеков</button>':"")+'<button class="btn" data-act="printView">Печать</button>'+(App.can("sale")?'<a class="btn pri" href="#pos">'+(App.ws==="pos"?"+ Новая продажа":"Перейти в кассу")+'</a>':""),
  render({forPrint=false}={}){
    const u=App.ui,[from,to]=App.periodRange(u.salesPeriod);
    const q=u.salesQ.toLowerCase();
    const compact=!forPrint&&phoneSales.matches;
    const sections=[["sales","Чеки"],["returns","Возвраты"],["shifts","Смены"],["cash","Кассовые операции","Операции"]];
    if(App.ws==="crm"&&App.evoOn?.())sections.push(["evotor","Сверка с Эвотором","Эвотор"]);
    const tabs=`<div class="tabs sales-tabs">${sections.map(([k,l,short])=>`<button class="tab ${u.salesTab===k?"on":""}" data-act="salesTab" data-id="${k}" aria-label="${l}">${compact&&short?short:l}</button>`).join("")}</div>`;
    if(["sales","returns"].includes(u.salesTab)&&!posHistoryReady())return tabs+`<div class="card empty" role="status">${posHistoryNotice()}</div>`;
    const filt=`<div class="row-f salesf quick-filters">
      ${App.sel("salesPeriod",App.PERIODS,u.salesPeriod,'data-filter-sel="salesPeriod" aria-label="Период"')}
      <input id="salesQ" type="search" placeholder="№, клиент, товар" value="${esc(u.salesQ)}" data-filter="salesQ" aria-label="Поиск">
      ${u.salesTab==="sales"?App.filterToggle("salesFilters",[u.salesPay,App.can("cost")&&u.salesCost,App.can("reports")&&u.salesBy]):""}
      ${u.salesTab==="sales"?App.sel("salesPay",[["","Любая оплата"],...Object.entries(App.PAY)],u.salesPay,'data-filter-sel="salesPay" aria-label="Оплата"'):""}
      ${u.salesTab==="sales"&&App.can("cost")?App.sel("salesCost",[["","Все чеки"],["review","Проверить себестоимость"]],u.salesCost,'data-filter-sel="salesCost" aria-label="Себестоимость"'):""}
      ${u.salesTab==="sales"&&App.can("reports")?App.sel("salesBy",[["","Все продавцы"],...S.staff.filter(x=>S.sales.some(y=>y.by===x.id)).map(x=>[x.id,x.fullName])],u.salesBy,'data-filter-sel="salesBy" aria-label="Продавец"'):""}
    </div>`;
    const inP0=d=>{const t=new Date(d);return t>=from&&t<to};
    const myPt=App.can("allPoints")?null:(App.point()||{}).id;
    const inP=(d,x)=>inP0(d)&&(!myPt||!x||x.pointId===myPt||(App.byId("sales",x.saleId)||{}).pointId===myPt);
    let body="";
    if(u.salesTab==="sales"){
      const list=App.sortDesc(S.sales.filter(s=>inP(s.createdAt,s)&&(!App.can("cost")||u.salesCost!=="review"||App.needsCostReview(s))&&(!u.salesPay||(s.payments||[]).some(p=>p.method===u.salesPay))&&(!u.salesBy||s.by===u.salesBy)&&(!q||[s.num,(App.cust(s.customerId)||{}).name,(App.cust(s.customerId)||{}).phone,(s.items||[]).map(i=>i.name+" "+i.serial).join(" ")].join(" ").toLowerCase().includes(q))));
      const sum=list.reduce((a,s)=>a+num(s.total),0);
      const ids=new Set(list.map(x=>x.id)),ret=S.returns.filter(r=>ids.has(r.saleId)).reduce((a,r)=>a+num(r.amount),0);
      const byM={};list.forEach(x=>(x.payments||[]).forEach(p=>{byM[p.method]=(byM[p.method]||0)+num(p.amount)}));
      const payLine=Object.entries(byM).filter(([,v])=>v).map(([m,v])=>`${esc((App.PAY[m]||(m==="debt"?"В долг":m==="bonus"?"Бонусы":m==="prepaid"?"Предоплата":m)))} <b>${money(v)}</b>`).join(" · ");
      const totals=`<div class="tiles"><div class="tile"><span>Чеков</span><b>${list.length}</b></div><div class="tile"><span>Продажи</span><b>${money(sum)}</b></div>${ret?`<div class="tile"><span>Возвраты по ним</span><b class="badc">−${money(ret)}</b></div><div class="tile"><span>Итого</span><b>${money(sum-ret)}</b></div>`:""}<div class="tile"><span>Средний чек</span><b>${money(list.length?sum/list.length:0)}</b></div>${App.can("cost")?`<div class="tile"><span>Прибыль${ret?" за вычетом возвратов":""}</span><b>${money(list.reduce((a,s)=>a+App.kopeks(App.saleProfit(s)),0)/100)}</b>${list.some(App.needsCostReview)?"<small>Оценка · проверьте себестоимость</small>":""}</div>`:""}</div>
      ${payLine?`<p class="muted paysum">Оплаты: ${payLine}</p>`:""}`;
      body=compact?`<details id="saleTotals"><summary><span>Итого · ${App.nw(list.length,"чек","чека","чеков")}</span><b>${money(sum-ret)}</b>${App.ico("next")}</summary>${totals}</details>`:totals;
      body+=`
      <section class="card sales-register"><div class="tbl-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Клиент</th><th>Товары</th><th>Оплата</th><th>Продавец</th><th class="n">Сумма</th><th class="n row-ops">Действия</th></tr></thead><tbody>
      ${list.map(s=>{const c=App.cust(s.customerId);if(compact)return receiptLine(s,c);
        return `<tr class="rowlink" data-act="openSale" data-id="${esc(s.id)}"><td><b>${esc(s.num)}</b>${s.status==="returned"?' <span class="pill bad">возврат</span>':s.status==="partial"?' <span class="pill warn">частичный возврат</span>':""}</td><td>${App.dtt(s.createdAt)}</td><td>${esc(c?c.name:"—")}<span class="sub">${esc(c?c.phone:"")}</span></td><td><span class="clamp2" title="${esc((s.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", "))}">${esc((s.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", "))}</span>${s.tradeIn?'<span class="sub">Trade-in: '+esc(s.tradeIn.device)+"</span>":""}</td><td>${(s.payments||[]).filter(p=>num(p.amount)).map(p=>`<span class="nwsp">${esc(App.payLabel(p.method)+" "+money(p.amount))}</span>`).join(" + ")}</td><td>${esc(App.nameOf(s.by))}</td><td class="n"><b>${money(s.total)}</b></td>
        <td class="n row-ops">${saleRowActions(s)}</td></tr>`}).join("")||`<tr><td colspan="8" class="empty">${q||u.salesPay||u.salesBy||u.salesCost?"Нет продаж по выбранным условиям.":"Нет продаж за период"}</td></tr>`}
      </tbody></table></div></section>`;
    }else if(u.salesTab==="evotor"&&App.evoView){
      body=App.evoView(from,to,myPt);
    }else if(u.salesTab==="returns"){
      const list=App.sortDesc(S.returns.filter(r=>inP(r.createdAt,r)&&(!q||[r.num,r.saleNum,r.reason].join(" ").toLowerCase().includes(q))));
      body=`<section class="card"><div class="tbl-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Продажа</th><th>Товары</th><th>Причина</th><th>Куда</th><th>Возврат денег</th><th class="n">Сумма</th><th class="n row-ops">Действия</th></tr></thead><tbody>
      ${list.map(r=>`<tr class="rowlink" data-act="openSale" data-id="${esc(r.saleId)}"><td><b>${esc(r.num)}</b></td><td>${App.dtt(r.createdAt)}</td><td>${esc(r.saleNum)}</td><td>${esc((r.items||[]).map(i=>i.name+" ×"+i.qty).join(", "))}</td><td>${esc(r.reason)}</td><td>${r.defect?'<span class="pill bad">списан как брак</span>':esc(App.whName(r.whId))}</td><td>${esc(App.payLabel(r.method))}</td><td class="n"><b>${money(r.amount)}</b></td>
        <td class="n row-ops">${App.rowActions(r.num,[
          App.byId("sales",r.saleId)&&["openSale",r.saleId,"eye","Открыть чек продажи","Чек"],
          ["printReturn",r.id,"printer","Печать акта возврата","Печать акта"]
        ])}</td></tr>`).join("")||'<tr><td colspan="9" class="empty">Возвратов нет</td></tr>'}
      </tbody></table></div></section>`;
    }else if(u.salesTab==="shifts"){
      const list=App.sortDesc(S.shifts.filter(s=>inP(s.openedAt,s)),"openedAt");
      body=`<section class="card"><div class="tbl-wrap"><table><thead><tr><th>Смена</th><th>Открыта</th><th>Закрыта</th><th class="n">Продажи</th><th class="n">Наличные ожид.</th><th class="n">Пересчитано</th><th class="n">Расхождение</th></tr></thead><tbody>
      ${list.map(s=>{const t=App.shiftTotals(s);const exp=s.status==="open"?App.shiftTotals(s).expectedCash:s.expectedCash;return `<tr class="rowlink" data-act="openShift" data-id="${esc(s.id)}"><td><b>${esc(s.num)}</b> ${s.status==="open"?'<span class="pill ok">открыта</span>':""}<span class="sub">${esc(App.pointName(s.pointId))}</span></td><td>${App.dtt(s.openedAt)}<span class="sub">${esc(App.nameOf(s.openedBy))}</span></td><td>${App.dtt(s.closedAt)}<span class="sub">${s.closedBy?esc(App.nameOf(s.closedBy)):""}</span></td><td class="n">${money(t.sales)}</td><td class="n">${money(exp)}</td><td class="n">${s.status==="closed"?money(s.countedCash):"—"}</td><td class="n">${s.status==="closed"?`<span class="pill ${posCents(s.diff)===0?"ok":"bad"}">${money(s.diff)}</span>`:"—"}</td></tr>`}).join("")||'<tr><td colspan="7" class="empty">Смен нет</td></tr>'}
      </tbody></table></div></section>`;
    }else{
      const list=App.sortDesc(S.cashops.filter(o=>inP(o.at,o)&&(!q||[o.ref,o.note].join(" ").toLowerCase().includes(q))),"at");
      body=`<section class="card"><div class="tbl-wrap"><table><thead><tr><th>Когда</th><th>Операция</th><th>Способ</th><th>Основание</th><th>Кто</th><th class="n">Сумма</th></tr></thead><tbody>
      ${list.slice(0,300).map(o=>`<tr><td>${App.dtt(o.at)}</td><td>${esc(App.CASHOP[o.type]||o.type)}</td><td>${esc(App.payLabel(o.method))}</td><td>${esc(o.ref)}${o.note?'<span class="sub">'+esc(o.note)+"</span>":""}</td><td>${esc(App.nameOf(o.by))}</td><td class="n"><span class="pill ${num(o.amount)>=0?"ok":"bad"}">${num(o.amount)>0?"+":""}${money(o.amount)}</span></td></tr>`).join("")||'<tr><td colspan="6" class="empty">Операций нет</td></tr>'}
      </tbody></table></div></section>`;
    }
    return tabs+filt+body;
  }
};
ACT.salesTab=k=>{App.ui.salesTab=k;App.render()};

const refundKey=s=>["icase_pending_return",App.me.id,s.pointId,s.id].join(":");
ACT.openSale=id=>{
  if(!posHistoryReady())return App.toast(posHistoryNotice());
  const draw=()=>{
    if(!posHistoryReady())return App.redrawModal(App.head("Продажа")+`<p role="status">${posHistoryNotice()}</p>`);
    const s=App.byId("sales",id);if(!s)return App.closeModal();
    const c=App.cust(s.customerId),rets=S.returns.filter(r=>r.saleId===id);
    let uncertain=false;
    try{uncertain=!!localStorage.getItem(refundKey(s))&&!retryId(refundKey(s))}catch{}
    const canRet=App.can("ret")&&(uncertain||(s.items||[]).some(i=>num(i.qty)-App.returnedQty(id,i.productId,i.line)>0));
    App.redrawModal(App.head("Продажа "+esc(s.num),s.status==="returned"?'<span class="pill bad">возвращена</span>':s.status==="partial"?'<span class="pill warn">частичный возврат</span>':"")+`
    <dl class="kv"><dt>Дата</dt><dd>${App.dtt(s.createdAt)}</dd><dt>Клиент</dt><dd>${c?`<button class="btn sm" data-act="openClient" data-id="${esc(c.id)}">${esc(c.name)}</button> ${esc(c.phone)}`:"—"}</dd>
    <dt>Склад</dt><dd>${esc(App.whName(s.whId))}</dd><dt>Продавец</dt><dd>${esc(App.nameOf(s.by))}</dd>${App.evoBadge?App.evoBadge(s):""}<dt>Оплата</dt><dd>${esc(App.paysText(s.payments))}</dd>
    ${s.tradeIn?`<dt>Trade-in</dt><dd>${esc(s.tradeIn.device)} · ${money(s.tradeIn.amount)}</dd>`:""}</dl>
    <div class="tbl-wrap"><table class="sitbl"><thead><tr><th>Товар</th><th class="n">Кол-во</th><th class="n">Цена</th><th class="n">Скидка</th><th class="n">Сумма</th><th class="n">Возвращено</th></tr></thead><tbody>
    ${(s.items||[]).map(i=>`<tr><td>${esc(i.name)}${App.can("cost")&&App.openCostLine(s,i)?'<span class="sub">Проверьте себестоимость товара</span>':""}${i.serial?'<span class="sub">'+App.codeLbl(i.productId)+" "+esc(i.serial)+"</span>":""}
      ${i.unitId&&App.canViewUnit?.(App.passportUnit(i.unitId))?`<button type="button" class="linkbtn device-link" data-act="unitHist" data-id="${esc(i.unitId)}">Паспорт устройства</button>`:''}</td><td class="n">${i.qty}</td><td class="n">${money(i.price)}</td><td class="n">${num(i.disc)?money(i.disc):"—"}</td><td class="n">${money(i.qty*i.price-num(i.disc))}</td><td class="n">${App.returnedQty(id,i.productId,i.line)||"—"}</td></tr>`).join("")}
    </tbody></table></div>
    <div class="sumlines"><span>Скидка на чек</span><span>${money(s.discount)}</span><span><b>Итого</b></span><span><b>${money(s.total)}</b></span>${App.can("cost")?`<span>Прибыль${rets.length?" после возвратов":""}</span><span>${money(App.saleProfit(s))}${App.needsCostReview(s)?" (оценка)":""}</span>`:""}</div>
    ${rets.length?`<h3 class="sub-h">Возвраты</h3><div class="hist">${rets.map(r=>`<span>${esc(r.num)} · ${App.dtt(r.createdAt)} · ${esc((r.items||[]).map(i=>i.name+" ×"+i.qty).join(", "))} · ${money(r.amount)} · ${esc(r.reason)}${r.note&&s.tradeIn?` · Решение по зачёту — ${esc(r.note)}`:""} <button class="btn sm ghost" data-act="printReturn" data-id="${esc(r.id)}">Печать акта</button></span>`).join("")}</div>`:""}
    <div class="acts"><button class="btn pri" data-act="printReceipt" data-id="${esc(id)}|a4">Товарный чек A4</button><button class="btn" data-act="printReceipt" data-id="${esc(id)}|80">Чек 80 мм</button><button class="btn" data-act="printWarranty" data-id="${esc(id)}">Гарантийный талон</button><button class="btn" data-act="pdfWarranty" data-id="${esc(id)}">Печать PDF</button><button class="btn" data-act="saleReceipt" data-id="${esc(id)}">Текст</button>${canRet?`<button class="btn danger" data-act="returnDlg" data-id="${esc(id)}">${uncertain?"Проверить возврат":"Возврат"}</button>`:""}</div>`);
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};
ACT.saleReceipt=id=>{const s=App.byId("sales",id);App.textModal("Чек "+s.num,App.saleText(s))};

/* ---------- возврат ---------- */
// Match create_return: round cumulative kopeks, then subtract adjacent endpoints.
// BigInt keeps the intermediate product exact even for large discounted receipts.
function allocatedCents(total,part,whole){
  if(!whole)return 0;
  const d=BigInt(whole);
  return Number((2n*BigInt(total)*BigInt(part)+d)/(2n*d));
}
function returnQuote(sale){
  const net=posCents(sale.total)+posCents(sale.tradeIn?.amount);
  const items=[...(sale.items||[])].sort((a,b)=>a.line-b.line);
  const gross=i=>i.qty*posCents(i.price)-posCents(i.disc);
  const subtotal=items.reduce((v,i)=>v+gross(i),0);
  const paid=App.grpOf(S.returns,"saleId",sale.id).reduce((v,r)=>v+posCents(r.amount),0);
  let running=0,assigned=0;
  const lines=items.map(i=>{
    running+=gross(i);
    const end=allocatedCents(net,running,subtotal);
    const value=end-assigned;
    assigned=end;
    const done=App.returnedQty(sale.id,i.productId,i.line);
    const at=q=>allocatedCents(value,q,i.qty);
    return {...i,left:i.qty-done,refund:q=>at(done+q)-at(done)};
  }).filter(i=>i.left>0);
  return {lines,remaining:Math.max(0,net-paid)};
}
ACT.returnDlg=id=>{
  if(!App.can("ret")||App.ws!=="pos"&&!App.enterWorkspace("pos","sales"))return;
  if(!posHistoryReady())return App.toast(posHistoryNotice());
  const s=App.byId("sales",id);if(!s)return;
  const shiftId=App.openShift(s.pointId)?.id||null;
  if(s.tradeIn&&!["owner","manager"].includes(App.me.role)){
    return App.openModal(App.head("Возврат по продаже "+esc(s.num))+`
      <p>В чеке есть зачёт trade-in на ${money(s.tradeIn.amount)}. Передайте номер чека управляющему или владельцу для проверки. Устройство автоматически не возвращается.</p>
      <button class="btn" data-act="openSale" data-id="${esc(id)}">Назад к чеку</button>`);
  }
  const key=refundKey(s),retry=retryId(key),request=retry||App.uuid();
  let pending;
  try{pending=localStorage.getItem(key)}catch{return App.toast("Проверьте доступ к памяти браузера перед возвратом")}
  if(pending&&!retry){
    App.openModal(App.head("Проверьте возврат по чеку "+esc(s.num))+`
      <p>Ответ от сервера не получен. Не выдавайте деньги повторно.</p>
      <small>Код операции <code>${esc(pending)}</code></small>
      <div class="acts"><button class="btn pri" data-act="checkRefund">Проверить возврат</button></div>`);
    ACT.checkRefund=async(_,button)=>{
      if(button.disabled)return;
      button.disabled=true;
      try{
        const result=await App.api.rpc("pos_register_result",{p_request:pending});
        if(result!==null&&!App.posDocumentId(result))throw new Error("Unexpected pos_register_result type");
        if(localStorage.getItem(key)!==pending)return App.closeModal();
        if(!await App.reload(["returns","sales","products","cashops","units"],{render:false}))throw new Error("Reload failed after refund check");
        if(result)forgetRequest(key,pending);
        else if(!markRetry(key,pending))throw new Error("Too many retries — check return manually");
        App.closeModal();
        App.render();
        App.toast(result?"Возврат уже проведён":"Возврат не найден. Сверьте историю перед повтором");
        if(App.byId("sales",id))ACT.openSale(id);
      }catch{App.toast("Проверка не завершена. Повторите после подключения")}
      finally{button.disabled=false}
    };
    return;
  }
  const {lines,remaining}=returnQuote(s);
  if(!lines.length)return App.toast("По продаже "+s.num+" всё уже возвращено");
  const firstPay=((s.payments||[])[0]||{}).method||"cash";
  App.openModal(App.head("Возврат по продаже "+esc(s.num),lines.length>1?'<button type="button" class="btn sm" data-act="retAllLines">Вернуть весь чек</button>':"")+`
    <div class="tbl-wrap"><table><thead><tr><th>Товар</th><th class="n">Куплено</th><th class="n">Вернуть</th><th class="n">Сумма</th></tr></thead><tbody>
    ${lines.map((i,n)=>`<tr><td><b>${esc(i.name)}</b>${i.serial?`<span class="sub">${esc(i.serial)}</span>`:""}</td><td class="n">${i.left} шт.</td><td class="n"><div class="cl-q" style="justify-content:flex-end"><button type="button" class="btn sm" data-act="retStep" data-id="${n}|-1" aria-label="Меньше">−</button><input type="number" min="0" max="${i.left}" value="${i.left}" id="rq${n}" step="1" inputmode="numeric" aria-label="Количество к возврату" style="width:54px;text-align:center"><button type="button" class="btn sm" data-act="retStep" data-id="${n}|1" aria-label="Больше">+</button></div></td><td class="n"><b id="rs${n}">—</b></td></tr>`).join("")}
    </tbody></table></div>
    ${s.tradeIn?`<div class="hint"><b>Оплачено ${money(s.total)} · Зачёт ${money(s.tradeIn.amount)}</b><br>Сумма по строкам включает trade-in. Укажите выплату и решение по зачёту. Устройство автоматически не возвращается.</div>`:""}
    <div class="form">
      ${App.fld("rReason","Причина",App.sel("rReason",App.RETURN_REASONS))}
      ${App.fld("rWh","Куда вернуть товар",App.sel("rWh",[...App.whs().filter(w=>!App.isServiceWarehouse(w.id)).map(w=>[w.id,w.name]),["__defect","Не на склад: списать как брак"]],s.whId))}
      ${App.fld("rMethod","Как вернуть деньги",App.sel("rMethod",Object.entries(App.PAY),firstPay))}
      ${App.fld("rAmount","Сумма возврата, ₽",App.inp("rAmount","","money","",App.can("price")?"":"disabled"))}
      ${s.tradeIn?App.fld("rNote","Решение по зачёту",App.inp("rNote","","text","Как учтён зачёт при возврате"),"full"):`<details class="full"><summary>Добавить комментарий</summary>${App.fld("rNote","Комментарий",App.inp("rNote","","text"))}</details>`}
    </div>

    <div id="returnProblem" role="alert" class="badc"></div>
    <div class="acts"><button class="btn" data-act="openSale" data-id="${esc(id)}">Назад к чеку</button><button class="btn pri danger-bg" data-act="returnOk" data-id="${esc(id)}">Оформить возврат</button></div>`,{wide:true});
  const field=$("#rAmount"),submit=$('#modal [data-act="returnOk"]');
  let busy=false;
  function quote(resetAmount){
    let total=0,error="";
    const items=[];
    lines.forEach((line,n)=>{
      const input=$("#rq"+n),qty=input.valueAsNumber;
      const valid=Number.isInteger(qty)&&qty>=0&&qty<=line.left;
      input.setAttribute("aria-invalid",String(!valid));
      if(!valid)error="Укажите целое количество в пределах остатка по чеку";
      const cents=valid?line.refund(qty):0;
      $("#rs"+n).textContent=valid?money(cents/100):"—";
      if(valid&&qty>0)items.push({sale_item_id:line.line,qty});
      total+=cents;
    });
    const limit=Math.min(total,remaining);
    if(resetAmount)field.value=error||s.tradeIn?"":String(limit/100);
    const value=field.value.trim()?num(field.value):NaN;
    if(!error&&!items.length)error="Укажите количество к возврату";
    if(!error&&(!Number.isFinite(value)||value<0||!validTender(field)||posCents(value)>limit||
       (field.disabled&&posCents(value)!==limit)))error="Проверьте сумму возврата. Максимум "+money(limit/100);
    if(!error&&s.tradeIn&&!App.val("rNote").trim())error="Укажите решение по зачёту trade-in";
    $("#returnProblem").textContent=s.tradeIn&&resetAmount&&!field.value&&items.length?"":error||(total>remaining?"Сумма ограничена с учётом предыдущих возвратов":"");
    submit.disabled=busy||!!error;
    return error?null:items;
  }
  const upd=()=>quote(true);
  if(s.tradeIn)$("#rNote").addEventListener("input",()=>quote(false));
  field.addEventListener("input",()=>quote(false));
  lines.forEach((_,n)=>$("#rq"+n).addEventListener("input",upd));
  ACT.retStep=arg=>{
    const [n,d]=String(arg).split("|"),el=$("#rq"+n);
    if(!el||!lines[n])return;
    el.value=Math.min(lines[n].left,Math.max(0,(Number.isInteger(el.valueAsNumber)?el.valueAsNumber:0)+Number(d)));
    upd();
  };
  ACT.retAllLines=()=>{lines.forEach((ln,n)=>{$("#rq"+n).value=ln.left});upd()};
  upd();
  ACT.returnOk=async(_,btn)=>{
    if(busy||btn.disabled)return;
    if(navigator.onLine===false||App.restoredPos||App.localPos?.offline())
      return App.toast("Для возврата нужна связь. Не выдавайте деньги до подтверждения");
    if(btn.pendingRequest&&await reconcile(btn))return;
    const items=quote(false);
    if(!items)return;
    const amount=num(App.val("rAmount")),method=App.val("rMethod"),wh=App.val("rWh"),defect=wh==="__defect";
    const sh=App.openShift(s.pointId);
    if((sh?.id||null)!==shiftId){App.closeModal();return App.toast("Смена изменилась. Проверьте возврат")}
    if(method==="cash"&&!sh)return App.toast("Наличный возврат требует открытой смены на точке продажи");
    if(method==="cash"&&sh&&amount>App.shiftTotals(sh).expectedCash)return App.toast("В кассе недостаточно наличных для возврата");
    if(btn.disabled)return;
    try{
      const existing=localStorage.getItem(key);
      if(existing&&existing!=="retry:"+request)return ACT.returnDlg(s.id);
      localStorage.setItem(key,request);
    }catch{return App.toast("Не удалось сохранить код возврата. Проверьте память браузера")}
    busy=true;btn.disabled=true;btn.textContent="Оформляем…";
    const modal=$("#modal");
    modal.setAttribute("aria-busy","true");modal.inert=true;
    btn.pendingRequest={id:request,key,done:finishReturn};
    try{
      const refund=await App.api.rpc("pos_return_once",{p_request:request,p_shift:shiftId,p_sale:s.id,p_items:items,p_amount:amount,p_method:method,p_reason:App.val("rReason"),p_wh:defect?null:wh,p_defect:defect,p_note:App.val("rNote")||null},
        ["returns","sales","stock","stock_movements","cash_ops","audit_log","units"]);
      if(!App.posDocumentId(refund))throw new Error("Нет подтверждения возврата. Не выдавайте деньги повторно");
    }catch(e){
      busy=false;if(btn.isConnected)quote(false);btn.textContent="Проверить и повторить возврат";return App.toast(e.message);
    }finally{modal.inert=false;modal.removeAttribute("aria-busy")}
    await finishReturn();
    async function finishReturn(){
      forgetRequest(key,request);
      App.closeModal();
      if(!await reloadAfterCommit(["returns","sales","products","cashops","units"],"Возврат оформлен"))return;
      App.toast(defect?"Возврат оформлен · списание брака":"Возврат оформлен");
      if(App.ui.view==="pos"&&$("#scrim").hidden&&App.byId("sales",s.id))ACT.openSale(s.id);
    }
  };
  App.guardForms?.();
};
})();
