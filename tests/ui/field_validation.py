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
    p.evaluate('rWar.value="2.5";rWar.closest("details").open=false;submit("saveRepair")')
    assert p.is_visible('#rWar_err') and p.evaluate('!writes.length && rProblem.value==="Экран"')
    p.evaluate('App.closeModal();App.ACT.openRepair("repair")')
    p.fill('#reWar','-5')
    p.locator('#reWar').dispatch_event('change')
    assert p.is_visible('#reWar_err') and p.input_value('#reWar')=='-5' and not p.evaluate('writes.length')
    p.evaluate('App.closeModal();App.ACT.soEdit("web")')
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
        p.evaluate('submit("importGo")')
        assert p.evaluate('writes.length===1 && writes[0][1].length===1 && writes[0][1][0].name==="Тест"'),p.evaluate('writes')
        assert p.evaluate('writes[0][1][0].discount===5.05' if kind=='customers' else 'writes[0][1][0].price===15.1')


if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (320,1440):
            page=setup(browser,width,'owner',errors,'/?ws=crm&openShift#settings')
            verify(page)
            page.close()
            print(width,'invalid submissions, correction and saved values OK',flush=True)
        browser.close()
    assert not errors,errors
