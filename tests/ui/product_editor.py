"""Browser round trip using the CRM row mapper and an isolated write transport."""
from crm_workflows import setup, os, sync_playwright

def check(browser,w):
    errors=[]
    p=setup(browser,w,'owner',errors,'/?ws=crm#stock')
    p.wait_for_selector('#stockQ')
    p.on("pageerror",lambda e: print(e.stack,flush=True))
    p.evaluate("""()=>{
      window.rows=[];window.posts=[];window.posted=null;
      App.api.insert=async(t,r)=>{if(t!=='products')throw Error(t);rows.push({...r,id:rows.length?r.id:'qa-card'});return rows.at(-1)};
      App.api.update=async(t,id,r)=>{if(t!=='products'||id!=='qa-card')throw Error(t);Object.assign(rows[0],r)};
      App.api.doc=async(h,lines)=>{posts.push([h,lines]);if(posts.length===1)throw Error('Сеть недоступна');
        posted={id:h.request_id,status:'posted',num:'QA'};return posted};
      App.api.audit=async()=>{};
      App.reload=async()=>{if(rows.length)App.S.products=rows.map(App.mapRow.products);return true};
      const orig=App.sb.from.bind(App.sb);
      App.sb.from=t=>t==='stock_docs'?{select(){return this},eq(){return this},async maybeSingle(){return {data:posted}}}:orig(t);
      App.ACT.newProduct()
    }""")
    save=p.locator('#modal [data-act=saveProduct]')
    def more():
        if not p.is_visible('#pMin'):p.click('.pmore summary')
    def fields(i):
        return dict(pName='Смартфон тестовый '+str(i),pBrand='Apple'+str(i),pModel='iPhone '+str(15+i),
          pMem=str(i*128)+' ГБ',pColor=['','Синий','Зелёный'][i],pBar='20000000000'+str(i),
          pSerial='QA1234567'+str(i),pSku='SKU-'+str(i),pMin=str(i),pWarr=str(i*6),pBatt=str(90+i),
          pDiag='Проверено '+str(i),pKit='Кабель '+str(i),pNote='Строка 1\nОписание '+str(i))
    def fill(i):
        more()
        p.select_option('#pCat','case' if i==1 else '')
        p.select_option('#pCond','Б/у хорошее' if i==1 else 'Восстановленный')
        for k,v in fields(i).items():
            p.fill('#'+k,v)
            p.press('#'+k,'Tab')
        for k,n in [('pPrice',1250),('pOld',1500),('pCost',800),('pAvito',1300)]:
            p.fill('#'+k,str(n*i)+',50')
        p.set_checked('#pSite',i==1)
        p.set_checked('#pOnAvito',i==2)
        assert p.locator('#modal').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    def verify(i):
        p.evaluate("App.ACT.openProduct('qa-card')")
        more()
        for k,v in fields(i).items():assert p.input_value('#'+k)==v,(k,p.input_value('#'+k),v)
        assert p.input_value('#pCat')==('case' if i==1 else '')
        assert p.input_value('#pCond')==('Б/у хорошее' if i==1 else 'Восстановленный')
        for k,n in [('pPrice',1250),('pOld',1500),('pCost',800),('pAvito',1300)]:
            assert p.evaluate('k=>App.num(App.val(k))',k)==n*i+.5,k
        assert p.is_checked('#pSite')==(i==1) and p.is_checked('#pOnAvito')==(i==2)
    p.check('#pTrack')
    assert not p.is_visible('#pQty') and not p.is_visible('#pSerial')
    p.uncheck('#pTrack')
    fill(1)
    p.fill('#pQty','1')
    p.select_option('#pWh','wh')
    save.click()
    p.wait_for_function('posts.length===1')
    save.click()
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate('posts.length===2 && rows.length===1'), 'retry skipped opening receipt'
    assert p.evaluate('posts[0][0].request_id && posts[0][0].request_id===posts[1][0].request_id && posts[1][0].wh_to==="wh" && posts[1][1][0].qty===1 && posts[1][1][0].cost===800.5')
    verify(1)
    fill(2)
    save.click()
    p.wait_for_selector('#scrim',state='hidden')
    verify(2)
    p.evaluate("""()=>{
      App.closeModal();App.ACT.newProduct();
      App.api.doc=async(h,lines)=>{posts.push([h,lines]);posted={id:h.request_id,status:'posted'};throw Error('Ответ потерян')};
    }""")
    p.fill('#pName','Проверка ответа')
    p.fill('#pQty','2')
    save.click()
    p.wait_for_selector('#productSaveStatus')
    save.click()
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate('posts.length===3 && rows.length===2'), 'replayed successful receipt'
    p.evaluate("""()=>{
      App.ACT.newProduct();
      const insert=App.api.insert;
      App.api.insert=async(t,r)=>{await insert(t,r);throw Object.assign(Error('Связь прервана'),{transport:true})};
      const from=App.sb.from;
      App.sb.from=t=>t==='products'?{select(){return this},eq(k,id){this.id=id;return this},
        async maybeSingle(){return {data:rows.find(r=>r.id===this.id)}}}:from(t);
    }""")
    p.fill('#pName','Поштучный товар')
    p.check('#pTrack')
    save.click()
    p.wait_for_selector('#productSaveStatus')
    save.click()
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate('posts.length===3 && rows.length===3 && rows[2].track_serial')
    p.evaluate("""()=>{
      App.ACT.openProduct(rows[2].id)
    }""")
    assert p.is_checked('#pTrack') and not p.is_visible('#pSerial')
    p.evaluate("""()=>{
      App.closeModal();App.me.role="manager";App.me.denied=["price","docPost"];
      App.api.update=async(t,id,patch)=>{window.restricted=patch};
      App.ACT.openProduct('qa-card')
    }""")
    assert p.is_disabled('#pCost') and p.is_disabled('#pPrice')
    p.fill('#pName','Только название')
    save.click()
    p.wait_for_selector('#scrim',state='hidden')
    assert p.evaluate('restricted.name==="Только название" && !["price","cost","old_price","avito_price"].some(k=>k in restricted)')
    p.evaluate("App.ACT.newProduct()")
    assert not p.locator('#pQty').count()
    assert not errors,errors
    p.close()
    print(w,'product editor OK',flush=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width in [320,390,1440]:check(browser,width)
        browser.close()
