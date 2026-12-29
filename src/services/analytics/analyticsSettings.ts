import { pushCloudUiSetting } from '../cloudConfigSync';
import { fromKopeks, toKopeks } from '../../utils/format';

export const ANALYTICS_SETTINGS_STORAGE_KEY = 'crm_analytics_settings_v1';
export const ANALYTICS_SETTINGS_UPDATED_EVENT = 'crm-analytics-settings-updated';

/**
 * Режим расчёта валовой маржи для товаров с нулевой себестоимостью в чеке (`sale_items.cost <= 0`):
 * - `auto_fallback`: автоматически подхватывать закупку из серийного экземпляра (`units.cost`) или карточки товара (`products.cost`); если и там 0 ₽ — считать как 0 ₽ и подсвечивать позицию в аудите.
 * - `strict_exclude`: подхватывать закупку со склада, а позиции, где закупка всё равно не задана (0 ₽), исключать из маржи (прибыль по такой строке = 0 ₽ вместо 100%).
 * - `as_is_zero`: брать строго значение из чека без автоподхвата (0 ₽ закупки = 100% маржи).
 */
export type ZeroCostMode = 'auto_fallback' | 'strict_exclude' | 'as_is_zero';

export const ZERO_COST_MODE_LABELS: Record<ZeroCostMode, string> = {
  auto_fallback: 'Автоподхват со склада (рекомендуется)',
  strict_exclude: 'Автоподхват + не начислять маржу без закупки',
  as_is_zero: 'Как в чеке (0 ₽ закупки = 100% маржи)',
};

export interface AnalyticsFixedExpenseItem {
  id: string;
  name: string;
  monthlyAmountRub: number;
  enabled: boolean;
}

export interface AnalyticsWidgetsVisibility {
  showPnlBlock: boolean;
  showDynamicsChart: boolean;
  showCategoriesAndPayments: boolean;
  showTopProductsAbc: boolean;
  showSellersAndDeadStock: boolean;
  showZeroCostAlert: boolean;
}

export interface AnalyticsSettingsConfig {
  version: 1;
  /** Месячный план чистой выручки (₽). Для произвольных/коротких периодов масштабируется пропорционально числу дней. 0 = план скрыт. */
  monthlyRevenueTargetRub: number;
  /** Целевая рентабельность валовой маржи (%) для индикации KPI */
  targetMarginPct: number;
  /** Порог предупреждения о залежавшемся товаре (дней на складе, по умолчанию 30) */
  deadStockWarnDays: number;
  /** Порог критического неликвида (дней на складе, по умолчанию 60) */
  deadStockCritDays: number;
  /** Комиссия банковского эквайринга по картам (%) для расчёта чистой прибыли (P&L) */
  cardAcquiringPct: number;
  /** Комиссия СБП / QR (%) для расчёта чистой прибыли (P&L) */
  sbpAcquiringPct: number;
  /** Учитывать ли начисленный ФОТ сотрудников в блоке чистой прибыли P&L */
  includePayrollInPnl: boolean;
  /** Учитывать ли кассовые расходы (`cash_ops` type='cashout') в блоке P&L */
  includeCashoutInPnl: boolean;
  /** Постоянные ежемесячные расходы (аренда, реклама, связь, патент) для P&L */
  fixedMonthlyExpenses: AnalyticsFixedExpenseItem[];
  /** Режим обработки позиций с нулевой себестоимостью */
  zeroCostMode: ZeroCostMode;
  /** Показывать ли сравнение с предыдущим аналогичным периодом (Δ%) */
  compareWithPrevPeriod: boolean;
  /** Гибкое включение/скрытие аналитических блоков на дашборде */
  widgets: AnalyticsWidgetsVisibility;
}

