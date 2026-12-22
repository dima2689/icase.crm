import { handle } from "../site-api/handler.ts";
import {
  buildSafePriceAndStockUpdate,
  computeWooWebhookSignature,
  decryptWooSecretsFromSettings,
  encryptWooSecretsForSettings,
  extractWooSyncLog,
  MAX_WOO_SYNC_LOGS,
  prependWooSyncLog,
  resolveWooConfig,
  verifyWooWebhookSignature,
  WooSyncService,
  type WooApiTransport,
} from "../_shared/wooSyncService.ts";

let fails = 0;
const ok = (cond: unknown, label: string) => {
  console.log((cond ? "ok  " : "FAIL") + " " + label);
  if (!cond) fails += 1;
};

// 1. Приоритет настроек CRM над переменными окружения .env (WC_*) + AES-256-GCM шифрование секретов
const masterKey = "test-service-role-master-key-secret";
const encBlob = encryptWooSecretsForSettings(
  {
    consumerKey: "ck_crm_override",
    consumerSecret: "cs_crm_override",
    webhookSecret: "whsec_crm_override",
  },
  masterKey,
);
const dec = decryptWooSecretsFromSettings(encBlob, masterKey);
ok(
  dec.consumerKey === "ck_crm_override" &&
    dec.consumerSecret === "cs_crm_override" &&
    dec.webhookSecret === "whsec_crm_override",
  "AES-256-GCM шифрование и расшифровка ключей WooCommerce",
);

const envOnlyCfg = resolveWooConfig(
  { url: "", sync: true, orders: true },
  masterKey,
  {
    WC_SITE_URL: "https://icase52.ru/",
    WC_CONSUMER_KEY: "ck_from_env",
    WC_CONSUMER_SECRET: "cs_from_env",
    WC_WEBHOOK_SECRET: "wh_from_env",
  },
);
ok(
  envOnlyCfg.isConfigured &&
    envOnlyCfg.siteUrl === "https://icase52.ru" &&
    envOnlyCfg.consumerKey === "ck_from_env" &&
    envOnlyCfg.webhookSecret === "wh_from_env" &&
    envOnlyCfg.source === "env",
  "чтение конфига из .env (WC_SITE_URL, WC_CONSUMER_KEY, WC_CONSUMER_SECRET, WC_WEBHOOK_SECRET)",
);

const overriddenCfg = resolveWooConfig(
  {
    url: "https://shop.icase52.ru/",
    fields: { _wc_encrypted_creds: encBlob },
  },
  masterKey,
  {
    WC_SITE_URL: "https://icase52.ru/",
    WC_CONSUMER_KEY: "ck_from_env",
    WC_CONSUMER_SECRET: "cs_from_env",
    WC_WEBHOOK_SECRET: "wh_from_env",
  },
);
ok(
  overriddenCfg.siteUrl === "https://shop.icase52.ru" &&
    overriddenCfg.consumerKey === "ck_crm_override" &&
    overriddenCfg.webhookSecret === "whsec_crm_override",
  "переопределение переменных .env настройками из CRM",
);

const emptyCfg = resolveWooConfig({}, masterKey, {});
ok(
  !emptyCfg.isConfigured && emptyCfg.source === "unconfigured",
  "штатный режим при пустых ключах WC_*",
);

// 2. Пакетная синхронизация syncStockAndPrices + ретраи до 3 попыток + защита SEO/фото/описаний
let batchAttempt = 0;
const capturedBatchPayloads: any[] = [];
const capturedOrderUpdates: Array<{ endpoint: string; data: any }> = [];

const mockTransport: WooApiTransport = {
  async get<T = any>(endpoint: string, params?: Record<string, string | number | boolean>): Promise<T> {
    if (endpoint === "system_status") {
      return {
        environment: { version: "9.4.2", wp_version: "6.7.1" },
        settings: { currency: "RUB" },
      } as unknown as T;
    }
    if (endpoint === "products" && String(params?.sku || "").includes("IP16PRO-256")) {
      return [{ id: 501, sku: "IP16PRO-256" }] as unknown as T;
    }
    return [] as unknown as T;
  },
  async post<T = any>(endpoint: string, data: unknown): Promise<T> {
    if (endpoint === "products/batch") {
      batchAttempt += 1;
      if (batchAttempt < 3) {
        const err = new Error("WooCommerce HTTP 503: Service Temporarily Unavailable") as Error & {
          status?: number;
        };
        err.status = 503;
        throw err;
      }
      capturedBatchPayloads.push(data);
      const upd = (data as { update: Array<{ id: number }> }).update;
      return { update: upd.map((u) => ({ id: u.id })) } as unknown as T;
    }
    return {} as T;
  },
  async put<T = any>(endpoint: string, data: unknown): Promise<T> {
    capturedOrderUpdates.push({ endpoint, data });
    return { id: Number(endpoint.replace("orders/", "")), ...(data as object) } as unknown as T;
  },
};

