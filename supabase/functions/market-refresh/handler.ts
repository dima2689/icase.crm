import { collectSource, makeRead, SOURCES, type Read, type Source } from "./sources.ts";
import { combine, type SourceState } from "./model.ts";

type Rpc=(name:string,args?:Record<string,unknown>)=>Promise<unknown>;
type Stage="access"|"start"|"collect"|"save";
type Seed={sources:SourceState[];competitors:{id:string;name:string;origin:string;kind:string}[]};
type Depends={rpc:Rpc; allowed:(req:Request)=>Promise<boolean|"cron">; reader?:(source:Source)=>Read;
  now?:()=>number; uuid?:()=>string; log?:(text:string)=>void; defer?:(task:Promise<unknown>)=>void};
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"POST, OPTIONS",
  "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-cron-token"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
export async function refresh(req:Request,d:Depends):Promise<Response>{
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(req.method!=="POST")return json({error:"Только POST"},405);
  let stage:Stage="access";
  try{
    const caller=await d.allowed(req);
    if(!caller)return json({error:"Нет доступа"},403);
    stage="start";
    const now=d.now??Date.now;
    const run=(d.uuid??(()=>crypto.randomUUID()))();
    const seeded=await d.rpc("market_collect_begin",{p_id:run});
    if(seeded===null)return json({busy:true,message:"Уже обновляем или недавно обновляли. Повтори через несколько минут."});
    const state=seeded as Seed|undefined;
    if(!Array.isArray(state?.sources)||!Array.isArray(state.competitors))throw Error("Некорректное состояние сборщика");
    const task=collect(d,run,now,state);
    if(caller==="cron"&&d.defer){
      d.defer(task);
      return json({queued:true},202);
    }
    return await task;
  }catch(error){return failedJob(d,stage,error);}
}
const stageError:Record<Stage,string>={
  access:"Не удалось проверить доступ к сборщику цен",
  start:"Не удалось запустить сбор цен",
  collect:"Не удалось обработать собранные цены",
  save:"Не удалось сохранить обновление цен",
};
function safeCode(error:unknown){
  const code=(error as {code?:unknown}|null)?.code;
  return typeof code==="string"&&/^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code)?` (${code})`:"";
}
function failedJob(d:Depends,stage:Stage,error:unknown){
  d.log?.(`market refresh: failed at ${stage}${safeCode(error)}`);
  return json({error:stageError[stage]},500);
}
async function collect(d:Depends,run:string,now:()=>number,seed:Seed){
  let stage:"collect"|"save"="collect";
  try{
    const previous=new Map(seed.sources.map(s=>[s.id,s]));
    const sources=seed.competitors.map((config):Source=>{
      if(config.kind==="woo-store")return {...config,kind:"woo-store"};
      const builtin=SOURCES.find(source=>source.id===config.id);
      if(!builtin)throw Error("Неизвестный встроенный источник");
      return builtin;
    });
    const outcomes:SourceState[]=await Promise.all(sources.map(async source=>{
      const checkedAt=new Date(now()).toISOString();
      try{
        const rows=await collectSource(source,(d.reader??makeRead)(source),checkedAt);
        return {id:source.id,name:source.name,status:"ok",checkedAt,error:null,rows};
      }catch(error){
        const prev=previous.get(source.id);
        const reason=error instanceof Error?error.message:"Не удалось разобрать прайс";
        // В интерфейс не передаём тело ответа, токены или URL.
        const safe=/^(?:Каталог|Вместо JSON|Изменил|Истёк|Не наш|Не найд|Не удалось|Превышен|Источник|Некорректный адрес|Ответ источника|Слишком большой)/.test(reason)
          ? reason.slice(0,120) : "Не удалось прочитать прайс";
        return {id:source.id,name:source.name,status:"error",checkedAt:prev?.checkedAt??null,error:safe,rows:prev?.rows??[]};
      }
    }));
    const failed=outcomes.filter(s=>s.status==="error").length;
    const variants=combine(outcomes,now());
    stage="save";
    const saved=await d.rpc("market_collect_finish",{p_id:run,p_sources:outcomes,p_variants:variants,p_failed:failed});
    if(saved!==true)return json({busy:true,message:"Результат устарел во время обновления"});
    return json({ok:failed<sources.length,updated:sources.length-failed,failed,variants:variants.length,noSources:!sources.length});
  }catch(error){
    try { await d.rpc("market_collect_abort",{p_id:run,p_stage:stage}); }
    catch(abortError){ d.log?.(`market refresh: cannot mark failure${safeCode(abortError)}`); }
    return failedJob(d,stage,error);
  }
}
