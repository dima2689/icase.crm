/* iCase CRM v3 · раздел «Печать»: ценники, конфигуратор ценников, редактор товарного чека */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
TITLES.print="Печать";
const LS=(k,v)=>{try{if(v===undefined)return JSON.parse(localStorage.getItem(k)||"null");localStorage.setItem(k,JSON.stringify(v))}catch(e){return null}};
Object.assign(App.ui,{tagSel:null,tagGuide:[],printTab:"tags",tagQ:"",tagTpl:LS("icase_tagtpl")||"dev70",tagQueue:LS("icase_tagq")||[],tagPick:new Set(),tagEdit:null,docFormType:"receipt",docEdit:null,docEditType:null,docPrev:"a4",docPrevBlank:false,docFocusField:null});
// Keep retail and service label queues apart, even for a shared SKU.
let queueWh="",receiptWh="";
const queueKey=()=>queueWh?"icase_service_tags_"+queueWh:"icase_tagq";
function selectQueue(wh){
  if(queueWh===wh)return;
  queueWh=wh;
  App.ui.tagQueue=LS(queueKey())||[];
  App.ui.tagQ="";
}
App.tagReceiptWarehouse=wh=>{
  receiptWh=App.isServiceWarehouse(wh)&&App.can("stock")?wh:"";
  selectQueue(receiptWh);
};
ACT.shopLabels=()=>{App.tagReceiptWarehouse("");App.render()};
const saveQueue=()=>LS(queueKey(),App.ui.tagQueue);
const run=async(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;try{await fn()}catch(e){App.toast(e.message)}finally{if(btn&&document.body.contains(btn))btn.disabled=false}};
const canTpl=()=>App.can("price")||App.can("settings");

const TABS=()=>[["tags","Ценники",true],["tagtpl","Шаблоны",canTpl(),"Шаблоны ценников"],["doctpl","Документы",canTpl(),"Документы для печати"]].filter(t=>t[2]);
VIEWS.print={
  ownSearch:true,
  render(){
    if(App.ws==="pos"||!App.can("stock")||!App.isServiceWarehouse(receiptWh))receiptWh="";
    selectQueue(App.ws==="service"?App.serviceWh()||"":receiptWh);
    if(App.ui.printTab==="receipt")App.ui.printTab="doctpl";
    if(!TABS().some(t=>t[0]===App.ui.printTab))App.ui.printTab="tags";
    const t=App.ui.printTab;
    return `<div class="tabs">${TABS().map(([k,l,,label=l])=>`<button class="tab ${t===k?"on":""}" data-act="printTab" aria-label="${label}" data-id="${k}">${l}</button>`).join("")}</div>
    <div data-nodirty>${{tags,tagtpl,doctpl}[t]()}</div>`;
  },
  after(){updatePreview()}
};
ACT.printTab=k=>{App.ui.printTab=k==="receipt"?"doctpl":k;if(App.ui.view!=="print")location.hash="print";else App.render()};

/* ---------- очередь ценников ---------- */
const printCategory=p=>queueWh?App.serviceStock.categoryName(p):App.catName(p);
const printable=p=>queueWh||App.ws==="service"?App.servicePart(p,queueWh):App.retailProduct(p);
const queueItems=()=>App.ui.tagQueue.map((q,i)=>({q,i,p:App.byId("products",q.id)})).filter(x=>printable(x.p));
const qtyHere=p=>{if(queueWh)return App.qtyIn(p,queueWh);const pt=App.point();return pt&&pt.cashWh?App.qtyIn(p,pt.cashWh):App.retailQty(p)};
App.tagsAdd=ids=>addToQueue(ids);
/* этикетки после приёмки: устройства — только принятые экземпляры, остальное — по одной */
App.tagsAddUnits=(ids,units)=>{[...new Set(ids)].forEach(id=>{const p=App.byId("products",id);if(!p)return;const uids=p.trackSerial?units.filter(u=>u.productId===id).map(u=>u.id):null;
  const q=App.ui.tagQueue.find(x=>x.id===id),it={id,copies:1,perUnit:true};if(uids&&uids.length)it.unitIds=uids;if(q)Object.assign(q,it);else App.ui.tagQueue.push(it)});saveQueue()};
