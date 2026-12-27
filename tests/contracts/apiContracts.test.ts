import { describe, expect, it } from 'vitest';
import {
  normalizeApiPreorder,
  normalizeApiRepair,
  normalizeApiShift,
  normalizeApiStockRow,
  normalizeApiUser,
} from '../../src/core/api';
import { formatMoney } from '../../src/core/format';
import {
  checkPermissionForStaff,
  checkSectionAccessForStaff,
  evaluatePermissions,
  normalizeUserRole,
} from '../../src/core/rbac';
import preorderGolden from '../fixtures/golden-api/preorder.golden.json';
import repairGolden from '../fixtures/golden-api/repair.golden.json';
import shiftGolden from '../fixtures/golden-api/shift.golden.json';
import staffGolden from '../fixtures/golden-api/staff-profiles.golden.json';
import stockGolden from '../fixtures/golden-api/stock-items.golden.json';

describe('Golden API Contracts — защита маппинга ответов бэкенда и RBAC', () => {
  it('контракт Staff & RBAC: нормализует owner, admin и seller со строгими границами прав и секций', () => {
    const owner = normalizeApiUser(staffGolden.owner);
    expect(owner.role).toBe('owner');
    expect(owner.is_owner).toBe(true);
    // Владелец никогда не блокируется остаточными токенами denied_access
    expect(owner.deniedAccess).toEqual([]);
    const ownerPerms = evaluatePermissions(owner);
    expect(ownerPerms.isOwner).toBe(true);
    expect(ownerPerms.canManageSettings).toBe(true);
    expect(ownerPerms.canManageStaff).toBe(true);
    expect(ownerPerms.canViewCostPrice).toBe(true);
    expect(ownerPerms.canViewAnalytics).toBe(true);

    // Профиль с user_role="admin", is_admin="true" и app_metadata.role="administrator" маппится в полный доступ owner
    expect(normalizeUserRole(staffGolden.admin)).toBe('owner');
    const admin = normalizeApiUser(staffGolden.admin);
    expect(admin.role).toBe('owner');
    expect(admin.phone).toBe('');
    expect(admin.mustChangePassword).toBe(false);
    expect(checkPermissionForStaff(admin, 'canManageSettings')).toBe(true);
    expect(checkPermissionForStaff(admin, 'canViewCostPrice')).toBe(true);

    // Продавец (seller) ограничен своей точкой и не имеет доступа к себестоимости, аналитике, мониторингу и настройкам
    const seller = normalizeApiUser(staffGolden.seller);
    expect(seller.role).toBe('seller');
    expect(seller.pointId).toBe('pt-soyuz');
    expect(seller.phone).toBe('');
    expect(seller.deniedAccess).toEqual([]);
    const sellerPerms = evaluatePermissions(seller);
    expect(sellerPerms.isSeller).toBe(true);
    expect(sellerPerms.isBoundToAssignedPoint).toBe(true);
    expect(sellerPerms.canViewCostPrice).toBe(false);
    expect(sellerPerms.canViewAnalytics).toBe(false);
    expect(sellerPerms.canManageSettings).toBe(false);
    expect(checkSectionAccessForStaff(seller, 'pos')).toBe(true);
    expect(checkSectionAccessForStaff(seller, 'stock')).toBe(true);
    expect(checkSectionAccessForStaff(seller, 'settings')).toBe(false);
    expect(checkSectionAccessForStaff(seller, 'analytics')).toBe(false);
    expect(checkSectionAccessForStaff(seller, 'price-monitor')).toBe(false);
  });

  it('контракт Склада: нормализует Б/У устройство с IMEI и АКБ и новый аксессуар без IMEI со строковыми ценами "27900.00"', () => {
    const usedPhone = normalizeApiStockRow(
      stockGolden.usedIphoneWithImeiAndBattery as Record<string, unknown>,
    );
    expect(usedPhone.rowId).toBe('unit:u-used-15pro-001');
    expect(usedPhone.isSerialized).toBe(true);
    expect(usedPhone.conditionKind).toBe('used');
    expect(usedPhone.imei).toBe('356914180000129');
    expect(usedPhone.imei2).toBe('356914180000137');
    expect(usedPhone.serialNo).toBe('');
    expect(usedPhone.batteryHealth).toBe(88);
    expect(typeof usedPhone.batteryHealth).toBe('number');
    expect(usedPhone.price).toBe(74990);
    expect(usedPhone.oldPrice).toBe(79990);
    expect(usedPhone.cost).toBe(58000);
    expect(usedPhone.qty).toBe(1);
    expect(usedPhone.note).toBe('');
    expect(usedPhone.photos).toEqual([]);
    expect(usedPhone.units).toEqual([]);
    expect(usedPhone.imeis).toEqual([]);

    const accessory = normalizeApiStockRow(
      stockGolden.newAccessoryWithoutImei as Record<string, unknown>,
    );
    expect(accessory.isSerialized).toBe(false);
    expect(accessory.unitId).toBeNull();
    expect(accessory.imei).toBe('');
    expect(accessory.serialNo).toBe('');
    expect(accessory.batteryHealth).toBeNull();
    expect(accessory.price).toBe(27900);
    expect(typeof accessory.price).toBe('number');
    expect(formatMoney(accessory.price)).toBe('27\u00A0900\u00A0₽');
    expect(accessory.oldPrice).toBeNull();
    expect(accessory.cost).toBe(14500);
    expect(accessory.purchasePrice).toBeNull();
    expect(accessory.qty).toBe(6);
    expect(accessory.availableQty).toBe(6);
    expect(accessory.reservedQty).toBe(0);
    expect(accessory.warehouses).toEqual([]);
  });

  it('контракт Смены: приводит строковые суммы кассы и метрик к числам, сохраняя null для незакрытой смены', () => {
    const shift = normalizeApiShift(shiftGolden.openShift as Record<string, unknown>);
    expect(shift.pointId).toBe('pt-soyuz');
    expect(shift.openCash).toBe(5000);
    expect(shift.expectedCash).toBe(32900);
    expect(shift.countedCash).toBeNull();
    expect(shift.diff).toBeNull();
    expect(shift.manualOps).toEqual([]);
    expect(shift.operations).toEqual([]);

    const metrics = shift.metrics as Record<string, unknown>;
    expect(metrics.receiptsCount).toBe(3);
    expect(metrics.revenueTotal).toBe(55800);
    expect(metrics.cashSales).toBe(27900);
    expect(metrics.tradeInTotal).toBe(12000);
    expect(metrics.expectedCashInDrawer).toBe(32900);
  });

  it('контракт Ремонта: приводит строковые цены работ/запчастей к числам и null-массивы к []', () => {
    const repair = normalizeApiRepair(repairGolden.activeRepair as Record<string, unknown>);
    expect(repair.pointId).toBe('pt-soyuz');
    expect(repair.imei).toBe('350069706647923');
    expect(repair.kit).toBe('');
    expect(repair.diagnosis).toBe('');
    expect(repair.estimate).toBe(27900);
    expect(repair.approvedSum).toBe(27900);
    expect(repair.finalPrice).toBeNull();
    expect(repair.paidAmount).toBe(0);
    expect(repair.computedTotal).toBe(27900);
    expect(repair.warrantyDays).toBe(90);
    expect(repair.photos).toEqual([]);
    expect(repair.history).toEqual([]);

    const services = repair.services as Array<Record<string, unknown>>;
    const parts = repair.parts as Array<Record<string, unknown>>;
    expect(services[0]?.price).toBe(5900);
    expect(services[0]?.qty).toBe(1);
    expect(parts[0]?.price).toBe(22000);
    expect(parts[0]?.cost).toBe(16500);
    expect(parts[0]?.qty).toBe(1);
  });

  it('контракт Предзаказа: приводит строковые цены/аванс и автоматически считает остаток к доплате при remaining_amount=null', () => {
    const preorder = normalizeApiPreorder(
      preorderGolden.depositPreorder as Record<string, unknown>,
    );
    expect(preorder.pointId).toBe('pt-soyuz');
    expect(preorder.price).toBe(127900);
    expect(preorder.depositPaid).toBe(27900);
    expect(preorder.remainingAmount).toBe(100000);
    expect(preorder.availableStockQty).toBe(2);
    expect(preorder.availableUnits).toEqual([]);
    expect(preorder.note).toBe('');
  });
});
