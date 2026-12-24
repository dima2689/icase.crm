import { createContext, createElement, Fragment, useContext, useMemo, type ReactNode } from 'react';
import type { AppSectionKey, StaffProfile, StaffRole } from '../api/types';

/**
 * Нормализует роль из профиля сотрудника / бэкенда к каноническому enum `staff_role` БД:
 * 'owner' | 'manager' | 'seller' | 'master' | 'storekeeper'.
 * Поддерживает защитные алиасы ('admin' -> 'owner', 'cashier' -> 'seller', 'technician' -> 'master').
 * Любое неизвестное значение приводится к наименее привилегированной роли без доступа к себестоимости и настройкам.
 */
export function normalizeStaffRole(rawRole: string | null | undefined): StaffRole | null {
  const normalized = String(rawRole ?? '')
    .trim()
    .toLowerCase();
  switch (normalized) {
    case 'owner':
    case 'admin':
      return 'owner';
    case 'manager':
      return 'manager';
    case 'seller':
    case 'cashier':
      return 'seller';
    case 'master':
    case 'technician':
      return 'master';
    case 'storekeeper':
      return 'storekeeper';
    default:
      return null;
  }
}

export type PermissionKey =
  | 'canViewAnalytics'
  | 'canViewCostPrice'
  | 'canManageStock'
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
  staff: StaffProfile | null | undefined,
  permission: PermissionKey,
): boolean {
  if (!staff || !staff.isActive) return false;
  const role = normalizeStaffRole(staff.role);
  if (!role) return false;

  const rule = PERMISSIONS[permission];
  if (!rule.allowedRoles.includes(role)) return false;

  // Владелец обладает полными правами без индивидуальных ограничений (см. 0072_employee_access.sql)
  if (role === 'owner') return true;

  const denied = new Set(staff.deniedAccess ?? []);
  // Для приёмки у продавца проверяем токен 'receive', у кладовщика/управляющего — 'stock'
  if (permission === 'canReceiveStock') {
    if (role === 'seller') return !denied.has('receive');
    return !denied.has('stock');
  }

  return !rule.deniedByTokens.some((token) => denied.has(token));
}

export function checkSectionAccessForStaff(
  staff: StaffProfile | null | undefined,
  section: AppSectionKey,
): boolean {
  if (!staff || !staff.isActive) return false;
  const role = normalizeStaffRole(staff.role);
  if (!role) return false;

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
  if (role === 'owner') return true;

  const denied = new Set(staff.deniedAccess ?? []);
  return !SECTION_DENIED_TOKENS[section].some((token) => denied.has(token));
}

export function evaluatePermissions(
  staff: StaffProfile | null | undefined,
): EvaluatedPermissions {
  const role = staff?.isActive ? normalizeStaffRole(staff.role) : null;

  const flags: Record<PermissionKey, boolean> = {
    canViewAnalytics: checkPermissionForStaff(staff, 'canViewAnalytics'),
    canViewCostPrice: checkPermissionForStaff(staff, 'canViewCostPrice'),
    canManageStock: checkPermissionForStaff(staff, 'canManageStock'),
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
    hasPermission: (permission: PermissionKey) => flags[permission],
    canAccessSection: (section: AppSectionKey) => checkSectionAccessForStaff(staff, section),
    canRefundSpecificReceipt: (hasTradeIn = false) => {
      if (!flags.canRefundReceipt) return false;
      if (hasTradeIn && role !== 'owner' && role !== 'manager') return false;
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
export function usePermissions(staffOverride?: StaffProfile | null): EvaluatedPermissions {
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
