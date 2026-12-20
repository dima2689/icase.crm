"""Real web bundle in Chromium, isolated synthetic CRM and no external writes."""
import csv
from decimal import Decimal
import os
from pathlib import Path
import tempfile
import shutil
import subprocess
import sys
import traceback
import cashier_checkout
import crm_workflows as crm

ROOT = crm.ROOT
OUT = Path(os.getenv('PILOT_OUTPUT', tempfile.mkdtemp()))
OUT.mkdir(parents=True, exist_ok=True)


def capture(p, key):
    p.screenshot(path=OUT/(key+str(p.viewport_size['width'])+'.png'))
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")


def signup(p):
    p.evaluate("""()=>{
      window.ICASE_CONFIG.allowSignup=false;
      window.ICASE_CONFIG.emailRecovery=false;
      App.showLogin();
    }""")
    assert not p.locator('#lgSwitch,#lgForgot').count()
    assert 'владельц' in p.inner_text('#login').lower()
    p.evaluate("""()=>{
      window.ICASE_CONFIG.allowSignup=true;
      window.ICASE_CONFIG.emailRecovery=true;
      App.showLogin();
      window.signups=[];
      App.auth.signUp=async(email,_,name)=>{signups.push({email,name});return {session:null}}
    }""")
    p.click('#lgSwitch')
    p.fill('#lgName','Первый сотрудник')
    p.fill('#lgEmail','pilot@example.test')
    p.fill('#lgPass','fixture-only')
    p.fill('#lgPass2','fixture-error')
    p.click('#loginForm button[type=submit]')
    assert 'не совпадают' in p.inner_text('#lgErr')
    assert not p.evaluate('signups')
    p.fill('#lgPass2','fixture-only')
    p.click('#loginForm button[type=submit]')
    p.wait_for_selector('#login h1:text("Почти готово")')
    assert p.evaluate('signups')==[{'email':'pilot@example.test','name':'Первый сотрудник'}]
    p.evaluate("App.showPending(true,false,false)")
    assert not p.locator('#ownBtn,#reqBtn').count()
    p.evaluate("App.showPending(true,false,true)")
    capture(p,'owner')
    assert p.is_enabled('#ownBtn')


def first(p):
    p.evaluate("App.S.points=[]; App.S.warehouses=[]; App.render()")
    capture(p,'empty')
    assert p.locator('#view [data-act=pointForm]').count(), 'no setup route'
    p.click('#view [data-act=pointForm]')
    p.wait_for_selector('#ptName')
    assert p.locator('#ptCompany').count(), 'no company setup'
    p.evaluate("""()=>{
      window.setupRequests=[];
      App.api.rpc=async(method,params)=>{
        setupRequests.push({method,params});
        if(setupRequests.length===1)throw Error('Нет сети');
        return false
      }
    }""")
    p.fill('#ptCompany','Мастерская QA')
    p.fill('#ptName','Центр')
    capture(p,'company')
    p.click('#modal [data-act=companySave]')
    p.wait_for_function('setupRequests.length===1')
    assert p.input_value('#ptName')=='Центр'
    p.click('#modal [data-act=companySave]')
    p.wait_for_function('setupRequests.length===2')
    requests=p.evaluate('setupRequests')
    assert requests[0]==requests[1] and requests[0]['method']=='setup_first_point'
    assert requests[0]['params']['p_company']=='Мастерская QA'
    p.wait_for_selector('#ptName',state='hidden')
    p.evaluate("App.me.role='seller';App.render()")
    assert not p.locator('#view [data-act=pointForm]').count()
    assert 'владельц' in p.inner_text('#view').lower()


def draft(p):
    p.wait_for_selector('#rcvInv')
    p.fill('#rcvInv','QA-PRIVATE-001')
    p.evaluate("App.me.role='seller'; App.me.pointId='other-point'; App.render()")
    assert not p.input_value('#rcvInv'), 'draft survived reassignment'
    p.goto(crm.ORIGIN+'/?ws=crm&otherOperator#receive')
    p.wait_for_selector('#rcvInv')
    assert p.evaluate('App.me.id')=='other'
    assert not p.input_value('#rcvInv'), 'another operator saw invoice'
    p.fill('#rcvInv','QA-SECOND')
    p.goto(crm.ORIGIN+'/?ws=crm#receive')
    p.wait_for_selector('#rcvInv')
    assert p.input_value('#rcvInv')=='QA-PRIVATE-001'


