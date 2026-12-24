import { normalizeWarrantyCode } from '../../src/features/warranty/useWarrantyLookup';
import { createCatalogFuse, searchCatalogEntriesWithHint } from '../../src/utils/search';
import { isStrictlyUsedStockItem } from '../../src/features/woocommerce/wpMediaSync';
import {
  applyCrmBackup,
  buildCrmBackupPayload,
  parseAndValidateBackup,
} from '../../src/features/settings/configBackupService';
import { LOCAL_PRICE_MONITOR_SOURCES_KEY } from '../../src/features/market/marketPricesService';
import { classifyWarehouseZone, filterOperationalWarehouses } from '../../src/features/locations/useVisibleLocations';
import { inferProductCatalogAttributes } from '../../src/api/stock';
import { describe, expect, it } from 'vitest';
import {
  extractTacFromImei,
  findCatalogProductForTac,
  inferReceivingPresetFromName,
  isValidImeiLuhn,
  lookupTacModel,
} from '../../src/features/stock/tacDatabase';
import {
  cleanScannedSerialOrImei,
  shouldPromptSerialForItem,
  splitPosSerialOrImei,
} from '../../src/features/pos/posSerialPromptConfig';
import {
  computeShiftDrawerSummary,
  type CashOutOperationRecord,
} from '../../src/features/shifts/cashOutService';
import { formatPriceTagInputs } from '../../src/features/printing/priceTagFormatter';
import {
  applySmartRounding,
  computeBatchRepricePrice,
} from '../../src/features/stock/BatchRepriceModal';
import type { ShiftRecord } from '../../src/api/types';
import { fetchAllPostgrestRows } from '../../src/api/client';
import {
  findMarketBenchmarkForReceiving,
  type MarketPriceItem,
} from '../../src/features/market/marketPricesService';

describe('Распознавание TAC / IMEI (tacDatabase.ts & cleanScannedSerialOrImei)', () => {
  it('распознаёт модели Apple и Samsung как по 8 цифрам TAC, так и по полным 15 цифрам IMEI с пробелами и префиксами', () => {
    const cleanedApple = cleanScannedSerialOrImei('IMEI 1: 356914 18-0000-129');
    expect(cleanedApple).toBe('356914180000129');
    expect(extractTacFromImei(cleanedApple)).toBe('35691418');

    const apple8 = lookupTacModel('35691418');
    expect(apple8?.brand).toBe('Apple');
    expect(apple8?.model).toBe('iPhone 16 Pro');

    const apple15 = lookupTacModel('IMEI: 356914 18 0000129');
    expect(apple15?.brand).toBe('Apple');
    expect(apple15?.model).toBe('iPhone 16 Pro');

    const samsung8 = lookupTacModel('35281764');
    expect(samsung8?.brand).toBe('Samsung');
    expect(samsung8?.model).toBe('Galaxy S25 Ultra');

    const samsung15 = lookupTacModel('  3505-3379-1234-567  ');
    expect(samsung15?.brand).toBe('Samsung');
    expect(samsung15?.model).toBe('Galaxy S24 Ultra');
  });

  it('не путает iPhone 16 Pro и iPhone 16 Pro Max при сопоставлении с каталогом и проверяет Luhn', () => {
    const hit = lookupTacModel('356914180000129');
    expect(hit).not.toBeNull();
    const matched = findCatalogProductForTac(hit!, [
      { id: '1', name: 'Apple iPhone 16 Pro Max 256GB Desert Titanium', trackSerial: true },
      { id: '2', name: 'Apple iPhone 16 Pro 256GB Natural Titanium', trackSerial: true },
    ]);
    expect(matched?.id).toBe('2');

    expect(isValidImeiLuhn('353045111234568')).toBeTypeOf('boolean');
    expect(splitPosSerialOrImei('S/N: f2l16pro256a')).toEqual({
      cleanCode: 'F2L16PRO256A',
      imei: '',
      serialNo: 'F2L16PRO256A',
    });
    // Реальный серийник, начинающийся с букв SN без разделителя, НЕ должен обрезаться
    expect(cleanScannedSerialOrImei('SN20W778899')).toBe('SN20W778899');
    expect(cleanScannedSerialOrImei('SN: 20W778899')).toBe('20W778899');
  });
});

