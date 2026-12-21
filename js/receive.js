/* iCase CRM v3 · Приёмка товара (v59): пошаговое рабочее место, умный сканер, прайсы поставщиков, сравнение с iPhoriya, пакетный ввод IMEI, заказы в пути и история, фото накладных и товаров */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
TITLES.receive="Приёмка";

// The old shared key has no owner. Never silently attach it to the next login.
const draftKey=()=>App.me.id?["icase_recv_v3",App.me.id,App.me.role,App.me.pointId||"-"].join(":"):null;
const readDraft=key=>{try{return key&&JSON.parse(localStorage.getItem(key))}catch{return null}};

/* склады для приёмки: продавец — только склады своей точки */
function rcvWhOpts(){
  if(App.singleShop())return [[App.posWarehouse(),"Товар"],[App.can("stock")&&App.ws!=="pos"&&App.serviceWh(),"Запчасть"]].filter(([id])=>id);
  const all=App.whOpts().filter(([id])=>(App.ws!=="pos"&&App.can("stock"))||!App.isServiceWarehouse(id));
  if(App.can("stock"))return all;
  const pt=(App.point()||{}).id;
  const mine=new Set(S.warehouses.filter(w=>w.pointId===pt).map(w=>w.id));
  return all.filter(o=>mine.has(o[0]));
}

const DEF0=()=>({cond:"Новый",region:"",sim:"",plug:"",act:"",grade:"",batt:"",kit:[]});
const blank=()=>({wh:"",supplierId:"",invoice:"",invTotal:"",note:"",extra:"",payMode:"debt",pays:[],poId:"",draftId:"",draftNum:"",def:DEF0(),lines:[]});

let R=blank(),ownerKey=null;
function selectOperator(){
  const key=draftKey();
  if(key===ownerKey)return;
  ownerKey=key;
  last=null;query="";drLoad=0;SOLD=[];
  Object.assign(App.ui,{rcvTab:"work",rcvLineFilter:"all",rcvSupPickOpen:false,rcvDrafts:[],rcvHistoryQ:"",rcvSupQ:"",rcvInvOpen:false});
  // Only recover a legacy draft when its warehouse proves the current assignment.
  let draft=readDraft(key);
  if(key&&!draft){
    const legacy="icase_recv_v2:"+App.me.id,old=readDraft(legacy);
    if(old?.wh&&rcvWhOpts().some(([id])=>id===old.wh)){
      draft=old;
      try{if(!localStorage.getItem(key)){localStorage.setItem(key,JSON.stringify(old));localStorage.removeItem(legacy)}}catch{}
    }
  }
  const o=Object.assign(blank(),draft||{});
  o.def=Object.assign(DEF0(),o.def);
  if(!Array.isArray(o.lines))o.lines=[];
  if(!Array.isArray(o.pays))o.pays=[];
  if(!["debt","full","split"].includes(o.payMode)){
    o.payMode=o.pays.some(p=>num(p.amt)>0)?"split":"debt";
  }
  R=o;
}

Object.assign(App.ui,{rcvTab:"work",rcvLineFilter:"all",rcvSupPickOpen:false});
let last=null; // последняя проведённая приёмка
let marketLoaded=false;

let saving=false;
let query="";

/* ---------- ФОТО ПРИЁМКИ ---------- */
const DOC_PHB="doc-photos";
const DPHURLS=new Map();
async function docPhSigned(paths){
  const need=paths.filter(p=>{const u=DPHURLS.get(p);return !u||u.exp<Date.now()});
  if(!need.length)return;
  const {data}=await App.sb.storage.from(DOC_PHB).createSignedUrls(need,3600);
  (data||[]).forEach(x=>{if(x.signedUrl)DPHURLS.set(x.path,{url:x.signedUrl,exp:Date.now()+3300e3})});
}
async function shrinkDocPh(file){
  if(!/^image\//.test(file.type))throw new Error("Это не фото");
  const img=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=no;i.src=URL.createObjectURL(file)});
  const k=Math.min(1,1600/Math.max(img.width,img.height)),c=document.createElement("canvas");
  c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);
  c.getContext("2d").drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(img.src);
  return await new Promise(ok=>c.toBlob(ok,"image/jpeg",.82));
}
App.fillDocPhotos=async()=>{
  const imgs=[...document.querySelectorAll("img[data-dph]")];if(!imgs.length)return;
  try{await docPhSigned([...new Set(imgs.map(i=>i.dataset.dph))])}catch(e){}
  imgs.forEach(i=>{const u=DPHURLS.get(i.dataset.dph);if(u&&i.getAttribute("src")!==u.url)i.src=u.url});
};
const save=()=>{
  if(!ownerKey||ownerKey!==draftKey())return;
  try{localStorage.setItem(ownerKey,JSON.stringify(R))}
  catch{App.toast("Не удалось сохранить приёмку на устройстве. Сохраните черновик на сервере")}
};
const purposeLocked=()=>!!(R.lines.length||R.poId||R.draftId);
function receiptPurpose(){
  const options=rcvWhOpts();
  return `<div class="shop-purpose" role="group" aria-label="Назначение приёмки">
    ${options.map(([id,label])=>`<button type="button" class="btn ${id===R.wh?"pri":""}" data-act="receiptPurpose" data-id="${esc(id)}" aria-pressed="${id===R.wh}" ${purposeLocked()&&id!==R.wh?"disabled":""}>${label}</button>`).join("")}
    ${purposeLocked()&&options.length>1?"<small>Назначение закреплено за текущей приёмкой</small>":""}</div>`;
}
ACT.receiptPurpose=id=>{
  if(!App.singleShop()||saving||purposeLocked()||!rcvWhOpts().some(([v])=>v===id)||id===R.wh)return;
  R.wh=id;query="";App.ui.rcvLineFilter="all";save();App.render();
};
App.shopReceive=async id=>{
  if(!App.navAllowed("receive","crm")||!App.can("receive"))return App.toast("Нет права принимать товар");
  if(saving)return App.toast("Дождитесь сохранения приёмки");
  selectOperator();
  if(started()&&R.wh!==id){
    App.ui.rcvTab="work";
    App.closeModal();
    await App.changeWorkspace("crm","receive");
    return App.toast("Открыта текущая приёмка. Завершите её или сохраните в черновики");
  }
  if(!rcvWhOpts().some(([v])=>v===id))return App.toast("Зона приёмки недоступна");
  R.wh=id;query="";App.ui.rcvTab="work";save();App.closeModal();
  await App.changeWorkspace("crm","receive");
};
const started=()=>!!(R.lines.length||R.draftId||R.poId||R.supplierId||R.invoice||R.invTotal||R.note||R.extra||R.pays.length);
App.rcvCanReplace=btn=>{
  selectOperator();
  return !saving&&(!started()||!!btn&&App.confirm2(btn,"Заменить приёмку?"));
};
function busy(value){
  saving=value;
  const screen=$(".rcv-page");
  if(!screen)return;
  screen.inert=value;
  screen.setAttribute("aria-busy",String(value));
  const post=screen.querySelector('[data-act="rcvPost"]');
  if(post)post.textContent=value?"Сохранение…":"Провести приёмку";
}
const P=id=>App.byId("products",id);
const isSer=l=>{const p=P(l.productId);return !!(p&&p.trackSerial)};
const lineQty=l=>isSer(l)?(l.units||[]).length:Math.max(0,num(l.qty));
const needsScan=l=>isSer(l)&&lineQty(l)<Math.max(l.poQty==null?1:0,num(l.invQty),num(l.poQty));
const badQuantity=l=>!isSer(l)&&!!App.valueError(l.qty,R.poId?'req int':'req posint');
const codeOf=u=>u.imei||u.serial_no||"";
const unitCodes=u=>[u.imei,u.imei2,u.serial_no].filter(Boolean);
const allCodes=()=>R.lines.flatMap(l=>(l.units||[]).flatMap(unitCodes));
const expectation=App.receiptExpectation;

App.rcvState=()=>{selectOperator();return R};

/* заполнить приёмку распознанной фото-накладной или документом */
App.rcvApplyInvoice=function(o){
  selectOperator();
  if(saving)throw new Error("Дождитесь сохранения приёмки");
  if(!o.lines?.length||o.lines.some(l=>!P(l.productId)))throw new Error("Не все товары доступны. Обновите каталог и повторите загрузку");
  const base={...R,lines:o.replace?[]:R.lines.slice()};
  if(o.supplierId)base.supplierId=o.supplierId;
  if(o.invoice)base.invoice=o.invoice;
  if(o.invTotal!==undefined&&o.invTotal!=="")base.invTotal=String(o.invTotal);
  // Одна строка накладной = одна строка приёмки, даже при разных ценах одного товара.
  for(const inc of o.lines){
    const p=P(inc.productId);
    const row={
      productId:p.id,qty:p.trackSerial?0:inc.qty,
      cost:num(inc.cost)>0?String(inc.cost):"",price:inc.price?String(inc.price):"",
      units:[],invQty:p.trackSerial?inc.qty:0
    };
    if(!row.cost)autoCost(row,base.supplierId);
    if(!row.price)autoPrice(row);
    base.lines.push(row);
  }
  R=base;
  if(R.payMode==="full")syncFullPay();
  App.ui.rcvTab="work";
  query="";App.ui.rcvLineFilter="all";
  save();
  if(App.ui.view==="receive")App.render();
};

/* заполнить приёмку остатком заказа поставщику */
App.rcvLoad=function(o){
  selectOperator();
  if(saving)return;
  R=Object.assign(blank(),{
    wh:o.wh||R.wh,
    supplierId:o.supplierId||"",
    invoice:o.invoice||"",
    note:o.note||"",
    poId:o.poId||"",
    lines:(o.lines||[]).map(l=>{
      const row={productId:l.productId,qty:num(l.qty)||1,cost:l.cost!=null?String(l.cost):"",price:"",units:[],poQty:num(l.qty)||0};
      if(!row.cost)autoCost(row);
      autoPrice(row);
      return row;
    })
  });
  App.ui.rcvTab="work";
  query="";App.ui.rcvLineFilter="all";
  save();
  if(App.ui.view==="receive")App.render();
};

ACT.rcvReload=()=>App.reload(["products","units","partlinks"]);
ACT.rcvTab=k=>{App.ui.rcvTab=k||"work";App.render();$("#main").scrollTop=0};
ACT.rcvLineFilter=k=>{App.ui.rcvLineFilter=k||"all";App.render()};
ACT.rcvPoOff=()=>{
  const po=App.byId("porders",R.poId);
  if(po&&R.note==="По заказу "+po.num)R.note="";
  R.poId="";
  R.lines.forEach(l=>{delete l.poQty});
  save();App.render();
};

/* закупка по прайсу выбранного поставщика (прямая привязка ИЛИ умное совпадение модели/памяти из App.offersFor) */
function supOfferFor(p,supId){
  if(!p)return null;
  if(supId){
    const direct=S.sprices.find(y=>y.productId===p.id&&y.supplierId===supId&&num(y.price)>0);
    if(direct)return direct;
  }
  const all=App.offersFor?App.offersFor(p).filter(x=>num(x.price)>0):[];
  if(supId)return all.find(x=>x.supplierId===supId)||null;
  return all[0]||null;
}
const supCost=(p,supplierId=R.supplierId)=>{const o=supplierId?supOfferFor(p,supplierId):null;return o?num(o.price):null};
const bestAnySupOffer=p=>supOfferFor(p,"");

function autoCost(l,supplierId=R.supplierId){
  const p=P(l.productId);if(!p)return;
  const sc=supCost(p,supplierId);
  if(sc!=null){l.cost=String(sc);l.costSrc="sup";return}
  if(num(p.lastCost||p.cost)){l.cost=String(num(p.lastCost||p.cost));l.costSrc="last";return}
  const best=bestAnySupOffer(p);
  if(best){l.cost=String(num(best.price));l.costSrc="any_sup"}
}

/* параметры техники: регион, SIM, вилка Dyson, активация, оценка б/у, комплект */
const RG=["США","Япония","Европа","ОАЭ","Гонконг","РСТ/ЕАС"],SIMS=["eSIM only","SIM + eSIM","Dual nano-SIM"],PLUGS=["EU","UK","US"],ACTS=["Не активирован","Активирован"],GRADES=["A","B","C"],KITS=["Коробка","Кабель","Блок","Чек"];
const isDyson=p=>/dyson/i.test([p.brand,p.name,App.catPath(p.categoryId)].join(" "));
const isNewC=c=>!c||c==="Новый";
function defAttrs(p,cond){
  const d=R.def,a={};
  if(isDyson(p)){if(d.plug)a.plug=d.plug}
  else{if(d.region)a.region=d.region;if(App.isPhone(p)&&d.sim)a.sim=d.sim}
  if(isNewC(cond)){if(d.act&&App.isPhone(p))a.act=d.act}
  else{if(d.grade)a.grade=d.grade;if((d.kit||[]).length)a.kitList=d.kit.slice()}
  return a;
}

/* наценка по умолчанию из настроек и округление */
const rset=()=>{const r=App.settings().receive||{};return {m:num(r.markup),st:num(r.round)||10}};
const roundPrice=v=>{const st=rset().st||10;return v>0?Math.ceil(v/st)*st:0};
const sugg=c=>{const {m}=rset();return m>0&&c>0?roundPrice(c*(1+m/100)):0};

function autoPrice(l){
  const p=P(l.productId);if(!p||!App.can("price"))return;
  if(l.priceSrc!=="mk"&&(l.price!==""&&l.price!=null))return;
  if(num(p.price)&&l.priceSrc!=="mk")return;
  const s=validAmount(l.cost)?sugg(num(l.cost)):0;
  if(s){l.price=String(s);l.priceSrc="mk"}
  else if(l.priceSrc==="mk"){l.price="";l.priceSrc=""}
}

/* деньги: товары, доставка (делится пропорционально закупке), розничная оценка и оплата */
const goodsSum=()=>R.lines.reduce((x,l)=>x+lineQty(l)*App.kopeks(l.cost),0)/100;
const extraK=()=>{const g=goodsSum(),e=num(R.extra);return g>0&&e>0?e/g:0};
const landed=(l,rate=extraK())=>App.kopeks(num(l.cost)*(1+rate))/100;
const grand=()=>{
  const rate=extraK();
  return R.lines.reduce((x,l)=>x+lineQty(l)*App.kopeks(landed(l,rate)),0)/100;
};
const retailSum=()=>R.lines.reduce((x,l)=>x+retailKop(l),0)/100;

function syncFullPay(){
  if(R.payMode!=="full")return;
  const accs=S.finaccounts.filter(a=>a.active);
  const curAcc=(R.pays[0]&&R.pays[0].acc)||(accs.find(a=>a.kind!=="drawer")||accs[0]||{}).id||"";
  const g=Math.round(grand()*100)/100;
  R.pays=curAcc||g>0?[{acc:curAcc,amt:g>0?String(g):""}]:[];
}
const validPayment=p=>Number.isSafeInteger(App.amountCents(p.amt));
const paymentError=()=>{
  if(!canPay()||R.payMode==="debt")return "";
  if(R.payMode==="full")syncFullPay();
  if(R.payMode==="split"&&(!R.pays.length||R.pays.some(p=>!String(p.amt??"").trim()||!num(p.amt))))return "Укажите сумму каждой оплаты или выберите оплату в долг";
  if(R.pays.some(p=>!validPayment(p)))return "Укажите неотрицательные суммы оплаты до копейки";
  if(R.pays.some(p=>num(p.amt)>0&&!p.acc))return "Выберите счёт оплаты поставщику";
  if(App.kopeks(paidSum())>App.kopeks(grand()))return "Сумма оплаты превышает сумму прихода";
  return "";
};
const paidSum=()=>{
  if(R.payMode==="debt")return 0;
  if(R.payMode==="full")syncFullPay();
  return R.pays.reduce((a,p)=>a+(validPayment(p)?App.kopeks(p.amt):0),0)/100;
};
const canPay=()=>App.can("finance")&&!!R.supplierId;
const payList=()=>{
  if(!canPay()||R.payMode==="debt")return [];
  if(R.payMode==="full")syncFullPay();
  return R.pays.filter(p=>p.acc&&num(p.amt)>0).map(p=>({account_id:p.acc,amount:num(p.amt)}));
};

/* предзаказы и лист ожидания для подсказок на строках приёмки */
function demandInfo(pid){
  const pre=(S.preorders||[]).filter(o=>o.productId===pid&&["open","ordered"].includes(o.status));
  const wait=(S.waitlist||[]).filter(w=>w.productId===pid&&w.status==="open");
  return {pre,wait};
}

/* рыночный ориентир (iPhoriya / минимум рынка) */
function marketRef(p){
  if(!p||!App.matchMarketForProduct||!App.can("marketPrices"))return null;
  try{
    const m=App.matchMarketForProduct(p);
    if(!m||!m.matched)return null;
    const iph=m.iphoriya&&num(m.iphoriya.price)>0?m.iphoriya:null;
    const best=m.bestMarket&&num(m.bestMarket.price)>0?m.bestMarket:null;
    return iph?{label:"iPhoriya",price:num(iph.price),inStock:iph.inStock}:best?{label:best.shop||"Рынок",price:num(best.price),inStock:best.inStock}:null;
  }catch(e){return null}
}

/* разделить вставленный список кодов: строки, пробелы, запятые */
const splitCodes=v=>String(v||"").split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean);
// Preserve empty cells and original line numbers. Excel uses tabs, CSV uses
// semicolons or commas. Never infer a second phone from an adjacent cell.
const phoneColumns=['imei','imei2','serial_no'];
const columnName={imei:'IMEI',imei2:'IMEI 2',serial_no:'S/N'};
const columnKey=value=>({IMEI:'imei',IMEI1:'imei',IMEI2:'imei2',SN:'serial_no',SERIAL:'serial_no',SERIALNO:'serial_no',SERIALNUMBER:'serial_no',СЕРИЙНЫЙНОМЕР:'serial_no'})[codeKey(value).replace(/[\s_./-]/g,'')];
const looksTabular=raw=>/[\t;,]/.test(raw)&&(/\d{15}|\bIMEI[12]?\b/i.test(raw)||raw.includes('\t'));
const phoneTable=raw=>looksTabular(raw)&&/\d{15}|\bIMEI[12]?\b/i.test(raw);
function phoneSheet(raw,seen,stock,layout=''){
  const errors=[],rows=[],used=new Map();
  const lines=raw.split(/\r\n?|\n/).map((text,i)=>({text,n:i+1})).filter(r=>r.text.trim());
  if(!lines.length)return {rows,errors};
  const sep=raw.includes('\t')?'\t':raw.includes(';')?';':',';
  const cells=s=>s.split(sep).map(v=>codeKey(v).replace(/^"([^"]*)"$/,'$1').trim());
  const first=cells(lines[0].text).map(columnKey),header=first.includes('imei');
  const fields=header?first:layout==='sn'?['imei','serial_no']:phoneColumns;
  if(header){
    if(fields.includes(undefined)||new Set(fields).size!==fields.length){
      return {rows,errors:[`Строка ${lines[0].n}: оставьте один столбец IMEI и при необходимости IMEI 2 и S/N.`],header};
    }
    lines.shift();
  }else if(!layout&&lines.some(({text})=>cells(text).slice(1).some(Boolean))){
    return {rows,errors:['Выберите, какие номера стоят в соседних столбцах.']};
  }
  if(!lines.length)errors.push('Вставьте строки с номерами под заголовками');
  const records=!header&&layout==='list'?lines.flatMap(({text,n})=>cells(text).filter(Boolean).map(code=>({text:code,n}))):lines;
  for(const {text,n} of records){
    const values=cells(text),unit={};
    const issue=msg=>errors.push(`Строка ${n}: ${msg}`);
    if(values.length>fields.length){issue('Лишние столбцы. Вставьте только номера устройств');continue}
    for(const [i,field] of fields.entries()){
      const code=values[i]||'',name=columnName[field];
      if(!code&&field!=='imei')continue;
      const error=/^\d+([.,]\d+)?E[+-]\d+$/i.test(code)?'в Excel выберите текстовый формат и проверьте номер':App.valueError(code,field==='serial_no'?'req serial':'req imei');
      if(error||/\s/.test(code)){issue(`${name}: ${error||'уберите пробелы внутри номера'}`);continue}
      if(used.has(code))issue(`${name} ${code} повторяет ${used.get(code)}`);
      else if(seen.has(code))issue(`${name} ${code} уже есть в приёмке`);
      else if(stock.has(code))issue(`${name} ${code} уже есть в базе. Проверьте устройство отдельно`);
      if(!used.has(code))used.set(code,`${name} в строке ${n}`);
      unit[field]=code;
    }
    rows.push({n,unit});
  }
  return {rows,errors,header};
}
const scanIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3M7 8v8M10 8v8M13 8v8M16 8v8"/></svg>';
const scanButton=(id,label)=>`<button type="button" class="btn scanbtn" data-act="camScan" data-id="${id}" aria-label="${label}" title="${label}">${scanIcon}</button>`;

