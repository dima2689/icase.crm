import type { User } from '@supabase/supabase-js';
import { normalizeUserRole } from '../auth/permissions';
import {
  isLikelyNetworkOfflineError,
  loadCachedStartupAuthContext,
  saveCachedStartupAuthContext,
} from '../utils/offlineCache';
import { mapBackendError, supabase } from './client';
import type { StaffProfile, StaffRole, StorePoint } from './types';

interface RawEmployeeRow {
  id: string;
  role?: StaffRole | string | null;
  roles?: string[] | string | null;
  is_owner?: boolean | null;
  is_admin?: boolean | null;
  is_superuser?: boolean | null;
  permissions?: string[] | null;
  point_id: string | null;
  full_name: string | null;
  phone: string | null;
  email?: string | null;
  is_active: boolean | null;
  must_change_password: boolean | null;
  denied_access: string[] | null;
}

export interface RawPointRow {
  id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  cash_wh?: string | null;
  service_wh?: string | null;
  single_shop?: boolean | null;
  sort?: number | null;
  is_active?: boolean | null;
}

export function mapPointRow(row: RawPointRow): StorePoint {
  return {
    id: row.id,
    name: row.name,
    address: row.address ?? '',
    phone: row.phone ?? '',
    cashWh: row.cash_wh ?? null,
    serviceWh: row.service_wh ?? null,
    singleShop: row.single_shop === true,
    sort: Number(row.sort ?? 0),
    isActive: row.is_active !== false,
  };
}

function mapStaffRow(row: RawEmployeeRow, authUser: User): StaffProfile {
  const normalizedRole =
    normalizeUserRole({
      role: row.role ?? null,
      roles: row.roles ?? null,
      is_owner: row.is_owner ?? null,
      is_admin: row.is_admin ?? null,
      is_superuser: row.is_superuser ?? null,
      permissions: row.permissions ?? null,
      user_metadata: (authUser.user_metadata as Record<string, unknown> | undefined) ?? null,
      app_metadata: (authUser.app_metadata as Record<string, unknown> | undefined) ?? null,
    }) ?? 'seller';

  return {
    id: row.id,
    email: row.email || authUser.email || '',
    fullName: row.full_name || authUser.user_metadata?.full_name || authUser.email || 'Сотрудник',
    role: normalizedRole,
    pointId: row.point_id ?? null,
    phone: row.phone ?? '',
    isActive: row.is_active !== false,
    mustChangePassword: Boolean(row.must_change_password),
    deniedAccess:
      normalizedRole === 'owner'
        ? []
        : Array.isArray(row.denied_access)
          ? row.denied_access
          : [],
  };
}

function sanitizeHydratedStartupAuthContext(
  cached: StartupAuthContext,
  authUser: User,
): StartupAuthContext {
  const normalizedRole =
    normalizeUserRole({
      ...cached.staff,
      user_metadata: (authUser.user_metadata as Record<string, unknown> | undefined) ?? null,
      app_metadata: (authUser.app_metadata as Record<string, unknown> | undefined) ?? null,
    }) ?? 'seller';

  return {
    ...cached,
    staff: {
      ...cached.staff,
      role: normalizedRole,
      isActive: cached.staff.isActive !== false,
      deniedAccess:
        normalizedRole === 'owner'
          ? []
          : Array.isArray(cached.staff.deniedAccess)
            ? cached.staff.deniedAccess
            : [],
    },
  };
}

export interface StartupAuthContext {
  staff: StaffProfile;
  points: StorePoint[];
}

export async function signInStaff(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw mapBackendError(error, 'auth');
}

export async function signOutStaff(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) throw mapBackendError(error, 'signOut');
}

export async function fetchStartupAuthContext(authUser: User): Promise<StartupAuthContext> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const cachedOffline = await loadCachedStartupAuthContext<StartupAuthContext>(authUser.id);
    if (cachedOffline) {
      return sanitizeHydratedStartupAuthContext(cachedOffline, authUser);
    }
  }

  try {
    const { data: ctxData, error: ctxErr } = await supabase.rpc('pos_startup_context');

    let employeeRow: RawEmployeeRow | null = null;
    let pointRows: RawPointRow[] | null = null;

    if (!ctxErr && ctxData && typeof ctxData === 'object') {
      const typed = ctxData as { employee?: RawEmployeeRow | null; points?: RawPointRow[] | null };
      employeeRow = typed.employee ?? null;
      pointRows = Array.isArray(typed.points) ? typed.points : null;
    }

    if (!employeeRow) {
      const { data: st, error: stErr } = await supabase
        .from('staff')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();
      if (stErr) throw mapBackendError(stErr, 'staff');
      employeeRow = (st as RawEmployeeRow | null) ?? null;
    }

    if (!employeeRow || employeeRow.is_active === false) {
      throw new Error('Учётная запись сотрудника не активна или ожидает подтверждения владельцем');
    }

    if (!pointRows) {
      const { data: pts, error: ptErr } = await supabase
        .from('points')
        .select('*')
        .order('sort', { ascending: true });
      if (ptErr) throw mapBackendError(ptErr, 'points');
      pointRows = (pts as RawPointRow[]) ?? [];
    }

    void supabase.rpc('staff_touch').then(
      () => undefined,
      () => undefined,
    );

    const activePoints = pointRows
      .map(mapPointRow)
      .filter((pt) => pt.isActive)
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'ru'));

    const resolved: StartupAuthContext = {
      staff: mapStaffRow(employeeRow, authUser),
      points: activePoints,
    };

    void saveCachedStartupAuthContext(authUser.id, resolved);
    return resolved;
  } catch (err) {
    if (isLikelyNetworkOfflineError(err)) {
      const cached = await loadCachedStartupAuthContext<StartupAuthContext>(authUser.id);
      if (cached) {
        return sanitizeHydratedStartupAuthContext(cached, authUser);
      }
    }
    throw err;
  }
}
