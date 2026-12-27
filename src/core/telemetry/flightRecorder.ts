/**
 * «Чёрный ящик» ошибок интерфейса (`Flight Recorder`):
 * - перехватывает глобальные `window.onerror`, `unhandledrejection` и срабатывания `ZoneErrorBoundary`;
 * - ведёт кольцевой буфер последних 30 инцидентов в версионированном слоте `createStorageSlot`;
 * - фиксирует время, версию/коммит (`ICASE_CONFIG.version` / `__APP_VERSION__`), текущий URL,
 *   каноническую роль пользователя и очищенный stack trace;
 * - гарантированно вырезает любые JWT, Bearer-токены, пароли, ключи API, Telegram Bot Token и секреты URL;
 * - формирует единый диагностический отчёт для копирования в 1 клик или отправки в Telegram владельца.
 */

import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import {
  getExtProxyAuthHeaders,
  isServerExtProxyPreferred,
} from '../../utils/extProxyAuth';
import { generateUuid } from '../../utils/format';
import {
  getActiveFeatureFlagOverrides,
  isFeatureEnabled,
} from '../flags/featureFlags';
import { createStorageSlot } from '../storage/createStorageSlot';

export const FLIGHT_RECORDER_STORAGE_KEY = 'crm_flight_recorder_v1';
export const MAX_FLIGHT_RECORDER_INCIDENTS = 30;

const TELEGRAM_ALERTS_RAW_KEY = 'crm_telegram_alerts_config';
const MARKETING_CONFIG_RAW_KEY = 'crm_marketing_export_config';
const EXT_TELEGRAM_PROXY_BASE = '/ext/telegram';

export type FlightIncidentSource =
  | 'window.onerror'
  | 'unhandledrejection'
  | 'zone_error_boundary';

const FlightRecorderIncidentSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().min(1),
  appVersion: z.string().min(1),
  source: z.enum(['window.onerror', 'unhandledrejection', 'zone_error_boundary']),
  sectionTitle: z.string().optional(),
  url: z.string(),
  userRole: z.string(),
  message: z.string(),
  stack: z.string(),
  componentStack: z.string().optional(),
});

export type FlightRecorderIncident = z.infer<typeof FlightRecorderIncidentSchema>;

const FlightRecorderListSchema = z.array(FlightRecorderIncidentSchema);

const flightRecorderSlot = createStorageSlot<FlightRecorderIncident[]>({
  key: FLIGHT_RECORDER_STORAGE_KEY,
  version: 1,
  schema: FlightRecorderListSchema,
  fallback: [],
  migrate: (oldData) => {
    if (!Array.isArray(oldData)) return [];
    const valid: FlightRecorderIncident[] = [];
    for (const item of oldData) {
      const parsed = FlightRecorderIncidentSchema.safeParse(item);
      if (parsed.success) {
        valid.push(parsed.data);
      }
    }
    return valid.slice(-MAX_FLIGHT_RECORDER_INCIDENTS);
  },
});

const SENSITIVE_QUERY_PARAM_RE =
  /^(?:token|access_token|refresh_token|id_token|apikey|api_key|key|secret|password|pass|pwd|auth|authorization|bot_token|code|jwt|session|supabase_key)$/i;

/**
 * Очищает строку сообщения или stack trace от любых секретов, JWT, Telegram Bot Token, ключей WooCommerce и паролей.
 */
export function redactDiagnosticSecrets(rawInput: unknown, maxLength = 3500): string {
  if (rawInput === null || rawInput === undefined) return '';
  let text = typeof rawInput === 'string' ? rawInput : String(rawInput);

  // 1. JWT-токены (eyJ...)
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g,
    '[REDACTED_JWT]',
  );

  // 2. HTTP Authorization: Bearer <token> / Basic <credentials>
  text = text.replace(
    /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    '$1 [REDACTED_TOKEN]',
  );

  // 3. Telegram Bot API URL и токены вида 123456789:AAH...
  text = text.replace(
    /https?:\/\/api\.telegram\.org\/bot[^/\s"'`]+/gi,
    'https://api.telegram.org/bot[REDACTED_BOT_TOKEN]',
  );
  text = text.replace(/\b\d{6,12}:[A-Za-z0-9_-]{24,}\b/g, '[REDACTED_BOT_TOKEN]');

  // 4. Ключи WooCommerce (ck_... / cs_...) и Supabase sb_secret_...
  text = text.replace(/\b(?:ck|cs)_[A-Za-z0-9]{16,}\b/g, '[REDACTED_WC_KEY]');
  text = text.replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_SB_KEY]');

  // 5. Пары ключ=значение / JSON-поля с чувствительными именами
  text = text.replace(
    /((?:["']?(?:password|passwd|pwd|secret|secret_key|api_key|apikey|bot_token|botToken|customBotToken|access_token|refresh_token|supabaseKey|anon_key|service_role|authorization|consumer_secret|consumer_key)["']?)\s*[:=]\s*)(?:["'][^"']*["']|[^\s,&;}"']+)/gi,
    '$1"[REDACTED]"',
  );

  if (text.length > maxLength) {
    return `${text.slice(0, maxLength)}… [truncated]`;
  }
  return text;
}

