/* iCase CRM v3 · приложение на телефоне: установка, работа без сети, сканер камерой, нижняя панель */
"use strict";
(function(){
const {S,$,esc,ACT}=App;

/* ---------- установка (PWA) ---------- */
App.standalone=()=>window.matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
App.isIOS=()=>/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
let deferred=null;
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferred=e;App.schedule&&App.schedule()});
window.addEventListener("appinstalled",()=>{deferred=null;App.toast("Приложение установлено");App.schedule()});
App.registerWorker=()=>{
  if("serviceWorker" in navigator&&(location.protocol==="https:"||location.hostname==="localhost"||location.hostname==="127.0.0.1")){
    navigator.serviceWorker.register("sw.js").then(reg=>{
      document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")reg.update().catch(()=>{})});
      const notifyUpdate=()=>{
        App.banner("Вышло обновление приложения — ","");
        const b=document.getElementById("banner");
        if(b&&!b.querySelector("[data-sw-reload]")){
          const btn=document.createElement("button");
          btn.type="button";btn.className="btn sm pri";btn.dataset.swReload="1";btn.style.marginLeft="8px";
          btn.textContent="Обновить сейчас";btn.onclick=()=>location.reload();
          b.append(btn);
        }
      };
      if(reg.waiting&&navigator.serviceWorker.controller)notifyUpdate();
      reg.addEventListener("updatefound",()=>{const w=reg.installing;if(!w)return;w.addEventListener("statechange",()=>{
        if(w.state==="installed"&&navigator.serviceWorker.controller)notifyUpdate()})});
    }).catch(()=>{});
  }
};
const dismissed=()=>{try{return localStorage.getItem("icase_install_hide")==="1"}catch(e){return false}};
App.installCard=()=>{if(App.standalone()||dismissed()||!window.matchMedia("(max-width:760px), (pointer:coarse)").matches)return "";
  if(!deferred&&!App.isIOS())return "";
  return `<div class="card installcard"><img src="icons/icon-192.png" alt="" width="44" height="44"><div><b>iCase на главный экран</b><p class="muted">Открывается как приложение, сканирует штрихкоды и IMEI камерой.</p></div>
    <div class="acts"><button class="btn sm ghost" data-act="installHide">Не сейчас</button><button class="btn sm pri" data-act="appInstall">Установить</button></div></div>`};
ACT.installHide=()=>{try{localStorage.setItem("icase_install_hide","1")}catch(e){}App.render()};
ACT.appInstall=async()=>{
  if(deferred){deferred.prompt();const r=await deferred.userChoice.catch(()=>null);deferred=null;if(r&&r.outcome==="accepted")App.toast("Устанавливаем…");App.render();return}
  if(App.standalone())return App.toast("Приложение уже установлено");
  App.openModal(App.head("Установка на телефон")+(App.isIOS()?
    `<ol class="steps"><li>Откройте CRM в <b>Safari</b> (в других браузерах iPhone установка недоступна).</li><li>Нажмите <b>«Поделиться»</b> — квадрат со стрелкой вверх внизу экрана.</li><li>Выберите <b>«На экран „Домой“»</b> и нажмите <b>«Добавить»</b>.</li></ol>`:
    `<ol class="steps"><li>Откройте CRM в <b>Chrome</b>.</li><li>Нажмите меню <b>⋮</b> справа вверху.</li><li>Выберите <b>«Установить приложение»</b> или «Добавить на главный экран».</li></ol>`)
    +`<p class="muted">Вход и данные те же, что в CRM на компьютере. Обновления приходят сами.</p><div class="acts"><button class="btn pri" data-act="close">Понятно</button></div>`)};
const dash=App.VIEWS.dashboard;if(dash){const r0=dash.render.bind(dash);dash.render=function(){return App.installCard()+r0()}}