App.tagsForReceipt=(lines,units)=>{
  const quantities=new Map();
  for(const line of lines)quantities.set(line.id,(quantities.get(line.id)||0)+line.qty);
  for(const [id,qty] of quantities){
    const p=App.byId("products",id);
    if(!p)continue;
    // Keep batches within the print editor's existing per-line limit.
    App.ui.tagQueue=App.ui.tagQueue.filter(q=>q.id!==id);
    if(p.trackSerial){
      const ids=units.filter(u=>u.productId===id).map(u=>u.id);
      if(ids.length)App.ui.tagQueue.push({id,copies:1,perUnit:true,unitIds:ids});
      else App.toast("Для "+p.name+" не найдены принятые экземпляры");
    }else{
      for(let rest=qty;rest>0;rest-=200)App.ui.tagQueue.push({id,copies:Math.min(200,rest),perUnit:false});
    }
  }
  saveQueue();
};
function addToQueue(ids){
  if(App.ui.view!=="print"&&App.ws!=="service")App.tagReceiptWarehouse("");
  let n=0;ids.forEach(id=>{if(!App.ui.tagQueue.some(q=>q.id===id)){App.ui.tagQueue.push({id,copies:1});n++}});saveQueue();return n;
}
ACT.tagPick=id=>{const s=App.ui.tagPick;s.has(id)?s.delete(id):s.add(id);App.syncTagPick()};
ACT.tagPickAll=()=>{const ids=App.ui.stockShown||[],s=App.ui.tagPick,all=ids.length&&ids.every(i=>s.has(i));ids.forEach(i=>all?s.delete(i):s.add(i));App.syncTagPick()};
ACT.tagsFromPick=()=>{const n=addToQueue([...App.ui.tagPick]);App.ui.tagPick.clear();App.ui.printTab="tags";location.hash="print";if(n)App.toast("Добавлено в ценники: "+n)};
ACT.tagOne=id=>{
  addToQueue([id]);
  const p=App.byId("products",id),q=App.ui.tagQueue.find(x=>x.id===id);
  if(p?.trackSerial&&q&&!unitsForTags(p,q).length){q.perUnit=false;saveQueue()}
  App.closeModal();App.ui.printTab="tags";location.hash="print";App.toast("Товар добавлен в ценники");
};
ACT.tagAdd=id=>{addToQueue([id]);App.ui.tagQ="";App.render()};
ACT.tagAddFound=()=>{addToQueue(found().map(p=>p.id));App.ui.tagQ="";App.render()};
ACT.tagDel=i=>{App.ui.tagQueue.splice(+i,1);saveQueue();App.render()};
ACT.tagClear=()=>{App.ui.tagQueue=[];saveQueue();App.render()};
const copyCount=v=>Math.max(0,Math.min(200,Math.floor(num(v))));
ACT.tagByStock=()=>{queueItems().forEach(({q,p})=>{
  const qty=copyCount(qtyHere(p));q.copies=p.trackSerial&&q.perUnit!==false?Math.min(qty,1):qty;
});saveQueue();App.render()};
ACT.tagOnes=()=>{queueItems().forEach(({q})=>q.copies=1);saveQueue();App.render()};
const unitsForTags=(p,q)=>{if(q&&q.unitIds&&q.unitIds.length)return q.unitIds.map(id=>App.byId("units",id)).filter(Boolean);const pt=App.point(),here=pt&&pt.cashWh?App.unitsOf(p.id,{wh:pt.cashWh}):[];return here.length?here:App.unitsOf(p.id)};
const asUnit=(p,u)=>Object.assign({},p,{uattrs:u.attrs||{},serial:App.unitCode(u),unitBarcode:App.unitCode(u),batteryHealth:u.batteryHealth!=null&&u.batteryHealth!==""?u.batteryHealth:p.batteryHealth,condition:u.condition||p.condition,kit:u.kit||p.kit,price:App.unitPrice(u,p)});
const thermalTemplates=()=>App.tagTemplates().filter(t=>t.media==="label");
ACT.thermalTag=id=>{
  const p=App.byId("products",id);if(!p)return;
  const templates=thermalTemplates(),last=LS("icase_thermaltpl"),selected=templates.some(t=>t.id===last)?last:(p.trackSerial?"unit58":"label40");
  const units=p.trackSerial?App.unitsOf(id):[];
  App.openModal(App.head("Термоэтикетка")+`<p><b>${esc(p.name)}</b></p><div class="form">
    ${App.fld("thermalTpl","Шаблон",App.sel("thermalTpl",templates.map(t=>[t.id,t.name.replace(/ \(термопринтер\)$/,"")]),selected),"full")}
    ${units.length?App.fld("thermalUnit","Экземпляр",App.sel("thermalUnit",[["","Общая этикетка товара"],...units.map(u=>[u.id,`${App.unitCode(u)} · ${App.whName(u.whId)}`])],units.length===1?units[0].id:""),"full"):""}
    ${App.fld("thermalCopies","Копий",App.inp("thermalCopies","1","number","",'min="1" max="200"'))}
    </div><details><summary>Если принтер не отображается</summary>
      <ul class="muted"><li>Wi‑Fi — подключите принтер и устройство к одной сети.</li><li>Bluetooth — подключите принтер и включите совместимую службу печати.</li><li>USB — подключите кабель и установите драйвер или службу печати производителя.</li></ul></details>
    <div class="acts"><button type="button" class="btn" data-act="openProduct" data-id="${esc(id)}">К товару</button><button type="button" class="btn pri" data-act="thermalTagPreview" data-id="${esc(id)}">Предпросмотр печати</button></div>`);
};
ACT.thermalTagPreview=id=>{
  const p=App.byId("products",id),t=thermalTemplates().find(x=>x.id===App.val("thermalTpl"));if(!p||!t)return;
  const copies=num(App.val("thermalCopies"));
  if(!Number.isInteger(copies)||copies<1||copies>200)return App.toast("Укажите тираж от 1 до 200 целых копий");
  const uid=App.val("thermalUnit"),unit=uid&&App.unitsOf(id).find(u=>u.id===uid);
  if(uid&&!unit)return App.toast("Экземпляр больше не в наличии. Откройте настройки этикетки заново");
  LS("icase_thermaltpl",t.id);
  App.printHtml(App.tagsHtml([{p:unit?asUnit(p,unit):p,copies}],t),{printLabel:"Выбрать принтер и печатать"});
};
function printList(){return queueItems().flatMap(({q,p})=>{
  const copies=copyCount(q.copies);if(!copies)return [];
  return p.trackSerial&&q.perUnit!==false?unitsForTags(p,q).map(u=>({p:asUnit(p,u),copies})):[{p,copies}];
})}
ACT.tagUnitMode=i=>{const q=App.ui.tagQueue[+i];if(q){q.perUnit=q.perUnit===false;saveQueue();App.render()}};
ACT.tagPrint=()=>{const list=printList();if(!list.length)return App.toast("Нет этикеток для печати");
  const t=App.tagTemplate(App.ui.tagTpl),error=sizeError(t);if(error)return App.toast(error);
  App.printHtml(App.tagsHtml(list,t))};
function found(){
  const q=App.ui.tagQ.trim().toLowerCase();if(!q)return [];const w=q.split(/\s+/);
  return S.products.filter(p=>printable(p)&&!p.archived&&w.every(x=>[p.name,p.sku,p.barcode,p.serial,p.model,printCategory(p),App.unitCodes(p.id)].join(" ").toLowerCase().includes(x)));
}
const plural=(n,f=["ценник","ценника","ценников"])=>{const a=n%10,b=n%100;return a===1&&b!==11?f[0]:a>=2&&a<=4&&(b<12||b>14)?f[1]:f[2]};
const tagCount=n=>n+" "+plural(n);
const tagSummary=n=>n?tagCount(n)+" · "+App.tagTemplate(App.ui.tagTpl).name:"Укажите количество копий";
function tags(){
  const items=queueItems(),total=printList().reduce((a,x)=>a+num(x.copies),0),res=found();
  return `<div class="pgrid pset">
  <section class="card"><div class="card-h"><h2>Что печатаем</h2>${items.length?`<span class="pill">${items.length} ${plural(items.length,["товар","товара","товаров"])} · <span id="tagCount">${tagCount(total)}</span></span>`:""}</div>
    ${queueWh?`<p>${esc(App.whName(queueWh))} ${App.ws!=="service"?'<button class="btn sm" data-act="shopLabels">К ценникам магазина</button>':""}</p>`:""}
    <div class="tsec"><input type="search" id="tagQ" class="wide" placeholder="Название, штрихкод, IMEI" value="${esc(App.ui.tagQ)}" data-filter="tagQ" aria-label="Поиск товара">
    ${res.length?`<div class="list-mini tgap">${res.slice(0,8).map(p=>`<button data-act="tagAdd" data-id="${esc(p.id)}"><span>${esc(p.name)}<small>${esc(printCategory(p))} · остаток ${queueWh?qtyHere(p):App.retailQty(p)}</small></span><b>${money(p.price)}</b></button>`).join("")}</div>
      ${res.length>1?`<div class="tgap"><button class="btn sm" data-act="tagAddFound">Добавить все найденные (${res.length})</button></div>`:""}`:App.ui.tagQ?'<p class="muted">Ничего не найдено</p>':""}
    </div>
    ${items.length?`<div class="tsec"><div class="tbl-wrap"><table class="tagtbl"><thead><tr><th>Товар</th><th class="n">Цена</th><th class="n">Остаток</th><th class="n">Копий</th><th></th></tr></thead><tbody>
      ${items.map(({q,p,i})=>`<tr><td><b>${esc(p.name)}</b><span class="sub">${esc([p.memory,p.color,p.condition].filter(Boolean).join(" · "))}</span>${p.trackSerial?`<label class="unitmode"><input type="checkbox" data-act="tagUnitMode" data-id="${i}" ${q.perUnit!==false?"checked":""}> ${q.unitIds&&q.unitIds.length?"принятые":"по экземплярам"}: ${unitsForTags(p,q).length} шт.<small>свои IMEI, АКБ и цена</small></label>`:""}</td><td class="n">${money(p.price)}</td><td class="n">${App.ws==="service"?qtyHere(p):qtyHere(p)||App.retailQty(p)}</td>
        <td class="n"><input type="number" min="0" max="200" value="${num(q.copies)}" id="tagCopies${i}" data-tagcopy="${i}" aria-label="Копий" style="width:70px"></td><td class="n"><button class="btn sm ghost" data-act="tagDel" data-id="${i}" aria-label="Убрать">${App.ico("x","sm")}</button></td></tr>`).join("")}
      </tbody></table></div>
      <div class="chips tgap"><button class="btn sm" data-act="tagByStock">Копий по остатку на точке</button><button class="btn sm" data-act="tagOnes">По одному</button><button class="btn sm danger" data-act="tagClear">Очистить</button></div></div>`
      :'<div class="tsec"><div class="empty"><a class="btn" href="#stock">Выбрать товары со склада</a></div></div>'}
  </section>
  <section class="card"><div class="card-h"><h2>Шаблон</h2></div>
    <div class="tsec">${App.sel("tagTplSel",App.tagTemplates().map(t=>[t.id,t.name+(t.builtin?"":" · свой")]),App.ui.tagTpl,'data-filter-sel="tagTpl" aria-label="Шаблон ценника"')}
    <div class="prevbox tgap"><iframe id="tagPrev" title="Предпросмотр ценников"></iframe></div>
    <div class="printbar"><span class="muted" id="tagSummary" aria-live="polite">${items.length?esc(tagSummary(total)):"Добавьте товары"}</span>
      <button class="btn pri" data-act="tagPrint" id="tagPrintBtn" ${total?"":"disabled"}>Печать${total?" · "+total+" шт.":""}</button></div></div>
  </section></div>
  ${items.length?`<div class="printfab"><button class="btn pri" data-act="tagPrint" ${total?"":"disabled"}>Печать${total?" · "+total+" шт.":""}</button></div>`:""}`;
}