/**
 * Очищает URL от чувствительных query/hash-параметров и встроенных учётных данных `user:pass@host`.
 */
export function sanitizeDiagnosticUrl(rawUrl?: string | null): string {
  const candidate =
    rawUrl ?? (typeof window !== 'undefined' ? window.location.href : '/');
  if (!candidate) return '/';

  try {
    const base =
      typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
        ? window.location.origin
        : 'https://crm.local';
    const parsed = new URL(candidate, base);
    parsed.username = '';
    parsed.password = '';

    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_PARAM_RE.test(key)) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }

    if (parsed.hash && parsed.hash.includes('=')) {
      const [hashPath, hashQuery = ''] = parsed.hash.split('?');
      if (hashQuery) {
        const hp = new URLSearchParams(hashQuery);
        for (const key of Array.from(hp.keys())) {
          if (SENSITIVE_QUERY_PARAM_RE.test(key)) {
            hp.set(key, '[REDACTED]');
          }
        }
        const qs = hp.toString();
        parsed.hash = qs ? `${hashPath}?${qs}` : hashPath;
      } else if (/(?:access_token|refresh_token|token|password|apikey)=/i.test(parsed.hash)) {
        parsed.hash = '#[REDACTED_AUTH_FRAGMENT]';
      }
    }

    return redactDiagnosticSecrets(`${parsed.pathname}${parsed.search}${parsed.hash}`, 500);
  } catch {
    return redactDiagnosticSecrets(candidate, 500);
  }
}

export function resolveCurrentAppVersion(): string {
  if (typeof window !== 'undefined' && window.ICASE_CONFIG?.version) {
    const runtimeVer = String(window.ICASE_CONFIG.version).trim();
    if (runtimeVer) return runtimeVer;
  }
  if (typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__) {
    return String(__APP_VERSION__);
  }
  return '4.0.0';
}

let activeUserRole = 'anonymous';
let globalHandlersInstalled = false;
let cachedIncidentsJson = '';
let cachedIncidentsSnapshot: FlightRecorderIncident[] = [];
const incidentListeners = new Set<() => void>();
let slotWatcherBound = false;

function ensureIncidentSlotSubscription(): void {
  if (slotWatcherBound) return;
  slotWatcherBound = true;
  flightRecorderSlot.subscribe(() => {
    for (const listener of incidentListeners) {
      listener();
    }
  });
}

function notifyIncidentListeners(): void {
  for (const listener of incidentListeners) {
    listener();
  }
}

function readStableIncidentsSnapshot(): FlightRecorderIncident[] {
  const list = flightRecorderSlot.read();
  const nextJson = JSON.stringify(list);
  if (nextJson !== cachedIncidentsJson) {
    cachedIncidentsJson = nextJson;
    cachedIncidentsSnapshot = list;
  }
  return cachedIncidentsSnapshot;
}

export function subscribeFlightRecorder(listener: () => void): () => void {
  ensureIncidentSlotSubscription();
  incidentListeners.add(listener);
  return () => {
    incidentListeners.delete(listener);
  };
}

export function setFlightRecorderUserRole(role: string | null | undefined): void {
  const clean = String(role ?? '').trim().toLowerCase();
  activeUserRole = clean || 'anonymous';
}

export function getFlightRecorderUserRole(): string {
  return activeUserRole;
}

export function getFlightRecorderIncidents(): FlightRecorderIncident[] {
  return readStableIncidentsSnapshot();
}

export function clearFlightRecorderIncidents(): void {
  flightRecorderSlot.write([]);
  readStableIncidentsSnapshot();
  notifyIncidentListeners();
}

export interface RecordFlightIncidentInput {
  source: FlightIncidentSource;
  error?: unknown;
  message?: string;
  stack?: string;
  componentStack?: string;
  sectionTitle?: string;
  url?: string;
  userRole?: string;
}

