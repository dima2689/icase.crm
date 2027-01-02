import { isFeatureEnabled } from '../core/flags/featureFlags';
import { queryKeys, invalidateChange } from '../core/workspace/queryKeys';
import { classifyWarehouseZone } from '../hooks/useVisibleLocations';
import { normalizeApiStockRow } from '../core/api';
import {
  areColorsEquivalent,
  composeCanonicalDeviceProductName,
  extractColorFromText,
  extractStorageFromText,
} from '../services/stock/tacDatabase';
import { normalizeCatalogCategoryLabel } from '../utils/categoryLabel';
import { withOfflineQueryFallback } from '../utils/offlineCache';
import { triggerWooSyncInBackground } from './woo';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { evaluatePermissions, normalizeUserRole } from '../auth/permissions';
import { uploadCompressedPhotoToBucket } from '../utils/imageCompression';
import { cleanImeiDigits, generateUuid, toKopeks } from '../utils/format';
import {
  fetchAllPostgrestRows,
  mapBackendError,
  safeFetchAllPostgrestRows,
  resolveAllowedColumns,
  SAFE_PRODUCT_COLUMNS,
  SAFE_UNIT_COLUMNS,
  supabase,
} from './client';
import {
  canViewCost,
  type CategoryRecord,
  type CreateCatalogCategoryInput,
  CreateProductInput,
  type ImeiHistoryDetails,
  type ImeiTimelineEvent,
  type ReceiveStockInput,
  type StaffProfile,
  type StockDocTypeKey,
  type StockDocumentLineRecord,
  type StockDocumentUnitSnapshot,
  type StockDocumentRecord,
  type StockListResponse,
  type StockRow,
  type StockStatusKey,
  type SubmitInventoryAuditInput,
  type SubmitInventoryAuditResult,
  type SupplierRecord,
  type TransferStockInput,
  type UploadedDevicePhoto,
  type WarehouseRecord,
} from './types';

const DOC_PHOTOS_BUCKET = 'doc-photos';
const VALID_STATUSES = new Set<StockStatusKey>(['in_stock', 'reserved', 'in_repair', 'sold', 'in_transit']);

function normalizeUnitStatus(raw: string): StockStatusKey {
  if (VALID_STATUSES.has(raw as StockStatusKey)) {
    return raw as StockStatusKey;
  }
  return 'sold';
}

function isUsedConditionText(cond: string, catIsUsed = false): boolean {
  if (catIsUsed) return true;
  const lower = cond.trim().toLowerCase();
  return lower.startsWith('б/у') || lower.includes('бу') || lower.includes('восстанов') || lower.includes('запчаст');
}

async function readProtectedCostMap(fnName: 'costs_products' | 'costs_units'): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const { data, error } = await supabase.rpc(fnName);
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{ id?: string; cost?: number | null }>) {
        if (row.id && row.cost != null) {
          map.set(String(row.id), Number(row.cost));
        }
      }
    }
  } catch {
    // Безопасный fallback, если у роли нет доступа к функции себестоимости
  }
  return map;
}


export function inferProductCatalogAttributes(
  rawName: string,
  explicitMemory?: string | null,
  explicitColor?: string | null,
): {
  brand: string | null;
  model: string | null;
  memory: string | null;
  color: string | null;
} {
  const clean = rawName.trim();
  if (!clean) {
    return { brand: null, model: null, memory: null, color: null };
  }

  const lower = clean.toLowerCase();
  let brand: string | null = null;
  const brandRules: Array<[RegExp, string]> = [
    [/\b(apple|iphone|ipad|macbook|airpods|apple\s*watch|imac|mac\s*mini|airtag|magsafe)\b/i, 'Apple'],
    [/\b(samsung|galaxy)\b/i, 'Samsung'],
    [/\b(dyson|airwrap|supersonic|airstrait)\b/i, 'Dyson'],
    [/\b(xiaomi|redmi|poco)\b/i, 'Xiaomi'],
    [/\b(sony|playstation|ps5|dualsense|wh-1000|wf-1000)\b/i, 'Sony'],
    [/\b(google|pixel)\b/i, 'Google'],
    [/(?<![a-zа-яё0-9])(yandex|яндекс)(?![a-zа-яё0-9])/iu, 'Яндекс'],
    [/\b(jbl)\b/i, 'JBL'],
    [/\b(marshall)\b/i, 'Marshall'],
    [/\b(garmin)\b/i, 'Garmin'],
    [/\b(gopro)\b/i, 'GoPro'],
    [/\b(dji)\b/i, 'DJI'],
    [/\b(valve|steam\s*deck)\b/i, 'Valve'],
    [/\b(nintendo|switch)\b/i, 'Nintendo'],
    [/\b(pitaka)\b/i, 'Pitaka'],
    [/\b(anker)\b/i, 'Anker'],
    [/\b(baseus)\b/i, 'Baseus'],
    [/\b(ugreen)\b/i, 'Ugreen'],
    [/\b(hoco)\b/i, 'Hoco'],
    [/\b(honor)\b/i, 'Honor'],
    [/\b(huawei)\b/i, 'Huawei'],
    [/\b(oneplus)\b/i, 'OnePlus'],
    [/\b(nothing)\b/i, 'Nothing'],
  ];
  for (const [rx, label] of brandRules) {
    if (rx.test(lower)) {
      brand = label;
      break;
    }
  }

  const memory = (explicitMemory?.trim() || extractStorageFromText(clean) || '').trim() || null;
  const color = (explicitColor?.trim() || extractColorFromText(clean) || '').trim() || null;

  let modelText = clean;
  if (memory) {
    const escapedMem = memory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    modelText = modelText.replace(new RegExp(escapedMem, 'ig'), ' ');
  }
  modelText = modelText
    .replace(/(?<![a-zа-яё0-9])(64|128|256|512|1024|2048)\s*(gb|гб)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/(?<![a-zа-яё0-9])(1|2)\s*(tb|тб)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    brand,
    model: modelText || clean,
    memory,
    color,
  };
}

