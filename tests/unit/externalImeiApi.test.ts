import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearExternalImeiCache,
  getExternalImeiCacheStats,
  getExternalImeiUsageStats,
  isValidImeiOrAppleSerial,
  lookupExternalImei,
  normalizeLocalProxyEndpoint,
  parseExternalImeiResponse,
  resetExternalImeiUsageStats,
} from '../../src/core/imei';
import { evaluateAutoAddReadiness } from '../../src/features/stock/utils/smartDeviceResolver';

// Валидный по алгоритму Луна 15-значный IMEI
const VALID_IMEI = '353915104215985';
const VALID_IMEI_2 = '490154203237518';

describe('externalImeiApi: парсинг провайдеров, кэш 90 дней, таймаут и защита автодобавления', () => {
  beforeEach(() => {
    clearExternalImeiCache();
    resetExternalImeiUsageStats();
  });

  it('корректно валидирует 15-значный IMEI (Luhn) и 10–12 символьный Apple S/N', () => {
    expect(isValidImeiOrAppleSerial(VALID_IMEI)).toBe(true);
    expect(isValidImeiOrAppleSerial('353915104215986')).toBe(false); // неверная контрольная цифра
    expect(isValidImeiOrAppleSerial('C02ZW123MD6R')).toBe(true); // 12-символьный Apple S/N
    expect(isValidImeiOrAppleSerial('12345')).toBe(false);
  });

  it('парсит ответ iFreeiCloud: iPhone 16 Pro Max 256GB Desert Titanium LL/A -> 256GB, Desert Titanium, eSIM, FMI OFF', () => {
    const rawIfree = {
      success: true,
      object: {
        model: 'iPhone 16 Pro Max 256GB Desert Titanium LL/A',
        fmiOn: false,
        simLock: false,
        warrantyStatus: 'Limited Warranty',
      },
    };

    const parsed = parseExternalImeiResponse(rawIfree, VALID_IMEI);
    expect(parsed).not.toBeNull();
    expect(parsed?.brand).toBe('Apple');
    expect(parsed?.modelName).toBe('iPhone 16 Pro Max');
    expect(parsed?.storage).toBe('256GB');
    expect(parsed?.color).toBe('Desert Titanium');
    expect(parsed?.simType).toBe('eSIM');
    expect(parsed?.fmiStatus).toBe('OFF');
    expect(parsed?.simLock).toBe('UNLOCKED');
    expect(parsed?.warrantyStatus).toBe('Limited Warranty');
  });

  it('парсит HTML-ответ Sickw: iPhone 16 Pro Max 256GB Desert Titanium LL/A -> 256GB, Desert Titanium, eSIM, FMI OFF', () => {
    const rawSickw = {
      status: 'success',
      result:
        'Model Description: iPhone 16 Pro Max 256GB Desert Titanium LL/A<br>IMEI: 353915104215984<br>Find My iPhone: OFF<br>SIM-Lock: Unlocked<br>Repairs and Service Coverage: Active',
    };

    const parsed = parseExternalImeiResponse(rawSickw, VALID_IMEI);
    expect(parsed).not.toBeNull();
    expect(parsed?.brand).toBe('Apple');
    expect(parsed?.modelName).toBe('iPhone 16 Pro Max');
    expect(parsed?.storage).toBe('256GB');
    expect(parsed?.color).toBe('Desert Titanium');
    expect(parsed?.simType).toBe('eSIM');
    expect(parsed?.fmiStatus).toBe('OFF');
    expect(parsed?.simLock).toBe('UNLOCKED');
  });

  it('парсит регион CH/A как Dual SIM и корректно определяет FMI ON + SIM-Lock LOCKED', () => {
    const rawCustom = {
      model: 'iPhone 15 Pro 512GB Natural Titanium CH/A',
      fmiStatus: 'ON',
      simLock: 'LOCKED',
    };

    const parsed = parseExternalImeiResponse(rawCustom, VALID_IMEI_2);
    expect(parsed).not.toBeNull();
    expect(parsed?.storage).toBe('512GB');
    expect(parsed?.color).toBe('Natural Titanium');
    expect(parsed?.simType).toBe('Dual SIM');
    expect(parsed?.fmiStatus).toBe('ON');
    expect(parsed?.simLock).toBe('LOCKED');
  });

  it('повторный запрос для того же IMEI берётся из локального кэша без второго fetch', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          object: {
            model: 'iPhone 16 Pro Max 256GB Desert Titanium LL/A',
            fmiOn: false,
            simLock: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const first = await lookupExternalImei(VALID_IMEI, {
      endpoint: '/ext/imei-check',
      provider: 'ifreeicloud',
      fetcher: mockFetch as unknown as typeof fetch,
    });
    expect(first).not.toBeNull();
    expect(first?.source).toBe('external_api');
    expect(first?.storage).toBe('256GB');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(getExternalImeiCacheStats().count).toBe(1);

    const second = await lookupExternalImei(VALID_IMEI, {
      endpoint: '/ext/imei-check',
      provider: 'ifreeicloud',
      fetcher: mockFetch as unknown as typeof fetch,
    });
    expect(second).not.toBeNull();
    expect(second?.source).toBe('cache');
    expect(second?.color).toBe('Desert Titanium');
    expect(second?.simType).toBe('eSIM');
    // Повторный сетевой запрос НЕ выполнялся
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('при таймауте или сетевой ошибке безопасно возвращает null без исключения', async () => {
    const abortFetch = vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError'));
    const resTimeout = await lookupExternalImei(VALID_IMEI, {
      endpoint: '/ext/imei-check',
      timeoutMs: 50,
      fetcher: abortFetch as unknown as typeof fetch,
    });
    expect(resTimeout).toBeNull();

    const error500Fetch = vi.fn().mockResolvedValue(new Response('Bad Gateway', { status: 502 }));
    const res502 = await lookupExternalImei(VALID_IMEI_2, {
      endpoint: '/ext/imei-check',
      fetcher: error500Fetch as unknown as typeof fetch,
    });
    expect(res502).toBeNull();
  });

  it('блокирует автодобавление в Приёмке, если IMEI-API вернул FMI ON или SIM-Lock LOCKED', () => {
    const validCategories = new Set(['cat-phones']);
    const baseParams = {
      trackingType: 'imei' as const,
      serialOrImei: VALID_IMEI,
      luhnValid: true,
      isDuplicate: false,
      categoryId: 'cat-phones',
      validCategoryIds: validCategories,
      modelName: 'Apple iPhone 16 Pro Max',
      retailPrice: 129900,
      condition: 'new' as const,
      hasUnconfirmedFmiWarning: false,
    };

    const blockedByFmi = evaluateAutoAddReadiness({
      ...baseParams,
      externalImeiFmiStatus: 'ON',
      externalImeiSimLock: 'UNLOCKED',
    });
    expect(blockedByFmi.ready).toBe(false);
    expect(blockedByFmi.missingKeys).toContain('externalImeiLock');

    const blockedBySimLock = evaluateAutoAddReadiness({
      ...baseParams,
      externalImeiFmiStatus: 'OFF',
      externalImeiSimLock: 'LOCKED',
    });
    expect(blockedBySimLock.ready).toBe(false);
    expect(blockedBySimLock.missingKeys).toContain('externalImeiLock');

    const blockedWhilePending = evaluateAutoAddReadiness({
      ...baseParams,
      externalImeiPending: true,
    });
    expect(blockedWhilePending.ready).toBe(false);
    expect(blockedWhilePending.missingKeys).toContain('externalImeiLock');

    const allowedClean = evaluateAutoAddReadiness({
      ...baseParams,
      externalImeiFmiStatus: 'OFF',
      externalImeiSimLock: 'UNLOCKED',
      externalImeiPending: false,
    });
    expect(allowedClean.ready).toBe(true);
    expect(allowedClean.missingKeys).toHaveLength(0);
  });

  it('принудительно направляет запросы только через локальный прокси (/ext/ или /api/) и дедуплицирует параллельные вызовы', async () => {
    expect(normalizeLocalProxyEndpoint('https://api.ifreeicloud.co.uk/')).toBe('/ext/imei-check');
    expect(normalizeLocalProxyEndpoint('//evil.example/imei')).toBe('/ext/imei-check');
    expect(normalizeLocalProxyEndpoint('/ext/custom-imei')).toBe('/ext/custom-imei');

    let resolveFetch!: (res: Response) => void;
    const mockFetch = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const p1 = lookupExternalImei(VALID_IMEI_2, {
      endpoint: 'https://api.ifreeicloud.co.uk/',
      provider: 'ifreeicloud',
      fetcher: mockFetch as unknown as typeof fetch,
    });
    const p2 = lookupExternalImei(VALID_IMEI_2, {
      endpoint: 'https://api.ifreeicloud.co.uk/',
      provider: 'ifreeicloud',
      fetcher: mockFetch as unknown as typeof fetch,
    });

    // Оба одновременных вызова должны разделить один сетевой запрос и идти на /ext/imei-check
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0]?.[0])).toMatch(/^\/ext\/imei-check\?imei=/);

    resolveFetch(
      new Response(
        JSON.stringify({
          success: true,
          object: {
            model: 'iPhone 15 Pro 256GB Natural Titanium CH/A',
            fmiOn: false,
            simLock: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1?.modelName).toBe('iPhone 15 Pro');
    expect(r2?.modelName).toBe('iPhone 15 Pro');
    expect(r1?.simType).toBe('Dual SIM');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('соблюдает дневной лимит платных запросов, но сохраняет работу кэша и засчитывает Nginx X-IMEI-Cache: HIT в экономию', async () => {
    const mockFetch = vi
      .fn()
      // 1-й запрос — серверный кэш Nginx (X-IMEI-Cache: HIT) — НЕ тратит дневной лимит!
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            object: {
              model: 'iPhone 16 Pro 256GB Desert Titanium LL/A',
              fmiOn: false,
              simLock: false,
            },
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'X-IMEI-Cache': 'HIT',
            },
          },
        ),
      )
      // 2-й запрос — реальный платный запрос к провайдеру (X-IMEI-Cache: MISS)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            object: {
              model: 'iPhone 15 Pro 512GB Natural Titanium CH/A',
              fmiOn: false,
              simLock: false,
            },
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'X-IMEI-Cache': 'MISS',
            },
          },
        ),
      );

    // 1) Nginx HIT засчитывается в экономию, todayApiCalls остаётся 0
    const hitRes = await lookupExternalImei(VALID_IMEI, {
      dailyLimit: 1,
      fetcher: mockFetch as unknown as typeof fetch,
    });
    expect(hitRes?.source).toBe('cache');
    expect(getExternalImeiUsageStats(1).todayApiCalls).toBe(0);
    expect(getExternalImeiUsageStats(1).todayCacheHits).toBe(1);

    // 2) Реальный платный запрос (MISS) — расходует дневной лимит (1/1)
    const missRes = await lookupExternalImei(VALID_IMEI_2, {
      dailyLimit: 1,
      fetcher: mockFetch as unknown as typeof fetch,
    });
    expect(missRes?.source).toBe('external_api');
    expect(getExternalImeiUsageStats(1).todayApiCalls).toBe(1);
    expect(getExternalImeiUsageStats(1).limitReached).toBe(true);

    // 3) Третий новый IMEI (Apple S/N) блокируется дневным лимитом БЕЗ вызова fetch
    const blockedRes = await lookupExternalImei('C02ZW123MD6R', {
      dailyLimit: 1,
      fetcher: mockFetch as unknown as typeof fetch,
    });
    expect(blockedRes).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(getExternalImeiUsageStats(1).todayLimitBlocked).toBe(1);

    // 4) Повторный запрос уже кэшированного VALID_IMEI_2 продолжает работать из кэша даже при достигнутом лимите!
    const cachedAfterLimit = await lookupExternalImei(VALID_IMEI_2, {
      dailyLimit: 1,
      fetcher: mockFetch as unknown as typeof fetch,
    });
    expect(cachedAfterLimit?.source).toBe('cache');
    expect(getExternalImeiUsageStats(1).todayCacheHits).toBe(2);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('deploy/nginx-crm.conf содержит общий 90-дневный серверный proxy_cache icase_imei_cache и заголовок X-IMEI-Cache', () => {
    const nginxConf = readFileSync(resolve(process.cwd(), 'deploy/nginx-crm.conf'), 'utf-8');
    expect(nginxConf).toContain('proxy_cache_path /var/cache/nginx/icase_imei_cache');
    expect(nginxConf).toContain('inactive=90d');
    expect(nginxConf).toContain('proxy_cache icase_imei_cache;');
    expect(nginxConf).toContain('proxy_cache_valid 200 90d;');
    expect(nginxConf).toContain('proxy_cache_lock on;');
    expect(nginxConf).toContain('add_header X-IMEI-Cache $upstream_cache_status always;');
  });
});