/* ---------- нет сети ---------- */
let offShown=false;
function netState(){if(App.restoredPos)return;if(!navigator.onLine){offShown=true;if(App.ui.view==="pos"&&App.localPos)return;App.banner("Нет интернета. Данные на экране могут быть устаревшими, сохранение не выполнится — дождитесь связи.","warn")}
  else if(offShown){offShown=false;App.banner("");if(App.me.role&&App.reload)App.reload(App.COLS).then(()=>App.toast("Связь восстановлена, данные обновлены")).catch(()=>{})}}
window.addEventListener("online",netState);window.addEventListener("offline",netState);
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&!navigator.onLine)netState()});

/* ---------- сканер камерой ---------- */
const FORMATS=["ean_13","ean_8","upc_a","upc_e","code_128","code_39","code_93","itf","codabar","qr_code","data_matrix"];
let zxingP=null;
function loadZXing(){if(window.ZXing)return Promise.resolve(window.ZXing);if(zxingP)return zxingP;
  zxingP=new Promise((ok,no)=>{const s=document.createElement("script");s.src="js/vendor/zxing.min.js";s.onload=()=>ok(window.ZXing);s.onerror=()=>{zxingP=null;no(new Error("Не загрузился модуль сканера"))};document.head.appendChild(s)});return zxingP}
/* распознаватель: встроенный BarcodeDetector (Android/Chrome), иначе ZXing (iPhone и прочие) */
App.makeDecoder=async()=>{
  if("BarcodeDetector" in window){try{const sup=await window.BarcodeDetector.getSupportedFormats();const f=FORMATS.filter(x=>sup.includes(x));
    if(f.includes("ean_13")||f.includes("code_128")){const d=new window.BarcodeDetector({formats:f});return {kind:"native",decode:async src=>{const r=await d.detect(src);return r.length?r[0].rawValue:null}}}}catch(e){}}
  const Z=await loadZXing();const hints=new Map();const F=Z.BarcodeFormat;
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS,[F.EAN_13,F.EAN_8,F.UPC_A,F.UPC_E,F.CODE_128,F.CODE_39,F.CODE_93,F.ITF,F.CODABAR,F.QR_CODE,F.DATA_MATRIX]);
  hints.set(Z.DecodeHintType.TRY_HARDER,true);
  const reader=new Z.MultiFormatReader();reader.setHints(hints);
  return {kind:"zxing",decode:async canvas=>{try{const lum=new Z.HTMLCanvasElementLuminanceSource(canvas);const bmp=new Z.BinaryBitmap(new Z.HybridBinarizer(lum));
    return reader.decodeWithState(bmp).getText()}catch(e){return null}finally{reader.reset()}}}};

/* куда отдать код: поле сканирования на экране, иначе — поиск по базе */
const SCAN_SEL=".uscan,[data-rscan],[data-uscan],#dpCode,#dpPart,#rImei,#dlCode,#posTiI,#uImei,#posQ,#rcvQ,#dQ,#niBar,#poQ,#ppQ,#rpQ,#rqQ,#serviceStockQ,#wQ,#lQ,#repQ,#mQ";
let lastFocus=null;
document.addEventListener("focusin",e=>{const t=e.target;if(t.matches&&t.matches("input")&&t.matches(SCAN_SEL))lastFocus=desc(t)});
function desc(el){return el.id?"#"+el.id:el.dataset.rscan!=null?`[data-rscan="${el.dataset.rscan}"]`:el.dataset.uscan!=null?`[data-uscan="${el.dataset.uscan}"]`:null}
const vis=el=>el&&el.offsetParent!==null&&!el.disabled&&!el.readOnly;
function target(){
  const modalOpen=!$("#scrim").hidden,root=modalOpen?$("#modal"):$("#view");
  if(lastFocus){const el=root.querySelector(lastFocus);if(vis(el))return el}
  return [...root.querySelectorAll(SCAN_SEL)].find(vis)||null}
