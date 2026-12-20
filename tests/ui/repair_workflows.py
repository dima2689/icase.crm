"""Service workspace scenarios. Local assets and synthetic data only."""
from crm_workflows import os, setup, sync_playwright


def check_mentions(page,role):
    page.wait_for_selector('.od-list')
    assert page.locator('#rdBell').is_visible()
    page.evaluate('App.repairInbox.refresh()')
    page.evaluate("""()=>{
      const {S,me}=App;
      window.oldRpc=App.sb.rpc;
      window.beforeMentionReload=App.reload;
      App.reload=async(...args)=>{
        const result=await beforeMentionReload(...args);
        if(args[0].includes('repairs'))S.repairs[0].history.push({id:79,note:'Проверьте <экран>',by:'tech',at:new Date().toISOString()});
        return result;
      };
      window.inboxRead=false;
      window.mentionCalls=[];
      S.staff.push({id:'tech',fullName:'Аня Тест',active:true,role:'master',pointId:S.repairs[0].pointId},
                   {id:'foreign',fullName:'Другая точка',active:true,role:'seller',pointId:'elsewhere'});
      App.sb.rpc=(fn,args)=>{
        if(fn==='repair_mention_add'){
          mentionCalls.push(args);
          return Promise.resolve({data:null});
        }
        if(fn==='repair_mention_list')return Promise.resolve({data:[{
          id:'notice',history_id:'79',recipient_id:me.id,repair_id:'repair',num:'Р-1',author:'Иван',
          excerpt:'Проверьте <экран>',created_at:new Date().toISOString(),
          read_at:inboxRead?new Date().toISOString():null,unread:inboxRead?0:1
        }]});
        if(fn==='repair_mention_read'){
          inboxRead=args.p_id==='notice'&&S.repairs[0].history.some(h=>h.id===79);
          return Promise.resolve({data:inboxRead?'repair':null});
        }
        return oldRpc.call(App.sb,fn,args);
      };
      window.dispatchEvent(new Event('focus'));
    }""")
    try:
        page.wait_for_function("document.querySelector('#rdBell b')?.textContent==='1'")
        if role=='owner':
            page.evaluate("App.changeWorkspace('crm','dashboard')")
            page.wait_for_function("App.ws==='crm'")
        if role=='seller':
            page.locator('#toast [data-act=rdMentionOpen]').click()
        else:
            page.evaluate('''()=>{
              window.beforeList=App.sb.rpc;
              App.sb.rpc=(fn,args)=>fn==='repair_mention_list'?new Promise(resolve=>window.allowList=()=>resolve(beforeList(fn,args))):beforeList(fn,args);
            }''')
            page.locator('#rdBell').click()
            assert 'Проверьте' not in page.locator('.rd-inbox').inner_text()
            page.evaluate("()=>{App.sb.rpc=beforeList;allowList()}")
            note=page.locator('.rd-inbox [data-act=rdMentionOpen]')
            assert 'Проверьте <экран>' in note.inner_text()
            assert note.evaluate('n=>n.scrollWidth<=n.clientWidth+1')
            note.click()
        page.wait_for_selector('#reDiag')
        assert page.evaluate("inboxRead && App.ws==='service' && App.ui.view==='repairs'")
        assert page.locator('#rdBell b').is_hidden()
        page.locator('[data-act=rdComments]').click()
        assert not page.locator('#rdTag option[value="foreign"]').count()
        page.locator('#rdTag').select_option('tech')
        assert page.locator('#rdNote').input_value().strip()=='@Аня Тест'
        page.locator('#rdNote').fill('Имя удалено')
        assert not page.locator('#rdRecipients').is_visible()
        page.locator('#rdNote').fill('@Аня Тест, проверьте @Аня Тест')
        page.locator('#rdPrivate').check()
        assert not page.locator('#rdRecipients').is_visible()
        page.locator('#rdSend').click()
        page.wait_for_function("!document.querySelector('#rdNote').value && !document.querySelector('#rdNote').readOnly")
        assert page.evaluate("!mentionCalls.length")
        page.locator('#rdPrivate').uncheck()
        page.locator('#rdNote').fill('@Аня Тест, проверьте @Аня Тест')
        page.locator('#rdSend').click()
        page.wait_for_function("mentionCalls.length===1 && !document.querySelector('#rdNote').readOnly")
        assert page.evaluate('mentionCalls[0].p_recipients')==['tech']
        page.keyboard.press('Escape')
        page.keyboard.press('Escape')
    finally:
        page.evaluate("()=>{App.reload=beforeMentionReload;App.sb.rpc=oldRpc;App.S.staff=App.S.staff.filter(s=>!['tech','foreign'].includes(s.id))}")


