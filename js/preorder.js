/* iCase CRM v3 · предзаказы устройств: приём с предоплатой, автоматическая бронь при поступлении, выдача с зачётом, отмена с возвратом */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
TITLES.preorders="Предзаказы";
App.NAV.splice(App.NAV.findIndex(n=>n[0]==="orders")+1,0,["preorders","Предзаказы",'<path d="M7 3h10v18l-5-3-5 3z"/><path d="M10 8h4M10 12h4"/>',"sale"]);
Object.assign(App.ui,{pzTab:"open",pzQ:"",pzPt:""});
const ST={waiting:["Ждём поставку","warn"],arrived:["В резерве","ok"],done:["Выдан","info"],cancelled:["Отменён","mute"]};
const run=(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;return Promise.resolve().then(fn).catch(e=>App.toast(e.message||String(e))).finally(()=>{if(btn&&document.body.contains(btn))btn.disabled=false})};
const RL=["preorders","cashops","units","products","tasks","log","customers"];
App.pzPaid=o=>S.cashops.filter(c=>c.ref===o.num&&(c.type==="prepay"||c.type==="refund")).reduce((a,c)=>a+App.kopeks(c.amount),0)/100;
App.pzArrived=pt=>S.preorders.filter(o=>o.status==="arrived"&&(!pt||!o.pointId||o.pointId===pt));
const status=o=>isLate(o)?["Просрочен","bad"]:ST[o.status]||[o.status,"mute"];
const pill=o=>{const [label,cls]=status(o);return `<span class="pill ${cls}">${esc(label)}</span>`};
const unitOf=o=>o.unitId?App.byId("units",o.unitId):null;
const payOpts=()=>Object.entries(App.PAY);
const fmtPh=ph=>ph?(App.fmtPhone(ph)||ph):"";
const dayIso=n=>{const d=new Date(Date.now()+n*864e5);return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
const isLate=o=>o.status==="waiting"&&!!o.dueDate&&o.dueDate<dayIso(0);

const picked=new Set();
let shown=[];
const pick=o=>`<label class="row-pick"><input type="checkbox" data-act="pzPick" data-id="${esc(o.id)}" aria-label="Выбрать ${esc(o.num)}"></label>`;
const pickAll='<input type="checkbox" data-act="pzPickAll" aria-label="Выбрать все показанные предзаказы">';
function syncPicked(){
  App.syncRowSelection($("#view"),"pzPickAll","pzPick",picked);
  $("#pzSelection").hidden=!picked.size;
  $("#pzCount").textContent="Выбрано: "+picked.size;
}
ACT.pzPick=id=>{picked.has(id)?picked.delete(id):picked.add(id);syncPicked()};
ACT.pzPickAll=()=>{if(picked.size===shown.length)picked.clear();else shown.forEach(o=>picked.add(o.id));syncPicked()};
ACT.pzClear=()=>{picked.clear();syncPicked()};
ACT.pzListPrint=()=>{
  const list=shown.filter(o=>picked.has(o.id));
  if(!list.length)return;
  const rows=list.map(o=>[o.num,App.cust(o.customerId)?.name||"",App.byId("products",o.productId)?.name||"",
    status(o)[0],o.dueDate?App.dt(o.dueDate):"",money(o.price),money(App.pzPaid(o))]);
  const title="Предзаказы: "+list.length;
  App.printHtml(App.docPage(title,App.docHead(title,"",App.dt(new Date().toISOString()))+
    App.docTable([["№"],["Клиент"],["Устройство"],["Статус"],["Срок"],["Цена","n"],["Внесено","n"]],rows)));
};
function actions(o,paid){
  const open=["waiting","arrived"].includes(o.status),edit=open&&App.can("sale");
  return App.rowActions(o.num,[
    ["pzOpen",o.id,"eye","Открыть предзаказ","Открыть"],
    edit&&["pzEdit",o.id,"pencil","Изменить предзаказ","Изменить"],
    ["pzPrint",o.id,"printer","Печать квитанции","Печать"]
  ],[
    open&&["pzMsg",o.id,"message","Сообщение клиенту"],
    edit&&paid<o.price&&["pzPay",o.id,"wallet","Принять доплату"],
    edit&&["pzCancel",o.id,"x","Отменить предзаказ"]
  ]);
}

/* ---------- раздел и KPI ---------- */
function pzKpiHtml(base){
  const open=base.filter(o=>["waiting","arrived"].includes(o.status));
  const waiting=open.filter(o=>o.status==="waiting");
  const late=waiting.filter(isLate).length;
  const openSum=open.reduce((a,o)=>a+App.kopeks(o.price),0)/100;
  const paidOpen=open.reduce((a,o)=>a+App.kopeks(App.pzPaid(o)),0)/100;
  const leftOpen=open.reduce((a,o)=>a+Math.max(0,App.kopeks(o.price)-App.kopeks(App.pzPaid(o))),0)/100;
  return `<div class="workflow-totals">
    ${late?`<strong class="badc">Просрочено: ${late}</strong>`:""}
    <span>Открытые на <b class="num">${money(openSum)}</b></span>
    <span>Внесено <b class="num">${money(paidOpen)}</b></span>
    <span>К доплате <b class="num">${money(leftOpen)}</b></span>
  </div>`;
}
VIEWS.preorders={
  ownSearch:true,
  after:syncPicked,
  actions:()=>App.can("sale")?'<button class="btn pri" data-act="pzNew">+ Предзаказ</button>':"",
  render(){
    const u=App.ui,q=u.pzQ.trim().toLowerCase(),qk=App.phoneKey(u.pzQ);
    const fixedPt=App.can("allPoints")?"":(App.point()||{}).id||"";
    const ptFilter=fixedPt||u.pzPt;
    const base=S.preorders.filter(o=>!ptFilter||!o.pointId||o.pointId===ptFilter);
    const tabs=[["open","Открытые"],["arrived","Пришли"],["waiting","Ждём"],["closed","Закрытые"]];
    const cnt=k=>base.filter(o=>k==="open"?["waiting","arrived"].includes(o.status):k==="closed"?["done","cancelled"].includes(o.status):o.status===k).length;
    const list=base.filter(o=>(u.pzTab==="open"?["waiting","arrived"].includes(o.status):u.pzTab==="closed"?["done","cancelled"].includes(o.status):o.status===u.pzTab))
      .filter(o=>{if(!q)return true;const c=App.cust(o.customerId)||{},p=App.byId("products",o.productId)||{},un=unitOf(o);
        return [o.num,c.name,c.phone,fmtPh(c.phone),p.name,p.sku,un?App.unitCode(un):"",o.note].join(" ").toLowerCase().includes(q)||(qk.length>=4&&App.phoneKey(c.phone).includes(qk))})
      .sort((a,b)=>(a.status==="arrived"?0:1)-(b.status==="arrived"?0:1)||(isLate(b)?1:0)-(isLate(a)?1:0)||String(a.createdAt).localeCompare(String(b.createdAt)));
    const showPts=App.can("allPoints")&&S.points.filter(p=>p.active!==false).length>1;
    shown=list;
    const visible=new Set(list.map(o=>o.id));
    for(const id of picked)if(!visible.has(id))picked.delete(id);
    return `${pzKpiHtml(base)}
    <div class="tabs pz-tabs">${tabs.map(([k,l])=>`<button class="tab ${u.pzTab===k?"on":""}" aria-pressed="${u.pzTab===k}" data-act="pzTab" data-id="${k}">${l} <b class="num">${cnt(k)}</b></button>`).join("")}</div>
    <section class="card"><div class="card-h pzh">
      <input type="search" id="pzQ" placeholder="№, IMEI, клиент" value="${esc(u.pzQ)}" data-filter="pzQ" aria-label="Поиск предзаказов">
      ${showPts?App.sel("pzPt",[["","Все точки"],...S.points.filter(p=>p.active!==false).map(p=>[p.id,p.name])],u.pzPt,'data-filter-sel="pzPt" aria-label="Точка"'):""}
    </div>
    <div class="pz-selection" id="pzSelection" hidden><b id="pzCount" role="status"></b>
      <button type="button" class="btn sm" data-act="pzListPrint">${App.ico("printer","sm")} Печать списка</button>
      <button type="button" class="btn sm ghost" data-act="pzClear" aria-label="Снять выбор" title="Снять выбор">${App.ico("x")}<span>Снять выбор</span></button>
    </div>
    <div class="tbl-wrap pz-desk-wrap"><table class="pztbl nostack"><thead><tr><th class="tagsel"><label class="row-pick">${pickAll}</label></th><th>№</th><th>Клиент</th><th>Устройство и резерв</th><th class="n">Цена</th><th class="n">Внесено</th><th class="n">К доплате</th><th>Статус и срок</th><th class="n row-ops">Действия</th></tr></thead><tbody>
    ${list.map(o=>{const c=App.cust(o.customerId)||{},p=App.byId("products",o.productId)||{},paid=App.pzPaid(o),left=Math.max(0,App.moneyDiff(o.price,paid)),un=unitOf(o),late=isLate(o);
      return `<tr class="rowlink" data-act="pzOpen" data-id="${esc(o.id)}"><td class="tagsel">${pick(o)}</td><td><b>${esc(o.num)}</b><span class="sub num">${App.dt(o.createdAt)}</span></td><td>${esc(c.name||"—")}<span class="sub num">${esc(fmtPh(c.phone))}</span></td>
        <td><b>${esc(p.name||"—")}</b>${un?`<span class="sub"><span class="mono num">${esc(App.unitCode(un))}</span> · ${esc(App.whName(un.whId))}${pzAway(o)?' · <b class="warnc">другая точка</b>':""}</span>`:o.note?`<span class="sub">${esc(o.note)}</span>`:""}</td>
        <td class="n num">${money(o.price)}</td><td class="n num">${money(paid)}</td><td class="n num">${balance(o,left)}</td>
        <td>${pill(o)}${o.dueDate?`<span class="sub num ${late?"badc":""}">${App.dt(o.dueDate)}</span>`:""}</td>
        <td class="n row-ops">${actions(o,paid)}</td></tr>`}).join("")||'<tr><td colspan="9" class="empty">Предзаказов по выбранному фильтру нет</td></tr>'}
    </tbody></table></div>
    <div class="pz-mob-list">${list.length?`<label class="chk">${pickAll} Выбрать все (${list.length})</label>`:""}${list.map(o=>{const c=App.cust(o.customerId)||{},p=App.byId("products",o.productId)||{},paid=App.pzPaid(o),left=Math.max(0,App.moneyDiff(o.price,paid)),un=unitOf(o),late=isLate(o);
      return `<article class="pz-mcard" data-act="pzOpen" data-id="${esc(o.id)}">
        <div class="pz-mc-top">${pick(o)}<b>${esc(o.num)}</b><span class="muted num">${App.dt(o.createdAt)}</span>${pill(o)}</div>
        <div class="pz-mc-dev">${esc(p.name||"—")}</div>
        ${un?`<div class="pz-mc-sub"><span class="mono num">${esc(App.unitCode(un))}</span> · ${esc(App.whName(un.whId))}</div>`:""}
        <div class="pz-mc-sub">${esc(c.name||"—")}${c.phone?` · <span class="num">${esc(fmtPh(c.phone))}</span>`:""}</div>
        <div class="pz-mc-pay num"><span>Цена <b>${money(o.price)}</b></span><span>Внесено <b>${money(paid)}</b></span>${["waiting","arrived"].includes(o.status)?`<span>${left?"К доплате ":""}${balance(o,left)}</span>`:""}</div>
        ${o.dueDate||o.note?`<div class="pz-mc-foot">${o.dueDate?`<span class="num ${late?"badc":"muted"}">Срок: ${App.dt(o.dueDate)}${late?" (просрочен)":""}</span>`:""}${o.note?`<span class="muted">${esc(o.note)}</span>`:""}</div>`:""}
        ${actions(o,paid)}</article>`}).join("")||'<div class="empty">Предзаказов нет</div>'}</div></section>`}
};
function balance(o,left){
  if(!["waiting","arrived"].includes(o.status))return "–";
  return left?`<b>${money(left)}</b>`:'<span class="okc">Оплачен</span>';
}
ACT.pzTab=k=>{App.ui.pzTab=k;App.render()};
ACT.pzGoReceive=()=>{App.closeModal();location.hash="receive"};

/* ---------- новый предзаказ ---------- */
let PZ=null;
ACT.pzNew=(cid)=>{const c=typeof cid==="string"?App.cust(cid):null;
  PZ={phone:c?fmtPh(c.phone):"",name:c?c.name:"",mode:"apple",device:"",productId:"",family:"iPhone",modelId:"",mem:"",color:"",opts:{},price:"",deposit:"",method:"cash",due:dayIso(7),note:""};
  drawNew()};
function pzModel(){return App.byId("models",PZ.modelId)}
function pzName(){if(PZ.mode==="search"){const p=App.byId("products",PZ.productId);return p?p.name:""}const m=pzModel();return m?App.catalogName(m,PZ.mem,PZ.color,PZ.opts):""}
function keep(){[["pzDevice","device"],["pzPhone","phone"],["pzName","name"],["pzPrice","price"],["pzDep","deposit"],["pzMethod","method"],["pzDue","due"],["pzNote","note"]].forEach(([id,k])=>{const el=document.getElementById(id);if(el)PZ[k]=el.value})}
ACT.pzDueQ=n=>{const e=$("#pzDue");if(e){e.value=dayIso(+n);PZ.due=e.value;e.dispatchEvent(new Event("input",{bubbles:true}))}};
ACT.pzDepQ=v=>{const e=$("#pzDep");if(!e)return;const pr=Math.max(0,num(App.val("pzPrice")));
  const next=v.endsWith("%")?(pr>0?Math.round(App.kopeks(pr)*num(v.slice(0,-1))/100)/100:0):num(v);
  e.value=next>0?String(next):"0";PZ.deposit=e.value;e.classList.remove("err");e.dispatchEvent(new Event("input",{bubbles:true}))};
// Save the previous fields before changing the selection, never over the new price.
function drawNew(){const m=pzModel(),name=pzName(),ex=PZ.mode==="apple"&&name?S.products.find(p=>!p.archived&&p.name===name&&p.condition==="Новый"):PZ.mode==="search"?App.byId("products",PZ.productId):null;
  const stock=App.freeQty(ex);
  if(ex&&!PZ.price&&num(ex.price))PZ.price=String(num(ex.price));
  const chips=(kind,vals,cur)=>vals.map(v=>`<button type="button" class="chip ${cur===v?"on":""}" data-act="pzSet" data-id="${esc(kind+"|"+v)}">${esc(v)}</button>`).join("");
  const html=App.head("Новый предзаказ")+`<div class="form">
    ${App.fld("pzPhone","Телефон клиента",App.inp("pzPhone",PZ.phone,"tel","+7 900 000-00-00",'autocomplete="off"'))}${App.fld("pzName","Имя",App.inp("pzName",PZ.name,"text","Как обращаться"))}
    <span class="hint full" id="pzPhoneHint"></span>
    <div class="fld full"><label>Устройство</label><div class="seg"><button type="button" class="${PZ.mode==="apple"?"on":""}" data-act="pzMode" data-id="apple">Apple</button><button type="button" class="${PZ.mode==="search"?"on":""}" data-act="pzMode" data-id="search">Из базы</button><button type="button" class="${PZ.mode==="manual"?"on":""}" data-act="pzMode" data-id="manual">Вручную</button></div></div>
    ${PZ.mode==="apple"?`<div class="fld full"><div class="chips">${App.FAMILIES.filter(f=>App.models(f).length).map(f=>`<button type="button" class="chip ${PZ.family===f?"on":""}" data-act="pzFamily" data-id="${esc(f)}">${esc(f)}</button>`).join("")}</div></div>
      ${App.fld("pzModel","Модель",App.sel("pzModel",[["","Выберите модель…"],...App.models(PZ.family).map(x=>[x.id,x.name])],PZ.modelId),"full")}
      ${m&&m.memories.length?`<div class="fld full"><label>Память</label><div class="chips">${chips("mem",m.memories,PZ.mem)}</div></div>`:""}
      ${m&&m.colors.length?`<div class="fld full"><label>Цвет</label><div class="chips">${chips("color",m.colors,PZ.color)}</div></div>`:""}
      ${m?Object.entries(m.options||{}).map(([k,vals])=>`<div class="fld full"><label>${esc(k)}</label><div class="chips">${chips("opt:"+k,vals,PZ.opts[k]||"")}</div></div>`).join(""):""}`
    :PZ.mode==="manual"?`<div class="fld full"><label for="pzDevice">Название устройства</label>
      <input id="pzDevice" maxlength="180" required autocomplete="off" placeholder="Samsung Galaxy S25 256 ГБ, синий" value="${esc(PZ.device)}">
      <span class="hint">Укажите модель, память и цвет. Если такого устройства нет в базе, создадим карточку с поштучным учётом.</span></div>`
    :`<div class="fld full"><label for="pzQ2">Товар каталога</label><input id="pzQ2" type="search" autocomplete="off" placeholder="Название, артикул"><div id="pzBox" class="pick" hidden></div></div>`}
    ${PZ.mode==="manual"?"":`<div class="full dpname">${name?`<b>${esc(name)}</b> ${ex?(stock?`<span class="pill ok">в наличии ${stock} — сразу забронируем</span>`:'<span class="pill warn">нет в наличии — ждём поставку</span>'):'<span class="pill info">карточка будет создана</span>'}`:'<span class="muted">Выберите устройство</span>'}</div>`}
    ${App.fld("pzPrice","Цена для клиента, ₽",App.inp("pzPrice",PZ.price,"money","0"))}
    <div class="fld field-entry"><label for="pzDue">Ожидаемая дата поставки</label>${App.inp("pzDue",PZ.due,"date")}<div class="qk"><button type="button" class="chip" data-act="pzDueQ" data-id="3">3 дня</button><button type="button" class="chip" data-act="pzDueQ" data-id="7">Неделя</button><button type="button" class="chip" data-act="pzDueQ" data-id="14">2 недели</button><button type="button" class="chip" data-act="pzDueQ" data-id="30">Месяц</button></div></div>
    <div class="fld field-entry"><label for="pzDep">Предоплата, ₽</label>${App.inp("pzDep",PZ.deposit,"money","0")}<div class="qk"><button type="button" class="chip" data-act="pzDepQ" data-id="0">0 ₽</button><button type="button" class="chip" data-act="pzDepQ" data-id="5000">5 000 ₽</button><button type="button" class="chip" data-act="pzDepQ" data-id="10000">10 000 ₽</button><button type="button" class="chip" data-act="pzDepQ" data-id="20%">20%</button><button type="button" class="chip" data-act="pzDepQ" data-id="100%">100%</button></div>${App.shiftNote()}</div>
    ${App.fld("pzMethod","Способ предоплаты",App.sel("pzMethod",payOpts(),PZ.method))}
    ${App.fld("pzNote","Комментарий",App.inp("pzNote",PZ.note,"text","Пожелания клиента"),"full")}
  </div><div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="pzSave">Принять предзаказ</button></div>`;
  if($("#scrim").hidden)App.openModal(html,{wide:true});else{$("#modal").className="modal wide";$("#modal").innerHTML=html}
  const ms=$("#pzModel");if(ms)ms.onchange=()=>{keep();PZ.modelId=ms.value;PZ.mem="";PZ.color="";PZ.opts={};PZ.price="";drawNew();$("#pzModel").focus()};
  if(PZ.mode==="search"&&$("#pzQ2"))App.productPicker("pzQ2","pzBox",{inStock:false,onPick:p=>{keep();PZ.productId=p.id;PZ.price=num(p.price)?String(num(p.price)):"";drawNew();$("#pzPrice").focus()}});
  const ph=$("#pzPhone");if(ph){const lookup=App.contactLookup(ph,["pzName"]);const updPh=()=>{PZ.phone=ph.value;const c=lookup(),n=$("#pzName"),h=$("#pzPhoneHint");PZ.name=n.value;if(c){if(n&&!n.value){n.value=c.name||"";PZ.name=n.value}if(h){h.innerHTML=(c.blacklisted?'<span class="pill bad">Чёрный список</span> · ':'')+"В базе: <b>"+esc(c.name)+"</b>";h.className="full hint "+(c.blacklisted?"bad":"ok")}}else if(h){h.textContent=App.phoneKey(ph.value).length===10?"Новый клиент — добавится при сохранении":"";h.className="full hint"}};ph.addEventListener("input",updPh);if(ph.value)updPh()}
  const pr=$("#pzPrice"),dp=$("#pzDep");if(pr)pr.oninput=()=>{PZ.price=pr.value;pr.classList.remove("err")};if(dp)dp.oninput=()=>{PZ.deposit=dp.value;dp.classList.remove("err")}
}
ACT.pzMode=k=>{
  if(PZ.mode!==k){keep();PZ.mode=k;PZ.price="";drawNew()}
  $(k==="manual"?"#pzDevice":k==="search"?"#pzQ2":"#pzModel").focus();
};
ACT.pzFamily=f=>{keep();PZ.family=f;PZ.modelId=(App.models(f)[0]||{}).id||"";PZ.mem="";PZ.color="";PZ.opts={};PZ.price="";drawNew();$("#pzModel").focus()};
ACT.pzSet=v=>{keep();const [k,val]=v.split(/\|(.*)/s);if(k.startsWith("opt:")){const o=k.slice(4);PZ.opts[o]=PZ.opts[o]===val?"":val}else PZ[k]=PZ[k]===val?"":val;PZ.price="";drawNew();
  [...document.querySelectorAll('#modal [data-act=pzSet]')].find(b=>b.dataset.id===v)?.focus();
};
ACT.pzSave=(_,btn)=>run(btn,async()=>{keep();
  if(!App.validPhone(PZ.phone))throw new Error("Укажите телефон клиента — по нему сообщим о поступлении");
  const bad=(id,msg)=>{const e=document.getElementById(id);if(e){e.focus();e.classList.add("err")}throw new Error(msg)};
  const price=num(PZ.price),deposit=num(PZ.deposit);
  if(!(price>0))bad("pzPrice","Укажите цену больше нуля");
  if(deposit<0)bad("pzDep","Предоплата не может быть меньше нуля");
  if(deposit>price)bad("pzDep","Предоплата не может быть больше цены");
  const manual=PZ.mode==="manual",device=PZ.device.trim().replace(/\s+/g," ");
  if(manual&&!device)bad("pzDevice","Укажите название устройства");
  let pid=PZ.productId;
  if(PZ.mode==="apple"){const m=pzModel();if(!m)throw new Error("Выберите модель");
    pid=await App.api.rpc("preorder_catalog_product",{p:{model_id:m.id,memory:PZ.mem||null,color:PZ.color||null,attrs:Object.fromEntries(Object.entries(PZ.opts).filter(([k,v])=>v)),name:pzName(),price:num(PZ.price)}})}
  if(!manual&&!pid)throw new Error("Выберите устройство");
  const cid=await App.api.customer(PZ.phone,PZ.name.trim(),"Магазин");
  const id=await App.api.rpc(manual?"preorder_manual_create":"preorder_create",{p:{customer_id:cid,...(manual?{device_name:device}:{product_id:pid}),price:num(PZ.price),deposit:num(PZ.deposit),method:PZ.method,due_date:PZ.due||null,note:PZ.note,point_id:(App.point()||{}).id||null}});
  await App.reload(RL);App.closeModal();const o=App.byId("preorders",id);
  App.toast(o&&o.status==="arrived"?"Предзаказ принят, устройство забронировано":"Предзаказ принят — сообщим клиенту о поступлении");ACT.pzOpen(id)});

/* ---------- карточка предзаказа ---------- */
const PZ_FLOW=[["new","Принят"],["waiting","В поставке"],["arrived","В резерве"],["done","Выдан"]];
function pzFlowHtml(o){
  if(o.status==="cancelled")return `<div class="rflow-x"><span class="pill bad">Предзаказ отменён</span></div>`;
  const idx=o.status==="waiting"?1:o.status==="arrived"?2:3;
  return `<ol class="rflow">${PZ_FLOW.map(([k,l],i)=>`<li class="${i<idx?"done":i===idx?"cur":""}">${l}</li>`).join("")}</ol>`;
}
ACT.pzOpen=id=>{const o=App.byId("preorders",id);if(!o)return;
  const c=App.cust(o.customerId)||{},ph=fmtPh(c.phone),p=App.byId("products",o.productId)||{},paid=App.pzPaid(o),left=Math.max(0,App.moneyDiff(o.price,paid)),un=unitOf(o),open=["waiting","arrived"].includes(o.status),late=isLate(o);
  const ops=S.cashops.filter(x=>x.ref===o.num).sort((a,b)=>String(a.at).localeCompare(String(b.at)));
  const byName=o.by&&App.nameOf(o.by)!=="Не указан"?App.nameOf(o.by):"";
  const ptName=o.pointId?(App.byId("points",o.pointId)||{}).name||"":"";
  const opLabel=x=>x.note||(num(x.amount)<0?"Возврат предоплаты":"Предоплата за предзаказ");
  const banner=o.status==="arrived"
    ?`<div class="rnext ok"><p>Устройство поступило и забронировано${un?` (<b>${esc(App.unitCode(un))}</b> · ${esc(App.whName(un.whId))})`:""}. ${left?`К доплате <b>${money(left)}</b>.`:"Оплачено полностью."}</p><div class="rnext-b">${App.can("sale")?`<button class="btn pri" data-act="pzSell" data-id="${esc(o.id)}">Выдать клиенту</button>`:""}<button class="btn" data-act="pzMsg" data-id="${esc(o.id)}">Сообщить клиенту</button></div></div>`
    :o.status==="waiting"
    ?`<div class="rnext ${late?"bad":"warn"}"><p>${late?`Поставка задерживается (срок был ${App.dt(o.dueDate)}). Предупредите клиента или обновите дату.`:`Ожидаем поступление устройства${o.dueDate?" до "+App.dt(o.dueDate):""}. При приёмке на склад CRM автоматически поставит экземпляр в резерв.`}</p><div class="rnext-b"><button class="btn sm" data-act="pzMsg" data-id="${esc(o.id)}">Написать клиенту</button>${App.can("receive")?`<button type="button" class="btn sm" data-act="pzGoReceive">Перейти в приёмку</button>`:""}</div></div>`
    :"";
  App.openModal(App.head("Предзаказ "+esc(o.num),pill(o))+`
    ${pzFlowHtml(o)}${banner}
    <section class="rblk" style="margin:12px 0"><div class="rpay num">
      <div><span>Цена для клиента</span><b>${money(o.price)}</b></div>
      <div><span>Внесено</span><b>${money(paid)}</b></div>
      <div><span>${open?"К доплате":"Остаток"}</span><b class="${left>0&&open?"okc":""}">${money(open?left:0)}</b></div>
    </div></section>
    <dl class="kv">
      <dt>Клиент</dt><dd><button class="linkbtn" data-act="openClient" data-id="${esc(o.customerId)}"><b>${esc(c.name||"—")}</b></button>${ph?` · <a class="num" href="tel:+7${App.phoneKey(c.phone)}">${esc(ph)}</a>`:""}</dd>
      <dt>Устройство</dt><dd>${App.can("stock")||App.can("sale")?`<button class="linkbtn" data-act="openProduct" data-id="${esc(o.productId)}">${esc(p.name||"—")}</button>`:esc(p.name||"—")}</dd>
      ${un?`<dt>Забронирован IMEI</dt><dd><button class="linkbtn mono num" data-act="openUnit" data-id="${esc(un.id)}">${esc(App.unitCode(un))}</button> · ${esc(App.whName(un.whId))}${pzAway(o)?` <span class="pill warn">не на точке клиента</span> <button class="btn sm" data-act="pzMove" data-id="${esc(o.id)}">Переместить на точку</button>`:""}</dd>`:""}
      <dt>Принят</dt><dd class="num">${[App.dtt(o.createdAt),byName,ptName].filter(Boolean).join(" · ")}</dd>
      ${o.dueDate?`<dt>Ожидаемая дата</dt><dd class="num ${late?"badc":""}">${App.dt(o.dueDate)}${late?" · срок прошёл":""}</dd>`:""}
      ${o.arrivedAt?`<dt>Поступил на склад</dt><dd class="num">${App.dtt(o.arrivedAt)}</dd>`:""}
      ${o.note?`<dt>Комментарий</dt><dd>${esc(o.note)}</dd>`:""}
      ${o.cancelReason?`<dt>Причина отмены</dt><dd>${esc(o.cancelReason)}</dd>`:""}
      ${o.saleId?`<dt>Чек продажи</dt><dd><button class="btn sm" data-act="openSale" data-id="${esc(o.saleId)}">${esc((App.byId("sales",o.saleId)||{}).num||"Открыть чек")}</button></dd>`:""}
    </dl>
    ${ops.length?`<h3 class="sub-h">История оплат</h3><div class="tbl-wrap"><table><tbody>${ops.map(x=>`<tr><td class="num">${App.dtt(x.at)}</td><td>${esc(opLabel(x))}</td><td>${esc(App.PAYALL[x.method]||x.method)}</td><td class="n num ${num(x.amount)<0?"badc":"okc"}">${money(x.amount)}</td></tr>`).join("")}</tbody></table></div>`:""}
    <div class="acts">
      ${open&&App.can("sale")?`<button class="btn ghost danger" data-act="pzCancel" data-id="${esc(o.id)}">Отменить</button><button class="btn" data-act="pzEdit" data-id="${esc(o.id)}">Изменить</button>${paid<o.price?`<button class="btn" data-act="pzPay" data-id="${esc(o.id)}">+ Доплата</button>`:""}`:""}
      ${open?`<button class="btn" data-act="pzMsg" data-id="${esc(o.id)}">Сообщение</button>`:""}
      <button class="btn" data-act="pzPrint" data-id="${esc(o.id)}">Квитанция</button>
      ${o.status==="arrived"&&App.can("sale")?`<button class="btn pri" data-act="pzSell" data-id="${esc(o.id)}">Выдать клиенту</button>`:""}
    </div>`,{wide:true})};

/* ---------- уведомление клиенту по предзаказу ---------- */
ACT.pzMsg=id=>{
  const o=App.byId("preorders",id);if(!o)return;
  const c=App.cust(o.customerId)||{},p=App.byId("products",o.productId)||{},st=App.settings(),pt=App.byId("points",o.pointId)||{};
  const paid=App.pzPaid(o),left=Math.max(0,App.moneyDiff(o.price,paid)),tel=App.phoneKey(c.phone),addr=pt.address||st.address||"";
  const txt=o.status==="arrived"
    ?`Здравствуйте${c.name?", "+c.name:""}! ${st.shopName||"iCase"}: ваше устройство ${p.name||""} по предзаказу ${o.num} поступило и забронировано за вами.${left?" К доплате при получении "+money(left)+".":" Заказ полностью оплачен."} Ждём вас${addr?" по адресу "+addr:""}!`
    :isLate(o)
    ?`Здравствуйте${c.name?", "+c.name:""}! ${st.shopName||"iCase"}: по вашему предзаказу ${o.num} (${p.name||""}) поставка немного задерживается. Держим заказ на контроле и сразу сообщим о поступлении!`
    :`Здравствуйте${c.name?", "+c.name:""}! ${st.shopName||"iCase"}: ваш предзаказ ${o.num} на ${p.name||""} принят. Цена зафиксирована: ${money(o.price)}${paid?", внесена предоплата "+money(paid):""}.${o.dueDate?" Ожидаемая дата поступления — "+App.dt(o.dueDate)+".":""} Сообщим сразу по приходу!`;
  App.openModal(App.head("Сообщение клиенту · "+esc(o.num))+`
    ${App.fld("pzmT","Текст сообщения",`<textarea id="pzmT" rows="5">${esc(txt)}</textarea>`,"full")}
    <div class="acts">
      <button class="btn" data-act="pzOpen" data-id="${esc(id)}">Назад</button>
      <button class="btn" data-act="pzMsgCopy">Скопировать</button>
      ${tel?`<a class="btn" href="https://wa.me/7${tel}?text=${encodeURIComponent(txt)}" target="_blank" rel="noopener">WhatsApp</a><a class="btn" href="https://t.me/+7${tel}" target="_blank" rel="noopener">Telegram</a><a class="btn pri" href="sms:+7${tel}?body=${encodeURIComponent(txt)}">SMS</a>`:""}
    </div>`);
};
ACT.pzMsgCopy=()=>ACT.copyTxt?ACT.copyTxt(App.val("pzmT")):navigator.clipboard.writeText(App.val("pzmT"));

const topUpKey=id=>["icase_preorder_pay",App.me.id,id].join(":");
function pendingTopUp(id){
  const raw=localStorage.getItem(topUpKey(id));
  if(raw===null)return null;
  const op=JSON.parse(raw);
  if(!op?.p_request||op.p_id!==id||!App.isAmount(op.p_amount)||!Object.hasOwn(App.PAY,op.p_method))
    throw Error("Проверьте историю доплат");
  return op;
}
ACT.pzPay=id=>{
  const o=App.byId("preorders",id);if(!o||!App.can("sale"))return;
  let op;
  try{op=pendingTopUp(id)}catch{return App.toast("Не удалось проверить доплату. Сверьте историю и проверьте память браузера")}
  const left=Math.max(0,App.moneyDiff(o.price,App.pzPaid(o)));
  App.openModal(App.head("Доплата · "+esc(o.num))+`<div class="form">
    ${App.fld("ppAmt","Сумма, ₽",App.inp("ppAmt",String(op?.p_amount??left),"money","",op?"disabled":`max="${left}"`))}
    ${App.fld("ppM","Способ",App.sel("ppM",payOpts(),op?.p_method||"cash",op?"disabled":""))}
    <div class="fld full">${App.shiftNote()}</div></div>
    <div id="ppStatus" role="alert">${op?"Ответ не подтверждён. Не берите деньги повторно. Продолжите ту же операцию.":""}</div>
    <div class="acts"><button class="btn" data-act="pzOpen" data-id="${esc(id)}">Назад</button>
    <button class="btn pri" data-act="pzPayGo" data-id="${esc(id)}" data-request="${esc(op?.p_request||"")}">${op?"Повторить тот же запрос":"Принять доплату"}</button></div>`);
};
ACT.pzPayGo=(id,btn)=>run(btn,async()=>{
  const key=topUpKey(id),status=$("#ppStatus");
  let op;
  try{
    op=pendingTopUp(id);
    if((op?.p_request||"")!==btn.dataset.request)return ACT.pzPay(id);
    if(!op){
      const cents=App.amountCents(App.val("ppAmt"));
      if(!(cents>0))return void(status.textContent="Укажите положительную сумму с точностью до копейки");
      op={p_request:App.uuid(),p_id:id,p_amount:cents/100,p_method:App.val("ppM")};
      localStorage.setItem(key,JSON.stringify(op));
    }
  }catch{return void(status.textContent="Проверьте память браузера и историю доплат. Запрос не отправлен.")}
  const clear=()=>{if(pendingTopUp(id)?.p_request===op.p_request)localStorage.removeItem(key)};
  btn.dataset.request=op.p_request;
  $("#ppAmt").disabled=$("#ppM").disabled=true;
  let confirmed=false;
  try{
    const result=await App.api.rpc("preorder_pay_once",op);
    if(result!==op.p_request)throw Error("Нет подтверждения");
    confirmed=true;
    if(!await App.reload(RL))throw Error("Не удалось обновить историю");
    clear();
  }catch(e){
    if(!confirmed&&(e.topUpRejected||e.denied)){
      clear();
      if(btn.isConnected){
        $("#ppAmt").disabled=$("#ppM").disabled=false;
        btn.dataset.request="";
        btn.textContent="Принять доплату";
        status.textContent=e.message;
      }
      return;
    }
    status.textContent=(confirmed?"Доплата проведена. Обновите историю.":"Ответ не подтверждён.")+" Не берите деньги повторно.";
    btn.textContent="Повторить тот же запрос";
    return;
  }
  App.toast("Доплата подтверждена");
  if(btn.isConnected)ACT.pzOpen(id);
});

ACT.pzEdit=id=>{const o=App.byId("preorders",id),mgr=App.isApprover&&App.isApprover();
  App.openModal(App.head("Изменить · "+esc(o.num))+`<div class="form">${App.fld("peP","Цена, ₽",App.inp("peP",String(num(o.price)),"money","",mgr?`min="${App.pzPaid(o)}"`:"disabled"))}${App.fld("peD","Ожидаемая дата",App.inp("peD",o.dueDate||"","date"))}
    ${App.fld("peN","Комментарий",App.inp("peN",o.note||""),"full")}</div>${mgr?"":'<p class="muted">Цену меняет управляющий или владелец.</p>'}
    <div class="acts"><button class="btn" data-act="pzOpen" data-id="${esc(id)}">Назад</button><button class="btn pri" data-act="pzEditGo" data-id="${esc(id)}">Сохранить</button></div>`)};
ACT.pzEditGo=(id,btn)=>run(btn,async()=>{const o=App.byId("preorders",id),p={due_date:App.val("peD")||null,note:App.val("peN")};const np=num(App.val("peP"));if(np!==num(o.price))p.price=np;
  await App.api.rpc("preorder_update",{p_id:id,p});await App.reload(["preorders","log"]);ACT.pzOpen(id)});

/* ---------- выдача предзаказа с поддержкой разделения оплаты ---------- */
ACT.pzSell=id=>{
  if(App.ws!=="pos"&&!App.enterWorkspace("pos","preorders"))return;
  const o=App.byId("preorders",id),p=App.byId("products",o.productId)||{},paid=App.pzPaid(o),left=Math.max(0,App.moneyDiff(o.price,paid)),un=unitOf(o);
  App.openModal(App.head("Выдача · "+esc(o.num))+`
    <section class="rblk">
      <dl class="kv">
        <dt>Устройство</dt><dd><b>${esc(p.name||"—")}</b>${un?` · <span class="mono num">${esc(App.unitCode(un))}</span> (${esc(App.whName(un.whId))})`:""}</dd>
        <dt>Цена предзаказа</dt><dd class="num">${money(o.price)}</dd>
        <dt>Зачёт предоплаты</dt><dd class="num">${money(paid)}</dd>
      </dl>
      <div class="total num" style="margin-top:10px"><span>К оплате при выдаче</span><b id="psDue">${money(left)}</b></div>
      ${left>0?`
        <div class="paym" style="margin-top:10px">${payOpts().map(([m,l])=>`<button type="button" class="paybtn" data-act="psAll" data-id="${m}">${l}</button>`).join("")}</div>
        <details class="paysplit"><summary>Разделить оплату (наличные + карта / QR)</summary><div class="paygrid">${payOpts().map(([m,l])=>`<div class="fld"><label for="ps_${m}">${l}</label><div class="row-f">${App.inp("ps_"+m,"","money","0")}<button type="button" class="btn sm" data-act="psAll" data-id="${m}">Всё</button></div></div>`).join("")}</div></details>
        ${App.shiftNote()}
      `:'<p class="muted" style="margin-top:8px">Предзаказ оплачен полностью — при выдаче пробьётся чек с зачётом предоплаты.</p>'}
    </section>
    <div class="acts"><button class="btn" data-act="pzOpen" data-id="${esc(id)}">Назад</button><button class="btn pri" data-act="pzSellGo" data-id="${esc(id)}">Продать и выдать чек</button></div>`,{wide:true});
  if(left>0){
    const upd=()=>{
      const {valid,got,rest}=App.splitPayment("ps_",left),el=$("#psDue");
      if(el){
        el.textContent=!valid?"Проверьте суммы до копейки":rest===0?"Сумма верна · "+money(left):!got?money(left):rest>0?"не хватает "+money(rest):"внесено больше на "+money(-rest);
        el.className=!valid?"bad":rest===0?"ok":got?"bad":"";
      }
      document.querySelectorAll("#modal .paybtn").forEach(b=>b.classList.toggle("on",num(App.val("ps_"+b.dataset.id))>0));
    };
    ACT.psAll=m=>{Object.keys(App.PAY).forEach(k=>{const el=document.getElementById("ps_"+k);if(el)el.value=k===m?String(left):""});upd()};
    document.querySelectorAll("#modal input[id^='ps_']").forEach(e=>e.addEventListener("input",upd));
    ACT.psAll("card");
  }
};
ACT.pzSellGo=(id,btn)=>run(btn,async()=>{
  const o=App.byId("preorders",id),left=Math.max(0,App.moneyDiff(o.price,App.pzPaid(o)));
  let pays=[];
  if(left>0){
    const split=App.splitPayment("ps_",left);
    if(!split.valid)throw new Error("Проверьте суммы до копейки");
    if(!split.got)throw new Error("Выберите способ оплаты остатка");
    if(split.rest!==0)throw new Error("Сумма оплаты не сходится с остатком "+money(left));
    pays=split.payments;
  }
  const sid=await App.api.rpc("preorder_sell",{p_id:id,p_payments:pays,p_wh:null});
  await App.reload(RL.concat(["sales","stock","movements","bonusops"]));App.closeModal();App.toast("Предзаказ выдан, чек оформлен");if(sid&&ACT.openSale)ACT.openSale(sid)});

ACT.pzCancel=id=>{const o=App.byId("preorders",id),paid=App.pzPaid(o),mgr=App.isApprover&&App.isApprover();
  App.openModal(App.head("Отмена · "+esc(o.num))+`<div class="form">${paid>0?App.fld("pcR","Вернуть клиенту, ₽",App.inp("pcR",String(paid),"money","",mgr?"":"disabled"))+App.fld("pcM","Способ возврата",App.sel("pcM",payOpts(),(S.cashops.find(x=>x.ref===o.num&&x.type==="prepay")||{}).method||"cash")):""}
    ${App.fld("pcW","Причина",App.inp("pcW","","text","Причина отмены"),"full")}</div>
    ${paid>0&&!mgr?'<p class="muted">Удержать часть предоплаты может только управляющий.</p>':""}${o.unitId?'<p class="muted">Бронь снимется — экземпляр перейдёт следующему в очереди или вернётся в свободную продажу.</p>':""}
    ${paid>0?App.shiftNote():""}
    <div class="acts"><button class="btn" data-act="pzOpen" data-id="${esc(id)}">Назад</button><button class="btn danger" data-act="pzCancelGo" data-id="${esc(id)}">Отменить предзаказ</button></div>`)};
ACT.pzCancelGo=(id,btn)=>run(btn,async()=>{if(!App.confirm2(btn,"Отменить? Нажмите ещё раз"))return;const o=App.byId("preorders",id),paid=App.pzPaid(o);
  if(paid>0&&!(App.amountCents(App.val("pcR"))<=App.kopeks(paid)))throw new Error("Проверьте сумму возврата");
  if(paid>0&&App.val("pcM")==="cash"){const m=App.drawerShort(num(App.val("pcR")),o.pointId);if(m)throw new Error(m)}
  await App.api.rpc("preorder_cancel",{p_id:id,p_refund:paid>0?num(App.val("pcR")):0,p_method:paid>0?App.val("pcM"):"cash",p_reason:App.val("pcW")});
  await App.reload(RL);App.toast("Предзаказ отменён");ACT.pzOpen(id)});

/* ---------- устройство пришло на другую точку: переместить к клиенту ---------- */
function pzAway(o){const un=unitOf(o);if(!un||!o.pointId||o.status!=="arrived")return false;const w=App.byId("warehouses",un.whId);return !w||w.pointId!==o.pointId}
const pzWhs=o=>App.retailWhs().filter(w=>w.pointId===o.pointId);
ACT.pzMove=id=>{const o=App.byId("preorders",id),ws=pzWhs(o),pt=App.byId("points",o.pointId)||{};if(!ws.length)return App.toast("У точки «"+(pt.name||"")+"» нет складов");
  const def=(ws.find(w=>w.id===pt.cashWh)||ws[0]).id;
  App.openModal(App.head("Переместить · "+esc(o.num))+`<p>Экземпляр переедет со склада «${esc(App.whName(unitOf(o).whId))}» на склад точки клиента. Бронь сохраняется.</p>
    <div class="form">${App.fld("pmW","На склад",App.sel("pmW",ws.map(w=>[w.id,w.name]),def),"full")}</div>
    <div class="acts"><button class="btn" data-act="pzOpen" data-id="${esc(id)}">Назад</button><button class="btn pri" data-act="pzMoveGo" data-id="${esc(id)}">Переместить</button></div>`)};
ACT.pzMoveGo=(id,btn)=>run(btn,async()=>{await App.api.rpc("preorder_move",{p_id:id,p_wh:App.val("pmW")});await App.reload(RL.concat(["stock","movements"]));App.toast("Перемещено");ACT.pzOpen(id)});

/* ---------- задачи: просроченные предзаказы; переход из задачи в предзаказ ---------- */
let pzTaskAt=0;
const at=App.autoTasks;if(at)App.autoTasks=async function(force){const r=await at.apply(this,arguments);
  if(!App.me.role||!App.can("sale")||(!force&&Date.now()-pzTaskAt<10*60e3))return r;pzTaskAt=Date.now();
  const t0=dayIso(0),rows=[];
  S.preorders.filter(o=>o.status==="waiting"&&o.dueDate&&o.dueDate<t0).forEach(o=>{const key="po-late-"+o.num;if(S.tasks.some(t=>t.autoKey===key))return;const c=App.cust(o.customerId)||{};
    rows.push({auto_key:key,title:`Предзаказ ${o.num} задерживается: предупредить клиента и уточнить срок поставки`,due_date:t0,note:[c.name,fmtPh(c.phone),(App.byId("products",o.productId)||{}).name].filter(Boolean).join(" · "),customer_id:o.customerId,ref_type:"preorder",ref_id:o.id,point_id:o.pointId||null})});
  if(rows.length){try{await App.api.insertMany("tasks",rows);await App.reload(["tasks"])}catch(e){console.warn(e)}}
  return r};
const to=ACT.taskOpen;if(to)ACT.taskOpen=function(id){const t=S.tasks.find(x=>x.id===id);if(t&&t.refType==="preorder"&&t.refId&&App.byId("preorders",t.refId))return ACT.pzOpen(t.refId);return to.apply(this,arguments)};

/* ---------- печать: квитанция клиенту ---------- */
ACT.pzPrint=id=>{const o=App.byId("preorders",id),c=App.cust(o.customerId)||{},p=App.byId("products",o.productId)||{},paid=App.pzPaid(o),un=unitOf(o);
  const meta=[["Клиент",c.name||""],["Телефон",fmtPh(c.phone)]];
  if(o.by&&App.nameOf(o.by)!=="Не указан")meta.push(["Принял",App.nameOf(o.by)]);
  meta.push(["Ожидаемая дата",o.dueDate?App.dt(o.dueDate):"по поступлении"]);
  if(un)meta.push(["Забронирован IMEI / S/N",App.unitCode(un)]);
  const body=App.docHead("Предзаказ",o.num,App.dt(o.createdAt),o.pointId)
    +App.docMeta(meta)
    +App.docTable([["Устройство"],["Цена","n"],["Внесено","n"],["К доплате","n"]],[[p.name||"",money(o.price),money(paid),money(["waiting","arrived"].includes(o.status)?Math.max(0,App.moneyDiff(o.price,paid)):0)]])
    +`<p class="note">Статус: ${esc(status(o)[0])}.</p>`
    +(o.status==="waiting"?`<p class="note">Цена устройства зафиксирована на дату предзаказа. Когда устройство поступит, мы забронируем его за вами и сообщим по телефону ${esc(fmtPh(c.phone))}. Предоплата возвращается при отмене предзаказа.</p>`:"")
    +(o.note?`<p class="note">Комментарий: ${esc(o.note)}</p>`:"")+`<div class="sg"><div>Продавец</div><div>Клиент</div></div>`;
  App.printHtml(App.docPage("Предзаказ "+o.num,body))};

/* ---------- касса: кнопка и пришедшие предзаказы; карточка клиента ---------- */
App.pzStrip=()=>{if(!App.can("sale"))return "";const pt=(App.point()||{}).id,ar=App.pzArrived(pt);
  return `<button class="btn sm" data-act="pzNew">+ Предзаказ</button>${ar.length?`<span class="muted">Предзаказы пришли:</span>${ar.slice(0,3).map(o=>{const c=App.cust(o.customerId)||{};return `<button class="btn sm" data-act="pzOpen" data-id="${esc(o.id)}">${esc(o.num)} · ${esc((c.name||"").split(" ")[0]||"")}</button>`}).join("")}${ar.length>3?`<a class="btn sm ghost" href="#preorders">ещё ${ar.length-3}</a>`:""}`:""}`};
const ce=App.clientExtra;App.clientExtra=function(id){const l=App.grpOf(S.preorders,"customerId",id);
  return (l.length?`<section><h3 class="sub-h">Предзаказы</h3><div class="list-mini">${l.map(o=>`<button data-act="pzOpen" data-id="${esc(o.id)}"><span>${esc(o.num)} · ${esc((App.byId("products",o.productId)||{}).name||"")}</span>${pill(o)}</button>`).join("")}</div>
    ${App.can("sale")?`<button class="btn sm" data-act="pzNew" data-id="${esc(id)}">+ Предзаказ</button>`:""}</section>`:"")+(ce?ce(id):"")};
})();
