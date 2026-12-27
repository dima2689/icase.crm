import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import type { StaffProfile, StockRow, StorePoint } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import {
  createDefaultMarketingConfig,
  loadMarketingConfig,
  resolveMarketingBotToken,
  saveMarketingConfig,
} from '../../src/features/marketing/marketingConfig';
import { PublishTelegramModal } from '../../src/features/marketing/PublishTelegramModal';
import {
  DEFAULT_TELEGRAM_ALERTS_CONFIG,
  loadTelegramAlertsConfig,
  notifyTelegramHighDiscount,
  notifyTelegramRefund,
  notifyTelegramShiftClose,
  notifyTelegramStockTransfer,
  parseTelegramChatIds,
  saveTelegramAlertsConfig,
  sendTelegramAlert,
  TELEGRAM_ALERTS_STORAGE_KEY,
  TELEGRAM_ALERTS_UPDATED_EVENT,
  TELEGRAM_MAX_MESSAGE_LENGTH,
  truncateTelegramHtmlSafely,
  validateTelegramChatTargets,
  verifyTelegramBotConnection,
} from '../../src/features/notifications/telegramBotService';
import { sanitizeCloudSlotPayload } from '../../src/features/settings/cloudConfigSync';
import { TelegramAlertsSettingsTab } from '../../src/pages/settings/TelegramAlertsSettingsTab';
import {
  enforceClientSecretHygieneForStaff,
  setClientSecretAccessBlocked,
} from '../../src/utils/clientSecretHygiene';

function renderWithProviders(ui: React.ReactElement, staff: StaffProfile = OWNER_STAFF) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <PermissionsProvider staff={staff}>{ui}</PermissionsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner-tg',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'store-soyuz',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
  is_owner: true,
};

