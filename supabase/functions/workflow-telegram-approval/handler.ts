type Rpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;

const callbackData = /^ta:([ay]):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const responseText: Record<string, string> = {
  approved: "Скидка согласована", rejected: "Скидка отклонена",
  already_decided: "Решение уже принято", unavailable: "Заявка недоступна",
};

export async function handle(req: Request, rpc: Rpc): Promise<Response> {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const secret = req.headers.get("x-telegram-bot-api-secret-token");
  if (!secret || await rpc("bot_workflow_approval_webhook_valid", { p_secret: secret }) !== true) {
    return new Response(null, { status: 401 });
  }
  let update;
  try { update = await req.json(); } catch { return new Response(null, { status: 400 }); }
  const cb = update?.callback_query;
  const match = typeof cb?.data === "string" ? callbackData.exec(cb.data) : null;
  if (!match || typeof cb?.id !== "string" || !Number.isSafeInteger(cb?.from?.id) || cb.from.id <= 0) {
    return new Response(null, { status: 200 });
  }
  const chat = cb?.message?.chat;
  if (chat?.type !== "private" || chat.id !== cb.from.id) return new Response(null, { status: 200 });
  const result = await rpc("bot_workflow_approval_decide", {
    p_request: match[2], p_telegram_user: String(cb.from.id), p_approve: match[1].toLowerCase() === "a",
  });
  const text = typeof result === "string" ? responseText[result] : undefined;
  return Response.json({
    method: "answerCallbackQuery", callback_query_id: cb.id, text: text || responseText.unavailable,
  });
}
