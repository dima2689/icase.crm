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
          ${S.docs.filter(d=>d.status==="draft").map(d=>`<button data-act="openDoc" data-id="${esc(d.id)}"><span>${esc(App.DOCT[d.type].one)} ${esc(d.num)} ${({transfer:"не проведено",writeoff:"не проведено",inventory:"не проведена"}[d.type]||"не проведён")}<small>${App.dt(d.createdAt)}</small></span><span class="pill mute">черновик</span></button>`).join("")}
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
const posWh=App.posWarehouse;
function canOperatePos(){
  if(App.posOperationsReady?.()!==false)return true;
  App.toast("Данные кассы ещё не готовы. Дождитесь загрузки или повторите запрос.");
  return false;
}
/* выручка точки за сегодня: продажи минус возвраты, по способам оплаты */
App.posToday=pid=>{const now=new Date(),r={cash:0,non:0,n:0,ret:0,debt:0};
  S.sales.filter(x=>x.pointId===pid&&App.sameDay(x.createdAt,now)).forEach(x=>{r.n++;(x.payments||[]).forEach(p=>{if(p.method==="cash")r.cash+=p.amount;else if(p.method==="debt")r.debt+=p.amount;else r.non+=p.amount})});
  S.returns.filter(x=>App.sameDay(x.createdAt,now)&&((App.byId("sales",x.saleId)||{}).pointId===pid)).forEach(x=>{r.ret+=x.amount;if(x.method==="cash")r.cash-=x.amount;else r.non-=x.amount});
  r.total=r.cash+r.non;return r};
const posHistoryReady=()=>App.posSalesReady?.()!==false;
const posHistoryNotice=()=>App.restoredPos?"История доступна после подключения":App.posHistoryPending?.()?"Загружаем историю продаж…":"История продаж недоступна. Повторите запрос.";
function posToday(){const pt=App.point();if(!pt)return "";if(!posHistoryReady())return `<p class="muted" role="status">${posHistoryNotice()}</p>`;const t=App.posToday(pt.id),sh=App.openShift(),open=!!App.ui.posTodayOpen;
  const nw=t.n%10===1&&t.n%100!==11?"чек":t.n%10>=2&&t.n%10<=4&&(t.n%100<10||t.n%100>=20)?"чека":"чеков";
  return `<div class="totbox todaybox ${open?"open":""}"><button class="fsh" data-act="posTodayT" aria-expanded="${open}"><span class="ft">Сегодня</span><span class="fsum">получено ${posMoney(t.total)} · нал. ${money(t.cash)} · безнал ${money(t.non)}${t.debt?" · в долг "+money(t.debt):""}</span><span class="car"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transform:rotate(${open?180:0}deg);transition:transform .15s"><path d="M6 9l6 6 6-6"/></svg></span><span class="totbtn">${open?"Свернуть":"Развернуть"}</span></button>
    ${open?`<div class="tb-body"><div class="tb-h muted">${esc(pt.name)} · ${t.n} ${nw}${t.ret?" · возвраты "+money(t.ret):""}${t.debt?" · продано в долг "+money(t.debt):""}</div>
    <div class="tb-row"><div><span>Наличные</span><b>${money(t.cash)}</b>${sh?`<small>в ящике ${money(App.shiftTotals(sh).expectedCash)}</small>`:""}</div><div><span>Безналичные</span><b>${money(t.non)}</b><small>карта, СБП, перевод</small></div><div class="tb-tot"><span>Всего</span><b>${posMoney(t.total)}</b></div></div></div>`:""}</div>`}
