import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfile, StockRow, StorePoint } from '../../src/api/types';
import { isDisplayLocation, parseRoute, resolveRoute, routePath } from '../../src/core/navigation/routes';
import { syncUrlWithRoute } from '../../src/hooks/useAppNavigation';
import { createWorkspaceActions } from '../../src/components/workspace/workspaceActions';
import { useWorkspaceHandoffs } from '../../src/components/workspace/useWorkspaceHandoffs';
import { notifications } from '@mantine/notifications';

vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));
const owner = { id: 'alice', role: 'owner', isActive: true } as StaffProfile;
const seller = { ...owner, role: 'seller', pointId: 'shop' } as StaffProfile;

afterEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('Маршруты рабочего места', () => {
  it.each([
    ['/print', '', 'printing'], ['/market', '#/dashboard?item=1', 'summary'],
    ['/tradein', '#unknown', 'tradein-bot'], ['/', '#/prices', 'price-monitor'],
    ['/', '#publish', 'telegram-bot'], ['/STOCK/inventory/', '', 'stock'],
  ])('понимает путь %s и ссылку %s', (pathname, hash, section) => {
    expect(parseRoute({ pathname, hash })?.section).toBe(section);
  });

  it('обрабатывает экран покупателя отдельно и по умолчанию открывает кассу владельца', () => {
    expect(isDisplayLocation({ hash: '#customer-display?terminal=pos', pathname: '/' })).toBe(true);
    expect(isDisplayLocation({ hash: '', pathname: '/customer-display/' })).toBe(true);
    expect(parseRoute({ hash: '#customer-display', pathname: '/' })).toBeNull();
    expect(resolveRoute(owner, null).route.section).toBe('pos');
    expect(resolveRoute({ ...seller, role: 'master' }, null).route.section).toBe('summary');
  });

  it('проверяет доступ к инвентаризации и к разделу до вывода страницы', () => {
    const route = parseRoute({ pathname: '/', hash: '#stock/inventory' });
    expect(routePath(resolveRoute(owner, route).route)).toBe('/stock/inventory');
    expect(resolveRoute(seller, route)).toEqual({
      route: { section: 'pos', stockSubView: 'list' }, denied: 'inventory',
    });
    expect(resolveRoute(seller, { section: 'settings', stockSubView: 'list' }).denied).toBe('section');
  });

  it('при смене раздела удаляет параметры старой карточки и сохраняет независимые параметры', () => {
    window.history.replaceState(null, '', '/?item=old&lang=ru#stock?repair=stale');
    syncUrlWithRoute('shifts', 'list', { push: true, entityParam: { key: 'shift', value: 'R-9' } });
    expect(window.location.search).toBe('?lang=ru&shift=R-9');
    expect(window.location.hash).toBe('#shifts');
    const before = window.history.length;
    syncUrlWithRoute('shifts', 'list', { push: true });
    expect(window.history.length).toBe(before);
  });
});

describe('Связь склада, сервиса и кассы', () => {
  const store = { id: 'shop', cashWh: 'main', isActive: true, phone: '900' } as StorePoint;
  const item = { productId: 'p', unitId: 'u', model: 'QA', serialNo: 'QA-1',
    isSerialized: true, qty: 5, warehouseId: 'main', pointId: 'shop', note: 'Исходная заметка' } as StockRow;

  it('не передаёт товар при отказе в смене точки и не переносит контекст между сотрудниками', () => {
    const { result } = renderHook(() => useWorkspaceHandoffs());
    const navigate = vi.fn();
    const actions = createWorkspaceActions(owner, [store], () => false, navigate, result.current);
    act(() => actions.handleSendStockRowToPos(item, null));
    expect(result.current.pendingPosItem).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    act(() => actions.handleSendStockRowToPos(item, store));
    expect(result.current.pendingPosItem).toMatchObject({ unitId: 'u', maxQty: 1 });
    act(() => actions.handleNavigateToDeadStock());
    expect(result.current.pendingStockAgeFilter).toBe('aging_30');
    act(() => result.current.resetHandoffs());
    expect(result.current.pendingPosItem).toBeNull();
    expect(result.current.pendingStockAgeFilter).toBeNull();
  });

  it('передаёт в ремонт черновик и не подтверждает блокировку складского экземпляра', () => {
    const { result } = renderHook(() => useWorkspaceHandoffs());
    const navigate = vi.fn();
    const actions = createWorkspaceActions(owner, [store], () => true, navigate, result.current);
    act(() => actions.handleSendStockRowToRepair(item, store));
    expect(navigate).toHaveBeenCalledWith('repairs');
    expect(result.current.pendingWarrantyRepair).toMatchObject({ device: 'QA', imei: 'QA-1' });
    expect(item.note).toBe('Исходная заметка');
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Открыта форма ремонта', message: expect.stringContaining('не заблокирован'),
    }));
  });
});
