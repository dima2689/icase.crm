import { lookup } from "node:dns/promises";
import { request } from "node:https";

// Только обычные публичные IPv4. Не подключаемся к служебным адресам даже через DNS.
export function publicIPv4(ip:string){
  const octets=ip.split(".");
  if(octets.length!==4||octets.some(o=>!/^\d{1,3}$/.test(o)||Number(o)>255||String(Number(o))!==o))return false;
  const [a,b,c]=octets.map(Number);
  return !(a===0||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||a===169&&b===254||
    a===172&&b>=16&&b<=31||a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99)||
    a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}

export function storeURL(raw:string){
  const url=new URL(raw);
  if(url.protocol!=="https:"||url.port||url.username||url.password||url.origin!==raw||url.hostname.length>253||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z][a-z0-9-]{0,61}[a-z0-9])$/.test(url.hostname)||
    /(?:^|\.)(?:localhost|local|internal|invalid|test|onion|example)$/.test(url.hostname))throw Error("Некорректный адрес магазина");
  return url;
}

type Lookup=(hostname:string)=>Promise<string[]>;
export async function publicAddress(hostname:string, resolve:Lookup=async name=>(await lookup(name,{family:4,all:true})).map(r=>r.address)){
  const addresses=await resolve(hostname);
  if(!addresses.length||addresses.some(ip=>!publicIPv4(ip)))throw Error("Источник не имеет публичного IPv4");
  return addresses[0];
}

function limit<T>(task:Promise<T>,signal:AbortSignal){
  return new Promise<T>((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener("abort",abort,{once:true});
    if(signal.aborted)abort();
    task.then(resolve,reject).finally(()=>signal.removeEventListener("abort",abort));
  });
}

export function publicStoreFetch(origin:string):typeof fetch{
  const host=storeURL(origin).hostname;
  let ip:Promise<string>|undefined;
  return async (input,init)=>{
    const url=new URL(String(input));
    if(url.origin!==origin||url.username||url.password||url.pathname!=="/wp-json/wc/store/v1/products")
      throw Error("Некорректный адрес каталога");
    const signal=init?.signal??AbortSignal.timeout(8000);
    const address=await limit(ip??=publicAddress(host),signal);
    signal.throwIfAborted();
    // Соединение идёт к уже проверенному IP, а SNI/сертификат проверяются для домена магазина.
    // Не повторяем DNS-запрос и не следуем перенаправлениям.
    return await new Promise<Response>((resolve,reject)=>{
      const req=request({hostname:address,port:443,servername:host,method:"GET",agent:false,signal,
        path:url.pathname+url.search,rejectUnauthorized:true,
        headers:{Host:host,Accept:"application/json","Accept-Encoding":"identity","User-Agent":"iCase-CRM-Market/1.0"}},res=>{
        const status=res.statusCode??502;
        if(status!==200){resolve(new Response(null,{status}));res.destroy();return;}
        const encoding=res.headers["content-encoding"];
        if(encoding&&encoding!=="identity"){res.destroy();reject(Error("Неподдерживаемый формат ответа"));return;}
        let bytes=0,text="";
        const decoder=new TextDecoder();
        res.on("error",reject);
        res.on("data",(chunk:Uint8Array)=>{
          bytes+=chunk.byteLength;
          if(bytes>2*1024*1024){reject(Error("Ответ источника слишком большой"));res.destroy();return;}
          text+=decoder.decode(chunk,{stream:true});
        });
        res.on("end",()=>{
          const headers=new Headers();
          for(const key of ["content-type","x-wp-totalpages"]){
            const v=res.headers[key];if(typeof v==="string")headers.set(key,v);
          }
          resolve(new Response(text+decoder.decode(),{status,headers}));
        });
      });
      req.on("error",reject);
      req.end();
    });
  };
}
