"""Regression checks for CRM sections and the repair workspace with synthetic records."""
from crm_workflows import setup, os, sync_playwright
from mobile_readability import resize_viewport
from compact_geometry import run as check_compact_layout

# Text width in the active browser font, excluding native arrows and internal padding.
TEXT = """(el)=>{
  const css=getComputedStyle(el),ctx=document.createElement('canvas').getContext('2d');
  ctx.font=el.placeholder ? getComputedStyle(el,'::placeholder').font || css.font : css.font;
  const text=el.matches('select')?el.selectedOptions[0]?.textContent:el.placeholder;
  const space=el.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
  return !text || ctx.measureText(text).width<=space+2;
}"""

CHECK = """label=>{
  const fits=__TEXT__;
  const issues=[], mobile=innerWidth<=760;
  const report=(e,problem)=>issues.push([label,e.id||e.dataset.act||e.className,problem]);
  const view=document.querySelector('#view');
  const title=document.querySelector('#main .top h1');
  if(parseFloat(getComputedStyle(title).fontSize)>(!mobile&&view.querySelector('.od-list')?21:16))report(title,'title size');
  const header=title.closest('.top');
  if(header.scrollWidth>header.clientWidth+2)report(header,'header overflow');
  for(const el of header.querySelectorAll('#title,.btn,#rdBell,#gsearch')){
    if(el.offsetWidth && el.scrollWidth>el.clientWidth+2 && !el.matches('input'))
      report(el,'header content clipped');
  }
  if(parseFloat(getComputedStyle(view).rowGap)>12)report(view,'section spacing');
  if(view.scrollWidth>view.clientWidth+2)report(view,'width');
  for(const el of document.querySelectorAll('#main .top .btn,#rdBell,#gsearch,#view :is(.tab,.chip,.rd-tabs button,.rd-search,.rd-chip,.form input,.form select,.form textarea)')){
    const rect=el.getBoundingClientRect();
    if(!rect.width||!rect.height||el.matches('[type=checkbox],[type=radio],[type=file]'))continue;
    if(rect.height<(mobile?43.9:31.9))report(el,'height '+rect.height);
    if(el.matches('input,textarea,select')&&parseFloat(getComputedStyle(el).fontSize)<(mobile?16:14))report(el,'font');
  }
  for(const el of view.querySelectorAll('input[placeholder],select')){
    if(!el.clientWidth||el.closest('.cat-display'))continue;
    if(el.matches('input:placeholder-shown,select:not([multiple])')&&!fits(el))
      report(el,'default text clipped');
  }
  for(const button of view.querySelectorAll('.tplbtn,.tk-cust-chip')){
    if(button.clientWidth&&button.scrollWidth>button.clientWidth+2)report(button,'button text clipped');
  }
  const tab=view.querySelector('.tabs .tab.on');
  if(tab&&tab.parentElement.scrollWidth>tab.parentElement.clientWidth){
    const outer=tab.parentElement.getBoundingClientRect(),r=tab.getBoundingClientRect();
    if(r.left<outer.left-1||r.right>outer.right+1)report(tab,'selected tab out of view');
  }
  return issues
}"""


def inspect(page):
    script="""async ()=>{
      const check=__CHECK__;
      const issues=[],tabs=new Set();
      const views=App.NAV.map(n=>n[0]).filter(k=>k!=='pos'&&App.navAllowed(k));
      for(const key of views){
        history.replaceState(null,'','#'+key);
        App.route();
        issues.push(...check(key));
        const controls=[...document.querySelectorAll('#view [data-act$="Tab"][data-id]')]
          .filter(el=>el.getClientRects().length).map(el=>[el.dataset.act,el.dataset.id]);
        const picker=key==='analytics'?['#anReport','anTab','anTab']:
          key==='settings'?['#settingsSection','settingsTab','setTab']:null;
        const section=picker&&document.querySelector(picker[0]);
        if(section?.getClientRects().length){
          for(const option of section.options)controls.push([picker[1],option.value]);
        }
        for(const [act,id] of controls){
          const label=[key,act,id].join('/');
          if(tabs.has(label))continue;
          tabs.add(label);
          const select=picker&&act===picker[1]&&document.querySelector(picker[0]);
          if(select&&select.getClientRects().length){
            select.value=id;
            select.dispatchEvent(new Event('change',{bubbles:true}));
            if(App.ui[picker[2]]!==id)issues.push(label+' wrong section');
          }else await App.ACT[act](id);
          issues.push(...check(label));
        }
      }
      return [views.length,tabs.size,issues]
    }"""
    return page.evaluate(script.replace('__CHECK__',CHECK.replace('__TEXT__',TEXT)))


def order_filters(page):
    page.evaluate("""()=>{
      const rows=App.S.siteorders, original=rows[0];
      rows.push({...original,id:'paidTest',status:'confirmed',paid:true},
                {...original,id:'closedTest',status:'done',paid:true},
                {...original,id:'unpaidTest',status:'new',paid:false});
      history.replaceState(null,'','#orders');App.route();
    }""")
    try:
        assert page.locator('[data-act=soMode][data-id=trade_in]').count()==1
        if page.locator('#soStSelect').is_visible():
            page.select_option('#soStSelect','paid')
        else:
            page.click('[data-act=soSt][data-id=paid]')
        assert page.locator('[data-act=openSO][data-id=paidTest]').is_visible()
        assert not page.locator('[data-act=openSO][data-id="closedTest"],[data-act=openSO][data-id="unpaidTest"]').count()
    finally:
        page.evaluate("App.S.siteorders.splice(-3);App.ACT.soSt('open')")


