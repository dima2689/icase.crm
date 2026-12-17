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


def quick_receipt(browser):
    errors=[]
    p=setup(browser,390,'seller',errors,'/?ws=pos&openShift#pos')
    p.click('.t-product[data-id=product]')
    p.wait_for_function('App.pos.cart.length===1')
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
    p.click('.t-receive')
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
    p.evaluate('App.S.settings[0].approvals={sellerReceive:false}')
    p.click('#fiPost')
    assert 'права' in p.inner_text('#fiError') and not p.evaluate('calls.length')
    p.evaluate('App.S.settings[0].approvals.sellerReceive=true')
    p.click('#fiPost')
    p.wait_for_selector('#fiError')
    assert 'Нет ответа' in p.inner_text('#fiError') and p.is_disabled('.fi-qty')
    p.click('#modal [data-act=close]')
    p.click('.t-receive')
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
    p.evaluate('finish()')
    p.wait_for_selector('#fastIn',state='detached')
    assert 'QA-2' in p.inner_text('#toast') and '3 шт.' in p.inner_text('.t-product[data-id=product]')
    assert p.evaluate('App.rcvState().lines[0].qty===7 && App.pos.cart[0].qty===1')
    p.click('.t-receive')
    assert p.is_enabled('#fiQ') and p.is_disabled('#fiPost')
    p.click('#modal [data-act=close]')
    p.evaluate('App.S.settings[0].approvals={sellerReceive:false}; App.render(); App.ACT.quickReceive()')
    assert not p.locator('.t-receive,#fastIn').count()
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
        quick_receipt(b)
        check_invoice(b)
        for w in [390,1366,320]:
            check(b,w)
        b.close()
