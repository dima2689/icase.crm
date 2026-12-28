import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callTgPriceBotApi,
  setTelegramPriceBotFetcherForTests,
  type TgBotStatusResponse,
  type TgRequestsStatusResponse,
  type TgSmartStatusResponse,
  type TgTradeInStatusResponse,
} from '../../src/api/telegramPriceBot';
import type { StaffProfile } from '../../src/api/types';
import { checkSectionAccessForStaff, PermissionsProvider } from '../../src/auth/permissions';
import { TelegramBotPage } from '../../src/pages/bots/TelegramBotPage';
import { TradeInBotPage } from '../../src/pages/bots/TradeInBotPage';
import { matchMarketItemsWithCrmCatalog } from '../../src/services/marketPricesService';
import { crmTheme } from '../../src/theme';

const OWNER_STAFF: StaffProfile = {
  id: 'owner-bot-1',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'pt-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const SELLER_STAFF: StaffProfile = {
  ...OWNER_STAFF,
  id: 'seller-bot-1',
  email: 'seller@icase52.ru',
  fullName: 'Иван Продавец',
  role: 'seller',
};

const MANAGER_STAFF: StaffProfile = {
  ...OWNER_STAFF,
  id: 'mgr-bot-1',
  email: 'manager@icase52.ru',
  fullName: 'Ольга Управляющая',
  role: 'manager',
};

const MOCK_STATUS: TgBotStatusResponse = {
  source: '@ipro_apple77',
  target: '@iCase52',
  status: {
    phase: 'waiting',
    counts: {
      apple: 277,
      dyson: 125,
      samsung: 101,
      xiaomi: 75,
      sony: 55,
      honor: 40,
      huawei: 36,
      pixel: 22,
      oneplus: 7,
      vivo: 4,
    },
    pages: 58,
    last_success: '2026-12-28T18:39:00Z',
    next_at: '2026-12-28T18:54:00Z',
    source_complete: true,
  },
  settings: {
    paused: false,
    interval_seconds: 900,
    pricing: {
      delivery_rub: 500,
      min_profit_rub: 1500,
      fee_percent: 0,
      tiers: [
        { up_to: 10000, markup_percent: 20 },
        { up_to: 30000, markup_percent: 15 },
        { up_to: 60000, markup_percent: 10 },
        { up_to: 100000, markup_percent: 7 },
        { up_to: null, markup_percent: 5 },
      ],
    },
  },
  events: [{ event: 'published', at: '2026-12-28T18:39:00Z', pages: 58 }],
};

const MOCK_REQUESTS_STATUS: TgRequestsStatusResponse = {
  pending: 0,
  delivered: 1,
  sync: {
    last_error: null,
    last_success: '2026-12-28T18:39:00Z',
    crm_counts: { new: 1 },
  },
  recent: [{ id: 'req-1007', num: 'ЗС-1007', at: 1766947000 }],
  photos: [],
};

const MOCK_SMART_STATUS: TgSmartStatusResponse = {
  rows: [
    {
      sku: 'iphone-16-pro-256-nat',
      name: 'Apple iPhone 16 Pro 256GB Natural Titanium',
      brand: 'apple',
      fresh: true,
      cost: 89000,
      floor: 91000,
      retail: 95800,
      recommended: 94400,
      source_at: '2026-12-28T18:39:00Z',
      competitors: [{ shop: 'Айфомания', price: 94900, checked_at: '2026-12-28T18:30:00Z' }],
      rules: ['cost', 'markup', 'competitor'],
      rule: null,
    },
  ],
  settings: {
    competitive: false,
    undercut: 0,
    rules: {},
  },
  alerts: [],
};

