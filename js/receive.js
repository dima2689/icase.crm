/* iCase CRM v3 · Приёмка товара (v58): пошаговое рабочее место, умный сканер, прайсы поставщиков, сравнение с iPhoriya, пакетный ввод IMEI, заказы в пути и история */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
TITLES.receive="Приёмка";

const LS=(k,v)=>{try{if(v===undefined)return JSON.parse(localStorage.getItem(k)||"null");localStorage.setItem(k,JSON.stringify(v))}catch(e){return null}};

/* склады для приёмки: продавец — только склады своей точки */
function rcvWhOpts(){
  const all=App.whOpts().filter(([id])=>(App.ws!=="pos"&&App.can("stock"))||!App.isServiceWarehouse(id));
  if(App.can("stock"))return all;
  const pt=(App.point()||{}).id;
  const mine=new Set(S.warehouses.filter(w=>w.pointId===pt).map(w=>w.id));
  return all.filter(o=>mine.has(o[0]));
}

const DEF0=()=>({cond:"Новый",region:"",sim:"",plug:"",act:"",grade:"",batt:"",kit:[]});
const blank=()=>({wh:"",supplierId:"",invoice:"",invTotal:"",note:"",extra:"",payMode:"debt",pays:[],poId:"",draftId:"",draftNum:"",def:DEF0(),lines:[]});

let R=(()=>{
  const o=Object.assign(blank(),LS("icase_recv")||{});
  o.def=Object.assign(DEF0(),o.def);
  if(!Array.isArray(o.pays))o.pays=[];
  if(!["debt","full","split"].includes(o.payMode)){
    o.payMode=o.pays.some(p=>num(p.amt)>0)?"split":"debt";
  }
  return o;
})();

Object.assign(App.ui,{rcvTab:"work",rcvLineFilter:"all",rcvSupPickOpen:false});
let last=null; // последняя проведённая приёмка
let marketLoaded=false;

const save=()=>LS("icase_recv",R);
const P=id=>App.byId("products",id);
const isSer=l=>{const p=P(l.productId);return !!(p&&p.trackSerial)};
const lineQty=l=>isSer(l)?(l.units||[]).length:Math.max(0,num(l.qty));
const codeOf=u=>u.imei||u.serial_no||"";
const allCodes=()=>R.lines.flatMap(l=>(l.units||[]).map(codeOf)).filter(Boolean);

App.rcvState=()=>R;

/* заполнить приёмку распознанной фото-накладной или документом */
App.rcvApplyInvoice=function(o){
  const base=o.replace?Object.assign(blank(),{wh:R.wh,def:R.def}):R;
  if(o.supplierId)base.supplierId=o.supplierId;
  if(o.invoice)base.invoice=o.invoice;
  if(o.invTotal!==undefined&&o.invTotal!=="")base.invTotal=String(o.invTotal);
  for(const inc of (o.lines||[])){
    const p=P(inc.productId);if(!p)continue;
    const ex=base.lines.find(x=>x.productId===p.id);
    if(ex){
      if(!p.trackSerial)ex.qty=num(ex.qty)+num(inc.qty||1);
      else ex.invQty=num(ex.invQty)+num(inc.invQty||inc.qty||1);
      if(num(inc.cost)>0){ex.cost=String(inc.cost);ex.costSrc=""}
      if(inc.price){ex.price=String(inc.price);ex.priceSrc=""}
    }else{
      const row={
        productId:p.id,
        qty:p.trackSerial?0:Math.max(1,num(inc.qty)||1),
        cost:num(inc.cost)>0?String(inc.cost):"",
        price:inc.price?String(inc.price):"",
        units:[],
        invQty:p.trackSerial?Math.max(1,num(inc.invQty||inc.qty)||1):0
      };
      if(!row.cost)autoCost(row);
      if(!row.price)autoPrice(row);
      base.lines.push(row);
    }
  }
  R=base;
  if(R.payMode==="full")syncFullPay();
  App.ui.rcvTab="work";
  App.ui.rcvLineFilter="all";
  save();
  if(App.ui.view==="receive")App.render();
};

/* заполнить приёмку остатком заказа поставщику */
App.rcvLoad=function(o){
  R=Object.assign(blank(),{
    wh:o.wh||R.wh,
    supplierId:o.supplierId||"",
    invoice:o.invoice||"",
    note:o.note||"",
    poId:o.poId||"",
    lines:(o.lines||[]).map(l=>{
      const row={productId:l.productId,qty:num(l.qty)||1,cost:l.cost!=null?String(l.cost):"",price:"",units:[],poQty:num(l.qty)||0};
      if(!row.cost)autoCost(row);
      autoPrice(row);
      return row;
    })
  });
  App.ui.rcvTab="work";
  App.ui.rcvLineFilter="all";
  save();
  if(App.ui.view==="receive")App.render();
};

ACT.rcvTab=k=>{App.ui.rcvTab=k||"work";App.render()};
ACT.rcvLineFilter=k=>{App.ui.rcvLineFilter=k||"all";App.render()};
ACT.rcvPoOff=()=>{R.poId="";save();App.render()};

/* закупка по прайсу выбранного поставщика (прямая привязка ИЛИ умное совпадение модели/памяти из App.offersFor) */
function supOfferFor(p,supId){
  if(!p)return null;
  if(supId){
    const direct=S.sprices.find(y=>y.productId===p.id&&y.supplierId===supId&&num(y.price)>0);
    if(direct)return direct;
  }
  const all=App.offersFor?App.offersFor(p).filter(x=>num(x.price)>0):[];
  if(supId)return all.find(x=>x.supplierId===supId)||null;
  return all[0]||null;
}
const supCost=p=>{const o=R.supplierId?supOfferFor(p,R.supplierId):null;return o?num(o.price):null};
const bestAnySupOffer=p=>supOfferFor(p,"");

function autoCost(l){
  const p=P(l.productId);if(!p)return;
  const sc=supCost(p);
  if(sc!=null){l.cost=String(sc);l.costSrc="sup";return}
  if(num(p.lastCost||p.cost)){l.cost=String(num(p.lastCost||p.cost));l.costSrc="last";return}
  const best=bestAnySupOffer(p);
  if(best){l.cost=String(num(best.price));l.costSrc="any_sup"}
}

/* параметры техники: регион, SIM, вилка Dyson, активация, оценка б/у, комплект */
const RG=["США","Япония","Европа","ОАЭ","Гонконг","РСТ/ЕАС"],SIMS=["eSIM only","SIM + eSIM","Dual nano-SIM"],PLUGS=["EU","UK","US"],ACTS=["Не активирован","Активирован"],GRADES=["A","B","C"],KITS=["Коробка","Кабель","Блок","Чек"];
const isDyson=p=>/dyson/i.test([p.brand,p.name,App.catPath(p.categoryId)].join(" "));
const isNewC=c=>!c||c==="Новый";
function defAttrs(p,cond){
  const d=R.def,a={};
  if(isDyson(p)){if(d.plug)a.plug=d.plug}
  else{if(d.region)a.region=d.region;if(App.isPhone(p)&&d.sim)a.sim=d.sim}
  if(isNewC(cond)){if(d.act&&App.isPhone(p))a.act=d.act}
  else{if(d.grade)a.grade=d.grade;if((d.kit||[]).length)a.kitList=d.kit.slice()}
  return a;
}

/* наценка по умолчанию из настроек и округление */
const rset=()=>{const r=App.settings().receive||{};return {m:num(r.markup),st:num(r.round)||10}};
const roundPrice=v=>{const st=rset().st||10;return v>0?Math.ceil(v/st)*st:0};
const sugg=c=>{const {m}=rset();return m>0&&c>0?roundPrice(c*(1+m/100)):0};

function autoPrice(l){
  const p=P(l.productId);if(!p||!App.can("price"))return;
  if(l.priceSrc!=="mk"&&(l.price!==""&&l.price!=null))return;
  if(num(p.price)&&l.priceSrc!=="mk")return;
  const s=sugg(num(l.cost));
  if(s){l.price=String(s);l.priceSrc="mk"}
  else if(l.priceSrc==="mk"){l.price="";l.priceSrc=""}
}

/* деньги: товары, доставка (делится пропорционально закупке), розничная оценка и оплата */
const goodsSum=()=>R.lines.reduce((x,l)=>x+lineQty(l)*num(l.cost),0);
const extraK=()=>{const g=goodsSum(),e=num(R.extra);return g>0&&e>0?e/g:0};
const landed=l=>Math.round(num(l.cost)*(1+extraK())*100)/100;
const grand=()=>R.lines.reduce((x,l)=>x+lineQty(l)*landed(l),0);
const retailSum=()=>R.lines.reduce((x,l)=>{
  const p=P(l.productId);if(!p)return x;
  const basePr=num(l.price)||num(p.price);
  if(p.trackSerial&&(l.units||[]).length){
    return x+l.units.reduce((s,u)=>s+(num(u.price)||basePr),0);
  }
  return x+lineQty(l)*basePr;
},0);

function syncFullPay(){
  if(R.payMode!=="full")return;
  const accs=S.finaccounts.filter(a=>a.active);
  const curAcc=(R.pays[0]&&R.pays[0].acc)||(accs.find(a=>a.kind!=="drawer")||accs[0]||{}).id||"";
  const g=Math.round(grand()*100)/100;
  R.pays=curAcc||g>0?[{acc:curAcc,amt:g>0?String(g):""}]:[];
}
const validPayment=p=>App.isAmount(Number(String(p.amt).replace(",",".")));
const paymentError=()=>{
  if(!canPay()||R.payMode==="debt")return "";
  if(R.payMode==="full")syncFullPay();
  if(R.pays.some(p=>!validPayment(p)))return "Укажите неотрицательные суммы оплаты до копейки";
  if(R.pays.some(p=>num(p.amt)>0&&!p.acc))return "Выберите счёт оплаты поставщику";
  if(App.kopeks(paidSum())>App.kopeks(grand()))return "Сумма оплаты превышает сумму прихода";
  return "";
};
const paidSum=()=>{
  if(R.payMode==="debt")return 0;
  if(R.payMode==="full")syncFullPay();
  return R.pays.reduce((a,p)=>a+(validPayment(p)?App.kopeks(p.amt):0),0)/100;
};
const canPay=()=>App.can("finance")&&!!R.supplierId;
const payList=()=>{
  if(!canPay()||R.payMode==="debt")return [];
  if(R.payMode==="full")syncFullPay();
  return R.pays.filter(p=>p.acc&&num(p.amt)>0).map(p=>({account_id:p.acc,amount:num(p.amt)}));
};

/* предзаказы и лист ожидания для подсказок на строках приёмки */
function demandInfo(pid){
  const pre=(S.preorders||[]).filter(o=>o.productId===pid&&["open","ordered"].includes(o.status));
  const wait=(S.waitlist||[]).filter(w=>w.productId===pid&&w.status==="open");
  return {pre,wait};
}

/* рыночный ориентир (iPhoriya / минимум рынка) */
function marketRef(p){
  if(!p||!App.matchMarketForProduct||!App.can("marketPrices"))return null;
  try{
    const m=App.matchMarketForProduct(p);
    if(!m||!m.matched)return null;
    const iph=m.iphoriya&&num(m.iphoriya.price)>0?m.iphoriya:null;
    const best=m.bestMarket&&num(m.bestMarket.price)>0?m.bestMarket:null;
    return iph?{label:"iPhoriya",price:num(iph.price),inStock:iph.inStock}:best?{label:best.shop||"Рынок",price:num(best.price),inStock:best.inStock}:null;
  }catch(e){return null}
}

/* разделить вставленный список кодов: строки, пробелы, запятые */
const splitCodes=v=>String(v||"").split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean);
const scanIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3M7 8v8M10 8v8M13 8v8M16 8v8"/></svg>';
const scanButton=(id,label)=>`<button type="button" class="btn scanbtn" data-act="camScan" data-id="${id}" aria-label="${label}" title="${label}">${scanIcon}</button>`;

/* подсчёт ожидающих заказов поставщикам и черновиков */
const openPOs=()=>(S.porders||[]).filter(o=>["sent","partial"].includes(o.status));
const cloudDrafts=()=>(App.ui.rcvDrafts||[]).filter(d=>d.id!==R.draftId);
const historyDocs=()=>(S.docs||[]).filter(d=>d.type==="in"&&d.status==="posted").sort((a,b)=>String(b.postedAt||b.createdAt).localeCompare(a.postedAt||a.createdAt));

/* диагностика готовности приёмки */
function readiness(){
  const issues=[];
  const warns=[];
  if(!R.wh)issues.push("Не выбран склад приёмки");
  if(!R.lines.length)issues.push("Добавьте хотя бы один товар");
  const needSerial=R.lines.filter(l=>isSer(l)&&!(l.units||[]).length);
  if(needSerial.length)issues.push(`Не отсканирован IMEI / S/N у ${needSerial.length} поз.`);
  const badQty=R.lines.filter(l=>!isSer(l)&&(!Number.isSafeInteger(num(l.qty))||num(l.qty)<1));
  if(badQty.length)issues.push(`Неверное количество у ${badQty.length} поз.`);
  const error=paymentError();if(error)issues.push(error);
  if(App.can("cost")){
    const noCost=R.lines.filter(l=>!(num(l.cost)>0)).length;
    if(noCost)warns.push(`Без цены закупки: ${noCost} поз.`);
    if(R.invTotal!==""&&R.invTotal!=null){
      const d=App.moneyDiff(goodsSum(),R.invTotal);
      if(d!==0)warns.push(`Расхождение с суммой накладной: ${d>0?"+":"−"}${money(Math.abs(d))}`);
    }
  }
  const noPrice=R.lines.filter(l=>{const p=P(l.productId);return p&&!p.trackSerial&&!(num(l.price)||num(p.price))}).length;
  if(noPrice)warns.push(`Без розничной цены: ${noPrice} поз.`);
  return {ok:!issues.length,issues,warns};
}

