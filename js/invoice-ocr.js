/* iCase CRM v3 · Распознавание фото накладных и документов (фото, скан, PDF, Excel, CSV, Word .docx, HTML, 1С XML) */
"use strict";
(function(){
const {S,$,esc,num,money,ACT}=App;

let STATE=null;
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

/* ---------- ПРЕДОБРАБОТКА ФОТО ТАБЛИЦЫ: УДАЛЕНИЕ ТОНКИХ ЛИНИЙ СЕТКИ + 2.5x АПСКЕЙЛ ---------- */
function preprocessSourceToCanvas(imgOrCanvas){
  const w0=imgOrCanvas.naturalWidth||imgOrCanvas.width,h0=imgOrCanvas.naturalHeight||imgOrCanvas.height;
  if(!w0||!h0)throw new Error("Пустое изображение");
  // Ограничиваем первичный буфер разумным размером для старых телефонов
  const preScale=w0>2600?2600/w0:1;
  const w=Math.round(w0*preScale),h=Math.round(h0*preScale);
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
  const clean=new Uint8Array(gray);

  // Удаление тонких горизонтальных линий таблицы (не задевая штрихи букв/цифр)
  const minHRun=Math.max(60,Math.round(w*0.085));
  for(let y=2;y<h-2;y++){
    const rowOff=y*w;
    let x=0;
    while(x<w){
      if(gray[rowOff+x]>=225){x++;continue}
      const x0=x;
      while(x<w&&gray[rowOff+x]<225)x++;
      if(x-x0>=minHRun){
        for(let xx=x0;xx<x;xx++){
          const up2=gray[(y-2)*w+xx],dn2=gray[(y+2)*w+xx];
          if(up2>200&&dn2>200){
            clean[rowOff+xx]=255;
            if(gray[(y-1)*w+xx]>165&&up2>215)clean[(y-1)*w+xx]=255;
            if(gray[(y+1)*w+xx]>165&&dn2>215)clean[(y+1)*w+xx]=255;
          }
        }
      }
    }
  }

  // Удаление тонких вертикальных линий таблицы
  const minVRun=Math.max(38,Math.round(h*0.055));
  for(let x=2;x<w-2;x++){
    let y=0;
    while(y<h){
      if(gray[y*w+x]>=225){y++;continue}
      const y0=y;
      while(y<h&&gray[y*w+x]<225)y++;
      if(y-y0>=minVRun){
        for(let yy=y0;yy<y;yy++){
          const lf2=gray[yy*w+(x-2)],rt2=gray[yy*w+(x+2)];
          if(lf2>200&&rt2>200){
            clean[yy*w+x]=255;
            if(gray[yy*w+(x-1)]>175&&lf2>215)clean[yy*w+(x-1)]=255;
            if(gray[yy*w+(x+1)]>175&&rt2>215)clean[yy*w+(x+1)]=255;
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

  // Апскейл до оптимального разрешения для OCR (~2100–2300px по ширине) + вытягивание контраста текста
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

function loadImageElement(blobOrUrl){
  return new Promise((ok,bad)=>{
    const url=typeof blobOrUrl==="string"?blobOrUrl:URL.createObjectURL(blobOrUrl);
    const img=new Image();
    img.onload=()=>{if(typeof blobOrUrl!=="string")setTimeout(()=>URL.revokeObjectURL(url),2000);ok(img)};
    img.onerror=()=>{if(typeof blobOrUrl!=="string")URL.revokeObjectURL(url);bad(new Error("Не удалось прочитать изображение"))};
    img.src=url;
  });
}

/* ---------- ПАРСЕР ТЕКСТА И ТАБЛИЦ НАКЛАДНЫХ (С МАТЕМАТИЧЕСКОЙ СВЕРКОЙ ЦЕНА × КОЛ-ВО = СУММА) ---------- */
function cleanProdName(s){
  s=String(s||"")
    .replace(/^[\s|¦‚„“”"'‘’`~—–\-•·]+/,"")
    .replace(/[\s|¦‚„“”"'‘’`~—–\-]+$/,"")
    .replace(/[‘’]/g,"")
    .replace(/\s+/g," ")
    .trim();
  s=s.replace(/^\d{1,3}\s*[|¦.)\-]?\s+(?=[A-Za-zА-Яа-яЁё$])/,"");
  s=s.replace(/^Р55(?=\s)/i,"PS5")
     .replace(/\$2([0-9])\b/g,"S2$1")
     .replace(/(\d+)\s*С[Ььb](?=\s|\)|,|$)/g,"$1Gb")
     .replace(/(^|\s)А(\d{2})(?=\s|$)/g,"$1A$2")
     .replace(/\bWatch\s+51(\d)\b/i,"Watch S1$1")
     .replace(/\b5(2[1-9])\s+(FE|Ultra|Plus)\b/g,"S$1 $2")
     .replace(/\b5([79]\d{2})[8B]\b/g,"S$1B")
     .replace(/\bHTO(\d)\b/g,"HT0$1")
     .replace(/(^|\s)МЕНМ[АA4](?=\s|$)/g,"$1MEHN4")
     .replace(/(^|\s)КН(?=\s|$)/g,"$1KH");
  return s.trim();
}

function parseNumObj(tok){
  if(tok==null||tok==="")return null;
  if(typeof tok==="number"&&isFinite(tok))return {val:tok,hasDec:!Number.isInteger(tok)};
  let s=String(tok).trim()
    .replace(/\u00a0/g," ")
    .replace(/(?:руб\.?|₽|р\.)$/i,"")
    .replace(/[°©_\/|¦~‚„“”"'‘’`]+/g,"")
    .replace(/^[.,]+|[.,]+$/g,"")
    .trim();
  if(!/\d/.test(s))return null;
  // Убираем пробелы-разделители тысяч ("1 200 800,00" -> "1200800,00")
  if(/^\d{1,3}(?:\s+\d{3})+(?:[.,]\d{1,2})?$/.test(s))s=s.replace(/\s+/g,"");
  const mDec=s.match(/^(\d+)[.,](\d{1,2})$/);
  if(mDec)return {val:Number(mDec[1]+"."+mDec[2]),hasDec:true};
  if(/^\d+$/.test(s))return {val:Number(s),hasDec:false};
  return null;
}

function reconcileNums(o1,o2,oSum){
  let p=o1?o1.val:0,q=o2?o2.val:1,s=oSum?oSum.val:0;
  const h1=!!(o1&&o1.hasDec),h2=!!(o2&&o2.hasDec),hS=!!(oSum&&oSum.hasDec);
  // Восстановление пропущенной запятой в «,00» (например 3090000 -> 30900)
  if(!hS&&s>=100000&&s%100===0&&p>0&&q>0&&Math.abs(s/100-p*q)<2)s/=100;
  if(!h1&&p>=100000&&p%100===0&&s>0&&q>0&&Math.abs((p/100)*q-s)<2)p/=100;
  if(!h1&&!hS&&p>=100000&&s>=100000&&p%100===0&&s%100===0&&q>0&&Math.abs((p/100)*q-s/100)<2&&h2){p/=100;s/=100}

  // Автоопределение порядка колонок: (Кол-во, Цена, Сумма) или (Цена, Кол-во, Сумма)
  if(p>0&&p<=500&&Number.isInteger(p)&&q>500&&Math.abs(p*q-s)<2){const tmp=p;p=q;q=tmp}
  if(!(q>0)&&p>0&&s>=p&&Math.abs(Math.round(s/p)-s/p)<0.01)q=Math.round(s/p);

  // Математическое самовосстановление цифр OCR по формуле Цена × Кол-во = Сумма
  if(q>=1&&s>0&&Math.abs(p*q-s)>=1){
    if(p>0&&Math.abs(s/p-Math.round(s/p))<0.005&&Math.round(s/p)>=1&&Math.round(s/p)<=500){
      q=Math.round(s/p);
    }else{
      const impP=Math.round((s/q)*100)/100;
      const sp=String(Math.round(p)),si=String(Math.round(impP));
      let diffs=0;
      if(sp.length===si.length)for(let i=0;i<sp.length;i++)if(sp[i]!==si[i])diffs++;
      if((sp.length===si.length&&diffs<=2)||!(p>0))p=impP;
    }
  }
  if(!(s>0)&&p>0&&q>0)s=Math.round(p*q*100)/100;
  return {cost:Math.max(0,Math.round(p*100)/100),qty:Math.max(1,Math.round(q)),sum:Math.max(0,Math.round(s*100)/100)};
}

App.parseInvoiceText=function(text){
  const rawLines=String(text||"").split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  let invoiceNo="",supplierHint="",counterpartyHint="",invTotal=0,totalQty=0,pendingDesc="";
  const items=[];
  const unitRe=/^(?:шт\.?|ед\.?|уп\.?|компл\.?|пар[аы]?|wr|wt|шг|щт|pcs\.?)$/i;
  const headerSkipRe=/(?:наименование\s+товара|наименование\s+работ|номенклатура.*кол|ед\.\s*изм|кол-?во.*сумма|цена.*кол-?во)/i;
  const footerStopRe=/^(?:итого\s+к\s+оплате|всего\s+к\s+оплате|всего\s+наименований|руководитель|бухгалтер|отпустил|получил|подпись|м\.п\.)/i;

  for(const line of rawLines){
    const mDoc=line.match(/(?:товарная\s+накладная|накладная|invoice|сч[её]т(?:-фактура|\s+на\s+оплату)?|упд|товарный\s+чек|заказ)\s*(?:№|no\.?|n|#)\s*([A-Za-zА-Яа-яЁё0-9\/_-]{1,32})(?:\s+от\s+([0-9]{1,2}[.\/][0-9]{1,2}[.\/][0-9]{2,4}|\d{1,2}\s+[А-Яа-яЁё]+\s+\d{4}))?/i);
    if(mDoc&&!invoiceNo)invoiceNo=(mDoc[1]+(mDoc[2]?" от "+mDoc[2]:"")).trim();

    const mSup=line.match(/^(?:поставщик|продавец|исполнитель|грузоотправитель)\s*[:\-]?\s*(.+)$/i);
    if(mSup&&!supplierHint)supplierHint=mSup[1].replace(/[|_]+$/g,"").split(/,\s*инн/i)[0].trim();

    const mCust=line.match(/^(?:заказчик|покупатель|плательщик)\s*[:\-]?\s*(.+)$/i);
    if(mCust&&!counterpartyHint)counterpartyHint=mCust[1].replace(/[|_]+$/g,"").split(/,\s*инн/i)[0].trim();

    if(/^(?:итого|всего)(?=[\s:|]|$)/i.test(line)&&!/^(?:итого|всего)\s+к\s+оплате\s*:\s*[А-Яа-яЁё]/i.test(line)){
      const nums=(line.match(/\d[\d.,]*/g)||[]).map(parseNumObj).filter(Boolean);
      if(nums.length>=2){totalQty=nums[0].val;invTotal=nums[nums.length-1].val}
      else if(nums.length===1){if(nums[0].val>500)invTotal=nums[0].val;else totalQty=nums[0].val}
      pendingDesc="";continue;
    }
    if(footerStopRe.test(line)){pendingDesc="";continue}
    if(headerSkipRe.test(line)){pendingDesc="";continue}
    if(/^(?:заказчик|поставщик|продавец|покупатель)(?=[\s:]|$)/i.test(line))continue;

    // Учитываем разделители табуляции или точки с запятой, если текст скопирован из таблицы
    if(line.includes("\t")||line.split(";").length>=4){
      const cells=(line.includes("\t")?line.split("\t"):line.split(";")).map(c=>c.trim()).filter(Boolean);
      const numCells=cells.map((c,idx)=>({idx,o:parseNumObj(c)})).filter(x=>x.o);
      const textCells=cells.filter(c=>/[A-Za-zА-Яа-яЁё]{2,}/.test(c)&&!unitRe.test(c));
      if(textCells.length&&numCells.length>=2){
        const nm=cleanProdName(textCells[0]);
        if(nm){
          let o1,o2,oSum;
          if(numCells.length>=3){
            const tail=numCells.slice(-3);
            o1=tail[0].o;o2=tail[1].o;oSum=tail[2].o;
          }else{
            o1=numCells[numCells.length-2].o;o2=numCells[numCells.length-1].o;
            oSum={val:o1.val*o2.val,hasDec:o1.hasDec||o2.hasDec};
          }
          const r=reconcileNums(o1,o2,oSum);
          items.push({name:nm,qty:r.qty,cost:r.cost,sum:r.sum});
          pendingDesc="";continue;
        }
      }
    }

    const tokens=line.split(/\s+/);
    let matched=null;
    if(tokens.length>=3){
      // Поиск единицы измерения (шт / wr) на позиции len-2 или len-3
      for(const uIdx of [tokens.length-2,tokens.length-3]){
        if(uIdx>=2&&unitRe.test(tokens[uIdx].replace(/[|¦.,]/g,""))){
          const oSum=parseNumObj(tokens[tokens.length-1]);
          const o2=parseNumObj(tokens[uIdx-1])||{val:1,hasDec:false};
          const o1=parseNumObj(tokens[uIdx-2]);
          if(o1&&oSum){
            matched={desc:tokens.slice(0,uIdx-2).join(" "),o1,o2,oSum};
            break;
          }
        }
      }
      // Фолбэк: строка без единицы измерения (... <Цена> <Кол-во> <Сумма>)
      if(!matched&&tokens.length>=4){
        const o3=parseNumObj(tokens[tokens.length-1]);
        const o2=parseNumObj(tokens[tokens.length-2]);
        const o1=parseNumObj(tokens[tokens.length-3]);
        const desc=tokens.slice(0,tokens.length-3).join(" ");
        if(o1&&o2&&o3&&(/[A-Za-zА-Яа-яЁё]{2,}/.test(desc)||pendingDesc)){
          matched={desc,o1,o2,oSum:o3};
        }
      }
      // Фолбэк: прайс-формат (... <Цена> <Кол-во>)
      if(!matched&&tokens.length>=3&&!pendingDesc){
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
      const full=cleanProdName((pendingDesc?pendingDesc+" ":"")+matched.desc);
      pendingDesc="";
      if(full&&/[A-Za-zА-Яа-яЁё0-9]{2,}/.test(full)){
        const r=reconcileNums(matched.o1,matched.o2,matched.oSum);
        items.push({name:full,qty:r.qty,cost:r.cost,sum:r.sum});
      }
    }else if(/^\d{1,3}\s+[A-Za-zА-Яа-яЁё]/.test(line)||(pendingDesc&&/[A-Za-zА-Яа-яЁё]/.test(line))){
      pendingDesc=(pendingDesc?pendingDesc+" ":"")+line;
    }
  }

  const calcSum=Math.round(items.reduce((s,x)=>s+x.qty*x.cost,0)*100)/100;
  const calcQty=items.reduce((s,x)=>s+x.qty,0);
  if(invTotal>=100000&&!String(invTotal).includes(".")&&invTotal%100===0&&Math.abs(invTotal/100-calcSum)<2)invTotal/=100;
  return {
    invoiceNo,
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

/* ---------- РАЗБОР СТРУКТУРИРОВАННЫХ ТАБЛИЦ (EXCEL, CSV, DOCX, HTML) ---------- */
App.parseInvoiceRows=function(rows){
  rows=(rows||[]).map(r=>(r||[]).map(c=>String(c==null?"":c).replace(/\s+/g," ").trim())).filter(r=>r.some(Boolean));
  if(!rows.length)return App.parseInvoiceText("");

  let invoiceNo="",supplierHint="",invTotal=0;
  const headPatterns={
    name:/^(?:наименование|товар|товары|номенклатура|модель|описание|позиция)/i,
    cost:/^(?:цена|закупка|стоимость|цена\s+за\s+ед|опт)/i,
    qty:/^(?:кол-?во|количество|шт|приход)/i,
    sum:/^(?:сумма|всего|стоимость\s+с\s+ндс|итого)/i,
    sku:/^(?:артикул|код|sku|part)/i,
    barcode:/^(?:штрихкод|штрих-код|шк|barcode|ean)/i
  };

  let hi=-1;
  const col={name:-1,cost:-1,qty:-1,sum:-1,sku:-1,barcode:-1};
  for(let r=0;r<Math.min(rows.length,25);r++){
    const row=rows[r];
    const line=row.join(" ");
    const mDoc=line.match(/(?:товарная\s+накладная|накладная|invoice|сч[её]т(?:-фактура|\s+на\s+оплату)?|упд)\s*(?:№|no\.?|n|#)\s*([A-Za-zА-Яа-яЁё0-9\/_-]{1,32})(?:\s+от\s+([0-9]{1,2}[.\/][0-9]{1,2}[.\/][0-9]{2,4}))?/i);
    if(mDoc&&!invoiceNo)invoiceNo=(mDoc[1]+(mDoc[2]?" от "+mDoc[2]:"")).trim();
    const mSup=line.match(/(?:поставщик|продавец|заказчик)\s*[:\-]?\s*([^\t;|]{2,60})/i);
    if(mSup&&!supplierHint)supplierHint=mSup[1].trim();

    let hits=0;
    const tmp={name:-1,cost:-1,qty:-1,sum:-1,sku:-1,barcode:-1};
    row.forEach((cell,idx)=>{
      const cl=cell.toLowerCase();
      for(const [k,re] of Object.entries(headPatterns)){
        if(tmp[k]<0&&re.test(cl)){tmp[k]=idx;hits++;break}
      }
    });
    if(tmp.name>=0&&(tmp.cost>=0||tmp.qty>=0||tmp.sum>=0)&&hits>=2){
      hi=r;Object.assign(col,tmp);break;
    }
  }

  if(hi<0)return App.parseInvoiceText(rows.map(r=>r.join("\t")).join("\n"));

  const items=[];
  for(let r=hi+1;r<rows.length;r++){
    const row=rows[r];
    const joined=row.join(" ");
    if(/(?:^|\s)(?:итого|всего\s+к\s+оплате|всего\s+по\s+накладной)(?=[\s:|]|$)/i.test(joined)){
      const nums=row.map(parseNumObj).filter(Boolean).map(x=>x.val).filter(v=>v>0);
      if(nums.length)invTotal=Math.max(...nums);
      continue;
    }
    const rawName=col.name>=0?row[col.name]:"";
    const name=cleanProdName(rawName);
    if(!name||!/[A-Za-zА-Яа-яЁё]{2,}/.test(name))continue;
    if(/^(?:итого|всего|руководитель|бухгалтер)/i.test(name))continue;

    const oCost=col.cost>=0?parseNumObj(row[col.cost]):null;
    const oQty=col.qty>=0?parseNumObj(row[col.qty]):null;
    const oSum=col.sum>=0?parseNumObj(row[col.sum]):null;
    if(!oCost&&!oSum&&!oQty)continue;

    const rec=reconcileNums(
      oCost||(oSum&&oQty&&oQty.val>0?{val:oSum.val/oQty.val,hasDec:true}:{val:0,hasDec:false}),
      oQty||{val:1,hasDec:false},
      oSum||{val:(oCost?oCost.val:0)*(oQty?oQty.val:1),hasDec:true}
    );
    items.push({
      name,
      sku:col.sku>=0?row[col.sku]||"":"",
      barcode:col.barcode>=0?row[col.barcode]||"":"",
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
    hasExplicitSupplier:!!supplierHint,
    invTotal:invTotal||calcSum,
    docTotalFound:invTotal>0,
    totalQty:calcQty,
    calcSum,
    calcQty,
    items
  };
};

/* ---------- ЧТЕНИЕ PDF, DOCX, EXCEL, HTML, 1С XML И ИЗОБРАЖЕНИЙ ---------- */
async function extractDocxRows(arrayBuffer){
  // Читаем word/document.xml напрямую из ZIP-контейнера .docx через стандартный DecompressionStream
  const bytes=new Uint8Array(arrayBuffer);
  const view=new DataView(arrayBuffer);
  let pos=0,xmlText="";
  const dec=new TextDecoder("utf-8");
  while(pos+30<bytes.length){
    if(view.getUint32(pos,true)!==0x04034b50)break;
    const method=view.getUint16(pos+8,true);
    const compSize=view.getUint32(pos+18,true);
    const nameLen=view.getUint16(pos+26,true);
    const extraLen=view.getUint16(pos+28,true);
    const name=dec.decode(bytes.subarray(pos+30,pos+30+nameLen));
    const dataStart=pos+30+nameLen+extraLen;
    const slice=bytes.subarray(dataStart,dataStart+compSize);
    if(name==="word/document.xml"){
      if(method===0){xmlText=dec.decode(slice)}
      else if(method===8&&typeof DecompressionStream!=="undefined"){
        const ds=new DecompressionStream("deflate-raw");
        const writer=ds.writable.getWriter();
        writer.write(slice);writer.close();
        const buf=await new Response(ds.readable).arrayBuffer();
        xmlText=dec.decode(buf);
      }
      break;
    }
    pos=dataStart+compSize;
  }
  if(!xmlText)throw new Error("Не удалось прочитать содержимое DOCX");
  const doc=new DOMParser().parseFromString(xmlText,"application/xml");
  const rows=[];
  // Абзацы до таблиц (шапка документа)
  doc.querySelectorAll("body > p, w\\:body > w\\:p").forEach(p=>{
    const t=[...p.getElementsByTagName("*")].filter(n=>n.localName==="t").map(n=>n.textContent).join("").trim();
    if(t)rows.push([t]);
  });
  const trs=[...doc.getElementsByTagName("*")].filter(n=>n.localName==="tr");
  trs.forEach(tr=>{
    const tcs=[...tr.children].filter(n=>n.localName==="tc");
    const cells=tcs.map(tc=>[...tc.getElementsByTagName("*")].filter(n=>n.localName==="t").map(n=>n.textContent).join(" ").trim());
    if(cells.some(Boolean))rows.push(cells);
  });
  return App.parseInvoiceRows(rows);
}

function parseXmlOrHtml(text){
  const doc=new DOMParser().parseFromString(text,/^\s*<\?xml/i.test(text)?"application/xml":"text/html");
  // Поддержка CommerceML / 1С XML (<Товар><Наименование>...)
  const goods=[...doc.getElementsByTagName("Товар")];
  if(goods.length){
    const gTag=(el,nm)=>{const x=el.getElementsByTagName(nm)[0];return x?x.textContent.trim():""};
    const items=goods.map(g=>{
      const name=cleanProdName(gTag(g,"Наименование"));
      const qty=Math.max(1,num(gTag(g,"Количество"))||1);
      const cost=Math.max(0,num(gTag(g,"ЦенаЗаЕдиницу")||gTag(g,"Цена")));
      const sum=num(gTag(g,"Сумма"))||Math.round(qty*cost*100)/100;
      return name?{name,sku:gTag(g,"Артикул"),barcode:gTag(g,"Штрихкод"),qty,cost,sum}:null;
    }).filter(Boolean);
    const calcSum=items.reduce((s,x)=>s+x.qty*x.cost,0),calcQty=items.reduce((s,x)=>s+x.qty,0);
    return {invoiceNo:gTag(doc,"Номер"),supplierHint:gTag(doc,"Контрагент")||"",hasExplicitSupplier:false,invTotal:calcSum,docTotalFound:false,totalQty:calcQty,calcSum,calcQty,items};
  }
  const trs=[...doc.querySelectorAll("tr")];
  if(trs.length>=2){
    const rows=trs.map(tr=>[...tr.querySelectorAll("th,td")].map(td=>td.textContent.trim()));
    return App.parseInvoiceRows(rows);
  }
  return App.parseInvoiceText(doc.body?doc.body.innerText||doc.body.textContent:text);
}

async function recognizePdfFile(file,onProgress){
  onProgress("Открываем PDF-документ…",10);
  const pdfjs=await loadPDF();
  const pdf=await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
  const pages=Math.min(pdf.numPages,8);
  const allLines=[];
  let previewUrl="";

  for(let pNo=1;pNo<=pages;pNo++){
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
        b.parts.push({x,s:it.str.trim()});
      });
      buckets.sort((a,b)=>b.y-a.y);
      buckets.forEach(b=>{
        b.parts.sort((a,c)=>a.x-c.x);
        allLines.push(b.parts.map(p=>p.s).join("\t"));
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
      // Сканированный PDF без текстового слоя -> рендер в Canvas + OCR
      const vp=page.getViewport({scale:2.2});
      const cv=document.createElement("canvas");cv.width=vp.width;cv.height=vp.height;
      await page.render({canvasContext:cv.getContext("2d"),viewport:vp}).promise;
      if(pNo===1)try{previewUrl=cv.toDataURL("image/jpeg",0.82)}catch(e){}
      const prep=preprocessSourceToCanvas(cv);
      const worker=await getOcrWorker((st,pct)=>onProgress(`${st} (стр. ${pNo})`,pct));
      const {data}=await worker.recognize(prep);
      allLines.push(data.text||"");
    }
  }
  return {parsed:App.parseInvoiceText(allLines.join("\n")),previewUrl};
}

async function recognizeImageFile(file,onProgress){
  onProgress("Подготовка и улучшение чёткости фото…",12);
  const previewUrl=await new Promise((ok,bad)=>{
    const fr=new FileReader();
    fr.onload=()=>ok(String(fr.result||""));
    fr.onerror=()=>bad(new Error("Ошибка чтения файла"));
    fr.readAsDataURL(file);
  });
  const img=await loadImageElement(previewUrl);
  const prepCanvas=preprocessSourceToCanvas(img);
  onProgress("Запуск оптического распознавания…",22);
  const worker=await getOcrWorker(onProgress);
  const {data}=await worker.recognize(prepCanvas);
  onProgress("Сверка позиций и сумм…",96);
  return {parsed:App.parseInvoiceText(data.text||""),previewUrl};
}

async function recognizeAnyFile(file,onProgress){
  const name=String(file.name||"").toLowerCase();
  const type=String(file.type||"").toLowerCase();

  if(type.startsWith("image/")||/\.(jpe?g|png|webp|bmp|gif)$/i.test(name)){
    return recognizeImageFile(file,onProgress);
  }
  if(type==="application/pdf"||/\.pdf$/i.test(name)){
    return recognizePdfFile(file,onProgress);
  }
  if(/\.(xlsx|xls)$/i.test(name)||/spreadsheet|excel/.test(type)){
    onProgress("Чтение таблицы Excel…",40);
    const X=await loadXLSX();
    const wb=X.read(await file.arrayBuffer(),{type:"array"});
    const rows=X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:false,defval:""});
    return {parsed:App.parseInvoiceRows(rows),previewUrl:""};
  }
  if(/\.docx$/i.test(name)||/wordprocessingml/.test(type)){
    onProgress("Чтение таблицы Word (.docx)…",45);
    return {parsed:await extractDocxRows(await file.arrayBuffer()),previewUrl:""};
  }
  let text=await file.text();
  if(text.includes("\uFFFD")){
    try{text=new TextDecoder("windows-1251").decode(await file.arrayBuffer())}catch(e){}
  }
  if(/\.(html?|xml)$/i.test(name)||/^\s*<(?:!doctype|html|\?xml|table)/i.test(text)){
    return {parsed:parseXmlOrHtml(text),previewUrl:""};
  }
  if(/\.(csv|tsv)$/i.test(name)){
    return {parsed:App.parseInvoiceRows(App.parseCSV(text)),previewUrl:""};
  }
  return {parsed:App.parseInvoiceText(text),previewUrl:""};
}

/* ---------- УМНОЕ СОПОСТАВЛЕНИЕ С КАТАЛОГОМ CRM И КЛАССИФИКАЦИЯ НОВЫХ ТОВАРОВ ---------- */
const normKey=s=>String(s||"").toLowerCase().replace(/ё/g,"е")
  .replace(/\(brand\s*new[^)]*\)/gi," ")
  .replace(/\bbrand\s*new\b/gi," ")
  .replace(/\b(\d+)\s*gb\b/gi,"$1")
  .replace(/\b(\d+)\s*гб\b/gi,"$1")
  .replace(/[^a-zа-я0-9]+/g," ").trim();

function inferBrandAndCat(name){
  const n=String(name||"");
  let brand="";
  if(/\b(?:iphone|ipad|macbook|imac|mac\s+mini|airpods|apple\s*watch|magsafe|earpods)\b/i.test(n))brand="Apple";
  else if(/\b(?:samsung|galaxy|s2[3-9]\b|s9\d{2}b\b|a1[5-9]\b|a[35][4-9]\b)\b/i.test(n))brand="Samsung";
  else if(/\b(?:xiaomi|redmi|poco)\b/i.test(n))brand="Xiaomi";
  else if(/\b(?:dyson|hs0\d|hd1\d|airwrap|supersonic)\b/i.test(n))brand="Dyson";
  else if(/\b(?:ps5|playstation|dualsense|sony)\b/i.test(n))brand="Sony";
  else if(/\b(?:honor)\b/i.test(n))brand="Honor";
  else if(/\b(?:huawei)\b/i.test(n))brand="Huawei";
  else if(/\b(?:nothing)\b/i.test(n))brand="Nothing";
  else if(/\b(?:google|pixel)\b/i.test(n))brand="Google";
  else if(/\b(?:garmin)\b/i.test(n))brand="Garmin";
  else if(/\b(?:jbl)\b/i.test(n))brand="JBL";
  else if(/\b(?:yandex|яндекс)\b/i.test(n))brand="Яндекс";

  const isPhone=/\b(?:iphone|galaxy\s*s\d|s2[3-9]\b|a1[4-9]\b|a[235][4-9]\b|redmi\s*note|redmi\s*\d|poco|pixel\s*\d)\b/i.test(n)&&!/\b(?:case|чехол|стекло|glass|buds|watch)\b/i.test(n);
  const isWatch=/\b(?:apple\s*watch|galaxy\s*watch|watch\s*(?:s\d+|se\d*|ultra))\b/i.test(n)&&!/^(?:ремешок|браслет|стекло|чехол|band|strap)\b/i.test(n);
  const isAudio=/\b(?:airpods|buds|наушники|колонка|ht0\d)\b/i.test(n);
  const isPadMac=/\b(?:ipad|macbook|imac|mac\s*mini|tab\s*s\d)\b/i.test(n);
  const isDyson=/\b(?:dyson|hs0\d|hd1\d|airwrap)\b/i.test(n);
  const isSerialDevice=Boolean(isPhone||isWatch||isPadMac||isDyson);

  // Подбор существующей категории в CRM
  const cats=S.categories||[];
  const findCat=re=>cats.find(c=>!c.isUsed&&re.test(c.name));
  let cat=null;
  if(isPhone&&brand==="Apple")cat=findCat(/iphone/i)||findCat(/смартфон|телефон/i);
  else if(isPhone)cat=findCat(new RegExp(brand||"смартфон","i"))||findCat(/смартфон|телефон|android/i);
  else if(isWatch)cat=findCat(/watch|часы/i);
  else if(isAudio&&brand==="Apple")cat=findCat(/airpods/i)||findCat(/наушник|аудио|аксессуар/i);
  else if(isAudio)cat=findCat(/наушник|аудио|аксессуар/i);
  else if(isPadMac)cat=findCat(/ipad|mac|планшет|ноутбук/i);
  else if(isDyson)cat=findCat(/dyson|дайсон|техник/i);
  if(!cat)cat=findCat(/аксессуар/i)||cats.find(c=>!c.isUsed)||null;

  const isUsed=/\b(?:б\/у|used|pre-?owned|refurbished|восстановл)\b/i.test(n);
  return {
    brand,
    categoryId:cat?cat.id:"",
    condition:isUsed?"Б/у отличное":"Новый",
    trackSerial:isSerialDevice
  };
}

function matchProductInCrm(row){
  const active=(S.products||[]).filter(p=>!p.archived);
  if(row.barcode){
    const byBar=active.find(p=>p.barcode&&String(p.barcode).toLowerCase()===String(row.barcode).toLowerCase());
    if(byBar)return byBar;
  }
  if(row.sku){
    const bySku=active.find(p=>p.sku&&String(p.sku).toLowerCase()===String(row.sku).toLowerCase());
    if(bySku)return bySku;
  }
  const nk=normKey(row.name);
  const exact=active.find(p=>normKey(p.name)===nk);
  if(exact)return exact;

  // Умное сопоставление по спецификации (модель + память + цвет + SIM)
  if(App.extractPriceSpec){
    const sp=App.extractPriceSpec(row.name);
    if(sp&&!sp.isAccessory&&sp.modelKey&&sp.memory){
      const candidates=active.filter(p=>{
        const ps=App.extractPriceSpec(p);
        if(!ps||ps.isAccessory||ps.modelKey!==sp.modelKey||ps.memory!==sp.memory)return false;
        if(sp.color&&ps.color&&sp.color!==ps.color)return false;
        if(sp.sim&&ps.sim&&sp.sim!==ps.sim)return false;
        const pUsed=p.condition&&p.condition!=="Новый";
        const rUsed=/\b(?:б\/у|used)\b/i.test(row.name);
        return Boolean(pUsed)===Boolean(rUsed);
      });
      if(candidates.length===1)return candidates[0];
      if(candidates.length>1){
        const withExactColor=sp.color?candidates.find(p=>App.extractPriceSpec(p).color===sp.color):null;
        return withExactColor||candidates[0];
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

function hydrateParsedState(parsed,previewUrl,fileName){
  const curSup=App.rcvState?App.rcvState().supplierId:"";
  let matchedSupId=curSup||"";
  let newSupName="";
  if(parsed.supplierHint){
    const h=parsed.supplierHint.toLowerCase();
    const found=(S.suppliers||[]).find(s=>s.name.toLowerCase()===h||s.name.toLowerCase().includes(h)||h.includes(s.name.toLowerCase()));
    if(found)matchedSupId=found.id;
    else if(!matchedSupId)newSupName=parsed.supplierHint;
  }

  const rows=parsed.items.map((it,idx)=>{
    const matched=matchProductInCrm(it);
    const inf=inferBrandAndCat(it.name);
    const salePrice=suggestSalePrice(matched,it.name,it.cost);
    return {
      idx,
      on:true,
      name:it.name,
      sku:it.sku||"",
      barcode:it.barcode||"",
      qty:Math.max(1,num(it.qty)||1),
      cost:Math.max(0,num(it.cost)),
      salePrice:salePrice||"",
      productId:matched?matched.id:"",
      brand:matched?matched.brand:inf.brand,
      categoryId:matched?matched.categoryId:inf.categoryId,
      condition:matched?matched.condition:inf.condition,
      trackSerial:matched?!!matched.trackSerial:inf.trackSerial
    };
  });

  STATE={
    step:"review",
    fileName:fileName||"Накладная",
    previewUrl:previewUrl||"",
    showPreview:false,
    supplierId:matchedSupId,
    newSupplierName:newSupName,
    createSupplier:Boolean(!matchedSupId&&newSupName&&parsed.hasExplicitSupplier),
    invoiceNo:parsed.invoiceNo||"",
    invTotal:parsed.invTotal?String(parsed.invTotal):"",
    docTotalFound:parsed.docTotalFound,
    mode:(App.rcvState&&App.rcvState().lines.length)?"append":"replace",
    rows
  };
}

/* ---------- ИНТЕРФЕЙС МОДАЛЬНОГО ОКНА РАСПОЗНАВАНИЯ НАКЛАДНОЙ ---------- */
ACT.rcvScanDoc=(_,__,initFile)=>{
  if(!App.can("receive"))return App.toast("Нет права принимать товар");
  STATE={step:"upload",statusText:"",pct:0,pasteOpen:false};
  drawModal();
  if(initFile instanceof File)processSelectedFile(initFile);
};

async function processSelectedFile(file){
  if(!file)return;
  STATE={step:"loading",fileName:file.name||"фото накладной",statusText:"Чтение файла…",pct:8};
  drawModal();
  try{
    const {parsed,previewUrl}=await recognizeAnyFile(file,(st,pct)=>{
      if(!STATE||STATE.step!=="loading")return;
      STATE.statusText=st;STATE.pct=pct;
      const bar=$("#ocrProgFill"),lbl=$("#ocrProgText");
      if(bar)bar.style.width=Math.max(5,Math.min(100,pct))+"%";
      if(lbl)lbl.textContent=`${st} (${pct}%)`;
    });
    if(!parsed.items.length){
      STATE={step:"upload",pasteOpen:true,errorMsg:"Не удалось автоматически выделить товарные строки. Попробуйте более чёткое фото без бликов либо вставьте текст таблицы ниже."};
      drawModal();
      return;
    }
    hydrateParsedState(parsed,previewUrl,file.name);
    drawModal();
  }catch(e){
    STATE={step:"upload",errorMsg:e.message||"Ошибка распознавания документа"};
    drawModal();
  }
}

function drawModal(){
  if(!STATE)return;
  let html="";
  if(STATE.step==="upload"){
    html=App.head("Распознать накладную (фото или документ)")+`
      ${STATE.errorMsg?`<div class="banner err">${esc(STATE.errorMsg)}</div>`:""}
      <div class="ocr-dropzone" id="ocrDropZone">
        <div class="ocr-drop-ico">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" width="36" height="36" aria-hidden="true"><path d="M4 7V5a1 1 0 0 1 1-1h2M20 7V5a1 1 0 0 0-1-1h-2M4 17v2a1 1 0 0 0 1 1h2M20 17v2a1 1 0 0 1-1 1h-2"/><rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M9.5 11h5M9.5 13.5h3"/></svg>
        </div>
        <b>Перетащите фото накладной или документ сюда</b>
        <span class="muted">Поддерживаются фото и скриншоты (JPG, PNG, WebP, Ctrl+V), PDF-счета и УПД, таблицы Excel (.xlsx, .xls, .csv), Word (.docx) и XML 1С</span>
        <div class="ocr-upload-btns">
          <label class="btn pri" for="ocrFileInput">Выбрать фото / файл</label>
          <label class="btn" for="ocrCamInput">Камера</label>
          <button type="button" class="btn ghost" data-act="ocrTogglePaste">Вставить текст</button>
        </div>
        <input type="file" id="ocrFileInput" accept="image/*,.pdf,.xlsx,.xls,.csv,.tsv,.docx,.xml,.html,.htm,.txt" hidden>
        <input type="file" id="ocrCamInput" accept="image/*" capture="environment" hidden>
      </div>
      ${STATE.pasteOpen?`<div class="ocr-paste-box">
        <label class="rcv-lbl" for="ocrPasteArea">Скопируйте строки из накладной, PDF, сообщения поставщика или 1С</label>
        <textarea id="ocrPasteArea" rows="6" placeholder="1 AirPods 4 (Brand New)   9800,00   2 шт   19600,00&#10;2 iPhone 16 128Gb Black   63900,00   1 шт   63900,00"></textarea>
        <div class="acts"><button type="button" class="btn pri" data-act="ocrParseTextGo">Разобрать текст</button></div>
      </div>`:""}
      <div class="acts"><button type="button" class="btn" data-act="close">Закрыть</button></div>`;
  }else if(STATE.step==="loading"){
    html=App.head("Распознавание накладной")+`
      <div class="ocr-loading">
        <b>Обрабатываем «${esc(STATE.fileName)}»</b>
        <p class="muted" id="ocrProgText">${esc(STATE.statusText)} (${STATE.pct}%)</p>
        <div class="ocr-prog"><div class="ocr-prog-fill" id="ocrProgFill" style="width:${Math.max(8,STATE.pct)}%"></div></div>
        <small class="muted">Очищаем сетку таблицы, распознаём позиции и сверяем цены с итоговой суммой документа…</small>
      </div>`;
  }else if(STATE.step==="review"){
    const cost=App.can("cost"),price=App.can("price")||App.can("receive");
    const activeRows=STATE.rows.filter(r=>r.on);
    const sumQty=activeRows.reduce((s,r)=>s+num(r.qty),0);
    const sumCost=Math.round(activeRows.reduce((s,r)=>s+num(r.qty)*num(r.cost),0)*100)/100;
    const invT=num(STATE.invTotal);
    const diff=invT>0?Math.round(sumCost-invT):0;
    const matchedCnt=activeRows.filter(r=>r.productId).length;
    const newCnt=activeRows.length-matchedCnt;
    const anyNewSerial=STATE.rows.some(r=>!r.productId&&r.trackSerial);

    html=App.head("Проверка распознанной накладной",`<span class="pill info">${esc(STATE.fileName)}</span>`)+`
      <div class="ocr-summary-bar ${invT>0&&Math.abs(diff)>=1?"warn":"ok"}">
        <div>
          <b>Позиций: <span class="num" id="ocrSumCnt">${activeRows.length}</span> · Штук: <span class="num" id="ocrSumQty">${sumQty}</span>${cost?` · Сумма: <span class="num" id="ocrSumRub">${money(sumCost)}</span>`:""}</b>
          <small id="ocrSumCheck">${invT>0?(Math.abs(diff)<1?`Сходится с итогом документа (${money(invT)}) ✓`:`Расхождение с итогом документа (${money(invT)}): ${diff>0?"+":"−"}${money(Math.abs(diff))}`):`В каталоге найдено: ${matchedCnt}, новых карточек создастся: ${newCnt}`}</small>
        </div>
        <div class="ocr-top-tools">
          ${STATE.previewUrl?`<button type="button" class="btn sm" data-act="ocrToggleImg">${STATE.showPreview?"Скрыть фото":"Фото оригинала"}</button>`:""}
          <button type="button" class="btn sm ghost" data-act="rcvScanDoc">Другой файл</button>
        </div>
      </div>

      ${STATE.previewUrl&&STATE.showPreview?`<div class="ocr-img-box"><img src="${esc(STATE.previewUrl)}" alt="Оригинал накладной"></div>`:""}

      <div class="ocr-meta-grid">
        <div class="fld">
          <label for="ocrSup">Поставщик</label>
          ${App.sel("ocrSup",[["","— не выбран —"],...(STATE.newSupplierName?[["__create",`+ Создать «${STATE.newSupplierName}»`]]:[]),...(S.suppliers||[]).map(s=>[s.id,s.name])],STATE.supplierId||(STATE.createSupplier?"__create":""))}
        </div>
        ${App.fld("ocrInv","№ и дата накладной",App.inp("ocrInv",STATE.invoiceNo,"text","Например: ТН-15"))}
        ${cost?App.fld("ocrInvT","Сумма по документу, ₽",App.inp("ocrInvT",STATE.invTotal,"number","0",'min="0"')):""}
        ${(App.rcvState&&App.rcvState().lines.length)?App.fld("ocrMode","Как загрузить в приёмку",App.sel("ocrMode",[["replace","Заменить текущие позиции"],["append","Добавить к текущим"]],STATE.mode)):""}
      </div>

      ${newCnt>0?`<div class="ocr-serial-bar">
        <span>Новых товаров для каталога: <b class="num">${newCnt}</b> (${matchedCnt?`найдено существующих: ${matchedCnt}`:"все позиции новые"})</span>
        <button type="button" class="btn sm ghost" data-act="ocrMassSerial" data-id="${anyNewSerial?"0":"1"}">${anyNewSerial?"Новые без IMEI (по кол-ву)":"Включить IMEI для техники"}</button>
      </div>`:""}

      <div class="ocr-rows-wrap">
        ${STATE.rows.map((r,i)=>{
          const ex=r.productId?App.byId("products",r.productId):null;
          const catName=(App.byId("categories",r.categoryId)||{}).name||"Без категории";
          return `<div class="ocr-row ${r.on?"":"off"}" data-ocr-row="${i}">
            <div class="ocr-r-head">
              <label class="ocr-chk"><input type="checkbox" data-ocr="${i}|on" ${r.on?"checked":""}><span class="num">#${i+1}</span></label>
              <textarea rows="2" class="namearea ocr-name-inp" data-ocr="${i}|name" aria-label="Наименование позиции">${esc(r.name)}</textarea>
              ${ex
                ?`<span class="pill ok" title="${esc(ex.name)}">В базе ✓</span>`
                :`<span class="pill info">Новый · ${esc(r.brand||catName)}</span>`}
            </div>
            <div class="ocr-r-fields">
              <label class="mini">Кол-во, шт<input type="number" min="1" value="${r.qty}" data-ocr="${i}|qty"></label>
              ${cost?`<label class="mini">Закупка, ₽<input type="number" min="0" value="${r.cost}" data-ocr="${i}|cost"></label>`:""}
              ${price?`<label class="mini">Розница, ₽<input type="number" min="0" value="${esc(r.salePrice)}" placeholder="${ex&&num(ex.price)?num(ex.price):"авто"}" data-ocr="${i}|salePrice"></label>`:""}
              ${cost?`<div class="mini ocr-r-sum"><span>Сумма</span><b class="num" data-ocr-sum="${i}">${money(num(r.qty)*num(r.cost))}</b></div>`:""}
              ${!ex?`<label class="ocr-ser-chk" title="Требовать сканирование IMEI / серийного номера при приёмке"><input type="checkbox" data-ocr="${i}|trackSerial" ${r.trackSerial?"checked":""}><span>По IMEI/SN</span></label>`
                :`<span class="ocr-ser-static muted">${ex.trackSerial?"По IMEI/SN":"По кол-ву"}</span>`}
            </div>
          </div>`;
        }).join("")}
      </div>

      <div class="acts">
        <button type="button" class="btn" data-act="close">Отмена</button>
        <button type="button" class="btn pri" data-act="ocrApplyGo" id="ocrApplyBtn" ${activeRows.length?"":"disabled"}>Заполнить приёмку (${activeRows.length} поз.)</button>
      </div>`;
  }

  if($("#scrim").hidden)App.openModal(html,{wide:true});
  else{$("#modal").className="modal wide";$("#modal").innerHTML=html}
  bindModalEvents();
}

function refreshReviewTotals(){
  if(!STATE||STATE.step!=="review")return;
  const cost=App.can("cost");
  const active=STATE.rows.filter(r=>r.on);
  const sumQty=active.reduce((s,r)=>s+num(r.qty),0);
  const sumCost=Math.round(active.reduce((s,r)=>s+num(r.qty)*num(r.cost),0)*100)/100;
  const invT=num(STATE.invTotal);
  const diff=invT>0?Math.round(sumCost-invT):0;
  const set=(id,v)=>{const el=$("#"+id);if(el)el.textContent=v};
  set("ocrSumCnt",active.length);
  set("ocrSumQty",sumQty);
  if(cost)set("ocrSumRub",money(sumCost));
  const chk=$("#ocrSumCheck"),bar=$(".ocr-summary-bar");
  if(chk){
    chk.textContent=invT>0
      ?(Math.abs(diff)<1?`Сходится с итогом документа (${money(invT)}) ✓`:`Расхождение с итогом документа (${money(invT)}): ${diff>0?"+":"−"}${money(Math.abs(diff))}`)
      :`Выбрано позиций: ${active.length}`;
  }
  if(bar)bar.className="ocr-summary-bar "+(invT>0&&Math.abs(diff)>=1?"warn":"ok");
  const btn=$("#ocrApplyBtn");
  if(btn){btn.disabled=!active.length;btn.textContent=`Заполнить приёмку (${active.length} поз.)`}
}

function bindModalEvents(){
  const fi=$("#ocrFileInput"),ci=$("#ocrCamInput"),dz=$("#ocrDropZone");
  if(fi)fi.onchange=e=>{if(e.target.files[0])processSelectedFile(e.target.files[0])};
  if(ci)ci.onchange=e=>{if(e.target.files[0])processSelectedFile(e.target.files[0])};
  if(dz){
    dz.addEventListener("dragover",e=>{e.preventDefault();dz.classList.add("drag")});
    dz.addEventListener("dragleave",()=>dz.classList.remove("drag"));
    dz.addEventListener("drop",e=>{
      e.preventDefault();dz.classList.remove("drag");
      const f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];
      if(f)processSelectedFile(f);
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
    const handler=()=>{
      const [idxStr,field]=el.dataset.ocr.split("|");
      const row=STATE.rows[+idxStr];if(!row)return;
      if(field==="on"||field==="trackSerial"){
        row[field]=el.checked;
        const card=el.closest("[data-ocr-row]");
        if(card&&field==="on")card.classList.toggle("off",!row.on);
      }else if(field==="qty"){
        row.qty=Math.max(1,Math.round(num(el.value)||1));
      }else if(field==="cost"){
        row.cost=Math.max(0,num(el.value));
      }else if(field==="salePrice"){
        row.salePrice=el.value===""?"":Math.max(0,num(el.value));
      }else if(field==="name"){
        row.name=el.value;
      }
      const sumEl=document.querySelector(`[data-ocr-sum="${idxStr}"]`);
      if(sumEl)sumEl.textContent=money(num(row.qty)*num(row.cost));
      refreshReviewTotals();
    };
    el.addEventListener(el.type==="checkbox"?"change":"input",handler);
  });
}

/* Глобальная поддержка Ctrl+V скриншота, когда открыто окно распознавания */
document.addEventListener("paste",e=>{
  if($("#scrim").hidden||!STATE||STATE.step!=="upload")return;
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

ACT.ocrTogglePaste=()=>{if(!STATE)return;STATE.pasteOpen=!STATE.pasteOpen;drawModal();setTimeout(()=>{const a=$("#ocrPasteArea");if(a)a.focus()},0)};
ACT.ocrToggleImg=()=>{if(!STATE)return;STATE.showPreview=!STATE.showPreview;drawModal()};
ACT.ocrParseTextGo=()=>{
  const txt=App.val("ocrPasteArea");
  if(!txt)return App.toast("Вставьте текст накладной");
  const parsed=txt.includes("\t")&&txt.split(/\r?\n/).length>=2?App.parseInvoiceText(txt):App.parseInvoiceText(txt);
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
  if(!selected.length)return App.toast("Отметьте хотя бы одну позицию");

  btn.disabled=true;btn.textContent="Заполняем приёмку…";
  try{
    let supId=STATE.supplierId||"";
    if(!supId&&STATE.createSupplier&&STATE.newSupplierName&&App.can("stock")){
      const createdSup=await App.api.insert("suppliers",{name:STATE.newSupplierName.slice(0,120)});
      await App.reload(["suppliers"]);
      supId=createdSup.id;
    }

    // Если среди категорий вообще пусто — подстрахуемся категорией «Товары»
    let fallbackCatId=((S.categories||[]).find(c=>!c.isUsed)||{}).id||null;

    const readyLines=[];
    let createdProducts=0;
    for(const r of selected){
      let prod=r.productId?App.byId("products",r.productId):matchProductInCrm(r);
      if(!prod){
        const inf=inferBrandAndCat(r.name);
        const rowData={
          name:String(r.name).trim(),
          category_id:r.categoryId||inf.categoryId||fallbackCatId||null,
          brand:r.brand||inf.brand||null,
          sku:r.sku||null,
          barcode:r.barcode||null,
          condition:r.condition||"Новый",
          price:num(r.salePrice)>0?num(r.salePrice):0,
          track_serial:!!r.trackSerial,
          on_site:true
        };
        prod=await App.api.insertAndCache("products",rowData);
        createdProducts++;
      }
      readyLines.push({
        productId:prod.id,
        qty:Math.max(1,Math.round(num(r.qty)||1)),
        cost:num(r.cost),
        price:num(r.salePrice)>0?String(Math.round(num(r.salePrice))):"",
        invQty:Math.max(1,Math.round(num(r.qty)||1))
      });
    }

    if(App.rcvApplyInvoice){
      App.rcvApplyInvoice({
        supplierId:supId,
        invoice:STATE.invoiceNo,
        invTotal:STATE.invTotal,
        replace:STATE.mode==="replace",
        lines:readyLines
      });
    }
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
