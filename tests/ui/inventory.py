"""Physical inventory with two counters, two areas and one reserved device."""
from crm_workflows import setup, os, sync_playwright


def inventory(browser, width, role):
    errors = []
    page = setup(browser, width, role, errors, '/?ws=crm&openShift#docs')
    page.evaluate('''()=>{
      const {S}=App;
      Object.assign(S.products[0],{cost:125.45,costKnown:true});
      S.products.push({id:'phone',name:'Телефон',stock:{wh:2},trackSerial:true,cost:20100.59,costKnown:true});
      S.units=[{id:'A',productId:'phone',whId:'wh',status:'reserved',imei:'123456789012347',imei2:'490154203237518',serialNo:'QA-SN-61'},
               {id:'B',productId:'phone',whId:'wh',status:'in_stock',serialNo:'QA-SN-62'},
               {id:'C',productId:'phone',whId:'other',status:'in_stock',serialNo:'QA-SN-63'}];
      window.writes=[];
      App.api.doc=async(head,lines,post,id)=>{
        writes.push({head,lines,post,id});
        S.docs=[App.mapRow.docs({...head,id:'counter',created_by:App.me.id,num:'И-12',count_revision:1,created_at:new Date().toISOString(),
          status:post?'posted':'draft',stock_doc_lines:lines.map((l,i)=>({...l,id:i+1}))})];
        return S.docs[0];
      };
    }''')

    def act(cmd):
        page.click(f'[data-inv="{cmd}"]')

    def scan(code):
        page.fill('#dQ', code)
        page.press('#dQ', 'Enter')

    page.click('[data-act=whMore]')
    page.click('[data-id="inventory|wh"]')
    page.select_option('#dCat', 'case')
    scan('QA-SN-62')
    assert not page.locator('.iv-row').count()
    page.select_option('#dCat', '')
    act('fill')
    assert '0 из 2' in page.inner_text('#ivSummary')
    assert '0 шт.' in page.inner_text('#ivSummary')
    scan('100101')
    assert '125,45' in page.inner_text('#ivSummary')
    act('addZone')
    page.fill('#ivName', 'Стойка')
    page.fill('[data-qty=product]', '2')
    scan('QA-SN-63')
    assert 'Проверьте устройство' in page.inner_text('#ivFeedback')
    act('save')
    page.wait_for_selector('#scrim',state='hidden')
    assert page.evaluate('writes[0].lines.find(l=>l.product_id==="phone").counted') is None
    page.evaluate('App.ACT.openDoc("counter")')
    assert page.input_value('[data-qty=product]') == '1'
    page.select_option('#ivZone','1')
    assert page.input_value('[data-qty=product]') == '2'
    assert page.input_value('#ivName') == 'Стойка'
    act('cam')
    if page.is_visible('[data-cam=type]'):
        page.click('[data-cam=type]')
    page.fill('.camtype input','490154203237518')
    page.click('[data-cam=ok]')
    page.select_option('#ivZone','0')
    for alias in ['qa-sn-61','123456789012347']:
        scan(alias)
        assert 'Уже учтён' in page.inner_text('#ivFeedback')
    assert '2 из 2' in page.inner_text('#ivSummary')
    assert '100,59' in page.inner_text('#ivSummary')
    assert 'QA-SN-62' in page.inner_text('#ivRows')
    assert page.evaluate('document.querySelector("#modal").scrollWidth<=document.querySelector("#modal").clientWidth+1')
    page.click('[data-inv=filter][data-key=diff]')
    assert page.locator('.iv-row').count() == 2
    if role == 'storekeeper':
        assert not page.is_visible('[data-inv=post]')
        assert 'управляющим' in page.inner_text('#ivReview')
        act('save')
    else:
        page.evaluate('App.S.products[0].stock.wh=1')
        act('post')
        assert not page.locator('#ivConfirm').count()
        assert 'повторный пересчёт' in page.inner_text('#ivRows')
        act('reset')
        act('reset')
        assert page.input_value('[data-qty=product]') == ''
        page.fill('[data-qty=product]', '1')
        act('post')
        page.check('#ivConfirm')
        act('post')
    page.wait_for_selector('#scrim',state='hidden')
    writes = page.evaluate('writes')
    assert len(writes) == 2 and writes[-1]['post'] == (role != 'storekeeper')
    assert writes[-1]['head']['count_revision'] == 1
    phone = next(l for l in writes[-1]['lines'] if l['product_id']=='phone')
    assert phone['count_parts'] == [[],['123456789012347']] and phone['unit_ids']==['A','B']
    assert not errors,errors
    page.close()
    print(width,role,'inventory OK',flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width,role in [(320,'owner'),(390,'storekeeper'),(1440,'manager')]:
            inventory(b,width,role)
        b.close()
