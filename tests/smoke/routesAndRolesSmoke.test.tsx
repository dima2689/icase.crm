import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfile, StorePoint } from '../../src/api/types';
import { normalizeApiUser } from '../../src/core/api';
import { crmTheme } from '../../src/theme';
import staffGolden from '../fixtures/golden-api/staff-profiles.golden.json';

const TEST_STORE: StorePoint = {
  id: 'pt-soyuz',
  name: 'ТЦ Союз',
  address: 'Дзержинск, пр-т Циолковского, 76',
  phone: '+79990001122',
  cashWh: 'wh-soyuz-retail',
  serviceWh: 'wh-soyuz-service',
  singleShop: false,
  sort: 1,
  isActive: true,
};

const SECRET_COST_RUB = 58321;

const TABLE_FIXTURES: Record<string, unknown[]> = {
  points: [
    {
      id: 'pt-soyuz',
      name: 'ТЦ Союз',
      address: 'Дзержинск, пр-т Циолковского, 76',
      phone: '+79990001122',
      cash_wh: 'wh-soyuz-retail',
      service_wh: 'wh-soyuz-service',
      single_shop: false,
      sort: 1,
      is_active: true,
    },
  ],
  warehouses: [
    {
      id: 'wh-soyuz-retail',
      name: 'Витрина ТЦ Союз',
      kind: 'retail',
      address: 'ТЦ Союз',
      point_id: 'pt-soyuz',
      is_active: true,
    },
    {
      id: 'wh-soyuz-service',
      name: 'Сервис ТЦ Союз',
      kind: 'service',
      address: 'ТЦ Союз',
      point_id: 'pt-soyuz',
      is_active: true,
    },
  ],
  categories: [
    {
      id: 'cat-apple',
      name: 'Смартфоны Apple',
      parent_id: null,
      is_device: true,
      is_used: false,
    },
  ],
  suppliers: [
    {
      id: 'sup-1',
      name: 'Опт Поставка',
      phone: '+79991112233',
      contact: 'Менеджер',
    },
  ],
  products: [
    {
      id: 'prod-15pro-256',
      name: 'Apple iPhone 15 Pro 256GB Natural Titanium',
      category_id: 'cat-apple',
      brand: 'Apple',
      condition: 'Новый',
      sku: 'MTUX3ZP/A',
      barcode: '0195949040764',
      price: 74990,
      old_price: null,
      cost: SECRET_COST_RUB,
      min_qty: 1,
      warranty_months: 12,
      track_serial: true,
      model: 'Apple iPhone 15 Pro',
      memory: '256GB',
      color: 'Natural Titanium',
      on_site: true,
      is_archived: false,
      created_at: '2026-12-20T10:00:00Z',
    },
  ],
  units: [
    {
      id: 'unit-15pro-1',
      product_id: 'prod-15pro-256',
      imei: '356914180000129',
      imei2: '',
      serial_no: 'F2LX8K9Q12',
      warehouse_id: 'wh-soyuz-retail',
      status: 'in_stock',
      condition: 'Новый',
      battery_health: 100,
      price: 74990,
      cost: SECRET_COST_RUB,
      kit: 'Полный комплект',
      note: '',
      on_site: true,
      created_at: '2026-12-20T10:00:00Z',
    },
  ],
  stock_balances: [],
  stock_docs: [],
  stock_doc_lines: [],
  shifts: [
    {
      id: 'shift-101',
      num: '101',
      point_id: 'pt-soyuz',
      status: 'open',
      opened_at: new Date().toISOString(),
      opened_by: 'emp-owner-001',
      open_cash: 5000,
      expected_cash: 5000,
      closed_at: null,
    },
  ],
  cash_ops: [],
  sales: [],
  sale_items: [],
  sale_payments: [],
  returns: [],
  repairs: [
    {
      id: 'rep-1',
      num: 'R-101',
      point_id: 'pt-soyuz',
      customer_id: 'cust-1',
      device: 'Apple iPhone 14 Pro',
      imei: '350069706647923',
      problem: 'Замена дисплея',
      kit: 'Без коробки',
      appearance: 'Хорошее',
      status: 'work',
      master: 'Мастер',
      diagnosis: 'Требуется замена дисплея',
      estimate: 14900,
      approved: true,
      approved_sum: 14900,
      final_price: null,
      warranty_days: 30,
      created_at: '2026-12-26T12:00:00Z',
    },
  ],
  repair_works: [],
  repair_parts: [],
  preorders: [
    {
      id: 'po-1',
      num: 'PO-101',
      point_id: 'pt-soyuz',
      customer_id: 'cust-1',
      product_id: 'prod-15pro-256',
      item_name: 'Apple iPhone 15 Pro 256GB Natural Titanium',
      qty: 1,
      price: 74990,
      prepay: 5000,
      status: 'new',
      note: '',
      created_at: '2026-12-26T11:00:00Z',
    },
  ],
  customers: [
    {
      id: 'cust-1',
      name: 'Алексей Клиентов',
      phone: '9041112233',
      discount: 0,
      note: '',
      created_at: '2026-12-01T10:00:00Z',
    },
  ],
  staff: [
    staffGolden.owner,
    staffGolden.seller,
  ],
  settings: [],
};

