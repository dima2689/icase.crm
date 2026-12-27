import { isClientSecretAccessBlocked } from '../../utils/clientSecretHygiene';
import { pushCloudUiSetting } from '../settings/cloudConfigSync';
import {
  bootstrapOwnerExtProxySecretsOnce,
  getExtProxyAuthHeaders,
  isServerExtProxyPreferred,
  syncExtProxySecretsToServer,
} from '../../utils/extProxyAuth';
import { formatDateTime, formatMoney } from '../../utils/format';

export const TELEGRAM_ALERTS_STORAGE_KEY = 'crm_telegram_alerts_config';
export const TELEGRAM_ALERTS_UPDATED_EVENT = 'crm-telegram-alerts-config-updated';
export const EXT_TELEGRAM_PROXY_BASE = '/ext/telegram';
export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;

function isTelegramProxyDefaultEnabled(): boolean {
  return isServerExtProxyPreferred();
}

function isTelegramProxyRouteMissing(res: Response, contentType: string, rawBody: string): boolean {
  const ct = contentType.toLowerCase();
  const trimmed = rawBody.trim();
  if (ct.includes('text/html') || /^<!doctype\s+html/i.test(trimmed) || /^<html/i.test(trimmed)) {
    return true;
  }
  if (res.status === 405 || res.status === 502 || res.status === 503 || res.status === 504) {
    return true;
  }
  if (res.status === 404) {
    if (trimmed.startsWith('{') && trimmed.includes('"error_code"')) {
      return false;
    }
    return true;
  }
  return false;
}

export interface TelegramAlertsEventsConfig {
  onShiftOpen: boolean;
  onShiftClose: boolean;
  onCashOut: boolean;
  onRefund: boolean;
  onHighDiscount: boolean;
  onPreorder: boolean;
  onTradeIn: boolean;
  onWriteOff: boolean;
  onStockTransfer: boolean;
}

export interface TelegramAlertsConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
  discountThresholdPercent: number;
  hasServerBotToken?: boolean;
  events: TelegramAlertsEventsConfig;
}

export interface SendTelegramAlertResult {
  ok: boolean;
  error?: string;
  sentCount?: number;
}

export interface TelegramBotIdentity {
  id: number;
  username: string;
  firstName: string;
  canJoinGroups?: boolean;
}

export interface VerifyTelegramBotResult {
  ok: boolean;
  bot?: TelegramBotIdentity;
  viaProxy?: boolean;
  unconfigured?: boolean;
  error?: string;
}

export const DEFAULT_TELEGRAM_ALERTS_CONFIG: TelegramAlertsConfig = {
  enabled: false,
  botToken: '',
  chatId: '',
  discountThresholdPercent: 10,
  hasServerBotToken: false,
  events: {
    onShiftOpen: true,
    onShiftClose: true,
    onCashOut: true,
    onRefund: true,
    onHighDiscount: true,
    onPreorder: true,
    onTradeIn: true,
    onWriteOff: true,
    onStockTransfer: true,
  },
};

/**
 * Безопасно экранирует динамический текст для Telegram parse_mode: 'HTML'.
 */