ACT.posTodayT=()=>{App.ui.posTodayOpen=!App.ui.posTodayOpen;App.render()};
/* проверки чека перед оплатой: цена, trade-in */
function posCheck(){
  const z=P.cart.find(i=>!(num(i.price)>0));if(z)return App.can("price")?"Укажите цену «"+z.name+"» в чеке":"У «"+z.name+"» не указана цена — попросите управляющего поставить цену";
  if(P.phone&&App.phoneKey(P.phone).length!==10)return "Укажите телефон покупателя из 10 цифр";
  const invalid=P.cart.find(i=>!Number.isInteger(i.qty)||i.qty<1||posCents(i.disc)>posCents(i.price)*i.qty);
  if(invalid)return "Проверьте количество и скидку «"+invalid.name+"»";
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
  if(e.key!=="F2"&&App.posOperationsReady?.()===false)return;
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

const posCatalogWarranty=p=>num(p.warrantyMonths)||(App.isDevice(p)?num(App.settings().deviceWarrantyMonths):0);
const posCents=n=>Math.round(num(n)*100);
const receiptPrice=text=>{
  const raw=String(text).trim().replace(/[ \u00a0\u202f]/g,"").replace(",",".");
  if(!/^\d{1,10}(?:\.\d{0,2})?$/.test(raw))return null;
  return posCents(raw)/100;
};
const posMoney=n=>Number.isInteger(n)?money(n):n.toLocaleString("ru-RU",{maximumFractionDigits:2})+" ₽";
function posTotals(){
  const sub=P.cart.reduce((a,i)=>a+num(i.qty)*posCents(i.price)-posCents(i.disc),0);
  const disc=Math.round(sub*num(P.discPct)/10000)*100+posCents(P.discSum);
  const totalCents=Math.max(0,sub-disc-posCents(P.tiAmt));
  return {sub:sub/100,disc:disc/100,total:totalCents/100,totalCents};
}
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
    const codes=unit?[]:S.products.filter(p=>!p.archived&&[p.barcode,p.sku,p.serial].some(x=>x&&String(x).toLowerCase()===key));
    const found=unit?(product&&!product.archived?[product]:[]):codes.length?codes.slice(0,9):App.searchProducts(query,{limit:9});
    if(!found.length)return message("Не найдено. Уточните модель, память, цвет или тип SIM. Цену под заказ не обещайте.");
    const rows=found.slice(0,8).map(p=>{
      const qty=App.qtyIn(p,wh);
      const serialized=Boolean(unit||p.trackSerial);
      const localUnits=serialized?S.units.filter(u=>u.productId===p.id&&u.whId===wh&&u.status==="in_stock"):[];
      const eligibleUnit=!unit||(unit.whId===wh&&unit.status==="in_stock");
      const prices=serialized?(unit?[unit]:localUnits).map(u=>App.unitPrice?.(u,p)):[num(p.price)];
      let note="",price=null;
      if(p.approval==="pending_create")note="Позиция ещё не подтверждена";
      else if(!eligibleUnit)note=unit.whId!==wh?"Экземпляр не на складе этой точки":"Экземпляр недоступен к продаже";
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
function posSalesFreq(){
  const freq=Object.create(null);
  const recent=posHistoryReady()?S.sales.slice(0,120):[];
  for(const s of recent){
    for(const it of (s.items||[])){
      if(it.productId)freq[it.productId]=(freq[it.productId]||0)+num(it.qty||1);
    }
  }
  return freq;
}

function posQuickPick(products){
  const services=(S.services||[]).filter(x=>x.active!==false&&num(x.price)>0&&(x.name||"").trim()).slice(0,4);
  const freq=posSalesFreq();
  const maxGoods=Math.max(2,6-services.length);
  const goods=products
    .filter(p=>!p.trackSerial&&p.approval!=="pending_create"&&num(p.price)>0&&(p.name||p.title||p.model||"").trim())
    .slice()
    .sort((a,b)=>(freq[b.id]||0)-(freq[a.id]||0)||App.coll(a.name,b.name))
    .slice(0,maxGoods);
  const item=(x,act,service)=>{
    const nm=(x.name||x.title||x.model||"").trim();
    return `<button type="button" class="btn pos-fav-chip ${service?"is-svc":""}" data-act="${act}" data-id="${esc(x.id)}" title="${esc(nm)}"><span class="pf-nm">${service?'<i class="pf-tag">Услуга</i> ':""}${esc(nm)}</span><b>${money(x.price)}</b></button>`;
  };
  return services.length||goods.length
    ?`<section class="pos-favorites" aria-label="Быстрый выбор"><div class="pos-fav-head"><h2>Быстрый выбор</h2><small class="muted">в чек в 1 нажатие</small></div><div class="pos-favorite-grid">${services.map(x=>item(x,"posQuickService",true)).join("")}${goods.map(x=>item(x,"posAdd",false)).join("")}</div></section>`
    :"";
}

function posTopbarHtml(point,sh,st){
  const historyReady=posHistoryReady(),t=historyReady?App.posToday(point.id):null,open=historyReady&&App.ui.posTodayOpen;
  const shiftCash=sh?App.shiftTotals(sh).expectedCash:0;
  const staleShift=sh&&!App.sameDay(sh.openedAt,new Date());
  const todayCnt=historyReady?S.sales.filter(x=>x.pointId===point.id&&App.sameDay(x.createdAt,new Date())).length:0;

  return `<div class="pos-topbar pos-desk-status ${sh?"is-open":"is-closed"}">
    <div class="pos-tb-main">
      <div class="pos-tb-shift"><span class="pos-desk-site">${esc(point.name)}</span>
        ${sh
          ?`<span class="pos-dot ok" aria-hidden="true"></span><b>Смена ${esc(sh.num)}</b><span class="pos-tb-sep">·</span><span class="muted">${esc(App.nameOf(sh.openedBy))}</span><span class="pos-tb-sep">·</span><span class="pos-tb-cash">в ящике <b class="num">${money(shiftCash)}</b></span>${staleShift?' <span class="pill warn">не закрыта со вчера</span>':""}`
          :`<span class="pos-dot ${st.requireShift?"bad":"mute"}" aria-hidden="true"></span><b>Смена закрыта</b><span class="muted">${st.requireShift?"· оплата после открытия":"· продажа без смены разрешена"}</span>`}
      </div>
      <div class="pos-tb-acts">
        ${historyReady?`<button type="button" class="pos-today-pill ${open?"on":""}" data-act="posTodayT" aria-expanded="${open}">
          <span>Сегодня: <b class="num">${posMoney(t.total)}</b> <small class="num">(${App.nw(t.n,"чек","чека","чеков")})</small></span>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transform:rotate(${open?180:0}deg);transition:transform .15s"><path d="M6 9l6 6 6-6"/></svg>
        </button>`:`<span class="muted" role="status">${posHistoryNotice()}</span>`}
        ${historyReady&&S.sales.length?`<button type="button" class="btn sm" data-act="posSalesDlg">Чеки и возврат${todayCnt?` <b class="num">· ${todayCnt}</b>`:""}</button>`:""}
        ${sh&&!App.restoredPos?`
          <details class="pos-desk-shift-ops" id="posDeskShiftOps" ${App.posWide()?"open":""}>
           <summary>Операции смены</summary>
           <div class="pos-desk-shift-buttons">
          <button type="button" class="btn sm" data-act="cashMove" data-id="in" title="Внести размен или наличные">+ Внесение</button>
          ${App.can("cashout")?'<button type="button" class="btn sm" data-act="cashMove" data-id="out" title="Инкассация или расход из ящика">− Изъятие</button>':""}
          <button type="button" class="btn sm" data-act="xReport">X-отчёт</button>
          <button type="button" class="btn sm ghost danger" data-act="closeShift">Закрыть смену</button>
           </div>
          </details>
        `:""}
      </div>
    </div>
    ${open?`<div class="pos-today-drawer">
      <div class="ptd-cell"><span>Выручка точки «${esc(point.name)}»</span><b class="num">${posMoney(t.total)}</b><small>${App.nw(t.n,"продажа","продажи","продаж")} за сегодня</small></div>
      <div class="ptd-cell"><span>Наличными</span><b class="num">${money(t.cash)}</b><small>${sh?"в кассе сейчас "+money(shiftCash):"смена закрыта"}</small></div>
      <div class="ptd-cell"><span>Карта / СБП / Перевод</span><b class="num">${money(t.non)}</b><small>безналичные оплаты</small></div>
      ${t.ret||t.debt?`<div class="ptd-cell">${t.ret?`<span>Возвраты: <b class="badc num">−${money(t.ret)}</b></span>`:""}${t.debt?`<span>В долг: <b class="num">${money(t.debt)}</b></span>`:""}</div>`:""}
    </div>`:""}
  </div>`;
}

TITLES.pos="Касса";
VIEWS.pos={
  ownSearch:true,
  actions(){const sh=App.openShift();return sh||(!App.workflowPilot?.()&&!App.can("shift"))?"":`<button class="btn pri" data-act="openShiftDlg">Открыть смену</button>`},
  render(){
    const point=App.point(),sh=App.openShift(),wh=posWh(point),t=posTotals(),c=App.findCustomerByPhone(P.phone);
    const st=App.settings();
    if(!point)return '<div class="card empty">Нет торговых точек. Владелец добавляет их в «Настройки → Точки и склады».</div>';
    const shiftBar=sh?`<div class="shiftbar ok"><i class="dot ok" aria-hidden="true"></i><b>Смена ${esc(sh.num)}</b> · ${esc(App.nameOf(sh.openedBy))} · в ящике ≈ <b>${money(App.shiftTotals(sh).expectedCash)}</b>${!App.sameDay(sh.openedAt,new Date())?' <span class="pill warn">открыта не сегодня</span>':""}</div>`
      :`<div class="shiftbar ${st.requireShift?"bad":""}"><b>Смена закрыта.</b> ${st.requireShift?"Продажи и наличные операции недоступны, пока смена не открыта.":"Продажи без смены разрешены настройками, но наличные операции требуют смены."}</div>`;

    const sortProd=(a,b)=>App.catName(a).localeCompare(App.catName(b))||App.coll(a.name,b.name);
    const activeProds=S.products.filter(p=>!p.archived);
    const unitsByProduct=new Map(),unitCounts=new Map();
    for(const u of S.units){
      if(u.status!=="in_stock"||App.localPos?.held(u.id))continue;
      unitCounts.set(u.productId,(unitCounts.get(u.productId)||0)+1);
      if(!unitsByProduct.has(u.productId))unitsByProduct.set(u.productId,new Map());
      const byWarehouse=unitsByProduct.get(u.productId);
      if(!byWarehouse.has(u.whId))byWarehouse.set(u.whId,[]);
      byWarehouse.get(u.whId).push(u);
    }
    const stockUnits=(p,w)=>p.trackSerial?(unitsByProduct.get(p.id)?.get(w)||[]):[];
    const effQtyIn=(p,w)=>w?Math.max(App.qtyIn(p,w),stockUnits(p,w).length):0;
    const effQtyTotal=p=>Math.max(App.qtyTotal(p),p.trackSerial?(unitCounts.get(p.id)||0):0);

    const inStock=wh?activeProds.filter(p=>effQtyIn(p,wh)>0).sort(sortProd):[];
    const otherStock=activeProds.filter(p=>effQtyIn(p,wh)<=0&&effQtyTotal(p)>0).sort(sortProd);
    const allCatalog=activeProds.slice().sort(sortProd);
    const activeServices=(S.services||[]).filter(x=>x.active!==false&&num(x.price)>0&&(x.name||"").trim());

    let scope=App.ui.posScope||"here";
    if(scope==="other"&&!otherStock.length)scope="here";
    if(scope==="all"&&!allCatalog.length)scope="here";
    const baseList=scope==="all"?allCatalog:scope==="other"?otherStock:inStock;

    const isDevProd=p=>Boolean(p.trackSerial||(App.isDevice&&App.isDevice(p)));
    const isUsedProd=p=>Boolean(p.condition&&p.condition!=="Новый");
    const cntDev=baseList.filter(isDevProd).length;
    const cntAcc=baseList.filter(p=>!isDevProd(p)).length;
    const cntUsed=baseList.filter(isUsedProd).length;

    let kind=App.ui.posKind||"all";
    if(kind==="devices"&&!cntDev)kind="all";
    if(kind==="acc"&&!cntAcc)kind="all";
    if(kind==="used"&&!cntUsed)kind="all";
    if(kind==="services"&&!activeServices.length)kind="all";
    App.ui.posKind=kind;

    const shownList=kind==="devices"?baseList.filter(isDevProd)
      :kind==="acc"?baseList.filter(p=>!isDevProd(p))
      :kind==="used"?baseList.filter(isUsedProd)
      :baseList;

    const groups=Object.create(null);
    shownList.forEach(p=>{const k=App.catName(p);(groups[k]=groups[k]||[]).push(p)});
    const topCats=[...new Set(Object.keys(groups).map(g=>g.split(" / ")[0]))];
    const catCount=cat=>!cat?shownList.length:Object.keys(groups).filter(g=>g===cat||g.startsWith(cat+" / ")).reduce((s,g)=>s+groups[g].length,0);

    const wide=App.posWide(),lo=wide||App.ui.posListOpen!==false,nPos=P.cart.reduce((a,i)=>a+num(i.qty),0);
    const cartByPid=Object.create(null);
    P.cart.forEach(i=>{if(i.productId)cartByPid[i.productId]=(cartByPid[i.productId]||0)+num(i.qty)});

    const pilot=App.workflowPilot?.();
    const step=(!pilot&&App.ui.posStep==="pay"?"cart":App.ui.posStep)||"catalog";
    const shiftBlocksPayment=!pilot&&!sh&&st.requireShift;
    const paymentDisabled=wh&&P.cart.length?"":"disabled";
    const parkedCount=pilot?0:parked().length;
    const steps=[["catalog","Каталог"],["cart","Чек"+(nPos?" · "+nPos:"")],...(pilot?[["pay","Расчёт"]]:[])];
    const otherWhsWithStock=App.whs().filter(w=>w.id!==wh&&activeProds.some(p=>effQtyIn(p,w.id)>0));

    // Суммарная скидка (по строкам + на весь чек) для наглядного показа выгоды клиента
    const lineDiscTotal=P.cart.reduce((a,i)=>a+num(i.disc),0);
    const totalClientSavings=lineDiscTotal+t.disc;

    // Умная допродажа услуг к смартфонам/устройствам в чеке
    const hasDeviceInCart=P.cart.some(i=>{const p=i.productId&&App.byId("products",i.productId);return Boolean(i.serial||(p&&isDevProd(p)))});
    const hasServiceInCart=P.cart.some(i=>!i.productId&&i.kind!=="goods");
    const upsellSvcs=(!pilot&&hasDeviceInCart&&!hasServiceInCart)?activeServices.slice(0,3):[];

    // Карточка клиента и программа лояльности
    const initials=c?String(c.name||"К").trim().split(/\s+/).slice(0,2).map(w=>w[0]||"").join("").toUpperCase()||"К":"";
    const custSalesCnt=c&&posHistoryReady()?S.sales.filter(s=>s.customerId===c.id).length:0;
    const custBonus=c&&App.bonusOn&&App.bonusOn()?App.bonusBal(c.id):0;
    const readyPreorders=c?S.preorders.filter(o=>o.customerId===c.id&&o.status==="arrived"&&(!o.pointId||o.pointId===point.id)):[];
    const readyRepairs=c?S.repairs.filter(r=>r.customerId===c.id&&r.status==="ready"&&(!r.pointId||r.pointId===point.id)):[];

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
            ${readyPreorders.length||readyRepairs.length?`<div class="pcc-alerts">
              ${readyPreorders.map(o=>`<button type="button" class="chip warn" data-act="pzOpen" data-id="${esc(o.id)}">Приехал предзаказ ${esc(o.num)}</button>`).join("")}
              ${readyRepairs.map(r=>`<button type="button" class="chip ok" data-act="openRepair" data-id="${esc(r.id)}">Готов ремонт ${esc(r.num)}</button>`).join("")}
            </div>`:""}
          </div>`
          :`<details class="pos-client-more" id="posClientMore" ${P.name?"open":""}><summary>Добавить имя нового клиента <span aria-hidden="true">+</span></summary>
            ${App.fld("posName","Имя",App.inp("posName",P.name,"text","Как обращаться",'data-pos="name" autocomplete="off"'))}
          </details>
          ${App.phoneKey(P.phone).length===10?'<div class="hint ok">Новый клиент автоматически сохранится при продаже</div>':""}`}
        </div>`;

    const whBadge=wh
      ?(App.can("settings")&&App.whs().length>1
        ?`<button type="button" class="pos-wh-pill" data-act="posWhDlg" title="Сменить склад кассы"><b>${esc(App.whName(wh))}</b> ▾</button>`
        :`<span class="pos-wh-pill static"><b>${esc(App.whName(wh))}</b></span>`)
      :(App.can("settings")&&App.whs().length
        ?`<button type="button" class="pos-wh-pill warn" data-act="posWhDlg">Выбрать склад ▾</button>`:"");

    const showScopeBar=!pilot&&(otherStock.length>0||allCatalog.length>inStock.length);
    const scopeBar=showScopeBar?`<div class="pos-scope-bar" role="group" aria-label="Режим показа остатков">
      <button type="button" class="pos-scope-btn ${scope==="here"?"on":""}" data-act="posScope" data-id="here">На кассе <b>${inStock.length}</b></button>
      ${otherStock.length?`<button type="button" class="pos-scope-btn ${scope==="other"?"on":""}" data-act="posScope" data-id="other">Другие склады <b>${otherStock.length}</b></button>`:""}
      ${allCatalog.length>inStock.length?`<button type="button" class="pos-scope-btn ${scope==="all"?"on":""}" data-act="posScope" data-id="all">Все товары <b>${allCatalog.length}</b></button>`:""}
    </div>`:"";

    const kindOptions=[
      ["all","Все",baseList.length],
      ...(cntDev&&cntAcc?[["devices","Устройства",cntDev],["acc","Аксессуары",cntAcc]]:[]),
      ...(cntUsed?[["used","Б/у",cntUsed]]:[]),
      ...(activeServices.length?[["services","Услуги",activeServices.length]]:[])
    ];
    const kindBar=!pilot&&kindOptions.length>1?`<div class="pos-kind-bar" role="group" aria-label="Тип позиций">
      ${kindOptions.map(([k,lbl,cnt])=>`<button type="button" class="pos-kind-pill ${kind===k?"on":""}" data-act="posKind" data-id="${k}">${lbl} <b class="num">${cnt}</b></button>`).join("")}
    </div>`:"";

    const lowLocalBanner=!pilot&&wh&&scope==="here"&&inStock.length<=1&&(otherStock.length>0||allCatalog.length>inStock.length)
      ?`<div class="pos-stock-tip"><span>На складе «${esc(App.whName(wh))}» сейчас ${inStock.length?`только ${inStock.length} поз.`:`нет остатков`}${otherWhsWithStock.length?` (товары есть на: ${otherWhsWithStock.map(w=>esc(w.name)).join(", ")})`:""}.</span>
        <div class="row-f wrap">${otherStock.length?`<button type="button" class="btn sm pri" data-act="posScope" data-id="other">Показать другие склады (${otherStock.length})</button>`:`<button type="button" class="btn sm pri" data-act="posScope" data-id="all">Показать весь каталог (${allCatalog.length})</button>`}
        ${App.can("settings")&&otherWhsWithStock.length?`<button type="button" class="btn sm" data-act="posWhDlg">Сменить склад кассы</button>`:""}</div></div>`:"";

    const catalogRowsHtml=kind==="services"
      ?`<div class="pl-grp" data-g="Услуги"><div class="pl-gh"><span>Услуги магазина</span><span class="num">${activeServices.length}</span></div>${activeServices.map(sv=>{
          const inCartSvc=P.cart.filter(i=>!i.productId&&i.name===sv.name).reduce((s,i)=>s+num(i.qty),0);
          return `<button type="button" class="pl-row ${inCartSvc?"in-cart":""}" data-act="posQuickService" data-id="${esc(sv.id)}" data-s="${esc([sv.name,sv.group,"услуга"].filter(Boolean).join(" ").toLowerCase())}">
            <span class="pl-nm"><b>${esc(sv.name)}</b><small><span class="pill info">Услуга</span>${sv.group?" "+esc(sv.group):""}${inCartSvc?` <span class="pill ok">В чеке: ${inCartSvc}</span>`:""}</small></span>
            <span class="pl-pr num">${money(sv.price)}</span><span class="pl-add" aria-hidden="true">+</span>
          </button>`;
        }).join("")}</div><div class="pl-empty" hidden>По запросу ничего не найдено</div>`
      :(shownList.length
        ?Object.keys(groups).map(g=>`<div class="pl-grp" data-g="${esc(g)}"><div class="pl-gh"><span>${esc(g)}</span><span class="num">${groups[g].length}</span></div>${groups[g].map(p=>{
            const qHere=effQtyIn(p,wh),inCart=cartByPid[p.id]||0;
            const otherTxt=qHere<=0?App.whereElse(p,wh):"";
            const localUnits=stockUnits(p,wh);
            const singleBatt=localUnits.length===1&&localUnits[0].batteryHealth!=null&&localUnits[0].batteryHealth!==""?`АКБ ${localUnits[0].batteryHealth}%`:"";
            const unitPrices=[...new Set(localUnits.map(u=>App.unitPrice(u,p)).filter(v=>v>0))];
            const price=localUnits.length?unitPrices[0]:num(p.price);
            const priceLabel=unitPrices.length>1?`от ${posMoney(Math.min(...unitPrices))}`:(price>0?posMoney(price):'<span class="badc">нет цены</span>');
            const stockBadge=qHere>0
              ?`<span class="pl-q ${qHere<=num(p.minQty)?"low":"ok"}">${qHere} шт.</span>`
              :otherTxt?`<span class="pill warn">На складе: ${esc(otherTxt)}</span>`
              :`<span class="pill mute">0 шт.</span>`;
            return `<button type="button" class="pl-row ${inCart?"in-cart":""} ${qHere<=0?"not-here":""}" data-act="posPickL" data-id="${esc(p.id)}" data-s="${esc([p.name,p.brand,p.sku,p.barcode,p.serial,g].filter(Boolean).join(" ").toLowerCase())}">
            <span class="pl-nm"><b>${esc(p.name)}</b><small>${[App.skuShow(p.sku)?`Арт. ${esc(App.skuShow(p.sku))}`:"",p.brand?esc(p.brand):"",p.condition&&p.condition!=="Новый"?`<span class="pill warn">${esc(p.condition)}</span>`:"",singleBatt?`<span class="pill mute">${esc(singleBatt)}</span>`:"",p.trackSerial?`<span class="pill info">${App.codeLbl(p)}</span>`:"",stockBadge,inCart?`<span class="pill ok">В чеке: ${inCart}</span>`:""].filter(Boolean).join(" ")}</small></span>
            <span class="pl-pr num">${priceLabel}</span><span class="pl-add" aria-hidden="true">${qHere>0?"+":"→"}</span></button>`;
          }).join("")}</div>`).join("")+'<div class="pl-empty" hidden>По запросу ничего не найдено</div>'
        :`<div class="pl-empty">${wh?"На складе «"+esc(App.whName(wh))+"» пока нет товаров в наличии.":"Назначьте склад кассы, чтобы видеть остатки."}${allCatalog.length?` <div style="margin-top:8px"><button type="button" class="btn sm pri" data-act="posScope" data-id="${otherStock.length?"other":"all"}">Показать ${otherStock.length?"товары на других складах ("+otherStock.length+")":"весь каталог ("+allCatalog.length+")"}</button></div>`:""}</div>`);

    const posAdjustments=`<details class="more pos-adj-drawer" id="posMore" ${P.discPct||P.discSum||P.tiDev||P.tiImei||P.tiAmt?"open":""}>
            <summary>Скидка на чек и trade-in${(t.disc||num(P.tiAmt))?` <span class="okc num">(−${money(t.disc+num(P.tiAmt))})</span>`:""}</summary>
            <div class="pos-adj-body">
              <div class="qk pos-disc-chips">${[[3,"3%"],[5,"5%"],[7,"7%"],[10,"10%"],[0,"Сброс"]].map(([v,lbl])=>`<button type="button" class="chip ${num(P.discPct)===v&&v>0?"on":""}" data-act="posDiscPctQ" data-id="${v}">${lbl}</button>`).join("")}</div>
              <div class="pos-two-cols">
                ${App.fld("posPct","Скидка, %",App.inp("posPct",P.discPct||"","number","0",'data-pos="discPct" min="0" max="100"'))}
                ${App.fld("posDsum","Скидка, ₽",App.inp("posDsum",P.discSum||"","number","0",'data-pos="discSum" min="0"'))}
              </div>
              <div class="pos-ti-box">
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
                  ${App.fld("posTiA","Зачёт, ₽",App.inp("posTiA",P.tiAmt||"","number","0",'data-pos="tiAmt" min="0"'))}
                </div>
              </div>
            </div>
          </details>`;

    return `${App.posCache?.status()||""}${App.localPos?.notice()||""}${!pilot?posTopbarHtml(point,sh,st):""}
    ${wh?"":`<div class="pos-shift-notice" role="status"><b>${POS_WAREHOUSE_ERROR}.</b> ${App.can("settings")?'Выберите склад кнопкой «Выбрать склад» или в «Настройки → Точки и склады».':"Попросите управляющего назначить склад."}</div>`}
    <nav class="pos-steps${pilot?"":" pos-steps-standard"}" aria-label="Шаги продажи">${steps.map(([key,title])=>`<button type="button" class="btn" id="pos-step-${key}" aria-controls="pos-panel-${key}" aria-pressed="${step===key}" aria-current="${step===key?"step":"false"}" data-act="posStep" data-id="${key}">${title}${key==="cart"&&parkedCount?`<small>Отложено: ${parkedCount}</small>`:""}</button>`).join("")}</nav>
    <div class="pos pos-checkout${pilot?"":" pos-checkout-standard pos-desk pos-quick-flow"}" data-step="${step}">
      <section class="pos-catalog" id="pos-panel-catalog" aria-label="Товары и услуги" tabindex="-1">
        ${pilot?"":`<div class="pos-panel-head"><div class="pos-head-left"><div><span class="pos-desk-kicker" aria-hidden="true">01</span><h2>Каталог</h2></div>${whBadge}</div><div class="pos-head-right"><button type="button" class="btn sm pos-quote-entry" data-act="posQuote">Узнать цену</button></div></div>`}
        <div class="pos-search">
          ${App.posSearchField(pilot,!pilot)}
          <button type="button" class="btn pos-custom" data-act="posCustom" title="Добавить разовую услугу или товар без остатка">+ Своя услуга</button>
          <button type="button" class="btn pos-scan" data-act="camScan" data-id="posQ" aria-label="Сканировать штрихкод или IMEI" title="Сканировать камерой">${posScanIcon}</button>
        </div>
        ${pilot?'<button type="button" class="btn pos-quote-entry" data-act="posQuote">Узнать цену</button>':""}
        ${scopeBar}
        ${kindBar}
        ${lowLocalBanner}
        ${posQuickPick(inStock.length?inStock:otherStock)}
        <div class="plist ${lo?"open":""} ${wide?"inline":""}" id="plist">
          <button type="button" class="pl-trig" data-act="posListT" aria-expanded="${!!lo}" ${wide?"hidden":""}><span class="pl-ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg></span><span class="pl-t">${lo?"Товары по категориям":"Выбрать из списка"}</span><span class="pl-n">${kind==="services"?activeServices.length:shownList.length} поз.</span><svg class="pl-car" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
          ${lo?`<div class="pl-pop">
            ${kind!=="services"?`<div class="pl-head">
              <div class="chips">${[["","Все"],...topCats.map(g=>[g,g])].map(([k,l])=>`<button type="button" class="chip ${k?"":"on"}" data-plg="${esc(k)}">${esc(l)}<b>${catCount(k)}</b></button>`).join("")}</div>
            </div>`:""}
            <div class="pl-body">${catalogRowsHtml}</div>
          </div>`:""}
        </div>
      </section>

      <section class="card cartcard ${P.cart.length?"":"is-empty"}" id="pos-panel-cart" aria-label="Чек" tabindex="-1">
        <div class="card-h">
          <h2>${pilot?"":'<span class="pos-desk-kicker" aria-hidden="true">02</span>'}Чек${nPos?` <span class="pos-cart-badge">${nPos}</span>`:""}</h2>
          <span class="row-f">
            ${P.cart.length?`<button type="button" class="btn sm ghost" data-act="posPark" title="Отложить чек (F4)">Отложить <kbd class="pos-kbd-inline">F4</kbd></button><button type="button" class="btn sm ghost danger" data-act="${pilot?"posClear":"posAskClear"}" aria-label="Очистить чек" title="Очистить чек">${App.ico("x","sm")}</button>`:""}
          </span>
        </div>
        ${pilot?pilotParkedHtml():parkedHtml()}
        <div class="clist">
        ${P.cart.length?P.cart.map((i,k)=>{
          const p=App.byId("products",i.productId);
          const below=p&&num(i.price)-num(i.disc)/Math.max(1,num(i.qty))<num(i.unitId?i.cost:p.cost);
          const qtyDisabled=i.productId&&!wh?"disabled":"";
          const lineGross=num(i.qty)*num(i.price);
          const lineNet=Math.max(0,lineGross-num(i.disc));
          const warr=p?posCatalogWarranty(p):num(i.warranty);
          return `<div class="cline ${num(i.price)>0?"":"noprice"}">
            <div class="cl-top">
              <div class="cl-name">
                <b>${pilot?esc(i.name):`<button type="button" class="pos-item-name" data-act="posLineOpen" data-id="${k}">${esc(i.name)}</button>`}${num(i.price)>0?"":' <span class="pill bad">нет цены</span>'}${i.productId?"":` <span class="pill ${i.kind==="goods"?"":"info"}">${i.kind==="goods"?"вне каталога":"услуга"}</span>`}</b>
                <div class="cl-meta">
                  <span class="num" data-line-unit-price>${posMoney(num(i.price))} × ${num(i.qty)} шт.</span>
                  ${!pilot&&App.can("price")?`<button type="button" class="pos-price-link" data-act="posEditPrice" data-id="${k}" aria-label="Изменить цену: ${esc(i.name)}">Изменить цену</button>`:""}
                  ${i.serial?`<span class="cl-tag mono num">${esc(App.codeLbl(i.productId)+" "+i.serial)}</span>`:""}
                  ${i.battery!=null&&i.battery!==""?`<span class="cl-tag num">АКБ ${esc(i.battery)}%</span>`:""}
                  ${warr>0?`<span class="cl-tag">гар. ${warr} мес.</span>`:""}
                  ${below?'<span class="pill bad">ниже закупки</span>':""}
                </div>
              </div>
              <div class="pos-line-actions">
                <div class="cl-q">${i.serial?'<span class="pos-ser-one">1 экз.</span>':`<button type="button" class="btn sm" data-act="posQty" data-id="${k}|-1" aria-label="Уменьшить количество" ${qtyDisabled}>−</button><input type="number" min="1" value="${num(i.qty)}" data-cart="${k}" data-f="qty" id="cq${k}" inputmode="numeric" aria-label="Количество" ${qtyDisabled}><button type="button" class="btn sm" data-act="posQty" data-id="${k}|1" aria-label="Увеличить количество" ${qtyDisabled}>+</button>`}</div>
                <button type="button" class="btn sm ghost danger" data-act="posDel" data-id="${k}" aria-label="Убрать из чека">${App.ico("x","sm")}</button>
              </div>
            </div>
            <div class="pos-line-bottom">
              <details class="pos-line-edit" id="posEdit${esc(i.line||k)}" ${!num(i.price)&&App.can("price")?"open":""}>
                <summary>${App.can("price")?"Цена, скидка и гарантия":"Скидка и гарантия"}${num(i.disc)?` <span class="okc num">(−${money(i.disc)})</span>`:""}</summary>
                <div class="pos-line-fields">
                  ${App.can("price")?`<label>Цена в этом чеке, ₽<input type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="${num(i.price)||""}" data-cart="${k}" data-f="price" data-receipt-price="${esc(i.line||String(k))}" id="cp${k}" aria-describedby="cpHelp${k}"><small id="cpHelp${k}" class="badc" hidden>Введите цену больше нуля, не больше двух знаков после запятой.</small></label>`:""}
                  <label>Скидка, ₽<input type="number" min="0" value="${num(i.disc)||""}" data-cart="${k}" data-f="disc" id="cd${k}" placeholder="0"></label>
                  ${i.productId?`<div class="pos-desk-warranty"><span class="muted">Гарантия по каталогу</span><b>${warr?warr+" мес.":"Без гарантии"}</b></div>`:`<label>Гарантия, мес.<input type="number" min="0" max="60" value="${warr||""}" data-cart="${k}" data-f="warranty" id="cw${k}" placeholder="0"></label>`}
                </div>
                ${lineGross>0?`<div class="qk pos-disc-chips">${[[5,"−5%"],[10,"−10%"],[15,"−15%"],[-100,"−100 ₽"],[-500,"−500 ₽"],[0,"Без скидки"]].map(([v,lbl])=>`<button type="button" class="chip" data-act="posLineDiscQ" data-id="${k}|${v}">${lbl}</button>`).join("")}</div>`:""}
                ${i.productId?"":`<div class="qk pos-disc-chips">${[[0,"Без гар."],[1,"1 мес."],[3,"3 мес."],[12,"12 мес."]].map(([m,lbl])=>`<button type="button" class="chip ${warr===m&&m>0?"on":""}" data-act="posLineWarrQ" data-id="${k}|${m}">${lbl}</button>`).join("")}</div>`}
              </details>
              <div class="pos-line-sum">
                ${num(i.disc)>0?`<s class="muted num">${posMoney(lineGross)}</s>`:""}
                <b class="pos-line-total num">${posMoney(lineNet)}</b>
              </div>
            </div>
          </div>`;
        }).join("")
        :`<div class="empty pos-cart-empty">
            <b>Чек пока пуст</b>
            <span>Найдите товар по названию или отсканируйте код.</span><button type="button" class="btn pos-desk-find" data-act="posFocusCatalog">К поиску товара</button>
          </div>`}
        </div>
        ${upsellSvcs.length?`<div class="pos-upsell">
          <span class="muted">Добавить к устройству:</span>
          <div class="pos-upsell-chips">${upsellSvcs.map(sv=>`<button type="button" class="chip" data-act="posQuickService" data-id="${esc(sv.id)}">+ ${esc(sv.name)} · <b class="num">${money(sv.price)}</b></button>`).join("")}</div>
        </div>`:""}
      ${pilot?"</section>":""}
      <section class="${pilot?"card ":""}settlement" id="pos-panel-pay" aria-label="Клиент и расчёт" tabindex="-1">
        <div class="pos-pay-head">
          <h2>${pilot?"Расчёт":"Оплата"}</h2>
          ${(P.discPct||P.discSum||P.tiAmt)?`<button type="button" class="btn sm ghost" data-act="posDiscPctQ" data-id="0" title="Сбросить общую скидку">Сброс скидки</button>`:""}
        </div>
        ${pilot?clientPanel:""}
        <div class="pos-payment">
          ${pilot?posAdjustments:""}

          ${totalClientSavings>0||num(P.tiAmt)>0?`<div class="sumlines pos-sum-breakdown">
            <span>Сумма позиций</span><span class="num">${money(t.sub+lineDiscTotal)}</span>
            ${totalClientSavings>0?`<span>Выгода клиента (скидка)</span><span class="okc num">−${money(totalClientSavings)}</span>`:""}
            ${num(P.tiAmt)>0?`<span>Зачёт Trade-In</span><span class="okc num">−${money(P.tiAmt)}</span>`:""}
          </div>`:""}

          <div class="pos-total-row">
            <div class="ptr-lbl"><span>Итого к оплате</span><small>${App.nw(nPos,"товар","товара","товаров")}</small></div>
            <b id="posTotal" class="num">${posMoney(t.total)}</b>
          </div>

          ${shiftBlocksPayment?`<div class="pos-shift-block">
            <div><strong>Оплата после открытия смены</strong><p>${App.can("shift")?"Позиции и данные клиента останутся в чеке.":"Попросите ответственного открыть смену."}</p></div>
            ${App.can("shift")?'<button type="button" class="btn pri" data-act="openShiftDlg">Открыть смену</button>':""}
          </div>`:`<div class="pos-payment-buttons">
            <button type="button" class="btn pri pos-cash" data-act="posPay" data-id="cash" ${paymentDisabled}><span>Наличные</span> <kbd>F8</kbd></button>
            <button type="button" class="btn pri pos-noncash" data-act="posPay" data-id="noncash" ${paymentDisabled}><span>Карта</span> <kbd>F9</kbd></button>
            <button type="button" class="btn pos-sbp" data-act="posPay" data-id="sbp" ${paymentDisabled}>Оплата по СБП</button>
            <button type="button" class="btn pos-split" data-act="posPay" data-id="split" ${paymentDisabled}>Смешанная оплата</button>
          </div>`}
          ${pilot?"":`<details class="pos-desk-customer" id="posDeskCustomer" ${c||P.phone||P.name?"open":""}><summary>Клиент <span>${c?esc(c.name):"необязательно"}</span></summary>${clientPanel}</details>${posAdjustments}`}
        </div>
      </section>
      ${pilot?"":"</section>"}
    </div>
    ${!pilot&&step==="catalog"&&nPos>0?`<div class="pos-float-cart pos-quick-dock" role="region" aria-label="Текущий чек">
      <button type="button" class="pfc-info" data-act="posStep" data-id="cart" aria-label="Открыть чек"><span>Чек · ${nPos}</span><b data-receipt-total>${posMoney(t.total)}</b></button>
      ${shiftBlocksPayment?`<span class="pos-dock-note">Для оплаты откройте смену</span>`:`<div class="pfc-acts">
        <button type="button" class="btn sm" data-act="posPay" data-id="cash" ${paymentDisabled}>Наличные</button>
        <button type="button" class="btn sm pri" data-act="posPay" data-id="noncash" ${paymentDisabled}>Карта</button>
      </div>`}
    </div>`:""}
    ${pilot&&P.cart.length?`<div class="paybar"><span class="pb-n">${App.nw(nPos,"товар","товара","товаров")}</span><b>${posMoney(t.total)}</b><button class="btn pri" data-act="posPay" ${paymentDisabled}>Оплата</button></div>`:""}
    ${pilot&&!App.restoredPos?`<details class="shift-tools" id="shiftTools"><summary class="btn">Операции смены и итоги</summary><div>${posToday()}${sh?`<div class="shiftbottom">${shiftBar}<div class="sb-acts"><button class="btn" data-act="posSalesDlg">Чеки и возврат</button><button class="btn" data-act="cashMove" data-id="in">Внесение</button>${App.can("cashout")?'<button class="btn" data-act="cashMove" data-id="out">Изъятие</button>':""}<button class="btn" data-act="xReport">X-отчёт</button><button class="btn" data-act="closeShift">Закрыть смену</button></div></div>`:""}</div></details>`:""}`;
  },
  after(){
    const box=$("#plist"), mainSearch=$("#posQ");
    App.bindPosSearch((product,unit)=>posAdd(product.id,unit),App.workflowPilot?.()?null:{
      matches:raw=>{
        const normalize=s=>String(s||"").toLocaleLowerCase("ru-RU").replace(/ё/g,"е").trim();
        const q=normalize(raw);
        if(q.length<2||!/[a-zа-я]/.test(q))return [];
        const words=q.split(/\s+/);
        return (S.services||[]).filter(s=>s.active!==false&&num(s.price)>0&&words.every(w=>normalize(s.name+" "+(s.group||"")).includes(w)))
          .sort((a,b)=>Number(normalize(b.name)===q)-Number(normalize(a.name)===q)).slice(0,5);
      },
      pick:id=>ACT.posQuickService(id)
    });
    if(box&&box.querySelector(".pl-body")){
      const q=mainSearch,body=box.querySelector(".pl-body");
      let grp=App.ui.plGrp||"";
      const apply=()=>{
        const raw=q?q.value.trim().toLowerCase():"";
        const words=raw.split(/\s+/).filter(Boolean);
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
      if(chips.length){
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
        syncChips();
      }else{
        grp="";
      }
      apply();
      body.scrollTop=App.ui.posListScroll||0;
      body.addEventListener("scroll",()=>{App.ui.posListScroll=body.scrollTop});
      if(q){
        q.addEventListener("input",()=>{apply();body.scrollTop=0});
        q.addEventListener("keydown",e=>{
          if(e.key!=="Escape")return;
          if(q.value){
            q.value=App.ui.posSearch="";
            if($("#posPick"))$("#posPick").hidden=true;
            apply();
          }
        });
      }
    }
    if(App.workflowPilot?.()&&mainSearch){
      const lookup=raw=>{
        const code=raw.trim().toUpperCase();
        if(!code||App.findByCode(code)||App.findUnit?.(code))return null;
        const here=App.point()?.id;
        const jobs=[[S.repairs.filter(r=>r.pointId===here),"openRepair"],[S.preorders.filter(o=>o.pointId===here),"pzOpen"],[S.siteorders,"openSO"],[S.siteinquiries||[],"openSI"]];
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
    document.querySelectorAll("[data-pos]").forEach(el=>el.addEventListener("input",()=>{const f=el.dataset.pos;P[f]=["discPct","discSum","tiAmt"].includes(f)?num(el.value):el.value;
      if(f==="phone"){const c=App.findCustomerByPhone(P.phone);if(c){if(!P.name)P.name=c.name;if(!P.manualPct)P.discPct=num(c.discount)}}
      if(f==="discPct")P.manualPct=true;
      if(f==="whId"){P.cart=P.cart.filter(i=>{const p=App.byId("products",i.productId);if(i.unitId){const u=App.byId("units",i.unitId);return u&&u.status==="in_stock"&&u.whId===el.value}return p&&App.qtyIn(p,el.value)>=num(i.qty)});}
      App.schedule()}));
    // A receipt price editor keeps the same input node while typing, including on mobile.
    document.querySelectorAll("[data-receipt-price]").forEach(el=>{
      const row=el.closest(".cline"), help=document.getElementById("cpHelp"+el.dataset.cart);
      const updateValidity=()=>{
        const price=receiptPrice(el.value);
        const invalid=!(price>0);
        if(invalid)el.setAttribute("aria-invalid","true");
        else el.removeAttribute("aria-invalid");
        help.hidden=!invalid;
        return price;
      };
      if(document.activeElement===el)updateValidity();
      el.addEventListener("input",()=>{
        const item=P.cart[+el.dataset.cart];
        if(!App.can("price")||!item||String(item.line||el.dataset.cart)!==el.dataset.receiptPrice)return;
        item.price=updateValidity()??0;
        row.querySelector("[data-line-unit-price]").textContent=posMoney(item.price)+" × "+num(item.qty)+" шт.";
        row.querySelector(".pos-line-total").textContent=posMoney(Math.max(0,posCents(item.price)*num(item.qty)-posCents(item.disc))/100);
        const gross=row.querySelector(".pos-line-sum s");
        if(gross)gross.textContent=posMoney(posCents(item.price)*num(item.qty)/100);
        const total=posMoney(posTotals().total);
        document.querySelectorAll("#posTotal,[data-receipt-total],.paybar>b").forEach(node=>{node.textContent=total});
      });
      el.addEventListener("blur",()=>{
        const price=receiptPrice(el.value);
        if(price>0)el.value=String(price).replace(".",",");
        App.schedule();
      });
      el.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();e.stopPropagation();el.blur()}});
    });
    document.querySelectorAll("[data-cart]:not([data-receipt-price])").forEach(el=>el.addEventListener("input",()=>{
      const i=P.cart[+el.dataset.cart];if(!i)return;
      const v=el.dataset.f==="qty"?Math.floor(num(el.value)):num(el.value);
      if(el.dataset.f==="qty"&&i.productId){
        const wh=posWh();
        if(!wh){el.value=i.qty;return App.toast(POS_WAREHOUSE_ERROR)}
        const max=App.qtyIn(App.byId("products",i.productId),wh);
        i.qty=Math.max(1,Math.min(v||1,max));
        if(v>max)App.toast("На складе только "+max);
      }else if(el.dataset.f==="qty")i.qty=Math.max(1,v||1);
      else if(el.dataset.f==="warranty"&&!i.productId)i.warranty=Math.max(0,Math.min(60,Math.floor(v)));
      else if(el.dataset.f==="disc")i[el.dataset.f]=Math.max(0,posCents(v)/100);
      App.schedule();
    }));
  }
};

ACT.posLineOpen=k=>{
  const line=P.cart[+k];
  if(!line)return;
  const state=JSON.stringify([line.price,line.qty,line.disc,line.warranty]);
  const product=line.productId&&App.byId("products",line.productId);
  const serialized=Boolean(line.serial||line.unitId),qtyLocked=serialized||Boolean(line.productId&&!posWh());
  let kind="rub";
  const priceAccess=App.can("price");
  App.openModal(App.head("Позиция")+`<div class="pos-item-editor">
    <header><b>${esc(line.name)}</b>${line.serial?`<small class="mono">${esc(line.serial)}</small>`:""}</header>
    <label for="posItemPrice">Цена в этом чеке, ₽</label>
    <input id="posItemPrice" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="${num(line.price)||""}" ${priceAccess?"":"readonly"}>
    <label for="posItemQty">Количество</label>
    <div class="pos-item-step">
      <button type="button" class="btn" data-act="posItemStep" data-id="-1" aria-label="Уменьшить количество" ${qtyLocked?"disabled":""}>−</button>
      <input id="posItemQty" type="text" inputmode="numeric" autocomplete="off" value="${num(line.qty)}" ${qtyLocked?"disabled":""}>
      <button type="button" class="btn" data-act="posItemStep" data-id="1" aria-label="Увеличить количество" ${qtyLocked?"disabled":""}>+</button>
    </div>
    <label for="posItemDisc">Скидка на позицию</label>
    <div class="pos-item-discount">
      <input id="posItemDisc" type="text" inputmode="decimal" autocomplete="off" value="${num(line.disc)||""}">
      <div role="group" aria-label="Вид скидки">
        <button type="button" class="btn" data-act="posItemDiscKind" data-id="rub" aria-pressed="true">₽</button>
        <button type="button" class="btn" data-act="posItemDiscKind" data-id="pct" aria-pressed="false">%</button>
      </div>
    </div>
    ${!line.productId?`<label for="posItemWarranty">Гарантия, мес.</label><input id="posItemWarranty" type="text" inputmode="numeric" value="${num(line.warranty)||""}">`:""}
    <div class="pos-item-total"><span>Итого за позицию</span><b id="posItemTotal" class="num">—</b></div>
    <p id="posItemWarn" class="badc" role="status" hidden></p>
    <div class="pos-item-actions">
      <button type="button" class="btn danger" data-act="posItemRemove">Убрать из чека</button>
      <button type="button" class="btn pri" data-act="posItemApply" id="posItemApply">Применить</button>
    </div>
  </div>`);
  const read=()=>{
    const qtyRaw=$("#posItemQty").value.trim(),qty=/^\d{1,6}$/.test(qtyRaw)?Number(qtyRaw):0;
    const price=priceAccess?receiptPrice($("#posItemPrice").value):num(line.price);
    const dv=$("#posItemDisc").value.trim(),disc=dv?receiptPrice(dv):0;
    const gross=posCents(price)*qty,off=kind==="pct"?Math.round(gross*num(disc)/100):posCents(disc);
    const wr=$("#posItemWarranty")?.value.trim()||"",warranty=wr&&/^\d{1,2}$/.test(wr)?Number(wr):0;
    const wh=posWh(),others=P.cart.filter(x=>x!==line&&x.productId===line.productId).reduce((sum,x)=>sum+num(x.qty),0);
    const available=line.productId&&!serialized?Math.max(0,(product?App.qtyIn(product,wh):0)-others):Infinity;
    let error="";
    if(!(price>0))error="Введите цену больше нуля, не больше двух знаков после запятой.";
    else if(!qty||(serialized&&qty!==num(line.qty)))error="Проверьте количество.";
    else if(line.productId&&!wh)error=POS_WAREHOUSE_ERROR;
    else if(qty>available)error="На складе доступно: "+available;
    else if(disc===null||(kind==="pct"&&disc>100)||off>gross)error="Скидка не может быть больше суммы позиции.";
    else if(wr&&(!/^\d{1,2}$/.test(wr)||warranty>60))error="Укажите гарантию от 0 до 60 месяцев.";
    return {qty,price,off:off/100,gross,sale:Math.max(0,gross-off),warranty,error};
  };
  const update=()=>{
    const d=read(),note=$("#posItemWarn");
    $("#posItemTotal").textContent=posMoney(d.sale/100);
    $("#posItemApply").disabled=!!d.error;
    note.hidden=!d.error;note.textContent=d.error;
  };
  const stillCurrent=()=>P.cart.includes(line)&&JSON.stringify([line.price,line.qty,line.disc,line.warranty])===state;
  ACT.posItemStep=delta=>{if(!qtyLocked){const field=$("#posItemQty");field.value=Math.max(1,Math.min(999999,Math.floor(num(field.value)||1)+num(delta)));update()}};
  ACT.posItemDiscKind=next=>{
    if(next===kind||!["rub","pct"].includes(next))return;
    const d=read();
    kind=next;
    $("#posItemDisc").value=d.off?(next==="pct"?Math.min(100,Math.round(d.off*1000000/Math.max(1,d.gross))/100):d.off):"";
    document.querySelectorAll(".pos-item-discount [data-act=posItemDiscKind]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.id===kind)));
    update();
  };
  ACT.posItemApply=()=>{
    if(!stillCurrent()){App.closeModal();return App.toast("Позиция уже изменилась. Откройте её заново")}
    if(priceAccess&&!App.can("price")){App.closeModal();return App.toast("Нет права менять цену")}
    const d=read();if(d.error)return update();
    Object.assign(line,{qty:d.qty,price:d.price,disc:d.off});
    if(!line.productId)line.warranty=d.warranty;
    App.closeModal();App.schedule();
  };
  ACT.posItemRemove=()=>{
    if(!stillCurrent()){App.closeModal();return App.toast("Позиция уже изменилась. Откройте её заново")}
    const ix=P.cart.indexOf(line);App.closeModal();ACT.posDel(ix);
  };
  const editor=document.querySelector(".pos-item-editor");
  editor.addEventListener("input",update);
  editor.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.isComposing&&e.target.matches("input")){e.preventDefault();ACT.posItemApply()}});
  if(priceAccess){$("#posItemPrice").focus();$("#posItemPrice").select()}
  update();
};
ACT.posEditPrice=k=>{
  if(!App.can("price")||!/^\d+$/.test(String(k)))return;
  const input=document.getElementById("cp"+k),details=input?.closest("details");
  if(!details)return;
  details.open=true;
  input.focus();
  input.select();
};
ACT.posFocusCatalog=()=>{
  ACT.posStep("catalog");
  $("#posQ")?.focus();
};
ACT.posScope=k=>{App.ui.posScope=k;App.ui.plGrp="";App.render()};
ACT.posKind=k=>{App.ui.posKind=k||"all";App.ui.plGrp="";App.render()};
ACT.posCustClear=()=>{
  const oldC=App.findCustomerByPhone(P.phone);
  P.phone="";P.name="";App.ui.posCustQ="";
  if(oldC&&!P.manualPct&&num(P.discPct)===num(oldC.discount))P.discPct=0;
  App.schedule();
};
ACT.posLineDiscQ=arg=>{
  const [k,v]=String(arg).split("|"),i=P.cart[+k];if(!i)return;
  const n=num(v),gross=num(i.qty)*num(i.price);
  i.disc=n===0?0:n>0?Math.round(gross*n/100):Math.min(gross,Math.abs(n));
  App.schedule();
};
ACT.posLineWarrQ=arg=>{
  const [k,m]=String(arg).split("|"),i=P.cart[+k];if(!i)return;
  if(!i.productId)i.warranty=Math.max(0,Math.min(60,Math.floor(num(m))));
  App.schedule();
};
ACT.posDiscPctQ=v=>{
  const n=num(v);
  P.discPct=n;P.manualPct=n>0;
  if(n===0)P.discSum=0;
  App.schedule();
};

/* Быстрое переключение склада кассы прямо с экрана кассы (для владельца/управляющего) */
ACT.posWhDlg=()=>{
  if(!App.can("settings"))return;
  const pt=App.point();if(!pt)return;
  const whs=App.whs();
  App.openModal(App.head("Склад кассы · "+esc(pt.name))+`
    <p class="muted">Выберите склад, с которого касса показывает наличие и списывает продажи этой точки.</p>
    <div class="whlist">${whs.map(w=>{
      const cnt=S.products.filter(p=>!p.archived&&App.qtyIn(p,w.id)>0).length;
      const pcs=S.products.filter(p=>!p.archived).reduce((s,p)=>s+Math.max(0,App.qtyIn(p,w.id)),0);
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
    if(w.pointId!==pt.id)await App.api.update("warehouses",w.id,{point_id:pt.id});
    const upd={cash_wh:w.id};
    if(!pt.serviceWh||pt.serviceWh===pt.cashWh)upd.service_wh=w.id;
    await App.api.update("points",pt.id,upd);
    await App.reload(["points","warehouses","products"]);
    App.ui.posScope="here";
    App.closeModal();
    App.toast("Склад кассы: "+w.name);
  }catch(e){btn.disabled=false;App.toast(e.message)}
};

/* Быстрое перемещение с другого склада или оприходование товара прямо в чек */
function openPosStockHelper(p,wh){
  const canMove=App.can("stock");
  const canRcv=canMove||(App.settings().approvals?.sellerReceive!==false);
  const otherWhs=App.whs().filter(w=>w.id!==wh&&App.qtyIn(p,w.id)>0);
  if((!canMove&&!canRcv)||p.trackSerial){
    const o=App.whereElse(p,wh);
    return App.toast("Нет на складе «"+App.whName(wh)+"»"+(o?". Есть: "+o+" — сделайте перемещение":""));
  }
  const mode=canMove&&otherWhs.length?"transfer":"in";
  App.openModal(App.head("Нет на складе кассы")+`
    <p style="margin:0"><b>${esc(p.name)}</b> отсутствует на складе «${esc(App.whName(wh))}».</p>
    <div class="form" style="margin-top:10px">
      ${canMove&&otherWhs.length?App.fld("psfFrom","Переместить со склада",App.sel("psfFrom",otherWhs.map(w=>[w.id,`${w.name} (в наличии: ${App.qtyIn(p,w.id)} шт.)`]),otherWhs[0].id),"full"):""}
      ${App.fld("psfQty","Количество для кассы, шт.",App.inp("psfQty","1","number","1",'min="1"'))}
      ${App.fld("psfPrice","Цена продажи, ₽",App.inp("psfPrice",num(p.price)||"","number","0",App.can("price")?"":"disabled"))}
    </div>
    <p class="muted" style="margin:8px 0 0">${mode==="transfer"?"Создастся и проведётся документ перемещения на склад кассы, после чего товар сразу добавится в чек.":"Создастся и проведётся быстрый приход на склад кассы, после чего товар сразу добавится в чек."}</p>
    <div class="acts">
      <button type="button" class="btn" data-act="close">Отмена</button>
      ${App.can("settings")&&otherWhs.length?`<button type="button" class="btn" data-act="posWhSet" data-id="${esc(otherWhs[0].id)}">Сделать «${esc(otherWhs[0].name)}» складом кассы</button>`:""}
      <button type="button" class="btn pri" data-act="posStockFixOk" data-id="${esc(p.id)}|${mode}">${mode==="transfer"?"Переместить и в чек":"Оприходовать и в чек"}</button>
    </div>`);
}
ACT.posStockFixOk=async(arg,btn)=>{
  if(btn?.disabled)return;
  const [pid,mode]=String(arg).split("|");
  const p=App.byId("products",pid),wh=posWh();
  if(!p||!wh)return App.toast(POS_WAREHOUSE_ERROR);
  const qty=Math.max(1,Math.round(num(App.val("psfQty"))||1));
  const price=num(App.val("psfPrice"))||num(p.price);
  if(price<=0)return App.toast("Укажите цену продажи");
  btn.disabled=true;
  try{
    if(App.can("price")&&price!==num(p.price))await App.api.update("products",p.id,{price});
    const fromWh=mode==="transfer"?App.val("psfFrom"):null;
    if(mode==="transfer"){
      if(!fromWh)throw new Error("Выберите склад-источник");
      if(qty>App.qtyIn(p,fromWh))throw new Error("На выбранном складе только "+App.qtyIn(p,fromWh)+" шт.");
    }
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
ACT.posSalesDlg=()=>{
  if(!posHistoryReady())return App.toast(posHistoryNotice());
  const pt=App.point();
  const draw=(qText="")=>{
    const q=qText.trim().toLowerCase();
    const list=App.sortDesc(S.sales.filter(s=>(!pt||s.pointId===pt.id)&&(!q||[s.num,(App.cust(s.customerId)||{}).name,(App.cust(s.customerId)||{}).phone,(s.items||[]).map(i=>i.name+" "+i.serial).join(" ")].join(" ").toLowerCase().includes(q)))).slice(0,40);
    const rows=list.map(s=>{
      const c=App.cust(s.customerId);
      const canRet=App.can("ret")&&(s.items||[]).some(i=>num(i.qty)-App.returnedQty(s.id,i.productId,i.line)>0);
      const stBadge=s.status==="returned"?'<span class="pill bad">возврат</span>':s.status==="partial"?'<span class="pill warn">част. возврат</span>':'<span class="pill ok">проведён</span>';
      return `<tr>
        <td><b>${esc(s.num)}</b> ${stBadge}<span class="sub">${App.dtt(s.createdAt)}</span></td>
        <td><span class="clamp2">${esc((s.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", ")||"—")}</span>${c?`<span class="sub">${esc(c.name)} · ${esc(c.phone)}</span>`:""}</td>
        <td class="n"><b>${money(s.total)}</b><span class="sub">${esc(App.paysText(s.payments))}</span></td>
        <td class="n"><div class="row-f" style="justify-content:flex-end;gap:6px">
          <button type="button" class="btn sm" data-act="openSale" data-id="${esc(s.id)}">Чек</button>
          ${canRet?`<button type="button" class="btn sm danger" data-act="returnDlg" data-id="${esc(s.id)}">Возврат</button>`:""}
        </div></td>
      </tr>`;
    }).join("")||'<tr><td colspan="4" class="empty">Чеков по этой точке пока нет</td></tr>';
    const bodyHtml=App.head("Чеки и возврат"+(pt?" · "+esc(pt.name):""))+`
      <div class="row-f"><input id="posSalesQ" type="search" value="${esc(qText)}" placeholder="Поиск по № чека, товару, телефону клиента" autocomplete="off" style="flex:1"></div>
      <div class="tbl-wrap"><table><thead><tr><th>Чек</th><th>Товары и клиент</th><th class="n">Сумма</th><th class="n">Действия</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="acts"><button type="button" class="btn" data-act="close">Закрыть</button></div>`;
    if(!$("#scrim").hidden&&$("#posSalesQ")){$("#modal").querySelector("tbody").innerHTML=rows}
    else{
      App.openModal(bodyHtml,{wide:true});
      $("#posSalesQ")?.addEventListener("input",e=>draw(e.target.value));
    }
  };
  draw("");
};

function posAdd(pid,unit){
  if(!canOperatePos())return;
  const p=App.byId("products",pid),wh=posWh();if(!p)return;
  if(!wh)return App.toast(POS_WAREHOUSE_ERROR);
  if(p.approval==="pending_create")return App.toast("«"+p.name+"» ещё не подтверждён управляющим — продать его нельзя");
  if(p.trackSerial){
    const add=u=>{
      if(!canOperatePos())return;
      if(posWh()!==wh)return App.toast("Склад изменился. Выберите экземпляр заново");
      if(App.localPos?.held(u.id))return App.toast("Экземпляр уже выдан по чеку на устройстве");
      if(P.cart.some(i=>i.unitId===u.id))return App.toast("Этот экземпляр уже в чеке");
      if(u.status!=="in_stock")return App.toast(App.codeLbl(u.productId)+" "+App.unitCode(u)+": "+(App.UNIT_ST[u.status]||[u.status])[0].toLowerCase());
      if(u.whId!==wh)return App.toast("Этот экземпляр на складе «"+App.whName(u.whId)+"» — сделайте перемещение");
      P.cart.push({line:App.uid("ln"),productId:pid,unitId:u.id,name:p.name,qty:1,price:App.unitPrice(u,p),cost:num(u.cost),disc:0,serial:App.unitCode(u),
        battery:u.batteryHealth,warranty:posCatalogWarranty(p)});App.schedule()};
    if(unit&&typeof unit==="object"&&unit.id)return add(unit);
    return App.chooseUnit({productId:pid,wh,exclude:P.cart.map(i=>i.unitId).filter(Boolean),title:"Какой экземпляр продаём?",onPick:add});
  }
  const have=App.qtyIn(p,wh);
  if(have<=0)return openPosStockHelper(p,wh);
  const ex=P.cart.find(i=>i.productId===pid);
  if(ex){if(ex.qty>=have){App.toast("На складе только "+have);return}ex.qty++}
  else P.cart.push({line:App.uid("ln"),productId:pid,name:p.name,qty:1,price:num(p.price),cost:num(p.cost),disc:0,serial:p.serial||"",warranty:posCatalogWarranty(p)});
  App.schedule();
}
ACT.posAdd=id=>posAdd(id);
ACT.posListT=()=>{App.ui.posListOpen=App.ui.posListOpen===true?false:true;App.ui._plFocus=0;App.render()};
ACT.posPickL=id=>posAdd(id);
/* произвольная позиция: услуга или товар, которого нет в справочнике (без списания со склада) */
const PC={kind:"service"},PC_FALLBACK_SVC=[{name:"Наклейка защитного стекла",price:500},{name:"Наклейка гидрогелевой плёнки",price:1000},{name:"Перенос данных",price:1500},{name:"Настройка устройства",price:1000}];
ACT.posCustom=()=>{
  const cost=App.can("cost"),svcList=()=>(S.services&&S.services.length?S.services.filter(s=>s.active!==false):PC_FALLBACK_SVC);
  if((!S.services||!S.services.length)&&App.reload)App.reload(["services"]).then(()=>{const el=document.getElementById("pcName");if(el&&document.activeElement===el)el.dispatchEvent(new Event("focus"))}).catch(()=>{});
  App.openModal(App.head("Позиция вне каталога")+`
    <div class="chips" style="margin-bottom:12px"><button class="chip ${PC.kind==="service"?"on":""}" data-act="pcKind" data-id="service">Услуга</button><button class="chip ${PC.kind==="goods"?"on":""}" data-act="pcKind" data-id="goods">Товар</button></div>
    <div class="form">
      ${App.fld("pcName","Название",App.inp("pcName","","text",PC.kind==="service"?"Например: наклейка плёнки":"Например: чехол без штрихкода",'autocomplete="off"'),"full")}
      ${App.fld("pcPrice","Цена, ₽",App.inp("pcPrice","","number","0"))}${App.fld("pcQty","Количество",App.inp("pcQty","1","number","1",'min="1"'))}
      ${cost?App.fld("pcCost","Себестоимость, ₽",App.inp("pcCost","","number","0")):""}${App.fld("pcWar","Гарантия, мес.",App.inp("pcWar","","number","0",'min="0" max="60"'))}
      ${PC.kind==="goods"?App.fld("pcSn","Серийный номер (если есть)",App.inp("pcSn","","text","",'autocomplete="off"'),"full"):""}
    </div>
    <p class="muted" style="margin:10px 0 0">Позиция попадёт в чек и выручку, но не спишется со склада${PC.kind==="goods"?". Если товар будет продаваться регулярно — заведите его в каталоге":""}.</p>
    <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="pcAdd">Добавить в чек</button></div>`);
  const nm=document.getElementById("pcName");
  if(App.comboPicker)App.comboPicker("pcName",()=>(PC.kind==="service"?svcList():S.products.filter(p=>!p.archived).slice(0,60)).map(x=>({value:x.name,label:x.name,sub:money(x.price),price:x.price})),{onPick:it=>{const pr=document.getElementById("pcPrice");if(pr&&it&&it.price!=null)pr.value=num(it.price)||""}});
  nm.addEventListener("input",()=>{const x=svcList().find(x=>x.name===nm.value);const pr=document.getElementById("pcPrice");if(x&&pr&&!pr.value)pr.value=x.price});
  setTimeout(()=>nm.focus(),0);
};
ACT.pcKind=k=>{PC.kind=k;ACT.posCustom()};
ACT.pcAdd=()=>{
  if(!canOperatePos())return;
  const name=App.val("pcName"),price=num(App.val("pcPrice")),qty=Math.max(1,Math.round(num(App.val("pcQty"))||1));
  if(!name)return App.toast("Укажите название");
  if(price<=0)return App.toast("Укажите цену больше нуля");
  const warranty=num(App.val("pcWar"));
  if(!$("#pcWar").validity.valid||!Number.isInteger(warranty))return App.toast("Укажите гарантию от 0 до 60 месяцев");
  P.cart.push({line:App.uid("ln"),productId:null,kind:PC.kind,name,qty,price:posCents(price)/100,cost:App.can("cost")?posCents(App.val("pcCost"))/100:0,disc:0,serial:App.val("pcSn").toUpperCase(),warranty});
  App.closeModal();App.schedule();
};
ACT.posDel=k=>{P.cart.splice(+k,1);App.schedule()};
ACT.posQty=v=>{
  if(!canOperatePos())return;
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
  if(!canOperatePos())return;
  const svc=App.byId("services",id);
  if(!svc||num(svc.price)<=0)return;
  const ex=P.cart.find(i=>!i.productId&&i.kind==="service"&&i.name===svc.name&&num(i.price)===num(svc.price)&&!num(i.disc));
  if(ex)ex.qty=num(ex.qty)+1;
  else P.cart.push({line:App.uid("ln"),productId:null,kind:"service",name:svc.name,qty:1,price:num(svc.price),cost:0,disc:0,warranty:0});
  App.schedule();
};
ACT.posStep=(key,trigger)=>{
  if(!["catalog","cart","pay"].includes(key)||App.ui.view!=="pos")return;
  if(key==="pay"&&!App.workflowPilot?.()){App.ui.posStep="cart";key="cart"}
  else App.ui.posStep=key;
  App.render();
  $("#main").scrollTop=0;
  if(trigger)$(trigger.closest(".pos-steps")?"#pos-step-"+key:"#pos-panel-"+key)?.focus({preventScroll:true});
};
ACT.posCat=id=>{App.ui.posCat=id;App.render()};
ACT.saleFor=id=>{if(!canOperatePos())return;const c=App.cust(id);ACT.posClear();P.phone=c.phone;P.name=c.name;P.discPct=num(c.discount);location.hash="pos";App.render()};

const PAYK=()=>Object.keys(App.PAY).concat($("#pay_debt")?["debt"]:[]);
const tenderAttrs='min="0" max="9999999999.99"';
const validTender=el=>el.validity.valid&&Math.abs(num(el.value)*100-posCents(el.value))<0.001;
function posPayment(totalCents){
  const methods=PAYK(),amount=m=>posCents(App.val("pay_"+m));
  const payments=methods.map(method=>({method,amount:amount(method)/100})).filter(p=>p.amount);
  const bonus=num(App.val("pay_bonus")),paid=methods.reduce((a,m)=>a+amount(m),0);
  const left=totalCents-posCents(bonus)-paid,cash=amount("cash"),got=posCents(App.val("payGot"));
  const received=App.val("payGot")!=="";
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
function offlinePaymentError(payments,bonus){
  const limitation=localRestriction(payments,bonus);
  if(limitation)return App.localPos?.offline()?limitation:"";
  if(payments.some(p=>p.method!=="cash")&&!$("#externalPaid")?.checked)
    return "Подтвердите поступление безналичной оплаты";
  return "";
}
ACT.posPay=mode=>{
  if(!canOperatePos())return;
  if(!App.can("sale"))return App.toast("Нет права проводить продажи");
  if(!P.cart.length)return;
  const point=App.point(),wh=posWh(point);
  if(!wh)return App.toast(POS_WAREHOUSE_ERROR);
  {const bad=posCheck();if(bad)return App.toast(bad)}
  const sh=App.openShift();if(!sh&&App.settings().requireShift)return App.toast("Сначала откройте смену");
  const t=posTotals();
  for(const i of P.cart){const p=App.byId("products",i.productId);if(p&&num(i.price)-num(i.disc)/Math.max(1,num(i.qty))<num(i.unitId?i.cost:p.cost)&&!App.can("belowCost"))return App.toast("«"+i.name+"» дешевле закупки: продать так может только управляющий")}
  const c=App.findCustomerByPhone(P.phone);
  const bal=c&&App.bonusOn&&App.bonusOn()?App.bonusBal(c.id):0,bmax=bal?Math.min(bal,Math.floor(t.total*num((App.settings().loyalty||{}).max_pay_pct||100)/100)):0;
  App.openModal(App.head("Оплата · "+posMoney(t.total),c?`<span class="pill ok">${esc(c.name)}</span>`:"")+`
    <div id="posPayment">
    <div id="localPayment" class="fbox" hidden><span id="localMode">Без сети · чек останется на устройстве до отправки.</span>
      <label id="externalLabel" hidden><input type="checkbox" id="externalPaid"> На терминале или в банке вижу подтверждение всей безналичной суммы</label>
    </div>
    ${bmax>0?`<div class="fbox bonusbox"><div class="fld"><label for="pay_bonus">Списать бонусы клиента <small class="muted">доступно ${bal}, можно списать до ${bmax}</small></label><div class="row-f">${App.inp("pay_bonus","","number","0",'min="0" max="'+bmax+'"')}<button type="button" class="btn sm" data-act="payBonusMax">Максимум (−${bmax} ₽)</button></div></div></div>`:""}
    ${c&&c.blacklisted?`<div class="banner err">Клиент в чёрном списке: ${esc(c.blackReason||"без причины")}</div>`:""}
    <div class="paym">${Object.entries(App.PAY).map(([m,l])=>`<button type="button" class="paybtn" data-act="payOne" data-id="${m}" aria-pressed="false">${l}</button>`).join("")}</div>
    <p class="muted" id="paySbpHint" hidden>Подтвердите поступление оплаты по СБП в терминале или приложении банка.</p>
    <div class="paycash" id="payCash" hidden>
      <div class="fld"><label for="payGot">Получено наличными от клиента, ₽</label>${App.inp("payGot","","number","например "+Math.ceil(Math.max(1000,t.total)/1000)*1000,tenderAttrs)}
        <div class="qk" id="payNotes"></div>
      </div>
      <div class="fld"><label>Сдача клиенту</label><b id="payChange" class="big-n num">—</b></div>
    </div>
    <details class="paysplit" id="paySplit" ${mode==="split"?"open":""}><summary>Разделить оплату по способам${App.phoneKey(P.phone).length===10?" или продать в долг":""}</summary>
    <div class="paygrid">${Object.entries(App.PAY).map(([m,l])=>`<div class="fld"><label for="pay_${m}">${l}</label><div class="row-f">${App.inp("pay_"+m,"","number","0",tenderAttrs)}<button type="button" class="btn sm" data-act="payAll" data-id="${m}">Всё</button></div></div>`).join("")}</div>
    ${App.phoneKey(P.phone).length===10?`<div class="paydebt"><div class="fld"><label for="pay_debt">В долг</label><div class="row-f">${App.inp("pay_debt","","number","0",tenderAttrs)}<button type="button" class="btn sm" data-act="payAll" data-id="debt">Всё</button></div></div>
      ${App.fld("payDue","Вернуть до",App.inp("payDue","","date"))}</div>`:`<p class="muted paydebt-hint">Продать в долг можно, если в чеке указан телефон покупателя.</p>`}</details>
    <div class="total pos-modal-total" role="status"><span id="payLeftL"></span><b id="payLeft" class="num"></b></div>
    <div class="acts"><button type="button" class="btn" data-act="close">Назад</button><button type="button" class="btn pri" data-act="posConfirm" id="payOk" data-shift="${esc(sh?.id||"")}" data-point="${esc(point.id)}" data-warehouse="${esc(wh)}" data-total="${t.totalCents}" disabled>Провести продажу</button></div></div>`);
  const form=$("#posPayment");
  const bon=()=>Math.max(0,Math.min(bmax,num(App.val("pay_bonus"))));
  const upd=()=>{
    const payment=posPayment(t.totalCents),{cash,got}=payment;
    $("#payLeft").textContent=payment.left?posMoney(Math.abs(payment.left)/100):"";
    $("#payLeft").className="num "+(payment.error?"bad":"ok");
    $("#payLeftL").textContent=payment.error||"Оплата распределена";
    form.querySelectorAll(".paybtn").forEach(b=>{
      const v=num(App.val("pay_"+b.dataset.id));
      b.classList.toggle("on",v>0);
      b.setAttribute("aria-pressed",String(v>0));
      b.querySelector("small")?.remove();
      if(v>0&&posCents(v)<t.totalCents-posCents(bon()))b.insertAdjacentHTML("beforeend",`<small>${posMoney(v)}</small>`);
    });
    $("#paySbpHint").hidden=!payment.payments.some(p=>p.method==="sbp");
    $("#payCash").hidden=cash<=0;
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
    const confirm=!localRestriction(payment.payments,payment.bonus)&&payment.payments.some(p=>p.method!=="cash");
    $("#localPayment").hidden=!local&&!confirm;
    $("#localMode").hidden=!local;
    $("#externalLabel").hidden=!confirm;
    const key=JSON.stringify([confirm,payment.payments]);
    if(external.dataset.key!==key){external.dataset.key=key;external.checked=false}
    const reason=offlinePaymentError(payment.payments,payment.bonus);
    if(reason&&!payment.error)$("#payLeftL").textContent=reason;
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
  ACT.payAll=m=>{PAYK().forEach(k=>{$("#pay_"+k).value=k===m?(t.totalCents-posCents(bon()))/100:""});upd()};
  ACT.payOne=m=>{ACT.payAll(m);if(m==="cash"){$("#payGot").value="";$("#payGot").focus();upd()}};
  ACT.payGotQ=v=>{$("#payGot").value=v;upd()};
  ACT.payBonusMax=()=>{$("#pay_bonus").value=bmax;const filled=PAYK().filter(k=>num(App.val("pay_"+k)));if(filled.length===1)ACT.payAll(filled[0]);else upd()};
  if(mode==="cash"&&t.total>0)ACT.payOne("cash");
  else if(mode==="noncash"&&t.total>0){ACT.payOne("card");$("#modal .paybtn[data-id=card]")?.focus()}
  else if(mode==="sbp"&&t.total>0){ACT.payOne("sbp");$("#modal .paybtn[data-id=sbp]")?.focus()}
  else if(mode==="split")$("#paySplit summary")?.focus();
  upd();
};
ACT.posConfirm=async(_,btn)=>{
  if(btn.disabled||!canOperatePos())return;
  const point=App.point(),wh=posWh(point);
  if(btn.dataset.shift!==(App.openShift()?.id||"")){
    App.closeModal();return App.toast("Смена изменилась. Проверьте чек и откройте оплату заново");
  }
  if(!wh||btn.dataset.point!==point.id||btn.dataset.warehouse!==wh){
    App.closeModal();
    return App.toast(wh?POS_WAREHOUSE_CHANGED:POS_WAREHOUSE_ERROR);
  }
  const t=posTotals(),bad=posCheck();
  if(bad)return App.toast(bad);
  if(t.totalCents!==Number(btn.dataset.total)){App.closeModal();return App.toast("Сумма чека изменилась. Откройте оплату заново")}
  const {payments,bonus,cash,got,error}=posPayment(t.totalCents);
  if(error)return App.toast(error);
  const restriction=offlinePaymentError(payments,bonus);
  if(restriction)return App.toast(restriction);
  const debt=payments.some(p=>p.method==="debt");
  if(debt&&App.phoneKey(P.phone).length!==10)return App.toast("Для продажи в долг укажите телефон покупателя");
  if(!App.openShift()&&App.settings().requireShift)return App.toast("Для этой оплаты нужна открытая смена");
  const modal=$("#modal"),form=$("#posPayment");
  const items=P.cart.map(i=>i.productId?{product_id:i.productId,unit_id:i.unitId||null,qty:num(i.qty),price:posCents(i.price)/100,discount:posCents(i.disc)/100}
    :{product_id:null,name:i.name,kind:i.kind,serial:i.serial||null,qty:num(i.qty),price:posCents(i.price)/100,discount:posCents(i.disc)/100,cost:num(i.cost),warranty:num(i.warranty)});
  const change=cash?Math.max(0,got-cash)/100:0,phone=P.phone,name=P.name;
  const args={p_wh:wh,p_customer:null,p_items:items,p_payments:payments,p_discount:t.disc,p_tradein_device:P.tiDev||null,p_tradein_amount:posCents(P.tiAmt)/100,p_tradein_imei:P.tiImei||null};
  if(debt)args.p_due=App.val("payDue")||null;
  btn.disabled=true;btn.textContent="Проводим…";
  form.inert=true;
  modal.setAttribute("aria-busy","true");
  let id;
  try{
    const refresh=["sales","stock","stock_movements","cash_ops","products","audit_log","units","debts"];
    if(!localRestriction(payments,bonus)){
      args.p_customer=App.findCustomerByPhone(phone)?.id||null;
      const result=await App.localPos.checkout(args,point,App.openShift(),t.total,change,P.cart);
      if(result.pending){
        modal.removeAttribute("aria-busy");
        ACT.posClear();App.closeModal();App.localPos.showCopy(result.pending);
        return;
      }
      id=result.id;
      App.refresh(...refresh);
    }else{
      if(phone||name)args.p_customer=await App.api.customer(phone,name,"Магазин");
      if(bonus)refresh.push("bonus_ops");
      id=await App.api.rpc("create_pos_sale",{p_point:point.id,p:args,p_bonus:bonus},refresh);
    }
  }catch(e){
    modal.removeAttribute("aria-busy");
    if(e.message===POS_WAREHOUSE_ERROR){
      if(btn.isConnected)App.closeModal();
      await App.reload(["points","warehouses"]);
      return App.toast(POS_WAREHOUSE_CHANGED);
    }
    form.inert=false;
    form.dispatchEvent(new Event("input"));
    return App.toast(e.message||"Ошибка продажи");
  }
  modal.removeAttribute("aria-busy");
  ACT.posClear();App.closeModal();
  App.toast("Продажа проведена"+(change?" · сдача "+posMoney(change):""));
  try{await App.reload(["sales","products","cashops","units","debts","bonusops","deals"])}
  catch(e){console.warn("Не удалось обновить данные после продажи",e)}
  if(App.ui.view==="pos"&&!P.cart.length&&$("#scrim").hidden&&App.byId("sales",id))App.saleDone(id,change);
};
/* экран «Продано»: итог крупно, сдача, печать одним нажатием, «Следующий покупатель» */
App.saleDone=function(id,change){
  const s=App.byId("sales",id);if(!s)return;
  const dev=(s.items||[]).some(i=>num(i.warranty)>0||i.serial);
  App.openModal(`<div class="sdone"><div class="sd-ok" aria-hidden="true">✓</div><h2>Продано · ${esc(s.num)}</h2>
    <div class="sd-sum num">${posMoney(s.total)}</div><div class="muted">${esc(App.paysText(s.payments))}</div>
    ${change?`<div class="sd-change">Сдача <b class="num">${posMoney(change)}</b></div>`:""}
    <div class="sd-print"><span class="muted">Печать:</span>${(s.items||[]).length||dev?`<button class="btn" data-act="printWarranty" data-id="${esc(id)}">Гарантийный талон</button>`:""}<button class="btn" data-act="printReceipt" data-id="${esc(id)}|80">Чек 80 мм</button><button class="btn" data-act="printReceipt" data-id="${esc(id)}|a4">Товарный чек A4</button></div>
    <div class="acts"><button class="btn ghost" data-act="openSale" data-id="${esc(id)}">Чек / Возврат</button><button class="btn pri big" data-act="saleNext" id="sdNext">Следующий покупатель</button></div></div>`);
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
  if(!canOperatePos())return;
  if(!App.point())return App.toast("Нет торговой точки");
  if(!App.can("shift"))return App.toast("Нет права открывать смену");
  if(App.openShift())return App.toast("Смена уже открыта");
  const last=App.sortDesc(S.shifts.filter(s=>s.pointId===App.point().id),"closedAt").find(s=>s.status==="closed");
  App.openModal(App.head("Открыть смену")+`<div class="form">${App.fld("shCash","Наличные в кассе на начало, ₽",App.inp("shCash",last?num(last.countedCash):0,"number"))}${App.fld("shNote","Комментарий",App.inp("shNote"))}</div>
  ${last?`<p class="muted">При закрытии прошлой смены ${esc(last.num)} было ${money(last.countedCash)}.</p>`:""}
  <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="openShiftOk" data-id="${esc(App.point().id)}">Открыть</button></div>`);
};
ACT.openShiftOk=async(pointId,btn)=>{
  if(!canOperatePos())return;
  if(!App.can("shift"))return App.toast("Нет права открывать смену");
  const p=App.point();
  if(!p||p.id!==pointId||App.openShift())return App.toast("Точка или смена изменилась. Откройте окно заново");
  if(btn.disabled)return;
  const cash=num(App.val("shCash")),note=App.val("shNote").trim();
  btn.disabled=true;
  try{const d=await App.api.insert("shifts",{point_id:p.id,open_cash:cash});
    await App.api.audit("Открытие смены",d.num,p.name+" · в кассе "+posMoney(cash)+(note?" · "+note:""));
    App.closeModal();App.toast("Смена "+d.num+" открыта");App.reload(["shifts"]);
  }catch(e){btn.disabled=false;App.toast(e.message)}
};
ACT.cmNoteQ=v=>{const i=document.getElementById("cmNote");if(i)i.value=v};
ACT.cashMove=dir=>{
  if(!canOperatePos())return;
  const sh=App.openShift();if(!sh)return App.toast("Смена закрыта");
  if(dir==="out"&&!App.can("cashout"))return App.toast("Изъятие делает управляющий или владелец");
  App.openModal(App.head(dir==="in"?"Внесение наличных":"Изъятие наличных")+`<div class="form">${App.fld("cmSum","Сумма, ₽",App.inp("cmSum","","number"))}${App.fld("cmNote","Основание",App.inp("cmNote","","text",dir==="in"?"Размен":"Инкассация, оплата курьеру…"))}</div>
  <div class="qk">${(dir==="in"?["Размен","Возврат из инкассации","Внёс владелец"]:["Инкассация","Оплата курьеру","Хозяйственные расходы"]).map(x=>`<button type="button" class="chip" data-act="cmNoteQ" data-id="${esc(x)}">${esc(x)}</button>`).join("")}</div>
  <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="cashMoveOk" data-id="${dir}" data-shift="${esc(sh.id)}">Провести</button></div>`);
};
ACT.cashMoveOk=async(dir,btn)=>{
  if(!canOperatePos())return;
  const a=num(App.val("cmSum"));if(a<=0)return App.toast("Укажите сумму");
  const sh=App.openShift();
  if(!sh||sh.id!==btn.dataset.shift||sh.pointId!==App.point()?.id)return App.toast("Смена изменилась. Откройте окно заново");
  if(dir==="out"&&!App.can("cashout"))return App.toast("Изъятие делает управляющий или владелец");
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
  if(App.localPos?.forShift(App.openShift()))return App.toast("Сначала отправьте чеки с этого устройства");
  if(!canOperatePos())return;
  const sh=App.openShift();if(!sh)return;
  const t=App.shiftTotals(sh);
  App.openModal(App.head("Закрыть смену "+esc(sh.num))+`${shiftHtml(sh)}
  <div class="form">${App.fld("csCash","Пересчитанные наличные, ₽",App.inp("csCash","","number",String(Math.round(t.expectedCash))))}<div class="fld"><label>Расхождение</label><b id="csDiff" class="big-n">—</b></div>
  ${App.fld("csNote","Комментарий (обязательно при расхождении)",App.inp("csNote"),"full")}</div>
  <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="closeShiftOk" data-id="${esc(sh.id)}">Закрыть смену</button></div>`);
  $("#csCash").addEventListener("input",()=>{const d=num(App.val("csCash"))-t.expectedCash;$("#csDiff").textContent=(d>0?"+":"")+money(d)+(Math.abs(d)<1?" · сходится":d>0?" · излишек":" · недостача");$("#csDiff").className="big-n "+(Math.abs(d)<1?"ok":"bad")});
};
ACT.closeShiftOk=async(shiftId,btn)=>{
  if(!canOperatePos())return;
  const sh=App.openShift();
  if(!sh||sh.id!==shiftId||sh.pointId!==App.point()?.id)return App.toast("Смена изменилась. Откройте окно заново");
  if(App.localPos?.forShift(sh))return App.toast("Сначала отправьте чеки с этого устройства");
  const t=App.shiftTotals(sh);
  if(App.val("csCash")==="")return App.toast("Пересчитайте наличные и введите сумму");
  const counted=num(App.val("csCash")),diff=counted-t.expectedCash;
  if(Math.abs(diff)>=1&&!App.val("csNote"))return App.toast("Опишите причину расхождения");
  if(btn.disabled)return;btn.disabled=true;
  try{await App.api.rpc("close_shift",{p_point:sh.pointId,p_counted:counted,p_note:App.val("csNote")||null},["shifts"]);
    sh.status="closed";
    await App.posCache?.invalidate();
    App.schedule();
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
  actions:()=>(App.can("settings")?'<button class="btn" data-act="openDocTpl" data-id="receipt">Шаблоны чеков</button>':"")+'<button class="btn" data-act="printView">Печать</button>'+(App.can("sale")?'<a class="btn pri" href="#pos">+ Новая продажа</a>':""),
  render(){
    const u=App.ui,[from,to]=App.periodRange(u.salesPeriod);
    const q=u.salesQ.toLowerCase();
    const tabs=`<div class="tabs">${[["sales","Чеки"],["returns","Возвраты"],["shifts","Смены"],["cash","Кассовые операции"],...(App.evoOn&&App.evoOn()?[["evotor","Сверка с Эвотором"]]:[])].map(([k,l])=>`<button class="tab ${u.salesTab===k?"on":""}" data-act="salesTab" data-id="${k}">${l}</button>`).join("")}</div>`;
    if(["sales","returns"].includes(u.salesTab)&&!posHistoryReady())return tabs+`<div class="card empty" role="status">${posHistoryNotice()}</div>`;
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
  if(!posHistoryReady())return App.toast(posHistoryNotice());
  const draw=()=>{
    if(!posHistoryReady())return App.redrawModal(App.head("Продажа")+`<p role="status">${posHistoryNotice()}</p>`);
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
    <div class="acts"><button class="btn pri" data-act="printReceipt" data-id="${esc(id)}|a4">Товарный чек A4</button><button class="btn" data-act="printReceipt" data-id="${esc(id)}|80">Чек 80 мм</button><button class="btn" data-act="printWarranty" data-id="${esc(id)}">Гарантийный талон</button><button class="btn" data-act="saleReceipt" data-id="${esc(id)}">Текст</button>${canRet?`<button class="btn danger" data-act="returnDlg" data-id="${esc(id)}">Возврат</button>`:""}</div>`);
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};
ACT.saleReceipt=id=>{const s=App.byId("sales",id);App.textModal("Чек "+s.num,App.saleText(s))};

/* ---------- возврат ---------- */
ACT.returnDlg=id=>{
  if(!posHistoryReady())return App.toast(posHistoryNotice());
  const s=App.byId("sales",id);if(!s)return;
  const lines=(s.items||[]).map(i=>Object.assign({},i,{left:num(i.qty)-App.returnedQty(id,i.productId,i.line)})).filter(i=>i.left>0);
  if(!lines.length)return App.toast("По продаже "+s.num+" всё уже возвращено");
  const sub=num(s.subtotal)||(s.items||[]).reduce((a,i)=>a+i.qty*i.price-num(i.disc),0);
  const k=sub?(num(s.total)+num(s.tradeIn&&s.tradeIn.amount))/sub:1;
  const unit=i=>(num(i.price)-num(i.disc)/Math.max(1,num(i.qty)))*k;
  const firstPay=((s.payments||[])[0]||{}).method||"cash";
  App.openModal(App.head("Возврат по продаже "+esc(s.num),lines.length>1?'<button type="button" class="btn sm" data-act="retAllLines">Вернуть весь чек</button>':"")+`
    <div class="tbl-wrap"><table><thead><tr><th>Товар</th><th class="n">Куплено</th><th class="n">Вернуть</th><th class="n">Сумма</th></tr></thead><tbody>
    ${lines.map((i,n)=>`<tr><td><b>${esc(i.name)}</b>${i.serial?`<span class="sub">${esc(i.serial)}</span>`:""}</td><td class="n">${i.left} шт.</td><td class="n"><div class="cl-q" style="justify-content:flex-end"><button type="button" class="btn sm" data-act="retStep" data-id="${n}|-1" aria-label="Меньше">−</button><input type="number" min="0" max="${i.left}" value="${i.left}" id="rq${n}" data-unit="${unit(i)}" aria-label="Количество к возврату" style="width:54px;text-align:center"><button type="button" class="btn sm" data-act="retStep" data-id="${n}|1" aria-label="Больше">+</button></div></td><td class="n"><b id="rs${n}">—</b></td></tr>`).join("")}
    </tbody></table></div>
    <div class="form">
      ${App.fld("rReason","Причина",App.sel("rReason",App.RETURN_REASONS))}
      ${App.fld("rWh","Куда вернуть товар",App.sel("rWh",[...App.whs().map(w=>[w.id,w.name]),["__defect","Не на склад: списать как брак"]],s.whId))}
      ${App.fld("rMethod","Как вернуть деньги",App.sel("rMethod",Object.entries(App.PAY),firstPay))}
      ${App.fld("rAmount","Сумма возврата, ₽",App.inp("rAmount","","number","",App.can("price")?"":"disabled"))}
      ${App.fld("rNote","Комментарий",App.inp("rNote","","text","Необязательно"),"full")}
    </div>
    ${s.tradeIn?'<p class="muted">В чеке был trade-in: сумма возврата пересчитана с учётом зачёта, проверьте её.</p>':""}
    <div class="acts"><button class="btn" data-act="openSale" data-id="${esc(id)}">Назад к чеку</button><button class="btn pri danger-bg" data-act="returnOk" data-id="${esc(id)}">Оформить возврат</button></div>`,{wide:true});
  const upd=()=>{let tot=0;lines.forEach((i,n)=>{const q=Math.min(i.left,Math.max(0,num(App.val("rq"+n))));const v=Math.round(q*unit(i));tot+=v;$("#rs"+n).textContent=money(v)});$("#rAmount").value=Math.round(tot)};
  document.querySelectorAll("#modal [id^=rq]").forEach(el=>el.addEventListener("input",upd));
  ACT.retStep=arg=>{const [n,d]=String(arg).split("|"),el=document.getElementById("rq"+n),ln=lines[+n];if(!el||!ln)return;el.value=Math.min(ln.left,Math.max(0,Math.round(num(el.value))+ +d));upd()};
  ACT.retAllLines=()=>{lines.forEach((ln,n)=>{const el=document.getElementById("rq"+n);if(el)el.value=ln.left});upd()};
  upd();
  ACT.returnOk=async(_,btn)=>{
    const items=lines.map((i,n)=>({sale_item_id:i.line,qty:Math.min(i.left,Math.max(0,Math.floor(num(App.val("rq"+n)))))})).filter(i=>i.qty>0);
    if(!items.length)return App.toast("Укажите количество к возврату");
    const amount=num(App.val("rAmount")),method=App.val("rMethod"),wh=App.val("rWh"),defect=wh==="__defect";
    const sh=App.openShift(s.pointId);
    if(method==="cash"&&!sh)return App.toast("Наличный возврат требует открытой смены на точке продажи");
    if(method==="cash"&&sh&&amount>App.shiftTotals(sh).expectedCash)return App.toast("В кассе недостаточно наличных для возврата");
    if(btn.disabled)return;btn.disabled=true;btn.textContent="Оформляем…";
    try{
      await App.api.rpc("create_return",{p_sale:s.id,p_items:items,p_amount:amount,p_method:method,p_reason:App.val("rReason"),p_wh:defect?null:wh,p_defect:defect,p_note:App.val("rNote")||null},
        ["returns","sales","stock","stock_movements","cash_ops","audit_log","units"]);
      await App.reload(["returns","sales","products","cashops","units"]);
      App.closeModal();
      App.toast("Возврат оформлен · товар возвращён на склад");
      if(App.byId("sales",s.id))ACT.openSale(s.id);
    }catch(e){btn.disabled=false;btn.textContent="Оформить возврат";App.toast(e.message)}
  };
};
})();