def repair(page, width):
    page.evaluate("""()=>{
      const r=App.S.repairs[0];
      r.device='Apple iPhone 17 Pro Max 256 ГБ, натуральный титан';
      r.problem='Не работает камера после замены дисплея';
      r.estimate=123456.75;
      App.ACT.repView('list');
    }""")
    page.wait_for_selector('.rd-record')
    assert page.locator('.rd-record').first.evaluate('e=>parseFloat(getComputedStyle(e).paddingTop)<=9')
    assert page.locator('.rd-record').first.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    if width<=760:
        assert page.locator('.od-bar').bounding_box()['height']<160
        for selector in ['.od-tabs', '.od-table', '.rd-record .od-device']:
            assert page.locator(selector).first.evaluate('e=>e.scrollWidth<=e.clientWidth+1'),selector
        page.locator('.od-head .od-by').click()
        page.select_option('#odSortField','device:1')
        assert 'Устройство ↑' in page.locator('.od-head .od-by').inner_text()
    page.evaluate("App.ACT.repView('board')")
    page.wait_for_selector('.rboard')
    page.evaluate("App.ACT.repView('home')")
    assert '1заказ' == ''.join(page.locator('.rd-ring').inner_text().split())
    for target in ['.rd-bar', '.rd-fin']:
        panel = page.locator(f'.rd-detail:has({target})')
        content = panel.locator(target).first
        assert content.is_hidden()
        panel.locator('summary').click()
        assert content.is_visible()
        panel.locator('summary').click()
        assert content.is_hidden()
    page.evaluate("App.ACT.newRepair()")
    page.locator('.od-quick summary').first.click()
    for group in ['#modal .rin','#modal .rsec .form']:
        assert page.locator(group).first.evaluate('e=>parseFloat(getComputedStyle(e).rowGap)<=11'),group
    for sel in ['#rImei','#rDevice','#rProblem','[data-act=repQk]']:
        assert page.locator(sel).first.bounding_box()['height']>=(44 if width<=760 else 32),sel
    for selector in ['#rDevice','#rImei','#rLook','#rEst']:
        assert page.locator(selector).evaluate(TEXT),selector
    page.locator('#rProblem').fill('Проверка экрана')
    page.locator('[data-act=repQk]').first.click()
    assert page.locator('#rProblem').input_value().startswith('Проверка экрана,')
    page.evaluate("App.closeModal();App.ACT.openRepair('repair')")
    assert page.locator('#reMaster').evaluate(TEXT)
    # A data refresh can replace modal nodes. Measure both current fields in one frame.
    page.locator('#rsName').wait_for(state='visible')
    assert page.evaluate("""()=>{
        const name=document.querySelector('#rsName').getBoundingClientRect();
        const price=document.querySelector('#rsPrice').getBoundingClientRect();
        return name.width>0 && name.height>=44 && name.height<=60 && price.width>=116;
    }""")
    page.locator('#rsPrice').fill('123456.75')
    page.locator('[data-act=rdComments]').click()
    page.locator('#rdNote').fill('Проверить камеру')
    page.locator('#rdPrivate').check()
    page.wait_for_selector('#rdPrivacy')
    if width<=760:
        page.evaluate("""()=>{
          document.documentElement.style.setProperty('--dialog-height','350px');
          document.documentElement.style.setProperty('--dialog-top','80px');
        }""")
        assert page.locator('dialog[open]').evaluate('e=>e.getBoundingClientRect().top>=80 && e.getBoundingClientRect().bottom<=430')
        resize_viewport(page,width,350)
        page.locator('#rdSend').scroll_into_view_if_needed()
        assert page.locator('#rdSend').evaluate("""e=>{
          const r=e.getBoundingClientRect();
          return r.height>=44&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.x+12,r.y+12))
        }""")
        resize_viewport(page,width,860)
    page.locator('dialog[open] [data-rd=close]').click()
    assert page.locator('#rsPrice').input_value()=='123456.75'


if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (320,390,760,768,1024,1440):
            for ws,route in [('crm','dashboard'),('service','repairs')]:
                p=setup(b,width,'owner',errors,'/?ws='+ws+'&openShift#'+route)
                count,tabs,issues=inspect(p)
                print(width,ws,count,tabs,len(issues),issues[:5],flush=True)
                assert count==(18 if ws=='crm' else 6)
                if ws=='crm':
                    assert tabs>=45
                    order_filters(p)
                    for action,arg,selectors in [
                        ('rqNew','repair',['#rqName']),('pzCancel','pre',['#pcW']),
                        ('debtNew','',['#dnCp','#dnNote']),('soEdit','web',['#soAddr','#soNote','#soItemQ'])
                    ]:
                        p.evaluate("([a,id])=>{App.closeModal();return App.ACT[a](id)}",[action,arg])
                        for selector in selectors:
                            assert p.locator(selector).evaluate(TEXT),selector
                    p.evaluate("App.closeModal()")
                    # Old checkout links must leave the CRM workspace.
                    p.evaluate("history.replaceState(null,'','#pos');App.route()")
                    p.wait_for_selector('#view[data-view=pos] #posQ:visible, #view[data-view=pos] .mp-bar:visible')
                    assert p.evaluate('App.ws')=='pos'
                    p.evaluate('App.ACT.closeShift()')
                    p.wait_for_selector('#modal #csCash')
                    assert not p.locator('#modal').evaluate("el=>getComputedStyle(el).getPropertyValue('--dialog-gap')")
                    assert p.locator('#modal').evaluate("el=>parseFloat(getComputedStyle(el).rowGap)<=12")
                    if width<=760:
                        assert p.locator('#csCash').bounding_box()['height']>=44
                else:
                    p.evaluate("history.replaceState(null,'','#repairs');App.route()")
                    repair(p,width)
                errors.extend(issues)
                p.close()
        check_compact_layout(b)
        b.close()
    assert not errors,errors[:15]