VIEWS.receive={
  ownSearch:true,
  actions:()=>`<button class="btn" data-act="rcvScanDoc">Распознать накладную</button><button class="btn" data-act="rcvDevice">+ Устройство Apple</button><button class="btn pri" data-act="rcvNewItem">+ Новый товар</button>`,
  render(){
    if(!R.wh||!App.byId("warehouses",R.wh)||!rcvWhOpts().some(o=>o[0]===R.wh)){
      R.wh=(rcvWhOpts().find(o=>o[0]===App.cashWh())||rcvWhOpts()[0]||[""])[0];
    }
    R.lines=R.lines.filter(l=>P(l.productId));
    if(R.payMode==="full")syncFullPay();

    const tab=App.ui.rcvTab||"work";
    const tq=R.lines.reduce((a,l)=>a+lineQty(l),0);
    const waitCnt=openPOs().length+cloudDrafts().length;
    const histCnt=historyDocs().length;

    const topNav=`<div class="rcv-top-shell">
      <div class="tabs rcv-tabs">
        <button type="button" class="tab ${tab==="work"?"on":""}" data-act="rcvTab" data-id="work">Текущая приёмка${R.lines.length?` <b class="num">${R.lines.length} поз. · ${tq} шт</b>`:""}${R.draftId?' <span class="pill info">черновик</span>':""}</button>
        <button type="button" class="tab ${tab==="queue"?"on":""}" data-act="rcvTab" data-id="queue">Ожидают приёмки${waitCnt?` <b class="num">${waitCnt}</b>`:""}</button>
        <button type="button" class="tab ${tab==="history"?"on":""}" data-act="rcvTab" data-id="history">История приёмок${histCnt?` <b class="num">${Math.min(histCnt,99)}</b>`:""}</button>
      </div>
      ${last?`<div class="rcv-done-strip">
        <div class="rcv-done-txt"><span class="pill ok">Проведено ✓</span> <b>Приёмка ${esc(last.num)}</b> · ${last.qty} шт на «${esc(App.whName(last.wh))}»${App.can("cost")&&last.total?` · ${money(last.total)}`:""}</div>
        <div class="rcv-done-acts">
          <button type="button" class="btn sm pri" data-act="rcvTags">Печать ценников</button>
          <button type="button" class="btn sm" data-act="openDoc" data-id="${esc(last.id)}">Документ</button>
        </div>
      </div>`:""}
    </div>`;

    if(tab==="queue")return `<div class="rcv-page" data-nodirty>${topNav}${renderQueueTab()}</div>`;
    if(tab==="history")return `<div class="rcv-page" data-nodirty>${topNav}${renderHistoryTab()}</div>`;
    return `<div class="rcv-page" data-nodirty>${topNav}${renderWorkTab(tq)}</div>`;
  },
  after(){
    bind();
    loadDrafts();
    if(!marketLoaded&&App.ensureMarketCatalog&&App.can("marketPrices")){
      marketLoaded=true;
      App.ensureMarketCatalog().then(()=>{if(App.ui.view==="receive"&&R.lines.length)App.render()}).catch(()=>{});
    }
  }
};

