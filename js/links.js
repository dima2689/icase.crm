/* iCase CRM v3 · Связки данных:
   история экземпляра по IMEI и подготовка б/у · лист ожидания и упущенный спрос · задачи и автонапоминания ·
   аналитика: б/у и trade-in, поставщики и брак, реклама по каналам, сервис и запчасти, спрос, KPI продавцов и кассиров */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
const run=async(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;try{await fn()}catch(e){App.toast(e.message)}finally{if(btn&&document.body.contains(btn))btn.disabled=false}};
const DAY=864e5;
const today=()=>{const d=new Date();return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
const ymd=d=>{const x=new Date(d);return new Date(x-x.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
const pct=v=>(Math.round(v*1000)/10).toString().replace(".",",")+"%";
const inR=(t,[a,b])=>{if(!t)return false;const d=new Date(t);return d>=a&&d<b};
const docByNum=n=>App.idx(S.docs,'num').get(n);
const saleByNum=n=>App.idx(S.sales,"num").get(n);

/* =================== ЭКЗЕМПЛЯР: ПОЛНАЯ ИСТОРИЯ ПО IMEI =================== */
const ready=key=>App.dataReady?.(key)!==false&&!App.wsSkip?.(key)&&
  (!['sales','returns'].includes(key)||App.posSalesReady?.()!==false);
const localPoint=point=>App.can('allPoints')||!!point&&point===App.me.pointId;
const localWarehouse=id=>localPoint(App.byId('warehouses',id)?.pointId);
// A returned defective unit can retain sale_item_id. Only the current, live
// line is a sale for warranty purposes. Historical lines stay in the timeline.
const matchesUnit=(u,i)=>i.unitId?i.unitId===u.id:u.saleItemId!=null&&i.line===u.saleItemId;
function currentLine(u,s,i){
  return u.status==='sold'&&u.saleItemId!=null&&u.saleItemId===i.line&&matchesUnit(u,i)&&
    s.status!=='returned'&&localPoint(s.pointId)&&!App.returnedQty(s.id,i.productId,i.line);
}
// Build once per sales snapshot, not once per matching IMEI in global search.
const saleIndex=new WeakMap();
App.unitSaleItem=u=>{
  if(!ready('sales')||!ready('returns')||u.status!=='sold'||u.saleItemId==null)return null;
  let byLine=saleIndex.get(S.sales);
  if(!byLine){
    byLine=new Map();
    for(const s of S.sales)for(const i of s.items||[])byLine.set(i.line,s);
    saleIndex.set(S.sales,byLine);
  }
  const s=byLine.get(u.saleItemId),i=s?.items.find(x=>x.line===u.saleItemId);
  return i&&currentLine(u,s,i)?{s,i}:null;
};
App.canViewUnit=u=>!!u&&!App.restoredPos&&ready('units')&&(App.can('allPoints')||
  (u.whId?localWarehouse(u.whId):!!App.unitSaleItem(u)));
App.passportUnit=id=>App.byId('units',id)||S.sales.soldDevices?.get(id);
App.passportUnits=function*(){
  yield* S.units;
  if(S.sales.soldDevices&&ready('sales'))for(const u of S.sales.soldDevices.values()){
    if(!App.idx(S.units).has(u.id))yield u;
  }
};
/* откуда пришёл: документ прихода с поставщиком или trade-in из продажи */
App.unitOrigin=function(u){const ref=u.originRef||u.lastRef||"";const d=docByNum(ref);
  if(d)return {kind:d.type==="in"?"supplier":"doc",ref,doc:d,supplierId:d.supplierId||"",at:d.postedAt||d.createdAt};
  const s=saleByNum(ref);if(s&&s.tradeIn)return {kind:"tradein",ref,sale:s,customerId:s.customerId,at:s.createdAt,amount:num(s.tradeIn.amount)};
  return {kind:"other",ref,at:u.createdAt}};
App.unitPrepSum=id=>S.unitcosts.filter(c=>c.unitId===id).reduce((a,c)=>a+num(c.amount),0);
/* поставщик товара: у экземпляра — из прихода, у обычного товара — из последнего прихода этого товара */
App.supplierOf=function(productId,unitId){if(unitId){const u=App.byId("units",unitId);if(u){const o=App.unitOrigin(u);if(o.supplierId)return o.supplierId}}
  const ds=S.docs.filter(d=>d.type==="in"&&d.status==="posted"&&d.supplierId&&d.lines.some(l=>l.productId===productId)).sort((a,b)=>String(b.postedAt||b.createdAt).localeCompare(a.postedAt||a.createdAt));
  return ds[0]?ds[0].supplierId:""};
const normalizedCode=x=>String(x||'').trim().toUpperCase();
App.repairPassport=r=>{
  if(!localPoint(r.pointId)||!App.can('repair')||!ready('units'))return '';
  let u=r.unitId?App.passportUnit(r.unitId):null;
  if(!r.unitId&&r.imei){
    const code=normalizedCode(r.imei);
    if(!code)return '';
    for(const device of App.passportUnits())if([device.imei,device.imei2,device.serialNo].some(v=>normalizedCode(v)===code)){
      if(u)return '';
      u=device;
    }
  }
  if(!App.canViewUnit(u))return '';
  return `<button type="button" class="linkbtn device-link" data-act="unitHist" data-id="${esc(u.id)}">Паспорт устройства</button>`;
};
function deviceMatches(u){
  const codes=new Set([u.imei,u.imei2,u.serialNo].map(normalizedCode).filter(Boolean));
  // Bare text is useful on older documents only if it identifies one unit.
  for(const other of App.passportUnits())if(other.id!==u.id){
    for(const v of [other.imei,other.imei2,other.serialNo])if(v)codes.delete(normalizedCode(v));
  }
  const code=v=>codes.has(normalizedCode(v));
  function line(l){
    if(l.unitLog?.length)return l.unitLog.some(x=>x.id===u.id);
    if(l.unitIds?.length)return l.unitIds.includes(u.id);
    return l.productId===u.productId&&(l.foundCodes?.some(code)||l.newUnits?.some(x=>[x.imei,x.imei2,x.serial_no,x.serialNo].some(code)));
  }
  return {code,line};
}
function deviceHistory(u){
  const events=[],match=deviceMatches(u),cost=App.can('cost'),manager=App.can('allPoints');
  const add=(at,title,detail,amount,act,id)=>events.push({at,title,detail,amount,act,id});
  let origin=false,sold=null;
  // Service staff may check warranty for a local device, without opening
  // a customer's receipt, viewing prices or seeing another location's sales.
  if(!App.can('sale')&&App.can('repair'))sold=App.unitSaleItem(u);
  if(ready('docs')&&App.can('stock'))for(const d of S.docs){
    if(d.status==='draft'||(!manager&&![d.whFrom,d.whTo].filter(Boolean).every(localWarehouse)))continue;
    const source=d.type==='in'&&u.originRef&&d.num===u.originRef;
    if(!source&&!d.lines.some(match.line))continue;
    const supplier=d.type==='in'&&ready('suppliers')?App.byId('suppliers',d.supplierId)?.name:'';
    const path=[d.whFrom,d.whTo].filter(Boolean).map(id=>App.whName(id)).join(' → ');
    add(d.postedAt||d.createdAt,`${App.DOCT[d.type]?.one||'Документ'} ${d.num}`,
      [d.status==='cancelled'?'Отменён':'',supplier,path].filter(Boolean).join(' · '),null,'openDoc',d.id);
    if(d.type==='in'&&d.status==='posted')origin=true;
  }
  if(manager&&ready('deals'))for(const d of App.grpOf(S.deals,'unitId',u.id)){
    origin=true;add(d.createdAt,`${d.kind==='commission'?'Комиссия':'Выкуп'} ${d.num}`,'',App.kopeks(d.amount),'dealOpen',d.id);
  }
  if(ready('sales')&&App.can('sale'))for(const s of S.sales){
    if(!localPoint(s.pointId))continue;
    if(s.tradeIn&&(u.originRef?s.num===u.originRef:match.code(s.tradeIn.imei))){
      origin=true;add(s.createdAt,`Trade-in · ${s.num}`,s.tradeIn.device,cost?App.kopeks(s.tradeIn.amount):null,'openSale',s.id);
    }
    if(!s.items?.some(i=>matchesUnit(u,i)))continue;
    for(const {item:i,cents} of App.receiptLines(s)){
      if(!matchesUnit(u,i))continue;
      if(ready('returns')&&currentLine(u,s,i))sold={s,i,cents};
      add(s.createdAt,`Продажа ${s.num}`,[App.pointName(s.pointId),s.by&&App.nameOf(s.by)].filter(Boolean).join(' · '),cents,ready('returns')?'openSale':null,s.id);
      if(ready('returns'))for(const r of App.grpOf(S.returns,'saleId',s.id)){
        const part=App.receiptLines(s,r).find(x=>x.item.line===i.line);
        if(part)add(r.createdAt,`Возврат ${r.num}`,[r.defect?'Брак':'',r.reason].filter(Boolean).join(' · '),part.cents,'openSale',s.id);
      }
    }
  }
  if(!origin&&u.createdAt&&manager)add(u.createdAt,'Экземпляр добавлен');
  if(ready('preorders')&&App.can('sale'))for(const o of App.grpOf(S.preorders,'unitId',u.id)){
    if(!localPoint(o.pointId))continue;
    add(o.arrivedAt||o.createdAt,`Предзаказ ${o.num}`,({arrived:'В резерве',done:'Выдан',cancelled:'Отменён',waiting:'Ожидается'})[o.status],null,'pzOpen',o.id);
  }
  if(ready('repairs')&&App.can('repair'))for(const r of S.repairs){
    if(!localPoint(r.pointId)||!(r.unitId?r.unitId===u.id:match.code(r.imei)))continue;
    const limit=App.repWarrantyEnd(r);
    add(r.createdAt,`Ремонт ${r.num}`,[App.RS[r.status]?.label,r.problem,limit&&`Гарантия на работы до ${App.dt(limit)}`].filter(Boolean).join(' · '),
      r.status==='done'&&r.finalPrice!=null&&r.finalPriceKnown!==false?App.kopeks(r.finalPrice):null,'openRepair',r.id);
  }
  const preparation=cost&&ready('unitcosts')?App.grpOf(S.unitcosts,'unitId',u.id).filter(c=>manager||localWarehouse(c.whId)):null;
  if(preparation)for(const c of preparation)add(c.at,'Подготовка',`${c.name}${c.qty>1?' × '+c.qty:''}`,App.kopeks(c.amount));
  events.sort((a,b)=>App.ts(b.at)-App.ts(a.at));
  return {events,sold,preparation};
}
App.deviceStatus=u=>{
  if(App.localPos?.held(u.id))return ['Чек ожидает отправки','warn'];
  if(u.status==='in_stock'&&App.reserveWh(u.whId))return ['В резерве','info'];
  return App.UNIT_ST[u.status]||['Статус не определён','mute'];
};
function deviceEvent(e){
  const tag=e.act?'button':'div',attrs=e.act?`type="button" data-act="${e.act}" data-id="${esc(e.id)}"`:'';
  return `<li><${tag} ${attrs}><span><time>${App.dt(e.at)}</time><b>${esc(e.title)}</b>${e.detail?`<small>${esc(e.detail)}</small>`:''}</span>
    ${e.amount!=null?`<strong>${money(e.amount/100)}</strong>`:''}${e.act?'<span aria-hidden="true">›</span>':''}</${tag}></li>`;
}
function devicePassport(u){
  const p=App.byId('products',u.productId)||{}, {events,sold,preparation}=deviceHistory(u);
  const [state,tone]=App.deviceStatus(u),cost=App.can('cost'),id=esc(u.id);
  const fields=[['IMEI',u.imei],['IMEI 2',u.imei2],['S/N',u.serialNo],['Артикул',u.partNo]].filter(([,v])=>v);
  const specs=[p.memory,p.color,u.condition||p.condition,u.batteryHealth!=null&&u.batteryHealth!==''?`АКБ ${u.batteryHealth}%`:''].filter(Boolean);
  const warranty=sold&&App.deviceWarranty(sold.s,sold.i);
  const facts=[],fact=(k,v,cls='')=>facts.push(`<div><dt>${esc(k)}</dt><dd class="${cls}">${esc(v)}</dd></div>`);
  if(sold&&App.can('sale'))fact('Продано за',money(sold.cents/100));
  else if(u.status==='in_stock'&&App.saleWh(u.whId)&&!App.localPos?.held(u.id)&&ready('products')&&(u.price!=null&&u.price!==''||p.price!=null))fact('Цена',money(App.unitPrice(u,p)));
  if(cost){
    const basis=sold?sold.i:u,known=basis.costKnown===true;
    const cents=App.kopeks(basis.cost),prep=preparation?.reduce((a,c)=>a+App.kopeks(c.amount),0);
    if(sold&&known)fact('Валовая прибыль',money((sold.cents-cents)/100),sold.cents<cents?'badc':'okc');
    fact('Себестоимость',known?money(cents/100):'Нет данных');
    if(App.can('allPoints')&&known&&prep>0&&prep<=cents&&S.unitcosts.length<50000&&(!sold||preparation.every(c=>App.ts(c.at)<=App.ts(sold.s.createdAt)))){
      fact('Из неё подготовка',money(prep/100));
    }
  }
  const incomplete=[...(App.can('sale')?['sales','returns','preorders']:[]),...(App.can('repair')?['repairs']:[]),
    ...(App.can('stock')?['docs','suppliers']:[]),...(cost?['unitcosts']:[]),...(App.can('allPoints')?['deals']:[])].some(k=>!ready(k)||S[k].length>=50000);
  return App.head('Паспорт устройства')+`<section class="device-passport">
    <header><h3>${esc(p.name||'Устройство')}</h3><span class="pill ${tone}">${esc(state)}</span></header>
    ${specs.length?`<p>${esc(specs.join(' · '))}</p>`:''}
    <dl class="device-codes">${fields.map(([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}${u.whId?`<dt>Склад</dt><dd>${esc(App.whName(u.whId))}</dd>`:''}</dl>
    ${warranty?`<div class="device-cover"><b>${App.dayIndex(warranty.end)<App.dayIndex(new Date())?'Гарантия истекла':'Гарантия до'} ${App.dt(warranty.end)}</b>
      <span>${warranty.months} мес. ${warranty.byDefault?'по шаблону':'по чеку'}${App.can('sale')?' · '+esc(sold.s.num):''}</span></div>`:''}
    ${!sold&&u.status==='sold'&&App.can('sale')?'<p>Срок гарантии не подтверждён. Проверьте чек и возвраты.</p>':''}
    ${facts.length?`<dl class="device-facts">${facts.join('')}</dl>`:''}
    <h3>История устройства</h3>${incomplete?'<p>Показаны только доступные записи. Часть истории не загружена.</p>':''}
    ${events.length?`<ol class="device-events">${events.map(deviceEvent).join('')}</ol>`:'<p>Нет доступных документов по этому экземпляру.</p>'}
  </section><div class="acts">
    ${u.receiptOnly?'<button class="btn" data-act="close">Закрыть</button>':`<button class="btn" data-act="openUnit" data-id="${id}">Карточка экземпляра</button>`}
    ${sold&&App.can('sale')?`<button class="btn pri" data-act="openSale" data-id="${esc(sold.s.id)}">Чек ${esc(sold.s.num)}</button>`:''}
    ${u.status==='in_stock'&&App.saleWh(u.whId)&&!App.localPos?.held(u.id)&&(App.can('stock')||App.can('repairWork'))?`<button class="btn pri" data-act="unitPrep" data-id="${id}">Подготовка к продаже</button>`:''}</div>`;
}
ACT.unitHist=id=>{
  const u=App.passportUnit(id);
  if(!App.canViewUnit(u))return App.toast('Экземпляр недоступен');
  App.openModal(devicePassport(u),{refresh:()=>{
    const latest=App.passportUnit(id);
    if(!App.canViewUnit(latest))return App.closeModal();
    App.redrawModal(devicePassport(latest));
  }});
};

/* подготовка б/у к продаже: запчасти со склада + работа → в себестоимость экземпляра */
let PR=null;
ACT.unitPrep=id=>{const u=App.byId("units",id);if(!u)return;const pointId=App.byId("warehouses",u.whId)?.pointId;
  PR={id,parts:[],wh:App.serviceWh(App.byId("points",pointId)||null)};drawPrep()};
function drawPrep(){const u=App.byId("units",PR.id),cost=App.can("cost");const ps=PR.parts.reduce((a,x)=>a+num((App.byId("products",x.productId)||{}).cost)*x.qty,0);
  const html=App.head("Подготовка к продаже · "+esc(App.unitCode(u)))+`
    <p class="muted">Запчасти спишутся со склада, их закупочная стоимость и стоимость работы добавятся к себестоимости этого экземпляра. Прибыль с продажи будет считаться честно.</p>
    <div class="form">${App.fld("ppWh","Склад запчастей",App.inp("ppWh",PR.wh?App.whName(PR.wh):"Не настроен","text","","readonly"))}</div>
    <div class="fld addrow"><input id="ppQ" ${PR.wh?"":"disabled"} type="search" placeholder="Запчасть со склада" autocomplete="off" aria-label="Запчасть"><div id="ppBox" class="pick" hidden></div></div>
    <div class="rpl">${PR.parts.map((x,i)=>{const p=App.byId("products",x.productId)||{};return `<div class="rpr"><span>${esc(p.name)}<small>${x.qty} шт${cost?" · "+money(num(p.cost)*x.qty):""}</small></span><b></b><button class="btn sm ghost" data-act="ppDel" data-id="${i}" aria-label="Убрать">${App.ico("x","sm")}</button></div>`}).join("")||'<div class="muted">Запчастей нет</div>'}</div>
    <div class="form">${App.fld("ppLabor","Стоимость работы (своя), ₽",App.inp("ppLabor","","number","0"))}${App.fld("ppNote","Что сделано",App.inp("ppNote","","text","Замена АКБ, полировка"))}</div>
    ${cost?`<div class="total"><span>Себестоимость станет</span><b id="ppTot">${money(num(u.cost)+ps)}</b></div>`:""}
    <div class="acts"><button class="btn" data-act="unitHist" data-id="${esc(PR.id)}">Назад</button><button class="btn pri" data-act="unitPrepOk">Списать и добавить к себестоимости</button></div>`;
  if($("#ppQ"))App.redrawModal(html);else App.openModal(html,{wide:true});
  App.productPicker("ppQ","ppBox",{wh:()=>PR.wh,partsOnly:true,inStock:true,showCost:cost,onPick:p=>{if(p.trackSerial)return App.toast("Товар с IMEI нельзя списать как запчасть");const ex=PR.parts.find(x=>x.productId===p.id);if(ex)ex.qty++;else PR.parts.push({productId:p.id,qty:1});drawPrep()}});

  const l=$("#ppLabor");if(l&&cost)l.addEventListener("input",()=>{$("#ppTot").textContent=money(num(u.cost)+ps+num(l.value))})}
ACT.ppDel=i=>{PR.parts.splice(+i,1);drawPrep()};
ACT.unitPrepOk=(_,btn)=>run(btn,async()=>{const lab=num(App.val("ppLabor"));if(!PR.parts.length&&!lab)throw new Error("Добавьте запчасти или стоимость работы");
  const tot=await App.api.rpc("unit_prep",{p_unit:PR.id,p_parts:PR.parts.map(x=>({product_id:x.productId,warehouse_id:PR.wh,qty:x.qty})),p_labor:lab,p_note:App.val("ppNote")||null},["units","unit_costs","stock","stock_movements"]);
  await App.reload(["units","unitcosts","products","movements"]);App.toast("Добавлено к себестоимости: "+money(tot));ACT.unitHist(PR.id)});

/* =================== ЛИСТ ОЖИДАНИЯ И УПУЩЕННЫЙ СПРОС =================== */
const WST={open:["Ждёт товар","warn"],ready:["Пришло — позвонить","ok"],done:["Купил / закрыто","mute"],cancelled:["Отменено","mute"]};
const wPill=s=>`<span class="pill ${(WST[s]||[])[1]||""}">${(WST[s]||[s])[0]}</span>`;
const addDaysIso=n=>{const d=new Date();d.setDate(d.getDate()+n);return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
const extractUrls=s=>String(s||"").match(/https?:\/\/[^\s<>"']+/g)||[];
const cleanText=s=>String(s||"").replace(/\bRUB\b/g,"₽");

let WP=null;
ACT.waitNew=(arg)=>{
  const pre=(arg&&typeof arg==="object"&&!arg.nodeType)?arg:{};
  const c=(typeof arg==="string"&&arg)?App.cust(arg):(pre.customerId?App.cust(pre.customerId):null);
  const initProd=pre.productId?App.byId("products",pre.productId):null;
  WP={productId:initProd?initProd.id:""};
  App.openModal(App.head("Лист ожидания · клиент ждёт товар")+`<div class="form">
    ${App.fld("wPhone","Телефон клиента",App.inp("wPhone",c?c.phone:"","tel","+7 900 000-00-00"))}
    ${App.fld("wName","Имя клиента",App.inp("wName",c?c.name:"","text","Алексей"))}
    <div class="fld full"><label for="wQ">Привязать к товару из каталога (авто-уведомление при приходе)</label><input id="wQ" type="search" placeholder="Найти товар в базе" autocomplete="off"><div id="wBox" class="pick" hidden></div><small id="wPicked" class="muted">${initProd?"Выбран: "+esc(initProd.name):""}</small></div>
    ${App.fld("wReq","Что ждёт клиент",App.inp("wReq",pre.request||(initProd?initProd.name:""),"text","iPhone 17 Pro 256 ГБ"),"full")}
    ${App.fld("wQty","Количество, шт.",App.inp("wQty",1,"number"))}
    ${App.fld("wMax","Бюджет до, ₽",App.inp("wMax","","number","Необязательно"))}
    ${App.fld("wNote","Комментарий",App.inp("wNote","","text","Позвонить после 18:00"),"full")}</div>
    <p class="muted">Как только привязанный товар поступит на склад, заявка загорится статусом «Пришло — позвонить», а в задачах создастся напоминание.</p>
    <div class="acts"><button type="button" class="btn" data-act="close">Отмена</button><button type="button" class="btn pri" data-act="waitSave">Записать в ожидание</button></div>`);
  $("#wReq").addEventListener("input",()=>{WP.productId="";$("#wPicked").textContent="Без привязки к товару"});
  App.productPicker("wQ","wBox",{onPick:p=>{WP.productId=p.id;$("#wPicked").textContent="Выбран: "+p.name;$("#wReq").value=p.name}});
};
ACT.waitFromLost=key=>{
  const p=App.byId("products",key);
  ACT.waitNew(p?{productId:p.id,request:p.name}:{request:key});
};
ACT.waitSave=(_,btn)=>run(btn,async()=>{
  const V=App.val;
  if(!App.validPhone(V("wPhone")))throw new Error("Укажите телефон клиента");
  if(!V("wReq").trim())throw new Error("Опишите, что ждёт клиент");
  const cid=await App.api.customer(V("wPhone"),V("wName"),"Магазин");
  await App.api.insert("waitlist",{customer_id:cid,product_id:WP.productId||null,request:V("wReq").trim(),qty:Math.max(1,num(V("wQty"))),max_price:V("wMax")?num(V("wMax")):null,point_id:(App.point()||{}).id||null,note:V("wNote")||null});
  await App.reload(["waitlist","customers"]);App.closeModal();App.toast("Записано в лист ожидания");
});
ACT.waitOpen=id=>{
  const w=S.waitlist.find(x=>x.id===id);if(!w)return;
  const c=App.cust(w.customerId)||{},p=w.productId?App.byId("products",w.productId):null,tel=App.phoneKey(c.phone);
  const inStock=App.freeQty(p);
  const txt=`Здравствуйте${c.name?", "+c.name:""}! ${App.settings().shopName||"iCase"}: поступил товар, который вы ждали — ${w.request}${p&&num(p.price)?" · "+money(p.price):""}. Отложим для вас?`;
  App.openModal(App.head("Ожидание · "+esc(w.request),wPill(w.status))+`<div class="kv">
    <div><span>Клиент</span><b>${w.customerId?`<a href="#" data-act="openClient" data-id="${esc(w.customerId)}">${esc(c.name||"Клиент")}</a>`:esc(c.name||"—")}${c.phone?" · "+esc(App.fmtPhone?App.fmtPhone(c.phone):c.phone):""}</b></div>
    <div><span>Записан</span><b>${App.dtt(w.createdAt)}${w.by?" · "+esc(App.nameOf(w.by)):""}</b></div>
    ${p?`<div><span>Товар в базе</span><b><a href="#" data-act="openProduct" data-id="${esc(p.id)}">${esc(p.name)}</a> · <span class="${inStock>0?"okc":"muted"}">в наличии ${inStock} шт.</span>${num(p.price)?" · "+money(p.price):""}</b></div>`:""}
    <div><span>Количество</span><b>${w.qty} шт.</b></div>
    ${w.maxPrice?`<div><span>Бюджет клиента</span><b>до ${money(w.maxPrice)}</b></div>`:""}
    ${w.note?`<div><span>Комментарий</span><b>${esc(w.note)}</b></div>`:""}</div>
    <div class="acts">
      ${tel?`<a class="btn" href="tel:+7${tel}">Позвонить</a><a class="btn" href="https://wa.me/7${tel}?text=${encodeURIComponent(txt)}" target="_blank" rel="noopener">WhatsApp</a><a class="btn" href="https://t.me/+7${tel}" target="_blank" rel="noopener">Telegram</a>`:""}
      ${["open","ready"].includes(w.status)?`<button type="button" class="btn danger" data-act="waitSt" data-id="${w.id}|cancelled">Отменить</button><button type="button" class="btn pri" data-act="waitSt" data-id="${w.id}|done">Клиент купил / закрыть</button>`:""}
    </div>`);
};
ACT.waitSt=(arg,btn)=>run(btn,async()=>{
  const [id,st]=arg.split("|");
  await App.api.update("waitlist",id,{status:st,closed_at:new Date().toISOString()});
  const t=S.tasks.find(x=>x.autoKey==="wl-"+id&&x.status==="open");
  if(t)await App.api.update("tasks",t.id,{status:"done",done_at:new Date().toISOString(),done_by:App.me.id});
  await App.reload(["waitlist","tasks"]);App.closeModal();App.toast(st==="done"?"Заявка закрыта":"Заявка отменена");
});

let LP=null;
ACT.lostToWait=()=>{
  const request=App.val("lReq")||App.val("lQ"),qty=App.val("lQty");
  ACT.waitNew({request,productId:LP.productId});
  if(qty)$("#wQty").value=qty;
};
ACT.lostNew=()=>{
  LP={productId:""};
  App.openModal(App.head("Спрашивали, но не купили")+`<div class="form">
    <div class="fld full"><label for="lQ">Товар из каталога (если уже заведён)</label><input id="lQ" type="search" placeholder="Найти товар" autocomplete="off"><div id="lBox" class="pick" hidden></div></div>
    ${App.fld("lReq","Что спрашивал клиент",App.inp("lReq","","text","AirPods Pro 3 / чехол S25"),"full")}
    ${App.fld("lQty","Количество, шт.",App.inp("lQty",1,"number"))}
    ${App.fld("lWhy","Причина отказа",App.sel("lWhy",["нет в наличии","нет нужного цвета/памяти","дорого","нет такой модели в ассортименте","другое"]))}</div>
    <p class="muted">Запрос попадёт в сводку спроса и подскажет, что докупить у поставщиков. Если клиент готов подождать поставку — запишите его в лист ожидания.</p>
    <div class="acts"><button type="button" class="btn" data-act="lostToWait">В лист ожидания</button><button type="button" class="btn pri" data-act="lostSave">Записать спрос</button></div>`);
  $("#lReq").addEventListener("input",()=>{LP.productId=""});
  App.productPicker("lQ","lBox",{onPick:p=>{LP.productId=p.id;$("#lReq").value=p.name}});
};
ACT.lostSave=(_,btn)=>run(btn,async()=>{
  const V=App.val;if(!V("lReq").trim())throw new Error("Опишите, что спрашивали");
  await App.api.insert("lost_demand",{request:V("lReq").trim(),product_id:LP.productId||null,qty:Math.max(1,num(V("lQty"))),reason:V("lWhy"),point_id:(App.point()||{}).id||null});
  await App.reload(["lostdemand"]);App.closeModal();App.toast("Запрос учтён");
});

/* =================== ИНТЕРАКТИВНАЯ ТАСК-ДОСКА С DRAG & DROP И ПЕРЕХОДОМ В РАЗДЕЛЫ (v56) =================== */
TITLES.tasks="Задачи";
Object.assign(App.ui,{
  tkTab:"tasks",
  tkWho:"all",
  tkBucket:"open",
  tkCat:"all",
  tkMode:matchMedia("(max-width:760px)").matches?"list":"board",
  tkColAdd:"",         // ключ колонки, где открыто быстрое создание карточки
  tkQ:"",
  wlSt:"active",
  wlQ:"",
  lostQ:"",
  lostWhy:""
});
App.NAV.splice(App.NAV.findIndex(n=>n[0]==="clients")+1,0,["tasks","Задачи",'<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',null]);

const myTasks=()=>S.tasks.filter(t=>t.status==="open"&&(!t.assignee||t.assignee===App.me.id||App.can("allPoints")));
App.tasksDue=()=>myTasks().filter(t=>!t.dueDate||t.dueDate<=today()).length;

/* автозадачи: формируются из данных, повторно не создаются (auto_key уникален даже для скрытых/выполненных) */
let autoAt=0;
App.autoTasks=async function(force){
  if(!App.me.role||(!force&&Date.now()-autoAt<10*60e3))return 0;
  autoAt=Date.now();
  const rows=[],t0=today();
  const add=(key,title,o={})=>{if(!S.tasks.some(x=>x.autoKey===key))rows.push({auto_key:key,title,due_date:o.due||t0,note:o.note||null,customer_id:o.c||null,ref_type:o.rt||null,ref_id:o.ri||null,point_id:o.pt||null,assignee:o.who||null})};
  S.repairs.forEach(r=>{
    const c=App.cust(r.customerId)||{};
    if(r.status==="ready"&&r.readyAt&&App.days(r.readyAt)>=3)add("rep-wait-"+r.id,`Напомнить забрать ремонт ${r.num} (${r.device})`,{c:r.customerId,rt:"repair",ri:r.id,pt:r.pointId,note:"Готов с "+App.dt(r.readyAt)+(c.phone?" · "+c.phone:"")});
    if(App.isLate(r))add("rep-late-"+r.id,`Просрочен ремонт ${r.num}: предупредить клиента о сроке`,{c:r.customerId,rt:"repair",ri:r.id,pt:r.pointId,who:r.masterId||null});
    if(r.status==="approve"&&App.days(r.updatedAt||r.createdAt)>=1)add("rep-appr-"+r.id,`Согласовать цену ремонта ${r.num}`,{c:r.customerId,rt:"repair",ri:r.id,pt:r.pointId});
  });
  S.waitlist.filter(w=>w.status==="ready").forEach(w=>add("wl-"+w.id,`Пришло для клиента: ${w.request} — позвонить`,{c:w.customerId,rt:"waitlist",ri:w.id,pt:w.pointId}));
  if(App.can("finance")){
    S.debts.filter(d=>d.status==="open"&&d.dueDate&&d.dueDate<t0).forEach(d=>add("debt-"+d.id,d.direction==="in"?`Напомнить о долге: ${d.counterparty} (${money(App.debtLeft(d))})`:`Оплатить долг: ${d.counterparty} (${money(App.debtLeft(d))})`,{rt:"debt",ri:d.id,c:d.customerId||null}));
    if(App.finCfg)App.finCfg().psn.patents.forEach((p,i)=>{if(p.to&&new Date(p.to)-Date.now()<30*DAY&&new Date(p.to)>Date.now()-DAY)add(`psn-${i}-${p.to}`,`Продлить патент ПСН${p.pointId?" · "+((App.byId("points",p.pointId)||{}).name||""):""} (до ${App.dt(p.to)})`,{rt:"psn"})});
  }
  if(App.can("stock"))S.porders.filter(o=>["sent","partial"].includes(o.status)&&o.expectedDate&&o.expectedDate<t0).forEach(o=>add("po-"+o.id,`Поставка по заказу ${o.num} опаздывает — связаться с поставщиком`,{rt:"po",ri:o.id}));
  const now=Date.now();
  S.sales.forEach(s=>{
    if(!s.customerId)return;
    const age=(now-new Date(s.createdAt))/DAY;
    if(age>=540&&age<570&&(s.items||[]).some(i=>i.serial&&App.isPhone(i.productId)))add("rs-bat-"+s.id,`Предложить замену АКБ или trade-in: телефон куплен ${App.dt(s.createdAt)}`,{c:s.customerId,rt:"sale",ri:s.id,pt:s.pointId});
    if(age>=365&&age<380&&(s.items||[]).some(i=>/стекл/i.test(i.name)))add("rs-glass-"+s.id,`Предложить новое защитное стекло (куплено ${App.dt(s.createdAt)})`,{c:s.customerId,rt:"sale",ri:s.id,pt:s.pointId});
  });
  const md=t0.slice(5),y=t0.slice(0,4);
  S.customers.filter(c=>c.birthday&&!c.mergedInto&&c.birthday.slice(5)===md).forEach(c=>add(`bd-${c.id}-${y}`,`День рождения: поздравить ${c.name}${num(c.discount)?"":", предложить скидку"}`,{c:c.id,rt:"customer",ri:c.id}));
  if(rows.length){
    try{await App.api.tasksAuto(rows);await App.reload(["tasks"])}catch(e){console.warn(e)}
  }
  return rows.length;
};
const autoWhenLoaded=()=>{if(!App.posStartup)App.autoTasks()};

/* Справочник всех разделов CRM для прямой привязки задач и мгновенного перехода («проваливания») */
const CRM_SECTIONS=[
  ["","Без привязки к разделу","manual","Своя задача","mute"],
  ["repairs","Ремонт и сервис","repair","Ремонт","info"],
  ["pos","Касса и смена","crm","Касса","ok"],
  ["sales","Продажи и чеки","crm","Продажи","ok"],
  ["orders","Заказы с сайта","orders","Сайт","info"],
  ["preorders","Предзаказы","orders","Предзаказ","info"],
  ["stock","Каталог товаров","stock","Товары","mute"],
  ["docs","Склад и перемещения","stock","Склад","info"],
  ["receive","Приёмка · Выкуп · Комиссия","deal","Приёмка","warn"],
  ["suppliers","Поставщики и прайсы","finance","Поставщики","warn"],
  ["market","Цены конкурентов","stock","Конкуренты","info"],
  ["pricing","Анализ цен","stock","Анализ цен","info"],
  ["finance","Финансы и долги","finance","Финансы","bad"],
  ["clients","Клиенты","crm","Клиенты","ok"],
  ["waitlist","Лист ожидания","waitlist","Ожидание","ok"],
  ["print","Печать и шаблоны","manual","Печать","mute"],
  ["settings","Настройки","manual","Настройки","mute"]
];
const SEC_MAP=Object.fromEntries(CRM_SECTIONS.filter(x=>x[0]).map(([k,full,cat,short,cls])=>[k,{key:k,full,cat,short,cls}]));

/* Колонки доски «По разделам CRM» */
const SEC_BOARD_COLS=[
  ["repairs","Ремонт","info","repairs"],
  ["orders","Заказы и предзаказы","info","orders"],
  ["stock","Товары · Склад · Цены","mute","stock"],
  ["receive","Приёмка · Выкуп · Поставки","warn","receive"],
  ["finance","Касса · Финансы · Долги","bad","finance"],
  ["clients","Клиенты и общие задачи","ok","clients"]
];

const TASK_CATS=[
  ["all","Все"],
  ["manual","Свои"],
  ["repair","Ремонт"],
  ["waitlist","Ожидание"],
  ["deal","Выкуп / Комиссия"],
  ["orders","Заказы / Предзаказ"],
  ["stock","Товары / Склад / Цены"],
  ["finance","Финансы / Поставки"],
  ["crm","Касса / Клиенты"]
];

/* Умное автоопределение раздела CRM по тексту ручной задачи, если раздел не задан явно */
function inferSectionKey(t){
  const txt=String((t.title||"")+" "+(t.note||"")).toLowerCase();
  if(/ремонт|диспле|экран|аккумулятор|диагност|мастер|квитанц|сервис/.test(txt))return "repairs";
  if(/выкуп|комисси|комитент/.test(txt))return "receive";
  if(/предзаказ/.test(txt))return "preorders";
  if(/сайт|интернет[\s-]*заказ|заявк/.test(txt))return "orders";
  if(/конкурент|айфори|iphoriya/.test(txt))return "market";
  if(/анализ\s+цен|переоцен|наценк/.test(txt))return "pricing";
  if(/поставщик|прайс|оптов|поставк|дозаказ/.test(txt))return "suppliers";
  if(/перемещ|инвентаризац|списан|накладн/.test(txt))return "docs";
  if(/приемк|приёмк|оприход/.test(txt))return "receive";
  if(/касс[ауеы]|смен[ауеы]|терминал|эквайр|инкассац/.test(txt))return "pos";
  if(/долг|аренд|патент|налог|зарплат|выписк/.test(txt))return "finance";
  if(/ценник|шаблон|бланк|печат/.test(txt))return "print";
  if(/ожидан/.test(txt))return "waitlist";
  if(/витрин|товар|остат|стекл|стёкл|чехл|чехол|кабел|пленк/.test(txt))return "stock";
  if(t.customerId)return "clients";
  return "";
}

function canVisitView(v){
  if(v==="waitlist")return true;
  if(!App.VIEWS||!App.VIEWS[v])return false;
  return App.workspaceFor?!!App.workspaceFor(v):App.navAllowed(v);
}

/* Полное описание источника задачи, связанного объекта с живым статусом и точки «проваливания» */
function taskSourceMeta(t){
  const rt=String(t.refType||"");
  if(rt==="repair"){
    const r=t.refId?App.byId("repairs",t.refId):null;
    const stLbl=r&&App.RS&&App.RS[r.status]?App.RS[r.status].label:"";
    const dueSum=r&&App.repDue?App.repDue(r):0;
    const liveInfo=r?[r.device,stLbl,dueSum>0?"к доплате "+money(dueSum):""].filter(Boolean).join(" · "):"";
    return {
      cat:"repair",secCol:"repairs",section:"repairs",badge:"Ремонт",cls:"info",
      hasRef:!!r,liveInfo,
      drillLbl:r?`Ремонт ${r.num} →`:"В «Ремонт» →",
      secOnlyLbl:"Раздел «Ремонт»"
    };
  }
  if(rt==="waitlist"){
    const w=t.refId?S.waitlist.find(x=>x.id===t.refId):null;
    const p=w&&w.productId?App.byId("products",w.productId):null;
    const qty=App.freeQty(p);
    const liveInfo=w?[w.request,p?(qty>0?`на складе ${qty} шт.`:"0 шт."):""].filter(Boolean).join(" · "):"";
    return {
      cat:"waitlist",secCol:"orders",section:"waitlist",badge:"Ожидание",cls:"ok",
      hasRef:!!w,liveInfo,
      drillLbl:"К ожиданию →",
      secOnlyLbl:"Лист ожидания"
    };
  }
  if(rt==="deal"){
    const d=t.refId?S.deals.find(x=>x.id===t.refId):null;
    const liveInfo=d?`${d.kind==="buyout"?"Выкуп":"Комиссия"} · ${d.device||""} · ${money(d.amount)}`:"";
    return {
      cat:"deal",secCol:"receive",section:"receive",badge:"Выкуп / Комиссия",cls:"warn",
      hasRef:!!d,liveInfo,
      drillLbl:d?`Сделка ${d.num} →`:"В «Выкуп» →",
      secOnlyLbl:"Раздел «Приёмка»"
    };
  }
  if(rt==="preorder"){
    const pz=t.refId?App.byId("preorders",t.refId):null;
    const pr=pz&&pz.productId?App.byId("products",pz.productId):null;
    return {
      cat:"orders",secCol:"orders",section:"preorders",badge:"Предзаказ",cls:"info",
      hasRef:!!pz,liveInfo:pz?[pr?.name,money(pz.price)].filter(Boolean).join(" · "):"",
      drillLbl:pz?`Предзаказ ${pz.num} →`:"В «Предзаказы» →",
      secOnlyLbl:"Раздел «Предзаказы»"
    };
  }
  if(rt==="site_order"){
    const so=t.refId?App.byId("siteorders",t.refId):null;
    return {
      cat:"orders",secCol:"orders",section:"orders",badge:"Заказ сайта",cls:"info",
      hasRef:!!so,liveInfo:so?[so.name,money(so.total)].filter(Boolean).join(" · "):"",
      drillLbl:so?`Заказ ${so.num} →`:"В «Заказы» →",
      secOnlyLbl:"Раздел «Заказы»"
    };
  }
  if(rt==="site_inquiry"){
    const si=t.refId?App.byId("siteinquiries",t.refId):null;
    return {
      cat:"orders",secCol:"orders",section:"orders",badge:"Заявка сайта",cls:"info",
      hasRef:!!si,liveInfo:si?(si.title||si.name||""):"",
      drillLbl:si?`Заявка ${si.num} →`:"В «Заказы» →",
      secOnlyLbl:"Раздел «Заказы»"
    };
  }
  if(rt==="debt"){
    const db=t.refId?S.debts.find(x=>x.id===t.refId):null;
    const left=db&&App.debtLeft?App.debtLeft(db):(db?num(db.amount):0);
    return {
      cat:"finance",secCol:"finance",section:"finance",badge:"Долги",cls:"bad",
      hasRef:!!db,liveInfo:db?`${db.counterparty} · остаток ${money(left)}`:"",
      drillLbl:db?`Долг ${db.num} →`:"В «Долги» →",
      secOnlyLbl:"Финансы → Долги"
    };
  }
  if(rt==="po"){
    const po=t.refId?S.porders.find(x=>x.id===t.refId):null;
    return {
      cat:"finance",secCol:"receive",section:"suppliers",badge:"Поставка",cls:"warn",
      hasRef:!!po,liveInfo:po?`${(App.byId("suppliers",po.supplierId)||{}).name||"Поставщик"}`:"",
      drillLbl:po?`Поставка ${po.num} →`:"В «Поставки» →",
      secOnlyLbl:"Поставщики → Заказы"
    };
  }
  if(rt==="psn"){
    return {
      cat:"finance",secCol:"finance",section:"finance",badge:"Патент ПСН",cls:"warn",
      hasRef:false,liveInfo:"",
      drillLbl:"В «Финансы» →",
      secOnlyLbl:"Раздел «Финансы»"
    };
  }
  if(rt==="sale"){
    const sl=t.refId?App.byId("sales",t.refId):null;
    return {
      cat:"crm",secCol:"finance",section:"sales",badge:"Продажа",cls:"ok",
      hasRef:!!sl,liveInfo:sl?`Чек ${sl.num} · ${money(sl.total)}`:"",
      drillLbl:sl?`Чек ${sl.num} →`:"В «Продажи» →",
      secOnlyLbl:"Раздел «Продажи»"
    };
  }
  if(rt==="customer"){
    const cu=t.refId?App.cust(t.refId):null;
    return {
      cat:"crm",secCol:"clients",section:"clients",badge:"Клиент",cls:"ok",
      hasRef:!!cu,liveInfo:cu?(cu.name||""):"",
      drillLbl:"К клиенту →",
      secOnlyLbl:"Раздел «Клиенты»"
    };
  }

  // Ручная привязка к разделу CRM (ref_type = "sec:<view>") или умное автоопределение
  const explicitSec=rt.startsWith("sec:")?rt.slice(4):"";
  const secKey=explicitSec||inferSectionKey(t);
  const sm=secKey?SEC_MAP[secKey]:null;
  const secColMap={
    repairs:"repairs",orders:"orders",preorders:"orders",waitlist:"orders",
    stock:"stock",docs:"stock",market:"stock",pricing:"stock",
    receive:"receive",suppliers:"receive",
    pos:"finance",sales:"finance",finance:"finance",
    clients:"clients",print:"clients",settings:"clients"
  };
  if(sm){
    return {
      cat:explicitSec?sm.cat:"manual",
      secCol:secColMap[secKey]||"clients",
      section:secKey,
      explicitSection:explicitSec,
      badge:explicitSec?sm.short:(t.autoKey?"Авто":"Задача"),
      cls:explicitSec?sm.cls:"mute",
      hasRef:false,
      liveInfo:"",
      drillLbl:canVisitView(secKey)?`В «${sm.short}» →`:"",
      secOnlyLbl:sm.full
    };
  }
  return {
    cat:"manual",
    secCol:"clients",
    section:"",
    explicitSection:"",
    badge:t.autoKey?"Авто":"Задача",
    cls:"mute",
    hasRef:false,
    liveInfo:"",
    drillLbl:"",
    secOnlyLbl:""
  };
}

function taskDueMeta(t,t0,t1){
  if(t.status==="done")return {label:t.doneAt?"Готово "+App.dt(t.doneAt):"Выполнено",cls:"ok",bucket:"done",late:false};
  if(!t.dueDate)return {label:"Без срока",cls:"mute",bucket:"later",late:false};
  if(t.dueDate<t0){
    const diff=Math.max(1,Math.round((new Date(t0+"T12:00:00")-new Date(t.dueDate+"T12:00:00"))/DAY));
    return {label:`Просрочено · ${diff} дн.`,cls:"bad",bucket:"overdue",late:true};
  }
  if(t.dueDate===t0)return {label:"Сегодня",cls:"warn",bucket:"today",late:false};
  if(t.dueDate===t1)return {label:"Завтра",cls:"info",bucket:"tomorrow",late:false};
  return {label:App.dt(t.dueDate),cls:"mute",bucket:"later",late:false};
}

function renderTaskCard(t,t0,t1,boardCol=""){
  const c=t.customerId?App.cust(t.customerId):null;
  const tel=c?App.phoneKey(c.phone):"";
  const src=taskSourceMeta(t);
  const due=taskDueMeta(t,t0,t1);
  const isOpen=t.status==="open";
  const whoName=t.assignee?App.nameOf(t.assignee):"";
  const urls=[...new Set([...extractUrls(t.title),...extractUrls(t.note)])];
  const canDrill=Boolean(src.hasRef||(src.section&&canVisitView(src.section)));

  // Быстрые кнопки переноса в соседнюю колонку в 1 клик (удобно и на ПК, и на телефоне без мыши)
  let quickMove="";
  if(isOpen){
    if(due.bucket==="overdue"||due.bucket==="later"||due.bucket==="tomorrow"){
      quickMove+=`<button type="button" class="chip sm tk-mv" data-act="taskMoveCol" data-id="${esc(t.id)}|today" title="Перенести на сегодня">На сегодня</button>`;
    }
    if(due.bucket==="overdue"||due.bucket==="today"){
      quickMove+=`<button type="button" class="chip sm tk-mv" data-act="taskMoveCol" data-id="${esc(t.id)}|tomorrow" title="Перенести на завтра">Завтра</button>`;
    }
  }

  return `<article class="tk-card ${isOpen?"":"is-done"} ${due.late?"is-late":due.bucket==="today"?"is-today":""}" draggable="true" data-tk-id="${esc(t.id)}" data-tk-col="${esc(boardCol||due.bucket)}">
    <div class="tk-left-col">
      <button type="button" class="tkchk" data-act="taskDone" data-id="${esc(t.id)}" aria-label="${isOpen?"Выполнить задачу":"Вернуть в работу"}">${t.status==="done"?App.ico("check","sm"):""}</button>
      <span class="tk-grip" title="Перетащите карточку в другую колонку" aria-hidden="true">⋮⋮</span>
    </div>
    <div class="tk-main">
      <div class="tk-meta-top">
        ${src.badge==="Задача"?"":`<span class="pill ${src.cls} sm">${esc(src.badge)}</span>`}
        <span class="pill ${due.cls} sm num">${esc(due.label)}</span>
        ${whoName?`<span class="tk-who">${esc(whoName)}</span>`:""}
        ${t.autoKey&&src.badge!=="Авто"?`<span class="tk-auto" title="Автонапоминание">авто</span>`:""}
      </div>
      <button type="button" class="tk-title-btn" data-act="taskEdit" data-id="${esc(t.id)}">
        <span class="tk-title-txt">${esc(cleanText(t.title))}</span>
      </button>
      ${src.liveInfo?`<div class="tk-live-ctx">${esc(src.liveInfo)}</div>`:""}
      ${t.note?`<div class="tk-note">${esc(cleanText(t.note))}</div>`:""}
      <div class="tk-foot">
        ${canDrill?`<button type="button" class="btn sm tk-drill-btn${c&&src.section==="clients"&&!src.hasRef?" tk-client-list":""}" data-act="taskDrill" data-id="${esc(t.id)}" title="Открыть связанный раздел или документ">${esc(src.drillLbl)}</button>`:""}
        ${c?`<button type="button" class="chip sm tk-cust-chip" data-act="openClient" data-id="${esc(c.id)}">${esc(c.name||"Клиент")}</button>`:""}
        ${tel?`<a class="chip sm" href="tel:+7${tel}">Позвонить</a><a class="chip sm" href="https://wa.me/7${tel}" target="_blank" rel="noopener">WhatsApp</a>`:""}
        ${urls.map(u=>`<a class="chip sm" href="${esc(u)}" target="_blank" rel="noopener">Ссылка ${App.ico("outbound","sm")}</a>`).join("")}
        ${quickMove}
        <button type="button" class="chip sm ghost" data-act="taskEdit" data-id="${esc(t.id)}" title="Редактировать задачу">Изменить</button>
      </div>
    </div>
  </article>`;
}

VIEWS.tasks={
  ownSearch:true,
  actions(){
    const tab=App.ui.tkTab;
    return [["lost","lostNew","Записать запрос"],["wait","waitNew","В лист ожидания"],["tasks","taskNew","Задача"]]
      .map(([key,act,label])=>`<button type="button" class="btn${key===tab?" pri":""}" data-act="${act}">+ ${label}</button>`).join("");
  },
  render(){
    const u=App.ui,t=u.tkTab;
    const dueCnt=App.tasksDue();
    const wlReady=S.waitlist.filter(w=>w.status==="ready").length;
    const wlActive=S.waitlist.filter(w=>["open","ready"].includes(w.status)).length;
    const lostCnt=S.lostdemand.length;
    return `<div class="tabs tk-main-tabs">
      <button type="button" class="tab ${t==="tasks"?"on":""}" data-act="tkTab" data-id="tasks">Задачи${dueCnt?` <b class="num">${dueCnt}</b>`:""}</button>
      <button type="button" class="tab ${t==="wait"?"on":""}" data-act="tkTab" data-id="wait">Лист ожидания${wlReady?` <span class="pill ok sm num">${wlReady} пришло</span>`:wlActive?` <b class="num">${wlActive}</b>`:""}</button>
      <button type="button" class="tab ${t==="lost"?"on":""}" data-act="tkTab" data-id="lost">Спрашивали${lostCnt?` <b class="num">${lostCnt}</b>`:""}</button>
    </div>`+(t==="wait"?waitView():t==="lost"?lostView(false):taskView());
  },
  after(){
    autoWhenLoaded();
    const qInp=document.getElementById("tkQuickT");
    if(qInp)qInp.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();const b=document.querySelector('[data-act="taskQuickAdd"]');if(b)b.click()}});
    const colInp=document.getElementById("tkColInp");
    if(colInp){
      colInp.focus();
      colInp.addEventListener("keydown",e=>{
        if(e.key==="Enter"){e.preventDefault();const b=document.querySelector('[data-act="tkColSave"]');if(b)b.click();}
        if(e.key==="Escape"){e.preventDefault();App.ui.tkColAdd="";App.render();}
      });
    }
  }
};
ACT.tkTab=k=>{App.ui.tkTab=k;App.render()};

function matchTaskWho(t,who){
  if(!who||who==="all")return true;
  if(who==="mine")return !t.assignee||t.assignee===App.me.id;
  if(who==="only_mine")return t.assignee===App.me.id;
  if(who==="free")return !t.assignee;
  return t.assignee===who;
}

function renderColComposer(colId,colKind){
  if(App.ui.tkColAdd!==colId)return `<button type="button" class="tk-col-addbtn" data-act="tkColOpenAdd" data-id="${esc(colId)}">+ Добавить карточку</button>`;
  return `<div class="tk-col-composer" data-nodirty>
    <input id="tkColInp" type="text" placeholder="Новая задача…" aria-label="Название задачи">
    <div class="row-f">
      <button type="button" class="btn sm pri" data-act="tkColSave" data-id="${esc(colId)}|${esc(colKind)}">Добавить</button>
      <button type="button" class="btn sm ghost" data-act="tkColOpenAdd" data-id="">Отмена</button>
    </div>
  </div>`;
}

function taskView(){
  const u=App.ui,t0=today(),t1=addDaysIso(1);
  const q=(u.tkQ||"").trim().toLowerCase(),qk=App.phoneKey(u.tkQ||"");

  const scoped=S.tasks.filter(t=>{
    if(t.status==="cancelled")return false;
    if(!matchTaskWho(t,u.tkWho))return false;
    const src=taskSourceMeta(t);
    if(u.tkCat&&u.tkCat!=="all"&&src.cat!==u.tkCat)return false;
    if(!q)return true;
    const c=t.customerId?App.cust(t.customerId):null;
    const hay=[t.title,t.note,c?.name,c?.phone,App.nameOf(t.assignee),src.badge,src.liveInfo].join(" ").toLowerCase();
    return hay.includes(q)||(qk.length>=4&&c?.phone&&App.phoneKey(c.phone).includes(qk));
  });

  const overdue=scoped.filter(t=>t.status==="open"&&t.dueDate&&t.dueDate<t0).sort((a,b)=>String(a.dueDate).localeCompare(b.dueDate));
  const dueToday=scoped.filter(t=>t.status==="open"&&t.dueDate===t0);
  const dueTomorrow=scoped.filter(t=>t.status==="open"&&t.dueDate===t1);
  const dueLater=scoped.filter(t=>t.status==="open"&&(!t.dueDate||t.dueDate>t1)).sort((a,b)=>String(a.dueDate||"9999").localeCompare(b.dueDate||"9999"));
  const openAll=[...overdue,...dueToday,...dueTomorrow,...dueLater];
  const doneAll=App.sortDesc(scoped.filter(t=>t.status==="done").map(t=>Object.assign({},t,{_sortAt:t.doneAt||t.createdAt})),"_sortAt");
  const doneTodayCnt=doneAll.filter(t=>String(t.doneAt||"").slice(0,10)===t0).length;

  const catScoped=S.tasks.filter(t=>t.status==="open"&&matchTaskWho(t,u.tkWho));
  const catCounts={all:catScoped.length};
  catScoped.forEach(t=>{const k=taskSourceMeta(t).cat;catCounts[k]=(catCounts[k]||0)+1});

  const kpis=`<div class="tiles tk-kpis tk-buckets">
    <button type="button" class="tile tlink ${u.tkBucket==="open"?"on":""}" data-act="tkBucket" data-id="open">
      <span>В работе</span>
      <b class="num">${openAll.length}</b>
      <small>${overdue.length+dueToday.length?`горит и сегодня: ${overdue.length+dueToday.length}`:"открытые задачи"}</small>
    </button>
    <button type="button" class="tile tlink ${u.tkBucket==="overdue"?"on":""}" data-act="tkBucket" data-id="overdue">
      <span>Просрочено</span>
      <b class="num ${overdue.length?"badc":""}">${overdue.length}</b>
      <small>${overdue.length?"требуют реакции":"просрочек нет"}</small>
    </button>
    <button type="button" class="tile tlink ${u.tkBucket==="today"?"on":""}" data-act="tkBucket" data-id="today">
      <span>На сегодня</span>
      <b class="num ${dueToday.length?"okc":""}">${dueToday.length}</b>
      <small>${dueTomorrow.length?`на завтра: ${dueTomorrow.length}`:"план смены"}</small>
    </button>
    <button type="button" class="tile tlink ${u.tkBucket==="done"?"on":""}" data-act="tkBucket" data-id="done">
      <span>Выполнено</span>
      <b class="num">${doneAll.length}</b>
      <small>${doneTodayCnt?`закрыто сегодня: ${doneTodayCnt}`:"готовые карточки"}</small>
    </button>
  </div>`;

  const staffOpts=[
    ["all","Все сотрудники"],
    ["mine","Мои и общие"],
    ["only_mine","Только мои"],
    ["free","Свободные"],
    ...S.staff.filter(s=>s.active!==false).map(s=>[s.id,s.fullName])
  ];
  const quickSecOpts=[
    ["","Авто-раздел"],
    ...CRM_SECTIONS.filter(x=>x[0]&&canVisitView(x[0])).map(([k,, ,short])=>[k,"→ "+short])
  ];

  const quickBar=`<div class="card tk-quick-card" data-nodirty>
    <div class="tk-quick-row tk-quick-v56">
      <input id="tkQuickT" type="text" placeholder="Что нужно сделать…" aria-label="Быстрая задача">
      ${App.sel("tkQuickSec",quickSecOpts,"",'aria-label="Раздел CRM для перехода"')}
      ${App.sel("tkQuickDue",[["today","Сегодня"],["tomorrow","Завтра"],["plus3","Через 3 дня"],["none","Без срока"]],"today",'aria-label="Срок задачи"')}
      <button type="button" class="btn pri" data-act="taskQuickAdd">+ На доску</button>
    </div>
  </div>`;

  const hasFilters=u.tkQ||u.tkCat!=="all"||u.tkWho!=="all"||u.tkBucket!=="open";
  const toolsBar=`<div class="card tk-tools-card">
    <div class="tk-tools-top quick-filters">
      <input id="tkQ" type="search" placeholder="Задача, клиент, телефон" value="${esc(u.tkQ)}" data-filter="tkQ" aria-label="Поиск по задачам">
      ${App.filterToggle("taskFilters",[u.tkCat!=="all",u.tkWho!=="all"],"Фильтры и вид задач")}
      ${App.sel("tkWhoSel",staffOpts,u.tkWho,'data-filter-sel="tkWho" aria-label="Сотрудник"')}
      <div class="seg" role="group" aria-label="Режим отображения доски">
        <button type="button" class="${u.tkMode==="board"?"on":""}" data-act="tkMode" data-id="board">По срокам</button>
        <button type="button" class="${u.tkMode==="secboard"?"on":""}" data-act="tkMode" data-id="secboard">По разделам</button>
        <button type="button" class="${u.tkMode==="list"?"on":""}" data-act="tkMode" data-id="list">Список</button>
      </div>
      <button type="button" class="btn sm ghost" data-act="taskSyncAuto" title="Собрать свежие напоминания по ремонтам, складу и долгам">${App.ico("refresh","sm")} Автозадачи</button>
      ${hasFilters?`<button type="button" class="btn sm ghost" data-act="tkReset">Сбросить ×</button>`:""}
    </div>
    <div class="chips tk-cat-chips">
      ${TASK_CATS.filter(([k])=>k==="all"||u.tkCat===k||catCounts[k]).map(([k,l])=>`<button type="button" class="chip ${u.tkCat===k?"on":""}" data-act="tkCat" data-id="${k}">${esc(l)} <b class="num">${catCounts[k]||0}</b></button>`).join("")}
    </div>
  </div>`;

  // РЕЖИМ 1: Интерактивная Канбан-доска по срокам (Drag & Drop между 5 колонками)
  if(u.tkMode==="board"){
    const allCols=[
      ["overdue","Горит · Просрочено",overdue,"bad",false],
      ["today","На сегодня",dueToday,"warn",true],
      ["tomorrow","На завтра",dueTomorrow,"info",true],
      ["later","В плане / Без срока",dueLater,"mute",true],
      ["done","Выполнено",doneAll.slice(0,20),"ok",false]
    ];
    const shownCols=u.tkBucket==="overdue"?allCols.filter(c=>c[0]==="overdue")
      :u.tkBucket==="today"?allCols.filter(c=>c[0]==="today")
      :u.tkBucket==="done"?allCols.filter(c=>c[0]==="done")
      :allCols;

    return kpis+quickBar+toolsBar+`<div class="tk-board-wrap">
      <div class="tk-board tk-board-5" aria-label="Канбан-доска задач по срокам">
        ${shownCols.map(([colKey,title,items,cls,allowAdd])=>`<section class="tk-col tk-col-${colKey} ${items.length?"has-items":"is-empty"}" data-col-drop="${colKey}" data-col-kind="due">
          <header class="tk-col-h">
            <span class="tk-col-title">${esc(title)}</span>
            <b class="pill ${cls} sm num">${items.length}</b>
          </header>
          <div class="tk-col-body">
            ${items.map(t=>renderTaskCard(t,t0,t1,colKey)).join("")||`<div class="tk-col-empty">Перетащите карточку сюда${allowAdd?" или создайте ниже":""}</div>`}
          </div>
          ${allowAdd?renderColComposer(colKey,"due"):""}
        </section>`).join("")}
      </div>
    </div>`;
  }

  // РЕЖИМ 2: Интерактивная Канбан-доска по разделам CRM (с кнопкой входа в каждый раздел и Drag & Drop между разделами!)
  if(u.tkMode==="secboard"){
    const basePool=u.tkBucket==="done"?doneAll:u.tkBucket==="overdue"?overdue:u.tkBucket==="today"?dueToday:openAll;
    return kpis+quickBar+toolsBar+`<div class="tk-board-wrap">
      <div class="tk-board tk-board-sec" aria-label="Канбан-доска задач по разделам CRM">
        ${SEC_BOARD_COLS.map(([colKey,title,cls,targetView])=>{
          const items=basePool.filter(t=>taskSourceMeta(t).secCol===colKey);
          const canGo=canVisitView(targetView);
          return `<section class="tk-col ${items.length?"has-items":"is-empty"}" data-col-drop="${colKey}" data-col-kind="sec">
            <header class="tk-col-h">
              <span class="tk-col-title">${esc(title)}</span>
              <span class="row-f">
                ${canGo?`<button type="button" class="chip sm" data-act="taskGoSection" data-id="${esc(targetView)}" title="Перейти в раздел">Открыть →</button>`:""}
                <b class="pill ${cls} sm num">${items.length}</b>
              </span>
            </header>
            <div class="tk-col-body">
              ${items.map(t=>renderTaskCard(t,t0,t1,colKey)).join("")||'<div class="tk-col-empty">Нет задач раздела</div>'}
            </div>
            ${u.tkBucket!=="done"?renderColComposer(colKey,"sec"):""}
          </section>`;
        }).join("")}
      </div>
    </div>`;
  }

  // РЕЖИМ 3: Компактный сгруппированный список
  let sectionsHtml="";
  if(u.tkBucket==="done"){
    sectionsHtml=doneAll.length
      ?`<section class="card tk-sec"><div class="card-h"><h2>Выполненные задачи <span class="pill mute num">${doneAll.length}</span></h2></div><div class="tk-list">${doneAll.slice(0,40).map(t=>renderTaskCard(t,t0,t1)).join("")}</div></section>`
      :`<section class="card"><div class="empty">Выполненных задач по выбранному фильтру пока нет.</div></section>`;
  }else{
    const groups=u.tkBucket==="overdue"
      ?[["Просрочено","bad",overdue]]
      :u.tkBucket==="today"
        ?[["На сегодня","ok",dueToday]]
        :[
            ["Просрочено","bad",overdue],
            ["На сегодня","ok",dueToday],
            ["На завтра","info",dueTomorrow],
            ["В плане / Без срока","mute",dueLater]
          ];
    const nonEmpty=groups.filter(g=>g[2].length);
    sectionsHtml=nonEmpty.length
      ?nonEmpty.map(([title,cls,items])=>`<section class="card tk-sec"><div class="card-h"><h2>${esc(title)}</h2><span class="pill ${cls} num">${items.length}</span></div><div class="tk-list">${items.map(t=>renderTaskCard(t,t0,t1)).join("")}</div></section>`).join("")
      :`<section class="card"><div class="empty">${hasFilters?"Нет задач по выбранным условиям.":"Открытых задач нет. Нажмите «+ Задача», чтобы добавить первую."}</div></section>`;
    if(u.tkBucket==="open"&&doneAll.length){
      sectionsHtml+=`<details class="card tk-done-fold"><summary><span>Недавно выполненные</span><span class="pill mute num">${Math.min(doneAll.length,20)}</span></summary><div class="tk-list">${doneAll.slice(0,20).map(t=>renderTaskCard(t,t0,t1)).join("")}</div></details>`;
    }
  }
  return kpis+quickBar+toolsBar+sectionsHtml;
}

/* ---------- Перемещение карточек между колонками (Drag & Drop + 1-клик) ---------- */
async function applyTaskColumnMove(taskId,colKey,colKind){
  const t=S.tasks.find(x=>x.id===taskId);if(!t)return;
  if(colKind==="sec"){
    if(t.refId){
      return App.toast("Задача привязана к конкретному документу — откройте её кнопкой перехода");
    }
    const nextRef="sec:"+colKey;
    if(t.refType===nextRef)return;
    t.refType=nextRef;
    App.render();
    await App.api.update("tasks",taskId,{ref_type:nextRef});
    await App.reload(["tasks"]);
    const sm=SEC_MAP[colKey];
    App.toast(`Задача привязана к разделу «${sm?sm.short:colKey}»`);
    return;
  }

  let patch=null,msg="";
  if(colKey==="done"){
    if(t.status==="done")return;
    const nowIso=new Date().toISOString();
    t.status="done";t.doneAt=nowIso;t.doneBy=App.me.id;
    patch={status:"done",done_at:nowIso,done_by:App.me.id};
    msg="Задача выполнена";
  }else{
    const nextDue=colKey==="overdue"?addDaysIso(-1)
      :colKey==="today"?today()
      :colKey==="tomorrow"?addDaysIso(1)
      :(t.dueDate&&t.dueDate>addDaysIso(1)?t.dueDate:addDaysIso(3));
    if(t.status==="open"&&t.dueDate===nextDue)return;
    t.status="open";t.dueDate=nextDue;t.doneAt="";t.doneBy="";
    patch={status:"open",due_date:nextDue,done_at:null,done_by:null};
    const colNames={overdue:"Просрочено",today:"На сегодня",tomorrow:"На завтра",later:"В плане"};
    msg=`Перенесено в «${colNames[colKey]||App.dt(nextDue)}»`;
  }
  App.render();
  await App.api.update("tasks",taskId,patch);
  await App.reload(["tasks"]);
  App.toast(msg);
}

ACT.taskMoveCol=(arg,btn)=>run(btn,async()=>{
  const [id,colKey]=String(arg||"").split("|");
  await applyTaskColumnMove(id,colKey,"due");
});

/* Делегирование HTML5 Drag & Drop для карточек таск-доски */
let _dragTaskId="";
document.addEventListener("dragstart",e=>{
  if(App.ui.view!=="tasks")return;
  const card=e.target.closest&&e.target.closest(".tk-card[data-tk-id]");
  if(!card)return;
  _dragTaskId=card.dataset.tkId||"";
  if(e.dataTransfer){
    e.dataTransfer.effectAllowed="move";
    try{e.dataTransfer.setData("text/plain",_dragTaskId);}catch(_){}
  }
  requestAnimationFrame(()=>card.classList.add("is-dragging"));
});
document.addEventListener("dragend",()=>{
  _dragTaskId="";
  document.querySelectorAll(".tk-card.is-dragging,.tk-col.is-drop-target").forEach(el=>{
    el.classList.remove("is-dragging","is-drop-target");
  });
});
document.addEventListener("dragover",e=>{
  if(App.ui.view!=="tasks")return;
  const col=e.target.closest&&e.target.closest(".tk-col[data-col-drop]");
  if(!col)return;
  e.preventDefault();
  if(e.dataTransfer)e.dataTransfer.dropEffect="move";
  document.querySelectorAll(".tk-col.is-drop-target").forEach(el=>{if(el!==col)el.classList.remove("is-drop-target")});
  col.classList.add("is-drop-target");
});
document.addEventListener("dragleave",e=>{
  const col=e.target.closest&&e.target.closest(".tk-col[data-col-drop]");
  if(col&&(!e.relatedTarget||!col.contains(e.relatedTarget)))col.classList.remove("is-drop-target");
});
document.addEventListener("drop",e=>{
  if(App.ui.view!=="tasks")return;
  const col=e.target.closest&&e.target.closest(".tk-col[data-col-drop]");
  if(!col)return;
  e.preventDefault();
  col.classList.remove("is-drop-target");
  const tid=(e.dataTransfer&&e.dataTransfer.getData("text/plain"))||_dragTaskId;
  _dragTaskId="";
  if(tid)applyTaskColumnMove(tid,col.dataset.colDrop,col.dataset.colKind||"due").catch(err=>App.toast(err.message));
});

/* Встроенное добавление карточки прямо внутри выбранной колонки доски */
ACT.tkColOpenAdd=colId=>{App.ui.tkColAdd=colId||"";App.render();};
ACT.tkColSave=(arg,btn)=>run(btn,async()=>{
  const [colKey,colKind]=String(arg||"").split("|");
  const inp=document.getElementById("tkColInp");
  const title=(inp?inp.value:"").trim();
  if(!title){if(inp)inp.focus();return App.toast("Введите название задачи");}
  const due=colKind==="sec"?today()
    :(colKey==="tomorrow"?addDaysIso(1):colKey==="later"?addDaysIso(3):today());
  const refType=colKind==="sec"?("sec:"+colKey):(inferSectionKey({title})?("sec:"+inferSectionKey({title})):null);
  await App.api.insert("tasks",{
    title,
    due_date:due,
    assignee:App.me.id,
    ref_type:refType,
    point_id:(App.point()||{}).id||null
  });
  App.ui.tkColAdd="";
  await App.reload(["tasks"]);
  App.render();
  App.toast("Карточка добавлена в колонку");
});

/* Мгновенное «проваливание» из задачи сразу в нужный раздел CRM и связанный документ */
async function navigateToCrmSection(secKey,subSetup){
  if(!secKey)return false;
  if(secKey==="waitlist"){
    App.closeModal?.();
    App.ui.tkTab="wait";
    if(App.ui.view!=="tasks")location.hash="tasks";
    else App.render();
    return true;
  }
  const target=App.workspaceFor(secKey);
  if(!target)return false;
  App.closeModal?.();
  if(subSetup)subSetup();
  await App.changeWorkspace(target,secKey);
  return App.ws===target&&App.ui.view===secKey;
}

ACT.taskGoSection=async secKey=>{
  if(!await navigateToCrmSection(secKey))App.toast("Раздел недоступен для вашей роли");
};

ACT.taskDrill=async id=>{
  const t=S.tasks.find(x=>x.id===id);if(!t)return;
  const rt=String(t.refType||"");
  const src=taskSourceMeta(t);

  // 1. Переключаем сам фоновый раздел CRM на профильный экран, чтобы пользователь сразу оказался в нужном месте
  const tab=rt==="debt"||rt==="psn"?"finance":rt==="po"?"suppliers":src.section;
  if(tab&&!await navigateToCrmSection(tab,()=>{
    if(rt==="debt"||rt==="psn")App.ui.finTab=rt==="debt"?"debts":"sum";
    if(rt==="po")App.ui.supTab="po";
  }))return App.toast("Не удалось открыть связанный раздел");

  // 2. И сразу открываем конкретный связанный документ / карточку поверх раздела (если привязан)
  const opener={
    repair:"openRepair",
    waitlist:"waitOpen",
    debt:"debtOpen",
    po:"poOpen",
    sale:"openSale",
    customer:"openClient",
    deal:"dealOpen",
    preorder:"pzOpen",
    site_order:"openSO",
    site_inquiry:"openSI"
  }[rt];
  if(opener&&ACT[opener]&&t.refId){
    return ACT[opener](t.refId);
  }
  if(rt==="sec:receive"&&/выкуп|комисси/i.test(t.title+" "+t.note)&&ACT.dealsList){
    return ACT.dealsList();
  }
  if(!src.section&&t.customerId&&ACT.openClient){
    if(!await navigateToCrmSection("clients"))return;
    return ACT.openClient(t.customerId);
  }
};

ACT.tkWho=k=>{App.ui.tkWho=k;App.render()};
ACT.tkBucket=k=>{App.ui.tkBucket=(App.ui.tkBucket===k&&k!=="open")?"open":k;App.render()};
ACT.tkCat=k=>{App.ui.tkCat=k;App.render()};
ACT.tkMode=m=>{App.ui.tkMode=m;App.ui.tkColAdd="";App.render()};
ACT.tkReset=()=>{Object.assign(App.ui,{tkQ:"",tkCat:"all",tkWho:"all",tkBucket:"open",tkColAdd:""});App.render()};
ACT.taskSyncAuto=(_,btn)=>run(btn,async()=>{
  const added=await App.autoTasks(true);
  App.render();
  App.toast(added?`Создано новых автонапоминаний: ${added}`:"Все автонапоминания актуальны");
});

ACT.taskQuickAdd=(_,btn)=>run(btn,async()=>{
  const inp=document.getElementById("tkQuickT");
  const title=(inp?inp.value:"").trim();
  if(!title){if(inp)inp.focus();return App.toast("Напишите, что нужно сделать")}
  const dueMode=App.val("tkQuickDue")||"today";
  const due=dueMode==="today"?today():dueMode==="tomorrow"?addDaysIso(1):dueMode==="plus3"?addDaysIso(3):null;
  const pickedSec=App.val("tkQuickSec")||inferSectionKey({title});
  await App.api.insert("tasks",{
    title,
    due_date:due,
    assignee:App.me.id,
    ref_type:pickedSec?("sec:"+pickedSec):null,
    point_id:(App.point()||{}).id||null
  });
  if(inp)inp.value="";
  await App.reload(["tasks"]);
  App.render();
  App.toast("Карточка добавлена на доску");
});

ACT.taskSnooze=(arg,btn)=>run(btn,async()=>{
  const [id,shift]=String(arg||"").split("|");
  const t=S.tasks.find(x=>x.id===id);if(!t)return;
  const nextDue=shift==="none"?null:addDaysIso(Number(shift)||1);
  await App.api.update("tasks",id,{due_date:nextDue});
  await App.reload(["tasks"]);
  if(!$("#scrim").hidden&&document.getElementById("tkD")){
    document.getElementById("tkD").value=nextDue||"";
  }
  App.render();
  App.toast(nextDue?"Срок перенесён на "+App.dt(nextDue):"Срок снят");
});

ACT.taskDatePreset=val=>{
  const el=document.getElementById("tkD");if(!el)return;
  el.value=val==="none"?"":addDaysIso(Number(val)||0);
};

function openTaskModal(t,pre={}){
  const isEdit=Boolean(t&&t.id);
  const c=isEdit?(t.customerId?App.cust(t.customerId):null):(pre.phone?App.findCustomerByPhone(pre.phone):null);
  const tel=c?App.phoneKey(c.phone):(pre.phone?App.phoneKey(pre.phone):"");
  const src=isEdit?taskSourceMeta(t):null;
  const dueVal=isEdit?(t.dueDate||""):(pre.due!==undefined?pre.due:today());
  const whoVal=isEdit?(t.assignee||""):(pre.who||"");
  const hasLockedRecord=Boolean(isEdit&&t.refId);
  const curSec=isEdit?(src.explicitSection||src.section||""):(pre.section||"");
  const canDrill=Boolean(isEdit&&(src.hasRef||(src.section&&canVisitView(src.section))));
  const secSelectOpts=CRM_SECTIONS.filter(x=>!x[0]||canVisitView(x[0])).map(([k,full])=>[k,full]);

  App.openModal(App.head(isEdit?"Карточка задачи":"Новая задача",isEdit&&src?`<span class="pill ${src.cls}">${esc(src.badge)}</span>`:"")+`
    ${isEdit&&(canDrill||c)?`<div class="tk-modal-links">
      ${canDrill?`<button type="button" class="btn sm pri" data-act="taskDrill" data-id="${esc(t.id)}">${esc(src.drillLbl)}</button>`:""}
      ${src.section&&src.hasRef&&canVisitView(src.section)?`<button type="button" class="btn sm" data-act="taskGoSection" data-id="${esc(src.section)}">${esc(src.secOnlyLbl||"В раздел")} →</button>`:""}
      ${c?`<button type="button" class="btn sm" data-act="openClient" data-id="${esc(c.id)}">${esc(c.name||"Клиент")}</button>`:""}
      ${tel?`<a class="btn sm" href="tel:+7${tel}">Позвонить</a><a class="btn sm" href="https://wa.me/7${tel}" target="_blank" rel="noopener">WhatsApp</a><a class="btn sm" href="https://t.me/+7${tel}" target="_blank" rel="noopener">Telegram</a>`:""}
    </div>`:""}
    <div class="form">
      ${App.fld("tkT","Что нужно сделать",`<textarea id="tkT" rows="2" class="ta-compact" placeholder="Перезвонить клиенту">${esc(isEdit?t.title:(pre.title||""))}</textarea>`,"full")}
      <div class="fld">
        <label for="tkD">Срок выполнения</label>
        ${App.inp("tkD",dueVal,"date")}
        <div class="qk">
          <button type="button" class="chip sm" data-act="taskDatePreset" data-id="0">Сегодня</button>
          <button type="button" class="chip sm" data-act="taskDatePreset" data-id="1">Завтра</button>
          <button type="button" class="chip sm" data-act="taskDatePreset" data-id="3">+3 дня</button>
          <button type="button" class="chip sm" data-act="taskDatePreset" data-id="7">+7 дней</button>
          <button type="button" class="chip sm" data-act="taskDatePreset" data-id="none">Без срока</button>
        </div>
      </div>
      ${App.fld("tkW","Ответственный",App.sel("tkW",[["","Любому сотруднику"],...S.staff.filter(s=>s.active!==false).map(s=>[s.id,s.fullName])],whoVal))}
      ${hasLockedRecord
        ?`<div class="fld full"><label>Связанный раздел и объект</label><div class="tk-locked-ref"><span>${esc(src.secOnlyLbl||src.badge)}${src.liveInfo?" · "+esc(src.liveInfo):""}</span></div></div>`
        :App.fld("tkSec","Связанный раздел CRM",App.sel("tkSec",secSelectOpts,curSec),"full")}
      ${App.fld("tkPh","Телефон клиента (необязательно)",App.inp("tkPh",c?c.phone:(pre.phone||""),"tel","+7 900 000-00-00"),"full")}
      ${App.fld("tkN","Комментарий и детали",`<textarea id="tkN" rows="3" placeholder="Договорённости, сумма, детали">${esc(isEdit?(t.note||""):(pre.note||""))}</textarea>`,"full")}
    </div>
    ${isEdit?`<p class="muted" style="margin:8px 0 0">Создана ${App.dtt(t.createdAt)}${t.by?" · "+esc(App.nameOf(t.by)):""}${t.doneAt?" · выполнена "+App.dtt(t.doneAt)+(t.doneBy?" ("+esc(App.nameOf(t.doneBy))+")":""):""}</p>`:""}
    <div class="acts">
      ${isEdit?`<button type="button" class="btn danger ghost" data-act="taskCancel" data-id="${esc(t.id)}">${t.autoKey?"Скрыть":"Удалить"}</button>
        <button type="button" class="btn" data-act="taskDoneModal" data-id="${esc(t.id)}">${t.status==="open"?"Выполнено":"Вернуть в работу"}</button>
        <button type="button" class="btn pri" data-act="taskUpdate" data-id="${esc(t.id)}">Сохранить</button>`
      :`<button type="button" class="btn" data-act="close">Отмена</button><button type="button" class="btn pri" data-act="taskSave">Создать задачу</button>`}
    </div>`);
}

ACT.taskNew=(arg)=>{
  const pre=arg&&typeof arg==="object"&&!arg.nodeType?arg:{};
  openTaskModal(null,pre);
};
ACT.taskEdit=id=>{
  const t=S.tasks.find(x=>x.id===id);if(!t)return;
  openTaskModal(t);
};
ACT.taskSave=(_,btn)=>run(btn,async()=>{
  const V=App.val;if(!V("tkT").trim())throw new Error("Опишите задачу");
  let cid=null;
  if(V("tkPh").trim()){
    const c=App.findCustomerByPhone(V("tkPh"));
    cid=c?c.id:await App.api.customer(V("tkPh"),"","Магазин");
  }
  const sec=V("tkSec")||inferSectionKey({title:V("tkT"),note:V("tkN"),customerId:cid});
  await App.api.insert("tasks",{
    title:V("tkT").trim(),
    due_date:V("tkD")||null,
    assignee:V("tkW")||null,
    customer_id:cid,
    ref_type:sec?("sec:"+sec):null,
    note:V("tkN").trim()||null,
    point_id:(App.point()||{}).id||null
  });
  await App.reload(["tasks","customers"]);App.closeModal();App.toast("Карточка создана");
});
ACT.taskUpdate=(id,btn)=>run(btn,async()=>{
  const t=S.tasks.find(x=>x.id===id);if(!t)return;
  const V=App.val;if(!V("tkT").trim())throw new Error("Опишите задачу");
  let cid=t.customerId||null;
  const ph=V("tkPh").trim();
  if(ph){
    const c=App.findCustomerByPhone(ph);
    cid=c?c.id:await App.api.customer(ph,"","Магазин");
  }else{
    cid=null;
  }
  const patch={
    title:V("tkT").trim(),
    due_date:V("tkD")||null,
    assignee:V("tkW")||null,
    customer_id:cid,
    note:V("tkN").trim()||null
  };
  if(!t.refId&&document.getElementById("tkSec")){
    const sec=V("tkSec");
    patch.ref_type=sec?("sec:"+sec):null;
  }
  await App.api.update("tasks",id,patch);
  await App.reload(["tasks","customers"]);App.closeModal();App.toast("Задача обновлена");
});
ACT.taskCancel=(id,btn)=>run(btn,async()=>{
  const t=S.tasks.find(x=>x.id===id);if(!t)return;
  if(t.autoKey){
    await App.api.update("tasks",id,{status:"cancelled"});
  }else if(App.api.remove){
    await App.api.remove("tasks",id);
  }else{
    await App.api.update("tasks",id,{status:"cancelled"});
  }
  await App.reload(["tasks"]);App.closeModal();App.toast(t.autoKey?"Напоминание скрыто":"Задача удалена");
});
ACT.taskDone=(id,btn)=>run(btn,async()=>{
  const t=S.tasks.find(x=>x.id===id);if(!t)return;
  const open=t.status==="open";
  await App.api.update("tasks",id,open?{status:"done",done_at:new Date().toISOString(),done_by:App.me.id}:{status:"open",done_at:null,done_by:null});
  await App.reload(["tasks"]);App.render();
});
ACT.taskDoneModal=(id,btn)=>run(btn,async()=>{
  const t=S.tasks.find(x=>x.id===id);if(!t)return;
  const open=t.status==="open";
  await App.api.update("tasks",id,open?{status:"done",done_at:new Date().toISOString(),done_by:App.me.id}:{status:"open",done_at:null,done_by:null});
  await App.reload(["tasks"]);App.closeModal();App.render();
  App.toast(open?"Задача выполнена":"Задача возвращена в работу");
});
ACT.taskOpen=id=>{
  const t=S.tasks.find(x=>x.id===id);if(!t)return;
  const src=taskSourceMeta(t);
  if(src.hasRef||(src.section&&canVisitView(src.section)))return ACT.taskDrill(id);
  return ACT.taskEdit(id);
};

/* --- Вкладка 2: Лист ожидания (современные карточки + KPI + поиск + остаток на складе) --- */
function waitView(){
  const u=App.ui;
  const q=(u.wlQ||"").trim().toLowerCase(),qk=App.phoneKey(u.wlQ||"");
  const readyCnt=S.waitlist.filter(w=>w.status==="ready").length;
  const openCnt=S.waitlist.filter(w=>w.status==="open").length;
  const doneCnt=S.waitlist.filter(w=>w.status==="done").length;

  const list=App.sortDesc(S.waitlist.filter(w=>{
    const stOk=u.wlSt==="active"?["open","ready"].includes(w.status):(u.wlSt==="all"||w.status===u.wlSt);
    if(!stOk)return false;
    if(!q)return true;
    const c=App.cust(w.customerId)||{},p=w.productId?App.byId("products",w.productId):null;
    return [w.request,w.note,c.name,c.phone,p?.name].join(" ").toLowerCase().includes(q)||(qk.length>=4&&c.phone&&App.phoneKey(c.phone).includes(qk));
  }));

  return `<div class="tiles tk-kpis wl-summary">
    <button type="button" class="tile tlink ${u.wlSt==="ready"?"on":""}" data-act="wlSt" data-id="ready">
      <span>Пришло — позвонить</span>
      <b class="num ${readyCnt?"okc":""}">${readyCnt}</b>
      <small>${readyCnt?"товар уже на складе":"ожидают поставки"}</small>
    </button>
    <button type="button" class="tile tlink ${u.wlSt==="open"?"on":""}" data-act="wlSt" data-id="open">
      <span>Ждут поступления</span>
      <b class="num">${openCnt}</b>
      <small>активные заявки</small>
    </button>
    <button type="button" class="tile tlink ${u.wlSt==="done"?"on":""}" data-act="wlSt" data-id="done">
      <span>Купили по листу</span>
      <b class="num">${doneCnt}</b>
      <small>${S.waitlist.length?`всего заявок: ${S.waitlist.length}`:"конверсия ожидания"}</small>
    </button>
  </div>
  <div class="card tk-tools-card">
    <div class="tk-tools-top">
      <input id="wlQ" type="search" placeholder="Клиент, телефон, товар" value="${esc(u.wlQ)}" data-filter="wlQ" aria-label="Поиск в листе ожидания">
    </div>
    <div class="chips tk-cat-chips">
      ${[["active","Активные"],["ready","Пришло"],["open","Ждут"],["done","Выполнены"],["all","Все"]].map(([k,l])=>`<button type="button" class="chip ${u.wlSt===k?"on":""}" data-act="wlSt" data-id="${k}">${l} <b class="num">${S.waitlist.filter(w=>k==="active"?["open","ready"].includes(w.status):k==="all"||w.status===k).length}</b></button>`).join("")}
    </div>
  </div>
  <section class="card tk-sec">
    ${list.length?`<div class="wl-list">${list.map(w=>{
      const c=App.cust(w.customerId)||{},p=w.productId?App.byId("products",w.productId):null;
      const tel=App.phoneKey(c.phone);
      const stockQty=App.freeQty(p);
      const msg=`Здравствуйте${c.name?", "+c.name:""}! ${App.settings().shopName||"iCase"}: пришёл товар, который вы ждали — ${w.request}${p&&num(p.price)?" · "+money(p.price):""}. Отложим для вас?`;
      return `<article class="wl-card ${w.status==="ready"?"is-ready":""}">
        <div class="wl-body">
          <div class="tk-meta-top">
            ${wPill(w.status)}
            ${p?`<span class="pill ${stockQty>0?"ok":"mute"} num">${stockQty>0?"На складе "+stockQty+" шт.":"0 шт. на складе"}</span>`:`<span class="pill mute">Свободный запрос</span>`}
            ${w.maxPrice?`<span class="pill mute num">Бюджет до ${money(w.maxPrice)}</span>`:""}
            <span class="muted">с ${App.dt(w.createdAt)}</span>
          </div>
          <button type="button" class="tk-title-btn" data-act="waitOpen" data-id="${esc(w.id)}">
            <span class="tk-title-txt">${esc(w.request)}${w.qty>1?" × "+w.qty+" шт.":""}</span>
          </button>
          <div class="wl-sub">
            <b>${esc(c.name||"Клиент")}</b>${c.phone?" · "+esc(App.fmtPhone?App.fmtPhone(c.phone):c.phone):""}${w.note?" · "+esc(w.note):""}
          </div>
        </div>
        <div class="wl-acts">
          ${tel?`<a class="btn sm" href="tel:+7${tel}">Позвонить</a><a class="btn sm" href="https://wa.me/7${tel}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WhatsApp</a>`:""}
          ${["open","ready"].includes(w.status)?`<button type="button" class="btn sm pri" data-act="waitSt" data-id="${esc(w.id)}|done">Купил ${App.ico("check","sm")}</button>`:""}
          <button type="button" class="btn sm ghost" data-act="waitOpen" data-id="${esc(w.id)}">Детали</button>
        </div>
      </article>`;
    }).join("")}</div>`:'<div class="empty">В листе ожидания пока пусто. Записывайте сюда клиентов, которые ждут поставку нужной модели или цвета — CRM сама напомнит позвонить при приходе товара.</div>'}
  </section>`;
}
ACT.wlSt=k=>{App.ui.wlSt=k;App.render()};

/* --- Вкладка 3: Упущенный спрос («Спрашивали») --- */
function lostView(embedded=false){
  const u=App.ui;
  const q=embedded?"":(u.lostQ||"").trim().toLowerCase();
  const whyFilter=embedded?"":(u.lostWhy||"");
  const g={},reasonsAll={};
  S.lostdemand.forEach(x=>{
    reasonsAll[x.reason||"другое"]=(reasonsAll[x.reason||"другое"]||0)+num(x.qty||1);
    if(whyFilter&&(x.reason||"")!==whyFilter)return;
    const p=x.productId?App.byId("products",x.productId):null;
    const name=p?p.name:x.request;
    if(q&&!String(name+" "+(x.reason||"")).toLowerCase().includes(q))return;
    const k=x.productId||x.request.toLowerCase().trim();
    if(!g[k])g[k]={key:x.productId||x.request,productId:x.productId||"",name,n:0,q:0,last:"",why:{}};
    g[k].n++;
    g[k].q+=num(x.qty||1);
    g[k].why[x.reason]=(g[k].why[x.reason]||0)+1;
    if(x.createdAt>g[k].last)g[k].last=x.createdAt;
  });
  const rows=Object.values(g).sort((a,b)=>b.q-a.q);
  const maxQ=rows.length?Math.max(1,rows[0].q):1;
  const totalQty=S.lostdemand.reduce((a,x)=>a+num(x.qty||1),0);
  const topReason=Object.entries(reasonsAll).sort((a,b)=>b[1]-a[1])[0];
  const nowInStockCnt=rows.filter(r=>r.productId&&App.freeQty(App.byId("products",r.productId))>0).length;

  const headerKpis=embedded?"":`<div class="tiles tk-kpis">
    <div class="tile"><span>Запросов записано</span><b class="num">${S.lostdemand.length}</b><small>обращений без покупки</small></div>
    <div class="tile"><span>Упущено единиц</span><b class="num">${totalQty} шт.</b><small>потенциал дозаказа</small></div>
    <div class="tile"><span>Главная причина</span><b>${esc(topReason?topReason[0]:"—")}</b><small>${topReason?topReason[1]+" шт.":"нет данных"}</small></div>
    <div class="tile"><span>Уже есть на складе</span><b class="num ${nowInStockCnt?"okc":""}">${nowInStockCnt}</b><small>из спрашиваемых позиций</small></div>
  </div>
  <div class="card tk-tools-card">
    <div class="tk-tools-top">
      <input id="lostQ" type="search" placeholder="Товар или запрос" value="${esc(u.lostQ)}" data-filter="lostQ" aria-label="Поиск упущенного спроса">
      ${embedded?'<button type="button" class="btn pri" data-act="lostNew">+ Записать запрос</button>':""}
    </div>
    ${Object.keys(reasonsAll).length?`<div class="chips tk-cat-chips">
      <button type="button" class="chip ${!u.lostWhy?"on":""}" data-act="lostWhy" data-id="">Все причины <b class="num">${S.lostdemand.length}</b></button>
      ${Object.entries(reasonsAll).sort((a,b)=>b[1]-a[1]).map(([r,cnt])=>`<button type="button" class="chip ${u.lostWhy===r?"on":""}" data-act="lostWhy" data-id="${esc(r)}">${esc(r)} <b class="num">${cnt}</b></button>`).join("")}
    </div>`:""}
  </div>`;

  return headerKpis+`<section class="card"><div class="card-h"><h2>Что спрашивали, но не купили</h2>${embedded?`<button type="button" class="btn sm" data-act="lostNew">+ Записать</button>`:""}</div>
    ${rows.length?`<div class="tbl-wrap"><table><thead><tr><th>Товар / запрос</th><th class="n">Спрос</th><th class="n">Штук</th><th>Причины</th><th class="n">На складе</th><th>Последний раз</th><th class="n">Действие</th></tr></thead><tbody>
    ${rows.map(r=>{
      const p=r.productId?App.byId("products",r.productId):null;
      const have=p?App.freeQty(p):null;
      const barW=Math.max(12,Math.round((r.q/maxQ)*100));
      return `<tr>
        <td><b>${p?`<a href="#" data-act="openProduct" data-id="${esc(p.id)}">${esc(r.name)}</a>`:esc(r.name)}</b></td>
        <td class="n num"><div class="lost-bar-cell"><span>${r.n} раз</span><i class="lost-bar"><b style="width:${barW}%"></b></i></div></td>
        <td class="n num"><b>${r.q}</b></td>
        <td>${Object.entries(r.why).map(([k,v])=>`<span class="pill mute sm">${esc(k)}${v>1?" ×"+v:""}</span>`).join(" ")}</td>
        <td class="n num">${have==null?'<span class="muted">—</span>':have>0?`<span class="pill ok sm">${have} шт.</span>`:'<span class="pill warn sm">0 шт.</span>'}</td>
        <td class="num">${App.dt(r.last)}</td>
        <td class="n"><button type="button" class="btn sm ghost" data-act="waitFromLost" data-id="${esc(r.key)}">+ Ожидание</button></td>
      </tr>`;
    }).join("")}</tbody></table></div>`:'<div class="empty">Пока записей нет. Фиксируйте случаи, когда покупатель ушёл без нужного товара — CRM покажет, какие позиции выгоднее всего привезти.</div>'}</section>`;
}
ACT.lostWhy=w=>{App.ui.lostWhy=w;App.render()};

/* =================== АНАЛИТИКА: новые вкладки =================== */
const per=()=>{const u=App.ui;return App.anRange(u.anPer)};
const tbl=(title,cols,rows,note,foot)=>`<section class="card"><div class="card-h"><h2>${title}</h2></div>${rows.length?`<div class="tbl-wrap"><table><thead><tr>${cols.map(([h,c])=>`<th class="${c||""}">${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map((v,i)=>`<td class="${(cols[i]||[])[1]||""}">${v}</td>`).join("")}</tr>`).join("")}${foot?`<tr class="f">${foot.map((v,i)=>`<td class="${(cols[i]||[])[1]||""}"><b>${v}</b></td>`).join("")}</tr>`:""}</tbody></table></div>`:'<div class="empty">Нет данных за период</div>'}${note?`<p class="muted">${note}</p>`:""}</section>`;
const tiles=list=>`<div class="tiles">${list.map(([l,v,s])=>`<div class="tile"><span>${l}</span><b>${v}</b>${s?`<small>${s}</small>`:""}</div>`).join("")}</div>`;
const ptOk=(x,k="pointId")=>!App.ui.anPoint||x[k]===App.ui.anPoint;

/* --- б/у и trade-in --- */
function used(){
  const R=per(),cost=App.can('cost'),point=App.ui.anPoint;
  if(!['sales','returns','units','products'].every(ready))return '<section class="card">Не все данные загружены. Обновите продажи, возвраты и остатки.</section>';
  const sold=[],stock=[],byOrigin=new Map(),byCode=new Map(),byIntakeCode=new Map(),receipts=new Map();
  const index=(map,key,value)=>{if(key&&map.get(key)!==value)map.set(key,map.has(key)?null:value)};
  // A legacy code must identify one intake across all periods and points.
  for(const s of S.sales)if(s.tradeIn)index(byIntakeCode,normalizedCode(s.tradeIn.imei),s);
  const prepReady=cost&&ready('unitcosts')&&S.unitcosts.length<50000;
  function preparation(u,s){
    if(!u||!prepReady)return null;
    const entries=App.grpOf(S.unitcosts,'unitId',u.id);
    if(s&&!entries.every(c=>App.ts(c.at)<=App.ts(s.createdAt)))return null;
    return entries.reduce((n,c)=>n+App.kopeks(c.amount),0);
  }
  // One allocation per receipt, including resale outside the intake period.
  function result({s,i}){
    if(!receipts.has(s))receipts.set(s,new Map(App.receiptLines(s).map(x=>[x.item.line,x.cents])));
    const sale=receipts.get(s).get(i.line),basis=cost&&i.costKnown===true?App.kopeks(i.cost):null;
    return {sale,basis,profit:basis==null?null:sale-basis};
  }
  for(const u of S.units){
    index(byOrigin,u.originRef,u);
    for(const c of [u.imei,u.imei2,u.serialNo]){
      const key=normalizedCode(c);if(byIntakeCode.has(key))index(byCode,key,u);
    }
    if(u.status!=='sold'&&u.status!=='in_stock')continue;
    const p=App.byId('products',u.productId),o=App.unitOrigin(u);
    if(!App.isUsedUnit(u,p)&&o.kind!=='tradein')continue;
    if(u.status==='in_stock'){
      if(!point||App.byId('warehouses',u.whId)?.pointId===point)stock.push(u);
      continue;
    }
    const si=App.unitSaleItem(u);
    if(!si||!inR(si.s.createdAt,R)||!ptOk(si.s))continue;
    const days=Math.round((new Date(si.s.createdAt)-new Date(o.at||u.createdAt))/DAY);
    sold.push({u,p,o,...result(si),prep:preparation(u,si.s),days:Number.isFinite(days)&&days>=0?days:null});
  }
  const amount=c=>c==null?'Нет данных':money(c/100);
  const profit=c=>c==null?'Нет данных':`<span class="${c<0?'badc':'okc'}">${amount(c)}</span>`;
  const ti=S.sales.filter(s=>s.tradeIn&&inR(s.createdAt,R)&&ptOk(s)).map(s=>{
    const code=normalizedCode(s.tradeIn.imei),candidate=byCode.get(code);
    const u=byOrigin.has(s.num)?byOrigin.get(s.num):byIntakeCode.get(code)===s&&!candidate?.originRef?candidate:null;
    const si=u&&App.unitSaleItem(u),resale=si&&App.ts(si.s.createdAt)>App.ts(s.createdAt)?result(si):null;
    const label=esc(s.tradeIn.device||'Устройство');
    return [`<a href="#" data-act="openSale" data-id="${s.id}">${esc(s.num)}</a> · ${App.dt(s.createdAt)}`,
      u?`<a href="#" data-act="unitHist" data-id="${u.id}">${label}</a>`:label,money(s.tradeIn.amount),
      ...(cost?[amount(preparation(u,si?.s))]:[]),resale?amount(resale.sale):u?.status==='in_stock'?'На складе':'Нет данных',
      ...(cost?[resale?profit(resale.profit):'—']:[])];
  });
  const sum=k=>sold.some(x=>x[k]==null)?null:sold.reduce((n,x)=>n+x[k],0);
  const total=sum('profit'),days=sum('days');
  const valuation=stock.some(u=>!u.costKnown)?null:stock.reduce((n,u)=>n+App.kopeks(u.cost),0);
  return tiles([['Продано б/у',sold.length,amount(sum('sale'))],
    ...(cost?[['Прибыль с б/у',amount(total),sold.length&&total!=null?'в среднем '+amount(App.scaledCents(total,1,sold.length)):''],['Подготовка проданных устройств',amount(sum('prep'))]]:[]),
    ['Средний срок продажи',sold.length&&days!=null?Math.round(days/sold.length)+' дн.':'—'],
    ['Б/у на складе',stock.length,cost?'Себестоимость: '+amount(valuation):'']])
    +tbl('Проданные б/у экземпляры',[['Экземпляр'],['Откуда'],...(cost?[['Себестоимость','n'],['Из неё подготовка','n']]:[]),['Продан за','n'],...(cost?[['Прибыль','n']]:[]),['Дней','n']],
      sold.sort((a,b)=>(b.profit??-Infinity)-(a.profit??-Infinity)).map(x=>[
        `<a href="#" data-act="unitHist" data-id="${x.u.id}">${esc(x.p?.name||'')} · ${esc(App.unitCode(x.u))}</a>`,
        x.o.kind==='tradein'?'trade-in':x.o.kind==='supplier'?esc(App.byId('suppliers',x.o.supplierId)?.name||'поставщик'):'—',
        ...(cost?[amount(x.basis),amount(x.basis!=null&&x.prep<=x.basis?x.prep:null)]:[]),amount(x.sale),...(cost?[profit(x.profit)]:[]),x.days??'—']),
      'Учтены действующие продажи за период за вычетом скидок. Подготовка уже входит в себестоимость на дату продажи.')
    +tbl('Сделки trade-in',[['Продажа'],['Принято устройство'],['Зачтено клиенту','n'],...(cost?[['Подготовка','n']]:[]),['Перепродано за','n'],...(cost?[['Итог по устройству','n']]:[])],ti,
      'Период и точка относятся к приёму устройства. Итог показывает валовую прибыль по действующей перепродаже.');
}

/* --- поставщики: качество --- */
function sup(){const R=per(),cost=App.can("cost");const m={};const g=id=>m[id]=m[id]||{rec:0,recSum:0,sold:0,defRet:0,warr:0,retSum:0};
  S.docs.filter(d=>d.type==="in"&&d.status==="posted"&&inR(d.postedAt||d.createdAt,R)).forEach(d=>{const x=g(d.supplierId||"");d.lines.forEach(l=>{x.rec+=num(l.qty);x.recSum+=num(l.qty)*num(l.cost)})});
  S.sales.filter(s=>inR(s.createdAt,R)).forEach(s=>(s.items||[]).forEach(i=>{if(!i.productId)return;g(App.supplierOf(i.productId,i.unitId)).sold+=num(i.qty)}));
  S.returns.filter(r=>r.defect&&inR(r.createdAt,R)).forEach(r=>{const s=App.byId("sales",r.saleId)||{};(r.items||[]).forEach(it=>{const si=(s.items||[]).find(i=>i.line===it.line)||{};if(!it.productId)return;const x=g(App.supplierOf(it.productId,si.unitId));x.defRet+=num(it.qty);x.retSum+=num(it.qty)*num(it.price)})});
  S.repairs.filter(r=>r.saleId&&inR(r.createdAt,R)).forEach(r=>{const u=r.unitId?App.byId("units",r.unitId):null;if(!u)return;g(App.supplierOf(u.productId,u.id)).warr++});
  const rows=Object.entries(m).filter(([,x])=>x.rec||x.sold||x.defRet||x.warr).sort((a,b)=>b[1].sold-a[1].sold);
  return tbl("Поставщики: закупки и брак",[["Поставщик"],["Принято, шт","n"],...(cost?[["На сумму","n"]]:[]),["Продано их товара","n"],["Возвраты с браком","n"],["Гарантийные ремонты","n"],["Доля брака","n"]],
    rows.map(([id,x])=>{const rate=x.sold?(x.defRet+x.warr)/x.sold:0;return [esc(id?(App.byId("suppliers",id)||{}).name||"—":"Неизвестно / без поставщика"),x.rec,...(cost?[money(x.recSum)]:[]),x.sold,x.defRet,x.warr,`<span class="${rate>=.05?"badc":rate>=.02?"warnc":""}">${x.sold?pct(rate):"—"}</span>`]}),
    "Брак = возвраты с отметкой «брак» + гарантийные ремонты устройств, проданных у нас (ремонт связывается с продажей по IMEI автоматически). Поставщик экземпляра — из его прихода, у обычного товара — из последнего прихода.")}

/* --- реклама: окупаемость каналов --- */
function ads(){const R=per();const spend={},cust={},rev={};
  S.finops.filter(o=>!o.cancelledAt&&o.kind==="out"&&o.channel&&new Date(o.date+"T12:00")>=R[0]&&new Date(o.date+"T12:00")<R[1]).forEach(o=>spend[o.channel]=(spend[o.channel]||0)+num(o.amount));
  const newC=S.customers.filter(c=>!c.mergedInto&&inR(c.createdAt,R));newC.forEach(c=>{const k=c.source||"Не указан";cust[k]=(cust[k]||0)+1});
  const ids=new Set(newC.map(c=>c.id));S.sales.filter(s=>s.customerId&&ids.has(s.customerId)&&inR(s.createdAt,R)).forEach(s=>{const k=(App.cust(s.customerId)||{}).source||"Не указан";rev[k]=(rev[k]||0)+num(s.total)});
  S.repairs.filter(r=>ids.has(r.customerId)&&r.status==="done"&&inR(r.closedAt,R)).forEach(r=>{const k=(App.cust(r.customerId)||{}).source||"Не указан";rev[k]=(rev[k]||0)+num(r.finalPrice)});
  const keys=[...new Set([...Object.keys(spend),...Object.keys(cust)])].sort((a,b)=>(rev[b]||0)-(rev[a]||0));
  const unt=Object.values(spend).length?"":"<br>Чтобы видеть окупаемость, при записи расхода по статье «Реклама» выберите канал (Авито, Соцсети…).";
  return tbl("Каналы привлечения: новые клиенты и окупаемость",[["Канал"],["Расход на рекламу","n"],["Новых клиентов","n"],["Цена клиента","n"],["Выручка с новых","n"],["Окупаемость","n"]],
    keys.map(k=>{const sp=spend[k]||0,n=cust[k]||0,r=rev[k]||0;return [esc(k),sp?money(sp):"—",n,sp&&n?money(sp/n):"—",money(r),sp?`<span class="${r<sp?"badc":"okc"}">${(r/sp).toFixed(1).replace(".",",")}×</span>`:"—"]}),
    "Источник клиента указывается при первой продаже или приёме в ремонт. Выручка — покупки и ремонты новых клиентов за этот же период."+unt)}

/* --- сервис: мастера, сроки, неисправности, запчасти --- */
const devKey=d=>String(d||"").replace(/[,(].*$/,"").replace(/\b(\d+\s?(гб|gb|тб|tb))\b.*$/i,"").trim().split(/\s+/).slice(0,3).join(" ")||"—";
function svc(){const R=per(),cost=App.can("cost");const done=S.repairs.filter(r=>r.status==="done"&&inR(r.closedAt,R)&&ptOk(r)),all=S.repairs.filter(r=>inR(r.createdAt,R)&&ptOk(r));
  const hrs=r=>(new Date(r.closedAt)-new Date(r.createdAt))/36e5;
  const works=done.reduce((a,r)=>a+App.repairWorksSum(r),0),parts=done.reduce((a,r)=>a+App.repairPartsSum(r),0),pc=done.reduce((a,r)=>a+App.repairPartsCost(r),0),fin=done.reduce((a,r)=>a+num(r.finalPrice),0);
  const late=done.filter(r=>r.dueDate&&ymd(r.closedAt)>r.dueDate).length,warr=all.filter(r=>r.warrantyOf).length;
  const ms={};done.forEach(r=>{const k=r.masterId||"";const x=ms[k]=ms[k]||{n:0,works:0,h:0,late:0,back:0};x.n++;x.works+=App.repairWorksSum(r);x.h+=hrs(r);if(r.dueDate&&ymd(r.closedAt)>r.dueDate)x.late++});
  S.repairs.filter(r=>r.warrantyOf&&inR(r.createdAt,R)).forEach(r=>{const o=App.byId("repairs",r.warrantyOf);if(o){const x=ms[o.masterId||""]=ms[o.masterId||""]||{n:0,works:0,h:0,late:0,back:0};x.back++}});
  const ft={};all.forEach(r=>{const k=devKey(r.device)+" · "+((r.services||[])[0]||{name:r.problem}).name;ft[k]=(ft[k]||0)+1});
  // запчасти: расход за 90 дней в ремонтах и подготовке → сколько держать на складе
  const R90=[new Date(Date.now()-90*DAY),new Date()],use={};
  S.repairs.forEach(r=>(r.parts||[]).forEach(p=>{if(!p.returned&&inR(r.createdAt,R90))use[p.productId]=(use[p.productId]||0)+num(p.qty)}));
  S.unitcosts.filter(c=>c.kind==="part"&&c.productId&&inR(c.at,R90)).forEach(c=>use[c.productId]=(use[c.productId]||0)+num(c.qty));
  const swh=new Set(S.points.map(p=>p.serviceWh).filter(Boolean));
  const need=Object.entries(use).map(([id,q])=>{const p=App.byId("products",id);if(!p)return null;const m=q/3,have=[...swh].reduce((a,w)=>a+Math.max(0,App.qtyIn(p,w)),0);return {p,q,m,have,need:Math.max(0,Math.ceil(m*1.25)-have)}}).filter(Boolean).sort((a,b)=>b.need-a.need||b.m-a.m);
  return tiles([["Выдано ремонтов",done.length,money(fin)],["Работы",money(works),cost?"запчасти "+money(parts)+" · закупка "+money(pc):"запчасти "+money(parts)],["Средний срок",done.length?(done.reduce((a,r)=>a+hrs(r),0)/done.length/24).toFixed(1).replace(".",",")+" дн.":"—"],["Сдано с опозданием",done.length?pct(late/done.length):"—"],["Гарантийные возвраты",all.length?pct(warr/all.length):"—",warr+" из "+all.length+" принятых"]])
    +tbl("Мастера",[["Мастер"],["Выдано","n"],["Работы","n"],["Средний срок","n"],["С опозданием","n"],["Вернулись по гарантии","n"]],
      Object.entries(ms).sort((a,b)=>b[1].works-a[1].works).map(([k,x])=>[esc(k?App.nameOf(k):"Не назначен"),x.n,money(x.works),x.n?(x.h/x.n/24).toFixed(1).replace(".",",")+" дн.":"—",x.n?pct(x.late/x.n):"—",x.back]))
    +tbl("Частые неисправности",[["Устройство · работа"],["Раз","n"]],Object.entries(ft).sort((a,b)=>b[1]-a[1]).slice(0,15).map(([k,n])=>[esc(k),n]))
    +tbl("Запчасти: сколько держать на складе сервиса",[["Запчасть"],["Ушло за 90 дн.","n"],["В месяц","n"],["Есть","n"],["Докупить","n"]],
      need.slice(0,30).map(x=>[esc(x.p.name),x.q,x.m.toFixed(1).replace(".",","),x.have,x.need?`<b>${x.need}</b>`:"—"]),"Расход за 3 месяца по ремонтам и подготовке б/у; держим запас на месяц с небольшим (×1,25). Кнопка «Создать заказы» — в «Склад → Список к заказу».")}

/* --- спрос: лист ожидания + «спрашивали, не было» --- */
App.demandRows=function(days=30,point=''){const R=[new Date(Date.now()-days*DAY),new Date(Date.now()+1)],m={};
  S.waitlist.filter(w=>w.status==="open"&&w.productId&&(!point||w.pointId===point)).forEach(w=>{const x=m[w.productId]=m[w.productId]||{wait:0,lost:0};x.wait+=num(w.qty)});
  S.lostdemand.filter(l=>l.productId&&(!point||l.pointId===point)&&inR(l.createdAt,R)).forEach(l=>{const x=m[l.productId]=m[l.productId]||{wait:0,lost:0};x.lost+=num(l.qty)});
  for(const o of S.preorders)if(o.status==='waiting'&&o.productId&&(!point||o.pointId===point)){
    const x=m[o.productId]??={wait:0,lost:0};x.pre=(x.pre||0)+1;
  }
  return Object.entries(m).map(([id,x])=>({p:App.byId("products",id),...x})).filter(x=>x.p)};
function dem(){const R=per();const lost=S.lostdemand.filter(l=>inR(l.createdAt,R)&&ptOk(l)),wl=S.waitlist.filter(w=>inR(w.createdAt,R)&&ptOk(w));
  const conv=wl.filter(w=>w.status==="done").length;const why={};lost.forEach(l=>why[l.reason]=(why[l.reason]||0)+l.qty);
  const volume=x=>x.wait+(x.pre||0)+x.lost;
  const rows=App.demandRows(90,App.ui.anPoint).sort((a,b)=>volume(b)-volume(a));
  return tiles([["Ушли без покупки",lost.reduce((a,l)=>a+l.qty,0),"записей "+lost.length],["Записались в ожидание",wl.length,"купили "+conv+(wl.length?" · "+pct(conv/wl.length):"")],["Ждут сейчас",S.waitlist.filter(w=>w.status==="open").length],["Пришло — позвонить",S.waitlist.filter(w=>w.status==="ready").length]])
    +`<section class="card"><div class="card-h"><h2>Почему не купили</h2></div>${App.anHbars(Object.entries(why).sort((a,b)=>b[1]-a[1]).map(([k,v])=>[k,v,""]),v=>v+" шт")||'<div class="empty">Нет записей</div>'}</section>`
    +tbl("Спрос на товары из базы (90 дней)",[["Товар"],["Лист ожидания","n"],["Предзаказы","n"],["Не купили, шт","n"],["Свободно в сети","n"]],rows.map(x=>[esc(x.p.name),x.wait,x.pre||0,x.lost,App.freeQty(x.p)]),"Для закупки учитываем открытые заявки и упущенный спрос за 30 дней.")
    +lostView(true)}

App.AN_TABS=[["used","Б/у и trade-in",used],["svc","Сервис",svc],["sup","Поставщики",sup],["ads","Реклама",ads],["dem","Спрос",dem]];

/* --- KPI продавцов и кассиров (вкладка «Сотрудники и точки») --- */
App.anTeamExtra=function(f,t,pt){const R=[f,t];const m={};
  S.sales.filter(s=>inR(s.createdAt,R)&&(!pt||s.pointId===pt)).forEach(s=>{const x=m[s.by||""]=m[s.by||""]||{dev:0,att:0,disc:0,below:0,diff:0,shifts:0};
    const its=s.items||[],dev=its.some(i=>i.serial&&App.isPhone(i.productId));if(dev){x.dev++;if(its.some(i=>!i.serial&&i.productId)||its.some(i=>i.kind==="service"))x.att++}
    its.forEach(i=>{if(num(i.cost)&&num(i.price)-num(i.disc)/Math.max(1,num(i.qty))<num(i.cost))x.below++})});
  S.shifts.filter(s=>s.status==="closed"&&inR(s.closedAt,R)&&(!pt||s.pointId===pt)).forEach(s=>{const x=m[s.closedBy||""]=m[s.closedBy||""]||{dev:0,att:0,disc:0,below:0,diff:0,shifts:0};x.shifts++;x.diff+=num(s.diff)});
  const rows=Object.entries(m).filter(([,x])=>x.dev||x.shifts||x.below);if(!rows.length)return "";
  return tbl("Допродажи и касса",[["Сотрудник"],["Продал устройств","n"],["С аксессуаром/услугой","n"],["Продажи ниже закупки","n"],["Закрыл смен","n"],["Расхождения в кассе","n"]],
    rows.map(([k,x])=>[esc(App.nameOf(k)||"—"),x.dev,x.dev?pct(x.att/x.dev):"—",x.below?`<span class="badc">${x.below}</span>`:"0",x.shifts,x.diff?`<span class="${Math.abs(x.diff)>=100?"badc":""}">${money(x.diff)}</span>`:"0 ₽"]),
    "«С аксессуаром/услугой» — доля чеков с телефоном, где продали ещё стекло, чехол или услугу. Продажи ниже закупки может провести только управляющий — здесь видно, кто и сколько раз.")};

/* --- точки входа: глобальный поиск по IMEI, карточка экземпляра, клиент, сводка --- */
const baseUnit=ACT.openUnit;ACT.openUnit=function(id){baseUnit(id);const a=document.querySelector("#modal .acts");if(a&&App.canViewUnit(App.byId('units',id)))a.insertAdjacentHTML("afterbegin",`<button class="btn" data-act="unitHist" data-id="${esc(id)}">Паспорт устройства</button>`)};
App.clientExtra=function(id){
  if(App.ws==="pos"&&App.posStartup==="background")return '<p class="muted" role="status">Загружаем напоминания…</p>';
  const w=S.waitlist.filter(x=>x.customerId===id&&["open","ready"].includes(x.status)),t=S.tasks.filter(x=>x.customerId===id&&x.status==="open");
  return w.length||t.length?`<section><h3 class="sub-h">Ждёт и напоминания</h3><div class="list-mini">${w.map(x=>`<button data-act="waitOpen" data-id="${x.id}"><span>${esc(x.request)}<small>с ${App.dt(x.createdAt)}</small></span>${wPill(x.status)}</button>`).join("")}${t.map(x=>`<button data-act="taskOpen" data-id="${x.id}"><span>${esc(x.title)}<small>${x.dueDate?App.dt(x.dueDate):""}</small></span><span class="pill">задача</span></button>`).join("")}</div></section>`:""};
ACT.taskNewFor=id=>{const c=App.cust(id)||{};ACT.taskNew({phone:c.phone,title:"Позвонить "+(c.name||"клиенту")})};
/* автонапоминания: через 5 секунд после входа и потом раз в 10 минут */
setTimeout(autoWhenLoaded,1200);if(!window.__autoTasksTimer){window.__autoTasksTimer=setInterval(autoWhenLoaded,600e3)}
})();
