import { transact } from '../core/workspace/database';
import { useSyncExternalStore } from 'react';
import { notifications } from '@mantine/notifications';
import { supabase } from '../api/client';
import {
  isOperationCompleted,
  markOperationCompleted,
} from '../core/api/idempotencyGuard';
import { withScopedIdempotencyKey } from '../core/api/serverClock';
import { generateUuid } from '../utils/format';
import { isLikelyNetworkOfflineError } from '../utils/offlineCache';

export const OFFLINE_OUTBOX_STORAGE_KEY = 'crm_offline_outbox_v1';
export const OFFLINE_OUTBOX_UPDATED_EVENT = 'crm-offline-outbox-updated';
export const OFFLINE_OUTBOX_FLUSHED_EVENT = 'crm-offline-outbox-flushed';

export type OutboxItemStatus =
  | 'pending'
  | 'sending'
  | 'paused_auth'
  | 'conflict'
  | 'failed';

export interface OutboxDeferredCustomer {
  phone: string;
  name: string;
}

export interface OutboxOperationRecord {
  id: string;
  idempotencyKey: string;
  kind: string;
  title: string;
  payload: Record<string, unknown>;
  status: OutboxItemStatus;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  lastStatusCode?: number | null;
  serverError?: string | null;
  serverResponse?: unknown;
}

export interface OfflineOutboxSnapshot {
  items: OutboxOperationRecord[];
  pendingCount: number;
  pausedAuthCount: number;
  conflictCount: number;
  unsentTotalCount: number;
  isPausedAuth: boolean;
  isFlushing: boolean;
  lastFlushAt: string | null;
}

export type OutboxOperationExecutor = (
  item: OutboxOperationRecord,
) => Promise<unknown>;

export class OfflineQueuedOperationError extends Error {
  readonly queuedRecord: OutboxOperationRecord;

  constructor(record: OutboxOperationRecord) {
    super(
      `Нет связи с сервером. Операция «${record.title}» сохранена в офлайн-очередь. Проверьте отправку после восстановления связи.`,
    );
    this.name = 'OfflineQueuedOperationError';
    this.queuedRecord = record;
  }
}

const executorsByKind = new Map<string, OutboxOperationExecutor>();

let outboxItems: OutboxOperationRecord[] = [];
let isPausedAuth = false;
let isFlushing = false;
let lastFlushAt: string | null = null;
let initializedFromStorage = false;

let cachedSnapshot: OfflineOutboxSnapshot | null = null;
const subscribers = new Set<() => void>();

export interface OutboxWorkspace {
  key: string;
  employeeId: string;
  pointId: string;
  shiftId: string | null;
  confirmed: boolean;
  autoReplay?: boolean;
}

// undefined — прежний синхронный API для автономных потребителей.
// После запуска приложения без подтверждённого сотрудника отправка всегда запрещена.
let workspace: OutboxWorkspace | null | undefined;
const queueKey = (owner: OutboxWorkspace) => 'outbox:' + owner.key;
const quietResult = (): FlushOutboxResult => ({
  sentCount: 0, pausedForAuth: isPausedAuth, newConflictsCount: 0, remainingCount: outboxItems.length,
});

function onQueueSignal() {
  const owner = workspace;
  if (owner && !isFlushing) void refreshOutbox(owner).catch(storageWarning);
}

let queueSignal: BroadcastChannel | undefined;
export function bindOutbox(next: OutboxWorkspace | null): void {
  queueSignal?.close();
  queueSignal = undefined;
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', onQueueSignal);
    if (next) {
      window.addEventListener('focus', onQueueSignal);
      try {
        queueSignal = new BroadcastChannel('icase_queue_v1');
        queueSignal.onmessage = onQueueSignal;
      } catch { /* Без канала перечитываем свою очередь при возврате фокуса. */ }
    }
  }
  workspace = next;
  initializedFromStorage = true;
  outboxItems = [];
  isPausedAuth = false;
  lastFlushAt = null;
  emitOutboxChange();
  if (next) void refreshOutbox(next).then(() => {
    if (workspace === next && next.confirmed && next.autoReplay && navigator.onLine && outboxItems.length) {
      void resumeOutboxAfterAuth();
    }
  }).catch(storageWarning);
}

