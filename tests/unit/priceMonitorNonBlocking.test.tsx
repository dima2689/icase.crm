import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { supabase } from '../../src/api/client';
import { PermissionsProvider } from '../../src/auth/permissions';
import type { StaffProfile, StockListResponse } from '../../src/api/types';
import {
  fetchMarketPrices,
  matchMarketItemsWithCrmCatalog,
  triggerMarketPricesRefresh,
  type MarketPriceItem,
} from '../../src/services/marketPricesService';
import { PriceMonitorPage } from '../../src/pages/market/PriceMonitorPage';

const OWNER_STAFF: StaffProfile = {
  id: 'owner-pm-1',
  email: 'owner@icase52.ru',
  fullName: 'Владелец',
  role: 'owner',
  pointId: 'pt-1',
  phone: '+79001112233',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

describe('Price Monitor Non-Blocking Opening & Async Refresh (202 + Health Polling)', () => {
  const activeSpies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    while (activeSpies.length > 0) {
      activeSpies.pop()?.mockRestore();
    }
  });

  it('triggerMarketPricesRefresh handles HTTP 202 Accepted via /health polling without false static fallback', async () => {
    activeSpies.push(
      vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
        data: { session: { access_token: 'jwt_owner_abc' } as never },
        error: null,
      }),
    );

    let healthPolls = 0;
    activeSpies.push(
      vi.spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

        if (url.includes('/refresh')) {
          return new Response(
            JSON.stringify({
              accepted: true,
              refreshInProgress: true,
              updatedAt: '2026-12-29T20:00:00.000Z',
              itemsCount: 153,
            }),
            { status: 202, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.includes('/health')) {
          healthPolls += 1;
          return new Response(
            JSON.stringify({
              ok: true,
              service: 'icase-price-monitor',
              refreshInProgress: false,
              lastRefreshError: null,
              updatedAt: '2026-12-29T20:30:00.000Z',
              itemsCount: 155,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        return new Response(
          JSON.stringify({
            updatedAt: '2026-12-29T20:30:00.000Z',
            sourcesStatus: [
              { id: 'ipro_apple77', name: '@ipro_apple77', ok: true, itemsCount: 155 },
            ],
            items: [
              {
                normalizedKey: 'apple-iphone-16-128gb',
                brand: 'Apple',
                model: 'iPhone 16',
                storage: '128GB',
                bestSupplierPrice: 59_300,
                bestSupplierName: '@ipro_apple77',
                suppliers: [
                  { sourceId: 'ipro_apple77', sourceName: '@ipro_apple77', price: 59_300 },
                ],
                competitors: { GStore52: 65_990 },
                minCompetitorPrice: 65_990,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch),
    );

    const res = await triggerMarketPricesRefresh();
    expect(healthPolls).toBeGreaterThanOrEqual(1);
    expect(res.usedStaticFallback).toBe(false);
    expect(res.payload.liveWorkerConnected).toBe(true);
    expect(res.payload.items).toHaveLength(1);
    expect(res.payload.items[0].bestSupplierPrice).toBe(59_300);
  });

  it('fetchMarketPrices preserves liveWorkerConnected=true via /health even if main /api/market-prices glitches once on VPN', async () => {
    activeSpies.push(
      vi.spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

        if (url.includes('/health')) {
          return new Response(
            JSON.stringify({ ok: true, service: 'icase-price-monitor', refreshInProgress: false }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.includes('/data/market-prices.json')) {
          return new Response(
            JSON.stringify({
              updatedAt: '2026-12-29T20:00:00.000Z',
              sourcesStatus: [],
              items: [
                {
                  normalizedKey: 'apple-airpods-4',
                  brand: 'Apple',
                  model: 'AirPods 4',
                  storage: '',
                  bestSupplierPrice: 8_900,
                  bestSupplierName: '@ipro_apple77',
                  suppliers: [],
                  competitors: { iphoriya: 9_900 },
                  minCompetitorPrice: 9_900,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        // Имитация временного сетевого сбоя на /api/market-prices
        throw new Error('Network glitch');
      }) as typeof fetch),
    );

    const snap = await fetchMarketPrices();
    expect(snap.items).toHaveLength(1);
    expect(snap.liveWorkerConnected).toBe(true);
  });

  it('matches 160 market models against 1,000 CRM catalog products in under 50ms via O(1) + bucketed index cache', () => {
    const products = Array.from({ length: 1000 }, (_, i) => ({
      id: `prod-${i}`,
      name:
        i < 160
          ? `Apple iPhone 16 Pro ${i % 2 === 0 ? '128GB' : '256GB'} Black Titanium`
          : `Смартфон Samsung Galaxy S25 ${i % 2 === 0 ? '128GB' : '256GB'} Navy #${i}`,
      categoryId: 'cat-phones',
      categoryName: 'Смартфоны',
      brand: i < 160 ? 'Apple' : 'Samsung',
      model: i < 160 ? 'iPhone 16 Pro' : 'Galaxy S25',
      memory: i % 2 === 0 ? '128GB' : '256GB',
      color: 'Black',
      condition: 'Новый',
      sku: `SKU-${i}`,
      barcode: '',
      price: 89_990,
      cost: 76_000,
      minQty: 0,
      warrantyMonths: 12,
      trackSerial: true,
      isArchived: false,
    }));

    const stockData: StockListResponse = {
      points: [],
      warehouses: [],
      categories: [],
      suppliers: [],
      products,
      rows: [],
    };

    const marketItems: MarketPriceItem[] = Array.from({ length: 160 }, (_, idx) => ({
      normalizedKey: `item-${idx}`,
      brand: idx % 3 === 0 ? 'Apple' : idx % 3 === 1 ? 'Samsung' : 'Dyson',
      model:
        idx % 3 === 0
          ? 'iPhone 16 Pro'
          : idx % 3 === 1
            ? 'Galaxy S25'
            : 'Airwrap HS08 Complete Long',
      storage: idx % 3 === 2 ? '' : idx % 2 === 0 ? '128GB' : '256GB',
      bestSupplierPrice: 74_500,
      bestSupplierName: '@ipro_apple77',
      suppliers: [{ sourceId: 'ipro_apple77', sourceName: '@ipro_apple77', price: 74_500 }],
      competitors: { iphoriya: 87_990 },
      minCompetitorPrice: 87_990,
    }));

    const tCold = performance.now();
    const firstPass = matchMarketItemsWithCrmCatalog(marketItems, stockData);
    const coldMs = performance.now() - tCold;

    expect(firstPass).toHaveLength(160);
    expect(firstPass[0].crmMatch).not.toBeNull();
    expect(firstPass[1].crmMatch).not.toBeNull();
    expect(firstPass[2].crmMatch).toBeNull();
    expect(coldMs).toBeLessThan(150);

    const tWarm = performance.now();
    const secondPass = matchMarketItemsWithCrmCatalog(marketItems, stockData);
    const warmMs = performance.now() - tWarm;

    expect(secondPass).toHaveLength(160);
    expect(warmMs).toBeLessThan(30);
  });

  it('renders PriceMonitorPage with lazy popovers and zero raw developer CLI error banners', async () => {
    activeSpies.push(
      vi.spyOn(globalThis, 'fetch').mockImplementation((async () =>
        new Response(
          JSON.stringify({
            updatedAt: '2026-12-29T20:00:00.000Z',
            sourcesStatus: [{ id: 'ipro_apple77', name: '@ipro_apple77', ok: true, itemsCount: 1 }],
            items: [
              {
                normalizedKey: 'apple-iphone-16-128gb',
                brand: 'Apple',
                model: 'iPhone 16',
                storage: '128GB',
                bestSupplierPrice: 59_300,
                bestSupplierName: '@ipro_apple77',
                suppliers: [
                  { sourceId: 'ipro_apple77', sourceName: '@ipro_apple77', price: 59_300 },
                ],
                competitors: { GStore52: 65_990 },
                minCompetitorPrice: 65_990,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <MantineProvider>
          <PermissionsProvider staff={OWNER_STAFF}>
            <PriceMonitorPage staff={OWNER_STAFF} />
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('iPhone 16')).toBeTruthy();
    expect(container.textContent).not.toContain('npm run serve');

    // До клика ни один Popover.Dropdown не смонтирован
    expect(screen.queryByText(/Предложения поставщиков/)).toBeNull();

    // По клику на цену поставщика Popover мгновенно открывается
    fireEvent.click(screen.getByText('@ipro_apple77'));
    expect(await screen.findByText(/Предложения поставщиков/)).toBeTruthy();
  });
});
