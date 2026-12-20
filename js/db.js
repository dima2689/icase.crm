/* iCase CRM v3 · работа с базой Supabase: вход, загрузка, обновления в реальном времени, запись */
"use strict";
(function(){
const {S,num}=App;
const cfg=window.ICASE_CONFIG||{};
// Persist SDK sessions independently from the catalog, PIN and receipt queue.
function sessionStorageAdapter(){
  const memory=new Map();
  let connection;
  function open(){
    return connection??=new Promise((resolve,reject)=>{
      const req=indexedDB.open("icase-session-"+cfg.supabaseUrl,1);
      req.onupgradeneeded=()=>req.result.createObjectStore("sessions");
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
      req.onblocked=()=>reject(Error("Хранилище входа занято"));
    }).catch(e=>{console.warn("[db] sessionStorage: IndexedDB недоступен, сессия не переживёт перезагрузку",e);setTimeout(()=>App.toast?.("Хранилище сессии недоступно — войдите снова после перезагрузки"),2000);return null});
  }
  async function access(key,action,value){
    const db=await open();
    if(!db){
      if(action==="delete")memory.delete(key);
      if(action==="put")memory.set(key,value);
      return memory.get(key)??null;
    }
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("sessions",action==="get"?"readonly":"readwrite");
      const store=tx.objectStore("sessions");
      const req=action==="put"?store.put(value,key):store[action](key);
      tx.oncomplete=()=>resolve(req.result??null);
      tx.onabort=()=>reject(tx.error||Error("Не удалось обновить сеанс"));
    });
  }
  const clearOld=key=>{try{localStorage.removeItem(key)}catch{}};
  return {
    async getItem(key){
      const value=await access(key,"get");
      if(value!==null||!await open())return value;
      // One-time migration of this SDK's own key, without overwriting a newer session.
      let old;
      try{old=localStorage.getItem(key)}catch{return null}
      if(!old)return null;
      const db=await open();
      const migrated=await new Promise((resolve,reject)=>{
        const tx=db.transaction("sessions","readwrite"),store=tx.objectStore("sessions");
        const read=store.get(key);
        read.onsuccess=()=>{if(read.result===undefined)store.put(old,key)};
        tx.oncomplete=()=>resolve(read.result??old);
        tx.onabort=()=>reject(tx.error);
      });
      clearOld(key);
      return migrated;
    },
    async setItem(key,value){await access(key,"put",value);clearOld(key)},
    async removeItem(key){clearOld(key);await access(key,"delete")}
  };
}
const sb=App.sb=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseKey,{
  auth:{persistSession:true,autoRefreshToken:true,storage:sessionStorageAdapter()}
});

