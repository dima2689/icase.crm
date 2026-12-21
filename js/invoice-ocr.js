/* iCase CRM v3 · Распознавание фото накладных и документов (фото, скан, PDF, Excel, CSV, Word .docx, HTML, 1С XML) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT}=App;

let STATE=null;
let activeRunId=0;
let ocrWorkerProm=null;
let pdfLibProm=null;

const OCR_BASE=()=>new URL("js/vendor/ocr",location.href).href;

function loadScriptOnce(src,checkGlobal){
  if(checkGlobal&&window[checkGlobal])return Promise.resolve(window[checkGlobal]);
  return new Promise((ok,bad)=>{
    const ex=[...document.scripts].find(s=>s.src&&s.src.includes(src));
    if(ex){
      if(checkGlobal&&window[checkGlobal])return ok(window[checkGlobal]);
      ex.addEventListener("load",()=>ok(checkGlobal?window[checkGlobal]:true),{once:true});
      ex.addEventListener("error",()=>bad(new Error("Не удалось загрузить модуль "+src)),{once:true});
      return;
    }
    const s=document.createElement("script");
    s.src=src;
    s.onload=()=>ok(checkGlobal?window[checkGlobal]:true);
    s.onerror=()=>bad(new Error("Не удалось загрузить модуль "+src));
    document.head.appendChild(s);
  });
}

function loadXLSX(){return loadScriptOnce("js/vendor/xlsx.full.min.js","XLSX")}
async function loadPDF(){
  if(pdfLibProm)return pdfLibProm;
  pdfLibProm=loadScriptOnce("js/vendor/ocr/pdf.min.js","pdfjsLib").then(lib=>{
    if(lib&&lib.GlobalWorkerOptions)lib.GlobalWorkerOptions.workerSrc=OCR_BASE()+"/pdf.worker.min.js";
    return lib;
  }).catch(e=>{pdfLibProm=null;throw e});
  return pdfLibProm;
}

let ocrProgressCb=null;
async function getOcrWorker(onProgress){
  ocrProgressCb=onProgress||null;
  if(!ocrWorkerProm){
    ocrWorkerProm=(async()=>{
      const T=await loadScriptOnce("js/vendor/ocr/tesseract.min.js","Tesseract");
      const base=OCR_BASE();
      const w=await T.createWorker(["eng","rus"],1,{
        workerPath:base+"/worker.min.js",
        corePath:base,
        langPath:base,
        workerBlobURL:false,
        cacheMethod:"none",
        logger:m=>{
          if(ocrProgressCb&&m&&typeof m.progress==="number"){
            const st=m.status==="recognizing text"?"Распознавание текста накладной":
              /loading|initializing/i.test(m.status||"")?"Загрузка оптического модуля":"Обработка документа";
            ocrProgressCb(st,Math.round(m.progress*100));
          }
        }
      });
      await w.setParameters({tessedit_pageseg_mode:"6",preserve_interword_spaces:"1"});
      return w;
    })().catch(e=>{ocrWorkerProm=null;throw e});
  }
  return ocrWorkerProm;
}

/* ---------- ВЫРАВНИВАНИЕ ТЕНИ КАМЕРЫ + УДАЛЕНИЕ СЕТКИ ТАБЛИЦЫ + 2.5x АПСКЕЙЛ ---------- */
function normalizePaperLighting(gray,w,h){
  // Быстрая карта локального фона бумаги (блоки 28×28): спасает тёмные/затенённые фото с телефона,
  // при этом не меняет чистые цифровые скриншоты (где фон >= 246).
  const STEP=28;
  const gw=Math.max(1,Math.ceil(w/STEP)),gh=Math.max(1,Math.ceil(h/STEP));
  const grid=new Uint8Array(gw*gh);
  let minBg=255;
  const hist=new Uint16Array(256);

  for(let gy=0;gy<gh;gy++){
    const y0=gy*STEP,y1=Math.min(h,y0+STEP);
    for(let gx=0;gx<gw;gx++){
      const x0=gx*STEP,x1=Math.min(w,x0+STEP);
      hist.fill(0);
      let cnt=0;
      for(let y=y0;y<y1;y+=2){
        const ro=y*w;
        for(let x=x0;x<x1;x+=2){hist[gray[ro+x]]++;cnt++}
      }
      // 88-й перцентиль яркости блока — устойчивая оценка цвета белой бумаги без бликов и букв
      let target=Math.max(1,Math.floor(cnt*0.88)),acc=0,bg=255;
      for(let v=0;v<256;v++){acc+=hist[v];if(acc>=target){bg=v;break}}
      grid[gy*gw+gx]=bg;
      if(bg<minBg)minBg=bg;
    }
  }
  if(minBg>=246)return; // Чистый цифровой скриншот — нормализация фона не требуется

  // Сглаживание 3×3 по сетке блоков, чтобы не было ступенек на границах тени
  const smooth=new Uint8Array(gw*gh);
  for(let gy=0;gy<gh;gy++){
    for(let gx=0;gx<gw;gx++){
      let sum=0,n=0;
      for(let dy=-1;dy<=1;dy++){
        const ny=gy+dy;if(ny<0||ny>=gh)continue;
        for(let dx=-1;dx<=1;dx++){
          const nx=gx+dx;if(nx<0||nx>=gw)continue;
          sum+=grid[ny*gw+nx];n++;
        }
      }
      smooth[gy*gw+gx]=Math.max(65,Math.round(sum/n));
    }
  }

  // Билинейная интерполяция фона бумаги и вытягивание локальных теней в чистый белый (255)
  for(let y=0;y<h;y++){
    const fy=Math.min(gh-1,Math.max(0,(y+0.5)/STEP-0.5));
    const y0=Math.floor(fy),y1=Math.min(gh-1,y0+1),wy=fy-y0;
    const ro=y*w;
    for(let x=0;x<w;x++){
      const fx=Math.min(gw-1,Math.max(0,(x+0.5)/STEP-0.5));
      const x0=Math.floor(fx),x1=Math.min(gw-1,x0+1),wx=fx-x0;
      const top=smooth[y0*gw+x0]*(1-wx)+smooth[y0*gw+x1]*wx;
      const bot=smooth[y1*gw+x0]*(1-wx)+smooth[y1*gw+x1]*wx;
      const bg=top*(1-wy)+bot*wy;
      if(bg<248){
        const v=Math.round(gray[ro+x]*255/bg);
        gray[ro+x]=v>255?255:v;
      }
    }
  }
}

function preprocessSourceToCanvas(imgOrCanvas){
  const w0=imgOrCanvas.naturalWidth||imgOrCanvas.width,h0=imgOrCanvas.naturalHeight||imgOrCanvas.height;
  if(!w0||!h0)throw new Error("Пустое изображение");
  const maxDim=Math.max(w0,h0);
  const preScale=maxDim>2600?2600/maxDim:1;
  const w=Math.max(1,Math.round(w0*preScale)),h=Math.max(1,Math.round(h0*preScale));
  const c0=document.createElement("canvas");
  c0.width=w;c0.height=h;
  const ctx0=c0.getContext("2d",{willReadFrequently:true});
  ctx0.fillStyle="#FFFFFF";
  ctx0.fillRect(0,0,w,h);
  ctx0.drawImage(imgOrCanvas,0,0,w,h);

  const imgData=ctx0.getImageData(0,0,w,h);
  const d=imgData.data;
  const gray=new Uint8Array(w*h);
  for(let i=0,p=0;i<gray.length;i++,p+=4){
    gray[i]=Math.round(0.299*d[p]+0.587*d[p+1]+0.114*d[p+2]);
  }
  normalizePaperLighting(gray,w,h);
  const clean=new Uint8Array(gray);

  // Адаптивное к разрешению удаление горизонтальных и вертикальных линий сетки таблицы (толщиной от 1 до maxThick px),
  // сохраняющее пересечения со штрихами букв и цифр (высота букв в 3–5 раз больше maxThick).
  const maxThick=Math.max(2,Math.min(7,Math.round(Math.min(w,h)/400)));
  const minHRun=Math.max(60,Math.round(w*0.085));
  for(let y=1;y<h-1;y++){
    const rowOff=y*w;
    let x=0;
    while(x<w){
      if(gray[rowOff+x]>=225){x++;continue}
      const x0=x;
      while(x<w&&gray[rowOff+x]<225)x++;
      if(x-x0>=minHRun){
        for(let xx=x0;xx<x;xx++){
          let yt=y,yb=y;
          while(yt>0&&y-yt<=maxThick&&gray[(yt-1)*w+xx]<180)yt--;
          while(yb<h-1&&yb-y<=maxThick&&gray[(yb+1)*w+xx]<180)yb++;
          if(yb-yt+1<=maxThick){
            const upRef=yt>=2?Math.max(gray[(yt-1)*w+xx],gray[(yt-2)*w+xx]):(yt===1?gray[xx]:255);
            const dnRef=yb<=h-3?Math.max(gray[(yb+1)*w+xx],gray[(yb+2)*w+xx]):(yb===h-2?gray[(h-1)*w+xx]:255);
            const upOk=upRef>=200,dnOk=dnRef>=200;
            if(upOk&&dnOk){
              for(let yy=yt;yy<=yb;yy++)clean[yy*w+xx]=255;
              if(yt>0&&gray[(yt-1)*w+xx]>175)clean[(yt-1)*w+xx]=255;
              if(yb<h-1&&gray[(yb+1)*w+xx]>175)clean[(yb+1)*w+xx]=255;
            }
          }
        }
      }
    }
  }

  // Удаление вертикальных линий таблицы любой толщины до maxThick
  const minVRun=Math.max(38,Math.round(h*0.055));
  for(let x=1;x<w-1;x++){
    let y=0;
    while(y<h){
      if(gray[y*w+x]>=225){y++;continue}
      const y0=y;
      while(y<h&&gray[y*w+x]<225)y++;
      if(y-y0>=minVRun){
        for(let yy=y0;yy<y;yy++){
          let xl=x,xr=x;
          while(xl>0&&x-xl<=maxThick&&gray[yy*w+(xl-1)]<180)xl--;
          while(xr<w-1&&xr-x<=maxThick&&gray[yy*w+(xr+1)]<180)xr++;
          if(xr-xl+1<=maxThick){
            const lfRef=xl>=2?Math.max(gray[yy*w+(xl-1)],gray[yy*w+(xl-2)]):(xl===1?gray[yy*w]:255);
            const rtRef=xr<=w-3?Math.max(gray[yy*w+(xr+1)],gray[yy*w+(xr+2)]):(xr===w-2?gray[yy*w+(w-1)]:255);
            const lfOk=lfRef>=200,rtOk=rtRef>=200;
            if(lfOk&&rtOk){
              for(let xx=xl;xx<=xr;xx++)clean[yy*w+xx]=255;
              if(xl>0&&gray[yy*w+(xl-1)]>175)clean[yy*w+(xl-1)]=255;
              if(xr<w-1&&gray[yy*w+(xr+1)]>175)clean[yy*w+(xr+1)]=255;
            }
          }
        }
      }
    }
  }

  for(let i=0,p=0;i<clean.length;i++,p+=4){
    const v=clean[i];
    d[p]=v;d[p+1]=v;d[p+2]=v;d[p+3]=255;
  }
  ctx0.putImageData(imgData,0,0);

  // Апскейл до оптимального разрешения для OCR (~2100–2400px по ширине) + вытягивание контраста текста
  const upFactor=w<1100?2.5:w<1650?1.75:1.15;
  const tw=Math.min(3200,Math.round(w*upFactor)),th=Math.min(4400,Math.round(h*upFactor));
  const c1=document.createElement("canvas");
  c1.width=tw;c1.height=th;
  const ctx1=c1.getContext("2d",{willReadFrequently:true});
  ctx1.fillStyle="#FFFFFF";
  ctx1.fillRect(0,0,tw,th);
  ctx1.imageSmoothingEnabled=true;
  ctx1.imageSmoothingQuality="high";
  ctx1.drawImage(c0,0,0,tw,th);

  const upData=ctx1.getImageData(0,0,tw,th);
  const ud=upData.data;
  for(let p=0;p<ud.length;p+=4){
    let v=Math.round((ud[p]-25)*(255/215));
    if(v<0)v=0;else if(v>255)v=255;
    ud[p]=v;ud[p+1]=v;ud[p+2]=v;
  }
  ctx1.putImageData(upData,0,0);
  return c1;
}

function loadImageElement(blobOrUrl,fileName=""){
  return new Promise((ok,bad)=>{
    const isHeic=/\.(heic|heif)$/i.test(fileName);
    const url=typeof blobOrUrl==="string"?blobOrUrl:URL.createObjectURL(blobOrUrl);
    const img=new Image();
    img.onload=()=>{if(typeof blobOrUrl!=="string")setTimeout(()=>URL.revokeObjectURL(url),2000);ok(img)};
    img.onerror=()=>{
      if(typeof blobOrUrl!=="string")URL.revokeObjectURL(url);
      bad(new Error(isHeic
        ?"Формат фото iPhone HEIC не открывается этим браузером напрямую — сделайте скриншот накладной или сохраните фото в JPG/PNG/PDF."
        :"Не удалось прочитать изображение. Проверьте, что файл не повреждён (поддерживаются JPG, PNG, WebP, PDF, Excel, DOCX)."));
    };
    img.src=url;
  });
}

