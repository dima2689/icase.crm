import {
  captureBackendError,
  initBackendTracker,
  scrubBackendPayload,
} from "../_shared/error-tracker.ts";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error("Assertion failed: " + msg);
}

// 1. Без GLITCHTIP_DSN — строгий no-op
{
  const ok = initBackendTracker({ dsn: "" });
  assert(ok === false, "initBackendTracker должен возвращать false при пустом DSN");
  const id = await captureBackendError(new Error("Тест без DSN"), { fn: "site-api" });
  assert(id === null, "captureBackendError должен возвращать null при пустом DSN");
}

// 2. Очистка чувствительных полей
{
  const cleaned = scrubBackendPayload({
    action: "checkout",
    password: "123",
    token: "tok",
    authorization: "Bearer secretJWT",
    cookie: "sid=1",
    url: "https://api.icase-dzr.ru/functions/v1/evotor/hook?key=secretHookKey&store=1",
  });
  assert(!("password" in cleaned), "password удалён");
  assert(!("token" in cleaned), "token удалён");
  assert(!("authorization" in cleaned), "authorization удалён");
  assert(!("cookie" in cleaned), "cookie удалён");
  assert(
    cleaned.url === "https://api.icase-dzr.ru/functions/v1/evotor/hook?key=[Filtered]&store=1",
    "секрет в query-параметре замаскирован",
  );
}

// 3. Отправка envelope в GlitchTip при заданном DSN
{
  const sent: Array<{ url: string; body: string }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(input), body: String(init?.body || "") });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  const ok = initBackendTracker({
    dsn: "https://fedcba9876543210fedcba9876543210@errors.icase-dzr.ru/2",
    environment: "production",
    release: "icase-edge@v234",
    fetch: mockFetch,
  });
  assert(ok === true, "initBackendTracker инициализирован с валидным DSN");

  const req = new Request("https://api.icase-dzr.ru/functions/v1/site-api?key=secretKey123&page=1", {
    method: "POST",
    headers: { authorization: "Bearer secretBearer999", cookie: "c=secretCookie" },
  });

  const eventId = await captureBackendError(new Error("Сбой RPC create_site_order"), {
    fn: "site-api",
    req,
    userId: "staff-uuid-1",
    role: "manager",
    storeId: "point-uuid-1",
    extra: {
      orderExtId: "ord-77",
      password: "leak-password",
      token: "leak-token",
      authorization: "Bearer leak-jwt",
      cookie: "leak-cookie",
    },
  });

  assert(typeof eventId === "string" && eventId.length > 0, "вернулся eventId");
  assert(sent.length === 1, "отправлен ровно 1 envelope");
  assert(sent[0].url.startsWith("https://errors.icase-dzr.ru/api/2/envelope/"), "корректный URL GlitchTip envelope");
  for (const secret of ["secretKey123", "secretBearer999", "secretCookie", "leak-password", "leak-token", "leak-jwt", "leak-cookie"]) {
    assert(!sent[0].body.includes(secret), `секрет ${secret} не должен присутствовать в envelope`);
  }
  assert(sent[0].body.includes("ord-77"), "безопасные поля extra сохранены");
  assert(sent[0].body.includes("site-api"), "тег функции сохранён");
}

// Сброс обратно в no-op
initBackendTracker({ dsn: "" });
console.log("BACKEND ERROR TRACKER TESTS: PASS");
