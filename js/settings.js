/* iCase CRM v3 · настройки и справочники (Supabase) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
TITLES.settings="Настройки";
App.ui.setTab="shop";
const sections=[
  ["Магазин и команда",[
    ["shop","Магазин",shop],["points","Точки и склады",points],["staff","Сотрудники",staff,"staff"],
    ["docs","Шаблоны документов",docsTplTab],["loyalty","Бонусы",()=>App.loyaltyTab?.()]
  ]],
  ["Справочники",[
    ["categories","Категории",categories],["catalog","Каталог Apple",()=>App.catalogTab()],
    ["suppliers","Поставщики",suppliers],["services","Прайс работ",services]
  ]],
  ["Интеграции",[["site","Сайт",()=>App.siteTab()],["evotor","Эвотор",()=>App.evoTab()]]],
  ["Контроль и данные",[["log","Журнал",log,"log"],["data","Данные",data,"io"]]]
];
const allowedSections=()=>sections.map(([title,items])=>[title,items.filter(([,,,permission])=>
  App.can("settings")&&(!permission||App.can(permission)))]).filter(([,items])=>items.length);

// Only non-secret business inputs in explicitly marked forms live across section changes.
const drafts=new Map(),saving=new Set();
let draftOwner,shopError='';
function formKey(el){return el.id||el.dataset.sitef||(el.classList.contains("sswh")?"warehouse:"+el.value:"")}
function rememberSetting(e){
  const el=e.target,scope=el.closest?.("[data-settings-form]")?.dataset.settingsForm;
  if(!scope||el.type==="password"||!formKey(el))return;
  const draft=drafts.get(scope)||new Map();
  draft.set(formKey(el),el.type==="checkbox"?el.checked:el.value);
  drafts.set(scope,draft);
  indicateDrafts();
}
function indicateDrafts(){
  for(const form of document.querySelectorAll("[data-settings-form]")){
    const note=form.querySelector("[data-unsaved]");
    if(note)note.hidden=!drafts.has(form.dataset.settingsForm);
    if(form.dataset.settingsForm==="shop"){
      note.textContent=saving.has("shop")?"Сохраняем…":shopError||"Не сохранено";
      const reset=form.querySelector('[data-act="resetShop"]');
      reset.hidden=note.hidden;
      reset.disabled=saving.has("shop");
      form.querySelector('[data-act="saveSettings"]').disabled=saving.has("shop");
    }
  }
}
document.addEventListener("input",rememberSetting);
document.addEventListener("change",e=>{
  if(e.target.id==="settingsSection")ACT.settingsTab(e.target.value);
  else rememberSetting(e);
});
App.saveSettingsGroup=async(scope,patch)=>{
  if(!App.can("settings"))throw new Error("Нет прав на изменение настроек");
  if(saving.has(scope))throw new Error("Сохранение уже выполняется");
  const pending=new Map(drafts.get(scope)),owner=App.me.id;
  saving.add(scope);
  try{
    const row=await App.api.update("settings",1,patch);
    if(App.me?.id!==owner)return;
    // The automatic refresh is deferred. Use the confirmed row before releasing the draft.
    if(row?.id===1)S.settings[0]=App.mapRow.settings(row);
  }finally{saving.delete(scope)}
  const draft=drafts.get(scope);
  if(draft){
    for(const [key,value] of pending)if(draft.get(key)===value)draft.delete(key);
    if(!draft.size)drafts.delete(scope);
  }
  indicateDrafts();
};
const run=async(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;try{await fn()}catch(e){App.toast(e.message)}finally{if(btn&&document.body.contains(btn))btn.disabled=false}};
VIEWS.settings={
  ownSearch:true,
  render(){
    if(draftOwner!==App.me.id){draftOwner=App.me.id;drafts.clear();shopError=''}
    const groups=allowedSections(),items=groups.flatMap(([,rows])=>rows);
    if(!items.length)return '<p class="card empty">Нет доступа к настройкам.</p>';
    const [active,,render]=items.find(([k])=>k===App.ui.setTab)||items[0];
    App.ui.setTab=active;
    return `<div class="settings-grid">
      <select id="settingsSection" data-nodirty aria-label="Раздел настроек">
        ${groups.map(([group,rows])=>`<optgroup label="${esc(group)}">${rows.map(([key,label])=>`<option value="${key}" ${active===key?"selected":""}>${esc(label)}</option>`).join("")}</optgroup>`).join("")}
      </select>
      <nav class="settings-nav card" aria-label="Разделы настроек">
        ${groups.map(([group,rows])=>`<div><h3>${esc(group)}</h3>${rows.map(([key,label])=>`<button type="button" data-act="settingsTab" data-id="${key}" ${active===key?'aria-current="page"':""}>${esc(label)}</button>`).join("")}</div>`).join("")}
      </nav>
      <div class="settings-body">${render()||'<p class="card empty">Раздел не загрузился. Обновите страницу.</p>'}</div>
    </div>`;
  },
  after(){
    for(const form of document.querySelectorAll("[data-settings-form]")){
      const draft=drafts.get(form.dataset.settingsForm);
      const bar=form.querySelector(".acts");
      if(bar)bar.insertAdjacentHTML("afterbegin",'<small data-unsaved hidden role="status">Не сохранено</small>');
      if(!draft)continue;
      for(const el of form.querySelectorAll("input,textarea,select")){
        const key=formKey(el);
        if(!draft.has(key))continue;
        if(el.type==="checkbox"){
          el.checked=draft.get(key);
        }else el.value=draft.get(key);
      }
    }
    indicateDrafts();
  }
};
ACT.settingsTab=k=>{
  if(!allowedSections().some(([,rows])=>rows.some(([key])=>key===k)))return App.toast("Нет доступа к разделу настроек");
  App.ui.setTab=k;
  if(App.ui.view!=="settings")location.hash="settings";
  else {App.render();$("#main").scrollTop=0}
};

function shop(){
  const s=App.settings();
  const group=(title,body)=>`<section class="card"><div class="card-h"><h2>${title}</h2></div><div class="form">${body}</div></section>`;
  return `<div class="shop-settings" data-settings-form="shop" data-nodirty>
    ${group("Магазин и контакты",`
    ${App.fld("sName","Название магазина",App.inp("sName",s.shopName))}${App.fld("sCity","Город",App.inp("sCity",s.city))}
    ${App.fld("sAddr","Адрес для чеков",App.inp("sAddr",s.address))}${App.fld("sPhone","Телефон",App.inp("sPhone",s.phone))}
    `)}
    ${group("Реквизиты и ссылки для печати",`
    ${App.fld("sLegal","ИП или организация",App.inp("sLegal",s.legalName,"text","ИП Иванов И. И."),"full")}${App.fld("sInn","ИНН",App.inp("sInn",s.inn))}${App.fld("sOgrn","ОГРНИП",App.inp("sOgrn",s.ogrnip,"text","",'inputmode="numeric"'))}
    ${App.fld("sSite","Сайт (QR в чеке)",App.inp("sSite",s.siteUrl,"url","https://…"))}${App.fld("sRev","Ссылка на отзывы (QR в чеке)",App.inp("sRev",s.reviewUrl,"url","Яндекс Карты, 2ГИС"))}
      <div class="full"><button type="button" class="linkbtn" data-act="openDocTpl" data-id="receipt">Настроить текст и подпись чека →</button></div>
    `)}
    ${group("Гарантия и хранение",`
    ${App.fld("sWarr","Гарантия на устройства, мес.",App.inp("sWarr",s.deviceWarrantyMonths,"number"))}${App.fld("sRw","Гарантия на ремонт, дней",App.inp("sRw",s.repairWarrantyDays,"number"))}
    ${App.fld("sStore","Бесплатное хранение готовых ремонтов, дней",App.inp("sStore",s.storageDays,"number"))}${App.fld("sDead","Товар без движения, дней",App.inp("sDead",s.deadDays,"number"))}
    `)}
    ${group("Приёмка товаров",`
    ${App.fld("sRcvM","Наценка по умолчанию, %",App.inp("sRcvM",num((s.receive||{}).markup)||"","number","0 — не подставлять"))}${App.fld("sRcvR","Округлять цену до, ₽",App.sel("sRcvR",[["1","1 ₽"],["10","10 ₽"],["100","100 ₽"],["1000","1 000 ₽"]],String(num((s.receive||{}).round)||10)))}
    `)}
    ${group("Касса и полномочия",`
    <div class="fld full">${App.chk("sShift","Продажи только при открытой кассовой смене",s.requireShift)}</div>
    <div class="fld full">
      ${App.chk("sApC","Разрешать продажу новых товаров кладовщика только после подтверждения руководителем",!!(s.approvals||{}).productCreate)}
      ${App.chk("sApD","Запрашивать подтверждение, когда кладовщик удаляет или архивирует товар",!!(s.approvals||{}).productDelete)}
      ${App.chk("sApR","Продавцы принимают товар на склады своей точки (без закупочных цен — их проверит управляющий)",(s.approvals||{}).sellerReceive!==false)}
      <small class="muted">Создание, удаление, архив и переименование товаров всегда записываются в журнал.</small></div>
    `)}
    <div class="acts settings-save">
      <button type="button" class="btn" data-act="resetShop" aria-label="Сбросить изменения" hidden>Сбросить</button>
      <button type="button" class="btn pri" data-act="saveSettings">Сохранить</button>
    </div>
  </div>${App.appearanceControls()}`;
}
ACT.resetShop=()=>{
  if(!$("#sName")||!App.can("settings")||saving.has("shop"))return;
  drafts.delete("shop");shopError="";
  App.render();
  $("#sName")?.focus();
};
function shopPatch(){
  const draft=drafts.get("shop"),s=App.settings(),patch={};
  const put=(id,key,value)=>{if(draft?.has(id))patch[key]=value};
  put("sName","shop_name",App.val("sName"));
  put("sCity","city",App.val("sCity"));
  for(const [id,key] of Object.entries({sAddr:"address",sPhone:"phone",sInn:"inn",sLegal:"legal_name",
    sOgrn:"ogrnip",sSite:"site_url",sRev:"review_url"}))put(id,key,App.val(id)||null);
  put("sWarr","device_warranty_months",num(App.val("sWarr")));
  put("sRw","repair_warranty_days",num(App.val("sRw")));
  put("sStore","storage_days",num(App.val("sStore")||30));
  put("sDead","dead_days",num(App.val("sDead"))||60);
  put("sShift","require_shift",App.checked("sShift"));
  // JSON columns are replaced as a whole. Preserve sibling keys from the confirmed row.
  if(draft?.has("sRcvM"))patch.receive={...s.receive,markup:num(App.val("sRcvM"))};
  if(draft?.has("sRcvR"))patch.receive={...(patch.receive||s.receive),round:num(App.val("sRcvR"))||10};
  for(const [id,key] of Object.entries({sApC:"productCreate",sApD:"productDelete",sApR:"sellerReceive"})){
    if(draft?.has(id))patch.approvals={...(patch.approvals||s.approvals),[key]:App.checked(id)};
  }
  return patch;
}
ACT.saveSettings=(_,btn)=>run(btn,async()=>{
  if(!$("#sName")||!App.can("settings")||saving.has("shop"))return;
  const patch=shopPatch(),owner=App.me.id;
  if(!Object.keys(patch).length)return App.toast("Нет изменений");
  shopError="";
  try{
    const request=App.saveSettingsGroup("shop",patch);
    indicateDrafts();
    await request;
  }catch(e){
    if(App.me.id===owner)shopError="Не сохранено. "+e.message;
    return;
  }finally{indicateDrafts()}
  if(App.me.id!==owner)return;
  await App.api.audit("Настройки изменены","","");
  if(!drafts.has("shop"))App.toast("Настройки сохранены");
});

/* ---------- точки и склады ---------- */