function extractErrorDetails(error: unknown, fallbackMsg?: string, fallbackStack?: string) {
  let msg = fallbackMsg ?? '';
  let stack = fallbackStack ?? '';

  if (error instanceof Error) {
    if (!msg) msg = error.message || error.name;
    if (!stack && error.stack) stack = error.stack;
  } else if (typeof error === 'string') {
    if (!msg) msg = error;
  } else if (error && typeof error === 'object') {
    const rec = error as { message?: unknown; stack?: unknown; reason?: unknown };
    if (!msg && typeof rec.message === 'string') msg = rec.message;
    if (!stack && typeof rec.stack === 'string') stack = rec.stack;
    if (!msg) {
      try {
        msg = JSON.stringify(error);
      } catch {
        msg = 'Unknown non-serializable error';
      }
    }
  }

  return {
    message: redactDiagnosticSecrets(msg || 'Неизвестная ошибка выполнения', 1000),
    stack: redactDiagnosticSecrets(stack || '', 3500),
  };
}

/**
 * Записывает инцидент в кольцевой буфер Чёрного ящика (до 30 последних записей).
 */
export function recordFlightIncident(
  input: RecordFlightIncidentInput,
): FlightRecorderIncident | null {
  if (
    input.source !== 'zone_error_boundary' &&
    !isFeatureEnabled('enableExtendedFlightRecorder')
  ) {
    return null;
  }

  const { message, stack } = extractErrorDetails(input.error, input.message, input.stack);
  const componentStack = input.componentStack
    ? redactDiagnosticSecrets(input.componentStack, 2000)
    : undefined;
  const sectionTitle = input.sectionTitle
    ? redactDiagnosticSecrets(input.sectionTitle, 160)
    : undefined;

  const incident: FlightRecorderIncident = {
    id: generateUuid(),
    timestamp: new Date().toISOString(),
    appVersion: resolveCurrentAppVersion(),
    source: input.source,
    ...(sectionTitle ? { sectionTitle } : {}),
    url: sanitizeDiagnosticUrl(input.url),
    userRole: redactDiagnosticSecrets(input.userRole || activeUserRole, 40) || 'anonymous',
    message,
    stack,
    ...(componentStack ? { componentStack } : {}),
  };

  const current = flightRecorderSlot.read();
  const last = current[current.length - 1];
  // Дедупликация лавинообразных одинаковых ошибок в течение 1.5 сек
  if (
    last &&
    last.source === incident.source &&
    last.message === incident.message &&
    last.url === incident.url &&
    Math.abs(Date.parse(incident.timestamp) - Date.parse(last.timestamp)) < 1500
  ) {
    return last;
  }

  const next = [...current, incident].slice(-MAX_FLIGHT_RECORDER_INCIDENTS);
  flightRecorderSlot.write(next);
  readStableIncidentsSnapshot();
  notifyIncidentListeners();
  return incident;
}

export function recordZoneErrorIncident(params: {
  sectionTitle?: string;
  error: unknown;
  componentStack?: string;
}): FlightRecorderIncident | null {
  return recordFlightIncident({
    source: 'zone_error_boundary',
    sectionTitle: params.sectionTitle,
    error: params.error,
    componentStack: params.componentStack,
  });
}

/**
 * Устанавливает глобальные слушатели `window.onerror` и `unhandledrejection` (идемпотентно).
 */
export function installFlightRecorderGlobalHandlers(): () => void {
  if (typeof window === 'undefined' || globalHandlersInstalled) {
    return () => undefined;
  }
  globalHandlersInstalled = true;

  const onWindowError = (event: ErrorEvent) => {
    const msg = String(event.message ?? '');
    if (/ResizeObserver loop/i.test(msg)) return;
    recordFlightIncident({
      source: 'window.onerror',
      error: event.error,
      message: msg || 'Uncaught window error',
      stack:
        event.error instanceof Error && event.error.stack
          ? event.error.stack
          : event.filename
            ? `${event.filename}:${event.lineno ?? 0}:${event.colno ?? 0}`
            : '',
    });
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    recordFlightIncident({
      source: 'unhandledrejection',
      error: event.reason,
    });
  };

  window.addEventListener('error', onWindowError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);

  return () => {
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    globalHandlersInstalled = false;
  };
}

export function useFlightRecorderIncidents(): FlightRecorderIncident[] {
  return useSyncExternalStore(
    subscribeFlightRecorder,
    readStableIncidentsSnapshot,
    () => [],
  );
}

