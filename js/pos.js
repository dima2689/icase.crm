/* iCase CRM v3 · сводка, касса, смены, продажи, возвраты (Supabase) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
/* широкий экран кассы: список товаров слева всегда открыт, чек справа */
const WIDE=matchMedia("(min-width:961px)");
App.posWide=()=>WIDE.matches;
WIDE.addEventListener("change",()=>{if(location.hash.replace("#","").split("/")[0]==="pos")App.render()});

/* ======================= СВОДКА ======================= */
TITLES.dashboard="Сводка";
VIEWS.dashboard={
  actions:()=>(App.can("repair")&&App.VIEWS.repairs?'<button class="btn" data-act="newRepair">+ Ремонт</button>':"")+(App.can("sale")?'<a class="btn pri" href="#pos">Открыть кассу</a>':""),
  render(){
    const now=new Date(),d0=new Date(now.toDateString()),m0=new Date(now.getFullYear(),now.getMonth(),1),tom=new Date(+d0+864e5);
    const ptF=App.can("allPoints")?null:(App.point()||{}).id;const t=App.periodStats(d0,tom,ptF),m=App.periodStats(m0,tom,ptF);const hasRep=!!App.VIEWS.repairs;
    const act=S.repairs.filter(r=>App.ACTIVE.includes(r.status)),ready=act.filter(r=>r.status==="ready"),late=act.filter(App.isLate),stored=act.filter(App.isStored),waitParts=act.filter(r=>r.status==="parts");
    const low=S.products.filter(App.isLow),sh=App.openShift();
    const days=[];for(let i=13;i>=0;i--){const d=new Date(d0);d.setDate(d.getDate()-i);days.push(d)}
    const vals=days.map(d=>App.periodStats(d,new Date(+d+864e5),ptF).rev);
    const bd=S.customers.filter(c=>c.birthday&&!c.mergedInto&&c.birthday.slice(5)===now.toISOString().slice(5,10));
    const reqs=App.can("staff")?S.staffreq.filter(r=>!App.byId("staff",r.id)):[];
    const showProfit=App.can("cost");
    return `
    ${reqs.length?`<div class="banner info">Новые сотрудники ждут назначения роли: ${reqs.length}. <a href="#settings" data-act="settingsTab" data-id="staff">Назначить</a></div>`:""}
    ${sh&&!App.sameDay(sh.openedAt,now)?`<div class="banner warn">Смена ${esc(sh.num)} открыта ${App.dtt(sh.openedAt)} и не закрыта. <a href="#pos">Закрыть в кассе</a></div>`:""}
    <div class="tiles dash">
      <div class="tile"><span>Выручка сегодня</span><b>${money(t.rev)}</b><small>все точки · ${App.nw(t.count,"чек","чека","чеков")}${t.reps.length?" · "+App.nw(t.reps.length,"ремонт","ремонта","ремонтов"):""}</small></div>
      <div class="tile"><span>Выручка за месяц</span><b>${money(m.rev)}</b><small>${showProfit?"прибыль "+money(m.profit):"средний чек "+money(m.avg)}</small></div>
      <a class="tile click" href="#pos"><span>Касса</span><b>${sh?money(App.shiftTotals(sh).expectedCash):"закрыта"}</b><small>${sh?"наличных в смене "+esc(sh.num):"откройте смену"}</small></a>
      ${hasRep?`<a class="tile click" href="#repairs"><span>Ремонт в работе</span><b>${act.length}</b><small>${ready.length||waitParts.length?[ready.length?"готово "+ready.length:"",waitParts.length?"ждут запчасть "+waitParts.length:""].filter(Boolean).join(" · "):"все в процессе"}</small></a>
      <button class="tile click ${late.length?"alert":""}" data-act="repFilter" data-id="late"><span>Просрочено</span><b>${late.length}</b><small>${late.length?[late.length-stored.length>0?"не готовы "+(late.length-stored.length):"",stored.length?"не забирают "+stored.length:""].filter(Boolean).join(" · "):"всё в срок"}</small></button>`:""}
      ${App.tasksDue?`<a class="tile click" href="#tasks"><span>Задачи на сегодня</span><b>${App.tasksDue()}</b><small>${S.waitlist.filter(w=>w.status==="ready").length?"звонков "+S.waitlist.filter(w=>w.status==="ready").length:"напоминания и звонки"}</small></a>`:""}
      ${App.apprTile?App.apprTile():""}<button class="tile click ${low.length?"warn":""}" data-act="lowStock"><span>Заканчивается</span><b>${low.length}</b><small>ниже минимума</small></button>
    </div>
    <div class="grid g2">
      <section class="card"><div class="card-h"><h2>Выручка за 14 дней</h2></div>${App.barChart(days,vals)}</section>
      ${hasRep?`<section class="card"><div class="card-h"><h2>Ремонт</h2><a class="btn sm" href="#repairs">Все</a></div>
        <h3 class="sub-h">Готовы к выдаче</h3>
        <div class="list-mini">${ready.length?ready.slice(0,5).map((App.repMini||(()=>''))).join(""):'<div class="empty sm">Нет</div>'}</div>
      </section>`:`<section class="card"><div class="card-h"><h2>Точки сегодня</h2></div><div class="list-mini">${App.myPoints().map(p=>{const s2=App.openShift(p.id);const r=App.periodStats(d0,tom,p.id);return `<div class="lrow"><span><b>${esc(p.name)}</b><small>${r.count} чеков${s2?" · наличных "+money(App.shiftTotals(s2).expectedCash):""}</small></span><span class="row-f"><b class="num">${money(r.rev)}</b><span class="pill ${s2?"ok":"mute"}">${s2?"смена открыта":"закрыта"}</span></span></div>`}).join("")||'<div class="empty sm">Точек нет. Добавьте их в настройках</div>'}</div></section>`}
    </div>
    <div class="grid g2">
      <section class="card"><div class="card-h"><h2>Последние продажи</h2><a class="btn sm" href="#sales">Все</a></div>
        <div class="list-mini">${App.sortDesc(S.sales).slice(0,6).map(App.saleMini).join("")||'<div class="empty sm">Продаж нет</div>'}</div></section>
      <section class="card"><div class="card-h"><h2>Внимание</h2></div>
        <div class="list-mini">
          ${waitParts.map(r=>`<button data-act="openRepair" data-id="${esc(r.id)}"><span>${esc(r.num)} ждёт запчасть<small>${esc(r.device)}</small></span>${App.statusPill(r.status)}</button>`).join("")}
          ${stored.map(r=>`<button data-act="openRepair" data-id="${esc(r.id)}"><span>${esc(r.num)} не забирают<small>готов с ${App.dt(r.readyAt)}</small></span><span class="pill warn">хранение</span></button>`).join("")}
          ${S.docs.filter(d=>d.status==="draft").map(d=>`<button data-act="openDoc" data-id="${esc(d.id)}"><span>${esc(App.DOCT[d.type].one)} ${esc(d.num)} не проведён<small>${App.dt(d.createdAt)}</small></span><span class="pill mute">черновик</span></button>`).join("")}
          ${bd.map(c=>`<button data-act="openClient" data-id="${esc(c.id)}"><span>День рождения: ${esc(c.name)}<small>${esc(c.phone)}</small></span><span class="pill ok">сегодня</span></button>`).join("")}
          ${!waitParts.length&&!stored.length&&!bd.length&&!S.docs.some(d=>d.status==="draft")?'<div class="empty sm">Всё спокойно</div>':""}
        </div></section>
    </div>`;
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
    if(i%2===days.length%2||last)g+=`<text x="${x+(bw-6)/2}" y="${H-6}" text-anchor="middle">${d.getDate()}</text>`});
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Выручка по дням">${g}</svg>`;
};
ACT.lowStock=()=>{Object.assign(App.ui.sf,{avail:"low",cat:""});location.hash="stock";App.render()};

/* ======================= КАССА ======================= */
App.pos={cart:[],phone:"",name:"",discPct:0,discSum:0,tiDev:"",tiAmt:0,tiImei:"",whId:null,manualPct:false};
const P=App.pos;
App.pointWhOpts=()=>{const p=App.point();const ws=App.whs().filter(w=>p&&w.pointId===p.id);return (ws.length?ws:App.whs()).map(w=>[w.id,w.name])};
const POS_WAREHOUSE_ERROR="Для точки нужен действующий склад кассы";
const POS_WAREHOUSE_CHANGED="Точка или склад изменились. Откройте оплату заново";
const posWh=(point=App.point())=>{
  const warehouse=App.byId("warehouses",point?.cashWh);
  return warehouse&&warehouse.active!==false&&warehouse.pointId===point.id?warehouse.id:null;
};
/* выручка точки за сегодня: продажи минус возвраты, по способам оплаты */
App.posToday=pid=>{const now=new Date(),r={cash:0,non:0,n:0,ret:0,debt:0};
  S.sales.filter(x=>x.pointId===pid&&App.sameDay(x.createdAt,now)).forEach(x=>{r.n++;(x.payments||[]).forEach(p=>{if(p.method==="cash")r.cash+=p.amount;else if(p.method==="debt")r.debt+=p.amount;else r.non+=p.amount})});
  S.returns.filter(x=>App.sameDay(x.createdAt,now)&&((App.byId("sales",x.saleId)||{}).pointId===pid)).forEach(x=>{r.ret+=x.amount;if(x.method==="cash")r.cash-=x.amount;else r.non-=x.amount});
  r.total=r.cash+r.non;return r};
function posToday(){const pt=App.point();if(!pt)return "";const t=App.posToday(pt.id),sh=App.openShift(),open=!!App.ui.posTodayOpen;
  const nw=t.n%10===1&&t.n%100!==11?"чек":t.n%10>=2&&t.n%10<=4&&(t.n%100<10||t.n%100>=20)?"чека":"чеков";
  return `<div class="totbox todaybox ${open?"open":""}"><button class="fsh" data-act="posTodayT" aria-expanded="${open}"><span class="ft">Сегодня</span><span class="fsum">получено ${money(t.total)} · нал. ${money(t.cash)} · безнал ${money(t.non)}${t.debt?" · в долг "+money(t.debt):""}</span><span class="car"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transform:rotate(${open?180:0}deg);transition:transform .15s"><path d="M6 9l6 6 6-6"/></svg></span><span class="totbtn">${open?"Свернуть":"Развернуть"}</span></button>
    ${open?`<div class="tb-body"><div class="tb-h muted">${esc(pt.name)} · ${t.n} ${nw}${t.ret?" · возвраты "+money(t.ret):""}${t.debt?" · продано в долг "+money(t.debt):""}</div>
    <div class="tb-row"><div><span>Наличные</span><b>${money(t.cash)}</b>${sh?`<small>в ящике ${money(App.shiftTotals(sh).expectedCash)}</small>`:""}</div><div><span>Безналичные</span><b>${money(t.non)}</b><small>карта, СБП, перевод</small></div><div class="tb-tot"><span>Всего</span><b>${money(t.total)}</b></div></div></div>`:""}</div>`}
ACT.posTodayT=()=>{App.ui.posTodayOpen=!App.ui.posTodayOpen;App.render()};
/* проверки чека перед оплатой: цена, trade-in */
function posCheck(){
  const z=P.cart.find(i=>!(num(i.price)>0));if(z)return App.can("price")?"Укажите цену «"+z.name+"» в чеке":"У «"+z.name+"» не указана цена — попросите управляющего поставить цену";
  const ti=num(P.tiAmt),dev=String(P.tiDev||"").trim(),code=String(P.tiImei||"").trim();
  if(ti<0)return "Зачёт trade-in не может быть меньше нуля";
  if(dev&&!(ti>0))return "Укажите сумму зачёта trade-in";
  if((ti>0||code)&&!dev)return "Укажите устройство, принятое в trade-in";
  if(code){const e=/^\d+$/.test(code)?(code.length!==15?"IMEI trade-in — 15 цифр":App.luhnOk&&!App.luhnOk(code)?"IMEI trade-in с ошибкой: не сходится контрольная цифра":""):(/^[A-Za-z0-9]{8,14}$/.test(code)?"":"Серийный номер trade-in: 8–14 латинских букв и цифр");if(e)return e}
  const t=posTotals(),sub=t.sub-t.disc;
  if(t.disc>t.sub)return "Скидка больше суммы чека";
  if(ti>sub)return "Зачёт trade-in ("+money(ti)+") больше суммы покупки ("+money(sub)+"). Уменьшите зачёт или оформите устройство через «Выкуп»";
  return ""}

