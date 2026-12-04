import { combine, product, type SourceState } from "../market-refresh/model.ts";
import { collectSource, hiDetail, hiPage, makeRead, miniPage, SOURCES, telegramPage, wooRows } from "../market-refresh/sources.ts";
import { refresh } from "../market-refresh/handler.ts";
import { publicAddress, publicIPv4, publicStoreFetch, storeURL } from "../market-refresh/public-store.ts";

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
check(product("Samsung Galaxy Z Fold7 1 ТБ Серый",165_000,true,stamp)?.model==="Samsung Galaxy Z Fold7","нормализуется Galaxy Z Fold");
for(const prefix of ["Чехол для ","Б/у ","Предзаказ ","Под заказ "])check(!product(prefix+title,75_000,true,stamp),"не смешивается "+prefix.trim());
check(product(title,110000,true,stamp,"только за наличные")?.eligible===false,"наличные как условие исключаются из минимума");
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

const m=miniPage(upgrade+'<a href="?page=2">2</a><a href="https://else.test/katalog/smartfonyi/apple/?page=99">wrong</a>',stamp);
check(m.rows.length===1&&m.rows[0].price===125000&&m.pages===2,"Апгрейд: данные карточки и только своя пагинация");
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
const hNew=hiPage('<div data-product-id="19"><a class="ui-product-card__title" href="/catalog/iphone/test/">'+title+
  '</a><div class="ui-product-card__old-price">188 099 ₽</div><div class="ui-product-card__current-price">'+
  '<span class="price_value">128 990</span><span class="price_currency">₽</span></div>'+
  '<div class="ui-product-card__availability--in-stock">В наличии</div></div>',stamp,hi).rows[0];
check(hNew.offer.price===128990&&hNew.offer.eligible,"Hi Store: новая разметка каталога читает текущую цену и наличие");

const tg=telegram(9,"В наличии<br>"+title+" — 123 000 ₽")+telegram(8,"Б/у<br>"+title+" — 78 000 ₽");
check(telegramPage(tg).get(9)?.[0].eligible===true&&telegramPage(tg).get(8)?.length===0,"GStore52: подтверждённый новый товар, без б/у");
const tgOld=telegram(10,"В наличии<br>"+title+" — 110 000 ₽", new Date(now-48*3600000).toISOString());
const tgRow=telegramPage(tgOld).get(10)![0];
check(tgRow.checkedAt!==stamp,"Telegram: прочтение страницы не делает старый пост свежим");
let touched=false;
try{await makeRead(SOURCES[0],(()=>{touched=true;throw Error("unexpected");}) as typeof fetch)("https://else.test/");}catch{/* expected */}
check(!touched,"сборщик не запрашивает внешние перенаправления и произвольные домены");

const custom={id:"custom-test",name:"Тестовый магазин",origin:"https://phones-shop.ru",kind:"woo-store"} as const;
const customPaths:string[]=[];
const customRows=await collectSource(custom,path=>{
  customPaths.push(path);
  return reply(JSON.stringify([{id:19,type:"simple",name:title,prices:wooPrices,is_in_stock:true}]));
},stamp);
check(customRows.length===1&&customRows[0].eligible&&customPaths.length===2&&
  customPaths.some(p=>p.includes("search=iPhone"))&&customPaths.some(p=>p.includes("search=Galaxy")),
  "новый магазин читается по открытым каталогам без привязки к категории iPhoriya");
check(publicIPv4("1.1.1.1")&&["127.0.0.1","10.0.0.1","169.254.169.254","192.168.2.4","100.64.0.1","224.0.0.1",
  "198.18.0.1","192.0.2.1","0.0.0.0","::ffff:127.0.0.1","0177.0.0.1"].every(ip=>!publicIPv4(ip)),"служебные, локальные и нестандартные адреса закрыты");
let dnsRejected=false;
try{await publicAddress("phones-shop.ru",()=>Promise.resolve(["1.1.1.1","172.16.0.1"]));}catch{dnsRejected=true;}
check(dnsRejected&&await publicAddress("phones-shop.ru",()=>Promise.resolve(["1.1.1.1"]))==="1.1.1.1","DNS с приватным адресом не допускается");
for(const origin of ["https://2130706433","https://x.local","https://localhost","https://user@phones-shop.ru","https://[::1]","https://phones-shop.ru:8443"]){
  let blocked=false;try{storeURL(origin);}catch{blocked=true;}
  check(blocked,"блокируется неверный адрес "+origin);
}
let pathRejected=false;
try{await publicStoreFetch(custom.origin)("https://phones-shop.ru/wp-admin/");}catch{pathRejected=true;}
check(pathRejected,"за пределами публичного каталога пользовательский магазин не запрашивается");

const oldRow=product(title,73000,true,stamp)!;
const previous:SourceState[]=[{id:"iphoriya",name:"iPhoriya",status:"ok",checkedAt:stamp,error:null,rows:[oldRow]}];
const seed={sources:previous,competitors:SOURCES.map(source=>({...source,kind:"builtin"}))};
const runs:[string,Record<string,unknown>|undefined][]=[];
let allowed=false,busy=false;
const invoke=()=>refresh(new Request("https://crm.test/market-refresh",{method:"POST"}),{
  allowed:()=>Promise.resolve(allowed), now:()=>now,uuid:()=>"test-run",
  rpc:(name,args)=>{runs.push([name,args]);return Promise.resolve(name==="market_collect_begin"?busy?null:seed:true);},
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
    if(name==="market_collect_begin")return Promise.resolve({...seed,sources:[]});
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

const messages:string[]=[],steps:[string,Record<string,unknown>|undefined][]=[];
const failing=await refresh(new Request("https://crm.test/market-refresh",{method:"POST"}),{
  allowed:()=>Promise.resolve(true),now:()=>now,uuid:()=>"failed-run",log:m=>messages.push(m),
  reader:()=>()=>Promise.reject(Error("Источник недоступен")),
  rpc:(name,args)=>{
    steps.push([name,args]);
    if(name==="market_collect_begin")return Promise.resolve({...seed,sources:[]});
    if(name==="market_collect_finish")return Promise.reject(Object.assign(Error("private payload"),{code:"PGRST202"}));
    return Promise.resolve(true);
  },
});
check(failing.status===500&&(await failing.json()).error==="Не удалось сохранить обновление цен",
  "при сбое сохранения интерфейс получает безопасное сообщение");
check(steps.at(-1)?.[0]==="market_collect_abort"&&steps.at(-1)?.[1]?.p_stage==="save"&&
  steps.at(-1)?.[1]?.p_id==="failed-run"&&messages.join("")==="market refresh: failed at save (PGRST202)",
  "закрываем именно упавшую попытку и пишем в журнал только этап и код ошибки");

let requested:string[]=[];
const runSelected=async(competitors:unknown[])=>await (await refresh(new Request("https://crm.test/market-refresh",{method:"POST"}),{
  allowed:()=>Promise.resolve(true), now:()=>now,uuid:()=>"selected-run",
  rpc:name=>Promise.resolve(name==="market_collect_begin"?{competitors,sources:previous}:true),
  reader:source=>()=>{requested.push(source.id);return reply(JSON.stringify([{id:19,type:"simple",name:title,prices:wooPrices,is_in_stock:true}]))},
})).json();
const selected=await runSelected([custom]);
check(selected.updated===1&&selected.failed===0&&requested.every(id=>id===custom.id)&&requested.length===2,
  "отключённые источники не запрашиваются, добавленный источник собирается автоматически");
requested=[];
check((await runSelected([])).noSources===true&&!requested.length,"пустой список не делает внешних запросов");
