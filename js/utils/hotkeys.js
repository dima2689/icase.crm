/* iCase CRM · Горячие клавиши POS-кассы на базе tinykeys (F2, F4, Escape, F8, F9) */
"use strict";
(function(){
const g=typeof globalThis!=="undefined"?globalThis:window;

const ALLOWED_IN_INPUT=new Set(["Escape","F2","F4","F8","F9"]);

function isEditableTarget(target){
  if(!target||typeof target!=="object")return false;
  const tag=String(target.tagName||"").toUpperCase();
  if(tag==="INPUT"||tag==="TEXTAREA"||tag==="SELECT")return true;
  if(target.isContentEditable)return true;
  return !!target.closest?.('[contenteditable="true"]');
}

function shouldIgnoreEvent(event){
  if(!event||event.repeat||event.isComposing)return true;
  if(isEditableTarget(event.target)&&!ALLOWED_IN_INPUT.has(event.key))return true;
  return false;
}

function shouldRunHotkey(event,keyName){
  if(!event||event.repeat||event.isComposing)return false;
  if(isEditableTarget(event.target)&&!ALLOWED_IN_INPUT.has(keyName))return false;
  return true;
}

function isModalOpen(){
  const scrim=document.getElementById("scrim");
  return !!(scrim&&!scrim.hidden);
}

function isOverlayBlockingPos(){
  return !!(isModalOpen()||document.getElementById("prv")||document.querySelector(".camscrim"));
}

function focusPosSearch(event){
  const App=g.App;
  if(!App||!shouldRunHotkey(event,"F2"))return false;
  if(isOverlayBlockingPos())return false;
  const onPos=App.ui?.view==="pos"||App.posStartup==="search";
  if(!onPos)return false;
  event.preventDefault();
  if(document.querySelector(".till.mp")&&App.ACT?.mpTab){
    App.ACT.mpTab("search");
    return true;
  }
  const q=document.getElementById("posQ");
  if(q&&!q.getClientRects().length&&App.ACT?.posStep){
    App.ACT.posStep("catalog");
  }
  const input=document.getElementById("posQ");
  if(input){
    input.focus({preventScroll:true});
    if(typeof input.select==="function"&&input.value)input.select();
    return true;
  }
  return false;
}

function triggerPosCheckout(event,mode){
  const App=g.App;
  if(!App||!shouldRunHotkey(event,mode==="cash"?"F8":mode==="noncash"?"F9":"F4"))return false;
  if(App.ui?.view!=="pos"||isOverlayBlockingPos())return false;
  if(App.posOperationsReady?.()===false)return false;
  if(!App.pos?.cart?.length)return false;
  if(typeof App.ACT?.posPay!=="function")return false;
  event.preventDefault();
  App.ACT.posPay(mode);
  return true;
}

function triggerPosPark(event){
  const App=g.App;
  if(!App||App.ui?.view!=="pos"||isOverlayBlockingPos())return false;
  if(App.posOperationsReady?.()===false||!App.pos?.cart?.length)return false;
  if(typeof App.ACT?.posPark!=="function")return false;
  event.preventDefault();
  App.ACT.posPark();
  return true;
}

function triggerCloseModal(event){
  const App=g.App;
  if(!App||!shouldRunHotkey(event,"Escape"))return false;
  if(event.defaultPrevented)return false;
  if(document.getElementById("prv")||document.querySelector(".camscrim"))return false;
  if(!isModalOpen())return false;
  event.preventDefault();
  App.closeModal?.();
  return true;
}

let unsubscribe=null;

function initHotkeys(targetWindow=g){
  const bindFn=g.tinykeys||g.Tinykeys?.tinykeys;
  if(typeof bindFn!=="function"||!targetWindow?.addEventListener)return null;
  if(unsubscribe)unsubscribe();
  unsubscribe=bindFn(targetWindow,{
    "F2":event=>focusPosSearch(event),
    "F4":event=>triggerPosCheckout(event),
    "Shift+F4":event=>triggerPosPark(event),
    "F8":event=>triggerPosCheckout(event,"cash"),
    "F9":event=>triggerPosCheckout(event,"noncash"),
    "Escape":event=>triggerCloseModal(event)
  },{
    ignore:shouldIgnoreEvent
  });
  return unsubscribe;
}

if(typeof window!=="undefined"){
  initHotkeys(window);
}

const api={
  active:!!unsubscribe,
  isEditableTarget,
  shouldIgnoreEvent,
  shouldRunHotkey,
  focusPosSearch,
  triggerPosCheckout,
  triggerPosPark,
  triggerCloseModal,
  initHotkeys,
  destroy(){if(unsubscribe){unsubscribe();unsubscribe=null;api.active=false}}
};

g.PosHotkeys=api;
if(g.App)g.App.hotkeys=api;
})();
