import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { pushCloudUiSetting, pushPosSaleSerialRecordToCloud } from '../settings/cloudConfigSync';
import { useCallback, useEffect, useState } from 'react';

export const POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY = 'crm_pos_serial_prompt_config_v1';
export const POS_SERIAL_PROMPT_CONFIG_UPDATED_EVENT = 'crm-pos-serial-prompt-config-updated';

export const POS_SALE_SERIALS_STORAGE_KEY = 'crm_pos_sale_serials_v1';
export const POS_SALE_SERIALS_UPDATED_EVENT = 'crm-pos-sale-serials-updated';

const MAX_RECORDED_POS_SALE_SERIALS = 2000;

export interface PosSerialPromptConfig {
  enabled: boolean;
  excludedCategoryIds: string[];
}

export const DEFAULT_POS_SERIAL_PROMPT_CONFIG: PosSerialPromptConfig = {
  enabled: true,
  excludedCategoryIds: [],
};

export interface PosSerialPromptCandidate {
  kind?: 'product' | 'service' | string;
  isService?: boolean;
  isCustom?: boolean;
  customKind?: 'goods' | 'service';
  imei?: string | null;
  serialNumber?: string | null;
  serialNo?: string | null;
  trackSerial?: boolean;
  units?: Array<{ id?: string; imei?: string | null; serialNo?: string | null }> | null;
  categoryId?: string | number | null;
  parentCategoryId?: string | number | null;
}

export interface RecordedPosSaleSerialLine {
  productId: string | null;
  name: string;
  serial: string;
  qty: number;
  price: number;
  discount: number;
}

export interface RecordedPosSaleSerialRecord {
  saleId: string;
  saleNum: string;
  soldAt: string;
  pointId: string;
  pointName: string;
  cashierName: string;
  customerName: string;
  customerPhone: string;
  total: number;
  lines: RecordedPosSaleSerialLine[];
}

export type RecordedPosSaleSerialsMap = Record<string, RecordedPosSaleSerialRecord>;

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

export function normalizePosSerialPromptConfig(raw: unknown): PosSerialPromptConfig {
  if (!isPlainRecord(raw)) {
    return {
      enabled: DEFAULT_POS_SERIAL_PROMPT_CONFIG.enabled,
      excludedCategoryIds: [...DEFAULT_POS_SERIAL_PROMPT_CONFIG.excludedCategoryIds],
    };
  }

  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  const rawList = Array.isArray(raw.excludedCategoryIds) ? raw.excludedCategoryIds : [];
  const dedupedIds = Array.from(
    new Set(
      rawList
        .map((id) => (id == null ? '' : String(id).trim()))
        .filter((id) => id.length > 0),
    ),
  );

  return {
    enabled,
    excludedCategoryIds: dedupedIds,
  };
}

export function loadPosSerialPromptConfig(): PosSerialPromptConfig {
  if (typeof window === 'undefined') {
    return {
      enabled: DEFAULT_POS_SERIAL_PROMPT_CONFIG.enabled,
      excludedCategoryIds: [],
    };
  }
  try {
    const raw = window.localStorage.getItem(POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY);
    if (!raw) {
      return {
        enabled: DEFAULT_POS_SERIAL_PROMPT_CONFIG.enabled,
        excludedCategoryIds: [],
      };
    }
    return normalizePosSerialPromptConfig(JSON.parse(raw));
  } catch {
    return {
      enabled: DEFAULT_POS_SERIAL_PROMPT_CONFIG.enabled,
      excludedCategoryIds: [],
    };
  }
}

export function savePosSerialPromptConfig(next: Partial<PosSerialPromptConfig>): PosSerialPromptConfig {
  const current = loadPosSerialPromptConfig();
  const normalized = normalizePosSerialPromptConfig({
    ...current,
    ...next,
  });

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY,
        JSON.stringify(normalized),
      );
      window.dispatchEvent(new Event(POS_SERIAL_PROMPT_CONFIG_UPDATED_EVENT));
      pushCloudUiSetting('pos_serial_prompt', normalized);
    } catch {
      // ignore storage quota errors
    }
  }

  return normalized;
}

/**
 * Определяет, нужно ли показать модальное окно ввода IMEI / Серийного номера при добавлении позиции в POS-корзину.
 */
