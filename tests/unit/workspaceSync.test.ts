import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { employeeScope, workstationKey, allowedPoint } from '../../src/core/workspace/identity';
import { changeRoots, queryKeys, setQueryScope } from '../../src/core/workspace/queryKeys';
import { switchOfflineSession, withOfflineQueryFallback } from '../../src/utils/offlineCache';
import { startSupabaseRealtimeSubscription, resolveRealtimeInvalidationKeys } from '../../src/hooks/useSupabaseRealtimeSync';
import { matchesOutboxWorkspace } from '../../src/services/offlineOutbox';
import { mergeConfigValue } from '../../src/services/cloudConfigSync';
import { openPayrollSheet, readMergedSearchString } from '../../src/hooks/useUrlEntityId';
import type { StaffProfile, StorePoint } from '../../src/api/types';

const staff = { id: 'alice', role: 'owner', pointId: null } as StaffProfile;
const store = { id: 'a', cashWh: 'cash-a', isActive: true } as StorePoint;
afterEach(() => {
  setQueryScope('');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Границы рабочего места', () => {
  it('различает сотрудников, терминалы, права, точки и склады', () => {
    const owner = employeeScope(staff, 'one');
    expect(employeeScope(staff, 'two')).not.toBe(owner);
    expect(employeeScope({ ...staff, id: 'bob' }, 'one')).not.toBe(owner);
    expect(employeeScope({ ...staff, deniedAccess: ['cost'] }, 'one')).not.toBe(owner);
    const key = workstationKey(owner, store);
    expect(workstationKey(owner, { ...store, id: 'b' })).not.toBe(key);
    expect(workstationKey(owner, { ...store, cashWh: 'other' })).not.toBe(key);
    expect(allowedPoint('a', [store], null)).toBe(true);
    expect(allowedPoint('a', [store], 'b')).toBe(false);
    expect(allowedPoint('b', [store], null)).toBe(false);
    expect(allowedPoint('a', [{ ...store, isActive: false }], null)).toBe(false);
  });

  it('не отдаёт старому запросу память нового сеанса', async () => {
    const client = new QueryClient();
    switchOfflineSession(client, 'alice');
    const previous = queryKeys.clients();
    client.setQueryData(previous, ['Alice']);
    let finish!: (value: string[]) => void;
    const slow = withOfflineQueryFallback(client, previous, () =>
      new Promise<string[]>(resolve => { finish = resolve; }));
    switchOfflineSession(client, 'bob');
    finish(['old customer']);
    await expect(slow).rejects.toThrow('сеанс изменился');
    expect(queryKeys.clients()).not.toEqual(previous);
    expect(client.getQueryData(previous)).toBeUndefined();
    await expect(withOfflineQueryFallback(client, queryKeys.clients(),
      async () => { throw new Error('Failed to fetch'); })).rejects.toThrow('Failed to fetch');
    switchOfflineSession(client, '');
  });

  it('не переносит операции на другую точку или смену', () => {
    const owner = { employeeId: staff.id, pointId: 'a', shiftId: '1', key: 'a', confirmed: true };
    const args = { p_point: 'a', p_shift: '1' };
    expect(matchesOutboxWorkspace(args, owner)).toBe(true);
    expect(matchesOutboxWorkspace({ ...args, p_shift: '2' }, owner)).toBe(false);
    expect(matchesOutboxWorkspace({ ...args, p_point: 'b' }, owner)).toBe(false);
    expect(matchesOutboxWorkspace(args, { ...owner, confirmed: false })).toBe(false);
  });

  it('после разрыва обновляет пропущенные данные один раз и освобождает подписку', () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    let notify!: (status: string) => void;
    const stop = startSupabaseRealtimeSubscription({
      queryClient: client, debounceMs: 20,
      client: { channel: () => ({ on: () => ({ subscribe: fn => { notify = fn!; } }) }) },
    });
    try {
      notify('SUBSCRIBED');
      vi.advanceTimersByTime(25);
      expect(spy).not.toHaveBeenCalled();
      notify('CHANNEL_ERROR');
      notify('SUBSCRIBED');
      notify('SUBSCRIBED');
      vi.advanceTimersByTime(25);
      const keys = spy.mock.calls.map(([filter]) => filter?.queryKey?.[0]);
      expect(keys).toEqual(expect.arrayContaining(['clients', 'shift', 'stockList', 'repairs', 'preorders']));
      expect(new Set(keys).size).toBe(keys.length);
      expect(resolveRealtimeInvalidationKeys('sales')).toEqual(changeRoots.sale);
      stop();
      spy.mockClear();
      notify('TIMED_OUT');
      notify('SUBSCRIBED');
      vi.advanceTimersByTime(25);
      expect(spy).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it('совмещает независимые изменения и обнаруживает конфликт одного поля', () => {
    expect(mergeConfigValue({ a: true, b: 0 }, { a: false, b: 0 }, { a: true, b: 1 }))
      .toEqual({ a: false, b: 1 });
    expect(() => mergeConfigValue({ a: 10 }, { a: 20 }, { a: 30 })).toThrow('conflicting-setting');
    expect(() => mergeConfigValue([1], [1, 2], [1, 3])).toThrow('conflicting-setting');
    expect(mergeConfigValue({ a: 1 }, { b: 2, a: 1 }, { a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
  });

  it('ведомость открывается по URL без записи устаревшего ключа', () => {
    window.history.replaceState({}, '', '/?client=42#settings');
    openPayrollSheet();
    expect(window.location.hash).toBe('#analytics');
    const params = new URLSearchParams(readMergedSearchString());
    expect(params.get('analyticsTab')).toBe('payroll');
    expect(params.has('client')).toBe(false);
    expect(localStorage.getItem('crm_analytics_active_tab')).toBeNull();
  });
});
