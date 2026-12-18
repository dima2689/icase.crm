/* Recipient selection in shared notes and the signed-in operator's repair inbox. */
"use strict";
(function(){
const {ACT,$,esc,S}=App;
const norm=name=>name.trim().toLowerCase();
App.repairContacts=r=>{
  const staff=S.staff.filter(s=>s.id!==App.me.id&&s.active!==false&&!s.blockedAt&&s.fullName?.trim()&&
    (["owner","manager"].includes(s.role)||(["master","seller"].includes(s.role)&&s.pointId===r.pointId)));
  const names=new Map();
  for(const s of staff)names.set(norm(s.fullName),(names.get(norm(s.fullName))||0)+1);
  return staff.map(s=>{
    const name=s.fullName.trim(),duplicate=names.get(norm(name))>1;
    const label=duplicate?name+" ("+(App.ROLES[s.role]||s.role)+" · "+s.id.slice(0,8)+")":name;
    return {id:s.id,label,name,duplicate};
  }).sort((a,b)=>b.label.length-a.label.length);
};

App.bindRepairMentions=(contacts,field,tag,privateBox,send)=>{
  const hint=$("#rdRecipients");
  let recipients=[];
  function update(){
    const text=field.value.toLowerCase(),found=new Map();
    let ambiguous=false;
    if(!privateBox.checked){
      for(const m of text.matchAll(/(^|[^\p{L}\p{N}_@])@/gu)){
        const rest=text.slice(m.index+m[0].length);
        const begins=name=>rest.startsWith(norm(name))&&!/^[\p{L}\p{N}_-]/u.test(rest.slice(norm(name).length));
        const match=contacts.find(c=>begins(c.label));
        if(match)found.set(match.id,match.label);
        else if(contacts.some(c=>c.duplicate&&begins(c.name)))ambiguous=true;
      }
    }
    recipients=[...found.keys()];
    hint.hidden=!ambiguous&&!recipients.length;
    const target=found.size===1?"Уведомление получит ":"Уведомление получат ";
    hint.textContent=ambiguous?"Имена совпадают. Выберите сотрудника в списке упоминаний.":target+[...found.values()].join(", ");
    send.disabled=ambiguous||!field.value.trim()||field.readOnly;
    $("#rdPrivacy").hidden=!privateBox.checked;
    tag.hidden=privateBox.checked;
  }
  tag.onchange=()=>{
    const contact=contacts.find(c=>c.id===tag.value);
    if(!contact)return;
    const start=field.selectionStart,gap=start&&!/\s/.test(field.value[start-1])?" ":"";
    field.setRangeText(gap+"@"+contact.label+" ",start,field.selectionEnd,"end");
    tag.value="";field.focus();update();
  };
  field.oninput=privateBox.onchange=update;
  update();
  return ()=>recipients;
};

// Do not store notification data in the checkout cache or block first paint on it.
let items=[],count=0,operator=null,checking=false,sequence=0,opening=false,failed=false,loaded=false;
const eligible=()=>App.ws!=="pos"&&!!App.me.id&&App.me.id===App.sessionOperator&&App.can("repair")&&!App.restoredPos&&!App.posStartup&&$("#login").hidden;
const current=()=>eligible()&&operator===App.me.id;
function draw(){
  const bell=$("#rdBell"),badge=bell.querySelector("b");
  bell.hidden=!current()||(App.ui.view==="pos"&&!count);
  const control=current()&&App.control?.snapshot(),total=count+(control?.counts?.all||0);
  badge.hidden=!total;
  badge.textContent=total>99?"99+":String(total);
  const label=(control?`Контроль сети: ${control.counts.all} · `:'')+"Упоминания в ремонте"+(count?" · непрочитанных "+count:"");
  bell.setAttribute("aria-label",label);
  bell.title=label;
  const jump=$('#modal [data-act=controlInbox]');
  if(jump&&control)jump.textContent='Контроль сети · '+control.counts.all;
  const list=$("#modal .rd-inbox");
  if(!list||!current()||opening)return;
  const scroll=list.scrollTop,focus=list.contains(document.activeElement)&&document.activeElement.dataset.id;
  if(checking){list.textContent="Загрузка…";return}
  list.innerHTML=failed?'<p>Не удалось обновить уведомления.</p><button class="btn" data-act="rdInbox">Повторить</button>':
    items.map(n=>`<button type="button" data-act="rdMentionOpen" data-id="${esc(n.id)}" class="rd-notice ${n.read_at?"":"unread"}">
      <span><strong>Заказ ${esc(n.num)}</strong> <small>${App.dtt(n.created_at)}</small></span>
      <span>${esc(n.author)} упоминает вас</span><span>${esc(n.excerpt)}</span>
      ${n.read_at?"":'<i aria-label="Не прочитано"></i>'}</button>`).join("")||
    "<p>Пока никто не упомянул вас в ремонте.</p>";
  list.scrollTop=scroll;
  if(focus)[...list.querySelectorAll("button")].find(b=>b.dataset.id===focus)?.focus({preventScroll:true});
}
function dismissNotice(){
  const button=$("#toast .rd-alert");
  if(button){button.remove();$("#toast").hidden=true}
}
function notify(item){
  App.toast("");
  const button=document.createElement("button");
  button.type="button";button.className="rd-alert";
  button.dataset.act="rdMentionOpen";button.dataset.id=item.id;
  button.textContent="Вас упомянули в заказе "+item.num+" · Открыть →";
  $("#toast").append(button);
}
function reset(){
  dismissNotice();
  sequence++;operator=null;checking=false;items=[];count=0;opening=false;failed=false;loaded=false;
  App.control?.reset();
  if($("#modal .rd-inbox, #controlRows"))App.closeModal();
  draw();
}
async function refresh(){
  if(!current()||document.hidden)return;
  App.control?.tick();
  const seq=++sequence;
  try{
    const {data,error}=await App.sb.rpc("repair_mention_list",{});
    if(seq!==sequence||!current())return;
    if(error)throw error;
    const next=(data||[]).filter(n=>n.recipient_id===operator);
    const newest=next.find(n=>!n.read_at);
    if(loaded&&!failed&&newest&&!items.some(n=>n.id===newest.id)&&$("#scrim").hidden)
      notify(newest);
    loaded=true;items=next;count=Number(items[0]?.unread||0);failed=false;
  }catch(e){
    if(seq!==sequence||!current())return;
    failed=true;items=[];count=0;
  }
  checking=false;draw();
}
function recheck(){
  if(!current())return;
  sequence++;
  dismissNotice();
  checking=true;
  const list=$("#modal .rd-inbox");
  if(list)list.textContent="Загрузка…";
  refresh();
}
App.repairInbox={
  reset,refresh,recheck,
  render(){
    if(!eligible()){if(operator)reset();return}
    if(operator!==App.me.id){
      reset();operator=App.me.id;refresh();
    }
    draw();
  }
};
window.addEventListener("focus",refresh);
window.addEventListener("online",refresh);
document.addEventListener("visibilitychange",recheck);
setInterval(()=>{if(navigator.onLine)refresh()},60000);
ACT.rdInbox=mode=>{
  if(!current())return;
  const control=App.control?.snapshot();
  if(control&&mode!=='mentions'&&!count&&control.counts.all)return ACT.controlInbox();
  App.openModal(App.head("Упоминания в ремонте")+(control?`<button class="btn" data-act="controlInbox">Контроль сети · ${control.counts.all}</button>`:'')+'<div class="rd-inbox" aria-live="polite"></div>');
  recheck();
};
ACT.rdMentionOpen=async(id,btn)=>{
  if(!current()||opening||checking)return;
  const item=items.find(n=>n.id===id);
  if(!item){dismissNotice();return}
  const user=operator,fromAlert=btn.classList.contains("rd-alert");
  const valid=()=>current()&&operator===user&&btn.isConnected&&(!fromAlert||$("#scrim").hidden);
  opening=true;btn.disabled=true;
  try{
    const containsNote=()=>App.byId("repairs",item.repair_id)?.history?.some(h=>String(h.id)===item.history_id);
    if(!containsNote())await App.reload(["repairs"],{render:false});
    if(!valid())return;
    if(!containsNote())throw new Error("Заказ недоступен. Обновите данные.");
    const repair=await App.api.rpc("repair_mention_read",{p_id:id});
    if(!valid())return;
    if(repair!==item.repair_id)throw new Error("Нет доступа к этому заказу");
    if(!item.read_at){item.read_at=new Date().toISOString();count=Math.max(0,count-1)}
    dismissNotice();App.closeModal();
    if(App.ws!=="service"||App.ui.view!=="repairs")App.changeWorkspace("service","repairs");
    ACT.openRepair(repair);
  }catch(e){if(valid())App.toast(e.message)}
  finally{if(current()&&operator===user){opening=false;btn.disabled=false;draw();refresh()}}
};
})();
