import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfile, StockRow, StorePoint, WarehouseRecord } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import { CrmAppShell } from '../../src/components/CrmAppShell';
import { StockScreen } from '../../src/components/stock/StockScreen';
import {
  getTraineeModeEnabled,
  setTraineeModeEnabled,
  TRAINEE_MODE_STORAGE_KEY,
} from '../../src/core/config';
import {
  SavedViewsBar,
  SectionSettingsButton,
  TableColumnsDesignerButton,
} from '../../src/core/ui';
import { crmTheme } from '../../src/theme';

const OWNER_STAFF: StaffProfile = {
  id: 'owner-trainee-1',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'pt-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const STORE_SOYUZ: StorePoint = {
  id: 'pt-soyuz',
  name: 'ТЦ Союз',
  address: 'Дзержинск, пр-т Циолковского, 76',
  phone: '+79990001122',
  cashWh: 'wh-soyuz',
  serviceWh: 'wh-soyuz-srv',
  singleShop: false,
  sort: 1,
  isActive: true,
};

const WAREHOUSE_SOYUZ: WarehouseRecord = {
  id: 'wh-soyuz',
  name: 'Склад ТЦ Союз',
  type: 'retail',
  pointId: 'pt-soyuz',
  isActive: true,
};

const SAMPLE_STOCK_ROWS: StockRow[] = [
  {
    rowId: 'unit-1',
    kind: 'serial',
    productId: 'p-1',
    unitId: 'u-1',
    name: 'iPhone 16 Pro 256GB Natural Titanium',
    category: 'iPhone',
    categoryId: 'cat-iphone',
    brand: 'Apple',
    memory: '256GB',
    color: 'Natural Titanium',
    condition: 'new',
    conditionLabel: 'Новый',
    imei: '356938035643809',
    imei2: null,
    serial: null,
    sku: 'MYN23',
    barcode: '195949821905',
    qty: 1,
    price: 114900,
    oldPrice: null,
    cost: 96000,
    warehouseId: 'wh-soyuz',
    warehouseName: 'Склад ТЦ Союз',
    pointId: 'pt-soyuz',
    status: 'in_stock',
    createdAt: '2026-12-28T10:00:00Z',
    daysInStock: 4,
    batteryPct: null,
    onSite: true,
    trackSerial: true,
    notes: null,
  },
  {
    rowId: 'acc-1',
    kind: 'qty',
    productId: 'p-2',
    unitId: null,
    name: 'Защитное стекло Remax iPhone 16 Pro',
    category: 'Аксессуары',
    categoryId: 'cat-acc',
    brand: 'Remax',
    memory: null,
    color: null,
    condition: 'new',
    conditionLabel: 'Новый',
    imei: null,
    imei2: null,
    serial: null,
    sku: 'GL-16P',
    barcode: '4601234567890',
    qty: 12,
    price: 990,
    oldPrice: null,
    cost: 200,
    warehouseId: 'wh-soyuz',
    warehouseName: 'Склад ТЦ Союз',
    pointId: 'pt-soyuz',
    status: 'in_stock',
    createdAt: '2026-12-25T10:00:00Z',
    daysInStock: 7,
    batteryPct: null,
    onSite: false,
    trackSerial: false,
    notes: null,
  },
];

vi.mock('../../src/api/preorders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/preorders')>();
  return {
    ...actual,
    usePreorders: () =>
      useQuery({
        queryKey: ['trainee-test-preorders'],
        queryFn: async () => [],
        initialData: [],
      }),
  };
});

vi.mock('../../src/api/shifts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/shifts')>();
  return {
    ...actual,
    useCurrentShift: () =>
      useQuery({
        queryKey: ['trainee-test-shift'],
        queryFn: async () => null,
        initialData: null,
      }),
  };
});

vi.mock('../../src/api/stock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/stock')>();
  return {
    ...actual,
    useStockList: () =>
      useQuery({
        queryKey: ['trainee-test-stock-list'],
        queryFn: async () => ({
          rows: SAMPLE_STOCK_ROWS,
          warehouses: [WAREHOUSE_SOYUZ],
          categories: [
            { id: 'cat-iphone', name: 'iPhone', parentId: null, isDevice: true, isUsed: false },
            { id: 'cat-acc', name: 'Аксессуары', parentId: null, isDevice: false, isUsed: false },
          ],
          suppliers: [],
          products: [],
          activeImeis: ['356938035643809'],
        }),
        initialData: {
          rows: SAMPLE_STOCK_ROWS,
          warehouses: [WAREHOUSE_SOYUZ],
          categories: [
            { id: 'cat-iphone', name: 'iPhone', parentId: null, isDevice: true, isUsed: false },
            { id: 'cat-acc', name: 'Аксессуары', parentId: null, isDevice: false, isUsed: false },
          ],
          suppliers: [],
          products: [],
          activeImeis: ['356938035643809'],
        },
      }),
    useStockDocuments: () =>
      useQuery({
        queryKey: ['trainee-test-stock-docs'],
        queryFn: async () => [],
        initialData: [],
      }),
  };
});

