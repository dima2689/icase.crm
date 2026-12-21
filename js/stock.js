/* iCase CRM v3 · товары, массовое редактирование, анализ цен с iPhoriya/поставщиками и складские документы (v52) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;

/* ======================= ТОВАРЫ И ЦЕНООБРАЗОВАНИЕ ======================= */
TITLES.stock="Товары";
TITLES.pricing="Анализ цен";
Object.assign(App.ui,{
  stockQ:"",stockWh:"",docWh:"",docsTab:"balance",
  unitQ:"",unitWh:"",unitSt:"in_stock",unitCond:"",
  paQ:"",paCat:"",paFilter:"comparable",paStock:"all",paSort:"diff_desc",paLimit:250,paRefreshing:false,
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
  if(!force&&App.marketCatalog?.error&&App.marketCatalog.user===App.me.id)return;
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
const idleReady=()=>!S.products.stockIncomplete&&App.reportReady(['sales','products','units','preorders','points','warehouses','settings']);
let salesRef,salesPoint,lastSales;
// Спрос считаем по точке продажи, свободный остаток — по выбранному складу.
function idleFilter(wh,qty){
  const point=App.byId('warehouses',wh)?.pointId||'',today=App.dayIndex(Date.now());
  const limit=num(App.settings().deadDays||60);
  if(salesRef!==S.sales||salesPoint!==point){
    salesRef=S.sales;salesPoint=point;lastSales=new Map();
    for(const sale of salesRef){
      if(point&&sale.pointId!==point)continue;
      const day=App.dayIndex(sale.createdAt);
      for(const i of sale.items||[])
        if(i.productId&&day>(lastSales.get(i.productId)??-Infinity))lastSales.set(i.productId,day);
    }
  }
  const days=lastSales,cutoff=today-limit;
  return p=>(days.get(p.id)??(p.createdAt?App.dayIndex(p.createdAt):NaN))<=cutoff&&App.retailProduct(p)&&qty(p)>0;
}
App.isDead=(p,wh='')=>idleReady()&&idleFilter(wh,x=>App.freeQty(x,wh))(p);
const brandOf=p=>(p.brand||"").trim()||"Без бренда";
const AVAIL=[["all","Любой остаток"],["in","Есть свободные"],["out","Нет свободных"],["low","Ниже минимума"],["dead","Залежались"],["serial","Сверить IMEI / S/N"]];
const serialReady=()=>!S.products.stockIncomplete&&App.reportReady(['products','units','points','warehouses','settings']);
const visibleWarehouse=w=>App.can('allPoints')||!!w?.pointId&&w.pointId===App.me.pointId;
const visibleStockWhs=()=>App.retailWhs().filter(visibleWarehouse);
function visibleBalance(p,wh){
  if(App.can('allPoints'))return App.stockBalance(p,wh);
  const stock=Object.fromEntries(Object.entries(p.stock||{}).filter(([id])=>visibleWarehouse(App.byId('warehouses',id))));
  return App.stockBalance({...p,stock},wh);
}
// Compare each warehouse separately: a missing unit and an extra one must not cancel out.
// Offline sales still belong to both server snapshots until their receipts sync.
function serialAudit(wh){
  const scope=new Set(visibleStockWhs().filter(w=>!wh||w.id===wh).map(w=>w.id));
  const rows=new Map(),codes=new Map(),seen=new Set(),issues=new Map();
  const rowFor=(pid,id)=>{
    if(!rows.has(pid))rows.set(pid,new Map());
    const group=rows.get(pid);
    if(!group.has(id))group.set(id,{id,qty:0,count:0,duplicate:'',missing:0});
    return group.get(id);
  };
  for(const p of S.products)if(p.trackSerial)for(const [id,n] of Object.entries(p.stock||{})){
    if(scope.has(id)&&num(n))rowFor(p.id,id).qty=num(n);
  }
  for(const u of S.units){
    if(!scope.has(u.whId)||!['in_stock','reserved'].includes(u.status)||seen.has(u.id))continue;
    if(!App.byId('products',u.productId)?.trackSerial)continue;
    seen.add(u.id);
    const row=rowFor(u.productId,u.whId);
    row.count++;
    const labels=new Set([u.imei,u.imei2,u.serialNo].map(c=>String(c||'').trim().toUpperCase()).filter(Boolean));
    if(!labels.size)row.missing++;
    for(const key of labels){
      const other=codes.get(key);
      if(other){other.duplicate||=key;row.duplicate||=key}
      else codes.set(key,row);
    }
  }
  for(const [pid,group] of rows){
    const diff=[...group.values()].filter(r=>r.qty!==r.count||r.duplicate||r.missing);
    if(diff.length)issues.set(pid,diff);
  }
  return issues;
}
function serialNote(rows){
  return rows?.map(r=>`<div class="badc serial-note">${esc(App.whName(r.id))}: остаток ${r.qty}, устройств ${r.count}${r.missing?' · без кода: '+r.missing:''}${r.duplicate?' · повтор кода '+esc(r.duplicate):''}</div>`).join('')||'';
}
const SORTS=[["name","По названию"],["new","Сначала новые"],["qty","По остатку"],["price_asc","Цена ↑"],["price_desc","Цена ↓"],["markup","По наценке"]];
const GROUPS=[["cat","По категориям"],["brand","По брендам"],["model","По моделям"],["none","Без группировки"]];

/* базовый список: всё, кроме фасетов (для подсчётов в фильтрах) */
function stockBase(skip,qty=p=>App.freeQty(p,App.ui.stockWh),audit){
  const u=App.ui,f=u.sf,q=u.stockQ.trim().toLowerCase(),words=q?q.split(/\s+/):[];
  if(f.avail==='dead'&&!idleReady())return [];
  const idle=f.avail==='dead'&&idleFilter(u.stockWh,qty);
  if(f.avail==='serial'){
    if(!serialReady())return [];
    audit??=serialAudit(u.stockWh);
  }
  return S.products.filter(p=>(audit?audit.has(p.id):App.inRetailCatalog(p,u.stockWh))&&(f.arch?p.archived:!p.archived)&&(!f.appr||p.approval)
    &&(skip==="cat"||App.inCat(p,f.cat==="__none"?"":f.cat)&&(f.cat!=="__none"||!p.categoryId))
    &&(skip==="brand"||!f.brands.length||f.brands.includes(brandOf(p)))
    &&(skip==="cond"||!f.conds.length||f.conds.includes(p.condition))
    &&(skip==="mem"||!f.mems.length||f.mems.includes(p.memory||"—"))
    &&(skip==="color"||!f.colors.length||f.colors.includes(p.color||"—"))
    &&(skip==="used"||!ubOn(f)||usedMatch(p,f,u.stockWh))
    &&(!f.track||(f.track==="ser")===!!p.trackSerial)
    &&(!f.chan||(f.chan==="site"?p.onSite:f.chan==="avito"?p.onAvito:!p.onSite&&!p.onAvito))
    &&(f.pmin===""||num(p.price)>=num(f.pmin))&&(f.pmax===""||num(p.price)<=num(f.pmax))
    &&(audit||f.avail==="all"||f.avail==="in"&&qty(p)>0||f.avail==="out"&&qty(p)<=0||f.avail==="low"&&App.isLow(p)||idle&&idle(p))
    &&words.every(w=>[p.name,p.sku,p.barcode,p.trackSerial?"":p.serial,p.brand,p.model,p.memory,p.color,App.catName(p),stockUnitCodes(p,u.stockWh)].join(" ").toLowerCase().includes(w)));
}
function visibleStockUnits(p,wh){
  if(!p.trackSerial)return [];
  return App.grpOf(S.units,'productId',p.id).filter(unit=>{
    if(wh&&unit.whId!==wh||!['in_stock','reserved'].includes(unit.status))return false;
    const warehouse=App.byId('warehouses',unit.whId);
    return warehouse&&warehouse.active!==false&&!App.isServiceWarehouse(unit.whId)&&
      visibleWarehouse(warehouse)&&App.canViewUnit?.(unit)&&!App.localPos?.held(unit.id);
  });
}
function stockUnitCodes(p,wh){
  return visibleStockUnits(p,wh).map(u=>[u.imei,u.imei2,u.serialNo].join(' ')).join(' ');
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
  const tools=c=>edit?`<span class="ctools"><button type="button" data-act="subCatNew" data-id="${esc(c.id)}" title="Подкатегория внутри «${esc(c.name)}»" aria-label="Добавить подкатегорию в «${esc(c.name)}»">+</button><button type="button" data-act="catForm" data-id="${esc(c.id)}" title="Переименовать, переложить, флажки" aria-label="Изменить «${esc(c.name)}»">${App.ico("pencil","sm")}</button><button type="button" data-act="catMergeDlg" data-id="${esc(c.id)}" title="Объединить с другой категорией" aria-label="Объединить «${esc(c.name)}»">${App.ico("swap","sm")}</button></span>`:"";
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
    ${edit?`<div class="cedit-h"><button type="button" class="btn sm" data-act="catForm">+ Категория верхнего уровня</button><small class="muted">+ — подкатегория, карандаш — переименовать или переложить, стрелки — объединить</small></div>`:""}`;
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
  if(view==="pricing")return `<nav class="pa-nav stock-mode" aria-label="Раздел товаров">
    ${modes.map(([id,label])=>`<button type="button" data-act="sfMode" data-id="${id}" aria-label="${label}" aria-pressed="${id===view}">${id==="units"?"IMEI":id==="pricing"?"Цены":label}</button>`).join("")}
  </nav>`;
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
  const action=cur?`<button type="button" class="btn pri sm" data-act="subCatNew" data-id="${esc(cur.id)}">+ Подкатегория</button>`:cat?"":'<button type="button" class="btn pri sm" data-act="catForm">+ Категория</button>';
  return `<div class="sgrid${narrow?" nar":""}" data-nodirty data-stock-count="${count}">${narrow?"":catTree()}<div class="smain">
    <div class="stock-modebar category-tools">${stockMode("categories")}</div>
    <div class="stock-modebar category-actions">${ed?action:""}${narrow?'<button type="button" class="btn sm" data-act="catTreeDlg" aria-label="Дерево категорий">Дерево</button>':""}${filterButton()}</div>
    ${cat?stockPath(count):""}
    <section class="card stock-folders"><div class="sr-only"><h2 id="stockFolderHeading" tabindex="-1">${cat?"Подкатегории":"Категории"}</h2></div>
      ${folders.length?`<div class="stock-folder-grid">${folders.map(([id,name,n])=>`<button type="button" class="stock-folder" title="${esc(name)}" data-act="sfCat" data-id="${esc(id)}"><span>${esc(name)}</span><small>${n} поз.</small><span aria-hidden="true">›</span></button>`).join("")}</div>`:`<p class="muted">${cat?"Подкатегорий нет":"Категорий пока нет"}</p>`}
    </section>
    <div class="stock-modebar"><button type="button" class="btn pri" data-act="sfMode" data-id="products">Показать товары${count?` (${count})`:""}</button></div>
    </div></div>`;
}
const filterIcon=`<svg class="ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>`;
function filterButton(label=false){
  const {sf:f,stockWh}=App.ui;
  const n=[f.cat,stockWh,f.avail!=="all",f.brands.length,f.conds.length,f.mems.length,f.colors.length,f.track,f.chan,f.pmin!==""||f.pmax!=="",f.arch,f.appr,ubOn(f)].filter(Boolean).length;
  return `<button type="button" class="btn stock-filter-btn" id="stockFilterButton" data-act="sfFilters" aria-label="${n?`Фильтры (${n})`:"Фильтры"}" title="Фильтры" aria-haspopup="dialog">${label?"Фильтры":""}${filterIcon}${n?`<span aria-hidden="true">${n}</span>`:""}</button>`;
}
function stockQuickChips(narrow){
  const {sf:f,stockWh}=App.ui;
  const hasAny=!!(f.cat||stockWh||f.avail!=="all"||f.brands.length||f.conds.length||f.mems.length||f.colors.length||f.track||f.chan||f.pmin!==""||f.pmax!==""||f.arch||f.appr||ubOn(f));
  return `<div class="stock-qchips">
    ${narrow&&App.retailWhs().length>1?App.sel("stockQuickWhMob",[["","Все склады"],...App.retailWhs().map(w=>[w.id,w.name])],stockWh,'data-stock-quick="wh" aria-label="Склад" class="stock-wh-mob"'):""}
    ${App.sel("stockAvailability",AVAIL,f.avail,'data-stock-quick="avail" aria-label="Наличие"')}
    ${hasAny?'<button type="button" class="chip ghost" data-act="sfQuickReset">Сбросить ×</button>':""}
  </div>`;
}
ACT.sfQuickReset=()=>{
  const keepView=App.ui.sf.view;
  App.ui.sf=Object.assign(SF0(),{view:keepView});
  App.ui.stockWh="";App.ui.stockQ="";App.ui.stockLimit=0;
  sfSave();App.render();
};
function stockToolbar(narrow){
  const {sf:f,stockWh,stockQ}=App.ui;
  const search=`<input id="stockQ" type="search" placeholder="Товар, код или IMEI" value="${esc(stockQ)}" data-filter="stockQ" aria-label="Поиск товара">`;
  if(narrow)return `<div class="card stock-tools-card"><div class="stock-tools"><div class="stock-toolbar">${stockMode("products")}${search}${filterButton()}</div>${stockQuickChips(true)}</div></div>`;
  return `<div class="card stock-tools-card"><div class="stock-tools">
    <div class="stock-tools-top">${search}${stockMode("products")}</div>
    <div class="stock-tools-row">
      ${App.sel("stockQuickWh",[["","Все склады"],...App.retailWhs().map(w=>[w.id,w.name])],stockWh,'data-stock-quick="wh" aria-label="Склад"')}
      ${stockQuickChips(false)}
      ${App.sel("stockQuickSort",SORTS,f.sort,'data-stock-quick="sort" aria-label="Сортировка"')}
      ${filterButton(true)}
      ${(App.can("stock")||App.can("price"))?`<button type="button" class="btn sm ghost" data-act="bulkEditMenuHint" title="Отметьте товары галочками для массового редактирования">${App.ico("pencil","sm")} <span id="stockBulkLabel">Массовая правка</span></button>`:""}
    </div>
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
  const number=(key,label,value=f[key],max="")=>App.fld("sf_"+key,label,App.inp("sf_"+key,value,key==='batt'?'number':'money',"",`name="${key}" min="0" ${max}`));
  const check=(key,label,on,value="1")=>`<label class="chk"><input type="checkbox" name="${key}" value="${esc(value)}"${on?" checked":""}> <span>${esc(label)}</span></label>`;
  const choices=filterGroups.map(([key,label,read])=>{
    const values=[...new Set([...facet(S.products.filter(App.retailProduct),read).map(([v])=>v).filter(Boolean),...f[key]])];
    return values.length?`<details class="stock-filter-group"${f[key].length?" open":""}><summary>${label}</summary><div class="chips">${values.map(v=>check(key,v,f[key].includes(v),v)).join("")}</div></details>`:"";
  }).join("");
  App.openModal(App.head("Фильтры товаров")+`<form id="stockFilters" class="stock-filter-form" data-validate="stockFilters" novalidate>
    <div class="form stock-filter-grid">
      ${select("cat","Категория",[["","Все категории"],["__none","Без категории"],...App.catOpts(false)])}
      ${select("wh","Склад",[["","Все склады"],...App.retailWhs().map(w=>[w.id,w.name])],stockWh)}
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
    <div class="acts"><button type="button" class="btn" data-act="sfFilterReset">Сбросить</button><button type="submit" class="btn pri">Применить</button></div>
  </form>`,{opener:btn});
  $("#stockFilters").addEventListener("keydown",e=>{if((e.target.name==="pmin"||e.target.name==="pmax")&&e.key==="-")e.preventDefault()});
  $("#stockFilters").addEventListener("submit",e=>{
    e.preventDefault();
    if(!App.validateFor('stockFilters',e.currentTarget))return;
    const fields=new FormData(e.currentTarget);
    for(const key of ['pmin','pmax'])fields.set(key,fields.get(key).trim());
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
  App.validateFor('stockFilters',form);
};

/* ---------- Плавающая панель массовых действий ---------- */
function stockPickBarHtml(filteredTotal,pricing=false){
  const n=App.ui.tagPick.size;
  const canEdit=App.can("stock")||App.can("price");
  const canStock=App.can("stock");
  const total=filteredTotal,compact=pricing||isNarrow();
  const archMode=!pricing&&Boolean(App.ui.sf?.arch);
  return `<div class="stock-pickbar" id="stockPickBar"${n?"":" hidden"}>
    ${compact?`<details id="paSelection"><summary>Выбрано: <b id="paSelectedCount">${n}</b> · Действия</summary>`:""}
    <div class="stock-pick-left">
      ${compact?"":`<b class="stock-pick-cnt" id="stockPickCnt">Выбрано: ${n}</b>`}
      <button type="button" class="btn sm ghost" data-act="tagPickFiltered" id="stockPickAllFilteredBtn" ${total>n?"":"hidden"}>Выбрать все в фильтре (${total})</button>
    </div>
    <div class="row-f wrap stock-pick-acts">
      ${canEdit?`<button type="button" class="btn sm pri" data-act="bulkEditDlg" id="stockBulkBtn">${App.ico("pencil","sm")} Массово изменить (${n})</button>`:""}
      ${App.can("price")?`<button type="button" class="btn sm" data-act="bulkEditDlg" data-id="iphoriya">Сравнять с iPhoriya</button>`:""}
      ${canStock?`<button type="button" class="btn sm" data-act="catMoveDlg" id="stockMoveBtn">В категорию</button>`:""}
      <button type="button" class="btn sm" data-act="tagsFromPick">Ценники (${n})</button>
      ${canStock?`<button type="button" class="btn sm ghost ${archMode?"":"danger"}" data-act="bulkArchiveGo">${archMode?"Из архива":"В архив"}</button>`:""}
      <button type="button" class="btn sm ghost" data-act="tagPickClear">Снять выбор</button>
    </div>
    ${compact?"</details>":""}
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
    const ref=App.priceReference(m);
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
  const whLbl=App.ui.stockWh?`Склад: ${App.whName(App.ui.stockWh)}`:"По складам магазина";
  const siteCnt=list.filter(p=>p.onSite).length;
  const serCnt=list.filter(p=>p.trackSerial).length;
  const profit=totCost!==null?totPrice-totCost:0;
  return `<div class="tiles stock-kpis">
    <div class="tile"><span>Позиций в списке</span><b class="num">${list.length}</b><small>В наличии: ${inStockCnt} поз.</small></div>
    <div class="tile"><span>Всего на складе, включая резерв</span><b class="num">${totQty} шт.</b><small>${lowCnt?`Ниже минимума: ${lowCnt} поз.`:"Дефицита по минимуму нет"}</small></div>
    <div class="tile"><span>Сумма в рознице</span><b class="num">${money(totPrice)}</b><small>${esc(whLbl)}</small></div>
    ${totCost!==null
      ?`<div class="tile"><span>В закупке и маржа</span><b class="num">${money(totCost)}</b><small class="${profit<0?"bad":""}">Потенц. маржа: ${money(profit)}</small></div>`
      :`<div class="tile"><span>Витрина и IMEI</span><b class="num">${siteCnt} на сайте</b><small>Поштучный учёт: ${serCnt} поз.</small></div>`}
  </div>`;
}

/* ======================= TABULATOR СКЛАДА (ЕДИНЫЙ ИНСТАНС + replaceData) ======================= */
let stockTab=null,stockTabHost=null,stockTabBuilt=false,stockTabReplacing=false,stockTabSchema="",pendingStockState=null;
let unitTab=null,unitTabHost=null,unitTabBuilt=false,unitTabSchema="",pendingUnitState=null;

function destroyStockTabulator(){
  if(stockTab){try{stockTab.destroy()}catch{}}
  stockTab=null;stockTabHost=null;stockTabBuilt=false;stockTabSchema="";
}
function destroyUnitTabulator(){
  if(unitTab){try{unitTab.destroy()}catch{}}
  unitTab=null;unitTabHost=null;unitTabBuilt=false;unitTabSchema="";
}
App.getStockTable=()=>stockTab;
App.getUnitTable=()=>unitTab;

const TABULATOR_RU_LANG={
  "ru-ru":{
    data:{loading:"Загрузка…",error:"Ошибка данных"},
    pagination:{
      page_size:"На странице",
      page_title:"Страница",
      first:"«",
      first_title:"Первая страница",
      last:"»",
      last_title:"Последняя страница",
      prev:"‹",
      prev_title:"Предыдущая",
      next:"›",
      next_title:"Следующая",
      all:"Все",
      counter:{showing:"Показано",of:"из",rows:"поз.",pages:"стр."}
    }
  }
};

function makeTextHeaderFilter(cell,onRendered,success,_cancel,editorParams){
  const inp=document.createElement("input");
  inp.type="search";
  inp.autocomplete="off";
  inp.placeholder=(editorParams&&editorParams.placeholder)||"Поиск…";
  if(editorParams&&editorParams.ariaLabel)inp.setAttribute("aria-label",editorParams.ariaLabel);
  inp.value=cell.getValue()||"";
  const apply=()=>success(inp.value);
  inp.addEventListener("input",apply);
  inp.addEventListener("search",apply);
  inp.addEventListener("change",apply);
  return inp;
}

function makeWarehouseHeaderFilter(cell,onRendered,success){
  const sel=document.createElement("select");
  sel.className="tabulator-wh-select";
  sel.setAttribute("aria-label","Фильтр склада и точки в таблице");
  const addOpt=(val,txt)=>{const o=document.createElement("option");o.value=val;o.textContent=txt;sel.appendChild(o)};
  addOpt("","Все склады");
  visibleStockWhs().forEach(w=>addOpt(w.id,w.name));
  sel.value=cell.getValue()||"";
  const apply=()=>success(sel.value);
  sel.addEventListener("change",apply);
  return sel;
}

function buildStockRowRecord(p,balanceObj,auditRows,f,showCost,canQuickEdit){
  const units=visibleStockUnits(p,App.ui.stockWh);
  const unitCodesList=units.flatMap(u=>[u.imei,u.imei2,u.serialNo]).filter(Boolean);
  const unitPreview=units.length?units.slice(0,2).map(u=>App.unitCode(u)).filter(Boolean).join(", ")+(units.length>2?` +${units.length-2}`:""):"";
  const specMeta=[
    f.group!=="brand"&&p.brand?p.brand:"",
    p.memory&&!String(p.name||"").includes(p.memory)?p.memory:"",
    p.color&&!String(p.name||"").toLowerCase().includes(String(p.color).toLowerCase())?p.color:"",
    App.skuShow(p.sku)?"арт. "+App.skuShow(p.sku):"",
    p.barcode?"ШК "+p.barcode:"",
    usedRange(p)
  ].filter(Boolean).join(" · ");
  const pre=f.cat&&f.cat!=="__none"?App.catPath(f.cat):"";
  const gkey={cat:x=>{const n=App.catName(x);return pre&&n.startsWith(pre+" / ")?n.slice(pre.length+3):n},brand:brandOf,model:x=>x.model||"Без модели",none:()=>""}[f.group]||(()=>"");
  const whFreeMap={},whTotalMap={};
  for(const w of visibleStockWhs()){
    const wb=App.stockBalance(p,w.id);
    whFreeMap[w.id]=wb.free;
    whTotalMap[w.id]=wb.total;
  }
  const catShort=App.cat(p.categoryId)?.name||"Без категории";
  const catFull=App.catName(p)||catShort;
  const pt=App.point(),mine=new Set(App.retailWhs().filter(w=>pt&&w.pointId===pt.id).map(w=>w.id));
  const hereFree=Math.min(balanceObj.free,App.retailWhs().filter(w=>mine.has(w.id)).reduce((a,w)=>a+App.freeQty(p,w.id),0));
  const canSellHere=App.can("sale")&&hereFree>0&&p.approval!=="pending_create"&&!isServiceItem(p);

  return {
    id:p.id,
    name:p.name||"",
    catShort,
    catFull,
    imeiSearch:[catFull,p.barcode,p.sku,p.trackSerial?"":p.serial,...unitCodesList].filter(Boolean).join(" "),
    nameSearch:[p.name,p.brand,p.model,p.memory,p.color,p.sku,p.barcode,p.trackSerial?"":p.serial,catFull,...unitCodesList].filter(Boolean).join(" ").toLowerCase(),
    codeSearch:[catFull,p.barcode,p.sku,p.trackSerial?"":p.serial,...unitCodesList].filter(Boolean).join(" ").toLowerCase(),
    unitPreview,
    whFilter:"",
    whFreeMap,
    whTotalMap,
    freeQty:balanceObj.free,
    costNum:num(p.cost),
    priceNum:num(p.price),
    groupKey:String(gkey(p)||"Без группы"),
    specMeta,
    auditHtml:serialNote(auditRows),
    showCost,
    canQuickEdit,
    canSellHere,
    balance:balanceObj,
    product:p
  };
}

function syncStockSelectionFromTable(){
  if(!stockTab||!stockTabBuilt)return;
  const activeRows=typeof stockTab.getData==="function"?stockTab.getData("active"):[];
  const pageSize=typeof stockTab.getPageSize==="function"?stockTab.getPageSize():(App.ui.stockLimit||50);
  const pageNum=typeof stockTab.getPage==="function"?(Number(stockTab.getPage())||1):1;
  const start=(pageNum-1)*pageSize;
  const pageSlice=activeRows.slice(start,start+pageSize);
  setStockSelection(pageSlice.map(r=>r.id),activeRows.map(r=>r.id));
  if(stockTabHost){
    stockTabHost.querySelectorAll(".tabulator-row").forEach(el=>{
      const cb=el.querySelector('input[data-act="tagPick"]');
      if(cb)el.classList.toggle("is-picked",App.ui.tagPick.has(cb.dataset.id));
    });
  }
  App.syncTagPick();
}

function labelTabulatorHeaderInputs(host){
  if(!host)return;
  const labels=["Поиск по названию товара","Поиск по категории, IMEI или серийному номеру"];
  let idx=0;
  host.querySelectorAll(".tabulator-header-filter input").forEach(inp=>{
    if(!inp.getAttribute("aria-label"))inp.setAttribute("aria-label",labels[idx++]||"Фильтр колонки");
  });
}

function mountStockTabulator(){
  const slot=document.getElementById("stockTableSlot");
  if(!slot||!pendingStockState||typeof window.Tabulator!=="function")return;
  const {rows,showCost,groupMode,pageSize,emptyText}=pendingStockState;
  const whKey=visibleStockWhs().map(w=>w.id).join(",");
  const showCatCol=!(window.matchMedia&&matchMedia("(max-width:1119px)").matches);
  const schemaKey=`${showCost?1:0}|${showCatCol?1:0}|${whKey}`;

  if(stockTab&&stockTabSchema!==schemaKey){
    destroyStockTabulator();
  }

  if(stockTab&&stockTabHost){
    if(stockTabHost.parentElement!==slot){
      slot.innerHTML="";
      slot.appendChild(stockTabHost);
    }
    if(stockTabBuilt){
      const wantGroup=groupMode!=="none"?"groupKey":false;
      stockTabReplacing=true;
      try{
        if(Boolean(stockTab.options.groupBy)!==Boolean(wantGroup)){
          stockTab.setGroupBy(wantGroup);
        }
        if(stockTab.getPageSize()!==pageSize){
          stockTab.setPageSize(pageSize);
        }
        const rep=stockTab.replaceData(rows);
        if(rep&&typeof rep.finally==="function"){
          rep.finally(()=>{stockTabReplacing=false;syncStockSelectionFromTable()});
        }else{
          stockTabReplacing=false;
        }
      }catch{
        stockTabReplacing=false;
      }
      syncStockSelectionFromTable();
      labelTabulatorHeaderInputs(stockTabHost);
      if(App.noBreakPhones)App.noBreakPhones(stockTabHost);
    }
    return;
  }

  slot.innerHTML="";
  stockTabHost=document.createElement("div");
  stockTabHost.id="stockTabulator";
  stockTabHost.className="stock-tabulator";
  slot.appendChild(stockTabHost);
  stockTabSchema=schemaKey;
  stockTabBuilt=false;

  const columns=[
    {
      title:"",
      field:"id",
      width:44,
      minWidth:44,
      maxWidth:44,
      hozAlign:"center",
      headerHozAlign:"center",
      headerSort:false,
      resizable:false,
      cssClass:"tagsel",
      titleFormatter:()=>`<label class="row-pick"><input type="checkbox" data-act="tagPickAll" aria-label="Выбрать все товары на экране"></label>`,
      formatter:cell=>{
        const d=cell.getRow().getData();
        const picked=App.ui.tagPick.has(d.id);
        return `<label class="row-pick"><input type="checkbox" data-act="tagPick" data-id="${esc(d.id)}" aria-label="Выбрать ${esc(d.name)}" ${picked?"checked":""}></label>`;
      }
    },
    {
      title:"Товар и параметры",
      field:"name",
      minWidth:146,
      widthGrow:2.6,
      cssClass:"stock-name-cell",
      sorter:(a,b)=>App.coll(String(a||""),String(b||"")),
      headerFilter:makeTextHeaderFilter,
      headerFilterParams:{placeholder:showCatCol?"Название, бренд, арт.…":"Название, IMEI, ШК…",ariaLabel:"Поиск по названию товара"},
      headerFilterFunc:(term,_val,data)=>{
        const words=String(term||"").trim().toLowerCase().split(/\s+/).filter(Boolean);
        return !words.length||words.every(w=>data.nameSearch.includes(w));
      },
      formatter:cell=>{
        const d=cell.getRow().getData(),p=d.product;
        return `<div class="stock-name-top"><b title="${esc(p.name)}">${esc(p.name)}</b>${App.apprPill?App.apprPill(p):""}${p.condition&&p.condition!=="Новый"?`<span class="pill">${esc(p.condition)}</span>`:""}${p.trackSerial?'<span class="pill info">'+App.codeLbl(p)+'</span>':""}${p.onSite?'<span class="pill info">Сайт</span>':""}${p.onAvito?'<span class="pill info">Авито</span>':""}</div>`
          +`<span class="stock-inline-cat muted">${esc(d.catShort)}</span>`
          +(d.specMeta?`<span class="sub">${esc(d.specMeta)}</span>`:"")
          +(d.auditHtml||"");
      }
    },
    ...(showCatCol?[{
      title:"Категория · IMEI / S/N",
      field:"imeiSearch",
      minWidth:136,
      widthGrow:1.25,
      cssClass:"stock-cat-cell",
      sorter:(_a,_b,aRow,bRow)=>App.coll(aRow.getData().catFull,bRow.getData().catFull),
      headerFilter:makeTextHeaderFilter,
      headerFilterParams:{placeholder:"IMEI / серийник / ШК",ariaLabel:"Поиск по категории, IMEI или серийному номеру"},
      headerFilterFunc:(term,_val,data)=>{
        const words=String(term||"").trim().toLowerCase().split(/\s+/).filter(Boolean);
        return !words.length||words.every(w=>data.codeSearch.includes(w));
      },
      formatter:cell=>{
        const d=cell.getRow().getData();
        return `<div class="stock-cat-imei"><span class="pill mute" title="${esc(d.catFull)}">${esc(d.catShort)}</span>${d.unitPreview?`<small class="stock-imei-preview mono num">${esc(d.unitPreview)}</small>`:""}</div>`;
      }
    }]:[]),
    {
      title:"Свободно",
      field:"whFilter",
      minWidth:118,
      widthGrow:1.25,
      hozAlign:"right",
      headerHozAlign:"right",
      cssClass:"n stock-col-qty",
      sorter:(_a,_b,aRow,bRow)=>aRow.getData().freeQty-bRow.getData().freeQty,
      headerFilter:makeWarehouseHeaderFilter,
      headerFilterFunc:(whId,_val,data)=>{
        if(!whId)return true;
        return Number(data.whFreeMap?.[whId]||0)>0||Number(data.whTotalMap?.[whId]||0)>0;
      },
      formatter:cell=>{
        const d=cell.getRow().getData();
        return qtyCell(d.balance,d.product);
      }
    },
    ...(showCost?[{
      title:"Закупка / прайс",
      field:"costNum",
      minWidth:94,
      widthGrow:0.85,
      hozAlign:"right",
      headerHozAlign:"right",
      cssClass:"n stock-col-cost",
      sorter:"number",
      formatter:cell=>rowCostCellHtml(cell.getRow().getData().product)
    }]:[]),
    {
      title:"Наша цена",
      field:"priceNum",
      minWidth:114,
      widthGrow:1.15,
      hozAlign:"right",
      headerHozAlign:"right",
      cssClass:"n stock-col-price",
      sorter:"number",
      formatter:cell=>{
        const d=cell.getRow().getData(),p=d.product;
        return `<div class="stock-price-top"><b>${money(p.price)}</b>`
          +(d.canQuickEdit?`<button type="button" class="btn sm ghost stock-qedit" data-act="quickPrice" data-id="${esc(p.id)}" title="Быстро изменить цену и витрину" aria-label="Быстро изменить цену">${App.ico("pencil","sm")}</button>`:"")
          +(d.canSellHere?`<button type="button" class="btn sm ghost stock-qsell" data-act="pvSell" data-id="${esc(p.id)}" title="Продать в кассе" aria-label="Добавить в чек: ${esc(p.name)}">В чек</button>`:"")
          +`</div>${rowPriceSubHtml(p,d.showCost)}`;
      }
    }
  ];

  stockTab=new window.Tabulator(stockTabHost,{
    data:rows,
    index:"id",
    layout:"fitColumns",
    renderVertical:"basic",
    reactiveData:false,
    locale:"ru-ru",
    langs:TABULATOR_RU_LANG,
    placeholder:emptyText,
    pagination:true,
    paginationMode:"local",
    paginationSize:pageSize,
    paginationSizeSelector:[25,50,100,300],
    paginationCounter:"rows",
    groupBy:groupMode!=="none"?"groupKey":false,
    groupHeader:(value,count,data)=>{
      const gQty=data.reduce((s,r)=>s+Math.max(0,num(r.freeQty)),0);
      const gCost=showCost?data.reduce((s,r)=>s+num(r.costNum)*Math.max(0,num(r.freeQty)),0):0;
      return `<b>${esc(value)}</b> <span class="tab-grp-meta num">${count} поз. · ${gQty} шт${showCost?" · "+money(gCost):""}</span>`;
    },
    rowFormatter:row=>{
      const el=row.getElement(),d=row.getData();
      el.classList.add("rowlink");
      el.dataset.id=d.id;
      el.classList.toggle("is-picked",App.ui.tagPick.has(d.id));
    },
    columns
  });

  stockTab.on("rowClick",(e,row)=>{
    if(e.target.closest("button,a,input,label,select,.row-pick,[data-act],.tabulator-header-filter"))return;
    const d=row.getData();
    if(d?.id)ACT.openProduct(d.id,row.getElement());
  });
  stockTab.on("dataFiltered",()=>{
    if(stockTabBuilt&&!stockTabReplacing)syncStockSelectionFromTable();
  });
  stockTab.on("pageLoaded",()=>{
    if(stockTabBuilt&&!stockTabReplacing)syncStockSelectionFromTable();
  });
  stockTab.on("tableBuilt",()=>{
    stockTabBuilt=true;
    // Apply latest pending rows if state changed during initial microtask
    if(pendingStockState&&pendingStockState.rows!==rows){
      stockTabReplacing=true;
      if(stockTab.getPageSize()!==pendingStockState.pageSize)stockTab.setPageSize(pendingStockState.pageSize);
      const rep=stockTab.replaceData(pendingStockState.rows);
      if(rep&&typeof rep.finally==="function")rep.finally(()=>{stockTabReplacing=false;syncStockSelectionFromTable()});
      else stockTabReplacing=false;
    }
    syncStockSelectionFromTable();
    labelTabulatorHeaderInputs(stockTabHost);
    if(App.noBreakPhones)App.noBreakPhones(stockTabHost);
  });
}

function mountUnitTabulator(){
  const slot=document.getElementById("unitTableSlot");
  if(!slot||!pendingUnitState||typeof window.Tabulator!=="function")return;
  const {rows,showCost}=pendingUnitState;
  const whKey=visibleStockWhs().map(w=>w.id).join(",");
  const schemaKey=`${showCost?1:0}|${whKey}`;

  if(unitTab&&unitTabSchema!==schemaKey){
    destroyUnitTabulator();
  }
  if(unitTab&&unitTabHost){
    if(unitTabHost.parentElement!==slot){
      slot.innerHTML="";
      slot.appendChild(unitTabHost);
    }
    if(unitTabBuilt){
      unitTab.replaceData(rows);
      labelTabulatorHeaderInputs(unitTabHost);
    }
    return;
  }

  slot.innerHTML="";
  unitTabHost=document.createElement("div");
  unitTabHost.id="unitTabulator";
  unitTabHost.className="stock-tabulator unit-tabulator";
  slot.appendChild(unitTabHost);
  unitTabSchema=schemaKey;
  unitTabBuilt=false;

  unitTab=new window.Tabulator(unitTabHost,{
    data:rows,
    index:"id",
    layout:"fitColumns",
    renderVertical:"basic",
    locale:"ru-ru",
    langs:TABULATOR_RU_LANG,
    placeholder:"Экземпляров по выбранному фильтру нет. Оприходуйте устройства по IMEI в разделе «Приёмка».",
    pagination:true,
    paginationMode:"local",
    paginationSize:50,
    paginationSizeSelector:[25,50,100,250],
    paginationCounter:"rows",
    rowFormatter:row=>{
      const el=row.getElement(),d=row.getData();
      el.classList.add("rowlink");
      el.dataset.id=d.id;
    },
    columns:[
      {
        title:"IMEI / Серийный №",
        field:"code",
        minWidth:185,
        widthGrow:1.3,
        sorter:"string",
        headerFilter:makeTextHeaderFilter,
        headerFilterParams:{placeholder:"IMEI / S/N…",ariaLabel:"Поиск экземпляра по IMEI или серийному номеру"},
        headerFilterFunc:(term,_v,d)=>!term||d.codeHay.includes(String(term).trim().toLowerCase()),
        formatter:cell=>{
          const d=cell.getRow().getData();
          return `<b class="mono num">${esc(d.code)}</b>${d.luhnBad?' <span class="pill warn">Luhn!</span>':""}${d.imei2?`<span class="sub mono num">IMEI2: ${esc(d.imei2)}</span>`:""}${d.imei&&d.serialNo?`<span class="sub mono">S/N: ${esc(d.serialNo)}</span>`:""}`;
        }
      },
      {
        title:"Устройство и параметры",
        field:"prodName",
        minWidth:220,
        widthGrow:2.2,
        sorter:(a,b)=>App.coll(String(a||""),String(b||"")),
        headerFilter:makeTextHeaderFilter,
        headerFilterParams:{placeholder:"Модель, память, цвет…",ariaLabel:"Поиск экземпляра по модели и параметрам"},
        headerFilterFunc:(term,_v,d)=>{
          const words=String(term||"").trim().toLowerCase().split(/\s+/).filter(Boolean);
          return !words.length||words.every(w=>d.nameHay.includes(w));
        },
        formatter:cell=>{
          const d=cell.getRow().getData();
          return `<b>${esc(d.prodName)}</b><div class="chips">${d.condition?`<span class="pill mute">${esc(d.condition)}</span>`:""}${d.uChips}</div>`;
        }
      },
      {
        title:"Статус и склад",
        field:"whId",
        minWidth:170,
        widthGrow:1.2,
        sorter:"string",
        headerFilter:makeWarehouseHeaderFilter,
        headerFilterFunc:(whId,_v,d)=>!whId||d.whId===whId,
        formatter:cell=>{
          const d=cell.getRow().getData();
          return `${d.stHtml}${d.lastRef?`<span class="sub">${esc(d.lastRef)} · ${App.dt(d.createdAt)}</span>`:""}`;
        }
      },
      ...(showCost?[{
        title:"Закупка",
        field:"costNum",
        minWidth:110,
        widthGrow:0.8,
        hozAlign:"right",
        headerHozAlign:"right",
        cssClass:"n num",
        sorter:"number",
        formatter:cell=>money(cell.getRow().getData().costNum)
      }]:[]),
      {
        title:"Цена",
        field:"priceNum",
        minWidth:115,
        widthGrow:0.85,
        hozAlign:"right",
        headerHozAlign:"right",
        cssClass:"n num",
        sorter:"number",
        formatter:cell=>`<b>${money(cell.getRow().getData().priceNum)}</b>`
      },
      {
        title:"Действия",
        field:"id",
        minWidth:135,
        widthGrow:0.9,
        hozAlign:"right",
        headerHozAlign:"right",
        headerSort:false,
        formatter:cell=>{
          const d=cell.getRow().getData();
          return d.canMove?`<button type="button" class="btn sm ghost" data-act="unitTransfer" data-id="${esc(d.id)}" title="Переместить экземпляр на другой склад">${App.ico("swap","sm")} Переместить</button>`:"";
        }
      }
    ]
  });

  unitTab.on("rowClick",(e,row)=>{
    if(e.target.closest("button,a,input,label,select,[data-act],.tabulator-header-filter"))return;
    const d=row.getData();
    if(d?.id)ACT.openUnit(d.id);
  });
  unitTab.on("tableBuilt",()=>{
    unitTabBuilt=true;
    if(pendingUnitState&&pendingUnitState.rows!==rows){
      unitTab.replaceData(pendingUnitState.rows);
    }
    labelTabulatorHeaderInputs(unitTabHost);
  });
}

function stockProductsBody(mob){
  if(App.ui.sf.avail==='serial'&&!serialReady()){
    pendingStockState=null;
    setStockSelection([],[]);
    return {count:0,html:'<div class="empty">Для сверки IMEI и S/N нужны полные остатки и список устройств. Обновите данные.</div>'};
  }
  if(App.ui.sf.avail==='dead'&&!idleReady()){
    pendingStockState=null;
    setStockSelection([],[]);
    return {count:0,html:'<div class="empty">Для фильтра «Залежались» нужны полные данные о продажах, остатках и резервах. Обновите данные.</div>'};
  }
  if(['products','units','points','warehouses','settings','preorders'].some(key=>App.dataReady?.(key)===false)){
    pendingStockState=null;
    return {count:0,html:'<div class="empty">Не удалось загрузить остатки и резервы. Повторите запрос.</div>'};
  }
  ensureMarketLoaded(false);
  const u=App.ui,f=u.sf,showCost=App.can("cost"),canQuickEdit=App.can("price")||App.can("stock");
  if(f.avail==='serial'&&!visibleStockWhs().some(w=>!u.stockWh||w.id===u.stockWh)){
    pendingStockState=null;
    setStockSelection([],[]);
    return {count:0,html:'<div class="empty">Для сверки выберите доступный склад своей точки.</div>'};
  }
  const balances=new Map();
  const balance=p=>{if(!balances.has(p))balances.set(p,visibleBalance(p,u.stockWh));return balances.get(p)};
  const qty=p=>balance(p).free;
  const audit=f.avail==='serial'?serialAudit(u.stockWh):null;
  const list=stockBase("",qty,audit);
  const col=App.coll,cmp={
    name:(a,b)=>col(a.name,b.name),
    new:(a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")),
    qty:(a,b)=>qty(b)-qty(a),
    price_asc:(a,b)=>num(a.price)-num(b.price),
    price_desc:(a,b)=>num(b.price)-num(a.price),
    markup:(a,b)=>(num(b.price)-num(b.cost))-(num(a.price)-num(a.cost))
  }[f.sort]||(()=>0);
  const pre=f.cat&&f.cat!=="__none"?App.catPath(f.cat):"";
  const gkey={cat:p=>{const n=App.catName(p);return pre&&n.startsWith(pre+" / ")?n.slice(pre.length+3):n},brand:brandOf,model:p=>p.model||"Без модели",none:()=>""}[f.group]||(()=>"");
  const gk=new Map(list.map(p=>[p,String(gkey(p))]));
  list.sort((a,b)=>col(gk.get(a),gk.get(b))||cmp(a,b)||col(a.name,b.name)||String(a.id).localeCompare(String(b.id)));
  const physical=p=>Math.max(0,balance(p).total);
  const totCost=list.reduce((a,p)=>a+App.kopeks(p.cost)*physical(p),0)/100,totPrice=list.reduce((a,p)=>a+App.kopeks(p.price)*physical(p),0)/100,totQty=list.reduce((a,p)=>a+physical(p),0);
  const pageSize=u.stockLimit||50;
  const shown=list.slice(0,mob?(u.stockLimit||300):pageSize);
  setStockSelection(shown.map(p=>p.id),list.map(p=>p.id));

  const useTabulator=!mob;
  let rows="",g=null;

  if(useTabulator){
    const emptyText=S.products.length?"Ничего не найдено — измените фильтры":"Товаров пока нет. Начните с «Приёмки» или «Из каталога Apple»";
    pendingStockState={
      rows:list.map(p=>buildStockRowRecord(p,balance(p),audit?.get(p.id),f,showCost,canQuickEdit)),
      showCost,
      groupMode:f.group,
      pageSize,
      emptyText
    };
  }else{
    pendingStockState=null;
    shown.forEach(p=>{
      const k=gkey(p),picked=App.ui.tagPick.has(p.id);
      if(f.group!=="none"&&k!==g){
        g=k;const inG=list.filter(x=>gkey(x)===k);
        rows+=`<div class="mgrow"><b>${esc(k)}</b><span>${inG.length} поз. · ${inG.reduce((a,x)=>a+Math.max(0,qty(x)),0)} шт</span></div>`;
      }
      const specMeta=[
        f.group!=="cat"?App.catName(p):"",
        p.memory&&!String(p.name||"").includes(p.memory)?p.memory:"",
        p.color&&!String(p.name||"").toLowerCase().includes(String(p.color).toLowerCase())?p.color:"",
        App.skuShow(p.sku)?"арт. "+App.skuShow(p.sku):"",
        p.barcode?"ШК "+p.barcode:"",
        usedRange(p)
      ].filter(Boolean).join(" · ");
      const q=qty(p),service=isServiceItem(p);
      const commands=App.rowActions(p.name,[],[
        canQuickEdit&&["quickPrice",p.id,"pencil","Изменить цену"],
        !service&&App.can("stock")&&["quickDoc",`in|${p.id}`,"inbound","Оформить приход"],
        !service&&App.can("stock")&&q>0&&App.whs().length>1&&["quickDoc",`transfer|${p.id}`,"swap","Переместить товар"]
      ]);
      rows+=`<div class="pcard rowlink${picked?" is-picked":""}" data-act="openProduct" data-id="${esc(p.id)}">
        <label class="row-pick"><input type="checkbox" class="pck" data-act="tagPick" data-id="${esc(p.id)}" aria-label="Выбрать ${esc(p.name)}" ${picked?"checked":""}></label>
        <div class="pci">
          <button type="button" class="product-name" data-act="openProduct" data-id="${esc(p.id)}">${esc(p.name)}</button>
          ${serialNote(audit?.get(p.id))}
          <div class="chips">${App.apprPill?App.apprPill(p):""}${p.condition&&p.condition!=="Новый"?`<span class="pill">${esc(p.condition)}</span>`:""}${p.trackSerial?'<span class="pill info">'+App.codeLbl(p)+'</span>':""}${p.onSite?'<span class="pill info">Сайт</span>':""}${p.onAvito?'<span class="pill info">Авито</span>':""}</div>
          ${specMeta?`<span class="sub">${esc(specMeta)}</span>`:""}
        </div>
        <div class="pcr">
          <div class="stock-price-top"><b>${money(p.price)}</b></div>
          ${quickReceiveButton(p)}
          ${qtyCell(balance(p),p,false)}
          ${showCost&&num(p.cost)>0?`<small>закупка ${money(p.cost)}</small>`:""}
          ${rowPriceSubHtml(p,showCost)}
        </div>
        ${commands}
      </div>`;
    });
  }

  const allShownPicked=shown.length>0&&shown.every(p=>App.ui.tagPick.has(p.id));
  const free=list.reduce((n,p)=>n+qty(p),0);
  const reserved=list.reduce((n,p)=>n+reservedQty(balance(p)),0);
  let summary=`<span>Свободно ${free}</span>${reserved?`<span>Резерв ${reserved}</span>`:""}`;
  if(audit)summary=`<span>${list.length?'Сверьте остаток по каждому складу':'По этим фильтрам расхождений нет'}</span>`;
  if(f.avail==='dead'){
    summary=`<span>Без продаж ${num(App.settings().deadDays||60)}+ дн.</span><span>Свободно: ${list.reduce((n,p)=>n+qty(p),0)} шт.</span>`;
    if(showCost&&list.length){
      const frozen=list.every(p=>p.costKnown!==false&&p.cost!=null)?money(list.reduce((n,p)=>n+App.kopeks(p.cost)*qty(p),0)/100):'—';
      summary+=`<span>Заморожено: ${frozen}</span>`;
    }
  }
  const topSummaryHtml=`${f.cat?stockPath(list.length):""}
    <details class="stock-summary"><summary class="stock-summary-line"><b>${list.length} поз.</b>${summary}</summary>
      ${f.avail==='dead'?'<div class="hint">Ниже — весь остаток этих товаров, включая резерв.</div>':''}
      ${stockKpiCards(list,totQty,totPrice,showCost?totCost:null,qty)}
    </details>`;
  const moreBtnHtml=list.length>shown.length?`<div class="acts" style="justify-content:center;margin-top:10px"><button class="btn" data-act="moreStock">Показать ещё (${list.length-shown.length})</button></div>`:"";
  const html=`<div id="stockSummaryWrap">${topSummaryHtml}</div>
    ${audit&&!list.length?'':mob
      ?`<section class="card mlist">
          <div class="stock-mob-head">
            <label class="chk"><input type="checkbox" data-act="tagPickAll" ${allShownPicked?"checked":""}> <span>Выбрать показанные (${shown.length})</span></label>
            ${stockPickBarHtml(list.length)}
          </div>
          ${rows||`<div class="empty">${S.products.length?"Ничего не найдено — измените фильтры":"Товаров пока нет. Начните с «Приёмки»"}</div>`}
          ${list.length>shown.length?`<div class="acts" style="justify-content:center"><button class="btn" data-act="moreStock">Показать ещё (${list.length-shown.length})</button></div>`:""}
        </section>`
      :`<section class="card stock-table-card stock-tabulator-card">
          <div id="stockTableSlot" class="stock-tabulator-slot"></div>
          <div id="stockMoreWrap">${moreBtnHtml}</div>
        </section>`}
    ${mob?"":`<div id="stockPickWrap">${stockPickBarHtml(list.length)}</div>`}`;
  return {count:list.length,html,topSummaryHtml,moreBtnHtml,useTabulator};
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
  const narrow=isNarrow();
  const res=stockProductsBody(narrow);
  if(res.useTabulator&&stockTab&&stockTabBuilt&&stockTabHost&&body.contains(stockTabHost)&&pendingStockState){
    const sumWrap=document.getElementById("stockSummaryWrap");
    if(sumWrap)sumWrap.innerHTML=res.topSummaryHtml;
    const moreWrap=document.getElementById("stockMoreWrap");
    if(moreWrap)moreWrap.innerHTML=res.moreBtnHtml;
    const pickWrap=document.getElementById("stockPickWrap");
    if(pickWrap)pickWrap.innerHTML=stockPickBarHtml(res.count);
    mountStockTabulator();
  }else{
    body.innerHTML=res.html;
    if(res.useTabulator)mountStockTabulator();
  }
  App.syncTagPick();
  if(App.noBreakPhones)App.noBreakPhones(body);
  refreshCatTree();
  syncTitleCount(res.count);
};
function setStockSelection(shown,filtered){
  const u=App.ui;
  u.stockShown=shown;u.stockFilteredIds=filtered;
  // A bulk change must never include products outside the current filter.
  if(!u.tagPick.size)return;
  const matching=new Set(filtered);
  for(const id of u.tagPick)if(!matching.has(id))u.tagPick.delete(id);
}
App.syncTagPick=()=>{
  const s=App.ui.tagPick,n=s.size,total=(App.ui.stockFilteredIds||[]).length;
  App.syncRowSelection($("#view"),"tagPickAll","tagPick",s);
  if(stockTabHost){
    stockTabHost.querySelectorAll(".tabulator-row").forEach(el=>{
      const cb=el.querySelector('input[data-act="tagPick"]');
      if(cb)el.classList.toggle("is-picked",s.has(cb.dataset.id));
    });
  }
  const label=$("#stockBulkLabel");
  if(label)label.textContent=n?`Массовая правка (${n})`:"Массовая правка";
  document.querySelectorAll('#top-acts [data-act="tagsFromPick"]').forEach(b=>{b.textContent=n?"Ценники ("+n+")":"Ценники"});
  const bar=document.getElementById("stockPickBar");
  if(bar){
    bar.hidden=!n;
    if(!n&&$("#paSelection"))$("#paSelection").open=false;
    const selectedCount=$("#paSelectedCount");if(selectedCount)selectedCount.textContent=n;
    const cnt=document.getElementById("stockPickCnt");if(cnt)cnt.textContent="Выбрано: "+n;
    const tb=bar.querySelector('[data-act="tagsFromPick"]');if(tb)tb.textContent="Ценники ("+n+")";
    const bb=document.getElementById("stockBulkBtn");if(bb)bb.innerHTML=App.ico("pencil","sm")+" Массово изменить ("+n+")";
    const ab=document.getElementById("stockPickAllFilteredBtn");if(ab)ab.hidden=!(total>n);
  }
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
  if(bySt('in_transit')||stF==='in_transit')stTabs.splice(2,0,['in_transit','В пути',bySt('in_transit')]);
  const useUnitTab=!mob;
  const shown=list.slice(0,250);
  if(useUnitTab){
    pendingUnitState={
      showCost,
      rows:list.map(x=>{
        const p=App.byId("products",x.productId)||{};
        const code=App.unitCode(x)||"—";
        return {
          id:x.id,
          code,
          imei:x.imei||"",
          imei2:x.imei2||"",
          serialNo:x.serialNo||"",
          luhnBad:Boolean(x.imei&&App.luhn&&!App.luhn(x.imei)),
          prodName:p.name||"—",
          condition:x.condition||p.condition||"Новый",
          uChips:App.usedChips?App.usedChips(x.attrs,x.batteryHealth):"",
          whId:x.whId||"",
          stHtml:App.unitSt(x),
          lastRef:x.lastRef||"",
          createdAt:x.createdAt||"",
          costNum:num(x.cost),
          priceNum:App.unitPrice(x,p),
          canMove:Boolean(App.can("stock")&&x.status==="in_stock"&&App.retailWhs().length>1),
          codeHay:[x.imei,x.imei2,x.serialNo,x.partNo,code].filter(Boolean).join(" ").toLowerCase(),
          nameHay:[p.name,p.brand,p.model,p.memory,p.color,x.condition,x.note].filter(Boolean).join(" ").toLowerCase()
        };
      })
    };
  }else{
    pendingUnitState=null;
  }
  const rows=useUnitTab?"":shown.map(x=>{
    const p=App.byId("products",x.productId)||{};
    const code=App.unitCode(x)||"—";
    const luhnBad=x.imei&&App.luhn&&!App.luhn(x.imei);
    const canMove=App.can("stock")&&x.status==="in_stock"&&App.retailWhs().length>1;
    const uChips=App.usedChips?App.usedChips(x.attrs,x.batteryHealth):"";
    return `<div class="pcard rowlink" data-act="openUnit" data-id="${esc(x.id)}">
      <div class="pci"><b class="mono">${esc(code)}</b> ${luhnBad?'<span class="pill warn">проверьте IMEI</span>':""}
        <div>${esc(p.name||"Устройство")}</div>
        <div class="chips">${App.unitSt(x)}<span class="pill mute">${esc(x.condition||p.condition||"Новый")}</span>${uChips}</div>
        ${x.lastRef?`<span class="sub">Док: ${esc(x.lastRef)} · ${App.dt(x.createdAt)}</span>`:""}
      </div>
      <div class="pcr"><b>${money(App.unitPrice(x,p))}</b>${showCost&&num(x.cost)?`<small>зак. ${money(x.cost)}</small>`:""}
        ${canMove?`<button type="button" class="btn sm" data-act="unitTransfer" data-id="${esc(x.id)}" style="white-space:nowrap">В склад</button>`:""}
      </div></div>`;
  }).join("");

  return `<div class="sgrid stock-products nar" data-nodirty data-stock-count="${list.length}"><div class="smain">
    <div class="card stock-tools-card"><div class="stock-tools">
      <div class="stock-tools-row" style="justify-content:space-between">
        <input id="unitRegQ" type="search" placeholder="IMEI, S/N, модель" value="${esc(u.unitQ||"")}" aria-label="Поиск по IMEI или серийному номеру" style="flex:1 1 260px">
        ${App.sel("unitRegWh",[["","Все склады"],...App.retailWhs().map(w=>[w.id,w.name])],whF,'aria-label="Склад экземпляров"')}
        ${App.sel("unitRegCond",[["","Любое состояние"],["new","Только новые"],["used","Б/у и витрина"]],condF,'aria-label="Состояние"')}
        ${App.can("receive")?'<a class="btn pri sm" href="#receive">+ Принять по IMEI</a>':""}
        ${stockMode("units")}
      </div>
      <div class="stock-qchips">${stTabs.map(([k,lbl,n])=>`<button type="button" class="chip ${stF===k?"on":""}" data-act="unitStTab" data-id="${k}">${lbl} <b>${n}</b></button>`).join("")}</div>
    </div></div>
    ${stockSummary(list.length,list.filter(x=>x.status==="in_stock").length,totPrice,showCost?totCost:null)}
    ${mob?`<section class="card mlist">${rows||'<div class="empty">Экземпляров по выбранному фильтру нет. Оприходуйте устройства по IMEI в разделе «Приёмка».</div>'}</section>`
      :`<section class="card stock-table-card stock-tabulator-card"><div id="unitTableSlot" class="stock-tabulator-slot"></div></section>`}
  </div></div>`;
}
ACT.unitStTab=st=>{App.ui.unitSt=st;App.render()};
ACT.unitTransfer=id=>{
  const u=App.byId("units",id);if(!u||u.status!=="in_stock")return;
  const p=App.byId("products",u.productId);if(!p)return;
  ACT.newDoc("transfer",{source:u.whId,productId:p.id,name:p.name,qty:1,cost:num(u.cost||p.cost),newUnits:[],unitIds:[u.id],foundCodes:[]});
};

/* ======================= МАССОВОЕ РЕДАКТИРОВАНИЕ ТОВАРОВ ======================= */
function roundRetailPrice(val,mode){
  const n=Math.max(0,num(val));
  if(!(n>0))return 0;
  if(mode==="10")return Math.round(n/10)*10;
  if(mode==="100")return Math.round(n/100)*100;
  if(mode==="90")return Math.max(90,Math.round((n-90)/100)*100+90);
  if(mode==="990")return Math.max(990,Math.round((n-990)/1000)*1000+990);
  return mode==="1"?Math.round(n):App.kopeks(n)/100;
}

function calcBulkRowPrice(p,cfg,cost=num(p.cost)){
  const mode=cfg.priceMode||"keep";
  if(mode==="keep")return {changed:false,price:num(p.price),note:""};
  const v=num(cfg.priceVal);
  const cur=num(p.price);
  const sup=App.offersFor?App.offersFor(p).find(o=>num(o.price)>0):null;
  const mkt=App.matchMarketForProduct?App.matchMarketForProduct(p,{newOnly:false}):null;
  const iph=App.availableMarketOffer(mkt?.iphoriya),bestMkt=App.availableMarketOffer(mkt?.bestMarket);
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
    next=App.kopeks(effFloor)/100;
    clamped=true;
    note=(note?note+" · ":"")+"защита закупки";
  }
  return {changed:App.kopeks(next)!==App.kopeks(cur),price:next,note,clamped,iphPrice:iph?num(iph.price):null};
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
    if(canPrice&&cfg.priceMode!=="keep"){
      priceInfo=calcBulkRowPrice(p,cfg,nextCost);
      if(priceInfo.changed){
        patch.price=priceInfo.price;
        nextPrice=priceInfo.price;
        if(num(p.oldPrice)>0&&num(p.oldPrice)<=nextPrice)patch.old_price=null;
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
            ["none","До копейки"],
            ["1","До рубля"],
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
              <input id="bkCostVal" type="number" min="0" step="0.01" placeholder="0">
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
    if($("#bulkApplyBtn").disabled)return;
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
    applyBtn.previewRows=changed.map(({p,patch})=>({id:p.id,before_price:p.price,before_old:p.oldPrice??null,before_cost:p.cost,patch}));
    applyBtn.textContent=changed.length?`Применить к ${changed.length} тов.`:"Применить изменения";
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
          const iphP=num(App.availableMarketOffer(mkt?.iphoriya)?.price);
          const diff=App.moneyDiff(r.nextPrice,r.p.price);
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
  const plan=btn.previewRows||[];
  if(plan.some(row=>!App.ui.tagPick.has(row.id)||!App.byId("products",row.id))){
    errEl.textContent="Выбор изменился. Откройте массовое редактирование заново";errEl.hidden=false;return;
  }
  if(!plan.length){
    if(errEl){errEl.textContent="Нет изменений для применения — выберите параметры или проверьте условия";errEl.hidden=false;}
    return;
  }
  try{
    await App.saveModal(btn,async()=>{
      const saved=await App.api.rpc("edit_products_batch",{p_rows:plan},["products","audit_log"]);
      if(saved!==plan.length)throw new Error("Проверьте результат изменения товаров на складе");
    },["products"],`Обновлено товаров: ${plan.length}`,()=>{
      App.ui.tagPick.clear();App.ui._bulkPreviewUpdate=null;
    });
  }catch(e){
    errEl.textContent=e.message;errEl.hidden=false;btn.focus();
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

/* ---------- Быстрое изменение цены / витрины в 1 клик (карандаш в строке) ---------- */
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
    const ref=App.priceReference(mkt),adv=mkt?.advice;
    const effCost=curCost>0?curCost:(sup?num(sup.price):0);
    const margin=curPrice>0&&effCost>0?App.moneyDiff(curPrice,effCost):null;
    box.innerHTML=`<div class="pintel-card compact">
      <div class="pintel-metrics">
        ${App.can("cost")?`<div class="pintel-box"><span>Закупка / поставщик</span><div class="pintel-val"><b class="num">${curCost>0?money(curCost):"—"}</b></div>${sup?`<small>${esc((App.byId("suppliers",sup.supplierId)||{}).name||"Прайс")}: ${money(sup.price)}</small>`:""}</div>`:""}
        <div class="pintel-box pintel-iph"><span>${esc(ref?.shop||"Конкурент")}</span><div class="pintel-val"><b class="num">${ref?money(ref.price):App.marketCatalog?.loading?"Загрузка…":"Нет цены"}</b></div></div>
        ${App.can("cost")?`<div class="pintel-box"><span>Наценка${curCost<=0&&sup?" по прайсу":""}</span><div class="pintel-val"><b class="num ${margin!=null&&margin<0?"bad":""}">${margin!=null?(margin>=0?"+":"")+money(margin):"—"}</b></div>${margin!=null?`<small>${markupLabel(margin,effCost)}</small>`:""}</div>`:""}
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
    <p style="margin:0 0 8px"><b>${esc(p.name)}</b> <span class="pill mute">остаток ${App.retailQty(p)} шт.</span></p>
    <div id="qpMarketBox"></div>
    <div class="form" style="margin-top:10px">
      ${App.fld("qpPrice","Цена продажи, ₽",App.inp("qpPrice",p.price||0,"money","",canPrice?"":"disabled"))}
      ${canCost?App.fld("qpCost","Закупка, ₽",App.inp("qpCost",p.cost||0,"money","")):""}
      ${canStock?`<div class="fld full"><label>Витрины</label><div class="chips">${App.singleShop()?"":App.chk("qpSite","Выставлен на сайте",p.onSite)}${App.chk("qpAvito","Выставлен на Авито",p.onAvito)}</div></div>`:""}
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
// A re-render can replace the initiating button while the write is pending.
const pendingPrices=new Set();
async function saveProductPrice(product,patch,btn,success,close=false){
  const id=product.id;
  if(pendingPrices.has(id))return App.toast("Цена этого товара уже сохраняется");
  pendingPrices.add(id);
  const controls=btn.closest(".pa-row-acts")?.querySelectorAll("button")||[btn];
  for(const control of controls)control.disabled=true;
  const label=btn.textContent;
  btn.textContent="Сохраняем…";
  try{
    await App.api.update("products",id,patch);
    const fresh=await App.reload(["products"]).catch(()=>false);
    if(fresh===false&&App.byId("products",id)===product){
      // Only reflect confirmed values on the original record, never on a newer snapshot.
      for(const [key,field] of Object.entries({price:"price",cost:"cost",old_price:"oldPrice",on_site:"onSite",on_avito:"onAvito"})){
        if(key in patch)product[field]=patch[key];
      }
    }
    if(close&&btn.isConnected){App.ui._qpUpdate=null;App.closeModal()}
    App.render();
    App.toast(fresh===false?"Изменения сохранены. Не удалось обновить каталог":success);
  }catch(e){App.toast(e.message)}
  finally{
    pendingPrices.delete(id);
    for(const control of controls)control.disabled=false;
    btn.textContent=label;
  }
}
ACT.quickPriceSave=async(id,btn)=>{
  const p=App.byId("products",id);if(!p||btn.disabled)return;
  const patch={};
  if(App.can("price")&&document.getElementById("qpPrice")){
    patch.price=App.kopeks(App.val("qpPrice"))/100;
    if(num(p.oldPrice)>0&&num(p.oldPrice)<=patch.price)patch.old_price=null;
  }
  if(App.can("cost")&&App.can("price")&&document.getElementById("qpCost"))patch.cost=App.kopeks(App.val("qpCost"))/100;
  if(App.can("stock")&&document.getElementById("qpAvito")){
    if(!App.singleShop())patch.on_site=App.checked("qpSite");
    patch.on_avito=App.checked("qpAvito");
  }
  return saveProductPrice(p,patch,btn,"Товар обновлён",true);
};

/* ======================= РАЗДЕЛ «АНАЛИЗ ЦЕН» (ЗАКУПКА vs ПОСТАВЩИКИ vs МЫ vs iPHORIYA) ======================= */
const markupPercent=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2});
function markupLabel(amount,base){
  const rate=App.kopeks(amount)*100/App.kopeks(base);
  return rate<5&&rate>=4.995?"< 5%":markupPercent.format(rate)+"%";
}
function buildPriceAnalysisRows(){
  return S.products.filter(App.retailProduct).map(p=>{
    const qty=App.retailQty(p),cost=num(p.cost),price=num(p.price);
    const supplierOffers=(App.offersFor?.(p)||[]).filter(o=>num(o.price)>0);
    const bestSup=supplierOffers[0];
    const supName=bestSup?(App.byId("suppliers",bestSup.supplierId)?.name||"Поставщик"):"";
    const mkt=App.matchMarketForProduct?.(p,{newOnly:true,supplierOffers});
    const ref=App.priceReference(mkt),iph=App.availableMarketOffer(mkt?.iphoriya);
    const effCost=cost>0?cost:num(bestSup?.price);
    const margin=price>0&&effCost>0?App.moneyDiff(price,effCost):null;
    const low=margin!=null&&App.kopeks(margin)*20<App.kopeks(effCost);
    const diff=price>0&&ref?App.moneyDiff(price,ref.price):null;
    return {p,qty,cost,price,effCost,margin,low,bestSup,supName,supCount:supplierOffers.length,
      mkt,ref,iph,diff,advice:ref?mkt.advice:null};
  });
}
const higherPrice=r=>r.iph&&r.diff>500;
const priceGroups=[
  ["comparable","Есть с чем сравнить",r=>r.ref||r.bestSup],
  ["iphoriya","В наличии у iPhoriya",r=>r.iph],
  ["higher","Дороже iPhoriya > 500 ₽",higherPrice],
  ["lower","Дешевле iPhoriya > 500 ₽",r=>r.iph&&r.diff < -500],
  ["supplier","С прайсом поставщика",r=>r.bestSup],
  ["low_margin","Наценка ниже 5%",r=>r.low],
  ["all","Весь каталог",()=>true]
];
function priceResults(){
  const u=App.ui,words=u.paQ.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows=buildPriceAnalysisRows().filter(r=>{
    if(u.paCat&&!App.inCat(r.p,u.paCat))return false;
    if(u.paStock==="in"&&r.qty<=0||u.paStock==="out"&&r.qty>0)return false;
    if(!words.length)return true;
    const hay=[r.p.name,r.p.model,r.p.memory,r.p.color,r.p.sku,r.p.barcode,App.catName(r.p),r.supName,r.ref?.shop].filter(Boolean).join(" ").toLowerCase();
    return words.every(w=>hay.includes(w));
  });
  const groups=priceGroups.map(([id,label,test])=>({id,label,items:rows.filter(test)}));
  const list=(groups.find(g=>g.id===u.paFilter)||groups[0]).items;
  return {groups,list,overpriced:list.filter(higherPrice)};
}

function renderPriceAnalysisContent(embeddedInStock){
  ensureMarketLoaded(false);
  const u=App.ui,mob=isNarrow();
  const canPrice=App.can("price"),canRefresh=App.can("reports");
  const mktCat=App.marketCatalog||{};
  const {groups,list,overpriced}=priceResults();
  const group=groups.find(g=>g.id===u.paFilter)||groups[0];
  list.sort((a,b)=>{
    if(u.paSort==="diff_desc")return (b.diff??-Infinity)-(a.diff??-Infinity)||App.coll(a.p.name,b.p.name);
    if(u.paSort==="diff_asc")return (a.diff??Infinity)-(b.diff??Infinity)||App.coll(a.p.name,b.p.name);
    if(u.paSort==="margin_asc")return (a.margin??Infinity)-(b.margin??Infinity)||App.coll(a.p.name,b.p.name);
    if(u.paSort==="price_desc")return b.price-a.price||App.coll(a.p.name,b.p.name);
    if(u.paSort==="qty_desc")return b.qty-a.qty||App.coll(a.p.name,b.p.name);
    return App.coll(a.p.name,b.p.name);
  });

  const shown=list.slice(0,u.paLimit);
  setStockSelection(shown.map(r=>r.p.id),list.map(r=>r.p.id));
  const allPicked=shown.length>0&&shown.every(r=>App.ui.tagPick.has(r.p.id));

  const filtered=u.paQ.trim()||u.paCat||u.paStock!=="all";
  const activeFilters=Number(!!u.paCat)+Number(u.paStock!=="all")+Number(u.paSort!=="diff_desc");
  const busy=mktCat.loading||u.paRefreshing;
  const status=busy?"Обновляем цены…":mktCat.error?"Не удалось загрузить цены":
    mktCat.sourceAt?`Цены на ${App.dtt(mktCat.sourceAt)}${mktCat.failedSources?" · неполный":""}`:"Нет данных конкурентов";
  const quick=r=>`<button type="button" class="btn sm" data-act="quickPrice" data-id="${esc(r.p.id)}">Изменить цену</button>`;
  function actions(r){
    if(!canPrice)return "";
    const adv=r.advice;
    if(!adv)return mob?"":quick(r);
    const options=[["equal","Сравнять",adv.equalPrice],["lower","Снизить",adv.lowerPrice],["raise","Поднять",adv.raisePrice]]
      .filter(([key,,price],i,all)=>price>0&&price!==r.price&&all.findIndex(a=>a[2]===price)===i&&
        (key==="equal"||(key==="lower"?price<r.price:price>r.price)));
    const buttons=`<div class="pa-row-acts">
      ${options.length?`<small>Сразу установить цену · ориентир ${esc(r.ref.shop)}</small>`:""}
      ${options.map(([key,label,price])=>
        `<button type="button" class="btn sm ${adv.suggestAction===key?"pri":""}" data-act="paQuickSet" data-id="${esc(r.p.id)}|${price}">${label} · ${money(price)}</button>`).join("")}
      ${mob?"":`<button type="button" class="btn sm ghost" data-act="quickPrice" data-id="${esc(r.p.id)}">Своя цена</button>`}
    </div>`;
    return mob?buttons:`<details class="pa-suggestions"><summary>Изменить цену</summary>${buttons}</details>`;
  }
  function difference(r){
    if(!r.price)return '<span class="muted">Цена не задана</span>';
    if(!r.ref){
      const old=r.mkt?.iphoriya||r.mkt?.bestMarket;
      const reason=!old?"Нет совпадения":!old.inStock?"Нет в наличии":old.isFresh===false?"Цена устарела":"Нет актуальной цены";
      return `<span class="muted">${reason}</span>`;
    }
    if(!r.diff)return '<span class="pill mute">Цена совпадает</span>';
    return `<span class="pill ${r.diff>500?"warn":r.diff < -500?"info":"mute"}">${r.diff>0?"Дороже на":"Дешевле на"} ${money(Math.abs(r.diff))}</span>`;
  }
  function supplier(r){
    if(!r.bestSup)return '<span class="muted">Нет прайса</span>';
    const d=r.cost>0?App.moneyDiff(r.bestSup.price,r.cost):0;
    return `<button type="button" class="pa-sup-btn" data-act="spOpen" data-id="${esc(r.bestSup.id)}">
      <b>${money(r.bestSup.price)}</b>
      <small>${esc(r.supName)}${r.supCount>1?` (+${r.supCount-1})`:""}</small>
      ${d?`<small class="${d<0?"ok":"muted"}">${d>0?"+":""}${money(d)} к закупке</small>`:""}
    </button>`;
  }
  const markup=r=>r.margin==null?"":`<small class="pa-margin ${r.margin<0?"bad":r.low?"warn":"ok"}">${r.margin>0?"+":""}${money(r.margin)} · ${esc(markupLabel(r.margin,r.effCost))}${!r.cost?" по прайсу":""}</small>`;
  const meta=r=>`<small class="pa-meta">${r.qty?`${r.qty} шт.`:"Нет в наличии"}${r.p.categoryId&&!r.p.name.toLowerCase().includes(App.cat(r.p.categoryId)?.name?.toLowerCase()||"Без категории")?` · ${esc(App.cat(r.p.categoryId)?.name||"Без категории")}`:""}${r.ref&&r.mkt.exactColor===false?' · <strong>Другой цвет</strong>':""}</small>`;
  const check=r=>`<input type="checkbox" data-act="tagPick" data-id="${esc(r.p.id)}" aria-label="Выбрать ${esc(r.p.name)}" ${u.tagPick.has(r.p.id)?"checked":""}>`;
  const allCheck=`<input type="checkbox" data-act="tagPickAll" aria-label="Выбрать показанные (${shown.length})" ${allPicked?"checked":""}>`;
  const emptyMessage=busy?"Загружаем цены…":!groups.at(-1).items.length?
    (filtered?"Ничего не найдено":"В каталоге пока нет товаров"):
    mktCat.error?"Сравнение временно недоступно":group.id==="comparable"?"Нет актуальных цен для сравнения":"В этой группе нет товаров";
  const emptyState=`<div class="pa-empty" role="status">
    <b>${esc(emptyMessage)}</b>
    ${!busy&&filtered&&group.id!=="all"&&groups.at(-1).items.length?
      `<button type="button" class="btn" data-act="paShowAll">Во всех группах (${groups.at(-1).items.length})</button>`:
      !busy&&(filtered||u.paFilter!=="all")?'<button type="button" class="btn" data-act="paReset">Показать весь каталог</button>':""}
  </div>`;
  const bodyHtml=!shown.length?emptyState:mob
    ?`<section class="pa-results">
        <label class="pa-check">${allCheck}Выбрать показанные (${shown.length})</label>
        ${shown.map(r=>`<article class="pa-mcard${u.tagPick.has(r.p.id)?" is-picked":""}">
          <div class="pa-mcard-top">
            <label class="pa-mark">${check(r)}</label>
            <button type="button" class="pa-mcard-title" data-act="openProduct" data-id="${esc(r.p.id)}">
              <b>${esc(r.p.name)}</b>${meta(r)}
            </button>
          </div>
          <div class="pa-pair">
            <div>${canPrice?`<button class="pa-edit" type="button" data-act="quickPrice" data-id="${esc(r.p.id)}" aria-label="Изменить цену · ${esc(r.p.name)}">Наша цена ${App.ico("pencil","sm")}<b>${r.price?money(r.price):"—"}</b></button>`:`Наша цена<b>${r.price?money(r.price):"—"}</b>`}</div>
            <div>${esc(r.ref?.shop||"Конкурент")}<b>${r.ref?money(r.ref.price):"—"}</b></div>
          </div>
          <details class="pa-breakdown">
            <summary><span class="pa-compare">${difference(r)}</span>Подробнее</summary>
            <dl>
              <dt>Закупка</dt><dd>${r.cost>0?money(r.cost):"—"}</dd>
              <dt>Поставщик</dt><dd>${supplier(r)}</dd>
              <dt>Наценка</dt><dd>${markup(r)||"—"}</dd>
              ${r.mkt?.bestOther&&r.ref!==r.mkt.bestOther&&App.availableMarketOffer(r.mkt.bestOther)?`<dt>${esc(r.mkt.bestOther.shop)}</dt><dd>${money(r.mkt.bestOther.price)}</dd>`:""}
            </dl>
            ${actions(r)}
          </details>
        </article>`).join("")}
      </section>`
    :`<section class="card stock-table-card">
        <div class="tbl-wrap table-scroll" tabindex="0" role="region" aria-label="Сравнение цен"><table class="stock-table pa-table nostack"><thead><tr>
          <th class="tagsel">${allCheck}</th>
          <th class="pa-col-name">Товар</th>
          <th class="n pa-col-cost">Закупка<small>Поставщик</small></th>
          <th class="n pa-col-our">Наша цена<small>Наценка</small></th>
          <th class="n pa-col-iph">Конкурент</th>
          <th class="pa-col-act">Разница</th>
        </tr></thead><tbody>
          ${shown.map(r=>`<tr class="${u.tagPick.has(r.p.id)?"is-picked":""}">
            <td class="tagsel">${check(r)}</td>
            <td class="pa-col-name">
              <button type="button" class="pa-prod-link" data-act="openProduct" data-id="${esc(r.p.id)}"><b>${esc(r.p.name)}</b></button>
              ${meta(r)}
            </td>
            <td class="n num pa-col-cost">${r.cost>0?money(r.cost):"—"}<div>${supplier(r)}</div></td>
            <td class="n num pa-col-our"><b>${r.price?money(r.price):"—"}</b>${markup(r)}</td>
            <td class="n num pa-col-iph">
              ${r.ref?`<b class="pa-iph-price">${money(r.ref.price)}</b><small>${esc(r.ref.shop)}</small>`:"—"}
              ${r.mkt?.bestOther&&r.ref!==r.mkt.bestOther&&App.availableMarketOffer(r.mkt.bestOther)?`<small>${esc(r.mkt.bestOther.shop)} · ${money(r.mkt.bestOther.price)}</small>`:""}
            </td>
            <td class="pa-col-act"><div class="pa-diff-row">${difference(r)}</div>${actions(r)}</td>
          </tr>`).join("")}
        </tbody></table></div>
      </section>`;
  return `
    <div class="pa-wrap" data-nodirty data-stock-count="${list.length}">
      <section class="pa-controls">
        ${embeddedInStock?stockMode("pricing"):""}
        <div class="pa-tools">
          <input type="search" id="paSearchQ" placeholder="Товар, код или магазин" value="${esc(u.paQ)}" aria-label="Поиск в анализе цен">
          <label class="pa-group">
            <span aria-hidden="true">${group.label} · ${list.length}</span>
            ${App.sel("paGroup",groups.map(g=>[g.id,g.label+" · "+g.items.length]),group.id,'aria-label="Группа сравнения"')}
          </label>
          <details id="paFilters">
            <summary class="btn" aria-label="Фильтры${activeFilters?" · "+activeFilters:""}" title="Фильтры">${filterIcon}<span>Фильтры</span>${activeFilters||""}</summary>
            <div class="pa-fields">
              <label>Категория${App.sel("paCatSel",[["","Все категории"],...App.catOpts(false)],u.paCat)}</label>
              <label>Остаток${App.sel("paStockSel",[["all","Любой"],["in","В наличии"],["out","Нет в наличии"]],u.paStock)}</label>
              <label>Сортировка${App.sel("paSortSel",[
                ["diff_desc","Сначала дороже рынка"],["diff_asc","Сначала дешевле рынка"],
                ["margin_asc","Сначала низкая наценка, ₽"],["qty_desc","По убыванию остатка"],
                ["price_desc","По убыванию цены"],["name","По названию"]],u.paSort)}</label>
              ${shown.length||mktCat.loading||(!filtered&&u.paFilter==="all")?'<button type="button" class="btn" data-act="paReset">Сбросить всё</button>':""}
            </div>
          </details>
        </div>
        <div class="pa-info">
          <span role="status">${esc(status)}</span>
          ${mktCat.error?'<button type="button" data-act="paRetry">Повторить</button>':""}
          ${canRefresh&&!mktCat.error?`<button type="button" data-act="paRefreshMarket" ${busy?"disabled":""}>Обновить</button>`:""}
          <details id="paActions"><summary>Ещё</summary>
            <div class="pa-extras">
              ${canPrice&&overpriced.length?`<button class="btn" data-act="paSelectOverpriced">Выбрать дороже iPhoriya более чем на 500 ₽ (${overpriced.length})</button>`:""}
              ${App.can("stock")?'<button class="btn" data-act="spImport">Загрузить прайс поставщика</button>':""}
              <a class="btn" href="#market">Все конкуренты</a>
            </div>
          </details>
        </div>
      </section>
      ${stockPickBarHtml(list.length,true)}
      ${bodyHtml}
      ${shown.length<list.length?`<button class="btn wide" data-act="paMore">Показать ещё · ${shown.length} из ${list.length}</button>`:""}
    </div>`;
}

function bindPriceAnalysisControls(){
  const pq=$("#paSearchQ");
  if(!pq)return;
  const u=App.ui;
  const apply=()=>{u.paLimit=250;App.render()};
  pq.addEventListener("input",()=>{
    u.paQ=pq.value;
    const pos=pq.selectionStart;
    apply();
    const el=$("#paSearchQ");
    if(el){el.focus({preventScroll:true});try{el.setSelectionRange(pos,pos)}catch(e){}}
  });
  for(const [id,key] of [["paCatSel","paCat"],["paStockSel","paStock"],["paSortSel","paSort"],["paGroup","paFilter"]]){
    const el=$("#"+id);
    el.addEventListener("change",()=>{u[key]=el.value;apply()});
  }
  $("#paActions").addEventListener("click",e=>{
    if(e.target.closest(".btn"))$("#paActions").open=false;
  });
}
ACT.paShowAll=()=>{Object.assign(App.ui,{paFilter:"all",paLimit:250});App.render()};
ACT.paReset=()=>{
  Object.assign(App.ui,{paQ:"",paCat:"",paStock:"all",paSort:"diff_desc",paFilter:"all",paLimit:250});
  $("#paFilters").open=false;
  App.render();
};
ACT.paMore=()=>{App.ui.paLimit+=250;App.render()};
ACT.paSelectOverpriced=()=>{
  if(!App.can("price"))return;
  const {overpriced}=priceResults();
  if(!overpriced.length)return App.toast("Нет товаров дороже iPhoriya более чем на 500 ₽");
  App.ui.tagPick.clear();
  overpriced.forEach(r=>App.ui.tagPick.add(r.p.id));
  App.render();
  App.toast(`Выбрано позиций дороже iPhoriya: ${overpriced.length}`);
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
  const patch={price:nextPrice};
  if(num(p.oldPrice)>0&&num(p.oldPrice)<=nextPrice)patch.old_price=null;
  return saveProductPrice(p,patch,btn,`«${p.name}» → ${money(nextPrice)}`);
};
ACT.paRetry=()=>{
  if(App.marketCatalog?.loading)return;
  ensureMarketLoaded(true);
  App.render();
};
ACT.paRefreshMarket=async(_,btn)=>{
  if(App.ui.paRefreshing||!App.can("reports"))return;
  App.ui.paRefreshing=true;
  if(btn){btn.disabled=true;btn.textContent="Собираем цены…";}
  try{
    const r=await App.api.invoke("market-refresh",{});
    if(App.invalidateMarketCatalog)App.invalidateMarketCatalog();
    const result=await App.ensureMarketCatalog?.({force:true});
    if(result?.error)throw Error(result.error);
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
  render(){return renderPriceAnalysisContent(false)},
  after(){bindPriceAnalysisControls();App.syncTagPick()}
};

VIEWS.stock={
  ownSearch:true,
  deps:["products","units","categories","warehouses","points","movements","sales","preorders","settings","sprices","suppliers","partcats","partlinks"],
  after(){
    if(App.ws==="service")return App.serviceStock.bind();
    if($("#stockTableSlot"))mountStockTabulator();
    if($("#unitTableSlot"))mountUnitTabulator();
    if(isNarrow()){if(stockTab)destroyStockTabulator();if(unitTab)destroyUnitTabulator()}
    if($("#stockPickBar"))App.syncTagPick();
    const count=$("[data-stock-count]")?.dataset.stockCount;if(count!=null)syncTitleCount(count);
    const uq=$("#unitRegQ");
    if(uq){uq.addEventListener("input",()=>{App.ui.unitQ=uq.value;const pos=uq.selectionStart;App.render();const el=$("#unitRegQ");if(el){el.focus();try{el.setSelectionRange(pos,pos)}catch(e){}}});}
    const uw=$("#unitRegWh");if(uw)uw.addEventListener("change",()=>{App.ui.unitWh=uw.value;App.render()});
    const uc=$("#unitRegCond");if(uc)uc.addEventListener("change",()=>{App.ui.unitCond=uc.value;App.render()});
    bindPriceAnalysisControls();
  },
  actions:()=>App.ws==="service"||App.ui.sf.view==="categories"||(App.ui.sf.view==="pricing"&&App.can("cost"))?"":(App.can("stock")?'<a class="btn" href="#docs">Склад</a>':"")
    +(App.can("receive")?'<a class="btn" href="#receive">Приёмка / IMEI</a>':"")
    +(App.can("stock")?'<button class="btn" data-act="catalogNew">Из каталога Apple</button>':"")
    +`<button class="btn" data-act="tagsFromPick">${App.ui.tagPick.size?"Ценники ("+App.ui.tagPick.size+")":"Ценники"}</button>`
    +(App.can("io")?'<button class="btn" data-act="exportDlg" data-id="products">Экспорт</button><button class="btn" data-act="importDlg">Импорт</button>':"")
    +(App.can("stock")?'<button class="btn pri" data-act="newProduct">+ Товар</button>':""),
  render(){
    if(App.ws==="service")return App.serviceStock.render();
    const u=App.ui,f=u.sf,mob=isNarrow();
    if(f.cat&&f.cat!=="__none"&&!App.cat(f.cat)){f.cat="";sfSave()}
    if(f.view==="categories"){u.stockShown=[];return stockCategoryView(mob)}
    if(f.view==="units"){u.stockShown=[];return stockUnitsView(mob)}
    if(f.view==="pricing"&&App.can("cost"))return renderPriceAnalysisContent(true);
    if(f.view==="pricing")f.view="products";
    const {count,html}=stockProductsBody(mob);
    return `<div class="sgrid stock-products${mob?" nar":""}" data-nodirty data-stock-count="${count}">${mob?"":catTree()}<div class="smain">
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
  if(!p||App.ui.stockWh||App.retailWhs().length<=1)return "";
  const parts=visibleStockWhs().map(w=>[w.name,App.freeQty(p,w.id)]).filter(([,n])=>n>0);
  if(!parts.length)return "";
  return `<small class="stock-wh-sub">${parts.map(([nm,n])=>esc(nm)+": "+n).join(" · ")}</small>`;
}
function stockRowQuickActs(p,q){
  if(!App.can("receive")||!p)return "";
  const canMove=App.can("stock")&&q>0&&App.whs().length>1;
  return `<span class="stock-qacts">${quickReceiveButton(p)}${canMove?`<button type="button" class="btn sm ghost" data-act="quickDoc" data-id="transfer|${esc(p.id)}" title="Переместить между складами">${App.ico("swap","sm")}</button>`:""}</span>`;
}
function quickReceiveButton(p){
  return App.ws!=="service"&&App.can("receive")&&App.quickReceiveItem?.(p)?`<button type="button" class="btn sm ghost stock-receive" data-act="quickReceive" data-id="${esc(p.id)}" title="Быстрая приёмка" aria-label="Принять: ${esc(p.name)}">${App.ico("inbound","sm")}Принять</button>`:"";
}
App.isServiceItem=isServiceItem;
function isServiceItem(p){
  return p&&(p.type==="service"||p.kind==="service"||p.isService||App.catAnc(p.categoryId).some(c=>/услуг/i.test(c?.name||"")));
}
const reservedQty=b=>b.reserved+b.poolLimit;
function qtyCell(b,p,inlineActions=true){
  const q=b.free,held=reservedQty(b);
  if(isServiceItem(p))return '<span class="pill mute stock-qty">Услуга</span>';
  return `<div class="stock-qty-wrap"><button type="button" class="stock-balance-btn" data-act="stockBalance" data-id="${esc(p.id)}" aria-label="Свободно ${q} шт. Резерв ${held}. Остатки: ${esc(p.name)}" title="Остатки и резервы"><span class="pill ${q<=0?"bad":App.isLow(p)?"warn":"ok"} stock-qty">${inlineActions?"":"Свободно "}${q} шт. ›</span>${held?`<span class="product-held">Резерв ${held}</span>`:""}</button>${inlineActions?stockRowQuickActs(p,q):""}</div>${qtyWhBreak(p)}`;
}
ACT.stockBalance=id=>{
  const p=App.byId('products',id);if(!p||!App.inRetailCatalog(p))return App.toast('Товар недоступен');
  if(['products','units','points','warehouses','settings','preorders'].some(key=>App.dataReady?.(key)===false))return App.toast('Остатки и резервы не загружены');
  const wh=App.ui.view==='stock'?App.ui.stockWh||'':'';
  if(wh&&!visibleStockWhs().some(w=>w.id===wh))return App.toast('Выберите доступный склад');
  if(S.products.stockIncomplete||App.reportReady?.(['products','units','preorders'])===false)return App.toast('Остатки загружены не полностью. Обновите данные');
  const b=visibleBalance(p,wh),incoming=App.incomingStock('',false,wh).get(id),canOrder=App.incomingReady();
  const stats=[['Всего',b.total],['Резерв',reservedQty(b)],['Свободно',b.free]];
  const diff=p.trackSerial&&serialReady()?serialAudit(wh).get(id):null;
  if(canOrder)stats.push(['В пути',incoming?.qty||0]);
  const units=visibleStockUnits(p,wh);
  const whs=visibleStockWhs().filter(w=>w.id!==wh&&(!App.reserveWh(w.id)||num(p.stock?.[w.id])));
  App.openModal(App.head('Остатки и резервы')+`<section class="stock-detail">
    <strong>${esc(p.name)}</strong>
    <small class="stock-scope">${wh?esc(App.whName(wh)):App.can('allPoints')?'Все склады':'Склады своей точки'}</small>
    <dl>${stats.map(([label,n])=>`<div><dt>${label}</dt><dd>${n}</dd></div>`).join('')}</dl>
    ${!canOrder&&App.can('stock')?'<p class="muted">Данные о поставках недоступны.</p>':''}
    ${b.offline?`<p>В чеках без синхронизации: ${b.offline} шт.</p>`:''}
    ${diff?`${serialNote(diff)}<p>Сверьте номера с последней приёмкой и перемещениями. В подсчёт входят устройства в резерве.</p>`:b.unmatched||b.free+b.reserved+b.poolLimit+b.offline!==b.total?'<p class="badc">Сверьте остаток с резервами и серийными номерами.</p>':''}
    ${b.pooled?`<p>Предзаказы без привязки к складу: ${b.pooled} шт. ${wh?'Ограничивают продажу здесь на '+b.poolLimit+' шт.':'Учтены один раз по всей сети. Свободные остатки точек не суммируются.'}</p>`:''}
    ${whs.length?`<h3>${wh?'Другие склады':'По складам'}</h3>`:''}${whs.map(w=>{const row=App.stockBalance(p,w.id);return `<div class="balance-line"><span>${esc(w.name)}<small>Всего ${row.total}${row.reserved?' · резерв '+row.reserved:''}${row.poolLimit?' · предзаказы сети '+row.poolLimit:''}${row.offline?' · без синхронизации '+row.offline:''}${row.unmatched?' · без номера '+row.unmatched:''}</small></span><b>${row.free} своб.</b></div>`}).join('')}
    ${incoming?.transfers.length?`<h3>Между магазинами</h3>${incoming.transfers.map(({src,dst,qty})=>`<div class="balance-line"><span>${esc(App.whName(src))} → ${esc(App.whName(dst))}</span><b>${qty} шт.</b></div>`).join('')}
      <button type="button" class="btn sm" data-act="stockShipments" data-id="${esc(id)}">Найти перемещения по товару</button>`:''}
    ${incoming?.orders.length?`<h3>От поставщиков</h3>${incoming.orders.map(({order:o,qty})=>`<button type="button" class="balance-line" data-act="poOpen" data-id="${esc(o.id)}"><span>${esc(o.num)} · ${esc(App.whName(o.whId))}<small>${o.expectedDate?App.dt(o.expectedDate):'Срок не указан'}</small></span><b>${qty} шт. ›</b></button>`).join('')}`:''}
    ${units.length?`<h3>IMEI и серийные номера</h3>${units.map(u=>`<button type="button" class="balance-line" data-act="unitHist" data-id="${esc(u.id)}"><span>${esc(App.unitCode(u))}<small>${esc(App.whName(u.whId))}</small></span><b>${u.status==='reserved'||App.reserveWh(u.whId)?'Резерв':'На складе'} ›</b></button>`).join('')}`:''}
    <div class="acts"><button type="button" class="btn" data-act="openProduct" data-id="${esc(id)}">Карточка товара</button>${quickReceiveButton(p)}</div></section>`);
};

/* ---------- Содержимое склада (и в карточке, и на странице «Склад») ---------- */
function warehouseLink(id){
  if(!App.isServiceWarehouse(id))return `<button type="button" class="btn" data-act="whStock" data-id="${esc(id)}">Товары этого склада</button>`;
  if(id===App.serviceWh()&&App.wsAllowed("service"))return `<button type="button" class="btn" data-act="whStock" data-id="${esc(id)}">Открыть запчасти</button>`;
  return App.can("stock")?'<button class="btn" data-act="partCategories">Категории запчастей</button>':"";
}
function whTotals(products,id,label){
  let count=0,cost=0,retail=0;
  for(const p of products){
    const qty=Math.max(0,App.qtyIn(p,id));
    count+=qty;
    retail+=qty*App.kopeks(p.price);
    if(App.can("cost"))cost+=qty*App.kopeks(p.cost);
  }
  return `<summary class="stock-summary-line"><b>${label}</b>
      <span>${products.length} поз.</span><span>${count} шт.</span></summary>
      <div>В рознице <b>${money(retail/100)}</b>${App.can("cost")?` · В закупке <b>${money(cost/100)}</b> · Маржа <b>${money((retail-cost)/100)}</b>`:""}</div>`;
}
function whBody(id,{noActs=false}={}){
  const w=App.byId("warehouses",id);if(!w)return '<div class="empty">Склад не найден</div>';
  const st=App.can("stock")&&w.active!==false;
  const service=App.isServiceWarehouse(id);
  const category=service?App.serviceStock.categoryName:App.catName;
  const ps=S.products.filter(p=>App.qtyIn(p,id)!==0).sort((a,b)=>category(a).localeCompare(category(b))||String(a.name).localeCompare(b.name)||String(a.id).localeCompare(String(b.id)));
  const label=noActs?(App.singleShop()?"В зоне":"Итого"):"Остатки";
  return `<details class="stock-summary" data-wh="${esc(id)}" data-label="${label}">${whTotals(ps,id,label)}</details>
    ${st&&!noActs?`<div class="row-f wrap whacts"><button class="btn pri sm" data-act="whDoc" data-id="in|${esc(id)}">+ Приход</button><button class="btn sm" data-act="whDoc" data-id="transfer|${esc(id)}">${App.ico("swap","sm")} Переместить</button><button class="btn sm" data-act="whDoc" data-id="writeoff|${esc(id)}">− Списать</button><button class="btn sm" data-act="whDoc" data-id="inventory|${esc(id)}">Инвентаризация</button><button class="btn sm" data-act="printWh" data-id="${esc(id)}">Печать остатков</button></div>`:""}
    <input type="search" class="whQ" placeholder="Товар или IMEI на складе" autocomplete="off" data-nodirty aria-label="Поиск по складу" style="width:100%;margin:12px 0 8px">
    <div class="whlist">${ps.map(p=>{const q=App.qtyIn(p,id),free=App.singleShop()&&App.saleWh(id)?App.freeQty(p,id):service?App.partFree(p,id):q,units=p.trackSerial?App.unitsOf(p.id,{wh:id}):[];
      return `<div class="whr" data-s="${esc([p.name,p.brand,p.sku,p.barcode,category(p),...units.flatMap(u=>[u.imei,u.imei2,u.serialNo])].join(" ").toLowerCase())}">
        <button type="button" class="whr-main" data-warehouse="${esc(id)}" data-act="${service?"rdStock":"openProduct"}" data-id="${esc(p.id)}"><b>${esc(p.name)}${p.trackSerial?` <span class="pill info">${App.codeLbl(p)}</span>`:""}</b><small>${esc(category(p))}${free!==q?` · Свободно ${free} из ${q}`:""}${units.length?" · "+units.slice(0,3).map(u=>esc(App.unitCode(u))).join(", ")+(units.length>3?" и ещё "+(units.length-3):""):""}</small></button>
        <span class="whr-q ${q<0?"bad":""}"><span class="pill ${q<=0?"bad":App.isLow(p)?"warn":"ok"}">${q} шт.</span></span><span class="whr-p">${money(p.price)}</span>
        ${st&&!(App.singleShop()&&App.reserveWh(id))?`<span class="whr-a">${App.rowActions(p.name,[
          ["whDoc",`transfer|${id}|${p.id}`,"swap","Переместить на другой склад","Перенос"]
        ],[["whDoc",`writeoff|${id}|${p.id}`,"minus","Списать товар"]])}</span>`:""}</div>`}).join("")||'<div class="empty">На складе пока нет товаров. Добавьте их приходом или перемещением.</div>'}
      <div class="empty whNone" hidden>Ничего не найдено</div></div>`;
}
function whSearchBind(root=document){
  root.querySelectorAll(".whQ").forEach(q=>{
    const box=q.parentElement,summary=box.querySelector(".stock-summary[data-wh]");
    const rows=[...box.querySelectorAll(".whr")];
    const filter=()=>{
      const terms=q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const matches=[];
      for(const row of rows){
        row.hidden=!terms.every(term=>row.dataset.s.includes(term));
        if(!row.hidden)matches.push(App.byId("products",row.querySelector(".whr-main").dataset.id));
      }
      box.querySelector(".whNone").hidden=matches.length>0||!rows.length;
      summary.innerHTML=whTotals(matches.filter(Boolean),summary.dataset.wh,terms.length?"Найдено":summary.dataset.label);
    };
    q.oninput=filter;
    if(q.value)filter();
  });
}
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
      <div class="acts">${warehouseLink(id)}<button class="btn" data-act="close">Закрыть</button></div>`);
    whSearchBind(document.getElementById("modal"));
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};
ACT.whDoc=arg=>{
  const [type,id,pid]=arg.split("|"),p=App.byId("products",pid);
  if(type==="in"&&!pid&&!App.reserveWh(id)&&App.navAllowed("receive","crm")&&App.can("receive")&&App.shopReceive)return App.shopReceive(id);
  if(!App.whs().some(w=>w.id===id)||pid&&!p)return App.toast("Склад или товар недоступен");
  const input=["in","inventory"].includes(type)?{destination:id}:{source:id};
  if(p)Object.assign(input,{productId:p.id,name:p.name,qty:p.trackSerial?0:1,cost:num(p.cost),newUnits:[],unitIds:[],foundCodes:[]});
  ACT.newDoc(type,input);
};
App.selectWarehouse=(id,tab=App.ui.docsTab)=>{
  Object.assign(App.ui,{docWh:id,docsTab:tab,docType:"",docQ:"",docStatus:""});
  if(App.ui.view==="docs")App.render();
};
ACT.docArchiveToggle=()=>{
  App.ui.docArchive=!App.ui.docArchive;
  if(!App.ui.docArchive&&App.byId("warehouses",App.ui.docWh)?.active===false)return App.selectWarehouse("","balance");
  App.render();
};
ACT.docsTab=id=>{App.ui.docsTab=id;App.render()};
ACT.whStock=id=>{
  App.closeModal();
  if(App.isServiceWarehouse(id)){
    if(id===App.serviceWh()&&App.wsAllowed("service"))return App.changeWorkspace("service","stock");
    return ACT.whOpen(id);
  }
  Object.assign(App.ui,{stockWh:id,stockQ:"",stockLimit:0,sf:SF0()});
  App.ui.sf.view="products";sfSave();
  if(App.ws==="service")return App.changeWorkspace("crm","stock");
  if(App.ui.view==="stock")App.render();else location.hash="stock"};
ACT.moreStock=()=>{App.ui.stockLimit=(App.ui.stockLimit||(isNarrow()?300:50))+300;if(!isNarrow()&&stockTab&&stockTabBuilt&&document.getElementById("stockBody"))App.stockFilterInput();else App.render()};

/* ======================= КАРТОЧКА ТОВАРА + СВЕРКА С iPHORIYA ======================= */
ACT.newProduct=(_,button)=>productForm(null,button);
// The default card is read-only. Edits use the existing form and the same product ID.
const showcaseAllowed=()=>App.singleShop()&&App.can("stock")&&!App.restoredPos;
const webItems=()=>S.products.filter(p=>App.retailProduct(p)||p.onSite);
const storefront={query:"",filter:"all",limit:60};
function webRows(){
  const {query,filter,limit}=storefront;
  const tokens=query.toLowerCase().trim().split(/\s+/);
  const items=webItems().filter(p=>{
    if(filter!=="all"&&!!p.onSite!==(filter==="selected"))return false;
    const search=[p.name,p.sku,p.barcode,p.brand,p.model].join(" ").toLowerCase();
    return tokens.every(t=>search.includes(t));
  });
  return `<p class="web-count">Найдено · ${items.length}</p>`+
    items.slice(0,limit).map(p=>`<button class="web-entry" data-act="openProduct" data-id="${esc(p.id)}">
      <span><b>${esc(p.name)}</b><small>${p.archived?"В архиве":App.retailProduct(p)?"К продаже · "+App.freeQty(p)+" шт.":"Только для ремонта"}</small></span>
      <span><b>${money(p.price)}</b><small class="${p.onSite?"okc":""}">${p.onSite?"Выбран":"Скрыт"}</small></span>
    </button>`).join("")+(items.length>limit?'<button class="btn wide" data-act="webMore">Показать ещё</button>':"")+
    (items.length?"":'<div class="empty">Товаров нет. Измените фильтр или добавьте товар в каталог.</div>');
}
TITLES.showcase="Витрина";
VIEWS.showcase={
  ownSearch:true,deps:["products","units","preorders","settings","warehouses","points"],
  render(){
    if(!showcaseAllowed())return '<p>Нет доступа к витрине</p>';
    const st=App.settings(),sync=st.siteSync;
    const warning=sync&&(st.siteMode!=="woocommerce"&&!st.siteHookUrl?"Укажите адрес уведомлений":st.siteLastError?"Ошибка обмена":"");
    return `<section class="card web-shop" data-nodirty>
      <div class="row-f wrap"><h2>Товары для сайта</h2><span class="pill ${sync&&!warning?"ok":"warn"}">${warning||(sync?"Автообмен включён":"Автообмен выключен")}</span></div>
      <div class="row-f wrap web-actions">
        <small>Приём заказов ${st.siteOrders?"включён":"выключен"}${st.siteLastSync?" · Последняя попытка "+esc(App.dtt(st.siteLastSync)):""}</small>
        ${App.navAllowed("orders","crm")?'<a class="btn sm" href="#orders">Заказы с сайта</a>':""}
        ${App.can("settings")?'<button class="btn sm" data-act="settingsTab" data-id="site">Настроить обмен</button>':""}
      </div>
      <div class="web-filter"><input type="search" id="webSearch" aria-label="Поиск по витрине" placeholder="Товар, артикул или код" value="${esc(storefront.query)}">
      ${App.sel("webFilter",[["all","Все товары"],["selected","Выбранные"],["hidden","Скрытые"]],storefront.filter,'aria-label="Отбор для сайта"')}</div>
      <div id="webList">${webRows()}</div></section>`;
  },
  after(){
    if(!$("#webList"))return;
    const change=()=>{Object.assign(storefront,{query:$("#webSearch").value,filter:$("#webFilter").value,limit:60});$("#webList").innerHTML=webRows()};
    $("#webSearch").oninput=change;$("#webFilter").onchange=change;
  }
};
ACT.webMore=()=>{storefront.limit+=60;$("#webList").innerHTML=webRows()};
async function readPublication(id,box,enabled=null){
  if(!showcaseAllowed()||!box||box.dataset.busy)return;
  box.dataset.busy="1";
  box.innerHTML=enabled===null?"Проверяем витрину…":"Сохраняем выбор…";
  const request=value=>App.api.rpc("shop_publication",{p_product:id,p_enabled:value});
  try{
    let result;
    try{result=await request(enabled)}
    catch(e){
      if(enabled===null)throw e;
      result=await request(null);
      if(result?.selected!==enabled)throw e;
    }
    if(typeof result?.selected!=="boolean")throw Error("Нет ответа сервера");
    const p=App.byId("products",id);
    if(!p||!showcaseAllowed())return;
    p.onSite=result.selected;
    if($("#webList"))$("#webList").innerHTML=webRows();
    if(!box.isConnected)return;
    const queue={pending:"В очереди на отправку",error:"Ошибка отправки",done:"Задание обработано"}[result.queue];
    box.innerHTML=`<b>Сайт · ${result.selected?"выбран":"скрыт"}</b>
      <small>${result.visible?"В выгрузке · "+num(result.qty)+" шт.":"Нет в открытой выгрузке"}${queue?" · "+queue:""}</small>
      ${App.settings().siteSync?"":"<small>Автообмен выключен</small>"}
      ${result.eligible||result.selected?`<button type="button" class="btn" data-act="publishItem" data-id="${esc(id)}" data-enable="${!result.selected}">${result.selected?"Снять с витрины":"Добавить на витрину"}</button>`:"<small>Публикация недоступна</small>"}`;
  }catch(e){
    if(box.isConnected)box.innerHTML=`<span role="alert">${enabled===null?"Статус недоступен":"Изменение не подтверждено"}. ${esc(e.message)}</span><button class="btn" data-act="publicationCheck" data-id="${esc(id)}">Проверить статус</button>`;
  }finally{delete box.dataset.busy}
}
ACT.publishItem=(id,btn)=>readPublication(id,btn.closest(".web-choice"),btn.dataset.enable==="true");
ACT.publicationCheck=(id,btn)=>readPublication(id,btn.closest(".web-choice"));
function shopCard(id,opener){
  const p=App.byId("products",id);
  if(!p)return App.toast("Позиция не найдена. Обновите каталог");
  const wh=App.serviceWh(),edit=App.can("stock");
  const pendingPart=!!wh&&opener?.dataset?.warehouse===wh&&!Object.keys(p.stock||{}).length;
  const part=pendingPart||App.servicePart(p,wh);
  const retail=!pendingPart&&App.inRetailCatalog(p),b=App.stockBalance(p);
  const service=part?App.qtyIn(p,wh):0,free=part?App.partFree(p,wh):0;
  const rows=[["Товары",b.total,b.reserved,b.free],["Запчасти",service,service-free,free]]
    .filter((_,i)=>i?part:retail);
  const info=[p.brand,p.model,p.memory,p.color,p.condition,p.sku,p.barcode].filter(Boolean).join(" · ");
  App.openModal(App.head(part&&!retail?"Запчасть":"Карточка товара")+`
    <section class="shop-card">
      <h3>${esc(p.name)}</h3><span>${esc(info)}</span>
      <strong>${money(p.price)}</strong>
      <div class="shop-qty"><small>Зона</small><small>Всего</small><small>Резерв</small><small>Свободно</small>
        ${rows.map(([label,total,held,ready])=>`<b>${label}</b><span>${total}</span><span>${held}</span><b>${ready}</b>`).join("")}</div>
      ${b.offline?`<small>Без связи оформлено · ${b.offline} шт.</small>`:""}
      ${b.unmatched?`<small>Проверить серийные номера · ${b.unmatched} шт.</small>`:""}
      ${part?`<div>Категория запчасти · ${esc(App.serviceStock.categoryName(p))}</div>`:""}
      ${edit&&(retail||p.onSite)?'<div class="web-choice" aria-live="polite"></div>':""}
      ${part&&!pendingPart&&edit?`<button class="btn" data-act="shopPartCategory" data-id="${esc(id)}">Категория запчасти</button>`:""}
    </section>
    <div class="acts">${retail||edit?`<button class="btn pri" data-act="shopProductDetails" data-id="${esc(id)}" data-warehouse="${esc(opener?.dataset?.warehouse||"")}">${edit?"Изменить карточку":"Подробнее"}</button>`:""}</div>`);
  if($("#modal .web-choice"))readPublication(id,$("#modal .web-choice"));
}
ACT.shopProductDetails=(id,btn)=>productForm(id,btn);
ACT.openProduct=(id,btn)=>App.singleShop()&&id?shopCard(id,btn):productForm(id,btn);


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
  const pt=App.point(),mine=new Set(App.retailWhs().filter(w=>pt&&w.pointId===pt.id).map(w=>w.id));
  const tot=App.freeQty(p),here=Math.min(tot,App.retailWhs().filter(w=>mine.has(w.id)).reduce((a,w)=>a+App.freeQty(p,w.id),0));
  const attrs=[["Модель",p.model],["Память",p.memory],["Цвет",p.color],["Состояние",p.condition],["Бренд",p.brand],...Object.entries(p.attrs||{}),["Гарантия",num(p.warrantyMonths)?p.warrantyMonths+" мес.":""],["Артикул",p.sku],["Штрихкод",p.barcode]].filter(([,v])=>v);
  const units=p.trackSerial?S.units.filter(u=>u.productId===p.id&&u.status==="in_stock"):[];
  App.openModal(App.head(esc(p.name),App.apprPill?App.apprPill(p):"")+`
    <div class="pview">
      <div class="pv-price"><b>${money(p.price)}</b><span class="pill ${here?"ok":"bad"}">${here?"здесь "+here+" шт":"здесь нет"}</span>${tot>here?`<span class="muted">всего ${tot} шт</span>`:""}</div>
      <div id="pvPriceIntel">${renderSellerMarketStrip(p)}</div>
      <div class="pstock"><button class="btn" data-act="stockBalance" data-id="${esc(p.id)}">Остатки и резервы</button>${App.retailWhs().filter(w=>App.freeQty(p,w.id)).map(w=>`<span class="chip ${mine.has(w.id)?"on":""}">${esc(w.name)} <b>${App.freeQty(p,w.id)}</b></span>`).join('')}</div>
      ${attrs.length?`<dl class="rdl">${attrs.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`:""}
      ${units.length?`<h3 class="sub-h">Экземпляры в наличии</h3><div class="list-mini">${units.slice(0,20).map(u=>`<button data-act="openUnit" data-id="${esc(u.id)}"><span>${esc(App.unitCode(u))}<small>${esc(App.whName(u.whId))}${u.batteryHealth!=null&&u.batteryHealth!==""?" · АКБ "+u.batteryHealth+"%":""}${u.condition?" · "+esc(u.condition):""}</small></span><b class="num">${money(App.unitPrice?App.unitPrice(u,p):p.price)}</b></button>`).join("")}</div>`:""}
      ${p.description?`<p class="muted">${esc(p.description)}</p>`:""}
    </div>
    <div class="acts"><button class="btn" data-act="tagOne" data-id="${esc(p.id)}">Ценник</button><button class="btn" data-act="thermalTag" data-id="${esc(p.id)}">Термоэтикетка</button>${App.can("sale")&&here&&p.approval!=="pending_create"?`<button class="btn pri" data-act="pvSell" data-id="${esc(p.id)}">Добавить в чек</button>`:""}</div>`);
}
ACT.pvSell=id=>{if(App.enterWorkspace("pos")){App.closeModal();ACT.posAdd(id)}};
ACT.unitAll=()=>{App.ui.unitAll=!App.ui.unitAll;if(App.ui.prodOpen)productForm(App.ui.prodOpen,null,App.ui.productWarehouse)};

/* Интерактивный блок сверки цены с закупкой, поставщиком и iPhoriya внутри карточки товара */
function renderProductPriceIntel(draft,showCost,canPrice){
  const curPrice=num(draft.price),curCost=num(draft.cost);
  const supOffers=showCost&&App.offersFor?App.offersFor(draft).filter(o=>num(o.price)>0):[];
  const bestSup=supOffers[0]||null;
  const supName=bestSup?(App.byId("suppliers",bestSup.supplierId)||{}).name||"Поставщик":"";
  const effCost=curCost>0?curCost:(bestSup?num(bestSup.price):0);
  const margin=curPrice>0&&effCost>0?App.moneyDiff(curPrice,effCost):null;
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

function openingWarehouses(){
  return App.whOpts().filter(([key])=>!App.isServiceWarehouse(key)&&!App.reserveWh(key)&&visibleWarehouse(App.byId("warehouses",key)));
}
function productForm(id,opener,warehouse=opener?.dataset?.warehouse||""){
  const p=id?App.byId("products",id):{condition:"Новый",onSite:!App.singleShop(),onAvito:false,minQty:0,categoryId:App.ui.view==="stock"&&App.cat(App.ui.sf.cat)?.id||""};
  if(!p)return;
  App.ui.prodOpen=id||"";
  App.ui.productWarehouse=warehouse;
  const edit=App.can("stock"),price=App.can("price"),cost=App.can("cost");
  if(!edit)return id?productView(p):App.toast("Нет права создавать товары");
  const stock=id?visibleBalance(p,""):null;
  const opening=!id&&App.can("receive")&&!App.denied("docPost");
  ensureMarketLoaded(false);
  const moves=id?App.sortDesc(S.movements.filter(m=>m.productId===id),"at").slice(0,15):[];
  const units=id&&p.trackSerial?App.sortDesc(S.units.filter(u=>u.productId===id&&(App.ui.unitAll||u.status==="in_stock")),"createdAt"):[];
  const attrs=Object.entries(p.attrs||{}).filter(([,v])=>v);
  App.openModal(App.head(id?esc(p.name):"Новый товар",(id&&p.archived?'<span class="pill mute">архив</span>':"")+(id&&App.apprPill?App.apprPill(p):""))+(id&&App.apprPanel?App.apprPanel(p):"")+`
  ${id?`<div class="pstock"><b>Всего ${stock.total} шт.</b><span>Свободно ${stock.free}</span><span>Резерв ${reservedQty(stock)}</span></div><div class="pstock">${visibleStockWhs().map(w=>{const q=App.qtyIn(p,w.id);return `<button type="button" class="chip ${q?"":"off"}" data-act="whOpen" data-id="${esc(w.id)}" title="Открыть склад">${esc(w.name)} <b>${q}</b></button>`}).join("")}</div>`:""}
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
    ${cost?App.fld("pCost","Закупка, ₽",App.inp("pCost",p.costKnown===false?"":p.cost??"","money","",price?"":"disabled")):""}
    ${App.fld("pPrice","Цена продажи, ₽",App.inp("pPrice",p.price??"","money","",price?"":"disabled"))}
    <span class="hint" id="pMk" hidden></span>
    <details class="more full price-reference"><summary>Маржа и сравнение цен</summary><div id="pPriceIntel"></div></details>
    <h3 class="full product-section">Склад и учёт</h3>
    ${App.fld("pSku","Артикул",App.inp("pSku",p.sku,"text","Артикул поставщика",edit?"":"disabled"),"full")}
    <div class="row-f nowrap scan-entry full">${App.fld("pBar","Штрихкод",App.inp("pBar",p.barcode,"text","Код товара",edit?"":"disabled"))}${edit?'<button type="button" class="btn sm" data-act="genBarcode" data-id="pBar" title="Сгенерировать внутренний EAN-13">Создать</button>':""}</div>
    <div class="fld full"><label class="serial-check"><input type="checkbox" id="pTrack" ${edit?"":"disabled"} ${p.trackSerial?"checked":""}><span><strong>Поштучный учёт</strong><small>У каждого устройства свой IMEI или серийный номер</small></span></label></div>
    <div id="pSerialWrap" class="fld full" ${p.trackSerial?"hidden":""}><label for="pSerial">${(App.isPhone(p)?"IMEI":"Серийный номер")+" (если товар один)"}</label>${App.inp("pSerial",p.serial,"text","",edit?"":"disabled")}</div>
    ${attrs.length?`<div class="fld full"><label>Параметры</label><div class="chips">${attrs.map(([k,v])=>`<span class="pill">${esc(k)}: ${esc(v)}</span>`).join("")}</div></div>`:""}
    ${opening?`<div id="pInitStockWrap" class="form full" style="margin:0" ${p.trackSerial?"hidden":""}>${App.fld("pQty","Остаток на старте, шт.",App.inp("pQty","","number","0"))}${App.fld("pWh","Склад",App.sel("pWh",openingWarehouses(),App.ui.view==="stock"&&App.ui.stockWh||App.cashWh()))}</div><p id="pTrackHint" class="muted full" style="margin:0" ${p.trackSerial?"":"hidden"}>Экземпляры с IMEI / серийным номером добавляются с проверкой кодов в разделе «Приёмка».</p>`:""}
    <div class="fld full"><label>Где продаём</label><div class="chips">${App.singleShop()?"":App.chk("pSite","Сайт",p.onSite)}${App.chk("pOnAvito","Авито",p.onAvito)}</div></div>
  </div>
  <details class="more pmore" ${p.diagnostics||p.kit||p.note||num(p.oldPrice)||(p.batteryHealth!=null&&p.batteryHealth!=="")||num(p.avitoPrice)?"open":""}><summary>Гарантия, состояние и дополнительные цены</summary><div class="form">
    ${App.fld("pOld","Старая цена, ₽ (для ценника со скидкой)",App.inp("pOld",p.oldPrice||"","money","пусто — без скидки",price?"":"disabled"))}
    ${App.fld("pMin","Минимальный остаток (всего)",App.inp("pMin",p.minQty||0,"number","",edit?"":"disabled"))}
    ${App.fld("pWarr","Гарантия, мес. (0 = по умолчанию)",App.inp("pWarr",p.warrantyMonths??"","number","",edit?"":"disabled"))}
    ${App.fld("pBatt","Ёмкость АКБ, %",App.inp("pBatt",p.batteryHealth==null?"":p.batteryHealth,"number","для б/у устройств",edit?"":"disabled"))}
    ${App.fld("pAvito","Цена на Авито, ₽",App.inp("pAvito",p.avitoPrice,"money","как розничная",price?"":"disabled"))}
    ${App.fld("pDiag","Результат диагностики",App.inp("pDiag",p.diagnostics,"text","Всё исправно, замен не было",edit?"":"disabled"),"full")}
    ${App.fld("pKit","Комплектация",App.inp("pKit",p.kit,"text","Коробка, кабель",edit?"":"disabled"),"full")}
    ${App.fld("pNote","Описание / заметка",App.area("pNote",p.note||""),"full")}
  </div></details>
  ${id&&p.trackSerial?`<section><div class="card-h"><h3 class="sub-h">Экземпляры (${App.unitsOf(id).length} в наличии)</h3><label class="chk"><input type="checkbox" data-act="unitAll" ${App.ui.unitAll?"checked":""}> показать проданные и списанные</label></div>
    <div class="tbl-wrap"><table><thead><tr><th>${App.isPhone(p)?"IMEI":"Серийный номер"}</th><th>Состояние</th><th class="n">АКБ</th><th class="n">Цена</th>${cost?'<th class="n">Закупка</th>':""}<th>Где</th></tr></thead><tbody>
    ${units.map(u=>`<tr class="rowlink" data-act="openUnit" data-id="${esc(u.id)}"><td><b>${esc(App.unitCode(u))}</b>${u.imei2?'<span class="sub">IMEI 2 '+esc(u.imei2)+"</span>":""}${u.imei&&u.serialNo?'<span class="sub">SN '+esc(u.serialNo)+"</span>":""}</td><td>${esc(u.condition||"")}<div class="chips usum">${App.usedChips(u.attrs)}</div></td>
      <td class="n">${u.batteryHealth!=null&&u.batteryHealth!==""?u.batteryHealth+"%":"—"}</td><td class="n">${money(App.unitPrice(u,p))}</td>${cost?`<td class="n">${money(u.cost)}</td>`:""}<td>${App.unitSt(u)}</td></tr>`).join("")||`<tr><td colspan="6" class="empty">Нет экземпляров. Оформите приход и отсканируйте IMEI</td></tr>`}
    </tbody></table></div></section>`:""}
  ${id?`<section><h3 class="sub-h">Движение</h3><div class="tbl-wrap"><table><tbody>${moves.map(m=>`<tr><td>${App.dtt(m.at)}</td><td><span class="pill ${m.type==="writeoff"?"bad":String(m.type).startsWith("transfer_")?"info":num(m.qty)>0?"ok":"mute"}">${esc(App.MOVE[m.type]||m.type)}</span></td><td>${esc(App.whName(m.whId))}</td><td class="n"><span class="pill ${num(m.qty)>0?"ok":"mute"}">${num(m.qty)>0?"+":""}${num(m.qty)}</span></td><td class="tech">${esc(m.ref)}${m.note?'<span class="sub">'+esc(m.note)+"</span>":""}</td></tr>`).join("")||'<tr><td class="empty">Движений нет</td></tr>'}</tbody></table></div></section>`:""}
  ${id&&App.prodHist?App.prodHist(p):""}
  <div class="product-secondary">
    ${id&&App.prodDelBtn?App.prodDelBtn(p,moves):id&&App.can("del")?`<button class="btn danger" data-act="delProduct" data-id="${esc(id)}">${moves.length?(p.archived?"Вернуть из архива":"В архив"):"Удалить"}</button>`:""}
    ${id?`<button class="btn" data-act="tagOne" data-id="${esc(id)}">Ценник</button><button class="btn" data-act="thermalTag" data-id="${esc(id)}">Термоэтикетка</button>`:""}
    ${id&&App.can("stock")?`<button class="btn" data-act="quickDoc" data-warehouse="${esc(warehouse)}" data-id="in|${esc(id)}">Приход</button><button class="btn" data-act="quickDoc" data-warehouse="${esc(warehouse)}" data-id="transfer|${esc(id)}">Переместить</button><button class="btn" data-act="quickDoc" data-warehouse="${esc(warehouse)}" data-id="writeoff|${esc(id)}">Списать</button>`:""}
  </div>
  <div class="acts product-save">
    <span id="productSaveStatus" role="status" hidden></span>
    <button class="btn pri" data-act="saveProduct" data-id="${esc(id||"")}">${id?"Сохранить изменения":"Создать товар"}</button>
  </div>`,{wide:true,opener});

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
  if(!App.can("stock"))return App.toast("Нет права изменять товары");
  const V=App.val;if(!V("pName"))return App.toast("Укажите название");
  const old=id?App.byId("products",id):null;
  const n=v=>v===""?null:num(v);
  const data={name:V("pName").replace(/\s*\n\s*/g," "),category_id:V("pCat")||null,condition:V("pCond"),brand:V("pBrand")||null,sku:V("pSku")||null,barcode:V("pBar")||null,serial:V("pSerial")||null,
    track_serial:App.checked("pTrack"),price:num(V("pPrice")),min_qty:num(V("pMin")),warranty_months:num(V("pWarr")),battery_health:n(V("pBatt")),diagnostics:V("pDiag")||null,kit:V("pKit")||null,model:V("pModel")||null,memory:V("pMem")||null,color:V("pColor")||null,
    avito_price:n(V("pAvito")),old_price:n(V("pOld")),on_site:App.checked("pSite"),on_avito:App.checked("pOnAvito"),description:V("pNote")||null};
  if(App.singleShop()&&id)delete data.on_site;
  if(data.battery_health!=null&&(data.battery_health<0||data.battery_health>100))return App.toast("Ёмкость АКБ — от 0 до 100%");
  if(App.can("price")&&App.can("cost")&&$("#pCost")&&(V("pCost")||!old||old.costKnown!==false))data.cost=num(V("pCost"));
  if(old&&old.trackSerial&&!data.track_serial&&S.units.some(u=>u.productId===id))return App.toast("У товара есть экземпляры с IMEI — учёт по серийным номерам отключить нельзя");
  if(old&&!old.trackSerial&&data.track_serial&&App.qtyTotal(old)>0)return App.toast("Сначала спишите или продайте остаток без IMEI, потом включите учёт по серийным номерам");
  if(!document.getElementById("pSerial")||data.track_serial)delete data.serial;
  if(!App.can("price")){delete data.price;delete data.avito_price;delete data.old_price}
  if(data.old_price!=null&&data.old_price<=num(data.price))data.old_price=null;
  if(btn.disabled)return;
  const q=!id&&!data.track_serial?num(V("pQty")):0,wh=V("pWh");
  if(q>0&&(!App.can("receive")||App.denied("docPost")||!openingWarehouses().some(([key])=>key===wh)))
    return App.toast("Выберите доступный склад для начального остатка");
  const status=$("#productSaveStatus"),modal=btn.closest("#modal");
  const attempt=btn.productAttempt??={key:App.uuid(),productId:id,posted:false};
  const signature=JSON.stringify([data,q,wh]);
  if(attempt.signature&&attempt.signature!==signature){
    status.hidden=false;status.textContent="Карточка уже создана. Верните исходные поля для проверки прихода или откройте товар в списке.";
    return;
  }
  status.hidden=true;
  const write=async()=>{
    if(id)await App.api.update("products",id,data);
    else{
      const retry=!!attempt.productId;
      if(attempt.unconfirmed){
        const {data:known,error}=await App.sb.from("products").select("id").eq("id",attempt.newId).maybeSingle();
        if(error)throw error;
        if(known?.id===attempt.newId)attempt.productId=known.id;
        attempt.unconfirmed=false;
      }
      if(!attempt.productId){
        attempt.newId??=App.uuid();
        try{
          const created=await App.api.insert("products",{...data,id:attempt.newId});
          attempt.productId=created.id;
        }catch(e){
          attempt.unconfirmed=!!e.transport;
          attempt.signature=attempt.unconfirmed?signature:null;
          throw e;
        }
      }
      attempt.signature=signature;
      if(q>0&&!attempt.posted){
        if(retry){
          const result=await App.sb.from("stock_docs").select("id,status").eq("id",attempt.key).eq("type","in").maybeSingle();
          if(result.error)throw result.error;
          if(result.data&&result.data.status!=="posted")throw Error("Проверьте статус документа на складе");
          attempt.posted=result.data?.id===attempt.key;
        }
        if(!attempt.posted){
          await App.api.doc({type:"in",wh_to:wh,note:"Начальный остаток",request_id:attempt.key},
            [{product_id:attempt.productId,qty:q,cost:num(data.cost),new_units:[],unit_ids:[],found_codes:[]}],true);
          attempt.posted=true;
        }
      }
      await App.api.audit("Новый товар",data.name,"");
    }
  };
  try{
    await App.saveModal(btn,write,q>0?["products","docs","movements"]:["products"],
      id?"Изменения сохранены":q>0?"Товар добавлен и оприходован ("+q+" шт.)":"Товар добавлен",
      ()=>{App.ui._priceIntelUpdate=null});
  }catch(e){
    const pending=!id&&(attempt.productId||attempt.unconfirmed);
    if(pending)modal.querySelectorAll(".product-fields,.pmore").forEach(el=>el.inert=true);
    let msg=e.message||"Не удалось сохранить товар";
    if(attempt.unconfirmed){
      msg="Нет ответа о создании товара. Проверьте запись перед повтором.";
      btn.textContent="Проверить создание";
    }else if(pending){
      const missing=q&&!attempt.posted;
      msg=missing?"Товар создан. Приход не подтверждён. "+msg:"Товар сохранён. Не удалось завершить обновление.";
      btn.textContent=missing?"Проверить приход":"Повторить обновление";
    }
    status.hidden=false;status.textContent=msg;
    App.toast(msg);
  }
};
ACT.delProduct=async(id,el)=>{
  const p=App.byId("products",id),hasMoves=S.movements.some(m=>m.productId===id)||App.qtyTotal(p)>0;
  try{
    if(!hasMoves){if(!App.confirm2(el,"Удалить навсегда? Нажмите ещё раз"))return;
      try{await App.api.remove("products",id)}catch(e){if(e.code!=="23503")throw e;await App.api.update("products",id,{is_archived:true});App.closeModal();return App.toast("У товара есть история, он отправлен в архив")}
      App.closeModal();return App.toast("Товар удалён")}
    if(!p.archived&&App.qtyTotal(p)>0)return App.toast("В архив можно отправить только товар с нулевым остатком. Сначала спишите или переместите");
    await App.api.update("products",id,{is_archived:!p.archived});App.closeModal();App.toast(p.archived?"Товар возвращён":"Товар в архиве");
  }catch(e){App.toast(e.message)}
};
ACT.delProductForce=async(id,el)=>{
  if(App.me.role!=="owner")return;
  if(!App.confirm2(el,"Удалить БЕЗВОЗВРАТНО вместе с историей? Нажмите ещё раз"))return;
  try{
    await App.api.rpc("delete_product_force",{p_id:id},["products","movements"]);
    App.closeModal();App.toast("Товар принудительно удалён");
  }catch(e){App.toast(e.message)}
};

/* ======================= СКЛАД И СКЛАДСКИЕ ДОКУМЕНТЫ (#docs) ======================= */
TITLES.docs="Склад";
App.ui.docType="";App.ui.docQ="";App.ui.docStatus="";
// The identifiers remain stable for documents, serial numbers and offline receipts.
function shopHeader(point,cw,warehouses,active,archived){
  const zones=[[point.cashWh,"Товары"],[point.serviceWh,"Запчасти"],
    [warehouses.find(w=>App.reserveWh(w.id))?.id,"Резерв сайта"]]
    .filter(([id])=>id&&warehouses.some(w=>w.id===id));
  const wh=esc(cw.id), writable=active&&!App.reserveWh(cw.id);
  const sums={sale:0,parts:0,web:0,preorders:0,repairs:0,offline:0,unmatched:0,physical:0};
  const webId=zones.find(([id])=>App.reserveWh(id))?.[0];
  const held=[];
  for(const p of S.products){
    const retail=App.stockBalance(p),parts=App.qtyIn(p,point.serviceWh);
    const available=App.partFree(p,point.serviceWh);
    const web=webId?App.qtyIn(p,webId):0;
    sums.sale+=retail.free;sums.parts+=available;sums.web+=web;
    sums.preorders+=retail.reserved-web;sums.repairs+=parts-available;
    sums.offline+=retail.offline;sums.unmatched+=retail.unmatched;sums.physical+=retail.total+parts;
    if(retail.reserved||parts>available)held.push([p.name,web,retail.reserved-web,parts-available]);
  }
  const metrics=[["В наличии",sums.physical],["В резерве",sums.web+sums.preorders+sums.repairs],["Доступно",sums.sale+sums.parts]];
  return `<section class="card shop-overview" data-nodirty>
    <div class="row-f wrap"><h2>${esc(point.name)}</h2>
      ${writable?`<button class="btn pri" data-act="whDoc" data-id="in|${wh}">Принять ${cw.id===point.serviceWh?"запчасти":"товар"}</button>
      <button class="btn" data-act="whDoc" data-id="transfer|${wh}">Переместить</button>`:""}
      ${active&&!writable?"":`<button class="btn" data-act="whMore" data-id="${wh}">Ещё</button>`}
    </div>
    <div class="shop-totals">${metrics.map(([label,qty])=>`<div>${label}<strong>${qty} шт.</strong></div>`).join("")}</div>
    <details class="shop-breakdown"><summary>К продаже · ${sums.sale}   Для ремонта · ${sums.parts}</summary>
      <b>Резервы по товарам</b>
      ${held.map(([name,web,pre,repair])=>`<div>${esc(name)}<br><small>${[web&&"Сайт · "+web,pre&&"Предзаказы · "+pre,repair&&"Ремонт · "+repair].filter(Boolean).join(" / ")}</small></div>`).join("")||"Нет резервов"}
    </details>
    ${sums.offline?`<small>Ожидают синхронизации: ${sums.offline} шт.</small>`:""}
    ${sums.unmatched?`<small>Проверить серийные номера: ${sums.unmatched} шт.</small>`:""}
    <div class="row-f wrap" role="group" aria-label="Зона склада">${zones.map(([id,label])=>
      `<button class="chip ${cw.id===id?"on":""}" aria-pressed="${cw.id===id}" data-act="shopZone" data-id="${esc(id)}">${label}</button>`).join("")}
    ${archived.length?`<button class="chip" data-act="docArchiveToggle">Архив · ${archived.length}</button>`:""}</div>
    ${App.ui.docArchive?App.sel("docWh",warehouses.map(w=>[w.id,w.name]),cw.id,'aria-label="История склада"'):""}
  </section>`;
}
ACT.shopZone=id=>App.selectWarehouse(id);
VIEWS.docs={
  ownSearch:true,
  after(){
    $("#docWh")?.addEventListener("change",e=>App.selectWarehouse(e.target.value));
    whSearchBind($("#view"));
  },
  render(){
    const u=App.ui,q=u.docQ.toLowerCase(),showCost=App.can("cost");
    const docSort=u.docSortCol||"date",docDir=u.docSortDir||"desc",dirMul=docDir==="asc"?1:-1;
    const delta=(d,l)=>d.type!=="inventory"?num(l.qty):l.counted===""||l.counted==null?0:l.counted-l.expected;
    const docQty=d=>d.lines.reduce((a,l)=>a+delta(d,l),0);
    const docSum=d=>d.lines.reduce((a,l)=>a+App.kopeks(l.cost)*delta(d,l),0)/100;
    const thSort=(id,label,cls="")=>`<th${cls?` class="${cls}"`:""}><button type="button" class="th-sort" data-act="docSort" data-id="${id}">${label}${docSort===id?(docDir==="asc"?" ↑":" ↓"):""}</button></th>`;
    const allWarehouses=App.whs(true);
    const archived=allWarehouses.filter(w=>w.active===false);
    const warehouses=u.docArchive?allWarehouses:allWarehouses.filter(w=>w.active!==false);
    const cashId=App.cashWh();
    const cw=warehouses.find(w=>w.id===u.docWh)||warehouses.find(w=>w.id===cashId)||warehouses[0];
    u.docWh=cw?.id||"";
    const wh=esc(u.docWh), active=cw&&cw.active!==false&&App.can("stock");
    const tab=u.docsTab;
    const header=App.singleShop()&&cw?shopHeader(App.point(),cw,warehouses,active,archived):`<section class="card whbox" data-nodirty>
      <div class="wh-select">
        ${cw?App.sel("docWh",warehouses.map(w=>[w.id,w.name+(w.active===false?" · отключён":"")]),cw.id,'aria-label="Склад"'):"<b>Нет складов</b>"}
        ${cw&&App.can("settings")?`<button class="btn sm ghost" data-act="whForm" data-id="${wh}" aria-label="Изменить склад" title="Изменить склад">${App.ico("pencil","sm")}</button>`:""}
        ${App.can("settings")?' <button class="btn" data-act="whForm">+ Склад</button>':""}
      </div>
      ${archived.length?`<div class="wh-label"><button type="button" class="btn sm ghost" data-act="docArchiveToggle" aria-pressed="${!!u.docArchive}">${u.docArchive?"Скрыть архив":"Показать архив · "+archived.length}</button></div>`:""}
      ${cw?`<div class="wh-label"><span>${esc(whLabel(cw))}</span>
        ${active&&App.saleWh(cw.id)?`<button class="btn sm ghost sh-launch" data-act="shipments" data-id="${wh}">${App.ico('swap','sm')} Между магазинами</button>`:''}</div>
      <div class="wh-buttons">
        ${active?`<button class="btn pri" data-act="whDoc" data-id="in|${wh}">Принять товар</button>
          <button class="btn" data-act="whDoc" data-id="transfer|${wh}">Переместить</button>`:""}
        <button class="btn" data-act="whMore" data-id="${wh}">Ещё</button>

      </div>`:""}
    </section>`;
    if(!cw)return header;
    const tabs=`<div class="seg wh-tabs" role="group" aria-label="Склад">
      ${[["balance","Остатки"],["docs","Документы"],["moves","Движения"]].map(([key,label])=>
        `<button class="${tab===key?"on":""}" aria-pressed="${tab===key}" data-act="docsTab" data-id="${key}">${label}</button>`).join("")}
    </div>`;
    if(tab==="balance")return header+tabs+`<section class="card wh-balance">${whBody(cw.id,{noActs:true})}</section>`;
    if(tab==="moves")return header+tabs+warehouseMovements(cw.id);
    const docs=S.docs.filter(d=>App.docWarehouse(d)===cw.id||d.type==="transfer"&&d.whTo===cw.id);
    const list=docs.filter(d=>(!u.docType||d.type===u.docType)&&(!u.docStatus||d.status===u.docStatus)&&(!q||[d.num,d.invoice,d.note,(App.byId("suppliers",d.supplierId)||{}).name,(d.lines||[]).map(l=>l.name).join(" ")].join(" ").toLowerCase().includes(q))).sort((a,b)=>{if(docSort==="num")return dirMul*String(a.num||"").localeCompare(String(b.num||""),"ru",{numeric:true});if(docSort==="qty")return dirMul*(docQty(a)-docQty(b));if(docSort==="sum")return dirMul*(docSum(a)-docSum(b));if(docSort==="status")return dirMul*String(a.status||"").localeCompare(String(b.status||""),"ru");return dirMul*((a.createdAt>b.createdAt)-(a.createdAt<b.createdAt))});
    const docsBlock=`<div class="card stock-tools-card">
      <div class="stock-tools">
        <div class="row-f wrap">
          <input id="docQ" type="search" placeholder="№ документа, накладная, товар или поставщик" value="${esc(u.docQ)}" data-filter="docQ" aria-label="Поиск документа" style="flex:1 1 260px">
          ${App.sel("docStatus",[["","Любой статус"],["draft","Черновики"],["posted","Проведённые"],["cancelled","Отменённые"]],u.docStatus,'data-filter-sel="docStatus" aria-label="Статус"')}
          ${(u.docType||u.docStatus||u.docQ)?'<button type="button" class="btn sm ghost" data-act="docFilterReset">Сбросить ×</button>':""}
          ${u.docStatus==="draft"&&list.length&&App.can("stock")?`<button type="button" class="btn sm warn" data-act="deleteDraftDocs" data-documents="${esc(JSON.stringify(list.map(d=>d.id)))}">Удалить показанные черновики (${list.length})</button>`:""}
        </div>
        <div class="stock-qchips">
          <button class="chip ${!u.docType?"on":""}" data-act="docType" data-id="">Все <b>${docs.length}</b></button>
          ${Object.entries(App.DOCT).filter(([k])=>u.docType===k||docs.some(x=>x.type===k)).map(([k,d])=>`<button class="chip ${u.docType===k?"on":""}" data-act="docType" data-id="${k}">${d.label} <b>${docs.filter(x=>x.type===k).length}</b></button>`).join("")}
        </div>
      </div>
    </div>
    <section class="card stock-table-card"><div class="tbl-wrap"><table><thead><tr>${thSort("num","Документ")}${thSort("date","Дата")}<th>Склад</th><th>Поставщик / основание</th><th class="n">Строк</th>${thSort("qty","Кол-во","n")}${showCost?thSort("sum","Сумма","n"):""}${thSort("status","Статус")}<th class="n row-ops">Действия</th></tr></thead><tbody>
      ${list.map(d=>{const DT=App.DOCT[d.type];const qty=docQty(d),sum=docSum(d),pending=d.type==="inventory"&&d.lines.some(l=>l.counted===""||l.counted==null);
        return `<tr class="rowlink" data-act="openDoc" data-id="${esc(d.id)}"><td><span class="pill ${DT.cls}">${DT.one}</span> <b>${esc(d.num)}</b></td><td>${App.dtt(d.createdAt)}<span class="sub">${esc(App.nameOf(d.by))}</span></td>
        <td>${d.type==="transfer"?esc(App.whName(d.whFrom))+" → "+esc(App.whName(d.whTo)):esc(App.whName(App.docWarehouse(d)))}</td><td>${esc((App.byId("suppliers",d.supplierId)||{}).name||d.reason||d.note||"—")}</td>
        <td class="n num">${(d.lines||[]).length}</td><td class="n num">${pending?"—":d.type==="inventory"?(qty>0?"+":"")+qty:qty}</td>${showCost?`<td class="n num">${pending||d.type==="inventory"&&d.lines.some(l=>l.costKnown===false)?"—":money(sum)}</td>`:""}<td>${statusDoc(d)}${pending?'<span class="sub">Идёт пересчёт</span>':d.type==="inventory"&&d.status==="draft"&&d.lines.some(l=>delta(d,l))?'<span class="sub">На проверку</span>':""}</td>
        <td class="n row-ops">${App.rowActions(d.num,[
          ["openDoc",d.id,"eye","Открыть документ","Открыть"],
          ["printStockDoc",d.id,"printer","Печать документа","Печать"],
          d.photos?.length&&["rcvPhDoc",d.id,"photo",`Фото документа (${d.photos.length})`,"Фото"]
        ])}</td></tr>`}).join("")||'<tr><td colspan="9" class="empty">Документов по выбранному фильтру нет. Создайте приход, перемещение или инвентаризацию.</td></tr>'}
    </tbody></table></div></section>`;

    return header+tabs+docsBlock;
  }
};
function warehouseMovements(id){
  const moves=App.sortDesc(S.movements.filter(m=>m.whId===id),"at").slice(0,50);
  if(!moves.length)return '<div class="card empty">В последних загруженных операциях нет движений по этому складу</div>';
  return `<section class="card stock-table-card"><div class="card-h" style="padding:10px 10px 4px"><h2>Недавние движения товаров</h2></div><div class="tbl-wrap"><table><thead><tr><th>Когда</th><th>Товар</th><th>Операция</th><th>Склад</th><th class="n">Кол-во</th><th>Документ / основание</th><th>Сотрудник</th></tr></thead><tbody>
      ${moves.map(m=>`<tr><td>${App.dtt(m.at)}</td><td><b>${esc(m.productName)}</b></td><td><span class="pill ${m.type==="writeoff"?"bad":String(m.type).startsWith("transfer_")?"info":num(m.qty)>0?"ok":"mute"}">${esc(App.MOVE[m.type]||m.type)}</span></td><td>${esc(App.whName(m.whId))}</td><td class="n num"><span class="pill ${num(m.qty)>0?"ok":"mute"}">${num(m.qty)>0?"+":""}${num(m.qty)}</span></td><td class="tech">${esc(m.ref)}${m.note?'<span class="sub">'+esc(m.note)+"</span>":""}</td><td>${esc(App.nameOf(m.by))}</td></tr>`).join("")||'<tr><td colspan="7" class="empty">Движений пока нет</td></tr>'}
    </tbody></table></div></section>`;

}
ACT.whMore=id=>{
  const w=App.byId("warehouses",id);if(!w)return;
  App.openModal(App.head(esc(w.name))+`<div class="wh-more">
    ${w.active!==false&&App.navAllowed("receive")?`<button class="btn" data-act="whNewItem" data-id="${esc(id)}">${App.isServiceWarehouse(id)?"Новая запчасть":"Новый товар"}</button>`:""}
    ${w.active!==false&&App.can("stock")?["inventory","writeoff","supret"].map(type=>
      `<button class="btn" data-act="whDoc" data-id="${type}|${esc(id)}">${App.DOCT[type].one}</button>`).join(""):""}
    ${warehouseLink(id)}
    <button class="btn" data-act="printWh" data-id="${esc(id)}">Печать остатков</button>
    <button class="btn" data-act="printBlankForm" data-id="transfer">Бланк перемещения</button>
    ${App.can("settings")?'<button class="btn" data-act="openDocTpl" data-id="transfer">Шаблоны накладных</button>':""}
  </div>`);
};
const statusDoc=d=>d.status==="posted"?'<span class="pill ok">проведён</span>':d.status==="cancelled"?'<span class="pill bad">отменён</span>':'<span class="pill mute">черновик</span>';
ACT.docType=k=>{App.ui.docType=k;App.render()};
ACT.docFilterReset=()=>{App.ui.docType="";App.ui.docStatus="";App.ui.docQ="";App.render()};
ACT.docSort=col=>{const cur=App.ui.docSortCol||"date",curDir=App.ui.docSortDir||"desc";if(cur===col)App.ui.docSortDir=curDir==="asc"?"desc":"asc";else{App.ui.docSortCol=col;App.ui.docSortDir=col==="date"?"desc":"asc";}App.render()};

/* ---------- редактор документа ---------- */
let D=null;
App.docSet=fn=>{if(D){fn(D);docEditor()}};
function destinations(source,lines){
  return App.whs().filter(w=>(!App.singleShop()||!App.reserveWh(w.id))&&w.id!==source&&(!App.isServiceWarehouse(w.id)||
    lines.every(line=>App.eligibleServicePart(App.byId("products",line.productId)))));
}
ACT.newDoc=(type,prefill)=>{
  if(App.denied(type==="in"?"receive":type))return App.toast("Нет права на эту складскую операцию");
  if(!App.can("stock"))return App.toast("Нет права работать со складом");
  const {source,destination,...line}=prefill||{};
  const whs=App.whs(),fallback=App.cashWh()||App.retailWhs()[0]?.id||whs[0]?.id;
  if(!whs.length)return App.toast("Сначала создайте склад");
  const lines=line.productId?[line]:[];
  const whFrom=["in","inventory"].includes(type)?null:source||(destination?App.posWarehouse():fallback);
  let whTo=["in","inventory"].includes(type)?destination||fallback:null;
  if(type==="transfer"){
    const options=destinations(whFrom,lines);
    whTo=destination||options.find(w=>w.id===fallback)?.id||options.find(w=>!App.isServiceWarehouse(w.id))?.id||options[0]?.id;
    if(!options.some(w=>w.id===whTo))return App.toast("Нет подходящего склада назначения. Создайте или включите другой склад");
  }
  if([whFrom,whTo].some(id=>id!==null&&!whs.some(w=>w.id===id)))return App.toast("Выберите действующий склад");
  App.closeModal();
  D={id:null,type,num:"(новый)",status:"draft",whFrom,whTo,
    supplierId:"",reason:type==="writeoff"?App.WRITEOFF_REASONS[0]:"",note:"",lines,catId:""};
  docEditor();
};
ACT.quickDoc=(arg,btn)=>{
  const [type,pid]=arg.split("|"),p=App.byId("products",pid);
  if(!p)return;
  const selected=btn?.dataset?.warehouse||(App.ui.view==="stock"&&App.ws!=="service"&&App.ui.stockWh);
  const id=selected||(type==="in"?App.cashWh():App.retailWhs().find(w=>App.freeQty(p,w.id)>0)?.id);
  if(!id||type!=="in"&&App.freeQty(p,id)<=0)return App.toast("Нет свободного остатка на выбранном складе");
  ACT.whDoc([type,id,pid].join("|"));
};
ACT.openDoc=id=>{const d=App.byId("docs",id);if(!d)return;D=App.clean(d);docEditor()};
function docWh(){return App.docWarehouse(D)}
function serviceDocument(){
  return App.isServiceWarehouse(docWh())||(D.type==="transfer"&&App.isServiceWarehouse(D.whTo));
}
function serviceCandidate(p){
  if(!App.eligibleServicePart(p))return false;
  return D.type==="in"||App.qtyIn(p,D.whFrom)>0;
}
function docEditor(editedField){
  if(D.type==="inventory")return App.inventoryEditor(D,statusDoc(D));
  const T=App.DOCT[D.type],ro=D.status!=="draft",cost=App.can("cost");
  const whSel=(id,label,v)=>{
    const list=id==="dTo"&&D.type==="transfer"?destinations(D.whFrom,D.lines):App.whs().filter(w=>!App.singleShop()||!App.reserveWh(w.id));
    const options=list.map(w=>[w.id,w.name+(App.isServiceWarehouse(w.id)&&!/сервис/i.test(w.name)?" · сервис":"")]);
    if(!list.some(w=>w.id===v))options.unshift([v||"",v?App.whName(v)+" · недоступен":"Выберите склад"]);
    return App.fld(id,label,App.sel(id,options,v,(ro?"disabled ":"")+'data-d="'+(id==="dFrom"?"whFrom":"whTo")+'"'));
  };
  let headF="";
  if(D.type==="in")headF=whSel("dTo","На склад",D.whTo)+App.fld("dSup","Поставщик",App.sel("dSup",[["","—"],...S.suppliers.map(s=>[s.id,s.name])],D.supplierId,(ro?"disabled ":"")+'data-d="supplierId"'))+App.fld("dInvNo","Накладная поставщика",App.inp("dInvNo",D.invoice||"","text","№ и дата",(ro?"disabled ":"")+'data-d="invoice"'));
  if(D.type==="transfer")headF=whSel("dFrom","Откуда",D.whFrom)+whSel("dTo","Куда",D.whTo);
  if(D.type==="writeoff")headF=whSel("dFrom","Со склада",D.whFrom)+App.fld("dReason","Причина",App.sel("dReason",App.WRITEOFF_REASONS,D.reason,(ro?"disabled ":"")+'data-d="reason"'));
  if(D.type==="supret")headF=whSel("dFrom","Со склада",D.whFrom)+App.fld("dSup","Поставщик",App.sel("dSup",[["","—"],...S.suppliers.map(s=>[s.id,s.name])],D.supplierId,(ro?"disabled ":"")+'data-d="supplierId"'));
  const wh=docWh();
  let sumQ=0,sumC=0;
  const rows=D.lines.map((l,k)=>{const p=App.byId("products",l.productId);const have=p?App.qtyIn(p,wh):0;
    if(p&&p.trackSerial){const R=serialRow(l,k,p,{ro,cost});sumQ+=R.q;sumC+=R.c;return R.html}
    const lineSum=docLineCents(l,l.qty);
    sumQ+=num(l.qty);sumC+=lineSum;
    const short=!ro&&D.type!=="in"&&num(l.qty)>have;
    return `<tr><td data-doc-calc>${esc(l.name)}${short?`<span class="sub bad">на складе только ${have}</span>`:""}</td>${D.type!=="in"?`<td class="n">${have}</td>`:""}
      <td class="n">${ro?num(l.qty):`<div class="cl-q" style="justify-content:flex-end"><button type="button" class="btn sm" data-act="docLineStep" data-id="${k}|-1" aria-label="Меньше">−</button><input type="number" min="1" id="lq${k}" data-line="${k}" data-lf="qty" value="${num(l.qty)}" aria-label="Количество" style="width:58px;text-align:center"><button type="button" class="btn sm" data-act="docLineStep" data-id="${k}|1" aria-label="Больше">+</button></div>`}</td>
      ${cost?`<td class="n">${D.type==="in"?docCostField(l,k,ro):money(l.cost)}</td><td class="n" data-doc-calc>${docAmount(lineSum)}</td>`:""}
      <td class="n">${ro?"":`<button class="btn sm ghost danger" data-act="docDelLine" data-id="${k}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</td></tr>`});
  const totals=`<span>Всего, шт.</span><span>${sumQ}</span>${cost?`<span>Сумма</span><span>${docAmount(sumC)}</span>`:""}`;
  if(editedField){
    const row=editedField.closest("tr"),fragment=document.createElement("tbody");
    fragment.innerHTML=rows[+editedField.dataset.line];
    const next=fragment.firstElementChild,cells=next.querySelectorAll("[data-doc-calc]");
    row.className=next.className;
    row.querySelectorAll("[data-doc-calc]").forEach((cell,i)=>{cell.innerHTML=cells[i].innerHTML});
    $("#docTotals").innerHTML=totals;
    return;
  }
  const thead=`<th>Товар</th>${D.type!=="in"?'<th class="n">Есть</th>':""}<th class="n">Кол-во</th>${cost?`<th class="n">${D.type==="in"?"Закупка":"Себест."}</th><th class="n">Сумма</th>`:""}<th></th>`;
  const html=App.head(T.one+" "+esc(D.num),statusDoc(D))+`
    <div class="form">${headF}${App.fld("dNote","Комментарий",App.inp("dNote",D.note||"","text","",(ro?"disabled ":"")+'data-d="note"'),D.type==="in"?"":"full")}</div>
    ${!ro?`<div class="row-f">${D.type==="transfer"&&!serviceDocument()?`<button type="button" class="btn" data-act="trFill">Заполнить остатками склада</button>`:""}<div class="fld grow"><label for="dQ">${serviceDocument()?"Добавить запчасть по названию или коду":"Добавить товар (кликните для списка, введите название, ШК или IMEI)"}</label><input id="dQ" type="search" autocomplete="off" data-live="1" placeholder="${serviceDocument()?"Запчасть, код":"Товар, ШК, IMEI"}"><div class="pick" id="dPick" hidden></div></div></div>`:""}
    <div class="tbl-wrap"><table class="cart"><thead><tr>${thead}</tr></thead><tbody>${rows.join("")||`<tr><td colspan="6" class="empty">Добавьте строки</td></tr>`}</tbody></table></div>
    <div class="sumlines" id="docTotals">${totals}</div>
    ${D.postedAt?`<p class="muted">Проведён ${App.dtt(D.postedAt)}${D.cancelledAt?" · отменён "+App.dtt(D.cancelledAt):""}</p>`:""}
    <div class="acts">
      ${D.id?`<button class="btn" data-act="printStockDoc" data-id="${esc(D.id)}">Печать</button>`:""}${App.can("settings")?`<button class="btn ghost" data-act="openDocTpl" data-id="transfer">⚙ Шаблон</button>`:""}
      ${D.id&&D.status==="draft"?`<button class="btn danger" data-act="docDelete">Удалить черновик</button>`:""}
      ${D.status==="posted"&&App.can("docCancel")?`<button class="btn danger" data-act="docCancel">Отменить проведение</button>`:""}
      ${!ro&&D.type==='transfer'&&!D.id&&!serviceDocument()?'<button class="btn" data-act="shipFromDoc">Через доставку</button>':''}
      ${!ro?`<button class="btn" data-act="stockDocSave">Сохранить черновик</button>${App.can("docPost")&&!App.denied(D.type==="in"?"receive":D.type)?`<button class="btn pri" data-act="docPost">${D.type==='transfer'&&!serviceDocument()?'Переместить сразу':'Провести'}</button>`:""}`:""}
    </div>`;
  if($("#scrim").hidden){App.openModal(html,{wide:true})}
  else{const m=$("#modal"),f=document.activeElement&&document.activeElement.id,sc=m.parentElement.scrollTop;m.className="modal wide";m.innerHTML=html;App.modalRefresh=null;
    if(f){const el=document.getElementById(f);if(el)el.focus()}m.parentElement.scrollTop=sc}
  bindDoc();
}
ACT.shipFromDoc=()=>{
  if(D?.type!=='transfer'||D.id||!D.whFrom||!D.whTo||D.whFrom===D.whTo)return App.toast('Выберите разные склады');
  return App.shipments({src:D.whFrom,dst:D.whTo,lines:D.lines,note:D.note});
};
function bindDoc(){
  document.querySelectorAll("#modal [data-d]").forEach(el=>el.addEventListener("change",()=>{
    const key=el.dataset.d;
    if(key==="whFrom"&&D.lines.some(l=>l.unitIds?.length)){
      el.value=D.whFrom;
      return App.toast("Сначала снимите выбор экземпляров");
    }
    D[key]=el.value;
    if(key==="whFrom"&&D.type==="transfer"&&D.whFrom===D.whTo)D.whTo="";
    if(["whFrom","whTo","catId"].includes(key))docEditor();
  }));
  document.querySelectorAll("#modal [data-d]").forEach(el=>{if(el.tagName==="INPUT")el.addEventListener("input",()=>D[el.dataset.d]=el.value)});
  document.querySelectorAll("#modal [data-line]").forEach(el=>{
    const setValue=()=>{const l=D.lines[+el.dataset.line],k=el.dataset.lf;l[k]=k==="cost"||(k==="counted"&&el.value==="")?el.value:num(el.value)};
    el.addEventListener("input",()=>{setValue();docEditor(el)});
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
  if(D.status==="draft")App.productPicker("dQ","dPick",{allowCreate:D.type==="in",wh:docWh,inStock:false,showInitial:!(serviceDocument()&&D.type==="in"),filterProduct:serviceDocument()?serviceCandidate:D.type==="transfer"?p=>App.qtyIn(p,D.whFrom)>0:null,showCost:App.can("cost"),onPick:(p,u)=>{
    if(p.trackSerial){pickSerial(p,u);return}
    const ex=D.lines.find(l=>l.productId===p.id);
    if(ex)ex.qty=num(ex.qty)+1;else D.lines.push({productId:p.id,name:p.name,qty:1,cost:num(p.cost)});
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
const docAmount=cents=>Number.isSafeInteger(cents)?money(cents/100):"—";
function docLineCents(l,qty){
  if(D.type!=="in")return qty*App.kopeks(l.cost);
  return App.valueError(l.cost??0,"req money")?NaN:qty*App.amountCents(l.cost??0);
}
function docCostField(l,k,ro){
  return `<input type="text" data-money inputmode="decimal" autocomplete="off" min="0" id="lk${k}" data-line="${k}" data-lf="cost" value="${esc(l.cost??0)}" ${ro?"disabled":""} aria-label="Закупка">`;
}
ACT.docUnitDel=v=>{const [k,j]=v.split("|").map(Number),l=D.lines[k];if(!l)return;if(D.type==="in")l.newUnits.splice(j,1);docEditor()};

function serialRow(l,k,p,{ro,cost}){
  l.newUnits=l.newUnits||[];l.unitIds=l.unitIds||[];l.foundCodes=l.foundCodes||[];
  const scan=ro?"":`<input class="uscan" data-uscan="${k}" placeholder="Сканируйте ${App.codeName(p)} и нажмите Enter" autocomplete="off" aria-label="${App.codeName(p)}">`;
  const tag='<span class="pill info">'+App.codeLbl(p)+'</span> ';
  if(D.type==="in"){
    const n=l.newUnits.length,c=docLineCents(l,n);
    return {q:n,c,html:`<tr><td>${tag}${esc(l.name)}</td><td class="n"><b>${n}</b></td>
      ${cost?`<td class="n">${docCostField(l,k,ro)}</td><td class="n" data-doc-calc>${docAmount(c)}</td>`:""}
      <td class="n">${ro?"":`<button class="btn sm ghost danger" data-act="docDelLine" data-id="${k}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</td></tr>
      <tr class="subrow"><td colspan="${cost?5:3}">${scan}
      ${n?`<table class="units"><thead><tr><th>${App.codeLbl(p)}</th><th>Состояние</th><th>АКБ, %</th>${App.can("price")?"<th>Цена экз., ₽</th>":""}<th></th></tr></thead><tbody>
      ${l.newUnits.map((u,j)=>`<tr><td><b>${esc(u.imei||u.serial_no)}</b>${u.warn?`<span class="sub warn">${esc(u.warn)}</span>`:""}</td>
        <td>${ro?esc(u.condition||""):`<select data-unf="${k}|${j}|condition" aria-label="Состояние">${App.CONDS.map(x=>`<option${(u.condition||p.condition)===x?" selected":""}>${x}</option>`).join("")}</select>`}</td>
        <td><input type="number" min="0" max="100" value="${esc(u.battery_health||"")}" data-unf="${k}|${j}|battery_health" ${ro?"disabled":""} aria-label="АКБ" style="width:70px"></td>
        ${App.can("price")?`<td><input type="text" data-money inputmode="decimal" autocomplete="off" min="0" value="${esc(u.price??"")}" data-unf="${k}|${j}|price" ${ro?"disabled":""} placeholder="${num(p.price)}" aria-label="Цена экземпляра" style="width:100px"></td>`:""}
        <td class="n">${ro?"":`<button class="btn sm ghost" data-act="docUnitDel" data-id="${k}|${j}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</td></tr>`).join("")}</tbody></table>`:'<div class="muted">Отсканируйте каждый экземпляр — количество посчитается само</div>'}</td></tr>`};
  }
  const avail=ro?[]:App.unitsOf(p.id,{wh:D.whFrom}),sel=l.unitIds,n=sel.length,c=docLineCents(l,n);
  const shown=ro?sel.map(id=>App.byId("units",id)).filter(Boolean):avail.concat(sel.map(id=>App.byId("units",id)).filter(u=>u&&!avail.includes(u)));
  return {q:n,c,html:`<tr><td>${tag}${esc(l.name)}</td><td class="n">${ro?"":avail.length}</td><td class="n"><b>${n}</b></td>
    ${cost?`<td class="n">${money(l.cost)}</td><td class="n">${docAmount(c)}</td>`:""}<td class="n">${ro?"":`<button class="btn sm ghost danger" data-act="docDelLine" data-id="${k}" aria-label="Убрать">${App.ico("x","sm")}</button>`}</td></tr>
    <tr class="subrow"><td colspan="${cost?6:4}">${scan}<div class="chips">${shown.map(u=>{const bad=!ro&&!avail.includes(u);
      return `<label class="chk ${bad?"bad":""}"><input type="checkbox" data-upick="${k}|${esc(u.id)}" ${sel.includes(u.id)?"checked":""} ${ro?"disabled":""}> ${esc(App.unitLabel(u))}${bad?" — нет на складе":""}</label>`}).join("")||'<span class="muted">Нет экземпляров на складе «'+esc(App.whName(D.whFrom))+'»</span>'}</div></td></tr>`};
}
function lineScan(k,raw){
  const l=D.lines[k],p=l&&App.byId("products",l.productId);if(!p)return false;
  const pc=App.parseCode(raw,App.isPhone(p));if(!pc)return false;const code=pc.imei||pc.serial_no;
  const u=App.findUnit(code);
  if(D.type==="in"){
    if(D.lines.some(x=>(x.newUnits||[]).some(n=>[n.imei,n.imei2,n.serial_no].some(c=>c&&c.toUpperCase()===code)||u&&n.expected_unit===u.id))){App.toast("Этот экземпляр уже есть в документе");return false}
    if(u?.status==='sold'){App.toast('Устройство продано. Подтвердите повторное поступление в разделе «Приёмка»');return false}
    if(u?.status==='in_transit'){App.toast('Устройство в пути. Примите его через «Между магазинами»');return false}
    if(u&&["in_stock","reserved","in_repair"].includes(u.status)){App.toast(App.codeLbl(p)+" "+code+" уже числится на складе: «"+(App.byId("products",u.productId)||{}).name+"»");return false}
    if(u)App.toast("Этот экземпляр уже был в базе ("+(App.UNIT_ST[u.status]||[u.status])[0].toLowerCase()+") — вернётся на склад");
    else if(pc.warn)App.toast(pc.warn);
    const sn=u?.serialNo?.toUpperCase()===code;
    l.newUnits.push({imei:sn?"":u?.imei||pc.imei||"",serial_no:sn?u.serialNo:pc.serial_no||"",condition:p.condition,battery_health:"",price:"",warn:pc.warn||"",...App.receiptExpectation(u)});return true;
  }
  if(!u){App.toast(App.codeLbl(p)+" "+code+" не найден");return false}
  if(u.productId!==p.id){App.toast("Это «"+(App.byId("products",u.productId)||{}).name+"»");return false}
  if(u.status!=="in_stock"||u.whId!==D.whFrom){App.toast("Этого экземпляра нет на складе «"+App.whName(D.whFrom)+"»");return false}
  if(!l.unitIds.includes(u.id))l.unitIds.push(u.id);return true;
}
function pickSerial(p,u){
  let k=D.lines.findIndex(l=>l.productId===p.id);
  if(k<0){D.lines.push({productId:p.id,name:p.name,qty:0,cost:num(p.cost),counted:"",newUnits:[],unitIds:[],foundCodes:[]});k=D.lines.length-1}
  if(u)lineScan(k,App.unitCode(u));
  docEditor();setTimeout(()=>{const x=document.querySelector(`#modal [data-uscan="${k}"]`);if(x&&!u)x.focus();else{const q=document.getElementById("dQ");if(q)q.focus()}},0);
}
function docHead(){return{type:D.type,wh_from:D.whFrom||null,wh_to:D.whTo||null,supplier_id:D.supplierId||null,invoice:D.invoice||null,reason:D.reason||null,category_id:serviceDocument()?null:D.catId||null,note:D.note||null}}
function docLines(){return D.lines.map(l=>{const p=App.byId("products",l.productId),ser=!!(p&&p.trackSerial);
  const extra={new_units:ser&&D.type==="in"?(l.newUnits||[]).map(cleanUnit):[],unit_ids:ser?(l.unitIds||[]):[],found_codes:[]};
  return Object.assign({product_id:l.productId,qty:ser?(D.type==="in"?(l.newUnits||[]).length:(l.unitIds||[]).length):num(l.qty),cost:num(l.cost)},extra)})}
const cleanUnit=u=>{
  const o={};
  for(const k of ['expected_unit','expected_status','expected_sale'])if(Object.hasOwn(u,k))o[k]=u[k];
  ["imei","imei2","serial_no","condition","battery_health","kit","diagnostics"].forEach(k=>{if(u[k]!==""&&u[k]!=null)o[k]=String(u[k]).trim()});
  if(String(u.price??"").trim())o.price=App.amountCents(u.price)/100;
  return o;
};
async function saveStockDoc(post){
  const current=D,head=docHead();
  if(!D.id)head.request_id=D.requestId||(D.requestId=App.uuid());
  const d=await App.api.doc(head,docLines(),post,D.id||null);
  current.id=d.id;current.num=d.num;
}
function docCheck(post=false){
  if(!D.lines.length)return "Добавьте хотя бы одну строку";
  if(D.type==="transfer"&&(!D.whFrom||!D.whTo))return "Выберите оба склада";
  if(!App.whs().some(w=>w.id===docWh())||D.type==="transfer"&&!App.whs().some(w=>w.id===D.whTo))return "Выберите действующий склад";
  const requested=new Map();
  for(const line of D.lines){
    const p=App.byId("products",line.productId);
    if(!p)return "Товар недоступен";
    if(serviceDocument()&&!App.eligibleServicePart(p))return "Уберите из документа сервиса «"+line.name+"»";
    if(!post||p.trackSerial||!["transfer","writeoff","supret"].includes(D.type))continue;
    const qty=(requested.get(p.id)||0)+num(line.qty);
    requested.set(p.id,qty);
    const free=App.singleShop()
      ?(App.saleWh(D.whFrom)?App.freeQty(p,D.whFrom):App.partFree(p,D.whFrom))
      :App.qtyIn(p,D.whFrom);
    if(qty>free)return p.name+": доступно "+free+" шт. на складе «"+App.whName(D.whFrom)+"». Проверьте остаток и резервы.";
  }
  if(D.type==="transfer"&&D.whFrom===D.whTo)return "Склады отправления и назначения совпадают";
  if(D.type==="in"&&D.lines.some(l=>App.valueError(l.cost??0,"req money")||(l.newUnits||[]).some(u=>App.valueError(u.price,"money"))))return "Проверьте закупку и цену экземпляра до копейки";
  for(let i=0;i<D.lines.length;i++){const l=D.lines[i],p=App.byId("products",l.productId),ser=p&&p.trackSerial;if(ser){
    if(D.type==="in"&&!(l.newUnits||[]).length)return "Отсканируйте "+App.codeName(p)+" для «"+p.name+"»";
    if(["transfer","writeoff","supret"].includes(D.type)&&!(l.unitIds||[]).length)return "Отметьте экземпляры ("+App.codeLbl(p)+") для «"+p.name+"»"}
  else if(!Number.isSafeInteger(num(l.qty))||num(l.qty)<=0){const el=document.getElementById("lq"+i);if(el)el.focus();return "Введите целое количество больше нуля"}if(D.type==="in"&&num(l.cost)<0){const el=document.getElementById("lk"+i);if(el)el.focus();return "Закупка: не может быть меньше нуля"}}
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
ACT.deleteDraftDocs=async(_,btn)=>{
  if(btn.disabled||!btn.isConnected||!App.can("stock")||App.ui.docStatus!=="draft")return;
  const ids=JSON.parse(btn.dataset.documents);
  if(!ids.length||$("#docQ")?.value!==App.ui.docQ)return App.toast("Дождитесь обновления списка");
  if(!App.confirm2(btn,`Удалить показанные черновики (${ids.length})? Нажмите ещё раз`))return;
  btn.disabled=true;
  try{
    const result=await App.api.rpc("delete_draft_docs",{p_doc_ids:ids});
    let fresh=false;
    try{fresh=await App.reload(["docs"])!==false}catch{ /* deletion already committed */ }
    App.receiptDraftsRemoved(ids);
    App.toast(`Удалено черновиков: ${result}`+(fresh?"":". Обновите список документов"));
  }catch(x){btn.disabled=false;App.toast(x.message)}
};
})();
