/* iCase CRM v3 · Ремонт: приём, диагностика, работы и запчасти, оплата, выдача, гарантия, квитанции */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
TITLES.repairs="Ремонт";
Object.assign(App.ui,{repFilter:"all",repQ:"",repMaster:"",rdMode:"list",repPartInSvc:false});
const run=async(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;try{await fn()}catch(e){App.toast(e.message)}finally{if(btn&&document.body.contains(btn))btn.disabled=false}};
const RL=["repairs","cashops","products","stock","movements","log"];
const masters=()=>S.staff.filter(s=>s.active!==false&&["master","owner","manager"].includes(s.role));
App.canViewRepair=r=>!!r&&App.can("repair")&&(App.can("allPoints")||!!App.point()?.id&&r.pointId===App.point().id);
function enterRepair(id){
  if(id&&!App.canViewRepair(App.byId("repairs",id))){App.toast("Заказ недоступен");return false}
  return App.ws==="service"?App.wsAllowed("service"):App.enterWorkspace("service");
}
const fmtPh=ph=>ph?(App.fmtPhone(ph)||ph):"";
App.repDue=r=>Math.max(0,App.moneyDiff(App.repairTotal(r),App.repairPaid(r)));
App.repWarrantyEnd=r=>r.status==="done"&&r.closedAt&&num(r.warrantyDays)>0?new Date(+new Date(r.closedAt)+num(r.warrantyDays)*864e5):null;
const inWarranty=r=>{const e=App.repWarrantyEnd(r);return e&&e>new Date()};

/* ---------- доска ---------- */
/* с какого момента ремонт в текущем статусе */
App.repStAt=r=>{const h=r.history||[];let at=null;for(let i=h.length-1;i>=0;i--){if(h[i].status!==r.status)break;at=h[i].at}return at||r.createdAt};
const AGE={new:["ждёт мастера",1],diag:["на диагностике",2],approve:["ждём ответа",1],parts:["ждёт запчасть",5]};
const ageHtml=r=>{const a=AGE[r.status];if(!a)return "";const d=App.days(App.repStAt(r));return d>=a[1]?`<span class="pill ${d>=a[1]*2?"bad":"warn"}">${a[0]} ${d} дн.</span>`:""};
/* следующий шаг прямо с карточки, без открытия ремонта */
const quick=r=>r.status==="new"&&App.can("repairWork")?["repNext","В диагностику"]:r.status==="work"&&App.can("repairWork")?["repReady","Ремонт готов"]:r.status==="ready"&&App.can("repair")?["repIssue","Выдать клиенту"]:null;
/* срочные сверху: в работе — по сроку, готовые — кто дольше ждёт */
const urgKey=r=>r.status==="ready"?"1"+String(r.readyAt||""):"0"+(r.dueDate||"9999-12-31")+String(r.createdAt||"");
function card(r){
  const q=quick(r);return `<div class="rwrap${q?" hasq":""}">${cardBtn(r)}${q?`<button type="button" class="btn sm rquick ${r.status==="ready"?"pri":""}" data-act="${q[0]}" data-id="${esc(r.id)}">${q[1]}</button>`:""}</div>`}
function cardBtn(r){
  const c=App.cust(r.customerId)||{},ph=fmtPh(c.phone),late=App.isLate(r),stored=App.isStored(r),due=App.repDue(r),tot=App.repairTotal(r),age=ageHtml(r);
  return `<button class="rcard ${late?"late":""} ${r.status==="ready"?"ready":""}" data-act="openRepair" data-id="${esc(r.id)}">
    <div class="rc-h"><b>${esc(r.num)}</b>${r.warrantyOf?'<span class="pill info">гарантия</span>':""}</div>
    <div class="rc-dev">${esc(r.device)}</div>${age?`<div>${age}</div>`:""}<div class="rc-m">${esc(r.problem)}</div>
    <div class="rc-m">${esc(c.name||"—")}${ph?` · <span class="phone num">${esc(ph)}</span>`:""}</div>
    <div class="rc-f">${r.masterId||r.master?`<span>${esc(App.nameOf(r.masterId)||r.master)}</span>`:r.status==='new'&&age?'':'<span class="badc">мастер не назначен</span>'}
      <span>${late?`<span class="pill bad">срок ${App.dt(r.dueDate)}</span>`:stored?`<span class="pill warn">ждёт ${App.days(r.readyAt)} дн.</span>`:r.dueDate&&App.ACTIVE.includes(r.status)?"до "+App.dt(r.dueDate):App.dt(r.createdAt)}</span></div>
    <div class="rc-f num">${due===tot&&due?"":`<span class="muted">${tot?money(tot):"оценка после диагностики"}</span>`}${due?`<b>к оплате ${money(due)}</b>`:tot?'<span class="okc">оплачен</span>':""}</div></button>`;
}
VIEWS.repairs={
  ownSearch:true,
  actions:()=>(App.can("settings")?'<button class="btn" data-act="openDocTpl" data-id="repair_order">Бланки</button>':'<button class="btn" data-act="printBlankForm" data-id="repair_intake">Пустой бланк</button>')+(App.can("repair")?'<button class="btn pri" data-act="newRepair">+ Принять в ремонт</button>':""),
  render(){
    const u=App.ui,q=u.repQ.trim().toLowerCase(),qk=App.phoneKey(u.repQ);
    const orders=S.repairs.filter(App.canViewRepair);
    const base=orders.filter(r=>{
      if(u.repMaster&&(u.repMaster==="__none"?!!r.masterId:u.repMaster==="__minefree"?(r.masterId&&r.masterId!==App.me.id):r.masterId!==u.repMaster))return false;
      if(!q)return true;
      const c=App.cust(r.customerId)||{};
      return [r.num,r.device,r.imei,r.problem,r.diagnosis,c.name,c.phone,fmtPh(c.phone)].join(" ").toLowerCase().includes(q)||(qk.length>=4&&App.phoneKey(c.phone).includes(qk));
    });
    if(u.rdMode!=="board")return App.orderList(base);
    const list=App.boardOrders(base).filter(r=>App.ACTIVE.includes(r.status)).sort((a,b)=>urgKey(a).localeCompare(urgKey(b)));
    const cols=App.RSTAT.filter(s=>App.ACTIVE.includes(s[0]));
    return `${App.boardFilters(orders)}
      <div class="rboard">${cols.map(([s,l])=>{const rs=list.filter(r=>r.status===s);return `<div class="rcol ${rs.length?"has-items":"is-empty"}"><button type="button" class="rcol-h" data-act="repFilter" data-id="${s}" title="Открыть в заказах"><span>${esc(l)}</span><b class="num">${rs.length}</b></button>${rs.map(card).join("")}</div>`}).join("")}</div>`;
  }
};

/* строка ремонта для коротких списков (сводка, клиент) */
App.repMini=r=>{const c=App.cust(r.customerId)||{},ph=fmtPh(c.phone),due=App.repDue(r);return `<button data-act="openRepair" data-id="${esc(r.id)}"><span>${esc(r.num)} · ${esc(r.device)}<small>${esc(c.name||"—")}${ph?" · "+esc(ph):""}${r.readyAt?" · готов "+App.dt(r.readyAt):""}</small></span>${due?`<b class="num">${money(due)}</b>`:'<span class="pill ok">оплачен</span>'}</button>`};

/* ---------- приём: по шагам — клиент, устройство, неисправность, осмотр, сроки и оплата ---------- */
const QK={
  rProblem:["Разбит экран","Не заряжается","Быстро садится батарея","Не включается","Попала вода","Не работает камера","Плохо слышно собеседника","Не работает Face ID","Нет сети"],
  rLook:["Без видимых повреждений","Царапины на корпусе","Сколы на рамке","Трещина задней крышки","Вмятины","Следы вскрытия"],
  rKit:["Только устройство","Без SIM","С SIM-картой","В чехле","Зарядка","Коробка"]};
const chips=id=>`<div class="qk">${QK[id].map(t=>`<button type="button" class="chip" data-act="repQk" data-id="${esc(id+"|"+t)}">${esc(t)}</button>`).join("")}</div>`;
ACT.repQk=v=>{const [id,t]=v.split(/\|(.*)/s),el=document.getElementById(id);if(!el)return;const cur=el.value.trim();
  if(cur.split(/,\s*/).includes(t))return;el.value=cur?cur.replace(/[.,\s]+$/,"")+", "+t:t;el.dispatchEvent(new Event("input",{bubbles:true}));el.focus()};
