import { supabase, supabaseConfig } from '../api/client';
import { isClientSecretAccessBlocked } from './clientSecretHygiene';

let bootstrappedThisSession = false;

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

export function syncExtProxySecretsToServer(patch: {
  siteUrl?: string;
  wpUsername?: string;
  wpAppPassword?: string;
  telegramBotToken?: string;
}): void {
  if (!supabaseConfig.isConfigured || isClientSecretAccessBlocked()) {
    return;
  }
  const hasAnyValue = Boolean(
    patch.siteUrl?.trim() ||
      patch.wpUsername?.trim() ||
      patch.wpAppPassword?.trim() ||
      patch.telegramBotToken?.trim(),
  );
  if (!hasAnyValue) return;

  globalThis.setTimeout(() => {
    void supabase.functions
      .invoke('site-sync', {
        body: {
          action: 'ext_save_proxy_secrets',
          ...patch,
        },
      })
      .catch(() => {
        // Не блокируем интерфейс при фоновой синхронизации
      });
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
