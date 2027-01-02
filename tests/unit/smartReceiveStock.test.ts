import React from 'react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CategoryRecord, StaffProfile, StockListResponse, StockRow, StorePoint } from '../../src/api/types';
import { BulkReceivingModal } from '../../src/components/stock/BulkReceivingModal';
import { QuickCreateModelModal } from '../../src/components/stock/QuickCreateModelModal';
import {
  evaluateAutoAddReadiness,
  learnedEanStorageSlot,
  learnedTacStorageSlot,
  matchDynamicCategoryForDevice,
  persistSmartLearnedDevice,
  RECEIVE_AUTO_ADD_STORAGE_KEY,
  receiveAutoAddSlot,
  resolveDeviceFromScan,
} from '../../src/features/stock/utils/smartDeviceResolver';
import { preloadGsmaTacDatabase } from '../../src/services/stock/tacDatabase';

type CatalogProduct = StockListResponse['products'][number];

function renderWithProviders(element: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(MantineProvider, null, element),
    ),
  );
}

const TEST_OWNER: StaffProfile = {
  id: 'staff-owner-receive',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const TEST_STORE: StorePoint = {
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

/**
 * Реальный порядок категорий магазина, где «iPhone 16 Pro Max» идёт первым в массиве
 * (ранее наивный `.includes('iphone')` или `categories[0]` ошибочно выбирал `cat-16pm`).
 */
const REAL_STORE_CATEGORIES: CategoryRecord[] = [
  { id: 'cat-16pm', name: 'iPhone 16 Pro Max', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-16p', name: 'iPhone 16 Pro', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-16', name: 'iPhone 16', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-15pm', name: 'iPhone 15 Pro Max', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-15p', name: 'iPhone 15 Pro', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-15', name: 'iPhone 15', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-iphone-generic', name: 'iPhone', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-airpods', name: 'AirPods', parentId: null, isDevice: false, isUsed: false },
  { id: 'cat-dyson', name: 'Dyson', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-samsung', name: 'Смартфоны Samsung', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-glass', name: 'Защитные стекла iPhone 16 Pro Max', parentId: null, isDevice: false, isUsed: false },
];

describe('Умная приёмка товара: динамическая категория, автозаполнение Память/Цвет/SIM и режим Автодобавление', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('1) При открытии модалки приёмки и QuickCreateModelModal категория пустая (НЕ подставляется «iPhone 16 Pro Max»)', () => {
    renderWithProviders(
      React.createElement(BulkReceivingModal, {
        opened: true,
        onClose: () => undefined,
        staff: TEST_OWNER,
        currentStore: TEST_STORE,
        defaultWarehouseId: 'wh-cash',
        warehouses: [
          {
            id: 'wh-cash',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            pointId: 'loc-main',
            pointName: 'ТЦ Союз',
            isActive: true,
          },
        ],
        categories: REAL_STORE_CATEGORIES,
        suppliers: [],
        existingProducts: [],
        existingRows: [],
        activeImeis: [],
      }),
    );

    const categoryInput = screen.getByRole('textbox', { name: 'Категория' }) as HTMLInputElement;
    const simInput = screen.getByRole('textbox', { name: 'SIM / eSIM' }) as HTMLInputElement;
    expect(categoryInput.value).toBe('');
    expect(categoryInput.value).not.toBe('iPhone 16 Pro Max');
    expect(simInput.value).toBe('');

    // Вторичные поля «Поставщик» и «Комментарий» убраны под компактную кнопку «Дополнительно», Б/У чек-лист скрыт для «Новое»
    expect(screen.getByTestId('toggle-receive-extra-fields')).toBeTruthy();
    expect(screen.queryByTestId('used-condition-chips')).toBeNull();
    expect(screen.queryByTestId('toggle-used-inspection-collapse')).toBeNull();

    // Проверяем, что в QuickCreateModelModal без имени модели категория также пустая (null), а не categories[0]
    expect(
      matchDynamicCategoryForDevice({
        brand: '',
        modelName: '',
        categories: REAL_STORE_CATEGORIES,
      }),
    ).toBeNull();

    renderWithProviders(
      React.createElement(QuickCreateModelModal, {
        opened: true,
        initialName: '',
        initialCategoryId: null,
        categories: REAL_STORE_CATEGORIES,
        staff: TEST_OWNER,
        onClose: () => undefined,
        onCreated: () => undefined,
      }),
    );
    const allCategoryInputs = screen.getAllByRole('textbox', { name: /Категория/i }) as HTMLInputElement[];
    for (const input of allCategoryInputs) {
      expect(input.value).toBe('');
    }
  });

  it('2) resolveDeviceFromScan: точно подбирает categoryId под реальную модель, очищает префиксы/раскладку и определяет Память, Цвет и SIM/eSIM (LL/A -> eSIM, CH/A & ZA/A -> Dual SIM, ZP/A -> SIM + eSIM)', async () => {
    await preloadGsmaTacDatabase();

    // Скан Apple MPN региона США (LL/A -> eSIM) с заводским префиксом 1P для iPhone 15 Pro 256GB Natural Titanium
    const usScan = resolveDeviceFromScan('1PMTUX3LL/A', {
      categories: REAL_STORE_CATEGORIES,
    });
    expect(usScan.recognized).toBe(true);
    expect(usScan.categoryId).toBe('cat-15p'); // Строго «iPhone 15 Pro», НЕ «iPhone 16 Pro Max»!
    expect(usScan.modelName).toContain('iPhone 15 Pro');
    expect(usScan.storage).toBe('256GB');
    expect(usScan.color).toBe('Natural Titanium');
    expect(usScan.simType).toBe('eSIM');
    expect(usScan.statusBadgeLabel).toBe('Распознано по MPN');

    // Тот же MPN `MTUX3LL/A`, отсканированный физическим сканером в русской раскладке ЙЦУКЕН (`ЬЕГЧ3ДД.Ф` / `ЬЕГЧ3ДД/Ф`)
    const ruLayoutScan = resolveDeviceFromScan('ЬЕГЧ3ДД/Ф', {
      categories: REAL_STORE_CATEGORIES,
    });
    expect(ruLayoutScan.recognized).toBe(true);
    expect(ruLayoutScan.cleanedCode).toBe('MTUX3LL/A');
    expect(ruLayoutScan.categoryId).toBe('cat-15p');
    expect(ruLayoutScan.simType).toBe('eSIM');

    // Скан Apple MPN региона Китай/Гонконг (CH/A и ZA/A -> Dual SIM)
    const cnScan = resolveDeviceFromScan('MTUX3CH/A', {
      categories: REAL_STORE_CATEGORIES,
    });
    expect(cnScan.categoryId).toBe('cat-15p');
    expect(cnScan.storage).toBe('256GB');
    expect(cnScan.color).toBe('Natural Titanium');
    expect(cnScan.simType).toBe('Dual SIM');

    const hkScan = resolveDeviceFromScan('MYNK3ZA/A', {
      categories: REAL_STORE_CATEGORIES,
    });
    expect(hkScan.categoryId).toBe('cat-16p');
    expect(hkScan.storage).toBe('256GB');
    expect(hkScan.color).toBe('Natural Titanium');
    expect(hkScan.simType).toBe('Dual SIM');

    // Скан глобального региона (ZP/A -> SIM + eSIM)
    const globalScan = resolveDeviceFromScan('MYNK3ZP/A', {
      categories: REAL_STORE_CATEGORIES,
    });
    expect(globalScan.categoryId).toBe('cat-16p');
    expect(globalScan.simType).toBe('SIM + eSIM');

    // Скан IMEI iPhone 13 (350019651234565): модельной категории «iPhone 13» нет -> выбирается общая «iPhone» (cat-iphone-generic), а НЕ «iPhone 16 Pro Max»
    const iphone13Tac = resolveDeviceFromScan('350019651234565', {
      categories: REAL_STORE_CATEGORIES,
    });
    expect(iphone13Tac.recognized).toBe(true);
    expect(iphone13Tac.modelName).toBe('iPhone 13');
    expect(iphone13Tac.categoryId).toBe('cat-iphone-generic');
    expect(iphone13Tac.simType).toBe('SIM + eSIM');
    expect(iphone13Tac.statusBadgeLabel).toBe('Распознано по IMEI/TAC');

    // Скан AirPods -> категория «AirPods» и пустой SIM
    const airpodsScan = resolveDeviceFromScan('MTJV3ZP/A', {
      categories: REAL_STORE_CATEGORIES,
    });
    expect(airpodsScan.recognized).toBe(true);
    expect(airpodsScan.categoryId).toBe('cat-airpods');
    expect(airpodsScan.simType).toBe('');

    // Динамический подбор категории для Dyson
    expect(
      matchDynamicCategoryForDevice({
        brand: 'Dyson',
        modelName: 'Dyson Airwrap Multi-Styler Complete Long',
        categories: REAL_STORE_CATEGORIES,
      }),
    ).toBe('cat-dyson');

    // Приоритет 1 (история CRM) и самообучение слотов createStorageSlot (crm_learned_tac_map_v1 / crm_learned_ean_map_v1)
    const historyRow: StockRow = {
      rowId: 'hist-1',
      isSerialized: true,
      unitId: 'u-1',
      productId: 'prod-15p-us',
      model: 'Apple iPhone 15 Pro 256GB Natural Titanium',
      sku: 'MTUX3LL/A',
      barcode: '',
      imei: '350020981234564',
      serialNo: '',
      codeDisplay: '350020981234564',
      conditionKind: 'used',
      conditionLabel: 'Б/У',
      rawCondition: 'Б/у отличное',
      batteryHealth: 94,
      status: 'sold',
      warehouseId: 'wh-cash',
      warehouseName: 'Витрина',
      pointId: 'loc-main',
      pointName: 'ТЦ Союз',
      categoryId: 'cat-15p',
      categoryName: 'iPhone 15 Pro',
      cost: 76000,
      price: 89990,
      qty: 0,
      note: 'only eSIM',
      kit: '',
      diagnostics: '',
      photoPaths: [],
      originRef: 'ПН-10',
      lastRef: 'ПР-11',
      createdAt: '2026-12-01T10:00:00Z',
      brand: 'Apple',
      memory: '256GB',
      color: 'Natural Titanium',
    };

    const fromHistory = resolveDeviceFromScan('350020981234564', {
      categories: REAL_STORE_CATEGORIES,
      stockHistory: [historyRow],
    });
    expect(fromHistory.source).toBe('stock_history');
    expect(fromHistory.categoryId).toBe('cat-15p');
    expect(fromHistory.storage).toBe('256GB');
    expect(fromHistory.color).toBe('Natural Titanium');
    expect(fromHistory.simType).toBe('eSIM');
    expect(fromHistory.retailPrice).toBe(89990);
    expect(fromHistory.purchasePrice).toBe(76000);

    // Сохранение нового TAC + EAN в самообучаемые слоты
    persistSmartLearnedDevice({
      ean: '4609998887776',
      imei: '359999881234566',
      modelId: 'prod-custom-1',
      modelName: 'iPhone 16 Pro 512GB Black Titanium',
      categoryId: 'cat-16p',
      storage: '512GB',
      color: 'Black Titanium',
      simType: 'Dual SIM',
      retailPrice: 129990,
      purchasePrice: 112000,
    });
    expect(learnedEanStorageSlot.read()['4609998887776']?.simType).toBe('Dual SIM');
    expect(learnedTacStorageSlot.read()['35999988']?.simType).toBe('Dual SIM');
  });

  it('3) Режим «Автодобавление»: с заполненной ценой автоматически переносит товар в список приёмки, а без цены оставляет в форме для ввода с фокусом и подсветкой', async () => {
    await preloadGsmaTacDatabase();
    const user = userEvent.setup({ delay: null });

    const catalogModels: CatalogProduct[] = [
      {
        id: 'prod-15p-256-nat',
        name: 'iPhone 15 Pro 256GB Natural Titanium',
        categoryId: 'cat-15p',
        brand: 'Apple',
        model: 'iPhone 15 Pro',
        memory: '256GB',
        color: 'Natural Titanium',
        trackSerial: true,
        barcode: '',
        condition: 'Новый',
        price: 99990,
        cost: 86500,
      },
    ];

    renderWithProviders(
      React.createElement(BulkReceivingModal, {
        opened: true,
        onClose: () => undefined,
        staff: TEST_OWNER,
        currentStore: TEST_STORE,
        defaultWarehouseId: 'wh-cash',
        warehouses: [
          {
            id: 'wh-cash',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            pointId: 'loc-main',
            pointName: 'ТЦ Союз',
            isActive: true,
          },
        ],
        categories: REAL_STORE_CATEGORIES,
        suppliers: [],
        existingProducts: catalogModels,
        existingRows: [],
        activeImeis: [],
      }),
    );

    // Включаем тумблер «Автодобавление» в шапке и проверяем сохранение через createStorageSlot
    const autoAddSwitch = screen.getByRole('switch', { name: 'Автодобавление' });
    expect((autoAddSwitch as HTMLInputElement).checked).toBe(false);
    await user.click(autoAddSwitch);
    expect((autoAddSwitch as HTMLInputElement).checked).toBe(true);
    expect(receiveAutoAddSlot.read()).toBe(true);
    expect(window.localStorage.getItem(RECEIVE_AUTO_ADD_STORAGE_KEY)).toContain('"data":true');

    const topScanner = screen.getByTestId('smart-box-scan-input') as HTMLInputElement;

    // Сценарий А: Полностью распознанный товар с ценой из каталога (Скан MPN коробки США LL/A -> Скан IMEI)
    await user.type(topScanner, 'MTUX3LL/A{Enter}');
    await waitFor(() => {
      expect((screen.getByRole('textbox', { name: 'Категория' }) as HTMLInputElement).value).toBe(
        'iPhone 15 Pro',
      );
    });
    expect((screen.getByRole('textbox', { name: 'Память' }) as HTMLInputElement).value).toBe('256GB');
    expect((screen.getByRole('textbox', { name: 'Цвет' }) as HTMLInputElement).value).toBe(
      'Natural Titanium',
    );
    expect((screen.getByRole('textbox', { name: 'SIM / eSIM' }) as HTMLInputElement).value).toBe(
      'eSIM',
    );
    expect(screen.getByTestId('scanner-recognition-badge').textContent).toBe('Распознано по MPN');

    // Сканируем валидный 15-значный IMEI (350020981234564) -> мгновенное автодобавление в список накладной!
    await user.type(topScanner, '350020981234564');

    await waitFor(() => {
      expect(screen.getByTestId('staged-invoice-panel')).toBeTruthy();
    });
    const invoicePanel = screen.getByTestId('staged-invoice-panel');
    expect(invoicePanel.textContent).toContain('Накладная (1 поз. · 1 шт.)');
    expect(invoicePanel.textContent).toContain('iPhone 15 Pro 256GB Natural Titanium');
    expect(invoicePanel.textContent).toContain('eSIM');
    expect(invoicePanel.textContent).toContain('350020981234564');

    // Инпут сканера и форма сразу очистились под следующую коробку (категория снова пустая, а не 16 Pro Max)
    expect(topScanner.value).toBe('');
    expect((screen.getByRole('textbox', { name: 'Категория' }) as HTMLInputElement).value).toBe('');

    // Сценарий Б: Товар распознан по TAC (iPhone 13 — 350019651234565), но розничная цена неизвестна -> остаётся в форме для ввода цены!
    await user.type(topScanner, '350019651234565');

    await waitFor(() => {
      expect((screen.getByRole('textbox', { name: 'Модель' }) as HTMLInputElement).value).toBe(
        'iPhone 13',
      );
    });
    // Позиция НЕ улетела в список накладной (в списке по-прежнему ровно 1 позиция)
    expect(screen.getByTestId('staged-invoice-panel').textContent).toContain(
      'Накладная (1 поз. · 1 шт.)',
    );
    expect((screen.getByRole('textbox', { name: 'Категория' }) as HTMLInputElement).value).toBe(
      'iPhone',
    );
    expect((screen.getByRole('textbox', { name: 'SIM / eSIM' }) as HTMLInputElement).value).toBe(
      'SIM + eSIM',
    );

    // Показана подсветка недостающего поля «Розничная цена» и фокус переведён на поле розничной цены
    const missingHint = await screen.findByTestId('auto-add-missing-hint');
    expect(missingHint.textContent).toContain('Розничная цена');

    const retailInput = screen.getByLabelText(/Розничная цена/i) as HTMLInputElement;
    await waitFor(() => {
      expect(document.activeElement).toBe(retailInput);
    });

    // Pure-проверка evaluateAutoAddReadiness
    const checkMissingPrice = evaluateAutoAddReadiness({
      trackingType: 'imei',
      serialOrImei: '350019651234565',
      luhnValid: true,
      isDuplicate: false,
      categoryId: 'cat-iphone-generic',
      validCategoryIds: new Set(REAL_STORE_CATEGORIES.map((c) => c.id)),
      modelName: 'iPhone 13',
      retailPrice: '',
      condition: 'new',
    });
    expect(checkMissingPrice.ready).toBe(false);
    expect(checkMissingPrice.firstMissingKey).toBe('retailPrice');
  }, 15000);
});
