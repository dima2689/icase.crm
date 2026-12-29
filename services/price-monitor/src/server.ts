import * as http from 'node:http';
import {
  createSupabaseStaffAuthVerifier,
  type PriceMonitorAuthVerifier,
} from './auth';
import {
  OUTPUT_JSON_PATH,
  SOURCES_CONFIG_PATH,
  loadSourcesConfig,
  readExistingMarketPricesSnapshot,
  runPriceMonitorParse,
  saveSourcesConfig,
  validateSourcesPayload,
} from './index';
import type { MarketPricesSnapshot } from './types';

const DEFAULT_PORT = Number(process.env.PRICE_MONITOR_PORT || process.env.PORT || 4090);
const DEFAULT_HOST = process.env.PRICE_MONITOR_HOST || '0.0.0.0';
const DEFAULT_MAX_BODY_BYTES = Math.min(
  1024 * 1024,
  Math.max(4 * 1024, Number(process.env.PRICE_MONITOR_MAX_BODY_BYTES || 64 * 1024)),
);
const SERVER_REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number(process.env.PRICE_MONITOR_REQUEST_TIMEOUT_MS || 90_000),
);

let activeRefreshPromise: Promise<MarketPricesSnapshot> | null = null;
let lastRefreshFinishedAt: string | null = null;
let lastRefreshError: string | null = null;

export class PayloadTooLargeError extends Error {
  readonly statusCode = 413;
  constructor(maxBytes = DEFAULT_MAX_BODY_BYTES) {
    super(`Превышен лимит размера тела запроса (${Math.round(maxBytes / 1024)} КБ)`);
    this.name = 'PayloadTooLargeError';
  }
}

export function triggerSingleFlightRefresh(options?: {
  configPath?: string;
  outputPath?: string;
}): Promise<MarketPricesSnapshot> {
  if (!activeRefreshPromise) {
    lastRefreshError = null;
    activeRefreshPromise = runPriceMonitorParse(options)
      .then((snap) => {
        lastRefreshFinishedAt = new Date().toISOString();
        lastRefreshError = null;
        return snap;
      })
      .catch((err) => {
        lastRefreshFinishedAt = new Date().toISOString();
        lastRefreshError = err instanceof Error ? err.message : String(err);
        throw err;
      })
      .finally(() => {
        activeRefreshPromise = null;
      });
  }
  return activeRefreshPromise;
}

function resolveCorsOrigin(
  reqOrigin: string | undefined,
  configuredAllowedOrigin: string,
): string {
  const configuredList = configuredAllowedOrigin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (configuredList.length === 0) {
    if (!reqOrigin) return '*';
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(reqOrigin)) {
      return reqOrigin;
    }
    if (/^https:\/\/[a-z0-9.-]+\.icase-dzr\.ru$/i.test(reqOrigin) || reqOrigin === 'https://icase-dzr.ru') {
      return reqOrigin;
    }
    return 'null';
  }

  if (configuredList.includes('*')) return '*';
  if (reqOrigin && configuredList.includes(reqOrigin)) return reqOrigin;
  if (
    reqOrigin &&
    /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(reqOrigin) &&
    process.env.NODE_ENV !== 'production'
  ) {
    return reqOrigin;
  }
  return configuredList[0];
}

