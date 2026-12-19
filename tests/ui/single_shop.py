"""One menu and three inventory buckets. Local fixture only, no remote writes."""
from crm_workflows import setup, os, sync_playwright


def check(browser, width):
    errors = []
    p = setup(browser, width, 'owner', errors, '/?ws=crm&singleShop&openShift#docs')
    p.wait_for_selector('.shop-overview')
    p.evaluate("""async()=>{
      fixture.service_holds=[{product_id:"part",qty:2}];
      fixture.warehouses.push({id:"web",name:"Сайт",kind:"Резерв",is_active:true});
      fixture.products.push({id:"part",name:"Дисплей",price:1250});
      fixture.stock.push({product_id:"part",warehouse_id:"svc",qty:3},
                         {product_id:"product",warehouse_id:"web",qty:1});
      await App.reload(["warehouses","products","repairs"]);
    }""")
    p.wait_for_function("document.querySelectorAll('.shop-totals strong')[1]?.textContent==='4 шт.'")
    assert p.locator('.shop-totals strong').all_text_contents() == ['6 шт.', '4 шт.', '2 шт.']
    p.click('.shop-breakdown summary')
    for hold in ('Сайт · 1', 'Предзаказы · 1', 'Ремонт · 2'):
        assert hold in p.inner_text('.shop-breakdown')
    assert p.locator('.wsswitch,#docWh,[data-act=shipments],[data-act=whForm]').count() == 0
    p.click('[data-act=shopZone][data-id=svc]')
    assert 'Свободно 1 из 3' in p.inner_text('.whlist')
    p.click('[data-act=shopZone][data-id=web]')
    assert p.locator('#view [data-act=whDoc]').count() == 0
    for v in ['pos', 'repairs', 'docs', 'orders']:
        if width < 761:
            p.click('[data-act=menu]:visible')
        else:
            p.mouse.move(4, 80)
        p.click(f'#navlist a[href="#{v}"]')
        p.wait_for_function('v=>App.ui.view===v', arg=v)
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    p.evaluate("App.changeWorkspace('service','stock')")
    p.wait_for_function("App.ws==='service' && App.ui.view==='stock'")
    assert p.locator('#view').get_by_text('Дисплей', exact=True).count()>0
    assert not errors, errors
    p.close()
    print(width, 'single shop OK', flush=True)


def roles(browser):
    for role, view in [('seller', 'pos'), ('master', 'repairs')]:
        errors = []
        p = setup(browser, 390, role, errors, '/?singleShop&openShift#' + view)
        p.wait_for_selector('#navlist a[href="#' + view + '"]', state='attached')
        assert p.locator('#navlist a[href="#settings"],.wsswitch').count() == 0
        assert p.evaluate("App.singleShop()")
        if role == 'master':
            assert p.evaluate("App.menuWorkspace('stock')") == 'service'
            assert p.inner_text('#navlist a[href="#stock"]') == 'Запчасти'
        assert not errors, errors
        print(role, 'menu OK', flush=True)
        p.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width in [390, 1440, 320]:
            check(browser, width)
        roles(browser)
        browser.close()