def exports(p):
    p.evaluate("""()=>{
      App.S.sales=[{id:'sale-qa',num:'QA-01',createdAt:new Date().toISOString(),total:0.59,
        items:[{productId:'product',name:'=1+2',price:0.1,qty:3},{productId:'product',name:'Кабель; "A"',price:0.29,qty:1}],
        payments:[{method:'cash',amount:0.59}]}];
      App.api.audit=async()=>{};
    }""")
    for key in ('sales','products','customers','repairs','cashops','movements'):
        with p.expect_download() as event:
            p.evaluate('key=>App.ACT.exportGo(key)',key)
        with event.value.path().open(encoding='utf-8-sig',newline='') as src:
            rows=list(csv.reader(src,delimiter=';'))
        assert rows and all(len(r)==len(rows[0]) for r in rows), key
        if key=='sales':
            a,b=list(dict(zip(rows[0],row)) for row in rows[1:])
            assert a['Товар']=="'=1+2" and b['Товар']=='Кабель; "A"',(a,b)
            for col in ('Сумма строки','Итог чека'):
                assert sum(Decimal(row[col] or 0) for row in (a,b))==Decimal('0.59'),(a,b)
    with p.expect_download() as event:
        p.evaluate('App.ACT.anExport()')
    with event.value.path().open(encoding='utf-8-sig',newline='') as src:
        analytics=list(csv.DictReader(src,delimiter=';'))
        assert sum(Decimal(row['Выручка']) for row in analytics)==Decimal('0.59'),analytics
    p.evaluate("""()=>{
      App.S.returns=[{saleId:'sale-qa',amount:0,createdAt:new Date().toISOString(),
        items:[{productId:'product',qty:1,price:0.29}]}];
    }""")
    with p.expect_download() as event:
        p.evaluate('App.ACT.anExport()')
    with event.value.path().open(encoding='utf-8-sig',newline='') as src:
        analytics=list(csv.DictReader(src,delimiter=';'))
        assert sum(Decimal(row['Выручка']) for row in analytics)==Decimal('0.59'),analytics
    assert not p.evaluate("""async()=>{
      let saved=false;App.download=()=>saved=true;
      const from=App.sb.from;
      App.sb.from=()=>{throw Error('NetworkError')};
      await App.ACT.exportGo('customers');
      App.sb.from=from;
      App.me.role='seller';
      await App.ACT.anExport();await App.ACT.anSegCsv('test');await App.ACT.anBuyCsv();
      await App.ACT.exportGo('customers');return saved
    }"""),'seller exported customer list'


def stale_session(p):
    allowed=p.evaluate("""async()=>{
      App.sb.auth.getSession=async()=>({data:{session:{user:{id:'replacement'}}}});
      return !!await App.authorizeExport()
    }""")
    assert not allowed, 'cached manager role survived SDK account switch'


def uncertain_return(p):
    def open_sale():
        p.wait_for_function('window.App?.posStartup===null && !!App.ACT.returnDlg')
        p.evaluate("""()=>{
          App.S.sales=[{id:'sale',num:'QA-01',pointId:App.point().id,whId:'wh',total:200,
            items:[{line:1,qty:2,name:'Кабель',price:100,disc:0,productId:'product'}],
            payments:[{method:'card',amount:200}]}];
          App.ACT.returnDlg('sale');
        }""")
    open_sale()
    p.fill('#rq0','1')
    p.evaluate("""()=>{App.api.rpc=async(name,args)=>{
      window.refundRequest=args.p_request;throw Error('Ответ потерян')
    }}""")
    p.click('#modal [data-act=returnOk]')
    req=p.evaluate('refundRequest')
    p.reload()
    open_sale()
    assert not p.locator('#modal [data-act=returnOk]').count(), 'repeat refund after lost response'
    assert req in p.inner_text('#modal')
    p.evaluate("""()=>{
      window.lookups=[];
      App.api.rpc=async(name,args)=>{lookups.push([name,args.p_request]);return 'ba234567-abcd-4123-a234-123456789abc'};
      App.reload=async()=>true;
    }""")
    p.click('#modal [data-act=checkRefund]')
    p.wait_for_selector('#modal [data-act=checkRefund]',state='hidden')
    assert p.evaluate('lookups')==[['pos_register_result',req]]
    # A slow request can reach the server after the lookup.
    p.evaluate("""()=>{
      App.closeModal();window.attempts=[];
      App.api.rpc=async(name,args)=>{
        if(name==='pos_register_result')return null;
        attempts.push(args.p_request);throw Error('Delayed')
      };
    }""")
    open_sale()
    p.fill('#rq0','1')
    p.click('#modal [data-act=returnOk]')
    p.evaluate("App.closeModal()")
    open_sale()
    p.click('#modal [data-act=checkRefund]')
    p.wait_for_selector('#modal [data-act=checkRefund]',state='hidden')
    p.evaluate("App.closeModal()")
    open_sale()
    p.fill('#rq0','1')
    p.click('#modal [data-act=returnOk]')
    attempts=p.evaluate('attempts')
    assert len(attempts)==2 and attempts[0]==attempts[1],attempts