function setDesktopViewport() {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: 1400,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: 900,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const maxEmMatch = /max-width:\s*([0-9.]+)em/i.exec(query);
    const minEmMatch = /min-width:\s*([0-9.]+)em/i.exec(query);
    let matches = false;
    if (maxEmMatch) {
      matches = 1400 <= Number(maxEmMatch[1]) * 16;
    } else if (minEmMatch) {
      matches = 1400 >= Number(minEmMatch[1]) * 16;
    }
    return {
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });
}

describe('Режим «Стажёр» (простой интерфейс для новых продавцов)', () => {
  beforeEach(() => {
    window.localStorage.removeItem(TRAINEE_MODE_STORAGE_KEY);
    setTraineeModeEnabled(false);
    setDesktopViewport();
  });

  afterEach(() => {
    cleanup();
    setTraineeModeEnabled(false);
  });

  it('1. По умолчанию выключен, переключается в 1 клик из шапки CrmAppShell и скрывает Конструктор колонок, Сохранённые виды и шестерёнку раздела', () => {
    expect(getTraineeModeEnabled()).toBe(false);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider theme={crmTheme}>
          <Notifications />
          <PermissionsProvider staff={OWNER_STAFF}>
            <CrmAppShell
              staff={OWNER_STAFF}
              stores={[STORE_SOYUZ]}
              selectedStoreId={STORE_SOYUZ.id}
              onSelectStore={vi.fn()}
              activeSection="stock"
              currentRoutePath="/stock"
              onSelectSection={vi.fn()}
              onSignOut={vi.fn(async () => undefined)}
            >
              {() =>
                (
                  <div>
                    <SavedViewsBar
                      scope="stock"
                      currentFilters={{ statusFilter: 'in_stock' }}
                      onApplyView={vi.fn()}
                    />
                    <TableColumnsDesignerButton tableId="stock" />
                    <SectionSettingsButton section="stock" staff={OWNER_STAFF} />
                  </div>
                ) as React.ReactNode
              }
            </CrmAppShell>
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    // В полном режиме видны «Виды:», «Колонки» и «Настройки раздела»
    expect(screen.getByTestId('saved-views-bar-stock')).toBeTruthy();
    expect(screen.getByTestId('table-columns-designer-btn-stock')).toBeTruthy();
    expect(screen.getByTestId('section-settings-btn-stock')).toBeTruthy();

    const headerToggle = screen.getByTestId('header-trainee-mode-toggle');
    expect(headerToggle).toHaveTextContent('Стажёр');

    // Включаем режим «Стажёр» из шапки
    fireEvent.click(headerToggle);
    expect(getTraineeModeEnabled()).toBe(true);
    expect(headerToggle).toHaveTextContent('Стажёр · ВКЛ');

    expect(screen.queryByTestId('saved-views-bar-stock')).toBeNull();
    expect(screen.queryByTestId('table-columns-designer-btn-stock')).toBeNull();
    expect(screen.queryByTestId('section-settings-btn-stock')).toBeNull();

    // Повторный клик мгновенно возвращает полный интерфейс
    fireEvent.click(headerToggle);
    expect(getTraineeModeEnabled()).toBe(false);
    expect(screen.getByTestId('saved-views-bar-stock')).toBeTruthy();
    expect(screen.getByTestId('table-columns-designer-btn-stock')).toBeTruthy();
    expect(screen.getByTestId('section-settings-btn-stock')).toBeTruthy();
  });

  it('2. На Складе (/stock) скрывает меню Операции / Выгрузка и сложную сетку из 4 селектов, заменяя её простыми пилюлями категорий', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider theme={crmTheme}>
          <Notifications />
          <PermissionsProvider staff={OWNER_STAFF}>
            <StockScreen
              staff={OWNER_STAFF}
              currentStore={STORE_SOYUZ}
              onSendToPos={vi.fn()}
            />
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    // Полный вид: доступны меню Операции, Выгрузка/Импорт и сетка выпадающих фильтров
    expect(screen.getByTestId('stock-operations-menu-btn')).toBeTruthy();
    expect(screen.getByTestId('stock-export-import-menu-btn')).toBeTruthy();
    expect(screen.getByTestId('stock-filter-dropdowns-row')).toBeTruthy();

    // Включаем режим «Стажёр»
    act(() => {
      setTraineeModeEnabled(true);
    });

    expect(screen.queryByTestId('stock-operations-menu-btn')).toBeNull();
    expect(screen.queryByTestId('stock-export-import-menu-btn')).toBeNull();
    expect(screen.queryByTestId('stock-filter-dropdowns-row')).toBeNull();
    expect(screen.getByTestId('stock-trainee-category-pills')).toBeTruthy();
  });
});
