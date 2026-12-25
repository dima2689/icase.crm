import { useEffect } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isOwnerOrAdminUser,
  normalizeStaffRole,
  normalizeUserRole,
  usePermissions,
} from '../../src/auth/permissions';
import { canEditClientDiscount, canManageClient } from '../../src/api/types';
import { filterGrantedUnitPatch, GRANTED_UNIT_UPDATE_COLUMNS } from '../../src/api/stock';
import { usePersistedState } from '../../src/hooks/usePersistedState';
import { useServicesCatalog } from '../../src/features/services/servicesCatalog';
import {
  idbGet,
  isEligibleOfflineQueryKey,
  OFFLINE_PERSIST_DEBOUNCE_MS,
  stripHeavyInlineBase64,
  subscribeOfflineQueryCache,
} from '../../src/utils/offlineCache';

describe('RBAC: normalizeUserRole & usePermissions для Владельца (owner) и Продавца (seller)', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each([
    { label: 'owner (lowercase)', input: { id: 'u1', role: 'owner' } },
    { label: 'OWNER (UPPERCASE)', input: { id: 'u2', role: 'OWNER' } },
    { label: 'Владелец (русская локаль с пробелами)', input: { id: 'u3', role: '  Владелец  ' } },
    { label: 'admin', input: { id: 'u4', role: 'admin' } },
    { label: 'administrator', input: { id: 'u5', role: 'Administrator' } },
    { label: 'superadmin', input: { id: 'u6', role: 'superadmin' } },
    { label: 'super_admin', input: { id: 'u7', role: 'SUPER_ADMIN' } },
    { label: 'director', input: { id: 'u8', role: 'Director' } },
    { label: 'manager', input: { id: 'u9', role: 'manager' } },
    { label: 'is_owner: true без строкового role', input: { id: 'u10', role: '', is_owner: true } },
    { label: 'is_admin: true при пустом role', input: { id: 'u11', is_admin: true } },
    { label: 'is_superuser: true', input: { id: 'u12', is_superuser: true } },
    { label: 'roles: ["OWNER"]', input: { id: 'u13', roles: ['OWNER'] } },
    {
      label: 'app_metadata.role = "owner" (гидратация без isActive)',
      input: { id: 'u14', app_metadata: { role: 'owner' } },
    },
  ])(
    'выдаёт полные права администратора/владельца для варианта $label',
    ({ input }) => {
      const normalized = normalizeUserRole(input);
      expect(['owner', 'manager']).toContain(normalized);
      expect(isOwnerOrAdminUser(input)).toBe(true);

      const { result } = renderHook(() => usePermissions(input));
      expect(result.current.isOwnerOrAdmin).toBe(true);
      expect(result.current.isAdmin).toBe(true);
      expect(result.current.canManageStock).toBe(true);
      expect(result.current.canEditStock).toBe(true);
      expect(result.current.canViewCostPrice).toBe(true);
      expect(result.current.canManageSettings).toBe(true);
      expect(result.current.canViewAnalytics).toBe(true);
      expect(result.current.canReceiveStock).toBe(true);
      expect(result.current.canTransferStock).toBe(true);
      expect(result.current.canRefundReceipt).toBe(true);
      expect(canManageClient(input)).toBe(true);
      expect(canEditClientDiscount(input)).toBe(true);
    },
  );

  it.each([
    { label: 'seller', input: { id: 's1', role: 'seller', isActive: true } },
    { label: 'кассир', input: { id: 's2', role: 'Кассир', isActive: true } },
    { label: 'продавец', input: { id: 's3', role: 'продавец', isActive: true } },
  ])('сохраняет жёсткие ограничения для роли $label', ({ input }) => {
    expect(normalizeUserRole(input)).toBe('seller');
    expect(normalizeStaffRole(input.role)).toBe('seller');
    expect(isOwnerOrAdminUser(input)).toBe(false);

    const { result } = renderHook(() => usePermissions(input));
    expect(result.current.isOwnerOrAdmin).toBe(false);
    expect(result.current.isAdmin).toBe(false);
    expect(result.current.role).toBe('seller');
    expect(result.current.canManageStock).toBe(false);
    expect(result.current.canEditStock).toBe(false);
    expect(result.current.canViewCostPrice).toBe(false);
    expect(result.current.canManageSettings).toBe(false);
    expect(result.current.canViewAnalytics).toBe(false);
    expect(result.current.canEditPrintTemplates).toBe(false);
    expect(result.current.canAccessSection('analytics')).toBe(false);
    expect(result.current.canAccessSection('settings')).toBe(false);
    expect(result.current.canAccessSection('price-monitor')).toBe(false);
    expect(result.current.canManageStaff).toBe(false);
  });

  it('блокирует права деактивированного сотрудника (isActive: false / is_active: false), даже если роль owner', () => {
    const deactivated = { id: 'u-off', role: 'owner', is_active: false };
    const { result } = renderHook(() => usePermissions(deactivated));
    expect(result.current.isOwnerOrAdmin).toBe(false);
    expect(result.current.canManageStock).toBe(false);
    expect(result.current.canEditStock).toBe(false);
  });

  it('GRANTED_UNIT_UPDATE_COLUMNS и filterGrantedUnitPatch отсекают запрещённые в PostgreSQL колонки cost и status для public.units', () => {
    expect(GRANTED_UNIT_UPDATE_COLUMNS.has('cost')).toBe(false);
    expect(GRANTED_UNIT_UPDATE_COLUMNS.has('status')).toBe(false);
    expect(GRANTED_UNIT_UPDATE_COLUMNS.has('price')).toBe(true);
    expect(GRANTED_UNIT_UPDATE_COLUMNS.has('attrs')).toBe(true);
    expect(GRANTED_UNIT_UPDATE_COLUMNS.has('imei')).toBe(true);

    const filtered = filterGrantedUnitPatch({
      price: 116990,
      cost: 93500,
      status: 'reserved',
      condition: 'Новый',
      attrs: { cost_override: 93500 },
    });
    expect(filtered).toEqual({
      price: 116990,
      condition: 'Новый',
      attrs: { cost_override: 93500 },
    });
    expect('cost' in filtered).toBe(false);
    expect('status' in filtered).toBe(false);
  });
});

