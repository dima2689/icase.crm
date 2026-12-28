/**
 * Глобальные сетевые таймауты, контекстный X-Idempotency-Key для очереди офлайн-мутаций
 * и синхронизация серверного времени (`serverTimeOffset`) по HTTP-заголовку `Date`.
 */

export const DEFAULT_API_TIMEOUT_MS = 12_000;
export const AUTH_BOOT_TIMEOUT_MS = 5_000;
export const LONG_RUNNING_EDGE_TIMEOUT_MS = 90_000;

let serverTimeOffsetMs = 0;
let hasSyncedServerTime = false;
let activeIdempotencyKey: string | null = null;

export function getActiveIdempotencyKey(): string | null {
  return activeIdempotencyKey;
}

export async function withScopedIdempotencyKey<T>(
  idempotencyKey: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = activeIdempotencyKey;
  activeIdempotencyKey = idempotencyKey.trim() || null;
  try {
    return await fn();
  } finally {
    activeIdempotencyKey = prev;
  }
}

export function updateServerTimeFromDateHeader(dateHeader: string | null | undefined): number {
  if (!dateHeader || typeof dateHeader !== 'string') {
    return serverTimeOffsetMs;
  }
  const parsedServerMs = Date.parse(dateHeader.trim());
  if (!Number.isFinite(parsedServerMs)) {
    return serverTimeOffsetMs;
  }
  const localNowMs = Date.now();
  const nextOffset = parsedServerMs - localNowMs;
  if (Math.abs(nextOffset) <= 10 * 365 * 24 * 60 * 60 * 1000) {
    serverTimeOffsetMs = nextOffset;
    hasSyncedServerTime = true;
  }
  return serverTimeOffsetMs;
}

export function updateServerTimeFromResponse(
  response: Pick<Response, 'headers'> | null | undefined,
): number {
  if (!response?.headers) return serverTimeOffsetMs;
  try {
    const dateVal = response.headers.get('date') ?? response.headers.get('Date');
    return updateServerTimeFromDateHeader(dateVal);
  } catch {
    return serverTimeOffsetMs;
  }
}

export function getServerTimeOffsetMs(): number {
  return serverTimeOffsetMs;
}

export function hasServerClockSync(): boolean {
  return hasSyncedServerTime;
}

export function getServerNowMs(): number {
  return Date.now() + serverTimeOffsetMs;
}

export function getServerNowIso(): string {
  return new Date(getServerNowMs()).toISOString();
}

export function resetServerTimeOffsetForTests(): void {
  serverTimeOffsetMs = 0;
  hasSyncedServerTime = false;
  activeIdempotencyKey = null;
}

export class HardTimeoutError extends Error {
  readonly timeoutMs: number;
  readonly operation: string;

  constructor(operation: string, timeoutMs: number) {
    super(`Превышено время ожидания (${timeoutMs} мс): ${operation}`);
    this.name = 'HardTimeoutError';
    this.timeoutMs = timeoutMs;
    this.operation = operation;
  }
}

export async function withHardTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  operation = 'API request',
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      reject(new HardTimeoutError(operation, timeoutMs));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

export function isStartupAuthEndpoint(url: string): boolean {
  return (
    /\/auth\/me\b/i.test(url) ||
    /\/auth\/v1\/(?:user|session)\b/i.test(url) ||
    /\/rpc\/pos_startup_context\b/i.test(url)
  );
}

export function isLongRunningEdgeEndpoint(url: string): boolean {
  return (
    /\/functions\/v1\/(?:site-sync|moysklad|evotor|market-refresh)\b/i.test(url) ||
    /\/ext\/(?:wp-media|wc|telegram)\b/i.test(url)
  );
}

/**
 * Обёртка над глобальным `fetch` с жёстким `AbortController` таймаутом:
 * - `5000 мс` для стартовой проверки сессии (`/auth/v1/user`, `/rpc/pos_startup_context`),
 * - `12000 мс` для обычных сетевых запросов,
 * - автоматическая простановка `X-Idempotency-Key` для мутаций `offlineOutbox`,
 * - автоматический расчёт `serverTimeOffset` из HTTP-заголовка `Date`.
 */
export function createTimedFetch(baseFetch?: typeof fetch): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const impl = baseFetch ?? globalThis.fetch;
    if (typeof impl !== 'function') {
      throw new Error('Fetch API недоступен в текущем окружении');
    }

    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : typeof Request !== 'undefined' && input instanceof Request
            ? input.url
            : String(input);

    const timeoutMs = isStartupAuthEndpoint(urlStr)
      ? AUTH_BOOT_TIMEOUT_MS
      : isLongRunningEdgeEndpoint(urlStr)
        ? LONG_RUNNING_EDGE_TIMEOUT_MS
        : DEFAULT_API_TIMEOUT_MS;

    const controller = new AbortController();
    const upstreamSignal = init?.signal;
    let onUpstreamAbort: (() => void) | null = null;

    if (upstreamSignal) {
      if (upstreamSignal.aborted) {
        controller.abort(upstreamSignal.reason);
      } else {
        onUpstreamAbort = () => controller.abort(upstreamSignal.reason);
        upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
      }
    }

    let mergedHeaders = init?.headers;
    const currentIdempotency = activeIdempotencyKey;
    if (currentIdempotency) {
      const hdrs = new Headers(init?.headers ?? undefined);
      if (!hdrs.has('X-Idempotency-Key')) {
        hdrs.set('X-Idempotency-Key', currentIdempotency);
      }
      mergedHeaders = hdrs;
    }

    const timerId = setTimeout(() => {
      controller.abort(new HardTimeoutError(urlStr, timeoutMs));
    }, timeoutMs);

    try {
      const response = await impl(input, {
        ...init,
        ...(mergedHeaders !== undefined ? { headers: mergedHeaders } : {}),
        signal: controller.signal,
      });
      updateServerTimeFromResponse(response);
      return response;
    } finally {
      clearTimeout(timerId);
      if (upstreamSignal && onUpstreamAbort) {
        upstreamSignal.removeEventListener('abort', onUpstreamAbort);
      }
    }
  };
}
