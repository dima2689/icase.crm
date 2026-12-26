import { Buffer } from "node:buffer";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { readSafeEnv, resolveWooConfig } from "./wooSyncService.ts";

export interface ExtProxyStoredSecrets {
  siteUrl?: string;
  wpUsername?: string;
  wpAppPassword?: string;
  telegramBotToken?: string;
}

export interface ExtProxyCaller {
  isAuthenticated: boolean;
  staffRole: string | null;
  isAdmin: boolean;
}

export function encryptExtProxySecrets(
  secrets: ExtProxyStoredSecrets,
  masterKey: string,
): string {
  if (!masterKey) return "";
  const key = createHash("sha256").update(`icase-ext-proxy:${masterKey}`).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify({
    url: String(secrets.siteUrl ?? "").trim(),
    wpu: String(secrets.wpUsername ?? "").trim(),
    wpp: String(secrets.wpAppPassword ?? "").trim(),
    tgb: String(secrets.telegramBotToken ?? "").trim(),
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptExtProxySecrets(
  blob: unknown,
  masterKey: string,
): Required<ExtProxyStoredSecrets> {
  const empty: Required<ExtProxyStoredSecrets> = {
    siteUrl: "",
    wpUsername: "",
    wpAppPassword: "",
    telegramBotToken: "",
  };
  if (typeof blob !== "string" || !blob.startsWith("v1:") || !masterKey) return empty;
  try {
    const parts = blob.split(":");
    if (parts.length !== 4) return empty;
    const key = createHash("sha256").update(`icase-ext-proxy:${masterKey}`).digest();
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const data = Buffer.from(parts[3], "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const jsonText = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(jsonText) as {
      url?: string;
      wpu?: string;
      wpp?: string;
      tgb?: string;
    };
    return {
      siteUrl: String(parsed.url ?? "").trim(),
      wpUsername: String(parsed.wpu ?? "").trim(),
      wpAppPassword: String(parsed.wpp ?? "").trim(),
      telegramBotToken: String(parsed.tgb ?? "").trim(),
    };
  } catch {
    return empty;
  }
}

/**
 * Нормализует базовый URL WordPress CMS.
 * Если указан витринный домен Next.js `https://icase52.ru`, автоматически направляет REST-запросы
 * на headless-бэкенд WordPress `https://cms.icase52.ru`.
 */
export function normalizeServerWpBaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? "")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/wp-json(?:\/.*)?$/i, "");
  if (!trimmed) return "";
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    const host = parsed.hostname.toLowerCase();
    if (host === "icase52.ru" || host === "www.icase52.ru") {
      parsed.hostname = "cms.icase52.ru";
      return parsed.origin;
    }
    return parsed.origin + (parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, ""));
  } catch {
    return withProto;
  }
}

function encodeBasicAuth(user: string, pass: string): string {
  return `Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}`;
}

function normalizeBotToken(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  return /^bot\d+:/i.test(trimmed) ? trimmed.slice(3) : trimmed;
}

export function matchExtProxyPath(
  pathname: string,
): { service: "wp-media" | "wc" | "telegram"; subpath: string } | null {
  const match = pathname.match(/(?:^|\/)ext\/(wp-media|wc|telegram)(?:\/(.*))?$/);
  if (!match) return null;
  return {
    service: match[1] as "wp-media" | "wc" | "telegram",
    subpath: String(match[2] ?? "").replace(/^\/+/, ""),
  };
}

