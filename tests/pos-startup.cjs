const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../js/db.js"), "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(role, held = [], hash = null) {
  const gates = new Map(held.map(key => {
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    return [key, {wait, release}];
  }));
  const calls = [];
  const warnings = [];
  const data = {
    api_cols: {products:"id,name", units:"id,warehouse_id", sale_items:"id,name", stock_doc_lines:"id", repair_parts:"id"},
    points: [{id:"point", cash_wh:"wh"}],
    products: [{id:"product", name:"Чехол"}],
    stock: [{product_id:"product", warehouse_id:"wh", qty:4}],
    units: [{id:"unit", product_id:"product", warehouse_id:"wh"}],
    sales: [{id:"sale", sale_items:[{id:7}]}],
    returns: [{id:"return", sale_id:"sale", return_items:[{sale_item_id:7}]}],
    costs_products: [{id:"product", cost:50, last_cost:45}],
    costs_units: [{id:"unit", cost:60}],
    costs_sale_items: [{id:7, cost:70}],
  };
  function request(key) {
    return {
      fields: null,
      select(fields) { this.fields=fields; return this; },
      eq() { return this; },
      range() { return this; },
      order() { return this; },
      limit() { return this; },
      maybeSingle() { return Promise.resolve({data:{role,point_id:"point"}}); },
      then(resolve, reject) {
        calls.push({key,fields:this.fields});
        return Promise.resolve(gates.get(key)?.wait).then(error =>
          error ? {error} : {data:data[key] ?? []}
        ).then(resolve, reject);
      }
    };
  }
  const sb = {
    from:request, rpc:request,
    channel:() => ({on(){return this;},subscribe(){}})
  };
  const rendered = [];
  const App = {
    S:{movements:[],docs:[]},me:{},ui:{},num:x=>Number(x)||0,
    showApp(){},banner(){},schedule(){},
    can:permission=>permission==="sale"||(permission==="cost"&&role==="owner"),
    pickWs(){if(hash!==null)App.ws="pos"},
    byId:(key,id)=>App.S[key]?.find(row=>row.id===id),
    route(){rendered.push(App.S.products?.[0]?.cost);}
  };
  const context = {
    App,location:{hash},window:{supabase:{createClient:()=>sb}},document:{querySelector:()=>null,getElementById:()=>({})},
    console:{warn:(...args)=>warnings.push(args)}
  };
  vm.runInNewContext(source, context);
  return {
    App, calls, data, warnings, rendered,
    called:key=>calls.some(call=>call.key===key),
    enter:()=>App.enter({id:"staff",email:"test@example.invalid"}),
    release:(key,error)=>gates.get(key).release(error),
    releaseAll:()=>gates.forEach(gate=>gate.release())
  };
}

test("касса совмещает независимые чтения и открывается после получения складских данных и цен", async () => {
  const f = fixture("owner", ["points","api_cols","stock","returns","costs_products","costs_units"]);
  const entered = f.enter();
  try {
    await tick();
    assert.ok(f.called("points"));
    assert.ok(f.called("api_cols"), "метаданные должны читаться одновременно с точками");
    f.release("points");
    await tick();
    assert.ok(f.called("settings") && f.called("shifts") && f.called("cash_ops"));
    assert.equal(f.called("products"), false, "товары ждут разрешённых полей");

    f.release("api_cols");
    await tick();
    assert.ok(f.called("stock"));
    assert.equal(f.calls.find(call=>call.key==="products").fields, "id,name");
    assert.ok(f.called("costs_units"), "цены экземпляров не зависят от остатков товаров");
    assert.equal(f.called("costs_products"), false, "цены товаров должны читаться после товаров и остатков");
    assert.equal(f.called("costs_sale_items"), false, "цены позиций должны дождаться продаж и возвратов");
    assert.deepEqual(f.rendered, []);

    f.release("stock");
    f.release("returns");
    await tick();
    assert.ok(f.called("costs_products") && f.called("costs_sale_items"));
    f.release("costs_products");
    await tick();
    assert.deepEqual(f.rendered, [], "экран ждёт цен по экземплярам");
    f.release("costs_units");
    await entered;
    assert.deepEqual(f.rendered, [50]);
    assert.equal(f.App.S.products[0].lastCost,45);
    assert.equal(f.App.S.products[0].stock.wh,4);
    assert.equal(f.App.S.units[0].cost,60);
    assert.equal(f.App.S.sales[0].items[0].cost,70);
    assert.equal(f.App.S.returns[0].items[0].cost,70);
    assert.equal(f.calls.filter(call=>call.key==="costs_sale_items").length,1);
  } finally {
    f.releaseAll();
    await entered;
  }
});

test("касса продавца соблюдает доступ к полям, не запрашивая себестоимость", async () => {
  const f = fixture("seller");
  await f.enter();
  assert.equal(f.calls.find(call=>call.key==="products").fields,"id,name");
  assert.ok(f.calls.find(call=>call.key==="sales").fields.includes("sale_items(id,name)"));
  assert.equal(f.calls.some(call=>call.key.startsWith("costs_")), false);
  assert.equal(f.App.S.products[0].cost,0);
  assert.equal(f.App.S.products[0].stock.wh,4);
});

