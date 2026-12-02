import { handle } from "../workflow-z-send/handler.ts";
import assert from "node:assert/strict";

const report = {
  name: "Тестовая точка", day: "2026-12-01", revenueRub: 100, grossRub: 60, returnsRub: 0,
  cashMovementRub: 100, cardMovementRub: 0, sbpMovementRub: 0, repairsIntake: 1, repairsDelivered: 0,
  tradeInUnits: 0, receiptsExcludedFromPayments: 0,
};
const request = new Request("http://localhost/workflow-z-send", { method: "POST", headers: { "x-cron-token": "test" } });
const claim = { storeId: "store", day: report.day, attemptId: "attempt", report };
const settings = { icase_z_telegram_token: "123:test-token", icase_z_telegram_chat_id: "-456" };

async function exercise(telegram: () => Promise<Response>, expected: string, retry: number | null) {
  let available = true;
  let result: Record<string, unknown> | undefined;
  const passed = await handle(request, async (fn, args) => {
    if (fn === "site_check_cron") return true;
    if (fn === "bot_workflow_z_settings") return settings;
    if (fn === "bot_workflow_z_claim") {
      if (!available) return null;
      available = false;
      return claim;
    }
    assert.equal(fn, "bot_workflow_z_finish");
    result = args;
    return true;
  }, async (url, options) => {
    assert.equal(url, "https://api.telegram.org/bot123:test-token/sendMessage");
    const body = JSON.parse(String(options?.body));
    assert.equal(body.chat_id, "-456");
    assert.match(body.text, /Z-сводка · Тестовая точка/);
    return telegram();
  });
  assert.equal(passed.status, 200);
  assert.equal(result?.p_status, expected);
  assert.equal(result?.p_retry, retry);
  assert.equal(result?.p_attempt, "attempt");
  if (expected === "SENT") assert.equal(result?.p_message, "81");
}

assert.equal((await handle(request, async () => false)).status, 401);
const disabled = await handle(request, async (fn) => {
  if (fn === "site_check_cron") return true;
  assert.equal(fn, "bot_workflow_z_settings");
  return {};
});
assert.deepEqual(await disabled.json(), { enabled: false, sent: 0 });
await exercise(async () => Response.json({ ok: true, result: { message_id: 81 } }), "SENT", null);
await exercise(async () => Response.json({ ok: false, error_code: 429, parameters: { retry_after: 75 } }, { status: 429 }), "PENDING", 75);
await exercise(async () => Response.json({ ok: false, error_code: 403 }, { status: 403 }), "FAILED", null);
await exercise(async () => { throw new Error("test timeout"); }, "UNKNOWN", null);
await exercise(async () => new Response("bad gateway", { status: 502 }), "UNKNOWN", null);
console.log("Telegram Z delivery: config, success, rate limiting, failure and ambiguous delivery verified");
