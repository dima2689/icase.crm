import { isClientSecretAccessBlocked } from '../../utils/clientSecretHygiene';
import { useEffect, useState } from 'react';

export const WP_MEDIA_CONFIG_STORAGE_KEY = 'crm_wp_media_config_v1';
export const WP_MEDIA_CONFIG_UPDATED_EVENT = 'crm-wp-media-config-updated';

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
  error?: string;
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

export function isWpMediaConfigured(cfg?: Partial<WpMediaClientConfig> | null): boolean {
  const effective = cfg ?? loadWpMediaConfig();
  return Boolean(
    normalizeWpSiteUrl(effective.siteUrl) &&
      String(effective.wpUsername ?? '').trim() &&
      String(effective.wpAppPassword ?? '').trim(),
  );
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

  if (status === 401 || lower.includes('rest_not_logged_in') || lower.includes('invalid_username') || lower.includes('incorrect_password')) {
    return 'Ошибка авторизации WordPress (401): проверьте Логин WordPress и Пароль приложения.';
  }
  if (status === 403 || lower.includes('rest_cannot_create') || lower.includes('rest_forbidden')) {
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
    return 'Браузер не смог подключиться к WordPress REST API (CORS или недоступен URL сайта). Разрешите заголовки Authorization и Content-Disposition для домена CRM на сервере WordPress.';
  }

  return msg || 'Не удалось выполнить запрос к WordPress REST API.';
}

/**
 * Тестовый запрос `GET {siteUrl}/wp-json/wp/v2/users/me` с Basic Auth для проверки Пароля приложения WordPress.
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

  if (!siteUrl) {
    return { ok: false, error: 'Укажите URL сайта WordPress (например, https://icase52.ru).' };
  }
  if (!wpUsername) {
    return { ok: false, error: 'Укажите логин пользователя WordPress.' };
  }
  if (!wpAppPassword) {
    return {
      ok: false,
      error: 'Укажите пароль приложения WordPress (Пользователи → Профиль → Пароли приложений).',
    };
  }

  const authHeader = encodeBasicAuthHeader(wpUsername, wpAppPassword);
  const controller = new AbortController();
  const timer =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 14_000)
      : setTimeout(() => controller.abort(), 14_000);

  try {
    let res = await fetcher(`${siteUrl}/wp-json/wp/v2/users/me?context=edit`, {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    // Некоторые кастомные роли закрывают context=edit, но пускают на базовый /users/me
    if (res.status === 403) {
      res = await fetcher(`${siteUrl}/wp-json/wp/v2/users/me`, {
        method: 'GET',
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    }

    const rawText = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    if (!res.ok) {
      const apiMsg = typeof parsed.message === 'string' ? parsed.message : '';
      return {
        ok: false,
        siteUrl,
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
        error: `Пользователь «${String(parsed.name || wpUsername)}» авторизован, но у него нет права upload_files в Медиабиблиотеку WP.`,
      };
    }

    const roles = Array.isArray(parsed.roles) ? parsed.roles.map(String) : [];

    return {
      ok: true,
      siteUrl,
      userId: typeof parsed.id === 'number' ? parsed.id : undefined,
      userName: String(parsed.name || parsed.slug || wpUsername),
      userSlug: String(parsed.slug || wpUsername),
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
  updateConfig: (patch: Partial<WpMediaClientConfig>) => WpMediaClientConfig;
} {
  const [config, setConfig] = useState<WpMediaClientConfig>(() => loadWpMediaConfig());

  useEffect(() => {
    const refresh = () => setConfig(loadWpMediaConfig());
    const onStorage = (ev: StorageEvent) => {
      if (!ev.key || ev.key === WP_MEDIA_CONFIG_STORAGE_KEY) {
        refresh();
      }
    };
    window.addEventListener(WP_MEDIA_CONFIG_UPDATED_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(WP_MEDIA_CONFIG_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return {
    config,
    isConfigured: isWpMediaConfigured(config),
    updateConfig: (patch) => {
      const saved = saveWpMediaConfig(patch);
      setConfig(saved);
      return saved;
    },
  };
}