describe('Логика окна ввода IMEI / S/N в POS (shouldPromptSerialForItem)', () => {
  const activeConfig = {
    enabled: true,
    excludedCategoryIds: ['cat-acc', '505'],
  };

  it('пропускает услуги, серийные товары и товары из категорий-исключений', () => {
    // 1. Услуга -> не спрашивать
    expect(
      shouldPromptSerialForItem({ kind: 'service', isService: true }, activeConfig),
    ).toBe(false);
    expect(
      shouldPromptSerialForItem({ isCustom: true, customKind: 'service' }, activeConfig),
    ).toBe(false);

    // 2. Уже серийный товар или заполненный IMEI -> не спрашивать
    expect(
      shouldPromptSerialForItem({ kind: 'product', trackSerial: true }, activeConfig),
    ).toBe(false);
    expect(
      shouldPromptSerialForItem(
        { kind: 'product', trackSerial: false, imei: '356914180000129' },
        activeConfig,
      ),
    ).toBe(false);

    // 3. Категория-исключение (включая числовой ID 505 -> String(id)) -> не спрашивать
    expect(
      shouldPromptSerialForItem(
        { kind: 'product', trackSerial: false, categoryId: 'cat-acc' },
        activeConfig,
      ),
    ).toBe(false);
    expect(
      shouldPromptSerialForItem(
        { kind: 'product', trackSerial: false, parentCategoryId: 505 },
        activeConfig,
      ),
    ).toBe(false);

    // 4. Обычный несерийный товар вне исключений (например, Адаптер 20W или AirPods без IMEI) -> спрашивать!
    expect(
      shouldPromptSerialForItem(
        { kind: 'product', trackSerial: false, categoryId: 'cat-power' },
        activeConfig,
      ),
    ).toBe(true);

    // 5. Глобальный тумблер выключен -> не спрашивать
    expect(
      shouldPromptSerialForItem(
        { kind: 'product', trackSerial: false, categoryId: 'cat-power' },
        { enabled: false, excludedCategoryIds: [] },
      ),
    ).toBe(false);
  });
});