let activeSmokeProfile: StaffProfile = normalizeApiUser(staffGolden.owner);

function createChainablePostgrestBuilder(rows: unknown[]) {
  let singleMode: 'none' | 'single' | 'maybeSingle' = 'none';
  const builder: Record<string, unknown> = {};
  const chainMethods = [
    'select',
    'eq',
    'neq',
    'in',
    'not',
    'is',
    'gt',
    'gte',
    'lt',
    'lte',
    'ilike',
    'like',
    'or',
    'order',
    'limit',
    'range',
    'insert',
    'update',
    'upsert',
    'delete',
  ];
  for (const method of chainMethods) {
    builder[method] = () => builder;
  }
  builder.single = () => {
    singleMode = 'single';
    return builder;
  };
  builder.maybeSingle = () => {
    singleMode = 'maybeSingle';
    return builder;
  };
  builder.then = (
    onFulfilled?: (val: { data: unknown; error: null; count: number }) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => {
    const payload =
      singleMode === 'none'
        ? { data: rows, error: null, count: rows.length }
        : { data: rows[0] ?? null, error: null, count: rows.length > 0 ? 1 : 0 };
    return Promise.resolve(payload).then(onFulfilled, onRejected);
  };
  return builder;
}

vi.mock('../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/client')>();
  const mockSupabase = {
    auth: {
      getSession: vi.fn(async () => ({
        data: {
          session: {
            access_token: 'smoke-test-jwt',
            user: {
              id: activeSmokeProfile.id,
              email: activeSmokeProfile.email,
              user_metadata: { full_name: activeSmokeProfile.fullName },
              app_metadata: { role: activeSmokeProfile.role },
            },
          },
        },
        error: null,
      })),
      getUser: vi.fn(async () => ({
        data: {
          user: {
            id: activeSmokeProfile.id,
            email: activeSmokeProfile.email,
          },
        },
        error: null,
      })),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
      signOut: vi.fn(async () => ({ error: null })),
    },
    from: vi.fn((table: string) => {
      const rows = TABLE_FIXTURES[table] ?? [];
      if (activeSmokeProfile.role === 'seller' && (table === 'products' || table === 'units')) {
        // Симулируем ответ БД без колонки себестоимости для роли seller + проверяем защиту UI
        return createChainablePostgrestBuilder(
          rows.map((r) => ({ ...(r as Record<string, unknown>), cost: null })),
        );
      }
      return createChainablePostgrestBuilder(rows);
    }),
    rpc: vi.fn(async (fnName: string) => {
      if (fnName === 'costs_products' && activeSmokeProfile.role === 'owner') {
        return { data: [{ id: 'prod-15pro-256', cost: SECRET_COST_RUB }], error: null };
      }
      if (fnName === 'costs_units' && activeSmokeProfile.role === 'owner') {
        return { data: [{ id: 'unit-15pro-1', cost: SECRET_COST_RUB }], error: null };
      }
      if (fnName === 'api_cols') {
        return { data: {}, error: null };
      }
      return { data: [], error: null };
    }),
    functions: {
      invoke: vi.fn(async () => ({ data: { ok: true, items: [] }, error: null })),
    },
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(async () => ({ data: { path: 'test.jpg' }, error: null })),
        getPublicUrl: vi.fn(() => ({ data: { publicUrl: 'https://crm.local/test.jpg' } })),
        createSignedUrl: vi.fn(async () => ({
          data: { signedUrl: 'https://crm.local/test.jpg' },
          error: null,
        })),
      })),
    },
  };

  return {
    ...actual,
    supabase: mockSupabase,
    resolveAllowedColumns: vi.fn(async () => ({})),
  };
});