/* ---------- ошибки ---------- */
function err(e,ctx){
  const m=(e&&(e.message||e.error_description||e.details))||String(e||"Ошибка");
  if(e?.code==="42501"&&m.startsWith("Операция запрещена"))return Object.assign(new Error(m),{denied:true});
  if(/JWT|session|not authenticated/i.test(m)||[401,403].includes(e?.status)||e?.code==="42501")
    return Object.assign(new Error("Проверьте доступ и войдите снова"),{denied:true});
  if(/row-level security|permission denied/i.test(m))return new Error("Нет прав на это действие"+(ctx?" ("+ctx+")":""));
  if(/duplicate key.*customers_phone/i.test(m))return new Error("Клиент с таким телефоном уже есть");
  if(/duplicate key.*(sku|barcode|serial)/i.test(m))return new Error("Товар с таким артикулом, штрихкодом или IMEI уже есть");
  if(/duplicate key.*one_open_shift/i.test(m))return new Error("На этой точке уже открыта смена");
  if(ctx==="pos_return_once"&&e?.code==="23514"&&m.startsWith("Проверьте выплату по чеку с долгом"))
    return Object.assign(new Error(m),{debtRefundRejected:true});
  if(ctx==="preorder_pay_once"&&["23514","42501","P0001","PGRST202"].includes(e?.code))
    return Object.assign(new Error(e.code==="PGRST202"?"Обновите сервер перед приёмом доплат":m),{topUpRejected:true});
  if(e?.code==="23503")return Object.assign(new Error("Проверьте связанные записи: операция нарушает связь между документами"),{code:e.code});
  if(/Failed to fetch|NetworkError|network|load failed|timed? ?out/i.test(m))return Object.assign(new Error("Нет связи с базой. Проверьте интернет"),{transport:true});
  if(/numeric field overflow|out of range/i.test(m))return new Error("Слишком большое число");
  if(/battery_health_check/i.test(m))return new Error("Ёмкость АКБ — число от 0 до 100 %");
  if(/discount_check/i.test(m))return new Error("Скидка — от 0 до 100 %");
  if(/violates check constraint/i.test(m))return new Error("Недопустимое значение в форме — проверьте числа и даты");
  if(/invalid input syntax for type uuid/i.test(m))return new Error("Не выбрано обязательное значение в списке");
  if(/invalid input syntax for type (integer|numeric)/i.test(m))return new Error("В числовом поле не число");
  if(/violates not-null constraint/i.test(m)){const c=(m.match(/column "([^"]+)"/)||[])[1];return new Error("Заполните обязательное поле"+(c?" ("+c+")":""))}
  return new Error(m);
}
/* закупочные цены закрыты в базе: читаем разрешённые колонки, а себестоимость — функциями costs_* (если есть право) */
const SECURED=["products","units","sale_items","stock_doc_lines","repair_parts"];
const protectedReads=new Set(["products","units","sales","returns","docs","repairs"]);
let COLSEL=null,columnsRequest;
async function readCols(){try{const {data,error}=await sb.rpc("api_cols",{p_tables:SECURED});COLSEL=!error&&data&&Object.keys(data).length?data:{}}catch(e){COLSEL={}}return COLSEL}
const loadCols=()=>columnsRequest??=readCols();
const sel=t=>(COLSEL&&COLSEL[t])||"*";
const secured=()=>!!(COLSEL&&Object.keys(COLSEL).length);
async function allRpc(fn){const out=[];for(let from=0;from<200000;from+=1000){const {data,error}=await sb.rpc(fn).range(from,from+999);if(error)throw err(error,fn);out.push(...data);if(data.length<1000)break}if(out.length>=200000)console.warn("[db] allRpc("+fn+"): достигнут лимит 200 000 строк, данные могут быть неполными");return out}
const costGroups={
  costs_products:["products"],costs_units:["units"],costs_sale_items:["sales","returns"],
  costs_doc_lines:["docs"],costs_repair_parts:["repairs"]
};
async function readCosts(fn){
  try{
    return new Map((await allRpc(fn)).map(row=>[row.id,row]));
  }catch(e){console.warn(fn,e);return new Map()}
}
async function loadCosts(reads,authorizedCosts){
  if(!secured()||(!authorizedCosts&&!App.can("cost")))return [];
  const groups=Object.entries(costGroups).filter(([,cols])=>cols.some(col=>reads.has(col)));
  return Promise.all(groups.map(async ([fn,cols])=>{
    await Promise.allSettled(cols.map(col=>reads.get(col)));
    return [cols,await readCosts(fn)];
  }));
}
function applyCosts(col,rows,prices){
  if(col==="products"||col==="units"){
    for(const row of rows){
      const price=prices.get(row.id);if(!price)continue;
      row.cost=num(price.cost);
      row.costKnown=price.cost!=null;
      if(col==="products")row.lastCost=num(price.last_cost);
    }
    return;
  }
  const lines=col==="docs"?"lines":col==="repairs"?"parts":"items";
  const key=lines==="items"?"line":"id";
  for(const row of rows){
    for(const line of row[lines]||[]){
      const price=prices.get(line[key]);if(price){line.cost=num(price.cost);line.costKnown=price.cost!=null}
    }
  }
}
async function q(promise,ctx){const {data,error}=await promise;if(error)throw err(error,ctx);return data}
/* выборка всех строк с постраничной загрузкой (у Supabase лимит 1000 строк на запрос) */
const readLimit=50000;
async function all(table,select="*",mod){
  const out=[];const step=1000;
  for(let from=0;from<readLimit;from+=step){
    let r=sb.from(table).select(select).range(from,from+step-1);
    if(mod)r=mod(r);
    const rows=await q(r,table);out.push(...rows);if(rows.length<step)break;
  }
  if(out.length>=readLimit)console.warn("[db] all("+table+"): достигнут лимит 50 000 строк, данные могут быть неполными");
  return out;
}

/* ---------- преобразование строк базы в объекты интерфейса ---------- */
const M={
  settings:r=>({id:"main",shopName:r.shop_name,city:r.city||"",address:r.address||"",phone:r.phone||"",inn:r.inn||"",
    deviceWarrantyMonths:r.device_warranty_months,repairWarrantyDays:r.repair_warranty_days,requireShift:r.require_shift,approvals:r.approvals||{},storageDays:r.storage_days,deadDays:r.dead_days,receiptFooter:r.receipt_footer||"",finConfig:r.fin_config||{},loyalty:r.loyalty||{},evotor:r.evotor||{},legalName:r.legal_name||"",ogrnip:r.ogrnip||"",siteUrl:r.site_url||"",reviewUrl:r.review_url||"",receiptAck:r.receipt_ack||"",docConfig:r.doc_config||{},siteSync:!!r.site_sync,siteOrders:!!r.site_orders,siteWarehouses:r.site_warehouses||[],siteNewStatus:r.site_new_status||"draft",siteReserveWh:r.site_reserve_wh||"",siteLastSync:r.site_last_sync||"",siteLastError:r.site_last_error||"",siteFields:r.site_fields||null,siteMode:r.site_mode||"custom",siteHookUrl:r.site_hook_url||"",siteInquiries:r.site_inquiries!==false,siteCmsUrl:r.site_cms_url||"",tagTemplates:Array.isArray(r.tag_templates)?r.tag_templates:[],receive:Object.assign({markup:0,round:10},r.receive||{})}),
  points:r=>({id:r.id,name:r.name,address:r.address||"",phone:r.phone||"",patentNo:r.patent_no||"",evotorStoreId:r.evotor_store_id||"",singleShop:r.single_shop===true,cashWh:r.cash_wh,serviceWh:r.service_wh,order:r.sort,active:r.is_active}),
  warehouses:r=>({id:r.id,name:r.name,kind:r.kind||"",address:r.address||"",pointId:r.point_id,order:r.sort,active:r.is_active}),
  categories:r=>({id:r.id,name:["акссесуары","акcсесуары","аксcесуары","акccесуары"].includes(String(r.name||"").trim().toLowerCase())?"Аксессуары":r.name,parentId:r.parent_id||"",isDevice:r.is_device,isUsed:!!r.is_used}),
  suppliers:r=>({id:r.id,name:r.name,inn:r.inn||"",contact:r.contact||"",phone:r.phone||"",note:r.note||"",priceUpdatedAt:r.price_updated_at||""}),
  sprices:r=>({id:r.id,supplierId:r.supplier_id,name:r.name,sku:r.sku||"",brand:r.brand||"",price:num(r.price),stock:r.stock||"",note:r.note||"",productId:r.product_id||"",updatedAt:r.updated_at,
    _s:[r.name,r.sku,r.brand,r.note].join(" ").toLowerCase().replace(/ё/g,"е").replace(/[^a-zа-я0-9]+/g," ")}),
  services:r=>({id:r.id,name:r.name,group:r.grp||"",price:num(r.price)}),
  customers:r=>({id:r.id,name:r.name,phone:App.fmtPhone(r.phone),phone2:r.phone2?App.fmtPhone(r.phone2):"",email:r.email||"",birthday:r.birthday||"",source:r.source||"",
    discount:num(r.discount),tags:r.tags||[],blacklisted:r.blacklisted,blackReason:r.black_reason||"",note:r.note||"",mergedInto:r.merged_into,createdAt:r.created_at}),
  products:r=>({id:r.id,name:r.name,categoryId:r.category_id||"",brand:r.brand||"",condition:r.condition,sku:r.sku||"",barcode:r.barcode||"",serial:r.serial||"",
    cost:num(r.cost),costKnown:r.cost!=null,lastCost:num(r.last_cost),price:num(r.price),oldPrice:r.old_price==null?null:num(r.old_price),minQty:r.min_qty,warrantyMonths:r.warranty_months,batteryHealth:r.battery_health,diagnostics:r.diagnostics||"",
    kit:r.kit||"",trackSerial:!!r.track_serial,attrs:r.attrs||{},catalogId:r.catalog_id||"",model:r.model||"",memory:r.memory||"",color:r.color||"",avitoPrice:r.avito_price==null?"":num(r.avito_price),ownership:r.ownership,onSite:r.on_site,onAvito:r.on_avito,archived:r.is_archived,note:r.description||"",approval:r.approval||"",approvalBy:r.approval_by||"",approvalAt:r.approval_at||"",approvalNote:r.approval_note||"",
    createdAt:r.created_at,stock:{}}),
  sales:r=>({id:r.id,num:r.num,pointId:r.point_id,whId:r.warehouse_id,shiftId:r.shift_id,customerId:r.customer_id,channel:r.channel,subtotal:num(r.subtotal),discount:num(r.discount),
    tradeIn:r.tradein_device||num(r.tradein_amount)>0?{device:r.tradein_device,amount:num(r.tradein_amount),imei:r.tradein_imei||""}:null,total:num(r.total),status:r.status,by:r.staff_id,createdAt:r.created_at,
    items:(r.sale_items||[]).sort((a,b)=>a.id-b.id).map(i=>({line:i.id,productId:i.product_id,name:i.name,kind:i.kind||"",serial:i.serial||"",qty:i.qty,price:num(i.price),disc:num(i.line_discount),cost:num(i.cost),costKnown:i.cost!=null,warranty:i.warranty_months,model:i.model||"",memory:i.memory||"",color:i.color||"",condition:i.condition||"",battery:i.battery_health,kit:i.kit||"",unitId:i.unit_id||""})),
    payments:(r.sale_payments||[]).map(p=>({method:p.method,amount:num(p.amount)}))}),
  returns:r=>({id:r.id,num:r.num,saleId:r.sale_id,customerId:r.customer_id,amount:num(r.amount),method:r.method,
    debtOffset:num(r.debt_offset),payments:num(r.debt_offset)?[{method:"debt",amount:num(r.debt_offset)},{method:r.method,amount:App.moneyDiff(r.amount,r.debt_offset)}]:undefined,
    reason:r.reason,note:r.note||"",whId:r.warehouse_id,defect:r.is_defect,
    shiftId:r.shift_id,by:r.staff_id,createdAt:r.created_at,
    items:(r.return_items||[]).map(i=>({line:i.sale_item_id,qty:i.qty,productId:i.sale_items&&i.sale_items.product_id,name:i.sale_items&&i.sale_items.name,price:num(i.sale_items&&i.sale_items.price),cost:num(i.sale_items&&i.sale_items.cost),costKnown:i.sale_items?.cost!=null}))}),
  docs:r=>({id:r.id,num:r.num,type:r.type,poId:r.po_id||"",status:r.status,whFrom:r.wh_from||"",whTo:r.wh_to||"",supplierId:r.supplier_id||"",invoice:r.invoice||"",reason:r.reason||"",catId:r.category_id||"",note:r.note||"",payments:Array.isArray(r.payments)?r.payments:[],extraCost:num(r.extra_cost),payAccount:r.pay_account||"",
    by:r.created_by,createdAt:r.created_at,postedAt:r.posted_at,cancelledAt:r.cancelled_at,postedBy:r.posted_by,cancelledBy:r.cancelled_by,countRevision:r.count_revision||0,zones:r.count_zones,countSize:r.count_size,
    photos:(r.stock_doc_photos||[]).sort((a,b)=>String(a.created_at).localeCompare(b.created_at)).map(p=>({id:p.id,path:p.path,at:p.created_at})),
    lines:(r.stock_doc_lines||[]).sort((a,b)=>a.id-b.id).map(l=>({id:l.id,productId:l.product_id,name:(App.byId("products",l.product_id)||{}).name||"Товар",qty:l.qty,expected:l.expected,parts:l.count_parts,costKnown:l.cost!=null,counted:l.counted==null?"":l.counted,cost:num(l.cost),salePrice:l.sale_price==null?"":num(l.sale_price),newUnits:l.new_units||[],unitIds:l.unit_ids||[],foundCodes:l.found_codes||[],unitLog:l.unit_log||[]}))}),
  units:r=>({id:r.id,productId:r.product_id,imei:r.imei||"",imei2:r.imei2||"",serialNo:r.serial_no||"",partNo:r.part_no||"",whId:r.warehouse_id||"",status:r.status,condition:r.condition||"",batteryHealth:r.battery_health,costKnown:r.cost!=null,
    diagnostics:r.diagnostics||"",kit:r.kit||"",cost:num(r.cost),price:r.price==null?"":num(r.price),note:r.note||"",saleItemId:r.sale_item_id,lastRef:r.last_ref||"",attrs:r.attrs||{},createdAt:r.created_at,updatedAt:r.updated_at,onSite:r.on_site!==false,wooId:r.woo_id||null,originRef:r.origin_ref||""}),
  models:r=>({id:r.id,family:r.family,name:r.name,year:r.year,memories:r.memories||[],colors:r.colors||[],options:r.options||{},order:r.sort,active:r.is_active}),
  movements:r=>({id:r.id,productId:r.product_id,productName:(App.byId("products",r.product_id)||{}).name||"Товар",whId:r.warehouse_id,qty:r.qty,type:r.type,ref:r.ref||"",note:r.note||"",by:r.staff_id,at:r.created_at}),
  shifts:r=>({id:r.id,num:r.num,pointId:r.point_id,status:r.status,openedAt:r.opened_at,openedBy:r.opened_by,openCash:num(r.open_cash),closedAt:r.closed_at,closedBy:r.closed_by,
    countedCash:num(r.counted_cash),expectedCash:num(r.expected_cash),diff:num(r.diff),hasCount:r.counted_cash!=null&&r.expected_cash!=null,closeNote:r.close_note||""}),
  cashops:r=>({id:r.id,shiftId:r.shift_id,pointId:r.point_id,type:r.type,method:r.method,amount:num(r.amount),ref:r.ref||"",note:r.note||"",by:r.staff_id,at:r.created_at}),
  staff:r=>({id:r.id,denied:r.denied_access||[],fullName:r.full_name,role:r.role,pointId:r.point_id,phone:r.phone||"",active:r.is_active,email:r.email||"",mustChange:!!r.must_change_password,createdAt:r.created_at,lastSeen:r.last_seen_at||"",blockedAt:r.blocked_at||""}),
  staffreq:r=>({id:r.id,email:r.email||"",fullName:r.full_name||"",at:r.created_at}),
  siteorders:r=>({id:r.id,source:r.source||(r.woo_id?"woocommerce":"site"),extId:r.ext_id||"",wooId:r.woo_id,num:r.num,status:r.status,wooStatus:r.woo_status||"",customerId:r.customer_id||"",name:r.name||"",phone:r.phone||"",email:r.email||"",address:r.address||"",delivery:r.delivery||"",payment:r.payment||"",paid:!!r.paid,total:num(r.total),note:r.note||"",problems:r.problems||"",saleId:r.sale_id||"",tradeIn:r.trade_in||null,bonusUsed:num(r.bonus_used),promoCode:r.promo_code||"",createdAt:r.created_at,
    items:(r.items||[]).map(i=>({productId:i.product_id||"",unitId:i.unit_id||"",name:i.name||"",sku:i.sku||"",qty:num(i.qty),price:num(i.price),from:i.from||[],problem:i.problem||""}))}),
  siteinquiries:r=>({id:r.id,num:r.num,source:r.source||"site",extId:r.ext_id||"",kind:r.kind,status:r.status,customerId:r.customer_id||"",pointId:r.point_id||"",orderId:r.order_id||"",productId:r.product_id||"",unitId:r.unit_id||"",name:r.name||"",phone:r.phone||"",email:r.email||"",title:r.title||"",estimate:r.estimate==null?null:num(r.estimate),finalEstimate:r.final_estimate==null?null:num(r.final_estimate),payload:r.payload||{},note:r.note||"",managerNote:r.manager_note||"",dealId:r.deal_id||"",repairId:r.repair_id||"",preorderId:r.preorder_id||"",waitlistId:r.waitlist_id||"",createdAt:r.created_at,updatedAt:r.updated_at}),
  finaccounts:r=>({id:r.id,name:r.name,kind:r.kind,pointId:r.point_id||"",opening:num(r.opening),noncash:!!r.noncash,active:r.is_active!==false,sort:r.sort||0,createdAt:r.created_at}),
  fincats:r=>({id:r.id,name:r.name,kind:r.kind,inPnl:r.in_pnl!==false,active:r.is_active!==false,sort:r.sort||0}),
  finops:r=>({id:r.id,num:r.num,date:r.op_date,kind:r.kind,accountId:r.account_id,toAccountId:r.to_account_id||"",amount:num(r.amount),catId:r.category_id||"",debtId:r.debt_id||"",planId:r.plan_id||"",
    counterparty:r.counterparty||"",note:r.note||"",cashOpIds:r.cash_op_ids||[],by:r.staff_id,createdAt:r.created_at,cancelledAt:r.cancelled_at||"",payee:r.payee_staff||"",payrollMonth:(r.payroll_month||"").slice(0,7),pointId:r.point_id||"",channel:r.channel||""}),
  debts:r=>({id:r.id,num:r.num,direction:r.direction,kind:r.kind,counterparty:r.counterparty||"",supplierId:r.supplier_id||"",customerId:r.customer_id||"",saleId:r.sale_id||"",docId:r.doc_id||"",
    amount:num(r.amount),dueDate:r.due_date||"",note:r.note||"",status:r.status,createdAt:r.created_at,closedAt:r.closed_at||""}),
  finplans:r=>({id:r.id,name:r.name,kind:r.kind,amount:num(r.amount),catId:r.category_id||"",accountId:r.account_id||"",counterparty:r.counterparty||"",period:r.period,nextDate:r.next_date,note:r.note||"",active:r.is_active!==false}),
  repairs:r=>({id:r.id,num:r.num,pointId:r.point_id||"",customerId:r.customer_id,device:r.device,imei:r.imei||"",problem:r.problem||"",kit:r.kit||"",appearance:r.appearance||"",devicePass:r.device_pass||"",
    status:r.status,master:r.master||"",masterId:r.master_id||"",diagnosis:r.diagnosis||"",estimate:num(r.estimate),approved:r.approved,approvedSum:r.approved_sum==null?null:num(r.approved_sum),finalPrice:num(r.final_price),finalPriceKnown:r.final_price!=null,
    dueDate:r.due_date||"",readyAt:r.ready_at||"",closedAt:r.closed_at||"",warrantyDays:num(r.warranty_days),warrantyOf:r.warranty_of||"",cancelReason:r.cancel_reason||"",source:r.source||"",diagFee:num(r.diag_fee),saleId:r.sale_id||"",unitId:r.unit_id||"",
    by:r.created_by,createdAt:r.created_at,checklist:r.checklist||{},modelId:r.model_id||"",approveToken:r.approve_token||"",clientDecision:r.client_decision||null,
    photos:(r.repair_photos||[]).map(x=>({id:x.id,path:x.path,kind:x.kind,by:x.created_by,at:x.created_at})).sort((a,b)=>String(a.at).localeCompare(b.at)),
    partReqs:(r.repair_part_requests||[]).map(x=>({id:x.id,productId:x.product_id||"",name:x.name,qty:num(x.qty)||1,receivedQty:num(x.received_qty),status:x.status,note:x.note||"",at:x.created_at,arrivedAt:x.arrived_at||""})).sort((a,b)=>String(a.at).localeCompare(b.at)),
    services:(r.repair_services||[]).map(x=>({id:x.id,serviceId:x.service_id||"",name:x.name,price:num(x.price),qty:num(x.qty)||1})).sort((a,b)=>a.id-b.id),
    parts:(r.repair_parts||[]).map(x=>({id:x.id,productId:x.product_id,whId:x.warehouse_id,name:x.name,qty:num(x.qty),price:num(x.price),cost:num(x.cost),costKnown:x.cost!=null,returned:!!x.returned})).sort((a,b)=>a.id-b.id),
    history:(r.repair_history||[]).map(h=>({id:h.id,status:h.status,note:h.note||"",by:h.staff_id,at:h.created_at})).sort((a,b)=>String(a.at).localeCompare(b.at))}),
  porders:r=>({id:r.id,num:r.num,supplierId:r.supplier_id||"",whId:r.wh_id||"",status:r.status,expectedDate:r.expected_date||"",note:r.note||"",by:r.created_by,createdAt:r.created_at,
    lines:(r.purchase_order_lines||[]).sort((a,b)=>a.id-b.id).map(l=>({id:l.id,productId:l.product_id,qty:num(l.qty),cost:num(l.cost),received:num(l.received)}))}),
  payrules:r=>({id:r.staff_id,staffId:r.staff_id,base:num(r.base_month),perShift:num(r.per_shift),pctSales:num(r.pct_sales),pctProfit:num(r.pct_profit),pctWorks:num(r.pct_works),note:r.note||""}),
  unitcosts:r=>({id:r.id,unitId:r.unit_id,kind:r.kind,productId:r.product_id||"",whId:r.warehouse_id||"",name:r.name,qty:num(r.qty),amount:num(r.amount),note:r.note||"",by:r.staff_id,at:r.created_at}),
  waitlist:r=>({id:r.id,customerId:r.customer_id||"",productId:r.product_id||"",request:r.request,qty:num(r.qty)||1,maxPrice:r.max_price==null?"":num(r.max_price),pointId:r.point_id||"",status:r.status,note:r.note||"",by:r.created_by,createdAt:r.created_at,readyAt:r.ready_at||"",closedAt:r.closed_at||""}),
  lostdemand:r=>({id:r.id,request:r.request,productId:r.product_id||"",qty:num(r.qty)||1,reason:r.reason||"",pointId:r.point_id||"",by:r.staff_id,createdAt:r.created_at}),
  tasks:r=>({id:r.id,title:r.title,note:r.note||"",dueDate:r.due_date||"",assignee:r.assignee||"",pointId:r.point_id||"",customerId:r.customer_id||"",refType:r.ref_type||"",refId:r.ref_id||"",autoKey:r.auto_key||"",status:r.status,by:r.created_by,createdAt:r.created_at,doneAt:r.done_at||"",doneBy:r.done_by||""}),
  bonusops:r=>({id:r.id,customerId:r.customer_id,saleId:r.sale_id||"",kind:r.kind,amount:num(r.amount),note:r.note||"",by:r.staff_id,at:r.created_at}),
  preorders:r=>({id:r.id,num:r.num,pointId:r.point_id||"",customerId:r.customer_id,productId:r.product_id,unitId:r.unit_id||"",price:num(r.price),status:r.status,dueDate:r.due_date||"",note:r.note||"",
    saleId:r.sale_id||"",by:r.created_by,createdAt:r.created_at,arrivedAt:r.arrived_at,closedAt:r.closed_at,cancelReason:r.cancel_reason||""}),
  deals:r=>({id:r.id,num:r.num,kind:r.kind,customerId:r.customer_id,pointId:r.point_id||"",productId:r.product_id||"",unitId:r.unit_id||"",device:r.device,imei:r.imei||"",amount:num(r.amount),price:r.price==null?null:num(r.price),
    termDays:r.term_days,payMethod:r.pay_method||"",person:r.person||{},status:r.status,saleId:r.sale_id||"",debtId:r.debt_id||"",note:r.note||"",by:r.created_by,createdAt:r.created_at,closedAt:r.closed_at||""}),
  evotor:r=>({id:r.id,storeId:r.store_id,pointId:r.point_id||"",deviceId:r.device_id||"",type:r.doc_type,number:r.number||"",at:r.closed_at,total:num(r.total),payments:r.payments||{},items:r.items||[],
    saleId:r.sale_id||"",returnId:r.return_id||"",status:r.status,note:r.note||""}),
  log:r=>({id:r.id,at:r.created_at,by:r.staff_id,action:r.action,ref:r.ref||"",details:r.details||"",entity:r.entity||"",entityId:r.entity_id||""})
};
/* что загружать для каждого раздела */
const L={
  settings:async()=>(await all("settings")).map(M.settings),
  points:async()=>(await all("points")).map(M.points),
  warehouses:async()=>(await all("warehouses","*",r=>r.order("sort").order("id"))).map(M.warehouses),
  partcats:()=>all("service_part_categories","id,name",r=>r.order("id")),
  partlinks:async()=>(await all("service_part_assignments","product_id,category_id",r=>r.order("product_id")))
    .map(r=>({id:r.product_id,categoryId:r.category_id})),
  categories:async()=>(await all("categories","*",r=>r.order("id"))).map(M.categories),
  suppliers:async()=>(await all("suppliers")).map(M.suppliers),
  services:async()=>(await all("services")).map(M.services),
  svcprices:async()=>(await all("service_prices")).map(r=>({id:r.id,serviceId:r.service_id,modelId:r.model_id,price:num(r.price),partId:r.part_product_id||""})),
  customers:async()=>(await all("customers")).map(M.customers),
  products:async(select=sel("products"))=>{const [ps,st]=await Promise.all([all("products",select,r=>r.order("id")),all("stock","*",r=>r.order("product_id").order("warehouse_id"))]);const list=ps.map(M.products);const by=Object.fromEntries(list.map(p=>[p.id,p]));
    if(st.length>=readLimit)Object.defineProperty(list,'stockIncomplete',{value:true});
    st.forEach(s=>{const p=by[s.product_id];if(p)p.stock[s.warehouse_id]=s.qty});return list},
  sales:async()=>{
    // Keep receipt-only identifiers out of inventory and the offline catalogue.
    const scoped=['seller','master'].includes(App.me.role);
    const [sales,devices]=await Promise.all([
      all('sales','*,sale_items('+sel('sale_items')+'),sale_payments(*)',r=>r.order('created_at',{ascending:false}).order('id')),
      scoped?allRpc('local_sold_devices').catch(e=>{console.warn('local_sold_devices',e);return []}):[]
    ]);
    const rows=sales.map(M.sales);
    if(devices.length)Object.defineProperty(rows,'soldDevices',{value:new Map(devices.map(r=>[r.id,{
      id:r.id,productId:r.product_id,saleItemId:r.sale_item_id,imei:r.imei,imei2:r.imei2,serialNo:r.serial_no,
      status:'sold',receiptOnly:true
    }]))});
    return rows;
  },
  returns:async()=>(await all("returns","*,return_items(*,sale_items(product_id,name,price"+(secured()?"":",cost")+"))")).map(M.returns),
  docs:async()=>(await all("stock_docs","*,stock_doc_lines("+sel("stock_doc_lines")+"),stock_doc_photos(id,path,created_at)")).map(M.docs),
  movements:async()=>(await q(sb.from("stock_movements").select("*").order("created_at",{ascending:false}).limit(1000),"movements")).map(M.movements),
  shifts:async()=>(await all("shifts","*",r=>r.order('id'))).map(M.shifts),
  cashops:async()=>(await all("cash_ops","*",r=>r.order("created_at",{ascending:false}).order('id'))).map(M.cashops),
  staff:async()=>(await all("staff")).map(M.staff),
  staffreq:async()=>(await all("staff_requests")).map(M.staffreq),
  units:async(select=sel("units"))=>(await all("units",select,r=>r.order("id"))).map(M.units),
  models:async()=>(await all("apple_models","*",r=>r.order("sort"))).map(M.models),
  siteorders:async()=>(await all("site_orders","*",r=>r.order("created_at",{ascending:false}))).map(M.siteorders),
 siteinquiries:async()=>(await all("site_inquiries","*",r=>r.order("created_at",{ascending:false}))).map(M.siteinquiries),
  sprices:async()=>App.can("cost")?(await all("supplier_prices")).map(M.sprices):[],
  finaccounts:async()=>App.can("finance")?(await all("fin_accounts")).map(M.finaccounts):[],
  fincats:async()=>App.can("finance")?(await all("fin_categories")).map(M.fincats):[],
  finops:async()=>App.can("finance")?(await all("fin_ops","*",r=>r.order('id'))).map(M.finops):[],
  debts:async()=>App.can("finance")?(await all("debts")).map(M.debts):[],
  finplans:async()=>App.can("finance")?(await all("fin_plans")).map(M.finplans):[],
  repairs:async()=>{
    const [repairs,holds]=await Promise.all([
      all("repairs","*,repair_services(*),repair_parts("+sel("repair_parts")+"),repair_history(*),repair_photos(*),repair_part_requests(*)",r=>r.order("created_at",{ascending:false})),
      App.singleShop()?allRpc("service_holds"):[]
    ]);
    const rows=repairs.map(M.repairs);
    Object.defineProperty(rows,"partHolds",{value:new Map(holds.map(h=>[h.product_id,num(h.qty)]))});
    return rows;
  },
  porders:async()=>{
    if(!App.can('stock'))return [];
    const [rows,supply]=await Promise.all([all('purchase_orders','*,purchase_order_lines(*)',r=>r.order('created_at',{ascending:false})),allRpc('shipment_supply')]);
    const list=rows.map(M.porders);
    Object.defineProperty(list,'shipments',{value:supply});
    return list;
  },
  payrules:async()=>(await all("pay_rules")).map(M.payrules),
  unitcosts:async()=>App.can("cost")||App.me.role==="master"?(await all("unit_costs")).map(M.unitcosts):[],
  waitlist:async()=>(await all("waitlist","*",r=>r.order("created_at",{ascending:false}))).map(M.waitlist),
  lostdemand:async()=>(await all('lost_demand','*',r=>r.order('created_at',{ascending:false}).order('id'))).map(M.lostdemand),
  tasks:async()=>(await all("tasks","*",r=>r.order("created_at",{ascending:false}))).map(M.tasks),
  bonusops:async()=>(await all("bonus_ops")).map(M.bonusops),
  preorders:async()=>{
    // Point-scoped employees cannot read other customers' orders. Only fetch
    // the effective reduction for the stock visible to them, in the same reload.
    const scoped=['seller','master'].includes(App.me.role);
    const [orders,holds]=await Promise.all([all('preorders','*',r=>r.order('created_at',{ascending:false})),scoped?allRpc('retail_holds'):null]);
    const rows=orders.map(M.preorders);
    if(holds)Object.defineProperty(rows,'retailHolds',{value:new Map(holds.map(h=>[h.product_id,num(h.qty)]))});
    return rows;
  },
  deals:async()=>(await all("buy_deals","*",r=>r.order("created_at",{ascending:false}))).map(M.deals),
  evotor:async()=>App.can("sale")||App.can("reports")?(await q(sb.from("evotor_receipts").select("id,store_id,point_id,device_id,doc_type,number,closed_at,total,payments,items,sale_id,return_id,status,note").order("closed_at",{ascending:false}).limit(5000),"evotor")).map(M.evotor):[],
  log:async()=>{
    const rows=(await q(sb.from('audit_log').select('*').order('created_at',{ascending:false}).order('id',{ascending:false}).limit(500),'log')).map(M.log);
    // Общая лента может закончиться раньше семи дней. Дочитываем только
    // метаданные правок чека, не расширяя ленту и не загружая тексты журнала.
    if(rows.length<500||!App.can('log'))return rows;
    const from=App.shiftCalendarDays(new Date(),-6);from.setHours(0,0,0,0);
    if(App.ts(rows[499].at)>=from){
      let events=null;
      try{
        const result=await all('audit_log','id,staff_id,action,created_at,entity,entity_id',r=>r
          .gte('created_at',from.toISOString()).eq('entity','shift').in('action',App.checkActions)
          .order('created_at').order('id'));
        if(result.length<readLimit)events=result.map(M.log);
      }catch(e){console.warn('Не удалось загрузить действия кассиров',e.code||e.name)}
      Object.defineProperty(rows,'cashierEdits',{value:events});
    }
    return rows;
  }
};
App.checkActions=['Касса: удалена позиция','Касса: очищен неоплаченный чек'];
/* таблица базы → разделы, которые нужно перечитать */
const T={service_part_categories:["partcats"],service_part_assignments:["partlinks"],settings:["settings"],points:["points","partlinks"],warehouses:["warehouses"],categories:["categories"],suppliers:["suppliers"],services:["services"],
  customers:["customers"],products:["products"],stock:["products","partlinks"],stock_movements:["movements"],stock_docs:["docs"],stock_doc_lines:["docs"],
  sales:["sales"],sale_items:["sales"],sale_payments:["sales"],returns:["returns"],return_items:["returns"],shifts:["shifts"],cash_ops:["cashops"],
  staff:["staff"],staff_requests:["staffreq"],audit_log:["log"],units:["units"],apple_models:["models"],site_orders:["siteorders"],site_inquiries:["siteinquiries"],supplier_prices:["sprices"],
  fin_accounts:["finaccounts"],fin_categories:["fincats"],fin_ops:["finops"],debts:["debts"],fin_plans:["finplans"],
  repairs:["repairs"],repair_services:["repairs"],repair_parts:["repairs"],repair_history:["repairs"],repair_photos:["repairs"],repair_part_requests:["repairs"],service_prices:["svcprices"],
  purchase_orders:["porders"],purchase_order_lines:["porders"],pay_rules:["payrules"],
  unit_costs:["unitcosts"],waitlist:["waitlist"],lost_demand:["lostdemand"],tasks:["tasks"],bonus_ops:["bonusops"],buy_deals:["deals"],preorders:["preorders"],evotor_receipts:["evotor"]};

const failedLoads=new Set(),lastGood=new Set();
const posDeferred=new Set([
  "partcats","partlinks",
  "docs","staffreq","log","sprices","finaccounts","fincats","finops","finplans",
  "porders","payrules","unitcosts","waitlist","lostdemand","tasks","evotor","siteinquiries"
]);
const inventory=['products','units','preorders'];
const posCatalogue=[...inventory,"warehouses","categories"];
// Поля M.products и M.units, доступные через API. Себестоимость приходит отдельно через costs_*.
const posCatalogueFields=new Map([
  ["products",[
    "id","name","category_id","brand","condition","sku","barcode","serial","price","old_price","min_qty",
    "warranty_months","battery_health","diagnostics","kit","track_serial","attrs","catalog_id",
    "model","memory","color","avito_price","ownership","on_site","on_avito","is_archived","description",
    "approval","approval_by","approval_at","approval_note","created_at"
  ].join(",")],
  ["units",[
    "id","product_id","imei","imei2","serial_no","part_no","warehouse_id","status","condition",
    "battery_health","diagnostics","kit","price","note","sale_item_id","last_ref","attrs",
    "created_at","updated_at","on_site","woo_id","origin_ref"
  ].join(",")]
]);
const posTransactionData=["settings","shifts","cashops","customers","bonusops"];
App.dataReady=key=>lastGood.has(key)&&!failedLoads.has(key)&&!App.wsSkip?.(key);
// Только для полных выборок через all(): на границе лимита полнота не гарантирована.
App.reportReady=keys=>keys.every(key=>App.dataReady(key)&&S[key].length<readLimit);
// Для оборачиваемости нужна вся история периода, а не последние 1000 движений.
App.turnoverMoves=async from=>{
  if(!App.can('reports')||!App.can('cost')||!App.can('allPoints'))throw Error('Нет доступа к аналитике');
  const rows=await all('stock_movements','product_id,warehouse_id,qty,created_at',r=>
    r.gte('created_at',from.toISOString()).order('created_at').order('id'));
  if(rows.length>=readLimit)throw Error('За период слишком много движений для точного расчёта');
  return rows.map(m=>({productId:m.product_id,whId:m.warehouse_id,qty:m.qty,at:m.created_at}));
};
const posSalesHistory=["sales","returns"];
let posHistoryLoading=false;
const loadedVersions=new Map(),historyVersions=new Map(),costVersions=new Map();
App.costRevision=col=>costVersions.get(col);
App.posHistoryPending=()=>posHistoryLoading||posSalesHistory.some(col=>!failedLoads.has(col)&&loadedVersions.get(col)!==historyVersions.get(col));
App.posSalesReady=()=>!App.restoredPos&&!App.posHistoryPending()&&posSalesHistory.every(col=>!failedLoads.has(col));
App.serviceCategoriesReady=()=>["partcats","partlinks"].every(col=>lastGood.has(col)&&!failedLoads.has(col));
App.posCatalogueReady=()=>posCatalogue.every(col=>!failedLoads.has(col));
App.posOperationsReady=()=>App.posStartup!=="core"&&App.posStartup!=="search"&&
  App.posCatalogueReady()&&posTransactionData.every(col=>!failedLoads.has(col));
// Preview rows from pos_opening_search are never sufficient to edit a receipt.
let draftOperator=null;
App.posDraftReady=()=>App.posStartup==="search"&&!App.posOpeningLookup&&
  !!draftOperator&&draftOperator===App.me.id&&App.can("sale")&&App.localPos?.available()&&
  !recovering&&!signingOut&&openingPos()&&!!App.posWarehouse()&&App.posCatalogueReady()&&
  posTransactionData.every(col=>!failedLoads.has(col));
let screenWarning="";
function reportLoadFailures(){
  if(failedLoads.size){
    App.banner(screenWarning+"Часть данных не загрузилась. ","err");
    const retry=document.createElement("button");
    retry.type="button";retry.className="btn sm";retry.textContent="Повторить запрос";
    retry.onclick=async()=>{retry.disabled=true;try{await App.reload([...failedLoads])}finally{retry.disabled=false}};
    document.getElementById("banner").append(retry);
  }else if(screenWarning)App.banner(screenWarning,"err");
  else if(document.querySelector("#banner.err button"))App.banner(App.posStartup==="search"?"Загружаем данные для продажи…":"");
}
let reloadVersion=0;
App.reload = async function(cols,{render=true,afterRows,startupCatalogue=false,applied,authorizedCosts=false}={}){
  cols=[...new Set(cols.flatMap(c=>L[c]?[c]:(T[c]||[])))].filter(c=>L[c]&&!(App.wsSkip&&App.wsSkip(c)));
  // A receipt, a serial reservation and a network hold can affect the same
  // item. Never combine successful inventory reads with stale failed ones.
  if(inventory.some(key=>cols.includes(key)))for(const key of inventory)if(!cols.includes(key))cols.push(key);
  const version=++reloadVersion;
  const fields=loadCols();
  const useCatalogueFields=startupCatalogue||App.posStartup==="search";
  const reads=new Map(cols.map(col=>{
    const select=useCatalogueFields&&posCatalogueFields.get(col);
    if(select)return [col,L[col](select)];
    return [col,protectedReads.has(col)?fields.then(()=>L[col]()):L[col]()];
  }));
  const needsCosts=(authorizedCosts||App.can("cost"))&&
    Object.values(costGroups).some(group=>group.some(col=>reads.has(col)));
  const pendingCosts=needsCosts?fields.then(()=>loadCosts(reads,authorizedCosts)):[];
  const res=await Promise.allSettled(reads.values());
  // Keep the offline catalog intact if reconnect only fetched part of the inventory.
  if(App.restoredPos&&res.some(r=>r.status==="rejected")){
    await pendingCosts;
    const denied=res.find(r=>r.reason?.denied);
    if(denied)throw denied.reason;
    const shift=res[cols.indexOf("shifts")];
    if(shift?.status==="fulfilled"&&!shift.value.some(s=>s.id===App.openShift()?.id&&s.status==="open")){
      S.shifts=[];
      await App.posCache.invalidate();
      App.schedule();
    }
    return false;
  }
  const inventoryError=res.find((r,i)=>r.status==='rejected'&&inventory.includes(cols[i])&&!r.reason?.transport)||
    res.find((r,i)=>r.status==='rejected'&&inventory.includes(cols[i]));
  res.forEach((r,i)=>{
    const key=cols[i];
    if(loadedVersions.get(key)>version)return;
    loadedVersions.set(key,version);
    if(inventoryError&&inventory.includes(key))r=inventoryError;
    if(r.status==="fulfilled"){S[key]=r.value;lastGood.add(key);failedLoads.delete(key)}
    else if(App.localPos?.available()&&lastGood.has(key)&&!failedLoads.has(key)&&
        (posCatalogue.includes(key)||posTransactionData.includes(key))&&
        (r.reason?.transport||/failed to fetch|networkerror|load failed/i.test(r.reason?.message))){
      App.localPos.interrupted();
    }
    else{failedLoads.add(key);console.warn(key,r.reason)}
  });
  reportLoadFailures();
  if(render&&App.posStartup==="search"&&cols.some(col=>posCatalogue.includes(col)))App.schedule(cols);
  const loadedRows={...S};
  const [costs]=await Promise.all([pendingCosts,afterRows?.()]);
  for(const [group,byId] of costs){
    if(!byId.size)continue;
    for(const col of group){
      if(inventoryError&&inventory.includes(col))continue;
      const rows=loadedRows[col];
      if(!rows||S[col]!==rows||loadedVersions.get(col)>version||costVersions.get(col)>version)continue;
      applyCosts(col,rows,byId);
      costVersions.set(col,version);
    }
  }
  // названия товаров в документах и движениях
  if(cols.includes("returns")||cols.includes("sales"))S.returns.forEach(r=>r.saleNum=(App.byId("sales",r.saleId)||{}).num||"");
  for(const col of posSalesHistory)if(loadedVersions.get(col)===version)historyVersions.set(col,version);
  if(cols.includes("products")){S.movements.forEach(m=>{const p=App.byId("products",m.productId);if(p)m.productName=p.name});S.docs.forEach(d=>d.lines.forEach(l=>{const p=App.byId("products",l.productId);if(p)l.name=p.name}))}
  if(render)App.schedule(cols);
  const complete=res.every(r=>r.status==="fulfilled");
  const shiftRead=cols.includes("shifts")&&loadedVersions.get("shifts")===version&&!failedLoads.has("shifts");
  if(App.posCache&&shiftRead&&(App.ws==="pos"||App.localPos?.available())&&!App.openShift()){
    const removed=await App.posCache.invalidate();
    if(applied&&!removed)return false;
    if(App.restoredPos)App.schedule();
  }else if(complete){
    const saved=await App.posCache?.changed(cols,applied);
    if(applied&&saved===false)return false;
  }
  return complete;
};
let pend=new Set(),pt=0;
function queueReload(cols){cols.forEach(c=>pend.add(c));clearTimeout(pt);pt=setTimeout(()=>{const c=[...pend];pend.clear();App.reload(c)},350)}
App.refresh = (...tables)=>queueReload(tables.flatMap(t=>T[t]||(L[t]?[t]:[])));

let channel=null;
async function verifyAssignment(){
  const user=App.me.id;
  if(!user||signingOut||recovering||App.restoredPos||!channel||window.navigator?.onLine===false)return;
  let current;
  try{
    const {session}=await q(sb.auth.getSession(),"session");
    if(session?.user?.id===user){
      current=await q(sb.from("staff").select("role,point_id,is_active,must_change_password,denied_access").eq("id",user).maybeSingle(),"staff");
    }
  }catch(e){
    if(!e.denied){App.banner("Не удалось сверить права сотрудника. Проверьте связь.","err");return}
  }
  if(signingOut||recovering||user!==App.me.id)return;
  // A cross-tab event may arrive before the SDK finishes changing its session.
  if(current&&App.sessionOperator&&App.sessionOperator!==user)return false;
  if(current&&current.is_active!==false&&!current.must_change_password&&
    JSON.stringify(current.denied_access||[])===JSON.stringify(App.me.denied||[])&&current.role===App.me.role&&current.point_id===App.me.pointId)return true;
  // Discard the obsolete workspace, never the durable receipt outbox.
  signingOut=true;
  App.clearRepairDesk?.();
  document.querySelector?.(".app")?.setAttribute("hidden","");
  document.getElementById("modal")?.setAttribute("hidden","");
  void clearRegister();
  return false;
}
App.authorizeExport=async()=>{
  if(!App.can("io")){App.toast("Экспорт доступен управляющему и владельцу");return false}
  if(!await verifyAssignment()||!App.can("io")||App.sessionOperator!==App.me.id){
    App.toast("Экспорт остановлен. Проверьте доступ и подключение.");
    return false;
  }
  return true;
};
window.addEventListener?.("online",verifyAssignment);
document.addEventListener?.("visibilitychange",()=>{
  if(document.visibilityState==="visible"&&navigator.onLine!==false)verifyAssignment();
});
function subscribe(){
  const previous=channel;
  channel=null;
  if(previous)sb.removeChannel(previous);
  const current=channel=sb.channel("icase-all");
  let interrupted=false;
  // Keep status outside the redrawn staff card, including on cached shells.
  let warning=document.getElementById("syncWarning");
  if(!warning){
    warning=document.createElement("div");
    warning.id="syncWarning";
    warning.setAttribute("role","status");
    document.getElementById("rail").append(warning);
  }
  warning.textContent="";
  function showSyncWarning(){
    warning.textContent="Нет автообновления";
    const button=document.createElement("button");
    button.type="button";button.className="btn sm";button.textContent="Обновить";
    button.setAttribute("aria-label","Обновить данные");
    button.onclick=async()=>{
      if(button.disabled)return;
      button.disabled=true;
      try{
        await verifyAssignment();
        if(signingOut)return;
        const ok=await App.reload(Object.keys(L));
        if(warning.contains(button))App.toast(ok?"Данные обновлены вручную":"Не удалось обновить все данные");
      }catch{if(warning.contains(button))App.toast("Не удалось обновить данные")}
      finally{button.disabled=false}
    };
    warning.append(button);
  }
  current.on("postgres_changes",{event:"*",schema:"public"},p=>{
    if(channel!==current)return;
    if(p.table==="staff"&&(p.new?.id===App.me.id||p.old?.id===App.me.id))void verifyAssignment();
    if(p.table==="repair_history")App.repairInbox?.refresh();
    if(App.can('stock')&&((p.table==='stock_movements'&&p.new?.ref?.startsWith('МП-'))||
      (p.table==='audit_log'&&p.new?.action?.startsWith('Между магазинами:'))))queueReload(['porders']);
    if(p.table==="staff"||p.table==="repairs"&&p.old?.point_id!==p.new?.point_id)App.repairInbox?.recheck();
    const cols=T[p.table];if(cols)queueReload(cols);
  }).subscribe(status=>{
    if(channel!==current)return;
    if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"||status==="CLOSED"){
      if(!interrupted)showSyncWarning();
      interrupted=true;
    }else if(status==="SUBSCRIBED"&&interrupted){
      interrupted=false;
      void verifyAssignment();
      App.repairInbox?.recheck();
      warning.textContent="";
      // Realtime resumes with new events. Reread records changed during the gap.
      queueReload(Object.keys(L));
    }
  });
}

