"""Synthetic browser smoke for catalogue photo selection and save. No website requests."""
import base64
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

ROOT=Path(__file__).resolve().parents[2]
ORIGIN="http://127.0.0.1:17823"
PRODUCT="11111111-1111-4111-8111-111111111111"
# Original synthetic 32×48 HEIC (libheif; no customer photo).
HEIC=base64.b64decode(
    "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAWltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAA"
    "AAAAAAAAAAAAAA5waXRtAAAAAAABAAAAImlsb2MAAAAAREAAAQABAAAAAAGNAAEAAAAAAAAAgQAAACNpaW5mAAAA"
    "AAABAAAAFWluZmUCAAAAAAEAAGh2YzEAAAAA6WlwcnAAAADKaXBjbwAAAHZodmNDAQNwAAAAAAAAAAAAHvAA/P34"
    "+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5"
    "uAhoMCAAAAMAIAAAAwAhYgABAAZEAcFzwIkAAAAUaXNwZQAAAAAAAABAAAAAQAAAAChjbGFwAAAAIAAAAAEAAAAw"
    "AAAAAf///+AAAAAC////8AAAAAIAAAAQcGl4aQAAAAADCAgIAAAAF2lwbWEAAAAAAAAAAQABBIECBIMAAACJbWRh"
    "dAAAAH0oAa8fgGz4KqypAq6kHlYEzoCKlkipwc7DMJxt6lUCScQP//91zZBlvHWMeUhClCclykzZxEvmqnxJx5om"
    "4fudiWC62XjGOqjp5IY+RZ2xDBDZRUZJ4roHly9sriJ4B/dfEyuv0mERCtLT2Q69L+QFHfiMucYHNVCWZxhLPA=="
)
INIT=r"""
window.calls=[];
window.previous=[];
const storage={
    async upload(path,blob,opts){calls.push({path,type:blob.type,size:blob.size,opts});return {error:null}},
    getPublicUrl(path){return {data:{publicUrl:'https://api.photo.test/storage/v1/object/public/product-photos/'+path}}}
};
const App=window.App={can:()=>true,esc:x=>String(x).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    sb:{storage:{from:()=>storage},async rpc(name,p){calls.push({name,p});return {data:window.conflict?'conflict':'saved',error:null}}},
    refresh(){},};
window.product={id:'11111111-1111-4111-8111-111111111111',photos:[]};
"""
LAYOUT='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><main id="scrim"></main>'

def serve(route):
    path=route.request.url
    if path == ORIGIN+"/": return route.fulfill(body=LAYOUT,content_type="text/html; charset=utf-8")
    if path == ORIGIN+"/styles.css": return route.fulfill(path=ROOT/"styles.css",content_type="text/css")
    return route.abort()