export async function fetchStockList(staff: StaffProfile): Promise<StockListResponse> {
  const cols = await resolveAllowedColumns();
  const productSelect = cols.products || SAFE_PRODUCT_COLUMNS;
  const unitSelect = cols.units || SAFE_UNIT_COLUMNS;
  const allowCost = canViewCost(staff);

  const [pointsRes, whRes, settingsRes, catRes, supRes, rawProducts, stockRowsData, unitRowsData, prodCosts, unitCosts] =
    await Promise.all([
      supabase.from('points').select('id,name,cash_wh,service_wh,single_shop,is_active').order('sort', { ascending: true }),
      supabase.from('warehouses').select('id,name,kind,address,point_id,is_active').order('sort', { ascending: true }),
      supabase.from('settings').select('site_reserve_wh').eq('id', 1).maybeSingle().then((r) => r.data as { site_reserve_wh?: string | null } | null, () => null),
      supabase.from('categories').select('id,name,parent_id,is_device,is_used').order('id', { ascending: true }),
      supabase
        .from('suppliers')
        .select('id,name,phone,contact')
        .order('name', { ascending: true })
        .then(
          (r) => (Array.isArray(r.data) ? r.data : []),
          () => [],
        ),
      fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('products')
            .select(productSelect)
            .eq('is_archived', false)
            .order('name', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 25_000, context: 'products' },
      ),
      fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('stock')
            .select('product_id,warehouse_id,qty')
            .order('product_id', { ascending: true })
            .order('warehouse_id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 25_000, context: 'stock' },
      ),
      fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('units')
            .select(unitSelect)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 25_000, context: 'units' },
      ),
      allowCost ? readProtectedCostMap('costs_products') : Promise.resolve(new Map<string, number>()),
      allowCost ? readProtectedCostMap('costs_units') : Promise.resolve(new Map<string, number>()),
    ]);

  if (pointsRes.error) throw mapBackendError(pointsRes.error, 'points');
  if (whRes.error) throw mapBackendError(whRes.error, 'warehouses');
  if (catRes.error) throw mapBackendError(catRes.error, 'categories');

  const pointNameById = new Map<string, string>();
  const cashWhIds = new Set<string>();
  const serviceWhIds = new Set<string>();
  for (const pt of (pointsRes.data ?? []) as Array<Record<string, unknown>>) {
    pointNameById.set(String(pt.id), String(pt.name ?? 'Точка'));
    if (pt.cash_wh) cashWhIds.add(String(pt.cash_wh));
    if (pt.service_wh) serviceWhIds.add(String(pt.service_wh));
  }
  const siteReserveWhId = settingsRes?.site_reserve_wh ? String(settingsRes.site_reserve_wh) : null;

  const warehouses: WarehouseRecord[] = ((whRes.data ?? []) as Array<Record<string, unknown>>)
    .filter((w) => w.is_active !== false)
    .map((w) => {
      const id = String(w.id);
      const name = String(w.name ?? 'Склад');
      const kind = String(w.kind ?? '');
      const pointId = w.point_id ? String(w.point_id) : null;
      const zone = classifyWarehouseZone(
        { id, name, kind },
        { siteReserveWhId, cashWhIds, serviceWhIds },
      );
      return {
        id,
        name,
        kind,
        address: String(w.address ?? ''),
        pointId,
        pointName: (pointId && pointNameById.get(pointId)) || name,
        isActive: true,
        zone,
      };
    });

  const warehouseById = new Map<string, WarehouseRecord>(warehouses.map((w) => [w.id, w]));

  const categories: CategoryRecord[] = ((catRes.data ?? []) as Array<Record<string, unknown>>).map((c) => ({
    id: String(c.id),
    name: normalizeCatalogCategoryLabel(String(c.name ?? 'Категория')) || 'Категория',
    parentId: c.parent_id ? String(c.parent_id) : null,
    isDevice: Boolean(c.is_device),
    isUsed: Boolean(c.is_used),
  }));
  const categoryById = new Map<string, CategoryRecord>(categories.map((c) => [c.id, c]));

  const suppliers: SupplierRecord[] = (supRes as Array<Record<string, unknown>>).map((s) => ({
    id: String(s.id),
    name: String(s.name ?? ''),
    phone: String(s.phone ?? ''),
    contact: String(s.contact ?? ''),
  }));


  const productById = new Map<string, Record<string, unknown>>();
  for (const p of rawProducts) {
    productById.set(String(p.id), p);
  }

  const rows: StockRow[] = [];
  const serializedProductIdsWithUnits = new Set<string>();
  const activeImeisSet = new Set<string>();

  for (const rawUnit of unitRowsData) {
    const rawStatus = String(rawUnit.status ?? 'in_stock');
    if (rawStatus === 'written_off' || rawStatus === 'returned_supplier') continue;

    const pid = String(rawUnit.product_id ?? '');
    const prod = productById.get(pid);
    if (!prod) continue;

    serializedProductIdsWithUnits.add(pid);

    const uid = String(rawUnit.id);
    const imei = String(rawUnit.imei ?? '').trim();
    const imei2 = String(rawUnit.imei2 ?? '').trim();
    const serialNo = String(rawUnit.serial_no ?? '').trim();
    const status = normalizeUnitStatus(rawStatus);

    if (status !== 'sold') {
      if (imei) activeImeisSet.add(imei);
      if (serialNo) activeImeisSet.add(serialNo.replace(/\s+/g, '').toUpperCase());
    }

    const whId = String(rawUnit.warehouse_id ?? '');
    const wh = warehouseById.get(whId);
    const catId = String(prod.category_id ?? '');
    const cat = categoryById.get(catId);
    const rawCond = String(rawUnit.condition || prod.condition || 'Новый');
    const isUsed = isUsedConditionText(rawCond, cat?.isUsed);
    const attrs = (rawUnit.attrs && typeof rawUnit.attrs === 'object' ? rawUnit.attrs : {}) as {
      photos?: string[];
      storage?: string;
      color?: string;
      cost_override?: number;
    };

    const unitPrice =
      rawUnit.price != null && rawUnit.price !== ''
        ? Number(rawUnit.price)
        : Number(prod.price ?? 0);

    const attrCostOverride =
      attrs.cost_override != null && Number.isFinite(Number(attrs.cost_override))
        ? Number(attrs.cost_override)
        : null;
    const unitCost = allowCost
      ? (attrCostOverride ?? unitCosts.get(uid) ?? prodCosts.get(pid) ?? (rawUnit.cost != null ? Number(rawUnit.cost) : null))
      : null;

    rows.push({
      rowId: `unit:${uid}`,
      isSerialized: true,
      unitId: uid,
      productId: pid,
      model: String(prod.name ?? 'Устройство'),
      sku: String(prod.sku ?? ''),
      barcode: String(prod.barcode ?? ''),
      imei,
      imei2,
      serialNo,
      codeDisplay: imei || serialNo || '—',
      conditionKind: isUsed ? 'used' : 'new',
      conditionLabel: isUsed ? 'Б/У' : 'Новый',
      rawCondition: rawCond,
      batteryHealth: rawUnit.battery_health != null ? Number(rawUnit.battery_health) : null,
      status,
      warehouseId: whId,
      warehouseName: wh?.name || '—',
      pointId: wh?.pointId ?? null,
      pointName: wh ? `${wh.pointName} (${wh.name})` : 'Вне склада',
      categoryId: catId,
      categoryName: cat?.name || 'Устройства',
      cost: unitCost,
      price: unitPrice,
      oldPrice: prod.old_price != null && Number(prod.old_price) > 0 ? Number(prod.old_price) : null,
      qty: status === 'in_stock' ? 1 : 0,
      note: String(rawUnit.note ?? ''),
      kit: String(rawUnit.kit || prod.kit || ''),
      diagnostics: String(rawUnit.diagnostics || prod.diagnostics || ''),
      photoPaths: Array.isArray(attrs.photos) ? attrs.photos.map(String) : [],
      originRef: String(rawUnit.origin_ref ?? ''),
      lastRef: String(rawUnit.last_ref ?? ''),
      createdAt: String(rawUnit.created_at ?? prod.created_at ?? ''),
      brand: String(prod.brand ?? '').trim(),
      memory: String(attrs.storage ?? prod.memory ?? '').trim(),
      color: String(attrs.color ?? prod.color ?? '').trim(),
      onSite: Boolean(prod.on_site) && rawUnit.on_site !== false,
      warehouseZone: wh?.zone ?? 'retail',
      wcProductId: isUsed
        ? rawUnit.woo_id != null && Number(rawUnit.woo_id) > 0
          ? Number(rawUnit.woo_id)
          : isUsedConditionText(String(prod.condition || ''), cat?.isUsed) &&
              prod.woo_id != null &&
              Number(prod.woo_id) > 0
            ? Number(prod.woo_id)
            : null
        : null,
    });
  }

  // Количественные товары по складам (включая позиции с track_serial=true, у которых ещё нет поштучных записей в units, но есть остаток в stock)
  for (const st of stockRowsData) {
    const pid = String(st.product_id ?? '');
    const qty = Number(st.qty ?? 0);
    if (qty <= 0) continue;

    const prod = productById.get(pid);
    if (!prod) continue;
    if (serializedProductIdsWithUnits.has(pid)) continue;

    const whId = String(st.warehouse_id ?? '');
    const wh = warehouseById.get(whId);
    if (!wh) continue;

    const catId = String(prod.category_id ?? '');
    const cat = categoryById.get(catId);
    const rawCond = String(prod.condition || 'Новый');
    const isUsed = isUsedConditionText(rawCond, cat?.isUsed);
    const prodCost = allowCost
      ? (prodCosts.get(pid) ?? (prod.cost != null ? Number(prod.cost) : null))
      : null;

    rows.push({
      rowId: `stock:${pid}:${whId}`,
      isSerialized: false,
      unitId: null,
      productId: pid,
      model: String(prod.name ?? 'Товар'),
      sku: String(prod.sku ?? ''),
      barcode: String(prod.barcode ?? ''),
      imei: '',
      imei2: '',
      serialNo: String(prod.barcode || prod.sku || ''),
      codeDisplay: String(prod.barcode || prod.sku || 'Без IMEI'),
      conditionKind: isUsed ? 'used' : 'new',
      conditionLabel: isUsed ? 'Б/У' : 'Новый',
      rawCondition: rawCond,
      batteryHealth: prod.battery_health != null ? Number(prod.battery_health) : null,
      status: 'in_stock',
      warehouseId: whId,
      warehouseName: wh.name,
      pointId: wh.pointId,
      pointName: `${wh.pointName} (${wh.name})`,
      categoryId: catId,
      categoryName: cat?.name || 'Аксессуары',
      cost: prodCost,
      price: Number(prod.price ?? 0),
      oldPrice: prod.old_price != null && Number(prod.old_price) > 0 ? Number(prod.old_price) : null,
      qty,
      note: String(prod.description ?? ''),
      kit: String(prod.kit ?? ''),
      diagnostics: '',
      photoPaths: [],
      originRef: '',
      lastRef: '',
      createdAt: String(prod.created_at ?? ''),
      brand: String(prod.brand ?? '').trim(),
      memory: String(prod.memory ?? '').trim(),
      color: String(prod.color ?? '').trim(),
      onSite: Boolean(prod.on_site),
      warehouseZone: wh.zone ?? 'retail',
      wcProductId:
        isUsed && prod.woo_id != null && Number(prod.woo_id) > 0 ? Number(prod.woo_id) : null,
    });
  }

  const productSummaries = rawProducts.map((p) => {
    const pid = String(p.id);
    return {
      id: pid,
      name: String(p.name ?? ''),
      categoryId: p.category_id != null ? String(p.category_id).trim() : '',
      brand: String(p.brand ?? '').trim(),
      model: String(p.model ?? '').trim(),
      memory: String(p.memory ?? '').trim(),
      color: String(p.color ?? '').trim(),
      trackSerial: Boolean(p.track_serial),
      barcode: String(p.barcode ?? '').trim(),
      condition: String(p.condition ?? 'Новый'),
      price: Number(p.price ?? 0),
      cost: allowCost ? (prodCosts.get(pid) ?? null) : null,
      onSite: Boolean(p.on_site),
    };
  });

  return {
    rows: rows.map((r) => normalizeApiStockRow(r)),
    warehouses,
    categories,
    suppliers,
    products: productSummaries,
    activeImeis: Array.from(activeImeisSet),
  };
}

