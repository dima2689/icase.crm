import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  PendingPreorderCheckoutContext,
  PreorderRecord,
  RepairRecord,
  StaffProfile,
  StockRow,
} from '../../src/api/types';
import {
  checkSectionAccessForStaff,
  resetRolePolicyOverrides,
  setRoleSectionPolicy,
} from '../../src/auth/permissions';
import {
  addCustomSavedView,
  listSavedViews,
  loadSectionGuideNotes,
  SAVED_VIEWS_STORAGE_KEY,
  saveSectionGuideNotes,
  SECTION_GUIDE_NOTES_KEY,
  TABLE_COLUMNS_STORAGE_KEY,
  toggleTableColumnVisibility,
  getResolvedTableColumns,
} from '../../src/core/config';
import {
  clearStaffAuditEntries,
  getStaffAuditEntries,
  recordStaffAudit,
} from '../../src/core/telemetry';
import { applySmartRounding } from '../../src/features/stock/BatchRepriceModal';
import {
  PARKED_CARTS_STORAGE_KEY,
  parkedCartToFormValues,
  useParkedCarts,
} from '../../src/hooks/useParkedCarts';
import {
  applyCrmBackup,
  buildCrmBackupPayload,
  parseAndValidateBackup,
} from '../../src/services/configBackupService';
import { computeOperationsControlAlerts } from '../../src/services/operationsAlerts';
import type { SaleFormValues } from '../../src/validators/sale.schema';