/* Отдельный приход без поставщика. Не меняем черновик накладной и чек кассы. */
// Seller receipt is a separate grant. Only an explicit posting restriction blocks it.
const canPostReceipt=()=>App.can("receive")&&!App.denied("docPost");
App.quickReceiveItem=p=>canPostReceipt()&&App.retailProduct(p)&&!App.isServiceItem(p)&&p.approval!=="pending_create";
const quickWarehouses=()=>rcvWhOpts().filter(([id])=>!App.isServiceWarehouse(id));
// Отдельно от обычного черновика. Сохраняем исходный запрос до подтверждения сервера.
const quickInFlight=new Map();
function quickPending(key){
  if(quickInFlight.has(key))return quickInFlight.get(key);
  let raw;
  try{raw=sessionStorage.getItem(key)}catch{return null}
  if(!raw)return null;
  try{
    const {head,lines,operator}=JSON.parse(raw);
    if(operator&&head?.type==="in"&&head.wh_to&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(head.request_id)&&
      Array.isArray(head.payments)&&!head.payments.length&&Array.isArray(lines)&&lines.length&&
      lines.every(l=>l.product_id&&Number.isSafeInteger(l.qty)&&l.qty>0&&App.isAmount(l.cost)&&l.sale_price===null&&
        Array.isArray(l.new_units)&&(!l.new_units.length||l.new_units.length===l.qty)))return {head,lines,operator};
  }catch{/* Не отправлять повреждённый документ. */}
  return {invalid:true};
}
function rememberQuick(key,value){
  if(value)quickInFlight.set(key,value);else quickInFlight.delete(key);
  try{
    if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key);
  }catch{/* при запрете хранилища остаётся копия в памяти вкладки */}
}
const quickDetails=p=>[p.memory,p.color,p.condition,p.sku&&"Арт. "+p.sku].filter(Boolean).join(" · ");
// После обрыва связи проверяем именно этот документ, включая случай, когда остатки уже обновились.
async function quickPosted(request){
  const {data,error}=await App.sb.from("stock_docs").select("id,num,status").eq("id",request).eq("type","in").maybeSingle();
  if(error)throw error;
  return data?.id===request&&data.status==="posted"?data:null;
}
function quickUnits(p,raw,seen,stock){
  if(App.isPhone(p)&&looksTabular(raw)){
    const sheet=phoneSheet(raw,seen,stock);
    if(!sheet.header)throw Error('Для таблицы укажите заголовки IMEI, IMEI 2, S/N. Для списка вставьте один IMEI в строке.');
    if(sheet.errors.length)throw Error(sheet.errors[0]);
    return sheet.rows.map(({unit})=>{
      for(const c of unitCodes(unit))seen.add(c);
      return clean({...unit,...expectation(null),condition:p.condition||'Новый'});
    });
  }
  const codes=splitCodes(raw);
  if(!codes.length)throw Error("Укажите "+App.codeName(p));
  return codes.map(code=>{
    const error=App.valueError(code,App.isPhone(p)?"imei":"serial");
    if(error)throw Error(error);
    const unit=App.parseCode(code,App.isPhone(p)),key=codeKey(code);
    if(seen.has(key))throw Error("Повторяется код "+code);
    if(stock.has(codeKey(code)))throw Error("Код "+code+" уже есть в базе. Проверьте устройство в полной приёмке.");
    seen.add(key);
    return clean({...unit,...expectation(null),condition:p.condition||"Новый"});
  });
}
ACT.quickReceive=id=>{
  if(!canPostReceipt()||App.ws==="service")return App.toast("Нет права принимать товар");
  const pos=App.ui.view==="pos",cost=App.can("cost"),operator=draftKey(),options=quickWarehouses();
  const wh=pos?App.posWarehouse():App.ui.stockWh||App.cashWh();
  if(!options.length||pos&&!options.some(([k])=>k===wh))return App.toast("Проверьте склад точки");
  const offline=()=>navigator.onLine===false||App.restoredPos||App.localPos?.offline()||pos&&App.posOperationsReady?.()===false;
  if(offline())return App.toast("Для приёмки подключитесь к сети и обновите каталог");
  if(id&&!App.quickReceiveItem(P(id)))return App.toast("Товар недоступен для быстрой приёмки");
  const key="icase_quick_in:"+App.me.id;
  let pending=quickPending(key);
  if(pending?.invalid)return App.toast("Не удалось восстановить приёмку. Сверьте приходы на складе перед новой приёмкой в другой вкладке");
  if(pending&&pending.operator!==operator)return App.toast("Изменились точка или права. Сверьте неподтверждённую приёмку на исходной точке");
  if(pending&&(!options.some(([k])=>k===pending.head.wh_to)||pos&&wh!==pending.head.wh_to))return App.toast("Есть неподтверждённая приёмка. Проверьте её на исходном складе");
  const selected=pending?.head.wh_to||(options.some(([k])=>k===wh)?wh:"");
  const fixed=pos||options.length===1;
  const target=pos?wh:options[0][0];
  App.openModal(App.head("Быстрая приёмка")+`<section id="fastIn">
    <div class="fi-warehouse">${fixed?`${App.ico("inbound")}<b>${esc(App.whName(target))}</b>`:App.fld("fiWh","Склад",App.sel("fiWh",[["","Выберите склад"],...options],selected))}</div>
    <div class="fi-search"><input id="fiQ" type="search" placeholder="Товар, артикул или штрихкод" aria-label="Добавить товар" autocomplete="off">${scanButton("fiQ","Сканировать товар")}</div>
    <div id="fiHits"></div><div id="fiRows"></div>
    <p class="muted fi-note">Без поставщика и оплаты. Для накладной или заказа используйте полную приёмку.</p>
    <div id="fiError" role="alert"></div></section>
    <div class="acts"><button type="button" class="btn pri" id="fiPost" disabled>Принять товар</button></div>`,{refresh:()=>{}});
  const root=$("#fastIn"),search=$("#fiQ"),hits=$("#fiHits"),rows=$("#fiRows"),post=$("#fiPost"),error=$("#fiError");
  const warehouse=()=>fixed?target:root.querySelector("#fiWh").value;
  const entries=new Map(),request=pending?.head.request_id||App.uuid();
  function lockPending(){
    root.querySelectorAll("input,button,textarea,select").forEach(el=>el.disabled=true);
    post.disabled=false;post.textContent="Проверить и повторить";
    error.textContent="Нет ответа. Сначала проверим предыдущий приход. Если его нет, повторим тот же документ.";
  }
  function summary(){
    let qty=0,total=0;
    const wh=warehouse();
    for(const {p,row} of entries.values()){
      const text=p.trackSerial?row.querySelector('textarea').value:'';
      let raw=p.trackSerial?splitCodes(text).length:row.querySelector('.fi-qty').value;
      const table=p.trackSerial&&App.isPhone(p)&&looksTabular(text);
      if(table){
        const sheet=phoneSheet(text,new Set(),new Map());
        raw=sheet.header&&!sheet.errors.length?sheet.rows.length:0;
        if(!raw)error.textContent=sheet.header?sheet.errors[0]:'Добавьте заголовки IMEI, IMEI 2, S/N или вставьте по одному IMEI в строке';
      }
      const n=App.valueError(raw,"req posint")?null:num(raw);
      qty+=(n??NaN);
      if(cost){
        const price=row.querySelector(".fi-cost").value;
        total+=n===null||App.valueError(price,"req pos")?NaN:n*App.amountCents(price);
      }
      const available=wh?(p.trackSerial?App.unitsOf(p.id,{wh}).length:App.qtyIn(P(p.id),wh)):null;
      row.querySelector("small").textContent=(wh?`В наличии: ${available} шт. · `:"")+(n===null?'Укажите количество или коды':`Приход: ${n} шт.`+(table?' · по строкам таблицы':''));
    }
    post.disabled=!entries.size;
    post.textContent=Number.isSafeInteger(qty)&&qty>0?`Принять ${qty} шт.`+(cost&&Number.isSafeInteger(total)&&total>0?" · "+money(total/100):""):"Принять товар";
  }
  function add(p){
    if(!App.quickReceiveItem(p))return;
    search.value=hits.textContent=error.textContent="";
    const old=entries.get(p.id),row=old?.row||document.createElement("div");
    if(!old){
      const title=esc(p.name),details=quickDetails(p),value=num(p.lastCost)||num(p.cost)||"";
      row.className="fi-line";
      row.innerHTML=`<div class="fi-title"><div><b>${title}</b>${details?`<span>${esc(details)}</span>`:""}<small></small></div>
        <button type="button" class="btn ghost fi-remove" aria-label="Убрать ${title}">×</button></div>
        <div class="fi-controls">${p.trackSerial?`<div class="fi-serial"><label>${App.codeLbl(p)}<textarea rows="1" placeholder="${App.isPhone(p)?'IMEI или таблица с заголовками':'Один или несколько кодов'}" spellcheck="false"></textarea></label><button type="button" class="btn scanbtn" aria-label="Сканировать ${App.codeLbl(p)}">${scanIcon}</button></div>`:
        `<div><label for="fiQty-${esc(p.id)}">Количество</label><div class="fi-step"><button class="btn" type="button" aria-label="Уменьшить">−</button><input id="fiQty-${esc(p.id)}" class="fi-qty" value="1" inputmode="numeric"><button class="btn" type="button" aria-label="Увеличить">+</button></div></div>`}
        ${cost?`<label>Закупка за шт., ₽<input class="fi-cost" value="${esc(value)}" inputmode="decimal" data-money autocomplete="off" placeholder="Укажите цену"></label>`:""}</div>`;
      entries.set(p.id,{p,row});
      row.querySelector(".fi-remove").onclick=()=>{entries.delete(p.id);row.remove();error.textContent="";summary();if(!entries.size)lookup()};
      row.querySelectorAll(".fi-step button").forEach((btn,i)=>btn.onclick=()=>{
        const q=row.querySelector(".fi-qty");q.value=Math.max(1,num(q.value)+(i?1:-1));q.dispatchEvent(new Event("input",{bubbles:true}));
      });
      if(p.trackSerial)row.querySelector(".scanbtn").onclick=()=>App.scan({title:"Сканируйте "+App.codeName(p),onCode:code=>{
        if(!row.isConnected)return false;
        const area=row.querySelector("textarea");area.value=[area.value,code].filter(Boolean).join("\n");area.dispatchEvent(new Event("input",{bubbles:true}));return false;
      }});
    }else if(!p.trackSerial){const q=row.querySelector(".fi-qty");q.value=num(q.value)+1}
    rows.prepend(row);summary();
    if(p.trackSerial)row.querySelector("textarea").focus();
  }
  function lookup(enter=false){
    const q=search.value.trim().toLowerCase();
    hits.textContent="";
    if(!q&&entries.size)return;
    const matches=[],exact=[];
    const words=q.split(/\s+/);
    for(const p of S.products){
      const code=q&&[p.sku,p.barcode].some(v=>v&&String(v).toLowerCase()===q);
      if(!code){
        if(matches.length>=12){if(!q)break;continue}
        const text=[p.name,p.barcode,p.sku,p.memory,p.color,p.brand].join(" ").toLowerCase();
        if(!words.every(w=>text.includes(w)))continue;
      }
      if(App.quickReceiveItem(p))(code?exact:matches).push(p);
    }
    const list=exact.length?exact:matches;
    if(enter&&q&&list.length===1&&(exact.length||!/^\d+$/.test(q)))return add(list[0]);
    if(!list.length)hits.textContent="Товар не найден. Проверьте код или создайте карточку в полной приёмке.";
    for(const p of list){
      const b=document.createElement("button");b.type="button";
      b.innerHTML=`<span><b>${esc(p.name)}</b><small>${esc(quickDetails(p))}</small></span><span aria-hidden="true">+</span>`;
      b.onclick=()=>add(p);hits.append(b);
    }
  }
  search.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();lookup(true)}};
  root.oninput=e=>{error.textContent="";if(e.target===search)lookup();summary()};
  if(pending){
    root.querySelector('.fi-search').hidden=true;
    rows.innerHTML=pending.lines.map(l=>`<div class="fi-line"><b>${esc(P(l.product_id)?.name||"Товар")}</b> · ${esc(l.qty)} шт.${cost?" · "+money(l.cost)+" за шт.":""}</div>`).join("");
    lockPending();
  }else if(id)add(P(id));else{
    search.value=pos?$("#posQ")?.value||"":"";
    lookup(!!search.value);
    if(!entries.size&&matchMedia("(pointer:fine)").matches)search.focus();
  }
  async function write(head,lines){
    if(pending){
      const found=await quickPosted(request);
      if(found)return found;
      if(operator!==draftKey()||!canPostReceipt()||App.can("cost")!==cost||!quickWarehouses().some(([k])=>k===head.wh_to)||pos&&head.wh_to!==App.posWarehouse())throw Error("Проверьте права и склад приёмки");
      if(lines.some(l=>!App.quickReceiveItem(P(l.product_id))||!!P(l.product_id).trackSerial!==!!l.new_units.length))throw Error("Карточка изменилась. Проверьте товар на складе");
    }
    rememberQuick(key,{head,lines,operator});
    try{
      const doc=await App.api.doc(head,lines,true);
      if(!doc?.num)throw Object.assign(Error("Нет номера документа"),{transport:true});
      return doc;
    }
    catch(e){
      if(!e.transport&&!/Документ уже сохранён|gateway|502|503|504|fetch|network|timeout|aborted/i.test(e.message)){
        rememberQuick(key,null);
        if(pending){pending=null;throw Object.assign(e,{retryRejected:true})}
        throw e;
      }
      pending={head,lines,operator};
      const found=await quickPosted(request).catch(()=>null);
      if(found)return found;
      throw e;
    }
  }
  function submit({head,lines}){
    return App.saveModal(post,()=>write(head,lines),["products","units","docs","preorders","waitlist","tasks"],
      doc=>`Приход ${doc.num} · ${lines.reduce((s,l)=>s+l.qty,0)} шт. · ${App.whName(head.wh_to)}`,()=>rememberQuick(key,null));
  }
  post.onclick=async()=>{
    if(post.disabled||!root.isConnected)return;
    error.textContent="";
    const dest=pending?.head.wh_to||warehouse(),seen=new Set(),lines=[];
    try{
      if(operator!==draftKey()||!canPostReceipt()||App.can("cost")!==cost||App.ws==="service")throw Error("Проверьте права и откройте приёмку заново");
      if(!quickWarehouses().some(([k])=>k===dest)||pos&&dest!==App.posWarehouse())throw Error("Проверьте склад приёмки");
      if(offline())throw Error("Для приёмки нужно подключение к сети");
      if(pending)return await submit(pending);
      if(search.value.trim())throw Error("Выберите найденный товар или очистите поиск");
      let stock;
      for(const {p,row} of entries.values()){
        const current=P(p.id);
        if(!App.quickReceiveItem(current)||current.trackSerial!==p.trackSerial||current.name!==p.name||quickDetails(current)!==quickDetails(p))throw Error("Карточка изменилась. Откройте приёмку заново");
        const units=p.trackSerial?quickUnits(p,row.querySelector("textarea").value,seen,stock??=receiptIndex()):[];
        const qty=p.trackSerial?units.length:row.querySelector(".fi-qty").value;
        const price=cost?row.querySelector(".fi-cost").value:0;
        const issue=App.valueError(qty,"req posint")||(cost&&App.valueError(price,"req pos"));
        if(issue)throw Error(p.name+": "+issue);
        lines.push({product_id:p.id,qty:num(qty),cost:App.amountCents(price)/100,sale_price:null,new_units:units});
      }
      const head={type:"in",wh_to:dest,note:"Быстрая приёмка",request_id:request,payments:[]};
      await submit({head,lines});
    }catch(e){
      if(pending)lockPending();
      if(e.retryRejected){post.disabled=true;post.textContent="Приход не проведён"}
      if(!pending||!e.transport)error.textContent=e.message||"Не удалось проверить приход. Проверьте подключение";
      error.scrollIntoView({block:"center"});
    }
  };
};

/* подсчёт ожидающих заказов поставщикам и черновиков */
const inScope=wh=>App.ws!=="pos"||!App.isServiceWarehouse(wh);
const openPOs=()=>(S.porders||[]).filter(o=>inScope(o.whId)&&["sent","partial"].includes(o.status));
const cloudDrafts=()=>(App.ui.rcvDrafts||[]).filter(d=>inScope(d.whTo)&&d.id!==R.draftId);
const historyDocs=()=>(S.docs||[]).filter(d=>inScope(d.whTo)&&d.type==="in"&&d.status==="posted").sort((a,b)=>String(b.postedAt||b.createdAt).localeCompare(a.postedAt||a.createdAt));

// A saved draft, an OCR import or a deleted line cannot redefine the order.
// Match by product; split prices use the same line order as po_doc_posted.
function orderCheck(){
  if(!R.poId)return null;
  const po=App.incomingReady()?App.byId('porders',R.poId):null;
  const issues=[],warns=[],rows=new Map();
  if(!po||!['sent','partial'].includes(po.status))issues.push('Заказ закрыт или недоступен. Обновите заказ');
  if(po?.whId&&po.whId!==R.wh)issues.push('Склад не совпадает с заказом');
  if(po?.supplierId&&po.supplierId!==R.supplierId)issues.push('Поставщик не совпадает с заказом');
  const row=id=>{
    if(!rows.has(id))rows.set(id,{id,name:P(id)?.name||'Товар недоступен',plan:0,qty:0,cents:0,prices:[],serialLines:[],valid:true});
    return rows.get(id);
  };
  let plan=0,actual=0,missing=0,excess=0,changed=0;
  for(const l of po?.lines||[]){
    const left=Math.max(0,l.qty-num(l.received));if(!left)continue;
    const x=row(l.productId);x.plan+=left;plan+=left;
    x.prices.push({qty:left,cost:App.kopeks(l.cost)});
  }
  for(const l of R.lines){
    const x=row(l.productId),q=lineQty(l);
    if(isSer(l))x.serialLines.push(l);
    x.qty+=q;actual+=q;x.valid&&=validAmount(l.cost);
    if(x.valid)x.cents+=q*App.kopeks(l.cost);
  }
  for(const x of rows.values()){
    const diff=x.qty-x.plan;
    // Restore scanner targets from live quantities, even after opening a cloud draft.
    let needed=Math.max(0,-diff);
    x.serialLines.forEach((l,i)=>{
      const q=lineQty(l),portion=i===x.serialLines.length-1?needed:Math.min(needed,Math.max(0,(x.prices[i]?.qty||0)-q));
      l.poQty=q+portion;needed-=portion;
    });
    missing+=Math.max(0,-diff);excess+=Math.max(0,diff);
    x.delta=0;
    if(App.can('cost')&&x.valid&&x.qty>0&&diff<=0){
      let left=x.qty,expected=0;
      for(const part of x.prices){const q=Math.min(left,part.qty);expected+=q*part.cost;left-=q;if(!left)break}
      x.delta=x.cents-expected;
      if(x.delta)changed++;
    }
    x.detail=[!x.plan?'Вне заказа':diff>0?`Лишних: ${diff}`:diff<0?`Не хватает: ${-diff}`:'',
      x.delta?`По закупке ${x.delta>0?'+':'−'}${money(Math.abs(x.delta)/100)}`:''].filter(Boolean).join(' · ');
  }
  if(po&&excess)issues.push(`Сверх заказа: ${excess} шт. Уберите лишнее из приёмки`);
  if(!actual)issues.push('Укажите количество или отсканируйте устройства');
  if(missing)warns.push(`Частичная поставка. В заказе останется ${missing} шт.`);
  if(changed)warns.push(`Цена отличается от заказа: ${changed} поз.`);
  return {po,issues,warns,plan,actual,missing,excess,rows};
}
function orderHtml(check){
  const {po,plan,actual,rows}=check;
  const differences=[...rows.values()].filter(x=>x.detail);
  return `<div class="rcv-match-head"><h2>${po?'Заказ '+esc(po.num):'Заказ недоступен'}</h2>
    ${po?`<b class="num">В приёмке ${actual} из ${plan} шт.</b>`:''}</div>
    ${po?`<div>${esc(App.byId('suppliers',po.supplierId)?.name||'Без поставщика')}</div>
    ${differences.length?`<div class="rcv-match-list">${differences.map(x=>`<button type="button" data-act="rcvLocate" data-id="${esc(x.id)}">
      <span><b>${esc(x.name)}</b><small class="${x.qty>x.plan?'badc':''}">${esc(x.detail)}</small></span>
      <span class="num">${x.qty} из ${x.plan} ›</span></button>`).join('')}</div>`:'<b class="okc">Расхождений по товарам нет</b>'}`:''}
    ${check.issues.map(s=>`<div class="badc">${esc(s)}</div>`).join('')}
    <div class="rcv-match-tools">
      ${po&&differences.length?'<button class="btn sm" data-act="rcvCopyDiff">Скопировать расхождения</button>':''}
      <button class="btn sm ghost" data-act="rcvRefreshPo">Обновить заказ</button>
      <button class="btn sm ghost" data-act="rcvPoOff">Отвязать заказ</button>
    </div>`;
}
ACT.rcvRefreshPo=async(_,btn)=>{
  if(saving||btn.disabled)return;
  btn.disabled=true;
  try{await App.reload(['porders','units']);App.render()}
  catch(e){App.toast(e.message)}finally{btn.disabled=false}
};
ACT.rcvLocate=id=>{
  const p=P(id);if(!p||saving)return;
  let i=R.lines.findIndex(l=>l.productId===id&&needsScan(l));
  if(i<0)i=R.lines.findIndex(l=>l.productId===id);
  if(i<0){
    const x=orderCheck()?.rows.get(id);if(!x?.plan)return;
    for(const part of x.prices){
      const l={productId:id,qty:0,units:[],poQty:part.qty,cost:String(part.cost/100),price:''};
      autoPrice(l);R.lines.push(l);
    }
    i=R.lines.findIndex(l=>l.productId===id);save();
  }
  App.ui.rcvLineFilter='all';App.render();
  const el=$(`[data-rscan="${i}"], [data-rl="${i}|qty"]`);
  el?.focus();el?.select();el?.scrollIntoView({block:'center'});
};
ACT.rcvCopyDiff=async()=>{
  const check=orderCheck();if(!check?.po)return;
  const text=[`Заказ ${check.po.num}${R.invoice?' · накладная '+R.invoice:''}`,
    ...[...check.rows.values()].filter(x=>x.detail).map(x=>`${x.name}: в поставке ${x.qty} из ${x.plan} шт. ${x.detail}`)].join('\n');
  try{await navigator.clipboard.writeText(text);App.toast('Расхождения скопированы')}
  catch{App.openModal(App.head('Расхождения по заказу')+`<textarea readonly rows="7" aria-label="Текст для поставщика">${esc(text)}</textarea><div class="acts"><button class="btn" data-act="close">Закрыть</button></div>`);$('#modal textarea')?.select()}
};

/* диагностика готовности приёмки */
function readiness(){
  const order=orderCheck(),issues=order?.issues||[],warns=order?.warns||[];
  if(!rcvWhOpts().some(([id])=>id===R.wh))issues.push("Выберите действующий склад");
  if(R.lines.some(l=>!receiveCandidate(P(l.productId))))issues.push("Проверьте соответствие товаров выбранному складу");
  const amountError=receiptAmountError(),amountsValid=!amountError;
  if(amountError)issues.push(amountError);
  if(num(R.extra)>0&&goodsSum()===0)issues.push("Для распределения доставки укажите закупочную цену");
  if(!R.lines.length)issues.push("Добавьте хотя бы один товар");
  const needSerial=R.lines.filter(l=>isSer(l)&&!(l.units||[]).length);
  if(needSerial.length&&!order)issues.push(`Не отсканирован IMEI / S/N у ${needSerial.length} поз.`);
  const serialError=receiptSerialError();if(serialError)issues.push(serialError);
  const mismatch=R.lines.filter(l=>isSer(l)&&l.invQty&&lineQty(l)&&lineQty(l)!==l.invQty);
  if(mismatch.length)warns.push(`Количество устройств отличается от накладной: ${mismatch.length} поз.`);
  const badQty=R.lines.filter(badQuantity);
  if(badQty.length)issues.push(`Неверное количество у ${badQty.length} поз.`);
  const error=paymentError();if(error)issues.push(error);
  if(amountsValid&&App.can("cost")){
    if(num(R.extra)>0&&goodsSum()>0){
      const delta=App.kopeks(grand())-App.kopeks(goodsSum())-App.kopeks(R.extra);
      if(delta)warns.push(`Округление доставки по единицам изменило итог на ${delta>0?"+":"−"}${money(Math.abs(delta)/100)}`);
    }
    const noCost=R.lines.filter(l=>lineQty(l)>0&&!(num(l.cost)>0)).length;
    if(noCost)warns.push(`Без цены закупки: ${noCost} поз.`);
    if(R.invTotal!==""&&R.invTotal!=null){
      const d=App.moneyDiff(goodsSum(),R.invTotal);
      if(d!==0)warns.push(`Расхождение с накладной: ${d>0?"+":"−"}${money(Math.abs(d))}`);
    }
  }
  const noPrice=R.lines.filter(l=>{const p=P(l.productId);return p&&!p.trackSerial&&lineQty(l)>0&&!(num(l.price)||num(p.price))}).length;
  if(noPrice)warns.push(`Без розничной цены: ${noPrice} поз.`);
  return {ok:!issues.length,issues,warns,amountsValid,order};
}