export async function fetchImeiHistory(row: StockRow): Promise<ImeiHistoryDetails> {
  const events: ImeiTimelineEvent[] = [];
  const storagePaths = new Set<string>(row.photoPaths.filter((p) => !p.startsWith('blob:') && !p.startsWith('data:')));
  const directUrls = row.photoPaths.filter((p) => p.startsWith('blob:') || p.startsWith('data:') || p.startsWith('http'));
  let saleInfo: ImeiHistoryDetails['saleInfo'] = null;

  const whLookup = new Map<string, string>();
  const whRes = await supabase.from('warehouses').select('id,name').then(
    (r) => (Array.isArray(r.data) ? r.data : []),
    () => [],
  );
  for (const w of whRes as Array<{ id: string; name: string }>) {
    whLookup.set(String(w.id), String(w.name));
  }

  // 1. Документы приёмки и перемещений (stock_docs + stock_doc_lines + stock_doc_photos)
  if (row.unitId || row.imei) {
    const docsSettled = await supabase
      .from('stock_docs')
      .select('id,num,type,status,wh_from,wh_to,note,created_at,posted_at,stock_doc_lines(product_id,unit_ids,new_units),stock_doc_photos(path)')
      .eq('status', 'posted')
      .order('created_at', { ascending: true })
      .limit(400);

    if (!docsSettled.error && Array.isArray(docsSettled.data)) {
      for (const doc of docsSettled.data as Array<Record<string, unknown>>) {
        const lines = (doc.stock_doc_lines as Array<Record<string, unknown>> | null) ?? [];
        const matched = lines.some((line) => {
          if (String(line.product_id ?? '') !== row.productId) return false;
          const unitIds = Array.isArray(line.unit_ids) ? line.unit_ids.map(String) : [];
          if (row.unitId && unitIds.includes(row.unitId)) return true;
          const newUnits = Array.isArray(line.new_units)
            ? (line.new_units as Array<{ imei?: string; serial_no?: string }>)
            : [];
          if (row.imei && newUnits.some((u) => u.imei === row.imei)) return true;
          return false;
        });

        const docNum = String(doc.num ?? '');
        const refMatched = Boolean(docNum && (docNum === row.originRef || docNum === row.lastRef));

        if (matched || refMatched) {
          const docType = String(doc.type ?? '');
          const ts = String(doc.posted_at || doc.created_at || row.createdAt);
          const fromName = doc.wh_from ? whLookup.get(String(doc.wh_from)) || 'Склад' : '';
          const toName = doc.wh_to ? whLookup.get(String(doc.wh_to)) || 'Склад' : '';

          if (docType === 'in') {
            events.push({
              id: `doc-in-${String(doc.id)}`,
              kind: 'receive',
              title: `Приёмка на склад (${docNum || 'Приход'})`,
              subtitle: [toName && `Склад: ${toName}`, String(doc.note ?? '').trim()]
                .filter(Boolean)
                .join(' · '),
              timestamp: ts,
              ref: docNum,
              badge: 'Приход',
            });
            const docPhotos = (doc.stock_doc_photos as Array<{ path?: string }> | null) ?? [];
            for (const ph of docPhotos) {
              if (ph.path) storagePaths.add(String(ph.path));
            }
          } else if (docType === 'transfer') {
            events.push({
              id: `doc-tr-${String(doc.id)}`,
              kind: 'transfer',
              title: `Перемещение ${docNum}`,
              subtitle: `${fromName || 'Отправитель'} → ${toName || 'Получатель'}`,
              timestamp: ts,
              ref: docNum,
              badge: 'Перемещение',
            });
          }
        }
      }
    }
  }

  // 2. Сервисные обращения / ремонты по unit_id или IMEI (с безопасным fallback)
  if (row.unitId || row.imei) {
    const filters = [
      row.unitId ? `unit_id.eq.${row.unitId}` : '',
      row.imei ? `imei.eq.${row.imei}` : '',
    ].filter(Boolean);

    if (filters.length > 0) {
      const repRes = await supabase
        .from('repairs')
        .select('id,num,device,problem,diagnosis,status,created_at,closed_at')
        .or(filters.join(','))
        .order('created_at', { ascending: true })
        .limit(20);

      if (!repRes.error && Array.isArray(repRes.data)) {
        for (const rep of repRes.data as Array<Record<string, unknown>>) {
          events.push({
            id: `repair-${String(rep.id)}`,
            kind: 'repair',
            title: `Сервис / Ремонт №${String(rep.num ?? '')}`,
            subtitle: [String(rep.problem ?? ''), String(rep.diagnosis ?? '')]
              .filter(Boolean)
              .join(' · ') || 'Диагностика и обслуживание',
            timestamp: String(rep.created_at ?? ''),
            ref: String(rep.num ?? ''),
            badge: String(rep.status ?? 'Ремонт'),
          });
        }
      }
    }
  }

  // 3. Продажа и гарантия (sale_items + sales)
  if (row.unitId || row.imei) {
    const saleFilters = [
      row.unitId ? `unit_id.eq.${row.unitId}` : '',
      row.imei ? `serial.eq.${row.imei}` : '',
    ].filter(Boolean);

    if (saleFilters.length > 0) {
      const saleItemRes = await supabase
        .from('sale_items')
        .select('id,sale_id,price,line_discount,warranty_months')
        .or(saleFilters.join(','))
        .order('id', { ascending: false })
        .limit(5);

      if (!saleItemRes.error && Array.isArray(saleItemRes.data) && saleItemRes.data.length > 0) {
        const latestLine = saleItemRes.data[0] as Record<string, unknown>;
        const saleId = String(latestLine.sale_id ?? '');
        if (saleId) {
          const saleRes = await supabase
            .from('sales')
            .select('id,num,total,status,created_at')
            .eq('id', saleId)
            .maybeSingle();

          if (!saleRes.error && saleRes.data) {
            const s = saleRes.data as Record<string, unknown>;
            const soldAt = String(s.created_at ?? '');
            const warrantyMonths = Number(latestLine.warranty_months ?? 0);
            let warrantyUntil: string | null = null;
            if (warrantyMonths > 0 && soldAt && !Number.isNaN(Date.parse(soldAt))) {
              const dt = new Date(soldAt);
              dt.setMonth(dt.getMonth() + warrantyMonths);
              warrantyUntil = dt.toISOString();
            }

            const lineNet =
              Number(latestLine.price ?? row.price) - Number(latestLine.line_discount ?? 0);

            saleInfo = {
              saleId,
              saleNum: String(s.num ?? ''),
              soldAt,
              price: lineNet,
              warrantyMonths,
              warrantyUntil,
            };

            events.push({
              id: `sale-${saleId}`,
              kind: 'sale',
              title: `Продажа по чеку №${String(s.num ?? '')}`,
              subtitle:
                warrantyMonths > 0
                  ? `Гарантия: ${warrantyMonths} мес.`
                  : 'Розничная продажа через кассу',
              timestamp: soldAt,
              ref: String(s.num ?? ''),
              badge: 'Продано',
            });
          }
        }
      }
    }
  }

  // Fallback-событие приёмки, если история документов скрыта правами роли (например, у продавца)
  if (!events.some((e) => e.kind === 'receive')) {
    events.unshift({
      id: `origin-${row.rowId}`,
      kind: 'receive',
      title: row.originRef ? `Поступление (${row.originRef})` : 'Поступление на склад',
      subtitle: `${row.pointName} · ${row.rawCondition}`,
      timestamp: row.createdAt,
      ref: row.originRef,
      badge: 'Учёт',
    });
  }

  events.sort((a, b) => {
    const ta = Date.parse(a.timestamp) || 0;
    const tb = Date.parse(b.timestamp) || 0;
    return ta - tb;
  });

  // Подписанные URL для фотографий из бакета doc-photos (с fallback, если бакет пуст/недоступен)
  const photoUrls = [...directUrls];
  const pathsList = Array.from(storagePaths);
  if (pathsList.length > 0) {
    try {
      const { data } = await supabase.storage.from(DOC_PHOTOS_BUCKET).createSignedUrls(pathsList, 3600);
      if (Array.isArray(data)) {
        for (const entry of data) {
          if (entry.signedUrl) {
            photoUrls.push(entry.signedUrl);
          }
        }
      }
    } catch {
      // ignore storage error
    }
  }

  return {
    events,
    photoUrls,
    saleInfo,
  };
}

async function uploadCompressedDevicePhoto(file: File): Promise<UploadedDevicePhoto> {
  return uploadCompressedPhotoToBucket(file, DOC_PHOTOS_BUCKET);
}

export function inferCatalogCategoryFlags(
  rawName: string,
  hintIsDevice?: boolean,
  hintIsUsed?: boolean,
): { isDevice: boolean; isUsed: boolean } {
  const lower = rawName.trim().toLowerCase();
  const detectedUsed =
    hintIsUsed === true ||
    /(?<![a-zа-яё0-9])(?:б\/у|бу|used|trade-in|трейд-ин|витрин)/iu.test(lower);

  const isAccessoryLike =
    /(?<![a-zа-яё0-9])(?:чехол|чехл|стекл|пленк|плёнк|кабел|адаптер|бло[кч]|заряд|ремеш|аксесс|держател|переходник|запчаст|диспле|аккумулятор|шлейф)/iu.test(
      lower,
    );

  const isDeviceLike =
    detectedUsed ||
    (!isAccessoryLike &&
      (hintIsDevice === true ||
        /(?<![a-zа-яё0-9])(?:iphone|ipad|macbook|imac|apple watch|airpods|смартфон|телефон|планшет|ноутбук|часы|наушник|приставк|консол|пылесос|стайлер|фен|колонк|акустик|фото|камер|очки|гарнитур|самокат|dyson|samsung|xiaomi|garmin|playstation|xbox|steam deck|nintendo)/iu.test(
          lower,
        )));

  return {
    isDevice: Boolean(isDeviceLike),
    isUsed: Boolean(detectedUsed),
  };
}

export async function createCatalogCategory(
  input: CreateCatalogCategoryInput,
): Promise<CategoryRecord> {
  const cleanName = normalizeCatalogCategoryLabel(input.name) || input.name.replace(/\s+/g, ' ').trim();
  if (!cleanName) {
    throw new Error('Укажите название категории');
  }
  const flags = inferCatalogCategoryFlags(cleanName, input.isDevice, input.isUsed);

  // 1. Основной путь: защищённая RPC ensure_catalog_category (доступна owner, manager, storekeeper и seller при приёмке)
  const rpcRes = await supabase.rpc('ensure_catalog_category', {
    p_name: cleanName,
    p_is_device: flags.isDevice,
    p_is_used: flags.isUsed,
  });

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const row = rpcRes.data as Record<string, unknown>;
    if (row.id) {
      return {
        id: String(row.id),
        name: normalizeCatalogCategoryLabel(String(row.name ?? cleanName)) || cleanName,
        parentId: row.parent_id ? String(row.parent_id) : null,
        isDevice: Boolean(row.is_device ?? flags.isDevice),
        isUsed: Boolean(row.is_used ?? flags.isUsed),
      };
    }
  }

  // Если ошибка не про отсутствие функции (например, нарушение прав 42501) — проверим фолбэк по существующим категориям
  const existingRes = await supabase
    .from('categories')
    .select('id,name,parent_id,is_device,is_used')
    .ilike('name', cleanName)
    .limit(1);

  if (!existingRes.error && Array.isArray(existingRes.data) && existingRes.data.length > 0) {
    const found = existingRes.data[0] as Record<string, unknown>;
    return {
      id: String(found.id),
      name: normalizeCatalogCategoryLabel(String(found.name ?? cleanName)) || cleanName,
      parentId: found.parent_id ? String(found.parent_id) : null,
      isDevice: Boolean(found.is_device),
      isUsed: Boolean(found.is_used),
    };
  }

  const insRes = await supabase
    .from('categories')
    .insert({
      name: cleanName,
      parent_id: null,
      is_device: flags.isDevice,
      is_used: flags.isUsed,
    })
    .select('id,name,parent_id,is_device,is_used')
    .single();

  if (insRes.error) {
    if (rpcRes.error && !/ensure_catalog_category|PGRST202|42883/i.test(String(rpcRes.error.message ?? ''))) {
      throw mapBackendError(rpcRes.error, 'categories');
    }
    throw mapBackendError(insRes.error, 'categories');
  }

  const created = insRes.data as Record<string, unknown>;
  return {
    id: String(created.id),
    name: normalizeCatalogCategoryLabel(String(created.name ?? cleanName)) || cleanName,
    parentId: created.parent_id ? String(created.parent_id) : null,
    isDevice: Boolean(created.is_device ?? flags.isDevice),
    isUsed: Boolean(created.is_used ?? flags.isUsed),
  };
}

export function useCreateCatalogCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCatalogCategoryInput) => createCatalogCategory(input),
    onSuccess: (createdCat) => {
      const mergeIntoStockCache = (oldData: unknown): unknown => {
        if (!oldData || typeof oldData !== 'object') return oldData;
        const typed = oldData as StockListResponse;
        if (!Array.isArray(typed.categories)) return oldData;
        if (typed.categories.some((c) => String(c.id) === String(createdCat.id))) {
          return oldData;
        }
        return {
          ...typed,
          categories: [...typed.categories, createdCat],
        };
      };
      queryClient.setQueriesData({ queryKey: ['stock'] }, mergeIntoStockCache);
      queryClient.setQueriesData({ queryKey: ['stockList'] }, mergeIntoStockCache);
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
    },
  });
}

