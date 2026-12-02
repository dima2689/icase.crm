/* Common point-scoped data, routing and recovery for the operator screens. */
"use strict";
(function(){
  const {esc,ACT}=App;
  const W=App.station={screens:{},context:null};
  const cache=new Map();
  const params=new URLSearchParams(location.search);
  const formats=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2});
  W.money=value=>formats.format(Number(value)||0)+" ₽";
  W.fmt=value=>formats.format(Number(value)||0);
  W.key=part=>["icase-workstation",App.me.id,App.point()?.id,part].join("/");
  W.store=()=>App.point()?.id;
  W.read=async function(view,p={}){
    return W.call(view.startsWith("purchase")?"icase_procurement":view.startsWith("inventory")?"icase_inventory_ops":view.startsWith("fullcount")?"icase_stocktake":"icase_workspace",{p_store:W.store(),p_view:view,p});
  };
  W.call=async function(name,args){
    const {data,error,status}=await App.sb.rpc(name,args);
    if(error){
      const problem=new Error(error.message||"Не удалось получить ответ сервера");
      problem.code=error.code;problem.uncertain=!status||status>=500||status===408||status===429;
      throw problem;
    }
    return data;
  };
  W.command=(action,p,request=crypto.randomUUID())=>W.call("icase_workspace_command",{p_store:W.store(),p_action:action,p,p_request:request});
  W.lookup=query=>W.call("icase_workflow",{p_store:W.store(),p_action:"lookup",p:{query}});
  W.data=function(view,p={}){
    const key=JSON.stringify([W.key(view),p]);
    if(cache.has(key))return cache.get(key);
    const entry={loading:true};cache.set(key,entry);
    W.read(view,p).then(value=>{entry.value=value},error=>{entry.error=error.message}).finally(()=>{
      entry.loading=false;if(cache.get(key)===entry)App.schedule();
    });
    return entry;
  };
  W.refresh=()=>{cache.clear();App.schedule()};
  W.button=(title,action,id="",type="")=>`<button type="button" class="btn ${type}" data-act="${esc(action)}" data-id="${esc(id)}">${esc(title)}</button>`;
  W.empty=(message,action="",label="")=>`<div class="wf-empty"><span aria-hidden="true">${App.ico("box")}</span><p>${esc(message)}</p>${action?W.button(label,action):""}</div>`;
  W.skeleton=()=>'<div class="wf-skeleton" aria-label="Загрузка" role="status"><i></i><i></i><i></i></div>';
  W.error=error=>`<div class="wf-error" role="alert"><p>${esc(error)}</p>${W.button("Повторить","wfRetry")}</div>`;
  W.content=(entry,draw)=>entry.loading?W.skeleton():entry.error?W.error(entry.error):draw(entry.value);
  W.drawer=(title,body)=>App.openModal(App.head(esc(title))+`<div class="wf-form">${body}</div>`,{drawer:true});
  W.field=(label,control)=>`<label class="wf-field"><span>${esc(label)}</span>${control}</label>`;
  W.options=(items,value)=>items.map(([id,text])=>`<option value="${esc(id)}" ${String(id)===String(value)?"selected":""}>${esc(text)}</option>`).join("");
  W.stateLabel={IN_STOCK_NEW:"Новый",IN_STOCK_USED:"Б/у",OPEN_BOX:"Вскрыт",RESERVED:"В резерве",QUARANTINE:"Карантин",REFURBISHING:"Подготовка",SOLD:"Продан",IN_TRANSIT:"В пути",DEFECTIVE:"Брак",ACCEPTED:"Принят",DIAGNOSTICS:"Диагностика",AWAITING_APPROVAL:"Согласование",AWAITING_PARTS:"Ждёт запчасть",IN_PROGRESS:"В работе",READY_FOR_PICKUP:"Готов к выдаче",DELIVERED:"Выдан",CANCELLED_WITHOUT_REPAIR:"Без ремонта"};
  W.badge=state=>`<span class="wf-badge" data-state="${esc(state)}">${esc(W.stateLabel[state]||state)}</span>`;
  W.form=function(form,action){
    form.addEventListener("submit",async event=>{
      event.preventDefault();if(form.dataset.busy||!form.reportValidity())return;
      form.dataset.busy="1";const submit=form.querySelector('[type="submit"]');submit.disabled=true;submit.setAttribute("aria-busy","true");
      const error=form.querySelector("[data-error]");if(error)error.textContent="";
      try{await action(new FormData(form))}
      catch(e){if(error)error.textContent=e.message;else App.toast(e.message)}
      finally{delete form.dataset.busy;submit.disabled=false;submit.removeAttribute("aria-busy")}
    });
  };
  W.paging=(rows,offset,action)=>rows.length>50||offset>0?`<nav class="wf-pages" aria-label="Страницы">${offset?W.button("Назад",action,offset-50):""}<span>${offset+1}–${offset+Math.min(rows.length,50)}</span>${rows.length>50?W.button("Дальше",action,offset+50):""}</nav>`:"";
  const forced=params.get("workstation")==="1";
  let enabled=false,initialError="",pending=null,scope="";
  W.active=()=>App.workflowPilot?.()&&(enabled||forced);
  W.writable=()=>W.context?.enabled||W.context?.testStore;
  W.initialize=async function(){
    if(!App.workflowPilot?.())return;
    const id=W.key("route");if(scope===id&&W.context)return;
    scope=id;W.context=null;initialError="";
    try{enabled=localStorage.getItem(id)==="1"}catch{}
    try{
      const value=await W.read("context");if(scope!==id)return;
      W.context=value;enabled=value.enabled;
      try{localStorage.setItem(id,enabled?"1":"0")}catch{}
    }catch(e){if(scope===id)initialError=e.message}
  };
  ACT.wfRetry=async()=>{if(!W.context)await W.initialize();W.refresh()};
  W.wrap=function(view,screen){
    const old=App.VIEWS[view];if(!old)return;
    App.VIEWS[view]={...old,actions(){
      if(!W.active())return old.actions?.call(old)||"";
      return W.context?(screen.actions?.()||""):"";
    },render(){
      if(!W.active())return old.render.call(old);
      if(!W.context)return initialError?W.error(initialError):W.skeleton();
      return screen.render();
    },after(){
      if(!W.active())return old.after?.call(old);
      if(W.context)screen.after?.();
    }};
  };
  W.pending=()=>{try{return JSON.parse(localStorage.getItem(W.key("pending"))||"null")}catch{return null}};
  W.postReceipt=async function(command){
    if(pending)throw Error("Идёт проведение чека");
    const key=W.key("pending");
    let record=W.pending();
    if(record&&command&&JSON.stringify(command)!==JSON.stringify(record.body))throw Error("Сначала получите результат предыдущей оплаты");
    if(!record){
      if(!command)throw Error("Нет чека для повторного запроса");
      record={request:crypto.randomUUID(),body:command};
      try{localStorage.setItem(key,JSON.stringify(record))}catch{throw Error("Не удалось сохранить номер операции. Проверьте свободное место в браузере.")}
    }
    pending=record;
    try{
      const value=await W.command("checkout",record.body,record.request);
      localStorage.removeItem(key);return value;
    }catch(e){
      if(e.uncertain===false)localStorage.removeItem(key);
      throw e;
    }finally{pending=null}
  };
  ACT.wfReload=()=>W.refresh();
})();
