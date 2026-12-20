"""Trace a serial through receipt, return and resale using the actual CRM views."""
from crm_workflows import os, setup, sync_playwright, select_analysis

SEED = '''()=>{
  const {S}=App,pointId=App.me.pointId;
  const u=S.units[0];
  Object.assign(u,{imei2:'353333333333334',serialNo:'ICASE-163',status:'sold',whId:'',saleItemId:3,
    cost:88000,costKnown:true,originRef:'П-11',createdAt:'2026-11-01',condition:'Б/у отличное',batteryHealth:97});
  Object.assign(S.products[0],{name:'iPhone 16 Pro',memory:'256 ГБ',color:'Титан',trackSerial:true});
  const phone={productId:u.productId,unitId:u.id,serial:u.imei,name:'iPhone 16 Pro',qty:1,
    price:101000,disc:1000,cost:83000,costKnown:true,warranty:1};
  const cable={name:'Кабель USB-C',qty:1,price:1000,disc:0,cost:600};
  const sale={id:'first',num:'Ч-119',pointId,whId:'wh',createdAt:'2026-11-12',status:'returned',
    total:101000,items:[{...phone,line:1},{...cable,line:2}],payments:[{method:'card',amount:101000}]};
  S.sales=[sale,{...sale,id:'last',num:'Ч-124',createdAt:'2026-12-12',status:'partial',total:89900,
    discount:10100,tradeIn:{amount:1000,device:'Часы'},items:[{...phone,line:3,warranty:12},{...cable,line:4}],
    payments:[{method:'card',amount:89900}]}];
  S.returns=[{id:'ret',num:'В-12',saleId:'first',amount:101000,createdAt:'2026-11-13',
    items:[{line:2,qty:1},{line:1,qty:1}]},{id:'cable',num:'В-13',saleId:'last',amount:900,
    createdAt:'2026-12-13',items:[{line:4,qty:1}]}];
  S.unitcosts=[{unitId:u.id,name:'Замена аккумулятора',at:'2026-11-08',amount:3000,qty:1}];
  S.docs=[{id:'in',num:'П-11',status:'posted',type:'in',supplierId:'supplier',whTo:'wh',createdAt:'2026-11-01',
    lines:[{productId:u.productId,unitIds:[u.id],qty:1}]},{id:'move',num:'ПМ-7',type:'transfer',whFrom:'svc',whTo:'wh',
    status:'posted',createdAt:'2026-11-05',lines:[{productId:u.productId,unitLog:[{id:u.id}],qty:1}]}];
  const r={...S.repairs[0],imei:u.imei2,status:'done',closedAt:'2026-11-20',finalPrice:2000,warrantyDays:90};
  S.repairs=[r,{...r,id:'sn',num:'Р-2',imei:' icase-163 '},{...r,id:'bad',num:'Ошибка',unitId:'another'},
    {...r,id:'remote',num:'Другой филиал',pointId:'elsewhere'}];
  Object.assign(S.preorders[0],{unitId:u.id,status:'done',arrivedAt:'2026-12-11'});
  S.preorders.push({...S.preorders[0],id:'hidden',pointId:'elsewhere',num:'Чужой резерв'});
}'''


