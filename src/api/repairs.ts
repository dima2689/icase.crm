import { isFeatureEnabled } from '../core/flags/featureFlags';
import { queryKeys, invalidateChange } from '../core/workspace/queryKeys';
import { withOfflineQueryFallback } from '../utils/offlineCache';
import { normalizeApiRepair } from '../core/api';
import { useEffect } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import { normalizeUserRole } from '../auth/permissions';
import {
  loadSavedRepairSuppliers,
  parseAppearanceField,
  rememberRepairSupplier,
  serializeAppearanceField,
} from '../services/repairs/repairIntakeCodec';
import { SERVICES_CATALOG_UPDATED_EVENT } from '../services/servicesCatalog';
import { uploadCompressedPhotoToBucket } from '../utils/imageCompression';
import {
  extractPhone10,
  formatPhoneDisplay,
  fromKopeks,
  generateUuid,
  toKopeks,
} from '../utils/format';
import {
  mapBackendError,
  resolveAllowedColumns,
  safeFetchAllPostgrestRows,
  SAFE_PRODUCT_COLUMNS,
  supabase,
} from './client';
import type {
  AvailableServicePart,
  RepairCustomPartLine,
  RepairPartLine,
  RepairPhotoItem,
  RepairRecord,
  RepairServiceLine,
  RepairStatusKey,
  SalePaymentPayload,
  StaffProfile,
  StorePoint,
  UploadedDevicePhoto,
} from './types';

const REPAIR_PHOTOS_BUCKET = 'repair-photos';
const SAFE_REPAIR_PART_COLUMNS = 'id,repair_id,product_id,warehouse_id,name,qty,price,returned';
const REPAIR_COLUMNS_EXTENDED =
  'id,num,point_id,customer_id,device,imei,problem,kit,appearance,device_pass,status,master_id,master,diagnosis,estimate,approved,approved_sum,final_price,due_date,ready_at,closed_at,warranty_days,cancel_reason,created_at';
const REPAIR_COLUMNS_BASE =
  'id,num,point_id,customer_id,device,imei,problem,kit,appearance,device_pass,status,master,diagnosis,estimate,approved,approved_sum,final_price,due_date,ready_at,closed_at,warranty_days,cancel_reason,created_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface RepairWorkDraftInput {
  existingDbLineId?: number;
  name: string;
  price: number;
  qty?: number;
  serviceId?: string | null;
}

export interface RepairStaffOption {
  id: string;
  fullName: string;
  role: string;
  pointId: string | null;
}

const VALID_REPAIR_STATUSES = new Set<RepairStatusKey>([
  'new',
  'diag',
  'approve',
  'work',
  'parts',
  'ready',
  'done',
  'cancel',
]);

function normalizeRepairStatus(raw: unknown): RepairStatusKey {
  const s = String(raw ?? 'new') as RepairStatusKey;
  return VALID_REPAIR_STATUSES.has(s) ? s : 'new';
}

function isMissingRpcError(err: unknown): boolean {
  const raw = err as { code?: string; message?: string } | null;
  const code = String(raw?.code ?? '');
  const msg = String(raw?.message ?? '');
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    /could not find the function|function .* does not exist/i.test(msg)
  );
}

function isForeignKeyViolation(err: unknown): boolean {
  const raw = err as { code?: string; message?: string } | null;
  const code = String(raw?.code ?? '');
  const msg = String(raw?.message ?? '');
  return code === '23503' || /foreign key constraint/i.test(msg);
}

async function resolveOrCreateServiceCustomer(
  phoneInput: string,
  nameInput: string,
): Promise<{ id: string; name: string; phone: string }> {
  const key = extractPhone10(phoneInput);
  const trimmedName = nameInput.trim() || 'Клиент';

  if (key.length === 10) {
    const existing = await supabase
      .from('customers')
      .select('id,name,phone')
      .eq('phone', key)
      .limit(1)
      .maybeSingle();

    if (!existing.error && existing.data) {
      const row = existing.data as { id: string; name?: string; phone?: string };
      if (trimmedName && (!row.name || row.name === 'Без имени')) {
        await supabase.from('customers').update({ name: trimmedName }).eq('id', row.id);
      }
      return {
        id: String(row.id),
        name: row.name && row.name !== 'Без имени' ? String(row.name) : trimmedName,
        phone: formatPhoneDisplay(String(row.phone ?? key)),
      };
    }
  }

  const { data, error } = await supabase
    .from('customers')
    .insert({
      name: trimmedName,
      phone: key.length === 10 ? key : null,
      source: 'Сервис',
    })
    .select('id,name,phone')
    .single();

  if (error) throw mapBackendError(error, 'customers');
  const created = data as { id: string; name?: string; phone?: string };
  return {
    id: String(created.id),
    name: String(created.name ?? trimmedName),
    phone: key.length === 10 ? formatPhoneDisplay(key) : '',
  };
}

export function computeRepairTotal(params: {
  status: RepairStatusKey;
  finalPrice: number;
  approvedSum: number | null;
  estimate: number;
  appearance?: string;
  services: RepairServiceLine[];
  parts: RepairPartLine[];
}): number {
  if ((params.status === 'done' || params.status === 'cancel') && params.finalPrice > 0) {
    return params.finalPrice;
  }
  const worksK = params.services.reduce(
    (acc, s) => acc + toKopeks(s.price) * Math.max(1, Number(s.qty) || 1),
    0,
  );
  const activeParts = params.parts.filter((p) => !p.returned);
  const partsK = activeParts.reduce(
    (acc, p) => acc + toKopeks(p.price) * Math.max(1, Number(p.qty) || 1),
    0,
  );
  const parsedApp = params.appearance ? parseAppearanceField(params.appearance) : null;
  const externalPartsK = parsedApp
    ? partsK === 0
      ? toKopeks(parsedApp.partsCost)
      : toKopeks(parsedApp.customPartsClientPrice)
    : 0;
  const linesK = worksK + partsK + externalPartsK;
  if (linesK > 0) return fromKopeks(linesK);
  if (params.approvedSum != null && params.approvedSum > 0) return params.approvedSum;
  return params.estimate;
}

export function computeRepairPartsPurchaseCost(params: {
  appearance?: string;
  parts: RepairPartLine[];
}): number {
  const activeParts = params.parts.filter((p) => !p.returned);
  const whCostK = activeParts.reduce(
    (acc, p) => acc + toKopeks(Number(p.cost ?? 0)) * Math.max(1, Number(p.qty) || 1),
    0,
  );
  const customCostK = params.appearance
    ? toKopeks(parseAppearanceField(params.appearance).customPartsPurchaseCost)
    : 0;
  return fromKopeks(whCostK + customCostK);
}

async function syncRepairEstimateWithLines(repairId: string): Promise<void> {
  try {
    const [repRes, svcRes, partRes] = await Promise.all([
      supabase.from('repairs').select('id,status,appearance,estimate,approved_sum').eq('id', repairId).maybeSingle(),
      supabase.from('repair_services').select('price,qty').eq('repair_id', repairId),
      supabase.from('repair_parts').select('price,qty,returned').eq('repair_id', repairId),
    ]);
    if (repRes.error || !repRes.data) return;
    const rep = repRes.data as {
      status?: string;
      appearance?: string | null;
      estimate?: number | null;
      approved_sum?: number | null;
    };
    const svcRows = Array.isArray(svcRes.data) ? (svcRes.data as Array<{ price?: number; qty?: number }>) : [];
    const partRows = Array.isArray(partRes.data)
      ? (partRes.data as Array<{ price?: number; qty?: number; returned?: boolean }>)
      : [];

    const worksK = svcRows.reduce(
      (acc, s) => acc + toKopeks(Number(s.price ?? 0)) * Math.max(1, Number(s.qty) || 1),
      0,
    );
    const activeParts = partRows.filter((p) => !p.returned);
    const partsK = activeParts.reduce(
      (acc, p) => acc + toKopeks(Number(p.price ?? 0)) * Math.max(1, Number(p.qty) || 1),
      0,
    );
    const parsedAppSync = rep.appearance ? parseAppearanceField(rep.appearance) : null;
    const extPartsK = parsedAppSync
      ? partsK === 0
        ? toKopeks(parsedAppSync.partsCost)
        : toKopeks(parsedAppSync.customPartsClientPrice)
      : 0;
    const totalLinesRub = fromKopeks(worksK + partsK + extPartsK);

    if (svcRows.length > 0 || activeParts.length > 0 || extPartsK > 0) {
      if (toKopeks(Number(rep.estimate ?? 0)) !== toKopeks(totalLinesRub)) {
        const patch: Record<string, unknown> = { estimate: totalLinesRub };
        const rpcRes = await supabase.rpc('repair_update', {
          p_id: repairId,
          p: patch,
        });
        if (rpcRes.error && isMissingRpcError(rpcRes.error)) {
          await supabase.from('repairs').update({ estimate: totalLinesRub }).eq('id', repairId);
        }
      }
    }
  } catch {
    // non-fatal background sync of estimate field
  }
}

