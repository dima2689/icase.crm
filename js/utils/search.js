/* iCase CRM · Нечёткий поиск с учётом опечаток и раскладки en <-> ru (Fuse.js) */
"use strict";
(function(){
const g=typeof globalThis!=="undefined"?globalThis:window;

const EN_LAYOUT="`qwertyuiop[]asdfghjkl;'zxcvbnm,./~QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>?";
const RU_LAYOUT="ёйцукенгшщзхъфывапролджэячсмитьбю.ЁЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,";

const EN_TO_RU=new Map();
const RU_TO_EN=new Map();
for(let i=0;i<EN_LAYOUT.length;i++){
  EN_TO_RU.set(EN_LAYOUT[i],RU_LAYOUT[i]);
  RU_TO_EN.set(RU_LAYOUT[i],EN_LAYOUT[i]);
}

const PHONETIC_PAIRS=[
  ["айфон","iphone"],
  ["айпад","ipad"],
  ["макбук","macbook"],
  ["эпл","apple"],
  ["эппл","apple"],
  ["аирподс","airpods"],
  ["эирподс","airpods"],
  ["самсунг","samsung"],
  ["гэлакси","galaxy"],
  ["галакси","galaxy"],
  ["сяоми","xiaomi"],
  ["ксиоми","xiaomi"],
  ["редми","redmi"],
  ["поко","poco"],
  ["хонор","honor"],
  ["хуавей","huawei"],
  ["пиксель","pixel"],
  ["ванплас","oneplus"],
  ["рилми","realme"],
  ["магсейф","magsafe"],
  ["тайпси","type-c"],
  ["лайтнинг","lightning"]
];

function swapLayout(str,dir="auto"){
  const s=String(str||"");
  if(!s)return "";
  let toRu="",toEn="",hasEn=false,hasRu=false;
  for(const ch of s){
    if(EN_TO_RU.has(ch)){
      toRu+=EN_TO_RU.get(ch);
      if(/[a-z]/i.test(ch))hasEn=true;
    }else toRu+=ch;
    if(RU_TO_EN.has(ch)){
      toEn+=RU_TO_EN.get(ch);
      if(/[а-яё]/i.test(ch))hasRu=true;
    }else toEn+=ch;
  }
  if(dir==="ru")return toRu;
  if(dir==="en")return toEn;
  if(hasEn&&!hasRu)return toRu;
  if(hasRu&&!hasEn)return toEn;
  return toRu!==s?toRu:toEn;
}

function replacePhonetics(text){
  let out=String(text||"").toLowerCase().replace(/ё/g,"е");
  for(const [ru,en] of PHONETIC_PAIRS){
    if(out.includes(ru))out=out.split(ru).join(en);
  }
  return out;
}

function queryVariants(raw){
  const base=String(raw||"").trim().toLowerCase().replace(/\s+/g," ");
  if(!base)return [];
  const set=new Set([base]);
  const toRu=swapLayout(base,"ru").toLowerCase();
  const toEn=swapLayout(base,"en").toLowerCase();
  if(toRu&&toRu!==base)set.add(toRu);
  if(toEn&&toEn!==base)set.add(toEn);
  for(const candidate of [...set]){
    const ph=replacePhonetics(candidate);
    if(ph&&ph!==candidate)set.add(ph);
  }
  return [...set];
}

const FUSE_OPTS={
  threshold:0.35,
  ignoreLocation:true,
  includeScore:true,
  minMatchCharLength:2
};

function createFuse(list,keys,extraOpts={}){
  if(!g.Fuse)return null;
  return new g.Fuse(list,{...FUSE_OPTS,keys,...extraOpts});
}

let prodCache={ref:null,len:-1,unitsLen:-1,whKey:"",docs:null,fuse:null};

function getProductFuse(products,categoryFn,unitCodesFn,whKey=""){
  if(!g.Fuse)return null;
  const unitsLen=g.App?.S?.units?.length||0;
  if(prodCache.ref===products&&prodCache.len===products.length&&prodCache.unitsLen===unitsLen&&prodCache.whKey===whKey&&prodCache.fuse){
    return prodCache;
  }
  const docs=products.map(p=>({
    item:p,
    name:String(p.name||""),
    sku:String(p.sku||""),
    barcode:String(p.barcode||""),
    serial:String(p.serial||""),
    brand:String(p.brand||""),
    category:String(categoryFn?categoryFn(p):""),
    codes:String(unitCodesFn?unitCodesFn(p.id):"")
  }));
  const fuse=createFuse(docs,[
    {name:"name",weight:2.0},
    {name:"codes",weight:1.8},
    {name:"serial",weight:1.6},
    {name:"sku",weight:1.5},
    {name:"barcode",weight:1.5},
    {name:"brand",weight:1.1},
    {name:"category",weight:0.9}
  ]);
  prodCache={ref:products,len:products.length,unitsLen,whKey,docs,fuse};
  return prodCache;
}

function escRe(w){
  return w.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
}

function searchProducts(products,rawQuery,{limit=10,accept=null,inStockQty=null,categoryFn=null,unitCodesFn=null,whKey=""}={}){
  const variants=queryVariants(rawQuery);
  if(!variants.length)return [];
  const eligible=products.filter(p=>!p.archived&&(!accept||accept(p))&&(!inStockQty||inStockQty(p)>0));
  if(!eligible.length)return [];
  const allowed=new Set(eligible);

  // 1. Exact/substring multi-word matches across all layout & phonetic variants (highest precision)
  const exactMap=new Map();
  variants.forEach((variant,vIdx)=>{
    const words=variant.split(/\s+/).filter(Boolean);
    if(!words.length)return;
    eligible.forEach((p,idx)=>{
      const hay=[p.name,p.sku,p.barcode,p.serial,p.brand,categoryFn?categoryFn(p):"",unitCodesFn?unitCodesFn(p.id):""].join(" ").toLowerCase();
      if(!words.every(w=>hay.includes(w)))return;
      const n=String(p.name||"").toLowerCase();
      const wordScore=words.reduce((acc,w)=>acc+(new RegExp("(^|[^a-zа-яё0-9])"+escRe(w)).test(n)?2:n.includes(w)?1:0),0)-(vIdx*0.25);
      const prev=exactMap.get(p);
      if(!prev||wordScore>prev.s)exactMap.set(p,{p,i:idx,s:wordScore});
    });
  });

  const exactList=[...exactMap.values()]
    .sort((a,b)=>b.s-a.s||String(a.p.name||"").length-String(b.p.name||"").length||a.i-b.i)
    .map(x=>x.p);

  if(exactList.length>=limit||!g.Fuse)return exactList.slice(0,limit);

  // 2. Fuzzy Fuse.js search (threshold: 0.35, ignoreLocation: true) for typos and partial layout mismatches
  const idx=getProductFuse(products,categoryFn,unitCodesFn,whKey);
  if(!idx?.fuse)return exactList.slice(0,limit);

  const fuzzyScores=new Map();
  const recordHit=(prod,score)=>{
    if(!allowed.has(prod)||exactMap.has(prod))return;
    const prev=fuzzyScores.get(prod);
    if(prev===undefined||score<prev)fuzzyScores.set(prod,score);
  };

  for(const variant of variants){
    if(variant.length<2)continue;
    for(const res of idx.fuse.search(variant)){
      recordHit(res.item.item,res.score??0.35);
    }
    const tokens=variant.split(/\s+/).filter(t=>t.length>=2);
    if(tokens.length>1){
      let intersection=null;
      for(const tok of tokens){
        const tokMap=new Map();
        for(const r of idx.fuse.search(tok)){
          const prod=r.item.item;
          if(allowed.has(prod)&&!exactMap.has(prod))tokMap.set(prod,r.score??0.35);
        }
        if(intersection===null){
          intersection=tokMap;
        }else{
          for(const [prod,sc] of [...intersection.entries()]){
            if(!tokMap.has(prod))intersection.delete(prod);
            else intersection.set(prod,sc+tokMap.get(prod));
          }
        }
        if(!intersection.size)break;
      }
      if(intersection){
        for(const [prod,sumScore] of intersection.entries()){
          recordHit(prod,sumScore/tokens.length);
        }
      }
    }
  }

  const fuzzyList=[...fuzzyScores.entries()]
    .sort((a,b)=>a[1]-b[1]||String(a[0].name||"").length-String(b[0].name||"").length)
    .map(([prod])=>prod);

  return [...exactList,...fuzzyList].slice(0,limit);
}

let custCache={ref:null,len:-1,fuse:null};

function getCustomerFuse(customers){
  if(!g.Fuse)return null;
  if(custCache.ref===customers&&custCache.len===customers.length&&custCache.fuse)return custCache.fuse;
  const docs=customers.filter(c=>!c.mergedInto).map(c=>({
    item:c,
    name:String(c.name||""),
    phone:String(c.phone||""),
    phoneKey:g.App?.phoneKey?g.App.phoneKey(c.phone):String(c.phone||"").replace(/\D/g,"").slice(-10),
    email:String(c.email||""),
    note:String(c.note||"")
  }));
  const fuse=createFuse(docs,[
    {name:"name",weight:2.0},
    {name:"phoneKey",weight:1.8},
    {name:"phone",weight:1.5},
    {name:"email",weight:1.0}
  ]);
  custCache={ref:customers,len:customers.length,fuse};
  return fuse;
}

function searchCustomers(customers,rawQuery,{limit=10}={}){
  const q=String(rawQuery||"").trim().toLowerCase();
  const digits=q.replace(/\D/g,"");
  if(q.length<2&&digits.length<3)return [];
  const phoneLookup=digits.length>10&&(digits[0]==="7"||digits[0]==="8")?digits.slice(1,11):digits;
  const variants=queryVariants(q);
  const active=(customers||[]).filter(c=>!c.mergedInto);
  if(!active.length)return [];

  const exact=[];
  const seen=new Set();
  for(const c of active){
    const pk=g.App?.phoneKey?g.App.phoneKey(c.phone):String(c.phone||"").replace(/\D/g,"").slice(-10);
    const byPhone=phoneLookup.length>=3&&pk.includes(phoneLookup);
    const nm=String(c.name||"").toLowerCase();
    const em=String(c.email||"").toLowerCase();
    const byText=q.length>=2&&variants.some(v=>/[a-zа-яё]/i.test(v)&&(nm.includes(v)||em.includes(v)));
    if(byPhone||byText){
      seen.add(c);
      exact.push(c);
    }
  }
  if(exact.length>=limit||!g.Fuse||!/[a-zа-яё]/i.test(variants.join(" ")))return exact.slice(0,limit);

  const fuse=getCustomerFuse(customers);
  if(!fuse)return exact.slice(0,limit);

  const fuzzyScores=new Map();
  for(const v of variants){
    if(!/[a-zа-яё]/i.test(v)||v.length<2)continue;
    for(const res of fuse.search(v)){
      const c=res.item.item;
      if(seen.has(c))continue;
      const sc=res.score??0.35;
      const prev=fuzzyScores.get(c);
      if(prev===undefined||sc<prev)fuzzyScores.set(c,sc);
    }
  }
  const fuzzy=[...fuzzyScores.entries()].sort((a,b)=>a[1]-b[1]).map(([c])=>c);
  return [...exact,...fuzzy].slice(0,limit);
}

function searchServices(services,rawQuery,{limit=12,accept=null}={}){
  const variants=queryVariants(rawQuery);
  if(!variants.length||/^\d+$/.test(String(rawQuery||"").trim()))return [];
  const list=(services||[]).filter(s=>!accept||accept(s));
  if(!list.length)return [];
  const exact=[];
  const seen=new Set();
  for(const v of variants){
    const words=v.split(/\s+/).filter(Boolean);
    for(const s of list){
      if(seen.has(s))continue;
      const nm=String(s.name||"").toLowerCase();
      if(words.every(w=>nm.includes(w))){
        seen.add(s);
        exact.push(s);
      }
    }
  }
  if(exact.length>=limit||!g.Fuse)return exact.slice(0,limit);
  const fuse=createFuse(list,["name","group"]);
  if(!fuse)return exact.slice(0,limit);
  for(const v of variants){
    for(const r of fuse.search(v)){
      if(!seen.has(r.item)){
        seen.add(r.item);
        exact.push(r.item);
        if(exact.length>=limit)return exact;
      }
    }
  }
  return exact.slice(0,limit);
}

const api={
  FUSE_OPTS,
  swapLayout,
  queryVariants,
  createFuse,
  searchProducts,
  searchCustomers,
  searchServices
};

g.PosSearch=api;
if(g.App)g.App.fuzzySearch=api;
})();
