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
const usable=(o,now)=>Boolean(o&&o.inStock&&o.eligible&&fresh(o.checkedAt,now));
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
  if(/(?:nano[\s-]*)?(?:sim|сим)\s*[+/&]\s*(?:e[\s-]*sim|е[\s-]*сим)/.test(blob))return "sim+esim";
  if(/(?<![a-zа-я0-9])(?:2|dual)\s*(?:nano[\s-]*)?(?:sim|сим)(?![a-zа-я0-9])/.test(blob)&&!/(?:dual|2)\s*e[\s-]*sim/.test(blob))return "2 sim";
  if(/(?<![a-zа-я0-9])(?:dual\s*)?(?:e[\s-]*sim|е[\s-]*сим)(?![a-zа-я0-9])/.test(blob))return "esim";
  return "";
}
function extractMemory(blob){
  const m=blob.match(/(?:\/|\s|^)((?:64|128|256|512)gb|[12]tb)(?![a-zа-я0-9])/);
  if(m)return m[1];
  const any=blob.match(/(?<![a-zа-я0-9])(\d+(?:gb|tb))(?![a-zа-я0-9])/);
  return any?any[1]:"";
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
  const sg=blob.match(/(?<![a-zа-я0-9])(?:samsung\s+)?(?:galaxy\s+)?(s\d{2}|z\s*fold\s*\d+|z\s*flip\s*\d+|a\d{2})(?:\s*(\+|plus|ultra|fe|edge))?(?![a-zа-я0-9])/);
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
  const color=extractColor(normalizeDeviceWords(isObj&&input.color?input.color+" "+raw:raw));
  return {isAccessory,modelKey,memory,sim,color,blob};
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
    return {item,idx,modelKey:spec.modelKey,memory:spec.memory,sim,color:spec.color};
  });
}

App.invalidateMarketCatalog=function(){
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

function buildPriceAdvice(ourPrice,effCost,iphoriya,bestMarket){
  const refOffer=(iphoriya&&iphoriya.inStock?iphoriya:null)||bestMarket||iphoriya;
  if(!refOffer||!(num(refOffer.price)>0))return null;
  const refShop=isIphoriyaShop(refOffer.shop)?"iPhoriya":refOffer.shop;
  const refPrice=Math.round(num(refOffer.price));
  const cur=Math.round(num(ourPrice));
  const floor=Math.round(Math.max(0,num(effCost)));
  const step=refPrice>=60000?500:200;
  const diff=cur>0?cur-refPrice:null;
  const equalPrice=refPrice;
  let lowerPrice=Math.max(step,refPrice-step);
  if(cur>0&&cur<=refPrice)lowerPrice=Math.max(step,cur-step);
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
  return {
    refShop,
    refPrice,
    diff,
    step,
    status,
    suggestAction,
    headline,
    lowerPrice:roundStep(lowerPrice,10),
    equalPrice:roundStep(equalPrice,10),
    raisePrice:roundStep(raisePrice,10),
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
        usable:usable(rawOffer,now),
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
  const supBest=App.offersFor?App.offersFor(prod).find(o=>num(o.price)>0):null;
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

function resolveOur(item){
  if(item.ourPrice!=null&&Number.isFinite(Number(item.ourPrice))&&Number(item.ourPrice)>0){
    return {price:Number(item.ourPrice),stock:item.ourStock!=null?Number(item.ourStock):null};
  }
  const prods=(S&&Array.isArray(S.products))?S.products:[];
  if(!prods.length)return null;
  const mLow=normText(item.model),mShort=mLow.replace(/^samsung\s+/,"");
  if(!mShort)return null;
  const memLow=normText(item.memory),varLow=String(item.variant||"").toLowerCase(),colLow=normText(item.color);
  const hasProSuffix=/(?<![a-zа-я0-9])(pro|max|plus|mini|air|ultra|fe|edge)(?![a-zа-я0-9])/.test(mLow);
  const isProNotMax=/(?<![a-zа-я0-9])pro(?![a-zа-я0-9])/.test(mLow)&&!/(?<![a-zа-я0-9])max(?![a-zа-я0-9])/.test(mLow);
  let minPrice=Infinity,totalStock=0,found=false;
  for(const p of prods){
    if(!p||p.archived||(p.condition&&p.condition!=="new"&&p.condition!=="Новый"))continue;
    const pr=num(p.price);
    if(!(pr>0))continue;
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
    found=true;
    if(pr<minPrice)minPrice=pr;
    if(p.stock&&typeof p.stock==="object"){
      for(const q of Object.values(p.stock))if(num(q)>0)totalStock+=num(q);
    }
  }
  return found?{price:minPrice,stock:totalStock}:null;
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
    const our=resolveOur(item);
    return {item,idx,offers,best,our};
  });
}

function filterAndSort(enriched,state){
  let list=enriched;
  if(state.filter==="confirmed")list=list.filter(x=>Boolean(x.best));
  else if(state.filter==="ours")list=list.filter(x=>Boolean(x.our));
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
  }
  return list;
}

