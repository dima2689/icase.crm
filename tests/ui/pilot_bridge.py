"""Isolated browser -> PostgreSQL via test transport. Never accepts an API URL."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from startup_assets import MOCK_DB, ROOT

CONTAINER = os.environ["PILOT_QA_CONTAINER"]
AUTH_ID = "bad50000-0000-4000-8000-000000000001"
NAMES = {"shop-a.test":"company_a","shop-b.test":"company_b"}
config = json.loads(subprocess.check_output(["docker","inspect",CONTAINER]))[0]
if config["HostConfig"]["NetworkMode"]!="none" or config["Config"]["Labels"].get("icase")!="pilot-fixture":
    raise RuntimeError("Only the disposable fixture created by tests/pilot/check.sh is supported")


def sql(db, statement, **values):
    assert db in NAMES.values()
    args=['docker','exec','-i',CONTAINER,'psql','-XqAt','-U','postgres','-d',db,'-v','ON_ERROR_STOP=1']
    for key,value in values.items():
        args.extend(['-v',key+'='+str(value)])
    query=f"begin; set local role authenticated; set local request.jwt.claim.sub='{AUTH_ID}';\n{statement};\ncommit;"
    return subprocess.check_output(args,input=query,text=True).strip()


def data(db):
    keys = ['points','warehouses','products','stock','shifts','settings','units','sales']
    cols={'products':'id,name,price,barcode','units':'id,warehouse_id,product_id,imei,status'}
    parts = [f"'{k}',coalesce((select json_agg(t) from (select {cols.get(k,'*')} from {k}) t),'[]')" for k in keys]
    return sql(db,"select json_build_object('staff',(select row_to_json(t) from staff t where id=auth.uid()),"+','.join(parts)+")")


def serve(route,stage):
    url=urlsplit(route.request.url)
    if url.hostname not in NAMES or route.request.method!='GET':
        return route.abort()
    db=NAMES[url.hostname]
    if url.path=='/js/vendor/supabase.js':
        snapshot=data(db)
        code=MOCK_DB.replace('  if(params.has("disabledStaff"))',
            f'  Object.assign(data,{snapshot});active.user.id=data.staff.id;\n  if(params.has("disabledStaff"))')
        code=code.replace('data.units[0].imei','"unused"').replace('p.barcode,','p.barcode||"",')
        return route.fulfill(body=code,content_type='application/javascript')
    if url.path=='/js/config.js':
        return route.fulfill(body="window.ICASE_CONFIG={supabaseUrl:location.origin,supabaseKey:'fixture'}",content_type='application/javascript')
    file=(stage/(url.path.lstrip('/') or 'index.html')).resolve()
    if stage not in file.parents or not file.is_file():
        return route.fulfill(status=404)
    return route.fulfill(path=file)


def rpc(source,name,args):
    db=NAMES[urlsplit(source['frame'].url).hostname]
    if name=='setup_first_point':
        return sql(db,"select setup_first_point(:'p_id',:'p_company',:'p_point')",**args)=='t'
    if name=='create_pos_sale_once':
        return sql(db,"select create_pos_sale_once(:'p_request',:'p_point',:'p_shift',:'p',:'p_bonus')",
                   **{**args,'p':json.dumps(args['p'])})
    if name=='pos_register_result':
        return sql(db,"select pos_register_result(:'p_request')",**args) or None
    raise ValueError("Unexpected test request "+name)


def exercise(context,host,width):
    db=NAMES[host]
    assert sql(db,"select claim_owner('QA')")=='owner'
    p=context.new_page()
    errors=[]
    p.on('pageerror',lambda err:errors.append(str(err)))
    p.set_default_timeout(15000)
    p.set_viewport_size(dict(width=width,height=850))
    p.goto('https://'+host+'/?ws=pos#pos')
    assert p.evaluate("localStorage.getItem('pilotCompany')") is None
    p.evaluate("name=>localStorage.setItem('pilotCompany',name)",db)
    p.click('[data-act=pointForm]')
    p.fill('#ptName','Центр')
    p.fill('#ptCompany',db)
    p.evaluate("()=>{App.api.rpc=(name,args)=>window.testRpc(name,args)}")
    p.click('[data-act=companySave]')
    p.wait_for_selector('#ptName',state='hidden')
    assert sql(db,'select shop_name from settings where id=1')==db
    sql(db,"""do $$
      declare pt points; sku uuid; doc uuid;
      begin
        select * into strict pt from points;
        assert pt.cash_wh<>pt.service_wh;
        perform pos_shift_operation(gen_random_uuid(),pt.id,null,'open',0,'QA');
        insert into products(name,price,cost,barcode)
          values((select shop_name from settings where id=1),500,60,'100101') returning id into sku;
        insert into stock_docs(num,type,wh_to) values('QA-001','in',pt.cash_wh) returning id into doc;
        insert into stock_doc_lines(doc_id,product_id,qty,cost) values(doc,sku,2,60);
        perform post_doc(doc);
      end $$""")
    p.reload()
    p.wait_for_function("App.posStartup===null && !!App.ACT.pointForm")
    if p.locator('.till.mp').count():p.click('.mp-tabs [data-id=search]')
    p.fill('#posQ','100101')
    item=p.locator('#posPick [data-pick]').first
    assert db in item.inner_text()
    item.click()
    if p.locator('#pos-step-cart').is_visible():
        p.click('#pos-step-cart')
    p.click('#view [data-act=tEdit]')
    p.fill('#tPrice','123,45')
    p.click('#tApply')
    p.wait_for_function("document.querySelector('#posTotal')?.textContent.includes('123,45')")
    p.evaluate("""()=>{
      App.localPos.available=()=>false;
      App.api.rpc=async(name,args)=>{
        window.saved=await window.testRpc(name,args);
        throw Error('Ответ потерян после фиксации')
      }
    }""")
    p.click('#tPay')
    p.click('[data-act=payOne][data-id=cash]')
    p.fill('#payGot','150')
    p.click('#payOk')
    p.wait_for_function("window.saved && !document.querySelector('#payOk').disabled")
    sale=p.evaluate("saved")
    p.reload()
    p.wait_for_selector('[data-act=posCheckSale]')
    p.evaluate("()=>{App.api.rpc=(name,args)=>window.testRpc(name,args)}")
    p.click('[data-act=posCheckSale]')
    p.wait_for_selector('#posQ:visible,.mp-tabs [data-id=search]:visible')
    assert sql(db,"select id from sales where total=123.45")==sale
    assert sql(db,"select count(*) from sales")=='1'
    assert sql(db,"select count(*) from cash_ops where type='sale' and amount=123.45")=='1'
    assert sql(db,"select count(*) from sale_payments where amount=123.45")=='1'
    assert sql(db,"select count(*) from stock_movements where type='sale'")=='1'
    assert sql(db,"select qty from stock join products on products.id=product_id where price=500")=='1'
    # Each sql() runs psql in a fresh transaction and returns only after COMMIT.
    order=sql(db,"""do $$
      declare cid uuid; sku uuid;
      begin
        insert into customers(name,phone) values('QA retry','9900000077') returning id into cid;
        insert into products(name,price,cost) values('QA top-up',30000,20000) returning id into sku;
        perform preorder_create(jsonb_build_object('point_id',(select id from points),'customer_id',cid,
          'product_id',sku,'price',30000,'deposit',1000,'method','card'));
      end $$;
      select id from preorders where price=30000""")
    key=sql(db,"select gen_random_uuid()")
    pay="select preorder_pay_once(:'key',:'order_id',2500,'card')"
    ledger="""select json_build_array(count(*),sum(c.amount),max(o.price)-sum(c.amount),
              count(*) filter(where c.amount=2500),bool_and(c.shift_id=current_shift(o.point_id)))
              from cash_ops c join preorders o on o.num=c.ref
              where o.id=:'order_id' and c.type='prepay' and c.method='card'"""
    sql(db,pay,key=key,order_id=order)  # discard response
    assert json.loads(sql(db,ledger,order_id=order))==[2,3500,26500,1,True]
    assert sql(db,pay,key=key,order_id=order)==key
    assert json.loads(sql(db,ledger,order_id=order))==[2,3500,26500,1,True]
    next_key=sql(db,"select gen_random_uuid()")
    assert sql(db,pay,key=next_key,order_id=order)==next_key
    assert json.loads(sql(db,ledger,order_id=order))==[3,6000,24000,2,True]
    print('PASS',host,'committed preorder top-up: 3500 after retry, 6000 only with new key',flush=True)
    assert not errors,errors
    print('PASS',host,width,'setup, SQL intake, UI 123.45, lost reply, reload, cash/stock/receipt once',flush=True)
    p.close()


with tempfile.TemporaryDirectory() as folder,sync_playwright() as pw:
    stage=Path(folder).resolve()
    for file in ['index.html','sw.js','styles.css']:
        shutil.copy(ROOT/file,stage/file)
    shutil.copytree(ROOT/'js',stage/'js')
    subprocess.run([sys.executable,ROOT/'deploy/bundle-web.py',stage,'pilot-qa'],check=True)
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'))
    context=browser.new_context(service_workers='block')
    context.route('**/*',lambda route:serve(route,stage))
    context.expose_binding('testRpc',rpc)
    for host,width in zip(NAMES,[390,1366]):
        exercise(context,host,width)
    browser.close()
