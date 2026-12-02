import assert from "node:assert/strict";
import { handle } from "../workflow-telegram-approval/handler.ts";

const requestId = "bedb590f-01c5-43cf-823c-2f2fd9168553";
const payload = { callback_query: { id: "cb", from: { id: 1234 }, data: "ta:a:" + requestId,
  message: { chat: { type: "private", id: 1234 } } } };
const request = (body: unknown, token = "secret") => new Request("http://localhost/callback", {
  method: "POST", headers: { "x-telegram-bot-api-secret-token": token }, body: JSON.stringify(body),
});
let actions = 0;
const rpc = async (name: string, args?: Record<string, unknown>) => {
  if (name === "bot_workflow_approval_webhook_valid") return args?.p_secret === "secret";
  assert.equal(name, "bot_workflow_approval_decide");
  assert.deepEqual(args, { p_request: requestId, p_telegram_user: "1234", p_approve: true });
  actions++;
  return "approved";
};
assert.equal((await handle(request(payload, "wrong"), rpc)).status, 401);
const wrongChat = structuredClone(payload);
wrongChat.callback_query.message.chat.id = 4321;
assert.equal((await handle(request(wrongChat), rpc)).status, 200);
assert.equal(actions, 0);
const result = await handle(request(payload), rpc);
assert.deepEqual(await result.json(), {
  method: "answerCallbackQuery", callback_query_id: "cb", text: "Скидка согласована",
});
assert.equal(actions, 1);
console.log("Telegram approval: verified webhook, private chat and original Telegram user");
