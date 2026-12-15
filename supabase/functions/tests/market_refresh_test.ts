import { combine, product, type SourceState } from "../market-refresh/model.ts";
import { collectSource, hiDetail, hiPage, makeRead, miniPage, SOURCES, telegramPage, wooRows } from "../market-refresh/sources.ts";
import { refresh } from "../market-refresh/handler.ts";

const now=Date.now(),stamp=new Date(now).toISOString();
const title="Apple iPhone 17 Pro 256GB Cosmic Orange SIM+eSIM";
const check=(condition:unknown,message:string)=>{if(!condition)throw Error(message); console.log("ok",message);};
const reply=(text:string,headers?:Record<string,string>)=>Promise.resolve({text,headers:new Headers(headers)});
const upgrade='<div data-cvg="{&quot;uri&quot;:&quot;katalog/iphone/&quot;,&quot;title&quot;:&quot;'+title+
  '&quot;,&quot;price&quot;:125000,&quot;avail&quot;:1,&quot;town&quot;:1,&quot;ask&quot;:0}"></div>';
const hi='/catalog/iphone/';
const hiSample='<div data-product-id="777"><div class="item-title"><a href="'+hi+
  'orange/">iPhone 17 Pro 256GB Cosmic Orange</a></div><div class="price_matrix_wrapper strike_block">'+
  '<div class="price" data-currency="RUB" data-value="155000"></div></div><div class="price_matrix_wrapper">'+
  '<span class="price" data-currency="RUB" data-value="140000"></span></div><div class="item-stock">В наличии</div></div>';
const telegram=(id:number,html:string,at=stamp)=>'<div class="tgme_widget_message" data-post="GStore52/'+id+
  '"><div class="tgme_widget_message_text">'+html+'</div><time datetime="'+at+'"></time></div>';
const wooPrices={price:"13499000",currency_code:"RUB",currency_minor_unit:2};

check(product(title,125_000,true,stamp)?.eligible,"новый смартфон с подтверждённой SIM и цветом");
check(product("iPhone 17 Pro 256GB Белый nanoSIM + eSIM",125_000,true,stamp)?.variant==="SIM+eSIM","nanoSIM не смешивается с eSIM");
check(product("iPhone 17 Pro 256GB Белый nanoSIM + eSIM",125_000,true,stamp)?.color==="Белый","распознаётся кириллица");
check(product("iPhone 18 Pro 256Gb GlacierSim+eSim",124_990,true,stamp)?.variant==="SIM+eSIM"&&
  product("iPhone 18 Pro 256Gb GlacierSim+eSim",124_990,true,stamp)?.color==="Голубой","слитное написание цвета и SIM разбирается корректно");
check(product("iPhone 18 Pro 256Gb Birgundy Sim+eSim",127_990,true,stamp)?.color==="Бордовый","опечатка Birgundy нормализуется в Бордовый");
check(product("Samsung S26 Ultra 12/256Gb Black",85_990,true,stamp)?.model==="Samsung Galaxy S26 Ultra","Samsung без слова Galaxy нормализуется единообразно");
check(product("Samsung Galaxy Z Fold7 1 ТБ Серый",165_000,true,stamp)?.model==="Samsung Galaxy Z Fold7","нормализуется Galaxy Z Fold");
for(const prefix of ["Чехол для ","Б/у ","Предзаказ ","Под заказ "])check(!product(prefix+title,75_000,true,stamp),"не смешивается "+prefix.trim());
check(product(title,110000,true,stamp,"только за наличные")?.eligible===false,"наличные как условие исключаются из минимума");
for(const terms of [
  "Скидка при покупке комплекта аксессуаров",
  "Цена при покупке комбо-набора: чехол и стекло",
  "Только с комплектом", "Обязательная покупка аксессуаров",
  "Скидка на телефон при покупке iPack PRO", "Цена со скидкой только с iPack PRO",
  "With an accessory bundle",
]) check(product(title,110000,true,stamp,terms)?.eligible===false,"цена с обязательными допами не участвует: "+terms);
check(product(title+" — при покупке комплекта аксессуаров",110000,true,stamp)?.eligible===false,
  "условие в названии тоже исключает цену");
for(const terms of ["Чехол в подарок", "Кабель в комплекте", "Дополнительный комплект аксессуаров по желанию", "Опционально: iPack PRO за 7 950 ₽"])
  check(product(title,125000,true,stamp,terms)?.eligible===true,"не исключаем необязательные дополнения: "+terms);