const dayIso=n=>{const d=new Date(Date.now()+n*864e5);return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
ACT.repDueQ=n=>{const e=$("#rDue");if(e){e.value=dayIso(+n);e.dispatchEvent(new Event("input",{bubbles:true}))}};
ACT.repPreQ=v=>{const e=$("#rPre");if(!e)return;const est=Math.max(0,num(App.val("rEst")));
  const next=v==="50%"?(est>0?Math.round(App.kopeks(est)/2)/100:0):num(v);
  e.value=next>0?String(next):"";e.dispatchEvent(new Event("input",{bubbles:true}))};
ACT.repScanImei=()=>{if(!App.scan)return App.toast("Сканер недоступен");App.scan({title:"Наведите на IMEI или серийный номер",onCode:c=>{const i=$("#rImei");if(i){i.value=c;i.dispatchEvent(new Event("input",{bubbles:true}))}return false}})};
const sec=(n,t,body,note="")=>`<section class="rsec"><h3><i>${n}</i>${t}${note?`<small>${note}</small>`:""}</h3><div class="form">${body}</div></section>`;
const office=pt=>`<span class="od-office">${esc(pt?.name||'Точка не выбрана')}</span>`;
const orderDetails=()=>({kind:App.val('rKind'),brand:App.val('rBrand'),color:App.val('rColor'),email:App.val('rEmail'),telegram:App.val('rTelegram'),comment:App.val('rComment'),urgent:$('#rUrgent').checked,informed:$('#rInformed').checked});
function orderIntake(pre,c,st,ms,meM){
  const text=(id,label,v='',attr='')=>App.fld(id,label,App.inp(id,v,'text','',attr));
  const suggest=(id,label,opts)=>text(id,label,'',`list="${id}List"`)+`<datalist id="${id}List">${opts.map(v=>`<option value="${esc(v)}"></option>`).join('')}</datalist>`;
  const quick=id=>`<details class="od-quick"><summary>Подсказки</summary>${chips(id)}</details>`;
  const toggle=(id,label)=>`<label class="od-toggle">${label}: <input type="checkbox" id="${id}"><span></span></label>`;
  return App.head('Новый заказ',office(App.point()))+`<div class="rin od-intake">
    ${sec(1,'Тип заказа',`<div class="od-type-value">${pre.warrantyOf?'Гарантийный · '+esc(pre.warrantyNum):'Платный'}</div>`)}
    ${sec(2,'Клиент',`${text('rName','Имя',c?.name||'')}
      ${App.fld('rPhone','Телефон',App.inp('rPhone',c?fmtPh(c.phone):'','tel','','autocomplete="off" required'))}
      <div class="full" id="rCust"></div>
      ${App.fld('rEmail','Email',App.inp('rEmail',c?.email||'','email'))}
      ${App.fld('rSrc','Рекламный источник',App.sel('rSrc',App.SOURCES))}
      ${text('rTelegram','Телеграм','','placeholder="@имя"')}`)}
    ${sec(3,'Устройство и неисправности',`
      <div class="fld"><label for="rImei">Серийный номер / IMEI</label><div class="row-f">${App.inp('rImei',pre.imei||'','text','','autocomplete="off"')}<button type="button" class="btn" data-act="repScanImei" aria-label="Сканировать IMEI камерой">Скан</button></div></div>
      ${suggest('rKind','Тип устройства',['Телефон','Планшет','Ноутбук','Часы','Наушники','Консоль','Другое'])}
      ${suggest('rBrand','Марка',['Apple','Samsung','Xiaomi','Huawei','Honor','Asus','Lenovo','Sony'])}
      ${text('rDevice','Модель',pre.device||'','autocomplete="off" required')}
      <div class="full" id="rInModel"></div><div class="full" id="rPrev"></div>
      ${suggest('rColor','Цвет',['Чёрный','Белый','Синий','Красный','Золотой','Серебристый','Серый'])}
      ${text('rKit','Комплектация')}${text('rLook','Внешний вид')}
      <div class="fld od-photos">${App.repIntakePhotos()}</div>
      ${App.fld('rProblem','Неисправность',App.area('rProblem',pre.problem||'')+quick('rProblem'))}
      <div class="fld"><label for="rPass">Пароль / графический ключ</label><div class="row-f">${App.inp('rPass')}<button type="button" class="btn" data-act="patOpen">Ключ</button></div><div id="patBox" class="patbox" hidden></div></div>
      <details class="full"><summary>Осмотр при клиенте</summary>${App.repIntakeCheck()}${quick('rLook')}${chips('rKit')}</details>`)}
    ${sec(4,'Дополнительная информация',`
      ${App.fld('rEst','Ориентировочная цена, ₽',App.inp('rEst',pre.warrantyOf?0:'','money'))}
      <div class="fld"><label for="rPre">Предоплата, ₽</label><div class="row-f">${App.inp('rPre','','money','0')}${App.sel('rPreM',Object.entries(App.PAY),'','aria-label="Способ предоплаты"')}</div>${App.shiftNote()}</div>
      ${App.fld('rMaster','Мастер',App.sel('rMaster',[["","Не назначен"],...ms.map(m=>[m.id,m.fullName])],meM?.id||(ms.filter(m=>m.role==='master').length===1?ms.find(m=>m.role==='master').id:'')))}
      ${App.fld('rDue','Крайний срок',App.inp('rDue',dayIso(3),'date'))}
      <div class="fld"><label>Менеджер</label><div class="od-type-value">${esc(App.me.name)}</div></div>${toggle('rUrgent','Срочно')}
      ${App.fld('rComment','Комментарий приёмщика',App.area('rComment'))}${toggle('rInformed','Проинформирован')}
      ${App.fld('rWar','Гарантия на работы, дней',App.inp('rWar',st.repairWarrantyDays??90,'number'))}`)}
    </div><div class="acts rin-acts"><button class="btn pri" data-act="saveRepair" data-id="${esc(pre.warrantyOf||'')}">Создать</button><button class="btn" data-act="close">Закрыть</button><span class="rin-sum num" id="rSum"></span><label class="chk"><input type="checkbox" id="rPrint" checked> Печать</label></div>`;
}
ACT.newRepair=(arg)=>{
  if(!App.can("repair"))return App.toast("Нет права принимать ремонт");
  if(!enterRepair())return;
  const pre=arg&&typeof arg==="object"&&!arg.nodeType?arg:{};const c=pre.customerId?App.cust(pre.customerId):null;
  const st=App.settings(),ms=masters(),meM=ms.find(m=>m.id===App.me.id&&App.me.role==="master");
  App.openModal(orderIntake(pre,c,st,ms,meM),{wide:true});
  const ph=$("#rPhone"),name=$("#rName");
  ph.dataset.requestId=App.uuid();
  let matchedName=c?.name||"",matchedEmail=c?.email||"";
  const who=()=>{const c2=App.findCustomerByPhone(ph.value),box=$("#rCust");if(!box)return;
    if(!name.value||name.value===matchedName)name.value=c2?.name||"";
    matchedName=c2?.name||"";
    const email=$('#rEmail');
    if(email&&(!email.value||email.value===matchedEmail))email.value=c2?.email||'';
    matchedEmail=c2?.email||'';
    if(c2){const n=S.repairs.filter(r=>App.canViewRepair(r)&&r.customerId===c2.id).length,ds=App.clientDevices?App.clientDevices(c2.id):[];
      box.innerHTML=`<div class="rcust ${c2.blacklisted?"bad":""}"><span>Клиент найден: <b>${esc(c2.name)}</b>${n?` · ремонтов: ${n}`:""}${c2.blacklisted?' · <b class="badc">в чёрном списке</b>'+(c2.blackReason?" — "+esc(c2.blackReason):""):""}</span>
        ${ds.length?`<div class="qk"><small class="muted">Его устройства:</small>${ds.slice(0,6).map((d,i)=>`<button type="button" class="chip" data-act="inDev" data-id="${i}">${esc(d.name)}${d.code?` <small>…${esc(String(d.code).slice(-4))}</small>`:""}</button>`).join("")}</div>`:""}</div>`;box._ds=ds}
    else{box.innerHTML=App.validPhone(ph.value)?'<span class="muted">Новый клиент — карточка создастся при приёме</span>':"";box._ds=[]}};
  if(ph){ph.addEventListener("input",who);who()}
  const sum=()=>{
    const b=$("#rSum"),est=App.val('rEst'),pre=App.val('rPre');
    if(!b)return;
    const e=App.amountCents(est||'0'),p=App.amountCents(pre||'0');
    if(App.valueError(est,'money')||App.valueError(pre,'money')||(e>0&&p>e)){b.textContent='Проверьте суммы';return}
    b.innerHTML=e||p?`${e?"Стоимость <b>"+money(e/100)+"</b>":"Оценка после диагн."}${p?" · предоплата <b>"+money(p/100)+"</b>":""}`:"";
  };
  ["rEst","rPre"].forEach(k=>{const e=document.getElementById(k);if(e){e.addEventListener("keydown",ev=>{if(ev.key==="-"||ev.key==="e"||ev.key==="E")ev.preventDefault()});e.addEventListener("input",sum)}});
  if(App.comboPicker)App.comboPicker("rDevice",()=>{
    const seen=new Set(),out=[],push=(val,sub="")=>{const k=String(val||"").trim();if(!k||seen.has(k.toLowerCase()))return;seen.add(k.toLowerCase());out.push({value:k,label:k,sub})};
    S.models.filter(m=>m.active!==false).forEach(m=>push(m.name,m.family||""));
    S.repairs.forEach(r=>push(r.device,"ранее в ремонте"));
    ["iPhone 16 Pro Max","iPhone 16 Pro","iPhone 16","iPhone 15 Pro Max","iPhone 15 Pro","iPhone 15","iPhone 14 Pro","iPhone 14","iPhone 13","iPhone 12","iPhone 11","iPad Air","MacBook Air","Apple Watch","Samsung Galaxy S24","Xiaomi Redmi Note 13"].forEach(n=>push(n));
    return out;
  });
  if(App.repIntakeBind)App.repIntakeBind();
  if(!pre.warrantyOf){const prev=()=>{const box=$("#rPrev");if(box)box.innerHTML=prevHtml(App.val("rImei"),App.findCustomerByPhone(App.val("rPhone")),App.val("rDevice"))};
    ["rImei","rDevice","rPhone"].forEach(k=>{const e=document.getElementById(k);if(e)e.addEventListener("input",prev)});prev()}
  if(!c&&ph)ph.focus();
};
/* то же устройство уже было у нас: в ремонте сейчас или выдано и на гарантии */
const code=v=>String(v||"").toUpperCase().replace(/[^0-9A-Z]/g,"");
const mkd=v=>String(v||"").toLowerCase().replace(/ё/g,"е").replace(/\s+/g," ").trim();
function prevHtml(imei,cust,dev){
  const k=code(imei),d=mkd(dev);if(k.length<8&&!(cust&&d))return "";
  const hit=App.sortDesc(S.repairs.filter(App.canViewRepair).filter(r=>(k.length>=8&&code(r.imei)===k)||(cust&&d&&r.customerId===cust.id&&mkd(r.device)===d)),"createdAt").slice(0,3);
  if(!hit.length)return "";
  return `<div class="rprev">${hit.map(r=>{const we=App.repWarrantyEnd(r),ok=inWarranty(r);
    const st=App.ACTIVE.includes(r.status)?`<b class="badc">сейчас в ремонте</b> · ${esc(App.RS[r.status].label)}`:r.status==="cancel"?"отказ":`выдан ${App.dt(r.closedAt)}${we?ok?` · <b class="okc">гарантия до ${App.dt(we.toISOString())}</b>`:" · гарантия истекла":""}`;
    return `<div class="rprev-r ${App.ACTIVE.includes(r.status)?"bad":ok?"ok":""}"><span><b>${esc(r.num)}</b> · ${esc(r.device)} · ${esc(r.diagnosis||r.problem||"")}<small>${st}</small></span>${ok?`<button type="button" class="btn sm" data-act="inWarranty" data-id="${esc(r.id)}">Оформить как гарантийный</button>`:""}</div>`}).join("")}</div>`}
ACT.inWarranty=id=>{const p=App.val("rProblem");ACT.repWarranty(id);const e=$("#rProblem");if(e&&p)e.value+=p};
ACT.saveRepair=(warrantyOf,btn)=>run(btn,async()=>{
  const V=App.val,bad=(id,m)=>{const e=document.getElementById(id);if(e){e.focus();e.classList.add("err");setTimeout(()=>e.classList.remove("err"),2500)}throw new Error(m)};
  if(!App.validPhone(V("rPhone")))bad("rPhone","Укажите телефон клиента — по нему он узнает статус и получит уведомление");
  if(!V("rDevice").trim())bad("rDevice","Укажите устройство");
  if(!V("rProblem").trim())bad("rProblem","Опишите неисправность");
  const est=num(V("rEst")),pre=num(V("rPre"));
  if(est<0)bad("rEst","Стоимость не может быть меньше нуля");
  if(pre<0)bad("rPre","Предоплата не может быть меньше нуля");
  if(est>0&&pre>est)bad("rPre","Предоплата не может быть больше стоимости");
  const pt=App.point();if(!pt)throw new Error("Выберите точку");
  const phone=$("#rPhone"),intake=App.repIntakeData();
  const quote=intake.fields.services.reduce((total,item)=>total+App.kopeks(item.price),0);
  if(quote&&App.kopeks(pre)>quote)bad("rPre","Предоплата превышает стоимость выбранных работ");
  const payload={request_id:phone.dataset.requestId,...intake.fields,point_id:pt.id,device:V("rDevice"),imei:V("rImei"),problem:V("rProblem"),kit:V("rKit"),appearance:V("rLook"),
    device_pass:V("rPass"),master_id:V("rMaster"),estimate:V("rEst")?String(est):"",due_date:V("rDue"),warranty_days:V("rWar"),source:V("rSrc"),warranty_of:warrantyOf||null,prepay:V("rPre")?String(pre):"",prepay_method:V("rPreM")};
  const print=!$('#rPrint')||$('#rPrint').checked;
  if($('#rKind'))payload.checklist.order=orderDetails();
  payload.customer_id=await App.api.customer(phone.value,V("rName"),V("rSrc")||"Магазин");
  if(!phone.isConnected)return;
  const id=await App.api.rpc("repair_create",{p:payload});
  let warning="";
  if(intake.photos.length)try{await App.repUploadPhotos({id},intake.photos,"intake")}
  catch(e){warning="Не все фото загружены. Проверьте карточку ремонта и добавьте недостающие фото."}
  await App.reload(["repairs","cashops","customers"]);
  App.toast("Принят в ремонт. "+warning);
  if(!phone.isConnected)return;
  App.closeModal();
  const r=App.byId("repairs",id);if(r){ACT.openRepair(id);if(print)ACT.repReceipt(id)}
});

/* ---------- карточка ремонта ---------- */
const FLOW=[["new","Принят"],["diag","Диагностика"],["approve","Согласование"],["work","Ремонт"],["ready","Готов"],["done","Выдан"]];
function flowHtml(r){
  if(r.status==="cancel")return `<div class="rflow-x"><span class="pill bad">Отказ от ремонта</span></div>`;
  const cur=r.status==="parts"?"work":r.status,idx=FLOW.findIndex(f=>f[0]===cur);
  return `<ol class="rflow">${FLOW.map(([k,l],i)=>`<li class="${i<idx?"done":i===idx?"cur":""}${k==="work"&&r.status==="parts"?" wait":""}">${k==="work"&&r.status==="parts"?"Ждёт запчасть":l}</li>`).join("")}</ol>`}
const nb=(id,act,l,cls="")=>`<button class="btn ${cls}" data-act="${act}" data-id="${esc(id)}">${l}</button>`;
function nextHtml(r){
  const id=r.id,tot=App.repairTotal(r),due=App.repDue(r),canW=App.can("repairWork"),dec=r.clientDecision;
  const box=(txt,btns,cls="")=>`<div class="rnext ${cls}"><p>${txt}</p>${btns?`<div class="rnext-b">${btns}</div>`:""}</div>`;
  const decLine=dec?` Клиент ${dec.decision==="yes"?"<b class=\"okc\">согласился</b>":"<b class=\"badc\">отказался</b>"} по ссылке ${App.dtt(dec.at)}${dec.comment?" — «"+esc(dec.comment)+"»":""}.`:"";
  switch(r.status){
    case "new":return box(`Устройство принято${r.masterId?", мастер — "+esc(App.nameOf(r.masterId)):", мастер не назначен"}. Следующий шаг — диагностика${canW?"":": её начнёт мастер"}.`,canW?nb(id,"repNext","Начать диагностику","pri"):"");
    case "diag":return box(`Найдите причину, впишите диагноз и добавьте работы и запчасти — сумма для клиента посчитается сама${tot?": сейчас <b>"+money(tot)+"</b>":""}.`,nb(id,"repToApprove","Отправить на согласование","pri")+nb(id,"repAgree","Клиент уже согласен — в работу"));
    case "approve":return box(`Ждём ответ клиента на <b>${money(tot)}</b>.${decLine}`,nb(id,"repAgree","Клиент согласен","pri")+nb(id,"repLink","Отправить ссылку")+nb(id,"repCancel","Клиент отказался","ghost danger"),dec&&dec.decision==="no"?"bad":"");
    case "work":return box(`Идёт ремонт${r.approvedSum?", согласовано <b>"+money(r.approvedSum)+"</b>":""}.${decLine} Если нужной запчасти нет на складе — закажите её, ремонт подождёт.`,nb(id,"repReady","Ремонт готов","pri"));
    case "parts":{const w=(r.partReqs||[]).filter(q=>q.status==="ordered").map(q=>esc(q.name)).join(", ");
      return box(`Ждём запчасть${w?": <b>"+w+"</b>":""}. Когда она придёт на склад, ремонт сам вернётся в работу, а мастер получит задачу.`,nb(id,"repResume","Запчасть есть — продолжить","pri"),"warn")}
    case "ready":return box(`Готов${r.readyAt?" "+App.dtt(r.readyAt):""}.${App.isStored(r)?` · <b class="badc">не забирают ${App.days(r.readyAt)} дн.</b>`:""} ${due?"К оплате <b>"+money(due)+"</b>.":"Оплачено полностью"}`,nb(id,"repIssue","Выдать и рассчитать","pri"),"ok");
    case "done":{const we=App.repWarrantyEnd(r);return box(`Выдан ${App.dtt(r.closedAt)} за <b>${money(r.finalPrice)}</b>.${we?` Гарантия до ${App.dt(we.toISOString())}${inWarranty(r)?"":" — истекла"}.`:""}`,nb(id,"repAct","Акт выдачи")+(inWarranty(r)?nb(id,"repWarranty","Гарантийный ремонт"):""))}
    case "cancel":return box(`Отказ ${App.dtt(r.closedAt)}: ${esc(r.cancelReason||"без причины")}${num(r.diagFee)?" · диагностика "+money(r.diagFee):""}.`,"","bad");
  }return ""}
function lineRows(r,open,cost){
  const w=(r.services||[]).map(s=>`<div class="rln"><span class="rln-k">работа</span><span class="rln-n">${esc(s.name)}${num(s.qty)>1?" × "+s.qty:""}</span><b class="num">${num(s.price)?money(num(s.price)*num(s.qty||1)):'<span class="muted">бесплатно</span>'}</b>${open?`<button class="btn sm ghost" data-act="repSvcDel" data-id="${r.id}|${s.id}" aria-label="Убрать работу">${App.ico("x","sm")}</button>`:"<i></i>"}</div>`);
  const p=(r.parts||[]).map(x=>{
    const prod=x.productId?App.byId("products",x.productId):null;
    const canTogglePrice=open&&App.can("repairWork")&&!x.returned&&(num(x.price)>0||(prod&&num(prod.price)>0));
    return `<div class="rln ${x.returned?"off":""}"><span class="rln-k">запчасть</span><span class="rln-n">${esc(x.name)}${num(x.qty)>1?" × "+x.qty:""}<small>${x.returned?"возвращена на склад "+esc(App.whName(x.whId)):"со склада "+esc(App.whName(x.whId))}${cost?" · закупка "+money(x.cost):""}${canTogglePrice?` · <button type="button" class="linkbtn rep-pprice" data-act="repPartPrice" data-id="${r.id}|${x.id}">${num(x.price)?"включить в работу (0 ₽)":"выставить "+money(prod.price)}</button>`:""}</small></span><b class="num">${num(x.price)?money(num(x.price)*num(x.qty)):'<span class="muted">в цене работы</span>'}</b>${open&&App.can("repairWork")&&!x.returned?`<button class="btn sm ghost" data-act="repPartBack" data-id="${r.id}|${x.id}" title="Вернуть на склад" aria-label="Вернуть запчасть на склад">${App.ico("undo","sm")}</button>`:"<i></i>"}</div>`;
  });
  const RQ={ordered:["заказана","warn"],arrived:["пришла","ok"],cancelled:["заказ отменён","mute"]};
  const q=(r.partReqs||[]).filter(x=>x.status!=="arrived"||!(r.parts||[]).some(p=>!p.returned&&p.productId&&p.productId===x.productId)).map(x=>`<div class="rln ${x.status==="cancelled"?"off":""}"><span class="rln-k">под заказ</span><span class="rln-n">${esc(x.name)}${x.qty>1?" × "+x.qty:""}<small>заказана ${App.dt(x.at)}${x.status==="ordered"&&x.receivedQty?` · получено ${x.receivedQty} из ${x.qty}`:""}${x.arrivedAt?" · пришла "+App.dt(x.arrivedAt):""}${x.note?" · "+esc(x.note):""}</small></span><span class="pill ${RQ[x.status][1]}">${RQ[x.status][0]}</span>${x.status==="ordered"&&open?`<span class="rln-a"><button class="btn sm ghost" data-act="rqSet" data-id="${esc(x.id)}|arrived" aria-label="Пришла" title="Пришла">${App.ico("check","sm")}</button><button class="btn sm ghost" data-act="rqSet" data-id="${esc(x.id)}|cancelled" title="Отменить заказ">${App.ico("x","sm")}</button></span>`:"<i></i>"}</div>`);
  return [...w,...p,...q].join("")}
// One edit record per field, scoped to this open order, survives live redraws.
let repairEdits=new Map();
function showSaveFailure(field,edit){
  if(!field || !edit?.error)return;
  const warning=document.createElement("div");
  warning.className="hint bad";warning.setAttribute("role","alert");
  warning.textContent="Изменение не сохранено. "+edit.error+" ";
  const retry=document.createElement("button");
  retry.type="button";retry.className="btn sm";retry.textContent="Повторить сохранение";
  retry.dataset.act="retryRepairField";
  retry.onmousedown=e=>e.preventDefault();
  retry._field=field;
  warning.append(retry);field.after(warning);field._failure=warning;
  field.setAttribute("aria-invalid","true");
}
// Keep the original form controls mounted when switching tabs, including pending edits.
function orderDrawer(r,tab,scroll){
  const modal=$('#modal'),head=modal.querySelector('.m-h'),grid=modal.querySelector('.rgrid'),acts=modal.querySelector('.racts');
  const info=grid.querySelector('.rside'),work=grid.querySelector('.rmain'),history=modal.querySelector('.rhist'),meta=r.checklist?.order||{};
  const pane=document.createElement('div');pane.className='od-pane';
  const content=document.createElement('div');content.className='od-content';
  pane.append(head,content,acts);modal.prepend(pane);
  content.innerHTML=`<nav class="od-switch">${nb('info','odTab','Информация о заказе')}${nb('work','odTab','Работы и материалы')}${nb('history','odTab','История')}</nav><div class="od-state">${App.orderStage(r.status)}</div>`;
  const identity=modal.querySelector('.rd-identity');
  content.append(identity,grid);
  const contact=info.firstElementChild,assignment=info.querySelector('#reMaster')?.closest('.fld');
  const original=assignment?.parentElement;
  const note=[meta.email,meta.telegram&&'Телеграм: '+meta.telegram,meta.kind,meta.brand,meta.color,meta.urgent?'Срочно':'',meta.informed?'Клиент проинформирован':'',meta.comment].filter(Boolean).join(' · ');
  if(note)contact.insertAdjacentHTML('afterend',`<p class="od-detail">${esc(note)}</p>`);
  for(const el of modal.querySelectorAll(':scope > .rnext,:scope > .rflow,:scope > .rflow-x'))info.append(el);
  const next=info.querySelector('.rnext-b .pri');
  const print=document.createElement('details');print.className='od-print';print.innerHTML='<summary>Печать</summary><div></div>';
  for(const b of acts.querySelectorAll('button:not(.danger)'))print.lastElementChild.append(b);
  acts.prepend(print);
  if(next){
    if(next.dataset.act==='repIssue')next.textContent='Выдать';
    acts.prepend(next);
  }
  const status=acts.querySelector('.rst-man');if(status)info.append(status);
  const cancel=acts.querySelector('.danger');if(cancel)info.append(cancel);
  const lines=work.lastElementChild;work.prepend(lines);
  const add=lines.querySelector('.radd');
  if(add){
    lines.prepend(add);
    const parts=add.querySelector('.rep-part-box'),service=add.querySelector('#rsSvc');
    const options=document.createElement('details');options.className='od-materials';
    options.innerHTML='<summary>Запчасти / Работы</summary>';
    add.prepend(options);options.append(service);
    if(parts)options.append(parts);
    options.append(add.querySelector('[data-act=rqNew]').parentElement);
    options.open=tab==='work'&&scroll.materials;
    const name=add.querySelector('#rsName');name.placeholder='Выполненную работу';
    const submit=add.querySelector('[data-act=repSvcAdd]');submit.textContent='+';submit.setAttribute('aria-label','Добавить работу');
  }
  lines.querySelector('.rlns').insertAdjacentHTML('beforebegin','<div class="od-linehead">Наименование <span>Сумма, руб.</span></div>');
  const input=history.querySelector('#reNote');
  if(input){
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();input.nextElementSibling.click()}};
  }
  const setTab=k=>{
    pane.dataset.tab=k;
    for(const btn of pane.querySelectorAll('.od-switch button'))btn.setAttribute('aria-pressed',String(btn.dataset.id===k));
    if(assignment){
      if(k==='work')work.prepend(assignment);
      else original.querySelector('h3').after(assignment);
    }
    content.scrollTop=0;
  };
  pane.showTab=setTab;setTab(tab);content.scrollTop=scroll.top;
}
ACT.odTab=k=>$('#modal .od-pane')?.showTab(k);
ACT.openRepair=id=>{
  if(!enterRepair(id))return;
  repairEdits=new Map();
  App.ui.repPartInSvc=false;
  const draw=()=>{const r=App.byId("repairs",id);if(!App.canViewRepair(r)||App.ws!=="service")return App.closeModal();
    const c=App.cust(r.customerId)||{},ph=fmtPh(c.phone),open=App.ACTIVE.includes(r.status),paid=App.repairPaid(r),tot=App.repairTotal(r),due=App.repDue(r);
    const canEdit=open||App.can("del"),cost=App.can("cost"),canW=App.can("repairWork"),m=App.repModel?App.repModel(r):null,ck=r.checklist||{};
    const hasLines=(r.services||[]).length||(r.parts||[]).some(p=>!p.returned);
    // Refresh saved fields, but leave unrelated drafts and edits in progress intact.
    for(const field of document.querySelectorAll("#modal [data-rsave],#reStatus,#rxModel")){
      const initial=field.tagName==="SELECT"?[...field.options].find(o=>o.defaultSelected)?.value:field.defaultValue;
      if(field.value===(initial??""))field.dataset.live="1";
    }
    const tab=$('#modal .od-pane')?.dataset.tab||'work',scroll={top:$('#modal .od-content')?.scrollTop||0,materials:!!$('#modal .od-materials')?.open};
    App.redrawModal(App.head("Заказ №"+esc(r.num),(r.warrantyOf?'<span class="pill info">гарантийный</span>':'')+office(App.byId('points',r.pointId)))+`
      ${App.repairDeskHeader(r)}
      ${flowHtml(r)}${App.isLate(r)&&canEdit?`<div class="rnext bad"><p>Срок ${App.dt(r.dueDate)} прошёл. Перенесите срок — CRM подготовит сообщение клиенту с новой датой.</p><div class="rnext-b">${[[1,"+1 день"],[3,"+3 дня"],[7,"+7 дней"]].map(([n,l])=>nb(r.id+"|"+n,"repShift",l,"sm")).join("")}</div></div>`:""}${nextHtml(r)}
      <div class="rgrid">
        <div class="rmain">
          <section class="rblk"><h3>Диагноз и что сделано</h3>${canEdit?`<textarea id="reDiag" rows="2" aria-label="Диагноз и что сделано" data-rsave="diagnosis" placeholder="Причина неисправности, что заменили">${esc(r.diagnosis||"")}</textarea>`:`<p>${esc(r.diagnosis||"—")}</p>`}</section>
          <section class="rblk" aria-label="Работы и запчасти">
            <div class="rlns">${lineRows(r,open,cost)||'<div class="muted">Пока пусто. Добавьте работы из прайса или спишите запчасть со склада — сумма посчитается автоматически.</div>'}</div>
            <div class="rtot num"><span>${hasLines?"Сумма для клиента":num(r.approvedSum)?"Согласовано":"Предварительная оценка"}</span><b>${money(tot)}</b></div>
            ${cost&&hasLines?(()=>{const pc=(r.parts||[]).filter(x=>!x.returned).reduce((a,x)=>a+num(x.cost)*num(x.qty),0);return `<div class="rprofit num"><span>Запчасти по закупке ${money(pc)} · прибыль до зарплаты мастера</span><b class="${tot-pc<0?"badc":""}">${money(tot-pc)}</b></div>`})():""}
            ${open&&!hasLines?`<div class="fld"><label for="reEst">Оценка до диагностики, ₽</label>${App.inp("reEst",num(r.estimate)||"","money","0",'data-rsave="estimate"')}</div>`:""}
            ${open?`<div class="radd">
              ${App.repModelChips?App.repModelChips(r):""}
              <div class="row-f addrow">${App.sel("rsSvc",[["","Работа из прайса…"],...S.services.filter(s=>s.active!==false).map(s=>[s.id,s.name+" · "+money(s.price)])],"",'aria-label="Работа из прайса"')}
                <div class="fld"><label for="rsName">Название работы</label><input id="rsName" placeholder="Своя работа"></div>
                <div class="fld"><label for="rsPrice">Цена, ₽</label>${App.inp("rsPrice","","money","0,00")}</div>
                <button class="btn sm pri" data-act="repSvcAdd" data-id="${r.id}">+ Работа</button></div>
              ${canW?`<div class="fld addrow rep-part-box">
                <div class="rep-part-top"><label for="rpQ">Списать запчасть · ${esc(App.whName(App.serviceWhOf(r)))}</label>
                  <label class="chk sm"><input type="checkbox" id="rpInSvc" ${App.ui.repPartInSvc?"checked":""}><span>В цене работы (0 ₽ клиенту)</span></label></div>
                ${App.serviceWhOf(r)&&S.partcats.length?App.serviceStock.filter("rpCategory"):""}
                <input id="rpQ" ${App.serviceWhOf(r)?"":"disabled"} type="search" placeholder="Запчасть, артикул" autocomplete="off" aria-label="Запчасть со склада"><div id="rpBox" class="pick" hidden></div>
                ${App.serviceWhOf(r)?"":'<small>Склад сервиса не настроен. Можно оформить заявку по названию.</small>'}</div>`:""}
              <div class="row-f wrap"><button class="btn sm ghost" data-act="rqNew" data-id="${r.id}">+ Заказать запчасть под ремонт</button></div>
            </div>`:""}
          </section>
        </div>
        <aside class="rside">
          <section class="rblk"><h3>Клиент</h3>
            <p><a href="#" data-act="openClient" data-id="${esc(r.customerId)}"><b>${esc(c.name||"—")}</b></a>${c.blacklisted?' <span class="pill bad">чёрный список</span>':""}</p>
            ${c.phone?`<p class="num"><a href="tel:+7${App.phoneKey(c.phone)}">${esc(ph)}</a></p>`:""}
            <div class="row-f wrap">${nb(r.id,"repMsg","Написать клиенту","sm")}${["new","diag"].includes(r.status)?nb(r.id,"repLink","Ссылка на согласование","sm"):""}</div>
          </section>
          <section class="rblk rd-payment"><h3>Оплата</h3>
            <div class="rpay num"><div><span>Сумма</span><b>${money(tot)}</b></div><div><span>Оплачено</span><b>${money(paid)}</b></div><div><span>${open?"К оплате":"Остаток"}</span><b class="${due>0&&open?"badc":"okc"}">${money(open?due:0)}</b></div></div>
            ${open?`<div class="row-f wrap" style="margin-top:8px">${nb(r.id,"repPay","Принять предоплату","sm")}</div>`:""}
          </section>
          <section class="rblk"><h3>Мастер и срок</h3>
            ${canEdit?`<div class="fld"><label for="reMaster">Мастер</label><div class="row-f">${App.sel("reMaster",[["","— не назначен —"],...masters().map(x=>[x.id,x.fullName])],r.masterId||"",'data-rsave="master_id"')}${open&&canW&&r.masterId!==App.me.id?nb(r.id,"repTake","Взять себе","sm"):""}</div></div>
              <div class="form two-col-sm"><div class="fld"><label for="reDue">Срок готовности</label>${App.inp("reDue",r.dueDate||"","date",'','data-rsave="due_date"')}${App.isLate(r)?'<small class="badc">срок прошёл</small>':""}</div>
              <div class="fld"><label for="reWar">Гарантия, дн.</label>${App.inp("reWar",r.warrantyDays,"number","",'data-rsave="warranty_days"')}</div></div>`
            :`<dl class="rdl"><dt>Мастер</dt><dd>${esc(App.nameOf(r.masterId)||r.master||"—")}</dd><dt>Гарантия</dt><dd>${num(r.warrantyDays)} дн.</dd></dl>`}
          </section>
          <section class="rblk"><h3>Устройство и приём · ${App.dtt(r.createdAt)}</h3>
            <dl class="rdl"><dt>Модель</dt><dd>${open&&App.repModelSel?App.repModelSel(r,m):esc(m?m.name:"—")}</dd>
              <dt>IMEI / S/N</dt><dd><span class="mono num">${esc(r.imei||"—")}</span>${App.repairPassport?.(r)||''}</dd>
              ${r.devicePass?`<dt>Пароль</dt><dd class="rpass">${App.patSvg&&App.patSvg(r.devicePass)||esc(r.devicePass)}</dd>`:""}
              <dt>Неисправность</dt><dd>${esc(r.problem)}</dd><dt>Внешний вид</dt><dd>${esc(r.appearance||"—")}</dd><dt>Оставили</dt><dd>${esc(r.kit||"—")}</dd>
              <dt>Осмотр</dt><dd>${ck.intake&&App.checkSummary?esc(App.checkSummary(ck.intake)):"не заполнен"}${ck.issue&&App.checkSummary?`<br><small>при выдаче: ${esc(App.checkSummary(ck.issue))}</small>`:""} <button class="btn sm ghost" data-act="repCheck" data-id="${r.id}">${ck.intake?"Открыть":"Заполнить"}</button></dd>
              <dt>Точка, принял</dt><dd>${esc((App.byId("points",r.pointId)||{}).name||"")}${r.by?" · "+esc(App.nameOf(r.by)):""}</dd></dl>
            ${App.repPhotosHtml?App.repPhotosHtml(r):""}
          </section>
        </aside>
      </div>
      <aside class="rhist"><h2>История</h2><div class="rhst">${histRows(r)}</div>
        ${canEdit?`<div class="row-f addrow"><input id="reNote" placeholder="Комментарий…" aria-label="Заметка в историю"><button class="btn sm" data-act="repNote" aria-label="Добавить заметку" data-id="${r.id}">${App.ico('rdNote')}</button></div>`:""}
      </aside>
      <div class="acts racts">
        ${nb(r.id,"repReceipt","Договор ремонта")}${nb(r.id,"repIntakeAct","Акт приёма")}${r.status!=="done"?nb(r.id,"repAct","Акт работ"):""}${nb(r.id,"repLabel","Наклейка")}
        ${open&&r.status!=="approve"?nb(r.id,"repCancel","Отказ от ремонта","ghost danger"):""}
        ${open&&App.can("allPoints")?`<label class="rst-man">Статус вручную ${App.sel("reStatus",App.RSTAT.filter(s=>App.ACTIVE.includes(s[0])).map(s=>[s[0],s[1]]),r.status,'data-rid="'+r.id+'" aria-label="Статус вручную"')}</label>`:""}
      </div>`);
    orderDrawer(r,tab,scroll);
    for(const field of document.querySelectorAll("#modal [data-rsave]"))
      showSaveFailure(field,repairEdits.get(field.dataset.rsave));
    const svcSel=document.getElementById("rsSvc"),rsName=document.getElementById("rsName"),rsPrice=document.getElementById("rsPrice");
    if(svcSel)svcSel.addEventListener("change",()=>{
      const sv=App.byId("services",svcSel.value);
      if(sv&&rsPrice){rsPrice.value=num(sv.price)||"";if(rsName&&rsName.dataset.fromSvc==="1"){rsName.value="";rsName.dataset.fromSvc=""}}
      else if(!svcSel.value&&rsPrice&&!rsName?.value.trim())rsPrice.value="";
    });
    [rsName,rsPrice].forEach(inp=>{if(inp)inp.addEventListener("keydown",ev=>{if(ev.key==="Enter"){ev.preventDefault();const b=document.querySelector('#modal [data-act="repSvcAdd"]');if(b)b.click()}})});
    const inSvcChk=document.getElementById("rpInSvc");
    if(inSvcChk)inSvcChk.addEventListener("change",()=>{App.ui.repPartInSvc=inSvcChk.checked});
    const category=document.getElementById("rpCategory");
    if(category)category.onchange=()=>{
      const input=$("#rpQ");
      input.focus();
      if(input.value)input.dispatchEvent(new Event("input"));
    };
    if(document.getElementById("rpQ"))App.productPicker("rpQ","rpBox",{partsOnly:true,filterProduct:p=>App.serviceStock.matches(p,category?.value),wh:()=>App.serviceWhOf(r),inStock:false,showCost:false,onPick:p=>partAdd(r,p)});
    if(App.fillPhotos)App.fillPhotos();
  };
  // Rebuilding the drawer detaches the keyboard target and selects the entire amount.
  // Never defer a loss of access or a closed order.
  const refresh=()=>{
    const field=document.activeElement,r=App.byId("repairs",id);
    if(App.ws==="service"&&App.canViewRepair(r)&&App.ACTIVE.includes(r.status)){
      if(field?.matches("#modal #rsName,#modal #rsPrice")){
        field.addEventListener("blur",resume,{once:true});
        return;
      }
      // A press blurs the input before the click. Keep the target through release,
      // including when a second refresh arrives while the button is held.
      if($("#modal :active")){
        for(const event of releases)document.addEventListener(event,release,true);
        return;
      }
    }
    draw();
  };
  const releases=["pointerup","pointercancel","keyup"];
  function release(){
    for(const event of releases)document.removeEventListener(event,release,true);
    resume();
  }
  function resume(){
    if(App.modalRefresh===refresh)App.schedule(["repairs"]);
  }
  App.openModal("",{wide:true,drawer:true,refresh});draw();
};