const service = new WooSyncService(mockTransport, { maxAttempts: 3, baseDelayMs: 5 });

const connStatus = await service.testConnection();
ok(
  connStatus.ok && connStatus.wcVersion === "9.4.2",
  "проверка подключения /wp-json/wc/v3/system_status",
);

const linkedIds: Array<{ crmId: string; wooId: number }> = [];
const syncReport = await service.syncStockAndPrices(
  [
    {
      kind: "product",
      crmId: "prod-1",
      productId: "prod-1",
      wooId: null,
      sku: "IP16PRO-256",
      name: "iPhone 16 Pro 256GB",
      price: 112990,
      oldPrice: 119990,
      qty: 4,
      visible: true,
    },
    {
      kind: "unit",
      crmId: "unit-sold-1",
      productId: "prod-used-1",
      wooId: 777,
      sku: "U-352433801234568",
      name: "iPhone 15 Pro Б/У",
      price: 84990,
      qty: 0, // продан на POS-кассе!
      visible: false,
      isSerializedUsed: true,
    },
    {
      kind: "product",
      crmId: "prod-no-sku",
      productId: "prod-no-sku",
      wooId: null,
      sku: "",
      name: "Кабель без артикула",
      price: 990,
      qty: 10,
      visible: true,
    },
    {
      kind: "product",
      crmId: "prod-missing-wc",
      productId: "prod-missing-wc",
      wooId: null,
      sku: "UNKNOWN-SKU-999",
      name: "Чехол редкий",
      price: 1490,
      qty: 2,
      visible: true,
    },
  ],
  {
    onLinkedWooId: async (item, wooId) => {
      linkedIds.push({ crmId: item.crmId, wooId });
    },
  },
);

ok(batchAttempt === 3, "ретраи до 3 попыток при ошибке 503 сайта");
ok(
  syncReport.updatedCount === 2 &&
    syncReport.unmatchedCount === 2 &&
    linkedIds.length === 1 &&
    linkedIds[0].wooId === 501,
  "сопоставление по SKU + учёт несопоставленных товаров",
);

const sentUpdates = capturedBatchPayloads[0]?.update ?? [];
const firstUpd = sentUpdates.find((u: any) => u.id === 501);
const soldUsedUpd = sentUpdates.find((u: any) => u.id === 777);
const allowedKeys = ["id", "regular_price", "sale_price", "manage_stock", "stock_quantity", "stock_status"];
ok(
  Object.keys(firstUpd).every((k) => allowedKeys.includes(k)) &&
    !("description" in firstUpd) &&
    !("images" in firstUpd) &&
    !("name" in firstUpd) &&
    firstUpd.regular_price === "119990" &&
    firstUpd.sale_price === "112990" &&
    firstUpd.stock_quantity === 4 &&
    firstUpd.stock_status === "instock",
  "products/batch обновляет ТОЛЬКО цены и остаток без перезаписи SEO/описаний/фото",
);
ok(
  soldUsedUpd.id === 777 &&
    soldUsedUpd.stock_quantity === 0 &&
    soldUsedUpd.stock_status === "outofstock",
  "проданный штучный Б/У товар (IMEI/S/N) переводится в outofstock (qty: 0)",
);

// 3. Обратная отправка статуса completed при пробитии интернет-заказа на POS-кассе
const completedOrd = await service.updateOrderStatus(4055, "completed");
ok(
  completedOrd.id === 4055 &&
    completedOrd.status === "completed" &&
    capturedOrderUpdates[0]?.endpoint === "orders/4055" &&
    capturedOrderUpdates[0]?.data?.status === "completed",
  "обратная отправка PUT /wp-json/wc/v3/orders/{id} со статусом completed",
);

// 4. Лог синхронизации хранит строго последние 50 записей
let fieldsLog: Record<string, unknown> = {};
for (let i = 1; i <= 62; i += 1) {
  fieldsLog = prependWooSyncLog(fieldsLog, {
    direction: i % 2 === 0 ? "CRM→WC" : "WC→CRM",
    event: `Событие #${i}`,
    status: "OK",
    details: "ok",
  });
}
const extractedLogs = extractWooSyncLog(fieldsLog);
ok(
  extractedLogs.length === MAX_WOO_SYNC_LOGS && extractedLogs[0].event === "Событие #62",
  "лог синхронизации ограничен последними 50 событиями",
);

// 5. Вебхук POST /api/webhooks/woocommerce/order: HMAC-SHA256, идемпотентность и снятие резерва при отмене
const webhookSecret = "wc_wh_secret_test_2026";
const existingOrdersDb = new Map<
  number,
  { id: string; num: string; status: string; woo_status: string | null; paid: boolean }
>();
let upsertCallCount = 0;