/* ---------- ВКЛАДКА 1: ТЕКУЩАЯ ПРИЁМКА ---------- */
function renderWorkTab(tq){
  const cost=App.can("cost"),price=App.can("price");
  const tc=goodsSum(),tot=grand(),ret=retailSum(),margin=ret-tot;
  const po=R.poId?App.byId("porders",R.poId):null;
  if(R.poId&&!po&&S.porders.length)R.poId="";
  const supPricesCnt=R.supplierId?S.sprices.filter(x=>x.supplierId===R.supplierId).length:0;
  const hasExtra=Boolean(App.ui.rcvInvOpen||R.invTotal||R.extra||R.note);
  const rd=readiness();

  const flt=App.ui.rcvLineFilter||"all";
  const needImeiCnt=R.lines.filter(l=>isSer(l)&&!(l.units||[]).length).length;
  const noPriceCnt=R.lines.filter(l=>{const p=P(l.productId);return p&&(!(num(l.price)||num(p.price))||(cost&&!(num(l.cost)>0)))}).length;
  const preCnt=R.lines.filter(l=>{const d=demandInfo(l.productId);return d.pre.length||d.wait.length}).length;

  const indexedLines=R.lines.map((l,i)=>({l,i})).filter(({l})=>{
    if(flt==="imei")return isSer(l)&&!(l.units||[]).length;
    if(flt==="noprice"){const p=P(l.productId);return p&&(!(num(l.price)||num(p.price))||(cost&&!(num(l.cost)>0)))}
    if(flt==="demand"){const d=demandInfo(l.productId);return d.pre.length>0||d.wait.length>0}
    return true;
  });

  const poExpected=po?R.lines.reduce((s,l)=>s+num(l.poQty),0):0;

  return `<div class="recv">
    <div class="rcv-main-col">
      ${po?`<div class="rcv-po-banner">
        <div>
          <span class="pill info">По заказу ${esc(po.num)}</span>
          <b>${esc((App.byId("suppliers",po.supplierId)||{}).name||"Поставщик")}</b>
          <span class="muted num"> · принимаем ${tq}${poExpected?` из ${poExpected}`:""} шт.</span>
        </div>
        <button type="button" class="btn sm ghost" data-act="rcvPoOff">Отвязать заказ</button>
      </div>`:""}

      ${!po&&(openPOs().length||cloudDrafts().length)&&!R.lines.length?`<div class="rcv-queue-hint">
        <span>Ждут приёмки: ${openPOs().length?`<b>${openPOs().length}</b> ${App.plural(openPOs().length,"заказ","заказа","заказов")} от поставщиков`:""}${openPOs().length&&cloudDrafts().length?" и ":""}${cloudDrafts().length?`<b>${cloudDrafts().length}</b> ${App.plural(cloudDrafts().length,"черновик","черновика","черновиков")}`:""}.</span>
        <button type="button" class="btn sm" data-act="rcvTab" data-id="queue">Выбрать из списка →</button>
      </div>`:""}

      <section class="card rcv-step-card">
        <div class="rcv-step-head">
          <div class="rcv-step-title"><span class="rcv-step-num">1</span><div><h2>Куда и от кого принимаем</h2><small class="muted">Склад зачисления, поставщик, накладная и параметры партии</small></div></div>
          ${R.draftId?`<span class="pill info">Черновик ${esc(R.draftNum||"")}</span>`:""}
        </div>
        <div class="rcv-head-grid">
          ${App.fld("rcvWh","Склад приёмки",App.sel("rcvWh",rcvWhOpts(),R.wh,'data-rh="wh"'))}
          <div class="fld">
            <label for="rcvSup">Поставщик ${supPricesCnt?`<small class="okc num">· прайс ${supPricesCnt} поз.</small>`:""}</label>
            <div class="row-f nowrap">
              ${App.sel("rcvSup",[["","Без поставщика"],...S.suppliers.map(s=>[s.id,s.name])],R.supplierId,'data-rh="supplierId"')}
              ${App.can("stock")?'<button type="button" class="btn sm" data-act="rcvSupNew" aria-label="Новый поставщик" title="Добавить поставщика">+</button>':""}
            </div>
            ${!R.supplierId?'<small class="muted">Для розницы и ввода остатков можно не выбирать поставщика</small>':""}
          </div>
          ${App.fld("rcvInv","№ накладной / счёта",App.inp("rcvInv",R.invoice,"text","ТН-418",'data-rh="invoice"'))}
        </div>

        <div class="rcv-fold-row">
          <details class="rdef rcv-fold" id="receiptDetails" ${hasExtra?"open":""}>
            <summary>Доставка, сверка суммы и комментарий <span class="muted">${esc([num(R.invTotal)&&"сверка "+money(R.invTotal),num(R.extra)&&"доставка "+money(R.extra),R.note].filter(Boolean).join(" · ")||"необязательно")}</span></summary>
            <div class="form" style="margin-top:10px">
              ${cost?App.fld("rcvInvT","Сумма накладной, ₽",App.inp("rcvInvT",R.invTotal,"number","0",'data-rh="invTotal" min="0"')):""}
              ${cost?App.fld("rcvExtra","Доставка (в закупку), ₽",App.inp("rcvExtra",R.extra,"number","0",'data-rh="extra" min="0"')):""}
              ${App.fld("rcvNote","Комментарий к документу",App.inp("rcvNote",R.note,"text","Примечание",'data-rh="note"'),"full")}
            </div>
          </details>
          ${defHtml()}
        </div>
        ${!App.can("stock")?'<p class="muted rcv-seller-note">Режим точки: закупочные цены подставятся автоматически и уйдут на проверку управляющему.</p>':""}
      </section>

      <section class="card rcv-step-card">
        <div class="rcv-step-head">
          <div class="rcv-step-title"><span class="rcv-step-num">2</span><div><h2>Товары и сканирование IMEI / ШК</h2><small class="muted">Сканируйте штрихкод, 15-значный IMEI, код коробки Apple или ищите по названию</small></div></div>
          <div class="rcv-quick-btns">
            <button type="button" class="btn sm pri" data-act="rcvScanDoc">Фото / документ</button>
            <button type="button" class="btn sm" data-act="rcvDevice">+ Apple по каталогу</button>
            <button type="button" class="btn sm" data-act="rcvNewItem">+ Новый товар</button>
            <button type="button" class="btn sm" data-act="rcvBulkModal">Вставить списком</button>
            ${supPricesCnt?`<button type="button" class="btn sm ${App.ui.rcvSupPickOpen?"pri":""}" data-act="rcvSupCatalog">Из прайса (${supPricesCnt})</button>`:""}
          </div>
        </div>

        <div class="scanbar rcv-scanbar">
          ${scanButton("rcvQ","Сканировать камерой")}
          <input id="rcvQ" class="combo-inp" type="search" autocomplete="off" placeholder="Товар, код" aria-label="Сканер или поиск товара">
          <div class="pick" id="rcvPick" hidden></div>
        </div>

        ${App.ui.rcvSupPickOpen&&R.supplierId?renderSupPriceQuickDrawer():""}

        ${R.lines.length?`<div class="rcv-lines-toolbar">
          <div class="chips">
            <button type="button" class="chip ${flt==="all"?"on":""}" data-act="rcvLineFilter" data-id="all">Все <b class="num">${R.lines.length}</b></button>
            ${needImeiCnt?`<button type="button" class="chip ${flt==="imei"?"on":""}" data-act="rcvLineFilter" data-id="imei">Нужен IMEI <b class="num">${needImeiCnt}</b></button>`:""}
            ${noPriceCnt?`<button type="button" class="chip ${flt==="noprice"?"on":""}" data-act="rcvLineFilter" data-id="noprice">Без цены <b class="num">${noPriceCnt}</b></button>`:""}
            ${preCnt?`<button type="button" class="chip ${flt==="demand"?"on":""}" data-act="rcvLineFilter" data-id="demand">Ждут клиенты <b class="num">${preCnt}</b></button>`:""}
          </div>
          ${cost&&price?`<div class="rcv-mass-price">
            <span class="muted">Цены для всех:</span>
            <button type="button" class="btn sm ghost" data-act="rcvMassPrice" data-id="market">= iPhoriya (где есть)</button>
            <button type="button" class="btn sm ghost" data-act="rcvMassPrice" data-id="15">+15% к закупке</button>
          </div>`:""}
        </div>`:""}

        <div class="rlines">
          ${R.lines.length
            ?(indexedLines.length
              ?indexedLines.map(({l,i})=>lineHtml(l,i,{cost,price})).join("")
              :`<div class="empty">По выбранному фильтру строк нет. <button type="button" class="btn sm" data-act="rcvLineFilter" data-id="all">Показать все (${R.lines.length})</button></div>`)
            :renderEmptyIntake(supPricesCnt)}
        </div>

        ${R.lines.length?`<div class="rcv-float-bar">
          <div class="pos-fc-info"><span>Приёмка: ${R.lines.length} поз. · ${tq} шт.</span><b class="num">${cost?money(tot):tq+" шт."}</b></div>
          <button type="button" class="btn pri" data-act="rcvPost">Провести</button>
        </div>`:""}
      </section>
    </div>

    <aside class="card rsum rcv-aside">
      <div class="rcv-aside-head">
        <span class="rcv-step-num">3</span>
        <h2>Проверка и проведение</h2>
      </div>

      <div class="rcv-ready-box ${rd.ok?(rd.warns.length?"warn":"ok"):"wait"}">
        <b>${rd.ok?(rd.warns.length?"Можно проводить (проверьте цены)":"Готово к проведению ✓"):"Осталось заполнить:"}</b>
        ${rd.issues.length?`<ul>${rd.issues.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}
        ${rd.warns.length?`<ul class="warns">${rd.warns.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}
      </div>

      <div class="sumlines rcv-sumlines">
        <span>Позиций / единиц</span><span class="num"><b>${R.lines.length}</b> поз. · <b id="rcvTq">${tq}</b> шт</span>
        ${cost?`
          <span>Товары по закупке</span><span class="num" id="rcvTc">${money(tc)}</span>
          ${num(R.extra)>0?`<span>Доставка и расходы</span><span class="num" id="rcvTe">${money(num(R.extra))}</span>`:`<span hidden id="rcvTe">${money(0)}</span>`}
          <span class="rcv-sum-tot"><b>Итого приход</b></span><span class="rcv-sum-tot num"><b id="rcvTt">${money(tot)}</b></span>
          ${ret>0?`<span>В розничных ценах</span><span class="num">${money(ret)}</span>
          <span>Ожидаемая маржа</span><span class="num ${margin>=0?"okc":"badc"}"><b>${margin>=0?"+":""}${money(margin)}</b></span>`:""}
        `:""}
      </div>

      ${cost?`<div id="rcvDiff">${diffHtml(tc)}</div>`:""}
      ${cost?payHtml():""}

      <button type="button" class="btn pri big" data-act="rcvPost" ${R.lines.length?"":"disabled"}>Провести приёмку</button>
      <div class="rsum-btns">
        <button type="button" class="btn" data-act="rcvDraft" ${R.lines.length?"":"disabled"}>В черновик</button>
        <button type="button" class="btn ghost" data-act="rcvClear" ${R.lines.length?"":"disabled"}>Очистить</button>
      </div>
      <small class="muted">Список автоматически сохраняется в браузере. «В черновик» — чтобы продолжить приёмку с телефона или другого ПК.</small>
    </aside>
  </div>`;
}

function renderEmptyIntake(supPricesCnt){
  return `<div class="rcv-empty-hero">
    <b>Начните добавлять товары в накладную</b>
    <p class="muted">Кликните в строку поиска выше, отсканируйте штрихкод или 15-значный IMEI сканером/камерой либо выберите быстрый способ:</p>
    <div class="rcv-empty-cards">
      <button type="button" class="rcv-ecard featured" data-act="rcvScanDoc">
        <b>Распознать фото / накладную</b>
        <small>Фото, скриншот, PDF, Excel, Word — автоматически заполнит товары, количество, цены и сумму</small>
      </button>
      <button type="button" class="rcv-ecard" data-act="rcvDevice">
        <b>+ Техника Apple</b>
        <small>iPhone, iPad, Mac, Watch, AirPods — автоопределение модели по IMEI или коду коробки</small>
      </button>
      <button type="button" class="rcv-ecard" data-act="rcvNewItem">
        <b>+ Новый аксессуар / товар</b>
        <small>Чехлы, стёкла, кабели, зарядки, Dyson, Samsung — с генерацией штрихкода EAN-13</small>
      </button>
      <button type="button" class="rcv-ecard" data-act="rcvBulkModal">
        <b>Вставить список кодов</b>
        <small>Пакетная загрузка IMEI или штрихкодов из сообщения поставщика / Excel</small>
      </button>
      ${supPricesCnt?`<button type="button" class="rcv-ecard" data-act="rcvSupCatalog">
        <b>Из прайса поставщика</b>
        <small>Выбрать позиции из загруженного прайса (${supPricesCnt} поз.) с готовой закупкой</small>
      </button>`:""}
    </div>
  </div>`;
}

function renderSupPriceQuickDrawer(){
  const q=String(App.ui.rcvSupQ||"").trim().toLowerCase();
  const items=S.sprices.filter(x=>x.supplierId===R.supplierId&&(!q||String(x._s||x.name).toLowerCase().includes(q))).slice(0,40);
  const sup=(App.byId("suppliers",R.supplierId)||{}).name||"Поставщик";
  return `<div class="rcv-sup-drawer">
    <div class="rcv-sup-drawer-h">
      <b>Прайс «${esc(sup)}»</b>
      <input type="search" id="rcvSupQ" value="${esc(App.ui.rcvSupQ||"")}" placeholder="Поиск в прайсе" aria-label="Фильтр по прайсу поставщика">
      <button type="button" class="btn sm ghost" data-act="rcvSupCatalog">Скрыть</button>
    </div>
    <div class="rcv-sup-list">
      ${items.length?items.map(o=>{
        const linked=o.productId?P(o.productId):S.products.find(p=>!p.archived&&(p.name.toLowerCase()===o.name.toLowerCase()||(o.sku&&p.sku&&p.sku.toLowerCase()===o.sku.toLowerCase())));
        return `<div class="rcv-sup-row">
          <div class="rcv-sup-main">
            <b>${esc(o.name)}</b>
            <small class="muted">${[o.sku&&"арт. "+o.sku,o.stock,linked?"в каталоге CRM ✓":"новый для каталога"].filter(Boolean).map(esc).join(" · ")}</small>
          </div>
          <b class="num">${money(o.price)}</b>
          <button type="button" class="btn sm ${linked?"pri":""}" data-act="rcvFromSupOffer" data-id="${esc(o.id)}">${linked?"+ В приёмку":"Создать"}</button>
        </div>`;
      }).join(""):'<div class="empty">В прайсе ничего не найдено</div>'}
    </div>
  </div>`;
}

/* ---------- ВКЛАДКА 2: ОЖИДАЮТ ПРИЁМКИ (ЗАКАЗЫ В ПУТИ И ЧЕРНОВИКИ) ---------- */
function renderQueueTab(){
  const pos=openPOs();
  const drs=cloudDrafts();
  const cost=App.can("cost");
  return `<div class="fgrid rcv-queue-grid">
    <section class="card">
      <div class="card-h"><h2>Заказы поставщикам в пути</h2><a class="btn sm" href="#suppliers">Все заказы →</a></div>
      ${pos.length?`<div class="rcv-qlist">${pos.map(o=>{
        const sup=(App.byId("suppliers",o.supplierId)||{}).name||"Без поставщика";
        const left=o.lines.reduce((s,l)=>s+Math.max(0,num(l.qty)-num(l.received)),0);
        const totQty=o.lines.reduce((s,l)=>s+num(l.qty),0);
        const sumLeft=o.lines.reduce((s,l)=>s+Math.max(0,num(l.qty)-num(l.received))*num(l.cost),0);
        return `<div class="rcv-qrow">
          <div class="rcv-qinfo">
            <div class="rcv-qtitle"><b>${esc(o.num)} · ${esc(sup)}</b> <span class="pill ${o.status==="partial"?"warn":"info"}">${o.status==="partial"?"частично принят":"отправлен"}</span></div>
            <small class="muted">Осталось принять: <b class="num">${left}</b> из ${totQty} шт · на склад «${esc(App.whName(o.whId))}»${o.expectedDate?" · ждём "+App.dt(o.expectedDate):""}</small>
          </div>
          <div class="rcv-qacts">
            ${cost&&sumLeft?`<b class="num rcv-qsum">${money(sumLeft)}</b>`:""}
            <button type="button" class="btn sm pri" data-act="poReceive" data-id="${esc(o.id)}">Принять поставку</button>
          </div>
        </div>`;
      }).join("")}</div>`:`<div class="empty">Нет активных заказов в пути. Заказы поставщикам создаются в разделе «Поставщики → Заказы» или из «Аналитики → Склад».</div>`}
    </section>

    <section class="card">
      <div class="card-h"><h2>Сохранённые черновики приёмки</h2></div>
      ${drs.length?`<div class="rcv-qlist">${drs.map(d=>{
        const q=d.lines.reduce((a,l)=>a+((l.newUnits||[]).length||num(l.qty)),0);
        const sup=d.supplierId?(App.byId("suppliers",d.supplierId)||{}).name||"":"Без поставщика";
        const sum=d.lines.reduce((a,l)=>a+(((l.newUnits||[]).length||num(l.qty))*num(l.cost)),0);
        return `<div class="rcv-qrow">
          <div class="rcv-qinfo">
            <div class="rcv-qtitle"><b>${esc(d.num)} · ${esc(sup)}</b></div>
            <small class="muted">${App.dtt(d.createdAt)} · ${d.lines.length} поз. (${q} шт) · «${esc(App.whName(d.whTo))}» · ${esc(App.nameOf(d.by))}</small>
          </div>
          <div class="rcv-qacts">
            ${cost&&sum?`<b class="num rcv-qsum">${money(sum)}</b>`:""}
            <button type="button" class="btn sm pri" data-act="rcvDraftOpen" data-id="${esc(d.id)}">Продолжить</button>
            <button type="button" class="btn sm ghost danger" data-act="rcvDraftDel" data-id="${esc(d.id)}" aria-label="Удалить черновик">${App.ico("x","sm")}</button>
          </div>
        </div>`;
      }).join("")}</div>`:`<div class="empty">Сохранённых черновиков нет. Нажмите «В черновик» в текущей приёмке, чтобы сохранить её в облаке и продолжить позже или с другого устройства.</div>`}
    </section>
  </div>`;
}

/* ---------- ВКЛАДКА 3: ИСТОРИЯ ПРИЁМОК ---------- */
function renderHistoryTab(){
  const docs=historyDocs().slice(0,50);
  const cost=App.can("cost");
  return `<section class="card">
    <div class="card-h"><h2>Последние проведённые приёмки</h2><a class="btn sm" href="#docs">Все складские документы →</a></div>
    ${docs.length?`<div class="tbl-wrap"><table>
      <thead><tr><th>Документ</th><th>Дата</th><th>Поставщик / накладная</th><th>Склад</th><th class="n">Позиций / шт</th>${cost?'<th class="n">Сумма прихода</th>':""}<th></th></tr></thead>
      <tbody>${docs.map(d=>{
        const sup=d.supplierId?(App.byId("suppliers",d.supplierId)||{}).name||"—":"—";
        const qty=(d.lines||[]).reduce((s,l)=>s+num(l.qty),0);
        const sum=(d.lines||[]).reduce((s,l)=>s+num(l.qty)*num(l.cost),0);
        return `<tr>
          <td><b>${esc(d.num)}</b><div class="muted"><small>${esc(App.nameOf(d.by))}</small></div></td>
          <td class="num">${App.dtt(d.postedAt||d.createdAt)}</td>
          <td><b>${esc(sup)}</b>${d.invoice?`<div class="muted"><small>накл. ${esc(d.invoice)}</small></div>`:""}</td>
          <td>${esc(App.whName(d.whTo))}</td>
          <td class="n num">${(d.lines||[]).length} поз. · <b>${qty}</b> шт</td>
          ${cost?`<td class="n num"><b>${money(sum)}</b></td>`:""}
          <td class="acts">
            <button type="button" class="btn sm" data-act="rcvDocTags" data-id="${esc(d.id)}">Ценники</button>
            <button type="button" class="btn sm ghost" data-act="rcvRepeatDoc" data-id="${esc(d.id)}" title="Скопировать товары в новую приёмку">Повторить</button>
            <button type="button" class="btn sm" data-act="openDoc" data-id="${esc(d.id)}">Открыть</button>
          </td>
        </tr>`;
      }).join("")}</tbody>
    </table></div>`:`<div class="empty">Проведённых приёмок пока нет.</div>`}
  </section>`;
}

ACT.rcvDocTags=id=>{
  const d=App.byId("docs",id);if(!d)return;
  const pids=(d.lines||[]).map(l=>l.productId).filter(Boolean);
  const units=S.units.filter(u=>u.lastRef===d.num||u.originRef===d.num);
  if(App.tagsAddUnits)App.tagsAddUnits(pids,units);
  App.ui.printTab="tags";
  location.hash="print";
};
ACT.rcvRepeatDoc=id=>{
  const d=App.byId("docs",id);if(!d)return;
  R=Object.assign(blank(),{
    wh:d.whTo||R.wh,
    supplierId:d.supplierId||"",
    lines:(d.lines||[]).filter(l=>P(l.productId)).map(l=>{
      const p=P(l.productId);
      const row={productId:p.id,qty:p.trackSerial?0:Math.max(1,num(l.qty)),cost:num(l.cost)?String(num(l.cost)):"",price:num(p.price)?String(num(p.price)):"",units:[]};
      if(!row.cost)autoCost(row);
      return row;
    })
  });
  App.ui.rcvTab="work";
  save();App.render();
  App.toast("Позиции из "+d.num+" скопированы в новую приёмку");
};

/* ---------- ПАРАМЕТРЫ ПАРТИИ И ОПЛАТА ---------- */
function defHtml(){
  const d=R.def,o=(k,opts,lbl)=>`<label class="mini">${lbl}<select data-rd="${k}"><option value="">—</option>${opts.map(x=>`<option${d[k]===x?" selected":""}>${x}</option>`).join("")}</select></label>`;
  const used=!isNewC(d.cond),open=App.ui.rcvDefOpen===true;
  const sum=[d.cond,d.region,d.sim,d.plug&&"вилка "+d.plug,used?d.grade&&"грейд "+d.grade:d.act,used&&d.batt?"АКБ "+d.batt+"%":"",used&&d.kit.length?d.kit.join(", "):""].filter(Boolean).join(" · ");
  return `<details class="rdef rcv-fold" id="rcvDef" ${open?"open":""}><summary>Шаблон для всей партии устройств <span class="muted">${esc(sum)}</span></summary><div class="rdef-b">
    <label class="mini">Состояние<select data-rd="cond">${App.CONDS.map(c=>`<option${d.cond===c?" selected":""}>${c}</option>`).join("")}</select></label>
    ${o("region",RG,"Регион")}${o("sim",SIMS,"SIM")}${o("plug",PLUGS,"Вилка (Dyson)")}
    ${used?`${o("grade",GRADES,"Оценка вида")}<label class="mini">АКБ, %<input type="number" min="0" max="100" value="${esc(d.batt||"")}" data-rd="batt" style="width:80px"></label>
      <div class="mini">Комплект<div class="chips">${KITS.map(k=>`<button type="button" class="chip ${d.kit.includes(k)?"on":""}" data-act="rcvDefKit" data-id="${k}">${k}</button>`).join("")}</div></div>`:o("act",ACTS,"Активация")}
    ${R.lines.some(l=>(l.units||[]).length)?'<button type="button" class="btn sm" data-act="rcvDefApply">Применить к уже отсканированным</button>':""}
    <small class="muted">Автоматически проставляется каждому новому сканируемому устройству.</small></div></details>`;
}

function payHtml(){
  if(!App.can("finance"))return "";
  if(!R.supplierId)return '<p class="muted rcv-pay-hint">Выберите поставщика в шаге 1, чтобы сразу отразить оплату со счёта или записать поставку в долг.</p>';
  const tot=grand(),pd=paidSum(),left=Math.round((tot-pd)*100)/100;
  const accs=S.finaccounts.filter(a=>a.active);
  const mode=R.payMode||"debt";
  return `<div class="rpays rcv-pay-box">
    <h3 class="sub-h">Расчёт с поставщиком</h3>
    <div class="seg wide3 rcv-pay-seg">
      <button type="button" class="${mode==="debt"?"on":""}" data-act="rcvPayMode" data-id="debt">В долг</button>
      <button type="button" class="${mode==="full"?"on":""}" data-act="rcvPayMode" data-id="full">Оплачено</button>
      <button type="button" class="${mode==="split"?"on":""}" data-act="rcvPayMode" data-id="split">Частично</button>
    </div>
    ${mode==="debt"?`<div class="rcv-pay-summary">Поставка запишется в долг поставщику на <b class="num" id="rcvDebt">${money(Math.max(0,tot))}</b><span hidden id="rcvPd">${money(0)}</span>. Погасить можно в «Финансы → Долги».</div>`:""}
    ${mode==="full"?(accs.length?`<div class="fld"><label for="rcvFullAcc">Счёт списания (${money(tot)})</label>
      <select id="rcvFullAcc" data-rp="0|acc" aria-label="Счёт оплаты">${accs.map(a=>`<option value="${esc(a.id)}"${(R.pays[0]&&R.pays[0].acc)===a.id?" selected":""}>${esc(a.name)}${App.finBalance?" · "+money(App.finBalance(a)):""}</option>`).join("")}</select>
      <span hidden id="rcvPd">${money(pd)}</span><span hidden id="rcvDebt">${money(0)}</span></div>`
      :'<p class="muted">Нет активных счетов — создайте их в «Финансы → Счета и статьи».</p>'):""}
    ${mode==="split"?`
      ${R.pays.map((p,k)=>`<div class="row-f nowrap payrow"><select data-rp="${k}|acc" aria-label="Счёт"><option value="">Счёт…</option>${accs.map(a=>`<option value="${esc(a.id)}"${p.acc===a.id?" selected":""}>${esc(a.name)}</option>`).join("")}</select><input type="number" min="0" step="0.01" value="${esc(p.amt)}" data-rp="${k}|amt" placeholder="0" aria-label="Сумма"><button type="button" class="btn sm ghost" data-act="rcvPayDel" data-id="${k}" aria-label="Убрать">${App.ico("x","sm")}</button></div>`).join("")}
      <div class="row-f"><button type="button" class="btn sm" data-act="rcvPayAdd">+ Счёт</button>${left>0?`<button type="button" class="btn sm" data-act="rcvPayRest">Остаток</button>`:""}</div>
      <div class="sumlines"><span>Оплачено сейчас</span><span class="num" id="rcvPd">${money(pd)}</span><span>Останется в долг</span><b id="rcvDebt" class="num ${left<0?"badc":""}">${left<0?"переплата "+money(-left):money(Math.max(0,left))}</b></div>
    `:""}
  </div>`;
}

ACT.rcvPayMode=m=>{
  R.payMode=["debt","full","split"].includes(m)?m:"debt";
  if(R.payMode==="debt")R.pays=[];
  else if(R.payMode==="full")syncFullPay();
  else if(R.payMode==="split"&&!R.pays.length){
    const a=S.finaccounts.find(x=>x.active&&x.kind!=="drawer")||S.finaccounts.find(x=>x.active);
    R.pays=[{acc:a?a.id:"",amt:""}];
  }
  save();App.render();
};

let drLoad=0;
function loadDrafts(force){
  if(!force&&Date.now()-drLoad<60e3)return;
  drLoad=Date.now();
  App.api.rcvDrafts().then(ds=>{App.ui.rcvDrafts=ds;if(App.ui.view==="receive")App.render()}).catch(()=>{});
}

function diffHtml(tc){
  if(R.invTotal===""||R.invTotal==null)return "";
  const invT=num(R.invTotal);
  const d=App.moneyDiff(tc,invT);
  if(d===0)return '<p class="hint ok">Сумма сходится с накладной ✓</p>';
  const planned=R.lines.reduce((x,l)=>x+Math.max(lineQty(l),isSer(l)?num(l.invQty||l.poQty):0)*num(l.cost),0);
  const unscanned=R.lines.reduce((x,l)=>x+(isSer(l)?Math.max(0,num(l.invQty||l.poQty)-lineQty(l)):0),0);
  if(unscanned>0&&App.moneyDiff(planned,invT)===0){
    return `<p class="hint ok">Позиции сходятся с накладной (${money(invT)}) ✓ — отсканируйте коды ещё для ${unscanned} устр.</p>`;
  }
  return `<p class="hint bad">Расхождение с накладной: ${d>0?"+":"−"}${money(Math.abs(d))} — проверьте количество и закупку</p>`;
}

const markup=(c,pr)=>c>0&&pr>0?Math.round((pr-c)/c*100):null;

/* ---------- КАРТОЧКА СТРОКИ ПРИЁМКИ ---------- */
function lineHtml(l,i,{cost,price}){
  const p=P(l.productId),ser=p.trackSerial,q=lineQty(l);
  const cVal=num(l.cost),ldVal=landed(l);
  const pr=num(l.price)||num(p.price),mk=markup(ldVal||cVal,pr);
  const marginRub=(ldVal||cVal)>0&&pr>0?App.moneyDiff(pr,(ldVal||cVal)):null;
  const lineCostSum=q*ldVal,lineRetSum=q*pr;
  const qStock=R.wh?App.qtyIn(p,R.wh):App.qtyTotal(p);
  const dem=demandInfo(p.id);
  const mkt=marketRef(p);
  const bestSup=cost?bestAnySupOffer(p):null;
  const cheaperSup=bestSup&&cVal>0&&num(bestSup.price)<cVal-50?bestSup:null;
  const isDev=App.isDevice?App.isDevice(p):ser;
  const mkPcts=isDev?[7,12,18]:[50,100,150];

  return `<div class="rline rcv-line ${ser&&!q?"need-scan":""}">
    <div class="rcv-line-top">
      <div class="rcv-line-title">
        <div class="rcv-line-badges">
          <span class="rcv-idx num">#${i+1}</span>
          <b>${esc(p.name)}</b>
          ${l.poQty?`<span class="pill ${q>=l.poQty?"ok":"info"} num">по заказу: ${q} из ${l.poQty} шт</span>`:l.invQty?`<span class="pill ${q>=l.invQty?"ok":"warn"} num">по накладной: ${q} из ${l.invQty} шт</span>`:""}
          ${dem.pre.length?`<span class="pill warn">предзаказ: ${dem.pre.length} шт (в резерв)</span>`:""}
          ${dem.wait.length?`<span class="pill info">лист ожидания: ${dem.wait.length}</span>`:""}
        </div>
        <span class="sub">${esc([App.catName(p),p.condition,p.barcode?"ШК "+p.barcode:"",App.skuShow(p.sku)?"арт. "+App.skuShow(p.sku):"",`на складе сейчас: ${qStock} шт`].filter(Boolean).join(" · "))}</span>
      </div>
      <button type="button" class="btn sm ghost danger rremove" data-act="rcvDel" data-id="${i}" aria-label="Убрать товар" title="Убрать из приёмки">${App.ico("x","sm")}</button>
    </div>

    <div class="rcv-econ-grid">
      <div class="rcv-econ-cell qty">
        <span class="rcv-lbl">Количество</span>
        ${ser
          ?`<div class="rcv-ser-qty ${q?"ok":"wait"}"><span class="pill ${q?"ok":"warn"}">${App.codeLbl(p)}</span> <b class="num">${q} шт</b></div>`
          :`<div class="rq"><button type="button" class="btn sm" data-act="rcvQty" data-id="${i}|-1" aria-label="Меньше">−</button><input type="number" min="1" value="${q}" data-rl="${i}|qty" aria-label="Количество"><button type="button" class="btn sm" data-act="rcvQty" data-id="${i}|1" aria-label="Больше">+</button></div>`}
      </div>

      ${cost?`<label class="rcv-econ-cell">
        <span class="rcv-lbl">Закупка за шт., ₽</span>
        <input type="number" min="0" value="${cVal||""}" data-rl="${i}|cost" placeholder="0">
        <small class="rcv-sub-meta">
          ${l.costSrc==="sup"?'<span class="okc">из прайса поставщика</span>':l.costSrc==="any_sup"?'<span class="muted">лучший прайс опта</span>':l.costSrc==="last"?'<span class="muted">прошлая закупка</span>':""}
          ${extraK()&&cVal?` <span class="muted num" data-ld="${i}">· с доставкой ${money(ldVal)}</span>`:""}
          ${cheaperSup?` <button type="button" class="rcv-link-chip" data-act="rcvSetCost" data-id="${i}|${num(cheaperSup.price)}" title="Подставить цену из прайса">опт ${esc((App.byId("suppliers",cheaperSup.supplierId)||{}).name||"")}: ${money(cheaperSup.price)}</button>`:""}
        </small>
      </label>`:""}

      ${price?`<div class="rcv-econ-cell">
        <label class="rcv-lbl" for="rl_pr_${i}">Цена продажи, ₽ ${serviceReceipt()?"(общая с магазином) ":""}${num(p.price)?`<small class="muted num">(сейчас ${money(p.price)})</small>`:""}</label>
        <input id="rl_pr_${i}" type="number" min="0" value="${num(l.price)||""}" data-rl="${i}|price" placeholder="${num(p.price)||0}">
        <div class="rcv-price-tools">
          ${cost&&mk!=null?`<small class="num ${mk<0?"badc":"okc"}" data-mk="${i}">${mk<0?"ниже закупки!":`+${money(marginRub)} (${mk}%)`}</small>`:!pr?'<small class="badc" data-mk="'+i+'">цена не задана</small>':`<small class="muted" data-mk="${i}"></small>`}
          <span class="rcv-mk-chips">
            ${cost&&cVal>0?mkPcts.map(pct=>`<button type="button" class="chip" data-act="rcvMarkup" data-id="${i}|${pct}">+${pct}%</button>`).join(""):""}
            ${mkt?`<button type="button" class="chip mkt" data-act="rcvSetPrice" data-id="${i}|${mkt.price}" title="Сравнять с ценой конкурента">${esc(mkt.label)}: ${money(mkt.price)}</button>`:""}
          </span>
        </div>
      </div>`:""}

      ${cost||price?`<div class="rcv-econ-cell sum num">
        <span class="rcv-lbl">Сумма строки</span>
        ${cost?`<b data-lsum="${i}">${money(lineCostSum)}</b>`:""}
        ${price&&pr?`<small class="muted" data-lrsum="${i}">розница ${money(lineRetSum)}</small>`:""}
      </div>`:""}
    </div>

    ${ser?renderSerialBlock(p,l,i,price):""}
  </div>`;
}

function renderSerialBlock(p,l,i,price){
  const units=l.units||[];
  const scanId=`rscan_${i}`;
  return `<div class="runits rcv-serial-box">
    <div class="rcv-serial-bar">
      ${scanButton(scanId,"Сканировать "+App.codeName(p))}
      <input id="${scanId}" class="uscan" data-rscan="${i}" placeholder="${App.codeLbl(p)} или список" autocomplete="off" aria-label="${App.codeName(p)}">
      <button type="button" class="btn sm" data-act="rcvScanAdd" data-id="${i}">+ Добавить</button>
    </div>
    ${units.length?`<div class="runit-list">${units.map((u,j)=>unitHtml(p,l,u,i,j,price)).join("")}</div>`
      :`<div class="rcv-serial-empty">Пока не добавлено ни одного экземпляра — отсканируйте ${esc(App.codeName(p))} каждого устройства.</div>`}
  </div>`;
}

function unitHtml(p,l,u,i,j,price){
  const cond=u.condition||p.condition||"Новый";
  const isUsed=!isNewC(cond);
  const expanded=Boolean(u._open||isUsed||u.warn);
  const a=u.attrs||{};
  const summaryTags=[
    cond,
    u.battery_health?`АКБ ${u.battery_health}%`:"",
    a.region,a.sim,a.plug&&`вилка ${a.plug}`,a.act,a.grade&&`грейд ${a.grade}`,
    u.price?money(u.price):""
  ].filter(Boolean);

  return `<div class="runit ${expanded?"open":"compact"}">
    <div class="runit-head">
      <div class="rcv-u-main">
        <span class="rcv-u-idx num">#${j+1}</span>
        <b class="mono num">${esc(codeOf(u))}</b>
        ${u.imei&&!u.warn?'<span class="pill ok">IMEI ✓</span>':""}
        ${u.warn?`<span class="pill warn">${esc(u.warn)}</span>`:""}
        <span class="rcv-u-tags">${summaryTags.map(t=>`<span class="rcv-utag">${esc(t)}</span>`).join("")}</span>
      </div>
      <div class="rcv-u-acts">
        <button type="button" class="btn sm ghost" data-act="rcvUnitToggle" data-id="${i}|${j}">${expanded?"Свернуть":"Параметры"}</button>
        <button type="button" class="btn sm ghost danger rremove" data-act="rcvUnitDel" data-id="${i}|${j}" aria-label="Убрать экземпляр">${App.ico("x","sm")}</button>
      </div>
    </div>
    ${expanded?`<div class="runit-fields">
      <label class="mini">Состояние<select data-ru="${i}|${j}|condition">${App.CONDS.map(c=>`<option${cond===c?" selected":""}>${c}</option>`).join("")}</select></label>
      <label class="mini">АКБ, %<input type="number" min="0" max="100" value="${esc(u.battery_health??"")}" data-ru="${i}|${j}|battery_health" placeholder="100"></label>
      ${attrSel(p,u,i,j)}
      ${price?`<label class="mini">Цена экз., ₽<input type="number" min="0" value="${esc(u.price??"")}" data-ru="${i}|${j}|price" placeholder="${num(l.price)||num(p.price)||""}"></label>`:""}
    </div>
    ${isUsed||u.attrs?`<div class="chips usum">${App.usedChips(u.attrs)}<button type="button" class="btn sm" data-act="rcvUsed" data-id="${i}|${j}">Чек-лист б/у</button></div>`:""}`:""}
  </div>`;
}

function attrSel(p,u,i,j){
  const a=u.attrs||{},cond=u.condition||p.condition;
  const s=(k,opts,lbl)=>`<label class="mini">${lbl}<select data-ru="${i}|${j}|attr:${k}"><option value="">—</option>${opts.map(o=>`<option${a[k]===o?" selected":""}>${o}</option>`).join("")}</select></label>`;
  return isDyson(p)?s("plug",PLUGS,"Вилка"):(s("region",RG,"Регион")+(App.isPhone(p)?s("sim",SIMS,"SIM"):"")+(isNewC(cond)?(App.isPhone(p)?s("act",ACTS,"Активация"):""):s("grade",GRADES,"Оценка")));
}

ACT.rcvUnitToggle=arg=>{
  const [i,j]=String(arg).split("|").map(Number);
  const u=R.lines[i]&&R.lines[i].units&&R.lines[i].units[j];
  if(!u)return;
  u._open=!u._open;
  save();App.render();
};
ACT.rcvScanAdd=i=>{
  const el=document.querySelector(`[data-rscan="${+i}"]`);
  if(!el||!el.value.trim())return App.toast("Введите или отсканируйте код устройства");
  el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
};
ACT.rcvSetPrice=arg=>{
  const [i,pr]=String(arg).split("|");
  const l=R.lines[+i];if(!l||!(num(pr)>0))return;
  l.price=String(num(pr));l.priceSrc="mkt";
  save();App.render();
};
ACT.rcvSetCost=arg=>{
  const [i,c]=String(arg).split("|");
  const l=R.lines[+i];if(!l||!(num(c)>0))return;
  l.cost=String(num(c));l.costSrc="any_sup";
  autoPrice(l);save();App.render();
};
ACT.rcvMassPrice=mode=>{
  let n=0;
  R.lines.forEach(l=>{
    const p=P(l.productId);if(!p)return;
    if(mode==="market"){
      const m=marketRef(p);
      if(m&&m.price>0){l.price=String(m.price);l.priceSrc="mkt";n++}
    }else{
      const pct=num(mode);
      if(pct>0&&num(l.cost)>0){l.price=String(roundPrice(num(l.cost)*(1+pct/100)));l.priceSrc="mk";n++}
    }
  });
  save();App.render();
  App.toast(n?`Обновлены розничные цены для ${n} поз.`:"Нет подходящих позиций с закупкой или ценой конкурента");
};
ACT.rcvSupCatalog=()=>{App.ui.rcvSupPickOpen=!App.ui.rcvSupPickOpen;App.render()};
ACT.rcvFromSupOffer=oid=>{
  const o=S.sprices.find(x=>String(x.id)===String(oid));if(!o)return;
  let p=o.productId?P(o.productId):S.products.find(x=>!x.archived&&(x.name.toLowerCase()===o.name.toLowerCase()||(o.sku&&x.sku&&x.sku.toLowerCase()===o.sku.toLowerCase())));
  if(p){
    if(!receiveCandidate(p))return wrongWarehouse();
    const i=ensureLine(p);
    R.lines[i].cost=String(num(o.price));
    R.lines[i].costSrc="sup";
    if(!p.trackSerial)R.lines[i].qty=num(R.lines[i].qty)+1;
    autoPrice(R.lines[i]);
    save();App.render();
    App.toast(`Добавлено в приёмку: ${p.name}`);
  }else{
    ACT.rcvNewItem("",o.name,o.price,o.sku||"");
  }
};

/* ---------- ПАКЕТНАЯ ВСТАВКА СПИСКА КОДОВ / ШК / IMEI ---------- */
ACT.rcvBulkModal=()=>{
  App.openModal(App.head("Пакетное добавление по списку кодов")+`
    <p class="muted">Вставьте список штрихкодов, артикулов или 15-значных IMEI (по одному в строке или через пробел). Известные товары и возвращающиеся IMEI добавятся сразу, а для новых IMEI откроется карточка выбора модели Apple.</p>
    <div class="fld"><label for="rcvBulkTxt">Список кодов (IMEI / ШК / артикулы)</label>
      <textarea id="rcvBulkTxt" rows="6" class="mono" placeholder="353912109482716&#10;353912109482724&#10;4607001234567"></textarea></div>
    <div class="acts">
      <button type="button" class="btn" data-act="close">Отмена</button>
      <button type="button" class="btn pri" data-act="rcvBulkRun">Распознать и добавить</button>
    </div>`);
  setTimeout(()=>focus("#rcvBulkTxt"),0);
};
ACT.rcvBulkRun=()=>{
  const codes=splitCodes(App.val("rcvBulkTxt"));
  if(!codes.length)return App.toast("Вставьте хотя бы один код");
  App.closeModal();
  let added=0;const unknownImeis=[];const unknownOther=[];
  for(const raw of codes){
    const u=App.findUnit(raw);
    if(u){const p=P(u.productId);if(p&&addUnit(p,raw))added++;continue}
    const p=S.products.find(x=>!x.archived&&[x.barcode,x.sku].some(c=>c&&String(c).toLowerCase()===raw.toLowerCase()));
    if(p&&!receiveCandidate(p)){unknownOther.push(raw);continue}
    if(p){const i=ensureLine(p);if(!p.trackSerial)R.lines[i].qty=num(R.lines[i].qty)+1;added++;continue}
    if(/^\d{15}$/.test(raw))unknownImeis.push(raw);
    else unknownOther.push(raw);
  }
  save();App.render();soldAsk();
  if(unknownImeis.length){
    if(serviceReceipt())return App.toast(`Добавлено: ${added}. IMEI принимаются на складе магазина`);
    ACT.rcvDevice(unknownImeis[0]);
    if(DP&&unknownImeis.length>1){
      DP.pendingCodes=unknownImeis.slice(1);
      drawDP();
    }
    App.toast(`Добавлено известных: ${added}. Выберите модель для новых IMEI (${unknownImeis.length} шт.)`);
    return;
  }
  App.toast(`Добавлено позиций: ${added}`+(unknownOther.length?` · не найдены в базе: ${unknownOther.slice(0,3).join(", ")}`:""));
};

/* ---------- ДОБАВЛЕНИЕ ПОЗИЦИЙ И ЭКЗЕМПЛЯРОВ ---------- */
function ensureLine(p){
  let i=R.lines.findIndex(l=>l.productId===p.id);
  if(i<0){
    const l={productId:p.id,qty:0,cost:"",price:"",units:[]};
    autoCost(l);autoPrice(l);
    R.lines.unshift(l);i=0;
  }
  return i;
}
const serviceReceipt=()=>App.isServiceWarehouse(R.wh);
const receiveCandidate=p=>!serviceReceipt()||App.eligibleServicePart(p);
const wrongWarehouse=()=>App.toast("Для устройства или серийного товара выберите склад магазина");
function addProduct(p,{focusScan=true}={}){
  if(!receiveCandidate(p))return wrongWarehouse();
  App.ui.rcvTab="work";
  const i=ensureLine(p);
  if(!p.trackSerial)R.lines[i].qty=num(R.lines[i].qty)+1;
  save();App.render();
  setTimeout(()=>focus(p.trackSerial&&focusScan?`[data-rscan="${i}"]`:"#rcvQ"),0);
}
function addUnit(p,code,extra={}){
  if(serviceReceipt()){wrongWarehouse();return false}
  const pc=App.parseCode(code,App.isPhone(p));if(!pc)return false;
  const c=pc.imei||pc.serial_no;
  if(allCodes().some(x=>x.toLowerCase()===c.toLowerCase())){App.toast(App.codeLbl(p)+" "+c+" уже есть в текущей приёмке");return false}
  const u=App.findUnit(c);
  if(u&&["in_stock","reserved","in_repair"].includes(u.status)){App.toast(App.codeLbl(p)+" "+c+" уже числится на складе «"+App.whName(u.whId)+"»");return false}
  if(u&&u.status==="sold"&&!extra.force){SOLD.push({pid:p.id,code:c,extra,uid:u.id});return false}
  if(u&&!extra.force)App.toast("Устройство ранее было в базе — вернётся на склад");
  else if(pc.warn)App.toast(pc.warn);
  const cond=extra.condition||(p.condition&&p.condition!=="Новый"?p.condition:R.def.cond||"Новый");
  const x=Object.assign({},extra);delete x.force;
  const unit=Object.assign({imei:pc.imei||"",serial_no:pc.serial_no||"",condition:cond,battery_health:isNewC(cond)?"":(R.def.batt||""),price:"",warn:pc.warn||""},x);
  unit.attrs=Object.assign(defAttrs(p,cond),extra.attrs||{});
  if(!Object.keys(unit.attrs).length)delete unit.attrs;
  const i=ensureLine(p);
  R.lines[i].units.push(unit);
  save();
  return true;
}

/* устройство мы уже продавали: возврат по чеку, выкуп или всё равно приход */
let SOLD=[];
function soldAsk(){
  if(!SOLD.length)return;
  const s=SOLD[0],u=App.byId("units",s.uid),p=P(s.pid);
  const sale=u&&S.sales.find(x=>(x.items||[]).some(it=>it.unitId===u.id)),c=sale&&App.cust(sale.customerId);
  App.openModal(App.head("Это устройство мы уже продавали")+`<p><b>${esc(p?p.name:"")}</b> · <span class="mono">${esc(s.code)}</span></p>
    <p>${sale?`Продано ${App.dt(sale.createdAt)} по чеку <b>${esc(sale.num)}</b>${c?" — "+esc(c.name||"")+(c.phone?", "+esc(c.phone):""):""}.`:"Числится проданным в базе."} Как оформить поступление?</p>
    <div class="list-mini">
      ${sale?`<button type="button" data-act="rcvSoldRet" data-id="${esc(sale.id)}"><span><b>Возврат по чеку</b><small>клиент вернул покупку — деньги из кассы, устройство на склад</small></span></button>`:""}
      <button type="button" data-act="rcvSoldDeal"><span><b>Выкуп или Trade-In</b><small>выкупаем у клиента по договору с паспортом</small></span></button>
      <button type="button" data-act="rcvSoldGo"><span><b>Всё равно принять в накладную</b><small>например, возврат от поставщика или обмен по гарантии</small></span></button>
    </div>${SOLD.length>1?`<p class="muted">Ещё таких устройств в очереди: ${SOLD.length-1}</p>`:""}
    <div class="acts"><button type="button" class="btn" data-act="rcvSoldSkip">Пропустить</button></div>`);
}
ACT.rcvSoldGo=()=>{const s=SOLD.shift();const p=s&&P(s.pid);if(p)addUnit(p,s.code,Object.assign({},s.extra,{force:true}));App.closeModal();App.render();if(SOLD.length)setTimeout(soldAsk,0)};
ACT.rcvSoldSkip=()=>{SOLD.shift();App.closeModal();if(SOLD.length)setTimeout(soldAsk,0)};
ACT.rcvSoldRet=id=>{SOLD=[];App.closeModal();location.hash="sales";setTimeout(()=>ACT.returnDlg(id),300)};
ACT.rcvSoldDeal=()=>{const s=SOLD.shift();SOLD=[];App.closeModal();if(!ACT.dealNew)return;ACT.dealNew();setTimeout(()=>{const e=document.getElementById("dlCode");if(e&&s){e.value=s.code;e.dispatchEvent(new Event("input",{bubbles:true}))}},50)};

function focus(sel){const el=document.querySelector(sel);if(el)el.focus()}

function handleCode(raw){
  const v=String(raw||"").trim();if(!v)return;
  const parts=splitCodes(v);
  if(parts.length>1){
    let added=0;
    for(const code of parts){
      const u=App.findUnit(code);
      if(u){const p=P(u.productId);if(p&&addUnit(p,code))added++;continue}
      const p=S.products.find(x=>!x.archived&&[x.barcode,x.sku].some(c=>c&&String(c).toLowerCase()===code.toLowerCase()));
      if(p&&receiveCandidate(p)){const i=ensureLine(p);if(!p.trackSerial)R.lines[i].qty=num(R.lines[i].qty)+1;added++}
    }
    if(added){save();App.render();soldAsk();App.toast(`Добавлено кодов: ${added} из ${parts.length}`);return}
  }
  const u=App.findUnit(v);
  if(u){const p=P(u.productId);if(p&&addUnit(p,v)){App.render();setTimeout(()=>focus("#rcvQ"),0)}soldAsk();return}
  const p=S.products.find(x=>!x.archived&&[x.barcode,x.sku].some(c=>c&&String(c).toLowerCase()===v.toLowerCase()));
  if(p)return addProduct(p);
  const digits=v.replace(/\s/g,"");
  if(/^\d{15}$/.test(digits))return ACT.rcvDevice(digits);
  if(App.isPartNo(digits))return serviceReceipt()?wrongWarehouse():App.rcvDevicePart(digits);
  if(/^\d{8,14}$/.test(digits))return ACT.rcvNewItem(digits);
  const found=App.searchProducts(v,{limit:2,accept:receiveCandidate});
  if(found.length===1)return addProduct(found[0]);
  if(/^[A-Z0-9]{8,14}$/i.test(digits)&&/\d/.test(digits)&&/[A-Z]/i.test(digits))return ACT.rcvDevice(digits.toUpperCase());
  App.toast(found.length?"Найдено несколько товаров — выберите нужный из выпадающего списка":"Не найдено в каталоге — нажмите «+ Новый товар»");
}

/* ---------- ОБРАБОТЧИКИ ВВОДА ---------- */
function bind(){
  const supFilter=$("#rcvSupQ");
  if(supFilter){
    supFilter.addEventListener("input",()=>{
      App.ui.rcvSupQ=supFilter.value;
      const pos=supFilter.selectionStart;
      App.render();
      const nf=$("#rcvSupQ");if(nf){nf.focus();try{nf.setSelectionRange(pos,pos)}catch(e){}}
    });
  }
  const q=$("#rcvQ"),box=$("#rcvPick");if(!q||!box)return;
  const showCost=App.can("cost");
  const drawPick=(showInitial=false)=>{
    const s=q.value.trim();
    if(!s&&!showInitial){box.hidden=true;return}
    const list=s
      ?App.searchProducts(s,{limit:12,accept:receiveCandidate})
      :S.products.filter(p=>!p.archived&&receiveCandidate(p)).sort((a,b)=>(supCost(b)!=null)-(supCost(a)!=null)||(App.qtyIn(b,R.wh)>0)-(App.qtyIn(a,R.wh)>0)||App.coll(a.name,b.name)).slice(0,12);
    box.innerHTML=list.map(p=>{
      const qHere=R.wh?App.qtyIn(p,R.wh):App.qtyTotal(p);
      const sc=supCost(p);
      const cVal=showCost&&num(sc||p.lastCost||p.cost)?` · зак. ${money(sc||p.lastCost||p.cost)}${sc?" (прайс)":""}`:"";
      const dem=demandInfo(p.id);
      const demBadge=dem.pre.length?` · предзаказ ${dem.pre.length}`:"";
      return `<button type="button" data-rpick="${esc(p.id)}"><span>${esc(p.name)}<small> · ${esc(App.catName(p))}${p.trackSerial?" · "+App.codeLbl(p):""} · остаток ${qHere} шт.${cVal}${demBadge}</small></span><b class="num">${money(p.price)}</b></button>`;
    }).join("")
      +(serviceReceipt()?"":`<button type="button" data-rpick="__dev"><span><b>+ Устройство Apple по каталогу / IMEI…</b><small> · выбор модели, памяти и цвета</small></span></button>`)
      +`<button type="button" data-rpick="__item"><span><b>+ Создать новый товар${s?` «${esc(s)}»`:""}</b><small> · аксессуар, запчасть или другое устройство</small></span></button>`;
    box.hidden=false;
  };
  q.addEventListener("input",()=>drawPick(false));
  q.addEventListener("click",()=>drawPick(!q.value.trim()));
  q.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!box.hidden){e.preventDefault();box.hidden=true;return}
    if(e.key==="ArrowDown"&&box.hidden){e.preventDefault();drawPick(true);return}
    if(e.key==="Enter"){e.preventDefault();const v=q.value;q.value="";box.hidden=true;handleCode(v)}
  });
  box.addEventListener("pointerdown",()=>{box._picking=true;setTimeout(()=>{box._picking=false},350)});
  box.addEventListener("mousedown",e=>{if(e.target.closest("[data-rpick]"))e.preventDefault()});
  box.addEventListener("click",e=>{
    const b=e.target.closest("[data-rpick]");if(!b)return;
    e.preventDefault();
    const id=b.dataset.rpick,s=q.value.trim();
    q.value="";box.hidden=true;
    if(id==="__dev")return ACT.rcvDevice(/^\d{15}$/.test(s)?s:"");
    if(id==="__item")return ACT.rcvNewItem(/^\d{8,14}$/.test(s)?s:"",/^\d{8,14}$/.test(s)?"":s);
    const p=P(id);if(p)addProduct(p);
  });
  const host=q.closest(".scanbar");
  if(host)host.addEventListener("focusout",e=>{
    if(box._picking)return;
    if(!e.relatedTarget||!host.contains(e.relatedTarget))setTimeout(()=>{if(!box._picking)box.hidden=true},120);
  });

  const addMany=(el,v)=>{
    const i=+el.dataset.rscan,line=R.lines[i];if(!line)return;
    const p=P(line.productId),codes=splitCodes(v);
    el.value="";if(!codes.length)return;
    let ok=0;codes.forEach(c=>{if(addUnit(p,c))ok++});
    if(codes.length>1)App.toast("Добавлено "+ok+" из "+codes.length+(ok<codes.length?" — остальные уже в приёмке или на складе":""));
    if(ok){App.render();setTimeout(()=>focus(`[data-rscan="${ensureLine(p)}"]`),0)}
    soldAsk();
  };
  document.querySelectorAll("[data-rscan]").forEach(el=>{
    el.addEventListener("keydown",e=>{if(e.key!=="Enter")return;e.preventDefault();addMany(el,el.value)});
    el.addEventListener("paste",e=>{const t=(e.clipboardData||window.clipboardData).getData("text");if(splitCodes(t).length>1){e.preventDefault();addMany(el,t)}});
  });
  if(!document.activeElement||document.activeElement===document.body)q.focus();
}

