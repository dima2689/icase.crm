/**
 * Страж непрерывной работы кассового терминала 24/7 без перезагрузки вкладки:
 * 1. Каждые 60 секунд проверяет смену календарного дня (`YYYY-MM-DD`):
 *    - при переходе через полночь `00:00` автоматически инвалидирует запросы текущего дня
 *      (сводка дня, смены, дневная аналитика, чеки);
 *    - если обнаружена незакрытая кассовая смена, открытая в предыдущий календарный день,
 *      формирует заметный баннер: «Наступил новый день — закройте вчерашнюю смену перед началом продаж».
 * 2. При выходе ПК из спящего режима (`visibilitychange` -> `visible` после паузы > 30 минут):
 *    - тихо инвалидирует активные запросы (`queryClient.invalidateQueries({ refetchType: 'active' })`);
 *    - очищает устаревшие неактивные кэши запросов без полного `queryClient.clear()`;
 *    - проверяет сеть и запускает фоновую отправку очереди `offlineOutbox`.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { ShiftRecord } from '../../api/types';
import { flushOutbox } from '../../services/offlineOutbox';
import { getServerNowMs } from '../api/serverClock';

export const DAY_ROLLOVER_CHECK_INTERVAL_MS = 60_000;
export const SLEEP_WAKE_PAUSE_THRESHOLD_MS = 30 * 60 * 1000;
export const STALE_INACTIVE_QUERY_GC_AGE_MS = 45 * 60 * 1000;

export const YESTERDAY_SHIFT_BANNER_TEXT =
  'Наступил новый день — закройте вчерашнюю смену перед началом продаж';

const DAILY_ROLLOVER_QUERY_PREFIXES = new Set([
  'dailySummary',
  'summary',
  'shifts',
  'currentShift',
  'analytics',
  'sales',
  'receipts',
  'dashboard',
]);

/**
 * Форматирует дату в локальный календарный ключ `YYYY-MM-DD` рабочего места кассы.
 */
export function formatLocalCalendarDay(input: Date | number | string): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Проверяет, осталась ли открытой кассовая смена с предыдущего календарного дня.
 */
export function isOpenShiftFromPreviousDay(
  shift: Pick<ShiftRecord, 'status' | 'openedAt'> | null | undefined,
  nowMs: number = getServerNowMs(),
): boolean {
  if (!shift || shift.status !== 'open' || !shift.openedAt) {
    return false;
  }
  const shiftDay = formatLocalCalendarDay(shift.openedAt);
  const todayDay = formatLocalCalendarDay(nowMs);
  if (!shiftDay || !todayDay) return false;
  return shiftDay < todayDay;
}

/**
 * Инвалидирует дневные запросы при переходе через полночь `00:00`.
 */
export async function invalidateMidnightRolloverQueries(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({
    predicate: (query) => {
      const head = String(query.queryKey[0] ?? '');
      return DAILY_ROLLOVER_QUERY_PREFIXES.has(head);
    },
  });
}

/**
 * Мягкая сборка мусора для неактивных (0 подписчиков) и давно не обновлявшихся кэшей TanStack Query
 * после длительного сна ПК (НЕ вызывает `queryClient.clear()`, чтобы не сбрасывать активный экран).
 */
export function pruneStaleInactiveQueryCaches(
  queryClient: QueryClient,
  nowMs: number = Date.now(),
  maxInactiveAgeMs: number = STALE_INACTIVE_QUERY_GC_AGE_MS,
): number {
  const cache = queryClient.getQueryCache();
  const allQueries = cache.getAll();
  let removedCount = 0;

  for (const query of allQueries) {
    if (query.getObserversCount() > 0) continue;
    if (query.state.fetchStatus === 'fetching') continue;
    const lastUpdated = query.state.dataUpdatedAt || 0;
    if (lastUpdated > 0 && nowMs - lastUpdated > maxInactiveAgeMs) {
      cache.remove(query);
      removedCount += 1;
    }
  }

  return removedCount;
}

export interface LongRunningSessionGuardState {
  currentCalendarDay: string;
  isYesterdayShiftOpen: boolean;
  bannerMessage: string | null;
}

export function useLongRunningSessionGuard(params: {
  queryClient: QueryClient;
  currentShift: ShiftRecord | null | undefined;
  enabled?: boolean;
}): LongRunningSessionGuardState {
  const { queryClient, currentShift, enabled = true } = params;

  const [currentCalendarDay, setCurrentCalendarDay] = useState<string>(() =>
    formatLocalCalendarDay(getServerNowMs()),
  );
  const lastCalendarDayRef = useRef<string>(currentCalendarDay);
  const lastActiveTsRef = useRef<number>(Date.now());

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;

    const checkDayRollover = () => {
      const nowServerMs = getServerNowMs();
      const nextDay = formatLocalCalendarDay(nowServerMs);
      if (nextDay && nextDay !== lastCalendarDayRef.current) {
        lastCalendarDayRef.current = nextDay;
        setCurrentCalendarDay(nextDay);
        void invalidateMidnightRolloverQueries(queryClient);
      }
    };

    const handleWakeUpIfPaused = () => {
      const nowLocal = Date.now();
      const pauseDuration = nowLocal - lastActiveTsRef.current;
      lastActiveTsRef.current = nowLocal;

      checkDayRollover();

      if (pauseDuration >= SLEEP_WAKE_PAUSE_THRESHOLD_MS) {
        pruneStaleInactiveQueryCaches(queryClient, nowLocal);
        void queryClient.invalidateQueries({ refetchType: 'active' });
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          void flushOutbox({ silentNotifications: true });
        }
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        lastActiveTsRef.current = Date.now();
        return;
      }
      handleWakeUpIfPaused();
    };

    const intervalId = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        lastActiveTsRef.current = Date.now();
      }
      checkDayRollover();
    }, DAY_ROLLOVER_CHECK_INTERVAL_MS);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    window.addEventListener('focus', handleWakeUpIfPaused);

    return () => {
      window.clearInterval(intervalId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      window.removeEventListener('focus', handleWakeUpIfPaused);
    };
  }, [enabled, queryClient]);

  const isYesterdayShiftOpen = useMemo(() => {
    if (!currentShift || currentShift.status !== 'open' || !currentShift.openedAt) {
      return false;
    }
    const shiftOpenedDay = formatLocalCalendarDay(currentShift.openedAt);
    return Boolean(shiftOpenedDay && currentCalendarDay && shiftOpenedDay < currentCalendarDay);
  }, [currentShift, currentCalendarDay]);

  return {
    currentCalendarDay,
    isYesterdayShiftOpen,
    bannerMessage: isYesterdayShiftOpen ? YESTERDAY_SHIFT_BANNER_TEXT : null,
  };
}
