import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { ZodType } from 'zod';
import {
  buildRuntimeShapeSchema,
  createStorageSlot,
  type StorageBackendKind,
} from '../core/storage/createStorageSlot';

export type PersistedStorageKind = StorageBackendKind;

export interface UsePersistedStateOptions<T = unknown> {
  storage?: PersistedStorageKind;
  version?: number;
  schema?: ZodType<T>;
  migrate?: (oldData: unknown, oldVersion: number) => T;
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

export function readPersistedState<T>(
  key: string,
  defaultValue: T | (() => T),
  storageKind: PersistedStorageKind = 'session',
): T {
  const fallback = resolveDefaultValue(defaultValue);
  const slot = createStorageSlot<T>({
    key,
    storage: storageKind,
    schema: buildRuntimeShapeSchema(fallback),
    fallback: () => fallback,
  });
  return slot.read();
}

export function writePersistedState<T>(
  key: string,
  value: T,
  storageKind: PersistedStorageKind = 'session',
): string | null {
  const slot = createStorageSlot<T>({
    key,
    storage: storageKind,
    schema: buildRuntimeShapeSchema(value),
    fallback: () => value,
  });
  slot.write(value);
  return slot.getLastSerialized() ?? safeSerialize(value);
}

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
 * Типизированный хук персистентного состояния на базе `createStorageSlot` (`src/core/storage/`).
 * - `defaultValue` хранится строго в `useRef` и НИКОГДА не участвует в зависимостях `useEffect`/`useMemo`/`useCallback`,
 *   поэтому передача inline `[]` или `{}` никогда не вызывает бесконечный цикл ререндеров.
 * - Поддерживает `zod`-схему, `version` и `migrate` с защитой от `QuotaExceededError` и пинг-понг циклов вкладок.
 */
export function usePersistedState<T>(
  key: string,
  defaultValue: T | (() => T),
  options?: UsePersistedStateOptions<T>,
): [T, Dispatch<SetStateAction<T>>] {
  const storageKind: PersistedStorageKind = options?.storage ?? 'session';
  const slotVersion = options?.version;

  const defaultValueRef = useRef(defaultValue);
  defaultValueRef.current = defaultValue;

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const slot = useMemo(() => {
    const sample = resolveDefaultValue(defaultValueRef.current);
    const activeSchema = optionsRef.current?.schema ?? buildRuntimeShapeSchema(sample);
    return createStorageSlot<T>({
      key,
      storage: storageKind,
      version: slotVersion,
      schema: activeSchema,
      fallback: () => resolveDefaultValue(defaultValueRef.current),
      migrate: (oldData, oldVer) =>
        optionsRef.current?.migrate
          ? optionsRef.current.migrate(oldData, oldVer)
          : resolveDefaultValue(defaultValueRef.current),
    });
  }, [key, storageKind, slotVersion]);

  const lastStateSerializedRef = useRef<string | null>(null);

  const [state, setInternalState] = useState<T>(() => {
    const initial = slot.read();
    lastStateSerializedRef.current = safeSerialize(initial);
    return initial;
  });

  const prevSlotRef = useRef(slot);
  useEffect(() => {
    if (prevSlotRef.current !== slot) {
      prevSlotRef.current = slot;
      const next = slot.read();
      const nextSer = safeSerialize(next);
      if (nextSer !== lastStateSerializedRef.current) {
        lastStateSerializedRef.current = nextSer;
        setInternalState(next);
      }
    }
  }, [slot]);

  useEffect(() => {
    return slot.subscribe((incomingValue, meta) => {
      if (!meta.isExternalUpdate) return;
      const incomingSer = safeSerialize(incomingValue);
      if (incomingSer === lastStateSerializedRef.current) return;
      lastStateSerializedRef.current = incomingSer;
      setInternalState(incomingValue);
    });
  }, [slot]);

  const setState: Dispatch<SetStateAction<T>> = useCallback(
    (action: SetStateAction<T>) => {
      setInternalState((prev) => {
        const nextValue =
          typeof action === 'function' ? (action as (prevState: T) => T)(prev) : action;

        if (Object.is(prev, nextValue)) {
          return prev;
        }

        const nextSer = safeSerialize(nextValue);
        if (nextSer !== null && nextSer === lastStateSerializedRef.current) {
          return prev;
        }

        lastStateSerializedRef.current = nextSer;
        slot.write(nextValue);
        return nextValue;
      });
    },
    [slot],
  );

  return [state, setState];
}
