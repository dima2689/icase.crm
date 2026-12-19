/* iCase CRM v3 · Заказы поставщикам: черновик → отправлен → частично принят → принят. Приёмка по заказу, заказ из аналитики */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS}=App;
Object.assign(App.ui,{supTab:"prices",poSt:"open",_supUnifiedTabs:true});
const run=async(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;try{await fn()}catch(e){App.toast(e.message)}finally{if(btn&&document.body.contains(btn))btn.disabled=false}};
const POST={draft:["Черновик","mute"],sent:["Отправлен","info"],partial:["Частично принят","warn"],done:["Принят","ok"],cancelled:["Отменён","mute"]};
const pill=s=>`<span class="pill ${(POST[s]||[])[1]||""}">${esc((POST[s]||[s])[0])}</span>`;
const supName=id=>(App.byId("suppliers",id)||{}).name||"Без поставщика";
const lineCents=l=>Number.isSafeInteger(l.qty)&&l.qty>0&&l.qty<=2147483647?l.qty*App.amountCents(l.cost):NaN;
const orderCents=o=>o.lines.reduce((a,l)=>a+lineCents(l),0);
const display=c=>Number.isSafeInteger(c)?money(c/100):'—';
App.poSum=o=>orderCents(o)/100;
App.poLeft=o=>o.lines.reduce((a,l)=>a+Math.max(0,num(l.qty)-num(l.received)),0);
const isOpen=o=>["draft","sent","partial"].includes(o.status);
const late=o=>o.expectedDate&&["sent","partial"].includes(o.status)&&new Date(o.expectedDate)<new Date(new Date().toDateString());

/* вкладки в разделе «Поставщики» */
const base=VIEWS.suppliers.render,baseActs=VIEWS.suppliers.actions;
VIEWS.suppliers.actions=()=>App.ui.supTab==="po"?(App.can("stock")?'<button class="btn pri" data-act="poNew">+ Заказ поставщику</button>':""):baseActs();
VIEWS.suppliers.render=function(){
  const n=S.porders.filter(isOpen).length,lt=S.porders.some(late);
  return `<div class="tabs"><button type="button" class="tab ${App.ui.supTab!=="po"&&App.ui.spTab!=="suppliers"?"on":""}" data-act="supTab" data-id="prices">Прайсы <b>${(S.sprices||[]).length}</b></button><button type="button" class="tab ${App.ui.supTab==="po"?"on":""}" data-act="supTab" data-id="po">Заказы${n?` <b>${n}</b>`:""}${lt?' <span class="dot bad"></span>':""}</button><button type="button" class="tab ${App.ui.supTab!=="po"&&App.ui.spTab==="suppliers"?"on":""}" data-act="supTab" data-id="suppliers">Поставщики <b>${(S.suppliers||[]).length}</b></button>${VIEWS.pricing?'<a class="tab" href="#pricing">Анализ цен →</a>':""}</div>`
    +(App.ui.supTab==="po"?poList():base.call(this));
};
ACT.supTab=k=>{App.ui.supTab=k;if(k==="prices"||k==="suppliers")App.ui.spTab=k;if(App.ui.view!=="suppliers"){if(location.hash==="#suppliers")App.route();else location.hash="suppliers"}else App.render()};
function poList(){
  const u=App.ui,list=App.sortDesc(S.porders.filter(o=>u.poSt==="all"||(u.poSt==="open"?isOpen(o):o.status===u.poSt)));
  const sumOpen=S.porders.filter(o=>["sent","partial"].includes(o.status)).reduce((a,o)=>a+o.lines.reduce((b,l)=>b+Math.max(0,l.qty-l.received)*App.kopeks(l.cost),0),0)/100;
  return `<div class="chips rchips">${[["open","Активные"],["draft","Черновики"],["sent","Отправлены"],["partial","Частично"],["done","Приняты"],["all","Все"]].map(([k,l])=>`<button class="chip ${u.poSt===k?"on":""}" data-act="poSt" data-id="${k}">${l}</button>`).join("")}</div>
    ${sumOpen&&App.can("cost")?`<p class="muted">В пути от поставщиков: товара на ${money(sumOpen)}</p>`:""}
    <section class="card">${list.length?`<div class="flist">${list.map(o=>`<button class="frow" data-act="poOpen" data-id="${esc(o.id)}"><span class="fic">${App.ico(o.status==="done"?"check":"down","sm")}</span>
      <span class="cnm"><b>${esc(o.num)} · ${esc(supName(o.supplierId))} ${pill(o.status)}${late(o)?' <span class="pill bad">просрочен</span>':""}</b>
      <small>${o.lines.length} поз. · ${o.lines.reduce((a,l)=>a+l.qty,0)} шт${isOpen(o)&&o.status!=="draft"?" · осталось принять "+App.poLeft(o):""} · ${esc(App.whName(o.whId))}${o.expectedDate?" · ждём "+App.dt(o.expectedDate):""}</small></span>
      <span class="csum">${App.can("cost")?money(App.poSum(o)):""}</span></button>`).join("")}</div>`
      :`<div class="empty">Заказов нет. Создайте заказ вручную или в «Аналитика → Склад → Список к заказу» — CRM посчитает, сколько нужно, по скорости продаж.</div>`}</section>`;
}
ACT.poSt=k=>{App.ui.poSt=k;App.render()};

