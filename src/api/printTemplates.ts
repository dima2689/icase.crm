import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  buildDefaultPrintTemplates,
  createEmptyTemplate,
  PRESET_PRICE_TAG_IDS,
} from '../services/printing/presets';
import type {
  PrintTemplateRecord,
  PrintTemplateType,
} from '../services/printing/types';
import { generateUuid } from '../utils/format';
import { idbGet, idbSet } from '../utils/offlineCache';
import { safeStorageSetItem } from '../utils/storageQuotaGuard';

const STORAGE_KEY = 'icase_print_templates_v1';
const SEEDED_PRESETS_KEY = 'icase_print_templates_seeded_ids_v1';
export const PRINT_TEMPLATES_IDB_KEY = 'idb_print_templates_v1';
const QUERY_KEY = ['printTemplates'] as const;

const AUTO_MERGE_RECENT_PRESET_IDS = new Set<string>([
  'preset-tradein-contract-a4',
  'preset-preorder-receipt-a4',
  'preset-sales-receipt-80x150',
  'preset-label-imei-58x40',
  PRESET_PRICE_TAG_IDS.showcaseNew,
  PRESET_PRICE_TAG_IDS.thermalNew,
  PRESET_PRICE_TAG_IDS.showcaseUsed,
  PRESET_PRICE_TAG_IDS.thermalUsed,
]);

let inMemoryTemplatesCache: PrintTemplateRecord[] | null = null;
let idbAuthoritativeLoaded = false;

function containsHeavyBase64Payload(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.length > 1024 && (/^data:/i.test(value) || /^[A-Za-z0-9+/=]{1024,}$/.test(value));
  }
  if (Array.isArray(value)) {
    return value.some(containsHeavyBase64Payload);
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(containsHeavyBase64Payload);
  }
  return false;
}