let rT=0;
document.addEventListener("input",e=>{
  const t=e.target;if(!t||!t.dataset)return;
  if(t.dataset.rh){
    R[t.dataset.rh]=t.value;
    if(t.dataset.rh==="supplierId"){
      R.lines.forEach(l=>{if(!l.cost||l.costSrc){autoCost(l);autoPrice(l)}});
      if(!R.supplierId){R.pays=[];R.payMode="debt";App.ui.rcvSupPickOpen=false}
      save();App.render();return;
    }
    save();
    if(t.dataset.rh==="invTotal"||t.dataset.rh==="extra")totals();
    if(t.dataset.rh==="extra"){clearTimeout(rT);rT=setTimeout(()=>App.render(),500)}
    return;
  }
  if(t.dataset.rd){const k=t.dataset.rd;R.def[k]=t.value;save();if(k==="cond")App.render();return}
  if(t.dataset.rp){
    const [k,f]=t.dataset.rp.split("|");
    if(!R.pays[+k])R.pays[+k]={acc:"",amt:""};
    R.pays[+k][f]=f==="amt"&&t.validity.badInput?null:t.value;
    save();totals();return;
  }
  if(t.dataset.rl){
    const [i,f]=t.dataset.rl.split("|");
    const l=R.lines[+i];if(!l)return;
    l[f]=f==="qty"?num(t.value):t.value;
    if(f==="cost")l.costSrc="";
    if(f==="price")l.priceSrc="";
    if(f==="cost"){
      const was=l.price;autoPrice(l);
      const pe=document.querySelector(`[data-rl="${i}|price"]`);
      if(pe&&l.price!==was)pe.value=l.price;
    }
    save();totals();
    const p=P(l.productId),q=lineQty(l),ld=landed(l),pr=num(l.price)||num(p.price);
    const lsum=document.querySelector(`[data-lsum="${i}"]`);if(lsum)lsum.textContent=money(q*ld);
    const lrsum=document.querySelector(`[data-lrsum="${i}"]`);if(lrsum)lrsum.textContent="розница "+money(q*pr);
    if(f==="cost"||f==="price"){
      const m=document.querySelector(`[data-mk="${i}"]`),baseC=ld||num(l.cost),mk=markup(baseC,pr);
      if(m){
        if(mk!=null){
          m.textContent=mk<0?"ниже закупки!":`+${money(App.moneyDiff(pr,baseC))} (${mk}%)`;
          m.className="num "+(mk<0?"badc":"okc");
        }else{
          m.textContent=!pr?"цена не задана":"";
          m.className=!pr?"badc":"muted";
        }
      }
    }
    return;
  }
  if(t.dataset.ru){
    const [i,j,f]=t.dataset.ru.split("|");
    const u=(R.lines[+i]||{}).units&&R.lines[+i].units[+j];if(!u)return;
    if(f.startsWith("attr:")){
      const k=f.slice(5);u.attrs=Object.assign({},u.attrs);
      if(t.value)u.attrs[k]=t.value;else delete u.attrs[k];
      save();return;
    }
    u[f]=t.value;save();totals();
    if(f==="condition"&&t.tagName==="SELECT")App.render();
  }
});