function storageWarning() {
  notifications.show({
    id: 'outbox-disk', color: 'red', autoClose: false, title: 'Отправка приостановлена',
    message: 'Не удалось подтвердить запись очереди. Не повторяйте продажу до сверки с сервером.',
  });
}

function updateSnapshot(owner: OutboxWorkspace, rows: OutboxOperationRecord[]) {
  if (workspace !== owner) return;
  outboxItems = rows;
  isPausedAuth = rows.some(item => item.status === 'paused_auth');
  emitOutboxChange();
}

async function refreshOutbox(owner: OutboxWorkspace) {
  const rows = await transact<OutboxOperationRecord[]>(queueKey(owner));
  if (rows && !Array.isArray(rows)) throw new Error('Не удалось прочитать очередь');
  updateSnapshot(owner, rows ?? []);
}

async function changeQueue(owner: OutboxWorkspace, update: (items: OutboxOperationRecord[]) => OutboxOperationRecord[]) {
  const rows = await transact<OutboxOperationRecord[]>(queueKey(owner), current => update(current ?? []));
  if (!rows) throw new Error('Очередь не записана');
  updateSnapshot(owner, rows);
  // Между вкладками передаём только сигнал. Данные каждый сеанс читает из своего раздела.
  try { queueSignal?.postMessage('changed'); } catch { /* вкладка закрывается */ }
  return rows;
}

export function matchesOutboxWorkspace(args: Record<string, unknown>, owner: OutboxWorkspace) {
  if (!owner.confirmed) return false;
  if (args.p_point != null && args.p_point !== owner.pointId) return false;
  if ('p_shift' in args && (args.p_shift ?? null) !== owner.shiftId) return false;
  return true;
}

async function persistRpc(owner: OutboxWorkspace, input: Parameters<typeof enqueueOutboxOperation>[0]) {
  const record = makeOutboxRecord(input, false);
  try {
    const rows = await changeQueue(owner, items =>
      items.some(row => row.idempotencyKey === record.idempotencyKey) ? items : [...items, record]);
    return rows.find(row => row.idempotencyKey === record.idempotencyKey)!;
  } catch {
    storageWarning();
    throw new Error('Нет подтверждения записи операции. Сверьте результат на сервере перед повтором.');
  }
}

function normalizeOutboxRecord(raw: unknown): OutboxOperationRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
  const kind = typeof rec.kind === 'string' && rec.kind.trim() ? rec.kind.trim() : '';
  if (!id || !kind) return null;

  const rawStatus = rec.status;
  const status: OutboxItemStatus =
    rawStatus === 'paused_auth' ||
    rawStatus === 'conflict' ||
    rawStatus === 'failed' ||
    rawStatus === 'pending'
      ? rawStatus
      : 'pending';

  const idempotencyKey =
    typeof rec.idempotencyKey === 'string' && rec.idempotencyKey.trim()
      ? rec.idempotencyKey.trim()
      : id;

  return {
    id,
    idempotencyKey,
    kind,
    title:
      typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : `Операция ${kind}`,
    payload:
      rec.payload && typeof rec.payload === 'object' && !Array.isArray(rec.payload)
        ? (rec.payload as Record<string, unknown>)
        : {},
    status,
    attempts: Math.max(0, Number(rec.attempts) || 0),
    createdAt:
      typeof rec.createdAt === 'string' && rec.createdAt
        ? rec.createdAt
        : new Date().toISOString(),
    updatedAt:
      typeof rec.updatedAt === 'string' && rec.updatedAt
        ? rec.updatedAt
        : new Date().toISOString(),
    lastStatusCode:
      typeof rec.lastStatusCode === 'number' && Number.isFinite(rec.lastStatusCode)
        ? rec.lastStatusCode
        : null,
    serverError: typeof rec.serverError === 'string' ? rec.serverError : null,
    serverResponse: rec.serverResponse ?? null,
  };
}

