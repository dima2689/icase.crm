import { supabaseConfig } from '../../api/client';
import { isClientSecretAccessBlocked } from '../../utils/clientSecretHygiene';
import {
  EXT_PROXY_STATUS_UPDATED_EVENT,
  bootstrapOwnerExtProxySecretsOnce,
  fetchExtProxyStatusAsync,
  getCachedExtProxyStatus,
  getExtProxyAuthHeaders,
  isServerExtProxyPreferred,
  syncExtProxySecretsToServer,
  type ExtProxyServerStatus,
} from '../../utils/extProxyAuth';
import { useEffect, useState } from 'react';

export const WP_MEDIA_CONFIG_STORAGE_KEY = 'crm_wp_media_config_v1';
export const WP_MEDIA_CONFIG_UPDATED_EVENT = 'crm-wp-media-config-updated';
export const EXT_WP_MEDIA_PROXY_BASE = '/ext/wp-media';
export const EXT_WC_PROXY_BASE = '/ext/wc';

export interface WpMediaClientConfig {
  /** Базовый адрес сайта WordPress / WooCommerce, например https://icase52.ru */
  siteUrl: string;
  /** Логин пользователя WordPress с правом загрузки медиа и редактирования товаров */
  wpUsername: string;
  /** Пароль приложения WordPress (Пользователи → Профиль → Пароли приложений) */
  wpAppPassword: string;
  /** Опционально сохранённый Consumer Key WooCommerce для прямых запросов wc/v3 */
  wcConsumerKey: string;
  /** Опционально сохранённый Consumer Secret WooCommerce для прямых запросов wc/v3 */
  wcConsumerSecret: string;
  /** Использовать серверный Zero-CORS прокси Nginx (/ext/wp-media и /ext/wc) без передачи ключей из браузера */
  useServerProxy?: boolean;
  /** Состояние чекбокса «Сразу обновить фото на сайте (icase52.ru)» по умолчанию */
  autoSyncUsedPhotos: boolean;
  updatedAt: string;
}

export interface WpMediaAccessCheckResult {
  ok: boolean;
  userId?: number;
  userName?: string;
  userSlug?: string;
  roles?: string[];
  siteUrl?: string;
  viaProxy?: boolean;
  error?: string;
}

export function isExtProxyDefaultEnabled(): boolean {
  return isServerExtProxyPreferred();
}

/**
 * Извлекает структурированное JSON-сообщение об ошибке `{ "error": "..." }` от серверного прокси `site-sync` (`/ext/*`).
 */
export function extractExtProxyJsonError(res: Response, rawText: string): string | null {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('{') && !ct.includes('application/json')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
      return parsed.error.trim();
    }
  } catch {
    // not JSON
  }
  return null;
}

/**
 * Определяет, что серверный маршрут `/ext/*` активен, но на сервере ещё не сохранены ключи WordPress Media / WooCommerce (`HTTP 503`).
 * В этом случае при наличии прямых локальных ключей в форме (`hasDirect`) клиент бесшовно тестирует / отправляет запрос напрямую,
 * а при пустых локальных полях честно возвращает серверное сообщение вместо ложной ошибки «прокси Nginx не настроен».
 */
export function isExtProxyMissingServerSecrets(res: Response, rawText: string): boolean {
  if (res.status !== 503) return false;
  const errText = extractExtProxyJsonError(res, rawText);
  return Boolean(errText && /Серверные ключи .* ещё не настроены/i.test(errText));
}

/**
 * Определяет, что ответ от относительного пути `/ext/*` означает отсутствие настроенного Nginx-прокси
 * (например, SPA вернула `index.html`, либо dev-сервер / старый прокси ответил текстовым `404`/`405`/`502`),
 * в отличие от настоящего JSON-ответа WordPress REST API (`{"code":"rest_..."}`) или прокси `site-sync` (`{"error":"..."}`).
 */