/* поля карточки сохраняются сразу */
ACT.retryRepairField=(_,btn)=>{
  const field=btn._field;
  if(field?.isConnected&&btn.isConnected)field.dispatchEvent(new Event("change",{bubbles:true}));
};
document.addEventListener("change",async e=>{const t=e.target;if(!t.dataset)return;
  if(t.id==="reStatus"&&t.dataset.rid){try{await App.api.rpc("repair_update",{p_id:t.dataset.rid,p:{status:t.value,note:"Статус изменён вручную"}});await App.reload(["repairs"]);App.toast("Статус: "+App.RS[t.value].label)}catch(err){App.toast(err.message)}return}
  if(!t.dataset.rsave)return;const btn=document.querySelector('#modal [data-act="repReceipt"]');const id=btn&&btn.dataset.id;if(!id)return;
  const key=t.dataset.rsave,value=t.value;
  const rule={warranty_days:"req int",estimate:"money",due_date:"date"}[key];
  if(rule&&!App.validateField(t,rule))return;
  const edits=repairEdits,edit={value},previous=edits.get(key);
  edits.set(key,edit);
  const active=()=>edits===repairEdits&&edits.get(key)===edit&&
    document.querySelector('#modal [data-act="repReceipt"]')?.dataset.id===id;
  const currentField=()=>document.querySelector(`#modal [data-rsave="${key}"]`);
  t._failure?.remove();
  delete t.dataset.live;
  t.removeAttribute("aria-invalid");
  try{
    // Serialise consecutive updates of a field so an old response cannot overwrite a newer edit.
    const save=()=>App.api.rpc("repair_update",{p_id:id,p:{[key]:key==="estimate"?String(num(value)):value}});
    edit.pending=previous?.pending?previous.pending.then(save,save):save();
    await edit.pending;
  }catch(err){
    edit.error=err.message||"Проверьте соединение.";
    if(active()&&currentField())showSaveFailure(currentField(),edit);
    else if(edits.get(key)===edit)App.toast("Не удалось сохранить изменение заказа. "+edit.error);
    return;
  }
  if(edits.get(key)!==edit)return;
  const field=active()&&currentField();
  edits.delete(key);
  if(field&&field.value===value)field.dataset.live="1";
  try{
    if(await App.reload(["repairs"])!==false)return App.toast("Сохранено");
  }catch{}
  App.toast("Изменение сохранено. Обновите данные заказа");
});
function histRows(r){
  const pays=S.cashops.filter(o=>o.ref===r.num&&["prepay","repair","refund"].includes(o.type)).map(o=>({at:o.at,t:`${o.amount<0?"Возврат":App.CASHOP[o.type]||"Оплата"}: ${money(Math.abs(o.amount))} · ${App.payLabel(o.method)}`,cls:o.amount<0?"bad":"ok",by:o.by||o.staffId}));
  const hs=(r.history||[]).map(h=>({at:h.at,t:h.note?`${esc(h.note)}`:`Статус: ${esc((App.RS[h.status]||{}).label||h.status)}`,by:h.by,cls:h.note?"":"mute"}));
  return [...pays,...hs].sort((a,b)=>String(b.at).localeCompare(a.at)).map(x=>`<div class="rhr"><span class="rhr-d num">${App.dtt(x.at)}</span><span class="${x.cls==="bad"?"badc":x.cls==="ok"?"okc":""}">${x.t}</span>${x.by?`<small>${esc(App.nameOf(x.by))}</small>`:""}</div>`).join("")||'<div class="muted">Пусто</div>';
}
const ref=s=>s.split("|");
const setSt=async(id,p,msg)=>{await App.api.rpc("repair_update",{p_id:id,p});await App.reload(["repairs"]);if(msg)App.toast(msg)};
const needPrice=r=>!r.warrantyOf&&!App.repairTotal(r);
ACT.repNext=(id,btn)=>run(btn,async()=>{const r=App.byId("repairs",id),p={status:"diag"};if(!r.masterId&&App.can("repairWork"))p.master_id=App.me.id;await setSt(id,p,"Диагностика начата")});
ACT.repToApprove=(id,btn)=>run(btn,async()=>{const r=App.byId("repairs",id);if(needPrice(r))throw new Error("Добавьте работы или укажите оценку — клиенту нужно назвать сумму");
  await setSt(id,{status:"approve"});const fresh=App.byId("repairs",id);(App.repApproveLink&&App.repApproveLink(fresh)?ACT.repLink:ACT.repMsg)(id)});
