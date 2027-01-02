import { pushCloudUiSetting } from '../services/cloudConfigSync';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  resolveAllowedColumns,
  SAFE_PRODUCT_COLUMNS,
  SAFE_UNIT_COLUMNS,
  supabase,
} from '../api/client';
import type {
  RepairStatusKey,
  StaffProfile,
  StockStatusKey,
  StorePoint,
} from '../api/types';
import { usePermissions } from '../auth/permissions';
import { cleanScannedSerialOrImei, findRecordedPosSaleSerialMatches } from '../services/posSerialPromptConfig';
import { DEFAULT_SAMPLE_DATA } from '../services/printing/presets';
import type { PrintDataMap } from '../services/printing/types';
import {
  formatDateShort,
  formatDateTime,
  formatMoney,
  formatPhoneDisplay,
  fromKopeks,
  toKopeks,
} from '../utils/format';

export const WARRANTY_DEFAULTS_STORAGE_KEY = 'crm_warranty_defaults';

export interface WarrantyDefaultsConfig {
  /** Срок гарантии по умолчанию для новой техники (дней), стандарт: 365 (12 мес.) */
  newDeviceDays: number;
  /** Срок гарантии по умолчанию для Б/У техники (дней), стандарт: 30 (либо 90) */
  usedDeviceDays: number;
}

export const DEFAULT_WARRANTY_CONFIG: WarrantyDefaultsConfig = {
  newDeviceDays: 365,
  usedDeviceDays: 30,
};

const EXPIRING_SOON_DAYS = 14;

const RU_TO_EN_SCAN_MAP: Readonly<Record<string, string>> = {
  й: 'Q', ц: 'W', у: 'E', к: 'R', е: 'T', н: 'Y', г: 'U', ш: 'I', щ: 'O', з: 'P',
  ф: 'A', ы: 'S', в: 'D', а: 'F', п: 'G', р: 'H', о: 'J', л: 'K', д: 'L',
  я: 'Z', ч: 'X', с: 'C', м: 'V', и: 'B', т: 'N', ь: 'M',
};

/**
 * Очищает отсканированный или введённый IMEI / S/N от пробелов, дефисов, невидимых символов
 * и конвертирует случайный скан в русской раскладке в латиницу верхнего регистра.
 */
export function normalizeWarrantyCode(raw: string | null | undefined): string {
  const stripped = cleanScannedSerialOrImei(String(raw ?? ''));
  const cleaned = stripped
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]+/g, '')
    .replace(/[\s\-–—]+/g, '')
    .trim();

  if (!cleaned) return '';

  // Если код содержит только цифры — возвращаем цифры (например 15 цифр IMEI)
  if (/^\d+$/.test(cleaned)) {
    return cleaned;
  }

  // Если в коде нет пробелов и присутствуют буквы русской раскладки (типично для USB-сканера на RU)
  const converted = cleaned
    .split('')
    .map((ch) => RU_TO_EN_SCAN_MAP[ch.toLowerCase()] ?? ch)
    .join('')
    .toUpperCase();

  const strippedAlnum = converted.replace(/[^A-Z0-9._/]/g, '');
  // Штрихкод серийного номера на коробках Apple имеет ведущий GS1-символ 'S' + 10/12 символов S/N (не путать с Samsung SM...)
  if (
    strippedAlnum.startsWith('S') &&
    !strippedAlnum.startsWith('SM') &&
    !/^SN\d/.test(strippedAlnum) &&
    (strippedAlnum.length === 11 || strippedAlnum.length === 13) &&
    /^[A-Z0-9]+$/.test(strippedAlnum) &&
    /[A-Z]/.test(strippedAlnum.slice(1)) &&
    /\d/.test(strippedAlnum.slice(1))
  ) {
    return strippedAlnum.slice(1);
  }
  return strippedAlnum;
}

export function loadWarrantyDefaults(): WarrantyDefaultsConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_WARRANTY_CONFIG };
  try {
    const raw = window.localStorage.getItem(WARRANTY_DEFAULTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WARRANTY_CONFIG };
    const parsed = JSON.parse(raw) as Partial<WarrantyDefaultsConfig>;
    const newDays = Number(parsed.newDeviceDays);
    const usedDays = Number(parsed.usedDeviceDays);
    return {
      newDeviceDays:
        Number.isFinite(newDays) && newDays >= 1 && newDays <= 3650
          ? Math.round(newDays)
          : DEFAULT_WARRANTY_CONFIG.newDeviceDays,
      usedDeviceDays:
        Number.isFinite(usedDays) && usedDays >= 0 && usedDays <= 1825
          ? Math.round(usedDays)
          : DEFAULT_WARRANTY_CONFIG.usedDeviceDays,
    };
  } catch {
    return { ...DEFAULT_WARRANTY_CONFIG };
  }
}

export function saveWarrantyDefaults(next: WarrantyDefaultsConfig): WarrantyDefaultsConfig {
  const clean: WarrantyDefaultsConfig = {
    newDeviceDays: Math.max(1, Math.min(3650, Math.round(Number(next.newDeviceDays) || 365))),
    usedDeviceDays: Math.max(0, Math.min(1825, Math.round(Number(next.usedDeviceDays) || 30))),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(WARRANTY_DEFAULTS_STORAGE_KEY, JSON.stringify(clean));
      pushCloudUiSetting('warranty_defaults', clean);
    } catch {
      // ignore storage quota errors
    }
  }
  return clean;
}

