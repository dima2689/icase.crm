/* iCase CRM v3 · клиенты (Supabase) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT,VIEWS,TITLES}=App;
TITLES.clients="Клиенты";
Object.assign(App.ui,{clientQ:"",clientTag:"",clientSort:"last"});
function stat(c){
  const s=App.grpOf(S.sales,"customerId",c.id),r=App.grpOf(S.repairs,"customerId",c.id).filter(App.canViewRepair),ret=App.grpOf(S.returns,"customerId",c.id);
  const spent=s.reduce((a,x)=>a+num(x.total),0)-ret.reduce((a,x)=>a+num(x.amount),0)+r.filter(x=>x.status==="done"||x.status==="cancel").reduce((a,x)=>a+num(x.finalPrice),0);
  const last=[...s.map(x=>x.createdAt),...r.map(x=>x.createdAt)].sort().pop()||c.createdAt;
  return{s,r,ret,spent,last};
}
VIEWS.clients={
  ownSearch:true,
  actions:()=>(App.ws==="crm"&&App.can("io")?'<button class="btn" data-act="exportDlg" data-id="customers">Экспорт</button><button class="btn" data-act="importDlg" data-id="customers">Импорт</button>':"")+'<button class="btn pri" data-act="newClient">+ Клиент</button>',
  render(){
    const u=App.ui,rawQ=u.clientQ.trim(),q=rawQ.toLowerCase(),qk=App.phoneKey(rawQ);
    const tags=[...new Set(S.customers.flatMap(c=>c.tags||[]))].sort();
    const tagOk=c=>!u.clientTag||(u.clientTag==="__black"?c.blacklisted:(c.tags||[]).includes(u.clientTag));
    let baseList;
    if(!q){
      baseList=S.customers.filter(c=>!c.mergedInto&&tagOk(c));
    }else if(App.fuzzySearch?.searchCustomers&&(q.length>=2||qk.length>=3)){
      baseList=App.fuzzySearch.searchCustomers(S.customers,rawQ,{limit:500}).filter(tagOk);
    }else{
      baseList=S.customers.filter(c=>!c.mergedInto&&(String(c.name).toLowerCase().includes(q)||(qk.length>=3&&App.phoneKey(c.phone).includes(qk))||String(c.email||"").toLowerCase().includes(q))&&tagOk(c));
    }
    let rows=baseList.map(c=>Object.assign({c},stat(c)));
    if(!q||u.clientSort==="spent"||u.clientSort==="name"){
      rows.sort((a,b)=>u.clientSort==="spent"?b.spent-a.spent:u.clientSort==="name"?String(a.c.name).localeCompare(b.c.name):String(b.last).localeCompare(String(a.last)));
    }
    const dup=App.ws==="crm"&&App.can("del")?dupGroups().length:0;
    return `<div class="cfilt quick-filters"><input id="clientQ" type="search" placeholder="Имя, телефон, email" value="${esc(u.clientQ)}" data-filter="clientQ" aria-label="Поиск клиента">
      ${App.filterToggle("clientFilters",[u.clientTag,u.clientSort!=="last"],"Фильтры и сортировка")}
      ${App.sel("clientTag",[["","Все клиенты"],["__black","Чёрный список"],...tags.map(t=>[t,"Метка: "+t])],u.clientTag,'data-filter-sel="clientTag" aria-label="Фильтр"')}
      ${App.sel("clientSort",[["last","Недавние"],["spent","По сумме"],["name","По имени"]],u.clientSort,'data-filter-sel="clientSort" aria-label="Сортировка"')}</div>
    ${dup?`<div class="banner info">Похоже на дубликаты: ${App.nw(dup,"группа","группы","групп")} клиентов с одинаковым именем. <button class="btn sm" data-act="showDups">Посмотреть</button></div>`:""}
    <section class="card crow-list">${rows.slice(0,300).map(({c,spent})=>{const ini=String(c.name||"").replace(/\([^)]*\)/g," ").split(/\s+/).map(w=>w.replace(/[^A-Za-zА-Яа-яЁё0-9]/g,"")).filter(Boolean).slice(0,2).map(w=>w[0]).join("").toUpperCase()||"?";
      return `<button type="button" class="crow" data-act="openClient" data-id="${esc(c.id)}"><span class="cav ${c.blacklisted?"bad":""}">${esc(ini)}</span>
        <span class="cnm"><b>${esc(c.name)}</b><small class="tech">${c.blacklisted?'<span class="pill bad">чёрный список</span> ':""}${esc(App.fmtPhone(c.phone))}</small></span>
        <span class="csum" title="Сумма покупок и ремонтов за вычетом возвратов">${money(spent)}${App.bonusOn()?`<small class="pill info">Бонусы · ${App.bonusBal(c.id)}</small>`:""}</span></button>`}).join("")||'<div class="empty">Клиенты не найдены</div>'}
    </section>`;
  }
};
function dupGroups(){const m={};S.customers.filter(c=>!c.mergedInto&&c.name&&c.name!=="Без имени").forEach(c=>{const k=c.name.trim().toLowerCase();(m[k]=m[k]||[]).push(c)});return Object.values(m).filter(g=>g.length>1)}
ACT.showDups=()=>{const g=dupGroups();App.openModal(App.head("Возможные дубликаты")+`<div class="list-mini">${g.map(gr=>gr.map(c=>`<button data-act="openClient" data-id="${esc(c.id)}"><span>${esc(c.name)}<small>${esc(c.phone)} · с ${App.dt(c.createdAt)}</small></span><span class="pill">открыть</span></button>`).join("")).join('<hr>')}</div><p class="muted">Откройте лишнюю карточку и нажмите «Объединить с…».</p>`)};

ACT.newClient=()=>clientForm(null);
ACT.editClient=id=>clientForm(id);
function clientForm(id){
  const c=id?App.cust(id):{source:"Магазин",discount:0,tags:[]};
  App.openModal(App.head(id?"Изменить клиента":"Новый клиент")+`<div class="form">
    ${App.fld("cName","Имя",App.inp("cName",c.name))}${App.fld("cPhone","Телефон",App.inp("cPhone",c.phone,"tel","+7"))}
    <div id="cPhoneWarn" class="banner warn" hidden></div>
    ${App.fld("cPhone2","Доп. телефон",App.inp("cPhone2",c.phone2,"tel"))}${App.fld("cEmail","Email",App.inp("cEmail",c.email,"email"))}
    ${App.fld("cBirth","День рождения",App.inp("cBirth",c.birthday,"date"))}${App.fld("cSource","Откуда",App.sel("cSource",App.SOURCES,c.source))}
    ${App.fld("cDisc","Персональная скидка, %",App.inp("cDisc",c.discount||"","number","0",App.can("price")?"":"disabled"))}${App.fld("cTags","Метки через запятую",App.inp("cTags",(c.tags||[]).join(", "),"text","VIP, оптовик"))}
    ${App.fld("cNote","Заметка",App.area("cNote",c.note||"","Устройства, предпочтения, договорённости"),"full")}
    <div class="fld full">${App.chk("cBlack","Чёрный список (предупреждать на кассе и при приёме)",c.blacklisted)}</div>
    ${App.fld("cBlackR","Причина",App.inp("cBlackR",c.blackReason),"full")}
  </div>
  ${id&&App.can("del")?`<div class="fld full"><button type="button" class="btn danger" data-act="deleteClient" data-id="${esc(id)}">Удалить клиента</button><small>Только для карточек без истории и связанных записей.</small></div>`:""}
  <div class="acts"><button class="btn" data-act="close">Отмена</button><button class="btn pri" data-act="saveClient" data-id="${esc(id||"")}">Сохранить</button></div>`);
  const inp=$("#cPhone"),warn=$("#cPhoneWarn");
  if(inp&&warn){
    inp.addEventListener("input",()=>{
      const k=App.phoneKey(inp.value);
      if(k.length!==10){warn.hidden=true;return}
      const dup=S.customers.find(x=>!x.mergedInto&&App.phoneKey(x.phone)===k&&x.id!==id);
      if(dup){warn.hidden=false;warn.innerHTML=`Телефон уже у клиента <button class="btn sm" data-act="openClient" data-id="${esc(dup.id)}">${esc(dup.name)}</button>`}
      else warn.hidden=true;
    });
  }
}
ACT.deleteClient=async(id,btn)=>{
  if(!App.can("del")||!id||!btn?.isConnected||btn.disabled||btn.dataset.id!==id)return;
  if(!App.confirm2(btn,"Подтвердить удаление"))return;
  const save=$("#modal [data-act=saveClient]");
  if(!save||save.disabled||save.dataset.id!==id)return;
  btn.disabled=save.disabled=true;
  try{
    await App.api.remove("customers",id);
    S.customers=S.customers.filter(c=>c.id!==id);
    if(btn.isConnected)App.closeModal();
    App.render();
    App.toast("Клиент удалён");
  }catch(e){
    App.toast(e.code==="23503"?"Удаление невозможно. Есть история или связанные записи клиента.":e.message);
  }finally{btn.disabled=save.disabled=false}
};
ACT.saveClient=async(id,btn)=>{
  const V=App.val,k=App.masks?App.masks.unmaskPhone(V("cPhone")):App.phoneKey(V("cPhone"));
  if(!App.validPhone(V("cPhone")))return App.toast("Нужен телефон: 10 цифр после +7");
  const dup=S.customers.find(x=>!x.mergedInto&&App.phoneKey(x.phone)===k&&x.id!==id);if(dup)return App.toast("Этот телефон уже у клиента «"+dup.name+"»");
  const p2=App.masks?App.masks.unmaskPhone(V("cPhone2")):App.phoneKey(V("cPhone2"));
  const data={name:V("cName")||"Без имени",phone:k,phone2:p2.length===10?p2:null,email:V("cEmail")||null,birthday:V("cBirth")||null,source:V("cSource"),
    tags:V("cTags").split(",").map(s=>s.trim()).filter(Boolean),note:V("cNote")||null,blacklisted:App.checked("cBlack"),black_reason:V("cBlackR")||null};
  if(App.can("price"))data.discount=Math.min(100,num(V("cDisc")));
  if(btn.disabled)return;btn.disabled=true;
  try{if(id)await App.api.update("customers",id,data);else await App.api.insert("customers",data);App.closeModal();App.toast("Клиент сохранён")}
  catch(e){btn.disabled=false;App.toast(e.message)}
};
ACT.openClient=id=>{
  const draw=()=>{
    let c=App.cust(id);if(!c)return App.closeModal();
    if(c.mergedInto){id=c.mergedInto;c=App.cust(id);if(!c)return App.closeModal()}
    const {s,r,ret,spent}=stat(c);
    App.redrawModal(App.head(esc(c.name),(c.blacklisted?'<span class="pill bad">Чёрный список</span>':"")+`<button class="btn sm" data-act="editClient" data-id="${esc(id)}">Изменить</button>`)+`
    ${c.blacklisted?`<div class="banner err">${esc(c.blackReason||"Клиент в чёрном списке")}</div>`:""}
    <div class="tiles"><div class="tile"><span>Телефон</span><b class="mid tech">${esc(App.fmtPhone(c.phone))}</b>${c.phone2?`<small>${esc(c.phone2)}</small>`:""}</div><div class="tile"><span>Сумма покупок</span><b>${money(spent)}</b><small>средний чек ${money(s.length?s.reduce((a,x)=>a+num(x.total),0)/s.length:0)}</small></div><div class="tile"><span>Покупок</span><b>${s.length}</b><small>возвратов ${ret.length}</small></div><div class="tile"><span>Ремонтов</span><b>${r.length}</b></div></div>
    ${(()=>{const ph=App.phoneKey(c.phone);return `<div class="cl-acts">${ph.length===10?`<a class="btn" href="tel:+7${ph}">Позвонить</a><a class="btn" href="https://wa.me/7${ph}" target="_blank" rel="noopener">WhatsApp</a>`:""}${App.can("repair")?`<button class="btn" data-act="repairFor" data-id="${esc(id)}">Принять в ремонт</button>`:""}${App.can("sale")?`<button class="btn pri" data-act="saleFor" data-id="${esc(id)}">${App.pos.cart.length?"Привязать к текущему чеку":"Продажа этому клиенту"}</button>`:""}</div>`})()}
    <dl class="kv">${[["Скидка",num(c.discount)?num(c.discount)+"%":""],["Заметка",c.note],["Метки",(c.tags||[]).join(", ")],["День рождения",c.birthday?App.dt(c.birthday):""],["Email",c.email],["Откуда",c.source],["Последний визит",App.dt(stat(c).last)],["В базе с",App.dt(c.createdAt)]]
      .filter(([,v])=>v&&v!=="—").map(([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
    <section><h3 class="sub-h">Ремонты</h3><div class="list-mini">${App.sortDesc(r).map(x=>`<button data-act="openRepair" data-id="${esc(x.id)}"><span>${esc(x.num)} · ${esc(x.device)}<small>${App.dt(x.createdAt)} · ${esc(x.problem)}</small></span>${App.statusPill(x.status)}</button>`).join("")||'<div class="hist">Нет</div>'}</div></section>
    <section><h3 class="sub-h">Покупки</h3><div class="list-mini">${App.sortDesc(s).map(App.saleMini).join("")||'<div class="hist">Нет</div>'}</div></section>
    ${App.clientExtra?App.clientExtra(id):""}
    <div class="acts">${App.navAllowed("tasks")?`<button class="btn" data-act="waitNew" data-id="${esc(id)}">Лист ожидания</button><button class="btn" data-act="taskNewFor" data-id="${esc(id)}">Задача</button>`:""}<button class="btn" data-act="printClient" data-id="${esc(id)}">Печать</button>${App.ws==="crm"&&App.can("del")?`<button class="btn" data-act="mergeDlg" data-id="${esc(id)}">Объединить с…</button>`:""}</div>`);
  };
  App.openModal("",{wide:true,drawer:true,refresh:draw});draw();
};
ACT.mergeDlg=id=>{
  const c=App.cust(id);
  App.openModal(App.head("Объединить «"+esc(c.name)+"»")+`<p class="muted">Эта карточка станет дубликатом: её покупки, ремонты и возвраты перейдут к выбранному клиенту.</p>
  <div class="fld"><label for="mQ">Основной клиент (телефон или имя)</label><input id="mQ" type="search" autocomplete="off"><div class="pick" id="mPick" hidden></div></div>`);
  const q=$("#mQ"),box=$("#mPick");
  q.parentElement.addEventListener("keydown",e=>{
    if(e.key!=="Escape"||box.hidden)return;
    e.preventDefault();e.stopPropagation();box.hidden=true;q.focus();
  });
  q.addEventListener("input",()=>{const s=q.value.toLowerCase(),k=App.phoneKey(q.value);
    box.hidden=false;
    box.innerHTML=S.customers.filter(x=>x.id!==id&&!x.mergedInto&&(String(x.name).toLowerCase().includes(s)||(k.length>=4&&App.phoneKey(x.phone).includes(k)))).slice(0,8)
      .map(x=>`<button data-act="mergeOk" data-id="${esc(id)}|${esc(x.id)}"><span>${esc(x.name)}<small> · ${esc(x.phone)}</small></span></button>`).join("")||'<div class="empty">Не найдено</div>'});
};
ACT.mergeOk=async(arg,el)=>{
  const [from,to]=arg.split("|");if(!App.confirm2(el,"Подтвердите: нажмите ещё раз"))return;
  try{await App.api.rpc("merge_customers",{p_from:from,p_to:to},["audit_log"]);
    await App.reload(["customers","sales","returns","products","repairs","tasks","preorders","siteorders","siteinquiries","waitlist","debts","bonusops","deals"]);
    App.closeModal();App.toast("Клиенты объединены");ACT.openClient(to)}
  catch(e){App.toast(e.message)}
};
})();
