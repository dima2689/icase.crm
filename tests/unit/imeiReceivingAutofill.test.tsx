import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../src/api/client';
import * as wooSync from '../../src/api/woo';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import { BulkReceivingModal, RECEIVE_DRAFT_STORAGE_KEY } from '../../src/components/stock/BulkReceivingModal';
import {
  getBuiltinRecognitionStats,
  lookupDeviceByCode,
} from '../../src/features/stock/deviceRecognitionDb';
import {
  areColorsEquivalent,
  composeCanonicalDeviceProductName,
  extractColorFromText,
  findCatalogProductForTac,
  lookupTacModel,
  preloadGsmaTacDatabase,
  registerServerDeviceHints,
  resolveBestCategoryForDevice,
  stripRecognizedColorsFromText,
} from '../../src/features/stock/tacDatabase';
import type { StaffProfile, StorePoint } from '../../src/api/types';

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>{ui}</MantineProvider>
    </QueryClientProvider>,
  );
}

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner-imei',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const STORE_POINT: StorePoint = {
  id: 'loc-main',
  name: 'ТЦ Союз',
  address: 'пр. Циолковского, 76А',
  phone: '+7 (986) 152-52-52',
  cashWh: 'wh-cash',
  serviceWh: 'wh-service',
  singleShop: false,
  sort: 1,
  isActive: true,
};

