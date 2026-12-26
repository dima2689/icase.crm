import type { StaffProfile } from '../api/types';
import { checkPermissionForStaff } from '../auth/permissions';
import { OFFLINE_OUTBOX_STORAGE_KEY } from '../services/offlineOutbox';
import { idbDel } from './offlineCache';

const WP_MEDIA_KEY = 'crm_wp_media_config_v1';
const TELEGRAM_ALERTS_KEY = 'crm_telegram_alerts_config';
const MARKETING_EXPORT_KEY = 'crm_marketing_export_config_v1';
const SBP_SETTINGS_KEY = 'crm_sbp_settings_v1';

const RAW_SECRET_VALUE_RE =
  /\b(?:ck|cs)_[a-f0-9]{16,}\b|\b\d{7,12}:[A-Za-z0-9_-]{25,}\b/i;

const STANDALONE_SECRET_KEY_RE =
  /(?:woo.*(?:secret|consumer|key)|wc_consumer_(?:key|secret)|wp_app_password|telegram.*bot.*token)/i;

let secretReadRestricted = false;

/**
 * Показывает, заблокировано ли чтение клиентских интеграционных секретов для текущей активной роли (`!canManageSettings`).
 */
export function isClientSecretAccessBlocked(): boolean {
  return secretReadRestricted;
}

export function setClientSecretAccessBlocked(blocked: boolean): void {
  secretReadRestricted = blocked;
}

function scrubJsonFieldsInLocalStorage(
  storageKey: string,
  secretFields: readonly string[],
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      if (RAW_SECRET_VALUE_RE.test(raw)) {
        window.localStorage.removeItem(storageKey);
        return true;
      }
      return false;
    }

    const rec = { ...(parsed as Record<string, unknown>) };
    let modified = false;
    for (const field of secretFields) {
      if (typeof rec[field] === 'string' && rec[field] !== '') {
        rec[field] = '';
        modified = true;
      }
    }
    if (modified) {
      window.localStorage.setItem(storageKey, JSON.stringify(rec));
    }
    return modified;
  } catch {
    return false;
  }
}

/**
 * Очищает из `localStorage` чувствительные интеграционные токены:
 * - ключи WooCommerce (`ck_...` / `cs_...`),
 * - пароль приложения WordPress Media (`wpAppPassword`),
 * - токены Telegram-ботов (`botToken`, `customBotToken`),
 * - секретные ключи мерчанта СБП (`apiKey`, `secretKey`, `merchantToken`).
 * НИКОГДА не затрагивает `crm_offline_outbox_v1`.
 */
export function purgeIntegrationSecretsFromLocalStorage(): number {
  if (typeof window === 'undefined') return 0;
  let cleanedCount = 0;

  if (
    scrubJsonFieldsInLocalStorage(WP_MEDIA_KEY, [
      'wpAppPassword',
      'wcConsumerKey',
      'wcConsumerSecret',
    ])
  ) {
    cleanedCount += 1;
  }

  if (scrubJsonFieldsInLocalStorage(TELEGRAM_ALERTS_KEY, ['botToken'])) {
    cleanedCount += 1;
  }

  if (scrubJsonFieldsInLocalStorage(MARKETING_EXPORT_KEY, ['customBotToken'])) {
    cleanedCount += 1;
  }

  if (
    scrubJsonFieldsInLocalStorage(SBP_SETTINGS_KEY, [
      'apiKey',
      'secretKey',
      'merchantToken',
    ])
  ) {
    cleanedCount += 1;
  }

  // Дополнительный проход по произвольным/устаревшим ключам localStorage на наличие сырых ck_/cs_ или токенов ботов
  try {
    const keysToInspect: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k !== OFFLINE_OUTBOX_STORAGE_KEY) {
        keysToInspect.push(k);
      }
    }

    for (const key of keysToInspect) {
      if (/^sb-.*-auth-token$/i.test(key)) continue;

      if (STANDALONE_SECRET_KEY_RE.test(key)) {
        window.localStorage.removeItem(key);
        cleanedCount += 1;
        continue;
      }

      const val = window.localStorage.getItem(key);
      if (!val || !RAW_SECRET_VALUE_RE.test(val)) continue;

      // Если это JSON-объект — вычищаем строковые поля с секретными паттернами, иначе удаляем ключ
      try {
        const parsed = JSON.parse(val) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const obj = { ...(parsed as Record<string, unknown>) };
          let touched = false;
          for (const [prop, propVal] of Object.entries(obj)) {
            if (typeof propVal === 'string' && RAW_SECRET_VALUE_RE.test(propVal)) {
              obj[prop] = '';
              touched = true;
            }
          }
          if (touched) {
            window.localStorage.setItem(key, JSON.stringify(obj));
            cleanedCount += 1;
          }
        } else {
          window.localStorage.removeItem(key);
          cleanedCount += 1;
        }
      } catch {
        window.localStorage.removeItem(key);
        cleanedCount += 1;
      }
    }
  } catch {
    // ignore storage enumeration errors
  }

  return cleanedCount;
}

/**
 * Применяет политику клиентской гигиены секретов для активного профиля сотрудника:
 * - если `!canManageSettings` (роль `seller`, `master`, `storekeeper` без доступа к настройкам) —
 *   блокирует чтение секретов в рантайме и физически вычищает токены из `localStorage` (защита от `F12`);
 * - если `canManageSettings` (`owner` / `admin`) — снимает блокировку чтения.
 */
export function enforceClientSecretHygieneForStaff(
  staff: StaffProfile | null,
): { blocked: boolean; purgedCount: number } {
  if (!staff) {
    return { blocked: secretReadRestricted, purgedCount: 0 };
  }
  const canManageSettings = checkPermissionForStaff(staff, 'canManageSettings');
  return enforceClientSecretHygiene(canManageSettings);
}

export function enforceClientSecretHygiene(
  canManageSettings: boolean,
): { blocked: boolean; purgedCount: number } {
  if (!canManageSettings) {
    secretReadRestricted = true;
    const purgedCount = purgeIntegrationSecretsFromLocalStorage();
    return { blocked: true, purgedCount };
  }
  secretReadRestricted = false;
  return { blocked: false, purgedCount: 0 };
}

/**
 * Безопасная очистка авторизационных данных и чувствительных кэшей при выходе из аккаунта (`logout`),
 * гарантированно СОХРАНЯЮЩАЯ неотправленные элементы `offlineOutbox` (`crm_offline_outbox_v1`).
 */
export async function performSafeLogoutCleanup(): Promise<void> {
  secretReadRestricted = false;
  if (typeof window !== 'undefined') {
    let preservedOutbox: string | null = null;
    try {
      preservedOutbox = window.localStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY);
    } catch {
      preservedOutbox = null;
    }

    purgeIntegrationSecretsFromLocalStorage();

    // Очищаем сессионные фильтры, авторизационные токены Supabase и кэши с закупочными ценами
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (!k || k === OFFLINE_OUTBOX_STORAGE_KEY) continue;
        if (/^sb-.*-auth-token/i.test(k) || k === 'supabase.auth.token') {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
      }

      if (preservedOutbox !== null) {
        window.localStorage.setItem(OFFLINE_OUTBOX_STORAGE_KEY, preservedOutbox);
      }
    } catch {
      // ignore
    }

    try {
      window.sessionStorage.clear();
    } catch {
      // ignore
    }
  }

  await Promise.allSettled([
    idbDel('tanstack_readonly_snapshot_v1'),
    idbDel('offline_cache_stats_v1'),
  ]);
}