export function isExtProxyRouteUnavailable(res: Response, rawText: string): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const trimmed = rawText.trim();
  if (ct.includes('text/html') || /^<!doctype\s+html/i.test(trimmed) || /^<html/i.test(trimmed)) {
    return true;
  }
  if (
    res.status === 404 ||
    res.status === 405 ||
    res.status === 502 ||
    res.status === 503 ||
    res.status === 504
  ) {
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        if (typeof parsed.code === 'string' && parsed.code.startsWith('rest_')) {
          return false;
        }
        if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
          return false;
        }
      } catch {
        // not valid JSON
      }
    }
    return true;
  }
  return false;
}

export function normalizeWpSiteUrl(rawUrl: string | null | undefined): string {
  const trimmed = String(rawUrl ?? '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/wp-json(?:\/.*)?$/i, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function createDefaultWpMediaConfig(): WpMediaClientConfig {
  return {
    siteUrl: '',
    wpUsername: '',
    wpAppPassword: '',
    wcConsumerKey: '',
    wcConsumerSecret: '',
    useServerProxy: isExtProxyDefaultEnabled(),
    autoSyncUsedPhotos: true,
    updatedAt: '',
  };
}

export function normalizeWpMediaConfig(raw: unknown): WpMediaClientConfig {
  const defaults = createDefaultWpMediaConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }
  const rec = raw as Record<string, unknown>;
  return {
    siteUrl: normalizeWpSiteUrl(typeof rec.siteUrl === 'string' ? rec.siteUrl : ''),
    wpUsername: typeof rec.wpUsername === 'string' ? rec.wpUsername.trim() : '',
    wpAppPassword: typeof rec.wpAppPassword === 'string' ? rec.wpAppPassword.trim() : '',
    wcConsumerKey: typeof rec.wcConsumerKey === 'string' ? rec.wcConsumerKey.trim() : '',
    wcConsumerSecret: typeof rec.wcConsumerSecret === 'string' ? rec.wcConsumerSecret.trim() : '',
    useServerProxy:
      typeof rec.useServerProxy === 'boolean' ? rec.useServerProxy : defaults.useServerProxy,
    autoSyncUsedPhotos:
      typeof rec.autoSyncUsedPhotos === 'boolean' ? rec.autoSyncUsedPhotos : true,
    updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : '',
  };
}

export function loadWpMediaConfig(): WpMediaClientConfig {
  if (typeof window === 'undefined') return createDefaultWpMediaConfig();
  try {
    const raw = window.localStorage.getItem(WP_MEDIA_CONFIG_STORAGE_KEY);
    if (!raw) return createDefaultWpMediaConfig();
    const parsed = normalizeWpMediaConfig(JSON.parse(raw));
    if (isClientSecretAccessBlocked()) {
      return {
        ...parsed,
        wpAppPassword: '',
        wcConsumerKey: '',
        wcConsumerSecret: '',
      };
    }
    if (parsed.wpUsername && parsed.wpAppPassword) {
      bootstrapOwnerExtProxySecretsOnce({
        siteUrl: parsed.siteUrl,
        wpUsername: parsed.wpUsername,
        wpAppPassword: parsed.wpAppPassword,
      });
    }
    return parsed;
  } catch {
    return createDefaultWpMediaConfig();
  }
}

