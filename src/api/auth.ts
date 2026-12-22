import type { User } from '@supabase/supabase-js';
import {
  isLikelyNetworkOfflineError,
  loadCachedStartupAuthContext,
  saveCachedStartupAuthContext,
} from '../utils/offlineCache';
import { mapBackendError, supabase } from './client';
import type { StaffProfile, StaffRole, StorePoint } from './types';

interface RawEmployeeRow {
  id: string;
  role: StaffRole;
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
  return {
    id: row.id,
    email: row.email || authUser.email || '',
    fullName: row.full_name || authUser.user_metadata?.full_name || authUser.email || 'Сотрудник',
    role: row.role,
    pointId: row.point_id ?? null,
    phone: row.phone ?? '',
    isActive: row.is_active !== false,
    mustChangePassword: Boolean(row.must_change_password),
    deniedAccess: Array.isArray(row.denied_access) ? row.denied_access : [],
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
      return cachedOffline;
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
        return cached;
      }
    }
    throw err;
  }
}
