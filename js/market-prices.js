/* Розничные цены конкурентов (v52): сборщик, витрина #market и единый движок сверки цен с iPhoriya и рынком. */
"use strict";
(function(){
const {S,VIEWS,TITLES,esc,num}=App;
const rub=new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",minimumFractionDigits:0,maximumFractionDigits:2});
const DAY=86400000;
const QUICK_CHIPS=[
  ["Все",""],
  ["iPhone 18 Pro Max","iPhone 18 Pro Max"],
  ["iPhone 18 Pro","iPhone 18 Pro"],
  ["iPhone 17 Pro Max","iPhone 17 Pro Max"],
  ["iPhone 17 Pro","iPhone 17 Pro"],
  ["iPhone 17","iPhone 17"],
  ["iPhone 16","iPhone 16"],
  ["Samsung S26","Samsung S26"],
  ["Samsung S25","Samsung S25"],
];
const COLOR_ALIASES={
  "голубой":["glacier","icy blue","light blue","sky blue","ледников","небесно"],
  "бордовый":["burgundy","birgundy"],
  "черный":["black","night sky","midnight","space black","черный титан","black titanium","темная ночь"],
  "белый":["white","star white","starlight","белый титан","white titanium","сияющая звезда"],
  "серебристый":["silver","silver shadow","серебро"],
  "серый":["gray","grey","natural titanium","натуральный титан","space gray","graphite","графит"],
  "синий":["blue","navy","ultramarine","ультрамарин","синий титан","blue titanium","deep blue","pacific blue"],
  "зеленый":["green","mint","мятный","alpine green","sage"],
  "фиолетовый":["purple","violet","deep purple","cobalt violet","лаванд","lavender"],
  "розовый":["pink","rose"],
  "золотой":["gold","desert titanium","пустынный титан"],
  "бежевый":["beige","cream","desert titanium","пустынный титан"],
  "красный":["red","coral","коралл"],
  "оранжевый":["orange","cosmic orange"],
  "бирюзовый":["teal"],
  "желтый":["yellow"],
  "коричневый":["coffee","brown","кофейн","bronze"],
};
const COLOR_FAMILIES=[
  ["natural",/(?:natural\s*titanium|натуральн[а-я]*\s*титан|(?<![a-zа-я0-9])(?:серый|gray|grey|space\s*gr[ae]y|графит[а-я]*|graphite)(?![a-zа-я0-9]))/],
  ["desert",/(?:desert\s*titanium|пустынн[а-я]*\s*титан|(?<![a-zа-я0-9])(?:золот[а-я]*|gold|бежев[а-я]*|beige|cream)(?![a-zа-я0-9]))/],
  ["black",/(?:black\s*titanium|черн[а-я]*\s*титан|space\s*black|night\s*sky|темн[а-я]*\s*ночь|(?<![a-zа-я0-9])(?:черн[а-я]*|black|midnight|jet\s*black)(?![a-zа-я0-9]))/],
  ["white",/(?:white\s*titanium|бел[а-я]*\s*титан|star\s*white|сияющ[а-я]*\s*звезд[а-я]*|(?<![a-zа-я0-9])(?:бел[а-я]*|white|starlight)(?![a-zа-я0-9]))/],
  ["silver",/(?:silver\s*shadow|(?<![a-zа-я0-9])(?:серебр[а-я]*|silver)(?![a-zа-я0-9]))/],
  ["glacier",/(?:icy\s*blue|light\s*blue|sky\s*blue|небесно[\s-]*голуб[а-я]*|(?<![a-zа-я0-9])(?:голуб[а-я]*|glacier|ледников[а-я]*)(?![a-zа-я0-9]))/],
  ["blue",/(?:blue\s*titanium|син[а-я]*\s*титан|deep\s*blue|pacific\s*blue|(?<![a-zа-я0-9])(?:син[а-я]*|blue|navy|ультрамарин|ultramarine)(?![a-zа-я0-9]))/],
  ["teal",/(?<![a-zа-я0-9])(?:бирюзов[а-я]*|teal)(?![a-zа-я0-9])/],
  ["green",/(?:alpine\s*green|(?<![a-zа-я0-9])(?:зелен[а-я]*|green|mint|мятн[а-я]*|sage)(?![a-zа-я0-9]))/],
  ["purple",/(?:deep\s*purple|cobalt\s*violet|(?<![a-zа-я0-9])(?:фиолетов[а-я]*|purple|violet|лаванд[а-я]*|lavender)(?![a-zа-я0-9]))/],
  ["pink",/(?<![a-zа-я0-9])(?:розов[а-я]*|pink|rose)(?![a-zа-я0-9])/],
  ["burgundy",/(?<![a-zа-я0-9])(?:бордов[а-я]*|b[iu]rgundy)(?![a-zа-я0-9])/],
  ["red",/(?<![a-zа-я0-9])(?:красн[а-я]*|red|coral|коралл[а-я]*)(?![a-zа-я0-9])/],
  ["orange",/(?:cosmic\s*orange|(?<![a-zа-я0-9])(?:оранжев[а-я]*|orange)(?![a-zа-я0-9]))/],
  ["yellow",/(?<![a-zа-я0-9])(?:желт[а-я]*|yellow)(?![a-zа-я0-9])/],
  ["brown",/(?<![a-zа-я0-9])(?:коричнев[а-я]*|кофейн[а-я]*|coffee|brown|bronze)(?![a-zа-я0-9])/],
];
const ACCESSORY_RE=/(?<![a-zа-я0-9])(?:чехол|чехлы|кейс|бампер|стекло|стекла|пленк[аи]|кабел[ьи]|провод|адаптер|блок\s+питания|зарядк[аи]|зарядн[а-я]+|держател[ьи]|ремешок|ремешки|браслет|шлейф|диспле[йя]|экран|аккумулятор|батаре[яи]|корпус|крышк[аи]|линз[аы]|динамик|разъем|услуг[аи]|ремонт|замен[аы]|перенос|наклейк[аи]|стилус|переходник|наушник[аи]|airpods|earpods|watch\s+band|magsafe\s+charger|case\s+for|glass\s+for)(?![a-zа-я0-9])/;
const ACCESSORY_CAT_RE=/аксессуар|чехл|стекл|пленк|плёнк|запчаст|кабел|заряд|услуг|ремеш|наушник/i;

const fresh=(stamp,now)=>{
  const age=now-Date.parse(stamp);
  return age>=0&&age<=DAY;
};
const usable=(o,now)=>Boolean(o&&!o.sourceError&&o.inStock===true&&o.eligible===true&&fresh(o.checkedAt,now));
const stamp=t=>t?App.dtt(t):"не указано";
const normText=s=>String(s||"").toLowerCase().replace(/ё/g,"е")
  .replace(/(\d)\s*(gb|гб)(?![a-zа-я0-9])/gi,"$1gb")
  .replace(/(\d)\s*(tb|тб)(?![a-zа-я0-9])/gi,"$1tb");
const hasWord=(blob,w)=>new RegExp("(?<![a-zа-я0-9])"+w.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"(?![a-zа-я0-9])").test(blob);
const isIphoriyaShop=shop=>/iphoriya|айфори/i.test(String(shop||""));

function normalizeDeviceWords(raw){
  return normText(raw)
    .replace(/(?<![a-zа-я0-9])айфон(?![a-zа-я0-9])/g,"iphone")
    .replace(/(?<![a-zа-я0-9])самсунг(?![a-zа-я0-9])/g,"samsung")
    .replace(/(?<![a-zа-я0-9])(?:гэлакси|галакси)(?![a-zа-я0-9])/g,"galaxy")
    .replace(/(?<![a-zа-я0-9])пиксель(?![a-zа-я0-9])/g,"pixel")
    .replace(/(?<![a-zа-я0-9])про(?![a-zа-я0-9])/g,"pro")
    .replace(/(?<![a-zа-я0-9])макс(?![a-zа-я0-9])/g,"max")
    .replace(/(?<![a-zа-я0-9])плюс(?![a-zа-я0-9])/g,"plus")
    .replace(/(?<![a-zа-я0-9])ультра(?![a-zа-я0-9])/g,"ultra")
    .replace(/(?<![a-zа-я0-9])эйр(?![a-zа-я0-9])/g,"air")
    .replace(/(?<![a-zа-я0-9])мини(?![a-zа-я0-9])/g,"mini");
}
function extractSim(blob){
  if(/(?<![a-zа-я0-9])(?:(?:e[\s-]*sim|е[\s-]*сим)\s*[+/&]\s*(?:e[\s-]*sim|е[\s-]*сим)|(?:2|dual)\s*(?:e[\s-]*sim|е[\s-]*сим))(?![a-zа-я0-9])/.test(blob))return "esim";
  if(/(?<![a-zа-я0-9])(?:nano[\s-]*)?(?:sim|сим)\s*[+/&]\s*(?:e[\s-]*sim|е[\s-]*сим)(?![a-zа-я0-9])/.test(blob))return "sim+esim";
  if(/(?<![a-zа-я0-9])(?:2|dual)\s*(?:nano[\s-]*)?(?:sim|сим)(?![a-zа-я0-9])/.test(blob)&&!/(?:dual|2)\s*(?:e[\s-]*sim|е[\s-]*сим)/.test(blob))return "2 sim";
  if(/(?<![a-zа-я0-9])(?:(?:2|dual)\s*)?(?:e[\s-]*sim|е[\s-]*сим)(?![a-zа-я0-9])/.test(blob))return "esim";
  return "";
}
function extractMemory(blob){
  const m=blob.match(/(?:\/|\s|^)((?:64|128|256|512)gb|[12]tb)(?![a-zа-я0-9])/);
  if(m)return m[1];
  const any=blob.match(/(?<![a-zа-я0-9])(\d+(?:gb|tb))(?![a-zа-я0-9])/);
  if(any)return any[1]==="1024gb"?"1tb":any[1];
  const bare=blob.match(/(?<![a-zа-я0-9.,-])(64|128|256|512|1024)(?![a-zа-я0-9.,%₽-])/);
  if(bare)return bare[1]==="1024"?"1tb":(bare[1]+"gb");
  return "";
}
function extractColor(blob){
  if(!blob||blob.includes("цвет не указан"))return "";
  for(const [fam,re] of COLOR_FAMILIES){
    if(re.test(blob))return fam;
  }
  return "";
}
function extractModelKey(blob){
  const ip=blob.match(/(?<![a-zа-я0-9])iphone\s*(se(?:\s*[234])?|air|\d{1,2}e?)(?:\s+(pro\s+max|pro|plus|mini|air|max))?(?![a-zа-я0-9])/);
  if(ip){
    const gen=ip[1].replace(/\s+/g," ");
    const suf=ip[2]?ip[2].replace(/\s+/g," "):"";
    return ("iphone "+gen+(suf?" "+suf:"")).trim();
  }
  // A16/A17 are also Apple chip names, not Galaxy models on an iPad.
  if(/(?<![a-zа-я0-9])(?:ipad|айп[аэ]д|apple watch|macbook|ipod)(?![a-zа-я])/.test(blob))return "";
  const sg=blob.match(/(?<![a-zа-я0-9])(?:samsung\s+)?(?:galaxy\s+)?(s\d{2}|z\s*trifold|z\s*fold\s*\d+|z\s*flip\s*\d+|a\d{2})(?:\s*(\+|plus|ultra|fe|edge))?(?![a-zа-я0-9])/);
  if(sg){
    const base=sg[1].replace(/\s+/g," ");
    let suf=sg[2]||"";
    if(suf==="+")suf="plus";
    return ("galaxy "+base+(suf?" "+suf:"")).trim();
  }
  const px=blob.match(/(?<![a-zа-я0-9])pixel\s*(\d{1,2}a?)(?:\s+(pro\s+xl|pro\s+fold|pro|xl|fold))?(?![a-zа-я0-9])/);
  if(px){
    const gen=px[1];
    const suf=px[2]?px[2].replace(/\s+/g," "):"";
    return ("pixel "+gen+(suf?" "+suf:"")).trim();
  }
  return "";
}
App.extractPriceSpec=function(input){
  const isObj=input&&typeof input==="object";
  const catPath=isObj&&input.categoryId&&App.catPath?App.catPath(input.categoryId):"";
  const parts=isObj?[input.name,input.model,input.memory,input.color]:[String(input||"")];
  const raw=parts.filter(Boolean).join(" ");
  const blob=normalizeDeviceWords(raw);
  const isAccessory=Boolean((catPath&&ACCESSORY_CAT_RE.test(catPath))||ACCESSORY_RE.test(blob));
  const modelKey=isAccessory?"":extractModelKey(blob);
  const memory=extractMemory(normalizeDeviceWords(isObj&&input.memory?input.memory+" "+raw:raw));
  const sim=extractSim(blob);
  const ram=modelKey.startsWith("galaxy ")?(blob.match(/\b(\d{1,2})\s*(?:gb\s*(?:озу|ram)|\/\s*(?:64|128|256|512|1024|2048|[12]tb))/)?.[1]||""):"";
  const color=extractColor(normalizeDeviceWords(isObj&&input.color?input.color+" "+raw:raw));
  return {isAccessory,modelKey,memory,sim,ram,color,blob};
};

// Pricing needs a confirmed offer. Keep raw purchase lists available for manual review.
// supplier_prices.updated_at and suppliers.price_updated_at record imports.
// Old files may be reloaded. Only a source window with explicit offsets proves validity.
const sourceDate=new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});
function usableSupplierOffer(o,target,now,spec){
  if(!o||!o.supplierId)return false;
  const price=num(o.price);
  if(!(price>0)||!App.isAmount(price)||!Number.isSafeInteger(App.kopeks(price)))return false;
  if(!(App.quoteTime(o.publishedAt)<=now&&now<App.quoteTime(o.validUntil)))return false;
  const stock=String(o.stock??"").trim().toLowerCase();
  if(!/^(?:в наличии|есть|да|in stock|available|\+)$/.test(stock)){
    const qty=stock.match(/^(\d+)(?:[.,]0+)?\s*(?:шт\.?|pcs?|\+)?$/);
    if(!qty||Number(qty[1])<=0)return false;
  }
  const offer=spec||App.extractPriceSpec([o.name,o.brand,o.note].filter(Boolean).join(" "));
  if(!target.modelKey)return !offer.modelKey;
  return !offer.isAccessory&&["modelKey","memory","color","sim","ram"].every(key=>target[key]===offer[key]);
}

