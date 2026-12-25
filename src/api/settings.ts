import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { checkPermissionForStaff, normalizeStaffRole, normalizeUserRole } from '../auth/permissions';
import { classifyWarehouseZone } from '../features/locations/useVisibleLocations';
import { generateUuid } from '../utils/format';
import { mapBackendError, supabase } from './client';
import type {
  CreateStaffInput,
  SettingsPointRecord,
  SettingsStaffRecord,
  StaffProfile,
  StorePoint,
  UpdateStaffInput,
  UpsertPointInput,
  WarehouseRecord,
} from './types';

export interface SettingsPointsData {
  points: SettingsPointRecord[];
  warehouses: WarehouseRecord[];
  isSingleShop: boolean;
}

interface AuthAdminUserMeta {
  id: string;
  email?: string | null;
  last_sign_in_at?: string | null;
  confirmed?: boolean;
  invited?: boolean;
  banned?: boolean;
}

export async function fetchSettingsPoints(): Promise<SettingsPointsData> {
  const [ptsRes, whRes, staffRows] = await Promise.all([
    supabase
      .from('points')
      .select(
        'id,name,address,phone,patent_no,evotor_store_id,cash_wh,service_wh,single_shop,sort,is_active,created_at',
      )
      .order('sort', { ascending: true })
      .order('name', { ascending: true }),
    supabase
      .from('warehouses')
      .select('id,name,kind,address,point_id,is_active')
      .order('sort', { ascending: true })
      .order('name', { ascending: true })
      .then(
        (r) => (Array.isArray(r.data) ? r.data : []),
        () => [],
      ),
    supabase
      .from('staff')
      .select('id,point_id,is_active')
      .then(
        (r) => (Array.isArray(r.data) ? r.data : []),
        () => [],
      ),
  ]);

  if (ptsRes.error) {
    throw mapBackendError(ptsRes.error, 'points');
  }

  const rawPoints = (ptsRes.data ?? []) as Array<Record<string, unknown>>;
  const pointNameById = new Map<string, string>();
  const cashWhIds = new Set<string>();
  const serviceWhIds = new Set<string>();
  for (const pt of rawPoints) {
    pointNameById.set(String(pt.id ?? ''), String(pt.name ?? 'Точка'));
    if (pt.cash_wh) cashWhIds.add(String(pt.cash_wh));
    if (pt.service_wh) serviceWhIds.add(String(pt.service_wh));
  }

  const warehouses: WarehouseRecord[] = (whRes as Array<Record<string, unknown>>).map((w) => {
    const id = String(w.id ?? '');
    const name = String(w.name ?? '');
    const kind = String(w.kind ?? 'Склад');
    const pid = w.point_id ? String(w.point_id) : null;
    return {
      id,
      name,
      kind,
      address: String(w.address ?? ''),
      pointId: pid,
      pointName: (pid && pointNameById.get(pid)) || 'Общий склад',
      isActive: w.is_active !== false,
      zone: classifyWarehouseZone({ id, name, kind }, { cashWhIds, serviceWhIds }),
    };
  });

  const whNameById = new Map<string, string>(warehouses.map((w) => [w.id, w.name]));

  const staffCountByPoint = new Map<string, number>();
  for (const s of staffRows as Array<Record<string, unknown>>) {
    if (s.is_active === false) continue;
    const pid = s.point_id ? String(s.point_id) : '';
    if (pid) {
      staffCountByPoint.set(pid, (staffCountByPoint.get(pid) ?? 0) + 1);
    }
  }

  const points: SettingsPointRecord[] = rawPoints.map((row) => {
    const id = String(row.id ?? '');
    const cashWh = row.cash_wh ? String(row.cash_wh) : null;
    const serviceWh = row.service_wh ? String(row.service_wh) : null;

    return {
      id,
      name: String(row.name ?? 'Точка'),
      address: String(row.address ?? ''),
      phone: String(row.phone ?? ''),
      patentNo: String(row.patent_no ?? ''),
      evotorStoreId: String(row.evotor_store_id ?? ''),
      cashWh,
      serviceWh,
      cashWhName: (cashWh && whNameById.get(cashWh)) || (cashWh ? 'Склад кассы' : 'Не назначен'),
      serviceWhName:
        (serviceWh && whNameById.get(serviceWh)) || (serviceWh ? 'Склад сервиса' : 'Не назначен'),
      singleShop: row.single_shop === true,
      sort: Number(row.sort ?? 0),
      isActive: row.is_active !== false,
      staffCount: staffCountByPoint.get(id) ?? 0,
      createdAt: String(row.created_at ?? ''),
    };
  });

  const isSingleShop = points.some((p) => p.singleShop && p.isActive);

  return {
    points,
    warehouses,
    isSingleShop,
  };
}

