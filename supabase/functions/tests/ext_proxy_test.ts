import {
  decryptExtProxySecrets,
  encryptExtProxySecrets,
  handleExtProxyHttpRequest,
  matchExtProxyPath,
  normalizeServerWpBaseUrl,
} from "../_shared/extProxyHandler.ts";
import { encryptWooSecretsForSettings } from "../_shared/wooSyncService.ts";

const check = (cond: unknown, msg: string) => {
  if (!cond) throw new Error("FAIL: " + msg);
  console.log("ok", msg);
};

// 1. Path matching & icase52.ru -> cms.icase52.ru normalization
check(
  matchExtProxyPath("/functions/v1/site-sync/ext/wp-media/media")?.service === "wp-media" &&
    matchExtProxyPath("/functions/v1/site-sync/ext/wp-media/media")?.subpath === "media",
  "Caddy rewrite path /functions/v1/site-sync/ext/wp-media/media распознаётся корректно",
);
check(
  normalizeServerWpBaseUrl("https://icase52.ru") === "https://cms.icase52.ru",
  "Витринный URL icase52.ru автоматически направляется на headless CMS cms.icase52.ru",
);

// 2. AES-256-GCM encryption round-trip
const masterKey = "test-service-role-secret-key-2026";
const enc = encryptExtProxySecrets(
  {
    siteUrl: "https://icase52.ru",
    wpUsername: "icase_bot",
    wpAppPassword: "xxxx yyyy zzzz",
    telegramBotToken: "123456:ABCDEF",
  },
  masterKey,
);
const dec = decryptExtProxySecrets(enc, masterKey);
check(
  dec.wpUsername === "icase_bot" &&
    dec.wpAppPassword === "xxxx yyyy zzzz" &&
    dec.telegramBotToken === "123456:ABCDEF",
  "AES-256-GCM шифрование серверных ключей прокси работает без потерь",
);

const siteFields = {
  _ext_proxy_encrypted_creds: enc,
  _wc_encrypted_creds: encryptWooSecretsForSettings(
    { consumerKey: "ck_live_1", consumerSecret: "cs_live_2" },
    masterKey,
  ),
};

// 3. Unauthenticated request -> 401
const r401 = await handleExtProxyHttpRequest({
  req: new Request("https://crm.icase-dzr.ru/ext/wp-media/users/me"),
  corsHeaders: {},
  caller: { isAuthenticated: false, staffRole: null, isAdmin: false },
  siteFields,
  dbSiteConfig: null,
  masterKey,
});
check(r401.status === 401, "Анонимный запрос к /ext/* блокируется с кодом 401");

// 4. Seller PUT /ext/wc/products/912 strips price/stock fields, keeping ONLY { images }
let forwardedUrl = "";
let forwardedBody = "";
let forwardedAuth = "";
const rSellerPut = await handleExtProxyHttpRequest({
  req: new Request("https://crm.icase-dzr.ru/functions/v1/site-sync/ext/wc/products/912", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      regular_price: "1",
      stock_quantity: 999,
      images: [{ id: 5501, position: 0 }],
    }),
  }),
  corsHeaders: {},
  caller: { isAuthenticated: true, staffRole: "seller", isAdmin: false },
  siteFields,
  dbSiteConfig: null,
  masterKey,
  fetcher: async (input, init) => {
    forwardedUrl = String(input);
    forwardedBody = String(init?.body ?? "");
    forwardedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
    return new Response(JSON.stringify({ id: 912, images: [{ id: 5501 }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  },
});
check(
  rSellerPut.status === 200 &&
    forwardedUrl === "https://cms.icase52.ru/wp-json/wc/v3/products/912" &&
    forwardedAuth.startsWith("Basic ") &&
    !forwardedBody.includes("regular_price") &&
    forwardedBody === JSON.stringify({ images: [{ id: 5501, position: 0 }] }),
  "Продавец через /ext/wc/products/{id} может обновить только images (цены и остатки защищены)",
);

// 5. Forbidden Telegram method (setWebhook) -> 403, allowed sendMessage -> 200
const rTgBlocked = await handleExtProxyHttpRequest({
  req: new Request("https://crm.icase-dzr.ru/ext/telegram/setWebhook", { method: "POST" }),
  corsHeaders: {},
  caller: { isAuthenticated: true, staffRole: "seller", isAdmin: false },
  siteFields,
  dbSiteConfig: null,
  masterKey,
});
check(rTgBlocked.status === 403, "Запрещённый метод Telegram setWebhook отклонён с 403");

let tgTarget = "";
const rTgOk = await handleExtProxyHttpRequest({
  req: new Request("https://crm.icase-dzr.ru/ext/telegram/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: "123", text: "Открыта смена" }),
  }),
  corsHeaders: {},
  caller: { isAuthenticated: true, staffRole: "seller", isAdmin: false },
  siteFields,
  dbSiteConfig: null,
  masterKey,
  fetcher: async (input) => {
    tgTarget = String(input);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  },
});
check(
  rTgOk.status === 200 && tgTarget === "https://api.telegram.org/bot123456:ABCDEF/sendMessage",
  "Кассовый алерт продавца проксируется в Telegram с серверным токеном",
);

// 6. Allowed Telegram getMe -> 200 without leaking bot token to browser
let tgGetMeTarget = "";
const rTgGetMe = await handleExtProxyHttpRequest({
  req: new Request("https://crm.icase-dzr.ru/ext/telegram/getMe", {
    method: "GET",
  }),
  corsHeaders: {},
  caller: { isAuthenticated: true, staffRole: "owner", isAdmin: true },
  siteFields,
  dbSiteConfig: null,
  masterKey,
  fetcher: async (input) => {
    tgGetMeTarget = String(input);
    return new Response(
      JSON.stringify({
        ok: true,
        result: { id: 42, is_bot: true, username: "icase_crm_bot", first_name: "iCase CRM" },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  },
});
check(
  rTgGetMe.status === 200 && tgGetMeTarget === "https://api.telegram.org/bot123456:ABCDEF/getMe",
  "Проверка подключения бота /ext/telegram/getMe проксируется с серверным AES-256-GCM токеном",
);
