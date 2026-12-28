import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../src/api/client';
import {
  saveMarketSourcesConfig,
  triggerMarketPricesRefresh,
  type MarketSourcesConfig,
} from '../../src/services/marketPricesService';

describe('Backend Hardening & Security Regression Suite', () => {
  afterEach(() => {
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
