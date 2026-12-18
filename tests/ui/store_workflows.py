"""Store regressions on the CRM fixture. No production requests or hardware."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from crm_workflows import setup, sync_playwright
from startup_assets import stage


def capture(p, name):
    path = os.environ.get("STORE_SCREENSHOTS")
    if path:
        p.screenshot(path=f"{path}/{name}-{p.viewport_size['width']}.png")


def client(p):
    if p.locator('.till.mp').count():
        p.click('[data-act=mpTab][data-id=search]')
    p.fill('#posQ', '100101')
    p.locator('#posPick [data-pick]').first.click()
    before = p.evaluate("""()=>{
        const P=App.pos;
        Object.assign(P,{manualPct:true,discPct:7,tiDev:"Телефон",tiAmt:15});
        return JSON.stringify(P.cart)
    }""")
    p.evaluate("App.changeWorkspace('crm','clients')")
    p.wait_for_selector('[data-act=openClient]')
    p.locator('[data-act=openClient][data-id=client]').first.click()
    p.click('[data-act=saleFor]')
    p.wait_for_function("App.ui.view==='pos'")
    assert p.evaluate("""before=>JSON.stringify(App.pos.cart)===before &&
        App.pos.name==='Клиент для теста' && App.pos.manualPct && App.pos.discPct===7 &&
        App.pos.tiAmt===15 && App.pos.tiDev==='Телефон'""", before), p.evaluate("App.pos")
    assert not p.locator('#modal:visible').count()
    assert p.locator('#pos-panel-cart').is_visible()
    capture(p,'client')
    p.evaluate("App.ACT.posClear(); App.cust('client').discount=4; App.ACT.saleFor('client')")
    assert p.evaluate("App.pos.discPct===4 && !App.pos.cart.length")


def finance(p):
    p.evaluate("""()=>{
        window.calls=[];
        App.api.rpc=async name=>calls.push(name);
        App.S.finaccounts=[];
        return App.changeWorkspace('crm','finance');
    }""")
    p.wait_for_selector('[data-act=finSetup]')
    capture(p,'finance')
    p.evaluate("App.render()")
    assert p.evaluate("calls.length===0"), p.evaluate("calls")
    assert not p.locator('[data-act=bankImport],[data-act=finOp]').count()
    p.evaluate("App.ACT.finOp('out')")
    assert p.evaluate("calls.length===0")
    p.click('[data-act=finSetup]')
    p.wait_for_function("App.S.finaccounts.length===1")
    p.evaluate("App.render()")
    assert p.evaluate("calls.join()==='fin_setup'")
    assert p.locator('[data-act=finSetup]').is_visible()


def repair(p):
    assert p.locator('[data-act=newRepair]:visible').count()==1
    p.evaluate("App.ACT.repView('home')")
    assert p.locator('[data-act=rdMask]:visible').count()==1
    capture(p,'repairs')
    p.evaluate("""()=>{
        window.writes=[];window.acts=[];window.reads=0;
        App.printDocForm=(kind,r)=>acts.push([kind,r.id,r.status,r.finalPrice]);
        const rpc=App.sb.rpc, from=App.sb.from;
        App.sb.rpc=(name,args)=>{
            if(name!=='repair_issue')return rpc(name,args);
            writes.push(args.p_id);
            if(mode==='denied')return {error:{code:'42501',message:'permission denied'}};
            if(mode==='ok')return {data:null};
            return {error:{message:'Failed to fetch'}};
        };
        App.sb.from=name=>{
            const query=from(name);
            if(name==='repairs'){
                const then=query.then.bind(query);
                query.then=resolve=>then(result=>{
                    reads++;
                    if(mode==='offline')return resolve({error:{message:'Failed to fetch'}});
                    if(mode==='ready')return resolve(result);
                    return resolve({data:result.data.map(r=>({...r,status:'done',final_price:135,
                        closed_at:new Date().toISOString()}))});
                });
            }
            return query;
        };
    }""")
    for mode in ['denied','ready','lost','ok','offline']:
        p.evaluate("""mode=>{
            window.mode=mode;writes=[];acts=[];reads=0;
            App.closeModal();
            Object.assign(App.byId('repairs','repair'),{status:'ready',finalPrice:0,closedAt:null});
            App.ACT.openRepair('repair');
        }""",mode)
        assert p.locator('#modal [data-act=repIssue]').count()==1
        assert p.locator('#modal [data-act=repMsg]').count()==1
        p.click('#modal [data-act=repIssue]')
        p.click('[data-act=riAll][data-id=cash]')
        p.locator('[data-act=repIssueOk]').evaluate("b=>{b.click();b.click()}")
        p.wait_for_function("writes.length===1")
        if mode=='denied':
            p.wait_for_function("!document.querySelector('[data-act=repIssueOk]').disabled")
            assert p.evaluate("!acts.length && !reads")
            continue
        if mode=='ready':
            p.wait_for_selector('#modal [data-act=repIssue]')
            assert p.evaluate("!acts.length && reads===1")
            continue
        if mode=='offline':
            p.wait_for_selector('[data-act=repIssueCheck]')
            capture(p,'issue-check')
            assert p.evaluate("reads===1 && !acts.length && !document.querySelector('[data-act=repIssueOk]')")
            p.evaluate("window.mode='lost'")
            p.click('[data-act=repIssueCheck]')
        p.wait_for_function("acts.length===1")
        assert p.evaluate("acts[0]")==['repair_works','repair','done',135]
        assert p.evaluate("writes")==['repair']
        assert p.locator('#modal [data-act=repAct]').count()==1


def checkout(p):
    width=p.viewport_size['width']
    if width==962:
        # Reserve desktop scrollbar space even on systems with overlay scrollbars.
        p.add_style_tag(content='.app{max-width:calc(100vw - 17px)}')
    if width>760:
        button=p.locator('.top .menu-btn')
        x=button.bounding_box()['x']
        button.hover()
        assert button.bounding_box()['x']==x, 'menu moved before click'
        p.mouse.move(3,80)
        p.wait_for_function("document.querySelector('#rail').getBoundingClientRect().left>=-1")
        capture(p,'rail')
        assert p.evaluate("""()=>document.querySelector('#rail').getBoundingClientRect().right <=
            document.querySelector('#pos-panel-catalog').getBoundingClientRect().left"""), 'sidebar overlaps sale'
        for pinned in (True,False):
            p.click('#railPinBtn')
            assert p.evaluate("document.documentElement.dataset.rail==='pinned'")==pinned
            overflow=p.evaluate("""()=>['.till','#main','#pos-panel-catalog','#pos-panel-cart'].map(k=>{
                const el=document.querySelector(k);return [k,el.scrollWidth,el.clientWidth]
            }).filter(([,scroll,client])=>scroll>client+1)""")
            assert not overflow,(pinned,overflow)
        p.mouse.move(width-20,130)
        p.wait_for_function("document.querySelector('#rail').getBoundingClientRect().right<=13")
    phone=p.locator('.till.mp').count()>0
    p.locator('#plist .mp-product' if phone else '#plist .t-product').filter(has_text="Чехол для кассы").first.click()
    p.wait_for_function("App.pos.cart.length===1")
    capture(p,'checkout')
    if phone:
        p.click('#pos-step-cart')
        p.click('#tPay')
        p.click('#mpExact')
    else:
        p.locator('[data-act=tQuick][data-id=exact]:visible').click()
    assert p.input_value('#payGot')=='500'
    assert p.locator('#payOk').is_enabled(), 'Cash confirmation unavailable'
    assert p.locator('#posPayment').is_visible()
    assert p.evaluate("App.pos.cart.length===1")
    p.keyboard.press("Escape")
    if phone:
        p.click('#tPay')
        p.click('[data-act=payOne][data-id=card]')
    else:
        p.locator('[data-act=tQuick][data-id=noncash]:visible').click()
    assert p.input_value('#pay_card')=='500'
    assert p.locator('#payOk').is_disabled(), 'Card must wait for terminal confirmation'
    p.check('#externalPaid')
    assert p.locator('#payOk').is_enabled()
    assert p.evaluate("App.pos.cart.length===1 && !window.syncCalls?.length")
    p.keyboard.press("Escape")
    if p.locator('#pos-step-cart').is_visible():
        p.click('#pos-step-cart')
    p.click('#view [data-act=tEdit]')
    price=p.locator('#tPrice')
    if p.evaluate("App.me.role==='seller'"):
        assert not price.count() and 'Цена:' in p.inner_text('#tEdit')
    else:
        price.fill('1 250,50')
        p.click('#tApply')
        p.wait_for_function("App.pos.cart[0].price===1250.50")
        assert p.evaluate("App.byId('products','product').price===500")



def main():
    errors=[]
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        root=Path(tmp)
        stage(root, "store-100")
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (390,1440,320,761,961,962,1024):
            for test,route in [(client,'pos&openShift#pos'),(finance,'crm#dashboard'),
                               (repair,'service&openShift#repairs'),(checkout,'pos&openShift#pos')]:
                if width not in (390,1440) and test!=checkout:
                    continue
                role='seller' if width in (320,1024) else 'owner'
                p=setup(browser,width,role,errors,'/?ws='+route,root=root)
                assert p.evaluate("""()=>[...document.scripts].some(s=>s.src.includes('store-100'))""")
                try:
                    test(p)
                    print(width,role,test.__name__,'OK',flush=True)
                except Exception as e:
                    print(width,test.__name__,str(e)[:350],flush=True)
                    errors.append((width,test.__name__,str(e)[:350]))
                finally:
                    p.close()
        browser.close()
    assert not errors,errors


if __name__=='__main__':
    main()
