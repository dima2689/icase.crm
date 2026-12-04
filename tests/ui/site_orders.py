"""Synthetic order inbox fixture. Requests do not reach a shop or payments."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

ROOT=Path(__file__).resolve().parents[2]
ORIGIN="http://127.0.0.1:17829"
HTML='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><main id="view"></main><section id="fixtureModal" role="dialog" hidden></section>'
INIT=r"""
const App=window.App={S:{siteorders:[
 {id:"new",wooId:821,num:"С-821",name:"Тестовый покупатель",phone:"9000000721",status:"new",paid:false,total:1290,createdAt:"2026-12-03T10:00:00Z",items:[{name:"Чехол",sku:"QA001",qty:1,price:1290,productId:"fixture-product",from:[{wh:"fixture-reserve",qty:1}]}]},
 {id:"review",wooId:822,num:"С-822",name:"Второй тест",phone:"9000000700",status:"confirmed",paid:true,total:490,createdAt:"2026-12-03T11:00:00Z",problems:"Нет свободного остатка",items:[]},
 {id:"done",wooId:823,num:"С-823",name:"Завершённый тест",status:"done",paid:true,total:400,createdAt:"2026-12-03T09:00:00Z",items:[]},
],products:[{id:"fixture-product"}]}, $:q=>document.querySelector(q), esc:x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),num:Number,
 money:x=>x+" ₽",ico:()=>"",dtt:()=>"3 декабря, 12:00",sortDesc:v=>[...v].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),
 ACT:{},VIEWS:{},TITLES:{},ui:{view:"orders"},ordersEnabled:false,manager:true,can:key=>key==="sale"||(key==="settings"&&App.manager),
 settings:()=>({siteOrders:App.ordersEnabled}),
 catName:()=>"Аксессуары", whName:()=>"Резерв сайта",
 byId:(kind,id)=>App.S[kind]?.find(row=>row.id===id), head:s=>"<h2>"+s+"</h2>",
 closeModal:()=>document.querySelector("#fixtureModal").hidden=true,
 openModal:()=>document.querySelector("#fixtureModal").hidden=false,
 redrawModal:html=>document.querySelector("#fixtureModal").innerHTML=html,
 api:{reloadSiteOrders:async()=>{if(App.failReload) throw Error("synthetic transport error");App.S.siteorders.push({id:"fresh",wooId:824,num:"С-824",name:"Новый с сайта",status:"new",paid:false,total:300,createdAt:"2026-12-03T12:00:00Z",items:[]});return true;}},
 render(){const root=document.getElementById("view");root.innerHTML=App.VIEWS.orders.render();},
};
document.addEventListener("click",e=>{const b=e.target.closest("[data-act]");if(b)App.ACT[b.dataset.act]?.(b.dataset.id,b)});
document.addEventListener("input",e=>{if(e.target.id==="soQ"){App.ui.soQ=e.target.value;App.render()}});
"""

def serve(route):
    url=route.request.url
    if url==ORIGIN+"/": return route.fulfill(body=HTML,content_type="text/html; charset=utf-8")
    if url==ORIGIN+"/styles.css": return route.fulfill(path=ROOT/"styles.css",content_type="text/css")
    return route.abort()

def check(page, width):
    page.route("**/*",serve)
    page.goto(ORIGIN+"/")
    page.add_script_tag(content=INIT)
    page.add_script_tag(path=ROOT/"js/site.js")
    page.evaluate("App.render()")
    expect(page.get_by_text("Приём заказов выключен.",exact=True)).to_be_visible()
    expect(page.get_by_role("button",name="Настроить приём")).to_be_visible()
    page.evaluate("App.manager=false; App.ordersEnabled=true; App.render()")
    expect(page.get_by_role("button",name="Настроить приём")).to_have_count(0)
    expect(page.get_by_text("Включён",exact=True)).to_be_visible()
    expect(page.get_by_text("Оплата не подтверждена",exact=True)).to_be_visible()
    if output := os.getenv("SITE_VISUAL_OUTPUT"):
        Path(output).mkdir(parents=True, exist_ok=True)
        page.locator("#view").screenshot(path=Path(output) / f"orders-{width}.png", animations="disabled")
    page.get_by_role("button",name="Требуют проверки").click()
    expect(page.locator(".sorow")).to_have_count(1)
    expect(page.locator(".sorow")).to_contain_text("С-822")
    page.get_by_role("button",name="Все").click()
    page.get_by_role("searchbox",name="Поиск заказа").fill("QA001")
    expect(page.locator(".sorow")).to_have_count(1)
    expect(page.locator(".sorow")).to_contain_text("С-821")
    page.get_by_role("searchbox",name="Поиск заказа").fill("8 (900) 000-07-21")
    expect(page.locator(".sorow")).to_have_count(1)
    expect(page.locator(".sorow")).to_contain_text("С-821")
    page.get_by_role("searchbox",name="Поиск заказа").fill("99999")
    expect(page.get_by_text("По этим фильтрам заказов нет.")).to_be_visible()
    page.evaluate("App.ui.soQ=''; App.failReload=true; App.render()")
    page.get_by_role("button",name="Обновить",exact=True).click()
    expect(page.get_by_role("alert")).to_contain_text("Не удалось обновить список")
    expect(page.locator(".sorow")).to_have_count(3)
    page.evaluate("App.failReload=false")
    page.get_by_role("button",name="Обновить",exact=True).click()
    expect(page.get_by_role("status")).to_contain_text("Список обновлён")
    expect(page.locator(".sorow").first).to_contain_text("С-824")
    stamp=page.evaluate("App.ui.soUpdated")
    assert stamp
    page.evaluate("App.failReload=true")
    page.get_by_role("button",name="Обновить",exact=True).click()
    expect(page.get_by_role("alert")).to_contain_text("Не удалось обновить список")
    assert page.evaluate("App.ui.soUpdated")==stamp
    expect(page.locator(".sorow").first).to_contain_text("С-824")
    page.evaluate("App.S.siteorders.find(o=>o.id==='new').wooReview=true; App.render()")
    page.get_by_role("button",name="Требуют проверки").click()
    expect(page.locator(".sorow")).to_have_count(2)
    page.get_by_role("button",name="С-821",exact=False).click()
    modal=page.get_by_role("dialog")
    expect(modal.get_by_role("alert")).to_contain_text("Ниже прежний состав")
    expect(modal.locator(".whr-p")).to_have_text("1290 ₽")
    expect(modal.locator(".whr-main")).to_contain_text("Резерв сайта")
    expect(modal.get_by_role("button",name="Провести продажу")).to_have_count(0)
    expect(modal.get_by_role("button",name="Подтвердить")).to_have_count(0)
    expect(modal.get_by_role("button",name="Отменить заказ")).to_be_visible()
    if output := os.getenv("SITE_VISUAL_OUTPUT"):
        modal.screenshot(path=Path(output) / f"order-amendment-{width}.png", animations="disabled")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")

if __name__=="__main__":
    with sync_playwright() as browser_test:
        browser=browser_test.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN"))
        for width in (360,768,1440):
            page=browser.new_page(viewport={"width":width,"height":900},service_workers="block")
            check(page,width)
            page.close()
            print(f"{width}px site orders: OK")
        browser.close()