ACT.repAgree=(id,btn)=>run(btn,async()=>{const r=App.byId("repairs",id),t=App.repairTotal(r);if(needPrice(r))throw new Error("Сначала добавьте работы или оценку — что согласовал клиент?");
  await setSt(id,{status:"work",approved:true,approved_sum:t,note:"Клиент согласовал: "+money(t)},"В работе — согласовано "+money(t))});
ACT.repReady=(id,btn)=>run(btn,async()=>{const r=App.byId("repairs",id);if(needPrice(r))throw new Error("Цена не указана — добавьте выполненные работы");
  if((r.partReqs||[]).some(q=>q.status==="ordered"))throw new Error("Есть заказанная запчасть, которая ещё не пришла — отметьте её или отмените заказ");
  await setSt(id,{status:"ready"},"Готов к выдаче");ACT.repMsg(id)});
ACT.repShift=(arg,btn)=>run(btn,async()=>{const [id,n]=ref(arg),d=dayIso(+n);
  await setSt(id,{due_date:d,note:"Срок перенесён на "+App.dt(d)},"Новый срок: "+App.dt(d));ACT.repMsg(id,null,null,"due")});
ACT.repResume=(id,btn)=>run(btn,async()=>{await setSt(id,{status:"work"},"Ремонт продолжен")});
ACT.repNote=(id,btn)=>run(btn,async()=>{const v=App.val("reNote").trim();if(!v)throw new Error("Напишите заметку");await setSt(id,{note:v},"Заметка добавлена");if($('#reNote')?.value.trim()===v&&$('#modal [data-act=repNote]')?.dataset.id===id)$('#reNote').value=''});
ACT.repStatus=(arg,btn)=>run(btn,async()=>{const [id,s]=ref(arg);await setSt(id,{status:s})});
ACT.repSave=(id,btn)=>run(btn,async()=>{App.toast("Изменения сохраняются сразу")});
const pendingWork=new Map();
ACT.repSvcAdd=(id,btn)=>run(btn,async()=>{const sid=App.val("rsSvc"),s=sid?App.byId("services",sid):null,name=(App.val("rsName")||"").trim()||(s&&s.name),price=App.val("rsPrice")!==""?num(App.val("rsPrice")):s?num(s.price):0;
  if(!name)throw new Error("Выберите работу из прайса или впишите свою");
  if(!App.isAmount(price)||$("#rsPrice").validity.badInput)throw new Error("Проверьте стоимость работы до копейки");
  const fields=["rsSvc","rsName","rsPrice"].map(k=>document.getElementById(k)),values=fields.map(e=>e.value);
  const row={repair_id:id,service_id:s?s.id:null,name,price:App.kopeks(price)/100,qty:1};
  const key=JSON.stringify([App.me.id,row]),refresh=App.modalRefresh;
  let op=pendingWork.get(key);
  if(op?.busy)return;
  if(!op){op={id:App.uuid()};pendingWork.set(key,op)}
  op.busy=true;
  try{
    let confirmed=false;
    try{
      await App.api.insert("repair_services",{...row,request_id:op.id});
      confirmed=true;
    }catch(e){
      // A lost response and a rejected replay both require checking the saved row.
      if(e.denied){pendingWork.delete(key);throw e}
      if(await App.reload(["repairs"])===false)
        throw new Error("Не удалось проверить добавление. Повторите с теми же названием и ценой.");
      const saved=App.byId("repairs",id)?.services?.find(x=>x.requestId===op.id);
      if(!saved||saved.name!==name||(saved.serviceId||null)!==row.service_id||saved.qty!==1||saved.price!==row.price)throw e;
    }
    pendingWork.delete(key);
    if(refresh===App.modalRefresh){
      const current=fields.map(el=>document.getElementById(el.id));
      if(current.every((e,i)=>e?.value===values[i])){
        current.forEach(e=>e.value="");
        if(current.includes(document.activeElement))document.activeElement.blur();
      }
    }
    if(confirmed&&await App.reload(["repairs"])===false)return App.toast("Работа добавлена. Обновите заказ");
    App.toast("Работа добавлена: "+name);
  }finally{op.busy=false}
});
ACT.repSvcDel=(arg,btn)=>run(btn,async()=>{const [id,sid]=ref(arg);await App.api.remove("repair_services",sid);await App.reload(["repairs"])});
// Keep the key for a retry if the response was lost. A confirmed next scan is a new unit.
const pendingParts=new Map();
async function partAdd(r,p){
  const whId=App.serviceWhOf(r);
  if(!App.servicePart(p,whId))return App.toast("Запчасть недоступна на складе сервиса");
  const price=document.getElementById("rpInSvc")?.checked?0:num(p.price);
  const key=[App.me.id,r.id,p.id,whId,price].join("|");
  let op=pendingParts.get(key);
  if(op?.busy)return;
  if(!op&&App.partFree(p,whId,r)<=0){
    if(App.qtyIn(p,whId)>0)return App.toast("Запчасть в резерве для другого ремонта");
    App.toast("В сервисе нет остатка. Оформите заявку на запчасть");
    ACT.rqNew(r.id,p);return;
  }
  if(!op){op={id:App.uuid()};pendingParts.set(key,op)}
  op.busy=true;
  try{
    await App.api.rpc("install_repair_part",{p_request:op.id,p_repair:r.id,p_product:p.id,p_wh:whId,p_price:price});
    op.confirmed=true;
    const ok=await App.reload(["repairs","products","movements"]);
    App.toast(ok===false?"Запчасть списана. Обновите данные заказа":`Списано со склада «${App.whName(whId)}»: ${p.name}`);
  }catch(e){
    App.toast(op.confirmed?"Запчасть списана. Обновите данные заказа":e.message);
  }finally{
    op.busy=false;
    if(op.confirmed)pendingParts.delete(key);
  }
}
ACT.repPartPrice=(arg,btn)=>run(btn,async()=>{
  const [rid,pid]=ref(arg),r=App.byId("repairs",rid),pt=(r?.parts||[]).find(x=>String(x.id)===String(pid));if(!pt)return;
  const prod=pt.productId?App.byId("products",pt.productId):null;
  const nextPrice=num(pt.price)>0?0:num(prod?.price)||0;
  await App.api.update("repair_parts",pid,{price:nextPrice});
  await App.reload(["repairs"]);
  App.toast(nextPrice?`Запчасть выставлена клиенту: ${money(nextPrice)}`:"Запчасть включена в стоимость работы (0 ₽)");
});
ACT.repPartBack=(arg,btn)=>run(btn,async()=>{
  const [rid,pid]=ref(arg),pt=App.byId("repairs",rid)?.parts?.find(x=>String(x.id)===String(pid));
  if(!pt||pt.returned)return;
  await App.api.update("repair_parts",pid,{returned:true});
  const ok=await App.reload(["repairs","products","movements"]);
  App.toast(ok===false?"Возврат проведён. Обновите данные заказа":`Запчасть вернулась на склад «${App.whName(pt.whId)}»`);
});

