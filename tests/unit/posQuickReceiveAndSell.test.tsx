import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShiftRecord, StaffProfile, StorePoint } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import { PosScreen } from '../../src/components/pos/PosScreen';
import { ImeiPickerModal } from '../../src/components/pos/ImeiPickerModal';
import { crmTheme } from '../../src/theme';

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

const OPEN_SHIFT: ShiftRecord = {
  id: 'shift-pos-1',
  num: 'СМ-001',
  pointId: 'pt-soyuz',
  pointName: 'ТЦ Союз',
  status: 'open',
  openedAt: '2026-12-29T09:00:00Z',
  openedBy: 'owner-1',
  openedByName: 'Владелец',
  openCash: 5000,
};

const OWNER_STAFF: StaffProfile = {
  id: 'owner-1',
  email: 'owner@icase52.ru',
  fullName: 'Владелец',
  role: 'owner',
  pointId: 'pt-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const SELLER_STAFF: StaffProfile = {
  id: 'seller-1',
  email: 'seller@icase52.ru',
  fullName: 'Кассир Анна',
  role: 'seller',
  pointId: 'pt-soyuz',
  phone: '+79990003344',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

// Валидный 15-значный IMEI по алгоритму Луна (356938035643809)
const UNRECEIVED_VALID_IMEI = '356938035643809';
const SALE_UUID = '11111111-2222-4333-8444-555555555555';

interface MockDbState {
  products: Array<Record<string, unknown>>;
  units: Array<Record<string, unknown>>;
  stock: Array<Record<string, unknown>>;
  savedStockDocs: Array<{ head: Record<string, unknown>; lines: Array<Record<string, unknown>> }>;
  createdSales: Array<Record<string, unknown>>;
}

let dbState: MockDbState;

function resetMockDbState() {
  dbState = {
    products: [
      {
        id: 'prod-16-zero',
        name: 'Apple iPhone 16 128GB Black',
        category_id: 'cat-apple',
        brand: 'Apple',
        model: 'Apple iPhone 16',
        memory: '128GB',
        color: 'Black',
        condition: 'Новый',
        sku: 'MYE73',
        barcode: '195949821905',
        price: 69990,
        cost: 58500,
        track_serial: true,
        is_archived: false,
        on_site: true,
        created_at: '2026-12-20T10:00:00Z',
      },
    ],
    units: [],
    stock: [],
    savedStockDocs: [],
    createdSales: [],
  };
}

function createTableBuilder(tableName: string) {
  let singleMode: 'none' | 'single' | 'maybeSingle' = 'none';
  let insertedRow: Record<string, unknown> | null = null;
  const eqFilters: Array<[string, unknown]> = [];
  let orExpr = '';

  const getTableRows = (): Array<Record<string, unknown>> => {
    switch (tableName) {
      case 'points':
        return [
          {
            id: 'pt-soyuz',
            name: 'ТЦ Союз',
            cash_wh: 'wh-soyuz-retail',
            service_wh: 'wh-soyuz-service',
            single_shop: false,
            is_active: true,
            sort: 1,
          },
        ];
      case 'warehouses':
        return [
          {
            id: 'wh-soyuz-retail',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            address: 'ТЦ Союз',
            point_id: 'pt-soyuz',
            is_active: true,
            sort: 1,
          },
          {
            id: 'wh-main-warehouse',
            name: 'Основной склад',
            kind: 'retail',
            address: 'Склад',
            point_id: null,
            is_active: true,
            sort: 2,
          },
        ];
      case 'categories':
        return [
          {
            id: 'cat-apple',
            name: 'Смартфоны Apple',
            parent_id: null,
            is_device: true,
            is_used: false,
          },
        ];
      case 'suppliers':
        return [
          {
            id: 'sup-1',
            name: 'Горбушка Опт',
            phone: '+79991112233',
            contact: 'Опт',
          },
        ];
      case 'settings':
        return [
          {
            id: 1,
            shop_name: 'iCase',
            city: 'Дзержинск',
            address: 'пр-т Циолковского, 76',
            phone: '+79990001122',
            inn: '5249000000',
            require_shift: true,
            receipt_footer: 'Спасибо за покупку!',
            device_warranty_months: 12,
          },
        ];
      case 'products':
        return dbState.products;
      case 'units':
        return dbState.units;
      case 'stock':
        return dbState.stock;
      case 'sales':
        return [{ id: SALE_UUID, num: 'ЧК-00777', created_at: '2026-12-29T18:00:00Z' }];
      default:
        return [];
    }
  };

  const builder: Record<string, unknown> = {};
  for (const m of [
    'select',
    'neq',
    'in',
    'not',
    'is',
    'gt',
    'gte',
    'lt',
    'lte',
    'like',
    'order',
    'limit',
    'range',
    'update',
    'upsert',
    'delete',
  ]) {
    builder[m] = () => builder;
  }

  builder.eq = (col: string, val: unknown) => {
    eqFilters.push([col, val]);
    return builder;
  };
  builder.ilike = (col: string, val: unknown) => {
    eqFilters.push([`ilike:${col}`, String(val ?? '').toLowerCase()]);
    return builder;
  };
  builder.or = (expr: string) => {
    orExpr = expr;
    return builder;
  };
  builder.insert = (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
    const item = Array.isArray(payload) ? payload[0] : payload;
    if (tableName === 'products') {
      const created = {
        id: `prod-created-${dbState.products.length + 1}`,
        created_at: '2026-12-29T18:00:00Z',
        ...item,
      };
      dbState.products.push(created);
      insertedRow = created;
    } else if (tableName === 'customers') {
      insertedRow = { id: 'cust-new-1', ...item };
    } else {
      insertedRow = { id: 'row-new-1', ...item };
    }
    return builder;
  };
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
    if (insertedRow) {
      const payload =
        singleMode === 'none'
          ? { data: [insertedRow], error: null, count: 1 }
          : { data: insertedRow, error: null, count: 1 };
      return Promise.resolve(payload).then(onFulfilled, onRejected);
    }

    let rows = [...getTableRows()];
    for (const [col, val] of eqFilters) {
      if (col.startsWith('ilike:')) {
        const realCol = col.slice('ilike:'.length);
        rows = rows.filter((r) => String(r[realCol] ?? '').toLowerCase() === val);
      } else {
        rows = rows.filter((r) => String(r[col] ?? '') === String(val ?? ''));
      }
    }
    if (orExpr && tableName === 'units') {
      rows = rows.filter((r) => {
        const rImei = String(r.imei ?? '');
        const rSn = String(r.serial_no ?? '').toUpperCase();
        return (
          (rImei && orExpr.includes(rImei)) ||
          (rSn && orExpr.toUpperCase().includes(rSn))
        );
      });
    }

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
  return {
    ...actual,
    resolveAllowedColumns: vi.fn(async () => ({
      products: actual.SAFE_PRODUCT_COLUMNS,
      units: actual.SAFE_UNIT_COLUMNS,
    })),
    supabase: {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      },
      from: vi.fn((table: string) => createTableBuilder(table)),
      rpc: vi.fn(async (fnName: string, args?: Record<string, unknown>) => {
        if (fnName === 'save_stock_document') {
          const head = (args?.p_head ?? {}) as Record<string, unknown>;
          const lines = (args?.p_lines ?? []) as Array<Record<string, unknown>>;
          dbState.savedStockDocs.push({ head, lines });

          if (head.type === 'transfer') {
            for (const ln of lines) {
              const uids = Array.isArray(ln.unit_ids) ? (ln.unit_ids as string[]) : [];
              for (const uid of uids) {
                const found = dbState.units.find((u) => u.id === uid);
                if (found) {
                  found.warehouse_id = String(head.wh_to ?? 'wh-soyuz-retail');
                }
              }
            }
            return { data: { id: 'doc-tr-1', num: 'ПМ-001' }, error: null };
          }

          for (const ln of lines) {
            const pid = String(ln.product_id ?? '');
            const qty = Number(ln.qty ?? 1);
            const newUnits = Array.isArray(ln.new_units)
              ? (ln.new_units as Array<Record<string, unknown>>)
              : [];

            dbState.stock.push({
              product_id: pid,
              warehouse_id: String(head.wh_to ?? 'wh-soyuz-retail'),
              qty,
            });

            for (const u of newUnits) {
              dbState.units.push({
                id: `unit-received-${dbState.units.length + 1}`,
                product_id: pid,
                imei: u.imei ?? '',
                imei2: '',
                serial_no: u.serial_no ?? '',
                warehouse_id: String(head.wh_to ?? 'wh-soyuz-retail'),
                status: 'in_stock',
                condition: u.condition ?? 'Новый',
                battery_health: u.battery_health ?? null,
                price: u.price ?? ln.sale_price ?? 0,
                cost: u.cost ?? ln.cost ?? 0,
                created_at: '2026-12-29T18:00:00Z',
              });
            }
          }

          return {
            data: { id: 'doc-in-777', num: 'ПН-00777' },
            error: null,
          };
        }

        if (fnName === 'create_pos_sale_once') {
          dbState.createdSales.push((args ?? {}) as Record<string, unknown>);
          return { data: SALE_UUID, error: null };
        }

        if (fnName === 'costs_products') {
          return {
            data: dbState.products.map((p) => ({ id: p.id, cost: p.cost ?? 0 })),
            error: null,
          };
        }
        if (fnName === 'costs_units') {
          return {
            data: dbState.units.map((u) => ({ id: u.id, cost: u.cost ?? 0 })),
            error: null,
          };
        }
        return { data: [], error: null };
      }),
      storage: {
        from: () => ({
          upload: vi.fn(async () => ({ data: { path: 'test.jpg' }, error: null })),
          createSignedUrls: vi.fn(async () => ({ data: [], error: null })),
        }),
      },
    },
  };
});