export async function createStorePoint(
  input: UpsertPointInput,
  staff: StaffProfile,
): Promise<boolean> {
  if (!checkPermissionForStaff(staff, 'canManageSettings')) {
    throw new Error('Управлять торговыми точками может только владелец или управляющий');
  }

  const name = input.name.trim();
  if (!name) {
    throw new Error('Укажите название торговой точки');
  }

  const { data, error } = await supabase.rpc('create_point_with_warehouse', {
    p_id: generateUuid(),
    p_name: name,
    p_address: input.address?.trim() || null,
    p_phone: input.phone?.trim() || null,
    p_patent_no: input.patentNo?.trim() || null,
    p_evotor_store_id: input.evotorStoreId?.trim() || null,
    p_is_active: input.isActive,
  });

  if (error) {
    throw mapBackendError(error, 'create_point_with_warehouse');
  }

  return Boolean(data);
}

export async function updateStorePoint(
  pointId: string,
  input: UpsertPointInput,
  existingPoint: SettingsPointRecord,
  staff: StaffProfile,
): Promise<void> {
  if (!checkPermissionForStaff(staff, 'canManageSettings')) {
    throw new Error('Управлять торговыми точками может только владелец или управляющий');
  }

  const name = input.name.trim();
  if (!name) {
    throw new Error('Укажите название торговой точки');
  }

  const payload: Record<string, unknown> = {
    name,
    address: input.address?.trim() || null,
    phone: input.phone?.trim() || null,
    patent_no: input.patentNo?.trim() || null,
    evotor_store_id: input.evotorStoreId?.trim() || null,
  };

  // При активном флаге single_shop БД запрещает отключать точку или перепривязывать склады (0066_single_shop.sql)
  if (!existingPoint.singleShop) {
    payload.is_active = input.isActive;
    if (input.cashWh && input.serviceWh) {
      if (input.cashWh === input.serviceWh) {
        throw new Error('Выберите два разных склада для кассы и сервисного центра');
      }
      payload.cash_wh = input.cashWh;
      payload.service_wh = input.serviceWh;
    }
  }

  const { error } = await supabase.from('points').update(payload).eq('id', pointId);
  if (error) {
    throw mapBackendError(error, 'points');
  }
}

const STAFF_FULL_COLS =
  'id,full_name,email,phone,role,point_id,is_active,must_change_password,denied_access,last_seen_at,blocked_at,created_at';
const STAFF_FALLBACK_COLS =
  'id,full_name,email,phone,role,point_id,is_active,must_change_password,denied_access,created_at';

