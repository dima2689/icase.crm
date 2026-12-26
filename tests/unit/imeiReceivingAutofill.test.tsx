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
  lookupTacModel,
  preloadGsmaTacDatabase,
  registerServerDeviceHints,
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

describe('Полное распознавание IMEI (78 000+ GSMA TAC + серверные device_hints) и автозаполнение полей Приёмки', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('распаковывает полный справочник GSMA TAC (>75 000 кодов) и распознаёт реальные IMEI Apple, Samsung, Google Pixel и Realme', async () => {
    const loadedCount = await preloadGsmaTacDatabase();
    expect(loadedCount).toBeGreaterThan(75000);
    expect(getBuiltinRecognitionStats().tacCount).toBeGreaterThan(75000);

    // Реальные GSMA TAC, которых не было в старой урезанной базе на 180 строк:
    expect(lookupTacModel('350019651234565')?.model).toBe('iPhone 13');
    expect(lookupTacModel('350020981234564')?.model).toBe('iPhone 15 Pro');
    expect(lookupTacModel('350067811234561')?.model).toBe('iPhone 16 Pro Max');
    expect(lookupTacModel('350117731234561')?.model).toBe('Galaxy Z Fold 7');
    expect(lookupTacModel('350255141234563')?.model).toBe('Pixel 9A');
    expect(lookupTacModel('861334081234560')?.model).toBe('C85 Pro');
  });

  it('применяет серверную историю магазина public.device_hints (TAC и Part Number коробки) с приоритетом над общим справочником', async () => {
    await preloadGsmaTacDatabase();
    registerServerDeviceHints([
      {
        key: 'tac:35002098',
        brand: 'Apple',
        modelName: 'Apple iPhone 15 Pro 256GB Natural Titanium',
        storage: '256GB',
        color: 'Natural Titanium',
        hits: 14,
      },
    ]);

    const match = lookupDeviceByCode(
      '350020981234564',
      [
        {
          id: 'p-128',
          name: 'Apple iPhone 15 Pro 128GB Black Titanium',
          categoryId: 'cat-apple',
          brand: 'Apple',
          model: 'iPhone 15 Pro',
          memory: '128GB',
          color: 'Black Titanium',
          trackSerial: true,
          barcode: '',
          condition: 'Новый',
          price: 89990,
          cost: 79000,
        },
        {
          id: 'p-256',
          name: 'Apple iPhone 15 Pro 256GB Natural Titanium',
          categoryId: 'cat-apple',
          brand: 'Apple',
          model: 'iPhone 15 Pro',
          memory: '256GB',
          color: 'Natural Titanium',
          trackSerial: true,
          barcode: '',
          condition: 'Новый',
          price: 99990,
          cost: 88000,
        },
      ],
      [{ id: 'cat-apple', name: 'Смартфоны Apple', parentId: null, isDevice: true, isUsed: false }],
    );

    expect(match?.source).toBe('learned_tac');
    expect(match?.modelId).toBe('p-256');
    expect(match?.storage).toBe('256GB');
    expect(match?.color).toBe('Natural Titanium');
    expect(match?.retailPrice).toBe(99990);
  });

  it('автоматически заполняет IMEI, Модель, Категорию, Память, Цвет и Цену при вводе 15 цифр в верхнее поле сканера БЕЗ нажатия Enter', async () => {
    await preloadGsmaTacDatabase();
    const user = userEvent.setup();

    // Положим старый черновик в localStorage, чтобы убедиться, что он НЕ блокирует распознавание нового IMEI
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
          storage: '',
          quantity: 1,
          purchasePrice: '',
          retailPrice: '',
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
          { id: 'cat-android', name: 'Смартфоны Android', parentId: null, isDevice: true, isUsed: false },
        ]}
        suppliers={[]}
        existingProducts={[
          {
            id: 'prod-13',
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

    // Вводим реальный GSMA IMEI iPhone 13 (350019651234565) в верхнее поле сканера БЕЗ нажатия Enter!
    const topScannerInput = screen.getByTestId('smart-box-scan-input');
    await user.type(topScannerInput, '350019651234565');

    await waitFor(() => {
      const modelInput = screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement;
      expect(modelInput.value).toBe('Apple iPhone 13 128GB Midnight');
    });

    const storageInput = screen.getByRole('textbox', { name: 'Память' }) as HTMLInputElement;
    const colorInput = screen.getByRole('textbox', { name: 'Цвет' }) as HTMLInputElement;
    expect(storageInput.value).toBe('128GB');
    expect(colorInput.value).toBe('Midnight');
    const imeiField = document.querySelector('input[data-scanner-input="true"]') as HTMLInputElement;
    expect(imeiField?.value).toBe('350019651234565');
    expect(screen.getByDisplayValue('49 990')).toBeTruthy();
    expect(screen.getByDisplayValue('42 500')).toBeTruthy();
  });

  it('автоматически заполняет Модель, Категорию и базовую Память по IMEI даже если карточки этой модели ещё НЕТ в каталоге', async () => {
    await preloadGsmaTacDatabase();
    const user = userEvent.setup();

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
          { id: 'cat-samsung', name: 'Смартфоны Samsung', parentId: null, isDevice: true, isUsed: false },
        ]}
        suppliers={[]}
        existingProducts={[]}
        existingRows={[]}
        activeImeis={[]}
      />,
    );

    // Вводим реальный GSMA IMEI Samsung Galaxy Z Fold 7 (350117731234561) при абсолютно пустом каталоге
    const topScannerInput = screen.getByTestId('smart-box-scan-input');
    await user.type(topScannerInput, '350117731234561');

    await waitFor(() => {
      const modelInput = screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement;
      expect(modelInput.value).toBe('Samsung Galaxy Z Fold 7');
    });

    const storageInput = screen.getByRole('textbox', { name: 'Память' }) as HTMLInputElement;
    expect(storageInput.value).toBe('256GB');
    expect(screen.getByText(/Новая карточка создастся автоматически/i)).toBeTruthy();
  });

  it('распознаёт реальную коробку iPhone 11 128GB White (IMEI 350588700564529, MPN MHDJ3RU/A и UPC 194252099469) и показывает чипсы 64/128', async () => {
    await preloadGsmaTacDatabase();
    const user = userEvent.setup();

    expect(lookupTacModel('350588700564529')?.model).toBe('iPhone 11');
    expect(lookupTacModel('350588700737117')?.model).toBe('iPhone 11');

    const mpnHit = lookupDeviceByCode('MHDJ3RU/A');
    expect(mpnHit?.modelName).toContain('iPhone 11');
    expect(mpnHit?.storage).toBe('128GB');
    expect(mpnHit?.color).toBe('White');

    const upcHit = lookupDeviceByCode('194252099469');
    expect(upcHit?.modelName).toContain('iPhone 11');
    expect(upcHit?.storage).toBe('128GB');
    expect(upcHit?.color).toBe('White');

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
        existingProducts={[]}
        existingRows={[]}
        activeImeis={[]}
      />,
    );

    const topScannerInput = screen.getByTestId('smart-box-scan-input');
    await user.type(topScannerInput, '350588700564529');

    await waitFor(() => {
      const modelInput = screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement;
      expect(modelInput.value).toBe('iPhone 11');
    });

    const storageInput = screen.getByRole('textbox', { name: 'Память' }) as HTMLInputElement;
    expect(storageInput.value).toBe('64GB');
    expect(screen.getByRole('button', { name: '64' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '128' })).toBeTruthy();
  });
});
