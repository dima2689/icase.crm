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
    return W.call(view.startsWith("purchase")?"icase_procurement":view.startsWith("inventory")?"icase_inventory_ops":view.startsWith("fullcount")?"icase_stocktake":view.startsWith("client")?"icase_customer_desk":view.startsWith("management")?"icase_management":view.startsWith("calendar")?"icase_calendar":view.startsWith("service")?"icase_service_desk":view.startsWith("pricing")?"icase_repricing":view.startsWith("legacy")?"icase_legacy_inventory":"icase_workspace",{p_store:W.store(),p_view:view,p});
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
  W.maskPhone=input=>{
    input?.addEventListener("input",()=>{
      const raw=input.value,d=raw.replace(/\D/g,"");
      if(input.selectionStart!==raw.length)return;
      let n;
      if(raw.startsWith("+7")&&d[0]==="7")n=d.slice(1,11);
      else if(d.length===11&&/^[78]/.test(d))n=d.slice(1);
      else if(d.length===10&&!/^[78]/.test(d))n=d;
      else return;
      input.value="+7"+(n?" ("+n.slice(0,3):"")+(n.length>3?") "+n.slice(3,6):"")+
        (n.length>6?"-"+n.slice(6,8):"")+(n.length>8?"-"+n.slice(8,10):"");
    });
  };
  W.orderLabel={WAITING:"Ожидается",RESERVED:"В резерве",READY:"Готов к выдаче",COMPLETED:"Выдан",CANCELLED:"Отменён"};
  W.clientMarkup=(c,browse=true)=>{
    const phone=esc(c.phone||"Телефон не указан");
    return `<p>${phone}</p><dl class="wf-dl"><dt>Бонусы</dt><dd>${W.fmt(c.bonusRub)}</dd><dt>Скидка</dt><dd>${W.fmt(c.discountPct)} %</dd></dl>`+
      [["Устройства",c.devices,d=>d&&typeof d==="object"?
          `<span><b>${esc(d.name)}</b><small>${esc(d.code)} · ${d.purchased?"Куплено":""}${d.purchased&&d.serviced?" и ":""}${d.serviced?"В сервисе":""
           }</small></span>`:esc(d)],
       ["Активные ремонты",c.repairs,x=>x&&typeof x==="object"?
          `<span><b>${esc(x.number)} · ${esc(x.device)}</b><small>${esc(W.stateLabel[x.status]||x.status)}</small></span>`+
          (browse?W.button("Открыть","wfRepairDetail",x.id):""):esc(x)],
       ["Активные заказы",c.orders,x=>x&&typeof x==="object"?
          `<span><b>${esc(x.number)}</b><small>${esc(W.orderLabel[x.state]||x.state)}</small></span>`+
          (browse&&x.kind==="PREORDER"?W.button("Открыть","wfPreorderDetail",x.id):""):esc(x)]].map(([label,rows,render])=>
       "<h3>"+label+"</h3>"+(rows?.length?rows.slice(0,50).map(x=>'<div class="wf-item">'+render(x)+'</div>').join("")+
         (rows.length>50?"<small>Показано 50 записей</small>":""):"<p>Нет записей на этой точке</p>")
       ).join("");
  };
  W.clientDrawer=(c,actions="")=>W.drawer(c.name,actions+W.clientMarkup(c));
  ACT.wfClientById=async id=>{
    const store=W.store(),c=await W.read("clientContext",{id});
    if(store!==W.store())return;
    if(!c)throw Error("Клиент не найден");
    W.clientDrawer(c);
  };
  W.chooseClient=({action="Выбрать клиента",onPick,initial=""})=>{
    const store=W.store();
    const submit=label=>`<p data-error role="alert"></p><button class="btn pri" type="submit">${esc(label)}</button>`;
    const atStore=()=>{if(store!==W.store())throw Error("Точка изменилась. Откройте выбор клиента заново")};
    const accept=async c=>{atStore();if(!c)throw Error("Клиент не найден");await onPick(c)};
    function search(phone){
      W.drawer("Выбрать клиента",`<form id="wfCommonClientSearch">${W.field("Телефон",
        `<input name="phone" type="tel" autocomplete="tel" required maxlength="30" value="${esc(phone)}" placeholder="+7 (999) 999-99-99">`)}
        ${submit("Найти клиента")}</form>`);
      const form=document.getElementById("wfCommonClientSearch");W.maskPhone(form.elements.phone);
      W.form(form,async data=>{
        atStore();
        const phone=String(data.get("phone")||"").trim(),c=await W.read("clientContext",{phone});atStore();
        if(c){
          W.drawer(c.name,`<form id="wfCommonClientPick">${submit(action)}</form>`+W.clientMarkup(c,false));
          W.form(document.getElementById("wfCommonClientPick"),()=>accept(c));
        }else{
          W.drawer("Клиент не найден",`<form id="wfCommonClientCreate"><p>${esc(phone)}</p>${W.field("Имя",'<input name="name" autocomplete="name" maxlength="120" required>')}${submit("Создать и выбрать")}</form>`);
          const create=document.getElementById("wfCommonClientCreate");
          let req=crypto.randomUUID(),name="";
          W.form(create,async d=>{
            atStore();const current=String(d.get("name")||"").trim();
            if(!current)throw Error("Укажите имя");
            if(name&&name!==current)req=crypto.randomUUID();name=current;
            if(!W.writable())throw Error("На этой точке пока нельзя создавать клиентов");
            const fresh=await W.command("customer_create",{phone,name},req);atStore();
            return accept(await W.read("clientContext",{id:fresh.id}));
          });
        }
      });
    }
    search(initial);
  };
  ACT.wfReload=()=>W.refresh();
})();
