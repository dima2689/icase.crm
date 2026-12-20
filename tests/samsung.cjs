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
test('box photo separates storage from RAM and keeps numbered identifiers',()=>{
 const r=ctx.window.App.samsungPhotoLabel('Galaxy S26 Ultra\nSM-S948B/DS\n12GB / 512GB\nColor: Titanium Black\nIMEI2: 356938035643809\nIMEI 1: 49015420 323751 8\nS/N: RF8X1234567');
 assert.equal(r.model,'Galaxy S26 Ultra');
 assert.equal(r.memory,'512 ГБ');
 assert.equal(r.color,'Titanium Black');
 assert.equal(r.imei,'490154203237518');
 assert.equal(r.imei2,'356938035643809');
 assert.equal(r.serial,'RF8X1234567');
});
test('photo rejects conflicting models and duplicate IMEIs, no guessed color',()=>{
 const parse=ctx.window.App.samsungPhotoLabel;
 assert.ok(parse('Galaxy S25 Ultra\nSM-S948B').conflict);
 assert.ok(parse('IMEI1: 490154203237518\nIMEI2: 490154203237518').conflict);
 assert.equal(parse('SM-S948B').color,'');
 assert.equal(parse('Galaxy A56 5G\n1 TB\nЦвет: Синий').color,'Синий');
 assert.equal(parse('Galaxy A56 5G\n1 TB').memory,'1 ТБ');
});
