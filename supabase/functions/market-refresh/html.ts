// Минимальный разбор публичной разметки: данные читаются, скрипты и тяжёлая векторная графика не исполняются.
export type Element = { tag: string; attrs: Record<string, string>; children: (Element | string)[] };
const ENT: Record<string,string> = { amp:"&", quot:'"', apos:"'", lt:"<", gt:">", nbsp:" ", ensp:" ", thinsp:" " };
export function entities(text: string) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(all,key:string)=>{
    const value=key.toLowerCase();
    if(value[0]==="#"){
      const n=value[1]==="x"?parseInt(value.slice(2),16):Number(value.slice(1));
      return Number.isInteger(n)&&n>=0&&n<=0x10ffff?String.fromCodePoint(n):all;
    }
    return ENT[value]??all;
  });
}
const unary = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
export function parse(html:string):Element {
  const root:Element={tag:"",attrs:{},children:[]};
  const stack=[root];
  const clean=html.replace(/<!--[\s\S]*?-->|<(script|style|svg|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"");
  const tags=/<\/?[A-Za-z][\w:-]*(?:\s+(?:"[^"]*"|'[^']*'|[^'"<>])*)?\s*\/?>/g;
  let previous=0;
  let n=0;
  for(const part of clean.matchAll(tags)){
    const [tag]=part, idx=part.index!;
    const parent=stack.at(-1)!;
    if(idx>previous)parent.children.push(entities(clean.slice(previous,idx)));
    previous=idx+tag.length;
    const name=tag.match(/^<\/?([\w:-]+)/)![1].toLowerCase();
    if(tag.startsWith("</")){
      for(let i=stack.length-1;i>0;i--)if(stack[i].tag===name){stack.length=i;break;}
      continue;
    }
    if(++n>160_000)throw new Error("Слишком большая HTML-страница");
    const attrs:Record<string,string>=Object.create(null);
    const raw=tag.slice(name.length+1,-1);
    for(const a of raw.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)){
      attrs[a[1].toLowerCase()]=entities(a[2]??a[3]??a[4]??"");
    }
    const el:Element={tag:name,attrs,children:[]};
    parent.children.push(el);
    if(!unary.has(name)&&!tag.endsWith("/>")&&stack.length<100)stack.push(el);
  }
  if(previous<clean.length)stack.at(-1)!.children.push(entities(clean.slice(previous)));
  return root;
}
export function* walk(el:Element):Generator<Element>{
  yield el;
  for(const child of el.children)if(typeof child!=="string")yield* walk(child);
}
export const has=(el:Element,name:string)=>el.attrs.class?.split(/\s+/).includes(name)??false;
export const first=(el:Element,fn:(x:Element)=>boolean)=>{ for(const child of walk(el))if(fn(child))return child; return undefined; };
export function content(el:Element):string{
  return el.tag==="br"?"\n":el.children.map(x=>typeof x==="string"?x:content(x)).join("");
}