async function uploadCompressedRepairPhoto(file: File): Promise<UploadedDevicePhoto> {
  return uploadCompressedPhotoToBucket(file, REPAIR_PHOTOS_BUCKET);
}

export async function fetchRepairsList(params: {
  pointId: string | null;
  points: StorePoint[];
}): Promise<RepairRecord[]> {
  const cols = await resolveAllowedColumns();
  const partCols = cols.repair_parts || SAFE_REPAIR_PART_COLUMNS;

  const runSelect = async (selectCols: string) => {
    let q = supabase
      .from('repairs')
      .select(selectCols)
      .order('created_at', { ascending: false })
      .limit(400);
    if (params.pointId && params.pointId !== 'all') {
      q = q.eq('point_id', params.pointId);
    }
    return q;
  };

  let repRes = await runSelect(REPAIR_COLUMNS_EXTENDED);
  if (repRes.error && /column .*master_id/i.test(String(repRes.error.message ?? ''))) {
    repRes = await runSelect(REPAIR_COLUMNS_BASE);
  }
  if (repRes.error) throw mapBackendError(repRes.error, 'repairs');

  const rawRepairs = (repRes.data ?? []) as unknown as Array<Record<string, unknown>>;
  if (rawRepairs.length === 0) return [];

  const repairIds = rawRepairs.map((r) => String(r.id));
  const repairNums = Array.from(
    new Set(rawRepairs.map((r) => (r.num ? String(r.num).trim() : '')).filter(Boolean)),
  );
  const customerIds = Array.from(
    new Set(rawRepairs.map((r) => (r.customer_id ? String(r.customer_id) : '')).filter(Boolean)),
  );

  const [custRes, svcRes, partRes, cashRes] = await Promise.all([
    customerIds.length > 0
      ? supabase
          .from('customers')
          .select('id,name,phone')
          .in('id', customerIds)
          .then(
            (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
            () => [] as Array<Record<string, unknown>>,
          )
      : Promise.resolve([] as Array<Record<string, unknown>>),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('repair_services')
        .select('id,repair_id,service_id,name,price,qty')
        .in('repair_id', repairIds)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('repair_parts')
        .select(partCols)
        .in('repair_id', repairIds)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    repairNums.length > 0
      ? supabase
          .from('cash_ops')
          .select('ref,type,amount')
          .in('ref', repairNums)
          .in('type', ['prepay', 'repair', 'refund'])
          .then(
            (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
            () => [] as Array<Record<string, unknown>>,
          )
      : Promise.resolve([] as Array<Record<string, unknown>>),
  ]);

  const pointNameMap = new Map<string, string>(params.points.map((p) => [p.id, p.name]));
  const customerMap = new Map<string, { name: string; phone: string }>();
  for (const c of custRes) {
    customerMap.set(String(c.id), {
      name: String(c.name ?? 'Клиент'),
      phone: c.phone ? formatPhoneDisplay(String(c.phone)) : '',
    });
  }

  const paidKopeksByNum = new Map<string, number>();
  for (const op of cashRes) {
    const ref = String(op.ref ?? '').trim();
    if (!ref) continue;
    paidKopeksByNum.set(ref, (paidKopeksByNum.get(ref) ?? 0) + toKopeks(Number(op.amount ?? 0)));
  }

  const servicesByRepair = new Map<string, RepairServiceLine[]>();
  for (const s of svcRes) {
    const rid = String(s.repair_id ?? '');
    const list = servicesByRepair.get(rid) ?? [];
    list.push({
      id: Number(s.id ?? 0),
      repairId: rid,
      serviceId: s.service_id ? String(s.service_id) : null,
      name: String(s.name ?? ''),
      price: Number(s.price ?? 0),
      qty: Math.max(1, Number(s.qty ?? 1)),
    });
    servicesByRepair.set(rid, list);
  }

  const partProductIds = Array.from(
    new Set(
      partRes
        .map((p) => (p.product_id ? String(p.product_id) : ''))
        .filter((pid) => pid.length > 0),
    ),
  );
  const productCostById = new Map<string, number>();
  if (partProductIds.length > 0) {
    const prodCostRows = await supabase
      .from('products')
      .select('id,cost')
      .in('id', partProductIds)
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      );
    for (const pr of prodCostRows) {
      if (pr.cost !== undefined && pr.cost !== null) {
        productCostById.set(String(pr.id ?? ''), Math.max(0, Number(pr.cost) || 0));
      }
    }
  }

  const partsByRepair = new Map<string, RepairPartLine[]>();
  for (const p of partRes) {
    const rid = String(p.repair_id ?? '');
    const pid = String(p.product_id ?? '');
    const list = partsByRepair.get(rid) ?? [];
    list.push({
      id: Number(p.id ?? 0),
      repairId: rid,
      productId: pid,
      warehouseId: String(p.warehouse_id ?? ''),
      name: String(p.name ?? ''),
      qty: Math.max(1, Number(p.qty ?? 1)),
      price: Number(p.price ?? 0),
      cost: productCostById.get(pid) ?? 0,
      returned: Boolean(p.returned),
    });
    partsByRepair.set(rid, list);
  }

  return rawRepairs.map((r) => {
    const id = String(r.id);
    const num = String(r.num ?? id.slice(0, 8).toUpperCase());
    const ptId = r.point_id ? String(r.point_id) : null;
    const custId = String(r.customer_id ?? '');
    const cust = customerMap.get(custId);
    const status = normalizeRepairStatus(r.status);
    const estimate = Number(r.estimate ?? 0);
    const approvedSum = r.approved_sum != null ? Number(r.approved_sum) : null;
    const finalPrice = Number(r.final_price ?? 0);
    const appearance = String(r.appearance ?? '');
    const services = servicesByRepair.get(id) ?? [];
    const parts = partsByRepair.get(id) ?? [];
    const paidFromCash = fromKopeks(Math.max(0, paidKopeksByNum.get(num) ?? 0));

    return normalizeApiRepair({
      id,
      num,
      pointId: ptId,
      pointName: (ptId && pointNameMap.get(ptId)) || 'Сервис',
      customerId: custId,
      customerName: cust?.name || 'Клиент',
      customerPhone: cust?.phone || '',
      device: String(r.device ?? 'Устройство'),
      imei: String(r.imei ?? '').trim(),
      problem: String(r.problem ?? ''),
      kit: String(r.kit ?? ''),
      appearance,
      devicePass: String(r.device_pass ?? ''),
      status,
      masterId: r.master_id ? String(r.master_id) : null,
      masterName: String(r.master ?? '').trim() || 'Не назначен',
      diagnosis: String(r.diagnosis ?? ''),
      estimate,
      approved: typeof r.approved === 'boolean' ? r.approved : null,
      approvedSum,
      finalPrice,
      computedTotal: computeRepairTotal({
        status,
        finalPrice,
        approvedSum,
        estimate,
        appearance,
        services,
        parts,
      }),
      paidAmount: paidFromCash,
      dueDate: r.due_date ? String(r.due_date) : null,
      readyAt: r.ready_at ? String(r.ready_at) : null,
      closedAt: r.closed_at ? String(r.closed_at) : null,
      warrantyDays: Number(r.warranty_days ?? 90),
      cancelReason: String(r.cancel_reason ?? ''),
      createdAt: String(r.created_at ?? ''),
      ...(() => {
        const parsedApp = parseAppearanceField(appearance);
        return {
          extraContact: parsedApp.extraContact,
          sellerId: parsedApp.sellerId,
          sellerName: parsedApp.sellerName,
          customParts: parsedApp.customParts,
          partsPurchaseCost: computeRepairPartsPurchaseCost({ appearance, parts }),
        };
      })(),
      services,
      parts,
    });
  });
}

export async function fetchRepairDetails(
  repairId: string,
  points: StorePoint[],
): Promise<RepairRecord> {
  const cols = await resolveAllowedColumns();
  const partCols = cols.repair_parts || SAFE_REPAIR_PART_COLUMNS;

  let repRes = await supabase
    .from('repairs')
    .select(REPAIR_COLUMNS_EXTENDED)
    .eq('id', repairId)
    .single();
  if (repRes.error && /column .*master_id/i.test(String(repRes.error.message ?? ''))) {
    repRes = await supabase.from('repairs').select(REPAIR_COLUMNS_BASE).eq('id', repairId).single();
  }
  if (repRes.error || !repRes.data) throw mapBackendError(repRes.error, 'repairs');

  const r = repRes.data as unknown as Record<string, unknown>;
  const custId = String(r.customer_id ?? '');

  const [custRes, svcRes, partRes, photoRes, paidRes] = await Promise.all([
    custId
      ? supabase
          .from('customers')
          .select('id,name,phone')
          .eq('id', custId)
          .maybeSingle()
          .then(
            (res) => (res.data as { name?: string; phone?: string } | null) ?? null,
            () => null,
          )
      : Promise.resolve(null),
    supabase
      .from('repair_services')
      .select('id,repair_id,service_id,name,price,qty')
      .eq('repair_id', repairId)
      .order('id', { ascending: true })
      .then(
        (res) => (Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      ),
    supabase
      .from('repair_parts')
      .select(partCols)
      .eq('repair_id', repairId)
      .order('id', { ascending: true })
      .then(
        (res) =>
          Array.isArray(res.data) ? (res.data as unknown as Array<Record<string, unknown>>) : [],
        () => [] as Array<Record<string, unknown>>,
      ),
    supabase
      .from('repair_photos')
      .select('id,path,kind,created_at')
      .eq('repair_id', repairId)
      .order('created_at', { ascending: true })
      .then(
        (res) => (Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      ),
    supabase
      .rpc('repair_paid', { p_id: repairId })
      .then(
        (res) => (!res.error && res.data != null ? Number(res.data) : 0),
        () => 0,
      ),
  ]);

  const services: RepairServiceLine[] = svcRes.map((s) => ({
    id: Number(s.id ?? 0),
    repairId,
    serviceId: s.service_id ? String(s.service_id) : null,
    name: String(s.name ?? ''),
    price: Number(s.price ?? 0),
    qty: Math.max(1, Number(s.qty ?? 1)),
  }));

  const detPartProdIds = Array.from(
    new Set(
      partRes
        .map((p) => (p.product_id ? String(p.product_id) : ''))
        .filter((pid) => pid.length > 0),
    ),
  );
  const detProdCostMap = new Map<string, number>();
  if (detPartProdIds.length > 0) {
    const prodCostRows = await supabase
      .from('products')
      .select('id,cost')
      .in('id', detPartProdIds)
      .then(
        (res) => (Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : []),
        () => [] as Array<Record<string, unknown>>,
      );
    for (const pr of prodCostRows) {
      if (pr.cost !== undefined && pr.cost !== null) {
        detProdCostMap.set(String(pr.id ?? ''), Math.max(0, Number(pr.cost) || 0));
      }
    }
  }

  const parts: RepairPartLine[] = partRes.map((p) => {
    const pid = String(p.product_id ?? '');
    return {
      id: Number(p.id ?? 0),
      repairId,
      productId: pid,
      warehouseId: String(p.warehouse_id ?? ''),
      name: String(p.name ?? ''),
      qty: Math.max(1, Number(p.qty ?? 1)),
      price: Number(p.price ?? 0),
      cost: detProdCostMap.get(pid) ?? 0,
      returned: Boolean(p.returned),
    };
  });

  const storagePaths = photoRes
    .map((ph) => String(ph.path ?? ''))
    .filter((p) => p && !p.startsWith('blob:') && !p.startsWith('data:') && !p.startsWith('http'));

  const signedMap = new Map<string, string>();
  if (storagePaths.length > 0) {
    try {
      const signed = await supabase.storage
        .from(REPAIR_PHOTOS_BUCKET)
        .createSignedUrls(storagePaths, 3600);
      if (Array.isArray(signed.data)) {
        for (const entry of signed.data) {
          if (entry.path && entry.signedUrl) {
            signedMap.set(entry.path, entry.signedUrl);
          }
        }
      }
    } catch {
      // ignore storage signing error
    }
  }

  const photos: RepairPhotoItem[] = photoRes
    .map((ph) => {
      const rawPath = String(ph.path ?? '');
      const url =
        rawPath.startsWith('blob:') || rawPath.startsWith('data:') || rawPath.startsWith('http')
          ? rawPath
          : signedMap.get(rawPath) || '';
      return {
        id: String(ph.id ?? generateUuid()),
        path: rawPath,
        url,
        kind: String(ph.kind ?? 'intake'),
        createdAt: String(ph.created_at ?? ''),
      };
    })
    .filter((ph) => Boolean(ph.url || ph.path));

  const ptId = r.point_id ? String(r.point_id) : null;
  const pointName = (ptId && points.find((p) => p.id === ptId)?.name) || 'Сервис';
  const status = normalizeRepairStatus(r.status);
  const estimate = Number(r.estimate ?? 0);
  const approvedSum = r.approved_sum != null ? Number(r.approved_sum) : null;
  const finalPrice = Number(r.final_price ?? 0);
  const appearance = String(r.appearance ?? '');

  return normalizeApiRepair({
    id: repairId,
    num: String(r.num ?? repairId.slice(0, 8).toUpperCase()),
    pointId: ptId,
    pointName,
    customerId: custId,
    customerName: String(custRes?.name ?? 'Клиент'),
    customerPhone: custRes?.phone ? formatPhoneDisplay(String(custRes.phone)) : '',
    device: String(r.device ?? 'Устройство'),
    imei: String(r.imei ?? '').trim(),
    problem: String(r.problem ?? ''),
    kit: String(r.kit ?? ''),
    appearance,
    devicePass: String(r.device_pass ?? ''),
    status,
    masterId: r.master_id ? String(r.master_id) : null,
    masterName: String(r.master ?? '').trim() || 'Не назначен',
    diagnosis: String(r.diagnosis ?? ''),
    estimate,
    approved: typeof r.approved === 'boolean' ? r.approved : null,
    approvedSum,
    finalPrice,
    computedTotal: computeRepairTotal({
      status,
      finalPrice,
      approvedSum,
      estimate,
      appearance,
      services,
      parts,
    }),
    paidAmount: Number.isFinite(paidRes) ? paidRes : 0,
    dueDate: r.due_date ? String(r.due_date) : null,
    readyAt: r.ready_at ? String(r.ready_at) : null,
    closedAt: r.closed_at ? String(r.closed_at) : null,
    warrantyDays: Number(r.warranty_days ?? 90),
    cancelReason: String(r.cancel_reason ?? ''),
    createdAt: String(r.created_at ?? ''),
    ...(() => {
      const parsedApp = parseAppearanceField(appearance);
      return {
        extraContact: parsedApp.extraContact,
        sellerId: parsedApp.sellerId,
        sellerName: parsedApp.sellerName,
        customParts: parsedApp.customParts,
        partsPurchaseCost: computeRepairPartsPurchaseCost({ appearance, parts }),
      };
    })(),
    services,
    parts,
    photos,
  });
}

async function insertRepairWorkRowSafe(params: {
  repairId: string;
  name: string;
  price: number;
  qty?: number;
  serviceId?: string | null;
  persistToServicesCatalog?: boolean;
}): Promise<RepairServiceLine> {
  const cleanName = params.name.trim() || 'Ремонтная работа';
  const priceRub = Math.max(0, toKopeks(params.price)) / 100;
  const cleanQty = Math.max(1, Math.min(999, Math.round(Number(params.qty) || 1)));
  const candidateServiceId =
    params.serviceId && UUID_RE.test(params.serviceId.trim()) ? params.serviceId.trim() : null;

  const rpcRes = await supabase.rpc('repair_work_add', {
    p_repair: params.repairId,
    p_name: cleanName,
    p_price: priceRub,
    p_qty: cleanQty,
    p_service: candidateServiceId,
    p_persist_catalog: Boolean(params.persistToServicesCatalog),
  });

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const rpcRow = rpcRes.data as Record<string, unknown>;
    if (rpcRow.id !== undefined && rpcRow.id !== null) {
      return {
        id: Number(rpcRow.id),
        repairId: params.repairId,
        serviceId: rpcRow.service_id ? String(rpcRow.service_id) : null,
        name: String(rpcRow.name ?? cleanName),
        price: Number(rpcRow.price ?? priceRub),
        qty: Math.max(1, Number(rpcRow.qty ?? cleanQty)),
      };
    }
  }

  if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
    throw mapBackendError(rpcRes.error, 'repair_services');
  }

  let fallbackServiceId = candidateServiceId;
  if (params.persistToServicesCatalog && !fallbackServiceId) {
    fallbackServiceId = await persistCustomServiceToDbIfPermitted({
      name: cleanName,
      price: priceRub,
    });
  }

  let res = await supabase
    .from('repair_services')
    .insert({
      repair_id: params.repairId,
      service_id: fallbackServiceId,
      name: cleanName,
      price: priceRub,
      qty: cleanQty,
    })
    .select('id,repair_id,service_id,name,price,qty')
    .maybeSingle();

  if (res.error && fallbackServiceId && isForeignKeyViolation(res.error)) {
    res = await supabase
      .from('repair_services')
      .insert({
        repair_id: params.repairId,
        service_id: null,
        name: cleanName,
        price: priceRub,
        qty: cleanQty,
      })
      .select('id,repair_id,service_id,name,price,qty')
      .maybeSingle();
  }

  if (res.error) throw mapBackendError(res.error, 'repair_services');
  const row = (res.data ?? {}) as Record<string, unknown>;
  return {
    id: Number(row.id ?? Date.now()),
    repairId: params.repairId,
    serviceId: row.service_id ? String(row.service_id) : null,
    name: String(row.name ?? cleanName),
    price: Number(row.price ?? priceRub),
    qty: Math.max(1, Number(row.qty ?? cleanQty)),
  };
}

async function updateRepairWorkRowSafe(params: {
  workLineId: number;
  repairId: string;
  name: string;
  price: number;
  qty?: number;
}): Promise<void> {
  const cleanName = params.name.trim();
  if (!cleanName) {
    throw new Error('Название работы не может быть пустым');
  }
  const priceRub = Math.max(0, toKopeks(params.price)) / 100;
  const cleanQty = Math.max(1, Math.min(999, Math.round(Number(params.qty) || 1)));

  const rpcRes = await supabase.rpc('repair_work_update', {
    p_line_id: params.workLineId,
    p_repair: params.repairId,
    p_name: cleanName,
    p_price: priceRub,
    p_qty: cleanQty,
  });

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const rpcRow = rpcRes.data as Record<string, unknown>;
    if (rpcRow.id !== undefined && rpcRow.id !== null) {
      return;
    }
  }

  if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
    throw mapBackendError(rpcRes.error, 'repair_services');
  }

  const { error } = await supabase
    .from('repair_services')
    .update({
      name: cleanName,
      price: priceRub,
      qty: cleanQty,
    })
    .eq('id', params.workLineId);

  if (error) throw mapBackendError(error, 'repair_services');
}

