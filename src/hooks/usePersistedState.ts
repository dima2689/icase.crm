import { safeStorageSetItem } from '../utils/storageQuotaGuard';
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

function safeSerialize(value: unknown): string | null {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === 'string' ? serialized : null;
  } catch {
    return null;
  }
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

/**
 * Безопасно записывает значение в Web Storage ТОЛЬКО при реальном изменении сериализованной строки.
 * Возвращает сериализованную строку (либо null при ошибке сериализации).
 */
export function writePersistedState<T>(
  key: string,
  value: T,
  storageKind: PersistedStorageKind = 'session',
): string | null {
  const serialized = safeSerialize(value);
  if (serialized === null) return null;
  const store = resolveWebStorage(storageKind);
  if (!store || !key) return serialized;
  try {
    if (store.getItem(key) !== serialized) {
      safeStorageSetItem(store, key, serialized);
    }
  } catch {
    safeStorageSetItem(store, key, serialized);
  }
  return serialized;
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
 * - `defaultValue` хранится в ref и НИКОГДА не попадает в массив зависимостей `useEffect` / `useCallback`,
 *   поэтому передача inline `[]` или `{}` никогда не вызывает лишних ререндеров.
 * - Запись в storage и обновление React-состояния выполняются только при реальном изменении сериализованного JSON.
 */
export function usePersistedState<T>(
  key: string,
  defaultValue: T | (() => T),
  options?: UsePersistedStateOptions,
): [T, Dispatch<SetStateAction<T>>] {
  const storageKind: PersistedStorageKind = options?.storage ?? 'session';
  const defaultValueRef = useRef(defaultValue);
  defaultValueRef.current = defaultValue;

  const lastSerializedRef = useRef<string | null>(null);

  const [state, setInternalState] = useState<T>(() => {
    const initial = readPersistedState(key, defaultValue, storageKind);
    lastSerializedRef.current = safeSerialize(initial);
    return initial;
  });

  const prevKeyRef = useRef<string>(key);
  const prevKindRef = useRef<PersistedStorageKind>(storageKind);

  useEffect(() => {
    if (prevKeyRef.current !== key || prevKindRef.current !== storageKind) {
      prevKeyRef.current = key;
      prevKindRef.current = storageKind;
      const next = readPersistedState(key, defaultValueRef.current, storageKind);
      const nextSerialized = safeSerialize(next);
      if (nextSerialized !== lastSerializedRef.current) {
        lastSerializedRef.current = nextSerialized;
        setInternalState(next);
      }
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
      const fallback = resolveDefaultValue(defaultValueRef.current);
      const fallbackSerialized = safeSerialize(fallback);
      if (fallbackSerialized === lastSerializedRef.current) {
        return;
      }
      lastSerializedRef.current = fallbackSerialized;
      setInternalState(fallback);
    };

    const handleCrossTabStorage = (event: StorageEvent) => {
      if (storageKind !== 'local') return;
      if (event.key !== key) return;
      if (event.newValue === lastSerializedRef.current) return;

      if (event.newValue === null) {
        const fallback = resolveDefaultValue(defaultValueRef.current);
        const fallbackSerialized = safeSerialize(fallback);
        if (fallbackSerialized !== lastSerializedRef.current) {
          lastSerializedRef.current = fallbackSerialized;
          setInternalState(fallback);
        }
        return;
      }

      const next = readPersistedState(key, defaultValueRef.current, 'local');
      const nextSerialized = safeSerialize(next);
      if (nextSerialized !== lastSerializedRef.current) {
        lastSerializedRef.current = nextSerialized;
        setInternalState(next);
      }
    };

    window.addEventListener(PERSISTED_CLEAR_EVENT, handleClear);
    if (storageKind === 'local') {
      window.addEventListener('storage', handleCrossTabStorage);
    }
    return () => {
      window.removeEventListener(PERSISTED_CLEAR_EVENT, handleClear);
      if (storageKind === 'local') {
        window.removeEventListener('storage', handleCrossTabStorage);
      }
    };
  }, [key, storageKind]);

  const setState: Dispatch<SetStateAction<T>> = useCallback(
    (action: SetStateAction<T>) => {
      setInternalState((prev) => {
        const nextValue =
          typeof action === 'function' ? (action as (prevState: T) => T)(prev) : action;

        if (Object.is(prev, nextValue)) {
          return prev;
        }

        const nextSerialized = safeSerialize(nextValue);
        if (nextSerialized !== null && nextSerialized === lastSerializedRef.current) {
          const store = resolveWebStorage(storageKind);
          if (store && key) {
            try {
              if (store.getItem(key) !== nextSerialized) {
                store.setItem(key, nextSerialized);
              }
            } catch {
              // ignore quota errors
            }
          }
          return prev;
        }

        lastSerializedRef.current = nextSerialized;
        if (nextSerialized !== null) {
          const store = resolveWebStorage(storageKind);
          if (store && key) {
            try {
              if (store.getItem(key) !== nextSerialized) {
                store.setItem(key, nextSerialized);
              }
            } catch {
              // Безопасно игнорируем QuotaExceededError
            }
          }
        }
        return nextValue;
      });
    },
    [key, storageKind],
  );

  return [state, setState];
}