const webhookRpc = async (fn: string, args: Record<string, unknown> = {}) => {
  if (fn === "site_config") {
    return { mode: "woocommerce", sync: true, orders: true, api_key: null };
  }
  if (fn === "site_order_upsert") {
    upsertCallCount += 1;
    const p = args.p as Record<string, any>;
    const wid = Number(p.id);
    const wst = String(p.status || "processing");
    const isCancelled = ["cancelled", "refunded", "failed"].includes(wst);
    const rec = {
      id: "ord-uuid-1042",
      num: `С-${p.number || wid}`,
      status: isCancelled ? "cancelled" : "new",
      woo_status: wst,
      paid: wst === "processing" || wst === "completed",
    };
    existingOrdersDb.set(wid, rec);
    return rec.id;
  }
  if (fn === "site_order_public") {
    return existingOrdersDb.get(1042) ?? null;
  }
  return null;
};

const orderBody = JSON.stringify({
  id: 1042,
  number: "1042",
  status: "processing",
  total: "112990",
  billing: { first_name: "Алексей", last_name: "Смирнов", phone: "+7 (900) 555-44-33" },
  line_items: [{ id: 1, sku: "IP16PRO-256", name: "iPhone 16 Pro 256GB", quantity: 1, total: "112990" }],
});

// 5a. Неверная подпись -> 401 Unauthorized
const badSigRes = await handle(
  new Request("https://crm.icase-dzr.ru/api/webhooks/woocommerce/order", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-wc-webhook-signature": "invalid_base64_sig==",
    },
    body: orderBody,
  }),
  webhookRpc,
  {
    envOverride: { WC_WEBHOOK_SECRET: webhookSecret },
    checkOrderExists: async (wid) => existingOrdersDb.get(wid) ?? null,
  },
);
ok(badSigRes.status === 401 && upsertCallCount === 0, "вебхук с неверной подписью отклоняется 401");

// 5b. Валидная HMAC-SHA256 подпись -> 200 OK и создание заказа/резерва
const validSig = computeWooWebhookSignature(orderBody, webhookSecret);
ok(verifyWooWebhookSignature(orderBody, validSig, webhookSecret), "проверка HMAC-SHA256 подписи");

const firstHookRes = await handle(
  new Request("https://crm.icase-dzr.ru/api/webhooks/woocommerce/order", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-wc-webhook-signature": validSig,
    },
    body: orderBody,
  }),
  webhookRpc,
  {
    envOverride: { WC_WEBHOOK_SECRET: webhookSecret },
    checkOrderExists: async (wid) => existingOrdersDb.get(wid) ?? null,
  },
);
const firstJson = await firstHookRes.json();
ok(
  firstHookRes.status === 200 &&
    firstJson.ok === true &&
    firstJson.duplicate === false &&
    upsertCallCount === 1,
  "первый вебхук создаёт заказ С-1042 и резервирует остаток",
);

// 5c. Повторный вебхук того же заказа -> идемпотентный 200 OK без дубля
const dupHookRes = await handle(
  new Request("https://crm.icase-dzr.ru/api/webhooks/woocommerce/order", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-wc-webhook-signature": validSig,
    },
    body: orderBody,
  }),
  webhookRpc,
  {
    envOverride: { WC_WEBHOOK_SECRET: webhookSecret },
    checkOrderExists: async (wid) => existingOrdersDb.get(wid) ?? null,
  },
);
const dupJson = await dupHookRes.json();
ok(
  dupHookRes.status === 200 &&
    dupJson.duplicate === true &&
    upsertCallCount === 1,
  "повторный вебхук идемпотентен по wc_order_id и не создаёт дубль",
);

// 5d. Отмена заказа на сайте (status: 'cancelled') -> снимает резерв
const cancelBody = JSON.stringify({
  id: 1042,
  number: "1042",
  status: "cancelled",
  total: "112990",
  billing: { phone: "+7 (900) 555-44-33" },
  line_items: [{ id: 1, sku: "IP16PRO-256", quantity: 1, total: "112990" }],
});
const cancelSig = computeWooWebhookSignature(cancelBody, webhookSecret);
const cancelRes = await handle(
  new Request("https://crm.icase-dzr.ru/api/webhooks/woocommerce/order", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-wc-webhook-signature": cancelSig,
    },
    body: cancelBody,
  }),
  webhookRpc,
  {
    envOverride: { WC_WEBHOOK_SECRET: webhookSecret },
    checkOrderExists: async (wid) => existingOrdersDb.get(wid) ?? null,
  },
);
const cancelJson = await cancelRes.json();
ok(
  cancelRes.status === 200 &&
    cancelJson.status === "cancelled" &&
    upsertCallCount === 2,
  "отмена заказа в WooCommerce снимает резерв в CRM",
);

if (fails > 0) {
  throw new Error(`WooCommerce integration tests failed: ${fails}`);
}
