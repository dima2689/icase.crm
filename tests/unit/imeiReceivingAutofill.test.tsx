import { beforeEach, describe, expect, it } from 'vitest';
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
  findCatalogProductForTac,
  lookupTacModel,
  preloadGsmaTacDatabase,
  registerServerDeviceHints,
  resolveBestCategoryForDevice,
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

    // Для iPhone 15 Pro Max показаны ТОЛЬКО реальные заводские чипсы 256 / 512 / 1TB (без 64 и 128) и 4 официальных цвета
    expect(screen.queryByRole('button', { name: '128' })).toBeNull();
    expect(screen.getByRole('button', { name: '256' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '512' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '1TB' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Натуральный титан' })).toBeTruthy();
  });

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

    // Один клик по чипсу «128» находит единственную серийную карточку 128GB в каталоге и подтягивает её цену 49 990 ₽
    await user.click(screen.getByRole('button', { name: '128' }));
    await waitFor(() => {
      const modelInput = screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement;
      expect(modelInput.value).toBe('Apple iPhone 13 128GB Midnight');
    });
    expect(screen.getByDisplayValue('49 990')).toBeTruthy();
    expect(screen.getByDisplayValue('42 500')).toBeTruthy();
  });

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
});
