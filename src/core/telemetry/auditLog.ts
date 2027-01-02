import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';
import { redactDiagnosticSecrets } from './flightRecorder';

export const STAFF_AUDIT_LOG_STORAGE_KEY = 'crm_staff_audit_log_v1';
export const STAFF_AUDIT_LOG_UPDATED_EVENT = 'crm-staff-audit-log-updated';
const MAX_AUDIT_ENTRIES = 300;

export const STAFF_AUDIT_CATEGORIES = [
  'reprice',
  'rbac_policy',
  'module_config',
  'service_catalog',
  'cloud_sync',
  'table_layout',
  'saved_view',
] as const;

export type StaffAuditCategory = (typeof STAFF_AUDIT_CATEGORIES)[number];

export const STAFF_AUDIT_CATEGORY_LABELS: Record<StaffAuditCategory, string> = {
  reprice: 'Переоценка',
  rbac_policy: 'Права ролей',
  module_config: 'Правила разделов',
  service_catalog: 'Справочник услуг',
  cloud_sync: 'Синхронизация касс',
  table_layout: 'Колонки таблиц',
  saved_view: 'Сохранённые виды',
};

export interface StaffAuditEntry {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: string;
  category: StaffAuditCategory;
  summary: string;
  details?: string;
}

const StaffAuditEntrySchema = z.object({
  id: z.string().trim().min(1),
  timestamp: z.string().trim().min(1),
  actorName: z.string().trim().min(1),
  actorRole: z.string().trim().min(1),
  category: z.enum(STAFF_AUDIT_CATEGORIES),
  summary: z.string().trim().min(1),
  details: z.string().optional(),
});

const StaffAuditListSchema: z.ZodType<StaffAuditEntry[], z.ZodTypeDef, unknown> =
  z.array(StaffAuditEntrySchema);

export function normalizeStaffAuditEntries(raw: unknown): StaffAuditEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const valid: StaffAuditEntry[] = [];

  for (const item of raw) {
    const parsed = StaffAuditEntrySchema.safeParse(item);
    if (!parsed.success) continue;
    if (seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    valid.push({
      ...parsed.data,
      summary: redactDiagnosticSecrets(parsed.data.summary).slice(0, 240),
      details: parsed.data.details
        ? redactDiagnosticSecrets(parsed.data.details).slice(0, 400)
        : undefined,
    });
  }

  valid.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return valid.slice(0, MAX_AUDIT_ENTRIES);
}

const staffAuditSlot = createStorageSlot<StaffAuditEntry[]>({
  key: STAFF_AUDIT_LOG_STORAGE_KEY,
  version: 1,
  schema: StaffAuditListSchema,
  fallback: () => [],
  migrate: (old) => normalizeStaffAuditEntries(old),
});

function notifyAuditUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(STAFF_AUDIT_LOG_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function getStaffAuditEntries(): StaffAuditEntry[] {
  return normalizeStaffAuditEntries(staffAuditSlot.read());
}

export function recordStaffAudit(input: {
  actorName?: string | null;
  actorRole?: string | null;
  category: StaffAuditCategory;
  summary: string;
  details?: string;
}): StaffAuditEntry {
  const cleanSummary = redactDiagnosticSecrets(String(input.summary ?? '').trim()).slice(0, 240);
  const entry: StaffAuditEntry = {
    id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    actorName: redactDiagnosticSecrets(String(input.actorName || 'Сотрудник').trim()).slice(0, 80),
    actorRole: String(input.actorRole || 'staff').trim().slice(0, 40),
    category: input.category,
    summary: cleanSummary || 'Изменение параметров CRM',
    ...(input.details
      ? { details: redactDiagnosticSecrets(input.details.trim()).slice(0, 400) }
      : {}),
  };

  const current = getStaffAuditEntries();
  const next = [entry, ...current].slice(0, MAX_AUDIT_ENTRIES);
  staffAuditSlot.write(next);
  notifyAuditUpdated();
  return entry;
}

export function mergeStaffAuditEntries(remote: unknown): StaffAuditEntry[] {
  const remoteList = normalizeStaffAuditEntries(remote);
  if (remoteList.length === 0) return getStaffAuditEntries();
  const current = getStaffAuditEntries();
  const merged = normalizeStaffAuditEntries([...remoteList, ...current]);
  staffAuditSlot.write(merged);
  notifyAuditUpdated();
  return merged;
}

export function clearStaffAuditEntries(): void {
  staffAuditSlot.write([]);
  notifyAuditUpdated();
}

export function useStaffAuditLog() {
  const [entries, setEntries] = useState<StaffAuditEntry[]>(() => getStaffAuditEntries());

  const refresh = useCallback(() => {
    setEntries(getStaffAuditEntries());
  }, []);

  useEffect(() => {
    const unsub = staffAuditSlot.subscribe(() => refresh());
    window.addEventListener(STAFF_AUDIT_LOG_UPDATED_EVENT, refresh);
    return () => {
      unsub();
      window.removeEventListener(STAFF_AUDIT_LOG_UPDATED_EVENT, refresh);
    };
  }, [refresh]);

  return {
    entries,
    clearAll: clearStaffAuditEntries,
    refresh,
  };
}