export async function handleExtProxyHttpRequest(params: {
  req: Request;
  corsHeaders: Record<string, string>;
  caller: ExtProxyCaller;
  siteFields: Record<string, unknown>;
  dbSiteConfig: Record<string, any> | null;
  masterKey: string;
  fetcher?: typeof fetch;
}): Promise<Response> {
  const { req, corsHeaders, caller, siteFields, dbSiteConfig, masterKey } = params;
  const fetcher = params.fetcher ?? fetch;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });

  if (!caller.isAuthenticated) {
    return json({ error: "Нужно войти" }, 401);
  }
  if (!caller.staffRole) {
    return json({ error: "Нет доступа" }, 403);
  }

  const parsedUrl = new URL(req.url);
  const route = matchExtProxyPath(parsedUrl.pathname);
  if (!route) {
    return json({ error: "Неизвестный прокси-маршрут" }, 404);
  }

  const stored = decryptExtProxySecrets(siteFields._ext_proxy_encrypted_creds, masterKey);
  const wooCfg = resolveWooConfig(
    {
      ...(dbSiteConfig ?? {}),
      fields: siteFields,
    },
    masterKey,
  );

  const wpBaseUrl = normalizeServerWpBaseUrl(
    stored.siteUrl ||
      readSafeEnv("WP_CMS_URL") ||
      String(dbSiteConfig?.cms_url ?? "") ||
      wooCfg.siteUrl ||
      readSafeEnv("WC_SITE_URL") ||
      "https://cms.icase52.ru",
  );

  // ---------------------------------------------------------------------------
  // 1. WordPress Media REST API (/ext/wp-media/* -> /wp-json/wp/v2/*)
  // ---------------------------------------------------------------------------
  if (route.service === "wp-media") {
    const wpUser = stored.wpUsername || readSafeEnv("WP_APP_USER");
    const wpPass = stored.wpAppPassword || readSafeEnv("WP_APP_PASSWORD");
    if (!wpBaseUrl || !wpUser || !wpPass) {
      return json(
        {
          error:
            "Серверные ключи WordPress Media ещё не настроены (сохраните логин и пароль приложения в Настройках → Сайт или задайте WP_APP_USER / WP_APP_PASSWORD).",
        },
        503,
      );
    }

    const isUsersMe = req.method === "GET" && route.subpath === "users/me";
    const isMediaCreate = req.method === "POST" && route.subpath === "media";
    const isMediaUpdate = req.method === "POST" && /^media\/\d+$/.test(route.subpath);

    if (!isUsersMe && !isMediaCreate && !isMediaUpdate) {
      return json({ error: "Маршрут WordPress Media запрещён политикой безопасности" }, 403);
    }

    const targetUrl = `${wpBaseUrl}/wp-json/wp/v2/${route.subpath}${parsedUrl.search}`;
    const upstreamHeaders: Record<string, string> = {
      Authorization: encodeBasicAuth(wpUser, wpPass),
      Accept: "application/json",
    };
    const ct = req.headers.get("content-type");
    if (ct) upstreamHeaders["Content-Type"] = ct;
    const cd = req.headers.get("content-disposition");
    if (cd) upstreamHeaders["Content-Disposition"] = cd;

    const rawBody =
      req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();

    const upstreamRes = await fetcher(targetUrl, {
      method: req.method,
      headers: upstreamHeaders,
      body: rawBody,
    });
    const respBytes = await upstreamRes.arrayBuffer();
    return new Response(respBytes, {
      status: upstreamRes.status,
      headers: {
        ...corsHeaders,
        "Content-Type":
          upstreamRes.headers.get("content-type") || "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 2. WooCommerce REST API (/ext/wc/* -> /wp-json/wc/v3/*)
  // ---------------------------------------------------------------------------
  if (route.service === "wc") {
    const wpUser = stored.wpUsername || readSafeEnv("WP_APP_USER");
    const wpPass = stored.wpAppPassword || readSafeEnv("WP_APP_PASSWORD");
    const authCandidates: string[] = [];
    if (wooCfg.consumerKey && wooCfg.consumerSecret) {
      authCandidates.push(encodeBasicAuth(wooCfg.consumerKey, wooCfg.consumerSecret));
    }
    if (wpUser && wpPass) {
      authCandidates.push(encodeBasicAuth(wpUser, wpPass));
    }

    if (!wpBaseUrl || authCandidates.length === 0) {
      return json(
        {
          error:
            "Серверные ключи WooCommerce ещё не настроены (сохраните ключи в Настройках → Сайт или в /etc/icase/icase.env).",
        },
        503,
      );
    }

    const isProductsList = req.method === "GET" && route.subpath === "products";
    const isProductGet = req.method === "GET" && /^products\/\d+$/.test(route.subpath);
    const isProductPut = req.method === "PUT" && /^products\/\d+$/.test(route.subpath);

    if (!isProductsList && !isProductGet && !isProductPut) {
      return json({ error: "Маршрут WooCommerce запрещён политикой безопасности" }, 403);
    }

    let outboundBody: string | undefined;
    if (isProductPut) {
      let parsedBody: Record<string, unknown> = {};
      try {
        parsedBody = ((await req.json()) ?? {}) as Record<string, unknown>;
      } catch {
        return json({ error: "Некорректный JSON тела запроса" }, 400);
      }
      // Линейный персонал (seller / storekeeper / master) может обновлять ТОЛЬКО галерею фото Б/У товара (images)
      const safeBody = caller.isAdmin
        ? parsedBody
        : { images: Array.isArray(parsedBody.images) ? parsedBody.images : [] };
      outboundBody = JSON.stringify(safeBody);
    }

    const targetUrl = `${wpBaseUrl}/wp-json/wc/v3/${route.subpath}${parsedUrl.search}`;
    let lastRes: Response | null = null;
    let lastBytes: ArrayBuffer | null = null;

    for (let idx = 0; idx < authCandidates.length; idx += 1) {
      const upstreamHeaders: Record<string, string> = {
        Authorization: authCandidates[idx],
        Accept: "application/json",
      };
      if (outboundBody !== undefined) {
        upstreamHeaders["Content-Type"] = "application/json; charset=utf-8";
      }
      const res = await fetcher(targetUrl, {
        method: req.method,
        headers: upstreamHeaders,
        body: outboundBody,
      });
      const bytes = await res.arrayBuffer();
      lastRes = res;
      lastBytes = bytes;
      if ((res.status === 401 || res.status === 403) && idx + 1 < authCandidates.length) {
        continue;
      }
      break;
    }

    return new Response(lastBytes ?? "{}", {
      status: lastRes?.status ?? 502,
      headers: {
        ...corsHeaders,
        "Content-Type":
          lastRes?.headers.get("content-type") || "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Telegram Bot API (/ext/telegram/* -> https://api.telegram.org/bot<TOKEN>/*)
  // ---------------------------------------------------------------------------
  const tgToken = normalizeBotToken(
    stored.telegramBotToken || readSafeEnv("TELEGRAM_BOT_TOKEN"),
  );
  if (!tgToken) {
    return json(
      {
        error:
          "Серверный Telegram Bot Token ещё не настроен (сохраните токен в Настройках → Telegram или в /etc/icase/icase.env).",
      },
      503,
    );
  }

  const allowedTgMethods = new Set(["sendMessage", "sendPhoto", "sendMediaGroup", "getMe"]);
  if (!allowedTgMethods.has(route.subpath)) {
    return json({ error: "Метод Telegram Bot API запрещён политикой прокси" }, 403);
  }

  const tgUrl = `https://api.telegram.org/bot${tgToken}/${route.subpath}${parsedUrl.search}`;
  const tgHeaders: Record<string, string> = {};
  const reqCt = req.headers.get("content-type");
  if (reqCt) {
    tgHeaders["Content-Type"] = reqCt;
  }

  const tgBody =
    req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();

  const tgRes = await fetcher(tgUrl, {
    method: req.method,
    headers: tgHeaders,
    body: tgBody,
  });
  const tgRespBytes = await tgRes.arrayBuffer();
  return new Response(tgRespBytes, {
    status: tgRes.status,
    headers: {
      ...corsHeaders,
      "Content-Type": tgRes.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
