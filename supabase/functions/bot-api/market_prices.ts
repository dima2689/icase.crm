// Принимаем только поля витрины. Ссылки, закупка, себестоимость и данные клиентов не хранятся.
const MAX_BYTES = 4 * 1024 * 1024;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const rec = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const time = (value: unknown) => typeof value === "string" && ISO.test(value) && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString()
  : null;
const price = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 10_000_000;

export async function readMarketPrices(req: Request) {
  const big = { status: 413, error: "Срез цен превышает допустимый размер" } as const;
  const invalid = { status: 400, error: "Некорректный срез цен" } as const;
  if (Number(req.headers.get("content-length")) > MAX_BYTES) return big;
  const reader = req.body?.getReader();
  if (!reader) return invalid;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0, raw = "";
  let body: unknown;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        await reader.cancel();
        return big;
      }
      raw += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(raw + decoder.decode());
  } catch {
    return invalid;
  } finally {
    reader.releaseLock();
  }
  if (!rec(body) || !Array.isArray(body.variants) || body.variants.length > 8000 ||
      typeof body.failedSources !== "number" || !Number.isInteger(body.failedSources) ||
      body.failedSources < 0 || body.failedSources > 12) return invalid;
  const sourceAt = time(body.sourceAt);
  if (!sourceAt || Date.parse(sourceAt) > Date.now() + 300_000) return invalid;
  const variants = [];
  for (const item of body.variants) {
    if (!rec(item) || !Array.isArray(item.offers) || !item.offers.length || item.offers.length > 24) return invalid;
    const model = text(item.model, 180);
    if (!model) return invalid;
    const offers = [];
    for (const offer of item.offers) {
      if (!rec(offer) || !price(offer.price) ||
          typeof offer.eligible !== "boolean" || typeof offer.inStock !== "boolean") return invalid;
      const shop = text(offer.shop, 100);
      if (!shop) return invalid;
      offers.push({ shop, price: offer.price, eligible: offer.eligible, inStock: offer.inStock, checkedAt: time(offer.checkedAt) });
    }
    variants.push({ model, memory: text(item.memory, 50), variant: text(item.variant, 80), color: text(item.color, 80),
      ourPrice: price(item.ourPrice) ? item.ourPrice : null, offers });
  }
  return { status: 200, sourceAt, failedSources: body.failedSources, variants } as const;
}
