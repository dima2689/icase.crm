type Rpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
const encoder = new TextEncoder();
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function handle(req: Request, rpc: Rpc, now = Date.now()) {
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  // The request has no body or query. Versioned signature covers the exact ID and timestamp.
  if (new URL(req.url).search) return reply({ error: "invalid_request" }, 400);
  const id = req.headers.get("x-icase-order") ?? "";
  const time = req.headers.get("x-icase-time") ?? "";
  const signature = req.headers.get("x-icase-signature") ?? "";
  if (!/^[1-9][0-9]{0,15}$/.test(id) || !/^[0-9]{10}$/.test(time) || !/^[0-9a-f]{64}$/.test(signature) ||
      Math.abs(Math.floor(now/1000)-Number(time)) > 90)
    return reply({ error: "unauthorized" }, 401);
  const cfg = await rpc("workflow_woo_status_config") as Record<string, unknown> | null;
  const secret = cfg?.icase_workflow_woo_status_secret;
  if (typeof secret !== "string" || secret.length < 32 || !cfg?.icase_workflow_woo_store)
    return reply({ error: "unavailable" }, 503);
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const mac = Uint8Array.from(signature.match(/../g)!,v=>parseInt(v,16));
  if (!await crypto.subtle.verify("HMAC",key,mac,encoder.encode("icase-woo-status/v1\n"+time+"\n"+id)))
    return reply({ error: "unauthorized" }, 401);
  const result = await rpc("workflow_woo_status",{p_external_id:id});
  return result ? reply(result) : reply({ error:"not_found" },404);
}
