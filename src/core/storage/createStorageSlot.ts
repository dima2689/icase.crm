import { z, type ZodType, type ZodTypeDef } from 'zod';
import { safeStorageSetItem } from '../../utils/storageQuotaGuard';
import { getCurrentTabInstanceId } from '../../utils/tabSyncChannel';

export type StorageBackendKind = 'local' | 'session';

export interface StorageSlotConfig<T> {
  key: string;
  schema: ZodType<T, ZodTypeDef, unknown>;
  fallback: T | (() => T);
  /**
   * Номер версии схемы хранения.
   * Если задан (`version >= 1`), данные сохраняются в конверте `{ __v: version, data: T }`
   * с автоматической миграцией `migrate(oldData, oldVersion)` или безопасным сбросом к `fallback`.
   * Если не задан, данные хранятся как прямой JSON с валидацией `schema.safeParse`.
   */
  version?: number;
  storage?: StorageBackendKind;
  migrate?: (oldData: unknown, oldVersion: number) => T;
}

export interface StorageSlotUpdateMeta {
  isExternalUpdate: boolean;
  senderTabId: string;
}

export type StorageSlotListener<T> = (nextValue: T, meta: StorageSlotUpdateMeta) => void;

export interface StorageSlot<T> {
  readonly key: string;
  readonly version: number | undefined;
  readonly storageKind: StorageBackendKind;
  read: () => T;
  write: (nextValue: T) => boolean;
  clear: () => void;
  get: () => T;
  set: (nextValue: T) => boolean;
  remove: () => void;
  getLastSerialized: () => string | null;
  subscribe: (listener: StorageSlotListener<T>) => () => void;
}

interface VersionedEnvelope {
  __v: number;
  data: unknown;
}

interface CrossTabSlotBroadcast {
  key: string;
  serialized: string | null;
  senderTabId: string;
}

const SLOT_SYNC_CHANNEL_NAME = 'crm_storage_slot_sync_v1';
const PERSISTED_CLEAR_EVENT = 'crm:persisted-state-clear';

let sharedSlotChannel: BroadcastChannel | null = null;
const channelSubscribersByKey = new Map<string, Set<(msg: CrossTabSlotBroadcast) => void>>();

function ensureSlotBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (sharedSlotChannel) return sharedSlotChannel;

  try {
    const ch = new BroadcastChannel(SLOT_SYNC_CHANNEL_NAME);
    ch.onmessage = (event: MessageEvent<unknown>) => {
      const payload = event.data as Partial<CrossTabSlotBroadcast> | null;
      if (!payload || typeof payload !== 'object' || typeof payload.key !== 'string') return;
      if (!payload.senderTabId || payload.senderTabId === getCurrentTabInstanceId()) return;

      const keySubs = channelSubscribersByKey.get(payload.key);
      if (!keySubs || keySubs.size === 0) return;
      const msg: CrossTabSlotBroadcast = {
        key: payload.key,
        serialized: typeof payload.serialized === 'string' ? payload.serialized : null,
        senderTabId: payload.senderTabId,
      };
      for (const cb of Array.from(keySubs)) {
        try {
          cb(msg);
        } catch {
          // isolate subscriber failures
        }
      }
    };
    sharedSlotChannel = ch;
    return ch;
  } catch {
    return null;
  }
}

function subscribeCrossTabBroadcast(
  key: string,
  cb: (msg: CrossTabSlotBroadcast) => void,
): () => void {
  ensureSlotBroadcastChannel();
  let set = channelSubscribersByKey.get(key);
  if (!set) {
    set = new Set();
    channelSubscribersByKey.set(key, set);
  }
  set.add(cb);
  return () => {
    const current = channelSubscribersByKey.get(key);
    if (!current) return;
    current.delete(cb);
    if (current.size === 0) {
      channelSubscribersByKey.delete(key);
    }
    if (channelSubscribersByKey.size === 0 && sharedSlotChannel) {
      try {
        sharedSlotChannel.close();
      } catch {
        // ignore
      }
      sharedSlotChannel = null;
    }
  };
}

function resolveStorage(kind: StorageBackendKind): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function resolveFallbackValue<T>(fallback: T | (() => T)): T {
  return typeof fallback === 'function' ? (fallback as () => T)() : fallback;
}

function safeJsonStringify(value: unknown): string | null {
  try {
    const str = JSON.stringify(value);
    return typeof str === 'string' ? str : null;
  } catch {
    return null;
  }
}

function isVersionedEnvelope(parsed: unknown): parsed is VersionedEnvelope {
  return Boolean(
    parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      '__v' in (parsed as Record<string, unknown>) &&
      typeof (parsed as Record<string, unknown>).__v === 'number' &&
      'data' in (parsed as Record<string, unknown>),
  );
}

