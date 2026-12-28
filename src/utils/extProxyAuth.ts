import { supabase, supabaseConfig } from '../api/client';
import { isClientSecretAccessBlocked } from './clientSecretHygiene';

let bootstrappedThisSession = false;
let cachedExtProxyStatus: ExtProxyServerStatus | null = null;
let inflightStatusPromise: Promise<ExtProxyServerStatus | null> | null = null;

export const EXT_PROXY_STATUS_UPDATED_EVENT = 'crm-ext-proxy-status-updated';

export interface ExtProxySecretsPatch {
  siteUrl?: string;
  wpUsername?: string;
  wpAppPassword?: string;
  telegramBotToken?: string;
  clearTelegramBotToken?: boolean;
}

export interface ExtProxyServerStatus {
  ok: boolean;
  hasWpCredentials: boolean;
  hasTelegramBotToken: boolean;
  telegramSource?: 'encrypted_db' | 'env' | 'none';
}

export function getCachedExtProxyStatus(): ExtProxyServerStatus | null {
  return cachedExtProxyStatus;
}

export function setCachedExtProxyStatus(status: ExtProxyServerStatus | null): void {
  cachedExtProxyStatus = status;
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new Event(EXT_PROXY_STATUS_UPDATED_EVENT));
    } catch {
      // ignore
    }
  }
}

export function resetCachedExtProxyStatusForTests(): void {
  cachedExtProxyStatus = null;
  inflightStatusPromise = null;
  bootstrappedThisSession = false;
}

export function isServerExtProxyPreferred(): boolean {
  const raw = String(
    (import.meta.env as Record<string, string | undefined>).VITE_USE_EXT_PROXY ?? '',
  )
    .trim()
    .toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'no') {
    return false;
  }
  if (raw === '1' || raw === 'true' || raw === 'yes') {
    return true;
  }
  return Boolean(supabaseConfig.isConfigured);
}

/**
 * Возвращает заголовки авторизации сотрудника CRM (`Authorization: Bearer <jwt>`, `apikey`)
 * СТРОГО для внутренних относительных прокси-маршрутов `/ext/*` на домене CRM.
 */
export async function getExtProxyAuthHeaders(): Promise<Record<string, string>> {
  if (!supabaseConfig.isConfigured) {
    return {};
  }
  try {
    const { data } = await supabase.auth.getSession();
    const accessToken = data?.session?.access_token;
    if (!accessToken) return {};
    return {
      Authorization: `Bearer ${accessToken}`,
      ...(supabaseConfig.anonKey ? { apikey: supabaseConfig.anonKey } : {}),
    };
  } catch {
    return {};
  }
}

function parseServerStatusPayload(data: unknown): ExtProxyServerStatus | null {
  if (!data || typeof data !== 'object') return null;
  const rec = data as Record<string, unknown>;
  const srcRaw = rec.telegramSource;
  const telegramSource: 'encrypted_db' | 'env' | 'none' | undefined =
    srcRaw === 'encrypted_db' || srcRaw === 'env' || srcRaw === 'none' ? srcRaw : undefined;
  return {
    ok: Boolean(rec.ok),
    hasWpCredentials: Boolean(rec.hasWpCredentials),
    hasTelegramBotToken: Boolean(rec.hasTelegramBotToken),
    ...(telegramSource ? { telegramSource } : {}),
  };
}

/**
 * Детерминированно сохраняет интеграционные секреты в зашифрованное серверное хранилище
 * `settings.site_fields._ext_proxy_encrypted_creds` (AES-256-GCM) с ожиданием завершения записи.
 * Используется перед немедленным тестом бота или публикацией в канал, исключая гонку 20мс таймера.
 */
export async function saveExtProxySecretsAsync(
  patch: ExtProxySecretsPatch,
): Promise<ExtProxyServerStatus | null> {
  if (!supabaseConfig.isConfigured || isClientSecretAccessBlocked()) {
    return null;
  }
  const hasAnyValue = Boolean(
    patch.siteUrl?.trim() ||
      patch.wpUsername?.trim() ||
      patch.wpAppPassword?.trim() ||
      patch.telegramBotToken?.trim() ||
      patch.clearTelegramBotToken === true,
  );
  if (!hasAnyValue) return null;

  try {
    const { data, error } = await supabase.functions.invoke('site-sync', {
      body: {
        action: 'ext_save_proxy_secrets',
        ...patch,
      },
    });
    if (error) return null;
    const parsed = parseServerStatusPayload(data);
    if (parsed) {
      setCachedExtProxyStatus(parsed);
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Проверяет наличие зашифрованных серверных ключей прокси (`/ext/telegram`, `/ext/wp-media`)
 * без раскрытия самих секретов (доступно для всех авторизованных сотрудников CRM).
 */
export async function fetchExtProxyStatusAsync(): Promise<ExtProxyServerStatus | null> {
  if (!supabaseConfig.isConfigured) {
    return null;
  }
  if (inflightStatusPromise) {
    return inflightStatusPromise;
  }
  inflightStatusPromise = (async () => {
    try {
      const { data, error } = await supabase.functions.invoke('site-sync', {
        body: {
          action: 'ext_get_proxy_status',
        },
      });
      if (error) return null;
      const parsed = parseServerStatusPayload(data);
      if (parsed) {
        setCachedExtProxyStatus(parsed);
      }
      return parsed;
    } catch {
      return null;
    } finally {
      inflightStatusPromise = null;
    }
  })();

  return inflightStatusPromise;
}

export function syncExtProxySecretsToServer(patch: ExtProxySecretsPatch): void {
  if (!supabaseConfig.isConfigured || isClientSecretAccessBlocked()) {
    return;
  }
  const hasAnyValue = Boolean(
    patch.siteUrl?.trim() ||
      patch.wpUsername?.trim() ||
      patch.wpAppPassword?.trim() ||
      patch.telegramBotToken?.trim() ||
      patch.clearTelegramBotToken === true,
  );
  if (!hasAnyValue) return;

  globalThis.setTimeout(() => {
    void saveExtProxySecretsAsync(patch);
  }, 20);
}

/**
 * Однократно за сессию переносит уже сохранённые в браузере владельца ключи WP Media / Telegram
 * в зашифрованное серверное хранилище `settings.site_fields`, чтобы прокси `/ext/*` сразу заработал
 * у всех продавцов без повторного ввода паролей вручную.
 */
export function bootstrapOwnerExtProxySecretsOnce(patch: {
  siteUrl?: string;
  wpUsername?: string;
  wpAppPassword?: string;
  telegramBotToken?: string;
}): void {
  if (bootstrappedThisSession || !supabaseConfig.isConfigured || isClientSecretAccessBlocked()) {
    return;
  }
  const hasSecret = Boolean(
    (patch.wpUsername?.trim() && patch.wpAppPassword?.trim()) ||
      patch.telegramBotToken?.trim(),
  );
  if (!hasSecret) return;
  bootstrappedThisSession = true;
  syncExtProxySecretsToServer(patch);
}