function points(){
  const ed=App.can("settings");
  const pts=App.points(true);
  const archived=App.whs(true).filter(w=>w.active===false);
  return `<section class="card"><div class="card-h"><h2>${App.singleShop()?"Магазин":"Торговые точки"}</h2>${ed&&!App.singleShop()?'<button class="btn pri sm" data-act="pointForm">+ Точка</button>':""}</div>
  <div class="tbl-wrap"><table><thead><tr><th>Точка</th><th>Адрес</th><th>Склад точки</th><th>Смена</th><th>Сотрудников</th></tr></thead><tbody>
  ${pts.map(p=>{
    const sh=App.openShift(p.id);
    const warehouses=
      `Касса: ${esc(App.whName(p.cashWh))}<span class="sub">Сервис: ${esc(App.whName(p.serviceWh))}</span>`;
    return `<tr class="rowlink" data-act="pointForm" data-id="${esc(p.id)}"><td><b>${esc(p.name)}</b>${p.active===false?' <span class="pill mute">закрыта</span>':""}${p.patentNo?`<span class="sub">патент ${esc(p.patentNo)}</span>`:""}</td><td>${esc(p.address)}</td><td>${warehouses}</td><td>${sh?'<span class="pill ok">'+esc(sh.num)+'</span>':'<span class="pill mute">закрыта</span>'}</td><td class="n">${S.staff.filter(s=>s.pointId===p.id).length}</td></tr>`;
  }).join("")||'<tr><td colspan="5" class="empty">Точек нет. Добавьте первую</td></tr>'}
  </tbody></table></div></section>
  <section class="card"><div class="card-h"><h2>${App.singleShop()?"Зоны склада":"Склады"}</h2>${archived.length?`<button class="btn sm" data-act="whArchiveToggle" aria-pressed="${!!App.ui.whArchive}">${App.ui.whArchive?"Скрыть архив":"Архив · "+archived.length}</button>`:""}${ed&&!App.singleShop()?'<button class="btn pri sm" data-act="whForm">+ Склад</button>':""}</div>
  <div class="tbl-wrap"><table><thead><tr><th>Склад</th><th>Точка</th><th>Тип</th><th class="n">Позиций</th><th class="n">Штук</th><th>Статус</th></tr></thead><tbody>
  ${App.whs(!!App.ui.whArchive).map(w=>{const ps=S.products.filter(p=>App.qtyIn(p,w.id)>0);return `<tr class="rowlink" data-act="whForm" data-id="${esc(w.id)}"><td><b>${esc(w.name)}</b></td><td>${w.pointId?esc(App.pointName(w.pointId)):'<span class="muted">общий</span>'}</td><td>${esc(w.kind)}</td><td class="n">${ps.length}</td><td class="n">${ps.reduce((a,p)=>a+App.qtyIn(p,w.id),0)}</td><td>${w.active===false?'<span class="pill mute">в архиве</span>':'<span class="pill ok">работает</span>'}</td></tr>`}).join("")||'<tr><td colspan="6" class="empty">Складов нет</td></tr>'}
  </tbody></table></div></section>`;
}
ACT.companySave=(_,btn)=>run(btn,async()=>{
  const company=App.val("ptCompany").trim(),point=App.val("ptName").trim(),error=$("#setupError");
  if(!company||!point){
    error.textContent=company?"Укажите название точки":"Укажите название компании";
    $(company?"#ptName":"#ptCompany").focus();
    return;
  }
  const id=btn.dataset.pointId||=App.uuid();
  error.textContent="";
  try{
    await App.api.rpc("setup_first_point",{p_id:id,p_company:company,p_point:point},["points","warehouses","settings","audit_log"]);
  }catch(e){
    if(error.isConnected)error.textContent=(e.message||"Нет связи")+". Данные сохранены в форме. Повторите попытку.";
    return;
  }
  if(btn.isConnected)App.closeModal();
  App.toast("Точка создана. Можно принять товары или оформить ремонт");
});
ACT.pointForm=(id,btn)=>{
  if(!id&&App.singleShop())return App.toast("Магазин уже настроен");
  if(!App.can("settings"))return;
  if(!id&&btn?.dataset.setup==="first"&&App.me.role==="owner"&&!S.points.length){
    const current=App.settings().shopName;
    return App.openModal(App.head("Первая точка")+`<div class="form">
      ${App.fld("ptCompany","Название компании",App.inp("ptCompany",current==="iCase"?"":current||"","text","Например, Мастерская"),"full")}
      ${App.fld("ptName","Название точки",App.inp("ptName","","text","Например, Центр"),"full")}
      <p class="full muted">Адрес, телефон и реквизиты можно добавить позже в настройках.</p>
      <div class="full hint bad" id="setupError" role="alert"></div>
    </div><div class="acts"><button class="btn pri" data-act="companySave">Создать точку</button></div>`);
  }
  const p=id?App.byId("points",id):{active:true};
  if(!p)return;
  let warehouseFields='<p class="muted full">Для точки будут созданы два склада. Магазин и сервис ведут остатки отдельно.</p>';
  if(id){
    const options=(current,other)=>{
      const list=App.whs().filter(w=>w.pointId===id&&w.id!==other&&!App.reserveWh(w.id)&&
        (current!==p.serviceWh||w.id===current||!S.products.some(item=>Object.hasOwn(item.stock||{},w.id)))).map(w=>[w.id,w.name]);
      if(current&&current!==other&&!list.some(([key])=>key===current))list.push([current,"Текущий склад (данные не загружены)"]);
      return [["","Выберите склад"],...list];
    };
    warehouseFields=App.fld("ptCash","Склад кассы",App.sel("ptCash",options(p.cashWh,p.serviceWh),p.cashWh||""))+
      App.fld("ptSrv","Склад сервиса",App.sel("ptSrv",options(p.serviceWh,p.cashWh),p.serviceWh||""));
  }
  App.openModal(App.head(id?"Точка "+esc(p.name):"Новая точка")+`<div class="form">
    ${App.fld("ptName","Название",App.inp("ptName",p.name,"text","iCase ТЦ «Октябрь»"))}${App.fld("ptPhone","Телефон",App.inp("ptPhone",p.phone,"tel"))}
    ${App.fld("ptAddr","Адрес",App.inp("ptAddr",p.address),"full")}
    ${App.fld("ptPatent","Номер патента (ПСН)",App.inp("ptPatent",p.patentNo))}${App.fld("ptEvo","Магазин в Эвоторе (ID)",App.inp("ptEvo",p.evotorStoreId,"text","понадобится для чеков"))}
    ${warehouseFields}
    <div class="fld">${App.chk("ptAct","Работает",p.active!==false)}</div>
  </div><div class="acts"><button class="btn pri" data-act="pointSave" data-id="${esc(id||"")}">Сохранить</button></div>`);
  if(p.singleShop)for(const field of ["ptAct","ptCash","ptSrv"])$("#"+field).disabled=true;
};
ACT.pointSave=(id,btn)=>run(btn,async()=>{
  const V=App.val,name=V("ptName");
  if(!name)return App.toast("Укажите название");
  const data={name,phone:V("ptPhone")||null,address:V("ptAddr")||null,patent_no:V("ptPatent")||null,evotor_store_id:V("ptEvo")||null,is_active:App.checked("ptAct")};
  if(!id){
    const pointId=btn.dataset.pointId||=(App.uuid?App.uuid():crypto.randomUUID());
    const created=await App.api.rpc("create_point_with_warehouse",{
      p_id:pointId,p_name:data.name,p_address:data.address,p_phone:data.phone,
      p_patent_no:data.patent_no,p_evotor_store_id:data.evotor_store_id,p_is_active:data.is_active
    },["points","warehouses","audit_log"]);
    if(btn.isConnected)App.closeModal();
    App.toast(created?"Точка и два склада созданы":"Точка уже создана. Проверьте её настройки");
    return;
  }
  data.cash_wh=V("ptCash")||null;
  data.service_wh=V("ptSrv")||null;
  if(!data.cash_wh||!data.service_wh||data.cash_wh===data.service_wh)return App.toast("Выберите два разных склада этой точки");
  if(!data.is_active&&App.openShift(id))return App.toast("На точке открыта смена. Закройте её перед закрытием точки");
  await App.api.update("points",id,data);
  await App.api.audit("Точка изменена",data.name,"");
  if(btn.isConnected)App.closeModal();
  App.toast("Сохранено");
});
ACT.whArchiveToggle=()=>{App.ui.whArchive=!App.ui.whArchive;App.render()};
function whBlocker(id){
  const point=S.points.find(p=>p.cashWh===id||p.serviceWh===id);
  const site=App.settings(), links=[], reasons=[];
  const link=(action,label,key="")=>links.push(`<button type="button" class="btn sm" data-act="${action}" data-id="${esc(key)}">${label}</button>`);
  if(S.products.some(p=>App.qtyIn(p,id)!==0)){
    reasons.push("Перенесите остатки документом перемещения.");
    if(App.can("stock")&&App.whs().some(w=>w.id===id))link("whDoc","Переместить товары","transfer|"+id);
  }
  if(point){
    reasons.push(`Для ${point.serviceWh===id?"сервиса":"кассы"} точки «${esc(point.name)}» выберите другой склад этой точки.`);
    link("pointForm","Сменить склад точки",point.id);
    link("whReplacement","Создать замену",id);
  }
  if(site.siteReserveWh===id||site.siteWarehouses?.includes(id)){
    reasons.push("Исключите склад из настроек сайта.");
    link("whSite","Настройки сайта");
  }
  return reasons.length?`<strong>Склад используется</strong><p>${reasons.join(" ")}</p>${links.join(" ")}`:"";
}
ACT.whSite=()=>{if(App.can("settings")){App.closeModal();ACT.settingsTab("site")}};
ACT.whReplacement=id=>{
  const point=S.points.find(p=>p.cashWh===id||p.serviceWh===id);
  if(!point||!App.can("settings"))return;
  ACT.whForm();
  $("#wPoint").value=point.id;
  $("#wKind").value=point.serviceWh===id?"Сервис":"Торговый зал";
  $("#modal [data-act=whSave]").dataset.replaceWh=id;
  $("#wPoint").disabled=true;
  $("#wAct").closest(".fld").hidden=true;
  whNotice("Создайте пустой склад. Затем проверьте назначение в карточке точки и сохраните её. Остатки не переносятся автоматически.");
};
function whNotice(html){
  const el=$("#whRemoval");
  if(!el)return;
  el.innerHTML=html;
  if(html)el.scrollIntoView({block:"center"});
}
ACT.whForm=id=>{
  if(!id&&App.singleShop())return App.toast("Для магазина уже настроен склад");
  if(!App.can("settings"))return;
  const w=id?App.byId("warehouses",id):{kind:"Склад",active:true,pointId:(App.point()||{}).id||""};
  if(!w)return App.toast("Склад не найден");
  App.openModal(App.head(id?esc(w.name):"Новый склад")+`<div class="form">${App.fld("wName","Название",App.inp("wName",w.name,"text","Основной склад"))}${App.fld("wKind","Тип",App.sel("wKind",["Торговый зал","Склад","Сервис","Другое"],w.kind))}
  ${App.fld("wPoint","Точка",App.sel("wPoint",[["","Общий (без точки)"],...App.points(true).map(p=>[p.id,p.name])],w.pointId||""))}${App.fld("wOrder","Порядок",App.inp("wOrder",w.order||0,"number"))}
  ${App.fld("wAddr","Адрес",App.inp("wAddr",w.address),"full")}<div class="fld">${App.chk("wAct","Работает",w.active!==false)}</div></div>
  <div id="whRemoval" role="status"></div>
  ${id?"":`<p class="muted" style="margin:10px 0 0">Создайте пустой склад и перенесите товары документом. Для ремонта сначала назначьте склад сервиса в настройках точки.</p>`}
  <div class="acts" id="whActions">${id?`<button type="button" class="btn danger" data-act="whDelete" data-id="${esc(id)}">Удалить склад</button>${App.ui.view==="docs"?"":`<button class="btn" data-act="whStock" data-id="${esc(id)}">Остатки</button>`}`:""}<button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="whSave" data-id="${esc(id||"")}">${id?"Сохранить":"Создать склад"}</button></div>`);
  if(App.singleShop()){
    for(const field of ["wKind","wPoint","wAct"])$("#"+field).disabled=true;
    if(w.active!==false)$("#whActions [data-act=whDelete]")?.remove();
    whNotice(w.active===false?"Архивная зона. История сохранена.":"Зона единого склада. Можно изменить название и адрес.");
    return;
  }
  if(id&&w.active===false)whNotice("Склад в архиве. Для восстановления отметьте «Работает» и сохраните изменения.");
  if(id)$("#wAct").addEventListener("change",()=>whNotice($("#wAct").checked?"":whBlocker(id)||"После сохранения склад перейдёт в архив. Документы сохранятся."));
};
function clearWhSelection(id){
  for(const key of ["stockWh","unitWh","docWh"])if(App.ui[key]===id)App.ui[key]="";
}
const refreshWarehouses=()=>App.reload(["warehouses"],{render:false}).catch(()=>false);
ACT.whSave=(id,btn)=>run(btn,async()=>{
  if(!App.can("settings"))return;
  if(!App.val("wName"))return whNotice("Укажите название");
  const data={name:App.val("wName"),kind:App.val("wKind"),address:App.val("wAddr")||null,point_id:App.val("wPoint")||null,sort:num(App.val("wOrder")),is_active:App.checked("wAct")};
  if(App.singleShop()){
    const zone=App.byId("warehouses",id);
    if(!zone)return whNotice("Зона не найдена");
    Object.assign(data,{kind:zone.kind,point_id:zone.pointId||null,is_active:zone.active!==false});
  }
  const replaced=btn.dataset.replaceWh;
  const point=replaced&&S.points.find(p=>p.cashWh===replaced||p.serviceWh===replaced);
  if(point&&(point.id!==data.point_id||!data.is_active))return whNotice("Для замены нужен действующий склад той же точки.");
  if(id&&(!data.is_active||S.points.some(p=>(p.cashWh===id||p.serviceWh===id)&&data.point_id!==p.id))){
    const reason=whBlocker(id);
    if(reason)return whNotice(reason);
  }
  try{
    if(id)await App.api.update("warehouses",id,data);
    else{
      data.id=btn.dataset.newId||=App.uuid();
      data.id=(await App.api.insert("warehouses",data)).id;
    }
  }catch(e){
    if(!id&&(e.transport||/duplicate key/i.test(e.message))&&await refreshWarehouses()&&App.byId("warehouses",data.id)){
      if(btn.isConnected)ACT.whForm(data.id);
      App.render();
      return App.toast("Склад уже создан. Проверьте его данные");
    }
    if(btn.isConnected)whNotice(esc(e.message));
    return;
  }
  await App.api.audit(id?"Склад изменён":"Новый склад",data.name,"");
  const saved=id||data.id;
  const fresh=await refreshWarehouses();
  if(!fresh||!App.byId("warehouses",saved)){
    S.warehouses=S.warehouses.filter(w=>w.id!==saved).concat({id:saved,name:data.name,kind:data.kind,address:data.address,pointId:data.point_id,order:data.sort,active:data.is_active});
  }
  if(!data.is_active)clearWhSelection(saved);
  if(!btn.isConnected)return App.render();
  if(point)App.render();
  if(point&&point.serviceWh===replaced&&S.products.some(p=>App.qtyIn(p,replaced)!==0)){
    ACT.whForm(replaced);
    return whNotice("Склад создан. "+whBlocker(replaced));
  }
  if(point){
    ACT.pointForm(point.id);
    const select=$(point.serviceWh===replaced?"#ptSrv":"#ptCash");
    select.value=saved;
    select.focus();
    return App.toast("Склад создан. Проверьте и сохраните назначение");
  }
  App.closeModal();
  if(App.ui.view==="docs"&&data.is_active)App.selectWarehouse(saved,id?App.ui.docsTab:"balance");
  else App.render();
  App.toast(!data.is_active?"Склад в архиве":id?"Сохранено":"Склад создан");
});
ACT.whCancelDelete=()=>{
  const actions=$("#whActions");
  $("#modal .form").inert=false;
  actions.innerHTML=actions.dataset.original;
  whNotice("");
  actions.querySelector("[data-act=whDelete]").focus();
};
ACT.whDelete=(id,btn)=>{
  const w=App.byId("warehouses",id);
  if(!w||!App.can("settings")||!btn.isConnected||$("#whActions [data-act=whSave]")?.disabled)return;
  const reason=whBlocker(id);
  if(reason)return whNotice(reason);
  const actions=$("#whActions");
  $("#modal .form").inert=true;
  actions.dataset.original=actions.innerHTML;
  actions.innerHTML=`<button class="btn" data-act="whCancelDelete">Отмена</button><button class="btn danger" data-act="whConfirmDelete" data-id="${esc(id)}">Подтвердить удаление</button>`;
  whNotice(`Удалить склад «${esc(w.name)}»? Удаление нельзя отменить. Если остались документы, склад можно отправить в архив.`);
  actions.firstElementChild.focus({preventScroll:true});
};
ACT.whPrepareArchive=()=>{
  $("#wAct").checked=false;
  whNotice("Нажмите «Сохранить», чтобы убрать склад в архив вместе с текущими изменениями. История останется доступна.");
};
ACT.whConfirmDelete=(id,btn)=>run(btn,async()=>{
  if(!btn.isConnected||!App.can("settings"))return;
  const reason=whBlocker(id);
  if(reason){ACT.whCancelDelete();return whNotice(reason)}
  btn.previousElementSibling.disabled=true;
  let fresh;
  try{
    await App.api.rpc("delete_warehouse",{p_id:id},["audit_log"]);
  }catch(e){
    if(e.transport||e.message.includes("уже удалён"))fresh=await refreshWarehouses();
    if(!fresh||App.byId("warehouses",id)){
      if(!btn.isConnected)return;
      ACT.whCancelDelete();
      const archive=/можно отключить/i.test(e.message)&&App.byId("warehouses",id)?.active!==false;
      return whNotice(esc(e.message)+(archive?' <button class="btn sm" data-act="whPrepareArchive">В архив</button>':e.transport?' Удаление не подтверждено. Обновите список.':''));
    }
  }
  if(!fresh)fresh=await refreshWarehouses();
  S.warehouses=S.warehouses.filter(w=>w.id!==id);
  const selected=App.ui.docWh===id;
  clearWhSelection(id);
  if(btn.isConnected)App.closeModal();
  if(selected&&App.ui.view==="docs")App.selectWarehouse("","balance");
  else App.render();
  App.toast(fresh?"Склад удалён":"Склад удалён. Не удалось обновить остальные склады");
});
/* ---------- шаблоны документов (реестр всех 8 форм в 3 вариантах) ---------- */
function docsTplTab(){
  const forms=Object.values(App.DOC_FORMS||{});
  const vNames=App.DOC_VARIANT_NAMES||{brand:["Фирменный",""],classic:["Классический",""],minimal:["Минимал",""]};
  return `<section class="card">
    <div class="card-h">
      <div>
        <h2>Шаблоны печатных документов</h2>
        <small class="muted">Выберите документ, чтобы изменить оформление, поля и подписи или распечатать бланк.</small>
      </div>
    </div>
    <div class="doc-settings-grid">
      ${forms.map(f=>{
        const cfg=App.formCfg?App.formCfg(f.id):{template:"brand",copies:1};
        const curV=cfg.template||"brand";
        const curCp=Number(cfg.copies)===2?2:1;
        return `<div class="doc-tpl-card">
          <div class="doc-tpl-top">
            <span class="pill mute">${esc(f.group||"Документ")}</span>
            <span class="pill">${esc((vNames[curV]||vNames.brand)[0])}${curCp===2?" · 2 экз.":" · 1 экз."}</span>
          </div>
          <h3>${esc(f.name)}</h3>
          ${cfg.title&&cfg.title!==f.name?`<p class="muted">${esc(cfg.title)}</p>`:""}
          <div class="doc-tpl-acts">
            <button type="button" class="btn sm pri" data-act="openDocTpl" data-id="${esc(f.id)}">Настроить шаблон</button>
            <button type="button" class="btn sm" data-act="printBlankForm" data-id="${esc(f.id)}">Пустой бланк</button>
          </div>
        </div>`;
      }).join("")}
    </div>
  </section>`;
}
/* ---------- категории ---------- */
function categories(){
  const cnt=id=>S.products.filter(p=>!p.archived&&App.inCat(p,id)).length;
  const row=(c,lvl)=>`<tr class="rowlink" data-act="catForm" data-id="${esc(c.id)}"><td style="padding-left:${10+lvl*22}px">${lvl?"└ ":""}<b>${esc(c.name)}</b></td><td>${c.isDevice?'<span class="pill dark">устройство</span>':""}${c.isUsed?' <span class="pill">б/у</span>':""}</td><td class="n">${cnt(c.id)||'<span class="muted">0</span>'}</td></tr>`;
  const tree=(pid,lvl)=>App.catChildren(pid).map(c=>row(c,lvl)+tree(c.id,lvl+1)).join("");
  return `<section class="card"><div class="card-h"><h2>Категории</h2>${App.can("settings")?'<button class="btn pri sm" data-act="catForm">+ Категория</button>':""}</div>
  <p class="muted">Вложенность любая: Apple → iPhone → iPhone 17 Pro. Флажки «устройство» и «б/у» подкатегории наследуют. Товары удобнее раскладывать в разделе «Товары»: отметьте их галочками и нажмите «Перенести выбранные».</p>
  <div class="tbl-wrap"><table><thead><tr><th>Название</th><th>Тип</th><th class="n">Товаров</th></tr></thead><tbody>
  ${tree("",0)||'<tr><td colspan="3" class="empty">Категорий нет</td></tr>'}
  </tbody></table></div></section>`;
}
ACT.catForm=id=>{
  if(!App.can("settings"))return;
  const c=id?App.cat(id):{parentId:"",isDevice:false};
  App.openModal(App.head(id?"Категория":"Новая категория",id&&App.can("del")?`<button class="btn sm danger" data-act="catDel" data-id="${esc(id)}">Удалить</button>`:"")+`<div class="form">
  ${App.fld("kName","Название",App.inp("kName",c.name))}${App.fld("kParent","Внутри категории",App.sel("kParent",[["","— верхний уровень —"],...App.catOpts(false,id?App.catDesc(id):null)],c.parentId||""))}
  ${id?`<p class="muted full">Товаров: ${S.products.filter(p=>!p.archived&&App.inCat(p,id)).length} (с подкатегориями) · подкатегорий: ${App.catDesc(id).size-1}</p>`:""}
  <div class="fld full">${App.chk("kDev","Устройство (гарантия на устройства)",c.isDevice)}</div>
  <div class="fld full">${App.chk("kUsed","Б/у техника — у каждого экземпляра параметры б/у (АКБ, ремонт, комплект…)",c.isUsed)}</div></div>
  <div class="acts"><button class="btn pri" data-act="catSave" data-id="${esc(id||"")}">Сохранить</button></div>`);
};
ACT.catSave=(id,btn)=>run(btn,async()=>{
  const name=App.val("kName");if(!name)return App.toast("Укажите название");
  const parentId=App.val("kParent");
  if(S.categories.some(c=>c.id!==id&&(c.parentId||"")===parentId&&String(c.name).toLowerCase()===name.toLowerCase()))return App.toast("Такая категория уже есть");
  if(id&&parentId&&App.catDesc(id).has(parentId))return App.toast("Нельзя вложить категорию саму в себя или в свою подкатегорию");
  const data={name,parent_id:parentId||null,is_device:App.checked("kDev"),is_used:App.checked("kUsed")};
  let nid=id;if(id)await App.api.update("categories",id,data);else nid=(await App.api.insert("categories",data)).id;
  await App.reload(["categories"]);App.closeModal();App.toast("Сохранено");
  if(App.ui.view==="stock"&&!id&&nid&&ACT.sfCat)ACT.sfCat(nid);
});
ACT.catDel=(id,el)=>run(null,async()=>{
  if(S.products.some(p=>p.categoryId===id)||App.catChildren(id).length)return App.toast("В категории есть товары или подкатегории. Перенесите их сначала");
  if(App.ui.sf&&App.ui.sf.cat===id)App.ui.sf.cat=App.cat(id).parentId||"";
  if(!App.confirm2(el,"Удалить? Нажмите ещё раз"))return;await App.api.remove("categories",id);App.closeModal();App.toast("Категория удалена");
});

