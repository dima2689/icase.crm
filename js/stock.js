/* iCase CRM v3 · товары, массовое редактирование, анализ цен с iPhoriya/поставщиками и складские документы (v52) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;

/* ======================= ТОВАРЫ И ЦЕНООБРАЗОВАНИЕ ======================= */
TITLES.stock="Товары";
TITLES.pricing="Анализ цен";
Object.assign(App.ui,{
  stockQ:"",stockWh:"",docWh:"",whOpenBox:false,docsTab:"docs",
  unitQ:"",unitWh:"",unitSt:"in_stock",unitCond:"",
  paQ:"",paCat:"",paFilter:"comparable",paStock:"all",paSort:"diff_desc",paRefreshing:false,
  bulkTab:"price"
});

App.genEan13=function(){
  const used=new Set(S.products.map(p=>String(p.barcode||"").trim()).filter(Boolean));
  for(let tries=0;tries<200;tries++){
    let body="200";
    for(let i=0;i<9;i++)body+=Math.floor(Math.random()*10);
    let sum=0;
    for(let i=0;i<12;i++)sum+=(+body[i])*(i%2?3:1);
    const ean=body+((10-(sum%10))%10);
    if(!used.has(ean))return ean;
  }
  return "200"+String(Date.now()).slice(-10);
};
ACT.genBarcode=id=>{
  const el=document.getElementById(id||"pBar");
  if(!el||el.disabled)return;
  el.value=App.genEan13();
  el.dispatchEvent(new Event("input",{bubbles:true}));
  App.toast("Сгенерирован внутренний штрихкод "+el.value);
};

/* Подгрузка полного среза конкурентов в фоне и мягкое обновление открытых блоков */
let _mktHooked=false;
function ensureMarketLoaded(force=false){
  if(!App.ensureMarketCatalog||!App.can("marketPrices"))return;
  if(!force&&(App.marketCatalog?.loaded||App.marketCatalog?.loading)){
    if(App.marketCatalog?.loading&&!_mktHooked){
      _mktHooked=true;
      App.marketCatalog.promise?.finally(()=>{_mktHooked=false;onMarketCatalogReady();});
    }
    return;
  }
  _mktHooked=true;
  App.ensureMarketCatalog({force}).finally(()=>{
    _mktHooked=false;
    onMarketCatalogReady();
  });
}
function onMarketCatalogReady(){
  const intel=document.getElementById("pPriceIntel");
  if(intel&&App.ui._priceIntelUpdate)App.ui._priceIntelUpdate();
  const pvIntel=document.getElementById("pvPriceIntel");
  if(pvIntel&&App.ui._pvProdId){
    const pr=App.byId("products",App.ui._pvProdId);
    if(pr)pvIntel.innerHTML=renderSellerMarketStrip(pr);
  }
  const qpBox=document.getElementById("qpMarketBox");
  if(qpBox&&App.ui._qpUpdate)App.ui._qpUpdate();
  const bulkBox=document.getElementById("bulkPreviewBox");
  if(bulkBox&&App.ui._bulkPreviewUpdate)App.ui._bulkPreviewUpdate();
  if(App.ui.view==="pricing"||(App.ui.view==="stock"&&App.ui.sf?.view==="pricing")){
    App.render();
  }else if(App.ui.view==="stock"&&App.ui.sf?.view==="products"&&document.getElementById("stockBody")){
    App.stockFilterInput();
  }
}

const SF_KEY="icase_sf";
const isNarrow=()=>window.matchMedia&&matchMedia("(max-width:960px)").matches;
const SF0=()=>({cat:"",view:"products",brands:[],avail:"all",conds:[],mems:[],colors:[],track:"",chan:"",pmin:"",pmax:"",arch:false,sort:"name",group:"none",open:{},ub:{batt:"",repair:"",box:false,never:false,icloud:false}});
App.ui.sf=(()=>{try{const o=Object.assign(SF0(),JSON.parse(localStorage.getItem(SF_KEY)||"{}"));o.ub=Object.assign(SF0().ub,o.ub);return o}catch(e){return SF0()}})();
const sfSave=()=>{try{localStorage.setItem(SF_KEY,JSON.stringify(App.ui.sf))}catch(e){}};
function lastMove(p){let m="";S.movements.forEach(x=>{if(x.productId===p.id&&x.at>m)m=x.at});return m||p.createdAt}
App.isDead = p=>App.qtyTotal(p)>0&&App.days(lastMove(p))>App.settings().deadDays;
const brandOf=p=>(p.brand||"").trim()||"Без бренда";
const AVAIL=[["all","Все"],["in","В наличии"],["out","Нет в наличии"],["low","Ниже минимума"],["dead","Залежались"]];
const SORTS=[["name","По названию"],["new","Сначала новые"],["qty","По остатку"],["price_asc","Цена ↑"],["price_desc","Цена ↓"],["markup","По наценке"]];
const GROUPS=[["cat","По категориям"],["brand","По брендам"],["model","По моделям"],["none","Без группировки"]];

/* Навигационная полоска между смежными складскими разделами */
function warehouseSectionBridge(active){
  const canStock=App.can("stock"),canRcv=App.can("receive"),canCost=App.can("cost"),canMkt=App.can("marketPrices");
  return `<nav class="wh-nav-strip" aria-label="Разделы склада и цен">
    <a class="wh-nav-pill ${active==="stock"?"on":""}" href="#stock" ${active==="stock"?'data-act="sfMode" data-id="products"':""}>Каталог товаров <b>${S.products.filter(p=>!p.archived).length}</b></a>
    ${canStock?`<a class="wh-nav-pill ${active==="docs"?"on":""}" href="#docs">Склад и документы <b>${App.whs().length}</b></a>`:""}
    ${canRcv?`<a class="wh-nav-pill ${active==="receive"?"on":""}" href="#receive">Приёмка / IMEI</a>`:""}
    ${canCost?`<a class="wh-nav-pill ${active==="pricing"?"on":""}" href="#pricing">Анализ цен vs iPhoriya</a>`:""}
    ${canMkt?`<a class="wh-nav-pill ${active==="market"?"on":""}" href="#market">Сборщик конкурентов</a>`:""}
  </nav>`;
}

/* базовый список: всё, кроме фасетов (для подсчётов в фильтрах) */
function stockBase(skip){
  const u=App.ui,f=u.sf,q=u.stockQ.trim().toLowerCase(),words=q?q.split(/\s+/):[];
  const qty=p=>u.stockWh?App.qtyIn(p,u.stockWh):App.qtyTotal(p);
  return S.products.filter(p=>(f.arch?p.archived:!p.archived)&&(!f.appr||p.approval)
    &&(skip==="cat"||App.inCat(p,f.cat==="__none"?"":f.cat)&&(f.cat!=="__none"||!p.categoryId))
    &&(skip==="brand"||!f.brands.length||f.brands.includes(brandOf(p)))
    &&(skip==="cond"||!f.conds.length||f.conds.includes(p.condition))
    &&(skip==="mem"||!f.mems.length||f.mems.includes(p.memory||"—"))
    &&(skip==="color"||!f.colors.length||f.colors.includes(p.color||"—"))
    &&(skip==="used"||!ubOn(f)||usedMatch(p,f,u.stockWh))
    &&(!f.track||(f.track==="ser")===!!p.trackSerial)
    &&(!f.chan||(f.chan==="site"?p.onSite:f.chan==="avito"?p.onAvito:!p.onSite&&!p.onAvito))
    &&(f.pmin===""||num(p.price)>=num(f.pmin))&&(f.pmax===""||num(p.price)<=num(f.pmax))
    &&(f.avail==="all"||f.avail==="in"&&qty(p)>0||f.avail==="out"&&qty(p)<=0||f.avail==="low"&&App.isLow(p)||f.avail==="dead"&&App.isDead(p))
    &&words.every(w=>[p.name,p.sku,p.barcode,p.serial,p.brand,p.model,p.memory,p.color,App.catName(p),App.unitCodes(p.id)].join(" ").toLowerCase().includes(w)));
}
const ubOn=f=>{const b=f.ub||{};return !!(b.batt!==""&&b.batt!=null||b.repair||b.box||b.never||b.icloud)};
function usedMatch(p,f,wh){const b=f.ub;return App.unitsOf(p.id,{wh}).some(u=>{const a=u.attrs||{};
  return (b.batt===""||b.batt==null||num(u.batteryHealth)>=num(b.batt))&&(!b.repair||a.repair===b.repair)&&(!b.box||(a.kitList||[]).includes("Коробка"))&&(!b.never||a.simlock==="Neverlock")&&(!b.icloud||a.icloud==="Отвязан")})}
function usedRange(p){if(!p.trackSerial)return "";const us=App.unitsOf(p.id).filter(u=>u.batteryHealth!=null&&u.batteryHealth!==""&&(u.condition||"")!=="Новый");if(!us.length)return "";
  const b=us.map(u=>num(u.batteryHealth)),mn=Math.min(...b),mx=Math.max(...b),rep=us.filter(u=>(u.attrs||{}).repair==="Был").length;
  return "АКБ "+(mn===mx?mn:mn+"–"+mx)+"%"+(rep?" · с ремонтом: "+rep:"")}
const facet=(list,fn)=>{const m=new Map();list.forEach(p=>{const k=fn(p);if(k)m.set(k,(m.get(k)||0)+1)});return [...m.entries()].sort((a,b)=>a[0].localeCompare(b[0],"ru",{numeric:true}))};

/* категории: дерево слева (компьютер) и строка пути с подкатегориями (телефон) */
const CO_KEY="icase_catopen";
App.ui.catOpen=(()=>{try{return new Set(JSON.parse(localStorage.getItem(CO_KEY)||"[]"))}catch(e){return new Set()}})();
const coSave=()=>{try{localStorage.setItem(CO_KEY,JSON.stringify([...App.ui.catOpen]))}catch(e){}};
function catCounts(){const base=stockBase("cat"),cnt=new Map();let none=0;
  base.forEach(p=>{if(!p.categoryId||!App.cat(p.categoryId)){none++;return}App.catAnc(p.categoryId).forEach(c=>cnt.set(c.id,(cnt.get(c.id)||0)+1))});return {base,cnt,none}}
const CAR='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
function catTreeItems(modal){
  const f=App.ui.sf,{base,cnt,none}=catCounts(),ed=App.can("settings"),edit=ed&&!!App.ui.catEdit,open=App.ui.catOpen,sel=new Set(App.catAnc(f.cat).map(c=>c.id));
  const pick=modal?"sfCatM":"sfCat",q=(App.ui.catQ||"").trim().toLowerCase();
  const tools=c=>edit?`<span class="ctools"><button type="button" data-act="subCatNew" data-id="${esc(c.id)}" title="Подкатегория внутри «${esc(c.name)}»" aria-label="Добавить подкатегорию в «${esc(c.name)}»">+</button><button type="button" data-act="catForm" data-id="${esc(c.id)}" title="Переименовать, переложить, флажки" aria-label="Изменить «${esc(c.name)}»">✎</button><button type="button" data-act="catMergeDlg" data-id="${esc(c.id)}" title="Объединить с другой категорией" aria-label="Объединить «${esc(c.name)}»">⇄</button></span>`:"";
  const row=(c,lvl,n,kidsBtn)=>`<div class="ctn${f.cat===c.id?" on":""}${n?"":" cz"}" style="--l:${lvl}">${kidsBtn}<button type="button" class="ctl" data-act="${pick}" data-id="${esc(c.id)}" title="${esc(c.name)}"${f.cat===c.id?' aria-current="true"':""}>${esc(c.name)}</button><small>${n||""}</small>${tools(c)}</div>`;
  const node=(c,lvl)=>{const n=cnt.get(c.id)||0;if(!n&&!ed&&!sel.has(c.id))return "";
    const kids=App.catChildren(c.id).filter(k=>ed||cnt.get(k.id)),isOpen=open.has(c.id);
    return `<li>${row(c,lvl,n,kids.length?`<button type="button" class="ctt${isOpen?" open":""}" data-act="catToggle" data-id="${esc(c.id)}" aria-expanded="${isOpen}" aria-label="${isOpen?"Свернуть":"Развернуть"} «${esc(c.name)}»">${CAR}</button>`:'<i class="ctt"></i>')}${kids.length&&isOpen?`<ul>${kids.map(k=>node(k,lvl+1)).join("")}</ul>`:""}</li>`};
  const found=q?S.categories.filter(c=>App.catPath(c.id).toLowerCase().includes(q)&&(ed||cnt.get(c.id))).sort((a,b)=>App.coll(App.catPath(a.id),App.catPath(b.id))):null;
  return found?(found.map(c=>`<li><div class="ctn${f.cat===c.id?" on":""}${cnt.get(c.id)?"":" cz"}" style="--l:0"><i class="ctt"></i><button type="button" class="ctl" data-act="${pick}" data-id="${esc(c.id)}" title="${esc(App.catPath(c.id))}">${esc(c.name)}<span class="cpath">${esc(App.catAnc(c.id).slice(0,-1).map(x=>x.name).join(" / "))}</span></button><small>${cnt.get(c.id)||""}</small>${tools(c)}</div></li>`).join("")||'<li class="muted cnone">Не найдено</li>')
    :`<li><div class="ctn${!f.cat?" on":""}" style="--l:0"><i class="ctt"></i><button type="button" class="ctl" data-act="${pick}" data-id="">Все товары</button><small>${base.length}</small></div></li>
    ${App.catChildren("").map(c=>node(c,0)).join("")}
    ${none?`<li><div class="ctn${f.cat==="__none"?" on":""}" style="--l:0"><i class="ctt"></i><button type="button" class="ctl warnc" data-act="${pick}" data-id="__none">Без категории</button><small>${none}</small></div></li>`:""}`;
}
function refreshCatTree(){
  const ul=document.getElementById("ctreeList");if(ul)ul.innerHTML=catTreeItems(false);
  const mg=document.getElementById("ctreeManage");if(mg)mg.innerHTML=catManage();
}
function catTree(modal){
  const ed=App.can("settings"),edit=ed&&!!App.ui.catEdit,open=App.ui.catOpen,list=catTreeItems(modal);
  const gear=`<svg class="ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${App.NAV.find(n=>n[0]==="settings")[2]}</svg>`;
  const head=`<div class="ctree-h">${modal?"":"<b>Категории</b>"}<span class="ctree-actions">${modal&&S.categories.length>1?`<button type="button" class="btn sm ghost" data-act="catAll" data-id="m" title="Раскрыть или свернуть всё">${open.size?"Свернуть":"Раскрыть"}</button>`:""}${ed?`<button type="button" class="btn sm ${edit?"pri":"ghost"}" data-act="catEditToggle" aria-label="${edit?"Готово":"Настроить"}" title="${edit?"Готово":"Настроить категории"}">${edit?"Готово":modal?"Настроить":gear}</button>`:""}</span></div>
    <input type="search" id="catQ${modal?"M":""}" class="catq" placeholder="Поиск" value="${esc(App.ui.catQ||"")}" data-catq="1" aria-label="Найти категорию" autocomplete="off">
    ${edit?`<div class="cedit-h"><button type="button" class="btn sm" data-act="catForm">+ Категория верхнего уровня</button><small class="muted">+ — подкатегория, ✎ — переименовать или переложить, ⇄ — объединить</small></div>`:""}`;
  if(modal)return head+`<ul class="ctree-l">${list}</ul>`;
  return `<aside class="card ctree${edit?" editing":""}" aria-label="Категории">${head}<ul class="ctree-l" id="ctreeList">${list}</ul><div id="ctreeManage">${catManage()}</div></aside>`;
}
function catManage(){const f=App.ui.sf,c=App.cat(f.cat);
  if(!(App.can("settings")&&c))return "";
  return `<div class="ctree-m"><small class="muted">${esc(App.catPath(c.id))}</small><div class="row-f wrap">
    <button type="button" class="btn sm" data-act="subCatNew" data-id="${esc(c.id)}">+ Подкатегория</button><button type="button" class="btn sm ghost" data-act="catForm" data-id="${esc(c.id)}">Изменить</button></div></div>`;
}

function stockMode(view){
  const uCnt=S.units.filter(u=>u.status==="in_stock").length;
  const modes=[
    ["products","Товары"],
    ["categories","Категории"],
    ["units","IMEI"+(uCnt?" · "+uCnt:"")],
  ];
  if(App.can("cost"))modes.push(["pricing","Анализ цен"]);
  return `<div class="seg stock-mode" role="group" aria-label="Отображение каталога">${modes.map(([id,label])=>`<button type="button" class="${view===id?"on":""}" data-act="sfMode" data-id="${id}" aria-pressed="${view===id}">${label}</button>`).join("")}</div>`;
}
function stockPath(count){
  const {cat}=App.ui.sf,parents=App.catAnc(cat);
  const part=(id,label,current)=>current?`<b aria-current="location">${esc(label)}</b>`:`<button type="button" data-act="sfCat" data-id="${esc(id)}">${esc(label)}</button>`;
  const path=[part("","Все товары",!cat),...parents.map((c,i)=>part(c.id,c.name,i===parents.length-1))];
  if(cat==="__none")path.push(part(cat,"Без категории",true));
  return `<nav class="crumbs" aria-label="Текущая категория">${path.join('<span aria-hidden="true">›</span>')}<small>${count} поз.</small></nav>`;
}
function stockCategoryView(narrow){
  const {cat}=App.ui.sf,{base,cnt,none}=catCounts(),cur=App.cat(cat),ed=App.can("settings");
  const children=cat==="__none"?[]:App.catChildren(cur?.id||"");
  const folders=children.map(c=>[c.id,c.name,cnt.get(c.id)||0]);
  if(!cat&&none)folders.push(["__none","Без категории",none]);
  const count=cat==="__none"?none:cur?cnt.get(cur.id)||0:base.length;
  const action=cur?`<button type="button" class="btn sm" data-act="subCatNew" data-id="${esc(cur.id)}">+ Подкатегория</button>`:cat?"":'<button type="button" class="btn sm" data-act="catForm">+ Категория</button>';
  return `${warehouseSectionBridge("stock")}<div class="sgrid${narrow?" nar":""}" data-nodirty data-stock-count="${count}">${narrow?"":catTree()}<div class="smain">
    <div class="stock-modebar">${stockMode("categories")}${narrow?'<button type="button" class="btn sm" data-act="catTreeDlg">Дерево категорий</button>':""}${filterButton()}</div>
    ${stockPath(count)}
    <section class="card stock-folders"><div class="card-h"><h2 id="stockFolderHeading" tabindex="-1">${cat?"Подкатегории":"Категории"}</h2>${ed?action:""}</div>
      ${folders.length?`<div class="stock-folder-grid">${folders.map(([id,name,n])=>`<button type="button" class="stock-folder" data-act="sfCat" data-id="${esc(id)}"><span>${esc(name)}</span><small>${n} поз.</small></button>`).join("")}</div>`:`<p class="muted">${cat?"Подкатегорий нет":"Категорий пока нет"}</p>`}
    </section>
    <div class="stock-modebar"><button type="button" class="btn pri" data-act="sfMode" data-id="products">Показать товары${count?` (${count})`:""}</button></div>
    </div></div>`;
}
function filterButton(label=false){
  const {sf:f,stockWh}=App.ui;
  const n=[f.cat,stockWh,f.avail!=="all",f.brands.length,f.conds.length,f.mems.length,f.colors.length,f.track,f.chan,f.pmin!==""||f.pmax!=="",f.arch,f.appr,ubOn(f)].filter(Boolean).length;
  return `<button type="button" class="btn stock-filter-btn" id="stockFilterButton" data-act="sfFilters" aria-label="${n?`Фильтры (${n})`:"Фильтры"}" title="Фильтры" aria-haspopup="dialog">${label?"Фильтры":""}<svg class="ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>${n?`<span aria-hidden="true">${n}</span>`:""}</button>`;
}
function stockQuickChips(narrow){
  const {sf:f,stockWh}=App.ui;
  const hasAny=!!(f.cat||stockWh||f.avail!=="all"||f.brands.length||f.conds.length||f.mems.length||f.colors.length||f.track||f.chan||f.pmin!==""||f.pmax!==""||f.arch||f.appr||ubOn(f));
  const chips=[
    ["all","Все",f.avail==="all"&&!f.track&&!f.chan&&!f.arch],
    ["in","В наличии",f.avail==="in"],
    ["low","Мало",f.avail==="low"],
    ["out","Нет (0)",f.avail==="out"],
    ["ser","С IMEI / S/N",f.track==="ser"],
    ["site","На сайте",f.chan==="site"],
    ["arch","Архив",Boolean(f.arch)]
  ];
  return `<div class="stock-qchips">
    ${narrow&&App.whs().length>1?App.sel("stockQuickWhMob",[["","Все склады"],...App.whOpts()],stockWh,'data-stock-quick="wh" aria-label="Склад" class="stock-wh-mob"'):""}
    ${chips.map(([k,lbl,on])=>`<button type="button" class="chip ${on?"on":""}" data-act="sfQuick" data-id="${k}">${lbl}</button>`).join("")}
    ${hasAny?'<button type="button" class="chip ghost" data-act="sfQuickReset">Сбросить ×</button>':""}
  </div>`;
}
ACT.sfQuick=k=>{
  const f=App.ui.sf;
  if(k==="all"){f.avail="all";f.track="";f.chan="";f.arch=false;}
  else if(["in","low","out"].includes(k))f.avail=f.avail===k?"all":k;
  else if(k==="ser")f.track=f.track==="ser"?"":"ser";
  else if(k==="site")f.chan=f.chan==="site"?"":"site";
  else if(k==="arch")f.arch=!f.arch;
  App.ui.stockLimit=0;sfSave();App.render();
};
ACT.sfQuickReset=()=>{
  const keepView=App.ui.sf.view;
  App.ui.sf=Object.assign(SF0(),{view:keepView});
  App.ui.stockWh="";App.ui.stockQ="";App.ui.stockLimit=0;
  sfSave();App.render();
};
function stockToolbar(narrow){
  const {sf:f,stockWh,stockQ}=App.ui;
  const search=`<input id="stockQ" type="search" placeholder="Товар, код" value="${esc(stockQ)}" data-filter="stockQ" aria-label="Поиск товара">`;
  if(narrow)return `<div class="card stock-tools-card"><div class="stock-tools"><div class="stock-toolbar">${stockMode("products")}${search}${filterButton()}</div>${stockQuickChips(true)}</div></div>`;
  return `<div class="card stock-tools-card"><div class="stock-tools">
    <div class="stock-tools-top">${search}${stockMode("products")}</div>
    <div class="stock-tools-row">
      ${App.sel("stockQuickWh",[["","Все склады"],...App.whOpts()],stockWh,'data-stock-quick="wh" aria-label="Склад"')}
      ${App.sel("stockQuickGroup",GROUPS,f.group,'data-stock-quick="group" aria-label="Группировка"')}
      ${App.sel("stockQuickSort",SORTS,f.sort,'data-stock-quick="sort" aria-label="Сортировка"')}
      ${filterButton(true)}
      ${(App.can("stock")||App.can("price"))?`<button type="button" class="btn sm ghost" data-act="bulkEditMenuHint" title="Отметьте товары галочками для массового редактирования">✎ Массовая правка${App.ui.tagPick.size?` (${App.ui.tagPick.size})`:""}</button>`:""}
    </div>
    ${stockQuickChips(false)}
  </div></div>`;
}
ACT.bulkEditMenuHint=(_,btn)=>{
  if(App.ui.tagPick.size)return ACT.bulkEditDlg("",btn);
  const ids=App.ui.stockShown||[];
  if(!ids.length)return App.toast("Нет товаров на экране для выбора");
  App.toast("Отметьте нужные товары галочками слева (или нажмите галочку в шапке таблицы)");
  const allCb=$('#view [data-act="tagPickAll"]');
  if(allCb)allCb.focus();
};

document.addEventListener("change",e=>{
  const key=e.target.dataset.stockQuick;if(!key)return;
  if(key==="wh")App.ui.stockWh=e.target.value;else App.ui.sf[key]=e.target.value;
  App.ui.stockLimit=0;sfSave();App.render();
});

