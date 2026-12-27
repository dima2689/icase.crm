import type { StaffProfile } from '../../api/types';
import { normalizeUserRole, type RawBackendUserRoleShape } from '../rbac/permissions';

/**
 * Anti-Corruption Layer (ACL): безопасные нормализаторы входных данных API.
 * Приводят строковые цены/счётчики (`"27900.00"`) к конечным `number` (никогда не `NaN`),
 * `null`/`undefined`-списки к `[]`, snake_case-поля БД к каноническому camelCase-контракту,
 * а любые формы ролей — к каноническому `StaffProfile`.
 */

export function toSafeFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fallback;
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[\s\u00A0\u202F]+/g, '').replace(',', '.');
    if (!cleaned) return fallback;
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) return fallback;
    return Object.is(parsed, -0) ? 0 : parsed;
  }
  return fallback;
}

export function toSafeNonNegativeNumber(value: unknown, fallback = 0): number {
  return Math.max(0, toSafeFiniteNumber(value, fallback));
}

export function toSafeNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : null;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[\s\u00A0\u202F]+/g, '').replace(',', '.');
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? (Object.is(parsed, -0) ? 0 : parsed) : null;
  }
  return null;
}

export function toSafeArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function toSafeString(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

export interface AuthUserMetadataLike {
  id?: string | null;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
}

export function normalizeApiUser(
  rawUser: Record<string, unknown> | Partial<StaffProfile> | null | undefined,
  authUser?: AuthUserMetadataLike | null,
): StaffProfile {
  const src = (rawUser && typeof rawUser === 'object' ? rawUser : {}) as Record<string, unknown>;
  const roleInput: RawBackendUserRoleShape = {
    ...(src as RawBackendUserRoleShape),
    user_metadata:
      (authUser?.user_metadata as Record<string, unknown> | undefined) ??
      (src.user_metadata as Record<string, unknown> | undefined) ??
      null,
    app_metadata:
      (authUser?.app_metadata as Record<string, unknown> | undefined) ??
      (src.app_metadata as Record<string, unknown> | undefined) ??
      null,
  };

  const normalizedRole = normalizeUserRole(roleInput) ?? 'seller';
  const rawActive =
    src.isActive !== undefined
      ? src.isActive !== false
      : src.is_active !== undefined
        ? src.is_active !== false
        : true;

  const rawDenied = Array.isArray(src.deniedAccess)
    ? src.deniedAccess
    : Array.isArray(src.denied_access)
      ? src.denied_access
      : [];

  const cleanDenied =
    normalizedRole === 'owner'
      ? []
      : rawDenied.map((x) => toSafeString(x).trim()).filter(Boolean);

  const rawPointId = src.pointId ?? src.point_id ?? null;
  const pointId =
    rawPointId != null && String(rawPointId).trim() !== '' ? String(rawPointId).trim() : null;

  const fullName =
    toSafeString(src.fullName).trim() ||
    toSafeString(src.full_name).trim() ||
    toSafeString(authUser?.user_metadata?.full_name).trim() ||
    toSafeString(src.email).trim() ||
    toSafeString(authUser?.email).trim() ||
    'Сотрудник';

  return {
    id: toSafeString(src.id || authUser?.id).trim(),
    email: toSafeString(src.email || authUser?.email).trim(),
    fullName,
    role: normalizedRole,
    pointId,
    phone: toSafeString(src.phone).trim(),
    isActive: rawActive,
    mustChangePassword: Boolean(src.mustChangePassword ?? src.must_change_password),
    deniedAccess: cleanDenied,
    roles: Array.isArray(src.roles)
      ? src.roles.map((r) => toSafeString(r).trim()).filter(Boolean)
      : undefined,
    is_owner: normalizedRole === 'owner' ? true : src.is_owner === true || undefined,
    is_admin: src.is_admin === true || undefined,
    is_superuser: src.is_superuser === true || undefined,
    permissions: Array.isArray(src.permissions)
      ? src.permissions.map((p) => toSafeString(p).trim()).filter(Boolean)
      : undefined,
  };
}

const STOCK_SNAKE_TO_CAMEL: ReadonlyArray<readonly [string, string]> = [
  ['row_id', 'rowId'],
  ['is_serialized', 'isSerialized'],
  ['unit_id', 'unitId'],
  ['product_id', 'productId'],
  ['category_id', 'categoryId'],
  ['category_name', 'categoryName'],
  ['condition_kind', 'conditionKind'],
  ['condition_label', 'conditionLabel'],
  ['raw_condition', 'rawCondition'],
  ['serial_no', 'serialNo'],
  ['code_display', 'codeDisplay'],
  ['warehouse_id', 'warehouseId'],
  ['warehouse_name', 'warehouseName'],
  ['point_id', 'pointId'],
  ['point_name', 'pointName'],
  ['old_price', 'oldPrice'],
  ['purchase_price', 'purchasePrice'],
  ['battery_health', 'batteryHealth'],
  ['available_qty', 'availableQty'],
  ['reserved_qty', 'reservedQty'],
  ['min_qty', 'minQty'],
  ['photo_paths', 'photos'],
];

export function normalizeApiStockRow<T extends object>(row: T): T {
  const rec = { ...(row as Record<string, unknown>) };

  for (const [snakeKey, camelKey] of STOCK_SNAKE_TO_CAMEL) {
    if (!(camelKey in rec) && snakeKey in rec) {
      rec[camelKey] = rec[snakeKey];
    }
  }

  for (const numField of ['price', 'qty', 'availableQty', 'reservedQty', 'minQty']) {
    if (numField in rec) {
      rec[numField] = toSafeNonNegativeNumber(rec[numField], 0);
    }
  }
  for (const nullableNumField of ['oldPrice', 'cost', 'purchasePrice', 'batteryHealth']) {
    if (nullableNumField in rec) {
      rec[nullableNumField] = toSafeNullableNumber(rec[nullableNumField]);
    }
  }
  for (const arrField of ['units', 'imeis', 'warehouses', 'photos']) {
    if (arrField in rec) {
      rec[arrField] = toSafeArray(rec[arrField]);
    }
  }
  for (const strField of [
    'name',
    'sku',
    'barcode',
    'brand',
    'model',
    'memory',
    'color',
    'imei',
    'imei2',
    'serialNo',
    'kit',
    'note',
  ]) {
    if (strField in rec) {
      rec[strField] = toSafeString(rec[strField]);
    }
  }

  return rec as unknown as T;
}

const REPAIR_SNAKE_TO_CAMEL: ReadonlyArray<readonly [string, string]> = [
  ['approved_sum', 'approvedSum'],
  ['final_price', 'finalPrice'],
  ['paid_amount', 'paidAmount'],
  ['computed_total', 'computedTotal'],
  ['warranty_days', 'warrantyDays'],
  ['point_id', 'pointId'],
  ['customer_id', 'customerId'],
  ['customer_name', 'customerName'],
  ['customer_phone', 'customerPhone'],
  ['device_pass', 'devicePass'],
  ['cancel_reason', 'cancelReason'],
];

export function normalizeApiRepair<T extends object>(row: T): T {
  const rec = { ...(row as Record<string, unknown>) };

  for (const [snakeKey, camelKey] of REPAIR_SNAKE_TO_CAMEL) {
    if (!(camelKey in rec) && snakeKey in rec) {
      rec[camelKey] = rec[snakeKey];
    }
  }

  for (const numField of ['estimate', 'computedTotal', 'paidAmount', 'warrantyDays']) {
    if (numField in rec) {
      rec[numField] = toSafeNonNegativeNumber(rec[numField], 0);
    }
  }
  for (const nullableNumField of ['approvedSum', 'finalPrice']) {
    if (nullableNumField in rec) {
      rec[nullableNumField] = toSafeNullableNumber(rec[nullableNumField]);
    }
  }
  for (const strField of ['device', 'imei', 'problem', 'kit', 'appearance', 'diagnosis']) {
    if (strField in rec) {
      rec[strField] = toSafeString(rec[strField]);
    }
  }
  for (const arrField of ['services', 'works', 'parts', 'photos', 'history']) {
    if (arrField in rec) {
      rec[arrField] = toSafeArray(rec[arrField]).map((item) => {
        if (!item || typeof item !== 'object') return item;
        const entry = { ...(item as Record<string, unknown>) };
        if ('price' in entry) entry.price = toSafeNonNegativeNumber(entry.price, 0);
        if ('qty' in entry) entry.qty = toSafeNonNegativeNumber(entry.qty, 1);
        if ('cost' in entry && entry.cost !== null && entry.cost !== undefined) {
          entry.cost = toSafeNonNegativeNumber(entry.cost, 0);
        }
        return entry;
      });
    }
  }

  return rec as unknown as T;
}

const PREORDER_SNAKE_TO_CAMEL: ReadonlyArray<readonly [string, string]> = [
  ['deposit_paid', 'depositPaid'],
  ['remaining_amount', 'remainingAmount'],
  ['available_stock_qty', 'availableStockQty'],
  ['available_units', 'availableUnits'],
  ['point_id', 'pointId'],
  ['customer_id', 'customerId'],
  ['customer_name', 'customerName'],
  ['customer_phone', 'customerPhone'],
  ['product_id', 'productId'],
];

export function normalizeApiPreorder<T extends object>(row: T): T {
  const rec = { ...(row as Record<string, unknown>) };

  for (const [snakeKey, camelKey] of PREORDER_SNAKE_TO_CAMEL) {
    if (!(camelKey in rec) && snakeKey in rec) {
      rec[camelKey] = rec[snakeKey];
    }
  }
  if (!('depositPaid' in rec) && 'prepay' in rec) {
    rec.depositPaid = rec.prepay;
  }

  const price = 'price' in rec ? toSafeNonNegativeNumber(rec.price, 0) : 0;
  const depositPaid = 'depositPaid' in rec ? toSafeNonNegativeNumber(rec.depositPaid, 0) : 0;
  if ('price' in rec) rec.price = price;
  if ('depositPaid' in rec) rec.depositPaid = depositPaid;
  if ('remainingAmount' in rec || ('price' in rec && 'depositPaid' in rec)) {
    const rawRem = toSafeNullableNumber(rec.remainingAmount);
    rec.remainingAmount =
      rawRem !== null ? Math.max(0, rawRem) : Math.max(0, price - depositPaid);
  }
  if ('availableStockQty' in rec) {
    rec.availableStockQty = toSafeNonNegativeNumber(rec.availableStockQty, 0);
  }
  if ('availableUnits' in rec) {
    rec.availableUnits = toSafeArray(rec.availableUnits);
  }
  for (const strField of ['model', 'memory', 'color', 'note', 'customerName', 'customerPhone']) {
    if (strField in rec) {
      rec[strField] = toSafeString(rec[strField]);
    }
  }

  return rec as unknown as T;
}

const SHIFT_SNAKE_TO_CAMEL: ReadonlyArray<readonly [string, string]> = [
  ['open_cash', 'openCash'],
  ['expected_cash', 'expectedCash'],
  ['counted_cash', 'countedCash'],
  ['manual_ops', 'manualOps'],
  ['point_id', 'pointId'],
  ['opened_at', 'openedAt'],
  ['closed_at', 'closedAt'],
  ['opened_by', 'openedBy'],
  ['closed_by', 'closedBy'],
  ['close_note', 'closeNote'],
];

export function normalizeApiShift<T extends object>(row: T): T {
  const rec = { ...(row as Record<string, unknown>) };

  for (const [snakeKey, camelKey] of SHIFT_SNAKE_TO_CAMEL) {
    if (!(camelKey in rec) && snakeKey in rec) {
      rec[camelKey] = rec[snakeKey];
    }
  }

  if ('openCash' in rec) rec.openCash = toSafeNonNegativeNumber(rec.openCash, 0);
  if ('expectedCash' in rec) rec.expectedCash = toSafeFiniteNumber(rec.expectedCash, 0);
  if ('countedCash' in rec) rec.countedCash = toSafeNullableNumber(rec.countedCash);
  if ('diff' in rec) rec.diff = toSafeNullableNumber(rec.diff);
  if ('manualOps' in rec) rec.manualOps = toSafeArray(rec.manualOps);
  if ('operations' in rec) rec.operations = toSafeArray(rec.operations);

  if (rec.metrics && typeof rec.metrics === 'object') {
    const m = { ...(rec.metrics as Record<string, unknown>) };
    for (const [k, v] of Object.entries(m)) {
      if (Array.isArray(v)) {
        m[k] = v;
      } else if (v !== null && v !== undefined && typeof v !== 'object' && typeof v !== 'boolean') {
        m[k] = toSafeFiniteNumber(v, 0);
      }
    }
    rec.metrics = m;
  }

  return rec as unknown as T;
}