/* ---------- оплата, выдача, отказ ---------- */
ACT.repPayQ=v=>{const e=$("#rpAmt");if(e)e.value=String(num(v)||"")};
ACT.repPay=id=>{if(!enterRepair(id))return;const r=App.byId("repairs",id),due=App.repDue(r);
  App.openModal(App.head("Предоплата · "+esc(r.num))+`<div class="form">${App.fld("rpAmt","Сумма, ₽",App.inp("rpAmt",due>0?String(due):"","money","0",'autofocus'))}${App.fld("rpM","Способ",App.sel("rpM",Object.entries(App.PAY)))}
    <div class="fld full"><div class="qk"><button type="button" class="chip" data-act="repPayQ" data-id="500">500 ₽</button><button type="button" class="chip" data-act="repPayQ" data-id="1000">1 000 ₽</button>${due>0?`<button type="button" class="chip" data-act="repPayQ" data-id="${due}">Весь остаток (${money(due)})</button>`:""}</div>${App.shiftNote()}</div></div>
    <div class="acts"><button class="btn" data-act="openRepair" data-id="${id}">Назад</button><button class="btn pri" data-act="repPayOk" data-id="${id}">Принять оплату</button></div>`);
  $("#rpAmt").dataset.requestId=App.uuid();
};
ACT.repPayOk=(id,btn)=>run(btn,async()=>{
  const r=App.byId("repairs",id),amount=num(App.val("rpAmt"));
  if(!App.isAmount(amount)||amount<=0)throw new Error("Укажите сумму до копейки");
  if(App.repairTotal(r)>0&&amount>App.repDue(r))throw new Error("Предоплата превышает остаток по ремонту");
  await App.api.rpc("repair_pay_once",{p_request:$("#rpAmt").dataset.requestId,p_id:id,p_amount:amount,p_method:App.val("rpM")});await App.reload(RL);App.toast("Оплата принята");ACT.openRepair(id)});