function ensureLoadedFromStorage(): void {
  if (initializedFromStorage) return;
  initializedFromStorage = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY);
    if (!raw) {
      outboxItems = [];
      isPausedAuth = false;
      return;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      outboxItems = [];
      return;
    }
    outboxItems = parsed
      .map(normalizeOutboxRecord)
      .filter((it): it is OutboxOperationRecord => it !== null);
    isPausedAuth = outboxItems.some((it) => it.status === 'paused_auth');
  } catch {
    outboxItems = [];
    isPausedAuth = false;
  }
}

function persistOutboxToStorage(): void {
  if (workspace !== undefined) return;
  if (typeof window === 'undefined') return;
  try {
    if (outboxItems.length === 0) {
      window.localStorage.removeItem(OFFLINE_OUTBOX_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        OFFLINE_OUTBOX_STORAGE_KEY,
        JSON.stringify(outboxItems),
      );
    }
  } catch {
    throw new Error('Не удалось записать очередь на устройстве');
  }
}

function rebuildSnapshot(): OfflineOutboxSnapshot {
  ensureLoadedFromStorage();
  let pendingCount = 0;
  let pausedAuthCount = 0;
  let conflictCount = 0;

  for (const item of outboxItems) {
    if (item.status === 'pending' || item.status === 'sending') pendingCount += 1;
    else if (item.status === 'paused_auth') pausedAuthCount += 1;
    else if (item.status === 'conflict') conflictCount += 1;
  }

  return {
    items: [...outboxItems],
    pendingCount,
    pausedAuthCount,
    conflictCount,
    unsentTotalCount: outboxItems.length,
    isPausedAuth: isPausedAuth || pausedAuthCount > 0,
    isFlushing,
    lastFlushAt,
  };
}

function emitOutboxChange(): void {
  cachedSnapshot = rebuildSnapshot();
  for (const sub of subscribers) {
    sub();
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new Event(OFFLINE_OUTBOX_UPDATED_EVENT));
    } catch {
      // ignore
    }
  }
}

export function getOutboxSnapshot(): OfflineOutboxSnapshot {
  ensureLoadedFromStorage();
  if (!cachedSnapshot) {
    cachedSnapshot = rebuildSnapshot();
  }
  return cachedSnapshot;
}

export function getUnsentOutboxCount(): number {
  return getOutboxSnapshot().unsentTotalCount;
}

