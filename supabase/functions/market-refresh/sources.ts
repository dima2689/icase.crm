import { parse, content, entities, first, has, walk, type Element } from "./html.ts";
import { isBundlePrice, product, type Offer } from "./model.ts";

export const SOURCES = [
  { id: "iphoriya", name: "iPhoriya", origin: "https://iphoriya.ru" },
  { id: "upgrade", name: "Апгрейд Дзержинск", origin: "https://dzerzhinsk.upgrade33.ru" },
  { id: "histore", name: "Hi Store (Самара)", origin: "https://hi-stores.ru" },
  { id: "gstore52", name: "GStore52", origin: "https://t.me" },
] as const;
export type Source = typeof SOURCES[number];
type Reply = { text:string; headers:Headers };
export type Read = (path:string,deadline?:number)=>Promise<Reply>;
const MAX_BYTES=3*1024*1024,MAX_PAGES=30,MAX_ROWS=2_500;
const BROWSER_UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const WOO_FIELDS="&_fields=id,name,type,parent,variation,prices,attributes,variations,is_in_stock,is_on_backorder";

function validSourceUrl(raw:string|URL,origin:string,base:string|URL=origin):URL{
  const url=raw instanceof URL?raw:new URL(raw,base);
  if(url.origin!==origin||url.username||url.password||url.protocol!=="https:")throw Error("Некорректный адрес источника");
  return url;
}

export function makeRead(source:Source,fetcher:typeof fetch=fetch):Read{
  const until=Date.now()+25_000;
  return async (path,deadline=until)=>{
    let url=validSourceUrl(path,source.origin);
    for(let hop=0;hop<=3;hop++){
      const remain=Math.min(until,deadline)-Date.now();
      if(remain<1)throw Error("Истёк лимит времени сбора");
      const ctl=new AbortController();
      const timer=setTimeout(()=>ctl.abort(),Math.min(remain,8_000));
      let response:Response;
      try{
        response=await fetcher(url,{
          redirect:"manual",
          signal:ctl.signal,
          headers:{
            Accept:"application/json,text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            "Accept-Language":"ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
            "User-Agent":BROWSER_UA,
          },
        }).catch(()=>{throw Error("Не удалось открыть источник");});
      }catch(e){
        clearTimeout(timer);
        throw e;
      }
      if([301,302,303,307,308].includes(response.status)){
        clearTimeout(timer);
        const loc=response.headers.get("location");
        await response.body?.cancel();
        if(!loc||hop===3)throw Error("Не удалось открыть источник");
        url=validSourceUrl(loc,source.origin,url);
        continue;
      }
      if(!response.ok){
        clearTimeout(timer);
        await response.body?.cancel();
        throw Error("Источник ответил HTTP "+response.status);
      }
      const reader=response.body?.getReader();
      if(!reader){clearTimeout(timer);throw Error("Источник вернул пустой ответ");}
      const chunks:Uint8Array[]=[];
      let size=0;
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          size+=value.byteLength;
          if(size>MAX_BYTES){await reader.cancel();throw Error("Ответ источника слишком большой");}
          chunks.push(value);
        }
        const buf=new Uint8Array(size);
        let offset=0;
        for(const c of chunks){buf.set(c,offset);offset+=c.byteLength;}
        chunks.length=0;
        return {text:new TextDecoder().decode(buf),headers:response.headers};
      }finally{
        clearTimeout(timer);
        reader.releaseLock();
      }
    }
    throw Error("Не удалось открыть источник");
  };
}

export async function poolMap<T,R>(items:T[],limit:number,fn:(item:T,idx:number)=>Promise<R>):Promise<R[]>{
  if(!items.length)return [];
  const out=new Array<R>(items.length);
  let next=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(next<items.length){
      const idx=next++;
      out[idx]=await fn(items[idx],idx);
    }
  }));
  return out;
}

type WooProduct={id:number;type:string;parent?:number;name?:string;variation?:string;
  prices?:{price?:string;currency_code?:string;currency_minor_unit?:number;price_range?:unknown};
  attributes?:{has_variations?:boolean;terms?:{name:string}[]}[];
  variations?:{id:number}[];
  is_in_stock?:boolean;is_on_backorder?:boolean};