const SELLER_STAFF: StaffProfile = {
  id: 'staff-seller-tg',
  email: 'seller@icase52.ru',
  fullName: 'Алексей Кассир',
  role: 'seller',
  pointId: 'store-soyuz',
  phone: '+7 (999) 111-22-33',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const STORES: StorePoint[] = [
  {
    id: 'store-soyuz',
    name: 'iCase ТЦ Союз',
    isActive: true,
  },
];

const SAMPLE_STOCK_ROW: StockRow = {
  rowId: 'unit:tg-1',
  productId: 'prod-16pro',
  unitId: 'tg-1',
  warehouseId: 'wh-main',
  warehouseName: 'Основной склад',
  pointId: 'store-soyuz',
  pointName: 'ТЦ Союз',
  categoryId: 'cat-phones',
  categoryName: 'Смартфоны Apple',
  model: 'Apple iPhone 16 Pro 256GB Natural Titanium',
  sku: 'IP16P-256-NT',
  barcode: '195949821899',
  imei: '354891234567891',
  imei2: '',
  serialNo: 'F2L1234567',
  codeDisplay: '354891234567891',
  isSerialized: true,
  conditionKind: 'new',
  rawCondition: 'new',
  memory: '256 ГБ',
  color: 'Natural Titanium',
  batteryHealth: null,
  kit: '',
  diagnostics: '',
  note: '',
  qty: 1,
  cost: 89000,
  price: 104990,
  status: 'in_stock',
  createdAt: '2026-12-27T08:00:00Z',
};

describe('Telegram Subsystem Zero-Hack Architecture (Pass #6)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    setClientSecretAccessBlocked(false);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setClientSecretAccessBlocked(false);
  });

  it('1. Seller role dispatches anti-fraud, Z-report, and stock transfer alerts via /ext/telegram/sendMessage after clientSecretHygiene scrubs raw botToken', async () => {
    // 1. Владелец настроил Telegram-уведомления (токен ушёл на сервер, hasServerBotToken = true)
    saveTelegramAlertsConfig({
      ...DEFAULT_TELEGRAM_ALERTS_CONFIG,
      enabled: true,
      botToken: '123456789:AAH_SUPER_SECRET_BOT_TOKEN_123456',
      chatId: '445566778',
      discountThresholdPercent: 10,
    });

    // 2. На кассе входит продавец -> clientSecretHygiene вычищает сырой botToken из localStorage
    enforceClientSecretHygieneForStaff(SELLER_STAFF);
    const sellerLoaded = loadTelegramAlertsConfig();
    expect(sellerLoaded.botToken).toBe('');
    expect(sellerLoaded.hasServerBotToken).toBe(true);

    const dispatchedCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      dispatchedCalls.push({ url, body: parsedBody });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    // 3. Продавец проводит возврат, высокую скидку, закрытие смены и перемещение склада
    notifyTelegramRefund({
      storeName: 'ТЦ Союз',
      cashierName: SELLER_STAFF.fullName,
      receiptNum: '1042',
      refundAmount: 4990,
      reason: 'Не подошёл чехол',
      items: [{ name: 'Silicone Case iPhone 16 Pro', qty: 1 }],
    });

    notifyTelegramHighDiscount({
      storeName: 'ТЦ Союз',
      cashierName: SELLER_STAFF.fullName,
      receiptNum: '1043',
      discountPercent: 15,
      discountAmountRub: 1500,
      finalTotalRub: 8500,
      items: [{ name: 'AirPods 4', qty: 1, finalLineRub: 8500, lineDiscountRub: 1500 }],
    });

    notifyTelegramShiftClose({
      storeName: 'ТЦ Союз',
      cashierName: SELLER_STAFF.fullName,
      shiftNum: '88',
      revenueTotal: 215000,
      cashSales: 95000,
      cardSales: 80000,
      sbpSales: 40000,
      tradeInTotal: 0,
      receiptsCount: 6,
      refundsTotal: 4990,
      countedCash: 90010,
      expectedCash: 90010,
    });

    notifyTelegramStockTransfer({
      fromLocation: 'Основной склад',
      toLocation: 'Витрина ТЦ Союз',
      staffName: SELLER_STAFF.fullName,
      docNum: 'TR-501',
      items: [{ model: 'iPhone 16 Pro 256GB', code: '354891234567891', qty: 1 }],
      totalUnits: 1,
    });

    await waitFor(() => {
      expect(dispatchedCalls).toHaveLength(4);
    });

    for (const call of dispatchedCalls) {
      expect(call.url).toBe('/ext/telegram/sendMessage');
      expect(call.body.chat_id).toBe('445566778');
    }
    expect(String(dispatchedCalls[0].body.text)).toContain('Возврат чека №1042');
    expect(String(dispatchedCalls[1].body.text)).toContain('Высокая скидка');
    expect(String(dispatchedCalls[2].body.text)).toContain('Закрытие смены №88');
    expect(String(dispatchedCalls[3].body.text)).toContain('Перемещение товаров');

    // 4. Выключение тумблера onStockTransfer полностью останавливает отправку перемещений
    setClientSecretAccessBlocked(false);
    saveTelegramAlertsConfig({
      ...loadTelegramAlertsConfig(),
      events: {
        ...loadTelegramAlertsConfig().events,
        onStockTransfer: false,
      },
    });
    enforceClientSecretHygieneForStaff(SELLER_STAFF);

    notifyTelegramStockTransfer({
      fromLocation: 'Основной склад',
      toLocation: 'Витрина ТЦ Союз',
      staffName: SELLER_STAFF.fullName,
      docNum: 'TR-502',
      items: [{ model: 'iPhone 16 Pro 256GB', qty: 1 }],
      totalUnits: 1,
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(dispatchedCalls).toHaveLength(4);
  });

  it('2. Cloud sync strips plaintext botToken and customBotToken while preserving hasServerBotToken boolean metadata', () => {
    const sanitizedAlerts = sanitizeCloudSlotPayload('telegram_alerts', {
      enabled: true,
      botToken: '123456789:AAH_LIVE_SECRET_TOKEN_VALUE',
      chatId: '123456789',
      discountThresholdPercent: 12,
    }) as Record<string, unknown>;

    expect(sanitizedAlerts.botToken).toBe('');
    expect(sanitizedAlerts.hasServerBotToken).toBe(true);
    expect(sanitizedAlerts.chatId).toBe('123456789');

    const sanitizedMarketing = sanitizeCloudSlotPayload('marketing_config', {
      channelId: '@iCase152',
      customBotToken: '987654321:BBG_LIVE_CHANNEL_SECRET_VALUE',
      storeName: 'iCase',
    }) as Record<string, unknown>;

    expect(sanitizedMarketing.customBotToken).toBe('');
    expect(sanitizedMarketing.hasServerBotToken).toBe(true);
    expect(sanitizedMarketing.channelId).toBe('@iCase152');
  });

  it('3. Normalizes t.me links to @handles, validates Chat IDs, and truncates >4096-char HTML without breaking tags', () => {
    expect(
      parseTelegramChatIds(
        'https://t.me/iCase152, t.me/icase_dzr/ ; -1001987654321 123456789',
      ),
    ).toEqual(['@iCase152', '@icase_dzr', '-1001987654321', '123456789']);

    const savedMkt = saveMarketingConfig({
      ...createDefaultMarketingConfig(),
      channelId: 'https://t.me/iCase152?start=1',
    });
    expect(savedMkt.channelId).toBe('@iCase152');

    const validation = validateTelegramChatTargets('123456789, @iCase152, channel_without_at, 99');
    expect(validation.validIds).toEqual(['123456789', '@iCase152']);
    expect(validation.invalidIds).toEqual(['channel_without_at', '99']);

    // Длинное HTML-сообщение (> 4096 симв.) с вложенными тегами <b> и <code>
    const hugeLines = Array.from(
      { length: 140 },
      (_, idx) => `• <b>Apple iPhone 16 Pro Max 256GB #${idx + 1}</b> — <code>354891234567${String(idx).padStart(3, '0')}</code> &amp; аксессуар`,
    ).join('\n');
    expect(hugeLines.length).toBeGreaterThan(TELEGRAM_MAX_MESSAGE_LENGTH);

    const truncated = truncateTelegramHtmlSafely(`🚨 <b>Крупный документ</b>\n${hugeLines}`);
    expect(truncated.length).toBeLessThanOrEqual(TELEGRAM_MAX_MESSAGE_LENGTH);
    expect(truncated.endsWith('… (сокращено)')).toBe(true);

    // Проверяем баланс открывающих и закрывающих тегов <b> и <code>
    const openB = (truncated.match(/<b>/g) ?? []).length;
    const closeB = (truncated.match(/<\/b>/g) ?? []).length;
    const openCode = (truncated.match(/<code>/g) ?? []).length;
    const closeCode = (truncated.match(/<\/code>/g) ?? []).length;
    expect(openB).toBe(closeB);
    expect(openCode).toBe(closeCode);
  });

  it('4. verifyTelegramBotConnection checks /ext/telegram/getMe and sendTelegramAlert falls back to fresh override token if proxy holds stale 401 token', async () => {
    const verifyRes = await verifyTelegramBotConnection({
      useServerProxy: true,
      fetcher: async (input) => {
        expect(String(input)).toBe('/ext/telegram/getMe');
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              id: 77889900,
              is_bot: true,
              first_name: 'iCase Антифрод',
              username: 'icase_antifraud_bot',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    expect(verifyRes.ok).toBe(true);
    expect(verifyRes.viaProxy).toBe(true);
    expect(verifyRes.bot?.username).toBe('icase_antifraud_bot');

    // Stale 401 on proxy with explicit fresh botToken override -> seamless direct fallback
    const attemptedUrls: string[] = [];
    const sendRes = await sendTelegramAlert('<b>Тест нового токена</b>', {
      enabled: true,
      botToken: 'bot99887766:AAH_FRESH_VALID_TOKEN_123456',
      chatId: '123456789',
      useServerProxy: true,
      fetcher: async (input) => {
        const url = String(input);
        attemptedUrls.push(url);
        if (url.startsWith('/ext/telegram/')) {
          return new Response(
            JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    expect(sendRes.ok).toBe(true);
    expect(attemptedUrls).toEqual([
      '/ext/telegram/sendMessage',
      'https://api.telegram.org/bot99887766:AAH_FRESH_VALID_TOKEN_123456/sendMessage',
    ]);
  });

  it('5. TelegramAlertsSettingsTab and PublishTelegramModal work cleanly across workstations without false "token missing" prompts', async () => {
    // Эмулируем второй компьютер (облако прислало настройки с hasServerBotToken: true и пустым локальным botToken)
    window.localStorage.setItem(
      TELEGRAM_ALERTS_STORAGE_KEY,
      JSON.stringify({
        ...DEFAULT_TELEGRAM_ALERTS_CONFIG,
        enabled: true,
        botToken: '',
        hasServerBotToken: true,
        chatId: '123456789',
      }),
    );
    saveMarketingConfig({
      ...loadMarketingConfig(),
      channelId: 'https://t.me/iCase152',
      customBotToken: '',
      hasServerBotToken: true,
    });

    expect(resolveMarketingBotToken().source).toBe('server_proxy');
    expect(resolveMarketingBotToken().hasServerToken).toBe(true);

    renderWithProviders(
      <TelegramAlertsSettingsTab
        staff={OWNER_STAFF}
        stores={STORES}
        selectedStoreId="store-soyuz"
      />,
    );

    expect(screen.getByText(/Активно · чатов: 1/)).toBeTruthy();
    expect(screen.getByText(/AES-256-GCM прокси активен/)).toBeTruthy();
    expect(screen.getByText(/Перемещение между точками и складами/)).toBeTruthy();

    // Реактивное обновление вкладки при приходе события облачной гидрации
    act(() => {
      window.localStorage.setItem(
        TELEGRAM_ALERTS_STORAGE_KEY,
        JSON.stringify({
          ...loadTelegramAlertsConfig(),
          chatId: '123456789, 987654321',
        }),
      );
      window.dispatchEvent(new CustomEvent(TELEGRAM_ALERTS_UPDATED_EVENT));
    });

    await waitFor(() => {
      expect(screen.getByText(/Активно · чатов: 2/)).toBeTruthy();
    });

    // Открываем PublishTelegramModal на втором ПК / у кладовщика без локального токена
    renderWithProviders(
      <PublishTelegramModal
        row={SAMPLE_STOCK_ROW}
        opened
        onClose={() => undefined}
      />,
    );

    expect(screen.getByText('@iCase152')).toBeTruthy();
    expect(screen.queryByText(/Быстрое подключение Telegram-канала/)).toBeNull();

    // Проверяем валидацию некорректного Chat ID в TelegramAlertsSettingsTab
    const chatInput = screen.getByLabelText('Chat ID получателей (через запятую)');
    fireEvent.change(chatInput, { target: { value: 'invalid_handle_no_at' } });
    expect(screen.getByText(/Проверьте формат: invalid_handle_no_at/)).toBeTruthy();
  });
});
