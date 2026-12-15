export type Offer = {
  model:string; memory:string; variant:string; color:string; price:number;
  inStock:boolean; eligible:boolean; checkedAt:string;
};
export type ShopOffer = Omit<Offer,"model"|"memory"|"variant"|"color"> & {shop:string; sourceError:boolean};
export type Variant = {model:string; memory:string; variant:string; color:string; offers:ShopOffer[]};
export type SourceState = {id:string; name:string; status:"ok"|"error"; checkedAt:string|null; error:string|null; rows:Offer[]};

const TITLE_IPHONE=/\biphone\s*(?:(\d{1,2})(e)?(?:\s+(pro\s*max|pro|plus|mini|air))?|(air|duo|se))\b/i;
const TITLE_SAMSUNG=/\b(?:samsung\s+)?galaxy\s+(?:([sam]\d{1,2})(?:\s*(ultra|plus|fe|edge|\+))?|z\s*(?:(flip|fold)\s*(\d{1,2})|trifold))(?!\w)|\bsamsung\s+(?:([sam]\d{1,2})(?:\s*(ultra|plus|fe|edge|\+))?|z\s*(?:(flip|fold)\s*(\d{1,2})|trifold))(?!\w)/i;
const EXCLUDED=/\b(?:refurb(?:ished)?|resale|used|activated|pre[\s-]*order)\b|б\s*\/\s*у|уцен|витрин|восстанов|активирован|trade[\s-]*in|трейд[\s-]*ин|пред[\s-]*заказ|под\s+заказ|оптов[а-яё]*/i;
const CONDITIONS=/в\s+месяц|\/\s*мес|кредит|рассроч|предоплат|цена\s+от|только\s+за\s+налич|за\s+наличный\s+расч[её]т|старая\s+цена/i;
const PACK=/при\s+(?:покупке|заказе|оформлении)\s+(?:(?:дополнительно|фирменного|защитного|обязательного)\s+)*(?:комплект[а-яё]*|комбо[\s‑–-]*(?:набор[а-яё]*)?|набор[а-яё]*|аксессуар[а-яё]*|чехла|стекла)|только\s+(?:в\s+комплекте|с\s+(?:комплектом|набором|аксессуарами))|обязательн[а-яё]*\s+(?:комплект[а-яё]*|набор[а-яё]*|покупк[а-яё]*\s+аксессуар[а-яё]*)|(?:при|with)\s+(?:an?\s+)?(?:accessor(?:y|ies)\s+bundle|bundle\s+purchase)/i;
const NAMED_PACK=/при\s+(?:покупке|заказе)\s+(?:пакета\s+)?i[\s-]?pack|(?:скидк[а-яё]*|цен[а-яё]*)[^.\n]{0,40}\s+(?:только\s+)?с\s+i[\s-]?pack/i;
export const isBundlePrice=(text:string)=>PACK.test(text)||NAMED_PACK.test(text);
const PALETTE: Array<[RegExp,string]>=[
  [/space black|ч[её]рный космос|космический ч[её]рный/i,"Space Black"],
  [/space gray|космический серый|серый космос/i,"Space Gray"],
  [/black titanium|titanium black|ч[её]рный титан/i,"Black Titanium"],
  [/white titanium|titanium white(?:silver)?|белый титан/i,"White Titanium"],
  [/natural titanium|titanium (?:gray|grey)|натуральный титан|серый титан/i,"Natural Titanium"],
  [/blue titanium|titanium (?:blue|silverblue)|синий титан/i,"Blue Titanium"],
  [/desert titanium|titanium (?:yellow|pinkgold)|пустынный титан/i,"Desert Titanium"],
  [/deep blue|глубокий синий|т[её]мно-синий/i,"Deep Blue"],
  [/cosmic orange|космический оранжевый/i,"Cosmic Orange"],
  [/sky blue|небесно-голубой/i,"Sky Blue"],
  [/cloud white|облачно-белый/i,"Cloud White"],
  [/light gold|светло-золотой/i,"Light Gold"],
  [/jet black|ч[её]рный оникс/i,"Jet Black"],
  [/midnight|полночь|т[её]мная ночь/i,"Midnight"],
  [/starlight|сияющая звезда/i,"Starlight"],
  [/ultramarine|ультрамарин/i,"Ultramarine"],
  [/lavender|лавандов/i,"Лавандовый"],
  [/mist blue|туманный голубой/i,"Mist Blue"],
  [/sage|шалфей/i,"Sage"],
  [/teal|бирюзов/i,"Бирюзовый"],
  [/star\s*white|зв[её]здн[а-яё]*\s+бел/i,"Белый"],
  [/night\s*sky|ночн[а-яё]*\s+неб/i,"Чёрный"],
  [/\bglacier\b|icy\s+blue|ледников/i,"Голубой"],
  [/\bb[iu]rgundy\b|бордов/i,"Бордовый"],
  [/cobalt\s+violet|titanium\s+violet/i,"Фиолетовый"],
  [/silver\s+shadow/i,"Серебристый"],
  [/titanium\s+jadegreen|\bmint\b|мятн/i,"Зелёный"],
  [/\bnavy\b/i,"Синий"],
  [/\bcoral(?:red)?\b|кораллов/i,"Красный"],
  [/\bcoffee\b|кофейн|\bbrown\b|коричнев/i,"Коричневый"],
  [/\bgraphite\b|графит/i,"Графитовый"],
  [/\bbeige\b|\bcream\b|бежев|кремов/i,"Бежевый"],
  [/\bblack\b|ч[её]рн/i,"Чёрный"],
  [/\bwhite\b|бел(?:ый|ая|ого)(?![а-яё])/i,"Белый"],
  [/\bsilver\b|серебрист/i,"Серебристый"],
  [/\b(?:gray|grey)\b|сер(?:ый|ая|ого)(?![а-яё])/i,"Серый"],
  [/\bblue\b|син(?:ий|яя|его)(?![а-яё])/i,"Синий"],
  [/\bgreen\b|зел[её]н/i,"Зелёный"],
  [/\bpink\b|розов/i,"Розовый"],
  [/\blight blue\b|голуб(?:ой|ая|ого)(?![а-яё])/i,"Голубой"],
  [/\bpurple\b|фиолетов/i,"Фиолетовый"],
  [/\byellow\b|ж[её]лт/i,"Жёлтый"],
  [/\borange\b|оранжев/i,"Оранжевый"],
  [/\bred\b|красн/i,"Красный"],
  [/\bgold\b|золот(?:ой|ая|ист)/i,"Золотой"],
];
const cap=(s:string)=>s.charAt(0).toUpperCase()+s.slice(1).toLowerCase();
function splitGluedSim(text:string){
  return text.replace(/([a-df-zа-яё0-9])(?<!nano)((?:sim|сим)\s*[+/&]\s*(?:e-?sim|е-?сим)|dual\s*(?:e-?sim|sim)|(?:e-?sim|е-?сим))\b/gi,"$1 $2");
}
function simSpec(title:string){
  const s=splitGluedSim(title).toLowerCase().replace(/ё/g,"е")
    .replace(/(?<![\p{L}\d])е[- ]?сим(?![\p{L}\d])|\be[- ]?sim\b/gu,"esim").replace(/сим/g,"sim")
    .replace(/nano[- ]?sim/g,"sim");
  if(/esim\s*[+/&]\s*esim|только\s*esim|esim.only/i.test(s))return "eSIM";
  if(/(?:nano.?|physical.?|физическ\w*\s*)?\bsim\s*[+/&]\s*esim|esim\s*[+/&]\s*(?:nano.?|physical.?)?sim\b/.test(s))return "SIM+eSIM";
  if(/\b(?:2|dual)\s*(?:nano[- ]?)?sim\b|\bsim\s*[+/&]\s*sim\b/.test(s))return "2 SIM";
  if(/\besim\b/.test(s))return "eSIM";
  return "";
}
export function product(title:string, amount:unknown, stock:boolean, checkedAt:string, terms="", confirmed=true):Offer|null{
  const price=typeof amount==="number"?amount:typeof amount==="string"&&/^[\d .,\u00a0\u202f]+$/.test(amount)
    ? Number(amount.replace(/[ \u00a0\u202f]/g,"").replace(",",".")) : NaN;
  if(!Number.isFinite(price)||price<1000||price>2_000_000||EXCLUDED.test(title+" "+terms))return null;
  const name=splitGluedSim(title.replace(/[\u00a0\u202f]/g," ").replace(/айфон/gi,"iPhone"));
  const i=name.match(TITLE_IPHONE),s=name.match(TITLE_SAMSUNG);
  if(!i&&!s)return null;
  // Не принимать цены аксессуаров, написанные рядом с моделью.
  if(/чехол|стекло|защитн|плёнка|пленка|корпус|аккумулятор|запчаст|case for|защита экрана/i.test(name))return null;
  const tail=name.slice((i?.index??s?.index??0)+(i?.[0].length??s?.[0].length??0));
  const spec=tail.match(/(?:^|[^\d])(\d{1,4})\s*(tb|тб|gb|гб)(?![a-zа-я])/i);
  const slash=s?tail.match(/\b(\d{1,2})\s*\/\s*(64|128|256|512|1024|2048|[12](?=\s*(?:tb|тб)))(?=\s*(?:gb|гб|tb|тб)|\b)/i):null;
  const bare=tail.match(/^\s*(64|128|256|512|1024)\b/);
  const size=Number(spec?.[1]??slash?.[2]??bare?.[1]);
  if(![1,2,4,8,64,128,256,512,1024,2048].includes(size))return null;
  const tb=/^(tb|тб)$/i.test(spec?.[2]??"");
  if(!tb&&size<64)return null;
  const memory=tb?size+"TB":size>=1024?size/1024+"TB":size+"GB";
  const sSeries=s?.[1]??s?.[5], sSuffix=s?.[2]??s?.[6], sFold=s?.[3]??s?.[7], sNum=s?.[4]??s?.[8];
  const model=i?"iPhone "+(i[1]?i[1]+(i[2]?"e":"")+(i[3]?" "+i[3].split(/\s+/).map(cap).join(" "):""):/^se$/i.test(i[4])?"SE":cap(i[4]))
    :"Samsung Galaxy "+(sFold?"Z "+cap(sFold)+sNum:!sSeries?"Z TriFold":sSeries.toUpperCase()+(sSuffix?" "+(sSuffix==="+"?"Plus":/^fe$/i.test(sSuffix)?"FE":cap(sSuffix)):""));
  const meta=splitGluedSim(tail+" "+terms);
  const color=PALETTE.find(([r])=>r.test(meta))?.[1]??"Цвет не указан";
  const sim=simSpec(meta);
  const variant=i?(sim||"SIM не указана"):(slash?slash[1]+" ГБ ОЗУ":sim||"");
  const priceContext=title+" "+terms;
  const eligible=confirmed&&stock&&color!=="Цвет не указан"&&(!i||!!sim)&&!CONDITIONS.test(priceContext)&&!isBundlePrice(priceContext);
  return {model,memory,variant,color,price,inStock:stock,eligible,checkedAt};
}
const DAY=86_400_000;
const usable=(o:ShopOffer,now:number)=>{const a=now-Date.parse(o.checkedAt);return o.inStock&&o.eligible&&a>=0&&a<=DAY;};
export function combine(sources:SourceState[],now:number):Variant[]{
  const groups=new Map<string,Variant>();
  for(const s of sources)for(const r of s.rows){
    const {model,memory,variant,color,price,inStock,checkedAt}=r, key=JSON.stringify([model,memory,variant,color]);
    const g=groups.get(key)??{model,memory,variant,color,offers:[]};
    groups.set(key,g);
    const o={shop:s.name,price,inStock,checkedAt,eligible:s.status==="ok"&&r.eligible,sourceError:s.status==="error"};
    const old=g.offers.findIndex(x=>x.shop===s.name);
    if(old<0)g.offers.push(o);
    else if((usable(o,now)&&!usable(g.offers[old],now))||(usable(o,now)===usable(g.offers[old],now)&&o.price<g.offers[old].price))g.offers[old]=o;
  }
  for(const g of groups.values()){
    const sorted=g.offers.filter(o=>usable(o,now)).map(o=>o.price).sort((a,b)=>a-b);
    if(sorted.length<3)continue;
    const i=Math.floor(sorted.length/2), median=sorted.length%2?sorted[i]:(sorted[i]+sorted[i-1])/2;
    for(const o of g.offers)if(o.price<median*.65||o.price>median*1.6)o.eligible=false;
  }
  return [...groups.values()];
}
