/* Касса в общей навигации CRM. */
"use strict";
(function(){
const {$,esc,num,ACT,pos:P}=App;
const cents=v=>Math.round(num(v)*100);
const sum=v=>Number(v).toLocaleString("ru-RU",{maximumFractionDigits:2})+" ₽";
const key=name=>"icase_till_"+name+"_"+App.me.id;
function read(name,fallback){try{return JSON.parse(localStorage.getItem(key(name)))??fallback}catch{return fallback}}
function write(name,value){try{localStorage.setItem(key(name),JSON.stringify(value))}catch{App.toast("Настройка действует до перезапуска")}}
// A batch must fill complete grid rows at 2, 3 and 4 columns.
const batchSize=60,spacers=new Map();
let owner,mode,folder="",scroll=0,visible=batchSize,feed,context,previous,section="";
const modes={all:"Список",folders:"Категории",grid:"Плитки"};
function resetFeed(){scroll=0;visible=batchSize;spacers.clear()}
function initCatalog(){
  if(owner!==App.me.id){
    owner=App.me.id;
    mode=read("mode","all");
    if(!Object.hasOwn(modes,mode))mode="all";
    folder=section="";resetFeed();
  }
}
const paths={
 tune:"M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
 expand:"M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5",shrink:"M4 9h5V4m6 0v5h5M9 20v-5H4m16 0h-5v5",back:"M20 12H4m7-7-7 7 7 7",
 grid:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
 folders:"M3 6h6l2 2h10v12H3zM5 3h5l2 2h7",all:"M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11",
 plus:"M4 12h16M12 4v16",scan:"M3 4v16M7 4v12M10 4v12M15 4v12M17 4v12M21 4v16",
 bag:"M2 9h20l-3 12H5zM6 9l4-6m8 6-4-6M10 13v4m4-4v4",
 trash:"M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7",
 hold:"M8 6v12m8-12v12M3 3h18v18H3z",next:"M9 5l7 7-7 7",
 person:"M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-2a8 6 0 0 1 16 0v2",
 discount:"M5 19 19 5M4 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M14 17a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
 phone:"M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm4 17h2",
 cover:"M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM8 5h4v4H8zM9 14a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
 audio:"M3 16v-4a9 9 0 0 1 18 0v4M3 13h4v7H5a2 2 0 0 1-2-2zM21 13h-4v7h2a2 2 0 0 0 2-2z",
 cable:"M4 2v4m4-4v4M3 6h6v3a3 3 0 0 1-6 0zM6 12v3a6 6 0 0 0 12 0v-3m-2-6h4v6h-4z",
 service:"M21 7a6 6 0 0 1-8 6L6 20a2 2 0 0 1-3-3l7-7a6 6 0 0 1 7-8l-4 4 4 4 4-4z",
 box:"M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M8 5l9 5"
};
const icon=k=>`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[k]}"/></svg>`;
const ib=(act,k,label,id="",attrs="")=>`<button class="t-icon" type="button" data-act="${act}" data-id="${esc(id)}" title="${label}" aria-label="${label}" ${attrs}>${icon(k)}</button>`;
const row=(act,label,id="",attrs="")=>`<button type="button" class="t-row" data-act="${act}" data-id="${esc(id)}" ${attrs}>${label}${icon("next")}</button>`;
function badge(name){
  return `<span class="t-badge" aria-hidden="true">${esc(name.slice(0,2))}</span>`;
}
function productIcon(name,service){
  if(service)return "service";
  if(/чехол|кейс|бампер/i.test(name))return "cover";
  if(/кабель|заряд|адаптер/i.test(name))return "cable";
  if(/наушник|airpods/i.test(name))return "audio";
  return /iphone|телефон|смартфон|айфон|galaxy/i.test(name)?"phone":"box";
}
function productDetails(p,name){
  if(!p)return "";
  const title=String(name||"").toLowerCase();
  const details=[p.memory,p.color].filter(v=>v&&!title.includes(String(v).toLowerCase())).join(" · ");
  return details?`<span class="t-detail">${esc(details)}</span>`:"";
}
const customButton=()=>`<button type="button" class="t-custom" data-act="tCustom">${icon("plus")}Вне каталога</button>`;
function catalog({allCatalog,activeServices,wh,cartByPid,stockUnits,point,sh,st}){
  const folders=new Map(),entries=[];
  const inCart=new Set(P.cart.map(i=>i.unitId).filter(Boolean));
  for(const p of allCatalog){
    const path=App.catName(p);
    const inFolder=!folder||path===folder||path.startsWith(folder+" / ");
    if(mode==="folders"||mode==="grid"){
      if(!inFolder)continue;
      if(path!==folder&&path!=="Без категории"){
        const next=path.slice(folder?folder.length+3:0).split(" / ")[0];
        const full=folder?folder+" / "+next:next;
        folders.set(full,next);continue;
      }
    }
    entries.push([p,false]);
  }
  if(activeServices.length){
    if((mode==="folders"||mode==="grid")&&!folder)folders.set("Услуги","Услуги");
    else if(!folder||folder==="Услуги")for(const s of activeServices)
      entries.push([s,true]);
  }
  if(mode==="all")entries.sort(([a],[b])=>App.coll(a.name,b.name));
  const cards=[...folders],count=cards.length+entries.length;
  const renderFolder=([full,title])=>`<button class="t-folder" data-act="tFolder" data-id="${esc(full)}">${icon("folders")}<b>${esc(title)}</b>${icon("next")}</button>`;
  const renderItem=([p,service])=>{
    const units=service?[]:stockUnits(p,wh).filter(u=>!inCart.has(u.id));
    const available=service?null:Math.max(0,(wh?App.freeQty(p,wh):0)-(cartByPid[p.id]||0));
    const price=units.length?units.reduce((a,u)=>Math.min(a,App.unitPrice(u,p)),Infinity):p.price;
    const meta=service?"Услуга":`<span class="t-stock"${available===0?' title="Нет на точке"':""}>${available} шт.</span>`;
    const added=!service&&cartByPid[p.id];
    return `<div class="t-item${available===0?" unavailable":""}"><button class="t-product" data-act="${service?"posQuickService":"posAdd"}" data-id="${esc(p.id)}" title="${esc(p.name)}">
      <span class="t-thumb">${icon(productIcon(p.name,service))}</span>
      <span class="t-name">${esc(p.name)}${service?"":productDetails(p,p.name)}</span>
      <small>${meta}</small><b>${units.length>1?"от ":""}${sum(price)}</b>
      <span class="t-add-mark" aria-hidden="true">${added||icon(available===0?"next":"plus")}</span></button></div>`;
  };
  // Folders and items share one offset, including batches spanning the boundary.
  const rows=(start,end)=>cards.slice(start,end).map(renderFolder).join("")+
    entries.slice(Math.max(0,start-cards.length),Math.max(0,end-cards.length)).map(renderItem).join("");
  visible=Math.min(count,Math.max(1,Math.ceil(visible/batchSize))*batchSize);
  for(const start of spacers.keys())if(start+batchSize>=visible)spacers.delete(start);
  const chunk=start=>{
    const height=spacers.get(start);
    return height?`<div class="t-chunk" style="height:${height}px"></div>`:
      `<div class="t-chunk">${rows(start,start+batchSize)}</div>`;
  };
  const chunks=[];
  for(let start=0;start<visible;start+=batchSize)chunks.push(chunk(start));
  feed={rows,count,chunk};
  return `<div class="t-filter">${Object.entries(modes).map(([k,l])=>`<button type="button" class="t-icon" data-act="tMode" data-id="${k}" aria-label="${l}" title="${l}" aria-pressed="${mode===k}">${icon(k)}<span>${l}</span></button>`).join("")}
    ${ib("camScan","scan","Сканировать штрихкод","posQ")}${ib("tAdd","plus","Добавить позицию")}</div>
    <div class="t-context">${App.can("shift")&&!App.restoredPos?`<button type="button" class="t-shift" data-act="tShift" aria-haspopup="dialog" title="${esc(point.name)}"><b>${esc(point.name)}</b><span class="${sh?"t-open":""}">${sh?"Смена открыта":"Открыть смену"}</span></button>`:`<div>${esc(point.name)}${sh?'<span class="t-open">Смена открыта</span>':st.requireShift?'<span>Смена закрыта</span>':''}</div>`}
      ${wh&&App.can("receive")&&ACT.quickReceive&&App.valueError&&App.scan?`<button type="button" class="t-custom t-receive" data-act="quickReceive">${App.ico("inbound")}Приёмка</button>`:""}${customButton()}</div>
    ${folder?`<div class="t-path">${ib("tUp","back","Назад к категориям")}<strong>${esc(folder)}</strong></div>`:""}
    <div id="plist" class="t-results ${mode==="grid"?"t-grid":""}">${chunks.join("")||'<p class="t-empty">Здесь пока нет товаров</p>'}</div>`;
}
function quickMethods(c){
  if(!c.nPos||!c.wh||c.issues.size||(!c.sh&&c.st.requireShift)||!App.can("sale"))return "";
  return `<button type="button" class="t-quick" data-act="tQuick" data-id="exact">Наличные</button>
    <button type="button" class="t-quick" data-act="tQuick" data-id="noncash">Карта</button>`;
}
function receipt({t,sh,st,wh,nPos,clientPanel,trade,parkedCount,parkNotice,issues}){
  const closed=!sh&&st.requireShift,canOpen=!App.restoredPos&&App.can("shift");
  return `<section id="pos-panel-cart" tabindex="-1" aria-label="Чек">
    <header class="t-bar">${ib("posStep","back","Вернуться в каталог","catalog",'id="tBack"')}<strong>Чек${nPos?" · "+nPos:""}</strong>
      ${parkedCount?row("tHeld","Отложено · "+parkedCount):""}
      ${ib("tPark","hold","Отложить чек · F4","",nPos?"":"disabled")}
      ${ib("posAskClear","trash","Очистить чек","",nPos?"":"disabled")}</header>
    ${parkNotice?`<p class="hint warn" role="status">${esc(parkNotice)}</p>`:""}
    <div class="clist">${P.cart.map((i,k)=>`<button class="cline" data-act="tEdit" data-id="${k}">
      <span class="t-index">${k+1}.</span><span class="t-badge">${icon(productIcon(i.name,i.kind==="service"))}</span><span class="t-caption"><b>${esc(i.name)}</b>
      ${i.productId?productDetails(App.byId("products",i.productId),i.name):`<span class="t-detail">${i.kind==="service"?"Услуга":"Товар вне каталога"}</span>`}
      <small>${i.serial?esc(i.serial)+" · ":""}${i.qty} × ${sum(i.price)}${i.disc?" − "+sum(i.disc):""}</small>
      ${issues.has(k)?`<small class="t-issue">${esc(issues.get(k))}</small>`:""}</span>
      <strong>${sum((cents(i.price)*i.qty-cents(i.disc))/100)}</strong>${icon("next")}</button>`).join("")||
      '<div class="t-blank">'+icon("bag")+'<b>Чек пока пуст</b><span>Выберите товар в каталоге или отсканируйте штрихкод</span></div>'}</div>
    <div id="pos-panel-pay" tabindex="-1">
      <div class="t-add-line"><button type="button" data-act="posStep" data-id="catalog">${icon("plus")}Из каталога</button>${customButton()}</div>
      ${section?`<div class="t-options"><button class="btn" data-act="tSection">Готово</button>${section==="customer"?clientPanel:trade}</div>`:""}
      ${row("tDiscount",icon("discount")+"Скидка на чек <b>"+(t.disc?sum(t.disc):"")+"</b>","",""+(nPos?"":"disabled"))}
      ${row("tSection",icon("person")+esc(P.name||P.phone||"Покупатель"),"customer")}
      ${P.tiAmt||P.tiDev?row("tSection","Trade-in · "+sum(P.tiAmt),"trade"):""}
      ${!wh?'<p class="hint bad" role="status">Для точки нужен действующий склад кассы.</p>':""}
      ${closed?`<p class="hint" role="status">${canOpen?"Оплата после открытия смены":"Попросите ответственного открыть смену."}</p>`:""}
      <div class="t-checkout">${quickMethods({wh,nPos,sh,st,issues})}
      <button class="t-total" id="tPay" data-act="${closed?"tShift":"tPay"}" ${(closed?!canOpen:!wh||!nPos)?"disabled":""}>
        <span>${closed?(canOpen?"Открыть смену":"Смена закрыта"):issues.size?"Проверить чек":"К оплате"}</span><b id="posTotal">${sum(t.total)}</b>${icon("next")}</button></div>
    </div></section>`;
}
function actions(){
  const expanded=$("#main").classList.contains("t-expanded");
  return `<button class="btn" data-act="tMenu">Операции</button>
    <button class="btn t-expand" data-act="tExpand" aria-pressed="${expanded}" aria-label="${expanded?"Вернуть меню CRM":"На весь экран"}" title="${expanded?"Вернуть меню CRM":"На весь экран"}">${icon(expanded?"shrink":"expand")}</button>`;
}
ACT.tExpand=()=>{
  $("#main").classList.toggle("t-expanded");
  App.render();
  $('[data-act="tExpand"]')?.focus({preventScroll:true});
};
function render(c){
  initCatalog();
  context=c;
  const {wh,point,nPos,t,history}=c;
  if(previous!==point.id){previous=point.id;folder=section="";resetFeed()}
  const screen=App.ui.posStep==="cart"||App.ui.posStep==="pay"?"cart":"catalog";
  const search=App.posSearchField().replace("Товар / код","Товар, код или IMEI");
  return `<div class="till" data-screen="${screen}">
    <section id="pos-panel-catalog" tabindex="-1" aria-label="Каталог">
      <div class="t-mobile-checkout"><button id="pos-step-cart" class="t-mobile-total${nPos?"":" t-zero"}" data-act="posStep" data-id="cart">
        <span>${c.issues.size?"Проверить чек":"Чек"} · <b>${nPos}</b></span> <span>${sum(t.total).replace(" ₽","&nbsp;₽")}</span>${icon("next")}
      </button>${quickMethods(c)}</div>
      <div class="pos-search">${search}${wh&&App.can('sale')?`<button type="button" class="t-match" data-act="tMatch" aria-haspopup="dialog" title="Подбор по характеристикам">${icon('tune')}Подбор</button>`:''}</div>
      ${!wh?row("posWhDlg","Выбрать склад кассы","",""+(App.can("settings")?"":"disabled")):""}
      ${catalog(c)}
      <footer class="t-status">${!history&&!App.restoredPos?`<small>${esc(c.notice)}</small>`:""}${App.posCache?.status()||""}</footer>
    </section>${receipt(c)}
    </div>`;
}
function after(){
  const list=$("#plist");if(!list)return;
  const {rows,count,chunk}=feed;
  const extend=()=>{
    if(!list.isConnected||!list.clientHeight||!count)return;
    scroll=list.scrollTop;
    const more=visible<count&&list.scrollHeight-scroll<=list.clientHeight*2;
    // Keep the measured space for distant batches, never detached product data.
    // Read all bounds before changing the DOM to avoid repeated layout passes.
    let changed=false;
    if(visible>batchSize*3||spacers.size){
      const viewport=list.getBoundingClientRect();
      const batches=Array.from(list.children,el=>[el,el.getBoundingClientRect()]);
      batches.forEach(([el,rect],i)=>{
        const start=i*batchSize;
        const near=rect.bottom>=viewport.top-viewport.height&&rect.top<=viewport.bottom+viewport.height;
        if(near&&!el.childElementCount){
          el.innerHTML=rows(start,start+batchSize);
          el.style.height="";
          spacers.delete(start);
          changed=true;
        }else if(!near&&el.childElementCount&&!el.contains(document.activeElement)){
          spacers.set(start,rect.height);
          el.style.height=rect.height+"px";
          el.replaceChildren();
        }
      });
    }
    if(more){
      list.insertAdjacentHTML("beforeend",chunk(visible));
      visible=Math.min(count,visible+batchSize);
    }
    if(more||changed)requestAnimationFrame(extend);
  };
  list.scrollTop=scroll;
  list.onscroll=extend;
  if(visible<count||spacers.size)requestAnimationFrame(extend);
  const lines=$(".till .clist");
  lines.scrollTop=App.ui.tLineScroll||0;
  lines.onscroll=()=>{if(lines.isConnected)App.ui.tLineScroll=lines.scrollTop};
}
function reset(){section="";App.ui.tLineScroll=0}
function refresh(){resetFeed();App.render()}
ACT.tMode=k=>{
  if(!Object.hasOwn(modes,k))return;
  if(k==="all"||k===mode)folder="";
  mode=k;write("mode",mode);refresh();
};
ACT.tFolder=id=>{folder=id;refresh()};
ACT.tUp=()=>{folder=folder.split(" / ").slice(0,-1).join(" / ");refresh()};

// Build only on demand. Keep the exact unit, its condition and its own price
// together; two phones on the same product card need not match the same filters.
function modelWords(value){
  return String(value||'').toLowerCase().replace(/ё/g,'е').replace(/айфон/g,'iphone').replace(/про(?=макс|[^а-я]|$)/g,'pro ')
    .replace(/макс/g,'max').replace(/promax/g,'pro max').replace(/гб/g,'gb').replace(/тб/g,'tb')
    .replace(/([a-zа-я])(\d)/g,'$1 $2').replace(/(\d)([a-zа-я])/g,'$1 $2').split(/[^a-zа-я0-9]+/).filter(Boolean);
}
function memoryLabel(value){
  const raw=String(value||'').trim(),m=raw.match(/^(\d+)\s*(гб|gb|тб|tb)?$/i);
  return m?m[1]+(/тб|tb/i.test(m[2])?' ТБ':' ГБ'):'';
}
function deviceOptions(wh,only=null){
  const rows=[],inCart=new Set(),qty=new Map();
  for(const i of P.cart){
    if(i.unitId)inCart.add(i.unitId);
    if(i.productId)qty.set(i.productId,(qty.get(i.productId)||0)+num(i.qty));
  }
  for(const p of only?[App.byId('products',only)]:App.S.products){
    if(!App.retailProduct(p)||p.approval==='pending_create'||!p.stock?.[wh])continue;
    const memory=memoryLabel(p.memory),color=String(p.color||'').trim();
    if(!p.trackSerial&&!memory&&!p.model&&!App.isDevice(p))continue;
    const left=App.freeQty(p,wh)-(qty.get(p.id)||0);if(left<=0)continue;
    const words=modelWords([p.brand,p.model,p.name,memory,color].join(' '));
    const units=p.trackSerial?App.grpOf(App.S.units,'productId',p.id).filter(u=>
      u.whId===wh&&u.status==='in_stock'&&!inCart.has(u.id)&&!App.localPos?.held(u.id)):[null];
    // Never guess which serials are available if the stock ceiling disagrees.
    if(p.trackSerial&&units.length>left)continue;
    for(const u of units){
      const condition=u?.condition||p.condition||'',battery=u?u.batteryHealth:p.batteryHealth;
      const price=App.kopeks(App.unitPrice(u,p));
      const codes=[u?.imei,u?.imei2,u?.serialNo,p.sku,p.barcode,p.serial].filter(Boolean).map(x=>String(x).trim().toLowerCase());
      rows.push({pid:p.id,uid:u?.id,name:p.name,memory,color,condition,battery,price,words,codes,
        code:u?App.unitCode(u):p.sku,qty:u?1:left});
    }
  }
  return rows.sort((a,b)=>a.price-b.price||App.coll(a.name,b.name)||App.coll(a.uid||a.pid,b.uid||b.pid));
}
ACT.tMatch=()=>{
  const wh=App.posWarehouse(),staff=App.me.id;
  if(!wh||!App.can('sale')||App.ui.view!=='pos')return;
  const valid=()=>staff===App.me.id&&App.can('sale')&&App.ui.view==='pos'&&App.posWarehouse()===wh;
  const fields=[['memory','Память','Любая'],['color','Цвет','Любой'],['condition','Состояние','Любое']];
  let rows=deviceOptions(wh),limit=30;
  App.openModal(App.head('Подбор техники')+`<div class="device-match" data-nodirty>
    <div class="dm-caption"><span>${esc(App.point().name)} · свободно на кассе</span><button type="button" class="linkbtn" id="dmReset">Сбросить</button></div>
    <input type="search" id="dmQuery" value="${esc($('#posQ')?.value||'')}" placeholder="Модель, IMEI или S/N" aria-label="Модель, IMEI или S/N" autocomplete="off">
    <div class="dm-fields">
      ${fields.map(([key,label])=>`<label>${label}<select id="dm-${key}"></select></label>`).join('')}
      <label>АКБ от ${App.sel('dmBattery',[['','Любая'],[80,'80 %'],[85,'85 %'],[90,'90 %'],[95,'95 %'],[100,'100 %']])}</label>
      <label>Цена до, ₽<input id="dmMax" inputmode="decimal" placeholder="Без лимита" autocomplete="off"></label>
    </div>
    <div id="dmStatus" role="status"></div><div id="dmRows"></div>
  </div>`,{refresh:()=>reload()});
  const panel=$('.device-match'),list=$('#dmRows'),query=$('#dmQuery'),status=$('#dmStatus');
  function options(){
    for(const [key,,any] of fields){
      const el=$('#dm-'+key),values=new Set(rows.map(x=>x[key]).filter(Boolean));
      if(el.value)values.add(el.value);
      const current=el.value;
      el.replaceChildren(new Option(any,''),...[...values].sort(App.coll).map(v=>new Option(v,v)));
      el.value=current;
    }
  }
  function reload(){
    if(!valid()){App.closeModal();return}
    rows=deviceOptions(wh);options();draw();
  }
  function draw(){
    const raw=query.value.trim().toLowerCase(),words=modelWords(raw),max=$('#dmMax').value.trim();
    const budget=max?App.amountCents(max):Infinity,batt=num($('#dmBattery').value);
    const filters=fields.map(([key])=>[key,$('#dm-'+key).value]).filter(([,v])=>v);
    if(Number.isNaN(budget)){status.textContent='Укажите цену с точностью до копеек';list.replaceChildren();return}
    const exact=raw&&rows.some(x=>x.codes.includes(raw));
    const matches=x=>exact?x.codes.includes(raw):words.length&&words.every(w=>x.words.some(v=>/^\d+$/.test(w)?v===w:v.startsWith(w)));
    const items=rows.filter(x=>x.price<=budget&&(!batt||num(x.battery)>=batt)&&filters.every(([k,v])=>x[k]===v)&&(!raw||matches(x)));
    status.textContent=items.length?`Найдено: ${items.length} · сначала дешевле`:'Нет подходящей техники. Измените фильтры или проверьте остатки.';
    list.replaceChildren();
    for(const x of items.slice(0,limit)){
      const row=document.createElement('button');row.type='button';row.className='dm-item';
      const specs=[x.memory,x.color,x.condition,x.battery!=null&&x.battery!==''?'АКБ '+x.battery+'%':''].filter(Boolean);
      const code=x.uid?'•••• '+String(x.code).slice(-4):`${x.qty} шт.`;
      row.innerHTML=`<span><strong>${esc(x.name)}</strong><small>${esc(specs.join(' · '))}</small><small>${esc(code)}</small></span><span><b>${App.money(x.price/100)}</b><span>В чек +</span></span>`;
      row.onclick=()=>{
        if(!valid()){App.closeModal();return}
        const fresh=deviceOptions(wh,x.pid).find(y=>y.uid===x.uid);
        if(!fresh||(raw&&!matches(fresh))||['price','battery','memory','color','condition','name','code'].some(k=>fresh[k]!==x[k])){
          reload();App.toast('Цена, характеристики или остаток изменились. Выберите заново');return;
        }
        const count=P.cart.reduce((n,i)=>n+num(i.qty),0);
        App.posCart.posAdd(x.pid,x.uid?App.byId('units',x.uid):null);
        if(P.cart.reduce((n,i)=>n+num(i.qty),0)>count){App.ui.posSearch='';App.closeModal()}
      };
      list.append(row);
    }
    if(items.length>limit){
      const more=document.createElement('button');more.type='button';more.className='btn';more.textContent='Показать ещё';
      more.onclick=()=>{limit+=30;draw()};list.append(more);
    }
  }
  panel.oninput=()=>{limit=30;draw()};
  $('#dmReset').onclick=()=>{for(const el of panel.querySelectorAll('input,select'))el.value='';limit=30;draw()};
  options();draw();
};
ACT.tSection=id=>{section=section===id?"":id||"";App.ui.posStep="cart";App.closeModal();App.render();
  if(section)$(section==="customer"?"#posCustQ":"#posTiI")?.focus()};
ACT.tPark=()=>{if(ACT.posPark())App.closeModal()};
ACT.tCustom=()=>ACT.posCustom();
ACT.tHeld=()=>App.openModal(App.head("Отложенные чеки")+((context&&context.drafts?context.drafts():App.posDraftsHtml?App.posDraftsHtml():"")||"<p>Нет отложенных чеков</p>"));
ACT.tAdd=()=>App.openModal(App.head("Добавить позицию")+`<div class="t-dialog">
  ${row("posCustom","Разовая позиция или услуга")}
  ${App.can("stock")&&!App.localPos?.offline()?row("newProduct","Новый товар на складе"):""}
  </div>`);


// Work in kopecks. Only mutate the receipt on explicit save.
const decimal=App.amountCents;
function edit(k){
  const item=k==null?null:P.cart[k];
  if(k!=null&&!item)return;
  const totals=context.totals(),cart=P.cart.slice(),before=JSON.stringify(P);
  const product=item?.productId?App.byId("products",item.productId):null;
  const lineDiscounts=P.cart.reduce((a,b)=>a+cents(b.disc),0);
  let percent=item?!item.disc:!P.discSum;
  const discount=item?num(item.disc):P.discSum?totals.disc:num(P.discPct);
  const priceEditable=App.can("price");
  const number=(id,v,attrs="")=>`<input type="text" ${id==="tQty"||id==="tWarranty"?'inputmode="numeric"':'inputmode="decimal" data-money'} autocomplete="off" id="${id}" value="${esc(String(v).replace(".",","))}" ${attrs}>`;
  App.openModal(App.head(item?"Позиция":"Скидка на чек")+`<form id="tEdit" class="t-dialog">
    ${item?`<div class="t-summary">${badge(item.name)}<strong>${esc(item.name)}</strong>
      ${item.serial?`<small>${esc(item.serial)}</small>`:""}<span id="tBalance"></span></div>
      <label>Цена за единицу, ₽${number("tPrice",item.price,priceEditable?"":"readonly")}</label>
      <label for="tQty">Количество</label>
      <div class="t-stepper"><button type="button" id="tMinus" aria-label="Уменьшить">−</button>
      ${number("tQty",item.qty,item.unitId?"readonly":"")}<button type="button" id="tPlus" aria-label="Увеличить">+</button></div>
      ${item.productId?`<small>Гарантия · ${product?context.warranty(product):0} мес.</small>`:`<label>Гарантия, мес.${number("tWarranty",num(item.warranty))}</label>`}`:
      `<div class="t-sums"><span>Без скидок<b>${sum((cents(totals.sub)+lineDiscounts)/100)}</b></span>
      <span>Скидки на позиции<b>${sum(lineDiscounts/100)}</b></span><span>Подытог<b>${sum(totals.sub)}</b></span></div>`}
    <label for="tDiscount">Скидка</label>
    <div class="t-amount">${number("tDiscount",discount||"")}<button type="button" id="tPct">%</button><button type="button" id="tRub">₽</button></div>
    <div role="alert" class="badc" id="tProblem"></div>
    ${item?.productId&&!item.unitId?'<button type="button" id="tFitQty" class="btn" hidden></button>':''}<strong id="tPreview"></strong>
    <button class="btn pri big" id="tApply" type="submit">Сохранить</button>
    ${item?'<button type="button" class="btn danger" id="tRemove">Удалить позицию</button>':""}</form>`);
  const form=$("#tEdit"),field=$("#tDiscount");
  const valid=()=>cart.length===P.cart.length&&cart.every((line,i)=>line===P.cart[i])&&before===JSON.stringify(P);
  const preview=()=>{
    const whole=el=>/^\d+$/.test(el.value.trim())?Number(el.value):NaN;
    const price=item?decimal($("#tPrice").value):0,qty=item?whole($("#tQty")):1;
    const value=decimal(field.value||"0"),gross=item?qty*price:cents(totals.sub);
    const disc=percent?context.pct(gross,value/100):value;
    const warranty=$("#tWarranty")?whole($("#tWarranty")):null;
    let error="";
    if(item){
      const stock=item.productId?App.posCart.cartStock():null;
      const available=stock?stock.limits.get(k):Infinity;
      const locked=available==null||available===0;
      $("#tBalance").textContent=!stock||locked?'':`Доступно: ${available} шт.`+(qty>0&&qty<=available?` · После продажи: ${available-qty} шт.`:'');
      $("#tMinus").disabled=item.unitId||locked||qty<=1;
      $("#tPlus").disabled=item.unitId||locked||qty>=available;
      $("#tQty").disabled=locked;
      const fit=$("#tFitQty");
      if(fit){
        fit.hidden=locked||!(qty>available);
        if(!fit.hidden){
          fit.textContent=`Оставить ${available} шт.`;
          fit.onclick=()=>{$("#tQty").value=available;preview();$("#tQty").focus()};
        }
      }
      if(!Number.isInteger(qty)||qty<1||qty>999999)error="Проверьте количество";
      if(qty>available)error=`Уменьшите количество до ${available} шт.`;
      if(!price||!Number.isSafeInteger(gross)||gross>999999999999)error="Укажите корректную цену";
      if(warranty!==null&&(!Number.isInteger(warranty)||warranty<0||warranty>60))error="Гарантия от 0 до 60 месяцев";
      if(locked)error=stock.issues.get(k)||'Товар недоступен';
    }
    if(!Number.isFinite(value)||percent&&value>10000||disc>gross)error="Проверьте размер скидки";
    $("#tProblem").textContent=error;$("#tApply").disabled=!!error;
    $("#tPreview").textContent=error?"":"Итого: "+sum((gross-disc)/100);
    $("#tPct").setAttribute("aria-pressed",percent);
    $("#tRub").setAttribute("aria-pressed",!percent);
    return error?null:{qty,price,disc,warranty,value};
  };
  form.oninput=preview;
  for(const id of ["tPct","tRub"])$("#"+id).onclick=()=>{percent=id==="tPct";preview();field.select()};
  if(item){
    for(const id of ["tMinus","tPlus"])$("#"+id).onclick=()=>{$("#tQty").value=Number($("#tQty").value)+(id==="tPlus"?1:-1);preview()};
    $("#tRemove").onclick=()=>{App.closeModal();if(valid())ACT.posDel(k);else App.toast("Чек изменился")};
  }
  form.onsubmit=e=>{
    e.preventDefault();
    if(!valid()){App.closeModal();return App.toast("Чек изменился. Проверьте позиции")}
    const next=preview();if(!next)return;
    if(item){
      if(priceEditable&&App.can("price")){
        if(cents(item.price)!==next.price)App.cashierEvent('изменена цена',`${item.name} · ${sum(item.price)} → ${sum(next.price/100)}`);
        item.price=next.price/100;
      }
      if(cents(item.disc)!==next.disc)App.cashierEvent('скидка на позицию',`${item.name} · ${sum(item.disc||0)} → ${sum(next.disc/100)}`);
      item.qty=next.qty;item.disc=next.disc/100;
      if(!item.productId)item.warranty=next.warranty;
    }else{
      if(cents(totals.disc)!==next.disc)App.cashierEvent('скидка на чек',`${sum(totals.disc)} → ${sum(next.disc/100)}`);
      P.manualPct=true;P.discPct=percent?next.value/100:0;P.discSum=percent?0:next.value/100;
    }
    App.closeModal();App.schedule();
  };
  preview();
  if(item&&$("#tFitQty")&&!$("#tFitQty").hidden)$("#tFitQty").focus();
}
ACT.tEdit=k=>edit(+k);
ACT.tDiscount=()=>edit(null);
ACT.tPay=()=>{
  if(!P.cart.length||!context.ready()||!context.checkStock())return;
  const t=context.totals();
  App.openModal(App.head("Оплата")+`<div class="t-dialog t-payment">
    ${row("tSection",icon("person")+esc(P.name||P.phone||"Покупатель"),"customer")}
    ${row("tDiscount",icon("discount")+"Скидка на чек"+(t.disc?" · "+sum(t.disc):""))}
    <strong>Итого: ${sum(t.total)}</strong>
    <div class="t-methods">${[["exact","Без сдачи"],["cash","Другая сумма"],["noncash","Картой"],["sbp","СБП"],["split","Смешанная оплата"]].map(([id,label])=>
      `<button data-act="tTender" data-id="${id}">${label}</button>`).join("")}</div>
    </div>`);
};
ACT.tQuick=id=>{
  if(!context.ready()||!P.cart.length||!["exact","noncash"].includes(id))return;
  ACT.tTender(id);
};
ACT.tTender=id=>{
  App.closeModal();
  ACT.posPay(id==="exact"?"cash":id);
  if(id==="exact"&&$("#payGot"))ACT.payGotQ($("#pay_cash").value);
};
ACT.tShift=()=>{
  if(App.restoredPos)return App.toast("Для операций со сменой нужна связь");
  if(!App.can("shift"))return App.toast("Нет права управлять сменой");
  if(!App.canOperatePos())return;
  const sh=App.openShift();
  if(!sh)return ACT.openShiftDlg();
  const t=App.shiftTotals(sh),ops=t.ops;
  function details(type,label){
    const rows=ops.filter(o=>type==="refund"?App.saleRefund(o):o.type===type);
    const cash=rows.filter(o=>o.method==="cash").reduce((a,o)=>a+cents(o.amount),0);
    const total=rows.reduce((a,o)=>a+cents(o.amount),0);
    const count=new Set(rows.map(o=>o.ref||o.id)).size;
    return `<span><b>${label} · ${count}</b><b>${sum(Math.abs(total)/100)}</b></span>
      <span>Наличными<small>${sum(Math.abs(cash)/100)}</small></span>
      <span>Безналичными<small>${sum(Math.abs(total-cash)/100)}</small></span>`;
  }
  App.openModal(App.head("Смена "+esc(sh.num))+`<div class="t-dialog shift-summary">
    <small>Открыта ${esc(App.dtt(sh.openedAt))} · ${esc(App.point()?.name)}</small>
    ${App.localPos?.forShift(sh)?"<p>В итогах учтены только отправленные чеки.</p>":""}
    <div class="t-sums">${details("sale","Продажи")}${details("refund","Возвраты")}
      <span>Внесения<b>${sum(t.cashin)}</b></span><span>Выплаты<b>${sum(t.cashout)}</b></span>
      <span>Выручка от продаж<b>${sum((cents(t.sales)-cents(t.refunds))/100)}</b></span>
      <span><b>Денег в кассе</b><b>${sum(t.expectedCash)}</b></span>
    </div>
    ${row("xReport","Полный отчёт")}
    ${App.localPos?.offline()?"<p>Для операций со сменой подключитесь к сети.</p>":
      row("cashMove","Внести деньги","in")+(App.can("cashout")?row("cashMove","Выплатить деньги","out"):"")+
      '<button class="btn pri big" data-act="closeShift">Закрыть смену</button>'}</div>`);
};
ACT.tMenu=()=>{
  const online=!App.restoredPos;
  const today=online&&App.posSalesReady?.()&&App.posToday(App.point()?.id);
  const option=(act,label,key,id="")=>row(act,`<span class="t-option-icon">${App.ico(key)}</span><span>${label}</span>`,id);
  App.openModal(App.head("Операции кассы")+`<nav class="t-menu">
    <div class="t-location"><span>Точка продаж</span><strong>${esc(App.point()?.name||"Не выбрана")}</strong>
      <span>Склад</span><strong>${esc(App.whName(App.posWarehouse())||"Не выбран")}</strong>
      ${today?`<span>Выручка сегодня</span><b>${sum(today.total)}</b>`:""}</div>
    <h3>Смена и чеки</h3>
    ${online&&App.can("shift")?option("tShift",App.openShift()?"Смена":"Открыть смену","clock"):""}
    ${online?option("posSalesDlg","История и возвраты","receipt"):""}
    ${option("tHeld","Отложенные чеки · "+((context&&context.parkedCount)??(App.posParkedCount?App.posParkedCount():0)),"cart")}
    ${online?`<h3>Обслуживание</h3>`+option("tSection","Trade-in","swap","trade")+option("posQuote","Узнать цену","eye"):""}
    ${online&&App.can("repair")&&ACT.newRepair?option("newRepair","Принять ремонт","pencil"):""}
    ${online&&App.can("sale")&&ACT.pzNew?option("pzNew","Создать предзаказ","file"):""}
    ${online&&ACT.shipments&&App.posWarehouse()&&App.can('sale')?option('shipments','Между магазинами','swap'):''}
    <h3>Управление кассой</h3>
    ${option("tSync","Синхронизация","swap")}
    ${online&&App.can("settings")?option("posWhDlg","Склад кассы","bank"):""}
    ${online&&ACT.helpGo?option("tHelp","Как работать","menu"):""}
    ${App.restoredPos?option("logout","Выйти","x"):""}
    </nav>`);
};
ACT.tHelp=()=>{App.closeModal();ACT.helpGo("pos")};
ACT.tSync=()=>{
  const refresh=()=>{
    $("#syncCache").textContent=App.posCache?.label()||"Локальная копия пока недоступна";
    const pin=$("#syncPin");
    const control=App.openShift()?App.registerPin?.status(true)||"":"";
    if(pin.innerHTML!==control)pin.innerHTML=control;
    pin.hidden=!control;
  };
  App.openModal(App.head("Синхронизация")+`<div class="t-dialog">
    <p id="syncCache" role="status"></p>
    <div id="syncPin" hidden></div>
    ${App.localPos?.available()?row("localQueue","Чеки на устройстве"):""}
    <button class="btn pri" data-act="tRefresh">Обновить данные</button></div>`,{refresh});
  refresh();
};
ACT.tRefresh=async(_,btn)=>{
  if(navigator.onLine===false)return App.toast("Нет подключения к сети");
  btn.disabled=true;
  try{
    if(App.restoredPos){await App.resumeRegister();if(App.restoredPos)return App.toast("Проверьте подключение и доступ")}
    else{
      if(!await App.reload(["points","warehouses","products","categories","services","units","shifts","cashops","settings"]))return App.toast("Не все данные загрузились");
      await App.localPos?.resume();
    }
    if(btn.isConnected)App.closeModal();App.toast("Данные кассы обновлены");
  }finally{btn.disabled=false}
};
App.till={render,actions,reset,after};
})();
