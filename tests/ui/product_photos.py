"""Synthetic browser smoke for catalogue photo selection and save. No website requests."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

ROOT=Path(__file__).resolve().parents[2]
ORIGIN="http://127.0.0.1:17823"
PRODUCT="11111111-1111-4111-8111-111111111111"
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

def exercise(page):
    page.route("**/*",serve)
    page.goto(ORIGIN+"/")
    page.add_script_tag(content=INIT)
    page.add_script_tag(path=ROOT/"js/site-product-photos.js")
    page.evaluate("document.getElementById('scrim').innerHTML=App.productPhotoCard(product,true); App.mountProductPhotos(product)")
    panel=page.locator("#productPhotoEditor")
    expect(panel.get_by_role("button",name="Сохранить фото")).to_be_disabled()
    inp=panel.locator('[data-photo-input="files"]')
    inp.set_input_files({"name":"bad.svg","mimeType":"image/svg+xml","buffer":b"<svg/>"})
    expect(panel.get_by_role("status")).to_contain_text("Выберите JPG, PNG или WebP")
    assert page.evaluate("calls.length")==0
    pngs=page.evaluate("""() => ['#c5dacf','#6e806d'].map(color=>{
        const c=document.createElement('canvas');c.width=128;c.height=64;
        const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,128,64);
        return c.toDataURL('image/png').split(',')[1];
    })""")
    import base64
    inp.set_input_files([{"name":f"test{i}.png","mimeType":"image/png","buffer":base64.b64decode(b)} for i,b in enumerate(pngs)])
    expect(panel.locator(".product-photo-list li")).to_have_count(2)
    assert page.evaluate("calls.length")==0 # preview does not publish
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
            exercise(page)
            assert not errors,errors
            page.close()
            print(f"{width}px product photos: OK")
        browser.close()
