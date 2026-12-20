/* iCase CRM v3 · Аналитика: продажи по товарам, категориям, клиентам, времени, сотрудникам и складу; прогноз выручки и спроса */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
TITLES.analytics="Аналитика";
const LS=(k,v)=>{try{if(v===undefined)return JSON.parse(localStorage.getItem(k)||"null");localStorage.setItem(k,JSON.stringify(v))}catch(e){return null}};
Object.assign(App.ui,{anTab:"over",anPer:"30",anPoint:"",anQ:"",anSort:"rev",anCat:"",anAbc:"",anSc:{chk:0,avg:0,mar:0},anCmp:false,anFrom:"",anTo:"",anPlan:LS("icase_plan")||0});
const DAY=864e5;
const d0=d=>{const x=new Date(d);x.setHours(0,0,0,0);return x};
const dk=d=>{const x=new Date(d);return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0")};
const mk=d=>{const x=new Date(d);return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")};
const MON=["янв","фев","мар","апр","май","июн","июл","авг","сен","окт","ноя","дек"];
const WD=["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];
const wd=d=>(new Date(d).getDay()+6)%7;
const pct=(v,dig=0)=>(isFinite(v)?(v*100).toFixed(dig).replace(".",","):"—")+"%";
const sgn=v=>v>0?"+":v<0?"−":"";
const delta=(c,p)=>p?(c-p)/Math.abs(p):c?1:0;
const dTag=(c,p,inv)=>{if(!p)return "";const d=delta(c,p),good=inv?d<0:d>0;return `<span class="dlt ${Math.abs(d)<0.005?"":good?"up":"down"}">${sgn(d)}${pct(Math.abs(d))}</span>`};
const short=v=>{const a=Math.abs(v);return a>=1e6?(v/1e6).toFixed(1).replace(".",",")+" млн":a>=1e4?Math.round(v/1e3)+" тыс":Math.round(v).toLocaleString("ru-RU")};
const saleVal=App.saleRevenue;
const {kopeks,dayIndex,shiftCalendarDays:shift}=App;
const span=(f,t)=>dayIndex(t)-dayIndex(f);
const canAnalyze=()=>App.can('reports')&&App.can('cost')&&App.can('allPoints');
const inventoryReady=()=>!S.products.stockIncomplete&&App.reportReady(['sales','returns','products','units','warehouses','points','settings','preorders']);
const incomplete='Данные загружены не полностью. Обновите раздел для расчёта.';
const plural=(n,a,b,c)=>{const x=n%10,y=n%100;return x===1&&y!==11?a:x>=2&&x<=4&&(y<12||y>14)?b:c};
const fmtPh=ph=>ph?(App.fmtPhone(ph)||ph):"";

/* ---------- период ---------- */
const PERS=[["7","7 дней"],["30","30 дней"],["90","90 дней"],["180","Полгода"],["365","Год"],["month","Этот месяц"],["prev","Прошлый месяц"],["all","Всё время"],["custom","Свой период"]];
App.anRange=p=>range(p);App.anHbars=(r,f)=>hbars(r,f);App.anProdStats=(d,p)=>prodStats(d,p);
function range(p){
  const t=d0(Date.now()),tom=App.shiftCalendarDays(t,1);
  if(p==="month")return [new Date(t.getFullYear(),t.getMonth(),1),tom];
  if(p==="prev")return [new Date(t.getFullYear(),t.getMonth()-1,1),new Date(t.getFullYear(),t.getMonth(),1)];
  if(p==="custom"){
    const [from,to]=App.customPeriod(App.ui.anFrom,App.ui.anTo,App.shiftCalendarDays(tom,-30),tom);
    return !App.ui.anFrom&&from>=to?[App.shiftCalendarDays(to,-1),to]:[from,to];
  }
  if(p==="all"){const f=S.sales.reduce((m,s)=>Math.min(m,+new Date(s.createdAt)),+t);return [d0(f),tom]}
  return [App.shiftCalendarDays(tom,-num(p)),tom];
}

/* ---------- факты: строки продаж и возвратов ---------- */
let cache={key:null,lines:null};
const sameRefs=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const dataRefs=()=>[S.sales,S.returns,S.products,S.categories,App.me.id,App.me.role,
  App.costRevision('sales'),App.costRevision('returns'),App.costRevision('products')];
function catOf(p){if(!p)return{top:"Услуги и прочее",sub:"Услуги и прочее"};const c=App.byId("categories",p.categoryId);if(!c)return{top:"Без категории",sub:"Без категории"};
  const a=App.catAnc(c.id);return{top:a[0].name,sub:a.length>1?a.slice(1).map(x=>x.name).join(" / "):c.name}}
function allLines(){
  const key=dataRefs();
  if(sameRefs(cache.key,key))return cache.lines;
  const L=[];
  function append(s,r=null){
    const t=new Date((r||s).createdAt),day=dk(t),ret=!!r,lines=App.receiptLines(s,r);
    if(!lines.length)lines.push({item:{name:ret?'Возврат':'Продажа',costKnown:false},cents:ret?-kopeks(r.amount):kopeks(saleVal(s))});
    for(const {item:i,cents} of lines){
      const p=i.productId?App.byId('products',i.productId):null,c=catOf(p),qty=(ret?-1:1)*num(i.qty);
      L.push({t,tm:+t,day,sale:r?r.saleId:s.id,pid:i.productId||'',name:i.name||'',top:c.top,sub:c.sub,brand:p?.brand||'—',
        cond:/б\/у/i.test(p?.condition||i.condition||'')?'Б/у':p?'Новый':'—',kind:i.productId?'goods':i.kind||'service',
        qty,rev:cents/100,cost:kopeks(i.cost)*qty/100,known:i.costKnown!==false&&i.cost!=null,
        by:s.by,point:s.pointId,cust:s.customerId||'',channel:s.channel||'store',price:num(i.price),ret});
    }
  }
  for(const s of S.sales)append(s);
  for(const r of S.returns)append(App.byId('sales',r.saleId)||{},r);
  cache={key,lines:L};return L;
}
const linesIn=(from,to,pt)=>{const f=+from,t=+to;return allLines().filter(l=>l.tm>=f&&l.tm<t&&(!pt||l.point===pt))};
function agg(lines,keyFn){const m=new Map();
  for(const l of lines){const k=keyFn(l);if(k==null)continue;let a=m.get(k);if(!a){a={key:k,qty:0,rev:0,cost:0,ret:0,retRev:0,sales:new Set()};m.set(k,a)}
    a.qty+=l.qty;a.rev+=kopeks(l.rev);a.cost+=kopeks(l.cost);if(l.ret){a.ret+=-l.qty;a.retRev-=kopeks(l.rev)}else a.sales.add(l.sale)}
  return [...m.values()].map(a=>({...a,rev:a.rev/100,cost:a.cost/100,retRev:a.retRev/100,profit:(a.rev-a.cost)/100,margin:a.rev>0?(a.rev-a.cost)/a.rev:0,checks:a.sales.size}))}
function kpi(from,to,pt){
  const L=linesIn(from,to,pt),f0=+from,t0=+to,sales=S.sales.filter(s=>{if(pt&&s.pointId!==pt)return false;const t=App.ts(s.createdAt);return t>=f0&&t<t0});
  const rev=L.reduce((a,l)=>a+kopeks(l.rev),0)/100,cost=L.reduce((a,l)=>a+kopeks(l.cost),0)/100,gross=sales.reduce((a,s)=>a+kopeks(saleVal(s)),0)/100,retRev=App.moneyDiff(gross,rev);
  const items=L.filter(l=>!l.ret).reduce((a,l)=>a+l.qty,0),custs=new Set(sales.map(s=>s.customerId).filter(Boolean));
  const first=firstBuy();let newC=0;custs.forEach(c=>{const f=first[c];if(f&&f>=from&&f<to)newC++});
  const reps=S.repairs.filter(r=>r.status==="done"&&r.closedAt&&App.ts(r.closedAt)>=from&&App.ts(r.closedAt)<to&&(!pt||r.pointId===pt));
  const repRev=reps.reduce((a,r)=>a+num(r.finalPrice),0),repProfit=reps.reduce((a,r)=>a+num(r.finalPrice)-App.repairPartsCost(r),0);
  const n=sales.length;
  return{rev,cost,known:L.every(l=>l.known),profit:App.moneyDiff(rev,cost),margin:rev>0?(rev-cost)/rev:0,checks:n,avg:n?Math.round(kopeks(gross)/n)/100:0,ipc:n?items/n:0,custs:custs.size,newC,retC:custs.size-newC,
    anon:n?sales.filter(s=>!s.customerId).length/n:0,retRate:gross?retRev/gross:0,retRev,repRev,repProfit,days:Math.max(1,span(from,to)),L,sales};
}
let fbCache={k:null,v:null};
function firstBuy(){const k=S.sales;if(fbCache.k===k)return fbCache.v;const f={};
  for(const s of S.sales)if(s.customerId){const t=new Date(s.createdAt);if(!f[s.customerId]||t<f[s.customerId])f[s.customerId]=t}fbCache={k,v:f};return f}

/* ---------- графики (SVG, один оттенок; подсказки при наведении) ---------- */
function chart(o){
  // o: {labels:[], series:[{name, values:[], kind:"line"|"bar"|"dash"|"ghost"}], h, fmt, band:[[lo,hi]...]}
  const nar=window.innerWidth<700,W=nar?380:(o.w||760),H=nar?Math.round((o.h||220)*.85):(o.h||220),pl=54,pr=12,pt=14,pb=28,n=o.labels.length;if(!n)return '<div class="empty">Нет данных</div>';
  const vals=o.series.flatMap(s=>s.values.filter(v=>v!=null)).concat((o.band||[]).flat().filter(v=>v!=null));
  let max=Math.max(1,...vals),min=Math.min(0,...vals),step=niceStep((max-min)/4);if(o.intY)step=Math.max(1,Math.ceil(step));max=Math.ceil(max/step)*step;min=Math.floor(min/step)*step;
  const iw=W-pl-pr,ih=H-pt-pb,bw=iw/n,x=i=>pl+bw*i+bw/2,y=v=>pt+ih-(v-min)/(max-min)*ih;
  let g="";for(let v=min;v<=max+1e-9;v+=step)g+=`<line x1="${pl}" x2="${W-pr}" y1="${y(v)}" y2="${y(v)}" class="cg"/><text x="${pl-6}" y="${y(v)+4}" class="ca" text-anchor="end">${short(v)}</text>`;
  const every=Math.max(1,Math.ceil(n/(nar?Math.min(6,o.maxLabels||6):(o.maxLabels||10))));
  const xl=o.labels.map((l,i)=>i%every===0?`<text x="${x(i)}" y="${H-8}" class="ca" text-anchor="middle">${esc(l)}</text>`:"").join("");
  const bars=o.series.filter(s=>s.kind==="bar"||s.kind==="ghost"),bwid=Math.max(2,Math.min(28,bw*.62)/Math.max(1,bars.length));
  const xw=i=>x(i)-bwid*bars.length/2+bwid*(bars.length-1)+bwid/2; // усы — по центру последнего столбика (прогноза)
  let band="";if(o.band&&o.whisk){band=o.band.map((b,i)=>b?`<line x1="${xw(i)}" x2="${xw(i)}" y1="${y(b[0])}" y2="${y(b[1])}" class="cwh"/><line x1="${xw(i)-5}" x2="${xw(i)+5}" y1="${y(b[0])}" y2="${y(b[0])}" class="cwh"/><line x1="${xw(i)-5}" x2="${xw(i)+5}" y1="${y(b[1])}" y2="${y(b[1])}" class="cwh"/>`:"").join("")}else if(o.band){const pts=o.band.map((b,i)=>b?[x(i),y(b[0]),y(b[1])]:null).filter(Boolean);if(pts.length>1)band=`<path class="cband" d="M${pts.map(p=>p[0]+","+p[2]).join("L")}L${pts.slice().reverse().map(p=>p[0]+","+p[1]).join("L")}Z"/>`}
  let marks="";
  bars.forEach((s,k)=>s.values.forEach((v,i)=>{if(v==null)return;const x0=x(i)-bwid*bars.length/2+bwid*k+1,y0=y(Math.max(v,0)),hh=Math.abs(y(v)-y(0));
    marks+=`<rect x="${x0}" y="${y0}" width="${Math.max(1,bwid-2)}" height="${Math.max(0,hh)}" rx="${Math.min(4,bwid/3)}" class="${s.kind==="ghost"?"cbar ghost":"cbar"}"/>`}));
  o.series.filter(s=>s.kind==="line"||s.kind==="dash"||s.kind==="thin").forEach(s=>{let d="",pen=false;s.values.forEach((v,i)=>{if(v==null){pen=false;return}d+=(pen?"L":"M")+x(i)+","+y(v);pen=true});
    marks+=`<path d="${d}" class="cl ${s.kind}"/>`;if(s.kind==="line"&&n<=40)s.values.forEach((v,i)=>{if(v!=null)marks+=`<circle cx="${x(i)}" cy="${y(v)}" r="2.5" class="cdot"/>`})});
  const fmt=o.fmt||money;
  const hits=o.labels.map((l,i)=>`<rect x="${pl+bw*i}" y="${pt}" width="${bw}" height="${ih}" class="chit"><title>${esc(o.tips?o.tips[i]:l)}\n${o.series.map(s=>s.values[i]==null?"":s.name+": "+fmt(s.values[i])).filter(Boolean).join("\n")}</title></rect>`).join("");
  const leg=o.series.length>1?`<div class="cleg">${o.series.map(s=>`<span><i class="lk ${s.kind}"></i>${esc(s.name)}</span>`).join("")}${o.band?`<span><i class="lk ${o.whisk?"whisk":"band"}"></i>вероятный диапазон</span>`:""}</div>`:"";
  return `<div class="chart">${leg}<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(o.title||"График")}">${g}${band}${marks}${xl}<line x1="${pl}" x2="${W-pr}" y1="${y(0)}" y2="${y(0)}" class="cz"/>${hits}</svg></div>`;
}
function niceStep(r){if(r<=0)return 1;const e=Math.pow(10,Math.floor(Math.log10(r))),f=r/e;return (f<=1?1:f<=2?2:f<=2.5?2.5:f<=5?5:10)*e}
function hbars(rows,fmt=money){const max=Math.max(1,...rows.map(r=>Math.abs(r[1])));
  return rows.length?`<div class="hbars">${rows.map(([l,v,sub,act])=>`<div class="hb${act?" link":""}"${act?` data-act="${act[0]}" data-id="${esc(act[1])}"`:""}><span class="hb-l">${esc(l)}${sub?`<small>${sub}</small>`:""}</span><span class="hb-t"><i style="width:${Math.max(1,Math.abs(v)/max*100)}%"></i></span><b>${fmt(v)}</b></div>`).join("")}</div>`:'<div class="empty sm">Нет данных</div>'}
function heat(m,rowL,colL,fmt){const max=Math.max(1,...m.flat());
  return `<div class="heat" style="grid-template-columns:34px repeat(${colL.length},minmax(0,1fr))"><span></span>${colL.map(c=>`<span class="hh">${c}</span>`).join("")}
    ${m.map((r,i)=>`<span class="hr">${rowL[i]}</span>${r.map((v,j)=>`<span class="hc" style="--a:${v?0.12+0.88*v/max:0}" title="${rowL[i]}, ${colL[j]}:00 — ${fmt(v)}"></span>`).join("")}`).join("")}</div>`}

/* ---------- прогноз выручки ---------- */
function daily(pt){const m={};for(const l of allLines())if(!pt||l.point===pt)m[l.day]=(m[l.day]||0)+l.rev;
  const S2=S.repairs.filter(r=>r.status==="done"&&r.closedAt&&(!pt||r.pointId===pt));for(const r of S2){const k=dk(r.closedAt);m[k]=(m[k]||0)+num(r.finalPrice)}return m}
function regress(ys){const n=ys.length;if(n<2)return{a:ys[0]||0,b:0};const mx=(n-1)/2,my=ys.reduce((a,v)=>a+v,0)/n;let sxy=0,sxx=0;ys.forEach((v,i)=>{sxy+=(i-mx)*(v-my);sxx+=(i-mx)*(i-mx)});const b=sxx?sxy/sxx:0;return{a:my-b*mx,b}}
let fcCache={k:null,v:null};
App.anForecast=function(pt){const ck=[...dataRefs(),S.repairs,pt||"",dk(Date.now())];if(sameRefs(fcCache.k,ck))return fcCache.v;const v=forecast(pt);fcCache={k:ck,v};return v};
function forecast(pt){
  const m=daily(pt),keys=Object.keys(m).sort();if(!keys.length)return null;
  const today=d0(Date.now()),start=d0(keys[0]+"T12:00"),hist=span(start,today);
  const val=d=>m[dk(d)]||0;
  // профиль дней недели за последние 8 недель (нужно хотя бы 3 недели истории)
  const wdF=[1,1,1,1,1,1,1];if(hist>=21){const s=[0,0,0,0,0,0,0],c=[0,0,0,0,0,0,0];for(let i=1;i<=Math.min(56,hist);i++){const d=shift(today,-i);s[wd(d)]+=val(d);c[wd(d)]++}
    const av=s.reduce((a,v)=>a+v,0)/Math.max(1,c.reduce((a,v)=>a+v,0));if(av>0)for(let k=0;k<7;k++)wdF[k]=c[k]?Math.max(.2,(s[k]/c[k])/av):1}
  // недельные суммы (последние до 26 полных недель) → тренд
  const weeks=[];for(let w=Math.min(26,Math.floor(hist/7));w>=1;w--){let s=0;for(let i=0;i<7;i++)s+=val(shift(today,i-w*7));weeks.push(s)}
  // тренд: регрессия по логарифму недельной выручки (рост в процентах, а не в рублях)
  const meanW=weeks.length?weeks.reduce((a,v)=>a+v,0)/weeks.length:0,floorW=Math.max(1,meanW*.05);
  const lw=weeks.map(v=>Math.log(Math.max(v,floorW))),rg=regress(lw);
  let gMonth=weeks.length>=4&&meanW>0?Math.exp(rg.b*4.345)-1:0;gMonth=Math.max(-.3,Math.min(.5,gMonth));
  const resid=lw.map((v,i)=>v-(rg.a+rg.b*i)),rel=weeks.length>2?Math.min(.6,Math.sqrt(resid.reduce((a,v)=>a+v*v,0)/(weeks.length-2))):.3;
  // текущий уровень: средний день за 28 дней без учёта дня недели
  const L=Math.min(28,Math.max(1,hist));let lv=0;for(let i=1;i<=L;i++){const d=shift(today,-i);lv+=val(d)/wdF[wd(d)]}lv/=L;
  lv*=Math.pow(1+gMonth,(L/2)/30.4); // среднее за 4 недели отстаёт от «сегодня» на половину окна
  // сезонность по месяцам — только когда есть больше года истории
  const byM={};keys.forEach(k=>{const x=k.slice(0,7);byM[x]=(byM[x]||0)+m[k]});
  let sea=()=>1,seasonal=false;
  if(hist>=395){const idx={},full=[];for(let k=1;k<=12;k++){const d=new Date(today.getFullYear(),today.getMonth()-k,1);full.push([d.getMonth(),(byM[mk(d)]||0)/new Date(d.getFullYear(),d.getMonth()+1,0).getDate()])}
    const avg=full.reduce((a,x)=>a+x[1],0)/12;if(avg>0){full.forEach(([mo,v])=>idx[mo]=Math.max(.4,Math.min(2.5,v/avg)));const cur=idx[today.getMonth()]||1;
      sea=d=>1+((idx[d.getMonth()]||1)/cur-1)*.6;seasonal=true}}
  const fc=d=>{const k=span(today,d);return Math.max(0,lv*Math.pow(1+gMonth,k/30.4)*wdF[wd(d)]*sea(d))};
  const monthStart=new Date(today.getFullYear(),today.getMonth(),1),monthEnd=new Date(today.getFullYear(),today.getMonth()+1,1);
  let mtd=0;for(let d=monthStart;d<=today;d=shift(d,1))mtd+=kopeks(val(d));mtd/=100;
  // остаток сегодняшнего дня + следующие дни месяца
  let rest=Math.max(0,fc(today)-val(today));for(let d=shift(today,1);d<monthEnd;d=shift(d,1))rest+=fc(d);
  const relM=rel/Math.sqrt(4.35),z=1.28;
  const months=[];for(let k=1;k<=3;k++){const a=new Date(today.getFullYear(),today.getMonth()+k,1),b=new Date(today.getFullYear(),today.getMonth()+k+1,1);let s=0;for(let d=a;d<b;d=shift(d,1))s+=fc(d);
    const e=z*relM*Math.sqrt(k)+Math.abs(gMonth)*.5*(k-1)/3;months.push({key:mk(a),label:MON[a.getMonth()]+" "+a.getFullYear(),v:s,lo:Math.max(0,s*(1-e)),hi:s*(1+e)})}
  const curLo=mtd+Math.max(0,rest*(1-z*relM)),curHi=mtd+rest*(1+z*relM);
  return{hist,start,wdF,gMonth,lv,mtd,rest,monthEnd:mtd+rest,curLo,curHi,seasonal,months,byM,weeks,rel,fc,val,today,quality:hist>=90?"хорошая":hist>=28?"средняя":"низкая"};
};

/* ---------- экран ---------- */
const TABS=[["over","Обзор"],["fc","Прогноз"],["prod","Товары"],["cat","Категории"],["cust","Клиенты"],["time","Время"],["team","Сотрудники и точки"],["stock","Склад"]];
const hasPeriod=tab=>!["fc","stock","ext_noper"].includes(tab);
// Do not publish an empty summary when an input failed or hit the read limit.
const reportInputs={
  over:['repairs','products','categories'],cat:['products','categories'],cust:['customers'],
  team:['points','staff'],svc:['repairs','staff','products','unitcosts','warehouses','points'],
  sup:['docs','suppliers','repairs','products','units'],ads:['finops','customers','repairs'],
  dem:['lostdemand','waitlist','preorders','products']
};
VIEWS.analytics={
  ownSearch:true,
  actions(){
    if(!canAnalyze())return '';
    const error=App.periodError(...range(App.ui.anPer));
    return `<button class="btn" data-act="printView"${error&&hasPeriod(App.ui.anTab)?" disabled":""}>Печать</button><button class="btn" data-act="anExport"${error?" disabled":""}>Скачать таблицу товаров</button>`;
  },
  render(){
    if(!canAnalyze())return '';
    const u=App.ui,t=u.anTab,pts=App.points(true);
    const bounds=range(u.anPer),error=hasPeriod(t)?App.periodError(...bounds):"";
    const invalid=error?' aria-invalid="true" aria-describedby="anPeriodError"':"";
    const per=hasPeriod(t)?App.sel("anPer",PERS,u.anPer,'data-filter-sel="anPer" aria-label="Период"'):"";
    const pt=pts.length>1?App.sel("anPoint",[["","Все точки"],...pts.map(p=>[p.id,p.name])],u.anPoint,'data-filter-sel="anPoint" aria-label="Точка"'):"";
    const TB=[...TABS,...(App.AN_TABS||[]).map(x=>[x[0],x[1]])];
    const controls=`<div class="an-picker"><label for="anReport">Отчёт</label>${App.sel("anReport",TB,t,'data-filter-sel="anTab"')}</div>
      <div class="tabs an-tabs">${TB.map(([k,l])=>`<button class="tab ${t===k?"on":""}" data-act="anTab" data-id="${k}">${l}</button>`).join("")}</div>
      ${per||pt?`<div class="anbar">${per}${per&&u.anPer==="custom"?App.inp("anFrom",u.anFrom,"date","",'data-filter-sel="anFrom" aria-label="С"'+invalid)+App.inp("anTo",u.anTo,"date","",'data-filter-sel="anTo" aria-label="По"'+invalid):""}${pt}${error?`<span class="hint bad" id="anPeriodError" role="alert">${error}</span>`:per?`<span class="muted">${perText(bounds)}</span>`:""}</div>`:""}`;
    if(error)return controls;
    if(!App.reportReady(['sales','returns',...(reportInputs[t]||[])])||
      (['prod','stock'].includes(t)&&!inventoryReady())||(t==='svc'&&S.products.stockIncomplete))return controls+`<p class="hint bad" role="alert">${incomplete}</p>`;
    return controls+`<div class="an" data-nodirty>${['prod','stock'].includes(t)||S.sales.length||S.returns.length||(App.AN_TABS||[]).some(x=>x[0]===t)?({over,fc,prod,cat,cust,time,team,stock,...Object.fromEntries((App.AN_TABS||[]).map(x=>[x[0],x[2]]))}[t]||over)():`<section class="card"><div class="empty">Продаж пока нет — аналитика появится после первых продаж</div></section>`}</div>`;
  }
};
ACT.anTab=k=>{App.ui.anTab=k;App.render()};
function perText([f,t]){return `${f.toLocaleDateString("ru-RU")} — ${new Date(+t-1).toLocaleDateString("ru-RU")}, сравнение с таким же периодом до него`}
const prevRange=(f,t)=>[shift(f,-span(f,t)),f];

/* --- обзор --- */
function over(){
  const u=App.ui,[f,t]=range(u.anPer),[pf,ptt]=prevRange(f,t),pt=u.anPoint,c=kpi(f,t,pt),p=kpi(pf,ptt,pt);
  if(!c.checks&&!c.L.length)return emptyPer();
  const tile=(l,v,d,small)=>`<div class="tile"><span>${l}</span><b>${v}</b><small>${d||""}${small?(d?" "+small:small.replace(/^·\s*/,"")):""}</small></div>`;
  const days=c.days,byDay=days<=92;
  const lab=[],vals=[],ma=[];
  const prevV=[];
  if(byDay){const m={},pm={};c.L.forEach(l=>m[l.day]=(m[l.day]||0)+l.rev);p.L.forEach(l=>pm[l.day]=(pm[l.day]||0)+l.rev);
    for(let d=new Date(f);d<t;d=shift(d,1)){lab.push(d.getDate()+" "+MON[d.getMonth()]);vals.push(m[dk(d)]||0);prevV.push(pm[dk(shift(d,-days))]||0)}
    vals.forEach((v,i)=>{const a=vals.slice(Math.max(0,i-6),i+1);ma.push(i>=6?a.reduce((x,y)=>x+y,0)/a.length:null)})}
  else{const m={};c.L.forEach(l=>{const k=mk(l.t);m[k]=(m[k]||0)+l.rev});for(let d=new Date(f.getFullYear(),f.getMonth(),1);d<t;d=new Date(d.getFullYear(),d.getMonth()+1,1)){lab.push(MON[d.getMonth()]+" "+String(d.getFullYear()).slice(2));vals.push(m[mk(d)]||0)}}
  const topP=agg(c.L,l=>l.pid||"svc:"+l.name).sort((a,b)=>b.rev-a.rev).slice(0,7);
  const topC=agg(c.L,l=>l.top).sort((a,b)=>b.rev-a.rev);
  const pays={};c.sales.forEach(s=>(s.payments||[]).forEach(x=>pays[x.method]=(pays[x.method]||0)+num(x.amount)));
  return `<div class="tiles t4">
      ${tile("Выручка",money(c.rev),dTag(c.rev,p.rev),c.repRev?`· ремонт ${money(c.repRev)}`:"")}
      ${c.known?tile("Валовая прибыль",money(c.profit),p.known?dTag(c.profit,p.profit):'',c.rev>0?"· маржа "+pct(c.margin):''):tile('Валовая прибыль','—','','Нет себестоимости')}
      ${tile("Чеков",c.checks.toLocaleString("ru-RU"),dTag(c.checks,p.checks),"· "+(c.checks/days).toFixed(1).replace(".",",")+" в день")}
      ${tile("Средний чек",money(c.avg),dTag(c.avg,p.avg),"· "+c.ipc.toFixed(1).replace(".",",")+" товара в чеке")}
      ${tile("Покупатели",c.custs,dTag(c.custs,p.custs),"· новых "+c.newC+" · повторных "+c.retC)}
      ${tile("Без контакта",pct(c.anon),"","чеков без телефона")}
      ${tile("Возвраты",!c.checks?'—':c.retRate>0&&c.retRate<.001?"<0,1%":pct(c.retRate,1),c.retRev&&c.checks?dTag(c.retRate,p.retRate,true):"",c.retRev?"· "+money(c.retRev):"возвратов не было")}
      ${tile("Выручка в день",money(c.rev/days),dTag(c.rev/days,p.rev/p.days))}
    </div>
    <section class="card"><div class="card-h"><h2>Выручка ${byDay?"по дням":"по месяцам"}</h2></div>
      ${chart({labels:lab,series:[{name:"Выручка",values:vals,kind:"bar"},...(byDay&&days>=14?[{name:"Среднее за 7 дней",values:ma,kind:"line"}]:[]),...(byDay&&p.rev&&u.anCmp?[{name:"Прошлый период",values:prevV,kind:"dash"}]:[])],maxLabels:byDay?10:12})}
      ${byDay&&p.rev?`<label class="chk sm"><input type="checkbox" data-filter-sel="anCmp" ${u.anCmp?"checked":""}> Показать прошлый период пунктиром</label>`:""}</section>
    <section class="card"><div class="card-h"><h2>Что важно</h2></div><ul class="insights">${insights(c,p,f,t).map(x=>`<li class="${x[0]}">${x[1]}</li>`).join("")}</ul></section>
    <div class="fgrid">
      <section class="card"><div class="card-h"><h2>Лучшие товары</h2><button class="btn sm" data-act="anTab" data-id="prod">Все</button></div>${hbars(topP.map(a=>[a.key.startsWith("svc:")?a.key.slice(4):(App.byId("products",a.key)||{}).name||"Товар",a.rev,`${a.key.startsWith("svc:")?"услуга":esc(catOf(App.byId("products",a.key)).sub)} · ${a.qty} шт${c.known&&a.rev>0?" · маржа "+pct(a.margin):""}`,a.key.startsWith("svc:")||!App.byId("products",a.key)?null:["openProduct",a.key]]))}</section>
      <section class="card"><div class="card-h"><h2>Категории</h2><button class="btn sm" data-act="anTab" data-id="cat">Подробно</button></div>${hbars(topC.map(a=>[a.key,a.rev,pct(c.rev?a.rev/c.rev:0)+" выручки"]))}
        <h3 class="sub-h">Способы оплаты</h3>${hbars(Object.entries(pays).sort((a,b)=>b[1]-a[1]).map(([m,v])=>[App.payLabel(m),v]))}</section>
    </div>`;
}
function insights(c,p,f,t){
  const out=[],cost=App.can("cost")&&c.known&&p.known;
  if(p.rev){const d=delta(c.rev,p.rev);out.push([d>=0?"good":"bad",`Выручка ${d>=0?"выросла":"снизилась"} на <b>${pct(Math.abs(d))}</b> к предыдущему периоду (${money(p.rev)} → ${money(c.rev)}).`]);
    const da=delta(c.avg,p.avg),dc=delta(c.checks,p.checks);
    if(Math.abs(da)>.05||Math.abs(dc)>.05)out.push(["info",`Главная причина — ${Math.abs(dc)>=Math.abs(da)?`число чеков (${sgn(dc)}${pct(Math.abs(dc))})`:`средний чек (${sgn(da)}${pct(Math.abs(da))})`}.`])}
  const fc=App.anForecast(App.ui.anPoint);if(fc)out.push(["info",`Прогноз на этот месяц: <b>${money(fc.monthEnd)}</b>, уже есть ${money(fc.mtd)}. Тренд: ${sgn(fc.gMonth)}${pct(Math.abs(fc.gMonth))} в месяц.`]);
  const w=Array(7).fill(0),wc=Array(7).fill(0);for(let d=new Date(f);d<t;d=shift(d,1))wc[wd(d)]++;c.L.forEach(l=>w[wd(l.t)]+=l.rev);
  const avgW=w.map((v,i)=>wc[i]?v/wc[i]:0),best=avgW.indexOf(Math.max(...avgW)),worst=avgW.indexOf(Math.min(...avgW.map((v,i)=>wc[i]?v:Infinity)));
  if(c.checks>=10&&avgW[worst]>0)out.push(["info",`Лучший день — <b>${WD[best].toLowerCase()}</b> (в среднем ${money(avgW[best])}), слабее всего — ${WD[worst].toLowerCase()} (${money(avgW[worst])}).`]);
  const pr=inventoryReady()?prodStats(90,App.ui.anPoint):[];const soon=pr.filter(r=>r.need>0&&r.cover<10).length,ddays=num(App.settings().deadDays||60),dead=pr.filter(r=>r.stock>0&&r.idle>=ddays);
  if(soon)out.push(["warn",`<b>${soon}</b> ${plural(soon,"товар закончится","товара закончатся","товаров закончатся")} в ближайшие 10 дней при текущих продажах — см. «Товары», колонка «Хватит на».`]);
  if(dead.length&&dead.every(r=>r.valued))out.push(["warn",`В свободном остатке без продаж ${ddays}+ дней заморожено <b>${money(dead.reduce((a,r)=>a+r.stock*kopeks(r.costU),0)/100)}</b> (${dead.length} поз.).`]);
  const fb=firstBuy(),rep=c.sales.filter(s=>s.customerId&&fb[s.customerId]<f),repRev=rep.reduce((a,s)=>a+saleVal(s),0),tot=c.sales.reduce((a,s)=>a+saleVal(s),0);
  if(tot)out.push(["info",`Повторные покупатели дают <b>${pct(repRev/tot)}</b> выручки. ${c.anon>.4?`У ${pct(c.anon)} чеков нет телефона покупателя — их невозможно вернуть рассылкой.`:""}`]);
  if(cost&&c.margin&&p.margin&&Math.abs(c.margin-p.margin)>.02)out.push([c.margin>p.margin?"good":"bad",`Маржа ${c.margin>p.margin?"выросла":"упала"}: ${pct(p.margin)} → ${pct(c.margin)}.`]);
  if(c.retRate>.05)out.push(["bad",`Возвраты ${pct(c.retRate,1)} выручки — выше обычного, проверьте товары с возвратами.`]);
  return out.length?out:[["info","Пока мало данных для выводов"]];
}

const emptyPer=()=>`<section class="card"><div class="empty">За выбранный период${App.ui.anPoint?" на этой точке":""} продаж нет. Выберите другой период${App.ui.anPoint?" или точку":""}.</div></section>`;
/* --- прогноз --- */
function fc(){
  const u=App.ui,F=App.anForecast(u.anPoint);
  if(!F||F.hist<7)return `<section class="card"><div class="empty">Для прогноза нужна история продаж хотя бы за неделю${u.anPoint?" на этой точке":""}.${F?` Сейчас — ${F.hist+1} ${plural(F.hist+1,"день","дня","дней")}, выручка за месяц ${money(F.mtd)}.`:""}<br>Чем длиннее история, тем точнее прогноз: с 3 месяцев учитывается тренд, с года — сезонность.</div></section>`;
  const k90v=k90(u.anPoint,F),cost=App.can("cost")&&k90v.known&&k90v.rev>0;
  // месяцы: 12 назад + 3 вперёд
  const lab=[],act=[],fut=[],band=[];const now=F.today;
  for(let k=-11;k<=3;k++){const d=new Date(now.getFullYear(),now.getMonth()+k,1),key=mk(d);lab.push(MON[d.getMonth()]+" "+String(d.getFullYear()).slice(2));
    if(k<0){act.push(F.byM[key]||0);fut.push(null);band.push(null)}else if(k===0){act.push(F.mtd);fut.push(F.monthEnd);band.push([F.curLo,F.curHi])}
    else{const m=F.months[k-1];act.push(null);fut.push(m.v);band.push([m.lo,m.hi])}}
  const fl=lab.findIndex((_,i)=>act[i]>0);const sl=Math.max(0,Math.min(fl<0?11:fl,11));
  // дни: 30 назад + 30 вперёд
  const dl=[],da=[],df=[];for(let i=-29;i<=30;i++){const d=shift(now,i);dl.push(d.getDate()+" "+MON[d.getMonth()]);da.push(i<=0?F.val(d):null);df.push(i>=0?F.fc(d):null)}
  const sc=u.anSc,base=F.months[0].v,scRev=base*(1+sc.chk/100)*(1+sc.avg/100),mar=Math.max(0,k90v.margin+sc.mar/100);
  const lm=new Date(now.getFullYear(),now.getMonth()-1,1),pm=new Date(now.getFullYear(),now.getMonth()-2,1),lmv=F.byM[mk(lm)]||0,pmv=F.byM[mk(pm)]||0;
  const ly=F.byM[mk(new Date(now.getFullYear()-1,now.getMonth(),1))];
  const plan=num(u.anPlan),daysLeft=span(now,new Date(now.getFullYear(),now.getMonth()+1,1))-1;
  return `<div class="tiles t4">
      <div class="tile"><span>Прогноз на ${MON[now.getMonth()]}</span><b>${money(F.monthEnd)}</b><small>уже ${money(F.mtd)} · ещё ≈ ${money(F.rest)}</small></div>
      ${F.months.map(m=>`<div class="tile"><span>${m.label}</span><b>${money(m.v)}</b><small>от ${short(m.lo)} до ${short(m.hi)} ₽</small></div>`).join("")}
    </div>
    <div class="tiles t4">
      <div class="tile"><span>Темп роста</span><b class="${F.gMonth>=0?"okc":"badc"}">${sgn(F.gMonth)}${pct(Math.abs(F.gMonth),1)}</b><small>в месяц, по тренду ${F.weeks.length} недель</small></div>
      <div class="tile"><span>Прошлый месяц к позапрошлому</span><b>${pmv?`${sgn(lmv-pmv)}${pct(Math.abs(delta(lmv,pmv)))}`:"—"}</b><small>${money(lmv)} против ${money(pmv)}</small></div>
      <div class="tile"><span>К прошлому году</span><b>${ly?`${sgn(F.monthEnd-ly)}${pct(Math.abs(delta(F.monthEnd,ly)))}`:"—"}</b><small>${ly?"прогноз месяца против "+money(ly):"истории меньше года"}</small></div>
      ${cost?`<div class="tile"><span>Прибыль в следующем месяце</span><b>${money(base*k90v.margin)}</b><small>при марже ${pct(k90v.margin)} (90 дней)</small></div>`:""}
    </div>
    <section class="card"><div class="card-h"><h2>Выручка по месяцам и прогноз</h2></div>
      ${chart({labels:lab.slice(sl),series:[{name:"Факт",values:act.slice(sl),kind:"bar"},{name:"Прогноз",values:fut.slice(sl),kind:"ghost"}],band:band.slice(sl),whisk:true,maxLabels:15})}</section>
    <section class="card"><div class="card-h"><h2>Ближайшие 30 дней</h2></div>
      ${chart({labels:dl,series:[{name:"Факт",values:da,kind:"line"},{name:"Прогноз",values:df,kind:"dash"}],maxLabels:12})}
      <p class="muted">Прогноз учитывает средний день за последние 4 недели, разницу между днями недели (${WD.map((w,i)=>w+" "+Math.round(F.wdF[i]*100)+"%").join(", ")}) и тренд. ${F.seasonal?"Учтена сезонность по прошлому году. ":""}Надёжность: <b>${F.quality}</b> — история ${F.hist} ${plural(F.hist,"день","дня","дней")}${F.hist<90?"; станет точнее, когда наберётся 3 месяца":""}.</p></section>
    <div class="fgrid">
      <section class="card"><div class="card-h"><h2>Что если…</h2></div>
        <p class="muted">Двигайте ползунки — увидите, как изменится следующий месяц (${F.months[0].label}).</p>
        ${slider("chk","Чеков больше / меньше",sc.chk,-30,50)}${slider("avg","Средний чек",sc.avg,-30,50)}${cost?slider("mar","Маржа, п.п.",sc.mar,-10,10,"п.п."):""}
        <div class="pl tot"><span>Выручка</span><b id="scRev">${money(scRev)}</b></div>${cost?`<div class="pl tot"><span>Валовая прибыль</span><b id="scPr">${money(scRev*mar)}</b></div>`:""}
        <p class="muted">Средний чек сейчас ${money(k90v.avg)}, чеков в день ${(k90v.checks/90).toFixed(1).replace(".",",")}. Например, +1 аксессуар к каждому 5-му телефону поднимает средний чек; рассылка повторным покупателям — число чеков.</p></section>
      <section class="card"><div class="card-h"><h2>План на месяц</h2></div>
        ${App.fld("anPlanI","Цель по выручке, ₽",App.inp("anPlanI",plan||"","number",String(Math.round(F.monthEnd/1e4)*1e4)))}
        ${plan?`<div class="prog"><i style="width:${Math.min(100,F.mtd/plan*100)}%"></i><i class="fc" style="width:${Math.min(100,F.monthEnd/plan*100)}%"></i></div>
          <div class="pl"><span>Выполнено</span><b>${money(F.mtd)} · ${pct(F.mtd/plan)}</b></div>
          <div class="pl"><span>По прогнозу к концу месяца</span><b class="${F.monthEnd>=plan?"okc":"badc"}">${money(F.monthEnd)} · ${pct(F.monthEnd/plan)}</b></div>
          <div class="pl"><span>Нужно в день до конца месяца</span><b>${daysLeft>0?money(Math.max(0,plan-F.mtd)/daysLeft):"—"}</b></div>
          <div class="pl"><span>Сейчас в среднем в день</span><b>${money(F.lv)}</b></div>
          <p class="muted">${F.monthEnd>=plan?"План выполняется по текущему темпу":`Не хватает ≈ ${money(plan-F.monthEnd)}: это ≈ ${Math.ceil((plan-F.monthEnd)/Math.max(1,k90v.avg))} чеков по ${money(k90v.avg)}.`}</p>`:'<p class="muted">Укажите цель — покажу, сколько нужно продавать в день, чтобы её выполнить.</p>'}</section>
    </div>`;
}
let k90c={k:null,v:null};
function k90(pt,F){const key=[...dataRefs(),pt||"",+F.today];if(sameRefs(k90c.k,key))return k90c.v;const v=kpi(shift(F.today,-89),shift(F.today,1),pt);k90c={k:key,v};return v}
const slider=(k,l,v,min,max,u="%")=>`<div class="sld"><label for="sc_${k}">${l}: <b id="scv_${k}">${v>0?"+":""}${v} ${u}</b></label><input id="sc_${k}" type="range" min="${min}" max="${max}" step="1" value="${v}" data-sc="${k}"></div>`;
document.addEventListener("input",e=>{const t=e.target;
  if(t.dataset&&t.dataset.sc){const sc=App.ui.anSc;sc[t.dataset.sc]=num(t.value);const l=$("#scv_"+t.dataset.sc);if(l)l.textContent=(sc[t.dataset.sc]>0?"+":"")+sc[t.dataset.sc]+" "+(t.dataset.sc==="mar"?"п.п.":"%");
    const F=App.anForecast(App.ui.anPoint);if(!F)return;const k=k90(App.ui.anPoint,F);
    const r=F.months[0].v*(1+sc.chk/100)*(1+sc.avg/100);const a=$("#scRev");if(a)a.textContent=money(r);const b=$("#scPr");if(b)b.textContent=money(r*Math.max(0,k.margin+sc.mar/100))}
});
document.addEventListener("change",e=>{const t=e.target;if(t.id==="anPlanI"&&App.validateField(t,"money")){App.ui.anPlan=num(t.value);LS("icase_plan",App.ui.anPlan);App.render()}});

/* --- товары: спрос, ABC/XYZ, запас, что заказать --- */
const supplyReady=()=>canAnalyze()&&inventoryReady()&&App.incomingReady()&&App.reportReady(['porders','waitlist','lostdemand','sprices','suppliers']);
const psCache={},periodCache={};
function prodStats(days,pt,bounds){
  const [from,to]=bounds||range(String(days)),end=dayIndex(to),today=dayIndex(Date.now());
  const memo=bounds?periodCache:psCache;
  const ready=supplyReady();
  const k=[...dataRefs(),S.units,S.warehouses,S.points,S.settings,S.preorders,S.porders,S.waitlist,S.lostdemand,App.localPos?.revision?.(),ready,+from,+to,pt||'',today];
  if(sameRefs(memo.k,k))return memo.v;
  // Заказ всегда по текущим 90 дням, даже когда изучают прошлый месяц.
  if(bounds&&days===90&&end===today+1)return prodStats(90,pt);
  const plan=bounds?new Map(prodStats(90,pt).map(r=>[r.p.id,r])):null;
  const inbound=!plan&&App.incomingStock(pt),drafts=!plan&&App.incomingStock(pt,true);
  const demand=!plan&&new Map((App.demandRows?.(30,pt)||[]).map(x=>[x.p.id,x]));
  const per={},last={};
  for(const l of allLines()){if(!l.pid||(pt&&l.point!==pt))continue;
    if(!l.ret&&(!last[l.pid]||l.t>last[l.pid]))last[l.pid]=l.t;
    if(l.t>=from&&l.t<to)(per[l.pid]||(per[l.pid]=[])).push(l)}
  const ptWh=pt?App.retailWhs().filter(w=>w.pointId===pt).map(w=>w.id):null;
  const rows=S.products.filter(p=>App.retailProduct(p)||per[p.id]).map(p=>{
    const L=per[p.id]||[],born=p.createdAt?dayIndex(p.createdAt):dayIndex(from),live=Math.max(0,Math.min(days,end-born)),eff=Math.max(7,live);
    const qty=L.reduce((a,l)=>a+l.qty,0),rev=L.reduce((a,l)=>a+kopeks(l.rev),0)/100,cost=L.reduce((a,l)=>a+kopeks(l.cost),0)/100;
    const known=L.every(l=>l.known),profit=known?App.moneyDiff(rev,cost):null;
    // тренд: вторая половина «живого» периода против первой
    const mid=shift(to,-Math.ceil(live/2));let q1=0,q2=0;L.forEach(l=>{if(l.t<mid)q1+=l.qty;else q2+=l.qty});
    const tr=q1>0?q2/q1:q2>0?2:1,tf=qty>=5?Math.sqrt(Math.max(.5,Math.min(2,tr))):1;
    // стабильность: недельные продажи только за время, пока товар есть в базе
    const wk=Math.floor(live/7),w=new Map();
    for(const l of L){const i=Math.floor((end-1-dayIndex(l.t))/7);if(i<wk)w.set(i,(w.get(i)||0)+l.qty)}
    let sum=0,squares=0;for(const q of w.values()){sum+=q;squares+=q*q}
    const cv=sum>0?Math.sqrt(Math.max(0,wk*squares/(sum*sum)-1)):null;
    const rate=Math.max(0,qty)/eff,r2=rate*tf;
    const current=plan?.get(p.id);
    const stats={p,activity:L.length,qty,rev,cost,known,profit,margin:known&&rev>0?profit/rev:null,rate,trend:tr,f30:Math.round(r2*30),
      xyz:cv==null||wk<4?'—':cv<.5?'X':cv<1?'Y':'Z'};
    if(current)return {...current,...stats,cover:r2>0?current.stock/r2:Infinity};
    const balance=App.stockBalance(p),local=ptWh?.map(id=>App.stockBalance(p,id));
    const physical=local?local.reduce((s,b)=>s+b.total,0):balance.total;
    const stock=local?Math.min(balance.free,local.reduce((s,b)=>s+b.free,0)):balance.free;
    const cover=r2>0?stock/r2:Infinity,incoming=plan?0:inbound.get(p.id)?.qty||0,draft=plan?0:drafts.get(p.id)?.qty||0;
    const {wait=0,lost=0,pre=0}=plan?{}:demand.get(p.id)||{};
    const minimum=Math.max(0,Math.ceil(num(p.minQty))),forecast=cover<14?Math.ceil(r2*37):0;
    // Use the strongest signal, not the sum of overlapping forecasts. Deduct supply once.
    const target=Math.max(minimum,forecast,pre+wait+Math.ceil(lost/2));
    const shortage=ready&&App.retailProduct(p)&&!App.isServiceItem?.(p)?Math.max(0,target-stock-incoming):0;
    const need=Math.max(0,shortage-draft);
    const ref=last[p.id]||p.createdAt,idle=ref?Math.max(0,today-dayIndex(ref)):null;
    return{...stats,stock,physical,cover,need,shortage,target,forecast,minimum,wait,lost,pre,incoming,draft,
      idle,last:last[p.id]||null,costU:num(p.cost),valued:p.costKnown!==false&&p.cost!=null,cat:catOf(p)}});
  function abc(key,field){
    for(const r of rows)r[key]='—';
    if(field==='profit'&&rows.some(r=>!r.known))return;
    const sorted=rows.filter(r=>r[field]>0).sort((a,b)=>b[field]-a[field]||App.coll(a.p.id,b.p.id));
    const total=sorted.reduce((a,r)=>a+kopeks(r[field]),0);let prior=0;
    for(const r of sorted){r[key]=prior*100<total*80?'A':prior*100<total*95?'B':'C';prior+=kopeks(r[field])}
  }
  abc("abc","rev");abc("abcP","profit");
  const dd=num(App.settings().deadDays||60);rows.forEach(r=>{
    if(plan){r.tip??=['',''];return}
    r.tip=r.need>0?['bad',`Заказать ${r.need} шт. · свободно ${r.stock} · в пути ${r.incoming}`]
      :r.shortage?['warn','Уже в черновиках: '+r.draft+' шт.']
      :r.incoming&&r.cover<14?['info','В пути: '+r.incoming+' шт.']
      :r.stock>0&&r.idle>=dd?["warn",`Не продаётся ${r.idle} дн. — снизить цену или распродать`]
      :r.rate>0&&r.cover>120?["warn","Запас больше чем на 4 месяца — не заказывать"]
      :r.abc==="A"&&r.margin>.3?["good","Лидер с хорошей маржой — держать в наличии"]
      :r.margin!=null&&r.margin<.1&&App.can("cost")?["warn","Низкая маржа — проверить цену"]
      :r.trend>=1.5&&r.qty>=3?["good","Спрос растёт"]:r.trend<=.5&&r.qty>=3?["warn","Спрос падает"]:["",""]});
  memo.k=k;memo.v=rows;return rows;
}
Object.assign(App.ui,{anBasis:'abc',anXyz:'',anRank:'profit'});
function productReport([f,t]){
  const u=App.ui.anTab==='prod'?App.ui:{anPoint:App.ui.anPoint,anQ:'',anSort:'rev'};
  const all=prodStats(span(f,t),u.anPoint,[f,t]),q=u.anQ.trim().toLowerCase(),dd=num(App.settings().deadDays||60);
  const rows=all.filter(r=>(r.activity||r.physical||r.need)&&(!u.anCat||r.cat.top===u.anCat||r.cat.sub===u.anCat)&&
    (!u.anAbc||(u.anAbc==='buy'?r.need>0:u.anAbc==='dead'?r.stock>0&&r.idle>=dd:r[u.anBasis]===u.anAbc))&&
    (!u.anXyz||r.xyz===u.anXyz)&&(!q||[r.p.name,r.p.sku,r.p.barcode].some(s=>s?.toLowerCase().includes(q))));
  const sorts={rev:(a,b)=>b.rev-a.rev,profit:(a,b)=>b.profit-a.profit,qty:(a,b)=>b.qty-a.qty,margin:(a,b)=>b.margin-a.margin,cover:(a,b)=>a.cover-b.cover,trend:(a,b)=>b.trend-a.trend,idle:(a,b)=>b.idle-a.idle};
  rows.sort((a,b)=>Number(a[u.anSort]==null)-Number(b[u.anSort]==null)||(sorts[u.anSort]||sorts.rev)(a,b));
  return {all,rows};
}
let pageKey='',limit=40;
ACT.anMore=()=>{limit+=40;App.render()};
// Поиск меняет только таблицу: не пересчитываем остатки для бокового меню.
document.addEventListener('input',e=>{
  if(e.target.id!=='anQ'||App.ui.view!=='analytics'||App.ui.anTab!=='prod')return;
  const result=$('#anResults');
  if(!result||!canAnalyze()||!inventoryReady())return App.render();
  App.ui.anQ=e.target.value;
  result.innerHTML=prod(true);App.stackTables(result);
});
function prod(resultsOnly=false){
  const u=App.ui,bounds=range(u.anPer),{rows,all}=productReport(bounds),cost=App.can('cost');
  const key=JSON.stringify([...bounds,u.anPoint,u.anQ,u.anCat,u.anBasis,u.anAbc,u.anXyz,u.anSort]);
  if(pageKey!==key){pageKey=key;limit=40}
  const missing=all.some(r=>!r.known);
  function filters(){
  const cats=[...new Set(all.map(r=>r.cat.top))].sort();
  const cnt=k=>all.filter(r=>r[u.anBasis]===k).length;
  return `<div class="cfilt an-products"><input id="anQ" type="search" placeholder="Товар, артикул, штрихкод" value="${esc(u.anQ)}" aria-label="Поиск">
      ${App.sel("anCat",[["","Все категории"],...cats.map(c=>[c,c])],u.anCat,'data-filter-sel="anCat" aria-label="Категория"')}
      ${App.sel('anBasis',[['abc','ABC по выручке'],['abcP','ABC по прибыли']],u.anBasis,'data-filter-sel="anBasis" aria-label="Основа ABC"')}
      ${App.sel('anAbc',[['','Все товары'],...['A','B','C'].map(k=>[k,`Группа ${k} (${cnt(k)})`]),['buy','Пора заказать'],['dead','Без продаж']],u.anAbc,'data-filter-sel="anAbc" aria-label="Группа"')}
      ${App.sel('anXyz',[['','Весь спрос'],['X','X · стабильный'],['Y','Y · переменный'],['Z','Z · нерегулярный'],['—','Без оценки']],u.anXyz,'data-filter-sel="anXyz" aria-label="Спрос XYZ"')}
      ${App.sel("anSort",[["rev","По выручке"],...(cost?[["profit","По прибыли"],["margin","По марже"]]:[]),["qty","По количеству"],["cover","Скоро закончатся"],["trend","Растущий спрос"],["idle","Дольше без продаж"]],u.anSort,'data-filter-sel="anSort" aria-label="Сортировка"')}</div>`;
  }
  const result=`
    ${missing?'<p class="hint bad">Не для всех позиций известна себестоимость. ABC по прибыли не рассчитан.</p>':''}
    <section class="card"><div class="card-h"><h2>Товары · ${rows.length}</h2><span class="muted">Остатки на сегодня · закупка по последним 90 дням</span></div>
    <div class="tbl-wrap"><table class="antbl"><thead><tr><th>Товар</th><th class="n">Продано</th><th class="n">Выручка</th>${cost?'<th class="n">Прибыль</th><th class="n">Маржа</th>':""}<th title="ABC по выручке / по прибыли · XYZ — стабильность спроса">ABC·XYZ</th><th class="n">Тренд</th><th class="n">Свободно</th><th class="n">Хватит на</th><th class="n">Спрос 30 дн.</th><th>Совет</th></tr></thead><tbody>
      ${rows.slice(0,limit).map(r=>`<tr class="rowlink" data-act="openProduct" data-id="${esc(r.p.id)}"><td><b>${esc(r.p.name)}</b><span class="sub">${esc(r.cat.sub)}${r.last?" · последняя продажа "+App.dt(r.last):" · продаж не было"}</span></td>
         <td class="n">${r.qty}</td><td class="n">${money(r.rev)}</td>${cost?`<td class="n">${r.known?money(r.profit):'—'}</td><td class="n">${r.margin!=null?pct(r.margin):"—"}</td>`:""}
        <td><span class="abc ${r.abc}">${r.abc}</span>${cost?`<span class="abc s ${r.abcP}">${r.abcP}</span>`:""}<span class="xyz">${r.xyz}</span></td>
        <td class="n">${r.qty>=5?`<span class="dlt ${r.trend>1.1?"up":r.trend<.9?"down":""}">${r.trend>1.05?"↑":r.trend<.95?"↓":"→"} ${pct(Math.abs(r.trend-1))}</span>`:"—"}</td>
        <td class="n">${r.stock}</td><td class="n ${r.cover<14?"badc":""}">${r.stock<=0&&r.rate>0?"нет":isFinite(r.cover)?Math.round(r.cover)+" дн.":"—"}</td><td class="n">${r.f30||"—"}</td>
        <td><span class="tip ${r.tip[0]}">${esc(r.tip[1])}</span></td></tr>`).join("")||`<tr><td colspan="11" class="empty">Нет товаров</td></tr>`}
    </tbody></table></div>${rows.length>limit?`<button class="btn" data-act="anMore">Ещё ${Math.min(rows.length-limit,40)} из ${rows.length-limit}</button>`:''}</section>`;
  if(resultsOnly)return result;
  return `${filters()}<div id="anResults">${result}</div>
    <p class="muted">Первая буква: ABC по выручке, вторая по валовой прибыли. Суммируем положительные значения по убыванию: A до достижения 80%, B до 95%, далее C. XYZ показывает разброс недельных продаж за вычетом возвратов: X менее 50%, Y до 100%, Z от 100%. Для оценки нужно четыре полных недели и положительный спрос.</p>`;
}
ACT.anExport=async()=>{if(!await App.authorizeExport()||!canAnalyze())return;const [f,t]=range(App.ui.anPer),error=App.periodError(f,t);if(error)return App.toast(error);
  if(!inventoryReady())return App.toast(incomplete);
  const ready=supplyReady();
  const rows=[["Товар","Категория","Продано, шт","Выручка","Прибыль","Маржа, %","ABC","ABC по прибыли","XYZ","Тренд, %","Свободно","Хватит на, дней","Спрос 30 дней","Заказать","Совет","Физический остаток","Дней без продаж"],
    ...productReport([f,t]).rows.map(r=>[r.p.name,r.cat.sub,r.qty,r.rev,r.profit,r.margin==null?'':Math.round(r.margin*100),r.abc,r.abcP,r.xyz,r.qty>=5?Math.round((r.trend-1)*100):'',r.stock,isFinite(r.cover)?Math.round(r.cover):"",r.f30,ready?r.need:'',r.tip[1],r.physical,r.idle])];
  App.download(`icase-analytics-${new Date().toISOString().slice(0,10)}.csv`,App.toCSV(rows))};

/* --- категории, бренды, состояние, цены --- */
function cat(){
  const u=App.ui,[f,t]=range(u.anPer),[pf,ptt]=prevRange(f,t),L=linesIn(f,t,u.anPoint),P=linesIn(pf,ptt,u.anPoint),cost=App.can("cost")&&L.every(l=>l.known);
  const tot=L.reduce((a,l)=>a+l.rev,0);if(!L.length)return emptyPer();
  const ti=S.sales.filter(s=>s.tradeIn&&App.ts(s.createdAt)>=f&&App.ts(s.createdAt)<t&&(!u.anPoint||s.pointId===u.anPoint)).reduce((a,s)=>({n:a.n+1,sum:a.sum+num(s.tradeIn.amount)}),{n:0,sum:0});
  const table=(title,fn)=>{const cur=agg(L,fn).sort((a,b)=>b.rev-a.rev),pm=Object.fromEntries(agg(P,fn).map(a=>[a.key,a.rev]));
    return `<section class="card"><div class="card-h"><h2>${title}</h2></div><div class="tbl-wrap"><table><thead><tr><th></th><th class="n">Выручка</th><th class="n">Доля</th><th class="n">К прошлому</th>${cost?'<th class="n">Прибыль</th><th class="n">Маржа</th>':""}<th class="n">Шт</th></tr></thead><tbody>
      ${cur.map(a=>`<tr><td><b>${esc(a.key)}</b></td><td class="n">${money(a.rev)}</td><td class="n"><span class="share"><i style="width:${tot?a.rev/tot*100:0}%"></i></span>${pct(tot?a.rev/tot:0)}</td><td class="n">${dTag(a.rev,pm[a.key]||0)||"—"}</td>${cost?`<td class="n">${money(a.profit)}</td><td class="n">${pct(a.margin)}</td>`:""}<td class="n">${a.qty}</td></tr>`).join("")||'<tr><td colspan="7" class="empty">Нет данных</td></tr>'}
    </tbody></table></div></section>`};
  const band=l=>{const p=l.price;return p<1000?"до 1 000 ₽":p<5000?"1–5 тыс":p<20000?"5–20 тыс":p<50000?"20–50 тыс":"от 50 тыс"};
  const BO=["до 1 000 ₽","1–5 тыс","5–20 тыс","20–50 тыс","от 50 тыс"];
  const bands=agg(L,band).sort((a,b)=>BO.indexOf(a.key)-BO.indexOf(b.key));
  // «прицепные» продажи: в чеках с устройством — есть ли аксессуар или услуга
  const bySale={};L.filter(l=>!l.ret).forEach(l=>{(bySale[l.sale]||(bySale[l.sale]=[])).push(l)});
  const devs=Object.values(bySale).filter(ls=>ls.some(l=>{const p=App.byId("products",l.pid);return p&&App.isDevice&&App.isDevice(p)}));
  const attach=devs.filter(ls=>ls.some(l=>{const p=l.pid?App.byId("products",l.pid):null;return !p||!(App.isDevice&&App.isDevice(p))})).length;
  return `<div class="tiles t4"><div class="tile"><span>Чеков с устройством</span><b>${devs.length}</b></div><div class="tile"><span>Из них с аксессуаром или услугой</span><b>${devs.length?pct(attach/devs.length):"—"}</b><small>чем выше, тем больше средний чек</small></div>
      <div class="tile"><span>Услуги</span><b>${money(L.filter(l=>l.kind==="service").reduce((a,l)=>a+l.rev,0))}</b></div><div class="tile"><span>Б/у техника</span><b>${money(L.filter(l=>l.cond==="Б/у").reduce((a,l)=>a+l.rev,0))}</b>${ti.n?`<small>trade-in: ${ti.n} шт на ${money(ti.sum)}</small>`:""}</div></div>
    <div class="fgrid">${table("Категории",l=>l.top)}${table("Подкатегории",l=>l.sub)}</div>
    <div class="fgrid">${table("Бренды",l=>l.brand)}${table("Новое и б/у",l=>l.kind==="service"?"Услуги":l.cond)}</div>
    <section class="card"><div class="card-h"><h2>Ценовые сегменты</h2></div>${hbars(bands.map(a=>[a.key,a.rev,`${a.qty} шт${cost?" · маржа "+pct(a.margin):""}`]))}</section>`;
}

/* --- клиенты --- */
function cust(){
  const u=App.ui,[f,t]=range(u.anPer),c=kpi(f,t,u.anPoint),fb=firstBuy();
  const by=custStats();
  const SEG={"Чемпионы":"часто и недавно — ваша опора","Лояльные":"покупают регулярно","Новые":"первая покупка за 30 дней — пригласите снова","Перспективные":"вторая покупка — закрепите","Под угрозой ухода":"давно не было — напомните о себе","Ушедшие":"больше полугода без покупок","Обычные":""};
  const segs={};Object.entries(by).forEach(([id,a])=>{const k=segOf(a);(segs[k]||(segs[k]={n:0,sum:0,ids:[]})).n++;segs[k].sum+=a.sum;segs[k].ids.push(id)});
  const cs=c.sales.filter(s=>s.customerId),cur={};cs.forEach(s=>{const a=cur[s.customerId]||(cur[s.customerId]={n:0,sum:0});a.n++;a.sum+=saleVal(s)});
  const top=Object.entries(cur).sort((a,b)=>b[1].sum-a[1].sum).slice(0,10);
  const repeaters=Object.values(by).filter(a=>a.n>=2).length,total=Object.keys(by).length;
  const avgId=cs.length?cs.reduce((a,s)=>a+saleVal(s),0)/cs.length:0,an=c.sales.filter(s=>!s.customerId),avgAn=an.length?an.reduce((a,s)=>a+saleVal(s),0)/an.length:0;
  const src={};cs.forEach(s=>{const k=(App.cust(s.customerId)||{}).source||"Не указан";src[k]=(src[k]||0)+saleVal(s)});
  const ltv=total?Object.values(by).reduce((a,x)=>a+x.sum,0)/total:0;
  // новые клиенты по месяцам
  const nm={};Object.values(fb).forEach(d=>{const k=mk(d);nm[k]=(nm[k]||0)+1});const ml=[],mv=[];const n0=new Date();for(let k=-11;k<=0;k++){const d=new Date(n0.getFullYear(),n0.getMonth()+k,1);ml.push(MON[d.getMonth()]);mv.push(nm[mk(d)]||0)}
  return `<div class="tiles t4">
      <div class="tile"><span>Покупателей за период</span><b>${c.custs}</b><small>новых ${c.newC} · вернулись ${c.retC}</small></div>
      <div class="tile"><span>Покупают повторно</span><b>${total?pct(repeaters/total):"—"}</b><small>${repeaters} из ${total} за всё время</small></div>
      <div class="tile"><span>Средний чек</span><b>${money(avgId)}</b><small>с телефоном · без телефона ${money(avgAn)}</small></div>
      <div class="tile"><span>Ценность клиента</span><b>${money(ltv)}</b><small>в среднем за всё время</small></div></div>
    <section class="card"><div class="card-h"><h2>Сегменты клиентов</h2><span class="muted">по давности, частоте и сумме покупок</span></div>
      <div class="segs">${["Чемпионы","Лояльные","Перспективные","Новые","Под угрозой ухода","Ушедшие","Обычные"].filter(k=>segs[k]).map(k=>`<button class="seg-c" data-act="anSeg" data-id="${esc(k)}"><b>${esc(k)}</b><span>${segs[k].n} ${plural(segs[k].n,"клиент","клиента","клиентов")} · ${money(segs[k].sum)}</span><small>${SEG[k]}</small></button>`).join("")||'<div class="empty">Клиентов с телефоном пока нет</div>'}</div></section>
    <div class="fgrid">
      <section class="card"><div class="card-h"><h2>Лучшие покупатели за период</h2></div>${hbars(top.map(([id,a])=>{const cc=App.cust(id)||{};return [cc.name||fmtPh(cc.phone)||"Клиент",a.sum,`${a.n} ${plural(a.n,"покупка","покупки","покупок")}${cc.phone?" · "+esc(fmtPh(cc.phone)):""}`,["openClient",id]]}))}</section>
      <section class="card"><div class="card-h"><h2>Новые клиенты по месяцам</h2></div>${chart({labels:ml,series:[{name:"Новых клиентов",values:mv,kind:"bar"}],w:420,h:200,fmt:v=>String(Math.round(v)),intY:true})}
        <h3 class="sub-h">Откуда клиенты (выручка)</h3>${hbars(Object.entries(src).sort((a,b)=>b[1]-a[1]))}</section>
    </div>`;
  }
/* сегменты: давность, частота и сумма покупок (возвраты вычитаются) */
let csCache={k:null,v:null};
function custStats(){const k=[S.sales,S.returns,S.customers];if(sameRefs(csCache.k,k))return csCache.v;const by={};
  for(const s of S.sales){if(!s.customerId)continue;const c=App.cust(s.customerId);if(c&&c.mergedInto)continue;const a=by[s.customerId]||(by[s.customerId]={n:0,sum:0,last:0});a.n++;a.sum+=saleVal(s);a.last=Math.max(a.last,+new Date(s.createdAt))}
  for(const r of S.returns){const s=App.byId("sales",r.saleId);const id=r.customerId||(s&&s.customerId);if(id&&by[id])by[id].sum-=num(r.amount)}
  csCache={k,v:by};return by}
const segOf=a=>{const r=(Date.now()-a.last)/DAY;return a.n>=3&&r<=30?"Чемпионы":a.n>=3&&r<=90?"Лояльные":a.n===1&&r<=30?"Новые":a.n===2&&r<=60?"Перспективные":a.n>=2&&r<=180?"Под угрозой ухода":r>180||(a.n===1&&r>90)?"Ушедшие":"Обычные"};
const segList=k=>Object.entries(custStats()).filter(([,a])=>segOf(a)===k).sort((a,b)=>b[1].sum-a[1].sum);
ACT.anSeg=k=>{const list=segList(k);
  App.openModal(App.head(esc(k)+" · "+list.length)+`<div class="flist">${list.slice(0,300).map(([id,a])=>{const c=App.cust(id)||{};return `<button class="frow" data-act="openClient" data-id="${esc(id)}"><span class="fic">${esc((c.name||"?").slice(0,1))}</span><span class="cnm"><b>${esc(c.name||"Клиент")}</b><small>${esc(fmtPh(c.phone))} · ${a.n} ${plural(a.n,"покупка","покупки","покупок")} · последняя ${App.dt(new Date(a.last).toISOString())}</small></span><span class="csum">${money(a.sum)}</span></button>`}).join("")}</div>
    ${list.length>300?`<p class="muted">Показаны первые 300 из ${list.length} — полный список в файле.</p>`:""}
    <div class="acts"><button class="btn" data-act="anSegCsv" data-id="${esc(k)}">Скачать список с телефонами</button></div>`,{wide:true})};
ACT.anSegCsv=async k=>{if(!await App.authorizeExport())return;const rows=[["Имя","Телефон","Покупок","Сумма","Последняя покупка","Сегмент"],...segList(k).map(([id,a])=>{const c=App.cust(id)||{};return [c.name,fmtPh(c.phone),a.n,App.kopeks(a.sum)/100,new Date(a.last).toLocaleDateString("ru-RU"),k]})];
  App.download(`icase-clients-${k}.csv`,App.toCSV(rows));App.api.audit("Экспорт","Клиенты: "+k,rows.length-1+" шт")};

/* --- время --- */
function time(){
  const u=App.ui,[f,t]=range(u.anPer),c=kpi(f,t,u.anPoint);if(!c.sales.length)return emptyPer();
  const sH=c.sales.map(s=>new Date(s.createdAt).getHours()),hMin=sH.length?Math.min(8,...sH):8,hMax=sH.length?Math.max(21,...sH):21,hLen=hMax-hMin+1;const m=Array.from({length:7},()=>Array(hLen).fill(0)),hr=Array(24).fill(0),wv=Array(7).fill(0),wc=Array(7).fill(0);
  for(let d=new Date(f);d<t;d=shift(d,1))wc[wd(d)]++;
  c.sales.forEach(s=>{const d=new Date(s.createdAt),h=d.getHours();hr[h]++;if(h>=hMin&&h<=hMax)m[wd(d)][h-hMin]++});
  c.L.forEach(l=>wv[wd(l.t)]+=l.rev);
  const hrs=hr.map((v,i)=>[i,v]).filter(([i])=>i>=hMin&&i<=hMax);
  const peak=hrs.reduce((a,b)=>b[1]>a[1]?b:a,[0,0]);
  return `<div class="fgrid">
      <section class="card"><div class="card-h"><h2>Выручка по дням недели</h2><span class="muted">в среднем за день</span></div>${chart({labels:WD,series:[{name:"Выручка в среднем",values:wv.map((v,i)=>wc[i]?v/wc[i]:0),kind:"bar"}],w:420,h:220})}</section>
      <section class="card"><div class="card-h"><h2>Чеки по часам</h2><span class="muted">пик — ${peak[0]}:00</span></div>${chart({labels:hrs.map(([i])=>String(i)),series:[{name:"Чеков",values:hrs.map(([,v])=>v),kind:"bar"}],w:420,h:220,fmt:v=>String(Math.round(v)),intY:true,maxLabels:hLen})}</section>
    </div>
    <section class="card"><div class="card-h"><h2>Когда покупают</h2><span class="muted">число чеков: день недели × час</span></div>${heat(m,WD,Array.from({length:hLen},(_,i)=>String(i+hMin)),v=>v+" "+plural(v,"чек","чека","чеков"))}
      <p class="muted">Тёмные клетки — самое загруженное время: в эти часы нужны все продавцы на месте. Светлые — время для приёмки, ценников и обзвона клиентов.</p></section>`;
}

/* --- сотрудники и точки --- */
function team(){
  const u=App.ui,[f,t]=range(u.anPer),[pf]=prevRange(f,t),current=kpi(f,t,u.anPoint),prior=kpi(pf,f,u.anPoint);
  if(!current.L.length&&!prior.L.length)return emptyPer();
  const metrics=[['profit','По прибыли'],['rev','По выручке'],['avg','По среднему чеку'],['n','По числу чеков'],['disc','По скидкам'],['ret','По возвратам']];
  function group(period,key){
    const m=new Map();
    function get(x){
      const id=key(x)||'';
      if(!m.has(id))m.set(id,{n:0,items:0,rev:0,profit:0,gross:0,avg:null,ret:0,disc:0,list:0,svc:0,cust:0});
      return m.get(id);
    }
    for(const l of period.L){
      const a=get(l),cents=kopeks(l.rev);a.rev+=cents;
      a.profit=l.known&&a.profit!=null?a.profit+cents-kopeks(l.cost):null;
      if(l.ret)a.ret-=cents;else a.items+=l.qty;
      if(l.kind==='service')a.svc+=cents;
    }
    for(const s of period.sales){
      const a=get(s);a.n++;a.gross+=kopeks(saleVal(s));a.cust+=s.customerId?1:0;
      a.disc+=kopeks(s.discount);
      for(const i of s.items||[]){a.disc+=kopeks(i.disc);a.list+=kopeks(i.price)*num(i.qty)}
      a.avg=Math.round(a.gross/a.n);
    }
    return m;
  }
  function table(title,field,key,label){
    const now=group(current,key),before=group(prior,key),ids=[...new Set([...now.keys(),...before.keys()])];
    const score=id=>now.get(id)?.[u.anRank]??-Infinity;
    ids.sort((a,b)=>score(b)-score(a)||App.coll(label(a),label(b)));
    return `<section class="card"><div class="card-h"><h2>${title}</h2></div><div class="tbl-wrap"><table class="antbl an-team"><thead><tr><th>${field}</th><th class="n">Выручка</th><th class="n">Валовая прибыль</th><th class="n">Маржа</th><th class="n">Чеков</th><th class="n">Средний чек</th><th class="n">Скидки</th><th class="n">Возвраты</th><th class="n">Услуги</th><th class="n">Шт. в чеке</th><th class="n">С клиентом</th></tr></thead><tbody>
      ${ids.map(id=>{
        const r=now.get(id)||{n:0,rev:0,profit:0,ret:0,disc:0,svc:0},prev=before.get(id);
        const cell=k=>r[k]==null?'—':`${money(r[k]/100)}${prev?.[k]!=null?`<span class="sub">${dTag(r[k],prev[k])||'было '+money(prev[k]/100)}</span>`:''}`;
        return `<tr><td><b>${esc(label(id))}</b></td><td class="n">${cell('rev')}</td><td class="n">${cell('profit')}</td>
          <td class="n">${r.rev>0&&r.profit!=null?pct(r.profit/r.rev,1):'—'}</td><td class="n">${r.n}</td><td class="n">${cell('avg')}</td>
          <td class="n">${r.disc?money(r.disc/100)+(r.list?`<span class="sub">${pct(r.disc/r.list,1)}</span>`:''):'—'}</td>
          <td class="n">${r.ret?money(r.ret/100):'—'}</td><td class="n">${money(r.svc/100)}</td><td class="n">${r.n?(r.items/r.n).toFixed(1).replace('.',','):'—'}</td><td class="n">${r.n?pct(r.cust/r.n):'—'}</td></tr>`;
      }).join('')}</tbody></table></div></section>`;
  }
  return `<div class="anbar">${App.sel('anRank',metrics,u.anRank,'data-filter-sel="anRank" aria-label="Рейтинг"')}<span class="muted">Сравнение: ${App.dt(pf)} – ${App.dt(shift(f,-1))}</span></div>
    ${!current.known||!prior.known?'<p class="hint bad">Нет части себестоимости. Прибыль и динамика показаны только при полных данных.</p>':''}`+
    table('Магазины','Точка',x=>x.pointId||x.point,k=>App.pointName(k))+
    table('Рейтинг продавцов','Сотрудник',x=>x.by,k=>App.nameOf(k))+
    table('Каналы продаж','Канал',x=>x.channel||'store',k=>({store:'Магазин',site:'Сайт',avito:'Авито'})[k]||k)+
    `<p class="muted">Возвраты уменьшают выручку и прибыль в день возврата у продавца и точки исходного чека. Средний чек включает trade-in и скидки, без возвратов. Ремонты считаются отдельно.</p>`+
    (App.reportReady(['shifts'])&&current.known?App.anTeamExtra?.(f,t,u.anPoint)||'':'');
}

/* --- склад --- */
let movesCache;
const movesKey=()=>[...dataRefs(),S.movements,S.warehouses,dayIndex(Date.now())];
ACT.anTurnover=async(_,btn)=>{
  if(!canAnalyze()||!inventoryReady()||btn.disabled)return;
  const key=movesKey();btn.disabled=true;btn.textContent='Загружаем движения…';
  try{
    const moves=await App.turnoverMoves(range('90')[0]);
    if(!canAnalyze()||!sameRefs(key,movesKey()))return App.toast('Данные изменились. Повторите расчёт');
    movesCache={key,moves};App.render();
  }catch(e){App.toast(e.message)}
  finally{btn.disabled=false;btn.textContent='Загрузить движения'}
};
function turnover(rows,pt){
  const [from,to]=range('90'),end=dayIndex(to);
  const moves=sameRefs(movesCache?.key,movesKey())?movesCache.moves:S.movements;
  if(moves===S.movements&&(!App.dataReady('movements')||moves.length>=1000&&App.ts(moves.at(-1).at)>=from))return null;
  // Каждое движение меняет остаток на конец дня с даты операции.
  // От сегодняшнего остатка отнимаем его вклад за предшествующие дни.
  const days=new Map();
  for(const m of moves){
    const w=App.byId('warehouses',m.whId),n=end-dayIndex(m.at);
    if(!w||w.active===false||App.isServiceWarehouse(w.id)||pt&&w.pointId!==pt||n<1||n>90)continue;
    days.set(m.productId,(days.get(m.productId)||0)+num(m.qty)*(90-n));
  }
  let valueDays=0,cogs=0;
  for(const r of rows){
    const unitDays=r.physical*90-(days.get(r.p.id)||0);
    if(unitDays<0||!r.known||unitDays&&!r.valued)return '—';
    valueDays+=unitDays*kopeks(r.costU);cogs+=kopeks(r.cost);
  }
  return cogs>0?Math.round(valueDays/cogs)+' дн.':'—';
}
// Перемещение вместо покупки: источник без продаж за 90 дней и без заявок.
function transfers(pt,needs){
  if(!pt||!supplyReady()||!needs.length)return [];
  const target=App.byId('points',pt),dest=App.byId('warehouses',target?.cashWh);
  if(!target||target.active===false||dest?.pointId!==pt||!App.saleWh(dest.id))return [];
  const active=new Set(App.points().map(p=>p.id));
  const sources=App.retailWhs().filter(w=>active.has(w.pointId)&&w.pointId!==pt&&App.saleWh(w.id));
  const busy=new Set(),[from,to]=range('90');
  for(const s of S.porders.shipments||[]){
    if(!s.dispatched&&s.dst===dest.id)busy.add(':'+s.product_id);
    if(!s.dispatched)busy.add(App.byId('warehouses',s.src)?.pointId+':'+s.product_id);
  }
  for(const l of linesIn(from,to,''))if(!l.ret)busy.add(l.point+':'+l.pid);
  for(const o of [...S.preorders.filter(o=>o.status==='waiting'),...S.waitlist.filter(w=>['open','ready'].includes(w.status)),...S.lostdemand.filter(d=>App.ts(d.createdAt)>=from)])busy.add((o.pointId||'')+':'+o.productId);
  const result=[];
  for(const r of needs){
    const p=r.p,b=App.stockBalance(p);
    if(b.reserved||b.offline||b.unmatched||!r.valued||busy.has(':'+p.id))continue;
    let best;
    for(const w of sources){
      if(busy.has(w.pointId+':'+p.id)||!p.stock[w.id])continue;
      const qty=Math.min(r.need,App.freeQty(p,w.id)-r.minimum);
      if(qty>(best?.qty||0))best={p,qty,source:w.id,destination:dest.id};
    }
    if(best)result.push(best);
  }
  return result;
}
ACT.anMove=(id,btn)=>{
  if(!canAnalyze()||!App.can('stock')||!supplyReady())return App.toast(incomplete);
  psCache.k=null;
  const row=transfers(App.ui.anPoint,buyRows()).find(x=>x.p.id===id);
  if(!row||row.source!==btn.dataset.from||row.destination!==btn.dataset.to||row.qty!==Number(btn.dataset.qty)){
    App.render();return App.toast('Остатки изменились. Проверьте рекомендации');
  }
  const {p,qty,source,destination}=row;
  ACT.newDoc('transfer',{source,destination,productId:p.id,name:p.name,qty,cost:p.cost,newUnits:[],unitIds:[],foundCodes:[]});
};
function stock(){
  const pt=App.ui.anPoint,rows=prodStats(90,pt),dd=num(App.settings().deadDays||60);
  const inSt=rows.filter(r=>r.stock>0),val=rows.reduce((a,r)=>a+r.physical*App.kopeks(r.costU),0)/100,retail=rows.reduce((a,r)=>a+r.physical*App.kopeks(r.p.price),0)/100;
  const turn=turnover(rows,pt),valued=rows.every(r=>!r.physical||r.valued);
  const dead=inSt.filter(r=>r.idle>=dd).sort((a,b)=>b.stock*b.costU-a.stock*a.costU),soon=buyRows(),over=inSt.filter(r=>r.rate>0&&r.cover>120);
  const moves=transfers(pt,soon),frozen=dead.every(r=>r.valued)?money(dead.reduce((a,r)=>a+r.stock*kopeks(r.costU),0)/100):'—';
  const units=S.units.filter(u=>u.status==='in_stock'&&App.saleWh(u.whId)&&!App.localPos?.held(u.id)&&(!pt||App.byId('warehouses',u.whId)?.pointId===pt)),age=u=>dayIndex(Date.now())-dayIndex(u.createdAt||Date.now());
  const unitCosts=units.every(u=>u.costKnown!==false&&u.cost!=null);
  const ub=[["до 15 дней",0,15],["15–29 дней",15,30],["30–59 дней",30,60],["60–89 дней",60,90],["90 дней и больше",90,Infinity]].map(([l,a,b])=>{
    const us=units.filter(u=>age(u)>=a&&age(u)<b);
    return unitCosts?[l,us.reduce((s,u)=>s+kopeks(u.cost),0)/100,us.length+' шт.']:[l,us.length];
  });
  const list=(arr,fn)=>arr.length?`<div class="flist">${arr.slice(0,12).map(r=>`<button class="frow nofic" data-act="openProduct" data-id="${esc(r.p.id)}"><span class="cnm"><b>${esc(r.p.name)}</b><small>${fn(r)}</small></span><span class="csum">${r.stock} шт</span></button>`).join("")}</div>`:'<div class="empty sm">Нет</div>';
  return `<div class="tiles t4">
      <div class="tile"><span>По закупке</span><b>${valued?money(val):'—'}</b><small>в рознице ${money(retail)}</small></div><div class="tile"><span>Заложенная наценка</span><b>${valued?money(App.moneyDiff(retail,val)):'—'}</b><small>${valued?'по текущим ценам':'нет части себестоимости'}</small></div>
      <div class="tile"><span>Оборачиваемость</span>${turn==null?'<button class="btn sm" data-act="anTurnover">Загрузить движения</button>':`<b id="anTurn">${turn}</b>`}<small>по среднему остатку за 90 дней</small></div>
      <div class="tile"><span>Заморожено</span><b id="anFrozen">${frozen}</b><small>${dead.length} поз. без продаж ${dd}+ дней</small></div></div>
    <details class="muted"><summary>Как рассчитаны показатели</summary>Для оборачиваемости суммируем физические остатки на конец каждого дня в текущих закупочных ценах и делим на себестоимость продаж за вычетом возвратов. Сегодня берём текущий остаток. Заморожено: стоимость свободных товаров без продаж с последней продажи или создания карточки. Это оценка по товару, а не возраст конкретной партии.</details>
    ${moves.length?`<section class="card"><div class="card-h"><h2>Переместить вместо закупки</h2></div><div class="flist">${moves.slice(0,12).map(m=>`<button class="frow nofic" data-act="anMove" data-id="${esc(m.p.id)}" data-from="${esc(m.source)}" data-to="${esc(m.destination)}" data-qty="${m.qty}"><span class="cnm"><b>${esc(m.p.name)}</b><small>${esc(App.byId('warehouses',m.source).name)} → ${esc(App.byId('warehouses',m.destination).name)}</small></span><span class="csum">${m.qty} шт.</span></button>`).join('')}</div><p class="muted">В точке отправления не было продаж за 90 дней. Нажмите на товар, чтобы проверить документ перед отправкой.</p></section>`:!pt&&App.points().length>1?'<p class="muted">Выберите точку, чтобы проверить, что можно переместить из других магазинов.</p>':''}
    <div class="fgrid">
      <section class="card"><div class="card-h"><h2>К закупке</h2>${supplyReady()?'<button class="btn sm" data-act="anBuy">Список к заказу</button>':''}</div>${supplyReady()?list(soon,r=>`Свободно ${r.stock} · в пути ${r.incoming} · заказать ${r.need} шт.`):'<p class="muted">Для расчёта нужны данные продаж, резервов и поставок.</p>'}</section>
      <section class="card"><div class="card-h"><h2>Проверить для уценки</h2></div>${list(dead,r=>`без продаж ${r.idle} дн.${r.valued?" · заморожено "+money(r.stock*kopeks(r.costU)/100):" · нет себестоимости"}`)}</section>
    </div>
    <div class="fgrid">
      <section class="card"><div class="card-h"><h2>Слишком большой запас</h2></div>${list(over,r=>`хватит на ${Math.round(r.cover)} дн. при спросе ${(r.rate*30).toFixed(1).replace(".",",")} в месяц`)}</section>
      <section class="card"><div class="card-h"><h2>Устройства в наличии</h2><span class="muted">с даты регистрации IMEI / S/N</span></div>${hbars(ub,unitCosts?money:v=>v+' шт.')}</section>
    </div>`;
}
function buyRows(){return prodStats(90,App.ui.anPoint).filter(r=>r.need>0).sort((a,b)=>a.cover-b.cover||b.need-a.need)}
let plan,buying=false;
function orderPlan(){
  const point=App.ui.anPoint,wh=App.purchaseWarehouse(point);
  const rows=buyRows().map(r=>{
    const offer=App.offersFor?.(r.p).find(x=>x.price>0);
    const cents=App.kopeks(offer?.price??(r.valued?r.p.cost:0));
    const key=JSON.stringify([r.p.name,r.p.sku,r.need,r.stock,r.target,r.draft,r.incoming,offer?.supplierId,cents]);
    return {...r,offer,cents,key};
  });
  return {point,wh,rows};
}
function showPlan(next,previous){
  const {point,wh,rows}=next;
  const selected=new Set(rows.filter(r=>!previous||previous.has(r.p.id)).map(r=>r.p.id));
  plan={...next,selected};
  const planned=prodStats(90,point).filter(r=>r.shortage&&!r.need).length;
  App.openModal(App.head('Что заказать')+`<section class="buy-list">
    <strong>${point?esc(App.pointName(point)):'Все точки'} · ${rows.length} поз.</strong>
    ${rows.length?`<small>${wh?'Склад приёмки: '+esc(App.whName(wh)):'Нет действующего склада для приёмки'}</small>
      <div class="buy-budget"><label class="chk"><input type="checkbox" id="buyAll">Выбрать все</label><div role="status" id="buySum"></div></div>
      <div id="buyItems"></div><button type="button" class="btn sm" id="buyMore">Показать ещё</button>`:'<p>Новые заказы не нужны.</p>'}
    ${planned?`<p>Уже запланировано в черновиках: ${planned} поз.</p>`:''}
    ${rows.length?'<details class="buy-method"><summary>Как рассчитана закупка?<b aria-hidden="true"></b></summary><p>Цель равна наибольшему из трёх значений: минимум, прогноз или заявки. Если запаса меньше чем на 14 дней, прогнозируем на 37 дней по продажам за 90 дней. В заявки включаем половину упущенного спроса за 30 дней с округлением вверх.</p></details>':''}
    </section><div class="acts">${rows.length?'<button class="btn" data-act="anBuyCsv">Скачать CSV</button><button class="btn pri" data-act="anBuyPo">Создать черновики</button>':'<button class="btn" data-act="close">Закрыть</button>'}</div>`,{wide:true});
  if(!rows.length)return;
  const list=$('#buyItems'),all=$('#buyAll'),more=$('#buyMore'),po=$('[data-act=anBuyPo]');
  function update(){
    let sum=0,missing=0,qty=0;
    for(const r of rows)if(selected.has(r.p.id)){
      qty+=r.need;sum+=r.need*r.cents;if(!r.cents)missing++;
    }
    all.checked=selected.size===rows.length;all.indeterminate=!!selected.size&&!all.checked;
    $('#buySum').innerHTML=`<b>${missing&&missing===selected.size||!Number.isSafeInteger(sum)?'—':money(sum/100)}</b>
      <small>Выбрано: ${selected.size} из ${rows.length} · ${qty} шт.</small>${missing?`<small>Без цены: ${missing} поз. Сумма неполная</small>`:''}`;
    po.disabled=!selected.size||!wh;
    $('[data-act=anBuyCsv]').disabled=!selected.size;
  }
  function moreItems(){
    const start=list.childElementCount;
    list.insertAdjacentHTML('beforeend',rows.slice(start,start+50).map((r,i)=>`<div class="buy-row">
      <label><input type="checkbox" data-buy="${start+i}" aria-label="Выбрать: ${esc(r.p.name)}" ${selected.has(r.p.id)?'checked':''}></label>
      <details><summary><span>${esc(r.p.name)}<small>Свободно ${r.stock} · в пути ${r.incoming}${r.draft?' · в черновиках '+r.draft:''}</small>
      <small>${r.offer?esc(App.byId('suppliers',r.offer.supplierId)?.name||'Прайс'):'Без поставщика'} · ${r.cents?money(r.cents/100)+' за шт.':'цена неизвестна'}</small></span><b>${r.need} шт.</b></summary>
      <p>Минимум ${r.minimum} · прогноз ${r.forecast} · заявки ${r.pre+r.wait+Math.ceil(r.lost/2)}<br>
      Предзаказы ${r.pre}, лист ожидания ${r.wait}, не купили ${r.lost}.<br>
      Цель ${r.target} − свободно ${r.stock} − в пути ${r.incoming} − в черновиках ${r.draft} = <b>${r.need} шт.</b></p></details></div>`).join(''));
    if(list.childElementCount>=rows.length)more.remove();
    else more.textContent=`Показать ещё · ${list.childElementCount} из ${rows.length}`;
    if(start)list.children[start].querySelector('input').focus();
  }
  more.onclick=moreItems;
  all.onchange=()=>{
    selected.clear();if(all.checked)for(const r of rows)selected.add(r.p.id);
    for(const el of list.querySelectorAll('input'))el.checked=all.checked;
    update();
  };
  list.onchange=({target})=>{
    const id=rows[target.dataset.buy].p.id;
    if(target.checked)selected.add(id);else selected.delete(id);
    update();
  };
  moreItems();update();
}
ACT.anBuy=()=>{
  if(!supplyReady())return App.toast('Нет данных для расчёта закупок');
  showPlan(orderPlan());
};
ACT.anBuyPo=async(_,btn)=>{
  if(buying||!plan?.selected.size||!plan.wh)return;
  if(!supplyReady())return App.toast('Нет данных для расчёта закупок');
  const shown=plan,list=$('.buy-list');buying=true;btn.disabled=true;list.inert=true;btn.textContent='Проверяем заказ…';
  try{
    if(!await App.reload(['points','warehouses','settings','porders','products','units','preorders','waitlist','lostdemand','sprices','suppliers','sales','returns'],{render:false})||!supplyReady())throw new Error('Не удалось обновить данные закупок');
    if(!btn.isConnected||shown!==plan)return;
    const fresh=orderPlan(),selected=shown.selected;
    const rows=fresh.rows.filter(r=>selected.has(r.p.id)),keys=new Map(rows.map(r=>[r.p.id,r.key]));
    if(fresh.point!==shown.point||fresh.wh!==shown.wh||shown.rows.some(r=>selected.has(r.p.id)&&keys.get(r.p.id)!==r.key)){
      showPlan(fresh,selected);return App.toast('Данные изменились. Проверьте склад, количество и цены');
    }
    await App.poFromNeeds(rows,fresh.point,shown.wh);
  }catch(e){App.toast(e.message)}finally{buying=false;btn.disabled=false;list.inert=false;btn.textContent='Создать черновики'}
};
ACT.anBuyCsv=async()=>{
  const shown=plan;
  if(!shown?.selected.size||!supplyReady())return;
  const rows=shown.rows.filter(r=>shown.selected.has(r.p.id));
  if(!await App.authorizeExport()||!supplyReady()||shown!==plan||!$('#buyItems'))return;
  App.download('icase-zakaz.csv',App.toCSV([['Товар','Артикул','Свободно','Продаётся в неделю','Цель','В пути','В черновиках','Заказать'],...rows.map(r=>[r.p.name,r.p.sku,r.stock,(r.rate*7).toFixed(1),r.target,r.incoming,r.draft,r.need])]))};
})();
