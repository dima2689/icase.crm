"use strict";
(function(){
const {S,$,esc,money,ACT}=App;
const categoryId=p=>App.idx(S.partlinks).get(p.id)?.categoryId||"";
const categoryName=p=>App.byId("partcats",categoryId(p))?.name||"Без категории";
const categories=()=>S.partcats.slice().sort((a,b)=>App.coll(a.name,b.name)).map(c=>[c.id,c.name]);
const matches=(p,id)=>!id||(categoryId(p)||"none")===id;
const options=()=>[["","Все категории"],["none","Без категории"],...categories()];
const filter=(id,value="")=>App.sel(id,options(),value,'aria-label="Категория запчастей"');

async function save(button,fn,args,collection){
  if(button.disabled||!App.can("stock"))return;
  button.disabled=true;
  try{
    await App.api.rpc(fn,args);
    const loaded=await App.reload([collection]);
    if(button.isConnected)App.closeModal();
    App.toast(loaded?"Категория сохранена":"Сохранено. Не удалось обновить список.");
  }catch(error){
    button.disabled=false;
    App.toast(error.message);
  }
}
ACT.partCategories=()=>{
  if(!App.can("stock"))return;
  App.openModal(App.head("Категории запчастей")+
    '<p class="muted">Названия общие для всех точек сервиса. Категории магазина не изменятся.</p>'+
    App.fld("partCategoryId","Категория",App.sel("partCategoryId",[["","Добавить категорию"],...categories()]))+
    App.fld("partCategoryName","Название",'<input id="partCategoryName" maxlength="64" autocomplete="off" placeholder="Например, Крепления">')+
    '<div class="acts"><button class="btn pri" id="partCategorySave">Добавить</button></div>');
  const select=$("#partCategoryId"),input=$("#partCategoryName"),button=$("#partCategorySave");
  select.onchange=()=>{
    input.value=App.byId("partcats",select.value)?.name||"";
    button.textContent=select.value?"Переименовать":"Добавить";
    input.focus();
  };
  input.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();button.click()}};
  button.onclick=()=>{
    const name=input.value.trim().replace(/\s+/g," ");
    if(!name){input.focus();return App.toast("Введите название категории")}
    return save(button,"save_service_category",{p_id:select.value||null,p_name:name},"partcats");
  };
};

ACT.rdStock=(id,opener)=>{
  if(App.singleShop())return ACT.openProduct(id,opener);
  return ACT.shopPartCategory(id,opener);
};
ACT.shopPartCategory=(id,opener)=>{
  const p=App.byId("products",id),wh=opener?.dataset?.warehouse||App.serviceWh();
  const w=App.byId("warehouses",wh);
  if(!App.servicePart(p,wh)||!App.myPoints().some(pt=>pt.id===w?.pointId))return App.toast("Запчасть недоступна");
  const editor=App.can("stock");
  const edit=editor&&App.serviceCategoriesReady()&&(!categoryId(p)||App.byId("partcats",categoryId(p)));
  App.openModal(App.head(esc(p.name))+`<div class="rd-preview">
    <p>Цена · ${money(p.price)}</p><p>${esc(w.name)} · ${App.qtyIn(p,wh)} шт.${App.singleShop()?" · Свободно "+App.partFree(p,wh):""}</p>
    ${edit?App.fld("assignPartCategory","Категория запчасти",App.sel("assignPartCategory",[["","Без категории"],...categories()],categoryId(p))):
      `<p>Категория · ${esc(categoryName(p))}</p>`}</div>`+
    (editor?`<div class="acts">
      ${opener?.dataset?.warehouse?'<button class="btn" id="partDetails">Карточка товара</button>':""}
      ${edit?'<button class="btn pri" id="assignPartSave">Сохранить</button>':"Категории недоступны"}</div>`:""));
  if($("#partDetails"))$("#partDetails").onclick=()=>{App.closeModal();ACT.openProduct(id,opener)};
  if(!edit)return;
  const button=$("#assignPartSave");
  const original=categoryId(p);
  button.onclick=()=>{
    const choice=$("#assignPartCategory").value;
    if(!App.serviceCategoriesReady()||categoryId(p)!==original)return App.toast("Данные изменились. Откройте запчасть заново.");
    if(choice===original)return App.closeModal();
    return save(button,"set_service_category",{p_product:id,p_wh:wh,p_category:choice||null},"partlinks");
  };
};

