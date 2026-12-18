"""Click through the store hand-off. RPC payloads also covered in db/tests/shipments.sql."""
from crm_workflows import setup, os, sync_playwright

MOCK = '''()=>{
  const {S}=App;
  const seller=App.me.role==='seller';
  const stores=[{id:'wh',name:'Дзержинск',local:true},{id:'east',name:'Нижний Новгород',local:!seller}];
  const docs=window.parcels=[];
  App.api.rpc=async(name,{p_id:id,p_action:action,p_revision:revision,p_data:data,p_archive,p_state,p_offset})=>{
    if(name==='shipment_board')return {stores,docs:structuredClone(docs.filter(d=>
      ['cancelled','loss','received'].includes(d.state)===p_archive&&(!p_state||p_state===d.state||p_state==='road'&&['sent','partial'].includes(d.state))).slice(p_offset,p_offset+51))};
    if(name!=='shipment_action')throw Error(name);
    if(action==='request')docs.unshift({id,num:'МП-'+(42+docs.length),mine:true,src:data.src,dst:data.dst,
      fromName:stores.find(x=>x.id===data.src).name,toName:stores.find(x=>x.id===data.dst).name,
      history:[],revision:0,lines:data.lines.map(l=>{const p=App.byId('products',l.product);return {...l,name:p.name,serial:p.trackSerial,labels:[],received:0,receivedIds:[]}})});
    const d=docs.find(x=>x.id===id);
    if(d.revision!==revision)throw Error('Повторная операция');
    let qty=0;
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
      qty+=action==='send'?l.qty:item?.qty||0;
    }
    d.state={request:'requested',pack:'packed',send:'sent',receive:d.lines.every(l=>l.qty===l.received)?'received':'partial',cancel:'cancelled',loss:'loss'}[action];
    d.revision++;d.history.push({at:new Date().toISOString(),action,name:['pack','send'].includes(action)?'Иван Соколов':'Анна Миронова',note:data.note,qty});return d;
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

    if seller:
        p.click('[data-act=tMenu]')
    p.click('[data-act=shipments]')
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
        act('send',2)
        assert p.evaluate('parcels[0].state')=='sent'
        if role=='storekeeper':
            assert not p.locator('[data-sh=receive],#shScan').count()
            act('list')
            p.evaluate("App.me.pointId=App.byId('warehouses','wh').pointId")
            act('view')
        geometry()
        scan('QA-WRONG')
        assert 'Проверьте код' in p.inner_text('#shHint')
        scan('qa-a')
        act('receive',2)
        assert p.evaluate('parcels[0].state')=='sent'
        p.fill('#shNote','Второе место в пути')
        act('receive',2)
        assert p.is_visible('[data-sh=loss]')==(role!='storekeeper')
        assert p.evaluate('parcels[0].state')=='partial'
        scan('123456789012347')
        assert 'уже учтено' in p.inner_text('#shHint')
        act('list')
        p.select_option('#shFilter','road')
        assert 'В пути 2 из 3' in p.inner_text('.sh-manifest')
        geometry()
        act('view')
        p.fill('#shRows [data-qty="1"]','2')
        act('receive',2)
        assert p.evaluate('parcels[0].state')=='received'
        assert not p.locator('[data-sh=receive]').count()
        assert p.locator('.sh-log>div').count()==5
    assert not errors,errors
    p.close()
    print(width,role,'shipments OK',flush=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for w,r in [(390,'seller'),(320,'owner'),(390,'storekeeper'),(1440,'manager')]:
            run(b,w,r)
        b.close()