document.addEventListener("change",e=>{
  const t=e.target;
  if(t&&(t.dataset.rh||t.dataset.ru||t.dataset.rd||t.dataset.rp)&&t.tagName==="SELECT"){
    t.dispatchEvent(new Event("input",{bubbles:true}));
  }
});
document.addEventListener("toggle",e=>{
  if(e.target&&e.target.id==="rcvDef")App.ui.rcvDefOpen=e.target.open;
  if(e.target&&e.target.id==="receiptDetails")App.ui.rcvInvOpen=e.target.open;
},true);

ACT.rcvMarkup=arg=>{
  const [i,pct]=String(arg).split("|").map(Number),l=R.lines[i];
  if(!l||!(num(l.cost)>0))return;
  l.price=String(roundPrice(num(l.cost)*(1+pct/100)));
  l.priceSrc="mk";
  save();App.render();
};

function totals(){
  if(R.payMode==="full")syncFullPay();
  const tc=goodsSum(),tot=grand(),set=(id,v)=>{const e=$("#"+id);if(e)e.textContent=v};
  set("rcvTq",R.lines.reduce((x,l)=>x+lineQty(l),0));
  set("rcvTc",money(tc));
  set("rcvTe",money(num(R.extra)));
  set("rcvTt",money(tot));
  const pd=paidSum(),left=Math.round((tot-pd)*100)/100;
  set("rcvPd",money(pd));
  const db=$("#rcvDebt");
  if(db){
    db.textContent=R.payMode==="debt"?money(Math.max(0,tot)):left<0?"переплата "+money(-left):money(Math.max(0,left));
    db.className="num "+(left<0&&R.payMode!=="debt"?"badc":"");
  }
  const d=$("#rcvDiff");if(d)d.innerHTML=diffHtml(tc);
}

