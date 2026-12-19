"""Local browser fixtures, including network failure and rerendering during submission."""
from crm_workflows import os, setup, sync_playwright


def check_invoice(browser):
    errors=[]
    p=setup(browser,320,'owner',errors,'/?ws=crm&openShift#receive')
    p.wait_for_selector('#rcvQ')
    # OCR split the page into columns. Only the first line survived in plain text.
    p.evaluate('''()=>{
      const table=[['1','Чехол','2','шт','350,00','700,00'],
                   ['2','Кабель','З','шт','200,00','600,00'],
                   ['3','Чехол','1','шт','320,50','320,50'],
                   ['Всего','наименований','3'],['Итого','1620,50']];
      const words=table.flatMap((row,y)=>row.map((text,x)=>({text,bbox:{
        x0:x*200,x1:x*200+120,y0:y*50+x,y1:y*50+x+25
      }}))).sort((a,b)=>a.bbox.x0-b.bbox.x0);
      window.Tesseract={createWorker:async()=>({setParameters(){},recognize:async()=>({data:{
        text:'1 Чехол 2 шт 350,00 700,00',words
      }})})};
      for(const name of ['Чехол','Кабель'])App.S.products.push({...App.byId('products','product'),name,id:name});
      App.api.doc=async(head,lines)=>{window.saved=lines;return {id:'draft',num:'D'}};
    }''')
    p.click('#view [data-act=rcvScanDoc]')
    with p.expect_file_chooser() as fc:
        p.click('[data-act=ocrCamera]')
    fc.value.set_files({'name':'invoice.png','mimeType':'image/png','buffer':p.screenshot()})
    p.wait_for_selector('#ocrApplyBtn')
    assert p.inner_text('#ocrSumCnt')=='3' and p.inner_text('#ocrSumQty')=='6'
    assert p.locator('.ocr-summary-bar.ok').count()==1
    assert p.locator('#modal').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    p.click('[data-ocr="1|on"]')
    assert 'выбрано 2' in p.inner_text('#ocrSumCheck') and 'Расхождение' in p.inner_text('#ocrSumCheck')
    p.click('[data-ocr="1|on"]')
    p.click('#ocrApplyBtn')
    p.wait_for_selector('[data-rcv-index="2"]')
    p.click('[data-act=rcvDraft]')
    p.wait_for_function('window.saved?.length===3')
    assert p.evaluate('saved.map(r=>[r.product_id,r.qty,r.cost])')==[
        ['Чехол',2,350],['Кабель',3,200],['Чехол',1,320.50]]
    assert not errors,errors
    p.close()
    print('photo to draft OK',flush=True)