export function shouldPromptSerialForItem(
  item: PosSerialPromptCandidate,
  config: PosSerialPromptConfig = loadPosSerialPromptConfig(),
): boolean {
  if (!config.enabled) return false;

  const isService =
    Boolean(item.isService) ||
    item.kind === 'service' ||
    item.customKind === 'service';
  if (isService) return false;

  const existingSerial =
    String(item.imei ?? '').trim() ||
    String(item.serialNumber ?? '').trim() ||
    String(item.serialNo ?? '').trim();
  if (existingSerial.length > 0) return false;

  if (item.trackSerial || (Array.isArray(item.units) && item.units.length > 0)) {
    return false;
  }

  if (config.excludedCategoryIds.length > 0) {
    const excludedSet = new Set(
      config.excludedCategoryIds.map((id) => String(id).trim()).filter(Boolean),
    );
    const catId = item.categoryId != null ? String(item.categoryId).trim() : '';
    const parentCatId = item.parentCategoryId != null ? String(item.parentCategoryId).trim() : '';
    if ((catId && excludedSet.has(catId)) || (parentCatId && excludedSet.has(parentCatId))) {
      return false;
    }
  }

  return true;
}

/**
 * Очищает отсканированный или введённый IMEI / серийный номер от пробелов и служебных префиксов этикеток.
 */
