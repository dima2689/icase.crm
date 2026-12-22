// Официальный клиент @woocommerce/woocommerce-rest-api с fetch-адаптером и жёстким таймаутом для Deno Edge / Node.
import WooCommerceRestApiPkg from "npm:@woocommerce/woocommerce-rest-api@1.0.2";
import type { WooApiTransport } from "./wooSyncService.ts";

const WooCommerceRestApi =
  (WooCommerceRestApiPkg as unknown as { default?: new (opt: Record<string, unknown>) => any })
    .default ?? (WooCommerceRestApiPkg as unknown as new (opt: Record<string, unknown>) => any);

function buildFetchQueryUrl(baseUrl: string, params?: Record<string, unknown>): string {
  if (!params || Object.keys(params).length === 0) return baseUrl;
  const parsed = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    parsed.searchParams.set(k, String(v));
  }
  return parsed.toString();
}

export function createOfficialWooTransport(options: {
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
  timeoutMs?: number;
  fetcher?: typeof fetch;
}): WooApiTransport {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const fetcher = options.fetcher ?? fetch;
  const cleanSiteUrl = options.siteUrl.trim().replace(/\/+$/, "");

  const api = new WooCommerceRestApi({
    url: cleanSiteUrl,
    consumerKey: options.consumerKey.trim(),
    consumerSecret: options.consumerSecret.trim(),
    version: "wc/v3",
    timeout: timeoutMs,
    axiosConfig: {
      adapter: async (config: Record<string, any>) => {
        const targetUrl = buildFetchQueryUrl(String(config.url || ""), config.params);
        const headers = new Headers();
        if (config.headers && typeof config.headers === "object") {
          for (const [hk, hv] of Object.entries(config.headers)) {
            if (hv != null && typeof hv !== "object") {
              headers.set(hk, String(hv));
            }
          }
        }
        if (config.auth?.username && config.auth?.password) {
          const basic = btoa(`${config.auth.username}:${config.auth.password}`);
          headers.set("Authorization", `Basic ${basic}`);
        }
        if (!headers.has("Accept")) {
          headers.set("Accept", "application/json");
        }

        const method = String(config.method || "GET").toUpperCase();
        const body =
          config.data !== undefined && config.data !== null && method !== "GET" && method !== "HEAD"
            ? typeof config.data === "string"
              ? config.data
              : JSON.stringify(config.data)
            : undefined;

        if (body !== undefined && !headers.has("Content-Type")) {
          headers.set("Content-Type", "application/json; charset=utf-8");
        }

        const res = await fetcher(targetUrl, {
          method,
          headers,
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });

        const rawText = await res.text();
        let parsedData: unknown = null;
        try {
          parsedData = rawText ? JSON.parse(rawText) : null;
        } catch {
          parsedData = rawText;
        }

        if (!res.ok) {
          const errMessage =
            parsedData && typeof parsedData === "object" && "message" in parsedData
              ? String((parsedData as { message?: unknown }).message)
              : String(rawText).slice(0, 240) || res.statusText;
          const err = new Error(`WooCommerce HTTP ${res.status}: ${errMessage}`) as Error & {
            status?: number;
            response?: { status: number; data: unknown };
          };
          err.status = res.status;
          err.response = { status: res.status, data: parsedData };
          throw err;
        }

        return {
          data: parsedData,
          status: res.status,
          statusText: res.statusText,
          headers: Object.fromEntries(res.headers.entries()),
          config,
        };
      },
    },
  });

  return {
    async get<T = any>(endpoint: string, params?: Record<string, string | number | boolean>): Promise<T> {
      const response = await api.get(endpoint.replace(/^\/+/, ""), params ?? {});
      return response.data as T;
    },
    async post<T = any>(endpoint: string, data: unknown): Promise<T> {
      const response = await api.post(endpoint.replace(/^\/+/, ""), data ?? {});
      return response.data as T;
    },
    async put<T = any>(endpoint: string, data: unknown): Promise<T> {
      const response = await api.put(endpoint.replace(/^\/+/, ""), data ?? {});
      return response.data as T;
    },
  };
}