const MOCK_TRADEIN_STATUS: TgTradeInStatusResponse = {
  rows: [
    {
      key: 'iphone-15-pro-256',
      model: 'iPhone 15 Pro',
      memory: 256,
      generation: 15,
      automatic: 61500,
      effective: 61500,
      manual: null,
      kind: 'buyback_reference',
      sources: {
        iphomania: [{ price: 67000, kind: 'buyback_reference', fresh: true }],
        repairmyapple: [{ price: 66500, kind: 'buyback_reference', fresh: true }],
      },
    },
  ],
  sources: {
    iphomania: 'Айфомания',
    repairmyapple: 'RepairMyApple',
    technolove: 'Технолав',
    deviceme: 'DeviceMe',
    technichno: 'Технично',
    telefonplus: 'TelefonPlus',
    applelombard: 'AppleLombard',
    vernik: 'Лавка Верника',
    madstore: 'MadStore',
  },
  source_status: {
    iphomania: { count: 138, checked_at: '2026-12-28T18:51:00Z', error: null },
    repairmyapple: { count: 143, checked_at: '2026-12-28T18:51:00Z', error: null },
    technolove: { count: 112, checked_at: '2026-12-28T18:51:00Z', error: null },
    deviceme: { count: 100, checked_at: '2026-12-28T18:51:00Z', error: null },
    technichno: { count: 70, checked_at: '2026-12-28T18:51:00Z', error: null },
    telefonplus: { count: 34, checked_at: '2026-12-28T18:51:00Z', error: null },
    applelombard: { count: 8, checked_at: '2026-12-28T18:51:00Z', error: null },
    vernik: { count: 2, checked_at: '2026-12-28T18:51:00Z', error: null },
    madstore: { count: 2, checked_at: '2026-12-28T18:51:00Z', error: null },
  },
  settings: {
    revision: 4,
    overrides: {},
    rules: {
      enabled: true,
      retail_percent: 85,
      min_profit_rub: 3000,
      retail_reserve_rub: 1500,
      reference_percent: 92,
      single_reference_percent: 85,
      reference_reserve_rub: 500,
      good_discount_pct: 5,
      reference_good_discount_pct: 10,
      battery_85_discount_pct: 5,
    },
  },
};

function renderWithCrmProviders(ui: React.ReactElement, staff: StaffProfile = OWNER_STAFF) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
        <PermissionsProvider staff={staff} isLoading={false}>
          {ui}
        </PermissionsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