export function escapeTelegramHtml(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatMoneyPlain(amount: number | null | undefined): string {
  return formatMoney(amount ?? 0).replace(/[\u00A0\u202F]/g, ' ');
}

/**
 * Преобразует ссылки вида `https://t.me/iCase152` или `t.me/iCase152` в `@iCase152`,
 * сохраняя числовые ID чатов (`123456789`, `-1001234567890`) и `@username` без изменений.
 */
export function normalizeTelegramTargetId(rawTarget: string): string {
  const trimmed = String(rawTarget ?? '').trim();
  if (!trimmed) return '';
  const linkMatch = /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{3,31})\/?(?:[?#].*)?$/i.exec(
    trimmed,
  );
  if (linkMatch && linkMatch[1].toLowerCase() !== 'joinchat') {
    return `@${linkMatch[1]}`;
  }
  return trimmed;
}

export function normalizeTelegramLinksInText(rawText: string): string {
  return String(rawText ?? '').replace(
    /(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{3,31})\/?(?:\?[^\s,;]*)?/gi,
    (full, handle: string) => (handle.toLowerCase() === 'joinchat' ? full : `@${handle}`),
  );
}

export function parseTelegramChatIds(rawChatId: string): string[] {
  const parts = String(rawChatId ?? '')
    .split(/[,;\s]+/)
    .map((s) => normalizeTelegramTargetId(s))
    .filter(Boolean);
  return Array.from(new Set(parts));
}

export function isValidTelegramTargetFormat(target: string): boolean {
  if (/^-?\d{5,20}$/.test(target)) return true;
  if (/^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(target)) return true;
  return false;
}

export function validateTelegramChatTargets(rawChatId: string): {
  validIds: string[];
  invalidIds: string[];
} {
  const all = parseTelegramChatIds(rawChatId);
  const validIds: string[] = [];
  const invalidIds: string[] = [];
  for (const item of all) {
    if (isValidTelegramTargetFormat(item)) {
      validIds.push(item);
    } else {
      invalidIds.push(item);
    }
  }
  return { validIds, invalidIds };
}

/**
 * Безопасно ограничивает длину HTML-сообщения Telegram лимитом 4096 символов,
 * не обрывая открытые HTML-теги (`<b>`, `<code>`, `<i>`, `<pre>`, `<a>`) и HTML-сущности (`&amp;`).
 */
export function truncateTelegramHtmlSafely(
  messageHtml: string,
  maxLength = TELEGRAM_MAX_MESSAGE_LENGTH,
): string {
  const text = String(messageHtml ?? '');
  if (text.length <= maxLength) return text;

  const suffix = '\n… (сокращено)';
  const tagCloseReserve = 48;
  const budget = Math.max(64, maxLength - suffix.length - tagCloseReserve);
  let sliceEnd = budget;

  const lastNewline = text.lastIndexOf('\n', budget);
  if (lastNewline > Math.floor(budget * 0.55)) {
    sliceEnd = lastNewline;
  }

  let cut = text.slice(0, sliceEnd);
  // Убираем возможный оборванный тег `<...` или сущность `&...` на границе среза
  cut = cut.replace(/<[^>]*$/, '').replace(/&[A-Za-z0-9#]*$/, '');

  const openStack: string[] = [];
  const tagRe = /<(\/?)(b|strong|i|em|u|s|code|pre|a)(?:\s[^>]*)?>/gi;
  let match: RegExpExecArray | null = tagRe.exec(cut);
  while (match !== null) {
    const isClosing = match[1] === '/';
    const tagName = match[2].toLowerCase();
    if (!isClosing) {
      openStack.push(tagName);
    } else {
      const lastIdx = openStack.lastIndexOf(tagName);
      if (lastIdx >= 0) {
        openStack.splice(lastIdx, 1);
      }
    }
    match = tagRe.exec(cut);
  }

  const closingTags = openStack
    .reverse()
    .map((t) => `</${t}>`)
    .join('');

  return `${cut}${closingTags}${suffix}`;
}

function normalizeBotToken(rawToken: string): string {
  const trimmed = String(rawToken ?? '').trim();
  if (/^bot\d+:/i.test(trimmed)) {
    return trimmed.slice(3);
  }
  return trimmed;
}

function clampDiscountThreshold(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 10;
  return Math.max(1, Math.min(100, Math.round(num * 10) / 10));
}

export function loadTelegramAlertsConfig(): TelegramAlertsConfig {
  if (typeof window === 'undefined') {
    return {
      ...DEFAULT_TELEGRAM_ALERTS_CONFIG,
      events: { ...DEFAULT_TELEGRAM_ALERTS_CONFIG.events },
    };
  }
  try {
    const raw = localStorage.getItem(TELEGRAM_ALERTS_STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_TELEGRAM_ALERTS_CONFIG,
        events: { ...DEFAULT_TELEGRAM_ALERTS_CONFIG.events },
      };
    }
    const parsed = JSON.parse(raw) as Partial<TelegramAlertsConfig>;
    const ev = (parsed.events ?? {}) as Partial<TelegramAlertsEventsConfig>;
    const resolvedToken =
      !isClientSecretAccessBlocked() && typeof parsed.botToken === 'string'
        ? normalizeBotToken(parsed.botToken)
        : '';
    if (resolvedToken) {
      bootstrapOwnerExtProxySecretsOnce({ telegramBotToken: resolvedToken });
    }
    return {
      enabled: Boolean(parsed.enabled),
      botToken: resolvedToken,
      chatId: typeof parsed.chatId === 'string' ? normalizeTelegramLinksInText(parsed.chatId).trim() : '',
      discountThresholdPercent: clampDiscountThreshold(parsed.discountThresholdPercent),
      hasServerBotToken: Boolean(parsed.hasServerBotToken || resolvedToken),
      events: {
        onShiftOpen: ev.onShiftOpen !== undefined ? Boolean(ev.onShiftOpen) : true,
        onShiftClose: ev.onShiftClose !== undefined ? Boolean(ev.onShiftClose) : true,
        onCashOut: ev.onCashOut !== undefined ? Boolean(ev.onCashOut) : true,
        onRefund: ev.onRefund !== undefined ? Boolean(ev.onRefund) : true,
        onHighDiscount: ev.onHighDiscount !== undefined ? Boolean(ev.onHighDiscount) : true,
        onPreorder: ev.onPreorder !== undefined ? Boolean(ev.onPreorder) : true,
        onTradeIn: ev.onTradeIn !== undefined ? Boolean(ev.onTradeIn) : true,
        onWriteOff: ev.onWriteOff !== undefined ? Boolean(ev.onWriteOff) : true,
        onStockTransfer: ev.onStockTransfer !== undefined ? Boolean(ev.onStockTransfer) : true,
      },
    };
  } catch {
    return {
      ...DEFAULT_TELEGRAM_ALERTS_CONFIG,
      events: { ...DEFAULT_TELEGRAM_ALERTS_CONFIG.events },
    };
  }
}

export interface SaveTelegramAlertsOptions {
  skipCloudSync?: boolean;
  clearServerToken?: boolean;
}

export function saveTelegramAlertsConfig(
  config: TelegramAlertsConfig,
  options?: SaveTelegramAlertsOptions,
): TelegramAlertsConfig {
  const prevStored = loadTelegramAlertsConfig();
  const cleanToken = options?.clearServerToken ? '' : normalizeBotToken(config.botToken);
  const nextHasServerToken = options?.clearServerToken
    ? false
    : Boolean(cleanToken || config.hasServerBotToken || prevStored.hasServerBotToken);

  const normalized: TelegramAlertsConfig = {
    enabled: Boolean(config.enabled),
    botToken: isClientSecretAccessBlocked() ? '' : cleanToken,
    chatId: normalizeTelegramLinksInText(String(config.chatId ?? '')).trim(),
    discountThresholdPercent: clampDiscountThreshold(config.discountThresholdPercent),
    hasServerBotToken: nextHasServerToken,
    events: {
      onShiftOpen: Boolean(config.events.onShiftOpen),
      onShiftClose: Boolean(config.events.onShiftClose),
      onCashOut: config.events.onCashOut !== undefined ? Boolean(config.events.onCashOut) : true,
      onRefund: Boolean(config.events.onRefund),
      onHighDiscount: Boolean(config.events.onHighDiscount),
      onPreorder: Boolean(config.events.onPreorder),
      onTradeIn: Boolean(config.events.onTradeIn),
      onWriteOff: Boolean(config.events.onWriteOff),
      onStockTransfer:
        config.events.onStockTransfer !== undefined ? Boolean(config.events.onStockTransfer) : true,
    },
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(TELEGRAM_ALERTS_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(new CustomEvent(TELEGRAM_ALERTS_UPDATED_EVENT));
      if (!options?.skipCloudSync) {
        pushCloudUiSetting('telegram_alerts', {
          ...normalized,
          botToken: '',
        });
      }
      if (options?.clearServerToken) {
        syncExtProxySecretsToServer({ clearTelegramBotToken: true });
      } else if (cleanToken) {
        syncExtProxySecretsToServer({ telegramBotToken: cleanToken });
      }
    } catch {
      // Игнорируем переполнение localStorage, чтобы не блокировать интерфейс
    }
  }
  return normalized;
}

function humanizeTelegramApiError(
  chatId: string,
  status: number,
  description?: string,
): string {
  const desc = (description ?? '').trim();
  const lower = desc.toLowerCase();
  if (status === 503 && lower.includes('токен')) {
    return desc;
  }
  if (status === 401 || lower.includes('unauthorized')) {
    return 'Неверный Bot Token (401 Unauthorized). Проверьте токен от @BotFather.';
  }
  if (status === 404 && lower.includes('not found')) {
    return 'Bot Token не найден в Telegram API (404). Проверьте правильность токена.';
  }
  if (lower.includes('chat not found')) {
    return `Чат «${chatId}» не найден. Откройте бота в Telegram и нажмите /start (или добавьте бота администратором в группу/канал).`;
  }
  if (lower.includes('bot was blocked')) {
    return `Бот заблокирован пользователем с Chat ID «${chatId}».`;
  }
  if (lower.includes("can't parse entities")) {
    return `Ошибка HTML-разметки сообщения: ${desc}`;
  }
  return desc ? `Chat ID ${chatId}: ${desc} (HTTP ${status})` : `Ошибка Telegram API (HTTP ${status})`;
}

/**
 * Проверяет живое подключение к Telegram Bot API через серверный Zero-CORS прокси `/ext/telegram/getMe`
 * (с прозрачным fallback на `api.telegram.org/bot<TOKEN>/getMe`, если передан токен на локальном стенде).
 */
export async function verifyTelegramBotConnection(options?: {
  botToken?: string;
  useServerProxy?: boolean;
  fetcher?: typeof fetch;
}): Promise<VerifyTelegramBotResult> {
  const fetcher: typeof fetch =
    options?.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const stored = loadTelegramAlertsConfig();
  const explicitToken =
    options?.botToken !== undefined ? normalizeBotToken(options.botToken) : '';
  const token = explicitToken || normalizeBotToken(stored.botToken);
  const preferProxy = Boolean(options?.useServerProxy ?? isTelegramProxyDefaultEnabled());

  const proxyEndpoint = `${EXT_TELEGRAM_PROXY_BASE}/getMe`;
  const directEndpoint = token ? `https://api.telegram.org/bot${token}/getMe` : '';

  const candidateEndpoints =
    preferProxy || !directEndpoint
      ? [proxyEndpoint, ...(directEndpoint ? [directEndpoint] : [])]
      : [directEndpoint, proxyEndpoint];

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), 7000);

  try {
    let sawUnconfiguredProxy = false;

    for (let idx = 0; idx < candidateEndpoints.length; idx += 1) {
      const endpoint = candidateEndpoints[idx];
      const isProxyUrl = endpoint.startsWith('/');

      try {
        const proxyAuth = isProxyUrl ? await getExtProxyAuthHeaders() : {};
        const res = await fetcher(endpoint, {
          method: 'GET',
          headers: {
            ...proxyAuth,
          },
          signal: controller.signal,
        });
        const rawBody = await res.text();

        if (res.status === 503 && isProxyUrl) {
          sawUnconfiguredProxy = true;
        }

        if (
          isProxyUrl &&
          (isTelegramProxyRouteMissing(res, res.headers.get('content-type') || '', rawBody) ||
            ((res.status === 401 || res.status === 403) && Boolean(explicitToken)))
        ) {
          if (idx + 1 < candidateEndpoints.length) {
            continue;
          }
          if (!token) {
            return {
              ok: false,
              unconfigured: true,
              error:
                'Токен Telegram-бота ещё не сохранён на сервере. Вставьте Bot Token от @BotFather и сохраните настройки.',
            };
          }
        }

        let payload: {
          ok?: boolean;
          description?: string;
          error?: string;
          result?: {
            id?: number;
            username?: string;
            first_name?: string;
            can_join_groups?: boolean;
          };
        } | null = null;
        try {
          payload = rawBody ? JSON.parse(rawBody) : null;
        } catch {
          payload = null;
        }

        if (!res.ok || !payload?.ok || !payload.result) {
          const errDesc = payload?.description || payload?.error;
          return {
            ok: false,
            unconfigured: sawUnconfiguredProxy && !token,
            error: humanizeTelegramApiError('getMe', res.status, errDesc),
          };
        }

        return {
          ok: true,
          viaProxy: isProxyUrl,
          bot: {
            id: Number(payload.result.id ?? 0),
            username: String(payload.result.username ?? ''),
            firstName: String(payload.result.first_name ?? 'Telegram Bot'),
            canJoinGroups: payload.result.can_join_groups,
          },
        };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return {
            ok: false,
            error: 'Превышено время ожидания ответа от Telegram API (getMe).',
          };
        }
        if (err instanceof TypeError && idx + 1 < candidateEndpoints.length) {
          continue;
        }
        return {
          ok: false,
          error:
            err instanceof TypeError
              ? 'Не удалось подключиться к Telegram API (проверьте интернет или серверный прокси /ext/telegram).'
              : err instanceof Error
                ? err.message
                : String(err),
        };
      }
    }

    return {
      ok: false,
      unconfigured: true,
      error: 'Укажите Bot Token от @BotFather для подключения бота.',
    };
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

/**
 * Отправляет HTML-сообщение во все указанные Chat ID параллельно через Promise.allSettled.
 * Никогда не бросает необработанных исключений и не блокирует кассовые операции.
 */
export async function sendTelegramAlert(
  messageHtml: string,
  overrideConfig?: Partial<TelegramAlertsConfig> & {
    ignoreEnabledFlag?: boolean;
    useServerProxy?: boolean;
    fetcher?: typeof fetch;
  },
): Promise<SendTelegramAlertResult> {
  try {
    const fetcher: typeof fetch =
      overrideConfig?.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    const stored = loadTelegramAlertsConfig();
    const effective: TelegramAlertsConfig = {
      ...stored,
      ...overrideConfig,
      events: {
        ...stored.events,
        ...(overrideConfig?.events ?? {}),
      },
    };

    if (!overrideConfig?.ignoreEnabledFlag && !effective.enabled) {
      return { ok: false, error: 'Telegram-уведомления отключены в настройках' };
    }

    const token = normalizeBotToken(effective.botToken);
    const hasExplicitOverrideToken = Boolean(
      overrideConfig?.botToken && normalizeBotToken(overrideConfig.botToken),
    );
    const preferProxy = Boolean(
      overrideConfig?.useServerProxy ?? isTelegramProxyDefaultEnabled(),
    );

    const chatIds = parseTelegramChatIds(effective.chatId);
    if (chatIds.length === 0) {
      return { ok: false, error: 'Не указан Chat ID получателя (узнайте свой ID через @userinfobot)' };
    }

    const safeHtml = truncateTelegramHtmlSafely(messageHtml, TELEGRAM_MAX_MESSAGE_LENGTH);

    const proxyEndpoint = `${EXT_TELEGRAM_PROXY_BASE}/sendMessage`;
    const directEndpoint = token ? `https://api.telegram.org/bot${token}/sendMessage` : '';
    const candidateEndpoints =
      preferProxy || !directEndpoint
        ? [proxyEndpoint, ...(directEndpoint ? [directEndpoint] : [])]
        : [directEndpoint, proxyEndpoint];

    const settled = await Promise.allSettled(
      chatIds.map(async (targetChatId) => {
        const controller = new AbortController();
        const timeoutId = globalThis.setTimeout(() => controller.abort(), 8000);
        const bodyJson = JSON.stringify({
          chat_id: targetChatId,
          text: safeHtml,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        });

        try {
          let lastAttemptErr: Error | null = null;

          for (let idx = 0; idx < candidateEndpoints.length; idx += 1) {
            const endpoint = candidateEndpoints[idx];
            const isProxyUrl = endpoint.startsWith('/');
            try {
              const proxyAuth = isProxyUrl ? await getExtProxyAuthHeaders() : {};
              const res = await fetcher(endpoint, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  ...proxyAuth,
                },
                body: bodyJson,
                signal: controller.signal,
              });

              const rawBody = await res.text();
              if (
                isProxyUrl &&
                (isTelegramProxyRouteMissing(res, res.headers.get('content-type') || '', rawBody) ||
                  ((res.status === 401 || res.status === 403) && hasExplicitOverrideToken))
              ) {
                if (idx + 1 < candidateEndpoints.length) {
                  continue;
                }
                if (!token) {
                  throw new Error(
                    'Не указан Bot Token (сохраните токен от @BotFather в Настройках → Telegram)',
                  );
                }
              }

              let payload: { ok?: boolean; description?: string; error?: string } | null = null;
              try {
                payload = rawBody
                  ? (JSON.parse(rawBody) as { ok?: boolean; description?: string; error?: string })
                  : null;
              } catch {
                payload = null;
              }

              if (!res.ok || !payload?.ok) {
                throw new Error(
                  humanizeTelegramApiError(
                    targetChatId,
                    res.status,
                    payload?.description || payload?.error,
                  ),
                );
              }
              return targetChatId;
            } catch (err) {
              if (err instanceof DOMException && err.name === 'AbortError') {
                throw new Error(
                  `Превышено время ожидания ответа от Telegram API для Chat ID ${targetChatId}`,
                );
              }
              if (err instanceof TypeError && idx + 1 < candidateEndpoints.length) {
                lastAttemptErr = new Error(
                  'Не удалось подключиться к api.telegram.org (проверьте интернет-соединение или серверный прокси /ext/telegram)',
                );
                continue;
              }
              if (err instanceof TypeError) {
                throw new Error(
                  'Не удалось подключиться к api.telegram.org (проверьте интернет-соединение или блокировку сети)',
                );
              }
              lastAttemptErr = err instanceof Error ? err : new Error(String(err));
              throw lastAttemptErr;
            }
          }

          throw (
            lastAttemptErr ??
            new Error('Не указан Bot Token (получите токен у @BotFather)')
          );
        } finally {
          globalThis.clearTimeout(timeoutId);
        }
      }),
    );

    const errors: string[] = [];
    let sentCount = 0;

    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        sentCount += 1;
      } else {
        const reason = outcome.reason;
        errors.push(reason instanceof Error ? reason.message : String(reason));
      }
    }

    if (sentCount > 0 && errors.length === 0) {
      return { ok: true, sentCount };
    }
    if (sentCount > 0 && errors.length > 0) {
      return {
        ok: true,
        sentCount,
        error: `Доставлено в ${sentCount} из ${chatIds.length} чатов. Ошибки: ${errors.join('; ')}`,
      };
    }
    return {
      ok: false,
      sentCount: 0,
      error: errors[0] || 'Не удалось отправить сообщение в Telegram',
    };
  } catch (err) {
    return {
      ok: false,
      sentCount: 0,
      error: err instanceof Error ? err.message : 'Непредвиденная ошибка отправки в Telegram',
    };
  }
}

