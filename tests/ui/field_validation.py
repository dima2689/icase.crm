"""Real form submissions on isolated data, including programmatic entry points."""
from crm_workflows import os, setup, sync_playwright
from dialog_audit import PREP


def verify(p):
    p.wait_for_selector('#sStore')
    p.evaluate(PREP,'crm')
    p.evaluate('''()=>{
      window.writes=[];
      for(const key of ['update','insert','rpc','doc','remove'])App.api[key]=async(...args)=>{
        if(key==='rpc' && args[0]==='market_prices_search')return [];
        if(key==='rpc' && args[0]==='device_lookup')return null;
        return writes.push(args);
      };
      App.api.audit=async()=>{};
      window.submit=act=>{const btn=document.querySelector(`[data-act="${act}"]`);return App.ACT[act](btn.dataset.id,btn)};
    }''')
    p.fill('#sName','Мастерская')
    for key,value in [('sInn','7707083894'),('sOgrn','304500116000158'),('sSite','javascript:alert(1)'),('sRcvM','-1')]:
        p.fill('#'+key,value)
    p.evaluate('submit("saveSettings")')
    assert p.evaluate('!writes.length && [sInn,sOgrn,sSite,sRcvM].every(e=>e.classList.contains("inv"))')
    for key,value in [('sInn','7707083893'),('sOgrn',''),('sSite','https://example.org'),('sRcvM','150.25'),('sStore','0')]:
        p.fill('#'+key,value)
    p.evaluate('submit("saveSettings")')
    assert p.evaluate('writes.length===1 && writes[0][2].storage_days===0 && writes[0][2].receive.markup===150.25')
    p.evaluate('writes.length=0;App.ACT.newClient()')
    p.fill('#cName','  ')
    p.fill('#cPhone','abc9001112233')
    p.fill('#cEmail','sale..user@example.org')
    p.fill('#cBirth','2099-01-01')
    p.fill('#cDisc','5.005')
    p.evaluate('submit("saveClient")')
    assert p.evaluate('!writes.length && [cName,cPhone,cEmail,cBirth,cDisc].every(e=>e.classList.contains("inv"))')
    p.fill('#cName','Проверка')
    p.fill('#cPhone','+7 (900) 111-22-33')
    p.fill('#cEmail','sale.user+1@example.org')
    p.fill('#cBirth','2000-02-29')
    p.fill('#cDisc','5.05')
    p.click('#modal [data-act=saveClient]')
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate('writes.length===1 && writes[0][1].phone==="9001112233" && writes[0][1].discount===5.05')
    p.evaluate('writes.length=0;App.S.finops.push({id:"repayment",debtId:"debt",amount:10.01});App.ACT.debtOpen("debt")')
    p.fill('#dAmt','10')
    p.evaluate('submit("debtSave")')
    assert p.is_visible('#dAmt_err') and not p.evaluate('writes.length')
    p.fill('#dAmt','10.001')
    p.evaluate('submit("debtSave")')
    assert p.is_visible('#dAmt_err') and not p.evaluate('writes.length')
    p.fill('#dAmt','10,01')
    p.evaluate('submit("debtSave")')
    assert p.evaluate('writes[0][1].p.amount===10.01')
    p.evaluate('writes.length=0;App.closeModal();App.ACT.pzPay("pre")')
    p.fill('#ppAmt','100.26')
    p.evaluate('submit("pzPayGo")')
    assert p.is_visible('#ppAmt_err') and not p.evaluate('writes.length')
    p.fill('#ppAmt','100.25')
    assert p.evaluate('App.validateFor("pzPayGo")')
    p.evaluate('writes.length=0;App.closeModal();App.ACT.newRepair()')
    p.fill('#rPhone','9001234567')
    p.fill('#rDevice','Тест')
    p.fill('#rProblem','Экран')
    p.fill('#rEmail','bad..user@example.org')
    p.fill('#rWar','2.5')
    p.fill('#rEst','1 2,30')
    assert 'Проверьте' in p.inner_text('#rSum')
    p.evaluate('submit("saveRepair")')
    assert p.evaluate('!writes.length && rProblem.value==="Экран" && [rEmail,rEst,rWar].every(e=>e.classList.contains("inv"))')
    p.fill('#rEmail','repair@example.org')
    p.fill('#rWar','0')
    p.fill('#rEst','1 000,25')
    p.fill('#rPre','1000,26')
    p.click('#modal [data-act=saveRepair]')
    assert p.is_visible('#rPre_err') and not p.evaluate('writes.length')
    p.fill('#rPre','1000,25')
    assert p.evaluate('App.validateFor("saveRepair") && rSum.textContent.includes(App.money(1000.25))')
    p.evaluate('App.closeModal();App.ACT.openRepair("repair")')
    p.click('#modal [data-act=odTab][data-id=info]')
    p.fill('#reWar','-5')
    p.locator('#reWar').dispatch_event('change')
    assert p.is_visible('#reWar_err') and p.input_value('#reWar')=='-5' and not p.evaluate('writes.length')
    p.evaluate('App.closeModal();App.ACT.odFilters()')
    p.fill('#odFrom','2026-02-01')
    p.fill('#odTo','2026-01-01')
    p.click('#modal [data-act=odApply]')
    assert p.is_visible('#odTo_err') and p.input_value('#odFrom')=='2026-02-01'
    p.evaluate('App.closeModal();App.ACT.wsGo("crm");App.ACT.soEdit("web")')
    assert p.is_visible('[data-act=soLineDel]')
    p.fill('[data-so-k=qty]','1.2')
    p.fill('[data-so-k=price]','-10')
    p.evaluate('submit("soSave")')
    assert p.evaluate('''()=>{
      const fields=[...document.querySelectorAll('[data-so-k]')];
      const ids=fields.map(e=>e.getAttribute('aria-describedby'));
      return !writes.length && new Set(ids).size===2 && ids.every(id=>document.getElementById(id)?.textContent);
    }''')
    p.fill('[data-so-k=price]','12.35')
    assert p.locator('[data-so-k=qty][aria-invalid=true]').count()==1
    p.fill('#soPhone','9001112233')
    p.fill('#soName','Клиент')
    p.fill('[data-so-k=qty]','2')
    p.fill('[data-so-k=price]','1 2,35')
    p.click('[data-act=soCustomToggle]')
    assert p.input_value('[data-so-k=price]')=='1 2,35'
    assert p.inner_text('#soFormTot')=='—' and p.inner_text('[data-so-line]')=='—'
    p.click('[data-act=soSave]')
    assert not p.evaluate('writes.length')
    p.fill('[data-so-k=price]','')
    p.click('[data-act=soSave]')
    assert p.inner_text('#soFormTot')=='—' and not p.evaluate('writes.length')
    p.fill('[data-so-k=price]','1 002,35')
    assert p.evaluate('soFormTot.textContent===App.money(2004.70)')
    p.click('[data-act=soSave]')
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate('writes.length===1 && writes[0][1].p.items[0].price===1002.35')
    p.evaluate('writes.length=0;App.ACT.quickDoc("in|product")')
    p.fill('[data-lf=cost]','1.005')
    assert p.inner_text('#docTotals span:last-child')=='—'
    p.evaluate('submit("stockDocSave")')
    assert p.is_visible('#lk0_err') and not p.evaluate('writes.length')
    p.fill('[data-lf=cost]','12 300,01')
    assert p.evaluate('docTotals.lastElementChild.textContent===App.money(12300.01)')
    p.click('#modal [data-act=stockDocSave]')
    assert p.evaluate('writes.length===1 && writes[0][1][0].cost===12300.01')
    p.evaluate('writes.length=0')
    p.evaluate('App.closeModal();App.ACT.sfFilters()')
    p.fill('#sf_pmin','10,25')
    p.fill('#sf_pmax','10,24')
    p.evaluate('sf_batt.value="101";stockFilters.requestSubmit()')
    assert p.is_visible('#sf_pmax_err') and p.is_visible('#sf_batt_err')
    p.fill('#sf_batt','95.5')
    p.fill('#sf_pmax','10,255')
    p.press('#sf_pmax','Enter')
    assert p.is_visible('#sf_pmax_err') and p.is_visible('#sf_batt_err')
    p.fill('#sf_batt','100')
    p.fill('#sf_pmax','1 000,25')
    p.press('#sf_pmax','Enter')
    assert p.evaluate('scrim.hidden && App.ui.sf.ub.batt==="100" && App.ui.sf.pmax==="1 000,25"')
    p.evaluate('App.closeModal();App.ACT.staffNew();snPass.value="1"')
    p.fill('#snName','Сотрудник')
    p.fill('#snEmail','user@example.org')
    assert p.evaluate('snPassBox.hidden && App.validateFor("staffCreate")')
    p.select_option('#snHow','create')
    assert not p.evaluate('App.validateFor("staffCreate")') and p.is_visible('#snPass_err')
    p.evaluate('App.closeModal();App.ACT.newProduct()')
    p.fill('#pName','Товар')
    p.click('#modal details.pmore > summary')
    p.fill('#pOld','-1')
    p.fill('#pAvito','10.005')
    p.click('#modal details.pmore > summary')
    p.evaluate('submit("saveProduct")')
    assert p.evaluate('!writes.length && !!document.getElementById("pOld_err") && !!document.getElementById("pAvito_err")')
    p.evaluate('''()=>{
      App.closeModal();App.S.settings[0].finConfig={psn:{patents:[{from:'2026-02-01',to:'2026-01-01',cost:0}]}};
      App.openModal(App.finConfigCard());
    }''')
    p.fill('#fcCard','10.01')
    p.fill('#fcLim','-1')
    p.evaluate('submit("psnAdd")')
    assert p.evaluate('!writes.length && [fcCard,fcLim,pt_t0].every(e=>e.classList.contains("inv"))')
    p.evaluate('App.closeModal();App.usedModal({title:"Тест",battery:80,onSave:r=>writes.push(r)})')
    p.fill('#um_cycles','1.5')
    p.fill('#um_batt','101')
    p.evaluate('submit("usedModalSave")')
    assert p.evaluate('!writes.length && [um_cycles,um_batt].every(e=>e.classList.contains("inv"))')
    p.evaluate('App.closeModal();App.ACT.rcvDevice();App.ACT.dpSet("mem|128");App.ACT.dpSet("color|Синий")')
    p.fill('#dpCode','123456789012347')
    p.fill('#dpCost','100.001')
    p.press('#dpCost','Enter')
    assert p.is_visible('#dpCost_err') and not p.evaluate('writes.length')
    p.fill('#dpCost','100.01')
    p.fill('#dpCode','123456789012348')
    p.evaluate('submit("dpAdd")')
    assert p.is_visible('#dpCode_err') and not p.evaluate('writes.length')
    p.evaluate('App.closeModal();App.openPosStockHelper(App.S.products[0],"wh")')
    p.fill('#psfQty','1.5')
    p.evaluate('submit("posStockFixOk")')
    assert p.is_visible('#psfQty_err') and not p.evaluate('writes.length')
    p.evaluate('''()=>{
      App.closeModal();App.api.insertMany=async(table,rows)=>{writes.push([table,rows]);return rows};
    }''')
    for kind,csv in [
        ('customers','Имя;Телефон;День рождения;Скидка\nТест;abc9001112244;;0\nТест;9001112244;30.02.2020;0\nТест;9001112244;29.02.2020;5,05'),
        ('products','Название;Цена;Количество\nТест;abc;0\nТест;15;1.2\nТест;15,10;0')]:
        p.evaluate('kind=>{writes.length=0;App.ACT.importDlg(kind)}',kind)
        p.set_input_files('#impFile',{'name':'fields.csv','mimeType':'text/csv','buffer':csv.encode()})
        p.wait_for_selector('[data-act=importGo]')
        p.set_input_files('#impFile',{'name':'empty.csv','mimeType':'text/csv','buffer':b'Name'})
        p.wait_for_function("document.querySelector('#toast').textContent.includes('нет данных')")
        assert not p.locator('[data-act=importGo]').count() and p.evaluate('!App.impRows.length')
        p.set_input_files('#impFile',{'name':'fields.csv','mimeType':'text/csv','buffer':csv.encode()})
        p.wait_for_selector('[data-act=importGo]')
        p.evaluate('submit("importGo")')
        assert p.evaluate('writes.length===1 && writes[0][1].length===1 && writes[0][1][0].name==="Тест"'),p.evaluate('writes')
        assert p.evaluate('writes[0][1][0].discount===5.05' if kind=='customers' else 'writes[0][1][0].price===15.1')
    p.evaluate('''()=>{
      App.closeModal(); writes.length=0;window.ICASE_CONFIG.allowSignup=true;
      App.auth.signUp=async(email,_,name)=>{writes.push({email,name});return {session:null}};
      App.showLogin('register');
    }''')
    p.fill('#lgName','   ')
    p.fill('#lgEmail','user..name@example.org')
    for field in ('#lgPass','#lgPass2'):
        p.fill(field,'fixture-only')
    p.press('#lgPass2','Enter')
    assert p.evaluate('!writes.length && document.activeElement===lgName')
    p.fill('#lgName','Сотрудник')
    p.press('#lgName','Enter')
    assert p.evaluate('!writes.length && document.activeElement===lgEmail')
    p.fill('#lgEmail','user.name@example.org')
    p.press('#lgEmail','Enter')
    assert p.evaluate('writes.length===1 && writes[0].email==="user.name@example.org"')