// Append can leave several revisions of one supplier SKU. A later publication
// supersedes the old one even when the new price expires or sells out.
function latestQuotes(rows,now){
  const latest=new Map();
  const editions=rows.map(row=>{
    const o=row?.raw||row;
    if(!o?.sku||!o.supplierId)return null;
    const stamp=App.quoteTime(o.publishedAt);
    if(!(stamp<=now))return null;
    const spec=row.spec||App.extractPriceSpec([o.name,o.brand,o.note].filter(Boolean).join(" "));
    const key=JSON.stringify([o.supplierId,o.sku,spec.modelKey,spec.memory,spec.color,spec.sim,spec.ram]);
    if(!latest.has(key)||stamp>latest.get(key))latest.set(key,stamp);
    return {key,stamp};
  });
  return rows.filter((_,i)=>!editions[i]||editions[i].stamp===latest.get(editions[i].key));
}

App.pricingOffersFor=(p,offers=App.offersFor?.(p)||[],now=Date.now())=>{
  if(!offers.length)return [];
  const target=App.extractPriceSpec(p);
  return latestQuotes(offers,now).filter(o=>o&&(!o.productId||o.productId===p.id)&&usableSupplierOffer(o,target,now));
};

const catalogCache={user:null,loading:false,loaded:false,promise:null,sourceAt:null,failedSources:0,totalVariants:0,items:[],indexed:[],error:""};
App.marketCatalog=catalogCache;

function indexCatalogItems(items){
  return (items||[]).map((item,idx)=>{
    const spec=App.extractPriceSpec({
      name:[item.model,item.memory,item.variant,item.color].filter(Boolean).join(" "),
      model:item.model,
      memory:item.memory,
      color:item.color,
    });
    const varLow=String(item.variant||"").toLowerCase();
    const sim=varLow==="sim+esim"?"sim+esim":varLow==="esim"?"esim":varLow==="2 sim"?"2 sim":spec.sim;
    return {item,idx,modelKey:spec.modelKey,memory:spec.memory,sim,ram:spec.ram,color:spec.color};
  });
}