export async function createProductInCatalog(
  input: CreateProductInput,
  staff: StaffProfile,
): Promise<StockListResponse['products'][number]> {
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error('Укажите название модели');
  }

  const trackSerial = input.trackingType !== 'quantity';
  const cleanBarcode = input.barcode?.trim() || null;
  const parsedAttrs = inferProductCatalogAttributes(cleanName);
  const resolvedBrand = input.brand?.trim() || parsedAttrs.brand;

  const insertPayload: Record<string, unknown> = {
    name: cleanName,
    category_id: input.categoryId || null,
    barcode: cleanBarcode,
    brand: resolvedBrand,
    model: parsedAttrs.model,
    memory: parsedAttrs.memory,
    color: parsedAttrs.color,
    condition: 'Новый',
    is_archived: false,
    track_serial: trackSerial,
    price: input.price && input.price > 0 ? toKopeks(input.price) / 100 : 0,
  };

  const { data, error } = await supabase
    .from('products')
    .insert(insertPayload)
    .select('id,name,category_id,brand,model,memory,color,track_serial,barcode,condition,price,on_site')
    .single();

  if (error) throw mapBackendError(error, 'products');
  const row = data as Record<string, unknown>;
  const createdId = String(row.id);

  if (input.onSite) {
    await toggleProductSitePublication(createdId, true).catch(() => undefined);
  }

  return {
    id: createdId,
    name: String(row.name ?? cleanName),
    categoryId: String(row.category_id ?? input.categoryId ?? ''),
    brand: String(row.brand ?? resolvedBrand ?? ''),
    model: String(row.model ?? parsedAttrs.model ?? ''),
    memory: String(row.memory ?? parsedAttrs.memory ?? ''),
    color: String(row.color ?? parsedAttrs.color ?? ''),
    trackSerial: Boolean(row.track_serial),
    barcode: String(row.barcode ?? ''),
    condition: String(row.condition ?? 'Новый'),
    price: Number(row.price ?? 0),
    cost: canViewCost(staff) ? 0 : null,
    onSite: Boolean(input.onSite ?? row.on_site),
  };
}

async function resolveOrCreateProduct(line: {
  modelName: string;
  productId?: string | null;
  categoryId?: string | null;
  brand?: string;
  trackingType: 'imei' | 'serial' | 'quantity';
  serialOrImei?: string;
  condition: 'new' | 'used';
  retailPrice: number;
  storage?: string;
  color?: string;
  boxEan?: string;
}): Promise<{ id: string; trackSerial: boolean }> {
  const desiredTrackSerial = line.trackingType !== 'quantity';
  const reqStorage = desiredTrackSerial
    ? extractStorageFromText(line.storage) || String(line.storage ?? '').trim()
    : '';
  const reqColor = desiredTrackSerial ? String(line.color ?? '').trim() : '';

  if (line.productId) {
    const { data: existingProd } = await supabase
      .from('products')
      .select('id,name,track_serial,category_id,memory,color')
      .eq('id', line.productId)
      .maybeSingle();

    if (existingProd) {
      const prodObj = existingProd as {
        id: string;
        name?: string;
        track_serial?: boolean;
        category_id?: unknown;
        memory?: string | null;
        color?: string | null;
      };
      const currentTrack = Boolean(prodObj.track_serial);
      const currentCat = prodObj.category_id;
      const prodMem =
        extractStorageFromText(prodObj.memory) || extractStorageFromText(prodObj.name);
      const prodCol = String(prodObj.color ?? '').trim() || extractColorFromText(prodObj.name);

      // Если у серийного устройства явно выбраны другие память или цвет (или выбрана память поверх «пустой» общей карточки) —
      // не смешиваем разные объёмы памяти/цвета в одной карточке, а подбираем/создаём точную модификацию ниже
      const storageConflict = Boolean(reqStorage && prodMem !== reqStorage);
      const colorConflict = Boolean(
        reqColor && prodCol && !areColorsEquivalent(prodCol, reqColor),
      );

      if (!desiredTrackSerial || (!storageConflict && !colorConflict)) {
        if (currentTrack !== desiredTrackSerial) {
          const { data: activeUnits } = await supabase
            .from('units')
            .select('id')
            .eq('product_id', line.productId)
            .in('status', ['in_stock', 'reserved', 'in_repair', 'in_transit'])
            .limit(1);

          if (!Array.isArray(activeUnits) || activeUnits.length === 0) {
            const patchPayload: Record<string, unknown> = { track_serial: desiredTrackSerial };
            if (line.categoryId && !currentCat) {
              patchPayload.category_id = line.categoryId;
            }
            await supabase.from('products').update(patchPayload).eq('id', line.productId);
            return { id: line.productId, trackSerial: desiredTrackSerial };
          }
        } else {
          if (line.categoryId && !currentCat) {
            await supabase
              .from('products')
              .update({ category_id: line.categoryId })
              .eq('id', line.productId);
          }
          return { id: line.productId, trackSerial: currentTrack };
        }
      }
    } else {
      return { id: line.productId, trackSerial: desiredTrackSerial };
    }
  }

  const cleanName = desiredTrackSerial
    ? composeCanonicalDeviceProductName(line.modelName, reqStorage, reqColor)
    : line.modelName.trim();
  const condDb = line.condition === 'used' ? 'Б/у отличное' : 'Новый';

  const { data: found } = await supabase
    .from('products')
    .select('id,name,track_serial,memory,color')
    .eq('is_archived', false)
    .ilike('name', cleanName)
    .limit(5);

  if (Array.isArray(found)) {
    const exactMatch = found.find((rawP) => {
      const p = rawP as {
        id: string;
        name?: string;
        track_serial?: boolean;
        memory?: string | null;
        color?: string | null;
      };
      if (Boolean(p.track_serial) !== desiredTrackSerial) return false;
      if (desiredTrackSerial) {
        const pMem = extractStorageFromText(p.memory) || extractStorageFromText(p.name);
        if (reqStorage && pMem !== reqStorage) return false;
        const pCol = String(p.color ?? '').trim() || extractColorFromText(p.name);
        if (reqColor && pCol && !areColorsEquivalent(pCol, reqColor)) return false;
      }
      return true;
    });
    if (exactMatch) {
      return {
        id: String((exactMatch as { id: string }).id),
        trackSerial: desiredTrackSerial,
      };
    }
  }

  const rawCandidateBarcode = (
    line.boxEan?.trim() ||
    (!desiredTrackSerial ? line.serialOrImei?.trim() : '') ||
    ''
  );
  let safeBarcodeToInsert: string | null = null;
  if (/^\d{8,14}$/.test(rawCandidateBarcode)) {
    const { data: byBarcode } = await supabase
      .from('products')
      .select('id,track_serial,is_archived')
      .eq('barcode', rawCandidateBarcode)
      .limit(1);
    if (Array.isArray(byBarcode) && byBarcode.length > 0) {
      const existingByBarcode = byBarcode[0] as {
        id: string;
        track_serial?: boolean;
        is_archived?: boolean;
      };
      if (
        !desiredTrackSerial &&
        !existingByBarcode.is_archived &&
        Boolean(existingByBarcode.track_serial) === false
      ) {
        return { id: String(existingByBarcode.id), trackSerial: false };
      }
    } else {
      safeBarcodeToInsert = rawCandidateBarcode;
    }
  }

  const parsedAttrs = inferProductCatalogAttributes(cleanName, line.storage, line.color);
  const resolvedBrand = line.brand?.trim() || parsedAttrs.brand;
  const insertPayload: Record<string, unknown> = {
    name: cleanName,
    category_id: line.categoryId || null,
    brand: resolvedBrand,
    model: parsedAttrs.model,
    memory: parsedAttrs.memory,
    color: parsedAttrs.color,
    condition: condDb,
    is_archived: false,
    track_serial: desiredTrackSerial,
    price: toKopeks(line.retailPrice) / 100,
  };
  if (safeBarcodeToInsert) {
    insertPayload.barcode = safeBarcodeToInsert;
  }

  const { data: created, error } = await supabase
    .from('products')
    .insert(insertPayload)
    .select('id,track_serial')
    .single();

  if (error) throw mapBackendError(error, 'products');
  const createdRow = created as { id: string; track_serial?: boolean };
  return {
    id: String(createdRow.id),
    trackSerial: Boolean(createdRow.track_serial),
  };
}

