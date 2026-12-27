import { useEffect, useRef } from 'react';
import { safeStorageSetItem } from '../utils/storageQuotaGuard';

export const LAST_ROUTE_STORAGE_KEY = 'crm_temp_last_route_v1';
const ROUTE_SAVE_THROTTLE_MS = 250;

/**
 * Безопасно читает последний посещённый маршрут текущей вкладки из `sessionStorage`.
 */
export function readLastPersistedRoute(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(LAST_ROUTE_STORAGE_KEY);
    return raw && raw.trim().startsWith('/') ? raw.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Пассивно и с throttle (250 мс) фиксирует текущий маршрут раздела в `sessionStorage`
 * без вызова `setState` и без лишних ререндеров дерева приложения.
 */
export function useLastRouteRestoration(routePath: string): void {
  const lastSavedRef = useRef<string>('');

  useEffect(() => {
    if (typeof window === 'undefined' || !routePath) return undefined;
    const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`;
    if (lastSavedRef.current === normalized) return undefined;

    const timerId = window.setTimeout(() => {
      lastSavedRef.current = normalized;
      try {
        if (window.sessionStorage.getItem(LAST_ROUTE_STORAGE_KEY) !== normalized) {
          safeStorageSetItem(window.sessionStorage, LAST_ROUTE_STORAGE_KEY, normalized);
        }
      } catch {
        // ignore storage errors
      }
    }, ROUTE_SAVE_THROTTLE_MS);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [routePath]);
}