async function deleteRepairWorkRowSafe(params: {
  workLineId: number;
  repairId?: string;
}): Promise<void> {
  const rpcRes = await supabase.rpc('repair_work_delete', {
    p_line_id: params.workLineId,
    p_repair: params.repairId ?? null,
  });

  if (!rpcRes.error && rpcRes.data === null) {
    return;
  }

  if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
    throw mapBackendError(rpcRes.error, 'repair_services');
  }

  const { error } = await supabase.from('repair_services').delete().eq('id', params.workLineId);
  if (error) throw mapBackendError(error, 'repair_services');
}

export async function persistCustomServiceToDbIfPermitted(params: {
  name: string;
  price: number;
}): Promise<string | null> {
  const cleanName = params.name.trim();
  if (!cleanName) return null;
  const priceRub = Math.max(0, toKopeks(params.price)) / 100;
  try {
    const existing = await supabase
      .from('services')
      .select('id,name')
      .ilike('name', cleanName)
      .limit(1)
      .maybeSingle();
    if (!existing.error && existing.data) {
      return String((existing.data as { id: string }).id);
    }
    const created = await supabase
      .from('services')
      .insert({
        name: cleanName,
        grp: 'Ремонт и диагностика',
        price: priceRub,
        is_active: true,
      })
      .select('id')
      .maybeSingle();
    if (!created.error && created.data) {
      return String((created.data as { id: string }).id);
    }
  } catch {
    // non-owner/manager roles rely on moduleConfig dictionary sync
  }
  return null;
}

