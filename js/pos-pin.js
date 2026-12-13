/* A local unlock never creates a server session. */
"use strict";
(function(){
const {$,esc,ACT}=App;
const windowMs=12*60*60*1000,limit=5;
const loginRequired="Войдите с интернетом под своей учётной записью.";
const expired="Прошло 12 часов с проверки доступа. "+loginRequired;
const encoder=new TextEncoder();
let known=false,deadline=0,timer,needsLogin=false;
let owner,grant;
const binding=s=>JSON.stringify([s.operator,s.data.points[0].id,s.data.warehouses[0].id,s.data.shifts[0].id,s.verifiedAt]);
function within(at){
  const now=Date.now();
  return Number.isSafeInteger(at)&&at>0&&now>=at&&now-at<windowMs;
}
async function derive(pin,salt){
  const base=await crypto.subtle.importKey("raw",encoder.encode(pin),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},base,
    {name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
// Compare and update attempts atomically across tabs, after the async crypto work.
async function edit(operator,fn){
  const db=await App.posCache.database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("register","readwrite",{durability:"strict"});
    const store=tx.objectStore("register"),key="pin:"+operator;
    const snapshot=store.get("active"),record=store.get(key);
    let result,error;
    record.onsuccess=()=>{
      try{result=fn(record.result,snapshot.result,value=>store.put(value,key))}
      catch(e){error=e;tx.abort()}
    };
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(error||new Error("Не удалось проверить ПИН на устройстве"));
  });
}
function label(){return known?"Изменить ПИН":"Задать ПИН"}
function online(){
  clearTimeout(timer);
  deadline=0;needsLogin=false;known=false;owner=grant=null;
  const id=App.me.id;
  edit(id,(record,s,save)=>{
    if(record?.failures)save({...record,failures:0});
    return !!record;
  }).then(hasPin=>{
    if(App.me.id!==id||App.restoredPos)return;
    known=hasPin;
    const button=$("[data-act=pinSetup]");
    if(button)button.textContent=label();
  }).catch(()=>{});
}
function field(id,title){
  return '<div class="fld"><label for="'+id+'">'+title+'</label><input id="'+id+'" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" maxlength="6" required></div>';
}
ACT.pinSetup=()=>{
  if(App.localPos.offline())return App.toast("Для настройки ПИН подключитесь к сети");
  if(!App.openShift()||!App.can("sale"))return;
  const id=App.me.id,shift=App.openShift().id;
  App.openModal(App.head("ПИН для входа без сети")+
    '<form id="pinForm"><p>На этом устройстве ПИН открывает только сохранённую смену в течение 12 часов после проверки доступа.</p>'+
    field("newPosPin","Новый ПИН из 6 цифр")+field("repeatPosPin","Повторите ПИН")+
    '<div class="hint bad" id="pinError" role="alert"></div><div class="acts"><button class="btn pri" type="submit" id="savePosPin">Сохранить ПИН</button></div></form>');
  const form=$("#pinForm"),button=$("#savePosPin"),error=$("#pinError");
  form.onsubmit=async event=>{
    event.preventDefault();
    if(button.disabled)return;
    const pin=$("#newPosPin").value;
    if(!/^[0-9]{6}$/.test(pin)){error.textContent="Введите 6 цифр";return}
    if(pin!==$("#repeatPosPin").value){error.textContent="ПИН-коды не совпадают";return}
    button.disabled=true;error.textContent="";
    try{
      const salt=crypto.getRandomValues(new Uint8Array(16));
      const key=await derive(pin,salt);
      const signature=await crypto.subtle.sign("HMAC",key,encoder.encode(id));
      await App.verifyPinSetup(id,shift);
      if(!form.isConnected)return;
      await edit(id,(old,s,save)=>{
        if(!s||s.operator!==id||s.data.shifts[0]?.id!==shift||!within(s.verifiedAt)||App.localPos.offline())
          throw new Error("Сначала обновите сохранённую смену");
        save({salt,signature,failures:0,version:App.uuid()});
      });
      known=true;
      if(form.isConnected)App.closeModal();
      App.schedule();App.toast("ПИН сохранён на этом устройстве");
    }catch(e){error.textContent=e.message||loginRequired;button.disabled=false}
  };
};
function lock(){
  $(".app").hidden=true;
  $("#scrim").hidden=true;
  location.reload();
  return true;
}
function checkOperator(){
  if(!owner||!App.sessionOperator||owner===App.sessionOperator)return false;
  if(deadline)return lock();
  App.showLogin("",{error:loginRequired});
  return true;
}
function expire(){
  return !!deadline&&(!within(deadline-windowMs)||owner!==App.me.id&&App.restoredPos)&&lock();
}
async function validate(){
  if(!deadline)return true;
  if(expire()||checkOperator())return false;
  const expected=grant;
  const valid=await edit(owner,(r,s)=>s&&r&&r.version===expected.version&&
    binding(s)===expected.scope&&s.data.shifts[0].status==="open"&&r.failures<limit).catch(()=>false);
  if(grant!==expected)return false;
  if(valid&&!expire())return true;
  lock();return false;
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)validate()});
window.addEventListener("pageshow",validate);
async function offer(snapshot,unlock){
  const id=snapshot.operator,scope=binding(snapshot);
  const record=await edit(id,r=>r);
  if(!record)return false;
  owner=id;
  if(checkOperator())return true;
  const reason=!within(snapshot.verifiedAt)?expired:record.failures>=limit?loginRequired:"";
  if(reason){App.showLogin("",{error:reason});return true}
  const login=$("#login");
  $(".app").hidden=true;login.hidden=false;
  login.innerHTML='<form class="login-card" id="pinEntry"><div class="brand">'+App.logo()+'<span>Касса</span></div>'+
    '<h1>Вход без интернета</h1><p>Только сохранённая смена. Доступ до '+esc(App.dtt(new Date(snapshot.verifiedAt+windowMs).toISOString()))+'.</p>'+
    field("offlinePin","ПИН сотрудника")+'<div id="pinError" class="hint bad" role="alert"></div>'+
    '<button class="btn pri big" id="unlockRegister" type="submit">Открыть кассу</button>'+
    '<button class="btn ghost" id="onlineLogin" type="button">Войти с интернетом</button></form>';
  const form=$("#pinEntry"),input=$("#offlinePin"),button=$("#unlockRegister"),error=$("#pinError");
  $("#onlineLogin").onclick=()=>location.reload();
  input.focus();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(button.disabled||!/^[0-9]{6}$/.test(input.value))return;
    const pin=input.value;input.value="";button.disabled=true;error.textContent="";
    try{
      const key=await derive(pin,record.salt);
      const ok=await crypto.subtle.verify("HMAC",key,record.signature,encoder.encode(id));
      const result=await edit(id,(current,s,save)=>{
        if(!s||binding(s)!==scope||current?.version!==record.version||current.failures>=limit)
          throw new Error(loginRequired);
        if(!within(s.verifiedAt))throw new Error(expired);
        const failures=ok?0:current.failures+1;
        save({...current,failures});
        return {s,failures};
      });
      if(!form.isConnected)return;
      if(!ok){
        if(result.failures>=limit)throw new Error(loginRequired);
        error.textContent="Неверный ПИН. Осталось попыток — "+(limit-result.failures);
        button.disabled=false;input.focus();return;
      }
      if(checkOperator())return;
      grant={scope,version:record.version};
      deadline=result.s.verifiedAt+windowMs;
      timer=setTimeout(expire,Math.max(0,deadline-Date.now()));
      if(expire())return;
      await unlock(result.s);
      form.remove();
      if(navigator.onLine!==false)App.resumeRegister();
    }catch(e){error.textContent=e.message||loginRequired;input.disabled=true}
  };
  return true;
}
ACT.pinLogin=()=>location.reload();
App.registerPin={offer,online,expire,checkOperator,validate,active:()=>!!deadline,
  requireLogin(){needsLogin=true;App.schedule()},
  status(settings=false){
    if(!settings)return deadline&&needsLogin?'<button data-act="pinLogin" class="btn sm">Войти для отправки чеков</button>':"";
    if(deadline)return '<small>Вход по ПИН до '+esc(App.dtt(new Date(deadline).toISOString()))+'</small>';
    if(App.restoredPos||!crypto.subtle||App.localPos?.offline()||!App.can("sale"))return "";
    return '<button class="btn sm ghost" type="button" data-act="pinSetup">'+label()+'</button>';
  }};
})();
