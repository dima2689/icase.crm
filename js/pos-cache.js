/* A single device-local register. Server stock is stored before local reservations. */
"use strict";
(function(){
const {S,esc}=App;
const database="icase-inventory-"+(window.ICASE_CONFIG?.supabaseUrl||location.origin);
const columns=["points","warehouses","categories","products","units","shifts","settings","services"];
const pick=(item,fields)=>Object.fromEntries(fields.split(" ").map(key=>[key,item[key]]));
let verifiedAt=0;
let connection,stockReadAt=0,since=0,failed=false,active=false,writing=Promise.resolve(true);
function open(){
  return connection??=new Promise((resolve,reject)=>{
    const request=indexedDB.open(database,1);
    request.onupgradeneeded=()=>request.result.createObjectStore("register");
    request.onsuccess=()=>resolve(request.result);
    request.onerror=request.onblocked=()=>reject(new Error("Хранилище каталога недоступно"));
  });
}
async function access(action,value){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("register",action==="get"?"readonly":"readwrite",{durability:"strict"});
    const store=tx.objectStore("register");
    const req=action==="put"?store.put(value,"active"):store[action]("active");
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=()=>reject(tx.error||new Error("Не удалось сохранить каталог"));
  });
}
let represented=new Set();
function capture(applied){
  const point=App.point(),wh=App.posWarehouse(point),shift=App.openShift();
  if(!point||!wh||!shift||!App.can("sale")||App.denied("view:pos"))return null;
  const warehouse=App.byId("warehouses",wh);
  return {version:2,operator:App.me.id,denied:App.me.role==="owner"?[]:App.me.denied||[],verifiedAt,at:stockReadAt,applied,data:{
    points:[pick(point,"id name active cashWh")],
    warehouses:[pick(warehouse,"id name active pointId")],
    shifts:[pick(shift,"id num pointId status openedAt")],
    settings:[{deviceWarrantyMonths:App.settings().deviceWarrantyMonths,requireShift:true}],
    categories:S.categories.map(c=>pick(c,"id name parentId isDevice isUsed")),
    services:S.services.map(s=>pick(s,"id name group price")),
    // Keep only the local ceiling before device holds. No preorder/customer data on disk.
    products:S.products.filter(App.retailProduct).map(p=>({
      ...pick(p,"id name categoryId brand condition sku barcode serial price oldPrice warrantyMonths trackSerial catalogId model memory color approval"),
      stock:{[wh]:App.stockBalance(p,wh,true).free}
    })),
    units:S.units.filter(u=>u.whId===wh&&u.status==="in_stock").map(u=>
      pick(u,"id productId imei imei2 serialNo partNo whId status condition batteryHealth price"))
  }};
}
function showState(){
  const el=document.getElementById("registerCache");
  if(el)el.textContent=notice();
  const sync=document.getElementById("syncCache");
  if(sync)sync.textContent=syncLabel();
}
function notice(){
  return failed||App.restoredPos||App.localPos?.offline()?label():"";
}
function syncLabel(){
  return label()||"Локальная копия пока недоступна";
}
function label(){
  if(failed)return "Не удалось обновить копию кассы";
  if(!since)return "";
  const date=App.dtt(new Date(since).toISOString());
  if(App.restoredPos||App.localPos?.offline())return "Остатки на "+date;
  if(navigator.serviceWorker?.controller)return "Доступна без сети · "+date;
  return "Каталог сохранён · "+date;
}
function store(value){
  writing=writing.then(async()=>{
    try{
      await access(value?"put":"delete",value);
      since=value?.at||0;failed=false;
    }catch(e){failed=true;console.warn("Не удалось обновить копию кассы",e.name)}
    showState();
    return !failed;
  });
  return writing;
}
function save(applied=[]){
  if(!active||App.restoredPos||App.localPos?.offline()||!App.posOperationsReady())return false;
  // Don't replace the last coherent copy with stock of unknown commit status.
  if(!App.localPos.reconciled(applied))return false;
  return store(capture(applied));
}
function forget(){
  active=false;
  return store(null);
}
function start(){
  if(!App.localPos?.available()||App.restoredPos)return;
  stockReadAt=Date.now();
  verifiedAt=Date.now();
  App.registerPin.online();
  active=true;
  save();
}
function changed(keys,applied){
  if(!active||App.restoredPos||!keys.some(key=>columns.includes(key)||key==='preorders'))return;
  if(!App.openShift()||!App.posWarehouse())return store(null);
  if(keys.includes("products"))stockReadAt=Date.now();
  return save(applied);
}
function usable(snapshot){
  if(!snapshot||snapshot.version!==2||!snapshot.operator)return false;
  const d=snapshot.data,pt=d?.points?.[0],sh=d?.shifts?.[0],wh=d?.warehouses?.[0];
  if(!columns.every(key=>Array.isArray(d?.[key]))||!pt?.active||!wh?.active||
    wh.pointId!==pt.id||pt.cashWh!==wh.id||sh?.status!=="open"||sh.pointId!==pt.id)return false;
  let selected;
  try{selected=localStorage.getItem("icase_point")}catch(e){}
  if(selected&&selected!==pt.id)return false;
  return true;
}
async function restore(session,restored){
  const snapshot=await access("get");
  if(!usable(snapshot)||(session&&snapshot.operator!==session.user?.id))return false;
  if(!(session?.expires_at*1000>Date.now())){
    return App.registerPin.offer(snapshot,async fresh=>{
      if(!usable(fresh))throw new Error("Обновите кассу с интернетом");
      await activate(fresh);
      restored();
    });
  }
  await activate(snapshot);
  restored();
  return true;
}
async function activate(snapshot){
  const d=snapshot.data,pt=d.points[0];
  represented=new Set(snapshot.applied||[]);
  since=snapshot.at;
  App.restoredPos=true;
  App.posStartup="core";
  Object.assign(S,d,{preorders:[]});
  Object.assign(App.me,{id:snapshot.operator,pointId:pt.id,denied:Array.isArray(snapshot.denied)?snapshot.denied:[],role:"seller",name:"Кассир"});
  App.ui.pointId=pt.id;
  App.setTrackerContext?.({userId:App.me.id,role:App.me.role,storeId:pt.id});
  App.pickWs("pos");
  await App.localPos.start();
  if(!App.localPos.available())throw new Error("Нет доступа к очереди чеков. Подключитесь к сети.");
  await App.restoreTabDraft?.();
  App.showApp();
  App.posStartup=null;
  App.banner("");
  App.route();
  return true;
}
navigator.serviceWorker?.addEventListener("controllerchange",showState);
App.posCache={start,changed,restore,forget,database:open,label:syncLabel,
  hasShift:operator=>access("get").then(s=>usable(s)&&s.operator===operator).catch(()=>false),
  authorize:()=>{verifiedAt=Date.now();return save()},
  invalidate:()=>store(null),
  included:id=>App.restoredPos&&represented.has(id),
  status:()=>App.openShift()?`<div class="register-access"><small id="registerCache" role="status">${esc(notice())}</small>${App.registerPin.status()}</div>`:""};
})();