// An interrupted POST can already have committed. Only read again until the outcome is known.
const issuing=new Set(),unverified=new Set();
function checkIssueDialog(id){
  const order=App.byId("repairs",id);
  App.toast("Статус выдачи не подтверждён");
  App.openModal(App.head("Проверка выдачи"+(order?" · "+esc(order.num):""))+`<p role="status">Пока не удалось проверить статус заказа. Не принимайте оплату повторно. Когда связь появится, проверьте выдачу.</p>
    <div class="acts"><button class="btn pri" data-act="repIssueCheck" data-id="${esc(id)}">Проверить статус</button></div>`);
}
async function readIssue(id){
  const operator=App.me.id;
  const [order,payment]=await Promise.allSettled([
    !App.wsSkip?.("repairs")&&App.reload(["repairs"]),
    App.reload(["cashops"])
  ]);
  if(!operator||operator!==App.me.id)return;
  const fresh=order.status==="fulfilled"&&order.value;
  const current=fresh&&App.byId("repairs",id);
  if(!current)return checkIssueDialog(id);
  unverified.delete(id);
  // The order and its payments are separate reads. Never replay issue if a secondary read fails.
  const paidFresh=payment.status==="fulfilled"&&payment.value;
  App.refresh(...RL.filter(key=>key!=="repairs"&&key!=="cashops"));
  ACT.openRepair(id);
  if(current.status==="done"){
    App.toast(paidFresh===false?"Ремонт выдан. Не удалось обновить список оплат.":"Выдан клиенту");
    ACT.repAct(id);
  }else App.toast("Выдача не подтверждена. Проверьте статус заказа и оплату перед повторной выдачей.");
}
ACT.repIssueCheck=(id,btn)=>run(btn,()=>readIssue(id));
ACT.repIssue=id=>{
  if(!enterRepair(id))return;
  if(issuing.has(id))return App.toast("Проверяем выдачу");
  if(unverified.has(id))return checkIssueDialog(id);
  const r=App.byId("repairs",id);
  if(!r)return App.toast("Заказ не найден");
  if(r.status==="done")return ACT.repAct(id);
  const tot=App.repairTotal(r),paid=App.repairPaid(r),ck=r.checklist||{};
  if(needPrice(r))return App.toast("Не указана стоимость — добавьте выполненные работы"),ACT.openRepair(id);
  const rows=[...(r.services||[]).map(s=>[s.name,num(s.price)*num(s.qty||1)]),...(r.parts||[]).filter(p=>!p.returned&&num(p.price)).map(p=>[p.name,num(p.price)*num(p.qty)])];
  const source=r.warrantyOf?"Гарантийный ремонт":num(r.approvedSum)?"Согласованная стоимость":"Предварительная оценка";
  if(App.repIssueCheckInit)App.repIssueCheckInit(r);
  App.openModal(App.head("Выдача · "+esc(r.num)+" · "+esc(r.device))+`
    <section class="rblk"><h3>Стоимость ремонта</h3><div class="rlns">${rows.map(([n,v])=>`<div class="rln"><span class="rln-n">${esc(n)}</span><b class="num">${money(v)}</b><i></i></div>`).join("")||`<div class="muted">${source}</div>`}</div>
      <div class="rtot num"><span>Сумма</span><b>${money(tot)}</b></div>${r.diagnosis?`<p class="muted">Сделано: ${esc(r.diagnosis)}</p>`:""}</section>
    <section class="rblk"><h3>Проверьте устройство вместе с клиентом</h3>${ck.intake&&App.checkSummary?`<p class="muted">При приёме: ${esc(App.checkSummary(ck.intake))}</p>`:""}
      ${App.repIssueCheckHtml?App.repIssueCheckHtml():""}</section>
    <section class="rblk"><h3>Оплата</h3>
      <div class="form">${(["owner","manager"].includes(App.me.role)||r.warrantyOf?App.fld("riFinal","Итого за ремонт, ₽",App.inp("riFinal",r.warrantyOf?0:tot,"money","")):`<div class="fld"><label>Итого за ремонт</label><b class="big-n num">${money(tot)}</b><input type="hidden" id="riFinal" value="${tot}"><small class="muted">скидку даёт управляющий</small></div>`)}<div class="fld"><label>Уже оплачено</label><b class="big-n num">${money(paid)}</b></div></div>
      <div class="total num"><span>К оплате</span><b id="riDue">${money(Math.max(0,tot-paid))}</b></div>
      <div id="riRefundBox" hidden>${App.fld("riRefund","Как вернуть переплату",App.sel("riRefund",[["","Выберите способ"],...Object.entries(App.PAY)]))}</div>
      <div id="riMethods"><div class="paym">${Object.entries(App.PAY).map(([m,l])=>`<button type="button" class="paybtn" data-act="riAll" data-id="${m}">${l}</button>`).join("")}</div>
      <details class="paysplit"><summary>Разделить оплату</summary><div class="paygrid">${Object.entries(App.PAY).map(([m,l])=>`<div class="fld"><label for="ri_${m}">${l}</label><div class="row-f">${App.inp("ri_"+m,"","money","0")}<button class="btn sm" data-act="riAll" data-id="${m}" aria-label="Всё — ${l}">Всё</button></div></div>`).join("")}</div></details>
      </div>${App.shiftNote()}</section>
    <p class="muted">${num(r.warrantyDays)>0?`Гарантия после выдачи — ${num(r.warrantyDays)} дн. `:""}Откроется акт выдачи для подписи клиента.</p>
    <div class="acts"><button class="btn" data-act="openRepair" data-id="${id}">Назад</button><button class="btn pri" data-act="repIssueOk" data-id="${id}">Выдать и открыть акт</button></div>`,{wide:true});
  const upd=()=>{
    const due=App.moneyDiff(App.val("riFinal"),paid),el=$("#riDue");
    $("#riMethods").hidden=due<=0;
    $("#riRefundBox").hidden=due>=0;
    if(due>=0)$("#riRefund").value="";
    if(due<=0)document.querySelectorAll('#riMethods input').forEach(e=>e.value="");
    const {valid,rest,got}=App.splitPayment("ri_",due);
    el.textContent=!valid?"Проверьте суммы до копейки":due<0?"вернуть клиенту "+money(-due):rest===0?(due?"Сумма верна · "+money(due):"доплаты нет"):!got?money(due):rest>0?"не хватает "+money(rest):"внесено больше на "+money(-rest);
    el.className=!valid?"bad":rest===0||due<0?"ok":got?"bad":"";
    document.querySelectorAll("#modal .paybtn").forEach(b=>b.classList.toggle("on",num(App.val("ri_"+b.dataset.id))>0))};
  document.querySelectorAll("#modal input").forEach(e=>e.addEventListener("input",upd));
  ACT.riAll=m=>{const due=Math.max(0,App.moneyDiff(App.val("riFinal"),paid));Object.keys(App.PAY).forEach(k=>{document.getElementById("ri_"+k).value=k===m?due:""});upd()};
  upd();
};
ACT.repIssueOk=(id,btn)=>run(btn,async()=>{
  if(issuing.has(id))return;
  if(unverified.has(id))return checkIssueDialog(id);
  const r=App.byId("repairs",id),fin=num(App.val("riFinal")),paid=App.repairPaid(r);
  const due=App.moneyDiff(fin,paid),split=App.splitPayment("ri_",due);
  if(!App.val("riFinal")||!App.isAmount(fin)||!split.valid)throw new Error("Проверьте суммы до копейки");
  if(due>0&&!split.got)throw new Error("Выберите, как платит клиент: наличные, карта, QR или перевод");
  if(due>=0&&split.rest!==0)throw new Error("Сумма оплаты не сходится с остатком "+money(due));
  if(due<0&&!App.val("riRefund"))throw new Error("Выберите способ возврата переплаты");
  const pays=due<0?[{method:App.val("riRefund"),amount:due}]:split.payments;
  issuing.add(id);
  try{
    if(App.repIssueCheckSave)await App.repIssueCheckSave(id);
    try{
      await App.api.rpc("repair_issue",{p_id:id,p_final:fin,p_payments:pays});
    }catch(e){
      if(e.denied||!(e.transport||/уже закрыт|fetch|network|timeout|gateway|обрыв|нет связи/i.test(e.message)))throw e;
    }
    unverified.add(id);
    await readIssue(id);
  }finally{issuing.delete(id)}
});