const bundle=product(title,110000,true,stamp,"при покупке комплекта аксессуаров")!;
const ordinary=product(title,125000,true,stamp)!;
const merged=combine([{id:"a",name:"A",status:"ok",checkedAt:stamp,error:null,rows:[bundle,ordinary]}],now);
check(merged[0].offers[0].price===125000&&merged[0].offers[0].eligible,"акция с комплектом не вытесняет обычную цену магазина");
check(product("iPhone 17 Pro 256GB Cosmic Orange",100000,true,stamp)?.eligible===false,"неизвестную SIM не угадываем");

const ww=wooRows([
  {id:1,type:"variable",name:title,prices:wooPrices,is_in_stock:true},
  {id:2,type:"simple",name:title,prices:{...wooPrices,currency_code:"USD"},is_in_stock:true},
  {id:3,type:"variation",name:"iPhone 17 Pro 256 GB",variation:"Цвет: Cosmic Orange, Версия: SIM+eSIM",prices:wooPrices,is_in_stock:true},
  {id:4,type:"simple",name:title,prices:{...wooPrices,price_range:{minimum:"1"}},is_in_stock:true},
],stamp);
check(ww.length===1&&ww[0].price===134990&&ww[0].eligible,"WooCommerce: только точный вариант в рублях, включая копейки");
const woo=await collectSource(SOURCES[0],async(path)=>reply(path.includes("type=variation")?
  JSON.stringify([{id:2,type:"variation",parent:1,name:title,prices:wooPrices,is_in_stock:true}]):JSON.stringify([{id:1,type:"variable",name:title,variations:[{id:2}]}])),stamp);
check(woo.length===1&&woo[0].variant==="SIM+eSIM","WooCommerce: платформа отдаёт варианты отдельным ответом");

const upgradeMulti='<div data-cvg="{&quot;uri&quot;:&quot;katalog/iphone-multi/&quot;,&quot;title&quot;:&quot;'+title+
  '&quot;,&quot;price&quot;:124000,&quot;avail&quot;:1,&quot;town&quot;:2,&quot;ask&quot;:0}"></div>';
const m=miniPage(upgrade+upgradeMulti+'<a href="?page=2">2</a><a href="https://else.test/katalog/smartfonyi/apple/?page=99">wrong</a>',stamp);
check(m.rows.length===2&&m.rows[1].inStock&&m.rows[1].eligible&&m.pages===2,"Апгрейд: остаток в городе 2+ штук считается в наличии");
let rejected=false;
try{await collectSource(SOURCES[1],()=>reply(upgrade+'<a href="?page=2">2</a>'),stamp);}catch{rejected=true;}
check(rejected,"повтор страницы не выдаётся за полный свежий каталог");

const h=hiPage(hiSample,stamp,hi).rows[0];
check(h.offer.price===140000&&!h.offer.eligible,"Hi Store: берётся действующая цена, SIM без карточки не подтверждена");
const detail='<div class="product-info"><meta itemprop="name" content="'+title+'"><meta itemprop="url" content="'+h.url+
  '"><div class="typesim"><div class="product-offer-options__card active" title="SIM + eSIM"></div></div>'+
  '<div itemprop="offers"><meta itemprop="price" content="141000"><meta itemprop="priceCurrency" content="RUB">'+
  '<link itemprop="availability" href="https://schema.org/InStock"></div></div>';
check(hiDetail(detail,stamp,h.url,h.offer).eligible&&hiDetail(detail,stamp,h.url,h.offer).price===141000,"Hi Store: SIM и цена уточняются только для совпавшей карточки");
const largeDetail='<div class="product-info-headnote__toolbar"></div>'+detail.replace('class="product-info"','class="product-info noffer"')
  .replace('<div itemprop="offers">','<div>'+'Подробное описание '.repeat(7000)+'</div><div itemprop="offers">');
check(hiDetail(largeDetail,stamp,h.url,h.offer).eligible&&hiDetail(largeDetail,stamp,"/catalog/iphone/other/",h.offer)===h.offer,
  "Hi Store: SIM в длинной карточке только по её собственному адресу");
const hNew=hiPage('<div data-product-id="19"><a class="ui-product-card__title" href="/catalog/iphone/test/">'+title+
  '</a><div class="ui-product-card__old-price">188 099 ₽</div><div class="ui-product-card__current-price">'+
  '<span class="price_value">128 990</span><span class="price_currency">₽</span></div>'+
  '<div class="ui-product-card__availability--in-stock">В наличии</div></div>',stamp,hi).rows[0];