ACT.rcvDefKit=k=>{const a=R.def.kit;const i=a.indexOf(k);i>=0?a.splice(i,1):a.push(k);save();App.render()};
ACT.rcvDefApply=()=>{
  let n=0;
  R.lines.forEach(l=>{
    const p=P(l.productId);
    (l.units||[]).forEach(u=>{
      if(!(p.condition&&p.condition!=="Новый"))u.condition=R.def.cond||u.condition;
      u.attrs=Object.assign({},u.attrs,defAttrs(p,u.condition));
      if(!isNewC(u.condition)&&R.def.batt)u.battery_health=R.def.batt;
      n++;
    });
  });
  save();App.render();App.toast("Шаблон партии применён к "+n+" шт.");
};
ACT.rcvPayAdd=()=>{
  R.payMode="split";
  const used=new Set(R.pays.map(p=>p.acc)),a=S.finaccounts.find(x=>x.active&&!used.has(x.id)),left=Math.round((grand()-paidSum())*100)/100;
  R.pays.push({acc:a?a.id:"",amt:left>0?String(left):""});
  save();App.render();
};
ACT.rcvPayDel=k=>{R.pays.splice(+k,1);if(!R.pays.length)R.payMode="debt";save();App.render()};
ACT.rcvPayRest=()=>{
  R.payMode="split";
  const left=Math.round((grand()-paidSum())*100)/100;if(left<=0)return;
  if(!R.pays.length)return ACT.rcvPayAdd();
  const p=R.pays[R.pays.length-1];
  p.amt=String(Math.round((num(p.amt)+left)*100)/100);
  save();App.render();
};
ACT.rcvQty=v=>{const [i,d]=v.split("|").map(Number),l=R.lines[i];if(!l)return;l.qty=Math.max(1,num(l.qty)+d);save();App.render()};
ACT.rcvDel=i=>{R.lines.splice(+i,1);save();App.render()};
ACT.rcvUsed=v=>{
  const [i,j]=v.split("|").map(Number),u=R.lines[i]&&R.lines[i].units[j];if(!u)return;
  App.usedModal({title:"Параметры б/у · "+codeOf(u),attrs:u.attrs||{},battery:u.battery_health,onSave:r=>{
    u.attrs=r.attrs;if(r.kit)u.kit=r.kit;if(r.battery!=null)u.battery_health=r.battery;save();App.render();
  }});
};
ACT.rcvUnitDel=v=>{const [i,j]=v.split("|").map(Number);R.lines[i].units.splice(j,1);save();App.render()};
ACT.rcvClear=(_,el)=>{
  if(!App.confirm2(el,"Очистить текущую приёмку? Нажмите ещё раз"))return;
  R=Object.assign(blank(),{wh:R.wh,supplierId:R.supplierId});
  save();App.render();
};
ACT.rcvTags=()=>{
  if(!last)return;App.closeModal();
  const units=S.units.filter(u=>u.lastRef===last.num&&last.codes.includes(String(App.unitCode(u)).toLowerCase()));
  if(App.workflowPilot?.()&&last.batch){App.tagsForReceipt(last.batch,units)}
  else App.tagsAddUnits(last.productIds,units);
  App.ui.printTab="tags";location.hash="print";
};

/* ---------- ДОКУМЕНТ: ЧЕРНОВИК И ПРОВЕДЕНИЕ ---------- */
const clean=u=>{
  const o={};
  ["imei","serial_no","condition","battery_health","price","kit","part_no"].forEach(k=>{
    if(u[k]!==""&&u[k]!=null)o[k]=String(u[k]).trim();
  });
  if(u.attrs&&Object.keys(u.attrs).length)o.attrs=u.attrs;
  return o;
};

async function saveDoc(forPost){
  if(serviceReceipt()&&R.lines.some(l=>!receiveCandidate(P(l.productId))))
    throw new Error("На склад сервиса можно принять только действующие запчасти без серийного учёта");
  const error=paymentError();if(error)throw new Error(error);
  if(R.lines.some(l=>!isSer(l)&&(!Number.isSafeInteger(num(l.qty))||num(l.qty)<1)))
    throw new Error("Укажите целое положительное количество");
  if(R.lines.some(l=>!App.isAmount(num(l.cost))||!App.isAmount(num(l.price)))||!App.isAmount(num(R.extra)))
    throw new Error("Проверьте цены и дополнительные расходы до копейки");
  const head={
    type:"in",wh_to:R.wh,supplier_id:R.supplierId||null,invoice:R.invoice||null,note:R.note||"Приёмка",po_id:R.poId||null,
    extra_cost:App.can("cost")?Math.max(0,num(R.extra)):0,payments:payList()
  };
  const lines=R.lines.map(l=>{
    const p=P(l.productId);
    return {
      product_id:p.id,qty:lineQty(l),cost:forPost?landed(l):num(l.cost),
      sale_price:l.price!==""&&l.price!=null&&(!serviceReceipt()||num(l.price)!==num(p.price))?num(l.price):null,
      new_units:p.trackSerial?(l.units||[]).map(clean):[]
    };
  });
  if(!R.draftId){
    if(!R.requestId){R.requestId=App.uuid();save()}
    head.request_id=R.requestId;
  }
  return App.api.doc(head,lines,forPost,R.draftId||null);
}

ACT.rcvDraft=async(_,btn)=>{
  if(!R.lines.length)return;
  if(btn.disabled)return;btn.disabled=true;
  try{
    const d=await saveDoc(false);
    R.draftId=d.id;R.draftNum=d.num;save();loadDrafts(true);
    App.toast("Черновик "+d.num+" сохранён — можно продолжить с любого устройства");
    App.render();
  }catch(e){App.toast(e.message)}finally{btn.disabled=false}
};

ACT.rcvDraftOpen=(id,el)=>{
  const d=(App.ui.rcvDrafts||[]).find(x=>x.id===id);if(!d)return;
  if(R.lines.length&&R.draftId!==id&&!App.confirm2(el,"Заменить текущую приёмку? Нажмите ещё раз"))return;
  const pays=(d.payments||[]).map(p=>({acc:p.account_id,amt:String(p.amount)}));
  R=Object.assign(blank(),{
    wh:d.whTo||R.wh,supplierId:d.supplierId,invoice:d.invoice,note:d.note==="Приёмка"?"":d.note,
    extra:d.extraCost?String(d.extraCost):"",poId:d.poId||"",draftId:d.id,draftNum:d.num,def:R.def,
    payMode:pays.length?"split":"debt",
    pays,
    lines:d.lines.filter(l=>P(l.productId)).map(l=>({
      productId:l.productId,qty:l.qty||0,cost:l.cost?String(l.cost):"",
      price:l.salePrice!==""&&l.salePrice!=null?String(l.salePrice):"",
      units:(l.newUnits||[]).map(u=>Object.assign({},u))
    }))
  });
  App.ui.rcvTab="work";
  save();App.render();App.toast("Открыт черновик "+d.num);
};

