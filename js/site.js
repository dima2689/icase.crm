/* iCase CRM v3 · двусторонний обмен с сайтом: заказы, заявки Trade-In, сервис, предзаказы и настройки API / CMS / WooCommerce */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
const FN=()=>(window.ICASE_CONFIG&&window.ICASE_CONFIG.supabaseUrl||"").replace(/\/+$/,"")+"/functions/v1/";
const run=async(btn,fn)=>{if(btn&&btn.disabled)return;if(btn)btn.disabled=true;try{await fn()}catch(e){App.toast(e.message)}finally{if(btn&&document.body.contains(btn))btn.disabled=false}};

App.SO_ST={new:["Новый","warn"],confirmed:["Подтверждён","info"],done:["Проведён","ok"],cancelled:["Отменён","mute"]};
App.SI_ST={new:["Новая","warn"],in_progress:["В работе","info"],converted:["Оформлена","ok"],done:["Завершена","ok"],cancelled:["Отменена","mute"]};
App.SI_KIND={
  trade_in:["Trade-In","info"],
  service:["Сервис / Ремонт","warn"],
  preorder:["Предзаказ","info"],
  waitlist:["Лист ожидания","mute"],
  callback:["Обратный звонок","mute"]
};
const SRC_LBL={site:"Сайт",store:"Магазин",cms:"CMS",woocommerce:"WooCommerce"};
const fmtPh=ph=>ph?(App.fmtPhone(ph)||ph):"";
const dayIso=n=>{const d=new Date(Date.now()+n*864e5);return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
const soSt=o=>{const s=App.SO_ST[o.status]||[o.status,""];return `<span class="pill ${s[1]}">${esc(s[0])}</span>`};
const siSt=q=>{const s=App.SI_ST[q.status]||[q.status,""];return `<span class="pill ${s[1]}">${esc(s[0])}</span>`};
const siKind=q=>{const k=App.SI_KIND[q.kind]||[q.kind,"mute"];return `<span class="pill ${k[1]}">${esc(k[0])}</span>`};
const srcPill=src=>src&&src!=="site"?` <span class="pill mute">${esc(SRC_LBL[src]||src)}</span>`:"";

const PAYLOAD_LABELS=[
  ["brand","Бренд"],["model","Модель"],["device","Устройство"],["memory","Память"],["color","Цвет"],
  ["imei","IMEI / Серийный №"],["battery","Ёмкость АКБ, %"],["condition","Состояние"],
  ["display_cond","Экран"],["body_cond","Корпус"],["kit","Комплектация"],
  ["problem","Неисправность / описание"],["service_name","Услуга"],
  ["target_name","Интересует покупка"],["target_sku","Артикул желаемого товара"],
  ["qty","Количество"],["max_price","Желаемый бюджет, ₽"],["order_num","К заказу"]
];

/* ======================= заказы и заявки с сайта ======================= */
TITLES.orders="Заказы и заявки с сайта";
Object.assign(App.ui,{soMode:"orders",soSt:"open",soQ:"",siSt:"open",siQ:""});

function inquiriesOfMode(mode){
  const all=S.siteinquiries||[];
  if(mode==="trade_in")return all.filter(i=>i.kind==="trade_in");
  if(mode==="requests")return all.filter(i=>i.kind!=="trade_in");
  if(mode==="all_inquiries")return all;
  return all;
}

function statusFilter(key,options,count){
  const current=App.ui[key];
  const rows=options.map(([k,label])=>[k,label,count(k)]);
  return `<div class="site-status">
    ${App.sel(key+"Select",rows.map(([k,label,n])=>[k,`${label} (${n})`]),current,`data-filter-sel="${key}" aria-label="Статус"`)}
    <div class="chips">${rows.map(([k,label,n])=>`<button class="chip ${current===k?"on":""}" data-act="${key}" data-id="${k}">${label}<b>${n}</b></button>`).join("")}</div>
  </div>`;
}

VIEWS.orders={
  ownSearch:true,
  actions:()=>App.can("sale")?'<button class="btn" data-act="pzNew">+ Предзаказ</button><button class="btn pri" data-act="soNew">+ Оформить заказ</button>':"",
  render(){
    const u=App.ui,st=App.settings();
    const inqs=S.siteinquiries||[];
    const isOpen=o=>["new","confirmed"].includes(o.status);
    const ordersReady=App.dataReady("siteorders");
    const ordOpenList=ordersReady?S.siteorders.filter(isOpen):[];
    const ordOpen=ordOpenList.length;
    const ordOpenSum=ordOpenList.reduce((a,o)=>a+num(o.total),0);
    const ordProbs=ordOpenList.filter(o=>o.problems).length;
    const tiList=inqs.filter(i=>i.kind==="trade_in"&&["new","in_progress"].includes(i.status));
    const tiOpen=tiList.length;
    const tiSum=tiList.reduce((a,i)=>a+num(i.finalEstimate!=null?i.finalEstimate:i.estimate),0);
    const reqOpen=inqs.filter(i=>i.kind!=="trade_in"&&["new","in_progress"].includes(i.status)).length;
    const mode=u.soMode||"orders";

    const modeTabs=`<div class="tabs">
      <button type="button" class="tab ${mode==="orders"?"on":""}" data-act="soMode" data-id="orders">Заказы${ordOpen?` <b class="num">${ordOpen}</b>`:""}</button>
      <button type="button" class="tab ${mode==="trade_in"?"on":""}" data-act="soMode" data-id="trade_in">Трейд-ин${tiOpen?` <b class="num">${tiOpen}</b>`:""}</button>
      <button type="button" class="tab ${mode==="requests"?"on":""}" data-act="soMode" data-id="requests">Сервис и предзаказы${reqOpen?` <b class="num">${reqOpen}</b>`:""}</button>
      <button type="button" class="tab ${mode==="all_inquiries"?"on":""}" data-act="soMode" data-id="all_inquiries">Все заявки${inqs.length?` (${inqs.length})`:""}</button>
    </div>${mode==="orders"&&ordOpen?`<div class="workflow-totals">
      ${ordProbs?`<strong class="badc">Требуют внимания: ${ordProbs}</strong>`:""}
      <span>В работе на <b class="num">${money(ordOpenSum)}</b></span>

    </div>`:mode==="trade_in"&&tiSum?`<div class="workflow-totals"><span>Оценки на <b class="num">${money(tiSum)}</b></span></div>`:""}`;

    if(mode!=="orders"){
      const base=inquiriesOfMode(mode);
      const q=(u.siQ||"").toLowerCase().trim();
      const matchSt=i=>u.siSt==="all"||(u.siSt==="open"?["new","in_progress"].includes(i.status):i.status===u.siSt);
      const cnt=k=>base.filter(i=>k==="open"?["new","in_progress"].includes(i.status):k==="all"||i.status===k).length;
      const list=App.sortDesc(base).filter(i=>matchSt(i)&&(!q||[i.num,i.extId,i.name,i.phone,i.email,i.title,i.note,JSON.stringify(i.payload||{})].join(" ").toLowerCase().includes(q)));
      return `${modeTabs}
      ${st.siteInquiries===false?`<div class="banner info site-disabled">Приём заявок выключен.${App.can("settings")?' <button class="btn sm" data-act="settingsTab" data-id="site">Настройки сайта</button>':""}</div>`:""}
      ${statusFilter("siSt",[["open","В работе"],["converted","Оформленные"],["done","Завершённые"],["cancelled","Отменённые"],["all","Все"]],cnt)}
      <div class="row-f"><input id="siQ" type="search" placeholder="№ заявки, клиент, устройство" value="${esc(u.siQ)}" data-filter="siQ" aria-label="Поиск заявки" style="flex:1 1 260px"></div>
      <section class="card crow-list">${list.map(i=>{
        const p=i.payload||{};
        const sub=[p.memory,p.color,p.battery!=null?"АКБ "+p.battery+"%":"",p.condition||p.body_cond,p.problem||p.service_name].filter(Boolean).join(" · ");
        const priceVal=i.finalEstimate!=null?i.finalEstimate:i.estimate;
        return `<button type="button" class="crow sorow" data-act="openSI" data-id="${esc(i.id)}">
          <span class="cav ${i.status==="new"?"":"mute"}">${App.ico(i.kind==="trade_in"?"swap":i.kind==="service"?"pencil":"clock")}</span>
          <span class="cnm"><b>${esc(i.num)} · ${esc(i.title||"Заявка")}</b>
            <span class="cpills">${mode==="trade_in"?"":siKind(i)+" "}${siSt(i)}${srcPill(i.source)}</span>
            <small>${App.dtt(i.createdAt)} · ${esc(i.name||"Без имени")}${i.phone?" · "+esc(fmtPh(i.phone)):""}${sub?" · "+esc(sub):""}</small>
            ${i.managerNote?`<small class="muted">Ответ: ${esc(i.managerNote)}</small>`:""}
          </span>
          <span class="csum">${priceVal!=null?money(priceVal):"—"}${i.finalEstimate!=null&&i.estimate!=null&&i.finalEstimate!==i.estimate?`<br><small class="muted">сайт: ${money(i.estimate)}</small>`:""}</span>
        </button>`;
      }).join("")||`<div class="empty">${base.length||q?"Нет заявок по выбранным условиям.":mode==="trade_in"?"Заявок на оценку Trade-In пока нет.":"Заявок пока нет."}</div>`}</section>`;
    }

    if(!ordersReady)return modeTabs+'<p class="hint bad" role="alert">Не удалось загрузить заказы. Проверьте соединение и повторите запрос.</p>';
    const settingsReady=App.dataReady("settings");
    const emptyHint=settingsReady&&st.siteOrders
      ?"Заказов пока нет. Нажмите «+ Оформить заказ» или дождитесь заказа с сайта."
      :"Заказов пока нет. Можно оформить заказ вручную.";
    const q=u.soQ.toLowerCase();
    const matchesStatus=(o,key)=>{
      if(key==="open")return isOpen(o);
      if(key==="paid"||key==="unpaid")return isOpen(o)&&(key==="paid"?o.paid:!o.paid&&!o.paymentReview&&!o.routeBlocked&&!App.siteReserveReview(o));
      return key==="all"||o.status===key;
    };
    const list=App.sortDesc(S.siteorders).filter(o=>matchesStatus(o,u.soSt)
      &&(!q||[o.num,o.extId,o.name,o.phone,o.email,(o.items||[]).map(i=>i.name).join(" ")].join(" ").toLowerCase().includes(q)));
    const cnt=k=>S.siteorders.filter(o=>matchesStatus(o,k)).length;
    return `${modeTabs}
    ${!settingsReady?'<p class="hint bad" role="alert">Не удалось проверить приём заказов с сайта.</p>':!st.siteOrders?`<div class="banner info site-disabled">Заказы с сайта отключены.${App.can("settings")?' <button class="btn sm" data-act="settingsTab" data-id="site">Настройки сайта</button>':""}</div>`:""}
    ${statusFilter("soSt",[["open","В работе"],["paid","С отметкой оплаты"],["unpaid","Ожидают оплаты"],["done","Проведённые"],["cancelled","Отменённые"],["all","Все"]],cnt)}
    <div class="row-f"><input id="soQ" type="search" placeholder="Заказ, клиент, товар" value="${esc(u.soQ)}" data-filter="soQ" aria-label="Поиск заказа" style="flex:1 1 260px"></div>
    <section class="card crow-list">${list.map(o=>`<button type="button" class="crow sorow" data-act="openSO" data-id="${esc(o.id)}">
        <span class="cav ${o.status==="new"?"":"mute"}">${o.problems?App.ico("alert"):App.ico("cart")}</span>
        <span class="cnm"><b>${esc(o.num)} · ${esc(o.name||"Без имени")}</b><span class="cpills">${soSt(o)}${paymentPill(o)}${o.tradeIn?' <span class="pill info">Trade-In</span>':""}${srcPill(o.source)}</span>${App.sitePaymentReview(o)?`<small>Сумма оплаты не подтверждена. ${reviewStep()}</small>`:""}<small>${App.dtt(o.createdAt)}${o.phone?" · "+esc(fmtPh(o.phone)):""}${o.delivery?" · "+esc(o.delivery):""}</small><small>${esc((o.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", "))}</small>${o.problems?`<small class="bad">${esc(o.problems)}</small>`:""}</span>
        <span class="csum">${money(o.total)}</span></button>`).join("")||`<div class="empty">${S.siteorders.length||q?"Нет заказов по выбранным условиям.":emptyHint}</div>`}</section>`;
  }
};

ACT.soMode=k=>{App.ui.soMode=k;App.render()};
ACT.soSt=k=>{App.ui.soSt=k;App.render()};
ACT.siSt=k=>{App.ui.siSt=k;App.render()};
/* ---------- карточка заказа с сайта ---------- */
const paidOnSite=o=>o.paymentReview||(o.source!=="store"&&o.paid);
App.sitePaymentReview=o=>paidOnSite(o)&&["new","confirmed"].includes(o.status);
App.siteReserveReview=o=>!o.routeBlocked&&!paidOnSite(o)&&!o.paid&&(o.source!=="store"||o.extId)&&
  ["new","confirmed"].includes(o.status)&&(!o.reserveWh||!o.pointId||o.pointId!==o.reservePoint||
  (App.settings().siteReserveWh&&App.settings().siteReserveWh!==o.reserveWh));
const reserveNotice=()=>App.can("finance")
  ?"Не принимайте оплату. Сверьте точку заказа, склад резерва и серийный номер с движениями товара. Выдача заблокирована."
  :"Не принимайте оплату. Передайте номер заказа управляющему для сверки склада и резерва.";
const reviewStep=()=>App.can("finance")?"Сверьте заказ и сумму у платёжного провайдера.":"Передайте номер заказа управляющему.";
const paidNotice=()=>`Сумма оплаты не подтверждена. Не принимайте оплату повторно. ${reviewStep()} Выдача без зачёта аванса заблокирована.`;
const paymentPill=o=>{
  if(App.siteReserveReview(o))return ' <span class="pill warn">Сверить резерв</span>';
  if(App.sitePaymentReview(o))return ' <span class="pill warn">Сверить оплату</span>';
  if(o.status==="cancelled"&&paidOnSite(o))return ' <span class="pill warn">Проверить возврат</span>';
  return o.paid&&o.source==="store"?' <span class="pill ok">оплачен</span>':"";
};
ACT.openSO=id=>{
  if(App.ws!=="crm"&&!App.enterWorkspace("crm","orders"))return;
  const draw=()=>{
    const o=App.byId("siteorders",id);if(!o)return App.closeModal();
    const open=["new","confirmed"].includes(o.status),can=App.can("sale");
    const c=o.customerId?App.cust(o.customerId):null,sale=o.saleId?App.byId("sales",o.saleId):null;
    const linkedInq=(S.siteinquiries||[]).find(i=>i.orderId===o.id);
    const ti=o.tradeIn;
    App.redrawModal(App.head("Заказ "+esc(o.num),soSt(o)+paymentPill(o)+srcPill(o.source))+`
      ${App.siteReserveReview(o)?`<p role="alert" class="hint warn">${reserveNotice()}</p>`:""}
      ${open&&paidOnSite(o)?`<p role="alert" class="hint warn">${paidNotice()}</p>`:""}
      ${o.problems?`<div class="banner err">${esc(o.problems)}${open&&!o.routeBlocked?"<br><small>Позиции, которых нет в каталоге CRM, при проведении попадут в чек как «товар вне каталога» без списания со склада.</small>":""}</div>`:""}
      <div class="tiles"><div class="tile"><span>Покупатель</span><b class="mid">${esc(o.name||"—")}</b><small>${o.phone?`<a class="num" href="tel:+7${App.phoneKey(o.phone)}">${esc(fmtPh(o.phone))}</a>`:""}${o.email?" · "+esc(o.email):""}</small></div>
        <div class="tile"><span>Сумма</span><b>${money(o.total)}</b><small>${esc(o.payment||"")}${o.promoCode?" · промокод "+esc(o.promoCode):""}${o.bonusUsed?" · бонусы "+money(o.bonusUsed):""}</small></div>
        <div class="tile"><span>Получение</span><b class="mid">${esc(o.delivery||"—")}</b><small>${esc(o.address||"")}</small></div></div>
      ${o.note?`<p class="muted">Комментарий покупателя: ${esc(o.note)}</p>`:""}
      ${ti?`<div class="fbox" style="margin-top:10px"><b>Trade-In к заказу:</b> ${esc([ti.brand,ti.model||ti.device,ti.memory,ti.color,ti.battery!=null?"АКБ "+ti.battery+"%":""].filter(Boolean).join(" · ")||"Устройство клиента")}${ti.estimate!=null?" · предварительная оценка "+money(ti.estimate):""}${linkedInq?` <button class="btn sm" data-act="openSI" data-id="${esc(linkedInq.id)}">Открыть заявку ${esc(linkedInq.num)}</button>`:""}</div>`:""}
      <div class="whlist" style="margin-top:12px">${(o.items||[]).map(i=>{const p=i.productId?App.byId("products",i.productId):null;const reserved=(i.from||[]).reduce((a,f)=>a+num(f.qty),0);
        return `<div class="whr"><span class="whr-main" style="cursor:default"><b>${esc(i.name)}</b><small>${p?esc(App.catName(p)):"нет в CRM"}${i.sku?" · "+esc(i.sku):""}${(i.from||[]).length?" · резерв: "+(i.from||[]).map(f=>esc(App.whName(f.wh))+(f.qty>1?" ×"+f.qty:"")).join(", "):""}</small>${i.problem?`<small class="bad">${esc(i.problem)}</small>`:""}</span>
          <span class="whr-q ${reserved<i.qty&&open?"bad":""}">${i.qty} шт</span><span class="whr-p">${money(i.price*i.qty)}</span></div>`}).join("")}</div>
      <div class="row-f wrap" style="margin-top:10px">${o.phone?`<button class="btn sm" data-act="soMsg" data-id="${esc(o.id)}">Написать покупателю</button>`:""}${c?`<button class="btn sm" data-act="openClient" data-id="${esc(c.id)}">Карточка клиента</button>`:""}${sale?`<button class="btn sm" data-act="openSale" data-id="${esc(sale.id)}">Продажа ${esc(sale.num)}</button>`:""}${o.extId?`<small class="muted">ID на сайте: ${esc(o.extId)}</small>`:""}</div>
      ${open&&can&&!o.routeBlocked?`<div class="acts"><button class="btn" data-act="printSO" data-id="${esc(id)}">Печать</button><button class="btn" data-act="soEdit" data-id="${esc(id)}" ${App.siteReserveReview(o)?"disabled":""}>Изменить</button><button class="btn danger" data-act="soCancel" data-id="${esc(id)}">Отменить заказ</button>${o.status==="new"?`<button class="btn" data-act="soConfirm" data-id="${esc(id)}">Подтвердить</button>`:""}<button class="btn pri" data-act="soPay" data-id="${esc(id)}" ${paidOnSite(o)||App.siteReserveReview(o)?"disabled":""}>${paidOnSite(o)||App.siteReserveReview(o)?"Нужна сверка":"Провести продажу"}</button></div>`:`<div class="acts"><button class="btn" data-act="printSO" data-id="${esc(id)}">Печать</button><button class="btn" data-act="close">Закрыть</button></div>`}`);
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};

/* ---------- создание и редактирование заказа в CRM ---------- */
const SO_DELIV=["Самовывоз в магазине","Курьер по городу","Доставка СДЭК / ТК","Почта России","Другое"];
const SO_PAY_LBL=["При получении","Наличные","Карта","QR (СБП)","Перевод","Оплачен онлайн"];
let SOF=null;
function soWhList(){const rsv=App.settings().siteReserveWh;return App.whs().filter(w=>!App.isServiceWarehouse(w.id)&&w.id!==rsv&&w.kind!=="Резерв")}
function soKeep(){
  if(!SOF||!document.getElementById("soPhone"))return;
  [["soCName","customName"],["soCPrice","customPrice"],["soPhone","phone"],["soName","name"],["soEmail","email"],["soDelivery","delivery"],["soWh","whId"],["soAddr","address"],["soPayName","payment"],["soNote","note"]].forEach(([id,k])=>{
    const el=document.getElementById(id);if(el)SOF[k]=el.value;
  });
  const pd=document.getElementById("soPaid");if(pd)SOF.paid=pd.checked;
}
ACT.soNew=(cid)=>{
  if(!App.can("sale"))return App.toast("Нет права оформлять заказы");
  const c=typeof cid==="string"&&cid?App.cust(cid):null;
  const pt=App.point(),whs=soWhList(),defWh=(pt&&pt.cashWh&&whs.some(w=>w.id===pt.cashWh)?pt.cashWh:(whs[0]&&whs[0].id))||"";
  SOF={id:null,num:"",phone:c?fmtPh(c.phone):"",name:c?c.name:"",email:c?c.email||"":"",delivery:"Самовывоз в магазине",whId:defWh,
    address:pt?(pt.address||pt.name||""):"",payment:"При получении",paid:false,note:"",customOpen:false,items:[]};
  drawSOForm();
};
ACT.soEdit=id=>{
  const o=App.byId("siteorders",id);if(!o)return;
  const pt=App.point(),whs=soWhList(),firstFrom=((o.items||[]).flatMap(i=>i.from||[])[0]||{}).wh;
  const defWh=(firstFrom&&whs.some(w=>w.id===firstFrom)?firstFrom:(pt&&pt.cashWh&&whs.some(w=>w.id===pt.cashWh)?pt.cashWh:(whs[0]&&whs[0].id)))||"";
  SOF={id:o.id,num:o.num,phone:o.phone?App.fmtPhone(o.phone):"",name:o.name||"",email:o.email||"",
    delivery:o.delivery||"Самовывоз в магазине",whId:defWh,address:o.address||"",payment:o.payment||"При получении",
    paid:!!o.paid,paidOnSite:paidOnSite(o),note:o.note||"",customOpen:false,
    items:(o.items||[]).map(i=>({productId:i.productId||"",unitId:i.unitId||(((i.from||[])[0]||{}).unit||""),name:i.name||"",sku:i.sku||"",qty:Math.max(1,num(i.qty)||1),price:Math.max(0,num(i.price))}))};
  drawSOForm();
};
const soLineCents=l=>App.valueError(l.qty,"req posint")||App.valueError(l.price,"req money")?NaN:l.qty*App.amountCents(l.price);
const soAmount=cents=>Number.isSafeInteger(cents)?money(cents/100):"—";
const soTotal=()=>soAmount(SOF.items.reduce((a,l)=>a+soLineCents(l),0));
function drawSOForm(){
  const whs=soWhList(),delivOpts=[...new Set([...SO_DELIV,...(SOF.delivery?[SOF.delivery]:[])])];
  const payOpts=[...new Set([...SO_PAY_LBL,...(SOF.payment?[SOF.payment]:[])])];
  const html=App.head(SOF.id?"Изменить заказ "+esc(SOF.num):"Новый заказ")+`
    <div class="form">
      ${App.fld("soPhone","Телефон покупателя",App.inp("soPhone",SOF.phone,"tel","+7 900 000-00-00",'autocomplete="off"'))}
      ${App.fld("soName","Имя покупателя",App.inp("soName",SOF.name,"text","Как обращаться"))}
      <div class="fld full"><span class="hint" id="soHint"></span></div>
      ${App.fld("soDelivery","Способ получения",App.sel("soDelivery",delivOpts,SOF.delivery))}
      ${App.fld("soWh","Склад резерва",App.sel("soWh",whs.map(w=>[w.id,w.name]),SOF.whId))}
      ${App.fld("soAddr","Адрес доставки / пункт выдачи",App.inp("soAddr",SOF.address,"text","Адрес доставки"),"full")}
      ${App.fld("soPayName","Способ оплаты",App.sel("soPayName",payOpts,SOF.payment))}
      ${App.fld("soEmail","Email (необязательно)",App.inp("soEmail",SOF.email,"email","client@mail.ru"))}
      <div class="fld full">${SOF.paidOnSite?"Требуется сверка оплаты":App.chk("soPaid","Заказ уже оплачен покупателем",SOF.paid)}</div>
      ${App.fld("soNote","Комментарий к заказу",App.inp("soNote",SOF.note,"text","Время, домофон"),"full")}
    </div>
    <h3 class="sub-h">Состав заказа</h3>
    <div class="row-f addrow" style="align-items:flex-end">
      <div class="fld grow" style="flex:1 1 240px"><label for="soItemQ">Добавить товар из каталога</label><input id="soItemQ" type="search" autocomplete="off" data-live="1" placeholder="Товар или артикул"><div id="soItemBox" class="pick" hidden></div></div>
      <button type="button" class="btn" data-act="soCustomToggle">${SOF.customOpen?"Скрыть свою позицию":"+ Своя позиция"}</button>
    </div>
    ${SOF.customOpen?`<div class="row-f addrow fbox" style="margin-bottom:10px;align-items:flex-end">
      <div class="fld" style="flex:2 1 180px"><label for="soCName">Название позиции / доставки</label>${App.inp("soCName",SOF.customName||"","text","Доставка курьером / аксессуар")}</div>
      <div class="fld" style="flex:1 1 110px"><label for="soCPrice">Цена, ₽</label>${App.inp("soCPrice",SOF.customPrice||"","money","0",'min="0"')}</div>
      <button type="button" class="btn pri" data-act="soCustomAdd">Добавить</button>
    </div>`:""}
    <div class="tbl-wrap"><table><thead><tr><th>Позиция</th><th class="n">В наличии</th><th class="n">Кол-во</th><th class="n">Цена, ₽</th><th class="n">Сумма</th><th></th></tr></thead><tbody>
      ${SOF.items.map((l,i)=>{
        const p=l.productId?App.byId("products",l.productId):null;
        const have=p?App.freeQty(p,SOF.whId):null;
        const ser=!!(p&&p.trackSerial);
        return `<tr>
          <td><b>${esc(l.name||(p&&p.name)||"—")}</b>${l.unitId?`<span class="sub">Экземпляр выбран</span>`:p?`<span class="sub">${esc(App.catName(p))}</span>`:'<span class="sub">вне каталога</span>'}</td>
          <td class="n">${have===null?"—":`${have} шт`}</td>
          <td class="n">${ser?`<span>1</span>`:`<input type="number" min="1" value="${esc(l.qty??"")}" data-so-i="${i}" data-so-k="qty" data-live="1" style="width:68px;text-align:right" aria-label="Количество">`}</td>
          <td class="n"><input type="text" data-money inputmode="decimal" autocomplete="off" min="0" value="${esc(l.price??"")}" data-so-i="${i}" data-so-k="price" data-live="1" style="width:104px;text-align:right" aria-label="Цена"></td>
          <td class="n"><b data-so-line="${i}">${soAmount(soLineCents(l))}</b></td>
          <td><button type="button" class="btn sm ghost danger" data-act="soLineDel" data-id="${i}" aria-label="Удалить позицию">${App.ico("x","sm")}</button></td>
        </tr>`;
      }).join("")||'<tr><td colspan="6" class="empty">Выберите товар из выпадающего списка выше или добавьте свою позицию</td></tr>'}
    </tbody></table></div>
    <div class="total" style="margin-top:10px"><span>Итого по заказу</span><b id="soFormTot">${soTotal()}</b></div>
    <div class="acts">
      ${SOF.id?`<button type="button" class="btn" data-act="openSO" data-id="${esc(SOF.id)}">Назад</button>`:`<button type="button" class="btn" data-act="close">Отмена</button>`}
      <button type="button" class="btn pri" data-act="soSave">${SOF.id?"Сохранить изменения":"Оформить заказ и зарезервировать"}</button>
    </div>`;
  if(!$("#scrim").hidden&&document.getElementById("soPhone")){$("#modal").className="modal wide";$("#modal").innerHTML=html}
  else App.openModal(html,{wide:true});

  App.bindCustomer("so",c=>{if(c&&!App.val("soEmail")&&c.email){const em=$("#soEmail");if(em){em.value=c.email;SOF.email=c.email}}});
  if(App.comboPicker){
    const addrs=[...new Set(S.points.filter(pt=>pt.active!==false).map(pt=>[pt.name,pt.address].filter(Boolean).join(" — ")).filter(Boolean))];
    if(addrs.length)App.comboPicker("soAddr",addrs);
  }
  const whEl=$("#soWh");if(whEl)whEl.addEventListener("change",()=>{soKeep();drawSOForm()});
  App.productPicker("soItemQ","soItemBox",{wh:()=>App.val("soWh")||SOF.whId,inStock:false,onPick:(prod,unit)=>{
    soKeep();
    if(prod.trackSerial){
      const addUnit=u=>{
        if(u&&SOF.items.some(x=>x.unitId===u.id))return App.toast("Этот экземпляр уже в заказе");
        SOF.items.push({productId:prod.id,unitId:u?u.id:"",name:prod.name+(u?" ("+App.unitCode(u)+")":""),sku:prod.sku||"",qty:1,price:u?App.unitPrice(u,prod):num(prod.price)});
        drawSOForm();
      };
      if(unit&&unit.id)return addUnit(unit);
      const availUnits=App.unitsOf?App.unitsOf(prod.id,{wh:SOF.whId}).filter(u=>!SOF.items.some(x=>x.unitId===u.id)):[];
      if(availUnits.length>1&&App.chooseUnit)return App.chooseUnit({productId:prod.id,wh:SOF.whId,exclude:SOF.items.map(x=>x.unitId).filter(Boolean),title:"Выберите экземпляр для резерва",onPick:addUnit});
      return addUnit(availUnits[0]||null);
    }
    const ex=SOF.items.find(x=>x.productId===prod.id&&!x.unitId);
    if(ex)ex.qty=num(ex.qty)+1;
    else SOF.items.push({productId:prod.id,unitId:"",name:prod.name,sku:prod.sku||"",qty:1,price:num(prod.price)});
    drawSOForm();
  }});
  document.querySelectorAll("#modal [data-so-i]").forEach(inp=>inp.addEventListener("input",()=>{
    const it=SOF.items[+inp.dataset.soI];if(!it)return;
    const k=inp.dataset.soK;
    it[k]=k==="price"?inp.value:inp.value===""?null:num(inp.value);
    const cell=document.querySelector(`#modal [data-so-line="${inp.dataset.soI}"]`);
    if(cell)cell.textContent=soAmount(soLineCents(it));
    const totEl=$("#soFormTot");
    if(totEl)totEl.textContent=soTotal();
  }));
}
ACT.soCustomToggle=()=>{if(!SOF)return;soKeep();SOF.customOpen=!SOF.customOpen;drawSOForm();setTimeout(()=>$("#soCName")?.focus(),0)};
ACT.soCustomAdd=()=>{
  if(!SOF)return;soKeep();
  const nm=App.val("soCName"),pr=App.amountCents(App.val("soCPrice"))/100;
  if(!App.isAmount(pr))return App.toast("Укажите цену до копейки");
  if(!nm)return App.toast("Укажите название позиции");
  SOF.items.push({productId:"",unitId:"",name:nm,sku:"",qty:1,price:pr});
  SOF.customName=SOF.customPrice="";SOF.customOpen=false;drawSOForm();
};
ACT.soLineDel=idx=>{if(!SOF)return;soKeep();SOF.items.splice(+idx,1);drawSOForm()};
ACT.soSave=(_,btn)=>run(btn,async()=>{
  if(!SOF)return;soKeep();
  if(SOF.customName?.trim()||SOF.customPrice?.trim()){
    if(!SOF.customOpen){SOF.customOpen=true;drawSOForm()}
    $("#soCName")?.focus();
    throw new Error("Добавьте позицию в заказ или очистите её название и цену");
  }
  if(!SOF.items.length)throw new Error("Добавьте хотя бы один товар в заказ");
  if(SOF.items.some(i=>!Number.isSafeInteger(soLineCents(i))))
    throw new Error("Проверьте целое количество и цену каждой позиции");
  const pt=App.point();
  const savedId=await App.api.rpc("crm_order_save",{p:{
    id:SOF.id||null,
    point_id:pt?pt.id:null,
    warehouse_id:SOF.whId||null,
    phone:SOF.phone,
    name:SOF.name,
    email:SOF.email||null,
    delivery:SOF.delivery,
    address:SOF.address||null,
    payment:SOF.payment,
    paid:!!SOF.paid,
    note:SOF.note||null,
    items:SOF.items.map(i=>({product_id:i.productId||null,unit_id:i.unitId||null,name:i.name,sku:i.sku||null,qty:i.qty,price:App.amountCents(i.price)/100}))
  }},["site_orders","products","units","stock","stock_movements","tasks","customers"]);
  await App.reload(["siteorders","products","units","movements","tasks","customers"]);
  App.closeModal();
  App.toast(SOF.id?"Заказ обновлён":"Заказ оформлен");
  if(savedId)ACT.openSO(savedId);
});

ACT.soConfirm=(id,btn)=>run(btn,async()=>{await App.api.rpc("site_order_confirm",{p_id:id},["site_orders"]);await App.reload(["siteorders"]);App.toast("Заказ подтверждён, статус отправлен на сайт")});
const orderResultCols=["siteorders","sales","products","units","cashops","movements","tasks"];
async function checkOrderResult(id,btn,error){
  // A failed response can follow a commit. Never submit a second write here.
  const loaded=await App.reload(orderResultCols).catch(()=>false);
  const current=App.dataReady("siteorders")&&App.byId("siteorders",id);
  const done=current?.status==="done"&&current.saleId;
  if(done||current?.status==="cancelled"){
    if(btn.isConnected)App.closeModal();
    const message=done?"Заказ уже проведён. Не принимайте оплату повторно.":"Заказ уже отменён.";
    return App.toast(message+(loaded?"":" Обновите остатки и журнал."));
  }
  if(current&&paidOnSite(current)&&btn.dataset.act==="soPayOk"){
    if(btn.isConnected)App.closeModal();
    return App.toast(paidNotice());
  }
  if(!current||error.transport){
    if(btn.isConnected)App.closeModal();
    return App.toast("Результат не подтверждён. Обновите заказ. Не принимайте оплату повторно.");
  }
  throw error;
}
ACT.soCancel=(id,btn)=>{
  const order=App.byId("siteorders",id);
  const warning=order&&paidOnSite(order)?"Снять резерв? Возврат оплаты нужно проверить отдельно.":"Нажмите ещё раз: резерв снимется, на сайте заказ станет «Отменён»";
  if(!App.confirm2(btn,warning))return;
  run(btn,async()=>{
    try{await App.api.rpc("site_order_cancel",{p_id:id,p_reason:null},["site_orders","products","units","stock_movements","tasks"])}
    catch(e){return checkOrderResult(id,btn,e)}
    await App.reload(["siteorders","products","units","movements","tasks"]);
    App.toast("Заказ отменён, резерв снят")
  })
};
ACT.soPay=id=>{
  const o=App.byId("siteorders",id);if(!o)return;
  if(App.siteReserveReview(o))return App.toast(reserveNotice());
  if(o.routeBlocked)return App.toast(o.problems);
  if(paidOnSite(o))return App.toast(paidNotice());
  if(App.ws!=="pos"&&!App.enterWorkspace("pos"))return;
  const defM=o.paid?"transfer":/карт/i.test(o.payment||"")?"card":/сбп|qr/i.test(o.payment||"")?"sbp":/перевод|онлайн/i.test(o.payment||"")?"transfer":"cash";
  App.openModal(App.head("Провести заказ "+esc(o.num)+" · "+money(o.total))+`
    <p class="muted">Товар спишется из резерва, продажа попадёт в выручку и кассовую смену точки, статус заказа станет «Проведён».</p>
    <div class="paym">${Object.entries(App.PAY).map(([m,l])=>`<button type="button" class="paybtn ${m===defM?"on":""}" data-act="soPayOne" data-id="${m}">${l}</button>`).join("")}</div>
    <details class="paysplit"><summary>Разделить оплату по способам</summary>
      <div class="paygrid">${Object.entries(App.PAY).map(([m,l])=>`<div class="fld"><label for="sop_${m}">${l}</label><div class="row-f">${App.inp("sop_"+m,m===defM?num(o.total):"","money","0",'min="0"')}<button type="button" class="btn sm" data-act="soPayOne" data-id="${m}">Всё</button></div></div>`).join("")}</div>
    </details>
    ${App.shiftNote()}
    <div class="total"><span id="soPayLbl">Оплата распределена</span><b id="soPayLeft" class="ok">${money(o.total)}</b></div>
    <div class="acts"><button class="btn" data-act="openSO" data-id="${esc(id)}">Назад</button><button class="btn pri" data-act="soPayOk" data-id="${esc(id)}">Провести продажу</button></div>`);
  const upd=()=>{
    const {valid,rest:left}=App.splitPayment("sop_",o.total),ok=valid&&left===0;
    const lbl=$("#soPayLbl"),val=$("#soPayLeft");
    if(lbl)lbl.textContent=!valid?"Проверьте суммы до копейки":ok?"Оплата распределена":left<0?"Переплата":"Осталось распределить";
    if(val){val.textContent=!valid?"—":ok?money(o.total):money(Math.abs(left));val.className=ok?"ok":"bad"}
    document.querySelectorAll("#modal .paybtn").forEach(b=>b.classList.toggle("on",num(App.val("sop_"+b.dataset.id))>0));
  };
  document.querySelectorAll('#modal [id^="sop_"]').forEach(el=>el.addEventListener("input",upd));
  ACT.soPayOne=m=>{Object.keys(App.PAY).forEach(k=>{const el=document.getElementById("sop_"+k);if(el)el.value=k===m?num(o.total):""});upd()};
};
ACT.soPayOk=(id,btn)=>run(btn,async()=>{
  const o=App.byId("siteorders",id);if(!o)return;
  if(App.siteReserveReview(o)){App.closeModal();return App.toast(reserveNotice())}
  if(o.routeBlocked){App.closeModal();return App.toast(o.problems)}
  if(paidOnSite(o)){App.closeModal();return App.toast(paidNotice())}
  const {payments:pays,valid,rest,got:sum}=App.splitPayment("sop_",o.total);
  if(!valid)return App.toast("Проверьте суммы до копейки");
  if(rest!==0)return App.toast("Сумма оплаты ("+money(sum)+") должна совпадать с суммой заказа ("+money(o.total)+")");
  if(pays.some(p=>p.method==="cash")&&App.settings().requireShift&&!App.openShift())return App.toast("Для наличной оплаты сначала откройте кассовую смену");
  let sid;
  try{sid=await App.api.rpc("site_order_complete",{p_id:id,p_payments:pays},["site_orders","sales","products","units","cash_ops","stock_movements","tasks"]);
  }catch(e){return checkOrderResult(id,btn,e)}
  await App.reload(orderResultCols);
  App.closeModal();App.toast("Заказ проведён");
  if(sid&&ACT.openSale)ACT.openSale(sid);
});

/* ---------- карточка заявки с сайта (Trade-In, сервис, предзаказ, ожидание, звонок) ---------- */
ACT.openSI=id=>{
  if(App.ws!=="crm"&&!App.enterWorkspace("crm","orders"))return;
  const draw=()=>{
    const q=App.byId("siteinquiries",id);if(!q)return App.closeModal();
    const p=q.payload||{};
    const c=q.customerId?App.cust(q.customerId):null;
    const ord=q.orderId?App.byId("siteorders",q.orderId):null;
    const prod=q.productId?App.byId("products",q.productId):null;
    const rep=q.repairId?App.byId("repairs",q.repairId):null;
    const pz=q.preorderId?App.byId("preorders",q.preorderId):null;
    const deal=q.dealId?App.byId("deals",q.dealId):null;
    const active=["new","in_progress"].includes(q.status);
    const details=PAYLOAD_LABELS.filter(([k])=>p[k]!==undefined&&p[k]!=null&&String(p[k]).trim()!=="");

    App.redrawModal(App.head(esc(q.num)+" · "+esc(q.title||"Заявка"),siKind(q)+" "+siSt(q)+srcPill(q.source))+`
      <div class="tiles">
        <div class="tile"><span>Клиент</span><b class="mid">${esc(q.name||"—")}</b><small>${q.phone?`<a class="num" href="tel:+7${App.phoneKey(q.phone)}">${esc(fmtPh(q.phone))}</a>`:""}${q.email?" · "+esc(q.email):""}</small></div>
        <div class="tile"><span>Предварительно на сайте</span><b>${q.estimate!=null?money(q.estimate):"—"}</b><small>${App.dtt(q.createdAt)}</small></div>
        <div class="tile"><span>Оценка / итог CRM</span><b>${q.finalEstimate!=null?money(q.finalEstimate):"—"}</b><small>${esc(q.extId?"ID: "+q.extId:"")}</small></div>
      </div>
      ${q.note?`<p class="muted" style="margin-top:8px">Комментарий клиента: ${esc(q.note)}</p>`:""}
      ${details.length?`<dl class="kv" style="margin-top:10px">${details.map(([k,lbl])=>`<dt>${esc(lbl)}</dt><dd>${esc(Array.isArray(p[k])?p[k].join(", "):String(p[k]))}</dd>`).join("")}</dl>`:""}
      <div class="row-f" style="margin-top:10px;gap:8px;flex-wrap:wrap">
        ${q.phone?`<button class="btn sm" data-act="siMsg" data-id="${esc(q.id)}">Написать клиенту</button>`:""}${c?`<button class="btn sm" data-act="openClient" data-id="${esc(c.id)}">Карточка клиента</button>`:""}
        ${ord?`<button class="btn sm" data-act="openSO" data-id="${esc(ord.id)}">Заказ ${esc(ord.num)}</button>`:""}
        ${prod?`<button class="btn sm" data-act="openProduct" data-id="${esc(prod.id)}">Товар: ${esc(prod.name)}</button>`:""}
        ${rep?`<button class="btn sm ok" data-act="openRepair" data-id="${esc(rep.id)}">Ремонт ${esc(rep.num)}</button>`:""}
        ${pz?`<button class="btn sm ok" data-act="pzOpen" data-id="${esc(pz.id)}">Предзаказ ${esc(pz.num)}</button>`:""}
        ${deal?`<span class="pill ok">Договор выкупа ${esc(deal.num)}</span>`:""}
      </div>
      <div class="form" style="margin-top:12px">
        ${App.fld("siEst",q.kind==="trade_in"?"Подтверждённая оценка Trade-In, ₽":"Согласованная сумма, ₽",App.inp("siEst",q.finalEstimate!=null?q.finalEstimate:(q.estimate!=null?q.estimate:""),"money","0"))}
        ${App.fld("siNote","Ответ / комментарий клиенту (отправится на сайт)",App.inp("siNote",q.managerNote||"","text","Ответ клиенту")) }
      </div>
      <div class="acts" style="flex-wrap:wrap">
        ${active?`<button class="btn danger" data-act="siCancel" data-id="${esc(q.id)}">Отменить</button>
          <button class="btn" data-act="siSave" data-id="${esc(q.id)}">В работу / Отправить оценку</button>
          ${q.kind==="trade_in"&&!q.dealId&&App.can("sale")?`<button class="btn pri" data-act="siBuyout" data-id="${esc(q.id)}">Оформить выкуп (Trade-In)</button>`:""}
          ${q.kind==="service"&&!q.repairId&&App.can("repair")?`<button class="btn pri" data-act="siRepair" data-id="${esc(q.id)}">Создать ремонт</button>`:""}
          ${(q.kind==="preorder"||q.kind==="waitlist"||q.kind==="callback")&&!q.preorderId&&App.can("sale")?`<button class="btn pri" data-act="siPreorder" data-id="${esc(q.id)}">Оформить предзаказ</button>`:""}
          ${!q.waitlistId&&App.can("sale")?`<button class="btn" data-act="siWaitlist" data-id="${esc(q.id)}">В лист ожидания</button>`:""}
          <button class="btn" data-act="siDone" data-id="${esc(q.id)}">Завершить</button>`
        :`<button class="btn" data-act="siSave" data-id="${esc(q.id)}">Обновить комментарий</button><button class="btn" data-act="close">Закрыть</button>`}
      </div>`);
  };
  App.openModal("",{wide:true,refresh:draw});draw();
};

ACT.siSave=(id,btn)=>run(btn,async()=>{
  const q=App.byId("siteinquiries",id);if(!q)return;
  const rawEst=App.val("siEst");
  const est=rawEst===""?null:num(rawEst);
  const nextSt=q.status==="new"?"in_progress":q.status;
  await App.api.rpc("site_inquiry_update",{p_id:id,p_status:nextSt,p_final_estimate:est,p_manager_note:App.val("siNote")},["site_inquiries","tasks"]);
  App.toast("Сохранено, уведомление поставлено в очередь сайта");
});

ACT.siDone=(id,btn)=>run(btn,async()=>{
  const rawEst=App.val("siEst");
  await App.api.rpc("site_inquiry_update",{p_id:id,p_status:"done",p_final_estimate:rawEst===""?null:num(rawEst),p_manager_note:App.val("siNote")},["site_inquiries","tasks"]);
  App.closeModal();App.toast("Заявка завершена");
});

ACT.siCancel=(id,btn)=>{
  if(!App.confirm2(btn,"Отменить заявку? Нажмите ещё раз"))return;
  run(btn,async()=>{
    await App.api.rpc("site_inquiry_update",{p_id:id,p_status:"cancelled",p_final_estimate:null,p_manager_note:App.val("siNote")||"Отменена"},["site_inquiries","tasks"]);
    App.closeModal();App.toast("Заявка отменена");
  });
};
/* 1-клик: заявка на сервис → квитанция ремонта Р-10xx */
ACT.siRepair=(id,btn)=>run(btn,async()=>{
  const rawEst=App.val("siEst");
  const est=rawEst===""?null:num(rawEst);
  const pt=(App.point()||{}).id||null;
  const r=await App.api.rpc("site_inquiry_to_repair",{p_id:id,p_point_id:pt,p_problem:null,p_estimate:est},["site_inquiries","repairs","customers","tasks"]);
  await App.reload(["siteinquiries","repairs","customers","tasks"]);
  App.closeModal();
  App.toast("Оформлен ремонт "+(r&&r.repair_num||""));
  if(r&&r.repair_id&&ACT.openRepair)ACT.openRepair(r.repair_id);
});

/* 1-клик: заявка → лист ожидания */
ACT.siWaitlist=(id,btn)=>run(btn,async()=>{
  const pt=(App.point()||{}).id||null;
  await App.api.rpc("site_inquiry_to_waitlist",{p_id:id,p_point_id:pt},["site_inquiries","waitlist","tasks"]);
  await App.reload(["siteinquiries","waitlist","tasks"]);
  App.closeModal();
  App.toast("Добавлено в лист ожидания");
});

/* 1-клик: заявка Trade-In → договор выкупа (buy_deal_create) и приём устройства на склад */
ACT.siBuyout=id=>{
  const q=App.byId("siteinquiries",id);if(!q)return;
  const p=q.payload||{};
  const whs=App.retailWhs().filter(w=>w.kind!=="Резерв"&&w.id!==App.settings().siteReserveWh);
  const defWh=App.cashWh()||(whs[0]&&whs[0].id)||"";
  const amt=q.finalEstimate!=null?q.finalEstimate:(q.estimate||0);
  const retail=amt>0?Math.ceil(amt*1.18/100)*100:0;
  const dev=[p.brand,p.model||p.device||q.title,p.memory,p.color].filter(Boolean).join(" ").trim()||q.title;
  App.openModal(App.head("Оформить выкуп Trade-In · "+esc(q.num))+`
    <p class="muted">Устройство поступит на выбранный склад как экземпляр по IMEI/серийному номеру, а клиенту оформится договор выкупа.</p>
    <div class="form">
      ${App.fld("sibDev","Устройство",App.inp("sibDev",dev),"full")}
      ${App.fld("sibImei","IMEI или серийный номер",App.inp("sibImei",p.imei||"","text","15 цифр IMEI или S/N"))}
      ${App.fld("sibWh","Склад приёмки",App.sel("sibWh",whs.map(w=>[w.id,w.name]),defWh))}
      ${App.fld("sibCond","Состояние",App.inp("sibCond",p.condition||p.body_cond||"Б/у отличное"))}
      ${App.fld("sibBat","Ёмкость АКБ, %",App.inp("sibBat",p.battery!=null?p.battery:"","number","0–100"))}
      ${App.fld("sibKit","Комплект",App.inp("sibKit",Array.isArray(p.kit)?p.kit.join(", "):(p.kit||"")),"full")}
      ${App.fld("sibAmt","Выплата клиенту, ₽",App.inp("sibAmt",amt||"","money"))}
      ${App.fld("sibPrice","Цена продажи в магазине, ₽",App.inp("sibPrice",retail||"","money"))}
      ${App.fld("sibPay","Способ выплаты",App.sel("sibPay",Object.entries(App.PAY),"transfer"))}
      ${App.fld("sibDoc","Паспорт продавца (серия, номер, кем выдан — для договора)",App.inp("sibDoc","","text","Серия и номер паспорта"),"full")}
    </div>
    <div class="acts"><button class="btn" data-act="openSI" data-id="${esc(id)}">Назад</button><button class="btn pri" data-act="siBuyoutOk" data-id="${esc(id)}">Провести выкуп</button></div>`,{wide:true});
};

ACT.siBuyoutOk=(id,btn)=>run(btn,async()=>{
  const q=App.byId("siteinquiries",id);if(!q)return;
  const cid=q.customerId||await App.api.customer(q.phone,q.name||"Клиент Trade-In","Сайт");
  if(!cid)throw new Error("Не удалось определить клиента");
  const amt=num(App.val("sibAmt")),price=num(App.val("sibPrice"))||amt;
  const batRaw=App.val("sibBat");
  const dealId=await App.api.rpc("buy_deal_create",{p:{
    kind:"buyout",
    customer_id:cid,
    point_id:(App.point()||{}).id||null,
    wh_id:App.val("sibWh"),
    device:App.val("sibDev"),
    imei:App.val("sibImei"),
    condition:App.val("sibCond"),
    battery_health:batRaw===""?null:num(batRaw),
    kit:App.val("sibKit"),
    amount:amt,
    price,
    pay_method:App.val("sibPay"),
    person:{doc:App.val("sibDoc"),name:q.name||""},
    note:"По заявке с сайта "+q.num
  }});
  await App.api.rpc("site_inquiry_update",{p_id:id,p_status:"converted",p_final_estimate:amt,p_manager_note:"Оформлен выкуп",p_deal_id:dealId,p_preorder_id:null});
  await App.reload(["siteinquiries","deals","products","units","movements","cashops","tasks","customers"]);
  App.closeModal();
  App.toast("Выкуп по Trade-In оформлен");
});

/* 1-клик: заявка с сайта → предзаказ ПЗ-10xx */
ACT.siPreorder=id=>{
  const q=App.byId("siteinquiries",id);if(!q)return;
  if(q.preorderId)return ACT.pzOpen(q.preorderId);
  let prod=App.byId("products",q.productId),manual=false,device=q.title||"";
  const price=q.finalEstimate??q.estimate??prod?.price;
    App.openModal(App.head("Оформить предзаказ · "+esc(q.num))+`
      <div class="form">
        <div class="fld full" id="siSelection"></div>
        ${App.fld("siPzPrice","Зафиксированная цена, ₽",App.inp("siPzPrice",price||"","money"))}
        ${App.fld("siPzDep","Предоплата сейчас, ₽ (0 — без предоплаты)",App.inp("siPzDep","0","money"))}
        ${App.fld("siPzM","Способ предоплаты",App.sel("siPzM",Object.entries(App.PAY),"card"))}
        <div class="fld field-entry"><label for="siPzDue">Ожидаемая дата</label>${App.inp("siPzDue",dayIso(7),"date")}<div class="qk"><button type="button" class="chip" data-act="siPzDueQ" data-id="3">3 дня</button><button type="button" class="chip" data-act="siPzDueQ" data-id="7">Неделя</button><button type="button" class="chip" data-act="siPzDueQ" data-id="14">2 недели</button></div></div>
        <div class="fld full">${App.shiftNote()}</div>
      </div>
      <div class="acts"><button class="btn" data-act="openSI" data-id="${esc(id)}">Назад</button><button class="btn pri" data-act="siPreorderOk" data-id="${esc(id)}">Создать предзаказ</button></div>`,{wide:true});
  const target=$("#siSelection");
  const amount=$("#siPzPrice");
  let suggested=q.finalEstimate==null&&q.estimate==null;
  amount.addEventListener("input",()=>{suggested=false});
  function draw(){
    target.innerHTML=prod
      ?`<label>Товар каталога</label><div class="row-f"><b class="grow">${esc(prod.name)}</b><button type="button" class="btn sm" id="siChange">Сменить</button></div>`
      :`<div class="seg"><button type="button" id="siCatalog" class="${manual?"":"on"}">Из базы</button><button type="button" id="siManual" class="${manual?"on":""}">Вручную</button></div>
        ${manual?`<label for="siDevice">Название устройства</label><input id="siDevice" maxlength="180" value="${esc(device)}" placeholder="Модель, память и цвет"><small>Проверьте название. Новая карточка появится в каталоге при оформлении.</small>`
        :'<label for="siPzQ">Товар каталога</label><input id="siPzQ" type="search" autocomplete="off" placeholder="Товар или артикул"><div id="siPzBox" class="pick" hidden></div>'}`;
    if(prod){
      target.dataset.product=prod.id;
      $("#siChange").onclick=e=>{e.stopPropagation();if(suggested)amount.value="";prod=null;draw();$("#siPzQ").focus()};
      return;
    }
    delete target.dataset.product;
    $("#siManual").onclick=()=>{device=App.val("siPzQ")||device;manual=true;draw();$("#siDevice").focus()};
    $("#siCatalog").onclick=()=>{if(manual)device=App.val("siDevice");manual=false;draw();$("#siPzQ").focus()};
    if(!manual)App.productPicker("siPzQ","siPzBox",{inStock:false,onPick:p=>{
      prod=p;if(!App.val("siPzPrice")){amount.value=p.price||"";suggested=true}draw()
    }});
  }
  draw();
};
ACT.siPzDueQ=n=>{const e=$("#siPzDue");if(e)e.value=dayIso(+n)};
ACT.soMsg=id=>{
  const o=App.byId("siteorders",id);if(!o)return;
  const st=App.settings(),tel=App.phoneKey(o.phone);
  const txt=`Здравствуйте${o.name?", "+o.name:""}! ${st.shopName||"iCase"}: ваш заказ ${o.num} на сумму ${money(o.total)} ${o.status==="confirmed"?"подтверждён и зарезервирован":"принят в обработку"}. ${o.delivery?"Способ получения: "+o.delivery+". ":""}Ждём вас!`;
  App.openModal(App.head("Сообщение покупателю · "+esc(o.num))+`${App.fld("somT","Текст сообщения",`<textarea id="somT" rows="4">${esc(txt)}</textarea>`,"full")}
    <div class="acts"><button class="btn" data-act="openSO" data-id="${esc(id)}">Назад</button><button class="btn" data-act="soMsgCopy">Скопировать</button>
      ${tel?`<a class="btn" href="https://wa.me/7${tel}?text=${encodeURIComponent(txt)}" target="_blank" rel="noopener">WhatsApp</a><a class="btn" href="https://t.me/+7${tel}" target="_blank" rel="noopener">Telegram</a><a class="btn pri" href="sms:+7${tel}?body=${encodeURIComponent(txt)}">SMS</a>`:""}</div>`);
};
ACT.soMsgCopy=()=>ACT.copyTxt(App.val("somT"));
ACT.siMsg=id=>{
  const q=App.byId("siteinquiries",id);if(!q)return;
  const st=App.settings(),tel=App.phoneKey(q.phone),est=q.finalEstimate!=null?q.finalEstimate:q.estimate;
  const txt=`Здравствуйте${q.name?", "+q.name:""}! ${st.shopName||"iCase"}: по вашей заявке ${q.num} (${q.title||"обращение"})${est!=null?" предварительная оценка "+money(est):""}.${q.managerNote?" "+q.managerNote:""} Ждём вас в магазине!`;
  App.openModal(App.head("Сообщение клиенту · "+esc(q.num))+`${App.fld("simT","Текст сообщения",`<textarea id="simT" rows="4">${esc(txt)}</textarea>`,"full")}
    <div class="acts"><button class="btn" data-act="openSI" data-id="${esc(id)}">Назад</button><button class="btn" data-act="siMsgCopy">Скопировать</button>
      ${tel?`<a class="btn" href="https://wa.me/7${tel}?text=${encodeURIComponent(txt)}" target="_blank" rel="noopener">WhatsApp</a><a class="btn" href="https://t.me/+7${tel}" target="_blank" rel="noopener">Telegram</a><a class="btn pri" href="sms:+7${tel}?body=${encodeURIComponent(txt)}">SMS</a>`:""}</div>`);
};
ACT.siMsgCopy=()=>ACT.copyTxt(App.val("simT"));
ACT.siPreorderOk=(id,btn)=>run(btn,async()=>{
  const q=App.byId("siteinquiries",id);if(!q)return;
  const pid=$("#siSelection").dataset.product,device=App.val("siDevice").replace(/\s+/g," ");
  if(!pid&&!device)throw new Error("Выберите товар или введите название устройства");
  const price=num(App.val("siPzPrice")),deposit=num(App.val("siPzDep"));
  if(!App.isAmount(price)||price<=0||!App.isAmount(deposit)||deposit<0||deposit>price)throw new Error("Проверьте цену и предоплату");
  const p={...(pid?{product_id:pid}:{device_name:device}),price,deposit,method:App.val("siPzM"),
    due_date:App.val("siPzDue")||null,note:("По заявке с сайта "+q.num+(q.note?" · "+q.note:"")).trim(),
    point_id:q.pointId||(App.point()||{}).id||null};
  p.customer_id=q.customerId||await App.api.customer(q.phone,q.name||"Клиент с сайта","Сайт");
  if(!p.customer_id)throw new Error("Укажите клиента");
  const pzId=await App.api.rpc("inquiry_preorder_create",{p_id:id,p});
  await App.reload(["siteinquiries","preorders","cashops","units","products","tasks","customers"]);
  App.closeModal();
  App.toast("Предзаказ создан");
  if(pzId&&ACT.pzOpen)ACT.pzOpen(pzId);
});

/* переход из задачи в заказ или заявку сайта + блок в карточке клиента */
const prevTaskOpen=ACT.taskOpen;
ACT.taskOpen=function(id){
  const t=S.tasks.find(x=>x.id===id);
  if(t&&t.refType==="site_order"&&t.refId&&App.byId("siteorders",t.refId))return ACT.openSO(t.refId);
  if(t&&t.refType==="site_inquiry"&&t.refId&&App.byId("siteinquiries",t.refId))return ACT.openSI(t.refId);
  return prevTaskOpen?prevTaskOpen.apply(this,arguments):undefined;
};
const prevClientExtra=App.clientExtra;
App.clientExtra=function(cid){
  const ords=App.grpOf?App.grpOf(S.siteorders,"customerId",cid):S.siteorders.filter(x=>x.customerId===cid);
  const inqs=App.grpOf?App.grpOf(S.siteinquiries||[],"customerId",cid):(S.siteinquiries||[]).filter(x=>x.customerId===cid);
  const block=(ords.length||inqs.length)?`<section><h3 class="sub-h">Заказы и заявки с сайта</h3><div class="list-mini">
    ${ords.map(o=>`<button data-act="openSO" data-id="${esc(o.id)}"><span>${esc(o.num)} · ${money(o.total)}</span>${soSt(o)}</button>`).join("")}
    ${inqs.map(i=>`<button data-act="openSI" data-id="${esc(i.id)}"><span>${esc(i.num)} · ${esc(i.title)}</span>${siSt(i)}</button>`).join("")}
  </div></section>`:"";
  return block+(prevClientExtra?prevClientExtra(cid):"");
};
/* ======================= настройки → сайт ======================= */
App.siteTab=()=>{
  const s=App.settings(),own=App.can("staff"),ed=App.can("settings"),st=App.ui.siteStatus,custom=s.siteMode!=="woocommerce";
  if(!st&&!App.ui.siteStatusLoading){App.ui.siteStatusLoading=true;App.api.rpc("site_status",{}).then(r=>{App.ui.siteStatus=r||{};App.ui.siteStatusLoading=false;App.render()}).catch(e=>{App.ui.siteStatus={error:e.message};App.ui.siteStatusLoading=false;App.render()})}
  const whs=App.whs(true).filter(w=>!App.isServiceWarehouse(w.id)&&w.id!==s.siteReserveWh);
  const noCatCount=S.products.filter(p=>p.onSite&&!p.categoryId).length;
  const api=FN()+"site-api",hook=FN()+"site-api/woo-order";
  const copy=(label,val,id)=>`<div class="kvcopy"><span>${label}</span><code${id?` id="${id}"`:""}>${esc(val)}</code><button class="btn sm" data-act="copyTxt" data-id="${esc(val)}">Копировать</button></div>`;
  const secret=(label,key,act,actNew)=>`<div class="kvcopy"><span>${label}</span><code>${App.ui[key]?esc(App.ui[key]):"••••••••••••"}</code>${App.ui[key]?`<button class="btn sm" data-act="copyTxt" data-id="${esc(App.ui[key])}">Копировать</button><button class="btn sm ghost" data-act="${actNew}">Новый</button>`:`<button class="btn sm" data-act="${act}">Показать</button>`}</div>`;
  const test=App.ui.siteTest?`<div class="banner ${App.ui.siteTest.ok?"ok":"err"}">${App.ui.siteTest.ok?(App.ui.siteTest.mode==="custom"?(App.ui.siteTest.hook?"Сайт принял проверочное уведомление — подпись и адрес верные."+(App.ui.siteTest.cms?" Мост CMS (icase-bridge) отвечает.":""):esc(App.ui.siteTest.note||"Готово")):"Подключение работает."+(App.ui.siteTest.sample?" Сайт отвечает, пример товара: «"+esc(App.ui.siteTest.sample)+"».":"")+((App.ui.siteTest.global_attributes||[]).length?" Атрибуты сайта: "+esc(App.ui.siteTest.global_attributes.join(", "))+".":"")+esc(App.ui.siteTest.cms_note||"")):"Не удалось: "+esc(App.ui.siteTest.error||"")}</div>`:"";
  const noCatWarning=noCatCount>0?`<div class="banner warn"><strong>Товары без категории</strong><p>На сайте отмечено ${noCatCount} товаров без категории. Они попадут в категорию «Без категории» на сайте. ${ed?'Добавьте категории в «Склад → Категории».':''}</p></div>`:"";
  return `<section class="card" data-settings-form="exchange" data-nodirty><div class="card-h"><h2>Обмен с сайтом</h2>${custom?'<span class="pill info">свой сайт · API</span>':(st&&st.has_keys?'<span class="pill ok">ключи WooCommerce сохранены</span>':'<span class="pill warn">ключи не заданы</span>')}</div>
    ${window.ICASE_CONFIG&&window.ICASE_CONFIG.testDb?`<div class="banner warn">Сейчас база CRM — тестовая (Supabase, Франкфурт). Каталог отдавать можно, а <b>приём заказов с настоящего сайта включайте только после переезда базы на российский сервер</b>: в заказах есть персональные данные покупателей (152-ФЗ).</div>`:""}
    ${noCatWarning}
    <div class="form">
      ${App.fld("ssMode","Какой сайт",App.sel("ssMode",[["custom","Свой сайт (Next.js / API)"],["woocommerce","WordPress + WooCommerce"]],custom?"custom":"woocommerce"),"full")}
      <div class="fld full">${App.chk("ssSync",custom?"Отдавать каталог сайту и сообщать об изменениях":"Выгружать на сайт цены, остатки и новые товары",s.siteSync)}</div>
      <div class="fld full">${App.chk("ssOrders","Принимать заказы с сайта (резерв товара и раздел «Заказы»)",s.siteOrders)}</div>
      <div class="fld full">${App.chk("ssInquiries","Принимать заявки Trade-In, ремонт, предзаказы и обратные звонки",s.siteInquiries!==false)}</div>
      ${custom?"":App.fld("ssNew","Новые товары появляются на сайте",App.sel("ssNew",[["draft","Черновиком (проверю сам)"],["publish","Сразу опубликованными"]],s.siteNewStatus))}
      ${App.singleShop()?'<div class="fld full"><b>Остатки магазина</b><small>На сайт передаётся свободное количество без запчастей и резервов. Заказ резервирует товар сразу.</small></div>':`<div class="fld full"><label>Склады, остатки которых видны на сайте</label><div class="chips">${whs.map(w=>{const swh=Array.isArray(s.siteWarehouses)?s.siteWarehouses:[];return `<label class="chk"><input type="checkbox" class="sswh" value="${esc(w.id)}" ${swh.includes(w.id)?"checked":""} >${esc(w.name)}</label>`}).join("")}</div>
        <small class="muted">На сайте наличие = сумма по отмеченным складам. Заказ с сайта резервирует товар с этих складов на склад «Резерв · сайт».</small></div>`}
    </div>
    <div class="acts">${ed?'<button class="btn pri" data-act="siteSave">Сохранить обмен</button>':""}</div></section>

  ${App.siteFieldsCard()}
  ${custom?`<section class="card"><div class="card-h"><h2>Подключение сайта и CMS (API)</h2></div>
    <ol class="steps">
      <li>В проект сайта добавьте готовые файлы из <code>integrations/nextjs</code> и переменные окружения <code>ICASE_API_URL</code>, <code>ICASE_API_KEY</code>, <code>ICASE_HOOK_SECRET</code> — значения ниже.</li>
      <li>Сайт берёт каталог, б/у экземпляры, категории, модели для калькулятора Trade-In и бонусы клиента по API, а по уведомлению CRM мгновенно сбрасывает кэш и обновляет статусы заказов и заявок.</li>
      <li>Если используется headless WordPress с плагином <code>icase-bridge</code> (полный адрес CMS с https), укажите его адрес — CRM каждые 2 минуты забирает новые заявки из <code>/wp-json/icase/v1/crm/pending</code> и подтверждает их через <code>/crm/ack</code>.</li>
    </ol>
    ${copy("Адрес API (ICASE_API_URL)",api)}
    ${own?secret("Ключ API (ICASE_API_KEY)","siteKey","siteKeyShow","siteKeyNew")+secret("Секрет уведомлений (ICASE_HOOK_SECRET)","siteHookKey","siteHookShow","siteHookNew"):'<p class="muted">Ключи показываются только владельцу.</p>'}
    <div class="form" style="margin-top:10px">
      ${App.fld("ssHook","Адрес вебхука уведомлений сайта",App.inp("ssHook",s.siteHookUrl,"url","https://example.org/api",ed?"":"disabled"),"full")}
      ${App.fld("ssCmsUrl","Адрес моста WordPress / icase-bridge (необязательно)",App.inp("ssCmsUrl",s.siteCmsUrl||"","url","адрес CMS с https",ed?"":"disabled"),"full")}
    </div>
    <div class="acts">${ed?'<button class="btn" data-act="siteTest">Проверить подключение</button><button class="btn pri" data-act="siteHookSave">Сохранить адреса</button>':""}<a class="btn" href="${esc(App.NEXT_KIT||"#")}" download="icase-nextjs.zip" ${App.NEXT_KIT?"":'data-act="siteKitInfo"'}>Файлы для Next.js</a></div>
    ${test}
    <details class="more"><summary>Методы API</summary><div class="apidoc">
      <p><code>GET /catalog</code> — каталог товаров и б/у устройств: <code>q, category, in_stock=1, type=product|used_unit, sort=price|-price|name, page, per_page</code></p>
      <p><code>GET /product?slug=</code> (или <code>sku=</code>, <code>id=</code>, <code>woo_id=</code>) — карточка товара с наличием по складам</p>
      <p><code>GET /categories</code> — дерево категорий с количеством в наличии</p>
      <p><code>GET /tradein-catalog</code> — модели Apple и ориентиры цен для 5-шагового калькулятора Trade-In</p>
      <p><code>GET /customer?phone=…</code> — профиль клиента, скидка, баланс бонусов, заказы, ремонты и заявки</p>
      <p><code>POST /order</code> — создание заказа с резервом товара (и опциональным <code>trade_in</code>); <code>POST /order-payment</code>; <code>POST /order-cancel</code>; <code>GET /order-status?num=С-…&amp;phone=1234</code></p>
      <p><code>POST /tradein</code>, <code>POST /inquiry</code>, <code>POST /preorder</code>, <code>POST /lead</code> — приём заявок Trade-In, ремонта, предзаказов и быстрых заказов; <code>GET /inquiry-status?num=ЗС-…&amp;phone=1234</code></p>
      <p><code>GET /repair-status</code>, <code>GET /repair-quote</code>, <code>POST /repair-decide</code> — статус и онлайн-согласование сметы ремонта</p>
      <p>Все запросы — с сервера сайта с заголовком <code>X-Api-Key</code>. Обратные уведомления CRM приходят POST-запросом с заголовками <code>X-Icase-Event</code> и <code>X-Icase-Signature</code> (HMAC-SHA256 тела, base64) и массивами <code>products</code>, <code>removed</code>, <code>orders</code>, <code>inquiries</code>.</p></div></details>
  </section>`
  :`<section class="card"><div class="card-h"><h2>Подключение WooCommerce</h2></div>
    <ol class="steps">
      <li>В админке сайта: <b>WooCommerce → Настройки → Дополнительно → REST API → Добавить ключ</b>, права «Чтение/Запись». Скопируйте Consumer key и Consumer secret сюда — они хранятся в защищённом хранилище базы и больше нигде не показываются.</li>
      <li>Для заказов: <b>WooCommerce → Настройки → Дополнительно → Веб-хуки → Добавить</b>: тема «Заказ создан», адрес доставки — ниже, секрет — ключ API из этого раздела. Второй веб-хук такой же, тема «Заказ обновлён».</li>
      <li>У товаров в CRM отметьте «На сайте». Товары сопоставляются по артикулу (SKU), б/у экземпляры получают артикул «U-IMEI».</li>
    </ol>
    ${own?`<div class="form">
      ${App.fld("ssUrl","Адрес сайта (WooCommerce)",App.inp("ssUrl",s.siteUrl,"url","адрес сайта с https"),"full")}
      ${App.fld("ssKey","Consumer key",App.inp("ssKey","","password",st&&st.has_keys?"сохранён — введите, чтобы заменить":"ck_…",'autocomplete="off"'))}
      ${App.fld("ssSecret","Consumer secret",App.inp("ssSecret","","password",st&&st.has_keys?"сохранён — введите, чтобы заменить":"cs_…",'autocomplete="off"'))}
      ${App.fld("ssCmsUrl","\u0410\u0434\u0440\u0435\u0441 \u043c\u043e\u0441\u0442\u0430 \u0437\u0430\u044f\u0432\u043e\u043a icase-bridge (Trade-In, \u043a\u043e\u0440\u0437\u0438\u043d\u0430, \u0441\u0435\u0440\u0432\u0438\u0441)",App.inp("ssCmsUrl",s.siteCmsUrl||s.siteUrl||"","url","\u0430\u0434\u0440\u0435\u0441 CMS \u0441 https"),"full")}
      </div><div class="acts"><button class="btn" data-act="siteTest">Проверить подключение</button><button class="btn pri" data-act="siteKeys">Сохранить подключение</button></div>
    ${test}${copy("Адрес веб-хука заказов",hook)}${secret("Ключ API (секрет веб-хука)","siteKey","siteKeyShow","siteKeyNew")}`
    :'<p class="muted">Ключи подключения задаёт владелец.</p>'}
  </section>`}

  <section class="card"><div class="card-h"><h2>Состояние обмена</h2><div class="row-f">${ed?`${custom?"":'<button class="btn sm" data-act="siteLink">Связать с товарами сайта</button>'}<button class="btn sm" data-act="siteResync">${custom?"Уведомить сайт обо всём":"Выгрузить всё заново"}</button><button class="btn sm pri" data-act="siteNow">${custom?"Синхронизировать сейчас":"Выгрузить сейчас"}</button>`:""}</div></div>
    ${st&&st.error?`<div class="banner err">${esc(st.error)}</div>`:""}
    <div class="tiles">
      <div class="tile"><span>${custom?"Последний обмен":"Последняя выгрузка"}</span><b class="mid">${s.siteLastSync?App.dtt(s.siteLastSync):"ещё не было"}</b>${s.siteLastError?`<small class="bad">${esc(s.siteLastError)}</small>`:'<small>без ошибок</small>'}</div>
      <div class="tile"><span>Товаров «на сайте»</span><b>${st?num(st.on_site):"…"}</b><small>${custom?"отдаются по API":"связано с сайтом: "+(st?num(st.linked):"…")}</small></div>
      <div class="tile"><span>Новых заказов / заявок</span><b>${st?num(st.orders_new)+" / "+num(st.inquiries_new):"…"}</b><small>заявок в работе: ${st?num(st.inquiries_open):"…"}</small></div>
      <div class="tile"><span>В очереди отправки</span><b>${st?num(st.pending):"…"}</b><small>с ошибкой: ${st?num(st.errors):"…"}</small></div>
    </div>
    ${st&&(st.last_errors||[]).length?`<details class="more"><summary>Последние ошибки</summary><div class="list-mini">${st.last_errors.map(e=>`<div class="hist"><b>${esc(e.action)}</b> ${App.dtt(e.created_at)}<br><small>${esc(e.last_error)}</small></div>`).join("")}</div></details>`:""}
    <p class="muted">${custom?"Изменения цен, остатков, статусов заказов и оценок Trade-In уходят на сайт в течение 2 минут (или мгновенно по кнопке «Синхронизировать сейчас»).":"Изменения цен и остатков уходят на сайт автоматически в течение 2 минут."}</p>
  </section>`;
};

ACT.siteSave=(_,btn)=>run(btn,async()=>{
  const wh=App.singleShop()?[App.cashWh()].filter(Boolean):[...document.querySelectorAll(".sswh:checked")].map(x=>x.value);
  if((App.checked("ssSync")||App.checked("ssOrders"))&&!wh.length)return App.toast("Отметьте хотя бы один склад для сайта");
  await App.saveSettingsGroup("exchange",{
    site_mode:App.val("ssMode"),
    site_sync:App.checked("ssSync"),
    site_orders:App.checked("ssOrders"),
    site_inquiries:App.checked("ssInquiries"),
    site_new_status:App.val("ssNew")||App.settings().siteNewStatus||"draft",
    site_warehouses:wh
  });
  App.ui.siteStatus=null;App.toast("Сохранено");
});
ACT.siteKeys=(_,btn)=>run(btn,async()=>{
  const url=App.val("ssUrl").trim(),cms=(App.val("ssCmsUrl")||"").trim();if(url&&!String(url).startsWith("https:"+"//"))return App.toast("Адрес сайта должен начинаться с протокола https");
  if(cms&&!String(cms).startsWith("https:"+"//"))return App.toast("\u0410\u0434\u0440\u0435\u0441 \u043c\u043e\u0441\u0442\u0430 CMS \u0434\u043e\u043b\u0436\u0435\u043d \u043d\u0430\u0447\u0438\u043d\u0430\u0442\u044c\u0441\u044f \u0441 \u043f\u0440\u043e\u0442\u043e\u043a\u043e\u043b\u0430 https");
  await App.api.rpc("site_set_credentials",{p_url:url,p_key:App.val("ssKey"),p_secret:App.val("ssSecret")},["settings"]);
  await App.api.update("settings",1,{site_cms_url:cms||url||null});
  App.ui.siteStatus=null;App.toast("Подключение сохранено");
});
/* что передавать на сайт */
const SF_DEF={create:{categories:true,attributes:true,description:true,photos:true},
  update:{price:true,stock:true,status:true,name:false,categories:false,attributes:false,description:false,photos:false},
  attrs:{brand:true,model:true,memory:true,color:true,condition:true,warranty:true,battery:true,kit:true,used:true,extra:true},global_attrs:true};
const sfNow=()=>{const f=App.settings().siteFields||{};return{...f,create:{...SF_DEF.create,...(f.create||{})},update:{...SF_DEF.update,...(f.update||{})},attrs:{...SF_DEF.attrs,...(f.attrs||{})},global_attrs:f.global_attrs!==false}};
const SF_LBL={
  create:[["categories","Категория (создаётся на сайте, если её нет)"],["attributes","Характеристики"],["description","Описание (у б/у — состояние, АКБ, комплект, диагностика)"],["photos","Фото из карточки товара"]],
  update:[["price","Цена"],["stock","Остаток"],["status","Прятать проданное, снятое с сайта и архив"],["name","Название"],["categories","Категория"],["attributes","Характеристики"],["description","Описание"],["photos","Фото"]],
  attrs:[["brand","Бренд"],["model","Модель"],["memory","Память"],["color","Цвет"],["condition","Состояние"],["warranty","Гарантия"],["battery","Ёмкость АКБ (б/у)"],["kit","Комплект (б/у)"],["used","Параметры б/у: циклы, корпус, экран, ремонт, Face ID, True Tone, регион, диагностика"],["extra","Доп. параметры из карточки: SIM, ОЗУ, размер и др."]]};
App.siteFieldsCard=()=>{const f=sfNow(),ed=App.can("settings"),custom=App.settings().siteMode!=="woocommerce";
  const box=(g,k,l)=>`<label class="chk sfchk"><input type="checkbox" data-sitef="${g}.${k}" ${f[g][k]?"checked":""} ${ed?"":"disabled"}> ${esc(l)}</label>`;
  return `<section class="card" data-settings-form="fields" data-nodirty><div class="card-h"><h2>Что передавать на сайт</h2></div>
    <div class="sfgrid ${custom?"two":""}">
      <div><h3 class="sub-h">${custom?"Поля товара":"Новая карточка на сайте"}</h3><label class="chk sfchk"><input type="checkbox" checked disabled> Название, артикул, цена, наличие${custom?", адрес (slug) и склады":""} — всегда</label>${SF_LBL.create.map(([k,l])=>box("create",k,l)).join("")}</div>
      ${custom?"":`<div><h3 class="sub-h">Обновление существующей</h3>${SF_LBL.update.map(([k,l])=>box("update",k,l)).join("")}
        <small class="muted">Название, категорию, описание и фото лучше не включать, если вы правите их на сайте вручную — CRM их перезапишет.</small></div>`}
      <div><h3 class="sub-h">Характеристики</h3>${SF_LBL.attrs.map(([k,l])=>box("attrs",k,l)).join("")}
        <label class="chk sfchk"><input type="checkbox" data-sitef="global_attrs" ${f.global_attrs?"checked":""} ${ed?"":"disabled"}> Использовать атрибуты сайта с тем же названием (для фильтров каталога)</label></div>
    </div>
    ${ed?'<div class="acts"><button class="btn pri" data-act="siteFieldsSave">Сохранить состав полей</button></div>':""}
    <p class="muted">После сохранения товары, уже связанные с сайтом, выгрузятся заново по новым правилам. Как конкретный товар уйдёт на сайт — кнопка «Как уйдёт на сайт» в карточке товара.</p></section>`};
ACT.siteFieldsSave=(_,btn)=>run(btn,async()=>{const f=sfNow();
  document.querySelectorAll("[data-sitef]").forEach(x=>{const [g,k]=x.dataset.sitef.split(".");if(k)f[g][k]=x.checked;else f[g]=x.checked});
  await App.saveSettingsGroup("fields",{site_fields:f});App.toast("Сохранено")});
ACT.siteTest=(_,btn)=>run(btn,async()=>{App.ui.siteTest=await App.api.invoke("site-sync",{test:true});App.render()});
ACT.sitePreview=(id,btn)=>run(btn,async()=>{
  const r=await App.api.invoke("site-sync",{preview:id});const p=App.byId("products",id)||{};
  const show=v=>Array.isArray(v)?(v.length&&v[0]&&v[0].options?v.map(a=>`${esc(a.name||("атрибут сайта #"+a.id))}: <b>${esc(a.options.join(", "))}</b>`).join("<br>"):v.map(x=>esc(x.name||x.src||JSON.stringify(x))).join("<br>")):typeof v==="string"&&v.startsWith("<")?`<div class="pvdesc">${v}</div>`:esc(String(v));
  const HV={manage_stock:{true:"да",false:"нет"},stock_status:{instock:"в наличии",outofstock:"нет в наличии"},status:{draft:"черновик (не виден покупателям)",publish:"опубликован",private:"скрыт"}};
  const L={name:"Название",sku:"Артикул",regular_price:"Цена",manage_stock:"Учёт остатка",stock_quantity:"Остаток",stock_status:"Наличие",status:"Статус",categories:"Категория",attributes:"Характеристики",description:"Описание",images:"Фото"};
  const tbl=o=>{const ks=Object.keys(o).filter(k=>k!=="type");return ks.length?`<dl class="kv pv">${ks.map(k=>`<dt>${L[k]||k}</dt><dd>${HV[k]&&HV[k][String(o[k])]?HV[k][String(o[k])]:o[k]===""||(Array.isArray(o[k])&&!o[k].length)?'<span class="muted">—</span>':show(o[k])}</dd>`).join("")}</dl>`:'<p class="muted">Ничего не меняется</p>'};
  if(r.mode==="custom"){
    const SL={id:"ID в CRM",product_id:"ID товара",unit_id:"ID экземпляра",woo_id:"ID WooCommerce",sku:"Артикул",barcode:"Штрихкод",slug:"Адрес (slug)",type:"Тип",name:"Название",price:"Цена",old_price:"Старая цена",in_stock:"В наличии",qty:"Количество",visible:"Показывать",warehouses:"По складам",category:"Категория",specs:"Характеристики",brand:"Бренд",model:"Модель",memory:"Память",color:"Цвет",condition:"Состояние",kit:"Комплект",diagnostics:"Диагностика",warranty_months:"Гарантия, мес.",battery:"АКБ, %",description:"Описание",photos:"Фото"};
    const val=(k,v)=>v===null||v===undefined||v===""||(Array.isArray(v)&&!v.length)?'<span class="muted">—</span>':k==="specs"?v.map(x=>`${esc(x.name)}: <b>${esc(x.value)}</b>`).join("<br>"):k==="warehouses"?v.map(x=>`${esc(x.name)}: <b>${num(x.qty)} шт</b>`).join("<br>"):k==="type"?(v==="used_unit"?"б/у экземпляр":"товар"):typeof v==="boolean"?(v?"да":"нет"):Array.isArray(v)?v.map(x=>esc(x)).join(k==="category"?" / ":"<br>"):esc(String(v));
    return App.openModal(App.head("Как товар видит сайт: "+esc(p.name||""))+`<p class="muted">Так товар отдаётся сайту по API (<code>GET /product</code>). Закупочные цены не передаются.</p>`+((r.items||[]).map(it=>`<section class="pvbox"><h3 class="sub-h">${it.kind==="unit"?"Экземпляр":"Товар"} ${esc(it.sku)} ${it.visible?'<span class="pill ok">на сайте</span>':'<span class="pill mute">скрыт</span>'}</h3>
      <dl class="kv pv">${Object.entries(it.api).map(([k,v])=>`<dt>${SL[k]||k}</dt><dd>${val(k,v)}</dd>`).join("")}</dl>
      <details class="more"><summary>JSON</summary><pre class="pvjson">${esc(JSON.stringify(it.api,null,2))}</pre></details></section>`).join("")||'<p class="muted">Товар не отмечен «На сайте» или нет на складах сайта.</p>'),{wide:true});
  }
  App.openModal(App.head("Как уйдёт на сайт: "+esc(p.name||""))+((r.items||[]).map(it=>`<section class="pvbox"><h3 class="sub-h">${it.kind==="unit"?"Экземпляр "+esc(it.sku):"Товар "+esc(it.sku)} ${it.visible?'<span class="pill ok">на сайте</span>':'<span class="pill mute">скрыт</span>'}${it.woo_id?' <span class="pill info">связан, #'+it.woo_id+"</span>":""}</h3>
    ${it.woo_id?`<p class="muted">Карточка уже есть на сайте — при изменениях уйдёт:</p>${tbl(it.update)}`:`<p class="muted">Карточки на сайте ещё нет — будет создана:</p>${tbl(it.create)}`}</section>`).join("")||'<p class="muted">Товар не отмечен «На сайте» или нет на складах сайта.</p>'),{wide:true});
});
ACT.siteHookSave=(_,btn)=>run(btn,async()=>{
  const u=App.val("ssHook").trim(),cms=(App.val("ssCmsUrl")||"").trim();
  if(u&&!String(u).startsWith("https:"+"//"))return App.toast("Адрес вебхука должен начинаться с протокола https");
  if(cms&&!String(cms).startsWith("https:"+"//"))return App.toast("Адрес CMS должен начинаться с протокола https");
  await App.api.update("settings",1,{site_hook_url:u||null,site_cms_url:cms||null});
  App.ui.siteStatus=null;App.toast("Адреса сохранены");
});
ACT.siteHookShow=(_,btn)=>run(btn,async()=>{App.ui.siteHookKey=await App.api.rpc("site_hook_secret",{p_regenerate:false});App.render()});
ACT.siteHookNew=(_,btn)=>{if(!App.confirm2(btn,"Нажмите ещё раз: старый секрет перестанет работать, его нужно заменить на сайте"))return;
  run(btn,async()=>{App.ui.siteHookKey=await App.api.rpc("site_hook_secret",{p_regenerate:true});App.render();App.toast("Создан новый секрет")})};
ACT.siteKitInfo=()=>App.toast("Файлы для Next.js лежат в репозитории CRM: integrations/nextjs");
ACT.siteKeyShow=(_,btn)=>run(btn,async()=>{App.ui.siteKey=await App.api.rpc("site_api_key",{p_regenerate:false});App.render()});
ACT.siteKeyNew=(_,btn)=>{if(!App.confirm2(btn,"Нажмите ещё раз: старый ключ перестанет работать, его нужно будет заменить на сайте"))return;
  run(btn,async()=>{App.ui.siteKey=await App.api.rpc("site_api_key",{p_regenerate:true});App.render();App.toast("Создан новый ключ")})};
ACT.siteLink=(_,btn)=>run(btn,async()=>{const r=await App.api.invoke("site-sync",{link:true});await App.reload(["products"]);App.ui.siteStatus=null;
  App.textModal("Связь с товарами сайта",`Проверено товаров CRM: ${r.checked}\nСвязано по ссылке МоегоСклада: ${r.by_ms}\nСвязано по артикулу: ${r.by_sku}\nНе найдено на сайте: ${r.not_found}\n\nНа сайте ничего не изменилось. Цены и наличие связанных товаров обновятся при следующей выгрузке.`)});
ACT.siteResync=(_,btn)=>run(btn,async()=>{const n=await App.api.rpc("site_resync",{});App.ui.siteStatus=null;App.toast("В очередь поставлено товаров: "+n);App.render()});
ACT.siteNow=(_,btn)=>run(btn,async()=>{const r=await App.api.invoke("site-sync");App.ui.siteStatus=null;await App.reload(["settings","siteorders","siteinquiries"]);
  const cmsMsg=r&&r.cms&&r.cms.pulled?` · из CMS получено ${num(r.cms.pulled)}`:"";
  App.toast(r&&r.skipped?"Выгрузка выключена или не заданы ключи":r&&r.error?r.error:"Синхронизация выполнена: заданий "+num(r&&r.jobs)+cmsMsg+(num(r&&r.failed)?", ошибок "+num(r&&r.failed):""));App.render()});

ACT.copyTxt=t=>{try{navigator.clipboard.writeText(t);App.toast("Скопировано")}catch(e){App.toast("Не удалось скопировать")}};
})();