export type WarrantyStatusKind =
  | 'active'
  | 'expiring'
  | 'expired'
  | 'refunded'
  | 'in_stock'
  | 'not_found';

export interface WarrantySaleDetails {
  saleId: string;
  saleNum: string;
  soldAt: string;
  pointId: string | null;
  pointName: string;
  cashierName: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  itemPrice: number;
  receiptTotal: number;
  saleStatus: 'done' | 'partial' | 'returned';
  isRefunded: boolean;
  refundReason: string;
  explicitWarrantyMonths: number;
  /** Строго null, если !canViewCostPrice */
  costPrice: number | null;
  /** Строго null, если !canViewCostPrice */
  marginRub: number | null;
}

export interface WarrantyStockMovementInfo {
  unitId: string | null;
  receivedAt: string | null;
  originRef: string;
  warehouseName: string;
  pointName: string;
  currentStatus: StockStatusKey;
  conditionKind: 'new' | 'used';
  conditionLabel: 'Новый' | 'Б/У';
  rawCondition: string;
  batteryHealth: number | null;
  kit: string;
  retailPrice: number;
  /** Строго null, если !canViewCostPrice */
  costPrice: number | null;
}

export interface WarrantyRepairHistoryItem {
  id: string;
  num: string;
  createdAt: string;
  closedAt: string | null;
  pointName: string;
  device: string;
  problem: string;
  diagnosis: string;
  status: RepairStatusKey;
  totalPrice: number;
  isWarrantyRepair: boolean;
}

export interface WarrantyDeviceSummary {
  model: string;
  code: string;
  conditionKind: 'new' | 'used';
  conditionLabel: 'Новый' | 'Б/У';
  rawCondition: string;
  batteryHealth: number | null;
  kit: string;
}

export interface WarrantyDossier {
  normalizedCode: string;
  status: WarrantyStatusKind;
  statusTitle: string;
  statusSubtitle: string;
  warrantyTermLabel: string;
  warrantyDaysTotal: number | null;
  daysRemaining: number | null;
  soldAt: string | null;
  expiresAt: string | null;
  device: WarrantyDeviceSummary | null;
  sale: WarrantySaleDetails | null;
  stockMovement: WarrantyStockMovementInfo | null;
  repairs: WarrantyRepairHistoryItem[];
}

export interface PendingWarrantyRepairDraft {
  source?: 'stock' | 'warranty';
  customerName: string;
  customerPhone: string;
  device: string;
  imei: string;
  kit: string;
  warrantyNote: string;
}

interface RawWarrantyLookupPayload {
  normalizedCode: string;
  device: WarrantyDeviceSummary | null;
  sale: WarrantySaleDetails | null;
  stockMovement: WarrantyStockMovementInfo | null;
  repairs: WarrantyRepairHistoryItem[];
}

const EXTENDED_WARRANTY_SALE_ITEM_COLS =
  'id,sale_id,product_id,unit_id,name,kind,serial,qty,price,line_discount,warranty_months,condition,battery_health,kit';
const MINIMAL_WARRANTY_SALE_ITEM_COLS =
  'id,sale_id,product_id,name,kind,serial,qty,price,line_discount,warranty_months';

function isUsedConditionText(raw: string | null | undefined): boolean {
  const val = String(raw ?? '').trim().toLowerCase();
  if (!val) return false;
  if (val === 'new' || val === 'новый' || val === 'новое' || val === 'новая') {
    return false;
  }
  return (
    val === 'used' ||
    val === 'bu' ||
    val === 'b/u' ||
    val.includes('б/у') ||
    val.includes('б.у') ||
    val.includes('трейд') ||
    val.includes('trade') ||
    val.includes('отличн') ||
    val.includes('хорош') ||
    val.includes('идеал') ||
    val.startsWith('grade')
  );
}

function normalizeRepairStatus(raw: unknown): RepairStatusKey {
  const s = String(raw ?? 'new') as RepairStatusKey;
  const valid: ReadonlySet<RepairStatusKey> = new Set([
    'new',
    'diag',
    'approve',
    'work',
    'parts',
    'ready',
    'done',
    'cancel',
  ]);
  return valid.has(s) ? s : 'new';
}

function normalizeStockStatus(raw: unknown): StockStatusKey {
  const s = String(raw ?? 'in_stock') as StockStatusKey;
  const valid: ReadonlySet<StockStatusKey> = new Set([
    'in_stock',
    'reserved',
    'in_repair',
    'sold',
    'in_transit',
  ]);
  return valid.has(s) ? s : 'in_stock';
}