/* ---------- вход ---------- */
App.auth = {
  async signIn(email,password){const {error}=await sb.auth.signInWithPassword({email,password});if(error)throw new Error(/Invalid login/i.test(error.message)?"Неверный email или пароль":/confirm/i.test(error.message)?"Подтвердите email по ссылке из письма":error.message)},
  async signUp(email,password,name){const {data,error}=await sb.auth.signUp({email,password,options:{data:{full_name:name}}});if(error)throw new Error(/registered/i.test(error.message)?"Этот email уже зарегистрирован":error.message);return data},
  async signOut(){await App.posCache?.forget();await sb.auth.signOut();location.reload()},
  async reset(email){const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});if(error)throw new Error(/rate limit/i.test(error.message)?"Слишком много писем — подождите несколько минут или попросите владельца прислать ссылку для входа":error.message)},
  async setPassword(pw){const {error}=await sb.auth.updateUser({password:pw});if(error)throw new Error(/different|same/i.test(error.message)?"Новый пароль должен отличаться от старого":/weak|short|least/i.test(error.message)?"Слишком простой пароль: минимум 8 символов":error.message);try{await q(sb.rpc("staff_password_changed"),"staff_password_changed")}catch{
    throw new Error("Пароль изменён. Не удалось подтвердить смену в CRM. Войдите с новым паролем и проверьте доступ.")
  }},
  async checkPassword(pw){const {error}=await sb.auth.signInWithPassword({email:App.me.email,password:pw});if(error)throw new Error("Текущий пароль неверный")},
  async setEmail(email){const {error}=await sb.auth.updateUser({email},{emailRedirectTo:location.origin+location.pathname});if(error)throw new Error(/registered|exists/i.test(error.message)?"Этот email уже занят":error.message)},
  async signOutAll(){await App.posCache?.forget();await sb.auth.signOut({scope:"global"});location.reload()},
};
function openingPos(){return !location.hash||location.hash==="#pos"}
function openingRegister(){
  return App.ws==="pos"&&openingPos();
}
async function requestPosRead(name,args,signal,timeout=6000){
  if(signal?.aborted)return {cancelled:true};
  const controller=new AbortController();
  let settle;
  const stopped=new Promise(resolve=>{settle=resolve});
  const stop=result=>{settle(result);controller.abort()};
  const cancel=()=>stop({cancelled:true});
  const deadline=setTimeout(()=>stop({timedOut:true}),timeout);
  signal?.addEventListener("abort",cancel,{once:true});
  try{return await Promise.race([sb.rpc(name,args).abortSignal(controller.signal),stopped])}
  finally{clearTimeout(deadline);signal?.removeEventListener("abort",cancel)}
}
async function readPosRpc(name,args,{signal,openingOperator}={}){
  // A connected Wi-Fi interface can still have no route to the server.
  // Only the initial context lookup can defer its retry to offline reconciliation.
  const prepared=openingOperator&&navigator.serviceWorker?.controller;
  let response=await requestPosRead(name,args,signal,prepared?2400:6000);
  if(response.timedOut||response.status===0||[502,503,504].includes(response.status)){
    if(!prepared||!await App.posCache?.hasShift(openingOperator)){
      response=await requestPosRead(name,args,signal);
    }
  }
  const {data,error,timedOut,cancelled}=response;
  if(cancelled)return null;
  if(timedOut||[0,502,503,504].includes(response.status))throw Object.assign(new Error("База не ответила при открытии кассы. Повторите попытку."),{transport:true});
  if([401,403].includes(response.status))throw err(response,name);
  if(error?.code==="PGRST202")return null;
  if(error)throw err(error,name);
  return data;
}
let lastOpeningLookup;
App.lookupPosProducts=async(text,signal)=>{
  const point=App.point();
  if(!point)return null;
  const rows=await readPosRpc("pos_opening_search",{p_query:text,p_point:point.id},{signal});
  if(!signal.aborted&&App.posOpeningLookup&&Array.isArray(rows))lastOpeningLookup={text,rows};
  return rows;
};
async function readPosCatalogue(afterRows){
  let refresh;
  do{
    refresh=false;
    const lookup=lastOpeningLookup;
    await App.reload(posCatalogue,{render:false,startupCatalogue:true,afterRows:()=>{
      if(recovering)return;
      if(App.posOpeningLookup&&App.posCatalogueReady()&&lookup!==lastOpeningLookup&&lastOpeningLookup){
        const wh=App.posWarehouse();
        const {text,rows}=lastOpeningLookup;
        const local=new Map(App.pickerMatches(text,wh,false,App.retailProduct,true).map(p=>[p.id,p]));
        refresh=rows.length!==local.size||rows.some(row=>{
          const p=local.get(row.id),qty=App.freeQty(p,wh);
          return !p||p.name!==row.name||p.price!==num(row.price)||qty!==num(row.qty)||
            p.serial!==(row.serial||"")||App.catName(p)!==row.category||
            (qty<=0&&App.whereElse(p,wh)!==(row.other||""));
        });
        if(refresh)return;
      }
      App.posOpeningLookup=false;
      return afterRows();
    }});
  }while(refresh&&!recovering);
}
async function readStartupData(subscribeOnce,startupPoints){
  if(App.pickWs){
    loadCols();
    const points=startupPoints?startupPoints.map(M.points):await L.points();
    if(recovering)return [];
    S.points=points;lastGood.add('points');failedLoads.delete('points');
    App.pickWs();
  }
  const cols=Object.keys(L).filter(k=>k!=="points");
  if(!openingRegister()){
    await Promise.all([App.reload(cols,{render:false}),App.loadApplication?.()]);
    return [];
  }
  App.banner("Загружаем каталог кассы…");
  if(startupPoints&&App.posSearchView&&App.point()?.cashWh){
    App.posOpeningLookup=true;
    App.posStartup="search";
    App.render();
  }
  const background=cols.filter(col=>posDeferred.has(col)&&!App.wsSkip?.(col));
  const history=cols.filter(col=>posSalesHistory.includes(col)&&!App.wsSkip?.(col));
  const operations=cols.filter(col=>!posDeferred.has(col)&&!posCatalogue.includes(col)&&!posSalesHistory.includes(col));
  posHistoryLoading=history.length>0;
  const operator=App.me.id;
  const checkout=App.loadCheckout?.()??App.loadApplication?.();
  const early=["settings","shifts"];
  const rest=operations.filter(col=>!early.includes(col));
  let remaining;
  const catalogue=readPosCatalogue(()=>{
    if(recovering)return;
    if(openingPos()&&App.posSearchView&&(!App.posCatalogueReady()||App.posWarehouse?.())){
      App.posStartup="search";
      if(!failedLoads.size)App.banner("Загружаем данные для продажи…");
      App.render();
      subscribeOnce();
    }
    // Keep transaction reads parallel with the protected catalog price reads.
    remaining=App.reload(rest,{render:false});
  });
  // Read the shift and settings with the catalog. The draft needs local holds
  // and catalog costs, but must not wait for the payment UI or unrelated views.
  const setup=App.reload(early,{render:false});
  const reservations=App.loadCart?.().then(()=>App.localPos.start());
  const draft=Promise.all([catalogue,setup,reservations]).then(()=>{
    draftOperator=operator;
    if(App.posDraftReady())App.schedule();
  });
  await Promise.all([draft,catalogue.then(()=>remaining),checkout]);
  if(!openingPos())await App.loadApplication?.();
  return [...history,...background];
}
let recovering=false,signingOut=false;
function observeSession(session){
  if(!session?.user?.id)return;
  App.sessionOperator=session.user.id;
  if(App.me.id!==App.sessionOperator)App.clearRepairDesk?.();
  if(channel&&App.me.id&&!signingOut&&!recovering){
    document.body.hidden=App.me.id!==App.sessionOperator;
    if(document.body.hidden)setTimeout(()=>verifyAssignment(),0);
  }
  App.registerPin?.checkOperator();
}
async function clearRegister(){
  signingOut=true;
  try{
    if(!App.posCache)await App.loadCheckout();
    await App.posCache.forget();
  }finally{location.reload()}
}
App.start = async function(){
  sb.auth.onAuthStateChange((ev,session)=>{
    if(session?.access_token)sb.realtime?.setAuth?.(session.access_token);
    if(ev==="SIGNED_OUT"){App.sessionOperator=null;App.clearRepairDesk?.();void clearRegister();return}
    observeSession(session);
    if(ev==="TOKEN_REFRESHED")setTimeout(()=>verifyAssignment(),0);
    if(ev==="PASSWORD_RECOVERY"){recovering=true;App.showLogin("newpass")}
  });
  try{
    // A saved CRM tab may reopen offline. Restore only the restricted POS workspace.
    const home=location.hash==="#pos"||App.posWorkspaceRequested?.()&&openingPos();
    const disconnected=home&&navigator.onLine===false;
    // An expired token may cause the SDK to wait for an unreachable refresh endpoint.
    const sessionRead=sb.auth.getSession().then(result=>{
      observeSession(result.data?.session);
      return result;
    });
    const {data,error}=disconnected?await Promise.race([sessionRead.catch(()=>({data:{}})),
      new Promise(resolve=>setTimeout(()=>resolve({data:{}}),1800))]):await sessionRead;
    if(recovering||signingOut)return;
    if(disconnected||home&&error&&err(error).transport)return await restoreRegister(data?.session);
    if(!data.session){
      App.showLogin("");
      return;
    }
    if(data.session.access_token)sb.realtime?.setAuth?.(data.session.access_token);
    try{await App.enter(data.session.user)}
    catch(e){
      if(e.denied)await App.posCache?.forget();
      if(!home||!e.transport||recovering)throw e;
      await restoreRegister(data.session);
    }
  }catch(e){if(!recovering)throw e}
};
async function restoreRegister(session){
  await App.loadCheckout();
  if(recovering)return;
  const restored=()=>{for(const key of [...posCatalogue,"settings","shifts"])lastGood.add(key)};
  if(!await App.posCache.restore(session,restored)){
    App.showLogin("",{error:"Нет сохранённой открытой смены для этого входа. Подключитесь к сети и откройте кассу."});
    return;
  }
}
let reconnecting;
App.resumeRegister=()=>{
  if(!App.restoredPos||recovering)return;
  return reconnecting??=resumeRegister().catch(async e=>{
    if(e.denied){
      await App.posCache.forget();
      location.reload();
      return;
    }
    if(!e.transport)App.banner("Не удалось проверить доступ. Подключитесь к сети и повторите вход.","err");
  }).finally(()=>{reconnecting=null});
};
function permittedRegister(context,operator,point,wh){
  const st=context?.employee,current=context?.points?.find(p=>p.id===point?.id);
  return !!(st&&st.id===operator&&st.is_active!==false&&!st.must_change_password&&
    (st.role==="owner"||!st.denied_access?.some(k=>k==="sale"||k==="view:pos"))&&
    ["owner","manager","seller"].includes(st.role)&&(st.role!=="seller"||st.point_id===point?.id)&&
    current?.is_active&&current.cash_wh===wh);
}
App.verifyPinSetup=async(id,shift)=>{
  const {data,error}=await sb.auth.getSession();
  if(error||data?.session?.user.id!==id||!(data.session.expires_at*1000>Date.now())||App.restoredPos)
    throw new Error("Для настройки ПИН войдите с интернетом");
  const context=await readPosRpc("pos_startup_context");
  if(!permittedRegister(context,id,App.point(),App.posWarehouse())){
    await App.posCache.forget();
    throw new Error("Не удалось подтвердить доступ к кассе");
  }
  if(!await App.reload(["shifts"],{render:false})||App.openShift()?.id!==shift||App.me.id!==id||
     !await App.posCache.authorize())throw new Error("Не удалось сохранить смену. Обновите кассу с интернетом");
};
async function resumeRegister(){
  const {data,error}=await sb.auth.getSession();
  if(data?.session&&data.session.user?.id!==App.me.id){
    await clearRegister();return;
  }
  if(App.registerPin?.active()&&(!data?.session||!(data.session.expires_at*1000>Date.now()))){
    App.registerPin.requireLogin();
    return;
  }
  if(error)throw err(error,"session");
  const user=data.session?.user;
  const context=user?.id===App.me.id?await readPosRpc("pos_startup_context"):null;
  const st=context?.employee,point=App.point(),wh=App.posWarehouse();
  if(!permittedRegister(context,App.me.id,point,wh)){
    await App.posCache.forget();
    App.closeModal();App.ACT.posClear();
    location.reload();return;
  }
  const cols=[...posCatalogue,...posTransactionData,"services"];
  const authorizedCosts=st.role==="manager"||st.role==="owner";
  if(!await App.reload(cols,{render:false,authorizedCosts}))return;
  if(recovering||!App.restoredPos)return;
  S.points=context.points.map(M.points);lastGood.add('points');failedLoads.delete('points');
  Object.assign(App.me,{denied:st.denied_access||[],role:st.role,pointId:st.point_id,name:st.full_name,phone:st.phone||"",email:user.email});
  App.restoredPos=false;
  // Restore the URL or the employee's saved workspace only after rechecking access.
  App.pickWs();
  if(!App.wsHas("pos"))App.pickWs("pos");
  App.posStartup="background";
  App.banner("");
  subscribe();
  App.posCache.start();
  App.localPos.resume();
  App.schedule();
  const other=Object.keys(L).filter(k=>k!=="points"&&!cols.includes(k)&&!App.wsSkip(k));
  try{await Promise.all([App.reload(other,{render:false}),App.loadApplication()]);App.registerWorker?.()}
  finally{App.posStartup=null;App.schedule()}
}
App.enter = async function(user){
  if(recovering)return;
  App.posStartup="core";
  draftOperator=null;
  App.posOpeningLookup=false;
  lastOpeningLookup=null;
  App.me.id=user.id;App.me.email=user.email;App.me.name=(user.user_metadata&&user.user_metadata.full_name)||user.email;
  const cashierHome=App.posWorkspaceRequested?.()&&openingPos();
  App.showApp();App.banner(cashierHome?"Проверяем доступ и точку кассы…":"Загружаем данные…");
  if(cashierHome)App.preloadCheckout?.();
  const context=cashierHome?await readPosRpc("pos_startup_context",undefined,{openingOperator:user.id}):null;
  const st=context?context.employee:await q(sb.from("staff").select("*").eq("id",user.id).maybeSingle(),"staff");
  if(recovering)return;
  if(!st||st.is_active===false){
    await App.posCache?.forget();
    const exists=await q(sb.rpc("staff_exists"),"staff_exists");
    if(!recovering)App.showPending(!exists,st&&st.is_active===false,user.app_metadata?.icase_owner===true&&!!user.email_confirmed_at);
    return;
  }
  App.me.denied=st.denied_access||[];App.me.role=st.role;App.me.pointId=st.point_id;App.me.name=st.full_name;App.me.phone=st.phone||"";
  if(st.must_change_password||!App.can("sale")||App.denied("view:pos")){
    await App.posCache?.forget();
    if(st.must_change_password){App.showLogin("newpass",{forced:true});return}
  }
  sb.rpc("staff_touch").then(()=>{},()=>{});
  try{const saved=localStorage.getItem("icase_point");if(saved)App.ui.pointId=saved}catch(e){}
  let subscribed=false;
  const subscribeOnce=()=>{if(!subscribed){subscribe();subscribed=true}};
  // A seller may also open a saved register without a workspace in the URL.
  const mayOpenRegister=App.posWorkspaceRequested?.(true)&&openingPos()&&App.can("sale")&&!App.denied("view:pos");
  let background;
  try{
    [background]=await Promise.all([readStartupData(subscribeOnce,context?.points),mayOpenRegister?null:App.loadApplication?.()]);
  }catch(e){
    if(recovering)return;
    if(App.posStartup!=="search")throw e;
    console.error(e);
    App.banner("Не удалось загрузить операции кассы. Обновите страницу.","err");
    return;
  }
  if(recovering)return;
  await App.localPos?.start();
  if(recovering)return;
  const deferApplication=mayOpenRegister&&openingRegister();
  App.posStartup=background.length||deferApplication?"background":null;
  if(!failedLoads.size)App.banner("");
  subscribeOnce();App.route();App.posCache?.start();App.localPos?.resume();
  if(!deferApplication)App.registerWorker?.();
  if(App.posStartup==="background"){
    const loadScreens=async()=>{
      await App.loadApplication?.();
      App.registerWorker?.();
      if(!openingPos()&&App.ui.view!==location.hash.slice(1))App.route();
      else App.schedule();
    };
    const history=background.filter(col=>posSalesHistory.includes(col));
    const other=background.filter(col=>!posSalesHistory.includes(col));
    const readHistory=async()=>{
      try{await App.reload(history,{render:false})}
      finally{posHistoryLoading=false;App.schedule()}
    };
    const results=await Promise.allSettled([deferApplication&&loadScreens(),history.length&&readHistory(),other.length&&App.reload(other,{render:false})]);
    if(results[0].status==="rejected"){
      screenWarning="Не удалось загрузить остальные разделы. Завершите чек и обновите страницу. ";
      reportLoadFailures();
    }
    App.posStartup=null;
    App.repairInbox?.render();
    if(App.ws==="pos"||deferApplication)App.schedule();
    for(const result of results)if(result.status==="rejected")console.warn("pos background",result.reason);
  }
  if(!failedLoads.has("tasks")&&!failedLoads.has("waitlist"))App.autoTasks?.();
};
App.claimOwner = async name=>{await q(sb.rpc("claim_owner",{p_name:name}),"claim_owner");location.reload()};
App.requestAccess = async name=>{await q(sb.from("staff_requests").upsert({id:App.me.id,email:App.me.email,full_name:name}),"staff_requests")};

