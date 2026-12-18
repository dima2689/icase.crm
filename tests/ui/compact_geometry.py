"""Stress compact layouts using synthetic records in the existing isolated browser."""
from crm_workflows import os, setup, sync_playwright
from dialog_audit import PREP


CHECK = """async ws=>{
  const failures=[];
  const visible=e=>e.offsetWidth>0 && e.offsetHeight>0;
  const targets=selector=>{
    const minimum=innerWidth<=760||matchMedia('(pointer:coarse)').matches?44:32;
    for(const e of document.querySelectorAll(selector)){
      if(visible(e)&&Math.min(e.offsetWidth,e.offsetHeight)<minimum)
        failures.push(['small target',e.dataset.act||e.className,e.offsetWidth,e.offsetHeight]);
    }
  };
  const check=(selector,required=true)=>{
    const nodes=[...document.querySelectorAll(selector)].filter(visible);
    if(required&&!nodes.length)failures.push('missing '+selector);
    for(const e of nodes){
      if(e.scrollWidth>e.clientWidth+2 || e.scrollHeight>e.clientHeight+2)
        failures.push([selector,e.scrollWidth,e.clientWidth,e.scrollHeight,e.clientHeight]);
    }
  };
  const route=k=>{
    App.closeModal();
    history.replaceState(null,'','#'+k);
    App.route();
    if(document.querySelector('#main').scrollWidth>innerWidth+2)failures.push('scroll '+k);
  };
  const fits=(selector,parent)=>{
    const e=document.querySelector(selector),p=document.querySelector(parent);
    if(!e||!p){failures.push('missing '+selector);return}
    const a=e.getBoundingClientRect(),b=p.getBoundingClientRect();
    if(a.left<b.left-1||a.right>b.right+1)failures.push('outside '+selector);
  };
  targets('#rail .wsswitch button,#rail .whotop button,#rail .rail-pin');
  if(ws==='crm'){
    route('dashboard');
    check('.list-mini [data-act=openRepair]');
    route('repairs');
    App.ACT.repView('home');
    check('.rd-tabs button');
    App.ACT.repView('list');
    check('.rd-record');
    App.ACT.repView('board');
    check('.rcard');
    check('.rcard .rc-m');
    route('docs');
    check('.wh-label');
    check('.wh-tabs button');
    check('.wh-balance summary');
    if(innerWidth<=760){
      for(const [view,field] of [['clients','clientSort'],['sales','salesPay'],['suppliers','spSort'],['tasks','tkWhoSel']]){
        route(view);
        const search=document.querySelector('.quick-filters input[type=search]');
        const toggle=()=>document.querySelector('.filter-toggle');
        const select=()=>document.getElementById(field);
        if(visible(select())||Math.abs(search.getBoundingClientRect().top-toggle().getBoundingClientRect().top)>2)failures.push('search row '+view);
        targets('.filter-toggle');
        await toggle().click();
        const original=select().value;
        select().selectedIndex=1;
        select().dispatchEvent(new Event('change',{bubbles:true}));
        if(!visible(select())||select().value===original)failures.push('lost filter '+view);
        await toggle().click();
        if(visible(select())||!toggle().ariaLabel.includes('1'))failures.push('hidden filter count '+view);
        await toggle().click();
        select().value=original;
        select().dispatchEvent(new Event('change',{bubbles:true}));
        await toggle().click();
      }
      check('.tk-list .tk-title-btn');
      route('orders');
      check('#soStSelect');
      route('help');
      check('#helpTopic');
    }
    route('suppliers');
    App.ACT.supTab('po');
    check('[data-act=poOpen] .cnm b');
    route('tasks');
    App.ACT.tkTab('wait');
    check('.wl-body');
    route('stock');
    check('.pcard,.pcard .pci',innerWidth<=390);
    for(const key of ['stock','pricing']){
      if(key!=='stock')route(key);
      const bar=document.querySelector('#stockPickBar');
      if(!bar||!visible(bar))failures.push('selection '+key);
      else if(getComputedStyle(bar).position==='sticky'&&bar.offsetHeight>innerHeight*.2)
        failures.push('oversized toolbar '+key);
      if(key==='pricing')check('.pa-mcard-title',innerWidth<=390);
    }
    route('print');
    App.ACT.printTab('doctpl');
    check('[data-act=docPrev]');
    targets('[data-act=docPrev]');
    App.ACT.printTab('tagtpl');
    check('.tcard>p.muted');
    route('preorders');
    await App.ACT.pzOpen('pre');
    check('#modal .rpay>div');
    check('#modal .rpay span');
  }else if(ws==='service'){
    App.ACT.repView('list');
    check('.rd-record');
    fits('.rd-record>b','.rd-record');
    route('clients');
    check('[data-act=openClient] .cnm b');
  }else if(document.querySelector('.mp')){
    check('.mp-bar');
    check('#plist .mp-product');
    targets('.mp-tabs button,.mp-bar button,.mp-total');
    App.ACT.posStep('cart');
    check('.clist .mp-line');
    check('#tPay');
    targets('.mp-tools button');
  }else{
    App.S.categories[0].name='БезПробеловОченьДлиннаяКатегорияАксессуаровДляМобильныхТелефонов';
    App.ACT.tMode('folders');
    check('#plist .t-folder');
    App.ACT.tFolder(App.catName(App.S.products[0]));
    check('.t-path');
    App.ACT.tMode('grid');
    check('.t-grid .t-name');
    App.ACT.tMode('all');
    check('.t-results .t-product');
    check('.t-results .t-stock');
    check('.t-results .t-name');
    check('.t-results .t-product b');
    targets('.t-context button,#tMode,.t-tools button,.t-mobile-checkout button');
    const checkout=document.querySelector('.t-mobile-checkout');
    if(visible(checkout)){
      check('.t-mobile-checkout button');
      const buttons=[...checkout.querySelectorAll('button')].filter(visible);
      if(buttons.length!==3||buttons.some((e,i)=>i&&(e.offsetTop!==buttons[0].offsetTop||
          e.getBoundingClientRect().left-buttons[i-1].getBoundingClientRect().right<6)))
        failures.push('crowded checkout');
    }
    App.toast('Чек отложен. Его можно вернуть в разделе «Чек»');
    const toast=document.querySelector('#toast').getBoundingClientRect();
    const total=[...document.querySelectorAll('.t-mobile-total,#tPay')].find(visible);
    if(!total)failures.push('missing total');
    else{
      const r=total.getBoundingClientRect();
      if(r.bottom<=innerHeight&&r.top<toast.bottom&&r.bottom>toast.top&&r.right>toast.left&&r.left<toast.right)
        failures.push('toast over total');
    }
    App.ACT.tMenu();
    App.toast('Не все данные загрузились');
    if(document.querySelector('.app').contains(document.querySelector('#toast')))failures.push('inert toast');
    App.closeModal();
    if(!document.querySelector('#main>#toast:not([hidden])'))failures.push('toast after close');
    App.ACT.posStep('cart');
    check('.t-bar');
    targets('.t-bar button');
    check('.clist .cline');
    check('#tPay');
  }
  return failures;
}"""