/* ---------- конструктор ценников: холст с блоками ---------- */
const SIZES={tags:[[58,40],[70,50],[100,70],[105,74],[148,105]],labels:[[30,20],[40,25],[43,25],[40,30],[58,30],[58,40],[58,60]]};
const LIM={min:10,max:297},SHEET={w:194,h:281}; // A4 минус поля 8 мм
const sizeTxt=v=>String(+num(v).toFixed(1)).replace(".",",");
const MM=3.7795;
const SW=["#000000","#ffffff","#d70015","#ff9500","#ffcc00","#1f9d55","#0a6cff","#8e8e93"];
function tagDraft(){if(!App.ui.tagEdit)App.ui.tagEdit=App.tagNorm(App.tagTemplate(App.ui.tagTpl));return App.ui.tagEdit}
const sampleProduct=()=>{const q=queueItems()[0];let p=q?q.p:
  S.products.find(p=>printable(p)&&!p.archived&&p.serial&&num(p.price))||S.products.find(p=>printable(p)&&!p.archived&&num(p.price))||
    App.ws==="service"&&{id:"demo",name:"Шлейф дисплея",price:1500,barcode:"4600000000017"}||
    {id:"demo",name:"iPhone 14 128 ГБ",model:"iPhone 14",memory:"128 ГБ",color:"синий",condition:"Б/у",batteryHealth:89,kit:"Коробка, кабель",serial:"350000000000001",sku:"IP14-128",barcode:"4600000000017",price:47500,warrantyMonths:App.settings().deviceWarrantyMonths||0};
  // старая цена для примера, если у товара её нет
  if(!(num(p.oldPrice)>num(p.price)))p=Object.assign({},p,{oldPrice:Math.round(num(p.price)*1.12/100)*100,_demoOld:true});
  return p};
const swatches=(attr,cur,none)=>`<div class="sw">${none?`<button class="swb none ${!cur?"on":""}" data-act="${attr}" data-id="" title="Без фона"></button>`:""}${SW.map(c=>`<button class="swb ${String(cur).toLowerCase()===c?"on":""}" style="background:${c}" data-act="${attr}" data-id="${c}" title="${c}"></button>`).join("")}<input type="color" value="${cur||"#000000"}" data-tbcolor="${attr}" aria-label="Свой цвет"></div>`;
const sizeChips=(list,t)=>list.map(([w,h])=>`<button class="btn sm ${num(t.w)===w&&num(t.h)===h?"pri":""}" data-act="tagSize" data-id="${w}x${h}">${sizeTxt(w)}×${sizeTxt(h)}</button>`).join("");
const mySizes=()=>{const all=[...SIZES.tags,...SIZES.labels].map(s=>s.join("x")),out=[];
  for(const x of (App.settings().tagTemplates||[])){const k=num(x.w)+"x"+num(x.h);if(num(x.w)&&num(x.h)&&!all.includes(k)&&!out.some(o=>o.join("x")===k))out.push([num(x.w),num(x.h)])}return out};
function sizeError(t){const w=num(t.w),h=num(t.h);
  if(w<LIM.min||h<LIM.min)return `Минимум ${LIM.min} мм по каждой стороне`;
  if(w>LIM.max||h>LIM.max)return `Максимум ${LIM.max} мм по каждой стороне`;
  if(t.media==="sheet"&&(w>SHEET.w||h>SHEET.h))return `Не помещается на лист A4 (до ${SHEET.w}×${SHEET.h} мм). Уменьшите размер или выберите термопринтер`;
  return "";
}
function sizeWarn(t){const error=sizeError(t);if(error)return esc(error);const w=num(t.w),h=num(t.h);
  if(t.media==="sheet"){
    const g=t.gap==null?1:num(t.gap),n=Math.max(1,Math.floor((SHEET.w+g)/(w+g)))*Math.max(1,Math.floor((SHEET.h+g)/(h+g)));return `<span class="ok">На листе A4: ${n} шт.</span>`}
  return `<span class="ok">В настройках термопринтера задайте этикетку ${sizeTxt(w)}×${sizeTxt(h)} мм</span>`}
