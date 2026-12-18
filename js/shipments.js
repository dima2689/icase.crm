/* Transfers between stores: ledger changes only on dispatch and actual receipt. */
"use strict";
(function(){
const {ACT,S,$,esc}=App;
const states={requested:["Запрошено","info"],packed:["Собрано","info"],sent:["В пути","warn"],partial:["Принято частично","warn"],received:["Принято","ok"],loss:["Недостача","bad"],cancelled:["Отменено","mute"]};
const events={request:"Заявка",pack:"Сборка",send:"Отправка",receive:"Приёмка",loss:"Недостача",cancel:"Отмена"};
const button=(cmd,label,cls="",id="")=>`<button type="button" class="btn ${cls}" data-sh="${cmd}" data-key="${esc(id)}">${label}</button>`;
const status=d=>`<span class="pill ${states[d.state][1]}">${states[d.state][0]}</span>`;
const sum=(lines,field)=>lines.reduce((a,l)=>a+Number(l[field]||0),0);
const left=l=>l.qty-l.received;
const code=u=>u.imei||u.sn||u.imei2;
const numbers=u=>[u.imei&&'IMEI '+u.imei,u.imei2&&'IMEI2 '+u.imei2,u.sn&&'S/N '+u.sn].filter(Boolean).join(' · ');
const matches=(u,q)=>!!q&&[u.imei,u.imei2,u.sn].some(x=>norm(x)===norm(q));
function outstanding(l){const received=new Set(l.receivedIds);return l.labels.filter(u=>!received.has(u.id))}
function linePreview(d,query){
  const serial=query&&d.lines.find(l=>l.labels.some(u=>matches(u,query)));
  const match=serial||query&&d.lines.find(l=>norm(l.name).includes(norm(query))||[product(l)?.sku,product(l)?.barcode].some(x=>norm(x)===norm(query)));
  const pending=onRoad(d)?d.lines.filter(l=>left(l)>0):d.lines;
  const line=match||pending[0]||d.lines[0],name=esc(line.name);
  const extra=pending.length>1?' и ещё '+(pending.length-1)+' поз.':'';
  if(!onRoad(d))return name+extra;
  if(serial){
    const hits=line.labels.filter(u=>matches(u,query));
    if(hits.length===1)return (line.receivedIds.includes(hits[0].id)?'Уже принято: ':'Ожидаем: ')+name+' · '+esc(code(hits[0]));
  }
  return left(line)?`Ожидаем: ${name} × ${left(line)}`+extra:`Уже принято: ${name}`;
}
const norm=x=>String(x||"").trim().toUpperCase();
const product=l=>App.byId('products',l.product);
const route=d=>`<div class="sh-route"><b>${esc(d.fromName)}</b><span aria-label="в">→</span><b>${esc(d.toName)}</b></div>`;
const onRoad=d=>['sent','partial'].includes(d.state);
function transit(d,detail=false){
  if(!onRoad(d))return '';
  const h=d.roadHours,at=d.history.find(e=>e.action==='send')?.at;
  if(!Number.isInteger(h)||h<0||!at)return '';
  const age=h<1?'Меньше часа':h<24?h+' ч':Math.floor(h/24)+' дн.'+(h%24?' '+h%24+' ч':'');
  const stamp=`<span class="sh-age${h>=48?' sh-aged':''}">${age} в пути</span>`;
  if(!detail)return stamp;
  const pending=d.lines.reduce((n,l)=>n+left(l),0);
  return `<div class="sh-transit">${stamp} · Осталось принять: ${pending} шт.
    <small>Отправлено ${App.dtt(at)}${h>=48?'. Уточните срок доставки у отправителя.':''}</small></div>`;
}
const permitted=()=>!App.restoredPos&&(App.can('stock')||App.me.role==='seller');
const tableRefresh=['stock','stock_movements','units','preorders','audit_log','waitlist','porders'];

// The manifest records the dispatch label and unit id. A later edit to the catalog
// or a second receipt must not move the first device to a different employee.
function shipmentHistory(d,query,staff){
  const names=new Map(d.lines.map(l=>[l.product,l.name]));
  const units=new Map(d.lines.flatMap(l=>l.labels.map(u=>[u.id,u])));
  return d.history.map(e=>{
    const heading=`<b>${events[e.action]}</b>${e.name?' · '+esc(e.name):''}${e.qty?' · '+e.qty+' шт.':''} · ${App.dtt(e.at)}`;
    let hit=false;
    const rows=staff&&['send','receive','loss'].includes(e.action)&&e.items?.map(item=>{
      const codes=item.ids.map(id=>units.get(id)).filter(Boolean).map(u=>{
        const match=matches(u,query);if(match)hit=true;
        return `<small${match?' class="sh-match"':''}>${esc(numbers(u))}</small>`;
      }).join('');
      return `<li>${esc(names.get(item.product))} · ${item.qty} шт.${codes}</li>`;
    }).join('');
    return `<div>${rows?`<details${hit&&e.action!=='send'?' open':''}><summary>${heading}</summary><ul>${rows}</ul></details>`:heading}${e.note?`<small>${esc(e.note)}</small>`:''}</div>`;
  }).join('');
}

function printShipment(d,act){
  const sent=d.history.find(e=>e.action==='send'),last=d.history.at(-1);
  if(!App.can('stock')||!sent||act&&!['loss','partial'].includes(d.state))return;
  const title=act?'Акт расхождений':'Накладная на перемещение';
  const fmt=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'});
  const stamp=e=>fmt.format(new Date(e.at));
  const rows=[],total=sum(d.lines,'qty'),received=sum(d.lines,'received');
  for(const l of d.lines){
    const labels=act?outstanding(l):l.labels;
    if(act)rows.push([l.name,l.qty,l.received,left(l)]);
    if(!act&&!labels.length)rows.push([l.name,l.qty]);
    for(const u of labels){
      const name={html:`${esc(l.name)}<br><small>${act?'Не принято: ':''}${esc(numbers(u))}</small>`};
      rows.push(act?[name,'','','']:[name,1]);
    }
  }
  const cols=act?[['Товар'],['Отправлено','n'],['Принято','n'],[d.state==='loss'?'Недостача':'В пути','n']]:[['Товар и номера устройства'],['Кол-во, шт.','n']];
  const log=act?d.history.filter(e=>['receive','loss'].includes(e.action)).map(e=>
    `<p class="note"><b>${events[e.action]} · ${stamp(e)} · ${esc(e.name)} · ${e.qty} шт.</b>${e.note?'<br>'+esc(e.note):''}</p>`).join(''):'';
  const body=App.docHead(title,d.num,stamp(act?last:sent))+App.docMeta([['Откуда',d.fromName],['Куда',d.toName],['Отправил',sent.name],act&&['Отправлено',stamp(sent)]])+
    (act?`<h3>${d.state==='loss'?'Недостача подтверждена':'Частичная приёмка. Остаток в пути'}</h3>`:'')+
    App.docTable(cols,rows,act?['Итого, шт.',total,received,total-received]:['Итого',total])+log+
    `<div class="sg"><div>Передал · подпись</div><div>Принял · подпись</div></div>`;
  App.printHtml(App.docPage(title+' '+d.num,`<div style="overflow-wrap:anywhere">${body}</div>`));
}

ACT.shipments=(id)=>App.shipments({dst:id||App.posWarehouse()});
ACT.stockShipments=id=>{
  const p=App.byId('products',id);
  if(p&&App.can('stock'))return App.shipments({inbound:p.name.slice(0,200)});
};
App.shipments=async(seed={})=>{
  if(!permitted())return App.toast('Перемещения доступны после входа в сеть');
  const staff=App.can('stock'),user=App.me.id;
  let stores=[],docs=[],archive=false,filter=seed.inbound?'road':'',query=seed.inbound||'',offset=0,busy=false,root;
  function open(title,html,handle,extra=''){
    App.openModal(App.head(title,extra)+`<div class="shipment">${html}</div>`,{wide:true});
    root=$('#modal .shipment');
    root.onclick=e=>{const b=e.target.closest('[data-sh]');if(b&&!busy&&handle)handle(b.dataset.sh,b.dataset.key,b)};
  }
  function current(el){return el.isConnected&&!$('#scrim').hidden&&App.me?.id===user&&permitted()}
  async function load(focus,init=false){
    open('Между магазинами','<p role="status">Загружаем перемещения…</p>');
    const el=root;
    try{
      const board=await App.api.rpc('shipment_board',{p_offset:offset,p_archive:archive,p_state:filter,p_query:query});
      if(!current(el))return;
      stores=board.stores;docs=board.docs;
      const d=focus&&docs.find(x=>x.id===focus);
      if(init&&seed.lines)return request();
      if(d)return detail(d);
      list();
    }catch(e){if(current(el))open('Между магазинами',`<p role="alert">${esc(e.message)}</p>${button('retry','Обновить')}`,()=>load(focus,init))}
  }
  async function save(d,action,data){
    if(busy||!current(root))return;
    const el=root;busy=true;el.inert=true;el.setAttribute('aria-busy','true');
    let result;
    try{
      result=await App.api.rpc('shipment_action',{p_id:d.id,p_revision:d.revision,p_action:action,p_data:data},['send','receive','loss'].includes(action)?tableRefresh:['porders','audit_log']);
    }catch(e){if(current(el))App.toast(e.message);return}
    finally{busy=false;el.inert=false;el.removeAttribute('aria-busy')}
    if(!current(el))return;
    offset=0;filter='';query='';archive=['received','cancelled','loss'].includes(result.state);
    await load(result.id);
  }
  function list(){
    const page=docs.slice(0,50);
    const rows=page.map(d=>{
      const n=sum(d.lines,'qty'),received=sum(d.lines,'received');
      return `<button class="sh-manifest" data-sh="view" data-key="${esc(d.id)}"><span><strong>${esc(d.num)}</strong><small>${transit(d)||App.dtt(d.history.at(-1).at)}</small></span>
        <span>${route(d)}<small>${linePreview(d,query)}</small></span>
        <span>${status(d)}<small>${onRoad(d)?`В пути ${n-received} из ${n}`:d.state==='loss'?`Не принято ${n-received}`:n+' шт.'}</small></span></button>`;
    }).join('');
    open('Между магазинами',`<div class="sh-tools"><div class="seg">${['В работе','Архив'].map((t,i)=>`<button data-sh="tab" data-key="${i}" class="${archive===!!i?'on':''}">${t}</button>`).join('')}</div>
      ${button('reload','Обновить','ghost')}${button('new','+ Заявка','pri')}</div>
      <div class="sh-search">${App.sel('shFilter',[['','Все статусы'],...(archive?['received','loss','cancelled']:['requested','packed','road','aged','partial']).map(s=>[s,s==='road'?'В пути, включая частичные':s==='aged'?'В пути от 48 часов':states[s][0]])],filter,'aria-label="Статус перемещения"')}
        <input id="shSearch" type="search" enterkeyhint="search" maxlength="200" autocomplete="off" aria-label="Поиск перемещений" placeholder="${staff?'№, товар, IMEI или S/N':'№, товар или артикул'}" value="${esc(query)}">${button('find','Найти')}</div>
      ${rows||'<div role="status" class="empty">'+(query?'Совпадений нет. Проверьте статус или откройте '+(archive?'«В работе»':'«Архив»'):filter==='aged'?'Нет отправлений в пути от 48 часов':filter?'Нет перемещений с этим статусом':archive?'Нет завершённых перемещений':'Нет открытых заявок и товаров в пути')+'</div>'}
      <div class="sh-tools">${offset?button('prev','Назад'):''}${docs.length>50?button('next','Далее'):''}</div>`,(cmd,id)=>{
      if(cmd==='view')return detail(docs.find(d=>d.id===id));
      if(cmd==='new')return request();
      if(['find','tab','reload'].includes(cmd))search();
      if(cmd==='tab'){archive=id==='1';offset=0;filter=''}
      if(cmd==='prev')offset-=50;if(cmd==='next')offset+=50;
      load();
    });
    function search(){const value=App.val('shSearch');if(query!==value)offset=0;query=value}
    $('#shFilter').onchange=e=>{filter=e.target.value;search();offset=0;load()};
    $('#shSearch').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();search();load()}};
    $('#shSearch').onsearch=e=>{if(query&&!e.target.value){query='';offset=0;load()}};
  }
  function request(){
    const opts=stores.map(s=>[s.id,s.name]),dest=stores.filter(w=>w.local&&local(w.id)).map(s=>[s.id,s.name]);
    if(opts.length<2||!dest.length)return open('Заявка на перемещение','<p>Для заявки нужны два действующих склада магазинов. Проверьте привязку складов к точкам.</p>'+button('list','К списку'),list);
    const dst=dest.find(([id])=>id===seed.dst)?.[0]||dest[0][0];
    const src=opts.find(([id])=>id===seed.src)?.[0]||opts.find(([id])=>id!==dst)[0];
    const lines=seed.lines?.map(l=>({product:l.productId,name:l.name,qty:Number(l.unitIds?.length||l.qty||1)}))||[];
    if(seed.lines&&(seed.src!==src||seed.dst!==dst))return open('Заявка на перемещение','<p>Склад недоступен. Проверьте точки отправки и приёмки.</p>'+button('list','К списку'),list);
    const d={id:App.uuid(),revision:0};
    open('Заявка на перемещение',`<div class="sh-selects">${App.fld('shFrom','Откуда',App.sel('shFrom',opts,src))}${App.fld('shTo','Куда',App.sel('shTo',dest,dst,staff?'':'disabled'))}</div>
      <div class="fld"><label for="shQ">Добавить товар</label><input type="search" id="shQ" placeholder="Название, артикул или штрихкод" autocomplete="off"><div class="pick" id="shPick" hidden></div></div>
      <div id="shRows"></div><input id="shNote" maxlength="500" aria-label="Комментарий" placeholder="Для кого или к какой дате нужен товар" value="${esc(seed.note||'')}">
      <div class="acts">${button('list','К списку')}${button('request','Запросить','pri')}</div>`,(cmd,id)=>{
      if(cmd==='list')return list();
      if(cmd==='del'){lines.splice(+id,1);return draw()}
      const src=App.val('shFrom'),dst=App.val('shTo');
      if(src===dst)return App.toast('Выберите разные склады');
      if(!lines.length||lines.length>200||lines.some(l=>!Number.isInteger(l.qty)||l.qty<1||l.qty>100000))return App.toast('Укажите от 1 до 200 позиций с целым количеством от 1 до 100 000');
      save(d,'request',{src,dst,lines:lines.map(({product,qty})=>({product,qty})),note:App.val('shNote')});
    });
    function draw(){
      $('#shRows').innerHTML=lines.map((l,i)=>`<div class="sh-row"><div><b>${esc(l.name)}</b>${staff?`<small>Свободно у отправителя: ${App.freeQty(product(l),App.val('shFrom'))} шт.</small>`:''}</div>
        <input type="number" min="1" max="100000" inputmode="numeric" data-qty="${i}" value="${l.qty||''}" aria-label="Запросить: ${esc(l.name)}">${button('del','Убрать','ghost danger',i)}</div>`).join('')||'<p class="muted">Добавьте позиции из каталога. Заявка не резервирует товар.</p>';
    }
    draw();$('#shFrom').onchange=draw;
    $('#shRows').oninput=e=>{lines[e.target.dataset.qty].qty=e.target.valueAsNumber};
    App.productPicker('shQ','shPick',{wh:()=>staff?App.val('shFrom'):dst,filterProduct:p=>App.retailProduct(p)&&!App.isServiceItem(p),showInitial:false,onPick:p=>{
      const l=lines.find(x=>x.product===p.id);if(l)l.qty=(l.qty||0)+1;else lines.push({product:p.id,name:p.name,qty:1});draw();
    }});
  }
  function local(id){return App.me.role!=='storekeeper'||!App.me.pointId||App.byId('warehouses',id)?.pointId===App.me.pointId}
  function detail(d,repack=false){
    const sender=staff&&local(d.src),packing=sender&&(d.state==='requested'||repack),receiving=staff&&local(d.dst)&&onRoad(d),editing=packing||receiving;
    const selected=d.lines.map(()=>[]),qty=d.lines.map(()=>0),goal=receiving?d.lines.reduce((n,l)=>n+left(l),0):sum(d.lines,'qty');
    const stage=['requested','packed','sent','received'].indexOf(d.state==='partial'?'sent':d.state);
    const stages=stage<0?'':`<ol class="sh-track">${['Запрошено','Собрано','В пути','Принято'].map((t,i)=>`<li class="${i<=stage?'done':''}" ${i===stage?'aria-current="step"':''}>${t}</li>`).join('')}</ol>`;
    const history=shipmentHistory(d,query,staff);
    const prints=staff&&d.history.some(e=>e.action==='send')?`<div class="sh-tools sh-prints">${button('waybill',App.ico('printer','sm')+' Накладная')}${['partial','loss'].includes(d.state)?button('report',App.ico('printer','sm')+' Акт расхождений'):''}</div>`:'';
    const act=packing?'pack':receiving?'receive':sender&&d.state==='packed'?'send':'';
    const cancel=sender&&['requested','packed'].includes(d.state)||!staff&&d.state==='requested'&&d.mine;
    const mayLose=App.can('docCancel')&&d.state==='partial';
    open('Перемещение '+esc(d.num),`${route(d)}${stages}${transit(d,true)}
      ${editing?`<div class="sh-scan"><input type="search" aria-label="Сканировать" id="shScan" placeholder="Штрихкод, IMEI или S/N" autocomplete="off">${button('cam',App.ico('photo','sm')+' Камера')}</div>
        <div id="shHint" role="status">${packing?'Сверьте все позиции. Остаток изменится при отправке.':'Отметьте только то, что получили сейчас.'}</div><div id="shTotal"></div>`:''}
      <div id="shRows"></div>
      ${act?`<input id="shNote" aria-label="Комментарий" maxlength="500" placeholder="${receiving?'При неполной приёмке укажите причину':'Комментарий к операции'}">`:''}
      ${prints}<div class="sh-log">${history}</div>
      <div class="acts">${button('list','К списку')}${cancel?button('cancel','Отменить заявку','ghost danger'):''}${act==='send'?button('repack','Пересобрать'):''}
        ${mayLose?button('loss','Закрыть с недостачей','danger'):''}${act?button(act,{pack:'Собрано',send:'Отправить',receive:'Принять'}[act],'pri'):''}</div>`,handle,status(d));
    const el=root;
    function hint(message,bad=false){$('#shHint').textContent=message;$('#shHint').classList.toggle('sh-bad',bad)}
    function totals(){
      const n=qty.reduce((a,q)=>a+q,0);
      $('#shTotal').textContent=`${packing?'Собрано':'К приёмке'}: ${n} из ${goal} шт.`+(receiving&&n<goal?` · Останется в пути: ${goal-n}`:'');
    }
    function row(l,i){
      const show=onRoad(d)||d.state==='loss'?outstanding(l):l.labels;
      const amount=receiving&&!left(l)?'Принято':editing&&l.serial?`${qty[i]} / ${left(l)}`:editing?`<input type="number" min="0" max="${left(l)}" inputmode="numeric" data-qty="${i}" placeholder="0" value="${qty[i]||''}" aria-label="Количество: ${esc(l.name)}">`:`${l.qty} шт.`;
      return `<div class="sh-row" data-index="${i}"><div><b>${esc(l.name)}</b><small>${packing?'Нужно: '+l.qty+' · свободно: '+App.freeQty(product(l),d.src):onRoad(d)||d.state==='loss'?`Принято ${l.received} из ${l.qty} · ${d.state==='loss'?'недостача':'в пути'} ${left(l)}`:l.serial?'IMEI / S/N':''}</small></div><strong>${amount}</strong>
        ${show.length&&!packing?`<small class="sh-codes">${receiving?'Ожидаем: ':''}${esc(show.map(code).join(', '))}</small>`:''}
        ${selected[i].length?`<div class="sh-codes">${selected[i].map((x,j)=>button('undo',esc(x.raw)+' ×','sm',i+':'+j)).join(' ')}</div>`:''}</div>`;
    }
    $('#shRows').innerHTML=d.lines.map(row).join('');
    if(editing){
      totals();$('#shRows').oninput=e=>{qty[+e.target.dataset.qty]=e.target.valueAsNumber||0;totals()};
      $('#shScan').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();scan(e.target.value)}};
    }
    function refresh(i){el.querySelector(`[data-index="${i}"]`).outerHTML=row(d.lines[i],i);totals()}
    function scan(raw){
      if(!current(el)||busy||!norm(raw))return;
      const key=norm(raw);$('#shScan').value='';
      const candidates=packing?S.units.filter(u=>[u.imei,u.imei2,u.serialNo].some(x=>norm(x)===key)):
        d.lines.flatMap(l=>l.labels.filter(u=>[u.imei,u.imei2,u.sn].some(x=>norm(x)===key)).map(u=>({...u,productId:l.product})));
      if(candidates.length>1)return hint('Этот код неоднозначен',true);
      const u=candidates[0];
      const indices=d.lines.map((l,i)=>({l,i})).filter(({l})=>u?l.product===u.productId&&l.serial:!l.serial&&[product(l)?.barcode,product(l)?.sku].some(x=>norm(x)===key));
      if(indices.length!==1)return hint('Проверьте код: нужен штрихкод позиции или IMEI/S/N из партии',true);
      const {l,i}=indices[0];
      if(u&&packing&&(u.status!=='in_stock'||u.whId!==d.src||App.localPos?.held(u.id)))return hint('Экземпляр занят или на другом складе',true);
      if(u&&(l.receivedIds.includes(u.id)||selected[i].some(x=>x.id===u.id)))return hint('Устройство уже учтено',true);
      if(qty[i]>=left(l))return hint('Больше, чем в заявке: '+l.name,true);
      if(u)selected[i].push({raw:raw.trim(),id:u.id});
      qty[i]++;refresh(i);hint(l.name+' · '+qty[i]+' из '+left(l));
    }
    function handle(cmd,key,b){
      if(cmd==='list')return list();
      if(cmd==='waybill'||cmd==='report')return printShipment(d,cmd==='report');
      if(cmd==='repack')return detail(d,true);
      if(cmd==='cam')return App.scan({title:d.num+' · IMEI или штрихкод',onCode:scan});
      if(cmd==='undo'){const [i,j]=key.split(':').map(Number);selected[i].splice(j,1);qty[i]--;return refresh(i)}
      const note=App.val('shNote');
      if(cmd==='cancel'){
        if(App.confirm2(b,'Точно отменить?'))save(d,cmd,{note});return;
      }
      if(cmd==='loss'){
        if(qty.some(Boolean))return App.toast('Сначала примите отмеченные товары');
        if(!note)return App.toast('Укажите причину недостачи');
        if(App.confirm2(b,`Списать остаток: ${goal} шт.?`))save(d,cmd,{note});return;
      }
      if(cmd!==act)return;
      if((packing||cmd==='send')&&d.lines.some((l,i)=>App.freeQty(product(l),d.src)<l.qty||
          (packing?selected[i]:l.labels).some(u=>App.localPos?.held(u.id))))return App.toast('Проверьте свободный остаток у отправителя и офлайн-чеки');
      if(editing&&qty.some((q,i)=>!Number.isInteger(q)||q<0||q>left(d.lines[i])||packing&&q!==d.lines[i].qty))return App.toast('Сверьте количество и все IMEI/S/N');
      const total=qty.reduce((a,q)=>a+q,0);
      if(receiving&&total!==goal&&!note)return App.toast('Укажите причину неполной приёмки');
      const text=cmd==='send'?`Отправить ${goal} шт.?`:receiving?total?`Принять ${total} шт.?`:'Ничего не пришло?':'Подтвердить сборку?';
      if(!App.confirm2(b,text))return;
      save(d,cmd,{note,lines:d.lines.map((l,i)=>({product:l.product,qty:qty[i],codes:selected[i].map(x=>x.raw)}))});
    }
  }
  await load(null,true);
};
})();