function stripHeavyBase64Strings<T>(value: T): T {
  if (typeof value === 'string') {
    if (
      value.length > 1024 &&
      (/^data:/i.test(value) || /^[A-Za-z0-9+/=]{1024,}$/.test(value))
    ) {
      return '' as unknown as T;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripHeavyBase64Strings(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = stripHeavyBase64Strings(v);
    }
    return out as T;
  }
  return value;
}

function scrubLegacyInstallmentText(records: PrintTemplateRecord[]): PrintTemplateRecord[] {
  return records.map((rec) => {
    const raw = JSON.stringify(rec.schema);
    if (!/рассрочк/i.test(raw)) return rec;
    const cleaned = raw
      .replace(/\s*·\s*Рассрочка/gi, '')
      .replace(/Рассрочка\s*·\s*/gi, '');
    try {
      return { ...rec, schema: JSON.parse(cleaned) as PrintTemplateRecord['schema'] };
    } catch {
      return rec;
    }
  });
}

function mergeMissingFactoryPresets(rawStored: PrintTemplateRecord[]): {
  merged: PrintTemplateRecord[];
  seededIds: string[];
  changed: boolean;
} {
  const stored = scrubLegacyInstallmentText(rawStored);
  const defaults = buildDefaultPrintTemplates();
  const defaultIds = defaults.map((d) => d.id);
  const storedIds = new Set(stored.map((t) => t.id));

  let seededIds: Set<string>;
  try {
    const rawSeeded =
      typeof window !== 'undefined' ? window.localStorage.getItem(SEEDED_PRESETS_KEY) : null;
    seededIds = rawSeeded
      ? new Set(JSON.parse(rawSeeded) as string[])
      : new Set(
          defaultIds.filter(
            (id) => !AUTO_MERGE_RECENT_PRESET_IDS.has(id) || storedIds.has(id),
          ),
        );
  } catch {
    seededIds = new Set();
  }

  let changed = false;
  const newlyAdded: PrintTemplateRecord[] = [];
  for (const def of defaults) {
    if (!storedIds.has(def.id) && !seededIds.has(def.id)) {
      const alreadyHasDefaultOfType =
        stored.some((t) => t.type === def.type && t.isDefault) ||
        newlyAdded.some((t) => t.type === def.type && t.isDefault);
      newlyAdded.push(
        alreadyHasDefaultOfType && def.isDefault ? { ...def, isDefault: false } : def,
      );
      seededIds.add(def.id);
      changed = true;
    } else if (!seededIds.has(def.id)) {
      seededIds.add(def.id);
      changed = true;
    }
  }

  const merged = newlyAdded.length > 0 ? [...newlyAdded, ...stored] : stored;
  return {
    merged,
    seededIds: Array.from(seededIds),
    changed,
  };
}

function writeLightweightShadowToLocalStorage(
  templates: PrintTemplateRecord[],
  seededIds?: string[],
): void {
  if (typeof window === 'undefined') return;
  try {
    const stripped = stripHeavyBase64Strings(templates);
    safeStorageSetItem(window.localStorage, STORAGE_KEY, JSON.stringify(stripped));
    if (seededIds) {
      safeStorageSetItem(window.localStorage, SEEDED_PRESETS_KEY, JSON.stringify(seededIds));
    }
  } catch {
    // Полная копия всегда сохранена в IndexedDB и оперативной памяти
  }
}

/**
 * Прозрачно мигрирует тяжёлые шаблоны `pdfme` (с base64-шрифтами/изображениями/подложками PDF)
 * из `localStorage` в `IndexedDB` (`idb_print_templates_v1`) и наполняет синхронный кэш в памяти.
 */
export async function hydratePrintTemplatesFromIdb(): Promise<PrintTemplateRecord[]> {
  try {
    const idbStored = await idbGet<PrintTemplateRecord[]>(PRINT_TEMPLATES_IDB_KEY);
    let localParsed: PrintTemplateRecord[] | null = null;
    let localHadHeavyBase64 = false;

    if (typeof window !== 'undefined') {
      try {
        const rawLocal = window.localStorage.getItem(STORAGE_KEY);
        if (rawLocal) {
          const parsed = JSON.parse(rawLocal) as unknown;
          if (Array.isArray(parsed) && parsed.length > 0) {
            localParsed = parsed as PrintTemplateRecord[];
            localHadHeavyBase64 = containsHeavyBase64Payload(localParsed);
          }
        }
      } catch {
        localParsed = null;
      }
    }

    if (Array.isArray(idbStored) && idbStored.length > 0) {
      // Если в localStorage появились более свежие записи (например, после импорта или старого кода) — сливаем по id/updatedAt
      let combined = idbStored;
      if (localParsed && localHadHeavyBase64) {
        const byId = new Map<string, PrintTemplateRecord>();
        for (const t of idbStored) byId.set(t.id, t);
        for (const lt of localParsed) {
          const existing = byId.get(lt.id);
          if (!existing || (lt.updatedAt || '') > (existing.updatedAt || '')) {
            byId.set(lt.id, lt);
          }
        }
        combined = Array.from(byId.values());
      }
      const { merged, seededIds } = mergeMissingFactoryPresets(combined);
      inMemoryTemplatesCache = merged;
      idbAuthoritativeLoaded = true;
      await idbSet(PRINT_TEMPLATES_IDB_KEY, merged);
      if (localHadHeavyBase64) {
        writeLightweightShadowToLocalStorage(merged, seededIds);
      }
      return merged;
    }

    if (localParsed && localParsed.length > 0) {
      const { merged, seededIds } = mergeMissingFactoryPresets(localParsed);
      inMemoryTemplatesCache = merged;
      idbAuthoritativeLoaded = true;
      await idbSet(PRINT_TEMPLATES_IDB_KEY, merged);
      writeLightweightShadowToLocalStorage(merged, seededIds);
      return merged;
    }

    const defaults = buildDefaultPrintTemplates();
    const defaultIds = defaults.map((d) => d.id);
    inMemoryTemplatesCache = defaults;
    idbAuthoritativeLoaded = true;
    await idbSet(PRINT_TEMPLATES_IDB_KEY, defaults);
    writeLightweightShadowToLocalStorage(defaults, defaultIds);
    return defaults;
  } catch {
    return readFromStorage();
  }
}

function readFromStorage(): PrintTemplateRecord[] {
  try {
    const hasLocalKey =
      typeof window !== 'undefined' && window.localStorage.getItem(STORAGE_KEY) !== null;

    if (inMemoryTemplatesCache && (idbAuthoritativeLoaded || hasLocalKey)) {
      return inMemoryTemplatesCache;
    }

    const defaults = buildDefaultPrintTemplates();
    const defaultIds = defaults.map((d) => d.id);
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) {
      inMemoryTemplatesCache = defaults;
      writeLightweightShadowToLocalStorage(defaults, defaultIds);
      void idbSet(PRINT_TEMPLATES_IDB_KEY, defaults);
      return defaults;
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      inMemoryTemplatesCache = defaults;
      writeLightweightShadowToLocalStorage(defaults, defaultIds);
      void idbSet(PRINT_TEMPLATES_IDB_KEY, defaults);
      return defaults;
    }

    const stored = parsed as PrintTemplateRecord[];
    const hadHeavy = containsHeavyBase64Payload(stored);
    const { merged, seededIds, changed } = mergeMissingFactoryPresets(stored);
    inMemoryTemplatesCache = merged;

    if (changed || hadHeavy) {
      void idbSet(PRINT_TEMPLATES_IDB_KEY, merged);
      writeLightweightShadowToLocalStorage(merged, seededIds);
    }
    return merged;
  } catch {
    return buildDefaultPrintTemplates();
  }
}