/* ---------- ПАРСЕР ТЕКСТА И ТАБЛИЦ НАКЛАДНЫХ (С МАТЕМАТИЧЕСКОЙ СВЕРКОЙ ЦЕНА × КОЛ-ВО = СУММА И НДС 1С) ---------- */
function cleanProdName(s){
  s=String(s||"")
    .replace(/^[\s|¦:;!_‚„“”"'‘’`~—–\-•·]+/,"")
    .replace(/[\s|¦‚„“”"'‘’`~—–\-]+$/,"")
    .replace(/[‘’]/g,"")
    .replace(/\s+/g," ")
    .trim();
  s=s.replace(/^\d{1,3}\s*[|¦.)—–\-]?\s+(?=[A-Za-zА-Яа-яЁё$])/,"");
  // Удаление прилипшего справа кода номенклатуры 1С (например «... Black | 00-00014521»)
  s=s.replace(/\s+[|¦]\s*(?:00-\d{4,}|УТ-\d{4,}|\d{6,11})$/i,"");
  s=s.replace(/^(?:Р55|PSS|РSS)(?=\s)/i,"PS5")
     .replace(/(^|\s)[АA](?:ir|іг|г)[РP][оo][дd][s$](?=\s|$)/gi,"$1AirPods")
     .replace(/\$2([0-9])\b/g,"S2$1")
     .replace(/(\d+)\s*С[Ььb](?=\s|\)|,|$)/g,"$1Gb")
     .replace(/(^|\s)А(\d{2})(?=\s|$)/g,"$1A$2")
     .replace(/\bWatch\s+51(\d)\b/i,"Watch S1$1")
     .replace(/\b5(2[1-9])\s+(FE|Ultra|Plus)\b/g,"S$1 $2")
     .replace(/\b5([79]\d{2})[8B]\b/g,"S$1B")
     .replace(/\bHTO(\d)\b/g,"HT0$1")
     .replace(/\bНS0(\d)\b/g,"HS0$1")
     .replace(/(^|\s)МЕНМ[АA4](?=\s|$)/g,"$1MEHN4")
     .replace(/(^|\s)КН(?=\s|$)/g,"$1KH");
  return s.trim();
}

// Склейка русских разрядов тысяч с пробелами («1 200 800,00» -> «1200800,00», «96 700,00» -> «96700,00», «103 000» -> «103000»)
// без склеивания моделей/памяти («iPhone 16 128», «Redmi Note 15 256») и пар «9800,00 2»
function collapseSpacedNumbers(rawLine){
  let s=String(rawLine||"").replace(/[\u00A0\u202F\u2007\u2009]/g," ");
  let prev="";
  while(prev!==s){
    prev=s;
    // 1. Любые числа с дробной частью ,00 / .00 и группами по 3 цифры: «1 200 800,00» / «96 700,00»
    s=s.replace(/(^|[\s|¦:;(\-])(\d{1,3}) (\d{3})(?: (\d{3}))?([.,]\d{1,2})(?=[\s|¦:;)\-₽р]|$)/g,
      (_,pre,a,b,c,dec)=>pre+a+b+(c||"")+dec);
    // 2. Миллионы без копеек из 3 групп: «1 200 800»
    s=s.replace(/(^|[\s|¦:;(\-])(\d{1,3}) (\d{3}) (\d{3})(?=[\s|¦:;)\-₽р]|$)/g,
      (_,pre,a,b,c)=>pre+a+b+c);
  }
  // 3. Целые тысячи без копеек («96 700», «74 990», «103 000»): только если хвост заканчивается на 0 или 99 (а не 128/256/512)
  // и перед первой группой не стоит название линейки смартфона
  s=s.replace(/(^|[\s|¦:;(\-])(\d{1,3}) (\d{2}0|\d99)(?=[\s|¦:;)\-₽р]|$)/g,(m,pre,a,b,off,full)=>{
    const before=full.slice(0,off+pre.length).trimEnd();
    if(!before)return m; // в самом начале строки «1 500...» — это № строки «1»
    if(/(?:iphone|ipad|watch|galaxy|samsung|redmi|note|poco|pixel|xiaomi|honor|huawei|nothing|mi|mate)$/i.test(before))return m;
    return pre+a+b;
  });
  return s;
}

function parseNumObj(tok){
  if(tok==null||tok==="")return null;
  if(typeof tok==="number"&&isFinite(tok))return {val:tok,hasDec:!Number.isInteger(tok)};
  let s=String(tok).trim()
    .replace(/[\u00A0\u202F\u2007\u2009]/g," ")
    .replace(/(?:руб\.?|₽|р\.)$/i,"")
    .replace(/[()\[\]{}°©_\/|¦~‚„“”"'‘’`]+/g,"")
    .replace(/^[.,]+|[.,]+$/g,"")
    .trim();
  if(!s||/%$/.test(s))return null;
  // Безопасное восстановление буквы O/о вместо нуля внутри числа («196O0,00» -> «19600,00»)
  if(/^[\dОоOo.,\s]+$/.test(s)&&/\d/.test(s))s=s.replace(/[ОоOo]/g,"0");
  if(!/\d/.test(s))return null;
  if(/^\d{1,3}(?:\s+\d{3})+(?:[.,]\d{1,2})?$/.test(s))s=s.replace(/\s+/g,"");
  const mDec=s.match(/^(\d+)[.,](\d{1,2})$/);
  if(mDec)return {val:Number(mDec[1]+"."+mDec[2]),hasDec:true};
  if(/^\d+$/.test(s))return {val:Number(s),hasDec:false};
  return null;
}

function parseQtyTok(tok){
  const o=parseNumObj(tok);
  if(o&&o.val>0&&o.val<=10000)return o;
  // На размытом фото единица перед «шт» иногда читается как «l» или «I»
  const clean=String(tok||"").replace(/[|¦.,]/g,"").trim();
  if(/^[lIіІ]$/.test(clean))return {val:1,hasDec:false,fuzzyOne:true};
  if(/^[Зз]$/.test(clean))return {val:3,hasDec:false};
  return null;
}

function reconcileNums(o1,o2,oSum){
  let p=o1?o1.val:0,q=o2?o2.val:1,s=oSum?oSum.val:0;
  const h1=!!(o1&&o1.hasDec),h2=!!(o2&&o2.hasDec),hS=!!(oSum&&oSum.hasDec);
  // Восстановление пропущенной запятой в «,00» (например 3090000 -> 30900)
  if(!hS&&s>=100000&&s%100===0&&p>0&&q>0&&Math.abs(s/100-p*q)<2)s/=100;
  if(!h1&&p>=100000&&p%100===0&&s>0&&q>0&&Math.abs((p/100)*q-s)<2)p/=100;
  if(!h1&&!hS&&p>=100000&&s>=100000&&p%100===0&&s%100===0&&q>0&&Math.abs((p/100)*q-s/100)<2&&(h2||p>=1000000)){p/=100;s/=100}

  // Автоопределение порядка колонок: (Кол-во, Цена, Сумма) или (Цена, Кол-во, Сумма)
  if(p>0&&p<=500&&Number.isInteger(p)&&q>500&&Math.abs(p*q-s)<2){const tmp=p;p=q;q=tmp}
  if(!(q>0)&&p>0&&s>=p&&Math.abs(Math.round(s/p)-s/p)<0.01)q=Math.round(s/p);

  // Математическое самовосстановление цифр OCR по формуле Цена × Кол-во = Сумма
  if(q>=1&&s>0&&Math.abs(p*q-s)>=1){
    // Если в УПД/ТОРГ-12 Цена указана без НДС, а Сумма — с НДС (10% / 20% / 22%), берём фактическую цену закупки с НДС
    const ratio=p>0?s/(p*q):0;
    if(ratio>1.04&&ratio<1.26){
      p=Math.round((s/q)*100)/100;
    }else if(p>0&&Math.abs(s/p-Math.round(s/p))<0.005&&Math.round(s/p)>=1&&Math.round(s/p)<=500){
      q=Math.round(s/p);
    }else{
      const impP=Math.round((s/q)*100)/100;
      const sp=String(Math.round(p)),si=String(Math.round(impP));
      let diffs=0;
      if(sp.length===si.length)for(let i=0;i<sp.length;i++)if(sp[i]!==si[i])diffs++;
      if((sp.length===si.length&&diffs<=2)||!(p>0))p=impP;
    }
  }
  const rawP=o1?o1.val:0;
  const altCost=(rawP>0&&Math.abs(rawP-p)>=1)?Math.round(rawP*100)/100:0;
  if(!(s>0)&&p>0&&q>0)s=Math.round(p*q*100)/100;
  return {cost:Math.max(0,Math.round(p*100)/100),qty:q,sum:Math.max(0,Math.round(s*100)/100),altCost,noDec:!h1&&!hS};
}

const UNIT_RE=/^(?:шт\.?|штук[аи]?|ед\.?|уп\.?|упак\.?|компл\.?|к-т|пар[аы]?|wr|wt|wт|шг|шr|щт|pcs\.?|pc\.?|ea\.?)$/i;
const OKEI_RE=/^(?:796|778|839)$/;
const VAT_SKIP_RE=/^(?:\d{1,2}%|без|ндс|безндс|не|облагается|в|т\.?ч\.?|—|–|-)$/i;

function filterPostUnitNums(rawToks){
  const out=[];
  for(const t of rawToks){
    const cl=t.replace(/^[|¦.,]+|[|¦.,]+$/g,"");
    if(!cl||VAT_SKIP_RE.test(cl)||/^\d{1,2}%$/.test(cl))continue;
    const o=parseNumObj(cl);
    if(o)out.push(o);
  }
  return out;
}

// Выбирает итоговую сумму строки (с учётом НДС сверху в УПД ИЛИ «в т.ч. НДС» последней колонкой в счёте 1С)
function pickPriceAndFinalSum(qtyVal,numsAfter){
  if(!numsAfter.length)return null;
  if(numsAfter.length===1)return {oPrice:numsAfter[0],oSum:{val:numsAfter[0].val*qtyVal,hasDec:numsAfter[0].hasDec}};
  const oPrice=numsAfter[0];
  const baseExpect=oPrice.val*qtyVal;
  const last=numsAfter[numsAfter.length-1];
  // Если последняя колонка — «В т.ч. НДС» (например 3 266,67 при сумме 19 600,00), берём колонку Суммы перед НДС
  if(numsAfter.length>=3&&last.val<baseExpect*0.45){
    const prev=numsAfter[numsAfter.length-2];
    if(Math.abs(prev.val-baseExpect)<=Math.max(2,baseExpect*0.25))return {oPrice,oSum:prev};
  }
  return {oPrice,oSum:last};
}

const invoiceSum=rows=>rows.reduce((s,r)=>s+Math.round(num(r.qty)*App.kopeks(r.cost)),0)/100;

// Не склеивать количество с трёхзначной ценой (2 350,00 700,00).
// Сначала проверяем числовые колонки, пока исходные пробелы ещё сохранены.
function numericTail(line,qtyFirst){
  const tokens=line.replace(/\s*(?:₽|руб\.?)$/i,"").split(/\s+/);
  let unit=-1;
  for(let k=tokens.length-1;k>=1;k--)if(UNIT_RE.test(tokens[k])){unit=k;break}
  // Цена и сумма могут содержать пробелы тысяч. Подтверждаем разбиение до копейки.
  const start=unit>=0?unit+1:Math.max(2,tokens.length-6);
  for(let i=start;i<tokens.length-1;i++){
    const a=unit>=0?parseQtyTok(tokens[unit-1]):parseNumObj(tokens[i-1]);
    if(!a)continue;
    const desc=tokens.slice(0,(unit>=0?unit:i)-1).join(" ");
    if(!/[a-zа-яё]{2,}/i.test(desc))continue;
    for(let j=i+1;j<tokens.length&&j<=i+3;j++){
      const b=parseNumObj(tokens.slice(i,j).join(" ")),sum=parseNumObj(tokens.slice(j).join(" "));
      if(!b||!sum)continue;
      const first=unit>=0||(qtyFirst??(b.hasDec&&!a.hasDec||!a.hasDec&&a.val<b.val));
      const qty=first?a:b,price=first?b:a;
      if(Number.isInteger(qty.val)&&qty.val>=1&&qty.val<=10000&&qty.val*App.kopeks(price.val)===App.kopeks(sum.val))
        return {desc,o1:price,o2:qty,oSum:sum};
    }
    if(unit>=0)break;
  }
  return null;
}

App.parseInvoiceText=function(text){
  const rawLines=String(text||"").replace(/\r\n?/g,"\n")
    .replace(/(\d[.,]\d{2})[ \t]+(?=\d{1,3}[.)]?[ \t]+([A-Za-zА-Яа-яЁё]{2,})[^\n]*\d[.,]\d{2})/g,
      (match,amount,next)=>UNIT_RE.test(next)?match:amount+"\n")
    .split("\n").map(l=>l.replace(/[|¦]+/g," ").trim().replace(/(\d)(шт\.?)(?=\s|$)/gi,"$1 $2")).filter(Boolean);
  let qtyFirst,expectedRows=0;
  let invoiceNo="",supplierHint="",counterpartyHint="",invTotal=0,totalQty=0,pendingDesc="";
  let numberedRowsCount=0,lastEmittedCanExtend=false;
  const items=[];
  const headerSkipRe=/(?:наименование\s+товара|наименование\s+работ|товары\s*\(работы,\s*услуги\)|номенклатура.*кол|ед\.\s*изм|кол-?во.*сумма|цена.*кол-?во|код\s+по\s+океи|налоговая\s+ставка)/i;
  const footerStopRe=/^(?:итого\s+к\s+оплате|всего\s+к\s+оплате|всего\s+наименований|в\s+том\s+числе\s+ндс|сумма\s+ндс|без\s+налога\s*\(ндс\)|руководитель|генеральный\s+директор|индивидуальный\s+предприниматель|главный\s+бухгалтер|бухгалтер|отпустил|получил|подпись|м\.п\.|оплатить\s+не\s+позднее|внимание!?\s+оплата)/i;
  const bankHeaderRe=/(?:^|\s)(?:бик\s*\d{9}|к\/с\s*\d{10,}|р\/с\s*\d{10,}|сч\.\s*№\s*\d{15,}|инн\s*\d{10,12}\s*кпп|банк\s+получателя|получатель\s*:)/i;

  for(const raw of rawLines){
    const line=collapseSpacedNumbers(raw);
    const declared=line.match(/^всего\s+(?:наименований|позиций|строк)\s*:?\s*(\d+)/i);
    if(declared){
      expectedRows=Number(declared[1]);
      const amount=line.match(/на\s+сумму\s+([\d., ]+)/i);
      if(amount)invTotal=parseNumObj(amount[1])?.val||invTotal;
      pendingDesc="";lastEmittedCanExtend=false;continue;
    }
    const qtyCol=line.search(/кол(?:-?во|ичество)/i),priceCol=line.search(/цена/i);
    if(qtyCol>=0&&priceCol>=0){qtyFirst=qtyCol<priceCol;pendingDesc="";lastEmittedCanExtend=false;continue}
    const mDoc=line.match(/(?:товарная\s+накладная|накладная|invoice|сч[её]т(?:-фактура|\s+на\s+оплату|\s+оферта)?|универсальный\s+передаточный\s+документ|упд|товарный\s+чек|заказ(?:\s+покупателя)?)\s*(?:№|no\.?|n|#)\s*([A-Za-zА-Яа-яЁё0-9\/_-]{1,36})(?:\s+от\s+([0-9]{1,2}[.\/][0-9]{1,2}[.\/][0-9]{2,4}|\d{1,2}\s+[А-Яа-яЁё]+\s+\d{4}(?:\s*г\.?)?))?/i);
    if(mDoc&&!invoiceNo)invoiceNo=(mDoc[1]+(mDoc[2]?" от "+mDoc[2].replace(/\s*г\.?$/i,""):"")).trim();

    const mSup=line.match(/^(?:поставщик|продавец|исполнитель|грузоотправитель)\s*(?:\([^)]*\))?\s*[:\-]?\s*(.+)$/i);
    if(mSup&&!supplierHint){
      const cand=mSup[1].replace(/[|_]+$/g,"").split(/,\s*(?:инн|кпп|\d{6})/i)[0].trim();
      if(cand.length>=2)supplierHint=cand;
    }

    const mCust=line.match(/^(?:заказчик|покупатель|плательщик)\s*(?:\([^)]*\))?\s*[:\-]?\s*(.+)$/i);
    if(mCust&&!counterpartyHint){
      const cand=mCust[1].replace(/[|_]+$/g,"").split(/,\s*(?:инн|кпп|\d{6})/i)[0].trim();
      if(cand.length>=2)counterpartyHint=cand;
    }

    if(/^(?:итого|всего(?:\s+по\s+накладной|\s+по\s+сч[её]ту|\s+к\s+оплате)?)(?=[\s:|]|$)/i.test(line)&&!/^(?:итого|всего)\s+к\s+оплате\s*:\s*[А-Яа-яЁё]{3,}/i.test(line)){
      const nums=(line.match(/\d+(?:[.,]\d{1,2})?/g)||[]).map(parseNumObj).filter(Boolean);
      if(nums.length>=2){
        const maxVal=Math.max(...nums.map(x=>x.val));
        const firstSmall=nums.find(x=>x.val>0&&x.val<=5000&&x.val<maxVal);
        if(firstSmall)totalQty=firstSmall.val;
        invTotal=maxVal;
      }else if(nums.length===1){
        if(/шт/i.test(line))totalQty=nums[0].val;else invTotal=nums[0].val;
      }
      pendingDesc="";lastEmittedCanExtend=false;continue;
    }
    if(footerStopRe.test(line)){pendingDesc="";lastEmittedCanExtend=false;continue}
    if(mDoc||headerSkipRe.test(line)||bankHeaderRe.test(line)){pendingDesc="";lastEmittedCanExtend=false;continue}
    if(/^(?:заказчик|поставщик|продавец|покупатель|грузоотправитель|грузополучатель|основание)(?=[\s:(]|$)/i.test(line)){lastEmittedCanExtend=false;continue}
    // Строка нумерации колонок ТОРГ-12 / УПД («1 2 3 4 5 6 7 8 9»)
    if(/^(?:1[\s|¦]+2[\s|¦]+3[\s|¦]+4[\s|¦]+5\b)/.test(line)){pendingDesc="";lastEmittedCanExtend=false;continue}

    // 1. Разбор табличных строк с табуляцией или «;» (цифровой PDF, буфер обмена из Excel/1С)
    const tailMatch=numericTail(raw,qtyFirst);
    if(!tailMatch&&(line.includes("\t")||line.split(";").length>=4)){
      const rawCells=(line.includes("\t")?line.split("\t"):line.split(";")).map(c=>c.replace(/^[|¦\s]+|[|¦\s]+$/g,"")).filter(Boolean);
      const uCellIdx=rawCells.findIndex(c=>UNIT_RE.test(c.replace(/[.,]/g,"")));
      const textCells=rawCells.filter(c=>/[A-Za-zА-Яа-яЁё]{2,}/.test(c)&&!UNIT_RE.test(c.replace(/[.,]/g,""))&&!VAT_SKIP_RE.test(c));
      if(textCells.length){
        let matchedTab=null;
        if(uCellIdx>=1){
          let afterCells=rawCells.slice(uCellIdx+1);
          if(afterCells.length>=3&&OKEI_RE.test(afterCells[0]))afterCells=afterCells.slice(1);
          const afterNums=filterPostUnitNums(afterCells);
          if(afterNums.length===1&&uCellIdx>=2){
            // Цена | Кол-во | Ед. | Сумма
            const oQty=parseQtyTok(rawCells[uCellIdx-1])||{val:1,hasDec:false};
            const oPrice=parseNumObj(rawCells[uCellIdx-2]);
            if(oPrice)matchedTab={name:textCells[0],o1:oPrice,o2:oQty,oSum:afterNums[0]};
          }else if(afterNums.length>=3&&afterNums[0].val>=1&&afterNums[0].val<=5000&&Math.abs(afterNums[0].val*afterNums[1].val-afterNums[2].val)<=Math.max(2,afterNums[2].val*0.02)){
            // ТОРГ-12 / УПД: Ед. | [796] | Кол-во | Цена | Сумма без НДС | [Ставка | НДС] | Сумма с НДС
            const ps=pickPriceAndFinalSum(afterNums[0].val,afterNums.slice(1));
            if(ps)matchedTab={name:textCells[0],o1:ps.oPrice,o2:afterNums[0],oSum:ps.oSum};
          }else if(afterNums.length>=2){
            // 1С Счёт: Кол-во | Ед. | Цена | Сумма
            const oQty=parseQtyTok(rawCells[uCellIdx-1])||{val:1,hasDec:false};
            const ps=pickPriceAndFinalSum(oQty.val,afterNums);
            if(ps)matchedTab={name:textCells[0],o1:ps.oPrice,o2:oQty,oSum:ps.oSum};
          }
        }
        if(!matchedTab){
          const cleanNumCells=rawCells.filter(c=>!VAT_SKIP_RE.test(c)&&!/^\d{1,2}%$/.test(c)&&!OKEI_RE.test(c)).map(parseNumObj).filter(Boolean);
          // Отсекаем ведущий порядковый № строки, если чисел >= 4
          const workNums=cleanNumCells.length>=4&&cleanNumCells[0].val===items.length+1?cleanNumCells.slice(1):cleanNumCells;
          if(workNums.length>=3){
            const tail=workNums.slice(-3);
            matchedTab={name:textCells[0],o1:tail[0],o2:tail[1],oSum:tail[2]};
          }else if(workNums.length===2){
            matchedTab={name:textCells[0],o1:workNums[0],o2:workNums[1],oSum:{val:workNums[0].val*workNums[1].val,hasDec:workNums[0].hasDec}};
          }
        }
        if(matchedTab){
          const hasLeadNum=/^\d{1,3}$/.test(rawCells[0])||/^\d{1,3}\s+/.test(matchedTab.name);
          const nm=cleanProdName((pendingDesc?pendingDesc+" ":"")+matchedTab.name);
          if(nm){
            const r=reconcileNums(matchedTab.o1,matchedTab.o2,matchedTab.oSum);
            items.push({name:nm,qty:r.qty,cost:r.cost,sum:r.sum,_alt:r.altCost,_noDec:r.noDec});
            if(hasLeadNum)numberedRowsCount++;
            lastEmittedCanExtend=hasLeadNum;
            pendingDesc="";continue;
          }
        }
      }
    }

    // 2. Разбор строк OCR и пробельных таблиц (убираем одиночные символы вертикальных границ «|», «¦»)
    const tokens=line.split(/\s+/).map(t=>t.replace(/^[|¦]+|[|¦]+$/g,"")).filter(Boolean);
    let matched=tailMatch;
    if(!matched&&tokens.length>=3){
      // Ищем единицу измерения с конца строки («шт», «ед», «уп», «pcs»)
      let uIdx=-1;
      for(let k=tokens.length-2;k>=1;k--){
        if(UNIT_RE.test(tokens[k].replace(/[.,]/g,""))){uIdx=k;break}
      }
      if(uIdx>=1){
        let afterSlice=tokens.slice(uIdx+1);
        if(afterSlice.length>=3&&OKEI_RE.test(afterSlice[0]))afterSlice=afterSlice.slice(1);
        const afterNums=filterPostUnitNums(afterSlice);

        if(afterNums.length===1&&uIdx>=2){
          // Формат A (2985.jpg): ... <Цена> <Кол-во> шт <Сумма>
          const oSum=afterNums[0];
          const oQty=parseQtyTok(tokens[uIdx-1])||{val:1,hasDec:false};
          const oPrice=parseNumObj(tokens[uIdx-2]);
          if(oPrice&&oSum){
            matched={desc:tokens.slice(0,uIdx-2).join(" "),o1:oPrice,o2:oQty,oSum};
          }
        }else if(afterNums.length>=3&&afterNums[0].val>=1&&afterNums[0].val<=5000&&Math.abs(afterNums[0].val*afterNums[1].val-afterNums[2].val)<=Math.max(2,afterNums[2].val*0.02)){
          // Формат C (ТОРГ-12 / УПД с НДС): ... Наименование шт [796] <Кол-во> <Цена> <Сумма без НДС> [20% <НДС>] <Сумма с НДС>
          const ps=pickPriceAndFinalSum(afterNums[0].val,afterNums.slice(1));
          if(ps){
            matched={desc:tokens.slice(0,uIdx).join(" "),o1:ps.oPrice,o2:afterNums[0],oSum:ps.oSum};
          }
        }else if(afterNums.length>=2){
          // Формат B (1С Счёт на оплату): ... Наименование <Кол-во> шт <Цена> <Сумма> [НДС]
          const oQty=parseQtyTok(tokens[uIdx-1]);
          if(oQty){
            const ps=pickPriceAndFinalSum(oQty.val,afterNums);
            if(ps&&(uIdx>=2||pendingDesc)){
              matched={desc:tokens.slice(0,uIdx-1).join(" "),o1:ps.oPrice,o2:oQty,oSum:ps.oSum};
            }
          }
        }
      }

      // Фолбэк: строка без единицы измерения (... <Цена> <Кол-во> <Сумма> или ... <Кол-во> <Цена> <Сумма>)
      if(!matched&&uIdx<0&&tokens.length>=4){
        let endIdx=tokens.length;
        while(endIdx>3&&VAT_SKIP_RE.test(tokens[endIdx-1]))endIdx--;
        const o3=parseNumObj(tokens[endIdx-1]);
        const o2=parseNumObj(tokens[endIdx-2]);
        const o1=parseNumObj(tokens[endIdx-3]);
        const desc=tokens.slice(0,endIdx-3).join(" ");
        if(o1&&o2&&o3&&(/[A-Za-zА-Яа-яЁё]{2,}/.test(desc)||pendingDesc)){
          matched={desc,o1,o2,oSum:o3};
        }
      }
      // Фолбэк: прайс-формат (... <Цена> <Кол-во>)
      if(!matched&&uIdx<0&&tokens.length>=3&&!pendingDesc){
        const o2=parseNumObj(tokens[tokens.length-1]);
        const o1=parseNumObj(tokens[tokens.length-2]);
        const desc=tokens.slice(0,tokens.length-2).join(" ");
        if(o1&&o2&&/[A-Za-zА-Яа-яЁё]{3,}/.test(desc)&&(o1.val>=100||o2.val>=100)){
          const price=o1.val>=o2.val?o1:o2;
          const qty=o1.val>=o2.val?o2:o1;
          if(qty.val>=1&&qty.val<=500&&Number.isInteger(qty.val)){
            matched={desc,o1:price,o2:qty,oSum:{val:price.val*qty.val,hasDec:price.hasDec}};
          }
        }
      }
    }

    if(matched){
      if(/^\d{1,3}[.)]?\s+[—–-]?\s*[a-zа-яё]/i.test(matched.desc))pendingDesc="";
      const combinedRaw=((pendingDesc?pendingDesc+" ":"")+matched.desc).trim();
      const hasLeadNum=/^\d{1,3}\s*[|¦.)\-]?\s+[A-Za-zА-Яа-яЁё$]/.test(combinedRaw);
      const full=cleanProdName(combinedRaw);
      pendingDesc="";
      if(full&&/[A-Za-zА-Яа-яЁё0-9]{2,}/.test(full)){
        const r=reconcileNums(matched.o1,matched.o2,matched.oSum);
        items.push({name:full,qty:r.qty,cost:r.cost,sum:r.sum,_alt:r.altCost,_noDec:r.noDec});
        if(hasLeadNum)numberedRowsCount++;
        lastEmittedCanExtend=hasLeadNum;
      }
    }else{
      const startsWithRowNum=/^\d{1,3}\s*[|¦.)\-]?\s+[A-Za-zА-Яа-яЁё$]/.test(line);
      if(startsWithRowNum||(pendingDesc&&/[A-Za-zА-Яа-яЁё]/.test(line))){
        pendingDesc=(pendingDesc&&!startsWithRowNum?pendingDesc+" ":"")+line;
        lastEmittedCanExtend=false;
      }else if(lastEmittedCanExtend&&numberedRowsCount>=1&&items.length&&/[A-Za-zА-Яа-яЁё0-9]{2,}/.test(line)&&!/^\d+$/.test(line)){
        // В счетах 1С числа часто выровнены по ВЕРХНЕЙ строке ячейки, а хвост длинного названия переносится на следующую строку без №
        const tail=cleanProdName(line);
        if(tail)items[items.length-1].name=(items[items.length-1].name+" "+tail).replace(/\s+/g," ").trim();
      }
    }
  }

  let calcSum=invoiceSum(items);
  if(invTotal>=100000&&!String(invTotal).includes(".")&&invTotal%100===0&&Math.abs(invTotal/100-calcSum)<2)invTotal/=100;
  // Глобальная математическая сверка строк с итогом документа (исправляет пропущенную запятую «,00» или спорную цифру Цена/Сумма)
  if(invTotal>0&&Math.abs(calcSum-invTotal)>=1){
    for(const it of items){
      if(it._noDec&&it.cost>=10000&&it.cost%100===0){
        const candSum=calcSum-it.qty*it.cost+it.qty*(it.cost/100);
        if(App.moneyDiff(candSum,invTotal)===0){
          it.cost=Math.round(it.cost)/100;it.sum=Math.round(it.qty*it.cost*100)/100;calcSum=Math.round(candSum*100)/100;
        }
      }
      if(it._alt>0&&Math.abs(calcSum-invTotal)>=1){
        const candSum=calcSum-it.qty*it.cost+it.qty*it._alt;
        if(Math.abs(candSum-invTotal)<2){
          it.cost=it._alt;it.sum=Math.round(it.qty*it.cost*100)/100;calcSum=Math.round(candSum*100)/100;
        }
      }
    }
  }
  items.forEach(it=>{delete it._alt;delete it._noDec});
  const calcQty=items.reduce((s,x)=>s+x.qty,0);
  return {
    invoiceNo,
    expectedRows,
    supplierHint:supplierHint||counterpartyHint||"",
    hasExplicitSupplier:!!supplierHint,
    invTotal:invTotal||calcSum,
    docTotalFound:invTotal>0,
    totalQty:totalQty||calcQty,
    calcSum,
    calcQty,
    items
  };
};

/* ---------- РАЗБОР СТРУКТУРИРОВАННЫХ ТАБЛИЦ (EXCEL, CSV, DOCX, HTML — ВКЛЮЧАЯ 2-СТРОЧНЫЕ ШАПКИ 1С УПД / ТОРГ-12) ---------- */
function sanitizeCode(val){
  const s=String(val||"").trim();
  if(!s||/^(?:[-—–0]+|нет|б\/н|n\/a|null)$/i.test(s))return "";
  return s.slice(0,64);
}

App.parseInvoiceRows=function(rows){
  rows=(rows||[]).map(r=>(r||[]).map(c=>String(c==null?"":c).replace(/[\u00A0\u202F]/g," ").replace(/\s+/g," ").trim())).filter(r=>r.some(Boolean));
  if(!rows.length)return App.parseInvoiceText("");

  let invoiceNo="",supplierHint="",hasExplicitSup=false,invTotal=0;

  let hi=-1,headerSpan=1;
  const col={name:-1,cost:-1,qty:-1,sum:-1,sumWithVat:-1,sku:-1,barcode:-1};

  for(let r=0;r<Math.min(rows.length,30);r++){
    const row=rows[r];
    const line=row.join(" ");
    const mDoc=line.match(/(?:товарная\s+накладная|накладная|invoice|сч[её]т(?:-фактура|\s+на\s+оплату)?|универсальный\s+передаточный\s+документ|упд)\s*(?:№|no\.?|n|#)\s*([A-Za-zА-Яа-яЁё0-9\/_-]{1,36})(?:\s+от\s+([0-9]{1,2}[.\/][0-9]{1,2}[.\/][0-9]{2,4}|\d{1,2}\s+[А-Яа-яЁё]+\s+\d{4}))?/i);
    if(mDoc&&!invoiceNo)invoiceNo=(mDoc[1]+(mDoc[2]?" от "+mDoc[2]:"")).trim();
    const mSup=line.match(/(?:^|\s)(поставщик|продавец|исполнитель|заказчик)\s*[:\-]?\s*([^\t;|]{2,70})/i);
    if(mSup&&!supplierHint){
      supplierHint=mSup[2].split(/,\s*(?:инн|кпп|\d{6})/i)[0].trim();
      hasExplicitSup=/^(?:поставщик|продавец|исполнитель)$/i.test(mSup[1]);
    }

    // Проверяем 1-строчную шапку и склеенную 2-строчную шапку (как в 1С ТОРГ-12 / УПД)
    for(const span of [1,2]){
      if(span===2&&r+1>=rows.length)continue;
      const nextRow=span===2?rows[r+1]:[];
      const maxCols=Math.max(row.length,nextRow.length);
      let hits=0;
      const tmp={name:-1,cost:-1,qty:-1,sum:-1,sumWithVat:-1,sku:-1,barcode:-1};
      for(let idx=0;idx<maxCols;idx++){
        const c1=(row[idx]||"").toLowerCase();
        const c2=(nextRow[idx]||"").toLowerCase();
        const cl=(c1+" "+c2).trim();
        if(!cl)continue;
        if(tmp.name<0&&/^(?:наименование|товар(?:ы|\s*\(работы)?|номенклатура|модель|описание|позиция)/i.test(cl)&&!/ед\.?\s*изм|единица/i.test(cl)){tmp.name=idx;hits++;continue}
        if(tmp.barcode<0&&/^(?:штрихкод|штрих-код|шк\b|barcode|ean)/i.test(cl)){tmp.barcode=idx;hits++;continue}
        if(tmp.sku<0&&/^(?:артикул|код(?:\s+товара|\s+номенклатуры)?|sku|part)/i.test(cl)&&!/океи/i.test(cl)){tmp.sku=idx;hits++;continue}
        if(tmp.qty<0&&/^(?:кол-?во|количество|приход)/i.test(cl)){tmp.qty=idx;hits++;continue}
        if(tmp.cost<0&&/^(?:цена|закупка|цена\s*\(тариф\)|цена\s+за\s+ед|опт)/i.test(cl)){tmp.cost=idx;hits++;continue}
        // Важно: НЕ путать «Сумма НДС» / «Сумма налога» с итоговой суммой строки!
        if(/(?:с\s+налогом|с\s+ндс|всего\s+с\s+ндс)/i.test(cl)&&!/без\s+налога|без\s+ндс/i.test(cl)){tmp.sumWithVat=idx;hits++;continue}
        if(tmp.sum<0&&/^(?:сумма|всего|стоимость|итого)/i.test(cl)&&!/(?:сумма\s+ндс|сумма\s+налога|в\s+т\.?\s*ч\.?\s*ндс|налоговая\s+ставка)/i.test(cl)){tmp.sum=idx;hits++;continue}
      }
      if(tmp.name>=0&&(tmp.cost>=0||tmp.qty>=0||tmp.sum>=0||tmp.sumWithVat>=0)&&hits>=2){
        hi=r;headerSpan=span;Object.assign(col,tmp);break;
      }
    }
    if(hi>=0)break;
  }

  if(hi<0)return App.parseInvoiceText(rows.map(r=>r.join("\t")).join("\n"));
  const effectiveSumCol=col.sumWithVat>=0?col.sumWithVat:col.sum;

  const items=[];
  for(let r=hi+headerSpan;r<rows.length;r++){
    const row=rows[r];
    const joined=row.join(" ");
    // Пропускаем техническую строку нумерации граф ТОРГ-12 / УПД («1 | 2 | 3 | 4 | 5...»)
    const nonEmpty=row.filter(Boolean);
    if(nonEmpty.length>=4&&nonEmpty.every((c,idx)=>/^\d{1,2}[аб]?$/i.test(c)&&(idx===0||parseInt(c,10)>=1)))continue;

    if(/(?:^|\s)(?:итого|всего\s+к\s+оплате|всего\s+по\s+накладной|всего\s+по\s+сч[её]ту)(?=[\s:|]|$)/i.test(joined)){
      const nums=row.map(c=>parseNumObj(collapseSpacedNumbers(c))).filter(Boolean).map(x=>x.val).filter(v=>v>0);
      if(nums.length)invTotal=Math.max(...nums);
      continue;
    }
    const rawName=col.name>=0?row[col.name]:"";
    const name=cleanProdName(rawName);
    if(!name||!/[A-Za-zА-Яа-яЁё]{2,}/.test(name))continue;
    if(/^(?:итого|всего|в\s+том\s+числе\s+ндс|без\s+налога|руководитель|бухгалтер|генеральный\s+директор)/i.test(name))continue;

    const oCost=col.cost>=0?parseNumObj(collapseSpacedNumbers(row[col.cost])):null;
    const oQty=col.qty>=0?parseQtyTok(collapseSpacedNumbers(row[col.qty])):null;
    const oSum=(effectiveSumCol>=0?parseNumObj(collapseSpacedNumbers(row[effectiveSumCol])):null)
      ||(col.sum>=0?parseNumObj(collapseSpacedNumbers(row[col.sum])):null);
    if(!oCost&&!oSum&&!oQty)continue;

    const rec=reconcileNums(
      oCost||(oSum&&oQty&&oQty.val>0?{val:oSum.val/oQty.val,hasDec:true}:{val:0,hasDec:false}),
      oQty||{val:1,hasDec:false},
      oSum||{val:(oCost?oCost.val:0)*(oQty?oQty.val:1),hasDec:true}
    );
    items.push({
      name,
      sku:col.sku>=0?sanitizeCode(row[col.sku]):"",
      barcode:col.barcode>=0?sanitizeCode(row[col.barcode]):"",
      qty:rec.qty,
      cost:rec.cost,
      sum:rec.sum
    });
  }

  const calcSum=Math.round(items.reduce((s,x)=>s+x.qty*x.cost,0)*100)/100;
  const calcQty=items.reduce((s,x)=>s+x.qty,0);
  return {
    invoiceNo,
    supplierHint,
    hasExplicitSupplier:hasExplicitSup,
    invTotal:invTotal||calcSum,
    docTotalFound:invTotal>0,
    totalQty:calcQty,
    calcSum,
    calcQty,
    items
  };
};

/* ---------- ЧТЕНИЕ PDF, DOCX (С ПОДДЕРЖКОЙ CENTRAL DIRECTORY), EXCEL, HTML, 1С XML И ФОТО ---------- */
async function inflateRawBytes(slice){
  if(typeof DecompressionStream==="undefined")throw new Error("Браузер не поддерживает распаковку DOCX");
  const ds=new DecompressionStream("deflate-raw");
  const writer=ds.writable.getWriter();
  writer.write(slice);writer.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

async function readZipEntryText(arrayBuffer,targetPath){
  const bytes=new Uint8Array(arrayBuffer);
  const view=new DataView(arrayBuffer);
  const dec=new TextDecoder("utf-8");

  // 1. Надёжный поиск через ZIP Central Directory (работает и для Word, и для Google Docs / LibreOffice с compSize=0 в Local Header)
  let eocd=-1;
  const minEocd=Math.max(0,bytes.length-65558);
  for(let i=bytes.length-22;i>=minEocd;i--){
    if(view.getUint32(i,true)===0x06054b50){eocd=i;break}
  }
  if(eocd>=0){
    const cdSize=view.getUint32(eocd+12,true);
    const cdOffset=view.getUint32(eocd+16,true);
    let p=cdOffset;
    const cdEnd=Math.min(bytes.length,cdOffset+cdSize);
    while(p+46<=cdEnd&&view.getUint32(p,true)===0x02014b50){
      const method=view.getUint16(p+10,true);
      const compSize=view.getUint32(p+20,true);
      const nameLen=view.getUint16(p+28,true);
      const extraLen=view.getUint16(p+30,true);
      const commentLen=view.getUint16(p+32,true);
      const localOff=view.getUint32(p+42,true);
      const name=dec.decode(bytes.subarray(p+46,p+46+nameLen));
      if(name===targetPath&&localOff+30<=bytes.length&&view.getUint32(localOff,true)===0x04034b50){
        const lNameLen=view.getUint16(localOff+26,true);
        const lExtraLen=view.getUint16(localOff+28,true);
        const dataStart=localOff+30+lNameLen+lExtraLen;
        const slice=bytes.subarray(dataStart,dataStart+compSize);
        if(method===0)return dec.decode(slice);
        if(method===8)return dec.decode(await inflateRawBytes(slice));
      }
      p+=46+nameLen+extraLen+commentLen;
    }
  }

  // 2. Фолбэк по Local File Headers
  let pos=0;
  while(pos+30<bytes.length&&view.getUint32(pos,true)===0x04034b50){
    const method=view.getUint16(pos+8,true);
    const compSize=view.getUint32(pos+18,true);
    const nameLen=view.getUint16(pos+26,true);
    const extraLen=view.getUint16(pos+28,true);
    const name=dec.decode(bytes.subarray(pos+30,pos+30+nameLen));
    const dataStart=pos+30+nameLen+extraLen;
    if(!compSize&&name!==targetPath)break;
    const slice=bytes.subarray(dataStart,dataStart+compSize);
    if(name===targetPath){
      if(method===0)return dec.decode(slice);
      if(method===8)return dec.decode(await inflateRawBytes(slice));
      break;
    }
    pos=dataStart+compSize;
  }
  return "";
}

async function extractDocxRows(arrayBuffer){
  const xmlText=await readZipEntryText(arrayBuffer,"word/document.xml");
  if(!xmlText)throw new Error("Не удалось прочитать содержимое DOCX (проверьте, что это файл .docx, а не старый бинарный .doc)");
  const doc=new DOMParser().parseFromString(xmlText,"application/xml");
  const rows=[];
  const body=[...doc.getElementsByTagName("*")].find(n=>n.localName==="body")||doc.documentElement;
  [...body.children].forEach(ch=>{
    if(ch.localName==="p"){
      const t=[...ch.getElementsByTagName("*")].filter(n=>n.localName==="t").map(n=>n.textContent).join("").trim();
      if(t)rows.push([t]);
    }else if(ch.localName==="tbl"){
      const trs=[...ch.children].filter(n=>n.localName==="tr");
      trs.forEach(tr=>{
        const tcs=[...tr.children].filter(n=>n.localName==="tc");
        const cells=tcs.map(tc=>{
          const ps=[...tc.children].filter(n=>n.localName==="p");
          if(ps.length){
            return ps.map(p=>[...p.getElementsByTagName("*")].filter(n=>n.localName==="t").map(n=>n.textContent).join("")).join(" ").trim();
          }
          return [...tc.getElementsByTagName("*")].filter(n=>n.localName==="t").map(n=>n.textContent).join(" ").trim();
        });
        if(cells.some(Boolean))rows.push(cells);
      });
    }
  });
  const parsed=App.parseInvoiceRows(rows);
  if(parsed.items.length)return parsed;
  return App.parseInvoiceText(rows.map(r=>r.join("\t")).join("\n"));
}

function parseXmlOrHtml(text){
  const isXml=/^\s*<\?xml/i.test(text)||/<КоммерческаяИнформация|<Файл\s/i.test(text);
  const doc=new DOMParser().parseFromString(text,isXml?"application/xml":"text/html");

  // 1. Поддержка ЭДО УПД ФНС XML (<СвТов НаимТов="..." КолТов="..." ЦенаТов="..." СтТовУчНал="...">)
  const updGoods=[...doc.getElementsByTagName("СвТов")];
  if(updGoods.length){
    const items=updGoods.map(g=>{
      const name=cleanProdName(g.getAttribute("НаимТов")||"");
      const qty=num(g.getAttribute("КолТов")??1);
      const sumWithVat=num(g.getAttribute("СтТовУчНал"))||num(g.getAttribute("СтТовБезНДС"));
      const rawPrice=num(g.getAttribute("ЦенаТов"));
      const cost=sumWithVat>0&&qty>0?Math.round((sumWithVat/qty)*100)/100:rawPrice;
      const dop=g.getElementsByTagName("ДопСведТов")[0];
      const sku=sanitizeCode(dop&&(dop.getAttribute("КодТов")||dop.getAttribute("АртикулТов"))||"");
      return name?{name,sku,barcode:"",qty,cost,sum:sumWithVat||Math.round(qty*cost*100)/100}:null;
    }).filter(Boolean);
    const svSch=doc.getElementsByTagName("СвСчФакт")[0];
    const invNo=svSch?[svSch.getAttribute("НомерСчФ"),svSch.getAttribute("ДатаСчФ")&&"от "+svSch.getAttribute("ДатаСчФ")].filter(Boolean).join(" "):"";
    const calcSum=Math.round(items.reduce((s,x)=>s+x.qty*x.cost,0)*100)/100;
    const calcQty=items.reduce((s,x)=>s+x.qty,0);
    return {invoiceNo:invNo,supplierHint:"",hasExplicitSupplier:false,invTotal:calcSum,docTotalFound:true,totalQty:calcQty,calcSum,calcQty,items};
  }

  // 2. Поддержка CommerceML / 1С XML (<Товар><Наименование>...)
  const goods=[...doc.getElementsByTagName("Товар")];
  if(goods.length){
    const gTag=(el,nm)=>{const x=el.getElementsByTagName(nm)[0];return x?x.textContent.trim():""};
    const items=goods.map(g=>{
      const name=cleanProdName(gTag(g,"Наименование"));
      const qty=num(gTag(g,"Количество")||1);
      const cost=Math.max(0,num(gTag(g,"ЦенаЗаЕдиницу")||gTag(g,"Цена")));
      const sum=num(gTag(g,"Сумма"))||Math.round(qty*cost*100)/100;
      return name?{name,sku:sanitizeCode(gTag(g,"Артикул")),barcode:sanitizeCode(gTag(g,"Штрихкод")),qty,cost,sum}:null;
    }).filter(Boolean);
    const calcSum=Math.round(items.reduce((s,x)=>s+x.qty*x.cost,0)*100)/100,calcQty=items.reduce((s,x)=>s+x.qty,0);
    const docEl=doc.getElementsByTagName("Документ")[0]||doc;
    const supEl=docEl.getElementsByTagName("Контрагент")[0];
    const supName=supEl?gTag(supEl,"Наименование")||supEl.textContent.trim():"";
    return {invoiceNo:gTag(docEl,"Номер"),supplierHint:supName,hasExplicitSupplier:!!supName,invTotal:calcSum,docTotalFound:false,totalQty:calcQty,calcSum,calcQty,items};
  }

  const trs=[...doc.querySelectorAll("tr")];
  if(trs.length>=2){
    const rows=trs.map(tr=>[...tr.querySelectorAll("th,td")].map(td=>td.textContent.trim()));
    return App.parseInvoiceRows(rows);
  }
  return App.parseInvoiceText(doc.body?doc.body.innerText||doc.body.textContent:text);
}

// Tesseract может вернуть текст по колонкам или слить всю таблицу в абзац.
// Строим строки по координатам слов, независимо от порядка блоков OCR.
function textByRows(words){
  const rows=[];
  const parts=words.filter(w=>w.bbox&&w.text.trim()).map(({text,bbox:b})=>({
    text:text.trim(),left:b.x0,right:b.x1,y:(b.y0+b.y1)/2,h:b.y1-b.y0
  })).sort((a,b)=>a.y-b.y);
  for(const part of parts){
    let row=rows[rows.length-1];
    if(!row||part.y-row.y>Math.max(row.h,part.h)*0.55){
      row={y:part.y,h:part.h,words:[]};rows.push(row);
    }
    row.words.push(part);
    row.y+=(part.y-row.y)/row.words.length;
    row.h+=(part.h-row.h)/row.words.length;
  }
  return rows.map(row=>row.words.sort((a,b)=>a.left-b.left).map((w,i,arr)=>{
    const gap=i?w.left-arr[i-1].right:0;
    return (i?(gap>row.h?"  ":" "):"")+w.text;
  }).join("")).join("\n");
}

async function readInvoicePage(worker,canvas,isCancelled){
  let best=null;
  // Выбираем один вариант страницы целиком, чтобы повторный проход не удваивал товары.
  for(const mode of ["6","11"]){
    if(isCancelled?.())throw new Error("__cancelled");
    const {data}=await worker.recognize(canvas,{tessedit_pageseg_mode:mode,rotateAuto:true},{text:true,blocks:true});
    if(isCancelled?.())throw new Error("__cancelled");
    for(const text of [textByRows(data.words||[]),data.text||""]){
      const parsed=App.parseInvoiceText(text);
      const count=parsed.items.length;
      const balanced=parsed.docTotalFound&&App.moneyDiff(parsed.calcSum,parsed.invTotal)===0;
      const complete=parsed.expectedRows>0&&count===parsed.expectedRows;
      const rank=Number(balanced)+Number(complete);
      if(!best||rank>best.rank||rank===best.rank&&count>best.count){
        best={text,rank,count,parsed};
      }
    }
    if(best.count>1&&(!best.parsed.expectedRows||best.count===best.parsed.expectedRows)&&
       (!best.parsed.docTotalFound||App.moneyDiff(best.parsed.calcSum,best.parsed.invTotal)===0))break;
  }
  return best;
}

async function recognizePdfFile(file,onProgress,isCancelled){
  onProgress("Открываем PDF-документ…",10);
  const pdfjs=await loadPDF();
  const pdf=await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
  const pages=Math.min(pdf.numPages,10);
  const allLines=[];
  let previewUrl="";

  for(let pNo=1;pNo<=pages;pNo++){
    if(isCancelled&&isCancelled())throw new Error("__cancelled");
    onProgress(`Чтение страницы PDF ${pNo} из ${pages}…`,Math.round((pNo-0.5)/pages*80));
    const page=await pdf.getPage(pNo);
    const tc=await page.getTextContent();
    const rawItems=(tc.items||[]).filter(it=>it.str&&it.str.trim());
    const charCount=rawItems.reduce((s,it)=>s+it.str.trim().length,0);

    if(charCount>=25){
      // Цифровой PDF (1С / Excel): группируем текстовые блоки по координате Y
      const buckets=[];
      rawItems.forEach(it=>{
        const x=it.transform[4],y=it.transform[5];
        let b=buckets.find(r=>Math.abs(r.y-y)<=4.2);
        if(!b){b={y,parts:[]};buckets.push(b)}
        b.parts.push({x,w:it.width||0,s:it.str.trim()});
      });
      buckets.sort((a,b)=>b.y-a.y);
      buckets.forEach(b=>{
        b.parts.sort((a,c)=>a.x-c.x);
        // Склеиваем фрагменты одной ячейки пробелом, а разные колонки — табуляцией
        let rowStr="";
        for(let i=0;i<b.parts.length;i++){
          if(i===0){rowStr=b.parts[i].s;continue}
          const prev=b.parts[i-1],cur=b.parts[i];
          const gap=cur.x-(prev.x+(prev.w||prev.s.length*4.5));
          rowStr+=(gap>14?"\t":" ")+cur.s;
        }
        allLines.push(rowStr);
      });
      if(pNo===1){
        try{
          const vp=page.getViewport({scale:1.1});
          const cv=document.createElement("canvas");cv.width=vp.width;cv.height=vp.height;
          await page.render({canvasContext:cv.getContext("2d"),viewport:vp}).promise;
          previewUrl=cv.toDataURL("image/jpeg",0.82);
        }catch(e){}
      }
    }else{
      // Сканированный PDF без текстового слоя -> рендер в оптимальном разрешении (~2000px по ширине) + OCR
      const vp0=page.getViewport({scale:1});
      const optScale=vp0.width>=850?1:Math.min(2.8,Math.max(1.8,1500/Math.max(1,vp0.width)));
      const vp=page.getViewport({scale:optScale});
      const cv=document.createElement("canvas");cv.width=vp.width;cv.height=vp.height;
      await page.render({canvasContext:cv.getContext("2d"),viewport:vp}).promise;
      if(pNo===1)try{previewUrl=cv.toDataURL("image/jpeg",0.82)}catch(e){}
      const prep=preprocessSourceToCanvas(cv);
      const worker=await getOcrWorker((st,pct)=>onProgress(`${st} (стр. ${pNo})`,pct));
      const result=await readInvoicePage(worker,prep,isCancelled);
      allLines.push(result.text);
    }
  }
  return {parsed:App.parseInvoiceText(allLines.join("\n")),previewUrl};
}

App.readDevicePhoto=async(file,progress,active,apple)=>{
  if(!file.size||file.size>25*1024*1024)throw Error("Выберите фото размером до 25 МБ.");
  const img=await loadImageElement(file,file.name).catch(()=>{throw Error("Фото не открылось. Попробуйте JPG или PNG.")});
  if(!active())return;
  const canvas=document.createElement("canvas");
  const scale=Math.min(2,2400/Math.max(img.naturalWidth,img.naturalHeight));
  canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(img,0,0,canvas.width,canvas.height);
  const notify=(_,pct)=>{if(active())progress("Читаю наклейку… "+pct+"%")};
  try{
    const worker=await getOcrWorker(notify);
    if(!active())return;
    const {data}=await worker.recognize(canvas,{rotateAuto:true},{text:true});
    if(active())return (apple?App.iphonePhotoLabel:App.samsungPhotoLabel)(data.text);
  }finally{
    canvas.width=canvas.height=1;
    if(ocrProgressCb===notify)ocrProgressCb=null;
  }
};

async function recognizeImageFile(file,onProgress,isCancelled){
  onProgress("Подготовка и улучшение чёткости фото…",12);
  const previewUrl=await new Promise((ok,bad)=>{
    const fr=new FileReader();
    fr.onload=()=>ok(String(fr.result||""));
    fr.onerror=()=>bad(new Error("Ошибка чтения файла"));
    fr.readAsDataURL(file);
  });
  if(isCancelled&&isCancelled())throw new Error("__cancelled");
  const img=await loadImageElement(previewUrl,file.name||"");
  const prepCanvas=preprocessSourceToCanvas(img);
  onProgress("Запуск оптического распознавания…",22);
  const worker=await getOcrWorker(onProgress);
  if(isCancelled&&isCancelled())throw new Error("__cancelled");
  const {parsed}=await readInvoicePage(worker,prepCanvas,isCancelled);
  onProgress("Сверка позиций и сумм…",96);
  return {parsed,previewUrl};
}

async function recognizeAnyFile(file,onProgress,isCancelled){
  const name=String(file.name||"").toLowerCase();
  const type=String(file.type||"").toLowerCase();

  if(type.startsWith("image/")||/\.(jpe?g|png|webp|bmp|gif|heic|heif)$/i.test(name)){
    return recognizeImageFile(file,onProgress,isCancelled);
  }
  if(type==="application/pdf"||/\.pdf$/i.test(name)){
    return recognizePdfFile(file,onProgress,isCancelled);
  }
  if(/\.(xlsx|xls)$/i.test(name)||/spreadsheet|excel/.test(type)){
    onProgress("Чтение таблицы Excel…",40);
    const X=await loadXLSX();
    const wb=X.read(await file.arrayBuffer(),{type:"array"});
    let best=null;
    for(const shName of (wb.SheetNames||[])){
      const rows=X.utils.sheet_to_json(wb.Sheets[shName],{header:1,raw:false,defval:""});
      const cand=App.parseInvoiceRows(rows);
      if(!best||cand.items.length>best.items.length)best=cand;
      if(best.items.length>=1)break;
    }
    return {parsed:best||App.parseInvoiceText(""),previewUrl:""};
  }
  if(/\.docx$/i.test(name)||/wordprocessingml/.test(type)){
    onProgress("Чтение таблицы Word (.docx)…",45);
    return {parsed:await extractDocxRows(await file.arrayBuffer()),previewUrl:""};
  }
  if(/\.doc$/i.test(name)){
    throw new Error("Старый формат Word .doc (97–2003) не читается в браузере напрямую — пересохраните документ в .docx, PDF или Excel.");
  }
  const buf=await file.arrayBuffer();
  let text=new TextDecoder("utf-8").decode(buf);
  if(text.includes("\uFFFD")){
    try{text=new TextDecoder("windows-1251").decode(buf)}catch(e){}
  }
  if(/\.(html?|xml)$/i.test(name)||/^\s*<(?:!doctype|html|\?xml|table|КоммерческаяИнформация|Файл)/i.test(text)){
    return {parsed:parseXmlOrHtml(text),previewUrl:""};
  }
  if(/\.(csv|tsv)$/i.test(name)){
    return {parsed:App.parseInvoiceRows(App.parseCSV(text)),previewUrl:""};
  }
  return {parsed:App.parseInvoiceText(text),previewUrl:""};
}

/* ---------- УМНОЕ СОПОСТАВЛЕНИЕ С КАТАЛОГОМ CRM И БЕЗОПАСНАЯ ПРИВЯЗКА К ДЕРЕВУ КАТЕГОРИЙ ---------- */
const normKey=s=>String(s||"").toLowerCase().replace(/ё/g,"е")
  .replace(/\(brand\s*new[^)]*\)/gi," ")
  .replace(/\bbrand\s*new\b/gi," ")
  .replace(/\b(\d+)\s*gb\b/gi,"$1")
  .replace(/\b(\d+)\s*гб\b/gi,"$1")
  .replace(/\b(\d+)\s*tb\b/gi,"$1tb")
  .replace(/\b(\d+)\s*тб\b/gi,"$1tb")
  .replace(/[^a-zа-я0-9]+/g," ").trim();

const ACC_PATH_RE=/аксессуар|чехл|стекл|пленк|плёнк|кабел|заряд|ремешк|держател|запчаст|услуг|сервис/i;

function inferBrandAndCat(name){
  const n=String(name||"");
  let brand="";
  if(/\b(?:iphone|ipad|macbook|imac|mac\s*(?:mini|studio|pro)|airpods|apple\s*watch|magsafe|earpods|apple\s*pencil|airtag)\b/i.test(n))brand="Apple";
  else if(/\b(?:samsung|galaxy|s2[1-9]\b|s[79]\d{2}b\b|a1[4-9]\b|a[235][4-9]\b)\b/i.test(n))brand="Samsung";
  else if(/\b(?:xiaomi|redmi|poco)\b/i.test(n))brand="Xiaomi";
  else if(/\b(?:dyson|hs0\d|hd[01]\d|ht0\d|hp0\d|sv[24]\d|airwrap|supersonic|airstrait)\b/i.test(n))brand="Dyson";
  else if(/\b(?:ps5|playstation|dualsense|sony)\b/i.test(n))brand="Sony";
  else if(/\b(?:xbox)\b/i.test(n))brand="Microsoft";
  else if(/\b(?:nintendo|switch\s*oled)\b/i.test(n))brand="Nintendo";
  else if(/\b(?:steam\s*deck|valve)\b/i.test(n))brand="Valve";
  else if(/\b(?:honor)\b/i.test(n))brand="Honor";
  else if(/\b(?:huawei)\b/i.test(n))brand="Huawei";
  else if(/\b(?:nothing)\b/i.test(n))brand="Nothing";
  else if(/\b(?:google|pixel)\b/i.test(n))brand="Google";
  else if(/\b(?:garmin)\b/i.test(n))brand="Garmin";
  else if(/\b(?:jbl)\b/i.test(n))brand="JBL";
  else if(/\b(?:baseus)\b/i.test(n))brand="Baseus";
  else if(/\b(?:anker)\b/i.test(n))brand="Anker";
  else if(/\b(?:pitaka)\b/i.test(n))brand="Pitaka";
  else if(/\b(?:hoco)\b/i.test(n))brand="Hoco";
  else if(/\b(?:yandex|яндекс)\b/i.test(n))brand="Яндекс";

  const isAccWord=/(?<![a-zа-я0-9])(?:чехол|кейс|бампер|стекло|пленк[аи]|плёнк[аи]|кабел[ьи]|провод|адаптер|зарядк[аи]|зарядн|держател|ремешок|браслет|watch\s*band|sport\s*band\s*only|case\s*for|glass\s*for)(?![a-zа-я0-9])/i.test(n);
  const isDyson=/\b(?:dyson|hs0\d|hd[01]\d|ht0\d|hp0\d|sv[24]\d|airwrap|supersonic|airstrait)\b/i.test(n);
  const isWatch=!isAccWord&&/\b(?:apple\s*watch|galaxy\s*watch|watch\s*(?:s\d+|se\s*\d*|ultra|gt\s*\d|fit\s*\d)|garmin\s*(?:fenix|epix|forerunner|venu))\b/i.test(n);
  const isAudio=/\b(?:airpods|earpods|buds|наушник[аи]|колонка|яндекс\s*станци)\b/i.test(n);
  const isPadMac=!isAccWord&&/\b(?:ipad|macbook|imac|mac\s*(?:mini|studio|pro)|(?:galaxy\s*)?tab\s*s\d+|xiaomi\s*pad)\b/i.test(n);
  const isConsole=!isAccWord&&/\b(?:playstation\s*5|ps5\s*(?:slim|pro|digital|console)|xbox\s*series|nintendo\s*switch|steam\s*deck)\b/i.test(n)&&!/\b(?:dualsense|геймпад|джойстик|controller|диск|игра)\b/i.test(n);
  const isPhone=!isAccWord&&!isWatch&&!isAudio&&!isPadMac&&!isDyson&&/\b(?:iphone|galaxy\s*(?:s\d|a\d|z\s*(?:fold|flip)|m\d)|s2[1-9]\b|s[79]\d{2}b\b|a1[4-9]\b|a[235][4-9]\b|redmi\s*note|redmi\s*\d|poco\s*[fxmc]?\d|xiaomi\s*1[2-9]|pixel\s*\d|honor\s*(?:\d|magic|x\d)|huawei\s*(?:pura|mate|nova|p\d)|nothing\s*phone)\b/i.test(n);
  const isSerialDevice=Boolean(isPhone||isWatch||isPadMac||isDyson||isConsole);

  const isUsed=/\b(?:б\/у|used|pre-?owned|refurbished|восстановл)\b/i.test(n);

  // Подбор категории с проверкой полного пути дерева (App.catPath / App.catAnc),
  // чтобы никогда не положить смартфон в «Аксессуары / Защитные стекла / iPhone»!
  const cats=S.categories||[];
  const catMeta=cats.map(c=>{
    const anc=App.catAnc?App.catAnc(c.id):[c];
    const path=anc.map(x=>x.name).join(" / ");
    const usedTree=anc.some(x=>x.isUsed);
    const accTree=ACC_PATH_RE.test(path);
    return {c,anc,path,usedTree,accTree,depth:anc.length};
  });

  const pool=catMeta.filter(m=>Boolean(m.usedTree)===Boolean(isUsed));
  const findDeviceCat=re=>{
    const hits=pool.filter(m=>!m.accTree&&re.test(m.c.name));
    return hits.length?hits[0].c:null;
  };
  const findAccCat=re=>{
    const hits=pool.filter(m=>re.test(m.c.name));
    return hits.length?hits[0].c:null;
  };

  let cat=null;
  if(isPhone&&brand==="Apple"){
    // Сначала проверяем точную подкатегорию модели (например «Apple / iPhone / iPhone 17 Pro Max»), если она есть в магазине
    const mIp=n.match(/\b(iphone\s*(?:1[1-9]|se)\s*(?:pro\s*max|pro|plus|mini|air|e)?)\b/i);
    if(mIp){
      const exactName=mIp[1].replace(/\s+/g," ").toLowerCase();
      const sub=pool.find(m=>!m.accTree&&m.c.name.toLowerCase()===exactName);
      if(sub)cat=sub.c;
    }
    if(!cat)cat=findDeviceCat(/^iphone$/i)||findDeviceCat(/iphone/i)||findDeviceCat(/смартфон|телефон/i);
  }else if(isPhone){
    cat=(brand?findDeviceCat(new RegExp("^"+brand+"$","i"))||findDeviceCat(new RegExp(brand,"i")):null)||findDeviceCat(/смартфон|телефон|android/i);
  }else if(isWatch){
    cat=findDeviceCat(/apple\s*watch|^watch$|часы/i);
  }else if(isPadMac){
    cat=/ipad|tab|pad/i.test(n)?(findDeviceCat(/ipad|планшет/i)||findDeviceCat(/mac|ноутбук/i)):(findDeviceCat(/mac|ноутбук/i)||findDeviceCat(/ipad|планшет/i));
  }else if(isDyson){
    cat=findDeviceCat(/dyson|дайсон|стайлер|фен|техник/i);
  }else if(isConsole){
    cat=findDeviceCat(/playstation|ps5|консол|приставк|игр/i);
  }else if(isAudio&&brand==="Apple"){
    cat=findDeviceCat(/airpods/i)||findAccCat(/наушник|аудио/i)||findAccCat(/аксессуар/i);
  }else if(isAudio){
    cat=findAccCat(/наушник|аудио/i)||(brand?findDeviceCat(new RegExp("^"+brand+"$","i")):null)||findAccCat(/аксессуар/i);
  }else if(isAccWord){
    if(/чехол|кейс|бампер/i.test(n))cat=findAccCat(/^чехлы$/i);
    else if(/стекло|пленк|плёнк/i.test(n))cat=findAccCat(/стекл|пленк/i);
    else if(/кабел|провод/i.test(n))cat=findAccCat(/^кабели$/i);
    else if(/адаптер|заряд/i.test(n))cat=findAccCat(/зарядн/i);
    else if(/держател|magsafe/i.test(n))cat=findAccCat(/держател|magsafe/i);
  }
  if(!cat)cat=findAccCat(/^аксессуары$/i)||findAccCat(/аксессуар|товар/i)||(pool[0]&&pool[0].c)||(cats.find(c=>!c.isUsed)||null);

  return {
    brand,
    categoryId:cat?cat.id:"",
    condition:isUsed?"Б/у отличное":"Новый",
    trackSerial:isSerialDevice
  };
}

function matchProductInCrm(row){
  const active=(S.products||[]).filter(p=>!p.archived);
  const bar=sanitizeCode(row.barcode);
  const sku=sanitizeCode(row.sku);
  if(bar){
    const byBar=active.find(p=>p.barcode&&String(p.barcode).toLowerCase()===bar.toLowerCase());
    if(byBar)return byBar;
  }
  if(sku){
    const bySku=active.find(p=>p.sku&&String(p.sku).toLowerCase()===sku.toLowerCase());
    if(bySku)return bySku;
  }
  const nk=normKey(row.name);
  if(!nk)return null;
  const exact=active.find(p=>normKey(p.name)===nk);
  if(exact)return exact;

  // Умное сопоставление смартфонов по полной спецификации (модель + память + цвет + тип SIM + состояние)
  if(App.extractPriceSpec){
    const sp=App.extractPriceSpec(row.name);
    if(sp&&!sp.isAccessory&&sp.modelKey&&sp.memory){
      const rUsed=/\b(?:б\/у|used|pre-?owned|refurbished|восстановл)\b/i.test(row.name);
      const candidates=active.filter(p=>{
        const ps=App.extractPriceSpec(p);
        if(!ps||ps.isAccessory||ps.modelKey!==sp.modelKey||ps.memory!==sp.memory)return false;
        // Если цвет распознан хотя бы у одного, но у другого другой или пустой при наличии нескольких цветов — требуем совпадения цвета
        if(sp.color&&ps.color&&sp.color!==ps.color)return false;
        if(sp.color&&!ps.color)return false;
        // Строго различаем SIM+eSIM, eSIM only (esim+esim / 2esim) и 2 SIM, если оба указаны
        if(sp.sim&&ps.sim&&sp.sim!==ps.sim)return false;
        const pUsed=Boolean(p.condition&&p.condition!=="Новый");
        return pUsed===rUsed;
      });
      if(candidates.length===1)return candidates[0];
      if(candidates.length>1){
        const exactSim=sp.sim?candidates.find(p=>App.extractPriceSpec(p).sim===sp.sim):null;
        if(exactSim)return exactSim;
        return candidates[0];
      }
    }
  }
  return null;
}

function suggestSalePrice(prod,name,cost){
  if(prod&&num(prod.price)>0)return num(prod.price);
  if(App.matchMarketForProduct&&App.can("marketPrices")){
    const probe=prod||{name,condition:"Новый"};
    const m=App.matchMarketForProduct(probe);
    if(m&&m.matched){
      if(m.iphoriya&&num(m.iphoriya.price)>0)return num(m.iphoriya.price);
      if(m.bestMarket&&num(m.bestMarket.price)>0)return num(m.bestMarket.price);
    }
  }
  const r=App.settings().receive||{};
  const mk=num(r.markup),st=num(r.round)||10;
  if(mk>0&&cost>0)return Math.ceil(cost*(1+mk/100)/st)*st;
  return 0;
}

function buildReviewRow(it,idx){
  const matched=matchProductInCrm(it);
  const inf=inferBrandAndCat(it.name);
  const salePrice=suggestSalePrice(matched,it.name,it.cost);
  return {
    idx,
    on:true,
    name:it.name,
    sku:sanitizeCode(it.sku),
    barcode:sanitizeCode(it.barcode),
    qty:num(it.qty??1),
    cost:num(it.cost),
    salePrice:salePrice||"",
    productId:matched?matched.id:"",
    brand:matched?matched.brand:inf.brand,
    categoryId:matched?matched.categoryId:inf.categoryId,
    condition:matched?matched.condition:inf.condition,
    trackSerial:matched?!!matched.trackSerial:inf.trackSerial
  };
}

function hydrateParsedState(parsed,previewUrl,fileName){
  const curSup=App.rcvState?App.rcvState().supplierId:"";
  let matchedSupId=curSup||"";
  let newSupName="";
  if(parsed.supplierHint){
    const h=parsed.supplierHint.toLowerCase();
    const found=(S.suppliers||[]).find(s=>{
      const sn=String(s.name||"").toLowerCase().trim();
      return sn&&(sn===h||(h.length>=3&&sn.includes(h))||(sn.length>=3&&h.includes(sn)));
    });
    if(found)matchedSupId=found.id;
    else if(!matchedSupId)newSupName=parsed.supplierHint;
  }

  const rows=parsed.items.map((it,idx)=>buildReviewRow(it,idx));

  STATE={
    step:"review",
    fileName:fileName||"Накладная",
    previewUrl:previewUrl||"",
    showPreview:false,
    supplierId:matchedSupId,
    newSupplierName:newSupName,
    createSupplier:Boolean(!matchedSupId&&newSupName&&parsed.hasExplicitSupplier),
    invoiceNo:parsed.invoiceNo||"",
    invTotal:App.can("cost")&&parsed.docTotalFound&&parsed.invTotal?String(parsed.invTotal):"",
    expectedRows:parsed.expectedRows||0,
    mode:(App.rcvState&&App.rcvState().lines.length)?"append":"replace",
    rows
  };
}

/* ---------- ИНТЕРФЕЙС МОДАЛЬНОГО ОКНА РАСПОЗНАВАНИЯ НАКЛАДНОЙ ---------- */
ACT.rcvScanDoc=(_,__,initFile)=>{
  if(!App.can("receive"))return App.toast("Нет права принимать товар");
  activeRunId++;
  STATE={step:"upload",statusText:"",pct:0,pasteOpen:false};
  drawModal();
  if(initFile instanceof File)processSelectedFile(initFile);
};

async function processSelectedFile(file){
  if(!file)return;
  const runId=++activeRunId;
  const isCancelled=()=>runId!==activeRunId||$("#scrim").hidden||!STATE||!$("#ocrProgFill");
  STATE={step:"loading",fileName:file.name||"фото накладной",statusText:"Чтение файла…",pct:8};
  drawModal();
  try{
    const {parsed,previewUrl}=await recognizeAnyFile(file,(st,pct)=>{
      if(isCancelled()||STATE.step!=="loading")return;
      STATE.statusText=st;STATE.pct=pct;
      const bar=$("#ocrProgFill"),lbl=$("#ocrProgText");
      if(bar)bar.style.width=Math.max(5,Math.min(100,pct))+"%";
      if(lbl)lbl.textContent=`${st} (${pct}%)`;
    },isCancelled);
    if(isCancelled())return;
    if(!parsed.items.length){
      STATE={step:"upload",pasteOpen:true,errorMsg:"Не удалось автоматически выделить товарные строки. Попробуйте более чёткое фото без бликов либо вставьте текст таблицы ниже."};
      drawModal();
      return;
    }
    hydrateParsedState(parsed,previewUrl,file.name);
    drawModal();
  }catch(e){
    if(isCancelled()||e?.message==="__cancelled")return;
    STATE={step:"upload",errorMsg:e.message||"Ошибка распознавания документа"};
    drawModal();
  }
}

function rowBadgeHtml(r){
  const ex=r.productId?App.byId("products",r.productId):null;
  const catName=(App.byId("categories",r.categoryId)||{}).name||"Без категории";
  return ex
    ?`<span class="pill ok" title="${esc(ex.name)}">В базе</span>`
    :`<span class="pill info">Новый · ${esc(r.brand||catName)}</span>`;
}

function drawModal(){
  if(!STATE)return;
  let html="";
  if(STATE.step==="upload"){
    html=App.head("Распознать накладную")+`
      ${STATE.errorMsg?`<div class="banner err">${esc(STATE.errorMsg)}</div>`:""}
      <div class="ocr-dropzone" id="ocrDropZone">
        <div class="ocr-drop-ico">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" width="36" height="36" aria-hidden="true"><path d="M4 7V5a1 1 0 0 1 1-1h2M20 7V5a1 1 0 0 0-1-1h-2M4 17v2a1 1 0 0 0 1 1h2M20 17v2a1 1 0 0 1-1 1h-2"/><rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M9.5 11h5M9.5 13.5h3"/></svg>
        </div>
        <b>Снимите таблицу целиком</b>
        <span class="muted">В кадре должны быть видны названия, количество, цены и итог. Перед переносом можно исправить любую строку.</span>
        <div class="ocr-upload-btns">
          <button type="button" class="btn pri" data-act="ocrCamera">Сделать фото</button>
          <button type="button" class="btn" data-act="ocrChoose">Выбрать фото или файл</button>
          <button type="button" class="btn ghost" data-act="ocrTogglePaste">Вставить текст</button>
        </div>
        <span class="muted">Можно перетащить фото, PDF, Excel, CSV, Word (.docx), XML 1С или вставить скриншот через Ctrl+V.</span>
        <input type="file" id="ocrFileInput" accept="image/*,.pdf,.xlsx,.xls,.csv,.tsv,.docx,.xml,.html,.htm,.txt" hidden>
        <input type="file" id="ocrCamInput" accept="image/*" capture="environment" hidden>
      </div>
      ${STATE.pasteOpen?`<div class="ocr-paste-box">
        <label class="rcv-lbl" for="ocrPasteArea">Скопируйте строки из накладной, PDF, сообщения поставщика или 1С</label>
        <textarea id="ocrPasteArea" rows="6" placeholder="1 AirPods 4 (Brand New)   9800,00   2 шт   19600,00&#10;2 iPhone 16 128Gb Black   63900,00   1 шт   63900,00"></textarea>
        <div class="acts"><button type="button" class="btn pri" data-act="ocrParseTextGo">Разобрать текст</button></div>
      </div>`:""}
      <div class="acts"><button type="button" class="btn" data-act="ocrCancel">Закрыть</button></div>`;
  }else if(STATE.step==="loading"){
    html=App.head("Распознавание накладной")+`
      <div class="ocr-loading">
        <b>Обрабатываем «${esc(STATE.fileName)}»</b>
        <p class="muted" id="ocrProgText">${esc(STATE.statusText)} (${STATE.pct}%)</p>
        <div class="ocr-prog"><div class="ocr-prog-fill" id="ocrProgFill" style="width:${Math.max(8,STATE.pct)}%"></div></div>
        <small class="muted">Выравниваем освещение, очищаем сетку таблицы, распознаём позиции и сверяем цены с итогом документа…</small>
        <div class="acts" style="margin-top:8px"><button type="button" class="btn sm ghost" data-act="ocrCancel">Отменить</button></div>
      </div>`;
  }else if(STATE.step==="review"){
    const cost=App.can("cost"),price=App.can("price")||App.can("receive");
    const activeRows=STATE.rows.filter(r=>r.on);
    const matchedCnt=activeRows.filter(r=>r.productId).length;
    const newCnt=activeRows.length-matchedCnt;
    const anyNewSerial=STATE.rows.some(r=>!r.productId&&r.trackSerial);

    html=App.head("Проверка накладной")+`
      <div class="ocr-summary-bar">
        <div aria-live="polite">
          <b>Позиций: <span class="num" id="ocrSumCnt"></span> · Штук: <span class="num" id="ocrSumQty"></span>${cost?` · Сумма: <span class="num" id="ocrSumRub"></span>`:""}</b>
          <small id="ocrSumCheck"></small>
        </div>
        <div class="ocr-top-tools">
          ${STATE.previewUrl?`<button type="button" class="btn sm" data-act="ocrToggleImg">${STATE.showPreview?"Скрыть фото":"Фото оригинала"}</button>`:""}
          <button type="button" class="btn sm" data-act="ocrAddRow">+ Строка</button>
          <button type="button" class="btn sm ghost" data-act="rcvScanDoc">Другой файл</button>
        </div>
      </div>

      ${STATE.previewUrl&&STATE.showPreview?`<div class="ocr-img-box"><img src="${esc(STATE.previewUrl)}" alt="Оригинал накладной"></div>`:""}

      <div class="ocr-meta-grid">
        <div class="fld">
          <label for="ocrSup">Поставщик</label>
          ${App.sel("ocrSup",[["","— не выбран —"],...(STATE.newSupplierName&&App.can("stock")?[["__create",`+ Создать «${STATE.newSupplierName}»`]]:[]),...(S.suppliers||[]).map(s=>[s.id,s.name])],STATE.supplierId||(STATE.createSupplier&&App.can("stock")?"__create":""))}
        </div>
        ${App.fld("ocrInv","№ и дата накладной",App.inp("ocrInv",STATE.invoiceNo,"text","Например: ТН-15"))}
        ${cost?App.fld("ocrInvT","Сумма по документу, ₽",App.inp("ocrInvT",STATE.invTotal,"number","0",'min="0"')):""}
        ${(App.rcvState&&App.rcvState().lines.length)?App.fld("ocrMode","Как загрузить в приёмку",App.sel("ocrMode",[["replace","Заменить текущие позиции"],["append","Добавить к текущим"]],STATE.mode)):""}
      </div>

      ${newCnt>0?`<div class="ocr-serial-bar">
        <span>Новых товаров для каталога: <b class="num" id="ocrNewCnt">${newCnt}</b> (${matchedCnt?`найдено существующих: ${matchedCnt}`:"все позиции новые"})</span>
        <button type="button" class="btn sm ghost" data-act="ocrMassSerial" data-id="${anyNewSerial?"0":"1"}">${anyNewSerial?"Новые без IMEI (по кол-ву)":"Включить IMEI для техники"}</button>
      </div>`:""}

      <div class="ocr-rows-wrap">
        ${STATE.rows.map((r,i)=>{
          const ex=r.productId?App.byId("products",r.productId):null;
          return `<div class="ocr-row ${r.on?"":"off"}" data-ocr-row="${i}">
            <div class="ocr-r-head">
              <label class="ocr-chk"><input type="checkbox" data-ocr="${i}|on" ${r.on?"checked":""}><span class="num">#${i+1}</span></label>
              <textarea rows="2" class="namearea ocr-name-inp" data-ocr="${i}|name" aria-label="Наименование позиции">${esc(r.name)}</textarea>
              <span data-ocr-badge="${i}">${rowBadgeHtml(r)}</span>
            </div>
            <div class="ocr-r-fields">
              <label class="mini">Кол-во, шт<input type="number" min="1" value="${r.qty}" data-ocr="${i}|qty"></label>
              ${cost?`<label class="mini">Закупка, ₽<input type="number" min="0" step="0.01" value="${r.cost}" data-ocr="${i}|cost"></label>`:""}
              ${price?`<label class="mini">Розница, ₽<input type="number" min="0" step="0.01" value="${esc(r.salePrice)}" placeholder="${ex&&num(ex.price)?num(ex.price):"авто"}" data-ocr="${i}|salePrice"></label>`:""}
              ${cost?`<div class="mini ocr-r-sum"><span>Сумма</span><b class="num" data-ocr-sum="${i}">${money(invoiceSum([r]))}</b></div>`:""}
              <span data-ocr-ser="${i}">${!ex
                ?`<label class="ocr-ser-chk" title="Требовать сканирование IMEI / серийного номера при приёмке"><input type="checkbox" data-ocr="${i}|trackSerial" ${r.trackSerial?"checked":""}><span>По IMEI/SN</span></label>`
                :`<span class="ocr-ser-static muted">${ex.trackSerial?"По IMEI/SN":"По кол-ву"}</span>`}</span>
            </div>
          </div>`;
        }).join("")}
      </div>

      <div class="acts">
        <button type="button" class="btn" data-act="ocrCancel">Отмена</button>
        <button type="button" class="btn pri" data-act="ocrApplyGo" id="ocrApplyBtn" ${activeRows.length?"":"disabled"}>Заполнить приёмку (${activeRows.length} поз.)</button>
      </div>`;
  }

  if($("#scrim").hidden)App.openModal(html,{wide:true});
  else{$("#modal").className="modal wide";$("#modal").innerHTML=html}
  bindModalEvents();
  refreshReviewTotals();
}

function refreshReviewTotals(){
  if(!STATE||STATE.step!=="review")return;
  const cost=App.can("cost");
  const active=STATE.rows.filter(r=>r.on&&String(r.name||"").trim());
  const sumQty=active.reduce((s,r)=>s+num(r.qty),0);
  const sumCost=invoiceSum(active);
  const invT=cost?num(STATE.invTotal):0;
  const diff=invT>0?App.moneyDiff(sumCost,invT):0;
  const matchedCnt=active.filter(r=>r.productId).length;
  const newCnt=active.length-matchedCnt;
  const set=(id,v)=>{const el=$("#"+id);if(el)el.textContent=v};
  set("ocrSumCnt",active.length);
  set("ocrSumQty",sumQty);
  set("ocrNewCnt",newCnt);
  if(cost)set("ocrSumRub",money(sumCost));
  const chk=$("#ocrSumCheck"),bar=$(".ocr-summary-bar");
  const checks=[];
  if(STATE.expectedRows&&STATE.expectedRows!==active.length)checks.push(`В накладной ${STATE.expectedRows} поз., выбрано ${active.length}.`);
  if(diff!==0)checks.push(`Расхождение с итогом документа: ${diff>0?"+":"−"}${money(Math.abs(diff))}.`);
  if(!STATE.expectedRows&&STATE.previewUrl&&active.length===1)checks.push("Найдена одна позиция.");
  if(chk)chk.textContent=checks.length?checks.join(" ")+" Сверьте строки с оригиналом.":
    invT>0?`Сумма совпадает с накладной (${money(invT)})`:"Сверьте количество и цены с оригиналом.";
  if(bar)bar.className="ocr-summary-bar "+(checks.length?"warn":invT>0?"ok":"");
  const btn=$("#ocrApplyBtn");
  if(btn){btn.disabled=!active.length;btn.textContent=`Заполнить приёмку (${active.length} поз.)`}
}

function rematchRowByName(row,idxStr){
  const matched=matchProductInCrm(row);
  const inf=inferBrandAndCat(row.name);
  row.productId=matched?matched.id:"";
  row.brand=matched?matched.brand:inf.brand;
  row.categoryId=matched?matched.categoryId:inf.categoryId;
  row.condition=matched?matched.condition:inf.condition;
  row.trackSerial=matched?!!matched.trackSerial:inf.trackSerial;
  const bEl=document.querySelector(`[data-ocr-badge="${idxStr}"]`);
  if(bEl)bEl.innerHTML=rowBadgeHtml(row);
  const sEl=document.querySelector(`[data-ocr-ser="${idxStr}"]`);
  if(sEl){
    const ex=matched;
    sEl.innerHTML=!ex
      ?`<label class="ocr-ser-chk" title="Требовать сканирование IMEI / серийного номера при приёмке"><input type="checkbox" data-ocr="${idxStr}|trackSerial" ${row.trackSerial?"checked":""}><span>По IMEI/SN</span></label>`
      :`<span class="ocr-ser-static muted">${ex.trackSerial?"По IMEI/SN":"По кол-ву"}</span>`;
    const cb=sEl.querySelector("input[type=checkbox]");
    if(cb)cb.addEventListener("change",()=>{row.trackSerial=cb.checked});
  }
}

function bindModalEvents(){
  const fi=$("#ocrFileInput"),ci=$("#ocrCamInput"),dz=$("#ocrDropZone");
  const handleOcrFile=async raw=>{if(!raw)return;const f=App.compressImage?await App.compressImage(raw):raw;processSelectedFile(f)};
  if(fi)fi.onchange=e=>{if(e.target.files[0])handleOcrFile(e.target.files[0])};
  if(ci)ci.onchange=e=>{if(e.target.files[0])handleOcrFile(e.target.files[0])};
  if(dz){
    dz.addEventListener("dragover",e=>{e.preventDefault();dz.classList.add("drag")});
    dz.addEventListener("dragleave",()=>dz.classList.remove("drag"));
    dz.addEventListener("drop",e=>{
      e.preventDefault();dz.classList.remove("drag");
      const f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];
      if(f)handleOcrFile(f);
    });
  }
  const sup=$("#ocrSup");
  if(sup)sup.onchange=()=>{
    if(sup.value==="__create"){STATE.supplierId="";STATE.createSupplier=true}
    else{STATE.supplierId=sup.value;STATE.createSupplier=false}
  };
  const inv=$("#ocrInv");if(inv)inv.oninput=()=>{STATE.invoiceNo=inv.value};
  const invT=$("#ocrInvT");if(invT)invT.oninput=()=>{STATE.invTotal=invT.value;refreshReviewTotals()};
  const mode=$("#ocrMode");if(mode)mode.onchange=()=>{STATE.mode=mode.value};

  document.querySelectorAll("[data-ocr]").forEach(el=>{
    const [idxStr,field]=el.dataset.ocr.split("|");
    const handler=()=>{
      if(!STATE||!STATE.rows)return;
      const row=STATE.rows[+idxStr];if(!row)return;
      if(field==="on"||field==="trackSerial"){
        row[field]=el.checked;
        const card=el.closest("[data-ocr-row]");
        if(card&&field==="on")card.classList.toggle("off",!row.on);
      }else if(field==="qty"){
        row.qty=el.valueAsNumber;
      }else if(field==="cost"){
        row.cost=el.valueAsNumber;
      }else if(field==="salePrice"){
        row.salePrice=el.value===""&&!el.validity.badInput?"":el.valueAsNumber;
      }else if(field==="name"){
        row.name=el.value;
      }
      const sumEl=document.querySelector(`[data-ocr-sum="${idxStr}"]`);
      if(sumEl)sumEl.textContent=money(invoiceSum([row]));
      refreshReviewTotals();
    };
    el.addEventListener(el.type==="checkbox"?"change":"input",handler);
    if(field==="name"){
      el.addEventListener("change",()=>{
        if(!STATE||!STATE.rows)return;
        const row=STATE.rows[+idxStr];if(!row)return;
        rematchRowByName(row,idxStr);
        refreshReviewTotals();
      });
    }
  });
}

/* Глобальная поддержка Ctrl+V скриншота, когда открыто окно распознавания */
document.addEventListener("paste",e=>{
  if($("#scrim").hidden||!$("#ocrDropZone")||!STATE||STATE.step!=="upload")return;
  if(e.target&&e.target.id==="ocrPasteArea")return;
  const items=(e.clipboardData||window.clipboardData||{}).items||[];
  for(const it of items){
    if(it.kind==="file"&&/^image\//i.test(it.type)){
      e.preventDefault();
      const f=it.getAsFile();
      if(f)processSelectedFile(new File([f],"Скриншот-накладной.png",{type:f.type}));
      return;
    }
  }
});

ACT.ocrCancel=()=>{activeRunId++;STATE=null;App.closeModal()};
ACT.ocrCamera=()=>$("#ocrCamInput")?.click();
ACT.ocrChoose=()=>$("#ocrFileInput")?.click();
ACT.ocrTogglePaste=()=>{if(!STATE)return;STATE.pasteOpen=!STATE.pasteOpen;drawModal();setTimeout(()=>{const a=$("#ocrPasteArea");if(a)a.focus()},0)};
ACT.ocrToggleImg=()=>{if(!STATE)return;STATE.showPreview=!STATE.showPreview;drawModal()};
ACT.ocrAddRow=()=>{
  if(!STATE||STATE.step!=="review")return;
  STATE.rows.push(buildReviewRow({name:"",qty:1,cost:0},STATE.rows.length));
  drawModal();
  setTimeout(()=>{
    const all=document.querySelectorAll(".ocr-name-inp");
    const last=all[all.length-1];
    if(last){last.focus();try{last.scrollIntoView({block:"nearest"})}catch(e){}}
  },0);
};
ACT.ocrParseTextGo=()=>{
  const txt=App.val("ocrPasteArea");
  if(!txt)return App.toast("Вставьте текст накладной");
  const parsed=App.parseInvoiceText(txt);
  if(!parsed.items.length)return App.toast("Не удалось найти строки с наименованием, количеством и ценой");
  hydrateParsedState(parsed,"","Текст из буфера");
  drawModal();
};
ACT.ocrMassSerial=v=>{
  if(!STATE||STATE.step!=="review")return;
  const on=v==="1";
  STATE.rows.forEach(r=>{
    if(r.productId)return;
    r.trackSerial=on?inferBrandAndCat(r.name).trackSerial:false;
  });
  drawModal();
};

ACT.ocrApplyGo=async(_,btn)=>{
  if(!STATE||STATE.step!=="review"||!btn||btn.disabled)return;
  const selected=STATE.rows.filter(r=>r.on&&String(r.name||"").trim());
  if(!selected.length)return App.toast("Отметьте хотя бы одну позицию с названием");

  if(selected.some(r=>!Number.isSafeInteger(r.qty)||r.qty<1))
    return App.toast("Укажите целое положительное количество для каждой позиции");
  if(selected.some(r=>!App.isAmount(r.cost)||(r.salePrice!==""&&!App.isAmount(r.salePrice))))
    return App.toast("Проверьте закупочные и розничные цены до копейки");
  btn.disabled=true;btn.textContent="Заполняем приёмку…";
  try{
    let supId=STATE.supplierId||"";
    if(!supId&&STATE.createSupplier&&STATE.newSupplierName&&App.can("stock")){
      const createdSup=await App.api.insertAndCache("suppliers",{name:STATE.newSupplierName.slice(0,120)});
      supId=createdSup.id;
    }

    const fallbackCatId=((S.categories||[]).find(c=>!(App.catAnc?App.catAnc(c.id).some(a=>a.isUsed):c.isUsed))||{}).id||null;

    // Учитываем все занятые артикулы и штрихкоды (включая архивные карточки), чтобы исключить ошибку UNIQUE в PostgreSQL
    const usedSkus=new Set((S.products||[]).map(p=>String(p.sku||"").trim().toLowerCase()).filter(Boolean));
    const usedBars=new Set((S.products||[]).map(p=>String(p.barcode||"").trim().toLowerCase()).filter(Boolean));

    // Сопоставляем существующие карточки и группируем новые позиции по normKey(name) (без создания дублей при повторе строк в одной накладной)
    const resolvedProd=new Array(selected.length).fill(null);
    const pendingGroups=new Map();

    for(let i=0;i<selected.length;i++){
      const r=selected[i];
      let prod=r.productId?App.byId("products",r.productId):matchProductInCrm(r);
      if(!prod){
        // Если карточка точно совпала с архивным товаром и у пользователя есть право склада — разархивируем её вместо дубля
        const nk=normKey(r.name);
        const arch=App.can("stock")?(S.products||[]).find(p=>p.archived&&normKey(p.name)===nk):null;
        if(arch){
          await App.api.update("products",arch.id,{is_archived:false});
          arch.archived=false;
          prod=arch;
        }
      }
      if(prod){
        resolvedProd[i]=prod;
        continue;
      }
      const key=normKey(r.name)||("row_"+i);
      if(!pendingGroups.has(key)){
        const inf=inferBrandAndCat(r.name);
        let sku=sanitizeCode(r.sku);
        let bar=sanitizeCode(r.barcode);
        if(sku&&usedSkus.has(sku.toLowerCase()))sku="";
        else if(sku)usedSkus.add(sku.toLowerCase());
        if(bar&&usedBars.has(bar.toLowerCase()))bar="";
        else if(bar)usedBars.add(bar.toLowerCase());

        pendingGroups.set(key,{
          indices:[i],
          payload:{
            name:String(r.name).trim().slice(0,200),
            category_id:r.categoryId||inf.categoryId||fallbackCatId||null,
            brand:r.brand||inf.brand||null,
            sku:sku||null,
            barcode:bar||null,
            condition:r.condition||"Новый",
            price:num(r.salePrice)>0?Math.round(num(r.salePrice)*100)/100:0,
            track_serial:!!r.trackSerial,
            on_site:!App.singleShop()
          }
        });
      }else{
        pendingGroups.get(key).indices.push(i);
      }
    }

    let createdProducts=0;
    const groups=[...pendingGroups.values()];
    if(groups.length){
      let mappedCreated=null;
      // Пакетная вставка одним HTTP-запросом (быстро для накладных на 20–100 строк) с фолбэком на поштучную
      if(groups.length>1&&App.api.insertMany&&App.mapRow&&App.mapRow.products){
        try{
          const rawInserted=await App.api.insertMany("products",groups.map(g=>g.payload));
          if(Array.isArray(rawInserted)&&rawInserted.length===groups.length){
            mappedCreated=rawInserted.map(raw=>{
              const d=App.mapRow.products(raw);
              App.ensureLocal("products",d);
              return d;
            });
          }
        }catch(batchErr){
          mappedCreated=null;
        }
      }
      for(let gIdx=0;gIdx<groups.length;gIdx++){
        const g=groups[gIdx];
        const prod=(mappedCreated&&mappedCreated[gIdx])||await App.api.insertAndCache("products",g.payload);
        createdProducts++;
        g.indices.forEach(rowIdx=>{resolvedProd[rowIdx]=prod});
      }
    }

    const canCost=App.can("cost");
    const readyLines=selected.map((r,i)=>({
      productId:resolvedProd[i].id,
      qty:r.qty,
      cost:canCost?num(r.cost):0,
      price:num(r.salePrice)>0?String(r.salePrice):"",
      invQty:r.qty
    }));

    if(App.rcvApplyInvoice){
      App.rcvApplyInvoice({
        supplierId:supId,
        invoice:STATE.invoiceNo,
        invTotal:canCost?STATE.invTotal:"",
        replace:STATE.mode==="replace",
        lines:readyLines
      });
    }
    activeRunId++;
    STATE=null;
    App.closeModal();
    if(location.hash!=="#receive")location.hash="receive";
    else App.render();
    App.toast(`Загружено позиций: ${readyLines.length}`+(createdProducts?` · создано новых товаров: ${createdProducts}`:""));
  }catch(e){
    btn.disabled=false;
    btn.textContent=`Заполнить приёмку (${selected.length} поз.)`;
    App.toast(e.message||"Ошибка при добавлении товаров");
  }
};
})();
