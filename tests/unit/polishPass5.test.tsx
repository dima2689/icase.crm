import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import type { CatalogItem, StockRow, WarehouseRecord } from '../../src/api/types';
import { ImeiPickerModal } from '../../src/components/pos/ImeiPickerModal';
import { TransferStockModal } from '../../src/components/stock/TransferStockModal';
import {
  applyScanToBatchPrintQueue,
  type BatchQueueEntry,
} from '../../src/features/printing/BatchPriceTagModal';
import { receiptToWarrantyPrintData } from '../../src/features/printing/presets';
import {
  tryAddScannedRowToTransferQueue,
  type QuickTransferQueueItem,
} from '../../src/features/stock/QuickTransferModal';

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

const SAMPLE_WAREHOUSES: WarehouseRecord[] = [
  { id: 'wh-soyuz', name: 'Склад ТЦ Союз', pointId: 'pt-soyuz', pointName: 'ТЦ Союз' },
  { id: 'wh-merc', name: 'Склад ТЦ Меркурий', pointId: 'pt-merc', pointName: 'ТЦ Меркурий' },
];

function makeStockRow(overrides: Partial<StockRow>): StockRow {
  return {
    rowId: 'row-1',
    isSerialized: true,
    unitId: 'u-1',
    productId: 'p-1',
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
    warehouseId: 'wh-soyuz',
    warehouseName: 'Склад ТЦ Союз',
    pointId: 'pt-soyuz',
    pointName: 'ТЦ Союз',
    categoryId: 'cat-phones',
    categoryName: 'Смартфоны',
    cost: 92000,
    price: 114990,
    qty: 1,
    note: '',
    kit: '',
    diagnostics: '',
    photoPaths: [],
    originRef: 'ПН-001',
    lastRef: 'ПН-001',
    createdAt: '2026-12-26T10:00:00Z',
    ...overrides,
  };
}