test("ошибка чтения одной группы цен не отменяет остальные группы", async () => {
  const f = fixture("owner", ["costs_products"]);
  f.release("costs_products", {message:"fixture unavailable"});
  await f.enter();
  assert.equal(f.App.S.products[0].cost,0);
  assert.equal(f.App.S.units[0].cost,60);
  assert.equal(f.App.S.returns[0].items[0].cost,70);
  assert.equal(f.warnings.length,1);
});

test("медленный ответ по ценам не перезаписывает более свежие остатки", async () => {
  const f = fixture("owner", ["costs_units"]);
  const older = f.App.reload(["products","units"]);
  try {
    await tick();
    assert.ok(f.called("costs_units"));
    f.data.stock=[{product_id:"product",warehouse_id:"wh",qty:9}];
    f.data.costs_products=[{id:"product",cost:70}];
    await f.App.reload(["products"]);
    assert.equal(f.App.S.products[0].stock.wh,9);
    assert.equal(f.App.S.products[0].cost,70);
  } finally {
    f.releaseAll();
    await older;
  }
  assert.equal(f.App.S.products[0].stock.wh,9);
  assert.equal(f.App.S.products[0].cost,70);
});

test("ручное обновление и фоновые ответы заказов используют одну версию", async () => {
  const responses=[];
  let renders=0;
  const App={S:{siteorders:[]},num:Number,me:{},can:permission=>permission==="sale",schedule(){renders++},banner(){}};
  const sb={
    rpc:async()=>({data:null}),
    from(table){
      assert.equal(table,"site_orders");
      const response=new Promise(resolve=>responses.push(resolve));
      return {select(){return this},order(){return this},range(){return this},
        then(resolve,reject){return response.then(resolve,reject)}};

    }
  };
  vm.runInNewContext(source,{
    App,window:{supabase:{createClient:()=>sb}},document:{querySelector:()=>null,getElementById:()=>({})}
  });
  const order=(woo_review,woo_status="processing")=>({id:"order",woo_id:425,num:"С-425",total:100,status:"new",items:[],woo_review,woo_status});
  const older=App.reload(["siteorders"],{render:false});
  const manual=App.api.reloadSiteOrders();
  assert.equal(responses.length,2);
  responses[1]({data:[order(true)]});
  assert.equal(await manual,true);
  const reviewed=App.S.siteorders;
  const renderedAfterManual=renders;
  assert.equal(reviewed[0].wooReview,true);
  responses[0]({data:[order(false)]});
  await older;
  assert.equal(renders,renderedAfterManual,"фоновый ответ не должен перерисовать рабочий чек");
  assert.equal(App.S.siteorders,reviewed,"старый фоновый ответ не должен убирать пометку");

  const olderAgain=App.reload(["siteorders"]);
  const failingManual=App.api.reloadSiteOrders();
  responses[3]({error:{message:"synthetic network error"}});
  await assert.rejects(failingManual,/Нет связи с базой/);
  responses[2]({data:[order(false)]});
  await olderAgain;
  assert.equal(App.S.siteorders,reviewed,"ошибка ручного запроса не должна заменять предыдущий список");

  const slowManual=App.api.reloadSiteOrders();
  const newer=App.reload(["siteorders"]);
  responses[5]({data:[order(true,"on-hold")]});
  await newer;
  responses[4]({data:[order(false)]});
  assert.equal(await slowManual,false,"вытесненный ручной ответ не подтверждает обновление");
  assert.equal(App.S.siteorders[0].wooStatus,"on-hold");
  assert.equal(App.S.siteorders[0].wooReview,true);
});

test("касса запускает каталог первым и открывается перед загрузкой истории Эвотора", async () => {
  const f = fixture("owner", ["api_cols","stock","evotor_receipts"], "#pos");
  const entered = f.enter();
  try {
    await tick();
    assert.ok(f.called("products") && f.called("stock") && f.called("units"),
      "каталог запрашивается вместе с остатками и экземплярами до ответа с метаданными");
    const productFields=f.calls.find(call=>call.key==="products").fields.split(",");
    const unitFields=f.calls.find(call=>call.key==="units").fields.split(",");
    assert.ok(productFields.includes("barcode") && unitFields.includes("imei"));
    assert.ok(!productFields.includes("cost") && !productFields.includes("last_cost") && !unitFields.includes("cost"));
    assert.equal(f.called("evotor_receipts"),false);
    f.release("api_cols");
    await tick();
    assert.deepEqual(f.rendered,[]);
    f.release("stock");
    await tick();
    assert.deepEqual(f.rendered,[50], "касса открылась, пока история Эвотора ждёт ответа");
    assert.ok(f.called("evotor_receipts"));
  } finally {
    f.releaseAll();
    await entered;
  }
});

test("прямой вход в продажи дожидается истории Эвотора", async () => {
  const f = fixture("owner", ["evotor_receipts"], "#sales");
  const entered = f.enter();
  try {
    await tick();
    assert.ok(f.called("evotor_receipts"));
    assert.deepEqual(f.rendered,[]);
  } finally {
    f.releaseAll();
    await entered;
  }
  assert.deepEqual(f.rendered,[50]);
});
