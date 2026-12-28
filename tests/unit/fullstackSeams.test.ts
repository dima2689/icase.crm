import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../src/api/client';
import {
  POS_SHOP_SETTINGS_COLUMNS,
  createPosSale,
  fetchShopSettings,
} from '../../src/api/pos';
import { performCashOperationAction } from '../../src/api/shifts';
import {
  OFFLINE_OUTBOX_FLUSHED_EVENT,
  OfflineQueuedOperationError,
  flushOutbox,
  getOutboxSnapshot,
  invokeIdempotentRpcWithOutbox,
  resetOutboxForTests,
} from '../../src/services/offlineOutbox';
import {
  isExtProxyMissingServerSecrets,
  isExtProxyRouteUnavailable,
  isWpMediaConfigured,
  testWordPressMediaAccess,
} from '../../src/services/woocommerce/wpMediaConfig';
import {
  resolveRealtimeInvalidationKeys,
  startSupabaseRealtimeSubscription,
  type SupabaseRealtimeClientLike,
} from '../../src/hooks/useSupabaseRealtimeSync';
import { enforceClientSecretHygiene } from '../../src/utils/clientSecretHygiene';
import {
  resetCachedExtProxyStatusForTests,
  setCachedExtProxyStatus,
} from '../../src/utils/extProxyAuth';
import { resetIdempotencyRegistryForTests } from '../../src/core/api/idempotencyGuard';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

