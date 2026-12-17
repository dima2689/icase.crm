"""Offline regression: row targeting, confirmation lifetime and modal navigation."""
from crm_workflows import setup, os, sync_playwright


def activate(button, width):
    if width < 500:
        button.tap()
    else:
        button.click()


def menu(page, trigger, width):
    activate(trigger, width)
    pop = page.locator('.row-pop:visible')
    pop.wait_for()
    assert pop.evaluate('''el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight &&
        el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }''')
    return pop


def check(browser, width):
    errors = []
    p = setup(browser, width, 'owner', errors, '/?ws=crm&openShift#sales')
    p.wait_for_selector('#salesQ')
    p.evaluate('''()=>{
      const pointId=App.point().id,createdAt=new Date().toISOString();
      App.S.sales=[1,2].map(n=>({id:'s'+n,num:'QA-'+n,total:500,by:App.me.id,pointId,createdAt,
        items:[{line:1,productId:'product',name:'Товар '+n,qty:1,price:500}],payments:[{method:'cash',amount:500}]}));
      App.S.returns=[{id:'r1',num:'R-1',saleId:'s1',saleNum:'QA-1',pointId,createdAt,amount:500,
        items:App.S.sales[0].items,whId:'wh',method:'cash'}];
      App.render();
    }''')
    assert not p.locator('#view [data-act=returnDlg][data-id=s1]').count()
    row = p.locator('#view tr[data-id=s2]')
    trigger = row.locator('[data-act=rowMore]')
    if width > 820:
        row.locator('[data-act=returnDlg]').hover()
        assert p.inner_text('.row-hint') == 'Оформить возврат'
    else:
        assert trigger.inner_text() == 'Ещё'
        assert trigger.bounding_box()['height'] >= 44
        activate(row.locator('[data-act=openSale]'), width)
        assert 'QA-2' in p.inner_text('#modalTitle')
        p.keyboard.press('Escape')
        p.click('#saleTotals summary')
        assert p.is_visible('#saleTotals .paysum')
        assert p.evaluate('''()=>{
          const original=App.printHtml;
          try{
            let output='';App.printHtml=html=>{output=html};App.ACT.printView();
            const report=new DOMParser().parseFromString(output,'text/html');
            const rows=[...report.querySelectorAll('tr')].filter(r=>r.textContent.includes('QA-'));
            return rows.length===2 && rows.every(r=>r.cells.length===7 && r.cells[4].textContent.includes('500'));
          }finally{App.printHtml=original}
        }''')
        p.click('#saleTotals summary')
        assert row.locator('[data-act=returnDlg]').count()==1
    pop = menu(p, trigger, width)
    assert p.is_hidden('#scrim')
    p.keyboard.press('ArrowDown')
    p.evaluate('''()=>new Promise(done=>{App.schedule();requestAnimationFrame(()=>done(true))})''')
    assert p.evaluate('document.activeElement.dataset.act') == 'printWarranty'
    p.keyboard.press('Escape')
    assert trigger.evaluate('b=>document.activeElement===b') and not pop.count()
    pop = menu(p, trigger, width)
    activate(pop.locator('[data-act=saleReceipt]'), width)
    text = p.inner_text('#copytext')
    assert 'QA-2' in text and 'Товар 2' in text and 'undefined' not in text
    p.keyboard.press('Escape')
    p.evaluate('App.ACT.posSalesDlg()')
    p.fill('#posSalesQ', 'QA-2')
    menu(p, p.locator('#modal [data-act=rowMore]'), width)
    p.keyboard.press('Escape')
    assert p.is_visible('#posSalesQ') and not pop.count()
    p.keyboard.press('Escape')
    p.click('[data-act=salesTab][data-id=returns]')
    p.click('#view [data-act=printReturn]')
    p.wait_for_selector('#prv')
    assert p.is_hidden('#scrim')
    p.click('#prv [data-prv=close]')
    p.evaluate("location.hash='receive'")
    p.wait_for_selector('#rcvQ')
    p.evaluate('''()=>{
      window.removed=[];
      App.api.remove=async(table,id)=>removed.push([table,id]);
      App.api.rcvDrafts=async()=>[];
      App.ui.rcvDrafts=[{id:'draft',num:'D-1',whTo:'wh',lines:[{productId:'product',qty:1,cost:99}]}];
      App.ui.rcvTab='queue';App.render();
    }''')
    trigger = p.locator('.rcv-qrow:has([data-act=rcvDraftDel]) [data-act=rowMore]')
    for attempt in range(2):
        pop = menu(p, trigger, width)
        delete = pop.locator('[data-act=rcvDraftDel]')
        assert 'Нажмите ещё раз' not in delete.inner_text()
        activate(delete, width)
        p.evaluate('()=>new Promise(done=>{App.schedule();requestAnimationFrame(()=>done(true))})')
        assert 'Нажмите ещё раз' in delete.inner_text() and not p.evaluate('removed')
        if not attempt:
            p.click('.rcv-qinfo')
            assert not pop.count()
        else:
            activate(delete, width)
    assert p.evaluate('removed') == [['stock_docs','draft']]
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    assert not errors, errors
    p.close()
    print(width, 'row actions OK', flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width in [320, 1366, 390]:
            check(b, width)
        b.close()