/* ---------- поставщики ---------- */
function suppliers(){
  return `<section class="card"><div class="card-h"><h2>Поставщики</h2>${App.can("stock")?'<button class="btn pri sm" data-act="supForm">+ Поставщик</button>':""}</div>
  <div class="tbl-wrap"><table><thead><tr><th>Название</th><th>Контакт</th><th>Телефон</th><th class="n">Приходов</th><th class="n">На сумму</th></tr></thead><tbody>
  ${S.suppliers.slice().sort((a,b)=>String(a.name).localeCompare(b.name)).map(s=>{const ds=S.docs.filter(d=>d.supplierId===s.id&&d.type==="in"&&d.status==="posted");return `<tr class="rowlink" data-act="supForm" data-id="${esc(s.id)}"><td><b>${esc(s.name)}</b><span class="sub">${esc(s.inn||"")}</span></td><td>${esc(s.contact||"")}</td><td>${esc(s.phone||"")}</td><td class="n">${ds.length}</td><td class="n">${App.can("cost")?money(ds.reduce((a,d)=>a+(d.lines||[]).reduce((b,l)=>b+num(l.qty)*num(l.cost),0),0)):"—"}</td></tr>`}).join("")||'<tr><td colspan="5" class="empty">Поставщиков нет</td></tr>'}
  </tbody></table></div></section>`;
}
ACT.supForm=id=>{
  if(!App.can("stock"))return;
  const s=id?App.byId("suppliers",id):{};
  App.openModal(App.head(id?"Поставщик":"Новый поставщик")+`<div class="form">${App.fld("uName","Название",App.inp("uName",s.name))}${App.fld("uInn","ИНН",App.inp("uInn",s.inn))}
  ${App.fld("uContact","Контактное лицо",App.inp("uContact",s.contact))}${App.fld("uPhone","Телефон",App.inp("uPhone",s.phone,"tel"))}${App.fld("uNote","Условия, заметки",App.area("uNote",s.note),"full")}</div>
  <div class="acts"><button class="btn pri" data-act="supSave" data-id="${esc(id||"")}">Сохранить</button></div>`);
};
ACT.supSave=(id,btn)=>run(btn,async()=>{if(!App.val("uName"))return App.toast("Укажите название");
  const d={name:App.val("uName"),inn:App.val("uInn")||null,contact:App.val("uContact")||null,phone:App.val("uPhone")||null,note:App.val("uNote")||null};
  if(id)await App.api.update("suppliers",id,d);else await App.api.insert("suppliers",d);App.closeModal();App.toast("Сохранено")});

