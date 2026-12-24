import { describe, expect, it } from 'vitest';
import type { CatalogItem, StockRow } from '../../src/api/types';
import { formatStockTransferTelegramHtml } from '../../src/features/notifications/telegramBotService';
import {
  buildCrossSellSuggestions,
  extractBaseDeviceModel,
  isPrimaryDeviceForCrossSell,
} from '../../src/features/pos/CrossSellChips';
import {
  normalizeTransferScanCode,
  tryAddScannedRowToTransferQueue,
  type QuickTransferQueueItem,
} from '../../src/features/stock/QuickTransferModal';

const SAMPLE_CATALOG: CatalogItem[] = [
  {
    key: 'prod-case-16pro',
    kind: 'product',
    productId: 'prod-case-16pro',
    name: 'Чехол Silicone Case MagSafe iPhone 16 Pro',
    sku: 'ACC-CASE-16P',
    barcode: '4607001112223',
    categoryId: 'cat-acc',
    categoryName: 'Чехлы и защитные стёкла',
    brand: 'Apple',
    model: 'iPhone 16 Pro',
    memory: '',
    color: 'Black',
    condition: 'Новый',
    trackSerial: false,
    price: 1790,
    cost: 600,
    availableQty: 8,
    units: [],
  },
  {
    key: 'prod-glass-s24u',
    kind: 'product',
    productId: 'prod-glass-s24u',
    name: 'Защитное стекло 3D Samsung Galaxy S24 Ultra',
    sku: 'ACC-GL-S24U',
    barcode: '4607001112224',
    categoryId: 'cat-acc',
    categoryName: 'Чехлы и защитные стёкла',
    brand: 'Samsung',
    model: 'Galaxy S24 Ultra',
    memory: '',
    color: '',
    condition: 'Новый',
    trackSerial: false,
    price: 1190,
    cost: 300,
    availableQty: 5,
    units: [],
  },
  {
    key: 'prod-charger-20w',
    kind: 'product',
    productId: 'prod-charger-20w',
    name: 'Адаптер питания Apple 20W USB-C',
    sku: 'ACC-20W',
    barcode: '4607001112225',
    categoryId: 'cat-power',
    categoryName: 'Зарядные устройства',
    brand: 'Apple',
    model: '20W USB-C',
    memory: '',
    color: 'White',
    condition: 'Новый',
    trackSerial: false,
    price: 2490,
    cost: 1100,
    availableQty: 12,
    units: [],
  },
  {
    key: 'svc-transfer',
    kind: 'service',
    productId: null,
    name: 'Перенос данных и настройка iCloud',
    sku: '',
    barcode: '',
    categoryId: '',
    categoryName: 'Услуги',
    brand: '',
    model: '',
    memory: '',
    color: '',
    condition: '',
    trackSerial: false,
    price: 990,
    cost: null,
    availableQty: 999,
    units: [],
  },
];

function makeMockStockRow(overrides: Partial<StockRow>): StockRow {
  return {
    rowId: 'row-1',
    isSerialized: true,
    unitId: 'unit-1',
    productId: 'prod-1',
    model: 'Apple iPhone 16 Pro 256GB Natural Titanium',
    sku: 'IPH16P256',
    barcode: '',
    imei: '356914180000129',
    serialNo: 'F2L16PRO256A',
    codeDisplay: '356914180000129',
    conditionKind: 'new',
    conditionLabel: 'Новый',
    rawCondition: 'Новый',
    batteryHealth: 100,
    status: 'in_stock',
    warehouseId: 'wh-soyuz',
    warehouseName: 'Витрина ТЦ Союз',
    pointId: 'loc-soyuz',
    pointName: 'ТЦ Союз',
    categoryId: 'cat-iphone',
    categoryName: 'Смартфоны Apple',
    cost: 92900,
    price: 103990,
    qty: 1,
    note: '',
    kit: '',
    diagnostics: '',
    photoPaths: [],
    originRef: 'ПН-101',
    lastRef: 'ПН-101',
    createdAt: '2026-12-20T10:00:00.000Z',
    brand: 'Apple',
    memory: '256GB',
    color: 'Natural Titanium',
    ...overrides,
  };
}