def sale(p):
    if p.locator('.till.mp').count():p.click('.mp-tabs [data-id=search]')
    p.fill('#posQ','100101')
    p.locator('#posPick [data-pick]').first.click()
    if p.locator('#pos-step-cart').is_visible():
        p.click('#pos-step-cart')
    p.click('#view [data-act=tEdit]')
    field=p.locator('#tPrice')
    field.fill('13,45')
    field.evaluate("f=>f.setSelectionRange(1,1)")
    p.keyboard.type('2')
    assert field.evaluate("f=>[f.value,f.selectionStart]")==['123,45',2]
    field.select_text()
    p.keyboard.insert_text('1 234,56')
    assert field.input_value()=='1 234,56'
    field.fill('123,456')
    assert p.is_disabled('#tApply')
    field.fill('123,45')
    capture(p,'price')
    p.click('#tApply')
    assert p.evaluate("App.pos.cart[0].price===123.45 && App.byId('products','product').price===500")
    p.wait_for_function("document.querySelector('#posTotal')?.textContent.includes('123,45')")
    p.evaluate("""()=>{
      window.journal=[];
      App.localPos.available=()=>false;
      App.api.rpc=async(name,args)=>{
        if(name!=='create_pos_sale_once')throw Error('unexpected RPC');
        journal.push(args);throw Object.assign(Error('Нет сети'),{transport:true})
      }
    }""")
    p.click('#tPay')
    p.click('[data-act=payOne][data-id=cash]')
    p.fill('#payGot','150')
    p.click('#payOk')
    p.wait_for_function('journal.length===1')
    req=p.evaluate('journal[0]')
    assert req['p']['p_items'][0]['price']==req['p']['p_payments'][0]['amount']==123.45
    capture(p,'uncertain')
    p.keyboard.press('Escape')
    p.keyboard.press('F4')
    assert p.evaluate("App.pos.cart.length===1"),"unconfirmed receipt was parked"
    p.evaluate("""Object.keys(localStorage).filter(k=>k.startsWith('icase_pending_sale:'))
        .forEach(k=>{window.pendingKey=k; localStorage.removeItem(k)});App.render()""")
    assert p.locator('[data-act=posCheckSale]').count()
    p.evaluate('id=>localStorage.setItem(pendingKey,id)',req['p_request'])
    p.reload()
    p.wait_for_function("App.posStartup===null && !!App.ACT.pointForm")
    assert p.locator('[data-act=posCheckSale]').count(),'no recovery after reload'
    p.evaluate("""id=>{
      window.checks=[];
      App.api.rpc=async(name,args)=>{
        checks.push([name,args.p_request]);return args.p_request===id?'a1234567-abcd-4123-a234-123456789abc':null
      }
    }""",req['p_request'])
    assert not p.locator('[data-act=tMenu]').count()
    capture(p,'check')
    p.click('[data-act=posCheckSale]')
    p.wait_for_function("!document.querySelector('[data-act=posCheckSale]')")
    assert p.evaluate('checks')==[['pos_register_result',req['p_request']]]
    p.evaluate("""id=>{
      const key='icase_pending_sale:'+App.me.id+':'+App.point().id;
      localStorage.setItem(key,id);App.render();window.replayed=[];App.localPos.available=()=>false;
      App.api.rpc=async(name,args)=>{
        if(name==='pos_register_result')return null;
        if(name==='pos_resolve_sale')return 'closed';
        replayed.push([name,args.p_request]);throw Error('Delayed')
      };
    }""",req['p_request'])
    p.click('[data-act=posCheckSale]')
    p.wait_for_selector('[data-act=posResolveSale]')
    assert not p.locator('.till').count() and not p.evaluate('replayed.length')
    p.click('[data-act=posResolveSale]')
    p.wait_for_selector('.till')
    if p.locator('.till.mp').count():p.click('.mp-tabs [data-id=search]')
    p.fill('#posQ','100101')
    p.locator('#posPick [data-pick]').first.click()
    if p.locator('#pos-step-cart').is_visible():
        p.click('#pos-step-cart')
    p.click('#tPay')
    p.click('[data-act=payOne][data-id=cash]')
    p.fill('#payGot','500')
    p.click('#payOk')
    p.wait_for_function('replayed.length===1')
    sent=p.evaluate('replayed')
    assert len(sent)==1 and sent[0][0]=='create_pos_sale_once' and sent[0][1]!=req['p_request']
    p.click('#payOk')
    p.wait_for_selector('[data-act=posResolveSale]')
    assert not p.locator('#payOk').count()
    assert p.evaluate('replayed')==sent