function applyCorsHeaders(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  configuredAllowedOrigin: string,
): void {
  const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : undefined;
  const allowOrigin = resolveCorsOrigin(reqOrigin, configuredAllowedOrigin);
  res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, X-Price-Monitor-Token, X-Cron-Token',
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function sendJson(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  configuredAllowedOrigin: string,
): void {
  if (res.writableEnded) return;
  applyCorsHeaders(req, res, configuredAllowedOrigin);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readRequestBody(
  req: http.IncomingMessage,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const failOnce = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.pause();
        req.removeAllListeners('data');
        failOnce(new PayloadTooLargeError(maxBytes));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf-8'));
    });

    req.on('error', (err) => {
      failOnce(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

/**
 * Нормализует входной путь так, чтобы сервис прозрачно работал как напрямую (`:4090`),
 * так и через Nginx / Caddy прокси с префиксом `/price-monitor/*` или `/api/market-prices/*`.
 */
export function resolvePriceMonitorRoute(
  rawPathname: string,
): 'health' | 'prices' | 'refresh' | 'sources' | null {
  const clean = rawPathname.replace(/\/+$/, '') || '/';
  if (
    clean === '/health' ||
    clean === '/price-monitor/health' ||
    clean === '/api/market-prices/health'
  ) {
    return 'health';
  }
  if (
    clean === '/api/market-prices' ||
    clean === '/price-monitor' ||
    clean === '/price-monitor/prices' ||
    clean === '/price-monitor/api/market-prices'
  ) {
    return 'prices';
  }
  if (
    clean === '/api/market-prices/refresh' ||
    clean === '/price-monitor/refresh' ||
    clean === '/price-monitor/api/market-prices/refresh'
  ) {
    return 'refresh';
  }
  if (
    clean === '/api/market-prices/sources' ||
    clean === '/price-monitor/sources' ||
    clean === '/price-monitor/api/market-prices/sources'
  ) {
    return 'sources';
  }
  return null;
}

export function createPriceMonitorServer(options?: {
  configPath?: string;
  outputPath?: string;
  maxBodyBytes?: number;
  requireAuth?: boolean;
  authVerifier?: PriceMonitorAuthVerifier;
  allowedOrigin?: string;
}): http.Server {
  const configPath = options?.configPath ?? SOURCES_CONFIG_PATH;
  const outputPath = options?.outputPath ?? OUTPUT_JSON_PATH;
  const maxBodyBytes = options?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const requireAuth =
    options?.requireAuth ?? process.env.PRICE_MONITOR_REQUIRE_AUTH !== '0';
  const authVerifier = options?.authVerifier ?? createSupabaseStaffAuthVerifier();
  const allowedOrigin = String(
    options?.allowedOrigin ?? process.env.PRICE_MONITOR_ALLOWED_ORIGIN ?? '',
  ).trim();

  const server = http.createServer(async (req, res) => {
    applyCorsHeaders(req, res, allowedOrigin);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    let pathname = '/';
    let parsedSearchParams: URLSearchParams | null = null;
    try {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
      parsedSearchParams = parsedUrl.searchParams;
    } catch {
      sendJson(req, res, 400, { error: 'Некорректный URL запроса' }, allowedOrigin);
      return;
    }

    const route = resolvePriceMonitorRoute(pathname);

    try {
      if (req.method === 'GET' && route === 'health') {
        const snapshot = readExistingMarketPricesSnapshot(outputPath);
        sendJson(
          req,
          res,
          200,
          {
            ok: true,
            service: 'icase-price-monitor',
            uptimeSec: Math.floor(process.uptime()),
            refreshInProgress: Boolean(activeRefreshPromise),
            lastRefreshFinishedAt,
            lastRefreshError,
            updatedAt: snapshot?.updatedAt ?? '',
            itemsCount: Array.isArray(snapshot?.items) ? snapshot.items.length : 0,
          },
          allowedOrigin,
        );
        return;
      }

      if (req.method === 'GET' && route === 'prices') {
        const sources = loadSourcesConfig(configPath);
        const snapshot = readExistingMarketPricesSnapshot(outputPath) ?? {
          updatedAt: '',
          sourcesStatus: [],
          items: [],
        };
        sendJson(
          req,
          res,
          200,
          {
            ...snapshot,
            sources,
          },
          allowedOrigin,
        );
        return;
      }

      if (req.method === 'POST' && route === 'refresh') {
        if (requireAuth) {
          const decision = await authVerifier(req, 'refresh');
          if (!decision.allowed) {
            sendJson(
              req,
              res,
              decision.statusCode,
              { error: decision.error ?? 'Нет доступа' },
              allowedOrigin,
            );
            return;
          }
        }
        const wantAsync =
          parsedSearchParams?.get('async') === '1' ||
          req.headers['x-async-refresh'] === '1';
        if (wantAsync) {
          const existing = readExistingMarketPricesSnapshot(outputPath);
          void triggerSingleFlightRefresh({ configPath, outputPath }).catch((bgErr) => {
            console.warn('[price-monitor] Ошибка фонового обновления по кнопке:', bgErr);
          });
          sendJson(
            req,
            res,
            202,
            {
              accepted: true,
              refreshInProgress: true,
              updatedAt: existing?.updatedAt ?? '',
              itemsCount: Array.isArray(existing?.items) ? existing.items.length : 0,
            },
            allowedOrigin,
          );
          return;
        }

        const refreshed = await triggerSingleFlightRefresh({ configPath, outputPath });
        const sources = loadSourcesConfig(configPath);
        sendJson(
          req,
          res,
          200,
          {
            ...refreshed,
            sources,
          },
          allowedOrigin,
        );
        return;
      }

      if (req.method === 'GET' && route === 'sources') {
        sendJson(req, res, 200, loadSourcesConfig(configPath), allowedOrigin);
        return;
      }

      if (req.method === 'PUT' && route === 'sources') {
        if (requireAuth) {
          const decision = await authVerifier(req, 'sources');
          if (!decision.allowed) {
            sendJson(
              req,
              res,
              decision.statusCode,
              { error: decision.error ?? 'Нет доступа' },
              allowedOrigin,
            );
            return;
          }
        }

        const rawBody = await readRequestBody(req, maxBodyBytes);
        let parsedBody: unknown;
        try {
          parsedBody = JSON.parse(rawBody || '{}');
        } catch {
          sendJson(req, res, 400, { error: 'Некорректный JSON в теле запроса' }, allowedOrigin);
          return;
        }
        const validation = validateSourcesPayload(parsedBody);
        if (!validation.ok) {
          sendJson(req, res, 400, { error: validation.error }, allowedOrigin);
          return;
        }
        const saved = saveSourcesConfig(parsedBody, configPath);
        sendJson(
          req,
          res,
          200,
          {
            ok: true,
            sources: saved,
          },
          allowedOrigin,
        );
        return;
      }

      sendJson(
        req,
        res,
        404,
        { error: `Маршрут ${req.method} ${pathname} не найден` },
        allowedOrigin,
      );
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: err.message }, allowedOrigin);
        return;
      }
      sendJson(
        req,
        res,
        500,
        {
          error: err instanceof Error ? err.message : 'Внутренняя ошибка сервера мониторинга цен',
        },
        allowedOrigin,
      );
    }
  });

  server.requestTimeout = SERVER_REQUEST_TIMEOUT_MS;
  server.headersTimeout = SERVER_REQUEST_TIMEOUT_MS + 5_000;
  server.keepAliveTimeout = 65_000;

  return server;
}

if (require.main === module) {
  process.on('unhandledRejection', (reason) => {
    console.error(
      '[price-monitor] Необработанный Promise rejection (процесс продолжает работу):',
      reason,
    );
  });
  process.on('uncaughtException', (err) => {
    console.error('[price-monitor] Критическое исключение:', err);
  });

  const server = createPriceMonitorServer();
  let periodicTimer: NodeJS.Timeout | null = null;

  server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
    console.log(
      `[price-monitor] HTTP-сервер запущен на http://${DEFAULT_HOST}:${DEFAULT_PORT} (маршруты /api/market-prices*, /price-monitor*, /health)`,
    );

    if (process.env.PRICE_MONITOR_AUTO_REFRESH === '1') {
      const intervalMinutes = Math.max(
        15,
        Number(process.env.PRICE_MONITOR_AUTO_INTERVAL_MINUTES || 120),
      );
      console.log(
        `[price-monitor] Автообновление прайсов включено: каждые ${intervalMinutes} мин.`,
      );

      if (process.env.PRICE_MONITOR_REFRESH_ON_BOOT === '1') {
        const startupTimer = setTimeout(() => {
          triggerSingleFlightRefresh()
            .then((snap) => {
              console.log(
                `[price-monitor] Стартовое обновление завершено: позиций=${snap.items.length}`,
              );
            })
            .catch((err) => {
              console.warn('[price-monitor] Ошибка стартового обновления:', err);
            });
        }, 10_000);
        startupTimer.unref();
      }

      periodicTimer = setInterval(
        () => {
          triggerSingleFlightRefresh()
            .then((snap) => {
              console.log(
                `[price-monitor] Плановое обновление завершено: позиций=${snap.items.length}`,
              );
            })
            .catch((err) => {
              console.warn('[price-monitor] Ошибка планового обновления:', err);
            });
        },
        intervalMinutes * 60 * 1000,
      );
      periodicTimer.unref();
    }
  });

  const shutdownGracefully = (signal: string) => {
    console.log(`[price-monitor] Получен ${signal}, корректное завершение HTTP-сервера...`);
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
    server.close(() => {
      process.exit(0);
    });
    const forceExit = setTimeout(() => process.exit(0), 5_000);
    forceExit.unref();
  };

  process.on('SIGTERM', () => shutdownGracefully('SIGTERM'));
  process.on('SIGINT', () => shutdownGracefully('SIGINT'));
}
