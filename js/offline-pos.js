/* Pending receipts belong to this browser. Only the original cashier can send them. */
"use strict";
(function(){
const {ACT,$,esc}=App;
const dbName="icase-pos-"+(window.ICASE_CONFIG?.supabaseUrl||location.origin);
const money=n=>Number(n).toLocaleString("ru-RU",{maximumFractionDigits:2})+" ₽";
const disconnected=()=>navigator.onLine===false;
let unreachable=false,reconnects=0;
const offline=()=>App.restoredPos||unreachable||disconnected();
// Keep reservations after an acknowledgement until this tab receives fresh stock.
const stale=new Map();
function heldRows(list){
  const ids=new Set(list.map(r=>r.id));
  return [...list,...[...stale.values()].filter(row=>!ids.has(row.id))]
    .filter(row=>!App.posCache?.included(row.id));
}
let db,rows=[],busy=false,ready=false,running,channel;
const mine=r=>r.args.p_operator===App.me.id&&r.args.p_point===App.point()?.id;
const pending=()=>rows.filter(mine);
const forShift=sh=>sh&&heldRows(rows).some(r=>r.args.p_shift===sh.id);
const sku=(wh,id)=>wh+"/"+id;
let quantities=new Map(),units=new Set();
function update(list){
  rows=list.sort((a,b)=>a.args.p_confirmed.localeCompare(b.args.p_confirmed));
  quantities=new Map();units=new Set();
  for(const {args:{p}} of heldRows(rows))for(const i of p.p_items){
    if(!i.product_id)continue;
    const k=sku(p.p_wh,i.product_id);
    quantities.set(k,(quantities.get(k)||0)+i.qty);
    if(i.unit_id)units.add(i.unit_id);
  }
}
function open(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(dbName,1);
    req.onupgradeneeded=()=>req.result.createObjectStore("receipts",{keyPath:"id"});
    req.onerror=req.onblocked=()=>reject(new Error("Недоступно хранилище чеков"));
    req.onsuccess=()=>resolve(req.result);
  });
}
// Read and reserve stock in one write transaction even with two register tabs.
async function transaction(edit){
  // Mobile browsers can close an idle connection. Retry only before a transaction exists.
  const begin=()=>db.transaction("receipts",edit?"readwrite":"readonly",{durability:"strict"});
  let tx;
  try{tx=begin()}
  catch(e){
    if(e.name!=="InvalidStateError")throw e;
    db=await open();
    tx=begin();
  }
  return new Promise((resolve,reject)=>{
    const store=tx.objectStore("receipts"),get=store.getAll();
    let list,error;
    get.onsuccess=()=>{
      list=get.result;
      try{if(edit)list=edit(list,store)}
      catch(e){error=e;tx.abort()}
    };
    tx.onabort=()=>reject(error||new Error("Чек не сохранён. Проверьте свободное место на устройстве"));
    tx.oncomplete=()=>{update(list);if(edit)channel?.postMessage("changed");resolve()};
  });
}
function reserve(row){
  return transaction((list,store)=>{
    if(App.registerPin?.expire())throw new Error("Время доступа по ПИН истекло");
    const p=row.args.p,wh=p.p_wh,used=new Map(),serials=new Set();
    for(const {args} of heldRows(list))if(args.p.p_wh===wh)for(const i of args.p.p_items){
      used.set(i.product_id,(used.get(i.product_id)||0)+i.qty);
      if(i.unit_id)serials.add(i.unit_id);
    }
    for(const i of p.p_items){
      if(!i.product_id)continue;
      const product=App.byId("products",i.product_id),unit=App.byId("units",i.unit_id);
      const count=(used.get(i.product_id)||0)+i.qty;
      if(!product||product.archived||count>App.stockBalance(product,wh,true).free)
        throw new Error("Недостаточно товара с учётом неотправленных чеков");
      if(product.trackSerial||i.unit_id){
        if(!unit||unit.productId!==i.product_id||unit.whId!==wh||unit.status!=="in_stock"||serials.has(unit.id)||i.qty!==1)
          throw new Error("Экземпляр недоступен или уже продан");
        serials.add(unit.id);
      }
      used.set(i.product_id,count);
    }
    store.add(row);
    return [...list,row];
  });
}
function finish(row,reason){
  return transaction((list,store)=>{
    const existing=list.find(r=>r.id===row.id);
    if(!existing)return list;
    if(reason){existing.error=reason;store.put(existing);return list}
    store.delete(row.id);
    return list.filter(r=>r!==existing);
  });
}
async function send(row){
  if(disconnected()||!mine(row))return {};
  let timer;
  try{
    const response=await Promise.race([App.sb.rpc("sync_pos_sale",row.args),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(null),8000)})]);
    if(App.posDocumentId(response?.data)&&!response.error){unreachable=false;return {id:response.data}}
    const e=response?.error;
    if(e?.code&&/^(22|23|42|P0)/.test(e.code))return {error:e.message||"Сервер отклонил чек"};
  }catch(e){/* A lost response is not a rejected sale. Retry the original identifier. */}
  finally{clearTimeout(timer)}
  unreachable=true;
  return {};
}
function redraw(){
  if(App.ui.view==="pos")App.schedule();
  if($("#localList"))ACT.localQueue();
}
function acknowledge(row){
  stale.set(row.id,row);
  channel?.postMessage({ack:row});
}
async function refreshStock(){
  const ids=[...stale.keys()];
  if(disconnected()||App.restoredPos||!ids.length)return;
  const ok=await App.reload(["products","units","cashops","shifts","preorders"],{render:false,applied:ids});
  if(!ok)return;
  // Only drop a confirmed reservation after the new device snapshot is durable.
  // A restart in between replays the same idempotent request.
  await transaction((list,store)=>{
    const done=new Set(ids);
    for(const row of list)if(done.has(row.id)&&mine(row))store.delete(row.id);
    return list.filter(row=>!done.has(row.id)||!mine(row));
  });
  for(const id of ids)stale.delete(id);
  update(rows);
  redraw();
}
async function drain(manual){
  if(!ready||busy||App.restoredPos||disconnected()||!App.me.role)return;
  if(App.posStartup==="core"||App.posStartup==="search")return;
  let sent=0;
  try{
    await transaction();
    for(const row of pending()){
      if(busy||disconnected())break;
      if(row.error&&!manual)continue;
      // An online event during send joins this drain. If the old request then
      // loses its response, retry the same immutable receipt once on recovery.
      const before=reconnects;
      let result=await send(row);
      if(!result.id&&!result.error&&before!==reconnects&&!busy&&!App.restoredPos&&!disconnected())
        result=await send(row);
      if(!result.id&&!result.error)break;
      if(result.id){acknowledge(row);sent++}
      else await finish(row,result.error);
    }
    await refreshStock();
    if(sent){
      await App.reload(["sales","bonusops"]);
      App.toast("Отправлено чеков: "+sent);
    }
  }catch(e){App.toast("Проверьте очередь чеков. "+e.message)}
  finally{redraw()}
}
function sync(manual=false){
  if(!running)running=drain(manual).finally(()=>{running=null});
  return running;
}
async function start(){
  if(ready||!App.can("sale"))return;
  try{
    let timer;
    try{
      await Promise.race([
        open().then(conn=>{db=conn;return transaction()}),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Хранилище не отвечает")),3000)})
      ]);
    }finally{clearTimeout(timer)}
    ready=true;
    if(typeof BroadcastChannel==="function"){
      channel=new BroadcastChannel(dbName);
      channel.onmessage=({data})=>{
        if(data.ack)stale.set(data.ack.id,data.ack);
        transaction().then(()=>{redraw();if(data.ack)return refreshStock()}).catch(()=>App.toast("Проверьте очередь чеков"));
      };
    }
  }catch(e){App.toast("Автономная касса недоступна. Проверьте хранилище браузера")}
}
function interrupted(){
  unreachable=true;
  $("#posPayment")?.dispatchEvent(new Event("input"));
}
function network(event){
  if(event?.type==="online")reconnects++;
  if(App.restoredPos){if(!disconnected())App.resumeRegister();return}
  if(!disconnected())unreachable=false;
  $("#posPayment")?.dispatchEvent(new Event("input"));
  if(App.ui.view==="pos")App.schedule();
  if(!disconnected())sync();
}
window.addEventListener("online",network);
window.addEventListener("offline",network);
setInterval(()=>{
  if(!ready||disconnected())return;
  if(App.restoredPos){App.resumeRegister();return}
  if(stale.size||pending().some(row=>!row.error))sync();
  if(unreachable)App.reload(["shifts"],{render:false}).then(ok=>{if(ok)network()}).catch(()=>{});
},30000);
const notice=()=>{
  const list=pending(),bad=list.some(r=>r.error);
  const other=rows.some(r=>!mine(r)&&r.args.p_shift===App.openShift()?.id);
  if(!list.length&&!offline()&&!other)return "";
  return `<div class="pos-outbox" role="status">
    <span>${offline()?(ready?"Нет сети · чеки сохраняются на устройстве":"Нет сети · сохранение недоступно"):bad?"Нужна сверка":"Ожидают отправки"}</span>
    ${other?"<span>Есть неотправленные чеки другого кассира. Для отправки войдите под его учётной записью.</span>":""}
    ${list.length?`<button class="btn sm" data-act="localQueue">Чеки на устройстве · ${list.length}</button>`:""}</div>`;
};
ACT.localQueue=()=>{
  const list=pending();
  App.openModal(App.head("Чеки на устройстве")+`<div id="localList">
    ${list.length?`<p>Не принимайте оплату повторно. Не очищайте данные браузера до отправки чеков.</p>`:"Все чеки отправлены"}
    ${list.map(row=>`<section class="fbox"><b>${esc(row.point)} · ${money(row.total)}</b>
      <p>${esc(App.dtt(row.args.p_confirmed))} · № ${esc(row.id.slice(0,8))}</p>
      <p>${row.error?esc(row.error):"Ожидает синхронизации"}</p>
      ${row.error?`<button class="btn" data-act="localReview" data-id="${esc(row.id)}">Сверка</button>`:""}
      <button class="btn sm" data-act="localCopy" data-id="${esc(row.id)}">Копия</button></section>`).join("")}
    </div><div class="acts">${list.length?'<button class="btn pri" data-act="localRetry">Повторить отправку</button>':""}<button class="btn" data-act="close">Закрыть</button></div>`);
};
// The operator can show this local record to a manager. No lookup or write.
ACT.localReview=id=>{
  const row=pending().find(r=>r.id===id&&r.error);
  if(!row)return ACT.localQueue();
  const {p,p_shift,p_confirmed}=row.args;
  const shift=App.byId("shifts",p_shift);
  const methods=p.p_payments.map(x=>esc(App.PAY[x.method]||x.method)+" · "+money(x.amount)).join("<br>");
  App.openModal(App.head("Сверка чека")+`<div id="localReview" style="overflow-wrap:anywhere">
    <div class="fbox"><b>Расчёт не подтверждён</b><p>${esc(row.error)}</p>
      Не принимайте оплату повторно. Покажите эти данные управляющему.</div>
    <div class="kv">
      <div><span>Точка и время на кассе</span><b>${esc(row.point)} · ${esc(App.dtt(p_confirmed))}</b></div>
      <div><span>Сумма и способ по чеку</span><b>${money(row.total)}</b>${methods}</div>
      <div><span>Исходная смена${shift?.num?" · № "+esc(shift.num):""}</span><b>${esc(p_shift)}</b></div>
      <div><span>Номер запроса</span><b>${esc(row.id)}</b></div>
    </div>
    <h3>Что сверить</h3>
    <p>Сравните журнал продаж с отчётом исходной смены. Совпадения суммы и времени недостаточно.</p>
    <p>${p.p_payments.some(x=>x.method==="cash")?"Для наличных проверьте пересчёт и расхождение. ":""}${p.p_payments.some(x=>x.method!=="cash")?"Для безналичной оплаты сверьте операцию с подтверждением банка.":""}</p>
    <p>Если продажа подтверждена, не оформляйте её заново. Если расчёта не было, зафиксируйте это при сверке. При сомнениях считайте оплату возможной.</p>
    <p>Резерв сохранён. Не очищайте данные кассы.</p>
  </div><div class="acts"><button type="button" class="btn pri" data-act="localQueue">К очереди чеков</button></div>`);
};
ACT.localRetry=async(_,btn)=>{
  if(disconnected())return App.toast("Дождитесь подключения к интернету");
  if(App.restoredPos)return App.resumeRegister();
  btn.disabled=true;
  try{await sync(true)}finally{btn.disabled=false}
};
function showCopy(row){
  const {p,p_confirmed}=row.args;
  const review=!!row.error;
  const lines=["Копия для покупателя · не фискальный чек",row.point,App.dtt(p_confirmed),"№ "+row.id,"",
    ...p.p_items.map((i,n)=>row.names[n]+" × "+i.qty+"   "+money((Math.round(i.price*100)*i.qty-Math.round(i.discount*100))/100)),
    p.p_discount?"Скидка "+money(p.p_discount):"","Итого "+money(row.total),
    ...p.p_payments.map(x=>App.PAY[x.method]+" "+money(x.amount)),
    row.change?"Сдача "+money(row.change):"","",review?"Нужна сверка · продажа не подтверждена в CRM":"Ожидает синхронизации"];
  App.openModal(App.head(review?"Нужна сверка":"Чек сохранён на устройстве")+`<pre class="receipt" id="localReceipt">${esc(lines.join("\n"))}</pre>
    <p>Не принимайте оплату повторно. ${review?"Сохраните данные на устройстве и передайте номер чека управляющему для сверки.":"После подключения проверьте отправку в CRM."}</p>
    <div class="acts"><button class="btn" data-act="localPrint">Печать копии</button>
    ${review?'<button class="btn pri" data-act="localQueue">К очереди чеков</button>':'<button class="btn pri" data-act="localNext">Следующий покупатель</button>'}</div>`);
}
ACT.localCopy=id=>{const row=pending().find(r=>r.id===id);if(row)showCopy(row)};
ACT.localNext=()=>{App.closeModal();$("#posQ")?.focus()};
ACT.localPrint=()=>window.print();
async function checkout(args,point,shift,total,change,cart){
  const id=App.uuid();
  const row={id,point:point.name,total,change,names:cart.map(i=>i.name+(i.serial?" "+i.serial:"")),
    args:{p_request:id,p_operator:App.me.id,p_point:point.id,p_shift:shift.id,p_confirmed:new Date().toISOString(),p:args}};
  busy=true;
  try{
    if(App.registerPin?.active()&&!await App.registerPin.validate())throw new Error("Проверьте смену");
    await reserve(row);
    if(offline()){
      if(!disconnected())setTimeout(()=>sync(),0);
      return {pending:row};
    }
    const result=await send(row);
    if(result.id)acknowledge(row);
    if(result.error){
      try{await finish(row)}
      catch(e){return {pending:row}}
      throw new Error(result.error);
    }
    if(result.id)refreshStock().catch(()=>App.toast("Нужно обновить остатки"));
    return result.id?result:{pending:row};
  }finally{busy=false}
}
App.localPos={start,interrupted,checkout,showCopy,notice,forShift,offline,resume:()=>{unreachable=false;if(pending().length||stale.size)return sync()},
  reconciled:ids=>pending().every(row=>row.error||ids.includes(row.id)),
  revision:()=>quantities,available:()=>ready,reserved:(wh,id)=>quantities.get(sku(wh,id))||0,held:id=>units.has(id)};
})();