/* отложенные чеки: хранятся в этом браузере, по точке */
const parkKey=()=>"icase_parked_"+((App.point()||{}).id||"");
const parked=()=>{try{const list=JSON.parse(localStorage.getItem(parkKey())||"[]");return Array.isArray(list)?list:[]}catch(e){return []}};
const parkSave=l=>{try{localStorage.setItem(parkKey(),JSON.stringify(l));return true}catch(e){App.toast("Не удалось сохранить отложенный чек в браузере");return false}};
function pilotParkedHtml(){const l=parked();if(!l.length)return "";
  return `<div class="parked"><span class="muted">Отложены:</span>${l.map(x=>`<span class="chip"><button type="button" class="linklike" data-act="posResume" data-id="${esc(x.id)}" title="Вернуть в кассу">${esc(x.name||x.phone||"чек")} · ${money(x.total)} · ${App.tm?App.tm(x.at):new Date(x.at).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"})}</button><button type="button" class="linklike" data-act="posParkDel" data-id="${esc(x.id)}" aria-label="Удалить отложенный чек">×</button></span>`).join("")}</div>`}
function parkSnapshot(){
  const at=Date.now();
  const state=JSON.parse(JSON.stringify({cart:P.cart,phone:P.phone,name:P.name,discPct:P.discPct,discSum:P.discSum,tiDev:P.tiDev,tiAmt:P.tiAmt,tiImei:P.tiImei,manualPct:P.manualPct}));
  return {id:App.uid("park"),at,by:App.me.id,name:P.name,phone:P.phone,total:posTotals().total,state};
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
ACT.posPark=()=>{
  if(!P.cart.length)return;
  if(!parkSave([parkSnapshot(),...parked()]))return false;
  ACT.posClear();App.toast("Чек отложен. Его можно вернуть в разделе «Чек»");
  requestAnimationFrame(()=>{if(App.ui.view==="pos")$("#posQ")?.focus({preventScroll:true})});
  return true;
};
ACT.posAskResume=id=>{
  if(!parked().some(x=>x.id===id))return;
  if(!P.cart.length){ACT.posResume(id);return}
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
  const rest=l.filter(y=>y.id!==id);
  if(P.cart.length)rest.unshift(parkSnapshot());
  const st=x.state;let lost=0;
  st.cart=st.cart.filter(i=>{if(i.unitId){const u=App.byId("units",i.unitId);if(!u||u.status!=="in_stock"){lost++;return false}}if(i.productId&&!App.byId("products",i.productId)){lost++;return false}return true});
  if(!parkSave(rest))return false;
  Object.assign(P,st);App.ui.posCustQ="";
  const message=lost?"Чек восстановлен частично: отсутствующих позиций — "+lost+". Проверьте сумму.":"";
  App.ui.posParkNotice=message?{scope:parkKey(),text:message}:null;
  if(!App.workflowPilot?.())App.ui.posStep="cart";
  App.schedule();App.toast(message||"Чек возвращён в кассу");
  if(!App.workflowPilot?.())requestAnimationFrame(()=>{if(App.ui.view==="pos")$("#pos-panel-cart")?.focus({preventScroll:true})});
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
  if(!parkSave(parked().filter(y=>y.id!==id)))return;
  App.closeModal();App.schedule();
  requestAnimationFrame(()=>{if(App.ui.view==="pos")($("#pos-panel-cart [data-act=posAskResume]")||$("#pos-panel-cart"))?.focus({preventScroll:true})});
};
/* F2 — поиск, F4 — отложить чек, F8 — наличные, F9 — карта / СБП */
document.addEventListener("keydown",e=>{
  if(App.ui.view!=="pos"||!["F2","F4","F8","F9"].includes(e.key)||!$("#scrim").hidden||document.querySelector(".camscrim"))return;
  e.preventDefault();
  if(e.key==="F2"){
    const q=$("#posQ");
    if(q&&!q.getClientRects().length)ACT.posStep("catalog");
    $("#posQ")?.focus();
  }
  if(e.key==="F4")ACT.posPark();
  if(e.key==="F8")ACT.posPay("cash");
  if(e.key==="F9")ACT.posPay("noncash");
});
ACT.posParkDel=id=>{parkSave(parked().filter(y=>y.id!==id));App.schedule()};

/* подсказка клиента по имени или телефону */
function custMatches(q){q=String(q||"").trim().toLowerCase();const d=q.replace(/\D/g,"");if(q.length<2&&d.length<3)return [];
  return S.customers.filter(c=>!c.mergedInto&&((d.length>=3&&App.phoneKey(c.phone).includes(d))||(q.length>=2&&/[a-zа-яё]/i.test(q)&&String(c.name||"").toLowerCase().includes(q)))).slice(0,6)}
function custBox(){const q=App.ui.posCustQ||"",m=custMatches(q);
  return `<div class="pick custpick" id="posCustPick" ${m.length?"":"hidden"}>${m.map(c=>`<button type="button" data-act="posCustPick" data-id="${esc(c.id)}"><span>${esc(c.name)}<small> · ${esc(c.phone?App.fmtPhone(c.phone):"без телефона")}${num(c.discount)?" · скидка "+num(c.discount)+"%":""}</small></span></button>`).join("")}</div>`}
ACT.posCustPick=id=>{App.ui.posCustQ="";const c=App.cust(id);if(!c)return;P.phone=c.phone||"";P.name=c.name||"";if(!P.manualPct)P.discPct=num(c.discount);const b=document.getElementById("posCustPick");if(b)b.hidden=true;App.schedule()};

function posTotals(){
  const sub=P.cart.reduce((a,i)=>a+num(i.qty)*num(i.price)-num(i.disc),0);
  const disc=Math.round(sub*num(P.discPct)/100)+num(P.discSum);
  const total=Math.max(0,sub-disc-num(P.tiAmt));
  return{sub,disc,total};
}
const posSearchIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></svg>';
const posScanIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H4v4m12-4h4v4M4 17v4h4m12-4v4h-4M7 9v6m4-6v6m3-6v6m3-6v6"/></svg>';

function posQuickPick(products){
  const services=(S.services||[]).filter(x=>num(x.price)>0).slice(0,3);
  const goods=products.filter(p=>!p.trackSerial&&p.approval!=="pending_create"&&num(p.price)>0).slice(0,6-services.length);
  const item=(x,act,service)=>`<button type="button" class="btn" data-act="${act}" data-id="${esc(x.id)}" title="${esc(x.name)}"><span>${esc(x.name)}</span><b>${money(x.price)}</b>${service?'<small>Услуга</small>':""}</button>`;
  return services.length||goods.length?`<section class="pos-favorites" aria-label="Быстрый выбор"><h2>Быстрый выбор</h2><div class="pos-favorite-grid">${services.map(x=>item(x,"posQuickService",true)).join("")}${goods.map(x=>item(x,"posAdd",false)).join("")}</div></section>`:"";
}

// One unresolved classic checkout per cashier in this browser. Persist before
// the first RPC; recovering never creates another attempt ID or calls a bank.
function checkoutKey(){return App.me.id?"icase_checkout_v1:"+App.me.id:null}
function pendingCheckout(key=checkoutKey()){
  if(!key)return null;
  try{
    const raw=localStorage.getItem(key);if(!raw)return null;
    const p=JSON.parse(raw),id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    return p?.args&&id.test(p.args.p_request||"")&&p.args.p_point&&p.args.p? p:{broken:true};
  }catch(e){return {broken:true}}
}
function pendingCard(p){
  return p.broken
    ?'<div class="banner err" role="alert">Не удалось прочитать сохранённый чек. Не повторяйте оплату; попросите управляющего сверить чек и терминал.</div>'
    :'<section class="card pos-recovery" aria-label="Незавершённый чек"><h2>Проверьте результат продажи</h2><p>Чек отправлялся, но результат неизвестен. Не повторяйте оплату на терминале.</p><button class="btn pri" data-act="posRecovery">Проверить результат</button></section>';
}
function recoveryDialog(p,state="unknown",reason=""){
  const options=state==="missing";
  App.openModal(App.head("Проверка продажи")+
    `<p role="status">${options?"Чек пока не найден в CRM. Сверьте оплату на терминале, если она была.":"Результат пока не подтверждён. Не повторяйте оплату на терминале."}</p>
      ${reason?`<p class="bad">${esc(reason)}</p>`:""}
      <div class="acts"><button class="btn" data-act="close">Закрыть</button>
      ${options?'<button class="btn danger" data-act="posCancelPending">Отменить только непроведённый чек</button><button class="btn pri" data-act="posRetryPending">Завершить тот же чек</button>'
        :'<button class="btn pri" data-act="posCheckPending">Проверить результат</button>'}</div>`);
}
function clearPending(key,p){
  const current=pendingCheckout(key);
  if(current?.args?.p_request===p.args.p_request)localStorage.removeItem(key);
}
async function doneCheckout(key,p,id){
  // A failed data refresh does not turn a confirmed sale into a retry.
  try{clearPending(key,p)}catch(e){/* The persisted attempt can only find the same receipt. */}
  if(key!==checkoutKey())return;
  ACT.posClear();App.closeModal();
  try{await App.reload(["sales","products","cashops","units","debts","bonusops","deals","movements","log"])}catch(e){/* result known */}
  const debt=p.args.p.p_payments?.filter(x=>x.method==="debt").reduce((n,x)=>n+num(x.amount),0);
  if(p.args.p_bonus)App.toast("Списано бонусов: "+p.args.p_bonus);
  if(debt)App.toast("В долг: "+money(debt));
  if(App.byId("sales",id))App.saleDone(id,p.change||0);
  else App.toast("Продажа проведена. Чек доступен в разделе «Продажи».");
}
let recoveryBusy=false;
async function resolveCheckout(action,btn){
  const key=checkoutKey(),p=pendingCheckout(key);
  if(recoveryBusy||!p||p.broken||!App.can("sale"))return;
  if(action==="cancel"&&!App.confirm2(btn,"Нажмите ещё раз: будет отменена только непроведённая попытка в CRM. Сверьте терминал отдельно."))return;
  recoveryBusy=true;if(btn)btn.disabled=true;
  try{
    const args={p_point:p.args.p_point,p_request:p.args.p_request};
    const res=action==="retry"
      ?{state:"committed",sale_id:await App.api.rpc("create_pos_sale_once",p.args)}
      :await App.api.rpc(action==="cancel"?"pos_checkout_cancel_pending":"pos_checkout_result",args);
    if(res?.state==="committed"&&res.sale_id)return await doneCheckout(key,p,res.sale_id);
    if(key!==checkoutKey())return;
    if(res?.state==="cancelled"){
      clearPending(key,p);App.closeModal();
      try{await App.reload(["points","warehouses"])}catch(e){/* cancel already known */}
      App.render();return App.toast("Непроведённая попытка отменена");
    }
    recoveryDialog(p,res?.state==="missing"?"missing":"unknown");
  }catch(e){if(key===checkoutKey())recoveryDialog(p,"unknown",e.message||"Не удалось связаться с CRM.")}
  finally{recoveryBusy=false;if(btn?.isConnected)btn.disabled=false}
}
ACT.posRecovery=(_,btn)=>resolveCheckout("check",btn);
ACT.posCheckPending=ACT.posRecovery;
ACT.posRetryPending=(_,btn)=>resolveCheckout("retry",btn);
ACT.posCancelPending=(_,btn)=>resolveCheckout("cancel",btn);
window.addEventListener("storage",e=>{
  if(e.key===checkoutKey()&&App.ui.view==="pos"&&!App.workflowPilot?.())App.schedule();
});

TITLES.pos="Касса";
VIEWS.pos={
  ownSearch:true,
  actions(){const sh=App.openShift();return sh||(!App.workflowPilot?.()&&!App.can("shift"))?"":`<button class="btn pri" data-act="openShiftDlg">Открыть смену</button>`},
  render(){
    const pending=!App.workflowPilot?.()&&pendingCheckout();if(pending)return pendingCard(pending);
    const point=App.point(),sh=App.openShift(),wh=posWh(point),t=posTotals(),c=App.findCustomerByPhone(P.phone);
    const st=App.settings();
    if(!point)return '<div class="card empty">Нет торговых точек. Владелец добавляет их в «Настройки → Точки и склады».</div>';
    const shiftBar=sh?`<div class="shiftbar ok"><i class="dot ok" aria-hidden="true"></i><b>Смена ${esc(sh.num)}</b> открыта ${App.dtt(sh.openedAt)} · ${esc(App.nameOf(sh.openedBy))} · наличных в кассе ≈ <b>${money(App.shiftTotals(sh).expectedCash)}</b>${!App.sameDay(sh.openedAt,new Date())?' <span class="pill warn">открыта не сегодня, закройте её</span>':""}</div>`
      :`<div class="shiftbar ${st.requireShift?"bad":""}"><b>Смена закрыта.</b> ${st.requireShift?"Продажи и наличные операции недоступны, пока смена не открыта.":"Продажи без смены разрешены настройками, но наличные операции требуют смены."}</div>`;
    const inStock=S.products.filter(p=>!p.archived&&App.qtyIn(p,wh)>0).sort((a,b)=>App.catName(a).localeCompare(App.catName(b))||String(a.name).localeCompare(b.name));
    const groups=Object.create(null);inStock.forEach(p=>{const k=App.catName(p);(groups[k]=groups[k]||[]).push(p)});
    const wide=App.posWide(),lo=App.ui.posListOpen||wide,nPos=P.cart.reduce((a,i)=>a+num(i.qty),0);

    const pilot=App.workflowPilot?.();
    const step=App.ui.posStep||"catalog";
    const shiftBlocksPayment=!pilot&&!sh&&st.requireShift;
    const paymentDisabled=wh&&P.cart.length?"":"disabled";
    const parkedCount=pilot?0:parked().length;
    const steps=[["catalog","Каталог"],["cart","Чек"+(nPos?" · "+nPos:"")],["pay","Расчёт"]];
    const clientPanel=`<div class="posclient">
          <div class="pos-customer-search">${posSearchIcon}${App.inp("posCustQ",App.ui.posCustQ||"","search","Поиск клиента",'aria-label="Поиск клиента по имени или телефону" autocomplete="off" data-nodirty')}${custBox()}</div>
          ${App.inp("posPhone",P.phone,"tel","Телефон клиента",'data-pos="phone" aria-label="Телефон клиента" autocomplete="off"')}
          <details class="pos-client-more" id="posClientMore"><summary>Добавить клиента <span aria-hidden="true">+</span></summary>
            ${App.fld("posName","Имя",App.inp("posName",P.name,"text","Как обращаться",'data-pos="name" autocomplete="off"'))}
          </details>
          ${c?`<div class="hint ${c.blacklisted?"bad":"ok"}">${c.blacklisted?'<span class="pill bad">Чёрный список</span> '+esc(c.blackReason||"")+" · ":""}${esc(c.name)}${num(c.discount)?" · скидка "+num(c.discount)+"%":""}${App.bonusOn&&App.bonusOn()?" · бонусов "+App.bonusBal(c.id):""}</div>`:App.phoneKey(P.phone).length===10?'<div class="hint">Новый клиент добавится при продаже</div>':""}
        ${pilot&&c?`<button class="btn" data-act="openClient" data-id="${esc(c.id)}">Карточка клиента</button>
          ${S.preorders.filter(o=>o.customerId===c.id&&o.status==="arrived"&&o.pointId===App.point()?.id).map(o=>`<button class="chip warn" data-act="pzOpen" data-id="${esc(o.id)}">Забрать предзаказ ${esc(o.num)}</button>`).join("")}
          ${S.repairs.filter(r=>r.customerId===c.id&&r.status==="ready"&&r.pointId===App.point()?.id).map(r=>`<button class="chip ok" data-act="openRepair" data-id="${esc(r.id)}">Забрать ремонт ${esc(r.num)}</button>`).join("")}`:""}
        </div>`;
    return `${sh?"":shiftBlocksPayment?'<div class="pos-shift-notice"><b>Смена закрыта.</b> Чек можно собрать.</div>':shiftBar}
    ${wh?"":`<div class="pos-shift-notice" role="status"><b>${POS_WAREHOUSE_ERROR}.</b> ${App.can("settings")?"Укажите склад в «Настройки → Точки и склады».":"Попросите управляющего назначить склад."}</div>`}
    <nav class="pos-steps${pilot?"":" pos-steps-standard"}" aria-label="Шаги продажи">${steps.map(([key,title])=>`<button type="button" class="btn" id="pos-step-${key}" aria-controls="pos-panel-${key}" aria-pressed="${step===key}" data-act="posStep" data-id="${key}">${title}${key==="cart"&&parkedCount?`<small>Отложено: ${parkedCount}</small>`:""}</button>`).join("")}</nav>
    <div class="pos pos-checkout${pilot?"":" pos-checkout-standard"}" data-step="${step}">
      <section class="pos-catalog" id="pos-panel-catalog" aria-label="Товары и услуги" tabindex="-1">
        ${pilot?"":`<div class="pos-panel-head"><h2>Каталог</h2><span>${inStock.length} в наличии</span></div>`}
        <div class="pos-search">
          <div class="pos-search-field">${posSearchIcon}<input id="posQ" type="search" autocomplete="off" placeholder="${pilot?"Товар, IMEI, заказ, телефон":"Товар или код"}" value="${esc(App.ui.posSearch||"")}" aria-label="Поиск товара по названию, штрихкоду или IMEI" title="F2 — поиск товара"><div class="pick" id="posPick" hidden></div></div>
          <button type="button" class="btn pos-custom" data-act="posCustom">+ Своя услуга</button>
          <button type="button" class="btn pos-scan" data-act="camScan" data-id="posQ" aria-label="Сканировать штрихкод или IMEI">${posScanIcon}</button>
        </div>
        ${posQuickPick(inStock)}
        <div class="plist ${lo?"open":""} ${wide?"inline":""}" id="plist">
          <button type="button" class="pl-trig" data-act="posListT" aria-expanded="${!!lo}" ${wide?"hidden":""}><span class="pl-ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg></span><span class="pl-t">Выбрать из списка</span><span class="pl-n">${inStock.length} в наличии</span><svg class="pl-car" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
          ${lo?`<div class="pl-pop">
            <div class="pl-head">${wide?"":'<input type="search" id="plQ" placeholder="Фильтр по названию" autocomplete="off" data-nodirty aria-label="Фильтр списка">'}
              <div class="chips">${[["","Все"],...[...new Set(Object.keys(groups).map(g=>g.split(" / ")[0]))].map(g=>[g,g])].map(([k,l])=>`<button type="button" class="chip ${k?"":"on"}" data-plg="${esc(k)}">${esc(l)}</button>`).join("")}</div></div>
            <div class="pl-body">${inStock.length?Object.keys(groups).map(g=>`<div class="pl-grp" data-g="${esc(g)}"><div class="pl-gh">${esc(g)}<span>${groups[g].length}</span></div>${groups[g].map(p=>{const q=App.qtyIn(p,wh);return `<button type="button" class="pl-row" data-act="posPickL" data-id="${esc(p.id)}" data-s="${esc([p.name,p.brand,p.sku,p.barcode,p.serial].filter(Boolean).join(" ").toLowerCase())}">
                <span class="pl-nm"><b>${esc(p.name)}</b><small>${[p.brand?esc(p.brand):"",p.condition&&p.condition!=="Новый"?`<span class="pill warn">${esc(p.condition)}</span>`:"",p.trackSerial?`<span class="pill info">${App.codeLbl(p)}</span>`:"",`<span class="pl-q ${q<=num(p.minQty)?"low":""}">${q} шт.</span>`].filter(Boolean).join(" ")}</small></span>
                <span class="pl-pr">${money(p.price)}</span><span class="pl-add" aria-hidden="true">+</span></button>`}).join("")}</div>`).join("")+'<div class="pl-empty" hidden>Ничего не найдено</div>':'<div class="pl-empty">На этом складе нет товаров в наличии</div>'}</div>
          </div>`:""}
        </div>

      </section>
      <section class="card cartcard ${P.cart.length?"":"is-empty"}" id="pos-panel-cart" aria-label="Чек" tabindex="-1">
        <div class="card-h"><h2>Чек</h2><span class="row-f">${P.cart.length?`<button class="btn sm ghost" data-act="posPark" title="Отложить чек (F4)">Отложить</button><button class="btn sm ghost danger" data-act="${pilot?"posClear":"posAskClear"}" aria-label="Очистить чек" title="Очистить чек">${App.ico("x","sm")}</button>`:""}</span></div>
        ${pilot?pilotParkedHtml():parkedHtml()}
        <div class="clist">
        ${P.cart.length?P.cart.map((i,k)=>{const p=App.byId("products",i.productId);const below=p&&num(i.price)-num(i.disc)/Math.max(1,num(i.qty))<num(i.unitId?i.cost:p.cost);
          const qtyDisabled=i.productId&&!wh?"disabled":"";
          return `<div class="cline ${num(i.price)>0?"":"noprice"}"><div class="cl-top">
            <div class="cl-name"><b>${esc(i.name)}${num(i.price)>0?"":' <span class="pill bad">нет цены</span>'}${i.productId?"":` <span class="pill ${i.kind==="goods"?"":"info"}">${i.kind==="goods"?"вне каталога":"услуга"}</span>`}</b>
              ${i.serial?'<span class="sub">'+App.codeLbl(i.productId)+" "+esc(i.serial)+(i.battery!=null&&i.battery!==""?" · АКБ "+i.battery+"%":"")+"</span>":""}${below?'<span class="sub bad">ниже закупки</span>':""}</div>
            <div class="pos-line-actions"><div class="cl-q">${i.serial?'<span class="muted">1 шт.</span>':`<button type="button" class="btn sm" data-act="posQty" data-id="${k}|-1" aria-label="Уменьшить количество" ${qtyDisabled}>−</button><input type="number" min="1" value="${num(i.qty)}" data-cart="${k}" data-f="qty" id="cq${k}" inputmode="numeric" aria-label="Количество" ${qtyDisabled}><button type="button" class="btn sm" data-act="posQty" data-id="${k}|1" aria-label="Увеличить количество" ${qtyDisabled}>+</button>`}</div>
            <button type="button" class="btn sm ghost danger" data-act="posDel" data-id="${k}" aria-label="Убрать из чека">${App.ico("x","sm")}</button></div>
          </div>
          <div class="pos-line-bottom"><details class="pos-line-edit" id="posEdit${esc(i.line||k)}" ${!num(i.price)&&App.can("price")?"open":""}>
            <summary>${App.can("price")?"Цена и скидка":"Скидка позиции"}</summary>
            <div class="pos-line-fields">${App.can("price")?`<label>Цена, ₽<input type="number" min="0" value="${num(i.price)}" data-cart="${k}" data-f="price" id="cp${k}"></label>`:""}
            <label>Скидка, ₽<input type="number" min="0" value="${num(i.disc)||""}" data-cart="${k}" data-f="disc" id="cd${k}" placeholder="0"></label></div>
          </details><b class="pos-line-total">${money(num(i.qty)*num(i.price)-num(i.disc))}</b></div></div>`}).join(""):'<div class="empty">Чек пуст</div>'}
        </div>
        ${pilot?"":`<div class="pos-cart-next">
          ${nPos?`<span>Итого <b>${money(t.total)}</b></span><button class="btn pri" data-act="posStep" data-id="pay">К расчёту</button>`:'<button class="btn" data-act="posStep" data-id="catalog">Перейти в каталог</button>'}
        </div>`}
      </section>
      <section class="card settlement" id="pos-panel-pay" aria-label="Клиент и расчёт" tabindex="-1">
        <h2>Клиент и расчёт</h2>
        ${clientPanel}
        <div class="pos-payment">
                <details class="more" id="posMore" ${P.discPct||P.discSum||P.tiDev||P.tiImei||P.tiAmt?"open":""}><summary>Скидка на чек и trade-in</summary>
          <div class="form">
            ${App.fld("posPct","Скидка, %",App.inp("posPct",P.discPct||"","number","0",'data-pos="discPct"'))}
            ${App.fld("posDsum","Скидка, ₽",App.inp("posDsum",P.discSum||"","number","0",'data-pos="discSum"'))}
            ${App.fld("posTiI","Trade-in: IMEI или серийный номер",App.inp("posTiI",P.tiImei,"text","сканируйте — модель подставится",'data-pos="tiImei" autocomplete="off" class="mono"'),"full")}
            ${App.fld("posTi","Trade-in: устройство",App.inp("posTi",P.tiDev,"text","iPhone 11 64 ГБ",'data-pos="tiDev"'))}
            ${App.fld("posTiA","Trade-in: зачёт, ₽",App.inp("posTiA",P.tiAmt||"","number","0",'data-pos="tiAmt"'))}
          </div></details>
        ${t.disc||num(P.tiAmt)?`<div class="sumlines"><span>Товары</span><span>${money(t.sub)}</span>${t.disc?`<span>Скидка</span><span>−${money(t.disc)}</span>`:""}${num(P.tiAmt)?`<span>Trade-in</span><span>−${money(P.tiAmt)}</span>`:""}</div>`:""}
        <div class="pos-total-row"><span>Итого к оплате</span><b id="posTotal">${money(t.total)}</b><small>${App.nw(nPos,"товар","товара","товаров")}</small></div>
        ${shiftBlocksPayment?`<div class="pos-shift-block">
          <div><strong>Оплата после открытия смены</strong><p>${App.can("shift")?"Позиции и данные клиента останутся в чеке.":"Попросите ответственного открыть смену."}</p></div>
          ${App.can("shift")?'<button type="button" class="btn pri" data-act="openShiftDlg">Открыть смену</button>':""}
        </div>`:`<div class="pos-payment-buttons">
          <button class="btn pri pos-cash" data-act="posPay" data-id="cash" ${paymentDisabled}>Наличные <kbd>F8</kbd></button>
          <button class="btn pri pos-noncash" data-act="posPay" data-id="noncash" ${paymentDisabled}>Карта / СБП <kbd>F9</kbd></button>
          <button class="btn pos-split" data-act="posPay" data-id="split" ${paymentDisabled}>Смешанная оплата</button>
        </div>`}
        </div>
      </section>
    </div>
    ${pilot&&P.cart.length?`<div class="paybar"><span class="pb-n">${App.nw(nPos,"товар","товара","товаров")}</span><b>${money(t.total)}</b><button class="btn pri" data-act="posPay" ${paymentDisabled}>Оплата</button></div>`:""}
    ${pilot?'<details class="shift-tools" id="shiftTools"><summary class="btn">Операции смены и итоги</summary><div>':""}
    ${posToday()}
    ${sh?`<div class="shiftbottom">${shiftBar}<div class="sb-acts"><button class="btn" data-act="cashMove" data-id="in">Внесение</button>${App.can("cashout")?'<button class="btn" data-act="cashMove" data-id="out">Изъятие</button>':""}<button class="btn" data-act="xReport">X-отчёт</button><button class="btn" data-act="closeShift">Закрыть смену</button></div></div>`:""}${pilot?"</div></details>":""}`;
  },
  after(){
    const box=$("#plist"), mainSearch=$("#posQ"), listSearch=$("#plQ");
    App.productPicker("posQ","posPick",{wh:posWh,inStock:false,onPick:(p,u)=>{
      App.ui.posSearch="";
      mainSearch.dispatchEvent(new Event("input"));
      posAdd(p.id,u);
    }});
    mainSearch?.addEventListener("input",()=>{App.ui.posSearch=mainSearch.value});
    mainSearch?.closest(".pos-search-field").addEventListener("focusout",e=>{
      if(!e.currentTarget.contains(e.relatedTarget))$("#posPick").hidden=true;
    });
    mainSearch?.addEventListener("focus",()=>{if(mainSearch.value)mainSearch.dispatchEvent(new Event("input"))});
    if(box&&(App.ui.posListOpen||App.posWide())){
      const q=listSearch||mainSearch,body=box.querySelector(".pl-body");
      let grp=App.ui.plGrp||"";
      if(listSearch)listSearch.value=App.ui.plQ||"";
      const apply=()=>{
        const words=q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        let any=false;
        box.querySelectorAll(".pl-grp").forEach(g=>{
          let n=0;
          g.querySelectorAll(".pl-row").forEach(r=>{
            const ok=(!grp||g.dataset.g===grp||g.dataset.g.startsWith(grp+" / "))&&words.every(w=>r.dataset.s.includes(w));
            r.hidden=!ok;
            if(ok)n++;
          });
          g.hidden=!n;
          if(n)any=true;
        });
        const empty=box.querySelector(".pl-empty");
        if(empty&&box.querySelector(".pl-grp"))empty.hidden=any;
      };
      const chips=box.querySelectorAll("[data-plg]");
      if(grp&&![...chips].some(c=>c.dataset.plg===grp))grp=App.ui.plGrp="";
      const syncChips=()=>chips.forEach(c=>{
        const active=c.dataset.plg===grp;
        c.classList.toggle("on",active);
        c.setAttribute("aria-pressed",active);
      });
      chips.forEach(c=>c.addEventListener("click",()=>{
        grp=App.ui.plGrp=c.dataset.plg;
        syncChips();apply();
        body.scrollTop=0;
      }));
      syncChips();apply();
      body.scrollTop=App.ui.posListScroll||0;
      body.addEventListener("scroll",()=>{App.ui.posListScroll=body.scrollTop});
      q.addEventListener("input",()=>{
        if(listSearch)App.ui.plQ=q.value;
        apply();
        body.scrollTop=0;
      });
      q.addEventListener("keydown",e=>{
        if(e.key!=="Escape")return;
        if(listSearch){App.ui.posListOpen=false;App.render();$("#plist .pl-trig")?.focus()}
        else{
          q.value=App.ui.posSearch="";
          $("#posPick").hidden=true;
          apply();
        }
      });
      if(listSearch&&!App.ui._plFocus){App.ui._plFocus=1;setTimeout(()=>q.focus(),0)}
    }
    if(App.workflowPilot?.()&&mainSearch){
      const lookup=raw=>{
        const code=raw.trim().toUpperCase();
        if(!code||App.findByCode(code)||App.findUnit?.(code))return null;
        const here=App.point()?.id;
        const jobs=[[S.repairs.filter(r=>r.pointId===here),"openRepair"],[S.preorders.filter(o=>o.pointId===here),"pzOpen"],[S.siteorders,"openSO"]];
        for(const [list,action] of jobs){
          const record=list.find(x=>String(x.num||"").toUpperCase()===code);
          if(record)return {action,id:record.id,label:record.num};
        }
        const digits=code.replace(/[^0-9]/g,"");
        const customer=/^[+0-9() -]+$/.test(code)&&/^(?:[78]\d{10}|\d{10})$/.test(digits)&&App.findCustomerByPhone(code);
        if(customer)return {action:"posCustPick",id:customer.id,label:customer.name+" · "+App.fmtPhone(customer.phone)};
        const svc=S.services.find(x=>num(x.price)>0&&x.name.toUpperCase()===code);
        return svc?{action:"posQuickService",id:svc.id,label:svc.name+" · "+money(svc.price)}:null;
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
    const customerSearch=$("#posCustQ");
    if(customerSearch){
      customerSearch.addEventListener("input",()=>{App.ui.posCustQ=customerSearch.value;App.schedule()});
      customerSearch.closest(".pos-customer-search").addEventListener("focusout",e=>{
        if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget)){
          App.ui.posCustQ="";
          customerSearch.value="";
          $("#posCustPick").hidden=true;
        }
      });
      customerSearch.addEventListener("keydown",e=>{
        if(e.key==="Escape"){App.ui.posCustQ="";customerSearch.value="";$("#posCustPick").hidden=true}
        if(e.key==="Enter"){const first=$("#posCustPick:not([hidden]) button");if(first){e.preventDefault();first.click()}}
      });
    }
    document.querySelectorAll("[data-pos]").forEach(el=>el.addEventListener("input",()=>{const f=el.dataset.pos;P[f]=["discPct","discSum","tiAmt"].includes(f)?num(el.value):el.value;
      if(f==="phone"){const c=App.findCustomerByPhone(P.phone);if(c){if(!P.name)P.name=c.name;if(!P.manualPct)P.discPct=num(c.discount)}}
      if(f==="discPct")P.manualPct=true;
      if(f==="whId"){P.cart=P.cart.filter(i=>{const p=App.byId("products",i.productId);if(i.unitId){const u=App.byId("units",i.unitId);return u&&u.status==="in_stock"&&u.whId===el.value}return p&&App.qtyIn(p,el.value)>=num(i.qty)});}
      App.schedule()}));
    document.querySelectorAll("[data-cart]").forEach(el=>el.addEventListener("input",()=>{
      const i=P.cart[+el.dataset.cart];if(!i)return;
      const v=num(el.value);
      if(el.dataset.f==="qty"&&i.productId){
        const wh=posWh();
        if(!wh){el.value=i.qty;return App.toast(POS_WAREHOUSE_ERROR)}
        const max=App.qtyIn(App.byId("products",i.productId),wh);
        i.qty=Math.max(1,Math.min(v||1,max));
        if(v>max)App.toast("На складе только "+max);
      }else if(el.dataset.f==="qty")i.qty=Math.max(1,v||1);
      else i[el.dataset.f]=Math.max(0,v);
      App.schedule();
    }));
  }
};
function posAdd(pid,unit){
  const p=App.byId("products",pid),wh=posWh();if(!p)return;
  if(!wh)return App.toast(POS_WAREHOUSE_ERROR);
  if(p.approval==="pending_create")return App.toast("«"+p.name+"» ещё не подтверждён управляющим — продать его нельзя");
  if(p.trackSerial){
    const add=u=>{
      if(posWh()!==wh)return App.toast("Склад изменился. Выберите экземпляр заново");
      if(P.cart.some(i=>i.unitId===u.id))return App.toast("Этот экземпляр уже в чеке");
      if(u.status!=="in_stock")return App.toast(App.codeLbl(u.productId)+" "+App.unitCode(u)+": "+(App.UNIT_ST[u.status]||[u.status])[0].toLowerCase());
      if(u.whId!==wh)return App.toast("Этот экземпляр на складе «"+App.whName(u.whId)+"» — сделайте перемещение");
      P.cart.push({line:App.uid("ln"),productId:pid,unitId:u.id,name:p.name,qty:1,price:App.unitPrice(u,p),cost:num(u.cost),disc:0,serial:App.unitCode(u),
        battery:u.batteryHealth,warranty:App.isDevice(p)?(num(p.warrantyMonths)||App.settings().deviceWarrantyMonths):num(p.warrantyMonths)});App.schedule()};
    if(unit&&typeof unit==="object"&&unit.id)return add(unit);
    return App.chooseUnit({productId:pid,wh,exclude:P.cart.map(i=>i.unitId).filter(Boolean),title:"Какой экземпляр продаём?",onPick:add});
  }
  const have=App.qtyIn(p,wh);
  if(have<=0){const o=App.whereElse(p,wh);App.toast("Нет на складе «"+App.whName(wh)+"»"+(o?". Есть: "+o+" — сделайте перемещение":""));return}
  const ex=P.cart.find(i=>i.productId===pid);
  if(ex){if(ex.qty>=have){App.toast("На складе только "+have);return}ex.qty++}
  else P.cart.push({line:App.uid("ln"),productId:pid,name:p.name,qty:1,price:num(p.price),cost:num(p.cost),disc:0,serial:p.serial||"",warranty:App.isDevice(p)?(num(p.warrantyMonths)||App.settings().deviceWarrantyMonths):num(p.warrantyMonths)});
  App.schedule();
}
ACT.posAdd=id=>posAdd(id);
ACT.posListT=()=>{App.ui.posListOpen=!App.ui.posListOpen;App.ui._plFocus=0;App.render()};
ACT.posPickL=id=>{if(App.workflowPilot?.()&&!App.posWide()){App.ui.posListOpen=false;App.render()}posAdd(id)};
/* произвольная позиция: услуга или товар, которого нет в справочнике (без списания со склада) */
const PC={kind:"service"};
ACT.posCustom=()=>{
  const svc=S.services||[],cost=App.can("cost");
  App.openModal(App.head("Позиция вне каталога")+`
    <div class="chips" style="margin-bottom:12px"><button class="chip ${PC.kind==="service"?"on":""}" data-act="pcKind" data-id="service">Услуга</button><button class="chip ${PC.kind==="goods"?"on":""}" data-act="pcKind" data-id="goods">Товар</button></div>
    <div class="form">
      ${App.fld("pcName","Название",App.inp("pcName","","text",PC.kind==="service"?"Например: наклейка плёнки":"Например: чехол без штрихкода",'list="pcSvc" autocomplete="off"'),"full")}
      <datalist id="pcSvc">${svc.map(x=>`<option value="${esc(x.name)}">${money(x.price)}</option>`).join("")}</datalist>
      ${App.fld("pcPrice","Цена, ₽",App.inp("pcPrice","","number","0"))}${App.fld("pcQty","Количество",App.inp("pcQty","1","number","1",'min="1"'))}
      ${cost?App.fld("pcCost","Себестоимость, ₽",App.inp("pcCost","","number","0")):""}${App.fld("pcWar","Гарантия, мес.",App.inp("pcWar","","number","0"))}
      ${PC.kind==="goods"?App.fld("pcSn","Серийный номер (если есть)",App.inp("pcSn","","text","",'autocomplete="off"'),"full"):""}
    </div>
    <p class="muted" style="margin:10px 0 0">Позиция попадёт в чек и выручку, но не спишется со склада${PC.kind==="goods"?". Если товар будет продаваться регулярно — заведите его в каталоге":""}.</p>
    <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="pcAdd">Добавить в чек</button></div>`);
  const nm=document.getElementById("pcName");
  nm.addEventListener("input",()=>{const x=svc.find(x=>x.name===nm.value);const pr=document.getElementById("pcPrice");if(x&&pr&&!pr.value)pr.value=x.price});
  setTimeout(()=>nm.focus(),0);
};
ACT.pcKind=k=>{PC.kind=k;ACT.posCustom()};
ACT.pcAdd=()=>{
  const name=App.val("pcName"),price=num(App.val("pcPrice")),qty=Math.max(1,Math.round(num(App.val("pcQty"))||1));
  if(!name)return App.toast("Укажите название");
  if(price<0)return App.toast("Цена не может быть отрицательной");
  P.cart.push({line:App.uid("ln"),productId:null,kind:PC.kind,name,qty,price,cost:num(App.val("pcCost")),disc:0,serial:App.val("pcSn").toUpperCase(),warranty:num(App.val("pcWar"))});
  App.closeModal();App.schedule();
};
ACT.posDel=k=>{P.cart.splice(+k,1);App.schedule()};
ACT.posQty=v=>{
  const [k,d]=v.split("|"),i=P.cart[+k];if(!i)return;
  const wh=i.productId?posWh():null;
  if(i.productId&&!wh)return App.toast(POS_WAREHOUSE_ERROR);
  let q=num(i.qty)+ +d;if(q<1)return ACT.posDel(k);
  if(i.productId){
    const max=App.qtyIn(App.byId("products",i.productId),wh);
    if(q>max){App.toast("На складе только "+max);if(max<1)return;q=max}
  }
  i.qty=q;App.schedule();
};
ACT.posClear=()=>{App.ui.posStep="catalog";App.ui.posCustQ="";App.ui.posParkNotice=null;Object.assign(P,{cart:[],phone:"",name:"",discPct:0,discSum:0,tiDev:"",tiAmt:0,tiImei:"",manualPct:false});App.schedule()};
ACT.posAskClear=()=>{
  if(!P.cart.length)return;
  App.openModal(App.head("Очистить чек?")+`
    <p>Позиции, данные покупателя и скидки будут удалены из текущего чека.</p>
    <div class="acts"><button class="btn" id="posKeepDraft" data-act="close">Оставить чек</button><button class="btn danger" data-act="posClearConfirmed">Очистить</button></div>`);
  $("#posKeepDraft")?.focus();
};
ACT.posClearConfirmed=()=>{
  App.closeModal();
  ACT.posClear();
  requestAnimationFrame(()=>{
    if(App.ui.view!=="pos")return;
    $("#main").scrollTop=0;
    $("#posQ")?.focus();
  });
};
ACT.posQuickService=id=>{
  const svc=App.byId("services",id);
  if(!svc||num(svc.price)<=0)return;
  P.cart.push({line:App.uid("ln"),productId:null,kind:"service",name:svc.name,qty:1,price:num(svc.price),cost:0,disc:0,warranty:0});
  App.schedule();
};
ACT.posStep=(key,trigger)=>{
  if(!["catalog","cart","pay"].includes(key)||App.ui.view!=="pos")return;
  App.ui.posStep=key;
  App.render();
  $("#main").scrollTop=0;
  if(trigger)$(trigger.closest(".pos-steps")?"#pos-step-"+key:"#pos-panel-"+key)?.focus({preventScroll:true});
};
ACT.posCat=id=>{App.ui.posCat=id;App.render()};
ACT.saleFor=id=>{const c=App.cust(id);ACT.posClear();P.phone=c.phone;P.name=c.name;P.discPct=num(c.discount);location.hash="pos";App.render()};

const PAYK=()=>Object.keys(App.PAY).concat(document.getElementById("pay_debt")?["debt"]:[]);
ACT.posPay=mode=>{
  if(!App.can("sale"))return App.toast("Нет права проводить продажи");
  if(pendingCheckout())return ACT.posRecovery();
  if(!P.cart.length)return;
  const point=App.point(),wh=posWh(point);
  if(!wh)return App.toast(POS_WAREHOUSE_ERROR);
  {const bad=posCheck();if(bad)return App.toast(bad)}
  const sh=App.openShift();if(!sh&&App.settings().requireShift)return App.toast("Сначала откройте смену");
  const t=posTotals();
  for(const i of P.cart){const p=App.byId("products",i.productId);if(p&&num(i.price)-num(i.disc)/Math.max(1,num(i.qty))<num(i.unitId?i.cost:p.cost)&&!App.can("belowCost"))return App.toast("«"+i.name+"» дешевле закупки: продать так может только управляющий")}
  const c=App.findCustomerByPhone(P.phone);
  const bal=c&&App.bonusOn&&App.bonusOn()?App.bonusBal(c.id):0,bmax=bal?Math.min(bal,Math.floor(t.total*num((App.settings().loyalty||{}).max_pay_pct||100)/100)):0;
  App.openModal(App.head("Оплата · "+money(t.total))+`
    ${bmax>0?`<div class="fbox bonusbox"><div class="fld"><label for="pay_bonus">Списать бонусы <small class="muted">есть ${bal}, можно до ${bmax}</small></label><div class="row-f">${App.inp("pay_bonus","","number","0",'min="0" max="'+bmax+'"')}<button class="btn sm" data-act="payBonusMax">Максимум</button></div></div></div>`:""}
    ${c&&c.blacklisted?`<div class="banner err">Клиент в чёрном списке: ${esc(c.blackReason||"без причины")}</div>`:""}
    <div class="paym">${Object.entries(App.PAY).map(([m,l])=>`<button type="button" class="paybtn" data-act="payOne" data-id="${m}">${l}</button>`).join("")}</div>
    <div class="paycash" id="payCash" hidden><div class="fld"><label for="payGot">Сколько дал клиент</label>${App.inp("payGot","","number","например 3000",'inputmode="numeric"')}
      <div class="qk" id="payNotes"></div></div><div class="fld"><label>Сдача</label><b id="payChange" class="big-n">—</b></div></div>
    <details class="paysplit" id="paySplit" ${mode==="split"?"open":""}><summary>Разделить оплату${App.phoneKey(P.phone).length===10?" или продать в долг":""}</summary>
    <div class="paygrid">${Object.entries(App.PAY).map(([m,l])=>`<div class="fld"><label for="pay_${m}">${l}</label><div class="row-f">${App.inp("pay_"+m,"","number","0")}<button class="btn sm" data-act="payAll" data-id="${m}">Всё</button></div></div>`).join("")}</div>
    ${App.phoneKey(P.phone).length===10?`<div class="paydebt"><div class="fld"><label for="pay_debt">В долг</label><div class="row-f">${App.inp("pay_debt","","number","0")}<button class="btn sm" data-act="payAll" data-id="debt">Всё</button></div></div>
      ${App.fld("payDue","Вернуть до",App.inp("payDue","","date"))}</div>`:`<p class="muted paydebt-hint">Продать в долг можно, если в чеке указан телефон покупателя.</p>`}</details>
    <div class="total"><span id="payLeftL">Выберите способ оплаты</span><b id="payLeft">${money(t.total)}</b></div>
    <div class="acts"><button class="btn" data-act="close">Назад</button><button class="btn pri" data-act="posConfirm" id="payOk" data-point="${esc(point.id)}" data-warehouse="${esc(wh)}">Провести продажу</button></div>`);
  const bon=()=>Math.max(0,Math.min(bmax,Math.round(num(App.val("pay_bonus")))));
  const upd=()=>{const paid=PAYK().reduce((a,m)=>a+num(App.val("pay_"+m)),0);const left=t.total-bon()-paid;const done=Math.abs(left)<0.5;
    $("#payLeft").textContent=done?"":money(left);$("#payLeft").className=done?"ok":"bad";$("#payLeftL").textContent=done?"Оплата распределена ✓":paid?"Осталось распределить":"Выберите способ оплаты";
    document.querySelectorAll("#modal .paybtn").forEach(b=>{const v=num(App.val("pay_"+b.dataset.id));b.classList.toggle("on",v>0);b.querySelector("small")&&b.querySelector("small").remove();if(v>0&&v<t.total-bon()-0.5)b.insertAdjacentHTML("beforeend",`<small>${money(v)}</small>`)});
    const cash=num(App.val("pay_cash"));$("#payCash").hidden=!cash;
    if(cash){const notes=[...new Set([cash,Math.ceil(cash/500)*500,Math.ceil(cash/1000)*1000,Math.ceil(cash/5000)*5000])].filter(v=>v>=cash).slice(0,4);
      const nb=$("#payNotes");if(nb&&nb.dataset.k!==String(cash)){nb.dataset.k=cash;nb.innerHTML=notes.map(v=>`<button type="button" class="chip" data-act="payGotQ" data-id="${v}">${v===cash?"без сдачи":money(v)}</button>`).join("")}}
    const got=num(App.val("payGot"));$("#payChange").textContent=got?(got<cash?"не хватает "+money(cash-got):money(got-cash)):"—";$("#payChange").className="big-n "+(got&&got<cash?"badc":"");
    const ok=$("#payOk");if(ok){ok.textContent=done?"Провести продажу · "+money(t.total):"Провести продажу";ok.classList.toggle("dim",!done)}};
  document.querySelectorAll("#modal input").forEach(el=>el.addEventListener("input",upd));
  ACT.payAll=m=>{PAYK().forEach(k=>{document.getElementById("pay_"+k).value=k===m?t.total-bon():""});upd()};
  ACT.payOne=m=>{ACT.payAll(m);if(m==="cash"){const g=$("#payGot");if(g){g.value="";setTimeout(()=>g.focus(),30)}}upd()};
  ACT.payGotQ=v=>{const g=$("#payGot");if(g){g.value=v;upd()}};
  ACT.payBonusMax=()=>{$("#pay_bonus").value=bmax;const filled=PAYK().filter(k=>num(App.val("pay_"+k)));if(filled.length===1)ACT.payAll(filled[0]);else upd()};
  if(mode==="cash"&&t.total>0)ACT.payOne("cash");
  else if(mode==="noncash")$("#modal .paybtn[data-id=card]")?.focus();
  else if(mode==="split")$("#paySplit summary")?.focus();
  if(t.total===0)upd();
};
ACT.posConfirm=async(_,btn)=>{
  if(btn.disabled||!App.can("sale"))return;
  if(pendingCheckout())return ACT.posRecovery();
  const point=App.point(),wh=posWh(point);
  if(!wh||btn.dataset.point!==point.id||btn.dataset.warehouse!==wh){
    App.closeModal();
    return App.toast(wh?POS_WAREHOUSE_CHANGED:POS_WAREHOUSE_ERROR);
  }
  const t=posTotals();
  const payments=PAYK().map(m=>({method:m,amount:num(App.val("pay_"+m))})).filter(p=>p.amount);
  const paid=payments.reduce((a,p)=>a+p.amount,0),debt=payments.filter(p=>p.method==="debt").reduce((a,p)=>a+p.amount,0);
  const bonus=Math.max(0,Math.round(num(App.val("pay_bonus"))));
  if(payments.some(p=>p.amount<0))return App.toast("Суммы оплат не могут быть отрицательными");
  if(debt&&App.phoneKey(P.phone).length!==10)return App.toast("Для продажи в долг укажите телефон покупателя");
  if(!paid&&!bonus&&t.total>0)return App.toast("Выберите, как платит клиент: наличные, карта, QR или перевод");
  if(Math.abs(paid+bonus-t.total)>=0.5)return App.toast("Сумма оплат ("+money(paid+bonus)+") не равна сумме чека ("+money(t.total)+")");
  const sh=App.openShift();
  if(!sh&&(App.settings().requireShift||payments.some(p=>p.method==="cash")))return App.toast("Для этой оплаты нужна открытая смена");
  btn.disabled=true;btn.textContent="Проводим…";
  try{
    const customerId=(P.phone||P.name)?await App.api.customer(P.phone,P.name,"Магазин"):null;
    const items=P.cart.map(i=>i.productId?{product_id:i.productId,unit_id:i.unitId||null,qty:num(i.qty),price:num(i.price),discount:num(i.disc)}
      :{product_id:null,name:i.name,kind:i.kind,serial:i.serial||null,qty:num(i.qty),price:num(i.price),discount:num(i.disc),cost:num(i.cost),warranty:num(i.warranty)});
    const args={p_wh:wh,p_customer:customerId,p_items:items,p_payments:payments,p_discount:t.disc,p_tradein_device:P.tiDev||null,p_tradein_amount:num(P.tiAmt),p_tradein_imei:P.tiImei||null};
    if(debt)args.p_due=App.val("payDue")||null;
    const key=checkoutKey();
    const cashPaid=payments.filter(p=>p.method==="cash").reduce((a,p)=>a+p.amount,0),got=num(App.val("payGot"));
    const change=cashPaid&&got>cashPaid?got-cashPaid:0;
    const submit=async()=>{
      if(!key||key!==checkoutKey()||!crypto.randomUUID)throw new Error("Не удалось сохранить кассовую попытку; продажа не отправлена.");
      if(pendingCheckout(key))return ACT.posRecovery();
      const p={args:{p_point:point.id,p_request:crypto.randomUUID(),p:args,p_bonus:bonus},change};
      try{localStorage.setItem(key,JSON.stringify(p));}
      catch(e){throw new Error("Не удалось сохранить кассовую попытку; продажа не отправлена.");}
      try{
        const id=await App.api.rpc("create_pos_sale_once",p.args);
        if(typeof id!=="string"||!id)throw new Error("CRM не вернула номер операции.");
        await doneCheckout(key,p,id);
      }catch(e){
        if(key===checkoutKey()){
          if(App.ui.view==="pos")App.render();
          recoveryDialog(p,"unknown",e.message);
        }
      }
    };
    if(navigator.locks?.request)await navigator.locks.request(key,submit);else await submit();
  }catch(e){App.toast(e.message||"Не удалось подготовить продажу");}
  finally{if(btn.isConnected){btn.disabled=false;btn.textContent="Провести продажу";}}
};
/* экран «Продано»: итог крупно, сдача, печать одним нажатием, «Следующий покупатель» */
App.saleDone=function(id,change){
  const s=App.byId("sales",id);if(!s)return;
  const dev=(s.items||[]).some(i=>num(i.warranty)>0||i.serial);
  App.openModal(`<div class="sdone"><div class="sd-ok" aria-hidden="true">✓</div><h2>Продано · ${esc(s.num)}</h2>
    <div class="sd-sum">${money(s.total)}</div><div class="muted">${esc(App.paysText(s.payments))}</div>
    ${change?`<div class="sd-change">Сдача <b>${money(change)}</b></div>`:""}
    <div class="sd-print"><span class="muted">Печать:</span>${dev?`<button class="btn" data-act="printWarranty" data-id="${esc(id)}">Гарантийный талон</button>`:""}<button class="btn" data-act="printReceipt" data-id="${esc(id)}|80">Чек 80 мм</button><button class="btn" data-act="printReceipt" data-id="${esc(id)}|a4">Товарный чек A4</button></div>
    <div class="acts"><button class="btn ghost" data-act="openSale" data-id="${esc(id)}">Подробнее</button><button class="btn pri big" data-act="saleNext" id="sdNext">Следующий покупатель</button></div></div>`);
  setTimeout(()=>{const b=document.getElementById("sdNext");if(b)b.focus()},50);
};
ACT.saleNext=()=>{App.closeModal();window.scrollTo({top:0});if(!matchMedia("(max-width:700px)").matches)setTimeout(()=>{const q=document.getElementById("posQ");if(q)q.focus()},60)};
App.saleText=function(s){
  const st=App.settings(),c=App.cust(s.customerId)||{};
  const lines=(s.items||[]).map(i=>`${i.name}${i.serial?" ("+App.codeLbl(i.productId)+" "+i.serial+")":""}\n   ${i.qty} × ${money(i.price)}${num(i.disc)?" − "+money(i.disc):""} = ${money(i.qty*i.price-num(i.disc))}${i.warranty?"  гарантия "+i.warranty+" мес.":""}`).join("\n");
  return [`${st.shopName}${st.city?" · "+st.city:""}${st.address?", "+st.address:""}${st.phone?" · "+st.phone:""}`,st.inn?"ИНН "+st.inn:"",
    `ТОВАРНЫЙ ЧЕК № ${s.num} от ${App.dtt(s.createdAt)}`,c.name?`Покупатель: ${c.name} ${c.phone||""}`:"","",lines,"",
    num(s.discount)?`Скидка: −${money(s.discount)}`:"",s.tradeIn?`Trade-in (${s.tradeIn.device}): −${money(s.tradeIn.amount)}`:"",
    `ИТОГО: ${money(s.total)}`,`Оплата: ${App.paysText(s.payments)||"—"}`,`Продавец: ${App.nameOf(s.by)}`,"",st.receiptFooter].filter((x,i,a)=>x!==""||a[i-1]!=="").join("\n");
};

/* ---------- смены ---------- */
ACT.openShiftDlg=()=>{
  if(!App.point())return App.toast("Нет торговой точки");
  if(!App.can("shift"))return App.toast("Нет права открывать смену");
  if(App.openShift())return App.toast("Смена уже открыта");
  const last=App.sortDesc(S.shifts.filter(s=>s.pointId===App.point().id),"closedAt").find(s=>s.status==="closed");
  App.openModal(App.head("Открыть смену")+`<div class="form">${App.fld("shCash","Наличные в кассе на начало, ₽",App.inp("shCash",last?num(last.countedCash):0,"number"))}${App.fld("shNote","Комментарий",App.inp("shNote"))}</div>
  ${last?`<p class="muted">При закрытии прошлой смены ${esc(last.num)} было ${money(last.countedCash)}.</p>`:""}
  <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="openShiftOk">Открыть</button></div>`);
};
ACT.openShiftOk=async(_,btn)=>{
  const p=App.point();if(!p)return App.toast("Выберите точку");if(btn.disabled)return;btn.disabled=true;
  try{const d=await App.api.insert("shifts",{point_id:p.id,open_cash:num(App.val("shCash"))});
    await App.api.audit("Открытие смены",d.num,p.name+" · в кассе "+money(App.val("shCash")));
    App.closeModal();App.toast("Смена "+d.num+" открыта");App.reload(["shifts"]);
  }catch(e){btn.disabled=false;App.toast(e.message)}
};
ACT.cmNoteQ=v=>{const i=document.getElementById("cmNote");if(i)i.value=v};
ACT.cashMove=dir=>{
  const sh=App.openShift();if(!sh)return App.toast("Смена закрыта");
  if(dir==="out"&&!App.can("cashout"))return App.toast("Изъятие делает управляющий или владелец");
  App.openModal(App.head(dir==="in"?"Внесение наличных":"Изъятие наличных")+`<div class="form">${App.fld("cmSum","Сумма, ₽",App.inp("cmSum","","number"))}${App.fld("cmNote","Основание",App.inp("cmNote","","text",dir==="in"?"Размен":"Инкассация, оплата курьеру…"))}</div>
  <div class="qk">${(dir==="in"?["Размен","Возврат из инкассации","Внёс владелец"]:["Инкассация","Оплата курьеру","Хозяйственные расходы"]).map(x=>`<button type="button" class="chip" data-act="cmNoteQ" data-id="${esc(x)}">${esc(x)}</button>`).join("")}</div>
  <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="cashMoveOk" data-id="${dir}">Провести</button></div>`);
};
ACT.cashMoveOk=async(dir,btn)=>{
  const a=num(App.val("cmSum"));if(a<=0)return App.toast("Укажите сумму");
  const sh=App.openShift();
  if(dir==="out"&&a>App.shiftTotals(sh).expectedCash)return App.toast("В кассе нет столько наличных");
  if(!App.val("cmNote"))return App.toast("Укажите основание");
  if(btn.disabled)return;btn.disabled=true;
  try{await App.api.insert("cash_ops",{point_id:sh.pointId,shift_id:sh.id,type:dir==="in"?"cashin":"cashout",method:"cash",amount:dir==="in"?a:-a,ref:sh.num,note:App.val("cmNote")});
    await App.api.audit(dir==="in"?"Внесение":"Изъятие",sh.num,money(a)+" · "+App.val("cmNote"));
    App.closeModal();App.toast("Проведено");App.reload(["cashops"]);
  }catch(e){btn.disabled=false;App.toast(e.message)}
};
function shiftReport(sh,title){
  const t=App.shiftTotals(sh);
  return [`${title} · смена ${sh.num}`,`Открыта: ${App.dtt(sh.openedAt)} · ${App.nameOf(sh.openedBy)}`,sh.closedAt?`Закрыта: ${App.dtt(sh.closedAt)} · ${App.nameOf(sh.closedBy)}`:"","",
    `Чеков продажи: ${t.count}`,`Продажи: ${money(t.sales)}`,`Возвраты: −${money(t.refunds)}`,`Ремонт (оплаты и предоплаты): ${money(t.repairs)}`,...(t.preorders?[`Предоплаты за предзаказы: ${money(t.preorders)}`]:[]),"",
    "По способам оплаты:",...Object.entries(App.PAY).map(([m,l])=>`  ${l}: ${money(t.byPay[m]||0)}`),"",
    `Наличные на начало: ${money(sh.openCash)}`,`Внесения: ${money(t.cashin)}`,`Изъятия: −${money(t.cashout)}`,`Должно быть наличных: ${money(t.expectedCash)}`,
    sh.status==="closed"?`Пересчитано: ${money(sh.countedCash)} · расхождение: ${money(sh.diff)}`:""].filter(x=>x!=="" ).join("\n");
}
/* отчёт смены таблицей — читается быстрее, чем текст */
function shiftHtml(sh){const t=App.shiftTotals(sh),R=(l,v,cls="")=>`<div class="srow ${cls}"><span>${l}</span><b>${v}</b></div>`;
  const pays=Object.entries(App.PAY).filter(([m])=>num(t.byPay[m])).map(([m,l])=>R(l,money(t.byPay[m])));
  return `<div class="srep"><p class="muted">Открыта ${App.dtt(sh.openedAt)} · ${esc(App.nameOf(sh.openedBy))}${sh.closedAt?` · закрыта ${App.dtt(sh.closedAt)} · ${esc(App.nameOf(sh.closedBy))}`:""}</p>
    <section><h3>Выручка</h3>${R("Продажи · "+App.nw(t.count,"чек","чека","чеков"),money(t.sales))}${t.refunds?R("Возвраты","−"+money(t.refunds),"badc"):""}${t.repairs?R("Ремонт: оплаты и предоплаты",money(t.repairs)):""}${t.preorders?R("Предоплаты за предзаказы",money(t.preorders)):""}</section>
    ${pays.length?`<section><h3>Как платили клиенты</h3>${pays.join("")}</section>`:""}${t.payouts?`<section><h3>Выплаты не из кассы</h3>${R("Выкуп, комиссия и др. безналом",money(t.payouts))}</section>`:""}
    <section><h3>Наличные в кассе</h3>${R("На начало смены",money(sh.openCash))}${t.cashin?R("Внесли",money(t.cashin)):""}${t.cashout?R("Изъяли","−"+money(t.cashout)):""}${R("Должно быть в ящике",money(t.expectedCash),"tot")}
      ${sh.status==="closed"?R("Пересчитали",money(sh.countedCash))+R("Расхождение",(sh.diff>0?"+":"")+money(sh.diff),Math.abs(num(sh.diff))<1?"okc":"badc"):""}</section>
    ${sh.closeNote?`<p class="muted">Комментарий: ${esc(sh.closeNote)}</p>`:""}</div>`}
App.shiftModal=(sh,title)=>App.openModal(App.head(esc(title))+shiftHtml(sh)+`<pre id="copytext" hidden>${esc(shiftReport(sh,title)+(sh.closeNote?"\nКомментарий: "+sh.closeNote:""))}</pre>
  <div class="acts"><button class="btn" data-act="printShift" data-id="${esc(sh.id)}">Печать A4</button><button class="btn" data-act="copy">Скопировать текстом</button><button class="btn pri" data-act="close">Готово</button></div>`);
ACT.xReport=()=>{const sh=App.openShift();if(sh)App.shiftModal(sh,"X-отчёт · смена "+sh.num)};
ACT.closeShift=()=>{
  const sh=App.openShift();if(!sh)return;
  const t=App.shiftTotals(sh);
  App.openModal(App.head("Закрыть смену "+esc(sh.num))+`${shiftHtml(sh)}
  <div class="form">${App.fld("csCash","Пересчитанные наличные, ₽",App.inp("csCash","","number",String(Math.round(t.expectedCash))))}<div class="fld"><label>Расхождение</label><b id="csDiff" class="big-n">—</b></div>
  ${App.fld("csNote","Комментарий (обязательно при расхождении)",App.inp("csNote"),"full")}</div>
  <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="closeShiftOk">Закрыть смену</button></div>`);
  $("#csCash").addEventListener("input",()=>{const d=num(App.val("csCash"))-t.expectedCash;$("#csDiff").textContent=(d>0?"+":"")+money(d)+(Math.abs(d)<1?" · сходится":d>0?" · излишек":" · недостача");$("#csDiff").className="big-n "+(Math.abs(d)<1?"ok":"bad")});
};
ACT.closeShiftOk=async(_,btn)=>{
  const sh=App.openShift();const t=App.shiftTotals(sh);
  if(App.val("csCash")==="")return App.toast("Пересчитайте наличные и введите сумму");
  const counted=num(App.val("csCash")),diff=counted-t.expectedCash;
  if(Math.abs(diff)>=1&&!App.val("csNote"))return App.toast("Опишите причину расхождения");
  if(btn.disabled)return;btn.disabled=true;
  try{await App.api.rpc("close_shift",{p_point:sh.pointId,p_counted:counted,p_note:App.val("csNote")||null},["shifts"]);
    await App.api.audit("Закрытие смены",sh.num,"наличных "+money(counted)+(Math.abs(diff)>=1?" · расхождение "+money(diff):""));
    App.closeModal();App.toast("Смена "+sh.num+" закрыта");App.reload(["shifts"]);
  }catch(e){btn.disabled=false;App.toast(e.message)}
};
ACT.openShift=id=>{const sh=App.byId("shifts",id);if(sh)App.shiftModal(sh,(sh.status==="open"?"X-отчёт":"Z-отчёт")+" · смена "+sh.num)};

/* ======================= ПРОДАЖИ ======================= */
TITLES.sales="Продажи";
App.ui.salesPeriod="month";App.ui.salesQ="";App.ui.salesPay="";App.ui.salesBy="";App.ui.salesTab="sales";
App.periodRange=function(p,from,to){
  const d0=new Date();d0.setHours(0,0,0,0);const tom=App.shiftCalendarDays(d0,1);
  switch(p){case"today":return[d0,tom];case"yesterday":return[App.shiftCalendarDays(d0,-1),d0];case"7d":return[App.shiftCalendarDays(d0,-6),tom];
    case"month":return[new Date(d0.getFullYear(),d0.getMonth(),1),tom];case"prev":return[new Date(d0.getFullYear(),d0.getMonth()-1,1),new Date(d0.getFullYear(),d0.getMonth(),1)];
    case"custom":return App.customPeriod(from,to,new Date(0),tom);default:return[new Date(0),tom]}
};
App.PERIODS=[["today","Сегодня"],["yesterday","Вчера"],["7d","7 дней"],["month","Этот месяц"],["prev","Прошлый месяц"],["all","Всё время"]];
VIEWS.sales={
  ownSearch:true,
  actions:()=>'<button class="btn" data-act="printView">Печать</button>'+(App.can("sale")?'<a class="btn pri" href="#pos">+ Новая продажа</a>':""),
  render(){
    const u=App.ui,[from,to]=App.periodRange(u.salesPeriod);
    const q=u.salesQ.toLowerCase();
    const tabs=`<div class="tabs">${[["sales","Чеки"],["returns","Возвраты"],["shifts","Смены"],["cash","Кассовые операции"],...(App.evoOn&&App.evoOn()?[["evotor","Сверка с Эвотором"]]:[])].map(([k,l])=>`<button class="tab ${u.salesTab===k?"on":""}" data-act="salesTab" data-id="${k}">${l}</button>`).join("")}</div>`;
    const filt=`<div class="row-f salesf">${App.sel("salesPeriod",App.PERIODS,u.salesPeriod,'data-filter-sel="salesPeriod" aria-label="Период"')}${u.salesTab==="sales"?App.sel("salesPay",[["","Любая оплата"],...Object.entries(App.PAY)],u.salesPay,'data-filter-sel="salesPay" aria-label="Оплата"'):""}${u.salesTab==="sales"&&App.can("reports")?App.sel("salesBy",[["","Все продавцы"],...S.staff.filter(x=>S.sales.some(y=>y.by===x.id)).map(x=>[x.id,x.fullName])],u.salesBy,'data-filter-sel="salesBy" aria-label="Продавец"'):""}<input id="salesQ" type="search" placeholder="№, клиент, товар" value="${esc(u.salesQ)}" data-filter="salesQ" aria-label="Поиск"></div>`;
    const inP0=d=>{const t=new Date(d);return t>=from&&t<to};
    const myPt=App.can("allPoints")?null:(App.point()||{}).id;
    const inP=(d,x)=>inP0(d)&&(!myPt||!x||x.pointId===myPt||(App.byId("sales",x.saleId)||{}).pointId===myPt);
    let body="";
    if(u.salesTab==="sales"){
      const list=App.sortDesc(S.sales.filter(s=>inP(s.createdAt,s)&&(!u.salesPay||(s.payments||[]).some(p=>p.method===u.salesPay))&&(!u.salesBy||s.by===u.salesBy)&&(!q||[s.num,(App.cust(s.customerId)||{}).name,(App.cust(s.customerId)||{}).phone,(s.items||[]).map(i=>i.name+" "+i.serial).join(" ")].join(" ").toLowerCase().includes(q))));
      const sum=list.reduce((a,s)=>a+num(s.total),0);
      const ids=new Set(list.map(x=>x.id)),ret=S.returns.filter(r=>ids.has(r.saleId)).reduce((a,r)=>a+num(r.amount),0);
      const byM={};list.forEach(x=>(x.payments||[]).forEach(p=>{byM[p.method]=(byM[p.method]||0)+num(p.amount)}));
      const payLine=Object.entries(byM).filter(([,v])=>v).map(([m,v])=>`${esc((App.PAY[m]||(m==="debt"?"В долг":m==="bonus"?"Бонусы":m==="prepaid"?"Предоплата":m)))} <b>${money(v)}</b>`).join(" · ");
      body=`<div class="tiles"><div class="tile"><span>Чеков</span><b>${list.length}</b></div><div class="tile"><span>Продажи</span><b>${money(sum)}</b></div>${ret?`<div class="tile"><span>Возвраты по ним</span><b class="badc">−${money(ret)}</b></div><div class="tile"><span>Итого</span><b>${money(sum-ret)}</b></div>`:""}<div class="tile"><span>Средний чек</span><b>${money(list.length?sum/list.length:0)}</b></div>${App.can("cost")?`<div class="tile"><span>Прибыль${ret?" за вычетом возвратов":""}</span><b>${money(list.reduce((a,s)=>a+App.saleProfit(s),0)-S.returns.filter(r=>ids.has(r.saleId)).reduce((a,r)=>a+num(r.amount)-(r.items||[]).reduce((b,i)=>b+num(i.cost)*num(i.qty),0),0))}</b></div>`:""}</div>
      ${payLine?`<p class="muted paysum">Оплаты: ${payLine}</p>`:""}
      <section class="card"><div class="tbl-wrap"><table class="stbl"><thead><tr><th>№</th><th>Дата</th><th>Клиент</th><th>Товары</th><th>Оплата</th><th>Продавец</th><th class="n">Сумма</th></tr></thead><tbody>
      ${list.map(s=>{const c=App.cust(s.customerId);return `<tr class="rowlink" data-act="openSale" data-id="${esc(s.id)}"><td><b>${esc(s.num)}</b>${s.status==="returned"?' <span class="pill bad">возврат</span>':s.status==="partial"?' <span class="pill warn">частичный возврат</span>':""}</td><td>${App.dtt(s.createdAt)}</td><td>${esc(c?c.name:"—")}<span class="sub">${esc(c?c.phone:"")}</span></td><td><span class="clamp2" title="${esc((s.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", "))}">${esc((s.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", "))}</span>${s.tradeIn?'<span class="sub">Trade-in: '+esc(s.tradeIn.device)+"</span>":""}</td><td>${(s.payments||[]).filter(p=>num(p.amount)).map(p=>`<span class="nwsp">${esc(App.payLabel(p.method)+" "+money(p.amount))}</span>`).join(" + ")}</td><td>${esc(App.nameOf(s.by))}</td><td class="n"><b>${money(s.total)}</b></td></tr>`}).join("")||'<tr><td colspan="7" class="empty">Нет продаж за период</td></tr>'}
      </tbody></table></div></section>`;
    }else if(u.salesTab==="evotor"&&App.evoView){
      body=App.evoView(from,to,myPt);
    }else if(u.salesTab==="returns"){
      const list=App.sortDesc(S.returns.filter(r=>inP(r.createdAt,r)&&(!q||[r.num,r.saleNum,r.reason].join(" ").toLowerCase().includes(q))));
      body=`<section class="card"><div class="tbl-wrap"><table><thead><tr><th>№</th><th>Дата</th><th>Продажа</th><th>Товары</th><th>Причина</th><th>Куда</th><th>Возврат денег</th><th class="n">Сумма</th></tr></thead><tbody>
      ${list.map(r=>`<tr class="rowlink" data-act="openSale" data-id="${esc(r.saleId)}"><td><b>${esc(r.num)}</b></td><td>${App.dtt(r.createdAt)}</td><td>${esc(r.saleNum)}</td><td>${esc((r.items||[]).map(i=>i.name+" ×"+i.qty).join(", "))}</td><td>${esc(r.reason)}</td><td>${r.defect?'<span class="pill bad">списан как брак</span>':esc(App.whName(r.whId))}</td><td>${esc(App.payLabel(r.method))}</td><td class="n"><b>${money(r.amount)}</b></td></tr>`).join("")||'<tr><td colspan="8" class="empty">Возвратов нет</td></tr>'}
      </tbody></table></div></section>`;
    }else if(u.salesTab==="shifts"){
      const list=App.sortDesc(S.shifts.filter(s=>inP(s.openedAt,s)),"openedAt");
      body=`<section class="card"><div class="tbl-wrap"><table><thead><tr><th>Смена</th><th>Открыта</th><th>Закрыта</th><th class="n">Продажи</th><th class="n">Наличные ожид.</th><th class="n">Пересчитано</th><th class="n">Расхождение</th></tr></thead><tbody>
      ${list.map(s=>{const t=App.shiftTotals(s);const exp=s.status==="open"?App.shiftTotals(s).expectedCash:s.expectedCash;return `<tr class="rowlink" data-act="openShift" data-id="${esc(s.id)}"><td><b>${esc(s.num)}</b> ${s.status==="open"?'<span class="pill ok">открыта</span>':""}<span class="sub">${esc(App.pointName(s.pointId))}</span></td><td>${App.dtt(s.openedAt)}<span class="sub">${esc(App.nameOf(s.openedBy))}</span></td><td>${App.dtt(s.closedAt)}<span class="sub">${s.closedBy?esc(App.nameOf(s.closedBy)):""}</span></td><td class="n">${money(t.sales)}</td><td class="n">${money(exp)}</td><td class="n">${s.status==="closed"?money(s.countedCash):"—"}</td><td class="n">${s.status==="closed"?`<span class="pill ${Math.abs(num(s.diff))<1?"ok":"bad"}">${money(s.diff)}</span>`:"—"}</td></tr>`}).join("")||'<tr><td colspan="7" class="empty">Смен нет</td></tr>'}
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

ACT.openSale=id=>{
  const draw=()=>{
    const s=App.byId("sales",id);if(!s)return App.closeModal();
    const c=App.cust(s.customerId),rets=S.returns.filter(r=>r.saleId===id);
    const canRet=App.can("ret")&&(s.items||[]).some(i=>num(i.qty)-App.returnedQty(id,i.productId,i.line)>0);
    App.redrawModal(App.head("Продажа "+esc(s.num),s.status==="returned"?'<span class="pill bad">возвращена</span>':s.status==="partial"?'<span class="pill warn">частичный возврат</span>':"")+`
    <dl class="kv"><dt>Дата</dt><dd>${App.dtt(s.createdAt)}</dd><dt>Клиент</dt><dd>${c?`<button class="btn sm" data-act="openClient" data-id="${esc(c.id)}">${esc(c.name)}</button> ${esc(c.phone)}`:"—"}</dd>
    <dt>Склад</dt><dd>${esc(App.whName(s.whId))}</dd><dt>Продавец</dt><dd>${esc(App.nameOf(s.by))}</dd>${App.evoBadge?App.evoBadge(s):""}<dt>Оплата</dt><dd>${esc(App.paysText(s.payments))}</dd>
    ${s.tradeIn?`<dt>Trade-in</dt><dd>${esc(s.tradeIn.device)} · ${money(s.tradeIn.amount)}</dd>`:""}</dl>
    <div class="tbl-wrap"><table class="sitbl"><thead><tr><th>Товар</th><th class="n">Кол-во</th><th class="n">Цена</th><th class="n">Скидка</th><th class="n">Сумма</th><th class="n">Возвращено</th></tr></thead><tbody>
    ${(s.items||[]).map(i=>`<tr><td>${esc(i.name)}${i.serial?'<span class="sub">'+App.codeLbl(i.productId)+" "+esc(i.serial)+"</span>":""}</td><td class="n">${i.qty}</td><td class="n">${money(i.price)}</td><td class="n">${num(i.disc)?money(i.disc):"—"}</td><td class="n">${money(i.qty*i.price-num(i.disc))}</td><td class="n">${App.returnedQty(id,i.productId,i.line)||"—"}</td></tr>`).join("")}
    </tbody></table></div>
    <div class="sumlines"><span>Скидка на чек</span><span>${money(s.discount)}</span><span><b>Итого</b></span><span><b>${money(s.total)}</b></span>${App.can("cost")?`<span>Прибыль</span><span>${money(App.saleProfit(s))}</span>`:""}</div>
    ${rets.length?`<h3 class="sub-h">Возвраты</h3><div class="hist">${rets.map(r=>`<span>${esc(r.num)} · ${App.dtt(r.createdAt)} · ${esc((r.items||[]).map(i=>i.name+" ×"+i.qty).join(", "))} · ${money(r.amount)} · ${esc(r.reason)} <button class="btn sm ghost" data-act="printReturn" data-id="${esc(r.id)}">Печать акта</button></span>`).join("")}</div>`:""}
    <div class="acts"><button class="btn pri" data-act="printReceipt" data-id="${esc(id)}|a4">Товарный чек A4</button><button class="btn" data-act="printReceipt" data-id="${esc(id)}|80">Чек 80 мм</button><button class="btn" data-act="saleReceipt" data-id="${esc(id)}">Текст</button>${(s.items||[]).some(i=>num(i.warranty)>0||i.serial)?`<button class="btn" data-act="printWarranty" data-id="${esc(id)}">Гарантийный талон</button>`:""}${canRet?`<button class="btn danger" data-act="returnDlg" data-id="${esc(id)}">Возврат</button>`:""}</div>`);
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};
ACT.saleReceipt=id=>{const s=App.byId("sales",id);App.textModal("Чек "+s.num,App.saleText(s))};

/* ---------- возврат ---------- */
ACT.returnDlg=id=>{
  const s=App.byId("sales",id);if(!s)return;
  const lines=(s.items||[]).map(i=>Object.assign({},i,{left:num(i.qty)-App.returnedQty(id,i.productId,i.line)})).filter(i=>i.left>0);
  if(!lines.length)return App.toast("По продаже "+s.num+" всё уже возвращено");
  const sub=num(s.subtotal)||(s.items||[]).reduce((a,i)=>a+i.qty*i.price-num(i.disc),0);
  const k=sub?(num(s.total)+num(s.tradeIn&&s.tradeIn.amount))/sub:1; // доля чековой скидки
  const unit=i=>(num(i.price)-num(i.disc)/Math.max(1,num(i.qty)))*k;
  const firstPay=((s.payments||[])[0]||{}).method||"cash";
  App.openModal(App.head("Возврат по продаже "+esc(s.num))+`
    <div class="tbl-wrap"><table><thead><tr><th>Товар</th><th class="n">Можно</th><th class="n">Вернуть</th><th class="n">К возврату</th></tr></thead><tbody>
    ${lines.map((i,n)=>`<tr><td>${esc(i.name)}</td><td class="n">${i.left}</td><td class="n"><input type="number" min="0" max="${i.left}" value="${lines.length===1?i.left:0}" id="rq${n}" data-unit="${unit(i)}" aria-label="Количество к возврату"></td><td class="n" id="rs${n}">—</td></tr>`).join("")}
    </tbody></table></div>
    <div class="form">
      ${App.fld("rReason","Причина",App.sel("rReason",App.RETURN_REASONS))}
      ${App.fld("rWh","Куда товар",App.sel("rWh",[...App.whs().map(w=>[w.id,w.name]),["__defect","Не на склад: списать как брак"]],s.whId))}
      ${App.fld("rMethod","Как вернуть деньги",App.sel("rMethod",Object.entries(App.PAY),firstPay))}
      ${App.fld("rAmount","Сумма возврата, ₽",App.inp("rAmount","","number","",App.can("price")?"":"disabled"))}
      ${App.fld("rNote","Комментарий",App.inp("rNote"),"full")}
    </div>
    ${s.tradeIn?'<p class="muted">В чеке был trade-in: сумма возврата пересчитана с учётом зачёта, проверьте её.</p>':""}
    <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri danger-bg" data-act="returnOk" data-id="${esc(id)}">Оформить возврат</button></div>`);
  const upd=()=>{let tot=0;lines.forEach((i,n)=>{const q=Math.min(i.left,Math.max(0,num(App.val("rq"+n))));const v=Math.round(q*unit(i));tot+=v;$("#rs"+n).textContent=money(v)});$("#rAmount").value=Math.round(tot)};
  document.querySelectorAll("#modal [id^=rq]").forEach(el=>el.addEventListener("input",upd));upd();
  ACT.returnOk=async(_,btn)=>{
    const items=lines.map((i,n)=>({sale_item_id:i.line,qty:Math.min(i.left,Math.max(0,Math.floor(num(App.val("rq"+n)))))})).filter(i=>i.qty>0);
    if(!items.length)return App.toast("Укажите количество к возврату");
    const amount=num(App.val("rAmount")),method=App.val("rMethod"),wh=App.val("rWh"),defect=wh==="__defect";
    const sh=App.openShift(s.pointId);
    if(method==="cash"&&!sh)return App.toast("Наличный возврат требует открытой смены на точке продажи");
    if(method==="cash"&&sh&&amount>App.shiftTotals(sh).expectedCash)return App.toast("В кассе недостаточно наличных для возврата");
    if(btn.disabled)return;btn.disabled=true;
    try{
      await App.api.rpc("create_return",{p_sale:s.id,p_items:items,p_amount:amount,p_method:method,p_reason:App.val("rReason"),p_wh:defect?null:wh,p_defect:defect,p_note:App.val("rNote")||null},
        ["returns","sales","stock","stock_movements","cash_ops","audit_log","units"]);
      App.closeModal();App.toast("Возврат оформлен");
    }catch(e){btn.disabled=false;App.toast(e.message)}
  };
};
})();
