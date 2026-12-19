/* iCase CRM v3 · проверка заполнения форм: обязательные поля, телефоны, email, IMEI, суммы, даты.
   Правила привязаны к кнопке сохранения (data-act). Перед её действием поля проверяются; ошибки показываются
   под полем, курсор встаёт в первое неверное поле, действие не выполняется. Скрытые поля не проверяются. */
"use strict";
(function(){
const digits=v=>String(v||"").replace(/\D/g,"");
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const num=v=>Number(String(v).replace(",",".").replace(/\s/g,""));
function webAddress(v,secure){
  try{
    if(/^https?:\/\/[^/\s]/i.test(v)&&!/[\s\\]/.test(v)){
      const u=new URL(v);
      if(u.hostname&&!u.username&&!u.password&&(!secure||u.protocol==="https:"))return "";
    }
  }catch{/* ошибка формата */}
  return secure?"Укажите полный адрес с https://":"Укажите полный адрес с https:// или http://";
}
function taxId(s){
  const v=s.replace(/\s/g,"");
  const matches=weights=>weights.reduce((sum,w,i)=>sum+w*Number(v[i]),0)%11%10===Number(v[weights.length]);
  if(!/^(?:\d{10}|\d{12})$/.test(v))return "ИНН: 10 или 12 цифр";
  const valid=v.length===10?matches([2,4,10,3,5,9,4,6,8]):
    matches([7,2,4,10,3,5,9,4,6,8])&&matches([3,7,2,4,10,3,5,9,4,6,8]);
  return valid&&!/^0+$/.test(v)?"":"Проверьте контрольные цифры ИНН";
}

/* проверки: возвращают текст ошибки или "" (пустое значение проверяет только req) */
const T={
  phone:v=>App.validPhone(v)?"":"Телефон: 10 цифр, например +7 900 123-45-67",
  email:v=>App.validEmail(v)?"":"Email в виде name@example.ru",
  url:v=>webAddress(v,false),https:v=>webAddress(v,true),
  imei:v=>{const d=v.replace(/\s/g,"");if(!/^\d{15}$/.test(d))return "IMEI — 15 цифр";return App.luhnOk(d)?"":"IMEI с ошибкой: не сходится контрольная цифра"},
  imeiSn:v=>{const d=v.replace(/\s/g,"");if(/^\d+$/.test(d))return T.imei(d);return /^[A-Za-z0-9]{8,14}$/.test(d)?"":"Серийный номер: 8–14 латинских букв и цифр"},
  serial:v=>/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(v)?"":"Проверьте серийный номер",
  money:v=>{const n=num(v);return !isFinite(n)?"Введите число":n<0?"Не может быть меньше нуля":n>1e8?"Слишком большая сумма":n!==App.kopeks(n)/100?"Укажите сумму до копейки":""},
  pos:v=>{const n=num(v);return !isFinite(n)?"Введите число":n<=0?"Должно быть больше нуля":n>1e8?"Слишком большая сумма":n!==App.kopeks(n)/100?"Укажите сумму до копейки":""},
  signed:v=>{const n=num(v);return !isFinite(n)?"Введите число":Math.abs(n)>1e8?"Слишком большая сумма":n!==App.kopeks(n)/100?"Укажите сумму до копейки":""},
  int:v=>{const n=num(v);return !Number.isInteger(n)?"Целое число":n<0?"Не может быть меньше нуля":n>100000?"Слишком большое число":""},
  posint:v=>{const n=num(v);return !Number.isInteger(n)||n<1?"Целое число от 1":n>100000?"Слишком большое число":""},
  nonzero:v=>{const n=num(v);return !Number.isSafeInteger(n)||n===0||Math.abs(n)>2147483647?"Целое число, не ноль (минус — списать)":""},
  rate:v=>num(v)>10?"Ставка эквайринга до 10 %":"",
  pct:v=>{const n=num(v);return !isFinite(n)||n<0||n>100?"От 0 до 100 %":""},
  batt:v=>/^\d{1,3}$/.test(v)&&+v<=100?"":"Ёмкость АКБ — целое число от 0 до 100",
  date:v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&!v.startsWith("0000")&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?"":"Неверная дата",
  future:v=>T.date(v)||(v<today()?"Дата уже прошла":""),
  past:v=>T.date(v)||(v>today()?"Дата ещё не наступила":v<"1900-01-01"?"Проверьте год":""),
  year:v=>{const n=num(v);return Number.isInteger(n)&&n>=2000&&n<=new Date().getFullYear()+2?"":"Год от 2000 до "+(new Date().getFullYear()+2)},
  name2:v=>v.trim().split(/\s+/).length>=2?"":"Фамилия и имя полностью — нужно для договора",
  passport:v=>/^\d{10}$/.test(v.replace(/\s/g,""))?"":"Серия и номер паспорта: 10 цифр, например 4510 123456",
  inn:taxId,
  ogrnip:v=>/^[1-9]\d{14}$/.test(v)&&Number(v.slice(0,14))%13%10===Number(v[14])?"":"Проверьте 15 цифр ОГРНИП",
  pass8:v=>v.length>=8?"":"Пароль — не меньше 8 символов",
};
const LEN={text:200,textarea:2000,tel:20,email:120};
const receive={rcvInvT:"money",rcvExtra:"money"};
const finConfig={fcCard:"req money rate",fcSbp:"req money rate",fcTr:"req money rate",fcLim:"req pos"};

/* правила форм: кнопка → поле → "req тип" */
const R=App.FORM_RULES={
  saveRepair:{rPhone:"req phone",rEmail:"email",rImei:"imeiSn",rDevice:"req",rProblem:"req",rEst:"money",rPre:"money",rDue:"future",rWar:"int"},
  odApply:{odFrom:"date",odTo:"date"},
  stockFilters:{sf_pmin:"money",sf_pmax:"money",sf_batt:"batt"},
  pzSave:{pzPhone:"req phone",pzPrice:"req pos",pzDue:"future",pzDep:"money"},
  taskSave:{tkT:"req",tkD:"future",tkPh:"phone"},
  taskUpdate:{tkT:"req",tkD:"date",tkPh:"phone"},
  lostSave:{lReq:"req",lQty:"posint"},
  dealSave:{dlPhone:"req phone",dlName:"req name2",dlDoc:"req passport",dlIssD:"past",dlBirth:"past",dlDev:"req",dlCode:"req imeiSn",dlBatt:"batt",dlAmt:"req pos",dlPrice:"money",dlTerm:"posint"},
  debtCreate:{dnCp:"req",dnAmt:"req pos",dnDue:"date"},
  debtSave:{dAmt:"req pos",dDue:"date"},
  finCfgSave:finConfig,psnAdd:finConfig,psnDel:finConfig,
  lySave:{lyEarn:"req pct money",lyMax:"req pct money",lyWel:"int"},
  finOpSave:{foAmt:"req pos",foDate:"req date",foAcc:"req",foTo:"req"},
  payRuleSave:{prBase:"money",prShift:"money",prSales:"pct money",prProfit:"pct money",prWorks:"pct money"},
  accSave:{acName:"req",acOpen:"signed"},
  fcatSave:{ctName:"req"},
  catSave:{kName:"req"},
  pointSave:{ptName:"req",ptPhone:"phone"},
  whSave:{wName:"req",wOrder:"int"},
  svcSave:{vName:"req",vPrice:"req money"},
  supSave:{uName:"req",uInn:"inn",uPhone:"phone"},
  rcvSupSave:{nsName:"req",nsPhone:"phone"},
  rcvNewItemSave:{niName:"req",niCost:"money",niPrice:"money",niQty:"req posint"},
  saveClient:{cName:"req",cPhone:"req phone",cPhone2:"phone",cEmail:"email",cBirth:"past",cDisc:"pct money"},
  waitSave:{wPhone:"req phone",wReq:"req",wQty:"posint",wMax:"money"},
  cashMoveOk:{cmSum:"req pos",cmNote:"req"},
  openShiftOk:{shCash:"req money"},
  closeShiftOk:{csCash:"req money"},
  modelSave:{mName:"req",mYear:"year",mSort:"int"},
  cpCreate:{cpPrice:"money",cpWarr:"int"},
  pcAdd:{pcName:"req",pcPrice:"req pos",pcQty:"req posint",pcCost:"money",pcWar:"int",pcSn:"serial"},
  staffCreate:{snName:"req",snEmail:"req email",snPhone:"phone",snPass:"req pass8"},
  staffEmailOk:{seEmail:"req email"},staffTmpOk:{tpPass:"req pass8"},
  planSave:{plName:"req",plAmt:"req pos",plDate:"req date"},
  rqSave:{rqQty:"req posint"},
  repPayOk:{rpAmt:"req pos"},
  repSvcAdd:{rsPrice:"money"},
  unitPrepOk:{ppLabor:"money"},
  pzCancelGo:{pcR:"req money"},
  pzPayGo:{ppAmt:"req pos"},
  pzEditGo:{peP:"req pos",peD:"date"},
  repCancelOk:{rcWhy:"req",rcFee:"money"},
  repIssueOk:{riFinal:"req money"},
  returnOk:{rAmount:"money"},
  saveProduct:{pName:"req",pSerial:"imeiSn",pCost:"money",pPrice:"money",pOld:"money",pAvito:"money",pQty:"int",pWarr:"int",pMin:"int",pBatt:"batt"},
  quickPriceSave:{qpPrice:"req money",qpCost:"money"},
  bulkEditApply:{bkPriceVal:"req signed",bkCostVal:"req money",bkMinVal:"req int",bkWarrVal:"req int"},
  saveUnit:{uImei:"imei",uImei2:"imei",uSn:"serial",uBatt:"batt",uPrice:"money",uu_cycles:"int"},
  usedModalSave:{um_cycles:"int",um_batt:"batt"},
  poSave:{poSup:"req",poDate:"date"},
  bonusAdj:{baAmt:"req nonzero",baNote:"req"},
  profSave:{prName:"req",prPhone:"phone"},
  profPass:{prOld:"req",prNew:"req pass8",prNew2:"req"},
  profEmail:{prEmail:"req email"},
  saveSettings:{sName:"req",sPhone:"phone",sInn:"inn",sOgrn:"ogrnip",sSite:"url",sRev:"url",sWarr:"int",sRw:"int",sStore:"int",sDead:"posint",sRcvM:"money",sRcvR:"req"},
  posPay:{posPhone:"phone",posTiA:"money",posTiI:"imeiSn"},
  posConfirm:{pay_bonus:"int",payGot:"money",payDue:"date"},
  posStockFixOk:{psfQty:"req posint",psfPrice:"req pos",psfFrom:"req"},
  prodReqGo:{prdNote:"req"},
  rcvPost:receive,rcvDraft:receive,
  dpAdd:{dpModel:"req",dpCost:"money",dpPrice:"money",dpBatt:"batt",dpu_cycles:"int"},
  ocrApplyGo:{ocrInvT:"money"},
  thermalTagPreview:{thermalCopies:"req posint"},
  soCustomAdd:{soCName:"req",soCPrice:"req money"},
  siSave:{siEst:"money"},siDone:{siEst:"money"},siRepair:{siEst:"money"},
  siteHookSave:{ssHook:"https",ssCmsUrl:"https"},siteKeys:{ssUrl:"https",ssCmsUrl:"https"},
  soSave:{soPhone:"req phone",soName:"req",soEmail:"email"},
  siBuyoutOk:{sibDev:"req",sibImei:"imeiSn",sibBat:"batt",sibAmt:"req pos",sibPrice:"money"},
  siPreorderOk:{siPzPrice:"req pos",siPzDep:"money",siPzDue:"date"},
};

// Повторяющиеся строки, в том числе без id. Проверяем только поля операции.
const docLines={'[data-lf=qty]':'req posint','[data-lf=counted]':'int','[data-lf=cost]':'req money',
  '[data-unf$="|battery_health"]':'batt','[data-unf$="|price"]':'money'};
const delivery={'[data-rl$="|qty"][min="0"]':'req int','[data-rl$="|qty"]:not([min="0"])':'req posint','[data-rl$="|price"],[data-rl$="|cost"],[data-ru$="|price"],input[data-rp]':'money','[data-ru$="|battery_health"]':'batt'};
const patents={'input[id^=pt_f],input[id^=pt_t]':'req date','input[id^=pt_c]':'money'};
const rows={
  tagPrint:{'[data-tagcopy]':'req int'},
  finCfgSave:patents,psnAdd:patents,psnDel:patents,
  rcvPost:delivery,rcvDraft:delivery,rcvDefApply:{'[data-rd=batt]':'batt'},
  stockDocSave:docLines,docPost:docLines,mpSave:{'input[data-mp]':'money'},
  poSave:{'.poq[data-k=qty]':'req posint','.poq[data-k=cost]':'req money'},
  soSave:{'[data-so-k=qty]':'req posint','[data-so-k=price]':'req money'},
  ocrApplyGo:{'[data-ocr$="|qty"]':'req posint','[data-ocr$="|cost"]':'req money','[data-ocr$="|salePrice"]':'money','[data-ocr$="|name"]':'req'},
  posConfirm:{'input[id^=pay_]:not(#pay_bonus)':'money'},returnOk:{'input[type=number][id^=rq]':'req int'},
  repIssueOk:{'input[id^=ri_]':'money'},pzSellGo:{'input[id^=ps_]':'money'},soPayOk:{'input[id^=sop_]':'money'}
};
function fields(root,act){
  const list=[];
  for(const [id,spec] of Object.entries(R[act]||{})){
    const el=root.querySelector('#'+id);if(el)list.push([el,spec]);
  }
  for(const [selector,spec] of Object.entries(rows[act]||{})){
    for(const el of root.querySelectorAll(selector))list.push([el,spec]);
  }
  return list;
}
const errors=new WeakMap();let errorId=0;
function holder(el){return el.closest(".fld,td,label.mini")||el.parentElement}
function setErr(el,msg){let m=errors.get(el);
  el.classList.toggle("inv",!!msg);el.setAttribute("aria-invalid",msg?"true":"false");
  if(!msg){
    if(m){
      const keep=(el.getAttribute("aria-describedby")||"").split(/\s+/).filter(id=>id&&id!==m.id);
      if(keep.length)el.setAttribute("aria-describedby",keep.join(" "));else el.removeAttribute("aria-describedby");
      m.remove();errors.delete(el);
    }
    return;
  }
  if(!m){
    m=document.createElement("small");m.className="ferr";m.id=el.id?el.id+"_err":"field_err_"+(++errorId);
    m.setAttribute("role","alert");holder(el).appendChild(m);errors.set(el,m);
    el.setAttribute("aria-describedby",[el.getAttribute("aria-describedby"),m.id].filter(Boolean).join(" "));
  }
  m.textContent=msg}
function active(el){
  if(el.matches(':disabled,[type=hidden]')||el.closest('[hidden],[data-ocr-row].off'))return false;
  if(el.id==="payGot"&&!num(App.val("pay_cash"))||el.id==="payDue"&&!num(App.val("pay_debt")))return false;
  if(el.getClientRects().length)return true;
  // Закрытый details не исключает значение из сохраняемых данных.
  if(!el.closest('details:not([open])'))return false;
  for(let n=el;n;n=n.parentElement){
    if(n.matches('details:not([open]) > :not(summary)'))continue;
    if(getComputedStyle(n).display==="none")return false;
  }
  return true;
}
App.valueError=(value,spec)=>{
  const v=String(value??"").trim(),parts=spec.split(/\s+/);
  if(!v)return parts.includes("req")?"Заполните поле":"";
  for(const p of parts){
    if(p==="req")continue;
    if(!Object.hasOwn(T,p))throw new Error("Неизвестное правило поля: "+p);
    if(["int","posint","nonzero","money","pos","signed","year"].includes(p)&&!/^[-+]?(?:(?:\d+|\d{1,3}(?:\s\d{3})+)(?:[.,]\d+)?|[.,]\d+)$/.test(v))return "Введите число";
    const error=T[p](v);if(error)return error;
    if(["money","pos","signed"].includes(p)&&!Number.isSafeInteger(App.amountCents(p==="signed"?v.replace(/^[-+]/,""):v)))return "Введите сумму до копейки, например 1 000,50";
  }
  return "";
};
function check(el,spec){
  if(el.validity?.badInput)return el.type==="date"?"Проверьте дату":"Введите число";
  const v=el.type==="checkbox"?(el.checked?"1":""):String(el.value||"").trim();
  if(!v&&["pPrice","pCost","qpCost"].includes(el.id)&&num(el.defaultValue)>0)
    return "Введите сумму или укажите 0 явно";
  const error=App.valueError(v,spec);
  if(!v||error)return error&&el.tagName==="SELECT"?"Выберите значение":error;
  if(el.validity?.rangeOverflow)return "Не больше "+el.max;
  if(el.validity?.rangeUnderflow)return "Не меньше "+el.min;
  if(el.hasAttribute("data-money")){
    if(el.max!==""&&num(v)>num(el.max))return "Не больше "+el.max;
    if(el.min!==""&&num(v)<num(el.min))return "Не меньше "+el.min;
  }
  if(el.validity?.patternMismatch)return "Проверьте формат";
  if(el.id==="prNew2"&&App.val("prNew")!==v)return "Пароли не совпадают";
  if(el.id==="foTo"&&App.val("foAcc")===v)return "Выберите другой счёт";
  if(el.id==="pOld"&&num(v)>0&&num(v)<=num(App.val("pPrice")))return "Старая цена должна быть выше текущей";
  if(el.id==="rPre"&&num(App.val("rEst"))>0&&num(v)>num(App.val("rEst")))return "Предоплата больше стоимости ремонта";
  if(el.id==="uImei2"&&App.val("uImei").replace(/\s/g,"")===v.replace(/\s/g,""))return "Второй IMEI совпадает с первым";
  if(el.id==="dlIssD"&&App.val("dlBirth")>v)return "Дата выдачи раньше даты рождения";
  if(el.id==="odTo"&&App.val("odFrom")>v)return "Дата окончания раньше начала периода";
  if(el.id==="sf_pmax"&&App.amountCents(App.val("sf_pmin"))>App.amountCents(v))return "Цена до меньше цены от";
  if(el.id.startsWith("pt_t")&&App.val("pt_f"+el.id.slice(4))>v)return "Окончание раньше начала патента";
  if(el.id==="pzDep"&&num(v)>num(App.val("pzPrice"))||el.id==="siPzDep"&&num(v)>num(App.val("siPzPrice")))return "Предоплата больше цены";
  const max=+el.getAttribute("maxlength")||LEN[el.type];if(max&&v.length>max)return "Не больше "+max+" символов";
  return ""}
App.validateField=(el,spec)=>{const msg=check(el,spec);setErr(el,msg);return !msg};
/* проверить форму кнопки act; вернуть true, если всё верно */
App.validateFor=(act,btn)=>{
  if(!R[act]&&!rows[act])return true;
  const root=btn?.closest?.('#modal,#view')||document;
  let first=null,n=0;
  for(const [el,spec] of fields(root,act)){
    if(!active(el)||act==='psnDel'&&btn?.closest('tr')?.contains(el))continue;
    if(!App.validateField(el,spec)){
      for(let d=el.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;
      n++;if(!first)first=el;
    }
  }
  if(first){first.focus({preventScroll:true});first.scrollIntoView({block:"center",inline:"nearest"});
    App.toast(n>1?"Проверьте выделенные поля: "+n:errors.get(first).textContent);return false}
  return true};

// Касса загружается отдельно. После каждого пакета защищаем также вызовы
// из горячих клавиш, сканера и других обработчиков, минующие data-act.
const guarded=new WeakSet();
App.guardForms=()=>{
  for(const act of new Set([...Object.keys(R),...Object.keys(rows)])){
    const fn=App.ACT[act];
    if(typeof fn!=="function"||guarded.has(fn))continue;
    const submit=function(...args){
      if(App.validateFor(act,args[1]))return fn.apply(this,args);
    };
    guarded.add(submit);App.ACT[act]=submit;
  }
};
App.guardForms();
App.guardedForm=fn=>guarded.has(fn);

/* разметка: звёздочка у обязательных, ограничения ввода, подсказки клавиатуры на телефоне */
function decorate(root){
  const acts=new Set([...root.querySelectorAll("[data-act],form[data-validate]")].map(b=>b.dataset.act||b.dataset.validate));
  for(const a of acts){if(!R[a]&&!rows[a])continue;
    for(const [el,spec] of fields(root,a)){if(el.dataset.vdone)continue;el.dataset.vdone="1";el.dataset.vrule=spec;
      const ps=spec.split(/\s+/);
      if(ps.includes("req")){const l=el.labels?.[0];if(l&&l.htmlFor&&!l.querySelector(".reqm"))l.insertAdjacentHTML("beforeend",' <span class="reqm" aria-hidden="true">*</span>');el.setAttribute("aria-required","true")}
      if(ps.includes("phone")){el.setAttribute("inputmode","tel");el.setAttribute("autocomplete","tel")}
      if(ps.includes("email")){el.setAttribute("inputmode","email");el.setAttribute("autocomplete","email")}
      if(ps.some(p=>["imei","passport","inn"].includes(p)))el.setAttribute("inputmode","numeric");
      if(ps.some(p=>["money","pos","int","posint","pct","batt"].includes(p))){if(!el.hasAttribute("min"))el.setAttribute("min",ps.includes("posint")?"1":"0")}
      if(ps.includes("pct")||ps.includes("batt"))el.setAttribute("max","100");
      if(ps.includes("rate"))el.max="10";
      if(el.type==="number"&&ps.some(p=>["money","pos","signed"].includes(p)))el.step="0.01";
      if(ps.some(p=>["int","posint","batt","nonzero"].includes(p))){el.setAttribute("step","1");el.setAttribute("inputmode","numeric")}
    }}
  root.querySelectorAll('input[type="number"]:not([inputmode])').forEach(el=>{
    el.inputMode=el.step==="1"&&el.min!==""&&Number(el.min)>=0?"numeric":"decimal";
  });
  root.querySelectorAll("input,textarea").forEach(el=>{if(el.hasAttribute("maxlength"))return;const m=LEN[el.tagName==="TEXTAREA"?"textarea":el.type];if(m)el.setAttribute("maxlength",m)});
}
let rq=0;const mo=new MutationObserver(()=>{if(rq)return;rq=requestAnimationFrame(()=>{rq=0;const m=document.getElementById("modal"),v=document.getElementById("view");if(m)decorate(m);if(v)decorate(v)})});
for(const id of ["modal","view"]){const el=document.getElementById(id);if(el)mo.observe(el,{childList:true,subtree:true})}
/* при вводе ошибка поля снимается, при уходе из поля — проверяется заново */
document.addEventListener("input",e=>{const t=e.target;if(t&&t.classList&&t.classList.contains("inv"))setErr(t,"")},true);
document.addEventListener("input",e=>{
  const field=e.target;
  if(!App.workflowPilot?.()||!(field instanceof HTMLInputElement)||e.isComposing)return;
  const rule=field.dataset.vrule||"";
  const phone=digits(field.value);
  const complete=/^[78]\d{10}$/.test(phone)||(/^\d{10}$/.test(phone)&&(!/^[78]/.test(phone)||e.inputType==="insertFromPaste"));
  if((field.type==="tel"||rule.split(" ").includes("phone"))&&complete&&App.validPhone(field.value)){
    const before=field.value,caret=field.selectionStart;
    const tail=digits(before.slice(caret??before.length)).length;
    const next=App.fmtPhone(before);
    if(next!==before){
      field.value=next;
      let end=next.length,left=tail;
      while(end>0&&left>0){if(/\d/.test(next[--end]))left--}
      field.setSelectionRange(end,end);
    }
  }
  if(/\bimei(?:Sn)?\b/.test(rule)){
    const ok=/^\d{15}$/.test(field.value)&&App.luhnOk(field.value);
    field.classList.toggle("imei-valid",!!ok);
    if(ok)field.setAttribute("aria-description","Контрольная цифра IMEI верна");
    else field.removeAttribute("aria-description");
  }
},true);
document.addEventListener("focusout",e=>{const t=e.target;if(!t||!t.dataset||!t.dataset.vrule)return;const v=String(t.value||"").trim();
  if(!active(t)||!v&&!t.validity?.badInput&&!t.classList.contains("inv"))return;setErr(t,check(t,t.dataset.vrule))},true);
})();