App.invalidateMarketCatalog=function(){
  catalogCache.error="";
  catalogCache.loaded=false;
  catalogCache.loading=false;
  catalogCache.promise=null;
};

App.ensureMarketCatalog=async function(opts){
  const force=Boolean(opts&&opts.force);
  const uid=App.me?.id||"anon";
  if(catalogCache.user!==uid){
    Object.assign(catalogCache,{user:uid,loading:false,loaded:false,promise:null,sourceAt:null,failedSources:0,totalVariants:0,items:[],indexed:[],error:""});
  }
  if(!App.api?.rpc||!App.can?.("marketPrices"))return catalogCache;
  if(catalogCache.loaded&&!force)return catalogCache;
  if(catalogCache.loading&&catalogCache.promise&&!force)return catalogCache.promise;

  catalogCache.loading=true;
  catalogCache.error="";
  const p=(async()=>{
    try{
      let res=await App.api.rpc("market_prices_search",{p_query:"*"});
      let items=Array.isArray(res?.items)?res.items:[];
      const total=Number(res?.totalVariants)||0;
      if(!items.length&&total>0){
        const queries=["","iPhone 18","iPhone 17","iPhone 16","iPhone 15","Samsung","Pixel"];
        const settled=await Promise.allSettled(queries.map(q=>App.api.rpc("market_prices_search",{p_query:q})));
        const map=new Map();
        for(const s of settled){
          if(s.status!=="fulfilled"||!s.value)continue;
          if(!res?.sourceAt&&s.value.sourceAt)res=s.value;
          for(const it of (s.value.items||[])){
            const key=[it.model,it.memory,it.variant,it.color].join("|");
            if(!map.has(key))map.set(key,it);
          }
        }
        items=[...map.values()];
      }
      if(catalogCache.user!==uid)return catalogCache;
      catalogCache.sourceAt=res?.sourceAt||null;
      catalogCache.failedSources=Number(res?.failedSources)||0;
      catalogCache.totalVariants=total||items.length;
      catalogCache.items=items;
      catalogCache.indexed=indexCatalogItems(items);
      catalogCache.loaded=true;
      catalogCache.error="";
    }catch(e){
      if(catalogCache.user===uid){
        catalogCache.error=String(e?.message||"Не удалось загрузить срез цен конкурентов");
      }
    }finally{
      if(catalogCache.user===uid){
        catalogCache.loading=false;
        catalogCache.promise=null;
      }
    }
    return catalogCache;
  })();
  catalogCache.promise=p;
  return p;
};

function roundStep(v,step){
  const n=Math.round(num(v));
  if(!(n>0)||!(step>1))return Math.max(0,n);
  return Math.max(0,Math.round(n/step)*step);
}

// Display, filters and price actions must agree on the same current offer.
App.availableMarketOffer=o=>usable(o,Date.now())&&o.usable!==false&&o.isFresh!==false&&num(o.price)>0&&App.isAmount(num(o.price))?o:null;
App.priceReference=m=>App.availableMarketOffer(m?.iphoriya)||App.availableMarketOffer(m?.bestMarket);
function buildPriceAdvice(ourPrice,effCost,iphoriya,bestMarket){
  const refOffer=App.priceReference({iphoriya,bestMarket});
  if(!refOffer||!(num(refOffer.price)>0))return null;
  const refShop=isIphoriyaShop(refOffer.shop)?"iPhoriya":refOffer.shop;
  const refPrice=App.kopeks(refOffer.price)/100;
  const cur=App.kopeks(ourPrice)/100;
  const floor=Math.max(0,App.kopeks(effCost))/100;
  const step=refPrice>=60000?500:200;
  const diff=cur>0?App.moneyDiff(cur,refPrice):null;
  const equalPrice=refPrice;
  let lowerPrice=Math.max(step,refPrice-step);
  if(cur>0&&cur<=refPrice)lowerPrice=Math.max(step,cur-step);
  lowerPrice=roundStep(lowerPrice,10);
  let raisePrice=refPrice+step;
  if(cur>0&&cur<refPrice-step)raisePrice=refPrice-step;
  else if(cur>0&&cur<refPrice)raisePrice=refPrice;

  let status="equal",suggestAction="keep",headline=`В рынке с ${refShop}`;
  if(!(cur>0)){
    status="no_our_price";
    suggestAction="equal";
    headline=`У нас цена не задана · у ${refShop} ${rub.format(refPrice)}`;
  }else if(diff>step){
    status="higher";
    suggestAction="lower";
    headline=`У нас дороже ${refShop} на ${rub.format(diff)} — можно опустить или сравнять`;
  }else if(diff<-step*2){
    status="lower";
    suggestAction="raise";
    headline=`У нас дешевле ${refShop} на ${rub.format(Math.abs(diff))} — есть запас поднять цену`;
  }else if(diff<0){
    status="lower";
    suggestAction="keep";
    headline=`Мы выгоднее ${refShop} на ${rub.format(Math.abs(diff))}`;
  }else if(diff>0){
    status="higher";
    suggestAction="equal";
    headline=`Чуть дороже ${refShop} (+${rub.format(diff)})`;
  }
  raisePrice=roundStep(raisePrice,10);
  const allowedPrices=[lowerPrice,equalPrice,raisePrice].filter(price=>floor>0&&price>=floor);
  if(!allowedPrices.length){
    suggestAction="keep";
    headline=floor>0?"Цены рынка ниже закупки":"Для рекомендации нужна подтверждённая закупка";
  }else if(suggestAction==="lower"&&lowerPrice<floor){
    suggestAction=equalPrice>=floor?"equal":"keep";
    headline="Снижение ниже закупки недоступно";
  }
  return {
    allowedPrices,
    refShop,
    refPrice,
    diff,
    step,
    status,
    suggestAction,
    headline,
    lowerPrice,
    equalPrice,
    raisePrice,
    belowCostEqual:floor>0&&equalPrice<floor,
    belowCostLower:floor>0&&lowerPrice<floor,
  };
}

