import * as http from 'node:http';
import {
  OUTPUT_JSON_PATH,
  SOURCES_CONFIG_PATH,
  loadSourcesConfig,
  readExistingMarketPricesSnapshot,
  runPriceMonitorParse,
  saveSourcesConfig,
} from './index';
import type { MarketPricesSnapshot } from './types';

const DEFAULT_PORT = Number(process.env.PRICE_MONITOR_PORT || process.env.PORT || 4090);
const DEFAULT_HOST = process.env.PRICE_MONITOR_HOST || '0.0.0.0';
const DEFAULT_MAX_BODY_BYTES = Math.max(
  1024 * 1024,
  Number(process.env.PRICE_MONITOR_MAX_BODY_BYTES || 25 * 1024 * 1024),
);
const SERVER_REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number(process.env.PRICE_MONITOR_REQUEST_TIMEOUT_MS || 90_000),
);

let activeRefreshPromise: Promise<MarketPricesSnapshot> | null = null;

export class PayloadTooLargeError extends Error {
  readonly statusCode = 413;
  constructor(message = 'Превышен лимит размера тела запроса (25 МБ)') {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

export function triggerSingleFlightRefresh(options?: {
  configPath?: string;
  outputPath?: string;
}): Promise<MarketPricesSnapshot> {
  if (!activeRefreshPromise) {
    activeRefreshPromise = runPriceMonitorParse(options).finally(() => {
      activeRefreshPromise = null;
    });
  }
  return activeRefreshPromise;
}

function applyCorsHeaders(res: http.ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
}

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  if (res.writableEnded) return;
  applyCorsHeaders(res);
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
        failOnce(new PayloadTooLargeError());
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
}): http.Server {
  const configPath = options?.configPath ?? SOURCES_CONFIG_PATH;
  const outputPath = options?.outputPath ?? OUTPUT_JSON_PATH;
  const maxBodyBytes = options?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  const server = http.createServer(async (req, res) => {
    applyCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    let pathname = '/';
    try {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
    } catch {
      sendJson(res, 400, { error: 'Некорректный URL запроса' });
      return;
    }

    const route = resolvePriceMonitorRoute(pathname);

    try {
      if (req.method === 'GET' && route === 'health') {
        const snapshot = readExistingMarketPricesSnapshot(outputPath);
        sendJson(res, 200, {
          ok: true,
          service: 'icase-price-monitor',
          outputPath,
          uptimeSec: Math.floor(process.uptime()),
          refreshInProgress: Boolean(activeRefreshPromise),
          updatedAt: snapshot?.updatedAt ?? '',
          itemsCount: Array.isArray(snapshot?.items) ? snapshot.items.length : 0,
        });
        return;
      }

      if (req.method === 'GET' && route === 'prices') {
        const sources = loadSourcesConfig(configPath);
        const snapshot = readExistingMarketPricesSnapshot(outputPath) ?? {
          updatedAt: '',
          sourcesStatus: [],
          items: [],
        };
        sendJson(res, 200, {
          ...snapshot,
          sources,
        });
        return;
      }

      if (req.method === 'POST' && route === 'refresh') {
        const refreshed = await triggerSingleFlightRefresh({ configPath, outputPath });
        const sources = loadSourcesConfig(configPath);
        sendJson(res, 200, {
          ...refreshed,
          sources,
        });
        return;
      }

      if (req.method === 'GET' && route === 'sources') {
        sendJson(res, 200, loadSourcesConfig(configPath));
        return;
      }

      if (req.method === 'PUT' && route === 'sources') {
        const rawBody = await readRequestBody(req, maxBodyBytes);
        let parsedBody: unknown;
        try {
          parsedBody = JSON.parse(rawBody || '{}');
        } catch {
          sendJson(res, 400, { error: 'Некорректный JSON в теле запроса' });
          return;
        }
        if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
          sendJson(res, 400, { error: 'Ожидался JSON-объект со списками suppliers и competitors' });
          return;
        }
        const saved = saveSourcesConfig(parsedBody, configPath);
        sendJson(res, 200, {
          ok: true,
          sources: saved,
        });
        return;
      }

      sendJson(res, 404, { error: `Маршрут ${req.method} ${pathname} не найден` });
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(res, 413, { error: err.message });
        return;
      }
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Внутренняя ошибка сервера мониторинга цен',
      });
    }
  });

  server.requestTimeout = SERVER_REQUEST_TIMEOUT_MS;
  server.headersTimeout = SERVER_REQUEST_TIMEOUT_MS + 5_000;
  server.keepAliveTimeout = 65_000;

  return server;
}

if (require.main === module) {
  process.on('unhandledRejection', (reason) => {
    console.error('[price-monitor] Необработанный Promise rejection (процесс продолжает работу):', reason);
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