export async function createRepairOrder(
  input: {
    requestId?: string;
    point: StorePoint;
    customerPhone: string;
    customerName: string;
    device: string;
    imei: string;
    devicePass: string;
    kit: string;
    problem: string;
    appearance: string;
    estimate: number;
    prepay?: number;
    prepayMethod?: 'cash' | 'card' | 'sbp';
    dueDate?: string;
    masterId?: string | null;
    warrantyDays?: number;
    workLines?: RepairWorkDraftInput[];
    uploadedPhotos: UploadedDevicePhoto[];
  },
  staff: StaffProfile,
): Promise<RepairRecord> {
  const atomic = isFeatureEnabled('enableTransactionalDocuments');
  if (input.uploadedPhotos.some(photo => !photo.storagePath || /^(blob:|data:)/i.test(photo.storagePath))) {
    throw new Error('Не все фотографии загружены. Повторите загрузку или уберите незагруженные снимки.');
  }
  const estimateRub = Math.max(0, toKopeks(input.estimate)) / 100;
  const rawPrepayRub =
    input.prepay && input.prepay > 0 ? Math.max(0, toKopeks(input.prepay)) / 100 : 0;
  if (estimateRub > 0 && rawPrepayRub > estimateRub) throw new Error('Аванс превышает стоимость ремонта.');
  const customer = atomic
    ? { id: '', name: input.customerName.trim() || 'Клиент', phone: formatPhoneDisplay(input.customerPhone) }
    : await resolveOrCreateServiceCustomer(input.customerPhone, input.customerName);
  const reqId = input.requestId || generateUuid();
  const resolvedMasterId =
    input.masterId !== undefined
      ? input.masterId || null
      : normalizeUserRole(staff) === 'master'
        ? staff.id
        : null;

  const basePayload: Record<string, unknown> = {
    request_id: reqId,
    point_id: input.point.id,
    customer_id: customer.id,
    device: input.device.trim(),
    imei: input.imei.trim() || null,
    problem: input.problem.trim(),
    kit: input.kit.trim() || 'Только устройство',
    appearance: (() => {
      const rawApp = input.appearance.trim();
      const parsed = parseAppearanceField(rawApp);
      for (const cp of parsed.customParts) {
        if (cp.supplier) rememberRepairSupplier(cp.supplier);
      }
      if (parsed.sellerId) return rawApp || null;
      return (
        serializeAppearanceField({
          conditionChips: parsed.conditionChips,
          customAppearanceNote: parsed.customAppearanceNote,
          fmiDisabled: parsed.fmiDisabled,
          partsCost: parsed.partsCost,
          customParts: parsed.customParts,
          extraContact: parsed.extraContact,
          sellerId: staff.id,
          sellerName: staff.fullName,
          prepayment: parsed.prepayment,
          duePresetLabel: parsed.duePresetLabel,
        }) || null
      );
    })(),
    device_pass: input.devicePass.trim() || null,
    master_id: resolvedMasterId,
    estimate: estimateRub,
    due_date: input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) ? input.dueDate : null,
    services: [],
  };
  if (input.warrantyDays !== undefined && input.warrantyDays >= 0) {
    basePayload.warranty_days = Math.round(input.warrantyDays);
  }

  const payload = rawPrepayRub > 0
    ? { ...basePayload, prepay: rawPrepayRub, prepay_method: input.prepayMethod ?? 'cash' }
    : basePayload;
  const workLines = (input.workLines ?? []).filter(line => line.name.trim());
  const insertedServices: RepairServiceLine[] = [];
  let repairId: string;
  let num: string;
  let createdAt: string;
  let masterName = normalizeUserRole(staff) === 'master' ? staff.fullName : 'Не назначен';
  const recordedPaidAmount = rawPrepayRub;
  if (atomic) {
    const { data, error } = await supabase.rpc('icase3_intake', { p: {
      ...payload,
      customer: { phone: extractPhone10(input.customerPhone), name: customer.name },
      works: workLines.map(line => ({
        name: line.name.trim(), price: toKopeks(line.price) / 100, qty: line.qty ?? 1,
        service_id: line.serviceId && UUID_RE.test(line.serviceId) ? line.serviceId : null,
      })),
      photos: input.uploadedPhotos.map(photo => photo.storagePath),
    } });
    if (error) throw mapBackendError(error, 'icase3_intake');
    const ack = data as Record<string, unknown> | null;
    if (!ack || ack.id !== reqId || !ack.num || !ack.customer_id || !ack.created_at ||
        ack.paid == null || toKopeks(Number(ack.paid)) !== toKopeks(rawPrepayRub) ||
        !Array.isArray(ack.works) || ack.works.length !== workLines.length ||
        ack.photos !== input.uploadedPhotos.length) {
      throw new Error('Приёмка не подтверждена полностью. Сверьте заказ по номеру операции ' + reqId);
    }
    repairId = reqId;
    num = String(ack.num);
    createdAt = String(ack.created_at);
    if (ack.master) masterName = String(ack.master);
    customer.id = String(ack.customer_id);
    for (const work of ack.works) {
      insertedServices.push({ id: Number(work.id), repairId, serviceId: work.service_id || null,
        name: String(work.name), price: Number(work.price), qty: Number(work.qty) });
    }
  } else {
    // Старый API. При отказе кассы повтор без аванса недопустим.
    const { data: rpcId, error } = await supabase.rpc('repair_create', { p: payload });
    if (error) throw mapBackendError(error, 'repair_create');
    if (!rpcId || typeof rpcId !== 'string') throw new Error('Проверьте приёмку по номеру операции ' + reqId);
    repairId = rpcId;
    try {
      for (const wl of workLines) {
        insertedServices.push(await insertRepairWorkRowSafe({
          repairId, name: wl.name, price: wl.price, qty: wl.qty ?? 1, serviceId: wl.serviceId,
        }));
      }
      if (input.uploadedPhotos.length) {
        const photos = await supabase.from('repair_photos').insert(input.uploadedPhotos.map(ph => ({
          repair_id: repairId, path: ph.storagePath, kind: 'intake', created_by: staff.id,
        })));
        if (photos.error) throw photos.error;
      }
    } catch {
      throw new Error('Ремонт ' + repairId + ' уже создан. Проверьте работы и фото в карточке. Не создавайте заказ повторно.');
    }
    const meta = await supabase.from('repairs').select('num,created_at,master')
      .eq('id', repairId).maybeSingle().then(result => result.data, () => null);
    num = String(meta?.num || repairId.slice(0, 8).toUpperCase());
    createdAt = String(meta?.created_at || new Date().toISOString());
    if (meta?.master) masterName = String(meta.master);
  }

  const appearanceStr = String(basePayload.appearance ?? '').trim();
  const createdParsedApp = parseAppearanceField(appearanceStr);
  const computedTotal = computeRepairTotal({
    status: 'new',
    finalPrice: 0,
    approvedSum: null,
    estimate: estimateRub,
    appearance: appearanceStr,
    services: insertedServices,
    parts: [],
  });

  return {
    id: repairId,
    num,
    pointId: input.point.id,
    pointName: input.point.name,
    customerId: customer.id,
    customerName: customer.name,
    customerPhone: customer.phone,
    device: String(basePayload.device),
    imei: input.imei.trim(),
    problem: String(basePayload.problem),
    kit: String(basePayload.kit || 'Только устройство'),
    appearance: appearanceStr,
    devicePass: input.devicePass.trim(),
    status: 'new',
    masterId: resolvedMasterId,
    masterName,
    diagnosis: '',
    estimate: estimateRub,
    approved: null,
    approvedSum: null,
    finalPrice: 0,
    computedTotal,
    paidAmount: recordedPaidAmount,
    dueDate: basePayload.due_date ? String(basePayload.due_date) : null,
    readyAt: null,
    closedAt: null,
    warrantyDays: input.warrantyDays ?? 90,
    cancelReason: '',
    createdAt,
    extraContact: createdParsedApp.extraContact,
    sellerId: createdParsedApp.sellerId,
    sellerName: createdParsedApp.sellerName,
    customParts: createdParsedApp.customParts,
    partsPurchaseCost: computeRepairPartsPurchaseCost({ appearance: appearanceStr, parts: [] }),
    services: insertedServices,
    parts: [],
    photos: input.uploadedPhotos.map((ph) => ({
      id: ph.id,
      path: ph.storagePath,
      url: ph.previewUrl,
      kind: 'intake',
      createdAt,
    })),
  };
}

