"use strict";
(function(){
  const W=App.station,{esc,ACT}=App;
  const safeguards=[["accountRemoved","Учётная запись снята"],["unlocked","Устройство разблокировано"],["mdmClear","Корпоративное управление снято"],["carrierClear","Блокировка оператора снята"],["blacklistClear","Чёрный список проверен"]];
  const diagnosis=[["biometrics","Биометрия"],["display","Экран и True Tone"],["cameras","Камеры"],["microphone","Микрофон"],["moisture","Следы влаги"],["opened","Следы вскрытия"]];
  const files=[["front","Спереди"],["back","Сзади"],["left","Левый торец"],["right","Правый торец"],["contract","Подписанный договор"]];
  const digits=value=>/^\d{15}$/.test(value);
  W.checkCode=input=>{
    const hint=input.parentElement.querySelector("output");
    const update=()=>{
      const v=input.value.trim(),valid=!digits(v)||App.luhnOk(v);
      input.setCustomValidity(valid?"":"Неверная контрольная цифра IMEI");
      if(hint){hint.textContent=digits(v)?valid?"✓ IMEI проверен":"Ошибка в IMEI":"";hint.className=valid?"wf-valid":"wf-error-text"}
    };
    input.addEventListener("input",update);update();
  };
  async function register(file,kind,customer,uploads){
    let memo=uploads.get(kind);
    if(!memo||memo.file!==file){
      const extension=({"image/jpeg":"jpg","image/png":"png","application/pdf":"pdf"})[file.type];
      if(!extension||(extension==="pdf"&&kind!=="contract"))throw Error("Выберите JPEG, PNG или подписанный договор PDF");
      const objectKey=[W.store(),customer,App.me.id,crypto.randomUUID()+"."+extension].join("/");
      memo={file,objectKey,request:crypto.randomUUID()};uploads.set(kind,memo);
    }
    if(memo.id)return memo.id;
    if(!memo.uploaded){
      const r=await App.sb.storage.from("icase-workflow-evidence").upload(memo.objectKey,file,{upsert:false,contentType:file.type});
      if(r.error&&String(r.error.statusCode)!=="409")throw Error("Не удалось загрузить вложение: "+r.error.message);
      memo.uploaded=true;
    }
    const r=await W.command("evidence",{customerId:customer,kind,objectKey:memo.objectKey},memo.request);
    memo.id=r.evidenceId;return memo.id;
  }
  ACT.wfTrade=async()=>{
    const client=W.posCustomer();
    if(!client){App.toast("Сначала привяжите клиента по телефону");return ACT.wfFindCustomer()}
    if(W.pending())throw Error("Сначала получите результат оплаты");
    const tariffs=await W.read("tariffs");if(!tariffs.length)return W.drawer("Выкуп по Trade-in",W.empty("Для этой точки нет закупочных тарифов"));
    const checks=safeguards.map(([key,label])=>`<label class="wf-check"><input type="checkbox" name="${key}" required>${label}</label>`).join("");
    W.drawer("Выкуп по Trade-in",`<form id="wfTradeForm"><h3>Устройство</h3>${W.field("Модель",`<select name="variant" required>${W.options([["","Выберите модель"],...tariffs.map(t=>[t.id,t.name])],"")}</select>`)}
      ${W.field("IMEI или серийный номер",'<input name="code" autocomplete="off" maxlength="80" required><output aria-live="polite"></output>')}
      <div class="wf-pair">${W.field("АКБ, %",'<input required name="battery" type="number" min="0" max="100">')}${W.field("Комплект",'<input required name="kit" placeholder="Например, коробка, кабель">')}</div>
      <h3>Проверка блокировок</h3>${checks}
      <h3>Диагностика</h3><div class="wf-pair">${diagnosis.map(([k,label])=>W.field(label,`<select name="${k}" required>${W.options([["","Выберите результат"],["ok","В норме"],["defect","Дефект"],["not_applicable","Неприменимо"]],"")}</select>`)).join("")}</div>
      <h3>Фото и договор</h3><div class="wf-pair">${files.map(([k,label])=>W.field(label,`<input required type="file" name="${k}" accept="image/jpeg,image/png${k==="contract"?",application/pdf":""}" ${k==="contract"?"":'capture="environment"'}>`)).join("")}</div>
      <div class="wf-total"><span>Сумма выкупа</span><strong id="wfOffer">—</strong></div><p data-error role="alert"></p><button type="submit" class="btn pri">Добавить выкуп в чек</button></form>`);
    const form=document.querySelector("#wfTradeForm");const uploads=new Map();W.checkCode(form.elements.code);
    function quote(){
      const selected=tariffs.find(t=>t.id===form.elements.variant.value);if(!selected)return null;
      const defects=diagnosis.filter(([k])=>form.elements[k].value==="defect").map(([k])=>k);
      if(form.elements.battery.value!==""&&Number(form.elements.battery.value)<80&&"batteryBelow80" in selected.deductions)defects.push("batteryBelow80");
      if(defects.some(k=>!(k in selected.deductions)))throw Error("Для выявленного дефекта не задана стоимость в тарифе");
      return {selected,defects,price:Math.max(0,selected.baseRub-defects.reduce((n,k)=>n+Number(selected.deductions[k]),0))};
    }
    form.addEventListener("input",()=>{try{const q=quote();form.querySelector("#wfOffer").textContent=q?W.money(q.price):"—";form.querySelector("[data-error]").textContent=""}catch(e){form.querySelector("#wfOffer").textContent="—";form.querySelector("[data-error]").textContent=e.message}});
    W.form(form,async data=>{
      if(!W.writable())throw Error("Для выкупа нужна точка с включённым учётом");
      const q=quote();if(!q||q.price<=0)throw Error("Проверьте модель и сумму выкупа");
      const code=data.get("code").trim().toUpperCase();const photos={};let contractId;
      for(const [k] of files){const id=await register(data.get(k),k,client.id,uploads);if(k==="contract")contractId=id;else photos[k]=id}
      const diagnostic=Object.fromEntries(diagnosis.map(([k])=>[k,data.get(k)]));
      W.addTrade({code,name:"Выкуп · "+q.selected.name,price:q.price,payload:{kind:"TRADE_IN_BUYOUT",variantId:q.selected.id,code,offerRub:q.price,
        batteryHealth:Number(data.get("battery")),completeness:data.get("kit").split(",").map(x=>x.trim()).filter(Boolean),accountRemoved:true,unlocked:true,
        checks:{...diagnostic,mdmClear:true,carrierClear:true,blacklistClear:true},photos,contractId,defects:q.defects}});
      App.closeModal();
    });
  };
})();
