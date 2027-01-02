import { createContext, createElement, Fragment, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import {
  getRolePoliciesRevision,
  resolveRolePermissionWithPolicy,
  resolveRoleSectionWithPolicy,
  subscribeRolePolicyChanges,
} from './rolePolicyMatrix';
export * from './rolePolicyMatrix';
import type { AppSectionKey, StaffProfile, StaffRole } from '../../api/types';

export interface RawBackendUserRoleShape {
  role?: string | null;
  roles?: readonly string[] | string | null;
  staff_role?: string | null;
  staffRole?: string | null;
  user_role?: string | null;
  userRole?: string | null;
  role_name?: string | null;
  roleName?: string | null;
  access_level?: string | null;
  accessLevel?: string | null;
  pointId?: string | null;
  point_id?: string | null;
  is_owner?: boolean | string | number | null;
  isOwner?: boolean | string | number | null;
  is_admin?: boolean | string | number | null;
  isAdmin?: boolean | string | number | null;
  is_superuser?: boolean | string | number | null;
  isSuperuser?: boolean | string | number | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
  permissions?: readonly string[] | null;
  deniedAccess?: readonly string[] | null;
  denied_access?: readonly string[] | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
  employee?: Record<string, unknown> | null;
  staff?: Record<string, unknown> | null;
  profile?: Record<string, unknown> | null;
  user?: Record<string, unknown> | null;
}

const ROLE_PRIORITY: Record<StaffRole, number> = {
  owner: 5,
  manager: 4,
  storekeeper: 3,
  master: 2,
  seller: 1,
};

const CANONICAL_ROLE_LABELS: Record<StaffRole, string> = {
  owner: 'Владелец',
  manager: 'Управляющий',
  seller: 'Продавец',
  master: 'Мастер',
  storekeeper: 'Кладовщик',
};

function isTruthyFlag(val: unknown): boolean {
  if (val === true || val === 1) return true;
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    return clean === 'true' || clean === '1' || clean === 't' || clean === 'yes';
  }
  return false;
}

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
    case 'founder':
    case 'ceo':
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
    isTruthyFlag(obj.is_owner) ||
    isTruthyFlag(obj.isOwner) ||
    isTruthyFlag(obj.is_admin) ||
    isTruthyFlag(obj.isAdmin) ||
    isTruthyFlag(obj.is_superuser) ||
    isTruthyFlag(obj.isSuperuser)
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
        token === 'super_admin' ||
        token === 'full_access'
      ) {
        return true;
      }
    }
  }

  return false;
}

function pushRoleCandidatesFromObject(
  source: RawBackendUserRoleShape | null | undefined,
  target: unknown[],
): void {
  if (!source || typeof source !== 'object') return;
  for (const field of [
    source.role,
    source.staff_role,
    source.staffRole,
    source.user_role,
    source.userRole,
    source.role_name,
    source.roleName,
    source.access_level,
    source.accessLevel,
  ]) {
    if (field != null) target.push(field);
  }
  if (Array.isArray(source.roles)) {
    target.push(...source.roles);
  } else if (typeof source.roles === 'string' && source.roles.trim()) {
    target.push(...source.roles.split(/[,\s]+/));
  }
}

function asNestedRoleShape(val: unknown): RawBackendUserRoleShape | null {
  return val && typeof val === 'object' ? (val as RawBackendUserRoleShape) : null;
}