/* ---------- прайс работ ---------- */
function services(){
  return `<section class="card"><div class="card-h"><h2>Прайс работ сервиса</h2><button class="btn sm" data-act="printServices">Печать</button>${App.can("settings")?`<button class="btn sm" data-act="mpOpen">Цены по моделям${S.svcprices.length?" · "+new Set(S.svcprices.map(x=>x.modelId)).size:""}</button><button class="btn pri sm" data-act="svcForm">+ Работа</button>`:""}</div>
  <div class="tbl-wrap"><table><thead><tr><th>Работа</th><th>Группа</th><th class="n">Цена</th></tr></thead><tbody>
  ${S.services.slice().sort((a,b)=>String(a.group||"").localeCompare(b.group||"")||String(a.name).localeCompare(b.name)).map(s=>`<tr class="rowlink" data-act="svcForm" data-id="${esc(s.id)}"><td>${esc(s.name)}</td><td>${esc(s.group||"")}</td><td class="n"><b>${money(s.price)}</b></td></tr>`).join("")||'<tr><td colspan="3" class="empty">Прайс пуст</td></tr>'}
  </tbody></table></div></section>`;
}
ACT.svcForm=id=>{
  if(!App.can("settings"))return;
  const s=id?App.byId("services",id):{};
  App.openModal(App.head(id?"Работа":"Новая работа",id?`<button class="btn sm danger" data-act="svcDel" data-id="${esc(id)}">Удалить</button>`:"")+`<div class="form">${App.fld("vName","Название",App.inp("vName",s.name,"text","Замена дисплея iPhone 11"),"full")}${App.fld("vGroup","Группа",App.inp("vGroup",s.group,"text","iPhone"))}${App.fld("vPrice","Цена, ₽",App.inp("vPrice",s.price,"number"))}</div>
  <div class="acts"><button class="btn pri" data-act="svcSave" data-id="${esc(id||"")}">Сохранить</button></div>`);
};
ACT.svcSave=(id,btn)=>run(btn,async()=>{if(!App.val("vName"))return App.toast("Укажите название");const d={name:App.val("vName"),grp:App.val("vGroup")||null,price:num(App.val("vPrice"))};
  if(id)await App.api.update("services",id,d);else await App.api.insert("services",d);App.closeModal();App.toast("Сохранено")});
