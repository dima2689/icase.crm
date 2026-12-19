"""Check the seller UI and request payloads with the isolated CRM fixture."""
import os
from playwright.sync_api import sync_playwright
from crm_workflows import setup
from pathlib import Path


def check_method(b, w, online, method):
    errors = []
    p = setup(b, w, 'seller', errors, '/?ws=pos&openShift#pos', root=Path(os.environ['POS_TEST_BUNDLE']) if os.getenv('POS_TEST_BUNDLE') else None)
    p.wait_for_function('App.localPos.available()')
    p.evaluate("""()=>{
     window.submitted=[];
     const rpc=App.sb.rpc;
     App.sb.rpc=async(name,args)=>{
      if(name==='sync_pos_sale'){submitted.push(args.p);return {data:args.p_request}}
      return rpc.call(App.sb,name,args)
     };
     const call=App.api.rpc;
     App.api.rpc=async(name,args)=>{
      if(name==='create_pos_sale_once'){submitted.push(args.p);return args.p_request}
      return call.call(App.api,name,args)
     };
     App.posCart.posAdd('product');App.ACT.posPay();
    }""")
    if not online:
        p.context.set_offline(True)
        p.wait_for_function('App.localPos.offline()')
    if method == 'mixed':
        p.click('#paySplit summary')
        p.fill('#pay_cash', '100,50')
        p.click('[data-act=payAll][data-id=card]')
        p.fill('#payGot', '150')
        assert p.inner_text('#payChange').split()[0] in ('49,5', '49,50')
    else:
        p.click(f'[data-act=payOne][data-id={method}]')
        if method == 'cash':
            p.fill('#payGot', '500')
    if method != 'cash':
        assert p.is_disabled('#payOk')
        p.check('#externalPaid')
    if not online and method == 'transfer':
        assert p.is_disabled('#payOk') and 'Без сети' in p.inner_text('#payLeftL')
    else:
        assert p.is_enabled('#payOk')
        p.click('#payOk')
        if not online:
            p.wait_for_selector('#localReceipt')
            assert not p.evaluate('submitted.length')
            p.context.set_offline(False)
        p.wait_for_function('submitted.length && !App.pos.cart.length', timeout=12000)
        expected = [{'method': 'cash', 'amount': 100.5}, {'method': 'card', 'amount': 399.5}] if method == 'mixed' else [{'method': method, 'amount': 500}]
        assert p.evaluate('submitted.map(x=>x.p_payments)') == [expected]
        assert p.evaluate("!sessionStorage.getItem('icase_reload_draft')")
        if method == 'mixed':
            p.reload()
            p.wait_for_function('window.App?.localPos?.available()')
            assert p.evaluate('App.pos.cart.length === 0')
    assert not errors, errors
    print(w, 'online' if online else 'offline', method, 'OK', flush=True)
    p.context.close()


def main():
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'])
        for w in [390, 1440]:
            for online in [True, False]:
                for method in ('cash', 'card', 'sbp', 'transfer', 'mixed'):
                    check_method(b, w, online, method)
        b.close()


if __name__ == "__main__":
    main()
