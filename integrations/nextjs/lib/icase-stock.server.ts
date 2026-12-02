import { createHmac } from "node:crypto";
type Stock = { sku: string; available: number };
type Snapshot = { asOf: string; items: Stock[] };

/** Import only from a server component or route running in the Node runtime. */
export async function readShowroomStock(skus: string[]): Promise<Snapshot | null> {
  if (typeof window !== "undefined") return null;
  const { ICASE_WEB_STOCK_URL: url, ICASE_WEB_STOCK_SECRET: secret } = process.env;
  if (!url || !secret || secret.length < 32 || skus.length < 1 || skus.length > 50) return null;
  try {
    if (new URL(url).protocol !== "https:") return null;
    const body = JSON.stringify({ skus });
    const time = String(Math.floor(Date.now()/1000));
    const mac = createHmac("sha256",secret).update("icase-web-stock/v1\n"+time+"\n"+body).digest("hex");
    const response = await fetch(url,{
      method:"POST",body,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(2000),
      headers:{"content-type":"application/json","x-icase-time":time,"x-icase-signature":mac},
    });
    if (!response.ok) return null;
    const snapshot = await response.json() as Snapshot;
    if (typeof snapshot?.asOf!=="string" || !Array.isArray(snapshot.items) ||
        snapshot.items.some(i=>!i || !skus.includes(i.sku) || !Number.isSafeInteger(i.available) || i.available<0)) return null;
    return snapshot;
  } catch {
    return null;
  }
}