/* ── Форматтеры HTML-сообщений по бизнес-событиям CRM ─────────────────────── */

export interface ShiftOpenAlertPayload {
  storeName: string;
  cashierName: string;
  shiftNum?: string;
  openedAtIso?: string;
  openCash: number;
  note?: string;
}

export function formatShiftOpenTelegramHtml(p: ShiftOpenAlertPayload): string {
  const numPart = p.shiftNum ? ` №${escapeTelegramHtml(p.shiftNum)}` : '';
  const timeStr = formatDateTime(p.openedAtIso || new Date().toISOString());
  const lines = [
    `🟢 <b>Открытие смены${numPart}</b>`,
    `📍 Точка: <b>${escapeTelegramHtml(p.storeName || 'Основная точка')}</b>`,
    `👤 Кассир: ${escapeTelegramHtml(p.cashierName || 'Сотрудник')}`,
    `🕒 Время: ${escapeTelegramHtml(timeStr)}`,
    `💵 Наличные на начало: <b>${escapeTelegramHtml(formatMoneyPlain(p.openCash))}</b>`,
  ];
  if (p.note && p.note.trim()) {
    lines.push(`💬 Примечание: ${escapeTelegramHtml(p.note.trim())}`);
  }
  return lines.join('\n');
}

export interface ShiftCloseAlertPayload {
  storeName: string;
  cashierName: string;
  shiftNum?: string;
  closedAtIso?: string;
  revenueTotal: number;
  cashSales: number;
  cardSales: number;
  sbpSales: number;
  tradeInTotal: number;
  receiptsCount: number;
  refundsTotal: number;
  encashmentTotal?: number;
  expensesTotal?: number;
  countedCash: number;
  expectedCash: number;
  note?: string;
}

