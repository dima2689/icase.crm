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
    p.press('#rcvQ','Enter')
    assert p.evaluate('App.rcvState().lines.length===1')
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
    p.fill('[data-rl="0|cost"]','100.25')
    p.fill('[data-rl="0|price"]','150.50')
    assert float(amount('#rcvTt'))==300.75 and float(amount('#rcvRetail'))==451.50
    assert float(amount('#rcvMargin'))==150.75
    assert 'Без цены закупки' not in p.inner_text('.rcv-ready-box')
    p.locator('[data-act=rcvPayMode][data-id=split]').click()
    p.fill('[data-rp="0|amt"]','301')
    assert 'превышает' in p.inner_text('.rcv-ready-box')
    p.fill('[data-rp="0|amt"]','100')
    assert float(amount('#rcvDebt'))==200.75
    p.locator('[data-act=rcvPayMode][data-id=full]').click()
    p.fill('[data-rl="0|qty"]','2')
    assert float(amount('#rcvFullAmount'))==200.5
    p.locator('#receiptDetails summary').click()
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


if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        check_invoice(b)
        for w in [390,1366,320]:
            check(b,w)
        b.close()