export async function updateRepairIntakeAction(input: {
  repairId: string;
  customerId?: string | null;
  customerPhone: string;
  customerName: string;
  device: string;
  imei: string;
  devicePass: string;
  kit: string;
  problem: string;
  appearance: string;
  estimate: number;
  dueDate?: string;
  status?: Exclude<RepairStatusKey, 'done' | 'cancel'>;
  masterId?: string | null;
  diagnosis?: string;
  warrantyDays?: number;
  approved?: boolean | null;
  approvedSum?: number | null;
  existingServices?: RepairServiceLine[];
  workLines?: RepairWorkDraftInput[];
  uploadedPhotos?: UploadedDevicePhoto[];
  staffId?: string;
}): Promise<void> {
  const cleanName = input.customerName.trim();
  const cleanPhone10 = extractPhone10(input.customerPhone);

  if (cleanName || cleanPhone10.length === 10) {
    let linkedAnotherCustomer = false;
    if (cleanPhone10.length === 10) {
      const matchedCust = await supabase
        .from('customers')
        .select('id,name,phone')
        .eq('phone', cleanPhone10)
        .limit(1)
        .maybeSingle();
      if (!matchedCust.error && matchedCust.data) {
        const foundId = String((matchedCust.data as { id: string }).id);
        if (foundId && foundId !== String(input.customerId ?? '')) {
          const relink = await supabase
            .from('repairs')
            .update({ customer_id: foundId })
            .eq('id', input.repairId);
          if (!relink.error) {
            linkedAnotherCustomer = true;
            if (cleanName) {
              await supabase
                .from('customers')
                .update({ name: cleanName })
                .eq('id', foundId)
                .then(
                  () => undefined,
                  () => undefined,
                );
            }
          }
        }
      }
    }

    if (!linkedAnotherCustomer && input.customerId) {
      const custPatch: Record<string, unknown> = {};
      if (cleanName) custPatch.name = cleanName;
      if (cleanPhone10.length === 10) custPatch.phone = cleanPhone10;
      const updRes = await supabase
        .from('customers')
        .update(custPatch)
        .eq('id', input.customerId);
      if (updRes.error && cleanName) {
        // Если телефон занят другим клиентом (23505), хотя бы сохраняем имя клиента без сбоя
        await supabase
          .from('customers')
          .update({ name: cleanName })
          .eq('id', input.customerId)
          .then(
            () => undefined,
            () => undefined,
          );
      }
    }
  }

  // 1. Синхронизируем строки работ (добавление, переименование/переоценка/кол-во на месте, удаление)
  if (input.workLines !== undefined) {
    const previous = input.existingServices ?? [];
    const keptExistingIds = new Set<number>();

    for (const wl of input.workLines) {
      if (wl.existingDbLineId !== undefined) {
        keptExistingIds.add(wl.existingDbLineId);
      }
    }

    for (const oldSvc of previous) {
      if (!keptExistingIds.has(oldSvc.id)) {
        await deleteRepairWorkRowSafe({
          workLineId: oldSvc.id,
          repairId: input.repairId,
        });
      }
    }

    for (const wl of input.workLines) {
      const lineName = wl.name.trim();
      if (!lineName) continue;
      const linePrice = Math.max(0, toKopeks(wl.price)) / 100;
      const lineQty = Math.max(1, Math.min(999, Math.round(Number(wl.qty) || 1)));

      if (wl.existingDbLineId !== undefined) {
        const prevRow = previous.find((p) => p.id === wl.existingDbLineId);
        const changed =
          !prevRow ||
          prevRow.name.trim() !== lineName ||
          toKopeks(prevRow.price) !== toKopeks(linePrice) ||
          Math.max(1, Number(prevRow.qty) || 1) !== lineQty;
        if (changed) {
          await updateRepairWorkRowSafe({
            workLineId: wl.existingDbLineId,
            repairId: input.repairId,
            name: lineName,
            price: linePrice,
            qty: lineQty,
          });
        }
      } else {
        await insertRepairWorkRowSafe({
          repairId: input.repairId,
          name: lineName,
          price: linePrice,
          qty: lineQty,
          serviceId: wl.serviceId,
        });
      }
    }
  }

  // 2. Дозагружаем новые фото при редактировании заказа
  if (input.uploadedPhotos && input.uploadedPhotos.length > 0) {
    const remotePhotos = input.uploadedPhotos.filter((ph) => !ph.storagePath.startsWith('blob:'));
    for (const ph of remotePhotos) {
      await supabase
        .from('repair_photos')
        .insert({
          repair_id: input.repairId,
          path: ph.storagePath,
          kind: 'intake',
          ...(input.staffId ? { created_by: input.staffId } : {}),
        })
        .then(
          () => undefined,
          () => undefined,
        );
    }
  }

  // 3. Сохраняем все поля карточки заказа через RPC repair_update
  const estimateRub = Math.max(0, toKopeks(input.estimate)) / 100;
  const dueDateVal =
    input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) ? input.dueDate : '';

  const cleanApp = input.appearance.trim();
  for (const cp of parseAppearanceField(cleanApp).customParts) {
    if (cp.supplier) rememberRepairSupplier(cp.supplier);
  }
  const patch: Record<string, unknown> = {
    device: input.device.trim(),
    imei: input.imei.trim(),
    problem: input.problem.trim(),
    kit: input.kit.trim() || 'Только устройство',
    appearance: cleanApp,
    device_pass: input.devicePass.trim(),
    estimate: estimateRub,
    due_date: dueDateVal,
  };

  if (input.status) {
    patch.status = input.status;
  }
  if (input.masterId !== undefined) {
    patch.master_id = input.masterId || '';
  }
  if (input.diagnosis !== undefined) {
    patch.diagnosis = input.diagnosis.trim();
  }
  if (input.warrantyDays !== undefined && input.warrantyDays >= 0) {
    patch.warranty_days = Math.round(input.warrantyDays);
  }
  if (input.approved !== undefined && input.approved !== null) {
    patch.approved = input.approved;
  }
  if (input.approvedSum !== undefined) {
    patch.approved_sum =
      input.approvedSum !== null && input.approvedSum > 0
        ? Math.max(0, toKopeks(input.approvedSum)) / 100
        : '';
  }

  const { error } = await supabase.rpc('repair_update', {
    p_id: input.repairId,
    p: patch,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const directPatch: Record<string, unknown> = {
        device: patch.device,
        imei: input.imei.trim() || null,
        problem: patch.problem,
        kit: patch.kit,
        appearance: input.appearance.trim() || null,
        device_pass: input.devicePass.trim() || null,
        estimate: estimateRub,
        due_date: dueDateVal || null,
      };
      if (input.status) directPatch.status = input.status;
      if (input.diagnosis !== undefined) directPatch.diagnosis = input.diagnosis.trim() || null;
      if (input.warrantyDays !== undefined) directPatch.warranty_days = Math.round(input.warrantyDays);
      if (input.approved !== undefined) directPatch.approved = input.approved;
      if (input.approvedSum !== undefined) {
        directPatch.approved_sum =
          input.approvedSum !== null && input.approvedSum > 0
            ? Math.max(0, toKopeks(input.approvedSum)) / 100
            : null;
      }
      const fb = await supabase.from('repairs').update(directPatch).eq('id', input.repairId);
      if (fb.error) throw mapBackendError(fb.error, 'repairs');
      return;
    }
    throw mapBackendError(error, 'repair_update');
  }
}