export function notifyWpMediaConfigUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(WP_MEDIA_CONFIG_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function saveWpMediaConfig(patch: Partial<WpMediaClientConfig>): WpMediaClientConfig {
  if (isClientSecretAccessBlocked()) {
    return loadWpMediaConfig();
  }
  const current = loadWpMediaConfig();
  const next: WpMediaClientConfig = normalizeWpMediaConfig({
    ...current,
    ...patch,
    siteUrl:
      patch.siteUrl !== undefined ? normalizeWpSiteUrl(patch.siteUrl) : current.siteUrl,
    updatedAt: new Date().toISOString(),
  });

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(WP_MEDIA_CONFIG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    notifyWpMediaConfigUpdated();
    syncExtProxySecretsToServer({
      siteUrl: next.siteUrl,
      wpUsername: next.wpUsername,
      wpAppPassword: next.wpAppPassword,
    });
  }

  return next;
}

/**
 * Тихо синхронизирует `siteUrl` из ответа админки WooCommerce, если локальный `siteUrl` ещё пуст.
 */
export function syncWpMediaSiteUrlIfEmpty(remoteSiteUrl: string | null | undefined): void {
  const cleanRemote = normalizeWpSiteUrl(remoteSiteUrl);
  if (!cleanRemote) return;
  const current = loadWpMediaConfig();
  if (!current.siteUrl) {
    saveWpMediaConfig({ siteUrl: cleanRemote });
  }
}

export function hasDirectWpCredentials(cfg?: Partial<WpMediaClientConfig> | null): boolean {
  const effective = cfg ?? loadWpMediaConfig();
  return Boolean(
    normalizeWpSiteUrl(effective.siteUrl) &&
      String(effective.wpUsername ?? '').trim() &&
      String(effective.wpAppPassword ?? '').trim(),
  );
}

/**
 * Возвращает `true` строго тогда, когда либо заполнены локальные учётные данные (`siteUrl` + `wpUsername` + `wpAppPassword`),
 * либо серверный прокси `/ext/wp-media` подтвердил наличие сохранённых ключей (`hasWpCredentials === true`).
 */
export function isWpMediaConfigured(
  cfg?: Partial<WpMediaClientConfig> | null,
  serverStatus?: Pick<ExtProxyServerStatus, 'hasWpCredentials'> | null,
): boolean {
  const effective = cfg ?? loadWpMediaConfig();
  if (hasDirectWpCredentials(effective)) {
    return true;
  }
  const resolvedServerStatus =
    serverStatus !== undefined ? serverStatus : getCachedExtProxyStatus();
  if (
    (effective.useServerProxy || isExtProxyDefaultEnabled()) &&
    resolvedServerStatus?.hasWpCredentials === true
  ) {
    return true;
  }
  return false;
}

/**
 * Надёжное кодирование `Basic base64(user:password)` с поддержкой UTF-8 символов.
 */
export function encodeBasicAuthHeader(username: string, password: string): string {
  const pair = `${username}:${password}`;
  if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
    const bytes = new TextEncoder().encode(pair);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return `Basic ${btoa(binary)}`;
  }
  return `Basic ${btoa(pair)}`;
}

export function translateWpRestError(err: unknown, status?: number, bodyMessage?: string): string {
  const msg = String(bodyMessage || (err instanceof Error ? err.message : err) || '').trim();
  const lower = msg.toLowerCase();

  if (
    status === 401 ||
    lower.includes('rest_not_logged_in') ||
    lower.includes('invalid_username') ||
    lower.includes('incorrect_password')
  ) {
    return 'Ошибка авторизации WordPress (401): проверьте Логин WordPress и Пароль приложения.';
  }
  if (
    status === 403 ||
    lower.includes('rest_cannot_create') ||
    lower.includes('rest_forbidden')
  ) {
    return 'Доступ запрещён (403): у пользователя WordPress нет прав загрузки в Медиабиблиотеку или редактирования товаров WooCommerce.';
  }
  if (status === 404 || lower.includes('rest_no_route')) {
    return 'Эндпоинт REST API не найден (404): проверьте URL сайта WordPress и включённые постоянные ссылки (Permalinks).';
  }
  if (status === 413) {
    return 'Сервер отклонил файл из-за лимита размера загрузки (HTTP 413).';
  }
  if (
    err instanceof DOMException &&
    (err.name === 'AbortError' || err.name === 'TimeoutError')
  ) {
    return 'Превышено время ожидания ответа от сайта WordPress. Проверьте доступность сайта.';
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('cors')
  ) {
    return 'Браузер не смог подключиться к WordPress REST API (CORS или недоступен URL сайта). Включите серверный прокси Nginx (/ext/wp-media/) или разрешите заголовки Authorization и Content-Disposition.';
  }

  return msg || 'Не удалось выполнить запрос к WordPress REST API.';
}