const blockedDraft=()=>!!(R.lines.length||R.draftId||R.poId)&&!rcvWhOpts().some(([id])=>id===R.wh);
ACT.rcvResume=()=>App.changeWorkspace("crm","receive");
VIEWS.receive={
  ownSearch:true,
  actions(){selectOperator();return blockedDraft()||serviceReceipt()?"":''},
  render(){
    selectOperator();
    if(blockedDraft()){
      const wh=App.byId("warehouses",R.wh);
      const resume=App.ws==="pos"&&App.can("stock")&&wh&&wh.active!==false;
      return `<section class="card"><h2>Черновик приёмки</h2>
        <p>Склад «${esc(App.whName(R.wh))}» недоступен в этом разделе. Состав и склад черновика сохранены.</p>
        ${resume?'<button class="btn pri" data-act="rcvResume">Продолжить в CRM</button>':
        '<button class="btn" data-act="rcvClear">Очистить черновик</button>'}</section>`;
    }
    if(!R.wh||!App.byId("warehouses",R.wh)||!rcvWhOpts().some(o=>o[0]===R.wh)){
      R.wh=(rcvWhOpts().find(o=>o[0]===App.cashWh())||rcvWhOpts()[0]||[""])[0];
    }
    if(R.lines.some(l=>!P(l.productId)))return `<section class="card">
      <h2>Часть товаров недоступна</h2><p>Состав приёмки сохранён. Обновите каталог перед продолжением.</p>
      <button class="btn" data-act="rcvReload">Обновить каталог</button>
      <button class="btn" data-act="rcvClear">Очистить приёмку</button></section>`;
    if(R.payMode==="full")syncFullPay();

    const tab=App.ui.rcvTab||"work";
    const tq=R.lines.reduce((a,l)=>a+lineQty(l),0);
    const waitCnt=openPOs().length+cloudDrafts().length;
    const topNav=`<div class="rcv-top-shell">
      <div class="seg rcv-tabs" role="group" aria-label="Приёмка">
        ${[["work","Приёмка"],["queue","Ожидают"],["history","История"]].map(([k,title])=>
          `<button type="button" class="${tab===k?"on":""}" aria-pressed="${tab===k}" data-act="rcvTab" data-id="${k}">${title}${k==="work"?` <b class="num" id="rcvCount">${tq?Math.min(tq,99):""}</b>`:k==="queue"?` <b id="rcvWaiting">${waitCnt?Math.min(waitCnt,99):""}</b>`:""}</button>`).join("")}
      </div>
      ${last?`<div class="rcv-done-strip">
        <div class="rcv-done-txt"><span class="pill ok">Проведено</span> <b>Приёмка ${esc(last.num)}</b> · ${last.qty} шт на «${esc(App.whName(last.wh))}»${App.can("cost")&&last.total?` · ${money(last.total)}`:""}</div>
        <div class="rcv-done-acts">
          <button type="button" class="btn sm pri" data-act="rcvTags">Печать ценников</button>
          <button type="button" class="btn sm" data-act="openDoc" data-id="${esc(last.id)}">Документ</button>
        </div>
      </div>`:""}
    </div>`;

    if(tab==="queue")return `<div class="rcv-page" data-nodirty>${topNav}${renderQueueTab()}</div>`;
    if(tab==="history")return `<div class="rcv-page" data-nodirty>${topNav}${renderHistoryTab()}</div>`;
    return `<div class="rcv-page" data-nodirty>${topNav}${renderWorkTab()}</div>`;
  },
  after(){
    if(blockedDraft())return;
    if(saving)busy(true);
    bind();
    loadDrafts();
    if(App.fillDocPhotos)App.fillDocPhotos();
    if(!marketLoaded&&App.ensureMarketCatalog&&App.can("marketPrices")){
      marketLoaded=true;
      App.ensureMarketCatalog().then(()=>{if(App.ui.view==="receive"&&R.lines.length&&!saving&&!$(".rcv-page [data-sure]")&&!$(".rcv-page :focus"))App.render()}).catch(()=>{});
    }
  }
};

/* ---------- ВКЛАДКА 1: ТЕКУЩАЯ ПРИЁМКА ---------- */
function rcvPhotosHtml(doc){
  const photos=doc?(doc.photos||[]):[];
  if(!photos.length)return "";
  return `<div class="phgrid rcv-ph-grid">${photos.map(p=>`<button type="button" class="ph" data-act="rcvPhView" data-id="${esc(p.path)}" title="${esc(App.dtt(p.at))}"><img data-dph="${esc(p.path)}" alt="Фото приёмки"></button>`).join("")}</div>`;
}
function renderWorkTab(){
  const cost=App.can("cost"),price=App.can("price");
  // Обновление каталога может произойти между стрелкой и Enter.
  const picker=document.activeElement?.id==="rcvQ"&&document.activeElement.value===query&&$("#rcvPick:not([hidden])");
  const selected=picker&&(picker.querySelector(".selected[data-rpick]")?.dataset.rpick||picker.dataset.missing);
  const tc=goodsSum(),rate=extraK(),validCosts=receiptCostsValid();
  const check=orderCheck(),po=check?.po;

  const supPricesCnt=R.supplierId?S.sprices.filter(x=>x.supplierId===R.supplierId).length:0;
  const hasExtra=Boolean(App.ui.rcvInvOpen||R.invTotal||R.extra||R.note&&R.note!=='По заказу '+po?.num);
  const part=serviceReceipt();

  const flt=App.ui.rcvLineFilter||"all";
  const needImeiCnt=R.lines.filter(needsScan).length;
  const noPriceCnt=R.lines.filter(l=>{const p=P(l.productId);return p&&(!(num(l.price)||num(p.price))||(cost&&!(num(l.cost)>0)))}).length;
  const preCnt=R.lines.filter(l=>{const d=demandInfo(l.productId);return d.pre.length||d.wait.length}).length;

  const indexedLines=R.lines.map((l,i)=>({l,i})).filter(({l})=>{
    if(flt==="imei")return needsScan(l);
    if(flt==="noprice"){const p=P(l.productId);return p&&(!(num(l.price)||num(p.price))||(cost&&!(num(l.cost)>0)))}
    if(flt==="demand"){const d=demandInfo(l.productId);return d.pre.length>0||d.wait.length>0}
    return true;
  });

  return `<div class="recv">
    <div class="rcv-main-col">
      ${check?`<section class="rcv-match" aria-label="Сверка с заказом">${orderHtml(check)}</section>`:''}

      ${App.singleShop()?receiptPurpose():""}
      <section class="card rcv-step-card">
        <div class="rcv-item-head rcv-doc-head">
          <h2>${R.draftId?`Черновик ${esc(R.draftNum||"")}`:"Накладная"}</h2>
          <button type="button" class="btn rcv-read-doc" data-act="rcvScanDoc">${App.ico("file")}Распознать по фото</button>
        </div>
        <div class="rcv-head-grid">
          ${App.singleShop()?"":App.fld("rcvWh","Склад приёмки",App.sel("rcvWh",rcvWhOpts(),R.wh,'data-rh="wh"'))}
          ${App.fld("rcvInv","№ накладной",App.inp("rcvInv",R.invoice,"text","ТН-418",'data-rh="invoice"'))}
          <div class="fld rcv-sup-fld">
            <label for="rcvSup">Поставщик ${supPricesCnt?`<small class="okc num">· прайс ${supPricesCnt} поз.</small>`:""}</label>
            <div class="row-f nowrap">
              ${App.sel("rcvSup",[["","Без поставщика"],...S.suppliers.map(s=>[s.id,s.name])],R.supplierId,'data-rh="supplierId"')}
              ${App.can("stock")?'<button type="button" class="btn sm" data-act="rcvSupNew" aria-label="Новый поставщик" title="Добавить поставщика">+</button>':""}
            </div>
          </div>
        </div>
        ${!App.can("stock")?'<p class="muted rcv-seller-note">Режим точки: закупочные цены подставятся автоматически и уйдут на проверку управляющему.</p>':""}
      </section>

      <section class="card rcv-step-card">
        <div class="rcv-item-head">
          <h2>${part?"Запчасти":"Товары"}</h2>
        <div class="rcv-quick-btns">
          <details class="rcv-add-menu">
            <summary class="btn sm">${part?"Добавить":"Добавить товар"} ▾</summary>
            <div class="rcv-add-dropdown">
              <button type="button" data-act="rcvNewItem">${part?"Новая запчасть":"Новый товар"}</button>
              <button type="button" data-act="rcvBulkModal">Список кодов</button>
              ${!part&&!R.poId?'<button type="button" data-act="rcvIphone">iPhone · фото</button><button type="button" data-act="rcvSamsung">Samsung</button>':""}
              ${!part?'<button type="button" data-act="rcvDevice">Каталог Apple</button>':""}
              ${supPricesCnt?`<button type="button" data-act="rcvSupCatalog">Из прайса (${supPricesCnt})</button>`:""}
            </div>
          </details>
        </div>
          ${R.lines.length?`<button class="btn sm ghost rcv-jump" data-act="rcvReview">К итогам ↓</button>`:""}
        </div>
        <div class="scanbar rcv-scanbar">
          ${scanButton("rcvQ","Сканировать камерой")}
          <input id="rcvQ" value="${esc(query)}" class="combo-inp" type="search" autocomplete="off" placeholder="${part?"Деталь или код":"Товар или код"}" aria-label="Поиск по названию, коду или IMEI">
          <div class="pick" id="rcvPick" data-selected="${esc(selected||"")}" hidden></div>
        </div>
        <div class="rcv-fold-row">
          <details class="rdef rcv-fold" id="receiptDetails" ${hasExtra?"open":""}>
            <summary>${cost?"Сверка и доставка":"Комментарий"}</summary>
            <div class="form" style="margin-top:10px">
              ${cost?App.fld("rcvInvT","Сумма накладной, ₽",App.inp("rcvInvT",R.invTotal,"money","0",'data-rh="invTotal" min="0"')):""}
              ${cost?App.fld("rcvExtra","Доставка (в закупку), ₽",App.inp("rcvExtra",R.extra,"money","0",'data-rh="extra" min="0"')):""}
              ${App.fld("rcvNote","Комментарий к документу",App.inp("rcvNote",R.note,"text","Примечание",'data-rh="note"'),"full")}
            </div>
          </details>
          ${part?"":defHtml()}
        </div>
        ${App.ui.rcvSupPickOpen&&R.supplierId?renderSupPriceQuickDrawer():""}

        ${R.lines.length>1||flt!=="all"?`<div class="rcv-lines-toolbar">
          <div class="chips">
            <button type="button" class="chip ${flt==="all"?"on":""}" data-act="rcvLineFilter" data-id="all">Все <b class="num">${R.lines.length}</b></button>
            ${needImeiCnt?`<button type="button" class="chip ${flt==="imei"?"on":""}" data-act="rcvLineFilter" data-id="imei">Нужен IMEI <b class="num">${needImeiCnt}</b></button>`:""}
            ${noPriceCnt?`<button type="button" class="chip ${flt==="noprice"?"on":""}" data-act="rcvLineFilter" data-id="noprice">Без цены <b class="num">${noPriceCnt}</b></button>`:""}
            ${preCnt?`<button type="button" class="chip ${flt==="demand"?"on":""}" data-act="rcvLineFilter" data-id="demand">Ждут клиенты <b class="num">${preCnt}</b></button>`:""}
          </div>
          ${cost&&price&&!part?`<div class="rcv-mass-price">
            <span class="muted">Цены для всех:</span>
            <button type="button" class="btn sm ghost" data-act="rcvMassPrice" data-id="market">= iPhoriya (где есть)</button>
            <button type="button" class="btn sm ghost" data-act="rcvMassPrice" data-id="15">+15% к закупке</button>
          </div>`:""}
        </div>`:""}

        <div class="rlines">
          ${R.lines.length
            ?(indexedLines.length
              ?indexedLines.map(({l,i})=>lineHtml(l,i,{cost,price,rate,validCosts,orderRow:check?.po&&check.rows.get(l.productId)})).join("")
              :`<div class="empty">По выбранному фильтру строк нет. <button type="button" class="btn sm" data-act="rcvLineFilter" data-id="all">Показать все (${R.lines.length})</button></div>`)
            :""}
        </div>
      </section>
    </div>

    <div class="rcv-summary">
    <aside class="card rsum rcv-aside">
      <h2 tabindex="-1" id="rcvReview">Итоги приёмки</h2>
      <div id="rcvCheck" aria-live="polite">${reviewHtml()}</div>
      ${cost?`<div id="rcvDiff">${diffHtml(tc)}</div>`:""}
      ${cost?payHtml():""}

      ${R.draftId?`<div class="rcv-photos-section">
        <div class="rcv-photos-label-row">
          <span class="rcv-photos-label">Вложения черновика</span>
          <label class="btn sm rcv-ph-add-btn"><input type="file" accept="image/*" capture="environment" multiple data-rcvphup="${esc(R.draftId)}" hidden>Прикрепить фото</label>
        </div>
        ${rcvPhotosHtml(App.byId("docs",R.draftId))}
      </div>`:""}
      <button type="button" class="btn ghost" data-act="rcvClear" ${started()?"":"disabled"}>Очистить</button>
    </aside>
    <div class="rcv-actions">
      ${canPostReceipt()?`<button type="button" class="btn pri big" data-act="rcvPost" ${R.lines.length?"":"disabled"}>Провести приёмку</button>`:'<span class="muted small">Можно сохранить черновик. Для проведения нужны права.</span>'}
      <button type="button" class="btn" data-act="rcvDraft" ${R.lines.length?"":"disabled"}>В черновик</button>
    </div>
    </div>
  </div>`;
}