async function fetchSingleItemCostSafe(
  saleItemId: number | null,
  unitId: string | null,
  productId: string | null,
): Promise<number | null> {
  if (saleItemId && saleItemId > 0) {
    try {
      const { data, error } = await supabase.rpc('costs_sale_items');
      if (!error && Array.isArray(data)) {
        const matched = (data as Array<{ id?: number | string; cost?: number | null }>).find(
          (r) => String(r.id) === String(saleItemId),
        );
        if (matched?.cost != null) return Number(matched.cost);
      }
    } catch {
      // ignore RPC unavailability
    }
  }
  if (unitId) {
    try {
      const { data, error } = await supabase.rpc('costs_units');
      if (!error && Array.isArray(data)) {
        const matched = (data as Array<{ id?: string; cost?: number | null }>).find(
          (r) => String(r.id) === unitId,
        );
        if (matched?.cost != null) return Number(matched.cost);
      }
    } catch {
      // ignore
    }
  }
  if (productId) {
    try {
      const { data, error } = await supabase.rpc('costs_products');
      if (!error && Array.isArray(data)) {
        const matched = (data as Array<{ id?: string; cost?: number | null }>).find(
          (r) => String(r.id) === productId,
        );
        if (matched?.cost != null) return Number(matched.cost);
      }
    } catch {
      // ignore
    }
  }
  return null;
}

