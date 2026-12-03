"use strict";
(function(){
  const W=App.station,{esc,ACT}=App,{button,field,money}=W;
  const trackLabels={SERIALIZED:"Серийные",BATCH_FIFO:"Количественные",CONSUMABLE_SHEET:"Расходники",SERVICE:"Услуги"};
  const docLabels={RECEIVE:"Приёмка",STOCKTAKE:"Инвентаризация",TRADE_IN:"Выкуп",SALE:"Продажа",TRANSFER:"Перемещение",RETURN:"Возврат",WRITE_OFF:"Списание",ISSUE_PART:"Запчасти"};
  const payNames={CASH:"Наличные",ACQUIRING:"Терминал",SBP:"СБП",TRANSFER:"Перевод",BONUS:"Бонусы",CREDIT:"В долг"};
  const storeRole=(...roles)=>W.context.roles.some(role=>roles.includes(role));
  const manageStock=()=>storeRole("OWNER","MANAGER","STOREKEEPER");
  const footer=label=>`<p data-error role="alert"></p><button class="btn pri" type="submit">${esc(label)}</button>`;
  function dateDisplay(date,zone=W.context.zone){return new Date(date).toLocaleString("ru-RU",{timeZone:zone,dateStyle:"short",timeStyle:"short"})}
  const tables=(headers,rows)=>`<table class="wf-table"><thead><tr>${headers.map(v=>`<th>${esc(v)}</th>`).join("")}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((v,i)=>`<td data-label="${esc(headers[i])}">${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  function filteredInput(id,value,callback){
    const input=document.getElementById(id);if(!input)return;
    let timer;input.addEventListener("input",()=>{clearTimeout(timer);timer=setTimeout(()=>callback(input.value),160)});
  }
  const tabs=(pairs,current,act,fit=false)=>`<nav class="wf-tabs" aria-label="Отображение"${fit?' style="min-width:0;overflow-x:auto"':""}>${pairs.map(([k,l])=>`<button class="btn" data-act="${act}" data-id="${esc(k)}" aria-pressed="${current===k}">${esc(l)}</button>`).join("")}</nav>`;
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
  const lastTemplate=()=>{try{return localStorage.getItem(W.key("thermal"))||"unit58"}catch{return "unit58"}};
  const printLabels=(list,template=App.tagTemplates().find(t=>t.media==="label"&&t.id===lastTemplate())||App.tagTemplate("unit58"))=>{
    const labels=[];for(const v of list){let n=Math.ceil(v.quantity||1);
      while(n>0){const copies=Math.min(n,200);labels.push({p:{name:v.name,sku:v.sku||"",barcode:v.code||v.barcode||"",price:v.retailPrice,serial:v.code||""},copies});n-=copies}}
    if(!labels.length)return App.toast("В документе нет товаров для печати");
    App.printHtml(App.tagsHtml(labels,template),{printLabel:"Выбрать принтер и печатать"});
  };
  function productLabel(v){
    const options=App.tagTemplates().filter(t=>t.media==="label");
    W.drawer("Термоэтикетка",'<form id="wfLabel"><h3>'+esc(v.name)+'</h3>'+field("Макет",`<select name="template">${W.options(options.map(t=>[t.id,t.name]),lastTemplate())}</select>`)+
      field("Копий",'<input name="copies" type="number" value="1" min="1" max="200" required>')+footer("Предпросмотр печати")+'</form>');
    W.form(document.querySelector("#wfLabel"),data=>{const t=options.find(t=>t.id===data.get("template"));
      localStorage.setItem(W.key("thermal"),t.id);printLabels([{...v,quantity:Number(data.get("copies"))}],t)});
  }
  ACT.wfUnitDetail=async id=>{
    const u=await W.read("unit",{id});
    W.drawer(u.name,`<dl class="wf-dl"><dt>IMEI / серийный номер</dt><dd>${esc(u.code)}</dd><dt>Состояние</dt><dd>${W.badge(u.state)}</dd>
    <dt>АКБ</dt><dd>${u.battery==null?"—":u.battery+"%"}</dd><dt>Комплект</dt><dd>${esc(u.kit?.join(", ")||"—")}</dd>
    ${u.source?"<dt>От кого принят</dt><dd>"+esc(u.source)+"</dd>":""}${u.cost!=null?"<dt>Закупка</dt><dd>"+money(u.cost)+"</dd>":""}</dl>`+
    (u.history.length?tables(["Дата","Документ"],u.history.map(x=>[dateDisplay(x.at),(docLabels[x.kind]||x.kind)+" "+x.number])):"")+button("Термоэтикетка","wfPrintUnit",id)+(storeRole("OWNER","MANAGER")?button("Цена экземпляра","wfPriceUnit",id):""));
  };
  ACT.wfPrintUnit=id=>{const u=W.data("units",{id:expand,offset:unitsPage}).value?.find(v=>v.id===id);const v=stockList().value?.find(x=>x.id===expand);if(u&&v)productLabel({...v,code:u.code,retailPrice:u.retailPriceRub??v.retailPrice})};
  ACT.wfProduct=id=>{const v=stockList().value?.find(x=>x.id===id);if(!v)return;W.drawer(v.name,`<dl class="wf-dl"><dt>Категория</dt><dd>${esc(v.category||"Без категории")}</dd><dt>Артикул</dt><dd>${esc(v.sku||"—")}</dd><dt>Штрихкод</dt><dd>${esc(v.barcode||"—")}</dd><dt>Цена</dt><dd>${money(v.retailPrice)}</dd></dl>`+button("Термоэтикетка","wfPrintProduct",id)+(storeRole("OWNER","MANAGER")?button("Цена каталога","wfPriceProduct",id):"")+
      (manageStock()&&["BATCH_FIFO","CONSUMABLE_SHEET"].includes(v.tracking)?button("Пересчитать остаток","wfCount",id)+button("Списать","wfWriteOff",id):""))};
  ACT.wfPrintProduct=id=>{const v=stockList().value?.find(x=>x.id===id);if(v)productLabel(v)};
  function editPrice(name,current,identity,serial){
    W.drawer(name,'<form id="wfPrice">'+field(serial?"Цена экземпляра, ₽":"Цена каталога для всех точек, ₽",`<input type="number" name="price" min="0" step=".01" ${serial?"":"required"} value="${esc(current??"")}" placeholder="Цена модели">`)+field("Основание переоценки",'<input name="reason" required>')+footer("Сохранить цену")+'</form>');
    const req=crypto.randomUUID();W.form(document.querySelector("#wfPrice"),async data=>{
      await W.command("set_price",{...identity,expected:current,price:data.get("price")===""?null:Number(data.get("price")),reason:data.get("reason")},req);
      App.closeModal();W.refresh();App.toast("Цена обновлена");
    });
  }
  ACT.wfPriceUnit=async id=>{const u=await W.read("unit",{id});editPrice(u.name,u.unitPrice,{serialId:id},true)};
  ACT.wfPriceProduct=async id=>{const [v]=await W.read("catalog",{id});editPrice(v.name,v.retailPrice,{variantId:id},false)};
  async function adjust(id,counting){
    const item=stockList().value?.find(v=>v.id===id);if(!item)return;
    const {quantity}=await W.read("countBalance",{id});
    W.drawer(counting?"Пересчёт остатка":"Списание",`<form id="wfAdjust"><h3>${esc(item.name)}</h3><p>В торговом зале · ${W.fmt(quantity)} шт.</p>
      ${field(counting?"Фактически на полке":"Количество к списанию",`<input name="quantity" min="${counting?0:item.tracking==="CONSUMABLE_SHEET"?".001":1}" step="${item.tracking==="CONSUMABLE_SHEET"?".001":1}" required type="number">`)}
      ${counting?'<div id="wfCountCost" hidden>'+field("Закупка за единицу излишка, ₽",'<input name="unitCost" min="0" step=".01" type="number">')+'</div>':""}
      ${field("Основание",'<input name="reason" required>')}${footer(counting?"Зафиксировать пересчёт":"Провести списание")}</form>`);
    const form=document.querySelector("#wfAdjust"),request=crypto.randomUUID();
    if(counting)form.elements.quantity.oninput=()=>{const extra=Number(form.elements.quantity.value)>quantity;form.querySelector("#wfCountCost").hidden=!extra;form.elements.unitCost.required=extra};
    W.form(form,async data=>{
      const result=await W.command(counting?"stocktake":"write_off",{variantId:id,expected:quantity,...Object.fromEntries(data)},request);
      App.closeModal();W.refresh();App.toast("Остаток в зале · "+W.fmt(result.after)+" шт.");
    });
  }
  ACT.wfCount=id=>adjust(id,true);ACT.wfWriteOff=id=>adjust(id,false);
  ACT.wfPendingVariants=async()=>{
    const rows=await W.read("pendingVariants");W.drawer("Подтверждение товаров",rows.length?rows.map(v=>button(v.name,"wfReviewVariant",v.id)).join(""):W.empty("Все товары подтверждены"));
  };
  ACT.wfReviewVariant=async id=>{
    const [v]=await W.read("catalog",{id});W.drawer(v.name,`<form id="wfApproveVariant"><p>${esc(v.barcode||v.sku||"")} · ${money(v.retailPrice)}</p>${footer("Разрешить продажу")}</form>`);
    const req=crypto.randomUUID();W.form(document.querySelector("#wfApproveVariant"),async()=>{await W.command("approve_variant",{id},req);App.closeModal();W.refresh()});
  };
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
  },actions:()=> (W.context.receiving!=="none"?button("+ Приёмка","wfReceive"):"")+(storeRole("OWNER","MANAGER")?button("На подтверждении","wfPendingVariants"):"")+(pricingRole()?button("Переоценка","wfPricing"):""),after(){filteredInput("wfStockQ",stockQ,v=>{stockQ=v;stockPage=0;stockMode="goods";App.schedule()})}});
  // Catalog prices are shared by all stores. Serial overrides stay in the unit card.
  const pricingRole=()=>storeRole("OWNER","MANAGER");
  let pricing=null;
  const priceCell=' style="text-align:right;font-variant-numeric:tabular-nums"';
  function pricingTable(lines){
    return '<table class="wf-table"><thead><tr><th>Товар</th><th'+priceCell+'>Было</th><th'+priceCell+'>Стало</th></tr></thead><tbody>'+
      lines.map(x=>'<tr><td data-label="Товар">'+esc(x.name)+'</td><td data-label="Было"'+priceCell+'>'+money(x.old)+
        '</td><td data-label="Стало"'+priceCell+'>'+money(x.price)+'</td></tr>').join("")+'</tbody></table>';
  }
  function pricingScope(d){
    if(!d||pricing!==d||W.store()!==d.store)throw Error("Точка изменилась. Откройте переоценку заново");
  }
  ACT.wfPricing=()=>{
    pricing={store:W.store(),selected:new Map(),q:"",offset:0,histPage:0,sequence:0};
    if(W.writable())pricingPicker(pricing);
    else ACT.wfPriceHistory(0);
  };
  function pricingPicker(d){
    pricingScope(d);
    W.drawer("Переоценка каталога",button("Журнал переоценок","wfPriceHistory",0)+
      '<p>Цены меняются во всех точках нового учёта. Индивидуальные цены экземпляров IMEI не меняются.</p>'+
      '<form id="wfPriceSearch">'+field("Найти товар",'<input type="search" name="q" maxlength="160" value="'+esc(d.q)+'" placeholder="Название, артикул или штрихкод">')+
      '<button class="btn" type="submit">Найти</button></form><section id="wfPricingRows" aria-live="polite"></section>'+
      '<div id="wfPriceSelected"></div>');
    const f=document.getElementById("wfPriceSearch");
    f.addEventListener("submit",event=>{event.preventDefault();d.q=f.elements.q.value.trim();pricingSearch(d,0)});
    pricingSearch(d,d.offset);
  }
  function pricingSelection(d){
    const summary=document.getElementById("wfPriceSelected");
    if(summary)summary.innerHTML='<p>Выбрано · '+d.selected.size+' из 100</p>'+
      (d.selected.size?button("Указать новые цены","wfPriceEdit","","pri")+button("Очистить выбор","wfPriceClear"):"");
  }
  async function pricingSearch(d,offset){
    pricingScope(d);d.offset=Number(offset);const seq=++d.sequence;
    const out=document.getElementById("wfPricingRows");if(!out)return;
    out.innerHTML=W.skeleton();pricingSelection(d);
    try{
      const rows=await W.read("pricingSearch",{q:d.q,offset:d.offset});
      if(!out.isConnected||seq!==d.sequence)return;
      pricingScope(d);
      out.innerHTML=(rows.length?'<div class="wf-panel">'+rows.slice(0,50).map(v=>
        '<label class="wf-check" style="min-height:44px;overflow-wrap:anywhere"><input type="checkbox" data-price-select value="'+esc(v.id)+'" '+
        (d.selected.has(v.id)?"checked":"")+'><span><b>'+esc(v.name)+'</b> · '+money(v.retailPrice)+
        (v.sku||v.barcode?'<small> · '+esc(v.sku||v.barcode)+'</small>':"")+'</span></label>').join("")+'</div>':W.empty("Товары не найдены"))+
        W.paging(rows,d.offset,"wfPricePage");
      out.onchange=event=>{
        const input=event.target.closest("[data-price-select]");if(!input)return;
        if(input.checked){
          if(d.selected.size>=100){input.checked=false;App.toast("До 100 товаров за одну переоценку");return}
          const v=rows.find(row=>row.id===input.value);
          d.selected.set(v.id,{id:v.id,name:v.name,old:v.retailPrice,price:v.retailPrice.toString()});
        }else d.selected.delete(input.value);
        pricingSelection(d);
      };
    }catch(e){if(out.isConnected&&seq===d.sequence)out.innerHTML='<div class="wf-error" role="alert">'+esc(e.message)+button("Повторить","wfPricePage",offset)+'</div>'}
  }
  ACT.wfPricePage=offset=>pricingSearch(pricing,offset);
  ACT.wfPriceClear=()=>{pricingScope(pricing);pricing.selected.clear();pricingPicker(pricing)};
  ACT.wfPricePick=()=>pricingPicker(pricing);
  ACT.wfPriceEdit=()=>{
    const d=pricing;pricingScope(d);if(!W.writable()||!d.selected.size)return;
    W.drawer("Новые цены",button("Вернуться к выбору","wfPricePick")+
      '<form id="wfPriceEdit">'+
      '<div class="wf-panel">'+field("Изменить все цены, %",'<input name="pct" type="text" inputmode="decimal" maxlength="8" placeholder="Например, 5 или −10">')+
      '<p>Процент считается от исходных цен. Затем любую сумму можно поправить вручную.</p>'+
      button("Применить процент","wfPricePercent")+'<p data-percent-error class="wf-error-text" role="alert"></p></div>'+
      [...d.selected.values()].map(x=>'<div class="wf-panel"><p><b>'+esc(x.name)+'</b> · '+money(x.old)+'</p>'+
        field("Новая цена, ₽",'<input name="'+esc(x.id)+'" type="text" inputmode="decimal" maxlength="13" required value="'+esc(x.price)+'"'+priceCell+'>')+
        button("Исключить","wfPriceRemove",x.id)+'</div>').join("")+
      field("Основание",'<input name="reason" maxlength="500" required value="'+esc(d.reason||"")+'">')+footer("Проверить изменения")+'</form>');
    W.form(document.getElementById("wfPriceEdit"),data=>{
      pricingScope(d);d.reason=(data.get("reason")||"").trim();if(!d.reason)throw Error("Укажите основание переоценки");
      for(const x of d.selected.values())x.price=String(data.get(x.id)).trim().replace(",",".");
      for(const x of d.selected.values()){
        if(!/^\d{1,10}(\.\d{1,2})?$/.test(x.price))throw Error("Проверьте цену: "+x.name);
      }
      d.lines=[...d.selected.values()].filter(x=>Number(x.price)!==Number(x.old)).map(x=>({...x}));
      if(!d.lines.length)throw Error("Нет изменений цен");
      pricingConfirm(d);
    });
  };
  ACT.wfPricePercent=()=>{
    const d=pricing;pricingScope(d);const f=document.getElementById("wfPriceEdit");if(!f)return;
    const error=f.querySelector("[data-percent-error]"),raw=f.elements.pct.value.trim().replace(",",".").replace("−","-");
    error.textContent="";
    if(!/^[+-]?\d{1,3}(\.\d{1,2})?$/.test(raw)||Number(raw)<-100){
      error.textContent="Укажите процент от −100 до 999,99 с точностью до двух знаков";return;
    }
    const factor=10000n+BigInt(Math.round(Number(raw)*100));
    const calculate=old=>(BigInt(Math.round(Number(old)*100))*factor+5000n)/10000n;
    const prices=[...d.selected.values()].map(x=>[x.id,calculate(x.old)]);
    if(prices.some(([,k])=>k>999999999999n)){error.textContent="Одна из цен превышает допустимый предел";return}
    for(const [id,k] of prices)f.elements.namedItem(id).value=(k/100n)+"."+String(k%100n).padStart(2,"0");
  };
  ACT.wfPriceRemove=id=>{
    const d=pricing;pricingScope(d);
    const f=document.getElementById("wfPriceEdit");
    if(f){d.reason=f.elements.reason.value;for(const x of d.selected.values())x.price=f.elements.namedItem(x.id).value}
    d.selected.delete(id);if(d.selected.size)ACT.wfPriceEdit();else pricingPicker(d);
  };
  function pricingConfirm(d){
    const payload={lines:d.lines.map(({id,old,price})=>({id,old,price})),reason:d.reason,confirmed:true};
    const key=JSON.stringify(payload);
    if(d.key!==key){d.key=key;d.request=crypto.randomUUID()}
    W.drawer("Проверка переоценки",button("Вернуться к ценам","wfPriceEdit")+
      '<p>'+esc(d.reason)+'</p>'+pricingTable(d.lines)+'<form id="wfPriceConfirm">'+
      '<label class="wf-check" style="min-height:44px"><input type="checkbox" required> Подтверждаю изменение цен во всех точках нового учёта</label>'+
      footer("Сохранить цены")+'</form>');
    W.form(document.getElementById("wfPriceConfirm"),async()=>{
      pricingScope(d);
      const result=await W.call("icase_batch_reprice",{p_store:d.store,p:payload,p_request:d.request});
      W.refresh();App.toast("Обновлено цен · "+result.updated);
      if(pricing!==d||W.store()!==d.store||!document.getElementById("wfPriceConfirm"))return;
      W.drawer("Цены сохранены",'<p>Обновлено товаров · '+result.updated+'</p>'+
        button("Распечатать актуальные ценники","wfPriceLabels",result.id,"pri")+
        button("Открыть запись журнала","wfPriceDetail",result.id)+button("Журнал переоценок","wfPriceHistory",0));
    });
  }
  ACT.wfPriceHistory=async offset=>{
    const d=pricing;pricingScope(d);d.histPage=Number(offset);
    W.drawer("Журнал переоценок",W.skeleton());
    const offsetAtRequest=d.histPage,sequence=++d.sequence;
    let rows;
    try{rows=await W.read("pricingHistory",{offset:offsetAtRequest})}
    catch(e){
      if(pricing===d&&W.store()===d.store&&sequence===d.sequence)
        W.drawer("Журнал переоценок",'<div class="wf-error" role="alert">'+esc(e.message)+button("Повторить","wfPriceHistory",offsetAtRequest)+'</div>');
      return;
    }
    if(sequence!==d.sequence)return;
    pricingScope(d);
    W.drawer("Журнал переоценок",(W.writable()?button("Новая переоценка","wfPricePick"):"")+
      (rows.length?'<div class="wf-panel">'+rows.slice(0,50).map(x=>'<button class="wf-item" data-act="wfPriceDetail" data-id="'+esc(x.id)+'"><span>'+
        esc(dateDisplay(x.recordedAt))+' · '+esc(x.actor||"—")+'<small>'+esc(x.reason)+'</small></span><strong>'+esc(x.count)+'</strong></button>').join("")+
        '</div>'+W.paging(rows,d.histPage,"wfPriceHistory"):W.empty("Переоценок в этой точке пока нет")));
  };
  ACT.wfPriceDetail=async id=>{
    const d=pricing;pricingScope(d);
    const x=await W.read("pricingDetail",{id});pricingScope(d);
    W.drawer("Переоценка · "+dateDisplay(x.recordedAt),button("Журнал переоценок","wfPriceHistory",d.histPage)+
      '<p>'+esc(x.actor||"—")+' · '+esc(x.reason)+'</p>'+pricingTable(x.lines)+
      '<p>Печать использует текущие цены моделей. Архивные товары не печатаются, индивидуальные этикетки IMEI доступны в карточках экземпляров.</p>'+
      button("Распечатать актуальные ценники","wfPriceLabels",x.id,"pri"));
  };
  ACT.wfPriceLabels=async id=>{
    const d=pricing;pricingScope(d);
    const rows=await W.read("pricingLabels",{id});pricingScope(d);
    printLabels(rows);
  };
  // Procurement stays in the warehouse contour. All drafts are point-scoped and do not change stock.
  let purchaseTab="needs",purchaseQ="",purchasePage=0,purchaseDraftPage=0,purchaseStore="";
  const purchaseWrite=(store,action,p,request)=>{
    if(W.store()!==store)throw Error("Точка изменилась. Откройте форму заново");
    return W.call(["place","close_short"].includes(action)?"icase_procurement_fulfil":"icase_procurement_command",{p_store:store,p_action:action,p,p_request:request});
  };
  function purchaseForm(id,action,body,done){
    const store=W.store();
    let request=crypto.randomUUID(),previous="";
    W.form(document.getElementById(id),async data=>{
      const p=await body(data),fingerprint=JSON.stringify(p);
      if(previous&&fingerprint!==previous)request=crypto.randomUUID();
      previous=fingerprint;
      const result=await purchaseWrite(store,action,p,request);
      App.closeModal();W.refresh();done?.(result);
    });
  }
  function parseSupplierPrices(raw){
    const source=raw.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
    const header=source.split("\n",1)[0],sep=header.includes(";")?";":header.includes("\t")?"\t":",";
    const rows=[];let row=[],cell="",quoted=false,closed=false;
    const addCell=()=>{row.push(cell.trim());cell="";closed=false};
    const addRow=()=>{addCell();if(row.some(Boolean))rows.push(row);row=[]};
    for(let i=0;i<source.length;i++){
      const ch=source[i];
      if(quoted){if(ch==='"'){if(source[i+1]==='"'){cell+='"';i++}else{quoted=false;closed=true}}else cell+=ch;continue}
      if(ch===sep){addCell();continue}
      if(ch==="\n"){addRow();continue}
      if(closed){if(ch!==" ")throw Error("Проверьте кавычки в CSV");continue}
      if(ch==='"'){if(cell.trim())throw Error("Проверьте кавычки в CSV");quoted=true;cell="";continue}
      cell+=ch;
    }
    if(quoted)throw Error("В CSV не закрыта кавычка");
    addRow();
    const keys=(rows.shift()||[]).map(v=>v.toLowerCase()).join("|");
    if(!["код|цена|наличие","code|price|quantity"].includes(keys))throw Error("Первая строка CSV: код;цена;наличие");
    if(!rows.length||rows.length>300)throw Error("В файле должно быть от 1 до 300 позиций");
    return rows.map(([code,price,quantity,...extra],i)=>{
      price=price?.replace(",",".");quantity=quantity?.replace(",",".");
      if(!code||extra.length||!/^\d{1,7}(\.\d{1,2})?$/.test(price)||!/^\d{1,7}(\.\d{1,3})?$/.test(quantity))
        throw Error("Позиция "+(i+1)+": проверьте код, цену и наличие");
      return {code,price,quantity};
    });
  }
  W.parseSupplierPrices=parseSupplierPrices;
  ACT.wfPurchaseTab=t=>{purchaseTab=t;App.schedule()};
  ACT.wfPurchasePage=v=>{purchasePage=Number(v);App.schedule()};
  ACT.wfPurchaseDraftPage=v=>{purchaseDraftPage=Number(v);App.schedule()};
  ACT.wfPurchaseImport=()=>{
    if(!manageStock()||!W.writable())return;
    const vendors=W.context.suppliers||[];
    if(!vendors.length){W.drawer("Загрузка прайса",W.empty("Нет активных поставщиков"));return}
    const today=new Intl.DateTimeFormat("sv-SE",{timeZone:W.context.zone}).format(new Date());
    W.drawer("Загрузить прайс",`<form id="wfPurchaseImport">
      ${field("Поставщик",`<select name="supplierId" required>${W.options([["","Выберите поставщика"],...vendors.map(s=>[s.id,s.name])],"")}</select>`)}
      ${field("Прайс действует до (включительно)",`<input type="date" name="validThrough" min="${today}" value="${today}" required>`)}
      ${field("CSV в UTF-8",'<input type="file" name="priceFile" accept=".csv,.tsv,text/csv,text/tab-separated-values" required>')}
      <p>Первая строка — <code>код;цена;наличие</code>. В коде укажите артикул или штрихкод из каталога. Цена в рублях. Загруженные позиции обновят цены этого поставщика, остальные не изменятся.</p>
      ${footer("Сохранить прайс")}</form>`);
    purchaseForm("wfPurchaseImport","import",async data=>{
      const file=data.get("priceFile");
      if(!file?.size||file.size>256000)throw Error("Выберите CSV до 256 КБ");
      return {supplierId:data.get("supplierId"),validThrough:data.get("validThrough"),rows:parseSupplierPrices(await file.text())};
    },r=>App.toast("Прайс обновлён · "+r.count+" поз."));
  };
  ACT.wfPurchaseCompare=async id=>{
    const store=W.store(),[rows,offers]=await Promise.all([W.read("catalog",{id}),W.read("purchaseOffers",{id})]);
    if(store!==W.store())return;
    const [item]=rows;if(!item)return;
    W.drawer(item.name,(offers.length?tables(["Поставщик","Цена","В наличии","До","Статус"],
      offers.map(o=>[o.supplier,money(o.unitRub),W.fmt(o.available),o.validThrough,o.usable?"Действует":"Недоступен"])):W.empty("Предложений по этому товару нет"))+
      (W.writable()?'<form id="wfPurchaseMinimum">'+field("Минимальный свободный остаток для этой точки",'<input type="number" name="minimum" min="0" max="1000000" step="'+(item.tracking==="CONSUMABLE_SHEET"?".001":"1")+'" required>')+footer("Сохранить минимум")+'</form>':""));
    if(W.writable())purchaseForm("wfPurchaseMinimum","minimum",data=>({id,minimum:data.get("minimum")}),()=>App.toast("Минимальный остаток обновлён"));
  };
  const purchaseStates={DRAFT:"Черновик",ORDERED:"Заказан",PARTIAL:"Частично получен",RECEIVED:"Получен",CLOSED_SHORT:"Закрыт с недопоставкой",CANCELLED:"Отменён"};
  const canReceivePurchase=d=>d.state==="ORDERED"||d.state==="PARTIAL";
  ACT.wfPurchaseOpen=async id=>{
    const store=W.store(),d=await W.read("purchaseDraft",{id});if(store!==W.store())return;
    const editable=W.writable(),pending=canReceivePurchase(d);
    W.drawer("Заказ поставщику · "+d.supplier,
      `<p><b>${esc(purchaseStates[d.state])}</b>${d.reference?" · № "+esc(d.reference):""}</p>`+
      tables(["Товар","Заказано","Принято",d.state==="CLOSED_SHORT"?"Недопоставлено":"Осталось","Цена за ед."],
        d.lines.map(l=>[l.name,W.fmt(l.quantity),W.fmt(l.received),W.fmt(l.remaining),money(l.unitRub)]))+
      (d.receipts.length?"<h3>Приёмки по заказу</h3>"+d.receipts.map(r=>`<div class="wf-item"><span>${esc(r.number)}<small>${esc(dateDisplay(r.postedAt))}${r.invoice?" · накладная "+esc(r.invoice):""}</small></span>${button("Ценники","wfBatchLabels",r.id)}</div>`).join(""):"")+
      (d.closeReason?"<p>Причина недопоставки: "+esc(d.closeReason)+"</p>":"")+
      (editable&&d.state==="DRAFT"?'<form id="wfPurchasePlace">'+field("Номер заказа у поставщика (необязательно)",'<input name="reference" maxlength="120">')+
        '<p>Отметьте заказ, который уже согласовали с поставщиком. CRM ничего не отправит сама.</p>'+footer("Отметить как заказанный")+'</form>'+button("Отменить черновик","wfPurchaseCancelDrawer",id):"")+
      (editable&&pending?button("Принять поставку","wfPurchaseReceive",id,"pri")+button("Закрыть с недопоставкой","wfPurchaseCloseShort",id):""));
    if(document.getElementById("wfPurchasePlace"))purchaseForm("wfPurchasePlace","place",data=>({id,reference:data.get("reference")}),()=>App.toast("Заказ отмечен в CRM"));
  };
  ACT.wfPurchaseCancelDrawer=id=>{
    W.drawer("Отменить черновик",'<form id="wfPurchaseCancel"><p>Позиции снова попадут в расчёт потребности.</p>'+footer("Отменить черновик")+'</form>');
    purchaseForm("wfPurchaseCancel","cancel",()=>({id}),()=>App.toast("Черновик отменён"));
  };
  ACT.wfPurchaseCloseShort=id=>{
    W.drawer("Закрыть с недопоставкой",'<form id="wfPurchaseCloseShort"><p>Проведённые приёмки останутся в учёте. Неполученное количество вернётся в расчёт потребности.</p>'+
      field("Причина",'<textarea name="reason" maxlength="500" required></textarea>')+footer("Зафиксировать недопоставку")+'</form>');
    purchaseForm("wfPurchaseCloseShort","close_short",data=>({id,reason:data.get("reason")}),()=>App.toast("Недопоставка зафиксирована"));
  };
  ACT.wfPurchaseReceive=async id=>{
    const store=W.store(),d=await W.read("purchaseDraft",{id});
    if(store!==W.store())return;
    if(!canReceivePurchase(d))throw Error("Заказ больше не открыт для приёмки");
    W.startPurchaseReceipt(d);
  };
  function purchaseNeeds(rs){
    if(!rs.length)return W.empty(purchaseQ?"Ничего не найдено":"Нет позиций к закупке. Найдите товар, чтобы задать минимум.");
    const selectable=W.writable()&&rs.slice(0,50).some(v=>v.needed>0&&v.best);
    const list=rs.slice(0,50).map(v=>`<div class="wf-item">
      <div><b>${esc(v.name)}</b><small>Свободно ${W.fmt(v.available)} · минимум ${W.fmt(v.minimum)} · ждут по предзаказам ${W.fmt(v.preorders)} · в закупках ${W.fmt(v.drafted)}</small>
      <small>${v.needed>0?"К закупке "+W.fmt(v.needed)+" · "+(v.best?esc(v.best.supplier)+" · "+money(v.best.unitRub)+" за ед.":"Нет актуального предложения на весь объём"):"Закупка не требуется"}</small>
      ${button("Прайсы и минимум","wfPurchaseCompare",v.id)}</div>
      ${selectable&&v.needed>0&&v.best?`<label class="wf-check"><input type="checkbox" name="variant" value="${esc(v.id)}" data-quote="${esc(JSON.stringify({supplier:v.best.supplierId,price:v.best.unitRub,quantity:v.needed}))}" aria-label="В закупку · ${esc(v.name)}"></label>`:""}</div>`).join("");
    return `<form class="wf-panel" id="wfPurchaseDraftForm">${list}${selectable?footer("Создать черновики по выбранным позициям"):""}</form>${W.paging(rs,purchasePage,"wfPurchasePage")}`;
  }
  W.wrap("suppliers",{actions:()=>manageStock()&&W.writable()?button("Загрузить прайс","wfPurchaseImport","","pri"):"",
    render(){
      if(!manageStock())return W.empty("Закупки доступны владельцу, управляющему и товароведу");
      if(purchaseStore!==W.store()){purchaseStore=W.store();purchaseTab="needs";purchasePage=purchaseDraftPage=0;purchaseQ=""}
      return `<div class="wf-screen"><div class="wf-toolbar">
        ${purchaseTab==="needs"?`<input id="wfPurchaseQ" type="search" aria-label="Поиск товаров" placeholder="Товар, артикул, штрихкод" value="${esc(purchaseQ)}">`:""}
        ${tabs([["needs","К закупке"],["drafts","Заказы"]],purchaseTab,"wfPurchaseTab")}
      </div>${purchaseTab==="needs"?W.content(W.data("purchaseNeeds",{q:purchaseQ,offset:purchasePage}),purchaseNeeds):
        W.content(W.data("purchaseDrafts",{offset:purchaseDraftPage}),rs=>rs.length?'<div class="wf-panel">'+rs.slice(0,50).map(d=>`<button class="wf-item" data-act="wfPurchaseOpen" data-id="${esc(d.id)}"><span>${esc(d.supplier)}<small>${esc(dateDisplay(d.createdAt))} · ${d.positions} поз. · ${esc(purchaseStates[d.state])}</small></span><strong>${money(d.total)}</strong></button>`).join("")+'</div>'+W.paging(rs,purchaseDraftPage,"wfPurchaseDraftPage"):W.empty("Заказов поставщикам пока нет"))}</div>`;
    },
    after(){
      filteredInput("wfPurchaseQ",purchaseQ,q=>{purchaseQ=q;purchasePage=0;App.schedule()});
      if(document.querySelector("#wfPurchaseDraftForm button[type=submit]")){
        purchaseForm("wfPurchaseDraftForm","draft",data=>{
          const ids=data.getAll("variant");if(!ids.length)throw Error("Выберите товары для закупки");
          const expected=Object.fromEntries([...document.querySelectorAll("#wfPurchaseDraftForm input:checked")].map(el=>[el.value,JSON.parse(el.dataset.quote)]));
          return {ids,expected};
        },r=>{purchaseTab="drafts";purchaseDraftPage=0;App.schedule();App.toast("Создано черновиков: "+r.count)});
      }
    }
  });

  let repairQ="",repairStatus="",repairPage=0;
  const repairList=()=>W.data("repairs",{q:repairQ,state:repairStatus,offset:repairPage});
  ACT.wfRepairState=k=>{repairStatus=k;repairPage=0;App.schedule()};
  ACT.wfRepairPage=k=>{repairPage=Number(k);App.schedule()};
  const serviceStages=["ACCEPTED","DIAGNOSTICS","AWAITING_APPROVAL","AWAITING_PARTS","IN_PROGRESS","READY_FOR_PICKUP","DELIVERED","CANCELLED_WITHOUT_REPAIR"];
  const serviceWrite=(action,p,req,store)=>W.call("icase_service_command",{p_store:store,p_action:action,p,p_request:req});
  const serviceLabels={TRANSITION:"Статус изменён",SERVICE_STATUS:"Этап записан",SERVICE_DIAGNOSE:"Диагностика",SERVICE_ASSIGN:"Мастер назначен",
    SERVICE_APPROVE:"Смета согласована",SERVICE_REQUEST:"Заявка на запчасть",SERVICE_ISSUE:"Выданы запчасти",SERVICE_CANCEL_PART:"Заявка закрыта",
    SERVICE_LABOR:"Работа добавлена",SERVICE_CONTACT:"Связь с клиентом",REISSUE_ESTIMATE:"Обновлена смета",SERVICE_INTAKE:"Устройство принято"};
  const partLabels={OPEN:"Открыта",ISSUED:"Выдано",CANCELLED:"Закрыта"};
  let serviceCard=null,servicePick=null,partQueuePage=0;
  function serviceForm(id,action,body,after){
    const store=W.store();let req=crypto.randomUUID(),prev="";
    W.form(document.getElementById(id),async data=>{
      if(store!==W.store())throw Error("Точка изменилась. Откройте ремонт заново");
      const p=body(data),next=JSON.stringify(p);
      if(prev&&prev!==next)req=crypto.randomUUID();prev=next;
      const r=await serviceWrite(action,p,req,store);
      if(store!==W.store())return;
      App.closeModal();W.refresh();await after(r);
    });
  }
  const svcButton=(title,act,id,type)=>button(title,act,id,type);
  const currentService=id=>serviceCard?.id===id&&serviceCard.store===W.store()?serviceCard:null;
  ACT.wfRepairDetail=async id=>{
    const store=W.store(),r=await W.read("serviceRepair",{id});
    if(store!==W.store())return;
    serviceCard={...r,store};
    const editable=r.canWork&&W.writable()&&!["DELIVERED","CANCELLED_WITHOUT_REPAIR"].includes(r.status);
    const workTotal=r.lines.reduce((sum,l)=>sum+Number(l.quantity)*Number(l.price),0);
    W.drawer("Ремонт "+r.number,`<h3>${esc(r.device)}</h3><p>${esc(r.problem)}</p><dl class="wf-dl">
      <dt>Клиент</dt><dd>${esc(r.customer)}</dd><dt>IMEI / S/N</dt><dd>${esc(r.code||"—")}</dd><dt>Статус</dt><dd>${W.badge(r.status)}</dd>
      <dt>Мастер</dt><dd>${esc(r.master||"Не назначен")}</dd><dt>Смета</dt><dd>${r.estimate==null?"—":money(r.estimate)}</dd>
      <dt>Согласовано</dt><dd>${r.approved==null?"—":money(r.approved)}</dd></dl>`+
      (r.customerId?button("Карточка клиента","wfClientById",r.customerId):"")+
      (editable&&r.canAssign?button("Назначить мастера","wfServiceAssign",id):"")+
      (editable?button("Записать диагностику","wfServiceDiagnose",id):"")+
      (r.diagnosis?"<h3>Диагностика</h3><p>"+esc(r.diagnosis)+"</p>":"")+
      ((r.checklist?.condition||r.checklist?.kit)?
        tables(["При приёмке","Описание"],[["Внешний вид",r.checklist.condition||"—"],["Комплект",r.checklist.kit||"—"]]):"")+
      (editable&&r.transitions.length?button("Следующий этап","wfServiceStage",id,"pri"):"")+
      (editable&&r.status==="AWAITING_APPROVAL"&&!r.approvedAt?button("Записать согласие клиента","wfServiceApprove",id):"")+
      (editable&&r.status==="IN_PROGRESS"?button("Добавить работу","wfServiceFind","labor"):"")+
      (editable&&["AWAITING_PARTS","IN_PROGRESS"].includes(r.status)?button("Запросить запчасть","wfServiceFind","part"):"")+
      (r.lines.length?"<h3>Работы и запчасти</h3>"+tables(["Позиция","Количество","Цена за ед."],
        r.lines.map(x=>[x.name,W.fmt(x.quantity),money(x.price)]))+"<p>По позициям "+money(workTotal)+"</p>":"")+
      (r.parts.length?"<h3>Заявки на запчасти</h3>"+r.parts.map(p=>`<div class="wf-item"><span><b>${esc(p.name)}</b><small>${esc(partLabels[p.state])} · осталось ${W.fmt(p.remaining)} из ${W.fmt(p.quantity)}
        ${p.note?" · "+esc(p.note):""}${p.closeReason?" · "+esc(p.closeReason):""}</small></span>
        ${editable&&p.state==="OPEN"?(Number(p.available)>0?svcButton("Выдать","wfServiceIssue",p.id):"")+button("Закрыть заявку","wfServicePartCancel",p.id):""}</div>`).join(""):"")+
      (r.canContact&&W.writable()?button("Записать звонок клиенту","wfServiceContact",id):"")+
      (r.status==="READY_FOR_PICKUP"&&!r.internal&&storeRole("SELLER","OWNER","MANAGER")&&W.writable()?button("Добавить выдачу в чек","wfIssueRepair",r.number,"pri"):"")+
      (r.history.length?"<details><summary>История ремонта</summary>"+tables(["Когда","Действие","Сотрудник","Комментарий"],r.history.map(h=>[
        dateDisplay(h.recordedAt),h.action==="TRANSITION"?W.stateLabel[h.data]||h.data:serviceLabels[h.action]||h.action,h.actor||"—",h.reason||"—"]))+"</details>":""));
  };
  ACT.wfServiceAssign=id=>{
    const r=currentService(id);if(!r)return;
    const options=[...(storeRole("OWNER","MANAGER")?[["","Не назначен"]]:[]),...r.masters.map(x=>[x.id,x.name])];
    W.drawer("Назначить мастера",'<form id="wfSvcAssign">'+field("Мастер",`<select name="masterId">${W.options(options,r.masterId||options[0]?.[0])}</select>`)+footer("Сохранить мастера")+'</form>');
    serviceForm("wfSvcAssign","assign",data=>({id,masterId:data.get("masterId")||null}),()=>ACT.wfRepairDetail(id));
  };
  ACT.wfServiceDiagnose=id=>{
    const r=currentService(id);if(!r)return;
    W.drawer("Диагностика",'<form id="wfSvcDiagnosis">'+field("Результат диагностики",`<textarea name="reason" required maxlength="2000">${esc(r.diagnosis||"")}</textarea>`)+
      footer("Сохранить результат")+'</form>');
    serviceForm("wfSvcDiagnosis","diagnose",data=>({id,reason:data.get("reason")}),()=>ACT.wfRepairDetail(id));
  };
  ACT.wfServiceStage=id=>{
    const r=currentService(id);if(!r)return;
    const choices=r.status==="AWAITING_APPROVAL"?[...new Set([...r.transitions,"AWAITING_APPROVAL"])]:r.transitions;
    W.drawer("Следующий этап · "+r.number,'<form id="wfSvcStage">'+field("Этап",`<select name="state" required>${W.options([["","Выберите этап"],...choices.map(s=>[s,
      s===r.status?"Обновить смету":W.stateLabel[s]||s])],"")}</select>`)+
      '<div id="wfSvcEstimate" hidden>'+field("Сумма сметы, ₽",`<input name="estimateRub" type="number" min="0" step=".01" value="${esc(r.estimate??"")}">`)+'</div>'+
      field("Комментарий",'<textarea name="reason" maxlength="500"></textarea>')+footer("Сохранить этап")+'</form>');
    const form=document.getElementById("wfSvcStage"),estimate=document.getElementById("wfSvcEstimate");
    form.elements.state.onchange=()=>{estimate.hidden=form.elements.state.value!=="AWAITING_APPROVAL";form.elements.estimateRub.disabled=estimate.hidden;form.elements.estimateRub.required=!estimate.hidden};
    form.elements.state.onchange();
    serviceForm("wfSvcStage","status",data=>({id,expected:r.status,...Object.fromEntries(data)}),()=>ACT.wfRepairDetail(id));
  };
  ACT.wfServiceApprove=id=>{
    const r=currentService(id);if(!r)return;
    W.drawer("Согласие на смету",'<form id="wfSvcApprove"><p>Смета '+money(r.estimate)+'. Зафиксируйте только уже полученное согласие клиента.</p>'+
      field("Как клиент согласился",'<textarea name="reason" maxlength="500" required></textarea>')+footer("Зафиксировать согласие")+'</form>');
    serviceForm("wfSvcApprove","approve",data=>({id,expected:r.estimate,reason:data.get("reason")}),()=>ACT.wfRepairDetail(id));
  };
  ACT.wfServiceFind=kind=>{
    const r=serviceCard;if(!r||r.store!==W.store()||!["labor","part"].includes(kind))return;
    servicePick={r,kind,rows:new Map()};
    W.drawer(kind==="part"?"Запчасть для ремонта":"Работа для ремонта",'<form id="wfSvcFind">'+
      field("Название, артикул или штрихкод",'<input type="search" name="q" required maxlength="160">')+footer("Найти")+'</form><div id="wfSvcFindRows"></div>'+
      button("Назад","wfRepairDetail",r.id));
    W.form(document.getElementById("wfSvcFind"),async data=>{
      const p=servicePick,out=document.getElementById("wfSvcFindRows"),rows=await W.read("serviceCatalog",{kind,q:data.get("q")});
      if(!out?.isConnected||p!==servicePick||r.store!==W.store())return;
      p.rows=new Map(rows.slice(0,50).map(x=>[x.id,x]));
      out.innerHTML=rows.length?rows.slice(0,50).map(x=>`<button class="wf-item" data-act="wfServicePick" data-id="${esc(x.id)}">
       <span><b>${esc(x.name)}</b>${kind==="part"?`<small>На складе «Запчасти» ${W.fmt(x.available)}</small>`:""}</span><strong>${money(x.price)}</strong></button>`).join(""):W.empty("Подходящих позиций нет");
    });
  };
  ACT.wfServicePick=variantId=>{
    const p=servicePick,x=p?.rows.get(variantId);if(!x||p.r.store!==W.store())return;
    const isPart=p.kind==="part";
    W.drawer(x.name,'<form id="wfSvcAdd">'+field("Количество",'<input type="number" name="qty" required min="1" max="100" value="1">')+
      (isPart?field("Комментарий",' <input name="reason" maxlength="500">')+"<p>Откроется заявка складу. Списание произойдёт только при выдаче запчасти.</p>":"")+
      footer(isPart?"Отправить заявку":"Добавить работу")+'</form>');
    serviceForm("wfSvcAdd",isPart?"request":"labor",data=>({id:p.r.id,variantId,...Object.fromEntries(data)}),()=>ACT.wfRepairDetail(p.r.id));
  };
  function serviceIssue(p,after){
    const max=Math.min(Number(p.available),Number(p.remaining));
    W.drawer("Запчасть · "+p.name,`<p>Осталось выдать ${W.fmt(p.remaining)} · доступно на складе ${W.fmt(p.available)}</p>`+
     (max>0?'<form id="wfSvcIssue">'+field("Фактически выдать",`<input type="number" name="qty" min="1" max="${esc(max)}" value="${esc(max)}" required>`)+
        footer("Списать в ремонт")+'</form>':W.empty("Оформите приёмку на склад «Запчасти»","wfReceive","Открыть приёмку")));
    if(max>0)serviceForm("wfSvcIssue","issue",data=>({partRequestId:p.id,qty:data.get("qty")}),after);
  }
  ACT.wfServiceIssue=id=>{
    const r=serviceCard,p=r?.parts.find(x=>x.id===id);if(!p||r.store!==W.store())return;
    serviceIssue(p,()=>ACT.wfRepairDetail(r.id));
  };
  ACT.wfServicePartCancel=id=>{
    const r=serviceCard;if(!r?.parts.some(p=>p.id===id&&p.state==="OPEN")||r.store!==W.store())return;
    W.drawer("Закрыть заявку",'<form id="wfSvcCancelPart"><p>Уже выданные запчасти останутся в наряде.</p>'+
      field("Причина",'<textarea name="reason" maxlength="500" required></textarea>')+footer("Закрыть остаток заявки")+'</form>');
    serviceForm("wfSvcCancelPart","cancel_part",data=>({partRequestId:id,reason:data.get("reason")}),()=>ACT.wfRepairDetail(r.id));
  };
  ACT.wfServiceContact=id=>{
    const r=currentService(id);if(!r)return;
    W.drawer("Связь с клиентом",`<p>${esc(r.customer)} · ${esc(r.phone||"Без телефона")}</p><form id="wfSvcContact">`+
      field("Результат",'<select name="outcome"><option value="REACHED">Клиенту сообщили</option><option value="NO_ANSWER">Не дозвонились</option></select>')+
      field("Комментарий",'<textarea name="reason" maxlength="500" required></textarea>')+footer("Записать звонок")+'</form>');
    serviceForm("wfSvcContact","contact",data=>({id,...Object.fromEntries(data)}),()=>ACT.wfRepairDetail(id));
  };
  ACT.wfServiceQueueItem=async id=>{
    const store=W.store(),[p]=await W.read("servicePartQueue",{id});if(store!==W.store()||!p)return;
    serviceIssue(p,()=>App.toast("Запчасть выдана в ремонт "+p.number));
  };
  ACT.wfServiceQueuePage=n=>{partQueuePage=Number(n);App.schedule()};
  function servicePartQueue(rows){
    return rows.length?'<section class="wf-panel">'+rows.slice(0,50).map(p=>`<button class="wf-item" data-act="wfServiceQueueItem" data-id="${esc(p.id)}">
      <span><b>${esc(p.name)}</b><small>${esc(p.number)} · нужно ${W.fmt(p.remaining)} · в наличии ${W.fmt(p.available)}</small></span></button>`).join("")+
      "</section>"+W.paging(rows,partQueuePage,"wfServiceQueuePage"):W.empty("Открытых заявок на запчасти нет");
  }
  let repairForm=null;
  function showRepairIntake(d){
    if(d.store!==W.store()||repairForm!==d)return;
    W.drawer("Принять устройство",`<form id="wfIntake"><p><b>${esc(d.customer.name)}</b> · ${esc(d.customer.phone||"")}</p>
      ${button("Сменить клиента","wfIntakeChangeClient")}${button("Карточка клиента","wfIntakeClientCard")}
      ${field("IMEI или серийный номер",`<input name="code" value="${esc(d.values.code||"")}"><output></output>`)}
      ${field("Устройство",`<input name="device" value="${esc(d.values.device||"")}" required>`)}
      ${field("Внешнее состояние",`<input name="condition" maxlength="500" value="${esc(d.values.condition||"")}">`)}
      ${field("Комплект",`<input name="kit" maxlength="500" value="${esc(d.values.kit||"")}">`)}
      ${field("Неисправность",`<textarea name="problem" required>${esc(d.values.problem||"")}</textarea>`)}${footer("Оформить приём")}</form>`);
    const form=document.querySelector("#wfIntake");W.checkCode(form.elements.code);
    form.addEventListener("input",()=>{d.values=Object.fromEntries(new FormData(form))});
    W.form(form,async data=>{
      if(d.store!==W.store())throw Error("Точка изменилась. Откройте приёмку заново");
      const {condition,kit,...fields}=Object.fromEntries(data);const payload={...fields,customerId:d.customer.id,checklist:{condition,kit}},fingerprint=JSON.stringify(payload);
      if(d.fingerprint&&d.fingerprint!==fingerprint)d.request=crypto.randomUUID();d.fingerprint=fingerprint;
      const r=await W.command("repair_intake",payload,d.request);
      if(d.store!==W.store())return;
      repairForm=null;App.closeModal();W.refresh();App.toast("Ремонт "+r.number+" принят");
    });
  }
  function chooseRepairClient(d){
    W.chooseClient({action:"Выбрать для ремонта",onPick:c=>{d.customer=c;showRepairIntake(d)}});
  }
  ACT.wfIntake=()=>{
    repairForm={store:W.store(),values:{},request:crypto.randomUUID()};chooseRepairClient(repairForm);
  };
  ACT.wfIntakeChangeClient=()=>{if(repairForm?.store===W.store())chooseRepairClient(repairForm)};
  ACT.wfIntakeBack=()=>{if(repairForm?.store===W.store())showRepairIntake(repairForm)};
  ACT.wfIntakeClientCard=async()=>{
    const d=repairForm;if(d?.store!==W.store())return;
    const c=await W.read("clientContext",{id:d.customer.id});
    if(d===repairForm&&d.store===W.store()&&c)W.clientDrawer(c,button("К приёмке ремонта","wfIntakeBack"));
  };
  W.wrap("repairs",{actions:()=>W.writable()?button("+ Принять устройство","wfIntake"):"",render:()=>`<div class="wf-screen"><div class="wf-toolbar">
    <input id="wfRepairQ" type="search" aria-label="Поиск ремонта" placeholder="Номер, устройство, клиент" value="${esc(repairQ)}"></div>
    ${W.content(W.data("serviceStages",{q:repairQ}),counts=>tabs([["","Все ремонты"],...serviceStages.map(k=>[k,(W.stateLabel[k]||k)+" · "+(counts[k]||0)])],repairStatus,"wfRepairState"))}
    ${W.content(repairList(),rs=>rs.length?`<div class="wf-panel">${rs.slice(0,50).map(r=>`<button class="wf-item" data-act="wfRepairDetail" data-id="${esc(r.id)}">
      <span><b>${esc(r.number)} · ${esc(r.device)}</b><small>${esc(r.customer)}</small></span>${W.badge(r.status)}</button>`).join("")}</div>`+
      W.paging(rs,repairPage,"wfRepairPage"):W.empty("Ремонтов по этому запросу нет",W.writable()?"wfIntake":"","Принять устройство"))}</div>`,
    after(){filteredInput("wfRepairQ",repairQ,v=>{repairQ=v;repairPage=0;App.schedule()})}});
  let preorderForm=null,preorderPage=0,preorderStore="";
  const preorderRole=()=>storeRole("OWNER","MANAGER","SELLER");
  const preorderGoods=rows=>rows.filter(v=>!v.awaitingApproval&&["SERIALIZED","BATCH_FIFO"].includes(v.tracking));
  function showPreorderForm(d){
    if(d.store!==W.store()||d!==preorderForm)return;
    W.drawer("Новый предзаказ",`<p><b>${esc(d.customer.name)}</b> · ${esc(d.customer.phone||"")}</p>
      ${button("Сменить клиента","wfPreorderChangeClient")}${button("Карточка клиента","wfPreorderClientCard")}`+
      (d.product?`<p><b>${esc(d.product.name)}</b> · ${money(d.product.retailPrice)} за ед.</p>`:"<p>Выберите товар из каталога.</p>")+
      button(d.product?"Сменить товар":"Выбрать товар","wfPreorderFindProduct")+
      `<form id="wfPreorderCreate">
      ${field("Количество",`<input name="quantity" type="number" min="1" max="100" step="1" required value="${esc(d.values.quantity||"1")}">`)}
      ${field("Ожидаемая дата",`<input name="dueDate" type="date" value="${esc(d.values.dueDate||"")}">`)}
      ${field("Комментарий",`<textarea name="note" maxlength="500">${esc(d.values.note||"")}</textarea>`)}
      <p>Создание предзаказа не принимает оплату и не резервирует товар.</p>
      <p data-error role="alert"></p><button class="btn pri" type="submit" ${d.product?"":"disabled"}>Создать предзаказ</button></form>`);
    const form=document.getElementById("wfPreorderCreate");
    form.addEventListener("input",()=>{d.values=Object.fromEntries(new FormData(form))});
    W.form(form,async data=>{
      if(d.store!==W.store()||d!==preorderForm||!d.product)throw Error("Откройте предзаказ заново");
      const p={...Object.fromEntries(data),customerId:d.customer.id,variantId:d.product.id,expectedPrice:d.product.retailPrice};
      const fingerprint=JSON.stringify(p);if(d.previous&&d.previous!==fingerprint)d.request=crypto.randomUUID();d.previous=fingerprint;
      const r=await W.call("icase_preorder_create",{p_store:d.store,p,p_request:d.request});
      if(d.store!==W.store())return;
      preorderForm=null;preorderPage=0;W.refresh();App.toast("Предзаказ "+r.number+" создан");
      App.closeModal();await ACT.wfPreorderDetail(r.id);
    });
  }
  const pickPreorderClient=d=>W.chooseClient({action:"Выбрать для предзаказа",onPick:c=>{d.customer=c;showPreorderForm(d)}});
  ACT.wfPreorderNew=()=>{
    if(!preorderRole()||!W.writable())return;
    preorderForm={store:W.store(),values:{},request:crypto.randomUUID()};pickPreorderClient(preorderForm);
  };
  ACT.wfPreorderChangeClient=()=>{if(preorderForm?.store===W.store())pickPreorderClient(preorderForm)};
  ACT.wfPreorderBack=()=>{if(preorderForm?.store===W.store())showPreorderForm(preorderForm)};
  ACT.wfPreorderClientCard=async()=>{
    const d=preorderForm;if(d?.store!==W.store())return;
    const c=await W.read("clientContext",{id:d.customer.id});
    if(d===preorderForm&&d.store===W.store()&&c)W.clientDrawer(c,button("К предзаказу","wfPreorderBack"));
  };
  ACT.wfPreorderFindProduct=()=>{
    const d=preorderForm;if(d?.store!==W.store())return;
    W.drawer("Товар для предзаказа",'<form id="wfPreorderSearch">'+field("Название, артикул или штрихкод",'<input type="search" name="q" required maxlength="160">')+
     footer("Найти товар")+'</form><div id="wfPreorderResults"></div>'+button("Назад","wfPreorderBack"));
    W.form(document.getElementById("wfPreorderSearch"),async data=>{
      const q=String(data.get("q")||"").trim();if(!q)throw Error("Введите название, артикул или штрихкод");
      const rows=preorderGoods(await W.read("catalog",{q})),out=document.getElementById("wfPreorderResults");
      if(!out||d!==preorderForm||d.store!==W.store())return;
      out.innerHTML=rows.length?rows.slice(0,50).map(r=>`<button type="button" class="wf-item" data-act="wfPreorderPick" data-id="${esc(r.id)}"><span>${esc(r.name)}</span><strong>${money(r.retailPrice)}</strong></button>`).join(""):
        W.empty("Подходящих товаров не найдено");
    });
  };
  ACT.wfPreorderPick=async id=>{
    const d=preorderForm;if(d?.store!==W.store())return;
    const [v]=preorderGoods(await W.read("catalog",{id}));
    if(!v||d!==preorderForm||d.store!==W.store())return;
    d.product=v;showPreorderForm(d);
  };
  const dateOnly=d=>d?d.split("-").reverse().join("."):"—";
  const prepayKinds={KKT_CASH:["CASH","Наличные"],ACQUIRING:["ACQUIRING","Терминал"],SBP:["SBP","СБП"],BANK_ACCOUNT:["TRANSFER","Перевод"]};
  const readPreorderStatus=(id,store=W.store())=>W.call("icase_preorder_status",{p_store:store,p_order:id});
  const advanceKey=id=>W.key("preorder-advance/"+id);
  const advanceBusy=new Set();
  function pendingPreorderAdvance(id){
    try{return JSON.parse(localStorage.getItem(advanceKey(id))||"null")}catch{return null}
  }
  async function postPreorderAdvance(id,payment){
    const store=W.store(),key=advanceKey(id);
    if(advanceBusy.has(key))throw Error("Аванс уже проводится");
    let record=pendingPreorderAdvance(id);
    if(record&&payment&&JSON.stringify(record.p.payment)!==JSON.stringify(payment))
      throw Error("Сначала проверьте результат предыдущего аванса");
    if(!record){
      if(!payment)throw Error("Нет незавершённого аванса для проверки");
      record={request:crypto.randomUUID(),p:{id,payment}};
      try{localStorage.setItem(key,JSON.stringify(record))}catch{throw Error("Не удалось сохранить номер операции. Проверьте свободное место в браузере")}
    }
    advanceBusy.add(key);
    try{
      const r=await W.call("icase_preorder_lifecycle",{p_store:store,p_action:"advance",p:record.p,p_request:record.request});
      localStorage.removeItem(key);
      if(store===W.store()){
        App.closeModal();W.refresh();
        App.toast("Аванс учтён · "+r.number);await ACT.wfPreorderDetail(id);
      }
    }catch(e){if(e.uncertain===false)localStorage.removeItem(key);throw e}
    finally{advanceBusy.delete(key)}
  }
  ACT.wfPreorderRetryAdvance=id=>postPreorderAdvance(id);
  ACT.wfPreorderAdvance=async id=>{
    if(pendingPreorderAdvance(id))return postPreorderAdvance(id);
    const store=W.store(),[d,ctx]=await Promise.all([readPreorderStatus(id,store),W.read("context")]);
    if(store!==W.store())return;
    if(!d.managed||!d.canEdit||!d.active||Number(d.due)<=0)throw Error("Для этого предзаказа аванс недоступен");
    if(!ctx.shift)throw Error("Откройте смену в кассе перед внесением аванса");
    const wallets=ctx.wallets.filter(w=>prepayKinds[w.kind]);
    if(!wallets.length)throw Error("У точки нет настроенного способа оплаты");
    W.drawer("Аванс · "+d.number,`<p>Остаток к оплате · ${money(d.due)}</p><form id="wfPreorderAdvance">
      ${field("Сумма аванса, ₽",`<input type="number" name="amount" min=".01" max="${esc(d.due)}" step=".01" inputmode="decimal" required>`)}
      ${field("Способ оплаты и счёт",`<select name="walletId" required>${W.options(wallets.map(w=>[w.id,prepayKinds[w.kind][1]+" · "+w.name]),"")}</select>`)}
      <label class="wf-check"><input name="confirmed" type="checkbox" required> Оплата получена</label>
      <p>CRM отражает уже полученную оплату, но не запускает терминал и не переводит деньги.</p>${footer("Учесть аванс")}</form>`+
      button("Назад","wfPreorderDetail",id));
    W.form(document.getElementById("wfPreorderAdvance"),async data=>{
      if(store!==W.store())throw Error("Точка изменилась. Откройте предзаказ заново");
      const w=wallets.find(w=>w.id===data.get("walletId"));
      if(!w||!data.has("confirmed"))throw Error("Подтвердите фактически полученную оплату");
      return postPreorderAdvance(id,{method:prepayKinds[w.kind][0],walletId:w.id,amount:String(data.get("amount"))});
    });
  };
  function preorderReserveForm(formId,store,id,action,payload,message){
    let request=crypto.randomUUID(),previous="";
    W.form(document.getElementById(formId),async data=>{
      if(store!==W.store())throw Error("Точка изменилась. Откройте предзаказ заново");
      const p={id,...payload(data)},next=JSON.stringify(p);
      if(previous&&previous!==next)request=crypto.randomUUID();previous=next;
      await W.call("icase_preorder_lifecycle",{p_store:store,p_action:action,p,p_request:request});
      if(store!==W.store())return;
      App.closeModal();W.refresh();App.toast(message);await ACT.wfPreorderDetail(id);
    });
  }
  ACT.wfPreorderReserve=async id=>{
    const store=W.store(),d=await readPreorderStatus(id,store);
    if(store!==W.store())return;
    if(!d.managed||!d.active||!d.canEdit)throw Error("Резерв для этого предзаказа недоступен");
    const serials=d.lines.filter(l=>l.serial);
    W.drawer("Резерв · "+d.number,`<form id="wfPreorderReserve"><p>Резерв действует ${Number(d.paid)>0?"два часа":"15 минут"}. Он убирает товар из свободного остатка этой точки.</p>`+
      serials.map((l,i)=>field(l.name+" · экземпляр "+(i+1),`<input name="${esc(l.id)}" value="${esc(l.code||"")}" maxlength="100" autocomplete="off" required>`)+
        button("Сканировать","wfPreorderReserveScan",l.id)).join("")+
      footer(d.held.ready?"Продлить резерв":"Поставить в резерв")+"</form>"+button("Назад","wfPreorderDetail",id));
    preorderReserveForm("wfPreorderReserve",store,id,"reserve",data=>({scans:Object.fromEntries(data)}),"Резерв сохранён");
  };
  ACT.wfPreorderReserveScan=name=>App.scan({title:"Код экземпляра для резерва",onCode:code=>{
    const input=document.getElementById("wfPreorderReserve")?.elements.namedItem(name);if(input)input.value=code;
    return false;
  }});
  ACT.wfPreorderRelease=async id=>{
    const store=W.store(),d=await readPreorderStatus(id,store);
    if(store!==W.store())return;
    if(!d.managed||!d.active||!d.canEdit)throw Error("Резерв для этого предзаказа недоступен");
    W.drawer("Снять резерв · "+d.number,'<form id="wfPreorderRelease"><p>Товар вернётся в свободный остаток. Аванс останется у предзаказа.</p>'+
      footer("Снять резерв")+'</form>'+button("Назад","wfPreorderDetail",id));
    preorderReserveForm("wfPreorderRelease",store,id,"release",()=>({}),"Резерв снят");
  };
  const readCancellation=(id,store=W.store())=>W.call("icase_preorder_cancellation_status",{p_store:store,p_order:id});
  const refundLabels={CASH:"Наличные",ACQUIRING:"Терминал",SBP:"СБП",TRANSFER:"Перевод"};
  const refundKey=(id,advance)=>W.key("preorder-refund/"+id+"/"+advance);
  const refundBusy=new Set();
  let refundView=null;
  function refundPending(id,advance){try{return JSON.parse(localStorage.getItem(refundKey(id,advance))||"null")}catch{return null}}
  function refundForm(formId,action,store,payload,after){
    let request=crypto.randomUUID(),prior="";
    W.form(document.getElementById(formId),async data=>{
      if(store!==W.store())throw Error("Точка изменилась. Откройте операцию заново");
      const p=payload(data),body=JSON.stringify(p);
      if(prior&&prior!==body)request=crypto.randomUUID();prior=body;
      const result=await W.call("icase_preorder_advance_refund",{p_store:store,p_action:action,p,p_request:request});
      if(store!==W.store())return;
      App.closeModal();W.refresh();await after(result);
    });
  }
  ACT.wfPreorderRefundStart=id=>{
    const store=W.store();
    W.drawer("Начать возврат аванса",'<form id="wfPreorderRefundStart"><p>Предзаказ исчезнет из выдачи. Новые оплаты и резервы будут недоступны до завершения разбора.</p>'+
      field("Причина отмены",'<textarea name="reason" maxlength="500" required></textarea>')+footer("Начать возврат")+'</form>'+button("Назад","wfPreorderDetail",id));
    refundForm("wfPreorderRefundStart","start",store,data=>({id,reason:data.get("reason")}),()=>ACT.wfPreorderRefundCase(id));
  };
  ACT.wfPreorderRefundCase=async id=>{
    const store=W.store(),r=await readCancellation(id,store);if(store!==W.store())return;
    if(!r.id)return ACT.wfPreorderDetail(id);
    refundView={...r,order:id,store};
    const isOpen=r.state==="OPEN";
    W.drawer(isOpen?"Возврат аванса":"Возврат завершён",`<p>Причина: ${esc(r.reason)}</p><p>Осталось вернуть · ${money(r.left)}</p>`+
      r.rows.map(x=>{
        const pending=refundPending(id,x.id);
        return `<div class="wf-item"><span><b>${esc(x.number)} · ${money(x.amountRub)}</b><small>${esc(refundLabels[x.method]||x.method)}
          ${x.wallet?" · "+esc(x.wallet):""}</small>${!x.refundReceipt&&!x.sourceReady?"<small>Нужна сверка исходного счёта</small>":""}</span>
          ${pending?button("Проверить результат","wfPreorderRefundRetry",x.id):x.refundReceipt?button(x.refundNumber,"wfReceipt",x.refundReceipt):
            (x.canApprove?button("Согласовать","wfPreorderRefundApprove",x.id):"")+
            (x.canRecord?button("Учесть выплату","wfPreorderRefundRecord",x.id):!x.canApprove&&x.method==="CASH"?"<small>Требуется согласование</small>":"")}</div>`;
      }).join("")+
      (r.canAbort?button("Закрыть заявку без выплат","wfPreorderRefundAbort",id):"")+(isOpen?button("Обновить","wfPreorderRefundCase",id):"")+button("К предзаказу","wfPreorderDetail",id));
  };
  ACT.wfPreorderRefundAbort=id=>{
    const r=refundView;if(r?.order!==id||r.store!==W.store()||!r.canAbort)return;
    W.drawer("Закрыть заявку без выплат",'<form id="wfPreorderRefundAbort">'+field("Причина",'<textarea name="reason" maxlength="500" required></textarea>')+
      '<label class="wf-check"><input name="noPayment" type="checkbox" required> Возвратов клиенту не было</label>'+footer("Вернуть предзаказ в работу")+'</form>');
    refundForm("wfPreorderRefundAbort","abort",r.store,data=>({id,caseId:r.id,reason:data.get("reason"),noPaymentMade:data.has("noPayment")}),()=>ACT.wfPreorderDetail(id));
  };
  ACT.wfPreorderRefundApprove=advanceId=>{
    const r=refundView,x=r?.rows.find(l=>l.id===advanceId);
    if(!x?.canApprove||r.store!==W.store())return;
    W.drawer("Согласовать возврат наличными",'<form id="wfPreorderRefundApprove"><p>Аванс '+esc(x.number)+' · '+money(x.amountRub)+
      '. После согласования выплату отражает другой сотрудник.</p>'+footer("Согласовать на 10 минут")+'</form>'+button("Назад","wfPreorderRefundCase",r.order));
    refundForm("wfPreorderRefundApprove","approve",r.store,()=>({id:r.order,caseId:r.id,advanceId}),()=>ACT.wfPreorderRefundCase(r.order));
  };
  async function sendRecordedRefund(r,advanceId,p){
    const key=refundKey(r.order,advanceId);
    if(r.store!==W.store())throw Error("Точка изменилась. Откройте возврат заново");
    if(refundBusy.has(key))throw Error("Возврат уже проводится");
    let record=refundPending(r.order,advanceId);
    if(!record){
      if(!p)throw Error("Нет незавершённого возврата");
      record={id:crypto.randomUUID(),p};
      try{localStorage.setItem(key,JSON.stringify(record))}catch{throw Error("Не удалось сохранить операцию для безопасного повтора")}
    }
    refundBusy.add(key);
    let result;
    try{
      result=await W.call("icase_preorder_advance_refund",{p_store:r.store,p_action:"record",p:record.p,p_request:record.id});
      localStorage.removeItem(key);
    }catch(e){if(e.uncertain===false)localStorage.removeItem(key);throw e}
    finally{refundBusy.delete(key)}
    if(r.store!==W.store())return;
    App.closeModal();W.refresh();App.toast("Возврат учтён · "+result.number);await ACT.wfPreorderRefundCase(r.order);
  }
  ACT.wfPreorderRefundRetry=advanceId=>refundView&&sendRecordedRefund(refundView,advanceId);
  ACT.wfPreorderRefundRecord=advanceId=>{
    const r=refundView,x=r?.rows.find(l=>l.id===advanceId);
    if(!x||r.store!==W.store())return;
    if(refundPending(r.order,advanceId))return sendRecordedRefund(r,advanceId);
    if(!x.canRecord)return;
    const cash=x.method==="CASH",note=cash?"Приложите подтверждение выплаты.":"Введите номер операции, выполненной на исходном способе оплаты. CRM не запускает возврат денег.";
    W.drawer("Учесть возврат · "+x.number,`<p>${esc(refundLabels[x.method]||x.method)} · ${money(x.amountRub)}</p><p>${note}</p><form id="wfPreorderRefundRecord">`+
      (cash?field("Подтверждение выплаты (JPEG или PNG)",'<input name="statement" type="file" accept="image/jpeg,image/png" required>'):
        field("Номер выполненной операции",'<input name="reference" maxlength="120" autocomplete="off" required>'))+
      '<label class="wf-check"><input name="confirm" type="checkbox" required> Деньги уже возвращены клиенту</label>'+
      footer("Учесть возврат")+'</form>'+button("Назад","wfPreorderRefundCase",r.order));
    let memo;
    W.form(document.getElementById("wfPreorderRefundRecord"),async data=>{
      if(r.store!==W.store())throw Error("Точка изменилась. Откройте возврат заново");
      if(refundPending(r.order,advanceId))return sendRecordedRefund(r,advanceId);
      const p={id:r.order,caseId:r.id,advanceId,confirm:data.has("confirm")};
      if(cash){
        const file=data.get("statement"),ext=({"image/jpeg":"jpg","image/png":"png"})[file?.type];
        if(!ext||!file.size||file.size>15728640)throw Error("Загрузите JPEG или PNG до 15 МБ");
        const fingerprint=[file.name,file.size,file.lastModified,file.type].join("/");
        if(!memo||memo.fingerprint!==fingerprint){
          const objectKey=[r.store,r.customerId,App.me.id,crypto.randomUUID()+"."+ext].join("/");
          memo={fingerprint,objectKey,request:crypto.randomUUID()};
        }
        if(!memo.uploaded){
          const fileResult=await App.sb.storage.from("icase-workflow-evidence").upload(memo.objectKey,file,{upsert:false,contentType:file.type});
          if(fileResult.error&&String(fileResult.error.statusCode)!=="409")throw Error("Не удалось загрузить подтверждение: "+fileResult.error.message);
          memo.uploaded=true;
        }
        if(r.store!==W.store())throw Error("Точка изменилась");
        if(!memo.id)memo.id=(await W.command("evidence",{customerId:r.customerId,kind:"return_statement",objectKey:memo.objectKey},memo.request)).evidenceId;
        p.statementId=memo.id;
      }else p.reference=String(data.get("reference")||"").trim();
      return sendRecordedRefund(r,advanceId,p);
    });
  };
  ACT.wfPreorderDetail=async id=>{
    const store=W.store(),[d,f,cancel]=await Promise.all([W.read("clientPreorderDetail",{id}),readPreorderStatus(id,store),readCancellation(id,store)]);
    if(store!==W.store())return;
    const held=f.held,pending=pendingPreorderAdvance(id);
    const status=cancel.state==="OPEN"?"Возврат аванса":f.managed&&f.active?held.ready?"В резерве":held.hasAssignments?"Резерв истёк или неполный":"Ожидается":W.orderLabel[d.state]||d.state;
    W.drawer("Предзаказ "+d.number,`<dl class="wf-dl"><dt>Статус</dt><dd>${esc(status)}</dd>
      <dt>Клиент</dt><dd>${esc(d.customer||"—")}</dd><dt>Ожидаемая дата</dt><dd>${esc(dateOnly(d.dueDate))}</dd>
      <dt>Сумма</dt><dd>${money(d.total)}</dd><dt>Учтён аванс</dt><dd>${money(cancel.id?cancel.rows.reduce((n,x)=>n+Number(x.amountRub),0):f.paid)}</dd>
      ${cancel.state==="OPEN"?`<dt>Осталось вернуть</dt><dd>${money(cancel.left)}</dd>`:f.active?`<dt>Осталось оплатить</dt><dd>${money(f.due)}</dd>`:""}${f.active&&held.ready&&held.until?`<dt>Резерв до</dt><dd>${esc(dateDisplay(held.until))}</dd>`:""}</dl>`+
      (pending?button("Проверить результат аванса","wfPreorderRetryAdvance",id,"pri"):"")+
      (f.managed&&f.active&&f.canEdit&&cancel.state!=="OPEN"?
        (!pending&&Number(f.due)>0?button("Внести аванс","wfPreorderAdvance",id):"")+
        button(held.ready?"Продлить резерв":"Поставить в резерв","wfPreorderReserve",id)+
        (held.hasAssignments?button("Снять резерв","wfPreorderRelease",id):"")+
        (held.ready&&!pending?button("Добавить выдачу в чек","wfIssuePreorder",d.number,"pri"):""):"")+
      (d.customerId?button("Карточка клиента","wfClientById",d.customerId):"")+
      tables(["Товар","Количество","Цена за единицу"],d.lines.map(x=>[x.name,W.fmt(x.quantity),money(x.price)]))+
      (f.advances.length?"<h3>Авансы</h3>"+f.advances.map(a=>button(a.number+" · "+money(a.amount),"wfReceipt",a.receiptId)).join(""):"")+
      (d.note?`<p>${esc(d.note)}</p>`:"")+(d.cancelReason?`<p>Причина отмены: ${esc(d.cancelReason)}</p>`:"")+
      (cancel.id?button(cancel.state==="OPEN"?"Открыть возврат аванса":"Документы возврата","wfPreorderRefundCase",id,"pri"):
        !pending&&cancel.canStart?button("Отменить с возвратом","wfPreorderRefundStart",id):"")+
      (d.canCancel&&!pending&&W.writable()&&cancel.state!=="OPEN"?button("Отменить предзаказ","wfPreorderCancel",id):""));
  };
  ACT.wfPreorderCancel=id=>{
    const store=W.store();let request=crypto.randomUUID(),previous="";
    W.drawer("Отменить предзаказ",'<form id="wfPreorderCancel"><p>Отмена уберёт потребность из закупок. Деньги и остатки не изменятся.</p>'+
      field("Причина отмены",'<textarea maxlength="500" name="reason" required></textarea>')+footer("Подтвердить отмену")+'</form>');
    W.form(document.getElementById("wfPreorderCancel"),async data=>{
      if(W.store()!==store)throw Error("Точка изменилась. Откройте предзаказ заново");
      const reason=String(data.get("reason")||"").trim();
      if(previous&&previous!==reason)request=crypto.randomUUID();previous=reason;
      await W.call("icase_preorder_cancel",{p_store:store,p:{id,reason},p_request:request});
      if(W.store()!==store)return;
      App.closeModal();W.refresh();App.toast("Предзаказ отменён");await ACT.wfPreorderDetail(id);
    });
  };
  ACT.wfPreorderPage=n=>{preorderPage=Number(n);App.schedule()};
  const legacyPreorders=App.VIEWS.preorders;
  if(legacyPreorders)W.wrap("preorders",{
    actions:()=>preorderRole()&&W.writable()?button("+ Предзаказ","wfPreorderNew","","pri"):"",
    render(){
      if(!preorderRole())return W.empty("Предзаказы доступны сотрудникам торгового зала");
      if(preorderStore!==W.store()){preorderStore=W.store();preorderPage=0}
      return `<div class="wf-screen">${W.content(W.data("clientPreorders",{offset:preorderPage}),rows=>rows.length?
        '<section class="wf-panel">'+rows.slice(0,50).map(o=>`<button class="wf-item" data-act="wfPreorderDetail" data-id="${esc(o.id)}">
         <span><b>${esc(o.number)} · ${esc(o.customer||"—")}</b><small>${esc(o.refundOpen?"Возврат аванса":W.orderLabel[o.state]||o.state)}${o.dueDate?" · "+esc(dateOnly(o.dueDate)):""}</small></span><strong>${money(o.total)}</strong></button>`).join("")+"</section>"+W.paging(rows,preorderPage,"wfPreorderPage"):
         W.empty("Предзаказов нового учёта пока нет",W.writable()?"wfPreorderNew":"","+ Предзаказ"))}
       <details><summary>Предзаказы прежнего учёта</summary>${legacyPreorders.render.call(legacyPreorders)}</details></div>`;
    },
    after:()=>legacyPreorders.after?.call(legacyPreorders)
  });
  let finTab="pulse",exclude=true,from="",to="",finPoint="",finAnchor="";
  const finTabs=[["pulse","Пульс дня"],["pnl","P&L"],["cash","Деньги"],["calendar","Календарь"],["goods","Товары"],["team","Команда и клиенты"]];
  const finViews={pulse:"managementPulse",pnl:"managementPnl",cash:"managementCash",calendar:"calendarForecast",goods:"managementGoods",team:"managementTeam"};
  ACT.wfFinTab=t=>{if(finViews[t]){finTab=t;App.schedule()}};
  const metrics=rows=>`<dl class="wf-metrics">${rows.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd data-measure="${/^-?[\d\s,.]+(?:\s*(?:₽|RUB|USD|EUR|%))?$/.test(String(v))?"number":"text"}">${esc(v)}</dd></div>`).join("")}</dl>`;
  const day=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:W.context.zone}).format(new Date());
  const ruDay=v=>v?.split("-").reverse().join(".")||"—";
  const fmtCurrency=(n,c)=>n==null?"—":c==="RUB"?money(n):new Intl.NumberFormat("ru-RU",{maximumFractionDigits:6}).format(Number(n))+" "+c;
  const numCss=' style="text-align:right;font-variant-numeric:tabular-nums"';
  function finTable(head,rows,numbers=[]){
    return `<table class="wf-table"><thead><tr>${head.map((h,i)=>`<th${numbers.includes(i)?numCss:""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>
      ${rows.map(row=>`<tr>${row.map((x,i)=>`<td data-label="${esc(head[i])}"${numbers.includes(i)?numCss:""}>${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }
  const finSection=(title,content)=>'<section class="wf-panel"><h2>'+esc(title)+'</h2>'+content+'</section>';
  const truncated=(count,noun)=>count>100?'<p class="muted">Показано 100 из '+esc(count)+' '+esc(noun)+'. Уточните период или точку.</p>':"";
  ACT.wfFinFilters=()=>{
    const store=W.store(),today=day();
    const calendar=finTab==="calendar";
    W.drawer(calendar?"Данные календаря":"Период и данные",`<form id="wfFinFilters">${calendar?"":`<div class="wf-pair">${field("Начало",`<input name="from" type="date" value="${esc(from||today)}" required>`)}
      ${field("Конец",`<input name="to" type="date" value="${esc(to||today)}" required>`)}</div>`}
      <label class="wf-check"><input name="exclude" type="checkbox" ${exclude?"checked":""}> Не включать тестовые данные</label>${footer("Применить")}</form>`);
    W.form(document.getElementById("wfFinFilters"),data=>{
      if(store!==W.store())throw Error("Точка изменилась");
      if(!calendar){const a=data.get("from"),b=data.get("to");if(b<a||(Date.parse(b)-Date.parse(a))/86400000>366)throw Error("Выберите период до одного года");from=a;to=b}
      exclude=data.has("exclude");calPage=0;App.closeModal();App.schedule();
    });
  };
  const cashNames={KKT_CASH:"Касса",SAFE_CASH:"Сейф",BANK_ACCOUNT:"Расчётный счёт",ACQUIRING:"Эквайринг",SBP:"СБП",CRYPTO_USD:"Криптосчёт"};
  function managementPulse(r){
    if(!r.points.length)return W.empty("Нет точек с данными для этого фильтра");
    return r.totals.map(x=>finSection("Остатки · "+x.currency,metrics([
       ["Наличные",fmtCurrency(x.cash,x.currency)],["Остальные счета",fmtCurrency(x.noncash,x.currency)],["Счетов с минусом",x.negative]
     ]))).join("")+r.points.map(p=>finSection(p.name,metrics([
       ["Смена",p.openShift?"Открыта":"Закрыта"],["Готовые ремонты ждут больше двух дней",p.lateRepairs],
       ["Позиций ниже минимума",p.lowStock],["Последняя сверка",p.lastCount?.counted==null?"Нет фактического пересчёта":money(p.lastCount.difference)]
     ])+(p.wallets.length?finTable(["Счёт","Тип","По учёту"],p.wallets.map(w=>[w.name,cashNames[w.kind]||w.kind,fmtCurrency(w.balance,w.currency)]),[2]):
       W.empty("Активных счетов нет")))).join("")+"<p>Фактическая сверка берётся из последней закрытой смены. Остатки по счетам показаны по учёту на текущий момент.</p>";
  }
  function managementPnl(r){
    return metrics([["Выручка после возвратов",money(r.revenue)],["Возвраты",money(r.returns)],["Себестоимость продаж",money(r.cost)],
      ["Валовая прибыль",money(r.gross)],["Учтённые расходы",money(r.expenses)],["Результат по учёту",money(r.net)]])+
      finSection("По точкам",finTable(["Точка","Выручка","Валовая прибыль","Расходы","Результат"],
       r.points.map(p=>[p.name,money(p.revenue),money(p.gross),money(p.expenses),money(p.net)]),[1,2,3,4]))+
      (r.reasons.length?finSection("Расходы по основаниям",finTable(["Основание","Сумма"],r.reasons.map(x=>[x.reason,money(x.amount)]),[1])):"")+
      "<p>Это результат по проведённым документам. Авансы, перемещения между счетами и расходы без однозначной привязки к точке не входят в расчёт.</p>";
  }
  function managementCash(r){
    return metrics([["Закрытых смен",r.closureCount],["С расхождением",r.varianceCount],["Без пересчёта",r.missingCount]])+
     finSection("Движение по счетам за период",r.totals.length?finTable(["Валюта","Поступило","Выбыло","Изменение"],
       r.totals.map(x=>[x.currency,fmtCurrency(x.inflow,x.currency),fmtCurrency(x.outflow,x.currency),fmtCurrency(x.net,x.currency)]),[1,2,3]):
       W.empty("Движений за этот период нет"))+
     finSection("Сверка закрытых смен",r.closures.length?truncated(r.closureCount,"смен")+finTable(["Точка","Дата","Сотрудник","По учёту","Факт","Разница","Причина"],
       r.closures.map(x=>[x.point,dateDisplay(x.closedAt,x.zone),x.cashier||"—",fmtCurrency(x.expected,"RUB"),fmtCurrency(x.counted,"RUB"),fmtCurrency(x.difference,"RUB"),x.note||"—"]),[3,4,5]):
       W.empty("Закрытых смен за этот период нет"))+
     (r.days.length?finSection("По дням и точкам",truncated(r.dayCount,"строк")+finTable(["День","Точка","Поступило","Выбыло","Изменение"],
       r.days.map(x=>[ruDay(x.day),x.point,fmtCurrency(x.inflow,x.currency),fmtCurrency(x.outflow,x.currency),fmtCurrency(x.net,x.currency)]),[2,3,4])):"")+
      "<p>Переводы между счетами входят в оборот, но не в выручку. Валюты не складываются. Здесь только фактические движения, без прогноза.</p>";
  }
  function managementGoods(r){
    return finSection("ABC по валовой прибыли",r.goods.length?truncated(r.goodsCount,"позиций")+finTable(["Товар","Выручка","Маржа","ABC"],
      r.goods.map(x=>[x.name,money(x.revenue),money(x.profit),x.class]),[1,2]):W.empty("Продаж товаров за период нет","wfFinFilters","Выбрать период"))+
      (r.categories.length?finSection("Маржа по категориям",finTable(["Категория","Выручка","Маржа"],
        r.categories.map(c=>[c.category,money(c.revenue),money(c.profit)]),[1,2])):"")+
      finSection("Без движения более 60 дней",r.ageing.length?finTable(["Точка","Товар","Остаток","Сумма в запасах"],
        r.ageing.map(x=>[x.point,x.name,qtyText(x.quantity),money(x.investment)]),[2,3]):W.empty("Таких остатков сейчас нет"));
  }
  function managementTeam(r){
    return metrics([["Чеков с клиентом",r.linked+" из "+r.receipts],["Клиентов",r.clients],["Повторные клиенты",r.repeatCustomers]])+
      (r.team.length?finSection("По сотрудникам и точкам",finTable(["Сотрудник","Точка","Чеки","Выручка","Маржа"],
        r.team.map(x=>[x.name,x.point,x.receipts,money(x.revenue),money(x.profit)]),[2,3,4])):W.empty("Продаж по сотрудникам за период нет"));
  }
  let calSpan=30,calWallet="",calStatus="open",calPage=0,calWallets=[],calChartRows=new Map(),calPlan=null,calFactRows=new Map(),calBusy=false;
  const calKey=()=>W.key("calendar-create");
  const calPending=()=>{try{return JSON.parse(localStorage.getItem(calKey())||"null")}catch{return null}};
  const calStep=c=>c==="USDT"?"0.000001":"0.01";
  const calDirection=d=>d==="IN"?"Поступление":"Выплата";
  const calSign=(d,n,c)=>(d==="IN"?"+":"−")+fmtCurrency(n,c);
  const calStatusLabel=r=>r.cancelledAt?"Отменён":Number(r.remaining)===0?"Совпало с фактом":
    r.dueDate<r.today?"Просрочен":Number(r.matched)>0?"Частично связан":"Запланирован";
  const calDo=(store,action,p,request)=>W.call("icase_calendar_command",{p_store:store,p_action:action,p,p_request:request});
  ACT.wfCalPage=n=>{calPage=Number(n);App.schedule()};
  function calendarForm(id,store,action,body,after){
    const anchor=W.store();let request=crypto.randomUUID(),prior="";
    W.form(document.getElementById(id),async data=>{
      if(W.store()!==anchor)throw Error("Точка изменилась. Откройте форму заново");
      const p=body(data),fingerprint=JSON.stringify(p);
      if(prior&&prior!==fingerprint)request=crypto.randomUUID();prior=fingerprint;
      await calDo(store,action,p,request);
      if(W.store()!==anchor)return;
      App.closeModal();W.refresh();await after();
    });
  }
  async function sendCalendarCreate(w,p){
    if(calBusy)throw Error("Платёж уже создаётся");
    const anchor=W.store(),key=calKey();
    let entry=calPending();
    if(entry&&p&&JSON.stringify(p)!==JSON.stringify(entry.p))throw Error("Сначала проверьте результат сохранения");
    if(!entry){
      if(!p||!w)throw Error("Нет незавершённого создания");
      entry={store:w.storeId,request:crypto.randomUUID(),p};
      try{localStorage.setItem(key,JSON.stringify(entry))}catch{throw Error("Не удалось сохранить номер операции в браузере")}
    }
    calBusy=true;let result;
    try{
      result=await calDo(entry.store,"create",entry.p,entry.request);
      localStorage.removeItem(key);
    }catch(e){if(e.uncertain===false)localStorage.removeItem(key);throw e}
    finally{calBusy=false}
    if(W.store()!==anchor)return;
    App.closeModal();W.refresh();App.toast("Платёж запланирован");await ACT.wfCalOpen(result.id);
  }
  ACT.wfCalRetry=()=>sendCalendarCreate();
  const planFields=(p={},c="RUB")=>field("Назначение платежа",`<input name="title" maxlength="160" required value="${esc(p.title||"")}">`)+
    '<div class="wf-pair">'+field("Дата",`<input name="dueDate" type="date" value="${esc(p.dueDate||day())}" required>`)+
    field("Сумма",`<input name="amount" type="number" min="${calStep(c)}" step="${calStep(c)}" inputmode="decimal" value="${esc(p.amount??"")}" required>`)+'</div>'+
    field("Комментарий",`<textarea name="note" maxlength="500" rows="2">${esc(p.note||"")}</textarea>`);
  ACT.wfCalNew=()=>{
    if(calPending())return sendCalendarCreate();
    const anchor=W.store(),wallets=calWallets.filter(w=>w.active);
    if(!wallets.length){W.drawer("Новый платёж",W.empty("У выбранных точек нет активных счетов"));return;}
    const first=wallets.find(w=>w.id===calWallet)||wallets[0];
    W.drawer("Новый платёж",`<form id="wfCalNew">${field("Счёт",`<select name="walletId" required>${W.options(wallets.map(w=>[w.id,w.point+" · "+w.name+" · "+w.currency]),first.id)}</select>`)}
      ${field("Направление",`<select name="direction">${W.options([["OUT","Выплата"],["IN","Поступление"]],"OUT")}</select>`)}
      ${planFields({dueDate:first.today},first.currency)}<p>План не списывает и не зачисляет деньги.</p>${footer("Добавить в календарь")}</form>`);
    const form=document.getElementById("wfCalNew");let dateEdited=false;
    form.elements.dueDate.oninput=()=>{dateEdited=true};
    form.elements.walletId.onchange=()=>{
      const w=wallets.find(x=>x.id===form.elements.walletId.value);if(!w)return;
      form.elements.amount.min=form.elements.amount.step=calStep(w.currency);
      if(!dateEdited)form.elements.dueDate.value=w.today||day();
    };
    W.form(form,data=>{
      if(anchor!==W.store())throw Error("Точка изменилась. Откройте форму заново");
      const wallet=wallets.find(w=>w.id===data.get("walletId"));if(!wallet)throw Error("Выберите счёт");
      return sendCalendarCreate(wallet,Object.fromEntries(data));
    });
  };
  ACT.wfCalWalletChart=id=>{
    const w=calChartRows.get(id);if(!w)return;
    W.drawer("Прогноз · "+w.name,`<p>${esc(w.point)} · ${esc(w.currency)} · по учёту ${fmtCurrency(w.balance,w.currency)}</p>`+
      finTable(["Дата","Поступит","Выбыло по плану","На конец дня","Без поступлений"],w.days.map(d=>[ruDay(d.date),fmtCurrency(d.inflow,w.currency),
        fmtCurrency(d.outflow,w.currency),fmtCurrency(d.forecast,w.currency),fmtCurrency(d.cautious,w.currency)]),[1,2,3,4]));
  };
  ACT.wfCalOpen=async id=>{
    const anchor=W.store(),p=await W.read("calendarPlan",{id});if(anchor!==W.store())return;
    calPlan={...p,anchor};const open=!p.cancelledAt&&Number(p.remaining)>0;
    W.drawer(p.title,`<dl class="wf-dl"><dt>Счёт</dt><dd>${esc(p.wallet)} · ${esc(p.currency)}</dd><dt>Дата</dt><dd>${esc(ruDay(p.dueDate))}</dd>
      <dt>План</dt><dd>${calSign(p.direction,p.amount,p.currency)}</dd><dt>Связано с фактом</dt><dd>${fmtCurrency(p.matched,p.currency)}</dd>
      <dt>${p.cancelledAt?"Отменённый остаток":"Осталось"}</dt><dd>${fmtCurrency(p.remaining,p.currency)}</dd></dl>`+
      (p.note?`<p>${esc(p.note)}</p>`:"")+(p.cancelReason?`<p>Причина отмены: ${esc(p.cancelReason)}</p>`:"")+
      (open?button("Связать с фактом","wfCalFacts",0,"pri")+button("Изменить план","wfCalEdit",id)+button("Отменить остаток","wfCalCancel",id):"")+
      (p.matches.length?"<h3>Связанные операции</h3>"+p.matches.map(m=>`<div class="wf-item"><span><b>${esc(m.memo)} · ${fmtCurrency(m.amount,p.currency)}</b>
        <small>${esc(ruDay(m.actualDate))}${m.voidedAt?" · связь снята":""}${m.voidReason?" · "+esc(m.voidReason):""}</small></span>
        ${m.voidedAt?"":button("Снять связь","wfCalUnlink",m.id)}</div>`).join(""):""));
  };
  const calPlanAt=()=>calPlan?.anchor===W.store()?calPlan:null;
  ACT.wfCalEdit=id=>{
    const p=calPlanAt();if(p?.id!==id)return;
    W.drawer("Изменить план",'<form id="wfCalEdit">'+planFields(p,p.currency)+footer("Сохранить план")+"</form>");
    calendarForm("wfCalEdit",p.storeId,"edit",data=>({id,revision:p.revision,...Object.fromEntries(data)}),()=>ACT.wfCalOpen(id));
  };
  ACT.wfCalCancel=id=>{
    const p=calPlanAt();if(p?.id!==id)return;
    W.drawer("Отменить остаток плана",'<form id="wfCalCancel"><p>Связанные фактические движения останутся в учёте.</p>'+
      field("Причина",'<textarea name="reason" maxlength="500" required></textarea>')+footer("Отменить остаток")+"</form>");
    calendarForm("wfCalCancel",p.storeId,"cancel",data=>({id,revision:p.revision,reason:data.get("reason")}),()=>ACT.wfCalOpen(id));
  };
  ACT.wfCalUnlink=matchId=>{
    const p=calPlanAt();if(!p?.matches.some(x=>x.id===matchId&&!x.voidedAt))return;
    W.drawer("Снять связь с фактом",'<form id="wfCalUnlink"><p>Денежный документ не изменится. Если план открыт, остаток вернётся в прогноз.</p>'+
      field("Причина",'<textarea name="reason" maxlength="500" required></textarea>')+footer("Снять связь")+"</form>");
    calendarForm("wfCalUnlink",p.storeId,"unmatch",data=>({id:p.id,revision:p.revision,matchId,reason:data.get("reason")}),()=>ACT.wfCalOpen(p.id));
  };
  ACT.wfCalFacts=async n=>{
    const p=calPlanAt();if(!p)return;
    const offset=Number(n)||0,rows=await W.read("calendarFacts",{id:p.id,offset});
    if(p!==calPlanAt())return;
    calFactRows=new Map(rows.slice(0,50).map(x=>[x.id,x]));
    W.drawer("Выбрать факт · "+p.wallet,(rows.length?rows.slice(0,50).map(x=>`<button class="wf-item" data-act="wfCalMatch" data-id="${esc(x.id)}">
      <span><b>${esc(x.memo)}</b><small>${esc(ruDay(x.localDate))}</small></span><strong>${fmtCurrency(x.available,p.currency)}</strong></button>`).join("")+
      W.paging(rows,offset,"wfCalFacts"):W.empty("На этом счёте нет свободного движения подходящего направления"))+
      button("К платежу","wfCalOpen",p.id));
  };
  ACT.wfCalMatch=ledgerId=>{
    const p=calPlanAt(),x=calFactRows.get(ledgerId);if(!p||!x)return;
    const max=Math.min(Number(x.available),Number(p.remaining));
    W.drawer("Связать с движением",`<form id="wfCalMatch"><p>${esc(x.memo)} · ${esc(ruDay(x.localDate))}</p>
      <p>Доступно связать до ${fmtCurrency(max,p.currency)}.</p>${field("Сумма",`<input name="amount" type="number" min="${calStep(p.currency)}"
        max="${esc(max)}" step="${calStep(p.currency)}" value="${esc(max)}" required>`)}
      ${footer("Связать с фактом")}</form>`);
    calendarForm("wfCalMatch",p.storeId,"match",data=>({id:p.id,revision:p.revision,ledgerId,amount:data.get("amount")}),()=>ACT.wfCalOpen(p.id));
  };
  function renderCalendar(filter){
    const common={selected:filter.selected,excludeQa:filter.excludeQa};
    return W.content(W.data("calendarWallets",common),wallets=>{
      calWallets=wallets;if(calWallet&&!wallets.some(x=>x.id===calWallet))calWallet="";
      const p={...common,wallet:calWallet,span:calSpan};
      return `<div class="wf-toolbar"><select id="wfCalWallet" aria-label="Счёт">
        ${W.options([["","Все счета"],...wallets.map(w=>[w.id,w.point+" · "+w.name+(w.active?"":" · неактивен")])],calWallet)}</select>
        <select id="wfCalSpan" aria-label="Горизонт прогноза">${W.options([7,14,30,60,90].map(d=>[d,d+" дней"]),calSpan)}</select>
        ${calPending()?button("Проверить создание","wfCalRetry","","pri"):wallets.some(w=>w.active)?button("+ Платёж","wfCalNew","","pri"):""}</div>`+
      W.content(W.data("calendarForecast",p),rows=>{
        calChartRows=new Map(rows.map(x=>[x.id,x]));
        return finSection("Прогноз по счетам",rows.length?rows.map(w=>`<div class="wf-item"><span><b>${esc(w.point)} · ${esc(w.name)}</b>
          <small>Сейчас ${fmtCurrency(w.balance,w.currency)} · на конец периода ${fmtCurrency(w.closing,w.currency)}</small>
          <small>${w.firstGap?"Первый минус "+esc(ruDay(w.firstGap))+" · минимум "+fmtCurrency(w.lowest,w.currency):"По плану минуса нет"}
          ${w.firstCautiousGap?" · без поступлений минус "+esc(ruDay(w.firstCautiousGap)):""}</small>
          ${Number(w.lateIncoming)>0||Number(w.lateOutgoing)>0?`<small>Просрочено: поступления ${fmtCurrency(w.lateIncoming,w.currency)} · выплаты ${fmtCurrency(w.lateOutgoing,w.currency)}</small>`:""}
          </span>${button("По дням","wfCalWalletChart",w.id)}</div>`).join("")+
          "<p>Прогноз начинается с текущего остатка. Просроченные выплаты ставятся на сегодня, а просроченные поступления не учитываются до уточнения даты.</p>":
          W.empty("Нет активных счетов для прогноза"));
      })+`<div class="wf-toolbar"><select id="wfCalStatus" aria-label="Статус платежей">${W.options([
        ["open","Открытые"],["paid","Связанные с фактом"],["cancelled","Отменённые"],["all","Все платежи"]],calStatus)}</select></div>`+
      W.content(W.data("calendarPlans",{...p,status:calStatus,offset:calPage}),rows=>finSection("Календарь платежей",rows.length?rows.slice(0,50).map(r=>
        `<button class="wf-item" data-act="wfCalOpen" data-id="${esc(r.id)}"><span><b>${esc(r.title)}</b><small>${esc(ruDay(r.dueDate))} · ${esc(r.point)} · ${esc(r.wallet)}</small>
         <small>${esc(calDirection(r.direction))} · ${esc(calStatusLabel(r))}${r.active?"":" · счёт неактивен"}</small></span>
         <strong>${calSign(r.direction,r.cancelledAt||Number(r.remaining)===0?r.amount:r.remaining,r.currency)}</strong></button>`).join("")+
         W.paging(rows,calPage,"wfCalPage"):W.empty("В этом списке платежей нет")));
    });
  }
  const managementRender={pulse:managementPulse,pnl:managementPnl,cash:managementCash,goods:managementGoods,team:managementTeam};
  function finance(){
    if(!storeRole("OWNER","MANAGER"))return W.empty("Управление доступно владельцу и управляющему");
    if(finAnchor!==W.store()){finAnchor=W.store();finPoint=calWallet="";calPage=0;from=to=""}
    const today=day();
    return `<div class="wf-screen">${tabs(finTabs,finTab,"wfFinTab")}`+W.content(W.data("managementScope",{excludeQa:exclude}),points=>{
      if(finPoint&&!points.some(x=>x.id===finPoint))finPoint="";
      const filter={selected:finPoint,from:from||today,to:to||today,excludeQa:exclude};
      const dateNote=finTab==="calendar"?"Прогноз от текущего остатка":finTab==="pulse"?"Остатки сейчас":ruDay(filter.from)+(filter.from!==filter.to?" — "+ruDay(filter.to):"");
      return `<div class="wf-toolbar"><select id="wfFinPoint" aria-label="Точка">${W.options([["","Все доступные точки"],...points.map(s=>[s.id,s.name])],finPoint)}</select>
        ${button(finTab==="calendar"?"Данные":"Период и данные","wfFinFilters")}<small>${esc(dateNote)}</small></div>`+
        (!points.length?W.empty("Нет доступных точек с новым учётом по этому фильтру","wfFinFilters","Изменить фильтр"):
          finTab==="calendar"?renderCalendar(filter):W.content(W.data(finViews[finTab],filter),r=>managementRender[finTab](r)));
    })+"</div>";
  }
  for(const view of ["dashboard","finance","analytics","reports"])W.wrap(view,{render:finance,after(){
    const point=document.getElementById("wfFinPoint");if(point)point.onchange=()=>{finPoint=point.value;calWallet="";calPage=0;App.schedule()};
    const wallet=document.getElementById("wfCalWallet");if(wallet)wallet.onchange=()=>{calWallet=wallet.value;calPage=0;App.schedule()};
    const span=document.getElementById("wfCalSpan");if(span)span.onchange=()=>{calSpan=Number(span.value);App.schedule()};
    const status=document.getElementById("wfCalStatus");if(status)status.onchange=()=>{calStatus=status.value;calPage=0;App.schedule()};
  }});
  let taskPage=0;
  ACT.wfTaskPage=v=>{taskPage=Number(v);App.schedule()};
  ACT.wfTask=async id=>{
    const t=W.data("tasks",{offset:taskPage}).value?.find(row=>row.id===id);if(!t)return;
    if(t.key.startsWith("approve-variant-"))return ACT.wfReviewVariant(t.detail.variantId);
    if(t.key.startsWith("woo-payment-")){
      const d=t.detail||{};
      const reasons={matches_order:"Сумма заказа совпадает. Оплату нужно подтвердить отдельно по выписке.",
        amount_mismatch:"Сумма на сайте отличается от суммы в CRM.",currency_mismatch:"Валюта заказа отличается от валюты кассы.",
        order_missing:"В новом учёте нет связанного заказа.",order_closed:"Заказ уже закрыт в CRM.",
        refund_reported:"Сайт сообщил о возврате. Сумму возврата нужно сверить отдельно.",
        cancel_after_payment:"Сайт отменил заказ с отметкой об оплате."};
      const facts=[["Заказ WooCommerce",d.externalId],["Заказ в CRM",d.crmOrderNumber??"—"],
        ["Итого заказа на сайте",W.fmt(d.siteOrderTotal)+" "+d.currency],
        ["Итого заказа в CRM",d.expectedRub==null?"—":money(d.expectedRub)]];
      if(d.paidAtUtc) facts.push(["Время оплаты по данным сайта",dateDisplay(d.paidAtUtc)]);
      if(d.refundCount) facts.push(["Возвратов в сообщении сайта",d.refundCount]);
      if(d.kind==="refund_reported"&&d.crmOrderNumber){
        const pickup=await W.call("icase_woo_pickup_refund_lines",{p_store:W.store(),p_task:id});
        if(pickup?.unsupported){
          W.drawer(t.title,tables(["Поле","Значение"],facts)+
            '<p>Чек уже возвращён или его состав и способ расчёта требуют отдельной сверки.</p>'+
            '<p>Отметка закрывает только задачу сверки. Она не меняет заказ, деньги или остатки.</p>'+
            '<form id="wfTaskDone">'+footer("Отметить проверенной")+'</form>');
          const closeRequest=crypto.randomUUID();
          W.form(document.querySelector("#wfTaskDone"),async()=>{
            await W.command("task_close",{id},closeRequest);App.closeModal();W.refresh();
          });
          return;
        }
        const lines=pickup?.lines||[];
        const received=pickup?'<p>Исходный чек '+esc(pickup.receiptNumber)+'. Серийные устройства поступят в карантин.</p>'+
          (pickup.mixed?'<p>В возврат войдут только перечисленные позиции интернет-заказа. Остальные покупки в чеке останутся без изменений.</p>':"")+
          lines.map(l=>'<p>'+esc(l.name)+' · доступно к возврату '+esc(W.fmt(l.quantity))+' шт.</p>'+
            field("Количество к возврату",'<input type="number" name="qty_'+esc(l.id)+'" min="0" max="'+esc(l.quantity)+'" step="1" value="0" inputmode="numeric">')+
            (l.serial?field("IMEI или серийный номер выбранного устройства",
              '<input name="serial_'+esc(l.id)+'" maxlength="80" autocomplete="off">'):"")).join(""):"";

        W.drawer(t.title,"<p>"+esc(reasons.refund_reported)+"</p>"+tables(["Поле","Значение"],facts)+
          (pickup?'<p>Выберите принятые позиции и введите сумму подтверждённого возврата. CRM не отправляет деньги.</p>':
            '<p>Укажите подтверждённый у провайдера полный возврат аванса. CRM не отправляет деньги.</p>')+
          '<form id="wfWooRefund">'+received+field("Идентификатор возврата",
            '<input required name="ref" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false">')+
          field("Возвращённая сумма, ₽",'<input required type="number" name="amount" min="0.01" step="0.01" inputmode="decimal">')+
          '<label><input type="checkbox" name="checked" required> Сверил успешный возврат и точную сумму у провайдера</label>'+
          (pickup?'<label><input type="checkbox" name="received" required> Принял выбранные позиции и проверил их количество и состояние</label>':"")+
          footer(pickup?"Провести возврат заказа":"Отразить возврат аванса")+'</form>');
        let req=crypto.randomUUID(), previous="";
        W.form(document.querySelector("#wfWooRefund"),async data=>{
          const reference=String(data.get("ref")||"").trim(),amount=String(data.get("amount")||"");
          if(!data.get("checked"))throw Error("Подтвердите сверку возврата у провайдера");
          if(pickup&&!data.get("received"))throw Error("Подтвердите приём выбранных возвращённых позиций");
          const selection=Object.fromEntries(lines.flatMap(l=>{
            const quantity=Number(data.get("qty_"+l.id)||0);
            if(!quantity)return [];
            if(!Number.isInteger(quantity)||quantity<1||quantity>l.quantity)throw Error("Проверьте количество к возврату");
            const code=String(data.get("serial_"+l.id)||"").trim();
            if(l.serial&&!code)throw Error("Укажите IMEI или серийный номер выбранного устройства");
            return [[l.id,{quantity,...(l.serial?{code}:{})}]];
          }));
          if(pickup&&!Object.keys(selection).length)throw Error("Выберите хотя бы одну позицию");
          const signature=JSON.stringify([reference,amount,selection]);
          if(previous&&previous!==signature)req=crypto.randomUUID();
          previous=signature;
          await W.call(pickup?"icase_woo_refund_selected":"icase_woo_refund_advance",
            {p_store:W.store(),p_task:id,p_request:req,p_reference:reference,p_amount:amount,...(pickup?{p_selection:selection}:{})});
          App.closeModal();W.refresh();App.toast(pickup?"Возврат проведён, товар принят":"Возврат аванса отражён, резерв снят");
        });
        return;
      }
      const eligible=d.kind==="payment_reported"&&d.reason==="matches_order";
      W.drawer(t.title,"<p>"+esc(reasons[d.reason]||"Требуется сверка заказа.")+"</p>"+
        tables(["Поле","Значение"],facts)+
        (eligible?
          '<p>Подтвердите операцию в кабинете платёжного провайдера. После отражения аванса заказ можно выдать без повторной оплаты.</p>'+
          '<form id="wfWooConfirm">'+field("Идентификатор операции провайдера",
            '<input required name="ref" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false">')+
          '<label><input type="checkbox" name="checked" required> Сверил заказ, сумму и успешную операцию у провайдера</label>'+
          footer("Отразить онлайн-аванс")+'</form>':
          '<p>Отметка о проверке закрывает только задачу. Платёж, возврат и выдача здесь не проводятся.</p>'+
          '<form id="wfTaskDone">'+footer("Отметить проверенной")+'</form>'));
      let req=crypto.randomUUID(), previous="";
      if(eligible){
        W.form(document.querySelector("#wfWooConfirm"),async data=>{
          const reference=String(data.get("ref")||"").trim();
          if(!data.get("checked"))throw Error("Подтвердите сверку у провайдера");
          if(previous&&previous!==reference)req=crypto.randomUUID();
          previous=reference;
          await W.call("icase_woo_confirm_payment",{p_store:W.store(),p_task:id,p_request:req,p_reference:reference});
          App.closeModal();W.refresh();App.toast("Онлайн-аванс отражён");
        });
      }else{
        W.form(document.querySelector("#wfTaskDone"),async()=>{await W.command("task_close",{id},req);App.closeModal();W.refresh()});
      }
      return;
    }
    if(t.key.startsWith("service-part-"))return ACT.wfServiceQueueItem(t.detail.partRequestId);
    if(t.key.startsWith("call-"))return ACT.wfRepairDetail(t.key.slice(5));
    if(t.key.startsWith("stocktake-serial-"))return ACT.wfSerialReview(t.detail.documentId);
    const lines=t.key.startsWith("review-receive-")?await W.read("receivedCosts",{id:t.detail.documentId}):[];
    W.drawer(t.title,(lines.length?tables(["Позиция","Количество","Закупка с расходами"],lines.map(l=>[l.name,W.fmt(l.quantity),money(l.cost)])):"")+
      '<form id="wfTaskDone">'+footer("Отметить выполненной")+'</form>');
    const req=crypto.randomUUID();W.form(document.querySelector("#wfTaskDone"),async()=>{await W.command("task_close",{id},req);App.closeModal();W.refresh()});
  };
  const legacyTasks=App.VIEWS.tasks;
  if(legacyTasks)W.wrap("tasks",{actions:()=>legacyTasks.actions?.()||"",after:()=>legacyTasks.after?.(),render:()=>{
    const added=W.content(W.data("tasks",{offset:taskPage}),rows=>rows.length?`<section class="wf-panel"><h2>Задачи по документам</h2>${rows.slice(0,50).map(t=>button(t.title,"wfTask",t.id)).join("")}${W.paging(rows,taskPage,"wfTaskPage")}</section>`:"");
    return added+legacyTasks.render.call(legacyTasks);
  }});
  let salesPage=0,docsPage=0;
  ACT.wfSalesPage=v=>{salesPage=+v;App.schedule()};ACT.wfDocsPage=v=>{docsPage=+v;App.schedule()};
  ACT.wfBatchLabels=async id=>printLabels(await W.read("batchLabels",{id}));
  const receiptRows=(rows,act)=>rows.map(r=>`<button type="button" class="wf-item" data-act="${act}" data-id="${esc(r.id)}"><span>${esc(r.number)}<small>${esc(dateDisplay(r.createdAt))} · ${esc(r.customer||"Без клиента")}</small></span><strong>${money(r.total)}</strong></button>`).join("");
  ACT.wfReceiptFinder=(initialQuery="")=>{
    const point=W.store();
    W.drawer("Найти чек",'<form id="wfReceiptFinder" class="wf-receipt-finder"><div class="wf-receipt-query">'+field("Номер чека",'<input name="q" type="search" maxlength="80" autocomplete="off" placeholder="Номер или его часть">')+'<button class="btn pri" type="submit">Найти</button></div><p data-error role="alert"></p></form><div id="wfReceiptMatches" class="wf-receipt-results" aria-live="polite"></div>');
    const form=document.querySelector("#wfReceiptFinder"),matches=document.querySelector("#wfReceiptMatches");
    const input=form.elements.q;
    input.value=initialQuery;
    let epoch=0;
    async function search(query){
      const current=++epoch;
      matches.innerHTML=W.skeleton();
      try{
        const rows=await W.read("sales",{q:query,offset:0});
        if(current!==epoch||!form.isConnected||W.store()!==point)return;
        matches.innerHTML=rows.length
          ? '<h3>'+(query?"Результаты поиска":"Недавние чеки")+'</h3><div class="wf-panel">'+receiptRows(rows.slice(0,10),"wfReceiptFromFinder")+'</div>'+
            (rows.length>10?'<small>Показаны первые 10. Уточните номер чека.</small>':"")
          : W.empty(query?"Чек с таким номером не найден":"Проведённых чеков пока нет");
      }catch(e){
        if(current===epoch&&form.isConnected&&W.store()===point){
          matches.replaceChildren();
          form.querySelector("[data-error]").textContent=e.message;
        }
      }
    }
    W.form(form,data=>search(String(data.get("q")||"").trim()));
    input.focus();
    void search(initialQuery);
  };
  let receiptEpoch=0;
  const electronicReturn=new Set(["ACQUIRING","SBP","TRANSFER"]);
  const pendingRetailReturns=new Map();
  function retailReturnRpc(store,view,p){
    return W.call("icase_retail_return",{p_store:store,p_view:view,p});
  }
  async function showReceipt(id,fromFinder=false){
    const point=W.store(),epoch=++receiptEpoch,finder=fromFinder?document.querySelector("#wfReceiptFinder"):null;
    const query=finder?.elements.q.value.trim()||"";
    const r=await W.read("receipt",{id});
    if(!r||W.store()!==point||epoch!==receiptEpoch||(finder&&!finder.isConnected))return;
    const moneyOnly=r.payments?.length&&r.payments.every(p=>p.method==="CASH"||electronicReturn.has(p.method));
    const usesCase=moneyOnly&&(r.payments.length>1||r.payments[0].method==="CASH");
    const returnAction=r.total>0&&usesCase&&storeRole("OWNER","MANAGER","SELLER")
      ?button("Возврат товара","wfRetailCase",id):storeRole("OWNER","MANAGER")&&r.total>0&&r.payments?.length===1&&electronicReturn.has(r.payments[0].method)
      ?button("Безналичный возврат","wfRetailReturn",id):"";
    W.drawer("Чек "+r.number,`<p>${esc(dateDisplay(r.createdAt))} · ${esc(r.cashier)}</p>${tables(["Позиция","Количество","Сумма"],r.lines.map(l=>[l.name,l.qty,money(l.amount)]))}<div class="wf-total"><span>Итого</span><strong>${money(r.total)}</strong></div>${r.payments?.length?tables(["Способ оплаты","Сумма"],r.payments.map(p=>[payNames[p.method]||p.method,money(p.amount)])):""}${button("Распечатать 80 мм","wfPrintReceipt",id)}${returnAction}${fromFinder?button("К поиску чеков","wfReceiptFinder",query):""}`);
  }
  ACT.wfReceipt=id=>showReceipt(id);
  ACT.wfReceiptFromFinder=id=>showReceipt(id,true);
  ACT.wfRetailReturn=async id=>{
    const store=W.store(),epoch=++receiptEpoch,key=W.key("retail-return/"+id);
    W.drawer("Безналичный возврат",W.skeleton()+button("К исходному чеку","wfReceipt",id));
    const modal=document.querySelector("#modal .wf-form"),current=()=>epoch===receiptEpoch&&store===W.store()&&modal?.isConnected;
    const back=button("К исходному чеку","wfReceipt",id);
    let data;
    try{data=await retailReturnRpc(store,"retailReturn",{id});}
    catch(e){
      if(current())W.drawer("Безналичный возврат",'<p class="wf-error" role="alert">'+esc(e.message)+'</p>'+button("Повторить","wfRetailReturn",id)+back);
      return;
    }
    if(!current())return;
    if(!data){
      W.drawer("Безналичный возврат","<p>Здесь можно учесть возврат обычной продажи физических товаров, оплаченной одним безналичным способом. Для заказов и смешанных чеков этот сценарий недоступен.</p>"+back);
      return;
    }
    const existing=data.returns.length?"<h3>Учтённые возвраты</h3>"+data.returns.map(x=>button(x.number+" · "+money(x.amount),"wfReceipt",x.id)).join(""):"";
    const pending=pendingRetailReturns.get(key);
    if(pending){return retailReturnConfirm({id,store,key,lines:pending.body.lines,quote:pending.quote,existing,back});}
    const eligible=data.lines.length&&data.writable;
    W.drawer("Возврат по чеку "+data.number,`<p>${esc(payNames[data.method])}${data.wallet?" · "+esc(data.wallet):""}</p>`+existing+
      (eligible?'<form id="wfRetailSelect"><p>Выберите принятый товар. Для техники сверьте код устройства.</p>'+
        data.lines.map(l=>`<fieldset class="wf-return-line"><legend>${esc(l.name)}</legend>${field("Количество к возврату (доступно "+W.fmt(l.available)+")",`<input type="number" inputmode="numeric" name="qty_${esc(l.id)}" value="0" min="0" max="${esc(l.available)}" step="1">`)}
          ${l.scan?field("IMEI или серийный номер",`<input name="code_${esc(l.id)}" autocomplete="off" maxlength="100" spellcheck="false">`):""}</fieldset>`).join("")+footer("Рассчитать сумму")+"</form>"
        :data.lines.length?"<p>Для учёта нужна открытая смена и действующий исходный счёт оплаты на этой точке.</p>":"<p>Все позиции уже возвращены.</p>")+back);
    if(!eligible)return;
    const form=document.getElementById("wfRetailSelect");
    W.form(form,async f=>{
      if(W.store()!==store)throw Error("Точка изменилась. Откройте чек заново");
      const lines=data.lines.flatMap(l=>{
        const qty=Number(f.get("qty_"+l.id)),code=String(f.get("code_"+l.id)||"").trim();
        if(!qty)return [];
        if(l.scan&&!code)throw Error("Сканируйте IMEI или серийный номер для позиции «"+l.name+"»");
        return [{id:l.id,qty,...(code?{code}:{})}];
      });
      if(!lines.length)throw Error("Укажите количество хотя бы одной позиции");
      const quote=await retailReturnRpc(store,"retailReturnEstimate",{id,lines});
      if(form.isConnected&&W.store()===store&&quote)retailReturnConfirm({id,store,key,lines,quote,existing,back});
    });
  };
  function retailReturnConfirm({id,store,key,lines,quote,existing,back}){
    const pending=pendingRetailReturns.get(key);
    W.drawer("Учесть безналичный возврат",`<div class="wf-total"><span>Сумма по исходному чеку</span><strong>${money(quote.amount)}</strong></div>
      <p>${esc(payNames[quote.method])} · ${esc(quote.wallet||"")}</p>
      <p>CRM не возвращает деньги и не пробивает фискальный чек. Укажите номер и фактическую сумму возврата, который уже выполнили исходным способом.</p>`+
      '<form id="wfRetailConfirm">'+(pending?'<p>Ответ от CRM не получен. Проверьте ту же запись повторным запросом. Повторно возвращать деньги не нужно.</p>':
        field("Причина",'<textarea name="reason" required maxlength="500"></textarea>')+
        field("Номер операции возврата",'<input name="reference" maxlength="100" required autocomplete="off">')+
        field("Фактически возвращено, ₽",'<input name="amount" type="number" step="0.01" min="0.01" required inputmode="decimal">')+
        '<label class="wf-check"><input name="confirmed" type="checkbox" required> Сверил операцию и сумму по исходному способу оплаты</label>')+
      footer(pending?"Проверить результат":"Учесть возврат")+"</form>"+existing+
      (pending?back:button("Изменить выбор","wfRetailReturn",id)+back));
    const form=document.getElementById("wfRetailConfirm");
    W.form(form,async f=>{
      if(W.store()!==store)throw Error("Точка изменилась. Откройте чек заново");
      let record=pendingRetailReturns.get(key);
      if(record?.busy)throw Error("Идёт запись возврата");
      if(!record){
        const amount=Number(f.get("amount"));
        if(amount!==Number(quote.amount))throw Error("Фактическая сумма не совпадает с суммой по чеку");
        const reason=String(f.get("reason")||"").trim(),reference=String(f.get("reference")||"").trim();
        if(!reason||!reference||!f.has("confirmed"))throw Error("Укажите основание и подтвердите выполненный возврат");
        record={request:crypto.randomUUID(),quote,body:{id,lines,amount,reason,reference,confirmed:true}};
        pendingRetailReturns.set(key,record);
      }
      let result;
      record.busy=true;
      try{result=await W.call("icase_record_retail_return",{p_store:store,p:record.body,p_request:record.request});}
      catch(e){
        if(e.uncertain===false)pendingRetailReturns.delete(key);
        else if(form.isConnected&&W.store()===store)retailReturnConfirm({id,store,key,lines,quote,existing,back});
        throw e;
      }finally{record.busy=false}
      pendingRetailReturns.delete(key);W.refresh();
      if(form.isConnected&&W.store()===store){App.toast("Возврат учтён · "+result.number);await showReceipt(result.receiptId);}
    });
  }
  ACT.wfPrintReceipt=async id=>{
    const r=await W.read("receipt",{id});App.printHtml(`<!doctype html><html lang="ru"><meta charset="utf-8"><title>Чек ${esc(r.number)}</title><style>@page{size:auto;margin:0}html,body{background:white;color:black}body{box-sizing:border-box;width:80mm;margin:0;padding:3mm 4mm;font:10pt/1.35 Arial,sans-serif;font-variant-numeric:tabular-nums}h1{font-size:13pt;border:1px solid #000;padding:2mm;text-align:center}.row{display:flex;justify-content:space-between;gap:2mm}.row b{text-align:right;white-space:nowrap}</style><h1>${esc(r.store)}</h1><p>Товарный чек ${esc(r.number)}<br>${esc(dateDisplay(r.createdAt))}</p>${r.lines.map(l=>`<div class="row"><span>${esc(l.name)} × ${esc(l.qty)}</span><b>${money(l.amount)}</b></div>`).join("")}<hr><div class="row"><span>${r.total<0?"К выдаче":"Итого"}</span><b>${money(Math.abs(r.total))}</b></div>${r.payments.map(p=>`<div class="row"><span>${esc(payNames[p.method]||p.method)}</span><b>${money(p.amount)}</b></div>`).join("")}</html>`,{printLabel:"Выбрать принтер и печатать"});
  };
  W.wrap("sales",{render:()=>W.content(W.data("sales",{offset:salesPage}),rows=>rows.length?`<section class="wf-panel">${rows.slice(0,50).map(r=>`<button class="wf-item" data-act="wfReceipt" data-id="${r.id}"><span>${esc(r.number)}<small>${esc(dateDisplay(r.createdAt))} · ${esc(r.customer||"Без клиента")}</small></span><strong>${money(r.total)}</strong></button>`).join("")}</section>${W.paging(rows,salesPage,"wfSalesPage")}`:W.empty("Проведённых чеков пока нет","wfGoPos","Открыть кассу"))});
  ACT.wfGoPos=()=>{location.hash="pos"};
  const stockQuantity=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:3});
  const qtyText=n=>stockQuantity.format(Number(n)||0);
  let moveTab="journal",movePage=0,kindFilter="",docStore="";
  let visibleTransfers=new Map();
  ACT.wfDocTab=k=>{moveTab=k;movePage=docsPage=partQueuePage=0;App.schedule()};
  ACT.wfMovePage=n=>{movePage=+n;App.schedule()};
  const stockDocKinds=[["","Все документы"],...Object.entries(docLabels)];
  const moveStatus=r=>r.receiptId?"Принято":r.incoming?"Ожидает приёмки":"В пути";
  function moveForm(id,action,body,done){
    const store=W.store();let request=crypto.randomUUID(),fingerprint="";
    W.form(document.getElementById(id),async data=>{
      if(store!==W.store())throw Error("Точка изменилась. Откройте операцию заново");
      const p=body(data),next=JSON.stringify(p);
      if(fingerprint&&fingerprint!==next)request=crypto.randomUUID();
      fingerprint=next;
      const r=await W.call("icase_inventory_move",{p_store:store,p_action:action,p,p_request:request});
      App.closeModal();W.refresh();done(r);
    });
  }
  ACT.wfMoveNew=async()=>{
    const store=W.store(),destinations=await W.read("inventoryDestinations");
    if(W.store()!==store)return;
    if(!destinations.length){W.drawer("Перемещение",W.empty("Нет другой точки с включённым новым учётом"));return}
    W.drawer("Отправить перемещение",`<form id="wfMoveNew">
      ${field("Точка назначения",`<select name="targetStoreId" required>${W.options([["","Выберите точку"],...destinations.map(d=>[d.id,d.name])],"")}</select>`)}
      ${field("Тип товара",'<select name="tracking"><option value="SERIALIZED">Серийный товар</option><option value="BATCH_FIFO">Количественный товар</option></select>')}
      <fieldset id="wfMoveSerial">${field("IMEI или серийный номер",'<input name="code" autocomplete="off" required maxlength="100">')}
        ${button("Сканировать","wfMoveScan","dispatch")}</fieldset>
      <fieldset id="wfMoveQty" hidden disabled>
        <label class="wf-field"><span>Название, артикул или штрихкод</span><input name="query" type="search" maxlength="160"></label>
        ${button("Найти","wfMoveFind")}
        <p id="wfMoveFindMsg" role="status"></p>
        ${field("Товар",'<select name="variantId" required><option value="">Найдите товар</option></select>')}
        ${field("Количество",'<input name="quantity" type="number" min="1" max="1000000" step="1" required>')}
      </fieldset>
      ${field("Комментарий",'<textarea name="reason" maxlength="500" rows="2"></textarea>')}
      <p>Товар уйдёт из свободного остатка. На другой точке он станет доступен после приёмки.</p>
      ${footer("Отправить")}</form>`);
    const form=document.getElementById("wfMoveNew"),serial=document.getElementById("wfMoveSerial"),qty=document.getElementById("wfMoveQty");
    form.elements.tracking.onchange=()=>{const isSerial=form.elements.tracking.value==="SERIALIZED";serial.hidden=serial.disabled=!isSerial;qty.hidden=qty.disabled=isSerial};
    form.elements.query.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();ACT.wfMoveFind().catch(err=>App.toast(err.message))}};
    form.elements.variantId.onchange=()=>{
      const option=form.elements.variantId.selectedOptions[0];
      const quantity=form.elements.quantity;
      quantity.step=quantity.min=option?.dataset.track==="CONSUMABLE_SHEET"?"0.001":"1";
      quantity.max=option?.dataset.available||"1000000";
    };
    moveForm("wfMoveNew","dispatch",data=>{
      const {query,...p}=Object.fromEntries(data);
      return p;
    },r=>{moveTab="moves";movePage=0;App.schedule();App.toast("Отправлено · "+r.number)});
  };
  ACT.wfMoveScan=context=>App.scan({title:"Код перемещаемого устройства",onCode:code=>{
    const form=document.getElementById(context==="dispatch"?"wfMoveNew":"wfMoveAccept");
    if(form?.elements.code)form.elements.code.value=code;
    return false;
  }});
  ACT.wfMoveFind=async()=>{
    const form=document.getElementById("wfMoveNew");if(!form)return;
    const q=form.elements.query.value.trim(),store=W.store(),select=form.elements.variantId;
    select.replaceChildren(new Option("Найдите товар",""));select.dispatchEvent(new Event("change"));
    const status=document.getElementById("wfMoveFindMsg");if(!q){status.textContent="Введите запрос";return}
    status.textContent="Поиск…";
    try{
      const rows=await W.read("catalog",{q});
      if(store!==W.store()||!form.isConnected||q!==form.elements.query.value.trim())return;
      const goods=rows.filter(r=>["BATCH_FIFO","CONSUMABLE_SHEET"].includes(r.tracking)&&Number(r.available)>0).slice(0,50);
      for(const r of goods){const option=new Option(r.name+" · "+qtyText(r.available)+" свободно",r.id);option.dataset.track=r.tracking;option.dataset.available=r.available;select.add(option)}
      if(goods.length===1)select.value=goods[0].id;
      select.dispatchEvent(new Event("change"));status.textContent=goods.length?"":"Нет подходящего товара со свободным остатком";
    }catch(e){if(form.isConnected)status.textContent=e.message}
  };
  ACT.wfMoveOpen=id=>{
    const r=visibleTransfers.get(id);if(!r)return;
    const canAccept=r.incoming&&!r.receiptId&&W.writable();
    W.drawer("Перемещение "+r.number,
      `<dl class="wf-dl"><dt>Откуда</dt><dd>${esc(r.source)}</dd><dt>Куда</dt><dd>${esc(r.target)}</dd>
      <dt>Товар</dt><dd>${esc(r.name)} · ${esc(qtyText(r.quantity))}</dd><dt>Состояние</dt><dd>${esc(moveStatus(r))}</dd>
      ${r.receiptNumber?`<dt>Документ приёмки</dt><dd>${esc(r.receiptNumber)}</dd>`:""}
      ${r.code?`<dt>Серийный номер</dt><dd>${esc(r.code)}</dd>`:""}</dl>`+
      (canAccept?`<form id="wfMoveAccept">${r.code?field("Введите или отсканируйте фактический код",'<input name="code" autocomplete="off" required maxlength="100">')+
       button("Сканировать","wfMoveScan","receive"):field("Фактически получено",'<input name="counted" type="number" min="0" max="1000000" step=".001" required>')}${footer("Принять перемещение")}</form>`:""));
    if(canAccept)moveForm("wfMoveAccept","receive",data=>({id,...Object.fromEntries(data)}),r=>App.toast("Принято · "+r.number));
  };
  let serialReview=null;
  const reviewLabels={FOUND:"Найден",ACCOUNTED:"Движение учтено",WRITTEN_OFF:"Списан"};
  async function openSerialReview(id,offset=0){
    const store=W.store(),r=await W.call("icase_stocktake_review",{p_store:store,p:{id,offset}});
    if(W.store()!==store)return;
    const page=r.rows.slice(0,50);
    serialReview={...r,store,offset,rows:new Map(page.map(x=>[x.id,x]))};
    W.drawer("Серийная недостача · "+r.number,`<p>${r.open?"Осталось разобрать: "+r.open:"Все расхождения разобраны"}</p>`+
      (page.length?page.map(x=>{
        const can=r.editable&&(x.canFind||x.canWriteOff||x.movement);
        return `<div class="wf-item"><span><b>${esc(x.name)}</b><small>${esc(x.code||"Нет кода")} · ${esc(reviewLabels[x.decision]||"Ждёт проверки")}</small>
          ${x.resolvedNumber?`<small>Документ ${esc(x.resolvedNumber)}</small>`:""}
          ${x.reason?`<small>${esc(x.reason)}</small>`:""}
          ${!x.decision&&!can&&r.editable?"<small>Сначала проверьте резерв, ремонт или текущее местонахождение.</small>":""}</span>
          ${!x.decision&&can?button("Разобрать","wfSerialReviewItem",x.id):""}</div>`;
      }).join(""):W.empty("Серийных расхождений нет"))+
      W.paging(r.rows,offset,"wfSerialReviewPage")+button("К ведомости","wfOpenCount",id));
  }
  ACT.wfSerialReview=id=>openSerialReview(id);
  ACT.wfSerialReviewPage=n=>serialReview?.store===W.store()?openSerialReview(serialReview.id,Number(n)):undefined;
  ACT.wfSerialReviewItem=id=>{
    const review=serialReview,x=review?.rows.get(id);
    if(!x||x.decision||!review.editable||review.store!==W.store())return;
    const options=[...(x.canFind?[["FOUND","Найден при проверке"]]:[]),...(x.movement?[["ACCOUNTED","Уже есть движение · "+x.movement.number]]:[]),
      ...(x.canWriteOff?[["WRITTEN_OFF","Подтверждена недостача — списать"]]:[])];
    W.drawer(x.name,`<p>${esc(x.code||"Нет кода")}</p><form id="wfSerialReviewForm">
      ${field("Решение",`<select name="decision" required>${W.options([["","Выберите решение"],...options],"")}</select>`)}
      <div id="wfSerialReviewCode" hidden>${field("IMEI или серийный номер",'<input name="code" autocomplete="off" maxlength="100">')}
        ${button("Сканировать найденный экземпляр","wfSerialReviewScan")}</div>
      <div id="wfSerialReviewConfirm" hidden><p>CRM проведёт отдельное списание по себестоимости. Исходная ведомость не изменится.</p>
        <label class="wf-check"><input type="checkbox" name="confirm"> Подтверждаю списание</label></div>
      ${field("Результат проверки или причина",'<textarea name="reason" maxlength="500" required></textarea>')}${footer("Сохранить решение")}</form>`+
      button("Назад","wfSerialReviewPage",review.offset));
    const form=document.getElementById("wfSerialReviewForm"),code=document.getElementById("wfSerialReviewCode"),confirm=document.getElementById("wfSerialReviewConfirm");
    form.elements.decision.onchange=()=>{
      const d=form.elements.decision.value;
      code.hidden=!(d==="WRITTEN_OFF"||d==="FOUND");form.elements.code.disabled=code.hidden;form.elements.code.required=!code.hidden;
      code.querySelector("button").hidden=d!=="FOUND";
      confirm.hidden=d!=="WRITTEN_OFF";form.elements.confirm.disabled=confirm.hidden;form.elements.confirm.required=!confirm.hidden;
    };
    form.elements.decision.onchange();
    let request=crypto.randomUUID(),previous="";
    W.form(form,async data=>{
      if(review.store!==W.store())throw Error("Точка изменилась. Откройте форму заново");
      const decision=data.get("decision");
      const p={id:review.id,lineId:id,decision,reason:String(data.get("reason")||"").trim(),
        ...(decision==="ACCOUNTED"?{movementId:x.movement?.id}:{code:String(data.get("code")||"").trim()}),
        ...(decision==="WRITTEN_OFF"?{confirm:data.has("confirm")}:{})};
      const current=JSON.stringify(p);if(previous&&previous!==current)request=crypto.randomUUID();previous=current;
      const r=await W.call("icase_stocktake_resolve_serial",{p_store:review.store,p,p_request:request});
      if(review.store!==W.store())return;
      W.refresh();App.toast(r.decision==="WRITTEN_OFF"?"Списание проведено · "+r.number:"Решение сохранено");
      App.closeModal();await openSerialReview(review.id);
    });
  };
  ACT.wfSerialReviewScan=()=>App.scan({title:"Серийный номер найденного экземпляра",onCode:code=>{
    const input=document.querySelector("#wfSerialReviewForm input[name=code]");
    if(input&&!input.disabled)input.value=code;
    return false;
  }});
  ACT.wfOpenCount=async id=>{
    const store=W.store(),r=await W.read("inventoryCount",{id});if(W.store()!==store)return;
    W.drawer("Сверка "+r.number,`<p>${esc(dateDisplay(r.postedAt))}${r.reason?" · "+esc(r.reason):""}</p>`+
      tables(["Товар","По учёту","Фактически","Разница"],r.lines.map(x=>[x.name+(x.code?" · "+x.code:""),qtyText(x.expected),x.counted==null?"—":qtyText(x.counted),
        x.difference==null?"—":(Number(x.difference)>0?"+":"")+qtyText(x.difference)]))+
      (r.lines.some(x=>x.code&&Number(x.difference)<0)?button("Разобрать серийную недостачу","wfSerialReview",id,"pri"):""));
  };
  function transfers(rows){
    visibleTransfers=new Map(rows.slice(0,50).map(r=>[r.id,r]));
    return rows.length?`<section class="wf-panel">${rows.slice(0,50).map(r=>`<button class="wf-item" data-act="wfMoveOpen" data-id="${esc(r.id)}"><span><b>${esc(r.number)} · ${esc(r.name)}</b><small>${esc(r.source)} → ${esc(r.target)} · ${esc(qtyText(r.quantity))}</small></span>${W.badge(moveStatus(r))}</button>`).join("")}</section>${W.paging(rows,movePage,"wfMovePage")}`:
      W.empty("Перемещений пока нет",W.writable()?"wfMoveNew":"","+ Перемещение");
  }
  function journal(rows){
    return rows.length?`<section class="wf-panel">${rows.slice(0,50).map(d=>`<div class="wf-item"><span>${esc(d.number)} · ${esc(docLabels[d.kind]||d.kind)}<small>${esc(dateDisplay(d.postedAt))}</small>${d.reason?`<small class="muted">${esc(d.reason)}</small>`:""}</span>${d.kind==="RECEIVE"?button("Ценники","wfBatchLabels",d.id):d.kind==="STOCKTAKE"?button("Сверка","wfOpenCount",d.id):""}</div>`).join("")}</section>${W.paging(rows,docsPage,"wfDocsPage")}`:
      W.empty("Документов по этому фильтру нет");
  }
  let activeCount=null,countPage=0,countQ="",countFilter="",countRows=new Map();
  const countText=x=>x==null?"Не считали":qtyText(x);
  const countStatus=x=>x.counted==null?"Не считали":x.tracking==="SERIALIZED"?(Number(x.counted)>0?"Найден":"Не найден"):qtyText(x.counted);
  function countCommand(action,p,request=crypto.randomUUID(),store=W.store()){
    return W.call("icase_stocktake_command",{p_store:store,p_action:action,p,p_request:request});
  }
  function countForm(id,action,body,done,draft=activeCount){
    const store=W.store();let request=crypto.randomUUID(),previous="";
    W.form(document.getElementById(id),async data=>{
      if(W.store()!==store)throw Error("Точка изменилась. Откройте форму заново");
      const p={...(draft?{id:draft.id,revision:draft.revision}:{}),...body(data)},next=JSON.stringify(p);
      if(previous&&previous!==next)request=crypto.randomUUID();
      previous=next;
      const r=await countCommand(action,p,request,store);
      if(W.store()!==store)return;
      App.closeModal();W.refresh();done?.(r);
    });
  }
  ACT.wfFullCountStart=()=>{
    W.drawer("Инвентаризация торгового зала",'<form id="wfCountStart"><p>CRM зафиксирует остатки торгового зала. Резерв, товары в пути и другие склады не входят в пересчёт. Черновик сохранится на сервере.</p>'+footer("Создать черновик")+'</form>');
    countForm("wfCountStart","start",()=>({}),()=>{countPage=0;countQ=countFilter="";App.toast("Пересчёт открыт")},null);
  };
  ACT.wfFullCountPage=n=>{countPage=Number(n);App.schedule()};
  ACT.wfFullCountScan=()=>{
    const el=document.querySelector("#wfCountScanForm input[name=code]");
    if(!el)return;
    return App.scan({title:"Серийный номер при инвентаризации",onCode:code=>{
      if(!el.isConnected)return false;
      el.value=code;el.form.requestSubmit();return false;
    }});
  };
  ACT.wfFullCountItem=id=>{
    const row=countRows.get(id);if(!row||!activeCount||!W.writable())return;
    if(row.tracking==="SERIALIZED"){
      W.drawer(row.name,'<p>'+esc(row.code||"Нет кода")+' · '+esc(countStatus(row))+'</p>'+
        (row.counted===0?"<p>Если экземпляр нашёлся, отсканируйте его, чтобы исправить отметку.</p>":
          '<form id="wfCountMissing"><p>Недостача попадёт в ведомость. Серийный товар не будет списан автоматически.</p>'+footer("Отметить «Не найден»")+'</form>'));
      if(document.getElementById("wfCountMissing"))countForm("wfCountMissing","missing",()=>({lineId:id}),()=>App.toast("Недостача отмечена"));
    }else countQuantity(row);
  };
  function countQuantity(row,found=false){
    const expected=Number(row.expected)||0,step=row.tracking==="CONSUMABLE_SHEET"?".001":"1";
    W.drawer(row.name,`<form id="wfCountQuantity"><p>По учёту: ${esc(qtyText(expected))}</p>
     ${field("Фактическое количество",`<input name="quantity" type="number" min="${found?step:"0"}" max="1000000" step="${step}" required value="${esc(row.counted??"")}">`)}
     <div id="wfCountUnitCost" hidden>${field("Себестоимость единицы излишка, ₽",`<input name="unitCost" type="number" min="0" max="999999999.99" step=".01" value="${esc(row.unitCost??"")}">`)}</div>
     ${footer("Сохранить количество")}</form>`);
    const form=document.getElementById("wfCountQuantity"),cost=document.getElementById("wfCountUnitCost");
    const sync=()=>{const need=Number(form.elements.quantity.value)>expected||found;cost.hidden=!need;form.elements.unitCost.required=need};
    form.elements.quantity.oninput=sync;sync();
    countForm("wfCountQuantity","quantity",data=>({...Object.fromEntries(data),...(found?{variantId:row.id}:{lineId:row.id})}),()=>App.toast("Количество сохранено"));
  }
  ACT.wfFullCountFind=()=>{
    const store=W.store();
    W.drawer("Добавить обнаруженный товар",'<form id="wfCountFind">'+field("Название, артикул или штрихкод",'<input name="q" type="search" maxlength="160" required>')+footer("Найти в каталоге")+'</form><div id="wfCountFindResults"></div>');
    W.form(document.getElementById("wfCountFind"),async data=>{
      const rows=await W.read("catalog",{q:data.get("q")});
      if(store!==W.store())return;
      const out=document.getElementById("wfCountFindResults");if(!out)return;
      const goods=rows.filter(r=>r.tracking==="BATCH_FIFO"||r.tracking==="CONSUMABLE_SHEET");
      out.innerHTML=goods.length?goods.map(r=>button(r.name,"wfFullCountFound",r.id)).join(""):W.empty("Подходящих товаров нет");
    });
  };
  ACT.wfFullCountFound=async id=>{
    const store=W.store(),[row]=await W.read("catalog",{id});
    if(!row||store!==W.store()||!activeCount)return;
    countQuantity(row,true);
  };
  ACT.wfFullCountPost=()=>{
    const d=activeCount;if(!d||d.stale||d.pending)return;
    W.drawer("Провести инвентаризацию",'<form id="wfCountPost">'+field("Основание",'<textarea name="reason" maxlength="500" required></textarea>')+
      '<p>Количественные расхождения изменят остатки торгового зала.</p>'+
      (d.serialMissing?'<label class="wf-check"><input type="checkbox" name="confirmSerialReview" required> Серийную недостачу проверим отдельно. Автоматического списания не будет.</label>':"")+
      footer("Провести одним документом")+'</form>');
    countForm("wfCountPost","post",data=>({reason:data.get("reason"),confirmSerialReview:data.has("confirmSerialReview")}),r=>{
      kindFilter="STOCKTAKE";moveTab="journal";docsPage=0;App.schedule();App.toast("Инвентаризация проведена · "+r.number);
    },d);
  };
  ACT.wfFullCountCancel=()=>{
    W.drawer("Отменить пересчёт",'<form id="wfCountCancel"><p>Остатки не изменятся. Если нужно сохранить результаты, сначала выгрузите ведомость из черновика.</p>'+footer("Отменить пересчёт")+'</form>');
    countForm("wfCountCancel","cancel",()=>({}),()=>{App.toast("Пересчёт отменён");countPage=0});
  };
  ACT.wfFullCountExport=async()=>{
    const store=W.store(),draft=activeCount;if(!draft)return;
    const rows=[];
    for(let offset=0;offset<draft.total;offset+=50){
      if(W.store()!==store)throw Error("Точка изменилась. Повторите выгрузку");
      const part=await W.read("fullcountLines",{id:draft.id,offset});
      rows.push(...part.slice(0,50));
    }
    const current=await W.read("fullcountDraft");
    if(W.store()!==store||current?.id!==draft.id||current.revision!==draft.revision||rows.length!==draft.total)
      throw Error("Черновик изменился. Обновите список и повторите выгрузку");
    const csvCell=x=>{const s=String(x??"");return '"'+(/^[=+@\-\s]/u.test(s)?"'":"")+s.replaceAll('"','""')+'"'};
    const output=[["Товар","Артикул","Серийный номер","По учёту","Фактически"],
      ...rows.map(r=>[r.name,r.sku,r.code?"'"+r.code:"",qtyText(r.expected),countText(r.counted)])].map(row=>row.map(csvCell).join(";")).join("\r\n");
    const url=URL.createObjectURL(new Blob(["\uFEFF",output],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="inventory-draft.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  };
  function countDraft(d){
    activeCount=d;
    if(!d)return W.empty("Нет открытой инвентаризации торгового зала",W.writable()?"wfFullCountStart":"","Начать пересчёт");
    const writable=W.writable();
    return `<section class="wf-panel"><h2>Пересчёт торгового зала</h2><p>Начат ${esc(dateDisplay(d.startedAt))} · посчитано ${d.total-d.pending} из ${d.total} · расхождений ${d.diff}</p>
      ${d.stale?'<p class="wf-error" role="alert">После начала пересчёта остатки изменились. Выгрузите результаты для сверки и начните новый пересчёт.</p>':""}
      ${writable&&!d.stale?`<form id="wfCountScanForm"><div class="wf-pair">${field("IMEI или серийный номер",'<input name="code" required maxlength="100" autocomplete="off">')}
        ${button("Камера","wfFullCountScan")}</div>${footer("Отметить найденным")}</form>`:""}
      <div class="wf-toolbar">${writable&&!d.stale?button("Добавить излишек","wfFullCountFind"):""}${button("Выгрузить черновик","wfFullCountExport")}
        ${writable&&!d.stale&&!d.pending?button("Провести","wfFullCountPost","","pri"):""}${writable?button("Отменить пересчёт","wfFullCountCancel"):""}</div></section>
      <div class="wf-toolbar"><input id="wfCountQuery" type="search" aria-label="Поиск по ведомости" placeholder="Товар, артикул или серийный номер" value="${esc(countQ)}">
      <select id="wfCountFilter" aria-label="Фильтр ведомости">${W.options([["","Все позиции"],["pending","Не считали"],["diff","С расхождениями"]],countFilter)}</select></div>
      ${W.content(W.data("fullcountLines",{id:d.id,revision:d.revision,q:countQ,filter:countFilter,offset:countPage}),rs=>{
        countRows=new Map(rs.slice(0,50).map(x=>[x.id,x]));
        if(!rs.length)return W.empty("В этом списке нет позиций");
        return `<section class="wf-panel">${rs.slice(0,50).map(r=>`<div class="wf-item"><span><b>${esc(r.name)}</b><small>${r.code?esc(r.code)+" · ":""}По учёту ${esc(qtyText(r.expected))} · ${esc(countStatus(r))}</small></span>
         ${writable&&!d.stale?button(r.tracking==="SERIALIZED"?"Проверить":"Ввести факт","wfFullCountItem",r.id):""}</div>`).join("")}</section>${W.paging(rs,countPage,"wfFullCountPage")}`;
      })}`;
  }
  let bridgeTab="stock",bridgePage=0,bridgeFilter="different",bridgeOwner=null;
  const bridgeCatalogState={ready:"Можно перенести",same:"Уже в новом учёте",kept:"Сохранены данные нового учёта",review:"Нужна проверка"};
  const bridgeIssues={invalidProduct:"Проверьте название, цену или минимум",commissionNeedsReview:"Комиссия переносится отдельно",
    trackingMismatch:"Разный тип учёта",categoryWithoutPath:"Не найден путь категории",occupiedModelId:"ID модели занят",
    duplicateSourceCode:"Код повторяется в исходном каталоге",codeAlreadyUsed:"Код есть у другой карточки нового учёта"};
  const bridgeAreas={SHOWROOM:"Торговый зал",SERVICE_PARTS:"Запчасти"};
  ACT.wfBridgeTab=t=>{bridgeTab=t;bridgePage=0;bridgeFilter=t==="catalog"?"":"different";App.schedule()};
  ACT.wfBridgePage=n=>{bridgePage=Number(n);App.schedule()};
  ACT.wfBridgeImport=()=>{
    const store=W.store(),r=bridgeOwner;if(!r?.ready||!W.writable())return;
    W.drawer("Перенести справочник товаров",`<form id="wfBridgeImport"><p>Будет создано карточек: ${r.ready}. Существующие карточки и остатки не изменятся. Конфликты останутся в списке проверки.</p>`+
      footer("Создать карточки")+"</form>");
    const req=crypto.randomUUID();
    W.form(document.getElementById("wfBridgeImport"),async()=>{
      if(store!==W.store())throw Error("Точка изменилась. Обновите сверку");
      const done=await W.call("icase_legacy_catalog_import",{p_store:store,p:{fingerprint:r.fingerprint},p_request:req});
      if(store!==W.store())return;
      App.closeModal();bridgePage=0;W.refresh();App.toast("Создано карточек · "+done.created);
    });
  };
  function legacyBridge(){
    if(!storeRole("OWNER","MANAGER"))return W.empty("Сверка доступна владельцу и управляющему");
    const catalog=bridgeTab==="catalog",options=catalog?[["","Все карточки"],["ready","К переносу"],["review","На проверку"],["kept","Сохранены новые данные"]]:
      [["different","С расхождениями"],["","Все позиции"]];
    const load=W.data(catalog?"legacyCatalog":"legacyBalances",{offset:bridgePage,filter:bridgeFilter});
    return `<div class="wf-toolbar" style="min-width:0;max-width:100%;overflow:hidden">${tabs([["stock","Остатки и коды"],["catalog","Справочник товаров"]],bridgeTab,"wfBridgeTab",true)}
     <select id="wfBridgeFilter" aria-label="Фильтр сверки">${W.options(options,bridgeFilter)}</select>${button("Обновить","wfRetry")}</div>`+
     W.content(load,r=>{
      if(!r.sourceReady)return W.empty("Старый учёт недоступен на этом сервере");
      if(r.ownerRequired)return W.empty("Перенос общего справочника доступен владельцу компании");
      if(catalog){
        bridgeOwner=r;
        return metrics([["Карточек в источнике",r.total],["К переносу",r.ready],["Сопоставлено",r.matched],["На проверку",r.review]])+
          (r.ready&&W.writable()?button("Перенести карточки","wfBridgeImport","","pri"):"")+
          "<p>Источник — каталог прежней CRM, включая уже загруженные в неё позиции «МойСклад». Существующие карточки не перезаписываются.</p>"+
          (r.rows.length?'<section class="wf-panel">'+r.rows.slice(0,50).map(x=>`<div class="wf-item"><span><b>${esc(x.name)}</b>
           <small>${esc([x.sku,x.barcode].filter(Boolean).join(" · "))}</small><small>${esc(bridgeIssues[x.issue]||bridgeCatalogState[x.state])}</small></span></div>`).join("")+
           "</section>"+W.paging(r.rows,bridgePage,"wfBridgePage"):W.empty("Нет карточек по этому фильтру"));
      }
      return "<p>Сверка сравнивает остатки прежней CRM и нового учёта. Продажи и движения после переключения могут объяснять разницу. Сверка ничего не проводит.</p>"+
        (!r.mappingValid?'<div class="wf-error" role="alert">Не все склады точки сопоставлены. Сравниваются только склады с подтверждённой привязкой.</div>':"")+
        (r.areas.length?finSection("Сопоставленные склады",finTable(["Склад","Прежний учёт","Новый учёт","Расхождений"],
          r.areas.map(a=>[bridgeAreas[a.area]||a.area,qtyText(a.source),qtyText(a.target),a.discrepancies]),[1,2,3])):"")+
        (r.unmapped.length?finSection("Склады вне сверки",finTable(["Склад","Принадлежность","Остаток"],
          r.unmapped.map(a=>[a.name,a.shared?"Общий склад":"Склад точки без привязки",qtyText(a.quantity)]),[2])):"")+
        (r.rows.length?finSection("Позиции",finTable(["Товар","Склад","Было в прежнем учёте","В новом учёте","Серийные расхождения"],
          r.rows.slice(0,50).map(x=>[x.name,bridgeAreas[x.area]||x.area,qtyText(x.source_qty),qtyText(x.target_qty),
           "Только в прежнем "+x.source_only_codes+" · только в новом "+x.target_only_codes+" · без кода "+x.missing_codes]),[2,3]))+
          W.paging(r.rows,bridgePage,"wfBridgePage"):W.empty("Нет позиций по этому фильтру"));
    });
  }
  W.wrap("docs",{actions:()=>W.context.receiving!=="none"?button("+ Приёмка","wfReceive")+
    (manageStock()&&W.writable()?button("+ Перемещение","wfMoveNew","","pri"):""):"",
    render(){
      if(!manageStock())return W.empty("Журнал доступен сотрудникам склада");
      if(docStore!==W.store()){docStore=W.store();bridgeOwner=null;bridgePage=0;moveTab="journal";movePage=docsPage=0;kindFilter="";visibleTransfers.clear();activeCount=null;countRows.clear();countPage=0;countQ=countFilter=""}
      return `<div class="wf-screen"><div class="wf-toolbar" style="min-width:0;max-width:100%;overflow:hidden">${tabs([["journal","Документы"],["moves","Перемещения"],["count","Инвентаризация"],["parts","Запчасти"],...(storeRole("OWNER","MANAGER")?[["bridge","Сверка переноса"]]:[])],moveTab,"wfDocTab",true)}
       ${moveTab==="journal"?`<select id="wfDocKind" aria-label="Тип документа">${W.options(stockDocKinds,kindFilter)}</select>`:""}</div>
       ${moveTab==="moves"?W.content(W.data("inventoryTransfers",{offset:movePage}),transfers):
         moveTab==="bridge"?legacyBridge():moveTab==="count"?W.content(W.data("fullcountDraft"),countDraft):moveTab==="parts"?W.content(W.data("servicePartQueue",{offset:partQueuePage}),servicePartQueue):W.content(W.data("inventoryJournal",{offset:docsPage,kind:kindFilter}),journal)}</div>`;
    },after(){
      const filter=document.getElementById("wfDocKind");if(filter)filter.onchange=()=>{kindFilter=filter.value;docsPage=0;App.schedule()};
      const count=document.getElementById("wfCountFilter");if(count)count.onchange=()=>{countFilter=count.value;countPage=0;App.schedule()};
      filteredInput("wfCountQuery",countQ,q=>{countQ=q;countPage=0;App.schedule()});
      const bridge=document.getElementById("wfBridgeFilter");if(bridge)bridge.onchange=()=>{bridgeFilter=bridge.value;bridgePage=0;App.schedule()};
      const scan=document.getElementById("wfCountScanForm");
      if(scan)countForm("wfCountScanForm","scan",data=>({code:String(data.get("code")).trim()}),r=>App.toast(r.already?"Этот экземпляр уже отмечен":"Экземпляр найден"));
    }});
})();