ACT.rcvReview=()=>{const heading=$("#rcvReview");heading?.focus();heading?.scrollIntoView({block:"start"})};
ACT.rcvMore=()=>{
  if(saving||serviceReceipt())return;
  App.openModal(App.head("Операции")+`<div class="form">
    <button class="btn full" data-act="dealsList">Выкуп и комиссия</button>
    ${App.can("settings")?'<button class="btn full" data-act="openDocTpl" data-id="buyout">Шаблоны договоров</button>':""}
  </div>`);
};
function reviewHtml(){
  const rd=readiness(),cost=App.can("cost"),ret=retailSum(),tot=grand(),margin=App.moneyDiff(ret,tot);
  const qty=R.lines.reduce((n,l)=>n+lineQty(l),0);
  if(!R.lines.length)return `<p class="muted">Выберите ${serviceReceipt()?"запчасть":"товар"} в поиске или отсканируйте штрихкод.</p>`;
  return `<div class="rcv-ready-box ${rd.ok?(rd.warns.length?"warn":"ok"):"wait"}">
    <b>${rd.ok?(rd.warns.length?"Проверьте данные":"Можно проводить"):"Исправьте перед проведением"}</b>
    ${rd.issues.length?`<ul>${rd.issues.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}
    ${rd.warns.length?`<ul class="warns">${rd.warns.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}
    </div><div class="sumlines rcv-sumlines">
    <span>Количество</span><span class="num">${R.lines.filter(l=>lineQty(l)>0).length} поз. · <b id="rcvTq">${qty}</b> шт.</span>
    ${cost&&!rd.amountsValid?'<b>Итого</b><b class="num" id="rcvTt">—</b>':cost?`${num(R.extra)>0?`<span>По закупке</span><span class="num" id="rcvTc">${money(goodsSum())}</span>
    <span>Доставка</span><span class="num" id="rcvTe">${money(num(R.extra))}</span>`:""}
    <b>Итого</b><b class="num" id="rcvTt">${money(tot)}</b>
    ${ret>0?`<span>В рознице</span><span class="num" id="rcvRetail">${money(ret)}</span>
    ${R.lines.every(l=>num(l.cost)>0)?`<span>Маржа</span><b class="num ${margin>=0?"okc":"badc"}" id="rcvMargin">${money(margin)}</b>`:""}`:""}`:""}
    </div>`;
}

function renderSupPriceQuickDrawer(){
  const q=String(App.ui.rcvSupQ||"").trim().toLowerCase();
  const items=S.sprices.filter(x=>x.supplierId===R.supplierId&&(!q||String(x._s||x.name).toLowerCase().includes(q))).slice(0,40);
  const sup=(App.byId("suppliers",R.supplierId)||{}).name||"Поставщик";
  return `<div class="rcv-sup-drawer">
    <div class="rcv-sup-drawer-h">
      <b>Прайс «${esc(sup)}»</b>
      <input type="search" id="rcvSupQ" value="${esc(App.ui.rcvSupQ||"")}" placeholder="Поиск в прайсе" aria-label="Фильтр по прайсу поставщика">
      <button type="button" class="btn sm ghost" data-act="rcvSupCatalog">Скрыть</button>
    </div>
    <div class="rcv-sup-list">
      ${items.length?items.map(o=>{
        const linked=o.productId?P(o.productId):S.products.find(p=>!p.archived&&(p.name.toLowerCase()===o.name.toLowerCase()||(o.sku&&p.sku&&p.sku.toLowerCase()===o.sku.toLowerCase())));
        return `<div class="rcv-sup-row">
          <div class="rcv-sup-main">
            <b>${esc(o.name)}</b>
            <small class="muted">${[o.sku&&"арт. "+o.sku,o.stock,linked?"в каталоге CRM":"новый для каталога"].filter(Boolean).map(esc).join(" · ")}</small>
          </div>
          <b class="num">${money(o.price)}</b>
          <button type="button" class="btn sm ${linked?"pri":""}" data-act="rcvFromSupOffer" data-id="${esc(o.id)}">${linked?"+ В приёмку":"Создать"}</button>
        </div>`;
      }).join(""):'<div class="empty">В прайсе ничего не найдено</div>'}
    </div>
  </div>`;
}

/* ---------- ВКЛАДКА 2: ОЖИДАЮТ ПРИЁМКИ (ЗАКАЗЫ В ПУТИ И ЧЕРНОВИКИ) ---------- */
function renderQueueTab(){
  const pos=openPOs();
  const drs=cloudDrafts();
  const cost=App.can("cost");
  return `<div class="fgrid rcv-queue-grid">
    <section class="card">
      <div class="card-h"><h2>Заказы поставщикам в пути</h2><a class="btn sm" href="#suppliers">Все заказы →</a></div>
      ${pos.length?`<div class="rcv-qlist">${pos.map(o=>{
        const sup=(App.byId("suppliers",o.supplierId)||{}).name||"Без поставщика";
        const left=o.lines.reduce((s,l)=>s+Math.max(0,num(l.qty)-num(l.received)),0);
        const totQty=o.lines.reduce((s,l)=>s+num(l.qty),0);
        const sumLeft=o.lines.reduce((s,l)=>s+Math.max(0,num(l.qty)-num(l.received))*num(l.cost),0);
        return `<div class="rcv-qrow">
          <div class="rcv-qinfo">
            <div class="rcv-qtitle"><b>${esc(o.num)} · ${esc(sup)}</b> <span class="pill ${o.status==="partial"?"warn":"info"}">${o.status==="partial"?"частично принят":"отправлен"}</span></div>
            <small class="muted">Осталось принять: <b class="num">${left}</b> из ${totQty} шт · на склад «${esc(App.whName(o.whId))}»${o.expectedDate?" · ждём "+App.dt(o.expectedDate):""}</small>
          </div>
          <div class="rcv-qacts">
            ${cost&&sumLeft?`<b class="num rcv-qsum">${money(sumLeft)}</b>`:""}
            <button type="button" class="btn sm pri" data-act="poReceive" data-id="${esc(o.id)}">Принять поставку</button>
          </div>
        </div>`;
      }).join("")}</div>`:`<div class="empty">Нет активных заказов в пути. Заказы поставщикам создаются в разделе «Поставщики → Заказы» или из «Аналитики → Склад».</div>`}
    </section>

    <section class="card">
      <div class="card-h"><h2>Сохранённые черновики приёмки</h2></div>
      ${drs.length?`<div class="rcv-qlist">${drs.map(d=>{
        const q=d.lines.reduce((a,l)=>a+((l.newUnits||[]).length||num(l.qty)),0);
        const sup=d.supplierId?(App.byId("suppliers",d.supplierId)||{}).name||"":"Без поставщика";
        const sum=d.lines.reduce((a,l)=>a+(((l.newUnits||[]).length||num(l.qty))*num(l.cost)),0);
        return `<div class="rcv-qrow">
          <div class="rcv-qinfo">
            <div class="rcv-qtitle"><b>${esc(d.num)} · ${esc(sup)}</b></div>
            <small class="muted">${App.dtt(d.createdAt)} · ${d.lines.length} поз. (${q} шт) · «${esc(App.whName(d.whTo))}» · ${esc(App.nameOf(d.by))}</small>
          </div>
          <div class="rcv-qacts">
            ${cost&&sum?`<b class="num rcv-qsum">${money(sum)}</b>`:""}
            <button type="button" class="btn sm pri" data-act="rcvDraftOpen" data-id="${esc(d.id)}">Продолжить</button>
            ${App.rowActions(d.num,[],[["rcvDraftDel",d.id,"trash","Удалить черновик"]])}
          </div>
        </div>`;
      }).join("")}</div>`:`<div class="empty">Сохранённых черновиков нет. Нажмите «В черновик» в текущей приёмке, чтобы сохранить её в облаке и продолжить позже или с другого устройства.</div>`}
    </section>
  </div>`;
}

/* ---------- ВКЛАДКА 3: ИСТОРИЯ ПРИЁМОК ---------- */
ACT.whNewItem=async id=>{
  selectOperator();
  if(!App.navAllowed("receive")||!rcvWhOpts().some(([wh])=>wh===id))return App.toast("Склад недоступен");
  if(saving)return App.toast("Дождитесь сохранения приёмки");
  if(started()&&R.wh!==id)return App.toast("Сначала завершите приёмку на складе «"+App.whName(R.wh)+"»");
  R.wh=id;
  App.ui.rcvTab="work";
  App.closeModal();
  await App.changeWorkspace(App.ws,"receive");
  if(App.ui.view==="receive"&&R.wh===id&&$("#scrim").hidden)ACT.rcvNewItem();
};
ACT.rcvDocuments=()=>{App.selectWarehouse(R.wh,"docs");location.hash="docs"};
function renderHistoryTab(){
  const query=(App.ui.rcvHistoryQ||"").trim().toLowerCase();
  const matches=historyDocs().filter(d=>!query||[d.num,d.invoice,App.whName(d.whTo),App.byId("suppliers",d.supplierId)?.name,
    ...(d.lines||[]).map(l=>l.name||P(l.productId)?.name)].join(" ").toLowerCase().includes(query));
  const docs=matches.slice(0,App.ui.rcvHistoryLimit||50);
  const cost=App.can("cost");
  return `<section class="card">
    <div class="card-h"><h2>Проведённые приёмки</h2>${R.wh&&App.workspaceFor("docs")?`<button class="btn sm" data-act="rcvDocuments">Документы склада «${esc(App.whName(R.wh))}»</button>`:""}</div>
    <input type="search" class="rcv-history-search" id="rcvHistoryQ" aria-label="Поиск приёмок" placeholder="Номер, товар, поставщик" value="${esc(App.ui.rcvHistoryQ||"")}" autocomplete="off">
    ${docs.length?`<div class="tbl-wrap"><table>
      <thead><tr><th>Документ</th><th>Дата</th><th>Поставщик / накладная</th><th>Склад</th><th class="n">Позиций / шт</th>${cost?'<th class="n">Сумма прихода</th>':""}<th class="n row-ops">Действия</th></tr></thead>
      <tbody>${docs.map(d=>{
        const sup=d.supplierId?(App.byId("suppliers",d.supplierId)||{}).name||"—":"—";
        const qty=(d.lines||[]).reduce((s,l)=>s+num(l.qty),0);
        const sum=(d.lines||[]).reduce((s,l)=>s+num(l.qty)*num(l.cost),0);
        return `<tr>
          <td><b>${esc(d.num)}</b>${d.photos?.length?` <small class="muted">Фото: ${d.photos.length}</small>`:""}
            <div class="muted"><small>${esc(App.nameOf(d.by))}</small></div></td>
          <td class="num">${App.dtt(d.postedAt||d.createdAt)}</td>
          <td><b>${esc(sup)}</b>${d.invoice?`<div class="muted"><small>накл. ${esc(d.invoice)}</small></div>`:""}</td>
          <td>${esc(App.whName(d.whTo))}</td>
          <td class="n num">${(d.lines||[]).length} поз. · <b>${qty}</b> шт</td>
          ${cost?`<td class="n num"><b>${money(sum)}</b></td>`:""}
          <td class="n row-ops">${App.rowActions(d.num,[
            ["openDoc",d.id,"eye","Открыть приёмку","Открыть"],
            ["rcvDocTags",d.id,"tag","Подготовить ценники","Ценники"],
            ["rcvRepeatDoc",d.id,"copy","Повторить приёмку","Повторить"]
          ],[
            d.photos?.length&&["rcvPhDoc",d.id,"photo",`Фото приёмки (${d.photos.length})`],
            ["printStockDoc",d.id,"printer","Печать документа"]
          ])}</td>
        </tr>`;
      }).join("")}</tbody>
    </table></div>`:`<div class="empty">${query?"Ничего не найдено":"Проведённых приёмок пока нет"}</div>`}
    ${docs.length<matches.length?`<button type="button" class="btn" data-act="rcvHistoryMore">Показать ещё · ${docs.length} из ${matches.length}</button>`:""}
  </section>`;
}

ACT.rcvPhDoc=id=>{
  const d=App.byId("docs",id);if(!d||!(d.photos||[]).length)return;
  App.openModal(App.head((d.type==="in"?"Фото приёмки ":"Фото документа ")+esc(d.num))+`<div class="phgrid">${d.photos.map(p=>`<button type="button" class="ph" data-act="rcvPhView" data-id="${esc(p.path)}" title="${esc(App.dtt(p.at))}"><img data-dph="${esc(p.path)}" alt="Фото документа"></button>`).join("")}</div>`);
  if(App.fillDocPhotos)App.fillDocPhotos();
};
ACT.rcvDocTags=id=>{
  const d=App.byId("docs",id);if(!d)return;
  const pids=(d.lines||[]).map(l=>l.productId).filter(Boolean);
  const units=S.units.filter(u=>u.lastRef===d.num||u.originRef===d.num);
  App.tagReceiptWarehouse(d.whTo);
  if(App.tagsAddUnits)App.tagsAddUnits(pids,units);
  App.ui.printTab="tags";
  location.hash="print";
};
ACT.rcvRepeatDoc=(id,btn)=>{
  const d=App.byId("docs",id);if(!d)return;
  if(!rcvWhOpts().some(([wh])=>wh===d.whTo)||d.lines.some(l=>!P(l.productId)))return App.toast("Проверьте доступность склада и товаров");
  if(!App.rcvCanReplace(btn))return;
  query="";App.ui.rcvLineFilter="all";
  R=Object.assign(blank(),{
    wh:d.whTo,
    supplierId:d.supplierId||"",
    lines:(d.lines||[]).filter(l=>P(l.productId)).map(l=>{
      const p=P(l.productId);
      const row={productId:p.id,qty:p.trackSerial?0:Math.max(1,num(l.qty)),cost:num(l.cost)?String(num(l.cost)):"",price:num(p.price)?String(num(p.price)):"",units:[]};
      if(!row.cost)autoCost(row);
      return row;
    })
  });
  App.ui.rcvTab="work";
  save();App.render();
  App.toast("Позиции из "+d.num+" скопированы в новую приёмку");
};

/* ---------- ПАРАМЕТРЫ ПАРТИИ И ОПЛАТА ---------- */
function defHtml(){
  const d=R.def,o=(k,opts,lbl)=>`<label class="mini">${lbl}<select data-rd="${k}"><option value="">—</option>${opts.map(x=>`<option${d[k]===x?" selected":""}>${x}</option>`).join("")}</select></label>`;
  const used=!isNewC(d.cond),open=App.ui.rcvDefOpen===true;
  return `<details class="rdef rcv-fold" id="rcvDef" ${open?"open":""}><summary>Партия устройств</summary><div class="rdef-b">
    <label class="mini">Состояние<select data-rd="cond">${App.CONDS.map(c=>`<option${d.cond===c?" selected":""}>${c}</option>`).join("")}</select></label>
    ${o("region",RG,"Регион")}${o("sim",SIMS,"SIM")}${o("plug",PLUGS,"Вилка (Dyson)")}
    ${used?`${o("grade",GRADES,"Оценка вида")}<label class="mini">АКБ, %<input type="number" min="0" max="100" value="${esc(d.batt||"")}" data-rd="batt" style="width:80px"></label>
      <div class="mini">Комплект<div class="chips">${KITS.map(k=>`<button type="button" class="chip ${d.kit.includes(k)?"on":""}" data-act="rcvDefKit" data-id="${k}">${k}</button>`).join("")}</div></div>`:o("act",ACTS,"Активация")}
    ${R.lines.some(l=>(l.units||[]).length)?'<button type="button" class="btn sm" data-act="rcvDefApply">Применить к уже отсканированным</button>':""}
    <small class="muted">Автоматически проставляется каждому новому сканируемому устройству.</small></div></details>`;
}

function payHtml(){
  if(!App.can("finance"))return "";
  if(!R.supplierId)return "";
  const tot=grand(),pd=paidSum(),left=App.moneyDiff(tot,pd),valid=paymentPreviewValid();
  const accs=S.finaccounts.filter(a=>a.active);
  const mode=R.payMode||"debt";
  return `<div class="rpays rcv-pay-box">
    <h3 class="sub-h">Расчёт с поставщиком</h3>
    <div class="seg wide3 rcv-pay-seg">
      <button type="button" class="${mode==="debt"?"on":""}" data-act="rcvPayMode" data-id="debt">В долг</button>
      <button type="button" class="${mode==="full"?"on":""}" data-act="rcvPayMode" data-id="full">Оплачено</button>
      <button type="button" class="${mode==="split"?"on":""}" data-act="rcvPayMode" data-id="split">Частично</button>
    </div>
    ${mode==="debt"?`<div class="rcv-pay-summary">Поставка запишется в долг поставщику на <b class="num" id="rcvDebt">${valid?money(Math.max(0,tot)):"—"}</b><span hidden id="rcvPd">${money(0)}</span>. Погасить можно в «Финансы → Долги».</div>`:""}
    ${mode==="full"?(accs.length?`<div class="fld"><label for="rcvFullAcc">Счёт списания (<span id="rcvFullAmount">${valid?money(tot):"—"}</span>)</label>
      <select id="rcvFullAcc" data-rp="0|acc" aria-label="Счёт оплаты">${accs.map(a=>`<option value="${esc(a.id)}"${(R.pays[0]&&R.pays[0].acc)===a.id?" selected":""}>${esc(a.name)}${App.finBalance?" · "+money(App.finBalance(a)):""}</option>`).join("")}</select>
      <span hidden id="rcvPd">${money(pd)}</span><span hidden id="rcvDebt">${money(0)}</span></div>`
      :'<p class="muted">Нет активных счетов — создайте их в «Финансы → Счета и статьи».</p>'):""}
    ${mode==="split"?`
      ${R.pays.map((p,k)=>`<div class="row-f nowrap payrow"><select data-rp="${k}|acc" aria-label="Счёт"><option value="">Счёт…</option>${accs.map(a=>`<option value="${esc(a.id)}"${p.acc===a.id?" selected":""}>${esc(a.name)}</option>`).join("")}</select><input type="text" data-money inputmode="decimal" autocomplete="off" value="${esc(p.amt)}" data-rp="${k}|amt" placeholder="0" aria-label="Сумма"><button type="button" class="btn sm ghost" data-act="rcvPayDel" data-id="${k}" aria-label="Убрать">${App.ico("x","sm")}</button></div>`).join("")}
      <div class="row-f"><button type="button" class="btn sm" data-act="rcvPayAdd">+ Счёт</button>${left>0?`<button type="button" class="btn sm" data-act="rcvPayRest">Остаток</button>`:""}</div>
      <div class="sumlines"><span>Оплачено сейчас</span><span class="num" id="rcvPd">${valid?money(pd):"—"}</span><span>Останется в долг</span><b id="rcvDebt" class="num ${left<0?"badc":""}">${!valid?"—":left<0?"переплата "+money(-left):money(Math.max(0,left))}</b></div>
    `:""}
  </div>`;
}

ACT.rcvPayMode=m=>{
  R.payMode=["debt","full","split"].includes(m)?m:"debt";
  if(R.payMode==="debt")R.pays=[];
  else if(R.payMode==="full")syncFullPay();
  else if(R.payMode==="split"&&!R.pays.length){
    const a=S.finaccounts.find(x=>x.active&&x.kind!=="drawer")||S.finaccounts.find(x=>x.active);
    R.pays=[{acc:a?a.id:"",amt:""}];
  }
  save();App.render();
};

let drLoad=0;
function loadDrafts(force){
  if(!force&&Date.now()-drLoad<60e3)return;
  drLoad=Date.now();
  const operator=ownerKey;
  App.api.rcvDrafts().then(ds=>{
    if(operator!==draftKey())return;
    App.ui.rcvDrafts=ds;
    if(App.ui.view!=="receive")return;
    if(App.ui.rcvTab==="queue")return App.render();
    const badge=$("#rcvWaiting");
    const count=openPOs().length+cloudDrafts().length;
    if(badge)badge.textContent=count?String(Math.min(count,99)):"";
  }).catch(()=>{drLoad=0});
}

function diffHtml(tc){
  if(R.invTotal===""||R.invTotal==null||!validAmount(R.invTotal)||!receiptCostsValid())return "";
  const invT=num(R.invTotal);
  const d=App.moneyDiff(tc,invT);
  if(d===0)return '<p class="hint ok">Сумма сходится с накладной</p>';
  const planned=R.lines.reduce((x,l)=>x+Math.max(lineQty(l),isSer(l)?num(l.invQty||l.poQty):0)*App.kopeks(l.cost),0)/100;
  const unscanned=R.lines.reduce((x,l)=>x+(isSer(l)?Math.max(0,num(l.invQty||l.poQty)-lineQty(l)):0),0);
  if(unscanned>0&&App.moneyDiff(planned,invT)===0){
    return `<p class="hint ok">Позиции сходятся с накладной (${money(invT)}) — отсканируйте коды ещё для ${unscanned} устр.</p>`;
  }
  return "";
}

function markupLabel(cost,pr){
  if(!pr)return '<small class="badc">Цена не задана</small>';
  if(!App.can("cost")||!cost)return "";
  const diff=App.moneyDiff(pr,cost);
  return diff<0?'<small class="badc">ниже закупки!</small>':
    `<small class="num okc">+${money(diff)} (${Math.round(diff/cost*100)}%)</small>`;
}
const retailKop=l=>{
  const p=P(l.productId),pr=App.kopeks(num(l.price)||num(p?.price));
  return p?.trackSerial?(l.units||[]).reduce((n,u)=>n+(App.kopeks(u.price)||pr),0):lineQty(l)*pr;
};
const orderCount=x=>x.plan?`по заказу: ${x.qty} из ${x.plan} шт`:'вне заказа';
function lineHtml(l,i,{cost,price,rate,validCosts,orderRow}){
  const p=P(l.productId),ser=p.trackSerial,q=lineQty(l);
  const cVal=validAmount(l.cost)?num(l.cost):0,ldVal=validCosts?landed(l,rate):0;
  const pr=num(l.price)||num(p.price);
  const lineCostSum=q*ldVal,lineRetSum=validRetail(l)?retailKop(l)/100:0;
  const qStock=R.wh?App.qtyIn(p,R.wh):App.retailQty(p);
  const dem=demandInfo(p.id);
  const mkt=marketRef(p);
  const bestSup=cost?bestAnySupOffer(p):null;
  const cheaperSup=bestSup&&cVal>0&&num(bestSup.price)<cVal-50?bestSup:null;
  const isDev=App.isDevice?App.isDevice(p):ser;
  const mkPcts=isDev?[7,12,18]:[50,100,150];

  return `<div class="rline rcv-line ${needsScan(l)?"need-scan":""}" data-rcv-index="${i}">
    <div class="rcv-line-top">
      <div class="rcv-line-title">
        <div class="rcv-line-badges">
          <span class="rcv-idx num">#${i+1}</span>
          ${App.singleShop()?`<button class="shop-line" data-warehouse="${esc(R.wh)}" type="button" data-act="openProduct" data-id="${esc(p.id)}">${esc(p.name)}</button>`:`<b>${esc(p.name)}</b>`}
          ${orderRow?`<span class="pill info num" data-order-qty>${orderCount(orderRow)}</span>`:''}${l.invQty?`<span class="pill ${q===l.invQty?"ok":"warn"} num">по накладной: ${q} из ${l.invQty} шт</span>`:""}
          ${dem.pre.length?`<span class="pill warn">предзаказ: ${dem.pre.length} шт (в резерв)</span>`:""}
          ${dem.wait.length?`<span class="pill info">лист ожидания: ${dem.wait.length}</span>`:""}
        </div>
        <span class="sub">${esc([receiptCategory(p),p.condition,p.barcode?"ШК "+p.barcode:"",App.skuShow(p.sku)?"арт. "+App.skuShow(p.sku):"",`на складе сейчас: ${qStock} шт`].filter(Boolean).join(" · "))}</span>
      </div>
      <button type="button" class="btn sm ghost danger rremove" data-act="rcvDel" data-id="${i}" aria-label="Убрать товар" title="Убрать из приёмки">${App.ico("x","sm")}</button>
    </div>

    <div class="rcv-econ-grid">
      <div class="rcv-econ-cell qty">
        <span class="rcv-lbl">Количество</span>
        ${ser
          ?`<div class="rcv-ser-qty ${q?"ok":"wait"}"><span class="pill ${q?"ok":"warn"}">${App.codeLbl(p)}</span> <b class="num">${q} шт</b></div>`
          :`<div class="rq"><button type="button" class="btn sm" data-act="rcvQty" data-id="${i}|-1" aria-label="Меньше">−</button><input type="number" min="${R.poId?0:1}" value="${q}" data-rl="${i}|qty" aria-label="Количество"><button type="button" class="btn sm" data-act="rcvQty" data-id="${i}|1" aria-label="Больше">+</button></div>`}
      </div>

      ${cost?`<label class="rcv-econ-cell">
        <span class="rcv-lbl">Закупка за шт., ₽</span>
        <input type="text" data-money inputmode="decimal" autocomplete="off" value="${esc(l.cost??"")}" data-rl="${i}|cost" placeholder="0">
        <small class="rcv-sub-meta">
          ${l.costSrc==="sup"?'<span class="okc">из прайса поставщика</span>':l.costSrc==="any_sup"?'<span class="muted">лучший прайс опта</span>':l.costSrc==="last"?'<span class="muted">прошлая закупка</span>':""}
          <span class="muted num" data-ld="${i}">${validCosts&&rate&&cVal?`С доставкой ${money(ldVal)}`:""}</span>
          ${cheaperSup?` <button type="button" class="rcv-link-chip" data-act="rcvSetCost" data-id="${i}|${num(cheaperSup.price)}" title="Подставить цену из прайса">опт ${esc((App.byId("suppliers",cheaperSup.supplierId)||{}).name||"")}: ${money(cheaperSup.price)}</button>`:""}
        </small>
      </label>`:""}

      ${price?`<div class="rcv-econ-cell">
        <label class="rcv-lbl" for="rl_pr_${i}">Цена продажи, ₽ ${serviceReceipt()?"(общая с магазином) ":""}</label>
        <input id="rl_pr_${i}" type="text" data-money inputmode="decimal" autocomplete="off" value="${esc(l.price??"")}" data-rl="${i}|price" placeholder="${num(p.price)||0}">
        ${num(p.price)?`<small class="muted num">Сейчас ${money(p.price)}</small>`:""}
        <div class="rcv-price-tools">
          <span data-mk="${i}">${validCosts&&validAmount(l.price)?markupLabel(ldVal,pr):""}</span>
          <span class="rcv-mk-chips">
            ${cost&&cVal>0?mkPcts.map(pct=>`<button type="button" class="chip" data-act="rcvMarkup" data-id="${i}|${pct}">+${pct}%</button>`).join(""):""}
            ${mkt?`<button type="button" class="chip mkt" data-act="rcvSetPrice" data-id="${i}|${mkt.price}" title="Сравнять с ценой конкурента">${esc(mkt.label)}: ${money(mkt.price)}</button>`:""}
          </span>
        </div>
      </div>`:""}

      ${cost||price?`<div class="rcv-econ-cell sum num">
        <span class="rcv-lbl">Сумма строки</span>
        ${cost?`<b data-lsum="${i}">${validCosts?money(lineCostSum):"—"}</b>`:""}
        ${price?`<small class="muted" data-lrsum="${i}">${lineRetSum?`Розница ${money(lineRetSum)}`:""}</small>`:""}
      </div>`:""}
    </div>

    ${ser?renderSerialBlock(p,l,i,price):""}
  </div>`;
}

function renderSerialBlock(p,l,i,price){
  const units=l.units||[];
  const scanId=`rscan_${i}`;
  return `<div class="runits rcv-serial-box">
    <div class="rcv-serial-bar">
      ${scanButton(scanId,"Сканировать "+App.codeName(p))}
      <input id="${scanId}" class="uscan" data-rscan="${i}" placeholder="${App.codeLbl(p)} или список" autocomplete="off" aria-label="${App.codeName(p)}" aria-describedby="${scanId}_error">
      <button type="button" class="btn sm" data-act="rcvScanAdd" data-id="${i}">+ Добавить</button>
      ${App.isPhone(p)?`<button type="button" class="btn sm" data-act="rcvSheet" data-id="${i}">Из Excel</button>`:''}
    </div>
    <div class="badc rcv-scan-error" role="alert" id="${scanId}_error"></div>
    ${units.length?`<div class="runit-list">${units.map((u,j)=>unitHtml(p,l,u,i,j,price)).join("")}</div>`
      :`<div class="rcv-serial-empty">Пока не добавлено ни одного экземпляра — отсканируйте ${esc(App.codeName(p))} каждого устройства.</div>`}
  </div>`;
}

function unitHtml(p,l,u,i,j,price){
  const cond=u.condition||p.condition||"Новый";
  const isUsed=!isNewC(cond);
  const expanded=u._open??Boolean(isUsed||u.warn);
  const linkCodes=u.imei&&u.expected_unit===null;
  const a=u.attrs||{};
  const summaryTags=[
    cond,
    (!expanded||!linkCodes)&&u.imei2?'IMEI 2: '+u.imei2:'',
    (!expanded||!linkCodes)&&u.imei&&u.serial_no?'S/N: '+u.serial_no:'',
    u.battery_health?`АКБ ${u.battery_health}%`:"",
    a.region,a.sim,a.plug&&`вилка ${a.plug}`,a.act,a.grade&&`грейд ${a.grade}`,
    u.price?money(u.price):""
  ].filter(Boolean);

  return `<div class="runit ${expanded?"open":"compact"}">
    <div class="runit-head">
      <div class="rcv-u-main">
        <span class="rcv-u-idx num">#${j+1}</span>
        <b class="mono num">${esc(codeOf(u))}</b>
        ${u.imei&&!u.warn?'<span class="pill ok">IMEI</span>':""}
        ${u.warn?`<span class="pill warn">${esc(u.warn)}</span>`:""}
        <span class="rcv-u-tags">${summaryTags.map(t=>`<span class="rcv-utag">${esc(t)}</span>`).join("")}</span>
      </div>
      <div class="rcv-u-acts">
        <button type="button" class="btn sm ghost" data-act="rcvUnitToggle" aria-expanded="${expanded}" data-id="${i}|${j}">${expanded?"Свернуть":"Параметры"}</button>
        <button type="button" class="btn sm ghost danger rremove" data-act="rcvUnitDel" data-id="${i}|${j}" aria-label="Убрать экземпляр">${App.ico("x","sm")}</button>
      </div>
    </div>
    ${expanded&&linkCodes?`<div class="runit-labels">
      <label class="mini">IMEI 2<input type="text" inputmode="numeric" autocomplete="off" value="${esc(u.imei2||'')}" data-ru="${i}|${j}|imei2" data-alias="imei2" aria-describedby="alias_${i}_${j}" placeholder="Необязательно"></label>
      <label class="mini">Серийный номер<input type="text" autocomplete="off" spellcheck="false" value="${esc(u.serial_no||'')}" data-ru="${i}|${j}|serial_no" data-alias="serial_no" aria-describedby="alias_${i}_${j}" placeholder="Необязательно"></label>
      <div class="badc" role="alert" id="alias_${i}_${j}"></div>
    </div>`:''}
    ${expanded?`<div class="runit-fields">
      <label class="mini">Состояние<select data-ru="${i}|${j}|condition">${App.CONDS.map(c=>`<option${cond===c?" selected":""}>${c}</option>`).join("")}</select></label>
      <label class="mini">АКБ, %<input type="number" min="0" max="100" value="${esc(u.battery_health??"")}" data-ru="${i}|${j}|battery_health" placeholder="100"></label>
      ${attrSel(p,u,i,j)}
      ${price?`<label class="mini">Цена экз., ₽<input type="text" data-money inputmode="decimal" autocomplete="off" value="${esc(u.price??"")}" data-ru="${i}|${j}|price" placeholder="${num(l.price)||num(p.price)||""}"></label>`:""}
    </div>
    ${isUsed||u.attrs?`<div class="chips usum">${App.usedChips(u.attrs)}<button type="button" class="btn sm" data-act="rcvUsed" data-id="${i}|${j}">Чек-лист б/у</button></div>`:""}`:""}
  </div>`;
}

function attrSel(p,u,i,j){
  const a=u.attrs||{},cond=u.condition||p.condition;
  const s=(k,opts,lbl)=>`<label class="mini">${lbl}<select data-ru="${i}|${j}|attr:${k}"><option value="">—</option>${opts.map(o=>`<option${a[k]===o?" selected":""}>${o}</option>`).join("")}</select></label>`;
  return isDyson(p)?s("plug",PLUGS,"Вилка"):(s("region",RG,"Регион")+(App.isPhone(p)?s("sim",SIMS,"SIM"):"")+(isNewC(cond)?(App.isPhone(p)?s("act",ACTS,"Активация"):""):s("grade",GRADES,"Оценка")));
}

ACT.rcvUnitToggle=(arg,btn)=>{
  const [i,j]=String(arg).split("|").map(Number);
  const u=R.lines[i]&&R.lines[i].units&&R.lines[i].units[j];
  if(!u)return;
  u._open=btn.getAttribute('aria-expanded')!=='true';
  save();App.render();
};
ACT.rcvScanAdd=i=>{
  const el=document.querySelector(`[data-rscan="${+i}"]`);
  if(!el||!el.value.trim())return App.toast("Введите или отсканируйте код устройства");
  el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
};
ACT.rcvSetPrice=arg=>{
  const [i,pr]=String(arg).split("|");
  const l=R.lines[+i];if(!l||!(num(pr)>0))return;
  l.price=String(num(pr));l.priceSrc="mkt";
  save();App.render();
};
ACT.rcvSetCost=arg=>{
  const [i,c]=String(arg).split("|");
  const l=R.lines[+i];if(!l||!(num(c)>0))return;
  l.cost=String(num(c));l.costSrc="any_sup";
  autoPrice(l);save();App.render();
};
ACT.rcvMassPrice=mode=>{
  if(mode!=="market"&&!receiptCostsValid())return App.toast("Проверьте закупочные цены и доставку");
  let n=0;
  R.lines.forEach(l=>{
    const p=P(l.productId);if(!p)return;
    if(mode==="market"){
      const m=marketRef(p);
      if(m&&m.price>0){l.price=String(m.price);l.priceSrc="mkt";n++}
    }else{
      const pct=num(mode);
      if(pct>0&&num(l.cost)>0){l.price=String(roundPrice(num(l.cost)*(1+pct/100)));l.priceSrc="mk";n++}
    }
  });
  save();App.render();
  App.toast(n?`Обновлены розничные цены для ${n} поз.`:"Нет подходящих позиций с закупкой или ценой конкурента");
};
ACT.rcvSupCatalog=()=>{App.ui.rcvSupPickOpen=!App.ui.rcvSupPickOpen;App.render()};
ACT.rcvFromSupOffer=oid=>{
  const o=S.sprices.find(x=>String(x.id)===String(oid));if(!o)return;
  let p=o.productId?P(o.productId):S.products.find(x=>!x.archived&&(x.name.toLowerCase()===o.name.toLowerCase()||(o.sku&&x.sku&&x.sku.toLowerCase()===o.sku.toLowerCase())));
  if(p){
    if(!receiveCandidate(p))return wrongWarehouse();
    const i=ensureLine(p);
    R.lines[i].cost=String(num(o.price));
    R.lines[i].costSrc="sup";
    if(!p.trackSerial)R.lines[i].qty=num(R.lines[i].qty)+1;
    autoPrice(R.lines[i]);
    save();App.render();
    App.toast(`Добавлено в приёмку: ${p.name}`);
  }else{
    ACT.rcvNewItem("",o.name,o.price,o.sku||"");
  }
};

/* ---------- ПАКЕТНАЯ ВСТАВКА СПИСКА КОДОВ / ШК / IMEI ---------- */
ACT.rcvSheet=i=>openPhoneSheet(+i);
function openPhoneSheet(i,raw=''){
  const line=R.lines[i],p=line&&P(line.productId),receipt=R,wh=R.wh;
  const valid=()=>!saving&&App.ui.view==='receive'&&App.can('receive')&&ownerKey===draftKey()&&R===receipt&&R.wh===wh&&
    R.lines[i]===line&&isSer(line)&&line.productId===p.id&&P(p.id)?.name===p.name&&App.isPhone(P(p.id))&&receiveCandidate(P(p.id))&&!serviceReceipt();
  if(!p||!valid())return App.toast('Проверьте товар и склад приёмки');
  App.openModal(App.head('Телефоны из Excel')+`
    <section class="rcv-sheet">
      <b>${esc(p.name)}</b>
      <label for="sheetText">Вставьте номера из таблицы, по одному телефону в строке</label>
      <textarea id="sheetText" class="mono" rows="4" spellcheck="false" autocomplete="off" aria-describedby="sheetStatus sheetErrors" placeholder="IMEI&#9;IMEI 2&#9;S/N"></textarea>
      <div id="sheetFormat"><label for="sheetLayout">Столбцы без заголовков</label>
        <select id="sheetLayout"><option value="">Выберите формат</option><option value="auto">IMEI · IMEI 2 · S/N</option><option value="sn">IMEI · S/N</option><option value="list">Каждая ячейка: отдельный телефон</option></select></div>
      <b id="sheetStatus" role="status"></b>
      <div id="sheetErrors" class="badc" role="alert"></div>
      <div id="sheetPreview"></div>
    </section>
    <div class="acts"><button type="button" class="btn" data-act="close">Отмена</button>
      <button type="button" class="btn pri" id="sheetAdd" disabled>Добавить в приёмку</button></div>`,{wide:true});
  const input=$('#sheetText'),layout=$('#sheetLayout'),add=$('#sheetAdd');
  const initial=receiptBatch();
  function review({seen,stock}){
    const {rows,errors,header}=phoneSheet(input.value,seen,stock,layout.value);
    const count=rows.length;
    if(!valid())errors.unshift('Приёмка изменилась. Откройте таблицу заново');
    $('#sheetFormat').hidden=!!header;
    input.setAttribute('aria-invalid',String(!!errors.length));
    $('#sheetErrors').textContent=errors.join('\n');
    $('#sheetStatus').textContent=errors.length?`Ошибок: ${errors.length}. Исправьте таблицу`:count?`К добавлению: ${count} шт.`:'';
    $('#sheetPreview').innerHTML=errors.length?'':rows.slice(0,10).map(({n,unit})=>`<div class="sheet-row"><span class="muted">№ ${n}</span>${phoneColumns.map(k=>`<div><small>${columnName[k]}</small><span class="mono">${esc(unit[k]||'нет')}</span></div>`).join('')}</div>`).join('')+(count>10?'<small>Показаны первые 10 строк</small>':'');
    add.disabled=!count||!!errors.length;
    add.textContent=add.disabled?'Добавить в приёмку':`Добавить ${count} шт.`;
    return rows;
  }
  input.value=raw;
  input.oninput=layout.onchange=()=>review(initial);
  add.onclick=()=>{
    const rows=review(receiptBatch());if(add.disabled)return;
    const units=rows.map(({unit})=>newReceiptUnit(p,unit));
    line.units=(line.units||[]).concat(units);
    App.ui.rcvLineFilter='all';save();App.closeModal();App.render();
    focus(`#rscan_${i}`);App.toast(`Добавлено в приёмку: ${units.length} шт.`);
  };
  review(initial);
}
function routeSheet(raw,target){
  const phones=R.lines.map((l,i)=>({l,i})).filter(({l})=>isSer(l)&&App.isPhone(P(l.productId))&&(!R.poId||needsScan(l)));
  if(target&&phones.some(x=>x.i===+target))return openPhoneSheet(+target,raw);
  if(!target&&phones.length===1)return openPhoneSheet(phones[0].i,raw);
  App.toast('Выберите строку телефона и нажмите «Из Excel» рядом с полем IMEI');
}
function scanTargets(phoneOnly=false){
  return R.lines.map((l,i)=>({l,i,p:P(l.productId)})).filter(({l,p})=>needsScan(l)&&(!phoneOnly||App.isPhone(p)));
}
ACT.rcvBulkModal=(raw='')=>{
  const part=serviceReceipt();
  const targets=R.poId&&!part?scanTargets():[];
  App.openModal(App.head("Список кодов")+`
    <p class="muted">Укажите по одному коду в строке или разделите их пробелами.${part||R.poId?'':' Для новых IMEI откроется выбор модели Apple.'}</p>
    ${targets.length?App.fld('rcvTarget','Строка для IMEI / S/N',App.sel('rcvTarget',[['','Распознать штрихкоды и артикулы'],...targets.map(({p,i})=>[String(i),`№ ${i+1} · ${p.name}`])],'')):''}
    <div class="fld"><label for="rcvBulkTxt">${part?"Штрихкоды или артикулы запчастей":"Штрихкоды, артикулы или IMEI"}</label>
      <textarea id="rcvBulkTxt" rows="6" class="mono" placeholder="${part?"SP-12&#10;SP-21":"353912109482716&#10;353912109482724"}"></textarea></div>
    <div class="acts">
      <button type="button" class="btn" data-act="close">Отмена</button>
      <div id="rcvBulkError" class="hint bad" role="alert"></div>
      <button type="button" class="btn pri" data-act="rcvBulkRun">Распознать и добавить</button>
    </div>`);
  if(raw)$('#rcvBulkTxt').value=raw;
  setTimeout(()=>focus(raw&&targets.length?'#rcvTarget':'#rcvBulkTxt'),0);
};
ACT.rcvBulkRun=()=>{
  const text=$('#rcvBulkTxt').value,codes=splitCodes(text);
  if(!codes.length)return App.toast("Вставьте хотя бы один код");
  const target=$('#rcvTarget')?.value;
  if(!serviceReceipt()&&phoneTable(text))return routeSheet(text,target);
  if(target)return scanOrderLine(+target,codes);
  if(R.poId&&codes.some(c=>/^\d{15}$/.test(c))){
    const phones=scanTargets(true);
    if(phones.length===1&&codes.every(c=>/^\d{15}$/.test(c)))return scanOrderLine(phones[0].i,codes);
    return App.toast('Выберите строку заказа для IMEI или проверьте уже принятые устройства');
  }
  const batch=receiptBatch(),catalog=new Map(),unknownImeis=[],issues=new Set();
  for(const product of S.products){
    if(product.archived||!receiveCandidate(product))continue;
    for(const value of [product.barcode,product.sku]){
      if(!value)continue;
      const key=String(value).trim().toLowerCase();
      catalog.set(key,catalog.has(key)&&catalog.get(key)!==product?null:product);
    }
  }
  for(const raw of codes){
    const unit=batch.stock.get(codeKey(raw)),product=catalog.get(raw.toLowerCase());
    if(unit===null||product===null||(unit&&product&&unit.productId!==product.id))issues.add(ambiguousCode(raw));
    else if(unit&&(!P(unit.productId)||!receiveCandidate(P(unit.productId))))issues.add(raw);
    else if(!unit&&!product){
      if(!serviceReceipt()&&/^\d{15}$/.test(raw))unknownImeis.push(raw);
      else issues.add(raw);
    }
  }
  if(issues.size){
    $("#rcvBulkError").textContent="Ничего не добавлено. Проверьте коды и склад: "+[...issues].join(", ");
    return;
  }
  App.closeModal();
  let added=0;
  for(const raw of codes){
    const u=batch.stock.get(codeKey(raw));
    if(u){if(addUnit(P(u.productId),raw,{},null,batch))added++;continue}
    const p=catalog.get(raw.toLowerCase());
    if(!p)continue;
    const i=ensureLine(p);
    if(!p.trackSerial)R.lines[i].qty=num(R.lines[i].qty)+1;
    added++;
  }
  save();App.render();soldAsk();
  if(unknownImeis.length){
    if(serviceReceipt())return App.toast(`Добавлено: ${added}. IMEI принимаются на складе магазина`);
    ACT.rcvDevice(unknownImeis[0]);
    if(DP&&unknownImeis.length>1){
      DP.pendingCodes=unknownImeis.slice(1);
      drawDP();
    }
    App.toast(`Добавлено известных: ${added}. Выберите модель для новых IMEI (${unknownImeis.length} шт.)`+(batch.errors.length?' · '+batch.errors[0]:''));
    return;
  }
  App.toast(`Добавлено позиций: ${added}`+(batch.errors.length?' · '+batch.errors[0]:''));
};

/* ---------- ДОБАВЛЕНИЕ ПОЗИЦИЙ И ЭКЗЕМПЛЯРОВ ---------- */
function ensureLine(p){
  App.ui.rcvLineFilter="all";
  let i=R.lines.findIndex(l=>l.productId===p.id&&needsScan(l));
  if(i<0)i=R.lines.findIndex(l=>l.productId===p.id);
  if(i<0){
    const l={productId:p.id,qty:0,cost:"",price:"",units:[]};
    autoCost(l);autoPrice(l);
    R.lines.unshift(l);i=0;
  }
  return i;
}
const serviceReceipt=()=>App.isServiceWarehouse(R.wh);
const receiptCategory=p=>serviceReceipt()?App.serviceStock.categoryName(p):App.catName(p);
const receiveCandidate=p=>serviceReceipt()?App.eligibleServicePart(p):App.retailProduct(p);
// Для первой поставки общую карточку можно указать точным кодом или через заказ.
const searchCandidate=p=>serviceReceipt()?App.servicePart(p,R.wh):App.retailProduct(p);
const wrongWarehouse=()=>App.toast(serviceReceipt()?"Для устройства или серийного товара выберите склад магазина":"Для запчасти выберите склад сервиса");
function addProduct(p,{focusScan=true}={}){
  if(!receiveCandidate(p))return wrongWarehouse();
  App.ui.rcvTab="work";
  query="";App.ui.rcvLineFilter="all";
  const i=ensureLine(p);
  if(!p.trackSerial)R.lines[i].qty=num(R.lines[i].qty)+1;
  save();App.render();
  setTimeout(()=>focus(p.trackSerial&&focusScan?`[data-rscan="${i}"]`:"#rcvQ"),0);
}
const codeKey=c=>String(c||'').trim().toUpperCase();
const ambiguousCode=c=>c+' совпадает у нескольких устройств. Сверьте другой номер';
const receiptBatch=()=>({seen:new Set(allCodes().map(codeKey)),errors:[],stock:receiptIndex()});
// Keep alternate labels of the same physical device together across receipt lines.
function receiptIndex(){
  const index=new Map();
  for(const u of App.passportUnits())for(const c of [u.imei,u.imei2,u.serialNo])if(c){
    const key=codeKey(c);
    if(!index.has(key))index.set(key,u);
    else if(index.get(key)?.id!==u.id)index.set(key,null);
  }
  return index;
}
function receiptSerialError(stock){
  const seen=new Set(),devices=new Map();
  for(const [i,l] of R.lines.entries())for(const u of l.units||[]){
    if(!codeOf(u))return 'Укажите IMEI или серийный номер';
    let device,passport;
    for(const [code,field,rule] of [[u.imei,'imei','imei'],[u.imei2,'imei2','imei'],[u.serial_no,'serialNo','serial']]){
      if(!code)continue;
      const key=codeKey(code);
      const error=App.valueError(key,'req '+rule);
      if(error)return `${code}: ${error}`;
      if(seen.has(key))return `Код ${code} повторяется в приёмке`;
      seen.add(key);
      const found=stock?.get(key);
      if(found===null)return `Строка ${i+1}: код ${code} совпадает у нескольких устройств`;
      if(!found)continue;
      if(found.status==='in_transit')return `Строка ${i+1}: ${code} в пути. Откройте «Между магазинами»`;
      if(['in_stock','reserved','in_repair'].includes(found.status))return `Строка ${i+1}: ${code} уже на складе, в резерве или в ремонте`;
      if(codeKey(found[field])!==key)return `Строка ${i+1}: код ${code} записан в другом поле паспорта. Удалите экземпляр и отсканируйте его заново`;
      if(device&&device!==found.id)return `Строка ${i+1}: коды принадлежат разным устройствам`;
      if(devices.has(found.id))return `Строка ${i+1}: устройство уже добавлено в строку ${devices.get(found.id)}`;
      device=found.id;passport=found;
    }
    if(device&&!stock.get(codeKey(u.imei))&&!stock.get(codeKey(u.serial_no)))return `Строка ${i+1}: IMEI 2 уже есть в базе. Сверьте основной IMEI`;
    if(stock&&Object.hasOwn(u,'expected_unit')&&Object.entries(expectation(passport)).some(([k,v])=>u[k]!==v))return `Строка ${i+1}: данные устройства изменились. Удалите экземпляр и отсканируйте заново`;
    if(passport?.status==='sold'&&!u.expected_unit)return `Строка ${i+1}: устройство продано. Удалите экземпляр и отсканируйте заново для подтверждения`;
    if(device)devices.set(device,i+1);
  }
  return '';
}
function addUnit(p,code,extra={},target=null,batch=null){
  if(serviceReceipt()){wrongWarehouse();return false}
  const reject=message=>{if(batch)batch.errors.push(message);else App.toast(message);return false};
  const stock=batch?.stock||receiptIndex(),known=stock.get(codeKey(code));
  if(known===null)return reject(ambiguousCode(code));
  const isSerial=known&&codeKey(known.serialNo)===codeKey(code);
  const error=App.valueError(code,App.isPhone(p)&&!isSerial?'req imeiSn':'req serial');
  if(error)return reject(`${code}: ${error}`);
  const pc=App.parseCode(code,App.isPhone(p));if(!pc)return false;
  const c=pc.imei||pc.serial_no,key=c.toUpperCase();
  const added=batch?.seen||new Set(allCodes().map(codeKey));
  if(added.has(key))return reject(c+' уже есть в текущей приёмке');
  const u=stock.get(key);
  if(u===null)return reject(ambiguousCode(c));
  if(extra.force&&Object.entries(expectation(u)).some(([k,v])=>extra.force[k]!==v))return reject('Данные устройства изменились. Отсканируйте заново');
  if(u&&[u.imei,u.imei2,u.serialNo].some(v=>v&&added.has(codeKey(v))))return reject(c+' уже есть в текущей приёмке под другим кодом');
  if(u?.status==='in_transit')return reject(c+' в пути. Примите устройство через «Между магазинами»');
  if(u&&['in_stock','reserved','in_repair'].includes(u.status))return reject(c+' уже числится на складе'+(App.canViewUnit(u)&&u.whId?' «'+App.whName(u.whId)+'»':''));
  if(u&&u.status==="sold"&&!extra.force){
    if(SOLD.some(s=>s.uid===u.id))return reject(c+' уже ожидает проверки');
    SOLD.push({pid:p.id,code:c,extra,uid:u.id,expected:expectation(u),target,receipt:R});return false;
  }
  // Match unit_receive by a known primary key, even for a numeric S/N or an IMEI 2 scan.
  if(u){
    if(codeKey(u.serialNo)===key){pc.serial_no=u.serialNo;pc.warn='';delete pc.imei}
    else{
      if(!u.imei||stock.get(codeKey(u.imei))!==u)return reject('Проверьте основной IMEI устройства');
      pc.imei=u.imei;delete pc.serial_no;
    }
  }
  if(u&&!extra.force)App.toast("Устройство ранее было в базе — вернётся на склад");
  else if(pc.warn)App.toast(pc.warn);
  const unit=newReceiptUnit(p,pc,extra,u);
  const line=target||R.lines[ensureLine(p)];
  line.units.push(unit);
  if(batch)batch.seen.add(codeKey(codeOf(unit)));else save();
  return true;
}
function newReceiptUnit(p,pc,extra={},u=null){
  const cond=extra.condition||(p.condition&&p.condition!=="Новый"?p.condition:R.def.cond||"Новый");
  const x=Object.assign({},extra);delete x.force;
  const unit=Object.assign({imei:pc.imei||"",serial_no:pc.serial_no||"",condition:cond,battery_health:isNewC(cond)?"":(R.def.batt||""),price:"",warn:pc.warn||""},x,expectation(u));
  if(pc.imei2)unit.imei2=pc.imei2;
  unit.attrs=Object.assign(defAttrs(p,cond),extra.attrs||{});
  if(!Object.keys(unit.attrs).length)delete unit.attrs;
  return unit;
}

/* устройство мы уже продавали: возврат по чеку, выкуп или всё равно приход */
let SOLD=[];
function soldAsk(){
  if(!SOLD.length)return;
  const s=SOLD[0],u=App.passportUnit(s.uid),p=P(s.pid);
  const sale=u&&App.unitSaleItem(u)?.s,c=sale&&App.cust(sale.customerId);
  App.openModal(App.head("Это устройство мы уже продавали")+`<p><b>${esc(p?p.name:"")}</b> · <span class="mono">${esc(s.code)}</span></p>
    <p>${sale?`Продано ${App.dt(sale.createdAt)} по чеку <b>${esc(sale.num)}</b>${c?" — "+esc(c.name||"")+(c.phone?", "+esc(c.phone):""):""}.`:"Числится проданным в базе."} Как оформить поступление?</p>
    <div class="list-mini">
      ${sale?`<button type="button" data-act="rcvSoldRet" data-id="${esc(sale.id)}"><span><b>Возврат по чеку</b><small>клиент вернул покупку — деньги из кассы, устройство на склад</small></span></button>`:""}
      <button type="button" data-act="rcvSoldDeal"><span><b>Выкуп или Trade-In</b><small>выкупаем у клиента по договору с паспортом</small></span></button>
      <button type="button" data-act="rcvSoldGo"><span><b>Всё равно принять в накладную</b><small>например, возврат от поставщика или обмен по гарантии</small></span></button>
    </div>${SOLD.length>1?`<p class="muted">Ещё таких устройств в очереди: ${SOLD.length-1}</p>`:""}
    <div class="acts"><button type="button" class="btn" data-act="rcvSoldSkip">Пропустить</button></div>`);
}
ACT.rcvSoldGo=()=>{const s=SOLD.shift();const p=s&&P(s.pid);if(p&&s.receipt===R&&(!s.target||R.lines.includes(s.target)))addUnit(p,s.code,{...s.extra,force:s.expected},s.target);App.closeModal();App.render();if(SOLD.length)setTimeout(soldAsk,0)};
ACT.rcvSoldSkip=()=>{SOLD.shift();App.closeModal();if(SOLD.length)setTimeout(soldAsk,0)};
ACT.rcvSoldRet=id=>{SOLD=[];App.closeModal();location.hash="sales";setTimeout(()=>ACT.returnDlg(id),300)};
ACT.rcvSoldDeal=()=>{const s=SOLD.shift();SOLD=[];App.closeModal();if(!ACT.dealNew)return;ACT.dealNew();setTimeout(()=>{const e=document.getElementById("dlCode");if(e&&s){e.value=s.code;e.dispatchEvent(new Event("input",{bubbles:true}))}},50)};

function focus(sel){const el=document.querySelector(sel);if(el)el.focus()}

function scanOrderLine(i,codes){
  if(!R.lines[i]||!isSer(R.lines[i]))return;
  if(!$('#scrim').hidden)App.closeModal();
  if(App.ui.rcvLineFilter!=='all'){App.ui.rcvLineFilter='all';App.render()}
  addMany(i,codes);
  $(`#rscan_${i}`)?.scrollIntoView({block:'center'});
}
function handleCode(raw){
  const v=String(raw||"").trim();if(!v)return;
  const matches=App.searchProducts(v,{wh:R.wh,limit:2,accept:searchCandidate});
  if(!serviceReceipt()&&!R.poId&&/^S\/?N\s*[:#]\s*R[A-Z0-9]{10}$/i.test(v))return ACT.rcvSamsung(v);
  const parts=splitCodes(v);
  if(R.poId&&parts.some(c=>/^\d{15}$/.test(c))){
    const phones=scanTargets(true);
    if(phones.length===1&&parts.every(c=>/^\d{15}$/.test(c)))return scanOrderLine(phones[0].i,parts);
    if(!phones.length)return App.toast('Нет открытых строк для IMEI. Проверьте уже принятые устройства');
    return ACT.rcvBulkModal(v);
  }
  if(parts.length>1&&(!matches.length||parts.every(code=>App.findByCode(code,receiveCandidate))))return ACT.rcvBulkModal(v);
  const u=receiptIndex().get(codeKey(v));
  if(u===null)return App.toast(ambiguousCode(v));
  if(u){const p=P(u.productId);if(p&&addUnit(p,v)){App.render();setTimeout(()=>focus("#rcvQ"),0)}soldAsk();return}
  const p=S.products.find(x=>!x.archived&&[x.barcode,x.sku].some(c=>c&&String(c).toLowerCase()===v.toLowerCase()));
  if(p)return addProduct(p);
  if(!R.poId&&!serviceReceipt()&&/^SM-[A-Z0-9]{4,16}(?:\/DS)?$/i.test(v))return ACT.rcvSamsung(v);
  if(!R.poId&&!serviceReceipt()&&/^R[A-Z0-9]{10}$/i.test(v))return ACT.rcvSamsung(v);
  if(matches.length===1)return addProduct(matches[0]);
  if(matches.length>1)return "pick";
  const digits=v.replace(/\s/g,"");
  if(serviceReceipt()&&/^\d{8,14}$/.test(digits))return ACT.rcvNewItem(digits);
  if(/^\d{15}$/.test(digits))return ACT.rcvDevice(digits);
  if(App.isPartNo(digits))return serviceReceipt()?wrongWarehouse():App.rcvDevicePart(digits);
  if(/^\d{8,14}$/.test(digits))return ACT.rcvNewItem(digits);
  if(/^[A-Z0-9]{8,14}$/i.test(digits)&&/\d/.test(digits)&&/[A-Z]/i.test(digits))return ACT.rcvDevice(digits.toUpperCase());
  return "pick";
}

/* ---------- ОБРАБОТЧИКИ ВВОДА ---------- */
ACT.rcvHistoryMore=()=>{App.ui.rcvHistoryLimit=(App.ui.rcvHistoryLimit||50)+50;App.render()};
function bind(){
  $("#rcvHistoryQ")?.addEventListener("input",e=>{
    App.ui.rcvHistoryQ=e.target.value;App.ui.rcvHistoryLimit=50;App.render();
  });
  const supFilter=$("#rcvSupQ");
  if(supFilter){
    supFilter.addEventListener("input",()=>{
      App.ui.rcvSupQ=supFilter.value;
      const pos=supFilter.selectionStart;
      App.render();
      const nf=$("#rcvSupQ");if(nf){nf.focus();try{nf.setSelectionRange(pos,pos)}catch(e){}}
    });
  }
  const q=$("#rcvQ"),box=$("#rcvPick");if(!q||!box)return;
  const showCost=App.can("cost");
  let active=-1;
  const drawPick=(showInitial=false)=>{
    active=-1;
    const s=q.value.trim();
    if(!s&&!showInitial){box.hidden=true;return}
    const list=s
      ?App.searchProducts(s,{wh:R.wh,limit:12,accept:searchCandidate})
      :S.products.filter(searchCandidate).sort((a,b)=>(supCost(b)!=null)-(supCost(a)!=null)||(App.qtyIn(b,R.wh)>0)-(App.qtyIn(a,R.wh)>0)||App.coll(a.name,b.name)).slice(0,12);
    box.innerHTML=list.map(p=>{
      const qHere=R.wh?App.qtyIn(p,R.wh):App.retailQty(p);
      const sc=supCost(p);
      const cVal=showCost&&num(sc||p.lastCost||p.cost)?` · зак. ${money(sc||p.lastCost||p.cost)}${sc?" (прайс)":""}`:"";
      const dem=demandInfo(p.id);
      const demBadge=dem.pre.length?` · предзаказ ${dem.pre.length}`:"";
      return `<button type="button" data-rpick="${esc(p.id)}"><span>${esc(p.name)}<small> · ${esc(receiptCategory(p))}${p.trackSerial?" · "+App.codeLbl(p):""} · остаток ${qHere} шт.${cVal}${demBadge}</small></span><b class="num">${money(p.price)}</b></button>`;
    }).join("")
      +(serviceReceipt()?"":`<button type="button" data-rpick="__dev"><span><b>+ Устройство Apple по каталогу / IMEI…</b><small> · выбор модели, памяти и цвета</small></span></button>`)
      +`<button type="button" data-rpick="__item"><span><b>+ ${serviceReceipt()?"Новая запчасть":"Создать новый товар"}${s?` «${esc(s)}»`:""}</b><small> · ${serviceReceipt()?"для склада сервиса":"аксессуар или устройство"}</small></span></button>`;
    box.hidden=false;
  };
  const selected=box.dataset.selected;
  if(query||selected)drawPick(!!selected);
  if(selected){
    const items=[...box.querySelectorAll("[data-rpick]")];
    active=items.findIndex(el=>el.dataset.rpick===selected);
    if(active<0)box.dataset.missing=selected;
    else{
      items[active].classList.add("selected");
      box.scrollTop=Math.max(0,items[active].offsetTop+items[active].offsetHeight-box.clientHeight);
    }
  }
  q.addEventListener("input",()=>{delete box.dataset.missing;query=q.value;drawPick(false)});
  q.addEventListener('paste',e=>{
    const raw=e.clipboardData?.getData('text')||'';
    if(!R.poId&&!serviceReceipt()&&/\bSM-[A-Z0-9]+/i.test(raw)&&/\b(?:IMEI|S\/?N)/i.test(raw)&&!raw.includes("\t")){
      e.preventDefault();return ACT.rcvSamsung(raw);
    }
    if((!serviceReceipt()&&phoneTable(raw))||(/[\r\n;,]/.test(raw)&&splitCodes(raw).length>1)){
      e.preventDefault();ACT.rcvBulkModal(raw);
    }
  });
  q.addEventListener("click",()=>drawPick(!q.value.trim()));
  q.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!box.hidden){e.preventDefault();box.hidden=true;return}
    if(e.isComposing)return;
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      e.preventDefault();
      delete box.dataset.missing;
      if(box.hidden)drawPick(true);
      const items=box.querySelectorAll("[data-rpick]");
      if(!items.length)return;
      items[active]?.classList.remove("selected");
      active=e.key==="ArrowDown"?(active+1)%items.length:active<=0?items.length-1:active-1;
      items[active].classList.add("selected");
      items[active].scrollIntoView({block:"nearest"});
      return;
    }
    if(e.key==="Enter"){
      e.preventDefault();
      if(box.dataset.missing)return App.toast("Список изменился. Выберите товар ещё раз");
      if(!box.hidden&&active>=0)return box.querySelectorAll("[data-rpick]")[active].click();
      const v=q.value.trim();
      
      // Автодобавление: если введён штрих-код и найден ровно 1 товар — добавить сразу
      if(v&&/^[0-9]{8,15}$/.test(v)){
        const exact=S.products.filter(p=>searchCandidate(p)&&(p.barcode===v||p.sku===v));
        if(exact.length===1){
          query=q.value="";box.hidden=true;
          addProduct(exact[0]);
          return;
        }
      }
      
      query=q.value="";box.hidden=true;
      if(handleCode(v)==="pick"){query=q.value=v;drawPick()}
    }
  });
  box.addEventListener("pointerdown",()=>{box._picking=true;setTimeout(()=>{box._picking=false},350)});
  box.addEventListener("mousedown",e=>{if(e.target.closest("[data-rpick]"))e.preventDefault()});
  box.addEventListener("click",e=>{
    const b=e.target.closest("[data-rpick]");if(!b)return;
    e.preventDefault();
    const id=b.dataset.rpick,s=q.value.trim();
    query=q.value="";box.hidden=true;
    if(id==="__dev")return ACT.rcvDevice(/^\d{15}$/.test(s)?s:"");
    if(id==="__item")return ACT.rcvNewItem(/^\d{8,14}$/.test(s)?s:"",/^\d{8,14}$/.test(s)?"":s);
    const p=P(id);if(p)addProduct(p);
  });
  const host=q.closest(".scanbar");
  if(host)host.addEventListener("focusout",e=>{
    if(box._picking)return;
    if(!e.relatedTarget||!host.contains(e.relatedTarget))setTimeout(()=>{if(!box._picking)box.hidden=true},120);
  });

  document.querySelectorAll('.runit-labels').forEach(box=>{
    const fields=[...box.querySelectorAll('[data-alias]')],msg=box.querySelector('[role=alert]');
    const validate=el=>{
      const code=el.dataset.alias==='imei2'?el.value.replace(/\s/g,''):codeKey(el.value),error=App.valueError(code,el.dataset.alias==='imei2'?'imei':'serial')||
        (code&&allCodes().filter(c=>codeKey(c)===code).length>1?'Код повторяется в приёмке':'')||
        (code&&receiptIndex().has(code)?'Код уже есть в паспорте устройства':'');
      el.setAttribute('aria-invalid',String(!!error));msg.textContent=error;
      return !error;
    };
    fields.forEach((el,n)=>{
      el.onblur=()=>validate(el);
      el.onkeydown=e=>{
        if(e.key!=='Enter')return;
        e.preventDefault();e.stopPropagation();
        if(validate(el))(fields[n+1]||el.closest('.runits').querySelector('[data-rscan]')).focus();
      };
    });
  });
  document.querySelectorAll("[data-rscan]").forEach(el=>{
    const scan=codes=>{el.value='';addMany(+el.dataset.rscan,codes)};
    const enter=raw=>{
      const i=+el.dataset.rscan;
      if(looksTabular(raw)&&App.isPhone(P(R.lines[i].productId)))return openPhoneSheet(i,raw);
      scan(splitCodes(raw));
    };
    el.addEventListener('keydown',e=>{if(e.key!=='Enter')return;e.preventDefault();enter(el.value)});
    el.addEventListener('paste',e=>{const raw=e.clipboardData?.getData('text')||'';if(splitCodes(raw).length>1||looksTabular(raw)){e.preventDefault();enter(raw)}});
  });
  if(matchMedia("(pointer:fine)").matches&&document.activeElement===document.body)q.focus({preventScroll:true});
}