App.matchMarketForProduct=function(prod,opts){
  if(!prod||!catalogCache.indexed.length)return null;
  const spec=App.extractPriceSpec(prod);
  if(spec.isAccessory||!spec.modelKey)return null;
  const cond=String(prod.condition||"Новый").trim();
  const isUsedProduct=Boolean(cond&&cond!=="Новый"&&cond.toLowerCase()!=="new");
  if(isUsedProduct&&opts&&opts.newOnly)return null;

  const now=Date.now();
  const isFresh=catalogCache.sourceAt?fresh(catalogCache.sourceAt,now):false;

  const candidates=[];
  for(const entry of catalogCache.indexed){
    if(entry.modelKey!==spec.modelKey)continue;
    if(spec.memory&&entry.memory&&entry.memory!==spec.memory)continue;
    if(spec.memory&&!entry.memory)continue;
    if(spec.ram&&entry.ram&&spec.ram!==entry.ram)continue;
    if(spec.sim&&entry.sim&&spec.sim!==entry.sim)continue;
    const exactSim=!spec.sim||!entry.sim||spec.sim===entry.sim;
    const exactColor=!spec.color||!entry.color||spec.color===entry.color;
    let score=100;
    if(spec.color&&entry.color){
      score+=spec.color===entry.color?45:-25;
    }else if(!spec.color&&!entry.color){
      score+=10;
    }
    if(spec.sim&&entry.sim&&spec.sim===entry.sim)score+=30;
    const offers=entry.item.offers||[];
    const hasIphInStock=offers.some(o=>isIphoriyaShop(o.shop)&&o.inStock);
    const hasUsable=offers.some(o=>usable(o,now));
    if(hasIphInStock)score+=12;
    if(hasUsable)score+=8;
    candidates.push({entry,score,exactColor,exactSim});
  }
  if(!candidates.length)return null;
  candidates.sort((a,b)=>b.score-a.score||a.entry.idx-b.entry.idx);
  // A lower price from a different RAM configuration is not a comparable offer.
  if(!spec.ram&&new Set(candidates.map(c=>c.entry.ram).filter(Boolean)).size>1)return null;
  const top=candidates[0];
  const pool=spec.color&&candidates.some(c=>c.exactColor&&c.entry.color===spec.color)
    ?candidates.filter(c=>c.exactColor&&c.entry.color===spec.color)
    :[top];

  const byShop=new Map();
  for(const c of pool){
    for(const rawOffer of (c.entry.item.offers||[])){
      if(!(num(rawOffer.price)>0))continue;
      const key=String(rawOffer.shop||"").trim();
      if(!key)continue;
      const o=Object.assign({},rawOffer,{
        usable:usable(rawOffer,now)&&!isUsedProduct&&
          ["memory","color","sim","ram"].every(key=>(spec[key]||"")===(c.entry[key]||"")),
        isFresh:fresh(rawOffer.checkedAt,now),
        variant:[c.entry.item.memory,c.entry.item.variant,c.entry.item.color].filter(Boolean).join(" · "),
      });
      const prev=byShop.get(key);
      if(!prev
        ||(Number(o.usable)>Number(prev.usable))
        ||(o.usable===prev.usable&&Number(o.inStock)>Number(prev.inStock))
        ||(o.usable===prev.usable&&o.inStock===prev.inStock&&o.price<prev.price)){
        byShop.set(key,o);
      }
    }
  }
  const offers=[...byShop.values()].sort((a,b)=>
    Number(isIphoriyaShop(b.shop))-Number(isIphoriyaShop(a.shop))
    ||Number(b.usable)-Number(a.usable)
    ||Number(b.inStock)-Number(a.inStock)
    ||a.price-b.price
  );
  const iphoriya=offers.find(o=>isIphoriyaShop(o.shop))||null;
  const usableOffers=offers.filter(o=>o.usable||o.inStock).sort((a,b)=>Number(b.usable)-Number(a.usable)||a.price-b.price);
  const bestMarket=usableOffers[0]||offers[0]||null;
  const bestOther=usableOffers.find(o=>!isIphoriyaShop(o.shop))||offers.find(o=>!isIphoriyaShop(o.shop))||null;

  const chosenItem=pool[0].entry.item;
  const variantLabel=[chosenItem.model,chosenItem.memory,chosenItem.variant,chosenItem.color].filter(Boolean).join(" · ");
  const supBest=App.pricingOffersFor(prod,opts?.supplierOffers)[0];
  const effCost=num(prod.cost)>0?num(prod.cost):(supBest?num(supBest.price):0);
  const advice=buildPriceAdvice(prod.price,effCost,iphoriya,bestMarket);

  return {
    matched:true,
    exactColor:Boolean(!spec.color||(pool[0].entry.color&&pool[0].entry.color===spec.color)),
    exactSim:pool[0].exactSim,
    isUsedProduct,
    sourceAt:catalogCache.sourceAt,
    isFresh,
    item:chosenItem,
    variantLabel,
    iphoriya,
    bestOther,
    bestMarket,
    offers,
    advice,
  };
};

/* ---------- Индексация прайсов поставщиков для мгновенного сопоставления в #market ---------- */
let _supCacheRef=null,_supCacheLen=-1,_supIndexed=[];
function getIndexedSupplierPrices(){
  const list=(S&&Array.isArray(S.sprices))?S.sprices:[];
  if(_supCacheRef===list&&_supCacheLen===list.length)return _supIndexed;
  _supCacheRef=list;
  _supCacheLen=list.length;
  _supIndexed=[];
  for(const o of list){
    // Keep withdrawals until the current revision has been chosen.
    if(!o)continue;
    const spec=App.extractPriceSpec([o.name,o.brand,o.note].filter(Boolean).join(" "));
    _supIndexed.push({raw:o,price:App.kopeks(o.price)/100,productId:o.productId||"",spec});
  }
  return _supIndexed;
}

function resolveOur(item){
  const rpcPrice=(item.ourPrice!=null&&Number.isFinite(Number(item.ourPrice))&&Number(item.ourPrice)>0)?Number(item.ourPrice):0;
  const rpcStock=item.ourStock!=null?Number(item.ourStock):null;
  const prods=(S&&Array.isArray(S.products))?S.products:[];
  const mLow=normText(item.model),mShort=mLow.replace(/^samsung\s+/,"");
  let minPrice=Infinity,minCost=Infinity,totalStock=0,foundPrice=false,foundAny=false,primaryId="";
  const productIds=[];

  if(prods.length&&mShort){
    const memLow=normText(item.memory),varLow=String(item.variant||"").toLowerCase(),colLow=normText(item.color);
    const hasProSuffix=/(?<![a-zа-я0-9])(pro|max|plus|mini|air|ultra|fe|edge)(?![a-zа-я0-9])/.test(mLow);
    const isProNotMax=/(?<![a-zа-я0-9])pro(?![a-zа-я0-9])/.test(mLow)&&!/(?<![a-zа-я0-9])max(?![a-zа-я0-9])/.test(mLow);
    for(const p of prods){
      if(!p||p.archived||(p.condition&&p.condition!=="new"&&p.condition!=="Новый"))continue;
      const blob=normText([p.name,p.model,p.memory,p.color,p.attrs?JSON.stringify(p.attrs):""].filter(Boolean).join(" "));
      if(ACCESSORY_RE.test(blob))continue;
      if(!hasWord(blob,mShort))continue;
      if(!hasProSuffix){
        const escM=mShort.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
        if(new RegExp("(?<![a-zа-я0-9])"+escM+"\\s+(pro|max|plus|mini|air|ultra|fe|edge)(?![a-zа-я0-9])").test(blob))continue;
      }
      if(isProNotMax&&/(?<![a-zа-я0-9])pro\s+max(?![a-zа-я0-9])/.test(blob))continue;
      if(memLow&&!hasWord(blob,memLow))continue;
      if(varLow==="sim+esim"&&!/(?:sim|сим)\s*[+/&]\s*(?:e-?sim|е-?сим)/.test(blob))continue;
      if(varLow==="esim"&&(!/(?<![a-zа-я0-9])(?:e-?sim|е-?сим)(?![a-zа-я0-9])/.test(blob)||/(?:sim|сим)\s*[+/&]\s*(?:e-?sim|е-?сим)/.test(blob)))continue;
      if(varLow==="2 sim"&&!/(?<![a-zа-я0-9])(?:2|dual)\s*(?:nano-?)?(?:sim|сим)(?![a-zа-я0-9])/.test(blob))continue;
      if(colLow&&colLow!=="цвет не указан"){
        const aliases=COLOR_ALIASES[colLow]||[];
        if(!blob.includes(colLow)&&!aliases.some(a=>blob.includes(a)))continue;
      }
      foundAny=true;
      if(p.id){
        productIds.push(p.id);
        if(!primaryId)primaryId=p.id;
      }
      const pr=num(p.price);
      if(pr>0){
        foundPrice=true;
        if(pr<minPrice){minPrice=pr;if(p.id)primaryId=p.id;}
      }
      const cVal=num(p.cost)||num(p.lastCost);
      if(cVal>0&&cVal<minCost)minCost=cVal;
      if(p.stock&&typeof p.stock==="object"){
        for(const q of Object.values(p.stock))if(num(q)>0)totalStock+=num(q);
      }
    }
  }

  const finalPrice=rpcPrice||(foundPrice?minPrice:0);
  const finalStock=rpcStock!=null?rpcStock:(foundAny?totalStock:null);
  const finalCost=minCost<Infinity?Math.round(minCost):0;
  if(!(finalPrice>0)&&!foundAny)return null;
  return {
    price:finalPrice,
    hasPrice:finalPrice>0,
    stock:finalStock,
    cost:finalCost,
    primaryId,
    productIds
  };
}

