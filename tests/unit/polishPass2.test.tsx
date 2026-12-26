import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import type React from 'react';
import type { CatalogItem, StockListResponse } from '../../src/api/types';
import { ImeiPickerModal } from '../../src/components/pos/ImeiPickerModal';
import {
  findMarketBenchmarkForReceiving,
  matchMarketItemsWithCrmCatalog,
  type MarketPriceItem,
} from '../../src/features/market/marketPricesService';
import { PosSerialInputModal } from '../../src/features/pos/PosSerialInputModal';
import { cleanScannedSerialOrImei } from '../../src/features/pos/posSerialPromptConfig';
import {
  findMatchingPreorders,
  normalizePreorderStorageToken,
  type PreorderMatchCandidate,
} from '../../src/features/stock/PreorderMatchBanner';

function renderWithMantine(ui: React.ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('Polish Pass #2: PreorderMatchBanner, MarketPrices, POS Serial/IMEI Modals', () => {
  it('PreorderMatchBanner: matches Cyrillic storage/colors RU<->EN and blocks accessory-to-device false matches', () => {
    expect(normalizePreorderStorageToken('iPhone 17 Pro Max 2 ТБ')).toBe('2TB');
    expect(normalizePreorderStorageToken('iPhone 16 Pro 256 ГБ')).toBe('256GB');

    const preorders: PreorderMatchCandidate[] = [
      {
        id: 'po-white',
        num: 'ПЗ-201',
        status: 'waiting',
        displayModelName: 'Смартфон Apple iPhone 15 Pro Max 256 ГБ Белый титан',
        customerName: 'Ирина (Белый)',
        createdAt: '2026-12-20T09:00:00Z',
      },
      {
        id: 'po-blue-ru',
        num: 'ПЗ-202',
        status: 'waiting',
        displayModelName: 'Смартфон Apple iPhone 15 Pro Max 256 ГБ Синий титан',
        customerName: 'Дмитрий (Синий)',
        createdAt: '2026-12-21T09:00:00Z',
      },
      {
        id: 'po-case',
        num: 'ПЗ-203',
        status: 'waiting',
        displayModelName: 'Чехол Silicone Case iPhone 15 Pro Max Blue',
        customerName: 'Анна (Чехол)',
        createdAt: '2026-12-19T09:00:00Z',
      },
    ];

    // Принимаем смартфон с английским цветом Blue Titanium -> русский предзаказ «Синий титан» выходит на 1-е место, а чехол полностью отсечён
    const phoneMatches = findMatchingPreorders(
      {
        modelName: 'iPhone 15 Pro Max 256GB Blue Titanium',
        storage: '256GB',
        color: 'Blue Titanium',
      },
      preorders,
    );
    expect(phoneMatches.map((m) => m.id)).toEqual(['po-blue-ru', 'po-white']);

    // Принимаем защитное стекло -> предзаказы на смартфоны НИКОГДА не срабатывают
    const glassMatches = findMatchingPreorders(
      {
        modelName: 'Защитное стекло Remax iPhone 15 Pro Max',
      },
      preorders.filter((p) => p.id !== 'po-case'),
    );
    expect(glassMatches).toHaveLength(0);
  });

  it('marketPricesService: blocks accessories from matching devices and distinguishes iPhone 11/12 and Fold5/Fold6 with Russian colors', () => {
    const marketItems: MarketPriceItem[] = [
      {
        normalizedKey: 'apple-airpods-4-anc',
        brand: 'Apple',
        model: 'AirPods 4 ANC',
        storage: '',
        bestSupplierPrice: 14500,
        bestSupplierName: '@optomtel',
        suppliers: [],
        competitors: { GStore52: 17990 },
        minCompetitorPrice: 17990,
      },
      {
        normalizedKey: 'apple-iphone-11-128gb',
        brand: 'Apple',
        model: 'iPhone 11',
        storage: '128GB',
        bestSupplierPrice: 36000,
        bestSupplierName: '@optomtel',
        suppliers: [],
        competitors: { GStore52: 42990 },
        minCompetitorPrice: 42990,
      },
      {
        normalizedKey: 'samsung-z-fold6-256gb',
        brand: 'Samsung',
        model: 'Galaxy Z Fold6',
        storage: '256GB',
        bestSupplierPrice: 118000,
        bestSupplierName: '@optomtel',
        suppliers: [],
        competitors: { GStore52: 139990 },
        minCompetitorPrice: 139990,
      },
    ];

    // Приёмка чехла или стекла никогда не должна показывать рыночную цену смартфона/наушников
    expect(
      findMarketBenchmarkForReceiving({
        modelName: 'Чехол для AirPods 4 ANC Силиконовый',
        marketItems,
      }),
    ).toBeNull();
    expect(
      findMarketBenchmarkForReceiving({
        modelName: 'Защитное стекло iPhone 11',
        storage: '128GB',
        marketItems,
      }),
    ).toBeNull();

    // iPhone 12 128GB не должен склеиться с iPhone 11 128GB
    expect(
      findMarketBenchmarkForReceiving({
        modelName: 'Apple iPhone 12 128GB Фиолетовый',
        storage: '128GB',
        marketItems,
      }),
    ).toBeNull();

    // А iPhone 11 128GB Фиолетовый должен точно сматчиться
    const hit11 = findMarketBenchmarkForReceiving({
      modelName: 'Apple iPhone 11 128GB Фиолетовый',
      storage: '128GB',
      marketItems,
    });
    expect(hit11?.matchedItem.normalizedKey).toBe('apple-iphone-11-128gb');

    // В Мониторинге цен «Чехол AirPods 4 ANC» за 990 ₽ не должен матчиться на оригинальные AirPods 4 ANC
    const fakeStock: StockListResponse = {
      rows: [],
      warehouses: [],
      categories: [],
      suppliers: [],
      products: [
        {
          id: 'acc-airpods-case',
          name: 'Чехол Silicone AirPods 4 ANC',
          brand: 'Apple',
          model: 'AirPods 4 ANC',
          memory: '',
          color: 'Black',
          sku: 'ACC-1',
          barcode: '',
          categoryId: 'cat-acc',
          price: 990,
          cost: 200,
          trackSerial: false,
          condition: 'new',
        },
        {
          id: 'prod-fold6-256',
          name: 'Samsung Galaxy Z Fold6 256GB Синий',
          brand: 'Samsung',
          model: 'Galaxy Z Fold6',
          memory: '256GB',
          color: 'Синий',
          sku: 'SM-F956',
          barcode: '',
          categoryId: 'cat-phones',
          price: 138990,
          cost: 118000,
          trackSerial: true,
          condition: 'new',
        },
      ],
    };

    const enriched = matchMarketItemsWithCrmCatalog(marketItems, fakeStock);
    const airpodsRow = enriched.find((r) => r.normalizedKey === 'apple-airpods-4-anc');
    expect(airpodsRow?.crmMatch).toBeNull();

    const fold6Row = enriched.find((r) => r.normalizedKey === 'samsung-z-fold6-256gb');
    expect(fold6Row?.crmMatch?.primaryProductId).toBe('prod-fold6-256');
  });

  it('cleanScannedSerialOrImei & PosSerialInputModal: strips Apple S+Serial without touching SN20W..., blocks 32-digit EID and bad Luhn IMEI', () => {
    expect(cleanScannedSerialOrImei('SDX3FRDHNN73F')).toBe('DX3FRDHNN73F');
    expect(cleanScannedSerialOrImei('ЫВЧ3АКВРТТ73А')).toBe('DX3FRDHNN73F');
    expect(cleanScannedSerialOrImei('SN20W778899')).toBe('SN20W778899');
    expect(cleanScannedSerialOrImei('S/N: f2l-ultra2')).toBe('F2L-ULTRA2');

    const onConfirm = vi.fn();
    renderWithMantine(
      <PosSerialInputModal
        opened
        required
        itemName="Apple iPhone 16 Pro 256GB"
        price={114990}
        existingCartSerials={[]}
        onConfirm={onConfirm}
        onSkip={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('IMEI или серийный номер') as HTMLInputElement;
    const submitBtn = screen.getByRole('button', { name: /Добавить с номером/i });

    // 1. Случайный скан 32-значного EID блокируется и показывает предупреждение
    fireEvent.change(input, { target: { value: '89049032005008882600058714448546' } });
    expect(screen.getByTestId('pos-serial-eid-warning')).toBeTruthy();
    expect(input.value).toBe('');
    expect(onConfirm).not.toHaveBeenCalled();

    // 2. Битый по Луну 15-значный IMEI блокирует кнопку подтверждения
    fireEvent.change(input, { target: { value: '356914180000123' } });
    expect(screen.getByTestId('pos-serial-luhn-warning')).toBeTruthy();
    expect(submitBtn).toHaveProperty('disabled', true);

    // 3. Валидный 15-значный IMEI разблокирует подтверждение
    fireEvent.change(input, { target: { value: '356914180000129' } });
    expect(screen.queryByTestId('pos-serial-luhn-warning')).toBeNull();
    expect(submitBtn).toHaveProperty('disabled', false);
    fireEvent.click(submitBtn);
    expect(onConfirm).toHaveBeenCalledWith('356914180000129');
  });

  it('ImeiPickerModal: matches and auto-selects unit on Enter when scanning Apple S+Serial barcode on Russian keyboard layout', () => {
    const onSelectUnit = vi.fn();
    const onClose = vi.fn();
    const catalogItem: CatalogItem = {
      key: 'prod:p1',
      kind: 'product',
      filterGroup: 'new',
      productId: 'p1',
      serviceId: null,
      name: 'Apple iPhone 11 128GB White',
      brand: 'Apple',
      model: 'iPhone 11',
      memory: '128GB',
      color: 'White',
      sku: 'MHDJ3RU/A',
      barcode: '0194252099469',
      categoryName: 'Смартфоны',
      conditionLabel: 'Новый',
      rawCondition: 'new',
      batteryHealth: null,
      trackSerial: true,
      availableQty: 1,
      price: 42990,
      units: [
        {
          id: 'u-11-white',
          productId: 'p1',
          imei: '350588700737117',
          imei2: '350588700564529',
          serialNo: 'DX3FRDHNN73F',
          warehouseId: 'wh-1',
          status: 'in_stock',
          condition: 'Новый',
          batteryHealth: null,
          kit: '',
          diagnostics: '',
          note: '',
          cost: 35000,
          price: 42990,
          photoPaths: [],
          originRef: '',
          lastRef: '',
          createdAt: '2026-12-26T10:00:00Z',
        },
      ],
      imeis: ['350588700737117'],
      imeisText: '350588700737117',
    };

    renderWithMantine(
      <ImeiPickerModal
        item={catalogItem}
        selectedUnitIds={new Set()}
        onSelectUnit={onSelectUnit}
        onClose={onClose}
      />,
    );

    const filterInput = screen.getByPlaceholderText(/Скан или фильтр по цифрам IMEI/i);
    // Скан штрихкода серийного номера SDX3FRDHNN73F на русской раскладке ЙЦУКЕН
    fireEvent.change(filterInput, { target: { value: 'ЫВЧ3АКВРТТ73А' } });
    fireEvent.keyDown(filterInput, { key: 'Enter', code: 'Enter' });

    expect(onSelectUnit).toHaveBeenCalledTimes(1);
    expect(onSelectUnit.mock.calls[0]?.[1]?.id).toBe('u-11-white');
  });
});
