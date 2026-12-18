/* Physical stock count. Areas are subtotals of one warehouse, never independent adjustments. */
"use strict";
(function(){
const {S,$,esc,money}=App;
const blank=x=>x===""||x==null;
const norm=x=>String(x||"").trim().toLowerCase();
const physical=(p,wh)=>p.stock?.[wh]||0;
const devices=(p,wh)=>App.grpOf(S.units,"productId",p.id).filter(u=>u.whId===wh&&["in_stock","reserved"].includes(u.status));
const sameIds=(ids,units)=>{const set=new Set(ids);return units.length===set.size&&units.every(u=>set.has(u.id))};
const validQty=x=>blank(x)||/^\d+$/.test(String(x))&&Number(x)<=2147483647;
const delta=l=>blank(l.counted)?null:l.counted-l.expected;
const amount=c=>Number.isSafeInteger(c)?money(c/100):"—";
const button=(cmd,text,id="",cls="")=>`<button type="button" class="btn sm ${cls}" data-inv="${cmd}" data-key="${esc(id)}">${text}</button>`;
function unitIndex(){
  const map=new Map();
  for(const u of S.units)for(const code of [u.imei,u.imei2,u.serialNo])if(code){
    const k=norm(code);map.set(k,map.has(k)&&map.get(k)!==u?null:u);
  }
  return map;
}
App.inventoryEditor=(d,status)=>{
  if(!App.can("stock"))return App.toast("Нет доступа к инвентаризации");
  if(d.countSize!=null&&d.countSize!==d.lines.length)return App.toast("Загрузились не все строки инвентаризации. Обновите данные");
  const ro=d.status!=="draft",cost=App.can("cost"),manager=App.can("docCancel");
  const zones=d.zones?.slice()||["Витрина 1"],lines=d.lines,byProduct=new Map();
  let zone=0,filter="all",limit=40,recent=null,busy=false,review=false;
  let units=unitIndex(),source=S.units;
  const product=l=>App.byId("products",l.productId);
  const allowed=p=>!p.archived&&(App.isServiceWarehouse(d.whTo)?App.servicePart(p,d.whTo)&&App.serviceStock.matches(p,d.catId):App.retailProduct(p)&&App.inCat(p,d.catId));
  function make(p){
    return {productId:p.id,name:p.name,expected:physical(p,d.whTo),cost:p.cost,costKnown:p.costKnown,serial:p.trackSerial,
      unitIds:p.trackSerial?devices(p,d.whTo).map(u=>u.id):[],parts:zones.map(()=>p.trackSerial?[]:null),counted:null,foundCodes:[]};
  }
  function add(p){const l=make(p);lines.push(l);byProduct.set(p.id,l);return l}
  for(const l of lines){
    const p=product(l);
    if(!d.id&&p){Object.assign(l,make(p))}
    l.serial=!!(p?.trackSerial||l.unitIds?.length||l.foundCodes?.length);
    if(!ro&&p){l.cost=p.cost;l.costKnown=p.costKnown}
    l.unitIds??=[];l.foundCodes??=[];
    if(!Array.isArray(l.parts)||l.parts.length!==zones.length||l.parts.some(v=>l.serial?!Array.isArray(v):!validQty(v))){
      l.parts=zones.map((_,i)=>l.serial?(i?[]:l.foundCodes.slice()):(i||blank(l.counted)?null:l.counted));
      if(!ro&&l.serial&&d.id)l.legacy=true;
    }
    byProduct.set(l.productId,l);
  }
  function recalc(l){
    if(l.serial){l.foundCodes=l.parts.flat();l.counted=l.foundCodes.length||null}
    else l.counted=l.parts.every(blank)?null:l.parts.reduce((sum,x)=>sum+Number(x),0);
  }
  function problem(l){
    const p=product(l);
    if(!p||p.archived)return "Товар недоступен";
    if(App.localPos?.reserved(d.whTo,p.id))return "Дождитесь отправки офлайн-чеков";
    if(l.legacy||l.serial!==!!p.trackSerial||l.expected!==physical(p,d.whTo)||delta(l)&&l.cost!==p.cost)return "Нужен повторный пересчёт";
    if(!l.serial)return l.parts.every(validQty)&&validQty(l.counted)?"":"Введите целое количество от нуля";
    const list=devices(p,d.whTo),seen=new Set(l.foundCodes.map(x=>units.get(norm(x))?.id));
    if(list.length!==l.expected||!sameIds(l.unitIds,list))return "Изменился состав устройств";
    if(seen.size!==l.foundCodes.length||list.filter(u=>seen.has(u.id)).length!==seen.size)return "Проверьте IMEI/SN";
    if(list.some(u=>u.status==="reserved"&&!seen.has(u.id)))return "Не найден резерв — проверьте предзаказ";
    return "";
  }
  const warehouses=App.whs().filter(w=>!App.reserveWh(w.id)).map(w=>[w.id,w.name]);
  if(!warehouses.some(([id])=>id===d.whTo))warehouses.unshift([d.whTo,App.whName(d.whTo)+" · недоступен"]);
  const cats=()=>App.isServiceWarehouse(d.whTo)?App.serviceStock.options():[["","Все категории"],...App.catOpts(false)];
  const history=[[d.by,d.createdAt,"Создал"],[d.postedBy,d.postedAt,"Провёл"],[d.cancelledBy,d.cancelledAt,"Отменил"]]
    .filter(([,at])=>at).map(([id,at,label])=>`${label}: ${esc(App.nameOf(id))} · ${App.dtt(at)}`).join("<br>");
  App.openModal(App.head("Инвентаризация "+esc(d.num),status)+`<div id="invCount">
    ${ro?`<b>${esc(App.whName(d.whTo))}</b> ${esc(d.note||"")}`:`<div class="iv-tools">
      ${App.sel("dTo",warehouses,d.whTo,'aria-label="Склад"')}${App.sel("dCat",cats(),d.catId,'aria-label="Категория"')}
      ${button("fill","Заполнить по учёту")}</div>
      <div class="iv-tools iv-zone"><select id="ivZone" aria-label="Считать на витрине"></select><input id="ivName" maxlength="60" aria-label="Название витрины">${button("addZone","+ Витрина")}</div>
      <div class="iv-scan"><div class="fld"><input id="dQ" type="search" autocomplete="off" placeholder="Штрихкод, IMEI, S/N или товар" aria-label="Сканировать или найти товар"><div class="pick" id="dPick" hidden></div></div>${button("cam",App.ico("photo","sm")+" Камера","","pri")}</div>
      <div id="ivFeedback" role="status">Сканируйте по одному. Для устройств нужен IMEI или S/N.</div>`}
    <div id="ivSummary"></div><div id="ivFilters" class="iv-filters"></div>
    <div id="ivRows"></div>
    ${ro?"":`<input id="dNote" aria-label="Комментарий" placeholder="Комментарий к пересчёту" value="${esc(d.note||"")}">`}
    ${history?`<p class="muted">${history}</p>`:""}
    <div id="ivReview"></div></div><div class="acts" id="ivActs">
    ${d.id?`<button class="btn" data-act="printStockDoc" data-id="${esc(d.id)}">Печать</button>`:""}
    ${d.id&&!ro?'<button class="btn danger" data-act="docDelete">Удалить черновик</button>':""}
    ${d.status==="posted"&&manager?'<button class="btn danger" data-act="docCancel">Отменить проведение</button>':""}
    ${ro?"":button("save","Сохранить черновик")+button("post","Проверить","","pri")}</div>`,{wide:true});
  const root=$("#invCount"),modal=$("#modal"),q=$("#dQ"),post=modal.querySelector('[data-inv="post"]');
  function feedback(text,bad=false){const el=$("#ivFeedback");el.textContent=text;el.classList.toggle("iv-error",bad)}
  function setZone(){
    $("#ivZone").innerHTML=zones.map((x,i)=>`<option value="${i}">${esc(x)}</option>`).join("");
    $("#ivZone").value=zone;$("#ivName").value=zones[zone];$("#ivZone").hidden=zones.length===1;
  }
  function invalidate(){review=false;$("#ivReview").innerHTML="";if(post)post.textContent="Проверить"}
  function totals(){
    let done=0,minus=0,plus=0,over=0,loss=0,diffs=0;
    for(const l of lines){
      const n=delta(l);if(n==null||!validQty(l.counted))continue;
      done++;if(!n)continue;diffs++;
      const cents=l.costKnown===false?NaN:App.kopeks(l.cost)*Math.abs(n);
      if(n<0){minus-=n;loss+=cents}else{plus+=n;over+=cents}
    }
    const metric=(label,n,c,cls)=>`<div><small>${label}</small><b class="${n?cls:""}">${n} шт.${cost?" · "+amount(c):""}</b></div>`;
    $("#ivSummary").innerHTML=`<div><small>Посчитано позиций</small><b>${done} из ${lines.length}</b><progress value="${done}" max="${lines.length||1}"></progress></div>${metric("Недостача",minus,loss,"iv-error")}${metric("Излишки",plus,over,"iv-good")}`;
    $("#ivFilters").innerHTML=[["all","Все",lines.length],["todo","Осталось",lines.length-done],["diff","Расхождения",diffs]].map(([id,t,n])=>`<button class="chip ${filter===id?"on":""}" data-inv="filter" data-key="${id}" aria-pressed="${filter===id}">${t} ${n}</button>`).join("");
    if(post)post.hidden=!!diffs&&!manager;
    if(!manager&&!ro)$("#ivReview").textContent=diffs?"Сохраните черновик для проверки управляющим.":"";
    return {done,diffs,minus,plus,loss,over};
  }
  function result(l){const n=delta(l);return !validQty(l.counted)?"Проверьте":n==null?"—":`<span class="${n<0?"iv-error":n>0?"iv-good":"muted"}">${n>0?"+":""}${n}${cost&&n?" · "+amount(l.costKnown===false?NaN:Math.abs(n)*App.kopeks(l.cost)):""}</span>`}
  function row(l){
    const id=l.productId,part=l.parts[zone],error=ro?"":problem(l),p=product(l);
    const seen=new Set(l.foundCodes.map(x=>units.get(norm(x))?.id));
    const missing=!l.serial?[]:ro?(l.unitLog||[]).map(e=>e.code||App.unitCode(App.byId("units",e.id))):devices(p||{id},d.whTo).filter(u=>!seen.has(u.id)).map(u=>App.unitCode(u)+(u.status==="reserved"?" · резерв":""));
    const detail=l.serial?l.parts.map((xs,i)=>xs.length?`<div>${zones.length>1?esc(zones[i])+": ":""}${xs.map((x,j)=>ro?esc(x):button("undo",esc(x)+" ×",`${id}|${i}|${j}`,"ghost")).join(" · ")}</div>`:"").join(""):"";
    return `<div class="iv-row${l===recent?" iv-recent":""}" data-pid="${esc(id)}">
      <div class="iv-title"><b>${esc(l.name)}</b><small>${esc([App.skuShow(p?.sku),l.serial?"IMEI / S/N":p?.barcode].filter(Boolean).join(" · "))}</small></div>
      <div><small>По учёту</small>${l.expected}</div>
      ${ro?"":`<div><small>${zones.length>1?"Витрина":"Факт"}</small>${l.serial?part.length:`<input type="text" inputmode="numeric" data-qty="${esc(id)}" value="${esc(part??"")}" placeholder="—" aria-label="Факт: ${esc(l.name)}">`}</div>`}
      ${ro||zones.length>1?`<div><small>Всего</small><span data-total>${l.counted??"—"}</span></div>`:""}
      <div><small>Разница</small><b data-diff>${result(l)}</b></div>
      ${ro?"":button("remove",App.ico("x","sm"),id,"ghost danger").replace("<button ",'<button aria-label="Убрать позицию" ')}
      ${detail||missing.length||error||zones.length>1&&!l.serial?`<div class="iv-details">${detail}${missing.length?`<div class="iv-error">${ro?"Недостача":"Не найдены"}: ${esc(missing.join(", "))} ${!ro&&blank(l.counted)?button("zero","Не найдено ни одного",id):""}</div>`:""}
        ${zones.length>1&&!l.serial?`<small data-breakdown>${breakdown(l)}</small>`:""}${error?`<div class="iv-error">${esc(error)} ${button("reset","Пересчитать",id)}</div>`:""}</div>`:""}</div>`;
  }
  function breakdown(l){return l.parts.map((x,i)=>esc(zones[i])+": "+esc(x??"—")).join(" · ")}
  function render(){
    invalidate();totals();
    if(!ro){$("#dTo").disabled=$("#dCat").disabled=!!lines.length}
    const list=lines.filter(l=>filter==="all"||(filter==="todo"?blank(l.counted):!!delta(l)));
    if(recent&&list.includes(recent)){list.splice(list.indexOf(recent),1);list.unshift(recent)}
    $("#ivRows").innerHTML=(list.slice(0,limit).map(row).join("")||`<div class="empty">${lines.length?"Нет позиций по фильтру":"Заполните список по учёту или отсканируйте первый товар"}</div>`)+(list.length>limit?button("more","Ещё позиции"):"");
  }
  function pick(p,u){
    if(!p||!allowed(p))return feedback("Товар не входит в выбранную категорию или склад",true);
    if(u&&(!p.trackSerial||u.productId!==p.id||u.whId!==d.whTo||!["in_stock","reserved"].includes(u.status)))return feedback("Проверьте устройство: "+(App.UNIT_ST[u.status]?.[0]||u.status)+" · "+App.whName(u.whId),true);
    const l=byProduct.get(p.id)||add(p);
    if(p.trackSerial&&u){
      if(l.foundCodes.some(x=>units.get(norm(x))?.id===u.id))return feedback("Уже учтён: "+App.unitCode(u),true);
      l.parts[zone].push(App.unitCode(u));
    }else if(!p.trackSerial){
      if(!validQty(l.parts[zone]))return feedback("Исправьте количество: "+p.name,true);
      l.parts[zone]=Number(l.parts[zone]||0)+1;
    }
    recalc(l);recent=l;filter="all";render();
    feedback(p.name+" · "+(p.trackSerial&&!u?"отсканируйте IMEI или S/N":"всего "+l.counted+" шт."));
    q.focus({preventScroll:true});
  }
  function scan(raw){
    const k=norm(raw);if(!k||busy||!root.isConnected)return;
    if(source!==S.units){units=unitIndex();source=S.units}
    q.value="";$("#dPick").hidden=true;
    if(units.has(k)){const u=units.get(k);return u?pick(App.byId("products",u.productId),u):feedback("Код указан у нескольких устройств",true)}
    const matches=S.products.filter(p=>[p.barcode,p.sku,p.serial].some(x=>norm(x)===k)&&allowed(p));
    if(matches.length===1)return pick(matches[0]);
    feedback(matches.length?"Код неоднозначен, выберите товар вручную":"Код не найден. Проверьте категорию или оформите приход",true);
  }
  async function save(posting){
    if(!lines.length)return App.toast("Добавьте товары");
    if(!App.can("stock")||!App.whs().some(w=>w.id===d.whTo)||App.reserveWh(d.whTo))return App.toast("Выберите действующий склад вне резерва");
    if(new Set(zones.map(norm)).size!==zones.length||zones.some(x=>!norm(x)))return App.toast("Укажите разные названия витрин");
    if(lines.some(l=>!l.serial&&(!l.parts.every(validQty)||!validQty(l.counted))))return App.toast("Проверьте целые количества от нуля");
    if(posting){
      if(!App.can("docPost")||S.products.stockIncomplete||!App.reportReady(["products","units"]))return App.toast("Проверьте доступ и полноту остатков. Обновите данные");
      units=unitIndex();source=S.units;
      const issue=lines.find(l=>problem(l)||blank(l.counted)||product(l)?.costKnown===false&&delta(l));
      if(issue){filter="all";recent=issue;render();return App.toast(issue.name+": "+(problem(issue)||(blank(issue.counted)?"укажите факт":"нет себестоимости")))}
      const t=totals();if(t.diffs&&!App.can("docCancel"))return App.toast("Передайте черновик управляющему");
      if(!review){
        filter=t.diffs?"diff":"all";render();review=true;post.textContent="Провести";
        $("#ivReview").innerHTML=`<b>Подтвердите пересчёт: ${esc(App.whName(d.whTo))}</b><div>${t.diffs?`Будет списано: ${t.minus} шт.${cost?" · "+amount(t.loss):""}. Оприходовано: ${t.plus} шт.${cost?" · "+amount(t.over):""}.`:"Расхождений нет."}</div><label class="chk"><input type="checkbox" id="ivConfirm"> Проверены все места хранения: ${esc(zones.join(", "))}. Учтён весь склад по выбранным товарам.</label>`;
        $("#ivConfirm").focus();return;
      }
      if(!$("#ivConfirm").checked)return App.toast("Подтвердите проверку всех мест хранения");
    }
    const head={type:"inventory",wh_to:d.whTo,category_id:App.isServiceWarehouse(d.whTo)?null:d.catId||null,note:$("#dNote").value,count_zones:zones,count_revision:d.countRevision||0};
    if(!d.id)head.request_id=d.requestId??=App.uuid();
    const payload=lines.map(l=>({product_id:l.productId,expected:l.expected,counted:blank(l.counted)?null:l.counted,cost:product(l)?.cost??l.cost,
      count_parts:l.parts,unit_ids:l.unitIds,found_codes:l.foundCodes}));
    busy=true;modal.inert=true;modal.setAttribute("aria-busy","true");
    let saved;
    try{saved=await App.api.doc(head,payload,posting,d.id||null)}catch(e){invalidate();App.toast(e.message)}
    finally{busy=false;modal.inert=false;modal.removeAttribute("aria-busy")}
    if(saved){if(root.isConnected)App.closeModal();App.toast((posting?"Проведена инвентаризация ":"Сохранён черновик ")+saved.num)}
  }
  function click(e){
    const b=e.target.closest("[data-inv]");if(!b||busy)return;
    const cmd=b.dataset.inv,key=b.dataset.key,[id,i,j]=key.split("|"),l=byProduct.get(id);
    if(cmd==="filter"){limit=40;filter=key;return render()}
    if(cmd==="more"){limit+=40;return render()}
    if(ro)return;
    if(cmd==="save"||cmd==="post")return save(cmd==="post");
    if(cmd==="cam")return App.scan({title:zones[zone]+" · Штрихкод, IMEI или S/N",onCode:code=>{scan(code);return false}});
    if(cmd==="addZone"){
      if(zones.length>=50)return App.toast("До 50 витрин в документе");
      zone=zones.length;zones.push("Витрина "+(zone+1));for(const x of lines)x.parts.push(x.serial?[]:null);
      setZone();$("#ivName").select();filter="all";
    }
    if(cmd==="fill"){
      if(S.products.stockIncomplete||!App.reportReady(["products","units"]))return App.toast("Остатки загружены не полностью. Обновите данные");
      const start=lines.length;
      S.products.filter(p=>physical(p,d.whTo)>0&&!byProduct.has(p.id)&&allowed(p)).sort((a,b)=>App.coll(a.name,b.name)).forEach(add);
      feedback("Добавлено позиций: "+(lines.length-start));filter="all";
    }
    if(cmd==="remove"&&l){if(!blank(l.counted)&&!App.confirm2(b,"Убрать?"))return;lines.splice(lines.indexOf(l),1);byProduct.delete(id)}
    if(cmd==="reset"&&l&&product(l)){if(!App.confirm2(b,"Сбросить факт?"))return;delete l.legacy;Object.assign(l,make(product(l)))}
    if(cmd==="undo"&&l){l.parts[i].splice(+j,1);recalc(l)}
    if(cmd==="zero"&&l){if(!App.confirm2(b,"Подтвердить ноль?"))return;l.counted=0}
    render();
  }
  root.addEventListener("click",click);$("#ivActs").addEventListener("click",click);
  if(!ro){
    setZone();
    $("#dTo").onchange=e=>{d.whTo=e.target.value;d.catId="";$("#dCat").outerHTML=App.sel("dCat",cats(),"",'aria-label="Категория"');render()};
    root.addEventListener("change",e=>{if(e.target.id==="dCat")d.catId=e.target.value});
    $("#ivZone").onchange=e=>{zone=+e.target.value;setZone();filter="all";render()};
    $("#ivName").oninput=e=>{zones[zone]=e.target.value;$("#ivZone").options[zone].textContent=zones[zone];invalidate()};
    $("#ivName").onchange=()=>{for(const el of root.querySelectorAll('[data-breakdown]'))el.innerHTML=breakdown(byProduct.get(el.closest('[data-pid]').dataset.pid))};
    root.addEventListener("input",e=>{
      const el=e.target,l=byProduct.get(el.dataset.qty);if(!l)return;
      invalidate();l.parts[zone]=el.value===""?null:el.value;recalc(l);
      const r=el.closest(".iv-row");r.querySelector("[data-diff]").innerHTML=result(l);
      if(zones.length>1){r.querySelector("[data-total]").textContent=l.counted??"—";r.querySelector("[data-breakdown]").innerHTML=breakdown(l)}
      el.setAttribute("aria-invalid",!validQty(el.value));totals();
    });
    q.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();e.stopImmediatePropagation();scan(q.value)}},true);
    App.productPicker("dQ","dPick",{wh:()=>d.whTo,filterProduct:allowed,onPick:pick,showInitial:false});
  }
  render();
};
})();