function resolveSuppliers(item,our){
  if(!App.can||!App.can("cost"))return null;
  const indexed=getIndexedSupplierPrices();
  const crmCost=our&&our.cost>0?our.cost:0;
  if(!indexed.length&&!(crmCost>0))return null;

  const itemSpec=App.extractPriceSpec({
    name:[item.model,item.memory,item.variant,item.color].filter(Boolean).join(" "),
    model:item.model,
    memory:item.memory,
    color:item.color
  });
  const varLow=String(item.variant||"").toLowerCase();
  const itemSim=varLow==="sim+esim"?"sim+esim":varLow==="esim"?"esim":varLow==="2 sim"?"2 sim":itemSpec.sim;
  const pidSet=new Set((our&&our.productIds)||[]);

  const matches=[],now=Date.now();
  itemSpec.sim=itemSim;
  if(indexed.length&&itemSpec.modelKey){
    const candidates=indexed.filter(e=>e.spec.modelKey===itemSpec.modelKey);
    for(const entry of latestQuotes(candidates,now)){
      const linked=Boolean(entry.productId&&pidSet.has(entry.productId));
      if(entry.productId&&!linked)continue;
      if(!usableSupplierOffer(entry.raw,itemSpec,now,entry.spec))continue;
      const supObj=entry.raw.supplierId&&App.byId?App.byId("suppliers",entry.raw.supplierId):null;
      matches.push({
        id:entry.raw.id,
        supplierId:entry.raw.supplierId||"",
        supplierName:(supObj&&supObj.name)||"Поставщик",
        price:entry.price,
        name:entry.raw.name||"",
        stock:entry.raw.stock||"",
        note:entry.raw.note||"",
        publishedAt:entry.raw.publishedAt,validUntil:entry.raw.validUntil,
        exactColor:Boolean(itemSpec.color&&entry.spec.color===itemSpec.color),
        linked
      });
    }
  }

  const pool=matches;
  pool.sort((a,b)=>a.price-b.price||Number(b.linked)-Number(a.linked)||a.supplierName.localeCompare(b.supplierName,"ru"));

  // Оставляем лучшее предложение от каждого поставщика, чтобы список был чистым и наглядным
  const bySup=new Map();
  for(const m of pool){
    const key=m.supplierId||("n:"+m.supplierName+":"+m.name);
    if(!bySup.has(key)||m.price<bySup.get(key).price)bySup.set(key,m);
  }
  const supOffers=[...bySup.values()].sort((a,b)=>a.price-b.price);
  const bestSup=supOffers[0]||null;
  const effCost=bestSup?bestSup.price:crmCost;
  if(!bestSup&&!(crmCost>0))return null;
  return {
    bestSup,
    supOffers,
    crmCost,
    effCost,
    sourceLabel:bestSup?bestSup.supplierName:"Склад CRM"
  };
}

function offerState(o,now){
  if(usable(o,now))return ["Подтверждена","ok"];
  if(o.sourceError)return ["Источник не обновился","warn"];
  if(!fresh(o.checkedAt,now))return ["Устарела или не проверена","warn"];
  if(!o.inStock)return ["Нет в наличии","mute"];
  return ["Условия не подтверждены","warn"];
}

function enrichItems(rawItems,now){
  return (rawItems||[]).map((item,idx)=>{
    const offers=[...(item.offers||[])].sort((a,b)=>Number(usable(b,now))-Number(usable(a,now))||a.price-b.price||String(a.shop||"").localeCompare(String(b.shop||"")));
    const best=offers.find(o=>usable(o,now))||null;
    const iphoriya=offers.find(o=>isIphoriyaShop(o.shop)&&usable(o,now))||offers.find(o=>isIphoriyaShop(o.shop)&&o.inStock)||offers.find(o=>isIphoriyaShop(o.shop))||null;
    const ourFull=resolveOur(item);
    const our=(ourFull&&ourFull.hasPrice)?ourFull:null;
    const sup=resolveSuppliers(item,ourFull);
    const spread=(best&&sup&&sup.effCost>0)?(best.price-sup.effCost):null;
    const spreadPct=(spread!=null&&sup.effCost>0)?Math.round((spread/sup.effCost)*100):null;
    return {item,idx,offers,best,iphoriya,our,ourFull,sup,spread,spreadPct};
  });
}

function filterAndSort(enriched,state){
  let list=enriched;
  if(state.filter==="confirmed")list=list.filter(x=>Boolean(x.best));
  else if(state.filter==="ours")list=list.filter(x=>Boolean(x.our));
  else if(state.filter==="has_sup")list=list.filter(x=>Boolean(x.sup&&x.sup.bestSup));
  else if(state.filter==="profitable")list=list.filter(x=>x.spread!=null&&x.spread>=3000);
  else if(state.filter==="dumping")list=list.filter(x=>x.spread!=null&&x.spread<0);

  if(state.sort==="price_asc"){
    list=[...list].sort((a,b)=>(a.best?a.best.price:Infinity)-(b.best?b.best.price:Infinity)||a.idx-b.idx);
  }else if(state.sort==="price_desc"){
    list=[...list].sort((a,b)=>(b.best?b.best.price:-1)-(a.best?a.best.price:-1)||a.idx-b.idx);
  }else if(state.sort==="diff_desc"){
    list=[...list].sort((a,b)=>{
      const da=(a.our&&a.best)?Math.abs(a.our.price-a.best.price):-1;
      const db=(b.our&&b.best)?Math.abs(b.our.price-b.best.price):-1;
      return db-da||a.idx-b.idx;
    });
  }else if(state.sort==="sup_asc"){
    list=[...list].sort((a,b)=>((a.sup&&a.sup.effCost)||Infinity)-((b.sup&&b.sup.effCost)||Infinity)||a.idx-b.idx);
  }else if(state.sort==="spread_desc"){
    list=[...list].sort((a,b)=>(b.spread!=null?b.spread:-1e9)-(a.spread!=null?a.spread:-1e9)||a.idx-b.idx);
  }
  return list;
}

function fmtSignedRub(v){
  const n=Math.round(num(v));
  return (n>0?"+":"")+rub.format(n);
}