export function formatShiftCloseTelegramHtml(p: ShiftCloseAlertPayload): string {
  const numPart = p.shiftNum ? ` №${escapeTelegramHtml(p.shiftNum)}` : '';
  const timeStr = formatDateTime(p.closedAtIso || new Date().toISOString());
  const diff = Math.round((p.countedCash - p.expectedCash) * 100) / 100;
  const diffLine =
    Math.abs(diff) >= 0.01
      ? `⚠️ Расхождение по кассе: <b>${diff > 0 ? '+' : ''}${escapeTelegramHtml(formatMoneyPlain(diff))}</b> (расчёт: ${escapeTelegramHtml(formatMoneyPlain(p.expectedCash))})`
      : '✅ Касса сошлась без расхождений';

  const lines = [
    `🏁 <b>Закрытие смены${numPart} (Z-отчёт)</b>`,
    `📍 Точка: <b>${escapeTelegramHtml(p.storeName || 'Основная точка')}</b>`,
    `👤 Кассир: ${escapeTelegramHtml(p.cashierName || 'Сотрудник')}`,
    `🕒 Время: ${escapeTelegramHtml(timeStr)}`,
    '',
    `💰 <b>Общая выручка: ${escapeTelegramHtml(formatMoneyPlain(p.revenueTotal))}</b>`,
    `├ Наличные: ${escapeTelegramHtml(formatMoneyPlain(p.cashSales))}`,
    `├ Карта: ${escapeTelegramHtml(formatMoneyPlain(p.cardSales))}`,
    `├ СБП: ${escapeTelegramHtml(formatMoneyPlain(p.sbpSales))}`,
    `└ Зачёт Trade-In: ${escapeTelegramHtml(formatMoneyPlain(p.tradeInTotal))}`,
    '',
    `🧾 Чеков за смену: <b>${p.receiptsCount}</b>`,
    `↩️ Сумма возвратов: <b>${escapeTelegramHtml(formatMoneyPlain(p.refundsTotal))}</b>`,
    `💼 Инкассация: <b>${escapeTelegramHtml(formatMoneyPlain(p.encashmentTotal ?? 0))}</b>`,
    `🧾 Расходы из кассы: <b>${escapeTelegramHtml(formatMoneyPlain(p.expensesTotal ?? 0))}</b>`,
    `💵 Остаток наличных в кассе: <b>${escapeTelegramHtml(formatMoneyPlain(p.countedCash))}</b>`,
    diffLine,
  ];
  if (p.note && p.note.trim()) {
    lines.push(`💬 Комментарий: ${escapeTelegramHtml(p.note.trim())}`);
  }
  return lines.join('\n');
}