function cards(enrichedList,now,snapshotFresh){
  if(!enrichedList.length)return "";
  return enrichedList.map(({item,offers,best,our})=>{
    const specs=[item.memory,item.variant,item.color].filter(Boolean).join(" · ");
    const inStockCount=offers.filter(o=>o.inStock).length;
    const diff=our&&best?our.price-best.price:null;
    const diffPill=our&&best&&snapshotFresh
      ?(diff===0?'<span class="pill ok">В рынке</span>':diff<0?'<span class="pill ok">Мы дешевле</span>':'<span class="pill warn">Мы дороже</span>')
      :"";
    return `<details class="market-card">
      <summary><span class="market-name"><strong>${esc(item.model)}</strong>${specs?`<small>${esc(specs)}${inStockCount?` · в наличии у ${inStockCount} маг.`:""}</small>`:""}</span>
        <span class="market-best">${best?`<strong>${esc(rub.format(best.price))}</strong><small>от ${esc(best.shop)}</small>`:'<small>Нет подтверждённой цены</small>'}</span>
      </summary>
      ${our?`<p class="market-ours"><span>Цена iCase в срезе <strong>${esc(rub.format(our.price))}</strong>${our.stock!=null&&our.stock>0?` <span class="pill ok">у нас ${our.stock} шт.</span>`:""} ${diffPill}</span>${
        best&&snapshotFresh?`<small>${diff===0?"Совпадает с ценой конкурента":`На ${esc(rub.format(Math.abs(diff)))} ${diff>0?"дороже":"дешевле"} минимума`}</small>`:""
      }</p>`:""}
      <ul class="market-offers" aria-label="Предложения магазинов">${offers.map(o=>{
        const [label,style]=offerState(o,now);
        return `<li><div><strong>${esc(o.shop)}</strong><small>Проверено ${esc(stamp(o.checkedAt))}</small></div>
          <div class="market-offer-price"><strong>${esc(rub.format(o.price))}</strong><span class="pill ${style}">${label}</span></div></li>`;
      }).join("")}</ul>
    </details>`;
  }).join("");
}

const VIEW="market";
let current,version=0,debounceTimer=null,pollTimer=null;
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
  return `<div class="tiles market-kpi">
    <div class="tile"><span>Последний срез</span><b class="num">${res?.sourceAt?esc(stamp(res.sourceAt)):"Не собран"}</b><small>${
      state.collectorRunning?"Идёт фоновый сбор…":!res?.sourceAt?"Нажмите «Обновить цены»":isFresh?"Актуален (до 24 ч)":"Данные старше 24 ч"
    }</small></div>
    <div class="tile"><span>Площадки в сборе</span><b class="num">${srcs.length?`${okSrc} из ${totalSrc}`:`0 из ${totalSrc}`}</b><small>${
      res?.failedSources?`С ошибками: ${res.failedSources}`:srcs.length?"Все площадки отвечают":"Ожидают опроса"
    }</small></div>
    <div class="tile"><span>Вариантов в базе</span><b class="num">${totalVars}</b><small>На экране: ${filtered.length}</small></div>
    <div class="tile"><span>Подтверждён минимум</span><b class="num">${confirmedCnt}</b><small>${ourCnt?`Сопоставлено с iCase: ${ourCnt}`:"Свежие цены в наличии"}</small></div>
  </div>`;
}

