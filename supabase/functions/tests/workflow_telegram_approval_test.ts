import assert from "node:assert/strict";
import { handle } from "../workflow-telegram-approval/handler.ts";
import { dispatch } from "../workflow-telegram-approval/dispatch.ts";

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
const internal = new Request("http://localhost/dispatch", { method:"POST", headers: { "x-cron-token":"test" } });
for (const fail of [false,true]) {
  let pending = true;
  let outcome: unknown;
  await dispatch(internal, async (name,args) => {
    if (name === "site_check_cron") return true;
    if (name === "bot_workflow_approval_sender_token") return "123:test";
    if (name === "bot_workflow_approval_claim") {
      if (!pending) return null;
      pending=false;
      return {id:requestId,attempt:"fixture",chatId:"1234",point:"Тест",employee:"Кассир",
        summary:{product:"Кабель",quantity:1,discountRub:20,totalRub:80}};
    }
    assert.equal(name,"bot_workflow_approval_finish");
    outcome=args?.p_state;
    return true;
  }, async (_url,options) => {
    const message=JSON.parse(String(options?.body));
    assert.equal(message.chat_id,"1234");
    assert.deepEqual(message.reply_markup.inline_keyboard[0].map((b:{callback_data:string})=>b.callback_data),
      ["ta:a:"+requestId,"ta:y:"+requestId]);
    if (fail) throw new Error("No response");
    return Response.json({ok:true,result:{message_id:1}});
  });
  assert.equal(outcome,fail?"UNKNOWN":"SENT");
}