describe('CrossSellChips: подбор чипсов допродаж под основные устройства и исключение аксессуаров', () => {
  it('распознаёт телефоны, планшеты, часы и ноутбуки, исключая услуги, чехлы, стёкла, кабели и блоки питания', () => {
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Apple iPhone 16 Pro 256GB Natural Titanium',
        kind: 'product',
      }),
    ).toBe(true);
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Смартфон Samsung Galaxy S24 Ultra 12/512GB Titanium Black',
        kind: 'product',
      }),
    ).toBe(true);
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Apple MacBook Air 13 M3 16/512GB Midnight',
        kind: 'product',
      }),
    ).toBe(true);

    // Исключения: аксессуары (даже если в их названии упомянут iPhone 16 Pro) и услуги
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Чехол Silicone Case MagSafe iPhone 16 Pro',
        kind: 'product',
      }),
    ).toBe(false);
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Защитное стекло 3D iPhone 15 Pro',
        kind: 'product',
      }),
    ).toBe(false);
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Кабель USB-C — USB-C 1м',
        kind: 'product',
      }),
    ).toBe(false);
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Адаптер питания Apple 20W USB-C',
        kind: 'product',
      }),
    ).toBe(false);
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Перенос данных и настройка',
        kind: 'service',
      }),
    ).toBe(false);
  });

  it('чисто извлекает базовую модель и подбирает допродажи из наличия точки (fuse.js) с защитой от чужих моделей', () => {
    expect(extractBaseDeviceModel('Apple iPhone 15 Pro 256GB Natural Titanium (Б/У)')).toBe(
      'iPhone 15 Pro',
    );
    expect(
      extractBaseDeviceModel('Смартфон Samsung Galaxy S24 Ultra 12/512GB Titanium Black'),
    ).toBe('Galaxy S24 Ultra');

    // 1. Для iPhone 16 Pro находится реальный чехол из наличия точки (prod-case-16pro за 1790 ₽) и блок 20W (2490 ₽)
    const iPhone16ProChips = buildCrossSellSuggestions({
      deviceName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
      deviceKind: 'product',
      catalogItems: SAMPLE_CATALOG,
    });
    expect(iPhone16ProChips).toHaveLength(5);

    const case16 = iPhone16ProChips.find((c) => c.category === 'case');
    expect(case16?.productId).toBe('prod-case-16pro');
    expect(case16?.price).toBe(1790);

    const charger16 = iPhone16ProChips.find((c) => c.category === 'charger');
    expect(charger16?.productId).toBe('prod-charger-20w');
    expect(charger16?.price).toBe(2490);

    const transfer16 = iPhone16ProChips.find((c) => c.category === 'data_transfer');
    expect(transfer16?.catalogItem?.key).toBe('svc-transfer');

    // 2. Для iPhone 15 Pro чехол от iPhone 16 Pro НЕ подставляется -> формируется fallback «Чехол MagSafe iPhone 15 Pro»
    const iPhone15ProChips = buildCrossSellSuggestions({
      deviceName: 'Apple iPhone 15 Pro 128GB Blue Titanium',
      deviceKind: 'product',
      catalogItems: SAMPLE_CATALOG,
    });
    const case15 = iPhone15ProChips.find((c) => c.category === 'case');
    expect(case15?.productId).toBeNull();
    expect(case15?.itemName).toBe('Чехол MagSafe iPhone 15 Pro');
    expect(case15?.price).toBe(1490);

    // 3. Для Samsung Galaxy S24 Ultra подтягивается реальное стекло из наличия точки (prod-glass-s24u за 1190 ₽)
    const s24Chips = buildCrossSellSuggestions({
      deviceName: 'Samsung Galaxy S24 Ultra 256GB',
      deviceKind: 'product',
      catalogItems: SAMPLE_CATALOG,
    });
    const glassS24 = s24Chips.find((c) => c.category === 'glass');
    expect(glassS24?.productId).toBe('prod-glass-s24u');
    expect(glassS24?.price).toBe(1190);

    // 4. Для аксессуара возвращается пустой список чипсов
    expect(
      buildCrossSellSuggestions({
        deviceName: 'Чехол Silicone Case MagSafe iPhone 16 Pro',
        deviceKind: 'product',
        catalogItems: SAMPLE_CATALOG,
      }),
    ).toEqual([]);
  });
});