export interface CashOutAlertPayload {
  type: 'encashment' | 'expense';
  storeName: string;
  cashierName: string;
  amountRub: number;
  categoryLabel?: string;
  comment: string;
  remainingCashRub: number;
  shiftNum?: string;
  createdAtIso?: string;
}

export function formatCashOutTelegramHtml(p: CashOutAlertPayload): string {
  const storeTitle = p.storeName || 'Основная точка';
  const timeStr = formatDateTime(p.createdAtIso || new Date().toISOString());
  const shiftSuffix = p.shiftNum ? ` (смена №${escapeTelegramHtml(p.shiftNum)})` : '';

  if (p.type === 'encashment') {
    return [
      `💼 <b>Инкассация • ${escapeTelegramHtml(storeTitle)}</b>${shiftSuffix}`,
      `👤 Кассир: <b>${escapeTelegramHtml(p.cashierName || 'Сотрудник')}</b>`,
      `💵 Сумма: <b>${escapeTelegramHtml(formatMoneyPlain(p.amountRub))}</b>`,
      `🏦 Куда / кому: <b>${escapeTelegramHtml(p.comment || 'В сейф')}</b>`,
      `🗄 Остаток наличных в кассе: <b>${escapeTelegramHtml(formatMoneyPlain(p.remainingCashRub))}</b>`,
      `🕒 ${escapeTelegramHtml(timeStr)}`,
    ].join('\n');
  }

  return [
    `🧾 <b>Расход из кассы • ${escapeTelegramHtml(storeTitle)}</b>${shiftSuffix}`,
    `👤 Кассир: <b>${escapeTelegramHtml(p.cashierName || 'Сотрудник')}</b>`,
    `📂 Категория: <b>${escapeTelegramHtml(p.categoryLabel || 'Хознужды / прочее')}</b>`,
    `💸 Сумма: <b>${escapeTelegramHtml(formatMoneyPlain(p.amountRub))}</b>`,
    `💬 Комментарий: ${escapeTelegramHtml(p.comment || '—')}`,
    `🗄 Остаток наличных в кассе: <b>${escapeTelegramHtml(formatMoneyPlain(p.remainingCashRub))}</b>`,
    `🕒 ${escapeTelegramHtml(timeStr)}`,
  ].join('\n');
}

