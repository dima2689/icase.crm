import { pushCloudUiSetting } from '../cloudConfigSync';
import { fromKopeks, toKopeks } from '../../utils/format';

export const PAYROLL_STORAGE_KEY = 'crm_payroll_rules_v1';
export const PAYROLL_UPDATED_EVENT = 'crm-payroll-rules-updated';

export type PayrollCategoryKey =
  | 'new_devices'
  | 'used_devices'
  | 'accessories'
  | 'services'
  | 'repairs';

export const PAYROLL_CATEGORY_ORDER: readonly PayrollCategoryKey[] = [
  'new_devices',
  'used_devices',
  'accessories',
  'services',
  'repairs',
] as const;

export type CommissionMode = 'percent_revenue' | 'percent_margin' | 'fixed_per_unit';

export const COMMISSION_MODE_LABELS: Record<CommissionMode, string> = {
  percent_revenue: '% от выручки',
  percent_margin: '% от маржи',
  fixed_per_unit: 'Фикс ₽ за шт.',
};

export interface CategoryRule {
  category: PayrollCategoryKey;
  label: string;
  shortLabel: string;
  description: string;
  mode: CommissionMode;
  /** Процент (0..100) для percent_*, либо сумма в рублях за 1 шт. для fixed_per_unit */
  value: number;
}

export interface StaffPayrollOverride {
  /** Индивидуальная ставка за выход/смену (₽). Если null — используется общая ставка shiftFixRate */
  customShiftFixRate: number | null;
  /** Индивидуальный коэффициент комиссий (%, 100 = стандартные ставки, 120 = +20% старшему продавцу, 80 = стажёр, 0 = без %) */
  commissionMultiplierPct: number;
  /** Исключить конкретного сотрудника из ведомости ФОТ */
  excludedFromPayroll: boolean;
}

export interface PayrollRulesConfig {
  /** Фиксированная ставка за выход / открытую смену (₽) */
  shiftFixRate: number;
  /** Вычитать ли возвраты из продаж и комиссий продавца */
  deductRefunds: boolean;
  /** Учитывать ли сотрудников с ролью Владелец (owner) в общем фонде оплаты труда (ФОТ) */
  includeOwnerInPayroll: boolean;
  /** Месячный план выручки точки для автопремии (₽, 0 = отключено; масштабируется по дням периода) */
  monthlyPlanTargetRub: number;
  /** Премия каждому активному сотруднику ведомости при выполнении плана точки за период (₽) */
  planCompletionBonusRub: number;
  /** Индивидуальные условия по сотрудникам (ключ — staffId) */
  staffOverrides: Record<string, StaffPayrollOverride>;
  /** Правила расчёта комиссии по 5 категориям */
  categories: Record<PayrollCategoryKey, CategoryRule>;
}

export interface SellerPeriodAdjustment {
  sellerId: string;
  periodKey: string;
  bonus: number;
  penalty: number;
  comment: string;
  updatedAt: string;
}

export interface StoredPayrollStateV1 {
  version: 1;
  rules: PayrollRulesConfig;
  /** Ключ: `${periodKey}::${sellerId}` */
  adjustments: Record<string, SellerPeriodAdjustment>;
}

export function createDefaultPayrollRules(): PayrollRulesConfig {
  return {
    shiftFixRate: 2000,
    deductRefunds: true,
    includeOwnerInPayroll: true,
    monthlyPlanTargetRub: 0,
    planCompletionBonusRub: 0,
    staffOverrides: {},
    categories: {
      new_devices: {
        category: 'new_devices',
        label: 'Новые смартфоны / техника',
        shortLabel: 'Смартфоны / Техника',
        description: 'Новые смартфоны, планшеты, ноутбуки, часы, акустика и техника Dyson',
        mode: 'fixed_per_unit',
        value: 500,
      },
      used_devices: {
        category: 'used_devices',
        label: 'Б/У устройства',
        shortLabel: 'Б/У',
        description: 'Проверенные устройства с пробегом и техника по программе Trade-In',
        mode: 'percent_revenue',
        value: 5,
      },
      accessories: {
        category: 'accessories',
        label: 'Аксессуары',
        shortLabel: 'Аксессуары',
        description: 'Чехлы, защитные стёкла, кабели, блоки питания, ремешки, PowerBank',
        mode: 'percent_revenue',
        value: 15,
      },
      services: {
        category: 'services',
        label: 'Услуги',
        shortLabel: 'Услуги',
        description: 'Поклейка стекла/плёнки, перенос данных, настройка и активация устройств',
        mode: 'percent_revenue',
        value: 25,
      },
      repairs: {
        category: 'repairs',
        label: 'Ремонты',
        shortLabel: 'Ремонты',
        description: 'Закрытые заказы сервисного центра и ремонтные работы',
        mode: 'percent_revenue',
        value: 10,
      },
    },
  };
}

