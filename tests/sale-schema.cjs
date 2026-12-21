"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const rootDir = path.resolve(__dirname, "..");
const zodSrc = fs.readFileSync(path.join(rootDir, "js/lib/zod.min.js"), "utf8");
const schemaSrc = fs.readFileSync(path.join(rootDir, "js/validators/sale.schema.js"), "utf8");

function loadValidator() {
  const ctx = { App: {} };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(zodSrc, ctx, { filename: "zod.min.js" });
  vm.runInContext(schemaSrc, ctx, { filename: "sale.schema.js" });
  return ctx;
}

function basePayload(overrides = {}) {
  const base = {
    p_request: "req-1001",
    p_point: "pt-main",
    p_operator: "op-cashier-1",
    p_shift: "sh-open-1",
    require_shift: true,
    p_bonus: 0,
    p: {
      p_wh: "wh-main",
      p_customer: null,
      p_items: [
        {
          product_id: "prod-ip16",
          unit_id: "unit-01",
          qty: "1",
          price: "89990",
          discount: "990",
          _meta: {
            trackSerial: true,
            imeiRequired: true,
            imei: "356938035643809",
            serialNo: "",
            itemName: "iPhone 16 128GB",
          },
        },
      ],
      p_payments: [{ method: "card", amount: "89000" }],
      p_discount: "0",
      p_tradein_device: null,
      p_tradein_amount: "0",
      p_tradein_imei: null,
    },
  };
  return Object.assign({}, base, overrides);
}

test("SaleSchema: z.coerce.number приводит числовые строки и очищает служебное поле _meta", () => {
  const { App } = loadValidator();
  const res = App.validateSalePayload(basePayload());
  assert.equal(res.ok, true);
  assert.equal(typeof res.data.p.p_items[0].price, "number");
  assert.equal(res.data.p.p_items[0].price, 89990);
  assert.equal(res.data.p.p_items[0].discount, 990);
  assert.equal(res.data.p.p_items[0].qty, 1);
  assert.equal(res.data.p.p_payments[0].amount, 89000);
  assert.equal("_meta" in res.data.p.p_items[0], false);
});

test("SaleSchema: блокирует цену <= 0, отрицательную скидку и скидку больше итоговой цены", () => {
  const { App } = loadValidator();

  const zeroPrice = basePayload();
  zeroPrice.p.p_items[0].price = "0";
  assert.equal(App.SaleSchema.safeParse(zeroPrice).success, false);

  const negDiscount = basePayload();
  negDiscount.p.p_items[0].discount = "-100";
  assert.equal(App.SaleSchema.safeParse(negDiscount).success, false);

  const lineDiscTooHigh = basePayload();
  lineDiscTooHigh.p.p_items[0].discount = "90000";
  const r1 = App.validateSalePayload(lineDiscTooHigh);
  assert.equal(r1.ok, false);
  assert.match(r1.error, /не может превышать стоимость позиции/);

  const receiptDiscTooHigh = basePayload();
  receiptDiscTooHigh.p.p_discount = "89500";
  const r2 = App.validateSalePayload(receiptDiscTooHigh);
  assert.equal(r2.ok, false);
  assert.match(r2.error, /Скидка на чек не может превышать/);
});

test("SaleSchema: проверяет формат IMEI (15 цифр) и обязательность экземпляра для серийных категорий", () => {
  const { App } = loadValidator();

  const missingUnit = basePayload();
  missingUnit.p.p_items[0].unit_id = null;
  const r1 = App.validateSalePayload(missingUnit);
  assert.equal(r1.ok, false);
  assert.match(r1.error, /экземпляр/);

  const badImei = basePayload();
  badImei.p.p_items[0]._meta.imei = "12345";
  const r2 = App.validateSalePayload(badImei);
  assert.equal(r2.ok, false);
  assert.match(r2.error, /15 цифр/);

  const badTradeInImei = basePayload();
  badTradeInImei.p.p_tradein_device = "iPhone 13";
  badTradeInImei.p.p_tradein_amount = 20000;
  badTradeInImei.p.p_tradein_imei = "356938035643800"; // invalid Luhn
  badTradeInImei.p.p_payments = [{ method: "card", amount: 69000 }];
  const r3 = App.validateSalePayload(badTradeInImei);
  assert.equal(r3.ok, false);
  assert.match(r3.error, /Luhn/);
});

test("SaleSchema: проверяет допустимые способы оплаты и обязательные ID (товар/кассир/смена/точка/склад)", () => {
  const { App } = loadValidator();

  const badMethod = basePayload();
  badMethod.p.p_payments = [{ method: "crypto", amount: 89000 }];
  const r1 = App.validateSalePayload(badMethod);
  assert.equal(r1.ok, false);
  assert.match(r1.error, /способ оплаты/);

  const noCashier = basePayload({ p_operator: "   " });
  assert.equal(App.validateSalePayload(noCashier).ok, false);

  const noPoint = basePayload({ p_point: "" });
  assert.equal(App.validateSalePayload(noPoint).ok, false);

  const noShift = basePayload({ p_shift: null, require_shift: true });
  const rShift = App.validateSalePayload(noShift);
  assert.equal(rShift.ok, false);
  assert.match(rShift.error, /кассовая смена/);

  const noWh = basePayload();
  noWh.p.p_wh = "";
  assert.equal(App.validateSalePayload(noWh).ok, false);
});
