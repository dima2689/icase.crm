/* Одна корзина с момента загрузки остатков до проведения продажи. */
"use strict";
(function(){
const {num,money,posWarehouse:posWh}=App;
App.pos={cart:[],phone:"",name:"",discPct:0,discSum:0,tiDev:"",tiAmt:0,tiImei:"",whId:null,manualPct:false};
const P=App.pos;
const POS_WAREHOUSE_ERROR="Для точки нужен действующий склад кассы";
const posCatalogWarranty=p=>num(p.warrantyMonths)||(App.isDevice(p)?num(App.settings().deviceWarrantyMonths):0);
const posCents=n=>Math.round(num(n)*100);
const posMoney=n=>Number.isInteger(n)?money(n):n.toLocaleString("ru-RU",{maximumFractionDigits:2})+" ₽";
const percentDiscount=(base,pct)=>Math.round(base*Math.round(num(pct)*100)/10000);
function posTotals(){
  const sub=P.cart.reduce((a,i)=>a+num(i.qty)*posCents(i.price)-posCents(i.disc),0);
  const disc=percentDiscount(sub,P.discPct)+posCents(P.discSum);
  const totalCents=Math.max(0,sub-disc-posCents(P.tiAmt));
  return {sub:sub/100,disc:disc/100,total:totalCents/100,totalCents};
}

function canAdd(){
  if(App.can("sale")&&(App.posOperationsReady?.()!==false||App.posDraftReady?.()))return true;
  App.toast("Данные кассы ещё не готовы. Дождитесь загрузки или повторите запрос.");
  return false;
}
function posAdd(pid,unit){
  if(!canAdd())return;
  const p=App.byId("products",pid),wh=posWh();if(!p||p.archived)return;
  if(!wh)return App.toast(POS_WAREHOUSE_ERROR);
  if(p.approval==="pending_create")return App.toast("«"+p.name+"» ещё не подтверждён управляющим — продать его нельзя");
  if(p.trackSerial){
    const add=u=>{
      if(!canAdd())return;
      if(posWh()!==wh)return App.toast("Склад изменился. Выберите экземпляр заново");
      u=App.byId("units",u.id);
      if(!u||u.productId!==pid)return App.toast("Выберите экземпляр заново");
      if(App.localPos?.held(u.id))return App.toast("Экземпляр уже выдан по чеку на устройстве");
      if(P.cart.some(i=>i.unitId===u.id))return App.toast("Этот экземпляр уже в чеке");
      if(u.status!=="in_stock")return App.toast(App.codeLbl(u.productId)+" "+App.unitCode(u)+": "+(App.UNIT_ST[u.status]||[u.status])[0].toLowerCase());
      if(u.whId!==wh)return App.toast("Этот экземпляр на складе «"+App.whName(u.whId)+"» — сделайте перемещение");
      if(P.cart.filter(i=>i.productId===pid).length>=App.freeQty(App.byId('products',pid),wh))return App.toast('Сверьте остаток с серийными номерами');
      P.cart.push({line:App.uid("ln"),productId:pid,unitId:u.id,name:p.name,qty:1,price:App.unitPrice(u,p),cost:num(u.cost),disc:0,serial:App.unitCode(u),
        battery:u.batteryHealth,warranty:posCatalogWarranty(p)});App.schedule()};
    if(unit&&typeof unit==="object"&&unit.id)return add(unit);
    return App.chooseUnit({productId:pid,wh,exclude:P.cart.map(i=>i.unitId).filter(Boolean),title:"Какой экземпляр продаём?",onPick:add});
  }
  const have=App.freeQty(p,wh);
  if(have<=0){
    if(App.qtyIn(p,wh)>0)return App.toast('Товар в резерве. Свободных единиц нет');
    if(App.posOperationsReady?.()!==false&&App.openPosStockHelper)return App.openPosStockHelper(p,wh);
    return App.toast("Нет на складе кассы");
  }
  const ex=P.cart.find(i=>i.productId===pid);
  if(ex){if(ex.qty>=have){App.toast("На складе только "+have);return}ex.qty++}
  else P.cart.push({line:App.uid("ln"),productId:pid,name:p.name,qty:1,price:num(p.price),cost:num(p.cost),disc:0,serial:p.serial||"",warranty:posCatalogWarranty(p)});
  App.schedule();
}

App.posCart={posAdd,posCatalogWarranty,posCents,posMoney,percentDiscount,posTotals,POS_WAREHOUSE_ERROR};
})();