export interface RefundAlertPayload {
  storeName: string;
  cashierName: string;
  receiptNum: string;
  refundAmount: number;
  refundMethodLabel?: string;
  reason: string;
  isDefect?: boolean;
  items: Array<{ name: string; qty: number; serial?: string }>;
}

export function formatRefundTelegramHtml(p: RefundAlertPayload): string {
  const methodSuffix = p.refundMethodLabel ? ` (${escapeTelegramHtml(p.refundMethodLabel)})` : '';
  const defectSuffix = p.isDefect ? ' · <b>БРАК</b>' : '';
  const itemLines = p.items.map((it) => {
    const qtyPart = it.qty > 1 ? ` × ${it.qty} шт.` : '';
    const snPart = it.serial ? ` [${escapeTelegramHtml(it.serial)}]` : '';
    return `• ${escapeTelegramHtml(it.name)}${qtyPart}${snPart}`;
  });

  return [
    `🚨 <b>Возврат чека №${escapeTelegramHtml(p.receiptNum)}</b>`,
    `📍 Точка: <b>${escapeTelegramHtml(p.storeName || 'Основная точка')}</b>`,
    `👤 Сотрудник: ${escapeTelegramHtml(p.cashierName || 'Сотрудник')}`,
    `💸 Сумма возврата: <b>${escapeTelegramHtml(formatMoneyPlain(p.refundAmount))}</b>${methodSuffix}`,
    `📝 Причина: ${escapeTelegramHtml(p.reason || 'Не указана')}${defectSuffix}`,
    `📦 Товары:\n${itemLines.join('\n') || '• Позиции чека'}`,
  ].join('\n');
}

export interface HighDiscountAlertPayload {
  storeName: string;
  cashierName: string;
  receiptNum: string;
  thresholdPercent: number;
  discountPercent: number;
  discountAmountRub: number;
  finalTotalRub: number;
  items: Array<{
    name: string;
    qty: number;
    finalLineRub: number;
    lineDiscountRub?: number;
  }>;
}

export function formatHighDiscountTelegramHtml(p: HighDiscountAlertPayload): string {
  const pctFormatted = Number.isInteger(p.discountPercent)
    ? String(p.discountPercent)
    : p.discountPercent.toFixed(1);

  const itemLines = p.items.map((it) => {
    const qtyPart = it.qty > 1 ? ` × ${it.qty}` : '';
    const discPart =
      it.lineDiscountRub && it.lineDiscountRub > 0
        ? ` (−${escapeTelegramHtml(formatMoneyPlain(it.lineDiscountRub))})`
        : '';
    return `• ${escapeTelegramHtml(it.name)}${qtyPart} — ${escapeTelegramHtml(formatMoneyPlain(it.finalLineRub))}${discPart}`;
  });

  return [
    `⚠️ <b>Высокая скидка (&gt; ${escapeTelegramHtml(p.thresholdPercent)}%)</b>`,
    `📍 Точка: <b>${escapeTelegramHtml(p.storeName || 'Основная точка')}</b>`,
    `👤 Кассир: ${escapeTelegramHtml(p.cashierName || 'Сотрудник')}`,
    `🧾 Чек: <b>№${escapeTelegramHtml(p.receiptNum)}</b>`,
    `🏷 Скидка: <b>${escapeTelegramHtml(pctFormatted)}% (${escapeTelegramHtml(formatMoneyPlain(p.discountAmountRub))})</b>`,
    `📦 Состав чека:\n${itemLines.join('\n')}`,
    `💰 Итого к оплате: <b>${escapeTelegramHtml(formatMoneyPlain(p.finalTotalRub))}</b>`,
  ].join('\n');
}