const MANAGER_USER: StaffProfile = {
  id: 'mgr-audit-1',
  email: 'manager@icase52.ru',
  fullName: 'Ольга Управляющая',
  role: 'manager',
  pointId: 'pt-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const SELLER_USER: StaffProfile = {
  id: 'sel-audit-1',
  email: 'seller@icase52.ru',
  fullName: 'Анна Продавец',
  role: 'seller',
  pointId: 'pt-soyuz',
  phone: '+79990003344',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

describe('Глубокий сквозной аудит бизнес-логики CRM (Сводка дня, Отложенные предзаказы, Переоценка, Бэкап и RBAC)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetRolePolicyOverrides();
    clearStaffAuditEntries();
  });

  it('1. OPS-01: computeOperationsControlAlerts исключает закрытые ремонты (done/cancel) и выданные предзаказы (done)', () => {
    const nowMs = Date.parse('2027-01-10T12:00:00Z');
    const baseRepair = {
      pointId: 'pt-1',
      pointName: 'ТЦ Союз',
      customerName: 'Иван',
      customerPhone: '+79991112233',
      customerPhoneDisplay: '+7 (999) 111-22-33',
      device: 'iPhone 15 Pro',
      imei: '356938035643809',
      problem: 'Замена дисплея',
      diagnosis: '',
      masterId: null,
      masterName: 'Не назначен',
      estimate: 12000,
      approvedSum: 12000,
      approved: true,
      finalPrice: 12000,
      computedTotal: 12000,
      paidAmount: 12000,
      warrantyDays: 90,
      services: [],
      parts: [],
      readyAt: null,
      closedAt: '2027-01-03T12:00:00Z',
    };

    const repairs: RepairRecord[] = [
      {
        ...baseRepair,
        id: 'rep-done',
        num: 'Р-101',
        status: 'done',
        createdAt: '2027-01-01T10:00:00Z',
      },
      {
        ...baseRepair,
        id: 'rep-cancel',
        num: 'Р-102',
        status: 'cancel',
        createdAt: '2027-01-01T10:00:00Z',
      },
      {
        ...baseRepair,
        id: 'rep-work',
        num: 'Р-103',
        status: 'work',
        createdAt: '2027-01-05T10:00:00Z',
        closedAt: null,
      },
    ];

    const stockRows: StockRow[] = [
      {
        rowId: 'u-1',
        kind: 'serial',
        productId: 'p-1',
        unitId: 'u-1',
        name: 'iPhone 16 Pro 256GB Black',
        model: 'iPhone 16 Pro 256GB Black',
        category: 'iPhone',
        categoryId: 'cat-1',
        brand: 'Apple',
        memory: '256GB',
        color: 'Black',
        condition: 'new',
        conditionLabel: 'Новый',
        imei: '356938035643809',
        imei2: null,
        serial: null,
        sku: 'MYN1',
        barcode: null,
        qty: 1,
        price: 112900,
        oldPrice: null,
        cost: 95000,
        warehouseId: 'wh-1',
        warehouseName: 'Склад',
        pointId: 'pt-1',
        status: 'in_stock',
        createdAt: '2027-01-08T10:00:00Z',
        daysInStock: 2,
        batteryPct: null,
        onSite: true,
        trackSerial: true,
        notes: null,
      },
    ];

    const basePreorder = {
      pointId: 'pt-1',
      pointName: 'ТЦ Союз',
      customerName: 'Мария',
      customerPhone: '9992223344',
      customerPhoneDisplay: '+7 (999) 222-33-44',
      productId: 'p-1',
      productName: 'iPhone 16 Pro 256GB Black',
      displayModelName: 'iPhone 16 Pro 256GB Black',
      memory: '256GB',
      color: 'Black',
      agreedPrice: 112900,
      depositPaid: 10000,
      remainingAmount: 102900,
      depositMethod: 'cash' as const,
      dueDate: null,
      leadSource: '',
      comment: '',
      rawNote: '',
      manualReady: false,
      availableStockQty: 1,
      availableUnits: [],
      trackSerial: true,
      createdAt: '2027-01-02T10:00:00Z',
    };

    const preorders: PreorderRecord[] = [
      {
        ...basePreorder,
        id: 'po-done',
        num: 'ПЗ-01',
        status: 'done',
        dbStatus: 'done',
      },
      {
        ...basePreorder,
        id: 'po-wait',
        num: 'ПЗ-02',
        status: 'waiting',
        dbStatus: 'waiting',
      },
    ];

    const alerts = computeOperationsControlAlerts({
      repairs,
      preorders,
      stockRows,
      nowMs,
    });

    expect(alerts.staleInProgressRepairs.map((x) => x.repair.id)).toEqual(['rep-work']);
    expect(alerts.matchedPreordersInStock.map((x) => x.preorder.id)).toEqual(['po-wait']);
  });

  it('2. POS-PARK-01: Отложенные чеки сохраняют и восстанавливают привязку предзаказа и предоплату', () => {
    window.localStorage.removeItem(PARKED_CARTS_STORAGE_KEY);
    const { result } = renderHook(() => useParkedCarts('pt-soyuz'));

    const poCtx: PendingPreorderCheckoutContext = {
      preorderId: 'po-77',
      preorderNum: 'ПЗ-77',
      dbStatus: 'arrived',
      productId: 'prod-16p',
      unitId: 'unit-16p',
      productName: 'iPhone 16 Pro 256GB Black',
      imei: '356938035643809',
      serialNo: '',
      trackSerial: true,
      availableStockQty: 1,
      agreedPrice: 110000,
      depositPaid: 15000,
      customerName: 'Алексей',
      customerPhone: '9995554433',
    };

    const formValues: SaleFormValues = {
      items: [
        {
          lineId: 'l-1',
          kind: 'product',
          isCustom: false,
          productId: 'prod-16p',
          unitId: 'unit-16p',
          name: 'iPhone 16 Pro 256GB Black',
          imei: '356938035643809',
          serialNo: '',
          trackSerial: true,
          maxQty: 1,
          qty: 1,
          basePrice: 110000,
          price: 110000,
          discount: 0,
          discountMode: 'rub',
          discountInput: 0,
          comment: 'Предзаказ №ПЗ-77',
          cost: null,
        },
      ],
      customerName: 'Алексей',
      customerPhone: '+7 (999) 555-44-33',
      tradeIn: { enabled: false, device: '', imei: '', amount: 0 },
      prepaidDeposit: 15000,
      paymentMode: 'card',
      cashReceived: '',
      splitCash: 0,
      splitCard: 0,
      splitSbp: 0,
    };

    let parkedId = '';
    act(() => {
      const rec = result.current.parkCart(formValues, poCtx);
      expect(rec).not.toBeNull();
      expect(rec!.prepaidDeposit).toBe(15000);
      expect(rec!.preorderCheckout?.preorderId).toBe('po-77');
      expect(rec!.totalSum).toBe(95000);
      parkedId = rec!.id;
    });

    act(() => {
      const { restored } = result.current.restoreParkedCart(parkedId);
      expect(restored).not.toBeNull();
      expect(restored!.preorderCheckout?.preorderNum).toBe('ПЗ-77');
      const hydrated = parkedCartToFormValues(restored!);
      expect(hydrated.prepaidDeposit).toBe(15000);
    });
  });

  it('3. STOCK-ROUND-01: Умное округление не завышает дешёвые аксессуары в 5-9 раз, сохраняя красивое округление смартфонов', () => {
    expect(applySmartRounding(45, '90')).toBe(45);
    expect(applySmartRounding(150, '90')).toBe(150);
    expect(applySmartRounding(350, '990')).toBe(350);
    expect(applySmartRounding(84980, '90')).toBe(84990);
    expect(applySmartRounding(84920, '990')).toBe(84990);
  });

  it('4. BACKUP-01 & RBAC-01: Бэкап сохраняет и восстанавливает виды, колонки, регламенты, журнал действий и матрицу прав (14 разделов)', () => {
    addCustomSavedView('preorders', 'VIP предзаказы', { searchQuery: 'Pro Max', activeTab: 'waiting' });
    toggleTableColumnVisibility('preorders', 'deposit', false);
    saveSectionGuideNotes({ pos: 'Всегда выдавать гарантийный талон в WhatsApp' });
    setRoleSectionPolicy('manager', 'analytics', false);
    setRoleSectionPolicy('seller', 'price-monitor', false);
    recordStaffAudit({
      actorName: 'Дмитрий',
      actorRole: 'Владелец',
      category: 'rbac_policy',
      summary: 'Тестовая запись аудита для проверки бэкапа',
    });

    // Проверяем, что тумблер раздела analytics в матрице реально управляет доступом роли manager
    expect(checkSectionAccessForStaff(MANAGER_USER, 'analytics')).toBe(false);
    expect(checkSectionAccessForStaff(SELLER_USER, 'price-monitor')).toBe(false);

    const payload = buildCrmBackupPayload({ includeSecrets: false });
    const serialized = JSON.stringify(payload);

    // Сбрасываем всё локальное хранилище и восстанавливаем из JSON-бэкапа
    window.localStorage.removeItem(SAVED_VIEWS_STORAGE_KEY);
    window.localStorage.removeItem(TABLE_COLUMNS_STORAGE_KEY);
    window.localStorage.removeItem(SECTION_GUIDE_NOTES_KEY);
    resetRolePolicyOverrides();
    clearStaffAuditEntries();

    expect(checkSectionAccessForStaff(MANAGER_USER, 'analytics')).toBe(true);

    const parsed = parseAndValidateBackup(serialized);
    applyCrmBackup(parsed.backup, 'replace');

    expect(listSavedViews('preorders').some((v) => v.name === 'VIP предзаказы')).toBe(true);
    expect(
      getResolvedTableColumns('preorders').find((c) => c.id === 'deposit')?.visible,
    ).toBe(false);
    expect(loadSectionGuideNotes().pos).toBe('Всегда выдавать гарантийный талон в WhatsApp');
    expect(checkSectionAccessForStaff(MANAGER_USER, 'analytics')).toBe(false);
    expect(
      getStaffAuditEntries().some((e) => e.summary.includes('Тестовая запись аудита')),
    ).toBe(true);
  });
});
