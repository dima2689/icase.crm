import type { User } from '@supabase/supabase-js';
import { AUTH_BOOT_TIMEOUT_MS, normalizeApiUser, withHardTimeout } from '../core/api';
import { normalizeUserRole, type RawBackendUserRoleShape } from '../core/rbac/permissions';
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
  staff_role?: string | null;
  user_role?: string | null;
  is_owner?: boolean | string | number | null;
  is_admin?: boolean | string | number | null;
  is_superuser?: boolean | string | number | null;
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

function buildRoleResolutionInput(
  row: Partial<RawEmployeeRow> | Partial<StaffProfile>,
  authUser: User,
): RawBackendUserRoleShape {
  return {
    ...(row as RawBackendUserRoleShape),
    user_metadata: (authUser.user_metadata as Record<string, unknown> | undefined) ?? null,
    app_metadata: (authUser.app_metadata as Record<string, unknown> | undefined) ?? null,
  };
}

export function mapStaffRow(row: RawEmployeeRow, authUser: User): StaffProfile {
  return normalizeApiUser(row as unknown as Record<string, unknown>, authUser);
}

export function sanitizeHydratedStartupAuthContext(
  cached: StartupAuthContext,
  authUser: User,
): StartupAuthContext {
  return {
    ...cached,
    staff: normalizeApiUser(cached.staff, authUser),
    points: Array.isArray(cached.points) ? cached.points : [],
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
    return await withHardTimeout(
      (async () => {
        const { data: ctxData, error: ctxErr } = await supabase.rpc('pos_startup_context');

        let employeeRow: RawEmployeeRow | null = null;
        let pointRows: RawPointRow[] | null = null;

        if (!ctxErr && ctxData && typeof ctxData === 'object') {
          const typed = ctxData as {
            employee?: RawEmployeeRow | null;
            points?: RawPointRow[] | null;
          };
          employeeRow = typed.employee ?? null;
          pointRows = Array.isArray(typed.points) ? typed.points : null;
        }

        const hasRecognizedRole =
          employeeRow != null &&
          normalizeUserRole(buildRoleResolutionInput(employeeRow, authUser)) !== null;

        if (!employeeRow || !hasRecognizedRole) {
          const { data: st, error: stErr } = await supabase
            .from('staff')
            .select('*')
            .eq('id', authUser.id)
            .maybeSingle();
          if (stErr && !employeeRow) throw mapBackendError(stErr, 'staff');
          if (st && typeof st === 'object') {
            employeeRow = {
              ...(employeeRow ?? {}),
              ...(st as RawEmployeeRow),
            };
          }
        }

        if (!employeeRow || employeeRow.is_active === false) {
          throw new Error(
            'Учётная запись сотрудника не активна или ожидает подтверждения владельцем',
          );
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
      })(),
      AUTH_BOOT_TIMEOUT_MS,
      'startup-auth-context',
    );
  } catch (err) {
    const isExplicitInactive =
      err instanceof Error && /не активна или ожидает подтверждения/i.test(err.message);
    if (!isExplicitInactive) {
      const cached = await loadCachedStartupAuthContext<StartupAuthContext>(authUser.id);
      if (cached && (isLikelyNetworkOfflineError(err) || cached.staff?.isActive !== false)) {
        return sanitizeHydratedStartupAuthContext(cached, authUser);
      }
    }
    throw err;
  }
}
