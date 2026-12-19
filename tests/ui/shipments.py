"""Click through the store hand-off. RPC payloads also covered in db/tests/shipments.sql."""
from crm_workflows import setup, os, sync_playwright

MOCK = '''()=>{
  const {S}=App;
  const seller=App.me.role==='seller';
  const stores=[{id:'wh',name:'Дзержинск',local:true},{id:'east',name:'Нижний Новгород',local:!seller}];
  const docs=window.parcels=[];
  App.api.rpc=async(name,{p_id:id,p_action:action,p_revision:revision,p_data:data,p_archive,p_state,p_offset,p_query=''})=>{
    const q=p_query.toUpperCase();
    if(name==='shipment_board')return {stores,docs:structuredClone(docs.map(d=>({...d,roadHours:Math.floor((Date.now()-Date.parse(d.history.find(e=>e.action==='send')?.at))/3600000)})).filter(d=>
      (!q||[d.num,d.num.slice(3)].includes(q)||d.lines.some(l=>l.name.toUpperCase().includes(q)||
        [App.byId('products',l.product)?.sku,App.byId('products',l.product)?.barcode].some(x=>x?.toUpperCase()===q)||
        !seller&&l.labels.some(u=>[u.imei,u.imei2,u.sn].some(x=>x?.toUpperCase()===q))))&&
      ['cancelled','loss','received'].includes(d.state)===p_archive&&(!p_state||p_state===d.state||(p_state==='road'||p_state==='aged'&&d.roadHours>=48)&&['sent','partial'].includes(d.state))).slice(p_offset,p_offset+51))};
    if(name!=='shipment_action')throw Error(name);
    if(action==='request')docs.unshift({id,num:'МП-'+(42+docs.length),mine:true,src:data.src,dst:data.dst,
      fromName:stores.find(x=>x.id===data.src).name,toName:stores.find(x=>x.id===data.dst).name,
      history:[],revision:0,lines:data.lines.map(l=>{const p=App.byId('products',l.product);return {...l,name:p.name,serial:p.trackSerial,labels:[],received:0,receivedIds:[]}})});
    const d=docs.find(x=>x.id===id);
    if(d.revision!==revision)throw Error('Повторная операция');
    let qty=0;const items=[];
    for(const l of d.lines){
      const item=data.lines?.find(x=>x.product===l.product);
      const units=(item?.codes||[]).map(c=>App.findUnit(c));
      if(action==='pack')l.labels=units.map(u=>({id:u.id,imei:u.imei,imei2:u.imei2,sn:u.serialNo}));
      if(action==='receive'){l.received+=item.qty;l.receivedIds.push(...units.map(u=>u.id))}
      if(['send','receive'].includes(action)){
        const sending=action==='send',wh=sending?d.src:d.dst,p=App.byId('products',l.product);
        p.stock[wh]=(p.stock[wh]||0)+(sending?-l.qty:item.qty);
        for(const u of sending?l.labels:units)Object.assign(App.byId('units',u.id),{status:sending?'in_transit':'in_stock',whId:sending?'':d.dst});
      }
      const count=action==='loss'?l.qty-l.received:action==='send'?l.qty:['pack','receive'].includes(action)?item.qty:0;
      const ids=(action==='send'?l.labels:action==='loss'?l.labels.filter(u=>!l.receivedIds.includes(u.id)):units).map(u=>u.id);
      if(count)items.push({product:l.product,qty:count,ids});
      qty+=count;
    }
    d.state={request:'requested',pack:'packed',send:'sent',receive:d.lines.every(l=>l.qty===l.received)?'received':'partial',cancel:'cancelled',loss:'loss'}[action];
    d.revision++;d.history.push({at:new Date().toISOString(),action,name:seller?'':['pack','send'].includes(action)?'Иван Соколов':'Анна Миронова',note:data.note,qty,items:seller?undefined:items});return d;
  };
}'''


