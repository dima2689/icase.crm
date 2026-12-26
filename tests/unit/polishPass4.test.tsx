import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import { matchClientQuery } from '../../src/api/clients';
import {
  findMatchingPreorderUnitByScan,
  matchCompatibleUnitsForPreorder,
  matchPreorderQuery,
  type PreorderUnitCandidateProduct,
} from '../../src/api/preorders';
import type {
  ClientRecord,
  PreorderAvailableUnitOption,
  PreorderRecord,
  StaffProfile,
  StockRow,
} from '../../src/api/types';
import { ImeiHistoryDrawer } from '../../src/components/stock/ImeiHistoryDrawer';
import {
  dedupeStoreBrandPrefix,
  formatPriceTagInputs,
  formatWarrantyDaysLabel,
} from '../../src/features/printing/priceTagFormatter';
import {
  receiptToWarrantyPrintData,
  receivedLineToPrintData,
} from '../../src/features/printing/presets';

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
  id: 'owner-pass4',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
  isActive: true,
};

describe('Polish Pass #4 — Ценники, Карточка IMEI, Клиенты и Предзаказы', () => {
  afterEach(() => {
    window.localStorage.removeItem('crm_warranty_defaults');
  });

  describe('1. Печать ценников и этикеток (priceTagFormatter & presets)', () => {
    it('автоматически извлекает память и цвет из названия модели, использует fallback на imei2 и не галлюцинирует на аксессуарах', () => {
      const deviceTag = formatPriceTagInputs(
        {
          model: 'Apple iPhone 16 Pro 256GB Натуральный титан',
          price: 109990,
          imei: '',
          imei2: '354829109988776',
          conditionKind: 'new',
        },
        { storeName: 'iCase · iCase ТЦ Дзержинец' },
      );

      expect(deviceTag.storage).toBe('256GB');
      expect(deviceTag.memory).toBe('256GB');
      expect(deviceTag.color).toBe('Natural Titanium');
      expect(deviceTag.preorder_specs).toBe('256GB · Natural Titanium');

      // Если поле color задано явно на русском, оно сохраняется дословно
      const explicitRuColorTag = formatPriceTagInputs({
        model: 'Apple iPhone 16 Pro 256GB',
        color: 'Натуральный титан',
        price: 109990,
      });
      expect(explicitRuColorTag.color).toBe('Натуральный титан');
      expect(deviceTag.imei).toBe('354829109988776');
      expect(deviceTag.imei_short).toBe('IMEI •••• 8776');
      expect(deviceTag.barcode_imei).toBe('354829109988776');
      expect(deviceTag.store_name).toBe('iCase ТЦ Дзержинец');
      expect(deviceTag.warranty).toBe('Гарантия 1 год');

      // Анти-аксессуарный файрвол: чехол для iPhone 16 Pro 256GB Синий НЕ должен печатать память смартфона 256GB
      const accessoryTag = formatPriceTagInputs({
        model: 'Чехол Silicone Case для iPhone 16 Pro 256GB Синий',
        categoryName: 'Чехлы',
        price: 1990,
        barcode: '4607123456789',
        conditionKind: 'new',
      });

      expect(accessoryTag.storage).toBe('');
      expect(accessoryTag.memory).toBe('');
      expect(accessoryTag.color).toBe('');
      expect(accessoryTag.preorder_specs).toBe('');
    });

    it('синхронизирует срок гарантии ценников и этикеток приёмки с настройками crm_warranty_defaults без утечки DEFAULT_SAMPLE_DATA', () => {
      window.localStorage.setItem(
        'crm_warranty_defaults',
        JSON.stringify({ newDeviceDays: 365, usedDeviceDays: 90 }),
      );

      const usedPriceTag = formatPriceTagInputs({
        model: 'iPhone 15 128GB Черный',
        price: 54990,
        imei: '356914180000129',
        conditionKind: 'used',
        batteryHealth: 89,
      });
      expect(usedPriceTag.warranty).toBe('Гарантия 90 дней');
      expect(usedPriceTag.warranty_period).toBe('Гарантия 90 дней');

      const usedReceivedLabel = receivedLineToPrintData(
        {
          modelName: 'iPhone 15 128GB Черный',
          trackingType: 'imei',
          serialOrImei: '',
          imei2: '356914180000991',
          quantity: 1,
          condition: 'used',
          batteryHealth: 89,
          purchasePrice: 43000,
          retailPrice: 54990,
        },
        'iCase · iCase ТЦ Союз',
        'ПН-0200',
      );

      // Никакой утечки демо-значений '256 GB' или 'Гарантия 1 год' из DEFAULT_SAMPLE_DATA
      expect(usedReceivedLabel.storage).toBe('128GB');
      expect(usedReceivedLabel.memory).toBe('128GB');
      expect(usedReceivedLabel.warranty).toBe('Гарантия 90 дней');
      expect(usedReceivedLabel.warranty_period).toBe('90 дней');
      expect(usedReceivedLabel.imei).toBe('356914180000991');
      expect(usedReceivedLabel.imei_short).toBe('IMEI •••• 0991');
      expect(usedReceivedLabel.discount).toBe('');
      expect(usedReceivedLabel.store_name).toBe('iCase ТЦ Союз');

      expect(formatWarrantyDaysLabel(14, true)).toBe('Гарантия 14 дней');
      expect(formatWarrantyDaysLabel(21, false)).toBe('21 день');
      expect(formatWarrantyDaysLabel(24, false)).toBe('24 дня');
      expect(dedupeStoreBrandPrefix('iCase · iCase · ТЦ Дзержинец')).toBe('iCase · ТЦ Дзержинец');

      const warrantyDoc = receiptToWarrantyPrintData({
        saleId: 's-1',
        saleNum: '1042',
        createdAt: '2026-12-26T10:00:00Z',
        storeName: 'iCase ТЦ Дзержинец',
        cashierName: 'Анна',
        customerName: 'Иван Петров',
        customerPhone: '+7 (999) 123-45-67',
        items: [
          {
            name: 'iPhone 16 Pro 256GB',
            imei: '354829100000115',
            qty: 1,
            price: 109990,
            discount: 0,
          },
        ],
        payments: [{ method: 'card', amount: 109990 }],
        subtotal: 109990,
        discountTotal: 0,
        total: 109990,
        cashReceived: null,
        changeAmount: 0,
      });
      expect(warrantyDoc.store_name).toBe('iCase ТЦ Дзержинец');
    });
  });

  describe('2. Карточка устройства ImeiHistoryDrawer', () => {
    it('отображает второй IMEI 2, S/N и штрихкод EAN с кнопками копирования', () => {
      const sampleRow: StockRow = {
        rowId: 'unit-dual-1',
        isSerialized: true,
        unitId: 'u-dual-1',
        productId: 'p-16pro',
        model: 'Apple iPhone 16 Pro 256GB Natural Titanium',
        sku: 'MYNK3',
        barcode: '0195949821905',
        imei: '354829100000115',
        imei2: '354829109999224',
        serialNo: 'DX3FRDHNN73F',
        codeDisplay: '354829100000115',
        conditionKind: 'new',
        conditionLabel: 'Новый',
        rawCondition: 'Новый',
        batteryHealth: null,
        status: 'in_stock',
        warehouseId: 'wh-main',
        warehouseName: 'Основной склад',
        pointId: 'loc-main',
        pointName: 'iCase ТЦ Дзержинец',
        categoryId: 'cat-iphones',
        categoryName: 'Смартфоны Apple',
        cost: 92000,
        price: 109990,
        qty: 1,
        note: '',
        kit: '',
        diagnostics: '',
        photoPaths: [],
        originRef: 'ПН-0100',
        lastRef: 'ПН-0100',
        createdAt: '2026-12-26T09:00:00Z',
      };

      renderWithProviders(
        <ImeiHistoryDrawer
          row={sampleRow}
          opened
          staff={OWNER_STAFF}
          onClose={vi.fn()}
          onSendToPos={vi.fn()}
          onTransfer={vi.fn()}
          onWriteOff={vi.fn()}
        />,
      );

      expect(screen.getByText('354829100000115')).toBeTruthy();
      expect(screen.getByText('354829109999224')).toBeTruthy();
      expect(screen.getByText('DX3FRDHNN73F')).toBeTruthy();
      expect(screen.getByText('0195949821905')).toBeTruthy();
      expect(screen.getByLabelText('Копировать IMEI 2')).toBeTruthy();
      expect(screen.getByLabelText('Копировать S/N')).toBeTruthy();
      expect(screen.getByLabelText('Копировать штрихкод')).toBeTruthy();
    });
  });

  describe('3. Поиск клиентов по IMEI 2, S+Serial, ЙЦУКЕН и защита от eSIM EID (matchClientQuery)', () => {
    const client: ClientRecord = {
      id: 'c-1',
      name: 'Иван Петров',
      phone: '9991234567',
      phoneDisplay: '+7 (999) 123-45-67',
      phone2: '',
      phone2Display: '',
      email: 'ivan@example.com',
      birthday: null,
      source: 'Магазин',
      discount: 5,
      tags: ['VIP'],
      blacklisted: false,
      blackReason: '',
      note: 'Постоянный покупатель',
      pointId: 'loc-main',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-20T10:00:00Z',
      purchasesCount: 2,
      repairsCount: 1,
      tradeInCount: 0,
      returnsCount: 0,
      totalPurchasesAmount: 185000,
      totalRepairsAmount: 4900,
      ltvAmount: 189900,
      lastVisitAt: '2026-12-20T10:00:00Z',
      deviceCodes: ['354829100000115', '354829109999224', 'DX3FRDHNN73F'],
    };

    it('находит клиента по коробочному штрихкоду Apple с ведущей S (SDX3FRDHNN73F -> DX3FRDHNN73F)', () => {
      const hit = matchClientQuery(client, 'SDX3FRDHNN73F');
      expect(hit.matched).toBe(true);
      expect(hit.matchedCode).toBe('DX3FRDHNN73F');
    });

    it('находит клиента при сканировании S+Serial в русской раскладке ЙЦУКЕН (ЫВЧ3АКВРТТ73А)', () => {
      const hit = matchClientQuery(client, 'ЫВЧ3АКВРТТ73А');
      expect(hit.matched).toBe(true);
      expect(hit.matchedCode).toBe('DX3FRDHNN73F');
    });

    it('находит клиента по ФИО, набранному в английской раскладке QWERTY (Bdfy Gtnhjd)', () => {
      const hit = matchClientQuery(client, 'Bdfy Gtnhjd');
      expect(hit.matched).toBe(true);
    });

    it('находит клиента по второму IMEI 2 (Dual-SIM / eSIM)', () => {
      const hit = matchClientQuery(client, '354829109999224');
      expect(hit.matched).toBe(true);
      expect(hit.matchedCode).toBe('354829109999224');
    });

    it('блокирует ложные совпадения при сканировании 32-значного eSIM EID', () => {
      const eidHit = matchClientQuery(client, '89049032005008882600999123456712');
      expect(eidHit.matched).toBe(false);
      expect(eidHit.matchedCode).toBeNull();
    });
  });

  describe('4. Кросс-вариантный подбор экземпляров склада и сканер выдачи предзаказов', () => {
    const unitDesert256: PreorderAvailableUnitOption = {
      unitId: 'u-desert-256',
      productId: 'prod-canonical-desert-256',
      imei: '354829100000115',
      imei2: '354829109999224',
      serialNo: 'DX3FRDHNN73F',
      status: 'in_stock',
      warehouseId: 'wh-main',
      price: 114990,
    };

    const unitBlack256: PreorderAvailableUnitOption = {
      unitId: 'u-black-256',
      productId: 'prod-black-256',
      imei: '354829100000333',
      serialNo: 'K79PQ22MM81L',
      status: 'in_stock',
      warehouseId: 'wh-main',
      price: 114990,
    };

    const unitDesert128: PreorderAvailableUnitOption = {
      unitId: 'u-desert-128',
      productId: 'prod-desert-128',
      imei: '354829100000444',
      serialNo: 'L12AB34CD56E',
      status: 'in_stock',
      warehouseId: 'wh-main',
      price: 99990,
    };

    const unitProMax256: PreorderAvailableUnitOption = {
      unitId: 'u-promax-256',
      productId: 'prod-promax-256',
      imei: '354829100000555',
      serialNo: 'M99ZZ88YY77X',
      status: 'in_stock',
      warehouseId: 'wh-main',
      price: 129990,
    };

    const unitUsedDesert256: PreorderAvailableUnitOption = {
      unitId: 'u-used-256',
      productId: 'prod-used-256',
      imei: '354829100000666',
      serialNo: 'U11VV22WW33Z',
      status: 'in_stock',
      warehouseId: 'wh-main',
      price: 95990,
    };

    const unitCaseAccessory: PreorderAvailableUnitOption = {
      unitId: 'u-case-1',
      productId: 'prod-case-1',
      imei: '',
      serialNo: 'CASE12345',
      status: 'in_stock',
      warehouseId: 'wh-main',
      price: 2990,
    };

    const catalogPool: PreorderUnitCandidateProduct[] = [
      {
        id: 'prod-desert-128',
        name: 'Apple iPhone 16 Pro 128GB Desert Titanium',
        memory: '128GB',
        color: 'Desert Titanium',
        condition: 'Новый',
        trackSerial: true,
        units: [unitDesert128],
      },
      {
        id: 'prod-canonical-desert-256',
        name: 'Apple iPhone 16 Pro 256GB Desert Titanium',
        memory: '256GB',
        color: 'Desert Titanium',
        condition: 'Новый',
        trackSerial: true,
        units: [unitDesert256],
      },
      {
        id: 'prod-black-256',
        name: 'Apple iPhone 16 Pro 256GB Black Titanium',
        memory: '256GB',
        color: 'Black Titanium',
        condition: 'Новый',
        trackSerial: true,
        units: [unitBlack256],
      },
      {
        id: 'prod-promax-256',
        name: 'Apple iPhone 16 Pro Max 256GB Desert Titanium',
        memory: '256GB',
        color: 'Desert Titanium',
        condition: 'Новый',
        trackSerial: true,
        units: [unitProMax256],
      },
      {
        id: 'prod-used-256',
        name: 'Apple iPhone 16 Pro 256GB Desert Titanium Б/У',
        memory: '256GB',
        color: 'Desert Titanium',
        condition: 'Б/У',
        trackSerial: true,
        units: [unitUsedDesert256],
      },
      {
        id: 'prod-case-1',
        name: 'Чехол Silicone Case Apple iPhone 16 Pro 256GB Desert Titanium',
        memory: '',
        color: 'Desert Titanium',
        condition: 'Новый',
        trackSerial: true,
        units: [unitCaseAccessory],
      },
    ];

    it('находит канонический английский экземпляр под русский предзаказ (256GB Пустынный титан -> 256GB Desert Titanium) и отсекает 128GB, Pro Max, Black Titanium, Б/У и чехлы', () => {
      // Даже если продавец изначально выбрал базу prod-desert-128 и переключил чипс на 256GB + Пустынный титан
      const matched = matchCompatibleUnitsForPreorder(
        {
          primaryProductId: 'prod-desert-128',
          displayModelName: 'iPhone 16 Pro 256GB Пустынный титан',
          memory: '256GB',
          color: 'Пустынный титан',
        },
        catalogPool,
      );

      expect(matched).toHaveLength(1);
      expect(matched[0].unitId).toBe('u-desert-256');
      expect(matched[0].productId).toBe('prod-canonical-desert-256');
    });

    it('выбирает нужный экземпляр сканером по IMEI, IMEI 2, S+Serial и ЙЦУКЕН и блокирует 32-значный eSIM EID', () => {
      const pool = [unitBlack256, unitDesert256];

      expect(findMatchingPreorderUnitByScan(pool, '354829109999224')?.unitId).toBe('u-desert-256');
      expect(findMatchingPreorderUnitByScan(pool, 'SDX3FRDHNN73F')?.unitId).toBe('u-desert-256');
      expect(findMatchingPreorderUnitByScan(pool, 'ЫВЧ3АКВРТТ73А')?.unitId).toBe('u-desert-256');
      expect(findMatchingPreorderUnitByScan(pool, 'M81L', false)).toBeNull();
      expect(findMatchingPreorderUnitByScan(pool, 'M81L', true)?.unitId).toBe('u-black-256');
      expect(
        findMatchingPreorderUnitByScan(pool, '89049032005008882600083892817263', true),
      ).toBeNull();
    });

    it('ищет предзаказы по раскладке ЙЦУКЕН, S+Serial / IMEI 2 доступного экземпляра и блокирует eSIM EID', () => {
      const sampleOrder: PreorderRecord = {
        id: 'po-1',
        num: 'ПЗ-0042',
        pointId: 'loc-main',
        pointName: 'iCase ТЦ Дзержинец',
        customerId: 'c-1',
        customerName: 'Алексей Смирнов',
        customerPhone: '9995554433',
        customerPhoneDisplay: '+7 (999) 555-44-33',
        productId: 'prod-manual',
        productName: 'iPhone 16 Pro 256GB Пустынный титан',
        displayModelName: 'iPhone 16 Pro 256GB Пустынный титан',
        memory: '256GB',
        color: 'Пустынный титан',
        specsSummary: '256GB · Пустынный титан',
        trackSerial: true,
        unitId: null,
        reservedImei: '',
        reservedSerialNo: '',
        availableUnits: [unitDesert256],
        availableStockQty: 1,
        price: 114990,
        depositPaid: 10000,
        depositMethod: 'sbp',
        remainingAmount: 104990,
        dbStatus: 'waiting',
        status: 'arrived',
        manualReady: true,
        dueDate: '2026-12-28',
        comment: 'Позвонить сразу по приходу',
        rawNote: '',
        saleId: null,
        fulfilledSaleNum: '',
        cancelReason: '',
        createdAt: '2026-12-25T12:00:00Z',
        arrivedAt: null,
        closedAt: null,
      };

      expect(matchPreorderQuery(sampleOrder, 'шзрщту 16')).toBe(true);
      expect(matchPreorderQuery(sampleOrder, 'SDX3FRDHNN73F')).toBe(true);
      expect(matchPreorderQuery(sampleOrder, '354829109999224')).toBe(true);
      expect(matchPreorderQuery(sampleOrder, '89995554433')).toBe(true);
      expect(matchPreorderQuery(sampleOrder, '89049032005008882600999555443311')).toBe(false);
    });
  });
});
