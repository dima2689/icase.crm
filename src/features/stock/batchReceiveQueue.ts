import { STOCK_STATUS_LABELS, type StockStatusKey } from '../../api/types';
import { classifyScannedCode, isValidImeiLuhn } from '../../utils/barcodeClassifier';
import { cleanImeiDigits } from '../../utils/format';
import { normalizeTrackingCode } from '../../validators/receiving.schema';

export const RECEIVE_AUTOPRINT_STORAGE_KEY = 'crm_receive_autoprint_v1';

export function isReceiveAutoPrintEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(RECEIVE_AUTOPRINT_STORAGE_KEY);
    if (raw === null || raw === '') return false;
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'boolean' ? parsed : false;
  } catch {
    return false;
  }
}

export function setReceiveAutoPrintEnabled(enabled: boolean): boolean {
  const next = Boolean(enabled);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECEIVE_AUTOPRINT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Игнорируем ограничения квоты localStorage
    }
  }
  return next;
}

export interface BatchStreamQueueItem {
  id: string;
  code: string;
  trackingType: 'imei' | 'serial';
  /**
   * Режим отправки в БД: если у 15-значного кода не совпала контрольная сумма Луна,
   * отправляем как `'serial'`, чтобы триггер `guard_unit_labels` не заблокировал редкий нетелефонный S/N.
   */
  submitTrackingType: 'imei' | 'serial';
  luhnValid: boolean;
  luhnWarning: boolean;
  addedAt: string;
}

export interface ActiveStockDuplicateCandidate {
  imei?: string;
  imei2?: string;
  serialNo?: string;
  model?: string;
  pointName?: string;
  warehouseName?: string;
  status?: StockStatusKey | string;
  qty?: number;
}

export type AddToBatchQueueResult =
  | {
      ok: true;
      item: BatchStreamQueueItem;
      nextQueue: BatchStreamQueueItem[];
      sound: 'success' | 'warning';
    }
  | {
      ok: false;
      reason: 'empty' | 'invalid_code' | 'duplicate_in_queue' | 'duplicate_in_stock';
      message: string;
      nextQueue: BatchStreamQueueItem[];
      sound: 'error';
    };

function normalizeComparisonKey(code: string): string {
  const trimmed = String(code ?? '').trim();
  const digits = cleanImeiDigits(trimmed);
  if (/^[\d\s-]+$/.test(trimmed) && digits.length === 15) {
    return digits;
  }
  return normalizeTrackingCode(trimmed);
}

/**
 * Чистая детерминированная функция добавления IMEI / S/N в очередь поточной приёмки партии:
 * 1) классифицирует отсканированный код (`classifyScannedCode` + `isValidImeiLuhn`);
 * 2) блокирует дубликаты внутри текущей очереди партии и на активных остатках склада;
 * 3) помечает несовпадение контрольной цифры Луна жёлтым флагом `luhnWarning` без намертво блокирующего отказа.
 */