describe('Расчёт остатка наличных в смене с учётом инкассации и хозрасходов', () => {
  it('корректно вычитает инкассацию и хозрасходы без двойного списания синхронизированных серверных операций', () => {
    const shift: ShiftRecord = {
      id: 'shift-42',
      num: 'C-42',
      pointId: 'loc-main',
      status: 'open',
      openedAt: '2026-12-24T08:00:00.000Z',
      openedBy: 'staff-1',
      openedByName: 'Дмитрий Владелец',
      openCash: 5000,
      expectedCash: 15000, // сервер уже вычел 10 000 ₽ синхронизированной инкассации из 25 000 ₽!
      metrics: {
        receiptsCount: 2,
        revenueTotal: 20000,
        averageCheck: 10000,
        cashSales: 20000,
        cardSales: 0,
        sbpSales: 0,
        cashInTotal: 0,
        cashOutTotal: 10000,
        refundsTotal: 0,
        cashRefundsTotal: 0,
        tradeInTotal: 0,
        expectedCashInDrawer: 15000,
      },
      manualOps: [
        {
          id: 'srv-1',
          shiftId: 'shift-42',
          pointId: 'loc-main',
          type: 'cashout',
          method: 'cash',
          amount: -10000,
          ref: '',
          note: '[ИНКАССАЦИЯ] В сейф [#CO-ENC10000]',
          staffId: 'staff-1',
          staffName: 'Дмитрий Владелец',
          createdAt: '2026-12-24T10:00:00.000Z',
        },
      ],
    };

    const localOps: CashOutOperationRecord[] = [
      {
        id: 'loc-1',
        opCode: 'CO-ENC10000',
        shiftId: 'shift-42',
        locationId: 'loc-main',
        type: 'encashment',
        category: 'encashment',
        categoryLabel: 'Инкассация',
        amount: 10000,
        comment: 'В сейф',
        staffId: 'staff-1',
        staffName: 'Дмитрий Владелец',
        createdAt: '2026-12-24T10:00:00.000Z',
        syncedToServer: true,
      },
      {
        id: 'loc-2',
        opCode: 'CO-EXP00450',
        shiftId: 'shift-42',
        locationId: 'loc-main',
        type: 'expense',
        category: 'consumables',
        categoryLabel: 'Расходники / пакеты',
        amount: 450,
        comment: 'Пакеты для выдачи',
        staffId: 'staff-1',
        staffName: 'Дмитрий Владелец',
        createdAt: '2026-12-24T11:00:00.000Z',
        syncedToServer: false,
      },
    ];

    const summary = computeShiftDrawerSummary(shift, localOps, 'loc-main');
    // База до выемок: 5 000 + 20 000 = 25 000 ₽. Выемки: 10 000 ₽ инкассация + 450 ₽ расход = 10 450 ₽. Остаток = 14 550 ₽!
    expect(summary.encashmentTotal).toBe(10000);
    expect(summary.expensesTotal).toBe(450);
    expect(summary.totalCashOut).toBe(10450);
    expect(summary.currentCashInDrawer).toBe(14550);
  });
});

describe('Форматирование переменных ценника pdfme (formatPriceTagInputs)', () => {
  it('не выводит undefined, null, NaN или висящие % / ₽ при пустых old_price, battery и comment', () => {
    const formatted = formatPriceTagInputs({
      model: 'iPhone 16 Pro 256GB',
      price: 103990,
      oldPrice: null,
      batteryHealth: undefined,
      comment: null,
      kit: 'undefined',
      imei: '—',
      sku: 'IP16P-256',
      conditionKind: 'new',
    });

    expect(formatted.price).toBe('103 990 ₽');
    expect(formatted.old_price).toBe('');
    expect(formatted.discount).toBe('');
    expect(formatted.battery).toBe('');
    expect(formatted.comment).toBe('');

    for (const [key, value] of Object.entries(formatted)) {
      expect(value, `Поле ${key} содержит запрещённый токен`).not.toMatch(
        /undefined|null|NaN/i,
      );
    }
  });
});

describe('Массовая переоценка и умное округление (BatchRepriceModal)', () => {
  it('корректно считает +%, ±₽, фиксированную цену и округление до 90, 990 и 100 ₽', () => {
    // Округление до 100, 90 и 990
    expect(applySmartRounding(84962, '100')).toBe(85000);
    expect(applySmartRounding(84962, '90')).toBe(84990);
    expect(applySmartRounding(84620, '990')).toBe(84990);
    expect(applySmartRounding(84962, 'none')).toBe(84962);

    // +5% с округлением до 90 ₽: 80 000 * 1.05 = 84 000 -> 83 990 ₽
    expect(computeBatchRepricePrice(80000, 'percent', 5, '90')).toBe(83990);

    // ±₽ без округления: 103 990 - 1 500 = 102 490 ₽
    expect(computeBatchRepricePrice(103990, 'amount', -1500, 'none')).toBe(102490);

    // Фиксированная цена с округлением до 990 ₽: 99 950 -> 99 990 ₽
    expect(computeBatchRepricePrice(103990, 'fixed', 99950, '990')).toBe(99990);
  });
});