/**
 * Тестовый запрос `GET /users/me` через серверный Zero-CORS прокси `/ext/wp-media/users/me`
 * либо напрямую `${siteUrl}/wp-json/wp/v2/users/me` с автоматическим fallback.
 */
export async function testWordPressMediaAccess(
  override?: Partial<WpMediaClientConfig>,
  customFetcher?: typeof fetch,
): Promise<WpMediaAccessCheckResult> {
  const fetcher: typeof fetch =
    customFetcher ?? ((input, init) => globalThis.fetch(input, init));
  const saved = loadWpMediaConfig();
  const siteUrl = normalizeWpSiteUrl(override?.siteUrl ?? saved.siteUrl);
  const wpUsername = String(override?.wpUsername ?? saved.wpUsername).trim();
  const wpAppPassword = String(override?.wpAppPassword ?? saved.wpAppPassword).trim();
  const preferProxy = Boolean(
    override?.useServerProxy ?? saved.useServerProxy ?? isExtProxyDefaultEnabled(),
  );
  const hasDirect = Boolean(siteUrl && wpUsername && wpAppPassword);

  const probeEndpoint = async (
    baseUrl: string,
    authHeader?: string,
  ): Promise<{ res: Response; rawText: string }> => {
    const isProxy = baseUrl.startsWith('/');
    const proxyHeaders = isProxy ? await getExtProxyAuthHeaders() : {};
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...proxyHeaders,
    };
    if (authHeader) {
      headers.Authorization = authHeader;
    }
    let res = await fetcher(`${baseUrl}/users/me?context=edit`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (res.status === 403) {
      res = await fetcher(`${baseUrl}/users/me`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
    }
    const rawText = await res.text();
    return { res, rawText };
  };

  const controller = new AbortController();
  const timer =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 14_000)
      : setTimeout(() => controller.abort(), 14_000);

  try {
    let usedProxy = false;
    let outcome: { res: Response; rawText: string } | null = null;

    if (preferProxy || !hasDirect) {
      try {
        const proxyAttempt = await probeEndpoint(EXT_WP_MEDIA_PROXY_BASE);
        if (!isExtProxyRouteUnavailable(proxyAttempt.res, proxyAttempt.rawText)) {
          // Если на сервере ещё не сохранены ключи WP Media (503), но пользователь ввёл их в форме — проверяем напрямую
          if (!(isExtProxyMissingServerSecrets(proxyAttempt.res, proxyAttempt.rawText) && hasDirect)) {
            outcome = proxyAttempt;
            usedProxy = true;
          }
        }
      } catch {
        // Если локальный прокси недоступен и есть прямые ключи — ниже выполним fallback
      }

      if (!outcome && !hasDirect) {
        if (!siteUrl) {
          return {
            ok: false,
            error:
              'Серверный прокси /ext/wp-media ещё не активирован, а URL сайта WordPress не указан.',
          };
        }
        if (!wpUsername) {
          return { ok: false, error: 'Укажите логин пользователя WordPress.' };
        }
        return {
          ok: false,
          error:
            'Укажите пароль приложения WordPress (или активируйте серверный прокси /ext/wp-media в Nginx).',
        };
      }
    }

    if (!outcome && hasDirect) {
      const authHeader = encodeBasicAuthHeader(wpUsername, wpAppPassword);
      try {
        outcome = await probeEndpoint(`${siteUrl}/wp-json/wp/v2`, authHeader);
        usedProxy = false;
      } catch (directErr) {
        // Автоматический fallback на серверный прокси /ext/wp-media при блокировке CORS в браузере
        try {
          const proxyFallback = await probeEndpoint(EXT_WP_MEDIA_PROXY_BASE);
          if (!isExtProxyRouteUnavailable(proxyFallback.res, proxyFallback.rawText)) {
            outcome = proxyFallback;
            usedProxy = true;
          }
        } catch {
          // отдадим исходную ошибку прямого подключения
        }
        if (!outcome) {
          throw directErr;
        }
      }
    }

    if (!outcome) {
      return {
        ok: false,
        siteUrl,
        error: 'Не удалось подключиться к WordPress REST API.',
      };
    }

    const { res, rawText } = outcome;
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    if (!res.ok) {
      const apiMsg =
        (typeof parsed.message === 'string' && parsed.message.trim()) ||
        (typeof parsed.error === 'string' && parsed.error.trim()) ||
        '';
      return {
        ok: false,
        siteUrl,
        viaProxy: usedProxy,
        error: translateWpRestError(null, res.status, apiMsg),
      };
    }

    const capabilities =
      parsed.capabilities && typeof parsed.capabilities === 'object'
        ? (parsed.capabilities as Record<string, unknown>)
        : null;

    if (capabilities && capabilities.upload_files === false) {
      return {
        ok: false,
        siteUrl,
        viaProxy: usedProxy,
        error: `Пользователь «${String(parsed.name || wpUsername || 'WP')}» авторизован, но у него нет права upload_files в Медиабиблиотеку WP.`,
      };
    }

    const roles = Array.isArray(parsed.roles) ? parsed.roles.map(String) : [];

    return {
      ok: true,
      siteUrl: siteUrl || EXT_WP_MEDIA_PROXY_BASE,
      viaProxy: usedProxy,
      userId: typeof parsed.id === 'number' ? parsed.id : undefined,
      userName: String(parsed.name || parsed.slug || wpUsername || 'wp-proxy'),
      userSlug: String(parsed.slug || wpUsername || 'wp-proxy'),
      roles,
    };
  } catch (err) {
    return {
      ok: false,
      siteUrl,
      error: translateWpRestError(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function useWpMediaConfig(): {
  config: WpMediaClientConfig;
  isConfigured: boolean;
  serverStatus: ExtProxyServerStatus | null;
  updateConfig: (patch: Partial<WpMediaClientConfig>) => WpMediaClientConfig;
} {
  const [config, setConfig] = useState<WpMediaClientConfig>(() => loadWpMediaConfig());
  const [serverStatus, setServerStatus] = useState<ExtProxyServerStatus | null>(() =>
    getCachedExtProxyStatus(),
  );

  useEffect(() => {
    const refresh = () => setConfig(loadWpMediaConfig());
    const refreshServer = () => setServerStatus(getCachedExtProxyStatus());
    const onStorage = (ev: StorageEvent) => {
      if (!ev.key || ev.key === WP_MEDIA_CONFIG_STORAGE_KEY) {
        refresh();
      }
    };
    window.addEventListener(WP_MEDIA_CONFIG_UPDATED_EVENT, refresh);
    window.addEventListener(EXT_PROXY_STATUS_UPDATED_EVENT, refreshServer);
    window.addEventListener('storage', onStorage);

    if (supabaseConfig.isConfigured && getCachedExtProxyStatus() === null) {
      void fetchExtProxyStatusAsync();
    }

    return () => {
      window.removeEventListener(WP_MEDIA_CONFIG_UPDATED_EVENT, refresh);
      window.removeEventListener(EXT_PROXY_STATUS_UPDATED_EVENT, refreshServer);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return {
    config,
    serverStatus,
    isConfigured: isWpMediaConfigured(config, serverStatus),
    updateConfig: (patch) => {
      const saved = saveWpMediaConfig(patch);
      setConfig(saved);
      return saved;
    },
  };
}