const filterFields=["cat","avail","track","chan","sort","group","pmin","pmax","arch","appr"];
const filterGroups=[["brands","Бренды",brandOf],["conds","Состояние",p=>p.condition],["mems","Память",p=>p.memory||"—"],["colors","Цвет",p=>p.color||"—"]];
const usedFields=["batt","repair","box","never","icloud"];
document.addEventListener("mousedown",e=>{if(e.target.closest?.('#stockFilterButton,[data-act="sfFilters"]'))e.preventDefault()});
ACT.sfFilters=(_,btn)=>{
  const {sf:f,stockWh}=App.ui;
  const select=(key,label,options,value=f[key])=>App.fld("sf_"+key,label,App.sel("sf_"+key,options,value,`name="${key}"`));
  const number=(key,label,value=f[key],max="")=>App.fld("sf_"+key,label,App.inp("sf_"+key,value,"number","",`name="${key}" min="0" ${max}`));
  const check=(key,label,on,value="1")=>`<label class="chk"><input type="checkbox" name="${key}" value="${esc(value)}"${on?" checked":""}> <span>${esc(label)}</span></label>`;
  const choices=filterGroups.map(([key,label,read])=>{
    const values=[...new Set([...facet(S.products,read).map(([v])=>v).filter(Boolean),...f[key]])];
    return values.length?`<details class="stock-filter-group"${f[key].length?" open":""}><summary>${label}</summary><div class="chips">${values.map(v=>check(key,v,f[key].includes(v),v)).join("")}</div></details>`:"";
  }).join("");
  App.openModal(App.head("Фильтры товаров")+`<form id="stockFilters" class="stock-filter-form" novalidate>
    <div class="form stock-filter-grid">
      ${select("cat","Категория",[["","Все категории"],["__none","Без категории"],...App.catOpts(false)])}
      ${select("wh","Склад",[["","Все склады"],...App.whOpts()],stockWh)}
      ${select("avail","Наличие",AVAIL)}${select("track","Учёт",[["","Любой"],["ser","Поштучный (IMEI / S/N)"],["qty","По количеству"]])}
      ${select("chan","Канал продаж",[["","Все каналы"],["site","На сайте"],["avito","На Авито"],["none","Не выставлен"]])}
      ${select("sort","Сортировка",SORTS)}${select("group","Группировка",GROUPS)}
      <div class="chips full">${check("arch","Архив",f.arch)}${check("appr","Ждут подтверждения",f.appr)}</div>
      ${number("pmin","Цена от, ₽")}${number("pmax","Цена до, ₽")}
    </div>
    ${choices}
    <details class="stock-filter-group"${ubOn(f)?" open":""}><summary>Параметры б/у</summary><div class="form">
      ${number("batt","АКБ от, %",f.ub.batt,'max="100"')}${select("repair","Ремонт",[["","Любой"],["Не было","Без ремонта"],["Был","Был ремонт"]],f.ub.repair)}
      <div class="chips full">${check("box","С коробкой",f.ub.box)}${check("never","Neverlock",f.ub.never)}${check("icloud","iCloud отвязан",f.ub.icloud)}</div>
    </div></details>
    <p class="hint bad" id="stockFilterError" role="alert" hidden></p>
    <div class="acts"><button type="button" class="btn" data-act="sfFilterReset">Сбросить</button><button type="submit" class="btn pri">Применить</button></div>
  </form>`,{opener:btn});
  $("#stockFilters").addEventListener("keydown",e=>{if((e.target.name==="pmin"||e.target.name==="pmax")&&e.key==="-")e.preventDefault()});
  $("#stockFilters").addEventListener("submit",e=>{
    e.preventDefault();const fields=new FormData(e.currentTarget),priceFrom=fields.get("pmin"),priceTo=fields.get("pmax");
    const form=e.currentTarget,error=$("#stockFilterError");["pmin","pmax"].forEach(k=>form.elements[k]?.removeAttribute("aria-invalid"));error.hidden=true;
    if((priceFrom!==""&&priceFrom!=null&&num(priceFrom)<0)||(priceTo!==""&&priceTo!=null&&num(priceTo)<0)){
      if(priceFrom!==""&&priceFrom!=null&&num(priceFrom)<0)form.elements.pmin?.setAttribute("aria-invalid","true");
      if(priceTo!==""&&priceTo!=null&&num(priceTo)<0)form.elements.pmax?.setAttribute("aria-invalid","true");
      error.textContent="Не может быть меньше нуля";error.hidden=false;return;
    }
    if(priceFrom&&priceTo&&num(priceFrom)>num(priceTo)){
      form.elements.pmin?.setAttribute("aria-invalid","true");form.elements.pmax?.setAttribute("aria-invalid","true");
      error.textContent="Цена от должна быть не больше цены до";error.hidden=false;return;
    }
    filterFields.forEach(key=>f[key]=["arch","appr"].includes(key)?fields.has(key):fields.get(key)||"");
    filterGroups.forEach(([key])=>f[key]=fields.getAll(key));
    usedFields.forEach(key=>f.ub[key]=["box","never","icloud"].includes(key)?fields.has(key):fields.get(key)||"");
    App.ui.stockWh=fields.get("wh")||"";
    App.closeModal();ACT.sfCat(f.cat);
  });
};
ACT.sfFilterReset=()=>{
  const defaults=SF0(),form=$("#stockFilters");if(!form)return;
  Array.from(form.elements).forEach(el=>{if(el.type==="checkbox")el.checked=false;else if(el.name)el.value=defaults[el.name]??defaults.ub[el.name]??""});
  $("#stockFilterError").hidden=true;
};

/* ---------- Плавающая панель массовых действий ---------- */
function stockPickBarHtml(filteredTotal){
  const n=App.ui.tagPick.size;
  const canEdit=App.can("stock")||App.can("price");
  const canStock=App.can("stock");
  const total=filteredTotal||(App.ui.stockFilteredIds||[]).length||0;
  const archMode=Boolean(App.ui.sf?.arch);
  return `<div class="stock-pickbar" id="stockPickBar"${n?"":" hidden"}>
    <div class="stock-pick-left">
      <b class="stock-pick-cnt" id="stockPickCnt">Выбрано: ${n}</b>
      ${total>n?`<button type="button" class="btn sm ghost" data-act="tagPickFiltered" id="stockPickAllFilteredBtn">Выбрать все в фильтре (${total})</button>`:""}
    </div>
    <div class="row-f wrap stock-pick-acts">
      ${canEdit?`<button type="button" class="btn sm pri" data-act="bulkEditDlg" id="stockBulkBtn">✎ Массово изменить (${n})</button>`:""}
      ${App.can("price")?`<button type="button" class="btn sm" data-act="bulkEditDlg" data-id="iphoriya">Сравнять с iPhoriya</button>`:""}
      ${canStock?`<button type="button" class="btn sm" data-act="catMoveDlg" id="stockMoveBtn">В категорию</button>`:""}
      <button type="button" class="btn sm" data-act="tagsFromPick">Ценники (${n})</button>
      ${canStock?`<button type="button" class="btn sm ghost ${archMode?"":"danger"}" data-act="bulkArchiveGo">${archMode?"Из архива":"В архив"}</button>`:""}
      <button type="button" class="btn sm ghost" data-act="tagPickClear">Снять выбор</button>
    </div>
  </div>`;
}
ACT.tagPickFiltered=()=>{
  const ids=App.ui.stockFilteredIds||App.ui.stockShown||[];
  ids.forEach(id=>App.ui.tagPick.add(id));
  if(App.syncTagPick)App.syncTagPick();else App.render();
};

/* ---------- Вспомогательная плашка цены конкурента / маржи в таблице товаров ---------- */
function rowPriceSubHtml(p,showCost){
  const parts=[];
  const pr=num(p.price),c=num(p.cost);
  if(showCost&&c>0&&pr>0){
    const d=pr-c,pct=Math.round(d/c*100);
    parts.push(`<span class="stock-margin-tag ${d<0?"bad":pct<5?"warn":"ok"}">${d>=0?"+":""}${money(d)} (${pct}%)</span>`);
  }
  if(App.marketCatalog?.loaded&&App.matchMarketForProduct){
    const m=App.matchMarketForProduct(p,{newOnly:true});
    const ref=m?.iphoriya||m?.bestMarket;
    if(ref&&num(ref.price)>0){
      const shopLbl=/iphoriya|айфори/i.test(ref.shop)?"iPhoriya":ref.shop;
      const diff=pr>0?pr-num(ref.price):0;
      const cls=pr<=0?"mute":diff>500?"warn":diff<-500?"ok":"info";
      parts.push(`<span class="stock-mkt-tag ${cls}" title="${esc(m.variantLabel||shopLbl)}">${esc(shopLbl)}: ${money(ref.price)}</span>`);
    }
  }
  return parts.length?`<div class="stock-price-meta">${parts.join("")}</div>`:"";
}

function rowCostCellHtml(p){
  const c=num(p.cost);
  const sup=App.offersFor?App.offersFor(p).find(o=>num(o.price)>0):null;
  const supSub=sup?`<small class="stock-sup-sub" title="Прайс: ${esc((App.byId("suppliers",sup.supplierId)||{}).name||"Поставщик")}">прайс ${money(sup.price)}</small>`:"";
  return `<div class="stock-cost-wrap"><span>${c>0?money(c):'<span class="muted">—</span>'}</span>${supSub}</div>`;
}

function stockKpiCards(list,totQty,totPrice,totCost,qtyFn){
  const inStockCnt=list.filter(p=>qtyFn(p)>0).length;
  const lowCnt=list.filter(p=>App.isLow(p)).length;
  const whLbl=App.ui.stockWh?`Склад: ${App.whName(App.ui.stockWh)}`:"По всем складам";
  const siteCnt=list.filter(p=>p.onSite).length;
  const serCnt=list.filter(p=>p.trackSerial).length;
  const profit=totCost!==null?totPrice-totCost:0;
  return `<div class="tiles stock-kpis">
    <div class="tile"><span>Позиций в списке</span><b class="num">${list.length}</b><small>В наличии: ${inStockCnt} поз.</small></div>
    <div class="tile"><span>Остаток на складах</span><b class="num">${totQty} шт.</b><small>${lowCnt?`Ниже минимума: ${lowCnt} поз.`:"Дефицита по минимуму нет"}</small></div>
    <div class="tile"><span>Сумма в рознице</span><b class="num">${money(totPrice)}</b><small>${esc(whLbl)}</small></div>
    ${totCost!==null
      ?`<div class="tile"><span>В закупке и маржа</span><b class="num">${money(totCost)}</b><small class="${profit<0?"bad":""}">Потенц. маржа: ${money(profit)}</small></div>`
      :`<div class="tile"><span>Витрина и IMEI</span><b class="num">${siteCnt} на сайте</b><small>Поштучный учёт: ${serCnt} поз.</small></div>`}
  </div>`;
}