export async function receiveStockByImei(
  input: ReceiveStockInput,
  staff: StaffProfile,
): Promise<{ docId: string; docNum: string; productIds: string[] }> {
  const allowCost = canViewCost(staff);
  const grouped = new Map<
    string,
    {
      productId: string;
      isSerialized: boolean;
      retailPrice: number;
      qty: number;
      totalCostKopeks: number;
      units: Array<Record<string, unknown>>;
    }
  >();

  const sharedPhotos = (input.uploadedPhotoPaths ?? []).filter(
    (p) => !p.startsWith('blob:'),
  );

  for (const line of input.lines) {
    const resolved = await resolveOrCreateProduct(line);
    const productId = resolved.id;
    const isSerialized = line.trackingType !== 'quantity';
    const lineQty = isSerialized ? 1 : Math.max(1, Math.trunc(Number(line.quantity) || 1));
    const allowLineCost = allowCost || input.sourceKind === 'buyout' || line.condition === 'used';
    const costRub = allowLineCost ? toKopeks(line.purchasePrice) / 100 : 0;
    const retailRub = toKopeks(line.retailPrice) / 100;
    const linePhotos = (line.photoPaths ?? sharedPhotos).filter((p) => !p.startsWith('blob:'));

    const groupKey = `${productId}:${isSerialized ? 'serial' : 'qty'}`;
    const bucket = grouped.get(groupKey) ?? {
      productId,
      isSerialized,
      retailPrice: retailRub,
      qty: 0,
      totalCostKopeks: 0,
      units: [],
    };

    bucket.retailPrice = retailRub;
    bucket.qty += lineQty;
    bucket.totalCostKopeks += toKopeks(costRub) * lineQty;

    if (isSerialized) {
      const rawCode = (line.serialOrImei || line.imei || '').trim();
      const resolvedDiagnostics =
        line.condition === 'used'
          ? line.diagnostics?.trim() || line.note?.trim() || null
          : null;
      const unitPayload: Record<string, unknown> = {
        imei: line.trackingType === 'imei' ? cleanImeiDigits(rawCode) : null,
        serial_no:
          line.trackingType === 'serial'
            ? rawCode.replace(/\s+/g, '').toUpperCase()
            : null,
        condition: line.condition === 'used' ? 'Б/у отличное' : 'Новый',
        battery_health:
          line.condition === 'used' && line.batteryHealth != null
            ? Number(line.batteryHealth)
            : null,
        diagnostics: resolvedDiagnostics,
        part_no: line.boxMpn?.trim() || null,
        note: line.note?.trim() || null,
        cost: costRub,
        price: retailRub,
      };
      if (line.expectedUnitId !== undefined) {
        unitPayload.expected_unit = line.expectedUnitId;
      }
      if (line.expectedUnitStatus !== undefined) {
        unitPayload.expected_status = line.expectedUnitStatus;
      }
      if (line.expectedSaleItemId !== undefined) {
        unitPayload.expected_sale =
          line.expectedSaleItemId != null ? String(line.expectedSaleItemId) : null;
      }
      const unitAttrs: Record<string, unknown> = {};
      if (line.condition === 'used' && linePhotos.length > 0) {
        unitAttrs.photos = linePhotos;
      }
      if (line.storage?.trim()) {
        unitAttrs.storage = line.storage.trim();
      }
      if (line.color?.trim()) {
        unitAttrs.color = line.color.trim();
      }
      if (line.simType?.trim()) {
        unitAttrs.sim_type = line.simType.trim();
      }
      if (Object.keys(unitAttrs).length > 0) {
        unitPayload.attrs = unitAttrs;
      }
      bucket.units.push(unitPayload);
    }

    grouped.set(groupKey, bucket);
  }

  const pLines = Array.from(grouped.values()).map((g) => ({
    product_id: g.productId,
    qty: g.isSerialized ? g.units.length : g.qty,
    cost: g.qty > 0 ? Math.round(g.totalCostKopeks / g.qty) / 100 : 0,
    sale_price: g.retailPrice > 0 ? g.retailPrice : null,
    new_units: g.isSerialized ? g.units : [],
    unit_ids: [],
    found_codes: [],
  }));

  const sourcePrefix = input.sourceKind === 'buyout' ? 'Выкуп Б/У' : 'Приёмка';
  const noteText = [sourcePrefix, input.comment?.trim()].filter(Boolean).join(' · ');

  const pHead = {
    request_id: input.requestId,
    type: 'in',
    wh_to: input.warehouseId,
    supplier_id: input.sourceKind === 'purchase' && input.supplierId ? input.supplierId : null,
    note: noteText,
    extra_cost: 0,
    payments: [],
  };

  const { data, error } = await supabase.rpc('save_stock_document', {
    p_id: null,
    p_head: pHead,
    p_lines: pLines,
    p_post: true,
  });

  if (error) throw mapBackendError(error, 'save_stock_document');
  const docObj = (data ?? {}) as { id?: string; num?: string };
  const docId = String(docObj.id ?? '');
  const docNum = String(docObj.num ?? 'ПН');

  // Привязываем загруженные фото к документу приёмки в stock_doc_photos (с тихим fallback)
  if (docId && sharedPhotos.length > 0) {
    for (const storagePath of sharedPhotos) {
      await supabase
        .from('stock_doc_photos')
        .insert({ doc_id: docId, path: storagePath, created_by: staff.id })
        .then(
          () => undefined,
          () => undefined,
        );
    }
  }

  const productIds = Array.from(new Set(Array.from(grouped.values()).map((g) => g.productId).filter(Boolean)));
  return { docId, docNum, productIds };
}

export async function transferStockBetweenWarehouses(
  input: TransferStockInput,
): Promise<{ docId: string; docNum: string }> {
  if (input.fromWarehouseId === input.toWarehouseId) {
    throw new Error('Склад-отправитель и склад-получатель должны различаться');
  }

  const grouped = new Map<string, { productId: string; qty: number; unitIds: string[] }>();

  for (const item of input.items) {
    const entry = grouped.get(item.productId) ?? {
      productId: item.productId,
      qty: 0,
      unitIds: [],
    };
    if (item.unitId) {
      if (!entry.unitIds.includes(item.unitId)) {
        entry.unitIds.push(item.unitId);
        entry.qty += 1;
      }
    } else {
      entry.qty += Math.max(1, Math.trunc(item.qty));
    }
    grouped.set(item.productId, entry);
  }

  const pLines = Array.from(grouped.values()).map((g) => ({
    product_id: g.productId,
    qty: g.qty,
    cost: 0,
    sale_price: null,
    new_units: [],
    unit_ids: g.unitIds,
    found_codes: [],
  }));

  const { data, error } = await supabase.rpc('save_stock_document', {
    p_id: null,
    p_head: {
      request_id: input.requestId,
      type: 'transfer',
      wh_from: input.fromWarehouseId,
      wh_to: input.toWarehouseId,
      note: input.comment?.trim() || 'Перемещение между точками',
    },
    p_lines: pLines,
    p_post: true,
  });

  if (error) throw mapBackendError(error, 'transfer');
  const docObj = (data ?? {}) as { id?: string; num?: string };
  return {
    docId: String(docObj.id ?? ''),
    docNum: String(docObj.num ?? 'ПМ'),
  };
}

/* ── Хуки TanStack Query для экрана Склада ───────────────────────────────── */

export function useStockList(staff: StaffProfile, options?: { enabled?: boolean }) {
  const queryClient = useQueryClient();
  const allowCost = canViewCost(staff);
  const queryKey = queryKeys.stock(staff.id, normalizeUserRole(staff) ?? 'seller', allowCost);
  return useQuery({
    queryKey,
    queryFn: () => withOfflineQueryFallback(queryClient, queryKey, () => fetchStockList(staff)),
    enabled: options?.enabled ?? true,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    networkMode: 'offlineFirst',
  });
}

export function useImeiHistory(row: StockRow | null) {
  return useQuery({
    queryKey: ['imeiHistory', row?.rowId, row?.status, row?.warehouseId],
    queryFn: () => fetchImeiHistory(row!),
    enabled: Boolean(row),
    staleTime: 15_000,
  });
}

export function useUploadDevicePhoto() {
  return useMutation({
    mutationFn: (file: File) => uploadCompressedDevicePhoto(file),
  });
}

export function useReceiveStock(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReceiveStockInput) => receiveStockByImei(input, staff),
    onSuccess: (res, variables) => {
      const receivedProductIds = Array.from(
        new Set([
          ...(res.productIds ?? []),
          ...variables.lines
            .map((l) => l.productId)
            .filter((pid): pid is string => Boolean(pid)),
        ]),
      );
      triggerWooSyncInBackground({
        reason: 'receiving',
        productIds: receivedProductIds,
      });
      invalidateChange(queryClient, 'receive');
    },
  });
}