ACT.svcDel=(id,el)=>run(null,async()=>{if(!App.confirm2(el))return;await App.api.remove("services",id);App.closeModal()});

/* ---------- сотрудники ---------- */
function staff(){
  const reqs=S.staffreq.filter(r=>!App.byId("staff",r.id));
  const ptOpts=[["","— все / не привязан —"],...App.points().map(p=>[p.id,p.name])];
  const roles=Object.entries(App.ROLES).filter(([k])=>k!=="owner");
  const au=App.ui.authUsers||{};
  if(!App.ui.authUsers&&!App.ui.authLoading&&App.can("staff")){App.ui.authLoading=true;App.api.invoke("staff-admin",{action:"list"}).then(r=>{App.ui.authUsers=Object.fromEntries((r.users||[]).map(u=>[u.id,u]));App.ui.authLoading=false;App.render()}).catch(()=>{App.ui.authUsers={};App.ui.authLoading=false})}
  const stat=s=>{const u=au[s.id]||{};return s.active===false||u.banned?'<span class="pill bad">заблокирован</span>':u.invited?'<span class="pill warn">приглашён</span>':s.mustChange?'<span class="pill warn">временный пароль</span>':'<span class="pill ok">активен</span>'};
  const seen=s=>{const u=au[s.id]||{},t=u.last_sign_in_at||s.lastSeen;return t?App.dtt(t):'<span class="muted">не входил</span>'};
  return `<section class="card"><div class="card-h"><h2>Сотрудники и доступ</h2>${App.can("staff")?'<button class="btn pri sm" data-act="staffNew">+ Сотрудник</button>':""}</div>
  <p class="muted">Пригласите сотрудника по email или создайте вход с временным паролем — при первом входе он задаст свой. Нажмите на сотрудника, чтобы настроить разделы, операции, роль и точку, прислать ссылку для входа, сбросить пароль или заблокировать.</p>
  ${reqs.length?`<h3 class="sub-h">Заявки на доступ</h3><div class="list-mini">${reqs.map(r=>`<div class="lrow"><span><b>${esc(r.fullName||r.email)}</b><small>${esc(r.email)} · ${App.dtt(r.at)}</small></span><span class="row-f">${App.sel("rq_"+r.id,roles,"seller")}${App.sel("rqp_"+r.id,ptOpts,"")}<button class="btn sm pri" data-act="staffAdd" data-id="${esc(r.id)}">Принять</button><button class="btn sm ghost danger" data-act="staffReject" data-id="${esc(r.id)}">Отклонить</button></span></div>`).join("")}</div>`:""}
  <div class="list-mini stafflist">${S.staff.slice().sort((a,b)=>(a.role==="owner"?-1:b.role==="owner"?1:String(a.fullName).localeCompare(b.fullName))).map(s=>`<button type="button" class="lrow" data-act="staffOpen" data-id="${esc(s.id)}">
    <span><b>${esc(s.fullName)}</b><small>${esc(s.email||(au[s.id]||{}).email||"")}${s.phone?" · "+esc(s.phone):""}</small></span>
    <span class="row-f"><span class="pill ${s.role==="owner"?"dark":""}">${esc(App.ROLES[s.role])}</span><span class="muted small">${s.pointId?esc(App.pointName(s.pointId)):"все точки"}</span>${s.role!=="owner"&&s.denied?.length?'<span class="pill">Свои права</span>':""}${stat(s)}<span class="muted small">вход: ${seen(s)}</span></span></button>`).join("")}</div>
  <h3 class="sub-h">Что может каждая роль</h3>
  <p class="muted">Доступ по роли. Назначить роль можно в карточке сотрудника. Для отдельных операций может потребоваться подтверждение.</p>
  <div class="tbl-wrap permissions" tabindex="0" role="region" aria-label="Доступ по ролям">
    <table class="nostack"><thead><tr><th>Действие</th>${Object.values(App.ROLES).map(label=>`<th scope="col">${esc(label)}</th>`).join("")}</tr></thead>
    <tbody>${Object.entries({sale:"Продажи",ret:"Возвраты",shift:"Смена",repair:"Приём ремонта",repairWork:"Работы по ремонту",receive:"Приёмка",stock:"Склад",price:"Изменение цен",cost:"Закупочные цены",clients:"Клиенты",reports:"Отчёты",finance:"Финансы",allPoints:"Все точки",settings:"Настройки",staff:"Сотрудники"}).map(([action,label])=>
      `<tr><th scope="row">${label}</th>${Object.keys(App.ROLES).map(role=>App.roleAllows(role,action)
        ? `<td class="ok" aria-label="Да">${App.ico("check","sm")}</td>`
        : `<td class="muted" aria-label="Нет">${App.ico("minus","sm")}</td>`).join("")}</tr>`).join("")}
    </tbody></table>
  </div></section>`;
}
const REDIR=()=>location.origin+location.pathname;
const genPass=()=>{const a="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";let p="";const r=new Uint32Array(10);crypto.getRandomValues(r);r.forEach(x=>p+=a[x%a.length]);return p.slice(0,4)+"-"+p.slice(4)};
const sa=async(body)=>{const r=await App.api.invoke("staff-admin",{redirect:REDIR(),...body});App.ui.authUsers=null;await App.reload(["staff","staffreq","log"]);return r};
ACT.staffNew=()=>{
  if(!App.can("staff"))return;
  const roles=Object.entries(App.ROLES).filter(([k])=>k!=="owner"),pts=[["","— все / не привязан —"],...App.points().map(p=>[p.id,p.name])];
  App.openModal(App.head("Новый сотрудник")+`<div class="form">
    ${App.fld("snName","Имя и фамилия",App.inp("snName",""))}${App.fld("snEmail","Email для входа",App.inp("snEmail","","email"))}
    ${App.fld("snRole","Роль",App.sel("snRole",roles,"seller"))}${App.fld("snPoint","Точка",App.sel("snPoint",pts,(App.point()||{}).id||""))}
    ${App.fld("snPhone","Телефон",App.inp("snPhone","","tel","+7"))}
    ${App.fld("snHow","Как выдать доступ",App.sel("snHow",[["invite","Приглашение на email"],["create","Временный пароль сейчас"]],"invite"),"full")}
    <div class="fld full" id="snPassBox" hidden><label for="snPass">Временный пароль</label><div class="row-f">${App.inp("snPass",genPass(),"text","",'autocomplete="off"')}<button class="btn sm" type="button" data-act="snGen">Другой</button></div><small class="muted">Передайте его сотруднику лично. При первом входе CRM попросит сменить.</small></div>
  </div>${accessPanel("seller",[])}<div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="staffCreate">Добавить</button></div>`);
  const how=document.getElementById("snHow");how.onchange=()=>{document.getElementById("snPassBox").hidden=how.value!=="create"};
};
ACT.snGen=()=>{const i=document.getElementById("snPass");if(i)i.value=genPass()};
ACT.staffCreate=(_,btn)=>run(btn,async()=>{
  const how=App.val("snHow"),email=App.val("snEmail"),pass=App.val("snPass");
  if(!App.can("staff")||!$("#staffAccess"))return App.toast("Нет доступа");
  await sa({action:how,email,denied_access:currentLimits(),full_name:App.val("snName"),role:App.val("snRole"),point_id:App.val("snPoint")||null,phone:App.val("snPhone"),password:how==="create"?pass:undefined});
  if(how==="create")App.openModal(App.head("Сотрудник добавлен")+`<p>Передайте сотруднику данные для входа:</p><div class="kvcopy"><span>Адрес CRM</span><code>${esc(REDIR())}</code><button class="btn sm" data-act="copyTxt" data-id="${esc(REDIR())}">Копировать</button></div><div class="kvcopy"><span>Email</span><code>${esc(email)}</code></div><div class="kvcopy"><span>Временный пароль</span><code>${esc(pass)}</code><button class="btn sm" data-act="copyTxt" data-id="${esc(pass)}">Копировать</button></div><p class="muted small">При первом входе CRM попросит придумать свой пароль.</p><div class="acts"><button class="btn pri" data-act="close">Готово</button></div>`);
  else{App.closeModal();App.toast("Приглашение отправлено на "+email)}
});
const employeeOperations=[
  ["sale","Продажи и доступ к кассе"],["ret","Возвраты"],["shift","Смена и движение наличных"],["cashout","Изъятие наличных"],
  ["preorderCreate","Создание предзаказов","sale"],["clientWrite","Создание и правка контактов клиентов","clients"],
  ["repairCreate","Приём ремонта","repair"],["repairIssue","Выдача ремонта","repair"],["repairCancel","Отмена ремонта","repair"],
  ["price","Переоценка товаров и экземпляров"],["receive","Приёмка товара"],["transfer","Проведение перемещений","docPost"],["writeoff","Проведение списаний","docPost"],["docPost","Проведение документов, включая приёмку"],["docCancel","Отмена проведения"],
  ["financeWrite","Финансовые операции","finance"],["settings","Настройки магазина"]
];
function accessFields(role,denied){
  const check=(key,label)=>`<label><input type="checkbox" data-permission="${esc(key)}" ${denied.has(key)?"":"checked"}><span>${esc(label)}</span></label>`;
  const views=App.NAV.filter(([key,,,need])=>key!=="help"&&(key!=="showcase"||App.singleShop())&&(!need||App.roleAllows(role,need)));
  const operations=employeeOperations.filter(([key,,need])=>App.roleAllows(role,need||key));
  return `<p class="muted small">Галочка разрешает действие в пределах роли и точки. Для расширения доступа смените роль.</p>
    <h3>Разрешённые операции</h3><div class="employee-options">${operations.map(([key,label])=>check(key,label)).join("")}</div>
    <h3>Видимые разделы</h3><p class="muted small">Скрытие закрывает экран и ссылку на него. Связанные данные остаются доступны в других разделах по роли. Без права продаж недоступны и разделы продаж.</p>
    <div class="employee-options">${views.map(([key,label])=>check("view:"+key,label)).join("")}</div>
    <button class="btn sm" type="button" data-act="resetStaffAccess">Вернуть права роли</button>`;
}
function accessPanel(role,limits,expanded=false){
  return `<details id="staffAccess" ${expanded?"open":""}><summary>Разделы и права сотрудника</summary><div class="employee-fields" data-limits="${esc(JSON.stringify(limits))}">${accessFields(role,new Set(limits))}</div></details>`;
}
function currentLimits(){
  const box=$("#staffAccess .employee-fields");
  const limits=new Set(JSON.parse(box.dataset.limits));
  for(const el of box.querySelectorAll("[data-permission]")){
    const key=el.dataset.permission;
    if(el.checked)limits.delete(key);
    else limits.add(key);
  }
  return [...limits].sort();
}
function refreshPermissions(reset){
  const box=$("#staffAccess .employee-fields");
  if(!box)return;
  const limits=reset?[]:currentLimits();
  box.dataset.limits=JSON.stringify(limits);
  box.innerHTML=accessFields(App.val($("#snRole")?"snRole":"soRole"),new Set(limits));
}
document.addEventListener("change",e=>{if(e.target.id==="soRole"||e.target.id==="snRole")refreshPermissions(false)});
ACT.resetStaffAccess=()=>refreshPermissions(true);
ACT.staffOpen=id=>{
  if(!App.can("staff"))return App.toast("Только владелец может управлять сотрудниками");
  curStaff=id;App.ui.staffOut=null;
  const draw=()=>{
    const expanded=$("#staffAccess")?.open;
    const s=App.byId("staff",id);if(!s)return App.closeModal();
    const limits=$("#staffAccess")?currentLimits():s.denied||[];
    const own=App.can("staff"),me=id===App.me.id,isOwner=s.role==="owner",u=(App.ui.authUsers||{})[id]||{},blocked=s.active===false||u.banned;
    const roles=Object.entries(App.ROLES).filter(([k])=>k!=="owner"),pts=[["","— все / не привязан —"],...App.points().map(p=>[p.id,p.name])];
    App.redrawModal(App.head(esc(s.fullName),`<span class="pill ${isOwner?"dark":""}">${esc(App.ROLES[s.role])}</span>${blocked?' <span class="pill bad">заблокирован</span>':""}`)+`
      <div class="tiles"><div class="tile"><span>Email</span><b class="mid">${esc(s.email||u.email||"—")}</b><small>${u.confirmed===false?"не подтверждён":u.invited?"приглашение не принято":""}</small></div>
        <div class="tile"><span>Последний вход</span><b class="mid">${u.last_sign_in_at||s.lastSeen?App.dtt(u.last_sign_in_at||s.lastSeen):"не входил"}</b></div>
        <div class="tile"><span>Продаж</span><b>${S.sales.filter(x=>x.by===id).length}</b></div></div>
      ${isOwner?`<p class="muted">Владелец видит и меняет всё. Сменить роль или заблокировать владельца нельзя — можно только передать права другому сотруднику.</p>`
      :own?`<div class="form">${App.fld("soRole","Роль",App.sel("soRole",roles,s.role))}${App.fld("soPoint","Точка",App.sel("soPoint",pts,s.pointId||""))}</div>
        ${accessPanel($("#soRole")?.value||s.role,limits,expanded)}
        <div class="acts"><button class="btn pri" data-act="staffSave" data-id="${esc(id)}">Сохранить доступ</button></div>`:""}
      ${own&&!me?`<h3 class="sub-h">Доступ</h3>
      <div class="acts" style="justify-content:flex-start;flex-wrap:wrap">
        <button class="btn" data-act="staffResetMail" data-id="${esc(id)}">Отправить ссылку смены пароля на email</button>
        <button class="btn" data-act="staffResetLink" data-id="${esc(id)}">Ссылка для входа (в мессенджер)</button>
        ${isOwner?"":`<button class="btn" data-act="staffTmpPass" data-id="${esc(id)}">Задать временный пароль</button>`}
        <button class="btn" data-act="staffEmail" data-id="${esc(id)}">Сменить email</button>
      </div>
      <div id="staffOut">${App.ui.staffOut&&App.ui.staffOut.id===id?App.ui.staffOut.html:""}</div>
      ${isOwner?"":`<h3 class="sub-h">Опасные действия</h3><div class="acts" style="justify-content:flex-start;flex-wrap:wrap">
        ${blocked?`<button class="btn" data-act="staffUnblock" data-id="${esc(id)}">Разблокировать</button>`:`<button class="btn danger" data-act="staffBlock" data-id="${esc(id)}">Заблокировать доступ</button>`}
        ${blocked?"":`<button class="btn ghost" data-act="staffOwner" data-id="${esc(id)}">Передать права владельца</button>`}</div>
        <p class="muted small">Блокировка сразу закрывает вход и все сеансы сотрудника; его продажи и действия в журнале сохраняются.</p>`}`:me?`<p class="muted">Свои данные, пароль и email меняйте в профиле.</p><div class="acts"><button class="btn" data-act="profile">Мой профиль</button></div>`:""}`);
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};
let curStaff=null;
const out=html=>{App.ui.staffOut={id:curStaff,html};const o=document.getElementById("staffOut");if(o)o.innerHTML=html};
ACT.staffSave=(id,btn)=>run(btn,async()=>{
  const role=App.val("soRole"),pt=App.val("soPoint")||null;
  if(["seller","master","storekeeper"].includes(role)&&!pt)return App.toast("Для этой роли выберите точку");
  const s=App.byId("staff",id);
  if(!App.can("staff")||!s||s.role==="owner"||id===App.me.id||!$("#staffAccess"))return App.toast("Нет доступа");
  const denied=currentLimits();
  const result=await App.api.update("staff",id,{role,point_id:pt,denied_access:denied});
  if(!result||result.id!==id)throw Error("Не удалось подтвердить изменение доступа");
  Object.assign(s,{role,pointId:pt,denied});
  App.closeModal();App.render();
  await App.api.audit("Изменён сотрудник",s.fullName,App.ROLES[role]+" · "+(pt?App.pointName(pt):"все точки")+" · "+(denied.join(", ")||"права роли"));
  App.toast("Доступ сохранён");
});
ACT.staffResetMail=(id,btn)=>run(btn,async()=>{const r=await sa({action:"reset_email",id});out(`<div class="banner ok">Ссылка для смены пароля отправлена на ${esc(r.email)}.</div>`)});
ACT.staffResetLink=(id,btn)=>run(btn,async()=>{const r=await sa({action:"reset_link",id});
  out(`<div class="banner info">Одноразовая ссылка для входа — перешлите сотруднику лично (WhatsApp, Telegram). По ней он войдёт и задаст новый пароль. Ссылка действует ограниченное время.</div><div class="kvcopy"><span>Ссылка</span><code>${esc(r.link)}</code><button class="btn sm" data-act="copyTxt" data-id="${esc(r.link)}">Копировать</button></div>`)});
ACT.staffTmpPass=(id)=>{const p=genPass();out(`<div class="form">${App.fld("tpPass","Временный пароль",App.inp("tpPass",p,"text","",'autocomplete="off"'),"full")}</div><div class="acts"><button class="btn pri" data-act="staffTmpOk" data-id="${esc(id)}">Установить</button></div><p class="muted small">Текущий пароль сотрудника перестанет работать. При входе CRM попросит придумать свой.</p>`)};
ACT.staffTmpOk=(id,btn)=>run(btn,async()=>{const p=App.val("tpPass");await sa({action:"set_password",id,password:p});out(`<div class="banner ok">Пароль установлен. Передайте сотруднику лично:</div><div class="kvcopy"><span>Временный пароль</span><code>${esc(p)}</code><button class="btn sm" data-act="copyTxt" data-id="${esc(p)}">Копировать</button></div>`)});
ACT.staffEmail=(id)=>{const s=App.byId("staff",id);out(`<div class="form">${App.fld("seEmail","Новый email",App.inp("seEmail",s.email||"","email"),"full")}</div><div class="acts"><button class="btn pri" data-act="staffEmailOk" data-id="${esc(id)}">Сменить</button></div>`)};
ACT.staffEmailOk=(id,btn)=>run(btn,async()=>{await sa({action:"change_email",id,email:App.val("seEmail")});out('<div class="banner ok">Email изменён — входить теперь по новому адресу.</div>')});
ACT.staffBlock=(id,btn)=>{if(!App.confirm2(btn,"Нажмите ещё раз — сотрудник сразу потеряет доступ"))return;run(btn,async()=>{await sa({action:"block",id});App.toast("Доступ заблокирован")})};
ACT.staffUnblock=(id,btn)=>run(btn,async()=>{await sa({action:"unblock",id});App.toast("Доступ восстановлен")});
ACT.staffOwner=(id,btn)=>{if(!App.confirm2(btn,"Нажмите ещё раз: сотрудник станет владельцем, а вы — управляющим"))return;
  run(btn,async()=>{await App.api.rpc("transfer_owner",{p_to:id},["staff","audit_log"]);App.toast("Права владельца переданы");setTimeout(()=>location.reload(),900)})};
ACT.staffAdd=(id,btn)=>run(btn,async()=>{
  const r=App.byId("staffreq",id),role=App.val("rq_"+id),pt=App.val("rqp_"+id)||null;
  if(["seller","master","storekeeper"].includes(role)&&!pt)return App.toast("Для этой роли выберите точку");
  await App.api.insert("staff",{id,full_name:r.fullName||r.email,role,point_id:pt,email:r.email||null});
  await App.api.remove("staff_requests",id);
  await App.api.audit("Принят сотрудник",r.fullName||r.email,App.ROLES[role]);App.toast("Сотрудник добавлен");
});
ACT.staffReject=(id,el)=>run(null,async()=>{if(!App.confirm2(el,"Отклонить заявку?"))return;await App.api.remove("staff_requests",id);App.toast("Заявка отклонена")});

/* ---------- журнал ---------- */
App.ui.logQ="";
function log(){
  if(!App.can('log'))return '';
  const q=App.ui.logQ.toLowerCase();
  const list=App.sortDesc(S.log,"at").filter(l=>!q||[l.action,l.ref,l.details,App.nameOf(l.by)].join(" ").toLowerCase().includes(q)).slice(0,300);
  return `<section class="card"><div class="card-h"><h2>Журнал действий</h2><input id="logQ" type="search" placeholder="Поиск" value="${esc(App.ui.logQ)}" data-filter="logQ" aria-label="Поиск в журнале"></div>
  <div class="chips"><button type="button" class="btn" data-act="cashierHistory">Действия кассира</button></div>
  <div class="tbl-wrap"><table><thead><tr><th>Когда</th><th>Кто</th><th>Действие</th><th>Объект</th><th>Подробности</th></tr></thead><tbody>
  ${list.map(l=>`<tr><td>${App.dtt(l.at)}</td><td>${esc(App.nameOf(l.by))}</td><td>${esc(l.action)}</td><td>${l.entity==="product"&&App.byId("products",l.entityId)?`<button class="linkbtn" data-act="openProduct" data-id="${esc(l.entityId)}">${esc(l.ref)}</button>`:esc(l.ref)}</td><td>${esc(l.details)}</td></tr>`).join("")||'<tr><td colspan="5" class="empty">Записей нет</td></tr>'}
  </tbody></table></div><p class="muted">До 300 совпадений среди последних 500 событий.</p></section>`;
}
const cashierActions=['изменена цена','скидка на позицию','скидка на чек','удалена позиция','очищен неоплаченный чек',
  'чек отложен','возвращён в кассу отложенный чек','удалён отложенный чек'];
function historyRow(row){
  const action=row.event_name.replace(/^Касса: /,'');
  return `<li><div><b>${esc(action.charAt(0).toUpperCase()+action.slice(1))}</b><time>${App.dtt(row.at_time)}</time></div>
    <div class="muted">${esc([row.employee||'Сотрудник',row.location_ref].filter(Boolean).join(' · '))}</div>
    <div>${esc(row.description||'')}</div></li>`;
}
ACT.cashierHistory=id=>App.cashierHistory(id);
App.cashierHistory=(id,staffId='')=>{
  if(!App.can('log'))return;
  const sh=id&&App.byId('shifts',id),user=App.me.id;
  if(id&&!sh)return App.toast('Смена не найдена');
  const day=d=>new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,10),today=new Date();
  const staff=S.staff.map(s=>[s.id,s.fullName]).sort((a,b)=>a[1].localeCompare(b[1],'ru'));
  if(staffId&&!staff.some(([key])=>key===staffId))staff.push([staffId,App.nameOf(staffId)]);
  App.openModal(App.head('Действия кассира')+`
    <div class="cash-history">
      ${sh?`<b>Смена ${esc(sh.num)} · ${esc(App.pointName(sh.pointId))}</b>`:''}
      <p class="muted">Изменения неоплаченных чеков, записанные онлайн.</p>
      <form id="cashFilters">
        ${sh?'':App.fld('chFrom','С',App.inp('chFrom',day(App.shiftCalendarDays(today,-6)),'date','','required'))+
          App.fld('chTo','По',App.inp('chTo',day(today),'date','','required'))}
        ${App.fld('chStaff','Сотрудник',App.sel('chStaff',[['','Все сотрудники'],...staff],staffId))}
        ${App.fld('chAction','Действие',App.sel('chAction',[['','Все действия'],...cashierActions.map(a=>['Касса: '+a,a.charAt(0).toUpperCase()+a.slice(1)])]))}
        <div class="ch-search">${App.inp('chQuery',sh?'':App.ui.logQ,'search','Товар, сумма или точка','aria-label="Поиск по действиям"')}<button class="btn pri" type="submit">Найти</button></div>
      </form>
      <ul id="chList"></ul><div id="chStatus" role="status" class="muted"></div>
      <button class="btn" id="chMore" type="button" hidden>Показать ещё</button>
    </div>${sh?`<div class="acts"><button class="btn" data-act="openShift" data-id="${esc(id)}">К отчёту смены</button></div>`:''}`,
    {refresh:()=>{if(App.me.id!==user||!App.can('log'))App.closeModal()}});
  const form=$('#cashFilters'),list=$('#chList'),status=$('#chStatus'),more=$('#chMore');
  let revision=0,cursor=null;
  function reset(){
    revision++;cursor=null;more.hidden=true;list.replaceChildren();
    status.textContent='Нажмите «Найти», чтобы применить фильтры.';
  }
  async function load(){
    if(!form.isConnected||user!==App.me.id||!App.can('log'))return;
    const seq=++revision;
    const [from,until]=sh?[null,null]:App.customPeriod(App.val('chFrom'),App.val('chTo'));
    if(!sh&&!(from<until)){status.textContent='Проверьте даты: начало периода должно быть не позже окончания.';return}
    more.hidden=true;status.textContent='Загружаем действия…';
    const current=()=>seq===revision&&form.isConnected&&user===App.me.id&&App.can('log');
    try{
      const rows=await App.api.rpc('cashier_history',{
        p_shift:id||null,p_from:from?.toISOString()||null,p_until:until?.toISOString()||null,
        p_staff:App.val('chStaff')||null,p_action:App.val('chAction')||null,p_query:App.val('chQuery').trim(),
        p_before_at:cursor?.at_time||null,p_before_id:cursor?.event_id||null
      });
      if(!current())return;
      const page=rows.slice(0,50);
      list.insertAdjacentHTML('beforeend',page.map(historyRow).join(''));
      cursor=page[page.length-1];
      status.textContent=list.children.length?`Показано: ${list.children.length}`:'Действий не найдено. Попробуйте изменить фильтры.';
      more.hidden=rows.length<=50;more.textContent='Показать ещё';
    }catch(e){
      if(!current())return;
      status.textContent='Не удалось загрузить действия. Проверьте соединение.';
      more.textContent='Повторить';more.hidden=false;
    }
  }
  form.oninput=reset;
  form.onsubmit=e=>{e.preventDefault();reset();load()};
  more.onclick=()=>load();
  load();
};

/* ---------- данные ---------- */
function data(){
  return `<section class="card"><div class="card-h"><h2>Данные</h2><span class="pill">база Supabase</span></div>
  <div class="tiles">${[["points","Точки"],["customers","Клиенты"],["products","Товары"],["sales","Продажи"],["docs","Документы"],["shifts","Смены"],["staff","Сотрудники"]].map(([c,l])=>`<div class="tile"><span>${l}</span><b>${S[c].length}</b></div>`).join("")}</div>
  ${App.can("io")?'<div class="acts" style="justify-content:flex-start;margin-top:14px"><button class="btn" data-act="exportDlg">Экспорт</button><button class="btn" data-act="msDlg">Перенос из МоегоСклада</button><button class="btn" data-act="importDlg">Импорт товаров</button><button class="btn" data-act="importDlg" data-id="customers">Импорт клиентов</button><button class="btn" data-act="reloadAll">Перечитать всё из базы</button></div>':""}</section>`;
}
ACT.reloadAll=async()=>{await App.reload(App.COLS);App.toast("Данные обновлены")};
})();