export interface PreorderAlertPayload {
  storeName: string;
  cashierName?: string;
  preorderNum: string;
  modelName: string;
  customerName: string;
  customerPhone?: string;
  priceRub: number;
  depositRub: number;
}

export function formatPreorderTelegramHtml(p: PreorderAlertPayload): string {
  const clientFull = [p.customerName || 'Клиент', p.customerPhone || '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');

  const lines = [
    `📦 <b>Новый предзаказ №${escapeTelegramHtml(p.preorderNum)}</b>`,
    `📍 Точка: <b>${escapeTelegramHtml(p.storeName || 'Основная точка')}</b>`,
  ];
  if (p.cashierName) {
    lines.push(`👤 Оформил: ${escapeTelegramHtml(p.cashierName)}`);
  }
  lines.push(
    `📱 Модель: <b>${escapeTelegramHtml(p.modelName)}</b>`,
    `🧑 Клиент: ${escapeTelegramHtml(clientFull)}`,
    `💰 Цена: <b>${escapeTelegramHtml(formatMoneyPlain(p.priceRub))}</b>`,
    `💳 Предоплата: <b>${escapeTelegramHtml(formatMoneyPlain(p.depositRub))}</b>`,
  );
  return lines.join('\n');
}

export interface TradeInAlertPayload {
  storeName: string;
  cashierName: string;
  receiptNum?: string;
  deviceModel: string;
  imei?: string;
  tradeInAmountRub: number;
}

export function formatTradeInTelegramHtml(p: TradeInAlertPayload): string {
  const storeTitle = p.storeName || 'iCase';
  const lines = [
    `♻️ <b>Trade-In • ${escapeTelegramHtml(storeTitle)}</b>${p.receiptNum ? ` (№${escapeTelegramHtml(p.receiptNum)})` : ''}`,
    `📱 Модель: <b>${escapeTelegramHtml(p.deviceModel || 'Устройство клиента')}</b>`,
    `🔢 IMEI / S/N: <code>${escapeTelegramHtml(p.imei || 'Не указан')}</code>`,
    `💰 Сумма выкупа: <b>${escapeTelegramHtml(formatMoneyPlain(p.tradeInAmountRub))}</b>`,
    `👤 Кассир: ${escapeTelegramHtml(p.cashierName || 'Сотрудник')}`,
  ];
  return lines.join('\n');
}

export function formatTestTelegramHtml(storeName = 'iCase CRM', actorName = 'Владелец'): string {
  const nowStr = formatDateTime(new Date().toISOString());
  return [
    `✅ <b>Тестовое уведомление iCase CRM</b>`,
    `📍 Точка: <b>${escapeTelegramHtml(storeName)}</b>`,
    `👤 Отправил: ${escapeTelegramHtml(actorName)}`,
    `🕒 Время: ${escapeTelegramHtml(nowStr)}`,
    '',
    `Бот антифрод-контроля и отчётов по сменам успешно подключён.`,
  ].join('\n');
}

/* ── Безопасные асинхронные триггеры (fire-and-forget, 0 сетевых запросов при выкл.) ── */

export function canDispatchTelegramWithConfig(
  cfg: Pick<TelegramAlertsConfig, 'botToken' | 'hasServerBotToken'>,
): boolean {
  return Boolean(
    cfg.botToken.trim() ||
      cfg.hasServerBotToken ||
      isTelegramProxyDefaultEnabled(),
  );
}

function shouldDispatchEvent(
  cfg: TelegramAlertsConfig,
  eventKey: keyof TelegramAlertsEventsConfig,
): boolean {
  if (!cfg.enabled) return false;
  if (!cfg.events[eventKey]) return false;
  if (!canDispatchTelegramWithConfig(cfg)) return false;
  if (parseTelegramChatIds(cfg.chatId).length === 0) return false;
  return true;
}

export function notifyTelegramShiftOpen(payload: ShiftOpenAlertPayload): void {
  try {
    const cfg = loadTelegramAlertsConfig();
    if (!shouldDispatchEvent(cfg, 'onShiftOpen')) return;
    void sendTelegramAlert(formatShiftOpenTelegramHtml(payload), cfg);
  } catch {
    // fire-and-forget
  }
}

export function notifyTelegramShiftClose(payload: ShiftCloseAlertPayload): void {
  try {
    const cfg = loadTelegramAlertsConfig();
    if (!shouldDispatchEvent(cfg, 'onShiftClose')) return;
    void sendTelegramAlert(formatShiftCloseTelegramHtml(payload), cfg);
  } catch {
    // fire-and-forget
  }
}

export function notifyTelegramCashOut(payload: CashOutAlertPayload): void {
  try {
    const cfg = loadTelegramAlertsConfig();
    if (!shouldDispatchEvent(cfg, 'onCashOut')) return;
    void sendTelegramAlert(formatCashOutTelegramHtml(payload), cfg);
  } catch {
    // fire-and-forget
  }
}

export function notifyTelegramRefund(payload: RefundAlertPayload): void {
  try {
    const cfg = loadTelegramAlertsConfig();
    if (!shouldDispatchEvent(cfg, 'onRefund')) return;
    void sendTelegramAlert(formatRefundTelegramHtml(payload), cfg);
  } catch {
    // fire-and-forget
  }
}