function writeToStorage(templates: PrintTemplateRecord[], seededIds?: string[]): void {
  inMemoryTemplatesCache = templates;
  idbAuthoritativeLoaded = true;
  void idbSet(PRINT_TEMPLATES_IDB_KEY, templates);
  writeLightweightShadowToLocalStorage(templates, seededIds);
}

export function replaceAllPrintTemplatesInStorage(
  templates: PrintTemplateRecord[],
  seededPresetIds?: string[],
): void {
  writeToStorage(templates, seededPresetIds);
}

export function listPrintTemplatesSync(): PrintTemplateRecord[] {
  return readFromStorage();
}

export async function listPrintTemplates(): Promise<PrintTemplateRecord[]> {
  if (!idbAuthoritativeLoaded) {
    return hydratePrintTemplatesFromIdb();
  }
  return readFromStorage();
}

export function getPrintTemplateByIdSync(templateId: string): PrintTemplateRecord | null {
  const all = readFromStorage();
  return (
    all.find((t) => t.id === templateId) ??
    buildDefaultPrintTemplates().find((t) => t.id === templateId) ??
    null
  );
}

export function getDefaultPrintTemplateSync(type: PrintTemplateType): PrintTemplateRecord {
  const all = readFromStorage();
  const matched =
    all.find((t) => t.type === type && t.isDefault) ??
    all.find((t) => t.type === type) ??
    buildDefaultPrintTemplates().find((t) => t.type === type)!;
  return matched;
}

export async function savePrintTemplate(
  draft: Omit<PrintTemplateRecord, 'createdAt' | 'updatedAt'> & {
    createdAt?: string;
    updatedAt?: string;
  },
): Promise<PrintTemplateRecord> {
  const all = readFromStorage();
  const now = new Date().toISOString();
  const existingIdx = all.findIndex((t) => t.id === draft.id);

  const normalized: PrintTemplateRecord = {
    ...draft,
    id: draft.id || generateUuid(),
    name: draft.name.trim() || 'Без названия',
    widthMm: Math.max(15, Math.min(420, Number(draft.widthMm) || 58)),
    heightMm: Math.max(15, Math.min(594, Number(draft.heightMm) || 40)),
    createdAt: draft.createdAt || (existingIdx >= 0 ? all[existingIdx].createdAt : now),
    updatedAt: now,
  };

  let next = [...all];
  if (normalized.isDefault) {
    next = next.map((t) =>
      t.type === normalized.type && t.id !== normalized.id ? { ...t, isDefault: false } : t,
    );
  }

  if (existingIdx >= 0) {
    next[existingIdx] = normalized;
  } else {
    const hasDefaultOfType = next.some((t) => t.type === normalized.type && t.isDefault);
    if (!hasDefaultOfType) {
      normalized.isDefault = true;
    }
    next.unshift(normalized);
  }

  writeToStorage(next);
  await idbSet(PRINT_TEMPLATES_IDB_KEY, next);
  return normalized;
}

export async function setDefaultPrintTemplate(id: string): Promise<PrintTemplateRecord[]> {
  const all = readFromStorage();
  const target = all.find((t) => t.id === id);
  if (!target) {
    throw new Error('Шаблон не найден');
  }
  const now = new Date().toISOString();
  const next = all.map((t) =>
    t.type === target.type
      ? { ...t, isDefault: t.id === id, updatedAt: t.id === id ? now : t.updatedAt }
      : t,
  );
  writeToStorage(next);
  await idbSet(PRINT_TEMPLATES_IDB_KEY, next);
  return next;
}

export async function duplicatePrintTemplate(id: string): Promise<PrintTemplateRecord> {
  const all = readFromStorage();
  const source = all.find((t) => t.id === id);
  if (!source) {
    throw new Error('Исходный шаблон не найден');
  }
  const now = new Date().toISOString();
  const copy: PrintTemplateRecord = {
    ...source,
    id: generateUuid(),
    name: `${source.name} (копия)`,
    isDefault: false,
    schema: JSON.parse(JSON.stringify(source.schema)) as PrintTemplateRecord['schema'],
    createdAt: now,
    updatedAt: now,
  };
  const next = [copy, ...all];
  writeToStorage(next);
  await idbSet(PRINT_TEMPLATES_IDB_KEY, next);
  return copy;
}