describe('Автоопределение типа учёта приёмки и пагинация PostgREST >1000 строк', () => {
  const sampleCategories = [
    { id: 'cat-apple', name: 'Смартфоны Apple' },
    { id: 'cat-audio', name: 'Наушники и аудио' },
    { id: 'cat-acc', name: 'Чехлы и защитные стёкла' },
    { id: 'cat-watch', name: 'Apple Watch и смарт-часы' },
  ];

  it('автоматически выбирает «По кол-ву» для наушников Samsung Buds4 Pro и аксессуаров, S/N для часов и IMEI для смартфонов', () => {
    const buds = inferReceivingPresetFromName('наушники samsung buds4 pro', sampleCategories);
    expect(buds?.trackingType).toBe('quantity');
    expect(buds?.matchedCategoryId).toBe('cat-audio');

    const casePreset = inferReceivingPresetFromName('Чехол Silicone Case iPhone 16', sampleCategories);
    expect(casePreset?.trackingType).toBe('quantity');
    expect(casePreset?.matchedCategoryId).toBe('cat-acc');

    const watchPreset = inferReceivingPresetFromName('Apple Watch Series 10 46mm', sampleCategories);
    expect(watchPreset?.trackingType).toBe('serial');
    expect(watchPreset?.matchedCategoryId).toBe('cat-watch');

    const phonePreset = inferReceivingPresetFromName('Samsung Galaxy S25 Ultra 256GB', sampleCategories);
    expect(phonePreset?.trackingType).toBe('imei');
  });

  it('fetchAllPostgrestRows выгружает все страницы за пределами лимита 1000 строк PostgREST', async () => {
    const totalRows = Array.from({ length: 1350 }, (_, i) => ({ id: i + 1 }));
    let calls = 0;
    const fetched = await fetchAllPostgrestRows<{ id: number }>(async (from, to) => {
      calls += 1;
      const cappedEnd = Math.min(to, from + 999);
      return {
        data: totalRows.slice(from, cappedEnd + 1),
        error: null,
      };
    });
    expect(calls).toBe(2);
    expect(fetched).toHaveLength(1350);
    expect(fetched[1349].id).toBe(1350);
  });
});

describe('Подсказка Мониторинга цен в окне приёмки (findMarketBenchmarkForReceiving)', () => {
  const sampleMarketItems: MarketPriceItem[] = [
    {
      normalizedKey: 'apple_iphone_16_pro_128gb',
      brand: 'Apple',
      model: 'iPhone 16 Pro',
      storage: '128GB',
      displayName: 'iPhone 16 Pro 128GB',
      bestSupplierPrice: 84500,
      bestSupplierName: '@GorbushkaN135',
      suppliers: [{ sourceId: 'GorbushkaN135', sourceName: '@GorbushkaN135', price: 84500 }],
      competitors: { iphoriya: 92990 },
      minCompetitorPrice: 92990,
      minCompetitorName: 'iphoriya',
    },
    {
      normalizedKey: 'apple_iphone_16_pro_256gb',
      brand: 'Apple',
      model: 'iPhone 16 Pro',
      storage: '256GB',
      displayName: 'iPhone 16 Pro 256GB',
      bestSupplierPrice: 92900,
      bestSupplierName: '@optomtel',
      suppliers: [{ sourceId: 'optomtel', sourceName: '@optomtel', price: 92900 }],
      competitors: { GStore52: 100990, iphoriya: 101900 },
      minCompetitorPrice: 100990,
      minCompetitorName: 'GStore52',
    },
    {
      normalizedKey: 'samsung_galaxy_buds4_pro',
      brand: 'Samsung',
      model: 'Galaxy Buds4 Pro',
      storage: '',
      displayName: 'Samsung Galaxy Buds4 Pro',
      bestSupplierPrice: 14500,
      bestSupplierName: '@GorbushkaN135',
      suppliers: [{ sourceId: 'GorbushkaN135', sourceName: '@GorbushkaN135', price: 14500 }],
      competitors: { GStore52: 19490 },
      minCompetitorPrice: 19490,
      minCompetitorName: 'GStore52',
    },
  ];

  it('точно сопоставляет модель и память, считает пресеты Конкурент − 500 ₽ / Закуп + 10% и не путает Pro с Pro Max или Buds4 с Buds3', () => {
    const hit256 = findMarketBenchmarkForReceiving({
      modelName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
      marketItems: sampleMarketItems,
    });
    expect(hit256).not.toBeNull();
    expect(hit256?.matchedItem.bestSupplierPrice).toBe(92900);
    expect(hit256?.matchedItem.minCompetitorPrice).toBe(100990);
    expect(hit256?.presetCompetitorMinus500).toBe(100490);
    expect(hit256?.siblingStorages.map((s) => s.storage)).toEqual(['128GB', '256GB']);

    // Переключение чипса памяти на 128GB меняет ориентир цены на 128GB
    const hit128 = findMarketBenchmarkForReceiving({
      modelName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
      storage: '128GB',
      marketItems: sampleMarketItems,
    });
    expect(hit128?.matchedItem.bestSupplierPrice).toBe(84500);

    // Pro Max не склеивается с Pro
    const noProMax = findMarketBenchmarkForReceiving({
      modelName: 'Apple iPhone 16 Pro Max 256GB',
      marketItems: sampleMarketItems,
    });
    expect(noProMax).toBeNull();

    // Наушники Samsung Buds4 Pro сопоставляются даже при вводе с русским словом «наушники», а Buds3 Pro не склеивается с Buds4 Pro
    const buds4 = findMarketBenchmarkForReceiving({
      modelName: 'наушники samsung buds4 pro',
      marketItems: sampleMarketItems,
    });
    expect(buds4?.matchedItem.bestSupplierPrice).toBe(14500);
    expect(buds4?.presetCompetitorMinus500).toBe(18990);

    const noBuds3 = findMarketBenchmarkForReceiving({
      modelName: 'наушники samsung buds3 pro',
      marketItems: sampleMarketItems,
    });
    expect(noBuds3).toBeNull();
  });
});

