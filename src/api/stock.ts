import { withOfflineQueryFallback } from '../utils/offlineCache';
import { triggerWooSyncInBackground } from './woo';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { compressImage } from '../utils/compressImage';
import { cleanImeiDigits, generateUuid, toKopeks } from '../utils/format';
import {
  fetchAllPostgrestRows,
  mapBackendError,
  resolveAllowedColumns,
  SAFE_PRODUCT_COLUMNS,
  SAFE_UNIT_COLUMNS,
  supabase,
} from './client';
import {
  canViewCost,
  type CategoryRecord,
  type CreateProductInput,
  type ImeiHistoryDetails,
  type ImeiTimelineEvent,
  type ReceiveStockInput,
  type StaffProfile,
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

export async function fetchStockList(staff: StaffProfile): Promise<StockListResponse> {
  const cols = await resolveAllowedColumns();
  const productSelect = cols.products || SAFE_PRODUCT_COLUMNS;
  const unitSelect = cols.units || SAFE_UNIT_COLUMNS;
  const allowCost = canViewCost(staff);

  const [pointsRes, whRes, catRes, supRes, rawProducts, stockRowsData, unitRowsData, prodCosts, unitCosts] =
    await Promise.all([
      supabase.from('points').select('id,name,is_active').order('sort', { ascending: true }),
      supabase.from('warehouses').select('id,name,kind,address,point_id,is_active').order('sort', { ascending: true }),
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
  for (const pt of (pointsRes.data ?? []) as Array<Record<string, unknown>>) {
    pointNameById.set(String(pt.id), String(pt.name ?? 'Точка'));
  }

  const warehouses: WarehouseRecord[] = ((whRes.data ?? []) as Array<Record<string, unknown>>)
    .filter((w) => w.is_active !== false)
    .map((w) => {
      const pointId = w.point_id ? String(w.point_id) : null;
      return {
        id: String(w.id),
        name: String(w.name ?? 'Склад'),
        kind: String(w.kind ?? ''),
        address: String(w.address ?? ''),
        pointId,
        pointName: (pointId && pointNameById.get(pointId)) || String(w.name ?? 'Склад'),
        isActive: true,
      };
    });

  const warehouseById = new Map<string, WarehouseRecord>(warehouses.map((w) => [w.id, w]));

  const categories: CategoryRecord[] = ((catRes.data ?? []) as Array<Record<string, unknown>>).map((c) => ({
    id: String(c.id),
    name: String(c.name ?? 'Категория'),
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
    };

    const unitPrice =
      rawUnit.price != null && rawUnit.price !== ''
        ? Number(rawUnit.price)
        : Number(prod.price ?? 0);

    const unitCost = allowCost
      ? (unitCosts.get(uid) ?? prodCosts.get(pid) ?? (rawUnit.cost != null ? Number(rawUnit.cost) : null))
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
      memory: String(attrs.storage ?? prod.memory ?? '').trim(),
      color: String(attrs.color ?? prod.color ?? '').trim(),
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
    };
  });

  return {
    rows,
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

export async function uploadCompressedDevicePhoto(file: File): Promise<UploadedDevicePhoto> {
  const compressed = await compressImage(file);
  const previewUrl = URL.createObjectURL(compressed);
  const storagePath = `intake/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;

  try {
    const { error } = await supabase.storage
      .from(DOC_PHOTOS_BUCKET)
      .upload(storagePath, compressed, { contentType: 'image/jpeg', upsert: false });

    if (error) {
      // Безопасный fallback: если бакет закрыт для текущей роли или стенд локальный — сохраняем локальное превью
      return {
        id: generateUuid(),
        storagePath: previewUrl,
        previewUrl,
        name: compressed.name,
        sizeBytes: compressed.size,
      };
    }
  } catch {
    return {
      id: generateUuid(),
      storagePath: previewUrl,
      previewUrl,
      name: compressed.name,
      sizeBytes: compressed.size,
    };
  }

  return {
    id: generateUuid(),
    storagePath,
    previewUrl,
    name: compressed.name,
    sizeBytes: compressed.size,
  };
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

  const { data, error } = await supabase
    .from('products')
    .insert({
      name: cleanName,
      category_id: input.categoryId || null,
      barcode: cleanBarcode,
      condition: 'Новый',
      is_archived: false,
      track_serial: trackSerial,
      price: input.price && input.price > 0 ? toKopeks(input.price) / 100 : 0,
    })
    .select('id,name,category_id,track_serial,barcode,condition,price')
    .single();

  if (error) throw mapBackendError(error, 'products');
  const row = data as Record<string, unknown>;
  return {
    id: String(row.id),
    name: String(row.name ?? cleanName),
    categoryId: String(row.category_id ?? input.categoryId ?? ''),
    trackSerial: Boolean(row.track_serial),
    barcode: String(row.barcode ?? ''),
    condition: String(row.condition ?? 'Новый'),
    price: Number(row.price ?? 0),
    cost: canViewCost(staff) ? 0 : null,
  };
}

async function resolveOrCreateProduct(line: {
  modelName: string;
  productId?: string | null;
  categoryId?: string | null;
  trackingType: 'imei' | 'serial' | 'quantity';
  condition: 'new' | 'used';
  retailPrice: number;
}): Promise<{ id: string; trackSerial: boolean }> {
  const desiredTrackSerial = line.trackingType !== 'quantity';
  if (line.productId) {
    const { data: existingProd } = await supabase
      .from('products')
      .select('id,track_serial,category_id')
      .eq('id', line.productId)
      .maybeSingle();

    if (existingProd) {
      const currentTrack = Boolean((existingProd as { track_serial?: boolean }).track_serial);
      const currentCat = (existingProd as { category_id?: unknown }).category_id;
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
        // У товара уже есть живые серийные экземпляры, а приёмка идёт в другом режиме — ищем/создаём совместимую карточку ниже
      } else {
        if (line.categoryId && !currentCat) {
          await supabase
            .from('products')
            .update({ category_id: line.categoryId })
            .eq('id', line.productId);
        }
        return { id: line.productId, trackSerial: currentTrack };
      }
    } else {
      return { id: line.productId, trackSerial: desiredTrackSerial };
    }
  }

  const cleanName = line.modelName.trim();
  const condDb = line.condition === 'used' ? 'Б/у отличное' : 'Новый';

  const { data: found } = await supabase
    .from('products')
    .select('id,track_serial')
    .eq('is_archived', false)
    .ilike('name', cleanName)
    .limit(5);

  if (Array.isArray(found)) {
    const exactMatch = found.find(
      (p) => Boolean((p as { track_serial?: boolean }).track_serial) === desiredTrackSerial,
    );
    if (exactMatch) {
      return {
        id: String((exactMatch as { id: string }).id),
        trackSerial: desiredTrackSerial,
      };
    }
  }

  const { data: created, error } = await supabase
    .from('products')
    .insert({
      name: cleanName,
      category_id: line.categoryId || null,
      condition: condDb,
      is_archived: false,
      track_serial: desiredTrackSerial,
      price: toKopeks(line.retailPrice) / 100,
    })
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
): Promise<{ docId: string; docNum: string }> {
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
    const costRub = allowCost ? toKopeks(line.purchasePrice) / 100 : 0;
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
        note: line.note?.trim() || null,
        cost: costRub,
        price: retailRub,
      };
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

  return { docId, docNum };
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

export function useStockList(staff: StaffProfile) {
  const queryClient = useQueryClient();
  const queryKey = ['stockList', staff.id, staff.role] as const;
  return useQuery({
    queryKey,
    queryFn: () => withOfflineQueryFallback(queryClient, queryKey, () => fetchStockList(staff)),
    staleTime: 20_000,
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
    onSuccess: (_res, variables) => {
      const receivedProductIds = Array.from(
        new Set(
          variables.lines
            .map((l) => l.productId)
            .filter((pid): pid is string => Boolean(pid)),
        ),
      );
      triggerWooSyncInBackground({
        reason: 'receiving',
        productIds: receivedProductIds,
      });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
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
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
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
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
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
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
    },
  });
}


export interface UpdateStockItemInput {
  row: StockRow;
  model: string;
  categoryId: string | null;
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
}

export async function updateStockItem(
  input: UpdateStockItemInput,
  staff: StaffProfile,
): Promise<{ priceChanged: boolean }> {
  const allowCost = canViewCost(staff);
  const cleanName = input.model.trim();
  if (!cleanName) {
    throw new Error('Укажите название модели');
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

  // 1. Обновление карточки товара (products)
  const productPatch: Record<string, unknown> = {
    name: cleanName,
    price: nextPrice,
  };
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
  if (allowCost && input.cost !== undefined && input.cost !== null && Number.isFinite(input.cost)) {
    productPatch.cost = Math.max(0, Math.round(Number(input.cost) * 100) / 100);
  }

  const { error: prodErr } = await supabase
    .from('products')
    .update(productPatch)
    .eq('id', input.row.productId);

  if (prodErr) {
    throw mapBackendError(prodErr, 'products');
  }

  // 2. Обновление экземпляра (units) для серийных товаров
  if (input.row.isSerialized && input.row.unitId) {
    const unitPatch: Record<string, unknown> = {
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
        unitPatch.imei = cleanImeiDigits(input.imei) || null;
      }
      if (input.serialNo !== undefined) {
        unitPatch.serial_no = input.serialNo.trim().toUpperCase() || null;
      }
      if (input.cost !== undefined && input.cost !== null && Number.isFinite(input.cost)) {
        unitPatch.cost = Math.max(0, Math.round(Number(input.cost) * 100) / 100);
      }
    }

    const { error: unitErr } = await supabase
      .from('units')
      .update(unitPatch)
      .eq('id', input.row.unitId);

    if (unitErr) {
      throw mapBackendError(unitErr, 'units');
    }
  } else if (!input.row.isSerialized && input.qty !== undefined && Number.isFinite(input.qty)) {
    // 3. Обновление остатка количественного товара (stock)
    const nextQty = Math.max(0, Math.trunc(input.qty));
    if (nextQty !== input.row.qty) {
      const { error: stkErr } = await supabase
        .from('stock')
        .update({ qty: nextQty })
        .eq('product_id', input.row.productId)
        .eq('warehouse_id', input.row.warehouseId);

      if (stkErr) {
        throw mapBackendError(stkErr, 'stock');
      }
    }
  }

  if (priceChanged) {
    triggerWooSyncInBackground({
      reason: 'price_change',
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
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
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
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
    },
  });
}

export interface BatchRepriceEntry {
  row: StockRow;
  newPrice: number;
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

  const affectedProductIds = new Set<string>();
  const productPriceMap = new Map<string, number>();

  for (const entry of entries) {
    const cleanPrice = Math.max(0, Math.round(Number(entry.newPrice) * 100) / 100);
    affectedProductIds.add(entry.row.productId);
    productPriceMap.set(entry.row.productId, cleanPrice);

    if (entry.row.isSerialized && entry.row.unitId) {
      const { error } = await supabase
        .from('units')
        .update({ price: cleanPrice })
        .eq('id', entry.row.unitId);
      if (error) {
        throw mapBackendError(error, 'units');
      }
    }
  }

  for (const [productId, cleanPrice] of productPriceMap.entries()) {
    const { error } = await supabase
      .from('products')
      .update({ price: cleanPrice })
      .eq('id', productId);
    if (error) {
      throw mapBackendError(error, 'products');
    }
  }

  triggerWooSyncInBackground({
    reason: 'price_change',
    productIds: Array.from(affectedProductIds),
  });

  return { updatedCount: entries.length };
}

export function useBatchRepriceStockItems(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entries: BatchRepriceEntry[]) => batchRepriceStockItems(entries, staff),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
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
  const patch: Record<string, unknown> = {
    status: input.status,
  };
  if (input.note !== undefined) {
    patch.note = input.note.trim() || null;
  }
  const { error } = await supabase
    .from('units')
    .update(patch)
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
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['imeiHistory'] });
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

        // Синхронизируем цены у активных серийных экземпляров этого товара
        if (entry.unitIds.length > 0) {
          const { error: unitErr } = await supabase
            .from('units')
            .update(productPatch)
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
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
    },
  });
}