export async function updateRepairPricingAction(input: {
  repairId: string;
  estimate?: number;
  approved?: boolean | null;
  approvedSum?: number | null;
  externalPartsCost?: number;
  customParts?: readonly RepairCustomPartLine[];
  extraContact?: string;
  sellerId?: string | null;
  sellerName?: string;
  masterId?: string | null;
  currentAppearance?: string;
  warrantyDays?: number;
  finalPrice?: number;
  isClosedOrder?: boolean;
  extraConditionChips?: readonly string[];
}): Promise<void> {
  const patch: Record<string, unknown> = {};

  const wantsAppearancePatch =
    input.externalPartsCost !== undefined ||
    input.customParts !== undefined ||
    input.extraContact !== undefined ||
    input.sellerId !== undefined ||
    input.sellerName !== undefined;

  if (wantsAppearancePatch && input.currentAppearance !== undefined) {
    const parsedApp = parseAppearanceField(input.currentAppearance, input.extraConditionChips);
    const nextCustomParts =
      input.customParts !== undefined ? input.customParts : parsedApp.customParts;
    for (const cp of nextCustomParts) {
      if (cp.supplier) rememberRepairSupplier(cp.supplier);
    }
    const nextPartsCost =
      input.externalPartsCost !== undefined
        ? Math.max(0, toKopeks(input.externalPartsCost)) / 100
        : parsedApp.partsCost;

    patch.appearance = serializeAppearanceField({
      conditionChips: parsedApp.conditionChips,
      customAppearanceNote: parsedApp.customAppearanceNote,
      fmiDisabled: parsedApp.fmiDisabled,
      partsCost: nextPartsCost,
      customParts: nextCustomParts,
      extraContact:
        input.extraContact !== undefined ? input.extraContact : parsedApp.extraContact,
      sellerId: input.sellerId !== undefined ? input.sellerId : parsedApp.sellerId,
      sellerName: input.sellerName !== undefined ? input.sellerName : parsedApp.sellerName,
      prepayment: parsedApp.prepayment,
      duePresetLabel: parsedApp.duePresetLabel,
      extraConditionChips: input.extraConditionChips,
    });
  }

  if (input.masterId !== undefined) {
    patch.master_id = input.masterId || '';
  }

  if (input.estimate !== undefined) {
    patch.estimate = Math.max(0, toKopeks(input.estimate)) / 100;
  }
  if (input.approved !== undefined && input.approved !== null) {
    patch.approved = input.approved;
  }
  if (input.approvedSum !== undefined) {
    patch.approved_sum =
      input.approvedSum !== null && input.approvedSum > 0
        ? Math.max(0, toKopeks(input.approvedSum)) / 100
        : '';
  }
  if (input.warrantyDays !== undefined && input.warrantyDays >= 0) {
    patch.warranty_days = Math.round(input.warrantyDays);
  }

  if (Object.keys(patch).length > 0) {
    const { error } = await supabase.rpc('repair_update', {
      p_id: input.repairId,
      p: patch,
    });
    if (error) {
      if (isMissingRpcError(error)) {
        const direct: Record<string, unknown> = {};
        if ('appearance' in patch) direct.appearance = patch.appearance || null;
        if ('estimate' in patch) direct.estimate = patch.estimate;
        if ('approved' in patch) direct.approved = patch.approved;
        if ('approved_sum' in patch) {
          direct.approved_sum = patch.approved_sum === '' ? null : patch.approved_sum;
        }
        if ('warranty_days' in patch) direct.warranty_days = patch.warranty_days;
        const fb = await supabase.from('repairs').update(direct).eq('id', input.repairId);
        if (fb.error) throw mapBackendError(fb.error, 'repairs');
      } else {
        throw mapBackendError(error, 'repair_update');
      }
    }
  }

  if (input.isClosedOrder && input.finalPrice !== undefined) {
    const finalRub = Math.max(0, toKopeks(input.finalPrice)) / 100;
    const updFinal = await supabase
      .from('repairs')
      .update({ final_price: finalRub })
      .eq('id', input.repairId);
    if (updFinal.error) throw mapBackendError(updFinal.error, 'repairs');
  }
}