function renderExpandedCostIntel(entry,now,snapshotFresh){
  const canCost=App.can&&App.can("cost");
  if(!canCost)return "";
  const {best,iphoriya,our,ourFull,sup,spread,spreadPct}=entry;
  const bestSup=sup&&sup.bestSup;
  const crmCost=sup?sup.crmCost:(ourFull&&ourFull.cost>0?ourFull.cost:0);
  const effCost=sup?sup.effCost:crmCost;
  const hasAnySprices=Array.isArray(S?.sprices)&&S.sprices.length>0;

  // Если ни прайсов, ни закупки CRM по этой позиции нет — показываем компактную подсказку только когда прайсы вообще не загружены
  if(!bestSup&&!(crmCost>0)&&!our){
    if(hasAnySprices)return "";
    return `<div class="market-sup-empty">
      <span class="muted">Прайсы поставщиков ещё не загружены — загрузите Excel/CSV, чтобы видеть закупку и маржу рядом с каждым конкурентом.</span>
      ${App.can("stock")?`<button type="button" class="btn sm" data-act="spImport">Загрузить прайс</button>`:""}
    </div>`;
  }

  const ourMargin=(our&&effCost>0)?(our.price-effCost):null;
  const ourMarginPct=(ourMargin!=null&&effCost>0)?Math.round((ourMargin/effCost)*100):null;
  const iphSpread=(iphoriya&&effCost>0)?(iphoriya.price-effCost):null;

  const summaryGrid=`<div class="market-intel-grid" aria-label="Сверка закупки, нашей цены и рынка">
    <div class="market-intel-box is-buy">
      <span>Закупка у поставщика</span>
      <strong>${bestSup?esc(rub.format(bestSup.price)) :"Нет подтверждённой цены"}</strong>
      <small>${bestSup?`${esc(bestSup.supplierName)}${sup.supOffers.length>1?` · ещё ${sup.supOffers.length-1} пост.`:""}`:(crmCost>0?`На складе CRM: ${esc(rub.format(crmCost))}` :"Проверьте наличие и срок прайса")}</small>
    </div>
    <div class="market-intel-box">
      <span>Себестоимость в CRM</span>
      <strong>${crmCost>0?esc(rub.format(crmCost)):"—"}</strong>
      <small>${ourFull&&ourFull.stock!=null?`Остаток у нас: ${ourFull.stock} шт.`:"Нет на складе"}</small>
    </div>
    <div class="market-intel-box">
      <span>Наша розница iCase</span>
      <strong>${our?esc(rub.format(our.price)):"Не задана"}</strong>
      <small class="${ourMargin!=null?(ourMargin<0?"badc":"okc"):""}">${
        ourMargin!=null?`Маржа ${esc(fmtSignedRub(ourMargin))} (${ourMarginPct}%)`:(ourFull&&ourFull.primaryId?"Откройте товар для цены":"Товар не заведён")
      }</small>
    </div>
    <div class="market-intel-box">
      <span>${iphoriya?"Запас к iPhoriya":"Запас к минимуму рынка"}</span>
      <strong class="${(iphSpread??spread)!=null?((iphSpread??spread)<0?"badc":"okc"):""}">${
        iphSpread!=null?esc(fmtSignedRub(iphSpread)):spread!=null?esc(fmtSignedRub(spread)):"—"
      }</strong>
      <small>${
        iphoriya?`iPhoriya: ${esc(rub.format(iphoriya.price))}`:(best&&snapshotFresh?`Мин. рынка: ${esc(rub.format(best.price))}`:"Нет свежей цены рынка")
      }</small>
    </div>
  </div>`;

  const supList=(sup&&sup.supOffers.length)
    ?`<div class="market-sup-section">
        <div class="market-sec-head">
          <span>Цены поставщиков (${sup.supOffers.length})</span>
          ${ourFull&&ourFull.primaryId?`<button type="button" class="btn sm ghost" data-act="openProduct" data-id="${esc(ourFull.primaryId)}">Карточка товара →</button>`:""}
        </div>
        <ul class="market-sup-list" aria-label="Предложения поставщиков">
          ${sup.supOffers.slice(0,6).map((s,i)=>{
            const delta=i>0?s.price-sup.supOffers[0].price:0;
            const vsMkt=best?best.price-s.price:null;
            return `<li>
              <div class="market-sup-info">
                <div><strong>${esc(s.supplierName)}</strong> ${i===0?'<span class="pill ok sm">лучшая закупка</span>':`<span class="pill mute sm">+${esc(rub.format(delta))}</span>`}${!s.exactColor?' <span class="pill mute sm">общий цвет</span>':""}</div>
                <small>${esc(s.name)}${s.stock?` · наличие: ${esc(s.stock)}`:""} · опубликовано ${sourceDate.format(Date.parse(s.publishedAt))} · действует до ${sourceDate.format(Date.parse(s.validUntil))} МСК</small>
              </div>
              <div class="market-sup-right">
                <strong>${esc(rub.format(s.price))}</strong>
                ${vsMkt!=null?`<small class="${vsMkt<0?"badc":"okc"}">${vsMkt>=0?`запас до рынка +${esc(rub.format(vsMkt))}`:`дороже рынка на ${esc(rub.format(Math.abs(vsMkt)))}`}</small>`:""}
                <button type="button" class="btn sm ghost" data-act="spOpen" data-id="${esc(s.id)}">Прайс</button>
              </div>
            </li>`;
          }).join("")}
        </ul>
      </div>`
    :(ourFull&&ourFull.primaryId
      ?`<div class="market-sup-empty"><span class="muted">Нет подтверждённой цены для этой конфигурации. Проверьте вариант, наличие и срок прайса (учётная закупка CRM: ${crmCost>0?esc(rub.format(crmCost)):"не задана"}).</span><button type="button" class="btn sm ghost" data-act="openProduct" data-id="${esc(ourFull.primaryId)}">К товару →</button></div>`
      :"");

  return summaryGrid+supList;
}

function cards(enrichedList,now,snapshotFresh){
  if(!enrichedList.length)return "";
  const canCost=App.can&&App.can("cost");
  return enrichedList.map(entry=>{
    const {item,offers,best,our,sup,spread,spreadPct}=entry;
    const specs=[item.memory,item.variant,item.color].filter(Boolean).join(" · ");
    const inStockCount=offers.filter(o=>usable(o,now)).length;
    const diff=our&&best?our.price-best.price:null;
    const diffPill=our&&best&&snapshotFresh
      ?(diff===0?'<span class="pill ok">В рынке</span>':diff<0?'<span class="pill ok">Мы дешевле</span>':'<span class="pill warn">Мы дороже</span>')
      :"";

    const summarySupBadge=(canCost&&sup&&sup.effCost>0)
      ?`<span class="market-buy-summary">
          <span class="market-buy-line">Закупка <strong>${esc(rub.format(sup.effCost))}</strong></span>
          <small>${esc(sup.sourceLabel)}${sup.supOffers.length>1?` +${sup.supOffers.length-1}`:""}${
            spread!=null&&snapshotFresh
              ?` · <b class="${spread<0?"badc":"okc"}">${spread>=0?"маржа +"+esc(rub.format(spread)):"ниже зак. "+esc(fmtSignedRub(spread))}${spreadPct!=null?` (${spreadPct}%)`:""}</b>`
              :""
          }</small>
        </span>`
      :"";

    return `<details class="market-card ${canCost&&sup?"has-sup":""}">
      <summary><span class="market-name"><strong>${esc(item.model)}</strong>${specs?`<small>${esc(specs)}${inStockCount?` · в наличии у ${inStockCount} маг.`:""}</small>`:""}</span>
        ${summarySupBadge}
        <span class="market-best">${best?`<strong>${esc(rub.format(best.price))}</strong><small>рынок от ${esc(best.shop)}</small>`:'<small>Нет подтверждённой цены</small>'}</span>
      </summary>
      ${our?`<p class="market-ours"><span>Цена iCase в срезе <strong>${esc(rub.format(our.price))}</strong>${our.stock!=null&&our.stock>0?` <span class="pill ok">у нас ${our.stock} шт.</span>`:""} ${diffPill}</span>${
        best&&snapshotFresh?`<small>${diff===0?"Совпадает с ценой конкурента":`На ${esc(rub.format(Math.abs(diff)))} ${diff>0?"дороже":"дешевле"} минимума`}</small>`:""
      }</p>`:""}
      ${renderExpandedCostIntel(entry,now,snapshotFresh)}
      <div class="market-sec-head market-comp-head"><span>Розничные предложения конкурентов (${offers.length})</span></div>
      <ul class="market-offers" aria-label="Предложения магазинов">${offers.map(o=>{
        const [label,style]=offerState(o,now);
        const vsSup=(canCost&&sup&&sup.effCost>0&&o.price>0)?(o.price-sup.effCost):null;
        return `<li><div><strong>${esc(o.shop)}</strong><small>${o.shop==="GStore52"?"Опубликовано":"Проверено"} ${esc(stamp(o.checkedAt))}${vsSup!=null?` · к закупке ${vsSup>=0?"+"+esc(rub.format(vsSup)):esc(fmtSignedRub(vsSup))}`:""}</small></div>
          <div class="market-offer-price"><strong>${esc(rub.format(o.price))}</strong><span class="pill ${style}">${label}</span></div></li>`;
      }).join("")}</ul>
    </details>`;
  }).join("");
}

const VIEW="market";
let current,version=0,debounceTimer=null,pollTimer=null,supLoadedForUser=null;
function clearTimers(){
  if(debounceTimer){clearTimeout(debounceTimer);debounceTimer=null;}
  if(pollTimer){clearTimeout(pollTimer);pollTimer=null;}
}
function data(){
  if(!current||current.user!==App.me.id){
    ++version;clearTimers();
    current={user:App.me.id,draft:"",query:null,loading:false,response:null,error:"",
      sources:[],collectorRunning:false,refreshing:false,refreshMessage:"",filter:"all",sort:"default"};
  }
  return current;
}