function addMany(i,codes){
    const line=R.lines[i];if(!line||!codes.length)return;
    const p=P(line.productId);
    const batch=receiptBatch();
    let ok=0;
    for(const c of codes)if(addUnit(p,c,{},line,batch))ok++;
    if(ok){
      save();
      if(App.ui.rcvLineFilter==='imei'&&!needsScan(line))App.ui.rcvLineFilter='all';
      App.render();
    }
    const field=$(`#rscan_${i}`),msg=$(`#rscan_${i}_error`);
    if(msg)msg.textContent=batch.errors.slice(0,3).join(' · ')+(batch.errors.length>3?` · Ещё ошибок: ${batch.errors.length-3}`:'');
    if(codes.length>1)App.toast(`Добавлено ${ok} из ${codes.length}`);
    if(!SOLD.length)field?.focus();
    soldAsk();
}

document.addEventListener("input",e=>{
  const t=e.target;if(!t||!t.dataset)return;
  if(t.dataset.rh){
    if(t.dataset.rh==="wh"&&t.value!==R.wh&&(R.poId||R.draftId||R.lines.length&&serviceReceipt()!==App.isServiceWarehouse(t.value))){
      t.value=R.wh;
      return App.toast("Сначала завершите текущую приёмку или очистите форму");
    }
    R[t.dataset.rh]=t.value;
    const clear=document.querySelector('[data-act="rcvClear"]');if(clear)clear.disabled=!started();
    if(t.dataset.rh==="wh"){query="";save();App.render();return}
    if(t.dataset.rh==="supplierId"){
      R.lines.forEach(l=>{if(!l.cost||l.costSrc){autoCost(l);autoPrice(l)}});
      if(!R.supplierId){R.pays=[];R.payMode="debt";App.ui.rcvSupPickOpen=false}
      save();App.render();return;
    }
    save();
    if(t.dataset.rh==="invTotal"||t.dataset.rh==="extra")totals();
    return;
  }
  if(t.dataset.rd){const k=t.dataset.rd;R.def[k]=t.value;save();if(k==="cond")App.render();return}
  if(t.dataset.rp){
    const [k,f]=t.dataset.rp.split("|");
    if(!R.pays[+k])R.pays[+k]={acc:"",amt:""};
    R.pays[+k][f]=f==="amt"&&t.validity.badInput?null:t.value;
    save();totals();return;
  }
  if(t.dataset.rl){
    const [i,f]=t.dataset.rl.split("|");
    const l=R.lines[+i];if(!l)return;
    l[f]=f==="qty"&&t.value!==''?num(t.value):t.value;
    if(f==="cost")l.costSrc="";
    if(f==="price")l.priceSrc="";
    if(f==="cost"){
      const was=l.price;autoPrice(l);
      const pe=document.querySelector(`[data-rl="${i}|price"]`);
      if(pe&&l.price!==was)pe.value=l.price;
    }
    save();totals();
    return;
  }
  if(t.dataset.ru){
    const [i,j,f]=t.dataset.ru.split("|");
    const u=(R.lines[+i]||{}).units&&R.lines[+i].units[+j];if(!u)return;
    if(t.dataset.alias){
      t.removeAttribute('aria-invalid');t.closest('.runit-labels').querySelector('[role=alert]').textContent='';
      u[f]=f==='imei2'?t.value.replace(/\s/g,''):codeKey(t.value);save();totals();return;
    }
    if(f.startsWith("attr:")){
      const k=f.slice(5);u.attrs=Object.assign({},u.attrs);
      if(t.value)u.attrs[k]=t.value;else delete u.attrs[k];
      save();return;
    }
    u[f]=t.value;save();totals();
    if(f==="condition"&&t.tagName==="SELECT")App.render();
  }
});