/* ---------- форма заказа ---------- */
let F=null;
ACT.poNew=(_,__,pre)=>{F=Object.assign({id:null,supplierId:"",whId:App.cashWh()||"",expectedDate:"",note:"",lines:[]},pre||{});draw()};
ACT.poOpen=id=>{const o=App.byId("porders",id);if(!o)return;if(o.status==="draft"&&App.can("stock")){F={id:o.id,num:o.num,supplierId:o.supplierId,whId:o.whId,expectedDate:o.expectedDate,note:o.note,lines:o.lines.map(l=>({productId:l.productId,qty:l.qty,cost:l.cost}))};return draw()}
  view(o)};
function draw(){
  const cost=App.can("cost"),tot=orderCents(F);
  const html=App.head(F.id?"Заказ "+esc(F.num):"Новый заказ поставщику")+`<div class="form">
      ${App.fld("poSup","Поставщик",App.sel("poSup",[["","— выберите —"],...S.suppliers.map(s=>[s.id,s.name])],F.supplierId))}
      ${App.fld("poWh","Склад приёмки",App.sel("poWh",[["","Без привязки"],...App.whOpts()],F.whId))}
      ${App.fld("poDate","Ожидаем поставку",App.inp("poDate",F.expectedDate||"","date"))}
      ${App.fld("poNote","Комментарий",App.inp("poNote",F.note||"","text","Условия, оплата, контакт"))}</div>
    <div class="fld addrow"><input id="poQ" type="search" placeholder="Товар, артикул, ШК" autocomplete="off" aria-label="Товар"><div id="poBox" class="pick" hidden></div></div>
    <div class="tbl-wrap"><table class="potbl nostack"><thead><tr><th>Товар</th><th class="n">Свободно</th><th class="n">Кол-во</th>${cost?'<th class="n">Цена закупки</th><th class="n">Сумма</th>':""}<th></th></tr></thead><tbody>
      ${F.lines.map((l,i)=>{const p=App.byId("products",l.productId)||{};const o=(App.offersFor?App.offersFor(p):[]).filter(x=>x.price>0&&(!F.supplierId||x.supplierId===F.supplierId))[0];
        return `<tr class="po-item"><td>${esc(p.name||"—")}${o&&cost&&App.moneyDiff(o.price,l.cost)!==0?`<small class="muted"> · в прайсе ${money(o.price)}</small>`:""}</td><td class="n" data-label="Свободно">${App.isServiceWarehouse(F.whId)?App.qtyIn(p,F.whId):App.freeQty(p,F.whId)}</td>
        <td class="n" data-label="Количество"><input class="poq" data-i="${i}" data-k="qty" type="number" inputmode="numeric" min="1" value="${esc(l.qty??'')}" aria-label="Количество"></td>
        ${cost?`<td class="n" data-label="Цена закупки, ₽">${App.inp('poCost'+i,l.cost??'','money','0,00',`class="poq" data-i="${i}" data-k="cost" aria-label="Цена закупки, ₽"`)}</td><td class="n" data-label="Сумма" data-po-line="${i}">${display(lineCents(l))}</td>`:""}
        <td><button class="btn sm ghost" data-act="poDel" data-id="${i}" aria-label="Убрать">${App.ico("x","sm")}</button></td></tr>`}).join("")||`<tr><td colspan="6" class="muted">Добавьте товары поиском выше</td></tr>`}
    </tbody></table></div>
    ${cost&&F.lines.length?`<div class="total"><span>Итого</span><b id="poTotal" aria-live="polite">${display(tot)}</b></div>`:""}
    <div class="acts">${F.id?`<button class="btn danger" data-act="poDelete">Удалить</button>`:""}<button class="btn" data-act="poSave" data-id="draft">Сохранить черновик</button><button class="btn pri" data-act="poSave" data-id="sent">Отправлен поставщику</button></div>`;
  if($("#modal").innerHTML&&$("#poQ"))App.redrawModal(html);else App.openModal(html,{wide:true});
  $("#poWh").onchange=()=>{keep();draw()};
  App.productPicker("poQ","poBox",{allowCreate:true,wh:()=>F.whId,filterProduct:App.isServiceWarehouse(F.whId)?App.eligibleServicePart:App.retailProduct,showCost:cost,onPick:p=>{const ex=F.lines.find(l=>l.productId===p.id);if(ex)ex.qty=num(ex.qty)+1;else{const o=(App.offersFor?App.offersFor(p):[]).filter(x=>x.price>0&&(!F.supplierId||x.supplierId===F.supplierId))[0];F.lines.push({productId:p.id,qty:1,cost:o?o.price:num(p.cost)})}keep();draw();setTimeout(()=>{const q=$("#poQ");if(q)q.focus()},0)}});
  document.querySelectorAll(".poq").forEach(el=>el.addEventListener("input",()=>{
    F.lines[+el.dataset.i][el.dataset.k]=el.dataset.k==='cost'?el.value:el.value===""?null:el.valueAsNumber;
    const row=F.lines[+el.dataset.i],sum=$('[data-po-line="'+el.dataset.i+'"]');
    if(sum)sum.textContent=display(lineCents(row));
    if($("#poTotal"))$("#poTotal").textContent=display(orderCents(F));
  }));
  const sp=$("#poSup");if(sp)sp.addEventListener("change",()=>{keep();draw()});
}
const keep=()=>{const V=App.val;if(!$("#poSup"))return;F.supplierId=V("poSup");F.whId=V("poWh");F.expectedDate=V("poDate");F.note=V("poNote")};
ACT.poDel=i=>{keep();F.lines.splice(+i,1);draw()};
ACT.poSave=(st,btn)=>run(btn,async()=>{keep();
  if(!F.supplierId)throw new Error("Выберите поставщика");if(!F.lines.length)throw new Error("Добавьте товары");
  if(App.isServiceWarehouse(F.whId)&&F.lines.some(l=>!App.eligibleServicePart(App.byId("products",l.productId))))
    throw new Error("Выберите склад магазина для устройств и серийных товаров");
  if(!App.can('stock'))throw new Error('Нет права сохранять заказ');
  if(!Number.isSafeInteger(orderCents(F)))
    throw new Error("Проверьте целое количество и цену каждой позиции");
  const row={supplier_id:F.supplierId,wh_id:F.whId||null,expected_date:F.expectedDate||null,note:F.note||null,status:st};
  const lines=F.lines.map(l=>({product_id:l.productId,qty:l.qty,cost:App.amountCents(l.cost)/100}));
  if(!F.id)row.request_id=F.requestId||(F.requestId=App.uuid());
  const id=await App.api.rpc("save_purchase_order",{p_id:F.id,p_head:row,p_lines:lines});
  await App.reload(["porders"]);App.toast(st==="sent"?"Заказ отправлен — распечатайте или скопируйте его для поставщика":"Черновик сохранён");
  App.ui.supTab="po";App.closeModal();if(App.ui.view!=="suppliers")location.hash="suppliers";else App.render();
  if(st==="sent")view(App.byId("porders",id));
});
ACT.poDelete=(_,btn)=>{if(!App.confirm2(btn,"Удалить черновик? Ещё раз"))return;run(btn,async()=>{await App.api.remove("purchase_orders",F.id);await App.reload(["porders"]);App.closeModal();App.toast("Удалено")})};

