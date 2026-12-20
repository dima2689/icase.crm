/* iCase CRM v3 · интерфейс: вход, отрисовка, окна, формы, выпадающие списки, поиск */
"use strict";
(function(){
const {S,$,esc,num,money}=App;
const actionPermissions={
  newClient:"clientWrite",editClient:"clientWrite",saveClient:"clientWrite",
  newRepair:"repairCreate",repairFor:"repairCreate",saveRepair:"repairCreate",repWarranty:"repairCreate",
  repIssue:"repairIssue",repIssueOk:"repairIssue",repCancel:"repairCancel",repCancelOk:"repairCancel",
  finOp:"financeWrite",finOpSave:"financeWrite",finOpCancel:"financeWrite",planPay:"financeWrite",debtPay:"financeWrite",
  pzNew:"preorderCreate",pzSave:"preorderCreate",docPost:"docPost",docCancel:"docCancel"
};

// Keep register messages in the layout and modal feedback outside the inert app.
function placeToast(){
  const el=$("#toast");
  if(!el||el.hidden)return;
  const view=$("#view");
  if(view?.querySelector(".till") && $("#scrim").hidden){
    if(el.nextElementSibling!==view)view.before(el);
  }else if(el.parentElement!==document.body)document.body.append(el);
}
App.toast = t=>{
  const el=$("#toast");
  el.textContent=t;
  el.hidden=false;
  placeToast();
  clearTimeout(App.toast.t);
  App.toast.t=setTimeout(()=>{
    el.hidden=true;
    if(el.parentElement!==document.body)document.body.append(el);
  },3500);
};
App.banner = (t,cls)=>{const b=$("#banner");b.textContent=t||"";b.className="banner"+(cls?" "+cls:"")};

/* ---------- навигация ---------- */
App.appearanceControls=()=>{
  const compact=document.documentElement.dataset.density==="compact";
  return `<section class="card appearance"><h2>Оформление</h2>
    <label>Плотность<select data-pref="density">
      <option value="comfortable">Обычная</option>
      <option value="compact"${compact?" selected":""}>Компактная</option>
    </select></label>
    <small>Сохраняется автоматически на этом устройстве</small></section>`;
};
const groups=[
  ["Операции",["dashboard","pos","repairs","sales","orders","preorders"]],
  ["Товар и цены",["stock","showcase","market","pricing","receive","docs","suppliers"]],
  ["Клиенты и работа",["clients","tasks"]],
  ["Деньги и аналитика",["finance","reports","analytics"]],
  ["Система",["print","settings","help"]]
];
App.NAV = [
  ["dashboard","Сводка",'<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',null],
  ["pos","Касса",'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M7 20h10M12 16v4M7 8h4M7 11h7"/>',"sale"],
  ["repairs","Ремонт",'<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8V21h3.2l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',"repair"],
  ["sales","Продажи",'<path d="M4 4h16v16l-3-2-3 2-2-2-2 2-3-2-3 2z"/><path d="M8 9h8M8 13h5"/>',"sale"],
  ["orders","Заказы",'<path d="M6 6h15l-1.5 9h-12z"/><path d="M6 6 5 3H2"/><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/>',"sale"],
  ["stock","Товары",'<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>',null],
  ["showcase","Витрина",'<path d="M3 10h18l-2-7H5zM5 10v11h14V10M10 21v-7h4v7"/>',"stock"],
  ["market","Цены конкурентов",'<path d="M4 20h16M6 17v-4m6 4V8m6 9V4"/>',"marketPrices"],
  ["pricing","Анализ цен",'<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/><circle cx="20" cy="7" r="1.5"/>',"cost"],
  ["receive","Приёмка",'<path d="M3 9l9-5 9 5v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M12 9v7M9 13l3 3 3-3"/>',"receive"],
  ["docs","Склад",'<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',"stock"],
  ["suppliers","Поставщики",'<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',"cost"],
  ["clients","Клиенты",'<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 0 1 0 8M19 15c2 .8 3 2.6 3 6"/>',"clients"],
  ["reports","Отчёты",'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',"reports"],
  ["analytics","Аналитика",'<path d="M3 20h18"/><path d="M5 16l4-5 4 3 6-8"/><path d="M15 6h4v4"/>',"reports"],
  ["finance","Финансы",'<rect x="2.5" y="6" width="19" height="13" rx="2"/><path d="M2.5 10h19M16 15h2"/><path d="M6 6V4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V6"/>',"finance"],
  ["print","Печать",'<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/><path d="M17 12h.01"/>',null],
  ["settings","Настройки",'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',"settings"]
];
App.navAllowed = (v,ws=App.ws)=>{if(App.denied("view:"+v))return false;if(v==="showcase"&&!App.singleShop?.())return false;if(App.restoredPos&&v!=="pos")return false;const n=App.NAV.find(x=>x[0]===v);return n&&App.VIEWS[v]&&(!n[3]||App.can(n[3]))&&(!App.wsHas||App.wsHas(v,ws))};
function drawNav(){
  const counts={tasks:App.tasksDue?App.tasksDue():0,orders:S.siteorders.filter(o=>o.status==="new").length+(S.siteinquiries||[]).filter(i=>i.status==="new").length,repairs:S.repairs.filter(r=>App.canViewRepair?.(r)&&App.ACTIVE.includes(r.status)).length,preorders:App.pzArrived?App.pzArrived().length:0,stock:S.products.filter(App.isLow).length+(App.apprCount?App.apprCount():0)};
  const unified=App.singleShop?.()&&!App.restoredPos;
  const items=unified?App.NAV.filter(([v])=>App.menuWorkspace(v)).map(n=>
    n[0]==="orders"?[n[0],"Заказы сайта",n[2]]:n[0]==="stock"&&App.me.role==="master"?[n[0],"Запчасти",n[2]]:n):
    App.NAV.filter(n=>App.navAllowed(n[0])).map(n=>App.ws==="service"&&n[0]==="stock"?[n[0],"Запчасти",n[2]]:n);
  if(App.WS[App.ws]?.nav){const order=App.WS[App.ws].nav;items.sort((a,b)=>order.indexOf(a[0])-order.indexOf(b[0]))}
  const links=rows=>rows.map(([v,l,ic])=>`<a class="nav ${App.ui.view===v?"on":""}" href="#${v}"${App.ui.view===v?' aria-current="page"':""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">${ic}</svg><span>${l}</span>${counts[v]?`<span class="cnt">${counts[v]}</span>`:""}</a>`).join("");
  const list=$("#navlist"),top=list.dataset.ws===App.ws?list.scrollTop:0;
  list.dataset.ws=App.ws;
  if(unified||App.ws==="crm"){
    const remaining=new Map(items.map(row=>[row[0],row]));
    list.innerHTML=groups.map(([name,ids])=>{
      const rows=ids.map(id=>remaining.get(id)).filter(Boolean);
      for(const id of ids)remaining.delete(id);
      return rows.length?`<section class="nav-section"><h2>${name}</h2>${links(rows)}</section>`:"";
    }).join("")+links([...remaining.values()]);
  }else list.innerHTML=links(items);
  if(App.ui.view==="pos"&&App.till?.sidebar&&App.posOperationsReady?.()!==false&&App.point()){
    const current=list.querySelector(':scope > a[href="#pos"]');
    if(current)current.insertAdjacentHTML("afterend",App.till.sidebar());
    else list.insertAdjacentHTML("afterbegin",App.till.sidebar());
  }
  list.scrollTop=top;
  const sh=App.openShift(),pts=App.myPoints(),cur=App.point();
  const ini=String(App.me.name||"?").trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase()||"?";
  const ico=d=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  $("#who").innerHTML=(App.wsSwitch?App.wsSwitch():"")+`<div class="whocard">
    <div class="whotop"><button type="button" class="whobtn" data-act="profile" title="Мой профиль"><span class="ava" aria-hidden="true">${esc(ini)}</span><span class="whonm"><b>${esc(App.me.name)}</b><small>${esc((App.ROLES[App.me.role]||"")!==App.me.name?App.ROLES[App.me.role]||"":"Мой профиль")}</small></span></button>
      <button type="button" class="iconbtn" data-act="logout" title="Выйти" aria-label="Выйти">${ico('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/>')}</button></div>
    <div class="whorow">${ico('<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>')}${pts.length>1?`<select id="pointSel" aria-label="Точка">${pts.map(p=>`<option value="${esc(p.id)}"${cur&&cur.id===p.id?" selected":""}>${esc(p.name)}</option>`).join("")}</select>`:`<span>${esc(cur?cur.name:"Точка не выбрана")}</span>`}</div>
    ${App.ws==="pos"&&App.can("shift")&&App.ACT.tShift?`<button type="button" class="whorow shift ${sh?"on":""}" data-act="tShift" aria-haspopup="dialog" aria-label="${sh?"Смена "+esc(sh.num)+", отчёт и операции":"Открыть смену"}"><i aria-hidden="true"></i><span>${sh?"Смена "+esc(sh.num):"Смена закрыта"}</span><small>${sh?"с "+esc(new Date(sh.openedAt).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"})):"Открыть"}</small></button>`:""}
  </div>`;
  if(App.restoredPos){$("#who").replaceChildren();return}
  const ps=$("#pointSel");if(ps)ps.onchange=()=>{
    const target=ps.value;
    if(App.pos?.cart.length&&!App.ACT.posPark()){ps.value=cur.id;return}
    try{localStorage.setItem("icase_point",target)}catch(e){ps.value=cur.id;App.toast("Браузер не смог сохранить выбранную точку");return}
    App.ui.pointId=target;location.reload();
  };
}

/* ---------- отрисовка ---------- */
let rq=0,rFull=false,rCols=new Set(),lastView=null,filtT=0;
App.schedule = cols=>{
  if(Array.isArray(cols)&&cols.length)cols.forEach(c=>rCols.add(c));
  else rFull=true;
  if(rq)return;
  rq=requestAnimationFrame(()=>{
    const full=rFull,changed=new Set(rCols);
    rq=0;rFull=false;rCols.clear();
    const V=!App.posStartup&&lastView===App.ui.view&&App.VIEWS[App.ui.view];
    if(!full&&V?.deps&&!V.deps.some(d=>changed.has(d))){
      if(App.me?.role){drawNav();App.repairInbox?.render()}
    }else{
      // Обновление данных не должно закрывать меню в момент выбора команды.
      const active=rowMenu&&$("#view").contains(rowMenu.trigger)?rowMenu:null;
      const focused=active?.pop.contains(document.activeElement)?document.activeElement:null;
      const pending=focused?.confirmation;
      const view=lastView;
      App.render();
      if(active&&focused&&view===lastView){
        const key=active.trigger.dataset.id;
        const trigger=[...$("#view").querySelectorAll('[data-act="rowMore"]')].find(b=>b.dataset.id===key&&b.getClientRects().length);
        const rect=trigger?.getBoundingClientRect();
        if(rect?.width&&rect.bottom>0&&rect.top<innerHeight){
          App.ACT.rowMore(key,trigger);
          const pop=trigger.nextElementSibling;
          const command=[...pop.children].find(b=>b.dataset.act===focused.dataset.act&&b.dataset.id===focused.dataset.id);
          // Обновление не продлевает срок подтверждения и не переносит его на другую запись.
          if(command&&pending&&pending.until>performance.now()){
            App.confirm2(command,pending.text,pending.until);
            positionRowLayer(pop,trigger);
          }
          command?.focus({preventScroll:true});
        }
      }
    }
    if(App.modalRefresh&&!$("#scrim").hidden)App.modalRefresh();
  });
};
App.render = function(){
  if(App.posStartup==="core")return;
  App.captureWorkspaceDefaults?.();
  clearTimeout(filtT);
  const openingSearch=App.posStartup==="search";
  if(openingSearch)App.ui.view="pos";
  else{
    if(!App.navAllowed(App.ui.view)){App.ui.view=App.wsHome?App.wsHome():"dashboard"}
    drawNav();
  }
  const waiting=App.posStartup==="background"&&App.ui.view!=="pos";
  const searchOnly=App.ui.view==="pos"&&(openingSearch||App.posOperationsReady?.()===false);
  const catalogueFailed=App.ui.view==="pos"&&!App.posOpeningLookup&&
    (App.posCatalogueReady?.()===false||searchOnly&&!App.posWarehouse());
  const V=waiting||catalogueFailed?null:searchOnly?App.posSearchView:App.VIEWS[App.ui.view];
  $("#title").textContent=searchOnly?"Касса":App.ws==="service"&&App.ui.view==="stock"?"Запчасти":App.TITLES[App.ui.view]||"";
  App.repairInbox?.render();
  $("#top-acts").innerHTML=V&&V.actions?V.actions():"";App.tidyActs($("#top-acts"));
  const gs=document.querySelector(".top .search");if(gs){const hide=waiting||catalogueFailed||V?.ownSearch;$("#gsearch").disabled=!!hide;gs.style.display=hide?"none":"";if(hide)$("#gresults").hidden=true}
  if(App.ui.view!=="pos")$("#main").classList.remove("t-expanded");
  const sameView=lastView===App.ui.view&&$("#view").dataset.ws===App.ws;
  const mainEl=$("#main"),mainSc=sameView&&mainEl?mainEl.scrollTop:null;
  const ctreeSc=sameView?($("#view .ctree")?.scrollTop||0):0;
  const whSc=sameView?($("#view .whlist")?.scrollTop||0):0;
  const tblLeft=sameView?($("#view .tbl-wrap")?.scrollLeft||0):0;
  const a=document.activeElement,fid=a&&a.id&&$("#view").contains(a)?a.id:null,rawVal=fid&&a.value!==undefined?a.value:null;
  let pos0=null,pos1=null;try{if(fid){pos0=a.selectionStart;pos1=a.selectionEnd}}catch(e){}
  const reopenPosPick=!waiting&&App.ui.view==="pos"&&sameView&&fid==="posQ"&&$("#posPick")?.hidden===false;
  const reopenCustPick=!waiting&&App.ui.view==="pos"&&sameView&&fid==="posCustQ"&&$("#posCustPick")?.hidden===false;
  const dirty={};if(sameView)$("#view").querySelectorAll("[data-dirty]").forEach(el=>{dirty[el.id]=el.type==="checkbox"?el.checked:el.value});
  const opened=sameView?[...$("#view").querySelectorAll("details[id]")].map(d=>[d.id,d.open]):[];
  const expanded=sameView?$("#view .filter-toggle[aria-expanded=true]")?.id:null;
  lastView=App.ui.view;const viewEl=$("#view");viewEl.dataset.view = App.ui.view || "";
  viewEl.dataset.ws=App.ws;
  if(rowMenu&&viewEl.contains(rowMenu.trigger))closeRowMenu();
  hideHint();
  viewEl.innerHTML=catalogueFailed?'<div class="card empty" role="status">Не удалось загрузить каталог кассы.</div>':waiting?'<div class="card empty" role="status">Загружаем данные раздела…</div>':V?V.render():"";
  placeToast();
  if(App.stackTables)App.stackTables(viewEl);
  App.tabObserver?.disconnect();
  if(["finance","analytics"].includes(App.ui.view)){
    const strip=viewEl.querySelector(".tabs");
    if(strip){
      const wrap=document.createElement("div");
      wrap.className="tab-strip";
      strip.before(wrap);
      strip.classList.add("tabs-scroll");
      const arrow=(name,label,direction)=>{
        const b=document.createElement("button");
        b.type="button";b.ariaLabel=label;b.innerHTML=App.ico(name,"sm");
        b.onclick=()=>strip.scrollBy({left:direction*strip.clientWidth*.8,behavior:"smooth"});
        return b;
      };
      wrap.append(arrow("previous","Вкладки влево",-1),strip,arrow("next","Вкладки вправо",1));
      const update=()=>{
        wrap.classList.toggle("fits",strip.scrollWidth<=wrap.clientWidth+1);
        wrap.firstChild.disabled=strip.scrollLeft<1;
        wrap.lastChild.disabled=strip.scrollLeft+strip.clientWidth>=strip.scrollWidth-1;
      };
      strip.onscroll=update;
      App.tabObserver=new ResizeObserver(update);
      App.tabObserver.observe(wrap);
      App.tabObserver.observe(strip);
      update();
    }
  }
  if(App.noBreakPhones)App.noBreakPhones(viewEl);
  if(ctreeSc){const nc=$("#view .ctree");if(nc)nc.scrollTop=ctreeSc}
  if(whSc){const nw=$("#view .whlist");if(nw)nw.scrollTop=whSc}
  if(tblLeft){const nt=$("#view .tbl-wrap");if(nt)nt.scrollLeft=tblLeft}
  // Reveal active sections without scrolling the whole document on a refresh.
  if(App.ui.view!=="pos"){
    for(const tab of viewEl.querySelectorAll(".tabs .tab.on")){
      const strip=tab.parentElement;
      if(strip.scrollWidth<=strip.clientWidth)continue;
      const rect=tab.getBoundingClientRect(),frame=strip.getBoundingClientRect();
      if(rect.left<frame.left||rect.right>frame.right)
        strip.scrollLeft+=rect.left-frame.left-(frame.width-rect.width)/2;
    }
  }
  opened.forEach(([id,o])=>{const d=document.getElementById(id);if(d)d.open=o});
  if(expanded)document.getElementById(expanded)?.setAttribute("aria-expanded","true");
  Object.keys(dirty).forEach(k=>{const el=document.getElementById(k);if(el){if(el.type==="checkbox")el.checked=dirty[k];else el.value=dirty[k];el.dataset.dirty="1"}});
  if(fid){
    const n=document.getElementById(fid);
    if(n){
      if(rawVal===null){}else if(n.type==="number"&&rawVal===""&&!n.dataset.cart)n.value="";
      n.focus({preventScroll:true});
      try{if(pos0!=null)n.setSelectionRange(pos0,pos1??pos0)}catch(e){}
    }
  }
  if(V&&V.after)V.after();
  App.syncBack?.();
  if(mainSc!=null&&mainEl)mainEl.scrollTop=mainSc;
  if(reopenPosPick)$("#posQ")?.dispatchEvent(new Event("input"));
  if(reopenCustPick){const cp=$("#posCustPick");if(cp&&cp.children.length)cp.hidden=false}
};
App.route = function(){
  if(App.posStartup==="core"||App.posStartup==="search")return;
  const h=location.hash.slice(1);
  if(h){
    const target=App.workspaceFor?.(h);
    if(target&&target!==App.ws)return App.changeWorkspace(target,h,{replace:true});
  }
  const prev=App.ui.view;
  App.ui.view=App.navAllowed(h)?h:(App.wsHome?.()||"dashboard");
  if(prev!==App.ui.view||$("#view").dataset.ws!==App.ws){
    if(prev==="repairs")App.ui.rdMode="list";
    const search=$("#gsearch"),results=$("#gresults");
    if(search)search.value="";
    if(results)results.hidden=true;
    for(const key of ["posSearch","helpQ","q"])if(App.ui[key])App.ui[key]="";
  }
  const loading=App.loadViewData?.(App.ui.view);
  App.render();
  $("#main").scrollTop=0;
  App.menuSet(false);
  return loading;
};

/* ---------- модальные окна ---------- */
App.modalRefresh=null;
let modalOpener=null;
const focusVisible=el=>el?.isConnected&&!el.matches(":disabled")&&el.getClientRects().length>0&&getComputedStyle(el).visibility==="visible";
const modalStops=m=>[...m.querySelectorAll('a[href],button,input,select,textarea,summary,iframe,[tabindex],[contenteditable="true"]')]
  .filter(el=>el.tabIndex>=0&&focusVisible(el));
function restoreModalFocus(){
  const saved=modalOpener;modalOpener=null;
  if(saved?.el&&saved.view===App.ui.view){
    let target=saved.el;
    if(!target.isConnected){
      target=target.id?document.getElementById(target.id):null;
      if(!target&&saved.el.dataset.act){
        const {act,id}=saved.el.dataset;
        const matches=[...$(".app").querySelectorAll("[data-act]")].filter(el=>el.dataset.act===act&&el.dataset.id===id&&focusVisible(el));
        if(matches.length===1)target=matches[0];
      }
    }
    if(target!==document.body&&focusVisible(target)){target.focus({preventScroll:true});return}
  }
  $("#main").focus({preventScroll:true});
}
let drawerStart=null;
document.addEventListener("touchstart",e=>{
  const head=e.target.closest(".workflow-drawer .m-h");
  drawerStart=head&&!e.target.closest("button,input,textarea")&&!head.closest(".modal").scrollTop?e.touches[0]:null;
},{passive:true});
document.addEventListener("touchend",e=>{
  const start=drawerStart;drawerStart=null;
  if(!start||!matchMedia("(max-width:767px)").matches)return;
  const end=e.changedTouches[0];
  if(end.clientY-start.clientY>90&&Math.abs(end.clientX-start.clientX)<50)App.closeModal();
},{passive:true});
// Let a tall heading scroll away instead of covering the fields below it.
function fitHeading(head){
  head.classList.toggle("tall-heading",head.offsetHeight>160);
}
const headingObserver=typeof ResizeObserver==="undefined"?null:new ResizeObserver(entries=>{
  for(const {target} of entries)if(target.isConnected)fitHeading(target);
});
function watchHeading(modal){
  headingObserver?.disconnect();
  const head=modal.querySelector(":scope > .m-h");
  if(head){fitHeading(head);headingObserver?.observe(head)}
}
App.openModal = function(html,{wide=false,refresh=null,drawer=false,opener=document.activeElement}={}){
  const m=$("#modal"),scrim=$("#scrim");
  if(rowMenu?.pop.contains(opener))opener=rowMenu.trigger;
  closeRowMenu();hideHint();
  if(scrim.hidden&&opener?.closest?.("#rail")&&$("#rail").matches(".open,.rail-peek")){
    App.menuSet(false);
    opener=$(".top .menu-btn");
  }
  if(scrim.hidden){
    modalOpener={el:opener,view:App.ui.view};
    // Уведомление о предыдущей операции не должно перекрывать кнопки нового окна.
    const toast=$("#toast");
    if(toast&&!toast.hidden){clearTimeout(App.toast.t);toast.hidden=true;document.body.append(toast)}
  }
  m.className="modal"+(wide?" wide":"")+(drawer&&App.workflowPilot?.()?" workflow-drawer":"");m.innerHTML=html;if(App.stackTables)App.stackTables(m);if(App.noBreakPhones)App.noBreakPhones(m);scrim.hidden=false;App.modalRefresh=refresh;
  m.scrollTop=0;
  $(".app").inert=true;document.body.classList.add("modal-open");
  placeToast();
  watchHeading(m);
  const stops=modalStops(m);
  const firstField=!refresh&&stops.find(el=>el.matches('input:not([type="checkbox"],[type="file"]),select,textarea'));
  // A notes field below the checklist must not jump past the inspection steps.
  const visibleEnd=m.querySelector(":scope > .acts:last-child")?.getBoundingClientRect().top??Infinity;
  const inView=firstField&&firstField.getBoundingClientRect().bottom<=Math.min(visibleEnd,m.getBoundingClientRect().bottom);
  (inView?firstField:stops[0]||m).focus({preventScroll:true});
};
// Once a write succeeds, a failed refresh must not invite a second submission.
App.saveModal=async(btn,write,cols,message,onSaved)=>{
  const modal=$("#modal");
  if(!modal.contains(btn)||btn.disabled||modal.hasAttribute("aria-busy"))return;
  const text=btn.textContent;
  btn.disabled=true;btn.textContent="Сохраняем…";
  modal.inert=true;modal.setAttribute("aria-busy","true");
  let refreshed=false,result;
  try{
    result=await write();
    try{refreshed=await App.reload(cols,{render:false})!==false}
    catch(e){console.warn("Не удалось обновить данные после записи",e)}
  }finally{
    modal.inert=false;modal.removeAttribute("aria-busy");
    btn.disabled=false;btn.textContent=text;
  }
  onSaved?.();
  if(modal.contains(btn))App.closeModal();
  App.render();App.toast((typeof message==="function"?message(result):message)+(refreshed?"":". Данные не обновились. Обновите страницу"));
};
App.closeModal = ()=>{
  if($("#modal").hasAttribute("aria-busy"))return;
  const scrim=$("#scrim"),wasOpen=!scrim.hidden;
  if(rowMenu&&scrim.contains(rowMenu.trigger))closeRowMenu();
  hideHint();
  headingObserver?.disconnect();
  scrim.hidden=true;$("#modal").innerHTML="";App.modalRefresh=null;
  $(".app").inert=false;document.body.classList.remove("modal-open");
  if(wasOpen){placeToast();restoreModalFocus()}
};
/* перерисовка окна без потери введённых значений */
App.redrawModal = function(html,after){
  const m=$("#modal"),keep={};
  m.querySelectorAll("input,select,textarea").forEach(el=>{if(el.id&&el.dataset.live!=="1")keep[el.id]=el.type==="checkbox"?el.checked:el.value});
  const f=document.activeElement&&document.activeElement.id,sc=m.scrollTop;
  m.innerHTML=html;if(App.stackTables)App.stackTables(m);if(App.noBreakPhones)App.noBreakPhones(m);
  Object.keys(keep).forEach(k=>{const el=document.getElementById(k);if(el&&el.dataset.live!=="1"){if(el.type==="checkbox")el.checked=keep[k];else el.value=keep[k]}});
  if(f){const el=document.getElementById(f);if(el)el.focus()}
  watchHeading(m);
  m.scrollTop=sc;if(after)after();
};
App.head = (t,extra="")=>`<div class="m-h"><h2 id="modalTitle">${t}</h2>${extra}<button class="btn ghost" data-act="close" aria-label="Закрыть">${App.ico("x","sm")}</button></div>`;
/* линейные иконки: один набор, одна толщина линии; цвет — от текста */
App.ICO={
  inbound:'<path d="M18 6 6 18M6 8v10h10"/>',
  outbound:'<path d="M6 18 18 6M8 6h10v10"/>',
  undo:'<path d="M9 5 3 11l6 6M3 11h12a6 6 0 0 1 6 6v2"/>',
  refresh:'<path d="M20 4v6h-6M4 20v-6h6M4 9a8 8 0 0 1 15-2l1 3M20 15a8 8 0 0 1-15 2l-1-3"/>',
  down:'<path d="M12 3v14m-6-6 6 6 6-6M4 21h16"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  minus:'<path d="M5 12h14"/>',
  previous:'<path d="m15 6-6 6 6 6"/>',
  next:'<path d="m9 6 6 6-6 6"/>',
  receipt:'<path d="M5 3v18l2.5-1.5L10 21l2-1.5 2 1.5 2.5-1.5L19 21V3l-2.5 1.5L14 3l-2 1.5L10 3 7.5 4.5z"/><path d="M9 9h6M9 13h6"/>',
  bank:'<path d="M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-6 10 6z"/>',
  cash:'<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
  card:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
  wallet:'<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M21 11h-5a2 2 0 0 0 0 4h5z"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  file:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  cart:'<circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 8H6"/>',
  printer:'<path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7"/>',
  eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  message:'<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  x:'<path d="M18 6 6 18M6 6l12 12"/>',
  pencil:'<path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/>',
  more:'<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
  copy:'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2"/>',
  tag:'<path d="M3 3h9l9 9-9 9-9-9z"/><circle cx="8" cy="8" r="1.3"/>',
  photo:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m4 18 5-5 3 3 4-5 5 6"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7"/>',
  link:'<path d="m10 14 4-4M7 12l-2 2a4 4 0 0 0 6 6l3-3m3-5 2-2a4 4 0 0 0-6-6l-3 3"/>',
  swap:'<path d="M16 3l4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  alert:'<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'};
App.ico=(k,cls="")=>`<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${App.ICO[k]||""}</svg>`;
App.fld = (id,label,input,cls="")=>`<div class="fld field-entry ${cls}"><label for="${id}">${label}</label>${input}</div>`;
/* выдача наличных из кассы: в ящике должно хватать денег. Возвращает текст ошибки или "" */
App.drawerShort=(amount,pointId)=>{const sh=App.openShift(pointId);if(!sh)return "Наличные выдаются только при открытой смене";const have=App.shiftTotals(sh).expectedCash;
  return num(amount)>have+0.004?"В кассе только "+App.money(have)+" наличными — выберите другой способ или сделайте внесение":""};
/* подсказка у полей предоплаты: деньги принимаются только при открытой смене */
App.shiftNote = ()=>App.point()&&!App.openShift()?`<small class="muted">Смена закрыта: без предоплаты сохранится, с предоплатой — после открытия смены</small>`:"";
App.inp = (id,v="",type="text",ph="",attrs="")=>`<input id="${id}" type="${type==="money"?"text":type}" value="${esc(v)}" placeholder="${esc(ph)}"${type==="number"?' inputmode="decimal" step="any"':type==="money"?' inputmode="decimal" autocomplete="off" data-money':""} ${attrs}>`;
// Не дописывать цифры к подставленному остатку при первом вводе.
document.addEventListener("focusin",e=>{
  const el=e.target;
  if(el.matches?.('input[data-money]')&&el.value&&!el.readOnly)el.select();
});
App.sel = (id,opts,v="",attrs="")=>`<select id="${id}" ${attrs}>${opts.map(o=>{const [val,lab]=Array.isArray(o)?o:[o,o];return `<option value="${esc(val)}"${String(val)===String(v)?" selected":""}>${esc(lab)}</option>`}).join("")}</select>`;

// Одна панель на раздел. На телефоне сворачиваются только поля после кнопки.
App.filterToggle=(id,conditions,label="Фильтры")=>{
  const count=conditions.filter(Boolean).length;
  return `<button type="button" class="btn filter-toggle" id="${id}" data-act="toggleFilters" aria-expanded="false" aria-label="${esc(label)}${count?`: ${count}`:""}">
    <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>
    ${count?`<b class="num">${count}</b>`:""}</button>`;
};
App.ACT.toggleFilters=(_,btn)=>btn.setAttribute("aria-expanded",String(btn.getAttribute("aria-expanded")!=="true"));
App.area = (id,v="",ph="")=>`<textarea id="${id}" placeholder="${esc(ph)}">${esc(v)}</textarea>`;
App.chk = (id,label,on,disabled=false)=>`<label class="chk"><input type="checkbox" id="${id}" ${on?"checked":""} ${disabled?"disabled":""}> ${label}</label>`;
App.whOpts = ()=>App.whs().filter(w=>!App.singleShop?.()||!App.reserveWh(w.id)).map(w=>[w.id,w.name]);
App.catOpts = (withEmpty=true,skip)=>{const out=withEmpty?[["","Без категории"]]:[];const walk=(pid,lvl)=>App.catChildren(pid).forEach(c=>{if(skip&&skip.has(c.id))return;out.push([c.id,"\u00a0\u00a0".repeat(lvl*2)+(lvl?"└ ":"")+c.name]);walk(c.id,lvl+1)});walk("",0);return out};
App.statusPill = s=>{const x=App.RS[s]||{label:s,cls:"mute"};return `<span class="pill ${x.cls}">${esc(x.label)}</span>`};
App.payLabel = m=>App.PAYALL[m]||m||"—";
App.paysText = pays=>(pays||[]).filter(p=>num(p.amount)).map(p=>App.payLabel(p.method)+" "+money(p.amount)).join(" + ");
App.confirm2 = function(el,text,until=performance.now()+4000){
  if(el.dataset.sure){el.resetConfirmation?.();return true}
  el.dataset.sure="1";
  const label=el.querySelector?.(".row-caption")||el,original=label.textContent;
  label.textContent=text||"Нажмите ещё раз для подтверждения";
  if(label!==el){
    el.confirmation={text,until};
    el.removeAttribute("aria-label");
    el.resetConfirmation=()=>{
      clearTimeout(timer);delete el.dataset.sure;delete el.resetConfirmation;delete el.confirmation;
      label.textContent=original;el.setAttribute("aria-label",el.dataset.hint);
    };
    const timer=setTimeout(el.resetConfirmation,Math.max(0,until-performance.now()));
    return false;
  }
  el.resetConfirmation=()=>{
    clearTimeout(timer);
    delete el.dataset.sure;
    delete el.resetConfirmation;
    el.textContent=original;
  };
  const timer=setTimeout(el.resetConfirmation,Math.max(0,until-performance.now()));
  return false;
};

App.textModal = function(title,text,hint,pr){
  App.openModal(App.head(esc(title))+(hint?`<p class="muted">${esc(hint)}</p>`:"")+`<pre class="receipt" id="copytext">${esc(text)}</pre><div class="acts">${pr?`<button class="btn" data-act="${esc(pr[0])}" data-id="${esc(pr[1])}">Печать A4</button>`:""}<button class="btn pri" data-act="copy">Скопировать</button></div>`);
};
App.ACT.copy = async ()=>{const t=$("#copytext").textContent;try{await navigator.clipboard.writeText(t);App.toast("Скопировано")}catch(e){const r=document.createRange();r.selectNodeContents($("#copytext"));const s=getSelection();s.removeAllRanges();s.addRange(r);App.toast("Текст выделен: нажмите Ctrl+C")}};
App.ACT.close = App.closeModal;
// Mobile keyboards can shrink the visual viewport without changing 100dvh.
if(window.visualViewport){
  const viewport=window.visualViewport;
  function resizeDialog(){
    const scrim=$("#scrim"),scaled=viewport.scale!==1;
    document.documentElement.style.setProperty("--dialog-height",scaled?"100dvh":viewport.height+"px");
    scrim.classList.toggle("short-dialog",!scaled&&viewport.height<=510);
    document.documentElement.style.setProperty("--dialog-top",scaled?"0px":viewport.offsetTop+"px");
    const field=document.activeElement;
    if(!scaled&&field?.closest("#scrim:not([hidden]),.rd-dialog[open]")&&field.matches("input,textarea,select")){
      requestAnimationFrame(()=>{
        if(document.activeElement===field)field.scrollIntoView({block:"nearest",inline:"nearest"});
      });
    }
  }
  viewport.addEventListener("resize",resizeDialog);
  viewport.addEventListener("scroll",resizeDialog);
  resizeDialog();
}
App.ACT.nav = v=>{location.hash=v};
/* боковое меню: на телефоне — выдвижной drawer с затемнением, на ПК — автоскрытие и появление при наведении мыши */
const isDesktopRail=()=>matchMedia("(min-width:761px)").matches;
function syncRailPinBtn(){
  const b=document.getElementById("railPinBtn");if(!b)return;
  const pinned=document.documentElement.dataset.rail==="pinned";
  b.setAttribute("aria-pressed",String(pinned));
  b.title=b.ariaLabel=pinned?"Скрывать боковое меню автоматически":"Закрепить боковое меню";
}
App.ACT.railPin = ()=>{
  const next=document.documentElement.dataset.rail!=="pinned";
  if(next)document.documentElement.dataset.rail="pinned";
  else delete document.documentElement.dataset.rail;
  try{if(next)localStorage.setItem("icase_rail_pin","1");else localStorage.removeItem("icase_rail_pin")}catch(e){}
  App.menuSet(false);
  if(!next)document.getElementById("railPinBtn")?.blur();
  syncRailPinBtn();
};
App.menuSet = on=>{const r=$("#rail");if(!r)return;
  const desk=isDesktopRail();
  document.querySelectorAll('[data-act=menu][aria-controls="rail"]').forEach(btn=>btn.setAttribute("aria-expanded",String(on)));
  r.classList.toggle("open",on);
  if(!on){
    r.classList.remove("rail-peek");
    if(r.contains(document.activeElement)&&(!desk||document.documentElement.dataset.rail!=="pinned"))
      ([...document.querySelectorAll('[data-act=menu][aria-controls=rail]')].find(btn=>btn.getClientRects().length))?.focus({preventScroll:true});
  }
  let d=document.getElementById("railDim");
  if(!d){d=document.createElement("div");d.id="railDim";d.className="rail-dim";d.addEventListener("click",()=>App.menuSet(false));document.body.appendChild(d)}
  d.classList.toggle("on",on&&(!desk||document.documentElement.dataset.rail!=="pinned"));
  document.body.classList.toggle("menu-open",!desk&&on);
};
App.ACT.menu = ()=>{
  const rail=$("#rail");if(!rail)return;
  if($("#main").classList.contains("t-expanded")){
    App.ACT.tExpand();
    if(isDesktopRail()&&document.documentElement.dataset.rail==="pinned")return;
    return App.menuSet(true);
  }
  App.menuSet(!rail.classList.contains("open"));
};
document.addEventListener("click",e=>{const r=$("#rail");if(!r)return;
  if(App.ui.view==="pos"&&e.target.closest('#navlist a[href="#help"]'))App.ui.helpId="pos";
  // Keep contextual #stock links (e.g. service parts) intact outside the main menu.
  const link=e.target.closest("#navlist a.nav");
  if(link&&App.singleShop?.()&&!App.restoredPos&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey){
    const view=link.hash.slice(1),target=App.menuWorkspace(view);
    if(target&&target!==App.ws){
      e.preventDefault();
      App.menuSet(false);
      return App.changeWorkspace(target,view);
    }
  }
  if(App.ui.view==="repairs"&&e.target.closest('#navlist a[href="#repairs"]')&&!e.metaKey&&!e.ctrlKey){
    e.preventDefault();
    App.menuSet(false);
    App.ACT.repView("list");
    $("#main").scrollTop=0;
    return;
  }
  if((r.classList.contains("open")||r.classList.contains("rail-peek"))&&e.target.closest("#rail a[href],#who .shift,#rail .pos-rail button"))App.menuSet(false);
  else if(isDesktopRail()&&r.classList.contains("open")&&!e.target.closest("#rail,.menu-btn"))App.menuSet(false);
});
document.addEventListener("keydown",e=>{const r=$("#rail");if(e.key==="Escape"&&r&&(r.classList.contains("open")||r.classList.contains("rail-peek")))App.menuSet(false)});
(()=>{
  let x0=null,hideT=0;
  document.addEventListener("touchstart",e=>{const r=$("#rail");x0=r&&r.classList.contains("open")?e.touches[0].clientX:null},{passive:true});
  document.addEventListener("touchend",e=>{if(x0!=null&&e.changedTouches[0].clientX-x0<-60)App.menuSet(false);x0=null},{passive:true});
  const canHoverRail=()=>isDesktopRail()&&document.documentElement.dataset.rail!=="pinned"&&!document.body.classList.contains("modal-open");
  const showPeek=()=>{const r=$("#rail");if(!r||!canHoverRail())return;clearTimeout(hideT);r.classList.add("rail-peek")};
  const scheduleHide=()=>{clearTimeout(hideT);hideT=setTimeout(()=>{
    const r=$("#rail"),mb=document.querySelector(".top .menu-btn");
    if(!r)return;
    if(r.classList.contains("open")||r.matches(":hover")||(mb&&mb.matches(":hover"))||document.activeElement?.id==="pointSel")return;
    r.classList.remove("rail-peek");

  },170)};
  document.addEventListener("mousemove",e=>{
    if(!canHoverRail())return;
    if(e.clientX<=10)showPeek();
    else{
      const r=$("#rail");
      if(r&&(r.classList.contains("rail-peek")||r.classList.contains("open"))&&e.clientX>252&&!e.target?.closest?.("#rail,.menu-btn"))scheduleHide();
    }
  },{passive:true});
  const bindHover=()=>{
    syncRailPinBtn();
    const r=$("#rail"),mb=document.querySelector(".top .menu-btn");
    // При закрытии анимация может снова вызвать mouseenter под неподвижной мышью.
    if(r){r.addEventListener("mouseenter",e=>{if(e.clientX<=10)showPeek();else clearTimeout(hideT)});r.addEventListener("mouseleave",scheduleHide)}
    // Only the edge opens on hover. Keep the menu button under the pointer until click.
    if(mb)mb.addEventListener("mouseleave",scheduleHide);
  };
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bindHover,{once:true});
  else bindHover();
})();

/* ---------- поле клиента с поиском по телефону ---------- */
App.customerFields = function(prefix,c){
  return App.fld(prefix+"Phone","Телефон клиента",App.inp(prefix+"Phone",c?c.phone:"","tel","+7 9__ ___-__-__",'autocomplete="off"'))+
    App.fld(prefix+"Name","Имя",App.inp(prefix+"Name",c?c.name:"","text","Как обращаться"))+
    `<div class="fld full"><span class="hint" id="${prefix}Hint"></span></div>`;
};
// Do not carry personal data across customers. Phone formatting alone is not a switch.
App.contactLookup = function(ph,fields){
  let key=App.validPhone(ph.value)?App.phoneKey(ph.value):"";
  return ()=>{
    const next=App.validPhone(ph.value)?App.phoneKey(ph.value):"";
    if(key&&next!==key){
      for(const id of fields){
        const el=document.getElementById(id);
        if(el)el.value="";
      }
    }
    key=next;
    return App.findCustomerByPhone(ph.value);
  };
};
App.bindCustomer = function(prefix,onFound){
  const ph=document.getElementById(prefix+"Phone"),nm=document.getElementById(prefix+"Name"),h=document.getElementById(prefix+"Hint");
  if(!ph)return;
  const lookup=App.contactLookup(ph,[prefix+"Name",prefix+"Email"]);
  const upd=()=>{const c=lookup();
    if(c){const sales=S.sales.filter(s=>s.customerId===c.id).length,reps=App.ui.view==="pos"?null:S.repairs.filter(r=>App.canViewRepair?.(r)&&r.customerId===c.id).length;
      if(h){h.innerHTML=(c.blacklisted?'<span class="pill bad">Чёрный список</span> '+esc(c.blackReason||"")+" · ":"")+"В базе: <b>"+esc(c.name)+"</b> · покупок "+sales+(reps===null?"":", ремонтов "+reps)+(num(c.discount)?" · скидка "+num(c.discount)+"%":"")+((c.tags||[]).length?" · "+esc(c.tags.join(", ")):"");
        h.className="hint "+(c.blacklisted?"bad":"ok")}
      if(nm&&!nm.value)nm.value=c.name}
    else if(h){h.textContent=App.phoneKey(ph.value).length===10?"Новый клиент: добавится в базу":"";h.className="hint"}
    if(onFound)onFound(c)};
  ph.addEventListener("input",upd);if(ph.value)upd();
};

/* ---------- закрытие открытых выпадающих списков при клике вне поля ---------- */
document.addEventListener("pointerdown",e=>{
  document.querySelectorAll(".pick:not([hidden]),.cpick-list:not([hidden]),.combo-list:not([hidden])").forEach(b=>{
    if(b.id==="mPick"||b.closest("#impMap"))return;
    const wrap=b.closest(".fld,.pos-search-field,.pos-customer-search,.scanbar,.cpick")||b.parentElement;
    if(wrap&&!wrap.contains(e.target))b.hidden=true;
  });
});

// Escape on a focused suggestion belongs to the picker, not the parent dialog.
function dismissOptions(box,input){
  box.addEventListener("keydown",e=>{
    if(e.key!=="Escape"||box.hidden)return;
    e.preventDefault();e.stopPropagation();
    input.focus();
    box.hidden=true;
  });
}

/* ---------- универсальный комбобокс со стрелкой (замена нестабильного <datalist>) ---------- */
App.comboPicker = function(inputId,getItems,{onPick,limit=25}={}){
  const q=document.getElementById(inputId);if(!q||q.disabled||q.dataset.comboBound)return;
  q.dataset.comboBound="1";q.classList.add("combo-inp");q.setAttribute("autocomplete","off");
  const host=q.closest(".fld")||q.parentElement;
  let box=host.querySelector(":scope > .combo-list");
  if(!box){box=document.createElement("div");box.className="pick combo-list";box.setAttribute("role","listbox");box.hidden=true;q.insertAdjacentElement("afterend",box)}
  box.setAttribute("aria-label",q.labels?.[0]?.textContent.trim()||q.getAttribute("aria-label")||"Подсказки");
  dismissOptions(box,q);
  let shown=[],openedAt=0,suppressInput=false;
  const norm=raw=>(Array.isArray(raw)?raw:[]).map(x=>typeof x==="string"?{value:x,label:x,sub:""}:{value:String(x.value??x.label??""),label:String(x.label??x.value??""),sub:String(x.sub||""),raw:x}).filter(x=>x.value);
  const draw=(showAll=false)=>{
    const wasHidden=box.hidden;
    const all=norm(typeof getItems==="function"?getItems():getItems);
    const v=q.value.trim().toLowerCase();
    const words=v?v.split(/\s+/):[];
    const matches=(showAll||!words.length)?all:all.filter(it=>{const hay=(it.label+" "+it.sub).toLowerCase();return words.every(w=>hay.includes(w))});
    shown=(!matches.length&&showAll?all:matches).slice(0,limit);
    if(!shown.length){box.hidden=true;return}
    box.dataset.all=showAll?"1":"0";
    box.innerHTML=shown.map((it,i)=>`<button type="button" role="option" data-combo-idx="${i}"><span>${esc(it.label)}${it.sub?`<small> · ${esc(it.sub)}</small>`:""}</span></button>`).join("");
    box.hidden=false;
    if(wasHidden)openedAt=Date.now();
  };
  q.addEventListener("focus",()=>draw(true));
  q.addEventListener("click",e=>{
    const rect=q.getBoundingClientRect(),arrowTap=rect.width>0&&(rect.right-e.clientX<=44);
    if(arrowTap&&!box.hidden&&box.dataset.all==="1"&&Date.now()-openedAt>180){box.hidden=true;return}
    draw(arrowTap||!q.value.trim());
  });
  q.addEventListener("input",()=>{if(!suppressInput)draw(false)});
  q.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!box.hidden){e.preventDefault();e.stopPropagation();box.hidden=true;return}
    if(e.key==="ArrowDown"&&box.hidden){e.preventDefault();draw(true)}
  });
  box.addEventListener("pointerdown",()=>{box._picking=true;setTimeout(()=>{box._picking=false},400)});
  box.addEventListener("mousedown",e=>{if(e.target.closest("[data-combo-idx]"))e.preventDefault()});
  box.addEventListener("click",e=>{
    const b=e.target.closest("[data-combo-idx]");if(!b)return;
    e.preventDefault();e.stopPropagation();
    const it=shown[+b.dataset.comboIdx];if(!it)return;
    q.value=it.value;q.focus({preventScroll:true});box.hidden=true;
    if(onPick)onPick(it.raw||it);
    suppressInput=true;
    try{
      q.dispatchEvent(new Event("input",{bubbles:true}));
      q.dispatchEvent(new Event("change",{bubbles:true}));
    }finally{suppressInput=false}
  });
};

/* ---------- выбор товара (поиск + сканер + начальный список) ---------- */
App.pickerMatches=(text,wh,inStock=false,accept=null,free=false)=>{
  const qty=p=>free?App.freeQty(p,wh):wh?App.qtyIn(p,wh):App.retailQty(p);
  return App.searchProducts(text,{wh,inStock,limit:12,accept,free}).map((p,i)=>[p,i])
    .sort((a,b)=>(qty(b[0])>0)-(qty(a[0])>0)||a[1]-b[1]).slice(0,10).map(x=>x[0]);
};
App.productPicker = function(inputId,boxId,{wh=null,allowCreate=false,inStock=false,onPick,filterProduct=null,partsOnly=false,showCost=false,lookup,services,showInitial=inputId!=="posQ"}={}){
  const q=document.getElementById(inputId),box=document.getElementById(boxId);if(!q||!box)return;
  const warehouseId=()=>typeof wh==="function"?wh():wh;
  const free=inputId==='posQ'||inputId==='shQ'||inputId==='poQ'&&!App.isServiceWarehouse(warehouseId());
  const quantity=(p,id)=>free?App.freeQty(p,id):id?App.qtyIn(p,id):App.retailQty(p);
  const accept=partsOnly?p=>App.servicePart(p,warehouseId())&&(!filterProduct||filterProduct(p)):filterProduct||App.retailProduct;
  if(allowCreate&&App.can("stock")&&!inStock){
    const part=App.isServiceWarehouse(warehouseId());
    const panel=document.createElement("details");
    panel.id="quickProduct";
    panel.className="full";
    panel.innerHTML=`<summary class="linkbtn">+ ${part?"Новая запчасть":"Добавить вручную"}</summary>
      <div class="quick-fields"><label for="quickName">${part?"Название запчасти":"Название товара"}</label>
      <input id="quickName" maxlength="180" autocomplete="off" placeholder="${part?"Дисплей OLED":"Модель, память и цвет"}">
      ${part?"":'<label class="chk"><input id="quickSerial" type="checkbox" checked> Поштучный учёт по IMEI или S/N</label>'}
      <small>Карточка сохранится сразу, без публикации. Остатки изменятся после прихода.</small>
      <button type="button" class="btn" id="quickCreate">Создать и добавить</button>
      <small role="alert"></small></div>`;
    q.parentElement.after(panel);
    const field=panel.querySelector("#quickName"),btn=panel.querySelector("button"),error=panel.querySelector("[role=alert]");
    panel.ontoggle=()=>{
      if(panel.open){if(!field.value)field.value=q.value.trim().slice(0,180);field.focus();panel.scrollIntoView({block:"center"})}
    };
    btn.onclick=async()=>{
      if(btn.disabled||!panel.isConnected||!App.can("stock"))return;
      const name=field.value.trim().replace(/\s+/g," "),serial=!!panel.querySelector("#quickSerial")?.checked;
      if(!name){field.focus();error.textContent="Введите название";return}
      const matches=S.products.filter(p=>!p.archived&&(p.condition||"Новый")==="Новый"&&p.name.trim().replace(/\s+/g," ").toLowerCase()===name.toLowerCase());
      if(matches.length){
        if(matches.length===1&&!!matches[0].trackSerial===serial&&accept(matches[0]))return onPick(matches[0]);
        error.textContent="Название уже занято. Уточните модель или выберите товар в поиске.";return;
      }
      btn.disabled=true;field.disabled=true;error.textContent="";
      const toggle=panel.querySelector("#quickSerial");if(toggle)toggle.disabled=true;
      try{
        const product=await App.api.insertAndCache("products",{name,condition:"Новый",track_serial:serial,price:0,on_site:false,on_avito:false});
        if(!panel.isConnected)return App.toast("Карточка создана. Добавьте её из каталога");
        onPick(product);
      }catch(e){error.textContent=e.message||"Не удалось создать товар. Повторите попытку."}
      finally{btn.disabled=false;field.disabled=false;if(toggle)toggle.disabled=false}
    };
  }
  const pos=inputId==='posQ'&&!lookup;
  const posUnits=raw=>{
    const code=raw.trim().toLowerCase();
    return code?S.units.filter(u=>[u.imei,u.imei2,u.serialNo].some(v=>v&&String(v).toLowerCase()===code)):[];
  };
  const ambiguous='Код совпадает у нескольких устройств. Уточните IMEI или серийный номер.';
  if(showInitial&&!lookup&&!q.disabled)q.classList.add("combo-inp");
  let lastList=[],openedAt=0;
  const paint=(list,details,warehouse,extras=[])=>{
    const wasHidden=box.hidden;
    lastList=list;
    const products=list.map(p=>{const {here,other,category,unit}=details(p);
      const cart=pos?(App.pos?.cart||[]).filter(i=>i.productId===p.id):[];
      const added=cart.reduce((a,i)=>a+num(i.qty),0),left=Math.max(0,here-added);
      const reason=unit?(cart.some(i=>i.unitId===unit.id)?'Уже в чеке':App.posCart?.unitIssue({productId:p.id,unitId:unit.id},warehouse)):'';
      const availability=reason|| (added?`в чеке: ${added} шт. · можно добавить: ${left} шт`:(warehouse?'в наличии: ':'всего: ')+here+' шт'+(other?' · есть: '+esc(other):''));
      const price=unit&&App.unitPrice?App.unitPrice(unit,p):showCost?p.cost:p.price;
      const result=`<span>${esc(p.name)}<small> · ${esc(category)}${p.serial?" · "+esc(p.serial):""} · ${availability}</small></span><b>${money(price)}</b>`;
      const cls=(reason||left<=0)&&!p.serviceKind?"zero":"";
      return onPick?`<button type="button" data-pick="${esc(p.id)}" class="${cls}">${result}</button>`:`<div class="pick-result ${cls}">${result}</div>`}).join("");
    const jobs=extras.map(s=>`<button type="button" data-pick-service="${esc(s.id)}"><span>${esc(s.name)}<small> · Услуга</small></span><b>${money(s.price)}</b></button>`).join("");
    box.innerHTML=products+jobs||'<div class="empty">Не найдено'+(inStock?" в наличии":"")+'</div>';
    if(pos)box.scrollTop=0;
    box.hidden=false;
    if(wasHidden)openedAt=Date.now()};
  let timer,request=0,pending;
  const draw=(allowEmpty=false)=>{
    clearTimeout(timer);
    pending?.abort();
    const current=++request,s=q.value.trim();
    if(!s){
      if(allowEmpty&&showInitial&&!lookup){
        const whv=typeof wh==="function"?wh():wh;
        const hereOf=p=>quantity(p,whv);
        const init=S.products.filter(p=>!p.archived&&(!accept||accept(p))&&(!inStock||hereOf(p)>0))
          .sort((a,b)=>(hereOf(b)>0)-(hereOf(a)>0)||App.coll(a.name,b.name)).slice(0,12);
        if(init.length){paint(init,p=>({here:hereOf(p),other:!partsOnly&&whv&&hereOf(p)<=0?App.whereElse(p,whv):"",category:partsOnly||App.isServiceWarehouse(whv)?App.serviceStock.categoryName(p):App.catName(p)}),whv);return}
      }
      box.hidden=true;return;
    }
    if(lookup){
      box.innerHTML='<div class="empty" role="status">Ищем товар…</div>';
      box.hidden=false;
      const show=()=>q.isConnected&&current===request&&!box.hidden;
      timer=setTimeout(async()=>{
        if(!show())return;
        const controller=pending=new AbortController();
        try{
          const list=await lookup(s,controller.signal);
          if(!show())return;
          if(list===null){box.innerHTML='<div class="empty" role="status">Загружаем каталог кассы…</div>';return}
          paint(list,p=>({here:p.qty,other:p.other,category:p.category}),true);
        }catch(e){
          if(!show())return;
          box.innerHTML='<div class="empty">Поиск не ответил. <button type="button" class="btn sm">Повторить поиск</button></div>';
          box.querySelector("button").addEventListener("click",()=>{q.focus();draw()});
        }finally{
          if(pending===controller)pending=null;
        }
      },120);
      return;
    }
    const whv=typeof wh==="function"?wh():wh;
    if(pos){
      const units=posUnits(s);
      if(units.length>1){box.innerHTML=`<div class="empty" role="status">${ambiguous}</div>`;box.hidden=false;return}
      if(units.length){
        const unit=units[0],p=App.byId('products',unit.productId);
        return paint(p&&accept(p)?[p]:[],x=>({here:quantity(x,whv),category:App.catName(x),unit:p.trackSerial?unit:null}),whv);
      }
    }
    const hereOf=p=>quantity(p,whv);
    const list=App.pickerMatches(s,whv,inStock,accept,free);
    paint(list,p=>({here:hereOf(p),other:inputId!=='shQ'&&!partsOnly&&whv&&hereOf(p)<=0?App.whereElse(p,whv):"",category:partsOnly||App.isServiceWarehouse(whv)?App.serviceStock.categoryName(p):App.catName(p)}),whv,services?.matches(s));
  };
  q.addEventListener("input",()=>draw(false));
  if(showInitial&&!lookup){
    q.addEventListener("focus",()=>{if(!q.value.trim())draw(true)});
    q.addEventListener("click",e=>{
      const rect=q.getBoundingClientRect(),arrowTap=rect.width>0&&(rect.right-e.clientX<=44);
      if(arrowTap&&!box.hidden&&!q.value.trim()&&Date.now()-openedAt>180){box.hidden=true;return}
      if(!q.value.trim()&&box.hidden)draw(true);
    });
  }
  dismissOptions(box,q);
  q.addEventListener("keydown",e=>{if(e.key==="Escape"&&!box.hidden){e.preventDefault();e.stopPropagation();box.hidden=true}});
  box.addEventListener("pointerdown",()=>{box._picking=true;setTimeout(()=>{box._picking=false},400)});
  box.addEventListener("mousedown",e=>{if(e.target.closest("[data-pick],button"))e.preventDefault()});
  if(!onPick)return;
  const finish=(clicked=false)=>{
    q.value="";box.hidden=true;
    if(!pos)return;
    if(clicked&&matchMedia("(pointer:coarse)").matches)q.blur();
    else q.focus({preventScroll:true});
  };
  q.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();
    if(pos){
      const units=posUnits(q.value);
      if(units.length>1)return App.toast(ambiguous);
      if(units.length){
        const u=units[0],p=App.byId('products',u.productId);
        if(!p||!accept(p))return App.toast('Экземпляр недоступен');
        finish();return onPick(p,u);
      }
    }
    const u=App.findUnit?App.findUnit(q.value):null;const exact=App.findByCode(q.value,accept);
    const matches=exact?[exact]:App.searchProducts(q.value,{wh:warehouseId(),inStock,limit:2,accept});
    const jobs=!exact&&services?services.matches(q.value):[];
    if(jobs.length){
      if(matches.length||jobs.length>1)return App.toast("Выберите позицию из списка");
      finish();return services.pick(jobs[0].id);
    }
    const p=matches.length===1?matches[0]:null;
    if(p){finish();onPick(p,u||null)}else App.toast("Код не найден: уточните поиск")}});
  if(services)box.addEventListener("click",e=>{
    const b=e.target.closest("[data-pick-service]");if(!b)return;
    e.preventDefault();e.stopPropagation();finish(true);services.pick(b.dataset.pickService);
  });
  box.addEventListener("click",e=>{const b=e.target.closest("[data-pick]");if(!b)return;e.preventDefault();e.stopPropagation();
    const raw=q.value.trim();
    if(pos&&posUnits(raw).length>1)return App.toast(ambiguous);
    const u=raw&&App.findUnit?App.findUnit(raw):null;
    const p=App.byId("products",b.dataset.pick)||lastList.find(x=>String(x.id)===b.dataset.pick);
    finish(true);if(p&&(!accept||accept(p)))onPick(p,u&&u.productId===p.id?u:null);if(!pos)q.focus()});
};

App.posSearchIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></svg>';
App.posSearchField=(extra=false,hint="")=>`<div class="pos-search-field">${App.posSearchIcon}<input id="posQ" type="search" autocomplete="off" placeholder="${esc(hint||(extra?"Товар, IMEI, заказ":"Товар / код"))}" value="${esc(App.ui.posSearch||"")}" aria-label="Поиск по названию товара или услуги, штрихкоду или IMEI" title="F2: поиск"><div class="pick" id="posPick" hidden></div></div>`;
App.bindPosSearch=(onPick,services)=>{
  const query=$("#posQ");
  if(!query)return;
  const lookup=App.posOpeningLookup?App.lookupPosProducts:null;
  App.productPicker("posQ","posPick",{wh:App.posWarehouse,lookup,services:lookup?null:services,showInitial:false,onPick:onPick&&((product,unit)=>{
    App.ui.posSearch="";
    query.dispatchEvent(new Event("input"));
    onPick(product,unit);
  })});
  query.addEventListener("input",()=>{App.ui.posSearch=query.value});
  query.closest(".pos-search-field").addEventListener("focusout",e=>{
    const pick=$("#posPick");
    if(pick?._picking)return;
    if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))pick.hidden=true;
  });
  query.addEventListener("focus",()=>{if(query.value)query.dispatchEvent(new Event("input"))});
};
function openingReceipt(){
  if(!App.pos?.cart.length)return "";
  const {posTotals,posMoney}=App.posCart;
  return `<section class="card" id="pos-panel-cart" aria-label="Чек" aria-live="polite">
    <h3>Чек</h3><div class="clist">${App.pos.cart.map(i=>`<div class="cline">
      <b>${esc(i.name)}</b><span>${i.serial?esc(i.serial)+" · ":""}${i.qty} × ${posMoney(i.price)}</span>
    </div>`).join("")}</div>
    <p>Итого <b id="posTotal">${posMoney(posTotals().total)}</b></p>
    ${App.ACT.retryCheckout?'<button type="button" class="btn pri" data-act="retryCheckout">Повторить загрузку оплаты</button>':
      '<small class="muted">Загружаем оплату…</small>'}</section>`;
}
App.posSearchView={
  ownSearch:true,
  render:()=>`<section class="card" id="pos-panel-catalog" aria-label="Товары и услуги"><div class="pos-search">${App.posSearchField()}</div></section>${openingReceipt()}`,
  after:()=>App.bindPosSearch(App.posDraftReady?.()?(product,unit)=>App.posCart.posAdd(product.id,unit):null)
};

/* ---------- вход ---------- */
App.showApp=()=>{$("#login").hidden=true;$(".app").hidden=false};
App.showLogin=function(mode,opt){
  opt=opt||{};$(".app").hidden=true;const L=$("#login");L.hidden=false;
  const signup=window.ICASE_CONFIG?.allowSignup!==false;
  const recovery=window.ICASE_CONFIG?.emailRecovery!==false;
  if((mode==="register"&&!signup)||(mode==="forgot"&&!recovery))mode="";
  const reg=mode==="register",np=mode==="newpass",fg=mode==="forgot";
  const eye='<button type="button" class="btn ghost sm pwtoggle" data-pw aria-label="Показать пароль">'+App.ico("eye")+'</button>';
  const pw=(id,label,ac)=>`<div class="fld"><label for="${id}">${label}</label><div class="pwbox">${App.inp(id,"","password","",`autocomplete="${ac}" ${ac==="new-password"?'minlength="8"':""} required`)}${eye}</div></div>`;
  L.innerHTML=`<form class="login-card" id="loginForm"><div class="brand">${App.logo()}<span>${esc(App.entryTitle?.()||"CRM")}</span></div>
    <h1>${np?(opt.forced?"Смените временный пароль":"Новый пароль"):fg?"Восстановление доступа":reg?"Регистрация сотрудника":"Вход"}</h1>
    ${np?`<p class="muted">${opt.forced?"Владелец задал вам временный пароль. Придумайте свой — не короче 8 символов.":"Придумайте новый пароль — не короче 8 символов."}</p>`:""}
    ${fg?'<p class="muted">Введите email, с которым входите в iCase. Пришлём ссылку — по ней вы зададите новый пароль.</p>':""}
    ${reg?App.fld("lgName","Имя и фамилия",App.inp("lgName","","text","",'autocomplete="name" required')):""}
    ${np?"":App.fld("lgEmail","Email",App.inp("lgEmail",opt.email||"","email","",'autocomplete="username" required'))}
    ${fg?"":pw("lgPass",np?"Новый пароль":"Пароль",reg||np?"new-password":"current-password")}
    ${np||reg?pw("lgPass2","Повторите пароль","new-password"):""}
    <div class="hint bad" id="lgErr" role="alert"></div>
    <button class="btn pri big" type="submit">${np?"Сохранить пароль":fg?"Прислать ссылку":reg?"Зарегистрироваться":"Войти"}</button>
    ${np?(opt.forced?'<div class="acts"><button class="btn ghost sm" type="button" id="lgOut">Выйти</button></div>':""):`<div class="acts" style="justify-content:space-between">
      ${fg?'<button class="btn ghost sm" type="button" id="lgBack">← Ко входу</button>':`${signup?`<button class="btn ghost sm" type="button" id="lgSwitch">${reg?"У меня есть аккаунт":"Я новый сотрудник"}</button>`:""}${reg||!recovery?"":'<button class="btn ghost sm" type="button" id="lgForgot">Забыли пароль?</button>'}`}</div>`}
    ${!np&&!fg&&!reg&&!signup?`<p class="muted small">Для первого входа${recovery?"":" или восстановления пароля"} обратитесь к владельцу магазина.</p>`:""}
    ${fg?'<p class="muted small" style="margin-top:10px">Письмо не пришло за 5 минут? Проверьте «Спам» или попросите владельца: в «Настройки → Сотрудники» он может прислать вам ссылку для входа в мессенджер или задать временный пароль.</p>':""}
  </form>`;
  const e=$("#lgErr");
  if(opt.error)e.textContent=opt.error;
  L.querySelectorAll("[data-pw]").forEach(btn=>btn.onclick=()=>{const i=btn.parentElement.querySelector("input");i.type=i.type==="password"?"text":"password"});
  $("#loginForm").onsubmit=async ev=>{ev.preventDefault();e.className="hint bad";e.textContent="";const b=ev.target.querySelector("button[type=submit]");b.disabled=true;
    try{
      const invalid=(id,message)=>{const field=document.getElementById(id);field.focus();field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby','lgErr');throw new Error(message)};
      if(reg&&!App.val('lgName'))invalid('lgName','Укажите имя и фамилию');
      if(!np&&!App.validEmail(App.val('lgEmail')))invalid('lgEmail','Введите email в виде name@example.ru');
      if(!fg&&!App.val('lgPass'))invalid('lgPass','Введите пароль');
      if((np||reg)&&App.val("lgPass")!==App.val("lgPass2"))invalid('lgPass2',"Пароли не совпадают");
      if((np||reg)&&App.val("lgPass").length<8)invalid('lgPass',"Пароль — минимум 8 символов");
      if(np){await App.auth.setPassword(App.val("lgPass"));history.replaceState(null,"",location.pathname);location.reload();return}
      if(fg){const em=App.val("lgEmail");await App.auth.reset(em);ev.target.innerHTML='<div class="brand">'+App.logo()+'<span>'+esc(App.entryTitle())+'</span></div><h1>Проверьте почту</h1><p>Если '+App.esc(em)+' зарегистрирован в iCase, на него пришла ссылка для смены пароля. Откройте её на этом устройстве.</p><p class="muted small">Нет письма? Проверьте «Спам» или попросите владельца прислать ссылку для входа.</p><div class="acts"><button class="btn" type="button" id="lgToLogin">Ко входу</button></div>';const b0=$("#lgToLogin");if(b0)b0.onclick=()=>App.showLogin();return}
      if(reg){const d=await App.auth.signUp(App.val("lgEmail"),App.val("lgPass"),App.val("lgName"));
        if(!d.session){L.querySelector("form").innerHTML='<div class="brand">'+App.logo()+'<span>'+esc(App.entryTitle())+'</span></div><h1>Почти готово</h1><p>Мы отправили письмо на '+App.esc(App.val("lgEmail")||"ваш email")+'. Откройте ссылку из письма, затем войдите — владелец увидит вашу заявку.</p><div class="acts"><button class="btn" type="button" id="lgToLogin">Ко входу</button></div>';const b0=$("#lgToLogin");if(b0)b0.onclick=()=>App.showLogin();return}
        await App.enter(d.session.user);return}
      await App.auth.signIn(App.val("lgEmail"),App.val("lgPass"));const {data}=await App.sb.auth.getSession();await App.enter(data.session.user);
    }catch(x){const error=x.message||String(x);if(L.hidden){App.showLogin("",{email:App.me.email,error});return}e.textContent=error;b.disabled=false}};
  $("#loginForm").oninput=ev=>{if(ev.target.getAttribute('aria-describedby')==='lgErr'){ev.target.removeAttribute('aria-invalid');ev.target.removeAttribute('aria-describedby');e.textContent=''}};
  const sw=$("#lgSwitch");if(sw)sw.onclick=()=>App.showLogin(reg?"":"register");
  const fgb=$("#lgForgot");if(fgb)fgb.onclick=()=>App.showLogin("forgot",{email:App.val("lgEmail")});
  const bk=$("#lgBack");if(bk)bk.onclick=()=>App.showLogin("",{email:App.val("lgEmail")});
  const out=$("#lgOut");if(out)out.onclick=()=>App.auth.signOut();
  const f=L.querySelector("input");if(f)setTimeout(()=>f.focus(),0);
};
App.showPending=function(noOwner,disabled,invited=false){
  $(".app").hidden=true;const L=$("#login");L.hidden=false;
  L.innerHTML=`<div class="login-card"><div class="brand">${App.logo()}<span>${esc(App.entryTitle())}</span></div>
    ${disabled?`<h1>Доступ отключён</h1><p>Владелец отключил ваш доступ к CRM. Если это ошибка, свяжитесь с ним.</p>`:
    noOwner&&!invited?`<h1>Ожидается владелец</h1><p>Владелец должен первым войти по подтверждённому приглашению и настроить магазин. После этого обновите страницу.</p>`:
    noOwner?`<h1>Первый вход</h1><p>В этой CRM пока нет сотрудников. Первый владелец настраивает точки, склады и доступ команды.</p>
      ${App.fld("ownName","Ваше имя",App.inp("ownName",App.me.name===App.me.email?"":App.me.name,"text"))}<div class="hint bad" id="ownErr"></div><button class="btn pri big" id="ownBtn">Стать владельцем</button>`:
    `<h1>Ждём подтверждения</h1><p>Вы вошли как ${App.esc(App.me.email)}. Заявка отправляется автоматически. Когда владелец назначит вам роль и точку в разделе «Настройки → Сотрудники», нажмите «Обновить».</p>
      ${App.fld("reqName","Как вас зовут",App.inp("reqName",App.me.name===App.me.email?"":App.me.name,"text"))}<div class="hint" id="reqHint"></div><button class="btn pri" id="reqBtn">Обновить заявку</button>`}
    <div class="acts" style="margin-top:12px"><button class="btn ghost sm" type="button" id="pendReloadBtn">Обновить</button><button class="btn ghost sm" type="button" id="outBtn">Выйти</button></div></div>`;
  $("#pendReloadBtn").onclick=()=>location.reload();
  $("#outBtn").onclick=()=>App.auth.signOut();
  const ob=$("#ownBtn");if(ob)ob.onclick=async()=>{ob.disabled=true;try{await App.claimOwner(App.val("ownName"))}catch(x){$("#ownErr").textContent=x.message;ob.disabled=false}};
  const rb=$("#reqBtn");if(rb){const send=async()=>{try{await App.requestAccess(App.val("reqName")||App.me.email);$("#reqHint").className="hint ok";$("#reqHint").textContent="Заявка отправлена владельцу"}catch(x){$("#reqHint").className="hint bad";$("#reqHint").textContent=x.message}};rb.onclick=async()=>{if(rb.disabled)return;rb.disabled=true;await send();rb.disabled=false};if(!disabled)rb.click()}
};
App.ACT.logout=()=>App.auth.signOut();
/* ---------- мой профиль ---------- */
App.ACT.profile=()=>{
  App.openModal(App.head("Мой профиль",`<span class="pill info">${esc(App.ROLES[App.me.role]||"")}</span>`)+`
    <div class="form">${App.fld("prName","Имя",App.inp("prName",App.me.name))}${App.fld("prPhone","Телефон",App.inp("prPhone",App.me.phone||"","tel","+7"))}</div>
    <div class="acts"><small id="prStatus" class="muted" role="status" hidden></small><button class="btn pri" data-act="profSave">Сохранить</button></div>
    ${App.appearanceControls()}
    ${App.myPayHtml?App.myPayHtml():""}
    <h3 class="sub-h">Пароль</h3>
    <div class="form">${App.fld("prOld","Текущий пароль",App.inp("prOld","","password","",'autocomplete="current-password"'))}${App.fld("prNew","Новый пароль (от 8 символов)",App.inp("prNew","","password","",'autocomplete="new-password"'))}${App.fld("prNew2","Повторите новый",App.inp("prNew2","","password","",'autocomplete="new-password"'))}</div>
    <div class="acts"><button class="btn" data-act="profPass">Сменить пароль</button></div>
    <h3 class="sub-h">Email для входа</h3>
    <div class="form">${App.fld("prEmail","Email",App.inp("prEmail",App.me.email,"email"),"full")}</div>
    <p class="muted small">После смены придут письма на старый и новый адрес — подтвердите по ссылке.</p>
    <div class="acts"><button class="btn" data-act="profEmail">Сменить email</button></div>
    <h3 class="sub-h">Безопасность</h3>
    <p class="muted small">Если вы входили с чужого устройства или потеряли телефон — завершите все сеансы. Войти заново нужно будет везде.</p>
    <div class="acts"><button class="btn danger" data-act="profOutAll">Выйти на всех устройствах</button><button class="btn" data-act="logout">Выйти</button></div>`);
  for(const field of [$("#prName"),$("#prPhone")])field.addEventListener("input",profileDraft);
};
const prun=async(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;try{await fn()}catch(e){App.toast(e.message)}finally{if(btn&&document.body.contains(btn))btn.disabled=false}};
function profileDraft(){
  const note=$("#prStatus");if(!note)return;
  const changed=App.val("prName")!==App.me.name||App.val("prPhone")!==(App.me.phone||"");
  note.hidden=!changed;
  note.textContent=changed?"Изменения не сохранены":"";
}
let profileSaving=null;
App.ACT.profSave=(_,btn)=>prun(btn,async()=>{
  const id=App.me.id,name=App.val("prName"),phone=App.val("prPhone");
  if(profileSaving===id)return App.toast("Сохранение уже выполняется");
  profileSaving=id;
  try{
    await App.api.rpc("staff_me_update",{p_name:name,p_phone:phone},["staff"]);
  }finally{if(profileSaving===id)profileSaving=null}
  if(App.me.id!==id)return;
  // Only the submitted fields were confirmed. The form may have changed or closed.
  App.me.name=name;App.me.phone=phone;
  profileDraft();
  App.render();
  if(btn?.isConnected)App.toast($("#prStatus")?.hidden?"Сохранено":"Предыдущая версия сохранена. Сохраните новые изменения");
});
App.ACT.profPass=(_,btn)=>prun(btn,async()=>{const a=App.val("prNew");if(a.length<8)throw new Error("Новый пароль — минимум 8 символов");if(a!==App.val("prNew2"))throw new Error("Пароли не совпадают");
  await App.auth.checkPassword(App.val("prOld"));await App.auth.setPassword(a);["prOld","prNew","prNew2"].forEach(i=>{const el=document.getElementById(i);if(el)el.value=""});App.toast("Пароль изменён")});
App.ACT.profEmail=(_,btn)=>prun(btn,async()=>{const em=App.val("prEmail").trim();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em))throw new Error("Укажите правильный email");if(em===App.me.email)throw new Error("Это ваш текущий email");
  await App.auth.setEmail(em);App.toast("Письма для подтверждения отправлены на старый и новый адрес")});
App.ACT.profOutAll=(_,btn)=>{if(!App.confirm2(btn,"Нажмите ещё раз — выйдем на всех устройствах"))return;App.auth.signOutAll()};

/* ---------- глобальный поиск ---------- */
function gsearch(){
  const q=App.val("gsearch").toLowerCase(),box=$("#gresults");if(q.length<2){box.hidden=true;return}
  const k=App.phoneKey(q),out=[];
  if(App.menuWorkspace("repairs"))S.repairs.forEach(r=>{if(App.canViewRepair?.(r)&&[r.num,r.device,r.imei].join(" ").toLowerCase().includes(q))out.push(`<button data-act="openRepair" data-id="${esc(r.id)}"><b>Ремонт ${esc(r.num)}</b> · ${esc(r.device)} <small>${esc((App.RS[r.status]||{}).label)}</small></button>`)});
  if(App.menuWorkspace("clients"))S.customers.forEach(c=>{if(!c.mergedInto&&(String(c.name).toLowerCase().includes(q)||(k.length>=4&&App.phoneKey(c.phone).includes(k))))out.push(`<button data-act="openClient" data-id="${esc(c.id)}"><b>${esc(c.name)}</b> <small>${esc(c.phone)}</small></button>`)});
  const service=App.ws==="service",wh=App.serviceWh();
  if(App.menuWorkspace("stock")&&q.length>=4&&App.canViewUnit){
    let shown=0;
    for(const u of App.passportUnits()){
      const code=[u.imei,u.imei2,u.serialNo].find(x=>x&&x.toLowerCase().includes(q));
      if(!code||!App.canViewUnit(u))continue;
      const p=App.byId('products',u.productId)||{};
      out.push(`<button data-act="unitHist" data-id="${esc(u.id)}"><b>${esc(code)}</b> <small>${esc(p.name||'')} · ${esc(App.deviceStatus(u)[0])}</small></button>`);
      if(++shown===6)break;
    }
  }
  if(App.menuWorkspace("stock"))App.searchProducts(q,{limit:8,wh:service?wh:null,accept:service?p=>App.servicePart(p,wh):App.retailProduct}).forEach(p=>out.push(`<button data-act="${service?"rdStock":"openProduct"}" data-id="${esc(p.id)}"><b>${esc(p.name)}</b> <small>${service?App.qtyIn(p,wh):App.freeQty(p)} шт · ${money(p.price)}</small></button>`));
  if(App.menuWorkspace("sales"))S.sales.forEach(s=>{if(String(s.num).toLowerCase().includes(q))out.push(`<button data-act="openSale" data-id="${esc(s.id)}"><b>Продажа ${esc(s.num)}</b> <small>${App.dtt(s.createdAt)} · ${money(s.total)}</small></button>`)});
  if(App.menuWorkspace("preorders"))(S.preorders||[]).forEach(o=>{if(String(o.num).toLowerCase().includes(q)){const c=App.cust(o.customerId)||{};out.push(`<button data-act="pzOpen" data-id="${esc(o.id)}"><b>Предзаказ ${esc(o.num)}</b> <small>${esc(c.name||"")} · ${esc((App.byId("products",o.productId)||{}).name||"")}</small></button>`)}});
  if(App.menuWorkspace("orders"))(S.siteorders||[]).forEach(o=>{if([o.num,o.extId,o.name].join(" ").toLowerCase().includes(q)||(k.length>=4&&App.phoneKey(o.phone).includes(k)))out.push(`<button data-act="openSO" data-id="${esc(o.id)}"><b>Заказ ${esc(o.num)}</b> <small>${esc(o.name||"")} · ${money(o.total)}</small></button>`)});
  if(App.menuWorkspace("orders"))(S.siteinquiries||[]).forEach(i=>{if([i.num,i.extId,i.title,i.name].join(" ").toLowerCase().includes(q)||(k.length>=4&&App.phoneKey(i.phone).includes(k)))out.push(`<button data-act="openSI" data-id="${esc(i.id)}"><b>Заявка ${esc(i.num)}</b> <small>${esc(i.title||"")} · ${esc(i.name||"")}</small></button>`)});
  if(App.menuWorkspace("docs"))S.docs.forEach(d=>{if(String(d.num).toLowerCase().includes(q))out.push(`<button data-act="openDoc" data-id="${esc(d.id)}"><b>${esc(App.DOCT[d.type].one)} ${esc(d.num)}</b> <small>${App.dt(d.createdAt)}</small></button>`)});
  box.innerHTML=out.slice(0,14).join("")||'<div class="empty">Ничего не найдено</div>';box.hidden=false;
}

// indeterminate is a DOM property, so restore it after both filtering and redraws.
App.syncRowSelection=(root,allAct,itemAct,selected)=>{
  if(!root)return;
  const boxes=root.querySelectorAll(`input[data-act="${itemAct}"]`);
  let count=0;
  for(const box of boxes){
    box.checked=selected.has(box.dataset.id);
    if(box.checked)count++;
    box.closest("tr,.pcard,.pa-mcard,.pz-mcard")?.classList.toggle("is-picked",box.checked);
  }
  for(const all of root.querySelectorAll(`input[data-act="${allAct}"]`)){
    all.disabled=!boxes.length;
    all.checked=count>0&&count===boxes.length;
    all.indeterminate=count>0&&count<boxes.length;
  }
};

/* Действия строки: команды передаются уже с учётом прав и состояния записи. */
App.rowActions=(name,primary,extra=[])=>{
  const main=primary.filter(Boolean),more=[...main.splice(3),...extra.filter(Boolean)];
  if(!main.length&&!more.length)return "";
  const button=([act,id,icon,label,short],inline)=>
    `<button type="button" class="row-command" data-act="${esc(act)}" data-id="${esc(id)}" data-hint="${esc(label)}" aria-label="${esc(label)}"${act==="rowMore"?' aria-expanded="false"':""}>${App.ico(icon)}<span class="row-caption">${esc(inline&&short||label)}</span></button>`;
  return `<span class="row-tools" role="group" aria-label="Действия: ${esc(name)}">${main.map(a=>button(a,true)).join("")}${more.length?
    button(["rowMore",more[0][0]+":"+more[0][1],"more","Ещё действия","Ещё"],true)+
    `<span class="row-pop" popover="manual" hidden>${more.map(a=>button(a,false)).join("")}</span>`:""}</span>`;
};
let rowMenu=null,hint=null;
function positionRowLayer(layer,anchor,center=false){
  const r=anchor.getBoundingClientRect(),w=layer.offsetWidth,h=layer.offsetHeight;
  const left=center?(r.left+r.right-w)/2:r.right-w;
  const above=center?r.top>=h+6:r.bottom+h+6>innerHeight&&r.top>innerHeight-r.bottom;
  layer.style.left=Math.max(6,Math.min(innerWidth-w-6,left))+"px";
  layer.style.top=Math.max(6,Math.min(innerHeight-h-6,above?r.top-h-6:r.bottom+6))+"px";
}
function hideHint(){hint?.remove();hint=null}
function showHint(e){
  const btn=e.target.closest?.(".row-tools > .row-command");
  if(!btn||btn.dataset.sure||btn.getAttribute("aria-expanded")==="true"||btn.contains(e.relatedTarget)||
     (e.type==="focusin"?!btn.matches(":focus-visible"):e.pointerType!=="mouse"))return;
  hideHint();hint=document.createElement("span");hint.className="row-hint";
  hint.textContent=btn.dataset.hint;hint.setAttribute("aria-hidden","true");
  document.body.append(hint);positionRowLayer(hint,btn,true);
}
function closeRowMenu(restore=false){
  if(!rowMenu)return;
  const {trigger,pop}=rowMenu;rowMenu=null;
  pop.querySelector("[data-sure]")?.resetConfirmation?.();
  if(pop.isConnected)pop.hidePopover?.();
  pop.hidden=true;trigger.setAttribute("aria-expanded","false");
  if(restore)trigger.focus({preventScroll:true});
  hideHint();
}
App.ACT.rowMore=(_,trigger)=>{
  if(rowMenu?.trigger===trigger)return closeRowMenu(true);
  closeRowMenu();hideHint();
  if(!trigger.isConnected)return;
  const pop=trigger.nextElementSibling,{top,left}=trigger.getBoundingClientRect();
  rowMenu={trigger,pop,top,left};
  trigger.setAttribute("aria-expanded","true");
  pop.hidden=false;pop.showPopover?.();positionRowLayer(pop,trigger);
  pop.querySelector("button:enabled")?.focus({preventScroll:true});
};
document.addEventListener("pointerover",showHint);
document.addEventListener("pointerout",e=>{if(hint&&!e.target.closest?.(".row-command")?.contains(e.relatedTarget))hideHint()});
document.addEventListener("focusout",hideHint);
document.addEventListener("focusin",e=>{
  if(rowMenu&&!rowMenu.pop.contains(e.target)&&!rowMenu.trigger.contains(e.target))closeRowMenu();
  showHint(e);
});
document.addEventListener("click",e=>{
  hideHint();
  if(rowMenu&&!rowMenu.pop.contains(e.target)&&!rowMenu.trigger.contains(e.target))closeRowMenu();
},true);
document.addEventListener("keydown",e=>{
  if(e.key==="Escape")hideHint();
  if(!rowMenu)return;
  if(e.key==="Escape"){e.preventDefault();e.stopPropagation();closeRowMenu(true);return}
  const {pop}=rowMenu;
  if(!pop.contains(e.target)||!["ArrowDown","ArrowUp","Home","End"].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  const items=[...pop.querySelectorAll("button:enabled")],i=items.indexOf(e.target);
  items[e.key==="Home"?0:e.key==="End"?items.length-1:(i+(e.key==="ArrowDown"?1:-1)+items.length)%items.length]?.focus();
},true);
function dismissRowLayers(e){
  hideHint();
  if(!rowMenu||rowMenu.pop.contains(e.target))return;
  // Событие прокрутки к кнопке может прийти уже после открытия меню.
  const {top,left}=rowMenu.trigger.getBoundingClientRect();
  if(top!==rowMenu.top||left!==rowMenu.left)closeRowMenu();
}
document.addEventListener("scroll",dismissRowLayers,true);
window.addEventListener("resize",()=>{hideHint();closeRowMenu()});

/* ---------- обработчики ---------- */
document.addEventListener("click",e=>{
  if(e.target.closest(".row-tools,td.row-ops")&&!e.target.closest(".row-command"))return;
  if(e.target.closest(".row-pick,td.tagsel")&&!e.target.closest("input"))return;
  const el=e.target.closest("[data-act]");
  if(!el){if(!e.target.closest(".search"))$("#gresults").hidden=true;if(e.target===$("#scrim"))App.closeModal();return}
  const permission=actionPermissions[el.dataset.act];
  if(permission && App.denied(permission)){
    e.preventDefault();
    App.toast("Операция запрещена. Обратитесь к владельцу.");
    return;
  }
  const fn=App.ACT[el.dataset.act];
  if(!fn){
    if(App.posStartup==="background")App.toast("Раздел ещё загружается…");
    return;
  }
  if(el.type!=="checkbox"&&el.type!=="radio")e.preventDefault();$("#gresults").hidden=true;
  if(App.validateFor&&!App.guardedForm?.(fn)&&!App.validateFor(el.dataset.act,el))return;
  const opener=["openRepair","openClient","openProduct","openSale","openDoc","openShift"].includes(el.dataset.act);
  if(opener&&el.closest("#modal"))App.closeModal();
  Promise.resolve().then(()=>{
    const menu=rowMenu?.pop.contains(el)?rowMenu:null;
    try{return fn(el.dataset.id,el,e)}finally{
      // Первый клик по удалению оставляет в меню запрос подтверждения.
      if(menu&&rowMenu===menu&&!el.dataset.sure)closeRowMenu(menu.pop.contains(document.activeElement));
      else if(menu&&rowMenu===menu)positionRowLayer(menu.pop,menu.trigger);
    }
  }).catch(err=>{console.error(err);App.toast(err&&err.message?err.message:"Ошибка")});
});
document.addEventListener("input",e=>{
  const t=e.target;
  if(t.id==="gsearch")return gsearch();
  if(t.id&&$("#view").contains(t)&&!t.dataset.filter&&!t.dataset.filterSel&&!t.dataset.pos&&!t.dataset.cart&&t.type!=="search"&&!t.closest("[data-nodirty]"))t.dataset.dirty="1";
  if(t.dataset&&t.dataset.filter){
    App.ui[t.dataset.filter]=t.value;
    clearTimeout(filtT);
    const run=t.id==="stockQ"&&App.stockFilterInput?App.stockFilterInput:App.render;
    if(!t.value)run();else filtT=setTimeout(run,90);
  }
});
document.addEventListener("change",e=>{const t=e.target;if(t.dataset&&t.dataset.filterSel){App.ui[t.dataset.filterSel]=t.type==="checkbox"?t.checked:t.value;App.render()}});
document.addEventListener("keydown",e=>{
  if(e.key==="Enter"&&e.target&&e.target.matches&&e.target.matches("textarea.namearea")){e.preventDefault();return}
  if(!$("#scrim").hidden){
    if($("#prv")||$(".camscrim"))return;
    if(e.key==="Escape"){e.preventDefault();App.closeModal()}
    if(e.key==="Tab"&&!e.defaultPrevented){
      const m=$("#modal"),stops=modalStops(m),first=stops[0],last=stops[stops.length-1],active=document.activeElement;
      if(!stops.includes(active)||active===(e.shiftKey?first:last)){
        e.preventDefault();(e.shiftKey?last||m:first||m).focus();
      }
    }
    return;
  }
  if(e.key==="F2"&&App.posStartup==="search"&&$("#posQ")){e.preventDefault();$("#posQ").focus()}
  if(e.key==="/"&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){e.preventDefault();const own=$("#view input[type=search]");(own&&own.offsetParent?own:$("#gsearch")).focus()}
});
window.addEventListener("hashchange",()=>{if(App.me.role)App.route()});

/* ---------- таблицы на телефоне: каждая строка — карточка «подпись: значение» ---------- */
const SKIP_STACK="table.kv,table.stbl,table.sitbl,table.nostack,table.it,table.stock-table";
App.stackTables=root=>{(root||document).querySelectorAll("table:not([data-st])").forEach(t=>{
  if(t.matches(SKIP_STACK)||t.closest("#prv"))return;t.dataset.st="1";
  const hr=t.tHead?t.tHead.rows[0]:(t.rows[0]&&[...t.rows[0].cells].every(c=>c.tagName==="TH")?t.rows[0]:null);
  if(!hr){if(t.rows[0]&&t.rows[0].cells.length>=3)t.classList.add("rtbl-nh");return}
  const hs=[];[...hr.cells].forEach(c=>{for(let k=0;k<(c.colSpan||1);k++)hs.push(c.textContent.trim())});
  if(hs.length<3)return;t.classList.add("rtbl");if(!t.tHead)hr.classList.add("rtbl-h");
  [...t.rows].forEach(tr=>{if(tr===hr)return;let i=0;[...tr.cells].forEach(td=>{if(!td.hasAttribute("data-label"))td.setAttribute("data-label",td.colSpan>1?"":(hs[i]||""));i+=td.colSpan||1;
    if(td.textContent.trim().length<=22&&!td.querySelector("input,select,textarea,.sub,small,br"))td.classList.add("nw")})})})};
const PHG=/\+7 \d{3} \d{3}-\d{2}-\d{2}|(?<![\wА-Яа-яЁё-])[А-ЯЁ]{1,3}-\d{1,7}(?![\wА-Яа-яЁё])|(?<![\d\w])\d{13,15}(?![\d\w])/g;
App.noBreakPhones=root=>{const w=document.createTreeWalker(root||document.body,NodeFilter.SHOW_TEXT,{acceptNode:n=>{const p=n.parentElement;
    if(!p||p.closest("script,style,textarea,input,select,option,.nwsp,.idn,svg,[contenteditable]"))return NodeFilter.FILTER_REJECT;PHG.lastIndex=0;return PHG.test(n.nodeValue)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP}});
  const list=[];while(w.nextNode())list.push(w.currentNode);
  list.forEach(n=>{const f=document.createDocumentFragment();let last=0;const t=n.nodeValue;PHG.lastIndex=0;let m;
    while((m=PHG.exec(t))){if(m.index>last)f.appendChild(document.createTextNode(t.slice(last,m.index)));const sp=document.createElement("span");sp.className=m[0][0]==="+"?"nwsp":"idn";sp.textContent=m[0];f.appendChild(sp);last=m.index+m[0].length}
    if(last<t.length)f.appendChild(document.createTextNode(t.slice(last)));n.parentNode.replaceChild(f,n)})};
let mq=0;new MutationObserver(()=>{if(mq)return;mq=requestAnimationFrame(()=>{mq=0;App.stackTables(document);App.noBreakPhones(document)})}).observe(document.documentElement,{childList:true,subtree:true});

/* кнопки раздела без шума: видна главная (синяя) и одна-две частые, остальное — в «Ещё» */
function fitActMenu(d){
  const pop=d.querySelector(".ma-pop"),main=d.closest(".main");
  const area=main?.getBoundingClientRect();
  const left=Math.max(0,area?.left||0)+8,right=Math.min(document.documentElement.clientWidth,area?.right??Infinity)-8;
  pop.style.removeProperty("--ma-shift");
  pop.style.setProperty("--ma-width",`${right-left}px`);
  const rect=pop.getBoundingClientRect();
  const shift=Math.max(left-rect.left,Math.min(0,right-rect.right));
  pop.style.setProperty("--ma-shift",`${shift}px`);
}
App.tidyActs=box=>{if(!box)return;const all=[...box.children].filter(e=>e.matches(".btn,a.btn"));
  const keep=matchMedia("(max-width:760px)").matches?1:3;if(all.length<=keep+1)return;
  const pri=all.filter(b=>b.classList.contains("pri"));
  const util=b=>/Печать|Экспорт|Импорт|Выписк|Скачать|Ценники|каталог|Загрузить/i.test(b.textContent);
  const rest=all.filter(b=>!b.classList.contains("pri")).sort((a,b)=>util(a)-util(b));
  const vis=rest.slice(0,Math.max(0,keep-pri.length)),hid=rest.slice(vis.length);if(hid.length<2)return;
  const d=document.createElement("details");d.className="moreacts";d.innerHTML='<summary class="btn" aria-label="Ещё действия">Ещё</summary><div class="ma-pop"></div>';
  const pop=d.querySelector(".ma-pop");
  hid.forEach(b=>{b.classList.remove("pri","sm");pop.appendChild(b)});
  d.addEventListener("toggle",()=>{if(d.open)fitActMenu(d)});
  d.addEventListener("keydown",e=>{if(e.key==="Escape"&&d.open){e.stopPropagation();d.open=false;d.querySelector("summary").focus()}});
  box.insertBefore(d,pri[0]||null)};
window.addEventListener("resize",()=>document.querySelectorAll("details.moreacts[open]").forEach(fitActMenu));
document.addEventListener("click",e=>{document.querySelectorAll("details.moreacts[open]").forEach(d=>{if(!d.contains(e.target)||e.target.closest(".ma-pop .btn"))d.open=false})});

/* ---------- выбор категории с поиском ---------- */
const CAT_PICK_IDS=["pCat","niCat","cmTo","cmgTo","kParent","dCat","impCat"];
function decorateCatSelect(sel){
  if(sel.dataset.cpick||sel.disabled)return;sel.dataset.cpick="1";
  const box=document.createElement("div");box.className="cpick";
  box.innerHTML='<input type="search" class="cpick-q" placeholder="Найти категорию — начните вводить" autocomplete="off" aria-label="Найти категорию"><div class="cpick-list" role="listbox" aria-label="Категории" hidden></div>';
  const search=document.createElement("button");
  search.type="button";search.className="btn cat-search";search.dataset.categorySearch=sel.id;
  search.setAttribute("aria-label","Найти категорию");
  search.setAttribute("aria-expanded","false");
  search.innerHTML='<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';
  const row=document.createElement("div");
  row.className="cat-choice";
  const display=document.createElement("span"),value=document.createElement("span");
  display.className="cat-display";value.setAttribute("aria-hidden","true");
  const sync=()=>{value.textContent=sel.selectedOptions[0]?.textContent.trim()||"Без категории"};
  sel.before(row);row.append(display,search);display.append(sel,value);row.after(box);box.hidden=true;
  sync();sel.addEventListener("change",sync);
  new MutationObserver(sync).observe(sel,{childList:true,subtree:true});
  const q=box.querySelector(".cpick-q"),list=box.querySelector(".cpick-list");
  q.placeholder="Поиск по категориям";
  const close=()=>{
    q.value="";box.hidden=list.hidden=true;search.setAttribute("aria-expanded","false");
  };
  search.onclick=()=>{
    if(!box.hidden){close();return}
    box.hidden=false;search.setAttribute("aria-expanded","true");q.focus();
  };
  sel.addEventListener("change",close);
  const opts=()=>[...sel.options].filter(o=>o.value&&o.value.length>8&&App.cat(o.value));
  const draw=(showAll=false)=>{const v=q.value.trim().toLowerCase();
    const words=v?v.split(/\s+/):[];
    const hit=(showAll&&!words.length?opts():words.length?opts().filter(o=>{const p=App.catPath(o.value).toLowerCase();return words.every(w=>p.includes(w))}):[]).slice(0,14);
    if(!hit.length&&!v){list.hidden=true;return}
    list.innerHTML=hit.map(o=>{const a=App.catAnc(o.value);return `<button type="button" role="option" data-v="${esc(o.value)}"><b>${esc(a[a.length-1].name)}</b><small>${esc(a.slice(0,-1).map(x=>x.name).join(" / "))}</small></button>`}).join("")||'<div class="muted">Не найдено</div>';
    list.hidden=false};
  const pick=v=>{sel.value=v;sel.dispatchEvent(new Event("change",{bubbles:true}));sel.dispatchEvent(new Event("input",{bubbles:true}));close();search.focus({preventScroll:true})};
  q.addEventListener("focus",()=>{if(!q.value.trim())draw(true)});
  q.addEventListener("input",()=>draw(false));
  box.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target===q){e.preventDefault();const b=list.querySelector("button");if(b)pick(b.dataset.v)}else if(e.key==="Escape"&&!box.hidden){e.preventDefault();e.stopPropagation();close();search.focus()}});
  list.addEventListener("mousedown",e=>{if(e.target.closest("button[data-v]"))e.preventDefault()});
  list.addEventListener("click",e=>{const b=e.target.closest("button[data-v]");if(b){e.preventDefault();pick(b.dataset.v)}});
}
let catPend=0;const scanCats=()=>{catPend=0;CAT_PICK_IDS.forEach(id=>{const s=document.getElementById(id);if(s&&s.tagName==="SELECT"&&s.options.length>8)decorateCatSelect(s)})};
new MutationObserver(()=>{if(!catPend)catPend=requestAnimationFrame(scanCats)}).observe(document.documentElement,{childList:true,subtree:true});
})();

// Invalidate the previous preview before reading. Ignore late reads from replaced files or closed dialogs.
App.bindImportFile=function(input,preview,reset,show){
  let revision=0;
  input.addEventListener("change",async()=>{
    const current=++revision,file=input.files[0];
    reset();
    preview.replaceChildren();
    if(!file)return;
    const active=()=>current===revision&&input.isConnected&&preview.isConnected;
    try{
      const data=await file.arrayBuffer();
      if(!active())return;
      let text=new TextDecoder().decode(data);
      if(text.includes("\uFFFD"))text=new TextDecoder("windows-1251").decode(data);
      show(text);
    }catch(error){
      if(!active())return;
      reset();
      preview.replaceChildren();
      App.toast("Не удалось прочитать файл. Проверьте формат и выберите файл ещё раз");
    }
  });
};