export function wooRows(products:WooProduct[],at:string):Offer[]{
  return products.flatMap(p=>{
    const v=p.prices;
    if(!["simple","variation"].includes(p.type)||v?.price_range||v?.currency_code!=="RUB"||
        ![0,2].includes(v.currency_minor_unit??-1)||typeof v.price!=="string"||!/^\d+$/.test(v.price))return [];
    const ext=(p.attributes??[]).filter(a=>!a.has_variations).flatMap(a=>(a.terms??[]).map(t=>t.name)).join(" ");
    const variant=(p.variation??"").replace(/(?:^|,\s*)[^,:]+:\s*/g," ");
    const offer=product(entities([p.name,variant,ext].filter(Boolean).join(" ")),Number(v.price)/10**v.currency_minor_unit!,
      p.is_in_stock===true&&p.is_on_backorder!==true,at);
    return offer?[offer]:[];
  });
}
function parseWooPage(reply:Reply,variation:boolean){
  let items:WooProduct[];
  try{items=JSON.parse(reply.text);}catch{throw Error("Вместо JSON-каталога получена другая страница");}
  if(!Array.isArray(items)||items.some(p=>!p||!Number.isInteger(p.id)||variation&&p.type!=="variation"))
    throw Error("Изменился формат Store API");
  const pages=Number(reply.headers.get("x-wp-totalpages")??0);
  if(!Number.isInteger(pages)||pages<0||pages>MAX_PAGES)
    throw Error("Не удалось полностью прочитать каталог");
  return {items,pages};
}
async function wooList(read:Read,extra:string,variation=false){
  const all:WooProduct[]=[],seen=new Set<number>();
  const base="/wp-json/wc/store/v1/products?per_page=60"+WOO_FIELDS+"&page=";
  const firstPage=parseWooPage(await read(base+"1"+extra),variation);
  for(const i of firstPage.items){
    if(seen.has(i.id))throw Error("Не удалось полностью прочитать каталог");
    seen.add(i.id);all.push(i);
  }
  if(firstPage.pages===1||(!firstPage.pages&&firstPage.items.length<60))return all;
  if(!firstPage.items.length)throw Error("Каталог прервался до последней страницы");
  if(firstPage.pages>1){
    const restPages=Array.from({length:firstPage.pages-1},(_,k)=>k+2);
    const rest=await poolMap(restPages,2,async page=>parseWooPage(await read(base+page+extra),variation));
    for(const r of rest){
      if(!r.items.length||r.items.some(p=>seen.has(p.id)))throw Error("Не удалось полностью прочитать каталог");
      for(const i of r.items){seen.add(i.id);all.push(i);}
    }
    return all;
  }
  for(let page=2;page<=MAX_PAGES;page++){
    const next=parseWooPage(await read(base+page+extra),variation);
    if(next.items.some(p=>seen.has(p.id)))throw Error("Не удалось полностью прочитать каталог");
    for(const i of next.items){seen.add(i.id);all.push(i);}
    if(next.items.length<60)return all;
  }
  throw Error("Превышен лимит страниц");
}
async function woo(read:Read,at:string){
  const products=await wooList(read,"&category=15");
  const rows=wooRows(products,at);
  const wanted=[...new Set(products.filter(p=>p.type==="variable").flatMap(p=>p.variations??[])
    .map(v=>v?.id).filter(id=>Number.isSafeInteger(id)&&id>0))];
  if(wanted.length>MAX_ROWS)throw Error("Слишком большой список вариантов");
  const chunks:number[][]=[];
  for(let i=0;i<wanted.length;i+=50)chunks.push(wanted.slice(i,i+50));
  const chunkRows=await poolMap(chunks,2,async ids=>{
    const set=new Set(ids);
    const variations=await wooList(read,"&type=variation&include="+ids.join(","),true);
    return wooRows(variations.filter(v=>set.has(v.id)),at);
  });
  for(const part of chunkRows)rows.push(...part);
  return rows;
}