export function addScannedCodeToBatchQueue(params: {
  rawCode: string;
  currentQueue: readonly BatchStreamQueueItem[];
  activeCodes?: ReadonlySet<string>;
  existingRows?: readonly ActiveStockDuplicateCandidate[];
  idGenerator?: () => string;
  nowIso?: string;
}): AddToBatchQueueResult {
  const {
    rawCode,
    currentQueue,
    activeCodes,
    existingRows = [],
    idGenerator,
    nowIso,
  } = params;

  const trimmed = String(rawCode ?? '').trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Пустой код сканирования',
      nextQueue: [...currentQueue],
      sound: 'error',
    };
  }

  const classified = classifyScannedCode(trimmed);
  let normalizedCode = '';
  let trackingType: 'imei' | 'serial' | null = null;
  let luhnValid = true;
  let luhnWarning = false;

  if (classified.type === 'imei') {
    normalizedCode = classified.value;
    trackingType = 'imei';
    luhnValid = isValidImeiLuhn(normalizedCode);
    luhnWarning = !luhnValid;
  } else if (classified.type === 'serial') {
    normalizedCode = normalizeTrackingCode(classified.value);
    trackingType = 'serial';
  } else if (classified.type === 'mpn') {
    // Буквенно-цифровой серийник с дефисом/слэшем в режиме потокового сканирования S/N
    const candidate = normalizeTrackingCode(classified.value);
    if (candidate.length >= 6 && candidate.length <= 28) {
      normalizedCode = candidate;
      trackingType = 'serial';
    }
  } else {
    const fallbackSerial = normalizeTrackingCode(trimmed);
    if (/^[A-Z0-9-]{6,24}$/.test(fallbackSerial) && /[A-Z]/.test(fallbackSerial)) {
      normalizedCode = fallbackSerial;
      trackingType = 'serial';
    }
  }

  if (!trackingType || !normalizedCode) {
    return {
      ok: false,
      reason: 'invalid_code',
      message:
        classified.type === 'ean'
          ? `Штрихкод ${classified.value} является EAN коробки (Скан 1), а не уникальным IMEI / S/N устройства`
          : 'Ожидается 15-значный IMEI или серийный номер (от 6 символов)',
      nextQueue: [...currentQueue],
      sound: 'error',
    };
  }

  const cmpKey = normalizeComparisonKey(normalizedCode);

  // 1. Проверка дубля внутри текущей очереди партии
  const queueDupIdx = currentQueue.findIndex(
    (entry) => normalizeComparisonKey(entry.code) === cmpKey,
  );
  if (queueDupIdx !== -1) {
    return {
      ok: false,
      reason: 'duplicate_in_queue',
      message: `Код ${normalizedCode} уже добавлен в очередь текущей партии (#${queueDupIdx + 1})`,
      nextQueue: [...currentQueue],
      sound: 'error',
    };
  }

  // 2. Проверка дубля на активных остатках склада (с точным указанием модели, точки и статуса)
  const stockMatch = existingRows.find((row) => {
    if (row.status === 'sold' || (row.qty !== undefined && row.qty <= 0)) return false;
    const rowImei1 = row.imei ? cleanImeiDigits(row.imei) : '';
    const rowImei2 = row.imei2 ? cleanImeiDigits(row.imei2) : '';
    const rowSerial = row.serialNo ? normalizeTrackingCode(row.serialNo) : '';
    return (
      (rowImei1.length === 15 && rowImei1 === cmpKey) ||
      (rowImei2.length === 15 && rowImei2 === cmpKey) ||
      (rowSerial.length >= 4 && rowSerial === cmpKey)
    );
  });

  if (stockMatch) {
    const statusKey = (stockMatch.status ?? 'in_stock') as StockStatusKey;
    const statusLabel = STOCK_STATUS_LABELS[statusKey]?.label ?? String(stockMatch.status ?? 'В наличии');
    const locationLabel = stockMatch.pointName || stockMatch.warehouseName || 'Склад';
    const modelLabel = stockMatch.model || 'Устройство';
    return {
      ok: false,
      reason: 'duplicate_in_stock',
      message: `Дубликат на складе: «${modelLabel}» · точка «${locationLabel}» · статус «${statusLabel}»`,
      nextQueue: [...currentQueue],
      sound: 'error',
    };
  }

  if (activeCodes?.has(cmpKey) || activeCodes?.has(normalizedCode)) {
    return {
      ok: false,
      reason: 'duplicate_in_stock',
      message: `Код ${normalizedCode} уже числится на активном остатке склада`,
      nextQueue: [...currentQueue],
      sound: 'error',
    };
  }

  const nextId =
    idGenerator?.() ??
    `bq-${Date.now().toString(36)}-${(currentQueue.length + 1).toString(36)}`;

  const item: BatchStreamQueueItem = {
    id: nextId,
    code: normalizedCode,
    trackingType,
    submitTrackingType: luhnWarning ? 'serial' : trackingType,
    luhnValid,
    luhnWarning,
    addedAt: nowIso ?? new Date().toISOString(),
  };

  return {
    ok: true,
    item,
    nextQueue: [...currentQueue, item],
    sound: luhnWarning ? 'warning' : 'success',
  };
}

/**
 * Удаляет элемент из очереди поточной приёмки по `id` или по значению `code`.
 */
export function removeBatchQueueItem(
  currentQueue: readonly BatchStreamQueueItem[],
  idOrCode: string,
): BatchStreamQueueItem[] {
  const target = String(idOrCode ?? '').trim();
  if (!target) return [...currentQueue];
  const normTarget = normalizeComparisonKey(target);
  return currentQueue.filter(
    (entry) => entry.id !== target && normalizeComparisonKey(entry.code) !== normTarget,
  );
}
