const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");

const core = readFileSync(join(__dirname, "../js/core.js"), "utf8");
const source = readFileSync(join(__dirname, "../js/db.js"), "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(role, held = [], hash = null) {
  const gates = new Map();
  const hold = key => {
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    gates.set(key,{wait,release});
    return release;
  };
  held.forEach(hold);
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
  const window = {supabase:{createClient:()=>sb}};
  vm.runInNewContext(core,{window});
  const App = Object.assign(window.App,{
    me:{},ui:{},num:x=>Number(x)||0,
    showApp(){},banner(){},schedule(){},
    can:permission=>permission==="sale"||(permission==="cost"&&role==="owner"),
    pickWs(){if(hash!==null)App.ws="pos"},
    byId:(key,id)=>App.S[key]?.find(row=>row.id===id),
    route(){rendered.push(App.S.products?.[0]?.cost);}
  });
  const context = {
    App,location:{hash},window,document:{querySelector:()=>null,getElementById:()=>({})},
    console:{warn:(...args)=>warnings.push(args)}
  };
  vm.runInNewContext(source, context);
  return {
    App, calls, data, warnings, rendered, hold,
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
  f.data.local_sold_devices=[{id:'sold',product_id:'product',sale_item_id:8,serial_no:'LOCAL-8'}];
  await f.enter();
  assert.equal(f.App.S.sales.soldDevices.get('sold').serialNo,'LOCAL-8');
  assert.equal(f.App.S.units.length,1);
  assert.equal(f.App.S.units[0].id,'unit');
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
  const f = fixture("owner");
  const releaseOlder=f.hold('costs_units');
  const older = f.App.reload(["products","units"]);
  try {
    await tick();
    assert.ok(f.called("costs_units"));
    f.data.stock=[{product_id:"product",warehouse_id:"wh",qty:9}];
    f.data.costs_products=[{id:"product",cost:70}];
    // The new inventory read includes units too. Give that request its own
    // response while the previous unit-price request is still in flight.
    f.hold('costs_units')();
    await f.App.reload(["products"]);
    assert.equal(f.App.S.products[0].stock.wh,9);
    assert.equal(f.App.S.products[0].cost,70);
  } finally {
    releaseOlder();
    f.releaseAll();
    await older;
  }
  assert.equal(f.App.S.products[0].stock.wh,9);
  assert.equal(f.App.S.products[0].cost,70);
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

test("касса не открывает историю с незагруженной себестоимостью более свежих продаж", async () => {
  const f=fixture("owner", [], "#pos");
  const releaseStartup=f.hold("costs_sale_items");
  const entered=f.enter();
  let releaseRecent, recent;
  try{
    await tick();
    assert.ok(f.called("costs_sale_items"));
    assert.equal(f.App.posOperationsReady(),true);
    assert.equal(f.App.posSalesReady(),false);
    f.data.sales=[{id:"sale",sale_items:[{id:7}]}];
    releaseRecent=f.hold("costs_sale_items");
    recent=f.App.reload(["sales"]);
    await tick();
    assert.equal(f.calls.filter(call=>call.key==="costs_sale_items").length,2);
    releaseStartup();
    await entered;
    assert.equal(f.App.posSalesReady(),false);
    releaseRecent();
    await recent;
    assert.equal(f.App.posSalesReady(),true);
    assert.equal(f.App.S.sales[0].items[0].cost,70);
  }finally{
    releaseStartup();
    releaseRecent?.();
    await Promise.all([entered,recent]);
  }
});

test("поступившие под ремонт детали загружаются только в режиме одного магазина", async () => {
  for (const enabled of [false,true]) {
    const f=fixture("owner");
    f.data.points[0].single_shop=enabled;
    f.data.service_holds=[{product_id:"part",qty:2}];
    await f.enter();
    await tick();
    assert.equal(f.App.singleShop(),enabled);
    assert.equal(f.called("service_holds"),enabled);
    assert.equal(f.App.S.repairs.partHolds.get("part"),enabled?2:undefined);
  }
});
