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
const phone=matchMedia('(max-width:760px)');
const mobile=()=>phone.matches&&App.ui.view==='pos';
const amount=v=>(cents(v)/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
let tab='catalog',layout='grid',group='',stars=new Set();
phone.addEventListener('change',()=>{
  if(!$('.till'))return;
  if(phone.matches)$('#main').classList.remove('t-expanded');
  resetFeed();
  App.render();
});
let savedFeed;
function resetFeed(){scroll=0;visible=batchSize;spacers.clear();savedFeed=null}
function initCatalog(){
  if(owner!==App.me.id){
    owner=App.me.id;
    const saved=read('stars',[]);stars=new Set(Array.isArray(saved)?saved:[]);
    tab='catalog';group='';layout=read('phoneMode','grid');
    if(!Object.hasOwn(modes,layout))layout='grid';
    mode=read("mode","all");
    if(!Object.hasOwn(modes,mode))mode="all";
    folder=section="";resetFeed();
  }
}
const paths={
 folders:'M2 5h8l2 3h10v12H2zM2 10h20',
 grid:'M2 2h8v8H2zM14 2h8v8h-8zM2 14h8v8H2zM14 14h8v8h-8z',
 menu:'M3 5h18M3 12h18M3 19h18',
 basket:'M1 8h22M3 8l2 13h14l2-13M6 8V5q0-3 3-3h6q3 0 3 3v3M8 11l.5 7M12 11v7M16 11l-.5 7',
 list:'M4 3h16q2 0 2 2v14q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM6 7h.5M10 7h8M6 12h.5M10 12h8M6 17h.5M10 17h8',
 barcode:'M2 3v18M6 3v13M10 3v13M14 3v13M18 3v13M22 3v18M6 20v.1M10 20v.1M14 20v.1M18 20v.1',
 search:'M16 16l6 6M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
 star:'M12 2l3.1 6.4 7 .9-5.1 5 1.3 7-6.3-3.4-6.3 3.4 1.3-7-5.1-5 7-.9Z',
 comment:'M5 2h14q3 0 3 3v9q0 3-3 3v5l-6-5H5q-3 0-3-3V5q0-3 3-3ZM7 9h.1M12 9h.1M17 9h.1',
 check:'M3 13l6 6L21 6',camera:'M2 6h5l2-3h6l2 3h5v15H2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 tune:"M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
 expand:"M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5",shrink:"M4 9h5V4m6 0v5h5M9 20v-5H4m16 0h-5v5",back:"M20 12H4m7-7-7 7 7 7",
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
function catalog({allCatalog,activeServices,wh,cartByPid,stockUnits,point,sh,st},kind=mode,pathRoot=folder){
  const folders=new Map(),entries=[];
  const handheld=mobile(),byGroup=kind==='folders'||kind==='grid'&&(!handheld||App.singleShop?.());
  const inCart=new Set(P.cart.map(i=>i.unitId).filter(Boolean));
  const serviceQty=new Map();
  const serviceKey=s=>JSON.stringify([s.name,cents(s.price)]);
  for(const i of P.cart)if(i.kind==="service"&&!i.productId){
    const key=serviceKey(i);serviceQty.set(key,(serviceQty.get(key)||0)+num(i.qty));
  }
  for(const p of allCatalog){
    const path=App.catName(p);
    const inFolder=!pathRoot||path===pathRoot||path.startsWith(pathRoot+" / ");
    if(byGroup){
      if(!inFolder)continue;
      if(path!==pathRoot&&path!=="Без категории"){
        const next=path.slice(pathRoot?pathRoot.length+3:0).split(" / ")[0];
        const full=pathRoot?pathRoot+" / "+next:next;
        folders.set(full,next);continue;
      }
    }
    entries.push([p,false]);
  }
  if(activeServices.length){
    if(byGroup&&!pathRoot)folders.set("Услуги","Услуги");
    else if(!pathRoot||pathRoot==="Услуги")for(const s of activeServices)
      entries.push([s,true]);
  }
  if(kind==="all")entries.sort(([a],[b])=>App.coll(a.name,b.name));
  if(handheld&&stars.size)entries.sort(([a,x],[b,y])=>Number(stars.has(starKey(b,y)))-Number(stars.has(starKey(a,x))));
  const cards=[...folders],count=cards.length+entries.length;
  const renderFolder=([full,title])=>handheld?`<button class="sale-folder mp-c${[...full].reduce((n,c)=>(n+c.charCodeAt(0))%7,0)}" data-act="mpFolder" data-id="${esc(full)}">${icon("folders")}${esc(title)}</button>`:`<button class="t-folder" data-act="tFolder" data-id="${esc(full)}">${icon("folders")}<b>${esc(title)}</b>${icon("next")}</button>`;
  const renderItem=([p,service])=>{
    const units=service?[]:stockUnits(p,wh).filter(u=>!inCart.has(u.id));
    const available=service?null:Math.max(0,(wh?App.freeQty(p,wh):0)-(cartByPid[p.id]||0));
    const price=units.length?units.reduce((a,u)=>Math.min(a,App.unitPrice(u,p)),Infinity):p.price;
    if(handheld)return mobileProduct(p,service,available,price,units.some(u=>cents(App.unitPrice(u,p))!==cents(price)));
    const meta=service?"Услуга":`<span class="t-stock"${available===0?' title="Нет на точке"':""}>${available} шт.</span>`;
    const added=service?serviceQty.get(serviceKey(p)):cartByPid[p.id];
    return `<div class="t-item${available===0?" unavailable":""}"><button class="t-product" data-act="${service?"posQuickService":"posAdd"}" data-id="${esc(p.id)}" title="${esc(p.name)}">
      <span class="t-thumb">${icon(productIcon(p.name,service))}</span>
      <span class="t-name">${esc(p.name)}${service?"":productDetails(p,p.name)}</span>
      <small>${meta}</small><b>${units.length>1?"от ":""}${sum(price)}</b>
      <span class="t-add-mark${added?" is-added":""}">${added?`<span class="sr-only">В чеке: </span>${added}`:icon(available===0?"next":"plus")}</span></button></div>`;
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
  if(handheld)return `<div id="plist" class="t-results ${kind==='grid'?'mp-grid':'mp-list'}">${chunks.join('')||'<p class="t-empty">Здесь пока нет товаров</p>'}</div>`;
  return `<div class="t-context">${App.can("shift")&&!App.restoredPos?`<button type="button" class="t-shift" data-act="tShift" aria-haspopup="dialog" title="${esc(point.name)}"><b>${esc(point.name)}</b><span class="${sh?"t-open":""}">${sh?"Смена открыта":"Открыть смену"}</span></button>`:`<div>${esc(point.name)}${sh?'<span class="t-open">Смена открыта</span>':st.requireShift?'<span>Смена закрыта</span>':''}</div>`}
      ${customButton()}
      <nav class="sale-modes" aria-label="Вид каталога">${Object.entries(modes).map(([v,label])=>{
        const glyph=v==='all'?'list':v==='folders'?'folders':'grid';
        return v===mode?`<label class="sale-current" title="${label}">${icon(glyph)}<select id="tMode" aria-label="Вид каталога">${Object.entries(modes).map(([k,l])=>`<option value="${k}" ${mode===k?"selected":""}>${l}</option>`).join("")}</select></label>`:ib("tMode",glyph,label,v);
      }).join("")}</nav></div>
    ${folder?`<div class="t-path">${ib("tUp","back","Назад к категориям")}<strong>${esc(folder)}</strong></div>`:""}
    <div id="plist" class="t-results ${mode==="grid"?"t-grid":""}">${chunks.join("")||'<p class="t-empty">Здесь пока нет товаров</p>'}</div>`;
}
const starKey=(p,service)=>(service?'s:':'p:')+p.id;
function avatar(name){
  const text=String(name).trim();
  const color=[...text].reduce((n,c)=>(31*n+c.codePointAt(0))%7,0);
  return `<span aria-hidden="true" class="sale-avatar mp-c${color}">${esc([...text].slice(0,2).join(''))}</span>`;
}
function mobileProduct(p,service,left,price,variable){
  const key=starKey(p,service),star=stars.has(key),category=service?'Услуги':App.catName(p);
  let color=0;for(const ch of category)color=(color*31+ch.charCodeAt(0))%7;
  const details=[p.memory,p.color].filter(x=>x&&!String(p.name).toLowerCase().includes(String(x).toLowerCase())).join(' · ');
  return `<button class="mp-product mp-c${color}" data-star="${esc(key)}" data-act="${service?'posQuickService':'posAdd'}" data-id="${esc(p.id)}" aria-label="${esc([p.name,details,amount(price),service?'Услуга':left+' шт.',star?'В избранном':''].filter(Boolean).join(', '))}">
    ${avatar(p.name)}${star?`<span class="mp-star">${icon('star')}</span>`:''}
    <span class="mp-name">${esc(p.name)}${details?`<small>${esc(details)}</small>`:''}</span>
    <span class="mp-stock">${service?'Услуга':icon('box')+left}</span><b>${variable?'от ':''}${amount(price)}</b></button>`;
}
function bindStars(list){
  let press,held=false;
  // After the tiles reorder, a synthetic tap could land on another product.
  list.addEventListener('touchend',e=>{if(held&&e.cancelable)e.preventDefault()},{passive:false});
  const cancel=()=>{press=null};
  list.onpointerdown=e=>{
    const item=e.target.closest('[data-star]');
    if(item&&e.isPrimary&&e.button===0)press={item,x:e.clientX,y:e.clientY,at:e.timeStamp};
  };
  list.onpointermove=e=>{if(press&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>10)cancel()};
  list.onpointercancel=cancel;
  list.oncontextmenu=e=>{if(e.target.closest('[data-star]'))e.preventDefault()};
  list.onpointerup=e=>{
    const start=press;cancel();
    if(!start||e.timeStamp-start.at<480||!start.item.contains(e.target))return;
    held=true;
    const id=start.item.dataset.star;
    if(stars.has(id))stars.delete(id);else stars.add(id);
    write('stars',[...stars]);refresh();
    App.toast(stars.has(id)?'Добавлено в избранное':'Удалено из избранного');
  };
}
function mobileSale(c,screen){
  const {nPos,t,wh,sh,st,issues}=c,closed=!sh&&st.requireShift;
  const tabs=[['catalog',layout==='grid'?'list':'grid',tab!=='catalog'?'Каталог':layout==='grid'?'Каталог · показать списком':'Каталог · показать плитками'],['scan','barcode','Сканер'],['search','search','Поиск']];
  const cart=screen==='cart',inList=tab==='catalog';
  const sections=App.restoredPos?'':ib('menu','menu','Разделы','',`aria-controls="rail" aria-expanded="${$('#rail').classList.contains('open')}"`);
  return `<div class="till mp" data-screen="${screen}">
    <section id="pos-panel-catalog" tabindex="-1" aria-label="Каталог">
      <header class="mp-bar">${sections}
        <button type="button" class="sale-title" data-act="tMenu" aria-label="Продажа · операции кассы">Продажа${icon("next")}</button>
        <button type="button" data-act="mpBasket" aria-label="Открыть чек" class="mp-basket">${icon("basket")}</button>
      </header>
      <button id="pos-step-cart" class="mp-total${nPos?' ready':''}" data-act="posStep" data-id="cart" aria-label="Чек, товаров: ${nPos}, сумма ${amount(t.total)} ₽">
        Итого: ${amount(t.total)}${nPos?`<b>${nPos}</b>`:''}
      </button>
      ${!wh?row('posWhDlg','Выбрать склад кассы','',App.can('settings')?'':'disabled'):closed?row('tShift',App.can('shift')?'Открыть смену':'Смена закрыта','',App.can('shift')?'':'disabled'):''}
      <nav class="mp-tabs" aria-label="Добавить в чек">${tabs.map(([id,k,label])=>ib('mpTab',k,label,id,`aria-pressed="${tab===id}"`)).join('')}${ib('tCustom','plus','Добавить вне каталога')}</nav>
      <div class="mp-find" ${inList?'hidden':''}>${App.posSearchField(false,tab==='scan'?'Штрихкод или IMEI':'Наименование, код, артикул или штрихкод')}
        ${tab==='scan'?`<button class="mp-camera" data-act="camScan" data-id="posQ">${icon('camera')}Сканировать камерой</button>`:wh&&App.can('sale')?ib('tMatch','tune','Подбор по характеристикам'):''}</div>
      ${inList&&!cart?(group?row('mpFolder',icon('back')+esc(group),group.split(' / ').slice(0,-1).join(' / ')):'')+catalog(c,layout,group):tab==='search'&&!cart?catalog(c,'all',''):''}
      ${App.restoredPos?`<footer class="t-status">${App.posCache?.status()||''}</footer>`:''}
    </section>
    <section id="pos-panel-cart" tabindex="-1" aria-label="Чек">
      <header class="mp-bar">${ib('posStep','back','Назад в каталог','catalog')}<details class="receipt-tools"><summary>Чек</summary>
        <div class="mp-tools"><button data-act="tPark" ${nPos?'':'disabled'}>${icon('hold')}Отложить чек</button><button data-act="tDiscount" aria-label="Скидка на чек" ${nPos?'':'disabled'}>${icon('discount')}${t.disc?amount(t.disc):'Скидка'}</button><button data-act="tSection" data-id="customer">${icon('person')}<span>${esc(P.name||P.phone||'Покупатель')}</span></button>${App.restoredPos?'':row("menu","Разделы CRM")}</div></details>
        ${ib('mpComment','comment','Комментарий')}${ib('posAskClear','trash','Очистить чек','',nPos?'':'disabled')}</header>
      ${c.parkNotice?`<p class="hint warn" role="status">${esc(c.parkNotice)}</p>`:''}
      <div class="clist">${P.cart.map((i,k)=>`<button class="mp-line" data-act="tEdit" data-id="${k}"><span class="sale-number">${k+1}.</span>${avatar(i.name)}<span class="sale-line-name"><span class="receipt-name">${esc(i.name)}</span>
        <small>${i.serial?esc(i.serial)+' · ':''}${i.qty} × ${amount(i.price)}${i.disc?' − '+amount(i.disc):''}</small>
        ${issues.has(k)?`<small class="badc">${esc(issues.get(k))}</small>`:''}</span><b>${amount((cents(i.price)*i.qty-cents(i.disc))/100)}</b></button>`).join('')||'<p class="t-empty">Чек пуст</p>'}
        ${P.comment?`<button class="mp-note" data-act="mpComment">${icon('comment')}${esc(P.comment)}</button>`:''}
        ${c.parkedCount?row('tHeld','Отложенные чеки · '+c.parkedCount):''}
        ${P.tiAmt||P.tiDev||P.tiImei?row('tSection','Trade-in · '+amount(P.tiAmt),'trade'):''}
      </div>
      <div id="pos-panel-pay" tabindex="-1">
        ${section?`<div class="mp-options"><button class="btn" data-act="tSection">Готово</button>${section==='customer'?c.clientPanel:c.trade}</div>`:''}

        ${!wh?'<p class="hint bad" role="status">Для точки нужен действующий склад кассы.</p>':''}
        ${closed?`<p class="hint" role="status">${App.can('shift')?'Оплата после открытия смены':'Попросите ответственного открыть смену.'}</p>`:''}
        <button class="mp-total ready" id="tPay" data-act="${closed?'tShift':'tPay'}" ${(closed?!App.can('shift'):!wh||!nPos)?'disabled':''}>
          ${closed?(App.can('shift')?'Открыть смену':'Смена закрыта'):!wh?'Нет склада':issues.size?'Проверить чек':'Итого:'} <b id="posTotal">${amount(t.total)}</b></button>
      </div>
    </section></div>`;
}
ACT.mpBasket=(_,btn)=>ACT.posStep("cart",btn);
ACT.mpTab=id=>{
  if(id===tab&&id==='catalog'){
    layout=layout==='grid'?'folders':'grid';
    write('phoneMode',layout);
    refresh();
    return;
  }
  if(tab==='catalog')savedFeed={scroll:$("#plist")?.scrollTop??scroll,visible,heights:new Map(spacers)};
  scroll=0;visible=batchSize;spacers.clear();
  if(id==='catalog'&&savedFeed){
    scroll=savedFeed.scroll;visible=savedFeed.visible;
    savedFeed.heights.forEach((v,k)=>spacers.set(k,v));savedFeed=null;
  }
  tab=id;App.ui.posSearch='';App.ui.posStep='catalog';App.render();
  if(id==='search')$('#posQ').focus();
  if(id==='scan')ACT.camScan('posQ');
};
ACT.mpFolder=id=>{group=id;refresh()};
ACT.mpMode=id=>{layout=id;write('phoneMode',id);group='';tab='catalog';App.closeModal();refresh()};
ACT.mpSettings=()=>App.openModal(App.head('Показывать товары')+`<nav class="t-menu">${Object.entries(modes).map(([id,name])=>row('mpMode',name+(id===layout?icon('check'):''),id)).join('')}</nav>`);
ACT.tWorkspace=w=>{
  if(App.restoredPos||!App.wsAllowed(w)||!App.navAllowed(App.WS[w].home,w)||$('#modal').hasAttribute('aria-busy'))return;
  App.closeModal();
  return ACT.wsGo(w);
};
ACT.mpComment=()=>{
  const cart=P.cart;
  App.openModal(App.head('Комментарий')+`<form id="mpComment"><textarea id="mpText" aria-label="Комментарий" placeholder="Введите комментарий" maxlength="500">${esc(P.comment||'')}</textarea>
    <small>Для текущего и отложенного чека. Не печатается.</small><button class="btn pri" type="submit">Сохранить</button></form>`);
  $('#mpComment').onsubmit=e=>{e.preventDefault();if(cart===P.cart)P.comment=App.val('mpText');App.closeModal();App.render()};
};
function quickMethods(c){
  if(!c.nPos||!c.t.totalCents||!c.wh||c.issues.size||(!c.sh&&c.st.requireShift)||!App.can("sale"))return "";
  return `${c.sh?'<button type="button" class="t-quick" data-act="tQuick" data-id="exact" title="Наличные без сдачи">Без сдачи</button>':""}
    <button type="button" class="t-quick" data-act="tQuick" data-id="noncash">Карта</button>`;
}
function receipt({t,sh,st,wh,nPos,clientPanel,trade,parkedCount,parkNotice,issues}){
  const closed=!sh&&st.requireShift,canOpen=!App.restoredPos&&App.can("shift");
  return `<section id="pos-panel-cart" tabindex="-1" aria-label="Чек">
    <header class="t-bar">${ib("posStep","back","Вернуться в каталог","catalog",'id="tBack"')}<strong>Чек${nPos?" · "+nPos:""}</strong>
      ${parkedCount?row("tHeld","Отложено · "+parkedCount):""}
      ${ib("mpComment","comment","Комментарий")}
      ${nPos?ib("tPark","hold","Отложить чек · F4")+ib("posAskClear","trash","Очистить чек"):""}</header>
    ${parkNotice?`<p class="hint warn" role="status">${esc(parkNotice)}</p>`:""}
    <div class="clist">${P.cart.map((i,k)=>`<button class="cline" data-act="tEdit" data-id="${k}">
      <span class="t-index">${k+1}.</span><span class="t-badge">${icon(productIcon(i.name,i.kind==="service"))}</span><span class="t-caption"><b>${esc(i.name)}</b>
      ${i.productId?productDetails(App.byId("products",i.productId),i.name):`<span class="t-detail">${i.kind==="service"?"Услуга":"Товар вне каталога"}</span>`}
      <small>${i.serial?esc(i.serial)+" · ":""}${i.qty} × ${sum(i.price)}${i.disc?" − "+sum(i.disc):""}</small>
      ${issues.has(k)?`<small class="t-issue">${esc(issues.get(k))}</small>`:""}</span>
      <strong>${sum((cents(i.price)*i.qty-cents(i.disc))/100)}</strong>${icon("next")}</button>`).join("")||
      '<div class="t-blank">'+icon("bag")+'<b>Выберите товар</b><span>Нажмите на товар, чтобы добавить его в чек</span></div>'}</div>
    <div id="pos-panel-pay" tabindex="-1">
      ${P.comment?`<button class="mp-note" data-act="mpComment">${icon("comment")}${esc(P.comment)}</button>`:""}
      <div class="t-add-line">${customButton()}</div>
      ${section?`<div class="t-options"><button class="btn" data-act="tSection">Готово</button>${section==="customer"?clientPanel:trade}</div>`:""}
      ${nPos?row("tDiscount",icon("discount")+"Скидка на чек <b>"+(t.disc?sum(t.disc):"")+"</b>"):""}
      ${section!=="customer"?row("tSection",icon("person")+esc(P.name||P.phone||"Покупатель"),"customer"):""}
      ${section!=="trade"&&(P.tiAmt||P.tiDev||P.tiImei)?row("tSection","Trade-in · "+sum(P.tiAmt),"trade"):""}
      ${!wh?'<p class="hint bad" role="status">Для точки нужен действующий склад кассы.</p>':""}
      ${closed?`<p class="hint" role="status">${canOpen?"Оплата после открытия смены":"Попросите ответственного открыть смену."}</p>`:""}
      <div class="t-checkout">${quickMethods({wh,nPos,sh,st,issues,t})}
      <button class="t-total" id="tPay" data-act="${closed?"tShift":"tPay"}" ${(closed?!canOpen:!wh||!nPos)?"disabled":""}>
        <span>${closed?(canOpen?"Открыть смену":"Смена закрыта"):issues.size?"Проверить чек":"К оплате"}</span><b id="posTotal">${sum(t.total)}</b>${icon("next")}</button></div>
    </div></section>`;
}
function actions(){
  if(mobile())return '';
  const expanded=$("#main").classList.contains("t-expanded");
  return `<button class="btn" data-act="tMenu">Операции</button>
    <button class="btn t-expand" data-act="tExpand" aria-pressed="${expanded}" aria-label="${expanded?"Вернуть меню кассы":"На весь экран"}" title="${expanded?"Вернуть меню кассы":"На весь экран"}">${icon(expanded?"shrink":"expand")}</button>`;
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
  if(previous!==point.id){previous=point.id;group=folder=section="";resetFeed()}
  const screen=App.ui.posStep==="cart"||App.ui.posStep==="pay"?"cart":"catalog";
  if(mobile())return mobileSale(c,screen);
  const search=App.posSearchField(false,"Товар, услуга, IMEI");
  return `<div class="till sale-desk" data-screen="${screen}">
    <section id="pos-panel-catalog" tabindex="-1" aria-label="Каталог">
      <div class="t-mobile-checkout"><button id="pos-step-cart" class="t-mobile-total${nPos?"":" t-zero"}" data-act="posStep" data-id="cart">
        <span>${c.issues.size?"Проверить чек":"Чек"} · <b>${nPos}</b></span> <span>${sum(t.total).replace(" ₽","&nbsp;₽")}</span>${icon("next")}
      </button>${quickMethods(c)}</div>
      <div class="pos-search">${search}<div class="t-tools">${ib("camScan","scan","Сканировать штрихкод","posQ")}${wh&&App.can('sale')?`<button type="button" class="t-match" data-act="tMatch" aria-label="Подбор по характеристикам" aria-haspopup="dialog" title="Подбор по характеристикам">${icon('tune')}<span>Подбор</span></button>`:''}</div></div>
      ${!wh?row("posWhDlg","Выбрать склад кассы","",""+(App.can("settings")?"":"disabled")):""}
      ${catalog(c)}
      <footer class="t-status">${!history&&!App.restoredPos?`<small>${esc(c.notice)}</small>`:""}${App.posCache?.status()||""}</footer>
    </section>${receipt(c)}
    </div>`;
}
function after(){
  const tools=$(".receipt-tools");
  if(tools){
    tools.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&tools.open){
        event.stopPropagation();
        tools.open=false;
        tools.querySelector("summary").focus();
      }
    });
    tools.closest(".mp").addEventListener("click",event=>{
      if(!event.target.closest(".receipt-tools summary"))tools.open=false;
    });
  }
  const lines=$(".till .clist");
  lines.scrollTop=App.ui.tLineScroll||0;
  lines.onscroll=()=>{if(lines.isConnected)App.ui.tLineScroll=lines.scrollTop};
  const list=$("#plist");if(!list)return;
  if(mobile())bindStars(list);
  if($("#tMode"))$("#tMode").onchange=e=>{ACT.tMode(e.target.value);$("#tMode")?.focus({preventScroll:true})};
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
}
function reset(){if(tab!=='catalog')resetFeed();section="";App.ui.tLineScroll=0;tab='catalog';P.comment=''}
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
ACT.tSection=id=>{section=$("#posPayment")?id||"":section===id?"":id||"";App.ui.posStep="cart";App.closeModal();App.render();
  if(section)$(section==="customer"?"#posCustQ":"#posTiI")?.focus()};
