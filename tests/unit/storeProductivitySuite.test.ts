import { describe, expect, it } from 'vitest';
import type { CreatedSaleReceipt, PreorderRecord, RepairRecord, StockRow } from '../../src/api/types';
import { buildSaleReceiptMessengerText } from '../../src/components/pos/SaleSuccessModal';
import { computeBatchRepricePrice } from '../../src/features/stock/BatchRepriceModal';
import { computeOperationsControlAlerts } from '../../src/services/operationsAlerts';
import { lookupTacModel } from '../../src/services/stock/tacDatabase';
import {
  getModuleConfigSyncMeta,
  MODULE_CONFIG_CLOUD_BUCKET,
  MODULE_CONFIG_CLOUD_PATH,
} from '../../src/services/moduleConfigCloudSync';

describe('Store Productivity Suite (5 улучшений)', () => {
  it('1. Облачная синхронизация настроек использует существующий bucket doc-photos без правок БД', () => {
    expect(MODULE_CONFIG_CLOUD_BUCKET).toBe('doc-photos');
    expect(MODULE_CONFIG_CLOUD_PATH).toBe('system-config/crm-module-config-v1.json');
    const meta = getModuleConfigSyncMeta();
    expect(meta).toHaveProperty('lastPublishedAt');
    expect(meta).toHaveProperty('lastPulledAt');
    expect(meta).toHaveProperty('lastPublishedBy');
  });

  it('2. Бесплатная локальная база TAC распознаёт свежие модели 2025–2026', () => {
    expect(lookupTacModel('352719001234567')).toMatchObject({
      brand: 'Apple',
      model: 'iPhone 17 Pro',
    });
    expect(lookupTacModel('352720001234567')).toMatchObject({
      brand: 'Apple',
      model: 'iPhone 17 Pro Max',
    });
    expect(lookupTacModel('352732001234567')).toMatchObject({
      brand: 'Apple',
      model: 'iPad Pro M4',
    });
    expect(lookupTacModel('353902501234567')).toMatchObject({
      brand: 'Samsung',
      model: 'Galaxy Z Fold7',
    });
    expect(lookupTacModel('860395071234567')).toMatchObject({
      brand: 'Xiaomi',
      model: 'Xiaomi 15 Ultra',
    });
    expect(lookupTacModel('354812201234567')).toMatchObject({
      brand: 'Google',
      model: 'Pixel 10 Pro',
    });
  });

  it('3. Операционный контроль находит зависшие ремонты (>=3 дн.), невыданные готовые (>=7 дн.) и предзаказы на складе', () => {
    const nowMs = Date.parse('2026-04-15T12:00:00.000Z');
    const repairs: RepairRecord[] = [
      {
        id: 'r1',
        num: 'R-101',
        customerName: 'Иван Петров',
        customerPhone: '+79990001122',
        device: 'iPhone 15 Pro',
        imei: '351234567890123',
        problem: 'Экран',
        status: 'in_progress',
        estimate: 15000,
        finalCost: null,
        costParts: null,
        prepayment: 0,
        masterName: 'Алексей',
        dueDate: null,
        readyAt: null,
        issuedAt: null,
        createdAt: '2026-04-10T10:00:00.000Z', // 5 дней в работе
      } as RepairRecord,
      {
        id: 'r2',
        num: 'R-102',
        customerName: 'Мария Сидорова',
        customerPhone: '+79990003344',
        device: 'iPhone 14',
        imei: '',
        problem: 'АКБ',
        status: 'ready',
        estimate: 5000,
        finalCost: 5000,
        costParts: 1500,
        prepayment: 0,
        masterName: 'Алексей',
        dueDate: null,
        readyAt: '2026-04-05T10:00:00.000Z', // 10 дней ждёт выдачи
        issuedAt: null,
        createdAt: '2026-04-04T10:00:00.000Z',
      } as RepairRecord,
      {
        id: 'r3',
        num: 'R-103',
        customerName: 'Свежий заказ',
        customerPhone: '',
        device: 'iPhone 16',
        imei: '',
        problem: 'Стекло',
        status: 'in_progress',
        estimate: 2000,
        finalCost: null,
        costParts: null,
        prepayment: 0,
        masterName: 'Алексей',
        dueDate: null,
        readyAt: null,
        issuedAt: null,
        createdAt: '2026-04-14T10:00:00.000Z', // 1 день — норма
      } as RepairRecord,
    ];

    const stockRows: StockRow[] = [
      {
        rowId: 's1',
        isSerialized: true,
        unitId: 'u1',
        productId: 'p1',
        model: 'iPhone 16 Pro Max 256GB Desert Titanium',
        sku: 'IP16PM-256-DT',
        barcode: '',
        imei: '352719001112223',
        serialNo: '',
        codeDisplay: '352719001112223',
        conditionKind: 'new',
        conditionLabel: 'Новый',
        rawCondition: 'new',
        batteryHealth: 100,
        status: 'in_stock',
        warehouseId: 'w1',
        warehouseName: 'Основной',
        pointId: 'pt1',
        pointName: 'Магазин',
        categoryId: 'c1',
        categoryName: 'Смартфоны',
        cost: 110000,
        price: 129990,
        qty: 2,
        note: '',
        kit: '',
        diagnostics: '',
        photoPaths: [],
        originRef: '',
        lastRef: '',
        createdAt: '2026-04-12T10:00:00.000Z',
        brand: 'Apple',
        memory: '256GB',
        color: 'Desert Titanium',
      },
    ];

    const preorders: PreorderRecord[] = [
      {
        id: 'po1',
        num: 'PO-55',
        customerName: 'Дмитрий',
        customerPhone: '+79991112233',
        productName: 'iPhone 16 Pro Max',
        displayModelName: 'iPhone 16 Pro Max',
        memory: '256GB',
        color: 'Desert Titanium',
        availableUnits: [],
        availableStockQty: 0,
        status: 'waiting',
      } as unknown as PreorderRecord,
    ];

    const result = computeOperationsControlAlerts({
      repairs,
      preorders,
      stockRows,
      nowMs,
    });

    expect(result.staleInProgressRepairs).toHaveLength(1);
    expect(result.staleInProgressRepairs[0].repair.id).toBe('r1');
    expect(result.staleInProgressRepairs[0].daysElapsed).toBe(5);

    expect(result.unclaimedReadyRepairs).toHaveLength(1);
    expect(result.unclaimedReadyRepairs[0].repair.id).toBe('r2');
    expect(result.unclaimedReadyRepairs[0].daysElapsed).toBe(10);

    expect(result.matchedPreordersInStock).toHaveLength(1);
    expect(result.matchedPreordersInStock[0].totalAvailableQty).toBe(2);
    expect(result.totalAlertsCount).toBe(3);
  });

  it('4. Электронный чек и гарантия для мессенджеров содержит номер, IMEI, Trade-In и итог', () => {
    const receipt: CreatedSaleReceipt = {
      saleId: 'sale-1',
      saleNum: '2026-0042',
      createdAt: '2026-04-15T10:30:00.000Z',
      storeName: 'iCase Центральный',
      storeAddress: 'ул. Ленина, 10',
      cashierName: 'Анна',
      customerName: 'Сергей',
      customerPhone: '+79991234567',
      items: [
        {
          name: 'iPhone 16 Pro 256GB Natural Titanium',
          qty: 1,
          price: 114990,
          discount: 0,
          imei: '352719001234567',
        },
      ],
      tradeIn: {
        device: 'iPhone 13 128GB',
        amount: 30000,
      },
      total: 84990,
      payments: [{ method: 'sbp', amount: 84990 }],
      changeAmount: 0,
    };

    const text = buildSaleReceiptMessengerText(receipt, 'Ждём вас снова!');
    expect(text).toContain('№2026-0042');
    expect(text).toContain('iPhone 16 Pro 256GB Natural Titanium');
    expect(text).toContain('IMEI: 352719001234567');
    expect(text).toContain('Trade-In (iPhone 13 128GB)');
    expect(text).toContain('СБП (QR)');
    expect(text).toContain('Гарантийный талон');
    expect(text).toContain('Ждём вас снова!');
  });

  it('5. Массовая переоценка «По рынку (±₽)» рассчитывает цену от конкурента с умным округлением', () => {
    // Рынок 89 500, хотим -500 ₽ и округление до 90 ₽ -> 88 990
    expect(computeBatchRepricePrice(95000, 'market', -500, '90', 89500)).toBe(88990);
    // Рынок отсутствует -> цена не меняется
    expect(computeBatchRepricePrice(95000, 'market', -500, '90', null)).toBe(95000);
    // Рынок 100 000, +1000 ₽ без округления -> 101 000
    expect(computeBatchRepricePrice(95000, 'market', 1000, 'none', 100000)).toBe(101000);
  });
});