function feed(el,code){el.focus({preventScroll:true});el.value=code;el.dispatchEvent(new Event("input",{bubbles:true}));
  el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",keyCode:13,which:13,bubbles:true,cancelable:true}))}
/* поиск кода по всей базе: экземпляр, товар, ремонт, продажа */
App.lookupCode=code=>{const c=String(code||"").trim();if(!c)return false;const lc=c.toLowerCase();
  const service=App.ws==="service";
  const u=!service&&App.findUnit&&App.findUnit(c);if(u){ACT.openUnit(u.id);return true}
  const open=(fn,id)=>{
    if(!fn){App.toast("Раздел ещё загружается…");return false}
    fn(id);return true;
  };
  const p=App.findByCode(c,service?p=>App.servicePart(p,App.serviceWh()):null);if(p)return open(service?ACT.rdStock:ACT.openProduct,p.id);
  const r=S.repairs.find(x=>String(x.num||"").toLowerCase()===lc||(x.imei&&String(x.imei).trim().toLowerCase()===lc));if(r)return open(ACT.openRepair,r.id);
  const s=S.sales.find(x=>String(x.num||"").toLowerCase()===lc);if(s&&ACT.openSale){ACT.openSale(s.id);return true}
  const g=$("#gsearch");if(g){g.value=c;g.dispatchEvent(new Event("input",{bubbles:true}));g.focus()}
  App.toast("Код «"+c+"» в базе не найден");return false};

let cam=null;
function beep(){try{const A=window.AudioContext||window.webkitAudioContext;if(!A)return;const a=cam&&cam.audio||(cam&&(cam.audio=new A()));if(!a)return;
  const o=a.createOscillator(),g=a.createGain();o.frequency.value=1400;g.gain.value=.08;o.connect(g);g.connect(a.destination);o.start();o.stop(a.currentTime+.08)}catch(e){}}
/* opts: {onCode(code)→true чтобы продолжать, title} */
App.scan=async(opts={})=>{
  if(cam)return;
  const box=document.createElement("div");box.className="camscrim";box.innerHTML=`<div class="cam" role="dialog" aria-modal="true" aria-label="Сканер">
    <video playsinline muted autoplay></video><div class="camframe"><i></i></div>
    <div class="camtop"><b>${esc(opts.title||"Наведите на штрихкод, IMEI или QR")}</b><button class="btn ghost" data-cam="close" aria-label="Закрыть">${App.ico("x","sm")}</button></div>
    <p class="camstatus" role="status" hidden></p>
    <div class="camlast" hidden></div>
    <div class="cambot"><div class="camtype" hidden><input type="text" autocomplete="off" placeholder="Код, IMEI или S/N" aria-label="Код, IMEI или серийный номер"><button class="btn pri" data-cam="ok">Ввести</button></div>
    <div class="camactions"><button class="btn" data-cam="torch" hidden>Фонарик</button><button class="btn" data-cam="flip" hidden>Сменить камеру</button><button class="btn" data-cam="retry" hidden>Повторить запуск</button><button class="btn" data-cam="type">Ввести вручную</button></div></div></div>`;
  const session=cam={box,stream:null,facing:"environment",timer:0,last:"",lastAt:0,focus:document.activeElement};
  document.body.appendChild(box);
  const video=box.querySelector("video"),canvas=document.createElement("canvas");
  const message=box.querySelector(".camstatus"),manual=box.querySelector(".camtype"),input=manual.querySelector("input");
  const button=k=>box.querySelector(`[data-cam="${k}"]`);
  let decoder,ctx,attempt=0;
  function status(text){message.textContent=text;message.hidden=!text}
  function failed(text,retry=true){
    clearTimeout(session.timer);
    stopStream(session);
    video.srcObject=null;
    button("flip").hidden=button("torch").hidden=true;
    button("retry").hidden=!retry;
    status(text);
    manual.hidden=false;
  }
  box.addEventListener("click",e=>{const b=e.target.closest("[data-cam]");if(!b)return;const k=b.dataset.cam;
    if(k==="close")return App.scanStop();
    if(k==="flip"){session.facing=session.facing==="environment"?"user":"environment";return start()}
    if(k==="retry")return start();
    if(k==="torch"){const t=session.stream?.getVideoTracks()[0],on=!b.classList.contains("on");
      t?.applyConstraints({advanced:[{torch:on}]}).then(()=>b.classList.toggle("on",on)).catch(()=>{});return}
    if(k==="type"){manual.hidden=false;input.focus();return}
    if(k==="ok"){const v=input.value.trim();input.value="";if(v)got(v,true)}});
  input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();button("ok").click()}});
  button("close").focus();
  async function start(){
    const current=++attempt;
    const active=()=>cam===session&&current===attempt;
    if(!navigator.mediaDevices?.getUserMedia){failed("Камера недоступна в этом браузере. Введите код вручную.",false);return}
    clearTimeout(session.timer);
    stopStream(session);
    button("flip").hidden=button("torch").hidden=button("retry").hidden=true;
    button("torch").classList.remove("on");
    status("Запускаем камеру…");
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:session.facing}}});
      if(!active()){stream.getTracks().forEach(t=>t.stop());return}
      session.stream=stream;
      video.srcObject=stream;
      await video.play();
      if(!active())return;
      decoder=decoder||await App.makeDecoder();
      if(!active())return;
      if(decoder.kind!=="native")ctx=canvas.getContext("2d",{willReadFrequently:true});
      const track=stream.getVideoTracks()[0];
      button("torch").hidden=!track?.getCapabilities?.().torch;
      button("flip").hidden=false;
      status("");
      tick(current);
    }catch(error){
      if(!active())return;
      if(error.name==="NotAllowedError"||error.name==="SecurityError")failed("Разрешите CRM доступ к камере в настройках браузера. Затем повторите запуск.");
      else if(error.name==="NotFoundError")failed("Камера на устройстве не найдена. Введите код вручную.");
      else if(error.name==="NotReadableError")failed("Камера занята. Закройте приложение, которое её использует, и повторите запуск.");
      else failed(error.message||"Камера не запустилась. Повторите запуск или введите код вручную.");
    }
  }
  function got(code,manual){
    const now=Date.now();if(!manual&&code===session.last&&now-session.lastAt<2500)return;session.last=code;session.lastAt=now;
    if(navigator.vibrate)navigator.vibrate(60);beep();
    const more=opts.onCode?opts.onCode(code):false;
    const l=box.querySelector(".camlast");l.hidden=false;l.textContent="✓ "+code;
    if(!more&&cam===session)App.scanStop()}
  async function tick(current){
    if(cam!==session||attempt!==current)return;
    if(video.readyState>=2&&video.videoWidth){
      try{let code;
        if(decoder.kind==="native")code=await decoder.decode(video);
        else{
          const vw=video.videoWidth,vh=video.videoHeight,w=Math.min(vw,960),h=Math.round(w*vh/vw);canvas.width=w;canvas.height=h;ctx.drawImage(video,0,0,w,h);code=await decoder.decode(canvas)}
        if(code&&cam===session&&attempt===current)got(String(code).trim());
      }catch(e){}
    }
    if(cam===session&&attempt===current)session.timer=setTimeout(()=>tick(current),decoder.kind==="native"?120:200);
  }
  await start();
};
function stopStream(session){session.stream?.getTracks().forEach(t=>t.stop());session.stream=null}
App.scanStop=()=>{
  if(!cam)return;
  const {box,focus,audio,timer}=cam;
  const restore=box.contains(document.activeElement)||document.activeElement===document.body;
  clearTimeout(timer);stopStream(cam);audio?.close().catch(()=>{});box.remove();cam=null;
  if(restore&&vis(focus)&&!focus.closest("[inert]"))focus.focus({preventScroll:true});
};
window.addEventListener("pagehide",App.scanStop);
document.addEventListener("keydown",e=>{
  if(!cam)return;
  if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();App.scanStop()}
  if(e.key==="Tab"){
    const stops=[...cam.box.querySelectorAll("button,input")].filter(vis),end=e.shiftKey?stops[0]:stops.at(-1);
    if(document.activeElement===end||!stops.includes(document.activeElement)){
      e.preventDefault();(e.shiftKey?stops.at(-1):stops[0]).focus();
    }
  }
},true);