describe('QuickTransferModal: валидация очереди беспрерывного сканирования IMEI / S/N', () => {
  const stockRows: StockRow[] = [
    makeMockStockRow({
      rowId: 'row-soyuz-1',
      unitId: 'unit-soyuz-1',
      model: 'Apple iPhone 16 Pro 256GB',
      imei: '356914180000129',
      serialNo: 'F2L16PRO256A',
      warehouseId: 'wh-soyuz',
      pointName: 'ТЦ Союз',
    }),
    makeMockStockRow({
      rowId: 'row-mercury-2',
      unitId: 'unit-mercury-2',
      model: 'Apple iPhone 15 Pro 128GB (Б/У)',
      imei: '352433809999888',
      serialNo: 'G6T15PRO128U',
      conditionKind: 'used',
      warehouseId: 'wh-mercury',
      pointName: 'ТЦ Меркурий',
    }),
  ];

  it('очищает префиксы/дефисы, добавляет IMEI со склада «Откуда», блокирует дубли и отсутствующие на точке IMEI', () => {
    expect(normalizeTransferScanCode('IMEI: 356914-180000-129')).toBe('356914180000129');
    expect(normalizeTransferScanCode('S/N: f2l-16pro-256a')).toBe('F2L16PRO256A');

    let queue: QuickTransferQueueItem[] = [];

    // 1. Успешное добавление существующего на складе «wh-soyuz» IMEI (с префиксом и пробелами)
    const addOk = tryAddScannedRowToTransferQueue({
      rawInput: 'IMEI: 356914 180000 129',
      fromWarehouseId: 'wh-soyuz',
      allInStockRows: stockRows,
      currentQueue: queue,
    });
    expect(addOk.ok).toBe(true);
    if (addOk.ok) {
      queue = addOk.nextQueue;
    }
    expect(queue).toHaveLength(1);
    expect(queue[0]?.code).toBe('356914180000129');

    // 2. Повторное сканирование того же IMEI (или его же S/N) блокируется как дубликат
    const dupImei = tryAddScannedRowToTransferQueue({
      rawInput: '356914180000129',
      fromWarehouseId: 'wh-soyuz',
      allInStockRows: stockRows,
      currentQueue: queue,
    });
    expect(dupImei.ok).toBe(false);
    if (!dupImei.ok) {
      expect(dupImei.reason).toBe('duplicate');
    }

    const dupBySerial = tryAddScannedRowToTransferQueue({
      rawInput: 'F2L16PRO256A',
      fromWarehouseId: 'wh-soyuz',
      allInStockRows: stockRows,
      currentQueue: queue,
    });
    expect(dupBySerial.ok).toBe(false);
    if (!dupBySerial.ok) {
      expect(dupBySerial.reason).toBe('duplicate');
    }

    // 3. Сканирование IMEI с ДРУГОГО склада («wh-mercury») блокируется с подсказкой реального склада
    const wrongWh = tryAddScannedRowToTransferQueue({
      rawInput: '352433809999888',
      fromWarehouseId: 'wh-soyuz',
      allInStockRows: stockRows,
      currentQueue: queue,
    });
    expect(wrongWh.ok).toBe(false);
    if (!wrongWh.ok) {
      expect(wrongWh.reason).toBe('not_found_on_source');
      expect(wrongWh.message).toContain('ТЦ Меркурий');
    }

    // 4. Неизвестный IMEI блокируется, а после очистки очереди исходный IMEI можно отсканировать заново
    const missing = tryAddScannedRowToTransferQueue({
      rawInput: '350000000000000',
      fromWarehouseId: 'wh-soyuz',
      allInStockRows: stockRows,
      currentQueue: queue,
    });
    expect(missing.ok).toBe(false);

    queue = [];
    const reAddAfterClear = tryAddScannedRowToTransferQueue({
      rawInput: '356914180000129',
      fromWarehouseId: 'wh-soyuz',
      allInStockRows: stockRows,
      currentQueue: queue,
    });
    expect(reAddAfterClear.ok).toBe(true);

    // 5. Форматирование Telegram-лога перемещения
    const tgHtml = formatStockTransferTelegramHtml({
      fromLocation: 'ТЦ Союз',
      toLocation: 'ТЦ Меркурий',
      staffName: 'Дмитрий Власов',
      docNum: 'ПМ-204',
      items: [{ model: 'Apple iPhone 16 Pro 256GB', code: '356914180000129', qty: 1 }],
      totalUnits: 1,
    });
    expect(tgHtml).toContain('🚚 <b>Перемещение товаров • ТЦ Союз → ТЦ Меркурий</b>');
    expect(tgHtml).toContain('356914180000129');
    expect(tgHtml).toContain('1 шт.');
  });
});