export interface BuildDiagnosticReportOptions {
  sectionTitle?: string;
  currentErrorMessage?: string;
  currentErrorStack?: string;
  currentComponentStack?: string;
  maxIncidents?: number;
}

/**
 * Формирует очищенный от секретов текстовый диагностический отчёт Чёрного ящика.
 */
export function buildDiagnosticReportText(options?: BuildDiagnosticReportOptions): string {
  const version = resolveCurrentAppVersion();
  const nowIso = new Date().toISOString();
  const safeUrl = sanitizeDiagnosticUrl();
  const role = activeUserRole || 'anonymous';
  const flagOverrides = getActiveFeatureFlagOverrides();
  const incidents = flightRecorderSlot
    .read()
    .slice(-(options?.maxIncidents ?? MAX_FLIGHT_RECORDER_INCIDENTS))
    .reverse();

  const lines: string[] = [
    '=== ДИАГНОСТИЧЕСКИЙ ОТЧЁТ iCase CRM (FLIGHT RECORDER) ===',
    `Версия сборки: ${version}`,
    `Время отчёта: ${nowIso}`,
    `Текущий URL: ${safeUrl}`,
    `Роль сотрудника: ${role}`,
    `Сеть браузера: ${typeof navigator !== 'undefined' ? (navigator.onLine ? 'online' : 'offline') : 'unknown'}`,
    `Переопределённые флаги: ${Object.keys(flagOverrides).length > 0 ? JSON.stringify(flagOverrides) : 'нет (стандартные)'}`,
  ];

  if (options?.sectionTitle || options?.currentErrorMessage) {
    lines.push(
      '',
      '--- АКТИВНЫЙ СБОЙ ЭКРАНА ---',
      `Раздел: ${redactDiagnosticSecrets(options.sectionTitle || 'iCase CRM', 160)}`,
      `Ошибка: ${redactDiagnosticSecrets(options.currentErrorMessage || '—', 1000)}`,
    );
    if (options.currentErrorStack) {
      lines.push('Stack:', redactDiagnosticSecrets(options.currentErrorStack.trim(), 3000));
    }
    if (options.currentComponentStack) {
      lines.push(
        'Component stack:',
        redactDiagnosticSecrets(options.currentComponentStack.trim(), 2000),
      );
    }
  }

  lines.push('', `--- ЖУРНАЛ ЧЁРНОГО ЯЩИКА (${incidents.length} из ${MAX_FLIGHT_RECORDER_INCIDENTS}) ---`);
  if (incidents.length === 0) {
    lines.push('Зафиксированных инцидентов нет.');
  } else {
    incidents.forEach((inc, idx) => {
      lines.push(
        `[${idx + 1}] ${inc.timestamp} | ${inc.source} | role=${inc.userRole} | ver=${inc.appVersion}`,
        `    URL: ${inc.url}${inc.sectionTitle ? ` | Раздел: ${inc.sectionTitle}` : ''}`,
        `    Сообщение: ${inc.message}`,
      );
      if (inc.stack) {
        lines.push(`    Stack: ${inc.stack.split('\n').slice(0, 8).join('\n           ')}`);
      }
    });
  }

  return lines.join('\n');
}