def used_report(browser,width):
    errors=[]
    page=setup(browser,width,'owner',errors,'/?ws=crm#analytics')
    page.evaluate(SEED)
    page.evaluate('''()=>{
      const {S}=App;
      Object.assign(App.ui,{anPer:'custom',anFrom:'2026-10-01',anTo:'2026-12-31'});
      S.units[0].originRef='Ч-100';
      S.sales=[...S.sales,{id:'intake',num:'Ч-100',pointId:App.me.pointId,createdAt:'2026-11-01',
        total:20000,items:[],payments:[],tradeIn:{device:'iPhone',amount:79000,imei:S.units[0].imei2}}];
    }''')
    select_analysis(page,'used')
    tiles=page.locator('.an .tile')
    def text(el):return el.inner_text().replace('\xa0',' ')
    assert text(tiles.nth(0))=='Продано б/у\n1\n90 000 ₽',text(tiles.nth(0))
    assert '7 000 ₽' in text(tiles.nth(1)) and '3 000 ₽' in text(tiles.nth(2))
    intake=page.locator('.an tr').filter(has_text='Ч-100')
    assert '90 000 ₽' in text(intake) and '7 000 ₽' in text(intake),text(intake)
    intake.locator('[data-act=unitHist]').click()
    assert '7 000 ₽' in text(page.locator('.device-facts'))
    page.click('#modal [data-act=close]')
    page.evaluate("App.ui.anTo='2026-11-30';App.render()")
    assert text(tiles.nth(0)).startswith('Продано б/у\n0\n') and '7 000 ₽' in text(intake)
    page.evaluate('''()=>{const {S}=App;S.units[0].originRef='';App.render()}''')
    assert '7 000 ₽' in text(intake)
    page.evaluate('''()=>{const {S}=App;
      S.sales=[...S.sales,{...S.sales[2],id:'old',num:'Ч-80',createdAt:'2026-05-01'}];App.render()}''')
    assert not intake.locator('[data-act=unitHist]').count() and '7 000 ₽' not in text(intake)
    page.evaluate('''()=>{const {S}=App;App.ui.anTo='2026-12-31';S.sales=S.sales.slice(0,3);
      S.units[0].originRef='Ч-100';S.sales[1].total=89900.01;App.render()}''')
    assert '7 000,01 ₽' in text(tiles.nth(1)) and '7 000,01 ₽' in text(intake)
    page.evaluate('App.S.sales[1].items[0].costKnown=false;App.render()')
    assert 'Нет данных' in text(tiles.nth(1)) and 'Нет данных' in text(intake)
    page.evaluate('''()=>{const {S}=App;S.sales[1].items[0].costKnown=true;
      S.returns=[...S.returns,{saleId:'last',items:[{line:3,qty:1}]}];App.render()}''')
    assert text(tiles.nth(0)).startswith('Продано б/у\n0\n') and '90 000' not in text(intake)
    page.evaluate('''()=>{const {S}=App;S.units[0].originRef='';
      S.units=[...S.units,{...S.units[0],id:'ambiguous',saleItemId:null}];App.render()}''')
    assert not intake.locator('[data-act=unitHist]').count()
    assert not errors,errors
    page.close()
    print('PASS used and trade-in',width)


def service(browser):
    errors=[]
    page=setup(browser,390,'master',errors,'/?ws=service#repairs')
    page.evaluate(SEED)
    page.evaluate('''()=>{const {S}=App,u=S.units.pop();
      S.sales.soldDevices=new Map([[u.id,{...u,receiptOnly:true}]]);
    }''')
    page.evaluate("App.ACT.openRepair('repair')")
    page.tap('#modal [data-act=odTab][data-id=info]')
    page.tap('#modal .device-link')
    page.wait_for_selector('.device-cover')
    text=page.inner_text('.device-passport')
    assert '12 мес.' in text and 'Р-1' in text
    assert all(t not in text for t in ('Себестоимость','Ч-124','В-12','Другой филиал','ПЗ-1','Продано за'))
    assert not page.locator('#modal [data-act=openSale], #modal [data-act=openUnit]').count()
    page.evaluate("App.S.sales[1].pointId='other';App.modalRefresh()")
    assert not page.locator('.device-passport').count()
    assert not errors,errors
    page.close()
    print('PASS service: local warranty without receipt')


