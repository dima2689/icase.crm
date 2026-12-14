"""Dedicated cash register. Only synthetic data and stubbed writes."""
from crm_workflows import os, setup, sync_playwright


def exercise(page, width, role):
    if width==810:
        page.set_viewport_size({'width':810,'height':390})
    if width==320:
        page.set_viewport_size({'width':320,'height':568})
    page.locator('[data-act=tMode][data-id=all]').click()
    page.wait_for_selector('#plist .t-product')
    assert not page.locator('#pos-panel-catalog [data-act=pinSetup]').count()
    product = page.locator('#plist .t-product').first
    assert product.bounding_box()['height'] <= 56
    assert product.locator('.t-name').evaluate('e=>parseFloat(getComputedStyle(e).fontSize)<=13')
    assert product.locator('b').first.evaluate('e=>parseFloat(getComputedStyle(e).fontSize)<=14')
    assert page.locator('#plist [data-act=tStar]').first.bounding_box()['height'] >= 44
    page.locator('[data-act=tMenu]').click()
    page.locator('[data-act=tSync]').click()
    page.wait_for_selector('#modal #syncCache')
    if page.evaluate('!!crypto.subtle'):
        page.wait_for_selector('#modal [data-act=pinSetup]')
    page.keyboard.press('Escape')
    page.locator('#posQ').fill('100101')
    page.locator('#posPick [data-pick]').first.click()
    page.wait_for_function('App.pos.cart.length===1')
    page.evaluate("""() => {
        window.writes=[];
        App.localPos.available=()=>false;
        App.api.rpc=async (name,args)=>{
            if(name==='pos_register_result'){
                if(args.p_request!==writes[0].args.p_request)throw Error('Другая операция');
                return window.committed||null;
            }
            writes.push({name,args});
            if(writes.length===1)throw Error('Ответ потерян');
            return 'ok';
        };
        App.api.insert=async name=>{writes.push({name});return {}};
        App.api.audit=App.reload=async()=>{};
    }""")
    if page.locator('#pos-step-cart').is_visible():
        page.locator('#pos-step-cart').click()
    page.locator('#tPay').click()
    page.locator('[data-act=tTender][data-id=noncash]').click()
    submit=page.locator('#payOk')
    assert not page.locator('#payCash').is_visible()
    assert page.locator('#modal').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    assert submit.is_disabled(), 'Unconfirmed online card payment'
    page.locator('#externalPaid').check()
    assert submit.is_enabled()
    page.locator('[data-act=payOne][data-id=sbp]').click()
    assert submit.is_disabled() and not page.locator('#externalPaid').is_checked()
    page.locator('#externalPaid').check()
    page.evaluate("App.pos.phone='9000000000'")
    submit.click()
    assert not page.evaluate('writes') and not submit.is_visible()
    page.evaluate("App.ACT.posPay('cash')")
    page.locator('#payGot').fill('500')
    page.evaluate("App.S.customers[0].id='reassigned'")
    submit.click()
    assert not page.evaluate('writes') and not submit.is_visible(), 'Customer changed under payment dialog'
    page.evaluate("App.pos.phone='';App.ACT.posPay('cash')")
    page.locator('#payGot').fill('500')
    page.evaluate("App.S.products[0].stock.wh=0")
    submit.click()
    assert not page.evaluate('writes')
    page.evaluate("App.closeModal();App.S.products[0].stock.wh=2;App.ACT.posPay('cash')")
    page.locator('#payGot').fill('500')
    submit.click()
    submit.click()
    calls=page.evaluate('writes')
    assert len(calls)==2 and calls[0]==calls[1]
    assert calls[0]['args']['p_request'] and calls[0]['args']['p_shift']=='shift'
    page.evaluate("""() => {
        writes=[];
        App.posCart.posAdd('product');
        App.ACT.posPay('cash');
    }""")
    page.locator('#payGot').fill('500')
    submit.click()
    page.evaluate("window.committed='sale';App.S.products[0].stock.wh=0")
    submit.click()
    assert page.evaluate('writes.length===1 && !App.pos.cart.length')
    page.evaluate("writes=[];window.committed=null;App.ACT.posCustom()")
    page.locator('#pcName').fill('Работа')
    page.locator('#pcPrice').fill('0.30')
    page.locator('#pcQty').fill('')
    page.locator('[data-act=pcAdd]').click()
    assert page.evaluate('App.pos.cart.length===0')
    page.locator('#pcQty').fill('1')
    page.locator('[data-act=pcAdd]').click()
    page.evaluate("Object.assign(App.pos,{discSum:0.1,tiAmt:0.2,tiDev:'Телефон'});App.ACT.posPay()")
    assert submit.is_visible(), 'Trade-in and discount must add up exactly'
    page.evaluate("""() => {
        App.closeModal();App.ACT.posClear();
        App.S.cashops.push(...['Р-5','ПЗ-5','В-5'].map(ref=>({
          shiftId:'shift',type:'refund',method:'card',ref,amount:-0.10
        })));
    }""")
    assert page.evaluate("""() => {
        const t=App.shiftTotals(App.openShift());
        return t.refunds===0.1 && t.repairs===0 && t.preorders===0;
    }""")
    page.evaluate("""() => {
        App.S.sales=[{id:'ret',num:'Т1',pointId:App.point().id,whId:'wh',total:1000,subtotal:1000,
          items:[{line:1,qty:2,name:'Чехол',price:500,disc:0,productId:'product'}],
          payments:[{method:'card',amount:1000}]}];
        App.ACT.returnDlg('ret');
    }""")
    page.locator('#rq0').fill('1')
    page.locator('#rWh').select_option('__defect')
    page.evaluate('App.reload=async()=>false')
    page.locator('[data-act=returnOk]').click()
    page.locator('[data-act=returnOk]').click()
    calls=page.evaluate('writes')
    assert len(calls)==2 and calls[0]==calls[1] and calls[0]['args']['p_defect']
    assert calls[0]['args']['p_amount']==500 and calls[0]['args']['p_items'][0]['qty']==1
    assert calls[0]['name']=='pos_return_once' and calls[0]['args']['p_shift']=='shift'
    assert not page.locator('#modal').is_visible()
    assert 'Возврат оформлен' in page.locator('#toast').inner_text()
    page.evaluate("""()=>{
      Object.assign(App.S.sales[0],{total:800,tradeIn:{device:'Телефон',amount:200}});
      App.ACT.returnDlg('ret')
    }""")
    refund=page.locator('#modal [data-act=returnOk]')
    if role=='seller':
        assert not refund.count() and 'управляющ' in page.inner_text('#modal')
    else:
        assert refund.is_disabled() and page.input_value('#rAmount')==''
        page.fill('#rAmount','800')
        assert refund.is_disabled()
        page.fill('#rNote','Проверил зачёт')
        assert refund.is_enabled()
        page.fill('#rq0','1')
        assert refund.is_disabled() and page.input_value('#rAmount')==''
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    page.evaluate("App.closeModal();writes=[];App.reload=async()=>true;App.openShift().openCash=100;App.ACT.tShift()")
    payout=page.locator('[data-act=cashMove][data-id=out]')
    assert payout.is_visible()==(role=='owner')
    if role=='owner':
        payout.click()
        page.locator('#cmSum').fill('80')
        page.locator('#cmNote').fill('Инкассация')
        page.locator('[data-act=cashMoveOk]').click()
        page.evaluate("""window.committed='1';App.S.cashops.push({
          shiftId:'shift',type:'cashout',amount:-80,method:'cash'
        })""")
        page.locator('[data-act=cashMoveOk]').click()
        assert page.evaluate('writes.length===1 && document.querySelector("#scrim").hidden')
    page.evaluate("writes=[];window.committed=null;App.closeModal();App.ACT.cashMove('in')")
    page.locator('#cmSum').fill('9.25')
    page.locator('#cmNote').fill('Размен')
    page.evaluate("App.openShift().id='replacement'")
    page.locator('[data-act=cashMoveOk]').click()
    assert not page.evaluate('writes')
    page.evaluate("App.closeModal();App.ACT.closeShift()")
    page.locator('#csCash').fill('0')
    page.locator('#csNote').fill('Пересчёт')
    page.evaluate("App.openShift().status='closed'")
    page.locator('[data-act=closeShiftOk]').click()
    assert not page.evaluate('writes')
    page.evaluate("App.closeModal();App.ACT.openShiftDlg()")
    page.locator('#shCash').fill('100.25')
    page.locator('#shNote').fill('Начало смены')
    page.locator('[data-act=openShiftOk]').click()
    page.locator('[data-act=openShiftOk]').click()
    calls=page.evaluate('writes')
    assert len(calls)==2 and calls[0]==calls[1]
    assert calls[0]['name']=='pos_shift_operation' and calls[0]['args']['p_note']=='Начало смены'
    assert calls[0]['args']['p_amount']==100.25 and calls[0]['args']['p_request']
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')


def main():
    errors=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (390,1440,320,810):
            for role in ('owner','seller'):
                page=setup(browser,width,role,errors,'/?ws=pos&openShift#pos')
                exercise(page,width,role)
                print(width,role,'OK',flush=True)
                page.close()
        browser.close()
    assert not errors,errors


if __name__=='__main__':
    main()
