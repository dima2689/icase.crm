import type { StockRow } from '../../api/types';
import { clearStockReservationsInCloud, pushStockReservationToCloud } from '../settings/cloudConfigSync';

export const STOCK_RESERVATIONS_STORAGE_KEY = 'crm_stock_reservations_v1';
export const STOCK_RESERVATIONS_UPDATED_EVENT = 'icase-stock-reservations-updated';

export type ReserveDurationPreset = '2h' | 'eod' | '24h' | '3d';

export interface StockReservationRecord {
  rowId: string;
  unitId: string | null;
  productId: string;
  imei?: string;
  model?: string;
  customerName: string;
  customerPhone: string;
  reservedAt: string;
  expiresAt: string;
  durationPreset: ReserveDurationPreset;
  comment: string;
  staffName?: string;
}

export type StockReservationsMap = Record<string, StockReservationRecord>;

export function computeReservationExpiryIso(
  preset: ReserveDurationPreset,
  now: Date = new Date(),
): string {
  const target = new Date(now.getTime());
  if (preset === '2h') {
    target.setHours(target.getHours() + 2);
    return target.toISOString();
  }
  if (preset === 'eod') {
    target.setHours(21, 0, 0, 0);
    if (target.getTime() <= now.getTime()) {
      target.setHours(23, 59, 0, 0);
    }
    return target.toISOString();
  }
  if (preset === '24h') {
    target.setHours(target.getHours() + 24);
    return target.toISOString();
  }
  // 3d
  target.setDate(target.getDate() + 3);
  return target.toISOString();
}

export function formatReserveUntilBadge(expiresAtIso: string): string {
  const dt = new Date(expiresAtIso);
  if (Number.isNaN(dt.getTime())) return 'Резерв';
  const now = new Date();
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const isSameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();

  if (isSameDay) {
    return `Резерв до ${hh}:${mm}`;
  }
  const dd = String(dt.getDate()).padStart(2, '0');
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  return `Резерв до ${dd}.${mo} ${hh}:${mm}`;
}

export function isReservationExpired(rec: StockReservationRecord, nowMs = Date.now()): boolean {
  const exp = Date.parse(rec.expiresAt);
  if (Number.isNaN(exp)) return false;
  return exp <= nowMs;
}

export function loadStockReservationsMap(): StockReservationsMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STOCK_RESERVATIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: StockReservationsMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const obj = v as Partial<StockReservationRecord>;
      if (!obj.customerName || !obj.expiresAt) continue;
      out[k] = {
        rowId: String(obj.rowId ?? k),
        unitId: obj.unitId ? String(obj.unitId) : null,
        productId: String(obj.productId ?? ''),
        imei: obj.imei ? String(obj.imei) : undefined,
        model: obj.model ? String(obj.model) : undefined,
        customerName: String(obj.customerName),
        customerPhone: String(obj.customerPhone ?? ''),
        reservedAt: String(obj.reservedAt ?? new Date().toISOString()),
        expiresAt: String(obj.expiresAt),
        durationPreset:
          obj.durationPreset === '2h' ||
          obj.durationPreset === 'eod' ||
          obj.durationPreset === '24h' ||
          obj.durationPreset === '3d'
            ? obj.durationPreset
            : '24h',
        comment: String(obj.comment ?? ''),
        staffName: obj.staffName ? String(obj.staffName) : undefined,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function persistStockReservationsMap(map: StockReservationsMap): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STOCK_RESERVATIONS_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(STOCK_RESERVATIONS_UPDATED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function getReservationStorageKey(rowId: string, unitId?: string | null): string {
  return unitId ? `unit:${unitId}` : `row:${rowId}`;
}

export function saveStockReservation(record: StockReservationRecord): StockReservationsMap {
  const current = loadStockReservationsMap();
  const key = getReservationStorageKey(record.rowId, record.unitId);
  const next: StockReservationsMap = {
    ...current,
    [key]: record,
  };
  persistStockReservationsMap(next);
  void pushStockReservationToCloud(key, record);
  return next;
}

export function removeStockReservation(params: {
  rowId?: string | null;
  unitId?: string | null;
  productId?: string | null;
}): StockReservationsMap {
  const current = loadStockReservationsMap();
  let changed = false;
  const removedKeys: string[] = [];
  const next: StockReservationsMap = {};
  for (const [k, rec] of Object.entries(current)) {
    const matchUnit = Boolean(params.unitId && rec.unitId && rec.unitId === params.unitId);
    const matchRow = Boolean(params.rowId && rec.rowId === params.rowId);
    const matchProduct = Boolean(
      !params.unitId && !params.rowId && params.productId && rec.productId === params.productId,
    );
    if (matchUnit || matchRow || matchProduct) {
      changed = true;
      removedKeys.push(k);
      continue;
    }
    next[k] = rec;
  }
  if (changed) {
    persistStockReservationsMap(next);
    void clearStockReservationsInCloud(removedKeys);
  }
  return next;
}

export function findReservationForStockRow(
  row: Pick<StockRow, 'rowId' | 'unitId' | 'productId'>,
  map: StockReservationsMap = loadStockReservationsMap(),
): StockReservationRecord | null {
  if (row.unitId) {
    const byUnit = map[`unit:${row.unitId}`];
    if (byUnit && !isReservationExpired(byUnit)) return byUnit;
  }
  const byRow = map[`row:${row.rowId}`];
  if (byRow && !isReservationExpired(byRow)) return byRow;

  for (const rec of Object.values(map)) {
    if (isReservationExpired(rec)) continue;
    if (row.unitId && rec.unitId === row.unitId) return rec;
    if (rec.rowId === row.rowId) return rec;
  }
  return null;
}

export function findReservationForCatalogOrUnit(params: {
  unitId?: string | null;
  productId?: string | null;
  unitIds?: string[];
  map?: StockReservationsMap;
}): StockReservationRecord | null {
  const map = params.map ?? loadStockReservationsMap();
  if (params.unitId) {
    const direct = map[`unit:${params.unitId}`];
    if (direct && !isReservationExpired(direct)) return direct;
  }
  if (params.unitIds && params.unitIds.length > 0) {
    for (const uid of params.unitIds) {
      const hit = map[`unit:${uid}`];
      if (hit && !isReservationExpired(hit)) return hit;
    }
  }
  if (params.productId) {
    for (const rec of Object.values(map)) {
      if (isReservationExpired(rec)) continue;
      if (!rec.unitId && rec.productId === params.productId) return rec;
    }
  }
  return null;
}
