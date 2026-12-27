/**
 * Защита от двойного проведения критических розничных операций (продажа POS, приёмка склада,
 * инкассация/расход кассы, выкуп Trade-In, воспроизведение offlineOutbox) при моргании сети:
 * 1. Стабильный `operationId` (`crypto.randomUUID()`) привязывается к жизненному циклу формы/корзины
 *    и обновляется ТОЛЬКО после успешного завершения и очистки формы.
 * 2. Автоматически прокидывает HTTP-заголовок `X-Idempotency-Key: <operationId>` через `withScopedIdempotencyKey`.
 * 3. Хранит локальный персистентный реестр последних 200 успешно завершённых `operationId`,
 *    блокируя повторное выполнение уже проведённой операции при повторном клике после таймаута
 *    или при реплее очереди `offlineOutbox`.
 */

import { z } from 'zod';
import { generateUuid } from '../../utils/format';
import { createStorageSlot } from '../storage/createStorageSlot';
import { withScopedIdempotencyKey } from './serverClock';

export const COMPLETED_OPERATIONS_STORAGE_KEY = 'crm_completed_operations_v1';
export const MAX_COMPLETED_OPERATIONS = 200;

const CompletedOperationEntrySchema = z.object({
  id: z.string().min(1),
  kind: z.string(),
  completedAt: z.string(),
});

export type CompletedOperationEntry = z.infer<typeof CompletedOperationEntrySchema>;

const CompletedOperationsListSchema = z.array(CompletedOperationEntrySchema);

const completedOpsSlot = createStorageSlot<CompletedOperationEntry[]>({
  key: COMPLETED_OPERATIONS_STORAGE_KEY,
  version: 1,
  schema: CompletedOperationsListSchema,
  fallback: [],
  migrate: (oldData) => {
    if (!Array.isArray(oldData)) return [];
    return oldData
      .filter(
        (item): item is CompletedOperationEntry =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as { id?: unknown }).id === 'string',
          ),
      )
      .slice(-MAX_COMPLETED_OPERATIONS);
  },
});

const inFlightByOperationId = new Map<string, Promise<unknown>>();
const sessionResultsByOperationId = new Map<string, unknown>();

export class DuplicateOperationError extends Error {
  readonly code = 'DUPLICATE_OPERATION' as const;
  readonly operationId: string;

  constructor(operationId: string) {
    super('Операция уже была проведена — повторное списание заблокировано защитой идемпотентности');
    this.name = 'DuplicateOperationError';
    this.operationId = operationId;
  }
}

export function isDuplicateOperationError(error: unknown): error is DuplicateOperationError {
  return (
    error instanceof DuplicateOperationError ||
    Boolean(
      error &&
        typeof error === 'object' &&
        (error as { code?: unknown }).code === 'DUPLICATE_OPERATION',
    )
  );
}

/**
 * Генерирует криптостойкий `operationId` (`crypto.randomUUID()` с безопасным UUIDv4-фолбэком).
 */
export function createOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return generateUuid();
}

/**
 * Возвращает HTTP-заголовок идемпотентности для прямых `fetch`-вызовов.
 */
export function buildIdempotencyHeaders(operationId: string): Record<string, string> {
  const clean = String(operationId ?? '').trim();
  return clean ? { 'X-Idempotency-Key': clean } : {};
}

export function getCompletedOperationsRegistry(): CompletedOperationEntry[] {
  return completedOpsSlot.read();
}

export function isOperationCompleted(operationId: string | null | undefined): boolean {
  const clean = String(operationId ?? '').trim();
  if (!clean) return false;
  if (sessionResultsByOperationId.has(clean)) return true;
  const list = completedOpsSlot.read();
  return list.some((entry) => entry.id === clean);
}

export function isOperationInFlight(operationId: string | null | undefined): boolean {
  const clean = String(operationId ?? '').trim();
  if (!clean) return false;
  return inFlightByOperationId.has(clean);
}

/**
 * Записывает `operationId` в локальный персистентный реестр (кольцевой буфер на 200 последних операций).
 */
export function markOperationCompleted(
  operationId: string,
  options?: { kind?: string; result?: unknown },
): void {
  const clean = String(operationId ?? '').trim();
  if (!clean) return;

  if (options && 'result' in options) {
    sessionResultsByOperationId.set(clean, options.result);
    if (sessionResultsByOperationId.size > MAX_COMPLETED_OPERATIONS) {
      const oldestKey = sessionResultsByOperationId.keys().next().value;
      if (oldestKey !== undefined) {
        sessionResultsByOperationId.delete(oldestKey);
      }
    }
  }

  const current = completedOpsSlot.read().filter((entry) => entry.id !== clean);
  const nextEntry: CompletedOperationEntry = {
    id: clean,
    kind: options?.kind?.trim() || 'mutation',
    completedAt: new Date().toISOString(),
  };
  const trimmed = [...current, nextEntry].slice(-MAX_COMPLETED_OPERATIONS);
  completedOpsSlot.write(trimmed);
}

export interface ExecuteIdempotentOperationOptions {
  kind?: string;
  /**
   * 'reject' (по умолчанию) — выбрасывает DuplicateOperationError при попытке повторно выполнить завершённый operationId;
   * 'return-cached' — возвращает сохранённый в текущей сессии результат, если он доступен, иначе выбрасывает DuplicateOperationError.
   */
  onDuplicate?: 'reject' | 'return-cached';
}

/**
 * Выполняет критическую мутацию строго один раз для данного `operationId`:
 * - дедуплицирует параллельные двойные клики (возвращает активный in-flight Promise);
 * - блокирует повторный запуск уже завершённого `operationId` по локальному реестру (200 записей);
 * - прокидывает заголовок `X-Idempotency-Key: <operationId>` во все HTTP-запросы внутри `executor`;
 * - при сетевом сбое НЕ помечает `operationId` завершённым, позволяя безопасно повторить запрос с тем же ключом.
 */
export async function executeIdempotentOperation<T>(
  operationId: string,
  executor: () => Promise<T>,
  options?: ExecuteIdempotentOperationOptions,
): Promise<T> {
  const cleanId = String(operationId ?? '').trim() || createOperationId();

  const existingInFlight = inFlightByOperationId.get(cleanId);
  if (existingInFlight) {
    return existingInFlight as Promise<T>;
  }

  if (isOperationCompleted(cleanId)) {
    if (
      options?.onDuplicate === 'return-cached' &&
      sessionResultsByOperationId.has(cleanId)
    ) {
      return sessionResultsByOperationId.get(cleanId) as T;
    }
    throw new DuplicateOperationError(cleanId);
  }

  const runPromise = withScopedIdempotencyKey(cleanId, async () => {
    const result = await executor();
    markOperationCompleted(cleanId, {
      kind: options?.kind,
      result,
    });
    return result;
  });

  inFlightByOperationId.set(cleanId, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightByOperationId.delete(cleanId);
  }
}

export function resetIdempotencyRegistryForTests(): void {
  inFlightByOperationId.clear();
  sessionResultsByOperationId.clear();
  completedOpsSlot.clear();
}
