import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfile, StockRow, StorePoint, WarehouseRecord } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import { StockScreen } from '../../src/components/stock/StockScreen';
import { HorizontalPillBar } from '../../src/core/ui';
import { crmTheme } from '../../src/theme';

let mockStockPayload: {
  rows: StockRow[];
  warehouses: WarehouseRecord[];
  categories: Array<{
    id: string;
    name: string;
    parentId: string | null;
    isDevice: boolean;
    isUsed: boolean;
  }>;
  suppliers: never[];
  products: never[];
  activeImeis: string[];
};

let mockVisibleLocationsList: Array<
  StorePoint & {
    isDefault: boolean;
    rawName: string;
    rawAddress: string;
    rawPhone: string;
    hasOverride: boolean;
  }
>;

vi.mock('../../src/api/stock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/stock')>();
  return {
    ...actual,
    useStockList: () =>
      useQuery({
        queryKey: ['test-pill-stock-list', mockStockPayload],
        queryFn: async () => mockStockPayload,
        initialData: mockStockPayload,
      }),
    useStockDocuments: () =>
      useQuery({
        queryKey: ['test-pill-stock-docs'],
        queryFn: async () => [],
        initialData: [],
      }),
  };
});

vi.mock('../../src/hooks/useVisibleLocations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/hooks/useVisibleLocations')>();
  return {
    ...actual,
    useVisibleLocations: () => ({
      locations: mockVisibleLocationsList,
      archivedIdsSet: new Set<string>(),
      allPointIdsSet: new Set(mockVisibleLocationsList.map((p) => p.id)),
      isLoading: false,
    }),
  };
});

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner-pills',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Петров',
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
  serviceWh: null,
  singleShop: false,
  sort: 1,
  isActive: true,
};

const STORE_TSUM: StorePoint = {
  id: 'pt-tsum',
  name: 'ТЦ ЦУМ',
  address: 'Дзержинск, пр-т Чкалова, 23',
  phone: '+79990002233',
  cashWh: 'wh-tsum',
  serviceWh: null,
  singleShop: false,
  sort: 2,
  isActive: true,
};

function makeStockRow(overrides: Partial<StockRow>): StockRow {
  return {
    rowId: overrides.rowId ?? 'row-1',
    isSerialized: overrides.isSerialized ?? true,
    unitId: overrides.unitId ?? 'unit-1',
    productId: overrides.productId ?? 'prod-1',
    model: overrides.model ?? 'Apple iPhone 16 Pro 256GB Natural Titanium',
    sku: overrides.sku ?? 'MYNK3ZP/A',
    barcode: overrides.barcode ?? '0195949822964',
    imei: overrides.imei ?? '356914189999776',
    imei2: overrides.imei2 ?? '',
    serialNo: overrides.serialNo ?? '',
    codeDisplay: overrides.codeDisplay ?? '356914189999776',
    conditionKind: overrides.conditionKind ?? 'new',
    conditionLabel: overrides.conditionLabel ?? 'Новый',
    rawCondition: overrides.rawCondition ?? 'Новый',
    batteryHealth: overrides.batteryHealth ?? null,
    status: overrides.status ?? 'in_stock',
    warehouseId: overrides.warehouseId ?? 'wh-soyuz',
    warehouseName: overrides.warehouseName ?? 'Витрина ТЦ Союз',
    pointId: overrides.pointId ?? 'pt-soyuz',
    pointName: overrides.pointName ?? 'ТЦ Союз',
    categoryId: overrides.categoryId ?? 'cat-iphone',
    categoryName: overrides.categoryName ?? 'iPhone',
    cost: overrides.cost ?? 92000,
    price: overrides.price ?? 109990,
    oldPrice: null,
    qty: overrides.qty ?? 1,
    minQty: 0,
    warrantyMonths: 12,
    note: overrides.note ?? '',
    onSite: true,
    createdAt: overrides.createdAt ?? new Date().toISOString(),
  };
}

function setMockViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const maxEmMatch = /max-width:\s*([0-9.]+)em/i.exec(query);
    const minEmMatch = /min-width:\s*([0-9.]+)em/i.exec(query);
    let matches = false;
    if (maxEmMatch) {
      matches = width <= Number(maxEmMatch[1]) * 16;
    } else if (minEmMatch) {
      matches = width >= Number(minEmMatch[1]) * 16;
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

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
        <PermissionsProvider staff={OWNER_STAFF} isLoading={false}>
          {ui}
        </PermissionsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

describe('HorizontalPillBar и компактная панель фильтров Склада (/stock)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    setMockViewport(1440, 900);

    const fortyFiveDaysAgo = new Date(Date.now() - 45 * 86_400_000).toISOString();

    mockVisibleLocationsList = [
      {
        ...STORE_SOYUZ,
        isDefault: true,
        rawName: STORE_SOYUZ.name,
        rawAddress: STORE_SOYUZ.address,
        rawPhone: STORE_SOYUZ.phone,
        hasOverride: false,
      },
    ];

    mockStockPayload = {
      warehouses: [
        {
          id: 'wh-soyuz',
          name: 'Витрина ТЦ Союз',
          kind: 'retail',
          address: STORE_SOYUZ.address,
          pointId: 'pt-soyuz',
          pointName: 'ТЦ Союз',
          isActive: true,
        },
      ],
      categories: [
        { id: 'cat-iphone', name: 'iPhone', parentId: null, isDevice: true, isUsed: false },
        { id: 'cat-acc', name: 'Аксессуары', parentId: null, isDevice: false, isUsed: false },
      ],
      suppliers: [],
      products: [],
      activeImeis: ['356914189999776', '356914180000111'],
      rows: [
        makeStockRow({
          rowId: 'row-iphone',
          model: 'Apple iPhone 16 Pro 256GB Natural Titanium',
          categoryId: 'cat-iphone',
          categoryName: 'iPhone',
          status: 'in_stock',
          qty: 1,
          createdAt: fortyFiveDaysAgo,
        }),
        makeStockRow({
          rowId: 'row-charger',
          isSerialized: false,
          unitId: null,
          productId: 'prod-20w',
          model: 'Адаптер питания Apple 20W USB-C',
          categoryId: 'cat-acc',
          categoryName: 'Аксессуары',
          status: 'in_stock',
          qty: 5,
        }),
        makeStockRow({
          rowId: 'row-reserved',
          unitId: 'unit-res',
          productId: 'prod-15',
          model: 'Apple iPhone 15 128GB Black',
          imei: '356914180000111',
          codeDisplay: '356914180000111',
          categoryId: 'cat-iphone',
          categoryName: 'iPhone',
          status: 'reserved',
          qty: 1,
        }),
      ],
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('HorizontalPillBar: рендерит счётчики, центрирует выбранную пилюлю через scrollIntoView и переводит колесо мыши в горизонтальный скролл со стрелками ‹ / ›', () => {
    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: scrollIntoViewMock,
    });

    const items = [
      { value: 'all', label: 'Все', count: 14 },
      { value: 'cat-iphone', label: 'iPhone', count: 9 },
      { value: 'cat-acc', label: 'Аксессуары', count: 5 },
    ];

    let current = 'all';
    const handleChange = vi.fn((next: string) => {
      current = next;
    });

    const { rerender } = render(
      <HorizontalPillBar
        items={items}
        value={current}
        onChange={handleChange}
        data-testid="demo-pill-bar"
        pillTestIdPrefix="demo-pill"
      />,
    );

    const allPill = screen.getByTestId('demo-pill-all');
    const iphonePill = screen.getByTestId('demo-pill-cat-iphone');
    expect(allPill.getAttribute('aria-pressed')).toBe('true');
    expect(within(allPill).getByText('14')).toBeTruthy();

    // Имитируем переполнение полосы (scrollWidth > clientWidth) для проверки колеса мыши и стрелок ‹ / ›
    const viewport = screen.getByTestId('demo-pill-bar-viewport');
    Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 180 });
    Object.defineProperty(viewport, 'scrollWidth', { configurable: true, value: 520 });
    Object.defineProperty(viewport, 'scrollLeft', { configurable: true, writable: true, value: 0 });
    fireEvent.scroll(viewport);

    expect(screen.queryByTestId('pill-bar-scroll-left')).toBeNull();
    expect(screen.getByTestId('pill-bar-scroll-right')).toBeTruthy();

    fireEvent.wheel(viewport, { deltaY: 90, deltaX: 0 });
    expect(viewport.scrollLeft).toBe(90);
    expect(screen.getByTestId('pill-bar-scroll-left')).toBeTruthy();

    fireEvent.click(iphonePill);
    expect(handleChange).toHaveBeenCalledWith('cat-iphone');

    rerender(
      <HorizontalPillBar
        items={items}
        value={current}
        onChange={handleChange}
        data-testid="demo-pill-bar"
        pillTestIdPrefix="demo-pill"
      />,
    );

    expect(scrollIntoViewMock).toHaveBeenCalledWith({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
    expect(screen.getByTestId('demo-pill-cat-iphone').getAttribute('aria-pressed')).toBe('true');
  });

  it('Склад (/stock, ПК): компактные 2 строки с выпадающими списками (Категория, Статус, Оборачиваемость) и скрытием селектора точек при 1 складе', async () => {
    renderWithProviders(
      <StockScreen staff={OWNER_STAFF} currentStore={STORE_SOYUZ} onSendToPos={vi.fn()} />,
    );

    const filterPanel = screen.getByTestId('stock-compact-filter-panel');
    expect(filterPanel).toBeTruthy();

    // На десктопе пилюли категорий не занимают отдельные полосы — вместо них ровная строка выпадающих списков
    expect(screen.queryByTestId('stock-category-pills')).toBeNull();
    // При одной точке селектор точек не рендерится
    expect(screen.queryByTestId('stock-warehouse-select')).toBeNull();

    const catInput = screen.getByTestId('stock-category-select') as HTMLInputElement;
    const statusInput = screen.getByTestId('stock-status-select') as HTMLInputElement;
    const ageInput = screen.getByTestId('stock-age-select') as HTMLInputElement;

    expect(catInput.value).toBe('Все категории');
    expect(statusInput.value).toContain('В наличии');
    expect(ageInput.value).toContain('Оборачиваемость: все');
    expect(screen.getByText(/Apple iPhone 16 Pro 256GB Natural Titanium/i)).toBeTruthy();
    expect(screen.getByText(/Адаптер питания Apple 20W USB-C/i)).toBeTruthy();

    // Выбираем категорию «Аксессуары» из выпадающего списка
    fireEvent.click(catInput);
    fireEvent.click(await screen.findByRole('option', { name: /Аксессуары/i }));
    expect(catInput.value).toBe('Аксессуары (5)');
    expect(screen.queryByText(/Apple iPhone 16 Pro 256GB Natural Titanium/i)).toBeNull();
    expect(screen.getByText(/Адаптер питания Apple 20W USB-C/i)).toBeTruthy();

    // Возвращаем «Все категории» и переключаем статус на «Резерв»
    fireEvent.click(catInput);
    fireEvent.click(await screen.findByRole('option', { name: /Все категории/i }));
    fireEvent.click(statusInput);
    fireEvent.click(await screen.findByRole('option', { name: /Резерв/i }));
    expect(statusInput.value).toContain('Резерв');
    expect(screen.getByText(/Apple iPhone 15 128GB Black/i)).toBeTruthy();
    expect(screen.queryByText(/Адаптер питания Apple 20W USB-C/i)).toBeNull();
  });

  it('Узкий мобильный экран 375×812: горизонтальное скролл-меню категорий видно сразу, а остальные фильтры спрятаны в кнопку «Фильтры» с бейджем счётчика', async () => {
    setMockViewport(375, 812);

    mockVisibleLocationsList = [
      ...mockVisibleLocationsList,
      {
        ...STORE_TSUM,
        isDefault: false,
        rawName: STORE_TSUM.name,
        rawAddress: STORE_TSUM.address,
        rawPhone: STORE_TSUM.phone,
        hasOverride: false,
      },
    ];
    mockStockPayload = {
      ...mockStockPayload,
      warehouses: [
        ...mockStockPayload.warehouses,
        {
          id: 'wh-tsum',
          name: 'Витрина ТЦ ЦУМ',
          kind: 'retail',
          address: STORE_TSUM.address,
          pointId: 'pt-tsum',
          pointName: 'ТЦ ЦУМ',
          isActive: true,
        },
      ],
    };

    renderWithProviders(
      <StockScreen staff={OWNER_STAFF} currentStore={STORE_SOYUZ} onSendToPos={vi.fn()} />,
    );

    const exportBtn = screen.getByTestId('stock-export-import-menu-btn');
    expect(exportBtn.textContent?.trim()).toBe('Экспорт');
    expect(screen.getByPlaceholderText('Поиск: модель, IMEI…')).toBeTruthy();

    // Горизонтальное скролл-меню категорий отображается на мобильном сразу
    expect(screen.getByTestId('stock-category-pills')).toBeTruthy();
    expect(screen.getByTestId('stock-category-pill-all').getAttribute('aria-pressed')).toBe('true');

    // Кнопка «Фильтры» свёрнута по умолчанию (aria-expanded="false") и без бейджа
    const filtersToggle = screen.getByTestId('stock-mobile-filters-toggle-btn');
    expect(filtersToggle.textContent).toContain('Фильтры');
    expect(filtersToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('stock-mobile-filters-badge')).toBeNull();

    // Раскрываем панель «Фильтры» — внутри доступны Точка / склад, Статус и Оборачиваемость
    fireEvent.click(filtersToggle);
    expect(filtersToggle.getAttribute('aria-expanded')).toBe('true');

    const whSelect = screen.getByTestId('stock-warehouse-select') as HTMLInputElement;
    expect(whSelect.value).toBe('Все точки');
    fireEvent.click(whSelect);
    fireEvent.click(await screen.findByRole('option', { name: /ТЦ Союз/i }));
    expect(whSelect.value).toBe('ТЦ Союз (6)');
    fireEvent.click(whSelect);
    fireEvent.click(await screen.findByRole('option', { name: /^Все точки$/i }));
    expect(whSelect.value).toBe('Все точки');

    const ageSelect = screen.getByTestId('stock-age-select') as HTMLInputElement;
    fireEvent.click(ageSelect);
    fireEvent.click(await screen.findByRole('option', { name: /Залежавшиеся/i }));

    // Появляется числовой бейдж активных скрытых фильтров на кнопке «Фильтры»
    expect(screen.getByTestId('stock-mobile-filters-badge').textContent).toBe('1');

    // Сворачиваем блок обратно — бейдж остаётся видимым на кнопке «Фильтры»
    fireEvent.click(filtersToggle);
    expect(filtersToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('stock-mobile-filters-badge').textContent).toBe('1');
  });

  it('Склад (/stock): скрывает пустые 0-категории по умолчанию и раскрывает их в списке при включении «В каталоге 0 шт.»', async () => {
    mockStockPayload = {
      ...mockStockPayload,
      categories: [
        ...mockStockPayload.categories,
        { id: 'cat-empty-mac', name: 'Mac Studio', parentId: null, isDevice: true, isUsed: false },
      ],
      products: [
        {
          id: 'prod-zero-mac',
          name: 'Apple Mac Studio M4 Max',
          sku: 'MAC-M4-ZERO',
          barcode: '',
          categoryId: 'cat-empty-mac',
          categoryName: 'Mac Studio',
          price: 249990,
          cost: 210000,
          trackSerial: true,
          warrantyMonths: 12,
          isArchived: false,
          publishOnSite: false,
        },
      ],
    };

    renderWithProviders(
      <StockScreen staff={OWNER_STAFF} currentStore={STORE_SOYUZ} onSendToPos={vi.fn()} />,
    );

    const catInput = screen.getByTestId('stock-category-select');
    fireEvent.click(catInput);
    expect(await screen.findByRole('option', { name: /iPhone/i })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Аксессуары/i })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Mac Studio/i })).toBeNull();

    // Включаем «В каталоге 0 шт.» -> нулевая категория Mac Studio появляется в выпадающем списке
    fireEvent.click(screen.getByTestId('stock-zero-catalog-btn'));
    fireEvent.click(catInput);
    expect(await screen.findByRole('option', { name: /Mac Studio/i })).toBeTruthy();

    // Выключаем «В каталоге 0 шт.» обратно -> пустая 0-категория снова скрывается
    fireEvent.click(screen.getByTestId('stock-zero-catalog-btn'));
    fireEvent.click(catInput);
    expect(screen.queryByRole('option', { name: /Mac Studio/i })).toBeNull();
  });
});