export function notifyTelegramHighDiscount(
  payload: Omit<HighDiscountAlertPayload, 'thresholdPercent'> & { thresholdPercent?: number },
): void {
  try {
    const cfg = loadTelegramAlertsConfig();
    if (!shouldDispatchEvent(cfg, 'onHighDiscount')) return;
    const threshold = payload.thresholdPercent ?? cfg.discountThresholdPercent;
    if (payload.discountPercent + 1e-6 < threshold) return;
    void sendTelegramAlert(
      formatHighDiscountTelegramHtml({
        ...payload,
        thresholdPercent: threshold,
      }),
      cfg,
    );
  } catch {
    // fire-and-forget
  }
}

export function notifyTelegramPreorder(payload: PreorderAlertPayload): void {
  try {
    const cfg = loadTelegramAlertsConfig();
    if (!shouldDispatchEvent(cfg, 'onPreorder')) return;
    void sendTelegramAlert(formatPreorderTelegramHtml(payload), cfg);
  } catch {
    // fire-and-forget
  }
}

export function notifyTelegramTradeIn(payload: TradeInAlertPayload): void {
  try {
    const cfg = loadTelegramAlertsConfig();
    if (!shouldDispatchEvent(cfg, 'onTradeIn')) return;
    void sendTelegramAlert(formatTradeInTelegramHtml(payload), cfg);
  } catch {
    // fire-and-forget
  }
}

export interface TelegramWriteOffAlertPayload {
  staffName: string;
  pointName: string;
  reason: string;
  comment: string;
  items: Array<{
    model: string;
    code?: string;
    qty: number;
    costPerUnit?: number | null;
  }>;
  totalCostLoss: number;
  docNum?: string;
  createdAt?: string;
}

export async function notifyTelegramWriteOff(
  payload: TelegramWriteOffAlertPayload,
): Promise<SendTelegramAlertResult> {
  const cfg = loadTelegramAlertsConfig();
  if (!shouldDispatchEvent(cfg, 'onWriteOff')) {
    return { ok: false, error: 'disabled' };
  }
  const lines = payload.items.slice(0, 12).map((item) => {
    const codePart = item.code ? ` (<code>${escapeTelegramHtml(item.code)}</code>)` : '';
    return `• ${escapeTelegramHtml(item.model)}${codePart} × ${item.qty} шт.`;
  });
  if (payload.items.length > 12) {
    lines.push(`• …и ещё ${payload.items.length - 12} поз.`);
  }
  const docPart = payload.docNum ? ` №${escapeTelegramHtml(payload.docNum)}` : '';
  const message = [
    `🗑️ <b>Списание со склада${docPart}</b>`,
    `📍 Точка: <b>${escapeTelegramHtml(payload.pointName || 'Не указана')}</b>`,
    `👤 Сотрудник: <b>${escapeTelegramHtml(payload.staffName)}</b>`,
    `⚠️ Причина: <b>${escapeTelegramHtml(payload.reason)}</b>`,
    `💬 Комментарий: ${escapeTelegramHtml(payload.comment)}`,
    `📦 Позиции:\n${lines.join('\n')}`,
    `💸 Сумма потерь (закуп): <b>${escapeTelegramHtml(formatMoneyPlain(payload.totalCostLoss))}</b>`,
    `🕒 ${escapeTelegramHtml(formatDateTime(payload.createdAt ?? new Date().toISOString()))}`,
  ].join('\n');

  return sendTelegramAlert(message, cfg);
}

export interface TelegramStockTransferAlertPayload {
  fromLocation: string;
  toLocation: string;
  staffName: string;
  docNum?: string;
  items: Array<{
    model: string;
    code?: string;
    qty: number;
  }>;
  totalUnits: number;
}

export function formatStockTransferTelegramHtml(
  payload: TelegramStockTransferAlertPayload,
): string {
  const fromTitle = payload.fromLocation || 'Склад отправления';
  const toTitle = payload.toLocation || 'Склад назначения';
  const docSuffix = payload.docNum ? ` (№${escapeTelegramHtml(payload.docNum)})` : '';
  const itemLines = payload.items.slice(0, 15).map((item, index) => {
    const codeSuffix = item.code
      ? ` — <code>${escapeTelegramHtml(item.code)}</code>`
      : item.qty > 1
        ? ` × ${item.qty} шт.`
        : '';
    return `${index + 1}. <b>${escapeTelegramHtml(item.model)}</b>${codeSuffix}`;
  });
  if (payload.items.length > 15) {
    itemLines.push(`…и ещё ${payload.items.length - 15} поз.`);
  }

  return [
    `🚚 <b>Перемещение товаров • ${escapeTelegramHtml(fromTitle)} → ${escapeTelegramHtml(toTitle)}</b>${docSuffix}`,
    `👤 Сотрудник: ${escapeTelegramHtml(payload.staffName || 'Сотрудник')}`,
    itemLines.length > 0 ? `📦 Список:\n${itemLines.join('\n')}` : '',
    `🔢 Всего штук: <b>${payload.totalUnits} шт.</b>`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function notifyTelegramStockTransfer(
  payload: TelegramStockTransferAlertPayload,
): void {
  try {
    const cfg = loadTelegramAlertsConfig();
    if (!shouldDispatchEvent(cfg, 'onStockTransfer')) return;
    void sendTelegramAlert(formatStockTransferTelegramHtml(payload), cfg);
  } catch {
    // fire-and-forget
  }
}