function stockProductsBody(mob){
  ensureMarketLoaded(false);
  const u=App.ui,f=u.sf,showCost=App.can("cost"),canQuickEdit=App.can("price")||App.can("stock");
  const qty=p=>u.stockWh?App.qtyIn(p,u.stockWh):App.qtyTotal(p);
  const list=stockBase("");
  const col=App.coll,cmp={
    name:(a,b)=>col(a.name,b.name),
    new:(a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")),
    qty:(a,b)=>qty(b)-qty(a),
    price_asc:(a,b)=>num(a.price)-num(b.price),
    price_desc:(a,b)=>num(b.price)-num(a.price),
    markup:(a,b)=>(num(b.price)-num(b.cost))-(num(a.price)-num(a.cost))
  }[f.sort]||((a,b)=>0);
  const pre=f.cat&&f.cat!=="__none"?App.catPath(f.cat):"";
  const gkey={cat:p=>{const n=App.catName(p);return pre&&n.startsWith(pre+" / ")?n.slice(pre.length+3):n},brand:brandOf,model:p=>p.model||"Без модели",none:()=>""}[f.group]||(()=>"");
  const gk=new Map(list.map(p=>[p,String(gkey(p))]));
  list.sort((a,b)=>col(gk.get(a),gk.get(b))||cmp(a,b)||col(a.name,b.name)||String(a.id).localeCompare(String(b.id)));
  const totCost=list.reduce((a,p)=>a+num(p.cost)*Math.max(0,qty(p)),0),totPrice=list.reduce((a,p)=>a+num(p.price)*Math.max(0,qty(p)),0),totQty=list.reduce((a,p)=>a+Math.max(0,qty(p)),0);
  const shown=list.slice(0,u.stockLimit||300);
  App.ui.stockShown=shown.map(p=>p.id);
  App.ui.stockFilteredIds=list.map(p=>p.id);
  const cols=4+(showCost?2:1);
  let rows="",g=null;
  shown.forEach(p=>{
    const k=gkey(p),picked=App.ui.tagPick.has(p.id);
    if(f.group!=="none"&&k!==g&&mob){
      g=k;const inG=list.filter(x=>gkey(x)===k);
      rows+=`<div class="mgrow"><b>${esc(k)}</b><span>${inG.length} поз. · ${inG.reduce((a,x)=>a+Math.max(0,qty(x)),0)} шт</span></div>`;
    }
    if(mob){
      const q=qty(p);
      rows+=`<div class="pcard rowlink${picked?" is-picked":""}" data-act="openProduct" data-id="${esc(p.id)}">
        <input type="checkbox" class="pck" data-act="tagPick" data-id="${esc(p.id)}" aria-label="Выбрать товар" ${picked?"checked":""}>
        <div class="pci">
          <b>${esc(p.name)}</b>
          <div class="chips">${App.apprPill?App.apprPill(p):""}${p.condition&&p.condition!=="Новый"?`<span class="pill">${esc(p.condition)}</span>`:""}${p.trackSerial?'<span class="pill info">'+App.codeLbl(p)+'</span>':""}${p.onSite?'<span class="pill info">Сайт</span>':""}${p.onAvito?'<span class="pill info">Авито</span>':""}</div>
          <span class="sub">${esc([f.group!=="cat"?App.catName(p):"",p.memory,p.color,App.skuShow(p.sku)?"арт. "+App.skuShow(p.sku):"",p.barcode?"ШК "+p.barcode:"",usedRange(p)].filter(Boolean).join(" · "))}</span>
        </div>
        <div class="pcr">
          <div class="stock-price-top"><b>${money(p.price)}</b>${canQuickEdit?`<button type="button" class="btn sm ghost stock-qedit" data-act="quickPrice" data-id="${esc(p.id)}" title="Быстро изменить цену" aria-label="Быстро изменить цену">✎</button>`:""}</div>
          ${qtyCell(q,p)}
          ${showCost&&num(p.cost)>0?`<small>закупка ${money(p.cost)}</small>`:""}
          ${rowPriceSubHtml(p,showCost)}
        </div>
      </div>`;
      return;
    }
    if(f.group!=="none"&&k!==g){
      g=k;const inG=list.filter(x=>gkey(x)===k);
      rows+=`<tr class="grow"><td colspan="${cols}"><b>${esc(k)}</b><span>${inG.length} поз. · ${inG.reduce((a,x)=>a+Math.max(0,qty(x)),0)} шт${showCost?" · "+money(inG.reduce((a,x)=>a+num(x.cost)*Math.max(0,qty(x)),0)):""}</span></td></tr>`;
    }
    const specMeta=[
      f.group!=="brand"&&p.brand?p.brand:"",
      p.memory&&!String(p.name||"").includes(p.memory)?p.memory:"",
      p.color&&!String(p.name||"").toLowerCase().includes(String(p.color).toLowerCase())?p.color:"",
      App.skuShow(p.sku)?"арт. "+App.skuShow(p.sku):"",
      p.barcode?"ШК "+p.barcode:"",
      usedRange(p)
    ].filter(Boolean).join(" · ");
    rows+=`<tr class="rowlink${picked?" is-picked":""}" data-act="openProduct" data-id="${esc(p.id)}">
      <td class="tagsel"><input type="checkbox" data-act="tagPick" data-id="${esc(p.id)}" aria-label="Выбрать товар" ${picked?"checked":""}></td>
      <td class="stock-name-cell">
        <div class="stock-name-top"><b>${esc(p.name)}</b>${App.apprPill?App.apprPill(p):""}${p.condition&&p.condition!=="Новый"?`<span class="pill">${esc(p.condition)}</span>`:""}${p.trackSerial?'<span class="pill info">'+App.codeLbl(p)+'</span>':""}${p.onSite?'<span class="pill info">Сайт</span>':""}${p.onAvito?'<span class="pill info">Авито</span>':""}</div>
        ${specMeta?`<span class="sub">${esc(specMeta)}</span>`:""}
      </td>
      <td class="stock-cat-cell"><span class="pill mute" title="${esc(App.catName(p))}">${esc(App.cat(p.categoryId)?.name||"Без категории")}</span></td>
      <td class="n stock-col-qty">${qtyCell(qty(p),p)}</td>
      ${showCost?`<td class="n stock-col-cost">${rowCostCellHtml(p)}</td>`:""}
      <td class="n stock-col-price">
        <div class="stock-price-top"><b>${money(p.price)}</b>${canQuickEdit?`<button type="button" class="btn sm ghost stock-qedit" data-act="quickPrice" data-id="${esc(p.id)}" title="Быстро изменить цену и витрину" aria-label="Быстро изменить цену">✎</button>`:""}</div>
        ${rowPriceSubHtml(p,showCost)}
      </td>
    </tr>`;
  });

  const allShownPicked=shown.length>0&&shown.every(p=>App.ui.tagPick.has(p.id));
  const html=`${f.cat?stockPath(list.length):""}
    ${stockKpiCards(list,totQty,totPrice,showCost?totCost:null,qty)}
    ${mob
      ?`<section class="card mlist">
          <div class="stock-mob-head">
            <label class="chk"><input type="checkbox" data-act="tagPickAll" ${allShownPicked?"checked":""}> <span>Выбрать все на экране (${shown.length})</span></label>
            ${App.ui.tagPick.size&&(App.can("stock")||App.can("price"))?`<button type="button" class="btn sm pri" data-act="bulkEditDlg">✎ Изменить (${App.ui.tagPick.size})</button>`:""}
          </div>
          ${rows||`<div class="empty">${S.products.length?"Ничего не найдено — измените фильтры":"Товаров пока нет. Начните с «Приёмки»"}</div>`}
          ${list.length>shown.length?`<div class="acts" style="justify-content:center"><button class="btn" data-act="moreStock">Показать ещё (${list.length-shown.length})</button></div>`:""}
        </section>`
      :`<section class="card stock-table-card">
          <div class="tbl-wrap"><table class="stock-table"><thead><tr>
            <th class="tagsel"><input type="checkbox" data-act="tagPickAll" aria-label="Выбрать все товары на экране" ${allShownPicked?"checked":""}></th>
            <th class="stock-name-col">Товар и параметры</th>
            <th class="stock-cat-col">Категория</th>
            <th class="n stock-col-qty">Остаток</th>
            ${showCost?'<th class="n stock-col-cost">Закупка / прайс</th>':""}
            <th class="n stock-col-price">Наша цена</th>
          </tr></thead><tbody>
            ${rows||`<tr><td colspan="${cols}" class="empty">${S.products.length?"Ничего не найдено — измените фильтры":"Товаров пока нет. Начните с «Приёмки» или «Из каталога Apple»"}</td></tr>`}
          </tbody></table></div>
          ${list.length>shown.length?`<div class="acts" style="justify-content:center;margin-top:10px"><button class="btn" data-act="moreStock">Показать ещё (${list.length-shown.length})</button></div>`:""}
        </section>`}
    ${stockPickBarHtml(list.length)}`;
  return {count:list.length,html};
}

function syncTitleCount(count){
  const root=$("[data-stock-count]");if(root)root.dataset.stockCount=String(count);
  const title=$("#title");if(!title)return;
  let badge=title.querySelector(".stock-title-count");
  if(!badge){badge=document.createElement("span");badge.className="stock-title-count";title.append(" ",badge)}
  badge.textContent=String(count);
}
App.stockFilterInput=()=>{
  const body=document.getElementById("stockBody");
  if(App.ui.view!=="stock"||App.ui.sf.view!=="products"||!body)return App.render();
  const {count,html}=stockProductsBody(isNarrow());
  body.innerHTML=html;
  if(App.noBreakPhones)App.noBreakPhones(body);
  refreshCatTree();
  syncTitleCount(count);
};
App.syncTagPick=()=>{
  const s=App.ui.tagPick,ids=App.ui.stockShown||[],n=s.size;
  const total=(App.ui.stockFilteredIds||ids).length;
  document.querySelectorAll('#view [data-act="tagPick"]').forEach(cb=>{
    const on=s.has(cb.dataset.id);
    cb.checked=on;
    cb.closest("tr.rowlink,.pcard.rowlink,.pa-mcard")?.classList.toggle("is-picked",on);
  });
  const allCb=$('#view [data-act="tagPickAll"]');
  if(allCb)allCb.checked=ids.length>0&&ids.every(i=>s.has(i));
  document.querySelectorAll('#top-acts [data-act="tagsFromPick"]').forEach(b=>{b.textContent=n?"Ценники ("+n+")":"Ценники"});
  const bar=document.getElementById("stockPickBar");
  if(bar){
    bar.hidden=!n;
    const cnt=document.getElementById("stockPickCnt");if(cnt)cnt.textContent="Выбрано: "+n;
    const tb=bar.querySelector('[data-act="tagsFromPick"]');if(tb)tb.textContent="Ценники ("+n+")";
    const bb=document.getElementById("stockBulkBtn");if(bb)bb.textContent="✎ Массово изменить ("+n+")";
    const ab=document.getElementById("stockPickAllFilteredBtn");if(ab)ab.hidden=!(total>n);
  }
  const mg=document.getElementById("ctreeManage");if(mg)mg.innerHTML=catManage();
};
ACT.tagPickClear=()=>{App.ui.tagPick.clear();if((App.ui.view==="stock"||App.ui.view==="pricing")&&App.syncTagPick)App.syncTagPick();else App.render()};

function stockUnitsView(mob){
  const u=App.ui,q=(u.unitQ||"").trim().toLowerCase(),words=q?q.split(/\s+/):[];
  const stF=u.unitSt||"in_stock",whF=u.unitWh||"",condF=u.unitCond||"",showCost=App.can("cost");
  const allU=S.units.slice().sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
  const bySt=st=>allU.filter(x=>(!whF||x.whId===whF)&&(st==="all"||x.status===st)).length;
  const list=allU.filter(x=>{
    const p=App.byId("products",x.productId)||{};
    if(whF&&x.whId!==whF)return false;
    if(stF!=="all"&&x.status!==stF)return false;
    const cnd=x.condition||p.condition||"Новый";
    if(condF==="new"&&cnd!=="Новый")return false;
    if(condF==="used"&&cnd==="Новый")return false;
    if(!words.length)return true;
    const hay=[x.imei,x.imei2,x.serialNo,x.partNo,x.lastRef,x.note,cnd,p.name,p.brand,p.model,p.memory,p.color,App.whName(x.whId)].filter(Boolean).join(" ").toLowerCase();
    return words.every(w=>hay.includes(w));
  });
  const totPrice=list.reduce((a,x)=>a+App.unitPrice(x,App.byId("products",x.productId)),0);
  const totCost=list.reduce((a,x)=>a+num(x.cost),0);
  const stTabs=[["in_stock","В наличии",bySt("in_stock")],["reserved","В резерве",bySt("reserved")],["in_repair","В ремонте",bySt("in_repair")],["sold","Проданы",bySt("sold")],["all","Все",bySt("all")]];
  const shown=list.slice(0,250);
  const rows=shown.map(x=>{
    const p=App.byId("products",x.productId)||{};
    const code=App.unitCode(x)||"—";
    const luhnBad=x.imei&&App.luhn&&!App.luhn(x.imei);
    const canMove=App.can("stock")&&x.status==="in_stock"&&App.whs().length>1;
    const uChips=App.usedChips?App.usedChips(x.attrs,x.batteryHealth):"";
    if(mob)return `<div class="pcard rowlink" data-act="openUnit" data-id="${esc(x.id)}">
      <div class="pci"><b class="mono">${esc(code)}</b> ${luhnBad?'<span class="pill warn">проверьте IMEI</span>':""}
        <div>${esc(p.name||"Устройство")}</div>
        <div class="chips">${App.unitSt(x)}<span class="pill mute">${esc(x.condition||p.condition||"Новый")}</span>${uChips}</div>
        ${x.lastRef?`<span class="sub">Док: ${esc(x.lastRef)} · ${App.dt(x.createdAt)}</span>`:""}
      </div>
      <div class="pcr"><b>${money(App.unitPrice(x,p))}</b>${showCost&&num(x.cost)?`<small>зак. ${money(x.cost)}</small>`:""}
        ${canMove?`<button type="button" class="btn sm" data-act="unitTransfer" data-id="${esc(x.id)}" style="white-space:nowrap">В склад</button>`:""}
      </div></div>`;
    return `<tr class="rowlink" data-act="openUnit" data-id="${esc(x.id)}">
      <td><b class="mono">${esc(code)}</b>${luhnBad?' <span class="pill warn">Luhn!</span>':""}${x.imei2?`<span class="sub mono">IMEI2: ${esc(x.imei2)}</span>`:""}${x.imei&&x.serialNo?`<span class="sub mono">S/N: ${esc(x.serialNo)}</span>`:""}</td>
      <td><b>${esc(p.name||"—")}</b><div class="chips">${x.condition?`<span class="pill mute">${esc(x.condition)}</span>`:""}${uChips}</div></td>
      <td>${App.unitSt(x)}${x.lastRef?`<span class="sub">${esc(x.lastRef)} · ${App.dt(x.createdAt)}</span>`:""}</td>
      ${showCost?`<td class="n">${money(x.cost)}</td>`:""}
      <td class="n"><b>${money(App.unitPrice(x,p))}</b></td>
      <td class="n">${canMove?`<button type="button" class="btn sm ghost" data-act="unitTransfer" data-id="${esc(x.id)}" title="Переместить экземпляр на другой склад">⇄ Переместить</button>`:""}</td>
    </tr>`;
  }).join("");

  return `${warehouseSectionBridge("stock")}<div class="sgrid stock-products nar" data-nodirty data-stock-count="${list.length}"><div class="smain">
    <div class="card stock-tools-card"><div class="stock-tools">
      <div class="stock-tools-row" style="justify-content:space-between">
        <input id="unitRegQ" type="search" placeholder="IMEI, S/N, модель" value="${esc(u.unitQ||"")}" aria-label="Поиск по IMEI или серийному номеру" style="flex:1 1 260px">
        ${App.sel("unitRegWh",[["","Все склады"],...App.whOpts()],whF,'aria-label="Склад экземпляров"')}
        ${App.sel("unitRegCond",[["","Любое состояние"],["new","Только новые"],["used","Б/у и витрина"]],condF,'aria-label="Состояние"')}
        ${App.can("receive")?'<a class="btn pri sm" href="#receive">+ Принять по IMEI</a>':""}
        ${stockMode("units")}
      </div>
      <div class="stock-qchips">${stTabs.map(([k,lbl,n])=>`<button type="button" class="chip ${stF===k?"on":""}" data-act="unitStTab" data-id="${k}">${lbl} <b>${n}</b></button>`).join("")}</div>
    </div></div>
    ${stockSummary(list.length,list.filter(x=>x.status==="in_stock").length,totPrice,showCost?totCost:null)}
    ${mob?`<section class="card mlist">${rows||'<div class="empty">Экземпляров по выбранному фильтру нет. Оприходуйте устройства по IMEI в разделе «Приёмка».</div>'}</section>`
      :`<section class="card stock-table-card"><div class="tbl-wrap"><table class="stock-table unit-reg-table"><thead><tr><th>IMEI / Серийный №</th><th>Устройство и параметры</th><th>Статус и склад</th>${showCost?'<th class="n">Закупка</th>':""}<th class="n">Цена</th><th></th></tr></thead><tbody>${rows||`<tr><td colspan="${showCost?6:5}" class="empty">Экземпляров по выбранному фильтру нет. Оприходуйте устройства по IMEI в разделе «Приёмка».</td></tr>`}</tbody></table></div></section>`}
  </div></div>`;
}
ACT.unitStTab=st=>{App.ui.unitSt=st;App.render()};
ACT.unitTransfer=id=>{
  const u=App.byId("units",id);if(!u||u.status!=="in_stock")return;
  const p=App.byId("products",u.productId);if(!p)return;
  const dst=(App.whs().find(w=>w.id!==u.whId)||{}).id||u.whId;
  ACT.newDoc("transfer",{productId:p.id,name:p.name,qty:1,cost:num(u.cost||p.cost),newUnits:[],unitIds:[u.id],foundCodes:[]});
  if(D){D.whFrom=u.whId;D.whTo=dst;docEditor();}
};

/* ======================= МАССОВОЕ РЕДАКТИРОВАНИЕ ТОВАРОВ ======================= */
function roundRetailPrice(val,mode){
  const n=Math.max(0,num(val));
  if(!(n>0))return 0;
  if(mode==="10")return Math.round(n/10)*10;
  if(mode==="100")return Math.round(n/100)*100;
  if(mode==="90")return Math.max(90,Math.round((n-90)/100)*100+90);
  if(mode==="990")return Math.max(990,Math.round((n-990)/1000)*1000+990);
  return Math.round(n);
}

function calcBulkRowPrice(p,cfg){
  const mode=cfg.priceMode||"keep";
  if(mode==="keep")return {changed:false,price:num(p.price),note:""};
  const v=num(cfg.priceVal);
  const cur=num(p.price),cost=num(p.cost);
  const sup=App.offersFor?App.offersFor(p).find(o=>num(o.price)>0):null;
  const mkt=App.matchMarketForProduct?App.matchMarketForProduct(p,{newOnly:false}):null;
  const iph=mkt?.iphoriya,bestMkt=mkt?.bestMarket;
  let raw=null,note="";
  if(mode==="set"){
    raw=v;
  }else if(mode==="add_rub"){
    if(!(cur>0))return {changed:false,price:cur,skipped:"нет текущей цены"};
    raw=cur+v;
  }else if(mode==="add_pct"){
    if(!(cur>0))return {changed:false,price:cur,skipped:"нет текущей цены"};
    raw=cur*(1+v/100);
  }else if(mode==="iphoriya_eq"){
    if(!iph||!(num(iph.price)>0))return {changed:false,price:cur,skipped:"нет цены iPhoriya"};
    raw=num(iph.price);note="= iPhoriya";
  }else if(mode==="iphoriya_delta"){
    if(!iph||!(num(iph.price)>0))return {changed:false,price:cur,skipped:"нет цены iPhoriya"};
    raw=num(iph.price)+v;note=`iPhoriya ${v>=0?"+":""}${v}`;
  }else if(mode==="market_delta"){
    const ref=bestMkt||iph;
    if(!ref||!(num(ref.price)>0))return {changed:false,price:cur,skipped:"нет цены конкурентов"};
    raw=num(ref.price)+v;note=`${ref.shop} ${v>=0?"+":""}${v}`;
  }else if(mode==="cost_pct"){
    const base=cost>0?cost:(sup?num(sup.price):0);
    if(!(base>0))return {changed:false,price:cur,skipped:"нет закупки"};
    raw=base*(1+v/100);
  }else if(mode==="cost_rub"){
    const base=cost>0?cost:(sup?num(sup.price):0);
    if(!(base>0))return {changed:false,price:cur,skipped:"нет закупки"};
    raw=base+v;
  }else if(mode==="sup_rub"){
    if(!sup||!(num(sup.price)>0))return {changed:false,price:cur,skipped:"нет прайса поставщика"};
    raw=num(sup.price)+v;
  }
  if(raw==null||!isFinite(raw))return {changed:false,price:cur,skipped:"не применимо"};
  let next=roundRetailPrice(Math.max(0,raw),cfg.roundMode||"none");
  const stepUnit=cfg.roundMode==="990"?1000:cfg.roundMode==="100"||cfg.roundMode==="90"?100:0;
  if(stepUnit>0&&(mode==="iphoriya_delta"||mode==="market_delta"||mode==="add_rub")){
    const refBase=mode==="iphoriya_delta"?num(iph?.price):mode==="market_delta"?num((bestMkt||iph)?.price):cur;
    if(v<0&&next>=refBase&&next>stepUnit)next-=stepUnit;
    else if(v>0&&next<=refBase)next+=stepUnit;
  }
  const effFloor=cfg.floorCost?(cost>0?cost:(sup?num(sup.price):0)):0;
  let clamped=false;
  if(effFloor>0&&next<effFloor){
    next=Math.round(effFloor);
    clamped=true;
    note=(note?note+" · ":"")+"защита закупки";
  }
  return {changed:next!==Math.round(cur),price:next,note,clamped,iphPrice:iph?num(iph.price):null};
}

function readBulkConfig(){
  return {
    priceMode:App.val("bkPriceMode")||"keep",
    priceVal:App.val("bkPriceVal"),
    roundMode:App.val("bkRound")||"none",
    floorCost:App.checked("bkFloorCost"),
    costMode:App.val("bkCostMode")||"keep",
    costVal:App.val("bkCostVal"),
    catMode:App.val("bkCatMode")||"keep",
    catId:App.val("bkCatId"),
    brandMode:App.val("bkBrandMode")||"keep",
    brandVal:App.val("bkBrandVal"),
    minMode:App.val("bkMinMode")||"keep",
    minVal:App.val("bkMinVal"),
    warrMode:App.val("bkWarrMode")||"keep",
    warrVal:App.val("bkWarrVal"),
    siteMode:App.val("bkSiteMode")||"keep",
    avitoMode:App.val("bkAvitoMode")||"keep",
  };
}

function buildBulkPlan(products,cfg){
  const canPrice=App.can("price"),canCost=App.can("cost")&&canPrice,canStock=App.can("stock");
  const rows=[];
  for(const p of products){
    const patch={};
    let nextPrice=num(p.price),priceInfo={changed:false,price:nextPrice,note:""};
    if(canPrice&&cfg.priceMode!=="keep"){
      priceInfo=calcBulkRowPrice(p,cfg);
      if(priceInfo.changed){
        patch.price=priceInfo.price;
        nextPrice=priceInfo.price;
        if(num(p.oldPrice)>0&&num(p.oldPrice)<=nextPrice)patch.old_price=null;
      }
    }
    let nextCost=num(p.cost);
    if(canCost&&cfg.costMode!=="keep"){
      if(cfg.costMode==="set"&&cfg.costVal!==""&&num(cfg.costVal)>=0){
        const nc=App.kopeks(cfg.costVal)/100;
        if(nc!==App.kopeks(nextCost)/100){patch.cost=nc;nextCost=nc;}
      }else if(cfg.costMode==="from_sup"){
        const sup=App.offersFor?App.offersFor(p).find(o=>num(o.price)>0):null;
        if(sup&&App.kopeks(sup.price)/100!==App.kopeks(nextCost)/100){
          patch.cost=App.kopeks(sup.price)/100;nextCost=patch.cost;
        }
      }
    }
    if(canStock){
      if(cfg.catMode==="set"){
        const cid=cfg.catId||null;
        if((p.categoryId||null)!==cid)patch.category_id=cid;
      }
      if(cfg.brandMode==="set"){
        const br=cfg.brandVal.trim()||null;
        if((p.brand||null)!==br)patch.brand=br;
      }
      if(cfg.minMode==="set"&&cfg.minVal!==""&&num(cfg.minVal)>=0){
        const mq=Math.max(0,Math.trunc(num(cfg.minVal)));
        if(num(p.minQty)!==mq)patch.min_qty=mq;
      }
      if(cfg.warrMode==="set"&&cfg.warrVal!==""&&num(cfg.warrVal)>=0){
        const wm=Math.max(0,Math.trunc(num(cfg.warrVal)));
        if(num(p.warrantyMonths)!==wm)patch.warranty_months=wm;
      }
      if(cfg.siteMode==="on"&&!p.onSite)patch.on_site=true;
      if(cfg.siteMode==="off"&&p.onSite)patch.on_site=false;
      if(cfg.avitoMode==="on"&&!p.onAvito)patch.on_avito=true;
      if(cfg.avitoMode==="off"&&p.onAvito)patch.on_avito=false;
    }
    rows.push({p,patch,changed:Object.keys(patch).length>0,nextPrice,nextCost,priceInfo});
  }
  return rows;
}

ACT.bulkEditDlg=(preset,btn)=>{
  const ids=[...App.ui.tagPick].filter(id=>App.byId("products",id));
  if(!ids.length)return App.toast("Сначала отметьте товары галочками");
  ensureMarketLoaded(false);
  const products=ids.map(id=>App.byId("products",id)).filter(Boolean);
  const canPrice=App.can("price"),canCost=App.can("cost")&&canPrice,canStock=App.can("stock");
  const initPriceMode=preset==="iphoriya"?"iphoriya_eq":preset==="iphoriya_low"?"iphoriya_delta":"keep";
  const initPriceVal=preset==="iphoriya_low"?"-500":"";
  const curCat=App.cat(App.ui.sf?.cat);

  App.openModal(App.head(`Массовое редактирование · ${products.length} тов.`)+`
    <div class="bulk-modal" id="bulkEditRoot">
      <p class="muted" style="margin:0 0 10px">Заполните только те параметры, которые нужно поменять. Поля со значением «Не менять» останутся прежними.</p>
      ${canPrice?`<section class="bulk-sec">
        <h3 class="sub-h">1. Розничная цена и сверка с iPhoriya</h3>
        <div class="form">
          ${App.fld("bkPriceMode","Действие с ценой",App.sel("bkPriceMode",[
            ["keep","Не менять цену"],
            ["iphoriya_eq","Сравнять с iPhoriya"],
            ["iphoriya_delta","От цены iPhoriya ± ₽"],
            ["market_delta","От минимума рынка ± ₽"],
            ["add_rub","Сдвиг цены ± ₽"],
            ["add_pct","Сдвиг цены ± %"],
            ["set","Точная цена, ₽"],
            ...(App.can("cost")?[
              ["cost_pct","Закупка + %"],
              ["cost_rub","Закупка + ₽"],
              ["sup_rub","Поставщик + ₽"]
            ]:[])
          ],initPriceMode),"full")}
          <div class="fld" id="bkPriceValWrap" ${initPriceMode==="keep"||initPriceMode==="iphoriya_eq"?"hidden":""}>
            <label for="bkPriceVal" id="bkPriceValLbl">Значение</label>
            <input id="bkPriceVal" type="number" step="any" value="${esc(initPriceVal)}" placeholder="Например: -500 или 10">
          </div>
          ${App.fld("bkRound","Округление ценника",App.sel("bkRound",[
            ["none","Без округления (до 1 ₽)"],
            ["10","До 10 ₽"],
            ["100","До 100 ₽"],
            ["90","Красивая цена (…90 ₽)"],
            ["990","Красивая цена (…990 ₽)"]
          ],"10"))}
          ${App.can("cost")?`<div class="fld" style="justify-content:flex-end">${App.chk("bkFloorCost","Защита маржи: не опускать ниже закупки",true)}</div>`:""}
          ${canCost?`
            ${App.fld("bkCostMode","Закупочная цена в CRM",App.sel("bkCostMode",[
              ["keep","— Не менять закупку —"],
              ["from_sup","Заполнить лучшей ценой из прайса поставщика"],
              ["set","Установить единую закупку, ₽"]
            ],"keep"))}
            <div class="fld" id="bkCostValWrap" hidden>
              <label for="bkCostVal">Новая закупка, ₽</label>
              <input id="bkCostVal" type="number" min="0" step="1" placeholder="0">
            </div>
          `:""}
        </div>
      </section>`:""}

      ${canStock?`<section class="bulk-sec">
        <h3 class="sub-h">${canPrice?"2.":"1."} Категория, витрины (Сайт / Авито) и параметры</h3>
        <div class="form">
          ${App.fld("bkCatMode","Категория",App.sel("bkCatMode",[["keep","— Не менять —"],["set","Перенести в выбранную категорию"]],"keep"))}
          <div class="fld" id="bkCatIdWrap" hidden>
            <label for="bkCatId">Целевая категория</label>
            ${App.sel("bkCatId",App.catOpts(true),curCat?curCat.id:"")}
          </div>
          ${App.fld("bkSiteMode","Витрина сайта (icase52.ru)",App.sel("bkSiteMode",[["keep","— Не менять —"],["on","Выставить на сайт"],["off","Снять с сайта"]],"keep"))}
          ${App.fld("bkAvitoMode","Витрина Авито",App.sel("bkAvitoMode",[["keep","— Не менять —"],["on","Включить Авито"],["off","Выключить Авито"]],"keep"))}
          ${App.fld("bkBrandMode","Бренд",App.sel("bkBrandMode",[["keep","— Не менять —"],["set","Указать бренд"]],"keep"))}
          <div class="fld" id="bkBrandValWrap" hidden>
            <label for="bkBrandVal">Название бренда</label>
            <input id="bkBrandVal" type="text" placeholder="Apple">
          </div>
          ${App.fld("bkMinMode","Минимальный остаток",App.sel("bkMinMode",[["keep","— Не менять —"],["set","Задать мин. остаток (шт.)"]],"keep"))}
          <div class="fld" id="bkMinValWrap" hidden>
            <label for="bkMinVal">Мин. остаток, шт.</label>
            <input id="bkMinVal" type="number" min="0" step="1" value="1">
          </div>
          ${App.fld("bkWarrMode","Гарантия",App.sel("bkWarrMode",[["keep","— Не менять —"],["set","Задать срок гарантии (мес.)"]],"keep"))}
          <div class="fld" id="bkWarrValWrap" hidden>
            <label for="bkWarrVal">Гарантия, мес.</label>
            <input id="bkWarrVal" type="number" min="0" step="1" value="12">
          </div>
        </div>
      </section>`:""}

      <section class="bulk-preview" id="bulkPreviewBox"></section>
      <p class="hint bad" id="bulkErr" role="alert" hidden></p>
      <div class="acts">
        <button type="button" class="btn" data-act="close">Отмена</button>
        <button type="button" class="btn pri" id="bulkApplyBtn" data-act="bulkEditApply">Применить изменения</button>
      </div>
    </div>`,{wide:true,opener:btn});

  const syncVisibilityAndPreview=()=>{
    const root=document.getElementById("bulkEditRoot");if(!root)return;
    const cfg=readBulkConfig();
    const pvWrap=document.getElementById("bkPriceValWrap"),pvLbl=document.getElementById("bkPriceValLbl");
    if(pvWrap){
      const hideVal=cfg.priceMode==="keep"||cfg.priceMode==="iphoriya_eq";
      pvWrap.hidden=hideVal;
      if(pvLbl){
        const labels={
          iphoriya_delta:"Отклонение от iPhoriya, ₽ (минус — дешевле)",
          market_delta:"Отклонение от минимума рынка, ₽",
          add_rub:"Сдвиг цены, ₽ (напр. -1000 или 500)",
          add_pct:"Изменение цены, % (напр. -5 или 10)",
          set:"Новая цена продажи, ₽",
          cost_pct:"Наценка к закупке, %",
          cost_rub:"Наценка к закупке, ₽",
          sup_rub:"Наценка к прайсу поставщика, ₽"
        };
        pvLbl.textContent=labels[cfg.priceMode]||"Значение";
      }
    }
    const toggle=(wrapId,on)=>{const el=document.getElementById(wrapId);if(el)el.hidden=!on};
    toggle("bkCostValWrap",cfg.costMode==="set");
    toggle("bkCatIdWrap",cfg.catMode==="set");
    toggle("bkBrandValWrap",cfg.brandMode==="set");
    toggle("bkMinValWrap",cfg.minMode==="set");
    toggle("bkWarrValWrap",cfg.warrMode==="set");

    const plan=buildBulkPlan(products,cfg);
    const changed=plan.filter(r=>r.changed);
    const skipped=plan.filter(r=>r.priceInfo?.skipped);
    const clamped=plan.filter(r=>r.priceInfo?.clamped);
    const box=document.getElementById("bulkPreviewBox");
    const applyBtn=document.getElementById("bulkApplyBtn");
    if(applyBtn)applyBtn.textContent=changed.length?`Применить к ${changed.length} тов.`:"Применить изменения";
    if(!box)return;
    const mktLoading=App.marketCatalog?.loading&&(cfg.priceMode.startsWith("iphoriya")||cfg.priceMode==="market_delta");
    const sample=plan.slice(0,12);
    box.innerHTML=`<div class="bulk-prev-head">
        <b>Предпросмотр: обновится ${changed.length} из ${plan.length} поз.</b>
        ${mktLoading?'<span class="pill info">Загружаем цены iPhoriya…</span>':""}
        ${skipped.length?`<span class="pill warn">Пропущено по цене: ${skipped.length}</span>`:""}
        ${clamped.length?`<span class="pill info">Защита закупки: ${clamped.length}</span>`:""}
      </div>
      <div class="tbl-wrap"><table class="nostack bulk-prev-tbl"><thead><tr>
        <th>Товар</th>
        ${App.can("cost")?'<th class="n">Закупка</th>':""}
        <th class="n">iPhoriya</th>
        <th class="n">Было</th>
        <th class="n">Станет</th>
        <th>Статус</th>
      </tr></thead><tbody>
        ${sample.map(r=>{
          const mkt=App.matchMarketForProduct?App.matchMarketForProduct(r.p,{newOnly:false}):null;
          const iphP=mkt?.iphoriya?num(mkt.iphoriya.price):0;
          const diff=r.nextPrice-num(r.p.price);
          const otherChanges=Object.keys(r.patch).filter(k=>k!=="price"&&k!=="old_price");
          const statusTxt=r.priceInfo?.skipped?`<span class="muted">${esc(r.priceInfo.skipped)}</span>`
            :r.changed?`<span class="pill ${diff<0?"warn":"ok"}">${r.patch.price!==undefined?(diff>0?"+":"")+money(diff):""}${otherChanges.length?(r.patch.price!==undefined?" · ":"")+"параметры":""}</span>`
            :'<span class="muted">без изменений</span>';
          return `<tr>
            <td><b>${esc(r.p.name)}</b></td>
            ${App.can("cost")?`<td class="n num">${r.nextCost>0?money(r.nextCost):"—"}</td>`:""}
            <td class="n num">${iphP>0?money(iphP):'<span class="muted">—</span>'}</td>
            <td class="n num">${money(r.p.price)}</td>
            <td class="n num"><b>${money(r.nextPrice)}</b></td>
            <td>${statusTxt}</td>
          </tr>`;
        }).join("")}
      </tbody></table></div>
      ${plan.length>sample.length?`<small class="muted">Показаны первые ${sample.length} из ${plan.length} выбранных товаров.</small>`:""}`;
  };
  App.ui._bulkPreviewUpdate=syncVisibilityAndPreview;
  document.getElementById("bulkEditRoot")?.addEventListener("input",syncVisibilityAndPreview);
  document.getElementById("bulkEditRoot")?.addEventListener("change",syncVisibilityAndPreview);
  syncVisibilityAndPreview();
};

ACT.bulkEditApply=async(_,btn)=>{
  if(btn.disabled)return;
  const errEl=document.getElementById("bulkErr");
  if(errEl)errEl.hidden=true;
  const ids=[...App.ui.tagPick].filter(id=>App.byId("products",id));
  if(!ids.length)return App.toast("Товары не выбраны");
  const cfg=readBulkConfig();
  const needsNum=!["keep","iphoriya_eq"].includes(cfg.priceMode);
  if(needsNum&&(cfg.priceVal===""||!isFinite(num(cfg.priceVal)))){
    if(errEl){errEl.textContent="Укажите числовое значение для расчёта цены";errEl.hidden=false;}
    document.getElementById("bkPriceVal")?.focus();
    return;
  }
  if(cfg.priceMode==="set"&&num(cfg.priceVal)<0){
    if(errEl){errEl.textContent="Цена не может быть отрицательной";errEl.hidden=false;}
    document.getElementById("bkPriceVal")?.focus();
    return;
  }
  const products=ids.map(id=>App.byId("products",id)).filter(Boolean);
  const plan=buildBulkPlan(products,cfg).filter(r=>r.changed);
  if(!plan.length){
    if(errEl){errEl.textContent="Нет изменений для применения — выберите параметры или проверьте условия";errEl.hidden=false;}
    return;
  }
  btn.disabled=true;
  const origText=btn.textContent;
  btn.textContent="Сохраняем…";
  try{
    // Проверяем, одинаковый ли patch у всех строк (тогда обновляем одним запросом updateMany)
    const firstJson=JSON.stringify(plan[0].patch);
    const samePatch=plan.length>1&&plan.every(r=>JSON.stringify(r.patch)===firstJson);
    if(samePatch&&App.api.updateMany){
      await App.api.updateMany("products",plan.map(r=>r.p.id),plan[0].patch);
    }else{
      const updFn=App.api.updateSilent||App.api.update;
      for(let i=0;i<plan.length;i+=8){
        const chunk=plan.slice(i,i+8);
        await Promise.all(chunk.map(r=>updFn("products",r.p.id,r.patch)));
      }
    }
    await App.api.audit("Массовое изменение товаров",`Обновлено: ${plan.length} шт.`,cfg.priceMode!=="keep"?`Режим цены: ${cfg.priceMode}`:"Обновление параметров");
    await App.reload(["products"]);
    App.ui.tagPick.clear();
    App.ui._bulkPreviewUpdate=null;
    App.closeModal();
    App.render();
    App.toast(`Обновлено товаров: ${plan.length}`);
  }catch(e){
    btn.disabled=false;
    btn.textContent=origText;
    App.toast(e.message);
  }
};

ACT.bulkArchiveGo=async(_,btn)=>{
  if(btn.disabled)return;
  const ids=[...App.ui.tagPick].filter(id=>App.byId("products",id));
  if(!ids.length)return;
  const toUnarchive=Boolean(App.ui.sf?.arch);
  const eligible=[],blocked=[];
  for(const id of ids){
    const p=App.byId("products",id);
    if(!p)continue;
    if(!toUnarchive&&App.qtyTotal(p)>0)blocked.push(p);
    else eligible.push(p);
  }
  if(!eligible.length){
    return App.toast("В архив можно убрать только товары с нулевым остатком (сначала спишите или переместите остаток)");
  }
  if(!App.confirm2(btn,`${toUnarchive?"Вернуть из архива":"Отправить в архив"} ${eligible.length} тов.? Нажмите ещё раз`))return;
  btn.disabled=true;
  try{
    if(App.api.updateMany){
      await App.api.updateMany("products",eligible.map(p=>p.id),{is_archived:!toUnarchive});
    }else{
      for(const p of eligible)await App.api.update("products",p.id,{is_archived:!toUnarchive});
    }
    await App.reload(["products"]);
    App.ui.tagPick.clear();
    App.render();
    App.toast(`${toUnarchive?"Возвращено из архива":"Отправлено в архив"}: ${eligible.length}`+(blocked.length?` · пропущено с остатком: ${blocked.length}`:""));
  }catch(e){
    btn.disabled=false;
    App.toast(e.message);
  }
};

/* ---------- Быстрое изменение цены / витрины в 1 клик (✎ в строке) ---------- */
ACT.quickPrice=(id,btn)=>{
  const p=App.byId("products",id);if(!p)return;
  ensureMarketLoaded(false);
  const canPrice=App.can("price"),canCost=App.can("cost")&&canPrice,canStock=App.can("stock");
  const drawMarketBox=()=>{
    const box=document.getElementById("qpMarketBox");if(!box)return;
    const curPrice=num(App.val("qpPrice")||p.price);
    const curCost=canCost?num(App.val("qpCost")||p.cost):num(p.cost);
    const draft=Object.assign({},p,{price:curPrice,cost:curCost});
    const sup=App.offersFor?App.offersFor(draft).find(o=>num(o.price)>0):null;
    const mkt=App.matchMarketForProduct?App.matchMarketForProduct(draft,{newOnly:false}):null;
    const iph=mkt?.iphoriya,adv=mkt?.advice;
    const effCost=curCost>0?curCost:(sup?num(sup.price):0);
    const margin=curPrice>0&&effCost>0?curPrice-effCost:null;
    box.innerHTML=`<div class="pintel-card compact">
      <div class="pintel-metrics">
        ${App.can("cost")?`<div class="pintel-box"><span>Закупка / поставщик</span><div class="pintel-val"><b class="num">${curCost>0?money(curCost):"—"}</b></div>${sup?`<small>${esc((App.byId("suppliers",sup.supplierId)||{}).name||"Прайс")}: ${money(sup.price)}</small>`:""}</div>`:""}
        <div class="pintel-box pintel-iph"><span>iPhoriya</span><div class="pintel-val"><b class="num">${iph?money(iph.price):App.marketCatalog?.loading?"загрузка…":"не найдено"}</b></div>${iph?`<small>${iph.inStock?"в наличии":"нет в наличии"}</small>`:""}</div>
        ${App.can("cost")?`<div class="pintel-box"><span>Маржа</span><div class="pintel-val"><b class="num ${margin!=null&&margin<0?"bad":""}">${margin!=null?(margin>=0?"+":"")+money(margin):"—"}</b></div>${margin!=null&&effCost>0?`<small>${Math.round(margin/effCost*100)}%</small>`:""}</div>`:""}
      </div>
      ${canPrice&&adv?`<div class="pintel-acts">
        <span class="pintel-head">${esc(adv.headline)}</span>
        <div class="row-f wrap">
          <button type="button" class="btn sm ${adv.suggestAction==="lower"?"pri":""}" data-act="qpSetPrice" data-id="${adv.lowerPrice}">↓ Опустить (${money(adv.lowerPrice)})</button>
          <button type="button" class="btn sm ${adv.suggestAction==="equal"?"pri":""}" data-act="qpSetPrice" data-id="${adv.equalPrice}">= Сравнять (${money(adv.equalPrice)})</button>
          <button type="button" class="btn sm ${adv.suggestAction==="raise"?"pri":""}" data-act="qpSetPrice" data-id="${adv.raisePrice}">↑ Поднять (${money(adv.raisePrice)})</button>
        </div>
      </div>`:""}
    </div>`;
  };
  App.ui._qpUpdate=drawMarketBox;
  App.openModal(App.head("Быстрая правка товара")+`
    <p style="margin:0 0 8px"><b>${esc(p.name)}</b> <span class="pill mute">остаток ${App.qtyTotal(p)} шт.</span></p>
    <div id="qpMarketBox"></div>
    <div class="form" style="margin-top:10px">
      ${App.fld("qpPrice","Цена продажи, ₽",App.inp("qpPrice",p.price||0,"number","",canPrice?"":"disabled"))}
      ${canCost?App.fld("qpCost","Закупка, ₽",App.inp("qpCost",p.cost||0,"number","")):""}
      ${canStock?`<div class="fld full"><label>Витрины</label><div class="chips">${App.chk("qpSite","Выставлен на сайте",p.onSite)}${App.chk("qpAvito","Выставлен на Авито",p.onAvito)}</div></div>`:""}
    </div>
    <div class="acts">
      <button type="button" class="btn ghost" data-act="openProduct" data-id="${esc(p.id)}">Полная карточка</button>
      <button type="button" class="btn" data-act="close">Отмена</button>
      <button type="button" class="btn pri" data-act="quickPriceSave" data-id="${esc(p.id)}">Сохранить</button>
    </div>`,{opener:btn});
  drawMarketBox();
  ["qpPrice","qpCost"].forEach(fid=>{const el=document.getElementById(fid);if(el)el.addEventListener("input",drawMarketBox)});
};
ACT.qpSetPrice=val=>{
  const el=document.getElementById("qpPrice");
  if(!el||el.disabled)return;
  el.value=String(App.kopeks(val)/100);
  el.dispatchEvent(new Event("input",{bubbles:true}));
};
ACT.quickPriceSave=async(id,btn)=>{
  const p=App.byId("products",id);if(!p||btn.disabled)return;
  const patch={};
  if(App.can("price")&&document.getElementById("qpPrice")){
    patch.price=num(App.val("qpPrice"));
    if(num(p.oldPrice)>0&&num(p.oldPrice)<=patch.price)patch.old_price=null;
  }
  if(App.can("cost")&&App.can("price")&&document.getElementById("qpCost"))patch.cost=num(App.val("qpCost"));
  if(App.can("stock")&&document.getElementById("qpSite")){
    patch.on_site=App.checked("qpSite");
    patch.on_avito=App.checked("qpAvito");
  }
  btn.disabled=true;
  try{
    await App.api.update("products",id,patch);
    await App.reload(["products"]);
    App.ui._qpUpdate=null;
    App.closeModal();
    App.render();
    App.toast("Товар обновлён");
  }catch(e){btn.disabled=false;App.toast(e.message)}
};

/* ======================= РАЗДЕЛ «АНАЛИЗ ЦЕН» (ЗАКУПКА vs ПОСТАВЩИКИ vs МЫ vs iPHORIYA) ======================= */
function buildPriceAnalysisRows(){
  const prods=S.products.filter(p=>!p.archived);
  return prods.map(p=>{
    const qty=App.qtyTotal(p);
    const cost=num(p.cost);
    const price=num(p.price);
    const supOffers=App.offersFor?App.offersFor(p).filter(o=>num(o.price)>0):[];
    const bestSup=supOffers[0]||null;
    const supName=bestSup?(App.byId("suppliers",bestSup.supplierId)||{}).name||"Поставщик":"";
    const mkt=App.matchMarketForProduct?App.matchMarketForProduct(p,{newOnly:true}):null;
    const iph=mkt?.iphoriya||null;
    const bestOther=mkt?.bestOther||null;
    const bestMarket=mkt?.bestMarket||null;
    const effCost=cost>0?cost:(bestSup?num(bestSup.price):0);
    const margin=price>0&&effCost>0?price-effCost:null;
    const marginPct=margin!=null&&effCost>0?Math.round(margin/effCost*100):null;
    const refOffer=(iph&&iph.inStock?iph:null)||iph||bestMarket;
    const diffIph=price>0&&iph&&num(iph.price)>0?price-num(iph.price):null;
    const diffRef=price>0&&refOffer&&num(refOffer.price)>0?price-num(refOffer.price):null;
    const hasComparable=Boolean(iph||bestMarket||bestSup);
    return {
      p,qty,cost,price,effCost,margin,marginPct,
      bestSup,supName,supCount:supOffers.length,
      mkt,iph,bestOther,bestMarket,
      diffIph,diffRef,hasComparable,
      advice:mkt?.advice||null
    };
  });
}

function renderPriceAnalysisContent(embeddedInStock){
  ensureMarketLoaded(false);
  const u=App.ui,mob=isNarrow();
  const canPrice=App.can("price"),canRefresh=App.can("reports");
  const mktCat=App.marketCatalog||{};
  const allRows=buildPriceAnalysisRows();

  // KPI по всему активному каталогу
  const withIph=allRows.filter(r=>r.iph&&num(r.iph.price)>0);
  const withSup=allRows.filter(r=>r.bestSup);
  const higherIph=withIph.filter(r=>r.diffIph!=null&&r.diffIph>500);
  const lowerIph=withIph.filter(r=>r.diffIph!=null&&r.diffIph<-500);
  const lowMargin=allRows.filter(r=>r.hasComparable&&r.margin!=null&&(r.margin<0||(r.marginPct!=null&&r.marginPct<5)));

  // Фильтрация
  const q=(u.paQ||"").trim().toLowerCase(),words=q?q.split(/\s+/):[];
  let list=allRows.filter(r=>{
    if(u.paCat&&!App.inCat(r.p,u.paCat))return false;
    if(u.paStock==="in"&&r.qty<=0)return false;
    if(u.paStock==="out"&&r.qty>0)return false;
    if(u.paFilter==="comparable"&&!r.hasComparable)return false;
    if(u.paFilter==="iphoriya"&&!(r.iph&&num(r.iph.price)>0))return false;
    if(u.paFilter==="higher"&&!(r.diffIph!=null&&r.diffIph>500))return false;
    if(u.paFilter==="lower"&&!(r.diffIph!=null&&r.diffIph<-500))return false;
    if(u.paFilter==="supplier"&&!r.bestSup)return false;
    if(u.paFilter==="low_margin"&&!(r.margin!=null&&(r.margin<0||(r.marginPct!=null&&r.marginPct<5))))return false;
    if(words.length){
      const hay=[r.p.name,r.p.model,r.p.memory,r.p.color,r.p.sku,r.p.barcode,App.catName(r.p),r.supName].filter(Boolean).join(" ").toLowerCase();
      if(!words.every(w=>hay.includes(w)))return false;
    }
    return true;
  });

  // Если фильтр "comparable" пуст (например, цены ещё не собраны и прайсов нет), мягко показываем подсказку
  list.sort((a,b)=>{
    if(u.paSort==="diff_desc")return (b.diffIph??b.diffRef??-1e9)-(a.diffIph??a.diffRef??-1e9)||App.coll(a.p.name,b.p.name);
    if(u.paSort==="diff_asc")return (a.diffIph??a.diffRef??1e9)-(b.diffIph??b.diffRef??1e9)||App.coll(a.p.name,b.p.name);
    if(u.paSort==="margin_asc")return (a.margin??1e9)-(b.margin??1e9)||App.coll(a.p.name,b.p.name);
    if(u.paSort==="price_desc")return b.price-a.price||App.coll(a.p.name,b.p.name);
    if(u.paSort==="qty_desc")return b.qty-a.qty||App.coll(a.p.name,b.p.name);
    return App.coll(a.p.name,b.p.name);
  });

  const shown=list.slice(0,250);
  App.ui.stockShown=shown.map(r=>r.p.id);
  App.ui.stockFilteredIds=list.map(r=>r.p.id);
  const allPicked=shown.length>0&&shown.every(r=>App.ui.tagPick.has(r.p.id));

  const filterChips=[
    ["comparable","Сравнимые",allRows.filter(r=>r.hasComparable).length],
    ["iphoriya","Есть у iPhoriya",withIph.length],
    ["higher","Мы дороже iPhoriya",higherIph.length],
    ["lower","Мы дешевле iPhoriya",lowerIph.length],
    ["supplier","Есть прайс поставщика",withSup.length],
    ["low_margin","Низкая маржа / минус",lowMargin.length],
    ["all","Весь каталог",allRows.length]
  ];

  const kpis=`<div class="tiles pa-kpis">
    <div class="tile"><span>Сопоставлено с iPhoriya</span><b class="num">${withIph.length}</b><small>${mktCat.loading?"Загружаем срез конкурентов…":mktCat.sourceAt?`Срез: ${App.dtt(mktCat.sourceAt)}`:"Срез ещё не собран"}</small></div>
    <div class="tile"><span>Мы дороже iPhoriya</span><b class="num ${higherIph.length?"warn-txt":""}">${higherIph.length} поз.</b><small>${higherIph.length?"Рекомендуется опустить или сравнять":"Завышенных позиций нет"}</small></div>
    <div class="tile"><span>Мы дешевле iPhoriya</span><b class="num ${lowerIph.length?"ok-txt":""}">${lowerIph.length} поз.</b><small>${lowerIph.length?"Есть запас поднять розницу":"Все цены в рынке"}</small></div>
    <div class="tile"><span>Прайсы поставщиков</span><b class="num">${withSup.length} поз.</b><small>${lowMargin.length?`Низкая маржа (<5%): ${lowMargin.length} поз.`:"Убыточных позиций нет"}</small></div>
  </div>`;

  const renderQuickBtns=r=>{
    if(!canPrice)return "";
    const adv=r.advice;
    if(!adv)return `<button type="button" class="btn sm ghost" data-act="quickPrice" data-id="${esc(r.p.id)}" title="Изменить цену">✎ Цена</button>`;
    return `<div class="pa-row-acts">
      <button type="button" class="btn sm ${adv.suggestAction==="lower"?"pri":""}" data-act="paQuickSet" data-id="${esc(r.p.id)}|${adv.lowerPrice}" title="Опустить до ${money(adv.lowerPrice)}">↓ ${money(adv.lowerPrice)}</button>
      <button type="button" class="btn sm ${adv.suggestAction==="equal"?"pri":""}" data-act="paQuickSet" data-id="${esc(r.p.id)}|${adv.equalPrice}" title="Сравнять с ${esc(adv.refShop)}: ${money(adv.equalPrice)}">= Сравнять</button>
      <button type="button" class="btn sm ${adv.suggestAction==="raise"?"pri":""}" data-act="paQuickSet" data-id="${esc(r.p.id)}|${adv.raisePrice}" title="Поднять до ${money(adv.raisePrice)}">↑ ${money(adv.raisePrice)}</button>
      <button type="button" class="btn sm ghost" data-act="quickPrice" data-id="${esc(r.p.id)}" title="Указать свою цену" aria-label="Указать свою цену">✎</button>
    </div>`;
  };

  const renderDiffBadge=r=>{
    if(r.diffIph!=null){
      if(Math.abs(r.diffIph)<=500)return `<span class="pill ok">В рынке (${r.diffIph===0?"0 ₽":(r.diffIph>0?"+":"")+money(r.diffIph)})</span>`;
      if(r.diffIph>0)return `<span class="pill warn">Дороже на +${money(r.diffIph)}</span>`;
      return `<span class="pill info">Дешевле на ${money(r.diffIph)}</span>`;
    }
    if(r.diffRef!=null){
      const sh=r.bestMarket?.shop||"рынка";
      return `<span class="pill ${r.diffRef>500?"warn":"ok"}">${r.diffRef>0?"+":""}${money(r.diffRef)} к ${esc(sh)}</span>`;
    }
    return '<span class="muted">нет у конкурентов</span>';
  };

  const emptyState=`<div class="empty pa-empty">
    <b>${mktCat.loading?"Загружаем цены конкурентов…":!mktCat.sourceAt&&!S.sprices.length?"Цены конкурентов и прайсы поставщиков ещё не загружены":"По выбранному фильтру товаров не найдено"}</b>
    <p class="muted">${!mktCat.sourceAt?"Нажмите «Обновить цены конкурентов», чтобы собрать свежий прайс iPhoriya и других магазинов, или переключите фильтр на «Весь каталог».":"Попробуйте сбросить поиск или выбрать вкладку «Весь каталог»."}</p>
    <div class="row-f wrap" style="justify-content:center;margin-top:8px">
      ${canRefresh&&!mktCat.sourceAt?`<button type="button" class="btn pri" data-act="paRefreshMarket" ${u.paRefreshing?"disabled":""}>${u.paRefreshing?"Собираем цены…":"Обновить цены конкурентов"}</button>`:""}
      ${u.paFilter!=="all"?'<button type="button" class="btn" data-act="paFilter" data-id="all">Показать весь каталог</button>':""}
      ${App.can("stock")?'<button type="button" class="btn" data-act="spImport">Загрузить прайс поставщика</button>':""}
    </div>
  </div>`;

  const bodyHtml=mob
    ?`<section class="card mlist">
        ${shown.length?`<div class="stock-mob-head"><label class="chk"><input type="checkbox" data-act="tagPickAll" ${allPicked?"checked":""}> <span>Выбрать все (${shown.length})</span></label></div>`:""}
        ${shown.map(r=>{
          const picked=App.ui.tagPick.has(r.p.id);
          return `<div class="pa-mcard${picked?" is-picked":""}">
            <div class="pa-mcard-top">
              <input type="checkbox" data-act="tagPick" data-id="${esc(r.p.id)}" aria-label="Выбрать товар" ${picked?"checked":""}>
              <button type="button" class="pa-mcard-title" data-act="openProduct" data-id="${esc(r.p.id)}">
                <b>${esc(r.p.name)}</b>
                <small>${esc(App.cat(r.p.categoryId)?.name||"Без категории")} · остаток ${r.qty} шт.</small>
              </button>
              ${renderDiffBadge(r)}
            </div>
            <div class="pa-mcard-grid">
              <div><span>Наша закупка</span><b class="num">${r.cost>0?money(r.cost):"—"}</b></div>
              <div><span>Поставщик</span><b class="num">${r.bestSup?money(r.bestSup.price):"—"}</b>${r.supName?`<small>${esc(r.supName)}</small>`:""}</div>
              <div><span>Наша цена</span><b class="num">${money(r.price)}</b>${r.margin!=null?`<small class="${r.margin<0?"bad":"ok"}">маржа ${r.margin>=0?"+":""}${money(r.margin)}</small>`:""}</div>
              <div><span>iPhoriya</span><b class="num">${r.iph?money(r.iph.price):"—"}</b>${r.bestOther?`<small>мин. ${money(r.bestOther.price)}</small>`:""}</div>
            </div>
            ${renderQuickBtns(r)}
          </div>`;
        }).join("")||emptyState}
      </section>`
    :`<section class="card stock-table-card">
        ${shown.length?`<div class="tbl-wrap"><table class="stock-table pa-table nostack"><thead><tr>
          <th class="tagsel"><input type="checkbox" data-act="tagPickAll" aria-label="Выбрать все строки" ${allPicked?"checked":""}></th>
          <th class="pa-col-name">Товар и остаток</th>
          <th class="n pa-col-cost">Наша закупка</th>
          <th class="n pa-col-sup">Цена поставщика</th>
          <th class="n pa-col-our">Цена у нас (маржа)</th>
          <th class="n pa-col-iph">Цена iPhoriya / рынок</th>
          <th class="pa-col-act">Разница и действия</th>
        </tr></thead><tbody>
          ${shown.map(r=>{
            const picked=App.ui.tagPick.has(r.p.id);
            const supDiff=r.bestSup&&r.cost>0?num(r.bestSup.price)-r.cost:null;
            return `<tr class="${picked?"is-picked":""}">
              <td class="tagsel"><input type="checkbox" data-act="tagPick" data-id="${esc(r.p.id)}" aria-label="Выбрать товар" ${picked?"checked":""}></td>
              <td class="pa-col-name">
                <button type="button" class="pa-prod-link" data-act="openProduct" data-id="${esc(r.p.id)}"><b>${esc(r.p.name)}</b></button>
                <div class="chips" style="margin-top:3px">
                  <span class="pill ${r.qty>0?"ok":"mute"}">${r.qty} шт.</span>
                  <span class="pill mute">${esc(App.cat(r.p.categoryId)?.name||"Без категории")}</span>
                  ${r.mkt&&!r.mkt.exactColor?'<span class="pill warn" title="У iPhoriya найден другой цвет этой модели">ориентир по модели</span>':""}
                </div>
              </td>
              <td class="n num pa-col-cost">
                <b>${r.cost>0?money(r.cost):'<span class="muted">—</span>'}</b>
              </td>
              <td class="n num pa-col-sup">
                ${r.bestSup
                  ?`<button type="button" class="pa-sup-btn" data-act="spOpen" data-id="${r.bestSup.id}">
                      <b>${money(r.bestSup.price)}</b>
                      <small>${esc(r.supName)}${r.supCount>1?` (+${r.supCount-1})`:""}</small>
                      ${supDiff!=null&&supDiff!==0?`<small class="${supDiff<0?"ok":"muted"}">${supDiff<0?"дешевле на "+money(-supDiff):"+"+money(supDiff)+" к закупке"}</small>`:""}
                    </button>`
                  :'<span class="muted">нет прайса</span>'}
              </td>
              <td class="n num pa-col-our">
                <b>${money(r.price)}</b>
                ${r.margin!=null
                  ?`<small class="pa-margin ${r.margin<0?"bad":r.marginPct<5?"warn":"ok"}">${r.margin>=0?"+":""}${money(r.margin)} (${r.marginPct}%)</small>`
                  :'<small class="muted">маржа не расч.</small>'}
              </td>
              <td class="n num pa-col-iph">
                ${r.iph
                  ?`<div><b class="pa-iph-price">${money(r.iph.price)}</b> <span class="pill ${r.iph.inStock?"ok":"mute"}">${r.iph.inStock?"iPhoriya":"нет"}</span></div>`
                  :'<div><span class="muted">iPhoriya: —</span></div>'}
                ${r.bestOther
                  ?`<small class="muted">другие от ${money(r.bestOther.price)} (${esc(r.bestOther.shop)})</small>`
                  :r.mkt?.variantLabel?`<small class="muted">${esc([r.mkt.item?.memory,r.mkt.item?.variant,r.mkt.item?.color].filter(Boolean).join(" · "))}</small>`:""}
              </td>
              <td class="pa-col-act">
                <div class="pa-diff-row">${renderDiffBadge(r)}</div>
                ${renderQuickBtns(r)}
              </td>
            </tr>`;
          }).join("")}
        </tbody></table></div>`:emptyState}
      </section>`;

  return `${warehouseSectionBridge(embeddedInStock?"stock":"pricing")}
    <div class="pa-wrap" data-nodirty data-stock-count="${list.length}">
      ${kpis}
      <div class="card stock-tools-card">
        <div class="stock-tools">
          <div class="stock-tools-top">
            <input id="paSearchQ" type="search" placeholder="Модель, память, артикул" value="${esc(u.paQ||"")}" aria-label="Поиск в анализе цен">
            ${embeddedInStock?stockMode("pricing"):""}
          </div>
          <div class="stock-tools-row">
            ${App.sel("paCatSel",[["","Все категории"],...App.catOpts(false)],u.paCat,'aria-label="Категория"')}
            ${App.sel("paStockSel",[["all","Любой остаток"],["in","В наличии у нас"],["out","Нет у нас (0 шт.)"]],u.paStock,'aria-label="Наличие у нас"')}
            ${App.sel("paSortSel",[
              ["diff_desc","Дороже iPhoriya"],
              ["diff_asc","Дешевле iPhoriya"],
              ["margin_asc","Низкая маржа"],
              ["qty_desc","По остатку ↓"],
              ["price_desc","По цене ↓"],
              ["name","По названию"]
            ],u.paSort,'aria-label="Сортировка анализа цен"')}
            ${canPrice&&withIph.length?`<button type="button" class="btn sm" data-act="paSelectOverpriced">Выбрать где мы дороже (${higherIph.length})</button>`:""}
            ${canRefresh?`<button type="button" class="btn sm" data-act="paRefreshMarket" ${u.paRefreshing?"disabled":""}>${u.paRefreshing?"Собираем…":"↻ Обновить iPhoriya"}</button>`:""}
          </div>
          <div class="stock-qchips">
            ${filterChips.map(([k,lbl,n])=>`<button type="button" class="chip ${u.paFilter===k?"on":""}" data-act="paFilter" data-id="${k}">${lbl} <b>${n}</b></button>`).join("")}
          </div>
        </div>
      </div>
      ${bodyHtml}
      ${stockPickBarHtml(list.length)}
    </div>`;
}

function bindPriceAnalysisControls(){
  const pq=$("#paSearchQ");
  if(pq){
    pq.addEventListener("input",()=>{
      App.ui.paQ=pq.value;
      const pos=pq.selectionStart;
      App.render();
      const el=$("#paSearchQ");
      if(el){el.focus({preventScroll:true});try{el.setSelectionRange(pos,pos)}catch(e){}}
    });
  }
  const pc=$("#paCatSel");if(pc)pc.addEventListener("change",()=>{App.ui.paCat=pc.value;App.render()});
  const ps=$("#paStockSel");if(ps)ps.addEventListener("change",()=>{App.ui.paStock=ps.value;App.render()});
  const so=$("#paSortSel");if(so)so.addEventListener("change",()=>{App.ui.paSort=so.value;App.render()});
}

ACT.paFilter=id=>{App.ui.paFilter=id||"comparable";App.render()};
ACT.paSelectOverpriced=()=>{
  const rows=buildPriceAnalysisRows().filter(r=>r.diffIph!=null&&r.diffIph>500);
  if(!rows.length)return App.toast("Нет товаров, где наша цена выше iPhoriya более чем на 500 ₽");
  App.ui.tagPick.clear();
  rows.forEach(r=>App.ui.tagPick.add(r.p.id));
  App.ui.paFilter="higher";
  App.render();
  App.toast(`Выбрано позиций дороже iPhoriya: ${rows.length}`);
};
ACT.paQuickSet=async(arg,btn)=>{
  if(!App.can("price")||btn.disabled)return;
  const [pid,rawPrice]=String(arg||"").split("|");
  const p=App.byId("products",pid);
  const nextPrice=App.kopeks(rawPrice)/100;
  if(!p||!(nextPrice>0))return;
  const cost=num(p.cost);
  if(cost>0&&nextPrice<cost&&!App.can("belowCost")){
    return App.toast("Новая цена ниже закупки — требуется право управляющего");
  }
  btn.disabled=true;
  try{
    const patch={price:nextPrice};
    if(num(p.oldPrice)>0&&num(p.oldPrice)<=nextPrice)patch.old_price=null;
    await App.api.update("products",pid,patch);
    await App.reload(["products"]);
    App.render();
    App.toast(`«${p.name}» → ${money(nextPrice)}`);
  }catch(e){btn.disabled=false;App.toast(e.message)}
};
ACT.paRefreshMarket=async(_,btn)=>{
  if(App.ui.paRefreshing||!App.can("reports"))return;
  App.ui.paRefreshing=true;
  if(btn){btn.disabled=true;btn.textContent="Собираем цены…";}
  try{
    const r=await App.api.invoke("market-refresh",{});
    if(App.invalidateMarketCatalog)App.invalidateMarketCatalog();
    await App.ensureMarketCatalog?.({force:true});
    App.toast(r?.updated?`Цены обновлены (источников: ${r.updated})`:"Срез цен проверен");
  }catch(e){
    App.toast("Не удалось обновить цены: "+(e?.message||"попробуйте позже"));
  }finally{
    App.ui.paRefreshing=false;
    App.render();
  }
};

VIEWS.pricing={
  ownSearch:true,
  deps:["products","categories","warehouses","suppliers","sprices"],
  actions:()=>(App.can("stock")?'<button class="btn" data-act="spImport">Загрузить прайс поставщика</button>':"")
    +'<a class="btn" href="#market">Все конкуренты</a>'
    +(App.can("price")?'<button class="btn pri" data-act="bulkEditMenuHint">Массовая переоценка</button>':""),
  render(){return renderPriceAnalysisContent(false)},
  after(){bindPriceAnalysisControls()}
};

// The service workspace never reuses retail filters, selection, or product detail actions.
let serviceQuery="",servicePoint="",availableOnly=false,serviceLimit=60;
function serviceResults(){
  const wh=App.serviceWh();
  if(!wh)return "";
  const accept=p=>App.servicePart(p,wh)&&(!availableOnly||App.qtyIn(p,wh)>0);
  const rows=serviceQuery.trim()?App.searchProducts(serviceQuery,{wh,accept,limit:serviceLimit+1}):
    S.products.filter(accept).sort((a,b)=>App.coll(a.name,b.name));
  if(!rows.length)return `<div class="empty">${serviceQuery.trim()?"Запчасть не найдена. Проверьте название или код.":availableOnly?"Нет запчастей в наличии.":"Пока нет запчастей. Оформите поступление или перемещение на этот склад в CRM."}</div>`;
  return rows.slice(0,serviceLimit).map(p=>{
    const qty=App.qtyIn(p,wh);
    return `<button class="service-part" data-act="rdStock" data-id="${esc(p.id)}">
      <span><strong>${esc(p.name)}</strong><small>${esc([p.sku,p.barcode].filter(Boolean).join(" · "))}</small></span>
      <span><b>${money(p.price)}</b><small class="${qty?"":"badc"}">${qty?qty+" шт.":"Нет в наличии"}</small></span>
    </button>`;
  }).join("")+(rows.length>serviceLimit?'<button class="btn wide" data-act="serviceMore">Показать ещё</button>':"");
}
function serviceStock(){
  const wh=App.serviceWh();
  if(wh!==servicePoint){servicePoint=wh;serviceQuery="";availableOnly=false;serviceLimit=60}
  if(!wh)return '<section class="card empty">Для этой точки не настроен склад сервиса. Обратитесь к управляющему.</section>';
  const target=App.workflowPilot?.()?"inventory":"crm";
  const manage=App.can("stock")&&App.wsAllowed(target);
  return `<section class="card service-stock" data-nodirty>
    <div class="card-h"><h2>${esc(App.whName(wh))}</h2>
      ${manage?`<button class="btn sm" data-act="serviceDoc" data-id="transfer">Переместить из магазина</button>
        <button class="btn sm" data-act="serviceDoc" data-id="back">Вернуть в магазин</button>
        <button class="btn pri sm" data-act="serviceDoc" data-id="in">Приход запчастей</button>`:""}
    </div>
    <div class="service-find">
      <input type="search" id="serviceStockQ" autocomplete="off" value="${esc(serviceQuery)}" placeholder="Название или код" aria-label="Найти запчасть по названию, артикулу или штрихкоду">
      <label class="chk"><input type="checkbox" id="serviceOnly" ${availableOnly?"checked":""}> В наличии</label>
    </div>
    <div id="serviceRows">${serviceResults()}</div></section>`;
}
function bindServiceStock(){
  const q=$("#serviceStockQ");
  if(!q)return;
  const update=()=>{serviceLimit=60;serviceQuery=q.value;availableOnly=$("#serviceOnly").checked;$("#serviceRows").innerHTML=serviceResults()};
  q.addEventListener("input",update);
  $("#serviceOnly").addEventListener("change",update);
  q.addEventListener("keydown",e=>{
    if(e.key!=="Enter")return;
    e.preventDefault();
    const p=App.findByCode(q.value,p=>App.servicePart(p,App.serviceWh()));
    if(p)ACT.rdStock(p.id);
  });
}
ACT.serviceMore=()=>{serviceLimit+=60;$("#serviceRows").innerHTML=serviceResults()};
ACT.serviceDoc=async type=>{
  const wh=App.serviceWh(),cash=App.posWarehouse();
  if(!wh||!App.can("stock")||!["in","transfer","back"].includes(type))return;
  if(type!=="in"&&!cash)return App.toast("Склад магазина не настроен");
  await App.changeWorkspace(App.workflowPilot?.()?"inventory":"crm","docs");
  if(App.ui.view!=="docs"||App.serviceWh()!==wh||App.posWarehouse()!==cash)return;
  if(type==="back")ACT.newDoc("transfer",{source:wh,destination:cash});
  else ACT.newDoc(type,{destination:wh});
};
VIEWS.stock={
  ownSearch:true,
  deps:["products","units","categories","warehouses","points","movements","settings","sprices","suppliers"],
  after(){
    if(App.ws==="service")return bindServiceStock();
    const count=$("[data-stock-count]")?.dataset.stockCount;if(count!=null)syncTitleCount(count);
    const uq=$("#unitRegQ");
    if(uq){uq.addEventListener("input",()=>{App.ui.unitQ=uq.value;const pos=uq.selectionStart;App.render();const el=$("#unitRegQ");if(el){el.focus();try{el.setSelectionRange(pos,pos)}catch(e){}}});}
    const uw=$("#unitRegWh");if(uw)uw.addEventListener("change",()=>{App.ui.unitWh=uw.value;App.render()});
    const uc=$("#unitRegCond");if(uc)uc.addEventListener("change",()=>{App.ui.unitCond=uc.value;App.render()});
    bindPriceAnalysisControls();
  },
  actions:()=>App.ws==="service"?"":(App.can("stock")?'<a class="btn" href="#docs">Склад и док-ты</a>':"")
    +(App.can("receive")?'<a class="btn" href="#receive">Приёмка / IMEI</a>':"")
    +(App.can("stock")?'<button class="btn" data-act="catalogNew">Из каталога Apple</button>':"")
    +`<button class="btn" data-act="tagsFromPick">${App.ui.tagPick.size?"Ценники ("+App.ui.tagPick.size+")":"Ценники"}</button>`
    +(App.can("io")?'<button class="btn" data-act="exportDlg" data-id="products">Экспорт</button><button class="btn" data-act="importDlg">Импорт</button>':"")
    +(App.can("stock")?'<button class="btn pri" data-act="newProduct">+ Товар</button>':""),
  render(){
    if(App.ws==="service")return serviceStock();
    const u=App.ui,f=u.sf,mob=isNarrow();
    if(f.cat&&f.cat!=="__none"&&!App.cat(f.cat)){f.cat="";sfSave()}
    if(f.view==="categories"){u.stockShown=[];return stockCategoryView(mob)}
    if(f.view==="units"){u.stockShown=[];return stockUnitsView(mob)}
    if(f.view==="pricing"&&App.can("cost"))return renderPriceAnalysisContent(true);
    if(f.view==="pricing")f.view="products";
    const {count,html}=stockProductsBody(mob);
    return `${warehouseSectionBridge("stock")}<div class="sgrid stock-products${mob?" nar":""}" data-nodirty data-stock-count="${count}">${mob?"":catTree()}<div class="smain">
      ${stockToolbar(mob)}
      <div class="stock-body" id="stockBody">${html}</div>
    </div></div>`;
  }
};
ACT.sfMode=id=>{
  if(!["products","categories","units","pricing"].includes(id))return;
  App.ui.sf.view=id;sfSave();
  if(App.ui.view!=="stock")location.hash="stock";
  else{App.render();$(`.stock-mode [data-id="${id}"]`)?.focus({preventScroll:true});}
};
ACT.sfCat=(id,btn)=>{App.ui.sf.cat=id;App.catAnc(id).forEach(c=>App.ui.catOpen.add(c.id));coSave();App.ui.stockLimit=0;sfSave();App.render();if(btn?.matches(".stock-folder"))$("#stockFolderHeading")?.focus({preventScroll:true})};
ACT.catToggle=id=>{const o=App.ui.catOpen;o.has(id)?o.delete(id):o.add(id);coSave();if(App.ui.view==="stock"&&$("#ctreeList")&&$("#scrim").hidden){refreshCatTree();return}App.render();if(App.modalRefresh&&!$("#scrim").hidden)App.modalRefresh()};
ACT.catAll=m=>{const o=App.ui.catOpen;if(o.size)o.clear();else S.categories.forEach(c=>{if(App.catChildren(c.id).length)o.add(c.id)});coSave();App.render();if(m&&App.modalRefresh)App.modalRefresh()};
ACT.catEditToggle=()=>{App.ui.catEdit=!App.ui.catEdit;App.render();if(App.modalRefresh&&!$("#scrim").hidden)App.modalRefresh()};
ACT.catTreeDlg=()=>{const draw=()=>{const q=document.activeElement&&document.activeElement.id==="catQM";App.redrawModal(App.head("Категории")+`<div class="ctree ctree-m-dlg${App.ui.catEdit&&App.can("settings")?" editing":""}">${catTree(true)}</div>
    ${App.can("settings")?`<div class="acts"><button class="btn" data-act="catForm">+ Категория</button>${App.cat(App.ui.sf.cat)?`<button class="btn" data-act="subCatNew" data-id="${esc(App.ui.sf.cat)}">+ Подкатегория в «${esc(App.cat(App.ui.sf.cat).name)}»</button>`:""}</div>`:""}`);
    if(q){const e=$("#catQM");if(e){e.focus();e.setSelectionRange(e.value.length,e.value.length)}}};
  App.openModal("",{refresh:draw});draw()};
ACT.sfCatM=id=>{App.closeModal();ACT.sfCat(id)};
document.addEventListener("input",e=>{const t=e.target;if(!t.dataset||!t.dataset.catq)return;App.ui.catQ=t.value;if(t.id==="catQM"){const ul=$("#modal .ctree-l");if(ul)ul.innerHTML=catTreeItems(true);else if(App.modalRefresh)App.modalRefresh()}else if($("#ctreeList"))refreshCatTree();else App.render()});

ACT.catMergeDlg=id=>{const c=App.cat(id);if(!c)return;const nP=S.products.filter(p=>App.inCat(p,id)).length,nK=App.catDesc(id).size-1;
  App.openModal(App.head("Объединить «"+esc(c.name)+"»")+`<p class="muted">${esc(App.catPath(id))}: товаров ${nP}, подкатегорий ${nK}.</p>
    <div class="form">${App.fld("cmgTo","Перенести всё в категорию",App.sel("cmgTo",[["","— выберите —"],...App.catOpts(false,App.catDesc(id))],""),"full")}</div>
    <p class="muted">Товары и подкатегории перейдут в выбранную категорию. Подкатегории с одинаковым названием сольются. Категория «${esc(c.name)}» удалится. Изменения уйдут и на сайт.</p>
    <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="catMergeGo" data-id="${esc(id)}">Объединить</button></div>`)};
ACT.catMergeGo=async(id,btn)=>{const to=App.val("cmgTo");if(!to)return App.toast("Выберите категорию");if(btn.disabled)return;btn.disabled=true;
  try{const n=await App.api.rpc("category_merge",{p_src:id,p_dst:to});await App.reload(["categories","products"]);
    if(App.ui.sf.cat===id||!App.cat(App.ui.sf.cat))App.ui.sf.cat=to;App.catAnc(to).forEach(c=>App.ui.catOpen.add(c.id));coSave();sfSave();App.closeModal();App.render();App.toast("Объединено → "+App.catPath(to)+". Товаров перенесено: "+n)}
  catch(e){btn.disabled=false;App.toast(e.message)}};

/* перенос выбранных товаров в категорию (оптимизировано пакетным запросом) */
ACT.catMoveDlg=()=>{const ids=[...App.ui.tagPick].filter(id=>App.byId("products",id));if(!ids.length)return App.toast("Отметьте товары галочками");
  const f=App.ui.sf,cur=App.cat(f.cat);
  App.openModal(App.head("Перенести в категорию")+`<p class="muted">Выбрано товаров: ${ids.length}.</p><div class="form">${App.fld("cmTo","Категория",App.sel("cmTo",App.catOpts(true),cur?cur.id:""),"full")}</div>
    <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="catMoveGo">Перенести</button></div>`)};
ACT.catMoveGo=async(_,btn)=>{if(btn.disabled)return;btn.disabled=true;const to=App.val("cmTo")||null,ids=[...App.ui.tagPick].filter(id=>App.byId("products",id));let n=0;
  try{
    if(App.api.updateMany&&ids.length>1){
      await App.api.updateMany("products",ids,{category_id:to});
      n=ids.length;
    }else{
      for(const id of ids){await App.api.update("products",id,{category_id:to});n++}
    }
    await App.api.audit("Перенос товаров в категорию",App.catPath(to)||"Без категории",n+" шт.");
    App.ui.tagPick.clear();await App.reload(["products"]);App.closeModal();App.toast(`Перенесено: ${n} → ${App.catPath(to)||"Без категории"}`)}
  catch(e){btn.disabled=false;App.toast((n?`Перенесено ${n} из ${ids.length}. `:"")+e.message)}};
ACT.subCatNew=parent=>{ACT.catForm("");const s=document.getElementById("kParent");if(s){s.value=parent;s.dispatchEvent(new Event("change"))}};

let wasMob=isNarrow();
window.addEventListener("resize",()=>{const m=isNarrow();if(m!==wasMob){wasMob=m;if(App.ui.view==="stock"||App.ui.view==="pricing")App.render()}});
function stockSummary(count,qty,retail,cost){
  const line=`<b>Итого:</b> <span>${count} поз.</span><span>${qty} шт. в наличии</span><span>В рознице <b>${money(retail)}</b></span>`;
  return cost===null?`<div class="stock-summary stock-summary-line">${line}</div>`:`<details id="stockTotals" class="stock-summary"><summary class="stock-summary-line">${line}</summary><div>В закупке <b>${money(cost)}</b></div></details>`;
}
function qtyWhBreak(p){
  if(!p||App.ui.stockWh||App.whs().length<=1)return "";
  const parts=App.whs().map(w=>[w.name,App.qtyIn(p,w.id)]).filter(([,n])=>n>0);
  if(!parts.length)return "";
  return `<small class="stock-wh-sub">${parts.map(([nm,n])=>esc(nm)+": "+n).join(" · ")}</small>`;
}
function stockRowQuickActs(p,q){
  if(!App.can("stock")||!p)return "";
  const canMove=q>0&&App.whs().length>1;
  return `<span class="stock-qacts"><button type="button" class="btn sm ghost" data-act="quickDoc" data-id="in|${esc(p.id)}" title="Быстрый приход">+</button>${canMove?`<button type="button" class="btn sm ghost" data-act="quickDoc" data-id="transfer|${esc(p.id)}" title="Переместить между складами">⇄</button>`:""}</span>`;
}
function qtyCell(q,p){
  if(p&&(p.type==="service"||p.kind==="service"||p.isService||App.catAnc(p.categoryId).some(c=>/услуг/i.test(c?.name||""))))return '<span class="pill mute stock-qty">Услуга</span>';
  return `<div class="stock-qty-wrap"><span class="pill ${q<=0?"bad":App.isLow(p)?"warn":"ok"} stock-qty">${q} шт.</span>${stockRowQuickActs(p,q)}</div>${qtyWhBreak(p)}`;
}

/* ---------- Содержимое склада (и в карточке, и на странице «Склад») ---------- */
function whBody(id,{noActs=false}={}){
  const w=App.byId("warehouses",id);if(!w)return '<div class="empty">Склад не найден</div>';
  const cost=App.can("cost"),st=App.can("stock");
  const ps=S.products.filter(p=>App.qtyIn(p,id)!==0).sort((a,b)=>App.catName(a).localeCompare(App.catName(b))||String(a.name).localeCompare(b.name)||String(a.id).localeCompare(String(b.id)));
  const qn=ps.reduce((a,p)=>a+Math.max(0,App.qtyIn(p,id)),0);
  const sumC=ps.reduce((a,p)=>a+Math.max(0,App.qtyIn(p,id))*num(p.cost),0),sumP=ps.reduce((a,p)=>a+Math.max(0,App.qtyIn(p,id))*num(p.price),0);
  return `<div class="tiles"><div class="tile"><span>Штук на складе</span><b class="num">${qn}</b><small>${ps.length} наименований</small></div>${cost?`<div class="tile"><span>В закупке</span><b class="num">${money(sumC)}</b><small>Себестоимость склада</small></div>`:""}<div class="tile"><span>В рознице</span><b class="num">${money(sumP)}</b><small>${cost?`Маржа: ${money(sumP-sumC)}`:"По ценам продажи"}</small></div></div>
    ${st&&!noActs?`<div class="row-f wrap whacts"><button class="btn pri sm" data-act="whDoc" data-id="in|${esc(id)}">+ Приход</button><button class="btn sm" data-act="whDoc" data-id="transfer|${esc(id)}">⇄ Переместить</button><button class="btn sm" data-act="whDoc" data-id="writeoff|${esc(id)}">− Списать</button><button class="btn sm" data-act="whDoc" data-id="inventory|${esc(id)}">Инвентаризация</button><button class="btn sm" data-act="printWh" data-id="${esc(id)}">Печать остатков</button><button class="btn sm ghost" data-act="whStock" data-id="${esc(id)}">Открыть в «Товарах» →</button></div>`:""}
    <input type="search" class="whQ" placeholder="Товар или IMEI на складе" autocomplete="off" data-nodirty aria-label="Поиск по складу" style="width:100%;margin:12px 0 8px">
    <div class="whlist">${ps.map(p=>{const q=App.qtyIn(p,id),units=p.trackSerial?App.unitsOf(p.id,{wh:id}):[];
      return `<div class="whr" data-s="${esc([p.name,p.brand,p.sku,p.barcode,App.catName(p),...units.map(App.unitCode)].join(" ").toLowerCase())}">
        <button type="button" class="whr-main" data-act="openProduct" data-id="${esc(p.id)}"><b>${esc(p.name)}${p.trackSerial?` <span class="pill info">${App.codeLbl(p)}</span>`:""}</b><small>${esc(App.catName(p))}${units.length?" · "+units.slice(0,3).map(u=>esc(App.unitCode(u))).join(", ")+(units.length>3?" и ещё "+(units.length-3):""):""}</small></button>
        <span class="whr-q ${q<0?"bad":""}"><span class="pill ${q<=0?"bad":App.isLow(p)?"warn":"ok"}">${q} шт.</span></span><span class="whr-p">${money(p.price)}</span>
        ${st?`<span class="whr-a"><button class="btn sm ghost" data-act="whDoc" data-id="transfer|${esc(id)}|${esc(p.id)}" title="Переместить на другой склад">${App.ico("swap","sm")}</button><button class="btn sm ghost danger" data-act="whDoc" data-id="writeoff|${esc(id)}|${esc(p.id)}" title="Списать">−</button></span>`:""}</div>`}).join("")||'<div class="empty">На складе пока нет товаров. Добавьте их приходом или перемещением.</div>'}
      <div class="empty whNone" hidden>Ничего не найдено</div></div>`;
}
function whSearchBind(root){root=root||document;root.querySelectorAll(".whQ").forEach(q=>{const box=q.parentElement;
  q.addEventListener("input",()=>{const t=q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);let n=0;
    box.querySelectorAll(".whr").forEach(r=>{const ok=t.every(x=>r.dataset.s.includes(x));r.hidden=!ok;if(ok)n++});const e=box.querySelector(".whNone");if(e)e.hidden=!!n||!box.querySelector(".whr")})})}