function subscribeOutbox(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function useOfflineOutboxState(): OfflineOutboxSnapshot {
  return useSyncExternalStore(
    subscribeOutbox,
    getOutboxSnapshot,
    getOutboxSnapshot,
  );
}

/**
 * Регистрирует обработчик отправки для конкретного типа офлайн-операции (`rpc`, `pos_sale`, `stock_doc` и др.).
 */
export function registerOutboxExecutor(
  kind: string,
  executor: OutboxOperationExecutor,
): void {
  executorsByKind.set(kind, executor);
}

async function resolveDeferredCustomerOnline(
  deferred: OutboxDeferredCustomer,
): Promise<string | null> {
  const cleanPhone = String(deferred.phone ?? '').replace(/\D/g, '').slice(-10);
  const cleanName = String(deferred.name ?? '').trim();
  if (!cleanPhone && !cleanName) return null;

  if (cleanPhone.length === 10) {
    const existing = await supabase
      .from('customers')
      .select('id,name')
      .is('merged_into', null)
      .eq('phone', cleanPhone)
      .limit(1)
      .maybeSingle();
    if (!existing.error && existing.data) {
      const row = existing.data as { id?: string; name?: string };
      if (row.id) {
        if (cleanName && (!row.name || row.name === 'Без имени')) {
          await supabase.from('customers').update({ name: cleanName }).eq('id', row.id);
        }
        return String(row.id);
      }
    }
  }

  const inserted = await supabase
    .from('customers')
    .insert({
      name: cleanName || 'Без имени',
      phone: cleanPhone.length === 10 ? cleanPhone : null,
      source: 'Магазин',
    })
    .select('id')
    .single();
  if (!inserted.error && inserted.data) {
    return String((inserted.data as { id?: string }).id ?? '') || null;
  }
  return null;
}

// Стандартный универсальный исполнитель RPC-вызовов Supabase
registerOutboxExecutor('supabase_rpc', async (item) => {
  const initialWorkspace = workspace;
  const fnName = String(item.payload.rpcName ?? '').trim();
  const baseArgs =
    item.payload.args && typeof item.payload.args === 'object'
      ? { ...(item.payload.args as Record<string, unknown>) }
      : {};
  if (!fnName) {
    throw { status: 400, message: 'Не указано имя RPC-функции в офлайн-записи' };
  }

  const rawDeferred = item.payload.deferredCustomer;
  if (
    fnName === 'create_pos_sale_once' &&
    rawDeferred &&
    typeof rawDeferred === 'object' &&
    baseArgs.p &&
    typeof baseArgs.p === 'object'
  ) {
    const innerP = { ...(baseArgs.p as Record<string, unknown>) };
    if (!innerP.p_customer) {
      const resolvedId = await resolveDeferredCustomerOnline(
        rawDeferred as OutboxDeferredCustomer,
      );
      if (resolvedId) {
        innerP.p_customer = resolvedId;
        baseArgs.p = innerP;
      }
    }
  }

  if (workspace !== initialWorkspace) throw { status: 401, message: 'Сеанс изменился' };
  const { data, error } = await supabase.rpc(fnName, baseArgs);
  if (error) throw error;
  if ((fnName === 'icase3_checkout' || fnName === 'create_pos_sale_once') &&
      (typeof data !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(data))) {
    throw { status: 409, message: 'Нет подтверждения номера продажи. Сверьте чек перед повтором.' };
  }
  return data;
});

export interface ClassifiedOutboxError {
  category: 'auth' | 'conflict' | 'network' | 'other';
  statusCode: number | null;
  message: string;
  rawResponse: unknown;
}

export function classifyOutboxServerError(error: unknown): ClassifiedOutboxError {
  const rec =
    error && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : {};

  const rawStatus =
    typeof rec.status === 'number'
      ? rec.status
      : typeof rec.statusCode === 'number'
        ? rec.statusCode
        : typeof rec.httpStatus === 'number'
          ? rec.httpStatus
          : null;

  const pgOrAppCode = typeof rec.code === 'string' ? rec.code.trim() : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof rec.message === 'string'
        ? rec.message
        : typeof rec.error === 'string'
          ? rec.error
          : String(error ?? 'Неизвестная ошибка сервера');

  const responsePayload = rec.response ?? rec.details ?? rec.body ?? error;

  // 1. Истёкший токен / отказ авторизации (401 / 403 / JWT expired)
  if (
    rawStatus === 401 ||
    rawStatus === 403 ||
    pgOrAppCode === 'PGRST301' ||
    pgOrAppCode === '42501' ||
    /\b(?:401|403)\b|jwt expired|invalid jwt|unauthorized|токен ист[её]к|сессия истекла/i.test(
      message,
    )
  ) {
    return {
      category: 'auth',
      statusCode: rawStatus === 403 ? 403 : 401,
      message,
      rawResponse: responsePayload,
    };
  }

  // 2. Конфликт данных (409 / 400 / дубликат IMEI / товар уже продан)
  if (
    rawStatus === 409 ||
    rawStatus === 400 ||
    pgOrAppCode === '23505' ||
    pgOrAppCode === '23514' ||
    pgOrAppCode === 'P0001' ||
    /\b409\b|уже продан|already sold|conflict|конфликт|не в наличии|дубликат/i.test(message)
  ) {
    return {
      category: 'conflict',
      statusCode: rawStatus === 400 ? 400 : 409,
      message,
      rawResponse: responsePayload,
    };
  }

  if (isLikelyNetworkOfflineError(error)) {
    return {
      category: 'network',
      statusCode: rawStatus,
      message,
      rawResponse: responsePayload,
    };
  }

  return {
    category: 'other',
    statusCode: rawStatus,
    message,
    rawResponse: responsePayload,
  };
}

interface EnqueueInput {
  id?: string;
  idempotencyKey?: string;
  kind: string;
  title: string;
  payload: Record<string, unknown>;
}

function makeOutboxRecord(input: EnqueueInput, paused: boolean): OutboxOperationRecord {
  const now = new Date().toISOString();
  const resolvedId = input.id?.trim() || generateUuid();
  const resolvedIdempotencyKey = input.idempotencyKey?.trim() || generateUuid();
  return {
    id: resolvedId,
    idempotencyKey: resolvedIdempotencyKey,
    kind: input.kind.trim(),
    title: input.title.trim() || `Операция ${input.kind}`,
    payload: {
      ...input.payload,
      idempotencyKey:
        typeof input.payload.idempotencyKey === 'string' && input.payload.idempotencyKey.trim()
          ? input.payload.idempotencyKey.trim()
          : resolvedIdempotencyKey,
    },
    status: paused ? 'paused_auth' : 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    lastStatusCode: null,
    serverError: null,
    serverResponse: null,
  };
}

export function enqueueOutboxOperation(input: EnqueueInput): OutboxOperationRecord {
  if (workspace !== undefined) throw new Error('Требуется подтверждение записи в рабочую очередь');
  ensureLoadedFromStorage();
  const record = makeOutboxRecord(input, isPausedAuth);
  const existing = outboxItems.find(it => it.idempotencyKey === record.idempotencyKey);
  if (existing) return existing;
  const previous = outboxItems;
  outboxItems = [...previous, record];
  try { persistOutboxToStorage(); }
  catch (error) { outboxItems = previous; throw error; }
  emitOutboxChange();
  return record;
}

/**
 * Вызывает идемпотентный серверный RPC (`p_request`) и при обрыве связи / таймауте сети
 * автоматически сохраняет операцию в `offlineOutbox` для гарантированной досылки с тем же `p_request`.
 * Бизнес-ошибки (`400`/`409`/`P0001`) и ошибки прав (`401`/`403`) НЕ ставятся в очередь и возвращаются вызывающему коду.
 */
export async function invokeIdempotentRpcWithOutbox<T = unknown>(params: {
  requestId: string;
  rpcName: string;
  args: Record<string, unknown>;
  title: string;
  deferredCustomer?: OutboxDeferredCustomer | null;
}): Promise<{ data: T | null; error: unknown }> {
  // Фиксируем владельца ДО сети. При выходе запись попадёт только в его раздел.
  const owner = workspace;
  const buildQueueRecord = async (): Promise<OutboxOperationRecord> => {
    const input = {
      idempotencyKey: params.requestId,
      kind: 'supabase_rpc',
      title: params.title,
      payload: {
        rpcName: params.rpcName,
        args: params.args,
        ...(params.deferredCustomer ? { deferredCustomer: params.deferredCustomer } : {}),
      },
    };
    if (owner === null) throw new Error('Нет активного рабочего места. Сверьте результат операции.');
    return owner ? persistRpc(owner, input) : enqueueOutboxOperation(input);
  };

  try {
    const res = await supabase.rpc(params.rpcName, params.args);
    if (res.error && classifyOutboxServerError(res.error).category === 'network') {
      const record = await buildQueueRecord();
      throw new OfflineQueuedOperationError(record);
    }
    return { data: (res.data as T | null) ?? null, error: res.error };
  } catch (err) {
    if (err instanceof OfflineQueuedOperationError) {
      throw err;
    }
    if (classifyOutboxServerError(err).category === 'network') {
      const record = await buildQueueRecord();
      throw new OfflineQueuedOperationError(record);
    }
    throw err;
  }
}

export interface FlushOutboxOptions {
  manual?: boolean;
  customExecutor?: OutboxOperationExecutor;
  silentNotifications?: boolean;
}

export interface FlushOutboxResult {
  sentCount: number;
  pausedForAuth: boolean;
  newConflictsCount: number;
  remainingCount: number;
}

/**
 * Последовательно отправляет накопленную очередь `offlineOutbox`:
 * - проверяет локальный реестр `idempotencyGuard` (последние 200 операций), чтобы никогда не выполнить
 *   уже завершённую операцию повторно при моргании сети или перезагрузке вкладки;
 * - `401` / `403`: НЕ помечает запись `failed` и НЕ удаляет — ставит очередь на паузу (`paused_auth`);
 * - `409` / `400`: переводит запись в `conflict`, сохраняет ответ сервера и отображает предупреждение.
 */
// IndexedDB сериализует захват при отсутствии Web Locks. После закрытия вкладки
// блокировка истекает, повторный запрос сохраняет исходный p_request.
async function withSenderLock(
  owner: OutboxWorkspace, send: (owns: () => boolean) => Promise<FlushOutboxResult>,
): Promise<FlushOutboxResult> {
  if (navigator.locks?.request) {
    return navigator.locks.request(queueKey(owner), () => send(() => workspace === owner));
  }
  type Lease = { sender: string; until: number };
  const id = generateUuid();
  const key = 'sender:' + owner.key;
  const claim = () => transact<Lease>(key, previous =>
    previous && previous.sender !== id && previous.until > Date.now()
      ? previous : { sender: id, until: Date.now() + 60000 });
  const held = await claim();
  if (held?.sender !== id) return quietResult();
  let until = held.until;
  const owns = () => workspace === owner && until > Date.now();
  const timer = setInterval(() => {
    if (!owns()) return;
    void claim().then(next => { until = next?.sender === id ? next.until : 0; })
      .catch(() => { until = 0; });
  }, 15000);
  try {
    return await send(owns);
  } finally {
    clearInterval(timer);
    await transact<Lease>(key, current =>
      current && current.sender !== id ? current : { sender: '', until: 0 });
  }
}

export async function flushOutbox(options?: FlushOutboxOptions): Promise<FlushOutboxResult> {
  const owner = workspace;
  if (owner === undefined) return sendBatch(options, owner);
  if (!owner?.confirmed || (!owner.autoReplay && !options?.manual) || isFlushing || !navigator.onLine) return quietResult();
  try {
    return await withSenderLock(owner, async owns => {
      if (workspace !== owner) return quietResult();
      await refreshOutbox(owner);
      if (workspace !== owner) return quietResult();
      if (!outboxItems.some(item => item.status === 'pending')) return quietResult();
      const session = await supabase.auth.getSession();
      if (!owns() || session.data.session?.user.id !== owner.employeeId) return quietResult();
      // После offline в памяти может оставаться уже закрытая смена.
      const current = await supabase.from('shifts').select('id').eq('point_id', owner.pointId)
        .eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle();
      if (!owns()) return quietResult();
      if (current.error || (current.data?.id ?? null) !== owner.shiftId) {
        notifications.show({ id: 'outbox-shift', color: 'orange', title: 'Отправка отложена',
          message: 'Не удалось подтвердить текущую смену. Обновите данные и проверьте очередь.' });
        return quietResult();
      }
      return sendBatch(options, owner, owns);
    });
  } catch {
    storageWarning();
    return quietResult();
  }
}

async function sendBatch(
  options: FlushOutboxOptions | undefined, owner: OutboxWorkspace | undefined,
  owns: () => boolean = () => workspace === owner,
): Promise<FlushOutboxResult> {
  // Удаляем или заменяем только обработанную запись, не затирая поступления из других вкладок.
  const commit = async (targetId: string) => {
    if (!owner) { persistOutboxToStorage(); return; }
    if (!owns()) return;
    const updated = outboxItems.find(item => item.id === targetId);
    await changeQueue(owner, rows => updated
      ? rows.map(item => {
          if (item.id === targetId) return updated;
          if (updated.status === 'paused_auth' && item.status === 'pending') {
            return { ...item, status: 'paused_auth' as const };
          }
          return item;
        })
      : rows.filter(item => item.id !== targetId));
  };
  ensureLoadedFromStorage();
  if (isFlushing) {
    return {
      sentCount: 0,
      pausedForAuth: isPausedAuth,
      newConflictsCount: 0,
      remainingCount: outboxItems.length,
    };
  }

  if (owner && isPausedAuth) return quietResult();
  const actionableIds = outboxItems
    .filter((it) => it.status === 'pending' || (!isPausedAuth && it.status === 'paused_auth'))
    .map((it) => it.id);

  if (actionableIds.length === 0) {
    return {
      sentCount: 0,
      pausedForAuth: isPausedAuth,
      newConflictsCount: 0,
      remainingCount: outboxItems.length,
    };
  }

  isFlushing = true;
  emitOutboxChange();

  let sentCount = 0;
  let newConflictsCount = 0;
  let pausedDuringRun = false;

  try {
    for (const targetId of actionableIds) {
      if (!owns()) break;
      const idx = outboxItems.findIndex((it) => it.id === targetId);
      if (idx < 0) continue;
      const current = outboxItems[idx];
      if (owner && (current.payload.args == null || !matchesOutboxWorkspace((current.payload.args ?? {}) as Record<string, unknown>, owner))) {
        outboxItems[idx] = { ...current, status: 'conflict', serverError: 'Точка или смена изменилась. Сверьте операцию.' };
        newConflictsCount++;
        await commit(targetId);
        continue;
      }

      // Если эта операция уже успешно проведена и зафиксирована в реестре последних 200 operationId —
      // тихо снимаем запись из очереди без повторной отправки на сервер!
      if (isOperationCompleted(current.idempotencyKey)) {
        outboxItems = outboxItems.filter((it) => it.id !== targetId);
        await commit(targetId);
        emitOutboxChange();
        continue;
      }

      const executor =
        options?.customExecutor ?? executorsByKind.get(current.kind);
      if (!executor) {
        continue;
      }

      outboxItems[idx] = {
        ...current,
        status: 'sending',
        attempts: current.attempts + 1,
        updatedAt: new Date().toISOString(),
      };
      emitOutboxChange();

      let acknowledged = false;
      try {
        const result = await withScopedIdempotencyKey(
          outboxItems[idx].idempotencyKey,
          () => {
            if (!owns()) throw new Error('Сеанс изменился');
            return executor(current);
          },
        );
        if (!owns()) break;
        markOperationCompleted(current.idempotencyKey, {
          kind: current.kind,
          result,
        });
        acknowledged = true;
        outboxItems = outboxItems.filter((it) => it.id !== targetId);
        sentCount += 1;
        await commit(targetId);
        emitOutboxChange();
      } catch (err) {
        if (!owns()) break;
        if (acknowledged) throw err;
        const classified = classifyOutboxServerError(err);
        const now = new Date().toISOString();

        if (classified.category === 'auth') {
          isPausedAuth = true;
          pausedDuringRun = true;
          // Ни одна операция не теряется и не помечается failed — переводим в paused_auth
          outboxItems = outboxItems.map((it) =>
            it.id === targetId || it.status === 'pending' || it.status === 'sending'
              ? {
                  ...it,
                  status: 'paused_auth',
                  lastStatusCode: classified.statusCode,
                  serverError: classified.message,
                  updatedAt: now,
                }
              : it,
          );
          await commit(targetId);
          emitOutboxChange();

          if (!options?.silentNotifications) {
            notifications.show({
              id: 'crm-outbox-paused-auth',
              color: 'orange',
              autoClose: 10_000,
              title: 'Очередь синхронизации на паузе',
              message:
                'Сессия истекла — войдите заново для отправки сохранённых операций',
            });
          }
          break;
        }

        if (classified.category === 'conflict') {
          newConflictsCount += 1;
          outboxItems = outboxItems.map((it) =>
            it.id === targetId
              ? {
                  ...it,
                  status: 'conflict',
                  lastStatusCode: classified.statusCode,
                  serverError: classified.message,
                  serverResponse: classified.rawResponse,
                  updatedAt: now,
                }
              : it,
          );
          await commit(targetId);
          emitOutboxChange();

          if (!options?.silentNotifications) {
            notifications.show({
              id: `crm-outbox-conflict-${targetId}`,
              color: 'red',
              autoClose: 9000,
              title: 'Конфликт офлайн-операции',
              message: `${current.title}: ${classified.message}`,
            });
          }
          continue;
        }

        if (classified.category === 'network') {
          // Сеть снова пропала — возвращаем в pending до следующего онлайн-окна
          outboxItems = outboxItems.map((it) =>
            it.id === targetId
              ? { ...it, status: 'pending', updatedAt: now }
              : it,
          );
          await commit(targetId);
          emitOutboxChange();
          break;
        }

        outboxItems = outboxItems.map((it) =>
          it.id === targetId
            ? {
                ...it,
                status: 'failed',
                lastStatusCode: classified.statusCode,
                serverError: classified.message,
                serverResponse: classified.rawResponse,
                updatedAt: now,
              }
            : it,
        );
        await commit(targetId);
        emitOutboxChange();
      }
    }
  } finally {
    isFlushing = false;
    lastFlushAt = new Date().toISOString();
    emitOutboxChange();
  }

  if (sentCount > 0 && typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent(OFFLINE_OUTBOX_FLUSHED_EVENT, { detail: { sentCount } }),
      );
    } catch {
      // ignore
    }
  }

  return {
    sentCount,
    pausedForAuth: pausedDuringRun || isPausedAuth,
    newConflictsCount,
    remainingCount: outboxItems.length,
  };
}