export function useTransferStock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TransferStockInput) => transferStockBetweenWarehouses(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stockDocs'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}

export function useCreateProduct(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateProductInput) => createProductInCatalog(input, staff),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stockDocs'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

export async function submitInventoryAuditDocument(
  input: SubmitInventoryAuditInput,
  staff: StaffProfile,
): Promise<SubmitInventoryAuditResult> {
  if (input.lines.length === 0) {
    throw new Error('Список позиций для акта инвентаризации пуст');
  }

  const allowCost = canViewCost(staff);

  const pLines = input.lines.map((line) => ({
    product_id: line.productId,
    qty: 0,
    expected: Math.max(0, Math.trunc(line.expected)),
    counted: Math.max(0, Math.trunc(line.counted)),
    cost: allowCost ? Math.max(0, toKopeks(line.cost) / 100) : 0,
    sale_price: Math.max(0, toKopeks(line.salePrice) / 100),
    new_units: [],
    unit_ids: line.isSerialized ? [...line.unitIds].sort() : [],
    found_codes: line.isSerialized ? line.foundCodes : [],
  }));

  const pHead: Record<string, unknown> = {
    request_id: input.requestId || generateUuid(),
    type: 'inventory',
    wh_to: input.warehouseId,
    note: input.note.trim() || 'Инвентаризация склада',
  };

  if (input.existingDocId && typeof input.countRevision === 'number') {
    pHead.count_revision = input.countRevision;
  }

  const { data, error } = await supabase.rpc('save_stock_document', {
    p_id: input.existingDocId ?? null,
    p_head: pHead,
    p_lines: pLines,
    p_post: input.postImmediately,
  });

  if (error) {
    throw mapBackendError(error, 'inventory');
  }

  const docObj = (data ?? {}) as { id?: string; num?: string };
  const nextRev = (typeof input.countRevision === 'number' ? input.countRevision : 0) + 1;

  return {
    docId: String(docObj.id ?? input.existingDocId ?? ''),
    docNum: String(docObj.num ?? 'ИН'),
    posted: input.postImmediately,
    countRevision: nextRev,
  };
}

export function useSubmitInventoryAudit(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SubmitInventoryAuditInput) => submitInventoryAuditDocument(input, staff),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stockDocs'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}


export interface UpdateStockItemInput {
  row: StockRow;
  model: string;
  categoryId: string | null;
  brand?: string;
  sku?: string;
  imei?: string;
  serialNo?: string;
  conditionLabel: 'Новый' | 'Б/У';
  memory?: string;
  color?: string;
  batteryHealth?: number | null;
  comment?: string;
  price: number;
  oldPrice?: number | null;
  cost?: number | null;
  qty?: number;
  onSite?: boolean;
}

export async function resolveDefaultRetailWarehouseId(): Promise<string> {
  const [ptsRes, whRes, stRes] = await Promise.all([
    supabase.from('points').select('id,cash_wh,service_wh,single_shop,is_active').eq('is_active', true).order('sort', { ascending: true }),
    supabase.from('warehouses').select('id,name,kind,is_active').eq('is_active', true).order('sort', { ascending: true }),
    supabase.from('settings').select('site_reserve_wh').eq('id', 1).maybeSingle().then((r) => r.data as { site_reserve_wh?: string | null } | null, () => null),
  ]);
  const pts = (ptsRes.data ?? []) as Array<Record<string, unknown>>;
  const singleShopPt = pts.find((p) => p.single_shop === true && p.cash_wh);
  if (singleShopPt?.cash_wh) return String(singleShopPt.cash_wh);
  const firstCashPt = pts.find((p) => p.cash_wh);
  if (firstCashPt?.cash_wh) return String(firstCashPt.cash_wh);

  const serviceWhIds = new Set(pts.map((p) => (p.service_wh ? String(p.service_wh) : '')).filter(Boolean));
  const siteReserveWhId = stRes?.site_reserve_wh ? String(stRes.site_reserve_wh) : null;
  for (const w of (whRes.data ?? []) as Array<Record<string, unknown>>) {
    const id = String(w.id ?? '');
    const zone = classifyWarehouseZone(
      { id, name: String(w.name ?? ''), kind: String(w.kind ?? '') },
      { siteReserveWhId, serviceWhIds },
    );
    if (zone === 'retail') return id;
  }
  throw new Error('Не найден активный розничный склад для корректировки остатка');
}

export async function toggleProductSitePublication(
  productId: string,
  enabled: boolean,
): Promise<{ selected: boolean; eligible: boolean }> {
  const { data, error } = await supabase.rpc('shop_publication', {
    p_product: productId,
    p_enabled: enabled,
  });

  if (!error && data && typeof data === 'object') {
    const resObj = data as { selected?: boolean; eligible?: boolean };
    triggerWooSyncInBackground({
      reason: 'site_publication',
      productIds: [productId],
    });
    return {
      selected: Boolean(resObj.selected ?? enabled),
      eligible: resObj.eligible !== false,
    };
  }

  // Если RPC отсутствует (например, мульти-магазин без single_shop) — прямое обновление on_site с проверкой триггера БД
  const errMsg = String((error as { message?: string } | null)?.message ?? '');
  if (error && !/function .*shop_publication|Нет права управлять витриной/i.test(errMsg)) {
    throw mapBackendError(error, 'shop_publication');
  }

  const { error: updErr } = await supabase
    .from('products')
    .update({ on_site: enabled })
    .eq('id', productId);
  if (updErr) {
    throw mapBackendError(updErr, 'products');
  }

  triggerWooSyncInBackground({
    reason: 'site_publication',
    productIds: [productId],
  });

  return { selected: enabled, eligible: true };
}

export const GRANTED_UNIT_UPDATE_COLUMNS = new Set<string>([
  'condition',
  'battery_health',
  'diagnostics',
  'kit',
  'price',
  'note',
  'imei',
  'imei2',
  'serial_no',
  'attrs',
  'on_site',
]);

export function filterGrantedUnitPatch(rawPatch: Record<string, unknown>): Record<string, unknown> {
  const safePatch: Record<string, unknown> = {};
  for (const [col, val] of Object.entries(rawPatch)) {
    if (GRANTED_UNIT_UPDATE_COLUMNS.has(col) && val !== undefined) {
      safePatch[col] = val;
    }
  }
  return safePatch;
}

export async function updateStockItem(
  input: UpdateStockItemInput,
  staff: StaffProfile,
): Promise<{ priceChanged: boolean }> {
  const perms = evaluatePermissions(staff);
  const allowCost = perms.canViewCostPrice;
  const canEditCatalogProduct = perms.canEditStock || perms.canManageStock || perms.isOwnerOrAdmin;
  const cleanName = input.model.trim();
  if (!cleanName) {
    throw new Error('Укажите название модели');
  }
  if (!canEditCatalogProduct) {
    throw new Error('Редактирование карточек товаров доступно владельцу, управляющему или кладовщику');
  }

  const allowedMap = await resolveAllowedColumns();
  const prodAllowedSet = allowedMap.products
    ? new Set(
        allowedMap.products
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean),
      )
    : null;
  const canWriteProdCol = (col: string) =>
    !prodAllowedSet || prodAllowedSet.has(col) || col === 'cost';

  const nextPrice = Math.max(0, Math.round(Number(input.price) * 100) / 100);
  const priceChanged = Math.abs(nextPrice - Number(input.row.price ?? 0)) >= 0.01;
  const nextCost =
    allowCost && input.cost !== undefined && input.cost !== null && Number.isFinite(input.cost)
      ? Math.max(0, Math.round(Number(input.cost) * 100) / 100)
      : null;
  const costChanged =
    nextCost !== null &&
    (input.row.cost == null || Math.abs(nextCost - Number(input.row.cost)) >= 0.01);
  let qtyChanged = false;

  // 1. Обновление карточки товара (products) + автозаполнение brand/model при пустых полях
  const parsedAttrs = inferProductCatalogAttributes(cleanName, input.memory, input.color);
  const productPatch: Record<string, unknown> = {
    name: cleanName,
    price: nextPrice,
  };
  if (canWriteProdCol('brand')) {
    if (input.brand !== undefined) {
      productPatch.brand = input.brand.trim() || parsedAttrs.brand || null;
    } else if (parsedAttrs.brand) {
      productPatch.brand = parsedAttrs.brand;
    }
  }
  if (canWriteProdCol('model') && parsedAttrs.model) {
    productPatch.model = parsedAttrs.model;
  }
  if (canWriteProdCol('memory') && input.memory !== undefined) {
    productPatch.memory = input.memory.trim() || null;
  }
  if (canWriteProdCol('color') && input.color !== undefined) {
    productPatch.color = input.color.trim() || null;
  }
  if (canWriteProdCol('sku') && input.sku !== undefined) {
    productPatch.sku = input.sku.trim() || null;
  }
  if (canWriteProdCol('old_price') && input.oldPrice !== undefined) {
    const cleanOld =
      input.oldPrice != null && Number.isFinite(input.oldPrice) && input.oldPrice > 0
        ? Math.round(Number(input.oldPrice) * 100) / 100
        : null;
    productPatch.old_price = cleanOld;
  }
  if (input.categoryId !== undefined) {
    productPatch.category_id = input.categoryId || null;
  }
  if (!input.row.isSerialized) {
    if (canWriteProdCol('condition')) {
      productPatch.condition = input.conditionLabel;
    }
    if (canWriteProdCol('battery_health')) {
      productPatch.battery_health =
        input.conditionLabel === 'Б/У' &&
        input.batteryHealth != null &&
        Number.isFinite(input.batteryHealth)
          ? Math.max(1, Math.min(100, Math.round(input.batteryHealth)))
          : null;
    }
    if (input.comment !== undefined) {
      if (canWriteProdCol('description')) {
        productPatch.description = input.comment.trim() || null;
      }
      if (canWriteProdCol('kit')) {
        productPatch.kit = input.comment.trim() || null;
      }
    }
  }
  if (nextCost !== null && (!input.row.isSerialized || costChanged)) {
    productPatch.cost = nextCost;
  }

  const { error: prodErr } = await supabase
    .from('products')
    .update(productPatch)
    .eq('id', input.row.productId);

  if (prodErr) {
    throw mapBackendError(prodErr, 'products');
  }

  // 2. Обновление экземпляра (units) для серийных товаров.
  // ВАЖНО: В PostgreSQL на public.units выданы колоночные права UPDATE ТОЛЬКО на:
  // (condition, battery_health, diagnostics, kit, price, note, imei, imei2, serial_no, attrs, on_site).
  // Колонка units.cost НЕ имеет GRANT UPDATE для authenticated (её прямое включение вызывало 42501 permission denied у владельца!).
  if (input.row.isSerialized && input.row.unitId) {
    const rawUnitPatch: Record<string, unknown> = {
      price: nextPrice,
      condition: input.conditionLabel,
      battery_health:
        input.conditionLabel === 'Б/У' &&
        input.batteryHealth !== undefined &&
        input.batteryHealth !== null &&
        Number.isFinite(input.batteryHealth)
          ? Math.max(1, Math.min(100, Math.round(input.batteryHealth)))
          : null,
      note: input.comment?.trim() || null,
    };

    if (allowCost) {
      if (input.imei !== undefined) {
        const nextImei = cleanImeiDigits(input.imei) || null;
        const prevImei = cleanImeiDigits(input.row.imei) || null;
        if (nextImei !== prevImei) {
          rawUnitPatch.imei = nextImei;
        }
      }
      if (input.serialNo !== undefined) {
        const nextSn = input.serialNo.trim().toUpperCase() || null;
        const prevSn = (input.row.serialNo ?? '').trim().toUpperCase() || null;
        if (nextSn !== prevSn) {
          rawUnitPatch.serial_no = nextSn;
        }
      }
      if (costChanged && nextCost !== null) {
        const { data: unitRow } = await supabase
          .from('units')
          .select('attrs')
          .eq('id', input.row.unitId)
          .maybeSingle();
        const prevAttrs =
          unitRow &&
          typeof (unitRow as { attrs?: unknown }).attrs === 'object' &&
          (unitRow as { attrs?: unknown }).attrs !== null &&
          !Array.isArray((unitRow as { attrs?: unknown }).attrs)
            ? ((unitRow as { attrs: Record<string, unknown> }).attrs)
            : {};
        rawUnitPatch.attrs = {
          ...prevAttrs,
          cost_override: nextCost,
        };
      }
    }

    const unitPatch = filterGrantedUnitPatch(rawUnitPatch);
    if (Object.keys(unitPatch).length > 0) {
      const { error: unitErr } = await supabase
        .from('units')
        .update(unitPatch)
        .eq('id', input.row.unitId);

      if (unitErr) {
        throw mapBackendError(unitErr, 'units');
      }
    }
  } else if (!input.row.isSerialized && input.qty !== undefined && Number.isFinite(input.qty)) {
    // 3. Корректировка остатка количественного товара строго через проводку save_stock_document
    // (таблица public.stock защищена RLS от прямого UPDATE и обновляется только через stock_movements)
    const prevQty = Math.max(0, Math.trunc(Number(input.row.qty) || 0));
    const nextQty = Math.max(0, Math.trunc(input.qty));
    if (nextQty !== prevQty) {
      const rawWhId = String(input.row.warehouseId ?? '').trim();
      const targetWhId =
        rawWhId && input.row.warehouseZone !== 'reserve'
          ? rawWhId
          : await resolveDefaultRetailWarehouseId();
      const effectiveCost =
        allowCost && input.cost != null && Number.isFinite(input.cost)
          ? Math.max(0, Math.round(Number(input.cost) * 100) / 100)
          : allowCost && input.row.cost != null && Number.isFinite(input.row.cost)
            ? Math.max(0, Math.round(Number(input.row.cost) * 100) / 100)
            : 0;

      if (nextQty > prevQty) {
        const delta = nextQty - prevQty;
        const { error: adjErr } = await supabase.rpc('save_stock_document', {
          p_id: null,
          p_head: {
            request_id: generateUuid(),
            type: 'in',
            wh_to: targetWhId,
            note: `Ручная корректировка остатка из карточки (+${delta} шт.)`,
            extra_cost: 0,
            payments: [],
          },
          p_lines: [
            {
              product_id: input.row.productId,
              qty: delta,
              cost: effectiveCost,
              sale_price: nextPrice > 0 ? nextPrice : null,
              new_units: [],
              unit_ids: [],
              found_codes: [],
            },
          ],
          p_post: true,
        });
        if (adjErr) {
          throw mapBackendError(adjErr, 'save_stock_document');
        }
      } else {
        const delta = prevQty - nextQty;
        const { error: adjErr } = await supabase.rpc('save_stock_document', {
          p_id: null,
          p_head: {
            request_id: generateUuid(),
            type: 'writeoff',
            wh_from: targetWhId,
            reason: 'Ручная корректировка остатка',
            note: `Ручная корректировка остатка из карточки (-${delta} шт.)`,
            extra_cost: 0,
            payments: [],
          },
          p_lines: [
            {
              product_id: input.row.productId,
              qty: delta,
              cost: effectiveCost,
              new_units: [],
              unit_ids: [],
              found_codes: [],
            },
          ],
          p_post: true,
        });
        if (adjErr) {
          throw mapBackendError(adjErr, 'save_stock_document');
        }
      }
      qtyChanged = true;
    }
  }

  if (input.onSite !== undefined && input.onSite !== Boolean(input.row.onSite)) {
    await toggleProductSitePublication(input.row.productId, input.onSite);
  } else if (priceChanged || qtyChanged) {
    triggerWooSyncInBackground({
      reason: qtyChanged ? 'stock_change' : 'price_change',
      productIds: [input.row.productId],
    });
  }

  return { priceChanged };
}