export async function fetchSettingsStaff(
  currentStaff: StaffProfile,
  points: StorePoint[],
): Promise<SettingsStaffRecord[]> {
  const primaryRes = await supabase
    .from('staff')
    .select(STAFF_FULL_COLS)
    .order('created_at', { ascending: true });

  let rawRows: Array<Record<string, unknown>>;
  if (!primaryRes.error) {
    rawRows = (primaryRes.data ?? []) as unknown as Array<Record<string, unknown>>;
  } else {
    const fallbackRes = await supabase
      .from('staff')
      .select(STAFF_FALLBACK_COLS)
      .order('created_at', { ascending: true });
    if (fallbackRes.error) {
      throw mapBackendError(fallbackRes.error, 'staff');
    }
    rawRows = (fallbackRes.data ?? []) as unknown as Array<Record<string, unknown>>;
  }

  const authMetaById = new Map<string, AuthAdminUserMeta>();
  if (checkPermissionForStaff(currentStaff, 'canManageStaff')) {
    try {
      const { data, error } = await supabase.functions.invoke('staff-admin', {
        body: { action: 'list' },
      });
      if (!error && data && typeof data === 'object' && Array.isArray((data as { users?: unknown }).users)) {
        for (const u of (data as { users: AuthAdminUserMeta[] }).users) {
          if (u?.id) {
            authMetaById.set(String(u.id), u);
          }
        }
      }
    } catch {
      // Безопасный fallback, если Edge-функция staff-admin недоступна на локальном стенде
    }
  }

  const pointMap = new Map<string, string>(points.map((p) => [p.id, p.name]));

  const mapped: SettingsStaffRecord[] = rawRows.map((row) => {
    const id = String(row.id ?? '');
    const meta = authMetaById.get(id);
    const role = normalizeStaffRole(row as Record<string, unknown>) ?? 'seller';
    const pointId = row.point_id ? String(row.point_id) : null;
    const isActiveDb = row.is_active !== false;
    const isBannedAuth = Boolean(meta?.banned);
    const deniedAccess = Array.isArray(row.denied_access)
      ? (row.denied_access as unknown[]).map((d) => String(d))
      : [];

    return {
      id,
      fullName: String(row.full_name ?? 'Сотрудник'),
      email: String(meta?.email || row.email || (id === currentStaff.id ? currentStaff.email : '') || ''),
      phone: String(row.phone ?? ''),
      role,
      pointId,
      pointName: pointId ? pointMap.get(pointId) || 'Точка' : 'Все точки',
      isActive: isActiveDb && !isBannedAuth,
      banned: isBannedAuth || !isActiveDb,
      invited: Boolean(meta?.invited),
      mustChangePassword: Boolean(row.must_change_password),
      deniedAccess,
      lastSeenAt: (meta?.last_sign_in_at || (row.last_seen_at ? String(row.last_seen_at) : null)) ?? null,
      createdAt: String(row.created_at ?? ''),
    };
  });

  // Сортировка: владелец первым, далее по алфавиту
  mapped.sort((a, b) => {
    const aOwner = normalizeUserRole(a) === 'owner';
    const bOwner = normalizeUserRole(b) === 'owner';
    if (aOwner && !bOwner) return -1;
    if (bOwner && !aOwner) return 1;
    return a.fullName.localeCompare(b.fullName, 'ru');
  });

  return mapped;
}

async function extractEdgeFunctionError(err: unknown, data: unknown): Promise<string> {
  if (data && typeof data === 'object' && 'error' in data && (data as { error?: unknown }).error) {
    return String((data as { error: unknown }).error);
  }
  const maybeCtx = (err as { context?: { json?: () => Promise<{ error?: string }> } } | null)?.context;
  if (maybeCtx && typeof maybeCtx.json === 'function') {
    try {
      const parsed = await maybeCtx.json();
      if (parsed?.error) return String(parsed.error);
    } catch {
      // ignore
    }
  }
  return mapBackendError(err, 'staff-admin').message;
}

export async function createStaffMember(
  input: CreateStaffInput,
  currentStaff: StaffProfile,
): Promise<{ id: string }> {
  if (!checkPermissionForStaff(currentStaff, 'canManageStaff')) {
    throw new Error('Добавлять и приглашать сотрудников может только владелец');
  }

  const redirectUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://crm.icase-dzr.ru/';

  const payload = {
    action: input.mode,
    redirect: redirectUrl,
    email: input.email.trim().toLowerCase(),
    full_name: input.fullName.trim(),
    role: input.role,
    point_id: input.pointId || null,
    phone: input.phone?.trim() || null,
    password: input.mode === 'create' ? input.password : undefined,
    denied_access: input.deniedAccess ?? [],
  };

  const { data, error } = await supabase.functions.invoke('staff-admin', {
    body: payload,
  });

  if (error || (data && typeof data === 'object' && 'error' in data)) {
    const msg = await extractEdgeFunctionError(error, data);
    throw new Error(msg);
  }

  return { id: String((data as { id?: string } | null)?.id ?? '') };
}