HEADER = """(bar,ws)=>{
  const mobile=innerWidth<=760, issues=[];
  const title=bar.querySelector('#title');
  if(parseFloat(getComputedStyle(title).fontSize)>(!mobile&&ws==='service'?21:16))issues.push('title size');
  if(bar.scrollWidth>bar.clientWidth+1)issues.push('header overflow');
  if(bar.offsetHeight>(mobile?{pos:46,service:90,crm:134}[ws]:42))issues.push('bar '+bar.offsetHeight);
  for(const el of bar.querySelectorAll(':scope>.btn,#rdBell,#gsearch,#top-acts>.btn')){
    if(!el.offsetWidth)continue;
    if(mobile && el.offsetWidth<44)issues.push('narrow target '+el.dataset.act);
    const css=getComputedStyle(el);
    const painted=el.offsetHeight-parseFloat(css.borderTopWidth)-parseFloat(css.borderBottomWidth);
    if(el.offsetHeight<(mobile?44:32)||painted>(mobile?36:34))
      issues.push([el.id||el.dataset.act||el.tagName,el.offsetHeight,painted]);
    if(el.scrollWidth>el.clientWidth+1)issues.push('clipped '+el.textContent);
  }
  return issues;
}"""


def exercise(page, ws):
    page.wait_for_selector({'pos':'#posQ:visible,.mp-bar:visible','crm':'#view .tile','service':'.od-list'}[ws])
    handheld=page.locator('.mp').count()>0
    viewport=page.viewport_size
    width=viewport['width']
    header=page.locator('#main>.top').evaluate(HEADER,ws)
    assert not header,(width,ws,header)
    if ws=='pos' and not handheld and width in (320,1024):
        assert page.evaluate('''()=>{
          const root=document.documentElement,bell=document.querySelector('#rdBell');
          const badge=bell.querySelector('b'),rail=root.getAttribute('data-rail');
          const old=[bell.hidden,badge.hidden,badge.textContent];
          const wide=document.createElement('style');
          wide.textContent='#main>.top *{font-family:Verdana,sans-serif!important}';
          document.head.append(wide);
          if(innerWidth>760)root.dataset.rail='pinned';
          bell.hidden=badge.hidden=false;
          badge.textContent='99+';
          const icon=bell.querySelector('svg').getBoundingClientRect();
          const valid=icon.right<=badge.getBoundingClientRect().left &&
            document.querySelector('#main>.top').offsetHeight<=46 &&
            document.querySelector('#title').offsetHeight<=24 &&
            document.querySelector('[data-act=tExpand]').getBoundingClientRect().right<=innerWidth;
          wide.remove();
          [bell.hidden,badge.hidden,badge.textContent]=old;
          if(rail===null)delete root.dataset.rail;
          else root.dataset.rail=rail;
          return valid;
        }'''),(width,'unread mentions')
    assert page.locator('#tabbar,.tabbar').count()==0,(width,ws,'bottom menu')
    if width<=760:
        assert page.locator('#main').evaluate('e=>parseFloat(getComputedStyle(e).paddingBottom)<=16'),(width,ws,'reserved space')
        if handheld:
            page.locator('.mp [data-act=tMenu]').click()
            page.locator('[data-act=mpCRM]').click()
        else:
            page.locator('.top .menu-btn').click(timeout=4000)
        if width==390:
            page.set_viewport_size({'width':640,'height':360})
            assert page.locator('#navlist').evaluate('e=>e.clientHeight>=120'),(ws,'landscape menu')
            last=page.locator('#navlist a').last
            last.scroll_into_view_if_needed()
            assert last.evaluate('e=>e.getBoundingClientRect().bottom<=innerHeight'),ws
            page.set_viewport_size(viewport)
        page.evaluate("()=>{Object.defineProperty(navigator,'mediaDevices',{value:undefined,configurable:true})}")
        page.locator('#rail.open [data-act=camScan]').click(timeout=4000)
        page.locator('.camscrim [data-cam=close]').click(timeout=4000)
        assert page.evaluate('!document.querySelector("#rail.open,.camscrim") && document.activeElement.matches(".menu-btn,[data-act=tMenu]")'),(width,ws,'scanner')
        page.evaluate("delete navigator.mediaDevices")
    page.evaluate("""()=>{
      const s=App.S;
      s.products[0].price=1234567.89;
      s.products[0].sku='SERIAL12345678901';
      s.repairs[0].estimate=s.preorders[0].price=1234567.89;
      s.repairs[0].problem='НеВключаетсяПослеПаденияВВодуПроверитьОсновнуюПлатуИЗаменитьДисплей';
    }""")
    page.evaluate(PREP,ws)
    page.evaluate('App.render()')
    issues=page.evaluate(CHECK,ws)
    if ws=='pos':
        page.evaluate("""()=>{
          const s=App.S;
          for(let i=0;i<65;i++)s.products.push({...s.products[0],id:'extra'+i,barcode:String(100103+i)});
          App.ACT.posStep('catalog');
        }""")
        if handheld:page.click('.mp-tabs [data-id=search]')
        page.locator('#posQ').fill('Чехол')
        page.locator('#posPick [data-pick]').first.wait_for()
        if not page.evaluate('''()=>{
           const pick=document.querySelector('#posPick'),cart=document.querySelector('.t-mobile-total,.mp-total');
           if(cart.matches('.mp-total'))return pick.scrollWidth<=pick.clientWidth+1 && pick.getBoundingClientRect().top>=cart.getBoundingClientRect().bottom;
          return pick.scrollWidth<=pick.clientWidth+1 && (!cart.offsetWidth ||
             pick.getBoundingClientRect().bottom<=cart.getBoundingClientRect().top);
        }'''):
            issues.append('search overflow')
        page.locator('#posQ').fill('')
        if handheld:page.click('.mp-tabs [data-id=catalog]')
        page.wait_for_selector('#plist button')
        assert not page.locator('.t-pages').count()
        # A fast browser may have already appended the second batch.
        page.wait_for_function("""()=>{
          const list=document.querySelector('#plist');
          list.scrollTop=list.scrollHeight;
          return list.querySelectorAll('button').length>=66;
        }""")
        if page.viewport_size['width']==390:
            page.set_viewport_size({'width':390,'height':320})
            page.evaluate("App.toast('Товар '+ 'Описание'.repeat(25))")
            if page.locator('.till').bounding_box()['height']<100:
                issues.append('collapsed register')
            page.locator('#pos-panel-catalog .mp-total').click(timeout=4000)
            page.wait_for_selector('#tPay')
    return issues


def run(browser):
    errors=[]
    for width,height in [(320,568),(360,800),(390,844),(810,390),(1024,768),(1440,900)]:
        for ws,route in [('crm','dashboard'),('service','repairs'),('pos','pos')]:
            page=setup(browser,width,'owner',errors,'/?ws='+ws+'&openShift#'+route)
            try:
                page.set_viewport_size({'width':width,'height':height})
                issues=exercise(page,ws)
                print(width,ws,issues,flush=True)
                errors.extend(issues)
            finally:
                page.close()
    assert not errors,errors[:8]


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        run(browser)
        browser.close()
