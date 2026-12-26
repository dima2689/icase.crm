import { describe, expect, it } from 'vitest';
import type { StockRow } from '../../src/api/types';
import {
  composePreorderModelTitle,
  extractMemoryChipFromText,
  normalizeMemoryLabel,
} from '../../src/api/preorders';
import { receivedLineToPrintData } from '../../src/features/printing/presets';
import {
  normalizeTransferScanCode,
  tryAddScannedRowToTransferQueue,
} from '../../src/features/stock/QuickTransferModal';
import {
  isCompatibleProductPriceMatch,
  matchAndCalculatePriceImport,
  type PriceImportRules,
} from '../../src/features/stock/priceImportMatcher';
import { normalizeWarrantyCode } from '../../src/features/warranty/useWarrantyLookup';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
  canonicalizeEanOrUpc,
  isEsimEidBarcode,
} from '../../src/utils/barcodeClassifier';

function makeStockRow(overrides: Partial<StockRow>): StockRow {
  return {
    rowId: overrides.rowId ?? 'row-1',
    isSerialized: overrides.isSerialized ?? true,
    unitId: overrides.unitId ?? 'unit-1',
    productId: overrides.productId ?? 'prod-1',
    model: overrides.model ?? 'iPhone 15 Pro Max 256GB Натуральный титан',
    sku: overrides.sku ?? '',
    barcode: overrides.barcode ?? '',
    imei: overrides.imei ?? '356914180000129',
    imei2: overrides.imei2 ?? '',
    serialNo: overrides.serialNo ?? '',
    codeDisplay: overrides.codeDisplay ?? '356914180000129',
    conditionKind: overrides.conditionKind ?? 'new',
    conditionLabel: overrides.conditionLabel ?? 'Новый',
    rawCondition: overrides.rawCondition ?? 'new',
    batteryHealth: overrides.batteryHealth ?? null,
    status: overrides.status ?? 'in_stock',
    warehouseId: overrides.warehouseId ?? 'wh-main',
    warehouseName: overrides.warehouseName ?? 'Основной склад',
    pointId: overrides.pointId ?? 'pt-1',
    pointName: overrides.pointName ?? 'ТЦ Союз',
    categoryId: overrides.categoryId ?? 'cat-phones',
    categoryName: overrides.categoryName ?? 'Смартфоны Apple',
    cost: overrides.cost ?? 95000,
    price: overrides.price ?? 115000,
    qty: overrides.qty ?? 1,
    note: overrides.note ?? '',
    kit: overrides.kit ?? '',
    diagnostics: overrides.diagnostics ?? '',
    photoPaths: overrides.photoPaths ?? [],
    originRef: overrides.originRef ?? '',
    lastRef: overrides.lastRef ?? '',
    createdAt: overrides.createdAt ?? '2026-12-26T10:00:00Z',
    memory: overrides.memory,
    color: overrides.color,
  };
}

const DEFAULT_IMPORT_RULES: PriceImportRules = {
  mode: 'retail_from_file',
  preferDiscountPrice: false,
  markupType: 'percent',
  markupValue: 10,
  rounding: 'none',
};