document.addEventListener("change",e=>{
  const t=e.target;
  if(t&&(t.dataset.rh||t.dataset.ru||t.dataset.rd||t.dataset.rp)&&t.tagName==="SELECT"){
    t.dispatchEvent(new Event("input",{bubbles:true}));
  }
});
document.addEventListener("toggle",e=>{
  if(e.target&&e.target.id==="rcvDef")App.ui.rcvDefOpen=e.target.open;
  if(e.target&&e.target.id==="receiptDetails")App.ui.rcvInvOpen=e.target.open;
},true);

ACT.rcvMarkup=arg=>{
  const [i,pct]=String(arg).split("|").map(Number),l=R.lines[i];
  if(!l||!validAmount(l.cost)||!(num(l.cost)>0))return;
  l.price=String(roundPrice(num(l.cost)*(1+pct/100)));
  l.priceSrc="mk";
  save();App.render();
};

function totals(){
  if(R.payMode==="full")syncFullPay();
  const tc=goodsSum(),tot=grand(),set=(id,v)=>{const e=$("#"+id);if(e)e.textContent=v};
  const review=$("#rcvCheck");
  if(review)review.innerHTML=reviewHtml();
  const check=orderCheck(),match=$('.rcv-match');
  if(check&&match)match.innerHTML=orderHtml(check);
  const count=R.lines.reduce((n,l)=>n+lineQty(l),0);
  set('rcvCount',count?String(Math.min(count,99)):'');
  const validCosts=receiptCostsValid(),valid=paymentPreviewValid();
  set("rcvFullAmount",valid?money(tot):"—");
  const post=document.querySelector('[data-act=rcvPost]');
  if(post?.dataset.sure){delete post.dataset.sure;post.textContent="Провести приёмку"}
  const markupRate=extraK();
  document.querySelectorAll(".rcv-line").forEach(row=>{
    const l=R.lines[row.dataset.rcvIndex];
    const ld=landed(l,markupRate),pr=num(l.price)||num(P(l.productId)?.price);
    const write=(key,v)=>{const e=row.querySelector(`[data-${key}]`);if(e)e.textContent=v};
    if(check?.po)write('order-qty',orderCount(check.rows.get(l.productId)));
    write("lsum",validCosts?money(lineQty(l)*ld):"—");
    write("ld",validCosts&&markupRate&&ld?`С доставкой ${money(ld)}`:"");
    const retail=validRetail(l)?retailKop(l):0;
    write("lrsum",retail?`Розница ${money(retail/100)}`:"");
    const m=row.querySelector("[data-mk]");
    if(m)m.innerHTML=validCosts&&validAmount(l.price)?markupLabel(ld,pr):"";
  });
  const pd=paidSum(),left=(App.kopeks(tot)-App.kopeks(pd))/100;
  set("rcvPd",valid?money(pd):"—");
  const db=$("#rcvDebt");
  if(db){
    db.textContent=!valid?"—":R.payMode==="debt"?money(Math.max(0,tot)):left<0?"переплата "+money(-left):money(Math.max(0,left));
    db.className="num "+(left<0&&R.payMode!=="debt"?"badc":"");
  }
  const d=$("#rcvDiff");if(d)d.innerHTML=diffHtml(tc);
}

ACT.rcvDefKit=k=>{const a=R.def.kit;const i=a.indexOf(k);i>=0?a.splice(i,1):a.push(k);save();App.render()};
ACT.rcvDefApply=()=>{
  let n=0;
  R.lines.forEach(l=>{
    const p=P(l.productId);
    (l.units||[]).forEach(u=>{
      if(!(p.condition&&p.condition!=="Новый"))u.condition=R.def.cond||u.condition;
      u.attrs=Object.assign({},u.attrs,defAttrs(p,u.condition));
      if(!isNewC(u.condition)&&R.def.batt)u.battery_health=R.def.batt;
      n++;
    });
  });
  save();App.render();App.toast("Шаблон партии применён к "+n+" шт.");
};
ACT.rcvPayAdd=()=>{
  if(!paymentPreviewValid())return App.toast("Проверьте суммы закупки и оплаты");
  R.payMode="split";
  const used=new Set(R.pays.map(p=>p.acc)),a=S.finaccounts.find(x=>x.active&&!used.has(x.id)),left=(App.kopeks(grand())-App.kopeks(paidSum()))/100;
  R.pays.push({acc:a?a.id:"",amt:left>0?String(left):""});
  save();App.render();
};
ACT.rcvPayDel=k=>{R.pays.splice(+k,1);if(!R.pays.length)R.payMode="debt";save();App.render()};
ACT.rcvPayRest=()=>{
  if(!paymentPreviewValid())return App.toast("Проверьте суммы закупки и оплаты");
  R.payMode="split";
  const left=(App.kopeks(grand())-App.kopeks(paidSum()))/100;if(left<=0)return;
  if(!R.pays.length)return ACT.rcvPayAdd();
  const p=R.pays[R.pays.length-1];
  p.amt=String((App.kopeks(p.amt)+Math.round(left*100))/100);
  save();App.render();
};
ACT.rcvQty=v=>{const [i,d]=v.split("|").map(Number),l=R.lines[i];if(!l)return;l.qty=Math.max(R.poId?0:1,num(l.qty)+d);save();App.render()};
ACT.rcvDel=i=>{R.lines.splice(+i,1);save();App.render()};
ACT.rcvUsed=v=>{
  const [i,j]=v.split("|").map(Number),u=R.lines[i]&&R.lines[i].units[j];if(!u)return;
  App.usedModal({title:"Параметры б/у · "+codeOf(u),attrs:u.attrs||{},battery:u.battery_health,onSave:r=>{
    u.attrs=r.attrs;if(r.kit)u.kit=r.kit;if(r.battery!=null)u.battery_health=r.battery;save();App.render();
  }});
};
ACT.rcvUnitDel=v=>{const [i,j]=v.split("|").map(Number);R.lines[i].units.splice(j,1);save();App.render()};
ACT.rcvClear=()=>{
  if(saving)return;
  App.openModal(App.head("Очистить приёмку?")+`<p>Данные этой формы будут удалены с устройства.${R.draftId?" Сохранённый на сервере черновик останется во вкладке «Ожидают».":""}</p>
    <div class="acts"><button type="button" class="btn" data-act="close">Отмена</button>
    <button type="button" class="btn danger" data-act="rcvClearConfirm">Очистить</button></div>`);
};
ACT.rcvClearConfirm=()=>{
  if(saving)return;
  App.closeModal();
  App.ui.rcvInvOpen=false;App.ui.rcvSupPickOpen=false;
  query="";App.ui.rcvLineFilter="all";
  R=Object.assign(blank(),{wh:R.wh});
  save();App.render();
};
ACT.rcvTags=()=>{
  if(!last)return;App.closeModal();
  const codes=new Set(last.codes);
  const units=S.units.filter(u=>u.lastRef===last.num&&[u.imei,u.imei2,u.serialNo].some(c=>c&&codes.has(codeKey(c))));
  App.tagReceiptWarehouse(last.wh);
  if(App.workflowPilot?.()&&last.batch){App.tagsForReceipt(last.batch,units)}
  else App.tagsAddUnits(last.productIds,units);
  App.ui.printTab="tags";location.hash="print";
};

/* ---------- ДОКУМЕНТ: ЧЕРНОВИК И ПРОВЕДЕНИЕ ---------- */
const clean=u=>{
  const o={};
  for(const k of ['expected_unit','expected_status','expected_sale'])if(Object.hasOwn(u,k))o[k]=u[k];
  ["imei","imei2","serial_no","condition","battery_health","price","kit","part_no"].forEach(k=>{
    if(u[k]!==""&&u[k]!=null)o[k]=k==="price"?String(num(u[k])):String(u[k]).trim();
  });
  if(u.attrs&&Object.keys(u.attrs).length)o.attrs=u.attrs;
  return o;
};

const validAmount=v=>!App.valueError(v,"money");
const receiptAmountError=()=>{
  if(!validAmount(R.extra))return "Проверьте стоимость доставки до копейки";
  if(!validAmount(R.invTotal))return "Проверьте сумму накладной до копейки";
  for(const [i,l] of R.lines.entries()){
    const pos=`Строка ${i+1}: `;
    if(!validAmount(l.cost))return pos+"проверьте закупочную цену до копейки";
    if(!validRetail(l))return pos+"проверьте цену продажи до копейки";
    if((l.units||[]).some(u=>!App.battOk(u.battery_health)))return pos+"проверьте ёмкость АКБ от 0 до 100 %";
  }
  return "";
};
const receiptCostsValid=()=>validAmount(R.extra)&&R.lines.every(l=>validAmount(l.cost));
const paymentPreviewValid=()=>receiptCostsValid()&&(R.payMode!=="split"||R.pays.every(p=>validAmount(p.amt)));
const validRetail=l=>validAmount(l.price)&&(l.units||[]).every(u=>validAmount(u.price));
async function saveDoc(forPost){
  if(!rcvWhOpts().some(([id])=>id===R.wh))throw new Error("Склад приёмки недоступен");
  if(R.lines.some(l=>!receiveCandidate(P(l.productId))))
    throw new Error(serviceReceipt()?"На склад сервиса можно принять только действующие запчасти без серийного учёта":"Проверьте товары и склад приёмки. Запчасти принимают на склад сервиса.");
  const error=paymentError();if(error)throw new Error(error);
  if(R.lines.some(badQuantity))throw new Error("Проверьте количество товара");
  const amountError=receiptAmountError();if(amountError)throw new Error(amountError);
  if(R.lines.some(l=>l.units?.length)){
    const serialError=receiptSerialError(receiptIndex());if(serialError)throw new Error(serialError);
  }
  const head={
    type:"in",wh_to:R.wh,supplier_id:R.supplierId||null,invoice:R.invoice||null,note:R.note||"Приёмка",po_id:R.poId||null,
    extra_cost:App.can("cost")?Math.max(0,num(R.extra)):0,payments:payList()
  };
  const rate=extraK();
  const lines=R.lines.filter(l=>!R.poId||lineQty(l)>0||(!forPost&&isSer(l))).map(l=>{
    const p=P(l.productId);
    return {
      product_id:p.id,qty:lineQty(l),cost:forPost?landed(l,rate):App.kopeks(l.cost)/100,
      sale_price:l.price!==""&&l.price!=null&&(!serviceReceipt()||num(l.price)!==num(p.price))?App.kopeks(l.price)/100:null,
      new_units:p.trackSerial?(l.units||[]).map(clean):[]
    };
  });
  if(!lines.length)throw new Error('Укажите количество хотя бы одного товара');
  if(!R.draftId){
    if(!R.requestId){R.requestId=App.uuid();save()}
    head.request_id=R.requestId;
  }
  return App.api.doc(head,lines,forPost,R.draftId||null);
}