ACT.rcvDraftDel=async(id,el)=>{
  if(!App.confirm2(el,"Удалить черновик? Нажмите ещё раз"))return;
  try{
    await App.api.remove("stock_docs",id);
    if(R.draftId===id){R.draftId="";R.draftNum="";delete R.requestId}
    save();loadDrafts(true);App.toast("Черновик удалён");
  }catch(e){App.toast(e.message)}
};

ACT.rcvPost=async(_,btn)=>{
  if(!App.can("receive"))return App.toast("Нет права принимать товар");
  if(!R.wh)return App.toast("Выберите склад приёмки");
  if(!R.lines.length)return App.toast("Добавьте товары в приёмку");
  for(const l of R.lines){
    const p=P(l.productId);
    if(p.trackSerial&&!(l.units||[]).length)return App.toast("Отсканируйте "+App.codeName(p)+" для «"+p.name+"»");
    if(!p.trackSerial&&(!Number.isSafeInteger(num(l.qty))||num(l.qty)<1))return App.toast("Укажите целое количество для «"+p.name+"»");
  }
  const error=paymentError();if(error)return App.toast(error);
  {
    const w=[];
    const noCost=App.can("cost")?R.lines.filter(l=>!(num(l.cost)>0)).length:0;
    const noPrice=R.lines.filter(l=>!(num(l.price)||num(P(l.productId).price))&&!P(l.productId).trackSerial).length;
    if(noCost)w.push("без закупки: "+noCost);
    if(noPrice)w.push("без цены продажи: "+noPrice);
    if(App.can("cost")&&R.invTotal!==""&&R.invTotal!=null){
      const d=App.moneyDiff(goodsSum(),R.invTotal);
      if(d!==0)w.push("расхождение с накладной на "+money(Math.abs(d)));
    }
    if(w.length&&!btn.dataset.sure){
      App.toast("Проверьте: "+w.join(", ")+". Нажмите ещё раз, чтобы провести как есть");
      App.confirm2(btn,"Провести как есть");
      return;
    }
  }
  if(btn.disabled)return;btn.disabled=true;btn.textContent="Проводим…";
  try{
    const doc=await saveDoc(true);
    const codes=new Set(R.lines.flatMap(l=>(l.units||[]).map(u=>String(codeOf(u)).toLowerCase())));
    last={
      id:doc.id,num:doc.num,wh:R.wh,qty:R.lines.reduce((a,l)=>a+lineQty(l),0),
      total:grand(),paid:canPay()?paidSum():0,supplier:!!R.supplierId,
      productIds:R.lines.map(l=>l.productId),
      batch:R.lines.map(l=>({id:l.productId,qty:lineQty(l)})),
      codes:[...codes],
      serial:R.lines.filter(l=>isSer(l)).reduce((a,l)=>a+lineQty(l),0)
    };
    R=Object.assign(blank(),{wh:R.wh,def:R.def});save();
    await App.reload(["products","units","docs","porders","preorders","waitlist","repairs","tasks"]);
    loadDrafts(true);App.render();postDone();
  }catch(e){
    btn.disabled=false;btn.textContent="Провести приёмку";
    App.toast(e.message||"Ошибка проведения приёмки");
  }
};

/* после проведения: итог и печать этикеток только на принятое */
function postDone(){
  if(!last)return;
  const cost=App.can("cost"),debt=Math.max(0,Math.round((last.total-last.paid)*100)/100);
  App.openModal(App.head("Приёмка "+esc(last.num)+" проведена")+`<div class="tiles">
    <div class="tile"><span>Принято на склад</span><b class="num">${last.qty} шт</b><small>${esc(App.whName(last.wh))}</small></div>
    ${cost?`<div class="tile"><span>Сумма прихода</span><b class="num">${money(last.total)}</b><small>с учётом доставки</small></div>`:""}
    ${cost&&last.supplier?`<div class="tile"><span>${debt>0?"В долг поставщику":"Оплачено поставщику"}</span><b class="num ${debt>0?"warnc":"okc"}">${money(debt>0?debt:last.paid)}</b><small>${debt>0&&last.paid?"оплачено "+money(last.paid):debt>0?"Финансы → Долги":"расчёт закрыт"}</small></div>`:""}
  </div>
  <p class="muted">${App.workflowPilot?.()?"По одной этикетке на каждую принятую единицу. Для серийных устройств на этикетке печатается IMEI или серийный номер.":"Готовы ценники и этикетки со штрихкодом / IMEI на принятую партию."}</p>
  <div class="acts">
    <button type="button" class="btn" data-act="openDoc" data-id="${esc(last.id)}">Открыть документ</button>
    <button type="button" class="btn" data-act="close">Продолжить работу</button>
    <button type="button" class="btn pri" data-act="rcvTags">Печать этикеток</button>
  </div>`);
}

/* ---------- НОВЫЙ ПОСТАВЩИК ---------- */
ACT.rcvSupNew=()=>{
  App.openModal(App.head("Новый поставщик")+`<div class="form">
    ${App.fld("nsName","Название поставщика",App.inp("nsName","","text","Например: Опт Горбушка"))}
    ${App.fld("nsPhone","Телефон / контакт",App.inp("nsPhone","","tel","+7"))}
  </div>
  <div class="acts"><button type="button" class="btn" data-act="close">Отмена</button><button type="button" class="btn pri" data-act="rcvSupSave">Добавить</button></div>`);
  setTimeout(()=>focus("#nsName"),0);
};
ACT.rcvSupSave=async(_,btn)=>{
  if(!App.val("nsName"))return App.toast("Укажите название поставщика");
  btn.disabled=true;
  try{
    const s=await App.api.insert("suppliers",{name:App.val("nsName"),phone:App.val("nsPhone")||null});
    await App.reload(["suppliers"]);
    R.supplierId=s.id;save();App.closeModal();App.render();
    App.toast("Поставщик добавлен и выбран");
  }catch(e){btn.disabled=false;App.toast(e.message)}
};

/* ---------- НОВЫЙ ТОВАР (АКСЕССУАР / ТЕХНИКА) ---------- */
ACT.rcvNewItem=(barcode="",name="",initCost="",initSku="")=>{
  if(!App.can("receive"))return App.toast("Нет права принимать товар");
  if(typeof barcode!=="string")barcode="";
  if(typeof name!=="string")name="";
  const cats=App.catOpts();
  if(App.can("settings"))cats.push(["__new","+ Новая категория…"]);
  App.openModal(App.head("Новый товар в каталог и приёмку")+`<div class="form">
    ${App.fld("niName","Название товара",App.inp("niName",name,"text","Чехол MagSafe iPhone 16"),"full")}
    ${App.fld("niCat","Категория",App.sel("niCat",cats,""))}
    ${App.fld("niBrand","Бренд",App.inp("niBrand","","text","Apple, Baseus…"))}
    ${App.can("settings")?`<div id="niCatNewField" class="full" hidden>${App.fld("niCatNew","Название новой категории",App.inp("niCatNew"))}</div>`:""}
    ${App.fld("niBar","Штрихкод",`<div class="row-f nowrap scan-entry">${App.inp("niBar",barcode,"text","Штрихкод")}<button type="button" class="btn sm" data-act="genBarcode" data-id="niBar" title="Сгенерировать внутренний EAN-13">EAN-13</button>${scanButton("niBar","Сканировать штрихкод")}</div>`)}
    ${App.fld("niSku","Артикул (SKU)",App.inp("niSku",initSku||""))}
    ${App.can("cost")?App.fld("niCost","Закупка за шт., ₽",App.inp("niCost",initCost||"","number","0",'min="0"')):""}
    ${App.can("price")||App.can("receive")?App.fld("niPrice","Цена продажи, ₽",App.inp("niPrice","","number","0",'min="0"')):""}
    ${App.fld("niQty","Количество в приёмку, шт.",App.inp("niQty","1","number","1",'min="1"'))}
    ${App.fld("niCond","Состояние",App.sel("niCond",App.CONDS,"Новый"))}
    <div class="fld full">${App.chk("niSer","Поштучный учёт по IMEI / серийному номеру",false)}</div>
    <div class="fld full">${App.chk("niSite","Показывать товар на сайте",!serviceReceipt())}</div>
  </div>
  <div class="acts"><button type="button" class="btn" data-act="close">Отмена</button><button type="button" class="btn pri" data-act="rcvNewItemSave">Создать и добавить</button></div>`,{wide:true});

  $("#niCat").addEventListener("change",e=>{const field=$("#niCatNewField");if(field)field.hidden=e.target.value!=="__new"});
  if(App.comboPicker)App.comboPicker("niBrand",()=>[...new Set(["Apple","Samsung","Baseus","Remax","Pitaka","Hoco","Anker","Xiaomi","Dyson",...S.products.map(x=>x.brand).filter(Boolean)])].sort());
  const serCb=$("#niSer"),qtyEl=$("#niQty");
  if(serCb&&qtyEl)serCb.addEventListener("change",()=>{qtyEl.closest(".fld").hidden=serCb.checked});
  const nc=$("#niCost"),np=$("#niPrice");
  if(nc&&np){
    let manual=false;
    np.addEventListener("input",()=>{manual=!!np.value});
    nc.addEventListener("input",()=>{if(!manual){const s=sugg(num(nc.value));if(s)np.value=String(s)}});
  }
  setTimeout(()=>focus(name&&$("#niCost")?"#niCost":"#niName"),0);
};

ACT.rcvNewItemSave=async(_,btn)=>{
  if(btn.disabled||!App.can("receive"))return;
  const V=App.val;if(!V("niName"))return App.toast("Укажите название товара");
  if(V("niBar")&&S.products.some(p=>p.barcode===V("niBar")))return App.toast("Такой штрихкод уже используется у другого товара");
  const select=$("#niCat"),categoryName=V("niCatNew");
  const data={
    name:V("niName"),category_id:select.value||null,brand:V("niBrand")||null,barcode:V("niBar")||null,sku:V("niSku")||null,
    condition:V("niCond"),price:num(V("niPrice")),track_serial:App.checked("niSer"),
    on_site:document.getElementById("niSite")?App.checked("niSite"):!serviceReceipt()
  };
  if(!receiveCandidate({categoryId:data.category_id,trackSerial:data.track_serial}))return wrongWarehouse();
  if(data.category_id==="__new"&&(!App.can("settings")||!categoryName))return App.toast("Введите название новой категории");
  const qty=num(V("niQty")),cost=num(V("niCost"));
  if(!data.track_serial&&(!Number.isSafeInteger(qty)||qty<1))return App.toast("Укажите целое положительное количество");
  if(!App.isAmount(cost)||!App.isAmount(data.price))return App.toast("Проверьте цены до копейки");
  btn.disabled=true;
  try{
    if(data.category_id==="__new"){
      const c=await App.api.insertAndCache("categories",{name:categoryName});
      data.category_id=c.id;
      if(select.isConnected){select.add(new Option(c.name,c.id));select.value=c.id;$("#niCatNewField").hidden=true}
    }
    const prod=await App.api.insertAndCache("products",data);
    App.ui.rcvTab="work";
    const i=ensureLine(prod);
    if(cost)R.lines[i].cost=String(cost);
    if(num(V("niPrice")))R.lines[i].price=String(num(V("niPrice")));
    if(!prod.trackSerial)R.lines[i].qty=qty;
    if(btn.isConnected)App.closeModal();
    save();App.render();
    setTimeout(()=>focus(prod.trackSerial?`[data-rscan="${i}"]`:"#rcvQ"),0);
    App.toast("Товар создан и добавлен в приёмку");
  }catch(e){btn.disabled=false;App.toast(e.message)}
};

/* ---------- УСТРОЙСТВО APPLE: МОДЕЛЬ → ПАМЯТЬ → ЦВЕТ → IMEI ---------- */
let DP=null;
ACT.rcvDevice=(code="")=>{
  if(serviceReceipt())return wrongWarehouse();
  if(typeof code!=="string")code="";
  if(!S.models.length)return App.toast("Каталог моделей пуст: «Настройки → Каталог Apple»");
  const prev=DP||{};
  DP={
    family:prev.family||"iPhone",modelId:prev.modelId||"",mem:prev.mem||"",color:prev.color||"",
    opts:prev.opts||{},cond:prev.cond||R.def.cond||"Новый",price:prev.price||"",cost:prev.cost||"",
    priceManual:!!prev.priceManual,battery:"",code,count:0,part:"",info:null,auto:false,pendingCodes:[]
  };
  if(code){DP.modelId="";DP.mem="";DP.color="";DP.opts={}}
  else if(!App.byId("models",DP.modelId))DP.modelId=(App.models(DP.family)[0]||{}).id||"";
  drawDP();
  if(code)dpIdentify(code);
};

App.rcvDevicePart=part=>{ACT.rcvDevice("");DP.part=App.normPart(part);drawDP();dpIdentify(DP.part)};

async function dpIdentify(code){
  const form=DP;
  const info=await App.deviceLookup(code);
  if(DP!==form||$("#scrim").hidden||!$("#dpCode"))return;
  if(!info)return;
  const isPart=info.kind==="part",cur=isPart?DP.part:DP.code;
  if(App.normPart(cur)!==App.normPart(info.code)&&String(cur).trim().toUpperCase()!==info.code)return;
  DP.info=info;
  const mm=info.model&&App.byId("models",info.model.id);
  if(mm&&(!DP.count||isPart)){
    const changed=DP.modelId!==mm.id;
    DP.family=mm.family;DP.modelId=mm.id;
    if(changed){DP.mem="";DP.color="";DP.opts={}}
    const mem=App.devSure(info,"memory"),col=App.devSure(info,"color");
    if(mem&&mm.memories.includes(mem))DP.mem=mem;
    if(col&&(mm.colors.includes(col)||!mm.colors.length))DP.color=col;
    if(info.learned&&info.learned.stats&&info.learned.stats.opts){
      Object.entries(info.learned.stats.opts).forEach(([k,vals])=>{
        const e=Object.entries(vals).sort((a,b)=>b[1]-a[1]),tot=e.reduce((a,x)=>a+x[1],0),top=e[0];
        if(top&&(isPart||(top[1]>=3&&top[1]/tot>=.9))&&(mm.options||{})[k]&&mm.options[k].includes(top[0]))DP.opts[k]=top[0];
      });
    }
    DP.auto=true;
  }
  drawDP();
  const m2=dpModel();
  if(DP.auto&&m2&&(!m2.memories.length||DP.mem)&&(!m2.colors.length||DP.color)&&App.can("cost")&&!DP.cost){
    setTimeout(()=>{const e=$("#dpCost");if(e)e.focus()},0);
  }
}