def bank_preview(p):
    p.wait_for_selector('#sStore')
    p.evaluate(PREP,'crm')
    p.evaluate('App.ACT.bankImport()')
    def load(text):
        p.set_input_files('#bkFile',{'name':'preview.txt','mimeType':'text/plain','buffer':text.encode()})
    load('1CClientBankExchange\nСекцияДокумент=Поручение\nНомер=17\nДата=01.01.2026\nСумма=1250.50\nКонецДокумента\nКонецФайла')
    p.wait_for_selector('[data-bk]',timeout=3000)
    p.uncheck('[data-bk]')
    summary=p.inner_text('#bkPrev p')
    load('Некорректный файл')
    p.wait_for_function("document.querySelector('#toast').textContent.includes('формате 1С')")
    assert 'пропускаем 1' in summary and not p.locator('[data-act=bankGo]').count(),(summary,p.locator('[data-act=bankGo]').count())

def store_cards(p):
    p.wait_for_selector('#sStore')
    p.evaluate("""()=>{
      const prod=App.byId('products','product');
      Object.assign(prod,{price:500,cost:120,stock:{wh:2}});
      window.calls=[];
      App.api.doc=async(...a)=>{calls.push(a);return {id:'doc',num:'1'}};
      App.api.update=async(...a)=>{calls.push(a)};
      App.api.remove=async(...a)=>{calls.push(a);throw Object.assign(Error('linked'),{code:'23503'})};
      App.reload=async()=>false;
      App.ACT.quickDoc('writeoff|product');
    }""")
    p.fill('#lq0','3',timeout=4000)
    p.click('#modal [data-act=docPost]')
    assert not p.evaluate('calls.length'),'excessive writeoff submitted'
    p.fill('#lq0','2')
    p.click('#modal [data-act=docPost]')
    assert p.evaluate("calls.length===1 && calls[0][1][0].qty===2 && calls[0][2]")
    p.evaluate("calls.length=0;App.ACT.quickPrice('product')")
    p.fill('#qpCost','')
    p.click('#modal [data-act=quickPriceSave]')
    assert not p.evaluate('calls.length'),'blank cost overwrote purchase price'
    p.fill('#qpCost','120')
    p.fill('#qpPrice','1 250,50')
    p.click('#modal [data-act=quickPriceSave]')
    assert p.evaluate('calls.length===1 && calls[0][2].price===1250.50 && calls[0][2].cost===120')
    p.evaluate("calls.length=0;App.ACT.shopProductDetails('product')")
    p.fill('#pPrice','')
    p.click('#modal [data-act=saveProduct]')
    assert not p.evaluate('calls.length'),'blank price overwrote sale price'
    p.evaluate("App.closeModal();App.ACT.editClient('client')")
    delete=p.locator('#modal [data-act=deleteClient]')
    delete.click(timeout=3000)
    assert not p.evaluate('calls.length')
    delete.click()
    assert p.evaluate("calls.length===1 && calls[0][0]==='customers' && calls[0][1]==='client'")
    assert p.is_visible('#cName') and 'Есть история' in p.inner_text('#toast')
    p.evaluate("()=>{App.api.remove=async(...a)=>{calls.push(a)}}")
    delete.click()
    assert p.evaluate('calls.length===1')
    delete.click()
    assert p.evaluate('calls.length===2')
    p.wait_for_selector('#scrim',state='hidden')


