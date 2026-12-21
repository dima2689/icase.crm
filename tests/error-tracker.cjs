const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const sentryCode = readFileSync(join(__dirname, "../js/lib/sentry.min.js"), "utf8");
const coreCode = readFileSync(join(__dirname, "../js/core.js"), "utf8");
const trackerCode = readFileSync(join(__dirname, "../js/utils/error-tracker.js"), "utf8");
const swCode = readFileSync(join(__dirname, "../sw.js"), "utf8");

function makeSandbox(config = {}) {
  const envelopes = [];
  const win = {
    ICASE_CONFIG: config,
    location: { hostname: "crm.icase-dzr.ru", href: "https://crm.icase-dzr.ru/#pos", origin: "https://crm.icase-dzr.ru" },
    navigator: { userAgent: "NodeTest/1.0", onLine: true },
    entryWorkspace: () => "pos",
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    Promise,
    WeakSet,
    Error,
    Object,
    Array,
    String,
    Number,
    Math,
    Date,
    JSON,
    Intl,
    crypto: globalThis.crypto,
    fetch: async (url, opts) => {
      envelopes.push({ url: String(url), body: String(opts?.body || ""), method: opts?.method || "GET" });
      return {
        status: 200,
        headers: { get: () => null }
      };
    }
  };
  win.window = win;
  win.globalThis = win;
  win.self = win;
  const ctx = vm.createContext(win);
  vm.runInContext(sentryCode, ctx);
  vm.runInContext(coreCode, ctx);
  vm.runInContext(trackerCode, ctx);
  return { win, App: win.App, envelopes };
}

test("при пустом GLITCHTIP_DSN трекер молча отключается (no-op) без ошибок и сетевых запросов", () => {
  const { App, envelopes } = makeSandbox({ glitchtipDsn: "" });
  assert.equal(App.initErrorTracker(), false);
  assert.equal(App.errorTracker.isTrackerEnabled(), false);

  App.setTrackerContext({ userId: "staff-1", role: "seller", storeId: "point-1" });
  assert.deepEqual(JSON.parse(JSON.stringify(App.errorTracker.getTrackerContext())), {
    userId: "staff-1",
    role: "seller",
    storeId: "point-1"
  });

  const eventId = App.captureError(new Error("Тестовая ошибка без DSN"), {
    flow: "pos_checkout",
    password: "hidden"
  });
  assert.equal(eventId, null);
  assert.equal(envelopes.length, 0);
});

test("при заданном GLITCHTIP_DSN отправляет ошибку с контекстом кассира и вырезает секреты в beforeSend", async () => {
  const { App, win, envelopes } = makeSandbox({
    glitchtipDsn: "https://0123456789abcdef0123456789abcdef@errors.icase-dzr.ru/1",
    version: "20261221-test",
    environment: "production"
  });

  assert.equal(App.initErrorTracker(), true);
  assert.equal(App.errorTracker.isTrackerEnabled(), true);

  App.setTrackerContext({
    userId: "cashier-42",
    role: "seller",
    storeId: "store-dzr-1",
    email: "should-not-leak@example.com",
    password: "never"
  });

  const id = App.captureError(new Error("Ошибка печати чека ККТ"), {
    flow: "pos_print",
    receiptNum: "П-0042",
    password: "super-secret-password",
    token: "secret-api-token",
    authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.secret",
    cookie: "session_id=secret_cookie",
    nested: {
      apiKey: "hidden-key",
      safeField: "ok-value",
      callbackUrl: "https://api.icase-dzr.ru/hook?token=url_secret_tok&ok=1"
    }
  });
  assert.ok(id, "должен вернуться идентификатор события Sentry");

  await win.Sentry.flush(2000);
  assert.equal(envelopes.length, 1);
  assert.match(envelopes[0].url, /^https:\/\/errors\.icase-dzr\.ru\/api\/1\/envelope\//);

  const lines = envelopes[0].body.trim().split("\n");
  const eventPayload = JSON.parse(lines[lines.length - 1]);

  assert.equal(eventPayload.environment, "production");
  assert.equal(eventPayload.release, "icase-crm@20261221-test");
  assert.deepEqual(eventPayload.user, { id: "cashier-42" });
  assert.equal(eventPayload.tags.user_role, "seller");
  assert.equal(eventPayload.tags.store_id, "store-dzr-1");
  assert.equal(eventPayload.extra.flow, "pos_print");
  assert.equal(eventPayload.extra.receiptNum, "П-0042");
  assert.equal(eventPayload.extra.nested.safeField, "ok-value");
  assert.equal(eventPayload.extra.nested.callbackUrl, "https://api.icase-dzr.ru/hook?token=[Filtered]&ok=1");

  assert.equal("password" in eventPayload.extra, false);
  assert.equal("token" in eventPayload.extra, false);
  assert.equal("authorization" in eventPayload.extra, false);
  assert.equal("cookie" in eventPayload.extra, false);
  assert.equal("apiKey" in eventPayload.extra.nested, false);

  const rawBody = envelopes[0].body;
  for (const forbidden of [
    "super-secret-password",
    "secret-api-token",
    "eyJhbGciOiJIUzI1NiJ9.secret",
    "secret_cookie",
    "hidden-key",
    "url_secret_tok",
    "should-not-leak@example.com"
  ]) {
    assert.equal(rawBody.includes(forbidden), false, `Секрет ${forbidden} не должен попасть в payload`);
  }
});

test("sw.js явно исключает запросы GlitchTip (envelope / store / sentry_key) из перехвата кэшем", () => {
  assert.match(swCode, /isGlitchTipUrl/);
  const match = swCode.match(/const isGlitchTipUrl=(u=>[^;]+);/);
  assert.ok(match, "функция фильтрации URL GlitchTip должна быть в sw.js");
  const isGlitchTipUrl = vm.runInNewContext(match[1]);

  assert.equal(isGlitchTipUrl(new URL("https://errors.icase-dzr.ru/api/1/envelope/?sentry_key=abc&sentry_version=7")), true);
  assert.equal(isGlitchTipUrl(new URL("https://crm.icase-dzr.ru/api/1/envelope/")), true);
  assert.equal(isGlitchTipUrl(new URL("https://crm.icase-dzr.ru/api/42/store/")), true);
  assert.equal(isGlitchTipUrl(new URL("https://crm.icase-dzr.ru/index.html")), false);
  assert.equal(isGlitchTipUrl(new URL("https://crm.icase-dzr.ru/js/app.js?v=149")), false);
});
