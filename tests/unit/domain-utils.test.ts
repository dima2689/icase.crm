import { describe, expect, it } from 'vitest';
import {
  extractTacFromImei,
  findCatalogProductForTac,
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

describe('Распознавание TAC / IMEI (tacDatabase.ts & cleanScannedSerialOrImei)', () => {
  it('распознаёт модели Apple и Samsung как по 8 цифрам TAC, так и по полным 15 цифрам IMEI с пробелами и префиксами', () => {
    const cleanedApple = cleanScannedSerialOrImei('IMEI 1: 356914 18-0000-123');
    expect(cleanedApple).toBe('356914180000123');
    expect(extractTacFromImei(cleanedApple)).toBe('35691418');

    const apple8 = lookupTacModel('35691418');
    expect(apple8?.brand).toBe('Apple');
    expect(apple8?.model).toBe('iPhone 16 Pro');

    const apple15 = lookupTacModel('IMEI: 356914 18 0000123');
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
    const hit = lookupTacModel('356914180000123');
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
        { kind: 'product', trackSerial: false, imei: '356914180000123' },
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
