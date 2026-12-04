/* Фото каталога. Отдельно от приватных фото ремонта и данных клиентов. */
"use strict";
(function(){
const MAX=8, MAX_INPUT=12*1024*1024, BUCKET="product-photos";
const TYPES=["image/jpeg","image/png","image/webp"];
const APPLE_TYPES=["image/heic","image/heif"];
const ACCEPT=[...TYPES,...APPLE_TYPES,".heic",".heif"].join(",");
const PHOTO_FALLBACK="Не удалось открыть HEIC/HEIF в этом браузере. Экспортируйте снимок в JPG и выберите его снова.";
const appleType=file=>APPLE_TYPES.includes(file.type)?file.type
  : (!file.type||file.type==="application/octet-stream")&&/\.hei[cf]$/i.test(file.name)
    ? (/\.heif$/i.test(file.name)?"image/heif":"image/heic"):"";
const safe=value=>{try{const u=new URL(value);return (u.protocol==="https:"||(u.protocol==="http:"&&["localhost","127.0.0.1"].includes(u.hostname)))&&!u.username&&!u.password?u.href:""}catch(e){return ""}};
const uuid=()=>{
  if(crypto.randomUUID)return crypto.randomUUID();
  const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  const h=Array.from(b,v=>v.toString(16).padStart(2,"0")).join("");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
};
const stored=p=>Array.isArray(p.photos)?p.photos.filter(x=>typeof x==="string"):[];
function thumb(src, i){return src?`<img src="${App.esc(src)}" alt="Фото товара ${i+1}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:'<span class="product-photo-missing">Фото недоступно</span>'};
App.productPhotoCard=(p, edit)=>{
  const id=edit?"productPhotoEditor":"productPhotoViewer";
  if(p.photos===undefined)return `<section class="product-photos" id="${id}" aria-label="Фото товара"><h3>Фото товара</h3><p class="muted" role="status">Загружаем фото…</p></section>`;
  const list=stored(p);
  if(!edit&&!list.length)return "";
  const initial=`<h3>Фото товара</h3>${list.length?`<ul class="product-photo-list">${list.map((url,i)=>`<li>${thumb(safe(url),i)}<span class="photo-label">${i?"Фото "+(i+1):"Главное"}</span></li>`).join("")}</ul>`:""} `;
  return `<section class="product-photos" id="${id}" aria-label="Фото товара">${initial}</section>`;
};
async function jpeg(file){
  const apple=appleType(file);
  if(!TYPES.includes(file.type)&&!apple)throw new Error("Выберите JPG, PNG, WebP или HEIC/HEIF.");
  const source=apple&&file.type!==apple?file.slice(0,file.size,apple):file;
  if(!file.size||file.size>MAX_INPUT)throw new Error("Размер исходного фото: до 12 МБ.");
  let image, url;
  try{
    if(typeof createImageBitmap==="function"){try{image=await createImageBitmap(source,{imageOrientation:"from-image"})}catch(e){/* fallback for phones */}}
    if(!image){
      url=URL.createObjectURL(source);image=new Image();image.src=url;
      try{await image.decode()}catch(e){throw new Error(apple?PHOTO_FALLBACK:"Не удалось открыть изображение. Выберите другой файл.")}
    }
    const w=image.width,h=image.height;
    if(!w||!h||w*h>36000000)throw new Error("Слишком большое разрешение фото (до 36 Мп).");
    const ratio=Math.min(1,1600/Math.max(w,h)), canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));
    const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.86));
    if(!blob||blob.size>5*1024*1024)throw new Error("Не удалось подготовить фото до 5 МБ.");
    return blob;
  }finally{if(url)URL.revokeObjectURL(url);image?.close?.()}
}
App.loadProductPhotoCard=(p,edit)=>{
  const root=document.getElementById(edit?"productPhotoEditor":"productPhotoViewer");
  if(!root||p.photos!==undefined)return;
  const load=async()=>{
    root.innerHTML='<h3>Фото товара</h3><p class="muted" role="status">Загружаем фото…</p>';
    try{
      const {data,error}=await App.sb.from("products").select("photos").eq("id",p.id).maybeSingle();
      if(error||!data||!Array.isArray(data.photos))throw new Error("Фото недоступны");
      if(!root.isConnected)return;
      const loaded={...p,photos:data.photos};
      if(edit)App.mountProductPhotos(loaded);
      else if(data.photos.length)root.outerHTML=App.productPhotoCard(loaded,false);
      else root.remove();
    }catch(e){
      if(!root.isConnected)return;
      root.innerHTML='<h3>Фото товара</h3><p class="muted" role="status">Не удалось загрузить фото товара.</p><button class="btn sm" type="button">Повторить загрузку фото</button>';
      root.querySelector("button").addEventListener("click",load,{once:true});
    }
  };
  void load();
};
App.mountProductPhotos=p=>{
  const root=document.getElementById("productPhotoEditor");if(!root||!App.can("stock"))return;
  if(p.photos===undefined){App.loadProductPhotoCard(p,true);return}
  let original=stored(p), rows=original.map(url=>({url})), notice="", failed=false, busy=false;
  const files=App.sb?.storage?.from(BUCKET);
  const settings=App.settings?.()||{}, config=settings.siteFields||{};
  const transfer=p.onSite===false?"Товар пока не отмечен для сайта."
    : settings.siteMode==="woocommerce"
      ? config.update?.photos===true?"У связанных карточек WooCommerce включено обновление фото."
        :"Фото существующих карточек WooCommerce не меняются, пока это не включено в «Настройки → Сайт»."
      : config.create?.photos===false?"Передача фото отключена в «Настройки → Сайт»."
      :"Фото попадут в полный каталог CRM, если сайт его использует.";
  const discard=row=>{if(row?.preview)URL.revokeObjectURL(row.preview)};
  const observer=new MutationObserver(()=>{if(!root.isConnected){observer.disconnect();rows.forEach(discard)}});
  if(root.parentElement)observer.observe(document.getElementById("scrim")||document.body,{childList:true,subtree:true});
  const dirty=()=>rows.some(x=>x.blob)||JSON.stringify(rows.map(x=>x.url))!==JSON.stringify(original);
  function render(focus){
    if(!root.isConnected)return;
    const disabled=busy?" disabled":"", full=rows.length>=MAX;
    root.innerHTML=`<h3>Фото для сайта <span class="muted">${rows.length}/${MAX}</span></h3>
      <p class="muted">Первое фото — главное. Загружайте только фото товара: файлы доступны по публичной ссылке.</p><p class="muted">${App.esc(transfer)}</p>
      ${rows.length?`<ul class="product-photo-list">${rows.map((r,i)=>`<li>${thumb(r.preview||safe(r.url),i)}<span class="photo-label">${i?"Фото "+(i+1):"Главное"}</span>
        <div class="photo-actions">${i?`<button type="button" class="btn sm" data-photo="up:${i}" aria-label="Переместить фото ${i+1} раньше"${disabled}>↑</button>`:""}
        ${i<rows.length-1?`<button type="button" class="btn sm" data-photo="down:${i}" aria-label="Переместить фото ${i+1} позже"${disabled}>↓</button>`:""}
        <button type="button" class="btn sm ghost danger" data-photo="remove:${i}" aria-label="Убрать фото ${i+1}"${disabled}>×</button></div></li>`).join("")}</ul>`:'<p class="muted">У товара ещё нет фото.</p>'}
      <div class="photo-tools"><input type="file" data-photo-input="files" accept="${ACCEPT}" multiple hidden><input type="file" data-photo-input="camera" accept="${ACCEPT}" capture="environment" hidden>
        <button type="button" class="btn" data-photo="files"${full||busy?" disabled":""}>Выбрать файлы</button><button type="button" class="btn" data-photo="camera"${full||busy?" disabled":""}>Снять фото</button>
        <button type="button" class="btn pri" data-photo="save"${!dirty()||busy?" disabled":""}>${busy?"Подожди…":"Сохранить фото"}</button></div>
      <div role="status" class="${failed?"bad":""}">${App.esc(notice)}</div>`;
    if(focus)root.querySelector(`[data-photo="${focus}"]:not(:disabled)`)?.focus({preventScroll:true});
  }
  function report(message,error=false,focus){notice=message;failed=error;render(focus)}
  root.addEventListener("change",async e=>{
    if(!e.target.matches("[data-photo-input]")||busy)return;
    const selected=[...e.target.files];e.target.value="";if(!selected.length)return;
    busy=true;report("Готовлю предпросмотр…");let added=0, reasons=[];
    for(const f of selected){
      if(rows.length>=MAX){reasons.push("Можно сохранить до 8 фото.");break}
      try{const blob=await jpeg(f);if(!root.isConnected)break;rows.push({blob,preview:URL.createObjectURL(blob)});added++}
      catch(error){reasons.push(error?.message||"Не удалось прочитать изображение.")}
    }
    busy=false;report([added?"Добавлено к предпросмотру: "+added+".":"",...new Set(reasons)].filter(Boolean).join(" "),!!reasons.length,added?"save":null);
  });
  root.addEventListener("click",async e=>{
    const button=e.target.closest("[data-photo]");if(!button||busy)return;
    const [act,n]=button.dataset.photo.split(":"), i=Number(n);
    if(act==="files"||act==="camera"){root.querySelector(`[data-photo-input="${act}"]`).click();return}
    if(act==="remove"&&rows[i]){discard(rows.splice(i,1)[0]);report("Фото будет убрано из карточки после сохранения.",false,"files");return}
    const next=act==="up"?i-1:act==="down"?i+1:NaN;
    if(rows[i]&&rows[next]){[rows[i],rows[next]]=[rows[next],rows[i]];report(next===0?"Выбрано главное фото.":"Порядок фото изменён.",false,`remove:${next}`);return}
    if(act!=="save"||!dirty())return;
    if(!files)return report("Хранилище фото пока недоступно.",true);
    if(rows.length>MAX)return report("Оставьте не больше 8 фото.",true);
    busy=true;report("Сохраняю фото…");let saved=false;
    try{
      for(const row of rows){
        if(!row.blob||row.url)continue;
        row.path??=p.id+"/"+uuid()+".jpg";
        const result=await files.upload(row.path,row.blob,{contentType:"image/jpeg",cacheControl:"31536000",upsert:false});
        if(result.error&&!["409","Duplicate"].includes(String(result.error.statusCode??result.error.error)))throw result.error;
        row.url=files.getPublicUrl(row.path).data.publicUrl;
      }
      const urls=rows.map(x=>x.url);
      const {data,error}=await App.sb.rpc("site_set_product_photos",{p_id:p.id,p_previous:original,p_photos:urls});if(error)throw error;
      if(data!=="saved")throw new Error("Фото уже изменили в другой вкладке. Откройте карточку заново.");
      rows.forEach(discard);original=p.photos=urls; rows=urls.map(url=>({url}));saved=true;
      App.refresh?.("products");
    }catch(error){report(error?.message||"Не удалось сохранить фото. Попробуйте ещё раз.",true)}
    finally{busy=false;if(saved)report("Фото сохранены в CRM. Передача на сайт зависит от настроек обмена.",false,"files");else render("save")}
  });
  render();
};
})();