export function useUpdateStockItem(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateStockItemInput) => updateStockItem(input, staff),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stockDocs'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}

export interface WriteOffLineInput {
  row: StockRow;
  qty: number;
}

export interface WriteOffStockInput {
  items: WriteOffLineInput[];
  reason: string;
  comment: string;
  requestId?: string;
}

export interface WriteOffStockResult {
  docNums: string[];
  writtenOffCount: number;
  totalCostLoss: number;
}

export async function writeOffStockItems(
  input: WriteOffStockInput,
  staff: StaffProfile,
): Promise<WriteOffStockResult> {
  if (!canViewCost(staff)) {
    throw new Error('Недостаточно прав для списания товаров со склада');
  }
  if (input.items.length === 0) {
    throw new Error('Не выбраны позиции для списания');
  }

  // Группируем по складу (wh_from), т.к. один документ writeoff привязан к одному складу
  const byWarehouse = new Map<string, WriteOffLineInput[]>();
  for (const item of input.items) {
    const whId = item.row.warehouseId;
    if (!whId) continue;
    const list = byWarehouse.get(whId) ?? [];
    list.push(item);
    byWarehouse.set(whId, list);
  }

  const docNums: string[] = [];
  const affectedProductIds = new Set<string>();
  let totalCostLoss = 0;

  for (const [whId, groupItems] of byWarehouse.entries()) {
    // Объединяем строки одного productId (собирая unit_ids для серийных товаров)
    const linesByProduct = new Map<
      string,
      { product_id: string; qty: number; unit_ids: string[]; cost: number; sale_price: number }
    >();

    for (const entry of groupItems) {
      const r = entry.row;
      const qty = r.isSerialized ? 1 : Math.max(1, Math.min(r.qty, Math.trunc(entry.qty)));
      affectedProductIds.add(r.productId);
      totalCostLoss += (r.cost ?? 0) * qty;

      const existing = linesByProduct.get(r.productId);
      if (existing) {
        existing.qty += qty;
        if (r.isSerialized && r.unitId) {
          existing.unit_ids.push(r.unitId);
        }
      } else {
        linesByProduct.set(r.productId, {
          product_id: r.productId,
          qty,
          unit_ids: r.isSerialized && r.unitId ? [r.unitId] : [],
          cost: Math.max(0, Number(r.cost ?? 0)),
          sale_price: Math.max(0, Number(r.price ?? 0)),
        });
      }
    }

    const pHead = {
      request_id: input.requestId ? `${input.requestId}-${whId.slice(0, 8)}` : generateUuid(),
      type: 'writeoff',
      wh_from: whId,
      reason: input.reason.trim(),
      note: `${input.reason.trim()}: ${input.comment.trim()}`,
    };

    const { data, error } = await supabase.rpc('save_stock_document', {
      p_id: null,
      p_head: pHead,
      p_lines: Array.from(linesByProduct.values()),
      p_post: true,
    });

    if (error) {
      throw mapBackendError(error, 'writeoff');
    }

    const docObj = (data ?? {}) as { num?: string };
    if (docObj.num) {
      docNums.push(String(docObj.num));
    }
  }

  triggerWooSyncInBackground({
    reason: 'receiving',
    productIds: Array.from(affectedProductIds),
  });

  return {
    docNums,
    writtenOffCount: input.items.reduce((acc, it) => acc + (it.row.isSerialized ? 1 : it.qty), 0),
    totalCostLoss,
  };
}

export function useWriteOffStockItems(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: WriteOffStockInput) => writeOffStockItems(input, staff),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stockDocs'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-dashboard-raw'] });
    },
  });
}

export interface BatchRepriceEntry {
  row: StockRow;
  newPrice: number;
}

export function buildRepricePlan(entries: BatchRepriceEntry[]) {
  const targets = new Map<string, {
    product_id: string; unit_id: string | null; warehouse_id: string; before: number; after: number;
  }>();
  for (const { row, newPrice } of entries) {
    if (!row.productId || (row.isSerialized && !row.unitId) ||
        !Number.isFinite(newPrice) || newPrice < 0 || !Number.isFinite(row.price) || row.price < 0) {
      throw new Error('Проверьте товар, серийный номер и цену.');
    }
    const key = row.isSerialized ? 'unit:' + row.unitId : 'product:' + row.productId;
    const target = { product_id: row.productId, unit_id: row.isSerialized ? row.unitId : null,
      warehouse_id: row.warehouseId, before: toKopeks(row.price) / 100, after: toKopeks(newPrice) / 100 };
    const previous = targets.get(key);
    if (previous && (previous.before !== target.before || previous.after !== target.after ||
        previous.product_id !== target.product_id || (row.isSerialized && previous.warehouse_id !== target.warehouse_id))) {
      throw new Error('Для одного товара указаны разные цены или склады. Проверьте выбор.');
    }
    targets.set(key, target);
  }
  const plan = Array.from(targets.values()).filter(row => row.before !== row.after);
  if (plan.length > 1000) throw new Error('Выберите до 1000 позиций за одну переоценку.');
  return plan;
}

export async function batchRepriceStockItems(
  entries: BatchRepriceEntry[],
  staff: StaffProfile,
): Promise<{ updatedCount: number }> {
  if (!canViewCost(staff)) {
    throw new Error('Массовая переоценка доступна только руководителю или управляющему');
  }
  if (entries.length === 0) {
    return { updatedCount: 0 };
  }

  const plan = buildRepricePlan(entries);
  if (!plan.length) return { updatedCount: 0 };
  if (isFeatureEnabled('enableTransactionalDocuments')) {
    const { data, error } = await supabase.rpc('icase3_reprice', { p_rows: plan });
    if (error) throw mapBackendError(error, 'icase3_reprice');
    if (data !== plan.length) throw new Error('Сервер не подтвердил пакет. Сверьте цены перед повтором.');
  } else {
    let confirmed = 0;
    for (const target of plan) {
      try {
        const response = target.unit_id
          ? await supabase.from('units').update({ price: target.after }).eq('id', target.unit_id)
            .eq('product_id', target.product_id).eq('warehouse_id', target.warehouse_id)
            .eq('status', 'in_stock').select('id').single()
          : await supabase.from('products').update({ price: target.after }).eq('id', target.product_id)
            .eq('price', target.before).select('id').single();
        if (response.error || !response.data?.id) throw new Error('Нет подтверждения позиции');
        confirmed++;
      } catch {
        throw new Error('Подтверждено ' + confirmed + ' из ' + plan.length +
          '. Обновите склад и сверьте цены перед повтором.');
      }
    }
  }
  triggerWooSyncInBackground({
    reason: 'price_change', productIds: Array.from(new Set(plan.map(row => row.product_id))),
  });
  return { updatedCount: plan.length };
}

export function useBatchRepriceStockItems(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entries: BatchRepriceEntry[]) => batchRepriceStockItems(entries, staff),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stockDocs'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
    },
  });
}

export interface SetStockUnitStatusInput {
  unitId: string | null;
  status: StockStatusKey;
  note?: string;
}

export async function setStockUnitStatus(input: SetStockUnitStatusInput): Promise<void> {
  if (!input.unitId) return;
  const safePatch = filterGrantedUnitPatch({
    note: input.note !== undefined ? input.note.trim() || null : undefined,
  });
  if (Object.keys(safePatch).length === 0) return;

  const { error } = await supabase
    .from('units')
    .update(safePatch)
    .eq('id', input.unitId);

  if (error) {
    throw mapBackendError(error, 'units');
  }
}

export function useSetStockUnitStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SetStockUnitStatusInput) => setStockUnitStatus(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stockDocs'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}

export interface PriceListUpdateEntry {
  productId: string;
  unitIds: string[];
  newRetailPrice?: number;
  newPurchasePrice?: number;
}

export interface ImportPriceListUpdatesInput {
  entries: PriceListUpdateEntry[];
  onProgress?: (done: number, total: number) => void;
}

export async function importPriceListUpdates(
  input: ImportPriceListUpdatesInput,
  staff: StaffProfile,
): Promise<{ updatedProductsCount: number }> {
  if (!canViewCost(staff)) {
    throw new Error('Импорт прайсов доступен только руководителю или управляющему');
  }
  const { entries, onProgress } = input;
  if (entries.length === 0) {
    return { updatedProductsCount: 0 };
  }

  const BATCH_SIZE = 10;
  const affectedProductIds: string[] = [];
  let done = 0;

  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const chunk = entries.slice(i, i + BATCH_SIZE);

    await Promise.all(
      chunk.map(async (entry) => {
        const productPatch: Record<string, unknown> = {};
        if (entry.newRetailPrice != null && Number.isFinite(entry.newRetailPrice)) {
          productPatch.price = Math.max(0, Math.round(entry.newRetailPrice * 100) / 100);
        }
        if (entry.newPurchasePrice != null && Number.isFinite(entry.newPurchasePrice)) {
          productPatch.cost = Math.max(0, Math.round(entry.newPurchasePrice * 100) / 100);
        }

        if (Object.keys(productPatch).length === 0) {
          return;
        }

        // Строго UPDATE существующего товара по id — никаких INSERT / дублей
        const { error: prodErr } = await supabase
          .from('products')
          .update(productPatch)
          .eq('id', entry.productId);
        if (prodErr) {
          throw mapBackendError(prodErr, 'products');
        }

        // Синхронизируем розничные цены у активных серийных экземпляров (без колонки cost, закрытой GRANT UPDATE на units)
        const safeUnitPricePatch = filterGrantedUnitPatch({
          price: productPatch.price,
        });
        if (entry.unitIds.length > 0 && Object.keys(safeUnitPricePatch).length > 0) {
          const { error: unitErr } = await supabase
            .from('units')
            .update(safeUnitPricePatch)
            .in('id', entry.unitIds);
          if (unitErr) {
            throw mapBackendError(unitErr, 'units');
          }
        }

        affectedProductIds.push(entry.productId);
      }),
    );

    done = Math.min(entries.length, i + chunk.length);
    onProgress?.(done, entries.length);
  }

  if (affectedProductIds.length > 0) {
    triggerWooSyncInBackground({
      reason: 'price_change',
      productIds: affectedProductIds,
    });
  }

  return { updatedProductsCount: affectedProductIds.length };
}

