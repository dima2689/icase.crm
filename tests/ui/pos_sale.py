"""Sale, basket and payment on synthetic fixtures. No posting."""
from crm_workflows import setup, os, sync_playwright

def run(browser,w):
    errors=[]
    p=setup(browser,w,'owner',errors,'/?ws=crm&singleShop&openShift#pos')
    if w==320:
        p.set_viewport_size({"width":320,"height":568})
    p.set_default_timeout(4000)
    p.wait_for_selector('#plist')
    p.click("[data-act=tMenu]")
    assert "ремонт" not in p.inner_text(".t-menu").lower()
    assert p.is_visible(".t-menu [data-act=tShift]")
    p.click(".t-menu [data-act=tShift]")
    p.click("[data-act=xReport]")
    p.wait_for_selector(".srep")
    assert p.evaluate("App.shiftTotals(App.openShift()).repairs===0.1")
    for selector in (".srep","#copytext"):
        report=p.text_content(selector)
        assert "ремонт" not in report.lower()
        assert "Оплаты и предоплаты за услуги" in report
    p.keyboard.press("Escape")
    if w<761:
        assert p.locator('.mp-bar .sale-title').inner_text()=='Продажа'
        assert 'Итого' in p.inner_text('#pos-step-cart')
        p.click('.mp-tabs [data-id=search]')
        p.click('#plist [data-id=product]')
        p.click('.mp-basket')
        p.wait_for_selector('.mp-line .sale-avatar')
        p.click(".receipt-tools summary")
        assert p.is_visible(".receipt-tools [data-act=tPark]")
        p.click(".receipt-tools summary")
    else:
        assert p.locator('#pos-panel-cart').bounding_box()['width']>p.locator('#pos-panel-catalog').bounding_box()['width']
        p.click('#plist [data-id=product]')
        for mode in ('folders','grid','all'):
            p.click(f'.sale-modes [data-id="{mode}"]')
            assert p.input_value('#tMode') == mode
            assert p.is_visible('#pos-panel-cart [data-act=tEdit]')
            assert p.evaluate('App.pos.cart.length===1')
    p.click('[data-act=tEdit]')
    assert p.is_disabled('#tPlus')  # one of two units is held by a preorder
    p.fill('#tPrice','1000')
    p.click('#tApply')
    p.wait_for_function('App.pos.cart[0].price===1000')
    p.click('#tPay')
    p.wait_for_selector('#posPayment')
    assert p.get_attribute('#payOk','data-total')=='100000'
    if w<761:
        def reachable(selector):
            assert p.locator(selector).evaluate("""e=>{
                const r=e.getBoundingClientRect();
                return r.top>=0 && r.bottom<=innerHeight && e.contains(document.elementFromPoint(
                    r.x+r.width/2,r.y+r.height/2));
            }"""),selector
        p.click('[data-act=payOne][data-id=card]')
        assert p.is_disabled('#payOk')
        reachable('#externalPaid')
        reachable('#payOk')
        assert 'Карта' in p.inner_text('#externalLabel')
        assert '1000' in ''.join(p.inner_text('#externalLabel').split())
        p.check('#externalPaid')
        assert p.is_enabled('#payOk')
        p.click('[data-act=payOne][data-id=sbp]')
        assert 'СБП' in p.inner_text('#externalLabel') and 'Карта' not in p.inner_text('#externalLabel')
        assert not p.is_checked('#externalPaid') and p.is_disabled('#payOk')
        reachable('#externalPaid')
        reachable('#payOk')
        p.click('#paySplit summary')
        p.fill('#pay_sbp','0')
        p.fill('#pay_cash','400')
        p.fill('#pay_card','600')
        p.fill('#payGot','500')
        assert '100' in p.inner_text('#payChange')
        assert ''.join(p.inner_text('#externalAmounts').split())=='Карта·600₽'
        assert p.is_disabled('#payOk')
        p.check('#externalPaid')
        assert p.is_enabled('#payOk')
        reachable('#payOk')
        for amount in ('601','600'):
            p.fill('#pay_card',amount)
            assert p.is_disabled('#payOk') and not p.is_checked('#externalPaid')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    p.keyboard.press("Escape")
    p.evaluate("App.ACT.posCustPick('client');App.ACT.tSection('customer')")
    p.wait_for_selector(".pcc-alerts [data-act=pzOpen]")
    assert not p.locator(".posclient [data-act=openRepair]").count()
    assert "ремонт" not in p.inner_text(".posclient").lower()
    assert not errors,errors
    p.close()
    print(w,'sale OK',flush=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for w in (390,320,1440):run(b,w)
        b.close()