def run(browser, width, role):
    errors=[]
    seller=role=='seller'
    p=setup(browser,width,role,errors,'/?ws=pos&openShift#pos' if seller else '/?ws=crm&openShift#docs')
    p.evaluate('''()=>{
      const {S}=App;
      S.preorders=[];S.products[0].stock.east=3;
      S.products=[...S.products,{id:'phone',name:'Телефон',stock:{east:1},trackSerial:true}];
      S.units=[{id:'A',productId:'phone',whId:'east',status:'in_stock',imei:'123456789012347',imei2:'490154203237518',serialNo:'QA-A'}];
      if(App.me.role!=='seller'){
        App.me.pointId=null;S.warehouses=[...S.warehouses,{id:'east',name:'Второй',pointId:'two'}];
      }
    }''')
    p.evaluate(MOCK)

    def act(cmd,n=1):
        for _ in range(n):
            p.click(f'[data-sh="{cmd}"]')

    def scan(code,field='#shScan'):
        p.fill(field,code)
        p.press(field,'Enter')

    def geometry():
        assert p.evaluate('document.querySelector("#modal").scrollWidth<=document.querySelector("#modal").clientWidth+1')

    def preview(cmd):
        act(cmd)
        text=p.frame_locator('#prv iframe').locator('body').inner_text()
        p.click('[data-prv=close]')
        return text

    if seller:
        p.click('[data-act=tMenu]')
        p.click('.t-menu .drawer-more > summary')
    p.click('[data-act=shipments]')
    p.wait_for_selector('#shSearch')
    geometry()
    act('new')
    assert p.is_disabled('#shTo')==seller and p.input_value('#shFrom')=='east'
    scan('Телефон','#shQ')
    scan('100101','#shQ')
    p.fill('#shRows [data-qty="1"]','2')
    geometry()
    act('request')
    assert p.evaluate('parcels[0].lines.map(l=>l.qty)')==[1,2]
    if seller:
        assert not p.locator('[data-sh=pack],#shScan').count()
        act('list')
        assert 'IMEI' not in p.get_attribute('#shSearch','placeholder')
        scan('Телефон','#shSearch')
        act('view')
        assert not p.locator('.sh-prints,.sh-log details').count()
        act('cancel',2)
        assert p.evaluate('parcels[0].state')=='cancelled'
    else:
        if role=='storekeeper':
            act('list')
            p.evaluate("App.me.pointId=App.byId('warehouses','wh').pointId")
            act('view')
            assert not p.locator('[data-sh=pack],#shScan').count()
            act('list')
            p.evaluate("App.me.pointId='two'")
            act('view')
        act('cam')
        if p.is_visible('[data-cam=type]'):
            p.click('[data-cam=type]')
        p.fill('.camtype input','490154203237518')
        p.click('[data-cam=ok]')
        scan('123456789012347')
        assert 'уже учтено' in p.inner_text('#shHint'),p.inner_text('#shHint')
        scan('100101')
        scan('100101')
        act('pack',2)
        assert p.evaluate('parcels[0].state')=='packed'
        assert not p.locator('.sh-prints').count()
        act('send',2)
        assert p.evaluate('parcels[0].state')=='sent'
        assert 'Меньше часа' in p.inner_text('.sh-transit')
        p.evaluate('parcels[0].history[2].at=new Date(Date.now()-53*3600000).toISOString()')
        if role=='storekeeper':
            assert not p.locator('[data-sh=receive],#shScan').count()
            act('list')
            p.evaluate("App.me.pointId=App.byId('warehouses','wh').pointId")
            act('view')
        geometry()
        assert not p.locator('[data-sh=report]').count()
        text=preview('waybill')
        assert all(x in text for x in ['МП-42','Нижний Новгород','Дзержинск','Иван Соколов','490154203237518','QA-A']),text
        scan('QA-WRONG')
        assert 'Проверьте код' in p.inner_text('#shHint')
        scan('qa-a')
        act('receive',2)
        assert p.evaluate('parcels[0].state')=='sent'
        p.fill('#shNote','Второе место в пути')
        act('receive',2)
        assert p.is_visible('[data-sh=loss]')==(role!='storekeeper')
        assert p.evaluate('parcels[0].state')=='partial'
        assert '2 дн. 5 ч в пути' in p.inner_text('.sh-transit .sh-aged')
        assert 'Осталось принять: 2 шт.' in p.inner_text('.sh-transit')
        text=preview('report')
        assert 'Второе место в пути' in text and 'QA-A' not in text and 'Анна Миронова' in text,text
        scan('123456789012347')
        assert 'уже учтено' in p.inner_text('#shHint')
        act('list')
        p.select_option('#shFilter','aged')
        assert 'Ожидаем: Чехол' in p.inner_text('.sh-manifest')
        assert '2 дн. 5 ч' in p.inner_text('.sh-manifest .sh-aged')
        geometry()
        # One model, two devices: the IMEI2 of the accepted phone must not
        # be presented as pending just because its sibling is still in transit.
        p.evaluate('''()=>{
          const copy=structuredClone(parcels[0]);copy.id='siblings';copy.num='МП-43';
          copy.lines[0].qty=2;copy.lines[0].labels.push({id:'B',sn:'QA-B'});
          parcels.unshift(copy);
        }''')
        scan('490154203237518','#shSearch')
        assert 'Уже принято: Телефон' in p.inner_text('[data-key=siblings]')
        scan('QA-B','#shSearch')
        assert 'Ожидаем: Телефон' in p.inner_text('[data-key=siblings]')
        p.evaluate('parcels.shift()')
        p.fill('#shSearch','')
        p.select_option('#shFilter','road')
        assert 'В пути 2 из 3' in p.inner_text('.sh-manifest')
        scan('qa-unknown','#shSearch')
        assert 'Совпадений нет' in p.inner_text('.shipment')
        p.fill('#shSearch','490154203237518')
        act('find')
        assert p.input_value('#shFilter')=='road'
        assert 'Уже принято: Телефон' in p.inner_text('.sh-manifest')
        geometry()
        act('view')
        assert 'QA-A' in p.inner_text('.sh-log details[open]')
        assert 'Анна Миронова' in p.inner_text('.sh-log details[open]')
        geometry()
        if role=='owner':
            p.fill('#shNote','Нет кабелей <коробка>')
            act('loss',2)
            text=preview('report')
            assert 'Недостача подтверждена' in text and 'Нет кабелей <коробка>' in text,text
            assert not errors,errors
            p.close()
            print(width,role,'shipments OK',flush=True)
            return
        p.fill('#shRows [data-qty="1"]','2')
        act('receive',2)
        assert p.evaluate('parcels[0].state')=='received'
        assert not p.locator('.sh-transit').count()
        assert not p.locator('[data-sh=receive]').count()
        assert p.locator('.sh-log>div').count()==5
        assert not p.locator('[data-sh=report]').count()
        act('list')
        scan('qa-a','#shSearch')
        act('view')
        assert 'QA-A' in p.inner_text('.sh-log details[open]')
        assert 'QA-A' not in p.locator('.sh-log details').last.text_content()
        act('list')
        p.click('[data-sh=tab][data-key="0"]')
        assert p.input_value('#shSearch')=='qa-a' and not p.locator('.sh-manifest').count()
    assert not errors,errors
    p.close()
    print(width,role,'shipments OK',flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for w,r in [(390,'seller'),(320,'owner'),(390,'storekeeper'),(1440,'manager')]:
            run(b,w,r)
        b.close()
