/* One customer visit, from the first scan to a posted receipt. */
"use strict";
(function(){
  const W=App.station,{esc,ACT}=App,{button,field,money}=W;
  const fresh=()=>({customer:null,lines:[],step:"catalog"});
  let draft=fresh(),scope="",query="",category="",offset=0,timer,searchEpoch=0;
  const restore=()=>{
    const key=W.key("draft");if(key===scope)return;
    scope=key;draft=fresh();query="";category="";offset=0;
    try{const saved=JSON.parse(sessionStorage.getItem(key));if(saved&&Array.isArray(saved.lines))draft=saved}catch{}
  };
  const save=()=>{sessionStorage.setItem(scope,JSON.stringify(draft));App.schedule()};
  const rounded=n=>Math.round((n+Number.EPSILON)*100)/100;
  const lineSum=l=>rounded(l.price*(l.qty||1)-(l.payload.discountRub||0));
  const total=()=>rounded(draft.lines.reduce((sum,l)=>sum+lineSum(l),0));
  const locked=()=>!!W.pending();
  function add(line,customer=null){
    if(locked())throw Error("Дождитесь результата отправленного чека");
    if(customer&&draft.customer&&customer.id!==draft.customer.id)throw Error("Позиции относятся к разным клиентам");
    const old=draft.lines.find(l=>l.key===line.key);
    if(old){
      if(!line.bulk)throw Error("Позиция уже есть в чеке");
      if(old.qty+1>line.available)throw Error("Свободный остаток исчерпан");
      old.qty++;
    }else draft.lines.push({...line,qty:1});
    if(customer)draft.customer=customer;
    save();App.toast("Добавлено в чек");
  }
  const pickRows=()=>W.data("catalog",{q:query,category,offset});
  function addVariant(v,code=""){
    if(!v)throw Error("Товар не найден");
    if(v.awaitingApproval)throw Error("Товар ожидает подтверждения управляющего");
    if(v.tracking==="SERIALIZED"&&!code)return ACT.wfPickUnit(v.id);
    if(v.available!==null&&Number(v.available)<=0)throw Error("Нет свободного остатка");
    add({key:code||v.id,name:v.name,price:Number(v.retailPrice),bulk:v.tracking!=="SERIALIZED",available:v.available??Number.MAX_SAFE_INTEGER,
      payload:{kind:"SALE_ITEM",variantId:v.id,expectedPriceRub:Number(v.retailPrice),...(code?{code}:{})}});
  }
  ACT.wfAdd=async id=>{
    const hit=pickRows().value?.find(v=>v.id===id)||(await W.read("catalog",{id}))[0];return addVariant(hit);
  };
  ACT.wfPickUnit=async id=>{
    const units=await W.read("units",{id});
    const sellable=units.filter(u=>u.warehouse==="SHOWROOM"&&["IN_STOCK_NEW","IN_STOCK_USED","OPEN_BOX"].includes(u.state));
    W.drawer("Выбор экземпляра",field("IMEI или серийный номер",'<input id="wfUnitCode" autocomplete="off">')+button("Добавить по коду","wfUnitTyped",id)+
      sellable.slice(0,50).map(u=>button(u.code+" · "+W.stateLabel[u.state],"wfUnitChoice",id+"|"+u.code)).join("")+
      (!sellable.length?'<p class="muted">На этой странице нет свободных экземпляров. Можно отсканировать код устройства.</p>':""));
  };
  async function selectUnit(id,code){
    const hit=await W.lookup(code);
    if(!hit?.result?.canSell||hit.result.variantId!==id)throw Error("Этот экземпляр недоступен или относится к другой модели");
    await selectScanned(id,code,hit.result.serialId);App.closeModal();
  }
  ACT.wfUnitTyped=id=>selectUnit(id,document.querySelector("#wfUnitCode").value.trim());
  ACT.wfUnitChoice=value=>{const i=value.indexOf("|");return selectUnit(value.slice(0,i),value.slice(i+1))};
  async function attachDocument(type,result,number,{goToPos=false}={}){
    const store=W.store();
    const navigate=()=>{if(goToPos&&App.ui.view!=="pos")location.hash="pos"};
    if(type==="order"&&result.kind==="PREORDER"){
      const state=await W.call("icase_preorder_status",{p_store:store,p_order:result.orderId});
      if(store!==W.store())return;
      if(state.managed&&!state.held.ready)throw Error("Нет действующего резерва. Откройте карточку предзаказа и обновите резерв");
      if(state.managed&&state.active)result={...result,dueRub:state.due};
    }
    if(type==="repair"&&!result.ready)throw Error("Ремонт ещё не готов к выдаче");
    if(type==="order"&&!["READY","RESERVED"].includes(result.state))throw Error("Заказ ещё не готов к выдаче");
    const client=result.customerId?await W.read("customer",{id:result.customerId}):null;
    if(store!==W.store())return;
    const id=type==="repair"?result.repairId:result.orderId;
    const row={key:id,name:(type==="repair"?"Ремонт ":"Заказ ")+number,price:Number(result.dueRub),payload:type==="repair"?{kind:"REPAIR_PAYOUT",repairId:id}:{kind:result.kind==="WEB"?"SITE_ORDER_COMPLETE":"PREORDER_COMPLETE",orderId:id}};
    if(type==="order"){
      const details=await W.read("order",{id});const scans=details.lines.filter(l=>l.scan);
      if(store!==W.store())return;
      if(scans.length){
        W.drawer("Сверка экземпляров",'<form id="wfOrderScan">'+scans.map((l,i)=>field(l.name+" · экземпляр "+(i+1),`<input required autocomplete="off" name="${esc(l.id)}">`)+button("Сканировать","wfIssueOrderScan",l.id)).join("")+'<p data-error role="alert"></p><button class="btn pri" type="submit">Добавить заказ в чек</button></form>');
        W.form(document.querySelector("#wfOrderScan"),data=>{if(store!==W.store())throw Error("Точка изменилась. Откройте выдачу заново");row.payload.scans=Object.fromEntries(data);add(row,client);App.closeModal();navigate()});return;
      }
    }
    add(row,client);
    if(goToPos){App.closeModal();navigate()}
  }
  ACT.wfIssuePreorder=async number=>{
    const store=W.store(),hit=await W.lookup(number);
    if(store!==W.store())return;
    if(hit?.kind!=="order"||hit.result?.kind!=="PREORDER")throw Error("Предзаказ не найден на этой точке");
    restore();await attachDocument("order",hit.result,number,{goToPos:true});
  };
  ACT.wfIssueRepair=async number=>{
    const store=W.store(),hit=await W.lookup(number);
    if(store!==W.store())return;
    if(hit?.kind!=="repair"||!hit.result)throw Error("Ремонт не найден на этой точке");
    restore();await attachDocument("repair",hit.result,number,{goToPos:true});
  };
  ACT.wfIssueOrderScan=name=>App.scan({title:"Сверка экземпляра перед выдачей",onCode:code=>{
    const input=document.getElementById("wfOrderScan")?.elements.namedItem(name);if(input)input.value=code;
    return false;
  }});
  // Try the text exactly as entered first. Only retry an unmatched scanner code on the physical EN layout.
  const ru="ёйцукенгшщзхъфывапролджэячсмитьбю",en="`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
  const latin=text=>Array.from(text,c=>{const i=ru.indexOf(c.toLowerCase());return i<0?c:(c!==c.toLowerCase()?en[i].toUpperCase():en[i])}).join("");
  function matched(hit){return hit&&hit.kind!=="invalidImei"&&(Array.isArray(hit.result)?hit.result.length>0:!!hit.result)}
  async function chooseCode(raw){
    clearTimeout(timer);let code=raw.trim();if(!code)return;
    const epoch=++searchEpoch;let hit=await W.lookup(code);
    if(!matched(hit)&&/[а-яё]/i.test(code)&&!code.includes(" ")){const alt=latin(code);const fallback=await W.lookup(alt);if(matched(fallback)){hit=fallback;code=alt}}
    if(epoch!==searchEpoch||App.ui.view!=="pos")return;
    if(hit?.kind==="invalidImei")throw Error("Проверьте контрольную цифру IMEI");
    if(!matched(hit))throw Error("По этому коду ничего не найдено");
    const r=hit.result;
    if(hit.kind==="serial"){
      if(!r.canSell)throw Error([W.stateLabel[r.state]||r.state,r.store].filter(Boolean).join(" · "));
      await selectScanned(r.variantId,code,r.serialId);
    }else if(hit.kind==="repair"||hit.kind==="order")await attachDocument(hit.kind,r,code);
    else if(hit.kind==="customer"){const c=await W.read("clientContext",{id:r.customerId});await setClient(c);W.clientDrawer(c,button("Сменить клиента","wfFindCustomer"));}
    else if(r.length===1){const v=(await W.read("catalog",{id:r[0].id}))[0];await addVariant(v)}
    else{query=code;offset=0;App.schedule();return}
    query="";offset=0;App.schedule();
  }
  async function selectScanned(id,code,serialId){
    const [catalog,unit]=await Promise.all([W.read("catalog",{id}),W.read("unit",{id:serialId})]);
    addVariant({...catalog[0],retailPrice:unit.price},code.toUpperCase());
  }
  async function setClient(client){
    if(!client)throw Error("Клиент с таким телефоном не найден");
    if(locked())throw Error("Чек уже отправлен");
    if(draft.lines.some(l=>l.payload.kind!=="SALE_ITEM")&&draft.customer?.id!==client.id)throw Error("Сначала уберите из чека документы другого клиента");
    draft.customer=client;save();
  }
  ACT.wfCustomer=async()=>{
    if(!draft.customer)return ACT.wfFindCustomer();
    const store=W.store(),c=await W.read("clientContext",{id:draft.customer.id});
    if(store===W.store()&&c)W.clientDrawer(c,button("Сменить клиента","wfFindCustomer"));
  };
  ACT.wfFindCustomer=()=>W.chooseClient({action:"Привязать к чеку",onPick:async c=>{await setClient(c);App.closeModal()}});
  ACT.wfStep=v=>{draft.step=v;save()};
  ACT.wfRemove=i=>{if(locked())return;draft.lines.splice(Number(i),1);save()};
  ACT.wfLine=i=>{
    const row=draft.lines[Number(i)];if(!row||locked())return;
    W.drawer(row.name,`<form id="wfLineForm">${row.bulk?field("Количество",`<input required name="qty" type="number" min="1" max="${row.available}" value="${row.qty}">`):""}
      ${field("Исполнитель",`<select name="executor">${W.options([["","По документу"],...W.context.staff.map(s=>[s.id,s.name])],row.payload.executorId||"")}</select>`)}
      ${row.payload.kind==="SALE_ITEM"?field("Скидка на строку, ₽",`<input name="discount" type="number" value="${row.payload.discountRub||0}" min="0" step="0.01">`):""}
      ${field("Комментарий",`<input name="comment" value="${esc(row.payload.comment||"")}" maxlength="400">`)}<p data-error role="alert"></p><button type="submit" class="btn pri">Сохранить</button></form>${row.payload.kind==="SALE_ITEM"&&row.payload.discountRub>0?button(currentRequest(row)?.submitted?"Проверить согласование":"Согласовать сохранённую скидку","wfRequestDiscount",i):""}`);
    W.form(document.querySelector("#wfLineForm"),data=>{
      const qty=Number(data.get("qty")||1),discount=Number(data.get("discount")||0);
      if(discount>row.price*qty&&row.payload.kind==="SALE_ITEM")throw Error("Скидка больше суммы строки");
      row.qty=qty;if(row.payload.kind==="SALE_ITEM")row.payload.discountRub=discount;
      if(data.get("executor"))row.payload.executorId=data.get("executor");else delete row.payload.executorId;
      row.payload.comment=data.get("comment");save();App.closeModal();
    });
  };

  const saleLine=l=>({...l.payload,qty:l.qty});
  const approvalSignature=l=>JSON.stringify([draft.customer?.id||null,saleLine(l)]);
  const currentRequest=l=>l.discountRequest?.signature===approvalSignature(l)?l.discountRequest:null;
  async function confirmationFor(l){
    const ticket=currentRequest(l);
    if(!ticket)return null;
    const state=await W.call("icase_telegram_approval_status",{p_request:ticket.id});
    if(!state?.approvalId){
      if(state?.status==="REJECTED")throw Error("Управляющий отклонил скидку");
      if(state?.status==="EXPIRED")throw Error("Согласование скидки истекло");
      if(state?.notification==="FAILED")throw Error("Бот не смог отправить заявку");
      if(state?.notification==="UNKNOWN")throw Error("Статус доставки неизвестен. Проверьте заявку у управляющего");
      throw Error("Дождитесь согласования скидки");
    }
    return state.approvalId;
  }
  ACT.wfRequestDiscount=async i=>{
    const row=draft.lines[Number(i)];
    if(!row||locked()||!W.writable()||row.payload.kind!=="SALE_ITEM"||!(row.payload.discountRub>0))return;
    const point=W.store(), signature=approvalSignature(row), prior=currentRequest(row);
    if(prior?.submitted){
      try{await confirmationFor(row);return App.toast("Скидка согласована")}
      catch(error){if(!/истекло|отклонил|не смог отправить/.test(error.message))return App.toast(error.message)}
    }
    const managers=await W.call("icase_telegram_discount_managers",{p_store:point});
    if(!managers.length)return App.toast("На точке нет управляющего с подключённым Telegram");
    if(W.store()!==point||!draft.lines.includes(row)||approvalSignature(row)!==signature)return;
    W.drawer("Согласовать скидку",'<form id="wfDiscountApproval">'+
      field("Управляющий",`<select name="manager" required>${W.options(managers.map(m=>[m.id,m.name]),prior?.manager||"")}</select>`)+
      '<p data-error role="alert"></p><button class="btn pri" type="submit">Отправить заявку</button></form>');
    W.form(document.querySelector("#wfDiscountApproval"),async data=>{
      if(W.store()!==point||!draft.lines.includes(row)||approvalSignature(row)!==signature)throw Error("Параметры чека изменились");
      const manager=data.get("manager");
      const ticket=prior&&!prior.submitted&&prior.manager===manager?prior:{id:crypto.randomUUID(),manager,signature};
      row.discountRequest=ticket;save();
      await W.call("icase_request_telegram_discount",{p_store:point,p_manager:manager,p_request:ticket.id,
        p_line:saleLine(row),p_customer:draft.customer?.id||null});
      ticket.submitted=true;save();App.closeModal();App.toast("Заявка поставлена в очередь Telegram");
    });
  };
  const tenderNames={CASH:"Наличные",ACQUIRING:"Терминал",SBP:"СБП / QR",TRANSFER:"Перевод",BONUS:"Бонусы",CREDIT:"В долг"};
  const walletKind={CASH:"KKT_CASH",ACQUIRING:"ACQUIRING",SBP:"SBP",TRANSFER:"BANK_ACCOUNT"};
  async function finish(body){
    const receipt=await W.postReceipt(body);draft=fresh();save();W.refresh();App.closeModal();
    W.drawer("Чек "+receipt.number,`<div class="wf-total"><span>${receipt.totalRub<0?"Выдано клиенту":"К оплате"}</span><strong>${money(Math.abs(receipt.totalRub))}</strong></div><p role="status">Чек проведён</p>${button("Товарный чек 80 мм","wfPrintReceipt",receipt.receiptId)}${button("Следующая продажа","close","","pri")}`);
  }
  ACT.wfRetryReceipt=async()=>{try{await finish(null)}catch(e){App.toast(e.message);App.schedule()}};
  ACT.wfPay=mode=>{
    restore();if(locked())return ACT.wfRetryReceipt();
    if(!draft.lines.length)return;if(!W.writable())return App.toast("Точка открыта для просмотра до сверки учёта");
    if(!W.context.shift)return App.toast("Для проведения нужна открытая смена");
    const due=total(),wallets=W.context.wallets;
    const methods=Object.keys(tenderNames).filter(m=>(m==="BONUS"||m==="CREDIT")?due>0&&draft.customer:wallets.some(w=>w.kind===walletKind[m]));
    const selected=due===0?null:({cash:"CASH",card:"ACQUIRING",sbp:"SBP"}[mode]||null);
    if(selected&&!methods.includes(selected))return App.toast("Для этого способа нет кошелька на точке");
    W.drawer(due<0?"Выплата клиенту":due===0?"Чек без доплаты":"Оплата чека",`<form id="wfTender"><div class="wf-total"><span>Итого</span><strong>${money(Math.abs(due))}</strong></div>
     ${due===0?'<p>Доплата не требуется.</p>':methods.filter(m=>!selected||m===selected).map(m=>`<div class="wf-tender">${field(tenderNames[m],`<input type="number" name="${m}" min="0" max="${Math.abs(due)}" step=".01" value="${m===selected?Math.abs(due):""}" inputmode="decimal">`)}
     ${walletKind[m]?field("Кошелёк",`<select name="wallet_${m}">${W.options(wallets.filter(w=>w.kind===walletKind[m]).map(w=>[w.id,w.name]),"")}</select>`):""}</div>`).join("")}
     <p data-error role="alert"></p><button class="btn pri" type="submit">${due<0?"Провести выплату":due===0?"Провести без доплаты":"Провести чек"}</button></form>`);
    W.form(document.querySelector("#wfTender"),async data=>{
      const payments=methods.map(method=>({method,amount:rounded(Number(data.get(method)||0)*Math.sign(due)),...(data.get("wallet_"+method)?{walletId:data.get("wallet_"+method)}:{})})).filter(p=>p.amount);
      if(Math.round(payments.reduce((s,p)=>s+p.amount,0)*100)!==Math.round(due*100))throw Error("Распределите сумму до копейки");
      const checkDraft=draft, customerId=draft.customer?.id||null;
      const signatures=draft.lines.map(approvalSignature);
      const lines=await Promise.all(draft.lines.map(async l=>{
        if(l.payload.kind!=="SALE_ITEM")return {...l.payload};
        const line=saleLine(l), approvalId=await confirmationFor(l);
        return approvalId?{...line,approvalId}:line;
      }));
      if(draft!==checkDraft||customerId!==(draft.customer?.id||null)||JSON.stringify(signatures)!==JSON.stringify(draft.lines.map(approvalSignature)))throw Error("Чек изменился, откройте оплату снова");
      const body={customerId,lines,payments};
      try{await finish(body)}catch(e){if(locked()){App.closeModal();App.schedule();App.toast("Результат не получен. Повторите запрос с тем же номером операции.");return}throw e}
    });
  };
  ACT.wfCategory=v=>{category=v;offset=0;App.schedule()};
  ACT.wfCatalogPage=v=>{offset=Number(v);App.schedule()};
  ACT.wfCamera=()=>App.scan({title:"Штрихкод или IMEI",onCode:code=>{chooseCode(code).catch(e=>App.toast(e.message));return false}});
  ACT.wfFocusSearch=()=>{draft.step="catalog";save();requestAnimationFrame(()=>document.querySelector("#wfScan")?.focus())};
  W.addTrade=data=>add({key:"trade:"+data.code,name:data.name,price:-data.price,payload:data.payload});
  W.posCustomer=()=>draft.customer;
  const parked=()=>JSON.parse(localStorage.getItem(W.key("parked"))||"[]");
  ACT.wfPark=()=>{
    if(locked())throw Error("Сначала получите результат оплаты");if(!draft.lines.length)return;
    const list=parked();list.push({id:crypto.randomUUID(),at:new Date().toISOString(),draft});
    localStorage.setItem(W.key("parked"),JSON.stringify(list));draft=fresh();save();App.toast("Чек отложен");
  };
  ACT.wfParked=()=>W.drawer("Отложенные чеки",parked().map(p=>button((p.draft.customer?.name||"Без клиента")+" · "+p.draft.lines.length+" поз.","wfRestore",p.id)).join("")||W.empty("Отложенных чеков нет"));
  ACT.wfRestore=id=>{
    if(locked())throw Error("Дождитесь результата текущего чека");if(draft.lines.length)ACT.wfPark();
    const all=parked(),item=all.find(p=>p.id===id);if(!item)return;
    draft=item.draft;save();localStorage.setItem(W.key("parked"),JSON.stringify(all.filter(p=>p.id!==id)));App.closeModal();
  };
  ACT.wfReady=async()=>{
    const rows=await W.read("ready");
    W.drawer("Готовы к выдаче",rows.map(r=>button(r.number,"wfChooseReady",r.number)).join("")||W.empty("Готовых к выдаче документов нет"));
  };
  ACT.wfChooseReady=n=>{App.closeModal();return chooseCode(n)};
  const closeKey=()=>W.key("counted-shift-close");
  const pendingClose=()=>{try{return JSON.parse(localStorage.getItem(closeKey())||"null")}catch{return null}};
  let closingShift=false;
  async function sendShiftClose(body){
    const store=W.store(),key=closeKey();
    if(closingShift)throw Error("Закрытие смены уже выполняется");
    let entry=pendingClose();
    if(entry&&body&&JSON.stringify(body)!==JSON.stringify(entry.body))
      throw Error("Сначала проверьте результат предыдущего закрытия смены");
    if(!entry){
      if(!body)throw Error("Нет незавершённого закрытия смены");
      entry={request:crypto.randomUUID(),body};
      try{localStorage.setItem(key,JSON.stringify(entry))}catch{throw Error("Не удалось сохранить номер операции")}
    }
    closingShift=true;
    let result;
    try{
      result=await W.call("icase_shift_close_counted",{p_store:store,p:entry.body,p_request:entry.request});
      localStorage.removeItem(key);
    }catch(e){if(e.uncertain===false)localStorage.removeItem(key);throw e}
    finally{closingShift=false}
    if(store!==W.store())return;
    App.closeModal();App.toast(Number(result.difference)===0?"Смена закрыта · остаток сошёлся":"Смена закрыта · расхождение "+money(result.difference));
    const context=await W.read("context");if(store===W.store()){W.context=context;W.refresh()}
  }
  ACT.wfShift=async()=>{
    if(pendingClose())return sendShiftClose();
    restore();const activeShift=W.context.shift,closing=!!activeShift,store=W.store();
    if(closing&&(draft.lines.length||locked()))throw Error("Завершите или отложите открытый чек");
    const account=closing?await W.call("icase_shift_cash_snapshot",{p_store:store}):null;
    if(store!==W.store()||App.ui.view!=="pos"||W.context?.shift!==activeShift)return;
    const expected=account?.expected,hasCash=closing&&expected!=null;
    W.drawer(closing?"Закрыть смену":"Открыть смену",'<form id="wfShiftForm"'+(closing?' class="wf-shift-close"':'')+'>'+
      (hasCash?`<dl class="wf-shift-summary"><div class="wf-shift-expected"><dt>Наличные по учёту</dt><dd>${money(expected)}</dd></div></dl>`+
        '<p class="wf-shift-note">Пересчитайте наличные по всем активным рублёвым кассам точки.</p>'+
        field("Фактически в кассе, ₽",'<input name="counted" type="number" min="0" max="999999999999.99" step=".01" inputmode="decimal" required>')+
        '<output id="wfCashDifference" aria-live="polite"></output><div id="wfCashReason" hidden>'+
        field("Причина расхождения",'<textarea name="reason" maxlength="500" rows="2"></textarea>')+'</div>':
        closing?"<p>Активного счёта наличных нет. Смена будет закрыта без пересчёта кассы.</p>":
        field("Наличные при открытии, ₽",'<input name="cash" type="number" required min="0" step=".01" value="0">'))+
      '<p data-error role="alert"></p><button type="submit" class="btn pri">'+
      (closing?hasCash?"Закрыть со сверкой":"Закрыть без сверки":"Открыть смену")+'</button></form>');
    const form=document.querySelector("#wfShiftForm"),req=crypto.randomUUID();
    if(hasCash){
      const input=form.elements.counted,reason=form.elements.reason,box=form.querySelector("#wfCashReason"),output=form.querySelector("#wfCashDifference");
      input.oninput=()=>{
        const cents=Number.isFinite(input.valueAsNumber)&&input.validity.valid?Math.round(input.valueAsNumber*100)-Math.round(Number(expected)*100):null;
        const differs=cents!==null&&cents!==0;
        box.hidden=!differs;reason.required=differs;output.dataset.variance=String(differs);
        output.textContent=cents===null?"":cents===0?"Наличные сошлись":(cents<0?"Недостача: ":"Излишек: ")+money(Math.abs(cents)/100);
      };
    }
    W.form(form,async data=>{
      if(store!==W.store()||W.context?.shift!==activeShift)throw Error("Точка или смена изменилась. Откройте форму заново");
      if(closing&&(draft.lines.length||locked()))throw Error("Завершите открытый чек");
      if(hasCash)return sendShiftClose({id:account.id,counted:form.elements.counted.valueAsNumber.toFixed(2),expected,reason:form.elements.reason.required?String(data.get("reason")||"").trim():""});
      await W.command(closing?"shift_close":"shift_open",closing?{id:account.id}:{openingCash:Number(data.get("cash")||0)},req);
      if(store!==W.store())return;
      W.context=await W.read("context");W.refresh();App.closeModal();
    });
  };
  function render(){
    restore();const pending=W.pending();const c=draft.customer;const rows=pickRows();
    const cart=draft.lines.map((l,i)=>`<div class="wf-line"><button class="wf-line-name" data-act="wfLine" data-id="${i}"><b>${esc(l.name)}</b><small>${esc(l.payload.code||"")}${l.qty>1?" · "+l.qty+" шт.":""}${l.payload.comment?" · "+esc(l.payload.comment):""}</small></button><strong>${money(lineSum(l))}</strong><button class="btn wf-icon" aria-label="Удалить позицию" data-act="wfRemove" data-id="${i}">×</button></div>`).join("");
    return `<div class="wf-screen wf-pos" data-step="${esc(draft.step)}"><nav class="wf-steps" aria-label="Шаг продажи">${[["catalog","Каталог"],["cart","Чек · "+draft.lines.length],["pay","Расчёт"]].map(([k,l])=>`<button class="btn" data-act="wfStep" data-id="${k}" aria-pressed="${k===draft.step}">${l}</button>`).join("")}</nav>
      <section class="wf-panel wf-catalog"><h2>Каталог</h2><div class="wf-search"><input id="wfScan" type="search" autocomplete="off" value="${esc(query)}" placeholder="Товар, IMEI, заказ или телефон" aria-label="Товар, IMEI, заказ или телефон"><button class="btn wf-icon" data-act="wfCamera" aria-label="Открыть камеру">${App.ico("scan")}</button></div>
      <nav class="wf-tabs wf-cash-actions" aria-label="Быстрые действия кассира">${button("Выдача","wfReady")}${button("Чеки","wfReceiptFinder")}${button("Отложенные","wfParked")}</nav>
      <nav class="wf-tabs" aria-label="Категории каталога">${[["","Все"],...W.context.categories.map(x=>[x,x])].map(([k,l])=>`<button class="btn" aria-pressed="${category===k}" data-act="wfCategory" data-id="${esc(k)}">${esc(l)}</button>`).join("")}</nav>
      <div class="wf-scroll">${W.content(rows,list=>{const quick=list.filter(v=>v.tracking==="SERVICE").slice(0,4);return (!query&&!category&&offset===0&&quick.length?`<div class="wf-quick" aria-label="Быстрые услуги">${quick.map(v=>button(v.name,"wfAdd",v.id)).join("")}</div>`:"")+ (list.length?list.slice(0,50).map(v=>`<button class="wf-item" data-act="wfAdd" data-id="${esc(v.id)}"><span><b>${esc(v.name)}</b><small>${v.tracking==="SERVICE"?"Услуга":W.fmt(v.available)+" шт."}</small></span><strong>${money(v.retailPrice)}</strong><i aria-hidden="true">+</i></button>`).join("")+W.paging(list,offset,"wfCatalogPage"):W.empty("Товары не найдены","wfClearSearch","Сбросить поиск"))})}</div></section>
      <section class="wf-panel wf-cart"><div class="wf-title"><h2>Чек</h2>${draft.lines.length?button("Отложить","wfPark"):""}${button("Trade-in","wfTrade","","wf-secondary")}</div><div class="wf-scroll">${cart||W.empty("В чеке пока нет позиций","wfFocusSearch","Выбрать товар")}</div></section>
      <section class="wf-panel wf-settlement"><h2>Клиент и расчёт</h2>${button(c?c.name:"Привязать клиента","wfCustomer")}${c?`<small>${esc(c.phone)} · ${W.fmt(c.bonusRub)} бонусов</small>`:""}
      <div class="wf-paybox"><div class="wf-total"><span>${total()<0?"К выдаче":"К оплате"}</span><strong>${money(Math.abs(total()))}</strong></div>
      ${pending?button("Проверить результат оплаты","wfRetryReceipt","","pri"):`<fieldset ${!draft.lines.length||!W.context.shift||!W.writable()||pendingClose()?"disabled":""}>${draft.lines.length&&total()===0?button("Провести без доплаты","wfPay","split","pri"):`${button("Наличные · F8","wfPay","cash","pri")}${button("Терминал · F9","wfPay","card")}${W.context.wallets.some(w=>w.kind==="SBP")?button("СБП · F10","wfPay","sbp"):""}${button("Другие способы и смешанная оплата","wfPay","split")}`}</fieldset>`}</div>
      ${!W.writable()?'<small>Просмотр до сверки учёта точки</small>':!W.context.shift?'<small>Смена закрыта</small>':""}</section></div>`;
  }
  ACT.wfClearSearch=()=>{query="";category="";offset=0;App.schedule()};
  W.wrap("pos",{render,actions:()=>button("Предзаказ","wfPreorderNew")+button(pendingClose()?"Проверить закрытие смены":W.context.shift?"Закрыть смену":"Открыть смену","wfShift"),after(){
    const input=document.querySelector("#wfScan");if(!input)return;
    input.addEventListener("input",()=>{++searchEpoch;query=input.value;offset=0;clearTimeout(timer);timer=setTimeout(()=>App.schedule(),180)});
    input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();chooseCode(input.value).catch(err=>App.toast(err.message))}});
  }});
  const shortcuts={F2:ACT.wfFocusSearch,F4:ACT.wfFindCustomer,F8:()=>ACT.wfPay("cash"),F9:()=>ACT.wfPay("card"),F10:()=>ACT.wfPay("sbp")};
  document.addEventListener("keydown",e=>{
    const action=shortcuts[e.key];
    if(!action||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||!W.active()||
      App.ui.view!=="pos"||!document.querySelector("#scrim")?.hidden||document.querySelector(".camscrim"))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(!e.repeat)action();
  },true);
  const legacyScan=ACT.camScan;
  ACT.camScan=(id,...args)=>!id&&W.active()&&App.ui.view==="pos"&&document.querySelector("#scrim")?.hidden?ACT.wfCamera():legacyScan(id,...args);
})();