/* ---------- просмотр заказа ---------- */
function view(o){if(!o)return;const cost=App.can("cost"),s=App.byId("suppliers",o.supplierId)||{};
  const docs=S.docs.filter(d=>d.poId===o.id);
  App.openModal(App.head(esc(o.num)+" · "+esc(supName(o.supplierId)),pill(o.status))+`
    <div class="kv"><div><span>Склад</span><b>${esc(App.whName(o.whId))}</b></div><div><span>Ожидаем</span><b>${o.expectedDate?App.dt(o.expectedDate):"—"}</b></div>
      ${s.phone||s.contact?`<div><span>Контакт</span><b>${esc([s.contact,s.phone].filter(Boolean).join(" · "))}</b></div>`:""}${o.note?`<div><span>Комментарий</span><b>${esc(o.note)}</b></div>`:""}</div>
    <div class="tbl-wrap"><table><thead><tr><th>Товар</th><th class="n">Заказано</th><th class="n">Принято</th>${cost?'<th class="n">Цена</th><th class="n">Сумма</th>':""}</tr></thead><tbody>
      ${o.lines.map(l=>`<tr><td>${esc((App.byId("products",l.productId)||{}).name||"—")}</td><td class="n">${l.qty}</td><td class="n ${l.received>=l.qty?"okc":l.received?"":"muted"}">${l.received}</td>${cost?`<td class="n">${money(l.cost)}</td><td class="n">${money(l.qty*l.cost)}</td>`:""}</tr>`).join("")}</tbody></table></div>
    ${cost?`<div class="total"><span>Итого</span><b>${money(App.poSum(o))}</b></div>`:""}
    ${docs.length?`<p class="muted">Приёмки по заказу: ${docs.map(d=>`<a href="#" data-act="openDoc" data-id="${esc(d.id)}">${esc(d.num)}</a>`).join(", ")}</p>`:""}
    <div class="acts">
      <button class="btn" data-act="poPrint" data-id="${o.id}">Печать</button><button class="btn" data-act="poCopy" data-id="${o.id}">Скопировать текст</button>
      ${App.can("stock")&&isOpen(o)?`<button class="btn danger" data-act="poCancel" data-id="${o.id}">Отменить</button>`:""}
      ${App.can("stock")&&o.status==="partial"?`<button class="btn" data-act="poClose" data-id="${o.id}">Закрыть без остатка</button>`:""}
      ${App.can("stock")&&["sent","partial"].includes(o.status)?`<button class="btn pri" data-act="poReceive" data-id="${o.id}">Принять товар по заказу</button>`:""}
    </div>`,{wide:true})}
