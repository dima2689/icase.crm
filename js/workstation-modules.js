"use strict";
(function(){
  const W=App.station,{esc,ACT}=App,{button,field,money}=W;
  const trackLabels={SERIALIZED:"Серийные",BATCH_FIFO:"Количественные",CONSUMABLE_SHEET:"Расходники",SERVICE:"Услуги"};
  const docLabels={RECEIVE:"Приёмка",SALE:"Продажа",TRANSFER:"Перемещение",RETURN:"Возврат",WRITE_OFF:"Списание",ISSUE_PART:"Запчасти"};
  const payNames={CASH:"Наличные",ACQUIRING:"Терминал",SBP:"СБП",TRANSFER:"Перевод",BONUS:"Бонусы",CREDIT:"В долг"};
  const storeRole=(...roles)=>W.context.roles.some(role=>roles.includes(role));
  const manageStock=()=>storeRole("OWNER","MANAGER","STOREKEEPER");
  const footer=label=>`<p data-error role="alert"></p><button class="btn pri" type="submit">${esc(label)}</button>`;
  function dateDisplay(date){return new Date(date).toLocaleString("ru-RU",{timeZone:W.context.zone,dateStyle:"short",timeStyle:"short"})}
  const tables=(headers,rows)=>`<table class="wf-table"><thead><tr>${headers.map(v=>`<th>${esc(v)}</th>`).join("")}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((v,i)=>`<td data-label="${esc(headers[i])}">${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  function filteredInput(id,value,callback){
    const input=document.getElementById(id);if(!input)return;
    let timer;input.addEventListener("input",()=>{clearTimeout(timer);timer=setTimeout(()=>callback(input.value),160)});
  }
  const tabs=(pairs,current,act)=>`<nav class="wf-tabs" aria-label="Отображение">${pairs.map(([k,l])=>`<button class="btn" data-act="${act}" data-id="${esc(k)}" aria-pressed="${current===k}">${esc(l)}</button>`).join("")}</nav>`;
  // Stock catalogue and its expandable serial rows use the same store-scoped reader as checkout.
  let stockMode="goods",stockQ="",stockPage=0,folder="",expand="",unitsPage=0;
  let filters={category:"",tracking:"",used:false,min:"",max:""};
  const stockList=()=>W.data("catalog",{q:stockQ,offset:stockPage,...filters});
  ACT.wfStockMode=m=>{stockMode=m;App.schedule()};
  ACT.wfFolder=f=>{folder=f;App.schedule()};
  ACT.wfFolderProducts=()=>{filters.category=folder;stockMode="goods";stockPage=0;App.schedule()};
  ACT.wfStockPage=v=>{stockPage=Number(v);expand="";App.schedule()};
  ACT.wfUnitsPage=v=>{unitsPage=Number(v);App.schedule()};
  ACT.wfExpand=v=>{expand=expand===v?"":v;unitsPage=0;App.schedule()};
  ACT.wfStockFilters=()=>{
    W.drawer("Фильтры каталога",`<form id="wfFilters">${field("Категория",`<select name="category">${W.options([["","Все категории"],...W.context.categories.map(c=>[c,c])],filters.category)}</select>`)}
      ${field("Тип учёта",`<select name="tracking">${W.options([["","Все товары"],...Object.entries(trackLabels)],filters.tracking)}</select>`)}
      <div class="wf-pair">${field("Цена от, ₽",`<input type="number" name="min" min="0" value="${esc(filters.min)}">`)}${field("Цена до, ₽",`<input type="number" name="max" min="0" value="${esc(filters.max)}">`)}</div>
      <label class="wf-check"><input type="checkbox" name="used" ${filters.used?"checked":""}>Только б/у на витрине</label>
      ${button("Сбросить","wfFilterReset")}${footer("Применить")}</form>`);
    W.form(document.querySelector("#wfFilters"),data=>{
      const lo=data.get("min"),hi=data.get("max");if(lo&&hi&&Number(lo)>Number(hi))throw Error("Начальная цена выше конечной");
      filters={category:data.get("category"),tracking:data.get("tracking"),used:data.has("used"),min:lo,max:hi};stockPage=0;stockMode="goods";App.closeModal();App.schedule();
    });
  };
  ACT.wfFilterReset=()=>{const f=document.querySelector("#wfFilters");for(const el of f.elements){if(el.type==="checkbox")el.checked=false;else if(el.name)el.value=""}};
  ACT.wfStockReset=()=>{stockQ="";folder="";filters={category:"",tracking:"",used:false,min:"",max:""};stockPage=0;App.schedule()};
  function serialRows(id){
    const page=W.data("units",{id,offset:unitsPage});return W.content(page,rows=>rows.length?`<div class="wf-serials">${rows.slice(0,50).map(u=>`<button type="button" data-act="wfUnitDetail" data-id="${u.id}"><span>${esc(u.code)}</span><small>${u.batteryHealth==null?"":"АКБ "+u.batteryHealth+"%"}</small>${W.badge(u.state)}</button>`).join("")}${W.paging(rows,unitsPage,"wfUnitsPage")}</div>`:W.empty("Экземпляров на точке нет"));
  }
  const printLabels=list=>{
    const template=App.tagTemplate("unit58");
    const labels=[];for(const v of list){let n=Math.ceil(v.quantity||1);
      while(n>0){const copies=Math.min(n,200);labels.push({p:{name:v.name,sku:v.sku||"",barcode:v.code||v.barcode||"",price:v.retailPrice,serial:v.code||""},copies});n-=copies}}
    if(!labels.length)return App.toast("В документе нет товаров для печати");
    App.printHtml(App.tagsHtml(labels,template),{printLabel:"Выбрать принтер и печатать"});
  };
  ACT.wfUnitDetail=id=>{
    const unit=W.data("units",{id:expand,offset:unitsPage}).value?.find(x=>x.id===id);const item=stockList().value?.find(x=>x.id===expand);if(!unit||!item)return;
    W.drawer(item.name,`<dl class="wf-dl"><dt>IMEI / серийный номер</dt><dd>${esc(unit.code)}</dd><dt>Состояние</dt><dd>${W.badge(unit.state)}</dd><dt>АКБ</dt><dd>${unit.batteryHealth==null?"—":unit.batteryHealth+"%"}</dd></dl>`+button("Термоэтикетка 58×40","wfPrintUnit",id));
  };
  ACT.wfPrintUnit=id=>{const u=W.data("units",{id:expand,offset:unitsPage}).value?.find(v=>v.id===id);const v=stockList().value?.find(x=>x.id===expand);if(u&&v)printLabels([{...v,code:u.code}])};
  ACT.wfProduct=id=>{const v=stockList().value?.find(x=>x.id===id);if(!v)return;W.drawer(v.name,`<dl class="wf-dl"><dt>Категория</dt><dd>${esc(v.category||"Без категории")}</dd><dt>Артикул</dt><dd>${esc(v.sku||"—")}</dd><dt>Штрихкод</dt><dd>${esc(v.barcode||"—")}</dd><dt>Цена</dt><dd>${money(v.retailPrice)}</dd></dl>`+button("Термоэтикетка 58×40","wfPrintProduct",id))};
  ACT.wfPrintProduct=id=>{const v=stockList().value?.find(x=>x.id===id);if(v)printLabels([v])};
  function folders(){
    const prefix=folder?folder+"/":"";
    const children=[...new Set(W.context.categories.filter(c=>c.startsWith(prefix)).map(c=>c.slice(prefix.length).split("/")[0]).filter(Boolean))];
    return '<div class="wf-panel">'+(folder?`<div class="wf-title">${button("Назад","wfFolder",folder.split("/").slice(0,-1).join("/"))}<h2>${esc(folder)}</h2></div>`:"")+
      children.map(c=>button(c,"wfFolder",prefix+c)).join("")+(folder?button("Товары категории","wfFolderProducts","","pri"):"")+
      (!children.length&&!folder?W.empty("Категории пока не заданы","wfStockMode","Открыть товары"):"")+"</div>";
  }
  W.wrap("stock",{render(){
    const toolbar=`<div class="wf-toolbar"><input id="wfStockQ" type="search" placeholder="Название, артикул, штрихкод" aria-label="Поиск по каталогу" value="${esc(stockQ)}">${tabs([["goods","Товары"],["folders","Категории"]],stockMode,"wfStockMode")}<button class="btn wf-icon" data-act="wfStockFilters" aria-label="Фильтры каталога">${App.ico("filter")||"≡"}</button></div>`;
    return `<div class="wf-screen">${toolbar}${stockMode==="folders"?folders():W.content(stockList(),rows=>rows.length?`<div class="wf-stock-list"><div class="wf-stock-head"><span>Товар</span><span>Остаток</span><span>Цена</span></div>${rows.slice(0,50).map(v=>`<div class="wf-stock-row"><button data-act="${v.tracking==="SERIALIZED"?"wfExpand":"wfProduct"}" data-id="${v.id}" ${v.tracking==="SERIALIZED"?'aria-expanded="'+(expand===v.id)+'"':""}><span><b>${v.tracking==="SERIALIZED"?(expand===v.id?"▾ ":"▸ "):""}${esc(v.name)}</b><small>${esc([v.category,v.sku,v.barcode].filter(Boolean).join(" · "))}</small></span><span class="wf-count" data-empty="${v.available===0}">${v.available===null?"Услуга":W.fmt(v.available)+" шт."}</span><strong>${money(v.retailPrice)}</strong></button>${expand===v.id?serialRows(v.id):""}</div>`).join("")}</div>${W.paging(rows,stockPage,"wfStockPage")}`:W.empty("Товары не найдены","wfStockReset","Сбросить фильтры"))}</div>`;
  },actions:()=>manageStock()?button("+ Приёмка","wfReceive"):"",after(){filteredInput("wfStockQ",stockQ,v=>{stockQ=v;stockPage=0;stockMode="goods";App.schedule()})}});
  let repairQ="",repairStatus="",repairPage=0;
  const repairList=()=>W.data("repairs",{q:repairQ,state:repairStatus,offset:repairPage});
  ACT.wfRepairState=k=>{repairStatus=k;repairPage=0;App.schedule()};
  ACT.wfRepairPage=k=>{repairPage=Number(k);App.schedule()};
  ACT.wfRepairDetail=async id=>{
    const [r]=await W.read("repairs",{id});if(!r)return;
    const canEdit=storeRole("MASTER","OWNER","MANAGER")&&W.writable();
    W.drawer("Ремонт "+r.number,`<h3>${esc(r.device)}</h3><p>${esc(r.problem)}</p><dl class="wf-dl"><dt>Клиент</dt><dd>${esc(r.customer)}</dd><dt>IMEI / S/N</dt><dd>${esc(r.deviceCode||"—")}</dd><dt>Статус</dt><dd>${W.badge(r.status)}</dd></dl>
    ${canEdit&&r.transitions?.length?`<form id="wfRepairChange">${field("Новый статус",`<select name="state" required>${W.options([["","Выберите статус"],...r.transitions.map(s=>[s,W.stateLabel[s]])],"")}</select>`)}
    ${field("Сумма сметы, ₽",`<input name="estimate" type="number" min="0" step=".01" value="${r.price}">`)}${field("Комментарий",'<input name="reason">')}${footer("Сохранить статус")}</form>`:""}`);
    const form=document.querySelector("#wfRepairChange");if(form)W.form(form,async data=>{await W.command("repair",{repairId:id,state:data.get("state"),estimateRub:Number(data.get("estimate")),reason:data.get("reason")});App.closeModal();W.refresh()});
  };
  ACT.wfIntake=()=>{
    W.drawer("Принять устройство",'<form id="wfIntake">'+field("Телефон клиента",'<input type="tel" required name="phone">')+field("Имя клиента",'<input name="client" placeholder="Для нового клиента">')+
      field("IMEI или серийный номер",'<input name="code"><output></output>')+field("Устройство",'<input name="device" required>')+field("Неисправность",'<textarea name="problem" required></textarea>')+footer("Оформить приём")+"</form>");
    const form=document.querySelector("#wfIntake");W.maskPhone(form.elements.phone);W.checkCode(form.elements.code);
    let request=crypto.randomUUID();
    W.form(form,async data=>{
      let c=await W.read("customer",{q:data.get("phone")});
      if(!c)c=await W.command("customer_create",{name:data.get("client"),phone:data.get("phone")});
      const r=await W.command("repair_intake",{device:data.get("device"),problem:data.get("problem"),code:data.get("code"),customerId:c.id},request);
      App.closeModal();W.refresh();App.toast("Ремонт "+r.number+" принят");
    });
  };
  W.wrap("repairs",{actions:()=>button("+ Принять устройство","wfIntake"),render:()=>`<div class="wf-screen"><div class="wf-toolbar"><input id="wfRepairQ" type="search" aria-label="Поиск ремонта" placeholder="Номер, устройство, клиент" value="${esc(repairQ)}"><select id="wfRepairState" aria-label="Статус ремонта">${W.options([["","Все статусы"],...["ACCEPTED","DIAGNOSTICS","AWAITING_APPROVAL","AWAITING_PARTS","IN_PROGRESS","READY_FOR_PICKUP","DELIVERED","CANCELLED_WITHOUT_REPAIR"].map(k=>[k,W.stateLabel[k]])],repairStatus)}</select></div>
    ${W.content(repairList(),rs=>rs.length?`<div class="wf-panel">${rs.slice(0,50).map(r=>`<button class="wf-item" data-act="wfRepairDetail" data-id="${r.id}"><span><b>${esc(r.number)} · ${esc(r.device)}</b><small>${esc(r.customer)}</small></span>${W.badge(r.status)}</button>`).join("")}</div>${W.paging(rs,repairPage,"wfRepairPage")}`:W.empty("Ремонтов по этому запросу нет","wfIntake","Принять устройство"))}</div>`,after(){filteredInput("wfRepairQ",repairQ,v=>{repairQ=v;repairPage=0;App.schedule()});document.querySelector("#wfRepairState").onchange=e=>ACT.wfRepairState(e.target.value)}});
  let finTab="pulse",exclude=true,from="",to="";
  const finTabs=[["pulse","Пульс дня"],["pnl","P&L"],["goods","Товары"],["team","Персонал и клиенты"]];
  ACT.wfFinTab=t=>{finTab=t;App.schedule()};
  const metrics=rows=>`<dl class="wf-metrics">${rows.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
  const refreshDates=()=>{from=document.querySelector("#wfFrom").value;to=document.querySelector("#wfTo").value;exclude=document.querySelector("#wfExclude").checked;App.schedule()};
  function day(){return new Intl.DateTimeFormat("sv-SE",{timeZone:W.context.zone}).format(new Date())}
  function finance(){
    const values={from:from||day(),to:to||day(),excludeQa:exclude};const reader=W.data(finTab==="pulse"?"pulse":"finance",values);
    const actions=finTab==="pulse"?"":field("С",`<input id="wfFrom" type="date" value="${values.from}">`)+field("По",`<input id="wfTo" type="date" value="${values.to}">`);
    return `<div class="wf-screen">${tabs(finTabs,finTab,"wfFinTab")}<div class="wf-toolbar wf-period">${actions}<label class="wf-check"><input id="wfExclude" type="checkbox" ${exclude?"checked":""}>Исключить QA-</label></div>
    ${W.content(reader,r=>{if(!r)return W.empty("Тестовая точка исключена из отчёта","wfShowQa","Показать тестовые данные");
      if(finTab==="pulse")return metrics([["Смена",r.openShift?"Открыта":"Закрыта"],["Ремонты к прозвону",r.lateRepairs]])+'<section class="wf-panel"><h2>Деньги на счетах</h2>'+tables(["Кошелёк","Остаток"],r.wallets.map(x=>[x.name,W.fmt(x.balance)+" "+x.currency]))+"</section>";
      if(finTab==="pnl")return metrics([["Выручка после возвратов",money(r.revenue)],["Возвраты",money(r.returns)],["Себестоимость",money(r.cost)],["Валовая прибыль",money(r.gross)],["Расходы",money(r.expenses)],["Чистая прибыль",money(r.net)]]);
      if(finTab==="goods")return r.goods.length?tables(["Товар","Выручка","Маржа","ABC"],r.goods.map(x=>[x.name,money(x.revenue),money(x.profit),x.class])):W.empty("Продаж товаров за период нет","wfChoosePeriod","Выбрать период");
      return metrics([["Чеков с клиентом",r.linked+" из "+r.receipts],["Повторные клиенты",r.repeatCustomers]])+tables(["Сотрудник","Чеки","Выручка","Маржа"],r.team.map(x=>[x.name,x.receipts,money(x.revenue),money(x.profit)]));
    })}</div>`;
  }
  ACT.wfChoosePeriod=()=>document.querySelector("#wfFrom")?.focus();
  ACT.wfShowQa=()=>{exclude=false;App.schedule()};
  for(const view of ["dashboard","finance","analytics","reports"])W.wrap(view,{render:finance,after(){const check=document.querySelector("#wfExclude");check.onchange=()=>{exclude=check.checked;App.schedule()};
    for(const id of ["wfFrom","wfTo"]){const el=document.getElementById(id);if(el)el.onchange=refreshDates}}});
  let salesPage=0,docsPage=0;
  ACT.wfSalesPage=v=>{salesPage=+v;App.schedule()};ACT.wfDocsPage=v=>{docsPage=+v;App.schedule()};
  ACT.wfBatchLabels=async id=>printLabels(await W.read("batchLabels",{id}));
  ACT.wfReceipt=async id=>{
    const r=await W.read("receipt",{id});W.drawer("Чек "+r.number,`<p>${esc(dateDisplay(r.createdAt))} · ${esc(r.cashier)}</p>${tables(["Позиция","Количество","Сумма"],r.lines.map(l=>[l.name,l.qty,money(l.amount)]))}<div class="wf-total"><span>Итого</span><strong>${money(r.total)}</strong></div>${button("Распечатать 80 мм","wfPrintReceipt",id)}`);
  };
  ACT.wfPrintReceipt=async id=>{
    const r=await W.read("receipt",{id});App.printHtml(`<!doctype html><html lang="ru"><meta charset="utf-8"><title>Чек ${esc(r.number)}</title><style>@page{size:auto;margin:0}html,body{background:white;color:black}body{box-sizing:border-box;width:80mm;margin:0;padding:3mm 4mm;font:10pt/1.35 Arial,sans-serif;font-variant-numeric:tabular-nums}h1{font-size:13pt;border:1px solid #000;padding:2mm;text-align:center}.row{display:flex;justify-content:space-between;gap:2mm}.row b{text-align:right;white-space:nowrap}</style><h1>${esc(r.store)}</h1><p>Товарный чек ${esc(r.number)}<br>${esc(dateDisplay(r.createdAt))}</p>${r.lines.map(l=>`<div class="row"><span>${esc(l.name)} × ${esc(l.qty)}</span><b>${money(l.amount)}</b></div>`).join("")}<hr><div class="row"><span>${r.total<0?"К выдаче":"Итого"}</span><b>${money(Math.abs(r.total))}</b></div>${r.payments.map(p=>`<div class="row"><span>${esc(payNames[p.method]||p.method)}</span><b>${money(p.amount)}</b></div>`).join("")}</html>`,{printLabel:"Выбрать принтер и печатать"});
  };
  W.wrap("sales",{render:()=>W.content(W.data("sales",{offset:salesPage}),rows=>rows.length?`<section class="wf-panel">${rows.slice(0,50).map(r=>`<button class="wf-item" data-act="wfReceipt" data-id="${r.id}"><span>${esc(r.number)}<small>${esc(dateDisplay(r.createdAt))} · ${esc(r.customer||"Без клиента")}</small></span><strong>${money(r.total)}</strong></button>`).join("")}</section>${W.paging(rows,salesPage,"wfSalesPage")}`:W.empty("Проведённых чеков пока нет","wfGoPos","Открыть кассу"))});
  ACT.wfGoPos=()=>{location.hash="pos"};
  W.wrap("docs",{actions:()=>button("+ Приёмка","wfReceive"),render:()=>W.content(W.data("documents",{offset:docsPage}),rows=>rows.length?`<section class="wf-panel">${rows.slice(0,50).map(d=>`<div class="wf-item"><span>${esc(d.number)} · ${esc(docLabels[d.kind]||d.kind)}<small>${esc(dateDisplay(d.postedAt))}</small></span>${d.kind==="RECEIVE"?button("Ценники","wfBatchLabels",d.id):""}</div>`).join("")}</section>${W.paging(rows,docsPage,"wfDocsPage")}`:W.empty("Складских документов пока нет","wfReceive","Принять товар"))});
})();
