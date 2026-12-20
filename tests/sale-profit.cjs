const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const ctx = vm.createContext({window:{},queueMicrotask});
vm.runInContext(fs.readFileSync(__dirname+'/../js/core.js','utf8'),ctx);
const app = ctx.window.App;
const sale = {id:'a',total:1,items:[{qty:1,cost:0}],createdAt:'2026-01-01'};
test('full cash return cancels receipt profit',()=>{
  app.S.returns=[{saleId:'a',amount:1,items:sale.items}];
  assert.equal(app.saleProfit(sale),0);
});
test('partial returns restore line costs, ignore unrelated returns and preserve period boundaries',()=>{
  const item={qty:1,cost:10.11};
  const s={...sale,total:45.32,items:[{...item,qty:3}]};
  const refund={saleId:'a',amount:15.10,items:[item],createdAt:'2026-02-01'};
  app.S.sales=[s];
  app.S.returns=[{...refund,saleId:'b'}];
  assert.equal(app.saleProfit(s),14.99);
  app.S.returns=[refund,{...refund,amount:15.11}];
  assert.equal(app.saleProfit(s),5);
  const stats=(start,end)=>app.periodStats(Date.parse(start),Date.parse(end)).profit;
  assert.equal(stats('2026-01-01','2026-02-01'),14.99);
  assert.equal(stats('2026-02-01','2026-03-01'),-9.99);
  app.S.returns.push({...refund,amount:15.11});
  assert.equal(app.saleProfit(s),0);
});
test('defect writeoff uses receipt cost once even after repricing or movement truncation',()=>{
  const returns=[{defect:true,num:'R1',items:[{qty:2,cost:70.25}]}];
  const movements=[{ref:'R1',qty:-2},{ref:'W1',qty:-1}];
  assert.equal(app.writeoffCost(movements,returns,()=>130.25),270.75);
  assert.equal(app.writeoffCost([],returns,()=>130.25),140.50);
  assert.equal(app.writeoffCost([],[{...returns[0],defect:false}],()=>130.25),0);
});
test('cost review covers goods with open quantity, excludes services and reversed lines',()=>{
  const item={line:12,productId:'X',qty:2,cost:0};
  const s={id:'review',items:[item]};
  app.S.returns=[];
  assert.equal(app.needsCostReview(s),true);
  assert.equal(app.needsCostReview({items:[{kind:'service',qty:1,cost:0}]}),false);
  assert.equal(app.needsCostReview({items:[{kind:'goods',qty:1,cost:0}]}),true);
  assert.equal(app.needsCostReview({items:[{...item,cost:0.01}]}),false);
  app.S.returns=[{saleId:s.id,items:[{line:12,qty:1}]}];
  assert.equal(app.needsCostReview(s),true);
  app.S.returns=[{saleId:s.id,items:[{line:12,qty:2}]}];
  assert.equal(app.needsCostReview(s),false);
});
