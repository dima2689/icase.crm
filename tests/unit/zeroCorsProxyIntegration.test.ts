import { beforeEach, describe, expect, it } from 'vitest';
import {
  isExtProxyRouteUnavailable,
  testWordPressMediaAccess,
} from '../../src/features/woocommerce/wpMediaConfig';
import {
  syncUsedItemPhotosToWooCommerce,
  uploadImageToWordPress,
} from '../../src/features/woocommerce/wpMediaSync';
import { sendTelegramAlert } from '../../src/features/notifications/telegramBotService';
import { publishPostToTelegramChannel } from '../../src/features/marketing/PublishTelegramModal';
import { enforceClientSecretHygiene } from '../../src/utils/clientSecretHygiene';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function spaHtmlFallbackResponse(): Response {
  return new Response('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

describe('Zero-CORS Server Proxy (/ext/*) & Seamless Direct Fallback', () => {
  beforeEach(() => {
    window.localStorage.clear();
    enforceClientSecretHygiene(true);
  });

  it('detects SPA HTML fallback vs genuine WordPress REST 404 JSON', () => {
    expect(
      isExtProxyRouteUnavailable(
        spaHtmlFallbackResponse(),
        '<!DOCTYPE html><html><body>CRM</body></html>',
      ),
    ).toBe(true);
    expect(
      isExtProxyRouteUnavailable(
        new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } }),
        'Not Found',
      ),
    ).toBe(true);
    expect(
      isExtProxyRouteUnavailable(
        jsonResponse({ code: 'rest_no_route', message: 'No route matched' }, 404),
        JSON.stringify({ code: 'rest_no_route', message: 'No route matched' }),
      ),
    ).toBe(false);
  });

  it('checks WordPress Media access via /ext/wp-media without any browser secrets', async () => {
    const calledUrls: string[] = [];
    const checkedHeaders: Array<Record<string, string>> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      checkedHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return jsonResponse({
        id: 7,
        name: 'iCase Bot',
        slug: 'icase_crm_bot',
        roles: ['shop_manager'],
        capabilities: { upload_files: true },
      });
    };

    // Ни siteUrl, ни wpAppPassword в браузере не заданы (например, сессия продавца)
    const res = await testWordPressMediaAccess({}, mockFetch);
    expect(res.ok).toBe(true);
    expect(res.viaProxy).toBe(true);
    expect(res.userName).toBe('iCase Bot');
    expect(calledUrls[0]).toBe('/ext/wp-media/users/me?context=edit');
    expect(checkedHeaders[0].Authorization).toBeUndefined();
  });

  it('falls back smoothly from /ext/wp-media to direct siteUrl when Nginx proxy is not enabled yet', async () => {
    const calledUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith('/ext/wp-media')) {
        return spaHtmlFallbackResponse();
      }
      return jsonResponse({
        id: 1,
        name: 'Admin Direct',
        slug: 'admin',
        roles: ['administrator'],
      });
    };

    const res = await testWordPressMediaAccess(
      {
        siteUrl: 'https://icase52.ru',
        wpUsername: 'admin',
        wpAppPassword: 'app-password-1234',
        useServerProxy: true,
      },
      mockFetch,
    );

    expect(res.ok).toBe(true);
    expect(res.viaProxy).toBe(false);
    expect(res.userName).toBe('Admin Direct');
    expect(calledUrls).toEqual([
      '/ext/wp-media/users/me?context=edit',
      'https://icase52.ru/wp-json/wp/v2/users/me?context=edit',
    ]);
  });

  it('uploads Б/У JPEG and binds WooCommerce gallery via /ext/wp-media and /ext/wc with zero secrets in browser', async () => {
    // Симулируем роль продавца: секреты в браузере заблокированы
    enforceClientSecretHygiene(false);

    const calls: Array<{ url: string; method: string; hasAuth: boolean }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = String(init?.method || 'GET');
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method, hasAuth: Boolean(headers.Authorization) });

      if (url.startsWith('/ext/wc/products?sku=')) {
        return jsonResponse([{ id: 912, sku: 'U-356914189999776' }]);
      }
      if (url === '/ext/wp-media/media' && method === 'POST') {
        return jsonResponse({
          id: 5501,
          source_url: 'https://icase52.ru/wp-content/uploads/used-356914189999776.jpg',
        });
      }
      if (url === '/ext/wp-media/media/5501') {
        return jsonResponse({ id: 5501 });
      }
      if (url === '/ext/wc/products/912' && method === 'PUT') {
        return jsonResponse({
          id: 912,
          images: [
            {
              id: 5501,
              src: 'https://icase52.ru/wp-content/uploads/used-356914189999776.jpg',
            },
          ],
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const tinyJpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'used.jpg', {
      type: 'image/jpeg',
    });

    const synced = await syncUsedItemPhotosToWooCommerce(
      {
        unitId: 'unit-used-1',
        model: 'iPhone 15 Pro 256GB Natural',
        condition: 'used',
        imei: '356914189999776',
      },
      [{ id: 'p-1', file: tinyJpeg, isSynced: false }],
      { fetcher: mockFetch },
    );

    expect(synced.wcProductId).toBe(912);
    expect(synced.uploadedNewCount).toBe(1);
    expect(synced.coverUrl).toBe(
      'https://icase52.ru/wp-content/uploads/used-356914189999776.jpg',
    );
    expect(calls.every((c) => c.hasAuth === false)).toBe(true);
    expect(calls.some((c) => c.url.startsWith('/ext/wc/products'))).toBe(true);
    expect(calls.some((c) => c.url === '/ext/wp-media/media')).toBe(true);
  });

  it('recovers automatically via /ext/wp-media when direct WordPress upload throws browser CORS TypeError', async () => {
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith('https://icase52.ru/wp-json/')) {
        throw new TypeError('Failed to fetch');
      }
      if (url === '/ext/wp-media/media') {
        return jsonResponse({
          id: 8802,
          source_url: 'https://icase52.ru/wp-content/uploads/used-cors-recovered.jpg',
        });
      }
      return jsonResponse({ id: 8802 });
    };

    const tinyJpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'used.jpg', {
      type: 'image/jpeg',
    });

    const uploaded = await uploadImageToWordPress(
      tinyJpeg,
      { title: 'iPhone 15 Б/У', altText: 'iPhone 15', imei: '359999000011112' },
      {
        configOverride: {
          siteUrl: 'https://icase52.ru',
          wpUsername: 'admin',
          wpAppPassword: 'secret',
          useServerProxy: false,
        },
        fetcher: mockFetch,
      },
    );

    expect(uploaded.wpMediaId).toBe(8802);
    expect(uploaded.viaProxy).toBe(true);
    expect(calledUrls[0]).toBe('https://icase52.ru/wp-json/wp/v2/media');
    expect(calledUrls[1]).toBe('/ext/wp-media/media');
  });

  it('sends Telegram alerts and channel posts via /ext/telegram without botToken in seller browser, and falls back to api.telegram.org when proxy is inactive', async () => {
    // 1. Продавец без botToken в браузере отправляет кассовый алерт через /ext/telegram/sendMessage
    const sellerCalls: string[] = [];
    const alertRes = await sendTelegramAlert('<b>Открыта смена</b>', {
      enabled: true,
      botToken: '',
      chatId: '987654321',
      fetcher: async (input) => {
        sellerCalls.push(String(input));
        return jsonResponse({ ok: true, result: { message_id: 1 } });
      },
    });
    expect(alertRes.ok).toBe(true);
    expect(sellerCalls).toEqual(['/ext/telegram/sendMessage']);

    // 2. Плавный fallback на api.telegram.org, если /ext/telegram ещё не включён на сервере
    const fallbackCalls: string[] = [];
    const postRes = await publishPostToTelegramChannel({
      botToken: '123456:ABCDEF_TEST_TOKEN',
      channelId: '@icase152',
      text: 'iPhone 16 Pro 256GB в наличии',
      useServerProxy: true,
      fetcher: async (input) => {
        const url = String(input);
        fallbackCalls.push(url);
        if (url.startsWith('/ext/telegram/')) {
          return spaHtmlFallbackResponse();
        }
        return jsonResponse({ ok: true, result: { message_id: 42 } });
      },
    });
    expect(postRes.ok).toBe(true);
    expect(fallbackCalls).toEqual([
      '/ext/telegram/sendMessage',
      'https://api.telegram.org/bot123456:ABCDEF_TEST_TOKEN/sendMessage',
    ]);
  });
});
