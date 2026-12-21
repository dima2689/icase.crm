"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function loadIntoContext(ctx, relPath) {
  const full = path.join(ROOT, relPath);
  const code = fs.readFileSync(full, "utf8");
  vm.runInContext(code, ctx, { filename: relPath });
}

(async () => {
  const ctx = vm.createContext({
    console,
    Buffer,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    EventTarget,
    Event,
    structuredClone,
    crypto: require("node:crypto").webcrypto,
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    btoa: (bin) => Buffer.from(bin, "binary").toString("base64"),
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;

  // Load vendor bundles and isolated helper modules
  loadIntoContext(ctx, "js/lib/fuse.min.js");
  loadIntoContext(ctx, "js/lib/imask.min.js");
  loadIntoContext(ctx, "js/lib/tinykeys.min.js");
  loadIntoContext(ctx, "js/lib/compressor.min.js");
  loadIntoContext(ctx, "js/lib/pdf-fonts.min.js");
  loadIntoContext(ctx, "js/lib/pdfme.min.js");

  ctx.App = {
    ACT: {},
    S: { units: [], deals: [] },
    phoneKey: (p) => String(p || "").replace(/\D/g, "").slice(-10),
    settings: () => ({
      shopName: "iCase Дзержинск",
      legalName: "ИП Иванов Иван Иванович",
      inn: "524912345678",
      city: "Дзержинск",
      address: "пр-т Циолковского, 61",
      phone: "9001234567",
      deviceWarrantyMonths: 12,
      storageDays: 30,
    }),
    point: () => ({ id: "pt1", name: "Циолковского 61", address: "пр-т Циолковского, 61" }),
    byId: () => null,
    cust: () => null,
    nameOf: () => "Смирнов А.В.",
    me: { id: "u1", name: "Смирнов А.В." },
  };

  loadIntoContext(ctx, "js/utils/masks.js");
  loadIntoContext(ctx, "js/utils/search.js");
  loadIntoContext(ctx, "js/utils/hotkeys.js");
  loadIntoContext(ctx, "js/utils/image-compress.js");
  loadIntoContext(ctx, "js/utils/pdf-docs.js");

  // 1. Masks unmasked helpers
  assert.equal(ctx.PosMasks.unmaskPhone("+7 (900) 123-45-67"), "9001234567");
  assert.equal(ctx.PosMasks.unmaskPhone("8 (999) 555-44-33"), "9995554433");
  assert.equal(ctx.PosMasks.unmaskImei("356 938 035 643 809 999"), "356938035643809");
  assert.equal(ctx.PosMasks.unmaskImei("F2LZK123ABCD"), "F2LZK123ABCD");
  assert.equal(ctx.PosMasks.unmaskPrice("125 990"), 125990);
  assert.equal(ctx.PosMasks.unmaskPrice("12 345,50"), 12345.5);
  assert.equal(ctx.PosMasks.unmaskPrice("-500"), 0);

  // 2. Fuzzy search: threshold 0.35, ignoreLocation: true, layout en <-> ru, typos, IMEI
  assert.equal(ctx.PosSearch.FUSE_OPTS.threshold, 0.35);
  assert.equal(ctx.PosSearch.FUSE_OPTS.ignoreLocation, true);

  const products = [
    { id: "p1", name: "Apple iPhone 15 Pro Max 256GB Natural Titanium", sku: "IP15PM256", brand: "Apple", price: 119990 },
    { id: "p2", name: "Samsung Galaxy S24 Ultra 512GB Black", sku: "S24U512", brand: "Samsung", price: 109990 },
    { id: "p3", name: "Чехол Silicone Case MagSafe для iPhone 15", sku: "CASE15", brand: "Apple", price: 1990 },
  ];
  const codeMap = { p1: "356938035643809 351111222233334", p2: "359876543210987" };

  // Typo search ("iphne 15 prm")
  const typoHits = ctx.PosSearch.searchProducts(products, "iphne 15 prm", {
    unitCodesFn: (id) => codeMap[id] || "",
  });
  assert.ok(typoHits.some((p) => p.id === "p1"), "Typo query should match iPhone 15 Pro Max");

  // Wrong keyboard layout RU -> EN ("шзрщту 15" == "iphone 15")
  const layoutRuHits = ctx.PosSearch.searchProducts(products, "шзрщту 15 зкщ", {
    unitCodesFn: (id) => codeMap[id] || "",
  });
  assert.equal(layoutRuHits[0]?.id, "p1", "Wrong RU keyboard layout should match iPhone 15 Pro");

  // Wrong keyboard layout EN -> RU ("xtxjk" == "чехол")
  const layoutEnHits = ctx.PosSearch.searchProducts(products, "xtxjk", {});
  assert.equal(layoutEnHits[0]?.id, "p3", "Wrong EN keyboard layout should match Чехол");

  // Phonetic Russian brand ("айфон 15")
  const phoneticHits = ctx.PosSearch.searchProducts(products, "айфон 15", {});
  assert.ok(phoneticHits.some((p) => p.id === "p1"), "Phonetic Russian query should match iPhone 15");

  // Fuzzy IMEI with 1 digit typo
  const imeiTypoHits = ctx.PosSearch.searchProducts(products, "356938035643808", {
    unitCodesFn: (id) => codeMap[id] || "",
  });
  assert.equal(imeiTypoHits[0]?.id, "p1", "IMEI with single digit typo should match unit product");

  // Customer fuzzy search (typo + wrong layout)
  const customers = [
    { id: "c1", name: "Александр Козлов", phone: "9001112233" },
    { id: "c2", name: "Екатерина Морозова", phone: "9105556677" },
  ];
  assert.equal(ctx.PosSearch.searchCustomers(customers, "Аликсандр Казлов")[0]?.id, "c1");
  assert.equal(ctx.PosSearch.searchCustomers(customers, "trfnthbyf")[0]?.id, "c2"); // "екатерина" typed in EN layout
  assert.equal(ctx.PosSearch.searchCustomers(customers, "55566")[0]?.id, "c2");

  // 3. Hotkeys input-focus guard
  const fakeInput = { tagName: "INPUT" };
  const fakeDiv = { tagName: "DIV" };
  assert.equal(ctx.PosHotkeys.shouldIgnoreEvent({ key: "a", target: fakeInput, repeat: false, isComposing: false }), true);
  assert.equal(ctx.PosHotkeys.shouldIgnoreEvent({ key: "Escape", target: fakeInput, repeat: false, isComposing: false }), false);
  assert.equal(ctx.PosHotkeys.shouldIgnoreEvent({ key: "F4", target: fakeInput, repeat: false, isComposing: false }), false);
  assert.equal(ctx.PosHotkeys.shouldIgnoreEvent({ key: "F2", target: fakeDiv, repeat: false, isComposing: false }), false);

  // 4. Image compression safe fallback when browser Canvas/DOM is absent
  const dummyFile = { name: "broken.jpg", type: "image/jpeg", size: 1234 };
  const fallbackRes = await ctx.PosImageCompress.compressImage(dummyFile);
  assert.equal(fallbackRes, dummyFile, "Should safely return original file on compression error");

  // 5. PDF generation (@pdfme/generator + @pdfme/schemas) for all 3 documents
  const warrantyRes = await ctx.PosPdfDocs.generateWarrantyPdf(
    {
      num: "ПР-1042",
      createdAt: "2026-12-21T10:15:00Z",
      customerName: "Петров Дмитрий Сергеевич",
      customerPhone: "9001234567",
      total: 119990,
      items: [
        {
          name: "Apple iPhone 15 Pro Max 256GB",
          serial: "356938035643809",
          qty: 1,
          price: 119990,
          disc: 0,
          warranty: 12,
        },
      ],
    },
    { openWindow: false }
  );
  assert.equal(Buffer.from(warrantyRes.bytes.slice(0, 5)).toString("ascii"), "%PDF-");
  assert.ok(warrantyRes.bytes.byteLength > 5000, "Warranty PDF must be non-trivial");

  const repairRes = await ctx.PosPdfDocs.generateRepairActPdf(
    {
      num: "Р-2088",
      createdAt: "2026-12-21T11:00:00Z",
      customerName: "Сидорова Анна Павловна",
      customerPhone: "9105556677",
      device: "iPhone 14 Pro 128GB",
      imei: "351234567890123",
      problem: "Разбит дисплей после падения, полосы на экране",
      kit: "Только устройство",
      appearance: "Трещина на стекле экрана, потёртости рамки",
      estimate: 18500,
      prepaid: 3000,
    },
    { openWindow: false }
  );
  assert.equal(Buffer.from(repairRes.bytes.slice(0, 5)).toString("ascii"), "%PDF-");
  assert.ok(repairRes.bytes.byteLength > 5000, "Repair Act PDF must be non-trivial");

  const buyoutRes = await ctx.PosPdfDocs.generateBuyoutPdf(
    {
      num: "ВК-305",
      createdAt: "2026-12-21T12:00:00Z",
      device: "iPhone 13 128GB Midnight",
      imei: "359998887776665",
      condition: "Б/у отличное",
      batteryHealth: 89,
      kit: "Коробка, кабель",
      amount: 34000,
      payMethod: "cash",
      person: {
        name: "Кузнецов Алексей Игоревич",
        doc: "2215 654321",
        issued: "ГУ МВД России по Нижегородской обл.",
        issued_date: "2020-05-14",
        birth: "1995-08-21",
        address: "г. Дзержинск, ул. Гайдара, д. 10, кв. 5",
      },
      sellerPhone: "9201112233",
    },
    { openWindow: false }
  );
  assert.equal(Buffer.from(buyoutRes.bytes.slice(0, 5)).toString("ascii"), "%PDF-");
  assert.ok(buyoutRes.bytes.byteLength > 5000, "Buyout Contract PDF must be non-trivial");

  console.log("pos-ux-libraries.cjs: ALL TESTS PASSED", {
    warrantyBytes: warrantyRes.bytes.byteLength,
    repairBytes: repairRes.bytes.byteLength,
    buyoutBytes: buyoutRes.bytes.byteLength,
  });
})().catch(e => { console.error('TEST_ERR:', e && e.name, e && e.message); process.exit(1); });
