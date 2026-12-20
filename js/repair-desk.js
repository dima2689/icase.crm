/* Service home, quick order lookup and the repair discussion. */
"use strict";
(function(){
const {S,ACT,ui,$,esc,money,ico,kopeks}=App;
const view=App.VIEWS.repairs,register=view.render.bind(view);
const service=()=>App.ws==="service"&&App.can("repair")&&!App.restoredPos;
const orders=()=>S.repairs.filter(App.canViewRepair);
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
Object.assign(App.ICO,{
  odFilter:'<path d="M3 4h18l-7 9v6l-4 2v-8z"/>',
  odGear:'<path d="m10 2-.6 2.6-2 .9-2.6-.9-2 3.6 2 1.8v4l-2 1.8 2 3.6 2.6-.9 2 .9.6 2.6h4l.6-2.6 2-.9 2.6.9 2-3.6-2-1.8v-4l2-1.8-2-3.6-2.6.9-2-.9L14 2Z"/><circle cx="12" cy="12" r="3.6"/>',
  odTime:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  odUser:'<circle cx="12" cy="7" r="4"/><path d="M4 20v-2c0-6 16-6 16 0v2Z"/>',
  odFire:'<path d="M10 3c1 5-5 7-5 12a7 7 0 0 0 14 0c0-3-1-5-3-7l-1 4c0-5-2-8-5-9Z"/>',
  odExport:'<path d="M12 16V3m-5 8 5 5 5-5M4 16v5h16v-5"/>'
});
const oldActions=view.actions;
view.actions=()=>service()&&ui.rdMode==='list'?`<div class="od-actions">${button('rdSearch','',ico('rdFind')+'<span>Поиск по базе</span>')}${App.can('reports')?button('odExport','',ico('odExport')+' Экспорт'):''}</div>`:oldActions();
const stage={new:'Новый',diag:'Диагностика',approve:'Согласование',work:'На ремонте',parts:'Ждёт запчасть',ready:'Готов',done:'Выдан',cancel:'Отказ'};
App.orderStage=k=>`<span class="od-stage od-${esc(k)}">${esc(stage[k]||k)}</span>`;
const columns={num:['Заказ',74],mark:['Метки',44],status:['Статус',104],due:['Крайний срок',94],by:['Менеджер',124],type:['Тип заказа',86],kind:['Тип устройства',102],device:['Устройство',116],problem:['Неисправность',132],client:['Контрагент',147],total:['Сумма',86],master:['Мастер',124],source:['Источник рекламы',122],point:['Локация',115]};
const defaults=Object.keys(columns).slice(0,11);
const prefs=()=>`icase_order_columns:${App.me.id}`;
function visibleCols(){
  try{const saved=JSON.parse(localStorage.getItem(prefs()));if(Array.isArray(saved)&&saved.includes('num'))return Object.keys(columns).filter(k=>saved.includes(k))}catch{}
  return defaults;
}
const extra=r=>r.checklist?.order||{};
const type=r=>r.warrantyOf?'Гарантийный':'Платный';
function record(r){
  const c=App.cust(r.customerId)||{},d=extra(r),kind=device(r.device)[1];
  return {r,num:r.num,mark:d.urgent?'Срочно':App.isLate(r)?'Просрочен':!r.masterId&&active(r)?'Без мастера':'',status:stage[r.status],due:r.dueDate,by:App.nameOf(r.by),type:type(r),
    kind:d.kind||(/iPhone|Android/.test(kind)?'Телефон':kind),device:r.device,problem:r.problem,client:c.name,phone:App.fmtPhone(c.phone)||c.phone||'',total:App.repairTotal(r),master:master(r),source:r.source,point:App.byId('points',r.pointId)?.name||'',created:r.createdAt};
}
const conditions={all:()=>true,active,late:App.isLate,stored:App.isStored,urgent:r=>active(r)&&extra(r).urgent,free:r=>active(r)&&!r.masterId};
const accepts=(r,k)=>conditions[k]?conditions[k](r):r.status===k;
const initialFilters={by:'',from:'',to:'',type:'',point:''};
let filter={...initialFilters},sort='created',dir=-1;
const compare=new Intl.Collator('ru',{numeric:true,sensitivity:'base'});
const localDay=at=>{const d=new Date(at);return isNaN(d)?'':new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
function selected(base){return base.filter(r=>{
  if(filter.by&&filter.by!==r.by||filter.point&&filter.point!==r.pointId||filter.type&&filter.type!==type(r))return false;
  if(!filter.from&&!filter.to)return true;
  const day=localDay(r.createdAt);return (!filter.from||day>=filter.from)&&(!filter.to||day<=filter.to);
})}
const iconButton=(action,icon,label,cls='')=>`<button type="button" class="${cls}" data-act="${action}" aria-label="${label}" title="${label}">${ico(icon)}</button>`;
function table(list,cols){
  const grid=cols.map(k=>`minmax(${columns[k][1]}px,${columns[k][1]}fr)`).join(' ');
  const sortLabel=sort==='created'?'Дата создания':columns[sort][0];
  const direction=dir>0?'↑':'↓';
  const header=(cols.includes('by')?cols:[...cols,'by']).map(k=>{
    const current=sort===k||k==='by'&&sort==='created';
    const title=(k==='mark'?ico('odTime'):columns[k][0])+(current?' <i>'+direction+'</i>':'');
    if(k!=='by')return button('odSort',k,title,'od-'+k);
    const phone='Сортировка · '+sortLabel+' '+direction;
    return button('odManager',k,`<span class="od-column-title">${title}</span><span class="od-sort-title">${phone}</span>${ico('odFilter')}`,
      cols.includes('by')?'od-by':'od-by od-phone-only');
  }).join('');
  const rows=list.map(x=>{
    const r=x.r,d=extra(r),late=App.isLate(r);
    const cells={mark:x.mark?`<span aria-label="${x.mark}" title="${x.mark}">${ico(d.urgent?'odFire':late?'odTime':'odUser')}</span>`:'',status:App.orderStage(r.status)+(late?'<small class="od-late">Просрочен</small>':''),
      due:x.due?App.dt(x.due):'',by:esc(x.by)+`<small>${App.dtt(x.created)}</small>`,kind:esc(x.kind)+`<small>${esc(d.color||'')}</small>`,device:esc(x.device)+`<small>${esc(r.imei)}</small>`,client:esc(x.client)+`<small>${esc(x.phone)}</small>`,total:money(x.total)};
    return button('openRepair',r.id,cols.map(k=>{const tag=k==='total'?'b':'span';return `<${tag} class="od-${k}" data-label="${columns[k][0]}" title="${esc(x[k]??'')}">${cells[k]??esc(x[k]||'')}</${tag}>`}).join(''),'rd-record');
  }).join('');
  return `<div class="od-table rlist" style="--cols:${grid};--min:${cols.reduce((s,k)=>s+columns[k][1],0)}px"><div class="od-head">${header}${iconButton('odColumns','odGear','Настройка столбцов','od-gear')}</div>${rows||'<div class="empty">Заказов не найдено. Измените поиск или фильтры.</div>'}</div>`;
}
App.orderList=base=>{
  const rows=selected(base),cols=visibleCols(),list=rows.filter(r=>accepts(r,ui.repFilter)).map(record);
  list.sort((a,b)=>dir*(sort==='total'?kopeks(a.total)-kopeks(b.total):compare.compare(a[sort]||'',b[sort]||'')));
  const count=k=>rows.filter(r=>accepts(r,k)).length;
  const tabs=[['all','Все заказы'],['active','В работе'],['ready','Готовые'],['done','Выданные']];
  const applied=!!(ui.repMaster||Object.values(filter).some(Boolean)||!tabs.some(([k])=>k===ui.repFilter));
  const stats=[['free','odUser','Без мастера'],['parts','rdTools','Ждут запчасть'],['late','odTime','Просрочены'],['urgent','odFire','Срочные']];
  const totals=statuses.map(k=>[k,list.filter(x=>x.r.status===k).length]).filter(([,n])=>n);
  const place=App.byId('points',filter.point)||App.point();
  const employee=ui.repMaster==='__none'?'Без мастера':ui.repMaster==='__minefree'?'Мои и без мастера':ui.repMaster&&App.nameOf(ui.repMaster);
  return `<section class="od-list">
    <header class="od-bar">${button('newRepair','',ico('rdPlus')+' Создать','od-create')}
      <label class="od-search">${ico('rdFind')}<input id="repQ" type="search" data-filter="repQ" value="${esc(ui.repQ)}" placeholder="Поиск..." aria-label="Поиск по заказам"></label>
      <div class="od-tabs">${tabs.map(([k,l])=>button('repFilter',k,l+(k==='all'?'':` <b>${count(k)}</b>`),ui.repFilter===k?'selected':'')).join('')}</div>
      ${button('odFilters','',ico('odFilter')+' Фильтры','od-filters'+(applied?' selected':''))}
      <div class="od-stats">${stats.map(([k,i,t])=>`<button type="button" data-act="repFilter" data-id="${k}" aria-label="${t}: ${count(k)}" title="${t}" class="${ui.repFilter===k?'selected':''}">${count(k)}${ico(i)}</button>`).join('')}</div>
    </header>
    ${applied?`<div class="od-applied">${esc([stage[ui.repFilter]||stats.find(([k])=>k===ui.repFilter)?.[2]||(ui.repFilter==='stored'?'Не забирают':''),filter.point&&place?.name,filter.by&&App.nameOf(filter.by),filter.from&&'от '+App.dt(filter.from),filter.to&&'до '+App.dt(filter.to),filter.type,employee].filter(Boolean).join(' · '))}${button('odReset','','Сбросить ×')}</div>`:''}
    ${table(list,cols)}
    <footer>Всего заказов: <b>${list.length}</b><div>${totals.map(([k,n])=>`<span><i class="od-${k}"></i>${stage[k]} <b>${n}</b></span>`).join('')}</div></footer></section>`;
};
ACT.odExport=()=>{
  if(!service()||!App.can('reports')||ui.view!=='repairs')return;
  const ids=new Set([...document.querySelectorAll('.od-list .rd-record')].map(b=>b.dataset.id));
  const data=orders().filter(r=>ids.has(r.id)).map(record),cols=visibleCols();
  App.download('Заказы.csv',App.toCSV([[...cols.map(k=>columns[k][0]),'Создан','Телефон','IMEI'],...data.map(x=>[...cols.map(k=>x[k]),App.dtt(x.created),x.phone,x.r.imei])]));
};
ACT.odSort=k=>{dir=k===sort?-dir:1;sort=k;App.render()};
ACT.odColumns=()=>{
  const cols=visibleCols();
  App.openModal(App.head('Настройка столбцов')+`<div class="od-fields">${Object.entries(columns).map(([k,[label]])=>`<label><input type="checkbox" value="${k}" ${cols.includes(k)?'checked':''} ${k==='num'?'disabled':''}>${label}</label>`).join('')}</div><div class="acts">${button('odSaveCols','default','По умолчанию','btn')}${button('odSaveCols','','Применить','btn pri')}</div>`);
};
ACT.odSaveCols=k=>{
  const choice=k?defaults:[...document.querySelectorAll('.od-fields input:checked')].map(i=>i.value);
  try{localStorage.setItem(prefs(),JSON.stringify(choice))}catch{return App.toast('Не удалось сохранить настройки')}
  App.closeModal();App.render();
};
const people=key=>[...new Set(orders().map(r=>r[key]).filter(Boolean))].map(id=>[id,App.nameOf(id)]);
function masterOptions(rows,showLoad=false){
  const options=[["","Все мастера"],["__none","Без мастера"]];
  if(App.can('repairWork'))options.push(['__minefree','Мои и без мастера']);
  const load=new Map();
  for(const r of rows){
    if(!r.masterId)continue;
    if(!load.has(r.masterId))load.set(r.masterId,{total:0,late:0});
    const n=load.get(r.masterId);
    if(active(r))n.total++;
    if(App.isLate(r))n.late++;
  }
  for(const [id,n] of load){
    const detail=showLoad?` · ${n.total} в работе${n.late?', просрочено: '+n.late:''}`:'';
    options.push([id,App.nameOf(id)+detail]);
  }
  return options;
}
App.boardOrders=selected;
App.boardFilters=rows=>{
  const n=Object.values(filter).filter(Boolean).length;
  return `<div class="board-filters"><input id="repQ" type="search" placeholder="№, IMEI, клиент" value="${esc(ui.repQ)}" data-filter="repQ" aria-label="Поиск ремонта">
    ${App.me.role==='seller'?'':App.sel('repMaster',masterOptions(rows,true),ui.repMaster,'data-filter-sel="repMaster" aria-label="Мастер"')}
    ${button('odFilters','',ico('odFilter')+'Фильтры'+(n?' · '+n:''),'btn'+(n?' pri':''))}</div>`;
};
ACT.odManager=(_,btn)=>{
  const p=document.createElement('div');p.className='od-pop';p.popover='auto';
  const radio=(k,d,label)=>`<label><input type="radio" name="orderSort" value="${k}:${d}" ${sort===k&&dir===d?'checked':''}>${label}</label>`;
  if(btn.querySelector('.od-sort-title').getClientRects().length)p.classList.add('od-mobile-pop');
  p.innerHTML=App.sel('odBy',[["","Все менеджеры"],...people('by')],filter.by,'aria-label="Менеджер"')+radio('by',1,'По возрастанию (А-Я)')+radio('by',-1,'По убыванию (Я-А)')+'<b>Дата создания</b>'+radio('created',-1,'Сначала новые')+radio('created',1,'Сначала старые');
  if(p.classList.contains('od-mobile-pop')){
    const fields=visibleCols().filter(k=>k!=='by').flatMap(k=>[1,-1].map(d=>[k+':'+d,columns[k][0]+(d===1?' ↑':' ↓')]));
    p.innerHTML+=App.sel('odSortField',[['','Сортировать по полю'],...fields],sort+':'+dir,'aria-label="Сортировать по полю"');
    p.querySelector('#odSortField option').disabled=true;
  }
  btn.after(p);p.showPopover();const rect=btn.getBoundingClientRect();
  p.style.left=Math.max(4,Math.min(rect.right-12,innerWidth-p.offsetWidth-6))+'px';p.style.top=Math.max(4,Math.min(rect.top,innerHeight-p.offsetHeight-6))+'px';
  p.onchange=e=>{if(e.target.id==='odBy')filter.by=e.target.value;else{const [k,d]=e.target.value.split(':');sort=k;dir=Number(d)}p.hidePopover();App.render()};
  p.ontoggle=e=>{if(e.newState==='closed')p.remove()};
};
ACT.odFilters=()=>{
  const field=(id,label,options,value)=>App.fld(id,label,App.sel(id,options,value));
  App.openModal(App.head('Фильтры')+`<div class="form">
    ${field('odStatus','Статус',[['all','Все заказы'],['active','В работе'],...Object.entries(stage),['late','Просрочены'],['stored','Не забирают'],['urgent','Срочные'],['free','Без мастера']],ui.repFilter)}
    ${field('odType','Тип заказа',[["","Все"],'Платный','Гарантийный'],filter.type)}
    ${field('odBy','Менеджер',[["","Все менеджеры"],...people('by')],filter.by)}
    ${App.me.role==='seller'?'':field('odMaster','Мастер',masterOptions(orders()),ui.repMaster)}
    ${App.fld('odFrom','Дата создания от',App.inp('odFrom',filter.from,'date'))}${App.fld('odTo','Дата создания до',App.inp('odTo',filter.to,'date'))}
    ${App.can('allPoints')?field('odPoint','Локация',[["","Все точки"],...App.myPoints().map(p=>[p.id,p.name])],filter.point):''}
    </div><div class="acts">${button('odReset','','Сбросить','btn')}${button('odApply','','Применить','btn pri')}</div>`);
};
ACT.odApply=()=>{
  const val=id=>document.getElementById(id)?.value||'',from=val('odFrom'),to=val('odTo');
  filter={from,to,by:val('odBy'),type:val('odType'),point:val('odPoint')};ui.repMaster=val('odMaster');
  const status=val('odStatus');App.closeModal();ACT.repFilter(status);
};
ACT.odReset=()=>{filter={...initialFilters};ui.repMaster='';ui.repFilter=ui.rdMode==='board'?'active':'all';if(!$('#scrim').hidden)App.closeModal();App.render()};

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
  if(!days.some(Boolean))return "";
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
  const shortcuts=[["rdGo","rdTools","Запчасти","stock"],["rdGo","message","Клиенты","clients"],
    ...(App.can("reports")&&App.wsAllowed("crm")?[["rdReports","file","Отчёты CRM"]]:[])];
  let offset=0;
  const stops=App.ACTIVE.map(k=>{const start=offset;offset+=(counts[k]||0)*100/(open||1);return colors[k]+" "+start+"% "+offset+"%"}).join(",");
  const groupBtn=(key,label,cls="")=>button("rdGroup",key,label,cls);
  const count=(key,title)=>groupBtn(key,`<span>${title} ${arrow}</span><strong>${group(key,rows).length}</strong>`,"rd-card rd-count rd-"+key);
  const title=(label,action,id,more)=>`<header><h3>${label}</h3>${button(action,id,more+" "+arrow)}</header>`;
  return `<div class="rd-home">
    <div class="rd-hero">
      <section class="rd-card rd-revenue">
        ${finance?`<button type="button" data-act="rdMask" class="rd-eye" aria-label="${concealed?"Показать":"Скрыть"} выручку">${ico("eye")}</button>`:""}
        ${groupBtn(finance?"day":"today",`<span>${finance?"Выручка сегодня":"Принято сегодня"} ${arrow}</span><strong>${finance?concealed?"•••• ₽":money(totals.days.at(-1)/100):group("today",rows).length}</strong>`,"rd-number")}
        ${finance?(concealed?"":graph(totals.days)):graph(Array.from({length:14},(_,i)=>{const d=new Date();d.setDate(d.getDate()+i-13);return rows.filter(r=>App.sameDay(r.createdAt,d)).length}),"orders")}
        <div class="rd-short">${shortcuts.map(([a,i,t,id])=>button(a,id||"",ico(i)+"<span>"+t+"</span>")).join("")}</div>
      </section>
      ${groupBtn("active",`<span>В работе ${arrow}</span><div class="rd-ring" style="background:conic-gradient(${open?stops:"#e6ecf6"})"><span><b>${open}</b>${App.plural(open,"заказ","заказа","заказов")}</span></div>
        <small><span>Диагностика ${counts.diag||0}</span><span>Ремонт ${counts.work||0}</span></small>`,"rd-card rd-open")}
      <div class="rd-side">${finance?count("today","Заявки сегодня"):count("new","Принятые")}${count("ready","Готовы к выдаче")}</div>
    </div>
    <div class="rd-fast">${[["late","Просрочены"],["parts","Ждут запчасть"],["approve","Согласование"],["stored","Не забирают"]].map(([k,l])=>{
      const n=group(k,rows).length;
      return groupBtn(k,`${l} <b>${n}</b>`,`rd-chip rd-${k}${n?"":" is-empty"}`);
    }).join("")}</div>
    <div class="rd-panels">
      <section class="rd-card">${title("Последние заказы","rdGroup","recent","Все")}
        ${rows.slice(0,5).map(r=>row(r)).join("")||'<p class="rd-muted">Пока нет заказов</p>'}
      </section>

      <details id="rdStatusSummary" class="rd-card rd-detail"><summary>Заказы по статусам</summary>
        ${statuses.map(k=>{
          const line=`<span>${App.RS[k].label}</span><i><i style="width:${(counts[k]||0)*100/Math.max(1,...Object.values(counts))}%;background:${colors[k]}"></i></i><b>${counts[k]||0}</b>`;
          return ["ready","parts","approve"].includes(k)||(!finance&&k==="new")?`<div class="rd-bar">${line}</div>`:groupBtn(k,line,"rd-bar");
        }).join("")}
      </details>
      ${finance?`<details id="rdFinanceSummary" class="rd-card rd-detail"><summary>Финансы за месяц</summary>
        <div class="rd-fin">${[["payments","Приход",totals.received],["refunds","Возвраты",totals.refunded],["net","Итого",totals.received-totals.refunded]].map(([k,l,v])=>groupBtn(k,`<span>${l}</span><b>${concealed?"•••• ₽":money(v/100)}</b>`)).join("")}</div>
      </details>`:""}
      <section class="rd-card">${title("Мастера за месяц","rdGroup","completed","Выдано "+finished.length)}
        ${[...staff].sort((a,b)=>b[1]-a[1]).map(([id,n])=>groupBtn("master:"+id,`<span class="rd-avatar">${esc(App.nameOf(id).slice(0,1))}</span><span>${esc(App.nameOf(id))}<small>${App.nw(n,"заказ","заказа","заказов")}</small></span>${arrow}`,"rd-person")).join("")||'<p class="rd-muted">В этом месяце ещё нет выданных заказов с мастером.</p>'}
      </section>
    </div></div>`;
}
const toolBar=()=>`<div class="rd-toolbar">
  ${ui.rdMode==='list'?'':ui.rdMode==='board'?iconButton('rdSearch','rdFind','Поиск по базе (Ctrl K)','btn rd-global'):button('rdSearch','',ico('rdFind')+' Заказы, клиенты и запчасти <kbd>Ctrl K</kbd>','rd-search')}
  <div class="rd-tabs">${[["home","Главная"],["list","Заказы"],["board","Доска"]].map(([key,label])=>button("repView",key,label,(ui.rdMode||"home")===key?"selected":"")).join("")}</div></div>`;
view.render=function(){
  if(!service())return "";
  if(ui.rdMode==='list'){
    $('#title').innerHTML=`Заказы <button type="button" data-act="odFilters">${esc(App.byId('points',filter.point)?.name||(App.can('allPoints')&&App.myPoints().length>1?'Все точки':App.point()?.name)||'Локация')}</button>`;
    return toolBar()+register();
  }
  return toolBar()+(ui.rdMode==="home"?home():register());
};
function resetOrders(){
  filter={...initialFilters};
  ui.repMaster='';ui.repQ='';ui.repFilter='all';
}
App.startRepairList=()=>{resetOrders();ui.rdMode='list'};
ACT.repFilter=k=>{
  if(!App.wsAllowed('service'))return;
  if(ui.view!=='repairs')resetOrders();
  if(k!=='active'||ui.view!=='repairs')ui.rdMode='list';
  ui.repFilter=k;
  if(ui.view!=='repairs')return App.changeWorkspace('service','repairs');
  App.render();
};
ACT.repView=k=>{
  if(!service()||!['home','list','board'].includes(k))return;
  App.menuSet(false);
  if(ui.rdMode==='home')resetOrders();
  if(k==='board')ui.repFilter='active';
  ui.rdMode=k;
  App.render();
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
        html+=section("Запчасти",App.searchProducts(q,{limit:8,wh:App.serviceWh(),accept:p=>App.servicePart(p,App.serviceWh())}).map(p=>action("rdStock",p.id,p.name+" · "+money(p.price),"rdTools")).join(""));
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
  App.startRepairList();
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
      <button type="button" data-rd="full">Открыть заказ ${App.ico("outbound","sm")}</button></div>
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
// One same-URL history entry for the live order, never the draft or the customer.
const hasWorkDraft=()=>!!($("#modal #rsName")?.value.trim()||$("#modal #rsPrice")?.value||$("#modal #rsSvc")?.value);
App.allowWorkDismiss=()=>!hasWorkDraft()||window.confirm("Выйти из карточки без добавления работы? Название и цена не сохранятся.");
let workBack;
function guardWorkBack(){
  const history=window.history;
  const order=App.modalRefresh;
  if(!order||!$("#modal #rsName")||workBack===order)return;
  workBack=order;
  const url=location.href,key=App.uuid();
  const arm=()=>history.pushState({...history.state,workBack:key},"",url);
  function stop(){
    observer.disconnect();
    window.removeEventListener("popstate",back);
    if(workBack===order)workBack=null;
    if(location.href===url&&history.state?.workBack===key)history.back();
  }
  function back(){
    if(location.href!==url||App.modalRefresh!==order){stop();return}
    const notes=$("dialog[open] .rd-notes")?.closest("dialog");
    if(notes){
      arm();
      if(!notes.hasAttribute("aria-busy"))notes.close();
      return;
    }
    if(!App.allowWorkDismiss()){arm();return}
    stop();
    App.closeModal();
  }
  const observer=new MutationObserver(()=>{
    if(App.modalRefresh!==order||!$("#modal #rsName"))stop();
  });
  observer.observe($("#modal"),{childList:true});
  window.addEventListener("popstate",back);
  arm();
}
document.addEventListener("input",e=>{
  if(e.target.matches("#modal #rsName,#modal #rsPrice,#modal #rsSvc"))guardWorkBack();
});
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
  guardWorkBack();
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