/* универсальная кнопка «Скан»: в поле на экране, а если поля нет — поиск по базе */
ACT.camScan=id=>{
  if(!id&&App.workflowPilot?.()&&App.ui.view==="pos"&&$("#scrim").hidden&&!vis($("#posQ"))&&!vis(target())){
    App.ui.posStep="catalog";App.render();id="posQ";
  }
  const el=id?document.getElementById(id):target();
  if(vis(el)){const multi=el.matches(".uscan,[data-rscan],[data-uscan],#rcvQ");const key=desc(el);
    const inModal=!$("#scrim").hidden,root=inModal?$("#modal"):$("#view"),view=App.ui.view;
    return App.scan({title:multi?"Сканируйте подряд — каждый код добавится":"Наведите на штрихкод или IMEI",onCode:code=>{
      const sameScreen=()=>view===App.ui.view&&inModal===!$("#scrim").hidden;
      const cur=key?root.querySelector(key):el;
      if(!sameScreen()||!vis(cur))return false;
      feed(cur,code);
      return multi&&sameScreen()&&(!key||vis(root.querySelector(key)));}})}
  App.scan({onCode:code=>{App.lookupCode(code);return false}})};

/* ---------- нижняя панель на телефоне ---------- */
const TABS=[["pos","Касса"],["repairs","Ремонт"],["__scan","Скан"],["tasks","Задачи"],["__more","Ещё"]];
const ICON=v=>{if(v==="__scan")return '<path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3"/><path d="M7 8v8M10 8v8M13 8v8M17 8v8"/>';
  if(v==="__more")return '<path d="M4 6h16M4 12h16M4 18h16"/>';const n=App.NAV.find(x=>x[0]===v);return n?n[2]:""};