ACT.repCancel=id=>{const r=App.byId("repairs",id),paid=App.repairPaid(r);
  App.openModal(App.head("Отказ от ремонта · "+esc(r.num))+`<div class="form">
    ${App.fld("rcWhy","Причина",App.inp("rcWhy","","text","Дорого для клиента"),"full")}
    ${App.fld("rcFee","Плата за диагностику, ₽",App.inp("rcFee",0,"money"))}
    ${App.fld("rcM","Как вернуть / получить деньги",App.sel("rcM",Object.entries(App.PAY)))}</div>
    <p class="muted">Предоплата ${money(paid)}. Запчасти вернутся на склад, открытые заявки будут отменены.</p>
    <p id="rcBalance" class="num" aria-live="polite"></p>
    ${App.shiftNote()}
    <div class="acts"><button class="btn" data-act="openRepair" data-id="${id}">Назад</button><button class="btn danger" data-act="repCancelOk" data-id="${id}">Оформить отказ</button></div>`);
  const update=()=>{
    const fee=num(App.val("rcFee")),diff=App.moneyDiff(fee,paid);
    $("#rcBalance").textContent=!App.isAmount(fee)?"Проверьте сумму":diff>0?"Получить от клиента "+money(diff):diff<0?"Вернуть клиенту "+money(-diff):"Расчёт без доплаты";
  };
  $("#rcFee").addEventListener("input",update);update();
};
ACT.repCancelOk=(id,btn)=>run(btn,async()=>{await App.api.rpc("repair_cancel",{p_id:id,p_reason:App.val("rcWhy"),p_fee:num(App.val("rcFee")),p_method:App.val("rcM")});await App.reload(RL);App.closeModal();App.toast("Отказ оформлен")});
ACT.repCopy=()=>ACT.copyTxt(App.val("rmT"));
ACT.repWarranty=id=>{const r=App.byId("repairs",id);App.closeModal();ACT.newRepair({warrantyOf:r.id,warrantyNum:r.num,customerId:r.customerId,device:r.device,imei:r.imei,problem:"Гарантия по "+r.num+": "})};
ACT.repairFor=cid=>ACT.newRepair({customerId:cid});

