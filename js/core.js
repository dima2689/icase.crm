/* iCase CRM v3 · ядро: справочники, права, утилиты, расчёты (данные — в Supabase, см. db.js) */
"use strict";
const App = window.App = {ACT:{}, VIEWS:{}, TITLES:{}};

/* ---------- справочные значения ---------- */
App.RSTAT = [
  ["new","Принят","mute"],["diag","Диагностика","info"],["approve","Согласование","warn"],
  ["work","В работе",""],["parts","Ждёт запчасть","warn"],["ready","Готов к выдаче","ok"],
  ["done","Выдан","dark"],["cancel","Отказ","bad"]
];
App.RS = Object.fromEntries(App.RSTAT.map(s=>[s[0],{label:s[1],cls:s[2]}]));
App.ACTIVE = ["new","diag","approve","work","parts","ready"];
App.PAY = {cash:"Наличные", card:"Карта", sbp:"QR (СБП)", transfer:"Перевод"};
App.PAYALL = Object.assign({}, App.PAY, {debt:"В долг", prepaid:"Предоплата"});
App.CONDS = ["Новый","Б/у отличное","Б/у хорошее","Б/у среднее","Восстановленный","На запчасти"];
App.SOURCES = ["Магазин","Сайт","Авито","Рекомендация","Соцсети","Другое"];
App.DOCT = {
  in:{label:"Приход", one:"Приход", cls:"ok"},
  transfer:{label:"Перемещения", one:"Перемещение", cls:"info"},
  writeoff:{label:"Списания", one:"Списание", cls:"bad"},
  inventory:{label:"Инвентаризации", one:"Инвентаризация", cls:"warn"},
  supret:{label:"Возвраты поставщику", one:"Возврат поставщику", cls:"mute"}
};
App.MOVE = {in:"Приход", sale:"Продажа", return:"Возврат от клиента", repair:"В ремонт", repair_back:"Возврат из ремонта",
  writeoff:"Списание", transfer_out:"Перемещение (расход)", transfer_in:"Перемещение (приход)", inventory:"Инвентаризация",
  tradein:"Trade-in", supret:"Возврат поставщику", cancel:"Отмена документа", import:"Импорт"};
App.WRITEOFF_REASONS = ["Брак","Повреждён","Недостача","Для себя / демо","Истёк срок / устарел","Другое"];
App.docWarehouse = d=>["transfer","writeoff","supret"].includes(d.type)?d.whFrom||d.whTo:d.whTo||d.whFrom;
App.RETURN_REASONS = ["Не подошёл","Брак","Передумал","Ошибка продавца","Гарантийный случай","Другое"];
App.CASHOP = {sale:"Продажа", refund:"Возврат", repair:"Оплата ремонта", prepay:"Предоплата ремонта", cashin:"Внесение", cashout:"Изъятие"};
App.ROLES = {owner:"Владелец", manager:"Управляющий", seller:"Продавец", master:"Мастер", storekeeper:"Кладовщик"};
const PERMS = {
  sale:["owner","manager","seller"], ret:["owner","manager","seller"], shift:["owner","manager","seller"],
  marketPrices:["owner","manager","seller","storekeeper"],
  cashout:["owner","manager"], belowCost:["owner","manager"],
  repair:["owner","manager","seller","master"], repairWork:["owner","manager","master"],
  stock:["owner","manager","storekeeper"], docPost:["owner","manager","storekeeper"], docCancel:["owner","manager"],
  price:["owner","manager","storekeeper"], cost:["owner","manager","storekeeper"],
  settings:["owner","manager"], staff:["owner"], del:["owner","manager"], reports:["owner","manager"],
  io:["owner","manager"], clients:["owner","manager","seller","master"], log:["owner","manager"], allPoints:["owner","manager"], finance:["owner","manager"]
};
App.roleAllows = (role,action)=>action==="receive"
  ? PERMS.stock.includes(role)||(role==="seller"&&(App.settings().approvals||{}).sellerReceive!==false)
  : (PERMS[action]||[]).includes(role);
App.denied = key => App.me.role!=="owner" && !!App.me.denied?.includes(key);
App.can = action => !App.denied(action) && (App.restoredPos?(action==="sale"&&!!App.me?.id):App.roleAllows(App.me.role,action));

App.DEFAULTS = {shopName:"iCase", city:"", address:"", phone:"", inn:"", deviceWarrantyMonths:0,
  repairWarrantyDays:90, requireShift:true, approvals:{}, storageDays:30, deadDays:60, receiptFooter:"Спасибо за покупку!",
  finConfig:{}, loyalty:{}, evotor:{}, legalName:"", ogrnip:"", siteUrl:"", reviewUrl:"",
  receiptAck:"Устройство осмотрено, проверено, претензий к внешнему виду и комплектации не имею.",
  docConfig:{}, siteSync:false, siteOrders:false, siteWarehouses:[], siteNewStatus:"draft", siteReserveWh:"",
  siteLastSync:"", siteLastError:"", siteFields:null, siteMode:"custom", siteHookUrl:"", siteInquiries:true,
  siteCmsUrl:"", tagTemplates:[], receive:{markup:0,round:10}};

/* ---------- состояние ---------- */
App.COLS = ["settings","points","warehouses","categories","suppliers","services","products","customers","sales","returns","docs","movements","shifts","cashops","staff","staffreq","log","repairs","units","models","siteorders","siteinquiries","sprices","finaccounts","fincats","finops","debts","finplans","porders","payrules","unitcosts","waitlist","lostdemand","tasks","bonusops","deals","evotor","preorders","svcprices","partcats","partlinks"];
const S = App.S = {}; App.COLS.forEach(c=>S[c]=[]);
App.ui = {view:"dashboard"};
App.me = {id:null, role:null, pointId:null, name:"", email:""};