def contacts(p):
    p.wait_for_selector('#sStore')
    p.evaluate("""()=>{App.S.customers.push({id:'aa',phone:'9111111122',name:'Первый',email:'a@example.org'},{id:'bb',phone:'9222222233',name:'Второй',email:'b@example.org'});
    App.S.deals.push({customerId:'aa',person:{doc:'1111222222',issued:'Тест',birth:'1990-01-01',issued_date:'2010-01-01',address:'Тест'}})}""")
    for action,prefix in [('dealNew','dl'),('pzNew','pz'),('soNew','so')]:
        p.evaluate("a=>{App.closeModal();App.ACT[a]()}",action)
        if prefix=='dl':
            p.evaluate("""()=>{for(const n of [1,2])App.S.products.push({
              ...App.S.products[0],id:'dev'+n,name:'FixturePhone'+n,price:n*500,trackSerial:true
            })}""")
            for n in (1,2):
                p.fill('#dlQ','FixturePhone'+str(n))
                p.click('#dlBox [data-pick=dev'+str(n)+']',timeout=3000)
                assert p.input_value('#dlDev')=='FixturePhone'+str(n)
                assert p.input_value('#dlPrice')==str(n*500)
            p.fill('#dlDev','Другая модель')
            assert not p.input_value('#dlPrice') and 'Выбран:' not in p.inner_text('#dlPicked')
        phone='#'+prefix+'Phone'
        name='#'+prefix+'Name'
        p.fill(phone,'9111111122',timeout=2500)
        assert p.input_value(name)=='Первый',prefix
        if prefix=='dl': assert p.input_value('#dlDoc')=='1111222222'
        p.fill(phone,'9222222233')
        assert p.input_value(name)=='Второй',prefix
        if prefix=='dl':
            for key in ('Doc','Iss','Birth','IssD','Addr'): assert not p.input_value('#dl'+key), key
        if prefix=='so': assert p.input_value('#soEmail')=='b@example.org'
        p.fill(phone,'9333333344')
        assert not p.input_value(name),prefix
        if prefix=='so': assert not p.input_value('#soEmail')
    p.evaluate('App.ACT.soCustomToggle()')
    p.fill('#soCName','Курьер')
    p.fill('#soCPrice','250,50')
    p.evaluate('App.ACT.soCustomToggle();App.ACT.soCustomToggle()')
    assert p.input_value('#soCName')=='Курьер' and p.input_value('#soCPrice')=='250,50'
    p.evaluate('App.ACT.soCustomAdd();App.ACT.soCustomToggle()')
    assert not p.input_value('#soCName') and not p.input_value('#soCPrice')
    p.fill('#soName','Покупатель')
    p.fill('#soCName','Незавершённая позиция')
    p.evaluate('App.ACT.soCustomToggle();window.orderCalls=[];App.api.rpc=async(...a)=>orderCalls.push(a)')
    p.click('[data-act=soSave]')
    assert p.evaluate("!orderCalls.some(a=>a[0]==='crm_order_save') && document.getElementById('soCName')?.value==='Незавершённая позиция'")