function renderKpis(state,now,enriched,filtered){
  const res=state.response;
  const srcs=state.sources||[];
  const okSrc=srcs.filter(s=>s.status==="ok").length;
  const totalSrc=srcs.length||4;
  const isFresh=res?.sourceAt?fresh(res.sourceAt,now):false;
  const totalVars=Number(res?.totalVariants)||enriched.length||0;
  const confirmedCnt=enriched.filter(x=>Boolean(x.best)).length;
  const ourCnt=enriched.filter(x=>Boolean(x.our)).length;
  const canCost=App.can&&App.can("cost");
  const supMatchedCnt=canCost?enriched.filter(x=>Boolean(x.sup&&x.sup.bestSup)).length:0;
  const totalSprices=canCost&&Array.isArray(S?.sprices)?S.sprices.length:0;

  return `<div class="tiles market-kpi">
    <div class="tile"><span>Последний срез</span><b class="num">${res?.sourceAt?esc(stamp(res.sourceAt)):"Не собран"}</b><small>${
      state.collectorRunning?"Идёт фоновый сбор…":!res?.sourceAt?"Нажмите «Обновить цены»":isFresh?"Актуален (до 24 ч)":"Данные старше 24 ч"
    }</small></div>
    <div class="tile"><span>Площадки конкурентов</span><b class="num">${srcs.length?`${okSrc} из ${totalSrc}`:`0 из ${totalSrc}`}</b><small>${
      res?.failedSources?`С ошибками: ${res.failedSources}`:srcs.length?"Все площадки отвечают":"Ожидают опроса"
    }</small></div>
    <div class="tile"><span>Моделей</span><b class="num">${filtered.length}${totalVars&&totalVars!==filtered.length?` / ${totalVars}`:""}</b><small>Подтверждён минимум: ${confirmedCnt}</small></div>
    ${canCost
      ?`<div class="tile"><span>Закупка поставщиков</span><b class="num ${supMatchedCnt?"okc":""}">${supMatchedCnt} совп.</b><small>${totalSprices?`В прайсах: ${totalSprices} поз. · у нас: ${ourCnt}`:"Загрузите прайсы в «Поставщики»"}</small></div>`
      :`<div class="tile"><span>Подтверждён минимум</span><b class="num">${confirmedCnt}</b><small>${ourCnt?`Сопоставлено с iCase: ${ourCnt}`:"Свежие цены в наличии"}</small></div>`}
  </div>`;
}

function activeMarketOptions(state){
  const n=Number(Boolean(state.filter&&state.filter!=="all"))+Number(Boolean(state.sort&&state.sort!=="default"));
  return n?` · ${n}`:"";
}
function renderToolbar(state,enriched){
  if(!enriched.length)return "";
  const canCost=App.can&&App.can("cost");
  const confirmedCnt=enriched.filter(x=>Boolean(x.best)).length;
  const ourCnt=enriched.filter(x=>Boolean(x.our)).length;
  const supCnt=canCost?enriched.filter(x=>Boolean(x.sup&&x.sup.bestSup)).length:0;
  const dumpCnt=canCost?enriched.filter(x=>x.spread!=null&&x.spread<0).length:0;

  return `<div class="market-toolbar">
    <div class="market-filter-pills" role="group" aria-label="Фильтр предложений">
      <button type="button" class="chip ${state.filter==="all"?"on":""}" data-mfilter="all">Все <b class="num">${enriched.length}</b></button>
      <button type="button" class="chip ${state.filter==="confirmed"?"on":""}" data-mfilter="confirmed">Подтверждённые <b class="num">${confirmedCnt}</b></button>
      ${canCost&&(supCnt||state.filter==="has_sup")?`<button type="button" class="chip ${state.filter==="has_sup"?"on":""}" data-mfilter="has_sup">С ценой поставщика <b class="num">${supCnt}</b></button>`:""}
      ${ourCnt||state.filter==="ours"?`<button type="button" class="chip ${state.filter==="ours"?"on":""}" data-mfilter="ours">Есть у нас <b class="num">${ourCnt}</b></button>`:""}
      ${canCost&&(dumpCnt||state.filter==="dumping")?`<button type="button" class="chip ${state.filter==="dumping"?"on":""}" data-mfilter="dumping">Рынок ниже закупки <b class="num">${dumpCnt}</b></button>`:""}
    </div>
    <select id="marketSort" class="market-sort" aria-label="Сортировка предложений">
      <option value="default" ${state.sort==="default"?"selected":""}>По модели</option>
      <option value="price_asc" ${state.sort==="price_asc"?"selected":""}>Рынок дешевле</option>
      <option value="price_desc" ${state.sort==="price_desc"?"selected":""}>Рынок дороже</option>
      <option value="diff_desc" ${state.sort==="diff_desc"?"selected":""}>Разница с iCase</option>
      ${canCost?`<option value="sup_asc" ${state.sort==="sup_asc"?"selected":""}>Закупка дешевле</option>
      <option value="spread_desc" ${state.sort==="spread_desc"?"selected":""}>Маржа к рынку ↓</option>`:""}
    </select>
  </div>`;
}

function results(state,now){
  if(state.error)return {status:state.error,html:"",kpis:renderKpis(state,now,[],[]),toolbar:""};
  if(state.loading)return {
    status:state.query?"Ищем предложения…":"Проверяем последнее обновление…",
    html:"",
    kpis:renderKpis(state,now,[],[]),
    toolbar:"",
  };
  const res=state.response;
  if(!res?.sourceAt){
    const msg=state.query===null?"":state.collectorRunning
      ?"Цены ещё не собраны · идёт фоновый сбор прайсов, страница обновится автоматически."
      :"Цены ещё не собраны. Проверьте статус источников или запустите обновление.";
    return {status:msg,html:"",kpis:renderKpis(state,now,[],[]),toolbar:""};
  }
  const isFresh=fresh(res.sourceAt,now),rawItems=res.items||[];
  const enriched=enrichItems(rawItems,now);
  const filtered=filterAndSort(enriched,state);
  const parts=[`Срез от ${stamp(res.sourceAt)}`];
  if(!isFresh)parts.push("данные устарели");
  if(res.failedSources)parts.push(`источников с ошибками — ${res.failedSources}`);
  if(state.query)parts.push(rawItems.length?`вариантов ${rawItems.length}${res.more?"+ (уточни поиск)":""}`:"ничего не найдено");
  else parts.push(rawItems.length?`показано ${filtered.length}${res.totalVariants?` из ${res.totalVariants}`:""}`:"введи модель для поиска");
  const emptyFiltered=rawItems.length&&!filtered.length
    ?`<div class="card empty">В выбранном фильтре нет позиций. <button type="button" class="btn sm" data-mfilter="all">Показать все (${rawItems.length})</button></div>`
    :"";
  return {
    status:parts.join(" · "),
    html:emptyFiltered||cards(filtered,now,isFresh),
    kpis:renderKpis(state,now,enriched,filtered),
    toolbar:renderToolbar(state,enriched),
  };
}

function sourceList(sources){
  if(!sources?.length)return `<ul class="market-sources">${["iPhoriya","Апгрейд Дзержинск","Hi Store (Самара)","GStore52"].map(n=>`<li><strong>${esc(n)}</strong><span class="pill">Ожидает первого сбора</span><small>Источник подключён</small></li>`).join("")}</ul>`;
  return `<ul class="market-sources">${sources.map(s=>`<li><strong>${esc(s.name)}</strong>
    <span class="pill ${s.status==="ok"?"ok":"warn"}">${s.status==="ok"?"Сбор выполнен":"Ошибка источника"}</span>
    <small>${s.checkedAt?`Последний успешный сбор ${esc(stamp(s.checkedAt))} · предложений ${Number(s.count)||0}`:"Успешного сбора ещё не было"}${s.error?` · ${esc(s.error)}`:""}</small>
    ${s.id==="gstore52"?"<small>Для сравнения важна дата публикации прайса. Она указана у цены.</small>":""}
  </li>`).join("")}</ul>`;
}

function renderChips(draft){
  const cur=String(draft||"").trim().toLowerCase();
  return QUICK_CHIPS.map(([label,q])=>
    `<button type="button" class="chip ${cur===q.toLowerCase()?"on":""}" data-mchip="${esc(q)}">${esc(label)}</button>`
  ).join("");
}

function repaint(){
  const status=document.getElementById("marketPriceStatus"),block=document.getElementById("marketPriceResults");
  if(!status||!block)return;
  const state=data(),view=results(state,Date.now());
  status.textContent=view.status;
  block.innerHTML=view.html;
  block.setAttribute("aria-busy",String(state.loading));
  const kpiBox=document.getElementById("marketKpis");
  if(kpiBox)kpiBox.innerHTML=view.kpis;
  const tbBox=document.getElementById("marketToolbar");
  if(tbBox)tbBox.innerHTML=view.toolbar;
  const active=document.getElementById("marketActive");
  if(active)active.textContent=activeMarketOptions(state);
  const chipBox=document.getElementById("marketChips");
  if(chipBox)chipBox.innerHTML=renderChips(state.draft);
  const clearBtn=document.getElementById("marketClear");
  if(clearBtn)clearBtn.hidden=!state.draft.trim();
  const srcBody=document.getElementById("marketSourcesBody");
  if(srcBody)srcBody.innerHTML=sourceList(state.sources);
  const button=document.getElementById("marketRefresh");
  if(button){button.disabled=state.refreshing;button.textContent=state.refreshing?"Собираем цены…":"Обновить цены";}
  const refSt=document.getElementById("marketRefreshStatus");
  if(refSt)refSt.textContent=state.refreshMessage;
}