export function useImportPriceListUpdates(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ImportPriceListUpdatesInput) => importPriceListUpdates(input, staff),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['stockDocs'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
    },
  });
}

export function useToggleSitePublication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, enabled }: { productId: string; enabled: boolean }) =>
      toggleProductSitePublication(productId, enabled),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
    },
  });
}

export async function fetchStockDocuments(staff: StaffProfile): Promise<StockDocumentRecord[]> {
  const allowCost = canViewCost(staff);
  const cols = await resolveAllowedColumns();
  const lineCols = cols.stock_doc_lines || 'id,doc_id,product_id,qty,expected,counted,sale_price,new_units,unit_ids,found_codes';

  const [docsRows, whRes, supRes, staffRes] = await Promise.all([
    fetchAllPostgrestRows<Record<string, unknown>>(
      (from, to) =>
        supabase
          .from('stock_docs')
          .select('id,num,type,status,wh_from,wh_to,supplier_id,invoice,reason,note,created_by,created_at,posted_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
      { maxRows: 5000, context: 'stock_docs' },
    ),
    supabase.from('warehouses').select('id,name').then((r) => (Array.isArray(r.data) ? r.data : []), () => []),
    supabase.from('suppliers').select('id,name').then((r) => (Array.isArray(r.data) ? r.data : []), () => []),
    supabase.from('staff').select('id,full_name').then((r) => (Array.isArray(r.data) ? r.data : []), () => []),
  ]);

  if (docsRows.length === 0) return [];

  const docIds = docsRows.map((d) => String(d.id));
  const chunkSize = 200;
  const allLineRows: Array<Record<string, unknown>> = [];
  for (let i = 0; i < docIds.length; i += chunkSize) {
    const chunk = docIds.slice(i, i + chunkSize);
    const chunkLines = await safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('stock_doc_lines')
        .select(lineCols)
        .in('doc_id', chunk)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    );
    allLineRows.push(...chunkLines);
  }

  const productIds = Array.from(
    new Set(allLineRows.map((l) => String(l.product_id ?? '')).filter(Boolean)),
  );
  const prodById = new Map<string, { name: string; sku: string; barcode: string; price: number }>();
  for (let i = 0; i < productIds.length; i += chunkSize) {
    const chunk = productIds.slice(i, i + chunkSize);
    const prods = await safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('products')
        .select('id,name,sku,barcode,price')
        .in('id', chunk)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    );
    for (const p of prods) {
      prodById.set(String(p.id), {
        name: String(p.name ?? 'Товар'),
        sku: String(p.sku ?? ''),
        barcode: String(p.barcode ?? ''),
        price: Number(p.price ?? 0),
      });
    }
  }

  const whNameById = new Map<string, string>();
  for (const w of whRes as Array<Record<string, unknown>>) {
    whNameById.set(String(w.id), String(w.name ?? 'Склад'));
  }
  const supNameById = new Map<string, string>();
  for (const s of supRes as Array<Record<string, unknown>>) {
    supNameById.set(String(s.id), String(s.name ?? 'Поставщик'));
  }
  const staffNameById = new Map<string, string>([[staff.id, staff.fullName]]);
  for (const stRow of staffRes as Array<Record<string, unknown>>) {
    if (stRow.id && stRow.full_name) {
      staffNameById.set(String(stRow.id), String(stRow.full_name));
    }
  }

  const linesByDoc = new Map<string, StockDocumentLineRecord[]>();
  for (const l of allLineRows) {
    const docId = String(l.doc_id ?? '');
    const pid = String(l.product_id ?? '');
    const prod = prodById.get(pid);
    const lineCost =
      allowCost && l.cost != null && Number.isFinite(Number(l.cost)) ? Number(l.cost) : null;
    const salePrice =
      l.sale_price != null && Number.isFinite(Number(l.sale_price))
        ? Number(l.sale_price)
        : prod?.price ?? null;

    const codes: string[] = [];
    const unitSnapshots: StockDocumentUnitSnapshot[] = [];
    if (Array.isArray(l.new_units)) {
      for (const u of l.new_units as Array<Record<string, unknown>>) {
        const imeiStr = String(u.imei ?? '').trim();
        const serialStr = String(u.serial_no ?? '').trim();
        const code = imeiStr || serialStr;
        if (code) {
          codes.push(code);
          const rawCond = String(u.condition ?? '').trim();
          const batteryRaw = u.battery ?? u.battery_health;
          const batteryNum =
            batteryRaw != null && batteryRaw !== '' && Number.isFinite(Number(batteryRaw))
              ? Math.max(0, Math.min(100, Math.round(Number(batteryRaw))))
              : null;
          const unitCost =
            allowCost && u.cost != null && Number.isFinite(Number(u.cost))
              ? Number(u.cost)
              : lineCost;
          const unitSalePrice =
            u.sale_price != null && Number.isFinite(Number(u.sale_price))
              ? Number(u.sale_price)
              : u.price != null && Number.isFinite(Number(u.price))
                ? Number(u.price)
                : salePrice;
          unitSnapshots.push({
            code,
            trackingType: /^\d{15}$/.test(code) ? 'imei' : 'serial',
            condition: isUsedConditionText(rawCond) || batteryNum != null ? 'used' : 'new',
            batteryHealth: batteryNum,
            storage: String(u.memory ?? u.storage ?? '').trim(),
            color: String(u.color ?? '').trim(),
            cost: unitCost,
            salePrice: unitSalePrice,
          });
        }
      }
    }
    if (Array.isArray(l.found_codes)) {
      for (const c of l.found_codes) {
        const code = String(c ?? '').trim();
        if (code && !codes.includes(code)) codes.push(code);
      }
    }

    const qtyNum =
      l.qty != null
        ? Number(l.qty)
        : l.counted != null && l.expected != null
          ? Number(l.counted) - Number(l.expected)
          : codes.length || 0;

    const bucket = linesByDoc.get(docId) ?? [];
    bucket.push({
      id: Number(l.id ?? bucket.length + 1),
      docId,
      productId: pid,
      productName: prod?.name ?? 'Товар',
      sku: prod?.sku ?? '',
      barcode: prod?.barcode ?? '',
      qty: qtyNum,
      expected: l.expected != null ? Number(l.expected) : null,
      counted: l.counted != null ? Number(l.counted) : null,
      cost: lineCost,
      salePrice,
      codes,
      unitSnapshots: unitSnapshots.length > 0 ? unitSnapshots : undefined,
    });
    linesByDoc.set(docId, bucket);
  }

  return docsRows.map((d): StockDocumentRecord => {
    const id = String(d.id);
    const whFromId = d.wh_from ? String(d.wh_from) : null;
    const whToId = d.wh_to ? String(d.wh_to) : null;
    const supplierId = d.supplier_id ? String(d.supplier_id) : null;
    const createdBy = d.created_by ? String(d.created_by) : null;
    const docLines = linesByDoc.get(id) ?? [];

    let totalQty = 0;
    let totalCostKopeks = 0;
    for (const line of docLines) {
      const absQty = Math.abs(line.qty);
      totalQty += absQty;
      if (allowCost && line.cost != null) {
        totalCostKopeks += Math.round(line.cost * 100) * absQty;
      }
    }

    const rawType = String(d.type ?? 'in') as StockDocTypeKey;
    const rawStatus = String(d.status ?? 'posted');
    const status: StockDocumentRecord['status'] =
      rawStatus === 'draft' || rawStatus === 'cancelled' ? rawStatus : 'posted';

    return {
      id,
      num: String(d.num ?? id.slice(0, 8).toUpperCase()),
      type: rawType,
      status,
      whFromId,
      whFromName: (whFromId && whNameById.get(whFromId)) || '',
      whToId,
      whToName: (whToId && whNameById.get(whToId)) || '',
      supplierId,
      supplierName: (supplierId && supNameById.get(supplierId)) || '',
      invoice: String(d.invoice ?? ''),
      reason: String(d.reason ?? ''),
      note: String(d.note ?? ''),
      createdBy,
      createdByName: (createdBy && staffNameById.get(createdBy)) || 'Сотрудник',
      createdAt: String(d.created_at ?? ''),
      postedAt: d.posted_at ? String(d.posted_at) : null,
      linesCount: docLines.length,
      totalQty,
      totalCost: allowCost ? totalCostKopeks / 100 : null,
      lines: docLines,
    };
  });
}

export async function fetchStockDocumentsCount(): Promise<number> {
  const rows = await fetchAllPostgrestRows<Record<string, unknown>>(
    (from, to) =>
      supabase
        .from('stock_docs')
        .select('id')
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    { maxRows: 5000, context: 'stock_docs_count' },
  );
  return rows.length;
}

export function useStockDocumentsCount(enabled = true) {
  const queryClient = useQueryClient();
  const queryKey = ['stockDocs', 'count'] as const;
  return useQuery({
    queryKey,
    queryFn: () => withOfflineQueryFallback(queryClient, queryKey, fetchStockDocumentsCount),
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useStockDocuments(staff: StaffProfile, enabled = true) {
  return useQuery({
    queryKey: ['stockDocs', staff.id, normalizeUserRole(staff) ?? 'seller'],
    queryFn: () => fetchStockDocuments(staff),
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}