export function createDefaultAnalyticsSettings(): AnalyticsSettingsConfig {
  return {
    version: 1,
    monthlyRevenueTargetRub: 1_500_000,
    targetMarginPct: 20,
    deadStockWarnDays: 30,
    deadStockCritDays: 60,
    cardAcquiringPct: 1.8,
    sbpAcquiringPct: 0.7,
    includePayrollInPnl: true,
    includeCashoutInPnl: true,
    fixedMonthlyExpenses: [],
    zeroCostMode: 'auto_fallback',
    compareWithPrevPeriod: true,
    widgets: {
      showPnlBlock: true,
      showDynamicsChart: true,
      showCategoriesAndPayments: true,
      showTopProductsAbc: true,
      showSellersAndDeadStock: true,
      showZeroCostAlert: true,
    },
  };
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isValidZeroCostMode(val: unknown): val is ZeroCostMode {
  return val === 'auto_fallback' || val === 'strict_exclude' || val === 'as_is_zero';
}

export function sanitizeAnalyticsSettings(raw: unknown): AnalyticsSettingsConfig {
  const defaults = createDefaultAnalyticsSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const obj = raw as Record<string, unknown>;

  const monthlyRevenueTargetRub = fromKopeks(
    toKopeks(clampNumber(obj.monthlyRevenueTargetRub, 0, 500_000_000, defaults.monthlyRevenueTargetRub)),
  );
  const targetMarginPct =
    Math.round(clampNumber(obj.targetMarginPct, 0, 100, defaults.targetMarginPct) * 10) / 10;

  const deadStockWarnDays = Math.round(
    clampNumber(obj.deadStockWarnDays, 3, 365, defaults.deadStockWarnDays),
  );
  const rawCrit = Math.round(
    clampNumber(obj.deadStockCritDays, 7, 730, defaults.deadStockCritDays),
  );
  const deadStockCritDays = Math.max(deadStockWarnDays + 1, rawCrit);

  const cardAcquiringPct =
    Math.round(clampNumber(obj.cardAcquiringPct, 0, 30, defaults.cardAcquiringPct) * 100) / 100;
  const sbpAcquiringPct =
    Math.round(clampNumber(obj.sbpAcquiringPct, 0, 30, defaults.sbpAcquiringPct) * 100) / 100;

  const includePayrollInPnl =
    typeof obj.includePayrollInPnl === 'boolean'
      ? obj.includePayrollInPnl
      : defaults.includePayrollInPnl;
  const includeCashoutInPnl =
    typeof obj.includeCashoutInPnl === 'boolean'
      ? obj.includeCashoutInPnl
      : defaults.includeCashoutInPnl;

  const fixedMonthlyExpenses: AnalyticsFixedExpenseItem[] = [];
  if (Array.isArray(obj.fixedMonthlyExpenses)) {
    for (const entry of obj.fixedMonthlyExpenses.slice(0, 30)) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const name = String(e.name ?? '').trim().slice(0, 80);
      if (!name) continue;
      const monthlyAmountRub = fromKopeks(
        toKopeks(clampNumber(e.monthlyAmountRub, 0, 50_000_000, 0)),
      );
      const id = String(e.id ?? '').trim() || `exp-${fixedMonthlyExpenses.length + 1}`;
      fixedMonthlyExpenses.push({
        id,
        name,
        monthlyAmountRub,
        enabled: typeof e.enabled === 'boolean' ? e.enabled : true,
      });
    }
  }

  const zeroCostMode = isValidZeroCostMode(obj.zeroCostMode)
    ? obj.zeroCostMode
    : defaults.zeroCostMode;

  const compareWithPrevPeriod =
    typeof obj.compareWithPrevPeriod === 'boolean'
      ? obj.compareWithPrevPeriod
      : defaults.compareWithPrevPeriod;

  const rawWidgets =
    obj.widgets && typeof obj.widgets === 'object'
      ? (obj.widgets as Record<string, unknown>)
      : {};

  const widgets: AnalyticsWidgetsVisibility = {
    showPnlBlock:
      typeof rawWidgets.showPnlBlock === 'boolean'
        ? rawWidgets.showPnlBlock
        : defaults.widgets.showPnlBlock,
    showDynamicsChart:
      typeof rawWidgets.showDynamicsChart === 'boolean'
        ? rawWidgets.showDynamicsChart
        : defaults.widgets.showDynamicsChart,
    showCategoriesAndPayments:
      typeof rawWidgets.showCategoriesAndPayments === 'boolean'
        ? rawWidgets.showCategoriesAndPayments
        : defaults.widgets.showCategoriesAndPayments,
    showTopProductsAbc:
      typeof rawWidgets.showTopProductsAbc === 'boolean'
        ? rawWidgets.showTopProductsAbc
        : defaults.widgets.showTopProductsAbc,
    showSellersAndDeadStock:
      typeof rawWidgets.showSellersAndDeadStock === 'boolean'
        ? rawWidgets.showSellersAndDeadStock
        : defaults.widgets.showSellersAndDeadStock,
    showZeroCostAlert:
      typeof rawWidgets.showZeroCostAlert === 'boolean'
        ? rawWidgets.showZeroCostAlert
        : defaults.widgets.showZeroCostAlert,
  };

  return {
    version: 1,
    monthlyRevenueTargetRub,
    targetMarginPct,
    deadStockWarnDays,
    deadStockCritDays,
    cardAcquiringPct,
    sbpAcquiringPct,
    includePayrollInPnl,
    includeCashoutInPnl,
    fixedMonthlyExpenses,
    zeroCostMode,
    compareWithPrevPeriod,
    widgets,
  };
}

export function loadStoredAnalyticsSettings(): AnalyticsSettingsConfig {
  const defaults = createDefaultAnalyticsSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(ANALYTICS_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    return sanitizeAnalyticsSettings(JSON.parse(raw));
  } catch {
    return defaults;
  }
}

export function saveStoredAnalyticsSettings(next: AnalyticsSettingsConfig): AnalyticsSettingsConfig {
  const clean = sanitizeAnalyticsSettings(next);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ANALYTICS_SETTINGS_STORAGE_KEY, JSON.stringify(clean));
      window.dispatchEvent(new CustomEvent(ANALYTICS_SETTINGS_UPDATED_EVENT));
      pushCloudUiSetting('analytics_settings', clean);
    } catch {
      // ignore storage errors
    }
  }
  return clean;
}

/**
 * Русское склонение числительных: pluralizeRu(1, 'смена', 'смены', 'смен') -> 'смена'
 */
export function pluralizeRu(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(count));
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 19) return many;
  const mod10 = abs % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function formatShiftsCountRu(count: number): string {
  return `${count} ${pluralizeRu(count, 'смена', 'смены', 'смен')}`;
}

export function formatReceiptsCountRu(count: number): string {
  return `${count} ${pluralizeRu(count, 'чек', 'чека', 'чеков')}`;
}

export function formatRepairsCountRu(count: number): string {
  return `${count} ${pluralizeRu(count, 'ремонт', 'ремонта', 'ремонтов')}`;
}

export function formatOrdersCountRu(count: number): string {
  return `${count} ${pluralizeRu(count, 'продажа', 'продажи', 'продаж')}`;
}
