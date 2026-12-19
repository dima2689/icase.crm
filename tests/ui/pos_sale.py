"""Sale, basket and payment on synthetic fixtures. Only simulated transactions."""
from crm_workflows import setup, os, sync_playwright

def run(browser,w):
    errors=[]
    p=setup(browser,w,'owner',errors,'/?ws=crm&singleShop&openShift#pos')
    if w==320:
        p.set_viewport_size({"width":320,"height":568})
    p.set_default_timeout(4000)
    p.wait_for_selector('#plist')
    assert not p.locator('[data-act=tMenu],.receipt-tools,.sale-drawer').count()
    p.click('[data-act=menu]:visible')
    assert p.is_visible('#rail.open') and not p.is_visible('#scrim')
    assert p.locator('#rail [data-act=tSync]').count()==1
    assert "ремонт" not in p.inner_text(".pos-rail").lower()
    assert p.is_visible("#rail [data-act=tShift]")
    p.click("#rail [data-act=tShift]")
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
        p.click('.mp-tabs [data-id=catalog]')
        assert p.is_visible('#plist.mp-list')
        p.click('.mp-tabs [data-id=catalog]')
        assert p.is_visible('#plist.mp-grid')
        p.click('.mp-tabs [data-id=search]')
        p.click('#plist [data-id=product]')
        p.click('.mp-basket')
        p.wait_for_selector('.mp-line .sale-avatar')
        assert p.is_visible("#pos-panel-cart [data-act=tPark]")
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
    if w>=761:
        p.click('#posPayment [data-act=tDiscount]',timeout=1800)
        p.wait_for_selector('#tDiscount')
        p.click('#tApply')
        p.click('#tPay')
        p.click('#posPayment [data-id=customer]')
        p.wait_for_selector('#posCustQ')
        p.click(".t-options [data-act=tSection]")
        assert p.evaluate('App.pos.cart[0].price===1000')
        p.click('#tPay')
    if w<761:
        def reachable(selector):
            assert p.locator(selector).evaluate("""e=>{
                const r=e.getBoundingClientRect();
                return r.top>=0 && r.bottom<=innerHeight && e.contains(document.elementFromPoint(
                    r.x+r.width/2,r.y+r.height/2));
            }"""),selector
        assert not p.is_visible('#payOk')
        p.click('#mpExact')
        assert p.get_attribute('#mpExact','aria-pressed')=='true'
        assert p.get_attribute('[data-act=payOne][data-id=cash]','aria-pressed')=='false'
        assert p.is_hidden('#payCash') and p.is_enabled('#payOk')
        assert p.input_value('#payGot')=='1000'
        reachable('#payOk')
        p.click('[data-act=payOne][data-id=cash]')
        assert p.is_visible('#payCash') and p.is_disabled('#payOk')
        p.fill('#payGot','1200')
        assert '200' in p.inner_text('#payChange')
        p.click('[data-act=payOne][data-id=card]')
        assert p.is_disabled('#payOk')
        reachable('#externalPaid')
        reachable('#paySplit summary')
        assert p.evaluate("document.querySelector('#paySplit summary').getBoundingClientRect().bottom<=document.querySelector('#posPayment .acts').getBoundingClientRect().top+1")
        reachable('#payOk')
        assert 'Карта' in p.inner_text('#externalLabel')
        assert '1000' in ''.join(p.inner_text('#externalLabel').split())
        p.check('#externalPaid')
        assert p.is_enabled('#payOk')
        p.click('[data-act=payOne][data-id=sbp]')
        assert 'СБП' in p.inner_text('#externalLabel') and 'Карта' not in p.inner_text('#externalLabel')
        assert not p.is_checked('#externalPaid') and p.is_disabled('#payOk')
        reachable('#externalPaid')
        reachable('#paySplit summary')
        assert p.evaluate("document.querySelector('#paySplit summary').getBoundingClientRect().bottom<=document.querySelector('#posPayment .acts').getBoundingClientRect().top+1")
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
    p.keyboard.press("Escape")
    p.click('#tPay')
    p.click('#paySplit summary')
    p.fill('#pay_cash','399,75')
    remainder=p.locator('#paySplit [data-act=payAll][data-id=card]')
    assert remainder.inner_text()=='Остаток'
    remainder.click()
    assert p.input_value('#pay_card')=='600.25'
    assert p.input_value('#pay_cash')=='399,75'
    assert p.is_disabled('#payOk')
    p.fill('#payGot','400')
    p.check('#externalPaid')
    assert p.is_enabled('#payOk')
    assert '0,25' in p.inner_text('#payChange')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    p.keyboard.press("Escape")
    p.evaluate("App.ACT.posCustPick('client');App.ACT.tSection('customer')")
    p.wait_for_selector(".pcc-alerts [data-act=pzOpen]")
    assert not p.locator(".posclient [data-act=openRepair]").count()
    assert "ремонт" not in p.inner_text(".posclient").lower()
    assert not errors,errors
    p.close()
    print(w,'sale OK',flush=True)

