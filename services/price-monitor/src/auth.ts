import * as crypto from 'node:crypto';
import * as http from 'node:http';

export type PriceMonitorProtectedAction = 'refresh' | 'sources';

export interface PriceMonitorAuthDecision {
  allowed: boolean;
  statusCode: 200 | 401 | 403 | 503;
  error?: string;
  role?: string;
}

export type PriceMonitorAuthVerifier = (
  req: http.IncomingMessage,
  action: PriceMonitorProtectedAction,
) => Promise<PriceMonitorAuthDecision>;

const SOURCES_ADMIN_ROLES = new Set(['owner', 'admin', 'superadmin', 'manager']);
const REFRESH_ALLOWED_ROLES = new Set([
  'owner',
  'admin',
  'superadmin',
  'manager',
  'storekeeper',
]);

interface CachedAuthEntry {
  role: string;
  expiresAt: number;
}

const JWT_CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 128;

export function safeTimingEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractBearerToken(headerValue: string | string[] | undefined): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw) return '';
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match ? match[1].trim() : '';
}

function extractHeaderString(headerValue: string | string[] | undefined): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function createSupabaseStaffAuthVerifier(options?: {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  adminToken?: string;
  fetcher?: typeof fetch;
}): PriceMonitorAuthVerifier {
  const supabaseUrl = String(
    options?.supabaseUrl ?? process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? '',
  )
    .trim()
    .replace(/\/+$/, '');
  const supabaseAnonKey = String(
    options?.supabaseAnonKey ??
      process.env.SUPABASE_ANON_KEY ??
      process.env.VITE_SUPABASE_ANON_KEY ??
      '',
  ).trim();
  const adminToken = String(
    options?.adminToken ?? process.env.PRICE_MONITOR_ADMIN_TOKEN ?? '',
  ).trim();
  const fetcher = options?.fetcher ?? fetch;
  const tokenCache = new Map<string, CachedAuthEntry>();

  const checkRoleForAction = (
    role: string,
    action: PriceMonitorProtectedAction,
  ): PriceMonitorAuthDecision => {
    const allowedSet = action === 'sources' ? SOURCES_ADMIN_ROLES : REFRESH_ALLOWED_ROLES;
    if (!allowedSet.has(role)) {
      return {
        allowed: false,
        statusCode: 403,
        error:
          action === 'sources'
            ? 'Изменение источников доступно только владельцу или управляющему'
            : 'Недостаточно прав для запуска обновления цен',
      };
    }
    return { allowed: true, statusCode: 200, role };
  };

  return async (
    req: http.IncomingMessage,
    action: PriceMonitorProtectedAction,
  ): Promise<PriceMonitorAuthDecision> => {
    const headerToken =
      extractHeaderString(req.headers['x-price-monitor-token']) ||
      extractHeaderString(req.headers['x-cron-token']);
    const bearerToken = extractBearerToken(req.headers.authorization);

    // 1. Проверка сервисного ключа PRICE_MONITOR_ADMIN_TOKEN (для cron / системных скриптов)
    if (adminToken) {
      if (
        (headerToken && safeTimingEqual(headerToken, adminToken)) ||
        (bearerToken && safeTimingEqual(bearerToken, adminToken))
      ) {
        return { allowed: true, statusCode: 200, role: 'cron' };
      }
    }

    // 2. Проверка пользовательского JWT сотрудника CRM через Supabase GoTrue + таблицу staff
    if (!bearerToken) {
      return {
        allowed: false,
        statusCode: 401,
        error: 'Требуется авторизация сотрудника CRM',
      };
    }

    if (!supabaseUrl || !supabaseAnonKey) {
      return {
        allowed: false,
        statusCode: 503,
        error: 'Проверка авторизации сервиса мониторинга не настроена (SUPABASE_URL)',
      };
    }

    const tokenHash = crypto.createHash('sha256').update(bearerToken).digest('hex');
    const now = Date.now();
    const cached = tokenCache.get(tokenHash);
    if (cached && cached.expiresAt > now) {
      return checkRoleForAction(cached.role, action);
    }

    try {
      const userRes = await fetcher(`${supabaseUrl}/auth/v1/user`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          apikey: supabaseAnonKey,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5_000),
      });

      if (!userRes.ok) {
        tokenCache.delete(tokenHash);
        return {
          allowed: false,
          statusCode: 401,
          error: 'Сессия недействительна или истекла',
        };
      }

      const userJson = (await userRes.json()) as { id?: string };
      const userId = String(userJson?.id ?? '').trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
        return {
          allowed: false,
          statusCode: 401,
          error: 'Некорректный профиль пользователя',
        };
      }

      const staffRes = await fetcher(
        `${supabaseUrl}/rest/v1/staff?select=role,is_active&id=eq.${encodeURIComponent(userId)}&limit=1`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            apikey: supabaseAnonKey,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(5_000),
        },
      );

      if (!staffRes.ok) {
        return {
          allowed: false,
          statusCode: 403,
          error: 'Не удалось проверить права сотрудника',
        };
      }

      const staffRows = (await staffRes.json()) as Array<{
        role?: string | null;
        is_active?: boolean | null;
      }>;
      const staff = Array.isArray(staffRows) ? staffRows[0] : undefined;
      if (!staff || staff.is_active === false) {
        return {
          allowed: false,
          statusCode: 403,
          error: 'Учётная запись сотрудника не активна',
        };
      }

      const normRole = String(staff.role ?? '').trim().toLowerCase();
      if (!normRole) {
        return {
          allowed: false,
          statusCode: 403,
          error: 'Роль сотрудника не назначена',
        };
      }

      if (tokenCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = tokenCache.keys().next().value;
        if (oldestKey) tokenCache.delete(oldestKey);
      }
      tokenCache.set(tokenHash, {
        role: normRole,
        expiresAt: now + JWT_CACHE_TTL_MS,
      });

      return checkRoleForAction(normRole, action);
    } catch {
      return {
        allowed: false,
        statusCode: 503,
        error: 'Сервис авторизации временно недоступен',
      };
    }
  };
}