vi.mock('../../src/api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/auth')>();
  return {
    ...actual,
    fetchStartupAuthContext: vi.fn(async () => ({
      staff: activeSmokeProfile,
      points: [TEST_STORE],
    })),
    signOutStaff: vi.fn(async () => undefined),
  };
});

import { App } from '../../src/App';
import { PermissionsProvider } from '../../src/auth/permissions';
import { OpenShiftModal } from '../../src/components/shifts/ShiftModals';
import { QuickPreorderModal } from '../../src/features/preorders/QuickPreorderModal';
import { TradeInCalculatorModal } from '../../src/features/tradein/TradeInCalculatorModal';
import { CreateRepairModal } from '../../src/pages/repairs/CreateRepairModal';

function makeSmokeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: Infinity,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
      },
    },
  });
}

function navigateToHashRoute(routePath: string): void {
  const hashTarget = routePath.replace(/^\/+/, '');
  window.history.pushState({}, '', `/#${hashTarget}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

describe('Автоматический Smoke-рендер всех 12 роутов и ключевых модалок под owner и seller', () => {
  let originalFetch: typeof globalThis.fetch;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let reactConsoleErrors: string[] = [];

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    reactConsoleErrors = [];

    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/telegram-price-bot/api/tradein/status')) {
        return new Response(
          JSON.stringify({
            settings: {
              revision: 1,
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
                },
              },
            ],
            sources: {
              iphomania: 'Айфомания',
            },
            source_status: {
              iphomania: { count: 138, checked_at: '2026-12-28T18:51:00Z', error: null },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/telegram-price-bot/api/requests/status')) {
        return new Response(
          JSON.stringify({
            pending: 0,
            delivered: 1,
            sync: { last_error: null, last_success: '2026-12-28T18:39:00Z' },
            recent: [{ id: 'req-1007', num: 'ЗС-1007', at: 1766947000 }],
            photos: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/telegram-price-bot/api/status')) {
        return new Response(
          JSON.stringify({
            source: '@ipro_apple77',
            target: '@iCase52',
            status: {
              phase: 'waiting',
              counts: { apple: 277, dyson: 125, samsung: 101 },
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
            events: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('market-prices')) {
        return new Response(
          JSON.stringify({
            updatedAt: '2026-12-27T12:00:00Z',
            items: [
              {
                id: 'mp-1',
                model: 'Apple iPhone 15 Pro 256GB Natural Titanium',
                wholesalePrice: 68500,
                competitorPrice: 75990,
                source: 'Поставщик',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      const text = args.map((a) => String(a)).join(' ');
      if (
        /Warning:|Invalid hook call|Encountered two children with the same key|validateDOMNesting|CrmErrorBoundary/i.test(
          text,
        )
      ) {
        reactConsoleErrors.push(text);
      }
    });
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    globalThis.fetch = originalFetch;
    cleanup();
    window.history.replaceState({}, '', '/');
  });

  it(
    '1. Профиль owner: все 12 экранов CRM (включая вкладку «Флаги и диагностика») и ключевые модалки монтируются без ZoneErrorBoundary и ошибок React',
    async () => {
      activeSmokeProfile = normalizeApiUser(staffGolden.owner);
      window.history.replaceState({}, '', '/#pos');

      const queryClient = makeSmokeQueryClient();
      const { container, unmount } = render(
        <QueryClientProvider client={queryClient}>
          <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
            <App />
          </MantineProvider>
        </QueryClientProvider>,
      );

      // Ждём завершения стартовой авторизации и монтирования оболочки CRM
      await waitFor(() => {
        expect(screen.queryByText('Касса (POS)')).toBeTruthy();
      });

      const ALL_OWNER_ROUTES = [
        '/pos',
        '/stock',
        '/stock/inventory',
        '/repairs',
        '/preorders',
        '/clients',
        '/shifts',
        '/summary',
        '/print',
        '/analytics',
        '/price-monitor',
        '/telegram-bot',
        '/tradein-bot',
        '/settings',
      ] as const;

      for (const route of ALL_OWNER_ROUTES) {
        await act(async () => {
          navigateToHashRoute(route);
        });

        await waitFor(
          () => {
            expect(container.querySelector('[data-testid="route-loading-skeleton"]')).toBeNull();
            expect(container.querySelector('[data-testid="crm-error-boundary"]')).toBeNull();
            const mainEl = container.querySelector('main');
            expect(mainEl).toBeTruthy();
            expect((mainEl?.textContent ?? '').trim().length).toBeGreaterThan(0);
          },
          { timeout: 12_000 },
        );
      }

      // На экране /settings открываем новую вкладку «Флаги и диагностика» и проверяем оба блока
      const diagTab = await screen.findByTestId(
        'settings-tab-diagnostics',
        {},
        { timeout: 10_000 },
      );
      await act(async () => {
        fireEvent.click(diagTab);
      });
      await waitFor(() => {
        expect(screen.getByText('Флаги функций (Feature Flags)')).toBeInTheDocument();
        expect(screen.getByText('Чёрный ящик ошибок (Flight Recorder)')).toBeInTheDocument();
        expect(container.querySelector('[data-testid="crm-error-boundary"]')).toBeNull();
      });

      unmount();

      // Проверяем монтирование ключевых модалок под owner
      const modalClient = makeSmokeQueryClient();
      const modalsRender = render(
        <QueryClientProvider client={modalClient}>
          <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
            <PermissionsProvider staff={activeSmokeProfile}>
              <OpenShiftModal
                opened
                onClose={() => undefined}
                store={TEST_STORE}
                staff={activeSmokeProfile}
              />
              <QuickPreorderModal
                opened
                onClose={() => undefined}
                currentStore={TEST_STORE}
                currentShift={null}
                requireShift={false}
              />
              <CreateRepairModal
                opened
                onClose={() => undefined}
                staff={activeSmokeProfile}
                currentStore={TEST_STORE}
              />
              <TradeInCalculatorModal
                opened
                onClose={() => undefined}
                onApplyToReceipt={() => undefined}
                staff={activeSmokeProfile}
                currentStore={TEST_STORE}
              />
            </PermissionsProvider>
          </MantineProvider>
        </QueryClientProvider>,
      );

      expect(
        modalsRender.container.querySelector('[data-testid="crm-error-boundary"]'),
      ).toBeNull();
      modalsRender.unmount();

      expect(reactConsoleErrors).toEqual([]);
    },
    30_000,
  );

  it(
    '2. Профиль seller: разрешённые роуты рендерятся чисто без закупочных цен/маржи в DOM, а закрытые (/settings, /analytics, /price-monitor, /stock/inventory) редиректят на /pos',
    async () => {
      activeSmokeProfile = normalizeApiUser(staffGolden.seller);
      window.history.replaceState({}, '', '/#pos');

      const queryClient = makeSmokeQueryClient();
      const { container } = render(
        <QueryClientProvider client={queryClient}>
          <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
            <App />
          </MantineProvider>
        </QueryClientProvider>,
      );

      await waitFor(() => {
        expect(screen.queryByText('Касса (POS)')).toBeTruthy();
      });

      const ALLOWED_SELLER_ROUTES = [
        '/pos',
        '/stock',
        '/repairs',
        '/preorders',
        '/clients',
        '/shifts',
        '/summary',
        '/print',
      ] as const;

      for (const route of ALLOWED_SELLER_ROUTES) {
        await act(async () => {
          navigateToHashRoute(route);
        });

        await waitFor(
          () => {
            expect(container.querySelector('[data-testid="route-loading-skeleton"]')).toBeNull();
            expect(container.querySelector('[data-testid="crm-error-boundary"]')).toBeNull();
          },
          { timeout: 12_000 },
        );

        if (route === '/pos' || route === '/stock') {
          const domText = container.textContent ?? '';
          expect(domText).not.toContain(String(SECRET_COST_RUB));
          expect(domText).not.toContain('58 321');
          expect(domText).not.toContain('58\u00A0321');
          expect(domText).not.toMatch(/Себестоимость|Цена закупки/i);
        }
      }

      // Закрытые роуты продавца мгновенно и безопасно перенаправляются на /pos (#pos)
      const RESTRICTED_SELLER_ROUTES = [
        '/settings',
        '/analytics',
        '/price-monitor',
        '/telegram-bot',
        '/tradein-bot',
        '/stock/inventory',
      ] as const;

      for (const restrictedRoute of RESTRICTED_SELLER_ROUTES) {
        await act(async () => {
          navigateToHashRoute(restrictedRoute);
        });

        await waitFor(() => {
          expect(window.location.hash).toBe('#pos');
          expect(container.querySelector('[data-testid="crm-error-boundary"]')).toBeNull();
        });

        expect(screen.queryByText('Настройки системы и права доступа')).toBeNull();
        expect(screen.queryByText('Флаги функций (Feature Flags)')).toBeNull();
      }

      expect(reactConsoleErrors).toEqual([]);
    },
    30_000,
  );
});