export async function updateRepairStatusAction(input: {
  repairId: string;
  status?: Exclude<RepairStatusKey, 'done' | 'cancel'>;
  diagnosis?: string;
  masterId?: string | null;
  dueDate?: string | null;
  warrantyDays?: number;
  note?: string;
}): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.status) patch.status = input.status;
  if (input.diagnosis !== undefined) patch.diagnosis = input.diagnosis;
  if (input.masterId !== undefined) patch.master_id = input.masterId || '';
  if (input.dueDate !== undefined) patch.due_date = input.dueDate || '';
  if (input.warrantyDays !== undefined && input.warrantyDays >= 0) {
    patch.warranty_days = Math.round(input.warrantyDays);
  }
  if (input.note) patch.note = input.note;

  const { error } = await supabase.rpc('repair_update', {
    p_id: input.repairId,
    p: patch,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const directPatch: Record<string, unknown> = {};
      if (input.status) directPatch.status = input.status;
      if (input.diagnosis !== undefined) directPatch.diagnosis = input.diagnosis;
      if (input.dueDate !== undefined) directPatch.due_date = input.dueDate || null;
      if (input.warrantyDays !== undefined) directPatch.warranty_days = Math.round(input.warrantyDays);
      const fb = await supabase.from('repairs').update(directPatch).eq('id', input.repairId);
      if (fb.error) throw mapBackendError(fb.error, 'repairs');
      return;
    }
    throw mapBackendError(error, 'repair_update');
  }
}

export async function addRepairWorkAction(input: {
  repairId: string;
  name: string;
  price: number;
  qty?: number;
  serviceId?: string | null;
  persistToServicesCatalog?: boolean;
}): Promise<void> {
  await insertRepairWorkRowSafe({
    repairId: input.repairId,
    name: input.name,
    price: input.price,
    qty: input.qty ?? 1,
    serviceId: input.serviceId ?? null,
    persistToServicesCatalog: input.persistToServicesCatalog,
  });
  await syncRepairEstimateWithLines(input.repairId);
}

export async function updateRepairWorkAction(input: {
  workLineId: number;
  repairId: string;
  name: string;
  price: number;
  qty?: number;
}): Promise<void> {
  await updateRepairWorkRowSafe(input);
  await syncRepairEstimateWithLines(input.repairId);
}

export async function deleteRepairWorkAction(
  target: number | { workLineId: number; repairId?: string },
): Promise<void> {
  const workLineId = typeof target === 'number' ? target : target.workLineId;
  const repairId = typeof target === 'number' ? undefined : target.repairId;

  await deleteRepairWorkRowSafe({ workLineId, repairId });
  if (repairId) {
    await syncRepairEstimateWithLines(repairId);
  }
}

export async function recordRepairPrepaymentAction(input: {
  requestId?: string;
  repairId: string;
  amount: number;
  method: 'cash' | 'card' | 'sbp';
}): Promise<void> {
  const amountRub = Math.max(0, toKopeks(input.amount)) / 100;
  if (amountRub <= 0) {
    throw new Error('Укажите сумму предоплаты больше 0 ₽');
  }
  const reqId = input.requestId || generateUuid();

  const { error } = await supabase.rpc('repair_pay_once', {
    p_request: reqId,
    p_id: input.repairId,
    p_amount: amountRub,
    p_method: input.method,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await supabase.rpc('repair_pay', {
        p_id: input.repairId,
        p_amount: amountRub,
        p_method: input.method,
      });
      if (fb.error) throw mapBackendError(fb.error, 'repair_pay');
      return;
    }
    throw mapBackendError(error, 'repair_pay_once');
  }
}

export async function cancelRepairOrderAction(input: {
  repairId: string;
  reason: string;
  diagnosticFee?: number;
  method?: 'cash' | 'card' | 'sbp';
}): Promise<void> {
  const feeRub = Math.max(0, toKopeks(input.diagnosticFee ?? 0)) / 100;
  const cleanReason = input.reason.trim() || 'Отказ клиента от ремонта';
  const method = input.method ?? 'cash';

  const { error } = await supabase.rpc('repair_cancel', {
    p_id: input.repairId,
    p_reason: cleanReason,
    p_fee: feeRub,
    p_method: method,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await supabase
        .from('repairs')
        .update({
          status: 'cancel',
          cancel_reason: cleanReason,
          final_price: feeRub,
          closed_at: new Date().toISOString(),
        })
        .eq('id', input.repairId);
      if (fb.error) throw mapBackendError(fb.error, 'repairs');
      return;
    }
    throw mapBackendError(error, 'repair_cancel');
  }
}

export async function fetchRepairStaffOptions(): Promise<RepairStaffOption[]> {
  const { data, error } = await supabase
    .from('staff')
    .select('id,full_name,role,point_id,is_active')
    .eq('is_active', true)
    .order('full_name', { ascending: true });
  if (error || !Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>)
    .map((row) => ({
      id: String(row.id ?? ''),
      fullName: String(row.full_name ?? '').trim(),
      role: String(row.role ?? ''),
      pointId: row.point_id ? String(row.point_id) : null,
    }))
    .filter((s) => Boolean(s.id && s.fullName));
}