/* ---------- утилиты ---------- */
const $ = App.$ = s=>document.querySelector(s);
const esc = App.esc = v=>String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const num = App.num = v=>{if(typeof v==="number")return isFinite(v)?v:0;const n=Number(String(v==null?"":v).replace(/\s/g,"").replace(",","."));return isFinite(n)?n:0};
App.kopeks = value=>Math.round(num(value)*100);
App.moneyDiff = (a,b)=>(App.kopeks(a)-App.kopeks(b))/100;
App.isAmount = value=>Number.isFinite(value)&&value>=0&&value===App.kopeks(value)/100;
// Общий разбор до загрузки validate.js: неверная строка не должна стать нулём.
App.amountCents = value=>{
  const raw=String(value??"").trim();
  if(!/^(?:(?:\d+|\d{1,3}(?:\s\d{3})+)(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(raw))return NaN;
  const [whole,part=""]=raw.replace(/\s/g,"").split(/[.,]/);
  const cents=Number(whole)*100+Number(part.padEnd(2,"0"));
  return cents<=999999999999?cents:NaN;
};
// Both the preview and submission must validate every tender before summing.
App.splitPayment = (prefix,due)=>{
  const payments=[];
  let cents=0,valid=true;
  for(const method of Object.keys(App.PAY)){
    const input=document.getElementById(prefix+method);
    if(!input)continue;
    const paid=input.value.trim()===""?0:App.amountCents(input.value);
    if(!input.validity.valid||!Number.isSafeInteger(paid)){valid=false;continue}
    if(paid>0)payments.push({method,amount:paid/100});
    cents+=paid;
  }
  return {payments,valid,got:cents/100,rest:(App.kopeks(due)-cents)/100};
};
const _nf=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2});
const _currency=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const money = App.money = n=>{const cents=App.kopeks(n)||0;return (cents%100?_currency:_nf).format(cents/100)+" ₽"};
App.uid = p=>p+"_"+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
App.posDocumentId = id=>typeof id==="string"&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
App.uuid = ()=>typeof crypto!=="undefined"&&crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(+c^(typeof crypto!=="undefined"&&crypto.getRandomValues?crypto.getRandomValues(new Uint8Array(1))[0]:Math.random()*256)&15>>(+c/4)).toString(16));
App.nowISO = ()=>new Date().toISOString();
/* даты: форматтеры создаются один раз, разбор ISO-строк кэшируется */
const _df=new Intl.DateTimeFormat("ru-RU",{day:"2-digit",month:"2-digit",year:"2-digit"}),_dtf=new Intl.DateTimeFormat("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
const _tsC=new Map();
App.ts = v=>{if(v==null||v==="")return NaN;if(typeof v==="number")return v;if(v instanceof Date)return +v;let t=_tsC.get(v);if(t===undefined){t=Date.parse(v);if(_tsC.size>200000)_tsC.clear();_tsC.set(v,t)}return t};
const _fmt=(f,iso)=>{if(!iso)return "—";const t=App.ts(iso);return isNaN(t)?"—":f.format(t)};
App.dt = iso=>_fmt(_df,iso);
App.dtt = iso=>_fmt(_dtf,iso).replace(", ",",\u00a0");
App.shiftCalendarDays = (date,days)=>{const d=new Date(date);d.setDate(d.getDate()+days);return d};
// Calendar ordinals, independent of UTC offset and 23/25-hour local days.
App.dayIndex = value=>{
  const d=new Date(typeof value==="string"&&value.length===10?value+"T00:00":value);
  return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/864e5;
};
// Round the absolute amount, including exact half-kopeck refunds.
App.scaledCents = (cents,n,d)=>Math.sign(cents)*Number((BigInt(Math.abs(cents))*BigInt(n)+BigInt(Math.floor(d/2)))/BigInt(d));
// Round cumulative amounts so adjacent periods add up to the full cost.
App.prorateCents = (cents,start,end,from,to)=>{
  const a=Math.max(start,from),b=Math.min(end,to);
  if(!(b>a))return 0;
  const accrued=day=>App.scaledCents(cents,day-start,end-start);
  return accrued(b)-accrued(a);
};
/* Даты из фильтра — местные календарные дни. Верхняя граница выборки исключается. */
App.customPeriod = (from,to,defaultFrom,defaultTo)=>[
  from?new Date(from+"T00:00:00"):defaultFrom,
  to?App.shiftCalendarDays(new Date(to+"T00:00:00"),1):defaultTo
];
App.periodError = (from,to)=>from>=to?"Дата начала должна быть не позже даты окончания":"";
/* склонение: plural(5,"чек","чека","чеков") */
App.plural=(n,a,b,c)=>{n=Math.abs(Math.trunc(n))%100;const k=n%10;return n>10&&n<20?c:k===1?a:k>=2&&k<=4?b:c};
App.nw=(n,a,b,c)=>n+" "+App.plural(n,a,b,c);
App.phoneKey = p=>String(p||"").replace(/\D/g,"").slice(-10);
// Вход и регистрация доступны до загрузки остальных форм.
App.validEmail = v=>/^[^.\s@]+(?:\.[^.\s@]+)*@(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+(?:[\p{L}]{2,}|xn--[a-z\d-]+)$/iu.test(v)&&!/[<>(),:;"\\[\]]/.test(v);
App.validPhone = value=>{
  const s=String(value??"").trim(),plain=s.replace(/[\s()-]/g,"");
  return /^(?:\+?7|8)?\d{10}$/.test(plain)&&/^(?:(?:\+?7|8)[\s-]*)?(?:\(\s*\d{3}\s*\)|\d)[\d\s-]*\d$/.test(s)&&!/-\s*-/.test(s);
};
/* артикул для показа: служебные коды интеграций (msi-woo:…, случайные 20+ символов из МоегоСклада) не показываем — поиск по ним работает */
App.skuShow = s=>{s=String(s||"");return /^msi-woo:/.test(s)||/^(?=.*[A-Za-z])[A-Za-z0-9_-]{20,}$/.test(s)?"":s};
App.fmtPhone = p=>{const k=App.phoneKey(p);return App.validPhone(p)?"+7 ("+k.slice(0,3)+") "+k.slice(3,6)+"-"+k.slice(6,8)+"-"+k.slice(8):(p||"")};
/* индексы по id: строятся лениво и сбрасываются, когда коллекция заменена или изменилась её длина */
const _ix=new WeakMap();
App.idx = (arr,key="id")=>{let e=_ix.get(arr);if(!e)_ix.set(arr,e={});let m=e[key];
  if(!m||m.n!==arr.length){m=e[key]={n:arr.length,map:new Map()};const f=typeof key==="function"?key:x=>x[key];for(const x of arr){const k=f(x);if(k!=null&&k!==""&&!m.map.has(k))m.map.set(k,x)}}return m.map};
/* группировка по ключу: живёт в пределах одной синхронной задачи (отрисовки, обработчика), потом сбрасывается */
let _gen=0,_genQ=false;const _gx=new WeakMap();
App.grp = (arr,key)=>{if(!_genQ){_genQ=true;queueMicrotask(()=>{_gen++;_genQ=false})}
  let e=_gx.get(arr);if(!e||e.g!==_gen||e.n!==arr.length)_gx.set(arr,e={g:_gen,n:arr.length,m:{}});let m=e.m[key];
  if(!m){m=e.m[key]=new Map();for(const x of arr){const k=x[key];if(k==null||k==="")continue;let l=m.get(k);if(!l)m.set(k,l=[]);l.push(x)}}return m};
App.grpOf = (arr,key,val)=>App.grp(arr,key).get(val)||[];
App.byId = (col,id)=>{if(!id)return undefined;const a=S[col];if(!a)return undefined;const x=App.idx(a).get(id);return x&&x.id===id?x:a.find(y=>y.id===id)};
const _coll=new Intl.Collator("ru",{numeric:true});App.coll=(a,b)=>_coll.compare(String(a==null?"":a),String(b==null?"":b));
App.sortDesc = (arr,f="createdAt")=>arr.slice().sort((a,b)=>String(b[f]||"").localeCompare(String(a[f]||"")));
App.val = id=>{const el=document.getElementById(id);return el?String(el.value).trim():""};
App.checked = id=>{const el=document.getElementById(id);return !!(el&&el.checked)};
App.clean = o=>JSON.parse(JSON.stringify(o));
App.days = (a,b=new Date())=>Math.floor((new Date(b)-new Date(a))/864e5);
App.sameDay = (a,b)=>{a=new Date(a);b=new Date(b);return a.toDateString()===b.toDateString()};
App.ensureLocal = (col,obj)=>{if(!App.byId(col,obj.id))S[col].push(Object.assign({},obj))};

App.singleShop=()=>!!S.points?.some(pt=>pt.singleShop&&pt.active!==false);
App.settings = ()=>Object.assign({},App.DEFAULTS,S.settings[0]||{});
const LDEF={on:false,earn_pct:3,max_pay_pct:30,welcome:0};
App.loyalty=()=>({...LDEF,...(App.settings().loyalty||{})});
App.bonusOn=()=>!!App.loyalty().on;
App.bonusBal=cid=>Math.round(App.grpOf(S.bonusops,"customerId",cid).reduce((a,o)=>a+num(o.amount),0));

App.nameOf = id=>{if(!id)return "Не указан";const s=App.byId("staff",id);return s?s.fullName:(id===App.me.id?App.me.name||"Вы":"Сотрудник")};

/* ---------- точки и склады ---------- */
App.points = (all=false)=>S.points.filter(p=>all||p.active!==false).sort((a,b)=>num(a.order)-num(b.order)||String(a.name).localeCompare(b.name));
App.myPoints = ()=>App.can("allPoints")?App.points():App.points().filter(p=>p.id===App.me.pointId);
App.point = ()=>{
  const list=App.myPoints();let id=App.ui.pointId;
  if(!list.some(p=>p.id===id)){id=(list.find(p=>p.id===App.me.pointId)||list[0]||{}).id||null;App.ui.pointId=id}
  return App.byId("points",id)||null;
};
App.whs = (all=false)=>S.warehouses.filter(w=>all||w.active!==false).sort((a,b)=>num(a.order)-num(b.order)||String(a.name).localeCompare(b.name));
App.whName = id=>{const w=App.byId("warehouses",id);return w?w.name:"—"};
App.pointName = id=>{const p=App.byId("points",id);return p?p.name:"—"};
App.reserveWh=id=>!!id&&(id===S.settings[0]?.siteReserveWh||App.byId('warehouses',id)?.kind==='Резерв');
App.saleWh=id=>{const w=App.byId('warehouses',id);return !!w&&w.active!==false&&!App.isServiceWarehouse(id)&&!App.reserveWh(id)};
App.posWarehouse = (point=App.point())=>{
  const warehouse=App.byId("warehouses",point?.cashWh);
  return point?.active!==false&&warehouse&&warehouse.pointId===point.id&&App.saleWh(warehouse.id)?warehouse.id:null;
};
App.isServiceWarehouse=id=>!!id&&S.points.some(pt=>pt.serviceWh===id);
App.cashWh = ()=>App.posWarehouse()||App.whs().find(w=>w.pointId===App.point()?.id&&App.saleWh(w.id))?.id||
  App.whs().find(w=>!w.pointId&&App.saleWh(w.id))?.id;
App.serviceWh = (pt=App.point())=>{
  if(!pt||pt.active===false||!pt.serviceWh||pt.serviceWh===pt.cashWh)return null;
  const w=App.byId("warehouses",pt.serviceWh);
  return w&&w.active!==false&&w.pointId===pt.id?w.id:null;
};
App.serviceWhOf=r=>r?.pointId?App.serviceWh(App.byId("points",r.pointId)||null):null;
// A posted receipt/transfer creates stock membership. Keep depleted parts available for reorder.
App.eligibleServicePart=p=>!!(p&&!p.archived&&!p.trackSerial&&!App.isDevice(p));
App.servicePart=(p,wh)=>!!(wh&&S.points.some(pt=>pt.serviceWh===wh&&App.serviceWh(pt)===wh)&&App.eligibleServicePart(p)&&
  Object.prototype.hasOwnProperty.call(p.stock||{},wh));
App.retailWhs=()=>App.whs().filter(w=>!App.isServiceWarehouse(w.id));
App.inRetailCatalog=(p,wh=null)=>{
  if(!p)return false;
  if(wh)return !App.isServiceWarehouse(wh)&&Object.prototype.hasOwnProperty.call(p.stock||{},wh);
  const ids=Object.keys(p.stock||{});
  return !ids.length||ids.some(id=>!App.isServiceWarehouse(id));
};
App.retailProduct=p=>!!p&&!p.archived&&App.inRetailCatalog(p);
App.retailQty=(p,wh=null)=>{
  if(wh)return App.isServiceWarehouse(wh)?0:App.qtyIn(p,wh);
  return Object.keys(p?.stock||{}).reduce((sum,id)=>App.isServiceWarehouse(id)?sum:sum+App.qtyIn(p,id),0);
};
App.cat = id=>App.byId("categories",id);
/* дерево категорий любой глубины: Apple / Apple Mac / MacBook / MacBook Air */
App.catAnc = id=>{const out=[];let c=App.cat(id),g=0;while(c&&g++<12){out.unshift(c);c=App.cat(c.parentId)}return out}; // от корня до самой категории
App.catPath = id=>App.catAnc(id).map(c=>c.name).join(" / ");
App.catName = p=>App.catPath(p&&p.categoryId)||"Без категории";
App.isDevice = p=>App.catAnc(p&&p.categoryId).some(c=>c.isDevice);
App.catChildren = id=>S.categories.filter(c=>(c.parentId||"")===(id||"")).sort((a,b)=>App.coll?App.coll(a.name,b.name):String(a.name).localeCompare(b.name));
let catIdx={src:null,desc:null};
App.catDesc = id=>{if(catIdx.src!==S.categories){const kids=new Map();S.categories.forEach(c=>{const k=c.parentId||"";(kids.get(k)||kids.set(k,[]).get(k)).push(c.id)});
  const memo=new Map(),walk=(x,seen)=>{if(memo.has(x))return memo.get(x);const s=new Set([x]);(kids.get(x)||[]).forEach(k=>{if(!seen.has(k)){seen.add(k);walk(k,seen).forEach(v=>s.add(v))}});memo.set(x,s);return s};
  catIdx={src:S.categories,desc:id0=>walk(id0,new Set([id0]))}}return catIdx.desc(id)}; // сама категория и все вложенные
App.inCat = (p,catId)=>!catId||(!!p.categoryId&&App.catDesc(catId).has(p.categoryId));

/* ---------- остатки ---------- */
App.qtyIn = (p,wh)=>p&&p.stock?num(p.stock[wh])-(App.localPos?.reserved(wh,p.id)||0):0;
// Own received parts can be installed on their order. Other orders see free stock only.
App.partFree=(p,wh,r=null)=>{
  const physical=App.qtyIn(p,wh);
  if(!App.singleShop()||!App.isServiceWarehouse(wh))return physical;
  const held=S.repairs.partHolds?.get(p.id)||0;
  if(!held)return physical;
  const received=(r?.partReqs||[]).filter(q=>q.productId===p.id&&["ordered","arrived"].includes(q.status))
    .reduce((n,q)=>n+q.receivedQty,0);
  const installed=(r?.parts||[]).filter(i=>i.productId===p.id&&!i.returned).reduce((n,i)=>n+i.qty,0);
  return Math.max(0,physical-Math.max(0,held-Math.max(0,received-installed)));
};
App.qtyTotal = p=>p&&p.stock?Object.values(p.stock).reduce((a,v)=>a+num(v),0):0;
// Physical ledger quantities remain distinct from promises to customers. A site
// reserve is already a transfer; a serial preorder only changes the unit status.
App.stockBalance=(p,wh='',beforeLocal=false)=>{
  let total=0,reserved=0,offline=0,free=0,unmatched=0;
  const units=p?.trackSerial?App.grpOf(S.units,'productId',p.id):[];
  const byWh=new Map();
  for(const u of units){
    if(wh&&wh!==u.whId)continue;
    if(!byWh.has(u.whId))byWh.set(u.whId,{held:0,ready:0});
    const row=byWh.get(u.whId);
    if(u.status==='reserved')row.held++;
    if(u.status==='in_stock'&&(beforeLocal||!App.localPos?.held(u.id)))row.ready++;
  }
  for(const id of wh?[wh]:Object.keys(p?.stock||{})){
    const whRow=App.byId('warehouses',id);
    if(!whRow||App.isServiceWarehouse(id)||whRow.active===false)continue;
    const q=num(p?.stock?.[id]);total+=q;
    if(App.reserveWh(id)){reserved+=q;continue}
    const pending=beforeLocal?0:App.localPos?.reserved(id,p.id)||0,serial=byWh.get(id);
    offline+=pending;
    const held=serial?.held||0;reserved+=held;
    const left=Math.max(0,q-pending-held);
    const ready=p.trackSerial?Math.min(left,serial?.ready||0):left;
    free+=ready;unmatched+=left-ready;
  }
  // Non-serial preorders are reserved across the network, with no source
  // warehouse. Never deduct the same promise separately at every store.
  const pooled=!p||p.trackSerial?0:S.preorders.retailHolds?S.preorders.retailHolds.get(p.id)||0:
    App.grpOf(S.preorders,'productId',p.id).filter(o=>o.status==='arrived').length;
  if(!wh){reserved+=pooled;free=Math.max(0,free-pooled)}
  const beforePool=free;
  if(wh&&pooled&&free)free=Math.min(free,App.stockBalance(p,'',beforeLocal).free);
  return {total,reserved,offline,free,unmatched,pooled,poolLimit:beforePool-free};
};
App.freeQty=(p,wh)=>p?App.stockBalance(p,wh).free:0;
App.isLow = p=>App.retailProduct(p)&&num(p.minQty)>0&&App.freeQty(p)<=num(p.minQty);
App.whereElse = (p,except)=>App.retailWhs().filter(w=>w.id!==except&&App.freeQty(p,w.id)>0).map(w=>w.name+": "+App.freeQty(p,w.id)).join(", ");
// Group once per report, not once per product. Drafts are not shipments.
App.incomingReady=()=>App.can('stock')&&!App.wsSkip?.('porders')&&App.reportReady(['porders']);
App.incomingStock=(point='',drafts=false,wh='')=>{
  const result=new Map();
  if(!App.incomingReady())return result;
  function add(id,qty,source,line){
    if(!(qty>0))return;
    if(!result.has(id))result.set(id,{qty:0,orders:[],transfers:[]});
    const entry=result.get(id);entry.qty+=qty;entry[source].push({...line,qty});
  }
  for(const o of S.porders){
    if(drafts?o.status!=='draft':!['sent','partial'].includes(o.status))continue;
    if(wh&&o.whId!==wh)continue;
    const w=App.byId('warehouses',o.whId);
    if(o.whId&&(!w||!App.saleWh(o.whId))||point&&w?.pointId!==point)continue;
    for(const l of o.lines||[]){
      add(l.productId,num(l.qty)-num(l.received),'orders',{order:o});
    }
  }
  // shipment_supply already subtracts received quantities, grouped by route.
  if(!drafts)for(const s of S.porders.shipments||[]){
    if(!s.dispatched||wh&&s.dst!==wh||point&&App.byId('warehouses',s.dst)?.pointId!==point)continue;
    add(s.product_id,num(s.qty),'transfers',{src:s.src,dst:s.dst});
  }
  return result;
};
App.unitCodes = pid=>App.grpOf(S.units,'productId',pid).filter(u=>u.status==="in_stock").map(u=>[u.imei,u.imei2,u.serialNo].filter(Boolean).join(" ")).join(" ");
App.findUnit = code=>{const c=String(code||"").trim().toLowerCase();if(!c)return null;return S.units.find(u=>[u.imei,u.imei2,u.serialNo].some(x=>x&&String(x).toLowerCase()===c))||null};
App.findByCode = (code,accept=null)=>{const c=String(code||"").trim().toLowerCase();if(!c)return null;
  const u=App.findUnit?App.findUnit(c):null;if(u){const p=App.byId("products",u.productId);if(p&&(!accept||accept(p)))return p}
  return S.products.find(p=>!p.archived&&(!accept||accept(p))&&[p.barcode,p.sku,p.serial].some(x=>x&&String(x).toLowerCase()===c))||null};
App.searchProducts = (q,{wh=null,inStock=false,limit=10,accept=null,free=false}={})=>{
  const s=String(q||"").trim().toLowerCase();if(!s)return [];
  const category=App.isServiceWarehouse(wh)&&App.serviceStock?App.serviceStock.categoryName:App.catName;
  const inStockQty=inStock?(p=>free?App.freeQty(p,wh):wh?App.qtyIn(p,wh):App.qtyTotal(p)):null;
  if(App.fuzzySearch?.searchProducts){
    return App.fuzzySearch.searchProducts(S.products,q,{
      limit,accept,inStockQty,categoryFn:category,
      unitCodesFn:App.unitCodes?pid=>App.unitCodes(pid):null,
      whKey:App.isServiceWarehouse(wh)?"svc":"ret"
    });
  }
  const words=s.split(/\s+/);
  /* выше — где слова запроса стоят в начале слов названия: «17 pro max» → сначала iPhone 17 Pro Max, а не стекло Remax */
  const esc=w=>w.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const score=p=>{const n=String(p.name||"").toLowerCase();return words.reduce((a,w)=>a+(new RegExp("(^|[^a-zа-яё0-9])"+esc(w)).test(n)?2:n.includes(w)?1:0),0)};
  return S.products.filter(p=>!p.archived&&(!accept||accept(p))&&(!inStock||inStockQty(p)>0)&&
    words.every(w=>[p.name,p.sku,p.barcode,p.serial,p.brand,category(p),App.unitCodes?App.unitCodes(p.id):""].join(" ").toLowerCase().includes(w)))
    .map((p,i)=>({p,i,s:score(p)})).sort((a,b)=>b.s-a.s||String(a.p.name).length-String(b.p.name).length||a.i-b.i).slice(0,limit).map(x=>x.p);
};

/* ---------- клиенты ---------- */
App.findCustomerByPhone = phone=>{const k=App.phoneKey(phone);return App.validPhone(phone)?S.customers.find(x=>App.phoneKey(x.phone)===k&&!x.mergedInto):null};
App.cust = id=>App.byId("customers",id);

/* ---------- касса ---------- */
App.openShift = (pointId)=>{const pid=pointId||(App.point()||{}).id;return S.shifts.find(s=>s.status==="open"&&s.pointId===pid)||null};
App.saleRefund = o=>o.type==="refund"&&!/^(Р|ПЗ)-/.test(o.ref);
App.shiftTotals = function(sh){
  const ops=S.cashops.filter(o=>o.shiftId===sh.id);
  const t={ops,byMethod:{},byPay:{},sales:0,refunds:0,repairs:0,cashin:0,cashout:0,payouts:0,count:0};
  Object.keys(App.PAY).forEach(m=>{t.byMethod[m]=0;t.byPay[m]=0});
  const receipts=new Set();
  ops.forEach(o=>{const a=Math.round(num(o.amount)*100);t.byMethod[o.method]=(t.byMethod[o.method]||0)+a;
    if(["sale","refund","repair","prepay"].includes(o.type))t.byPay[o.method]=(t.byPay[o.method]||0)+a;
    if((o.type==="cashin"||o.type==="cashout")&&o.method&&o.method!=="cash"){t.payouts+=-a;return}
    if(o.type==="sale"){t.sales+=a;receipts.add(o.ref||o.id||o)}else if(App.saleRefund(o))t.refunds+=-a;
    else if(["prepay","refund"].includes(o.type)&&/^ПЗ-/.test(o.ref))t.preorders=(t.preorders||0)+a;
    else if(["repair","prepay","refund"].includes(o.type))t.repairs+=a;
    else if(o.type==="cashin")t.cashin+=a;else if(o.type==="cashout")t.cashout+=-a});
  t.count=receipts.size;
  t.expectedCash=Math.round(num(sh.openCash)*100)+(t.byMethod.cash||0);
  for(const key of ["sales","refunds","repairs","cashin","cashout","payouts","preorders","expectedCash"])if(key in t)t[key]/=100;
  for(const group of [t.byMethod,t.byPay])for(const key of Object.keys(group))group[key]/=100;
  return t;
};

/* ---------- деньги ---------- */
App.saleCost = s=>(s.items||[]).reduce((a,i)=>a+Math.round(App.kopeks(i.cost)*num(i.qty)),0)/100;
// A defect is both a refund and a separate loss at the original receipt cost.
App.writeoffCost = (movements,returns,currentCost)=>{
  const defects=returns.filter(r=>r.defect);
  const refs=new Set(defects.map(r=>r.num));
  const loss=defects.reduce((sum,r)=>sum+App.kopeks(App.saleCost(r)),0);
  return movements.reduce((sum,m)=>refs.has(m.ref)?sum:
    sum-Math.round(num(m.qty)*App.kopeks(currentCost(m.productId))),loss)/100;
};
App.saleRevenue = s=>(App.kopeks(s.total)+App.kopeks(s.tradeIn?.amount))/100;
// Чек учитывает все свои возвраты. В periodStats даты операций учитываются отдельно.
App.saleProfit = s=>{
  const original=App.kopeks(App.saleRevenue(s))-App.kopeks(App.saleCost(s));
  return App.grpOf(S.returns,"saleId",s.id).reduce((profit,r)=>
    profit-App.kopeks(r.amount)+App.kopeks(App.saleCost(r)),original)/100;
};
App.returnedQty = (saleId,productId,line)=>App.grpOf(S.returns,"saleId",saleId).reduce((a,r)=>a+(r.items||[]).filter(i=>i.line===line).reduce((b,i)=>b+num(i.qty),0),0);
App.zeroGoodsCost = i=>!!(i.productId||i.kind==="goods")&&(i.costKnown===false||i.cost==null||App.kopeks(i.cost)<=0);
App.openCostLine = (s,i)=>App.zeroGoodsCost(i)&&num(i.qty)>App.returnedQty(s.id,i.productId,i.line);
App.needsCostReview = s=>(s.items||[]).some(i=>App.openCostLine(s,i));
App.repairPartsCost = r=>(r.parts||[]).filter(p=>!p.returned).reduce((a,p)=>a+App.kopeks(p.cost)*num(p.qty),0)/100;
App.repairPartsSum = r=>(r.parts||[]).filter(p=>!p.returned).reduce((a,p)=>a+App.kopeks(p.price)*num(p.qty),0)/100;
App.repairWorksSum = r=>(r.services||[]).reduce((a,s)=>a+App.kopeks(s.price)*num(s.qty||1),0)/100;
App.repairTotal = r=>r.status==="done"||r.status==="cancel"?num(r.finalPrice):(App.kopeks(App.repairWorksSum(r))+App.kopeks(App.repairPartsSum(r)))/100||num(r.approvedSum)||num(r.estimate);
App.repairPaid = r=>S.cashops.filter(o=>o.ref===r.num&&(o.type==="prepay"||o.type==="repair"||o.type==="refund")).reduce((a,o)=>a+App.kopeks(o.amount),0)/100;
App.isLate = r=>App.ACTIVE.includes(r.status)&&r.status!=="ready"&&r.dueDate&&new Date(r.dueDate)<new Date(new Date().toDateString());
App.isStored = r=>r.status==="ready"&&r.readyAt&&App.days(r.readyAt)>App.settings().storageDays;

/* выручка за период; pointId — только по точке */
App.periodStats = function(from,to,pointId){
  const f0=+from,t0=+to,inP=d=>{const t=App.ts(d);return t>=f0&&t<t0};
  const inPt=x=>!pointId||x.pointId===pointId;
  const sales=S.sales.filter(s=>inP(s.createdAt)&&inPt(s));
  const rets=S.returns.filter(r=>inP(r.createdAt)&&inPt(App.byId("sales",r.saleId)||{}));
  const reps=S.repairs.filter(r=>(r.status==="done"||r.status==="cancel")&&r.closedAt&&inP(r.closedAt)&&inPt(r));
  const saleRev=sales.reduce((a,s)=>a+App.kopeks(App.saleRevenue(s)),0);
  const retSum=rets.reduce((a,r)=>a+App.kopeks(r.amount),0);
  const repRev=reps.reduce((a,r)=>a+App.kopeks(r.finalPrice),0);
  const rev=saleRev-retSum+repRev;
  const cogs=sales.reduce((a,s)=>a+App.kopeks(App.saleCost(s)),0)-rets.reduce((a,r)=>a+App.kopeks(App.saleCost(r)),0)
    +reps.reduce((a,r)=>a+App.kopeks(App.repairPartsCost(r)),0);
  return{sales,rets,reps,saleRev:saleRev/100,retSum:retSum/100,repRev:repRev/100,rev:rev/100,profit:(rev-cogs)/100,
    avg:sales.length?Math.round(saleRev/sales.length)/100:0,count:sales.length};
};

/* ---------- CSV ---------- */
App.toCSV = rows=>"﻿"+rows.map(r=>r.map(v=>{let s=String(v==null?"":v);if(typeof v==="string"&&/^[\s\u0000-\u001f]*[=+@-]/u.test(s))s="'"+s;return /[;"\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}).join(";")).join("\r\n");
App.parseCSV = function(text){
  text=String(text).replace(/^﻿/,"");
  const first=text.split(/\r?\n/)[0]||"";
  const tabs=(first.match(/\t/g)||[]).length,semi=(first.match(/;/g)||[]).length,comma=(first.match(/,/g)||[]).length;
  const d=tabs&&tabs>=semi&&tabs>=comma?"\t":semi>=comma&&semi?";":comma?",":(tabs?"\t":";");
  const rows=[];let row=[],f="",q=false;
  for(let i=0;i<text.length;i++){const ch=text[i];
    if(q){if(ch==='"'){if(text[i+1]==='"'){f+='"';i++}else q=false}else f+=ch}
    else if(ch==='"')q=true;else if(ch===d){row.push(f);f=""}
    else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(f);f="";if(row.some(x=>x.trim()))rows.push(row);row=[]}
    else f+=ch}
  row.push(f);if(row.some(x=>x.trim()))rows.push(row);
  return rows;
};
App.download = function(filename,text){
  const blob=new Blob([text],{type:"text/csv;charset=utf-8"});const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);a.download=filename;document.body.appendChild(a);a.click();
  setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500);App.toast("Файл "+filename+" сохранён");
};

// Samsung box codes identify models, never a serial prefix or an inferred configuration.
App.samsungLabel = raw=>{
  const text=String(raw||"").trim().toUpperCase();
  const unique=re=>[...new Set(Array.from(text.matchAll(re),m=>m[1]))];
  const codes=unique(/\b(SM-[A-Z0-9]{4,16})(?:\/DS)?\b/g);
  const serials=unique(/\b(?:S\/?N|SERIAL(?: NUMBER)?)\s*[:#-]?\s*([A-Z0-9]{8,14})\b/g);
  const first=unique(/\bIMEI\s*1?\s*[:#-]?\s*(\d{15})\b/g);
  const second=unique(/\bIMEI\s*2\s*[:#-]?\s*(\d{15})\b/g);
  const memory=unique(/\b(64|128|256|512|1024)\s*(?:GB|ГБ)(?![A-ZА-Я0-9])/g);
  const code=codes[0]||"";
  const names={S948B:"S26 Ultra",S947B:"S26+",S942B:"S26",S938B:"S25 Ultra",S936B:"S25+",S931B:"S25",S928B:"S24 Ultra",S926B:"S24+",S921B:"S24"};
  const model=names[code.slice(3,8)];
  return {code,model:model?"Galaxy "+model:"",memory:memory.length===1?memory[0]+" ГБ":"",
    serial:serials[0]||(/^[A-Z0-9]{8,14}$/.test(text)&&/[A-Z]/.test(text)?text:""),
    imei:first[0]||(/^\d{15}$/.test(text)?text:""),imei2:second[0]||"",
    conflict:[codes,serials,first,second,memory].some(a=>a.length>1)};
};

// Parse only labelled identifiers. A barcode, EID or arbitrary digit run is not an IMEI.
function readBoxIdentifiers(raw){
  const text=String(raw||"").normalize("NFKC").replace(/[–—‐‑]/g,"-")
    .replace(/[ \t]+/g," ").replace(/\bSM\s*-\s*/gi,"SM-")
    .replace(/\b(?:[I1l]ME[I1l]|IМЕI)\s*[\[(]?([12])?[\])]?\s*[:#-]?\s*((?:\d[ -]?){14}\d)(?!\d)/gi,
      (_,n,d)=>"IMEI"+(n||"1")+": "+d.replace(/\D/g,""))
    .replace(/\bS\s*\/\s*N\b/gi,"S/N");
  const x=App.samsungLabel(text);
  if(!/\b(?:S\/?N|SERIAL)\b/i.test(text))x.serial="";
  if(!/\bIMEI/i.test(text))x.imei="";
  const unique=re=>[...new Set(Array.from(text.matchAll(re),m=>m[1].trim().toLowerCase()))];
  const tb=unique(/\b([12])\s*(?:TB|ТБ)(?![a-zа-я0-9])/gi);
  if(tb.length===1&&!x.memory)x.memory=tb[0]+" ТБ";
  else if(tb.length)x.conflict=true;
  if(x.imei&&x.imei===x.imei2)x.conflict=true;
  return {x,text,unique};
}

App.samsungPhotoLabel=raw=>{
  const {x,text,unique}=readBoxIdentifiers(raw);
  if(/\bi\s*phone\b/i.test(text))x.conflict=true;
  const models=unique(/\bGalaxy\s+((?:[SAMF]\d{2}(?:\s*(?:Ultra|Plus|FE)|\+)?|Z\s*(?:Fold|Flip)\s*\d+)(?:\s+5G)?)(?![a-z0-9])/gi);
  const pretty=s=>s.replace(/(^|[ -])([a-zа-яё])/g,(_,a,b)=>a+b.toUpperCase());
  const model=models.length?"Galaxy "+pretty(models[0]).replace(/5g$/,"5G").replace(/ Fe\b/," FE").replace(/ Plus/,"+"):"";
  const norm=s=>s.toLowerCase().replace(/5g$|\s/g,"");
  if(models.length>1||model&&x.model&&norm(model)!==norm(x.model))x.conflict=true;
  x.model=x.model||model;
  const colors=unique(/(?:\bcolou?r|цвет)\s*[:#-]?\s*([a-zа-яё-]+(?: [a-zа-яё-]+){0,2})(?=\s*(?:$|[,;/]|\d))/gim);
  if(!colors.length)colors.push(...unique(/\b((?:(?:titanium|phantom|awesome|light|dark|navy|cobalt|sky|silver|pink|jet|blue|ice) )?(?:black|white|blue|navy|gray|grey|silver|violet|purple|red|green|mint|yellow|orange|pink|gold|graphite|cream|beige|lavender|peach|coral|rose|teal|burgundy|jetblack|icyblue|silverblue|whitesilver))\b/gi));
  x.color=colors.length===1?pretty(colors[0]):"";
  return x;
};

App.iphonePhotoLabel=raw=>{
  const text=String(raw||"").normalize("NFKC").replace(/[ \t]+/g," ")
    .replace(/\bIMEI\s*\/\s*MEID/gi,"IMEI")
    .replace(/\bSerial\s*(?:No\.?|Number)\s*[:#-]?/gi,"S/N: ")
    .replace(/\(S\)\s*(?=[A-Z0-9]{10,12}\b)/gi,"S/N: ");
  const {x}=readBoxIdentifiers(text);
  if(x.code||x.model||/\b(?:Samsung|Galaxy)\b/i.test(text))x.conflict=true;
  const values=re=>[...new Set(Array.from(text.matchAll(re),m=>m[1].trim().toLowerCase()))];
  const models=values(/\bi\s*phone\s*((?:\d{1,2}e?|xs?|xr|se)(?:\s+(?:pro(?:\s+max)?|plus|mini|max|air))?|air)\b/gi);
  const colors=values(/\b((?:natural|blue|white|black|desert) titanium|(?:sierra|pacific|alpine|deep|cosmic|sky|mist|light|midnight|space|rose|jet|product|starlight) (?:blue|green|purple|orange|gray|grey|black|gold|red)|black|white|red|pink|blue|green|purple|yellow|orange|gold|silver|teal|ultramarine|midnight|starlight|lavender|sage|coral|graphite|indigo|mist blue|soft pink|soft yellow|cloud white)\b/gi);
  const parts=values(/\b([MNFPA][A-Z0-9]{4,10}\/A)\b/gi);
  if([models,colors,parts].some(a=>a.length>1))x.conflict=true;
  const title=s=>s.replace(/\b[a-z]/g,c=>c.toUpperCase());
  x.model=models.length?"iPhone "+title(models[0]).replace(/^X[rs]$|^Se$|^Xs /,s=>s.toUpperCase()).replace(/ Mini$/," mini"):"";
  x.color=colors.length?title(colors[0]):"";
  x.code=(parts[0]||"").toUpperCase();
  return x;
};
