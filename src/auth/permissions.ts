import { createContext, createElement, Fragment, useContext, useMemo, type ReactNode } from 'react';
import type { AppSectionKey, StaffProfile, StaffRole } from '../api/types';

export interface RawBackendUserRoleShape {
  role?: string | null;
  roles?: readonly string[] | string | null;
  is_owner?: boolean | null;
  isOwner?: boolean | null;
  is_admin?: boolean | null;
  isAdmin?: boolean | null;
  is_superuser?: boolean | null;
  isSuperuser?: boolean | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
  permissions?: readonly string[] | null;
  deniedAccess?: readonly string[] | null;
  denied_access?: readonly string[] | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
}

const ROLE_PRIORITY: Record<StaffRole, number> = {
  owner: 5,
  manager: 4,
  storekeeper: 3,
  master: 2,
  seller: 1,
};

function mapSingleRoleToken(rawToken: unknown): StaffRole | null {
  const normalized = String(rawToken ?? '')
    .trim()
    .toLowerCase();
  if (!normalized) return null;

  switch (normalized) {
    case 'owner':
    case 'владелец':
    case 'собственник':
    case 'admin':
    case 'administrator':
    case 'админ':
    case 'администратор':
    case 'superadmin':
    case 'super_admin':
    case 'super-admin':
    case 'superuser':
    case 'root':
    case 'director':
    case 'директор':
    case 'руководитель':
      return 'owner';
    case 'manager':
    case 'управляющий':
    case 'менеджер':
    case 'старший продавец':
      return 'manager';
    case 'storekeeper':
    case 'кладовщик':
    case 'склад':
      return 'storekeeper';
    case 'master':
    case 'technician':
    case 'мастер':
    case 'инженер':
      return 'master';
    case 'seller':
    case 'cashier':
    case 'кассир':
    case 'продавец':
    case 'консультант':
      return 'seller';
    default:
      return null;
  }
}

