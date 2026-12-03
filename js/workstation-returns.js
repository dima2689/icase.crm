/* Cash and split-tender retail returns. These forms record operations, not payments. */
"use strict";
(function(){
  const W=App.station,{esc,ACT}=App,{button,field,money}=W;
  const methods={CASH:"Наличные",ACQUIRING:"Терминал",SBP:"СБП",TRANSFER:"Перевод"};
  const label=x=>[methods[x.method],x.name].filter(Boolean).join(" · ");
  const finish=text=>'<p data-error role="alert"></p><button type="submit" class="btn pri">'+esc(text)+'</button>';
  const bucket=()=>App.sb.storage.from("icase-workflow-evidence");
  const state=(s,v,p)=>W.call("icase_retail_return_case",{p_store:s,p_view:v,p});
  const cmd=(s,a,p,request)=>W.call("icase_retail_return_case_command",{p_store:s,p_action:a,p,p_request:request});
  const pending=new Map();
  const formAlive=(store,node)=>W.store()===store&&node?.isConnected;
  const checkStore=store=>{if(store!==W.store())throw Error("Точка изменилась. Откройте заявку заново");};
  const confirmField=(name,text)=>'<label class="wf-check"><input type="checkbox" name="'+name+'" required> '+esc(text)+'</label>';
  const amountField=(title,name,max,value="")=>field(title,
    '<input name="'+esc(name)+'" type="number" min="0" step="0.01" inputmode="decimal" value="'+esc(value)+'"'+
    (max===null?' required':' max="'+esc(max)+'"')+'>');
  const backTo=id=>button("К исходному чеку","wfReceipt",id);
  const openAgain=id=>button("Обновить заявку","wfRetailCase",id);
  const history=d=>d.returns?.length?"<h3>Учтённые возвраты</h3>"+d.returns.map(x=>button(x.number+" · "+money(x.amount),"wfReceipt",x.id)).join(""):"";
  const selectCase=(id,store,d)=>{
    const shown=d.lines.length&&d.writable&&d.sources.length;
    const content=shown?'<form id="wfRetailCaseSelect"><p>Выберите принятый товар. Количественный товар должен быть пригоден для витрины.</p>'+
      d.lines.map(l=>'<fieldset class="wf-return-line"><legend>'+esc(l.name)+'</legend>'+
        field("Количество (доступно "+W.fmt(l.available)+")",'<input type="number" name="qty_'+esc(l.id)+'" value="0" min="0" max="'+esc(l.available)+'" step="1" inputmode="numeric">')+
        (l.scan?field("IMEI или серийный номер",'<input name="code_'+esc(l.id)+'" maxlength="100" autocomplete="off" spellcheck="false">')+
          button("Сканировать","wfRetailCaseScan",l.id):"")+'</fieldset>').join("")+finish("Рассчитать сумму")+"</form>":
        "<p>"+(!d.lines.length?"Все позиции уже возвращены.":!d.writable?"Для новой заявки нужна открытая смена.":"Исходные счета недоступны. Проверьте историю оплат и возвратов.")+"</p>";
    W.drawer("Возврат по чеку "+d.number,history(d)+content+backTo(id));
    if(!shown)return;
    const form=document.getElementById("wfRetailCaseSelect");
    W.form(form,async f=>{
      checkStore(store);
      const lines=d.lines.flatMap(l=>{
        const qty=Number(f.get("qty_"+l.id)),code=String(f.get("code_"+l.id)||"").trim();
        if(!qty)return [];
        if(l.scan&&!code)throw Error("Сверьте код устройства: "+l.name);
        return [{id:l.id,qty,...(code?{code}:{})}];
      });
      if(!lines.length)throw Error("Укажите количество хотя бы одной позиции");
      const quote=await state(store,"estimate",{id,lines});
      if(!quote?.sources?.length)throw Error("Исходные счета недоступны");
      if(formAlive(store,form))allocate(id,store,lines,quote);
    });
  };
  ACT.wfRetailCaseScan=id=>App.scan({title:"Код возвращаемого устройства",onCode:code=>{
    const input=document.getElementById("wfRetailCaseSelect")?.elements.namedItem("code_"+id);
    if(input)input.value=code;
    return false;
  }});
  function allocate(id,store,lines,quote){
    const one=quote.sources.length===1;
    W.drawer("Распределить возврат",'<p>Деньги ещё не возвращайте. Сначала создайте заявку и, если есть наличные, дождитесь согласования.</p>'+
      '<div class="wf-total"><span>Сумма по чеку</span><strong>'+money(quote.amount)+'</strong></div><form id="wfRetailCaseStart">'+
      quote.sources.map(x=>amountField(label(x)+" · доступно "+money(x.available),"wallet_"+x.walletId,x.available,one?quote.amount:"")).join("")+
      field("Причина возврата",'<textarea name="reason" maxlength="500" required></textarea>')+finish("Создать заявку")+"</form>"+
      button("Назад к товару","wfRetailCase",id)+backTo(id));
    let request, last="";
    const form=document.getElementById("wfRetailCaseStart");
    W.form(form,async f=>{
      checkStore(store);
      const allocation=quote.sources.flatMap(x=>{
        const amount=String(f.get("wallet_"+x.walletId)||"");
        return Number(amount)>0?[{walletId:x.walletId,amount}]:[];
      });
      if(allocation.reduce((n,x)=>n+Math.round(Number(x.amount)*100),0)!==Math.round(Number(quote.amount)*100)){
        throw Error("Суммы по счетам должны совпасть с суммой по чеку");
      }
      const body={id,lines,allocation,reason:String(f.get("reason")||"").trim()};
      if(JSON.stringify(body)!==last){last=JSON.stringify(body);request=crypto.randomUUID();}
      await cmd(store,"start",body,request);
      if(formAlive(store,form))await ACT.wfRetailCase(id);
    });
  }
  ACT.wfRetailCase=async id=>{
    const store=W.store(),user=App.me.id,key=W.key("cash-return/"+id);
    W.drawer("Возврат товара",W.skeleton()+backTo(id));
    const node=document.querySelector("#modal .wf-form");
    let d;
    try{d=await state(store,"detail",{id});}
    catch(e){
      if(formAlive(store,node))W.drawer("Возврат товара",'<p class="wf-error" role="alert">'+esc(e.message)+'</p>'+openAgain(id)+backTo(id));
      return;
    }
    if(!formAlive(store,node)||user!==App.me.id)return;
    if(!d||d.blocked){
      const hint=d?.blocked?"По чеку есть заявка другого сотрудника. Обратитесь к нему или к управляющему.":
        "Этот сценарий доступен для обычной продажи физических товаров с наличными или несколькими денежными способами оплаты.";
      W.drawer("Возврат товара","<p>"+esc(hint)+"</p>"+backTo(id));return;
    }
    if(!d.case){pending.delete(key);return selectCase(id,store,d);}
    const c=d.case,cmdBody={id,caseId:c.id},stored=pending.get(key);
    const retry=stored?.body.caseId===c.id?stored:null;
    const summary='<p>'+esc(c.reason)+'</p><div class="wf-total"><span>Сумма возврата</span><strong>'+money(c.amount)+'</strong></div>'+
      '<dl class="wf-dl">'+c.items.map(x=>'<dt>'+esc(x.name)+'</dt><dd>'+esc(W.fmt(x.quantity))+' шт.</dd>').join("")+
      c.allocation.map(x=>'<dt>'+esc(label(x))+'</dt><dd>'+money(x.amount)+'</dd>').join("")+'</dl>';
    const expires=c.approved?new Date(c.approvedUntil).toLocaleTimeString("ru-RU",{timeZone:W.context.zone,hour:"2-digit",minute:"2-digit"}):"";
    const status=c.cash?(c.approved?"Наличный возврат согласован до "+expires+". Если деньги уже вернули, не выплачивайте их снова.":
      c.proof?"Заявление приложено. Нужно согласование другого управляющего. До него не возвращайте деньги.":
        "До возврата денег приложите подписанное заявление и дождитесь согласования."):"Сверьте распределение и учтите фактически выполненные операции.";
    const attach=c.canAttach?'<form id="wfRetailProof">'+field("Подписанное заявление (JPEG или PNG)",'<input name="file" type="file" accept="image/jpeg,image/png" required>')+
      finish("Приложить заявление")+"</form>":"";
    const viewProof=c.proofKey?'<button class="btn" type="button" id="wfRetailViewProof">Показать заявление</button><div id="wfRetailProofPreview" aria-live="polite"></div>':"";
    const twoFactor=c.needsMfa?field("Код из приложения-аутентификатора",'<input name="otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>'):"";
    const approval=c.canApprove?'<form id="wfRetailApprove">'+confirmField("reviewed","Проверил заявление, позиции и сумму")+twoFactor+
      finish("Согласовать наличный возврат на 10 минут")+"</form>":"";
    const record=retry?'<form id="wfRetailCaseRecord"><p>Ответ не получен. Повтор запроса не вернёт деньги ещё раз.</p>'+finish("Проверить результат")+"</form>":
      c.canPost?'<form id="wfRetailCaseRecord"><p>CRM не выдаёт деньги, не вызывает банк и не пробивает фискальный чек. Введите суммы уже выполненных операций.</p>'+
      c.allocation.map(x=>'<fieldset class="wf-return-line"><legend>'+esc(label(x))+'</legend>'+
       amountField("Фактически возвращено, ₽","paid_"+x.walletId,null)+
       (x.method==="CASH"?"":field("Номер операции возврата",'<input name="ref_'+esc(x.walletId)+'" maxlength="100" autocomplete="off" required>'))+
       '</fieldset>').join("")+confirmField("confirmed","Деньги фактически возвращены указанными способами")+
       finish("Учесть возврат")+"</form>":"";
    const cancel=c.canCancel?'<details><summary>Закрыть заявку без выплаты</summary><form id="wfRetailCaseCancel">'+
      field("Причина закрытия",'<textarea name="reason" maxlength="500" required></textarea>')+
      confirmField("noPaymentMade","Ни по одному счёту деньги не возвращались")+twoFactor+finish("Закрыть без выплаты")+"</form></details>":"";
    W.drawer("Заявка по чеку "+d.number,summary+"<p>"+esc(status)+"</p>"+attach+viewProof+approval+record+cancel+history(d)+openAgain(id)+backTo(id));
    const preview=document.getElementById("wfRetailProofPreview");
    document.getElementById("wfRetailViewProof")?.addEventListener("click",async event=>{
      const target=event.currentTarget;target.disabled=true;
      try{
        const {data,error}=await bucket().download(c.proofKey);
        if(error)throw Error("Не удалось открыть заявление");
        if(!formAlive(store,preview))return;
        const url=URL.createObjectURL(data),img=document.createElement("img");
        img.alt="Фото заявления о возврате";img.className="wf-return-proof-photo";
        img.onload=img.onerror=()=>URL.revokeObjectURL(url);
        img.src=url;preview.replaceChildren(img);
      }catch(e){if(formAlive(store,preview))preview.textContent=e.message;}
      finally{target.disabled=false;}
    });
    const attachForm=document.getElementById("wfRetailProof");
    let fileMemo=null;
    if(attachForm)W.form(attachForm,async f=>{
      checkStore(store);
      const file=f.get("file"),ext=({"image/jpeg":"jpg","image/png":"png"})[file?.type];
      if(!ext||!file.size||file.size>15728640)throw Error("Загрузите JPEG или PNG до 15 МБ");
      const fingerprint=[file.name,file.size,file.lastModified,file.type].join("/");
      if(fileMemo?.fingerprint!==fingerprint)fileMemo={fingerprint,path:[store,"retail-"+c.id,user,crypto.randomUUID()+"."+ext].join("/"),request:crypto.randomUUID()};
      if(!fileMemo.uploaded){
        const {error}=await bucket().upload(fileMemo.path,file,{upsert:false,contentType:file.type});
        if(error&&String(error.statusCode)!=="409")throw Error("Не удалось загрузить заявление: "+error.message);
        fileMemo.uploaded=true;
      }
      checkStore(store);
      await cmd(store,"attach",{...cmdBody,proofKey:fileMemo.path},fileMemo.request);
      if(formAlive(store,attachForm))await ACT.wfRetailCase(id);
    });
    bindCase("wfRetailApprove","approve",f=>({reviewed:f.has("reviewed")}));
    bindCase("wfRetailCaseCancel","cancel",f=>({reason:String(f.get("reason")||"").trim(),noPaymentMade:f.has("noPaymentMade")}));
    function bindCase(formId,action,prepare){
      const form=document.getElementById(formId);
      if(!form)return;
      let elevated=!c.needsMfa, last="", request;
      W.form(form,async f=>{
        checkStore(store);
        if(!elevated){await stepUp(String(f.get("otp")||""));elevated=true;form.elements.otp.disabled=true;}
        checkStore(store);
        const body={...cmdBody,...prepare(f)};
        if(JSON.stringify(body)!==last){last=JSON.stringify(body);request=crypto.randomUUID();}
        await cmd(store,action,body,request);
        if(formAlive(store,form))await ACT.wfRetailCase(id);
      });
    }
    const postForm=document.getElementById("wfRetailCaseRecord");
    if(postForm)W.form(postForm,async f=>{
      checkStore(store);
      let saved=pending.get(key);
      if(saved?.busy)throw Error("Возврат уже проводится");
      if(saved?.body.caseId!==c.id){
        const references={},paid={};
        for(const x of c.allocation){
          const n=String(f.get("paid_"+x.walletId)||"");
          if(!n||Number(n)!==Number(x.amount))throw Error("Сверьте фактическую сумму по счёту «"+label(x)+"»");
          paid[x.walletId]=n;
          if(x.method!=="CASH")references[x.walletId]=String(f.get("ref_"+x.walletId)||"").trim();
        }
        saved={request:crypto.randomUUID(),body:{...cmdBody,references,paid,confirmed:f.has("confirmed")}};
        pending.set(key,saved);
      }
      saved.busy=true;
      let out;
      try{out=await cmd(store,"record",saved.body,saved.request);}
      catch(e){
        if(e.uncertain===false)pending.delete(key);
        else if(formAlive(store,postForm))postForm.innerHTML="<p>Ответ не получен. Повтор запроса не вернёт деньги ещё раз.</p>"+finish("Проверить результат");
        throw e;
      }finally{saved.busy=false;}
      pending.delete(key);W.refresh();
      if(formAlive(store,postForm)){App.toast("Возврат учтён · "+out.number);await ACT.wfReceipt(out.receiptId);}
    });
  };
  async function stepUp(code){
    const mfa=App.sb.auth.mfa;
    const {data,error}=await mfa.listFactors();
    if(error)throw Error("Не удалось проверить второй фактор");
    const factor=data?.totp?.[0];
    if(!factor)throw Error("У управляющего не настроен двухфакторный вход через приложение-аутентификатор");
    const verified=await mfa.challengeAndVerify({factorId:factor.id,code});
    if(verified.error)throw Error("Второй фактор не подтверждён. Проверьте код из приложения");
  }
})();