/* ---------- запись ---------- */
const snake=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!==undefined));
App.api = {
  // автозадачи: повторно с тем же auto_key не создаются
  tasksAuto:async rows=>{if(!rows.length)return;await q(sb.from("tasks").upsert(rows,{onConflict:"auto_key",ignoreDuplicates:true}),"tasks");App.refresh("tasks")},
  upsertRule:async row=>{await q(sb.from("pay_rules").upsert(row,{onConflict:"staff_id"}).select(),"pay_rules");App.refresh("pay_rules")},
  insert:async(table,row)=>{const d=await q(sb.from(table).insert(snake(row)).select(sel(table)).single(),table);App.refresh(table);return d},
  insertAndCache:async(table,row)=>{const d=M[table](await App.api.insert(table,row));App.ensureLocal(table,d);return d},
  insertMany:async(table,rows)=>{if(!rows.length)return[];const d=await q(sb.from(table).insert(rows.map(snake)).select(sel(table)),table);App.refresh(table);return d},
  update:async(table,id,patch,key="id")=>{const d=await q(sb.from(table).update(snake(patch)).eq(key,id).select(SECURED.includes(table)?"id":"*"),table);if(!d.length)throw new Error("Нет прав на изменение или запись не найдена");App.refresh(table);return d[0]},
  updateSilent:async(table,id,patch,key="id")=>{const d=await q(sb.from(table).update(snake(patch)).eq(key,id).select(SECURED.includes(table)?"id":"*"),table);if(!d.length)throw new Error("Нет прав на изменение или запись не найдена");return d[0]},
  updateMany:async(table,ids,patch,key="id")=>{
    if(!ids.length)return[];
    const {data,error,count}=await sb.from(table).update(snake(patch),{count:"exact"}).in(key,ids).select(SECURED.includes(table)?"id":"*");
    if(error)throw err(error,table);
    App.refresh(table);
    const expected=new Set(ids).size,changed=count??data.length;
    if(changed!==expected)throw new Error(`Изменено ${changed} из ${expected}. Проверьте права и список товаров`);
    return data;
  },
  /* черновики приёмки (видны и там, где раздел «Склад» не загружается) */
  rcvDrafts:async()=>{const ds=(await q(sb.from("stock_docs").select("*,stock_doc_lines("+sel("stock_doc_lines")+"),stock_doc_photos(id,path,created_at)").eq("type","in").eq("status","draft").order("created_at",{ascending:false}).limit(30),"stock_docs")).map(M.docs);
    const ids=ds.flatMap(d=>d.lines.map(l=>l.id));if(secured()&&ids.length&&App.can("cost")){const m=new Map((await q(sb.rpc("costs_doc_lines").in("id",ids),"costs_doc_lines")).map(r=>[r.id,num(r.cost)]));ds.forEach(d=>d.lines.forEach(l=>{if(m.has(l.id))l.cost=m.get(l.id)}))}
    return ds},
  remove:async(table,id,key="id")=>{
    const rows=await q(sb.from(table).delete().eq(key,id).select(key),table);
    App.refresh(table);
    if(!rows.length)throw new Error("Запись уже удалена или нет права на удаление");
  },
  invoke:async(fn,body)=>{const {data,error}=await sb.functions.invoke(fn,{body:body||{}});if(error){let m=error.message;const st=error.context&&error.context.status;try{const t=await error.context.text();if(t){try{const j=JSON.parse(t);m=j.error||j.message||j.msg||(j.code?j.code+": "+m:m)}catch(e){m=t.slice(0,160)}}}catch(e){}if(st&&!String(m).includes(String(st)))m+=` (HTTP ${st})`;throw new Error(m)}return data},
  rpc:async(fn,args,refresh=[])=>{const d=await q(sb.rpc(fn,args),fn);App.refresh(...refresh);return d},
  audit:async(action,ref,details,shiftId)=>{
    try{
      const row={staff_id:App.me.id,action,ref:ref||'',details:details||''};
      if(shiftId)Object.assign(row,{entity:'shift',entity_id:shiftId});
      await q(sb.from('audit_log').insert(row),'audit_log');
      App.refresh('audit_log');return true;
    }catch(e){console.warn('Не удалось записать событие журнала',e.code||e.name);return false}
  },
  /* найти или создать клиента по телефону */
  customer:async(phone,name,source)=>{
    const k=App.phoneKey(phone);if(!k&&!name)return null;
    const c=App.findCustomerByPhone(phone);
    if(c){if(name&&(!c.name||c.name==="Без имени"))await App.api.update("customers",c.id,{name});return c.id}
    const d=await App.api.insert("customers",{name:name||"Без имени",phone:k.length===10?k:null,source:source||"Магазин"});
    App.ensureLocal("customers",M.customers(d));return d.id;
  },
  /* складской документ: создать (черновик) с позициями и при необходимости провести */
  doc:async(head,lines,post,id=null)=>{
    const refresh=["stock_docs","stock","stock_movements","products","audit_log","units","preorders","fin_ops","debts","fin_accounts","purchase_orders","repairs","tasks"];
    return App.api.rpc("save_stock_document",{p_id:id,p_head:head,p_lines:lines,p_post:post},refresh);
  }
};
App.mapRow = M;
})();
