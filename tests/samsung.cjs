const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const ctx=vm.createContext({window:{},queueMicrotask});
vm.runInContext(fs.readFileSync(__dirname+'/../js/core.js','utf8'),ctx);
const {samsungLabel}=ctx.window.App;
test('Samsung label preserves serial, IMEIs and explicit storage',()=>{
 const x=samsungLabel('Model: SM-S948B/DS 256 GB\nS/N: rf8x1234567\nIMEI 1: 490154203237518\nIMEI2: 356938035643809');
 assert.equal(x.serial,'RF8X1234567');
 assert.equal(x.imei,'490154203237518');
 assert.equal(x.imei2,'356938035643809');
 assert.equal(x.model,'Galaxy S26 Ultra');
 assert.equal(x.memory,'256 ГБ');
});
test('unknown serial has no guessed attributes or SKU',()=>{
 const x=samsungLabel('R58X1234567');
 assert.equal(x.model,'');
 assert.equal(x.memory,'');
 assert.equal(x.serial,'R58X1234567');
 assert.equal(samsungLabel('SM-S938BZKDEUB').model,'Galaxy S25 Ultra');
 assert.equal(samsungLabel('SM-X999B').model,'');
 assert.equal(samsungLabel('SM-S948B SM-S942B').conflict,true);
});