ACT.tPark=()=>{if(ACT.posPark())App.closeModal()};
ACT.tCustom=()=>ACT.posCustom();
ACT.tHeld=()=>App.openModal(App.head("Отложенные чеки")+((context&&context.drafts?context.drafts():App.posDraftsHtml?App.posDraftsHtml():"")||"<p>Нет отложенных чеков</p>"));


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
  App.openModal(App.head(item?(mobile()?"Позиция":"Редактировать"):"Скидка на чек")+`<form id="tEdit" class="t-dialog">
    ${item?`<div class="t-summary">${mobile()?avatar(item.name):""}<strong>${esc(item.name)}</strong>
      ${item.serial?`<small>${esc(item.serial)}</small>`:""}<span id="tBalance"></span></div>
      ${priceEditable?`<label class="line-price">Цена за единицу, ₽${number("tPrice",item.price)}</label>`:`<strong>Цена: ${sum(item.price)}</strong>`}
      ${item.unitId?"":`<label for="tQty">Количество</label>
      <div class="t-stepper"><button type="button" id="tMinus" aria-label="Уменьшить">−</button>
      ${number("tQty",item.qty)}<button type="button" id="tPlus" aria-label="Увеличить">+</button></div>`}
      ${item.productId?(product&&context.warranty(product)?`<small>Гарантия · ${context.warranty(product)} мес.</small>`:""):`<details ${item.warranty?"open":""}><summary>Гарантия</summary><label>Срок, мес.${number("tWarranty",num(item.warranty))}</label></details>`}`:
      `<div class="t-sums"><span>Сумма без скидки<b>${sum((cents(totals.sub)+lineDiscounts)/100)}</b></span>
      <span>Скидки на позиции<b>${sum(lineDiscounts/100)}</b></span><span>Подытог<b>${sum(totals.sub)}</b></span></div>`}
    <label for="tDiscount">Скидка</label>
    <div class="t-amount">${number("tDiscount",discount||"")}<button type="button" id="tPct">%</button><button type="button" id="tRub">₽</button></div>
    <div role="alert" class="badc" id="tProblem"></div>
    ${item?.productId&&!item.unitId?'<button type="button" id="tFitQty" class="btn" hidden></button>':''}<strong id="tPreview"></strong>
    <button class="btn pri big" id="tApply" type="submit">Сохранить</button>
    ${item?'<button type="button" class="btn danger" id="tRemove">Удалить позицию</button>':""}</form>`);
  if(mobile()){
    const apply=$("#tApply");
    apply.setAttribute("aria-label","Сохранить");
    apply.innerHTML=icon("check");
    apply.setAttribute("form","tEdit");
    $("#modal .m-h").append(apply);
  }
  const form=$("#tEdit"),field=$("#tDiscount");
  const valid=()=>cart.length===P.cart.length&&cart.every((line,i)=>line===P.cart[i])&&before===JSON.stringify(P);
  const preview=()=>{
    const whole=el=>/^\d+$/.test(el.value.trim())?Number(el.value):NaN;
    const price=item&&priceEditable?decimal($("#tPrice").value):cents(item?.price),qty=item&&!item.unitId?whole($("#tQty")):1;
    const value=decimal(field.value||"0"),gross=item?qty*price:cents(totals.sub);
    const disc=percent?context.pct(gross,value/100):value;
    const warranty=$("#tWarranty")?whole($("#tWarranty")):null;
    let error="";
    if(item){
      const stock=item.productId?App.posCart.cartStock():null;
      const available=stock?stock.limits.get(k):Infinity;
      const locked=available==null||available===0;
      $("#tBalance").textContent=!stock||locked||item.unitId?'':`Доступно: ${available} шт.`+(qty>0&&qty<=available?` · После продажи: ${available-qty} шт.`:'');
      if(!item.unitId){
        $("#tMinus").disabled=locked||qty<=1;
        $("#tPlus").disabled=locked||qty>=available;
        $("#tQty").disabled=locked;
      }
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
    if(!item.unitId)for(const id of ["tMinus","tPlus"])$("#"+id).onclick=()=>{$("#tQty").value=Number($("#tQty").value)+(id==="tPlus"?1:-1);preview()};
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
ACT.tPay=()=>ACT.posPay();
ACT.tQuick=id=>{
  if(["exact","noncash"].includes(id))ACT.posPay(id);
};
ACT.tShift=()=>{
  if(App.restoredPos)return App.toast("Для операций со сменой нужна связь");
  if(!App.can("shift"))return App.toast("Нет права управлять сменой");
  if(App.ws!=="pos"&&!App.enterWorkspace("pos"))return;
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
  App.openModal(App.head("Смена открыта · "+esc(sh.num))+`<div class="t-dialog shift-summary">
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
  const toCRM=online&&App.wsList&&!App.singleShop?.()&&App.ws!=="crm"&&App.wsList().includes("crm")&&App.navAllowed(App.WS.crm.home,"crm");
  const held=App.posParkedCount?.()??context?.parkedCount??0;
  const today=online&&App.posSalesReady?.()&&App.posToday(App.point()?.id);
  const option=(act,label,key,id="")=>row(act,`<span class="t-option-icon">${App.ico(key)}</span><span>${label}</span>`,id);
  App.openModal(App.head("Операции кассы")+`<nav class="t-menu sale-drawer">
    <div class="sale-person">${avatar(App.me.name||"К")}<div><strong>${esc(App.me.name||"Кассир")}</strong><small>${esc(App.point()?.name||"Точка продаж")}</small></div></div>
    ${row("close","Продажа")}
    ${online?option("posSalesDlg",mobile()?"История / Возврат":"История и возвраты","receipt"):""}
    ${online&&App.can("shift")?option("tShift",App.openShift()?"Смена":"Открыть смену","clock"):""}
    ${held?option("tHeld","Отложенные чеки · "+held,"cart"):''}
    ${mobile()?option('mpSettings','Настройки каталога','menu'):''}
    ${option("tSync","Синхронизация","swap")}
    ${toCRM?row("tWorkspace","Перейти в CRM","crm"):""}
    ${online?`<details class="drawer-more"><summary>Другие операции</summary>
      ${option("tSection","Trade-in","swap","trade")+option("posQuote","Узнать цену","eye")}
      ${App.can("sale")&&ACT.pzNew?option("pzNew","Создать предзаказ","file"):""}
      ${ACT.shipments&&App.posWarehouse()&&App.can('sale')?option('shipments','Между магазинами','swap'):''}
      ${App.can("settings")?option("posWhDlg","Склад кассы","bank"):""}
      <div class="t-location"><span>Склад</span><strong>${esc(App.whName(App.posWarehouse())||"Не выбран")}</strong>
      ${today?`<span>Выручка сегодня</span><b>${sum(today.total)}</b>`:""}</div></details>`:""}
    ${online&&ACT.helpGo?option("tHelp","Помощь","menu"):""}
    ${ACT.logout?option("logout","Выйти","x"):""}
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
App.till={render,actions,reset,after,icon};
})();