function local(raw:string|undefined,origin:string,base=origin){
  try{const u=new URL(raw||"",base);return u.origin===origin&&!u.username&&!u.password?u:null;}catch{return null;}
}
const stripNonContent=(html:string)=>html.replace(/<!--[\s\S]*?-->|<(script|style|svg|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"");
function extractPageCount(cleanHtml:string,origin:string,path:string,query:string){
  let pages=1;
  for(const m of cleanHtml.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi)){
    const raw=entities(m[1]??m[2]??m[3]??"");
    const url=local(raw,origin,origin+path);
    if(!url||url.pathname!==path)continue;
    const v=url.searchParams.get(query);
    if(!v||!/^\d+$/.test(v))continue;
    const page=Number(v);
    if(page>MAX_PAGES)throw Error("Превышен лимит страниц");
    pages=Math.max(pages,page);
  }
  return pages;
}

const miniPath="/katalog/smartfonyi/apple/";
export function miniPage(html:string,at:string){
  const clean=stripNonContent(html), ids=new Set<string>(),rows:Offer[]=[];
  for(const m of clean.matchAll(/\bdata-cvg\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)){
    const raw=entities(m[1]??m[2]??"");
    let card:{uri?:string;title?:string;price?:unknown;avail?:number;town?:number;ask?:unknown};
    try{card=JSON.parse(raw);}catch{throw Error("Изменились карточки Апгрейда");}
    const u=local(card?.uri,SOURCES[1].origin);
    if(!card?.uri||!u||!u.pathname.startsWith("/katalog/")||!card.title||ids.has(u.pathname))continue;
    ids.add(u.pathname);
    const offer=product(card.title,card.price,Number(card.avail)>=1&&Number(card.town)>=1&&
      (card.ask===0||card.ask==="0"||!card.ask),at);
    if(offer)rows.push(offer);
  }
  return {rows,ids,pages:extractPageCount(clean,SOURCES[1].origin,miniPath,"page")};
}

async function paged<T>(
  read:Read,path:string,query:string,
  parser:(s:string)=>{rows:T[];ids:Set<string>;pages:number},
){
  const seen=new Set<string>(),rows:T[]=[];
  const consume=(next:{rows:T[];ids:Set<string>;pages:number})=>{
    if(!next.ids.size)throw Error("Не найдены карточки товаров: "+path);
    if(!next.rows.length)throw Error("Не найдены цены товаров: "+path);
    if(![...next.ids].some(id=>!seen.has(id)))throw Error("Каталог повторяет страницу: "+path);
    for(const id of next.ids)seen.add(id);
    rows.push(...next.rows);
    if(rows.length>MAX_ROWS)throw Error("Слишком большой каталог");
  };
  const firstPage=parser((await read(path)).text);
  consume(firstPage);
  let last=firstPage.pages;
  for(let page=2;page<=last;page++){
    const next=parser((await read(path+"?"+query+"="+page)).text);
    consume(next);
    last=Math.max(last,next.pages);
  }
  return rows;
}