def checkout_contact(p):
    p.wait_for_selector('#posQ:visible,.mp-bar:visible')
    p.evaluate(PREP,'pos')
    p.evaluate("""()=>{
      App.S.customers.push({id:'aa',phone:'9111111122',name:'Первый',discount:7});
      App.ACT.tSection('customer');
    }""")
    p.wait_for_selector('#posPhone',timeout=3000)
    assert p.evaluate("""()=>{
      const phone=document.querySelector('#posPhone');
      const set=v=>{phone.value=v;phone.dispatchEvent(new Event('input',{bubbles:true}))};
      set('9111111122');
      if(App.pos.name!=='Первый'||App.pos.discPct!==7)return false;
      set('9333333344');
      return !App.pos.name && App.pos.discPct===0;
    }""")


if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (320,1440):
            page=setup(browser,width,'owner',errors,'/?ws=crm&openShift#settings')
            store_cards(page)
            page.close()
            page=setup(browser,width,'owner',errors,'/?ws=crm&openShift#settings')
            bank_preview(page)
            page.evaluate("App.closeModal()")
            contacts(page)
            page.close()
            page=setup(browser,width,'owner',errors,'/?ws=crm&openShift#settings')
            verify(page)
            page.close()
            page=setup(browser,width,'owner',errors,'/?ws=pos&openShift#pos')
            checkout_contact(page)
            page.close()
            print(width,'invalid submissions, correction and saved values OK',flush=True)
        browser.close()
    assert not errors,errors