/**
 * Автоматически снимает паузу `paused_auth` и запускает `flushOutbox()` сразу после успешной авторизации.
 */
export async function resumeOutboxAfterAuth(
  options?: FlushOutboxOptions,
): Promise<FlushOutboxResult> {
  ensureLoadedFromStorage();
  if (workspace !== undefined) {
    if (!workspace) return quietResult();
    const owner = workspace;
    try {
      await changeQueue(owner, rows => rows.map(item => item.status === 'paused_auth'
        ? { ...item, status: 'pending', updatedAt: new Date().toISOString() } : item));
    } catch { storageWarning(); return quietResult(); }
    return workspace === owner ? flushOutbox(options) : quietResult();
  }
  const hasPausedOrPending = outboxItems.some(
    (it) => it.status === 'paused_auth' || it.status === 'pending',
  );
  isPausedAuth = false;
  if (!hasPausedOrPending) {
    emitOutboxChange();
    return {
      sentCount: 0,
      pausedForAuth: false,
      newConflictsCount: 0,
      remainingCount: outboxItems.length,
    };
  }

  const now = new Date().toISOString();
  outboxItems = outboxItems.map((it) =>
    it.status === 'paused_auth'
      ? { ...it, status: 'pending', updatedAt: now }
      : it,
  );
  persistOutboxToStorage();
  emitOutboxChange();

  return flushOutbox(options);
}

