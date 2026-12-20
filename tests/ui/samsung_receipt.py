"""Isolated receiving UI. No external lookup or write."""
from base64 import b64decode
from cashier_checkout import TYPES
from crm_workflows import os, setup, sync_playwright


TYPES['.gz']='application/gzip'

def run(browser, width):
    errors=[]
    p=setup(browser,width,'owner',errors,'/?ws=crm#receive')
    p.set_default_timeout(4500)
    p.wait_for_selector('#rcvQ')
    p.click('.rcv-add-menu summary')
    p.click('[data-act=rcvIphone]')
    assert p.get_attribute('#sgCamera','capture')=='environment'
    image=p.evaluate("""()=>{
      const c=document.createElement('canvas'),ctx=c.getContext('2d');
      c.width=960;c.height=550;ctx.fillStyle='white';ctx.fillRect(0,0,960,550);
      ctx.fillStyle='black';ctx.font='44px Arial';
      ['iPhone 16 Pro Max','MY123LL/A','256 GB','Natural Titanium',
       'IMEI/MEID: 490154203237518','IMEI2: 356938035643809','(S) Serial No. RF8X1234567']
        .forEach((line,i)=>ctx.fillText(line,40,65+i*70));
      return c.toDataURL().split(',')[1];
    }""")
    p.locator('#sgFile').set_input_files({'name':'box.png','mimeType':'image/png','buffer':b64decode(image)})
    p.wait_for_function('document.querySelector("#sgPhotoStatus").textContent.match(/Сверьте|Не удалось|расходится|противоречивые|истекло/)',timeout=50000)
    values=[p.input_value('#sg'+key) for key in ['Model','Memory','Color','Imei','Second','Serial']]
    assert values==['iPhone 16 Pro Max','256 ГБ','Natural Titanium','490154203237518','356938035643809','RF8X1234567'],(values,p.inner_text('#sgPhotoStatus'))
    assert p.input_value('#niBrand')=='Apple'
    assert p.input_value('#niName')=='iPhone 16 Pro Max 256 ГБ Natural Titanium'
    assert p.locator('#modal').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    p.evaluate("""()=>{
      window.iphoneWrites=[];
      App.api.insertAndCache=async(table,data)=>{
        if(table!=='products')throw Error(table);
        iphoneWrites.push(data);
        const product={...data,id:'apple-test',trackSerial:data.track_serial,stock:{}};
        App.S.products=[...App.S.products,product];return product;
      };
    }""")
    p.fill('#niPrice','100')
    p.click('[data-act=rcvNewItemSave]')
    p.wait_for_function('App.rcvState().lines.some(l=>l.productId==="apple-test"&&l.units.length===1)')
    unit=p.evaluate('App.rcvState().lines.find(l=>l.productId==="apple-test").units[0]')
    assert [unit['imei'],unit['imei2'],unit['serial_no']]==values[3:]
    assert p.evaluate('iphoneWrites.map(x=>[x.brand,x.model,x.memory,x.color])')==[['Apple',*values[:3]]]
    assert not errors,errors
    p.close()
    print('iPhone OCR and draft OK',width,flush=True)
    p=setup(browser,width,'owner',errors,'/?ws=crm#receive')
    p.set_default_timeout(4500)
    p.wait_for_selector('#rcvQ')
    p.evaluate("App.ACT.rcvSamsung()")
    image=p.evaluate("""()=>{
      const c=document.createElement('canvas'),ctx=c.getContext('2d');
      c.width=960;c.height=550;ctx.fillStyle='white';ctx.fillRect(0,0,960,550);
      ctx.fillStyle='black';ctx.font='44px Arial';
      ['Samsung Galaxy S26 Ultra','SM-S948B/DS','256 GB','Color: Black',
       'IMEI1: 490154203237518','IMEI2: 356938035643809','S/N: RF8X1234567']
        .forEach((line,i)=>ctx.fillText(line,40,65+i*70));
      return c.toDataURL().split(',')[1];
    }""")
    p.locator('#sgFile').set_input_files({'name':'box.png','mimeType':'image/png','buffer':b64decode(image)})
    p.wait_for_function('document.querySelector("#sgPhotoStatus").textContent.match(/Сверьте|Не удалось|расходится|противоречивые|истекло/)',timeout=50000)
    values=[p.input_value('#sg'+key) for key in ['Model','Memory','Color','Imei','Second','Serial']]
    assert values==['Galaxy S26 Ultra','256 ГБ','Black','490154203237518','356938035643809','RF8X1234567'],(values,p.inner_text('#sgPhotoStatus'))
    p.evaluate("App.closeModal()")
    p.evaluate("""()=>{
      App.rcvLoad({wh:'wh',lines:[]});App.render();
      window.created=[];
      App.api.insertAndCache=async(table,data)=>{
        if(table!=='products')throw Error(table);
        created.push(data);
        const product={...data,id:'sg',trackSerial:data.track_serial,stock:{}};
        App.S.products=[...App.S.products,product];return product;
      };
    }""")
    p.fill('#rcvQ','RF8X1234567')
    p.press('#rcvQ','Enter')
    assert p.input_value('#sgSerial')=='RF8X1234567'
    assert not p.input_value('#sgModel')
    assert p.input_value('#niBrand')=='Samsung'
    p.fill('#sgCode','SM-S948B/DS')
    p.fill('#sgMemory','256 ГБ')
    p.fill('#sgColor','Чёрный')
    assert p.input_value('#niName')=='Samsung Galaxy S26 Ultra 256 ГБ Чёрный'
    assert p.locator('#modal').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    p.fill('#sgImei','490154203237519')
    p.click('[data-act=rcvNewItemSave]')
    assert not p.evaluate('created.length')
    p.fill('#sgImei','490154203237518')
    p.fill('#niPrice','100')
    p.click('[data-act=rcvNewItemSave]')
    p.wait_for_function('App.rcvState().lines.some(l=>l.productId==="sg"&&l.units.length===1)')
    u=p.evaluate('App.rcvState().lines.find(l=>l.productId==="sg").units[0]')
    assert u['serial_no']=='RF8X1234567' and u['imei']=='490154203237518'
    assert p.evaluate('created[0].model')=='Galaxy S26 Ultra'
    p.evaluate("App.ACT.rcvSamsung('RF8X1234567')")
    assert 'уже есть' in p.inner_text('#sgHint')
    p.evaluate("""()=>{
      App.closeModal();
      App.S.units=[{id:'exists',productId:'sg',status:'in_stock',serialNo:'R58X7654321',imei:'356938035643809'}];
      App.ACT.rcvSamsung('R58X7654321');
    }""")
    assert p.input_value('#sgModel')=='Galaxy S26 Ultra'
    assert not p.is_visible('[data-act=rcvNewItemSave]')
    p.fill('#sgImei','490154203237518')
    assert 'уже есть' in p.inner_text('#sgHint')
    p.evaluate("""()=>{
      App.closeModal();App.S.units=[];
      App.deviceLookup=async code=>({ref:{brand:'Samsung',model:'Galaxy S25 Ultra',model_no:'SM-S938B'}});
      App.ACT.rcvSamsung('356938035643809');
    }""")
    p.wait_for_function('document.querySelector("#sgModel").value==="Galaxy S25 Ultra"')
    p.fill('#niName','Ручное название')
    p.fill('#sgColor','Синий')
    assert p.input_value('#niName')=='Ручное название'
    p.fill('#sgCode','SM-S948B')
    p.wait_for_function('document.querySelector("#sgCode").validity.customError')
    p.click('[data-act=rcvNewItemSave]')
    assert p.evaluate('created.length')==1
    p.evaluate("""()=>{
      App.closeModal();
      App.ACT.rcvSamsung('S/N: R58X4321657 SM-S921B 128 GB');
    }""")
    assert p.input_value('#sgModel')=='Galaxy S24'
    assert p.input_value('#sgMemory')=='128 ГБ'
    assert p.input_value('#sgSerial')=='R58X4321657'
    assert not p.is_visible('#sgExisting')
    assert not errors,errors
    p.close()
    print('Samsung OK',width,flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width in [320,390,1366]:
            run(browser,width)
        browser.close()
