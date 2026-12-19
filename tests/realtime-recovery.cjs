const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("cashier catches up after losing a subscription without hiding another data error", async () => {
  let active, pending, button;
  const banner = {textContent:"",append(el){this.child=el;}};
  const status = {
    setAttribute(key,val){this[key]=val;},
    get textContent(){ return this.text || ""; },
    set textContent(value){ this.text=value; button=null; },
    append(el) { button = el; },
    contains(el) { return button === el; },
  };
  const reloads = [], messages = [];
  const rail = {append(el){this.child=el;}};
  const document = {
    getElementById: id => ({syncWarning:rail.child,rail,banner})[id],
    createElement: tag => tag==="div" ? status : {setAttribute(key,val){this[key]=val;}},
  };
  let assignment={role:"seller"};
  const staff = {select() { return this; }, eq() { return this; }, async maybeSingle() { return {data:assignment}; }};
  const identity="a";
  const sb = {
    auth:{getSession:async()=>({data:{session:{user:{id:identity}}}})},
    from() { return staff; },
    async rpc() { return {data: null}; },
    removeChannel(old) { old.notify("CLOSED"); },
    channel() {
      const channel = {on(_type,_filter,handler) { this.event=handler;return this; }, subscribe(fn) { this.notify = fn; return this; }};
      active = channel;
      return channel;
    },
  };
  const App = {S:{},me:{},ui:{},can:key=>key==="sale",denied:key=>App.me.denied?.includes(key),showApp(){},route(){},toast(text){messages.push(text);},banner(text) { banner.textContent=text; }};
  let restarted=0,forgotten=0;
  const context = {App, document,location:{reload(){restarted++;}}, window:{supabase:{createClient:()=>sb}}, setTimeout(fn) { pending=fn; return 1; }, clearTimeout(){ pending=null; }};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../js/db.js"),"utf8"),context);
  App.reload=async cols=>{reloads.push(Array.from(cols));return true;};
  await App.enter({id:"a",email:"test@example.invalid"});
  assert.equal(rail.child,status);
  assert.equal(status.id,"syncWarning");
  reloads.length=0;
  active.notify("SUBSCRIBED");
  assert.equal(pending,undefined);
  active.notify("TIMED_OUT");
  assert.equal(banner.textContent,"");
  assert.equal(status.textContent,"Нет автообновления");
  const original=button;
  active.notify("CHANNEL_ERROR");
  assert.equal(button,original);
  await button.onclick();
  assert.equal(reloads.length,1);
  assert.equal(button,original);
  assert.equal(button["aria-label"],"Обновить данные");
  assert.equal(button.disabled,false);
  assert.equal(messages.length,1);
  assert.match(messages[0],/вручную/);
  active.notify("SUBSCRIBED");
  assert.equal(banner.textContent,"");
  assert.equal(status.textContent,"");
  assert.equal(button,null);
  assert.ok(pending);
  pending();pending=null;
  assert.ok(reloads[1].includes("sales") && reloads[1].includes("products"));
  active.notify("SUBSCRIBED");
  assert.equal(pending,null);

  App.banner("Часть данных не загрузилась.");
  active.notify("CHANNEL_ERROR");
  assert.ok(button);
  assert.equal(banner.textContent,"Часть данных не загрузилась.");
  active.notify("TIMED_OUT");
  active.notify("SUBSCRIBED");
  assert.equal(banner.textContent,"Часть данных не загрузилась.");
  pending();pending=null;
  active.notify("CLOSED");
  assert.ok(button);
  const previous=active;
  await App.enter({id:"a",email:"test@example.invalid"});
  previous.notify("TIMED_OUT");
  assert.equal(button,null);
  assert.equal(pending,null);
  App.posCache={forget:async()=>{forgotten++}};
  assignment={role:"seller",point_id:"shop-b"};
  active.event({table:"staff",new:{id:"a"}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(forgotten,1);
  assert.equal(restarted,1);
});
