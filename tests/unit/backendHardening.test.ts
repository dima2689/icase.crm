import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../src/api/client';
import {
  createTimedFetch,
  DEFAULT_API_TIMEOUT_MS,
  isLongRunningEdgeEndpoint,
  LONG_RUNNING_EDGE_TIMEOUT_MS,
} from '../../src/core/api/serverClock';
import {
  saveMarketSourcesConfig,
  triggerMarketPricesRefresh,
  type MarketSourcesConfig,
} from '../../src/services/marketPricesService';
import {
  WooSyncService,
  type WooApiTransport,
  type WooSyncItemInput,
} from '../../supabase/functions/_shared/wooSyncService';

describe('Backend Hardening & Security Regression Suite', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('marketPricesService передает Authorization Bearer JWT при PUT /sources и POST /refresh', async () => {
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
      data: {
        session: {
          access_token: 'staff_jwt_token_test_123',
        } as never,
      },
      error: null,
    });

    const capturedRequests: Array<{ url: string; method: string; auth: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      capturedRequests.push({
        url,
        method: String(init?.method || 'GET').toUpperCase(),
        auth: headers.get('Authorization'),
      });

      if (url.includes('/sources')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sources: { suppliers: [], competitors: [] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          updatedAt: '2026-12-28T16:00:00.000Z',
          sourcesStatus: [],
          items: [],
          sources: { suppliers: [], competitors: [] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch);

    const nextSources: MarketSourcesConfig = {
      suppliers: [
        {
          id: 'optomtel',
          name: '@optomtel',
          type: 'telegram',
          target: '@optomtel',
          enabled: true,
        },
      ],
      competitors: [
        {
          id: 'iphoriya',
          name: 'iphoriya',
          type: 'website',
          target: 'https://iphoriya.ru/',
          enabled: true,
        },
      ],
    };

    const saveRes = await saveMarketSourcesConfig(nextSources);
    expect(saveRes.syncedToWorker).toBe(true);

    const refreshRes = await triggerMarketPricesRefresh();
    expect(refreshRes.usedStaticFallback).toBe(false);

    const putCall = capturedRequests.find((r) => r.method === 'PUT');
    const postCall = capturedRequests.find((r) => r.method === 'POST');
    expect(putCall?.auth).toBe('Bearer staff_jwt_token_test_123');
    expect(postCall?.auth).toBe('Bearer staff_jwt_token_test_123');
  });

  it('serverClock выделяет 90 000 мс для /functions/v1/site-sync и не обрывает пакетную синхронизацию WooCommerce на 12 сек.', async () => {
    expect(DEFAULT_API_TIMEOUT_MS).toBe(12_000);
    expect(LONG_RUNNING_EDGE_TIMEOUT_MS).toBe(90_000);
    expect(isLongRunningEdgeEndpoint('https://api.icase-dzr.ru/functions/v1/site-sync')).toBe(true);
    expect(isLongRunningEdgeEndpoint('https://api.icase-dzr.ru/functions/v1/moysklad')).toBe(true);
    expect(isLongRunningEdgeEndpoint('https://crm.icase-dzr.ru/ext/wp-media/media')).toBe(true);
    expect(isLongRunningEdgeEndpoint('https://api.icase-dzr.ru/rest/v1/products')).toBe(false);
    expect(isLongRunningEdgeEndpoint('https://api.icase-dzr.ru/functions/v1/staff-admin')).toBe(false);

    vi.useFakeTimers();

    const slowSiteSyncFetch: typeof fetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('aborted'));
          });
          setTimeout(() => {
            resolve(
              new Response(JSON.stringify({ ok: true, updatedCount: 1093 }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              }),
            );
          }, 48_000);
        }),
    );

    const timedFetch = createTimedFetch(slowSiteSyncFetch);
    const pendingPromise = timedFetch('https://api.icase-dzr.ru/functions/v1/site-sync', {
      method: 'POST',
    });

    await vi.advanceTimersByTimeAsync(48_500);
    const res = await pendingPromise;
    expect(res.status).toBe(200);
    const payload = (await res.json()) as { ok: boolean; updatedCount: number };
    expect(payload.updatedCount).toBe(1093);
  });

  it('WooSyncService отправляет пакеты по 80 карточек параллельными волнами и поднимает несопоставленные товары в наличии наверх', async () => {
    const batchSizes: number[] = [];
    const mockTransport: WooApiTransport = {
      async get<T = unknown>() {
        return [] as unknown as T;
      },
      async post<T = unknown>(endpoint: string, data: unknown) {
        if (endpoint === 'products/batch') {
          const upd = (data as { update: Array<{ id: number }> }).update;
          batchSizes.push(upd.length);
          return { update: upd.map((u) => ({ id: u.id })) } as unknown as T;
        }
        return {} as unknown as T;
      },
      async put<T = unknown>(_endpoint: string, data: unknown) {
        return data as T;
      },
    };

    const items: WooSyncItemInput[] = [];
    for (let i = 1; i <= 185; i += 1) {
      items.push({
        kind: 'product',
        crmId: `linked-${i}`,
        productId: `linked-${i}`,
        wooId: 1000 + i,
        sku: `SKU-${i}`,
        name: `Товар #${i}`,
        price: 1990,
        qty: 2,
        visible: true,
      });
    }
    items.push(
      {
        kind: 'product',
        crmId: 'unmatched-zero',
        productId: 'unmatched-zero',
        wooId: null,
        sku: '',
        name: 'Архивный чехол 0 шт',
        price: 500,
        qty: 0,
        visible: true,
      },
      {
        kind: 'product',
        crmId: 'unmatched-instock',
        productId: 'unmatched-instock',
        wooId: null,
        sku: '',
        name: 'iPhone 16 Pro 256 в наличии без SKU',
        price: 99990,
        qty: 5,
        visible: true,
      },
    );

    const svc = new WooSyncService(mockTransport, { maxAttempts: 1, baseDelayMs: 0 });
    const res = await svc.syncStockAndPrices(items);

    expect(res.updatedCount).toBe(185);
    expect(batchSizes.sort((a, b) => b - a)).toEqual([80, 80, 25]);
    expect(res.unmatchedItems[0]?.crmId).toBe('unmatched-instock');
    expect(res.unmatchedItems[1]?.crmId).toBe('unmatched-zero');
  });

  it('deploy/nginx-crm.conf проксирует /ext/* через защищенную Edge Function site-sync без утечки Basic/Bot ключей', () => {
    const nginxConf = fs.readFileSync(
      path.resolve(process.cwd(), 'deploy/nginx-crm.conf'),
      'utf-8',
    );
    expect(nginxConf).toContain('proxy_pass http://icase_backend_api/functions/v1/site-sync/ext/;');
    expect(nginxConf).not.toContain('WC_BASIC_AUTH_B64');
    expect(nginxConf).not.toContain('WP_APP_BASIC_AUTH_B64');
    expect(nginxConf).not.toContain('/bot${TELEGRAM_BOT_TOKEN}');
  });

  it('supabase/functions/site-sync обновляет site_last_sync в woo_background_trigger и не сбрасывает очередь при выключенной выгрузке', () => {
    const siteSyncSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/functions/site-sync/index.ts'),
      'utf-8',
    );
    const triggerSlice = siteSyncSrc.slice(
      siteSyncSrc.indexOf('if (action === "woo_background_trigger")'),
    );
    expect(triggerSlice).toContain('reason: "sync_disabled"');
    expect(triggerSlice).toContain('await rpc("site_sync_log", { p_error: syncLogError })');
  });

  it('supabase/functions/evotor сверяет секрет вебхука константной функцией safeEq и принимает заголовок X-Evotor-Hook-Key', () => {
    const evotorSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/functions/evotor/index.ts'),
      'utf-8',
    );
    expect(evotorSrc).toContain('export function safeEq(');
    expect(evotorSrc).toContain('x-evotor-hook-key');
    expect(evotorSrc).toContain('!safeEq(providedKey, expectedKey)');
  });

  it('ops/docker-compose.yml не содержит плавающих образов :latest', () => {
    const opsCompose = fs.readFileSync(
      path.resolve(process.cwd(), 'ops/docker-compose.yml'),
      'utf-8',
    );
    expect(opsCompose).not.toMatch(/image:\s+\S+:latest\b/);
  });
});