/* ---------- сообщение клиенту ---------- */
ACT.repMsg=(id,_b,_e,kind)=>{const r=App.byId("repairs",id),c=App.cust(r.customerId)||{},st=App.settings(),due=App.repDue(r);
  const site=String(st.siteUrl||"").replace(/\/+$/,"");
  const T={new:`Здравствуйте${c.name?", "+c.name:""}! ${st.shopName||"iCase"}: ваше устройство ${r.device} принято в ремонт, квитанция ${r.num}.${r.dueDate?" Ориентировочный срок — "+App.dt(r.dueDate)+".":""}`,
    approve:`Здравствуйте! ${st.shopName||"iCase"}: по ремонту ${r.num} (${r.device}) диагностика готова${r.diagnosis?": "+r.diagnosis:""}. Стоимость ${money(App.repairTotal(r)||r.estimate)}. Подтвердите, пожалуйста, ремонт.`,
    ready:`Здравствуйте! ${st.shopName||"iCase"}: ваш ${r.device} готов, квитанция ${r.num}.${due?" К оплате "+money(due)+".":""} Ждём вас${st.address?" по адресу "+st.address:""}.`,
    parts:`Здравствуйте! ${st.shopName||"iCase"}: для ремонта ${r.num} заказали запчасть, сообщим, как только придёт.`};
  T.due=`Здравствуйте${c.name?", "+c.name:""}! ${st.shopName||"iCase"}: ремонт ${r.num} (${r.device}) займёт немного больше времени. Новый срок — ${App.dt(r.dueDate)}. Приносим извинения за ожидание.`;
  const txt=T[kind]||T[r.status]||T.ready;
  const fullTxt=txt+(site?` Статус ремонта: ${site}/repair?n=${encodeURIComponent(r.num)}`:"");
  const tel=App.phoneKey(c.phone);
  App.openModal(App.head("Сообщение клиенту")+`${App.fld("rmT","Текст",`<textarea id="rmT" rows="5">${esc(fullTxt)}</textarea>`,"full")}
    <div class="acts"><button class="btn" data-act="repCopy">Скопировать</button>
      ${tel?`<a class="btn" href="https://wa.me/7${tel}?text=${encodeURIComponent(fullTxt)}" target="_blank" rel="noopener">WhatsApp</a><a class="btn" href="https://t.me/+7${tel}" target="_blank" rel="noopener">Telegram</a><a class="btn pri" href="sms:+7${tel}?body=${encodeURIComponent(fullTxt)}">SMS</a>`:""}</div>
    <p class="muted">Автоматическая отправка (SMS или Telegram-бот) подключается в настройках — пока сообщение отправляется вручную с телефона.</p>`)};

/* ---------- квитанция и акт ---------- */
function doc(r,kind){
  const st=App.settings(),c=App.cust(r.customerId)||{},ph=fmtPh(c.phone),pt=App.byId("points",r.pointId)||{},paid=App.repairPaid(r),we=App.repWarrantyEnd(r);const ck=r.checklist||{};
  const rows=[...(r.services||[]).map(s=>[s.name,num(s.qty||1),num(s.price)]),...(r.parts||[]).filter(p=>!p.returned).map(p=>[p.name,num(p.qty),num(p.price)])];
  const head=`<div class="h"><div><b class="logo">${App.logo("",esc(st.shopName||"iCase"))}</b><div class="s">${esc([st.legalName,st.inn?"ИНН "+st.inn:"",pt.address||st.address,pt.phone||st.phone].filter(Boolean).join(" · "))}</div></div>
    <div class="r"><b>${kind==="act"?"Акт выдачи":"Квитанция о приёме в ремонт"}</b><div>№ ${esc(r.num)} от ${App.dt(kind==="act"?r.closedAt:r.createdAt)}</div></div></div>`;
  const kv=(l,v)=>v?`<tr><td>${l}</td><td>${esc(v)}</td></tr>`:"";
  const body=`${head}<table class="kv">${kv("Клиент",[c.name,ph].filter(Boolean).join(", "))}${kv("Устройство",r.device)}${kv("IMEI / S/N",r.imei)}${kv("Неисправность",r.problem)}${kv("Комплектация",r.kit||"—")}${kv("Внешний вид",r.appearance||"—")}${kv("Осмотр при приёме",ck.intake&&App.checkSummary?App.checkSummary(ck.intake):"")}${kv("Фото при приёме",(r.photos||[]).filter(p=>p.kind==="intake").length?(r.photos||[]).filter(p=>p.kind==="intake").length+" шт., хранятся в сервисе":"")}${kind==="act"?kv("Проверено при выдаче",ck.issue&&App.checkSummary?App.checkSummary(ck.issue):""):""}
    ${kind==="act"?kv("Выполнено",r.diagnosis):kv("Предварительная стоимость",num(r.estimate)?money(r.estimate):"после диагностики")+kv("Срок",r.dueDate?App.dt(r.dueDate):"")+kv("Предоплата",paid?money(paid):"")}</table>
    ${kind==="act"&&rows.length?`<table class="it"><tr><th>Работа / запчасть</th><th>Кол-во</th><th>Цена</th><th>Сумма</th></tr>${rows.map(([n,q,p])=>`<tr><td>${esc(n)}</td><td>${q}</td><td>${money(p)}</td><td>${money(q*p)}</td></tr>`).join("")}<tr class="t"><td colspan="3">Итого</td><td>${money(r.finalPrice)}</td></tr></table>`:""}
    ${kind==="act"?`<p>Гарантия на выполненные работы — ${num(r.warrantyDays)} дн.${we?", до "+App.dt(we.toISOString()):""}. Гарантия не распространяется на повреждения после выдачи (удары, влага, вскрытие третьими лицами).</p>
      <p>Устройство получил, работоспособность проверена, претензий к внешнему виду, комплектации и качеству ремонта не имею.</p>`
      :`<p>Клиент согласен: стоимость окончательно определяется после диагностики и согласовывается по телефону. Устройство, не востребованное более ${num(st.storageDays??30)} дней после уведомления о готовности, может быть передано на платное хранение. Данные на устройстве сохраняются по возможности — сервис не несёт ответственности за утрату информации. Устройство выдаётся по квитанции или по документу, удостоверяющему личность.</p>
      ${st.siteUrl?`<p>Статус ремонта: ${esc(String(st.siteUrl).replace(/\/+$/,""))}/repair — номер квитанции и последние 4 цифры телефона.</p>`:""}`}
    <div class="sg"><div>Клиент ____________ / ${esc(c.name||"")}</div><div>${kind==="act"?"Выдал":"Принял"} ____________ / ${esc(App.nameOf(App.me.id))}</div></div>`;
  const css=`@page{size:A4;margin:12mm}body{font:11pt/1.4 Arial,sans-serif;color:#111}.h{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px}.logo{font-size:20pt}.logo-svg{display:block;height:.9em;width:auto}.s{font-size:8.5pt;color:#555}.r{text-align:right}
    table{width:100%;border-collapse:collapse;margin:8px 0}.kv td{padding:4px 6px;border-bottom:1px solid #ddd;vertical-align:top}.kv td:first-child{width:32%;color:#555}.it th,.it td{border:1px solid #bbb;padding:4px 6px;text-align:left}.it .t td{font-weight:700}
    p{font-size:9.5pt;margin:6px 0}.sg{display:flex;justify-content:space-between;margin-top:26px}.cut{border-top:1px dashed #999;margin:18px 0;position:relative}`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(r.num)}</title><style>${css}</style></head><body>${body}${kind==="act"?"":`<div class="cut"></div>${body}`}</body></html>`;
}
ACT.repReceipt=id=>{const r=App.byId("repairs",id);if(!r)return;if(App.printDocForm)App.printDocForm("repair_order",r);else App.printHtml(doc(r,"receipt"))};
ACT.repIntakeAct=id=>{const r=App.byId("repairs",id);if(!r)return;if(App.printDocForm)App.printDocForm("repair_intake",r);else App.printHtml(doc(r,"receipt"))};
ACT.repAct=id=>{const r=App.byId("repairs",id);if(!r)return;if(App.printDocForm)App.printDocForm("repair_works",r);else App.printHtml(doc(r,"act"))};
})();