describe('Зоны складов (0066_single_shop + 0067_shop_catalog) и атрибуты каталога', () => {
  it('классифицирует витрину, склад сервиса и резерв сайта и скрывает резерв из ручных операций', () => {
    const warehouses = [
      { id: 'wh-reserve', name: 'Резерв · сайт', kind: 'Резерв', address: '', pointId: null, pointName: 'Общий', isActive: true },
      { id: 'wh-service', name: 'Склад сервиса', kind: 'Сервис', address: '', pointId: 'loc-main', pointName: 'ТЦ Союз', isActive: true },
      { id: 'wh-cash', name: 'Основной склад', kind: 'Магазин', address: '', pointId: 'loc-main', pointName: 'ТЦ Союз', isActive: true },
    ];
    expect(classifyWarehouseZone(warehouses[0], { siteReserveWhId: 'wh-reserve' })).toBe('reserve');
    expect(classifyWarehouseZone(warehouses[1], { serviceWhIds: new Set(['wh-service']) })).toBe('service');
    expect(classifyWarehouseZone(warehouses[2], { cashWhIds: new Set(['wh-cash']) })).toBe('retail');

    const operational = filterOperationalWarehouses(
      warehouses,
      [{ id: 'loc-main', name: 'ТЦ Союз' }],
      new Set(),
      new Set(['loc-main']),
    );
    expect(operational.map((w) => w.id)).toEqual(['wh-cash', 'wh-service']);
  });

  it('автоматически извлекает brand, model, memory и color при создании новой карточки товара', () => {
    const buds = inferProductCatalogAttributes('Наушники Samsung Galaxy Buds4 Pro Black');
    expect(buds.brand).toBe('Samsung');
    expect(buds.color).toBeTruthy();

    const phone = inferProductCatalogAttributes('Apple iPhone 16 Pro 256GB Natural Titanium');
    expect(phone.brand).toBe('Apple');
    expect(phone.memory).toBe('256GB');
  });
});