const readClass=(el:Element,cls:string)=>first(el,x=>has(x,cls));
export function hiPage(html:string,at:string,path:string){
  const ids=new Set<string>(),rows:{offer:Offer;url:string}[]=[];
  html=stripNonContent(html);
  const starts:number[]=[];
  for(const m of html.matchAll(/<[a-z][\w:-]*\b[^>]*?\bdata-product-id\s*=\s*(?:"[^"]+"|'[^']+'|[^\s>"']+)/gi)){
    starts.push(m.index!);
  }
  for(let i=0;i<starts.length;i++){
    // Promotional blocks can precede the title by tens of kilobytes.
    // The response is byte-limited. Never join a title to the next card or footer.
    const block=html.slice(starts[i],starts[i+1]??html.length);
    const end=block.search(/<\/article\s*>/i);
    const doc=parse(end===-1?block:block.slice(0,end));
    const el=first(doc,x=>!!x.attrs["data-product-id"]);
    if(!el)continue;
    const id=el.attrs["data-product-id"];
    if(!id||ids.has(id))continue;
    const title=readClass(el,"item-title");
    const a=first(el,x=>x.tag==="a"&&!!x.attrs.href&&has(x,"ui-product-card__title"))
      ??(title&&first(title,x=>x.tag==="a"&&!!x.attrs.href));
    if(!a)continue;
    const u=local(a.attrs.href,SOURCES[2].origin);
    if(!u||!u.pathname.startsWith(path))continue;
    ids.add(id);
    const matrix=first(el,x=>has(x,"price_matrix_wrapper")&&!has(x,"strike_block"));
    const amounts=matrix?[...new Set([...walk(matrix)].filter(x=>has(x,"price")&&x.attrs["data-currency"]==="RUB").map(x=>x.attrs["data-value"]).filter(Boolean))]:[];
    const current=readClass(el,"ui-product-card__current-price"), value=current&&readClass(current,"price_value");
    const currency=current&&readClass(current,"price_currency");
    if(!amounts.length&&value&&currency&&content(currency).trim()==="₽")amounts.push(content(value).trim());
    const stock=readClass(el,"ui-product-card__availability--in-stock")??readClass(el,"item-stock");
    if(amounts.length!==1)continue;
    const offer=product(content(a).trim(),amounts[0],!!stock&&/^\s*в наличии\s*$/i.test(content(stock)),at);
    if(offer)rows.push({offer,url:u.pathname});
  }
  return {rows,ids,pages:extractPageCount(html,SOURCES[2].origin,path,"PAGEN_1")};
}

const prop=(n:Element,key:string)=>{
  const p=first(n,x=>x.attrs.itemprop===key);
  return p?(p.attrs.content||p.attrs.href||content(p).trim()):"";
};
export function hiDetail(html:string,at:string,url:string,initial:Offer):Offer{
  const m=/<[a-z][\w:-]*\b[^>]*?\bclass\s*=\s*(?:"[^"]*\bproduct-info\b[^"]*"|'[^']*\bproduct-info\b[^']*')/i.exec(html);
  if(!m)return initial;
  const fragment=html.slice(m.index);
  const start=fragment.search(/\bitemprop\s*=\s*["']offers["']/i);
  if(start<0)return initial;
  const end=fragment.indexOf("</div>",start);
  const doc=parse(fragment.slice(0,end<0?undefined:end)), item=readClass(doc,"product-info");
  if(!item||local(prop(item,"url"),SOURCES[2].origin)?.pathname!==url)return initial;
  const simGroup=readClass(item,"typesim"), offers=first(item,x=>x.attrs.itemprop==="offers");
  if(offers&&prop(offers,"url")&&local(prop(offers,"url"),SOURCES[2].origin)?.pathname!==url)return initial;
  const sim=simGroup?[...walk(simGroup)].filter(x=>has(x,"product-offer-options__card")&&has(x,"active")):[];
  if(sim.length!==1||!sim[0].attrs.title||!offers||prop(offers,"priceCurrency")!=="RUB")return initial;
  const o=product(prop(item,"name"),prop(offers,"price"),/^https?:\/\/schema\.org\/InStock\/?$/.test(prop(offers,"availability")),at,sim[0].attrs.title);
  return o&&o.model===initial.model&&o.memory===initial.memory&&o.color===initial.color?o:initial;
}
async function hi(read:Read,at:string,deadline:number){
  const paths=["/catalog/iphone/","/catalog/samsung/smartfoni/"];
  const rows=(await poolMap(paths,2,path=>paged(read,path,"PAGEN_1",html=>hiPage(html,at,path)))).flat();
  // Optional SIM details must not consume the time needed to return a full catalogue.
  const detailDeadline=deadline-1500;
  const unknown=rows.filter(x=>x.offer.variant==="SIM не указана"&&x.offer.inStock&&x.offer.color!=="Цвет не указан").slice(0,8);
  await poolMap(unknown,2,async x=>{
    if(Date.now()>=detailDeadline)return;
    try{x.offer=hiDetail((await read(x.url,detailDeadline)).text,at,x.url,x.offer);}catch{/* сохраняем как неподтверждённое */}
  });
  return rows.map(x=>x.offer);
}

const tgKey=/^gstore52\/(\d+)$/i;
const amount=/(?:^|[\s—–:-])(\d{1,3}(?:[ .\u00a0\u202f]\d{3})+|\d{4,7})\s*(?:₽|руб\.?|р\.)?\s*$/i;
const rejected=/б\s*\/\s*у|пред[\s-]*заказ|refurb|уцен|витрин|восстанов|аккумулятор|оптов(?:ый|ая)|\bused\b/i;
export function telegramPage(html:string){
  const posts=new Map<number,Offer[]>();
  const starts:number[]=[];
  for(const m of html.matchAll(/<[a-z][\w:-]*\b[^>]*?\bdata-post\s*=\s*(?:"[^"]+"|'[^']+')/gi)){
    starts.push(m.index!);
  }
  for(let i=0;i<starts.length;i++){
    const from=starts[i],to=Math.min(starts[i+1]??html.length,from+28_000);
    const doc=parse(html.slice(from,to));
    const wrap=first(doc,x=>!!x.attrs["data-post"]);
    if(!wrap)continue;
    const id=Number((wrap.attrs["data-post"]??"").match(tgKey)?.[1]);
    if(!Number.isSafeInteger(id)||posts.has(id))continue;
    const msg=readClass(wrap,"tgme_widget_message_text"),time=first(wrap,x=>x.tag==="time"&&!!x.attrs.datetime);
    if(!msg||!time||!Number.isFinite(Date.parse(time.attrs.datetime)))continue;
    const text=content(msg).trim(),offers:Offer[]=[];
    if(rejected.test(text)){posts.set(id,offers);continue;}
    const checkedAt=new Date(time.attrs.datetime).toISOString();
    if(!checkedAt||Date.now()-Date.parse(checkedAt)>30*86400000){posts.set(id,offers);continue;}
    const explicitOut=/нет в наличии|под заказ|ожидаем поставку/i.test(text);
    const hasStockHeader=/в наличии/i.test(text)&&!explicitOut;
    const terms=[
      /за наличн|только наличн/i.test(text)?"только за наличные":"",
      isBundlePrice(text)?"только с комплектом":"",
    ].join(" ");
    let header="";
    const draft:{title:string;header:string;n:number;lineOut:boolean}[]=[];
    for(const raw of text.split("\n")){
      const line=raw.trim(),m=line.match(amount);
      if(!m){
        if(/(?:iphone|galaxy|samsung)\s/i.test(line))header=line;
        continue;
      }
      if(/кредит|мес\.|рассроч|старая цена/i.test(line))continue;
      const title=line.slice(0,m.index).trim(), n=Number(m[1].replace(/\D/g,""));
      draft.push({title,header,n,lineOut:/нет в наличии|продан/i.test(line)});
    }
    const isPriceList=!explicitOut&&(hasStockHeader||draft.length>=3);
    for(const d of draft){
      const have=isPriceList&&!d.lineOut;
      const offer=product(d.title,d.n,have,checkedAt,terms)??(d.header?product(d.header+" "+d.title,d.n,have,checkedAt,terms):null);
      if(offer)offers.push(offer);
    }
    posts.set(id,offers);
  }
  return posts;
}
async function telegram(read:Read){
  const rows:Offer[]=[],done=new Set<string>();let before:number|null=null;
  for(let page=0;page<4;page++){
    const posts=telegramPage((await read("/s/GStore52"+(before?"?before="+before:""))).text);
    const ids=[...posts.keys()].sort((a,b)=>b-a);
    if(!ids.length||before&&ids.at(-1)!>=before)break;
    for(const id of ids){
      const rowsInPost=posts.get(id)!;
      for(const family of ["iPhone","Samsung"]){
        if(done.has(family))continue;
        const offers=rowsInPost.filter(o=>o.model.startsWith(family));
        if(offers.length){rows.push(...offers);done.add(family);}
      }
    }
    if(done.size===2)break;
    before=ids.at(-1)!;
  }
  return rows;
}
export const SOURCE_BUDGET_MS=22_000;
export async function collectSource(source:Source,read:Read,checkedAt:string,budgetMs=SOURCE_BUDGET_MS):Promise<Offer[]>{
  const rows=await (source.id==="iphoriya"?woo(read,checkedAt):source.id==="upgrade"?
    paged(read,miniPath,"page",html=>miniPage(html,checkedAt)):source.id==="histore"?hi(read,checkedAt,Date.now()+budgetMs):telegram(read));
  if(!rows.length)throw Error("Не найден читаемый прайс на новые смартфоны");
  if(rows.length>MAX_ROWS)throw Error("Слишком большой каталог");
  return rows;
}
