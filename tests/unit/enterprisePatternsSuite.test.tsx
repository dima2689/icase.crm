import { beforeEach, describe, expect, it } from 'vitest';
import type { StaffProfile } from '../../src/api/types';
import {
  checkPermissionForStaff,
  checkSectionAccessForStaff,
  resetRolePolicyOverrides,
  ROLE_POLICIES_STORAGE_KEY,
  setRolePermissionPolicy,
  setRoleSectionPolicy,
} from '../../src/auth/permissions';
import {
  addCustomSavedView,
  applyTableColumnsLayout,
  deleteCustomSavedView,
  getResolvedTableColumns,
  isSavedViewMatchingFilters,
  listSavedViews,
  moveTableColumnOrder,
  resetTableColumnsLayout,
  SAVED_VIEWS_STORAGE_KEY,
  TABLE_COLUMNS_STORAGE_KEY,
  toggleTableColumnVisibility,
} from '../../src/core/config';
import {
  clearStaffAuditEntries,
  getStaffAuditEntries,
  mergeStaffAuditEntries,
  recordStaffAudit,
  STAFF_AUDIT_LOG_STORAGE_KEY,
} from '../../src/core/telemetry';

const OWNER_USER: StaffProfile = {
  id: 'u-owner',
  email: 'owner@icase.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: null,
  phone: '+79990000001',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const SELLER_USER: StaffProfile = {
  id: 'u-seller',
  email: 'seller@icase.ru',
  fullName: 'Анна Кассир',
  role: 'seller',
  pointId: 'pt-1',
  phone: '+79990000002',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

describe('4 архитектурных паттерна: Twenty Saved Views, Directus RBAC Matrix, NocoBase Columns, Refine Audit Log', () => {
  beforeEach(() => {
    window.localStorage.removeItem(SAVED_VIEWS_STORAGE_KEY);
    window.localStorage.removeItem(ROLE_POLICIES_STORAGE_KEY);
    window.localStorage.removeItem(TABLE_COLUMNS_STORAGE_KEY);
    window.localStorage.removeItem(STAFF_AUDIT_LOG_STORAGE_KEY);
    resetRolePolicyOverrides();
    clearStaffAuditEntries();
  });

  it('1. Twenty CRM — Saved Views: сохраняет, сопоставляет и удаляет пользовательские виды Склада и Ремонтов', () => {
    const initialStockViews = listSavedViews('stock');
    expect(initialStockViews.some((v) => v.isBuiltin && v.name === 'Б/У техника')).toBe(true);

    const created = addCustomSavedView('stock', 'iPhone 16 Pro Б/У', {
      search: 'iPhone 16 Pro',
      conditionFilter: 'used',
      statusFilter: 'in_stock',
    });
    expect(created).not.toBeNull();

    const updatedViews = listSavedViews('stock');
    const found = updatedViews.find((v) => v.name === 'iPhone 16 Pro Б/У');
    expect(found).toBeDefined();
    expect(
      isSavedViewMatchingFilters(found!, {
        search: 'iPhone 16 Pro',
        conditionFilter: 'used',
        statusFilter: 'in_stock',
        categoryFilter: 'all',
      }),
    ).toBe(true);
    expect(
      isSavedViewMatchingFilters(found!, {
        search: 'Samsung',
        conditionFilter: 'used',
        statusFilter: 'in_stock',
      }),
    ).toBe(false);

    deleteCustomSavedView('stock', found!.id);
    expect(listSavedViews('stock').some((v) => v.name === 'iPhone 16 Pro Б/У')).toBe(false);

    // Предзаказы: встроенные и пользовательские сохранённые виды
    const preorderViews = listSavedViews('preorders');
    expect(preorderViews.some((v) => v.isBuiltin && v.name === 'Готовы к выдаче')).toBe(true);
    const createdPreorderView = addCustomSavedView('preorders', 'iPhone 17 в пути', {
      searchQuery: 'iPhone 17',
      activeTab: 'waiting',
    });
    expect(createdPreorderView).not.toBeNull();
    expect(listSavedViews('preorders').some((v) => v.name === 'iPhone 17 в пути')).toBe(true);
    deleteCustomSavedView('preorders', createdPreorderView!.id);
    expect(listSavedViews('preorders').some((v) => v.name === 'iPhone 17 в пути')).toBe(false);
  });

  it('2. Directus — RBAC Policy Matrix: динамически переключает права ролей без кода и защищает Владельца от самоблокировки', () => {
    // По умолчанию продавец НЕ может списывать товар и НЕ видит раздел Смены для всех? (shifts по умолчанию true, writeOff false)
    expect(checkPermissionForStaff(SELLER_USER, 'canWriteOffStock')).toBe(false);
    expect(checkSectionAccessForStaff(SELLER_USER, 'preorders')).toBe(true);

    // Владелец включает продавцу списание и закрывает раздел Предзаказы через матрицу без правок кода
    setRolePermissionPolicy('seller', 'canWriteOffStock', true);
    setRoleSectionPolicy('seller', 'preorders', false);

    expect(checkPermissionForStaff(SELLER_USER, 'canWriteOffStock')).toBe(true);
    expect(checkSectionAccessForStaff(SELLER_USER, 'preorders')).toBe(false);

    // Владелец ВСЕГДА имеет полный доступ даже при повреждённом localStorage
    window.localStorage.setItem(
      ROLE_POLICIES_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        data: {
          permissions: { owner: { canManageSettings: false }, seller: { canWriteOffStock: true } },
          sections: { owner: { settings: false } },
        },
      }),
    );
    expect(checkPermissionForStaff(OWNER_USER, 'canManageSettings')).toBe(true);
    expect(checkSectionAccessForStaff(OWNER_USER, 'settings')).toBe(true);

    // Сброс возвращает заводские права
    resetRolePolicyOverrides();
    expect(checkPermissionForStaff(SELLER_USER, 'canWriteOffStock')).toBe(false);
    expect(checkSectionAccessForStaff(SELLER_USER, 'preorders')).toBe(true);
  });

  it('3. NocoBase — Table Columns Designer: скрывает, меняет порядок колонок и защищает обязательные колонки', () => {
    // Попытка скрыть закреплённую колонку model или actions игнорируется
    toggleTableColumnVisibility('repairs', 'num', false);
    toggleTableColumnVisibility('repairs', 'actions', false);
    // Обычная колонка masterName скрывается
    toggleTableColumnVisibility('repairs', 'masterName', false);
    // Поднимаем колонку status выше problem
    moveTableColumnOrder('repairs', 'status', 'up');

    const resolved = getResolvedTableColumns('repairs');
    expect(resolved.find((c) => c.id === 'num')?.visible).toBe(true);
    expect(resolved.find((c) => c.id === 'actions')?.visible).toBe(true);
    expect(resolved.find((c) => c.id === 'masterName')?.visible).toBe(false);
    expect(resolved[resolved.length - 1]?.id).toBe('actions');

    const sampleCols = [
      { id: 'num' },
      { id: 'customerName' },
      { id: 'device' },
      { id: 'problem' },
      { id: 'status' },
      { id: 'computedTotal' },
      { id: 'masterName' },
      { id: 'actions' },
    ];
    const applied = applyTableColumnsLayout(sampleCols, (c) => c.id, resolved);
    expect(applied.some((c) => c.id === 'masterName')).toBe(false);
    expect(applied.findIndex((c) => c.id === 'status')).toBeLessThan(
      applied.findIndex((c) => c.id === 'problem'),
    );

    resetTableColumnsLayout('repairs');
    expect(getResolvedTableColumns('repairs').every((c) => c.visible)).toBe(true);
  });

  it('4. Refine — Staff Audit Log: записывает действия, вырезает секреты/токены и объединяет логи с разных касс', () => {
    const rec = recordStaffAudit({
      actorName: 'Дмитрий',
      actorRole: 'Владелец',
      category: 'reprice',
      summary: 'Массовая переоценка: 12 поз.',
      details: 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secret.sig',
    });

    expect(rec.summary).toBe('Массовая переоценка: 12 поз.');
    expect(rec.details).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');

    mergeStaffAuditEntries([
      {
        id: 'remote_aud_1',
        timestamp: '2027-01-01T10:00:00.000Z',
        actorName: 'Касса №2',
        actorRole: 'Управляющий',
        category: 'service_catalog',
        summary: 'Добавлена услуга «Чистка сеточек»',
      },
    ]);

    const all = getStaffAuditEntries();
    expect(all).toHaveLength(2);
    expect(all.some((e) => e.id === 'remote_aud_1')).toBe(true);
  });
});
