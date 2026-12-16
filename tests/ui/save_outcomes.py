"""Exercise failures before and after a confirmed write, with no external requests."""
from crm_workflows import os, setup, sync_playwright


def stock(p):
    p.wait_for_selector('#stockQ')
    p.evaluate('''()=>{
      const a=App.byId('products','product');Object.assign(a,{price:100,cost:50});
      App.S.products.push({...a,id:'other',price:200});
      App.ui.tagPick=new Set([a.id,'other']);App.render();
      window.writes=[];
      App.api.rpc=async(name,args)=>{
        if(name!=='edit_products_batch')return [];
        writes.push(args.p_rows);
        if(writes.length===1)throw Error('Цены изменились');
        return new Promise(resolve=>{window.finish=()=>resolve(args.p_rows.length)});
      };
      App.reload=async()=>false;
      App.ACT.bulkEditDlg();
    }''')
    p.select_option('#bkPriceMode','add_pct')
    p.select_option('#bkRound','none')
    p.fill('#bkPriceVal','10')
    p.select_option('#bkCostMode','set')
    p.fill('#bkCostVal','115.551')
    p.click('#bulkApplyBtn')
    assert p.is_visible('#bkCostVal_err') and p.evaluate('writes.length')==0
    p.fill('#bkCostVal','115.55')
    p.click('#bulkApplyBtn')
    p.wait_for_selector('#bulkErr')
    assert 'изменились' in p.inner_text('#bulkErr') and p.is_enabled('#bulkApplyBtn')
    assert p.evaluate('writes[0].map(x=>x.patch.price)')==[115.55,220]
    p.evaluate('''()=>{
      App.byId('products','other').price=220;
      const b=document.getElementById('bulkApplyBtn');b.click();b.click();
    }''')
    p.wait_for_selector('#modal[aria-busy=true]')
    p.keyboard.press('Escape')
    assert p.is_visible('#bulkApplyBtn') and p.is_disabled('#bulkApplyBtn')
    assert p.evaluate('writes.length===2 && JSON.stringify(writes[1])===JSON.stringify(writes[0])')
    p.evaluate('finish()')
    p.wait_for_selector('#scrim',state='hidden')
    assert 'Данные не обновились' in p.inner_text('#toast') and p.evaluate('!App.ui.tagPick.size')


def payments(p):
    p.wait_for_selector('[data-act=finTab]')
    p.evaluate('''()=>{
      const a=App.S.finaccounts[0];a.opening=0.1;
      App.S.finops=[{kind:'in',amount:0.2,accountId:a.id}];
      const plan={name:'Аренда',amount:100.25,period:'month',kind:'out',nextDate:'2026-01-31',accountId:a.id};
      App.S.finplans=[{...plan,id:'active',active:true},{...plan,id:'off',active:false}];
      App.ACT.finTab('plans');
      window.calls=[];App.reload=async()=>true;
      App.api.rpc=async(name,{p})=>{
        calls.push([name,p]);
        if(calls.length===1)throw Error('Тестовый отказ');
        return new Promise(resolve=>{window.finish=resolve});
      };
    }''')
    assert p.evaluate('App.finBalance(App.S.finaccounts[0])')==0.3
    assert p.locator('[data-act=planPay]').count()==1
    p.click('[data-act=planPay][data-id=active]')
    p.click('[data-act=finOpSave]')
    assert 'отказ' in p.inner_text('#toast') and p.input_value('#foAmt')=='100.25'
    p.evaluate('''()=>{const b=document.querySelector('[data-act=finOpSave]');b.click();b.click()}''')
    p.wait_for_selector('#modal[aria-busy=true]')
    assert p.evaluate('calls.length===2 && calls[1][1].plan_date==="2026-01-31"')
    assert p.evaluate('!!calls[0][1].request_id && calls[0][1].request_id===calls[1][1].request_id')
    p.evaluate('finish()')
    p.wait_for_selector('#scrim',state='hidden')
    assert 'Расход записан' in p.inner_text('#toast')


def check_denied(p):
    issues=p.evaluate('''async()=>{
      const errors=[];
      const query={delete(){return this},eq(){return this},update(){return this},in(){return this},
        select(){return {data:[],count:0,error:null}}};
      App.sb.from=()=>query;App.refresh=()=>{};
      try{await App.api.remove('tasks','id')}catch(e){errors.push(e.message)}
      try{await App.api.updateMany('products',['a','b'],{is_archived:true})}catch(e){errors.push(e.message)}
      return errors;
    }''')
    assert len(issues)==2 and 'удаление' in issues[0] and '0 из 2' in issues[1],issues


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
        for width,role in [(320,'owner'),(1440,'manager')]:
            errors=[]
            for view,test in [('stock',stock),('finance',payments)]:
                page=setup(browser,width,role,errors,'/?ws=crm&openShift#'+view)
                test(page)
                check_denied(page)
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                page.close()
            assert not errors,errors
            print(width,role,'batch, payment, failed write and refresh OK',flush=True)
        browser.close()
