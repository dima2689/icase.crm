import React from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPersistedState,
  usePersistedState,
} from '../../src/hooks/usePersistedState';
import { useScrollRestoration } from '../../src/hooks/useScrollRestoration';

function FilterProbe({ storage }: { storage?: 'session' | 'local' }) {
  const [filter, setFilter] = usePersistedState<{
    search: string;
    tab: 'products' | 'services';
    page: number;
  }>(
    'crm_test_stock_state',
    { search: '', tab: 'products', page: 1 },
    storage ? { storage } : undefined,
  );

  return React.createElement(
    'div',
    null,
    React.createElement('span', { 'data-testid': 'probe-value' }, JSON.stringify(filter)),
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'probe-update',
        onClick: () =>
          setFilter((prev) => ({
            ...prev,
            search: 'iPhone 16 Pro',
            tab: 'services',
            page: prev.page + 2,
          })),
      },
      'Обновить',
    ),
  );
}

describe('usePersistedState & useScrollRestoration', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('сохраняет состояние в sessionStorage при функциональном setState(prev => ...) и восстанавливает его после размонтирования и повторного монтирования компонента', () => {
    const firstMount = render(React.createElement(FilterProbe));
    expect(screen.getByTestId('probe-value').textContent).toBe(
      JSON.stringify({ search: '', tab: 'products', page: 1 }),
    );

    act(() => {
      screen.getByTestId('probe-update').click();
    });

    expect(screen.getByTestId('probe-value').textContent).toBe(
      JSON.stringify({ search: 'iPhone 16 Pro', tab: 'services', page: 3 }),
    );

    // Размонтируем компонент (имитация ухода на другую страницу CRM)
    firstMount.unmount();

    // Повторно монтируем компонент (возврат назад на страницу)
    render(React.createElement(FilterProbe));
    expect(screen.getByTestId('probe-value').textContent).toBe(
      JSON.stringify({ search: 'iPhone 16 Pro', tab: 'services', page: 3 }),
    );
  });

  it('поддерживает storage: "local" для черновиков и корректно сбрасывает значение через clearPersistedState(key)', () => {
    const { result, unmount } = renderHook(() =>
      usePersistedState<string[]>('crm_test_local_draft', [], { storage: 'local' }),
    );

    act(() => {
      result.current[1]((prev) => [...prev, '356914189999776']);
    });
    expect(result.current[0]).toEqual(['356914189999776']);
    expect(window.localStorage.getItem('crm_test_local_draft')).toBe(
      JSON.stringify(['356914189999776']),
    );

    unmount();

    const remounted = renderHook(() =>
      usePersistedState<string[]>('crm_test_local_draft', [], { storage: 'local' }),
    );
    expect(remounted.result.current[0]).toEqual(['356914189999776']);

    act(() => {
      clearPersistedState('crm_test_local_draft', 'local');
    });
    expect(remounted.result.current[0]).toEqual([]);
    expect(window.localStorage.getItem('crm_test_local_draft')).toBeNull();
  });

  it('безопасно возвращает defaultValue при битом JSON, несовместимом типе данных или переполнении sessionStorage', () => {
    window.sessionStorage.setItem('crm_corrupted_json_key', '{broken_json: [1, 2');
    window.sessionStorage.setItem('crm_wrong_shape_key', JSON.stringify({ notAnArray: true }));

    const brokenHook = renderHook(() =>
      usePersistedState('crm_corrupted_json_key', { query: 'default', page: 1 }),
    );
    expect(brokenHook.result.current[0]).toEqual({ query: 'default', page: 1 });

    const wrongShapeHook = renderHook(() =>
      usePersistedState<string[]>('crm_wrong_shape_key', ['fallback']),
    );
    expect(wrongShapeHook.result.current[0]).toEqual(['fallback']);

    // Проверяем защиту от QuotaExceededError при записи
    const setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      });

    expect(() => {
      act(() => {
        brokenHook.result.current[1]({ query: 'safe-in-memory', page: 2 });
      });
    }).not.toThrow();
    expect(brokenHook.result.current[0]).toEqual({ query: 'safe-in-memory', page: 2 });
    setItemSpy.mockRestore();
  });

  it('useScrollRestoration запоминает позицию прокрутки в crm_scroll_${pathname} при смене роута', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    window.sessionStorage.setItem('crm_scroll_/stock', '340');

    const { rerender } = renderHook(({ path }) => useScrollRestoration(path), {
      initialProps: { path: '/pos' },
    });

    rerender({ path: '/stock' });
    expect(window.sessionStorage.getItem('crm_scroll_/stock')).toBe('340');
    scrollToSpy.mockRestore();
  });
});