check(hNew.offer.price===128990&&hNew.offer.eligible,"Hi Store: новая разметка каталога читает текущую цену и наличие");

const card=(id:number,path:string,stock=true,extra="")=>
  '<article class="ui-product-card" data-product-id="'+id+'">'+extra+
  '<a class="ui-product-card__title" href="'+path+id+'/">'+(path===hi?title:'Samsung Galaxy A37 8/128GB Black')+'</a>'+
  '<div class="ui-product-card__old-price">199 000 ₽</div>'+
  '<div class="ui-product-card__current-price"><span class="price_value">123 990</span><span class="price_currency">₽</span></div>'+
  (stock?'<div class="ui-product-card__availability--in-stock"><span>В наличии</span></div>':'')+'</article>';
const promo='<div class="stickers">'+'<span>Подарок</span>'.repeat(1300)+'</div>';
const extended=hiPage(card(1,hi,true,promo)+'<article data-product-id="2"><a class="ui-product-card__title" href="'+hi+
  '2/">'+title+'</a></article>'+card(3,hi,false),stamp,hi);
check(extended.rows.length===2&&extended.rows[0].url===hi+"1/"&&extended.rows[0].offer.eligible&&
  extended.rows[0].offer.price===123990&&!extended.rows[1].offer.inStock,"Hi Store: длинная карточка, нет переноса цены между товарами");
const pagedHi=await collectSource(SOURCES[2],path=>{
  const page=Number(path.split("=")[1]||1);
  if(!path.startsWith(hi))return reply(card(9,"/catalog/samsung/smartfoni/"));
  return reply(card(page,hi,page!==2)+'<a href="?PAGEN_1=8">8</a>');
},stamp);
check(pagedHi.length===9&&pagedHi.filter(o=>o.inStock).length===8,"Hi Store: все 8 страниц и Samsung даже после страницы без остатков");
let repeated=false;
try{await collectSource(SOURCES[2],()=>reply(card(1,hi)+'<a href="?PAGEN_1=2">2</a>'),stamp);}catch{repeated=true;}
check(repeated,"Hi Store: повтор каталога не заменяет успешный срез");

let requests=0;
const shortBudget=await collectSource(SOURCES[2],path=>{
  requests++;
  return reply(path===hi?hiSample:card(4,"/catalog/samsung/smartfoni/"));
},stamp,100);
check(requests===2&&shortBudget.length===2&&!shortBudget[0].eligible,"Hi Store: уточнение SIM пропускается при исчерпании времени");
let noPrices=false;
try{await collectSource(SOURCES[2],path=>reply(path===hi?card(1,hi):
  card(4,"/catalog/samsung/smartfoni/").replace("price_value","unknown")),stamp);}catch{noPrices=true;}
check(noPrices,"Hi Store: пропавшие цены целой линейки не считаются успешным сбором");

const tri=product("Samsung Galaxy Z TriFold 16/1Tb Crafted Black",220000,true,stamp);
check(tri?.model==="Samsung Galaxy Z TriFold"&&tri.memory==="1TB"&&tri.variant==="16 ГБ ОЗУ","Samsung Galaxy Z TriFold с раздельной памятью");
check(product("Samsung Galaxy A37 8/128Gb Black",35000,true,stamp)?.variant==="8 ГБ ОЗУ","ОЗУ не теряется при суффиксе Gb");
const tg=telegram(9,"В наличии<br>"+title+" — 123 000 ₽")+telegram(8,"Б/у<br>"+title+" — 78 000 ₽");
check(telegramPage(tg).get(9)?.[0].eligible===true&&telegramPage(tg).get(8)?.length===0,"GStore52: подтверждённый новый товар, без б/у");
const tgMulti=telegram(15,
  "iPhone 18 Pro 256Gb GlacierSim+eSim - 124990₽<br>iPhone 18 Pro 256Gb Silver Sim+eSim - 124990₽<br>iPhone 18 Pro 256Gb Birgundy Sim+eSim - 127990₽");
check(telegramPage(tgMulti).get(15)?.length===3&&telegramPage(tgMulti).get(15)!.every(o=>o.inStock&&o.eligible),
  "GStore52: многострочный розничный прайс распознаётся без заголовка «В наличии»");