export function dismissOutboxItem(id: string): void {
  if (workspace !== undefined) {
    if (workspace && !isFlushing) void changeQueue(workspace, items => items.filter(it => it.id !== id)).catch(storageWarning);
    return;
  }
  ensureLoadedFromStorage();
  outboxItems = outboxItems.filter((it) => it.id !== id);
  if (!outboxItems.some((it) => it.status === 'paused_auth')) {
    isPausedAuth = false;
  }
  persistOutboxToStorage();
  emitOutboxChange();
}

export function retryOutboxItem(id: string): void {
  if (workspace !== undefined) {
    const owner = workspace;
    if (owner && !isFlushing) void changeQueue(owner, items => items.map(it => it.id !== id ? it : {
      ...it, status: 'pending', serverError: null, serverResponse: null, lastStatusCode: null,
    })).then(() => { if (owner === workspace) void flushOutbox({ manual: true }); }).catch(storageWarning);
    return;
  }
  ensureLoadedFromStorage();
  const now = new Date().toISOString();
  outboxItems = outboxItems.map((it) =>
    it.id === id
      ? {
          ...it,
          status: 'pending',
          serverError: null,
          serverResponse: null,
          lastStatusCode: null,
          updatedAt: now,
        }
      : it,
  );
  isPausedAuth = false;
  persistOutboxToStorage();
  emitOutboxChange();
  void flushOutbox();
}

export function resetOutboxForTests(): void {
  outboxItems = [];
  isPausedAuth = false;
  isFlushing = false;
  lastFlushAt = null;
  initializedFromStorage = true;
  cachedSnapshot = null;
  persistOutboxToStorage();
  emitOutboxChange();
}
