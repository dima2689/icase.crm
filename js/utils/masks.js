/* iCase CRM · Маски ввода на базе IMask (телефон, 15-значный IMEI, цены и суммы) */
"use strict";
(function(){
const g=typeof globalThis!=="undefined"?globalThis:window;

function rawText(inputOrVal){
  if(inputOrVal&&typeof inputOrVal==="object"&&"value" in inputOrVal)return String(inputOrVal.value||"");
  return String(inputOrVal??"");
}

function unmaskPhone(inputOrVal){
  const digits=rawText(inputOrVal).replace(/\D/g,"");
  if(!digits)return "";
  if(digits.length===11&&(digits[0]==="7"||digits[0]==="8"))return digits.slice(1);
  if(digits.length>10&&(digits[0]==="7"||digits[0]==="8"))return digits.slice(1,11);
  return digits.slice(0,10);
}

function unmaskImei(inputOrVal){
  const raw=rawText(inputOrVal).trim();
  if(!raw)return "";
  if(/[A-Za-z]/.test(raw))return raw.replace(/\s+/g,"").toUpperCase();
  return raw.replace(/\D/g,"").slice(0,15);
}

function unmaskPrice(inputOrVal){
  if(inputOrVal&&typeof inputOrVal==="object"&&inputOrVal._imask&&inputOrVal._imaskKind==="price"){
    const typed=inputOrVal._imask.typedValue;
    if(typeof typed==="number"&&Number.isFinite(typed))return Math.max(0,typed);
  }
  const clean=rawText(inputOrVal).replace(/[\s\u00a0\u202f]/g,"").replace(",",".");
  if(!clean)return 0;
  const n=Number(clean);
  return Number.isFinite(n)&&n>=0?n:0;
}

function destroyMask(el){
  if(!el||!el._imask)return;
  try{el._imask.destroy()}catch{}
  delete el._imask;
  delete el._imaskKind;
}

function syncMaskValue(el){
  if(el?._imask)try{el._imask.updateValue()}catch{}
}

function maskPhone(el){
  if(!el||!g.IMask||el.disabled||el.readOnly)return null;
  if(el._imask&&el._imaskKind==="phone")return el._imask;
  destroyMask(el);
  const inst=g.IMask(el,{
    mask:"+{7} (000) 000-00-00",
    lazy:true,
    prepareChar(ch,masked){
      if(!masked.value&&ch==="8")return "+7 ";
      return ch;
    }
  });
  el._imask=inst;
  el._imaskKind="phone";
  if(!el.dataset.maskBlurBound){
    el.dataset.maskBlurBound="1";
    el.addEventListener("blur",()=>{
      if(!el._imask||el._imaskKind!=="phone")return;
      if(!unmaskPhone(el.value)){
        el._imask.value="";
        if(el.value!==""){
          el.value="";
          el.dispatchEvent(new Event("input",{bubbles:true}));
        }
      }
    });
  }
  return inst;
}

function maskImei(el,{allowSerial=false}={}){
  if(!el||!g.IMask||el.disabled||el.readOnly)return null;
  const kind=allowSerial?"imei-sn":"imei";
  if(el._imask&&el._imaskKind===kind)return el._imask;
  destroyMask(el);
  const inst=allowSerial
    ?g.IMask(el,{
      mask:[
        {mask:"000000000000000",lazy:true},
        {mask:/^[A-Za-z0-9-]{0,18}$/}
      ],
      dispatch(appended,dynamicMasked){
        const next=(dynamicMasked.value+appended).trim();
        return /[A-Za-z-]/.test(next)?dynamicMasked.compiledMasks[1]:dynamicMasked.compiledMasks[0];
      }
    })
    :g.IMask(el,{
      mask:"000000000000000",
      lazy:true
    });
  el._imask=inst;
  el._imaskKind=kind;
  return inst;
}

function maskPrice(el){
  if(!el||!g.IMask||el.disabled||el.readOnly||el.type==="number")return null;
  if(el._imask&&el._imaskKind==="price")return el._imask;
  destroyMask(el);
  const maxAttr=el.getAttribute("max");
  const maxNum=maxAttr!==null&&maxAttr!==""&&Number.isFinite(Number(maxAttr))?Math.max(0,Number(maxAttr)):1e10;
  const inst=g.IMask(el,{
    mask:Number,
    scale:2,
    thousandsSeparator:" ",
    padFractionalZeros:false,
    normalizeZeros:true,
    radix:",",
    mapToRadix:[".",","],
    min:0,
    max:maxNum
  });
  el._imask=inst;
  el._imaskKind="price";
  return inst;
}

const STRICT_IMEI_IDS=new Set(["uImei","uImei2","sgImei","sgSecond"]);
const HYBRID_IMEI_IDS=new Set(["posTiI","rImei","dlCode","sibImei"]);

function detectFieldKind(el){
  if(!(el instanceof HTMLInputElement)||el.disabled||el.readOnly)return "";
  const explicit=el.dataset.mask;
  if(explicit==="none")return "";
  if(explicit==="phone"||explicit==="imei"||explicit==="imei-sn"||explicit==="price")return explicit;
  const rule=el.dataset.vrule||"";
  if(el.type==="tel"||/\bphone\b/.test(rule))return "phone";
  if(STRICT_IMEI_IDS.has(el.id)||/\bimei\b/.test(rule)&&!/\bimeiSn\b/.test(rule)&&el.id!=="dpCode")return "imei";
  if(HYBRID_IMEI_IDS.has(el.id))return "imei-sn";
  if(el.id==="dpCode"&&el.getAttribute("inputmode")==="numeric"&&!/[\s,;]/.test(el.value))return "imei";
  if(el.hasAttribute("data-money")&&!/\bsigned\b/.test(rule))return "price";
  return "";
}

function attachByKind(el,kind){
  const hadMask=!!(el&&el._imask&&el._imaskKind===kind);
  const s0=!hadMask&&el?el.selectionStart:null;
  const s1=!hadMask&&el?el.selectionEnd:null;
  let inst=null;
  if(kind==="phone")inst=maskPhone(el);
  else if(kind==="imei")inst=maskImei(el,{allowSerial:false});
  else if(kind==="imei-sn")inst=maskImei(el,{allowSerial:true});
  else if(kind==="price")inst=maskPrice(el);
  if(inst&&!hadMask&&s0!==null&&s1!==null){
    try{
      const maxLen=el.value.length;
      el.setSelectionRange(Math.min(s0,maxLen),Math.min(s1,maxLen));
      inst._saveSelection?.();
    }catch{}
  }
  return inst;
}

function isMalformedBulkInsert(kind,text){
  if(!text)return false;
  if(kind==="phone")return /[A-Za-zА-Яа-яЁё]/.test(text);
  if(kind==="imei")return /\D/.test(text);
  if(kind==="price"){
    if(/^-/.test(text.trim()))return true;
    if(!/^(?:\d+|\d{1,3}(?:[\s\u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(text.trim()))return true;
  }
  return false;
}

function unmask(elOrVal,explicitKind=""){
  const kind=explicitKind||(elOrVal instanceof HTMLInputElement?(elOrVal._imaskKind||detectFieldKind(elOrVal)):"");
  if(kind==="phone")return unmaskPhone(elOrVal);
  if(kind==="imei"||kind==="imei-sn")return unmaskImei(elOrVal);
  if(kind==="price")return unmaskPrice(elOrVal);
  return rawText(elOrVal).trim();
}

function bindRoot(root=document){
  if(!root?.querySelectorAll)return;
  root.querySelectorAll('[data-mask="phone"],[data-mask="imei"],[data-mask="imei-sn"],[data-mask="price"]').forEach(el=>{
    attachByKind(el,el.dataset.mask);
  });
}

if(typeof document!=="undefined"){
  document.addEventListener("keydown",e=>{
    const el=e.target;
    if(!(el instanceof HTMLInputElement)||e.ctrlKey||e.metaKey||e.altKey)return;
    const kind=detectFieldKind(el);
    if(!kind)return;
    const printable=e.key&&e.key.length===1;
    const deleting=e.key==="Backspace"||e.key==="Delete";
    if(!printable&&!deleting)return;
    el._maskKeyAt=Date.now();
    if(deleting&&!el._imask)return;
    const inst=attachByKind(el,kind);
    if(inst&&kind==="phone"&&printable&&e.key==="8"&&!unmaskPhone(el.value)){
      e.preventDefault();
      inst.value="+7 (";
      try{el.setSelectionRange(el.value.length,el.value.length)}catch{}
      el.dispatchEvent(new Event("input",{bubbles:true}));
    }
  },true);

  document.addEventListener("paste",e=>{
    const el=e.target;
    if(!(el instanceof HTMLInputElement))return;
    const kind=detectFieldKind(el);
    if(!kind)return;
    const pasted=e.clipboardData?.getData("text")||"";
    if(el.id==="dpCode"&&/[\s,;]/.test(pasted.trim())){
      destroyMask(el);
      return;
    }
    if(kind==="phone"&&pasted){
      const digits=pasted.replace(/\D/g,"");
      if((digits.length===11&&(digits[0]==="8"||digits[0]==="7"))||digits.length===10){
        e.preventDefault();
        const sub=digits.length===11?digits.slice(1):digits;
        const inst=maskPhone(el);
        if(inst){
          inst.value="+7"+sub;
          el.dispatchEvent(new Event("input",{bubbles:true}));
        }
        return;
      }
    }
    attachByKind(el,kind);
  },true);

  document.addEventListener("beforeinput",e=>{
    const el=e.target;
    if(!(el instanceof HTMLInputElement))return;
    const kind=el._imaskKind||detectFieldKind(el);
    if(!kind)return;
    if(e.inputType==="insertText"&&typeof e.data==="string"&&e.data.length>1){
      if(isMalformedBulkInsert(kind,e.data)){
        destroyMask(el);
        return;
      }
    }
  },true);

  document.addEventListener("input",e=>{
    const el=e.target;
    if(!(el instanceof HTMLInputElement)||!el._imask)return;
    if(el.value!==el._imask.displayValue&&typeof el._imask._onInput==="function"){
      el._imask._onInput(e);
      el._imask._saveSelection?.();
    }
  },true);
}

const api={
  maskPhone,
  maskImei,
  maskPrice,
  unmaskPhone,
  unmaskImei,
  unmaskPrice,
  unmask,
  syncMaskValue,
  destroyMask,
  attachByKind,
  detectFieldKind,
  bindRoot
};

g.PosMasks=api;
if(g.App){
  g.App.masks=api;
  g.App.unmaskedVal=(id,kind="")=>unmask(typeof document!=="undefined"?document.getElementById(id):null,kind);
}
})();