function tagtpl(){
  const t=tagDraft(),f=t.fields||{},st=App.settings();
  const inp=(k,lab,type="text",extra="",cls="")=>App.fld("tc_"+k,lab,`<input id="tc_${k}" type="${type}" value="${esc(t[k]==null?"":t[k])}" data-tcfg="${k}" ${extra}>`,cls);
  const opt=(k,lab,list,cls="")=>App.fld("tc_"+k,lab,`<select id="tc_${k}" data-tcfg="${k}">${list.map(([v,l])=>`<option value="${v}"${String(t[k])===String(v)?" selected":""}>${l}</option>`).join("")}</select>`,cls);
  const ck=(k,lab,on,attr)=>`<label class="chk"><input type="checkbox" ${attr} ${on?"checked":""}> ${lab}</label>`;
  const site=String(st.siteUrl||"").replace(/\/+$/,"");
  return `<div class="pgrid tedit">
  <section class="card"><div class="card-h"><h2>Шаблон</h2></div>
    <div class="tsec"><div class="form">
      ${App.fld("tcBase","Взять за основу",`<select id="tcBase">${App.tagTemplates().map(x=>`<option value="${esc(x.id)}"${x.id===t.id?" selected":""}>${esc(x.name)}</option>`).join("")}</select>`,"full")}
      ${inp("name","Название шаблона","text","","full")}
      ${opt("media","Как печатаем",[["sheet","Лист A4 для вырезания"],["label","Термопринтер этикеток"]],"full")}
    </div></div>
    <div class="tsec"><h3 class="sub">Размер</h3>
      <div class="sizebox"><label class="szf"><span>Ширина</span><input id="tc_w" type="number" step="0.5" min="${LIM.min}" max="${LIM.max}" value="${num(t.w)}" data-tcfg="w"></label>
        <button class="btn sm ghost szswap" data-act="tagSwap" title="Повернуть: поменять ширину и высоту" aria-label="Поменять ширину и высоту">${App.ico("swap","sm")}</button>
        <label class="szf"><span>Высота</span><input id="tc_h" type="number" step="0.5" min="${LIM.min}" max="${LIM.max}" value="${num(t.h)}" data-tcfg="h"></label>
        <span class="szmm">мм</span>
        ${t.media==="sheet"?`<label class="szf szgap"><span>Промежуток</span><input id="tc_gap" type="number" min="0" max="10" step="0.5" value="${t.gap==null?1:num(t.gap)}" data-tcfg="gap"></label><span class="szmm">мм</span>`:""}</div>
      <p class="szhint">От ${LIM.min} до ${LIM.max} мм, можно с половиной миллиметра.</p>
      <p class="sizewarn" id="tcSizeWarn">${sizeWarn(t)}</p>
      <div class="szgroups">
        <div><span class="szlab">Ценники</span><div class="chips">${sizeChips(SIZES.tags,t)}</div></div>
        <div><span class="szlab">Этикетки термопринтера</span><div class="chips">${sizeChips(SIZES.labels,t)}</div></div>
        ${mySizes().length?`<div><span class="szlab">Мои размеры</span><div class="chips">${sizeChips(mySizes(),t)}</div></div>`:""}
      </div></div>
    <div class="tsec"><h3 class="sub">Оформление</h3><div class="form">
      ${opt("font","Шрифт",App.TAG_FONTS.map(([k,l])=>[k,l]),"full")}
      <div class="fld full"><label>Рамка</label><div class="chips">${ck("border","Рамка",t.border,'data-tcfg="border"')}${ck("round","Скруглённые углы",t.round,'data-tcfg="round"')}</div></div>
      <div class="fld full"><label>Фон ценника</label>${swatches("tagBg",t.bg)}</div>
    </div></div>
    <div class="tsec"><h3 class="sub">Что показывать</h3>
    <div class="chips">${App.TAG_FIELDS.map(([k,l])=>ck(k,l,f[k],`data-tfield="${k}"`)).join("")}</div>
    <div class="form tsec-extra${f.note||f.credit||f.qr||f.logo||f.oldprice||f.discount?"":" none"}">
      ${f.note?inp("note","Своя надпись","text",'placeholder="Например: Trade-in, рассрочка, скидка"',"full"):""}
      ${f.credit?inp("creditMonths","Рассрочка, месяцев","number",'min="1" max="60"')+inp("creditRate","Переплата, %","number",'min="0" max="100" step="0.5"'):""}
      ${f.qr?App.fld("tc_qrUrl","Ссылка в QR",`<input id="tc_qrUrl" type="text" value="${esc(t.qrUrl||"")}" data-tcfg="qrUrl" placeholder="${esc(site?site+"/product/{slug}":"https://ваш-сайт/product/{slug}")}">`,"full")
        +`<p class="muted full">По умолчанию — страница товара на сайте, как её отдаёт API. Можно вставить {slug}, {sku} или {id}.${site?"":" Адрес сайта не задан: укажите его в «Настройки → Магазин» или впишите ссылку здесь."}</p>`:""}
      ${f.logo?`<div class="fld full"><label>Логотип</label><div class="logobox">${t.logo?`<img src="${t.logo}" alt="Логотип">`:'<span class="muted">Не загружен — печатается название магазина</span>'}
        <label class="btn sm">Загрузить<input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" id="tcLogo" hidden></label>${t.logo?`<button class="btn sm" data-act="tagLogoDel">Убрать</button>`:""}</div>
        ${ck("logoBw","Печатать логотип чёрно-белым",t.logoBw,'data-tcfg="logoBw"')}</div>`:""}
      ${f.oldprice||f.discount?`<p class="muted full">Старая цена берётся из карточки товара (поле «Старая цена»). Если её нет или она не выше текущей, блоки «Старая цена» и «Скидка» не печатаются.</p>`:""}
    </div>
    </div>
    <div class="acts">${t.builtin?"":`<button class="btn danger" data-act="tagTplDel">Удалить</button>`}
      ${t.builtin?"":`<button class="btn" data-act="tagTplSave">Сохранить</button>`}<button class="btn ${t.builtin?"pri":""}" data-act="tagTplSaveNew">Сохранить как новый</button>
      ${t.builtin?"":`<button class="btn pri" data-act="tagTplUse">Использовать</button>`}</div>
    ${t.builtin?'<p class="muted">Это готовый шаблон: чтобы сохранить изменения, нажмите «Сохранить как новый».</p>':""}
  </section>
  <section class="card tcard"><div class="card-h"><h2>Ценник</h2><button class="btn sm" data-act="tagAuto" title="Разложить блоки заново под размер">Расставить автоматически</button></div>
    <div id="tbPanel"></div>
    <div class="tcwrap" id="tcwrap"><div id="tcanvas"></div></div>
    <p class="muted">Перетаскивайте блоки мышью или пальцем, размер — за уголок. Стрелки сдвигают выбранный блок на 0,5 мм (с Shift — на 2 мм), Delete скрывает. Пример: ${esc(sampleProduct().name)}${sampleProduct()._demoOld?" (старая цена показана для примера)":""}.</p>
  </section></div>`;
}
/* панель выбранного блока */
function panelHtml(){
  const t=tagDraft(),k=App.ui.tagSel,b=k&&t.blocks[k];
  if(!b||!App.tagBlockOn(t,k))return `<div class="tbar empty">Нажмите на блок на ценнике, чтобы изменить шрифт, цвет и положение</div>`;
  const media=["logo","qr","barcode"].includes(k)&&!(k==="logo"&&!t.logo);
  const n=(p,l,step=.5)=>`<label class="tbn">${l}<input type="number" step="${step}" value="${+(+b[p]).toFixed(2)}" data-tbn="${p}"></label>`;
  const tg=(p,l,title)=>`<button class="tbb ${b[p]?"on":""}" data-act="tbToggle" data-id="${p}" title="${title}">${l}</button>`;
  return `<div class="tbar">
    <div class="tbrow"><b class="tbname">${esc(App.TAG_BLOCKS[k])}</b>
      <span class="tbsp"></span><button class="tbb" data-act="tbZ" data-id="up" title="Поверх других">▲</button><button class="tbb" data-act="tbZ" data-id="down" title="Под другими">▼</button>
      <button class="tbb" data-act="tbHide" title="Скрыть блок">Скрыть</button></div>
    ${media?"":`<div class="tbrow">
      <span class="tbgrp"><button class="tbb" data-act="tbFs" data-id="-1" title="Меньше">A−</button><label class="tbn">Шрифт<input type="number" step="0.1" min="0.8" value="${+(+b.fs).toFixed(2)}" data-tbn="fs"></label><button class="tbb" data-act="tbFs" data-id="1" title="Больше">A+</button></span>
      <span class="tbgrp">${tg("b","<b>Ж</b>","Жирный")}${tg("i","<i>К</i>","Курсив")}${tg("up","АА","Заглавными")}</span>
      <span class="tbgrp">${[["l","⯇","Влево"],["c","≡","По центру"],["r","⯈","Вправо"]].map(([v,l,ti])=>`<button class="tbb ${(b.al||"l")===v?"on":""}" data-act="tbAl" data-id="${v}" title="${ti}">${l}</button>`).join("")}</span></div>
    <div class="tbrow"><span class="tblab">Текст</span>${swatches("tbC",b.c)}</div>
    <div class="tbrow"><span class="tblab">Плашка</span>${swatches("tbBg",b.bg,true)}</div>`}
    ${media&&k!=="qr"?`<div class="tbrow"><span class="tbgrp">${[["l","⯇","Влево"],["c","≡","По центру"],["r","⯈","Вправо"]].map(([v,l,ti])=>`<button class="tbb ${(b.al||"l")===v?"on":""}" data-act="tbAl" data-id="${v}" title="${ti}">${l}</button>`).join("")}</span></div>`:""}
    <div class="tbrow">${n("x","X")}${n("y","Y")}${n("w","Ширина")}${n("h","Высота")}<span class="muted">мм</span></div>
  </div>`;
}
let k0=1;
function drawCanvas(){
  const el=document.getElementById("tcanvas"),wrap=document.getElementById("tcwrap");if(!el||!wrap)return;
  const t=tagDraft(),w=num(t.w)||60,h=num(t.h)||40;
  const cw=Math.max(240,wrap.clientWidth-24);k0=Math.max(.8,Math.min(cw/(w*MM),440/(h*MM),5));
  el.style.cssText=`width:${(w*MM*k0).toFixed(1)}px;height:${(h*MM*k0).toFixed(1)}px;--k:${k0}`;
  const g=App.ui.tagGuide||[];
  el.innerHTML=`<div class="tcz" style="transform:scale(${k0});width:${w}mm;height:${h}mm">${App.tagHtml(sampleProduct(),t,{edit:true,sel:App.ui.tagSel})}
    ${g.map(([ax,v])=>`<i class="tguide ${ax}" style="${ax==="v"?"left":"top"}:${v}mm"></i>`).join("")}</div>`;
}
function drawPanel(){const p=document.getElementById("tbPanel");if(p)p.innerHTML=panelHtml()}
function drawEd(){drawCanvas();drawPanel()}
const R2=v=>Math.round(v*2)/2;
const clampB=(b,t)=>{const w=num(t.w),h=num(t.h);b.w=Math.max(2,Math.min(w,b.w));b.h=Math.max(1.5,Math.min(h,b.h));b.x=Math.max(0,Math.min(w-b.w,b.x));b.y=Math.max(0,Math.min(h-b.h,b.y))};
const selB=()=>{const t=tagDraft(),k=App.ui.tagSel;return k&&t.blocks[k]?t.blocks[k]:null};
const blkEdit=(fn,pos)=>{const b=selB();if(!b)return;fn(b,tagDraft());if(pos)b.m=1;clampB(b,tagDraft());drawEd()};
ACT.tbFs=d=>blkEdit(b=>{b.fs=Math.max(.8,+(b.fs*(+d>0?1.1:1/1.1)).toFixed(2))});
ACT.tbToggle=p=>blkEdit(b=>{b[p]=b[p]?0:1});
ACT.tbAl=v=>blkEdit(b=>{b.al=v});
ACT.tbC=c=>blkEdit(b=>{b.c=c});
ACT.tbBg=c=>blkEdit(b=>{b.bg=c});
ACT.tbZ=d=>{const t=tagDraft(),k=App.ui.tagSel,o=t.order,i=o.indexOf(k);if(i<0)return;o.splice(i,1);o.splice(d==="up"?Math.min(o.length,i+1):Math.max(0,i-1),0,k);drawEd()};
ACT.tbHide=()=>{const t=tagDraft(),k=App.ui.tagSel;if(!k)return;
  const keys=k==="pills"?["chips","cond","battery","warranty"]:[k];t.fields=Object.assign({},t.fields);keys.forEach(x=>t.fields[x]=false);App.ui.tagSel=null;App.render()};
ACT.tagBg=c=>{tagDraft().bg=c;App.render()};
ACT.tagAuto=()=>{const t=tagDraft();t.blocks=App.tagAutoBlocks(t);t.order=Object.keys(App.TAG_BLOCKS);App.toast("Блоки расставлены заново");drawEd()};
ACT.tagLogoDel=()=>{delete tagDraft().logo;App.render()};
/* перетаскивание */
let drag=null,raf=0;
const snapTo=(t,k,b,mode)=>{
  const W=num(t.w),H=num(t.h),th=.7,g=[];const xs=[0,W/2,W],ys=[0,H/2,H];
  for(const [kk,o] of Object.entries(t.blocks))if(kk!==k&&App.tagBlockOn(t,kk)){xs.push(o.x,o.x+o.w,o.x+o.w/2);ys.push(o.y,o.y+o.h,o.y+o.h/2)}
  const fit=(cands,edges)=>{let best=null;for(const [e,off] of edges)for(const c of cands){const d=c-e;if(Math.abs(d)<th&&(!best||Math.abs(d)<Math.abs(best[0])))best=[d,c,off]}return best};
  if(mode==="mv"){const sx=fit(xs,[[b.x,0],[b.x+b.w/2,0],[b.x+b.w,0]]);if(sx){b.x+=sx[0];g.push(["v",sx[1]])}
    const sy=fit(ys,[[b.y,0],[b.y+b.h/2,0],[b.y+b.h,0]]);if(sy){b.y+=sy[0];g.push(["h",sy[1]])}}
  else{const sx=fit(xs,[[b.x+b.w,0]]);if(sx){b.w+=sx[0];g.push(["v",sx[1]])}const sy=fit(ys,[[b.y+b.h,0]]);if(sy){b.h+=sy[0];g.push(["h",sy[1]])}}
  return g};
document.addEventListener("pointerdown",e=>{
  const c=e.target.closest&&e.target.closest("#tcanvas [data-blk]");
  if(!c){if(e.target.closest&&e.target.closest("#tcanvas")&&App.ui.tagSel){App.ui.tagSel=null;drawEd()}return}
  e.preventDefault();const t=tagDraft(),k=c.dataset.blk,b=t.blocks[k];
  App.ui.tagSel=k;drag={k,mode:e.target.classList.contains("rh")?"rs":"mv",sx:e.clientX,sy:e.clientY,b0:Object.assign({},b),moved:false};drawEd();
});
window.addEventListener("pointermove",e=>{if(!drag)return;
  const t=tagDraft(),b=t.blocks[drag.k],dx=(e.clientX-drag.sx)/(MM*k0),dy=(e.clientY-drag.sy)/(MM*k0);
  if(!drag.moved&&Math.abs(dx)+Math.abs(dy)<.3)return;drag.moved=true;
  b.m=1;if(drag.mode==="mv"){b.x=R2(drag.b0.x+dx);b.y=R2(drag.b0.y+dy)}else{b.w=R2(drag.b0.w+dx);b.h=R2(drag.b0.h+dy)}
  App.ui.tagGuide=e.altKey?[]:snapTo(t,drag.k,b,drag.mode);b.x=+b.x.toFixed(2);b.y=+b.y.toFixed(2);b.w=+b.w.toFixed(2);b.h=+b.h.toFixed(2);clampB(b,t);
  cancelAnimationFrame(raf);raf=requestAnimationFrame(drawCanvas)});
window.addEventListener("pointerup",()=>{if(!drag)return;drag=null;App.ui.tagGuide=[];drawEd()});
document.addEventListener("keydown",e=>{
  if(App.ui.view!=="print"||App.ui.printTab!=="tagtpl"||!selB())return;
  if(e.target.closest&&e.target.closest("input,textarea,select"))return;
  const st=e.shiftKey?2:.5,mv={ArrowLeft:[-st,0],ArrowRight:[st,0],ArrowUp:[0,-st],ArrowDown:[0,st]}[e.key];
  if(mv){e.preventDefault();blkEdit(b=>{b.x=R2(b.x+mv[0]);b.y=R2(b.y+mv[1])},1)}
  else if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();ACT.tbHide()}
  else if(e.key==="Escape"){App.ui.tagSel=null;drawEd()}
});
window.addEventListener("resize",()=>{if(App.ui.view!=="print")return;if(App.ui.printTab==="tagtpl")drawCanvas();if(App.ui.printTab==="doctpl"||App.ui.printTab==="receipt")fitReceipt()});
/* логотип: уменьшаем до 600 px, чтобы шаблон оставался лёгким */
document.addEventListener("change",e=>{const t=e.target;if(t.id!=="tcLogo"||!t.files||!t.files[0])return;
  const file=t.files[0];if(file.size>5e6){App.toast("Файл больше 5 МБ");return}
  const rd=new FileReader();rd.onload=()=>{const img=new Image();img.onload=()=>{
    const s=Math.min(1,600/Math.max(img.width,img.height)),c=document.createElement("canvas");c.width=Math.max(1,Math.round(img.width*s));c.height=Math.max(1,Math.round(img.height*s));
    c.getContext("2d").drawImage(img,0,0,c.width,c.height);const url=c.toDataURL("image/png");
    if(url.length>400000){App.toast("Логотип слишком детальный — попробуйте файл попроще");return}
    tagDraft().logo=url;App.render();App.toast("Логотип загружен")};img.onerror=()=>App.toast("Не удалось открыть картинку");img.src=rd.result};
  rd.readAsDataURL(file)});
document.addEventListener("change",e=>{const t=e.target;if(t.id==="tagTplSel"){LS("icase_tagtpl",t.value);App.ui.tagEdit=null}
  if(t.id==="tcBase"){App.ui.tagEdit=App.tagNorm(App.tagTemplate(t.value));App.ui.tagSel=null;App.render()}});
ACT.tagSwap=()=>{const t=tagDraft(),w=num(t.w),h=num(t.h);ACT.tagSize(h+"x"+w)};
ACT.tagSize=v=>{const [w,h]=v.split("x").map(Number);const t=tagDraft(),rx=w/(num(t.w)||w),ry=h/(num(t.h)||h),rf=Math.min(rx,ry);
  for(const b of Object.values(t.blocks||{})){b.x=+(b.x*rx).toFixed(2);b.w=+(b.w*rx).toFixed(2);b.y=+(b.y*ry).toFixed(2);b.h=+(b.h*ry).toFixed(2);b.fs=+(b.fs*rf).toFixed(2)}
  t.w=w;t.h=h;t._w=w;t._h=h;relayoutIfUntouched(t);App.render()};
// пока блоки не двигали руками — под новый размер раскладываем заново, иначе масштабируем то, что есть
function relayoutIfUntouched(t){if(!Object.values(t.blocks||{}).some(b=>b.m))t.blocks=App.tagAutoBlocks(t)}
async function saveTagTemplates(list){await App.api.update("settings",1,{tag_templates:list});await App.reload(["settings"])}
const custom=()=>(App.settings().tagTemplates||[]).slice();
const clean=t=>{const c=JSON.parse(JSON.stringify(t));delete c.builtin;delete c._w;delete c._h;c.w=Math.min(LIM.max,Math.max(LIM.min,num(c.w)));c.h=Math.min(LIM.max,Math.max(LIM.min,num(c.h)));return c};
ACT.tagTplSaveNew=(_,btn)=>run(btn,async()=>{const error=sizeError(tagDraft());if(error)return App.toast(error);const t=clean(tagDraft());t.id="t"+Date.now().toString(36);
  if(!t.name||App.TAG_PRESETS.some(p=>p.name===t.name))t.name=(t.name||"Шаблон")+" (свой)";
  await saveTagTemplates([...custom(),t]);App.ui.tagEdit=App.tagNorm(t);App.ui.tagTpl=t.id;LS("icase_tagtpl",t.id);App.render();App.toast("Шаблон сохранён")});
ACT.tagTplSave=(_,btn)=>run(btn,async()=>{const error=sizeError(tagDraft());if(error)return App.toast(error);const t=clean(tagDraft());await saveTagTemplates(custom().map(x=>x.id===t.id?t:x));App.render();App.toast("Шаблон сохранён")});
ACT.tagTplDel=(_,btn)=>run(btn,async()=>{const id=tagDraft().id;if(!confirm("Удалить шаблон «"+tagDraft().name+"»?"))return;
  await saveTagTemplates(custom().filter(x=>x.id!==id));App.ui.tagEdit=null;if(App.ui.tagTpl===id){App.ui.tagTpl="dev70";LS("icase_tagtpl","dev70")}App.render();App.toast("Шаблон удалён")});
ACT.tagTplUse=()=>{const t=tagDraft(),error=sizeError(t);if(error)return App.toast(error);App.ui.tagTpl=t.id;LS("icase_tagtpl",t.id);App.ui.printTab="tags";App.render()};

/* ---------- студия гибкой настройки всех 8 шаблонов документов ---------- */
function curDocType(){
  const forms=App.DOC_FORMS||{};
  if(!App.ui.docFormType||!forms[App.ui.docFormType])App.ui.docFormType="receipt";
  return App.ui.docFormType;
}
const drafts=new Map();
function docDraft(){
  const type=curDocType();
  if(!App.ui.docEdit||App.ui.docEditType!==type||App.ui.docOwner!==App.me.id){
    App.ui.docOwner=App.me.id;
    const draft=drafts.get(type);
    App.ui.docEdit=draft?.owner===App.me.id?draft.data:App.formCfg(type);
    App.ui.docEditType=type;
  }
  return App.ui.docEdit;
}
function changed(){
  const type=curDocType();
  drafts.set(type,{owner:App.me.id,data:docDraft()});
  const status=$("#doc-state");
  if(status)status.textContent="Не сохранено";
}
ACT.docJump=id=>document.getElementById(id)?.scrollIntoView({block:"start"});
function doctpl(){
  const forms=App.DOC_FORMS||{};
  const type=curDocType();
  const meta=forms[type]||{id:"receipt",name:"Товарный чек",allow80:true,fields:[],toggles:[]};
  const d=docDraft();
  if(!meta.allow80&&App.ui.docPrev==="80")App.ui.docPrev="a4";
  const canSave=App.can("settings");
  const vNames=App.DOC_VARIANT_NAMES||{brand:["Фирменный",""],classic:["Классический",""],minimal:["Минимал",""]};
  const macros=App.DOC_MACROS_FOR?App.DOC_MACROS_FOR(type):[];

  const groups=new Map();
  for(const form of Object.values(forms)){
    if(!groups.has(form.group))groups.set(form.group,[]);
    groups.get(form.group).push(form);
  }
  const options=Array.from(groups,([group,rows])=>`<optgroup label="${esc(group)}">${rows.map(f=>`<option value="${f.id}" ${type===f.id?"selected":""}>${esc(f.name)}${drafts.get(f.id)?.owner===App.me.id?" •":""}</option>`).join("")}</optgroup>`).join("");
  const tape=meta.allow80&&App.ui.docPrev==="80";
  const renderField=([k,label,kind,ph])=>{
    const val=d[k]==null?"":d[k];
    if(kind==="area"){
      return App.fld("dc_"+k,label,`<textarea id="dc_${k}" rows="3" data-dcfg="${esc(k)}" placeholder="${esc(ph||"")}" ${canSave?"":"readonly"}>${esc(val)}</textarea>`,"full");
    }
    if(kind==="number"){
      return App.fld("dc_"+k,label,`<input id="dc_${k}" type="number" required min="1" max="365" value="${esc(val)}" data-dcfg="${esc(k)}" ${canSave?"":"readonly"}>`,"full");
    }
    return App.fld("dc_"+k,label,`<textarea id="dc_${k}" rows="2" class="ta-compact" data-dcfg="${esc(k)}" placeholder="${esc(ph||"")}" ${canSave?"":"readonly"}>${esc(val)}</textarea>`,"full");
  };

  const ck=([k,l])=>`<label class="chk"><input type="checkbox" data-dcfg="${esc(k)}" ${d[k]?"checked":""} ${canSave?"":"disabled"}><span>${esc(l)}</span></label>`;

  return `<div class="pgrid pset doc-builder">
    <section class="card" id="doc-editor">
      <div class="tsec">
        <label for="doc-kind" class="doc-label">Документ</label>
        <select id="doc-kind">${options}</select>
        <div class="doc-links">
          ${meta.sectionHref?`<a href="${esc(meta.sectionHref)}">Перейти в раздел →</a>`:""}
          <button type="button" class="btn sm doc-jump" data-act="docJump" data-id="doc-preview">Предпросмотр ↓</button>
        </div>
      </div>
      <div class="tsec" ${tape?"hidden":""}>
        <h3 class="sub">Оформление A4</h3>
        <div class="tplpick doc-var-pick">
          ${App.DOC_TEMPLATES.map(([k,l])=>`<button type="button" class="tplbtn ${d.template===k?"on":""}" data-act="docTpl" data-id="${k}">
            <span class="tpl-${k}"></span>
            <b>${esc(l)}</b>
            <small class="tpl-desc">${esc((vNames[k]||[])[1]||"")}</small>
          </button>`).join("")}
        </div>
        <div class="form" style="margin-top:10px">
          <div class="fld">
            <label>Экземпляров на листе A4</label>
            <div class="seg">
              <button type="button" class="${Number(d.copies)!==2?"on":""}" data-act="docCopies" data-id="1">1 экз. на A4</button>
              <button type="button" class="${Number(d.copies)===2?"on":""}" data-act="docCopies" data-id="2">2 экз. ✂</button>
            </div>
          </div>
          ${App.fld("dc_scale",'Масштаб текста: <b id="dcScaleV">'+(num(d.scale)||100)+"%</b>",`<input id="dc_scale" type="range" min="85" max="115" step="5" value="${num(d.scale)||100}" data-dcfg="scale" ${canSave?"":"disabled"}>`)}
        </div>
        ${Number(d.copies)===2?'<p class="szhint">Если текст не помещается на листе, печать продолжится на следующем.</p>':""}
      </div>

      <details class="tsec doc-group">
        <summary>Поля документа</summary>
        <div class="chips doc-toggles">${(meta.toggles||[]).map(ck).join("")}</div>
        <p class="szhint">Реквизиты берутся из настроек магазина и точки.</p>
      </details>
      <div class="tsec">
        <h3 class="sub">Текст и подписи</h3>
        <p class="doc-note">IMEI, второй IMEI и S/N подставляются из документа и связанного экземпляра, если они указаны.</p>
        ${macros.length&&canSave?`<select id="doc-macro" aria-label="Вставить данные в текст"><option value="">Вставить данные в текст…</option>${macros.map(([m,lbl])=>`<option value="${esc(m)}">${esc(lbl)} · ${esc(m)}</option>`).join("")}</select>`:""}
        <div class="form">${(meta.fields||[]).map(renderField).join("")}</div>
      </div>
      ${canSave?`<div class="doc-save">
        <small id="doc-state" role="status">${drafts.get(type)?.owner===App.me.id?"Не сохранено":""}</small>
        <button type="button" class="btn" data-act="docReset">Сбросить</button>
        <button type="button" class="btn pri" data-act="docTemplateSave">Сохранить шаблон</button>
      </div>`:`<p class="muted">Только просмотр. Для сохранения нужны права на настройки.</p>`}
    </section>

    <section class="card" id="doc-preview">
      <div class="card-h">
        <h2>Предпросмотр</h2>
        <div class="row-f wrap">
          <div class="seg" role="group" aria-label="Данные предпросмотра">
            <button type="button" class="${!App.ui.docPrevBlank?"on":""}" data-act="docPrevMode" data-id="sample">Образец</button>
            <button type="button" class="${App.ui.docPrevBlank?"on":""}" data-act="docPrevMode" data-id="blank">Бланк</button>
          </div>
          ${meta.allow80?`<div class="seg" role="group" aria-label="Формат бумаги"><button type="button" class="${App.ui.docPrev==="a4"?"on":""}" data-act="docPrev" data-id="a4">A4</button><button type="button" class="${App.ui.docPrev==="80"?"on":""}" data-act="docPrev" data-id="80">80 мм</button></div>`:""}
        </div>
      </div>
      <div class="tsec">
        <div class="doc-links">
          <button type="button" class="btn sm doc-jump" data-act="docJump" data-id="doc-editor">↑ К настройкам</button>
          <button type="button" class="btn sm" data-act="docPrintSample">${App.ui.docPrevBlank?"Печать бланка":"Печать образца"}</button>
        </div>
        <div class="prevbox doc ${meta.allow80&&App.ui.docPrev==="80"?"tape":""}">
          <iframe id="docPrev" title="Предпросмотр шаблона документа"></iframe>
        </div>
        <p class="szhint">${App.ui.docPrevBlank?"Бланк для заполнения":"Пример с тестовыми данными и реквизитами магазина"} · ${tape?"Лента 80 мм":esc(vNames[d.template]?.[0]||"Фирменный")+" · "+d.copies+" экз."}</p>
      </div>
    </section>
  </div>`;
}

ACT.docFormPick=type=>{
  if(!App.DOC_FORMS||!App.DOC_FORMS[type])return;
  App.ui.docFormType=type;
  App.ui.docEdit=null;
  App.ui.docEditType=null;
  App.ui.docFocusField=null;
  if(!App.DOC_FORMS[type].allow80)App.ui.docPrev="a4";
  App.render();
};
ACT.docTpl=k=>{docDraft().template=k;changed();App.render()};
ACT.docCopies=n=>{docDraft().copies=Number(n)===2?2:1;changed();App.render()};
ACT.docPrev=k=>{App.ui.docPrev=k;App.render()};
ACT.docPrevMode=m=>{App.ui.docPrevBlank=(m==="blank");App.render()};
ACT.docPrintSample=()=>{
  const type=curDocType(),d=Object.assign({},docDraft());
  const ent=App.demoDocEntity?App.demoDocEntity(type,App.ui.docPrevBlank):App.demoSale();
  const allow80=type==="receipt";
  const initVar=(allow80&&App.ui.docPrev==="80")?"80":(d.template||"brand");
  const initCp=Number(d.copies)===2?2:1;
  const renderFn=(v,cp)=>v==="80"?App.receipt80(ent,d):App.renderDocForm(type,ent,Object.assign({},d,{template:v,copies:cp}));
  App.printHtml(renderFn(initVar,initCp),{docType:type,renderFn,initVariant:initVar,initCopies:initCp,allow80,printLabel:App.ui.docPrevBlank?"Печать бланка":"Печать образца"});
};
ACT.docMacro=macro=>{
  const type=curDocType(),meta=(App.DOC_FORMS||{})[type];if(!meta)return;
  const d=docDraft();
  const fallback=((meta.fields||[]).find(f=>f[2]==="area")||(meta.fields||[])[0]||[])[0];
  const key=(App.ui.docFocusField&&(meta.fields||[]).some(f=>f[0]===App.ui.docFocusField))?App.ui.docFocusField:fallback;
  if(!key)return;
  const el=document.getElementById("dc_"+key);
  if(el&&!el.readOnly){
    const s=el.selectionStart!=null?el.selectionStart:el.value.length;
    const e=el.selectionEnd!=null?el.selectionEnd:el.value.length;
    el.value=el.value.slice(0,s)+macro+el.value.slice(e);
    d[key]=el.value;changed();
    el.focus();
    const pos=s+macro.length;
    try{el.setSelectionRange(pos,pos)}catch(err){}
    previewSoon();
  }
};
ACT.docReset=()=>{
  if(!confirm("Вернуть стандартное оформление и текст этого документа? Чтобы применить сброс, сохраните шаблон."))return;
  const type=curDocType(),meta=(App.DOC_FORMS||{})[type];
  App.ui.docEdit=meta?meta.defaults():Object.assign({},App.DOC_DEFAULT,{ackText:App.DEFAULTS.receiptAck,thanks:App.DEFAULTS.receiptFooter});
  App.ui.docEditType=type;changed();
  App.render();
  App.toast("Подставлены стандартные настройки — нажмите «Сохранить шаблон», чтобы закрепить");
};
ACT.docTemplateSave=(_,btn)=>run(btn,async()=>{
  if(!App.can("settings"))return App.toast("Сохранять шаблоны может управляющий или владелец");
  const type=curDocType(),meta=(App.DOC_FORMS||{})[type];
  const invalid=document.querySelector("#doc-editor input:invalid");
  if(invalid){invalid.reportValidity();return}
  const draft={...docDraft()};
  await App.saveDocFormCfg(type,draft);
  if(JSON.stringify(drafts.get(type)?.data||draft)===JSON.stringify(draft)){
    drafts.delete(type);
    if(App.ui.docEditType===type){App.ui.docEdit=null;App.ui.docEditType=null}
  }
  App.render();
  App.toast(`Шаблон «${meta?meta.name:"Документ"}» сохранён`);
});
ACT.receiptTemplateSave=ACT.docTemplateSave;

document.addEventListener("focusin",e=>{
  const t=e.target;
  if(t&&t.dataset&&t.dataset.dcfg&&(t.tagName==="TEXTAREA"||t.type==="text"))App.ui.docFocusField=t.dataset.dcfg;
});

/* ---------- живые изменения без перерисовки ---------- */
document.addEventListener("input",e=>{const t=e.target;
  if(t.dataset.tagcopy!=null){
    const q=App.ui.tagQueue[+t.dataset.tagcopy];if(!q)return;
    if(t.validity.valid&&Number.isInteger(t.valueAsNumber)){q.copies=t.valueAsNumber;saveQueue()}
    const valid=[...document.querySelectorAll("[data-tagcopy]")].every(el=>el.validity.valid&&Number.isInteger(el.valueAsNumber));
    const total=valid?printList().reduce((a,x)=>a+num(x.copies),0):0;
    $("#tagCount").textContent=valid?tagCount(total):"Проверьте тираж";
    $("#tagSummary").textContent=valid?tagSummary(total):"Укажите целое число от 0 до 200";
    document.querySelectorAll('[data-act="tagPrint"]').forEach(b=>{
      b.textContent="Печать"+(total?" · "+total+" шт.":"");b.disabled=!total;
    });
    previewSoon();return;
  }
  if(t.dataset.tcfg){const d=tagDraft(),k=t.dataset.tcfg,v=t.type==="checkbox"?t.checked:(t.type==="number"?num(t.value):t.value);
    const okSize=x=>num(x)>=LIM.min&&num(x)<=LIM.max;
    if((k==="w"||k==="h")&&okSize(v)){const last=okSize(d["_"+k])?num(d["_"+k]):okSize(d[k])?num(d[k]):num(v),r=num(v)/last;d["_"+k]=num(v);
      for(const b of Object.values(d.blocks||{})){if(k==="w"){b.x=+(b.x*r).toFixed(2);b.w=+(b.w*r).toFixed(2)}else{b.y=+(b.y*r).toFixed(2);b.h=+(b.h*r).toFixed(2)}if(r<1)b.fs=+(b.fs*r).toFixed(2)}d[k]=v;relayoutIfUntouched(d)}
    d[k]=v;if(k==="w"||k==="h"||k==="gap"){const wn=$("#tcSizeWarn");if(wn)wn.innerHTML=sizeWarn(d);if(!okSize(d.w)||!okSize(d.h))return}previewSoon();return}
  if(t.dataset.tfield){const d=tagDraft(),k=t.dataset.tfield;d.fields=Object.assign({},d.fields,{[k]:t.checked});
    // блоки, которые пользователь не двигал, раскладываем заново под новый набор полей
    const auto=App.tagAutoBlocks(d);for(const [bk,b] of Object.entries(auto))if(!d.blocks[bk]||!d.blocks[bk].m)d.blocks[bk]=b;
    if(t.checked)App.ui.tagSel=App.tagBlockOf(k);
    else if(App.ui.tagSel&&!App.tagBlockOn(d,App.ui.tagSel))App.ui.tagSel=null;
    App.render();return}
  if(t.dataset.tbn){const b=selB();if(!b)return;const v=num(t.value);if(!(v>0)&&t.dataset.tbn!=="x"&&t.dataset.tbn!=="y")return;b[t.dataset.tbn]=v;if(t.dataset.tbn!=="fs")b.m=1;clampB(b,tagDraft());drawCanvas();return}
  if(t.dataset.tbcolor){const a=t.dataset.tbcolor;if(a==="tagBg")tagDraft().bg=t.value;else{const b=selB();if(!b)return;b[a==="tbC"?"c":"bg"]=t.value}drawCanvas();return}
  if(t.dataset.dcfg){const d=docDraft(),k=t.dataset.dcfg;d[k]=t.type==="checkbox"?t.checked:(k==="scale"||t.type==="number"?num(t.value):t.value);changed();if(k==="scale"){const v=$("#dcScaleV");if(v)v.textContent=d.scale+"%"}previewSoon()}
});
document.addEventListener("change",e=>{const t=e.target;if(t.id==="doc-kind")return ACT.docFormPick(t.value);
  if(t.id==="doc-macro"&&t.value){ACT.docMacro(t.value);t.value="";return}
  if(t.dataset&&t.dataset.tbcolor){if(t.dataset.tbcolor==="tagBg")App.render();else drawEd();return}
  if(t.dataset&&t.dataset.tagcopy!=null){App.validateField(t,"req int");return}
  if(t.dataset&&t.dataset.tbn){const b=selB();if(b)t.value=b[t.dataset.tbn];drawCanvas();return}
  if(t.type==="checkbox"&&(t.dataset.tcfg||t.dataset.tfield||t.dataset.dcfg))t.dispatchEvent(new Event("input",{bubbles:true}));
  if(t.tagName==="SELECT"&&t.dataset.tcfg){t.dispatchEvent(new Event("input",{bubbles:true}));if(t.dataset.tcfg==="media")App.render()}});
let pv=0;const previewSoon=()=>{clearTimeout(pv);pv=setTimeout(updatePreview,150)};
function setFrame(id,html){const f=document.getElementById(id);if(f&&f.dataset.html!==html){f.srcdoc=html;f.dataset.html=html}}
function fitReceipt(){
  const frame=$("#docPrev");if(!frame)return;
  const box=frame.parentElement,tape=box.classList.contains("tape"),w=tape?302:794,h=tape?1100:1123;
  const scale=Math.min(tape?1:.75,Math.max(1,box.clientWidth-16)/w);
  box.style.setProperty("--doc-scale",scale);
  box.style.height=`${Math.ceil(h*scale)+16}px`;
}
function updatePreview(){
  if(App.ui.view!=="print")return;
  if(App.ui.printTab==="doctpl"||App.ui.printTab==="receipt"){
    const type=curDocType(),d=docDraft();
    const ent=App.demoDocEntity?App.demoDocEntity(type,App.ui.docPrevBlank):App.demoSale();
    const html=(type==="receipt"&&App.ui.docPrev==="80")
      ?App.receipt80(ent,d)
      :(App.renderDocForm?App.renderDocForm(type,ent,d):App.receiptA4(ent,d));
    setFrame("docPrev",html);
    fitReceipt();
  }
  else if(App.ui.printTab==="tagtpl")drawEd();
  else if(App.ui.printTab==="tags"){
    const list=printList().slice(0,8).map(x=>({p:x.p,copies:1})),t=App.tagTemplate(App.ui.tagTpl);
    const message=sizeError(t)||(list.length?"":"Здесь появятся этикетки с положительным тиражом");
    setFrame("tagPrev",message?`<p style="font:14px Arial;color:#475569;padding:16px">${esc(message)}</p>`:App.tagsHtml(list,t));
  }
}
})();