describe('Full-Stack Integration Seams (WP Media Status, Realtime WS Sync, Narrow Settings & Offline Outbox RPC)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    enforceClientSecretHygiene(true);
    resetCachedExtProxyStatusForTests();
    resetOutboxForTests();
    resetIdempotencyRegistryForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('Seam 1: Honest WordPress Media Status & /ext/wp-media 503 Handling', () => {
    it('does not show false-positive configured status when local fields are empty and server hasWpCredentials is false', () => {
      expect(
        isWpMediaConfigured(
          { siteUrl: 'https://cms.icase52.ru', wpUsername: '', wpAppPassword: '', useServerProxy: true },
          { hasWpCredentials: false },
        ),
      ).toBe(false);

      expect(
        isWpMediaConfigured({
          siteUrl: 'https://cms.icase52.ru',
          wpUsername: '',
          wpAppPassword: '',
          useServerProxy: true,
        }),
      ).toBe(false);

      setCachedExtProxyStatus({
        ok: true,
        hasWpCredentials: true,
        hasTelegramBotToken: false,
      });

      expect(
        isWpMediaConfigured({
          siteUrl: 'https://cms.icase52.ru',
          wpUsername: '',
          wpAppPassword: '',
          useServerProxy: true,
        }),
      ).toBe(true);

      resetCachedExtProxyStatusForTests();
      expect(
        isWpMediaConfigured(
          {
            siteUrl: 'https://cms.icase52.ru',
            wpUsername: 'admin',
            wpAppPassword: 'xxxx xxxx xxxx',
            useServerProxy: false,
          },
          { hasWpCredentials: false },
        ),
      ).toBe(true);
    });

    it('surfaces structured 503 server proxy error when local credentials are empty, and falls back to direct WP REST when local credentials are provided', async () => {
      const server503Body = {
        error:
          'Серверные ключи WordPress Media ещё не настроены (сохраните логин и пароль приложения в Настройках → Сайт или задайте WP_APP_USER / WP_APP_PASSWORD).',
      };
      const raw503 = JSON.stringify(server503Body);
      const res503 = jsonResponse(server503Body, 503);

      expect(isExtProxyRouteUnavailable(res503, raw503)).toBe(false);
      expect(isExtProxyMissingServerSecrets(res503, raw503)).toBe(true);

      // 1) Пустые локальные поля -> честная ошибка 503 от серверного прокси
      const emptyCheck = await testWordPressMediaAccess(
        { siteUrl: 'https://cms.icase52.ru', wpUsername: '', wpAppPassword: '', useServerProxy: true },
        async () => jsonResponse(server503Body, 503),
      );
      expect(emptyCheck.ok).toBe(false);
      expect(emptyCheck.viaProxy).toBe(true);
      expect(emptyCheck.error).toContain('Серверные ключи WordPress Media ещё не настроены');

      // 2) Заполнены локальные поля -> бесшовный fallback на прямой WP REST API
      const calledUrls: string[] = [];
      const directFallbackCheck = await testWordPressMediaAccess(
        {
          siteUrl: 'https://cms.icase52.ru',
          wpUsername: 'icase_editor',
          wpAppPassword: 'abcd efgh ijkl mnop',
          useServerProxy: true,
        },
        async (input) => {
          const url = String(input);
          calledUrls.push(url);
          if (url.startsWith('/ext/wp-media')) {
            return jsonResponse(server503Body, 503);
          }
          return jsonResponse({
            id: 42,
            name: 'iCase Editor',
            slug: 'icase_editor',
            roles: ['administrator'],
            capabilities: { upload_files: true },
          });
        },
      );
      expect(directFallbackCheck.ok).toBe(true);
      expect(directFallbackCheck.viaProxy).toBe(false);
      expect(directFallbackCheck.userName).toBe('iCase Editor');
      expect(calledUrls).toEqual([
        '/ext/wp-media/users/me?context=edit',
        'https://cms.icase52.ru/wp-json/wp/v2/users/me?context=edit',
      ]);
    });
  });

  describe('Seam 2: Cross-Device WebSocket supabase_realtime -> TanStack Query Sync', () => {
    it('coalesces burst WAL events with debounce, ignores noise tables, and unsubscribes cleanly', () => {
      vi.useFakeTimers();
      const queryClient = new QueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      let capturedCallback: ((payload: { table?: string; eventType?: string }) => void) | null =
        null;
      const removeChannelSpy = vi.fn();

      const fakeChannel = {
        on: vi.fn((_type, _filter, cb) => {
          capturedCallback = cb;
          return {
            subscribe: vi.fn(() => fakeChannel),
          };
        }),
      };

      const fakeClient: SupabaseRealtimeClientLike = {
        channel: vi.fn(() => fakeChannel),
        removeChannel: removeChannelSpy,
      };

      const stop = startSupabaseRealtimeSubscription({
        queryClient,
        client: fakeClient,
        debounceMs: 350,
      });

      expect(capturedCallback).not.toBeNull();
      expect(resolveRealtimeInvalidationKeys('audit_log')).toEqual([]);

      // Пакетная кассовая транзакция из 5 таблиц + 1 шумовая таблица логов
      capturedCallback?.({ table: 'sales', eventType: 'INSERT' });
      capturedCallback?.({ table: 'sale_items', eventType: 'INSERT' });
      capturedCallback?.({ table: 'stock', eventType: 'UPDATE' });
      capturedCallback?.({ table: 'units', eventType: 'UPDATE' });
      capturedCallback?.({ table: 'cash_ops', eventType: 'INSERT' });
      capturedCallback?.({ table: 'audit_log', eventType: 'INSERT' });

      // До истечения 350 мс запросов ещё нет
      expect(invalidateSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(360);

      const invalidatedRoots = invalidateSpy.mock.calls.map(
        (call) => (call[0] as { queryKey: string[] }).queryKey[0],
      );
      // Каждый корневой ключ инвалидирован ровно 1 раз (дедупликация всплеска)
      expect(new Set(invalidatedRoots).size).toBe(invalidatedRoots.length);
      expect(invalidatedRoots).toEqual(
        expect.arrayContaining([
          'receipts',
          'shift',
          'shifts',
          'currentShift',
          'stock',
          'stockList',
          'posCatalog',
          'wooAdminState',
          'analytics-dashboard-raw',
        ]),
      );

      // Событие досылки offlineOutbox также инвалидирует кассовые и складские витрины
      invalidateSpy.mockClear();
      window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_FLUSHED_EVENT, { detail: { sentCount: 1 } }));
      vi.advanceTimersByTime(360);
      expect(invalidateSpy).toHaveBeenCalled();

      stop();
      expect(removeChannelSpy).toHaveBeenCalledWith(fakeChannel);
    });
  });

  describe('Seam 3: Narrow POS Settings Projection & Automatic Offline Outbox RPC Enqueue', () => {
    it('queries strictly the 8 receipt/POS columns on settings instead of select(*)', async () => {
      expect(POS_SHOP_SETTINGS_COLUMNS).toBe(
        'shop_name,city,address,phone,inn,require_shift,receipt_footer,device_warranty_months',
      );
      expect(POS_SHOP_SETTINGS_COLUMNS).not.toContain('*');
      expect(POS_SHOP_SETTINGS_COLUMNS).not.toContain('site_fields');
      expect(POS_SHOP_SETTINGS_COLUMNS).not.toContain('woo_sync_log');
      expect(POS_SHOP_SETTINGS_COLUMNS).not.toContain('fin_config');

      const selectSpy = vi.fn(() => ({
        limit: () => ({
          maybeSingle: async () => ({
            data: {
              shop_name: 'iCase Дзержинск',
              city: 'Дзержинск',
              address: 'пр-т Циолковского, 76',
              phone: '+7 (900) 000-00-00',
              inn: '524900000000',
              require_shift: true,
              receipt_footer: 'Спасибо за покупку в iCase',
              device_warranty_months: 12,
            },
            error: null,
          }),
        }),
      }));

      vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
        expect(table).toBe('settings');
        return { select: selectSpy } as unknown as ReturnType<typeof supabase.from>;
      }) as typeof supabase.from);

      const settings = await fetchShopSettings();
      expect(selectSpy).toHaveBeenCalledWith(POS_SHOP_SETTINGS_COLUMNS);
      expect(settings.shopName).toBe('iCase Дзержинск');
      expect(settings.deviceWarrantyMonths).toBe(12);
    });

    it('enqueues create_pos_sale_once and pos_shift_operation into offlineOutbox on network drop and replays idempotently via flushOutbox', async () => {
      let isNetworkDown = true;
      const executedRpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];

      vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'customers') {
          const chain: Record<string, unknown> = {};
          chain.select = () => chain;
          chain.is = () => chain;
          chain.eq = () => chain;
          chain.ilike = () => chain;
          chain.limit = () => chain;
          chain.update = () => chain;
          chain.insert = () => chain;
          chain.maybeSingle = async () => {
            if (isNetworkDown) {
              return { data: null, error: { message: 'TypeError: Failed to fetch' } };
            }
            return { data: { id: 'cust-online-1', name: 'Алексей', phone: '9991112233', discount: 0 }, error: null };
          };
          chain.single = async () => {
            if (isNetworkDown) {
              return { data: null, error: { message: 'TypeError: Failed to fetch' } };
            }
            return { data: { id: 'cust-online-1' }, error: null };
          };
          return chain as unknown as ReturnType<typeof supabase.from>;
        }
        return {} as unknown as ReturnType<typeof supabase.from>;
      }) as typeof supabase.from);

      vi.spyOn(supabase, 'rpc').mockImplementation((async (
        fn: string,
        args?: Record<string, unknown>,
      ) => {
        if (isNetworkDown) {
          return {
            data: null,
            error: { message: 'TypeError: Failed to fetch' },
          };
        }
        executedRpcs.push({ fn, args: (args ?? {}) as Record<string, unknown> });
        return {
          data: '11111111-2222-4333-8444-555555555555',
          error: null,
        };
      }) as unknown as typeof supabase.rpc);

      const saleReqId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
      await expect(
        createPosSale(
          {
            requestId: saleReqId,
            point: {
              id: 'pt-1',
              name: 'ЦУМ',
              city: 'Дзержинск',
              address: 'Гайдара, 61',
              cashWh: 'wh-1',
              isActive: true,
              sort: 1,
            },
            shiftId: 'shift-1',
            requireShift: true,
            items: [
              {
                cartId: 'line-1',
                kind: 'product',
                productId: 'prod-1',
                name: 'Чехол MagSafe',
                qty: 1,
                price: 1990,
                discount: 0,
              },
            ],
            payments: [{ method: 'cash', amount: 1990 }],
            tradeIn: { enabled: false, device: '', imei: '', amount: 0 },
            customerName: 'Алексей',
            customerPhone: '+7 (999) 111-22-33',
            total: 1990,
          },
          {
            id: 'staff-1',
            fullName: 'Кассир Тест',
            role: 'seller',
            pointId: 'pt-1',
            isActive: true,
          },
        ),
      ).rejects.toBeInstanceOf(OfflineQueuedOperationError);

      const cashReqId = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
      await expect(
        performCashOperationAction({
          requestId: cashReqId,
          pointId: 'pt-1',
          shiftId: 'shift-1',
          kind: 'in',
          amount: 5000,
          note: 'Размен в кассу',
        }),
      ).rejects.toThrow(/сохранена в офлайн-очередь/);

      // Бизнес-конфликт 409 НЕ должен попадать в офлайн-очередь
      vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({
        data: null,
        error: { code: 'P0001', status: 409, message: 'Товар уже продан' },
      } as unknown as Awaited<ReturnType<typeof supabase.rpc>>);
      const conflictRes = await invokeIdempotentRpcWithOutbox({
        requestId: 'cccccccc-dddd-4eee-8fff-000000000000',
        rpcName: 'create_pos_sale_once',
        title: 'Конфликтный чек',
        args: { p_request: 'cccccccc-dddd-4eee-8fff-000000000000' },
      });
      expect(conflictRes.error).toBeTruthy();

      const snapBeforeFlush = getOutboxSnapshot();
      expect(snapBeforeFlush.pendingCount).toBe(2);
      expect(snapBeforeFlush.items.map((i) => i.idempotencyKey)).toEqual([
        saleReqId,
        cashReqId,
      ]);

      // Сеть восстановилась — flushOutbox досылает обе операции с теми же p_request и подставляет клиента
      isNetworkDown = false;
      const flushRes = await flushOutbox({ silentNotifications: true });
      expect(flushRes.sentCount).toBe(2);
      expect(flushRes.remainingCount).toBe(0);
      expect(executedRpcs).toHaveLength(2);
      expect(executedRpcs[0].fn).toBe('create_pos_sale_once');
      expect(executedRpcs[0].args.p_request).toBe(saleReqId);
      expect((executedRpcs[0].args.p as Record<string, unknown>).p_customer).toBe('cust-online-1');
      expect(executedRpcs[1].fn).toBe('pos_shift_operation');
      expect(executedRpcs[1].args.p_request).toBe(cashReqId);
    });
  });
});