export async function deletePrintTemplate(id: string): Promise<PrintTemplateRecord[]> {
  const all = readFromStorage();
  const target = all.find((t) => t.id === id);
  if (!target) return all;

  const next = all.filter((t) => t.id !== id);
  if (target.isDefault) {
    const fallback = next.find((t) => t.type === target.type);
    if (fallback) {
      fallback.isDefault = true;
    }
  }
  writeToStorage(next);
  await idbSet(PRINT_TEMPLATES_IDB_KEY, next);
  return next;
}

export function exportPrintTemplatesJson(templates?: PrintTemplateRecord[]): string {
  const payload = templates ?? readFromStorage();
  return JSON.stringify(payload, null, 2);
}

export async function importPrintTemplatesJson(rawJson: string): Promise<number> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson) as unknown;
  } catch {
    throw new Error('Некорректный JSON-файл шаблона печати');
  }
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  const validItems: PrintTemplateRecord[] = [];
  const now = new Date().toISOString();

  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<PrintTemplateRecord>;
    const type: PrintTemplateType =
      obj.type === 'label' ||
      obj.type === 'price_tag' ||
      obj.type === 'document' ||
      obj.type === 'receipt'
        ? obj.type
        : 'label';
    const widthMm =
      Number(obj.widthMm) || (type === 'document' ? 210 : type === 'price_tag' ? 70 : 58);
    const heightMm = Number(obj.heightMm) || (type === 'document' ? 297 : 40);

    validItems.push({
      id: generateUuid(),
      name:
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : 'Импортированный шаблон',
      type,
      purpose: obj.purpose,
      widthMm,
      heightMm,
      paddingMm: typeof obj.paddingMm === 'number' ? obj.paddingMm : undefined,
      a4Grid: obj.a4Grid,
      isDefault: false,
      schema:
        obj.schema && typeof obj.schema === 'object' && 'schemas' in obj.schema
          ? (obj.schema as PrintTemplateRecord['schema'])
          : createEmptyTemplate(widthMm, heightMm),
      createdAt: now,
      updatedAt: now,
    });
  }

  if (validItems.length === 0) {
    throw new Error('В JSON-файле не найдено корректных шаблонов печати');
  }

  const all = readFromStorage();
  const next = [...validItems, ...all];
  writeToStorage(next);
  await idbSet(PRINT_TEMPLATES_IDB_KEY, next);
  return validItems.length;
}

/* ── Хуки TanStack Query ──────────────────────────────────────────────────── */

export function usePrintTemplates() {
  return useQuery({
    queryKey: QUERY_KEY,
    queryFn: listPrintTemplates,
    staleTime: Infinity,
  });
}

export function useSavePrintTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: savePrintTemplate,
    onSuccess: () => void qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}

export function useSetDefaultPrintTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: setDefaultPrintTemplate,
    onSuccess: () => void qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}

export function useDuplicatePrintTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: duplicatePrintTemplate,
    onSuccess: () => void qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}

export function useDeletePrintTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deletePrintTemplate,
    onSuccess: () => void qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}

export function useImportPrintTemplates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: importPrintTemplatesJson,
    onSuccess: () => void qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}

export function isBuiltinPresetTemplateId(templateId: string): boolean {
  return buildDefaultPrintTemplates().some((t) => t.id === templateId);
}

export async function resetSinglePresetTemplate(templateId: string): Promise<PrintTemplateRecord> {
  const factory = buildDefaultPrintTemplates().find((t) => t.id === templateId);
  if (!factory) {
    throw new Error('Стандартный шаблон для сброса не найден');
  }
  const all = readFromStorage();
  const idx = all.findIndex((t) => t.id === templateId);
  const restored: PrintTemplateRecord = {
    ...factory,
    isDefault: idx >= 0 ? all[idx].isDefault : factory.isDefault,
    updatedAt: new Date().toISOString(),
  };
  const next = idx >= 0 ? all.map((t, i) => (i === idx ? restored : t)) : [restored, ...all];
  writeToStorage(next);
  await idbSet(PRINT_TEMPLATES_IDB_KEY, next);
  return restored;
}

export function useResetSinglePresetTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: resetSinglePresetTemplate,
    onSuccess: () => void qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}