def repairs(p):
    p.wait_for_selector('.od-list')
    p.fill('#repQ','Р-1')
    p.click('#view [data-act=openRepair][data-id=repair]')
    p.wait_for_selector('#reDiag')
    p.evaluate("""()=>{
      window.changes=[];
      App.api.rpc=async(name,a)=>{
        if(name!=='repair_update')throw Error('unexpected operation');
        changes.push(a);
        if(changes.length===1)throw Error('Нет сети');
        App.byId('repairs',a.p_id).diagnosis=a.p.diagnosis
      };
      App.reload=async()=>true
    }""")
    def details():
        p.wait_for_selector('#reDiag')
        return p.evaluate("""()=>[document.querySelector('#modal [data-act=repReceipt]').dataset.id,
          document.querySelector('#reStatus')?.value,document.querySelector('#reDiag').value,
          Array.from(document.querySelectorAll('#modal [data-act]'),n=>n.dataset.act).sort(),
          Array.from(document.querySelectorAll('#modal .rhr'),n=>n.innerText)]""")
    p.fill('#reDiag','QA-диагностика')
    p.locator('#reDiag').blur()
    p.wait_for_function('changes.length===1')
    p.evaluate("App.modalRefresh()")
    capture(p,'repair')
    retry=p.locator('#modal [data-act=retryRepairField]')
    had_retry=retry.count()
    if had_retry:
        retry.click()
    else:
        p.locator('#reDiag').dispatch_event('change')
    p.wait_for_function('changes.length===2')
    expected=details()
    assert expected[0]=='repair' and expected[2]=='QA-диагностика'
    p.keyboard.press('Escape')
    p.locator('#main [data-act=rdSearch]:visible').first.click()
    p.fill('#rdQuery','Р-1')
    p.click('#rdResults [data-act=rdPreview][data-id=repair]')
    p.click('[data-rd=full]')
    assert details()==expected
    p.keyboard.press('Escape')
    p.evaluate("location.hash='clients'")
    p.click('#view [data-act=openClient][data-id=client]')
    p.click('#modal [data-act=openRepair][data-id=repair]')
    assert details()==expected
    assert p.evaluate('changes.every(a=>a.p_id==="repair")')
    assert had_retry, 'failed field lacked explicit retry'


def main():
    failed=[]
    with tempfile.TemporaryDirectory() as tmp, crm.sync_playwright() as pw:
        stage=Path(tmp)
        for file in ['index.html','sw.js','styles.css']:
            shutil.copy(ROOT/file,stage/file)
        shutil.copytree(ROOT/'js',stage/'js')
        subprocess.run([sys.executable,ROOT/'deploy/bundle-web.py',stage,'pilot-qa'],check=True)
        crm.ROOT=cashier_checkout.ROOT=stage
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width in [390,1366,320]:
            for case,route in [(signup,'pos'),(first,'pos'),(draft,'receive'),(exports,'receive'),(stale_session,'receive'),(sale,'pos'),(uncertain_return,'pos'),(repairs,'repairs')]:
                errors=[]
                ws='service' if route=='repairs' else 'crm' if route=='receive' else 'pos'
                page=crm.setup(browser,width,'owner',errors,f'/?ws={ws}&openShift#{route}')
                page.set_default_timeout(8000)
                try:
                    page.wait_for_function("App.posStartup===null && !!App.ACT.pointForm")
                    assert page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('runtime-'))")
                    case(page)
                    assert not errors,errors
                    print('PASS',width,case.__name__,flush=True)
                except Exception:
                    traceback.print_exc()
                    print('FAIL',width,case.__name__,errors,flush=True)
                    failed.append((width,case.__name__))
                finally:
                    page.close()
        browser.close()
    assert not failed,failed


if __name__=='__main__':
    main()