describe('Cross-CRM Scanner, Price Import, Preorder & Print Tag Polish', () => {
  it('detects 32-digit eSIM EID barcodes and blocks them cleanly without false positives', () => {
    expect(isEsimEidBarcode('89049032005008882600058714448546')).toBe(true);
    expect(isEsimEidBarcode('EID 89049032005008882600058714448546')).toBe(true);
    expect(isEsimEidBarcode('ЕИД: 8904-9032-0050-0888-2600-0587-1444-8546')).toBe(true);

    // 15-digit IMEI, 12-digit UPC, and serials must never trigger EID guard
    expect(isEsimEidBarcode('350588700564529')).toBe(false);
    expect(isEsimEidBarcode('194252099469')).toBe(false);
    expect(isEsimEidBarcode('DX3FRDHNN73F')).toBe(false);

    const eidTransferAttempt = tryAddScannedRowToTransferQueue({
      rawInput: '89049032005008882600058714448546',
      fromWarehouseId: 'wh-main',
      allInStockRows: [makeStockRow({})],
      currentQueue: [],
    });
    expect(eidTransferAttempt.ok).toBe(false);
    if (!eidTransferAttempt.ok) {
      expect(eidTransferAttempt.message).toContain('EID');
    }
  });

  it('normalizes UPC-A <-> EAN-13 <-> GTIN-14, Apple 1P MPN, S+Serial box barcodes and Russian keyboard scans', () => {
    expect(canonicalizeEanOrUpc('194252099469')).toBe('0194252099469');
    expect(canonicalizeEanOrUpc('0194252099469')).toBe('0194252099469');
    expect(canonicalizeEanOrUpc('00194252099469')).toBe('0194252099469');

    expect(areProductBarcodesEquivalent('194252099469', '0194252099469')).toBe(true);
    expect(areProductBarcodesEquivalent('1ЗЬРВО3КГ.Ф', 'MHDJ3RU/A')).toBe(true);
    expect(areProductBarcodesEquivalent('1PMHDJ3RU/A', 'MHDJ3RU/A')).toBe(true);

    // Apple box Code-128 serial barcode has leading 'S' + 12 chars (SDX3FRDHNN73F)
    expect(areSerialOrImeiCodesEquivalent('SDX3FRDHNN73F', 'DX3FRDHNN73F')).toBe(true);
    expect(areSerialOrImeiCodesEquivalent('ЫВЧ3АКВРТТ73А', 'DX3FRDHNN73F')).toBe(true);
    expect(areSerialOrImeiCodesEquivalent('(S) Serial No. DX3FRDHNN73F', 'DX3FRDHNN73F')).toBe(true);
    expect(areSerialOrImeiCodesEquivalent('IMEI/MEID 350588700737117', '350588700737117')).toBe(true);

    expect(normalizeTransferScanCode('ЫВЧ3АКВРТТ73А')).toBe('DX3FRDHNN73F');
    expect(normalizeWarrantyCode('SDX3FRDHNN73F')).toBe('DX3FRDHNN73F');
    // Must preserve Samsung SM... codes intact
    expect(normalizeWarrantyCode('С/Н: sm-r630-buds4')).toBe('SMR630BUDS4');
  });

  it('matches bilingual RU<->EN supplier price lists while blocking storage, generation, color, and accessory collisions', () => {
    const stock: StockRow[] = [
      makeStockRow({
        productId: 'p-15pm-256-blue',
        model: 'iPhone 15 Pro Max 256GB Синий титан',
        memory: '256GB',
        color: 'Синий титан',
        barcode: '0195949048821',
        price: 114990,
        cost: 96000,
      }),
      makeStockRow({
        productId: 'p-15pm-256-nat',
        model: 'iPhone 15 Pro Max 256GB Natural Titanium',
        memory: '256GB',
        color: 'Natural Titanium',
        price: 116990,
        cost: 98000,
      }),
      makeStockRow({
        productId: 'p-15-128-black',
        model: 'Apple iPhone 15 128GB Black',
        memory: '128GB',
        color: 'Black',
        barcode: '0194252099469',
        price: 68990,
        cost: 57000,
      }),
    ];

    const result = matchAndCalculatePriceImport(
      [
        // 1. ДОЛЖЕН сматчиться: английский цвет Blue Titanium -> русский Синий титан
        {
          sku: '',
          model: 'Apple iPhone 15 Pro Max 256GB Blue Titanium',
          cost: '99000',
          retail: '119990',
        },
        // 2. ДОЛЖЕН сматчиться по 12-значному UPC против 13-значного EAN-13 в карточке
        {
          sku: '194252099469',
          model: 'iPhone 15 128 Black',
          cost: '58500',
          retail: '71990',
        },
        // 3. НЕ ДОЛЖЕН матчиться: 512GB при наличии только 256GB
        {
          sku: '',
          model: 'iPhone 15 Pro Max 512GB Natural Titanium',
          cost: '120000',
          retail: '142990',
        },
        // 4. НЕ ДОЛЖЕН матчиться: iPhone 16 против iPhone 15 (отличие в 1 цифру!)
        {
          sku: '',
          model: 'Apple iPhone 16 128GB Black',
          cost: '69000',
          retail: '82990',
        },
        // 5. НЕ ДОЛЖЕН матчиться: iPhone 15 Pro против iPhone 15 Pro Max
        {
          sku: '',
          model: 'iPhone 15 Pro 256GB Natural Titanium',
          cost: '88000',
          retail: '104990',
        },
        // 6. НЕ ДОЛЖЕН матчиться: другой цвет (Black Titanium против Natural / Синий)
        {
          sku: '',
          model: 'iPhone 15 Pro Max 256GB Black Titanium',
          cost: '97000',
          retail: '115990',
        },
        // 7. НЕ ДОЛЖЕН матчиться: аксессуар на смартфон
        {
          sku: '',
          model: 'Чехол Silicone Case iPhone 15 Pro Max Natural Titanium',
          cost: '350',
          retail: '1490',
        },
      ],
      {
        sku: 'sku',
        model: 'model',
        purchasePrice: 'cost',
        retailPrice: 'retail',
        discountPrice: null,
      },
      stock,
      DEFAULT_IMPORT_RULES,
    );

    expect(result.matched).toHaveLength(2);
    expect(result.unmatched).toHaveLength(5);

    const blueMatch = result.matched.find((m) => m.product.productId === 'p-15pm-256-blue');
    expect(blueMatch?.newRetailPrice).toBe(119990);
    expect(blueMatch?.newPurchasePrice).toBe(99000);

    const upcMatch = result.matched.find((m) => m.product.productId === 'p-15-128-black');
    expect(upcMatch?.matchType).toBe('sku');
    expect(upcMatch?.newRetailPrice).toBe(71990);

    // Проверка прямого предиката совместимости
    expect(
      isCompatibleProductPriceMatch('Защитное стекло Remax iPhone 15 Pro Max', {
        productId: 'p-15pm',
        model: 'iPhone 15 Pro Max 256GB Natural Titanium',
        sku: '',
        categoryName: 'Смартфоны',
        currentRetailPrice: 115000,
        currentPurchasePrice: 95000,
        unitIds: [],
        rowsCount: 1,
      }),
    ).toBe(false);
  });

  it('composes preorder titles cleanly across 64GB..2TB, replacing old variant specs and deduplicating RU<->EN colors', () => {
    expect(normalizeMemoryLabel('64')).toBe('64GB');
    expect(normalizeMemoryLabel('2TB')).toBe('2TB');
    expect(extractMemoryChipFromText('iPhone 11 64GB White')).toBe('64');
    expect(extractMemoryChipFromText('iPhone 17 Pro Max 2 ТБ')).toBe('2TB');

    // Переключение памяти с 256GB на 512 не оставляет два объёма памяти в заголовке
    expect(
      composePreorderModelTitle('iPhone 15 Pro Max 256GB Натуральный титан', '512', 'Натуральный титан'),
    ).toBe('iPhone 15 Pro Max Натуральный титан 512GB');

    // Эквивалентный цвет RU <-> EN не дублируется
    expect(
      composePreorderModelTitle('iPhone 15 Pro Max 256GB Синий титан', '256', 'Blue Titanium'),
    ).toBe('iPhone 15 Pro Max 256GB Синий титан');

    // Смена цвета с русского «Синий титан» на «Natural Titanium» чисто заменяет старый русский цвет
    expect(
      composePreorderModelTitle('iPhone 15 Pro Max 256GB Синий титан', '256', 'Natural Titanium'),
    ).toBe('iPhone 15 Pro Max 256GB Natural Titanium');
  });

  it('populates memory, color, used condition, battery health, and warranty period in receivedLineToPrintData', () => {
    const usedTag = receivedLineToPrintData(
      {
        modelName: 'iPhone 15 Pro 256GB Натуральный титан',
        trackingType: 'imei',
        serialOrImei: '356914180000129',
        quantity: 1,
        condition: 'used',
        batteryHealth: 88,
        storage: '256GB',
        color: 'Натуральный титан',
        purchasePrice: 70000,
        retailPrice: 84990,
      },
      'iCase · ТЦ Союз',
      'ПН-0105',
    );

    expect(usedTag.memory).toBe('256GB');
    expect(usedTag.color).toBe('Натуральный титан');
    expect(usedTag.condition).toBe('Б/У отличное');
    expect(usedTag.battery).toBe('АКБ 88%');
    expect(usedTag.warranty_period).toBe('30 дней');
    expect(usedTag.doc_number).toBe('ПН-0105');

    const newTag = receivedLineToPrintData(
      {
        modelName: 'iPhone 16 Pro Max 512GB Desert Titanium',
        trackingType: 'imei',
        serialOrImei: '354829100000115',
        quantity: 1,
        condition: 'new',
        purchasePrice: 110000,
        retailPrice: 134990,
      },
      'iCase',
      'ПН-0106',
    );

    expect(newTag.memory).toBe('512GB');
    expect(newTag.color).toBe('Desert Titanium');
    expect(newTag.condition).toBe('Новый');
    expect(newTag.battery).toBe('');
    expect(newTag.warranty_period).toBe('1 год');
  });
});