def check_desk(page,role):
    page.evaluate("App.ACT.repView('home')")
    def fits(selector):
        assert page.locator(selector).first.evaluate('n=>n.scrollWidth<=n.clientWidth+2'),selector
    fits('.rd-home')
    if role=='owner':
        page.locator('.rd-eye').click()
        assert page.locator('.rd-number strong').inner_text()==page.evaluate('App.money(0.10)')
        page.locator('.rd-number').click()
        assert page.locator('#rdResults .rd-end small').first.inner_text()==page.evaluate('App.money(0.10)')
        page.keyboard.press('Escape')
        page.locator('.rd-eye').click()
    page.locator('[data-act=rdGroup][data-id=ready]').first.click()
    page.locator('#modal [data-act=rdPreview]').first.click()
    fits('.rd-dialog')
    assert 'Телефон' in page.locator('.rd-dialog').inner_text()
    page.keyboard.press('Escape')
    assert page.locator('#modal [data-act=rdPreview]').first.is_visible()
    page.keyboard.press('Escape')
    page.keyboard.press('Control+k')
    page.locator('#rdQuery').fill('9000000000')
    page.keyboard.press('Enter')
    page.locator('.rd-dialog [data-rd=full]').click()
    page.locator('#rsName').fill('Черновик')
    page.locator('[data-act=rdComments]').first.click()
    assert not page.locator('#rdPrivacy').is_visible()
    assert page.locator('#rdNote').evaluate('n=>n.offsetWidth>=n.form.clientWidth-2')
    page.locator('#rdNote').fill('Не отправлено')
    page.keyboard.press('Escape')
    assert page.locator('#rsName').input_value()=='Черновик'
    page.keyboard.press('Escape')
    if role=='owner':
        page.evaluate("""() => {
            window.rdCalls=[];window.rdApi=App.api;window.rdReload=App.reload;
            App.reload=async()=>true;
            App.api={rpc:async(fn,args)=>{
                rdCalls.push([fn,args]);
                if(fn==='repair_private_list')return [];
            }};
        }""")
        try:
            page.evaluate("App.ACT.openRepair('repair')")
            page.locator('[data-act=rdComments]').first.click()
            page.locator('#rdNote').fill('Личная запись')
            page.locator('#rdPrivate').check()
            assert page.locator('#rdPrivacy').is_visible()
            assert not page.locator('#rdTag').is_visible()
            page.locator('#rdSend').click()
            page.wait_for_function("rdCalls.some(c=>c[0]==='repair_private_add')")
            assert not page.evaluate("rdCalls.some(c=>c[0]==='repair_update')")
            page.locator('#rdNote').fill('Для команды')
            page.locator('#rdPrivate').uncheck()
            page.locator('#rdNote').press('Control+Enter')
            page.wait_for_function("rdCalls.some(c=>c[0]==='repair_update' && c[1].p.note==='Для команды')")
            page.locator('#rdNote').fill('Черновик после смены оператора')
            page.locator('#rdPrivate').check()
            page.evaluate("emitOperator('replacement')")
            assert not page.locator('.rd-dialog').count()
            page.evaluate("App.ACT.rdComments('repair')")
            assert not page.locator('.rd-dialog').count()
            page.evaluate("emitOperator(App.me.id)")
            page.evaluate('App.closeModal()')
        finally:
            page.evaluate("() => {App.api=rdApi;App.reload=rdReload}")
    page.locator('[data-act=rdSearch]').first.click()
    page.locator('#rdQuery').fill('100101')
    assert 'Чехол' not in page.locator('#rdResults').inner_text()
    page.locator('#rdQuery').fill('200202')
    assert 'Шлейф' in page.locator('#rdResults').inner_text()
    page.keyboard.press('Escape')
    fits('#view')