describe('Честное распознавание IMEI без выдуманных полей и жёсткая защита от аксессуаров/стёкол', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('распаковывает полный справочник GSMA TAC (>75 000 кодов) и распознаёт реальные IMEI Apple, Samsung, Google Pixel и Realme', async () => {
    const loadedCount = await preloadGsmaTacDatabase();
    expect(loadedCount).toBeGreaterThan(75000);
    expect(getBuiltinRecognitionStats().tacCount).toBeGreaterThan(75000);

    expect(lookupTacModel('350069706647923')?.model).toBe('iPhone 15 Pro Max');
    expect(lookupTacModel('350588700564529')?.model).toBe('iPhone 11');
    expect(lookupTacModel('350019651234565')?.model).toBe('iPhone 13');
    expect(lookupTacModel('350020981234564')?.model).toBe('iPhone 15 Pro');
    expect(lookupTacModel('350067811234561')?.model).toBe('iPhone 16 Pro Max');
    expect(lookupTacModel('350117731234561')?.model).toBe('Galaxy Z Fold 7');
    expect(lookupTacModel('350255141234563')?.model).toBe('Pixel 9A');
    expect(lookupTacModel('861334081234560')?.model).toBe('C85 Pro');
  });

  it('регрессия скриншота 350069706647923: НИКОГДА не подставляет «Защитное стекло Remax iPhone 15 Pro Max», категорию «Стекла» или выдуманные память/цену', async () => {
    await preloadGsmaTacDatabase();
    const user = userEvent.setup();

    const categories = [
      { id: 'cat-glass', name: 'Стекла', parentId: null, isDevice: false, isUsed: false },
      { id: 'cat-cases-iphone', name: 'Чехлы на iPhone', parentId: null, isDevice: false, isUsed: false },
      { id: 'cat-apple', name: 'Смартфоны Apple', parentId: null, isDevice: true, isUsed: false },
    ];

    const products = [
      {
        id: 'glass-remax-15pm',
        name: 'Защитное стекло Remax iPhone 15 Pro Max',
        categoryId: 'cat-glass',
        brand: 'Remax',
        model: 'iPhone 15 Pro Max',
        memory: '',
        color: '',
        trackSerial: false,
        barcode: '',
        condition: 'Новый',
        price: 1500,
        cost: 200,
      },
      {
        id: 'case-15pm',
        name: 'Чехол Silicone Case iPhone 15 Pro Max',
        categoryId: 'cat-cases-iphone',
        brand: 'Apple',
        model: 'iPhone 15 Pro Max',
        memory: '',
        color: '',
        trackSerial: true, // даже если кто-то ошибочно включил trackSerial у чехла
        barcode: '',
        condition: 'Новый',
        price: 1900,
        cost: 400,
      },
    ];

    const tacHit = lookupTacModel('350069706647923')!;
    expect(findCatalogProductForTac(tacHit, products, categories)).toBeNull();
    expect(
      resolveBestCategoryForDevice({
        brand: 'Apple',
        modelName: 'iPhone 15 Pro Max',
        condition: 'new',
        categories,
      }),
    ).toBe('cat-apple');

    renderWithProviders(
      <BulkReceivingModal
        opened
        onClose={() => undefined}
        staff={OWNER_STAFF}
        currentStore={STORE_POINT}
        defaultWarehouseId="wh-cash"
        warehouses={[
          {
            id: 'wh-cash',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            pointId: 'loc-main',
            pointName: 'ТЦ Союз',
            isActive: true,
          },
        ]}
        categories={categories}
        suppliers={[]}
        existingProducts={products}
        existingRows={[]}
        activeImeis={[]}
      />,
    );

    const topScannerInput = screen.getByTestId('smart-box-scan-input');
    await user.type(topScannerInput, '350069706647923');

    await waitFor(() => {
      const modelInput = screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement;
      expect(modelInput.value).toBe('iPhone 15 Pro Max');
    });

    const catInput = screen.getByRole('textbox', { name: 'Категория' }) as HTMLInputElement;
    const storageInput = screen.getByRole('textbox', { name: 'Память' }) as HTMLInputElement;
    const colorInput = screen.getByRole('textbox', { name: 'Цвет' }) as HTMLInputElement;
    const retailInput = screen.getByLabelText(/Розничная цена/i) as HTMLInputElement;

    expect(catInput.value).toBe('Смартфоны Apple');
    // Никаких выдуманных памяти, цвета и цены 1 500 ₽ от стекла!
    expect(storageInput.value).toBe('');
    expect(colorInput.value).toBe('');
    expect(retailInput.value).toBe('');

    // Внизу под Памятью и Цветом нет серых кнопок-чипсов
    expect(screen.queryByRole('button', { name: '128' })).toBeNull();
    expect(screen.queryByRole('button', { name: '256' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Натуральный титан' })).toBeNull();
    expect(screen.queryByTestId('official-color-chips')).toBeNull();

    // Память открывается выпадающим списком с заводскими объёмами iPhone 15 Pro Max (256GB / 512GB / 1TB, без 64GB и 128GB)
    await user.click(storageInput);
    expect(await screen.findByRole('option', { name: '256GB' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '512GB' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '1TB' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '128GB' })).toBeNull();
    expect(screen.queryByRole('option', { name: '2TB' })).toBeNull();

    // Цвет не открывает список при пустом клике, но начинает предлагать варианты при вводе первых букв
    await user.click(colorInput);
    expect(screen.queryByRole('option', { name: 'Натуральный титан' })).toBeNull();
    await user.type(colorInput, 'Нат');
    expect(await screen.findByRole('option', { name: 'Натуральный титан' })).toBeTruthy();
  }, 15000);

  it('по голому IMEI не выдумывает чужой цвет/память из случайной карточки, но мгновенно подтягивает карточку и её цену при клике на чипс памяти/цвета', async () => {
    await preloadGsmaTacDatabase();
    const user = userEvent.setup();

    window.localStorage.setItem(
      RECEIVE_DRAFT_STORAGE_KEY,
      JSON.stringify({
        batchStreamMode: false,
        formValues: {
          warehouseId: 'wh-cash',
          trackingType: 'imei',
          serialOrImei: '',
          modelId: '',
          modelName: 'Старый черновик',
          categoryId: '',
          condition: 'new',
          battery: null,
          storage: '512GB',
          quantity: 1,
          purchasePrice: '',
          retailPrice: 1500,
          color: '',
          sourceKind: 'purchase',
          supplierId: '',
          comment: '',
          notes: '',
        },
        batchQueue: [],
        scannedBoxState: null,
      }),
    );

    renderWithProviders(
      <BulkReceivingModal
        opened
        onClose={() => undefined}
        staff={OWNER_STAFF}
        currentStore={STORE_POINT}
        defaultWarehouseId="wh-cash"
        warehouses={[
          {
            id: 'wh-cash',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            pointId: 'loc-main',
            pointName: 'ТЦ Союз',
            isActive: true,
          },
        ]}
        categories={[
          { id: 'cat-apple', name: 'Смартфоны Apple', parentId: null, isDevice: true, isUsed: false },
        ]}
        suppliers={[]}
        existingProducts={[
          {
            id: 'prod-13-128',
            name: 'Apple iPhone 13 128GB Midnight',
            categoryId: 'cat-apple',
            brand: 'Apple',
            model: 'iPhone 13',
            memory: '128GB',
            color: 'Midnight',
            trackSerial: true,
            barcode: '',
            condition: 'Новый',
            price: 49990,
            cost: 42500,
          },
        ]}
        existingRows={[]}
        activeImeis={[]}
      />,
    );

    const topScannerInput = screen.getByTestId('smart-box-scan-input');
    await user.type(topScannerInput, '350019651234565');

    await waitFor(() => {
      const modelInput = screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement;
      expect(modelInput.value).toBe('iPhone 13');
    });

    const storageInput = screen.getByRole('textbox', { name: 'Память' }) as HTMLInputElement;
    const retailInput = screen.getByLabelText(/Розничная цена/i) as HTMLInputElement;
    // Старый черновик (512GB / 1500) сброшен, ничего не выдумано
    expect(storageInput.value).toBe('');
    expect(retailInput.value).toBe('');

    // Выбор «128GB» в выпадающем списке памяти находит единственную серийную карточку 128GB в каталоге и подтягивает её цену 49 990 ₽
    await user.click(storageInput);
    await user.click(await screen.findByRole('option', { name: '128GB' }));
    await waitFor(() => {
      const modelInput = screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement;
      expect(modelInput.value).toBe('Apple iPhone 13 128GB Midnight');
    });
    expect(screen.getByDisplayValue('49 990')).toBeTruthy();
    expect(screen.getByDisplayValue('42 500')).toBeTruthy();
  }, 15000);

  it('применяет серверную историю магазина public.device_hints для артикулов коробок (part:*) и распознаёт коробку iPhone 11 MHDJ3RU/A / UPC 194252099469', async () => {
    await preloadGsmaTacDatabase();
    registerServerDeviceHints([
      {
        key: 'part:MTUX3',
        brand: 'Apple',
        modelName: 'Apple iPhone 15 Pro 256GB Natural Titanium',
        storage: '256GB',
        color: 'Natural Titanium',
        hits: 10,
      },
    ]);

    const partHit = lookupDeviceByCode('1PMTUX3ZP/A');
    expect(partHit?.storage).toBe('256GB');
    expect(partHit?.color).toBe('Natural Titanium');

    const mpnHit = lookupDeviceByCode('MHDJ3RU/A');
    expect(mpnHit?.modelName).toContain('iPhone 11');
    expect(mpnHit?.storage).toBe('128GB');
    expect(mpnHit?.color).toBe('White');

    const upcHit = lookupDeviceByCode('194252099469');
    expect(upcHit?.modelName).toContain('iPhone 11');
    expect(upcHit?.storage).toBe('128GB');
    expect(upcHit?.color).toBe('White');
  });

  it('сквозной 14-этапный конвейер приёмки: 3 ветки (Новое | Б/У | Аксессуар), блокировка дубля внутри накладной, единый save_stock_document с part_no/diagnostics и синк сайта', async () => {
    await preloadGsmaTacDatabase();
    const user = userEvent.setup({ delay: null });

    const savedDocs: Array<Record<string, unknown>> = [];
    const createdProducts: Array<Record<string, unknown>> = [];

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockImplementation((async (
      fnName: string,
      args?: Record<string, unknown>,
    ) => {
      if (fnName === 'save_stock_document') {
        savedDocs.push(args ?? {});
        return { data: { id: 'doc-mixed-1', num: 'ПН-777' }, error: null };
      }
      if (fnName === 'device_lookup') {
        return { data: null, error: null };
      }
      return { data: [], error: null };
    }) as unknown as typeof supabase.rpc);

    const origFrom = supabase.from.bind(supabase);
    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
      if (table === 'products') {
        let filterCol = '';
        let filterVal: unknown = null;
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: (col: string, val: unknown) => {
            filterCol = col;
            filterVal = val;
            return chain;
          },
          ilike: () => chain,
          limit: async () => ({ data: [], error: null }),
          maybeSingle: async () => {
            if (filterCol === 'id' && filterVal === 'glass-remax-15pm') {
              return {
                data: { id: 'glass-remax-15pm', track_serial: false, category_id: 'cat-glass' },
                error: null,
              };
            }
            return { data: null, error: null };
          },
          update: () => ({
            eq: async () => ({ data: null, error: null }),
          }),
          insert: (payload: Record<string, unknown>) => {
            createdProducts.push(payload);
            const newId = `created-prod-${createdProducts.length}`;
            return {
              select: () => ({
                single: async () => ({
                  data: { id: newId, track_serial: Boolean(payload.track_serial) },
                  error: null,
                }),
              }),
            };
          },
        };
        return chain as ReturnType<typeof supabase.from>;
      }
      if (table === 'points') {
        const pointsResult = {
          data: [
            {
              id: 'loc-main',
              name: 'ТЦ Союз',
              address: 'пр. Циолковского, 76А',
              phone: '+7 (986) 152-52-52',
              cash_wh: 'wh-cash',
              service_wh: 'wh-service',
              single_shop: false,
              sort: 1,
              is_active: true,
            },
          ],
          error: null,
        };
        const pointsChain: Record<string, unknown> = {
          select: () => pointsChain,
          eq: () => pointsChain,
          order: () => pointsChain,
          then: (onFulfilled: (val: typeof pointsResult) => unknown) =>
            Promise.resolve(pointsResult).then(onFulfilled),
        };
        return pointsChain as ReturnType<typeof supabase.from>;
      }
      if (table === 'device_hints' || table === 'stock_doc_photos') {
        const emptyChain: Record<string, unknown> = {
          select: () => emptyChain,
          order: () => emptyChain,
          limit: async () => ({ data: [], error: null }),
          insert: async () => ({ data: null, error: null }),
        };
        return emptyChain as ReturnType<typeof supabase.from>;
      }
      return origFrom(table as never);
    }) as typeof supabase.from);

    const wooSpy = vi
      .spyOn(wooSync, 'triggerWooSyncInBackground')
      .mockImplementation(() => undefined);

    try {
      const categories = [
        { id: 'cat-apple', name: 'Смартфоны Apple', parentId: null, isDevice: true, isUsed: false },
        { id: 'cat-used', name: 'Смартфоны Б/У', parentId: null, isDevice: true, isUsed: true },
        { id: 'cat-glass', name: 'Стекла', parentId: null, isDevice: false, isUsed: false },
      ];

      renderWithProviders(
        <BulkReceivingModal
          opened
          onClose={() => undefined}
          staff={OWNER_STAFF}
          currentStore={STORE_POINT}
          defaultWarehouseId="wh-cash"
          warehouses={[
            {
              id: 'wh-cash',
              name: 'Витрина ТЦ Союз',
              kind: 'retail',
              pointId: 'loc-main',
              pointName: 'ТЦ Союз',
              isActive: true,
            },
          ]}
          categories={categories}
          suppliers={[]}
          existingProducts={[
            {
              id: 'glass-remax-15pm',
              name: 'Защитное стекло Remax iPhone 15 Pro Max',
              categoryId: 'cat-glass',
              brand: 'Remax',
              model: 'iPhone 15 Pro Max',
              memory: '',
              color: '',
              trackSerial: false,
              barcode: '4601234567890',
              condition: 'Новый',
              price: 1500,
              cost: 250,
            },
          ]}
          existingRows={[]}
          activeImeis={[]}
        />,
      );

      // 1) Ветка «Новое»: скан MPN коробки MHDJ3RU/A + скан IMEI 350588700564529 -> добавление в накладную
      const topScanner = screen.getByTestId('smart-box-scan-input');
      await user.type(topScanner, 'MHDJ3RU/A{Enter}');
      await waitFor(() => {
        expect((screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement).value).toContain(
          'iPhone 11',
        );
      });
      expect((screen.getByRole('textbox', { name: 'Память' }) as HTMLInputElement).value).toBe(
        '128GB',
      );
      expect((screen.getByRole('textbox', { name: 'Цвет' }) as HTMLInputElement).value).toBe(
        'White',
      );

      await user.type(topScanner, '350588700564529');
      const retailInput = screen.getByLabelText(/Розничная цена/i);
      await user.clear(retailInput);
      await user.type(retailInput, '42000');

      await user.click(screen.getByTestId('add-to-invoice-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('staged-invoice-panel')).toBeTruthy();
      });
      expect(screen.getByTestId('staged-invoice-panel').textContent).toContain(
        'Накладная (1 поз. · 1 шт.)',
      );

      // 2) Проверка дубликатов внутри формируемой накладной
      await user.type(topScanner, '350588700564529');
      await waitFor(() => {
        expect(screen.getByTestId('imei-duplicate-warning').textContent).toContain(
          'уже добавлен в текущую очередь накладной',
        );
      });

      // 3) Ветка «Б/У»: переключение на Б/У, скан IMEI 350069706647923, диагностика + дефекты + АКБ
      await user.click(screen.getByText('Б/У', { exact: true }));
      const imeiField = screen.getByPlaceholderText(/15 цифр IMEI/i);
      await user.clear(imeiField);
      await user.type(imeiField, '350069706647923');

      await waitFor(() => {
        expect((screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement).value).toBe(
          'iPhone 15 Pro Max',
        );
      });
      const usedStorageInput = screen.getByTestId('receive-storage-select');
      await user.click(usedStorageInput);
      await user.click(await screen.findByRole('option', { name: '256GB' }));
      const usedColorInput = screen.getByTestId('receive-color-input');
      await user.clear(usedColorInput);
      await user.type(usedColorInput, 'Нат');
      await user.click(await screen.findByRole('option', { name: 'Натуральный титан' }));

      // Отмечаем чек-лист диагностики Б/У (FMI Off) и указываем дефект
      await user.click(screen.getByRole('button', { name: /Чек-лист диагностики/i }));
      await user.click(screen.getByTestId('inspection-mark-all-ok'));
      await user.click(screen.getByTestId('inspection-fmi_off-ok'));
      await user.click(screen.getByTestId('inspection-imei_match-ok'));
      const notesInput = screen.getByPlaceholderText(/царапина на рамке/i);
      await user.type(notesInput, 'Царапина на грани');

      const retailUsed = screen.getByLabelText(/Розничная цена/i);
      await user.clear(retailUsed);
      await user.type(retailUsed, '88000');

      await user.click(screen.getByTestId('add-to-invoice-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('staged-invoice-panel').textContent).toContain(
          'Накладная (2 поз. · 2 шт.)',
        );
      });

      // 4) Ветка «Аксессуар»: переключатель скрывает Память/Цвет, скан EAN 4601234567890 дважды инкрементирует количество
      await user.click(screen.getByText('Аксессуар', { exact: true }));
      expect(screen.queryByRole('textbox', { name: 'Память' })).toBeNull();
      expect(screen.queryByRole('textbox', { name: 'Цвет' })).toBeNull();

      await user.type(topScanner, '4601234567890{Enter}');
      await user.type(topScanner, '4601234567890{Enter}');
      await waitFor(() => {
        expect((screen.getByRole('textbox', { name: /Кол-во/i }) as HTMLInputElement).value).toBe('2');
      });

      await user.click(screen.getByTestId('add-to-invoice-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('staged-invoice-panel').textContent).toContain(
          'Накладная (3 поз. · 4 шт.)',
        );
      });

      // 5) Проведение всей смешанной накладной одним атомарным документом save_stock_document
      await user.click(screen.getByTestId('post-invoice-submit-btn'));

      await waitFor(() => expect(savedDocs).toHaveLength(1), { timeout: 5000 });

      const docCall = savedDocs[0];
      const pLines = docCall.p_lines as Array<{
        product_id: string;
        qty: number;
        new_units: Array<Record<string, unknown>>;
      }>;
      expect(pLines.length).toBe(3);

      // Линия 1 (Новый iPhone 11): передан part_no 'MHDJ3RU/A' для серверного триггера units_learn (public.device_hints)
      expect(pLines[0].new_units[0].imei).toBe('350588700564529');
      expect(pLines[0].new_units[0].part_no).toBe('MHDJ3RU/A');

      // Линия 2 (Б/У iPhone 15 Pro Max): сохранены АКБ и диагностика/дефекты
      expect(pLines[1].new_units[0].imei).toBe('350069706647923');
      expect(pLines[1].new_units[0].condition).toBe('Б/у отличное');
      expect(String(pLines[1].new_units[0].diagnostics ?? '')).toContain('Царапина на грани');

      // Линия 3 (Аксессуар): количественная позиция 2 шт.
      expect(pLines[2].product_id).toBe('glass-remax-15pm');
      expect(pLines[2].qty).toBe(2);
      expect(pLines[2].new_units).toEqual([]);

      // Созданные карточки получили полные канонические имена модификаций («Модель + Память + Цвет») без склеивания объёмов
      expect(createdProducts.map((p) => p.name)).toEqual([
        'iPhone 11 128GB White',
        'iPhone 15 Pro Max 256GB Натуральный титан',
      ]);

      // Синхронизация с сайтом вызвана со всеми 3 productIds (включая 2 только что созданные карточки смартфонов!)
      expect(wooSpy).toHaveBeenCalledWith({
        reason: 'receiving',
        productIds: expect.arrayContaining([
          'created-prod-1',
          'created-prod-2',
          'glass-remax-15pm',
        ]),
      });
    } finally {
      rpcSpy.mockRestore();
      fromSpy.mockRestore();
      wooSpy.mockRestore();
    }
  }, 30000);

  it('фильтр цветов сохраняет модель и память при повторной обработке каталога', () => {
    for (let pass = 0; pass < 2; pass += 1) {
      expect(stripRecognizedColorsFromText('  Galaxy   S25 256GB  ')).toBe('Galaxy S25 256GB');
      expect(stripRecognizedColorsFromText('Black Titanium iPhone 15 Pro Чёрный титан 128GB'))
        .toBe('iPhone 15 Pro 128GB');
      expect(stripRecognizedColorsFromText('Blue Blue  Apple   Space Gray')).toBe('Apple');
      expect(stripRecognizedColorsFromText('Серый космос')).toBe('');
    }
  });

  it('двуязычная канонизация цветов RU ↔ EN и сборка полного названия модификации без дублей и склеивания объёмов', () => {
    expect(areColorsEquivalent('Натуральный титан', 'Natural Titanium')).toBe(true);
    expect(areColorsEquivalent('Космический черный', 'Space Black')).toBe(true);
    expect(areColorsEquivalent('Серый космос', 'Space Gray')).toBe(true);
    expect(areColorsEquivalent('Темно-фиолетовый', 'Deep Purple')).toBe(true);
    expect(areColorsEquivalent('Тихоокеанский синий', 'Pacific Blue')).toBe(true);
    expect(areColorsEquivalent('Небесно-голубой', 'Sierra Blue')).toBe(true);
    expect(areColorsEquivalent('Альпийский зеленый', 'Alpine Green')).toBe(true);
    expect(areColorsEquivalent('Темно-зеленый', 'Midnight Green')).toBe(true);
    expect(areColorsEquivalent('Темная ночь', 'Midnight')).toBe(true);
    expect(areColorsEquivalent('Сияющая звезда', 'Starlight')).toBe(true);
    expect(areColorsEquivalent('Космический оранжевый', 'Cosmic Orange')).toBe(true);
    expect(extractColorFromText('Apple iPhone 14 Pro 256GB Космический черный')).toBe('Space Black');

    expect(
      composeCanonicalDeviceProductName('iPhone 15 Pro Max', '256GB', 'Натуральный титан'),
    ).toBe('iPhone 15 Pro Max 256GB Натуральный титан');
    expect(
      composeCanonicalDeviceProductName('iPhone 15 Pro Max', '512GB', 'Синий титан'),
    ).toBe('iPhone 15 Pro Max 512GB Синий титан');
    // Не дублирует память и двуязычный цвет, если карточка уже на английском
    expect(
      composeCanonicalDeviceProductName(
        'Apple iPhone 14 Pro 256GB Space Black',
        '256GB',
        'Космический черный',
      ),
    ).toBe('Apple iPhone 14 Pro 256GB Space Black');
  });

  it('Поточная партия → «В накладную (N шт.)»: собирает несколько партий разных модификаций в один приходный документ', async () => {
    await preloadGsmaTacDatabase();
    const user = userEvent.setup({ delay: null });

    const savedDocs: Array<Record<string, unknown>> = [];
    const createdProducts: Array<Record<string, unknown>> = [];

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockImplementation((async (
      fnName: string,
      args?: Record<string, unknown>,
    ) => {
      if (fnName === 'save_stock_document') {
        savedDocs.push(args ?? {});
        return { data: { id: 'doc-multi-batch-1', num: 'ПН-888' }, error: null };
      }
      return { data: null, error: null };
    }) as unknown as typeof supabase.rpc);

    const origFrom = supabase.from.bind(supabase);
    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
      if (table === 'points') {
        const res = {
          data: [
            {
              id: 'loc-main',
              name: 'ТЦ Союз',
              address: 'пр. Циолковского, 76А',
              phone: '+7 (986) 152-52-52',
              cash_wh: 'wh-cash',
              service_wh: 'wh-service',
              single_shop: false,
              sort: 1,
              is_active: true,
            },
          ],
          error: null,
        };
        const ch: Record<string, unknown> = {
          select: () => ch,
          eq: () => ch,
          order: () => ch,
          then: (cb: (v: typeof res) => unknown) => Promise.resolve(res).then(cb),
        };
        return ch as ReturnType<typeof supabase.from>;
      }
      if (table === 'products') {
        const ch: Record<string, unknown> = {
          select: () => ch,
          eq: () => ch,
          ilike: () => ch,
          limit: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
          insert: (payload: Record<string, unknown>) => {
            createdProducts.push(payload);
            const newId = `batch-prod-${createdProducts.length}`;
            return {
              select: () => ({
                single: async () => ({
                  data: { id: newId, track_serial: Boolean(payload.track_serial) },
                  error: null,
                }),
              }),
            };
          },
        };
        return ch as ReturnType<typeof supabase.from>;
      }
      if (table === 'device_hints' || table === 'stock_doc_photos') {
        const ch: Record<string, unknown> = {
          select: () => ch,
          order: () => ch,
          limit: async () => ({ data: [], error: null }),
          insert: async () => ({ data: null, error: null }),
        };
        return ch as ReturnType<typeof supabase.from>;
      }
      return origFrom(table as never);
    }) as typeof supabase.from);

    try {
      renderWithProviders(
        <BulkReceivingModal
          opened
          onClose={() => undefined}
          staff={OWNER_STAFF}
          currentStore={STORE_POINT}
          defaultWarehouseId="wh-cash"
          warehouses={[
            {
              id: 'wh-cash',
              name: 'Витрина ТЦ Союз',
              kind: 'retail',
              pointId: 'loc-main',
              pointName: 'ТЦ Союз',
              isActive: true,
            },
          ]}
          categories={[
            { id: 'cat-apple', name: 'Смартфоны Apple', parentId: null, isDevice: true, isUsed: false },
          ]}
          suppliers={[]}
          existingProducts={[]}
          existingRows={[]}
          activeImeis={[]}
        />,
      );

      // Включаем «Поточная партия»
      await user.click(screen.getByText('Поточная партия', { exact: true }));

      // Партия №1: iPhone 15 Pro Max 256GB Натуральный титан (115 000 ₽)
      const topScanner = screen.getByTestId('smart-box-scan-input');
      await user.type(topScanner, '350069706647923{Enter}');
      await waitFor(() => {
        expect((screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement).value).toBe(
          'iPhone 15 Pro Max',
        );
      });
      await user.click(screen.getByTestId('receive-storage-select'));
      await user.click(await screen.findByRole('option', { name: '256GB' }));
      const batchColor1 = screen.getByTestId('receive-color-input');
      await user.clear(batchColor1);
      await user.type(batchColor1, 'Нат');
      await user.click(await screen.findByRole('option', { name: 'Натуральный титан' }));
      const retailInput = screen.getByLabelText(/Розничная цена/i);
      await user.clear(retailInput);
      await user.type(retailInput, '115000');

      // Перекладываем партию №1 в общую накладную
      await user.click(screen.getByTestId('batch-add-to-invoice-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('staged-invoice-panel').textContent).toContain(
          'Накладная (1 поз. · 1 шт.)',
        );
      });

      // Партия №2 в эту же накладную: iPhone 15 Pro Max 512GB Синий титан (135 000 ₽)
      await user.type(topScanner, '350069706647931{Enter}');
      await waitFor(() => {
        expect((screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement).value).toBe(
          'iPhone 15 Pro Max',
        );
      });
      await user.click(screen.getByTestId('receive-storage-select'));
      await user.click(await screen.findByRole('option', { name: '512GB' }));
      const batchColor2 = screen.getByTestId('receive-color-input');
      await user.clear(batchColor2);
      await user.type(batchColor2, 'Синий т');
      await user.click(await screen.findByRole('option', { name: 'Синий титан' }));
      const retailInput2 = screen.getByLabelText(/Розничная цена/i);
      await user.clear(retailInput2);
      await user.type(retailInput2, '135000');

      // Проводим обе партии одним документом «Провести всё (2 шт.)»
      const submit = await screen.findByTestId('batch-receive-submit-btn');
      await waitFor(() => {
        expect(submit.textContent).toContain('Провести всё (2 шт.)');
        expect((submit as HTMLButtonElement).disabled).toBe(false);
      });
      await user.click(submit);

      await waitFor(() => expect(savedDocs).toHaveLength(1), { timeout: 5000 });

      // Созданы ДВЕ отдельные карточки для 256GB и 512GB (без склеивания цен и модификаций!)
      expect(createdProducts.map((p) => ({ name: p.name, memory: p.memory, price: p.price }))).toEqual([
        {
          name: 'iPhone 15 Pro Max 256GB Натуральный титан',
          memory: '256GB',
          price: 115000,
        },
        {
          name: 'iPhone 15 Pro Max 512GB Синий титан',
          memory: '512GB',
          price: 135000,
        },
      ]);
    } finally {
      rpcSpy.mockRestore();
      fromSpy.mockRestore();
    }
  }, 30000);
});
