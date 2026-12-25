import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';

export type PersistedStorageKind = 'session' | 'local';

export interface UsePersistedStateOptions {
  storage?: PersistedStorageKind;
}

const PERSISTED_CLEAR_EVENT = 'crm:persisted-state-clear';

function resolveWebStorage(kind: PersistedStorageKind): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function resolveDefaultValue<T>(defaultValue: T | (() => T)): T {
  return typeof defaultValue === 'function'
    ? (defaultValue as () => T)()
    : defaultValue;
}

function isCompatiblePersistedShape<T>(parsed: unknown, fallback: T): parsed is T {
  if (parsed === undefined) return false;
  if (fallback === null || fallback === undefined) return true;

  if (Array.isArray(fallback)) {
    return Array.isArray(parsed);
  }

  const expectedType = typeof fallback;
  if (expectedType === 'string') return typeof parsed === 'string';
  if (expectedType === 'boolean') return typeof parsed === 'boolean';
  if (expectedType === 'number') {
    return typeof parsed === 'number' && Number.isFinite(parsed);
  }
  if (expectedType === 'object') {
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  }
  return true;
}

export function readPersistedState<T>(
  key: string,
  defaultValue: T | (() => T),
  storageKind: PersistedStorageKind = 'session',
): T {
  const fallback = resolveDefaultValue(defaultValue);
  const store = resolveWebStorage(storageKind);
  if (!store || !key) return fallback;

  try {
    const raw = store.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!isCompatiblePersistedShape(parsed, fallback)) {
      return fallback;
    }
    return parsed;
  } catch {
    return fallback;
  }
}

export function writePersistedState<T>(
  key: string,
  value: T,
  storageKind: PersistedStorageKind = 'session',
): void {
  const store = resolveWebStorage(storageKind);
  if (!store || !key) return;
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Безопасно игнорируем QuotaExceededError или ограничения приватного режима
  }
}

/**
 * Ручной сброс сохранённого состояния по ключу (по умолчанию очищает и sessionStorage, и localStorage).
 */
export function clearPersistedState(
  key: string,
  storage: PersistedStorageKind | 'both' = 'both',
): void {
  if (!key) return;
  if (storage === 'session' || storage === 'both') {
    try {
      resolveWebStorage('session')?.removeItem(key);
    } catch {
      // ignore
    }
  }
  if (storage === 'local' || storage === 'both') {
    try {
      resolveWebStorage('local')?.removeItem(key);
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent<{ key: string; storage: PersistedStorageKind | 'both' }>(
          PERSISTED_CLEAR_EVENT,
          { detail: { key, storage } },
        ),
      );
    } catch {
      // ignore
    }
  }
}

/**
 * Универсальный типизированный хук сохранения состояния в sessionStorage (по умолчанию) или localStorage.
 * Полностью совместим с сигнатурой React useState (включая setState(prev => ...)).
 */
export function usePersistedState<T>(
  key: string,
  defaultValue: T | (() => T),
  options?: UsePersistedStateOptions,
): [T, Dispatch<SetStateAction<T>>] {
  const storageKind: PersistedStorageKind = options?.storage ?? 'session';
  const defaultValueRef = useRef(defaultValue);
  defaultValueRef.current = defaultValue;

  const [state, setInternalState] = useState<T>(() =>
    readPersistedState(key, defaultValue, storageKind),
  );

  const prevKeyRef = useRef<string>(key);
  const prevKindRef = useRef<PersistedStorageKind>(storageKind);

  useEffect(() => {
    if (prevKeyRef.current !== key || prevKindRef.current !== storageKind) {
      prevKeyRef.current = key;
      prevKindRef.current = storageKind;
      setInternalState(readPersistedState(key, defaultValueRef.current, storageKind));
    }
  }, [key, storageKind]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleClear = (event: Event) => {
      const detail = (
        event as CustomEvent<{ key?: string; storage?: PersistedStorageKind | 'both' }>
      ).detail;
      if (!detail || detail.key !== key) return;
      if (detail.storage && detail.storage !== 'both' && detail.storage !== storageKind) {
        return;
      }
      setInternalState(resolveDefaultValue(defaultValueRef.current));
    };

    window.addEventListener(PERSISTED_CLEAR_EVENT, handleClear);
    return () => window.removeEventListener(PERSISTED_CLEAR_EVENT, handleClear);
  }, [key, storageKind]);

  const setState: Dispatch<SetStateAction<T>> = useCallback(
    (action: SetStateAction<T>) => {
      setInternalState((prev) => {
        const nextValue =
          typeof action === 'function' ? (action as (prevState: T) => T)(prev) : action;
        writePersistedState(key, nextValue, storageKind);
        return nextValue;
      });
    },
    [key, storageKind],
  );

  return [state, setState];
}