function isValidCommissionMode(mode: unknown): mode is CommissionMode {
  return (
    mode === 'percent_revenue' ||
    mode === 'percent_margin' ||
    mode === 'fixed_per_unit'
  );
}

function clampRuleValue(mode: CommissionMode, raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  if (mode === 'fixed_per_unit') {
    return Math.min(1_000_000, fromKopeks(toKopeks(num)));
  }
  return Math.min(100, Math.round(num * 100) / 100);
}

function sanitizeStaffOverrides(raw: unknown): Record<string, StaffPayrollOverride> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, StaffPayrollOverride> = {};
  for (const [staffId, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanId = staffId.trim();
    if (!cleanId || !val || typeof val !== 'object') continue;
    const v = val as Record<string, unknown>;
    let customShiftFixRate: number | null = null;
    if (v.customShiftFixRate !== null && v.customShiftFixRate !== undefined && v.customShiftFixRate !== '') {
      const n = Number(v.customShiftFixRate);
      if (Number.isFinite(n) && n >= 0) {
        customShiftFixRate = Math.min(500_000, fromKopeks(toKopeks(n)));
      }
    }
    const rawMult = Number(v.commissionMultiplierPct);
    const commissionMultiplierPct =
      Number.isFinite(rawMult) && rawMult >= 0
        ? Math.min(500, Math.round(rawMult * 10) / 10)
        : 100;
    const excludedFromPayroll = Boolean(v.excludedFromPayroll);

    if (
      customShiftFixRate !== null ||
      commissionMultiplierPct !== 100 ||
      excludedFromPayroll
    ) {
      out[cleanId] = {
        customShiftFixRate,
        commissionMultiplierPct,
        excludedFromPayroll,
      };
    }
  }
  return out;
}

export function sanitizePayrollRules(raw: unknown): PayrollRulesConfig {
  const defaults = createDefaultPayrollRules();
  if (!raw || typeof raw !== 'object') return defaults;

  const obj = raw as Record<string, unknown>;
  const rawShiftFix = Number(obj.shiftFixRate);
  const shiftFixRate =
    Number.isFinite(rawShiftFix) && rawShiftFix >= 0
      ? Math.min(500_000, fromKopeks(toKopeks(rawShiftFix)))
      : defaults.shiftFixRate;

  const deductRefunds =
    typeof obj.deductRefunds === 'boolean' ? obj.deductRefunds : defaults.deductRefunds;

  const includeOwnerInPayroll =
    typeof obj.includeOwnerInPayroll === 'boolean'
      ? obj.includeOwnerInPayroll
      : defaults.includeOwnerInPayroll;

  const rawPlanTarget = Number(obj.monthlyPlanTargetRub);
  const monthlyPlanTargetRub =
    Number.isFinite(rawPlanTarget) && rawPlanTarget >= 0
      ? Math.min(500_000_000, fromKopeks(toKopeks(rawPlanTarget)))
      : defaults.monthlyPlanTargetRub;

  const rawPlanBonus = Number(obj.planCompletionBonusRub);
  const planCompletionBonusRub =
    Number.isFinite(rawPlanBonus) && rawPlanBonus >= 0
      ? Math.min(5_000_000, fromKopeks(toKopeks(rawPlanBonus)))
      : defaults.planCompletionBonusRub;

  const staffOverrides = sanitizeStaffOverrides(obj.staffOverrides);

  const rawCategories =
    obj.categories && typeof obj.categories === 'object'
      ? (obj.categories as Record<string, unknown>)
      : {};

  const categories = { ...defaults.categories };

  for (const key of PAYROLL_CATEGORY_ORDER) {
    const defRule = defaults.categories[key];
    const candidate = rawCategories[key];
    if (candidate && typeof candidate === 'object') {
      const cObj = candidate as Record<string, unknown>;
      const mode = isValidCommissionMode(cObj.mode) ? cObj.mode : defRule.mode;
      const value = clampRuleValue(mode, cObj.value, defRule.value);
      categories[key] = {
        ...defRule,
        mode,
        value,
      };
    }
  }

  return {
    shiftFixRate,
    deductRefunds,
    includeOwnerInPayroll,
    monthlyPlanTargetRub,
    planCompletionBonusRub,
    staffOverrides,
    categories,
  };
}

export function buildAdjustmentStorageKey(periodKey: string, sellerId: string): string {
  return `${periodKey.trim()}::${sellerId.trim()}`;
}

