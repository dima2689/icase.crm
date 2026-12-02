const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const vm=require("node:vm");
const views={};
const station={wrap:(name,screen)=>views[name]=screen,context:{roles:["STOREKEEPER"]},store:()=>"test",writable:()=>true,
  button:(label)=>label,paging:()=>"",empty:label=>label,content:(value,draw)=>draw(value),
  data:()=>[{id:"x",name:"<Товар>",available:1,minimum:2,preorders:1,drafted:0,needed:2,best:{supplierId:"s",supplier:"Снабжение",unitRub:40}}],
  fmt:String,money:x=>x+" ₽"};
const html=x=>String(x).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll('"',"&quot;");
const App={station,esc:html,ACT:{},VIEWS:{},schedule(){}};
vm.runInNewContext(readFileSync(new URL("../../js/workstation-modules.js","file://"+__filename),"utf8"),{App});
const parse=raw=>JSON.parse(JSON.stringify(station.parseSupplierPrices(raw)));
assert.deepEqual(parse('\uFEFFкод;цена;наличие\r\n"00012";"39,90";7\r\n"КА""Б";15;0\n'),[
  {code:"00012",price:"39.90",quantity:"7"},{code:'КА"Б',price:"15",quantity:"0"}]);
assert.deepEqual(parse("code\tprice\tquantity\nA\t8\t2"),[{code:"A",price:"8",quantity:"2"}]);
assert.deepEqual(parse('code,price,quantity\n"ABC,12",8,2'),[{code:"ABC,12",price:"8",quantity:"2"}]);
assert.throws(()=>parse('код;цена;наличие\nА;12;'),/Позиция 1/);
assert.throws(()=>parse('код;цена;наличие\n"А;12;2'),/кавычка/);
assert.throws(()=>parse('код;цена;наличие\n'+'А;12;2\n'.repeat(301)),/300/);
assert.match(views.suppliers.render(),/К закупке 2 · Снабжение/);
assert.match(views.suppliers.render(),/&lt;Товар>/);
assert.match(views.suppliers.render(),/name="variant"/);
station.context.roles=["SELLER"];
assert.match(views.suppliers.render(),/Закупки доступны/);
assert.equal(views.suppliers.actions(),"");
console.log("Procurement CSV and rendering checks passed");