def check(browser, width, role):
    errors=[]
    page=setup(browser,width,role,errors)
    page.evaluate(SEED)
    hit=page.tap if width<500 else page.click
    if width>=1000:
        for query in ['icase-163','353333333333334']:
            page.fill('#gsearch',query)
            assert page.locator('#gresults [data-act=unitHist]').inner_text().lower().startswith(query)
        hit('#gresults [data-act=unitHist]')
    else:
        page.evaluate("App.ACT.openSale('first')")
        hit('#modal .device-link')
    page.wait_for_selector('.device-passport')
    text=page.inner_text('.device-passport').replace('\xa0',' ')
    assert 'Ч-124' in page.inner_text('.device-cover') and '12 мес.' in text,text
    assert 'В-13' not in text and 'В-12' in text and 'Ч-119' in text
    assert 'Р-1' in text and 'Р-2' in text and 'Ошибка' not in text and 'ПЗ-1' in text
    assert '90 000' in text and '-100 000' in text,text
    assert page.evaluate('''()=>['#modal','.device-passport','.device-events', '.device-facts'].every(s=>{
      const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth+1})'''),(width,text)
    if role=='seller':
        assert all(t not in text for t in ('Себестоимость','прибыль','Другой филиал','Чужой резерв','ПМ-7','Подготовка'))
    else:
        assert all(t in text for t in ('7 000','83 000','3 000','ПМ-7','Тестовый поставщик')),text
    hit('#modal .acts [data-act=openSale][data-id=last]')
    hit('#modal .device-link')
    hit('#modal .acts [data-act=openUnit]')
    hit('#modal .acts [data-act=unitHist]')
    page.evaluate('''()=>{App.S.sales[1].items[0].costKnown=false;App.modalRefresh()}''')
    assert 'прибыль' not in page.inner_text('.device-passport')
    page.evaluate('''()=>{const {S}=App;S.units[0].status='in_repair';S.units[0].whId='wh';
      S.returns.push({id:'defect',saleId:'last',num:'В-14',amount:90000,createdAt:'2026-12-14',defect:true,
        items:[{line:3,qty:1}]});App.modalRefresh()}''')
    assert not page.locator('.device-cover').count() and 'Брак' in page.inner_text('.device-events')
    assert page.evaluate('''()=>{
      const s={createdAt:'2028-01-31T12:00:00',total:0.02,items:[1,2,3].map(line=>({line,price:0.01,qty:1}))};
      const refund={amount:0.01,items:[{line:3,qty:1},{line:2,qty:1}]};
      return App.deviceWarranty(s,{warranty:1}).end.getDate()===29&&
        App.receiptLines(s,refund).find(x=>x.item.line===3).cents===-1;
    }''')
    if role=='seller':
        page.evaluate("App.S.units[0].whId='another';App.modalRefresh();App.ACT.unitHist('unit')")
        assert not page.locator('.device-passport').count()
    else:
        page.evaluate('''()=>{Object.assign(App.S.units[0],{status:'in_stock',saleItemId:null});App.modalRefresh()}''')
        hit('#modal [data-act=unitPrep]')
        hit('#modal [data-act=unitHist]')
        page.evaluate('''()=>{const ready=App.dataReady;App.dataReady=k=>k!=='docs'&&ready(k);App.modalRefresh()}''')
        assert 'не загружена' in page.inner_text('.device-passport') and 'ПМ-7' not in page.inner_text('.device-events')
        page.evaluate('''()=>{
          const u=App.S.units[0];App.byId('products',u.productId).onSite=true;
          window.unitWrites=0;App.api.update=async()=>window.unitWrites++;
          App.ACT.openUnit(u.id);
        }''')
        assert page.is_enabled('#uPrice') and page.is_enabled('#uSite')
        page.evaluate("Object.assign(App.S.units[0],{status:'in_transit',whId:''})")
        hit('#modal [data-act=saveUnit]')
        assert page.evaluate('window.unitWrites')==0
        page.evaluate('App.ACT.openUnit(App.S.units[0].id)')
        assert page.is_disabled('#uPrice') and page.is_disabled('#uSite')
        assert not page.locator('#modal :is(input,textarea,select):enabled, #modal [data-act=saveUnit]').count()
    assert not errors,errors
    page.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        service(browser)
        for width in [390,1366]:
            used_report(browser,width)
        for width,role in [(320,'owner'),(390,'seller'),(1440,'owner'),(1280,'seller')]:
            check(browser,width,role)
            print('PASS device passport',width,role)
        browser.close()