const txt=o=>`Заказ ${o.num} от ${App.settings().shopName||"iCase"}\n`+o.lines.map((l,i)=>{const p=App.byId("products",l.productId)||{};return `${i+1}. ${p.name}${App.skuShow(p.sku)?" (арт. "+App.skuShow(p.sku)+")":""} — ${l.qty} шт`}).join("\n")+(o.expectedDate?`\nНужно к ${App.dt(o.expectedDate)}`:"")+(o.note?`\n${o.note}`:"");
ACT.poCopy=id=>ACT.copyTxt(txt(App.byId("porders",id)));
ACT.poPrint=id=>{const o=App.byId("porders",id),st=App.settings(),cost=App.can("cost");
  App.printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(o.num)}</title><style>@page{size:A4;margin:14mm}body{font:11pt Arial,sans-serif}h1{font-size:16pt;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #bbb;padding:5px 7px;text-align:left}.n{text-align:right}</style></head><body>
  <h1>Заказ поставщику ${esc(o.num)}</h1><div>${esc(st.shopName||"iCase")}${st.inn?" · ИНН "+esc(st.inn):""} → <b>${esc(supName(o.supplierId))}</b> · ${App.dt(o.createdAt)}${o.expectedDate?" · поставка к "+App.dt(o.expectedDate):""}</div>
  <table><tr><th>№</th><th>Товар</th><th>Артикул</th><th class="n">Кол-во</th>${cost?'<th class="n">Цена</th><th class="n">Сумма</th>':""}</tr>${o.lines.map((l,i)=>{const p=App.byId("products",l.productId)||{};return `<tr><td>${i+1}</td><td>${esc(p.name)}</td><td>${esc(p.sku||p.barcode||"")}</td><td class="n">${l.qty}</td>${cost?`<td class="n">${money(l.cost)}</td><td class="n">${money(l.qty*l.cost)}</td>`:""}</tr>`}).join("")}
  ${cost?`<tr><td colspan="5"><b>Итого</b></td><td class="n"><b>${money(App.poSum(o))}</b></td></tr>`:""}</table>${o.note?`<p>${esc(o.note)}</p>`:""}</body></html>`)};
ACT.poCancel=(id,btn)=>{if(!App.confirm2(btn,"Отменить заказ? Ещё раз"))return;run(btn,async()=>{await App.api.update("purchase_orders",id,{status:"cancelled"});await App.reload(["porders"]);App.closeModal();App.toast("Заказ отменён")})};
ACT.poClose=(id,btn)=>run(btn,async()=>{await App.api.update("purchase_orders",id,{status:"done"});await App.reload(["porders"]);App.closeModal();App.toast("Заказ закрыт")});
ACT.poReceive=(id,btn)=>{const o=App.byId("porders",id);
  if(!o||!["sent","partial"].includes(o.status))return App.toast("Заказ недоступен для приёмки");
  if(!App.rcvLoad||!App.rcvCanReplace)return App.toast("Раздел приёмки недоступен");
  const lines=o.lines.filter(l=>l.qty>num(l.received)).map(l=>({productId:l.productId,qty:l.qty-num(l.received),cost:l.cost}));
  if(!lines.length)return App.toast("Все позиции заказа уже приняты");
  if(!App.rcvCanReplace(btn))return;
  App.rcvLoad({wh:o.whId,supplierId:o.supplierId,poId:o.id,invoice:"",note:"По заказу "+o.num,lines});App.closeModal();location.hash="receive";App.toast("Остаток заказа в приёмке — проверьте количество и проведите")};

/* ---------- заказ из аналитики ---------- */
// Persist only a digest and request IDs. An interrupted tab can retry after
// reload without storing supplier prices or a copy of the catalogue.
const volatileRequests=new Map();
async function planRequest(orders,point){
  const content=JSON.stringify([App.me.id,point,orders]);
  if(!globalThis.crypto?.subtle){
    if(!volatileRequests.has(content))volatileRequests.set(content,orders.map(()=>App.uuid()));
    return {ids:volatileRequests.get(content),clear:()=>volatileRequests.delete(content)};
  }
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content));
  const key='icase_po_batch:'+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  try{
    const ids=JSON.parse(sessionStorage.getItem(key))||orders.map(()=>App.uuid());
    if(!Array.isArray(ids)||ids.length!==orders.length||new Set(ids).size!==orders.length)throw Error();
    sessionStorage.setItem(key,JSON.stringify(ids));
    return {ids,clear:()=>sessionStorage.removeItem(key)};
  }catch{throw new Error('Не удалось сохранить номер запроса. Проверьте доступ к памяти браузера')}
}
App.purchaseWarehouse=(point='')=>{
  if(!point)return App.cashWh();
  const pt=App.byId('points',point);
  if(!pt||pt.active===false)return null;
  return App.posWarehouse(pt)||App.whs().find(w=>w.pointId===point&&App.saleWh(w.id))?.id;
};
App.poFromNeeds=async function(rows,point='',expectedWh){
  if(!App.can('stock')||!App.can('cost'))throw new Error('Нет доступа к закупкам');
  const whId=App.purchaseWarehouse(point);
  if(!whId)throw new Error('Нет действующего склада для приёмки');
  if(expectedWh!==undefined&&expectedWh!==whId)throw new Error('Склад приёмки изменился. Проверьте заказ');
  const by={};rows.filter(r=>r.need>0).forEach(r=>{
    const o='offer' in r?r.offer:App.offersFor?.(r.p).find(x=>x.price>0);
    const sid=o?.supplierId||'';
    (by[sid]??=[]).push({productId:r.p.id,qty:Math.ceil(r.need),cost:r.cents!=null?r.cents/100:o?.price??num(r.p.cost)});
  });
  const groups=Object.entries(by);if(!groups.length)throw new Error("Заказывать нечего");
  if(groups.length===1&&!groups[0][0]){App.closeModal();ACT.poNew(null,null,{whId,lines:groups[0][1]});return}
  const orders=groups.filter(([sid])=>sid).map(([sid,lines])=>({
    p_id:null,p_head:{supplier_id:sid,wh_id:whId||null,status:'draft'},
    p_lines:lines.map(l=>({product_id:l.productId,qty:l.qty,cost:l.cost})).sort((a,b)=>a.product_id.localeCompare(b.product_id))
  })).sort((a,b)=>a.p_head.supplier_id.localeCompare(b.p_head.supplier_id));
  const {clear,ids}=await planRequest(orders,point),n=orders.length;
  orders.forEach((o,i)=>o.p_head.request_id=ids[i]);
  let error;
  try{
    if(n===1)await App.api.rpc('save_purchase_order',orders[0]);
    else await App.api.rpc('save_purchase_drafts',{p_orders:orders});
  }catch(e){
    if(!e.transport&&!/уже сохранён|gateway|502|503|504|timeout|aborted/i.test(e.message))throw e;
    error=e;
  }
  if(!await App.reload(['porders']))throw error||new Error('Черновики сохранены. Обновите список заказов');
  if(error&&!ids.every(id=>App.byId('porders',id)))throw error;
  clear();
  App.closeModal();App.ui.supTab="po";App.ui.poSt="draft";location.hash="suppliers";if(App.ui.view==="suppliers")App.render();
  const rest=by[""];App.toast(`Создано черновиков: ${n}`+(rest?` · Выберите поставщика для остальных позиций`:""));
  if(rest)ACT.poNew(null,null,{whId,lines:rest});
};
})();