export function cleanScannedSerialOrImei(raw: string): string {
  const withoutControl = Array.from(String(raw ?? ''))
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('')
    .trim();

  if (!withoutControl) return '';

  const strippedPrefix = withoutControl
    .replace(
      /^(?:(?:\(s\)\s*)?(?:s\/n|с\/н)\s*[:#\-=]?\s*|(?:\(s\)\s*)?(?:imei(?:\s*\/\s*meid)?(?:\s*[12])?|имей(?:\s*[12])?|sn|сн|ser(?:ial)?(?:\s*no\.?|\s*number)?|серийный(?:\s*номер)?)(?:\s*[:#\-=]\s*|\s+))/i,
      '',
    )
    .replace(/\s+/g, '');

  const upper = normalizeScannerCode(strippedPrefix, { strictLatinField: true });
  // Если это цифровой IMEI (или хвост от 4 до 15 цифр) с дефисами/тире, очищаем разделители
  if (/^[\d\-–—/]+$/.test(upper)) {
    const digitsOnly = upper.replace(/\D+/g, '');
    if (digitsOnly.length >= 4 && digitsOnly.length <= 15) {
      return digitsOnly;
    }
  }

  // Штрихкод серийного номера на коробках Apple имеет ведущий GS1-символ 'S' + 10/12 символов S/N (не затрагивая SN20... и SM...)
  if (
    upper.startsWith('S') &&
    !upper.startsWith('SM') &&
    !/^SN\d/.test(upper) &&
    (upper.length === 11 || upper.length === 13) &&
    /^[A-Z0-9]+$/.test(upper) &&
    /[A-Z]/.test(upper.slice(1)) &&
    /\d/.test(upper.slice(1))
  ) {
    return upper.slice(1);
  }

  return upper;
}

/**
 * Разделяет введённый код на строго 15-значный цифровой `imei` либо произвольный `serialNo` (для совместимости со схемой валидации чека).
 */
export function splitPosSerialOrImei(raw: string): {
  cleanCode: string;
  imei: string;
  serialNo: string;
} {
  const cleanCode = cleanScannedSerialOrImei(raw);
  if (/^\d{15}$/.test(cleanCode)) {
    return { cleanCode, imei: cleanCode, serialNo: '' };
  }
  return { cleanCode, imei: '', serialNo: cleanCode };
}

export function normalizeSerialComparisonKey(raw: string): string {
  return cleanScannedSerialOrImei(raw)
    .replace(/[^0-9A-ZА-ЯЁ]/gi, '')
    .toUpperCase();
}

export function usePosSerialPromptConfig(): {
  config: PosSerialPromptConfig;
  updateConfig: (patch: Partial<PosSerialPromptConfig>) => PosSerialPromptConfig;
} {
  const [config, setConfig] = useState<PosSerialPromptConfig>(() => loadPosSerialPromptConfig());

  useEffect(() => {
    const sync = () =>
      setConfig((prev) => {
        const next = loadPosSerialPromptConfig();
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY) {
        sync();
      }
    };
    window.addEventListener(POS_SERIAL_PROMPT_CONFIG_UPDATED_EVENT, sync);
    window.addEventListener('crm-config-backup-applied', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(POS_SERIAL_PROMPT_CONFIG_UPDATED_EVENT, sync);
      window.removeEventListener('crm-config-backup-applied', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateConfig = useCallback((patch: Partial<PosSerialPromptConfig>) => {
    const saved = savePosSerialPromptConfig(patch);
    setConfig(saved);
    return saved;
  }, []);

  return { config, updateConfig };
}

export function normalizeRecordedPosSaleSerialsMap(raw: unknown): RecordedPosSaleSerialsMap {
  if (!isPlainRecord(raw)) return {};
  const result: RecordedPosSaleSerialsMap = {};

  for (const [key, val] of Object.entries(raw)) {
    if (!isPlainRecord(val)) continue;
    const saleId = String(val.saleId ?? key).trim();
    if (!saleId) continue;
    const rawLines = Array.isArray(val.lines) ? val.lines : [];
    const lines: RecordedPosSaleSerialLine[] = [];
    for (const line of rawLines) {
      if (!isPlainRecord(line)) continue;
      const serial = cleanScannedSerialOrImei(String(line.serial ?? ''));
      if (!serial) continue;
      lines.push({
        productId: line.productId ? String(line.productId) : null,
        name: String(line.name ?? 'Товар'),
        serial,
        qty: Math.max(1, Number(line.qty) || 1),
        price: Math.max(0, Number(line.price) || 0),
        discount: Math.max(0, Number(line.discount) || 0),
      });
    }
    if (lines.length === 0) continue;

    result[saleId] = {
      saleId,
      saleNum: String(val.saleNum ?? saleId.slice(0, 8).toUpperCase()),
      soldAt: String(val.soldAt ?? ''),
      pointId: String(val.pointId ?? ''),
      pointName: String(val.pointName ?? 'Точка'),
      cashierName: String(val.cashierName ?? 'Кассир'),
      customerName: String(val.customerName ?? ''),
      customerPhone: String(val.customerPhone ?? ''),
      total: Math.max(0, Number(val.total) || 0),
      lines,
    };
  }

  return result;
}

export function getRecordedPosSaleSerialsMap(): RecordedPosSaleSerialsMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(POS_SALE_SERIALS_STORAGE_KEY);
    if (!raw) return {};
    return normalizeRecordedPosSaleSerialsMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function recordPosSaleManualSerials(record: RecordedPosSaleSerialRecord): void {
  if (typeof window === 'undefined') return;
  const cleanLines = record.lines
    .map((line) => ({
      ...line,
      serial: cleanScannedSerialOrImei(line.serial),
    }))
    .filter((line) => line.serial.length > 0);
  if (!record.saleId || cleanLines.length === 0) return;

  try {
    const current = getRecordedPosSaleSerialsMap();
    const updated: RecordedPosSaleSerialsMap = {
      ...current,
      [record.saleId]: {
        ...record,
        lines: cleanLines,
      },
    };

    const entries = Object.values(updated);
    if (entries.length > MAX_RECORDED_POS_SALE_SERIALS) {
      entries.sort((a, b) => (Date.parse(b.soldAt) || 0) - (Date.parse(a.soldAt) || 0));
      const trimmed: RecordedPosSaleSerialsMap = {};
      for (const entry of entries.slice(0, MAX_RECORDED_POS_SALE_SERIALS)) {
        trimmed[entry.saleId] = entry;
      }
      window.localStorage.setItem(POS_SALE_SERIALS_STORAGE_KEY, JSON.stringify(trimmed));
    } else {
      window.localStorage.setItem(POS_SALE_SERIALS_STORAGE_KEY, JSON.stringify(updated));
    }
    window.dispatchEvent(new Event(POS_SALE_SERIALS_UPDATED_EVENT));
      void pushPosSaleSerialRecordToCloud({ ...record, lines: cleanLines });
  } catch {
    // ignore localStorage write errors
  }
}


export function findRecordedPosSaleSerialMatches(normalizedToken: string): Array<{
  record: RecordedPosSaleSerialRecord;
  line: RecordedPosSaleSerialLine;
}> {
  const token = normalizeSerialComparisonKey(normalizedToken);
  if (token.length < 4) return [];

  const map = getRecordedPosSaleSerialsMap();
  const matches: Array<{
    record: RecordedPosSaleSerialRecord;
    line: RecordedPosSaleSerialLine;
  }> = [];

  for (const record of Object.values(map)) {
    for (const line of record.lines) {
      const candidate = normalizeSerialComparisonKey(line.serial);
      if (candidate && candidate.includes(token)) {
        matches.push({ record, line });
      }
    }
  }

  matches.sort((a, b) => (Date.parse(b.record.soldAt) || 0) - (Date.parse(a.record.soldAt) || 0));
  return matches;
}
