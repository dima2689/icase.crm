/* iCase CRM · Сжатие фотографий на клиенте перед отправкой на сервер (Compressor.js) */
"use strict";
(function(){
const g=typeof globalThis!=="undefined"?globalThis:window;

const DEFAULT_OPTIONS={
  maxWidth:1600,
  maxHeight:1600,
  quality:0.78,
  mimeType:"image/jpeg"
};

function toNamedFile(blobOrFile,originalFile,mimeType="image/jpeg"){
  if(!blobOrFile)return originalFile;
  if(typeof File!=="undefined"&&blobOrFile instanceof File)return blobOrFile;
  if(typeof File!=="undefined"&&typeof Blob!=="undefined"&&blobOrFile instanceof Blob){
    const baseName=String(originalFile?.name||"photo").replace(/\.[a-z0-9]+$/i,"")||"photo";
    const ext=mimeType==="image/png"?".png":mimeType==="image/webp"?".webp":".jpg";
    try{
      return new File([blobOrFile],baseName+ext,{
        type:blobOrFile.type||mimeType,
        lastModified:Date.now()
      });
    }catch{
      return blobOrFile;
    }
  }
  return blobOrFile;
}

/**
 * Сжимает изображение на клиенте до загрузки в Supabase Storage / сервер.
 * При любой ошибке или неподдерживаемом формате безопасно возвращает исходный файл.
 */
async function compressImage(file,overrides={}){
  if(!file||typeof file!=="object")return file;
  const type=String(file.type||"").toLowerCase();
  if(!type.startsWith("image/")||type==="image/svg+xml"||type==="image/gif")return file;
  if(file._icaseCompressed)return file;

  const CompressorCtor=g.Compressor;
  const cfg={...DEFAULT_OPTIONS,...overrides};

  if(typeof CompressorCtor!=="function"){
    return file;
  }

  return new Promise(resolve=>{
    try{
      new CompressorCtor(file,{
        maxWidth:cfg.maxWidth,
        maxHeight:cfg.maxHeight,
        quality:cfg.quality,
        mimeType:cfg.mimeType,
        checkOrientation:true,
        success(result){
          const out=toNamedFile(result,file,cfg.mimeType);
          try{Object.defineProperty(out,"_icaseCompressed",{value:true,enumerable:false})}catch{}
          resolve(out);
        },
        error(err){
          console.warn("[image-compress] fallback to original file:",err?.message||err);
          resolve(file);
        }
      });
    }catch(err){
      console.warn("[image-compress] fallback to original file:",err?.message||err);
      resolve(file);
    }
  });
}

async function compressImages(files,overrides={}){
  const list=Array.from(files||[]);
  const out=[];
  for(const f of list){
    out.push(await compressImage(f,overrides));
  }
  return out;
}

const api={
  DEFAULT_OPTIONS,
  compressImage,
  compressImages
};

g.PosImageCompress=api;
if(g.App){
  g.App.imageCompress=api;
  g.App.compressImage=compressImage;
}
})();