export async function updateStaffMember(
  input: UpdateStaffInput,
  existing: SettingsStaffRecord,
  currentStaff: StaffProfile,
): Promise<void> {
  if (!checkPermissionForStaff(currentStaff, 'canManageStaff')) {
    throw new Error('Изменять роли и права сотрудников может только владелец');
  }

  // Для самого владельца разрешено менять только ФИО и телефон через staff_me_update / staff
  if (normalizeStaffRole(existing) === 'owner') {
    if (existing.id === currentStaff.id) {
      const { error } = await supabase.rpc('staff_me_update', {
        p_name: input.fullName.trim(),
        p_phone: input.phone?.trim() || '',
      });
      if (error) throw mapBackendError(error, 'staff_me_update');
      return;
    }
    throw new Error('Роль и активность владельца защищены триггером безопасности');
  }

  const requiresPoint = ['seller', 'master', 'storekeeper'].includes(input.role);
  if (requiresPoint && !input.pointId) {
    throw new Error('Для выбранной роли укажите торговую точку');
  }

  const updatePayload: Record<string, unknown> = {
    full_name: input.fullName.trim(),
    phone: input.phone?.trim() || null,
    role: input.role,
    point_id: input.pointId || null,
    denied_access: input.deniedAccess,
  };

  const { error: staffErr } = await supabase
    .from('staff')
    .update(updatePayload)
    .eq('id', input.id);

  if (staffErr) {
    throw mapBackendError(staffErr, 'staff');
  }

  // Синхронизация блокировки/разблокировки через staff-admin (auth.users ban + staff.is_active)
  if (input.isActive !== existing.isActive) {
    try {
      const { data, error } = await supabase.functions.invoke('staff-admin', {
        body: {
          action: input.isActive ? 'unblock' : 'block',
          id: input.id,
        },
      });
      if (error || (data && typeof data === 'object' && 'error' in data)) {
        // Fallback на прямое обновление флага is_active в public.staff (политика w_staff для owner)
        const { error: directErr } = await supabase
          .from('staff')
          .update({ is_active: input.isActive })
          .eq('id', input.id);
        if (directErr) throw mapBackendError(directErr, 'staff');
      }
    } catch {
      const { error: directErr } = await supabase
        .from('staff')
        .update({ is_active: input.isActive })
        .eq('id', input.id);
      if (directErr) throw mapBackendError(directErr, 'staff');
    }
  }
}

export function useSettingsPoints() {
  return useQuery({
    queryKey: ['settings', 'points'],
    queryFn: fetchSettingsPoints,
    staleTime: 15_000,
  });
}

export function useCreateStorePoint(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpsertPointInput) => createStorePoint(input, staff),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['settings'] }),
        queryClient.invalidateQueries({ queryKey: ['stores'] }),
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
      ]);
    },
  });
}

export function useUpdateStorePoint(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      id: string;
      input: UpsertPointInput;
      existing: SettingsPointRecord;
    }) => updateStorePoint(params.id, params.input, params.existing, staff),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['settings'] }),
        queryClient.invalidateQueries({ queryKey: ['stores'] }),
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
      ]);
    },
  });
}

export function useSettingsStaff(currentStaff: StaffProfile, points: StorePoint[]) {
  return useQuery({
    queryKey: ['settings', 'staff', points.length],
    queryFn: () => fetchSettingsStaff(currentStaff, points),
    staleTime: 15_000,
  });
}

export function useCreateStaffMember(currentStaff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateStaffInput) => createStaffMember(input, currentStaff),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['settings', 'staff'] }),
        queryClient.invalidateQueries({ queryKey: ['settings', 'points'] }),
      ]);
    },
  });
}

export function useUpdateStaffMember(currentStaff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { input: UpdateStaffInput; existing: SettingsStaffRecord }) =>
      updateStaffMember(params.input, params.existing, currentStaff),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['settings', 'staff'] }),
        queryClient.invalidateQueries({ queryKey: ['settings', 'points'] }),
      ]);
    },
  });
}