/**
 * Автоматически строит runtime-схему `zod` по образцу `defaultValue` для обратной совместимости
 * с произвольными вызовами `usePersistedState(key, defaultValue)`.
 */
export function buildRuntimeShapeSchema<T>(sample: T): ZodType<T> {
  if (sample === null || sample === undefined) {
    return z.unknown() as ZodType<T>;
  }
  if (Array.isArray(sample)) {
    return z.array(z.unknown()) as unknown as ZodType<T>;
  }
  const kind = typeof sample;
  if (kind === 'string') {
    return z.string() as unknown as ZodType<T>;
  }
  if (kind === 'boolean') {
    return z.boolean() as unknown as ZodType<T>;
  }
  if (kind === 'number') {
    return z.number().finite() as unknown as ZodType<T>;
  }
  if (kind === 'object') {
    return z
      .unknown()
      .refine(
        (val) => val !== null && typeof val === 'object' && !Array.isArray(val),
        'Expected plain object',
      ) as ZodType<T>;
  }
  return z.unknown() as ZodType<T>;
}

/**
 * Единая версионированная фабрика безопасного хранения данных в `localStorage` / `sessionStorage`.
 * - Чтение: `try/catch` + проверка `version` + `schema.safeParse()`; при устаревшей версии вызывает `migrate(oldData, oldVersion)`
 *   либо безопасно возвращает `fallback` и перезаписывает чистый стейт (самоисцеление без падения UI).
 * - Запись: сравнение сериализованной строки (`lastSerialized`) с фактическим значением в `Storage` для нуля лишних записей + защита от `QuotaExceededError`.
 * - Межвкладочная синхронизация: уникальный `TAB_ID` + флаг `isExternalUpdate` без обратной записи (ноль пинг-понг циклов).
 */
