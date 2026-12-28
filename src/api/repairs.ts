import { withOfflineQueryFallback } from '../utils/offlineCache';
import { normalizeApiRepair } from '../core/api';
import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient, keepPreviousData } from '@tanstack/react-query';
import { normalizeUserRole } from '../auth/permissions';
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

function computeRepairTotal(params: {
  status: RepairStatusKey;
  finalPrice: number;
  approvedSum: number | null;
  estimate: number;
  services: RepairServiceLine[];
  parts: RepairPartLine[];
}): number {
  if (params.status === 'done' && params.finalPrice > 0) {
    return params.finalPrice;
  }
  const worksK = params.services.reduce((acc, s) => acc + toKopeks(s.price) * s.qty, 0);
  const partsK = params.parts
    .filter((p) => !p.returned)
    .reduce((acc, p) => acc + toKopeks(p.price) * p.qty, 0);
  const linesK = worksK + partsK;
  if (linesK > 0) return fromKopeks(linesK);
  if (params.approvedSum != null && params.approvedSum > 0) return params.approvedSum;
  return params.estimate;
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
  const customerIds = Array.from(
    new Set(rawRepairs.map((r) => (r.customer_id ? String(r.customer_id) : '')).filter(Boolean)),
  );

  const [custRes, svcRes, partRes] = await Promise.all([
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
    supabase
       && false ? Promise.resolve([]) : safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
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
  ]);

  const pointNameMap = new Map<string, string>(params.points.map((p) => [p.id, p.name]));
  const customerMap = new Map<string, { name: string; phone: string }>();
  for (const c of custRes) {
    customerMap.set(String(c.id), {
      name: String(c.name ?? 'Клиент'),
      phone: c.phone ? formatPhoneDisplay(String(c.phone)) : '',
    });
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
      qty: Number(s.qty ?? 1),
    });
    servicesByRepair.set(rid, list);
  }

  const partsByRepair = new Map<string, RepairPartLine[]>();
  for (const p of partRes) {
    const rid = String(p.repair_id ?? '');
    const list = partsByRepair.get(rid) ?? [];
    list.push({
      id: Number(p.id ?? 0),
      repairId: rid,
      productId: String(p.product_id ?? ''),
      warehouseId: String(p.warehouse_id ?? ''),
      name: String(p.name ?? ''),
      qty: Number(p.qty ?? 1),
      price: Number(p.price ?? 0),
      returned: Boolean(p.returned),
    });
    partsByRepair.set(rid, list);
  }

  return rawRepairs.map((r) => {
    const id = String(r.id);
    const ptId = r.point_id ? String(r.point_id) : null;
    const custId = String(r.customer_id ?? '');
    const cust = customerMap.get(custId);
    const status = normalizeRepairStatus(r.status);
    const estimate = Number(r.estimate ?? 0);
    const approvedSum = r.approved_sum != null ? Number(r.approved_sum) : null;
    const finalPrice = Number(r.final_price ?? 0);
    const services = servicesByRepair.get(id) ?? [];
    const parts = partsByRepair.get(id) ?? [];

    return normalizeApiRepair({
      id,
      num: String(r.num ?? id.slice(0, 8).toUpperCase()),
      pointId: ptId,
      pointName: (ptId && pointNameMap.get(ptId)) || 'Сервис',
      customerId: custId,
      customerName: cust?.name || 'Клиент',
      customerPhone: cust?.phone || '',
      device: String(r.device ?? 'Устройство'),
      imei: String(r.imei ?? '').trim(),
      problem: String(r.problem ?? ''),
      kit: String(r.kit ?? ''),
      appearance: String(r.appearance ?? ''),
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
        services,
        parts,
      }),
      paidAmount: 0,
      dueDate: r.due_date ? String(r.due_date) : null,
      readyAt: r.ready_at ? String(r.ready_at) : null,
      closedAt: r.closed_at ? String(r.closed_at) : null,
      warrantyDays: Number(r.warranty_days ?? 90),
      cancelReason: String(r.cancel_reason ?? ''),
      createdAt: String(r.created_at ?? ''),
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
    qty: Number(s.qty ?? 1),
  }));

  const parts: RepairPartLine[] = partRes.map((p) => ({
    id: Number(p.id ?? 0),
    repairId,
    productId: String(p.product_id ?? ''),
    warehouseId: String(p.warehouse_id ?? ''),
    name: String(p.name ?? ''),
    qty: Number(p.qty ?? 1),
    price: Number(p.price ?? 0),
    returned: Boolean(p.returned),
  }));

  // Подписанные URL для фото до ремонта из корзины repair-photos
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
    appearance: String(r.appearance ?? ''),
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
    services,
    parts,
    photos,
  });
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
    uploadedPhotos: UploadedDevicePhoto[];
  },
  staff: StaffProfile,
): Promise<RepairRecord> {
  const customer = await resolveOrCreateServiceCustomer(input.customerPhone, input.customerName);
  const estimateRub = Math.max(0, toKopeks(input.estimate)) / 100;
  const rawPrepayRub = input.prepay && input.prepay > 0 ? Math.max(0, toKopeks(input.prepay)) / 100 : 0;
  const clampedPrepayRub = estimateRub > 0 ? Math.min(rawPrepayRub, estimateRub) : rawPrepayRub;
  const reqId = input.requestId || generateUuid();

  const basePayload = {
    request_id: reqId,
    point_id: input.point.id,
    customer_id: customer.id,
    device: input.device.trim(),
    imei: input.imei.trim() || null,
    problem: input.problem.trim(),
    kit: input.kit.trim() || 'Только устройство',
    appearance: input.appearance.trim() || null,
    device_pass: input.devicePass.trim() || null,
    master_id: normalizeUserRole(staff) === 'master' ? staff.id : null,
    estimate: estimateRub,
    due_date: input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) ? input.dueDate : null,
    services: [],
  };

  const payload =
    clampedPrepayRub > 0
      ? {
          ...basePayload,
          prepay: clampedPrepayRub,
          prepay_method: input.prepayMethod ?? 'cash',
        }
      : basePayload;

  let repairId = '';
  let recordedPaidAmount = 0;
  const { data: rpcId, error: rpcErr } = await supabase.rpc('repair_create', { p: payload });
  if (rpcErr) {
    const errMsg = String((rpcErr as { message?: string }).message ?? '');
    if (clampedPrepayRub > 0 && /смена\s+закрыт|откройте\s+кассов/iu.test(errMsg)) {
      const retryReqId = generateUuid();
      const retryRes = await supabase.rpc('repair_create', {
        p: { ...basePayload, request_id: retryReqId },
      });
      if (retryRes.error) {
        throw mapBackendError(retryRes.error, 'repair_create');
      }
      repairId = String(retryRes.data ?? retryReqId);
    } else if (isMissingRpcError(rpcErr)) {
      const fb = await supabase
        .from('repairs')
        .insert({
          point_id: input.point.id,
          customer_id: customer.id,
          device: basePayload.device,
          imei: basePayload.imei,
          problem: basePayload.problem,
          kit: basePayload.kit,
          appearance: basePayload.appearance,
          device_pass: basePayload.device_pass,
          master: normalizeUserRole(staff) === 'master' ? staff.fullName : null,
          estimate: estimateRub,
          due_date: basePayload.due_date,
        })
        .select('id')
        .single();
      if (fb.error) throw mapBackendError(fb.error, 'repairs');
      repairId = String((fb.data as { id: string }).id);
    } else {
      throw mapBackendError(rpcErr, 'repair_create');
    }
  } else {
    repairId = String(rpcId ?? reqId);
    recordedPaidAmount = clampedPrepayRub;
  }

  // Сохраняем привязку фото состояния до ремонта в repair_photos
  const remotePhotos = input.uploadedPhotos.filter((ph) => !ph.storagePath.startsWith('blob:'));
  for (const ph of remotePhotos) {
    await supabase
      .from('repair_photos')
      .insert({
        repair_id: repairId,
        path: ph.storagePath,
        kind: 'intake',
        created_by: staff.id,
      })
      .then(
        () => undefined,
        () => undefined,
      );
  }

  let num = repairId.slice(0, 8).toUpperCase();
  let createdAt = new Date().toISOString();
  const meta = await supabase
    .from('repairs')
    .select('num,created_at')
    .eq('id', repairId)
    .maybeSingle();
  if (!meta.error && meta.data) {
    const row = meta.data as { num?: string; created_at?: string };
    if (row.num) num = row.num;
    if (row.created_at) createdAt = row.created_at;
  }

  return {
    id: repairId,
    num,
    pointId: input.point.id,
    pointName: input.point.name,
    customerId: customer.id,
    customerName: customer.name,
    customerPhone: customer.phone,
    device: basePayload.device,
    imei: input.imei.trim(),
    problem: basePayload.problem,
    kit: basePayload.kit || 'Только устройство',
    appearance: input.appearance.trim(),
    devicePass: input.devicePass.trim(),
    status: 'new',
    masterId: normalizeUserRole(staff) === 'master' ? staff.id : null,
    masterName: normalizeUserRole(staff) === 'master' ? staff.fullName : 'Не назначен',
    diagnosis: '',
    estimate: estimateRub,
    approved: null,
    approvedSum: null,
    finalPrice: 0,
    computedTotal: estimateRub,
    paidAmount: recordedPaidAmount,
    dueDate: basePayload.due_date,
    readyAt: null,
    closedAt: null,
    warrantyDays: 90,
    cancelReason: '',
    createdAt,
    services: [],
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
}): Promise<void> {
  const cleanName = input.customerName.trim();
  const cleanPhone10 = extractPhone10(input.customerPhone);
  if (input.customerId && (cleanName || cleanPhone10.length === 10)) {
    const custPatch: Record<string, unknown> = {};
    if (cleanName) custPatch.name = cleanName;
    if (cleanPhone10.length === 10) custPatch.phone = cleanPhone10;
    await supabase
      .from('customers')
      .update(custPatch)
      .eq('id', input.customerId)
      .then(
        () => undefined,
        () => undefined,
      );
  }

  const estimateRub = Math.max(0, toKopeks(input.estimate)) / 100;
  const dueDateVal =
    input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) ? input.dueDate : '';

  const patch: Record<string, unknown> = {
    device: input.device.trim(),
    imei: input.imei.trim(),
    problem: input.problem.trim(),
    kit: input.kit.trim() || 'Только устройство',
    appearance: input.appearance.trim(),
    device_pass: input.devicePass.trim(),
    estimate: estimateRub,
    due_date: dueDateVal,
  };

  const { error } = await supabase.rpc('repair_update', {
    p_id: input.repairId,
    p: patch,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await supabase
        .from('repairs')
        .update({
          device: patch.device,
          imei: input.imei.trim() || null,
          problem: patch.problem,
          kit: patch.kit,
          appearance: input.appearance.trim() || null,
          device_pass: input.devicePass.trim() || null,
          estimate: estimateRub,
          due_date: dueDateVal || null,
        })
        .eq('id', input.repairId);
      if (fb.error) throw mapBackendError(fb.error, 'repairs');
      return;
    }
    throw mapBackendError(error, 'repair_update');
  }
}