async function fetchWarrantyRawPayload(params: {
  normalizedCode: string;
  allowCost: boolean;
  stores: StorePoint[];
  staff: StaffProfile;
}): Promise<RawWarrantyLookupPayload> {
  const { normalizedCode, allowCost, stores, staff } = params;
  const safeToken = normalizedCode.replace(/[^A-Z0-9._/]/gi, '');
  if (!safeToken) {
    return {
      normalizedCode,
      device: null,
      sale: null,
      stockMovement: null,
      repairs: [],
    };
  }

  const cols = await resolveAllowedColumns();
  const unitSelect = cols.units || SAFE_UNIT_COLUMNS;
  const productSelect = cols.products || SAFE_PRODUCT_COLUMNS;
  const saleItemSelect = cols.sale_items || EXTENDED_WARRANTY_SALE_ITEM_COLS;

  const pointNameById = new Map<string, string>(stores.map((pt) => [pt.id, pt.name]));

  // 1. Поиск серийного экземпляра на складе (units)
  const fetchUnitsSafe = async (): Promise<Array<Record<string, unknown>>> => {
    const primary = await supabase
      .from('units')
      .select(unitSelect)
      .or(`imei.ilike.%${safeToken}%,imei2.ilike.%${safeToken}%,serial_no.ilike.%${safeToken}%`)
      .order('created_at', { ascending: false })
      .limit(5);
    if (!primary.error && Array.isArray(primary.data)) {
      return primary.data as unknown as Array<Record<string, unknown>>;
    }
    const fallback = await supabase
      .from('units')
      .select(SAFE_UNIT_COLUMNS)
      .or(`imei.ilike.%${safeToken}%,serial_no.ilike.%${safeToken}%`)
      .order('created_at', { ascending: false })
      .limit(5);
    return Array.isArray(fallback.data)
      ? (fallback.data as unknown as Array<Record<string, unknown>>)
      : [];
  };

  // 2. Поиск всех ремонтов по этому IMEI / S/N
  const fetchRepairsSafe = async (): Promise<Array<Record<string, unknown>>> => {
    const res = await supabase
      .from('repairs')
      .select(
        'id,num,point_id,customer_id,device,imei,problem,diagnosis,status,estimate,approved_sum,final_price,warranty_days,created_at,closed_at',
      )
      .ilike('imei', `%${safeToken}%`)
      .order('created_at', { ascending: false })
      .limit(25);
    return !res.error && Array.isArray(res.data)
      ? (res.data as Array<Record<string, unknown>>)
      : [];
  };

  const [unitRows, rawRepairs, pointsRes, warehousesRes] = await Promise.all([
    fetchUnitsSafe(),
    fetchRepairsSafe(),
    stores.length === 0
      ? supabase
          .from('points')
          .select('id,name')
          .then(
            (r) => (Array.isArray(r.data) ? (r.data as Array<{ id?: string; name?: string }>) : []),
            () => [] as Array<{ id?: string; name?: string }>,
          )
      : Promise.resolve([] as Array<{ id?: string; name?: string }>),
    supabase
      .from('warehouses')
      .select('id,name,point_id')
      .then(
        (r) =>
          Array.isArray(r.data)
            ? (r.data as Array<{ id?: string; name?: string; point_id?: string | null }>)
            : [],
        () => [] as Array<{ id?: string; name?: string; point_id?: string | null }>,
      ),
  ]);

  for (const pt of pointsRes) {
    if (pt.id && pt.name && !pointNameById.has(pt.id)) {
      pointNameById.set(pt.id, pt.name);
    }
  }

  const whMap = new Map<string, { name: string; pointId: string | null }>();
  for (const wh of warehousesRes) {
    if (wh.id) {
      whMap.set(wh.id, {
        name: String(wh.name ?? 'Склад'),
        pointId: wh.point_id ? String(wh.point_id) : null,
      });
    }
  }

  const matchedUnit = unitRows[0] ?? null;
  const matchedUnitId = matchedUnit?.id ? String(matchedUnit.id) : null;
  const unitProductId = matchedUnit?.product_id ? String(matchedUnit.product_id) : null;

  // 3. Поиск строк продажи в чеках POS (по serial ИЛИ по unit_id)
  const fetchSaleItemsSafe = async (): Promise<Array<Record<string, unknown>>> => {
    const orParts = [`serial.ilike.%${safeToken}%`];
    if (matchedUnitId) {
      orParts.push(`unit_id.eq.${matchedUnitId}`);
    }
    const primary = await supabase
      .from('sale_items')
      .select(saleItemSelect)
      .or(orParts.join(','))
      .order('id', { ascending: false })
      .limit(10);
    if (!primary.error && Array.isArray(primary.data)) {
      return primary.data as unknown as Array<Record<string, unknown>>;
    }
    const fallback = await supabase
      .from('sale_items')
      .select(MINIMAL_WARRANTY_SALE_ITEM_COLS)
      .ilike('serial', `%${safeToken}%`)
      .order('id', { ascending: false })
      .limit(10);
    return Array.isArray(fallback.data)
      ? (fallback.data as unknown as Array<Record<string, unknown>>)
      : [];
  };

  const saleItemsRows = await fetchSaleItemsSafe();
  let localPosSerialMatch =
    saleItemsRows.length === 0 ? (findRecordedPosSaleSerialMatches(safeToken)[0] ?? null) : null;
  if (saleItemsRows.length === 0 && !localPosSerialMatch && safeToken.length >= 4) {
    const cloudSerialTasks = await supabase
      .from('tasks')
      .select('note')
      .eq('ref_type', 'sale_serial')
      .ilike('title', `%${safeToken}%`)
      .order('created_at', { ascending: false })
      .limit(10)
      .then(
        (r) => (!r.error && Array.isArray(r.data) ? (r.data as Array<{ note?: string }>) : []),
        () => [],
      );
    const normWanted = safeToken.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    for (const taskRow of cloudSerialTasks) {
      if (!taskRow.note) continue;
      try {
        const parsedRec = JSON.parse(String(taskRow.note));
        if (parsedRec?.saleId && Array.isArray(parsedRec.lines)) {
          const hitLine = parsedRec.lines.find(
            (ln: { serial?: string }) =>
              String(ln.serial ?? '').replace(/[^A-Z0-9]/gi, '').toUpperCase().includes(normWanted),
          );
          if (hitLine) {
            localPosSerialMatch = { record: parsedRec, line: hitLine };
            break;
          }
        }
      } catch {
        // ignore invalid json
      }
    }
  }

  let latestSaleItem: Record<string, unknown> | null = saleItemsRows[0] ?? null;
  if (!latestSaleItem && localPosSerialMatch) {
    let dbSaleItems: Array<Record<string, unknown>> = [];
    try {
      const bySaleRes = await supabase
        .from('sale_items')
        .select(saleItemSelect)
        .eq('sale_id', localPosSerialMatch.record.saleId)
        .order('id', { ascending: true });
      if (!bySaleRes.error && Array.isArray(bySaleRes.data)) {
        dbSaleItems = bySaleRes.data as unknown as Array<Record<string, unknown>>;
      }
    } catch {
      // fallback to local snapshot below
    }
    const matchedDbRow =
      dbSaleItems.find(
        (r) =>
          (localPosSerialMatch.line.productId &&
            String(r.product_id ?? '') === localPosSerialMatch.line.productId) ||
          String(r.name ?? '').trim().toLowerCase() ===
            localPosSerialMatch.line.name.trim().toLowerCase(),
      ) ?? null;

    latestSaleItem = matchedDbRow
      ? {
          ...matchedDbRow,
          serial: localPosSerialMatch.line.serial,
        }
      : {
          id: 0,
          sale_id: localPosSerialMatch.record.saleId,
          product_id: localPosSerialMatch.line.productId,
          unit_id: null,
          name: localPosSerialMatch.line.name,
          kind: 'goods',
          serial: localPosSerialMatch.line.serial,
          qty: localPosSerialMatch.line.qty,
          price: localPosSerialMatch.line.price,
          line_discount: localPosSerialMatch.line.discount,
          warranty_months: 0,
        };
  }

  const targetProductId =
    (latestSaleItem?.product_id ? String(latestSaleItem.product_id) : null) || unitProductId;

  const productRow = targetProductId
    ? await supabase
        .from('products')
        .select(productSelect)
        .eq('id', targetProductId)
        .maybeSingle()
        .then(
          (r) => (!r.error && r.data ? (r.data as unknown as Record<string, unknown>) : null),
          () => null,
        )
    : null;

  // Сборка информации о складском движении (если unit найден)
  let stockMovement: WarrantyStockMovementInfo | null = null;
  if (matchedUnit) {
    const whId = String(matchedUnit.warehouse_id ?? '');
    const whInfo = whMap.get(whId);
    const ptId = whInfo?.pointId ?? null;
    const ptName = (ptId && pointNameById.get(ptId)) || whInfo?.name || 'Склад';
    const rawCond = String(
      matchedUnit.condition || productRow?.condition || '',
    ).trim();
    const isUsed =
      isUsedConditionText(rawCond) ||
      isUsedConditionText(String(productRow?.name ?? ''));
    const inlineUnitCost =
      allowCost && matchedUnit.cost != null
        ? Number(matchedUnit.cost)
        : allowCost && productRow?.cost != null
          ? Number(productRow.cost)
          : null;

    stockMovement = {
      unitId: matchedUnitId,
      receivedAt: matchedUnit.created_at ? String(matchedUnit.created_at) : null,
      originRef: String(matchedUnit.origin_ref ?? '').trim(),
      warehouseName: whInfo?.name || 'Склад',
      pointName: ptName,
      currentStatus: normalizeStockStatus(matchedUnit.status),
      conditionKind: isUsed ? 'used' : 'new',
      conditionLabel: isUsed ? 'Б/У' : 'Новый',
      rawCondition: rawCond || (isUsed ? 'Б/У' : 'Новый'),
      batteryHealth:
        matchedUnit.battery_health != null ? Number(matchedUnit.battery_health) : null,
      kit: String(matchedUnit.kit ?? '').trim(),
      retailPrice: Number(matchedUnit.price ?? productRow?.price ?? 0),
      costPrice: allowCost ? inlineUnitCost : null,
    };
  }

  // 4. Загрузка чека продажи, покупателя, кассира и возвратов (если продажа найдена)
  let saleDetails: WarrantySaleDetails | null = null;

  if (latestSaleItem) {
    const saleId = String(latestSaleItem.sale_id ?? '');
    const saleItemId = Number(latestSaleItem.id ?? 0);

    const [saleRow, returnsRows] = await Promise.all([
      saleId
        ? supabase
            .from('sales')
            .select(
              'id,num,point_id,warehouse_id,shift_id,customer_id,subtotal,discount,tradein_amount,total,status,staff_id,created_at',
            )
            .eq('id', saleId)
            .maybeSingle()
            .then(
              (r) => (!r.error && r.data ? (r.data as Record<string, unknown>) : null),
              () => null,
            )
        : Promise.resolve(null),
      saleId
        ? supabase
            .from('returns')
            .select('id,num,sale_id,amount,reason,note,is_defect,created_at,return_items(sale_item_id,qty)')
            .eq('sale_id', saleId)
            .order('created_at', { ascending: false })
            .then(
              (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
              () => [] as Array<Record<string, unknown>>,
            )
        : Promise.resolve([] as Array<Record<string, unknown>>),
    ]);

    const effectiveSaleRow: Record<string, unknown> | null =
      saleRow ??
      (localPosSerialMatch && localPosSerialMatch.record.saleId === saleId
        ? {
            id: localPosSerialMatch.record.saleId,
            num: localPosSerialMatch.record.saleNum,
            point_id: localPosSerialMatch.record.pointId || null,
            warehouse_id: null,
            shift_id: null,
            customer_id: null,
            subtotal: localPosSerialMatch.record.total,
            discount: 0,
            tradein_amount: 0,
            total: localPosSerialMatch.record.total,
            status: 'done',
            staff_id: null,
            created_at: localPosSerialMatch.record.soldAt,
          }
        : null);

    if (effectiveSaleRow) {
      const saleRow = effectiveSaleRow;
      const customerId = saleRow.customer_id ? String(saleRow.customer_id) : null;
      const cashierId = saleRow.staff_id ? String(saleRow.staff_id) : null;

      const [customerRow, cashierName, resolvedCost] = await Promise.all([
        customerId
          ? supabase
              .from('customers')
              .select('id,name,phone')
              .eq('id', customerId)
              .maybeSingle()
              .then(
                (r) =>
                  !r.error && r.data
                    ? (r.data as { id?: string; name?: string; phone?: string })
                    : null,
                () => null,
              )
          : Promise.resolve(null),
        cashierId
          ? cashierId === staff.id
            ? Promise.resolve(staff.fullName)
            : supabase
                .from('staff')
                .select('id,full_name')
                .eq('id', cashierId)
                .maybeSingle()
                .then(
                  (r) =>
                    !r.error && r.data
                      ? String((r.data as { full_name?: string }).full_name || 'Кассир')
                      : 'Кассир',
                  () => 'Кассир',
                )
          : Promise.resolve('Кассир'),
        allowCost
          ? latestSaleItem.cost != null
            ? Promise.resolve(Number(latestSaleItem.cost))
            : stockMovement?.costPrice != null
              ? Promise.resolve(stockMovement.costPrice)
              : fetchSingleItemCostSafe(saleItemId, matchedUnitId, targetProductId)
          : Promise.resolve(null),
      ]);

      const soldQty = Math.max(1, Number(latestSaleItem.qty ?? 1));
      const unitPrice = Number(latestSaleItem.price ?? 0);
      const lineDiscount = Number(latestSaleItem.line_discount ?? 0);
      const itemNetRub = fromKopeks(
        Math.max(0, toKopeks(unitPrice) * soldQty - toKopeks(lineDiscount)),
      );

      let returnedQtyForLine = 0;
      let totalReturnedAmountK = 0;
      let anyReturnItemsPresent = false;
      const refundReasons: string[] = [];

      for (const ret of returnsRows) {
        totalReturnedAmountK += toKopeks(Number(ret.amount ?? 0));
        const reasonStr = [String(ret.reason ?? '').trim(), String(ret.note ?? '').trim()]
          .filter(Boolean)
          .join(' — ');
        if (reasonStr) refundReasons.push(reasonStr);

        const rItems = Array.isArray(ret.return_items)
          ? (ret.return_items as Array<{ sale_item_id?: number; qty?: number }>)
          : [];
        for (const ri of rItems) {
          anyReturnItemsPresent = true;
          if (Number(ri.sale_item_id ?? 0) === saleItemId) {
            returnedQtyForLine += Number(ri.qty ?? 0);
          }
        }
      }

      const rawSaleStatus = String(saleRow.status ?? 'done');
      const saleStatus: WarrantySaleDetails['saleStatus'] =
        rawSaleStatus === 'returned' || rawSaleStatus === 'partial' ? rawSaleStatus : 'done';

      const receiptTotal = Number(saleRow.total ?? 0);
      const fullReceiptMoneyRefunded =
        !anyReturnItemsPresent &&
        totalReturnedAmountK > 0 &&
        totalReturnedAmountK >= toKopeks(receiptTotal);

      const isRefunded =
        saleStatus === 'returned' ||
        returnedQtyForLine >= soldQty ||
        fullReceiptMoneyRefunded;

      const salePtId =
        (saleRow.point_id ? String(saleRow.point_id) : null) ??
        whMap.get(String(saleRow.warehouse_id ?? ''))?.pointId ??
        null;
      const salePointName = (salePtId && pointNameById.get(salePtId)) || 'Магазин iCase';

      const itemWarrantyMonths = Math.max(0, Number(latestSaleItem.warranty_months ?? 0));
      const safeCost = allowCost && resolvedCost != null ? resolvedCost : null;
      const safeMargin =
        allowCost && safeCost != null
          ? fromKopeks(toKopeks(itemNetRub) - toKopeks(safeCost) * soldQty)
          : null;

      if (stockMovement && allowCost && stockMovement.costPrice == null && safeCost != null) {
        stockMovement.costPrice = safeCost;
      }

      saleDetails = {
        saleId: String(saleRow.id),
        saleNum: String(saleRow.num ?? String(saleRow.id).slice(0, 8).toUpperCase()),
        soldAt: String(saleRow.created_at ?? ''),
        pointId: salePtId,
        pointName: salePointName,
        cashierName,
        customerId,
        customerName:
          String(customerRow?.name ?? localPosSerialMatch?.record.customerName ?? '').trim() ||
          'Розничный покупатель',
        customerPhone: customerRow?.phone
          ? formatPhoneDisplay(customerRow.phone)
          : localPosSerialMatch?.record.customerPhone || '',
        itemPrice: itemNetRub,
        receiptTotal,
        saleStatus,
        isRefunded,
        refundReason: refundReasons[0] || '',
        explicitWarrantyMonths: itemWarrantyMonths,
        costPrice: safeCost,
        marginRub: safeMargin,
      };
    }
  }

  // 5. Собираем единую сводку об устройстве (приоритет: строка чека -> складской unit -> продукт -> ремонт)
  let device: WarrantyDeviceSummary | null = null;
  if (latestSaleItem || stockMovement || productRow || rawRepairs.length > 0) {
    const modelName = String(
      latestSaleItem?.name ||
        productRow?.name ||
        rawRepairs[0]?.device ||
        'Устройство',
    ).trim();

    const rawCond = String(
      latestSaleItem?.condition ||
        stockMovement?.rawCondition ||
        productRow?.condition ||
        '',
    ).trim();

    const isUsed =
      stockMovement?.conditionKind === 'used' ||
      isUsedConditionText(rawCond) ||
      /(?:^|[\s([•·/-])(б\/у|б\.у\.|used|trade-in|трейд-ин)(?:$|[\s)\]•·,.-])/i.test(modelName);

    const battery =
      latestSaleItem?.battery_health != null
        ? Number(latestSaleItem.battery_health)
        : stockMovement?.batteryHealth ??
          (productRow?.battery_health != null ? Number(productRow.battery_health) : null);

    const kit = String(
      latestSaleItem?.kit || stockMovement?.kit || productRow?.kit || '',
    ).trim();

    const canonicalCode = String(
      latestSaleItem?.serial ||
        matchedUnit?.imei ||
        matchedUnit?.serial_no ||
        rawRepairs[0]?.imei ||
        normalizedCode,
    ).trim();

    device = {
      model: modelName,
      code: canonicalCode || normalizedCode,
      conditionKind: isUsed ? 'used' : 'new',
      conditionLabel: isUsed ? 'Б/У' : 'Новый',
      rawCondition: rawCond || (isUsed ? 'Б/У' : 'Новый'),
      batteryHealth: battery && battery > 0 ? battery : null,
      kit,
    };
  }

  // 6. История ремонтов по IMEI / S/N
  const repairs: WarrantyRepairHistoryItem[] = rawRepairs.map((r) => {
    const ptId = r.point_id ? String(r.point_id) : null;
    const status = normalizeRepairStatus(r.status);
    const finalPrice = Number(r.final_price ?? 0);
    const approvedSum = r.approved_sum != null ? Number(r.approved_sum) : 0;
    const estimate = Number(r.estimate ?? 0);
    const totalPrice =
      status === 'done'
        ? finalPrice
        : finalPrice > 0
          ? finalPrice
          : approvedSum > 0
            ? approvedSum
            : estimate;
    const problem = String(r.problem ?? '').trim();
    const diagnosis = String(r.diagnosis ?? '').trim();
    const isWarrantyRepair =
      /гарант/i.test(problem) ||
      /гарант/i.test(diagnosis) ||
      (status === 'done' && finalPrice === 0 && estimate === 0);

    return {
      id: String(r.id ?? ''),
      num: String(r.num ?? ''),
      createdAt: String(r.created_at ?? ''),
      closedAt: r.closed_at ? String(r.closed_at) : null,
      pointName: (ptId && pointNameById.get(ptId)) || 'Сервисный центр',
      device: String(r.device ?? 'Устройство'),
      problem,
      diagnosis,
      status,
      totalPrice: Math.max(0, totalPrice),
      isWarrantyRepair,
    };
  });

  return {
    normalizedCode,
    device,
    sale: saleDetails,
    stockMovement,
    repairs,
  };
}

function formatWarrantyTermHuman(months: number, days: number): string {
  if (months > 0) {
    if (months === 12) return '12 мес. (1 год)';
    if (months === 24) return '24 мес. (2 года)';
    return `${months} мес.`;
  }
  if (days === 365) return '12 мес. (365 дн.)';
  return `${days} дн.`;
}

export function evaluateWarrantyDossier(
  raw: RawWarrantyLookupPayload,
  defaults: WarrantyDefaultsConfig,
): WarrantyDossier {
  const { normalizedCode, device, sale, stockMovement, repairs } = raw;

  // 1. Продажа найдена, но по устройству был оформлен возврат
  if (sale && sale.isRefunded) {
    return {
      normalizedCode,
      status: 'refunded',
      statusTitle: 'По устройству был возврат',
      statusSubtitle: `Чек №${sale.saleNum} от ${formatDateShort(sale.soldAt)}${
        sale.refundReason ? ` · Причина: ${sale.refundReason}` : ' · Гарантийные обязательства аннулированы'
      }`,
      warrantyTermLabel: 'Возврат товара',
      warrantyDaysTotal: null,
      daysRemaining: null,
      soldAt: sale.soldAt,
      expiresAt: null,
      device,
      sale,
      stockMovement,
      repairs,
    };
  }

  // 2. Действующая продажа найдена -> рассчитываем точную дату окончания и остаток дней
  if (sale && sale.soldAt && !Number.isNaN(Date.parse(sale.soldAt))) {
    const soldDate = new Date(sale.soldAt);
    const isUsed = device?.conditionKind === 'used';
    const explicitMonths = sale.explicitWarrantyMonths;

    const expiryDate = new Date(
      soldDate.getFullYear(),
      soldDate.getMonth(),
      soldDate.getDate(),
      23,
      59,
      59,
      999,
    );

    let appliedDaysTotal = 0;
    let termLabel = '';

    if (explicitMonths > 0) {
      expiryDate.setMonth(expiryDate.getMonth() + explicitMonths);
      appliedDaysTotal = Math.max(
        1,
        Math.round(
          (new Date(expiryDate.getFullYear(), expiryDate.getMonth(), expiryDate.getDate()).getTime() -
            new Date(soldDate.getFullYear(), soldDate.getMonth(), soldDate.getDate()).getTime()) /
            86_400_000,
        ),
      );
      termLabel = formatWarrantyTermHuman(explicitMonths, appliedDaysTotal);
    } else {
      const ruleDays = isUsed ? defaults.usedDeviceDays : defaults.newDeviceDays;
      appliedDaysTotal = Math.max(0, ruleDays);
      expiryDate.setDate(expiryDate.getDate() + appliedDaysTotal);
      termLabel = formatWarrantyTermHuman(0, appliedDaysTotal);
    }

    const now = new Date();
    const todayDayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const expiryDayStart = new Date(
      expiryDate.getFullYear(),
      expiryDate.getMonth(),
      expiryDate.getDate(),
      0,
      0,
      0,
      0,
    );

    const daysRemaining =
      appliedDaysTotal <= 0
        ? -1
        : Math.round((expiryDayStart.getTime() - todayDayStart.getTime()) / 86_400_000);

    const expiresAtIso = expiryDate.toISOString();
    const soldDateText = formatDateShort(sale.soldAt);
    const expiresDateText = formatDateShort(expiresAtIso);

    if (daysRemaining < 0) {
      return {
        normalizedCode,
        status: 'expired',
        statusTitle: `Гарантия истекла ${expiresDateText}`,
        statusSubtitle: `Продано ${soldDateText} по чеку №${sale.saleNum} · Срок гарантии: ${termLabel} (просрочено на ${Math.abs(daysRemaining)} дн.)`,
        warrantyTermLabel: termLabel,
        warrantyDaysTotal: appliedDaysTotal,
        daysRemaining,
        soldAt: sale.soldAt,
        expiresAt: expiresAtIso,
        device,
        sale,
        stockMovement,
        repairs,
      };
    }

    if (daysRemaining <= EXPIRING_SOON_DAYS) {
      return {
        normalizedCode,
        status: 'expiring',
        statusTitle:
          daysRemaining === 0
            ? 'Истекает через 0 дн. (последний день)'
            : `Истекает через ${daysRemaining} дн.`,
        statusSubtitle: `Продано ${soldDateText} по чеку №${sale.saleNum} · Действует до ${expiresDateText} (${termLabel})`,
        warrantyTermLabel: termLabel,
        warrantyDaysTotal: appliedDaysTotal,
        daysRemaining,
        soldAt: sale.soldAt,
        expiresAt: expiresAtIso,
        device,
        sale,
        stockMovement,
        repairs,
      };
    }

    return {
      normalizedCode,
      status: 'active',
      statusTitle: `Гарантия активна • осталось ${daysRemaining} дн.`,
      statusSubtitle: `Продано ${soldDateText} по чеку №${sale.saleNum} · Действует до ${expiresDateText} (${termLabel})`,
      warrantyTermLabel: termLabel,
      warrantyDaysTotal: appliedDaysTotal,
      daysRemaining,
      soldAt: sale.soldAt,
      expiresAt: expiresAtIso,
      device,
      sale,
      stockMovement,
      repairs,
    };
  }

  // 3. Продажи нет, но устройство числится на складе магазина
  if (stockMovement && stockMovement.currentStatus !== 'sold') {
    return {
      normalizedCode,
      status: 'in_stock',
      statusTitle: 'Устройство на складе (не продано)',
      statusSubtitle: `${stockMovement.pointName} · ${stockMovement.warehouseName}${
        stockMovement.receivedAt ? ` · Поступило ${formatDateShort(stockMovement.receivedAt)}` : ''
      }`,
      warrantyTermLabel: 'Отсчёт с момента продажи',
      warrantyDaysTotal: null,
      daysRemaining: null,
      soldAt: null,
      expiresAt: null,
      device,
      sale: null,
      stockMovement,
      repairs,
    };
  }

  // 4. Не найдено в базе продаж и остатков
  return {
    normalizedCode,
    status: 'not_found',
    statusTitle: 'Устройство не найдено в базе продаж',
    statusSubtitle:
      repairs.length > 0
        ? `Продажа через кассу не найдена, но обнаружено обращений в сервис: ${repairs.length}`
        : `По коду «${normalizedCode}» нет проведённых чеков и складских карточек в CRM`,
    warrantyTermLabel: '—',
    warrantyDaysTotal: null,
    daysRemaining: null,
    soldAt: null,
    expiresAt: null,
    device,
    sale: null,
    stockMovement: null,
    repairs,
  };
}

export function buildDuplicateWarrantyPrintData(
  dossier: WarrantyDossier,
  fallbackStore?: StorePoint | null,
): PrintDataMap {
  const sale = dossier.sale;
  const dev = dossier.device;
  const code = (dev?.code || dossier.normalizedCode || '000000000000000').trim();
  const storeTitle = sale?.pointName || fallbackStore?.name || 'Магазин';

  return {
    ...DEFAULT_SAMPLE_DATA,
    model: dev?.model || 'Устройство',
    memory: '',
    color: '',
    condition: dev?.conditionKind === 'used' ? `Б/У (${dev.rawCondition})` : 'Новый (оригинал)',
    battery: dev?.batteryHealth != null ? `АКБ ${dev.batteryHealth}%` : '',
    imei: code,
    barcode_imei: code.replace(/\s+/g, '') || '000000000000000',
    price: formatMoney(sale?.itemPrice ?? dossier.stockMovement?.retailPrice ?? 0),
    total_sum: formatMoney(sale?.itemPrice ?? dossier.stockMovement?.retailPrice ?? 0),
    old_price: '',
    store_name: `iCase · ${storeTitle}`,
    store_address: fallbackStore?.address || '',
    store_phone: fallbackStore?.phone || '',
    date: sale?.soldAt ? formatDateTime(sale.soldAt) : formatDateTime(new Date().toISOString()),
    doc_number: sale?.saleNum ? `Чек №${sale.saleNum} (Дубликат)` : 'Дубликат талона',
    client_name: sale?.customerName || 'Частный покупатель',
    client_phone: sale?.customerPhone || '—',
    warranty_period: dossier.warrantyTermLabel,
    warranty: dossier.warrantyTermLabel,
    completeness: dev?.kit ? `Комплект: ${dev.kit}` : 'Стандартная комплектация',
  };
}

export interface UseWarrantyLookupOptions {
  staff: StaffProfile;
  stores?: StorePoint[];
  defaults?: WarrantyDefaultsConfig;
}

export function useWarrantyLookup(query: string, options: UseWarrantyLookupOptions) {
  const perms = usePermissions(options.staff);
  const allowCost = perms.canViewCostPrice;
  const normalizedCode = useMemo(() => normalizeWarrantyCode(query), [query]);
  const activeDefaults = useMemo(
    () => options.defaults ?? loadWarrantyDefaults(),
    [options.defaults],
  );

  const rawQuery = useQuery({
    queryKey: ['warranty-lookup', normalizedCode, options.staff.id, perms.role ?? 'seller', allowCost],
    queryFn: () =>
      fetchWarrantyRawPayload({
        normalizedCode,
        allowCost,
        stores: options.stores ?? [],
        staff: options.staff,
      }),
    enabled: normalizedCode.length >= 4,
    staleTime: 15_000,
  });

  const dossier = useMemo<WarrantyDossier | null>(() => {
    if (!normalizedCode || normalizedCode.length < 4 || !rawQuery.data) return null;
    return evaluateWarrantyDossier(rawQuery.data, activeDefaults);
  }, [normalizedCode, rawQuery.data, activeDefaults]);

  return {
    normalizedCode,
    dossier,
    isLoading: normalizedCode.length >= 4 && rawQuery.isLoading,
    isFetching: rawQuery.isFetching,
    isError: rawQuery.isError,
    error: rawQuery.error,
    refetch: rawQuery.refetch,
  };
}