def check(browser, width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=crm&openShift#receive')
    p.wait_for_selector('#rcvQ')
    def action(key):
        return p.locator(f'#view [data-act="{key}"]')
    def tab(k):
        p.locator(f'[data-act=rcvTab][data-id={k}]').click()
    def scan():
        p.fill('#rcvQ','100101')
        p.press('#rcvQ','Enter')
        p.wait_for_selector('[data-rl="0|qty"]')
    def amount(selector):
        return ''.join(p.inner_text(selector).split()).replace('₽','').replace(',','.')
    def check_layout():
        assert p.evaluate("""()=>{
          const search=document.querySelector('#rcvQ').getBoundingClientRect();
          return search.bottom<=innerHeight && document.documentElement.scrollWidth<=innerWidth+1 &&
            [...document.querySelectorAll('[data-act=rcvTab]')].every(t=>t.getBoundingClientRect().right<=innerWidth)
        }""")
    check_layout()
    p.evaluate("""()=>{
      App.S.products.push({...App.byId('products','product'),id:'second',name:'Чехол запасной',barcode:'22222'});
      App.ui.rcvDrafts=[{id:'draft',whTo:'wh',num:'QA',lines:[{productId:'product',qty:1,cost:99}]}];
      App.ACT.rcvDraftOpen('draft');
    }""")
    action('rcvDel').click()
    assert action('rcvClear').is_enabled()
    action('rcvClear').click()
    p.click('#modal [data-act=close]')
    assert p.evaluate("App.rcvState().draftId==='draft'")
    action('rcvClear').click()
    p.click('#modal [data-act=rcvClearConfirm]')
    assert p.evaluate('!App.rcvState().draftId')
    p.fill('#rcvQ','Чехол')
    p.evaluate('App.render()')
    p.press('#rcvQ','Enter')
    assert p.input_value('#rcvQ')=='Чехол' and p.locator('[data-rpick=second]').is_visible()
    p.press('#rcvQ','ArrowDown')
    selected=p.locator('#rcvPick .selected').get_attribute('data-rpick')
    p.evaluate('App.render()')
    assert p.locator('#rcvPick .selected').get_attribute('data-rpick')==selected
    p.press('#rcvQ','Enter')
    assert p.evaluate('App.rcvState().lines.map(l=>l.productId)')==[selected]
    action('rcvDel').click()
    p.select_option('#rcvWh','svc')
    assert not action('rcvDevice').count()
    assert not p.locator('#rcvDef').count()
    assert action('rcvNewItem').all_text_contents()==['Новая запчасть']
    p.fill('#rcvQ','Чехол')
    assert not p.locator('#rcvPick [data-rpick=product]').count()
    p.evaluate("""()=>App.S.products.push({id:'spare',name:'Дисплей',stock:{svc:0},price:300,barcode:'200505'})""")
    p.fill('#rcvQ','Дисплей')
    p.press('#rcvQ','Enter')
    assert p.evaluate("App.rcvState().lines[0].productId==='spare'")
    p.select_option('#rcvWh','wh')
    assert p.input_value('#rcvWh')=='svc'
    action('rcvDel').click()
    p.select_option('#rcvWh','wh')
    p.select_option('#rcvSup','supplier')
    scan()
    check_layout()
    assert action('rcvPost').count()==1
    p.fill('[data-rl="0|qty"]','3')
    p.fill('[data-rl="0|cost"]','1 00,25')
    assert 'Строка 1' in p.inner_text('.rcv-ready-box') and p.inner_text('#rcvTt')=='—'
    assert p.inner_text('[data-lsum="0"]')=='—' and p.inner_text('#rcvDebt')=='—'
    p.fill('[data-rl="0|cost"]','100,25')
    p.fill('[data-rl="0|price"]','150.50')
    assert float(amount('#rcvTt'))==300.75 and float(amount('#rcvRetail'))==451.50
    assert float(amount('#rcvMargin'))==150.75
    assert 'Без цены закупки' not in p.inner_text('.rcv-ready-box')
    p.locator('[data-act=rcvPayMode][data-id=split]').click()
    p.fill('[data-rp="0|amt"]','1 00')
    assert p.inner_text('#rcvDebt')=='—' and p.inner_text('#rcvPd')=='—'
    p.click('[data-act=rcvPayRest]')
    assert p.input_value('[data-rp="0|amt"]')=='1 00'
    p.fill('[data-rp="0|amt"]','301')
    assert 'превышает' in p.inner_text('.rcv-ready-box')
    p.fill('[data-rp="0|amt"]','100')
    assert float(amount('#rcvDebt'))==200.75
    p.locator('[data-act=rcvPayMode][data-id=full]').click()
    p.fill('[data-rl="0|qty"]','2')
    assert float(amount('#rcvFullAmount'))==200.5
    p.locator('#receiptDetails summary').click()
    p.fill('#rcvExtra','1.005')
    assert 'доставки' in p.inner_text('#rcvCheck') and p.inner_text('#rcvFullAmount')=='—'
    p.fill('#rcvExtra','120')
    assert 'ниже закупки' in p.inner_text('[data-mk="0"]')
    assert '160,25' in p.inner_text('[data-ld="0"]')
    assert float(amount('#rcvFullAmount'))==320.5
    p.fill('#rcvExtra','')
    assert 'ниже закупки' not in p.inner_text('[data-mk="0"]')
    p.evaluate("""()=>{
      App.S.docs=[{id:'old',num:'TEST-41',type:'in',status:'posted',whTo:'wh',invoice:'INV-987',
        lines:[{productId:'product',qty:7,cost:200}],createdAt:new Date().toISOString()}];
    }""")
    tab('history')
    p.fill('#rcvHistoryQ','missing')
    assert not action('rcvRepeatDoc').count()
    p.fill('#rcvHistoryQ','INV-987')
    action('rcvRepeatDoc').click()
    assert p.evaluate("App.rcvState().lines[0].qty===2")
    tab('work')
    p.reload()
    p.wait_for_selector('[data-rl="0|qty"]')
    assert p.input_value('[data-rl="0|qty"]')=='2'
    p.evaluate("""()=>{
      window.calls=[];
      App.api.doc=async(head,lines,post)=>{
        calls.push({head,lines,post});
        if(calls.length===1)throw Error("Сеть недоступна");
        await new Promise(r=>window.finish=r);
        return {id:head.request_id,num:'QA-1'};
      };
      App.reload=async keys=>{if(keys?.includes("porders")&&keys.includes("tasks"))throw Error("Нет сети");return true};
    }""")
    action('rcvPost').click()
    p.wait_for_function('calls.length===1')
    assert p.input_value('[data-rl="0|qty"]')=='2'
    action('rcvPost').click()
    p.wait_for_function("!!window.finish")
    p.evaluate('App.render()')
    assert p.evaluate("""async()=>{
      await App.ACT.rcvDraft('',document.createElement('button'));
      return calls.length===2 && calls[0].head.request_id===calls[1].head.request_id &&
        calls[1].head.payments[0].amount===200.50 && calls[1].post &&
        document.querySelector('[data-rl]').closest('[inert],:disabled')!==null
    }""")
    p.evaluate('finish()')
    p.wait_for_selector('#modal .tiles')
    assert 'QA-1' in p.inner_text('#modal') and p.evaluate('!App.rcvState().lines.length')
    assert 'обновить остатки' in p.inner_text('#modal')
    p.click('#modal [data-act=close]')
    p.evaluate("""()=>{
      App.S.porders=[{id:'po',num:'З-51',supplierId:'supplier',whId:'wh',status:'partial',
        lines:[{productId:'product',qty:8,cost:260,received:3}]}];
    }""")
    scan()
    tab('queue')
    action('poReceive').click()
    assert p.evaluate("App.rcvState().lines[0].qty===1 && !App.rcvState().poId")
    action('poReceive').click()
    p.wait_for_selector('[data-rl="0|qty"]')
    assert p.input_value('[data-rl="0|qty"]')=='5'
    assert p.input_value('#rcvSup')=='supplier' and p.evaluate("App.rcvState().poId==='po'")
    action('rcvPoOff').click()
    assert p.evaluate("!App.rcvState().poId && App.rcvState().lines[0].qty===5")
    assert 'по заказу' not in p.inner_text('.rcv-line')
    assert not errors,errors
    p.close()
    print(width,'receipt OK',flush=True)


def serial_receipt(browser,width,role):
    errors=[]
    p=setup(browser,width,role,errors,'/?ws=crm#receive')
    p.wait_for_selector('#rcvQ')
    p.evaluate('''()=>{
      const {S}=App;
      S.products=[...S.products,{...S.products[0],name:'iPhone 16',id:'phone',trackSerial:true,categoryId:''}];
      S.units=[{id:'old',productId:'phone',status:'returned_supplier',imei:'490154203237518',
        imei2:'356938035643809',serialNo:'TST12345'}];
      App.rcvLoad({wh:'wh',lines:[{productId:'phone',qty:2,cost:90000}]});
      window.calls=[];App.api.doc=async(head,lines)=>{calls.push(lines);return {id:'posted',num:'ПР-64'}};
      App.reload=async()=>true;App.render();
    }''')
    def scan(value):
        p.fill('#rscan_0',value)
        p.press('#rscan_0','Enter')
    scan('356938035643809 490154203237518 tst12345')
    assert p.locator('.runit').count()==1
    assert 'под другим кодом' in p.inner_text('#rscan_0_error')
    p.evaluate('''()=>{App.S.units.push({...App.S.units[0],id:'other',imei:'123456789012347',imei2:null})}''')
    scan('TST12345')
    assert 'нескольких устройств' in p.inner_text('#rscan_0_error')
    p.evaluate('''()=>{App.S.units.pop();App.rcvState().lines[0].units.push({imei:'356938035643809'});App.render()}''')
    p.click('[data-act=rcvPost]')
    assert not p.evaluate('calls.length') and 'в другом поле' in p.inner_text('#toast')
    p.evaluate('''()=>{App.rcvState().lines[0].units[1]={serial_no:'TST12345'};App.render()}''')
    p.click('[data-act=rcvPost]')
    assert not p.evaluate('calls.length') and 'уже добавлено' in p.inner_text('#toast')
    p.click('[data-act=rcvUnitDel][data-id="0|1"]')
    p.evaluate("App.S.units[0].status='in_transit'")
    p.click('[data-act=rcvPost]')
    assert not p.evaluate('calls.length') and 'в пути' in p.inner_text('#toast')
    p.evaluate("App.S.units[0].status='sold'")
    p.click('[data-act=rcvPost]')
    assert not p.evaluate('calls.length') and 'изменились' in p.inner_text('#toast')
    p.click('[data-act=rcvUnitDel][data-id="0|0"]')
    p.evaluate("App.S.units[0].saleItemId=17")
    scan('356938035643809')
    p.wait_for_selector('[data-act=rcvSoldGo]')
    p.evaluate("App.S.units[0].saleItemId=18")
    p.click('[data-act=rcvSoldGo]')
    assert not p.locator('.runit').count() and 'изменились' in p.inner_text('#toast')
    scan('356938035643809')
    p.click('[data-act=rcvSoldGo]')
    assert p.locator('.runit').count()==1
    scan('123456789012347')
    toggle='[data-act=rcvUnitToggle][data-id="0|1"]'
    p.click(toggle)
    second='[data-alias=imei2]'
    serial='[data-alias=serial_no]'
    p.fill(second,'123456789012347');p.press(second,'Enter')
    assert 'повторяется' in p.inner_text('.runit-labels [role=alert]')
    p.fill(second,'356938035643809');p.press(second,'Enter')
    assert 'паспорте' in p.inner_text('.runit-labels [role=alert]')
    p.click('[data-act=rcvPost]')
    assert not p.evaluate('calls.length')
    p.fill(second,'359999999999998');p.press(second,'Enter')
    assert p.evaluate('document.activeElement.dataset.alias')=='serial_no'
    p.fill(serial,'qa-phone179');p.press(serial,'Enter')
    assert p.evaluate('document.activeElement.id')=='rscan_0'
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    p.click(toggle)
    assert 'QA-PHONE179' in p.inner_text('.runit-list')
    scan('359999999999998')
    assert p.locator('.runit').count()==2 and 'уже есть' in p.inner_text('#rscan_0_error')
    p.click('[data-act=rcvPost]')
    p.wait_for_selector('#modal .tiles')
    old,new=p.evaluate('calls[0][0].new_units')
    assert old['imei']=='490154203237518' and old['expected_unit']=='old'
    assert old['expected_sale']=='18' and old['expected_status']=='sold'
    assert new['imei']=='123456789012347' and new['imei2']=='359999999999998' and new['serial_no']=='QA-PHONE179' and new['expected_unit'] is None
    assert not errors,errors
    p.close()
    print(width,role,'serial receipt OK',flush=True)


def sheet_receipt(browser,width,role):
    errors=[]
    p=setup(browser,width,role,errors,'/?ws=crm#receive')
    p.wait_for_selector('#rcvQ')
    p.evaluate('''()=>{
      App.S.products.push({...App.S.products[0],id:'phone',name:'iPhone 16',trackSerial:true,categoryId:''});
      App.S.units=[{id:'known',productId:'phone',status:'sold',imei2:'356938035643809',serialNo:'OLD'}];
      App.rcvLoad({wh:'wh',lines:[{productId:'phone',qty:2,cost:90000}]});
      window.calls=[];App.api.doc=async(head,lines)=>{calls.push(lines);return {id:'posted',num:'ПР-180'}};
      App.reload=async()=>true;App.render();
    }''')
    text='S/N\tIMEI 1\tIMEI 2\nqa-a\t490154203237518\t359999999999998\n\nqa-b\t123456789012347\t'
    p.locator('#rscan_0').evaluate('''(el,text)=>{
      const data=new DataTransfer();data.setData('text/plain',text);
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    }''',text)
    assert p.is_enabled('#sheetAdd') and p.locator('.sheet-row').count()==2
    assert 'QA-B' in p.inner_text('#sheetPreview') and not p.is_visible('#sheetLayout')
    assert p.locator('#modal').evaluate('m=>m.scrollWidth<=m.clientWidth+1')
    assert not p.locator('.runit').count()
    for bad,issue in [('359999999999998','повторяет'),('QA-A','повторяет'),('356938035643809','уже есть в базе')]:
        p.fill('#sheetText',text.replace('qa-b',bad))
        assert p.is_disabled('#sheetAdd') and issue in p.inner_text('#sheetErrors') and 'Строка 4' in p.inner_text('#sheetErrors')
    p.fill('#sheetText','490154203237518,123456789012347')
    assert p.is_disabled('#sheetAdd')
    p.select_option('#sheetLayout','list')
    assert p.locator('.sheet-row').count()==2 and p.is_enabled('#sheetAdd')
    p.select_option('#sheetLayout','auto')
    assert p.locator('.sheet-row').count()==1 and p.is_enabled('#sheetAdd')
    for bad in ['IMEI;IMEI\n490154203237518;123456789012347','IMEI,S/N\n,missing','490154203237518;490154203237519','490154203237518;;;extra']:
        p.fill('#sheetText',bad)
        assert p.is_disabled('#sheetAdd') and p.inner_text('#sheetErrors')
    p.fill('#sheetText','"490154203237518";qa-a')
    p.select_option('#sheetLayout','sn')
    assert p.is_enabled('#sheetAdd') and 'QA-A' in p.inner_text('#sheetPreview')
    p.keyboard.press('Escape')
    assert not p.locator('.runit').count()
    p.click('[data-act=rcvSheet]')
    p.fill('#sheetText',text)
    p.evaluate("App.S.units[0].serialNo='QA-B'")
    p.click('#sheetAdd')
    assert p.is_disabled('#sheetAdd') and not p.locator('.runit').count()
    p.evaluate("App.S.units[0].serialNo='OLD'")
    p.fill('#sheetText',text+'\n')
    p.click('#sheetAdd')
    assert p.locator('.runit').count()==2 and not p.evaluate('calls.length')
    p.click('[data-act=rcvSheet]')
    p.fill('#sheetText','354999999999993,,qa-b')
    p.select_option('#sheetLayout','auto')
    assert p.is_disabled('#sheetAdd') and 'уже есть в приёмке' in p.inner_text('#sheetErrors')
    p.click('#modal .acts [data-act=close]')
    p.click('[data-act=rcvPost]')
    p.wait_for_selector('#modal .tiles')
    line=p.evaluate('calls[0][0]')
    a,b=line['new_units']
    assert line['qty']==2 and a['imei']=='490154203237518' and a['imei2']=='359999999999998' and a['serial_no']=='QA-A'
    assert 'imei2' not in b and b['serial_no']=='QA-B' and a['expected_unit'] is None and b['expected_unit'] is None
    assert not errors,errors
    p.close()
    print(width,role,'Excel receipt OK',flush=True)


def order_receipt(browser,width,role):
    errors=[]
    p=setup(browser,width,role,errors,'/?ws=crm#receive')
    p.wait_for_selector('#rcvQ')
    p.evaluate('''()=>{
      const S=App.S;
      S.products=[...S.products,...['iPhone 16','AirPods Pro'].map((name,i)=>({
        ...S.products[0],name,id:'serial'+i,trackSerial:true,categoryId:'',barcode:''}))];
      S.units[0].imei2='356938035643809';
      S.porders=[{id:'po',num:'ЗП-64',supplierId:'supplier',whId:'wh',status:'partial',lines:[
        {productId:'serial0',qty:3,received:1,cost:90000},
        {productId:'serial1',qty:1,cost:12000},
        {productId:'product',qty:1,cost:100},{productId:'product',qty:2,cost:110}]}];
      window.calls=[];App.api.doc=async(head,lines,post)=>{calls.push({head,lines,post});return {id:'posted',num:'ПР-64'}};
      App.reload=async()=>true;
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.copied=t}});
    }''')
    p.click('[data-act=rcvTab][data-id=queue]')
    p.click('[data-act=poReceive]')
    match=p.locator('.rcv-match')
    assert '3 из 6' in match.inner_text(),match.inner_text()
    p.click('[data-act=rcvLocate][data-id=serial0]')
    assert p.evaluate("document.activeElement.id==='rscan_0'")
    p.fill('#rscan_0','490154203237518 490154203237519 490154203237518 356938035643809')
    p.press('#rscan_0','Enter')
    msg=p.inner_text('#rscan_0_error')
    assert 'контрольная' in msg and 'уже есть' in msg and 'складе' in msg,msg
    assert p.locator('.runit').count()==1 and '4 из 6' in match.inner_text()
    assert p.locator('[data-act=rcvLineFilter][data-id=imei]').inner_text().endswith('2')
    qty='[data-rl="3|qty"]'
    p.fill(qty,'4')
    assert '6 из 6' in match.inner_text() and 'Лишних: 2' in match.inner_text()
    p.click('[data-act=rcvPost]')
    assert not p.evaluate('calls.length')
    p.fill(qty,'2')
    p.fill('[data-rl="3|cost"]','110,01')
    assert '0,02' in match.inner_text(),match.inner_text()
    p.click('[data-act=rcvDel][data-id="1"]')
    assert 'AirPods Pro' in match.inner_text() and '4 из 6' in match.inner_text()
    p.click('[data-act=rcvLocate][data-id=serial1]')
    assert p.evaluate("document.activeElement.id==='rscan_3'")
    p.click('[data-act=rcvCopyDiff]')
    assert p.evaluate("copied.includes('ЗП-64') && copied.includes('AirPods Pro') && !copied.includes('490154203237518')")
    p.select_option('#rcvSup','')
    p.click('[data-act=rcvPost]')
    assert 'Поставщик не совпадает' in match.inner_text() and not p.evaluate('calls.length')
    p.select_option('#rcvSup','supplier')
    assert p.evaluate('''()=>[...document.querySelectorAll('.rcv-match,.rcv-match-list,.rcv-match-tools')].every(
      el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1)''')
    p.click('[data-act=rcvPost]')
    assert not p.evaluate('calls.length') and 'частично' in p.inner_text('[data-act=rcvPost]')
    p.click('[data-act=rcvPost]')
    p.wait_for_selector('#modal .tiles')
    doc,=p.evaluate('calls')
    assert doc['post'] and doc['head']['po_id']=='po'
    assert [l['qty'] for l in doc['lines']]==[1,1,2] and doc['lines'][2]['cost']==110.01
    p.click('#modal [data-act=close]')
    p.evaluate('''()=>{
      App.ui.rcvDrafts=[{id:'partial',whTo:'wh',supplierId:'supplier',num:'QA',poId:'po',lines:[
        {productId:'serial0',qty:1,cost:90000,newUnits:[{imei:'490154203237518'}]},
        {productId:'product',qty:1,cost:100},{productId:'serial1',qty:0,cost:12000}]}];
      App.ACT.rcvDraftOpen('partial');
    }''')
    assert p.locator('[data-act=rcvLineFilter][data-id=imei]').inner_text().endswith('2')
    p.fill('#rcvQ','490154203237518')
    p.press('#rcvQ','Enter')
    assert 'уже есть' in p.inner_text('#rscan_0_error')
    p.click('.rcv-add-menu summary')
    p.click('[data-act=rcvBulkModal]')
    p.select_option('#rcvTarget','2')
    p.fill('#rcvBulkTxt','SN-ABC sn-abc 490154203237518')
    p.click('[data-act=rcvBulkRun]')
    assert 'уже есть' in p.inner_text('#rscan_2_error') and '3 из 6' in match.inner_text()
    p.click('[data-act=rcvQty][data-id="1|-1"]')
    assert '2 из 6' in match.inner_text()
    p.evaluate('App.S.porders[0].lines[0].received=2')
    p.click('[data-act=rcvRefreshPo]')
    assert '2 из 5' in match.inner_text()
    p.click('[data-act=rcvPost]')
    p.click('[data-act=rcvPost]')
    p.wait_for_selector('#modal .tiles')
    assert p.evaluate('calls[1].lines.map(l=>l.product_id)')==['serial0','serial1']
    assert not errors,errors
    p.close()
    print(width,role,'purchase order receipt OK',flush=True)


def quick_receipt(browser):
    errors=[]
    p=setup(browser,390,'seller',errors,'/?ws=pos&openShift#pos')
    p.click('.mp-product[data-id=product]')
    p.wait_for_function('App.pos.cart.length===1')
    p.click('[data-act=menu]:visible')
    assert not p.locator('#rail [data-act=quickReceive]').count()
    p.keyboard.press('Escape')
    p.evaluate("App.changeWorkspace('crm','stock')")
    p.wait_for_selector('.stock-receive[data-id=product]')
    p.evaluate('''()=>{
      const s=App.S;
      s.products[0].lastCost=123.45;
      s.products.push({id:'phone',name:'iPhone 16',memory:'128 ГБ',trackSerial:true,barcode:'100102'},
        {id:'buds',name:'AirPods',trackSerial:true,sku:'AP2'},
        {id:'blocked',name:'Архив',archived:true},{id:'part',name:'Запчасть',stock:{svc:3}},
        {id:'service',name:'Услуга',isService:true});
      App.rcvState().lines=[{productId:'product',qty:7}];
      // The reconnect fetch must see the same products as the initial scan.
      const from=App.sb.from,devices=s.products.slice(1,3).map(p=>({...p,track_serial:true}));
      App.sb.from=name=>{
        const query=from(name);
        if(name==='products'){
          const read=query.then.bind(query);
          query.then=resolve=>read(result=>resolve({...result,data:[...result.data,...devices]}));
        }
        return query;
      };
      window.calls=[];
      App.api.doc=async(head,lines,post)=>{
        calls.push({head,lines,post});
        if(calls.length===1)throw Object.assign(Error('Сеть'),{transport:true});
        await new Promise(r=>window.finish=r);
        changeStock(4);return {id:head.request_id,num:'QA-2'};
      };
      App.scan=({onCode})=>onCode(window.nextCode);
    }''')
    p.evaluate('App.ACT.quickReceive()')
    assert p.locator('#fiHits button').count()==3
    p.evaluate("window.nextCode='100101'")
    p.click('.fi-search .scanbtn')
    assert p.input_value('.fi-qty')=='1'
    assert not p.locator('.fi-cost,#fiWh').count() and '123' not in p.inner_text('#modal')
    p.fill('.fi-qty','1,5')
    p.click('#fiPost')
    assert 'Целое' in p.inner_text('#fiError')
    p.fill('.fi-qty','1')
    for code in ['100101','AP2']:
        p.fill('#fiQ',code)
        p.press('#fiQ','Enter')
    assert p.input_value('.fi-qty')=='2'
    p.fill('.fi-serial textarea','abcd ABCD')
    p.click('#fiPost')
    assert 'Повторяется' in p.inner_text('#fiError')
    p.fill('.fi-serial textarea','abcd')
    p.fill('#fiQ','100102')
    p.press('#fiQ','Enter')
    for code,issue in [('', 'Укажите IMEI'),('490154203237519','контрольная'),('123456789012347','уже есть')]:
        p.locator('.fi-serial textarea').first.fill(code)
        p.click('#fiPost')
        assert issue in p.inner_text('#fiError'),p.inner_text('#modal')
    p.locator('.fi-serial textarea').first.fill('')
    p.evaluate("window.nextCode='490154203237518'")
    p.locator('.fi-serial .scanbtn').first.click()
    assert 'Принять 4 шт.' in p.inner_text('#fiPost')
    area=p.locator('.fi-serial textarea').first
    area.fill('490154203237518\t359999999999998')
    p.click('#fiPost')
    assert 'заголовки' in p.inner_text('#fiError') and not p.evaluate('calls.length')
    area.fill('IMEI;IMEI 2;S/N\n490154203237518;359999999999998;abcd')
    p.click('#fiPost')
    assert 'уже есть' in p.inner_text('#fiError') and not p.evaluate('calls.length')
    area.fill('IMEI;IMEI 2;S/N\n490154203237518;359999999999998;qa-c')
    assert 'Принять 4 шт.' in p.inner_text('#fiPost')
    p.evaluate('App.S.settings[0].approvals={sellerReceive:false}')
    p.click('#fiPost')
    assert 'права' in p.inner_text('#fiError') and not p.evaluate('calls.length')
    p.evaluate('App.S.settings[0].approvals.sellerReceive=true')
    p.click('#fiPost')
    p.wait_for_selector('#fiError')
    assert 'Нет ответа' in p.inner_text('#fiError') and p.is_disabled('.fi-qty')
    p.click('#modal [data-act=close]')
    p.click('.stock-receive[data-id=product]')
    assert 'Проверить и повторить' in p.inner_text('#fiPost') and '2 шт.' in p.inner_text('#fiRows')
    assert not p.is_visible('.fi-search')
    p.context.set_offline(True)
    p.click('#fiPost')
    assert 'подключение' in p.inner_text('#fiError') and p.evaluate('calls.length===1')
    p.context.set_offline(False)
    p.wait_for_function('navigator.onLine')
    p.click('#fiPost')
    p.wait_for_function('!!window.finish')
    p.evaluate('App.render(); App.closeModal(); document.querySelector("#fiPost").click()')
    assert p.is_disabled('#fiPost')
    a,b=p.evaluate('calls')
    assert a==b and a['post'] and a['head']['wh_to']=='wh' and a['head']['type']=='in'
    case,buds,phone=a['lines']
    assert case['qty']==2 and all(x['cost']==0 and x['sale_price'] is None for x in a['lines'])
    assert buds['new_units'][0]['serial_no']=='ABCD' and phone['new_units'][0]['imei']=='490154203237518'
    assert phone['qty']==1 and phone['new_units'][0]['serial_no']=='QA-C' and phone['new_units'][0]['imei2']=='359999999999998'
    p.evaluate('finish()')
    p.wait_for_selector('#fastIn',state='detached')
    assert 'QA-2' in p.inner_text('#toast') and p.evaluate("App.qtyIn(App.byId('products','product'),'wh')===4")
    assert p.evaluate('App.rcvState().lines[0].qty===7 && App.pos.cart[0].qty===1')
    p.evaluate('App.ACT.quickReceive()')
    assert p.is_enabled('#fiQ') and p.is_disabled('#fiPost')
    p.click('#modal [data-act=close]')
    p.evaluate('App.S.settings[0].approvals={sellerReceive:false}; App.render(); App.ACT.quickReceive()')
    assert not p.locator('#fastIn').count()
    assert not p.locator('.stock-receive').count()
    p.evaluate("App.changeWorkspace('pos','pos')")
    assert p.inner_text('.mp-product[data-id=product] .mp-stock').strip()=='3'
    p.close()

    for width in [320,961,1024,1366]:
        p=setup(browser,width,'owner',errors,'/?ws=crm&openShift#stock')
        p.evaluate('''()=>{
          App.S.products[0].lastCost=105.25;
          window.calls=[];
          App.api.doc=async(head,lines)=>{
            calls.push({head,lines});
            if(innerWidth>500)return {num:'QA-3'};
            App.sb.from=()=>({select(){return this},eq(){return this},maybeSingle:async()=>({
              data:{id:head.request_id,num:'QA-3',status:'posted'}})});
            throw Object.assign(Error('Потеря ответа'),{transport:true});
          };
          App.reload=async()=>false;
        }''')
        p.click('.stock-receive[data-id=product]')
        assert p.input_value('.fi-cost')=='105.25'
        p.fill('.fi-cost','1 05,25')
        assert '₽' not in p.inner_text('#fiPost')
        p.click('#fiPost')
        assert p.inner_text('#fiError') and not p.evaluate('calls.length')
        p.fill('.fi-cost','105,25')
        assert '105,25' in p.inner_text('#fiPost')
        p.evaluate('App.S.warehouses[0].active=false')
        p.click('#fiPost')
        assert 'склад' in p.inner_text('#fiError') and not p.evaluate('calls.length')
        p.evaluate('App.S.warehouses[0].active=true')
        assert p.evaluate('''()=>[...document.querySelectorAll('#modal,.stock-col-qty,#fastIn')]
            .every(el=>el.scrollWidth<=el.clientWidth+1)''')
        p.click('#fiPost')
        p.wait_for_selector('#fastIn',state='detached')
        assert 'QA-3' in p.inner_text('#toast') and 'не обновились' in p.inner_text('#toast')
        assert p.evaluate('calls.length===1 && calls[0].lines[0].cost===105.25 && calls[0].lines[0].qty===1')
        p.close()
    p=setup(browser,390,'owner',errors,'/?ws=crm#stock')
    p.click('.stock-receive[data-id=product]')
    p.fill('.fi-cost','2 000,01')
    p.evaluate('''()=>{App.api.doc=async()=>{throw Object.assign(Error('Сеть'),{transport:true})}}''')
    p.click('#fiPost')
    p.wait_for_selector('#fiError')
    p.reload()
    p.wait_for_selector('.stock-receive[data-id=product]')
    p.evaluate('''()=>{
      window.key='icase_quick_in:'+App.me.id;
      window.saved=sessionStorage.getItem(key);
      sessionStorage.setItem(key,'{');
    }''')
    p.click('.stock-receive[data-id=product]')
    assert 'восстановить' in p.inner_text('#toast') and not p.locator('#fastIn').count()
    p.evaluate('sessionStorage.setItem(key,saved);window.pt=App.me.pointId;App.me.pointId="other"')
    p.click('.stock-receive[data-id=product]')
    assert 'точка или права' in p.inner_text('#toast') and not p.locator('#fastIn').count()
    p.evaluate('App.me.pointId=pt')
    p.click('.stock-receive[data-id=product]')
    assert 'Проверить и повторить' in p.inner_text('#fiPost')
    p.evaluate('''()=>{
      App.api.doc=async(head,lines)=>{window.retry=lines;throw Error('Товар снят с продажи')};
      window.from=App.sb.from;
      App.sb.from=name=>name==='stock_docs'?{select(){return this},eq(){return this},maybeSingle:async()=>({error:Error('Нет доступа к документам')})}:from(name);
    }''')
    p.click('#fiPost')
    assert 'Нет доступа' in p.inner_text('#fiError') and p.evaluate('!window.retry && sessionStorage.getItem(key)===saved')
    p.evaluate('App.sb.from=from')
    p.click('#fiPost')
    p.wait_for_function('window.retry?.length===1')
    assert p.evaluate('retry[0].cost===2000.01') and p.is_disabled('#fiPost')
    assert 'снят с продажи' in p.inner_text('#fiError')
    p.click('#modal [data-act=close]')
    p.click('.stock-receive[data-id=product]')
    assert p.is_enabled('#fiQ')
    p.close()
    assert not errors,errors
    print('Quick receipt OK',flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        sheet_receipt(b,320,'owner')
        sheet_receipt(b,1366,'storekeeper')
        serial_receipt(b,320,'owner')
        serial_receipt(b,1366,'storekeeper')
        order_receipt(b,320,'owner')
        order_receipt(b,1366,'storekeeper')
        quick_receipt(b)
        check_invoice(b)
        for w in [390,1366,320]:
            check(b,w)
        b.close()