function dpModel(){return App.byId("models",DP.modelId)}
function dpInfoHtml(){
  const i=DP&&DP.info;if(!i)return "";
  if(i.ref&&!/^apple$/i.test(i.ref.brand))return App.devHint(i)+`<p class="muted">Это не Apple. <button type="button" class="btn sm" data-act="dpOther">Создать товар «${esc(i.ref.brand+" "+i.ref.model)}»</button></p>`;
  const mm=i.model&&App.byId("models",i.model.id),cur=dpModel();
  return App.devHint(i)+(DP.count&&mm&&cur&&mm.id!==cur.id?`<p class="pill warn">Этот IMEI похож на ${esc(mm.name)}, а выбрана ${esc(cur.name)} — проверьте</p>`:"");
}
ACT.dpOther=()=>{
  const i=DP&&DP.info;if(!i||!i.ref)return;
  const code=DP.code;App.closeModal();
  ACT.rcvNewItem("",i.ref.brand+" "+i.ref.model);
  App.toast(code?"Создайте товар, затем отсканируйте IMEI "+code+" ещё раз":"Создайте товар");
};

function dpName(){const m=dpModel();return m?App.catalogName(m,DP.mem,DP.color,DP.opts):""}

function drawDP(){
  if(document.getElementById("dpu_body"))DP.ua=App.readUsed("dpu_").attrs;
  const m=dpModel(),name=dpName(),ex=S.products.find(p=>!p.archived&&p.name===name&&p.condition===DP.cond);
  const probeProd=ex||(name?{name,model:m&&m.name||"",memory:DP.mem||"",color:DP.color||"",condition:DP.cond}:{});
  const mkt=name?marketRef(probeProd):null;
  const supOff=name&&App.can("cost")?supOfferFor(probeProd,R.supplierId)||bestAnySupOffer(probeProd):null;

  const chips=(kind,vals,cur)=>vals.map(v=>`<button type="button" class="chip ${cur===v?"on":""}" data-act="dpSet" data-id="${esc(kind+"|"+v)}">${esc(v)}</button>`).join("");
  const html=App.head("Приёмка устройства Apple")+`
    <div class="chips">${App.FAMILIES.filter(f=>App.models(f).length).map(f=>`<button type="button" class="chip ${DP.family===f?"on":""}" data-act="dpFamily" data-id="${esc(f)}">${esc(f)}</button>`).join("")}</div>
    <div class="form">
      ${App.fld("dpModel","Модель",App.sel("dpModel",[["","Выберите модель"],...App.models(DP.family).map(x=>[x.id,x.name])],DP.modelId),"full")}
      ${m&&m.memories.length?`<div class="fld full"><label>Память</label><div class="chips">${chips("mem",m.memories,DP.mem)}</div></div>`:""}
      ${m&&m.colors.length?`<div class="fld full"><label>Цвет</label><div class="chips">${chips("color",m.colors,DP.color)}</div></div>`:m?App.fld("dpColorFree","Цвет",App.inp("dpColorFree",DP.color,"text","впишите цвет"),"full"):""}
      ${m?Object.entries(m.options||{}).map(([k,vals])=>`<div class="fld full"><label>${esc(k)}</label><div class="chips">${chips("opt:"+k,vals,DP.opts[k]||"")}</div></div>`).join(""):""}
      ${App.fld("dpCond","Состояние",App.sel("dpCond",App.CONDS,DP.cond))}
      ${App.fld("dpBatt","Ёмкость АКБ, %",App.inp("dpBatt",DP.battery,"number","для б/у",'min="0" max="100"'))}
      ${App.can("cost")?`<div class="fld"><label for="dpCost">Закупка, ₽ ${supOff?`<button type="button" class="rcv-link-chip" data-act="dpFillCost" data-id="${num(supOff.price)}">прайс: ${money(supOff.price)}</button>`:""}</label>${App.inp("dpCost",DP.cost,"number","","min=\"0\"")}</div>`:""}
      ${App.can("price")||(!ex&&App.can("receive"))?`<div class="fld"><label for="dpPrice">${DP.cond==="Новый"?"Цена продажи, ₽":"Цена экземпляра, ₽"} ${mkt?`<button type="button" class="rcv-link-chip" data-act="dpFillPrice" data-id="${mkt.price}">${esc(mkt.label)}: ${money(mkt.price)}</button>`:""}</label>${App.inp("dpPrice",DP.price,"number",ex?String(num(ex.price)):"")}</div>`:""}
      ${DP.cond!=="Новый"?`<div class="fld full">${App.usedForm("dpu_",DP.ua||{})}</div>`:""}
      ${App.fld("dpCode",DP.family==="iPhone"?"IMEI (можно вставить список)":"Серийный номер",`<div class="row-f nowrap scan-entry">${App.inp("dpCode",DP.code,"text","IMEI или список",'autocomplete="off" class="mono"')}${scanButton("dpCode","Сканировать IMEI или серийный номер")}</div>`)}
      ${App.fld("dpPart","Артикул с коробки",`<div class="row-f nowrap scan-entry">${App.inp("dpPart",DP.part,"text","MTUV3ZD/A",'autocomplete="off" class="mono"')}${scanButton("dpPart","Сканировать артикул с коробки")}</div>`)}
      <div class="full" id="dpInfo">${dpInfoHtml()}</div>
    </div>
    <div class="dpname">${name?`<b>${esc(name)}</b> · ${esc(DP.cond)} ${ex?`<span class="pill">в каталоге · розница ${money(ex.price)}</span>`:'<span class="pill info">создастся карточка</span>'}`:'<span class="muted">Выберите модель, память и цвет</span>'}</div>
    ${(DP.pendingCodes||[]).length?`<p class="pill info">В очереди из вставленного списка ещё ${DP.pendingCodes.length} IMEI — применятся к этой модели</p>`:""}
    ${DP.count?`<p class="hint ok">Добавлено в приёмку: ${DP.count} шт. Сканируйте следующий IMEI или нажмите «Готово».</p>`:""}
    <div class="acts"><button type="button" class="btn" data-act="dpDone">Готово</button><button type="button" class="btn pri" data-act="dpAdd">Добавить в приёмку</button></div>`;

  if($("#scrim").hidden)App.openModal(html,{wide:true});
  else{$("#modal").className="modal wide";$("#modal").innerHTML=html}

  const ms=$("#dpModel");if(ms)ms.onchange=()=>{DP.modelId=ms.value;DP.mem="";DP.color="";DP.opts={};drawDP()};
  const bindInp=(id,k,re)=>{const el=$("#"+id);if(el)el.oninput=()=>{DP[k]=el.value;if(re)drawDP()}};
  bindInp("dpBatt","battery");bindInp("dpCode","code");
  const dc=$("#dpCost"),dpr=$("#dpPrice");DP.ex=!!ex;
  if(dc){
    dc.oninput=()=>{
      dc.removeAttribute("aria-invalid");dc.classList.remove("inv");
      DP.cost=dc.value;
      if(!DP.priceManual&&!DP.ex&&DP.cond==="Новый"&&dpr){
        const s=sugg(num(DP.cost));if(s){DP.price=String(s);dpr.value=DP.price}
      }
    };
    dc.onkeydown=e=>{
      if(e.key==="-"){e.preventDefault();return}
      if(e.key!=="Enter")return;
      e.preventDefault();
      if(String(DP.code||"").trim())ACT.dpAdd(null,$("[data-act=dpAdd]"));
      else{const c2=$("#dpCode");if(c2)c2.focus()}
    };
  }
  if(dpr)dpr.oninput=()=>{DP.price=dpr.value;DP.priceManual=!!dpr.value};
  const cs=$("#dpCond");if(cs)cs.onchange=()=>{DP.cond=cs.value;drawDP()};
  const cf=$("#dpColorFree");if(cf)cf.onchange=()=>{DP.color=cf.value.trim();drawDP()};
  const pt=$("#dpPart");
  if(pt){
    pt.oninput=()=>{DP.part=App.normPart(pt.value);if(App.isPartNo(DP.part))dpIdentify(DP.part)};
    pt.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();const c2=$("#dpCode");if(c2)c2.focus()}};
  }
  const c=$("#dpCode");
  if(c){
    let tm=0;
    c.addEventListener("input",()=>{
      DP.code=c.value;clearTimeout(tm);
      const v=c.value.trim();
      if(App.looksLikeDeviceCode(v))tm=setTimeout(()=>dpIdentify(v),250);
      else{DP.info=null;const b=$("#dpInfo");if(b)b.innerHTML=""}
    });
    c.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();clearTimeout(tm);dpIdentify(c.value.trim())}};
    c.addEventListener("paste",async e=>{
      const t=(e.clipboardData||window.clipboardData).getData("text"),codes=splitCodes(t);
      if(codes.length<2)return;
      e.preventDefault();
      const m=dpModel();if(!m)return App.toast("Выберите модель");
      if(m.memories.length&&!DP.mem)return App.toast("Выберите память");
      if(!DP.color&&m.colors.length)return App.toast("Выберите цвет");
      const before=DP.count;
      for(const code of codes){DP.code=code;await ACT.dpAdd(null,null)}
      App.toast("Добавлено "+(DP.count-before)+" из "+codes.length+(DP.count-before<codes.length?" — остальные уже в приёмке или на складе":""));
    });
    setTimeout(()=>{const need=m&&((m.memories.length&&!DP.mem)||(m.colors.length&&!DP.color));if(!need)c.focus()},0);
  }
}

ACT.dpFillCost=v=>{if(!DP)return;DP.cost=String(num(v));drawDP()};
ACT.dpFillPrice=v=>{if(!DP)return;DP.price=String(num(v));DP.priceManual=true;drawDP()};
ACT.dpFamily=f=>{DP.family=f;DP.modelId=(App.models(f)[0]||{}).id||"";DP.mem="";DP.color="";DP.opts={};drawDP()};
ACT.dpSet=v=>{const [k,val]=v.split(/\|(.*)/s);if(k.startsWith("opt:")){const o=k.slice(4);DP.opts[o]=DP.opts[o]===val?"":val}else DP[k]=DP[k]===val?"":val;drawDP()};
ACT.dpDone=()=>{App.closeModal();App.render();setTimeout(()=>focus("#rcvQ"),0)};

ACT.dpAdd=async(_,btn)=>{
  const m=dpModel();if(!m)return App.toast("Выберите модель");
  if(m.memories.length&&!DP.mem)return App.toast("Выберите память");
  if(!DP.color&&m.colors.length)return App.toast("Выберите цвет");
  const code=String(DP.code||"").trim();if(!code)return App.toast("Отсканируйте IMEI или серийный номер");
  if(!App.battOk(DP.battery))return App.toast("Ёмкость АКБ — число от 0 до 100 %");
  const dc=$("#dpCost");if(dc){dc.removeAttribute("aria-invalid");dc.classList.remove("inv")}
  if(DP.cost!==""&&DP.cost!=null&&Number(DP.cost)<0){
    if(dc){dc.setAttribute("aria-invalid","true");dc.classList.add("inv");dc.focus()}
    return App.toast("Закупка не может быть меньше нуля");
  }
  if(btn&&btn.disabled)return;if(btn)btn.disabled=true;
  try{
    const name=dpName();
    let p=S.products.find(x=>!x.archived&&x.name===name&&x.condition===DP.cond);
    if(!p){
      const cat=DP.cond!=="Новый"?await App.usedCategory(m.family):await App.familyCategory(m.family);
      const row=await App.api.insert("products",{
        name,category_id:cat,brand:"Apple",model:m.name,memory:DP.mem||null,color:DP.color||null,condition:DP.cond,
        attrs:Object.fromEntries(Object.entries(DP.opts).filter(([,v])=>v)),catalog_id:m.id,track_serial:true,
        price:DP.cond==="Новый"&&(App.can("price")||App.can("receive"))?num(DP.price):0
      });
      await App.reload(["products"]);p=P(row.id);
    }else if(!p.trackSerial){
      if(btn)btn.disabled=false;
      return App.toast("Товар «"+name+"» ведётся без IMEI — включите учёт по IMEI в карточке");
    }
    const queue=[code,...(DP.pendingCodes||[])];
    DP.pendingCodes=[];
    let addedHere=0;
    for(const oneCode of queue){
      const extra={condition:DP.cond,battery_health:DP.battery||""};
      if(DP.part)extra.part_no=DP.part;
      if(DP.cond!=="Новый"&&document.getElementById("dpu_body")){
        const r=App.readUsed("dpu_");extra.attrs=r.attrs;if(r.kit)extra.kit=r.kit;
        const w=App.usedWarn(r.attrs);if(w)App.toast(w);
      }
      if(DP.cond!=="Новый"&&DP.price)extra.price=DP.price;
      if(addUnit(p,oneCode,extra))addedHere++;
    }
    if(!addedHere){if(btn)btn.disabled=false;return}
    App.ui.rcvTab="work";
    const i=ensureLine(p);
    if(DP.cost)R.lines[i].cost=DP.cost;
    if(DP.cond==="Новый"&&DP.price)R.lines[i].price=DP.price;
    save();
    DP.count+=addedHere;DP.code="";DP.info=null;DP.battery="";DP.ua={};
    if(DP.cond!=="Новый")DP.price="";
    drawDP();
    App.toast(addedHere>1?`Добавлено устройств: ${addedHere}`:"Добавлено: "+code);
  }catch(e){if(btn)btn.disabled=false;App.toast(e.message)}
};
document.addEventListener("dragover",e=>{if(App.ui.view==="receive"&&$("#scrim").hidden&&e.dataTransfer&&[...(e.dataTransfer.types||[])].includes("Files"))e.preventDefault()});
document.addEventListener("drop",e=>{if(App.ui.view==="receive"&&$("#scrim").hidden&&e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0]&&ACT.rcvScanDoc){e.preventDefault();ACT.rcvScanDoc(null,null,e.dataTransfer.files[0])}});
})();
