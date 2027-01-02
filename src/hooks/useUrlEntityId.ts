import { useCallback, useMemo, useSyncExternalStore } from 'react';

export const ICASE_URL_CHANGE_EVENT = 'icase:urlchange';

export const ENTITY_QUERY_PARAM_KEYS = [
  'item',
  'repair',
  'preorder',
  'client',
  'shift',
  'analyticsTab',
] as const;

export function openPayrollSheet(): void {
  pushSpaHistoryUrl('/?analyticsTab=payroll#analytics');
  window.dispatchEvent(new PopStateEvent('popstate'));
}

interface SpaHistoryState {
  icaseSpaDepth?: number;
  [key: string]: unknown;
}

function getCurrentSpaDepth(): number {
  if (typeof window === 'undefined') return 0;
  const st = window.history.state as SpaHistoryState | null;
  if (st && typeof st.icaseSpaDepth === 'number' && Number.isFinite(st.icaseSpaDepth)) {
    return st.icaseSpaDepth;
  }
  return 0;
}

export function notifySpaUrlChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(ICASE_URL_CHANGE_EVENT));
}

export function pushSpaHistoryUrl(targetUrl: string): void {
  if (typeof window === 'undefined') return;
  const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (targetUrl === currentFull) return;
  const prevState =
    window.history.state && typeof window.history.state === 'object'
      ? (window.history.state as SpaHistoryState)
      : {};
  const nextDepth = getCurrentSpaDepth() + 1;
  window.history.pushState({ ...prevState, icaseSpaDepth: nextDepth }, '', targetUrl);
  notifySpaUrlChanged();
}

export function replaceSpaHistoryUrl(targetUrl: string): void {
  if (typeof window === 'undefined') return;
  const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (targetUrl === currentFull) return;
  const prevState =
    window.history.state && typeof window.history.state === 'object'
      ? (window.history.state as SpaHistoryState)
      : {};
  const currentDepth = getCurrentSpaDepth();
  window.history.replaceState({ ...prevState, icaseSpaDepth: currentDepth }, '', targetUrl);
  notifySpaUrlChanged();
}

/**
 * Возврат на предыдущий экран внутри SPA через History API (`navigate(-1)`),
 * сохраняющий точный предыдущий URL, query-параметры открытой карточки (?item=ID и др.) и фильтры.
 * Если вкладка была открыта напрямую без предыдущего шага внутри CRM — вызывает fallback.
 */
export function navigateBack(fallback?: () => void): void {
  if (typeof window === 'undefined') {
    fallback?.();
    return;
  }
  if (getCurrentSpaDepth() > 0) {
    window.history.back();
    return;
  }
  fallback?.();
}

export function getCleanHashWithoutQuery(): string {
  if (typeof window === 'undefined') return '';
  const rawHash = window.location.hash || '';
  if (!rawHash) return '';
  const qIdx = rawHash.indexOf('?');
  return qIdx >= 0 ? rawHash.slice(0, qIdx) : rawHash;
}

export function readMergedSearchString(): string {
  if (typeof window === 'undefined') return '';
  const merged = new URLSearchParams(window.location.search || '');
  const rawHash = window.location.hash || '';
  const qIdx = rawHash.indexOf('?');
  if (qIdx >= 0) {
    const hashParams = new URLSearchParams(rawHash.slice(qIdx + 1));
    hashParams.forEach((value, key) => {
      if (!merged.has(key)) {
        merged.set(key, value);
      }
    });
  }
  return merged.toString();
}

function subscribeToLocationChanges(callback: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  window.addEventListener('popstate', callback);
  window.addEventListener('hashchange', callback);
  window.addEventListener(ICASE_URL_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('popstate', callback);
    window.removeEventListener('hashchange', callback);
    window.removeEventListener(ICASE_URL_CHANGE_EVENT, callback);
  };
}

function buildUrlWithSearchParams(params: URLSearchParams): string {
  const pathname = window.location.pathname || '/';
  const searchStr = params.toString();
  const cleanHash = getCleanHashWithoutQuery();
  return `${pathname}${searchStr ? `?${searchStr}` : ''}${cleanHash}`;
}

export type SetSearchParamsUpdater =
  | URLSearchParams
  | ((prev: URLSearchParams) => URLSearchParams);

export function useSearchParams(): readonly [
  URLSearchParams,
  (updater: SetSearchParamsUpdater, options?: { replace?: boolean }) => void,
] {
  const searchSnapshot = useSyncExternalStore(
    subscribeToLocationChanges,
    readMergedSearchString,
    () => '',
  );

  const searchParams = useMemo(
    () => new URLSearchParams(searchSnapshot),
    [searchSnapshot],
  );

  const setSearchParams = useCallback(
    (updater: SetSearchParamsUpdater, options?: { replace?: boolean }) => {
      if (typeof window === 'undefined') return;
      const currentMergedStr = readMergedSearchString();
      const current = new URLSearchParams(currentMergedStr);
      const next =
        typeof updater === 'function'
          ? updater(new URLSearchParams(currentMergedStr))
          : new URLSearchParams(updater.toString());

      const hasHashEmbeddedQuery = (window.location.hash || '').includes('?');
      if (!hasHashEmbeddedQuery && next.toString() === current.toString()) {
        return;
      }

      const targetUrl = buildUrlWithSearchParams(next);
      const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (targetUrl === currentFull) return;

      if (options?.replace) {
        replaceSpaHistoryUrl(targetUrl);
      } else {
        pushSpaHistoryUrl(targetUrl);
      }
    },
    [],
  );

  return [searchParams, setSearchParams] as const;
}

/**
 * Единый хук синхронизации открытых карточек / шторок / модалок редактирования с URL.
 * - `openEntity` и `closeEntity` стабилизированы через `useCallback` и проверяют текущее значение параметра
 *   в URL ДО вызова `setSearchParams` (полный разрыв циклов `URL -> state -> URL`).
 * - Автоочистка/закрытие выполняется строго через `{ replace: true }`, не засоряя стек истории браузера.
 */
export function useUrlEntityId(
  paramName: string,
): readonly [string | null, (id: string) => void, () => void] {
  const [searchParams, setSearchParams] = useSearchParams();

  const rawValue = searchParams.get(paramName);
  const entityId = rawValue && rawValue.trim().length > 0 ? rawValue.trim() : null;

  const openEntity = useCallback(
    (id: string) => {
      const normalized = String(id ?? '').trim();
      if (!normalized) return;
      const liveParams = new URLSearchParams(readMergedSearchString());
      const liveVal = liveParams.get(paramName)?.trim() ?? null;
      if (liveVal === normalized) return;

      setSearchParams(
        (prev) => {
          prev.set(paramName, normalized);
          return prev;
        },
        { replace: false },
      );
    },
    [paramName, setSearchParams],
  );

  const closeEntity = useCallback(() => {
    const liveParams = new URLSearchParams(readMergedSearchString());
    const hasHashParam = (window.location.hash || '').includes(`${paramName}=`);
    if (!liveParams.has(paramName) && !hasHashParam) return;

    setSearchParams(
      (prev) => {
        prev.delete(paramName);
        return prev;
      },
      { replace: true },
    );
  }, [paramName, setSearchParams]);

  return [entityId, openEntity, closeEntity] as const;
}
