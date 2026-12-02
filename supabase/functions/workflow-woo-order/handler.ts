type Rpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
const json = (r: unknown, status = 200) => Response.json(r, { status, headers: { "Cache-Control": "no-store" } });
const object = (x: unknown): Record<string, unknown> | null => x !== null && typeof x === "object" && !Array.isArray(x)
  ? x as Record<string, unknown> : null;

async function signed(raw: Uint8Array<ArrayBuffer>, secret: string, signature: string) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, Uint8Array.from(atob(signature), c => c.charCodeAt(0)), raw);
}

function minor(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,10}(\.\d{1,2})?$/.test(value)) throw Error("Неверная сумма WooCommerce");
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
function normalize(value: unknown) {
  const order = object(value);
  if (!order || !Number.isSafeInteger(order.id) || Number(order.id) <= 0) throw Error("Неверный номер заказа WooCommerce");
  const externalId = String(order.id);
  const paidInGmt = order.date_paid_gmt;
  const paidLocally = order.date_paid;
  let paidAtUtc: string | null = null;
  for (const date of [paidInGmt, paidLocally]) {
    if (date != null && date !== "" && (typeof date !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ?$/.test(date)))
      throw Error("Неверная дата оплаты WooCommerce");
  }
  if (typeof paidInGmt === "string" && paidInGmt) {
    const canonical = paidInGmt.replace(/Z?$/, "Z");
    const actual = new Date(canonical);
    if (!Number.isFinite(actual.getTime()) || actual.toISOString().replace(".000Z", "Z") !== canonical)
      throw Error("Неверная дата оплаты WooCommerce");
    paidAtUtc = canonical;
  }
  const paid = Boolean(paidInGmt || paidLocally);
  const refundCount = Array.isArray(order.refunds) ? order.refunds.length : 0;
  const kind = order.status === "refunded" || refundCount > 0 ? "refund_reported"
    : paid ? order.status === "cancelled" ? "cancel_after_payment" : "payment_reported" : null;
  if (kind) {
    if (typeof order.currency !== "string" || !/^[A-Z]{3}$/.test(order.currency) || refundCount > 9999)
      throw Error("Неверные параметры оплаты WooCommerce");
    return { externalId, operation: "observe_payment", kind, currency: order.currency,
      total: (minor(order.total) / 100).toFixed(2), paidAtUtc, refundCount };
  }
  if (order.status === "cancelled") return { externalId, operation: "cancel" };
  if (!["pending", "on-hold"].includes(String(order.status))) throw Error("Статус заказа пока не поддерживается");
  if (order.currency !== "RUB" || !Array.isArray(order.line_items) || order.line_items.length < 1 || order.line_items.length > 50)
    throw Error("Ожидается заказ в рублях с позициями");
  for (const charge of ["shipping_total", "total_tax", "discount_total"]) {
    if (minor(order[charge] ?? "0") !== 0) throw Error("Заказ со скидкой, доставкой или налогом требует отдельной сверки");
  }
  if (Array.isArray(order.fee_lines) && order.fee_lines.length !== 0) throw Error("Заказ со сбором требует отдельной сверки");

  const billing = object(order.billing);
  const digits = typeof billing?.phone === "string" ? billing.phone.replace(/\D/g, "") : "";
  const national = digits.length === 11 && /^[78]/.test(digits) ? digits.slice(1) : digits;
  if (!/^\d{10}$/.test(national)) throw Error("Нужен российский телефон покупателя");
  const name = [billing?.first_name,billing?.last_name].filter(x => typeof x === "string").join(" ").trim();
  if (!name) throw Error("Нужно имя покупателя");

  let subtotal = 0, units = 0;
  const items = order.line_items.map((value: unknown) => {
    const row = object(value);
    if (!row || typeof row.sku !== "string" || !row.sku.trim() || row.sku.trim().length > 120 ||
      !Number.isSafeInteger(row.quantity) || Number(row.quantity) < 1 || Number(row.quantity) > 50)
      throw Error("В заказе есть позиция без артикула или с неверным количеством");
    const quantity = Number(row.quantity);
    units += quantity;
    if (units > 100) throw Error("Заказ содержит слишком много единиц товара");
    const lineTotal = minor(row.total);
    if (lineTotal % quantity) throw Error("Цена позиции не делится до копейки");
    subtotal += lineTotal;
    return { sku: row.sku.trim(), quantity, unitPriceRub: (lineTotal / quantity / 100).toFixed(2) };
  }).sort((a,b) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : a.quantity - b.quantity || Number(a.unitPriceRub) - Number(b.unitPriceRub));
  if (minor(order.total) !== subtotal) throw Error("Итого заказа не совпадает с позициями");
  return { externalId, operation: "reserve", phone: "+7"+national, name: name.slice(0,160), items };
}

export async function handle(req: Request, rpc: Rpc) {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const cfg = object(await rpc("workflow_woo_config"));
  const secret = cfg?.icase_workflow_woo_secret;
  if (typeof secret !== "string" || secret.length < 32 || !cfg?.icase_workflow_woo_store || !cfg?.icase_workflow_woo_actor)
    return json({ error: "Приём заказов нового учёта выключен" }, 503);
  if (Number(req.headers.get("content-length")) > 131072) return json({ error: "Заказ слишком большой" }, 413);
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.byteLength > 131072) return json({ error: "Заказ слишком большой" }, 413);
  // WooCommerce sends a form-encoded connectivity probe on registration. It never writes data.
  const body = new TextDecoder().decode(raw);
  if (raw.byteLength <= 30 && /^webhook_id=[0-9]+$/.test(body)) return json({ ok: true, ping: true });
  if (!await signed(raw,secret,req.headers.get("x-wc-webhook-signature") || ""))
    return json({ error: "Неверная подпись WooCommerce" }, 401);
  let payload;
  try {
    payload = normalize(JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(raw)));
  } catch (err) {
    return json({ error: err instanceof SyntaxError ? "Ожидается JSON заказа" : (err as Error).message }, 422);
  }
  try {
    return json(await rpc("workflow_woo_ingest", { p: payload }));
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "23514" || code === "P0001") return json({ error: "Не удалось зарезервировать или отменить заказ. Проверьте цену, остаток и статус." }, 409);
    if (code === "42501") return json({ error: "Точка для заказов недоступна" }, 503);
    throw err;
  }
}
