/* Оперативный контроль сети. Только текущий сеанс, без записей в кассу и офлайн-кэш. */
"use strict";
(function(){
const {S,ACT,esc,$}=App;
const groups={all:'Все',cash:'Смены',orders:'Заказы',hold:'Резервы',staff:'Кассиры',stock:'Остатки'};
const allowed=()=>App.ws==='crm'&&App.ui.view!=='pos'&&App.can('finance')&&App.can('log')&&
  App.can('allPoints')&&App.me.id&&App.me.id===App.sessionOperator&&!App.restoredPos&&!App.posStartup&&$('#login').hidden;
const sources=['shifts','cashops','points','staff','log','settings','products','warehouses','units','preorders','siteorders','porders','suppliers'];
const location=sh=>`${App.pointName(sh.pointId)} · ${sh.num}`;
const days=n=>App.nw(n,'день','дня','дней');
const rowKey=r=>r.action+':'+r.id+':'+(r.staff||'');
let cache=null;
function collect(now){
  const rows=[],missing=new Set(),today=App.dayIndex(now);
  const ready=(label,...keys)=>{if(App.reportReady(keys))return true;missing.add(label);return false};
  const add=(group,action,id,title,detail,value,priority,score=0,staff='')=>rows.push({group,action,id,title,detail,value,priority,score,staff});
  const [from,to]=App.periodRange('7d');
  if(ready('смены','cashops','shifts','points')){
    for(const {sh,diff,conflict} of App.shiftCheck(from,to,'').rows){
      if(!diff&&!conflict)continue;
      const text=diff<0?'Недостача':diff>0?'Излишек':sh.hasCount===false?'Нет пересчёта':'Проверить журнал';
      add('cash','finShift',sh.id,`${text} · ${location(sh)}`,App.dtt(sh.closedAt)+(diff&&conflict?' · сверить журнал':''),
        diff?App.money(Math.abs(diff)/100):sh.hasCount===false?'Нет данных':'Расхождение',0,Math.abs(diff));
    }
  }
  if(S.log.cashierEdits===null)missing.add('кассиры');
  else if(ready('кассиры','log','shifts','staff','points')){
    const byShift=new Map(),seen=new Set();
    for(const e of S.log.cashierEdits||S.log){
      if(!e.by||!e.entityId||e.entity!=='shift'||seen.has(e.id)||!App.checkActions.includes(e.action))continue;
      const t=App.ts(e.at);if(!(t>=from&&t<=now))continue;
      const sh=App.byId('shifts',e.entityId);if(!sh)continue;
      seen.add(e.id);
      const key=sh.id+':'+e.by;
      if(!byShift.has(key))byShift.set(key,{sh,by:e.by,removed:0,cleared:0});
      const row=byShift.get(key);if(e.action===App.checkActions[0])row.removed++;else row.cleared++;
    }
    for(const {sh,by,removed,cleared} of byShift.values())if(removed+cleared>=3){
      add('staff','cashierHistory',sh.id,`${App.nameOf(by)} · ${location(sh)}`,
        `Удалено позиций: ${removed} · чеков очищено: ${cleared}`,App.nw(removed+cleared,'действие','действия','действий'),2,removed+cleared,by);
    }
  }
  if(ready('предзаказы','preorders','points'))for(const o of S.preorders){
    const label=`Предзаказ ${o.num}`,point=o.pointId?App.pointName(o.pointId):'Вся сеть';
    if(o.status==='waiting'&&o.dueDate){
      const late=today-App.dayIndex(o.dueDate);
      if(late>0)add('orders','pzOpen',o.id,label,`${point} · срок ${App.dt(o.dueDate+'T12:00')}`,`Просрочен на ${days(late)}`,1,late);
    }else if(o.status==='arrived'&&o.arrivedAt){
      const age=App.days(o.arrivedAt,now);
      if(age>=3)add('hold','pzOpen',o.id,label,`${point} · ждёт выдачи с ${App.dt(o.arrivedAt)}`,days(age),2,age);
    }
  }
  if(ready('заказы с резервом','siteorders'))for(const o of S.siteorders){
    if(!['new','confirmed'].includes(o.status)||!o.createdAt)continue;
    const age=App.days(o.createdAt,now);
    if(!(age>=3)||!o.items.some(i=>Array.isArray(i.from)&&i.from.some(f=>App.num(f?.qty)>0)))continue;
    add('hold','openSO',o.id,`Заказ ${o.num}`,`Есть резерв · создан ${App.dt(o.createdAt)}`,days(age),2,age);
  }
  if(ready('поставки','porders','suppliers'))for(const o of S.porders){
    if(!['sent','partial'].includes(o.status)||!o.expectedDate)continue;
    const late=today-App.dayIndex(o.expectedDate),left=App.poLeft(o);
    if(late>0&&left>0)add('orders','poOpen',o.id,`Поставка ${o.num}`,
      `${App.byId('suppliers',o.supplierId)?.name||'Поставщик'} · осталось принять ${left} шт.`,`Задержка ${days(late)}`,1,late);
  }
  if(S.products.stockIncomplete)missing.add('остатки');
  else if(ready('остатки','products','warehouses','settings','units','preorders'))for(const p of S.products){
    if(!(p.minQty>0)||!App.retailProduct(p))continue;
    const {free,reserved}=App.stockBalance(p);if(free>p.minQty)continue;
    add('stock','openProduct',p.id,p.name,`Минимум по сети: ${p.minQty} шт.`+(reserved?` · в резерве: ${reserved}`:''),
      free?`Свободно: ${free} шт.`:'Нет свободных',free?4:3,p.minQty-free);
  }
  rows.sort((a,b)=>a.priority-b.priority||b.score-a.score);
  const counts={all:rows.length};for(const r of rows)counts[r.group]=(counts[r.group]||0)+1;
  return {rows,counts,missing:[...missing]};
}
function snapshot(force=false){
  if(!allowed()){cache=null;return null}
  // App.reload заменяет массивы. Не пересчитываем весь каталог при каждом вводе.
  const now=new Date(),signature=[App.me.id,Math.floor(+now/60000),App.localPos?.revision?.(),...sources.flatMap(k=>[S[k],S[k].length,App.dataReady(k)])];
  if(force||!cache||signature.some((v,i)=>v!==cache.signature[i]))cache={signature,data:collect(now)};
  return cache.data;
}
function summaryContent({counts,missing}){
  const parts=Object.keys(groups).slice(1).filter(k=>counts[k]).map(k=>`${groups[k]}: ${counts[k]}`);
  if(missing.length)parts.push('Данные неполные');
  const title=counts.all?`Требуют проверки: ${counts.all}`:'Контроль сети';
  return `<strong>${title}</strong><span>${parts.join(' · ')||'Замечаний нет'}</span>${App.ico('next','sm')}`;
}
function banner(){
  const data=snapshot();
  return data?`<button class="control-summary" data-act="controlInbox">${summaryContent(data)}</button>`:'';
}
// Обновляем сроки и возраст резервов и в дни без новых операций.
function tick(){
  if(!allowed())return;
  const prev=cache?.data;
  const data=snapshot();if(data===prev)return;
  const summary=$('.control-summary');
  if(summary)summary.innerHTML=summaryContent(data);
  if($('#controlRows'))App.modalRefresh?.();
}
App.control={snapshot,banner,tick,reset:()=>{cache=null}};
ACT.controlInbox=()=>{
  if(!snapshot(true))return;
  const user=App.me.id;let group='all',limit=20;
  function draw(){
    const data=snapshot(),box=$('#controlRows');if(!box)return;
    if(!data||user!==App.me.id)return App.closeModal();
    const {counts,rows,missing}=data,filtered=group==='all'?rows:rows.filter(r=>r.group===group);
    const top=box.scrollTop,focus=document.activeElement?.dataset.key;
    box.innerHTML=`${missing.length?`<p class="hint warn" role="status">Неполные данные: ${missing.join(', ')}. Обновите страницу.</p>`:''}
      ${filtered.slice(0,limit).map(r=>`<button type="button" class="control-row" data-key="${esc(rowKey(r))}">
        <span><strong>${esc(r.title)}</strong><small>${esc(r.detail)}</small></span><b class="${r.priority===0?'badc':''}">${esc(r.value)}</b>${App.ico('next','sm')}</button>`).join('')||`<p class="muted">${missing.length?'По загруженным данным замечаний нет.':'Сейчас проверять нечего.'}</p>`}
      ${filtered.length>limit?`<button class="btn" data-key="more">Показать ещё (${filtered.length-limit})</button>`:''}`;
    for(const opt of $('#controlGroup').options)opt.textContent=groups[opt.value]+' · '+(counts[opt.value]||0);
    box.scrollTop=top;
    if(focus)[...box.querySelectorAll('button')].find(b=>b.dataset.key===focus)?.focus({preventScroll:true});
  }
  App.openModal(App.head('Контроль сети')+`<div class="control-inbox"><div class="control-bar">
    ${App.sel('controlGroup',Object.entries(groups),group,'aria-label="Вид проверки"')}<button class="btn" data-act="rdInbox" data-id="mentions">Упоминания</button></div>
    <div id="controlRows"></div><details><summary>Как считаются уведомления</summary>
    <p>За последние 7 дней, включая сегодня: расхождения при закрытии смен и повторные правки чеков. Порог для кассира — три действия за смену. Складываем удаления позиций и очистки неоплаченных чеков, записанные онлайн и привязанные к смене.</p>
    <p>Показываем просроченные поставки и предзаказы. Для резервов отсчитываем трое суток с поступления предзаказа или создания заказа с резервом.</p>
    <p>Свободный остаток по сети сравниваем с минимумом из карточки товара. Предупреждаем, когда остаток равен минимуму или ниже.</p></details></div>`,{refresh:draw});
  const box=$('#controlRows');
  $('#controlGroup').onchange=e=>{group=e.target.value;limit=20;box.scrollTop=0;draw()};
  box.onclick=e=>{
    const key=e.target.closest('button')?.dataset.key;if(!key)return;
    if(key==='more'){limit+=20;draw();return}
    const data=snapshot(true);if(!data||user!==App.me.id)return App.closeModal();
    const row=data.rows.find(r=>rowKey(r)===key);
    if(!row){App.schedule();return App.toast('Данные изменились. Список обновлён')}
    if(row.staff)return App.cashierHistory(row.id,row.staff);
    ACT[row.action](row.id);
  };
  draw();
};
})();