export async function copyDiagnosticReportToClipboard(reportText?: string): Promise<boolean> {
  const payload = reportText ?? buildDiagnosticReportText();
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(payload);
      return true;
    } catch {
      // Fallback на скрытый textarea
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = payload;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

interface StoredTelegramConfigLite {
  botToken?: string;
  chatId?: string;
  hasServerBotToken?: boolean;
}

interface StoredMarketingConfigLite {
  customBotToken?: string;
}

function readLocalJsonLite<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function parseValidTelegramChatIds(rawChatIds: string | undefined): string[] {
  if (!rawChatIds) return [];
  return rawChatIds
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter((token) => /^-?\d{5,20}$/.test(token) || /^@[A-Za-z0-9_]{5,}$/.test(token));
}

function escapeHtmlLite(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isOwnerTelegramDiagnosticsConfigured(): boolean {
  if (!isFeatureEnabled('enableTelegramAutoCloudBackup')) return false;
  const tg = readLocalJsonLite<StoredTelegramConfigLite>(TELEGRAM_ALERTS_RAW_KEY);
  const validIds = parseValidTelegramChatIds(tg?.chatId);
  if (validIds.length === 0) return false;
  const marketing = readLocalJsonLite<StoredMarketingConfigLite>(MARKETING_CONFIG_RAW_KEY);
  const hasDirectToken = Boolean(
    String(tg?.botToken ?? '').trim() || String(marketing?.customBotToken ?? '').trim(),
  );
  return Boolean(hasDirectToken || tg?.hasServerBotToken || isServerExtProxyPreferred());
}

export interface SendDiagnosticReportResult {
  ok: boolean;
  sentCount: number;
  error?: string;
}

/**
 * Отправляет диагностический отчёт Чёрного ящика владельцу в Telegram (`sendDocument` `.txt` файл,
 * чтобы длинные stack trace никогда не обрезались лимитом 4096 символов `sendMessage`).
 */
export async function sendDiagnosticReportToOwnerTelegram(options?: {
  reportText?: string;
  sectionTitle?: string;
  fetcher?: typeof fetch;
}): Promise<SendDiagnosticReportResult> {
  if (!isFeatureEnabled('enableTelegramAutoCloudBackup')) {
    return {
      ok: false,
      sentCount: 0,
      error: 'Отправка в Telegram отключена флагом функции в разделе «Флаги и диагностика».',
    };
  }

  const fetcher = options?.fetcher ?? globalThis.fetch;
  const tg = readLocalJsonLite<StoredTelegramConfigLite>(TELEGRAM_ALERTS_RAW_KEY);
  const marketing = readLocalJsonLite<StoredMarketingConfigLite>(MARKETING_CONFIG_RAW_KEY);
  const validIds = parseValidTelegramChatIds(tg?.chatId);

  if (validIds.length === 0) {
    return {
      ok: false,
      sentCount: 0,
      error: 'Не указан Chat ID владельца в разделе «Настройки → Telegram».',
    };
  }

  const token = String(tg?.botToken ?? '').trim() || String(marketing?.customBotToken ?? '').trim();
  const preferProxy = isServerExtProxyPreferred();
  const directBase = token ? `https://api.telegram.org/bot${token}` : '';
  const baseCandidates =
    preferProxy || !directBase
      ? [EXT_TELEGRAM_PROXY_BASE, ...(directBase ? [directBase] : [])]
      : [directBase, EXT_TELEGRAM_PROXY_BASE];

  const report = options?.reportText ?? buildDiagnosticReportText({ sectionTitle: options?.sectionTitle });
  const version = resolveCurrentAppVersion();
  const incidentsCount = flightRecorderSlot.read().length;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `crm-diagnostics-${stamp}.txt`;

  const caption =
    `🩺 <b>Диагностический отчёт iCase CRM</b>` +
    (options?.sectionTitle
      ? `\n🧩 Модуль: <b>${escapeHtmlLite(redactDiagnosticSecrets(options.sectionTitle, 100))}</b>`
      : '') +
    `\n🏷 Версия: <code>${escapeHtmlLite(version)}</code>` +
    `\n👤 Роль: <code>${escapeHtmlLite(activeUserRole)}</code>` +
    `\n📋 Инцидентов в буфере: <b>${incidentsCount}</b>`;

  let sentCount = 0;
  let lastError = 'Не удалось отправить диагностический отчёт в Telegram.';

  for (const chatId of validIds) {
    for (let idx = 0; idx < baseCandidates.length; idx += 1) {
      const base = baseCandidates[idx];
      const isProxy = base.startsWith('/');

      const formData = new FormData();
      formData.append('chat_id', chatId);
      formData.append('parse_mode', 'HTML');
      formData.append('caption', caption);
      formData.append('document', new Blob([report], { type: 'text/plain;charset=utf-8' }), filename);

      try {
        const proxyHeaders = isProxy ? await getExtProxyAuthHeaders() : {};
        const res = await fetcher(`${base}/sendDocument`, {
          method: 'POST',
          ...(Object.keys(proxyHeaders).length > 0 ? { headers: proxyHeaders } : {}),
          body: formData,
        });
        const rawText = await res.text();
        let parsed: { ok?: boolean; description?: string } = {};
        try {
          parsed = rawText ? (JSON.parse(rawText) as { ok?: boolean; description?: string }) : {};
        } catch {
          parsed = {};
        }

        if (res.ok && parsed.ok) {
          sentCount += 1;
          break;
        }

        lastError = parsed.description
          ? `Ошибка Telegram API: ${parsed.description}`
          : `HTTP ${res.status}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Сетевая ошибка отправки отчёта';
      }
    }
  }

  return sentCount > 0
    ? { ok: true, sentCount }
    : { ok: false, sentCount: 0, error: lastError };
}