def payment_recovery(browser,w):
    errors=[]
    page=setup(browser,w,'seller',errors,'/?ws=crm&singleShop&openShift#pos')
    page.set_default_timeout(5000)
    page.wait_for_function('App.localPos.available()')
    page.evaluate("""() => {
        window.sent=[];
        App.sb.rpc=async(name,args)=>{
            if(name!=='sync_pos_sale')throw Error(name);
            sent.push(args);
            return {error:{code:'23514',message:'Исходная смена закрыта или изменилась. Нужна сверка'}};
        };
        window.refreshed=[];
        App.reload=async cols=>{refreshed.push(...cols);return true};
        App.posCart.posAdd('product');
        App.ACT.posPay('cash');
        const transaction=IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction=function(store,mode,...args){
            if(store==='receipts' && mode==='readwrite'){
                IDBDatabase.prototype.transaction=transaction;
                this.close();
            }
            return transaction.call(this,store,mode,...args);
        };
    }""")
    page.fill('#payGot','500')
    page.click('#payOk')
    page.wait_for_function("sent.length===1")
    page.wait_for_function("refreshed.includes('shifts') && !document.querySelector('#payOk')")
    assert page.evaluate("App.pos.cart.length===1 && sent.length===1 && App.localPos.reconciled([])")
    page.evaluate("""()=>{
        App.localPos.available=()=>false;
        App.api.rpc=async(name,args)=>{
            if(name==='pos_register_result')return args.p_request===sent[1].p_request?'bad60000-0000-4000-8000-000000000201':null;
            sent.push(args);return innerWidth<500?null:'ok';
        };
        App.ACT.posPay('cash');
    }""")
    page.fill('#payGot','500')
    page.click('#payOk')
    page.wait_for_function("document.querySelector('#payOk')?.pendingRequest")
    assert page.evaluate("App.pos.cart.length===1 && sent.length===2")
    page.click('#payOk')
    page.wait_for_function("!App.pos.cart.length")
    assert page.evaluate("sent.length===2")
    assert not errors,errors
    page.close()
    print(w,'payment recovery OK',flush=True)

def tender_changes(browser,w):
    errors=[]
    p=setup(browser,w,'seller',errors,'/?ws=pos&openShift#pos')
    p.set_default_timeout(6000)
    p.wait_for_function('App.localPos.available()')
    p.evaluate("App.posCart.posAdd('product'); App.ACT.posPay('exact')")
    assert p.input_value('#payGot')=='500' and p.is_enabled('#payOk')
    p.click('#paySplit summary')
    p.fill('#pay_cash','100')
    p.click('#paySplit [data-act=payAll][data-id=card]')
    p.check('#externalPaid')
    assert p.input_value('#pay_card')=='400'
    assert p.input_value('#payGot')=='' and p.is_disabled('#payOk'), 'Exact cash leaked into split payment'
    p.fill('#payGot','150')
    assert '50' in p.inner_text('#payChange') and p.is_enabled('#payOk')
    p.keyboard.press('Escape')
    p.evaluate("""()=>{
        const key='icase_pending_sale:'+App.me.id+':'+App.point().id;
        localStorage.setItem(key,'retry:'+App.uuid());
        App.ACT.posPay('cash')
    }""")
    p.fill('#payGot','500')
    p.context.set_offline(True)
    p.wait_for_function("App.localPos.offline()")
    assert p.is_disabled('#payOk') and 'Сохранить на устройстве' not in p.inner_text('#payOk'), 'Offline retry suggested local capture'
    assert 'связь' in p.inner_text('#payLeftL')
    p.context.set_offline(False)
    p.wait_for_function("!document.querySelector('#payOk').disabled")
    assert not errors,errors
    p.close()
    print(w,'tender changes OK',flush=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for w in (390,320,1440):run(b,w)
        for w in (390,1440):payment_recovery(b,w)
        for w in (390,1440):tender_changes(b,w)
        b.close()