export async function updateRepairStatusAction(input: {
  repairId: string;
  status?: Exclude<RepairStatusKey, 'done' | 'cancel'>;
  diagnosis?: string;
  masterId?: string | null;
  note?: string;
}): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.status) patch.status = input.status;
  if (input.diagnosis !== undefined) patch.diagnosis = input.diagnosis;
  if (input.masterId !== undefined) patch.master_id = input.masterId || '';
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
  serviceId?: string | null;
}): Promise<void> {
  const priceRub = Math.max(0, toKopeks(input.price)) / 100;
  const { error } = await supabase.from('repair_services').insert({
    repair_id: input.repairId,
    service_id: input.serviceId || null,
    name: input.name.trim(),
    price: priceRub,
    qty: 1,
  });
  if (error) throw mapBackendError(error, 'repair_services');
}

export async function deleteRepairWorkAction(workLineId: number): Promise<void> {
  const { error } = await supabase.from('repair_services').delete().eq('id', workLineId);
  if (error) throw mapBackendError(error, 'repair_services');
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
    });
  }

  return available;
}

export async function fetchServicePriceCatalog(): Promise<
  Array<{ id: string; name: string; price: number }>
> {
  const { data, error } = await supabase
    .from('services')
    .select('id,name,price')
    .order('name', { ascending: true })
    .limit(500);
  if (error || !Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>).map((s) => ({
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
      return;
    }
    throw mapBackendError(error, 'install_repair_part');
  }
}

export async function returnRepairPartAction(partLineId: number): Promise<void> {
  const { error } = await supabase
    .from('repair_parts')
    .update({ returned: true })
    .eq('id', partLineId);
  if (error) throw mapBackendError(error, 'repair_parts');
}

export async function completeRepairAction(input: {
  repairId: string;
  finalPrice: number;
  payments: SalePaymentPayload[];
  warrantyDays?: number;
}): Promise<void> {
  if (input.warrantyDays !== undefined) {
    await supabase
      .rpc('repair_update', {
        p_id: input.repairId,
        p: { warranty_days: input.warrantyDays },
      })
      .then(
        () => undefined,
        () => undefined,
      );
  }

  const finalRub = Math.max(0, toKopeks(input.finalPrice)) / 100;
  const cleanPayments = input.payments
    .filter((p) => toKopeks(p.amount) !== 0)
    .map((p) => ({
      method: p.method,
      amount: toKopeks(p.amount) / 100,
    }));

  const { error } = await supabase.rpc('repair_issue', {
    p_id: input.repairId,
    p_final: finalRub,
    p_payments: cleanPayments,
  });

  if (error) throw mapBackendError(error, 'repair_issue');
}

/* ── Инвалидация кэшей TanStack Query ─────────────────────────────────────── */

function invalidateRepairsAndStock(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['repairs'] });
  void queryClient.invalidateQueries({ queryKey: ['serviceParts'] });
  void queryClient.invalidateQueries({ queryKey: ['stock'] });
  void queryClient.invalidateQueries({ queryKey: ['stockList'] });
  void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
}

function invalidateRepairsAndShift(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['repairs'] });
  void queryClient.invalidateQueries({ queryKey: ['shift'] });
  void queryClient.invalidateQueries({ queryKey: ['shifts'] });
  void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
  void queryClient.invalidateQueries({ queryKey: ['receipts'] });
  void queryClient.invalidateQueries({ queryKey: ['analytics-dashboard-raw'] });
  void queryClient.invalidateQueries({ queryKey: ['warranty-lookup'] });
}

/* ── Хуки TanStack Query ──────────────────────────────────────────────────── */

export function useRepairsList(pointId: string | null, points: StorePoint[], enabled = true) {
  return useQuery({
    queryKey: ['repairs', 'list', pointId],
    queryFn: () => fetchRepairsList({ pointId, points }),
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useRepairDetails(repairId: string | null, points: StorePoint[]) {
  return useQuery({
    queryKey: ['repairs', 'detail', repairId],
    queryFn: () => fetchRepairDetails(repairId!, points),
    enabled: Boolean(repairId),
    staleTime: 10_000,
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
