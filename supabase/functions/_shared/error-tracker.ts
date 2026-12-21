// Изолированный серверный трекер ошибок GlitchTip / Sentry для Deno Edge Functions (и Node-совместимых сред).
// Если переменная окружения GLITCHTIP_DSN не задана или пуста — работает строго в режиме no-op.
import {
  captureException,
  getClient,
  initEdgeSentry,
  type EdgeSentryOptions,
  type SentryEvent,
  withScope,
} from "./sentry/index.mjs";

const SENSITIVE_KEY_RE =
  /^(?:password|passwd|pwd|pass|new_password|current_password|device_pass|pin|token|access_token|refresh_token|authorization|auth|cookie|set-cookie|apikey|api_key|x-api-key|x-bot-key|x-cron-token|x-icase-signature|secret|hook_secret|service_role)$/i;

const QUERY_SECRET_RE = /([?&](?:token|key|password|apikey|api_key|access_token|refresh_token|secret)=)[^&#\s]*/gi;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;

function readEnv(name: string): string {
  try {
    const denoVal = (globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }).Deno?.env?.get(name);
    if (typeof denoVal === "string") return denoVal.trim();
  } catch {
    // Без --allow-env в офлайн-тестах молча считаем переменную пустой.
  }
  try {
    const nodeVal = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name];
    if (typeof nodeVal === "string") return nodeVal.trim();
  } catch {
    // ignore
  }
  return "";
}

export function scrubBackendPayload<T>(input: T, seen = new WeakSet<object>(), depth = 0): T {
  if (input === null || input === undefined) return input;
  if (typeof input === "string") {
    return input.replace(QUERY_SECRET_RE, "$1[Filtered]").replace(BEARER_RE, "Bearer [Filtered]") as unknown as T;
  }
  if (typeof input !== "object") return input;
  if (depth > 8) return "[MaxDepth]" as unknown as T;
  if (seen.has(input as object)) return "[Circular]" as unknown as T;
  seen.add(input as object);

  if (Array.isArray(input)) {
    return input.map((item) => scrubBackendPayload(item, seen, depth + 1)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      continue;
    }
    out[key] = scrubBackendPayload(val, seen, depth + 1);
  }
  return out as T;
}

let activeDsn = "";
let initialized = false;

export function initBackendTracker(overrides: EdgeSentryOptions = {}): boolean {
  const dsn = String(overrides.dsn ?? readEnv("GLITCHTIP_DSN")).trim();
  if (!dsn) {
    activeDsn = "";
    initialized = false;
    return false;
  }
  if (initialized && activeDsn === dsn && !overrides.transport && !overrides.fetch) {
    return true;
  }
  try {
    const client = initEdgeSentry({
      dsn,
      environment: overrides.environment || readEnv("ICASE_ENV") || readEnv("DENO_ENV") || "production",
      release: overrides.release || readEnv("ICASE_VERSION") || undefined,
      tracesSampleRate: typeof overrides.tracesSampleRate === "number" ? overrides.tracesSampleRate : 0.1,
      fetch: overrides.fetch,
      transport: overrides.transport,
      beforeSend(event: SentryEvent) {
        const cleaned = scrubBackendPayload(event);
        if (cleaned.request) {
          delete cleaned.request.cookies;
        }
        if (cleaned.user && typeof cleaned.user === "object") {
          const id = cleaned.user.id;
          cleaned.user = id ? { id: String(id) } : null;
        }
        return overrides.beforeSend ? overrides.beforeSend(cleaned) : cleaned;
      },
    });
    initialized = !!client;
    activeDsn = initialized ? dsn : "";
    return initialized;
  } catch {
    initialized = false;
    activeDsn = "";
    return false;
  }
}

export async function captureBackendError(
  error: unknown,
  context: {
    fn?: string;
    req?: Request;
    userId?: string | null;
    role?: string | null;
    storeId?: string | null;
    extra?: Record<string, unknown>;
  } = {},
): Promise<string | null> {
  if (!initialized && !initBackendTracker()) return null;
  try {
    const err = error instanceof Error ? error : new Error(String(error ?? "Unhandled backend error"));
    let eventId = "";
    withScope((scope) => {
      if (context.fn) scope.setTag("edge_function", context.fn);
      if (context.role) scope.setTag("user_role", String(context.role));
      if (context.storeId) scope.setTag("store_id", String(context.storeId));
      if (context.userId) scope.setUser({ id: String(context.userId) });
      if (context.req) {
        try {
          const u = new URL(context.req.url);
          const safeUrl = `${u.origin}${u.pathname}${scrubBackendPayload(u.search)}`;
          scope.setContext("request", {
            method: context.req.method,
            url: safeUrl,
          });
        } catch {
          // ignore malformed request URL
        }
      }
      if (context.extra && typeof context.extra === "object") {
        scope.setExtras(scrubBackendPayload(context.extra));
      }
      eventId = captureException(err);
    });
    await getClient()?.flush(1500).catch(() => false);
    return eventId || null;
  } catch {
    return null;
  }
}
