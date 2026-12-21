/* iCase CRM · Генерация печатных PDF-документов из JSON-шаблонов (@pdfme/generator + @pdfme/schemas) */
"use strict";
(function(){
const g=typeof globalThis!=="undefined"?globalThis:window;

let cachedFonts=null;

function b64ToBytes(b64){
  if(typeof atob==="function"){
    const bin=atob(b64);
    const out=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
    return out;
  }
  if(typeof g.Buffer!=="undefined")return new Uint8Array(g.Buffer.from(b64,"base64"));
  throw new Error("Декодер Base64 недоступен");
}

async function loadFonts(){
  if(cachedFonts)return cachedFonts;
  const embedded=g.ICASE_PDF_FONTS_B64;
  if(embedded?.regular&&embedded?.bold){
    cachedFonts={
      SansRegular:{data:b64ToBytes(embedded.regular),fallback:true},
      SansBold:{data:b64ToBytes(embedded.bold)}
    };
    return cachedFonts;
  }
  if(typeof fetch==="function"){
    const [regRes,boldRes]=await Promise.all([
      fetch("./js/vendor/fonts/dejavu-sans-regular.ttf"),
      fetch("./js/vendor/fonts/dejavu-sans-bold.ttf")
    ]);
    if(!regRes.ok||!boldRes.ok)throw new Error("Не удалось загрузить кириллический шрифт для PDF");
    const [regBuf,boldBuf]=await Promise.all([regRes.arrayBuffer(),boldRes.arrayBuffer()]);
    cachedFonts={
      SansRegular:{data:new Uint8Array(regBuf),fallback:true},
      SansBold:{data:new Uint8Array(boldBuf)}
    };
    return cachedFonts;
  }
  throw new Error("Шрифты PDF не инициализированы");
}

function setFonts(regularBytes,boldBytes){
  cachedFonts={
    SansRegular:{data:regularBytes instanceof Uint8Array?regularBytes:new Uint8Array(regularBytes),fallback:true},
    SansBold:{data:boldBytes?boldBytes instanceof Uint8Array?boldBytes:new Uint8Array(boldBytes):regularBytes}
  };
}

function txt(name,x,y,width,height,opts={}){
  return {
    name,
    type:"text",
    position:{x,y},
    width,
    height,
    rotate:0,
    alignment:"left",
    verticalAlignment:"top",
    fontSize:9.5,
    lineHeight:1.3,
    characterSpacing:0,
    fontColor:"#0f172a",
    backgroundColor:"",
    opacity:1,
    fontName:"SansRegular",
    ...opts
  };
}

function hline(name,x,y,width,color="#cbd5e1",height=0.3){
  return {
    name,
    type:"line",
    position:{x,y},
    width,
    height,
    rotate:0,
    opacity:1,
    color
  };
}

function box(name,x,y,width,height,{borderColor="#cbd5e1",borderWidth=0.25,color="#f8fafc"}={}){
  return {
    name,
    type:"rectangle",
    position:{x,y},
    width,
    height,
    rotate:0,
    opacity:1,
    borderWidth,
    borderColor,
    color
  };
}

function tbl(name,x,y,width,height,head,headWidthPercentages){
  return {
    name,
    type:"table",
    position:{x,y},
    width,
    height,
    showHead:true,
    repeatHead:false,
    head,
    headWidthPercentages,
    tableStyles:{borderWidth:0.2,borderColor:"#cbd5e1"},
    headStyles:{
      fontName:"SansBold",
      fontSize:9,
      characterSpacing:0,
      alignment:"left",
      verticalAlignment:"middle",
      lineHeight:1.2,
      fontColor:"#0f172a",
      borderColor:"#cbd5e1",
      backgroundColor:"#f1f5f9",
      borderWidth:{top:0.2,right:0.2,bottom:0.2,left:0.2},
      padding:{top:2.2,right:2.5,bottom:2.2,left:2.5}
    },
    bodyStyles:{
      fontName:"SansRegular",
      fontSize:9,
      characterSpacing:0,
      alignment:"left",
      verticalAlignment:"middle",
      lineHeight:1.25,
      fontColor:"#0f172a",
      borderColor:"#cbd5e1",
      backgroundColor:"#ffffff",
      alternateBackgroundColor:"#f8fafc",
      borderWidth:{top:0.2,right:0.2,bottom:0.2,left:0.2},
      padding:{top:2.2,right:2.5,bottom:2.2,left:2.5}
    },
    columnStyles:{}
  };
}

/* ==================== JSON-ШАБЛОНЫ ДОКУМЕНТОВ (A4 210x297 мм) ==================== */
const TEMPLATES={
  warranty:{
    basePdf:{width:210,height:297,padding:[14,14,14,14]},
    schemas:[[
      txt("shopTitle",14,14,110,8,{fontSize:15,fontName:"SansBold"}),
      txt("docBadge",124,14,72,8,{fontSize:13,fontName:"SansBold",alignment:"right"}),
      txt("shopDetails",14,22.5,115,11,{fontSize:8.5,fontColor:"#475569"}),
      txt("docMeta",124,22.5,72,11,{fontSize:9.5,alignment:"right"}),
      hline("dividerTop",14,35,182,"#0f172a",0.5),
      box("buyerBox",14,38,182,16),
      txt("buyerInfo",17,40.5,176,11,{fontSize:9.5}),
      tbl("itemsTable",14,58,182,58,["Наименование / Модель","IMEI / Серийный номер","Кол-во","Цена","Гарантия"],[40,26,10,13,11]),
      txt("totalLine",14,122,182,8,{fontSize:11,fontName:"SansBold",alignment:"right"}),
      txt("termsTitle",14,134,182,6,{fontSize:10,fontName:"SansBold"}),
      txt("termsBody",14,141,182,54,{fontSize:8.5,lineHeight:1.35,fontColor:"#334155"}),
      hline("dividerSign",14,202,182,"#cbd5e1",0.3),
      txt("signSeller",14,208,86,22,{fontSize:9}),
      txt("signBuyer",110,208,86,22,{fontSize:9})
    ]]
  },

  repairAct:{
    basePdf:{width:210,height:297,padding:[14,14,14,14]},
    schemas:[[
      txt("shopTitle",14,14,105,8,{fontSize:15,fontName:"SansBold"}),
      txt("docBadge",119,14,77,8,{fontSize:12.5,fontName:"SansBold",alignment:"right"}),
      txt("shopDetails",14,22.5,110,11,{fontSize:8.5,fontColor:"#475569"}),
      txt("docMeta",119,22.5,77,11,{fontSize:9.5,alignment:"right"}),
      hline("dividerTop",14,35,182,"#0f172a",0.5),
      tbl("detailsTable",14,39,182,86,["Параметр заказа","Данные приёмки"],[34,66]),
      box("termsBox",14,132,182,52),
      txt("termsTitle",17,135,176,6,{fontSize:9.5,fontName:"SansBold"}),
      txt("termsBody",17,142,176,40,{fontSize:8.3,lineHeight:1.35,fontColor:"#334155"}),
      hline("dividerSign",14,192,182,"#cbd5e1",0.3),
      txt("signReceiver",14,198,86,24,{fontSize:9}),
      txt("signClient",110,198,86,24,{fontSize:9})
    ]]
  },

  buyout:{
    basePdf:{width:210,height:297,padding:[14,14,14,14]},
    schemas:[[
      txt("docTitle",14,14,182,8,{fontSize:13.5,fontName:"SansBold",alignment:"center"}),
      txt("docSub",14,22.5,182,6,{fontSize:9.5,alignment:"center",fontColor:"#334155"}),
      hline("dividerTop",14,30,182,"#0f172a",0.5),
      box("partiesBox",14,34,182,36),
      txt("sellerBlock",17,36.5,176,16,{fontSize:8.8,lineHeight:1.3}),
      txt("buyerBlock",17,53.5,176,14,{fontSize:8.8,lineHeight:1.3}),
      tbl("deviceTable",14,74,182,32,["Устройство (модель)","IMEI / Серийный номер","Состояние и комплект","Сумма выкупа"],[36,25,21,18]),
      txt("clausesBody",14,112,182,86,{fontSize:8.6,lineHeight:1.36,fontColor:"#1e293b"}),
      box("receiptBox",14,201,182,18),
      txt("receiptText",17,204,176,13,{fontSize:9,fontName:"SansBold"}),
      txt("signSeller",14,226,86,26,{fontSize:9}),
      txt("signBuyer",110,226,86,26,{fontSize:9})
    ]]
  }
};

function fmtMoney(v){
  const App=g.App;
  if(App?.money)return String(App.money(v)).replace(/[\u00a0\u202f]/g," ");
  const n=Number(v)||0;
  const fixed=Math.round(n*100)%100===0?String(Math.round(n)):n.toFixed(2).replace(".",",");
  const [intPart,decPart]=fixed.split(",");
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g," ")+(decPart?","+decPart:"")+" ₽";
}

function fmtDate(d){
  const App=g.App;
  if(!d)return new Date().toLocaleDateString("ru-RU");
  if(App?.dt&&/^\d{4}-\d{2}-\d{2}/.test(String(d)))return App.dt(d);
  return String(d);
}

function fmtPhoneClean(ph){
  const App=g.App;
  if(!ph)return "—";
  if(App?.fmtPhone)return App.fmtPhone(ph);
  const k=String(ph).replace(/\D/g,"").slice(-10);
  return k.length===10?`+7 (${k.slice(0,3)}) ${k.slice(3,6)}-${k.slice(6,8)}-${k.slice(8,10)}`:String(ph);
}

function shopContext(data={}){
  const App=g.App;
  const st=App?.settings?.()||{};
  const pt=(data.pointId&&App?.byId?.("points",data.pointId))||App?.point?.()||{};
  const shopName=data.shopName||st.shopName||"iCase";
  const legal=data.legalName||st.legalName||(st.shopName?"ИП "+st.shopName:"");
  const inn=data.inn||st.inn;
  const ogrn=data.ogrnip||st.ogrnip;
  const city=data.city||st.city||"";
  const address=data.address||pt.address||st.address||"";
  const phone=data.shopPhone||pt.phone||st.phone||"";
  const details=[
    [legal,inn?"ИНН "+inn:"",ogrn?"ОГРНИП "+ogrn:""].filter(Boolean).join(" · "),
    [city?"г. "+city:"",address,phone?fmtPhoneClean(phone):""].filter(Boolean).join(" · ")
  ].filter(Boolean).join("\n");
  return {shopName,legal,inn,ogrn,city,address,phone,details:details||shopName,st};
}

function warrantyLabel(months){
  const m=Number(months);
  const valid=Number.isFinite(m)&&m>0?m:12;
  if(valid===12)return "12 мес. (1 год)";
  if(valid===24)return "24 мес. (2 года)";
  return valid+" мес.";
}

function openPdfBytes(bytes,filename="document.pdf",{openWindow=true}={}){
  let blob=null,url="";
  if(typeof Blob!=="undefined"){
    blob=new Blob([bytes],{type:"application/pdf"});
    if(openWindow&&typeof URL!=="undefined"&&typeof URL.createObjectURL==="function"){
      url=URL.createObjectURL(blob);
      if(typeof window!=="undefined"&&typeof window.open==="function"){
        const win=window.open(url,"_blank","noopener");
        if(!win&&typeof document!=="undefined"){
          const a=document.createElement("a");
          a.href=url;
          a.target="_blank";
          a.download=filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
      }
      setTimeout(()=>{try{URL.revokeObjectURL(url)}catch{}},120000);
    }
  }
  return {bytes,blob,url,filename};
}

async function runPdfme(template,input,filename,options={}){
  const pdfme=g.Pdfme;
  if(!pdfme?.generate||!pdfme?.schemas)throw new Error("Библиотека @pdfme/generator ещё не загружена");
  const font=await loadFonts();
  const bytes=await pdfme.generate({
    template,
    inputs:[input],
    plugins:pdfme.schemas,
    options:{font}
  });
  return openPdfBytes(bytes,filename,{openWindow:options.openWindow!==false});
}

/* 1. Гарантийный талон */
async function generateWarrantyPdf(data={},options={}){
  const App=g.App;
  const sale=typeof data==="string"?App?.byId?.("sales",data):data;
  if(!sale)throw new Error("Чек продажи не найден");
  const ctx=shopContext(sale);
  const cust=(sale.customerId&&App?.cust?.(sale.customerId))||{};
  const buyerName=sale.customerName||cust.name||"Розничный покупатель";
  const buyerPhone=sale.customerPhone||cust.phone||"";
  const defMonths=Number(sale.warrantyMonths)||Number(ctx.st.deviceWarrantyMonths)||12;

  const rawItems=Array.isArray(sale.items)&&sale.items.length
    ?sale.items
    :[{
      name:sale.model||sale.device||"Устройство",
      serial:sale.imei||sale.serial||"—",
      qty:sale.qty||1,
      price:Number(sale.price??sale.total)||0,
      disc:0,
      warranty:defMonths
    }];

  const rows=rawItems.map(it=>{
    const qty=Math.max(1,Number(it.qty)||1);
    const lineNet=Math.max(0,(Number(it.price)||0)*qty-(Number(it.disc)||0));
    const code=it.serial||it.imei||"—";
    const wm=Number(it.warranty)>0?Number(it.warranty):defMonths;
    return [
      String(it.name||it.model||"Товар"),
      String(code),
      qty+" шт.",
      fmtMoney(lineNet),
      warrantyLabel(wm)
    ];
  });

  const totalSum=sale.total!==undefined
    ?Number(sale.total)||0
    :rawItems.reduce((acc,it)=>acc+Math.max(0,(Number(it.price)||0)*(Number(it.qty)||1)-(Number(it.disc)||0)),0);

  const sellerName=sale.sellerName||(sale.by&&App?.nameOf?.(sale.by))||App?.me?.name||"—";
  const docNum=String(sale.num||"Б/Н");
  const docDate=fmtDate(sale.date||sale.createdAt);

  const input={
    shopTitle:ctx.shopName,
    docBadge:"ГАРАНТИЙНЫЙ ТАЛОН",
    shopDetails:ctx.details,
    docMeta:`№ ${docNum}\nДата продажи: ${docDate}`,
    buyerInfo:`Покупатель: ${buyerName}${buyerPhone?"   ·   Тел.: "+fmtPhoneClean(buyerPhone):""}\nПродавец-консультант: ${sellerName}`,
    itemsTable:JSON.stringify(rows),
    totalLine:`Итого оплачено: ${fmtMoney(totalSum)}`,
    termsTitle:"Условия гарантийного обслуживания",
    termsBody:
      "1. Гарантийный срок исчисляется со дня передачи товара Покупателю и указан в таблице выше (по умолчанию 12 месяцев / 1 год, если для позиции не установлен иной срок).\n"+
      "2. Гарантия распространяется на производственные дефекты устройства при соблюдении правил эксплуатации.\n"+
      "3. Гарантия не распространяется на механические повреждения (сколы, трещины, вмятины), следы воздействия жидкости, несанкционированное вскрытие или ремонт третьими лицами, естественный износ АКБ и аксессуаров.\n"+
      "4. Товар осмотрен Покупателем при получении: внешний вид, комплектность, серийный номер / IMEI и работоспособность проверены, претензий не имеется.",
    signSeller:`Продавец (${ctx.shopName}):\n\n____________________ / ${sellerName} /\nМ.П.`,
    signBuyer:`Покупатель (с условиями согласен):\n\n____________________ / ${buyerName} /`
  };

  return runPdfme(TEMPLATES.warranty,input,`warranty-${docNum}.pdf`,options);
}

/* 2. Акт приёма в ремонт */
async function generateRepairActPdf(data={},options={}){
  const App=g.App;
  const rep=typeof data==="string"?App?.byId?.("repairs",data):data;
  if(!rep)throw new Error("Заказ на ремонт не найден");
  const ctx=shopContext(rep);
  const cust=(rep.customerId&&App?.cust?.(rep.customerId))||{};
  const clientName=rep.customerName||cust.name||"—";
  const clientPhone=rep.customerPhone||cust.phone||"";
  const docNum=String(rep.num||"Б/Н");
  const docDate=fmtDate(rep.date||rep.createdAt);
  const estimateVal=Number(rep.estimate??rep.estimatedPrice)||0;
  const prepaid=App?.repairPaid?Number(App.repairPaid(rep))||0:Number(rep.prepaid)||0;
  const receiverName=rep.receiverName||(rep.by&&App?.nameOf?.(rep.by))||App?.me?.name||"—";
  const storageDays=Number(ctx.st.storageDays??30)||30;
  const intakeSummary=rep.checklist?.intake&&App?.checkSummary?App.checkSummary(rep.checklist.intake):"";

  const rows=[
    ["Заказчик (клиент)",`${clientName}${clientPhone?" · "+fmtPhoneClean(clientPhone):""}`],
    ["Модель устройства",String(rep.device||rep.model||"—")],
    ["IMEI / Серийный номер",String(rep.imei||rep.serial||"Не указан")],
    ["Заявленная неисправность",String(rep.problem||"—")],
    ["Комплектация",String(rep.kit||"Только устройство (без аксессуаров и SIM)")],
    ["Внешний вид / осмотр",[rep.appearance||"Следы эксплуатации б/у",intakeSummary].filter(Boolean).join(" · ")],
    ["Ориентировочная стоимость",estimateVal>0?fmtMoney(estimateVal):"По результатам диагностики"],
    ["Предоплата / срок",[prepaid>0?"Внесено: "+fmtMoney(prepaid):"Без предоплаты",rep.dueDate?"Срок до "+fmtDate(rep.dueDate):""].filter(Boolean).join(" · ")]
  ];

  const input={
    shopTitle:ctx.shopName,
    docBadge:"АКТ ПРИЁМА В РЕМОНТ",
    shopDetails:ctx.details,
    docMeta:`Заказ № ${docNum}\nПринят: ${docDate}`,
    detailsTable:JSON.stringify(rows),
    termsTitle:"Условия приёма и диагностики устройства",
    termsBody:
      "1. Устройство принимается для диагностики и устранения заявленной неисправности. Скрытые дефекты, выявленные в ходе диагностики, и окончательная стоимость ремонта согласовываются с Заказчиком дополнительно.\n"+
      "2. Сервисный центр не несёт ответственности за возможную потерю пользовательских данных — рекомендуем создавать резервную копию до сдачи в ремонт, а также за неисправности, возникшие вследствие ранее попавшей влаги или ударов.\n"+
      `3. Срок бесплатного хранения готового устройства составляет ${storageDays} календарных дней с момента уведомления о готовности. Выдача производится по настоящему акту или документу, удостоверяющему личность.`,
    signReceiver:`Принял в ремонт:\n\n____________________ / ${receiverName} /`,
    signClient:`Сдал в ремонт (с условиями согласен):\n\n____________________ / ${clientName} /`
  };

  return runPdfme(TEMPLATES.repairAct,input,`repair-act-${docNum}.pdf`,options);
}

/* 3. Договор выкупа Б/У техники */
async function generateBuyoutPdf(data={},options={}){
  const App=g.App;
  const deal=typeof data==="string"?(App?.S?.deals||[]).find(x=>x.id===data):data;
  if(!deal)throw new Error("Сделка выкупа не найдена");
  const ctx=shopContext(deal);
  const cust=(deal.customerId&&App?.cust?.(deal.customerId))||{};
  const unit=(deal.unitId&&App?.byId?.("units",deal.unitId))||null;
  const person=deal.person||{};

  const sellerName=person.name||deal.sellerName||cust.name||"—";
  const sellerPhone=deal.sellerPhone||cust.phone||"";
  const passport=[
    person.doc||deal.passport||"серия ______ № ________",
    person.issued?"выдан "+person.issued:"",
    person.issued_date?fmtDate(person.issued_date):""
  ].filter(Boolean).join(", ");
  const birth=person.birth?`дата рожд. ${fmtDate(person.birth)}, `:"";
  const addr=person.address?`, адрес рег.: ${person.address}`:"";

  const docNum=String(deal.num||"Б/Н");
  const docDate=fmtDate(deal.date||deal.createdAt);
  const cityLine=ctx.city?`г. ${ctx.city}   ·   `:"";
  const modelName=String(deal.device||deal.model||"—");
  const imeiCode=String(deal.imei||unit?.imei||unit?.serialNo||"—");
  const condParts=[
    deal.condition||unit?.condition||"Б/у",
    (deal.batteryHealth||unit?.batteryHealth)?`АКБ ${deal.batteryHealth||unit?.batteryHealth}%`:"",
    deal.kit||unit?.kit||""
  ].filter(Boolean).join(", ");
  const amountVal=Number(deal.amount??deal.price)||0;
  const payWay=deal.payMethod==="transfer"?"безналичным переводом":"наличными денежными средствами";
  const staffName=deal.staffName||(deal.by&&App?.nameOf?.(deal.by))||App?.me?.name||"—";
  const words=App?.rubWords&&amountVal>0?` (${App.rubWords(amountVal)})`:"";

  const input={
    docTitle:`ДОГОВОР КУПЛИ-ПРОДАЖИ (ВЫКУПА) Б/У УСТРОЙСТВА № ${docNum}`,
    docSub:`${cityLine}Дата составления: ${docDate}`,
    sellerBlock:`ПРОДАВЕЦ: ${sellerName}, ${birth}паспорт: ${passport}${addr}${sellerPhone?", тел.: "+fmtPhoneClean(sellerPhone):""}.`,
    buyerBlock:`ПОКУПАТЕЛЬ: ${ctx.details.replace(/\n/g," · ")} (в лице представителя: ${staffName}).`,
    deviceTable:JSON.stringify([[modelName,imeiCode,condParts||"Б/у",fmtMoney(amountVal)]]),
    clausesBody:
      "1. Предмет договора: Продавец передаёт в собственность Покупателя, а Покупатель принимает и оплачивает бывшее в употреблении устройство, указанное в таблице выше.\n"+
      `2. Цена и порядок расчётов: Стоимость выкупа составляет ${fmtMoney(amountVal)}${words}. Расчёт производится ${payWay} в полном объёме при подписании настоящего договора.\n`+
      "3. Гарантии Продавца: Продавец подтверждает и гарантирует, что устройство принадлежит ему на праве собственности, не заложено, не находится под арестом или в розыске, не обременено правами третьих лиц и не добыто преступным путём; все личные учётные записи (Apple ID / iCloud / Google / Mi Account) полностью отвязаны.\n"+
      "4. Переход права собственности: Покупатель проверил внешний вид, IMEI/серийный номер и работоспособность устройства. Право собственности переходит к Покупателю с момента подписания настоящего договора, который одновременно является актом приёма-передачи.\n"+
      "5. Персональные данные: Продавец даёт согласие на обработку указанных в договоре персональных данных исключительно в целях исполнения настоящего договора и бухгалтерского учёта (ФЗ № 152-ФЗ).",
    receiptText:`РАСПИСКА: Я, ${sellerName}, денежные средства в сумме ${fmtMoney(amountVal)} получил(а) полностью, устройство передал(а), претензий не имею.`,
    signSeller:`Продавец:\n\n____________________ / ${sellerName} /`,
    signBuyer:`Покупатель (${ctx.shopName}):\n\n____________________ / ${staffName} /\nМ.П.`
  };

  return runPdfme(TEMPLATES.buyout,input,`buyout-${docNum}.pdf`,options);
}

const api={
  TEMPLATES,
  loadFonts,
  setFonts,
  generateWarrantyPdf,
  generateRepairActPdf,
  generateBuyoutPdf
};

g.PosPdfDocs=api;
if(g.App){
  g.App.pdfDocs=api;
  g.App.ACT.pdfWarranty=async(id,btn)=>{
    if(btn?.disabled)return;
    if(btn)btn.disabled=true;
    try{await generateWarrantyPdf(id)}catch(e){g.App.captureError?.(e,{flow:"pdf_warranty",saleId:id});g.App.toast?.(e.message||"Ошибка генерации PDF")}
    finally{if(btn)btn.disabled=false}
  };
  g.App.ACT.pdfRepairAct=async(id,btn)=>{
    if(btn?.disabled)return;
    if(btn)btn.disabled=true;
    try{await generateRepairActPdf(id)}catch(e){g.App.captureError?.(e,{flow:"pdf_repair_act",repairId:id});g.App.toast?.(e.message||"Ошибка генерации PDF")}
    finally{if(btn)btn.disabled=false}
  };
  g.App.ACT.pdfBuyout=async(id,btn)=>{
    if(btn?.disabled)return;
    if(btn)btn.disabled=true;
    try{await generateBuyoutPdf(id)}catch(e){g.App.captureError?.(e,{flow:"pdf_buyout",dealId:id});g.App.toast?.(e.message||"Ошибка генерации PDF")}
    finally{if(btn)btn.disabled=false}
  };
}
})();
