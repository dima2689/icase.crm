import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import type { AppSectionKey, StaffRole } from '../../api/types';
import { createStorageSlot } from '../storage/createStorageSlot';

export const ROLE_POLICIES_STORAGE_KEY = 'crm_role_policies_v1';
export const ROLE_POLICIES_UPDATED_EVENT = 'crm-role-policies-updated';

export type EditablePolicyRole = Exclude<StaffRole, 'owner'>;

export const EDITABLE_POLICY_ROLES: readonly EditablePolicyRole[] = [
  'manager',
  'storekeeper',
  'seller',
  'master',
] as const;

export interface RolePolicyOverridesV1 {
  permissions: Partial<Record<EditablePolicyRole, Record<string, boolean>>>;
  sections: Partial<Record<EditablePolicyRole, Record<string, boolean>>>;
}

const RoleBoolMapSchema = z.record(z.string(), z.boolean());

const RolePolicyOverridesSchema: z.ZodType<RolePolicyOverridesV1, z.ZodTypeDef, unknown> =
  z.object({
    permissions: z
      .object({
        manager: RoleBoolMapSchema.optional(),
        storekeeper: RoleBoolMapSchema.optional(),
        seller: RoleBoolMapSchema.optional(),
        master: RoleBoolMapSchema.optional(),
      })
      .default({}),
    sections: z
      .object({
        manager: RoleBoolMapSchema.optional(),
        storekeeper: RoleBoolMapSchema.optional(),
        seller: RoleBoolMapSchema.optional(),
        master: RoleBoolMapSchema.optional(),
      })
      .default({}),
  });

function cleanRoleMap(
  raw: unknown,
): Partial<Record<EditablePolicyRole, Record<string, boolean>>> {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const out: Partial<Record<EditablePolicyRole, Record<string, boolean>>> = {};
  for (const role of EDITABLE_POLICY_ROLES) {
    const bucket = src[role];
    if (!bucket || typeof bucket !== 'object') continue;
    const cleanBucket: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(bucket as Record<string, unknown>)) {
      if (typeof v === 'boolean') {
        cleanBucket[k] = v;
      }
    }
    if (Object.keys(cleanBucket).length > 0) {
      out[role] = cleanBucket;
    }
  }
  return out;
}

export function normalizeRolePolicyOverrides(raw: unknown): RolePolicyOverridesV1 {
  if (!raw || typeof raw !== 'object') {
    return { permissions: {}, sections: {} };
  }
  const obj = raw as Record<string, unknown>;
  return {
    permissions: cleanRoleMap(obj.permissions),
    sections: cleanRoleMap(obj.sections),
  };
}

const rolePoliciesSlot = createStorageSlot<RolePolicyOverridesV1>({
  key: ROLE_POLICIES_STORAGE_KEY,
  version: 1,
  schema: RolePolicyOverridesSchema,
  fallback: () => ({ permissions: {}, sections: {} }),
  migrate: (old) => normalizeRolePolicyOverrides(old),
});

let revisionCounter = 0;

function notifyRolePoliciesUpdated(): void {
  revisionCounter += 1;
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(ROLE_POLICIES_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function getRolePoliciesRevision(): number {
  return revisionCounter;
}

export function loadRolePolicyOverrides(): RolePolicyOverridesV1 {
  return normalizeRolePolicyOverrides(rolePoliciesSlot.read());
}

export function saveRolePolicyOverrides(next: RolePolicyOverridesV1): RolePolicyOverridesV1 {
  const normalized = normalizeRolePolicyOverrides(next);
  rolePoliciesSlot.write(normalized);
  notifyRolePoliciesUpdated();
  return normalized;
}

export function resetRolePolicyOverrides(): RolePolicyOverridesV1 {
  return saveRolePolicyOverrides({ permissions: {}, sections: {} });
}

export function hasCustomRolePolicyOverrides(state?: RolePolicyOverridesV1): boolean {
  const s = state ?? loadRolePolicyOverrides();
  return (
    Object.keys(s.permissions).length > 0 || Object.keys(s.sections).length > 0
  );
}

/**
 * Возвращает эффективное разрешение роли с жёсткой защитой:
 * `owner` ВСЕГДА имеет полный доступ (`true`), независимо от любых переопределений.
 */
export function resolveRolePermissionWithPolicy(
  role: StaffRole,
  permissionKey: string,
  defaultAllowed: boolean,
): boolean {
  if (role === 'owner') return true;
  const overrides = loadRolePolicyOverrides();
  const explicit = overrides.permissions[role]?.[permissionKey];
  return typeof explicit === 'boolean' ? explicit : defaultAllowed;
}

export function resolveRoleSectionWithPolicy(
  role: StaffRole,
  sectionKey: AppSectionKey,
  defaultAllowed: boolean,
): boolean {
  if (role === 'owner') return true;
  if (sectionKey === 'telegram-bot' || sectionKey === 'tradein-bot') {
    return false;
  }
  const overrides = loadRolePolicyOverrides();
  const explicit = overrides.sections[role]?.[sectionKey];
  return typeof explicit === 'boolean' ? explicit : defaultAllowed;
}

export function setRolePermissionPolicy(
  role: EditablePolicyRole,
  permissionKey: string,
  allowed: boolean,
): RolePolicyOverridesV1 {
  const current = loadRolePolicyOverrides();
  const roleBucket = { ...(current.permissions[role] ?? {}), [permissionKey]: allowed };
  return saveRolePolicyOverrides({
    ...current,
    permissions: {
      ...current.permissions,
      [role]: roleBucket,
    },
  });
}

export function setRoleSectionPolicy(
  role: EditablePolicyRole,
  sectionKey: AppSectionKey,
  allowed: boolean,
): RolePolicyOverridesV1 {
  if (sectionKey === 'telegram-bot' || sectionKey === 'tradein-bot') {
    return loadRolePolicyOverrides();
  }
  const current = loadRolePolicyOverrides();
  const roleBucket = { ...(current.sections[role] ?? {}), [sectionKey]: allowed };
  return saveRolePolicyOverrides({
    ...current,
    sections: {
      ...current.sections,
      [role]: roleBucket,
    },
  });
}

export function subscribeRolePolicyChanges(onChange: () => void): () => void {
  const unsubSlot = rolePoliciesSlot.subscribe(() => {
    revisionCounter += 1;
    onChange();
  });
  if (typeof window === 'undefined') return unsubSlot;
  window.addEventListener(ROLE_POLICIES_UPDATED_EVENT, onChange);
  return () => {
    unsubSlot();
    window.removeEventListener(ROLE_POLICIES_UPDATED_EVENT, onChange);
  };
}

export function useRolePolicyOverrides() {
  const [policies, setPolicies] = useState<RolePolicyOverridesV1>(() =>
    loadRolePolicyOverrides(),
  );

  const refresh = useCallback(() => {
    setPolicies(loadRolePolicyOverrides());
  }, []);

  useEffect(() => subscribeRolePolicyChanges(refresh), [refresh]);

  return {
    policies,
    hasOverrides: hasCustomRolePolicyOverrides(policies),
    setPermission: setRolePermissionPolicy,
    setSection: setRoleSectionPolicy,
    resetAll: resetRolePolicyOverrides,
    refresh,
  };
}