describe('POS Freeze Prevention: usePersistedState, useServicesCatalog & QueryCache persistence', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('usePersistedState с inline-массивом [] и inline-объектом {} не вызывает бесконечный цикл и стабилизируется за <= 2 рендера', () => {
    let arrayRenderCount = 0;
    const arrayHook = renderHook(() => {
      arrayRenderCount += 1;
      const [items, setItems] = usePersistedState<string[]>('crm_inline_array_key', []);
      useEffect(() => {
        setItems([]);
      }, [setItems]);
      return { items, setItems };
    });

    expect(arrayRenderCount).toBeLessThanOrEqual(2);
    expect(arrayHook.result.current.items).toEqual([]);

    // Повторный ререндер родителя с новым литералом [] не вызывает лишних ререндеров или записей в Storage
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    arrayHook.rerender();
    expect(arrayRenderCount).toBeLessThanOrEqual(2);
    expect(setItemSpy).not.toHaveBeenCalled();
    setItemSpy.mockRestore();

    let objectRenderCount = 0;
    const stableSetterRefs: Array<unknown> = [];
    const objectHook = renderHook(() => {
      objectRenderCount += 1;
      const [filters, setFilters] = usePersistedState<{ q: string; tags: string[] }>(
        'crm_inline_obj_key',
        { q: '', tags: [] },
        { storage: 'local' },
      );
      stableSetterRefs.push(setFilters);
      return { filters, setFilters };
    });

    expect(objectRenderCount).toBeLessThanOrEqual(2);

    // Вызов setFilters с идентичным по JSON объектом НЕ триггерит ререндер
    act(() => {
      objectHook.result.current.setFilters({ q: '', tags: [] });
    });
    expect(objectRenderCount).toBeLessThanOrEqual(2);

    // setState сохраняет стабильную ссылку (useCallback) между ререндерами
    act(() => {
      objectHook.result.current.setFilters({ q: 'iphone', tags: ['pro'] });
    });
    expect(stableSetterRefs[0]).toBe(stableSetterRefs[stableSetterRefs.length - 1]);
  });

  it('useServicesCatalog возвращает мемоизированные ссылки activeServices и pinnedServices между ререндерами', () => {
    const { result, rerender } = renderHook(() => useServicesCatalog());
    const firstActive = result.current.activeServices;
    const firstPinned = result.current.pinnedServices;

    rerender();

    expect(result.current.activeServices).toBe(firstActive);
    expect(result.current.pinnedServices).toBe(firstPinned);
  });

  it('QueryCache persistence имеет debounce 4000ms (3-5с), исключает посимвольные поиски customerLookup и вырезает гигантские base64-картинки', async () => {
    expect(OFFLINE_PERSIST_DEBOUNCE_MS).toBeGreaterThanOrEqual(3_000);
    expect(OFFLINE_PERSIST_DEBOUNCE_MS).toBeLessThanOrEqual(5_000);

    expect(isEligibleOfflineQueryKey(['customerLookup', '9991112233'])).toBe(false);
    expect(isEligibleOfflineQueryKey(['preorderCustomerSearch', '999'])).toBe(false);
    expect(isEligibleOfflineQueryKey(['posCatalog', 'loc-main', 'wh-cash', 'with-cost'])).toBe(true);

    const hugeBase64 = 'data:image/jpeg;base64,' + 'B'.repeat(12_000);
    const cleaned = stripHeavyInlineBase64([
      { key: 'p1', name: 'iPhone 16 Pro', imageUrl: hugeBase64, thumb: 'https://cdn/1.webp' },
    ]) as Array<Record<string, unknown>>;
    expect(cleaned[0].imageUrl).toBe('');
    expect(cleaned[0].thumb).toBe('https://cdn/1.webp');

    vi.useFakeTimers();
    const qc = new QueryClient();
    const unsubscribe = subscribeOfflineQueryCache(qc);

    qc.setQueryData(['posCatalog', 'loc-main', 'wh-cash', 'test-debounce'], [
      { key: 'p1', name: 'iPhone 16 Pro', photo: hugeBase64 },
    ]);

    // За первые 2.5 секунды снапшот ещё НЕ записан (debounce 4000ms защищает главный поток POS)
    await vi.advanceTimersByTimeAsync(2_500);
    const earlySnap = await idbGet<{ queries?: Array<{ queryKey: unknown }> }>(
      'tanstack_readonly_snapshot_v1',
    );
    const hasTestKeyEarly = earlySnap?.queries?.some((q) =>
      JSON.stringify(q.queryKey).includes('test-debounce'),
    );
    expect(Boolean(hasTestKeyEarly)).toBe(false);

    // После 4 секунд снапшот сохраняется без base64-блобов
    await vi.advanceTimersByTimeAsync(2_000);
    const finalSnap = await idbGet<{ queries?: Array<{ queryKey: unknown; data: unknown }> }>(
      'tanstack_readonly_snapshot_v1',
    );
    const savedEntry = finalSnap?.queries?.find((q) =>
      JSON.stringify(q.queryKey).includes('test-debounce'),
    );
    expect(savedEntry).toBeDefined();
    expect(JSON.stringify(savedEntry?.data)).not.toContain('data:image/jpeg;base64,');

    unsubscribe();
  });
});