def exercise(page, width):
    page.route("**/*",serve)
    page.goto(ORIGIN+"/")
    page.add_script_tag(content=INIT)
    page.add_script_tag(path=ROOT/"js/site-product-photos.js")
    page.evaluate("document.getElementById('scrim').innerHTML=App.productPhotoCard(product,true); App.mountProductPhotos(product)")
    panel=page.locator("#productPhotoEditor")
    expect(panel.get_by_role("button",name="Сохранить фото")).to_be_disabled()
    inp=panel.locator('[data-photo-input="files"]')
    inp.set_input_files({"name":"bad.svg","mimeType":"image/svg+xml","buffer":b"<svg/>"})
    expect(panel.get_by_role("status")).to_contain_text("Выберите JPG, PNG, WebP или HEIC/HEIF")
    for kind in ("camera","files"):
        expect(panel.locator(f'[data-photo-input="{kind}"]')).to_have_attribute("accept",
            "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif")
    camera=panel.locator('[data-photo-input="camera"]')
    expect(camera).to_have_attribute("capture","environment")
    camera.set_input_files({"name":"broken.HEIF","mimeType":"application/octet-stream","buffer":b"not an image"})
    expect(panel.get_by_role("status")).to_contain_text("Экспортируйте снимок в JPG")
    assert page.evaluate("calls.length")==0
    # Actual HEIC: either decode and preserve portrait geometry or provide
    # the explicit JPG fallback. Chromium does not emulate an iPhone picker.
    inp.set_input_files({"name":"stock.HEIC","mimeType":"image/heic","buffer":HEIC})
    expect(panel.get_by_role("status")).to_have_text(
        re.compile(r"Добавлено к предпросмотру: 1|Экспортируйте снимок в JPG"))
    preview=panel.locator(".product-photo-list img")
    print(f"{width}px HEIC: "+("native decode" if preview.count() else "JPG fallback"))
    if preview.count():
        page.wait_for_function("document.querySelector('#productPhotoEditor img')?.naturalHeight>0")
        assert preview.evaluate("img=>[img.naturalWidth,img.naturalHeight]")==[32,48]
        panel.get_by_role("button",name="Сохранить фото").click()
        expect(panel.get_by_role("status")).to_contain_text("Фото сохранены в CRM")
        assert page.evaluate("calls[0].type")=="image/jpeg"
        page.evaluate("calls=[]; product.photos=[]; document.getElementById('scrim').innerHTML=App.productPhotoCard(product,true); App.mountProductPhotos(product)")
    expect(panel.locator(".product-photo-list img")).to_have_count(0)
    assert page.evaluate("calls.length")==0
    pngs=page.evaluate("""() => ['#718678','#7886a0'].map((color,index)=>{
        const c=document.createElement('canvas');c.width=256;c.height=176;
        const x=c.getContext('2d');x.fillStyle=index?'#e1e6ef':'#e4e9e3';x.fillRect(0,0,c.width,c.height);
        x.save();x.translate(128,88);x.rotate(index ? 0.20 : -0.20);
        x.shadowColor='#18201e45';x.shadowBlur=14;x.shadowOffsetY=6;
        x.beginPath();x.roundRect(-38,-67,76,134,12);x.fillStyle=color;x.fill();
        x.shadowColor='transparent';x.fillStyle='#28302f';
        x.beginPath();x.roundRect(-28,-58,30,30,7);x.fill();
        for(const [a,b] of [[-21,-50],[-7,-50],[-21,-36]]){
            x.beginPath();x.arc(a,b,4,0,Math.PI*2);x.fillStyle='#cdd3d5';x.fill();
        }
        x.restore();
        return c.toDataURL('image/png').split(',')[1];
    })""")
    inp.set_input_files([{"name":f"test{i}.png","mimeType":"image/png","buffer":base64.b64decode(b)} for i,b in enumerate(pngs)])
    expect(panel.locator(".product-photo-list li")).to_have_count(2)
    assert page.evaluate("calls.length")==0 # preview does not publish
    if output := os.getenv("SITE_VISUAL_OUTPUT"):
        Path(output).mkdir(parents=True, exist_ok=True)
        page.wait_for_function("[...document.querySelectorAll('#productPhotoEditor img')].every(i => i.complete && i.naturalWidth > 0)")
        panel.screenshot(path=Path(output) / f"product-photos-{width}.png", animations="disabled")
    first=panel.locator("img").first.get_attribute("src")
    panel.get_by_role("button",name="Переместить фото 2 раньше").click()
    assert panel.locator("img").last.get_attribute("src")==first
    panel.get_by_role("button",name="Убрать фото 2").click()
    expect(panel.locator(".product-photo-list li")).to_have_count(1)
    panel.get_by_role("button",name="Сохранить фото").click()
    expect(panel.get_by_role("status")).to_contain_text("Фото сохранены в CRM")
    calls=page.evaluate("calls")
    assert len(calls)==2 and calls[0]["path"].startswith(PRODUCT+"/"),calls
    assert calls[0]["type"]=="image/jpeg" and calls[0]["opts"]["upsert"] is False,calls
    assert calls[1]["name"]=="site_set_product_photos" and calls[1]["p"]["p_previous"]==[],calls
    assert calls[1]["p"]["p_photos"]==page.evaluate("product.photos"),calls
    page.evaluate("window.conflict=true")
    panel.get_by_role("button",name="Убрать фото 1").click()
    panel.get_by_role("button",name="Сохранить фото").click()
    expect(panel.get_by_role("status")).to_contain_text("Фото уже изменили")
    assert page.evaluate("product.photos.length")==1
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN"))
        for width in (360,768,1440):
            page=browser.new_page(viewport={"width":width,"height":920},service_workers="block")
            errors=[]
            page.on("pageerror",lambda e: errors.append(str(e)))
            exercise(page,width)
            assert not errors,errors
            page.close()
            print(f"{width}px product photos: OK")
        browser.close()