def exercise(page, width, role):
    page.wait_for_selector('.od-list')
    page.locator('.od-head .od-by').click()
    page.get_by_text('Сначала старые',exact=True).click()
    page.locator('.od-gear').click()
    page.locator('.od-fields input[value=master]').check()
    page.locator('[data-act=odSaveCols].pri').click()
    assert page.locator('.rd-record .od-master').count()
    page.locator('.od-gear').click()
    page.locator('[data-act=odSaveCols][data-id=default]').click()
    page.evaluate('''() => {
        const {S}=App;
        S.products.push({id:'flex',name:'Шлейф',barcode:'200202',price:590,stock:{svc:2}},
            {id:'glass',name:'Стекло модуля',price:600,stock:{svc:0,wh:7}},
            {id:'phone',name:'Телефон IMEI',trackSerial:true,stock:{svc:1}});
    }''')
    check_mentions(page,role)
    check_desk(page,role)
    assert page.evaluate("App.ws==='service' && App.ui.view==='repairs'")
    assert page.locator('[data-act=newRepair]').count()
    page.locator('.rd-tabs [data-id=board]').click()
    page.wait_for_selector('.rboard')
    page.locator('[data-act=repFilter][data-id=ready]').last.click()
    assert page.locator('.rlist').is_visible()
    page.locator('#repQ').fill('нет такой квитанции')
    page.wait_for_selector('.rlist .empty')
    page.locator('#repQ').fill('9000000000')
    page.wait_for_function("App.ui.repQ==='9000000000'")
    page.locator('.od-tabs [data-id=all]').click()
    page.locator('[data-act=openRepair][data-id=repair]').first.click()
    page.wait_for_selector('#reDiag')
    page.locator('#rsName').fill('Черновик работы')
    page.locator('[data-act=odTab][data-id=info]').click()
    assert page.locator('.rside').is_visible()
    page.locator('[data-act=odTab][data-id=work]').click()
    assert page.locator('#rsName').input_value()=='Черновик работы'
    assert page.locator('#rpQ').count()==int(role!='seller')
    if role!='seller':
        page.locator('.od-materials summary').click()
        q=page.locator('#rpQ')
        q.fill('100101')
        assert 'Чехол' not in page.locator('#rpBox').inner_text()
        q.press('Enter')
        q.fill('Стекло модуля')
        assert '0 шт' in page.locator('#rpBox').inner_text() and '7' not in page.locator('#rpBox').inner_text()
        q.fill('200202')
        assert 'Шлейф' in page.locator('#rpBox').inner_text()
        q.fill('')
    if role!='owner':
        return []
    return page.evaluate("""async () => {
      const {S,ACT}=App, r=S.repairs[0], issues=[], calls=[];
      const check=(ok,label)=>{if(!ok)issues.push(label)};
      const el=id=>document.getElementById(id);
      const input=(id,v,type='input')=>{
        const node=el(id);node.value=v;node.dispatchEvent(new Event(type,{bubbles:true}));
      };
      const open=(name,id=r.id)=>{
        App.closeModal();ACT[name](id);
        check(el('modal').scrollWidth<=el('modal').clientWidth+2,name+' width');
        for(const b of el('modal').querySelectorAll('[data-act]'))check(!!ACT[b.dataset.act],b.dataset.act+' missing');
      };
      const call=name=>calls.filter(c=>c[0]===name).at(-1)?.[1];
      const old=App.api, reload=App.reload, print=App.printDocForm;
      App.api={
        rpc:async(k,p)=>{calls.push([k,p]);if(k==='repair_create')return 'fresh'},
        insert:async(k,p)=>calls.push([k,p]),update:async(k,i,p)=>calls.push([k,p]),
        remove:async(k,i)=>calls.push([k,i]),insertMany:async(k,p)=>calls.push([k,p]),
        customer:async()=>'client'
      };
      App.reload=async()=>true;
      App.printDocForm=(type,row)=>calls.push([type,row.id]);
      try{
        if(!S.staff.some(m=>m.id==='owner'))S.staff.push({id:'owner',role:'owner',fullName:'Владелец'});
        S.customers.push({id:'second',name:'Анна',phone:'9000000001'});
        S.settings[0].repairWarrantyDays=0;
        S.services.push({id:'a',name:'Работа А',price:0.1},{id:'b',name:'Работа Б',price:0.2});
        S.svcprices.push(...S.services.map(x=>({modelId:'model',serviceId:x.id,price:x.price})));
        open('newRepair');
        const scanner=App.scan;
        try{
          App.scan=({onCode})=>onCode("123456789012347");
          ACT.repScanImei();
          check(el('rImei').value==='123456789012347','scan result');
        }finally{App.scan=scanner}
        ACT.repQk('rKit|Без SIM');ACT.repQk('rKit|Без SIM');ACT.repQk('rLook|Царапины');
        check(el('rKit').value==='Без SIM'&&el('rLook').value==='Царапины','intake chips');
        const canvas=document.createElement('canvas'),files=new DataTransfer();
        files.items.add(new File([await new Promise(ok=>canvas.toBlob(ok))],'photo.png',{type:'image/png'}));
        el('rPhIn').files=files.files;el('rPhIn').dispatchEvent(new Event('change'));
        check(!!el('rPhPrev').querySelector('img')&&App.repIntakeData().photos.length===1,'photo preview');
        open('newRepair');check(!App.repIntakeData().photos.length,'photo carried over');
        input('rPhone','9000000000'); input('rPhone','9000000001');
        check(el('rName').value==='Анна','stale name');
        input('rPhone','9000000002');check(!el('rName').value,'name copied to new client');
        input('rName','Своё имя');input('rPhone','9000000003');check(el('rName').value==='Своё имя','manual name');
        check(el('rWar').value==='0','zero warranty');
        input('rDevice','Тест'); ACT.inSvc('a');ACT.inSvc('b');
        check(el('rEst').value==='0.3','model total');
        input('rDevice','Другая модель');check(!el('rEst').value,'stale estimate');
        input('rImei','OLD12345678');el('rCust')._ds=[{name:'Тест',code:''}];ACT.inDev('0');
        check(!el('rImei').value,'stale serial');
        input('rDevice','Тест');ACT.inSvc('a');input('rProblem','Не включается');
        ACT.repDueQ('3');ACT.repPreQ('50%');check(el('rPre').value==='0.05','half advance');
        ACT.chkToggle('in|Экран');ACT.chkToggle('in|Экран');
        ACT.patOpen();ACT.patTap('1');ACT.patTap('2');ACT.patTap('5');ACT.patTap('8');ACT.patOk();
        check(!!App.patSvg(el('rPass').value),'pattern');
        input('rWar','-1');check(!App.validateFor('saveRepair'),'negative warranty');
        input('rWar','0');
        const entry=S.svcprices.find(x=>x.serviceId==='a');
        entry.price=1;await ACT.saveRepair('');check(!call('repair_create'),'changed quote');
        entry.price=0.1;ACT.inSvc('a');input('rEst','1');input('rPre','0.15');
        await ACT.saveRepair('');check(!call('repair_create'),'advance above work');
        input('rEst','0.1');input('rPre','0.05');await ACT.saveRepair('');
        const intake=call('repair_create')?.p;
        check(intake?.request_id && intake.services?.[0]?.service_id==='a' && intake.checklist?.intake?.['Экран']==='bad','atomic intake');
        open('openRepair');
        input('reDiag','Черновик');input('rsName','Чистка');input('rsPrice','-1');
        await ACT.repSvcAdd(r.id);check(!call('repair_services'),'negative work price');
        input('rsPrice','1.005');await ACT.repSvcAdd(r.id);check(!call('repair_services'),'subkopeck work');
        input('rsPrice','10.01');await ACT.repSvcAdd(r.id);
        check(call('repair_services')?.price===10.01 && !el('rsName').value,'work reset');
        check(el('reDiag').value==='Черновик','lost diagnosis');
        const before=calls.length;
        input('reWar','-2','change');await Promise.resolve();
        check(calls.length===before,'negative edited warranty');
        input('reDue','2028-11-12','change');await Promise.resolve();
        check(call('repair_update')?.p.due_date==='2028-11-12','due date');
        input('rsName','Новая работа');r.masterId='owner';r.dueDate='2028-12-13';
        App.modalRefresh();
        check(el('reDue').value===r.dueDate && el('reMaster').value==='owner','stale status fields '+el('reDue').value+' '+el('reMaster').value);
        check(el('rsName').value==='Новая работа','lost work draft');
        r.parts=[{id:1,productId:'product',price:990.90,qty:2,whId:'wh',name:'Защитное стекло'}]
        r.partReqs=[{id:'q',status:'ordered',name:'Дисплей',qty:1}];open('openRepair');r.partReqs=[];
        r.parts=[{id:1,returned:true,price:5,qty:1,name:'Деталь'}];open('openRepair');
        check(!!el('reEst'),'returned part prevents quote');r.parts=[];
        ACT.rqNew(r.id,S.products[0]);input('rqQ','Другой модуль');input('rqQty','2');
        await ACT.rqSave();
        const request=call('repair_part_request');
        check(!request.p_product && request.p_name==='Другой модуль' && request.p_qty===2,'wrong part');
        open('rqNew');input('rqQty','');check(!App.validateFor('rqSave'),'empty quantity');
        r.checklist={intake:{'Экран':'bad'}};open('repCheck');ACT.chkAll('co|ok');await ACT.repCheckSave(r.id);
        check(call('repair_set')?.p.checklist.issue['Экран']==='ok','checklist');
        open('repPay');input('rpAmt','101');await ACT.repPayOk(r.id);check(!call('repair_pay_once'),'advance exceeds quote');
        open('repPay');ACT.repPayQ('100.25');const requestId=el('rpAmt').dataset.requestId;
        await ACT.repPayOk(r.id);check(requestId&&call('repair_pay_once')?.p_request===requestId&&call('repair_pay_once')?.p_amount===100.25,'advance');
        open('repIssue');input('riFinal','0');
        check(!!el('riRefund')&&!el('riRefund').closest('[hidden]'),'refund selector');
        if(el('riRefund'))input('riRefund','card','change');
        await ACT.repIssueOk(r.id);
        check(call('repair_issue')?.p_payments[0]?.method==='card','forced cash refund');
        open('repCancel');input('rcWhy','Отказ');input('rcFee','1.25');
        check(el('modal').innerText.includes('1,15'),'missing cancellation balance');
        await ACT.repCancelOk(r.id);check(call('repair_cancel')?.p_fee===1.25,'diagnostics fee');
        r.status='done';r.closedAt=new Date().toISOString();r.warrantyDays=0;
        check(!App.repWarrantyEnd(r),'phantom warranty');
        for(const [a,type] of [['repReceipt','repair_order'],['repIntakeAct','repair_intake'],['repAct','repair_works']]){
          ACT[a](r.id);check(call(type)===r.id && App.renderDocForm(type,r).includes(r.num),type);
        }
        r.warrantyDays=30;open('repWarranty');check(el('rDevice').value===r.device,'warranty intake');
        const printLabel=App.printHtml;
        try{
          let label='';App.printHtml=html=>{label=html};ACT.repLabel(r.id);
          check(label.includes(r.num)&&label.includes('<svg'),'QR label');
        }finally{App.printHtml=printLabel}
        r.status='new';open('openRepair');await ACT.repNext(r.id);
        check(call('repair_update')?.p.status==='diag','diagnostics');
        r.status='diag';r.approveToken='qa';S.settings[0].siteUrl='https://shop.example';
        await ACT.repToApprove(r.id);
        check(call('repair_update')?.p.status==='approve'&&el('rlT')?.value.includes(App.repApproveLink(r)),'approval');
        await ACT.repAgree(r.id);
        check(call('repair_update')?.p.approved_sum===100.35,'approved amount');
        r.status='work';await ACT.repReady(r.id);
        check(call('repair_update')?.p.status==='ready','ready');
        open('repMsg');check(el('rmT').value.includes(r.num),'message');
        r.status='work';r.partReqs=[{status:'ordered'}];const n=calls.length;
        await ACT.repReady(r.id);check(calls.length===n,'pending parts');
      }finally{App.api=old;App.reload=reload;App.printDocForm=print;App.closeModal()}
      return issues;
    }""")


