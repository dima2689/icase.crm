type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<unknown>;

type Report = {
  name: string;
  day: string;
  revenueRub: number;
  grossRub: number;
  returnsRub: number;
  cashMovementRub: number;
  cardMovementRub: number;
  sbpMovementRub: number;
  repairsIntake: number;
  repairsDelivered: number;
  tradeInUnits: number;
  receiptsExcludedFromPayments: number;
};
type Claim = { storeId: string; day: string; attemptId: string; report: Report };
type Outcome = { status: "SENT" | "UNKNOWN" | "FAILED" | "PENDING"; message?: string; retry?: number };

const rub = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const json = (result: unknown, status = 200) => Response.json(result, { status, headers: { "Cache-Control": "no-store" } });

function reportText(r: Report) {
  const title = r.name.replace(/[\r\n]+/g, " ").slice(0, 200);
  return [
    `Z-сводка · ${title} · ${r.day}`,
    `Выручка ${rub.format(r.revenueRub)} · валовая прибыль ${rub.format(r.grossRub)}`,
    `Возвраты ${rub.format(r.returnsRub)}`,
    `Движения по оплатам: наличные ${rub.format(r.cashMovementRub)}, терминал ${rub.format(r.cardMovementRub)}, СБП ${rub.format(r.sbpMovementRub)}`,
    `Ремонт: принято ${r.repairsIntake}, выдано ${r.repairsDelivered} · Trade-in: ${r.tradeInUnits}`,
    ...(r.receiptsExcludedFromPayments ? [`Тестовых или смешанных оплат исключено: ${r.receiptsExcludedFromPayments}`] : []),
  ].join("\n");
}

async function send(fetcher: typeof fetch, token: string, chat: string, report: Report): Promise<Outcome> {
  try {
    const response = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: reportText(report) }),
    });
    const result = await response.json();
    if (response.ok && result.ok === true && Number.isSafeInteger(result.result?.message_id)) {
      return { status: "SENT", message: String(result.result.message_id) };
    }
    if (response.status === 429 && result.ok === false && result.error_code === 429) {
      const seconds = result.parameters?.retry_after;
      return { status: "PENDING", retry: Number.isSafeInteger(seconds) && seconds > 0 ? Math.max(60, seconds) : 300 };
    }
    if (response.status >= 400 && response.status < 500 && result.ok === false) return { status: "FAILED" };
  } catch {
    // A network failure or timeout cannot prove Telegram did not accept the message.
  }
  return { status: "UNKNOWN" };
}

export async function handle(req: Request, rpc: Rpc, fetcher: typeof fetch = fetch) {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const cronToken = req.headers.get("x-cron-token");
  if (!cronToken || await rpc("site_check_cron", { p_token: cronToken }) !== true) return json({ error: "Unauthorized" }, 401);

  const settings = await rpc("bot_workflow_z_settings") as Record<string, string> | null;
  const token = settings?.icase_z_telegram_token;
  const chat = settings?.icase_z_telegram_chat_id;
  if (!token || !chat || !/^\d+:[\w-]+$/.test(token) || !/^-?\d+$/.test(chat)) {
    return json({ enabled: false, sent: 0 });
  }

  let sent = 0;
  for (let i = 0; i < 5; i++) {
    const job = await rpc("bot_workflow_z_claim") as Claim | null;
    if (!job) break;
    const outcome = await send(fetcher, token, chat, job.report);
    const recorded = await rpc("bot_workflow_z_finish", {
      p_store: job.storeId, p_day: job.day, p_attempt: job.attemptId, p_status: outcome.status,
      p_message: outcome.message ?? null, p_retry: outcome.retry ?? null,
    });
    if (recorded !== true) return json({ error: "Delivery outcome was not recorded", sent }, 409);
    if (outcome.status !== "SENT") return json({ enabled: true, sent, status: outcome.status });
    sent++;
  }
  return json({ enabled: true, sent });
}
