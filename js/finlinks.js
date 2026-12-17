/* iCase CRM v3 · Точная прибыль: расходы по точкам и распределение общих, эквайринг, зарплата по начислению, патенты ПСН, лимит ПСН */
"use strict";
(function(){
const {S,esc,num,money,ACT}=App;
const run=async(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;try{await fn()}catch(e){App.toast(e.message)}finally{if(btn&&document.body.contains(btn))btn.disabled=false}};
const DEF={acq:{card:1.8,sbp:0.7,transfer:0},acqAuto:true,accrual:true,alloc:"revenue",psn:{limit:60000000,patents:[]}};
App.finCfg=()=>{const c=App.settings().finConfig||{};return {...DEF,...c,acq:{...DEF.acq,...(c.acq||{})},psn:{...DEF.psn,...(c.psn||{}),patents:(c.psn&&c.psn.patents)||[]}}};
const points=()=>S.points.filter(p=>p.active!==false);
const DAY=864e5;
const {kopeks,dayIndex}=App;
const salaryCat=c=>c&&/зарплат/i.test(c.name);

/* ---------- прибыль за период (по всей сети или по точке) ---------- */
function pointShares(from,to){
  const equal=App.finCfg().alloc==="equal";
  const rows=points().sort((a,b)=>a.id.localeCompare(b.id)).map(p=>{
    const stats=App.periodStats(from,to,p.id);
    return {id:p.id,stats,weight:equal?1:Math.max(0,kopeks(stats.rev))};
  });
  const sum=rows.reduce((a,x)=>a+x.weight,0);
  let offset=0;
  return new Map(rows.map(x=>{
    const start=offset;offset+=sum?x.weight:1;
    return [x.id,{stats:x.stats,start,end:offset,total:sum||rows.length}];
  }));
}
App.finPnl=function(from,to,pointId,shares){
  const cfg=App.finCfg(),row=pointId&&(shares||pointShares(from,to)).get(pointId);
  const st=row?.stats||App.periodStats(from,to,pointId||null);
  const share=!pointId?1:row?(row.end-row.start)/row.total:0;
  // Разность накопленных долей распределяет каждую копейку ровно один раз.
  const alloc=(cents,pt)=>{
    if(!pointId||pt===pointId)return cents;
    if(pt||!row)return 0;
    const upto=n=>App.scaledCents(cents,n,row.total);
    return upto(row.end)-upto(row.start);
  };
  const inP=o=>{const t=new Date(o.date+"T12:00");return t>=from&&t<to};
  const m=Object.create(null),oth=Object.create(null),add=(map,n,v)=>{if(v)map[n]=(map[n]||0)+v};
  let direct=0,shared=0;
  S.finops.filter(o=>!o.cancelledAt&&o.kind!=="transfer"&&inP(o)).forEach(o=>{
    const c=S.fincats.find(x=>x.id===o.catId);if(c&&!c.inPnl)return;
    if(o.kind==="out"&&cfg.accrual&&(o.payee||salaryCat(c)))return; // зарплата считается по начислению
    const v=alloc(kopeks(o.amount),o.pointId);if(!v)return;
    if(o.kind==="out"){add(m,c?c.name:"Без статьи",v);if(pointId){if(o.pointId)direct+=v;else shared+=v}}else add(oth,c?c.name:"Прочие доходы",v)});
  // эквайринг: процент банка с безналичных оплат в кассе
  let acq=0;if(cfg.acqAuto){const inPa=x=>{const t=new Date(x.at);return t>=from&&t<to};
    S.cashops.filter(c=>inPa(c)&&["sale","refund","repair","prepay"].includes(c.type)&&(!pointId||c.pointId===pointId)).forEach(c=>{
      const amount=kopeks(c.amount),rate=kopeks(cfg.acq[c.method]);
      acq+=App.scaledCents(amount,rate,10000);
    });add(m,"Эквайринг (по ставкам банка)",acq)}
  // зарплата по начислению: сотрудник с точкой — на свою точку, без точки — делится
  let pay=0;if(cfg.accrual&&App.payAccrued){App.payAccrued(from,to).forEach(x=>{const v=alloc(kopeks(x.total),x.pointId);pay+=v;if(pointId){if(x.pointId)direct+=v;else shared+=v}});add(m,"Зарплата (начислено)",pay)}
  // патенты ПСН: стоимость равномерно по дням действия
  let pat=0;cfg.psn.patents.forEach(p=>{if(!p.from||!p.to||!num(p.cost))return;
    const v=App.prorateCents(kopeks(p.cost),dayIndex(p.from),dayIndex(p.to)+1,dayIndex(from),dayIndex(to));
    pat+=alloc(v,p.pointId)});add(m,"Патент ПСН",pat);
  const lines=map=>Object.entries(map).sort((a,b)=>b[1]-a[1]).map(([k,v])=>[k,v/100]);
  const sum=map=>Object.values(map).reduce((s,v)=>s+v,0),expSum=sum(m),othSum=sum(oth);
  return{rev:st.rev,cogs:App.moneyDiff(st.rev,st.profit),gross:st.profit,exp:lines(m),expSum:expSum/100,oth:lines(oth),othSum:othSum/100,
    net:(kopeks(st.profit)-expSum+othSum)/100,share,acq:acq/100,pay:pay/100,pat:pat/100,direct:direct/100,shared:shared/100,stats:st};
};

/* ---------- сравнение точек ---------- */
App.finPointsTable=function(from,to){
  const pts=points();if(pts.length<2)return"";const tot=App.finPnl(from,to),cost=App.can("cost");
  const shares=pointShares(from,to),rows=pts.map(p=>[p,App.finPnl(from,to,p.id,shares)]);
  const totDirect=rows.reduce((s,[,r])=>s+kopeks(r.direct),0)/100,totShared=rows.reduce((s,[,r])=>s+kopeks(r.shared),0)/100;
  const td=v=>`<td class="n ${v<0?"badc":""}">${money(v)}</td>`;
  return `<section class="card"><div class="card-h"><h2>Прибыль по точкам</h2></div><div class="tbl-wrap"><table><thead><tr><th>Точка</th><th class="n">Выручка</th>${cost?'<th class="n">Валовая</th>':""}<th class="n">Свои расходы</th><th class="n">Доля общих</th><th class="n">Эквайринг</th><th class="n">Патент</th><th class="n">Чистая</th><th class="n">Рентаб.</th></tr></thead><tbody>
    ${rows.map(([p,r])=>`<tr><td>${esc(p.name)}<small class="muted"> · ${Math.round(r.share*100)}% общих</small></td>${td(r.rev)}${cost?td(r.gross):""}${td(-r.direct)}${td(-r.shared)}${td(-r.acq)}${td(-r.pat)}${td(r.net)}<td class="n">${r.rev?Math.round(r.net/r.rev*100)+"%":"—"}</td></tr>`).join("")}
    <tr class="f"><td><b>Вся сеть</b></td>${td(tot.rev)}${cost?td(tot.gross):""}${td(-totDirect)}${td(-totShared)}${td(-tot.acq)}${td(-tot.pat)}${td(tot.net)}<td class="n">${tot.rev?Math.round(tot.net/tot.rev*100)+"%":"—"}</td></tr></tbody></table></div>
    <p class="muted">Расходы с указанной точкой относятся к ней. Общие (без точки: бухгалтерия, реклама на всю сеть, владелец) делятся ${App.finCfg().alloc==="equal"?"поровну":"пропорционально выручке"} — это меняется в «Счета и статьи → Учёт прибыли». Зарплата идёт на точку сотрудника.</p></section>`;
};

/* ---------- лимит ПСН ---------- */
App.psnStatus=function(){const cfg=App.finCfg(),y=new Date().getFullYear(),f=new Date(y,0,1),t=new Date(y+1,0,1);
  const st=App.periodStats(f,t,null),lim=num(cfg.psn.limit)||60000000,inc=st.rev;
  const day=Math.max(1,(Date.now()-f)/DAY),fc=inc/day*365;
  const today=dayIndex(Date.now()),soon=cfg.psn.patents.filter(p=>p.to&&dayIndex(p.to)>=today&&dayIndex(p.to)<=today+30);
  return {inc,lim,pct:inc/lim,fc,soon,patents:cfg.psn.patents}};
App.psnTile=function(){const s=App.psnStatus();const cls=s.pct>=.9?"badc":s.pct>=.75?"warnc":"";
  return `<button class="tile" data-act="finTab" data-id="setup"><span>Доход для лимита ПСН с начала года</span><b class="${cls}">${money(s.inc)}</b><small>${Math.round(s.pct*100)}% лимита ${money(s.lim)} · к концу года ≈ ${money(s.fc)}${s.fc>s.lim?' · <span class="badc">превысим</span>':""}${s.soon.length?` · <span class="badc">патент заканчивается</span>`:""}</small></button>`};

/* ---------- настройки учёта прибыли ---------- */
App.finConfigCard=function(){const c=App.finCfg(),ed=App.can("settings");const dis=ed?"":"disabled";
  return `<section class="card" data-nodirty><div class="card-h"><h2>Учёт прибыли</h2></div>
    <div class="form">
      <div class="fld full">${App.chk("fcAcqAuto","Считать комиссию эквайринга автоматически по ставкам банка",c.acqAuto)}</div>
      ${App.fld("fcCard","Карта, %",App.inp("fcCard",c.acq.card,"number","1.8",dis))}${App.fld("fcSbp","QR (СБП), %",App.inp("fcSbp",c.acq.sbp,"number","0.7",dis))}
      ${App.fld("fcTr","Перевод, %",App.inp("fcTr",c.acq.transfer,"number","0",dis))}
      ${App.fld("fcAlloc","Общие расходы делить между точками",App.sel("fcAlloc",[["revenue","По доле выручки"],["equal","поровну"]],c.alloc,dis))}
      <div class="fld full">${App.chk("fcAccr","Зарплата в прибыли — по начислению (по правилам из «Зарплаты»), а не по дате выплаты",c.accrual)}</div>
    </div>
    <p class="muted">Если комиссия считается автоматически, не записывайте её ещё и расходом «Банк и эквайринг» — иначе она учтётся дважды.</p>
    <h3 class="sub-h">ПСН: патенты и лимит дохода</h3>
    <div class="form">${App.fld("fcLim","Лимит дохода за год, ₽",App.inp("fcLim",c.psn.limit,"number","60000000",dis))}</div>
    <div class="tbl-wrap"><table><thead><tr><th>Точка</th><th>С</th><th>По</th><th class="n">Стоимость</th><th></th></tr></thead><tbody>
      ${c.psn.patents.map((p,i)=>`<tr><td>${App.sel("pt_p"+i,[["","Все точки"],...points().map(x=>[x.id,x.name])],p.pointId||"",dis)}</td><td>${App.inp("pt_f"+i,p.from||"","date","",dis)}</td><td>${App.inp("pt_t"+i,p.to||"","date","",dis)}</td><td class="n">${App.inp("pt_c"+i,p.cost||"","number","0",dis)}</td><td>${ed?`<button class="btn sm ghost" data-act="psnDel" data-id="${i}" aria-label="Убрать">${App.ico("x","sm")}</button>`:""}</td></tr>`).join("")||'<tr><td colspan="5" class="muted">Патентов нет</td></tr>'}
    </tbody></table></div>
    <p class="muted">Стоимость патента распределяется по дням его действия и попадает в прибыль точки. За 30 дней до окончания CRM напомнит продлить.</p>
    ${ed?`<div class="acts"><button class="btn" data-act="psnAdd">+ Патент</button><button class="btn pri" data-act="finCfgSave">Сохранить</button></div>`:""}</section>`};
const readCfg=()=>{const c=App.finCfg(),V=App.val;const pats=c.psn.patents.map((_,i)=>({pointId:V("pt_p"+i),from:V("pt_f"+i),to:V("pt_t"+i),cost:num(V("pt_c"+i))}));
  return {acqAuto:App.checked("fcAcqAuto"),acq:{card:num(V("fcCard")),sbp:num(V("fcSbp")),transfer:num(V("fcTr"))},alloc:V("fcAlloc")||"revenue",accrual:App.checked("fcAccr"),psn:{limit:num(V("fcLim"))||60000000,patents:pats}}};
const saveCfg=async c=>{
  if(Object.values(c.acq).some(v=>!App.isAmount(v)||v>10))throw new Error("Ставка эквайринга — от 0 до 10%, до двух знаков после запятой");
  if(c.psn.patents.some(p=>!p.from||!p.to||p.to<p.from||!App.isAmount(p.cost)))throw new Error("Проверьте даты и стоимость патента");
  await App.api.update("settings",1,{fin_config:c});
  if(await App.reload(["settings"])===false)return App.toast("Сохранено. Данные не обновились. Обновите страницу");
  App.render();App.toast("Сохранено")};
ACT.finCfgSave=(_,btn)=>run(btn,()=>saveCfg(readCfg()));
ACT.psnAdd=(_,btn)=>run(btn,async()=>{const c=readCfg(),y=new Date().getFullYear();c.psn.patents.push({pointId:"",from:y+"-01-01",to:y+"-12-31",cost:0});await saveCfg(c)});
ACT.psnDel=(i,btn)=>run(btn,async()=>{const c=readCfg();c.psn.patents.splice(+i,1);await saveCfg(c)});

/* ---------- точка и канал у операции ---------- */
App.finOpTagForm=function(o){const ed=App.can("finance");if(!ed||o.kind==="transfer")return "";
  const c=S.fincats.find(x=>x.id===o.catId),ad=c&&/реклам/i.test(c.name);
  return `<div class="form">${App.fld("ftPoint","Точка",App.sel("ftPoint",[["","Разделить между точками"],...points().map(p=>[p.id,p.name])],o.pointId))}
    ${ad||o.channel?App.fld("ftCh","Рекламный канал",App.sel("ftCh",[["","—"],...App.SOURCES.map(s=>[s,s])],o.channel)):""}
    <div class="fld"><label>&nbsp;</label><button class="btn" data-act="finOpTag" data-id="${o.id}">Сохранить точку${ad?" и канал":""}</button></div></div>`};
ACT.finOpTag=(id,btn)=>run(btn,async()=>{await App.api.rpc("fin_op_tag",{p_id:id,p_point:App.val("ftPoint")||null,p_channel:App.val("ftCh")||null},["fin_ops"]);await App.reload(["finops"]);App.toast("Сохранено")});
})();
