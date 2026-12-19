"""Local document editor and print renderer, with network blocked."""
from crm_workflows import setup, os, sync_playwright


def verify(browser, width):
    errors = []
    page = setup(browser, width, 'owner', errors, '/?ws=crm#print')
    page.click('[data-act=printTab][data-id=doctpl]')
    page.wait_for_selector('#dc_title')
    page.evaluate("""() => {
      const unit={id:'u-test',imei:'001234567890123',imei2:'001234567890124',serialNo:'SN<&007'};
      App.S.units.push(unit);
      const sale=App.demoSale();
      sale.items=[{name:'Phone',unitId:unit.id,serial:unit.imei,qty:1,price:100,warranty:12}];
      const text=html=>new DOMParser().parseFromString(html,'text/html').body.textContent;
      const transfer=App.demoDocEntity('transfer');
      transfer.lines=[{name:'Phone',qty:1,newUnits:[{imei:unit.imei,imei2:unit.imei2,serial_no:unit.serialNo}]}];
      for(const template of ['brand','minimal','classic']){
        for(const [type,entity] of [['receipt',sale],['warranty',sale],['transfer',transfer],['80',sale]]){
          const value=text(type==='80'?App.receipt80(entity):App.renderDocForm(type,entity,{template}));
          for(const code of [unit.imei,unit.imei2,unit.serialNo]){
            if(value.split(code).length!==2)throw Error(type+' '+template+' missing or duplicate '+code);
          }
        }
        for(const type of Object.keys(App.DOC_FORMS)){
          for(const blank of [false,true]){
            const doc=App.demoDocEntity(type,blank);
            if(doc.id==='repair'||doc.customerId==='client')throw Error('real customer in preview');
            const value=text(App.renderDocForm(type,doc,{template}));
            if(!value.trim()||/undefined|NaN/.test(value))throw Error(type+' invalid sample');
          }
        }
      }
      for(const type of ['repair_intake','repair_order','repair_works','buyout','commission']){
        const doc={...App.demoDocEntity(type),unitId:unit.id,imei:unit.imei};
        const output=text(App.renderDocForm(type,doc));
        if(!output.includes(unit.serialNo)||!output.includes(unit.imei2))throw Error(type+' missing unit');
      }
      sale.items[0].serial='OLD-SN';
      const historical=text(App.receiptA4(sale));
      if(!historical.includes('OLD-SN')||historical.includes(unit.imei2))throw Error('mixed records');
    }""")
    page.fill('#dc_title','Мой чек')
    for key in ['warranty','repair_order','repair_intake','repair_works','buyout','commission','transfer','receipt']:
        page.select_option('#doc-kind', key)
        page.wait_for_selector('#docPrev')
        assert page.evaluate('document.querySelector("#main").scrollWidth<=innerWidth+1'), (key,width)
    assert page.input_value('#dc_title') == 'Мой чек'
    page.click('[data-act=docCopies][data-id="2"]')
    page.fill('#dc_ackText', 'Условия ' * 500)
    page.wait_for_function('''() => {
      const halves=document.querySelector('#docPrev').contentDocument.querySelectorAll('.twoup-half');
      return halves.length===2 && [...halves].every(e=>e.innerText.includes('Условия')&&e.scrollHeight<=e.clientHeight+1);
    }''', timeout=3500)
    page.click('[data-act=docPrev][data-id="80"]')
    page.click('[data-act=docPrevMode][data-id=blank]')
    page.click('[data-act=docPrintSample]')
    assert 'Мой чек' in page.frame_locator('#prv iframe').locator('h1').text_content()
    page.keyboard.press('Escape')
    page.select_option('#doc-kind', 'repair_intake')
    page.click('[data-act=docPrevMode][data-id="sample"]')
    page.fill('#dc_title', 'Приём ')
    page.select_option('#doc-macro', '{imei}')
    assert page.input_value('#dc_title') == 'Приём {imei}'
    page.wait_for_function('document.querySelector("#docPrev").contentDocument.body.innerText.includes("353912109482715")')
    # Capture settings payload locally. No production write or real printer.
    page.evaluate('''() => {
      App.S.settings[0] ||= {}; App.S.settings[0].docConfig={forms:{commission:{title:"Сохранить"}}};
      App.api.update=async(table,id,data)=>{window.savedTemplate=data};
      App.api.audit=async()=>{};
      App.reload=async()=>{};
    }''')
    page.click('[data-act=docTemplateSave]')
    page.wait_for_function('window.savedTemplate?.doc_config')
    forms=page.evaluate('window.savedTemplate.doc_config.forms')
    assert forms['commission']['title']=='Сохранить'
    assert forms['repair_intake']['title']=='Приём {imei}'
    assert not errors, errors
    page.close()
    print(width, 'document builder OK')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'])
        for width in (390, 1440, 320):
            verify(browser, width)
        browser.close()
