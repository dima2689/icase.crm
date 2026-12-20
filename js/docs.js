/* iCase CRM v3 · Печатные формы всех документов в 3 видах/вариантах (Фирменный · Классический · Минимал)
   и гибкая система шаблонов: Товарный чек · Гарантийный талон · Ремонт (договор-квитанция) · Акт приёма в ремонт ·
   Акт выполненных работ · Договор выкупа · Договор комиссии · Перемещение и складские накладные · Касса/Финансы/Отчёты */
"use strict";
(function(){
const {S,esc,num,ACT}=App;
const rub=v=>(Math.round(num(v)*100)/100).toLocaleString("ru-RU",{minimumFractionDigits:0,maximumFractionDigits:2})+" ₽";
const rub2=v=>(Math.round(num(v)*100)/100).toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2})+" ₽";
const qn=v=>num(v).toLocaleString("ru-RU");
const D=iso=>iso?App.dt(iso):"";
const who=id=>App.nameOf(id)||"";
const siteLabel=u=>String(u||"").replace(/^https?:\/\//,"").replace(/\/$/,"");

/* =========================================================================
   1. РЕЕСТР ШАБЛОНОВ ДОКУМЕНТОВ И ГИБКИЕ НАСТРОЙКИ ПО УМОЛЧАНИЮ
   ========================================================================= */
App.DOC_VARIANT_NAMES={
  brand:["Фирменный","Современный бланк с карточками, акцентами и плашками"],
  classic:["Классический","Строгая юридическая / бухгалтерская форма с рамками и М.П."],
  minimal:["Минимал","Лаконичный чистый бланк без лишних рамок"]
};

App.DOC_FORMS={
  receipt:{
    id:"receipt",
    group:"Касса и продажи",
    name:"Товарный чек",
    short:"Чек товарный",
    sectionHref:"#sales",
    allow80:true,
    defaults:()=>Object.assign({},App.DOC_DEFAULT,{
      ackText:App.DEFAULTS.receiptAck,
      thanks:App.DEFAULTS.receiptFooter
    }),
    fields:[
      ["title","Заголовок документа","text","Товарный чек"],
      ["ackText","Отметка и согласие покупателя","area",""],
      ["thanks","Благодарность / подпись внизу","text","Спасибо за покупку!"],
      ["legal1","Юридическая строка 1","text",""],
      ["legal2","Юридическая строка 2","text",""]
    ],
    toggles:[
      ["showPoint","Название торговой точки"],
      ["showStaff","Имя продавца"],
      ["chips","Плашки памяти, цвета и гарантии"],
      ["tradein","Блок зачёта Trade-in"],
      ["words","Сумма прописью"],
      ["ack","Блок отметки покупателя"],
      ["legal","Юридические примечания"],
      ["qrSite","QR-код сайта"],
      ["qrReview","QR-код для отзыва"]
    ]
  },
  warranty:{
    id:"warranty",
    group:"Касса и продажи",
    name:"Гарантийный талон",
    short:"Гарантия",
    sectionHref:"#sales",
    defaults:()=>({
      template:"brand",
      copies:1,
      scale:100,
      title:"Гарантийный талон",
      defaultMonths:12,
      termsTitle:"Условия гарантийного обслуживания",
      termsText:"Гарантия действует со дня продажи при предъявлении настоящего талона или чека. Бесплатное устранение заводских недостатков выполняется в сервисном центре {shop} в срок до 45 календарных дней.",
      exclusionsText:"Гарантия не распространяется на механические и термические повреждения, следы попадания жидкости и коррозии, повреждения от нестандартных зарядных устройств, вскрытие или ремонт третьими лицами, естественный износ аккумулятора, защитных стёкол, чехлов, кабелей и расходных материалов.",
      ackText:"Изделие осмотрено и проверено в моём присутствии, внешних повреждений не имеет, комплектно и исправно. С условиями гарантии ознакомлен(а) и согласен(на).",
      signLeft:"Покупатель (подпись, расшифровка)",
      signRight:"Продавец (подпись, М.П.)",
      showReq:true,
      showPoint:true,
      showStaff:true,
      showPrice:false,
      showServiceTable:true,
      qrSite:true,
      qrReview:true
    }),
    fields:[
      ["title","Заголовок документа","text","Гарантийный талон"],
      ["defaultMonths","Срок гарантии по умолчанию (если не задан в чеке), мес.","number","12"],
      ["termsTitle","Заголовок блока условий","text","Условия гарантийного обслуживания"],
      ["termsText","Основные условия гарантии","area",""],
      ["exclusionsText","Негарантийные случаи и ограничения","area",""],
      ["ackText","Подтверждение покупателя перед подписью","area",""],
      ["signLeft","Подпись слева","text","Покупатель"],
      ["signRight","Подпись справа","text","Продавец · М.П."]
    ],
    toggles:[
      ["showReq","Реквизиты ИП / ИНН / ОГРНИП"],
      ["showPoint","Адрес и телефон магазина"],
      ["showStaff","Имя продавца"],
      ["showPrice","Показывать стоимость товара в талоне"],
      ["showServiceTable","Таблица отметок о гарантийных ремонтах"],
      ["qrSite","QR-код сайта"],
      ["qrReview","QR-код для отзыва"]
    ]
  },
  repair_order:{
    id:"repair_order",
    group:"Ремонт и сервис",
    name:"Договор-квитанция на ремонт",
    short:"Ремонт (договор)",
    sectionHref:"#repairs",
    defaults:()=>({
      template:"brand",
      copies:2,
      scale:100,
      title:"Квитанция-договор на ремонт",
      termsText:"Окончательная стоимость и срок ремонта определяются после внутренней диагностики и согласовываются с Заказчиком по телефону или в мессенджере. При отказе от ремонта после диагностики оплачивается стоимость диагностики по прайсу сервиса.",
      storageText:"Бесплатное хранение готового устройства — {storage_days} дней с момента оповещения Заказчика о готовности. Выдача устройства производится по настоящей квитанции либо по паспорту Заказчика.",
      dataRiskText:"Исполнитель принимает меры для сохранения данных, но не несёт ответственности за возможную потерю информации в ходе ремонта или диагностики, а также за скрытые дефекты устройств после ударов и попадания влаги.",
      ackText:"С условиями диагностики, ремонта и хранения ознакомлен(а) и согласен(на). Комплектация, описание неисправности и внешнего вида с моих слов записаны верно.",
      signLeft:"Заказчик (подпись, ФИО)",
      signRight:"Принял (подпись сотрудника)",
      showReq:true,
      showMaster:true,
      showAppearance:true,
      showChecklist:true,
      showEstimate:true,
      qrStatus:true,
      qrSite:false
    }),
    fields:[
      ["title","Заголовок бланка","text","Квитанция-договор на ремонт"],
      ["termsText","Условия диагностики и согласования","area",""],
      ["storageText","Условия хранения и выдачи ({storage_days})","area",""],
      ["dataRiskText","Условия о данных и скрытых дефектах","area",""],
      ["ackText","Подтверждение клиента","area",""],
      ["signLeft","Подпись слева","text","Заказчик"],
      ["signRight","Подпись справа","text","Исполнитель"]
    ],
    toggles:[
      ["showReq","Реквизиты и контакты сервиса"],
      ["showMaster","Имя приёмщика / мастера"],
      ["showAppearance","Комплектация и внешний вид"],
      ["showChecklist","Сводка чек-листа осмотра"],
      ["showEstimate","Ориентировочная цена, срок и предоплата"],
      ["qrStatus","QR-код проверки статуса ремонта"],
      ["qrSite","QR-код сайта"]
    ]
  },
  repair_intake:{
    id:"repair_intake",
    group:"Ремонт и сервис",
    name:"Акт приёма устройства в ремонт",
    short:"Акт приёма в ремонт",
    sectionHref:"#repairs",
    defaults:()=>({
      template:"brand",
      copies:2,
      scale:100,
      title:"Акт приёма устройства в ремонт",
      introText:"Настоящий акт составлен о том, что Заказчик передал, а Сервисный центр {shop} принял на первичную диагностику и сервисное обслуживание указанное ниже оборудование:",
      defectsNote:"При приёме проведён только наружный осмотр без вскрытия устройства. Скрытые внутренние повреждения (микротрещины платы, следы окисления, последствия предыдущих ремонтов) выявляются в ходе аппаратной диагностики. Заказчик подтверждает зафиксированное внешнее состояние и отсутствие претензий к указанным следам эксплуатации.",
      ackText:"Устройство в указанном состоянии и комплектации сдал, экземпляр акта получил:",
      signLeft:"Сдал (Заказчик)",
      signRight:"Принял (представитель сервиса)",
      showReq:true,
      showMaster:true,
      showChecklistGrid:true,
      showPhotosCount:true,
      showEstimate:true,
      showPassBox:true,
      qrStatus:true
    }),
    fields:[
      ["title","Заголовок акта","text","Акт приёма устройства в ремонт"],
      ["introText","Вводная формулировка акта","area",""],
      ["defectsNote","Оговорка о внешнем осмотре и скрытых дефектах","area",""],
      ["ackText","Строка перед подписями","text",""],
      ["signLeft","Подпись сдающей стороны","text","Сдал (Заказчик)"],
      ["signRight","Подпись принимающей стороны","text","Принял (Сервис)"]
    ],
    toggles:[
      ["showReq","Реквизиты сервисного центра"],
      ["showMaster","Имя принявшего сотрудника"],
      ["showChecklistGrid","Развёрнутая таблица чек-листа приёмки"],
      ["showPhotosCount","Отметка о фотофиксации при приёме"],
      ["showEstimate","Предварительная стоимость и аванс"],
      ["showPassBox","Графа «Код-пароль для проверки»"],
      ["qrStatus","QR-код статуса ремонта"]
    ]
  },
  repair_works:{
    id:"repair_works",
    group:"Ремонт и сервис",
    name:"Акт выполненных работ",
    short:"Акт работ",
    sectionHref:"#repairs",
    defaults:()=>({
      template:"brand",
      copies:1,
      scale:100,
      title:"Акт выполненных работ",
      warrantyText:"Гарантия на выполненные работы и установленные комплектующие составляет {warranty_days} календарных дней (действует до {warranty_end}). Гарантия не распространяется на механические повреждения, попадание влаги и вскрытие устройства после выдачи.",
      ackText:"Вышеперечисленные работы выполнены полностью и в срок. Устройство получил(а), основные функции проверены в моём присутствии, претензий по объёму, качеству работ, комплектации и внешнему виду не имею.",
      signLeft:"Заказчик (работы принял, устройство получил)",
      signRight:"Исполнитель (работы сдал, М.П.)",
      showReq:true,
      showMaster:true,
      splitParts:true,
      showIssueCheck:true,
      showPrepay:true,
      words:true,
      qrReview:true
    }),
    fields:[
      ["title","Заголовок акта","text","Акт выполненных работ"],
      ["warrantyText","Условия гарантии на выполненный ремонт","area",""],
      ["ackText","Подтверждение приёмки работ клиентом","area",""],
      ["signLeft","Подпись заказчика","text","Заказчик"],
      ["signRight","Подпись исполнителя","text","Исполнитель · М.П."]
    ],
    toggles:[
      ["showReq","Реквизиты сервисного центра"],
      ["showMaster","Имя мастера / выдавшего сотрудника"],
      ["splitParts","Помечать тип строки (Работа / Запчасть)"],
      ["showIssueCheck","Результаты контрольной проверки при выдаче"],
      ["showPrepay","Показывать зачтённую предоплату и остаток"],
      ["words","Итоговая сумма прописью"],
      ["qrReview","QR-код для отзыва о сервисе"]
    ]
  },
  buyout:{
    id:"buyout",
    group:"Выкуп и комиссия",
    name:"Договор выкупа устройства",
    short:"Выкуп (договор)",
    sectionHref:"#receive",
    defaults:()=>({
      template:"classic",
      copies:1,
      scale:100,
      title:"Договор купли-продажи бывшего в употреблении товара",
      clauseOwnership:"Продавец гарантирует, что передаваемое устройство принадлежит ему на праве личной собственности, полностью оплачено, не заложено, не состоит под арестом, не числится в розыске или утере и не получено преступным путём; все личные учётные записи (Apple ID / iCloud / Google) отвязаны.",
      clauseInspect:"Покупатель провёл внешний осмотр и первичную проверку устройства. Право собственности на товар переходит от Продавца к Покупателю с момента подписания настоящего договора и передачи товара. Настоящий договор одновременно имеет силу акта приёма-передачи.",
      clausePd:"Продавец подтверждает достоверность указанных паспортных данных и даёт согласие Покупателю на их обработку и хранение в целях исполнения настоящего договора и бухгалтерского учёта в соответствии с ФЗ № 152-ФЗ «О персональных данных».",
      receiptText:"Денежные средства за товар в сумме {amount} получил(а) в полном объёме, устройство передал(а), финансовых и иных претензий к Покупателю не имею.",
      signLeft:"Продавец (подпись, ФИО собственноручно)",
      signRight:"Покупатель ({shop}, подпись, М.П.)",
      showReq:true,
      showPassport:true,
      showDeviceSpecs:true,
      showActBlock:true,
      words:true
    }),
    fields:[
      ["title","Заголовок договора","text","Договор купли-продажи б/у товара"],
      ["clauseOwnership","Пункт о гарантии собственности и отсутствии блокировок","area",""],
      ["clauseInspect","Пункт об осмотре и переходе права собственности","area",""],
      ["clausePd","Пункт о персональных данных (152-ФЗ)","area",""],
      ["receiptText","Текст расписки продавца в получении денег ({amount})","area",""],
      ["signLeft","Подпись продавца","text","Продавец"],
      ["signRight","Подпись покупателя","text","Покупатель · М.П."]
    ],
    toggles:[
      ["showReq","Реквизиты магазина (Покупателя)"],
      ["showPassport","Паспортные данные и регистрация продавца"],
      ["showDeviceSpecs","Подробные характеристики (IMEI, состояние, АКБ, комплект)"],
      ["showActBlock","Выделенный блок «Акт приёма-передачи и расписка»"],
      ["words","Сумма выкупа прописью"]
    ]
  },
  commission:{
    id:"commission",
    group:"Выкуп и комиссия",
    name:"Договор комиссии",
    short:"Комиссия (договор)",
    sectionHref:"#receive",
    defaults:()=>({
      template:"classic",
      copies:1,
      scale:100,
      title:"Договор комиссии на реализацию товара",
      payoutDays:3,
      clauseFee:"Комиссионер обязуется от своего имени, но за счёт Комитента реализовать переданное устройство. Комиссионное вознаграждение Комиссионера составляет разницу между фактической ценой реализации и суммой, подлежащей выплате Комитенту, и удерживается Комиссионером при расчёте.",
      clauseTerm:"Срок реализации товара составляет {term_days} календарных дней. Выплата денежных средств Комитенту производится в течение {payout_days} рабочих дней после продажи товара. По истечении срока Комитент вправе забрать нереализованный товар либо согласовать новую цену.",
      clauseGuarantee:"Товар до момента его продажи третьему лицу остаётся собственностью Комитента. Комитент гарантирует, что товар не заложен, не находится в розыске, свободен от паролей и учётных записей (iCloud / Google), а также даёт согласие на обработку персональных данных (152-ФЗ).",
      actText:"Комитент сдал, а Комиссионер принял на комиссионную реализацию указанное устройство. Внешний вид, серийный номер (IMEI) и комплектность проверены в присутствии обеих сторон.",
      signLeft:"Комитент (подпись, ФИО)",
      signRight:"Комиссионер ({shop}, подпись, М.П.)",
      showReq:true,
      showPassport:true,
      showRetailPrice:true,
      showDeviceSpecs:true,
      showActBlock:true,
      words:true
    }),
    fields:[
      ["title","Заголовок договора","text","Договор комиссии"],
      ["payoutDays","Срок выплаты комитенту после продажи, раб. дней","number","3"],
      ["clauseFee","Условия о вознаграждении комиссионера","area",""],
      ["clauseTerm","Срок реализации ({term_days}) и выплаты ({payout_days})","area",""],
      ["clauseGuarantee","Гарантии комитента и 152-ФЗ","area",""],
      ["actText","Текст акта приёма-передачи на комиссию","area",""],
      ["signLeft","Подпись комитента","text","Комитент"],
      ["signRight","Подпись комиссионера","text","Комиссионер · М.П."]
    ],
    toggles:[
      ["showReq","Реквизиты магазина (Комиссионера)"],
      ["showPassport","Паспортные данные и адрес комитента"],
      ["showRetailPrice","Показывать стартовую цену продажи на витрине"],
      ["showDeviceSpecs","Подробные параметры (IMEI, состояние, АКБ, комплект)"],
      ["showActBlock","Встроенный блок «Акт приёма-передачи»"],
      ["words","Сумма к выплате прописью"]
    ]
  },
  transfer:{
    id:"transfer",
    group:"Склад и товары",
    name:"Накладная на перемещение и склад",
    short:"Перемещение",
    sectionHref:"#docs",
    defaults:()=>({
      template:"brand",
      copies:1,
      scale:100,
      title:"Накладная на внутреннее перемещение",
      noteText:"Передаваемые товарно-материальные ценности проверены по количеству, внешнему виду и серийным номерам (IMEI / S/N) в момент отгрузки и приёмки.",
      signLeft:"Отпустил (сдал со склада)",
      signRight:"Получил (принял на склад)",
      signExtra:"Разрешил (руководитель)",
      showReq:true,
      showSerials:true,
      showCost:true,
      showRetail:false,
      showCheckCol:true,
      showThirdSign:false,
      words:true
    }),
    fields:[
      ["title","Заголовок накладной перемещения","text","Накладная на внутреннее перемещение"],
      ["noteText","Примечание перед подписями","area",""],
      ["signLeft","Подпись отпускающей стороны","text","Отпустил (сдал)"],
      ["signRight","Подпись принимающей стороны","text","Получил (принял)"],
      ["signExtra","Третья подпись (если включена)","text","Разрешил"]
    ],
    toggles:[
      ["showReq","Реквизиты компании в шапке"],
      ["showSerials","Печатать все IMEI / серийные номера под товаром"],
      ["showCost","Колонка себестоимости и суммы (для ролей с правом закупки)"],
      ["showRetail","Колонка розничной цены продажи"],
      ["showCheckCol","Пустая колонка «Факт / ✓» для ручной сверки"],
      ["showThirdSign","Третья строка подписи («Разрешил»)"],
      ["words","Итоговая сумма прописью"]
    ]
  }
};

/* Получить актуальные настройки конкретного типа документа с учётом сохранённых правок и временного override */
App.formCfg=function(type,over){
  if(type==="receipt")return App.docCfg(over);
  const meta=App.DOC_FORMS[type];
  const base=meta?meta.defaults():{template:"brand",copies:1,scale:100};
  const saved=((App.settings().docConfig||{}).forms||{})[type]||{};
  return Object.assign({},base,saved,over||{});
};

/* Подстановка макросов {shop}, {legal}, {city}, {address}, {phone}, {num}, {date}, ... */
function fillVars(tpl,vars){
  if(!tpl)return "";
  return String(tpl).replace(/\{([a-z_]+)\}/gi,(m,k)=>vars[k]!==undefined&&vars[k]!==null?String(vars[k]):m);
}

function shopContext(pointId){
  const st=App.settings(),pt=pointId?App.byId("points",pointId):App.point();
  const shop=st.shopName||"iCase";
  const legal=st.legalName||("ИП "+shop);
  const reqParts=[st.legalName||shop,st.inn?"ИНН "+st.inn:"",st.ogrnip?"ОГРНИП "+st.ogrnip:""].filter(Boolean);
  const city=st.city||"";
  const address=[city,(pt&&pt.address)||st.address].filter(Boolean).join(", ");
  const phone=(pt&&pt.phone)||st.phone||"";
  const site=String(st.siteUrl||"").replace(/\/+$/,"");
  const review=String(st.reviewUrl||"").trim();
  return {
    st,pt,shop,legal,city,address,phone,site,review,
    pointName:pt?pt.name:"",
    reqLine:reqParts.join(" · "),
    fullLine:[...reqParts,address,phone?("тел. "+phone):""].filter(Boolean).join(" · "),
    logo:App.logo?App.logo("",esc(shop)):esc(shop)
  };
}

/* =========================================================================
   2. ЕДИНЫЙ ДВИЖОК РЕНДЕРИНГА ДОКУМЕНТА В 3 ВИДАХ (BRAND / CLASSIC / MINIMAL)
   ========================================================================= */
const LOGO_CSS=".logo-svg{display:inline-block;height:.92em;width:auto;vertical-align:middle;fill:currentColor}";

const STYLE_BRAND=`@page{size:A4;margin:11mm 13mm}*{box-sizing:border-box}html,body{margin:0}
body{font:.62rem/1.45 "Helvetica Neue",Helvetica,Arial,sans-serif;color:#0f172a;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:100%;max-width:210mm;background:#fff;display:flex;flex-direction:column;gap:4.5mm}
.b-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding-bottom:3.5mm;border-bottom:2px solid #0f172a}
.b-logo{font:800 1.48rem/1 "Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:-.6px;color:#0f172a}
.b-pt{display:inline-block;vertical-align:middle;margin-left:8px;font:700 .46rem/1 Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;background:#0f172a;color:#fff;border-radius:99px;padding:4px 9px}
.b-req{margin-top:4px;font-size:.51rem;color:#475569;max-width:115mm;line-height:1.35}
.b-doc{text-align:right}
.b-doc h1{margin:0;font:800 1.08rem/1.15 "Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:-.3px;color:#0f172a}
.b-num{display:inline-block;margin-top:5px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:99px;padding:3px 10px;font-weight:700;font-size:.53rem;color:#0f172a}
.b-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(48mm,1fr));gap:7px}
.b-card{border:1px solid #cbd5e1;border-radius:10px;padding:8px 10px;background:#fff}
.b-card .lbl{font:700 .42rem/1.2 Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin-bottom:3px}
.b-card b{display:block;font-size:.6rem;color:#0f172a;line-height:1.3}
.b-card small{display:block;margin-top:2px;font-size:.51rem;color:#475569;line-height:1.3}
.b-kv{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 16px;border:1px solid #cbd5e1;border-radius:10px;padding:8px 11px;background:#f8fafc}
.b-kv div{display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px dashed #e2e8f0;font-size:.55rem}
.b-kv div.full{grid-column:1/-1}
.b-kv span{color:#64748b;flex:0 0 auto}.b-kv b{font-weight:600;text-align:right;color:#0f172a}
.b-kv div.full b{text-align:left}
.b-sec-h{margin:2mm 0 1mm;font:700 .52rem/1.2 Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#475569}
.b-tbl-wrap{border:1px solid #cbd5e1;border-radius:10px;overflow:hidden}
table.dtbl{width:100%;border-collapse:collapse;font-size:.56rem}
table.dtbl th{background:#0f172a;color:#fff;font:700 .44rem/1.2 Arial,sans-serif;letter-spacing:.07em;text-transform:uppercase;padding:6px 8px;text-align:left}
table.dtbl td{padding:6px 8px;border-top:1px solid #e2e8f0;vertical-align:top}
table.dtbl .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
table.dtbl .c{text-align:center}
table.dtbl tr.f td{background:#f1f5f9;font-weight:700;border-top:1.5px solid #0f172a}
table.dtbl small{display:block;color:#475569;font-size:.49rem;margin-top:2px;font-family:"SF Mono",Menlo,Consolas,monospace}
.chk-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
.chk-item{border:1px solid #cbd5e1;border-radius:7px;padding:4px 7px;display:flex;justify-content:space-between;gap:6px;font-size:.51rem;background:#fff}
.chk-item b.ok{color:#047857}.chk-item b.bad{color:#b91c1c}.chk-item b.muted{color:#64748b}
.b-totbox{margin-left:auto;min-width:72mm;max-width:95mm;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:10px;padding:8px 11px}
.b-tl{display:flex;justify-content:space-between;gap:12px;padding:2px 0;font-size:.56rem;font-variant-numeric:tabular-nums}
.b-tbig{display:flex;justify-content:space-between;align-items:baseline;gap:12px;border-top:1.5px solid #0f172a;margin-top:4px;padding-top:5px}
.b-tbig span{font-weight:700;font-size:.6rem}.b-tbig b{font:800 1.05rem/1 "Helvetica Neue",Arial,sans-serif;font-variant-numeric:tabular-nums}
.b-words{margin-top:4px;font-size:.49rem;color:#334155}
.clauses{display:grid;gap:4px;font-size:.53rem;color:#1e293b;line-height:1.42}
.clauses p{margin:0;text-align:justify}
.act-box{border:1.5px solid #0f172a;border-radius:10px;padding:8px 11px;background:#f8fafc;font-size:.54rem}
.act-box h4{margin:0 0 4px;font-size:.58rem;text-transform:uppercase;letter-spacing:.05em}
.ack-box{border:1.5px dashed #94a3b8;border-radius:10px;padding:9px 11px;background:#fff}
.ack-box p{margin:0 0 10px;font-size:.54rem;font-weight:600;line-height:1.38}
.sigs{display:grid;grid-template-columns:repeat(auto-fit,minmax(55mm,1fr));gap:16px}
.sg{font-size:.5rem;color:#475569}
.sg .ln{border-bottom:1px solid #0f172a;height:18px;margin-bottom:3px;display:flex;align-items:flex-end;justify-content:flex-end;font-size:.52rem;color:#0f172a;padding-bottom:1px}
.b-foot{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;padding-top:3mm;border-top:1px solid #e2e8f0}
.b-foot-note{font-size:.48rem;color:#64748b;line-height:1.35}
.qrs{display:flex;gap:8px}.qr{border:1px solid #cbd5e1;border-radius:8px;padding:5px;text-align:center;font-size:.42rem;font-weight:700;width:24mm}
.qr svg{width:18mm;height:18mm;display:block;margin:0 auto 3px}
@media screen{body{background:#cbd5e1;padding:8mm 0}.page{margin:0 auto;padding:11mm 13mm;box-shadow:0 4px 20px rgba(15,23,42,.15)}}`;

const STYLE_CLASSIC=`@page{size:A4;margin:12mm 13mm 12mm 16mm}*{box-sizing:border-box}html,body{margin:0}
body{font:.61rem/1.42 Georgia,"Times New Roman",serif;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:100%;max-width:210mm;background:#fff;display:flex;flex-direction:column;gap:3.5mm}
.c-head{display:grid;grid-template-columns:1fr auto;gap:12px;border-bottom:3px double #000;padding-bottom:6px}
.c-logo{font:700 1.32rem/1 Georgia,serif}.c-logo small{display:block;font:italic .53rem/1.35 Georgia,serif;margin-top:3px}
.c-req{font:.51rem/1.42 Arial,sans-serif;text-align:right;max-width:110mm}
.c-title{text-align:center;margin:4px 0 2px}
.c-title h1{margin:0;font:700 .9rem/1.25 Georgia,serif;letter-spacing:.09em;text-transform:uppercase}
.c-title .c-sub{font-size:.58rem;margin-top:2px}
.c-meta{width:100%;border-collapse:collapse;font:.56rem/1.35 Arial,sans-serif}
.c-meta td{padding:2.5px 4px;border-bottom:1px dotted #666;vertical-align:bottom}
.c-meta td.k{width:30%;font-style:italic;color:#222;font-family:Georgia,serif}
.c-meta td.v{font-weight:600}
.b-sec-h{margin:3px 0 1px;font:700 .58rem/1.2 Georgia,serif;text-transform:uppercase;letter-spacing:.05em}
table.dtbl{width:100%;border-collapse:collapse;font:.54rem/1.35 Arial,sans-serif}
table.dtbl th,table.dtbl td{border:1px solid #000;padding:4px 6px;vertical-align:top;text-align:left}
table.dtbl th{background:#efefef;font-weight:700;text-align:center}
table.dtbl .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
table.dtbl .c{text-align:center}
table.dtbl tr.f td{font-weight:700;background:#f7f7f7}
table.dtbl small{display:block;font-size:.47rem;color:#222;margin-top:1px}
.chk-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid #000;border-left:1px solid #000;font:.5rem/1.3 Arial,sans-serif}
.chk-item{border-right:1px solid #000;border-bottom:1px solid #000;padding:3px 5px;display:flex;justify-content:space-between;gap:4px}
.b-totbox{margin-left:auto;min-width:72mm;font:.57rem/1.4 Arial,sans-serif}
.b-tl{display:flex;justify-content:space-between;gap:12px;padding:1.5px 0}
.b-tbig{display:flex;justify-content:space-between;border-top:1.5px solid #000;margin-top:3px;padding-top:3px;font-weight:700;font-size:.68rem}
.b-words{margin-top:3px;font:italic .54rem/1.35 Georgia,serif;border-bottom:1px solid #000;padding-bottom:2px}
.clauses{display:grid;gap:3.5px;font-size:.56rem;line-height:1.4}
.clauses p{margin:0;text-align:justify;text-indent:5mm}
.act-box{border:1px solid #000;padding:6px 9px;font-size:.55rem}
.act-box h4{margin:0 0 3px;text-align:center;font-size:.6rem;text-transform:uppercase;letter-spacing:.06em}
.ack-box{margin-top:2px;font-size:.56rem}
.ack-box p{margin:0 0 10px}
.sigs{display:grid;grid-template-columns:repeat(auto-fit,minmax(55mm,1fr));gap:24px;margin-top:6px;font:.54rem Arial,sans-serif}
.sg .ln{border-bottom:1px solid #000;height:17px;text-align:right;font-style:italic;padding-bottom:1px}
.sg small{display:block;text-align:center;font-size:.45rem;margin-top:2px}
.b-foot{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;border-top:1px solid #000;padding-top:5px;margin-top:4px;font:.46rem Arial,sans-serif}
.qrs{display:flex;gap:8px}.qr{text-align:center;font:.42rem Arial,sans-serif;width:21mm}.qr svg{width:18mm;height:18mm;display:block;margin:0 auto 2px}
@media screen{body{background:#d4d4d8;padding:8mm 0}.page{margin:0 auto;padding:12mm 14mm;box-shadow:0 2px 14px rgba(0,0,0,.18)}}`;

const STYLE_MINIMAL=`@page{size:A4;margin:14mm 16mm}*{box-sizing:border-box}html,body{margin:0}
body{font:400 .59rem/1.48 "Helvetica Neue",Helvetica,Arial,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:100%;max-width:210mm;background:#fff;display:flex;flex-direction:column;gap:4mm}
.m-top{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #111;padding-bottom:7px}
.m-logo{font:800 1.12rem/1 "Helvetica Neue",Arial,sans-serif;letter-spacing:-.4px}
.m-pt{margin-left:8px;color:#666;font-size:.52rem;font-weight:400}
.m-num{text-align:right;font-size:.53rem;color:#333}
.m-h1{margin:2mm 0 0;font:300 1.48rem/1.1 "Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:-.7px;color:#000}
.m-req{font-size:.49rem;color:#666}
.m-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(46mm,1fr));gap:10px;padding:3mm 0;border-bottom:1px solid #e5e5e5;font-size:.54rem}
.m-cols .lbl{font-size:.43rem;letter-spacing:.12em;text-transform:uppercase;color:#777;margin-bottom:2px}
.m-cols b{font-weight:600;color:#000}
.b-sec-h{margin:2mm 0 0;font-size:.45rem;letter-spacing:.12em;text-transform:uppercase;color:#777;font-weight:600}
table.dtbl{width:100%;border-collapse:collapse;font-size:.55rem}
table.dtbl th{border-bottom:1px solid #111;padding:5px 4px;text-align:left;font-size:.44rem;letter-spacing:.1em;text-transform:uppercase;color:#666;font-weight:600}
table.dtbl td{padding:6px 4px;border-bottom:1px solid #e5e5e5;vertical-align:top}
table.dtbl .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
table.dtbl .c{text-align:center}
table.dtbl tr.f td{border-top:1px solid #111;border-bottom:1px solid #111;font-weight:600}
table.dtbl small{display:block;color:#666;font-size:.48rem;margin-top:1px}
.chk-grid{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:.51rem;padding:2mm 0;border-bottom:1px solid #e5e5e5}
.chk-item b{font-weight:600}
.b-totbox{margin-left:auto;min-width:68mm}
.b-tl{display:flex;justify-content:space-between;padding:2px 0;font-size:.55rem;color:#444}
.b-tbig{display:flex;justify-content:space-between;align-items:baseline;border-top:1px solid #111;margin-top:4px;padding-top:5px}
.b-tbig span{font-size:.5rem;letter-spacing:.12em;text-transform:uppercase}
.b-tbig b{font:300 1.28rem/1 "Helvetica Neue",Arial,sans-serif;font-variant-numeric:tabular-nums}
.b-words{margin-top:3px;text-align:right;font-size:.48rem;color:#666}
.clauses{display:grid;gap:3.5px;font-size:.52rem;color:#222;line-height:1.42}
.clauses p{margin:0}
.act-box{border-top:1px solid #111;border-bottom:1px solid #111;padding:6px 0;font-size:.53rem}
.act-box h4{margin:0 0 3px;font-size:.48rem;letter-spacing:.1em;text-transform:uppercase;color:#555}
.ack-box p{margin:0 0 8px;font-size:.53rem;color:#111}
.sigs{display:grid;grid-template-columns:repeat(auto-fit,minmax(52mm,1fr));gap:22px;margin-top:6mm;font-size:.49rem;color:#555}
.sg .ln{border-bottom:1px solid #111;height:15px;margin-bottom:3px;text-align:right;color:#000}
.b-foot{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;padding-top:3mm;font-size:.46rem;color:#777}
.qrs{display:flex;gap:10px}.qr{text-align:center;font-size:.42rem;width:19mm}.qr svg{width:17mm;height:17mm;display:block;margin:0 auto 2px}
@media screen{body{background:#e5e7eb;padding:8mm 0}.page{margin:0 auto;padding:13mm 15mm;box-shadow:0 2px 12px rgba(0,0,0,.1)}}`;

function renderStructuredDoc(spec,cfg){
  const variant=["brand","classic","minimal"].includes(cfg.template)?cfg.template:"brand";
  const scale=`html{font-size:${Math.max(80,Math.min(125,num(cfg.scale)||100))}%}`;
  const css=scale+(variant==="classic"?STYLE_CLASSIC:variant==="minimal"?STYLE_MINIMAL:STYLE_BRAND)+LOGO_CSS;
  const {ctx,title,docNum,docDate,cards=[],kvRows=[],sections=[],totals=null,wordsSum=null,clauses=[],actBlock=null,ackText="",signatures=[],qrs=[],footerNote=""}=spec;

  // Заголовок страницы по выбранному стилю
  let headerHtml="";
  if(variant==="brand"){
    headerHtml=`<div class="b-top">
      <div>
        <div class="b-logo">${ctx.logo}${cfg.showPoint!==false&&ctx.pointName?`<span class="b-pt">${esc(ctx.pointName)}</span>`:""}</div>
        ${cfg.showReq!==false&&ctx.fullLine?`<div class="b-req">${esc(ctx.fullLine)}</div>`:""}
      </div>
      <div class="b-doc"><h1>${esc(title)}</h1>${docNum||docDate?`<div class="b-num">${docNum?"№ "+esc(docNum):""}${docNum&&docDate?" · ":""}${docDate?esc(docDate):""}</div>`:""}</div>
    </div>`;
  }else if(variant==="classic"){
    headerHtml=`<div class="c-head">
      <div class="c-logo">${ctx.logo}${cfg.showPoint!==false&&ctx.pointName?`<small>${esc(ctx.pointName)}</small>`:""}</div>
      ${cfg.showReq!==false?`<div class="c-req"><b>${esc(ctx.legal)}</b>${ctx.reqLine?"<br>"+esc(ctx.reqLine):""}${ctx.address?"<br>"+esc(ctx.address):""}${ctx.phone?"<br>Тел.: "+esc(ctx.phone):""}</div>`:""}
    </div>
    <div class="c-title"><h1>${esc(title)}</h1>${docNum||docDate?`<div class="c-sub">${docNum?"№ "+esc(docNum)+" ":""}${docDate?"от "+esc(docDate):""}</div>`:""}</div>`;
  }else{
    headerHtml=`<div class="m-top">
      <div><span class="m-logo">${ctx.logo}</span>${cfg.showPoint!==false&&ctx.pointName?`<span class="m-pt">${esc(ctx.pointName)}</span>`:""}</div>
      <div class="m-num">${docNum?"№ "+esc(docNum):""}${docDate?"<br>"+esc(docDate):""}</div>
    </div>
    <h1 class="m-h1">${esc(title)}</h1>
    ${cfg.showReq!==false&&ctx.fullLine?`<div class="m-req">${esc(ctx.fullLine)}</div>`:""}`;
  }

  // Карточки сторон + параметры (kvRows)
  let partyHtml="";
  const validCards=cards.filter(c=>c&&(c.title||c.sub));
  const validKv=kvRows.filter(r=>r&&r[1]!==undefined&&r[1]!==null&&r[1]!=="");
  if(variant==="brand"){
    if(validCards.length){
      partyHtml+=`<div class="b-cards">${validCards.map(c=>`<div class="b-card"><div class="lbl">${esc(c.label)}</div><b>${esc(c.title||"—")}</b>${c.sub?`<small>${esc(c.sub)}</small>`:""}</div>`).join("")}</div>`;
    }
    if(validKv.length){
      partyHtml+=`<div class="b-kv">${validKv.map(([k,v,full])=>`<div class="${full?"full":""}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}</div>`;
    }
  }else if(variant==="classic"){
    const merged=[...validCards.map(c=>[c.label,[c.title,c.sub].filter(Boolean).join(", ")]),...validKv.map(([k,v])=>[k,v])];
    if(merged.length){
      partyHtml+=`<table class="c-meta">${merged.map(([k,v])=>`<tr><td class="k">${esc(k)}:</td><td class="v">${esc(v)}</td></tr>`).join("")}</table>`;
    }
  }else{
    if(validCards.length){
      partyHtml+=`<div class="m-cols">${validCards.map(c=>`<div><div class="lbl">${esc(c.label)}</div><b>${esc(c.title||"—")}</b>${c.sub?"<br>"+esc(c.sub):""}</div>`).join("")}</div>`;
    }
    if(validKv.length){
      partyHtml+=`<div class="m-cols">${validKv.map(([k,v])=>`<div><div class="lbl">${esc(k)}</div><b>${esc(v)}</b></div>`).join("")}</div>`;
    }
  }

  // Таблицы и чек-листы (sections)
  const secHtml=sections.map(sec=>{
    if(!sec)return "";
    const hd=sec.heading?`<div class="b-sec-h">${esc(sec.heading)}</div>`:"";
    if(sec.checklist){
      return hd+`<div class="chk-grid">${sec.checklist.map(([lbl,stTxt,cls])=>`<div class="chk-item"><span>${esc(lbl)}</span><b class="${cls||""}">${esc(stTxt)}</b></div>`).join("")}</div>`;
    }
    if(sec.cols){
      const cell=v=>v&&typeof v==="object"&&"html" in v?v.html:esc(v==null?"":v);
      const tHtml=`<table class="dtbl"><thead><tr>${sec.cols.map(([h,c])=>`<th class="${c||""}">${esc(h)}</th>`).join("")}</tr></thead><tbody>
        ${(sec.rows||[]).map(r=>`<tr>${r.map((v,i)=>`<td class="${(sec.cols[i]||[])[1]||""}">${cell(v)}</td>`).join("")}</tr>`).join("")||`<tr><td colspan="${sec.cols.length}">—</td></tr>`}
        ${sec.foot?`<tr class="f">${sec.foot.map((v,i)=>`<td class="${(sec.cols[i]||[])[1]||""}">${cell(v)}</td>`).join("")}</tr>`:""}
      </tbody></table>`;
      return hd+(variant==="brand"?`<div class="b-tbl-wrap">${tHtml}</div>`:tHtml);
    }
    return "";
  }).join("");

  // Итоги и сумма прописью
  let totHtml="";
  if(totals){
    totHtml=`<div class="b-totbox">
      ${(totals.lines||[]).map(([k,v])=>`<div class="b-tl"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join("")}
      <div class="b-tbig"><span>${esc(totals.bigLabel||"Итого")}</span><b>${esc(totals.bigValue)}</b></div>
      ${wordsSum!=null&&App.rubWords?`<div class="b-words">${esc(App.rubWords(Math.abs(num(wordsSum))))}</div>`:""}
    </div>`;
  }else if(wordsSum!=null&&App.rubWords){
    totHtml=`<div class="b-words">Сумма прописью: ${esc(App.rubWords(Math.abs(num(wordsSum))))}</div>`;
  }

  // Текстовые пункты договора / условий
  const validClauses=clauses.filter(Boolean);
  const clausesHtml=validClauses.length?`<div class="clauses">${validClauses.map(p=>`<p>${esc(p)}</p>`).join("")}</div>`:"";

  // Встроенный акт / расписка
  const actHtml=actBlock&&actBlock.text?`<div class="act-box">${actBlock.title?`<h4>${esc(actBlock.title)}</h4>`:""}<div>${esc(actBlock.text)}</div></div>`:"";

  // Подтверждение и подписи
  const sigsHtml=`<div class="sigs">${signatures.filter(Boolean).map(([roleLbl,personName])=>
    variant==="classic"
      ?`<div class="sg"><div class="ln">${esc(personName||"")}</div><small>${esc(roleLbl)}</small></div>`
      :`<div class="sg"><div class="ln">${esc(personName||"")}</div>${esc(roleLbl)}</div>`
  ).join("")}</div>`;

  const ackAndSigs=ackText
    ?`<div class="ack-box"><p>${esc(ackText)}</p>${sigsHtml}</div>`
    :sigsHtml;

  // Подвал и QR-коды
  const validQrs=(qrs||[]).filter(q=>q&&q[0]&&App.qrSvg);
  const footHtml=(footerNote||validQrs.length)?`<div class="b-foot">
    <div class="b-foot-note">${esc(footerNote||"")}</div>
    ${validQrs.length?`<div class="qrs">${validQrs.map(([u,l])=>`<div class="qr">${App.qrSvg(u)}${esc(l)}</div>`).join("")}</div>`:""}
  </div>`:"";

  const single=`<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>${esc(title+(docNum?" "+docNum:""))}</title><style>${css}body{overflow-wrap:anywhere;font-variant-numeric:tabular-nums}tr,.sigs,.act-box{break-inside:avoid}table.dtbl small{display:block;line-height:1.4;font-size:.57rem}table.dtbl{font-size:.61rem}</style></head><body><div class="page">
    ${headerHtml}${partyHtml}${secHtml}${totHtml}${clausesHtml}${actHtml}${ackAndSigs}${footHtml}
  </div></body></html>`;

  if(Number(cfg.copies)===2&&App.twoUpHtml)return App.twoUpHtml(single);
  return single;
}

/* =========================================================================
   3. КОНКРЕТНЫЕ ГЕНЕРАТОРЫ ВСЕХ 8 ТИПОВ ДОКУМЕНТОВ + ДАННЫЕ ДЛЯ ПРЕДПРОСМОТРА
   ========================================================================= */

const REPAIR_CHECK_ITEMS=[
  ["screen","Дисплей / картинка"],["touch","Сенсор (тачскрин)"],["body","Корпус и задняя крышка"],
  ["faceid","Face ID / Touch ID"],["cams","Основная и фронт. камеры"],["sound","Динамики и микрофоны"],
  ["charge","Разъём и зарядка"],["net","Связь, Wi‑Fi, Bluetooth"],["btns","Кнопки и переключатели"]
];
function buildChecklistRows(chkObj){
  const src=chkObj||{};
  return REPAIR_CHECK_ITEMS.map(([k,label])=>{
    const v=src[k];
    if(v==="ok"||v===true)return [label,"Исправно","ok"];
    if(v==="bad"||v===false)return [label,"Неисправно","bad"];
    if(typeof v==="string"&&v.trim())return [label,v.trim(),"bad"];
    return [label,"Не проверялось / —","muted"];
  });
}

/* 3.1. Гарантийный талон */
App.deviceWarranty=(sale,item,cfg=App.formCfg('warranty'))=>{
  const months=num(item.warranty)>0?num(item.warranty):Math.max(0,num(cfg.defaultMonths)||num(App.settings().deviceWarrantyMonths)||12);
  const end=new Date(sale.createdAt);
  if(!months||!sale.createdAt||!Number.isFinite(+end))return null;
  // Clamp the anniversary to the last day of shorter months (31 Jan → 28/29 Feb).
  const day=end.getDate();
  end.setMonth(end.getMonth()+months+1,0);
  end.setDate(Math.min(day,end.getDate()));
  return {months,end,byDefault:!(num(item.warranty)>0)};
};
function renderWarrantyDoc(sale,cfg){
  const s=sale||App.demoSale();
  const ctx=shopContext(s.pointId);
  const c=App.cust(s.customerId)||{};
  const defM=Math.max(0,num(cfg.defaultMonths)||num(ctx.st.deviceWarrantyMonths)||12);
  let items=(s.items||[]).filter(i=>num(i.warranty)>0||App.documentCodes(i));
  if(!items.length)items=(s.items||[]);
  const vars={shop:ctx.shop,legal:ctx.legal,city:ctx.city,address:ctx.address,phone:ctx.phone,num:s.num||"______",date:D(s.createdAt)||"__.__.20__",client:c.name||"__________________",warranty_months:defM};
  const cols=[["№","c"],["Наименование изделия и характеристики"],["IMEI / Серийный №"],...(cfg.showPrice?[["Цена","n"]]:[]),["Гарантия","c"],["Действует до","c"]];
  const rows=items.map((i,k)=>{
    const wm=num(i.warranty)>0?num(i.warranty):defM;
    const spec=[i.model&&i.model!==i.name?i.model:"",i.memory,i.color,i.condition].filter(Boolean).join(", ");
    return [
      k+1,
      {html:`<b>${esc(i.name||"________________________")}</b>${spec?`<small>${esc(spec)}</small>`:""}`},
      App.documentCodes(i)||"__________________",
      ...(cfg.showPrice?[rub(num(i.price)*num(i.qty||1)-num(i.disc))]:[]),
      wm?wm+" мес.":"по закону",
      App.dt(App.deviceWarranty(s,i,cfg)?.end)
    ];
  });
  const sections=[{cols,rows}];
  if(cfg.showServiceTable){
    sections.push({
      heading:"Отметки сервисного центра о гарантийном обслуживании",
      cols:[["Дата приёма"],["Заявленная неисправность"],["Выполненные работы / запчасти"],["Дата выдачи"],["Подпись / штамп"]],
      rows:[[" "," "," "," "," "],[" "," "," "," "," "]]
    });
  }
  return renderStructuredDoc({
    ctx,
    title:fillVars(cfg.title,vars)||"Гарантийный талон",
    docNum:s.num||"",
    docDate:D(s.createdAt),
    cards:[
      {label:"Продавец / Гарант",title:ctx.legal,sub:[ctx.address,ctx.phone].filter(Boolean).join(" · ")},
      {label:"Покупатель",title:c.name||"______________________",sub:c.phone||""},
      {label:"Основание выдачи",title:"Чек № "+(s.num||"______"),sub:cfg.showStaff!==false&&s.by?"Продавец: "+who(s.by):""}
    ],
    sections,
    clauses:[
      cfg.termsTitle?`■ ${fillVars(cfg.termsTitle,vars)}: ${fillVars(cfg.termsText,vars)}`:fillVars(cfg.termsText,vars),
      fillVars(cfg.exclusionsText,vars)
    ],
    ackText:fillVars(cfg.ackText,vars),
    signatures:[
      [fillVars(cfg.signLeft,vars)||"Покупатель",c.name||""],
      [fillVars(cfg.signRight,vars)||"Продавец",cfg.showStaff!==false?who(s.by):""]
    ],
    qrs:[
      cfg.qrSite&&ctx.site?[ctx.site,"Наш сайт"]:null,
      cfg.qrReview&&ctx.review?[ctx.review,"Оставить отзыв"]:null
    ],
    footerNote:ctx.st.receiptFooter||""
  },cfg);
}

/* 3.2. Ремонт: Договор-квитанция (repair_order) */
function renderRepairOrderDoc(rep,cfg){
  const r=rep||App.demoDocEntity("repair_order");
  const identifiers=App.documentCodes(r);
  const ctx=shopContext(r.pointId);
  const c=App.cust(r.customerId)||{};
  const paid=r._demoPaid!=null?num(r._demoPaid):r.id&&!r._blank?App.repairPaid(r):0;
  const est=num(r.estimate)||App.repairTotal?.(r)||0;
  const statusUrl=ctx.site&&r.num?`${ctx.site}/repair?n=${encodeURIComponent(r.num)}`:"";
  const vars={
    shop:ctx.shop,legal:ctx.legal,city:ctx.city,address:ctx.address,phone:ctx.phone,
    num:r.num||"______",date:D(r.createdAt)||"__.__.20__",client:c.name||"__________________",
    device:r.device||"__________________",imei:identifiers||"—",
    storage_days:num(ctx.st.storageDays??30),warranty_days:num(r.warrantyDays??ctx.st.repairWarrantyDays??90)
  };
  const kv=[
    ["Устройство",r.device||"____________________________"],
    ["IMEI / Серийный №",identifiers||"________________"],
    ["Неисправность (со слов клиента)",r.problem||"________________________________________",true],
  ];
  if(cfg.showAppearance!==false){
    kv.push(["Комплектация",r.kit||"Только устройство (без аксессуаров и SIM)"]);
    kv.push(["Внешний вид при приёме",r.appearance||"Следы обычной эксплуатации (потёртости, мелкие царапины)"]);
  }
  if(cfg.showChecklist!==false&&(r.checklist?.intake)&&App.checkSummary){
    const sum=App.checkSummary(r.checklist.intake);
    if(sum)kv.push(["Первичный осмотр",sum,true]);
  }
  if(cfg.showEstimate!==false){
    kv.push(["Предварительная стоимость",est>0?rub(est):"По результатам диагностики"]);
    kv.push(["Ориентировочный срок",r.dueDate?D(r.dueDate):"По согласованию"]);
    if(paid>0)kv.push(["Принята предоплата",rub(paid)]);
  }
  return renderStructuredDoc({
    ctx,
    title:fillVars(cfg.title,vars)||"Квитанция-договор на ремонт",
    docNum:r.num||"",
    docDate:D(r.createdAt),
    cards:[
      {label:"Сервисный центр",title:ctx.legal,sub:[ctx.address,ctx.phone].filter(Boolean).join(" · ")},
      {label:"Заказчик (Клиент)",title:c.name||"______________________",sub:c.phone?App.fmtPhone(c.phone):"Тел.: __________________"},
      ...(cfg.showMaster!==false?[{label:"Принял / Мастер",title:who(r.createdBy||r.masterId||App.me.id),sub:ctx.pointName||"Сервис"}]:[])
    ],
    kvRows:kv,
    clauses:[
      "1. "+fillVars(cfg.termsText,vars),
      "2. "+fillVars(cfg.storageText,vars),
      "3. "+fillVars(cfg.dataRiskText,vars)
    ],
    ackText:fillVars(cfg.ackText,vars),
    signatures:[
      [fillVars(cfg.signLeft,vars)||"Заказчик",c.name||""],
      [fillVars(cfg.signRight,vars)||"Принял",cfg.showMaster!==false?who(r.createdBy||App.me.id):""]
    ],
    qrs:[
      cfg.qrStatus&&statusUrl?[statusUrl,"Статус ремонта"]:null,
      cfg.qrSite&&ctx.site?[ctx.site,siteLabel(ctx.site)]:null
    ],
    footerNote:statusUrl?`Проверка готовности онлайн: ${siteLabel(ctx.site)}/repair (квитанция № ${r.num})`:""
  },cfg);
}

/* 3.3. Акт приёма устройства в ремонт (repair_intake) */
function renderRepairIntakeDoc(rep,cfg){
  const r=rep||App.demoDocEntity("repair_intake");
  const identifiers=App.documentCodes(r);
  const ctx=shopContext(r.pointId);
  const c=App.cust(r.customerId)||{};
  const paid=r._demoPaid!=null?num(r._demoPaid):r.id&&!r._blank?App.repairPaid(r):0;
  const est=num(r.estimate)||0;
  const photosCnt=((r.photos||[]).filter(p=>p.kind==="intake")).length;
  const statusUrl=ctx.site&&r.num?`${ctx.site}/repair?n=${encodeURIComponent(r.num)}`:"";
  const vars={
    shop:ctx.shop,legal:ctx.legal,city:ctx.city,address:ctx.address,phone:ctx.phone,
    num:r.num||"______",date:D(r.createdAt)||"__.__.20__",client:c.name||"__________________",
    device:r.device||"__________________",imei:identifiers||"—",
    storage_days:num(ctx.st.storageDays??30)
  };
  const kv=[
    ["Оборудование (модель)",r.device||"____________________________"],
    ["IMEI / Серийный №",identifiers||"________________"],
    ["Заявленная неисправность",r.problem||"________________________________________",true],
    ["Принятая комплектация",r.kit||"Устройство без коробки, кабеля, чехла и SIM-карты",true],
    ["Внешнее состояние (сколы, царапины)",r.appearance||"Б/у, естественные следы эксплуатации",true]
  ];
  if(cfg.showPhotosCount&&photosCnt>0){
    kv.push(["Фотофиксация при приёме",`Выполнена (${photosCnt} фото в базе сервиса)`]);
  }
  if(cfg.showPassBox){
    kv.push(["Код-пароль (для проверки функций)",r.devicePass?String(r.devicePass):"____________ (или отвязан)"]);
  }
  if(cfg.showEstimate!==false){
    kv.push(["Ориентировочная стоимость",est>0?rub(est):"После диагностики"]);
    kv.push(["Внесённый аванс",paid>0?rub(paid):"0 ₽ (без предоплаты)"]);
  }
  const sections=[];
  if(cfg.showChecklistGrid!==false){
    sections.push({
      heading:"Ведомость первичного функционального осмотра при приёме",
      checklist:buildChecklistRows((r.checklist||{}).intake)
    });
  }
  return renderStructuredDoc({
    ctx,
    title:fillVars(cfg.title,vars)||"Акт приёма устройства в ремонт",
    docNum:r.num||"",
    docDate:D(r.createdAt),
    cards:[
      {label:"Принимающая сторона (Сервис)",title:ctx.legal,sub:[ctx.address,ctx.phone].filter(Boolean).join(" · ")},
      {label:"Сдающая сторона (Заказчик)",title:c.name||"______________________",sub:c.phone?App.fmtPhone(c.phone):"Тел.: __________________"}
    ],
    kvRows:kv,
    sections,
    clauses:[
      fillVars(cfg.introText,vars),
      fillVars(cfg.defectsNote,vars)
    ],
    ackText:fillVars(cfg.ackText,vars),
    signatures:[
      [fillVars(cfg.signLeft,vars)||"Сдал (Заказчик)",c.name||""],
      [fillVars(cfg.signRight,vars)||"Принял (Сервис)",cfg.showMaster!==false?who(r.createdBy||App.me.id):""]
    ],
    qrs:[cfg.qrStatus&&statusUrl?[statusUrl,"Статус ремонта"]:null]
  },cfg);
}

/* 3.4. Акт выполненных работ (repair_works) */
function renderRepairWorksDoc(rep,cfg){
  const r=rep||App.demoDocEntity("repair_works");
  const identifiers=App.documentCodes(r);
  const ctx=shopContext(r.pointId);
  const c=App.cust(r.customerId)||{};
  const paid=r._demoPaid!=null?num(r._demoPaid):r.id&&!r._blank?App.repairPaid(r):0;
  const tot=r.status==="done"&&num(r.finalPrice)>=0?num(r.finalPrice):(App.repairTotal?App.repairTotal(r):0);
  const wDays=num(r.warrantyDays??ctx.st.repairWarrantyDays??90);
  const closeIso=r.closedAt||new Date().toISOString();
  const wEndDate=wDays>0?App.dt(new Date(+new Date(closeIso)+wDays*864e5).toISOString()):"—";
  const vars={
    shop:ctx.shop,legal:ctx.legal,city:ctx.city,address:ctx.address,phone:ctx.phone,
    num:r.num||"______",date:D(closeIso)||"__.__.20__",client:c.name||"__________________",
    device:r.device||"__________________",imei:identifiers||"—",
    amount:rub(tot),warranty_days:wDays,warranty_end:wEndDate
  };
  const lines=[
    ...(r.services||[]).map(s=>({kind:"Работа",name:s.name,qty:num(s.qty||1),price:num(s.price)})),
    ...((r.parts||[]).filter(p=>!p.returned&&(num(p.price)>0||cfg.splitParts)).map(p=>({kind:"Запчасть",name:p.name,qty:num(p.qty||1),price:num(p.price)})))
  ];
  const rows=lines.length
    ?lines.map((l,i)=>[
        i+1,
        ...(cfg.splitParts?[l.kind]:[]),
        l.name,
        qn(l.qty),
        l.price>0?rub(l.price):"включено",
        l.price>0?rub(l.qty*l.price):"0 ₽"
      ])
    :[[1,...(cfg.splitParts?["Работа"]:[]),r.diagnosis||"Диагностика и сервисное обслуживание устройства","1",rub(tot),rub(tot)]];
  const cols=[["№","c"],...(cfg.splitParts?[["Тип"]]:[]),["Наименование выполненных работ и комплектующих"],["Кол-во","n"],["Цена","n"],["Сумма","n"]];
  const kv=[
    ["Устройство",r.device||"____________________________"],
    ["IMEI / Серийный №",identifiers||"—"],
    ["Заявленная неисправность",r.problem||"—"],
    ["Гарантия на работы",wDays>0?`${wDays} дн. (до ${wEndDate})`:"Без гарантии"]
  ];
  if(r.diagnosis)kv.push(["Заключение мастера / выполнено",r.diagnosis,true]);
  if(cfg.showIssueCheck&&(r.checklist||{}).issue&&App.checkSummary){
    const outSum=App.checkSummary(r.checklist.issue);
    if(outSum)kv.push(["Контрольная проверка при выдаче",outSum,true]);
  }
  const sumLines=[];
  const calcSum=lines.reduce((a,l)=>a+l.qty*l.price,0);
  if(calcSum>tot&&tot>0)sumLines.push(["Скидка сервиса","−"+rub(calcSum-tot)]);
  if(cfg.showPrepay&&paid>0&&r.status!=="done"){
    sumLines.push(["Всего за ремонт",rub(tot)]);
    sumLines.push(["Ранее внесена предоплата","−"+rub(paid)]);
  }
  const bigLabel=cfg.showPrepay&&paid>0&&r.status!=="done"?"К доплате при выдаче":"Итого стоимость работ";
  const bigVal=cfg.showPrepay&&paid>0&&r.status!=="done"?Math.max(0,tot-paid):tot;

  return renderStructuredDoc({
    ctx,
    title:fillVars(cfg.title,vars)||"Акт выполненных работ",
    docNum:r.num||"",
    docDate:D(closeIso),
    cards:[
      {label:"Исполнитель",title:ctx.legal,sub:[ctx.address,ctx.phone].filter(Boolean).join(" · ")},
      {label:"Заказчик",title:c.name||"______________________",sub:c.phone?App.fmtPhone(c.phone):""},
      ...(cfg.showMaster!==false?[{label:"Мастер / Выдал",title:who(r.masterId||App.me.id),sub:"Квитанция № "+(r.num||"—")}]:[])
    ],
    kvRows:kv,
    sections:[{heading:"Перечень выполненных работ и установленных деталей",cols,rows}],
    totals:{lines:sumLines,bigLabel,bigValue:rub(bigVal)},
    wordsSum:cfg.words?tot:null,
    clauses:[wDays>0?fillVars(cfg.warrantyText,vars):"Ремонт выполнен без предоставления гарантии (отказ от замены деталей / следы влаги)."],
    ackText:fillVars(cfg.ackText,vars),
    signatures:[
      [fillVars(cfg.signLeft,vars)||"Заказчик",c.name||""],
      [fillVars(cfg.signRight,vars)||"Исполнитель",cfg.showMaster!==false?who(r.masterId||App.me.id):""]
    ],
    qrs:[cfg.qrReview&&ctx.review?[ctx.review,"Оценить сервис"]:null]
  },cfg);
}

/* 3.5. Договор выкупа у физлица (buyout) */
function renderBuyoutDoc(deal,cfg){
  const d=deal||App.demoDocEntity("buyout");
  const ctx=shopContext();
  const u=d.unitId?App.byId("units",d.unitId):null;
  const p=d.person||{};
  const c=d.customerId?App.cust(d.customerId):null;
  const sellerName=p.name||(c&&c.name)||"____________________________________";
  const sellerPhone=(c&&c.phone)||p.phone||"";
  const passStr=cfg.showPassport!==false
    ?[p.doc?"паспорт "+p.doc:"паспорт серия ______ № ________",p.issued?"выдан "+p.issued:"",p.issued_date?D(p.issued_date):"",p.birth?"д.р. "+D(p.birth):"",p.address?"адрес рег.: "+p.address:""].filter(Boolean).join(", ")
    :"";
  const payWay=d.payMethod==="transfer"?"безналичным переводом по реквизитам/номеру телефона Продавца":"наличными денежными средствами из кассы Покупателя";
  const amtStr=rub(d.amount)+(cfg.words&&App.rubWords?` (${App.rubWords(d.amount)})`:"");
  const vars={
    shop:ctx.shop,legal:ctx.legal,city:ctx.city||"________",address:ctx.address,phone:ctx.phone,
    num:d.num||"______",date:D(d.createdAt)||"__.__.20__",client:sellerName,
    device:d.device||"________________________",imei:App.documentCodes(d)||"________________",
    amount:amtStr
  };
  const devCond=(u&&u.condition)||d.condition||"Б/у";
  const devBatt=(u&&u.batteryHealth)!=null&&u.batteryHealth!==""?u.batteryHealth+"%":(d.batteryHealth?d.batteryHealth+"%":"—");
  const devKit=(u&&u.kit)||d.kit||"Только устройство";
  const sections=[{
    heading:"1. Предмет договора (приобретаемое устройство)",
    cols:[["Наименование и модель устройства"],["IMEI / Серийный №"],...(cfg.showDeviceSpecs!==false?[["Состояние"],["АКБ"],["Комплектация"]]:[]),["Сумма выкупа","n"]],
    rows:[[
      d.device||"________________________",
      vars.imei,
      ...(cfg.showDeviceSpecs!==false?[devCond,devBatt,devKit]:[]),
      rub(d.amount)
    ]]
  }];
  return renderStructuredDoc({
    ctx,
    title:fillVars(cfg.title,vars)||"Договор купли-продажи б/у товара",
    docNum:d.num||"",
    docDate:D(d.createdAt),
    cards:[
      {label:"Продавец (Физическое лицо)",title:sellerName,sub:[sellerPhone,passStr].filter(Boolean).join(" · ")},
      {label:"Покупатель",title:ctx.legal,sub:[ctx.reqLine,ctx.address].filter(Boolean).join(" · ")}
    ],
    kvRows:[
      ["Место заключения договора",ctx.city?"г. "+ctx.city:ctx.address||"—"],
      ["Порядок расчёта",`Единовременно, ${payWay}`]
    ],
    sections,
    totals:{lines:[],bigLabel:"Сумма выкупа к выплате Продавцу",bigValue:rub(d.amount)},
    wordsSum:cfg.words?d.amount:null,
    clauses:[
      `2. Цена приобретаемого товара по соглашению сторон составляет ${amtStr}. Расчёт производится в момент подписания настоящего договора ${payWay}.`,
      "3. "+fillVars(cfg.clauseOwnership,vars),
      "4. "+fillVars(cfg.clauseInspect,vars),
      "5. "+fillVars(cfg.clausePd,vars)
    ],
    actBlock:cfg.showActBlock!==false?{
      title:"Акт приёма-передачи и расписка в получении денежных средств",
      text:`Устройство «${vars.device}» (${vars.imei}) передано Продавцом и принято Покупателем. `+fillVars(cfg.receiptText,vars)
    }:null,
    signatures:[
      [fillVars(cfg.signLeft,vars)||"Продавец",p.name||""],
      [fillVars(cfg.signRight,vars)||"Покупатель",who(d.by||App.me.id)]
    ]
  },cfg);
}

/* 3.6. Договор комиссии (commission) */
function renderCommissionDoc(deal,cfg){
  const d=deal||App.demoDocEntity("commission");
  const ctx=shopContext();
  const u=d.unitId?App.byId("units",d.unitId):null;
  const p=d.person||{};
  const c=d.customerId?App.cust(d.customerId):null;
  const clientName=p.name||(c&&c.name)||"____________________________________";
  const clientPhone=(c&&c.phone)||p.phone||"";
  const passStr=cfg.showPassport!==false
    ?[p.doc?"паспорт "+p.doc:"паспорт серия ______ № ________",p.issued?"выдан "+p.issued:"",p.issued_date?D(p.issued_date):"",p.address?"адрес: "+p.address:""].filter(Boolean).join(", ")
    :"";
  const termDays=num(d.termDays)||30;
  const payoutDays=Math.max(1,num(cfg.payoutDays)||3);
  const amtStr=rub(d.amount)+(cfg.words&&App.rubWords?` (${App.rubWords(d.amount)})`:"");
  const vars={
    shop:ctx.shop,legal:ctx.legal,city:ctx.city||"________",address:ctx.address,phone:ctx.phone,
    num:d.num||"______",date:D(d.createdAt)||"__.__.20__",client:clientName,
    device:d.device||"________________________",imei:App.documentCodes(d)||"________________",
    amount:amtStr,term_days:termDays,payout_days:payoutDays
  };
  const devCond=(u&&u.condition)||d.condition||"Б/у";
  const devBatt=(u&&u.batteryHealth)!=null&&u.batteryHealth!==""?u.batteryHealth+"%":(d.batteryHealth?d.batteryHealth+"%":"—");
  const devKit=(u&&u.kit)||d.kit||"Только устройство";
  const sections=[{
    heading:"1. Товар, передаваемый на комиссионную реализацию",
    cols:[
      ["Устройство и модель"],["IMEI / Серийный №"],
      ...(cfg.showDeviceSpecs!==false?[["Состояние"],["АКБ / Комплект"]]:[]),
      ...(cfg.showRetailPrice!==false?[["Цена на витрине","n"]]:[]),
      ["К выплате Комитенту","n"]
    ],
    rows:[[
      d.device||"________________________",
      vars.imei,
      ...(cfg.showDeviceSpecs!==false?[devCond,[devBatt!=="—"?"АКБ "+devBatt:"",devKit].filter(Boolean).join(", ")]:[]),
      ...(cfg.showRetailPrice!==false?[num(d.price)>0?rub(d.price):"по рынку"]:[]),
      rub(d.amount)
    ]]
  }];
  return renderStructuredDoc({
    ctx,
    title:fillVars(cfg.title,vars)||"Договор комиссии",
    docNum:d.num||"",
    docDate:D(d.createdAt),
    cards:[
      {label:"Комитент (Собственник товара)",title:clientName,sub:[clientPhone,passStr].filter(Boolean).join(" · ")},
      {label:"Комиссионер (Магазин)",title:ctx.legal,sub:[ctx.reqLine,ctx.address].filter(Boolean).join(" · ")}
    ],
    kvRows:[
      ["Срок реализации",`${termDays} календарных дн.`],
      ["Срок выплаты после продажи",`В течение ${payoutDays} раб. дн.`]
    ],
    sections,
    totals:{lines:cfg.showRetailPrice!==false&&num(d.price)>num(d.amount)?[["Плановое вознаграждение Комиссионера",rub(num(d.price)-num(d.amount))]]:[],bigLabel:"Сумма к выплате Комитенту после продажи",bigValue:rub(d.amount)},
    wordsSum:cfg.words?d.amount:null,
    clauses:[
      "2. "+fillVars(cfg.clauseFee,vars),
      "3. "+fillVars(cfg.clauseTerm,vars),
      "4. "+fillVars(cfg.clauseGuarantee,vars)
    ],
    actBlock:cfg.showActBlock!==false?{
      title:"Акт приёма-передачи товара на комиссию",
      text:fillVars(cfg.actText,vars)+` Товар: ${vars.device} (${vars.imei}).`
    }:null,
    signatures:[
      [fillVars(cfg.signLeft,vars)||"Комитент",p.name||""],
      [fillVars(cfg.signRight,vars)||"Комиссионер",who(d.by||App.me.id)]
    ]
  },cfg);
}

/* 3.7. Накладная на перемещение и складские документы (transfer + in / writeoff / inventory / supret) */
function renderStockDocForm(docObj,cfg){
  const d=docObj||App.demoDocEntity("transfer");
  const isTransfer=d.type==="transfer";
  const whRef=isTransfer?(d.whTo||d.whFrom):App.docWarehouse(d);
  const ptId=(App.byId("warehouses",whRef)||{}).pointId;
  const ctx=shopContext(ptId);
  const vars={shop:ctx.shop,legal:ctx.legal,city:ctx.city,address:ctx.address,phone:ctx.phone,num:d.num||"",date:D(d.createdAt)};
  cfg={...cfg};
  for(const key of ["title","signLeft","signRight","signExtra"])cfg[key]=fillVars(cfg[key],vars);
  const canCost=App.can("cost")&&cfg.showCost!==false;
  const showRetail=Boolean(cfg.showRetail);
  const showCheck=Boolean(cfg.showCheckCol)&&d.type!=="inventory";
  const sup=(App.byId("suppliers",d.supplierId)||{}).name||"";
  const defaultTitles={
    in:"Приходная накладная",
    transfer:cfg.title||"Накладная на внутреннее перемещение",
    writeoff:"Акт списания товаров",
    inventory:"Инвентаризационная опись-акт",
    supret:"Накладная на возврат поставщику"
  };
  const title=isTransfer?(cfg.title||defaultTitles.transfer):(defaultTitles[d.type]||"Складской документ");
  const status=d.status==="posted"?"Проведён "+D(d.postedAt):d.status==="cancelled"?"Отменён":"Черновик";
  const serOf=l=>cfg.showSerials===false?[]:[
    ...(l.newUnits||[]).map(u=>App.documentCodes(u)),
    ...(d.type==="inventory"?[]:l.unitIds||[]).map(x=>{const u=App.byId("units",x);return u?App.documentCodes(u):""}),
    ...(l.foundCodes||[]),
    ...(l._demoSerials||[])
  ].filter(Boolean);
  const nameCell=l=>{
    const codes=serOf(l);
    return {html:`<b>${esc(l.name||"—")}</b>${codes.length?`<small>IMEI/SN (${codes.length}): ${esc(codes.join(", "))}</small>`:""}`};
  };

  let section,totals=null,wordsVal=null;
  if(d.type==="inventory"){
    let sp=0,sm=0,known=true;
    const rows=(d.lines||[]).map((l,k)=>{
      const f=l.counted===""||l.counted==null?null:num(l.counted);
      const df=f==null?0:f-num(l.expected);
      const s=df*App.kopeks(l.cost);
      if(f==null||l.costKnown===false)known=false;
      if(s>0)sp+=s;else sm+=s;
      const name=nameCell(l),missing=(l.unitLog||[]).map(x=>x.code).filter(Boolean);
      if(missing.length&&cfg.showSerials!==false)name.html+=`<small>Недостача: ${esc(missing.join(", "))}</small>`;
      if(d.zones?.length&&l.parts?.length)name.html+=`<small>${d.zones.map((z,i)=>esc(z)+": "+esc(Array.isArray(l.parts[i])?l.parts[i].length:l.parts[i]??"—")).join(" · ")}</small>`;
      return [k+1,name,qn(l.expected),f==null?"—":qn(f),f==null?"—":df?(df>0?"+":"")+df:"0",...(canCost?[f==null||l.costKnown===false?"—":rub2(s/100)]:[])];
    });
    section={
      cols:[["№","c"],["Наименование товара"],["По учёту","n"],["Факт","n"],["Разница","n"],...(canCost?[["Сумма","n"]]:[])],
      rows
    };
    if(canCost&&known)totals={lines:[["Излишки",rub2(sp/100)],["Недостача",rub2(sm/100)]],bigLabel:"Сальдо инвентаризации",bigValue:rub2((sp+sm)/100)};
  }else{
    const lines=d.lines||[];
    const sq=lines.reduce((a,l)=>a+num(l.qty),0);
    const sc=lines.reduce((a,l)=>a+num(l.qty)*num(l.cost),0);
    const sr=lines.reduce((a,l)=>{const pr=App.byId("products",l.productId);return a+num(l.qty)*num(l.price||(pr&&pr.price)||0)},0);
    const cols=[
      ["№","c"],
      ["Наименование и серийные номера (IMEI / S/N)"],
      ["Кол-во, шт.","n"],
      ...(canCost?[[d.type==="in"?"Закупка":"Себест.","n"],["Сумма зак.","n"]]:[]),
      ...(showRetail?[["Розница","n"],["Сумма розн.","n"]]:[]),
      ...(showCheck?[["Факт / ✓","c"]]:[])
    ];
    const rows=lines.map((l,k)=>{
      const pr=App.byId("products",l.productId);
      const rPrice=num(l.price||(pr&&pr.price)||0);
      return [
        k+1,
        nameCell(l),
        qn(l.qty),
        ...(canCost?[rub2(l.cost),rub2(num(l.qty)*num(l.cost))]:[]),
        ...(showRetail?[rub(rPrice),rub(num(l.qty)*rPrice)]:[]),
        ...(showCheck?["☐"]:[])
      ];
    });
    const foot=[
      "","Итого по накладной",qn(sq),
      ...(canCost?["",rub2(sc)]:[]),
      ...(showRetail?["",rub(sr)]:[]),
      ...(showCheck?[""]:[])
    ];
    section={cols,rows,foot};
    if(canCost){
      totals={lines:[["Всего наименований",String(lines.length)],["Всего единиц",qn(sq)+" шт."]],bigLabel:"Итого по себестоимости",bigValue:rub2(sc)};
      if(cfg.words)wordsVal=sc;
    }else if(showRetail){
      totals={lines:[["Всего единиц",qn(sq)+" шт."]],bigLabel:"Итого в розничных ценах",bigValue:rub(sr)};
      if(cfg.words)wordsVal=sr;
    }
  }

  const cards=isTransfer
    ?[
        {label:"Склад-отправитель (Откуда)",title:App.whName(d.whFrom)||"Основной склад",sub:"Отгрузка ТМЦ"},
        {label:"Склад-получатель (Куда)",title:App.whName(d.whTo)||"Витрина магазина",sub:"Приёмка ТМЦ"},
        {label:"Статус и ответственный",title:status,sub:"Оформил: "+who(d.by||App.me.id)}
      ]
    :[
        {label:"Склад операции",title:App.whName(whRef)||"—",sub:status},
        ...(sup?[{label:"Поставщик",title:sup,sub:d.invoice?"Накладная: "+d.invoice:""}]:[]),
        {label:"Ответственный",title:who(d.by||App.me.id),sub:d.reason||d.note||""}
      ];

  const sigs=isTransfer
    ?[
        [cfg.signLeft||"Отпустил (сдал)",who(d.by||App.me.id)],
        [cfg.signRight||"Получил (принял)",""],
        ...(cfg.showThirdSign?[[cfg.signExtra||"Разрешил",""]]:[])
      ]
    :d.type==="inventory"
      ?[["Материально ответственное лицо",who(d.by)],["Проверил (руководитель)",""]]
      :d.type==="writeoff"
        ?[["Составил акт",who(d.by)],["Утвердил руководитель",""]]
        :[["Сдал (поставщик)",sup],["Принял на склад",who(d.by)]];

  return renderStructuredDoc({
    ctx,
    title,
    docNum:d.num||"",
    docDate:D(d.createdAt),
    cards,
    kvRows:d.note&&isTransfer?[["Комментарий к перемещению",d.note,true]]:[],
    sections:[section],
    totals,
    wordsSum:wordsVal,
    clauses:cfg.noteText?[fillVars(cfg.noteText,{shop:ctx.shop,legal:ctx.legal,city:ctx.city,address:ctx.address,phone:ctx.phone,num:d.num||"",date:D(d.createdAt)})]:[],
    signatures:sigs
  },cfg);
}

/* =========================================================================
   4. ОБРАЗЦЫ И ПУСТЫЕ БЛАНКИ ДЛЯ ПРЕДПРОСМОТРА И ПЕЧАТИ
   ========================================================================= */
App.demoDocEntity=function(type,blank=false){
  const now=new Date().toISOString();
  const ptId=(App.point()||{}).id||"";
  if(type==="receipt"||type==="warranty"){
    if(blank)return {
      id:"blank",num:"________",createdAt:now,pointId:ptId,customerId:null,by:App.me.id,discount:0,total:0,payments:[],
      items:[{name:"________________________________________",serial:"____________________",qty:1,price:0,disc:0,warranty:12}]
    };
    return App.demoSale();
  }
  if(type==="repair_order"||type==="repair_intake"||type==="repair_works"){
    if(blank)return {
      id:"blank",_blank:true,num:"________",createdAt:now,closedAt:now,pointId:ptId,customerId:null,
      device:"____________________________________",imei:"____________________",
      problem:"____________________________________________________________________",
      kit:"____________________________________",appearance:"____________________________________",
      estimate:0,warrantyDays:App.settings().repairWarrantyDays??90,checklist:{intake:{}},
      services:[{name:"________________________________________",qty:1,price:0}]
    };
    return {
      id:"demo-rep",_demoPaid:1500,num:"ОБРАЗЕЦ Р-0142",createdAt:now,closedAt:now,
      dueDate:new Date(Date.now()+2*864e5).toISOString().slice(0,10),
      pointId:ptId,customerId:null,createdBy:App.me.id,masterId:App.me.id,
      device:"iPhone 15 Pro 256 ГБ, натуральный титан",imei:"353912109482715",
      problem:"Разбито стекло дисплея после падения, быстро разряжается аккумулятор",
      kit:"Устройство, прозрачный чехол MagSafe (без коробки и SIM)",
      appearance:"Скол в правом нижнем углу стекла, мелкие потёртости на рамке",
      diagnosis:"Выполнена замена дисплейного модуля Original и калибровка АКБ, герметизация корпуса восстановлена",
      estimate:18900,finalPrice:18900,status:type==="repair_works"?"done":"diag",
      warrantyDays:App.settings().repairWarrantyDays??90,
      checklist:{
        intake:{screen:"bad",touch:"ok",body:"Потёртости",faceid:"ok",cams:"ok",sound:"ok",charge:"ok",net:"ok",btns:"ok"},
        issue:{screen:"ok",touch:"ok",body:"ok",faceid:"ok",cams:"ok",sound:"ok",charge:"ok",net:"ok",btns:"ok"}
      },
      services:[
        {name:"Замена дисплейного модуля iPhone 15 Pro",qty:1,price:4500},
        {name:"Восстановление влагозащитной проклейки корпуса",qty:1,price:900}
      ],
      parts:[{name:"Дисплей iPhone 15 Pro OLED Original",qty:1,price:13500,returned:false}]
    };
  }
  if(type==="buyout"||type==="commission"){
    if(blank)return {
      id:"blank",kind:type,num:"________",createdAt:now,by:App.me.id,
      device:"____________________________________",imei:"____________________",
      condition:"Б/у",batteryHealth:"",kit:"____________________________",
      amount:0,price:0,termDays:30,payMethod:"cash",
      person:{name:"________________________________________",doc:"____ ______",issued:"________________________________",address:"________________________________"}
    };
    return {
      id:"demo-deal",kind:type,num:type==="buyout"?"ОБРАЗЕЦ ВК-0048":"ОБРАЗЕЦ КМ-0019",createdAt:now,by:App.me.id,
      device:"iPhone 15 Pro 256 ГБ, синий титан",imei:"354891092345612",
      condition:"Б/у отличное",batteryHealth:92,kit:"Коробка, оригинальный кабель USB‑C",
      amount:type==="buyout"?68000:74000,price:84990,termDays:30,payMethod:"cash",
      person:{name:"Образец Алексей Иванович",doc:"0000 000000",issued:"ГУ МВД России по Нижегородской обл.",issued_date:"2019-06-14",birth:"1994-03-21",address:"г. Пример, ул. Тестовая, д. 1"}
    };
  }
  if(type==="transfer"){
    const whs=App.whs();
    const w1=(whs[0]||{}).id||"",w2=(whs[1]||whs[0]||{}).id||"";
    if(blank)return {
      id:"blank",type:"transfer",num:"________",status:"draft",whFrom:w1,whTo:w2,createdAt:now,by:App.me.id,
      lines:[{name:"________________________________________",qty:1,cost:0},{name:"________________________________________",qty:1,cost:0}]
    };
    return {
      id:"demo-tr",type:"transfer",num:"ОБРАЗЕЦ ПМ-0084",status:"posted",whFrom:w1,whTo:w2,createdAt:now,postedAt:now,by:App.me.id,
      note:"Пополнение витрины торгового зала на выходные",
      lines:[
        {name:"iPhone 17 Pro 256 ГБ Чёрный · eSIM",qty:2,cost:101000,price:114990,_demoSerials:["353912109123456","353912109123464"]},
        {name:"Чехол Silicon Case MagSafe iPhone 17 Pro",qty:5,cost:450,price:1590}
      ]
    };
  }
  return {};
};

/* Единая точка рендеринга HTML любого из 8 шаблонных документов */
App.renderDocForm=function(type,entity,over){
  if(type==="receipt"){
    const s=entity||App.demoDocEntity("receipt");
    if(over&&over.format==="80")return App.receipt80(s,over);
    return App.receiptA4(s,over);
  }
  const cfg=App.formCfg(type,over);
  if(type==="warranty")return renderWarrantyDoc(entity,cfg);
  if(type==="repair_order")return renderRepairOrderDoc(entity,cfg);
  if(type==="repair_intake")return renderRepairIntakeDoc(entity,cfg);
  if(type==="repair_works")return renderRepairWorksDoc(entity,cfg);
  if(type==="buyout")return renderBuyoutDoc(entity,cfg);
  if(type==="commission")return renderCommissionDoc(entity,cfg);
  if(type==="transfer")return renderStockDocForm(entity,cfg);
  return "";
};

/* Единый вызов окна просмотра и печати с мгновенным переключателем 3 вариантов (Фирменный / Классический / Минимал) */
App.printDocForm=function(type,entity,opts={}){
  const cfg=App.formCfg(type);
  const allow80=type==="receipt";
  const initVar=opts.variant||(cfg.template||"brand");
  const initCp=opts.copies||(Number(cfg.copies)===2?2:1);
  const renderFn=(v,cp)=>v==="80"?App.receipt80(entity||App.demoDocEntity("receipt")):App.renderDocForm(type,entity,{template:v,copies:cp});
  App.printHtml(renderFn(initVar,initCp),{
    docType:type,
    renderFn,
    initVariant:initVar,
    initCopies:initCp,
    allow80,
    printLabel:opts.printLabel||"Печать"
  });
};

/* Печать пустого бланка выбранного документа */
ACT.printBlankForm=type=>{
  const t=type||App.ui.docFormType||"repair_intake";
  App.printDocForm(t,App.demoDocEntity(t,true),{printLabel:"Печать бланка"});
};
/* Быстрый переход к настройке конкретного шаблона из любого раздела CRM */
ACT.openDocTpl=type=>{
  const t=type&&App.DOC_FORMS[type]?type:"receipt";
  App.ui.docFormType=t;
  App.ui.docEdit=null;
  App.ui.printTab="doctpl";
  App.closeModal?.();
  if(App.ui.view!=="print")location.hash="print";
  else App.render();
};

/* Доступные макро-переменные для вставки в тексты шаблона */
App.DOC_MACROS_FOR=function(type){
  if(type==="receipt")return [];
  const base=[["{shop}","Магазин"],["{legal}","ИП / юрлицо"],["{city}","Город"],["{address}","Адрес"],["{phone}","Телефон"],["{num}","№ документа"],["{date}","Дата"]];
  const extra={
    warranty:[["{client}","Покупатель"],["{warranty_months}","Срок гарантии, мес."]],
    repair_order:[["{client}","Клиент"],["{device}","Устройство"],["{imei}","IMEI / SN"],["{storage_days}","Дней хранения"],["{warranty_days}","Гарантия, дн."]],
    repair_intake:[["{client}","Клиент"],["{device}","Устройство"],["{imei}","IMEI / SN"],["{storage_days}","Дней хранения"]],
    repair_works:[["{client}","Клиент"],["{device}","Устройство"],["{imei}","IMEI / SN"],["{amount}","Сумма"],["{warranty_days}","Гарантия, дн."],["{warranty_end}","Гарантия до"]],
    buyout:[["{client}","Продавец"],["{device}","Устройство"],["{imei}","IMEI / SN"],["{amount}","Сумма выкупа"]],
    commission:[["{client}","Комитент"],["{device}","Устройство"],["{imei}","IMEI / SN"],["{amount}","К выплате"],["{term_days}","Срок, дн."],["{payout_days}","Выплата, дн."]],
    transfer:[]
  };
  return [...base,...(extra[type]||[])];
};

/* Sequence writes from the same editor so each reads the refreshed settings. */
let pendingSave=Promise.resolve();
App.saveDocFormCfg=function(type,draft){
  const task=pendingSave.then(()=>saveForm(type,draft));
  pendingSave=task.catch(()=>{});
  return task;
};
async function saveForm(type,draft){
  const curDc=Object.assign({},App.settings().docConfig||{});
  const curForms=Object.assign({},curDc.forms||{});
  const meta=App.DOC_FORMS[type];
  if(type==="receipt"){
    const d=Object.assign({},draft);
    const ack=d.ackText,thanks=d.thanks;
    delete d.ackText;delete d.thanks;delete d.forms;
    const nextDc=Object.assign({},curDc,d,{forms:curForms});
    await App.api.update("settings",1,{
      doc_config:nextDc,
      receipt_ack:ack||App.DEFAULTS.receiptAck,
      receipt_footer:thanks||null
    });
  }else{
    const clean=Object.assign({},draft);
    delete clean.forms;
    curForms[type]=clean;
    curDc.forms=curForms;
    await App.api.update("settings",1,{doc_config:curDc});
  }
  await App.api.audit("Шаблон документа изменён",meta?meta.name:type,"");
  await App.reload(["settings"]);
};

/* Отчёт комиссионера в 3 вариантах (Фирменный / Классический / Минимал) */
App.printCommissionReport=function(deal){
  const d=deal||App.demoDocEntity("commission");
  const ctx=shopContext();
  const sale=(d.saleId&&App.byId("sales",d.saleId))||{};
  const u=d.unitId?App.byId("units",d.unitId):null;
  const it=(sale.items||[]).find(i=>u&&i.unitId===u.id)||{};
  const sold=num(it.price)-num(it.disc)||num(d.price)||num(d.amount);
  const fee=Math.max(0,sold-num(d.amount));
  const p=d.person||{};
  const c=d.customerId?App.cust(d.customerId):null;
  const clientName=p.name||(c&&c.name)||"______________________";
  const cfg=App.formCfg("commission");
  const renderFn=(v,cp)=>renderStructuredDoc({
    ctx,
    title:"Отчёт комиссионера о реализации товара",
    docNum:d.num||"",
    docDate:App.dt(new Date().toISOString()),
    cards:[
      {label:"Комитент",title:clientName,sub:(c&&c.phone)||""},
      {label:"Комиссионер",title:ctx.legal,sub:ctx.address},
      {label:"Основание",title:`Договор № ${d.num||"—"} от ${D(d.createdAt)}`,sub:sale.num?`Чек продажи № ${sale.num} от ${D(sale.createdAt)}`:""}
    ],
    kvRows:[
      ["Реализованный товар",d.device||"—"],
      ["IMEI / Серийный №",App.documentCodes(d)||"—"]
    ],
    sections:[{
      heading:"Финансовый расчёт по договору комиссии",
      cols:[["Показатель расчёта"],["Сумма","n"]],
      rows:[
        ["Фактическая цена продажи покупателю",rub2(sold)],
        ["Удержано комиссионное вознаграждение Комиссионера",rub2(fee)],
        ["Подлежит выплате Комитенту",rub2(d.amount)]
      ]
    }],
    totals:{lines:[],bigLabel:"К выплате Комитенту",bigValue:rub2(d.amount)},
    wordsSum:cfg.words!==false?d.amount:null,
    ackText:`Денежные средства по отчёту комиссионера в сумме ${rub2(d.amount)} получил(а) полностью, претензий к расчёту и исполнению договора комиссии не имею.`,
    signatures:[
      [cfg.signLeft||"Комитент",p.name||""],
      [cfg.signRight||"Комиссионер · М.П.",who(d.by||App.me.id)]
    ]
  },{template:v,copies:cp,scale:cfg.scale||100});
  const initVar=cfg.template||"classic";
  App.printHtml(renderFn(initVar,1),{
    docType:"commission",
    renderFn,
    initVariant:initVar,
    initCopies:1,
    printLabel:"Печать отчёта"
  });
};

/* =========================================================================
   5. БАЗОВЫЕ ХЕЛПЕРЫ И ОСТАЛЬНЫЕ ОТЧЁТНЫЕ ПЕЧАТНЫЕ ФОРМЫ (ОБРАТНАЯ СОВМЕСТИМОСТЬ)
   ========================================================================= */
const CSS=`@page{size:A4;margin:12mm 12mm 14mm}*{box-sizing:border-box}body{margin:0;font:10pt/1.4 Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.hd{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #111;padding-bottom:7px;margin-bottom:10px}.hd .sh{font:700 16pt Arial}.sh .logo-svg{display:block;height:.9em;width:auto}.hd .rq{font-size:8pt;color:#555;max-width:360px}
.hd .r{text-align:right}.hd .r b{display:block;font-size:12.5pt}.hd .r span{font-size:9pt;color:#333}
.meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px 18px;margin:8px 0 10px}.meta div{display:flex;gap:6px;border-bottom:1px dotted #ccc;padding:2px 0}.meta span{color:#666;flex:0 0 auto}.meta b{font-weight:600}
table.t{width:100%;border-collapse:collapse;margin:6px 0}table.t th,table.t td{border:1px solid #999;padding:4px 6px;vertical-align:top;text-align:left}table.t th{background:#f0f0f0;font-size:8.5pt}
table.t .n{text-align:right;white-space:nowrap}table.t tr.f td{font-weight:700;background:#fafafa}table.t small{display:block;color:#666;font-size:8pt}
h3{font-size:10.5pt;margin:12px 0 4px}.note{font-size:8.8pt;margin:6px 0;color:#222}.words{margin:4px 0 8px;font-size:9.5pt}
.sg{display:grid;grid-template-columns:repeat(2,1fr);gap:18px 40px;margin-top:26px}.sg div{border-top:1px solid #111;padding-top:3px;font-size:8.5pt;color:#444}
.tot{display:flex;justify-content:flex-end;gap:18px;font-size:11pt;margin:4px 0}.tot b{min-width:120px;text-align:right}
.cut{border-top:1px dashed #888;margin:16px 0}.big{font:700 14pt Arial;margin:4px 0}.muted{color:#666}
@media screen{body{background:#e5e5e5}.page{background:#fff;max-width:210mm;margin:8mm auto;padding:12mm;box-shadow:0 2px 12px rgba(0,0,0,.15)}}`;

function head(title,numTxt,date,pointId){const st=App.settings(),pt=pointId?App.byId("points",pointId):null;
  const rq=[st.legalName,st.inn?"ИНН "+st.inn:"",st.ogrnip?"ОГРНИП "+st.ogrnip:"",[st.city,pt&&pt.address||st.address].filter(Boolean).join(", "),pt&&pt.phone||st.phone].filter(Boolean).join(" · ");
  return `<div class="hd"><div><div class="sh">${App.logo("",esc(st.shopName||"iCase"))}</div><div class="rq">${esc(rq)}</div></div><div class="r"><b>${esc(title)}</b><span>${numTxt?"№ "+esc(numTxt)+" ":""}${date?"от "+esc(date):""}</span></div></div>`}
const meta=rows=>`<div class="meta">${rows.filter(r=>r&&r[1]!==""&&r[1]!=null).map(([k,v])=>`<div><span>${esc(k)}:</span><b>${esc(v)}</b></div>`).join("")}</div>`;
const cell=v=>v&&typeof v==="object"&&"html" in v?v.html:esc(v==null?"":v);
function table(cols,rows,foot){return `<table class="t"><thead><tr>${cols.map(([h,c])=>`<th class="${c||""}">${esc(h)}</th>`).join("")}</tr></thead><tbody>
  ${rows.map(r=>`<tr>${r.map((v,i)=>`<td class="${(cols[i]||[])[1]||""}">${cell(v)}</td>`).join("")}</tr>`).join("")||`<tr><td colspan="${cols.length}" class="muted">Нет строк</td></tr>`}
  ${foot?`<tr class="f">${foot.map((v,i)=>`<td class="${(cols[i]||[])[1]||""}">${cell(v)}</td>`).join("")}</tr>`:""}</tbody></table>`}
const signs=list=>`<div class="sg">${list.map(s=>`<div>${esc(s)}</div>`).join("")}</div>`;
const page=(title,body)=>`<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body><div class="page">${body}</div></body></html>`;
App.docPage=page;App.docHead=head;App.docTable=table;App.docMeta=meta;
const print=(title,body)=>App.printHtml(page(title,body));
const words=v=>App.rubWords?`<div class="words">Сумма прописью: ${esc(App.rubWords(Math.abs(num(v))))}</div>`:"";

/* ---------- возврат (с поддержкой 3 вариантов стиля) ---------- */
ACT.printReturn=id=>{
  const r=App.byId("returns",id);if(!r)return;
  const s=App.byId("sales",r.saleId)||{},c=App.cust(r.customerId)||{};
  const ctx=shopContext(s.pointId),payout=App.moneyDiff(r.amount,r.debtOffset||0);
  const renderFn=(v,cp)=>renderStructuredDoc({
    ctx,
    title:"Акт о возврате товара покупателем",
    docNum:r.num,
    docDate:D(r.createdAt),
    cards:[
      {label:"Магазин",title:ctx.legal,sub:ctx.address},
      {label:"Покупатель",title:c.name||"—",sub:c.phone||""},
      {label:"Основание возврата",title:s.num?`Чек № ${s.num} от ${D(s.createdAt)}`:"—",sub:!payout?"Без выплаты":`Способ возврата: ${App.payLabel(r.method)}`}
    ],
    kvRows:[...(r.debtOffset?[["Списан долг по чеку",rub2(r.debtOffset)]]:[]),["Причина возврата",r.reason||"—"],["Наличие дефекта / брака",r.defect?"Да":"Нет"],...(r.note?[["Комментарий",r.note,true]]:[])],
    sections:[{
      cols:[["№","c"],["Возвращаемый товар"],["Кол-во","n"],["Цена","n"]],
      rows:(r.items||[]).map((i,k)=>{
        const original=i.line!=null&&(s.items||[]).find(line=>line.line===i.line);
        const codes=App.documentCodes(original||i);
        return [k+1,{html:esc(i.name)+(codes?"<small>"+esc(codes)+"</small>":"")},qn(i.qty),rub2(i.price)];
      }),
      foot:["","Возвращено покупателю","",rub2(payout)]
    }],
    wordsSum:payout,
    ackText:!payout?"Покупатель передал товар без денежной выплаты.":`Покупатель передал товар, а Продавец возвратил денежные средства в сумме ${rub2(payout)}. Стороны взаимных претензий не имеют.`,
    signatures:[[payout?"Покупатель (деньги получил)":"Покупатель",c.name||""],["Принял возврат",who(r.by)]]
  },{template:v,copies:cp,scale:100});
  const defT=App.docCfg().template||"brand";
  App.printHtml(renderFn(defT,1),{renderFn,initVariant:defT,initCopies:1});
};

/* ---------- гарантийный талон (всегда в 3 вариантах, работает для любого чека) ---------- */
ACT.printWarranty=id=>{
  const s=App.byId("sales",id);if(!s)return;
  App.printDocForm("warranty",s);
};

/* ---------- документы склада и перемещения (в 3 вариантах) ---------- */
ACT.printStockDoc=id=>{
  const d=App.byId("docs",id);
  if(!d)return App.toast("Сначала сохраните документ (хотя бы как черновик), чтобы распечатать");
  App.printDocForm("transfer",d);
};

/* ---------- X/Z-отчёт смены ---------- */
ACT.printShift=id=>{const sh=id?App.byId("shifts",id):App.openShift();if(!sh)return;const t=App.shiftTotals(sh),pt=App.byId("points",sh.pointId)||{};
  const z=sh.status==="closed";
  print((z?"Z-отчёт ":"X-отчёт ")+sh.num,head(z?"Z-отчёт · закрытие смены":"X-отчёт · без закрытия смены",sh.num,D(sh.openedAt),sh.pointId)
    +meta([["Точка",pt.name||""],["Открыта",App.dtt(sh.openedAt)+" · "+who(sh.openedBy)],["Закрыта",z?App.dtt(sh.closedAt)+" · "+who(sh.closedBy):"смена открыта"],["Чеков продажи",t.count]])
    +table([["Показатель"],["Сумма","n"]],[["Продажи",rub2(t.sales)],["Возвраты",rub2(-t.refunds||0)],["Ремонт (оплаты и предоплаты)",rub2(t.repairs)],...(t.preorders?[["Предоплаты за предзаказы",rub2(t.preorders)]]:[]),...Object.entries(App.PAY).map(([m,l])=>["  в т.ч. "+l,rub2(t.byPay[m]||0)])])
    +`<h3>Наличные</h3>`+table([["Показатель"],["Сумма","n"]],[["На начало смены",rub2(sh.openCash)],["Внесения",rub2(t.cashin)],["Изъятия",rub2(-t.cashout||0)],["Должно быть в кассе",rub2(t.expectedCash)],
      ...(z?[["Пересчитано",rub2(sh.countedCash)],["Расхождение",rub2(sh.diff)]]:[])])
    +(sh.closeNote?`<p class="note">Комментарий: ${esc(sh.closeNote)}</p>`:"")+signs(["Кассир: подпись / ФИО","Проверил: подпись / ФИО"]))};

/* ---------- приходный / расходный кассовый ордер ---------- */
ACT.printFinOp=id=>{const o=S.finops.find(x=>x.id===id);if(!o)return;const acc=S.finaccounts.find(a=>a.id===o.accountId)||{},to=S.finaccounts.find(a=>a.id===o.toAccountId)||{},cat=S.fincats.find(c=>c.id===o.catId)||{};
  const title=o.kind==="in"?"Приходный ордер":o.kind==="out"?"Расходный ордер":"Внутреннее перемещение денег";
  const one=()=>head(title,o.num,D(o.date))
    +meta([[o.kind==="in"?"Принято от":"Выдано",o.payee?who(o.payee):o.counterparty||""],["Основание",cat.name||(o.debtId?"Оплата долга":"")],[o.kind==="transfer"?"Откуда":"Счёт",acc.name||""],["Куда",o.kind==="transfer"?to.name||"":""],["Комментарий",o.note],["Оформил",who(o.by)]])
    +`<div class="big">Сумма: ${esc(rub2(o.amount))}</div>`+words(o.amount)+(o.cancelledAt?`<p class="note"><b>Операция отменена ${esc(App.dtt(o.cancelledAt))}</b></p>`:"")
    +signs(o.kind==="out"?["Выдал: подпись / ФИО","Получил: подпись / ФИО"]:o.kind==="in"?["Принял: подпись / ФИО","Сдал: подпись / ФИО"]:["Сдал","Принял"]);
  print(title+" "+o.num,one()+`<div class="cut"></div>`+one())};

/* ---------- акт сверки по долгу ---------- */
ACT.printDebt=id=>{const d=S.debts.find(x=>x.id===id);if(!d)return;const ops=S.finops.filter(o=>o.debtId===id&&!o.cancelledAt).sort((a,b)=>String(a.date).localeCompare(b.date));
  const left=App.debtLeft(d),inc=d.direction==="in";
  let bal=num(d.amount);const rows=[[D(d.createdAt),"Долг "+(d.note?"· "+d.note:""),rub2(d.amount),"",rub2(bal)]];
  ops.forEach(o=>{bal-=num(o.amount);rows.push([D(o.date),"Оплата "+o.num+(o.note?" · "+o.note:""),"",rub2(o.amount),rub2(bal)])});
  if(d.status==="cancelled")rows.push([d.closedAt?D(d.closedAt):"—","Отмена долга",rub2(-bal),"",rub2(0)]);
  print("Акт сверки "+d.num,head("Акт сверки взаиморасчётов",d.num,App.dt(new Date().toISOString()))
    +meta([["Контрагент",d.counterparty],["Кто должен",inc?"контрагент — нам":"мы — контрагенту"],["Срок оплаты",d.dueDate?D(d.dueDate):"не указан"],["Статус",d.status==="closed"?"погашен":d.status==="cancelled"?"отменён":"не погашен"]])
    +table([["Дата"],["Операция"],["Начислено","n"],["Оплачено","n"],["Остаток","n"]],rows,["","Итого",rub2(d.status==="cancelled"?App.debtPaid(d):d.amount),rub2(App.debtPaid(d)),rub2(left)])
    +`<p class="note">По состоянию на ${esc(App.dt(new Date().toISOString()))} задолженность ${inc?esc(d.counterparty)+" перед "+esc(App.settings().shopName||"нами"):esc(App.settings().shopName||"нашей")+" перед "+esc(d.counterparty)} составляет <b>${esc(rub2(left))}</b>.</p>`+words(left)
    +signs(["От "+(App.settings().shopName||"магазина")+": подпись / ФИО","От контрагента: подпись / ФИО"]))};

/* ---------- заказ с сайта ---------- */
ACT.printSO=id=>{const o=S.siteorders.find(x=>x.id===id);if(!o)return;
  print("Заказ "+o.num,head("Заказ с сайта",o.num,D(o.createdAt))
    +meta([["Покупатель",o.name],["Телефон",o.phone],["Email",o.email],["Доставка",o.delivery],["Адрес",o.address],["Оплата",(o.payment||"")+(o.paid?" · оплачен":" · не оплачен")],["Комментарий",o.note]])
    +table([["№"],["Товар"],["Артикул"],["Откуда взять"],["Кол-во","n"],["Цена","n"],["Сумма","n"]],(o.items||[]).map((i,k)=>[k+1,i.name,i.sku,(i.from||[]).map(f=>f.unit?(()=>{const u=App.byId("units",f.unit);return u?App.documentCodes(u):""})():App.whName(f.wh)+(f.qty>1?" ×"+f.qty:"")).filter(Boolean).join(", ")||App.documentCodes(i)||"—",qn(i.qty),rub2(i.price),rub2(num(i.qty)*num(i.price))]),["","Итого","","","","",rub2(o.total)])
    +words(o.total)+signs(["Собрал: подпись / ФИО","Заказ получил, претензий нет: подпись покупателя"]))};

/* ---------- карточка клиента ---------- */
ACT.printClient=id=>{const c=App.cust(id);if(!c)return;const sales=App.sortDesc(S.sales.filter(s=>s.customerId===id)),reps=App.sortDesc(S.repairs.filter(r=>r.customerId===id));
  const sum=sales.reduce((a,s)=>a+num(s.total),0);
  print("Клиент "+c.name,head("Карточка клиента","",App.dt(new Date().toISOString()))
    +meta([["Клиент",c.name],["Телефон",c.phone],["Email",c.email],["Скидка",num(c.discount)?num(c.discount)+"%":""],["Покупок",sales.length+" на "+rub2(sum)],["Ремонтов",reps.length]])
    +`<h3>Покупки</h3>`+table([["Дата"],["Чек"],["Товары"],["Сумма","n"]],sales.map(s=>[D(s.createdAt),s.num,(s.items||[]).map(i=>i.name+(i.qty>1?" ×"+i.qty:"")).join(", "),rub2(s.total)]),["","","Итого",rub2(sum)])
    +(reps.length?`<h3>Ремонты</h3>`+table([["Дата"],["Квитанция"],["Устройство"],["Статус"],["Сумма","n"]],reps.map(r=>[D(r.createdAt),r.num,r.device,(App.RS[r.status]||{}).label||r.status,rub2(App.repairTotal(r))])):""))};

/* ---------- расчётный лист ---------- */
ACT.printPayslip=id=>{const s=App.byId("staff",id);if(!s||!App.payCalc)return;const m=App.ui.payM,c=App.payCalc(s,m),r=c.r;
  const pays=c.pays;
  print("Расчётный лист "+s.fullName,head("Расчётный лист","",m.split("-").reverse().join("."))
    +meta([["Сотрудник",s.fullName],["Месяц",m.split("-").reverse().join(".")],["Смен",c.shifts],["Продаж",c.nSales+" на "+rub2(c.rev)],["Выданных ремонтов",c.nRep+(c.nRep?", работы "+rub2(c.works):"")]])
    +table([["Начисление"],["Расчёт"],["Сумма","n"]],[["Оклад","за месяц",rub2(c.parts.base)],["За смены",c.shifts+" × "+rub2(r.perShift),rub2(c.parts.shifts)],["% от продаж",num(r.pctSales)+"% от "+rub2(c.rev),rub2(c.parts.sales)],
      ["% от прибыли",num(r.pctProfit)+"% от "+rub2(Math.max(0,c.profit)),rub2(c.parts.profit)],["% от работ",num(r.pctWorks)+"% от "+rub2(c.works),rub2(c.parts.works)]].filter(x=>x[2]!==rub2(0)),["Начислено","",rub2(c.total)])
    +(pays.length?`<h3>Выплаты</h3>`+table([["Дата"],["Документ"],["Сумма","n"]],pays.map(o=>[D(o.date),o.num,rub2(o.amount)]),["","Выплачено",rub2(c.paid)]):"")
    +`<div class="tot"><span>${c.left>=0?"К выплате":"Переплата"}</span><b>${rub2(Math.abs(c.left))}</b></div>`+signs(["Ознакомлен: подпись сотрудника","Руководитель: подпись"]))};

/* ---------- прайс работ ---------- */
ACT.printServices=()=>{const list=S.services.filter(s=>s.active!==false).sort((a,b)=>String(a.group||a.grp||"").localeCompare(String(b.group||b.grp||""))||String(a.name).localeCompare(b.name));
  const groups={};list.forEach(s=>{const g=s.group||s.grp||"Услуги";(groups[g]=groups[g]||[]).push(s)});
  print("Прайс работ",head("Прайс-лист на работы и услуги","",App.dt(new Date().toISOString()))
    +Object.entries(groups).map(([g,l])=>`<h3>${esc(g)}</h3>`+table([["Работа"],["Цена","n"]],l.map(s=>[s.name,num(s.price)?"от "+rub2(s.price):"бесплатно"]))).join("")
    +`<p class="note">Окончательная стоимость определяется после диагностики и согласовывается с клиентом. Цены указаны без стоимости запчастей, если не оговорено иное.</p>`)};

/* ---------- остатки склада ---------- */
ACT.printWh=id=>{const w=App.byId("warehouses",id);if(!w)return;const cost=App.can("cost");
  const ps=S.products.filter(p=>App.qtyIn(p,id)>0).sort((a,b)=>App.catName(a).localeCompare(App.catName(b))||String(a.name).localeCompare(b.name));
  const sq=ps.reduce((a,p)=>a+App.qtyIn(p,id),0),sc=ps.reduce((a,p)=>a+App.qtyIn(p,id)*num(p.cost),0),sp=ps.reduce((a,p)=>a+App.qtyIn(p,id)*num(p.price),0);
  print("Остатки "+w.name,head("Остатки на складе","",App.dtt(new Date().toISOString()))+meta([["Склад",w.name],["Позиций",ps.length],["Штук",sq]])
    +table([["№"],["Товар"],["Категория"],["Артикул"],["Кол-во","n"],...(cost?[["Закупка","n"]]:[]),["Цена","n"],["Факт","n"]],
      ps.map((p,k)=>{const units=p.trackSerial&&App.unitsOf?App.unitsOf(p.id,{wh:id}).map(App.unitCode):[];return [k+1,{html:esc(p.name)+(units.length?`<small>${esc(units.join(", "))}</small>`:"")},App.catName(p),p.sku||p.barcode||"",qn(App.qtyIn(p,id)),...(cost?[rub2(p.cost)]:[]),rub2(p.price),""]}),
      ["","Итого","","",qn(sq),...(cost?[rub2(sc)]:[]),rub2(sp),""])+signs(["Остатки проверил: подпись / ФИО","Дата проверки"]))};

/* ---------- таблица отчёта / экрана ---------- */
App.printTable=function(title,tableEl,extra){if(!tableEl)return App.toast("Нет таблицы для печати");
  const t=tableEl.cloneNode(true);t.className="t";t.querySelectorAll("button,input,select").forEach(e=>{const s=document.createElement("span");s.textContent=e.value!=null&&e.tagName!=="BUTTON"?e.value:e.textContent;e.replaceWith(s)});
  print(title,head(title,"",App.dtt(new Date().toISOString()))+(extra||"")+t.outerHTML)};
function svgInline(sv){const c=sv.cloneNode(true),src=[sv,...sv.querySelectorAll("*")],dst=[c,...c.querySelectorAll("*")];
  src.forEach((e,i)=>{const cs=getComputedStyle(e),d=dst[i];["fill","stroke","stroke-width","opacity","font-size","font-weight","stroke-dasharray"].forEach(k=>{const v=cs.getPropertyValue(k);if(v)d.style.setProperty(k,v)})});
  c.setAttribute("width","100%");c.style.maxHeight="90mm";return c.outerHTML}
ACT.printView=()=>{let v=document.getElementById("view");if(!v)return;const title=App.TITLES[App.ui.view]||"Отчёт";
  // На телефоне вместо полных строк чеков показаны краткие карточки.
  if(App.ui.view==="sales"&&v.querySelector("#saleTotals")){
    v=document.createElement("div");
    v.innerHTML=App.VIEWS.sales.render({forPrint:true});
  }
  const tiles=[...v.querySelectorAll(".tile")].slice(0,12).map(t=>{const a=t.querySelector("span"),b=t.querySelector("b");return a&&b?[a.textContent.trim(),b.textContent.trim()]:null}).filter(Boolean);
  const tabs=[...v.querySelectorAll(".tab.on,.chip.on,.seg .on")].map(e=>e.textContent.trim()).filter(Boolean).join(" · ");
  const tbls=[...v.querySelectorAll("table")].map(t=>{const c=t.cloneNode(true);c.className="t";
    c.querySelectorAll(".row-ops,.row-tools").forEach(e=>e.remove());
    c.querySelectorAll("button,input,select").forEach(e=>{const s=document.createElement("span");s.textContent=e.tagName==="BUTTON"?e.textContent:e.value;e.replaceWith(s)});
    const h=t.closest("section")&&t.closest("section").querySelector("h2");return (h?`<h3>${esc(h.textContent.trim())}</h3>`:"")+c.outerHTML}).join("");
  const svgs=tbls?"":[...v.querySelectorAll("section.card")].slice(0,8).map(s=>{const h=s.querySelector("h2");const sv=s.querySelector("svg");return (h?`<h3>${esc(h.textContent.trim())}</h3>`:"")+(sv?svgInline(sv):`<div class="note" style="white-space:pre-line">${esc((h?s.innerText.replace(h.innerText,""):s.innerText).replace(/\n{2,}/g,"\n").trim().slice(0,1500))}</div>`)}).join("");
  print(title,head(title,"",App.dtt(new Date().toISOString()))+(tabs?meta([["Раздел",tabs]]):"")+(tiles.length?meta(tiles):"")+(tbls||svgs||'<p class="muted">Нет данных для печати</p>'))};
})();