def stock_flow(page,width,role):
    page.wait_for_selector('.od-list')
    page.evaluate("""()=>{
      const {S}=App;
      S.products.push({id:'only',name:'Шлейф кнопки включения',sku:'SP-12',price:500,stock:{svc:2}},
        {id:'zero',name:'Дисплей',barcode:'200212',price:7000,stock:{svc:0,wh:5}},
        {id:'other',name:'Другая точка',stock:{other:3}},
        {id:'imei',name:'Серийный телефон',trackSerial:true,stock:{svc:1}});
      App.ACT.rdGo('stock')
    }""")
    assert page.evaluate("""()=>{
      const retail=App.byId('products','zero'), part=App.byId('products','only');
      if(App.servicePart(retail,'wh')||App.whereElse(part,'wh'))return false;
      const mixed={...retail,stock:{wh:5,svc:2}};
      return App.qtyTotal(mixed)===7&&App.retailQty(mixed)===5&&
        !App.inRetailCatalog(part)&&App.inRetailCatalog(mixed,'wh')&&!App.inRetailCatalog(mixed,'svc');
    }""")
    if role=='manager':
        assert page.evaluate("""async()=>{
          const reload=App.reload,open=App.ACT.poOpen;
          let loaded=false,opened=false;
          App.S.tasks.push({id:'task-po',refType:'po',refId:'order',title:'Поставка'});
          App.reload=async cols=>{
            const ok=await reload(cols);
            if(cols.includes('porders'))loaded=true;
            return ok
          };
          App.ACT.poOpen=id=>{opened=loaded&&id==='order'&&App.ui.view==='suppliers'};
          await App.ACT.taskDrill('task-po');
          App.reload=reload;
          App.ACT.poOpen=open;
          await App.changeWorkspace('service','stock');
          return opened
        }""")
        page.evaluate("location.hash='docs'")
        page.wait_for_function("App.ws==='crm'&&App.ui.view==='docs'",timeout=4000)
        page.evaluate("App.changeWorkspace('crm','stock')")
        page.wait_for_function("App.ui.view==='stock'")
        assert 'Шлейф кнопки включения' not in page.locator('#main').inner_text()
        assert 'Дисплей' in page.locator('#main').inner_text()
        assert not page.locator('[data-stock-quick=wh] option[value=svc]').count()
        page.evaluate("App.changeWorkspace('service','stock')")
    elif role=='master':
        assert page.evaluate("App.workspaceFor('docs')===null")
    q=page.locator('#serviceStockQ')
    q.wait_for()
    body=page.locator('#serviceRows')
    assert body.locator('button').count()==2,body.inner_text()
    assert 'Нет в наличии' in body.inner_text() and '2 шт.' in body.inner_text()
    assert page.evaluate('document.body.scrollWidth<=innerWidth')
    category=page.locator('#serviceCategory')
    category.select_option('display')
    assert body.locator('.service-part').count()==1 and 'Дисплей' in body.inner_text()
    q.fill('SP-12')
    q.press('Enter')
    assert not page.locator('.rd-preview').count()
    q.fill('')
    category.select_option('none')
    assert body.locator('.service-part').count()==1 and 'Шлейф' in body.inner_text()
    category.select_option('')
    if role=='owner':
        page.evaluate("""()=>{
          const original=App.api.rpc;
          App.api.rpc=async(fn,args)=>{
            if(fn==='save_service_category'){
              window.mockCat={id:args.p_id||'extra',name:args.p_name};
              return mockCat.id
            }
            if(fn==='set_service_category'){
              if(args.p_wh!=='svc'||args.p_product!=='only')throw Error('wrong part');
              window.mockAssignment=args.p_category;
              return
            }
            return original(fn,args)
          };
          const reload=App.reload;
          App.reload=async(cols,...opts)=>{
            if(cols.length!==1||!['partcats','partlinks'].includes(cols[0]))return reload(cols,...opts);
            if(cols[0]==='partcats')App.S.partcats=[App.S.partcats[0],mockCat];
            else App.S.partlinks=[App.S.partlinks[0],...(mockAssignment?[{id:'only',categoryId:mockAssignment}]:[])];
            App.render();
            return true
          }
        }""")
        for current,name in [('', 'Шлейф'),('extra','Шлейфы и кнопки')]:
            page.locator('[data-act=partCategories]').click()
            page.locator('#partCategoryId').select_option(current)
            page.locator('#partCategoryName').fill(name)
            page.locator('#partCategorySave').click()
            page.wait_for_selector('#partCategoryName',state='detached')
        for value in ['extra','']:
            body.locator('[data-id=only]').click()
            page.locator('#assignPartCategory').select_option(value)
            page.locator('#assignPartSave').click()
            page.wait_for_selector('#assignPartSave',state='detached')
            category.select_option(value or 'none')
            assert 'Шлейф кнопки' in body.inner_text()
            assert ('Шлейфы и кнопки' in body.inner_text())==bool(value)
            category.select_option('')
    elif role=='master':
        assert not page.locator('[data-act=partCategories]').count()
    page.locator('#serviceOnly').check()
    assert body.locator('button').count()==1
    page.locator('#serviceOnly').uncheck()
    q.fill('100101')
    assert body.locator('button').count()==0
    q.fill('SP-12')
    assert body.locator('button').count()==1
    q.press('Enter')
    page.wait_for_selector('.rd-preview')
    assert '2 шт.' in page.locator('.rd-preview').inner_text()
    page.keyboard.press('Escape')
    q.fill('')
    assert page.evaluate("""()=>{
      const pt=App.point(),id=pt.id,w=App.byId('warehouses','svc');
      const initial=App.serviceWhOf({pointId:id})==='svc'&&!App.serviceWhOf({pointId:'missing'});
      w.active=false;
      const disabled=!App.serviceWh();
      w.active=true;
      pt.serviceWh='wh';
      const shared=!App.serviceWh();
      pt.serviceWh='svc';
      return initial&&disabled&&shared&&!App.retailProduct(App.byId('products','only'))&&App.retailProduct(App.byId('products','zero'));
    }""")
    page.evaluate("""()=>{
      const r=App.S.repairs[0];
      r.partReqs=[{id:'partial',productId:'zero',name:'Дисплей',status:'ordered',receivedQty:1,qty:2}];
      App.ACT.openRepair(r.id);
      window.installs=[];
      App.api.insert=async()=>{throw Error('unexpected direct write')};
      App.api.rpc=async(name,args)=>{
        if(name!=='install_repair_part')throw Error(name);
        installs.push(args);
        if(installs.length===1)throw Error('timeout');
        await new Promise(done=>window.finishInstall=done);
        return 123
      };
      App.reload=async()=>true;
    }""")
    assert 'получено 1 из 2' in page.locator('#modal').inner_text()
    page.locator('.od-materials summary').click()
    part=page.locator('#rpQ')
    page.locator('#rpCategory').select_option('display')
    part.fill('SP-12')
    part.press('Enter')
    assert not page.evaluate('installs.length')
    page.locator('#rpCategory').select_option('')
    for _ in range(3):
        part.fill('SP-12')
        part.press('Enter')
    calls=page.evaluate('installs')
    assert len(calls)==2 and calls[0]==calls[1] and calls[0]['p_request'],calls
    assert calls[0]['p_wh']=='svc' and calls[0]['p_price']==500 and 'cost' not in calls[0]
    page.evaluate("finishInstall();App.closeModal()")
    if role in ('owner','manager'):
        page.locator('#serviceTransfer summary').click()
        page.locator('[data-act=serviceDoc][data-id=transfer]').click()
        page.wait_for_selector('#dTo')
        assert page.locator('#dFrom').input_value()=='wh'
        assert not page.locator('[data-act=trFill]').count()
        page.locator('#dQ').fill('Шлейф')
        assert 'Шлейф' not in page.locator('#dPick').inner_text()
        page.locator('#dQ').fill('200212')
        page.locator('#dQ').press('Enter')
        assert page.locator('#lq0').input_value()=='1'
        assert page.locator('#dTo').input_value()=='svc'
        page.evaluate("""()=>{
          window.documents=[];
          App.api.doc=async(...args)=>{
            documents.push(args);
            await new Promise(done=>window.finishPost=done);
            return {id:'doc',num:'T-1'}
          };
        }""")
        page.locator('#lq0').fill('6')
        page.locator('[data-act=docPost]').click()
        assert not page.evaluate('documents.length')
        page.locator('#lq0').fill('2')
        page.locator('[data-act=docPost]').click()
        page.locator('[data-act=stockDocSave]').click()
        assert page.evaluate("""()=>{
          const [[head,lines,post]]=documents;
          return documents.length===1&&post&&head.wh_from==='wh'&&head.wh_to==='svc'
            &&head.request_id&&lines[0].product_id==='zero'&&lines[0].qty===2;
        }""")
        page.evaluate('finishPost()')
        page.wait_for_selector('#dTo',state='hidden')
        page.evaluate("App.closeModal();App.changeWorkspace('service','stock')")
        page.locator('[data-act=serviceDoc][data-id=in]').click()
        page.wait_for_selector('#dTo')
        assert page.locator('#dTo').input_value()=='svc'
        page.locator('#dQ').fill('Серийный телефон')
        assert 'Серийный телефон' not in page.locator('#dPick').inner_text()
        page.evaluate("App.closeModal();App.changeWorkspace('service','stock')")
        page.locator('#serviceTransfer summary').click()
        page.locator('[data-act=serviceDoc][data-id=back]').click()
        assert page.locator('#dFrom').input_value()=='svc'
        assert page.locator('#dTo').input_value()=='wh'
        page.evaluate("App.closeModal();App.changeWorkspace('crm','receive')")
        page.locator('#rcvWh').select_option('svc')
        page.locator('#rcvQ').fill('Серийный телефон')
        assert not page.locator('#rcvPick [data-rpick=imei],#rcvPick [data-rpick=__dev]').count()
        page.evaluate('App.ACT.rcvBulkModal()')
        page.locator('#rcvBulkTxt').fill('353912109482716 353912109482724')
        page.locator('[data-act=rcvBulkRun]').click()
        assert not page.locator('#dpCode').count()
        page.evaluate('App.ACT.rcvNewItem()')
        assert not page.locator('#niSite').is_checked()
        assert not page.locator('#niCat').count() and page.locator('#niSer').is_disabled()
        page.evaluate("""()=>{
          App.closeModal();
          App.rcvLoad({wh:'svc',lines:[{productId:'only',qty:1,cost:200}]});
          return App.ACT.wsGo('pos');
        }""")
        assert page.evaluate("App.ws==='pos' && !App.navAllowed('receive')")
        assert page.evaluate("App.rcvState().wh==='svc' && App.rcvState().lines.length===1")
        assert not page.locator('#rcvWh').count()
        page.evaluate("App.changeWorkspace('crm','receive')")
        assert page.locator('#rcvWh').input_value()=='svc'
        page.evaluate("""()=>{
          App.S.docs.push({id:'svc-receipt',num:'A123',whTo:'svc',type:'in',lines:[{productId:'only'}]});
          App.ACT.rcvDocTags('svc-receipt')
        }""")
        page.wait_for_selector('.tagtbl')
        assert 'Шлейф кнопки' in page.locator('.tagtbl').inner_text()
    else:
        assert not page.locator('[data-act=serviceDoc]').count()
    print('service stock',width,role,flush=True)