export function createStorageSlot<T>(config: StorageSlotConfig<T>): StorageSlot<T> {
  const { key, schema, fallback, version, migrate } = config;
  const storageKind: StorageBackendKind = config.storage ?? 'local';
  const myTabId = getCurrentTabInstanceId();

  let lastSerialized: string | null = null;
  let isExternalUpdateActive = false;
  const listeners = new Set<StorageSlotListener<T>>();

  const buildPayloadToSerialize = (val: T): unknown =>
    version !== undefined ? { __v: version, data: val } : val;

  const healStorage = (store: Storage | null, cleanValue: T): void => {
    if (!store || !key || isExternalUpdateActive) return;
    const serialized = safeJsonStringify(buildPayloadToSerialize(cleanValue));
    if (serialized === null) return;
    let currentStored: string | null = null;
    try {
      currentStored = store.getItem(key);
    } catch {
      currentStored = null;
    }
    if (serialized === lastSerialized && currentStored === serialized) return;
    lastSerialized = serialized;
    safeStorageSetItem(store, key, serialized);
  };

  const decodeAndValidateRaw = (
    raw: string | null,
    storeForHeal: Storage | null,
  ): { value: T; healed: boolean } => {
    const fallbackVal = resolveFallbackValue(fallback);
    if (raw === null) {
      return { value: fallbackVal, healed: false };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      healStorage(storeForHeal, fallbackVal);
      return { value: fallbackVal, healed: true };
    }

    if (version !== undefined) {
      if (isVersionedEnvelope(parsed)) {
        if (parsed.__v === version) {
          const checked = schema.safeParse(parsed.data);
          if (checked.success) {
            return { value: checked.data, healed: false };
          }
          if (migrate) {
            try {
              const migrated = migrate(parsed.data, parsed.__v);
              const rechecked = schema.safeParse(migrated);
              if (rechecked.success) {
                healStorage(storeForHeal, rechecked.data);
                return { value: rechecked.data, healed: true };
              }
            } catch {
              // fall through to safe fallback
            }
          }
          healStorage(storeForHeal, fallbackVal);
          return { value: fallbackVal, healed: true };
        }

        // Несовпадение версии схемы -> запускаем миграцию или сбрасываем к fallback
        if (migrate) {
          try {
            const migrated = migrate(parsed.data, parsed.__v);
            const checked = schema.safeParse(migrated);
            if (checked.success) {
              healStorage(storeForHeal, checked.data);
              return { value: checked.data, healed: true };
            }
          } catch {
            // fall through to safe fallback
          }
        }
        healStorage(storeForHeal, fallbackVal);
        return { value: fallbackVal, healed: true };
      }

      // Данные старого формата без конверта `__v` (oldVersion = 0)
      if (migrate) {
        try {
          const migrated = migrate(parsed, 0);
          const checked = schema.safeParse(migrated);
          if (checked.success) {
            healStorage(storeForHeal, checked.data);
            return { value: checked.data, healed: true };
          }
        } catch {
          // fall through to direct parse or fallback
        }
      }
      const directChecked = schema.safeParse(parsed);
      const resolved = directChecked.success ? directChecked.data : fallbackVal;
      healStorage(storeForHeal, resolved);
      return { value: resolved, healed: true };
    }

    // Неверсионированный режим (прямой JSON + валидация схемы)
    const checked = schema.safeParse(parsed);
    if (checked.success) {
      return { value: checked.data, healed: false };
    }
    healStorage(storeForHeal, fallbackVal);
    return { value: fallbackVal, healed: true };
  };

  const read = (): T => {
    const store = resolveStorage(storageKind);
    if (!store || !key) {
      return resolveFallbackValue(fallback);
    }
    try {
      const raw = store.getItem(key);
      const { value, healed } = decodeAndValidateRaw(raw, store);
      if (!healed) {
        lastSerialized = raw ?? safeJsonStringify(buildPayloadToSerialize(value));
      }
      return value;
    } catch {
      return resolveFallbackValue(fallback);
    }
  };

  const write = (nextValue: T): boolean => {
    if (isExternalUpdateActive) {
      return false;
    }
    const checked = schema.safeParse(nextValue);
    const validValue = checked.success ? checked.data : resolveFallbackValue(fallback);
    const serialized = safeJsonStringify(buildPayloadToSerialize(validValue));
    if (serialized === null) return false;

    const store = resolveStorage(storageKind);
    if (!store || !key) return false;

    let currentStored: string | null = null;
    try {
      currentStored = store.getItem(key);
    } catch {
      currentStored = null;
    }
    if (serialized === lastSerialized && currentStored === serialized) {
      return false;
    }

    lastSerialized = serialized;

    const ok = safeStorageSetItem(store, key, serialized);

    if (ok && storageKind === 'local') {
      const ch = ensureSlotBroadcastChannel();
      try {
        ch?.postMessage({
          key,
          serialized,
          senderTabId: myTabId,
        } satisfies CrossTabSlotBroadcast);
      } catch {
        sharedSlotChannel = null;
      }
    }
    return ok;
  };

  const clear = (): void => {
    lastSerialized = null;
    const store = resolveStorage(storageKind);
    try {
      store?.removeItem(key);
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent(PERSISTED_CLEAR_EVENT, {
            detail: { key, storage: storageKind },
          }),
        );
      } catch {
        // ignore
      }
    }
  };

  const notifyExternal = (rawIncoming: string | null, senderTabId: string) => {
    if (senderTabId === myTabId) return;
    if (rawIncoming !== null && rawIncoming === lastSerialized) return;

    isExternalUpdateActive = true;
    try {
      const { value } = decodeAndValidateRaw(rawIncoming, null);
      const nextSerialized = safeJsonStringify(buildPayloadToSerialize(value));
      if (nextSerialized === lastSerialized && rawIncoming !== null) {
        return;
      }
      lastSerialized = rawIncoming ?? nextSerialized;
      for (const listener of Array.from(listeners)) {
        listener(value, { isExternalUpdate: true, senderTabId });
      }
    } finally {
      isExternalUpdateActive = false;
    }
  };

  const subscribe = (listener: StorageSlotListener<T>): (() => void) => {
    listeners.add(listener);

    let unsubBroadcast: (() => void) | null = null;
    const handleStorageEvent = (event: StorageEvent) => {
      if (storageKind !== 'local') return;
      if (event.key !== key) return;
      notifyExternal(event.newValue, 'external_storage_event');
    };

    const handleClearEvent = (event: Event) => {
      const detail = (
        event as CustomEvent<{ key?: string; storage?: StorageBackendKind | 'both' }>
      ).detail;
      if (!detail || detail.key !== key) return;
      if (detail.storage && detail.storage !== 'both' && detail.storage !== storageKind) {
        return;
      }
      notifyExternal(null, 'clear_event');
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(PERSISTED_CLEAR_EVENT, handleClearEvent);
      if (storageKind === 'local') {
        window.addEventListener('storage', handleStorageEvent);
        unsubBroadcast = subscribeCrossTabBroadcast(key, (msg) => {
          notifyExternal(msg.serialized, msg.senderTabId);
        });
      }
    }

    return () => {
      listeners.delete(listener);
      if (typeof window !== 'undefined') {
        window.removeEventListener(PERSISTED_CLEAR_EVENT, handleClearEvent);
        if (storageKind === 'local') {
          window.removeEventListener('storage', handleStorageEvent);
        }
      }
      unsubBroadcast?.();
    };
  };

  return {
    key,
    version,
    storageKind,
    read,
    write,
    clear,
    get: read,
    set: write,
    remove: clear,
    getLastSerialized: () => lastSerialized,
    subscribe,
  };
}
