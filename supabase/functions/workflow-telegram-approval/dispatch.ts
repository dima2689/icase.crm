type Rpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
type Item = { id: string; attempt: string; chatId: string; point: string; employee: string;
  summary: { product: string; quantity: number; discountRub: number; totalRub: number } };
type Result = { state: "SENT" | "PENDING" | "FAILED" | "UNKNOWN"; delay?: number };
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const plain = (s: string) => s.replace(/[\r\n]+/g, " ").slice(0, 200);

async function notify(fetcher: typeof fetch, token: string, item: Item): Promise<Result> {
  const detail = item.summary;
  try {
    const result = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(6000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: item.chatId,
        text: `Согласование скидки · ${plain(item.point)}\nКассир: ${plain(item.employee)}\n${plain(detail.product)} × ${detail.quantity}\nСкидка: ${money.format(detail.discountRub)}\nК оплате за позицию: ${money.format(detail.totalRub)}`,
        reply_markup: { inline_keyboard: [[
          { text: "Разрешить", callback_data: "ta:a:" + item.id },
          { text: "Отклонить", callback_data: "ta:y:" + item.id },
        ]] },
      }),
    });
    const data = await result.json();
    if (result.ok && data.ok === true && Number.isSafeInteger(data.result?.message_id)) return { state: "SENT" };
    if (result.status === 429 && data.ok === false && data.error_code === 429) {
      const delay = data.parameters?.retry_after;
      return { state: "PENDING", delay: Number.isSafeInteger(delay) && delay > 0 ? Math.min(delay, 2147483647) : 60 };
    }
    if (result.status >= 400 && result.status < 500 && data.ok === false) return { state: "FAILED" };
  } catch {
    // This response may have been lost after Telegram accepted the request.
  }
  return { state: "UNKNOWN" };
}

export async function dispatch(req: Request, rpc: Rpc, fetcher: typeof fetch = fetch): Promise<Response> {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const cron = req.headers.get("x-cron-token");
  if (!cron || await rpc("site_check_cron", { p_token: cron }) !== true) return new Response(null, { status: 401 });
  const token = await rpc("bot_workflow_approval_sender_token");
  if (typeof token !== "string" || !/^\d+:[\w-]+$/.test(token)) return Response.json({ enabled: false, sent: 0 });
  let sent = 0;
  for (let n = 0; n < 5; n++) {
    const item = await rpc("bot_workflow_approval_claim") as Item | null;
    if (!item) break;
    const result = await notify(fetcher, token, item);
    if (await rpc("bot_workflow_approval_finish", {
      p_id: item.id, p_attempt: item.attempt, p_state: result.state, p_delay: result.delay ?? null,
    }) !== true) return Response.json({ sent, error: "Outcome not recorded" }, { status: 409 });
    if (result.state === "SENT") sent++;
    if (result.state === "PENDING") break;
  }
  return Response.json({ enabled: true, sent });
}