function renderToolbar(state,enriched){
  if(!enriched.length)return "";
  const confirmedCnt=enriched.filter(x=>Boolean(x.best)).length;
  const ourCnt=enriched.filter(x=>Boolean(x.our)).length;
  return `<div class="market-toolbar">
    <div class="market-filter-pills" role="group" aria-label="Фильтр предложений">
      <button type="button" class="chip ${state.filter==="all"?"on":""}" data-mfilter="all">Все <b class="num">${enriched.length}</b></button>
      <button type="button" class="chip ${state.filter==="confirmed"?"on":""}" data-mfilter="confirmed">С подтверждённой ценой <b class="num">${confirmedCnt}</b></button>
      ${ourCnt||state.filter==="ours"?`<button type="button" class="chip ${state.filter==="ours"?"on":""}" data-mfilter="ours">Есть у нас в CRM <b class="num">${ourCnt}</b></button>`:""}
    </div>
    <select id="marketSort" class="market-sort" aria-label="Сортировка предложений">
      <option value="default" ${state.sort==="default"?"selected":""}>По модели и актуальности</option>
      <option value="price_asc" ${state.sort==="price_asc"?"selected":""}>Сначала дешевле</option>
      <option value="price_desc" ${state.sort==="price_desc"?"selected":""}>Сначала дороже</option>
      <option value="diff_desc" ${state.sort==="diff_desc"?"selected":""}>По разнице с iCase</option>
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
  else parts.push(rawItems.length?`показано ${filtered.length}${res.totalVariants?` из ${res.totalVariants}`:""} · выбери линейку или введи модель`:"введи модель для поиска");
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
    <span class="pill ${s.status==="ok"?"ok":"warn"}">${s.status==="ok"?"Обновлён":"Ошибка источника"}</span>
    <small>${s.checkedAt?`Последний успешный сбор ${esc(stamp(s.checkedAt))} · предложений ${Number(s.count)||0}`:"Успешного сбора ещё не было"}${s.error?` · ${esc(s.error)}`:""}</small>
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
  actions:()=>(App.can("cost")&&VIEWS.pricing?'<a class="btn pri" href="#pricing">Анализ наших цен</a>':""),
  render(){
    const state=data(),view=results(state,Date.now());
    const canRefresh=App.can("reports");
    const canAnalyze=App.can("cost")&&Boolean(VIEWS.pricing);
    return `<section class="market-page" aria-label="Розничные цены конкурентов">
      <div id="marketKpis">${view.kpis}</div>
      <div class="card market-search-panel">
        <div class="market-top-row">
          <p class="muted market-intro">Розничные цены на новые смартфоны из публичных каталогов и прайсов. Сравнивай одинаковые модели, память и SIM-версию с ценами iCase.</p>
          <div class="row-f wrap">
            ${canAnalyze?'<a class="btn sm" href="#pricing">Сравнить закупку, нас и iPhoriya →</a>':""}
            ${canRefresh?`<button id="marketRefresh" class="btn" type="button" ${state.refreshing?"disabled":""}>${state.refreshing?"Собираем цены…":"Обновить цены"}</button>`:""}
          </div>
        </div>
        ${canRefresh?`<p id="marketRefreshStatus" class="market-status muted" role="status">${esc(state.refreshMessage)}</p>`:""}
        <form class="market-search" id="marketPriceForm">
          <label class="sr-only" for="marketPriceQuery">Модель, память или версия</label>
          <div class="market-input-wrap">
            <input id="marketPriceQuery" type="search" maxlength="100" placeholder="iPhone 17 Pro 256" autocomplete="off" value="${esc(state.draft)}">
            <button type="button" id="marketClear" class="market-clear" aria-label="Очистить поиск" ${state.draft.trim()?"":"hidden"}>×</button>
          </div>
          <button class="btn pri" type="submit">Найти</button>
        </form>
        <div class="market-chips" id="marketChips" role="group" aria-label="Быстрый выбор модели">${renderChips(state.draft)}</div>
        <div id="marketToolbar">${view.toolbar}</div>
        <p class="market-status muted" id="marketPriceStatus" role="status">${esc(view.status)}</p>
      </div>
      <details class="card market-sources-panel" id="marketSources">
        <summary>Источники цен</summary>
        <div id="marketSourcesBody">${sourceList(state.sources)}</div>
      </details>
      <div class="market-results" id="marketPriceResults" aria-busy="${state.loading}">${view.html}</div>
    </section>`;
  },
  after(){
    const state=data(),page=document.querySelector(".market-page");
    const form=document.getElementById("marketPriceForm"),input=document.getElementById("marketPriceQuery");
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
