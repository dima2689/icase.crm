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

let activeRefreshPromise: Promise<MarketPricesSnapshot> | null = null;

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
  applyCorsHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function readRequestBody(req: http.IncomingMessage, maxBytes = 256 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Превышен лимит размера JSON-тела запроса'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

export function createPriceMonitorServer(options?: {
  configPath?: string;
  outputPath?: string;
}): http.Server {
  const configPath = options?.configPath ?? SOURCES_CONFIG_PATH;
  const outputPath = options?.outputPath ?? OUTPUT_JSON_PATH;

  return http.createServer(async (req, res) => {
    applyCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

    try {
      if (req.method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'icase-price-monitor',
          outputPath,
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/market-prices') {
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

      if (req.method === 'POST' && pathname === '/api/market-prices/refresh') {
        const refreshed = await triggerSingleFlightRefresh({ configPath, outputPath });
        const sources = loadSourcesConfig(configPath);
        sendJson(res, 200, {
          ...refreshed,
          sources,
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/market-prices/sources') {
        sendJson(res, 200, loadSourcesConfig(configPath));
        return;
      }

      if (req.method === 'PUT' && pathname === '/api/market-prices/sources') {
        const rawBody = await readRequestBody(req);
        let parsedBody: unknown;
        try {
          parsedBody = JSON.parse(rawBody || '{}');
        } catch {
          sendJson(res, 400, { error: 'Некорректный JSON в теле запроса' });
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
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Внутренняя ошибка сервера мониторинга цен',
      });
    }
  });
}

if (require.main === module) {
  const server = createPriceMonitorServer();
  server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
    console.log(
      `[price-monitor] HTTP-сервер запущен на http://${DEFAULT_HOST}:${DEFAULT_PORT} (GET /api/market-prices, POST /api/market-prices/refresh, PUT /api/market-prices/sources)`,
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

      const periodicTimer = setInterval(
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
}
