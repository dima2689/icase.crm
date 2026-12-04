"use strict";
(function(){
  const W=App.station,{esc,ACT}=App,{button,field,money}=W;
  const full=()=>W.context?.receiving==="full";
  const empty=()=>({lines:[],invoice:"",comment:"",delivery:"",supplierId:"",invoiceTotalRub:"",destination:"SHOWROOM",query:"",chosen:null,request:null,purchase:null});
  let draft=empty(),scope="",epoch=0;
  const restore=()=>{
    const key=W.key("receive");if(scope===key)return;scope=key;draft=empty();++epoch;
    try{const d=JSON.parse(sessionStorage.getItem(key));if(d&&Array.isArray(d.lines))draft={...empty(),...d}}catch{}
  };
  const save=()=>sessionStorage.setItem(scope,JSON.stringify(draft));
  ACT.wfReceive=()=>{if(App.ui.view!=="receive")location.hash="receive";else App.render()};
  W.startPurchaseReceipt=d=>{
    restore();
    if(!full()||!W.writable())throw Error("Приёмка по заказу недоступна для вашей роли");
    if(draft.purchase?.id===d.id){App.closeModal();ACT.wfReceive();return}
    if(draft.request||draft.lines.length||draft.chosen||draft.purchase||draft.invoice||draft.comment||draft.supplierId||draft.delivery||draft.invoiceTotalRub||draft.destination!=="SHOWROOM")
      throw Error("Сначала завершите текущую приёмку");
    draft=empty();++epoch;draft.purchase={id:d.id,supplier:d.supplier,reference:d.reference,lines:d.lines.filter(l=>Number(l.remaining)>0)};
    draft.supplierId=d.supplierId;save();App.closeModal();ACT.wfReceive();
  };
  ACT.wfReceiveUnlink=()=>{
    if(draft.request||draft.lines.length||draft.chosen)return;
    ++epoch;draft.purchase=null;draft.supplierId="";save();App.render();
  };
  ACT.wfReceiveRefreshPurchase=async()=>{
    const current=draft,store=W.store();
    if(current.request||!current.purchase)return;
    const d=await W.read("purchaseDraft",{id:current.purchase.id});
    if(current!==draft||store!==W.store()||current.request)return;
    if(!["ORDERED","PARTIAL"].includes(d.state))throw Error("Заказ закрыт. Уберите позиции из текущей партии и выйдите из приёмки по заказу");
    current.purchase={id:d.id,supplier:d.supplier,reference:d.reference,lines:d.lines.filter(l=>Number(l.remaining)>0)};
    current.chosen=null;++epoch;save();App.render();
  };
  const ordered=id=>draft.purchase?.lines.find(l=>l.id===id);
  const milli=n=>Math.round(Number(n)*1000);
  const available=l=>Math.max(0,milli(l.remaining)-draft.lines.filter(x=>x.data.variantId===l.id).reduce((n,x)=>n+milli(x.data.qty),0))/1000;
  async function pick(v,code=""){
    if(!v)return;
    const store=W.store(),draftAtPick=draft,l=ordered(v.id);
    if(draft.purchase&&(!l||available(l)<=0))throw Error("Этой позиции нет среди ожидаемых товаров заказа");
    const values=l?{cost:l.unitRub}:await W.read("receivingDefaults",{id:v.id});
    if(store!==W.store()||draftAtPick!==draft)return;
    draft.chosen={...v,code,inputs:{...(l&&v.tracking!=="SERIALIZED"?{qty:available(l)}:{}),
      ...(values.cost==null?{}:{unitAmount:values.cost}),...(v.attributes?.regionSim?{regionSim:v.attributes.regionSim}:{}),...(v.attributes?.plug?{plug:v.attributes.plug}:{})}};
    draft.query="";save();App.render();
  }
  ACT.wfReceivePick=async id=>pick((await W.read("catalog",{id}))[0]);
  ACT.wfNewVariant=(barcode="",serial="",name="")=>{
    if(typeof serial!=="string"){serial="";name=""}
    if(draft.request)throw Error("Проверьте результат приёмки");
    if(draft.purchase)throw Error("В приёмку по заказу можно добавить только заказанный товар");
    W.drawer("Новый товар",'<form id="wfNewVariant">'+field("Название",`<input required name="name" value="${esc(name)}">`)+
      field("Тип учёта",'<select name="tracking"><option value="BATCH_FIFO">Количественный</option><option value="SERIALIZED">Серийный</option><option value="CONSUMABLE_SHEET">Расходник</option></select>')+
      field("Штрихкод",`<input name="barcode" value="${esc(barcode)}">`)+field("Категория",'<input name="category">')+field("Розничная цена, ₽",'<input required name="price" type="number" min="0" step=".01">')+
      '<p role="alert" data-error></p><button class="btn pri" type="submit">Создать и выбрать</button></form>');
    const req=crypto.randomUUID();if(serial){const t=document.querySelector("#wfNewVariant [name=tracking]");t.value="SERIALIZED";t.disabled=true}
    W.form(document.querySelector("#wfNewVariant"),async f=>{const v=await W.command("variant_create",{...Object.fromEntries(f),...(serial?{tracking:"SERIALIZED"}:{})},req);
      const [row]=await W.read("catalog",{id:v.id});App.closeModal();W.context=await W.read("context");W.refresh();await pick(row,serial)});
  };
  async function search(code,scan){
    const seq=++epoch,store=W.store();if(!code.trim())return;
    let rows=await W.read("catalog",{q:code});if(store!==W.store()||seq!==epoch||App.ui.view!=="receive")return;
    if(draft.purchase){
      rows=rows.filter(v=>ordered(v.id)&&available(ordered(v.id))>0);
      if(scan&&!rows.length){
        const serial=code.trim();
        if(/^\d{15}$/.test(serial)&&!App.luhnOk(serial))throw Error("Проверьте контрольную цифру IMEI");
        if(await W.read("registeredCode",{q:serial}))throw Error("Экземпляр с таким кодом уже зарегистрирован");
        if(store!==W.store()||seq!==epoch||App.ui.view!=="receive")return;
        const list=draft.purchase?.lines.filter(l=>available(l)>0)||[];
        const options=await Promise.all(list.map(async l=>(await W.read("catalog",{id:l.id}))[0]));
        if(store!==W.store()||seq!==epoch||App.ui.view!=="receive")return;
        const devices=options.filter(v=>v?.tracking==="SERIALIZED");
        if(devices.length===1)return pick(devices[0],serial);
        if(!devices.length)throw Error("Штрихкод не относится к открытым позициям заказа");
        W.drawer("Модель для серийного номера",devices.map(v=>button(v.name,"wfReceiveOrderedSerial",v.id)).join(""));
        const at=draft;
        ACT.wfReceiveOrderedSerial=async id=>{
          if(draft!==at)return;
          App.closeModal();return pick(devices.find(v=>v.id===id),serial);
        };return;
      }
    }
    if(scan){const exact=rows.filter(v=>v.sku===code||v.barcode===code);if(exact.length===1)return pick(exact[0])}
    if(scan&&rows.length===1)return pick(rows[0]);
    if(scan&&!rows.length&&/^\d{15}$/.test(code)){
      if(!App.luhnOk(code))throw Error("Проверьте контрольную цифру IMEI");
      const known=await W.read("registeredCode",{q:code});if(store!==W.store()||seq!==epoch)return;
      if(known)throw Error("Экземпляр с таким IMEI уже зарегистрирован");
      W.drawer("Модель устройства",'<form id="wfModelFind">'+field("IMEI",`<input readonly value="${esc(code)}">`)+field("Поиск модели",'<input required name="model">')+
        '<p data-error role="alert"></p><button class="btn pri" type="submit">Найти модель</button></form><div id="wfModelResults"></div>');
      W.form(document.querySelector("#wfModelFind"),async data=>{const list=await W.read("catalog",{q:data.get("model"),tracking:"SERIALIZED"});
        const result=document.querySelector("#wfModelResults");result.replaceChildren();for(const v of list.slice(0,50)){const b=document.createElement("button");b.className="btn";b.type="button";b.textContent=v.name;b.onclick=()=>{App.closeModal();pick(v,code).catch(e=>App.toast(e.message))};result.append(b)}
        if(!list.length){const b=document.createElement("button");b.className="btn";b.type="button";b.textContent="Создать серийную модель";b.onclick=()=>ACT.wfNewVariant("",code,data.get("model"));result.append(b)}});return;
    }
    if(scan&&!rows.length)return ACT.wfNewVariant(code);
    const out=document.querySelector("#wfReceiveResults");
    if(out)out.innerHTML=rows.length?rows.slice(0,12).map(v=>button(v.name,"wfReceivePick",v.id)).join(""):draft.purchase?W.empty("Товар не найден в заказе"):W.empty("Товар не найден","wfCreateFromSearch","Создать товар");
  }
  ACT.wfCreateFromSearch=()=>ACT.wfNewVariant(draft.query);
  ACT.wfReceiveScan=()=>App.scan({title:"Сканирование при приёмке",onCode:code=>{if(draft.chosen?.tracking==="SERIALIZED"){const i=document.getElementById("wfReceiveCode");i.value=code;i.dispatchEvent(new Event("input",{bubbles:true}))}else search(code,true).catch(e=>App.toast(e.message));return false}});
  ACT.wfReceiveRemove=i=>{if(draft.request)return;draft.lines.splice(Number(i),1);save();App.render()};
  ACT.wfReceiveChange=()=>{draft.chosen=null;save();App.render()};
  function editor(v){
    const serial=v.tracking==="SERIALIZED";
    return `<form id="wfReceivingLine" class="wf-panel"><div class="wf-title"><h2>${esc(v.name)}</h2>${button("Другой товар","wfReceiveChange")}</div>
      ${serial?field("IMEI / серийный номер",`<input id="wfReceiveCode" name="code" value="${esc(v.code||"")}" required autocomplete="off"><output></output>`)+button("Сканировать","wfReceiveScan")+field("Состояние",'<select name="condition"><option value="NEW">Новый</option><option value="USED">Б/у</option><option value="OPEN_BOX">Вскрыт</option></select>')+field("АКБ, %",'<input name="battery" min="0" max="100" type="number">'):field("Количество",`<input name="qty" type="number" step="${v.tracking==="CONSUMABLE_SHEET"?".001":"1"}" min="${v.tracking==="CONSUMABLE_SHEET"?".001":"1"}" ${ordered(v.id)?`max="${available(ordered(v.id))}"`:""} required value="1">`)}
      ${serial&&full()?field("Цена этого экземпляра, ₽",`<input name="unitRetail" type="number" min="0" step=".01" placeholder="${esc(v.retailPrice)}">`):""}
      ${serial?`<div class="wf-pair">${field("SIM",'<select name="regionSim"><option value="NA">Не указано</option><option value="ESIM">eSIM</option><option value="NANO_ESIM">nano-SIM + eSIM</option><option value="DUAL_NANO">Две nano-SIM</option></select>')}${field("Вилка",'<select name="plug"><option value="NA">Не указано</option><option>EU</option><option>UK</option><option>US</option></select>')}</div>`:""}
      ${full()?`<div class="wf-pair">${field("Закупка за единицу",'<input name="unitAmount" type="number" min="0" step=".000001" required>')}${field("Валюта",'<select name="currency"><option>RUB</option><option>USD</option><option>USDT</option></select>')}${field("Курс в рублях",'<input name="rate" type="number" min=".00000001" step="any" required value="1">')}</div>`:""}
      <p data-error role="alert"></p><button class="btn pri" type="submit">Добавить в партию</button></form>`;
  }
  async function post(){
    const current=draft,store=W.store(),key=scope;
    if(!current.request){current.request=crypto.randomUUID();save()}
    const receipt={invoice:current.invoice,comment:current.comment,deliveryRub:Number(current.delivery)||0,
      supplierId:current.supplierId||null,invoiceTotalRub:current.invoiceTotalRub===""?null:Number(current.invoiceTotalRub),
      destination:current.destination,lines:current.lines.map(l=>l.data)};
    const result=await (current.purchase?W.call("icase_procurement_fulfil",{p_store:store,p_action:"receive",
      p:{id:current.purchase.id,receipt},p_request:current.request}):W.command(full()?"receive":"seller_receive",receipt,current.request));
    if(draft===current)draft=empty();
    sessionStorage.setItem(key,JSON.stringify(empty()));W.refresh();
    if(store!==W.store())return;
    W.drawer("Партия принята",(full()?`<dl class="wf-dl"><dt>Закупка</dt><dd>${money(result.goodsRub)}</dd><dt>Доставка</dt><dd>${money(result.deliveryRub)}</dd></dl>`:"<p>Управляющему поставлена задача проверить закупочные цены.</p>")+
      (result.state?`<p>${result.state==="RECEIVED"?"Заказ получен полностью":"Остаток заказа ещё ожидается"}</p>`:"")+
      button("Распечатать ценники на всю партию","wfBatchLabels",result.documentId,"pri"));
  }
  W.wrap("receive",{render(){
    restore();if(W.context.receiving==="none")return W.empty("На этой точке приёмка для вашей роли отключена");
    return `<div class="wf-screen wf-receive"><section><div class="wf-panel"><h2>Накладная</h2><fieldset id="wfInvoice" ${draft.request?"disabled":""}>
    ${draft.purchase?`<p><b>${esc(draft.purchase.supplier)}</b>${draft.purchase.reference?" · № "+esc(draft.purchase.reference):""} · Торговый зал</p>
      ${!draft.request?button("Обновить остаток заказа","wfReceiveRefreshPurchase"):""}
      ${!draft.request&&!draft.lines.length&&!draft.chosen?button("Выйти из приёмки по заказу","wfReceiveUnlink"):""}`:`    <div class="wf-pair">${field("Склад приёмки",`<select name="destination">${W.options([["SHOWROOM","Торговый зал"],["SERVICE_PARTS","Запчасти"],["QUARANTINE_USED","Карантин"]],draft.destination)}</select>`)}
    ${field("Поставщик",`<select name="supplierId">${W.options([["","Не указан"],...W.context.suppliers.map(x=>[x.id,x.name])],draft.supplierId)}</select>`)}</div>`}
    <details class="wf-invoice-details" id="wfInvoiceDetails"><summary>Детали накладной</summary><div class="wf-invoice-fields">
    ${field("Номер / основание",`<input name="invoice" value="${esc(draft.invoice)}">`)}
    ${full()?`<div class="wf-pair">${field("Сумма по накладной, ₽",`<input name="invoiceTotalRub" min="0" type="number" step=".01" value="${esc(draft.invoiceTotalRub)}">`)}
    ${field("Доставка, ₽",`<input name="delivery" type="number" min="0" step=".01" value="${esc(draft.delivery)}">`)}</div>`:""}
    ${field("Комментарий",`<textarea name="comment" maxlength="500" rows="2">${esc(draft.comment)}</textarea>`)}</div></details></fieldset></div>
     ${draft.request?"":draft.chosen?editor(draft.chosen):`<div class="wf-panel"><h2>Добавить товар</h2><div class="wf-search"><input type="search" id="wfReceiveSearch" aria-label="Штрихкод или название" placeholder="Штрихкод или название" value="${esc(draft.query)}"><button class="btn" data-act="wfReceiveScan">Камера</button></div>${draft.purchase?draft.purchase.lines.filter(l=>available(l)>0).map(l=>button(l.name+" · осталось "+W.fmt(available(l)),"wfReceivePick",l.id)).join(""):button("Новый товар","wfNewVariant")}<div id="wfReceiveResults"></div></div>`}</section>
     <form class="wf-panel" id="wfReceivePost"><h2>Состав партии</h2>${draft.lines.length?draft.lines.map((l,i)=>`<div class="wf-item"><span><b>${esc(l.name)}</b><small>${esc(l.data.code||"")} · ${W.fmt(l.data.qty)} шт.</small></span>${full()?`<strong>${money(l.data.qty*l.data.unitAmount*l.data.rate)}</strong>`:""}${draft.request?"":button("Убрать","wfReceiveRemove",i)}</div>`).join(""):'<p class="muted">Добавьте первый товар в партию.</p>'}<p data-error role="alert"></p><button class="btn pri" type="submit" ${!draft.lines.length||!W.writable()?"disabled":""}>${draft.request?"Проверить результат приёмки":"Провести приёмку"}</button></form></div>`;
  },after(){
    const invoice=document.querySelector("#wfInvoice");if(!invoice)return;invoice.oninput=e=>{draft[e.target.name]=e.target.value;save()};
    const finder=document.querySelector("#wfReceiveSearch");let timer;
    if(finder){finder.oninput=()=>{draft.query=finder.value;save();clearTimeout(timer);const out=document.querySelector("#wfReceiveResults");if(out)out.innerHTML="";++epoch;if(draft.query)timer=setTimeout(()=>search(draft.query,false).catch(e=>App.toast(e.message)),180)};
      finder.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();clearTimeout(timer);search(finder.value,true).catch(err=>App.toast(err.message))}}}
    const form=document.querySelector("#wfReceivingLine");
    if(form){
      for(const el of form.elements){if(el.name&&draft.chosen.inputs?.[el.name]!=null)el.value=draft.chosen.inputs[el.name]}
      form.addEventListener("input",e=>{if(e.target.name){draft.chosen.inputs??={};draft.chosen.inputs[e.target.name]=e.target.value;save()}});
      if(form.elements.code)W.checkCode(form.elements.code);W.form(form,data=>{
      const v=draft.chosen,code=String(data.get("code")||"").trim().toUpperCase();
      if(code&&draft.lines.some(l=>l.data.code===code))throw Error("Экземпляр уже добавлен в партию");
      const amount=Number(data.get("unitAmount")),rate=Number(data.get("rate"));if(data.get("currency")==="RUB"&&rate!==1)throw Error("Для рублей курс равен 1");
      const qty=Number(data.get("qty")||1),l=ordered(v.id);
      if(draft.purchase&&(!l||milli(qty)>milli(available(l))))throw Error("Количество превышает остаток заказа");
      draft.lines.push({name:v.name,data:{variantId:v.id,qty,unitAmount:amount,rate,currency:data.get("currency"),...(code?{code,condition:data.get("condition"),regionSim:data.get("regionSim"),...(data.get("unitRetail")?{unitRetail:Number(data.get("unitRetail"))}:{}),plug:data.get("plug"),batteryHealth:data.get("battery")||null}:{})}});
      draft.chosen=null;save();App.render();
    })}
    W.form(document.querySelector("#wfReceivePost"),async()=>{const current=draft,key=scope;try{await post()}catch(e){if(e.uncertain===false)current.request=null;sessionStorage.setItem(key,JSON.stringify(current));throw e}});
  }});
})();