const whLabel=w=>{
  const pt=w.pointId?App.byId("points",w.pointId):null;
  const cash=pt?.cashWh===w.id,service=pt?.serviceWh===w.id;
  const role=cash&&service?"склад точки":cash?"склад кассы":service?"склад сервиса":"";
  return (pt?pt.name:"общий склад")+(role?" · "+role:"")+(w.active===false?" · отключён":"");
};
ACT.whOpen=id=>{
  const draw=()=>{
    const w=App.byId("warehouses",id);if(!w)return App.closeModal();
    App.redrawModal(App.head(esc(w.name),`<span class="pill ${w.active===false?"mute":"info"}">${esc(whLabel(w))}</span>${App.can("settings")?`<button class="btn sm" data-act="whForm" data-id="${esc(id)}">Изменить</button>`:""}`)+whBody(id)+`
      <div class="acts"><button class="btn" data-act="whStock" data-id="${esc(id)}">Открыть в «Товарах»</button><button class="btn" data-act="close">Закрыть</button></div>`);
    whSearchBind(document.getElementById("modal"));
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};
ACT.whDoc=arg=>{let [type,wh,pid]=arg.split("|");if(!App.byId("warehouses",wh))wh=App.cashWh();const p=pid?App.byId("products",pid):null;App.closeModal();
  ACT.newDoc(type,p?{productId:p.id,name:p.name,qty:p.trackSerial?0:1,cost:num(p.cost),newUnits:[],unitIds:[],foundCodes:[]}:null);
  if(!D)return;
  if(type==="in"||type==="inventory")D.whTo=wh;
  else if(type==="transfer"){D.whFrom=wh;const cash=App.cashWh();D.whTo=cash&&cash!==wh?cash:(App.whs().find(x=>x.id!==wh&&!App.isServiceWarehouse(x.id))?.id||"")}
  else{D.whFrom=wh;D.whTo=wh}
  docEditor()};
ACT.whBoxT=()=>{App.ui.whOpenBox=!App.ui.whOpenBox;App.render()};
ACT.docWhPick=id=>{App.ui.docWh=id;App.ui.whOpenBox=true;App.render()};
ACT.docsTab=id=>{App.ui.docsTab=id||"docs";App.render()};
ACT.whStock=id=>{App.closeModal();App.ui.stockWh=id;App.ui.sf.view="products";sfSave();location.hash="stock";App.render()};
ACT.moreStock=()=>{App.ui.stockLimit=(App.ui.stockLimit||300)+300;App.render()};

/* ======================= КАРТОЧКА ТОВАРА + СВЕРКА С iPHORIYA ======================= */
ACT.newProduct=(_,button)=>productForm(null,button);
ACT.openProduct=id=>productForm(id);

/* Розничная плашка конкурента для продавца (без закупочных цен) */
function renderSellerMarketStrip(p){
  if(!App.can("marketPrices"))return "";
  if(App.marketCatalog?.loading)return '<div class="pintel-seller muted">Загружаем розничные цены конкурентов…</div>';
  const mkt=App.matchMarketForProduct?App.matchMarketForProduct(p,{newOnly:false}):null;
  const iph=mkt?.iphoriya,best=mkt?.bestMarket;
  if(!iph&&!best)return "";
  const pr=num(p.price),ref=iph||best,diff=pr>0?pr-num(ref.price):0;
  return `<div class="pintel-seller">
    <span>Ориентир рынка${mkt.isUsedProduct?" (новый)":""}:</span>
    ${iph?`<span><b>iPhoriya: ${money(iph.price)}</b> <span class="pill ${iph.inStock?"ok":"mute"}">${iph.inStock?"в наличии":"нет"}</span></span>`:""}
    ${best&&(!iph||best.shop!==iph.shop)?`<span class="muted">мин. ${esc(best.shop)}: ${money(best.price)}</span>`:""}
    ${pr>0&&!mkt.isUsedProduct?`<span class="pill ${diff>500?"warn":diff<-500?"info":"ok"}">${diff===0?"вровень":diff>0?`у нас +${money(diff)}`:`мы дешевле на ${money(-diff)}`}</span>`:""}
  </div>`;
}

function productView(p){
  ensureMarketLoaded(false);
  App.ui._pvProdId=p.id;
  const pt=App.point(),mine=new Set(App.whs().filter(w=>pt&&w.pointId===pt.id).map(w=>w.id));
  const here=App.whs().filter(w=>mine.has(w.id)).reduce((a,w)=>a+App.qtyIn(p,w.id),0),tot=App.qtyTotal(p);
  const attrs=[["Модель",p.model],["Память",p.memory],["Цвет",p.color],["Состояние",p.condition],["Бренд",p.brand],...Object.entries(p.attrs||{}),["Гарантия",num(p.warrantyMonths)?p.warrantyMonths+" мес.":""],["Артикул",p.sku],["Штрихкод",p.barcode]].filter(([,v])=>v);
  const units=p.trackSerial?S.units.filter(u=>u.productId===p.id&&u.status==="in_stock"):[];
  App.openModal(App.head(esc(p.name),App.apprPill?App.apprPill(p):"")+`
    <div class="pview">
      <div class="pv-price"><b>${money(p.price)}</b><span class="pill ${here?"ok":"bad"}">${here?"здесь "+here+" шт":"здесь нет"}</span>${tot>here?`<span class="muted">всего ${tot} шт</span>`:""}</div>
      <div id="pvPriceIntel">${renderSellerMarketStrip(p)}</div>
      <div class="pstock">${App.whs().filter(w=>App.qtyIn(p,w.id)).map(w=>`<span class="chip ${mine.has(w.id)?"on":""}">${esc(w.name)} <b>${App.qtyIn(p,w.id)}</b></span>`).join("")||'<span class="muted">Нет ни на одном складе</span>'}</div>
      ${attrs.length?`<dl class="rdl">${attrs.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`:""}
      ${units.length?`<h3 class="sub-h">Экземпляры в наличии</h3><div class="list-mini">${units.slice(0,20).map(u=>`<button data-act="openUnit" data-id="${esc(u.id)}"><span>${esc(App.unitCode(u))}<small>${esc(App.whName(u.whId))}${u.batteryHealth!=null&&u.batteryHealth!==""?" · АКБ "+u.batteryHealth+"%":""}${u.condition?" · "+esc(u.condition):""}</small></span><b class="num">${money(App.unitPrice?App.unitPrice(u,p):p.price)}</b></button>`).join("")}</div>`:""}
      ${p.description?`<p class="muted">${esc(p.description)}</p>`:""}
    </div>
    <div class="acts"><button class="btn" data-act="tagOne" data-id="${esc(p.id)}">Ценник</button><button class="btn" data-act="thermalTag" data-id="${esc(p.id)}">Термоэтикетка</button>${App.can("sale")&&here&&p.approval!=="pending_create"?`<button class="btn pri" data-act="pvSell" data-id="${esc(p.id)}">Добавить в чек</button>`:""}</div>`);
}
ACT.pvSell=id=>{App.closeModal();location.hash="pos";setTimeout(()=>ACT.posAdd(id),150)};
ACT.unitAll=()=>{App.ui.unitAll=!App.ui.unitAll;if(App.ui.prodOpen)productForm(App.ui.prodOpen)};

/* Интерактивный блок сверки цены с закупкой, поставщиком и iPhoriya внутри карточки товара */
function renderProductPriceIntel(draft,showCost,canPrice){
  const curPrice=num(draft.price),curCost=num(draft.cost);
  const supOffers=showCost&&App.offersFor?App.offersFor(draft).filter(o=>num(o.price)>0):[];
  const bestSup=supOffers[0]||null;
  const supName=bestSup?(App.byId("suppliers",bestSup.supplierId)||{}).name||"Поставщик":"";
  const effCost=curCost>0?curCost:(bestSup?num(bestSup.price):0);
  const margin=curPrice>0&&effCost>0?curPrice-effCost:null;
  const marginPct=margin!=null&&effCost>0?Math.round(margin/effCost*100):null;

  const mktCat=App.marketCatalog||{};
  const mkt=App.matchMarketForProduct?App.matchMarketForProduct(draft,{newOnly:false}):null;
  const iph=mkt?.iphoriya||null;
  const bestOther=mkt?.bestOther||null;
  const adv=mkt?.advice||null;

  let iphCell="";
  if(!App.can("marketPrices")){
    iphCell='<span class="muted">нет доступа</span>';
  }else if(mktCat.loading){
    iphCell='<span class="muted">Загружаем цены iPhoriya…</span>';
  }else if(iph){
    const d=curPrice>0?curPrice-num(iph.price):null;
    iphCell=`<div class="pintel-val"><b>${money(iph.price)}</b> <span class="pill ${iph.inStock?"ok":"mute"}">${iph.inStock?"в наличии":"нет в наличии"}</span></div>
      <small>${esc(mkt.variantLabel||"iPhoriya")}${mkt.isUsedProduct?" · цена за новый":""}${!mkt.exactColor?" · другой цвет":""}</small>
      ${d!=null&&!mkt.isUsedProduct?`<small class="${d>500?"warn-txt":d<-500?"ok-txt":"muted"}">${d===0?"Совпадает с нашей ценой":d>0?`Мы дороже на +${money(d)}`:`Мы дешевле на ${money(-d)}`}</small>`:""}`;
  }else if(mkt?.bestMarket){
    iphCell=`<div class="pintel-val"><b>—</b> <span class="pill mute">нет у iPhoriya</span></div>
      <small>Мин. рынка: <b>${money(mkt.bestMarket.price)}</b> (${esc(mkt.bestMarket.shop)})</small>`;
  }else{
    iphCell=`<span class="muted">${mktCat.sourceAt?"Совпадений у iPhoriya не найдено":"Срез конкурентов ещё не собран"}</span>
      <small class="muted">${mktCat.sourceAt?"Укажите модель и память (напр. iPhone 17 Pro, 256 ГБ)":"Откройте «Цены конкурентов → Обновить цены»"}</small>`;
  }

  return `<div class="pintel-card">
    <div class="pintel-top">
      <b>Цены и маржа</b>
      ${VIEWS.pricing&&showCost?'<a class="pintel-link" href="#pricing" data-act="pOpenPricing">Открыть «Анализ цен» →</a>':""}
    </div>
    <div class="pintel-metrics">
      ${showCost?`<div class="pintel-box">
        <span>Наша маржа</span>
        <div class="pintel-val"><b class="num ${margin!=null&&margin<0?"bad":""}">${margin!=null?(margin>=0?"+":"")+money(margin):"—"}</b>${marginPct!=null?`<span class="pill ${margin<0?"bad":marginPct<5?"warn":"ok"}">${marginPct}%</span>`:""}</div>
        <small>${curCost>0?`От закупки ${money(curCost)}`:bestSup?`От прайса ${money(bestSup.price)}`:"Укажите закупку для расчёта"}</small>
      </div>
      <div class="pintel-box">
        <span>Лучший поставщик</span>
        ${bestSup
          ?`<div class="pintel-val"><b class="num">${money(bestSup.price)}</b>${canPrice&&App.kopeks(bestSup.price)/100!==App.kopeks(curCost)/100?`<button type="button" class="btn sm ghost" data-act="pSetCost" data-id="${App.kopeks(bestSup.price)/100}" title="Подставить в поле Закупка">← В закупку</button>`:""}</div>
            <small>${esc(supName)}${supOffers.length>1?` · ещё ${supOffers.length-1} предл.`:""}</small>`
          :`<span class="muted">Нет в прайсах</span><small class="muted">Загрузите прайс в «Поставщиках»</small>`}
      </div>`:""}
      <div class="pintel-box pintel-iph">
        <span>Цена у iPhoriya</span>
        ${iphCell}
        ${iph&&bestOther?`<small class="muted">Другие магазины: от ${money(bestOther.price)} (${esc(bestOther.shop)})</small>`:""}
      </div>
    </div>
    ${canPrice&&adv&&!mkt?.isUsedProduct?`<div class="pintel-acts">
      <div class="pintel-advice">
        <span class="pill ${adv.status==="higher"?"warn":adv.status==="lower"?"info":"ok"}">${adv.status==="higher"?"Мы дороже":adv.status==="lower"?"Мы дешевле":"В рынке"}</span>
        <b>${esc(adv.headline)}</b>
      </div>
      <div class="row-f wrap pintel-btns">
        <button type="button" class="btn sm ${adv.suggestAction==="lower"?"pri":""}" data-act="pSetPrice" data-id="${adv.lowerPrice}">↓ Опустить (${money(adv.lowerPrice)})</button>
        <button type="button" class="btn sm ${adv.suggestAction==="equal"?"pri":""}" data-act="pSetPrice" data-id="${adv.equalPrice}">= Сравнять с ${esc(adv.refShop)} (${money(adv.equalPrice)})</button>
        <button type="button" class="btn sm ${adv.suggestAction==="raise"?"pri":""}" data-act="pSetPrice" data-id="${adv.raisePrice}">↑ Поднять (${money(adv.raisePrice)})</button>
      </div>
      ${adv.belowCostLower||adv.belowCostEqual?`<small class="hint bad">Внимание: цена конкурента близка к закупке или ниже неё (${money(effCost)}) — проверьте маржу перед сохранением.</small>`:""}
    </div>`:""}
  </div>`;
}

ACT.pSetPrice=val=>{
  const el=document.getElementById("pPrice");
  if(!el||el.disabled)return;
  el.value=String(App.kopeks(val)/100);
  el.dispatchEvent(new Event("input",{bubbles:true}));
  App.toast(`Подставлена цена ${money(val)} — нажмите «Сохранить»`);
};
ACT.pSetCost=val=>{
  const el=document.getElementById("pCost");
  if(!el||el.disabled)return;
  el.value=String(App.kopeks(val)/100);
  el.dispatchEvent(new Event("input",{bubbles:true}));
  App.toast(`Закупка обновлена: ${money(val)}`);
};
ACT.pOpenPricing=()=>{App.closeModal();location.hash="pricing";};

function productForm(id,opener){
  const p=id?App.byId("products",id):{condition:"Новый",onSite:true,onAvito:false,minQty:0,categoryId:(App.catChildren("")[0]||{}).id||""};
  if(!p)return;
  App.ui.prodOpen=id||"";
  const edit=App.can("stock"),price=App.can("price"),cost=App.can("cost");
  if(id&&!edit)return productView(p);
  ensureMarketLoaded(false);
  const moves=id?App.sortDesc(S.movements.filter(m=>m.productId===id),"at").slice(0,15):[];
  const units=id&&p.trackSerial?App.sortDesc(S.units.filter(u=>u.productId===id&&(App.ui.unitAll||u.status==="in_stock")),"createdAt"):[];
  const attrs=Object.entries(p.attrs||{}).filter(([,v])=>v);
  App.openModal(App.head(id?esc(p.name):"Новый товар",(id&&p.archived?'<span class="pill mute">архив</span>':"")+(id&&App.apprPill?App.apprPill(p):""))+(id&&App.apprPanel?App.apprPanel(p):"")+`
  ${id?`<div class="pstock"><b>Остаток: ${App.qtyTotal(p)} шт</b>${App.whs().map(w=>{const q=App.qtyIn(p,w.id);return `<button type="button" class="chip ${q?"":"off"}" data-act="whOpen" data-id="${esc(w.id)}" title="Открыть склад">${esc(w.name)} <b>${q}</b></button>`}).join("")}</div>`:""}
  ${id&&p.onSite&&App.can("settings")?`<div class="row-f" style="margin:8px 0 0"><button type="button" class="btn sm" data-act="sitePreview" data-id="${esc(id)}">Как уйдёт на сайт</button></div>`:""}
  ${id&&cost&&App.offersFor?(()=>{const of=App.offersFor(p).filter(o=>o.price>0).slice(0,5);return of.length?`<div class="offers"><span class="muted">Прайсы поставщиков:</span> ${of.map((o,i)=>`<button type="button" class="pill ${i?"":"ok"}" data-act="spOpen" data-id="${o.id}">${esc((App.byId("suppliers",o.supplierId)||{}).name||"")} — ${money(o.price)}</button>`).join(" ")}</div>`:""})():""}
  <div class="form product-fields">
    ${App.fld("pName","Название",`<textarea id="pName" rows="2" class="namearea" placeholder="Например, iPhone 17 Pro 256 ГБ" ${edit?"":"disabled"}>${esc(p.name||"")}</textarea>`,"full")}
    ${App.fld("pCat","Категория",App.sel("pCat",App.catOpts(),p.categoryId||"",edit?"":"disabled"))}
    ${App.fld("pCond","Состояние",App.sel("pCond",App.CONDS,p.condition,edit?"":"disabled"))}
    <h3 class="full product-section">Характеристики</h3>
    ${App.fld("pBrand","Бренд",App.inp("pBrand",p.brand,"text","Apple",edit?"":"disabled"))}
    ${App.fld("pModel","Модель",App.inp("pModel",p.model,"text","iPhone 17 Pro",edit?"":"disabled"))}
    ${App.fld("pMem","Память",App.inp("pMem",p.memory,"text","256 ГБ",edit?"":"disabled"))}
    ${App.fld("pColor","Цвет",App.inp("pColor",p.color,"text","натуральный титан",edit?"":"disabled"))}
    <h3 class="full product-section">Цены</h3>
    ${cost?App.fld("pCost","Закупка, ₽",App.inp("pCost",p.cost||"","number","",price?"":"disabled")):""}
    ${App.fld("pPrice","Цена продажи, ₽",App.inp("pPrice",p.price||"","number","",price?"":"disabled"))}
    <span class="hint" id="pMk" hidden></span>
    <details class="more full price-reference"><summary>Маржа и сравнение цен</summary><div id="pPriceIntel"></div></details>
    <h3 class="full product-section">Склад и учёт</h3>
    ${App.fld("pBar","Штрихкод",`<div class="row-f nowrap scan-entry">${App.inp("pBar",p.barcode,"text","Код товара",edit?"":"disabled")}${edit?'<button type="button" class="btn sm" data-act="genBarcode" data-id="pBar" title="Сгенерировать внутренний EAN-13">Создать</button>':""}</div>`,"full")}
    <div class="fld full"><label class="serial-check"><input type="checkbox" id="pTrack" ${edit?"":"disabled"} ${p.trackSerial?"checked":""}><span><strong>Поштучный учёт</strong><small>У каждого устройства свой IMEI или серийный номер</small></span></label></div>
    <div id="pSerialWrap" class="fld full" ${p.trackSerial?"hidden":""}><label for="pSerial">${(App.isPhone(p)?"IMEI":"Серийный номер")+" (если товар один)"}</label>${App.inp("pSerial",p.serial,"text","",edit?"":"disabled")}</div>
    ${attrs.length?`<div class="fld full"><label>Параметры</label><div class="chips">${attrs.map(([k,v])=>`<span class="pill">${esc(k)}: ${esc(v)}</span>`).join("")}</div></div>`:""}
    ${!id&&edit?`<div id="pInitStockWrap" class="form full" style="margin:0" ${p.trackSerial?"hidden":""}>${App.fld("pQty","Остаток на старте, шт.",App.inp("pQty","","number","0"))}${App.fld("pWh","Склад",App.sel("pWh",App.whs().map(w=>[w.id,w.name]),App.cashWh()))}</div><p id="pTrackHint" class="muted full" style="margin:0" ${p.trackSerial?"":"hidden"}>Экземпляры с IMEI / серийным номером добавляются с проверкой кодов в разделе «Приёмка».</p>`:""}
    <div class="fld full"><label>Где продаём</label><div class="chips">${App.chk("pSite","Сайт",p.onSite)}${App.chk("pOnAvito","Авито",p.onAvito)}</div></div>
  </div>
  <details class="more pmore" ${p.diagnostics||p.kit||p.note||num(p.oldPrice)||(p.batteryHealth!=null&&p.batteryHealth!=="")||num(p.avitoPrice)?"open":""}><summary>Дополнительно</summary><div class="form">
    ${App.fld("pSku","Артикул",App.inp("pSku",p.sku,"text","",edit?"":"disabled"))}
    ${App.fld("pOld","Старая цена, ₽ (для ценника со скидкой)",App.inp("pOld",p.oldPrice||"","number","пусто — без скидки",price?"":"disabled"))}
    ${App.fld("pMin","Минимальный остаток (всего)",App.inp("pMin",p.minQty||0,"number","",edit?"":"disabled"))}
    ${App.fld("pWarr","Гарантия, мес. (0 = по умолчанию)",App.inp("pWarr",p.warrantyMonths||"","number","",edit?"":"disabled"))}
    ${App.fld("pBatt","Ёмкость АКБ, %",App.inp("pBatt",p.batteryHealth==null?"":p.batteryHealth,"number","для б/у устройств",edit?"":"disabled"))}
    ${App.fld("pAvito","Цена на Авито, ₽",App.inp("pAvito",p.avitoPrice,"number","как розничная",price?"":"disabled"))}
    ${App.fld("pDiag","Результат диагностики",App.inp("pDiag",p.diagnostics,"text","Всё исправно, замен не было",edit?"":"disabled"),"full")}
    ${App.fld("pKit","Комплектация",App.inp("pKit",p.kit,"text","Коробка, кабель",edit?"":"disabled"),"full")}
    ${App.fld("pNote","Описание / заметка",App.area("pNote",p.note||""),"full")}
  </div></details>
  ${id&&p.trackSerial?`<section><div class="card-h"><h3 class="sub-h">Экземпляры (${App.unitsOf(id).length} в наличии)</h3><label class="chk"><input type="checkbox" data-act="unitAll" ${App.ui.unitAll?"checked":""}> показать проданные и списанные</label></div>
    <div class="tbl-wrap"><table><thead><tr><th>${App.isPhone(p)?"IMEI":"Серийный номер"}</th><th>Состояние</th><th class="n">АКБ</th><th class="n">Цена</th>${cost?'<th class="n">Закупка</th>':""}<th>Где</th></tr></thead><tbody>
    ${units.map(u=>`<tr class="rowlink" data-act="openUnit" data-id="${esc(u.id)}"><td><b>${esc(App.unitCode(u))}</b>${u.imei2?'<span class="sub">IMEI 2 '+esc(u.imei2)+"</span>":""}${u.imei&&u.serialNo?'<span class="sub">SN '+esc(u.serialNo)+"</span>":""}</td><td>${esc(u.condition||"")}<div class="chips usum">${App.usedChips(u.attrs)}</div></td>
      <td class="n">${u.batteryHealth!=null&&u.batteryHealth!==""?u.batteryHealth+"%":"—"}</td><td class="n">${money(App.unitPrice(u,p))}</td>${cost?`<td class="n">${money(u.cost)}</td>`:""}<td>${App.unitSt(u)}</td></tr>`).join("")||`<tr><td colspan="6" class="empty">Нет экземпляров. Оформите приход и отсканируйте IMEI</td></tr>`}
    </tbody></table></div></section>`:""}
  ${id?`<section><h3 class="sub-h">Движение</h3><div class="tbl-wrap"><table><tbody>${moves.map(m=>`<tr><td>${App.dtt(m.at)}</td><td>${esc(App.MOVE[m.type]||m.type)}</td><td>${esc(App.whName(m.whId))}</td><td class="n"><span class="pill ${num(m.qty)>0?"ok":"mute"}">${num(m.qty)>0?"+":""}${num(m.qty)}</span></td><td>${esc(m.ref)}${m.note?'<span class="sub">'+esc(m.note)+"</span>":""}</td></tr>`).join("")||'<tr><td class="empty">Движений нет</td></tr>'}</tbody></table></div></section>`:""}
  ${id&&App.prodHist?App.prodHist(p):""}
  <div class="acts">
    ${id&&App.prodDelBtn?App.prodDelBtn(p,moves):id&&App.can("del")?`<button class="btn danger" data-act="delProduct" data-id="${esc(id)}">${moves.length?(p.archived?"Вернуть из архива":"В архив"):"Удалить"}</button>`:""}
    ${id?`<button class="btn" data-act="tagOne" data-id="${esc(id)}">Ценник</button><button class="btn" data-act="thermalTag" data-id="${esc(id)}">Термоэтикетка</button>`:""}
    ${id&&App.can("stock")?`<button class="btn" data-act="quickDoc" data-id="in|${esc(id)}">Приход</button><button class="btn" data-act="quickDoc" data-id="transfer|${esc(id)}">Переместить</button><button class="btn" data-act="quickDoc" data-id="writeoff|${esc(id)}">Списать</button>`:""}
    ${edit||price?`<button class="btn pri" data-act="saveProduct" data-id="${esc(id||"")}">Сохранить</button>`:""}
  </div>`,{wide:true,opener});

  App.ui._createdProdId="";
  if(edit&&App.comboPicker){
    App.comboPicker("pBrand",()=>[...new Set(["Apple","Samsung","Dyson","Xiaomi","Sony","JBL","Baseus","Anker","Pitaka","Remax","Hoco",...S.products.map(x=>x.brand).filter(Boolean)])].sort());
    App.comboPicker("pModel",()=>[...new Set([...(S.models||[]).map(m=>m.name),...S.products.map(x=>x.model).filter(Boolean)])].sort());
    App.comboPicker("pMem",()=>[...new Set(["64 ГБ","128 ГБ","256 ГБ","512 ГБ","1 ТБ","2 ТБ",...S.products.map(x=>x.memory).filter(Boolean)])]);
    App.comboPicker("pColor",()=>[...new Set(["Чёрный","Белый","Прозрачный","Синий","Натуральный титан","Пустынный титан",...(S.models||[]).flatMap(m=>m.colors||[]),...S.products.map(x=>x.color).filter(Boolean)])]);
  }
  const trk=document.getElementById("pTrack");
  if(trk)trk.addEventListener("change",()=>{
    const on=trk.checked;
    const sw=document.getElementById("pSerialWrap"),iw=document.getElementById("pInitStockWrap"),th=document.getElementById("pTrackHint");
    if(sw)sw.hidden=on;if(iw)iw.hidden=on;if(th)th.hidden=!on;
  });

  const updatePriceIntel=()=>{
    const box=document.getElementById("pPriceIntel");
    if(!box)return;
    const draft={
      id:id||"",
      name:App.val("pName")||p.name||"",
      categoryId:App.val("pCat")||p.categoryId||"",
      condition:App.val("pCond")||p.condition||"Новый",
      model:App.val("pModel")||"",
      memory:App.val("pMem")||"",
      color:App.val("pColor")||"",
      sku:App.val("pSku")||p.sku||"",
      barcode:App.val("pBar")||p.barcode||"",
      cost:cost?num(App.val("pCost")):num(p.cost),
      price:num(App.val("pPrice")),
    };
    box.innerHTML=renderProductPriceIntel(draft,cost,price);
    box.closest("details").hidden=!box.textContent.trim();
    const h=$("#pMk");
    if(h&&cost){
      const c=draft.cost,pr=draft.price;
      if(c>0&&pr>0){
        const d=pr-c;
        h.hidden=false;h.textContent="Наценка "+money(d)+" ("+Math.round(d/c*100)+"%)"+(d<0?" · ниже закупки":"");
        h.className="hint "+(d<0?"bad":"ok");
      }else{h.textContent="";h.hidden=true}
    }
  };
  App.ui._priceIntelUpdate=updatePriceIntel;
  ["pName","pCat","pCond","pModel","pMem","pColor","pCost","pPrice","pSku","pBar"].forEach(fid=>{
    const el=document.getElementById(fid);
    if(el){
      el.addEventListener("input",updatePriceIntel);
      el.addEventListener("change",updatePriceIntel);
    }
  });
  updatePriceIntel();
}

ACT.saveProduct=async(id,btn)=>{
  const V=App.val;if(!V("pName"))return App.toast("Укажите название");
  const old=id?App.byId("products",id):null;
  const n=v=>v===""?null:num(v);
  const data={name:V("pName").replace(/\s*\n\s*/g," "),category_id:V("pCat")||null,condition:V("pCond"),brand:V("pBrand")||null,sku:V("pSku")||null,barcode:V("pBar")||null,serial:V("pSerial")||null,
    track_serial:App.checked("pTrack"),price:num(V("pPrice")),min_qty:num(V("pMin")),warranty_months:num(V("pWarr")),battery_health:n(V("pBatt")),diagnostics:V("pDiag")||null,kit:V("pKit")||null,model:V("pModel")||null,memory:V("pMem")||null,color:V("pColor")||null,
    avito_price:n(V("pAvito")),old_price:n(V("pOld")),on_site:App.checked("pSite"),on_avito:App.checked("pOnAvito"),description:V("pNote")||null};
  if(data.battery_health!=null&&(data.battery_health<0||data.battery_health>100))return App.toast("Ёмкость АКБ — от 0 до 100%");
  if(App.can("cost")&&document.getElementById("pCost"))data.cost=num(V("pCost"));
  if(old&&old.trackSerial&&!data.track_serial&&S.units.some(u=>u.productId===id))return App.toast("У товара есть экземпляры с IMEI — учёт по серийным номерам отключить нельзя");
  if(old&&!old.trackSerial&&data.track_serial&&App.qtyTotal(old)>0)return App.toast("Сначала спишите или продайте остаток без IMEI, потом включите учёт по серийным номерам");
  if(!document.getElementById("pSerial"))delete data.serial;
  if(!App.can("price")){delete data.price;delete data.avito_price;delete data.old_price}
  if(data.old_price!=null&&data.old_price<=num(data.price))data.old_price=null;
  if(btn.disabled)return;btn.disabled=true;
  try{
    const targetId=id||App.ui._createdProdId||"";
    if(targetId){
      await App.api.update("products",targetId,data);
      await App.reload(["products"]);
      App.ui._priceIntelUpdate=null;
      App.closeModal();App.toast("Сохранено");
    }else{
      const p=await App.api.insert("products",data);
      App.ui._createdProdId=p.id;
      const q=!data.track_serial?num(V("pQty")):0;
      if(q>0&&V("pWh"))await App.api.doc({type:"in",wh_to:V("pWh"),note:"Начальный остаток"},[{product_id:p.id,qty:q,cost:num(data.cost),new_units:[],unit_ids:[],found_codes:[]}],true);
      await App.api.audit("Новый товар",data.name,"");
      await App.reload(q>0?["products","docs","movements"]:["products"]);
      App.ui._createdProdId="";
      App.ui._priceIntelUpdate=null;
      App.closeModal();App.toast(q>0?"Товар добавлен и оприходован ("+q+" шт.)":"Товар добавлен");
    }
  }catch(e){btn.disabled=false;App.toast(e.message)}
};
ACT.delProduct=async(id,el)=>{
  const p=App.byId("products",id),hasMoves=S.movements.some(m=>m.productId===id)||App.qtyTotal(p)>0;
  try{
    if(!hasMoves){if(!App.confirm2(el,"Удалить навсегда? Нажмите ещё раз"))return;
      try{await App.api.remove("products",id)}catch(e){if(/подтвержден/i.test(e.message||""))throw e;await App.api.update("products",id,{is_archived:true});App.closeModal();return App.toast("У товара есть история, он отправлен в архив")}
      App.closeModal();return App.toast("Товар удалён")}
    if(!p.archived&&App.qtyTotal(p)>0)return App.toast("В архив можно отправить только товар с нулевым остатком. Сначала спишите или переместите");
    await App.api.update("products",id,{is_archived:!p.archived});App.closeModal();App.toast(p.archived?"Товар возвращён":"Товар в архиве");
  }catch(e){App.toast(e.message)}
};

/* ======================= СКЛАД И СКЛАДСКИЕ ДОКУМЕНТЫ (#docs) ======================= */
TITLES.docs="Склад";
App.ui.docType="";App.ui.docQ="";App.ui.docStatus="";
VIEWS.docs={
  ownSearch:true,
  after(){const sel=document.getElementById("docWh");if(sel)sel.addEventListener("change",()=>{App.ui.docWh=sel.value;App.ui.whOpenBox=true;App.render()});whSearchBind(document.querySelector(".whbox"))},
  actions:()=>App.can("stock")?Object.entries(App.DOCT).map(([k,d])=>`<button class="btn ${k==="in"?"pri":""}" data-act="whDoc" data-id="${k}|${esc(App.ui.docWh||App.cashWh()||"")}">+ ${d.one}</button>`).join(""):"",
  render(){
    const u=App.ui,q=u.docQ.toLowerCase(),showCost=App.can("cost");
    const docSort=u.docSortCol||"date",docDir=u.docSortDir||"desc",dirMul=docDir==="asc"?1:-1;
    const docQty=d=>(d.lines||[]).reduce((a,l)=>a+num(d.type==="inventory"?(num(l.counted)-num(l.expected)):l.qty),0);
    const docSum=d=>(d.lines||[]).reduce((a,l)=>a+num(l.cost)*num(d.type==="inventory"?(num(l.counted)-num(l.expected)):l.qty),0);
    const thSort=(id,label,cls="")=>`<th${cls?` class="${cls}"`:""}><button type="button" class="th-sort" data-act="docSort" data-id="${id}">${label}${docSort===id?(docDir==="asc"?" ↑":" ↓"):""}</button></th>`;
    const list=S["docs"].filter(d=>(!u.docType||d.type===u.docType)&&(!u.docStatus||d.status===u.docStatus)&&(!q||[d.num,d.note,(App.byId("suppliers",d.supplierId)||{}).name,(d.lines||[]).map(l=>l.name).join(" ")].join(" ").toLowerCase().includes(q))).sort((a,b)=>{if(docSort==="num")return dirMul*String(a.num||"").localeCompare(String(b.num||""),"ru",{numeric:true});if(docSort==="qty")return dirMul*(docQty(a)-docQty(b));if(docSort==="sum")return dirMul*(docSum(a)-docSum(b));if(docSort==="status")return dirMul*String(a.status||"").localeCompare(String(b.status||""),"ru");return dirMul*((a.createdAt>b.createdAt)-(a.createdAt<b.createdAt))});
    const moves=App.sortDesc(S.movements,"at").slice(0,50);
    const whAll=App.whs(true);if(!App.byId("warehouses",u.docWh))u.docWh=App.cashWh()||(whAll[0]||{}).id||"";
    const cw=App.byId("warehouses",u.docWh);

    // Сводные KPI по всем активным складам
    const activeWhs=App.whs(false);
    const activeProds=S.products.filter(p=>!p.archived);
    let allQty=0,allRetail=0,allCost=0,inStockSku=0;
    for(const p of activeProds){
      const pq=Math.max(0,App.qtyTotal(p));
      if(pq>0){inStockSku++;allQty+=pq;allRetail+=pq*num(p.price);allCost+=pq*num(p.cost);}
    }
    const draftDocsCnt=S.docs.filter(d=>d.status==="draft").length;
    const globalKpis=`<div class="tiles docs-kpis">
      <div class="tile"><span>Активных складов</span><b class="num">${activeWhs.length}</b><small>${cw?`Выбран: ${esc(cw.name)}`:"Склад не выбран"}</small></div>
      <div class="tile"><span>Всего на складах</span><b class="num">${allQty} шт.</b><small>В наличии: ${inStockSku} наименований</small></div>
      <div class="tile"><span>Остатки в рознице</span><b class="num">${money(allRetail)}</b><small>По всем складам сети</small></div>
      ${showCost
        ?`<div class="tile"><span>Остатки в закупке</span><b class="num">${money(allCost)}</b><small>Потенц. маржа: ${money(allRetail-allCost)}</small></div>`
        :`<div class="tile"><span>Складских документов</span><b class="num">${S.docs.length}</b><small>${draftDocsCnt?`Черновиков: ${draftDocsCnt}`:"Все проведены"}</small></div>`}
    </div>`;

    const whCards=whAll.length>1?`<div class="whgrid wh-cards-grid">${whAll.map(w=>{
      const ps=S.products.filter(p=>!p.archived&&App.qtyIn(p,w.id)>0),qn=ps.reduce((a,p)=>a+App.qtyIn(p,w.id),0),sumP=ps.reduce((a,p)=>a+App.qtyIn(p,w.id)*num(p.price),0);
      const uCnt=S.units.filter(x=>x.status==="in_stock"&&x.whId===w.id).length;
      return `<button type="button" class="whc ${w.id===u.docWh?"on":""} ${w.active===false?"off":""}" data-act="docWhPick" data-id="${esc(w.id)}">
        <div class="whc-head"><b>${esc(w.name)}</b><span class="pill ${w.id===u.docWh?"ok":"mute"}">${qn} шт.</span></div>
        <small>${esc(whLabel(w))}</small>
        <span class="whc-foot">${ps.length} поз.${uCnt?` · IMEI: ${uCnt}`:""} · <b>${money(sumP)}</b></span></button>`;
    }).join("")}</div>`:"";

    const whBox=`<section class="card whbox">
      <div class="whtop">
        <div class="fld grow"><label for="docWh">Управление складом</label>${App.sel("docWh",whAll.map(w=>[w.id,w.name+(w.pointId?"":" (общий)")+(w.active===false?" — отключён":"")]),u.docWh,'data-nodirty')}</div>
        ${cw?`<button type="button" class="btn" data-act="whStock" data-id="${esc(cw.id)}">Товары этого склада</button>`:""}
        ${App.can("receive")?'<a class="btn" href="#receive">Приёмка по IMEI</a>':""}
        ${App.can("settings")&&cw?`<button class="btn" data-act="whForm" data-id="${esc(cw.id)}">Настроить склад</button>`:""}
        ${App.can("settings")?'<button class="btn pri" data-act="whForm">+ Новый склад</button>':""}
      </div>
      ${whCards}
      ${cw?(()=>{const open=Boolean(u.whOpenBox),ps=S.products.filter(p=>App.qtyIn(p,cw.id)>0),qn=ps.reduce((a,p)=>a+App.qtyIn(p,cw.id),0);
        return `<button type="button" class="fsh whsum" data-act="whBoxT" aria-expanded="${open}">
          <span class="ft">Остатки склада «${esc(cw.name)}»</span>
          <span class="fsum">${qn} шт. · ${ps.length} поз. · в рознице ${money(ps.reduce((a,p)=>a+App.qtyIn(p,cw.id)*num(p.price),0))}</span>
          <span class="car"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transform:rotate(${open?180:0}deg);transition:transform .15s"><path d="M6 9l6 6 6-6"/></svg></span>
          <span class="totbtn">${open?"Свернуть список":"Показать товары на складе"}</span>
        </button>${open?whBody(cw.id,{noActs:false}):""}`})():'<div class="empty">Складов пока нет — создайте первый</div>'}
    </section>`;

    const tab=u.docsTab==="moves"?"moves":"docs";
    const sectionTabs=`<div class="docs-tabbar">
      <div class="seg" role="group" aria-label="Журнал склада">
        <button type="button" class="${tab==="docs"?"on":""}" data-act="docsTab" data-id="docs">Документы <b>${S.docs.length}</b></button>
        <button type="button" class="${tab==="moves"?"on":""}" data-act="docsTab" data-id="moves">Движения <b>${S.movements.length}</b></button>
      </div>
      <div class="row-f wrap">
        ${App.can("stock")&&cw?`<button type="button" class="btn sm pri" data-act="whDoc" data-id="in|${esc(cw.id)}">+ Приход</button>
        <button type="button" class="btn sm" data-act="whDoc" data-id="transfer|${esc(cw.id)}">⇄ Перемещение</button>
        <button type="button" class="btn sm" data-act="whDoc" data-id="inventory|${esc(cw.id)}">Инвентаризация</button>
        <button type="button" class="btn sm" data-act="whDoc" data-id="writeoff|${esc(cw.id)}">− Списание</button>`:""}
        <button type="button" class="btn sm" data-act="printBlankForm" data-id="transfer">Бланк перемещения</button>
        ${App.can("settings")?`<button type="button" class="btn sm" data-act="openDocTpl" data-id="transfer">Шаблоны накладных</button>`:""}
      </div>
    </div>`;

    const docsBlock=`<div class="card stock-tools-card">
      <div class="stock-tools">
        <div class="row-f wrap">
          <input id="docQ" type="search" placeholder="№, поставщик, товар" value="${esc(u.docQ)}" data-filter="docQ" aria-label="Поиск документа" style="flex:1 1 260px">
          ${App.sel("docStatus",[["","Любой статус"],["draft","Черновики"],["posted","Проведённые"],["cancelled","Отменённые"]],u.docStatus,'data-filter-sel="docStatus" aria-label="Статус"')}
          ${(u.docType||u.docStatus||u.docQ)?'<button type="button" class="btn sm ghost" data-act="docFilterReset">Сбросить ×</button>':""}
        </div>
        <div class="stock-qchips">
          <button class="chip ${!u.docType?"on":""}" data-act="docType" data-id="">Все <b>${S.docs.length}</b></button>
          ${Object.entries(App.DOCT).filter(([k])=>u.docType===k||S.docs.some(x=>x.type===k)).map(([k,d])=>`<button class="chip ${u.docType===k?"on":""}" data-act="docType" data-id="${k}">${d.label} <b>${S.docs.filter(x=>x.type===k).length}</b></button>`).join("")}
        </div>
      </div>
    </div>
    <section class="card stock-table-card"><div class="tbl-wrap"><table><thead><tr>${thSort("num","Документ")}${thSort("date","Дата")}<th>Склад</th><th>Поставщик / основание</th><th class="n">Строк</th>${thSort("qty","Кол-во","n")}${showCost?thSort("sum","Сумма","n"):""}${thSort("status","Статус")}<th class="n">Печать</th></tr></thead><tbody>
      ${list.map(d=>{const DT=App.DOCT[d.type];const qty=docQty(d),sum=docSum(d);
        return `<tr class="rowlink" data-act="openDoc" data-id="${esc(d.id)}"><td><span class="pill ${DT.cls}">${DT.one}</span> <b>${esc(d.num)}</b></td><td>${App.dtt(d.createdAt)}<span class="sub">${esc(App.nameOf(d.by))}</span></td>
        <td>${d.type==="transfer"?esc(App.whName(d.whFrom))+" → "+esc(App.whName(d.whTo)):esc(App.whName(App.docWarehouse(d)))}</td><td>${esc((App.byId("suppliers",d.supplierId)||{}).name||d.reason||d.note||"—")}</td>
        <td class="n num">${(d.lines||[]).length}</td><td class="n num">${d.type==="inventory"?(qty>0?"+":"")+qty:qty}</td>${showCost?`<td class="n num">${money(sum)}</td>`:""}<td>${statusDoc(d)}</td><td class="n"><button type="button" class="btn sm ghost" data-act="printStockDoc" data-id="${esc(d.id)}">Печать</button></td></tr>`}).join("")||'<tr><td colspan="9" class="empty">Документов по выбранному фильтру нет. Создайте приход, перемещение или инвентаризацию.</td></tr>'}
    </tbody></table></div></section>`;

    const movesBlock=`<section class="card stock-table-card"><div class="card-h" style="padding:10px 10px 4px"><h2>Последние 50 движений товаров</h2></div><div class="tbl-wrap"><table><thead><tr><th>Когда</th><th>Товар</th><th>Операция</th><th>Склад</th><th class="n">Кол-во</th><th>Документ / основание</th><th>Сотрудник</th></tr></thead><tbody>
      ${moves.map(m=>`<tr><td>${App.dtt(m.at)}</td><td><b>${esc(m.productName)}</b></td><td>${esc(App.MOVE[m.type]||m.type)}</td><td>${esc(App.whName(m.whId))}</td><td class="n num"><span class="pill ${num(m.qty)>0?"ok":"mute"}">${num(m.qty)>0?"+":""}${num(m.qty)}</span></td><td>${esc(m.ref)}${m.note?'<span class="sub">'+esc(m.note)+"</span>":""}</td><td>${esc(App.nameOf(m.by))}</td></tr>`).join("")||'<tr><td colspan="7" class="empty">Движений пока нет</td></tr>'}
    </tbody></table></div></section>`;

    return `${warehouseSectionBridge("docs")}${globalKpis}${whBox}${sectionTabs}${tab==="moves"?movesBlock:docsBlock}`;
  }
};
const statusDoc=d=>d.status==="posted"?'<span class="pill ok">проведён</span>':d.status==="cancelled"?'<span class="pill bad">отменён</span>':'<span class="pill mute">черновик</span>';
ACT.docType=k=>{App.ui.docType=k;App.render()};
ACT.docFilterReset=()=>{App.ui.docType="";App.ui.docStatus="";App.ui.docQ="";App.render()};
ACT.docSort=col=>{const cur=App.ui.docSortCol||"date",curDir=App.ui.docSortDir||"desc";if(cur===col)App.ui.docSortDir=curDir==="asc"?"desc":"asc";else{App.ui.docSortCol=col;App.ui.docSortDir=col==="date"?"desc":"asc";}App.render()};

/* ---------- редактор документа ---------- */
let D=null;
App.docSet=fn=>{if(D){fn(D);docEditor()}};
ACT.newDoc=(type,prefill)=>{
  const destination=prefill?.destination;
  if(!App.can("stock"))return App.toast("Нет права работать со складом");
  const wh=destination||App.cashWh(),whs=App.whs();
  if(!wh)return App.toast("Сначала создайте склад в «Настройки → Точки и склады»");
  D={id:null,type,num:"(новый)",status:"draft",whFrom:type==="transfer"?(destination?(prefill.source||App.posWarehouse()):(whs.find(w=>w.id!==wh&&!App.isServiceWarehouse(w.id))?.id||"")):wh,whTo:wh,
    supplierId:"",reason:type==="writeoff"?App.WRITEOFF_REASONS[0]:"",note:"",lines:[],catId:""};
  if(type==="inventory")D.whTo=wh;
  if(prefill&&prefill.productId)D.lines.push(prefill);
  docEditor();
};
ACT.quickDoc=arg=>{const [type,pid]=arg.split("|"),p=App.byId("products",pid);App.closeModal();
  ACT.newDoc(type,{productId:pid,name:p.name,qty:p.trackSerial?0:1,cost:num(p.cost),newUnits:[],unitIds:[],foundCodes:[]});
  if(type!=="in"){const w=App.whs().find(w=>App.qtyIn(p,w.id)>0);if(w){D.whFrom=w.id;D.whTo=type==="transfer"?(App.whs().find(x=>x.id!==w.id)||w).id:w.id}docEditor()}};
ACT.openDoc=id=>{const d=App.byId("docs",id);if(!d)return;D=App.clean(d);docEditor()};
function docWh(){return App.docWarehouse(D)}
function serviceDocument(){
  return App.isServiceWarehouse(docWh())||(D.type==="transfer"&&App.isServiceWarehouse(D.whTo));
}
function serviceCandidate(p){
  if(!App.eligibleServicePart(p))return false;
  if(D.type==="inventory")return App.servicePart(p,D.whTo);
  return D.type==="in"||App.qtyIn(p,D.whFrom)>0;
}
function docEditor(editedField){
  const T=App.DOCT[D.type],ro=D.status!=="draft",cost=App.can("cost"),inv=D.type==="inventory";
  const whSel=(id,label,v)=>App.fld(id,label,App.sel(id,App.whOpts(),v,(ro?"disabled ":"")+'data-d="'+(id==="dFrom"?"whFrom":"whTo")+'"'));
  let headF="";
  if(D.type==="in")headF=whSel("dTo","На склад",D.whTo)+App.fld("dSup","Поставщик",App.sel("dSup",[["","—"],...S.suppliers.map(s=>[s.id,s.name])],D.supplierId,(ro?"disabled ":"")+'data-d="supplierId"'))+App.fld("dInvNo","Накладная поставщика",App.inp("dInvNo",D.invoice||"","text","№ и дата",(ro?"disabled ":"")+'data-d="invoice"'));
  if(D.type==="transfer")headF=whSel("dFrom","Откуда",D.whFrom)+whSel("dTo","Куда",D.whTo);
  if(D.type==="writeoff")headF=whSel("dFrom","Со склада",D.whFrom)+App.fld("dReason","Причина",App.sel("dReason",App.WRITEOFF_REASONS,D.reason,(ro?"disabled ":"")+'data-d="reason"'));
  if(D.type==="supret")headF=whSel("dFrom","Со склада",D.whFrom)+App.fld("dSup","Поставщик",App.sel("dSup",[["","—"],...S.suppliers.map(s=>[s.id,s.name])],D.supplierId,(ro?"disabled ":"")+'data-d="supplierId"'));
  if(inv)headF=whSel("dTo","Склад",D.whTo)+App.fld("dCat","Категория (необязательно)",App.sel("dCat",[["","Все товары"],...App.catOpts(false)],D.catId||"",(ro?"disabled ":"")+'data-d="catId"'));
  const wh=docWh();
  let sumQ=0,sumC=0,plusC=0,minusC=0;
  const rows=D.lines.map((l,k)=>{const p=App.byId("products",l.productId);const have=p?App.qtyIn(p,wh):0;
    if(p&&p.trackSerial){const R=serialRow(l,k,p,{ro,cost,inv,wh});sumQ+=R.q;sumC+=R.c;if(R.c>0)plusC+=R.c;else minusC+=R.c;return R.html}
    if(inv){const diff=num(l.counted)-num(l.expected);sumQ+=diff;const c=diff*num(l.cost);if(c>0)plusC+=c;else minusC+=c;
      return `<tr class="${l.counted===""||l.counted==null?"":diff?"diffrow":""}"><td>${esc(l.name)}${p&&p.serial?'<span class="sub">'+App.codeLbl(p)+" "+esc(p.serial)+"</span>":""}</td><td class="n">${num(l.expected)}</td>
      <td class="n"><input type="number" min="0" id="lc${k}" data-line="${k}" data-lf="counted" value="${l.counted==null?"":esc(l.counted)}" placeholder="?" ${ro?"disabled":""} aria-label="Фактически"></td>
      <td class="n" data-doc-calc>${l.counted===""||l.counted==null?'<span class="muted">не посчитан</span>':diff?`<span class="pill ${diff>0?"ok":"bad"}">${diff>0?"+":""}${diff}</span>`:'<span class="pill">0</span>'}</td>${cost?`<td class="n" data-doc-calc>${money(diff*num(l.cost))}</td>`:""}</tr>`}
    sumQ+=num(l.qty);sumC+=num(l.qty)*num(l.cost);
    const short=!ro&&D.type!=="in"&&num(l.qty)>have;
    return `<tr><td data-doc-calc>${esc(l.name)}${short?`<span class="sub bad">на складе только ${have}</span>`:""}</td>${D.type!=="in"?`<td class="n">${have}</td>`:""}
      <td class="n">${ro?num(l.qty):`<div class="cl-q" style="justify-content:flex-end"><button type="button" class="btn sm" data-act="docLineStep" data-id="${k}|-1" aria-label="Меньше">−</button><input type="number" min="1" id="lq${k}" data-line="${k}" data-lf="qty" value="${num(l.qty)}" aria-label="Количество" style="width:58px;text-align:center"><button type="button" class="btn sm" data-act="docLineStep" data-id="${k}|1" aria-label="Больше">+</button></div>`}</td>
      ${cost?`<td class="n">${D.type==="in"?`<input type="number" min="0" id="lk${k}" data-line="${k}" data-lf="cost" value="${num(l.cost)}" ${ro?"disabled":""} aria-label="Закупка">`:money(l.cost)}</td><td class="n" data-doc-calc>${money(num(l.qty)*num(l.cost))}</td>`:""}
      <td class="n">${ro?"":`<button class="btn sm ghost danger" data-act="docDelLine" data-id="${k}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</td></tr>`});
  const totals=inv?`<span>Строк</span><span>${D.lines.length}</span><span>Излишки</span><span>${cost?money(plusC):""}</span><span>Недостача</span><span>${cost?money(minusC):""}</span><span>Итог в шт.</span><span>${sumQ>0?"+":""}${sumQ}</span>`:`<span>Всего, шт.</span><span>${sumQ}</span>${cost?`<span>Сумма</span><span>${money(sumC)}</span>`:""}`;
  if(editedField){
    const row=editedField.closest("tr"),fragment=document.createElement("tbody");
    fragment.innerHTML=rows[+editedField.dataset.line];
    const next=fragment.firstElementChild,cells=next.querySelectorAll("[data-doc-calc]");
    row.className=next.className;
    row.querySelectorAll("[data-doc-calc]").forEach((cell,i)=>{cell.innerHTML=cells[i].innerHTML});
    $("#docTotals").innerHTML=totals;
    return;
  }
  const thead=inv?`<th>Товар</th><th class="n">По учёту</th><th class="n">Факт</th><th class="n">Разница</th>${cost?'<th class="n">Сумма</th>':""}`
    :`<th>Товар</th>${D.type!=="in"?'<th class="n">Есть</th>':""}<th class="n">Кол-во</th>${cost?`<th class="n">${D.type==="in"?"Закупка":"Себест."}</th><th class="n">Сумма</th>`:""}<th></th>`;
  const html=App.head(T.one+" "+esc(D.num),statusDoc(D))+`
    <div class="form">${headF}${App.fld("dNote","Комментарий",App.inp("dNote",D.note||"","text","",(ro?"disabled ":"")+'data-d="note"'),"full")}</div>
    ${!ro?`<div class="row-f">${inv?`<button class="btn" data-act="invFill">Заполнить по учёту</button><button class="btn" data-act="invZero">Непосчитанные = 0</button>`:""}${D.type==="transfer"&&!serviceDocument()?`<button type="button" class="btn" data-act="trFill">Заполнить остатками склада</button>`:""}<div class="fld grow"><label for="dQ">${inv?"Скан или поиск: +1 к факту":"Добавить товар (кликните для списка, введите название, ШК или IMEI)"}</label><input id="dQ" type="search" autocomplete="off" data-live="1" placeholder="Товар, ШК, IMEI"><div class="pick" id="dPick" hidden></div></div></div>`:""}
    <div class="tbl-wrap"><table class="cart"><thead><tr>${thead}</tr></thead><tbody>${rows.join("")||`<tr><td colspan="6" class="empty">${inv?"Нажмите «Заполнить по учёту» или сканируйте товары":"Добавьте строки"}</td></tr>`}</tbody></table></div>
    <div class="sumlines" id="docTotals">${totals}</div>
    ${D.postedAt?`<p class="muted">Проведён ${App.dtt(D.postedAt)}${D.cancelledAt?" · отменён "+App.dtt(D.cancelledAt):""}</p>`:""}
    <div class="acts">
      ${D.id?`<button class="btn" data-act="printStockDoc" data-id="${esc(D.id)}">Печать</button>`:""}${App.can("settings")?`<button class="btn ghost" data-act="openDocTpl" data-id="transfer">⚙ Шаблон</button>`:""}
      ${D.id&&D.status==="draft"?`<button class="btn danger" data-act="docDelete">Удалить черновик</button>`:""}
      ${D.status==="posted"&&App.can("docCancel")?`<button class="btn danger" data-act="docCancel">Отменить проведение</button>`:""}
      ${!ro?`<button class="btn" data-act="stockDocSave">Сохранить черновик</button>${App.can("docPost")?`<button class="btn pri" data-act="docPost">Провести</button>`:""}`:""}
    </div>`;
  if($("#scrim").hidden){App.openModal(html,{wide:true})}
  else{const m=$("#modal"),f=document.activeElement&&document.activeElement.id,sc=m.parentElement.scrollTop;m.className="modal wide";m.innerHTML=html;App.modalRefresh=null;
    if(f){const el=document.getElementById(f);if(el)el.focus()}m.parentElement.scrollTop=sc}
  bindDoc();
}
function bindDoc(){
  document.querySelectorAll("#modal [data-d]").forEach(el=>el.addEventListener("change",()=>{D[el.dataset.d]=el.value;if(["whFrom","whTo","catId"].includes(el.dataset.d)){if(D.type==="inventory"&&D.lines.length&&el.dataset.d!=="catId"){D.lines=[];App.toast("Склад изменён: строки очищены")}docEditor()}}));
  document.querySelectorAll("#modal [data-d]").forEach(el=>{if(el.tagName==="INPUT")el.addEventListener("input",()=>D[el.dataset.d]=el.value)});
  document.querySelectorAll("#modal [data-line]").forEach(el=>{
    const setValue=()=>{const l=D.lines[+el.dataset.line],k=el.dataset.lf;l[k]=k==="counted"&&el.value===""?"":num(el.value)};
    if(el.type==="number"){el.addEventListener("keydown",e=>{if(e.key==="-"||e.key==="e"||e.key==="E")e.preventDefault()});el.addEventListener("paste",e=>{const t=(e.clipboardData||window.clipboardData).getData("text");if(t.trimStart().startsWith("-")){e.preventDefault();el.value=t.replace(/^\s*-+/,"");setValue();docEditor(el)}})}el.addEventListener("input",()=>{setValue();docEditor(el)});
    el.addEventListener("change",()=>{setValue();docEditor(el)});
  });
  const scanManyDoc=(el,raw)=>{
    const k=+el.dataset.uscan,codes=String(raw||"").split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean);
    el.value="";if(!codes.length)return;
    let ok=0;codes.forEach(c=>{if(lineScan(k,c))ok++});
    if(codes.length>1)App.toast("Добавлено "+ok+" из "+codes.length);
    if(ok){docEditor();setTimeout(()=>{const x=document.querySelector(`#modal [data-uscan="${k}"]`);if(x)x.focus()},0)}
  };
  document.querySelectorAll("#modal [data-uscan]").forEach(el=>{
    el.addEventListener("keydown",e=>{if(e.key!=="Enter")return;e.preventDefault();scanManyDoc(el,el.value)});
    el.addEventListener("paste",e=>{const t=(e.clipboardData||window.clipboardData).getData("text");if(String(t||"").trim().split(/[\s,;]+/).length>1){e.preventDefault();scanManyDoc(el,t)}});
  });
  document.querySelectorAll("#modal [data-unf]").forEach(el=>el.addEventListener("change",()=>{const [k,j,f]=el.dataset.unf.split("|");const u=D.lines[+k].newUnits[+j];if(u)u[f]=el.value}));
  document.querySelectorAll("#modal [data-upick]").forEach(el=>el.addEventListener("change",()=>{const [k,id]=el.dataset.upick.split("|");const l=D.lines[+k];
    l.unitIds=el.checked?[...new Set([...(l.unitIds||[]),id])]:(l.unitIds||[]).filter(x=>x!==id);docEditor()}));
  if(D.status==="draft")App.productPicker("dQ","dPick",{wh:docWh,inStock:false,filterProduct:serviceDocument()?serviceCandidate:null,showCost:App.can("cost"),onPick:(p,u)=>{
    if(p.trackSerial){pickSerial(p,u);return}
    const ex=D.lines.find(l=>l.productId===p.id);
    if(D.type==="inventory"){if(ex)ex.counted=num(ex.counted)+1;else D.lines.push({productId:p.id,name:p.name,expected:App.qtyIn(p,D.whTo),counted:1,cost:num(p.cost)})}
    else if(ex)ex.qty=num(ex.qty)+1;else D.lines.push({productId:p.id,name:p.name,qty:1,cost:num(p.cost)});
    docEditor();setTimeout(()=>{const q=document.getElementById("dQ");if(q)q.focus()},0)}});
}
ACT.docDelLine=k=>{D.lines.splice(+k,1);docEditor()};
ACT.docLineStep=arg=>{const [k,d]=String(arg).split("|"),l=D&&D.lines[+k];if(!l)return;l.qty=Math.max(1,num(l.qty)+ +d);docEditor()};
ACT.trFill=()=>{
  if(!D||D.type!=="transfer"||!D.whFrom||serviceDocument())return;
  const ex=new Set(D.lines.map(l=>l.productId));
  let added=0;
  S.products.filter(p=>!p.archived&&App.qtyIn(p,D.whFrom)>0&&!ex.has(p.id)).sort((a,b)=>App.coll(a.name,b.name)).forEach(p=>{
    if(p.trackSerial){
      const uIds=App.unitsOf(p.id,{wh:D.whFrom}).map(u=>u.id);
      if(uIds.length){D.lines.push({productId:p.id,name:p.name,qty:uIds.length,cost:num(p.cost),newUnits:[],unitIds:uIds,foundCodes:[]});added++;}
    }else{
      D.lines.push({productId:p.id,name:p.name,qty:App.qtyIn(p,D.whFrom),cost:num(p.cost),newUnits:[],unitIds:[],foundCodes:[]});added++;
    }
  });
  if(!added)return App.toast("На складе отправления нет других товаров с остатком");
  docEditor();App.toast("Добавлено позиций со склада: "+added);
};
ACT.docUnitDel=v=>{const [k,j]=v.split("|").map(Number),l=D.lines[k];if(!l)return;if(D.type==="in")l.newUnits.splice(j,1);else if(D.type==="inventory")l.foundCodes.splice(j,1);docEditor()};

function serialRow(l,k,p,{ro,cost,inv}){
  l.newUnits=l.newUnits||[];l.unitIds=l.unitIds||[];l.foundCodes=l.foundCodes||[];
  const scan=ro?"":`<input class="uscan" data-uscan="${k}" placeholder="Сканируйте ${App.codeName(p)} и нажмите Enter" autocomplete="off" aria-label="${App.codeName(p)}">`;
  const tag='<span class="pill info">'+App.codeLbl(p)+'</span> ';
  if(inv){
    const inWh=App.unitsOf(p.id,{wh:D.whTo}),found=l.foundCodes,exp=ro?num(l.expected):inWh.length,cnt=found.length,diff=cnt-exp,c=diff*num(l.cost);
    const missing=ro?[]:inWh.filter(u=>!found.some(x=>[u.imei,u.imei2,u.serialNo].some(y=>y&&y.toLowerCase()===String(x).toLowerCase())));
    return {q:diff,c,html:`<tr class="${diff?"diffrow":""}"><td>${tag}${esc(l.name)}</td><td class="n">${exp}</td><td class="n"><b>${cnt}</b></td>
      <td class="n">${diff?`<span class="pill ${diff>0?"ok":"bad"}">${diff>0?"+":""}${diff}</span>`:'<span class="pill">0</span>'}</td>${cost?`<td class="n">${money(c)}</td>`:""}</tr>
      <tr class="subrow"><td colspan="${cost?5:4}">${scan}<div class="chips">${found.map((x,j)=>`<span class="pill ok">${esc(x)}${ro?"":` <button class="x" data-act="docUnitDel" data-id="${k}|${j}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</span>`).join("")}</div>
      ${missing.length?`<div class="sub bad" style="margin-top:4px">Не найдены (будут списаны как недостача): ${missing.map(u=>esc(App.unitCode(u))).join(", ")}</div>`:""}</td></tr>`};
  }
  if(D.type==="in"){
    const n=l.newUnits.length,c=n*num(l.cost);
    return {q:n,c,html:`<tr><td>${tag}${esc(l.name)}</td><td class="n"><b>${n}</b></td>
      ${cost?`<td class="n"><input type="number" min="0" id="lk${k}" data-line="${k}" data-lf="cost" value="${num(l.cost)}" ${ro?"disabled":""} aria-label="Закупка"></td><td class="n" data-doc-calc>${money(c)}</td>`:""}
      <td class="n">${ro?"":`<button class="btn sm ghost danger" data-act="docDelLine" data-id="${k}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</td></tr>
      <tr class="subrow"><td colspan="${cost?5:3}">${scan}
      ${n?`<table class="units"><thead><tr><th>${App.codeLbl(p)}</th><th>Состояние</th><th>АКБ, %</th>${App.can("price")?"<th>Цена экз., ₽</th>":""}<th></th></tr></thead><tbody>
      ${l.newUnits.map((u,j)=>`<tr><td><b>${esc(u.imei||u.serial_no)}</b>${u.warn?`<span class="sub warn">${esc(u.warn)}</span>`:""}</td>
        <td>${ro?esc(u.condition||""):`<select data-unf="${k}|${j}|condition" aria-label="Состояние">${App.CONDS.map(x=>`<option${(u.condition||p.condition)===x?" selected":""}>${x}</option>`).join("")}</select>`}</td>
        <td><input type="number" min="0" max="100" value="${esc(u.battery_health||"")}" data-unf="${k}|${j}|battery_health" ${ro?"disabled":""} aria-label="АКБ" style="width:70px"></td>
        ${App.can("price")?`<td><input type="number" min="0" value="${esc(u.price||"")}" data-unf="${k}|${j}|price" ${ro?"disabled":""} placeholder="${num(p.price)}" aria-label="Цена экземпляра" style="width:100px"></td>`:""}
        <td class="n">${ro?"":`<button class="btn sm ghost" data-act="docUnitDel" data-id="${k}|${j}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</td></tr>`).join("")}</tbody></table>`:'<div class="muted">Отсканируйте каждый экземпляр — количество посчитается само</div>'}</td></tr>`};
  }
  const avail=ro?[]:App.unitsOf(p.id,{wh:D.whFrom}),sel=l.unitIds,n=sel.length,c=n*num(l.cost);
  const shown=ro?sel.map(id=>App.byId("units",id)).filter(Boolean):avail.concat(sel.map(id=>App.byId("units",id)).filter(u=>u&&!avail.includes(u)));
  return {q:n,c,html:`<tr><td>${tag}${esc(l.name)}</td><td class="n">${ro?"":avail.length}</td><td class="n"><b>${n}</b></td>
    ${cost?`<td class="n">${money(l.cost)}</td><td class="n">${money(c)}</td>`:""}<td class="n">${ro?"":`<button class="btn sm ghost danger" data-act="docDelLine" data-id="${k}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</td></tr>
    <tr class="subrow"><td colspan="${cost?6:4}">${scan}<div class="chips">${shown.map(u=>{const bad=!ro&&!avail.includes(u);
      return `<label class="chk ${bad?"bad":""}"><input type="checkbox" data-upick="${k}|${esc(u.id)}" ${sel.includes(u.id)?"checked":""} ${ro?"disabled":""}> ${esc(App.unitLabel(u))}${bad?" — нет на складе":""}</label>`}).join("")||'<span class="muted">Нет экземпляров на складе «'+esc(App.whName(D.whFrom))+'»</span>'}</div></td></tr>`};
}
function lineScan(k,raw){
  const l=D.lines[k],p=l&&App.byId("products",l.productId);if(!p)return false;
  const pc=App.parseCode(raw,App.isPhone(p));if(!pc)return false;const code=pc.imei||pc.serial_no;
  const u=App.findUnit(code);
  if(D.type==="in"){
    if(D.lines.some(x=>(x.newUnits||[]).some(n=>(n.imei||n.serial_no)===code))){App.toast("Этот код уже есть в документе");return false}
    if(u&&["in_stock","reserved","in_repair"].includes(u.status)){App.toast(App.codeLbl(p)+" "+code+" уже числится на складе: «"+(App.byId("products",u.productId)||{}).name+"»");return false}
    if(u)App.toast("Этот экземпляр уже был в базе ("+(App.UNIT_ST[u.status]||[u.status])[0].toLowerCase()+") — вернётся на склад");
    else if(pc.warn)App.toast(pc.warn);
    l.newUnits.push({imei:pc.imei||"",serial_no:pc.serial_no||"",condition:p.condition,battery_health:"",price:"",warn:pc.warn||""});return true;
  }
  if(D.type==="inventory"){
    if(l.foundCodes.some(x=>x.toLowerCase()===code.toLowerCase())){App.toast("Уже отсканирован");return false}
    if(!u){App.toast(App.codeLbl(p)+" "+code+" не числится в базе — оформите приход");return false}
    if(u.productId!==p.id){App.toast("Это «"+(App.byId("products",u.productId)||{}).name+"»");return false}
    if(u.status!=="in_stock"){App.toast("Числится как «"+(App.UNIT_ST[u.status]||[u.status])[0]+"»");return false}
    l.foundCodes.push(App.unitCode(u));return true;
  }
  if(!u){App.toast(App.codeLbl(p)+" "+code+" не найден");return false}
  if(u.productId!==p.id){App.toast("Это «"+(App.byId("products",u.productId)||{}).name+"»");return false}
  if(u.status!=="in_stock"||u.whId!==D.whFrom){App.toast("Этого экземпляра нет на складе «"+App.whName(D.whFrom)+"»");return false}
  if(!l.unitIds.includes(u.id))l.unitIds.push(u.id);return true;
}
function pickSerial(p,u){
  let k=D.lines.findIndex(l=>l.productId===p.id);
  if(k<0){D.lines.push({productId:p.id,name:p.name,qty:0,cost:num(p.cost),expected:D.type==="inventory"?App.unitsOf(p.id,{wh:D.whTo}).length:0,counted:"",newUnits:[],unitIds:[],foundCodes:[]});k=D.lines.length-1}
  if(u)lineScan(k,App.unitCode(u));
  docEditor();setTimeout(()=>{const x=document.querySelector(`#modal [data-uscan="${k}"]`);if(x&&!u)x.focus();else{const q=document.getElementById("dQ");if(q)q.focus()}},0);
}
ACT.invFill=()=>{
  const ex=new Set(D.lines.map(l=>l.productId));
  S.products.filter(p=>!p.archived&&App.inCat(p,D.catId)&&(App.qtyIn(p,D.whTo)!==0)&&!ex.has(p.id)).sort((a,b)=>String(a.name).localeCompare(b.name))
    .forEach(p=>D.lines.push({productId:p.id,name:p.name,expected:App.qtyIn(p,D.whTo),counted:"",cost:num(p.cost),foundCodes:[],newUnits:[],unitIds:[]}));
  D.lines.forEach(l=>{const p=App.byId("products",l.productId);if(p)l.expected=p.trackSerial?App.unitsOf(p.id,{wh:D.whTo}).length:App.qtyIn(p,D.whTo)});
  docEditor();
};
ACT.invZero=()=>{D.lines.forEach(l=>{const p=App.byId("products",l.productId);if(!(p&&p.trackSerial)&&(l.counted===""||l.counted==null))l.counted=0});docEditor()};
function docHead(){return{type:D.type,wh_from:D.whFrom||null,wh_to:D.whTo||null,supplier_id:D.supplierId||null,invoice:D.invoice||null,reason:D.reason||null,category_id:D.catId||null,note:D.note||null}}
function docLines(){return D.lines.map(l=>{const p=App.byId("products",l.productId),ser=!!(p&&p.trackSerial);
  const extra={new_units:ser&&D.type==="in"?(l.newUnits||[]).map(cleanUnit):[],unit_ids:ser?(l.unitIds||[]):[],found_codes:ser&&D.type==="inventory"?(l.foundCodes||[]):[]};
  if(D.type==="inventory")return Object.assign({product_id:l.productId,expected:num(l.expected),counted:ser?(l.foundCodes||[]).length:(l.counted===""||l.counted==null?null:num(l.counted)),cost:num(l.cost)},extra);
  return Object.assign({product_id:l.productId,qty:ser?(D.type==="in"?(l.newUnits||[]).length:(l.unitIds||[]).length):num(l.qty),cost:num(l.cost)},extra)})}
const cleanUnit=u=>{const o={};["imei","imei2","serial_no","condition","battery_health","price","kit","diagnostics"].forEach(k=>{if(u[k]!==""&&u[k]!=null)o[k]=String(u[k]).trim()});return o};
async function saveStockDoc(post){
  const current=D,head=docHead();
  if(!D.id)head.request_id=D.requestId||(D.requestId=App.uuid());
  const d=await App.api.doc(head,docLines(),post,D.id||null);
  current.id=d.id;current.num=d.num;
}
function docCheck(post=false){
  if(!D.lines.length)return "Добавьте хотя бы одну строку";
  if(D.type==="transfer"&&(!D.whFrom||!D.whTo))return "Выберите оба склада";
  if(serviceDocument()){
    for(const line of D.lines){
      const p=App.byId("products",line.productId);
      if(!App.eligibleServicePart(p))return "Уберите из документа сервиса «"+line.name+"»";
      if(post&&["transfer","writeoff","supret"].includes(D.type)&&App.qtyIn(p,D.whFrom)<num(line.qty))
        return "Недостаточно «"+p.name+"» на складе «"+App.whName(D.whFrom)+"»";
    }
  }
  if(D.type==="transfer"&&D.whFrom===D.whTo)return "Склады отправления и назначения совпадают";
  for(let i=0;i<D.lines.length;i++){const l=D.lines[i],p=App.byId("products",l.productId),ser=p&&p.trackSerial;if(ser){
    if(D.type==="in"&&!(l.newUnits||[]).length)return "Отсканируйте "+App.codeName(p)+" для «"+p.name+"»";
    if(["transfer","writeoff","supret"].includes(D.type)&&!(l.unitIds||[]).length)return "Отметьте экземпляры ("+App.codeLbl(p)+") для «"+p.name+"»"}
  else if(D.type==="inventory"){if(l.counted!==""&&l.counted!=null&&(!Number.isSafeInteger(num(l.counted))||num(l.counted)<0)){const el=document.getElementById("lc"+i);if(el)el.focus();return "Введите целое фактическое количество от нуля"}}else if(!Number.isSafeInteger(num(l.qty))||num(l.qty)<=0){const el=document.getElementById("lq"+i);if(el)el.focus();return "Введите целое количество больше нуля"}if(D.type==="in"&&num(l.cost)<0){const el=document.getElementById("lk"+i);if(el)el.focus();return "Закупка: не может быть меньше нуля"}}
  return "";
}
const savingDocs=new WeakSet();
async function submitDocument(btn,action){
  const current=D;
  if(!current||btn.disabled||savingDocs.has(current))return;
  savingDocs.add(current);
  btn.disabled=true;
  try{
    const message=await action();
    App.toast(message);
    if(D===current&&btn.isConnected)App.closeModal();
  }catch(x){App.toast(x.message)}
  finally{savingDocs.delete(current);btn.disabled=false}
}
ACT.stockDocSave=(_,btn)=>submitDocument(btn,async()=>{
  const current=D,e=docCheck();if(e)throw new Error(e);
  await saveStockDoc(false);
  return "Черновик "+current.num+" сохранён";
});
ACT.docPost=(_,btn)=>submitDocument(btn,async()=>{
  const current=D,e=docCheck(true);if(e)throw new Error(e);
  if(D.type==="inventory"&&D.lines.some(l=>{const p=App.byId("products",l.productId);return !(p&&p.trackSerial)&&(l.counted===""||l.counted==null)}))throw new Error("Не все строки посчитаны. Введите факт или нажмите «Непосчитанные = 0»");
  await saveStockDoc(true);
  return "Документ "+current.num+" проведён";
});
ACT.docCancel=(_,el)=>{
  if(!App.confirm2(el,"Откатить все движения? Нажмите ещё раз"))return;
  return submitDocument(el,async()=>{
    await App.api.rpc("cancel_doc",{p_doc:D.id},["stock_docs","stock","stock_movements","products","audit_log","units","repairs","tasks","fin_ops","fin_accounts","debts","purchase_orders"]);
    return "Проведение отменено";
  });
};
ACT.docDelete=async(_,el)=>{if(!App.confirm2(el,"Удалить черновик? Нажмите ещё раз"))return;try{await App.api.remove("stock_docs",D.id);App.closeModal();App.toast("Черновик удалён")}catch(x){App.toast(x.message)}};
})();