function hasExplicitSuperFlags(obj: RawBackendUserRoleShape): boolean {
  if (
    obj.is_owner === true ||
    obj.isOwner === true ||
    obj.is_admin === true ||
    obj.isAdmin === true ||
    obj.is_superuser === true ||
    obj.isSuperuser === true
  ) {
    return true;
  }

  if (Array.isArray(obj.permissions)) {
    for (const p of obj.permissions) {
      const token = String(p ?? '')
        .trim()
        .toLowerCase();
      if (
        token === '*' ||
        token === 'all' ||
        token === 'owner' ||
        token === 'admin' ||
        token === 'superadmin' ||
        token === 'full_access'
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Единая функция нормализации роли пользователя / сотрудника к каноническому `StaffRole`
 * ('owner' | 'manager' | 'storekeeper' | 'master' | 'seller').
 * Принимает как строковую роль, так и объект профиля/сессии (`role`, `roles`, `is_owner`, `is_admin`, `is_superuser`, `permissions`, `user_metadata`, `app_metadata`).
 */
export function normalizeUserRole(
  userOrRole: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
): StaffRole | null {
  if (userOrRole == null) return null;

  if (typeof userOrRole === 'string') {
    return mapSingleRoleToken(userOrRole);
  }

  if (typeof userOrRole !== 'object') {
    return null;
  }

  const obj = userOrRole as RawBackendUserRoleShape;
  if (hasExplicitSuperFlags(obj)) {
    return 'owner';
  }

  const metaUser =
    obj.user_metadata && typeof obj.user_metadata === 'object'
      ? (obj.user_metadata as RawBackendUserRoleShape)
      : null;
  const metaApp =
    obj.app_metadata && typeof obj.app_metadata === 'object'
      ? (obj.app_metadata as RawBackendUserRoleShape)
      : null;

  if ((metaUser && hasExplicitSuperFlags(metaUser)) || (metaApp && hasExplicitSuperFlags(metaApp))) {
    return 'owner';
  }

  const candidates: unknown[] = [];
  if (obj.role != null) candidates.push(obj.role);
  if (Array.isArray(obj.roles)) {
    candidates.push(...obj.roles);
  } else if (typeof obj.roles === 'string' && obj.roles.trim()) {
    candidates.push(...obj.roles.split(/[,\s]+/));
  }
  if (metaApp?.role != null) candidates.push(metaApp.role);
  if (Array.isArray(metaApp?.roles)) candidates.push(...metaApp.roles);
  if (metaUser?.role != null) candidates.push(metaUser.role);
  if (Array.isArray(metaUser?.roles)) candidates.push(...metaUser.roles);

  let bestRole: StaffRole | null = null;
  for (const candidate of candidates) {
    const mapped = mapSingleRoleToken(candidate);
    if (!mapped) continue;
    if (!bestRole || ROLE_PRIORITY[mapped] > ROLE_PRIORITY[bestRole]) {
      bestRole = mapped;
      if (bestRole === 'owner') break;
    }
  }

  return bestRole;
}

/**
 * Алиас обратной совместимости для нормализации строковой роли или объекта профиля.
 */
export function normalizeStaffRole(
  rawRole: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
): StaffRole | null {
  return normalizeUserRole(rawRole);
}

function isStaffRecordActive(
  staff: RawBackendUserRoleShape | StaffProfile | null | undefined,
): boolean {
  if (!staff || typeof staff !== 'object') return false;
  const raw = staff as RawBackendUserRoleShape;
  if (raw.isActive === false || raw.is_active === false) {
    return false;
  }
  return true;
}

function extractDeniedTokens(
  staff: RawBackendUserRoleShape | StaffProfile | null | undefined,
): Set<string> {
  if (!staff || typeof staff !== 'object') return new Set();
  const raw = staff as RawBackendUserRoleShape;
  const list = Array.isArray(raw.deniedAccess)
    ? raw.deniedAccess
    : Array.isArray(raw.denied_access)
      ? raw.denied_access
      : [];
  return new Set(list.map((t) => String(t ?? '').trim()).filter(Boolean));
}

export function isOwnerOrAdminUser(
  userOrRole: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
): boolean {
  if (typeof userOrRole === 'object' && userOrRole !== null && !isStaffRecordActive(userOrRole)) {
    return false;
  }
  const role = normalizeUserRole(userOrRole);
  return role === 'owner' || role === 'manager';
}

export type PermissionKey =
  | 'canViewAnalytics'
  | 'canViewCostPrice'
  | 'canManageStock'
  | 'canEditStock'
  | 'canRefundReceipt'
  | 'canManageShifts'
  | 'canManageSettings'
  | 'canEditPrintTemplates'
  | 'canManageStaff'
  | 'canReceiveStock'
  | 'canTransferStock'
  | 'canPerformCashOut';

export interface PermissionRule {
  /** Роли из `public.staff_role`, которым разрешено право по умолчанию */
  allowedRoles: readonly StaffRole[];
  /** Индивидуальные флаги запрета из `public.staff.denied_access` (`0072_employee_access.sql`) */
  deniedByTokens: readonly string[];
  /** Человекочитаемое описание для матрицы ролей в «Настройках» */
  label: string;
}

/**
 * Единая декларативная матрица прав доступа CRM (синхронизирована с PostgreSQL RLS и `0072_employee_access.sql`).
 */
export const PERMISSIONS: Record<PermissionKey, PermissionRule> = {
  canViewAnalytics: {
    allowedRoles: ['owner', 'manager'],
    deniedByTokens: ['reports', 'analytics', 'view:analytics'],
    label: 'Доступ к разделу «Аналитика и дашборд руководителя»',
  },
  canViewCostPrice: {
    allowedRoles: ['owner', 'manager', 'storekeeper'],
    deniedByTokens: ['cost'],
    label: 'Просмотр себестоимости, закупочных цен и маржи',
  },
  canManageStock: {
    allowedRoles: ['owner', 'manager', 'storekeeper'],
    deniedByTokens: ['stock'],
    label: 'Управление складом и создание моделей в каталоге',
  },
  canEditStock: {
    allowedRoles: ['owner', 'manager', 'storekeeper'],
    deniedByTokens: ['stock'],
    label: 'Редактирование карточек товаров, цен и серийных экземпляров на складе',
  },
  canReceiveStock: {
    allowedRoles: ['owner', 'manager', 'storekeeper', 'seller'],
    deniedByTokens: ['stock', 'receive'],
    label: 'Приёмка товара на склад точки',
  },
  canTransferStock: {
    allowedRoles: ['owner', 'manager', 'storekeeper'],
    deniedByTokens: ['stock', 'docPost', 'transfer'],
    label: 'Перемещение остатков между складами и точками',
  },
  canRefundReceipt: {
    allowedRoles: ['owner', 'manager', 'seller'],
    deniedByTokens: ['ret'],
    label: 'Оформление возвратов по чекам',
  },
  canManageShifts: {
    allowedRoles: ['owner', 'manager'],
    deniedByTokens: ['shift', 'reports', 'allPoints'],
    label: 'История всех смен, сверка расхождений Z-отчётов и контроль кассиров',
  },
  canPerformCashOut: {
    allowedRoles: ['owner', 'manager'],
    deniedByTokens: ['cashout', 'shift'],
    label: 'Выемка и инкассация наличных из кассы',
  },
  canManageSettings: {
    allowedRoles: ['owner', 'manager'],
    deniedByTokens: ['settings', 'view:settings'],
    label: 'Доступ к разделу «Настройки» и управлению торговыми точками',
  },
  canManageStaff: {
    allowedRoles: ['owner'],
    deniedByTokens: [],
    label: 'Управление сотрудниками, смена ролей и блокировка учётных записей',
  },
  canEditPrintTemplates: {
    allowedRoles: ['owner', 'manager'],
    deniedByTokens: ['settings', 'print'],
    label: 'Создание и редактирование шаблонов печати в конструкторе pdfme',
  },
};

export interface EvaluatedPermissions extends Record<PermissionKey, boolean> {
  role: StaffRole | null;
  isAuthenticated: boolean;
  isOwnerOrAdmin: boolean;
  isAdmin: boolean;
  /** Проверка возврата конкретного чека (чеки с Trade-In требуют роль owner/manager — `0040_return_review.sql`) */
  canRefundSpecificReceipt: (hasTradeIn?: boolean) => boolean;
  /** Проверка доступа к разделу навигации сайдбара / маршруту */
  canAccessSection: (section: AppSectionKey) => boolean;
  /** Универсальная проверка по ключу матрицы PERMISSIONS */
  hasPermission: (permission: PermissionKey) => boolean;
}

const SECTION_ROLES: Record<AppSectionKey, readonly StaffRole[]> = {
  summary: ['owner', 'manager', 'seller', 'master', 'storekeeper'],
  pos: ['owner', 'manager', 'seller'],
  preorders: ['owner', 'manager', 'seller'],
  stock: ['owner', 'manager', 'storekeeper', 'seller'],
  repairs: ['owner', 'manager', 'seller', 'master'],
  shifts: ['owner', 'manager', 'seller'],
  clients: ['owner', 'manager', 'seller', 'master'],
  'price-monitor': ['owner', 'manager', 'storekeeper'],
  analytics: ['owner', 'manager'],
  printing: ['owner', 'manager', 'seller', 'master', 'storekeeper'],
  settings: ['owner', 'manager'],
};

const SECTION_DENIED_TOKENS: Record<AppSectionKey, readonly string[]> = {
  summary: ['view:summary'],
  pos: ['sale', 'view:pos'],
  preorders: ['preorderCreate', 'view:preorders'],
  stock: ['view:stock'],
  repairs: ['repair', 'view:repairs'],
  shifts: ['shift', 'view:shifts'],
  clients: ['clients', 'view:clients'],
  'price-monitor': ['view:price-monitor'],
  analytics: ['reports', 'analytics', 'view:analytics'],
  printing: ['print', 'view:printing'],
  settings: ['settings', 'view:settings'],
};

export function checkPermissionForStaff(
  staff: RawBackendUserRoleShape | StaffProfile | null | undefined,
  permission: PermissionKey,
): boolean {
  if (!isStaffRecordActive(staff)) return false;
  const role = normalizeUserRole(staff);
  if (!role) return false;

  // Владелец / суперадмин обладает полными правами без индивидуальных ограничений (см. 0072_employee_access.sql)
  if (role === 'owner') return true;

  const rule = PERMISSIONS[permission];
  if (!rule.allowedRoles.includes(role)) return false;

  const denied = extractDeniedTokens(staff);
  if (denied.size === 0) return true;

  // Для приёмки у продавца проверяем токен 'receive', у кладовщика/управляющего — 'stock'
  if (permission === 'canReceiveStock') {
    if (role === 'seller') return !denied.has('receive');
    return !denied.has('stock');
  }

  return !rule.deniedByTokens.some((token) => denied.has(token));
}

export function checkSectionAccessForStaff(
  staff: RawBackendUserRoleShape | StaffProfile | null | undefined,
  section: AppSectionKey,
): boolean {
  if (!isStaffRecordActive(staff)) return false;
  const role = normalizeUserRole(staff);
  if (!role) return false;
  if (role === 'owner') return true;

  if (section === 'price-monitor') {
    return (
      checkPermissionForStaff(staff, 'canViewCostPrice') ||
      checkPermissionForStaff(staff, 'canViewAnalytics')
    );
  }
  if (section === 'analytics') {
    return checkPermissionForStaff(staff, 'canViewAnalytics');
  }
  if (section === 'settings') {
    return checkPermissionForStaff(staff, 'canManageSettings');
  }

  if (!SECTION_ROLES[section].includes(role)) return false;

  const denied = extractDeniedTokens(staff);
  if (denied.size === 0) return true;
  return !SECTION_DENIED_TOKENS[section].some((token) => denied.has(token));
}

export function evaluatePermissions(
  staff: RawBackendUserRoleShape | StaffProfile | null | undefined,
): EvaluatedPermissions {
  const active = isStaffRecordActive(staff);
  const role = active ? normalizeUserRole(staff) : null;
  const isOwnerOrAdmin = role === 'owner' || role === 'manager';

  const flags: Record<PermissionKey, boolean> = {
    canViewAnalytics: checkPermissionForStaff(staff, 'canViewAnalytics'),
    canViewCostPrice: checkPermissionForStaff(staff, 'canViewCostPrice'),
    canManageStock: checkPermissionForStaff(staff, 'canManageStock'),
    canEditStock: checkPermissionForStaff(staff, 'canEditStock'),
    canReceiveStock: checkPermissionForStaff(staff, 'canReceiveStock'),
    canTransferStock: checkPermissionForStaff(staff, 'canTransferStock'),
    canRefundReceipt: checkPermissionForStaff(staff, 'canRefundReceipt'),
    canManageShifts: checkPermissionForStaff(staff, 'canManageShifts'),
    canPerformCashOut: checkPermissionForStaff(staff, 'canPerformCashOut'),
    canManageSettings: checkPermissionForStaff(staff, 'canManageSettings'),
    canManageStaff: checkPermissionForStaff(staff, 'canManageStaff'),
    canEditPrintTemplates: checkPermissionForStaff(staff, 'canEditPrintTemplates'),
  };

  return {
    ...flags,
    role,
    isAuthenticated: Boolean(role),
    isOwnerOrAdmin,
    isAdmin: isOwnerOrAdmin,
    hasPermission: (permission: PermissionKey) => flags[permission],
    canAccessSection: (section: AppSectionKey) => checkSectionAccessForStaff(staff, section),
    canRefundSpecificReceipt: (hasTradeIn = false) => {
      if (!flags.canRefundReceipt) return false;
      if (hasTradeIn && !isOwnerOrAdmin) return false;
      return true;
    },
  };
}

const PermissionsContext = createContext<StaffProfile | null>(null);

export interface PermissionsProviderProps {
  staff: StaffProfile | null;
  children: ReactNode;
}

export function PermissionsProvider({ staff, children }: PermissionsProviderProps) {
  return createElement(PermissionsContext.Provider, { value: staff }, children);
}

/**
 * Централизованный хук проверки прав текущего сотрудника.
 * Может принимать явный `staffOverride` либо автоматически читает профиль из `PermissionsProvider`.
 */
export function usePermissions(
  staffOverride?: RawBackendUserRoleShape | StaffProfile | null,
): EvaluatedPermissions {
  const ctxStaff = useContext(PermissionsContext);
  const effectiveStaff = staffOverride !== undefined ? staffOverride : ctxStaff;

  return useMemo(() => evaluatePermissions(effectiveStaff), [effectiveStaff]);
}

export interface RequirePermissionProps {
  permission: PermissionKey;
  fallback?: ReactNode;
  children: ReactNode;
}

/**
 * Защитный компонент для маршрутов, вкладок, колонок и кнопок действий.
 */
export function RequirePermission({
  permission,
  fallback = null,
  children,
}: RequirePermissionProps) {
  const perms = usePermissions();
  if (!perms.hasPermission(permission)) {
    return fallback === null ? null : createElement(Fragment, null, fallback);
  }
  return createElement(Fragment, null, children);
}