function drawTabs(){let bar=document.getElementById("tabbar");const app=document.querySelector(".app");if(!app||app.hidden||!App.me.role||App.posStartup==="core"||App.posStartup==="search"){if(bar)bar.hidden=true;return}
  if(!bar){bar=document.createElement("nav");bar.id="tabbar";bar.className="tabbar";bar.setAttribute("aria-label","Быстрые разделы");app.appendChild(bar)}
  bar.hidden=false;const v=App.ui.view;
  const pilot=App.workflowPilot?.();
  const items=(App.wsTabs?App.wsTabs():TABS).filter(([k])=>pilot||k.startsWith("__")||App.navAllowed(k));
  const due=App.tasksDue?App.tasksDue():0,reps=S.repairs.filter(r=>App.ACTIVE&&App.ACTIVE.includes(r.status)).length;
  const html=items.map(([k,l])=>{const badge=k==="tasks"&&due?`<em>${due}</em>`:k==="repairs"&&reps?`<em>${reps}</em>`:"";
    if(k==="__scan")return `<button type="button" class="tb scan" data-act="camScan"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON(k)}</svg></span>${l}</button>`;
    if(k==="__more")return `<button type="button" class="tb" data-act="menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">${ICON(k)}</svg>${l}</button>`;
    if(pilot&&!App.workspaceFor(k))return `<button type="button" class="tb" disabled aria-label="${l} — недоступно"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">${ICON(k)}</svg>${l}</button>`;
    return `<a class="tb${v===k?" on":""}" href="#${k}"${v===k?' aria-current="page"':""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON(k)}</svg>${l}${badge}</a>`}).join("");
  if(bar.innerHTML!==html)bar.innerHTML=html}
const r0=App.render;App.render=function(){const out=r0.apply(this,arguments);drawTabs();return out};

/* ярлыки с иконки приложения: #scan открывает сканер после входа */
let scanOnStart=location.hash==="#scan";
if(scanOnStart)history.replaceState(null,"",location.pathname+location.search+"#dashboard");
const rt=App.route;App.route=function(){const out=rt.apply(this,arguments);if(scanOnStart&&App.me.role){scanOnStart=false;setTimeout(()=>ACT.camScan(),300)}return out};
})();
