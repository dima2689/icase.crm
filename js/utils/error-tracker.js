/* iCase CRM v3 · трекер ошибок GlitchTip (официальный @sentry/browser SDK) с режимом no-op без DSN */
"use strict";
(function(){
const g=typeof window!=="undefined"?window:globalThis;

const SENSITIVE_KEY_RE=/^(?:password|passwd|pwd|pass|new_password|current_password|device_pass|devicepass|pin|token|access_token|refresh_token|provider_token|authorization|auth|cookie|set-cookie|apikey|api_key|x-api-key|x-bot-key|x-cron-token|x-icase-signature|secret|hook_secret|service_role)$/i;
const PII_USER_ALLOW=new Set(["id"]);
const QUERY_SECRET_RE=/([?&](?:token|key|password|apikey|api_key|access_token|refresh_token|secret)=)[^&#\s]*/gi;
const BEARER_RE=/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;

let initialized=false;
let activeDsn="";
let pendingContext={userId:null,role:null,storeId:null};

function scrubString(str){
  return str.replace(QUERY_SECRET_RE,"$1[Filtered]").replace(BEARER_RE,"Bearer [Filtered]");
}

function scrubSensitiveData(value,seen,depth){
  if(value===null||value===undefined)return value;
  if(typeof value==="string")return scrubString(value);
  if(typeof value!=="object")return value;
  const d=depth||0;
  if(d>8)return "[MaxDepth]";
  const visited=seen||new WeakSet();
  if(visited.has(value))return "[Circular]";
  visited.add(value);

  if(Array.isArray(value)){
    return value.map(item=>scrubSensitiveData(item,visited,d+1));
  }
  const out={};
  for(const [k,v] of Object.entries(value)){
    if(SENSITIVE_KEY_RE.test(k))continue;
    out[k]=scrubSensitiveData(v,visited,d+1);
  }
  return out;
}

function sanitizeEvent(event){
  if(!event||typeof event!=="object")return event;
  const cleaned=scrubSensitiveData(event);
  if(cleaned.request&&typeof cleaned.request==="object"){
    delete cleaned.request.cookies;
    if(cleaned.request.headers&&typeof cleaned.request.headers==="object"){
      cleaned.request.headers=scrubSensitiveData(cleaned.request.headers);
    }
  }
  if(cleaned.user&&typeof cleaned.user==="object"){
    const safeUser={};
    for(const key of Object.keys(cleaned.user)){
      if(PII_USER_ALLOW.has(key)&&cleaned.user[key]!=null){
        safeUser[key]=String(cleaned.user[key]);
      }
    }
    cleaned.user=Object.keys(safeUser).length?safeUser:null;
  }
  return cleaned;
}

function resolveConfig(custom){
  const cfg=(g.ICASE_CONFIG&&typeof g.ICASE_CONFIG==="object")?g.ICASE_CONFIG:{};
  const opts=(custom&&typeof custom==="object")?custom:{};
  const rawDsn=opts.dsn??cfg.glitchtipDsn??cfg.GLITCHTIP_DSN??g.GLITCHTIP_DSN??"";
  const dsn=typeof rawDsn==="string"?rawDsn.trim():"";
  const host=g.location?.hostname||"";
  const defaultEnv=(host==="localhost"||host==="127.0.0.1"||host.endsWith(".local"))?"development":"production";
  const environment=String(opts.environment||cfg.environment||defaultEnv);
  const rawVer=String(opts.release||cfg.version||"").trim();
  const release=rawVer?(rawVer.startsWith("icase-")?rawVer:"icase-crm@"+rawVer):undefined;
  const tracesSampleRate=typeof opts.tracesSampleRate==="number"&&isFinite(opts.tracesSampleRate)
    ?Math.min(1,Math.max(0,opts.tracesSampleRate))
    :0.1;
  return {dsn,environment,release,tracesSampleRate,transport:opts.transport};
}

function applyContextToSentry(ctx){
  const S=g.Sentry;
  if(!initialized||!S)return;
  try{
    const uid=ctx.userId?String(ctx.userId):null;
    const role=ctx.role?String(ctx.role):null;
    const storeId=ctx.storeId?String(ctx.storeId):null;
    S.setUser?.(uid?{id:uid}:null);
    S.setTag?.("user_role",role||"anonymous");
    S.setTag?.("store_id",storeId||"unassigned");
    S.setContext?.("pos_session",{
      userId:uid,
      role:role,
      storeId:storeId,
      workspace:typeof g.entryWorkspace==="function"?(g.entryWorkspace()||"crm"):"crm"
    });
  }catch{
    // Никогда не прерываем работу кассы из-за трекера ошибок.
  }
}

function initErrorTracker(customOptions){
  const {dsn,environment,release,tracesSampleRate,transport}=resolveConfig(customOptions);
  if(!dsn){
    initialized=false;
    activeDsn="";
    return false;
  }
  if(initialized&&activeDsn===dsn&&!transport)return true;
  const S=g.Sentry;
  if(!S||typeof S.init!=="function"){
    initialized=false;
    activeDsn="";
    return false;
  }
  try{
    const integrations=[];
    if(typeof S.browserTracingIntegration==="function"&&typeof document!=="undefined"){
      // tracePropagationTargets: [] исключает инъекцию заголовков sentry-trace/baggage
      // в кросс-доменные запросы к Supabase API, чтобы не ломать CORS preflight.
      integrations.push(S.browserTracingIntegration({tracePropagationTargets:[]}));
    }
    const initOpts={
      dsn,
      environment,
      tracesSampleRate,
      sendDefaultPii:false,
      integrations,
      beforeSend(event){
        return sanitizeEvent(event);
      },
      beforeBreadcrumb(breadcrumb){
        return scrubSensitiveData(breadcrumb);
      }
    };
    if(release)initOpts.release=release;
    if(transport)initOpts.transport=transport;
    S.init(initOpts);
    initialized=true;
    activeDsn=dsn;
    applyContextToSentry(pendingContext);
    return true;
  }catch{
    initialized=false;
    activeDsn="";
    return false;
  }
}

function setTrackerContext(ctx){
  const next=(ctx&&typeof ctx==="object")?ctx:{};
  pendingContext={
    userId:next.userId!=null&&next.userId!==""?String(next.userId):null,
    role:next.role!=null&&next.role!==""?String(next.role):null,
    storeId:next.storeId!=null&&next.storeId!==""?String(next.storeId):null
  };
  if(initialized)applyContextToSentry(pendingContext);
}

function captureError(error,extra){
  if(!initialized)return null;
  const S=g.Sentry;
  if(!S||typeof S.captureException!=="function")return null;
  try{
    const errObj=error instanceof Error?error:new Error(typeof error==="string"?error:String(error??"Unknown error"));
    const cleanExtra=(extra&&typeof extra==="object")?scrubSensitiveData(extra):null;
    let eventId=null;
    if(typeof S.withScope==="function"){
      S.withScope(scope=>{
        if(cleanExtra)scope.setExtras?.(cleanExtra);
        eventId=S.captureException(errObj);
      });
    }else{
      eventId=S.captureException(errObj);
    }
    return eventId||null;
  }catch{
    return null;
  }
}

function isTrackerEnabled(){
  return initialized;
}

function getTrackerContext(){
  return Object.assign({},pendingContext);
}

const api={
  initErrorTracker,
  setTrackerContext,
  captureError,
  scrubSensitiveData,
  sanitizeEvent,
  isTrackerEnabled,
  getTrackerContext
};

g.ErrorTracker=api;
if(g.App){
  g.App.errorTracker=api;
  g.App.initErrorTracker=initErrorTracker;
  g.App.setTrackerContext=setTrackerContext;
  g.App.captureError=captureError;
}
})();