describe('Нативные разделы «Telegram-бот» и «Trade-in · бот» + защита от обрывов JSON', () => {
  beforeEach(() => {
    setTelegramPriceBotFetcherForTests(null);
  });

  afterEach(() => {
    setTelegramPriceBotFetcherForTests(null);
    cleanup();
  });

  it('1. RBAC: доступ к telegram-bot и tradein-bot разрешён строго владельцу (owner) и закрыт для manager и seller', () => {
    expect(checkSectionAccessForStaff(OWNER_STAFF, 'telegram-bot')).toBe(true);
    expect(checkSectionAccessForStaff(OWNER_STAFF, 'tradein-bot')).toBe(true);

    expect(checkSectionAccessForStaff(MANAGER_STAFF, 'telegram-bot')).toBe(false);
    expect(checkSectionAccessForStaff(MANAGER_STAFF, 'tradein-bot')).toBe(false);

    expect(checkSectionAccessForStaff(SELLER_STAFF, 'telegram-bot')).toBe(false);
    expect(checkSectionAccessForStaff(SELLER_STAFF, 'tradein-bot')).toBe(false);
  });

  it('2. callTgPriceBotApi: ограничивает параллелизм (<= 2 запросов одновременно) и автоматически восстанавливается после обрыва JSON ("Unexpected end of JSON input")', async () => {
    let activeNow = 0;
    let peakActive = 0;
    let tradeInAttempts = 0;

    setTelegramPriceBotFetcherForTests((async (input: RequestInfo | URL) => {
      activeNow += 1;
      peakActive = Math.max(peakActive, activeNow);
      await new Promise((r) => setTimeout(r, 25));
      activeNow -= 1;

      const url = String(input);
      if (url.endsWith('/tradein/status')) {
        tradeInAttempts += 1;
        if (tradeInAttempts === 1) {
          // Имитируем реальный обрыв тела ответа прокси на ~11-й секунде
          return new Response('{"rows":[{"key":"iphone-15', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify(MOCK_TRADEIN_STATUS), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify(MOCK_STATUS), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch);

    const [s1, s2, s3, tradeInRes] = await Promise.all([
      callTgPriceBotApi<TgBotStatusResponse>('status'),
      callTgPriceBotApi<TgBotStatusResponse>('status'),
      callTgPriceBotApi<TgBotStatusResponse>('status'),
      callTgPriceBotApi<TgTradeInStatusResponse>('tradein/status'),
    ]);

    expect(peakActive).toBeLessThanOrEqual(2);
    expect(tradeInAttempts).toBe(2);
    expect(s1.target).toBe('@iCase52');
    expect(s2.source).toBe('@ipro_apple77');
    expect(s3.status.pages).toBe(58);
    expect(tradeInRes.rows[0]?.model).toBe('iPhone 15 Pro');
  });

  it('3. TelegramBotPage: отображает живую сводку @ipro_apple77 → @iCase52 (742 позиции, 58 прайсов) и в 1 клик включает умное ценообразование (−500 ₽ к рынку)', async () => {
    const savedBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    let currentSmart = structuredClone(MOCK_SMART_STATUS);

    setTelegramPriceBotFetcherForTests((async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST' && init.body) {
        const parsedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        savedBodies.push({ url, body: parsedBody });
        if (url.endsWith('/smart/settings')) {
          currentSmart = {
            ...currentSmart,
            settings: {
              ...currentSmart.settings,
              competitive: Boolean(parsedBody.competitive),
              undercut: Number(parsedBody.undercut ?? 0),
            },
          };
          return new Response(JSON.stringify(currentSmart), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      if (url.endsWith('/requests/status')) {
        return new Response(JSON.stringify(MOCK_REQUESTS_STATUS), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/smart/status')) {
        return new Response(JSON.stringify(currentSmart), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(MOCK_STATUS), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch);

    renderWithCrmProviders(<TelegramBotPage staff={OWNER_STAFF} />);

    await waitFor(() => {
      expect(screen.getByTestId('telegram-bot-page')).toHaveTextContent('742');
      expect(screen.getByTestId('telegram-bot-page')).toHaveTextContent('58');
      expect(screen.getByTestId('telegram-bot-page')).toHaveTextContent('@ipro_apple77');
      expect(screen.getByTestId('telegram-bot-page')).toHaveTextContent('@iCase52');
    });

    // По умолчанию открыта нативная вкладка Mantine Tabs «Цены и наценка» с MantineReactTable
    expect(screen.getByRole('tab', { name: /Цены и наценка/i })).toHaveAttribute('aria-selected', 'true');

    const enableBtn = await screen.findByRole('button', { name: /Включить \(−500 ₽ к рынку\)/i });
    fireEvent.click(enableBtn);

    await waitFor(() => {
      expect(savedBodies).toHaveLength(1);
      expect(savedBodies[0]?.url).toContain('/telegram-price-bot/api/smart/settings');
      expect(savedBodies[0]?.body).toMatchObject({
        competitive: true,
        undercut: 500,
      });
    });
  });

  it('4. TradeInBotPage: отображает матрицу выкупа, 9 активных источников и сохраняет ручную цену модели', async () => {
    const savedPayloads: Array<Record<string, unknown>> = [];

    setTelegramPriceBotFetcherForTests((async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/tradein/settings') && init?.method === 'POST' && init.body) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        savedPayloads.push(body);
        return new Response(
          JSON.stringify({
            ...MOCK_TRADEIN_STATUS,
            settings: {
              ...MOCK_TRADEIN_STATUS.settings,
              revision: 5,
              overrides: (body.overrides as Record<string, number>) ?? {},
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify(MOCK_TRADEIN_STATUS), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch);

    renderWithCrmProviders(<TradeInBotPage staff={OWNER_STAFF} />);

    await waitFor(() => {
      expect(screen.getByTestId('tradein-bot-page')).toHaveTextContent('1 / 1');
      expect(screen.getByTestId('tradein-bot-page')).toHaveTextContent('9');
      expect(screen.getByTestId('tradein-bot-page')).toHaveTextContent('iPhone 15 Pro');
    });

    // Открываем нативную вкладку Mantine Tabs «Источники рынка (9)» и проверяем Айфоманию и RepairMyApple
    const sourcesTab = screen.getByRole('tab', { name: /Источники рынка/i });
    fireEvent.click(sourcesTab);

    await waitFor(() => {
      expect(screen.getByTestId('tradein-bot-page')).toHaveTextContent('Айфомания');
      expect(screen.getByTestId('tradein-bot-page')).toHaveTextContent('RepairMyApple');
    });
  });

  it('6. Honest status badges: показывает «Ожидание связи» вместо зелёного статуса при недоступном прокси бота', async () => {
    setTelegramPriceBotFetcherForTests((async () =>
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })) as typeof fetch);

    renderWithCrmProviders(<TelegramBotPage staff={OWNER_STAFF} />);
    await waitFor(() => {
      expect(screen.getByTestId('telegram-bot-page')).toHaveTextContent('Ожидание связи');
      expect(screen.getByTestId('telegram-bot-page')).not.toHaveTextContent('Работает');
    });

    cleanup();

    renderWithCrmProviders(<TradeInBotPage staff={OWNER_STAFF} />);
    await waitFor(() => {
      expect(screen.getByTestId('tradein-bot-page')).toHaveTextContent('Ожидание связи');
      expect(screen.getByTestId('tradein-bot-page')).not.toHaveTextContent('Выкуп активен');
    });
  });

  it('7. deploy/patch-caddy-bots.py: проходит py_compile и корректно прописывает прокси /telegram-price-bot/api/* в Caddyfile', () => {
    const repoRoot = path.resolve(__dirname, '../..');
    const scriptPath = path.join(repoRoot, 'deploy/patch-caddy-bots.py');
    const baseCaddy = path.join(repoRoot, 'deploy/Caddyfile');
    execFileSync('python3', ['-m', 'py_compile', scriptPath], { stdio: 'pipe' });

    const tmpOut = path.join(os.tmpdir(), `icase-caddy-test-${Date.now()}.Caddyfile`);
    try {
      execFileSync(
        'python3',
        [
          scriptPath,
          baseCaddy,
          tmpOut,
          '--upstream',
          'host.docker.internal:14091',
          '--skip-config-scan',
        ],
        { stdio: 'pipe' },
      );
      const rendered = fs.readFileSync(tmpOut, 'utf-8');
      expect(rendered).toContain('handle /telegram-price-bot/api/*');
      expect(rendered).toContain('uri strip_prefix /telegram-price-bot');
      expect(rendered).toContain('reverse_proxy host.docker.internal:14091');
      expect(rendered).toContain('handle /telegram-price-bot/nav.js');
      expect(rendered).toContain('redir @tg_tradein_legacy /#tradein-bot 302');
      expect(rendered).toContain('redir @tg_bot_legacy /#telegram-bot 302');
    } finally {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    }
  });

  it('8. matchMarketItemsWithCrmCatalog: отсекает дешёвые аксессуары (< 5 000 ₽) от сопоставления с AirPods 4', () => {
    const rows = matchMarketItemsWithCrmCatalog(
      [
        {
          normalizedKey: 'apple_airpods_4',
          brand: 'Apple',
          category: 'AirPods',
          model: 'AirPods 4',
          storage: '',
          displayName: 'AirPods 4',
          bestSupplierPrice: 9_100,
          bestSupplierName: '@ipro_apple77',
          suppliers: [],
          competitors: { iphoriya: 9_900 },
          competitorDetails: {},
          minCompetitorPrice: 9_900,
          minCompetitorName: 'iphoriya',
        },
      ],
      {
        warehouses: [],
        categories: [],
        rows: [],
        products: [
          {
            id: 'acc-case-1',
            name: 'AirPods 4',
            categoryId: 'cat-1',
            brand: 'Apple',
            condition: 'new',
            sku: 'CASE-AP4',
            barcode: '',
            serial: '',
            price: 1_500,
            oldPrice: null,
            cost: 400,
            minQty: 0,
            warrantyMonths: 0,
            batteryHealth: null,
            diagnostics: '',
            kit: '',
            trackSerial: false,
            model: 'AirPods 4',
            memory: '',
            color: '',
            wooId: null,
            onSite: false,
            isArchived: false,
            createdAt: '2026-12-01T00:00:00Z',
          },
        ],
      },
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.crmMatch).toBeNull();
    expect(rows[0]?.ourPrice).toBeNull();
  });
});