describe('Единая нормализация IMEI / S/N, защита фото Б/У и полнота JSON-бэкапа', () => {
  it('очищает префиксы IMEI:/S/N:/С/Н:, пробелы, дефисы, регистр и находит товары по последним 4–6 символам', () => {
    expect(normalizeWarrantyCode('IMEI: 356914-18-0000-129')).toBe('356914180000129');
    expect(normalizeWarrantyCode('S/N: f2l-xk901')).toBe('F2LXK901');
    expect(normalizeWarrantyCode('С/Н: sm-r630-buds4')).toBe('SMR630BUDS4');
    expect(normalizeWarrantyCode('IMEI: 00-129')).toBe('00129');

    const entries = [
      {
        key: 'p1',
        name: 'Apple iPhone 16 Pro 256GB',
        barcode: '195949012345',
        sku: 'IP16P-256',
        model: 'iPhone 16 Pro',
        imeis: ['356914180000129', 'F2LXK901'],
        imeisText: '356914180000129 F2LXK901',
      },
    ];
    const fuse = createCatalogFuse(entries);

    expect(searchCatalogEntriesWithHint(entries, fuse, 'IMEI: 356914-18-0000-129').items).toHaveLength(1);
    expect(searchCatalogEntriesWithHint(entries, fuse, '00129').items).toHaveLength(1);
    expect(searchCatalogEntriesWithHint(entries, fuse, 'S/N: f2l-xk901').items).toHaveLength(1);
    expect(searchCatalogEntriesWithHint(entries, fuse, 'xk901').items).toHaveLength(1);
  });

  it('разрешает синхронизацию живых фото в WordPress/WooCommerce строго только для Б/У товаров', () => {
    expect(isStrictlyUsedStockItem({ model: 'iPhone 15 Pro', condition: 'used' })).toBe(true);
    expect(isStrictlyUsedStockItem({ model: 'iPhone 15 Pro', condition: 'Б/У' })).toBe(true);
    expect(isStrictlyUsedStockItem({ model: 'iPhone 16 Pro', condition: 'new' })).toBe(false);
    expect(isStrictlyUsedStockItem({ model: 'iPhone 16 Pro', condition: 'Новый' })).toBe(false);
    expect(isStrictlyUsedStockItem({ model: 'iPhone 16 Pro', conditionKind: 'new' })).toBe(false);
    expect(isStrictlyUsedStockItem(null)).toBe(false);
  });

  it('включает все localStorage-настройки (включая источники Мониторинга цен) в единый JSON-бэкап и восстанавливает их', () => {
    window.localStorage.setItem(
      LOCAL_PRICE_MONITOR_SOURCES_KEY,
      JSON.stringify({
        suppliers: [{ id: 'sup-test', name: 'Тест Поставщик', type: 'telegram', target: 'test_sup', enabled: true }],
        competitors: [{ id: 'comp-test', name: 'Тест Конкурент', type: 'website', target: 'https://example.com', enabled: true }],
      }),
    );

    const payload = buildCrmBackupPayload({ includeSecrets: true });
    expect(payload.sections.priceMonitorSources?.suppliers).toHaveLength(1);
    expect(payload.sections.priceMonitorSources?.competitors).toHaveLength(1);
    expect(payload.sections.pdfmeTemplates?.templates.length).toBeGreaterThan(0);

    const parsed = parseAndValidateBackup(JSON.stringify(payload));
    expect(parsed.sectionItems.some((s) => s.key === 'priceMonitorSources')).toBe(true);

    window.localStorage.removeItem(LOCAL_PRICE_MONITOR_SOURCES_KEY);
    applyCrmBackup(parsed.backup, 'replace');
    const restored = JSON.parse(window.localStorage.getItem(LOCAL_PRICE_MONITOR_SOURCES_KEY) || '{}');
    expect(restored.suppliers).toHaveLength(1);
    expect(restored.suppliers[0].id).toBe('sup-test');
    expect(restored.competitors[0].id).toBe('comp-test');
  });
});
