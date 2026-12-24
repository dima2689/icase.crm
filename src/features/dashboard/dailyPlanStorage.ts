import { pushCloudUiSetting } from '../settings/cloudConfigSync';
import { useCallback, useEffect, useState } from 'react';

export const DAILY_PLAN_STORAGE_KEY = 'crm_daily_plan_v1';
export const DAILY_PLAN_UPDATED_EVENT = 'icase-daily-plan-updated';

export const DEFAULT_DAILY_REVENUE_PLAN_RUB = 150_000;

export interface DailyRevenuePlanStateV1 {
  defaultPlanRub: number;
  byLocation: Record<string, number>;
  updatedAt: string;
}

export function normalizeDailyRevenuePlan(raw: unknown): DailyRevenuePlanStateV1 {
  const base: DailyRevenuePlanStateV1 = {
    defaultPlanRub: DEFAULT_DAILY_REVENUE_PLAN_RUB,
    byLocation: {},
    updatedAt: new Date().toISOString(),
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) {
      return { ...base, defaultPlanRub: Math.round(num) };
    }
    return base;
  }

  const obj = raw as Partial<DailyRevenuePlanStateV1>;
  const defNum = Number(obj.defaultPlanRub);
  const defaultPlanRub =
    Number.isFinite(defNum) && defNum > 0 ? Math.round(defNum) : DEFAULT_DAILY_REVENUE_PLAN_RUB;

  const byLocation: Record<string, number> = {};
  if (obj.byLocation && typeof obj.byLocation === 'object' && !Array.isArray(obj.byLocation)) {
    for (const [locId, val] of Object.entries(obj.byLocation)) {
      const n = Number(val);
      if (locId && Number.isFinite(n) && n > 0) {
        byLocation[locId] = Math.round(n);
      }
    }
  }

  return {
    defaultPlanRub,
    byLocation,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : new Date().toISOString(),
  };
}

export function loadDailyRevenuePlan(): DailyRevenuePlanStateV1 {
  if (typeof window === 'undefined') {
    return normalizeDailyRevenuePlan(null);
  }
  try {
    const raw = window.localStorage.getItem(DAILY_PLAN_STORAGE_KEY);
    if (!raw) return normalizeDailyRevenuePlan(null);
    return normalizeDailyRevenuePlan(JSON.parse(raw));
  } catch {
    return normalizeDailyRevenuePlan(null);
  }
}

export function saveDailyRevenuePlan(state: DailyRevenuePlanStateV1): DailyRevenuePlanStateV1 {
  const normalized = normalizeDailyRevenuePlan({
    ...state,
    updatedAt: new Date().toISOString(),
  });
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DAILY_PLAN_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(new CustomEvent(DAILY_PLAN_UPDATED_EVENT));
      pushCloudUiSetting('daily_plan', normalized);
    } catch {
      // ignore storage errors
    }
  }
  return normalized;
}

export function setDailyRevenuePlanForLocation(
  amountRub: number,
  locationId?: string | null,
): DailyRevenuePlanStateV1 {
  const safeAmount = Math.max(1_000, Math.round(Number(amountRub) || DEFAULT_DAILY_REVENUE_PLAN_RUB));
  const current = loadDailyRevenuePlan();
  if (locationId) {
    return saveDailyRevenuePlan({
      ...current,
      defaultPlanRub: safeAmount,
      byLocation: {
        ...current.byLocation,
        [locationId]: safeAmount,
      },
    });
  }
  return saveDailyRevenuePlan({
    ...current,
    defaultPlanRub: safeAmount,
  });
}

export function useDailyRevenuePlan(locationId?: string | null): {
  planState: DailyRevenuePlanStateV1;
  planAmountRub: number;
  updatePlan: (amountRub: number) => void;
} {
  const [planState, setPlanState] = useState<DailyRevenuePlanStateV1>(() => loadDailyRevenuePlan());

  useEffect(() => {
    const sync = () => setPlanState(loadDailyRevenuePlan());
    window.addEventListener(DAILY_PLAN_UPDATED_EVENT, sync);
    window.addEventListener('storage', sync);
    window.addEventListener('crm-config-backup-applied', sync);
    return () => {
      window.removeEventListener(DAILY_PLAN_UPDATED_EVENT, sync);
      window.removeEventListener('storage', sync);
      window.removeEventListener('crm-config-backup-applied', sync);
    };
  }, []);

  const planAmountRub =
    (locationId && planState.byLocation[locationId]) || planState.defaultPlanRub;

  const updatePlan = useCallback(
    (amountRub: number) => {
      const next = setDailyRevenuePlanForLocation(amountRub, locationId);
      setPlanState(next);
    },
    [locationId],
  );

  return {
    planState,
    planAmountRub,
    updatePlan,
  };
}