export async function fetchAvailableServiceParts(
  point: StorePoint | null,
): Promise<AvailableServicePart[]> {
  const targetWhId = point?.serviceWh || point?.cashWh || null;
  if (!targetWhId) return [];

  const cols = await resolveAllowedColumns();
  const prodSelect = cols.products || SAFE_PRODUCT_COLUMNS;

  const [whRes, stockRes, prodRes] = await Promise.all([
    supabase.from('warehouses').select('id,name').eq('id', targetWhId).maybeSingle(),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('stock')
        .select('product_id,warehouse_id,qty')
        .eq('warehouse_id', targetWhId)
        .gt('qty', 0)
        .order('product_id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('products')
        .select(prodSelect)
        .eq('is_archived', false)
        .eq('track_serial', false)
        .order('name', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
  ]);

  const whName = (whRes.data as { name?: string } | null)?.name || 'Склад сервиса';

  const qtyByProd = new Map<string, number>();
  for (const st of stockRes) {
    qtyByProd.set(String(st.product_id ?? ''), Number(st.qty ?? 0));
  }

  const available: AvailableServicePart[] = [];
  for (const p of prodRes) {
    const pid = String(p.id);
    const qty = qtyByProd.get(pid) ?? 0;
    if (qty <= 0) continue;
    available.push({
      productId: pid,
      warehouseId: targetWhId,
      warehouseName: whName,
      name: String(p.name ?? 'Запчасть'),
      sku: String(p.sku ?? ''),
      qty,
      price: Number(p.price ?? 0),
      cost: p.cost !== undefined && p.cost !== null ? Number(p.cost) || 0 : 0,
    });
  }

  return available;
}

export async function fetchServicePriceCatalog(): Promise<
  Array<{ id: string; name: string; price: number }>
> {
  const { data, error } = await supabase
    .from('services')
    .select('id,name,price,is_active')
    .order('name', { ascending: true })
    .limit(500);
  if (error || !Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>)
    .filter((s) => s.is_active !== false)
    .map((s) => ({
      id: String(s.id),
      name: String(s.name ?? ''),
      price: Number(s.price ?? 0),
    }));
}

export async function addRepairPartAction(input: {
  requestId?: string;
  repairId: string;
  productId: string;
  warehouseId: string;
  name: string;
  price: number;
}): Promise<void> {
  const priceRub = Math.max(0, toKopeks(input.price)) / 100;
  const { error } = await supabase.rpc('install_repair_part', {
    p_request: input.requestId || generateUuid(),
    p_repair: input.repairId,
    p_product: input.productId,
    p_wh: input.warehouseId,
    p_price: priceRub,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await supabase.from('repair_parts').insert({
        repair_id: input.repairId,
        product_id: input.productId,
        warehouse_id: input.warehouseId,
        name: input.name,
        qty: 1,
        price: priceRub,
      });
      if (fb.error) throw mapBackendError(fb.error, 'repair_parts');
      await syncRepairEstimateWithLines(input.repairId);
      return;
    }
    throw mapBackendError(error, 'install_repair_part');
  }
  await syncRepairEstimateWithLines(input.repairId);
}

export async function returnRepairPartAction(
  target: number | { partLineId: number; repairId?: string },
): Promise<void> {
  const partLineId = typeof target === 'number' ? target : target.partLineId;
  const repairId = typeof target === 'number' ? undefined : target.repairId;

  const { error } = await supabase
    .from('repair_parts')
    .update({ returned: true })
    .eq('id', partLineId);
  if (error) throw mapBackendError(error, 'repair_parts');
  if (repairId) {
    await syncRepairEstimateWithLines(repairId);
  }
}

export async function completeRepairAction(input: {
  requestId?: string;
  repairId: string;
  finalPrice: number;
  payments: SalePaymentPayload[];
  warrantyDays?: number;
}): Promise<void> {
  if (!Number.isFinite(input.finalPrice) || input.finalPrice < 0 ||
      input.payments.some(p => !Number.isFinite(p.amount))) throw new Error('Проверьте сумму выдачи');
  const finalRub = toKopeks(input.finalPrice) / 100;
  const cleanPayments = input.payments
    .filter((p) => toKopeks(p.amount) !== 0)
    .map((p) => ({
      method: p.method,
      amount: toKopeks(p.amount) / 100,
    }));

  if (isFeatureEnabled('enableTransactionalDocuments')) {
    const { data, error } = await supabase.rpc('icase3_issue', {
      p_request: input.requestId || generateUuid(), p_id: input.repairId, p_final: finalRub,
      p_payments: cleanPayments, p_warranty: input.warrantyDays ?? null,
    });
    if (error) throw mapBackendError(error, 'icase3_issue');
    if (data !== input.repairId) throw new Error('Проверьте статус выдачи в карточке ремонта.');
    return;
  }
  if (input.warrantyDays !== undefined) {
    const update = await supabase.rpc('repair_update', {
      p_id: input.repairId, p: { warranty_days: input.warrantyDays },
    });
    if (update.error) throw mapBackendError(update.error, 'repair_update');
  }
  const { error } = await supabase.rpc('repair_issue', {
    p_id: input.repairId,
    p_final: finalRub,
    p_payments: cleanPayments,
  });

  if (error) throw mapBackendError(error, 'repair_issue');
}

/* ── Инвалидация кэшей TanStack Query ─────────────────────────────────────── */

function invalidateRepairsAndStock(queryClient: QueryClient) {
  invalidateChange(queryClient, 'repairStock');
}

function invalidateRepairsAndShift(queryClient: QueryClient) {
  invalidateChange(queryClient, 'repairPayment');
}

/* ── Хуки TanStack Query ──────────────────────────────────────────────────── */

export function useRepairsList(pointId: string | null, points: StorePoint[], enabled = true) {
  return useQuery({
    queryKey: queryKeys.repairs(pointId),
    queryFn: () => fetchRepairsList({ pointId, points }),
    enabled,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useRepairDetails(repairId: string | null, points: StorePoint[]) {
  return useQuery({
    queryKey: queryKeys.repair(repairId),
    queryFn: () => fetchRepairDetails(repairId!, points),
    enabled: Boolean(repairId),
    staleTime: 5_000,
  });
}

export async function fetchRepairSuppliers(): Promise<string[]> {
  const local = loadSavedRepairSuppliers();
  const seen = new Set<string>();
  const merged: string[] = [];

  try {
    const { data, error } = await supabase
      .from('suppliers')
      .select('name')
      .order('name', { ascending: true })
      .limit(200);
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{ name?: string }>) {
        const clean = String(row.name ?? '').trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        merged.push(clean);
      }
    }
  } catch {
    // ignore offline/table errors
  }

  for (const item of local) {
    const clean = item.trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    merged.push(clean);
  }

  return merged;
}

export function useRepairSuppliers(enabled = true) {
  return useQuery({
    queryKey: ['repairs', 'suppliers'],
    queryFn: fetchRepairSuppliers,
    enabled,
    staleTime: 120_000,
  });
}

export function useRepairStaffOptions(enabled = true) {
  return useQuery({
    queryKey: ['repairs', 'staffOptions'],
    queryFn: fetchRepairStaffOptions,
    enabled,
    staleTime: 120_000,
  });
}

export function useUploadRepairPhoto() {
  return useMutation({
    mutationFn: (file: File) => uploadCompressedRepairPhoto(file),
  });
}

export function useCreateRepair(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof createRepairOrder>[0]) =>
      createRepairOrder(input, staff),
    onSuccess: (created) => {
      if (created.paidAmount > 0) {
        invalidateRepairsAndShift(queryClient);
      } else {
        void queryClient.invalidateQueries({ queryKey: ['repairs'] });
        void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
      }
    },
  });
}

export function useUpdateRepairIntake() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateRepairIntakeAction,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['repairs'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}

export function useUpdateRepairPricing() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateRepairPricingAction,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['repairs'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-dashboard-raw'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}

export function useUpdateRepairStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateRepairStatusAction,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['repairs'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}

export function useAddRepairWork() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: addRepairWorkAction,
    onSuccess: (_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['repairs'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
      if (vars.persistToServicesCatalog) {
        void queryClient.invalidateQueries({ queryKey: ['servicePriceCatalog'] });
      }
    },
  });
}

export function useUpdateRepairWork() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateRepairWorkAction,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['repairs'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}

export function useDeleteRepairWork() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteRepairWorkAction,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['repairs'] });
      void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
    },
  });
}

export function useRecordRepairPrepayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: recordRepairPrepaymentAction,
    onSuccess: () => {
      invalidateRepairsAndShift(queryClient);
    },
  });
}

export function useCancelRepairOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: cancelRepairOrderAction,
    onSuccess: () => {
      invalidateRepairsAndStock(queryClient);
      invalidateRepairsAndShift(queryClient);
    },
  });
}

export function useAvailableServiceParts(point: StorePoint | null) {
  const queryClient = useQueryClient();
  const queryKey = ['serviceParts', point?.id, point?.serviceWh, point?.cashWh] as const;
  return useQuery({
    queryKey,
    queryFn: () =>
      withOfflineQueryFallback(queryClient, queryKey, () => fetchAvailableServiceParts(point)),
    enabled: Boolean(point?.serviceWh || point?.cashWh),
    staleTime: 15_000,
    networkMode: 'offlineFirst',
  });
}

export function useServicePriceCatalog() {
  const queryClient = useQueryClient();
  const queryKey = ['servicePriceCatalog'] as const;
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onUpdated = () => {
      void queryClient.invalidateQueries({ queryKey: ['servicePriceCatalog'] });
    };
    window.addEventListener(SERVICES_CATALOG_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(SERVICES_CATALOG_UPDATED_EVENT, onUpdated);
  }, [queryClient]);
  return useQuery({
    queryKey,
    queryFn: () =>
      withOfflineQueryFallback(queryClient, queryKey, fetchServicePriceCatalog),
    staleTime: 120_000,
    networkMode: 'offlineFirst',
  });
}

export function useAddRepairPart() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: addRepairPartAction,
    onSuccess: () => {
      invalidateRepairsAndStock(queryClient);
    },
  });
}

export function useReturnRepairPart() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: returnRepairPartAction,
    onSuccess: () => {
      invalidateRepairsAndStock(queryClient);
    },
  });
}

export function useCompleteRepair() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: completeRepairAction,
    onSuccess: () => {
      invalidateRepairsAndShift(queryClient);
    },
  });
}