const tgBundle=telegram(12,"В наличии<br>Цены при покупке комплекта аксессуаров<br>"+title+" — 110 000 ₽");
check(telegramPage(tgBundle).get(12)?.[0].eligible===false,"условие из заголовка поста применяется к строке прайса");
const tgOld=telegram(10,"В наличии<br>"+title+" — 110 000 ₽", new Date(now-48*3600000).toISOString());
const tgRow=telegramPage(tgOld).get(10)![0];
check(tgRow.checkedAt!==stamp,"Telegram: прочтение страницы не делает старый пост свежим");
let touched=false;
try{await makeRead(SOURCES[0],(()=>{touched=true;throw Error("unexpected");}) as typeof fetch)("https://else.test/");}catch{/* expected */}
check(!touched,"сборщик не запрашивает внешние перенаправления и произвольные домены");
let extRedirectBlocked=false;
try{
  await makeRead(SOURCES[0],(()=>Promise.resolve(new Response(null,{status:302,headers:{location:"https://evil.test/x"}}))) as typeof fetch)("/test");
}catch{extRedirectBlocked=true;}
check(extRedirectBlocked,"внешнее перенаправление отклоняется без перехода");
const sameOriginReply=await makeRead(SOURCES[0],((u:URL)=>Promise.resolve(
  u.pathname==="/old"?new Response(null,{status:301,headers:{location:"/new"}}):new Response("ok",{status:200})
)) as typeof fetch)("/old");
check(sameOriginReply.text==="ok","внутреннее перенаправление в пределах домена источника поддерживается");

const oldRow=product(title,73000,true,stamp)!;
const previous:SourceState[]=[{id:"iphoriya",name:"iPhoriya",status:"ok",checkedAt:stamp,error:null,rows:[oldRow]}];
const runs:[string,Record<string,unknown>|undefined][]=[];
let allowed=false,busy=false;
const invoke=()=>refresh(new Request("https://crm.test/market-refresh",{method:"POST"}),{
  allowed:()=>Promise.resolve(allowed), now:()=>now,uuid:()=>"test-run",
  rpc:(name,args)=>{runs.push([name,args]);return Promise.resolve(name==="market_collect_begin"?busy?null:previous:true);},
  reader:s=>async path=>{
    if(s.id==="iphoriya")throw Error("Источник ответил HTTP 403");
    if(s.id==="upgrade")return reply(upgrade);
    if(s.id==="gstore52"&&!path.includes("before="))return reply(tg);
    throw Error("Источник недоступен");
  },
});
check((await invoke()).status===403&&runs.length===0,"вызов без роли не обращается к источникам и не занимает блокировку");
allowed=true;busy=true;
check((await(await invoke()).json()).busy===true&&runs.length===1,"повторный запуск не начинает второй сбор");
busy=false;
const response=await(await invoke()).json();
const params=runs.at(-1)![1]!;
const variant=(params.p_variants as ReturnType<typeof combine>)[0];
check(response.updated===1&&response.failed===3,"один источник успешно обновляется независимо от сбоев остальных");
check(variant.offers.some(o=>o.shop==="iPhoriya"&&o.price===73000&&!o.eligible)&&
      variant.offers.some(o=>o.shop==="Апгрейд Дзержинск"&&o.price===125000&&o.eligible),
      "прошлый прайс сохраняется, но не попадает в свежий минимум");

const groups=combine([50_000,129_000,132_000].map((price,j)=>({
 id:String(j),name:String(j),status:"ok",checkedAt:stamp,error:null,rows:[product(title,price,true,stamp)!]
})),now);
check(groups[0].offers.filter(o=>o.eligible).length===2,"явный ценовой выброс отмечается отдельно");

let unblock:()=>void=()=>{};
const gate=new Promise<void>(resolve=>{unblock=resolve;});
let task:Promise<unknown>|undefined, finished=false;
const cronResponse=await refresh(new Request("https://crm.test/market-refresh",{method:"POST"}),{
  allowed:()=>Promise.resolve("cron"),
  rpc:(name)=>{
    if(name==="market_collect_begin")return Promise.resolve([]);
    finished=true;
    return Promise.resolve(true);
  },
  reader:()=>async()=>{await gate;throw Error("Источник недоступен");},
  defer:work=>{task=work;},
});
check(cronResponse.status===202&&!finished&&!!task,"плановый запрос освобождает HTTP-очередь до окончания обхода");
unblock();
await task;
check(finished,"плановый сбор сохраняет результат после HTTP-ответа");