/**
 * Единая функция нормализации роли пользователя / сотрудника к каноническому `StaffRole`
 * ('owner' | 'manager' | 'storekeeper' | 'master' | 'seller').
 * Принимает строковую роль либо любой объект профиля/сессии (`role`, `roles`, `staff_role`, `user_role`,
 * `is_owner`, `is_admin`, `is_superuser`, `permissions`, `user_metadata`, `app_metadata`, `employee`, `staff`).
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
  const nestedSources = [
    asNestedRoleShape(obj.employee),
    asNestedRoleShape(obj.staff),
    asNestedRoleShape(obj.profile),
    asNestedRoleShape(obj.app_metadata),
    asNestedRoleShape(obj.user_metadata),
    asNestedRoleShape(obj.user),
  ];

  if (hasExplicitSuperFlags(obj)) {
    return 'owner';
  }
  for (const nested of nestedSources) {
    if (nested && hasExplicitSuperFlags(nested)) {
      return 'owner';
    }
  }

  const candidates: unknown[] = [];
  pushRoleCandidatesFromObject(obj, candidates);
  for (const nested of nestedSources) {
    pushRoleCandidatesFromObject(nested, candidates);
    if (nested) {
      pushRoleCandidatesFromObject(asNestedRoleShape(nested.app_metadata), candidates);
      pushRoleCandidatesFromObject(asNestedRoleShape(nested.user_metadata), candidates);
    }
  }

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

export function normalizeStaffRole(
  rawRole: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
): StaffRole | null {
  return normalizeUserRole(rawRole);
}

function isStaffRecordActive(
  staff: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
): boolean {
  if (typeof staff === 'string') return normalizeUserRole(staff) !== null;
  if (!staff || typeof staff !== 'object') return false;
  const raw = staff as RawBackendUserRoleShape;
  if (raw.isActive === false || raw.is_active === false) {
    return false;
  }
  const nestedEmp = asNestedRoleShape(raw.employee) ?? asNestedRoleShape(raw.staff);
  if (nestedEmp && (nestedEmp.isActive === false || nestedEmp.is_active === false)) {
    return false;
  }
  return true;
}

function extractAssignedPointId(
  staff: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
): string | null {
  if (!staff || typeof staff !== 'object') return null;
  const raw = staff as RawBackendUserRoleShape;
  const candidate =
    raw.pointId ??
    raw.point_id ??
    asNestedRoleShape(raw.employee)?.point_id ??
    asNestedRoleShape(raw.staff)?.point_id ??
    null;
  const clean = candidate != null ? String(candidate).trim() : '';
  return clean ? clean : null;
}

function extractDeniedTokens(
  staff: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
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

export function isFullAccessRole(
  userOrRole: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
): boolean {
  if (typeof userOrRole === 'object' && userOrRole !== null && !isStaffRecordActive(userOrRole)) {
    return false;
  }
  return normalizeUserRole(userOrRole) === 'owner';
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
  | 'canWriteOffStock'
  | 'canRefundReceipt'
  | 'canManageShifts'
  | 'canManageSettings'
  | 'canEditPrintTemplates'
  | 'canManageStaff'
  | 'canReceiveStock'
  | 'canTransferStock'
  | 'canPerformCashOut'
  | 'canManageClients'
  | 'canEditClientDiscount'
  | 'canInstallRepairParts';

export interface PermissionRule {
  allowedRoles: readonly StaffRole[];
  deniedByTokens: readonly string[];
  label: string;
}

export const PERMISSIONS: Record<PermissionKey, PermissionRule> = {
  canViewAnalytics: {
    allowedRoles: ['owner', 'manager'],
    deniedByTokens: ['reports', 'view:reports', 'analytics', 'view:analytics'],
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
  canWriteOffStock: {
    allowedRoles: ['owner', 'manager', 'storekeeper'],
    deniedByTokens: ['stock', 'docPost', 'writeoff', 'cost'],
    label: 'Списание товаров и брака со склада',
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
    deniedByTokens: ['shift', 'reports', 'view:reports', 'allPoints'],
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
  canManageClients: {
    allowedRoles: ['owner', 'manager', 'seller', 'master'],
    deniedByTokens: ['clientWrite', 'clients'],
    label: 'Создание и редактирование карточек клиентов',
  },
  canEditClientDiscount: {
    allowedRoles: ['owner', 'manager', 'seller', 'master'],
    deniedByTokens: ['clientWrite', 'clients', 'price'],
    label: 'Изменение персональной скидки клиента',
  },
  canInstallRepairParts: {
    allowedRoles: ['owner', 'manager', 'master'],
    deniedByTokens: ['repair'],
    label: 'Списание запчастей со склада сервисного центра в ремонт',
  },
};

export interface EvaluatedPermissions extends Record<PermissionKey, boolean> {
  role: StaffRole | null;
  roleLabel: string;
  isLoading: boolean;
  isAuthenticated: boolean;
  isOwner: boolean;
  isOwnerOrAdmin: boolean;
  isAdmin: boolean;
  isSeller: boolean;
  isMaster: boolean;
  isBoundToAssignedPoint: boolean;
  canSwitchStore: boolean;
  canRefundSpecificReceipt: (hasTradeIn?: boolean) => boolean;
  canAccessSection: (section: AppSectionKey) => boolean;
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
  'telegram-bot': ['owner'],
  'tradein-bot': ['owner'],
  analytics: ['owner', 'manager'],
  printing: ['owner', 'manager', 'seller', 'master', 'storekeeper'],
  settings: ['owner', 'manager'],
  help: ['owner', 'manager', 'seller', 'master', 'storekeeper'],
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
  'telegram-bot': ['view:telegram-bot'],
  'tradein-bot': ['view:tradein-bot'],
  analytics: ['reports', 'view:reports', 'analytics', 'view:analytics'],
  printing: ['print', 'view:printing'],
  settings: ['settings', 'view:settings'],
  help: ['view:help'],
};

export function checkPermissionForStaff(
  staff: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
  permission: PermissionKey,
): boolean {
  if (!isStaffRecordActive(staff)) return false;
  const role = normalizeUserRole(staff);
  if (!role) return false;
  if (role === 'owner') return true;

  const rule = PERMISSIONS[permission];
  const roleAllowed = resolveRolePermissionWithPolicy(
    role,
    permission,
    rule.allowedRoles.includes(role),
  );
  if (!roleAllowed) return false;

  const denied = extractDeniedTokens(staff);
  if (denied.size === 0) return true;

  if (permission === 'canReceiveStock') {
    if (role === 'seller') return !denied.has('receive');
    return !denied.has('stock');
  }

  return !rule.deniedByTokens.some((token) => denied.has(token));
}

export function checkSectionAccessForStaff(
  staff: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
  section: AppSectionKey,
): boolean {
  if (!isStaffRecordActive(staff)) return false;
  const role = normalizeUserRole(staff);
  if (!role) return false;
  if (role === 'owner') return true;
  if (section === 'telegram-bot' || section === 'tradein-bot') {
    return false;
  }

  if (section === 'price-monitor') {
    const denied = extractDeniedTokens(staff);
    if (denied.has('view:price-monitor')) return false;
    const baseAllowed =
      checkPermissionForStaff(staff, 'canViewCostPrice') ||
      checkPermissionForStaff(staff, 'canViewAnalytics');
    return resolveRoleSectionWithPolicy(role, section, baseAllowed);
  }
  if (section === 'analytics') {
    const denied = extractDeniedTokens(staff);
    if (SECTION_DENIED_TOKENS.analytics.some((token) => denied.has(token))) return false;
    const baseAllowed = checkPermissionForStaff(staff, 'canViewAnalytics');
    return resolveRoleSectionWithPolicy(role, section, baseAllowed);
  }
  if (section === 'settings') {
    const denied = extractDeniedTokens(staff);
    if (SECTION_DENIED_TOKENS.settings.some((token) => denied.has(token))) return false;
    const baseAllowed = checkPermissionForStaff(staff, 'canManageSettings');
    return resolveRoleSectionWithPolicy(role, section, baseAllowed);
  }

  const sectionAllowed = resolveRoleSectionWithPolicy(
    role,
    section,
    SECTION_ROLES[section].includes(role),
  );
  if (!sectionAllowed) return false;

  const denied = extractDeniedTokens(staff);
  if (denied.size === 0) return true;
  return !SECTION_DENIED_TOKENS[section].some((token) => denied.has(token));
}

export function evaluatePermissions(
  staff: RawBackendUserRoleShape | StaffProfile | string | null | undefined,
  isLoading = false,
): EvaluatedPermissions {
  const active = isStaffRecordActive(staff);
  const role = active ? normalizeUserRole(staff) : null;
  const isOwner = role === 'owner';
  const isOwnerOrAdmin = role === 'owner' || role === 'manager';
  const isSeller = role === 'seller';
  const isMaster = role === 'master';
  const assignedPointId = active ? extractAssignedPointId(staff) : null;
  const isBoundToAssignedPoint = (isSeller || isMaster) && Boolean(assignedPointId);

  const flags: Record<PermissionKey, boolean> = {
    canViewAnalytics: checkPermissionForStaff(staff, 'canViewAnalytics'),
    canViewCostPrice: checkPermissionForStaff(staff, 'canViewCostPrice'),
    canManageStock: checkPermissionForStaff(staff, 'canManageStock'),
    canEditStock: checkPermissionForStaff(staff, 'canEditStock'),
    canWriteOffStock: checkPermissionForStaff(staff, 'canWriteOffStock'),
    canReceiveStock: checkPermissionForStaff(staff, 'canReceiveStock'),
    canTransferStock: checkPermissionForStaff(staff, 'canTransferStock'),
    canRefundReceipt: checkPermissionForStaff(staff, 'canRefundReceipt'),
    canManageShifts: checkPermissionForStaff(staff, 'canManageShifts'),
    canPerformCashOut: checkPermissionForStaff(staff, 'canPerformCashOut'),
    canManageSettings: checkPermissionForStaff(staff, 'canManageSettings'),
    canManageStaff: checkPermissionForStaff(staff, 'canManageStaff'),
    canEditPrintTemplates: checkPermissionForStaff(staff, 'canEditPrintTemplates'),
    canManageClients: checkPermissionForStaff(staff, 'canManageClients'),
    canEditClientDiscount: checkPermissionForStaff(staff, 'canEditClientDiscount'),
    canInstallRepairParts: checkPermissionForStaff(staff, 'canInstallRepairParts'),
  };

  return {
    ...flags,
    role,
    roleLabel: role ? CANONICAL_ROLE_LABELS[role] : 'Сотрудник',
    isLoading,
    isAuthenticated: Boolean(role),
    isOwner,
    isOwnerOrAdmin,
    isAdmin: isOwnerOrAdmin,
    isSeller,
    isMaster,
    isBoundToAssignedPoint,
    canSwitchStore: !isBoundToAssignedPoint,
    hasPermission: (permission: PermissionKey) => flags[permission],
    canAccessSection: (section: AppSectionKey) => checkSectionAccessForStaff(staff, section),
    canRefundSpecificReceipt: (hasTradeIn = false) => {
      if (!flags.canRefundReceipt) return false;
      if (hasTradeIn && !isOwnerOrAdmin) return false;
      return true;
    },
  };
}

interface PermissionsContextValue {
  staff: StaffProfile | null;
  isLoading: boolean;
}

const PermissionsContext = createContext<PermissionsContextValue>({
  staff: null,
  isLoading: false,
});

export interface PermissionsProviderProps {
  staff: StaffProfile | null;
  isLoading?: boolean;
  children: ReactNode;
}

export function PermissionsProvider({
  staff,
  isLoading = false,
  children,
}: PermissionsProviderProps) {
  const ctxValue = useMemo<PermissionsContextValue>(
    () => ({ staff, isLoading }),
    [staff, isLoading],
  );
  return createElement(PermissionsContext.Provider, { value: ctxValue }, children);
}

export function usePermissions(
  staffOverride?: RawBackendUserRoleShape | StaffProfile | null,
): EvaluatedPermissions {
  const ctx = useContext(PermissionsContext);
  const effectiveStaff = staffOverride !== undefined ? staffOverride : ctx.staff;
  const effectiveLoading =
    staffOverride !== undefined ? (staffOverride == null && ctx.isLoading) : ctx.isLoading;

  const policyRev = useSyncExternalStore(
    subscribeRolePolicyChanges,
    getRolePoliciesRevision,
    () => 0,
  );

  return useMemo(
    () => {
      void policyRev;
      return evaluatePermissions(effectiveStaff, effectiveLoading);
    },
    [effectiveStaff, effectiveLoading, policyRev],
  );
}

export interface RequirePermissionProps {
  permission: PermissionKey;
  fallback?: ReactNode;
  loadingFallback?: ReactNode;
  children: ReactNode;
}

export function RequirePermission({
  permission,
  fallback = null,
  loadingFallback = null,
  children,
}: RequirePermissionProps) {
  const perms = usePermissions();
  if (perms.isLoading) {
    return loadingFallback === null ? null : createElement(Fragment, null, loadingFallback);
  }
  if (!perms.hasPermission(permission)) {
    return fallback === null ? null : createElement(Fragment, null, fallback);
  }
  return createElement(Fragment, null, children);
}