function sanitizeAdjustmentsMap(raw: unknown): Record<string, SellerPeriodAdjustment> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, SellerPeriodAdjustment> = {};

  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const item = v as Record<string, unknown>;
    const sellerId = String(item.sellerId ?? '').trim();
    const periodKey = String(item.periodKey ?? '').trim();
    if (!sellerId || !periodKey) continue;

    const rawBonus = Number(item.bonus ?? 0);
    const rawPenalty = Number(item.penalty ?? 0);
    const bonus =
      Number.isFinite(rawBonus) && rawBonus >= 0
        ? Math.min(10_000_000, fromKopeks(toKopeks(rawBonus)))
        : 0;
    const penalty =
      Number.isFinite(rawPenalty) && rawPenalty >= 0
        ? Math.min(10_000_000, fromKopeks(toKopeks(rawPenalty)))
        : 0;
    const comment = String(item.comment ?? '').trim().slice(0, 240);
    const updatedAt = String(item.updatedAt ?? new Date().toISOString());

    const canonicalKey = buildAdjustmentStorageKey(periodKey, sellerId);
    result[canonicalKey || k] = {
      sellerId,
      periodKey,
      bonus,
      penalty,
      comment,
      updatedAt,
    };
  }

  return result;
}

export function loadStoredPayrollState(): StoredPayrollStateV1 {
  const fallback: StoredPayrollStateV1 = {
    version: 1,
    rules: createDefaultPayrollRules(),
    adjustments: {},
  };

  if (typeof window === 'undefined') return fallback;

  try {
    const rawText = window.localStorage.getItem(PAYROLL_STORAGE_KEY);
    if (!rawText) return fallback;
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return fallback;

    const rulesSource = 'rules' in parsed ? parsed.rules : parsed;
    return {
      version: 1,
      rules: sanitizePayrollRules(rulesSource),
      adjustments: sanitizeAdjustmentsMap(parsed.adjustments),
    };
  } catch {
    return fallback;
  }
}

export function saveStoredPayrollState(state: StoredPayrollStateV1): void {
  if (typeof window === 'undefined') return;
  try {
    const clean: StoredPayrollStateV1 = {
      version: 1,
      rules: sanitizePayrollRules(state.rules),
      adjustments: sanitizeAdjustmentsMap(state.adjustments),
    };
    window.localStorage.setItem(PAYROLL_STORAGE_KEY, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent(PAYROLL_UPDATED_EVENT));
    pushCloudUiSetting('payroll_rules', clean);
  } catch {
    // Игнорируем ошибки переполнения или приватного режима браузера
  }
}

export function getPeriodAdjustmentsMap(
  allAdjustments: Record<string, SellerPeriodAdjustment>,
  periodKey: string,
): Record<string, SellerPeriodAdjustment> {
  const bySeller: Record<string, SellerPeriodAdjustment> = {};
  for (const adj of Object.values(allAdjustments)) {
    if (adj.periodKey === periodKey) {
      bySeller[adj.sellerId] = adj;
    }
  }
  return bySeller;
}

export function upsertPeriodAdjustment(
  state: StoredPayrollStateV1,
  input: {
    sellerId: string;
    periodKey: string;
    bonus: number;
    penalty: number;
    comment: string;
  },
): StoredPayrollStateV1 {
  const key = buildAdjustmentStorageKey(input.periodKey, input.sellerId);
  const bonus = Math.max(0, fromKopeks(toKopeks(input.bonus)));
  const penalty = Math.max(0, fromKopeks(toKopeks(input.penalty)));
  const comment = input.comment.trim().slice(0, 240);

  const nextAdjustments = { ...state.adjustments };
  if (bonus === 0 && penalty === 0 && !comment) {
    delete nextAdjustments[key];
  } else {
    nextAdjustments[key] = {
      sellerId: input.sellerId,
      periodKey: input.periodKey,
      bonus,
      penalty,
      comment,
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    ...state,
    adjustments: nextAdjustments,
  };
}

export function formatCategoryRuleBadge(rule: CategoryRule): string {
  if (rule.mode === 'fixed_per_unit') {
    return `${rule.value.toLocaleString('ru-RU')} ₽ / шт.`;
  }
  if (rule.mode === 'percent_margin') {
    return `${rule.value}% от маржи`;
  }
  return `${rule.value}% от выручки`;
}

/**
 * Рассчитывает комиссию в копейках по правилу категории для заданного количества, выручки и себестоимости.
 */
export function computeRuleCommissionKopeks(params: {
  rule: CategoryRule;
  qty: number;
  revenueKopeks: number;
  costKopeks: number | null;
  multiplierPct?: number;
}): number {
  const { rule, qty, revenueKopeks, costKopeks, multiplierPct = 100 } = params;
  if (qty <= 0 && revenueKopeks <= 0) return 0;

  let baseK = 0;
  if (rule.mode === 'fixed_per_unit') {
    baseK = Math.max(0, Math.round(toKopeks(rule.value) * Math.max(0, qty)));
  } else if (rule.mode === 'percent_margin') {
    const resolvedCostK = costKopeks != null ? Math.max(0, costKopeks) : 0;
    const marginK = Math.max(0, revenueKopeks - resolvedCostK);
    baseK = Math.max(0, Math.round((marginK * rule.value) / 100));
  } else {
    baseK = Math.max(0, Math.round((Math.max(0, revenueKopeks) * rule.value) / 100));
  }

  if (multiplierPct === 100) return baseK;
  return Math.max(0, Math.round((baseK * Math.max(0, multiplierPct)) / 100));
}