ACT.rcvDraft=async(_,btn)=>{
  if(!R.lines.length||saving||btn.disabled||!App.can("receive"))return;
  busy(true);btn.disabled=true;
  try{
    const d=await saveDoc(false);
    R.draftId=d.id;R.draftNum=d.num;save();loadDrafts(true);
    App.toast("Черновик "+d.num+" сохранён — можно продолжить с любого устройства");
    App.render();
  }catch(e){App.toast(e.message)}finally{btn.disabled=false;busy(false)}
};

ACT.rcvDraftOpen=(id,el)=>{
  const d=(App.ui.rcvDrafts||[]).find(x=>x.id===id);if(!d)return;
  if(d.lines.some(l=>!P(l.productId)))return App.toast("В черновике есть недоступные товары. Обновите каталог");
  if(!App.rcvCanReplace(el))return;
  query="";App.ui.rcvLineFilter="all";
  const pays=(d.payments||[]).map(p=>({acc:p.account_id,amt:String(p.amount)}));
  R=Object.assign(blank(),{
    wh:d.whTo||R.wh,supplierId:d.supplierId,invoice:d.invoice,note:d.note==="Приёмка"?"":d.note,
    extra:d.extraCost?String(d.extraCost):"",poId:d.poId||"",draftId:d.id,draftNum:d.num,def:R.def,
    payMode:pays.length?"split":"debt",
    pays,
    lines:d.lines.filter(l=>P(l.productId)).map(l=>({
      productId:l.productId,qty:l.qty||0,cost:l.cost?String(l.cost):"",
      price:l.salePrice!==""&&l.salePrice!=null?String(l.salePrice):"",
      units:(l.newUnits||[]).map(u=>Object.assign({},u))
    }))
  });
  App.ui.rcvTab="work";
  save();App.render();App.toast("Открыт черновик "+d.num);
};

App.receiptDraftsRemoved=ids=>{
  selectOperator();
  drLoad=0;
  App.ui.rcvDrafts=(App.ui.rcvDrafts||[]).filter(d=>!ids.includes(d.id));
  if(R.draftId&&ids.includes(R.draftId)){
    R.draftId="";R.draftNum="";delete R.requestId;
    save();
  }
};
ACT.rcvDraftDel=async(id,el)=>{
  if(el.disabled)return;
  if(!App.confirm2(el,"Удалить черновик? Нажмите ещё раз"))return;
  el.disabled=true;
  try{
    await App.api.remove("stock_docs",id);
    App.receiptDraftsRemoved([id]);loadDrafts(true);App.toast("Черновик удалён");
  }catch(e){el.disabled=false;App.toast(e.message)}
};

ACT.rcvPost=async(_,btn)=>{
  if(!canPostReceipt())return App.toast("Нет права принимать товар");
  if(saving||btn.disabled)return;
  const rd=readiness();
  if(!rd.ok)return App.toast(rd.issues[0]);
  if(rd.warns.length&&!App.confirm2(btn,rd.order?.missing?`Принять ${rd.order.actual} шт. частично`:"Провести как есть")){
    App.toast(rd.warns.join(" · ")+". Нажмите ещё раз для подтверждения");
    return;
  }
  busy(true);btn.disabled=true;
  try{
    const doc=await saveDoc(true);
    const codes=new Set(allCodes().map(codeKey));
    const accepted=R.lines.filter(l=>lineQty(l)>0);
    last={
      id:doc.id,num:doc.num,wh:R.wh,qty:R.lines.reduce((a,l)=>a+lineQty(l),0),
      total:grand(),paid:canPay()?paidSum():0,supplier:!!R.supplierId,
      productIds:accepted.map(l=>l.productId),
      batch:accepted.map(l=>({id:l.productId,qty:lineQty(l)})),
      codes:[...codes],
      serial:R.lines.filter(l=>isSer(l)).reduce((a,l)=>a+lineQty(l),0)
    };
    R=Object.assign(blank(),{wh:R.wh,def:R.def});save();
    query="";App.ui.rcvLineFilter="all";
    try{
      last.stale=await App.reload(["products","partlinks","units","docs","porders","preorders","waitlist","repairs","tasks"])===false;
    }catch{last.stale=true}
    loadDrafts(true);
    if(App.ui.view==="receive"){
      App.render();
      if($("#scrim").hidden)postDone();
    }else App.toast("Приёмка "+doc.num+" проведена");
  }catch(e){
    App.toast(e.message||"Ошибка проведения приёмки");
  }finally{btn.disabled=false;busy(false)}
};

/* после проведения: итог и печать этикеток только на принятое */
function postDone(){
  if(!last)return;
  const cost=App.can("cost"),debt=Math.max(0,Math.round((last.total-last.paid)*100)/100);
  App.openModal(App.head("Приёмка "+esc(last.num)+" проведена")+`<div class="tiles">
    <div class="tile"><span>Принято на склад</span><b class="num">${last.qty} шт</b><small>${esc(App.whName(last.wh))}</small></div>
    ${cost?`<div class="tile"><span>Сумма прихода</span><b class="num">${money(last.total)}</b><small>с учётом доставки</small></div>`:""}
    ${cost&&last.supplier?`<div class="tile"><span>${debt>0?"В долг поставщику":"Оплачено поставщику"}</span><b class="num ${debt>0?"warnc":"okc"}">${money(debt>0?debt:last.paid)}</b><small>${debt>0&&last.paid?"оплачено "+money(last.paid):debt>0?"Финансы → Долги":"расчёт закрыт"}</small></div>`:""}
  </div>
  ${last.stale?'<p class="hint warn">Не удалось обновить остатки. Приёмка проведена, повторять её не нужно.</p>':""}
  <p class="muted">${App.workflowPilot?.()?"По одной этикетке на каждую принятую единицу. Для серийных устройств на этикетке печатается IMEI или серийный номер.":"Готовы ценники и этикетки со штрихкодом / IMEI на принятую партию."}</p>
  <div class="acts">
    ${App.isServiceWarehouse(last.wh)?`<button type="button" class="btn" data-act="whOpen" data-id="${esc(last.wh)}">Запчасти и категории</button>`:""}
    <button type="button" class="btn" data-act="openDoc" data-id="${esc(last.id)}">Открыть документ</button>
    <button type="button" class="btn" data-act="close">Продолжить работу</button>
    <button type="button" class="btn pri" data-act="rcvTags">Печать этикеток</button>
  </div>`);
}

/* ---------- НОВЫЙ ПОСТАВЩИК ---------- */
ACT.rcvSupNew=()=>{
  App.openModal(App.head("Новый поставщик")+`<div class="form">
    ${App.fld("nsName","Название поставщика",App.inp("nsName","","text","Например: Опт Горбушка"))}
    ${App.fld("nsPhone","Телефон / контакт",App.inp("nsPhone","","tel","+7"))}
  </div>
  <div class="acts"><button type="button" class="btn" data-act="close">Отмена</button><button type="button" class="btn pri" data-act="rcvSupSave">Добавить</button></div>`);
  setTimeout(()=>focus("#nsName"),0);
};
ACT.rcvSupSave=async(_,btn)=>{
  if(!App.val("nsName"))return App.toast("Укажите название поставщика");
  btn.disabled=true;
  try{
    const s=await App.api.insert("suppliers",{name:App.val("nsName"),phone:App.val("nsPhone")||null});
    await App.reload(["suppliers"]);
    R.supplierId=s.id;save();App.closeModal();App.render();
    App.toast("Поставщик добавлен и выбран");
  }catch(e){btn.disabled=false;App.toast(e.message)}
};

/* ---------- НОВЫЙ ТОВАР (АКСЕССУАР / ТЕХНИКА) ---------- */
ACT.rcvIphone=()=>{
  if(serviceReceipt()||R.poId)return App.toast("Для заказа выберите строку нужного устройства");
  ACT.rcvNewItem("","","","",{...App.iphonePhotoLabel(""),apple:true});
};
ACT.rcvSamsung=(raw="")=>{
  if(serviceReceipt()||R.poId)return App.toast("Для заказа выберите строку нужного устройства");
  const label=App.samsungLabel(typeof raw==="string"?raw:"");
  if(label.conflict)return App.toast("На этикетке разные коды. Введите одно устройство.");
  ACT.rcvNewItem("","","","",label);
};
function deviceFields(x){
  return `<div class="full">
    <div class="row-f">
      <button type="button" class="btn pri" id="sgCameraBtn">Снять наклейку</button>
      <button type="button" class="btn" id="sgFileBtn">Выбрать фото</button>
    </div>
    <input hidden type="file" id="sgCamera" accept="image/*" capture="environment">
    <input hidden type="file" id="sgFile" accept="image/*">
    <p class="muted" id="sgPhotoStatus" role="status">Поместите в кадр одну наклейку целиком. Фото обрабатывается на устройстве.</p>
    <img hidden id="sgPreview" alt="Наклейка для сверки" style="max-width:100%;max-height:220px;object-fit:contain">
  </div>`+'<p class="full muted" id="sgHint" role="status">Введите S/N. Для нового устройства добавьте IMEI или код модели с коробки.</p>'+
    [["sgSerial","Серийный номер",x.serial,"S/N"],["sgImei","IMEI",x.imei,"15 цифр"],
     ["sgSecond","IMEI 2",x.imei2,"Если есть"],["sgCode",x.apple?"Артикул Apple":"Код модели",x.code,x.apple?"Part No.":"SM-S948B"],
     ["sgModel","Модель",x.model,x.apple?"iPhone":"Galaxy"],["sgMemory","Память",x.memory,"256 ГБ"],["sgColor","Цвет","",""]]
    .map(([id,label,value,ph],index)=>{
      const field=App.fld(id,label,App.inp(id,value,"text",ph));
      return index<4?`<div class="row-f nowrap scan-entry">${field}${scanButton(id,"Сканировать "+label)}</div>`:field;
    }).join("")+
    '<button type="button" class="btn full" id="sgExisting" hidden>Открыть найденное устройство</button>';
}
function deviceIdentity(){
  const serial_no=codeKey(App.val("sgSerial")),imei=App.val("sgImei"),imei2=App.val("sgSecond");
  const codes=[serial_no,imei,imei2].filter(Boolean);
  if(serial_no&&!/^[A-Z0-9]{8,14}$/.test(serial_no))return {error:"S/N — от 8 до 14 букв и цифр"};
  if(!codes.length)return {error:"Укажите серийный номер или IMEI"};
  if(imei2&&!imei)return {error:"Сначала укажите основной IMEI"};
  if(new Set(codes).size!==codes.length)return {error:"Номера должны отличаться"};
  for(const [code,rule] of [[serial_no,"serial"],[imei,"imei"],[imei2,"imei"]]){
    if(!code)continue;
    const error=App.valueError(code,"req "+rule);
    if(error)return {error};
  }
  if(allCodes().some(c=>codes.includes(codeKey(c))))return {error:"Устройство уже есть в приёмке"};
  const index=receiptIndex(),hits=codes.filter(c=>index.has(c));
  if(hits.length){
    const u=index.get(hits[0]);
    if(!u||hits.some(c=>index.get(c)?.id!==u.id))return {error:"Номера совпадают с разными устройствами"};
    if([[serial_no,u.serialNo],[imei,u.imei],[imei2,u.imei2]].some(([c,v])=>c&&codeKey(v)!==c))
      return {error:"Номера отличаются от паспорта. Проверьте устройство"};
    return {known:u,code:hits[0]};
  }
  return {serial_no,imei,imei2};
}
function bindDeviceFields(x){
  const apple=x.apple,brand=apple?"Apple":"Samsung";
  const hint=$("#sgHint"),existing=$("#sgExisting"),submit=$('[data-act="rcvNewItemSave"]');
  const generated=new Map();
  function fill(id,value){
    const el=$("#"+id);
    if(!el.value||el.value===generated.get(id)){el.value=value;generated.set(id,value)}
  }
  function title(){
    fill("niName",[$("#sgModel").value.trim()&&!apple? "Samsung":"",App.val("sgModel"),App.val("sgMemory"),App.val("sgColor")].filter(Boolean).join(" "));
  }
  function preset(p){
    fill("sgModel",p?.model||"");fill("sgMemory",p?.memory||x.memory);
    fill("sgColor",p?.color||"");title();
  }
  let revision=0;
  async function identify(){
    const seq=++revision,identity=deviceIdentity(),label=(apple?App.iphonePhotoLabel:App.samsungLabel)(App.val("sgCode"));
    existing.hidden=true;submit.hidden=false;
    $("#sgCode").setCustomValidity("");
    const exact=label.code.length>8?S.products.filter(p=>p.trackSerial&&!p.archived&&receiveCandidate(p)&&
      codeKey(p.sku)===label.code&&(apple?/apple|iphone/i:/samsung/i).test(p.brand||p.name)):[];
    preset(identity.known?P(identity.known.productId):exact.length===1?exact[0]:null);
    if(identity.known){
      const p=P(identity.known.productId);
      submit.hidden=true;
      hint.textContent="По паспорту CRM: "+(p?.name||"устройство уже зарегистрировано");
      if(p&&p.trackSerial&&receiveCandidate(p)&&!p.archived){
        existing.hidden=false;existing.textContent="Использовать существующую карточку";
        existing.onclick=()=>{
          const current=deviceIdentity();
          if(current.known?.id!==identity.known.id)return identify();
          if(addUnit(p,current.code)){App.closeModal();App.render()}else soldAsk();
        };
      }
      return;
    }
    if(exact.length===1&&!identity.error){
      const p=exact[0];
      hint.textContent="Артикул в каталоге: "+p.name;
      existing.hidden=false;submit.hidden=true;
      existing.textContent="Добавить в приёмку";
      existing.onclick=()=>{
        const current=deviceIdentity();
        if(current.error||current.known)return identify();
        if(addUnit(p,current.imei||current.serial_no,{...current,part_no:label.code})){
          App.closeModal();App.render();
        }
      };
      return;
    }
    if(apple){
      hint.textContent=identity.error||"Сверьте модель, память, цвет и номера с коробкой.";
      return;
    }
    fill("sgModel",label.model);title();
    hint.textContent=identity.error|| (label.model?"Модель по коду коробки. Сверьте память и цвет.":"Новый номер. Укажите код SM-… или модель вручную.");
    if(identity.error||!identity.imei||!App.deviceLookup)return;
    const info=await App.deviceLookup(identity.imei);
    if(!hint.isConnected||revision!==seq||!info?.ref)return;
    const ref=info.ref;
    if(!/samsung/i.test(ref.brand)||!ref.model)return void(hint.textContent="Справочник не подтвердил Samsung. Сверьте IMEI.");
    const tac=App.samsungLabel(ref.model_no||ref.model);
    if(label.code&&tac.code&&label.code.slice(0,8)!==tac.code.slice(0,8)){
      hint.textContent="IMEI и код модели расходятся. Сверьте коробку.";
      $("#sgCode").setCustomValidity(hint.textContent);return;
    }
    if(!label.model)fill("sgModel",tac.model||String(ref.model).replace(/^Samsung\s+/i,""));
    title();hint.textContent="По IMEI: "+ref.model+". Сверьте модель, память и цвет.";
  }
  $("#niBrand").value=brand;$("#niBrand").readOnly=true;
  $("#niSer").checked=true;$("#niSer").disabled=true;
  $("#niQty").closest(".fld").hidden=true;
  const status=$("#sgPhotoStatus"),preview=$("#sgPreview");
  const fields={sgSerial:"serial",sgImei:"imei",sgSecond:"imei2",sgCode:"code",sgMemory:"memory",sgColor:"color",sgModel:"model"};
  let run=0;
  async function photo(input){
    const rawFile=input.files?.[0];if(!rawFile)return;
    input.value="";
    const file=App.compressImage?await App.compressImage(rawFile):rawFile;
    const ticket=++run,active=()=>ticket===run&&status.isConnected&&!$("#scrim").hidden;
    const before=Object.keys(fields).map(App.val);
    const url=URL.createObjectURL(file);
    preview.hidden=false;preview.onload=preview.onerror=()=>URL.revokeObjectURL(url);preview.src=url;
    status.textContent="Подготавливаю фото…";
    let timer;
    try{
      const data=await Promise.race([
        App.readDevicePhoto(file,text=>{status.textContent=text},active,apple),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Время распознавания истекло. Снимите наклейку крупнее.")),45000)})
      ]);
      if(!active()||!data)return;
      if(data.conflict){status.textContent="На снимке противоречивые данные. Снимите одну наклейку крупнее.";return}
      if(Object.keys(fields).some((id,i)=>before[i]!==App.val(id))){
        status.textContent="Поля изменились. Ввод сохранён, повторите распознавание.";return;
      }
      const invalid=[];
      for(const [key,name] of [["imei","IMEI"],["imei2","IMEI 2"]]){
        if(data[key]&&!App.luhnOk(data[key])){invalid.push(name);data[key]=""}
      }
      const differs=Object.entries(fields).some(([id,key])=>data[key]&&App.val(id)&&codeKey(data[key])!==codeKey(App.val(id)));
      if(differs){status.textContent="Фото расходится с введёнными данными. Поля оставлены без изменений.";return}
      if(!data.serial&&!data.imei&&!data.imei2&&!data.model&&!data.code){
        status.textContent="Не удалось прочитать наклейку. Снимите её крупнее, без бликов.";return;
      }
      for(const [id,key] of Object.entries(fields))if(data[key]&&!App.val(id))$("#"+id).value=data[key];
      title();identify();
      const missing=[["sgModel","модель"],["sgMemory","память"],["sgColor","цвет"],["sgImei","IMEI"],["sgSecond","IMEI 2"],["sgSerial","S/N"]].filter(([id])=>!App.val(id)).map(([,name])=>name);
      status.textContent=(invalid.length?"Не прошли проверку "+invalid.join(", ")+". ":"")+
        (missing.length?"Уточните "+missing.join(", ")+". ":"")+"Сверьте поля с наклейкой перед добавлением.";
    }catch(e){
      if(active())status.textContent=/^(Фото |Выберите фото|Время распознавания)/.test(e.message)?e.message:"Не удалось распознать фото. Проверьте соединение или заполните поля вручную.";
    }finally{clearTimeout(timer);if(ticket===run)run++}
  }
  for(const id of ["sgCamera","sgFile"]){
    const input=$("#"+id);
    input.onchange=()=>photo(input);
    $("#"+id+"Btn").onclick=()=>input.click();
  }
  generated.set("sgModel",x.model);
  for(const id of ["sgModel","sgMemory","sgColor"])$("#"+id).oninput=title;
  for(const id of ["sgSerial","sgImei","sgSecond","sgCode"]){
    const field=$("#"+id);
    field.oninput=identify;
    field.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();identify()}};
  }
  identify();
}

ACT.rcvNewItem=(barcode="",name="",initCost="",initSku="",sg=null)=>{
  if(!App.can("receive"))return App.toast("Нет права принимать товар");
  if(typeof barcode!=="string")barcode="";
  if(typeof name!=="string")name="";
  const part=serviceReceipt();
  const cats=part?[]:App.catOpts();
  if(!part&&App.can("settings"))cats.push(["__new","+ Новая категория…"]);
  if(!sg||typeof sg!=="object"||part)sg=null;
  App.openModal(App.head(sg?(sg.apple?"Приёмка iPhone":"Приёмка Samsung"):part?"Новая запчасть":"Новый товар в каталог и приёмку")+`<div class="form">
    ${sg?deviceFields(sg):""}
    ${App.fld("niName",part?"Название запчасти":"Название товара",App.inp("niName",name,"text",part?"Дисплей iPhone 16":"Чехол MagSafe iPhone 16"),"full")}
    ${part?'<p class="muted full">Категорию запчасти можно выбрать после проведения приёмки.</p>':App.fld("niCat","Категория",App.sel("niCat",cats,""))}
    ${App.fld("niBrand","Бренд",App.inp("niBrand","","text","Apple, Baseus…"))}
    ${App.can("settings")?`<div id="niCatNewField" class="full" hidden>${App.fld("niCatNew","Название новой категории",App.inp("niCatNew"))}</div>`:""}
    <div class="row-f nowrap scan-entry">${App.fld("niBar","Штрихкод",App.inp("niBar",barcode,"text","Штрихкод"))}<button type="button" class="btn sm" data-act="genBarcode" data-id="niBar" title="Сгенерировать внутренний EAN-13">EAN-13</button>${scanButton("niBar","Сканировать штрихкод")}</div>
    ${App.fld("niSku","Артикул (SKU)",App.inp("niSku",initSku||""))}
    ${App.can("cost")?App.fld("niCost","Закупка за шт., ₽",App.inp("niCost",initCost||"","money","0",'min="0"')):""}
    ${App.can("price")||App.can("receive")?App.fld("niPrice","Цена продажи, ₽",App.inp("niPrice","","money","0",'min="0"')):""}
    ${App.fld("niQty","Количество в приёмку, шт.",App.inp("niQty","1","number","1",'min="1"'))}
    ${App.fld("niCond","Состояние",App.sel("niCond",App.CONDS,"Новый"))}
    <div class="fld full">${App.chk("niSer","Поштучный учёт по IMEI / серийному номеру",false)}</div>
    <div class="fld full" ${App.singleShop()?"hidden":""}>${App.chk("niSite","Показывать товар на сайте",!serviceReceipt()&&!App.singleShop())}</div>
  </div>
  <div class="acts"><button type="button" class="btn" data-act="close">Отмена</button><button type="button" class="btn pri" data-act="rcvNewItemSave">Создать и добавить</button></div>`,{wide:true});

  $("#niCat")?.addEventListener("change",e=>{const field=$("#niCatNewField");if(field)field.hidden=e.target.value!=="__new"});
  if(!sg&&App.comboPicker)App.comboPicker("niBrand",()=>[...new Set(["Apple","Samsung","Baseus","Remax","Pitaka","Hoco","Anker","Xiaomi","Dyson",...S.products.map(x=>x.brand).filter(Boolean)])].sort());
  const serCb=$("#niSer"),qtyEl=$("#niQty");
  if(part)for(const el of [serCb,$("#niSite")]){el.disabled=true;el.closest(".fld").hidden=true}
  if(serCb&&qtyEl)serCb.addEventListener("change",()=>{qtyEl.closest(".fld").hidden=serCb.checked});
  const nc=$("#niCost"),np=$("#niPrice");
  if(nc&&np){
    let manual=false;
    np.addEventListener("input",()=>{manual=!!np.value});
    nc.addEventListener("input",()=>{if(!manual){const s=sugg(num(nc.value));if(s)np.value=String(s)}});
  }
  if(sg){bindDeviceFields(sg);return setTimeout(()=>focus(sg.serial?"#sgImei":"#sgSerial"),0)}
  setTimeout(()=>focus(name&&$("#niCost")?"#niCost":"#niName"),0);
};