def verify_intake(browser,width,mode):
    errors=[]
    p=setup(browser,width,'seller',errors,'/?ws=service&openShift#repairs')
    p.wait_for_selector('.od-list')
    p.evaluate("""mode=>{
      const api=App.api, old=api.rpc;
      window.qa={mode,customers:0,repairs:0,calls:0,warnings:[],print:0};
      App.toast=msg=>qa.warnings.push(msg);
      App.ACT.repReceipt=()=>qa.print++;
      api.insert=async(table,row)=>{
        if(table!=='customers')throw Error(table);
        qa.customers++;
        if(fixture.customers.some(x=>x.phone===row.phone))throw Error('duplicate customer');
        const data={...row,id:'new-client'};
        fixture.customers.push(data);
        if(mode==='customer')throw Error('lost customer response');
        return data;
      };
      api.rpc=async(fn,args,...rest)=>{
        if(fn!=='repair_create')return old(fn,args,...rest);
        const x=args.p;
        qa.calls++;
        if(mode==='error'&&qa.calls===1)throw Error('offline');
        if(fixture.repairs.some(r=>r.id===x.request_id))throw Error('duplicate repair');
        qa.repairs++;
        const row={...x,id:x.request_id,num:'QA-100',status:'new',created_by:App.me.id,created_at:new Date().toISOString()};
        fixture.repairs.push(row);
        qa.id=row.id;
        if(mode==='repair')throw Error('lost repair response');
        return row.id;
      };
    }""",mode)
    if width==1440:
        p.mouse.move(width//2,300)  # Leave the hover rail before opening the form.
        p.wait_for_selector("#rail.rail-peek",state="hidden")
    p.locator('[data-act=newRepair]:visible').first.click()
    p.fill('#rPhone','9000000000' if mode=='existing' else '9000000017')
    if mode=='existing':
        p.wait_for_function("document.querySelector('#rCust').innerText.includes('Клиент найден')")
    else:
        p.fill('#rName','Тестовый клиент')
    p.fill('#rDevice','Телефон QA')
    p.fill('#rKit','Чехол, без SIM')
    p.fill('#rProblem','Не включается после зарядки')
    p.uncheck('#rPrint')
    save=p.locator('[data-act=saveRepair]')
    save.click()
    p.wait_for_function("qa.warnings.length>0")
    if mode!='existing':
        assert p.input_value('#rProblem')=='Не включается после зарядки'
        assert p.input_value('#rKit')=='Чехол, без SIM'
        assert p.input_value('#rDevice')=='Телефон QA'
        assert p.input_value('#rName')=='Тестовый клиент'
        assert save.inner_text()=='Сверить и повторить'
        assert save.bounding_box()['x']+save.bounding_box()['width']<=width
        if mode=='repair':
            p.evaluate("()=>{window.reloadBeforeFailure=App.reload;App.reload=async()=>false}")
            save.click()
            p.wait_for_function("qa.warnings.at(-1).includes('Не удалось сверить')")
            p.evaluate("()=>{App.reload=reloadBeforeFailure}")
            p.fill('#rKit','Изменено')
            save.click()
            p.wait_for_function("qa.warnings.at(-1).includes('Изменения не сохранены')")
            assert p.input_value('#rKit')=='Изменено'
            p.fill('#rKit','Чехол, без SIM')
        save.click()
        p.wait_for_function('qa.warnings.length>=2')
    p.wait_for_selector('#rPhone',state='detached',timeout=3000)
    q=p.evaluate('qa')
    assert q['customers']==int(mode!='existing') and q['print']==0 and q['repairs']==1,q
    assert q['calls']==(2 if mode=='error' else 1) and q['warnings'][-1].startswith('Принят в ремонт'),q
    row=p.evaluate("fixture.repairs.find(x=>x.id===qa.id)")
    assert row['kit']=='Чехол, без SIM' and row['problem']=='Не включается после зарядки'
    p.close()
    if mode=='repair':
        master=setup(browser,width,'master',errors,'/?ws=service&openShift#repairs')
        master.wait_for_selector('.od-list')
        master.evaluate("""async r=>{
          fixture.repairs.push(r,{...r,id:'other-branch',point_id:'foreign'});
          await App.reload(['repairs']);
          App.render();
        }""",row)
        master.wait_for_selector(f'.od-list .rd-record[data-id="{row["id"]}"]',timeout=3000)
        assert not master.locator('.od-list .rd-record[data-id="other-branch"]').count()
        master.close()
    assert not errors,errors


def main():
    errors=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        for width in (360,390,1440):
            for mode in ('existing','error','repair','customer'):
                verify_intake(browser,width,mode)
            print(width,'repair intake OK',flush=True)
        for width in (390,1440,320):
            if width!=320:
                page=setup(browser,width,'manager',errors,'/?ws=service&openShift#repairs')
                stock_flow(page,width,'manager')
                page.close()
            for role in (['owner'] if width==320 else ['owner','seller','master']):
                page=setup(browser,width,role,errors,'/?ws=service&openShift#repairs')
                if role in ('master','owner'):
                    stock_flow(page,width,role)
                    page.close()
                    page=setup(browser,width,role,errors,'/?ws=service&openShift#repairs')
                issues=exercise(page,width,role)
                if role=='owner':
                    page.evaluate('App.closeModal()')
                    page.evaluate("App.ACT.repView('home')")
                    page.locator('[data-act=rdReports]').click()
                    page.wait_for_function("App.ws==='crm' && App.ui.view==='reports'")
                print(width,role,issues,flush=True)
                errors.extend(issues)
                page.close()
        browser.close()
    assert not errors,errors


if __name__=='__main__':
    main()