describe('Polish Pass #5 — Гарантийные талоны Б/У, Сканеры перемещений, ImeiPicker и Очередь ценников', () => {
  afterEach(() => {
    window.localStorage.removeItem('crm_warranty_defaults');
  });

  describe('1. Честный срок гарантии Б/У и Новых устройств в Гарантийном талоне А4 (receiptToWarrantyPrintData)', () => {
    it('печатает настроенный срок гарантии Б/У (30 / 90 дней) вместо хардкода 1 год, заполняет память, цвет и АКБ без утечки DEFAULT_SAMPLE_DATA', () => {
      // 1. По умолчанию Б/У получает 30 дней (даже если слово Б/У только в поле condition, а не в названии)
      const usedReceiptDefault = receiptToWarrantyPrintData({
        saleId: 'sale-used-1',
        saleNum: '2055',
        createdAt: '2026-12-27T08:00:00Z',
        storeName: 'iCase · ТЦ Союз',
        storeAddress: 'пр. Циолковского, 76А',
        cashierName: 'Анна',
        customerName: 'Сергей Волков',
        customerPhone: '+7 (999) 111-22-33',
        items: [
          {
            kind: 'product',
            productId: 'p-15pro',
            unitId: 'u-15pro',
            name: 'Apple iPhone 15 Pro 256GB Natural Titanium',
            imei: '356914180000129',
            qty: 1,
            price: 78990,
            discount: 0,
            condition: 'Б/У отличное',
            batteryHealth: 88,
          },
        ],
        payments: [{ method: 'sbp', amount: 78990 }],
        tradeIn: null,
        subtotal: 78990,
        lineDiscountTotal: 0,
        total: 78990,
        cashReceived: null,
        changeAmount: 0,
      });

      expect(usedReceiptDefault.warranty_period).toBe('30 дней');
      expect(usedReceiptDefault.warranty).toBe('Гарантия 30 дней');
      expect(usedReceiptDefault.storage).toBe('256GB');
      expect(usedReceiptDefault.memory).toBe('256GB');
      expect(usedReceiptDefault.color).toBe('Natural Titanium');
      expect(usedReceiptDefault.battery).toBe('АКБ 88%');
      expect(usedReceiptDefault.condition).toContain('Б/У отличное');
      expect(usedReceiptDefault.discount).toBe('');

      // 2. Если магазин настроил 90 дней на Б/У в crm_warranty_defaults — талон печатает 90 дней
      window.localStorage.setItem(
        'crm_warranty_defaults',
        JSON.stringify({ newDeviceDays: 365, usedDeviceDays: 90 }),
      );
      const usedReceipt90 = receiptToWarrantyPrintData({
        saleId: 'sale-used-2',
        saleNum: '2056',
        createdAt: '2026-12-27T08:10:00Z',
        storeName: 'ТЦ Союз',
        storeAddress: '',
        cashierName: 'Анна',
        customerName: '',
        customerPhone: '',
        items: [
          {
            kind: 'product',
            productId: 'p-14',
            unitId: 'u-14',
            name: 'iPhone 14 128GB Midnight Б/У',
            imei: '354829100000777',
            qty: 1,
            price: 44990,
            discount: 0,
          },
        ],
        payments: [{ method: 'cash', amount: 44990 }],
        tradeIn: null,
        subtotal: 44990,
        lineDiscountTotal: 0,
        total: 44990,
        cashReceived: 45000,
        changeAmount: 10,
      });
      expect(usedReceipt90.warranty_period).toBe('90 дней');
      expect(usedReceipt90.warranty).toBe('Гарантия 90 дней');
      expect(usedReceipt90.storage).toBe('128GB');

      // 3. Сохранённый warrantyMonths из истории чека (например 6 мес.) имеет приоритет над общим дефолтом
      const sixMonthsFromDb = receiptToWarrantyPrintData({
        saleId: 'sale-used-3',
        saleNum: '2057',
        createdAt: '2026-12-27T08:15:00Z',
        storeName: 'iCase ТЦ Союз',
        storeAddress: '',
        cashierName: 'Анна',
        customerName: '',
        customerPhone: '',
        items: [
          {
            kind: 'product',
            productId: 'p-14',
            unitId: 'u-14',
            name: 'iPhone 14 128GB Б/У',
            imei: '354829100000777',
            qty: 1,
            price: 44990,
            discount: 0,
            condition: 'Б/У',
            warrantyMonths: 6,
          },
        ],
        payments: [{ method: 'card', amount: 44990 }],
        tradeIn: null,
        subtotal: 44990,
        lineDiscountTotal: 0,
        total: 44990,
        cashReceived: null,
        changeAmount: 0,
      });
      expect(sixMonthsFromDb.warranty_period).toBe('6 мес.');
    });
  });

  describe('2. Быстрое перемещение (QuickTransferModal) и Документ перемещения (TransferStockModal)', () => {
    it('находит устройство по второму IMEI 2 и S+Serial и блокирует повторный скан другого штрихкода той же коробки', () => {
      const dualSimRow = makeStockRow({
        rowId: 'unit-dual-transfer',
        imei: '354829100000115',
        imei2: '354829109999224',
        serialNo: 'DX3FRDHNN73F',
      });

      let queue: QuickTransferQueueItem[] = [];

      // Добавляем скан по второму IMEI 2
      const addByImei2 = tryAddScannedRowToTransferQueue({
        rawInput: 'IMEI2: 354829-109999-224',
        fromWarehouseId: 'wh-soyuz',
        allInStockRows: [dualSimRow],
        currentQueue: queue,
      });
      expect(addByImei2.ok).toBe(true);
      if (addByImei2.ok) {
        queue = addByImei2.nextQueue;
      }
      expect(queue).toHaveLength(1);

      // Попытка следом пикнуть коробочный Apple S+Serial (SDX3FRDHNN73F) ТОГО ЖЕ телефона должна быть заблокирована как дубликат!
      const dupByBoxSerial = tryAddScannedRowToTransferQueue({
        rawInput: 'SDX3FRDHNN73F',
        fromWarehouseId: 'wh-soyuz',
        allInStockRows: [dualSimRow],
        currentQueue: queue,
      });
      expect(dupByBoxSerial.ok).toBe(false);
      if (!dupByBoxSerial.ok) {
        expect(dupByBoxSerial.reason).toBe('duplicate');
      }
    });

    it('TransferStockModal: добавляет телефон по IMEI 2 в раскладке ЙЦУКЕН и увеличивает количество несерийного аксессуара по UPC-A (+1 шт.)', () => {
      const phoneRow = makeStockRow({
        rowId: 'row-phone-1',
        model: 'iPhone 16 Pro 256GB Desert Titanium',
        imei: '354829100000115',
        imei2: '354829109999224',
        serialNo: 'DX3FRDHNN73F',
      });
      const caseRow = makeStockRow({
        rowId: 'row-case-1',
        isSerialized: false,
        unitId: null,
        productId: 'p-case-1',
        model: 'Чехол Silicone Case MagSafe iPhone 16 Pro',
        imei: '',
        imei2: '',
        serialNo: '',
        barcode: '0195949000119', // EAN-13 с ведущим нулём
        codeDisplay: '0195949000119',
        qty: 5,
      });

      renderWithProviders(
        <TransferStockModal
          opened
          onClose={vi.fn()}
          initialRows={[]}
          allInStockRows={[phoneRow, caseRow]}
          warehouses={SAMPLE_WAREHOUSES}
          defaultFromWarehouseId="wh-soyuz"
        />,
      );

      const scanInput = screen.getByPlaceholderText(/Отсканируйте IMEI со склада-отправителя/i);

      // 1. Сканируем S+Serial в русской раскладке ЙЦУКЕН (ЫВЧ3АКВРТТ73А -> SDX3FRDHNN73F -> DX3FRDHNN73F)
      fireEvent.change(scanInput, { target: { value: 'ЫВЧ3АКВРТТ73А' } });
      fireEvent.keyDown(scanInput, { key: 'Enter' });
      expect(screen.getByText('iPhone 16 Pro 256GB Desert Titanium')).toBeTruthy();

      // 2. Дважды сканируем 12-значный UPC-A аксессуара (195949000119 <-> 0195949000119) -> qty становится 2
      fireEvent.change(scanInput, { target: { value: '195949000119' } });
      fireEvent.keyDown(scanInput, { key: 'Enter' });
      expect(screen.getByText('Чехол Silicone Case MagSafe iPhone 16 Pro')).toBeTruthy();

      fireEvent.change(scanInput, { target: { value: '195949000119' } });
      fireEvent.keyDown(scanInput, { key: 'Enter' });
      expect(screen.getByDisplayValue('2')).toBeTruthy();
    });
  });

  describe('3. Сканер очереди массовой печати ценников (applyScanToBatchPrintQueue) и ImeiPickerModal', () => {
    it('добавляет позиции со склада по IMEI 2 / S+Serial, увеличивает копии аксессуара по UPC-A и блокирует дубль IMEI и 32-значный EID', () => {
      const phoneRow = makeStockRow({ rowId: 'row-p1' });
      const accRow = makeStockRow({
        rowId: 'row-a1',
        isSerialized: false,
        unitId: null,
        model: 'Кабель Apple USB-C 60W',
        imei: '',
        imei2: '',
        serialNo: '',
        barcode: '0195949112232',
        qty: 10,
      });

      let queue: BatchQueueEntry[] = [];

      // Блокировка 32-значного EID
      const eidAttempt = applyScanToBatchPrintQueue({
        rawInput: '89049032005008882600083892817263',
        currentQueue: queue,
        availableRows: [phoneRow, accRow],
      });
      expect(eidAttempt.ok).toBe(false);
      if (!eidAttempt.ok) {
        expect(eidAttempt.reason).toBe('eid');
      }

      // Добавление телефона по IMEI 2
      const addPhone = applyScanToBatchPrintQueue({
        rawInput: '354829109999224',
        currentQueue: queue,
        availableRows: [phoneRow, accRow],
      });
      expect(addPhone.ok).toBe(true);
      if (addPhone.ok) {
        expect(addPhone.action).toBe('added');
        queue = addPhone.nextQueue;
      }

      // Повторный скан того же телефона по S+Serial блокирует случайную печать 2-го ценника на тот же IMEI
      const dupPhone = applyScanToBatchPrintQueue({
        rawInput: 'SDX3FRDHNN73F',
        currentQueue: queue,
        availableRows: [phoneRow, accRow],
      });
      expect(dupPhone.ok).toBe(false);
      if (!dupPhone.ok) {
        expect(dupPhone.reason).toBe('already_queued_serial');
      }

      // Скан аксессуара по 12-значному UPC-A добавляет его (1 копия), повторный скан увеличивает до 2 копий
      const addAcc = applyScanToBatchPrintQueue({
        rawInput: '195949112232',
        currentQueue: queue,
        availableRows: [phoneRow, accRow],
      });
      expect(addAcc.ok).toBe(true);
      if (addAcc.ok) {
        queue = addAcc.nextQueue;
      }

      const bumpAcc = applyScanToBatchPrintQueue({
        rawInput: '195949112232',
        currentQueue: queue,
        availableRows: [phoneRow, accRow],
      });
      expect(bumpAcc.ok).toBe(true);
      if (bumpAcc.ok) {
        expect(bumpAcc.action).toBe('incremented');
        expect(bumpAcc.entry.copies).toBe(2);
      }
    });

    it('ImeiPickerModal: отображает IMEI 2 на карточке Dual-SIM устройства и фильтрует по раскладке ЙЦУКЕН', () => {
      const catalogItem: CatalogItem = {
        key: 'product:p-16pro',
        kind: 'product',
        filterGroup: 'new',
        productId: 'p-16pro',
        serviceId: null,
        name: 'Apple iPhone 16 Pro 256GB Natural Titanium',
        brand: 'Apple',
        model: 'iPhone 16 Pro',
        memory: '256GB',
        color: 'Natural Titanium',
        sku: 'MYNK3',
        barcode: '0195949821905',
        categoryId: 'cat-phones',
        categoryName: 'Смартфоны',
        conditionLabel: 'Новый',
        rawCondition: 'Новый',
        batteryHealth: null,
        trackSerial: true,
        availableQty: 1,
        price: 114990,
        imeis: ['354829100000115', '354829109999224'],
        imeisText: '354829100000115 354829109999224 DX3FRDHNN73F',
        units: [
          {
            id: 'u-1',
            productId: 'p-16pro',
            imei: '354829100000115',
            imei2: '354829109999224',
            serialNo: 'DX3FRDHNN73F',
            warehouseId: 'wh-soyuz',
            status: 'in_stock',
            condition: 'Новый',
            batteryHealth: null,
            cost: 92000,
            price: 114990,
            kit: '',
            diagnostics: '',
            note: '',
            photoPaths: [],
            originRef: 'ПН-001',
            lastRef: 'ПН-001',
            createdAt: '2026-12-27T08:00:00Z',
          },
        ],
      };

      renderWithProviders(
        <ImeiPickerModal
          item={catalogItem}
          selectedUnitIds={new Set()}
          onSelectUnit={vi.fn()}
          onClose={vi.fn()}
        />,
      );

      expect(screen.getByText('IMEI 2: 354829109999224')).toBeTruthy();

      const filterBox = screen.getByPlaceholderText(/Скан или фильтр по цифрам IMEI/i);
      fireEvent.change(filterBox, { target: { value: 'ВЧ3АКВ' } }); // DX3FRD в ЙЦУКЕН
      expect(screen.getByText('354829100000115')).toBeTruthy();
    });
  });
});
