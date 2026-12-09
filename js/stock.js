/* iCase CRM v3 · товары и складские документы (Supabase) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;

/* ======================= ТОВАРЫ ======================= */
TITLES.stock="Товары";
Object.assign(App.ui,{stockQ:"",stockWh:"",docWh:"",whOpenBox:true,unitQ:"",unitWh:"",unitSt:"in_stock",unitCond:""});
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
const SF_KEY="icase_sf";
const isNarrow=()=>window.matchMedia&&matchMedia("(max-width:960px)").matches;
const SF0=()=>({cat:"",view:"products",brands:[],avail:"all",conds:[],mems:[],colors:[],track:"",chan:"",pmin:"",pmax:"",arch:false,sort:"name",group:"none",open:{},ub:{batt:"",repair:"",box:false,never:false,icloud:false},
  });
App.ui.sf=(()=>{try{const o=Object.assign(SF0(),JSON.parse(localStorage.getItem(SF_KEY)||"{}"));o.ub=Object.assign(SF0().ub,o.ub);return o}catch(e){return SF0()}})();
const sfSave=()=>{try{localStorage.setItem(SF_KEY,JSON.stringify(App.ui.sf))}catch(e){}};
function lastMove(p){let m="";S.movements.forEach(x=>{if(x.productId===p.id&&x.at>m)m=x.at});return m||p.createdAt}
App.isDead = p=>App.qtyTotal(p)>0&&App.days(lastMove(p))>App.settings().deadDays;
const brandOf=p=>(p.brand||"").trim()||"Без бренда";
const AVAIL=[["all","Все"],["in","В наличии"],["out","Нет в наличии"],["low","Ниже минимума"],["dead","Залежались"]];
const SORTS=[["name","По названию"],["new","Сначала новые"],["qty","По остатку"],["price_asc","Цена ↑"],["price_desc","Цена ↓"],["markup","По наценке"]];
const GROUPS=[["cat","По категориям"],["brand","По брендам"],["model","По моделям"],["none","Без группировки"]];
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
    <input type="search" id="catQ${modal?"M":""}" class="catq" placeholder="Найти категорию" value="${esc(App.ui.catQ||"")}" data-catq="1" aria-label="Найти категорию" autocomplete="off">
    ${edit?`<div class="cedit-h"><button type="button" class="btn sm" data-act="catForm">+ Категория верхнего уровня</button><small class="muted">+ — подкатегория, ✎ — переименовать или переложить, ⇄ — объединить</small></div>`:""}`;
  if(modal)return head+`<ul class="ctree-l">${list}</ul>`;
  return `<aside class="card ctree${edit?" editing":""}" aria-label="Категории">${head}<ul class="ctree-l" id="ctreeList">${list}</ul><div id="ctreeManage">${catManage()}</div></aside>`}
function catManage(){const f=App.ui.sf,c=App.cat(f.cat);
  if(!(App.can("settings")&&c))return "";
  return `<div class="ctree-m"><small class="muted">${esc(App.catPath(c.id))}</small><div class="row-f wrap">
    <button type="button" class="btn sm" data-act="subCatNew" data-id="${esc(c.id)}">+ Подкатегория</button><button type="button" class="btn sm ghost" data-act="catForm" data-id="${esc(c.id)}">Изменить</button></div></div>`}
function stockMode(view){
  const uCnt=S.units.filter(u=>u.status==="in_stock").length;
  const modes=[["categories","Категории"],["products","Товары"],["units","По IMEI"+(uCnt?" · "+uCnt:"")]];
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
  return `<div class="sgrid${narrow?" nar":""}" data-nodirty data-stock-count="${count}">${narrow?"":catTree()}<div class="smain">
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
    ["all","Все",f.avail==="all"&&!f.track&&!f.chan],
    ["in","В наличии",f.avail==="in"],
    ["low","Мало",f.avail==="low"],
    ["out","Нет (0)",f.avail==="out"],
    ["ser","С IMEI / S/N",f.track==="ser"],
    ["site","На сайте",f.chan==="site"]
  ];
  return `<div class="stock-qchips">
    ${narrow&&App.whs().length>1?App.sel("stockQuickWhMob",[["","Все склады"],...App.whOpts()],stockWh,'data-stock-quick="wh" aria-label="Склад" class="stock-wh-mob"'):""}
    ${chips.map(([k,lbl,on])=>`<button type="button" class="chip ${on?"on":""}" data-act="sfQuick" data-id="${k}">${lbl}</button>`).join("")}
    ${hasAny?'<button type="button" class="chip ghost" data-act="sfQuickReset">Сбросить ×</button>':""}
  </div>`;
}
ACT.sfQuick=k=>{
  const f=App.ui.sf;
  if(k==="all"){f.avail="all";f.track="";f.chan="";}
  else if(["in","low","out"].includes(k))f.avail=f.avail===k?"all":k;
  else if(k==="ser")f.track=f.track==="ser"?"":"ser";
  else if(k==="site")f.chan=f.chan==="site"?"":"site";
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
  const search=`<input id="stockQ" type="search" placeholder="Товар, артикул, ШК, IMEI" value="${esc(stockQ)}" data-filter="stockQ" aria-label="Поиск товара">`;
  if(narrow)return `<div class="stock-tools"><div class="stock-toolbar">${stockMode("products")}${search}${filterButton()}</div>${stockQuickChips(true)}</div>`;
  return `<div class="stock-tools">${search}<div class="stock-tools-row">
    ${App.sel("stockQuickWh",[["","Все склады"],...App.whOpts()],stockWh,'data-stock-quick="wh" aria-label="Склад"')}
    ${App.sel("stockQuickGroup",GROUPS,f.group,'data-stock-quick="group" aria-label="Группировка"')}
    <span class="stock-sort" title="Сортировка: ${esc(SORTS.find(([id])=>id===f.sort)?.[1]||"")}"><svg class="ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 19V5m-4 4 4-4 4 4m4-4v14m-4-4 4 4 4-4"/></svg>${App.sel("stockQuickSort",SORTS,f.sort,'data-stock-quick="sort" aria-label="Сортировка"')}</span>
    ${filterButton(true)}${stockMode("products")}
    </div>${stockQuickChips(false)}</div>`;
}
document.addEventListener("change",e=>{
  const key=e.target.dataset.stockQuick;if(!key)return;
  if(key==="wh")App.ui.stockWh=e.target.value;else App.ui.sf[key]=e.target.value;
  App.ui.stockLimit=0;sfSave();App.render();
});
const filterFields=["cat","avail","track","chan","sort","group","pmin","pmax","arch","appr"];
const filterGroups=[["brands","Бренды",brandOf],["conds","Состояние",p=>p.condition],["mems","Память",p=>p.memory||"—"],["colors","Цвет",p=>p.color||"—"]];
const usedFields=["batt","repair","box","never","icloud"];
document.addEventListener("mousedown",e=>{if(e.target.closest?.('#stockFilterButton,[data-act="sfFilters"]'))e.preventDefault()});ACT.sfFilters=(_,btn)=>{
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
      <div class="chips">${check("arch","Архив",f.arch)}${check("appr","На подтверждении",f.appr)}</div>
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
  $("#stockFilters").addEventListener("keydown",e=>{if((e.target.name==="pmin"||e.target.name==="pmax")&&e.key==="-")e.preventDefault()});$("#stockFilters").addEventListener("submit",e=>{
    e.preventDefault();const fields=new FormData(e.currentTarget),priceFrom=fields.get("pmin"),priceTo=fields.get("pmax");
    const form=e.currentTarget,error=$("#stockFilterError");["pmin","pmax"].forEach(k=>form.elements[k]?.removeAttribute("aria-invalid"));error.hidden=true;if((priceFrom!==""&&priceFrom!=null&&num(priceFrom)<0)||(priceTo!==""&&priceTo!=null&&num(priceTo)<0)){if(priceFrom!==""&&priceFrom!=null&&num(priceFrom)<0)form.elements.pmin?.setAttribute("aria-invalid","true");if(priceTo!==""&&priceTo!=null&&num(priceTo)<0)form.elements.pmax?.setAttribute("aria-invalid","true");error.textContent="Не может быть меньше нуля";error.hidden=false;return}if(priceFrom&&priceTo&&num(priceFrom)>num(priceTo)){form.elements.pmin?.setAttribute("aria-invalid","true");form.elements.pmax?.setAttribute("aria-invalid","true");error.textContent="Цена от должна быть не больше цены до";error.hidden=false;return}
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
function stockPickBarHtml(){
  const n=App.ui.tagPick.size;
  return `<div class="stock-pickbar" id="stockPickBar"${n?"":" hidden"}><b class="stock-pick-cnt" id="stockPickCnt">Выбрано: ${n}</b><span class="row-f"><button type="button" class="btn sm" data-act="tagsFromPick">Ценники (${n})</button>${App.can("stock")?`<button type="button" class="btn sm pri" data-act="catMoveDlg" id="stockMoveBtn">Перенести выбранные (${n})</button>`:""}<button type="button" class="btn sm ghost" data-act="tagPickClear">Снять выбор</button></span></div>`;
}
function stockProductsBody(mob){
  const u=App.ui,f=u.sf,showCost=App.can("cost");
  const qty=p=>u.stockWh?App.qtyIn(p,u.stockWh):App.qtyTotal(p);
  const list=stockBase("");
  const col=App.coll,cmp={name:(a,b)=>col(a.name,b.name),new:(a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")),
    qty:(a,b)=>qty(b)-qty(a),price_asc:(a,b)=>num(a.price)-num(b.price),price_desc:(a,b)=>num(b.price)-num(a.price),markup:(a,b)=>(num(b.price)-num(b.cost))-(num(a.price)-num(a.cost))}[f.sort]||((a,b)=>0);
  const pre=f.cat&&f.cat!=="__none"?App.catPath(f.cat):"";
  const gkey={cat:p=>{const n=App.catName(p);return pre&&n.startsWith(pre+" / ")?n.slice(pre.length+3):n},brand:brandOf,model:p=>p.model||"Без модели",none:()=>""}[f.group]||(()=>"");
  const gk=new Map(list.map(p=>[p,String(gkey(p))]));
  list.sort((a,b)=>col(gk.get(a),gk.get(b))||cmp(a,b)||col(a.name,b.name)||String(a.id).localeCompare(String(b.id)));
  const totCost=list.reduce((a,p)=>a+num(p.cost)*Math.max(0,qty(p)),0),totPrice=list.reduce((a,p)=>a+num(p.price)*Math.max(0,qty(p)),0),totQty=list.reduce((a,p)=>a+Math.max(0,qty(p)),0);
  const shown=list.slice(0,u.stockLimit||300);App.ui.stockShown=shown.map(p=>p.id);
  const cols=4+(showCost?2:1);
  let rows="",g=null;
  shown.forEach(p=>{const k=gkey(p);
    if(f.group!=="none"&&k!==g&&mob){g=k;const inG=list.filter(x=>gkey(x)===k);rows+=`<div class="mgrow"><b>${esc(k)}</b><span>${inG.length} поз. · ${inG.reduce((a,x)=>a+Math.max(0,qty(x)),0)} шт</span></div>`}
    if(mob){const q=qty(p);
      rows+=`<div class="pcard rowlink" data-act="openProduct" data-id="${esc(p.id)}"><input type="checkbox" class="pck" data-act="tagPick" data-id="${esc(p.id)}" aria-label="Ценник" ${App.ui.tagPick.has(p.id)?"checked":""}>
        <div class="pci"><b>${esc(p.name)}</b><div class="chips">${App.apprPill?App.apprPill(p):""}${p.condition&&p.condition!=="Новый"?`<span class="pill">${esc(p.condition)}</span>`:""}${p.trackSerial?'<span class="pill info">'+App.codeLbl(p)+'</span>':""}${p.onSite?'<span class="pill info">Сайт</span>':""}${p.onAvito?'<span class="pill info">Авито</span>':""}</div>
        <span class="sub">${esc([f.group!=="cat"?App.catName(p):"",App.skuShow(p.sku)?"арт. "+App.skuShow(p.sku):"",p.barcode?"ШК "+p.barcode:""].filter(Boolean).join(" · "))}</span>
</div>
        <div class="pcr"><b>${money(p.price)}</b>${qtyCell(q,p)}${showCost&&num(p.cost)>0?`<small>закупка ${money(p.cost)}</small>`:""}</div></div>`;return}
    if(f.group!=="none"&&k!==g){g=k;const inG=list.filter(x=>gkey(x)===k);
      rows+=`<tr class="grow"><td colspan="${cols}"><b>${esc(k)}</b><span>${inG.length} поз. · ${inG.reduce((a,x)=>a+Math.max(0,qty(x)),0)} шт${showCost?" · "+money(inG.reduce((a,x)=>a+num(x.cost)*Math.max(0,qty(x)),0)):""}</span></td></tr>`}
    rows+=`<tr class="rowlink" data-act="openProduct" data-id="${esc(p.id)}">
    <td class="tagsel"><input type="checkbox" data-act="tagPick" data-id="${esc(p.id)}" aria-label="Ценник" ${App.ui.tagPick.has(p.id)?"checked":""}></td>
    <td class="stock-name-cell"><div class="stock-name-top"><b>${esc(p.name)}</b>${App.apprPill?App.apprPill(p):""}${p.condition&&p.condition!=="Новый"?`<span class="pill">${esc(p.condition)}</span>`:""}${p.trackSerial?'<span class="pill info">'+App.codeLbl(p)+'</span>':""}${p.onSite?'<span class="pill info">Сайт</span>':""}${p.onAvito?'<span class="pill info">Авито</span>':""}</div>
      <span class="sub">${esc([f.group!=="brand"&&p.brand?p.brand:"",App.skuShow(p.sku)?"арт. "+App.skuShow(p.sku):"",p.barcode?"ШК "+p.barcode:"",usedRange(p)].filter(Boolean).join(" · "))}</span></td>
    <td class="stock-cat-cell"><span class="pill mute" title="${esc(App.catName(p))}">${esc(App.cat(p.categoryId)?.name||"Без категории")}</span></td>
    <td class="n stock-col-qty">${qtyCell(qty(p),p)}</td>
    ${showCost?`<td class="n stock-col-cost">${money(p.cost)}</td>`:""}<td class="n stock-col-price"><b>${money(p.price)}</b></td></tr>`});
  const html=`${mob&&f.cat?stockPath(list.length):""}
    ${stockSummary(list.length,totQty,totPrice,showCost?totCost:null)}
    ${mob?`<section class="card mlist"><label class="chk"><input type="checkbox" data-act="tagPickAll" ${shown.length&&shown.every(p=>App.ui.tagPick.has(p.id))?"checked":""}> выбрать все для ценников</label>${rows||`<div class="empty">${S.products.length?"Ничего не найдено — измените фильтры":"Товаров пока нет. Начните с «Приёмки»"}</div>`}
      ${list.length>shown.length?`<div class="acts" style="justify-content:center"><button class="btn" data-act="moreStock">Показать ещё (${list.length-shown.length})</button></div>`:""}</section>`:`
    <section class="card stock-table-card"><div class="tbl-wrap"><table class="stock-table"><thead><tr><th class="tagsel"><input type="checkbox" data-act="tagPickAll" aria-label="Выбрать все для ценников" ${shown.length&&shown.every(p=>App.ui.tagPick.has(p.id))?"checked":""}></th><th class="stock-name-col">Товар</th><th class="stock-cat-col">Категория</th><th class="n stock-col-qty">Остаток</th>${showCost?'<th class="n stock-col-cost">Закупка</th>':""}<th class="n stock-col-price">Цена</th></tr></thead><tbody>
    ${rows||`<tr><td colspan="${cols}" class="empty">${S.products.length?"Ничего не найдено — измените фильтры":"Товаров пока нет. Начните с «Приёмки» или «Из каталога Apple»"}</td></tr>`}
    </tbody></table></div>${list.length>shown.length?`<div class="acts" style="justify-content:center;margin-top:10px"><button class="btn" data-act="moreStock">Показать ещё (${list.length-shown.length})</button></div>`:""}</section>`}
    ${stockPickBarHtml()}`;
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
  if(App.ui.view!=="stock"||App.ui.sf.view==="categories"||!body)return App.render();
  const openTotals=document.getElementById("stockTotals")?.open;
  const {count,html}=stockProductsBody(isNarrow());
  body.innerHTML=html;
  if(openTotals){const d=document.getElementById("stockTotals");if(d)d.open=true}
  if(App.noBreakPhones)App.noBreakPhones(body);
  refreshCatTree();
  syncTitleCount(count);
};
App.syncTagPick=()=>{
  const s=App.ui.tagPick,ids=App.ui.stockShown||[],n=s.size;
  document.querySelectorAll('#view [data-act="tagPick"]').forEach(cb=>{cb.checked=s.has(cb.dataset.id)});
  const allCb=$('#view [data-act="tagPickAll"]');
  if(allCb)allCb.checked=ids.length>0&&ids.every(i=>s.has(i));
  document.querySelectorAll('#top-acts [data-act="tagsFromPick"]').forEach(b=>{b.textContent=n?"Ценники ("+n+")":"Ценники"});
  const bar=document.getElementById("stockPickBar");
  if(bar){
    bar.hidden=!n;
    const cnt=document.getElementById("stockPickCnt");if(cnt)cnt.textContent="Выбрано: "+n;
    const tb=bar.querySelector('[data-act="tagsFromPick"]');if(tb)tb.textContent="Ценники ("+n+")";
    const mb=document.getElementById("stockMoveBtn");if(mb)mb.textContent="Перенести выбранные ("+n+")";
  }
  const mg=document.getElementById("ctreeManage");if(mg)mg.innerHTML=catManage();
};
ACT.tagPickClear=()=>{App.ui.tagPick.clear();if(App.ui.view==="stock"&&App.syncTagPick)App.syncTagPick();else App.render()};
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
        ${canMove?`<button type="button" class="btn sm" data-act="unitTransfer" data-id="${esc(x.id)}">⇄ Склад</button>`:""}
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

  return `<div class="sgrid stock-products nar" data-nodirty data-stock-count="${list.length}"><div class="smain">
    <div class="stock-tools">
      <div class="stock-tools-row" style="justify-content:space-between">
        <input id="unitRegQ" type="search" placeholder="Поиск по IMEI (можно последние 4 цифры), S/N, модели, цвету…" value="${esc(u.unitQ||"")}" aria-label="Поиск по IMEI или серийному номеру" style="flex:1 1 260px">
        ${App.sel("unitRegWh",[["","Все склады"],...App.whOpts()],whF,'aria-label="Склад экземпляров"')}
        ${App.sel("unitRegCond",[["","Любое состояние"],["new","Только новые"],["used","Б/у и витрина"]],condF,'aria-label="Состояние"')}
        ${App.can("receive")?'<a class="btn pri sm" href="#receive">+ Принять по IMEI</a>':""}
        ${stockMode("units")}
      </div>
      <div class="stock-qchips">${stTabs.map(([k,lbl,n])=>`<button type="button" class="chip ${stF===k?"on":""}" data-act="unitStTab" data-id="${k}">${lbl} <b>${n}</b></button>`).join("")}</div>
    </div>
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
VIEWS.stock={
  ownSearch:true,
  deps:["products","units","categories","warehouses","points","movements","settings"],
  after(){
    const count=$("[data-stock-count]")?.dataset.stockCount;if(count!=null)syncTitleCount(count);
    const uq=$("#unitRegQ");
    if(uq){uq.addEventListener("input",()=>{App.ui.unitQ=uq.value;const pos=uq.selectionStart;App.render();const el=$("#unitRegQ");if(el){el.focus();try{el.setSelectionRange(pos,pos)}catch(e){}}});}
    const uw=$("#unitRegWh");if(uw)uw.addEventListener("change",()=>{App.ui.unitWh=uw.value;App.render()});
    const uc=$("#unitRegCond");if(uc)uc.addEventListener("change",()=>{App.ui.unitCond=uc.value;App.render()});
  },
  actions:()=>(App.can("receive")?'<a class="btn" href="#receive">Приёмка / IMEI</a>':"")+(App.can("stock")?'<button class="btn" data-act="catalogNew">Из каталога Apple</button>':"")+`<button class="btn" data-act="tagsFromPick">${App.ui.tagPick.size?"Ценники ("+App.ui.tagPick.size+")":"Ценники"}</button>`+(App.can("io")?'<button class="btn" data-act="exportDlg" data-id="products">Экспорт</button><button class="btn" data-act="importDlg">Импорт</button>':"")+(App.can("stock")?'<button class="btn pri" data-act="newProduct">+ Товар</button>':""),
  render(){
    const u=App.ui,f=u.sf,mob=isNarrow();
    if(f.cat&&f.cat!=="__none"&&!App.cat(f.cat)){f.cat="";sfSave()}
    if(f.view==="categories"){u.stockShown=[];return stockCategoryView(mob)}
    if(f.view==="units"){u.stockShown=[];return stockUnitsView(mob)}
    const {count,html}=stockProductsBody(mob);
    return `<div class="sgrid stock-products${mob?" nar":""}" data-nodirty data-stock-count="${count}">${mob?"":catTree()}<div class="smain">
      ${stockToolbar(mob)}
      <div class="stock-body" id="stockBody">${html}</div>
    </div></div>`;
  }
};
ACT.sfMode=id=>{
  if(!["products","categories","units"].includes(id))return;
  App.ui.sf.view=id;sfSave();App.render();$(`.stock-mode [data-id="${id}"]`)?.focus({preventScroll:true});
};
ACT.sfCat=(id,btn)=>{App.ui.sf.cat=id;App.catAnc(id).forEach(c=>App.ui.catOpen.add(c.id));coSave();App.ui.stockLimit=0;sfSave();App.render();if(btn?.matches(".stock-folder"))$("#stockFolderHeading")?.focus({preventScroll:true})};
ACT.catToggle=id=>{const o=App.ui.catOpen;o.has(id)?o.delete(id):o.add(id);coSave();if(App.ui.view==="stock"&&$("#ctreeList")&&$("#scrim").hidden){refreshCatTree();return}App.render();if(App.modalRefresh&&!$("#scrim").hidden)App.modalRefresh()};
ACT.catAll=m=>{const o=App.ui.catOpen;if(o.size)o.clear();else S.categories.forEach(c=>{if(App.catChildren(c.id).length)o.add(c.id)});coSave();App.render();if(m&&App.modalRefresh)App.modalRefresh()};
ACT.catEditToggle=()=>{App.ui.catEdit=!App.ui.catEdit;App.render();if(App.modalRefresh&&!$("#scrim").hidden)App.modalRefresh()};
/* всё дерево в окне — для узкого экрана и телефона */
ACT.catTreeDlg=()=>{const draw=()=>{const box=$("#modal");const q=document.activeElement&&document.activeElement.id==="catQM";App.redrawModal(App.head("Категории")+`<div class="ctree ctree-m-dlg${App.ui.catEdit&&App.can("settings")?" editing":""}">${catTree(true)}</div>
    ${App.can("settings")?`<div class="acts"><button class="btn" data-act="catForm">+ Категория</button>${App.cat(App.ui.sf.cat)?`<button class="btn" data-act="subCatNew" data-id="${esc(App.ui.sf.cat)}">+ Подкатегория в «${esc(App.cat(App.ui.sf.cat).name)}»</button>`:""}</div>`:""}`);
    if(q){const e=$("#catQM");if(e){e.focus();e.setSelectionRange(e.value.length,e.value.length)}}};
  App.openModal("",{refresh:draw});draw()};
ACT.sfCatM=id=>{App.closeModal();ACT.sfCat(id)};
/* поиск по категориям */
document.addEventListener("input",e=>{const t=e.target;if(!t.dataset||!t.dataset.catq)return;App.ui.catQ=t.value;if(t.id==="catQM"){const ul=$("#modal .ctree-l");if(ul)ul.innerHTML=catTreeItems(true);else if(App.modalRefresh)App.modalRefresh()}else if($("#ctreeList"))refreshCatTree();else App.render()});
/* объединить категорию с другой: товары и подкатегории переходят, сама удаляется */
ACT.catMergeDlg=id=>{const c=App.cat(id);if(!c)return;const nP=S.products.filter(p=>App.inCat(p,id)).length,nK=App.catDesc(id).size-1;
  App.openModal(App.head("Объединить «"+esc(c.name)+"»")+`<p class="muted">${esc(App.catPath(id))}: товаров ${nP}, подкатегорий ${nK}.</p>
    <div class="form">${App.fld("cmgTo","Перенести всё в категорию",App.sel("cmgTo",[["","— выберите —"],...App.catOpts(false,App.catDesc(id))],""),"full")}</div>
    <p class="muted">Товары и подкатегории перейдут в выбранную категорию. Подкатегории с одинаковым названием сольются. Категория «${esc(c.name)}» удалится. Изменения уйдут и на сайт.</p>
    <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="catMergeGo" data-id="${esc(id)}">Объединить</button></div>`)};
ACT.catMergeGo=async(id,btn)=>{const to=App.val("cmgTo");if(!to)return App.toast("Выберите категорию");if(btn.disabled)return;btn.disabled=true;
  try{const n=await App.api.rpc("category_merge",{p_src:id,p_dst:to});await App.reload(["categories","products"]);
    if(App.ui.sf.cat===id||!App.cat(App.ui.sf.cat))App.ui.sf.cat=to;App.catAnc(to).forEach(c=>App.ui.catOpen.add(c.id));coSave();sfSave();App.closeModal();App.render();App.toast("Объединено → "+App.catPath(to)+". Товаров перенесено: "+n)}
  catch(e){btn.disabled=false;App.toast(e.message)}};
/* перенос выбранных товаров в категорию */
ACT.catMoveDlg=()=>{const ids=[...App.ui.tagPick].filter(id=>App.byId("products",id));if(!ids.length)return App.toast("Отметьте товары галочками");
  const f=App.ui.sf,cur=App.cat(f.cat);
  App.openModal(App.head("Перенести в категорию")+`<p class="muted">Выбрано товаров: ${ids.length}.</p><div class="form">${App.fld("cmTo","Категория",App.sel("cmTo",App.catOpts(true),cur?cur.id:""),"full")}</div>
    <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="catMoveGo">Перенести</button></div>`)};
ACT.catMoveGo=async(_,btn)=>{if(btn.disabled)return;btn.disabled=true;const to=App.val("cmTo")||null,ids=[...App.ui.tagPick].filter(id=>App.byId("products",id));let n=0;
  try{for(const id of ids){await App.api.update("products",id,{category_id:to});n++}
    await App.api.audit("Перенос товаров в категорию",App.catPath(to)||"Без категории",n+" шт.");
    App.ui.tagPick.clear();await App.reload(["products"]);App.closeModal();App.toast(`Перенесено: ${n} → ${App.catPath(to)||"Без категории"}`)}
  catch(e){btn.disabled=false;App.toast((n?`Перенесено ${n} из ${ids.length}. `:"")+e.message)}};
ACT.subCatNew=parent=>{ACT.catForm("");setTimeout(()=>{const s=document.getElementById("kParent");if(s)s.value=parent},0)};
let wasMob=isNarrow();
window.addEventListener("resize",()=>{const m=isNarrow();if(m!==wasMob){wasMob=m;if(App.ui.view==="stock")App.render()}});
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
function qtyCell(q,p){if(p&&(p.type==="service"||p.kind==="service"||p.isService||App.catAnc(p.categoryId).some(c=>/услуг/i.test(c?.name||""))))return '<span class="pill mute stock-qty">Услуга</span>';return `<div class="stock-qty-wrap"><span class="pill ${q<=0?"bad":App.isLow(p)?"warn":"ok"} stock-qty">${q} шт.</span>${stockRowQuickActs(p,q)}</div>${qtyWhBreak(p)}`}
/* карточка склада: его товары, поиск и действия */
/* содержимое склада: итоги, действия, поиск и список товаров (и в карточке, и на странице «Склад») */
function whBody(id,{noActs=false}={}){
  const w=App.byId("warehouses",id);if(!w)return '<div class="empty">Склад не найден</div>';
  const cost=App.can("cost"),st=App.can("stock");
  const ps=S.products.filter(p=>App.qtyIn(p,id)!==0).sort((a,b)=>App.catName(a).localeCompare(App.catName(b))||String(a.name).localeCompare(b.name)||String(a.id).localeCompare(String(b.id)));
  const qn=ps.reduce((a,p)=>a+Math.max(0,App.qtyIn(p,id)),0);
  const sumC=ps.reduce((a,p)=>a+Math.max(0,App.qtyIn(p,id))*num(p.cost),0),sumP=ps.reduce((a,p)=>a+Math.max(0,App.qtyIn(p,id))*num(p.price),0);
  return `<div class="tiles"><div class="tile"><span>Штук</span><b>${qn}</b><small>${ps.length} поз.</small></div>${cost?`<div class="tile"><span>В закупке</span><b>${money(sumC)}</b></div>`:""}<div class="tile"><span>В рознице</span><b>${money(sumP)}</b></div></div>
    ${st&&!noActs?`<div class="row-f whacts"><button class="btn pri sm" data-act="whDoc" data-id="in|${esc(id)}">+ Приход</button><button class="btn sm" data-act="whDoc" data-id="transfer|${esc(id)}">Переместить</button><button class="btn sm" data-act="whDoc" data-id="writeoff|${esc(id)}">Списать</button><button class="btn sm" data-act="whDoc" data-id="inventory|${esc(id)}">Инвентаризация</button><button class="btn sm" data-act="printWh" data-id="${esc(id)}">Печать остатков</button></div>`:""}
    <input type="search" class="whQ" placeholder="Найти товар на этом складе" autocomplete="off" data-nodirty aria-label="Поиск по складу" style="width:100%;margin:12px 0 8px">
    <div class="whlist">${ps.map(p=>{const q=App.qtyIn(p,id),units=p.trackSerial?App.unitsOf(p.id,{wh:id}):[];
      return `<div class="whr" data-s="${esc([p.name,p.brand,p.sku,p.barcode,App.catName(p),...units.map(App.unitCode)].join(" ").toLowerCase())}">
        <button type="button" class="whr-main" data-act="openProduct" data-id="${esc(p.id)}"><b>${esc(p.name)}${p.trackSerial?` <span class="pill info">${App.codeLbl(p)}</span>`:""}</b><small>${esc(App.catName(p))}${units.length?" · "+units.slice(0,3).map(u=>esc(App.unitCode(u))).join(", ")+(units.length>3?" и ещё "+(units.length-3):""):""}</small></button>
        <span class="whr-q ${q<0?"bad":""}">${q} шт</span><span class="whr-p">${money(p.price)}</span>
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
/* карточка склада (из карточки товара) */
ACT.whOpen=id=>{
  const draw=()=>{
    const w=App.byId("warehouses",id);if(!w)return App.closeModal();
    App.redrawModal(App.head(esc(w.name),`<span class="pill ${w.active===false?"mute":"info"}">${esc(whLabel(w))}</span>${App.can("settings")?`<button class="btn sm" data-act="whForm" data-id="${esc(id)}">Изменить</button>`:""}`)+whBody(id)+`
      <div class="acts"><button class="btn" data-act="whStock" data-id="${esc(id)}">Открыть в «Товарах»</button><button class="btn" data-act="close">Закрыть</button></div>`);
    whSearchBind(document.getElementById("modal"));
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};
/* документ со склада: тип|склад|товар */
ACT.whDoc=arg=>{let [type,wh,pid]=arg.split("|");if(!App.byId("warehouses",wh))wh=App.cashWh();const p=pid?App.byId("products",pid):null;App.closeModal();
  ACT.newDoc(type,p?{productId:p.id,name:p.name,qty:p.trackSerial?0:1,cost:num(p.cost),newUnits:[],unitIds:[],foundCodes:[]}:null);
  if(!D)return;
  if(type==="in"||type==="inventory")D.whTo=wh;
  else if(type==="transfer"){D.whFrom=wh;const cash=App.cashWh();D.whTo=cash&&cash!==wh?cash:((App.whs().find(x=>x.id!==wh)||{}).id||wh)}
  else{D.whFrom=wh;D.whTo=wh}
  docEditor()};
ACT.whBoxT=()=>{App.ui.whOpenBox=App.ui.whOpenBox===false?true:false;App.render()};ACT.docWhPick=id=>{App.ui.docWh=id;App.ui.whOpenBox=true;App.render()};
ACT.whStock=id=>{App.closeModal();App.ui.stockWh=id;App.ui.sf.view="products";sfSave();location.hash="stock";App.render()};
ACT.moreStock=()=>{App.ui.stockLimit=(App.ui.stockLimit||300)+300;App.render()};

/* ---------- карточка товара ---------- */
ACT.newProduct=(_,button)=>productForm(null,button);
ACT.openProduct=id=>productForm(id);
/* карточка товара для продавца: без полей редактирования — цена, где лежит, характеристики, действия */
function productView(p){const pt=App.point(),mine=new Set(App.whs().filter(w=>pt&&w.pointId===pt.id).map(w=>w.id));
  const here=App.whs().filter(w=>mine.has(w.id)).reduce((a,w)=>a+App.qtyIn(p,w.id),0),tot=App.qtyTotal(p);
  const attrs=[["Модель",p.model],["Память",p.memory],["Цвет",p.color],["Состояние",p.condition],["Бренд",p.brand],...Object.entries(p.attrs||{}),["Гарантия",num(p.warrantyMonths)?p.warrantyMonths+" мес.":""],["Артикул",p.sku],["Штрихкод",p.barcode]].filter(([,v])=>v);
  const units=p.trackSerial?S.units.filter(u=>u.productId===p.id&&u.status==="in_stock"):[];
  App.openModal(App.head(esc(p.name),App.apprPill?App.apprPill(p):"")+`
    <div class="pview"><div class="pv-price"><b>${money(p.price)}</b><span class="pill ${here?"ok":"bad"}">${here?"здесь "+here+" шт":"здесь нет"}</span>${tot>here?`<span class="muted">всего ${tot} шт</span>`:""}</div>
    <div class="pstock">${App.whs().filter(w=>App.qtyIn(p,w.id)).map(w=>`<span class="chip ${mine.has(w.id)?"on":""}">${esc(w.name)} <b>${App.qtyIn(p,w.id)}</b></span>`).join("")||'<span class="muted">Нет ни на одном складе</span>'}</div>
    ${attrs.length?`<dl class="rdl">${attrs.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`:""}
    ${units.length?`<h3 class="sub-h">Экземпляры в наличии</h3><div class="list-mini">${units.slice(0,20).map(u=>`<button data-act="openUnit" data-id="${esc(u.id)}"><span>${esc(App.unitCode(u))}<small>${esc(App.whName(u.whId))}${u.batteryHealth!=null&&u.batteryHealth!==""?" · АКБ "+u.batteryHealth+"%":""}${u.condition?" · "+esc(u.condition):""}</small></span><b class="num">${money(App.unitPrice?App.unitPrice(u,p):p.price)}</b></button>`).join("")}</div>`:""}
    ${p.description?`<p class="muted">${esc(p.description)}</p>`:""}</div>
    <div class="acts"><button class="btn" data-act="tagOne" data-id="${esc(p.id)}">Ценник</button><button class="btn" data-act="thermalTag" data-id="${esc(p.id)}">Термоэтикетка</button>${App.can("sale")&&here&&p.approval!=="pending_create"?`<button class="btn pri" data-act="pvSell" data-id="${esc(p.id)}">Добавить в чек</button>`:""}</div>`)}
ACT.pvSell=id=>{App.closeModal();location.hash="pos";setTimeout(()=>ACT.posAdd(id),150)};
ACT.unitAll=()=>{App.ui.unitAll=!App.ui.unitAll;if(App.ui.prodOpen)productForm(App.ui.prodOpen)};
function productForm(id,opener){
  const p=id?App.byId("products",id):{condition:"Новый",onSite:true,onAvito:false,minQty:0,categoryId:(App.catChildren("")[0]||{}).id||""};
  if(!p)return;App.ui.prodOpen=id||"";
  const edit=App.can("stock"),price=App.can("price"),cost=App.can("cost"),st=App.settings();
  if(id&&!edit)return productView(p);
  const moves=id?App.sortDesc(S.movements.filter(m=>m.productId===id),"at").slice(0,15):[];
  const units=id&&p.trackSerial?App.sortDesc(S.units.filter(u=>u.productId===id&&(App.ui.unitAll||u.status==="in_stock")),"createdAt"):[];
  const attrs=Object.entries(p.attrs||{}).filter(([k,v])=>v);
  App.openModal(App.head(id?esc(p.name):"Новый товар",(id&&p.archived?'<span class="pill mute">архив</span>':"")+(id&&App.apprPill?App.apprPill(p):""))+(id&&App.apprPanel?App.apprPanel(p):"")+`
  ${id?`<div class="pstock"><b>Остаток: ${App.qtyTotal(p)} шт</b>${App.whs().map(w=>{const q=App.qtyIn(p,w.id);return `<button type="button" class="chip ${q?"":"off"}" data-act="whOpen" data-id="${esc(w.id)}" title="Открыть склад">${esc(w.name)} <b>${q}</b></button>`}).join("")}</div>`:""}
  ${id&&p.onSite&&App.can("settings")?`<div class="row-f" style="margin:8px 0 0"><button type="button" class="btn sm" data-act="sitePreview" data-id="${esc(id)}">Как уйдёт на сайт</button></div>`:""}
  ${id&&App.can("cost")&&App.offersFor?(()=>{const of=App.offersFor(p).filter(o=>o.price>0).slice(0,5);return of.length?`<div class="offers"><span class="muted">Цены поставщиков:</span> ${of.map((o,i)=>`<button type="button" class="pill ${i?"":"ok"}" data-act="spOpen" data-id="${o.id}">${esc((App.byId("suppliers",o.supplierId)||{}).name||"")} — ${money(o.price)}</button>`).join(" ")}</div>`:""})():""}
  <div class="form">
    ${App.fld("pName","Название",`<textarea id="pName" rows="2" class="namearea" placeholder="iPhone 15 Pro 256 ГБ, натуральный титан" ${edit?"":"disabled"}>${esc(p.name||"")}</textarea>`,"full")}
    ${App.fld("pCat","Категория",App.sel("pCat",App.catOpts(),p.categoryId||"",edit?"":"disabled"))}
    ${App.fld("pCond","Состояние",App.sel("pCond",App.CONDS,p.condition,edit?"":"disabled"))}
    ${App.fld("pModel","Модель",App.inp("pModel",p.model,"text","iPhone 15 Pro",edit?"":"disabled"))}
    ${App.fld("pMem","Память",App.inp("pMem",p.memory,"text","256 ГБ",edit?"":"disabled"))}
    ${App.fld("pColor","Цвет",App.inp("pColor",p.color,"text","натуральный титан",edit?"":"disabled"))}
    ${App.fld("pBrand","Бренд",App.inp("pBrand",p.brand,"text","Apple",edit?"":"disabled"))}
    ${App.fld("pBar","Штрихкод",`<div class="row-f nowrap scan-entry">${App.inp("pBar",p.barcode,"text","отсканируйте или сгенерируйте",edit?"":"disabled")}${edit?'<button type="button" class="btn sm" data-act="genBarcode" data-id="pBar" title="Сгенерировать внутренний EAN-13">ШК</button>':""}</div>`)}
    <div class="fld full">${App.chk("pTrack","Поштучный учёт — каждый экземпляр отдельно (IMEI у телефонов, серийный номер у остальной техники)",p.trackSerial).replace("<input",edit?"<input":"<input disabled")}</div>
    <div id="pSerialWrap" class="fld" ${p.trackSerial?"hidden":""}><label for="pSerial">${(App.isPhone(p)?"IMEI":"Серийный номер")+" (если товар один)"}</label>${App.inp("pSerial",p.serial,"text","",edit?"":"disabled")}</div>
    ${attrs.length?`<div class="fld full"><label>Параметры</label><div class="chips">${attrs.map(([k,v])=>`<span class="pill">${esc(k)}: ${esc(v)}</span>`).join("")}</div></div>`:""}
    ${cost?App.fld("pCost","Закупка, ₽",App.inp("pCost",p.cost||"","number","",price?"":"disabled")):""}
    ${App.fld("pPrice","Цена продажи, ₽",App.inp("pPrice",p.price||"","number","",price?"":"disabled"))}
    <div class="fld full"><span class="hint" id="pMk"></span></div>
    ${!id&&edit?`<div id="pInitStockWrap" class="form full" style="margin:0" ${p.trackSerial?"hidden":""}>${App.fld("pQty","Начальный остаток (шт.)",App.inp("pQty","","number","0"))}${App.fld("pWh","На склад",App.sel("pWh",App.whs().map(w=>[w.id,w.name]),App.cashWh()))}</div><p id="pTrackHint" class="muted full" style="margin:0" ${p.trackSerial?"":"hidden"}>Экземпляры с IMEI / серийным номером добавляются с проверкой кодов в разделе «Приёмка».</p>`:""}
    <div class="fld full"><label>Где продаём</label><div class="chips">${App.chk("pSite","Сайт",p.onSite)}${App.chk("pOnAvito","Авито",p.onAvito)}</div></div>
  </div>
  <details class="more pmore" ${p.diagnostics||p.kit||p.note||num(p.oldPrice)||(p.batteryHealth!=null&&p.batteryHealth!=="")||num(p.avitoPrice)?"open":""}><summary>Дополнительно: артикул, гарантия, б/у, Авито, описание</summary><div class="form">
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
  const mk=()=>{const h=$("#pMk");if(!h||!cost)return;const c=num(App.val("pCost")),pr=num(App.val("pPrice"));if(!c||!pr){h.textContent="";return}
    const d=pr-c;
    h.textContent="Наценка "+money(d)+" ("+Math.round(d/c*100)+"%)"+(d<0?" · ниже закупки":"");h.className="hint "+(d<0?"bad":"ok")};
  ["pCost","pPrice","pCat"].forEach(i=>{const el=document.getElementById(i);if(el)el.addEventListener("input",mk)});mk();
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
      App.closeModal();App.toast("Сохранено");
    }else{
      const p=await App.api.insert("products",data);
      App.ui._createdProdId=p.id;
      const q=!data.track_serial?num(V("pQty")):0;
      if(q>0&&V("pWh"))await App.api.doc({type:"in",wh_to:V("pWh"),note:"Начальный остаток"},[{product_id:p.id,qty:q,cost:num(data.cost),new_units:[],unit_ids:[],found_codes:[]}],true);
      await App.api.audit("Новый товар",data.name,"");
      await App.reload(q>0?["products","docs","movements"]:["products"]);
      App.ui._createdProdId="";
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

/* ======================= СКЛАДСКИЕ ДОКУМЕНТЫ ======================= */
TITLES.docs="Склад";
App.ui.docType="";App.ui.docQ="";App.ui.docStatus="";
VIEWS.docs={
  ownSearch:true,
  after(){const sel=document.getElementById("docWh");if(sel)sel.addEventListener("change",()=>{App.ui.docWh=sel.value;App.ui.whOpenBox=true;App.render()});whSearchBind(document.querySelector(".whbox"))},
  actions:()=>App.can("stock")?Object.entries(App.DOCT).map(([k,d])=>`<button class="btn ${k==="in"?"pri":""}" data-act="whDoc" data-id="${k}|${esc(App.ui.docWh||App.cashWh()||"")}">+ ${d.one}</button>`).join(""):"",
  render(){
    const u=App.ui,q=u.docQ.toLowerCase();
    const docSort=u.docSortCol||"date",docDir=u.docSortDir||"desc",dirMul=docDir==="asc"?1:-1,docQty=d=>(d.lines||[]).reduce((a,l)=>a+num(d.type==="inventory"?(num(l.counted)-num(l.expected)):l.qty),0),docSum=d=>(d.lines||[]).reduce((a,l)=>a+num(l.cost)*num(d.type==="inventory"?(num(l.counted)-num(l.expected)):l.qty),0),thSort=(id,label,cls="")=>`<th${cls?` class="${cls}"`:""}><button type="button" class="th-sort" data-act="docSort" data-id="${id}">${label}${docSort===id?(docDir==="asc"?" ↑":" ↓"):""}</button></th>`;const list=S["docs"].filter(d=>(!u.docType||d.type===u.docType)&&(!u.docStatus||d.status===u.docStatus)&&(!q||[d.num,d.note,(App.byId("suppliers",d.supplierId)||{}).name,(d.lines||[]).map(l=>l.name).join(" ")].join(" ").toLowerCase().includes(q))).sort((a,b)=>{if(docSort==="num")return dirMul*String(a.num||"").localeCompare(String(b.num||""),"ru",{numeric:true});if(docSort==="qty")return dirMul*(docQty(a)-docQty(b));if(docSort==="sum")return dirMul*(docSum(a)-docSum(b));if(docSort==="status")return dirMul*String(a.status||"").localeCompare(String(b.status||""),"ru");return dirMul*((a.createdAt>b.createdAt)-(a.createdAt<b.createdAt))});
    const moves=App.sortDesc(S.movements,"at").slice(0,40);
    const whAll=App.whs(true);if(!App.byId("warehouses",u.docWh))u.docWh=App.cashWh()||(whAll[0]||{}).id||"";
    const cw=App.byId("warehouses",u.docWh);
    const whCards=whAll.length>1?`<div class="whgrid wh-cards-grid">${whAll.map(w=>{
      const ps=S.products.filter(p=>!p.archived&&App.qtyIn(p,w.id)>0),qn=ps.reduce((a,p)=>a+App.qtyIn(p,w.id),0),sumP=ps.reduce((a,p)=>a+App.qtyIn(p,w.id)*num(p.price),0);
      const uCnt=S.units.filter(x=>x.status==="in_stock"&&x.whId===w.id).length;
      return `<button type="button" class="whc ${w.id===u.docWh?"on":""} ${w.active===false?"off":""}" data-act="docWhPick" data-id="${esc(w.id)}">
        <b>${esc(w.name)}</b><small>${esc(whLabel(w))}</small>
        <span><b>${qn} шт.</b> · ${ps.length} поз.${uCnt?` · IMEI: ${uCnt}`:""} · ${money(sumP)}</span></button>`;
    }).join("")}</div>`:"";
    const whBox=`<section class="card whbox"><div class="whtop"><div class="fld grow"><label for="docWh">Выбранный склад</label>${App.sel("docWh",whAll.map(w=>[w.id,w.name+(w.pointId?"":" (общий)")+(w.active===false?" — отключён":"")]),u.docWh,'data-nodirty')}</div>
      ${App.can("receive")?'<a class="btn" href="#receive">Приёмка</a>':""}${App.can("settings")&&cw?`<button class="btn" data-act="whForm" data-id="${esc(cw.id)}">Изменить склад</button>`:""}${App.can("settings")?'<button class="btn pri" data-act="whForm">+ Склад</button>':""}</div>
      ${whCards}
      ${cw?(()=>{const open=u.whOpenBox!==false,ps=S.products.filter(p=>App.qtyIn(p,cw.id)>0),qn=ps.reduce((a,p)=>a+App.qtyIn(p,cw.id),0);
        return `<button type="button" class="fsh whsum" data-act="whBoxT" aria-expanded="${open}"><span class="ft">Остатки «${esc(cw.name)}»</span><span class="fsum">${qn} шт · ${ps.length} поз. · в рознице ${money(ps.reduce((a,p)=>a+App.qtyIn(p,cw.id)*num(p.price),0))}</span><span class="car"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transform:rotate(${open?180:0}deg);transition:transform .15s"><path d="M6 9l6 6 6-6"/></svg></span><span class="totbtn">${open?"Свернуть":"Развернуть"}</span></button>${open?whBody(cw.id,{noActs:false}):""}`})():'<div class="empty">Складов пока нет — создайте первый</div>'}</section>`;
    return `${whBox}<div class="chips"><button class="chip ${!u.docType?"on":""}" data-act="docType" data-id="">Все<b>${S.docs.length}</b></button>${Object.entries(App.DOCT).filter(([k])=>u.docType===k||S.docs.some(x=>x.type===k)).map(([k,d])=>`<button class="chip ${u.docType===k?"on":""}" data-act="docType" data-id="${k}">${d.label}<b>${S.docs.filter(x=>x.type===k).length}</b></button>`).join("")}</div>
    <div class="row-f"><input id="docQ" type="search" placeholder="№, поставщик, товар" value="${esc(u.docQ)}" data-filter="docQ" aria-label="Поиск документа" style="flex:1 1 260px">${App.sel("docStatus",[["","Любой статус"],["draft","Черновики"],["posted","Проведённые"],["cancelled","Отменённые"]],u.docStatus,'data-filter-sel="docStatus" aria-label="Статус"')}</div>
    <section class="card"><div class="tbl-wrap"><table><thead><tr>${thSort("num","Документ")}${thSort("date","Дата")}<th>Склад</th><th>Основание</th><th class="n">Строк</th>${thSort("qty","Кол-во","n")}${App.can("cost")?thSort("sum","Сумма","n"):""}${thSort("status","Статус")}</tr></thead><tbody>
    ${list.map(d=>{const D=App.DOCT[d.type];const qty=(d.lines||[]).reduce((a,l)=>a+num(d.type==="inventory"?(num(l.counted)-num(l.expected)):l.qty),0);
      const sum=(d.lines||[]).reduce((a,l)=>a+num(l.cost)*num(d.type==="inventory"?(num(l.counted)-num(l.expected)):l.qty),0);
      return `<tr class="rowlink" data-act="openDoc" data-id="${esc(d.id)}"><td><span class="pill ${D.cls}">${D.one}</span> <b>${esc(d.num)}</b></td><td>${App.dtt(d.createdAt)}<span class="sub">${esc(App.nameOf(d.by))}</span></td>
      <td>${d.type==="transfer"?esc(App.whName(d.whFrom))+" → "+esc(App.whName(d.whTo)):esc(App.whName(App.docWarehouse(d)))}</td><td>${esc((App.byId("suppliers",d.supplierId)||{}).name||d.reason||d.note||"")}</td>
      <td class="n">${(d.lines||[]).length}</td><td class="n">${d.type==="inventory"?(qty>0?"+":"")+qty:qty}</td>${App.can("cost")?`<td class="n">${money(sum)}</td>`:""}<td>${statusDoc(d)}</td></tr>`}).join("")||'<tr><td colspan="8" class="empty">Документов нет. Начните с прихода товара</td></tr>'}
    </tbody></table></div></section>
    <section class="card"><div class="card-h"><h2>Последние движения</h2></div><div class="tbl-wrap"><table><thead><tr><th>Когда</th><th>Товар</th><th>Операция</th><th>Склад</th><th class="n">Кол-во</th><th>Основание</th><th>Кто</th></tr></thead><tbody>
    ${moves.map(m=>`<tr><td>${App.dtt(m.at)}</td><td>${esc(m.productName)}</td><td>${esc(App.MOVE[m.type]||m.type)}</td><td>${esc(App.whName(m.whId))}</td><td class="n"><span class="pill ${num(m.qty)>0?"ok":"mute"}">${num(m.qty)>0?"+":""}${num(m.qty)}</span></td><td>${esc(m.ref)}${m.note?'<span class="sub">'+esc(m.note)+"</span>":""}</td><td>${esc(App.nameOf(m.by))}</td></tr>`).join("")||'<tr><td colspan="7" class="empty">Движений нет</td></tr>'}
    </tbody></table></div></section>`;
  }
};
const statusDoc=d=>d.status==="posted"?'<span class="pill ok">проведён</span>':d.status==="cancelled"?'<span class="pill bad">отменён</span>':'<span class="pill mute">черновик</span>';
ACT.docType=k=>{App.ui.docType=k;App.render()};
ACT.docFilterReset=()=>{App.ui.docType="";App.ui.docStatus="";App.ui.docQ="";App.render()};ACT.docSort=col=>{const cur=App.ui.docSortCol||"date",curDir=App.ui.docSortDir||"desc";if(cur===col)App.ui.docSortDir=curDir==="asc"?"desc":"asc";else{App.ui.docSortCol=col;App.ui.docSortDir=col==="date"?"desc":"asc";}App.render()};
/* ---------- редактор документа ---------- */
let D=null; // текущий черновик в окне
App.docSet=fn=>{if(D){fn(D);docEditor()}};
ACT.newDoc=(type,prefill)=>{
  if(!App.can("stock"))return App.toast("Нет права работать со складом");
  const wh=App.cashWh(),whs=App.whs();
  if(!wh)return App.toast("Сначала создайте склад в «Настройки → Точки и склады»");
  D={id:null,type,num:"(новый)",status:"draft",whFrom:type==="transfer"?((whs.find(w=>w.id!==wh)||{}).id||wh):wh,whTo:type==="transfer"?wh:wh,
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
    // Потеря фокуса может быть частью клика по кнопке. Обновляем только вычисляемые ячейки.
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
    ${!ro?`<div class="row-f">${inv?`<button class="btn" data-act="invFill">Заполнить по учёту</button><button class="btn" data-act="invZero">Непосчитанные = 0</button>`:""}${D.type==="transfer"?`<button type="button" class="btn" data-act="trFill">Заполнить остатками склада</button>`:""}<div class="fld grow"><label for="dQ">${inv?"Скан или поиск: +1 к факту":"Добавить товар (кликните для списка, введите название, ШК или IMEI)"}</label><input id="dQ" type="search" autocomplete="off" data-live="1" placeholder="Название, артикул, штрихкод, IMEI"><div class="pick" id="dPick" hidden></div></div></div>`:""}
    <div class="tbl-wrap"><table class="cart"><thead><tr>${thead}</tr></thead><tbody>${rows.join("")||`<tr><td colspan="6" class="empty">${inv?"Нажмите «Заполнить по учёту» или сканируйте товары":"Добавьте строки"}</td></tr>`}</tbody></table></div>
    <div class="sumlines" id="docTotals">${totals}</div>
    ${D.postedAt?`<p class="muted">Проведён ${App.dtt(D.postedAt)}${D.cancelledAt?" · отменён "+App.dtt(D.cancelledAt):""}</p>`:""}
    <div class="acts">
      ${D.id?`<button class="btn" data-act="printStockDoc" data-id="${esc(D.id)}">Печать</button>`:""}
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
  if(D.status==="draft")App.productPicker("dQ","dPick",{wh:docWh,inStock:false,showCost:App.can("cost"),onPick:(p,u)=>{
    if(p.trackSerial){pickSerial(p,u);return}
    const ex=D.lines.find(l=>l.productId===p.id);
    if(D.type==="inventory"){if(ex)ex.counted=num(ex.counted)+1;else D.lines.push({productId:p.id,name:p.name,expected:App.qtyIn(p,D.whTo),counted:1,cost:num(p.cost)})}
    else if(ex)ex.qty=num(ex.qty)+1;else D.lines.push({productId:p.id,name:p.name,qty:1,cost:num(p.cost)});
    docEditor();setTimeout(()=>{const q=document.getElementById("dQ");if(q)q.focus()},0)}});
}
ACT.docDelLine=k=>{D.lines.splice(+k,1);docEditor()};
ACT.docLineStep=arg=>{const [k,d]=String(arg).split("|"),l=D&&D.lines[+k];if(!l)return;l.qty=Math.max(1,num(l.qty)+ +d);docEditor()};
ACT.trFill=()=>{
  if(!D||D.type!=="transfer"||!D.whFrom)return;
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

/* ---------- строки с серийным учётом ---------- */
function serialRow(l,k,p,{ro,cost,inv,wh}){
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
  // перемещение, списание, возврат поставщику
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
async function persistDraft(){
  if(!D.id){const d=await App.api.doc(docHead(),docLines(),false);D.id=d.id;D.num=d.num;return}
  await App.api.update("stock_docs",D.id,docHead());
  await App.api.remove("stock_doc_lines",D.id,"doc_id");
  await App.api.insertMany("stock_doc_lines",docLines().map(l=>Object.assign({doc_id:D.id},l)));
}
function docCheck(){
  if(!D.lines.length)return "Добавьте хотя бы одну строку";
  if(D.type==="transfer"&&D.whFrom===D.whTo)return "Склады отправления и назначения совпадают";
  for(let i=0;i<D.lines.length;i++){const l=D.lines[i],p=App.byId("products",l.productId),ser=p&&p.trackSerial;if(ser){
    if(D.type==="in"&&!(l.newUnits||[]).length)return "Отсканируйте "+App.codeName(p)+" для «"+p.name+"»";
    if(["transfer","writeoff","supret"].includes(D.type)&&!(l.unitIds||[]).length)return "Отметьте экземпляры ("+App.codeLbl(p)+") для «"+p.name+"»"}
  else if(D.type==="inventory"){if(l.counted!==""&&l.counted!=null&&num(l.counted)<0){const el=document.getElementById("lc"+i);if(el)el.focus();return "Фактическое количество не может быть меньше нуля"}}else if(num(l.qty)<=0){const el=document.getElementById("lq"+i);if(el)el.focus();return "Количество должно быть больше нуля"}if(D.type==="in"&&num(l.cost)<0){const el=document.getElementById("lk"+i);if(el)el.focus();return "Закупка: не может быть меньше нуля"}}
  return "";
}
ACT.stockDocSave=async(_,btn)=>{
  const e=docCheck();if(e)return App.toast(e);if(btn.disabled)return;btn.disabled=true;
  try{await persistDraft();App.toast("Черновик "+D.num+" сохранён");App.closeModal()}catch(x){btn.disabled=false;App.toast(x.message)}
};
ACT.docPost=async(_,btn)=>{
  const e=docCheck();if(e)return App.toast(e);
  if(D.type==="inventory"&&D.lines.some(l=>{const p=App.byId("products",l.productId);return !(p&&p.trackSerial)&&(l.counted===""||l.counted==null)}))return App.toast("Не все строки посчитаны. Введите факт или нажмите «Непосчитанные = 0»");
  if(btn.disabled)return;btn.disabled=true;
  try{
    await persistDraft();
    await App.api.rpc("post_doc",{p_doc:D.id},["stock_docs","stock","stock_movements","products","audit_log","units"]);
    App.toast("Документ "+D.num+" проведён");App.closeModal();
  }catch(x){btn.disabled=false;App.toast(x.message+(D.id?". Документ сохранён как черновик":""))}
};
ACT.docCancel=async(_,el)=>{
  if(!App.confirm2(el,"Откатить все движения? Нажмите ещё раз"))return;
  try{await App.api.rpc("cancel_doc",{p_doc:D.id},["stock_docs","stock","stock_movements","products","audit_log","units"]);App.toast("Проведение отменено");App.closeModal()}
  catch(x){App.toast("Нельзя отменить: "+x.message+". Часть товара уже продана или перемещена")}
};
ACT.docDelete=async(_,el)=>{if(!App.confirm2(el,"Удалить черновик? Нажмите ещё раз"))return;try{await App.api.remove("stock_docs",D.id);App.closeModal();App.toast("Черновик удалён")}catch(x){App.toast(x.message)}};
})();