async function search(query){
  const state=data(),request=++version;
  if(pollTimer){clearTimeout(pollTimer);pollTimer=null;}
  state.query=query;state.response=null;state.error="";
  if(query.length===1){state.loading=false;state.error="Введи хотя бы два символа.";repaint();return;}
  state.loading=true;repaint();
  const [values,progress]=await Promise.allSettled([
    App.api.rpc("market_prices_search",{p_query:query}),
    App.api.rpc("market_collect_status",{}),
  ]);
  if(version!==request||state.user!==App.me.id)return;
  state.loading=false;
  if(values.status==="fulfilled")state.response=values.value;
  else state.error="Не удалось загрузить цены. Попробуй ещё раз.";
  if(progress.status==="fulfilled"){
    state.sources=progress.value?.sources||[];
    state.collectorRunning=Boolean(progress.value?.running);
  }else{
    state.collectorRunning=false;
  }
  repaint();
  if(state.collectorRunning&&!state.refreshing&&App.ui?.view===VIEW){
    pollTimer=setTimeout(()=>{
      if(App.ui?.view===VIEW&&state.user===App.me.id&&!state.refreshing)search(state.query??"");
    },5000);
  }
}

async function refreshMarket(){
  const state=data();
  if(state.refreshing||!App.can("reports"))return;
  if(pollTimer){clearTimeout(pollTimer);pollTimer=null;}
  state.refreshing=true;state.refreshMessage="Сбор из 4 источников может занять 10–30 секунд…";repaint();
  try{
    const r=await App.api.invoke("market-refresh",{});
    App.invalidateMarketCatalog();
    if(state.user!==App.me.id)return;
    state.refreshMessage=r?.busy?"Цены уже собираются или недавно обновлялись.":r?.updated?
      `Обновлено источников — ${r.updated}. Не обновилось — ${r.failed}.`:"Источники не обновились. Последние цены сохранены.";
    await search(state.draft.trim().length===1?(state.query||""):state.draft.trim());
  }catch(e){
    const code=e?.code||e?.status||e?.context?.status;
    const msg=String(e?.message||e?.error||e?.context?.statusText||"").trim();
    const detail=[code&&`код ${code}`,msg].filter(Boolean).join(": ");
    state.refreshMessage=detail?`Не удалось обновить цены (${detail}). Попробуйте позже.`:"Не удалось обновить цены. Попробуйте позже.";
  }finally{
    if(state.user===App.me.id){state.refreshing=false;repaint();}
  }
}

TITLES[VIEW]="Цены конкурентов";
VIEWS[VIEW]={
  ownSearch:true,
  actions:()=>(App.can("cost")&&App.can("stock")?'<button type="button" class="btn" data-act="spImport">Загрузить прайс</button>':"")+(App.can("cost")&&VIEWS.pricing?'<a class="btn pri" href="#pricing">Анализ наших цен</a>':""),
  render(){
    const state=data(),view=results(state,Date.now());
    const canRefresh=App.can("reports");
    const canCost=App.can("cost");

    const hasSuppliersView=canCost&&Boolean(VIEWS.suppliers);
    return `<section class="market-page" aria-label="Розничные цены конкурентов">

      <div class="card market-search-panel">
        <div class="market-search-row">
          <form class="market-search" id="marketPriceForm">
            <label class="sr-only" for="marketPriceQuery">Модель, память или версия</label>
            <div class="market-input-wrap">
              <input id="marketPriceQuery" type="search" maxlength="100" placeholder="iPhone 17 Pro 256" autocomplete="off" value="${esc(state.draft)}">
              <button type="button" id="marketClear" class="market-clear" aria-label="Очистить поиск" ${state.draft.trim()?"":"hidden"}>${App.ico("x","sm")}</button>
            </div>
            <button class="btn pri" type="submit">Найти</button>
          </form>
          <div class="market-actions">
            ${hasSuppliersView?`<a class="btn sm" href="#suppliers">Прайсы${Array.isArray(S?.sprices)&&S.sprices.length?` (${S.sprices.length})`:""}</a>`:""}
            ${canRefresh?`<button id="marketRefresh" class="btn sm" type="button" ${state.refreshing?"disabled":""}>${state.refreshing?"Собираем цены…":"Обновить цены"}</button>`:""}
          </div>
        </div>
        ${canRefresh?`<p id="marketRefreshStatus" class="market-status muted" role="status">${esc(state.refreshMessage)}</p>`:""}
        <details id="marketFilters">
          <summary>Модели и фильтры<span id="marketActive">${activeMarketOptions(state)}</span></summary>
        <div class="market-chips" id="marketChips" role="group" aria-label="Быстрый выбор модели">${renderChips(state.draft)}</div>
        <div id="marketToolbar">${view.toolbar}</div>
        </details>
        <p class="market-status muted" id="marketPriceStatus" role="status">${esc(view.status)}</p>
      </div>
      <details class="card market-sources-panel" id="marketSources">
        <summary>Источники цен</summary>
        <div id="marketKpis">${view.kpis}</div>
        <div id="marketSourcesBody">${sourceList(state.sources)}</div>
      </details>
      <div class="market-results" id="marketPriceResults" aria-busy="${state.loading}">${view.html}</div>
    </section>`;
  },
  after(){
    const state=data(),page=document.querySelector(".market-page");
    const form=document.getElementById("marketPriceForm"),input=document.getElementById("marketPriceQuery");
    // Подгружаем прайсы поставщиков, если пользователь зашёл из рабочего места «Касса» (?ws=pos), где sprices отложены
    if(App.can&&App.can("cost")&&typeof App.reload==="function"&&supLoadedForUser!==App.me?.id&&(!Array.isArray(S?.sprices)||!S.sprices.length)){
      supLoadedForUser=App.me?.id||"loaded";
      Promise.resolve(App.reload(["suppliers","sprices"],{render:false})).then(()=>{if(App.ui?.view===VIEW)repaint();}).catch(()=>{});
    }
    input.addEventListener("input",()=>{
      state.draft=input.value;
      const clearBtn=document.getElementById("marketClear");
      if(clearBtn)clearBtn.hidden=!state.draft.trim();
      if(debounceTimer)clearTimeout(debounceTimer);
      const q=input.value.trim();
      if(q.length===0||q.length>=2){
        debounceTimer=setTimeout(()=>{debounceTimer=null;if(q!==state.query)search(q);},280);
      }
    });
    form.addEventListener("submit",e=>{
      e.preventDefault();
      if(debounceTimer){clearTimeout(debounceTimer);debounceTimer=null;}
      search(input.value.trim());
    });
    document.getElementById("marketClear")?.addEventListener("click",()=>{
      if(debounceTimer){clearTimeout(debounceTimer);debounceTimer=null;}
      input.value="";state.draft="";
      search("");
      input.focus();
    });
    page?.addEventListener("click",e=>{
      const chip=e.target.closest("[data-mchip]");
      if(chip){
        if(debounceTimer){clearTimeout(debounceTimer);debounceTimer=null;}
        const q=chip.getAttribute("data-mchip")||"";
        document.getElementById("marketFilters").open=false;
        input.value=q;state.draft=q;
        search(q);
        return;
      }
      const flt=e.target.closest("[data-mfilter]");
      if(flt){
        state.filter=flt.getAttribute("data-mfilter")||"all";
        repaint();
      }
    });
    page?.addEventListener("change",e=>{
      if(e.target.id==="marketSort"){
        state.sort=e.target.value||"default";
        repaint();
      }
    });
    document.getElementById("marketRefresh")?.addEventListener("click",refreshMarket);
    if(state.query===null)search("");
  }
};
})();