// The service workspace never reuses retail filters, selection, or product detail actions.
let selected="",serviceQuery="",servicePoint="",availableOnly=false,serviceLimit=60;
const visible=(p,wh)=>App.servicePart(p,wh)&&matches(p,selected)&&(!availableOnly||App.partFree(p,wh)>0);
function serviceResults(){
  const wh=App.serviceWh();
  if(!wh)return "";
  const accept=p=>visible(p,wh);
  const rows=serviceQuery.trim()?App.searchProducts(serviceQuery,{wh,accept,limit:serviceLimit+1}):
    S.products.filter(accept).sort((a,b)=>App.coll(a.name,b.name));
  if(!rows.length)return '<div class="parts-missing"><strong>Запчасти не найдены</strong><span>Измените запрос или сбросьте фильтры.</span></div>';
  return rows.slice(0,serviceLimit).map(p=>{
    const qty=App.partFree(p,wh);
    return `<button class="service-part" data-act="rdStock" data-id="${esc(p.id)}">
      <span><strong>${esc(p.name)}</strong><small>${esc([categoryName(p),p.sku,p.barcode].filter(Boolean).join(" · "))}</small></span>
      <span><b>${money(p.price)}</b><small class="${qty?"":"badc"}">${qty?qty+" шт.":App.qtyIn(p,wh)>0?"В резерве":"Нет в наличии"}</small></span>
    </button>`;
  }).join("")+(rows.length>serviceLimit?'<button class="btn wide" data-act="serviceMore">Показать ещё</button>':"");
}
function serviceStock(){
  const wh=App.serviceWh();
  if(wh!==servicePoint){servicePoint=wh;selected="";serviceQuery="";availableOnly=false;serviceLimit=60}
  if(!wh)return '<section class="card empty">Для этой точки не настроен склад сервиса. Обратитесь к управляющему.</section>';
  const manage=App.can("stock")&&App.wsAllowed("crm");
  const parts=S.products.filter(p=>App.servicePart(p,wh));
  const empty=!parts.length;
  if(empty||!options().some(([id])=>id===selected))selected="";
  if(empty){serviceQuery="";availableOnly=false}
  const receive='<button type="button" class="btn pri" data-act="serviceDoc" data-id="in">'+(empty?"Принять запчасти":"Принять")+'</button>';
  const fromShop='<button type="button" class="btn" data-act="serviceDoc" data-id="transfer">Перенести из магазина</button>';
  const box='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5v4"/></svg>';
  return `<section class="card service-stock" data-nodirty>
    <div class="parts-heading">
      <div><span>Склад сервиса</span><h2>${esc(App.whName(wh))}</h2></div>
      ${manage?'<button class="parts-link" data-act="partCategories">Категории</button>':""}
    </div>
    ${manage&&!empty?`<div class="parts-tools">${receive}
      <details id="serviceTransfer"><summary class="btn">${App.ico("swap")} Переместить</summary>
        <div>${fromShop}<button class="btn" data-act="serviceDoc" data-id="back">Вернуть в магазин</button></div>
      </details></div>`:""}
    <div class="service-find" ${empty?"hidden":""}>
      <input type="search" id="serviceStockQ" autocomplete="off" value="${esc(serviceQuery)}" placeholder="Название, артикул или штрихкод" aria-label="Найти запчасть по названию, артикулу или штрихкоду">
      ${filter("serviceCategory",selected)}
      <label><input type="checkbox" id="serviceOnly" ${availableOnly?"checked":""}>В наличии</label>
    </div>
    ${empty?"":`<div class="parts-result-head"><strong id="partsCount">Запчасти · ${parts.length}</strong>
      <button type="button" class="parts-link" data-act="serviceReset" ${selected||serviceQuery||availableOnly?"":"hidden"}>Сбросить</button></div>`}
    <div id="serviceRows">${empty?`<div class="parts-empty">
      ${box}<h3>На складе пока нет запчастей</h3>
      <p>${manage?"Оформите поставку или перенесите детали со склада магазина.":"Здесь появятся детали после приёмки. За пополнением обратитесь к управляющему."}</p>
      ${manage?receive+fromShop:""}</div>`:serviceResults()}</div></section>`;
}
function bindServiceStock(){
  const q=$("#serviceStockQ"),reset=$('[data-act="serviceReset"]');
  if(!q||!reset)return;
  const update=()=>{
    serviceLimit=60;selected=$("#serviceCategory").value;serviceQuery=q.value;availableOnly=$("#serviceOnly").checked;
    reset.hidden=!(selected||serviceQuery||availableOnly);
    refreshParts();
  };
  reset.onclick=()=>{
    q.value="";$("#serviceCategory").value="";$("#serviceOnly").checked=false;
    update();q.focus({preventScroll:true});
  };
  q.addEventListener("input",update);
  $("#serviceCategory").addEventListener("change",update);
  $("#serviceOnly").addEventListener("change",update);
  q.addEventListener("keydown",e=>{
    if(e.key!=="Enter")return;
    e.preventDefault();
    const p=App.findByCode(q.value,p=>visible(p,App.serviceWh()));
    if(p)ACT.rdStock(p.id);
  });
}
function refreshParts(){
  const root=$("#serviceRows");
  root.innerHTML=serviceResults();
  const n=root.querySelectorAll(".service-part").length;
  $("#partsCount").textContent="Показано · "+n+(root.querySelector('[data-act="serviceMore"]')?"+":"");
}
ACT.serviceMore=()=>{serviceLimit+=60;refreshParts()};
ACT.serviceDoc=async type=>{
  const wh=App.serviceWh(),cash=App.posWarehouse();
  if(!wh||!App.can("stock")||!["in","transfer","back"].includes(type))return;
  if(App.singleShop()&&type==="in")return App.shopReceive(wh);
  if(type!=="in"&&!cash)return App.toast("Склад магазина не настроен");
  await App.changeWorkspace("crm","docs");
  if(App.ui.view!=="docs"||App.serviceWh()!==wh||App.posWarehouse()!==cash)return;
  App.selectWarehouse(wh,"balance");
  if(type==="back")ACT.newDoc("transfer",{source:wh,destination:cash});
  else ACT.newDoc(type,{destination:wh});
};
App.serviceStock={render:serviceStock,bind:bindServiceStock,categoryName,options,filter,matches};
})();
