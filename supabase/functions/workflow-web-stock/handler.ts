type Rpc = (name:string,args?:Record<string,unknown>) => Promise<unknown>;
const encoder = new TextEncoder();
const reply = (value:unknown,status=200) => Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
const limit = 32768;

async function read(req:Request) {
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const bytes = new Uint8Array(limit);
  let offset = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) return bytes.slice(0,offset);
    if (offset+value.length > limit) {
      void reader.cancel().catch(() => {});
      return null;
    }
    bytes.set(value,offset);
    offset+=value.length;
  }
}

export async function handle(req:Request,rpc:Rpc,now=Date.now()) {
  if (req.method!=="POST") return reply({error:"method_not_allowed"},405);
  if (new URL(req.url).search) return reply({error:"invalid_request"},400);
  const time = req.headers.get("x-icase-time")??"";
  const signature = req.headers.get("x-icase-signature")??"";
  if (!/^[0-9]{10}$/.test(time)||! /^[0-9a-f]{64}$/.test(signature)||Math.abs(Math.floor(now/1000)-Number(time))>90)
    return reply({error:"unauthorized"},401);
  if (Number(req.headers.get("content-length"))>limit) return reply({error:"too_large"},413);
  const raw = await read(req);
  if (!raw) return reply({error:"too_large"},413);
  const cfg = await rpc("workflow_web_stock_config") as Record<string,unknown>|null;
  const secret = cfg?.icase_workflow_web_stock_secret;
  if (typeof secret!=="string"||secret.length<32||!cfg?.icase_workflow_woo_store||!cfg?.icase_workflow_web_stock_skus)
    return reply({error:"unavailable"},503);
  const prefix = encoder.encode("icase-web-stock/v1\n"+time+"\n");
  const message = new Uint8Array(prefix.length+raw.length);
  message.set(prefix);
  message.set(raw,prefix.length);
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const mac = Uint8Array.from(signature.match(/../g)!,s=>parseInt(s,16));
  if (!await crypto.subtle.verify("HMAC",key,mac,message)) return reply({error:"unauthorized"},401);
  let skus:unknown;
  try {
    skus = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw))?.skus;
  } catch {
    return reply({error:"invalid_request"},422);
  }
  if (!Array.isArray(skus)||skus.length<1||skus.length>50||
      skus.some(s=>typeof s!=="string"||s.length<1||s.length>120||s!==s.trim()||/[\x00-\x1f\x7f]/.test(s)))
    return reply({error:"invalid_skus"},422);
  const result = await rpc("workflow_web_stock",{p_skus:[...new Set(skus)]});
  return result ? reply(result) : reply({error:"unavailable"},503);
}