ACT.rcvNewItemSave=async(_,btn)=>{
  if(btn.disabled||btn.hidden||!App.can("receive"))return;
  const V=App.val;if(!V("niName"))return App.toast("Укажите название товара");
  if(V("niBar")&&S.products.some(p=>p.barcode===V("niBar")))return App.toast("Такой штрихкод уже используется у другого товара");
  const device=$("#sgSerial")?deviceIdentity():null;
  if(device){
    if(device.error||device.known)return App.toast(device.error||"Используйте существующую карточку");
    if($("#sgCode").validationMessage)return App.toast($("#sgCode").validationMessage);
    if(!V("sgModel"))return App.toast("Укажите модель устройства");
  }
  const select=$("#niCat"),categoryName=V("niCatNew");
  const data={
    name:V("niName"),category_id:select?.value||null,brand:V("niBrand")||null,barcode:V("niBar")||null,sku:V("niSku")||null,
    ...(device?{model:V("sgModel"),memory:V("sgMemory"),color:V("sgColor")} : {}),
    condition:V("niCond"),price:num(V("niPrice")),track_serial:App.checked("niSer"),
    on_site:App.singleShop()?false:document.getElementById("niSite")?App.checked("niSite"):!serviceReceipt()
  };
  if(!receiveCandidate({categoryId:data.category_id,trackSerial:data.track_serial}))return wrongWarehouse();
  if(data.category_id==="__new"&&(!App.can("settings")||!categoryName))return App.toast("Введите название новой категории");
  const qty=num(V("niQty")),cost=num(V("niCost"));
  if(!data.track_serial&&(!Number.isSafeInteger(qty)||qty<1))return App.toast("Укажите целое положительное количество");
  if(!App.isAmount(cost)||!App.isAmount(data.price))return App.toast("Проверьте цены до копейки");
  btn.disabled=true;
  try{
    if(data.category_id==="__new"){
      const c=await App.api.insertAndCache("categories",{name:categoryName});
      data.category_id=c.id;
      if(select.isConnected){select.add(new Option(c.name,c.id));select.value=c.id;$("#niCatNewField").hidden=true}
    }
    const modelCode=device?V("sgCode"):"";
    const prod=await App.api.insertAndCache("products",data);
    App.ui.rcvTab="work";
    const i=ensureLine(prod);
    if(cost)R.lines[i].cost=String(cost);
    if(num(V("niPrice")))R.lines[i].price=String(num(V("niPrice")));
    if(device&&prod.trackSerial)R.lines[i].units.push(newReceiptUnit(prod,device,{condition:data.condition,part_no:modelCode}));
    if(!prod.trackSerial)R.lines[i].qty=qty;
    if(btn.isConnected)App.closeModal();
    save();App.render();
    setTimeout(()=>focus(prod.trackSerial?`[data-rscan="${i}"]`:"#rcvQ"),0);
    App.toast("Товар создан и добавлен в приёмку");
  }catch(e){btn.disabled=false;App.toast(e.message)}
};

/* ---------- УСТРОЙСТВО APPLE: МОДЕЛЬ → ПАМЯТЬ → ЦВЕТ → IMEI ---------- */
let DP=null;
ACT.rcvDevice=(code="")=>{
  if(serviceReceipt())return wrongWarehouse();
  if(typeof code!=="string")code="";
  if(!S.models.length){
    if(code&&!R.poId&&App.deviceLookup){
      const receipt=R;
      return App.deviceLookup(code).then(info=>{
        if(receipt!==R||App.ui.view!=="receive"||!$("#scrim").hidden)return;
        if(/samsung/i.test(info?.ref?.brand||""))return ACT.rcvSamsung(code);
        App.toast("Модель не определена. Выберите «Добавить товар».");
      });
    }
    return App.toast("Каталог моделей пуст: «Настройки → Каталог Apple»");
  }
  const prev=DP||{};
  DP={
    family:prev.family||"iPhone",modelId:prev.modelId||"",mem:prev.mem||"",color:prev.color||"",
    opts:prev.opts||{},cond:prev.cond||R.def.cond||"Новый",price:prev.price||"",cost:prev.cost||"",
    priceManual:!!prev.priceManual,battery:"",code,count:0,part:"",info:null,auto:false,pendingCodes:[]
  };
  if(code){DP.modelId="";DP.mem="";DP.color="";DP.opts={}}
  else if(!App.byId("models",DP.modelId))DP.modelId=(App.models(DP.family)[0]||{}).id||"";
  drawDP();
  if(code)dpIdentify(code);
};

App.rcvDevicePart=part=>{ACT.rcvDevice("");if(!DP||serviceReceipt())return;DP.part=App.normPart(part);drawDP();dpIdentify(DP.part)};

async function dpIdentify(code){
  const form=DP;
  const info=await App.deviceLookup(code);
  if(DP!==form||$("#scrim").hidden||!$("#dpCode")||$("#modal .inv"))return;
  if(!info)return;
  const isPart=info.kind==="part",cur=isPart?DP.part:DP.code;
  if(App.normPart(cur)!==App.normPart(info.code)&&String(cur).trim().toUpperCase()!==info.code)return;
  if(!DP.count&&!DP.pendingCodes.length&&!R.poId&&info.kind==="imei"&&/samsung/i.test(info.ref?.brand||"")&&!DP.modelId){
    App.closeModal();return ACT.rcvSamsung(code);
  }
  DP.info=info;
  const mm=info.model&&App.byId("models",info.model.id);
  if(mm&&(!DP.count||isPart)){
    const changed=DP.modelId!==mm.id;
    DP.family=mm.family;DP.modelId=mm.id;
    if(changed){DP.mem="";DP.color="";DP.opts={}}
    const mem=App.devSure(info,"memory"),col=App.devSure(info,"color");
    if(mem&&mm.memories.includes(mem))DP.mem=mem;
    if(col&&(mm.colors.includes(col)||!mm.colors.length))DP.color=col;
    if(info.learned&&info.learned.stats&&info.learned.stats.opts){
      Object.entries(info.learned.stats.opts).forEach(([k,vals])=>{
        const e=Object.entries(vals).sort((a,b)=>b[1]-a[1]),tot=e.reduce((a,x)=>a+x[1],0),top=e[0];
        if(top&&(isPart||(top[1]>=3&&top[1]/tot>=.9))&&(mm.options||{})[k]&&mm.options[k].includes(top[0]))DP.opts[k]=top[0];
      });
    }
    DP.auto=true;
  }
  drawDP();
  const m2=dpModel();
  if(DP.auto&&m2&&(!m2.memories.length||DP.mem)&&(!m2.colors.length||DP.color)&&App.can("cost")&&!DP.cost){
    setTimeout(()=>{const e=$("#dpCost");if(e)e.focus()},0);
  }
}

function dpModel(){return App.byId("models",DP.modelId)}
function dpInfoHtml(){
  const i=DP&&DP.info;if(!i)return "";
  if(i.ref&&!/^apple$/i.test(i.ref.brand))return App.devHint(i)+`<p class="muted">Это не Apple. <button type="button" class="btn sm" data-act="dpOther">Создать товар «${esc(i.ref.brand+" "+i.ref.model)}»</button></p>`;
  const mm=i.model&&App.byId("models",i.model.id),cur=dpModel();
  return App.devHint(i)+(DP.count&&mm&&cur&&mm.id!==cur.id?`<p class="pill warn">Этот IMEI похож на ${esc(mm.name)}, а выбрана ${esc(cur.name)} — проверьте</p>`:"");
}
ACT.dpOther=()=>{
  const i=DP&&DP.info;if(!i||!i.ref)return;
  const code=DP.code;App.closeModal();
  if(/samsung/i.test(i.ref.brand)&&!R.poId)return ACT.rcvSamsung(code);
  ACT.rcvNewItem("",i.ref.brand+" "+i.ref.model);
  App.toast(code?"Создайте товар, затем отсканируйте IMEI "+code+" ещё раз":"Создайте товар");
};

function dpName(){const m=dpModel();return m?App.catalogName(m,DP.mem,DP.color,DP.opts):""}

function drawDP(){
  if(document.getElementById("dpu_body"))DP.ua=App.readUsed("dpu_").attrs;
  const m=dpModel(),name=dpName(),ex=S.products.find(p=>!p.archived&&p.name===name&&p.condition===DP.cond);
  const probeProd=ex||(name?{name,model:m&&m.name||"",memory:DP.mem||"",color:DP.color||"",condition:DP.cond}:{});
  const mkt=name?marketRef(probeProd):null;
  const supOff=name&&App.can("cost")?supOfferFor(probeProd,R.supplierId)||bestAnySupOffer(probeProd):null;

  const chips=(kind,vals,cur)=>vals.map(v=>`<button type="button" class="chip ${cur===v?"on":""}" data-act="dpSet" data-id="${esc(kind+"|"+v)}">${esc(v)}</button>`).join("");
  const html=App.head("Приёмка устройства Apple")+`
    <div class="chips">${App.FAMILIES.filter(f=>App.models(f).length).map(f=>`<button type="button" class="chip ${DP.family===f?"on":""}" data-act="dpFamily" data-id="${esc(f)}">${esc(f)}</button>`).join("")}</div>
    <div class="form">
      ${App.fld("dpModel","Модель",App.sel("dpModel",[["","Выберите модель"],...App.models(DP.family).map(x=>[x.id,x.name])],DP.modelId),"full")}
      ${m&&m.memories.length?`<div class="fld full"><label>Память</label><div class="chips">${chips("mem",m.memories,DP.mem)}</div></div>`:""}
      ${m&&m.colors.length?`<div class="fld full"><label>Цвет</label><div class="chips">${chips("color",m.colors,DP.color)}</div></div>`:m?App.fld("dpColorFree","Цвет",App.inp("dpColorFree",DP.color,"text","впишите цвет"),"full"):""}
      ${m?Object.entries(m.options||{}).map(([k,vals])=>`<div class="fld full"><label>${esc(k)}</label><div class="chips">${chips("opt:"+k,vals,DP.opts[k]||"")}</div></div>`).join(""):""}
      ${App.fld("dpCond","Состояние",App.sel("dpCond",App.CONDS,DP.cond))}
      ${App.fld("dpBatt","Ёмкость АКБ, %",App.inp("dpBatt",DP.battery,"number","для б/у",'min="0" max="100"'))}
      ${App.can("cost")?`<div class="fld"><label for="dpCost">Закупка, ₽ ${supOff?`<button type="button" class="rcv-link-chip" data-act="dpFillCost" data-id="${num(supOff.price)}">прайс: ${money(supOff.price)}</button>`:""}</label>${App.inp("dpCost",DP.cost,"money","","min=\"0\"")}</div>`:""}
      ${App.can("price")||(!ex&&App.can("receive"))?`<div class="fld"><label for="dpPrice">${DP.cond==="Новый"?"Цена продажи, ₽":"Цена экземпляра, ₽"} ${mkt?`<button type="button" class="rcv-link-chip" data-act="dpFillPrice" data-id="${mkt.price}">${esc(mkt.label)}: ${money(mkt.price)}</button>`:""}</label>${App.inp("dpPrice",DP.price,"money",ex?String(num(ex.price)):"")}</div>`:""}
      ${DP.cond!=="Новый"?`<div class="fld full">${App.usedForm("dpu_",DP.ua||{})}</div>`:""}
      ${App.fld("dpCode",DP.family==="iPhone"?"IMEI (можно вставить список)":"Серийный номер",`<div class="row-f nowrap scan-entry">${App.inp("dpCode",DP.code,"text",DP.family==="iPhone"?"IMEI или список":"Серийный номер",'autocomplete="off" class="mono"'+(DP.family==="iPhone"?' inputmode="numeric"':''))}${scanButton("dpCode","Сканировать IMEI или серийный номер")}</div>`)}
      ${App.fld("dpPart","Артикул с коробки",`<div class="row-f nowrap scan-entry">${App.inp("dpPart",DP.part,"text","MTUV3ZD/A",'autocomplete="off" class="mono"')}${scanButton("dpPart","Сканировать артикул с коробки")}</div>`)}
      <div class="full" id="dpInfo">${dpInfoHtml()}</div>
    </div>
    <div class="dpname">${name?`<b>${esc(name)}</b> · ${esc(DP.cond)} ${ex?`<span class="pill">в каталоге · розница ${money(ex.price)}</span>`:'<span class="pill info">создастся карточка</span>'}`:'<span class="muted">Выберите модель, память и цвет</span>'}</div>
    ${(DP.pendingCodes||[]).length?`<p class="pill info">В очереди из вставленного списка ещё ${DP.pendingCodes.length} IMEI — применятся к этой модели</p>`:""}
    ${DP.count?`<p class="hint ok">Добавлено в приёмку: ${DP.count} шт. Сканируйте следующий IMEI или нажмите «Готово».</p>`:""}
    <div class="acts"><button type="button" class="btn" data-act="dpDone">Готово</button><button type="button" class="btn pri" data-act="dpAdd">Добавить в приёмку</button></div>`;

  if($("#scrim").hidden)App.openModal(html,{wide:true});
  else{$("#modal").className="modal wide";$("#modal").innerHTML=html}

  const ms=$("#dpModel");if(ms)ms.onchange=()=>{DP.modelId=ms.value;DP.mem="";DP.color="";DP.opts={};drawDP()};
  const bindInp=(id,k,re)=>{const el=$("#"+id);if(el)el.oninput=()=>{DP[k]=el.value;if(re)drawDP()}};
  bindInp("dpBatt","battery");bindInp("dpCode","code");
  const dc=$("#dpCost"),dpr=$("#dpPrice");DP.ex=!!ex;
  if(dc){
    dc.oninput=()=>{
      dc.removeAttribute("aria-invalid");dc.classList.remove("inv");
      DP.cost=dc.value;
      if(!DP.priceManual&&!DP.ex&&DP.cond==="Новый"&&dpr){
        const s=sugg(num(DP.cost));if(s){DP.price=String(s);dpr.value=DP.price}
      }
    };
    dc.onkeydown=e=>{
      if(e.key!=="Enter")return;
      e.preventDefault();
      if(String(DP.code||"").trim())ACT.dpAdd(null,$("[data-act=dpAdd]"));
      else{const c2=$("#dpCode");if(c2)c2.focus()}
    };
  }
  if(dpr)dpr.oninput=()=>{DP.price=dpr.value;DP.priceManual=!!dpr.value};
  const cs=$("#dpCond");if(cs)cs.onchange=()=>{DP.cond=cs.value;drawDP()};
  const cf=$("#dpColorFree");if(cf)cf.onchange=()=>{DP.color=cf.value.trim();drawDP()};
  const pt=$("#dpPart");
  if(pt){
    pt.oninput=()=>{DP.part=App.normPart(pt.value);if(App.isPartNo(DP.part))dpIdentify(DP.part)};
    pt.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();const c2=$("#dpCode");if(c2)c2.focus()}};
  }
  const c=$("#dpCode");
  if(c){
    let tm=0;
    c.addEventListener("input",()=>{
      DP.code=c.value;clearTimeout(tm);
      const v=c.value.trim();
      if(App.looksLikeDeviceCode(v))tm=setTimeout(()=>dpIdentify(v),250);
      else{DP.info=null;const b=$("#dpInfo");if(b)b.innerHTML=""}
    });
    c.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();clearTimeout(tm);dpIdentify(c.value.trim())}};
    c.addEventListener("paste",async e=>{
      const t=(e.clipboardData||window.clipboardData).getData("text"),codes=splitCodes(t);
      if(DP.family==='iPhone'&&looksTabular(t)){e.preventDefault();return App.toast('Для таблицы выберите товар в приёмке и нажмите «Из Excel»')}
      if(codes.length<2)return;
      e.preventDefault();
      if(!App.validateFor("dpAdd"))return;
      const m=dpModel();if(!m)return App.toast("Выберите модель");
      if(m.memories.length&&!DP.mem)return App.toast("Выберите память");
      if(!DP.color&&m.colors.length)return App.toast("Выберите цвет");
      const rule=DP.family==="iPhone"?"imeiSn":"serial";
      const invalid=codes.find(code=>App.valueError(code,rule));
      if(invalid){c.value=DP.code=invalid;App.validateField(c,rule);c.focus();return}
      const before=DP.count;
      DP.code=c.value=codes[0];DP.pendingCodes=codes.slice(1);
      await ACT.dpAdd(null,$("[data-act=dpAdd]"));
      if(DP.count>before)App.toast("Добавлено "+(DP.count-before)+" из "+codes.length);
    });
    setTimeout(()=>{const need=m&&((m.memories.length&&!DP.mem)||(m.colors.length&&!DP.color));if(!need)c.focus()},0);
  }
}

ACT.dpFillCost=v=>{if(!DP)return;DP.cost=String(num(v));drawDP()};
ACT.dpFillPrice=v=>{if(!DP)return;DP.price=String(num(v));DP.priceManual=true;drawDP()};
ACT.dpFamily=f=>{DP.family=f;DP.modelId=(App.models(f)[0]||{}).id||"";DP.mem="";DP.color="";DP.opts={};drawDP()};
ACT.dpSet=v=>{const [k,val]=v.split(/\|(.*)/s);if(k.startsWith("opt:")){const o=k.slice(4);DP.opts[o]=DP.opts[o]===val?"":val}else DP[k]=DP[k]===val?"":val;drawDP()};
ACT.dpDone=()=>{App.closeModal();App.render();setTimeout(()=>focus("#rcvQ"),0)};

ACT.dpAdd=async(_,btn)=>{
  const m=dpModel();if(!m)return App.toast("Выберите модель");
  if(m.memories.length&&!DP.mem)return App.toast("Выберите память");
  if(!DP.color&&m.colors.length)return App.toast("Выберите цвет");
  const code=String(DP.code||"").trim();if(!code)return App.toast("Отсканируйте IMEI или серийный номер");
  if(!App.battOk(DP.battery))return App.toast("Ёмкость АКБ — число от 0 до 100 %");
  if(!validAmount(DP.cost)||!validAmount(DP.price))return App.toast("Проверьте закупку и цену до копейки");
  const rule=DP.family==="iPhone"?"imeiSn":"serial";
  if(!App.validateField($("#dpCode"),"req "+rule))return $("#dpCode").focus();
  const queue=[code,...(DP.pendingCodes||[])];
  const bad=queue.find(v=>App.valueError(v,rule));
  if(bad)return App.toast("Проверьте список устройств: "+App.valueError(bad,rule));
  const used=new Set(allCodes().map(s=>s.toUpperCase()));
  if(queue.every(v=>used.has(v.toUpperCase())||["in_stock","reserved","in_repair","in_transit"].includes(App.findUnit(v)?.status)))return App.toast("Устройство уже на складе, в пути или в приёмке");
  if(btn&&btn.disabled)return;if(btn)btn.disabled=true;
  try{
    const name=dpName();
    let p=S.products.find(x=>!x.archived&&x.name===name&&x.condition===DP.cond);
    if(!p){
      const cat=DP.cond!=="Новый"?await App.usedCategory(m.family):await App.familyCategory(m.family);
      const row=await App.api.insert("products",{
        name,category_id:cat,brand:"Apple",model:m.name,memory:DP.mem||null,color:DP.color||null,condition:DP.cond,
        attrs:Object.fromEntries(Object.entries(DP.opts).filter(([,v])=>v)),catalog_id:m.id,track_serial:true,
        price:DP.cond==="Новый"&&(App.can("price")||App.can("receive"))?num(DP.price):0
      });
      await App.reload(["products"]);p=P(row.id);
    }else if(!p.trackSerial){
      if(btn)btn.disabled=false;
      return App.toast("Товар «"+name+"» ведётся без IMEI — включите учёт по IMEI в карточке");
    }
    DP.pendingCodes=[];
    let addedHere=0;
    const batch=receiptBatch();
    for(const oneCode of queue){
      const extra={condition:DP.cond,battery_health:DP.battery||""};
      if(DP.part)extra.part_no=DP.part;
      if(DP.cond!=="Новый"&&document.getElementById("dpu_body")){
        const r=App.readUsed("dpu_");extra.attrs=r.attrs;if(r.kit)extra.kit=r.kit;
        const w=App.usedWarn(r.attrs);if(w)App.toast(w);
      }
      if(DP.cond!=="Новый"&&DP.price)extra.price=DP.price;
      if(addUnit(p,oneCode,extra,null,batch))addedHere++;
    }
    if(!addedHere){if(btn)btn.disabled=false;if(batch.errors.length)App.toast(batch.errors[0]);soldAsk();return}
    App.ui.rcvTab="work";
    const i=ensureLine(p);
    if(DP.cost)R.lines[i].cost=DP.cost;
    if(DP.cond==="Новый"&&DP.price)R.lines[i].price=DP.price;
    save();
    DP.count+=addedHere;DP.code="";DP.info=null;DP.battery="";DP.ua={};
    if(DP.cond!=="Новый")DP.price="";
    drawDP();
    App.toast(batch.errors.length?`Добавлено ${addedHere} из ${queue.length}. ${batch.errors[0]}`:addedHere>1?`Добавлено устройств: ${addedHere}`:"Добавлено: "+code);
    soldAsk();
  }catch(e){if(btn)btn.disabled=false;App.toast(e.message)}
};
document.addEventListener("dragover",e=>{if(App.ui.view==="receive"&&$("#scrim").hidden&&e.dataTransfer&&[...(e.dataTransfer.types||[])].includes("Files"))e.preventDefault()});
document.addEventListener("drop",e=>{if(App.ui.view==="receive"&&$("#scrim").hidden&&e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0]&&ACT.rcvScanDoc){e.preventDefault();ACT.rcvScanDoc(null,null,e.dataTransfer.files[0])}});

document.addEventListener("change",async e=>{
  const t=e.target;if(!t.dataset||!t.dataset.rcvphup||!t.files||!t.files.length)return;
  const docId=t.dataset.rcvphup;
  t.disabled=true;
  try{
    App.toast("Загружаем фото…");
    let n=0;
    for(const f of t.files){
      const blob=App.compressImage?await App.compressImage(f):await shrinkDocPh(f);
      const path=`${docId}/${Date.now()}-${Math.random().toString(36).slice(2,7)}.jpg`;
      const {error}=await App.sb.storage.from(DOC_PHB).upload(path,blob,{contentType:"image/jpeg",upsert:false});
      if(error)throw new Error("Фото не загрузилось: "+error.message);
      await App.api.insert("stock_doc_photos",{doc_id:docId,path,created_by:App.me.id});
      n++;
    }
    await App.reload(["docs"]);
    App.toast("Фото добавлено: "+n);
    App.render();
  }catch(err){App.toast(err.message)}finally{t.disabled=false;t.value=""}
});

ACT.rcvPhView=path=>{
  const u=DPHURLS.get(path);if(!u)return;
  const w=window.open("","_blank");
  if(w){w.document.write(`<title>Фото приёмки</title><body style="margin:0;background:#111;display:grid;place-items:center;min-height:100vh"><img src="${esc(u.url)}" style="max-width:100%;max-height:100vh">`);w.document.close()}
};
})();