describe('POS Quick Receive & Instant Sell (Приёмка и продажа отсутствующего устройства из кассы)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetMockDbState();
  });

  afterEach(() => {
    cleanup();
  });

  it('1. Скан неизвестного IMEI в кассе автоматически открывает быструю приёмку и за 1 клик проводит приход ПН + чек продажи', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider theme={crmTheme}>
          <Notifications />
          <PermissionsProvider staff={OWNER_STAFF}>
            <PosScreen
              staff={OWNER_STAFF}
              currentStore={TEST_STORE}
              currentShift={OPEN_SHIFT}
              onRequestOpenShift={() => {}}
            />
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    await screen.findByTestId('pos-open-quick-receive-btn');
    expect(screen.queryByText('Apple iPhone 16 128GB Black')).toBeNull();

    // Кассир пробивает (сканирует в поле поиска + Enter) IMEI нового телефона, которого ещё нет на складе
    const searchInput = screen.getByPlaceholderText('Модель, штрихкод или IMEI…');
    fireEvent.change(searchInput, { target: { value: UNRECEIVED_VALID_IMEI } });
    fireEvent.keyDown(searchInput, { key: 'Enter', code: 'Enter' });

    // Автоматически открывается окно «Быстрая приёмка и продажа из кассы» с этим IMEI
    const codeInput = (await screen.findByTestId('pos-quick-receive-code-input')) as HTMLInputElement;
    expect(codeInput.value).toBe(UNRECEIVED_VALID_IMEI);

    // Заполняем модель и цены (для владельца доступно и поле закупочной цены)
    const modelInput = screen.getByTestId('pos-quick-receive-model-input');
    fireEvent.change(modelInput, { target: { value: 'Apple iPhone 16 Pro 256GB Natural Titanium' } });

    const retailInput = screen.getByTestId('pos-quick-receive-retail-price');
    fireEvent.change(retailInput, { target: { value: '91990' } });

    const costInput = screen.getByTestId('pos-quick-receive-cost-price');
    fireEvent.change(costInput, { target: { value: '78000' } });

    // Выбираем оплату «Карта» и нажимаем «Принять и пробить»
    fireEvent.click(screen.getByRole('button', { name: 'Карта' }));
    fireEvent.click(screen.getByTestId('pos-quick-receive-instant-sell-btn'));

    // Проверяем: 1) проведён складской приход ПН на склад кассы с IMEI и себестоимостью 78 000 ₽
    await waitFor(() => {
      expect(dbState.savedStockDocs).toHaveLength(1);
      expect(dbState.createdSales).toHaveLength(1);
    });

    const postedDoc = dbState.savedStockDocs[0];
    expect(postedDoc.head.type).toBe('in');
    expect(postedDoc.head.wh_to).toBe('wh-soyuz-retail');
    expect(postedDoc.lines[0].cost).toBe(78000);
    expect(postedDoc.lines[0].sale_price).toBe(91990);
    const receivedUnits = postedDoc.lines[0].new_units as Array<Record<string, unknown>>;
    expect(receivedUnits[0].imei).toBe(UNRECEIVED_VALID_IMEI);
    expect(receivedUnits[0].expected_unit).toBeNull();

    // Проверяем: 2) сразу же проведён чек продажи create_pos_sale_once с реальным созданным unit_id!
    const saleCall = dbState.createdSales[0];
    const salePayload = saleCall.p as {
      p_wh: string;
      p_items: Array<{ product_id: string; unit_id: string; price: number; qty: number }>;
      p_payments: Array<{ method: string; amount: number }>;
    };
    expect(salePayload.p_wh).toBe('wh-soyuz-retail');
    expect(salePayload.p_items).toHaveLength(1);
    expect(salePayload.p_items[0].unit_id).toBe('unit-received-1');
    expect(salePayload.p_items[0].price).toBe(91990);
    expect(salePayload.p_payments).toEqual([{ method: 'card', amount: 91990 }]);
  });

  it('2. Клик по карточке товара с 0 шт. и RBAC роли seller: принимает устройство в чек без утечки закупочной цены в DOM', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider theme={crmTheme}>
          <Notifications />
          <PermissionsProvider staff={SELLER_STAFF}>
            <PosScreen
              staff={SELLER_STAFF}
              currentStore={TEST_STORE}
              currentShift={OPEN_SHIFT}
              onRequestOpenShift={() => {}}
            />
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    // Без поискового запроса карточки с 0 шт. НЕ захламляют витрину кассы
    const searchInputInitial = await screen.findByPlaceholderText('Модель, штрихкод или IMEI…');
    expect(screen.queryByText('Apple iPhone 16 128GB Black')).toBeNull();

    // При конкретном поиске появляется аккуратный блок «Найдено в каталоге (нет на остатке точки)»
    fireEvent.change(searchInputInitial, { target: { value: 'iPhone 16' } });
    fireEvent.keyDown(searchInputInitial, { key: 'Enter', code: 'Enter' });

    expect(await screen.findByTestId('pos-search-out-of-stock-panel')).toBeTruthy();
    const cardTitle = await screen.findByText('Apple iPhone 16 128GB Black');
    fireEvent.click(cardTitle);

    // Открывается окно быстрой приёмки с уже предзаполненной моделью и розничной ценой 69 990 ₽
    const modelInput = (await screen.findByTestId('pos-quick-receive-model-input')) as HTMLInputElement;
    expect(modelInput.value).toBe('Apple iPhone 16');
    expect(screen.getAllByText('Apple iPhone 16 128GB Black').length).toBeGreaterThanOrEqual(1);

    // RBAC: у продавца (seller) поле закупочной цены и расчётная маржа полностью отсутствуют в DOM
    expect(screen.queryByTestId('pos-quick-receive-cost-price')).toBeNull();
    expect(screen.queryByText(/Расчётная маржа/i)).toBeNull();

    // Вводим IMEI и нажимаем «Принять и в чек» (чтобы добавить в корзину перед допродажей аксессуаров)
    const codeInput = screen.getByTestId('pos-quick-receive-code-input');
    fireEvent.change(codeInput, { target: { value: UNRECEIVED_VALID_IMEI } });

    fireEvent.click(screen.getByTestId('pos-quick-receive-add-cart-btn'));

    await waitFor(() => {
      expect(dbState.savedStockDocs).toHaveLength(1);
    });
    expect(dbState.savedStockDocs[0].lines[0].cost).toBe(0);

    // Устройство появилось в активном чеке кассы с привязанным IMEI, а модалка закрылась
    expect(await screen.findByText(/В чеке: 1/)).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByTestId('pos-quick-receive-code-input')).toBeNull();
    });

    // Анти-дубль в активном чеке: повторный скан того же IMEI в поле поиска кассы НЕ открывает повторную приёмку
    const searchInput = screen.getByPlaceholderText('Модель, штрихкод или IMEI…');
    fireEvent.change(searchInput, { target: { value: UNRECEIVED_VALID_IMEI } });
    fireEvent.keyDown(searchInput, { key: 'Enter', code: 'Enter' });
    expect(screen.queryByTestId('pos-quick-receive-code-input')).toBeNull();
    expect(await screen.findByText(/Экземпляр уже в чеке/i)).toBeTruthy();
  });

  it('3. ImeiPickerModal предлагает в 1 клик принять и продать IMEI, если отсканированного экземпляра нет среди остатков', () => {
    const onQuickReceive = vi.fn();
    const sampleItem = {
      key: 'product:prod-1',
      kind: 'product' as const,
      filterGroup: 'new' as const,
      productId: 'prod-1',
      serviceId: null,
      name: 'Apple iPhone 16 128GB Black',
      brand: 'Apple',
      model: 'Apple iPhone 16',
      memory: '128GB',
      color: 'Black',
      sku: '',
      barcode: '',
      categoryId: 'cat-apple',
      parentCategoryId: '',
      categoryName: 'Смартфоны Apple',
      conditionLabel: 'Новый' as const,
      rawCondition: 'Новый',
      batteryHealth: null,
      trackSerial: true,
      availableQty: 1,
      price: 69990,
      cost: null,
      units: [
        {
          id: 'u-existing',
          productId: 'prod-1',
          imei: '350185491112228',
          imei2: '',
          serialNo: '',
          warehouseId: 'wh-soyuz-retail',
          status: 'in_stock' as const,
          condition: 'Новый',
          batteryHealth: null,
          kit: '',
          diagnostics: '',
          note: '',
          cost: null,
          price: 69990,
          photoPaths: [],
          originRef: '',
          lastRef: '',
          createdAt: '2026-12-28T10:00:00Z',
        },
      ],
      imeis: ['350185491112228'],
      imeisText: '350185491112228',
    };

    render(
      <MantineProvider theme={crmTheme}>
        <ImeiPickerModal
          item={sampleItem}
          selectedUnitIds={new Set()}
          onSelectUnit={() => {}}
          onRequestQuickReceive={onQuickReceive}
          onClose={() => {}}
        />
      </MantineProvider>,
    );

    const filterInput = screen.getByPlaceholderText(/Скан или фильтр по цифрам IMEI/i);
    fireEvent.change(filterInput, { target: { value: UNRECEIVED_VALID_IMEI } });

    const receiveBtn = screen.getByTestId('imei-picker-quick-receive-btn');
    expect(receiveBtn.textContent).toContain(UNRECEIVED_VALID_IMEI);
    fireEvent.click(receiveBtn);

    expect(onQuickReceive).toHaveBeenCalledWith(sampleItem, UNRECEIVED_VALID_IMEI);
  });

  it('4. Обнаруживает экземпляр на другом складе сети и в 1 клик перемещает его на кассу в чек + блокирует 32-значный EID', async () => {
    dbState.units.push({
      id: 'unit-other-wh-1',
      product_id: 'prod-16-zero',
      imei: UNRECEIVED_VALID_IMEI,
      imei2: '',
      serial_no: '',
      warehouse_id: 'wh-main-warehouse',
      status: 'in_stock',
      condition: 'Новый',
      battery_health: null,
      price: 69990,
      cost: 58500,
      created_at: '2026-12-28T12:00:00Z',
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider theme={crmTheme}>
          <Notifications />
          <PermissionsProvider staff={OWNER_STAFF}>
            <PosScreen
              staff={OWNER_STAFF}
              currentStore={TEST_STORE}
              currentShift={OPEN_SHIFT}
              onRequestOpenShift={() => {}}
            />
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    // Товар лежит на другом складе (0 шт. на кассе) — витрина кассы не захламлена 0-остатками
    const openReceiveBtn = await screen.findByTestId('pos-open-quick-receive-btn');
    expect(screen.queryByText('Apple iPhone 16 128GB Black')).toBeNull();

    // Открываем быструю приёмку по кнопке «+ Приёмка» в тулбаре кассы
    fireEvent.click(openReceiveBtn);
    const codeInput = (await screen.findByTestId('pos-quick-receive-code-input')) as HTMLInputElement;

    // Попытка скана 32-значного EID (eSIM) отклоняется с предупреждением
    fireEvent.change(codeInput, { target: { value: '89049032005008882600055512345678' } });
    expect(codeInput.value).toBe('');
    expect(await screen.findByText(/Отсканирован 32-значный EID/i)).toBeTruthy();

    // Вводим IMEI устройства, лежащего на «Основной склад»
    fireEvent.change(codeInput, { target: { value: UNRECEIVED_VALID_IMEI } });

    const existingAlert = await screen.findByTestId('pos-quick-receive-existing-unit-alert');
    expect(existingAlert.textContent).toContain('Основной склад');

    // В 1 клик перемещаем экземпляр на кассу и добавляем в чек
    fireEvent.click(screen.getByRole('button', { name: /Переместить на эту кассу и добавить в чек/i }));

    await waitFor(() => {
      expect(dbState.savedStockDocs).toHaveLength(1);
    });
    expect(dbState.savedStockDocs[0].head.type).toBe('transfer');
    expect(dbState.savedStockDocs[0].head.wh_from).toBe('wh-main-warehouse');
    expect(dbState.savedStockDocs[0].head.wh_to).toBe('wh-soyuz-retail');
    expect(await screen.findByText(/В чеке: 1/)).toBeTruthy();
  });

  it('5. Анти-костыль инварианты: смена чипсов памяти/цвета не склеивает старую память с новой, а повторный приём проданного IMEI передаёт expected_unit / expected_status / expected_sale (миграция 0065)', async () => {
    const SOLD_IMEI = '350185491112228';
    dbState.units.push({
      id: 'unit-prev-sold-99',
      product_id: 'prod-16-zero',
      imei: SOLD_IMEI,
      imei2: '',
      serial_no: 'SN-SOLD/99,A',
      warehouse_id: '',
      status: 'sold',
      sale_item_id: 4812,
      condition: 'Новый',
      battery_health: null,
      price: 69990,
      cost: 58500,
      created_at: '2026-10-01T12:00:00Z',
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider theme={crmTheme}>
          <Notifications />
          <PermissionsProvider staff={OWNER_STAFF}>
            <PosScreen
              staff={OWNER_STAFF}
              currentStore={TEST_STORE}
              currentShift={OPEN_SHIFT}
              onRequestOpenShift={() => {}}
            />
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    // Находим карточку «Apple iPhone 16 128GB Black» (0 шт.) через поиск в кассе и меняем память на 256GB и цвет на Белый
    const searchInput5 = await screen.findByPlaceholderText('Модель, штрихкод или IMEI…');
    fireEvent.change(searchInput5, { target: { value: 'iPhone 16' } });
    fireEvent.keyDown(searchInput5, { key: 'Enter', code: 'Enter' });
    const cardTitle = await screen.findByText('Apple iPhone 16 128GB Black');
    fireEvent.click(cardTitle);

    await screen.findByTestId('pos-quick-receive-model-input');
    const posStorageInput = screen.getByTestId('pos-quick-receive-storage-select');
    fireEvent.focus(posStorageInput);
    fireEvent.click(posStorageInput);
    fireEvent.click(await screen.findByRole('option', { name: '256GB' }));
    const posColorInput = screen.getByTestId('pos-quick-receive-color-input');
    fireEvent.focus(posColorInput);
    fireEvent.change(posColorInput, { target: { value: 'Бел' } });
    fireEvent.click(await screen.findByRole('option', { name: 'Белый' }));

    // Проверяем, что карточка сформировалась чисто («Apple iPhone 16 256GB Белый»), без «128GB Black 256GB Белый»
    expect(await screen.findByText('Apple iPhone 16 256GB Белый')).toBeTruthy();
    expect(screen.queryByText(/128GB Black 256GB/i)).toBeNull();

    // Вводим ранее проданный IMEI — появляется плашка повторного приёма из миграции 0065
    const codeInput = screen.getByTestId('pos-quick-receive-code-input');
    fireEvent.change(codeInput, { target: { value: SOLD_IMEI } });

    const confirmCheckbox = await screen.findByTestId('pos-quick-receive-confirm-sold-checkbox');

    // Без подтверждения галочкой случайный повторный приём проданного телефона заблокирован
    fireEvent.click(screen.getByTestId('pos-quick-receive-add-cart-btn'));
    expect(await screen.findByTestId('pos-quick-receive-error')).toBeTruthy();
    expect(dbState.savedStockDocs).toHaveLength(0);

    // Отмечаем подтверждение повторного приёма и проводим приёмку в чек
    fireEvent.click(confirmCheckbox);
    fireEvent.click(screen.getByTestId('pos-quick-receive-add-cart-btn'));

    await waitFor(() => {
      expect(dbState.savedStockDocs).toHaveLength(1);
    });

    // Создана новая чистая карточка «Apple iPhone 16 256GB Белый», а в new_units переданы строгие поля миграции 0065
    const createdVariant = dbState.products.find((pr) => pr.name === 'Apple iPhone 16 256GB Белый');
    expect(createdVariant).toBeTruthy();

    const unitJson = (dbState.savedStockDocs[0].lines[0].new_units as Array<Record<string, unknown>>)[0];
    expect(unitJson.expected_unit).toBe('unit-prev-sold-99');
    expect(unitJson.expected_status).toBe('sold');
    expect(unitJson.expected_sale).toBe('4812');
  });

  it('6. Верхняя панель Кассы для новичка: поиск + главное действие на виду, а второстепенные операции собраны в меню «Операции» с подсказками', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider theme={crmTheme}>
          <Notifications />
          <PermissionsProvider staff={OWNER_STAFF}>
            <PosScreen
              staff={OWNER_STAFF}
              currentStore={TEST_STORE}
              currentShift={OPEN_SHIFT}
              requireShift
              onRequestOpenShift={() => {}}
            />
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    const topToolbar = await screen.findByTestId('pos-catalog-top-toolbar');
    expect(topToolbar).toBeTruthy();

    // На виду в верхней панели только поиск, главное действие «+ Приёмка» и аккуратное меню «Операции»
    expect(screen.getByPlaceholderText('Модель, штрихкод или IMEI…')).toBeTruthy();
    expect(screen.getByTestId('pos-open-quick-receive-btn')).toBeTruthy();
    const quickMenuBtn = screen.getByTestId('pos-quick-actions-menu-btn');
    expect(quickMenuBtn).toBeTruthy();

    // Второстепенные кнопки не перегружают верхнюю строку, а раскрываются по клику на «Операции» с понятными описаниями
    fireEvent.click(quickMenuBtn);

    const arbitraryMenuItem = await screen.findByTestId('pos-menu-arbitrary-item');
    expect(arbitraryMenuItem.textContent).toContain('Разовая услуга или свой товар');
    expect(arbitraryMenuItem.textContent).toContain('без склада');

    const preorderMenuItem = screen.getByTestId('pos-menu-preorder');
    expect(preorderMenuItem.textContent).toContain('Оформить предзаказ клиенту');
    expect(preorderMenuItem.textContent).toContain('предоплату');

    expect(screen.getByTestId('pos-menu-refresh-catalog').textContent).toContain(
      'Обновить остатки и цены точки',
    );

    // Клик по пункту «Разовая услуга или свой товар» открывает модалку «Произвольная позиция»
    fireEvent.click(arbitraryMenuItem);
    expect(await screen.findByText('Произвольная позиция')).toBeTruthy();
  });
});
