import { fromKopeks, toKopeks } from '../../utils/format';
import {
  computeRuleCommissionKopeks,
  formatCategoryRuleBadge,
  PAYROLL_CATEGORY_ORDER,
  resolveEffectiveStaffCategoryRule,
  type CategoryRule,
  type CommissionMode,
  type PayrollCategoryKey,
  type PayrollRulesConfig,
  type SellerPeriodAdjustment,
} from './payrollRules';

export interface PayrollReceiptLineInput {
  id: string;
  name: string;
  serial?: string;
  category: PayrollCategoryKey;
  qty: number;
  returnedQty: number;
  /** Сумма позиции (с учётом пропорциональной скидки чека) до возвратов, ₽ */
  grossRevenue: number;
  /** Возвращённая сумма по этой позиции, ₽ */
  returnedRevenue: number;
  /** Закупочная себестоимость 1 ед., ₽ (null, если недоступна) */
  unitCost: number | null;
}

export interface PayrollReceiptInput {
  id: string;
  num: string;
  sourceType?: 'sale' | 'repair';
  /** Роль участника по ремонту: 'master' (выполнил работу) или 'repair_seller' (принял/оформил заказ) */
  repairRole?: 'master' | 'repair_seller';
  /** Если true — запись начисляет комиссию второму участнику (продавцу ремонта) без повторного сложения выручки магазина и смен */
  excludeFromStoreRevenue?: boolean;
  createdAt: string;
  pointId: string | null;
  pointName: string;
  shiftId?: string | null;
  sellerId: string;
  sellerName: string;
  isOwnerAccount?: boolean;
  grossTotal: number;
  returnedTotal: number;
  items: PayrollReceiptLineInput[];
}

export interface PayrollShiftInput {
  id: string;
  num: string;
  pointId: string | null;
  pointName: string;
  openedAt: string;
  closedAt: string | null;
  status: 'open' | 'closed';
  staffId: string | null;
  staffName: string;
  isOwnerAccount?: boolean;
}

export interface SellerWorkedShiftDetail {
  id: string;
  label: string;
  dateKey: string;
  openedAt: string;
  closedAt: string | null;
  pointName: string;
  source: 'shift_record' | 'receipt_day';
  fixPay: number;
}

export interface PayrollEvaluatedItem {
  id: string;
  receiptId: string;
  receiptNum: string;
  sourceType: 'sale' | 'repair';
  createdAt: string;
  pointName: string;
  sellerId: string;
  sellerName: string;
  modelName: string;
  serial: string;
  category: PayrollCategoryKey;
  categoryLabel: string;
  ruleMode: CommissionMode;
  ruleBadge: string;
  soldQty: number;
  returnedQty: number;
  effectiveQty: number;
  grossRevenue: number;
  returnedRevenue: number;
  effectiveRevenue: number;
  grossCost: number | null;
  effectiveCost: number | null;
  effectiveMargin: number | null;
  grossCommission: number;
  refundCommissionDeduction: number;
  netCommission: number;
  statusLabel: 'Продажа' | 'Частичный возврат' | 'Возврат' | 'Ремонт выдан';
}

export interface SellerPayrollReceiptDetail {
  receiptId: string;
  receiptNum: string;
  sourceType: 'sale' | 'repair';
  createdAt: string;
  pointName: string;
  grossTotal: number;
  returnedTotal: number;
  effectiveTotal: number;
  grossCommission: number;
  refundCommissionDeduction: number;
  netCommission: number;
  items: PayrollEvaluatedItem[];
}

export interface SellerCategoryBreakdown {
  category: PayrollCategoryKey;
  label: string;
  shortLabel: string;
  ruleBadge: string;
  soldQty: number;
  returnedQty: number;
  effectiveQty: number;
  grossRevenue: number;
  returnedRevenue: number;
  effectiveRevenue: number;
  effectiveMargin: number | null;
  grossCommission: number;
  refundCommissionDeduction: number;
  netCommission: number;
}

export interface SellerPayrollSummary {
  sellerId: string;
  sellerName: string;
  isOwnerAccount: boolean;
  effectiveShiftFixRate: number;
  commissionMultiplierPct: number;
  receiptsCount: number;
  repairsCount: number;
  shiftsCount: number;
  shiftsSource: 'shifts_api' | 'receipt_days' | 'none';
  shiftPay: number;
  grossRevenue: number;
  returnedRevenue: number;
  netRevenue: number;
  netMargin: number | null;
  /** Сумма начисленной комиссии до вычета возвратов */
  totalCommission: number;
  /** Сумма удержанной комиссии за возвраты (0, если deductRefunds === false) */
  refundDeduction: number;
  /** Чистая комиссия за продажи (totalCommission - refundDeduction) */
  netCommission: number;
  /** Автопремия за выполнение плана точки за период */
  planBonus: number;
  /** Суммарная премия (ручная премия + автопремия за план) */
  bonus: number;
  /** Ручная премия без учёта автопремии за план */
  manualBonus: number;
  penalty: number;
  adjustmentComment: string;
  /** Итого к выплате: shiftPay + totalCommission - refundDeduction + bonus - penalty */
  totalPayout: number;
  categories: Record<PayrollCategoryKey, SellerCategoryBreakdown>;
  shifts: SellerWorkedShiftDetail[];
  receipts: SellerPayrollReceiptDetail[];
  items: PayrollEvaluatedItem[];
}

export interface PayrollKnownStaffMember {
  sellerId: string;
  sellerName: string;
  isOwnerAccount: boolean;
  isExcluded: boolean;
  exclusionReason: 'owner_rule' | 'staff_override' | null;
}

export interface CalculatePayrollParams {
  receipts: PayrollReceiptInput[];
  shifts: PayrollShiftInput[];
  rules: PayrollRulesConfig;
  /** Карта корректировок за текущий период (по sellerId либо по `${periodKey}::${sellerId}`) */
  adjustments: Record<string, SellerPeriodAdjustment>;
  periodKey?: string;
  /** Количество дней в выбранном периоде (для пропорционального расчёта плана выручки) */
  daysCount?: number;
  /** Общая чистая выручка точки/магазина за период для точного расчёта % ФОТ от выручки */
  storeNetRevenueOverride?: number;
  /** Дни (YYYY-MM-DD) по сотрудникам, уже оплаченные розничной кассовой сменой (не дублируются в срезе «Сервис») */
  coveredRetailShiftDaysBySeller?: Record<string, string[]>;
}

export interface PayrollCalculationResult {
  sellers: SellerPayrollSummary[];
  flatItems: PayrollEvaluatedItem[];
  knownStaff: PayrollKnownStaffMember[];
  planStatus: {
    enabled: boolean;
    periodTargetRub: number;
    actualRevenueRub: number;
    completionPct: number;
    achieved: boolean;
    bonusPerSellerRub: number;
  };
  totals: {
    sellersCount: number;
    excludedSellersCount: number;
    totalShiftsCount: number;
    totalShiftPay: number;
    totalGrossRevenue: number;
    totalReturnedRevenue: number;
    totalNetRevenue: number;
    totalCommission: number;
    totalRefundDeduction: number;
    totalNetCommission: number;
    totalPlanBonus: number;
    totalBonus: number;
    totalPenalty: number;
    totalPayout: number;
    payrollSharePct: number;
  };
}

function toLocalDayKey(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatDayRu(dayKey: string): string {
  const parts = dayKey.split('-');
  if (parts.length !== 3) return dayKey;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function inferIsOwnerByName(name: string): boolean {
  const low = name.trim().toLowerCase();
  return low === 'владелец' || low.startsWith('владелец ');
}

interface InternalCategoryAcc {
  soldQty: number;
  returnedQty: number;
  effectiveQty: number;
  grossRevenueK: number;
  returnedRevenueK: number;
  effectiveRevenueK: number;
  hasAnyCost: boolean;
  effectiveCostK: number;
  grossCommissionK: number;
  refundDeductionK: number;
  netCommissionK: number;
}

interface InternalSellerAcc {
  sellerId: string;
  sellerName: string;
  isOwnerAccount: boolean;
  receiptsCount: number;
  repairsCount: number;
  grossRevenueK: number;
  returnedRevenueK: number;
  netRevenueK: number;
  hasAnyCost: boolean;
  netCostK: number;
  totalCommissionK: number;
  refundDeductionK: number;
  categories: Record<PayrollCategoryKey, InternalCategoryAcc>;
  explicitShiftsById: Map<string, PayrollShiftInput>;
  workedDaysMap: Map<string, { firstIso: string; pointName: string }>;
  receipts: SellerPayrollReceiptDetail[];
  items: PayrollEvaluatedItem[];
}

function createEmptyCategoryAccMap(): Record<PayrollCategoryKey, InternalCategoryAcc> {
  const res = {} as Record<PayrollCategoryKey, InternalCategoryAcc>;
  for (const key of PAYROLL_CATEGORY_ORDER) {
    res[key] = {
      soldQty: 0,
      returnedQty: 0,
      effectiveQty: 0,
      grossRevenueK: 0,
      returnedRevenueK: 0,
      effectiveRevenueK: 0,
      hasAnyCost: false,
      effectiveCostK: 0,
      grossCommissionK: 0,
      refundDeductionK: 0,
      netCommissionK: 0,
    };
  }
  return res;
}

function resolveAdjustmentForSeller(
  adjustments: Record<string, SellerPeriodAdjustment>,
  sellerId: string,
  periodKey?: string,
): SellerPeriodAdjustment | undefined {
  if (adjustments[sellerId]) {
    if (!periodKey || adjustments[sellerId].periodKey === periodKey) {
      return adjustments[sellerId];
    }
  }
  if (periodKey) {
    const composite = `${periodKey}::${sellerId}`;
    if (adjustments[composite]) return adjustments[composite];
  }
  for (const adj of Object.values(adjustments)) {
    if (adj.sellerId === sellerId && (!periodKey || adj.periodKey === periodKey)) {
      return adj;
    }
  }
  return undefined;
}

/**
 * Чистый движок расчёта заработной платы и KPI продавцов за выбранный период.
 */
export function calculatePayroll({
  receipts,
  shifts,
  rules,
  adjustments,
  periodKey,
  daysCount,
  storeNetRevenueOverride,
  coveredRetailShiftDaysBySeller,
}: CalculatePayrollParams): PayrollCalculationResult {
  const sellersMap = new Map<string, InternalSellerAcc>();
  const includeOwner = rules.includeOwnerInPayroll !== false;
  const staffOverrides = rules.staffOverrides ?? {};

  const getCommissionMult = (sellerId: string): number => {
    const ov = staffOverrides[sellerId];
    if (!ov) return 100;
    return Number.isFinite(ov.commissionMultiplierPct) && ov.commissionMultiplierPct >= 0
      ? ov.commissionMultiplierPct
      : 100;
  };

  const getShiftFixRateRub = (sellerId: string): number => {
    const ov = staffOverrides[sellerId];
    if (ov && ov.customShiftFixRate != null && Number.isFinite(ov.customShiftFixRate)) {
      return Math.max(0, ov.customShiftFixRate);
    }
    return Math.max(0, rules.shiftFixRate);
  };

  const ensureSeller = (
    sellerId: string,
    sellerName: string,
    isOwnerFlag?: boolean,
  ): InternalSellerAcc => {
    const cleanId = sellerId.trim() || 'unknown-seller';
    const existing = sellersMap.get(cleanId);
    if (existing) {
      if (
        sellerName &&
        (!existing.sellerName ||
          existing.sellerName === 'Сотрудник' ||
          existing.sellerName === 'Кассир' ||
          existing.sellerName === 'Кассир точки')
      ) {
        existing.sellerName = sellerName;
      }
      if (isOwnerFlag || inferIsOwnerByName(existing.sellerName)) {
        existing.isOwnerAccount = true;
      }
      return existing;
    }
    const cleanName = sellerName.trim() || 'Сотрудник';
    const created: InternalSellerAcc = {
      sellerId: cleanId,
      sellerName: cleanName,
      isOwnerAccount: Boolean(isOwnerFlag) || inferIsOwnerByName(cleanName),
      receiptsCount: 0,
      repairsCount: 0,
      grossRevenueK: 0,
      returnedRevenueK: 0,
      netRevenueK: 0,
      hasAnyCost: false,
      netCostK: 0,
      totalCommissionK: 0,
      refundDeductionK: 0,
      categories: createEmptyCategoryAccMap(),
      explicitShiftsById: new Map(),
      workedDaysMap: new Map(),
      receipts: [],
      items: [],
    };
    sellersMap.set(cleanId, created);
    return created;
  };

  // 1. Индексируем смены с привязкой к открывшему сотруднику
  const shiftsById = new Map<string, PayrollShiftInput>();
  for (const sh of shifts) {
    if (!sh.id) continue;
    shiftsById.set(sh.id, sh);
    const ownerStaffId = sh.staffId?.trim();
    if (ownerStaffId) {
      const sellerAcc = ensureSeller(
        ownerStaffId,
        sh.staffName || 'Сотрудник',
        sh.isOwnerAccount,
      );
      sellerAcc.explicitShiftsById.set(sh.id, sh);
    }
  }

  let allReceiptsNetRevenueK = 0;

  // 2. Обрабатываем чеки и закрытые ремонты
  for (const rec of receipts) {
    const sourceType = rec.sourceType === 'repair' ? 'repair' : 'sale';
    const isRepairSellerShare = sourceType === 'repair' && rec.repairRole === 'repair_seller';
    if (isRepairSellerShare) {
      const ovPct = staffOverrides[rec.sellerId.trim()]?.customRepairSellerPercent;
      const effSellerPct = ovPct != null ? ovPct : (rules.repairSellerPercent ?? 0);
      if (!(effSellerPct > 0)) {
        continue;
      }
    }

    const sellerAcc = ensureSeller(rec.sellerId, rec.sellerName, rec.isOwnerAccount);
    const multPct = getCommissionMult(sellerAcc.sellerId);

    if (sourceType === 'repair') {
      if (!rec.excludeFromStoreRevenue) {
        sellerAcc.repairsCount += 1;
      }
    } else {
      sellerAcc.receiptsCount += 1;
    }

    if (rec.shiftId) {
      const linkedShift = shiftsById.get(rec.shiftId);
      if (linkedShift && !linkedShift.staffId) {
        sellerAcc.explicitShiftsById.set(linkedShift.id, linkedShift);
      }
    }

    const recDayKey = toLocalDayKey(rec.createdAt);
    const coveredSet = coveredRetailShiftDaysBySeller?.[sellerAcc.sellerId];
    const isCoveredByRetailShift = Boolean(
      recDayKey && coveredSet && coveredSet.includes(recDayKey),
    );
    if (
      !rec.excludeFromStoreRevenue &&
      recDayKey &&
      !isCoveredByRetailShift &&
      !sellerAcc.workedDaysMap.has(recDayKey)
    ) {
      sellerAcc.workedDaysMap.set(recDayKey, {
        firstIso: rec.createdAt,
        pointName: rec.pointName || 'Точка',
      });
    }

    const recGrossTotalK = Math.max(0, toKopeks(rec.grossTotal));
    const recReturnedTotalK = Math.min(recGrossTotalK, Math.max(0, toKopeks(rec.returnedTotal)));
    const recNetK = Math.max(0, recGrossTotalK - recReturnedTotalK);
    if (!rec.excludeFromStoreRevenue) {
      allReceiptsNetRevenueK += recNetK;
    }

    const linePrelims = rec.items.map((line) => {
      const soldQty = Math.max(1, Math.round(Number(line.qty) || 1));
      const itemizedRetQty = Math.min(
        soldQty,
        Math.max(0, Math.round(Number(line.returnedQty) || 0)),
      );
      const lineGrossK = Math.max(0, toKopeks(line.grossRevenue));
      const explicitRetK = Math.min(lineGrossK, Math.max(0, toKopeks(line.returnedRevenue)));
      const itemizedRetK =
        explicitRetK > 0
          ? explicitRetK
          : itemizedRetQty > 0
            ? Math.round((lineGrossK * itemizedRetQty) / soldQty)
            : 0;
      return {
        line,
        soldQty,
        itemizedRetQty,
        lineGrossK,
        itemizedRetK,
      };
    });

    const sumItemizedRetK = linePrelims.reduce((acc, p) => acc + p.itemizedRetK, 0);
    const unallocatedRetK = Math.max(0, recReturnedTotalK - sumItemizedRetK);
    const sumRemainingAfterItemizedK = linePrelims.reduce(
      (acc, p) => acc + Math.max(0, p.lineGrossK - p.itemizedRetK),
      0,
    );

    let recGrossCommK = 0;
    let recRefundDeductionK = 0;
    const evaluatedReceiptItems: PayrollEvaluatedItem[] = [];

    for (const prelim of linePrelims) {
      const { line, soldQty, itemizedRetQty, lineGrossK, itemizedRetK } = prelim;
      const remBeforeExtraK = Math.max(0, lineGrossK - itemizedRetK);
      const extraRetK =
        unallocatedRetK > 0 && sumRemainingAfterItemizedK > 0
          ? Math.min(
              remBeforeExtraK,
              Math.round((unallocatedRetK * remBeforeExtraK) / sumRemainingAfterItemizedK),
            )
          : 0;

      const totalLineRetK = Math.min(lineGrossK, itemizedRetK + extraRetK);
      const fullMoneyRefunded = lineGrossK > 0 && totalLineRetK >= lineGrossK;
      const effectiveReturnedQty = fullMoneyRefunded ? soldQty : itemizedRetQty;
      const afterReturnQty = Math.max(0, soldQty - effectiveReturnedQty);
      const afterReturnRevK = Math.max(0, lineGrossK - totalLineRetK);

      let rule: CategoryRule;
      let effectiveMultPct = multPct;
      if (isRepairSellerShare) {
        const ovPct = staffOverrides[sellerAcc.sellerId]?.customRepairSellerPercent;
        const effSellerPct = ovPct != null ? ovPct : (rules.repairSellerPercent ?? 0);
        rule = {
          ...rules.categories.repairs,
          label: 'Приём ремонта (продавец)',
          shortLabel: 'Приём ремонта',
          mode: rules.repairSellerDeductPartsCost !== false ? 'percent_margin' : 'percent_revenue',
          value: Math.max(0, effSellerPct),
        };
        effectiveMultPct = 100;
      } else {
        const resolved = resolveEffectiveStaffCategoryRule(
          rules,
          sellerAcc.sellerId,
          line.category,
        );
        rule = resolved.rule;
        if (resolved.hasPersonalOverride) {
          effectiveMultPct = 100;
        }
      }
      const baseBadge = formatCategoryRuleBadge(rule);
      const ruleBadge =
        effectiveMultPct !== 100 ? `${baseBadge} (×${effectiveMultPct}%)` : baseBadge;

      const unitCostK = line.unitCost != null ? Math.max(0, toKopeks(line.unitCost)) : null;
      const grossCostK = unitCostK != null ? unitCostK * soldQty : null;

      let afterReturnCostK: number | null = null;
      if (unitCostK != null) {
        if (afterReturnQty <= 0 || fullMoneyRefunded) {
          afterReturnCostK = 0;
        } else if (extraRetK > 0 && itemizedRetQty === 0 && lineGrossK > 0) {
          afterReturnCostK = Math.round(
            (unitCostK * afterReturnQty * afterReturnRevK) / lineGrossK,
          );
        } else {
          afterReturnCostK = unitCostK * afterReturnQty;
        }
      }

      const grossCommissionK = computeRuleCommissionKopeks({
        rule,
        qty: soldQty,
        revenueKopeks: lineGrossK,
        costKopeks: grossCostK,
        multiplierPct: effectiveMultPct,
      });

      const commissionAfterReturnK =
        afterReturnQty <= 0 && afterReturnRevK <= 0
          ? 0
          : computeRuleCommissionKopeks({
              rule,
              qty: afterReturnQty,
              revenueKopeks: afterReturnRevK,
              costKopeks: afterReturnCostK,
              multiplierPct: effectiveMultPct,
            });

      const rawRefundCommK = Math.max(0, grossCommissionK - commissionAfterReturnK);
      const appliedRefundDeductionK = rules.deductRefunds ? rawRefundCommK : 0;
      const netCommissionK = Math.max(0, grossCommissionK - appliedRefundDeductionK);

      const effectiveQtyForStats = rules.deductRefunds ? afterReturnQty : soldQty;
      const effectiveRevKForStats = rules.deductRefunds ? afterReturnRevK : lineGrossK;
      const effectiveCostKForStats =
        unitCostK != null
          ? rules.deductRefunds
            ? (afterReturnCostK ?? 0)
            : (grossCostK ?? 0)
          : null;
      const effectiveMarginKForStats =
        effectiveCostKForStats != null ? effectiveRevKForStats - effectiveCostKForStats : null;

      let statusLabel: PayrollEvaluatedItem['statusLabel'] =
        sourceType === 'repair' ? 'Ремонт выдан' : 'Продажа';
      if (totalLineRetK > 0 || effectiveReturnedQty > 0) {
        statusLabel =
          afterReturnQty <= 0 && afterReturnRevK <= 0 ? 'Возврат' : 'Частичный возврат';
      }

      const evaluatedItem: PayrollEvaluatedItem = {
        id: line.id,
        receiptId: rec.id,
        receiptNum: rec.num,
        sourceType,
        createdAt: rec.createdAt,
        pointName: rec.pointName || 'Точка',
        sellerId: sellerAcc.sellerId,
        sellerName: sellerAcc.sellerName,
        modelName: line.name,
        serial: (line.serial ?? '').trim(),
        category: line.category,
        categoryLabel: rule.label,
        ruleMode: rule.mode,
        ruleBadge,
        soldQty,
        returnedQty: effectiveReturnedQty,
        effectiveQty: effectiveQtyForStats,
        grossRevenue: fromKopeks(lineGrossK),
        returnedRevenue: fromKopeks(totalLineRetK),
        effectiveRevenue: fromKopeks(effectiveRevKForStats),
        grossCost: grossCostK != null ? fromKopeks(grossCostK) : null,
        effectiveCost: effectiveCostKForStats != null ? fromKopeks(effectiveCostKForStats) : null,
        effectiveMargin:
          effectiveMarginKForStats != null ? fromKopeks(effectiveMarginKForStats) : null,
        grossCommission: fromKopeks(grossCommissionK),
        refundCommissionDeduction: fromKopeks(appliedRefundDeductionK),
        netCommission: fromKopeks(netCommissionK),
        statusLabel,
      };

      evaluatedReceiptItems.push(evaluatedItem);
      sellerAcc.items.push(evaluatedItem);

      recGrossCommK += grossCommissionK;
      recRefundDeductionK += appliedRefundDeductionK;

      const catAcc = sellerAcc.categories[line.category];
      if (!rec.excludeFromStoreRevenue) {
        catAcc.soldQty += soldQty;
        catAcc.returnedQty += effectiveReturnedQty;
        catAcc.effectiveQty += effectiveQtyForStats;
        catAcc.grossRevenueK += lineGrossK;
        catAcc.returnedRevenueK += totalLineRetK;
        catAcc.effectiveRevenueK += effectiveRevKForStats;
        if (effectiveCostKForStats != null) {
          catAcc.hasAnyCost = true;
          catAcc.effectiveCostK += effectiveCostKForStats;
          sellerAcc.hasAnyCost = true;
          sellerAcc.netCostK += effectiveCostKForStats;
        }
      }
      catAcc.grossCommissionK += grossCommissionK;
      catAcc.refundDeductionK += appliedRefundDeductionK;
      catAcc.netCommissionK += netCommissionK;
    }

    const recEffectiveTotalK = rules.deductRefunds ? recNetK : recGrossTotalK;

    if (!rec.excludeFromStoreRevenue) {
      sellerAcc.grossRevenueK += recGrossTotalK;
      sellerAcc.returnedRevenueK += recReturnedTotalK;
      sellerAcc.netRevenueK += recNetK;
    }
    sellerAcc.totalCommissionK += recGrossCommK;
    sellerAcc.refundDeductionK += recRefundDeductionK;

    sellerAcc.receipts.push({
      receiptId: rec.id,
      receiptNum: rec.num,
      sourceType,
      createdAt: rec.createdAt,
      pointName: rec.pointName || 'Точка',
      grossTotal: fromKopeks(recGrossTotalK),
      returnedTotal: fromKopeks(recReturnedTotalK),
      effectiveTotal: fromKopeks(recEffectiveTotalK),
      grossCommission: fromKopeks(recGrossCommK),
      refundCommissionDeduction: fromKopeks(recRefundDeductionK),
      netCommission: fromKopeks(Math.max(0, recGrossCommK - recRefundDeductionK)),
      items: evaluatedReceiptItems,
    });
  }

  // 3. Также учитываем сотрудников, которым назначена премия/штраф за этот период
  for (const adj of Object.values(adjustments)) {
    if (periodKey && adj.periodKey !== periodKey) continue;
    if ((adj.bonus > 0 || adj.penalty > 0) && !sellersMap.has(adj.sellerId)) {
      ensureSeller(adj.sellerId, 'Сотрудник');
    }
  }

  // Считаем статус выполнения плана выручки точки
  const denomRevenueK =
    storeNetRevenueOverride != null && Number.isFinite(storeNetRevenueOverride)
      ? Math.max(0, toKopeks(storeNetRevenueOverride))
      : allReceiptsNetRevenueK;

  const monthlyPlanRub = Math.max(0, Number(rules.monthlyPlanTargetRub ?? 0));
  const planBonusPerSellerRub = Math.max(0, Number(rules.planCompletionBonusRub ?? 0));
  const isMonthKey = Boolean(periodKey && periodKey.startsWith('month:'));
  const effDays = Math.max(1, Number(daysCount ?? 30));
  const periodPlanTargetRub =
    monthlyPlanRub > 0
      ? isMonthKey
        ? monthlyPlanRub
        : Math.round((monthlyPlanRub * effDays) / 30)
      : 0;
  const periodPlanTargetK = toKopeks(periodPlanTargetRub);
  const planEnabled = periodPlanTargetK > 0 && planBonusPerSellerRub > 0;
  const planAchieved = planEnabled && denomRevenueK >= periodPlanTargetK;
  const planCompletionPct =
    periodPlanTargetK > 0
      ? Number(((denomRevenueK / periodPlanTargetK) * 100).toFixed(1))
      : 0;

  // 4. Формируем список всех известных сотрудников + итоговые карточки ведомости
  const knownStaff: PayrollKnownStaffMember[] = [];
  const allEvaluatedItems: PayrollEvaluatedItem[] = [];

  let excludedSellersCount = 0;
  let totalShiftsCount = 0;
  let totalShiftPayK = 0;
  let totalGrossRevenueK = 0;
  let totalReturnedRevenueK = 0;
  let totalNetRevenueK = 0;
  let totalCommissionK = 0;
  let totalRefundDeductionK = 0;
  let totalPlanBonusK = 0;
  let totalBonusK = 0;
  let totalPenaltyK = 0;
  let totalPayoutK = 0;

  const sellers: SellerPayrollSummary[] = [];

  for (const acc of sellersMap.values()) {
    const ov = staffOverrides[acc.sellerId];
    const excludedByOverride = Boolean(ov?.excludedFromPayroll);
    const excludedByOwnerRule = !includeOwner && acc.isOwnerAccount;
    const isExcluded = excludedByOverride || excludedByOwnerRule;

    knownStaff.push({
      sellerId: acc.sellerId,
      sellerName: acc.sellerName,
      isOwnerAccount: acc.isOwnerAccount,
      isExcluded,
      exclusionReason: excludedByOverride
        ? 'staff_override'
        : excludedByOwnerRule
          ? 'owner_rule'
          : null,
    });

    if (isExcluded) {
      excludedSellersCount += 1;
      continue;
    }

    for (const item of acc.items) {
      allEvaluatedItems.push(item);
    }

    const sellerShiftRateRub = getShiftFixRateRub(acc.sellerId);
    const sellerShiftRateK = toKopeks(sellerShiftRateRub);
    const sellerMultPct = getCommissionMult(acc.sellerId);

    const workedShifts: SellerWorkedShiftDetail[] = [];
    let shiftsSource: SellerPayrollSummary['shiftsSource'] = 'none';

    if (acc.explicitShiftsById.size > 0) {
      shiftsSource = 'shifts_api';
      const sortedShifts = Array.from(acc.explicitShiftsById.values()).sort((a, b) =>
        a.openedAt.localeCompare(b.openedAt),
      );
      for (const sh of sortedShifts) {
        const dayKey = toLocalDayKey(sh.openedAt);
        workedShifts.push({
          id: sh.id,
          label: sh.num ? `Смена №${sh.num}` : `Смена (${formatDayRu(dayKey)})`,
          dateKey: dayKey,
          openedAt: sh.openedAt,
          closedAt: sh.closedAt,
          pointName: sh.pointName || 'Точка',
          source: 'shift_record',
          fixPay: sellerShiftRateRub,
        });
      }
    } else if (acc.workedDaysMap.size > 0) {
      shiftsSource = 'receipt_days';
      const sortedDays = Array.from(acc.workedDaysMap.entries()).sort((a, b) =>
        a[0].localeCompare(b[0]),
      );
      for (const [dayKey, meta] of sortedDays) {
        workedShifts.push({
          id: `day-${acc.sellerId}-${dayKey}`,
          label: `Выход по чекам (${formatDayRu(dayKey)})`,
          dateKey: dayKey,
          openedAt: meta.firstIso,
          closedAt: null,
          pointName: meta.pointName,
          source: 'receipt_day',
          fixPay: sellerShiftRateRub,
        });
      }
    }

    const shiftsCount = workedShifts.length;
    const shiftPayK = shiftsCount * sellerShiftRateK;

    const adj = resolveAdjustmentForSeller(adjustments, acc.sellerId, periodKey);
    const manualBonusK = adj ? Math.max(0, toKopeks(adj.bonus)) : 0;
    const penaltyK = adj ? Math.max(0, toKopeks(adj.penalty)) : 0;
    const hasActivity = shiftsCount > 0 || acc.netRevenueK > 0;
    const planBonusK = planAchieved && hasActivity ? toKopeks(planBonusPerSellerRub) : 0;
    const combinedBonusK = manualBonusK + planBonusK;

    const rawComment = adj?.comment ?? '';
    const adjustmentComment =
      planBonusK > 0 && rawComment
        ? `${rawComment} · +План точки`
        : planBonusK > 0
          ? 'Автопремия за план точки'
          : rawComment;

    const netCommissionK = Math.max(0, acc.totalCommissionK - acc.refundDeductionK);
    const sellerPayoutK =
      shiftPayK + acc.totalCommissionK - acc.refundDeductionK + combinedBonusK - penaltyK;

    const categoriesSummary = {} as Record<PayrollCategoryKey, SellerCategoryBreakdown>;
    for (const catKey of PAYROLL_CATEGORY_ORDER) {
      const rule = rules.categories[catKey];
      const baseBadge = formatCategoryRuleBadge(rule);
      const cAcc = acc.categories[catKey];
      categoriesSummary[catKey] = {
        category: catKey,
        label: rule.label,
        shortLabel: rule.shortLabel,
        ruleBadge: sellerMultPct !== 100 ? `${baseBadge} (×${sellerMultPct}%)` : baseBadge,
        soldQty: cAcc.soldQty,
        returnedQty: cAcc.returnedQty,
        effectiveQty: cAcc.effectiveQty,
        grossRevenue: fromKopeks(cAcc.grossRevenueK),
        returnedRevenue: fromKopeks(cAcc.returnedRevenueK),
        effectiveRevenue: fromKopeks(cAcc.effectiveRevenueK),
        effectiveMargin: cAcc.hasAnyCost
          ? fromKopeks(cAcc.effectiveRevenueK - cAcc.effectiveCostK)
          : null,
        grossCommission: fromKopeks(cAcc.grossCommissionK),
        refundCommissionDeduction: fromKopeks(cAcc.refundDeductionK),
        netCommission: fromKopeks(cAcc.netCommissionK),
      };
    }

    const sortedReceipts = [...acc.receipts].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const sortedItems = [...acc.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    sellers.push({
      sellerId: acc.sellerId,
      sellerName: acc.sellerName,
      isOwnerAccount: acc.isOwnerAccount,
      effectiveShiftFixRate: sellerShiftRateRub,
      commissionMultiplierPct: sellerMultPct,
      receiptsCount: acc.receiptsCount,
      repairsCount: acc.repairsCount,
      shiftsCount,
      shiftsSource,
      shiftPay: fromKopeks(shiftPayK),
      grossRevenue: fromKopeks(acc.grossRevenueK),
      returnedRevenue: fromKopeks(acc.returnedRevenueK),
      netRevenue: fromKopeks(acc.netRevenueK),
      netMargin: acc.hasAnyCost ? fromKopeks(acc.netRevenueK - acc.netCostK) : null,
      totalCommission: fromKopeks(acc.totalCommissionK),
      refundDeduction: fromKopeks(acc.refundDeductionK),
      netCommission: fromKopeks(netCommissionK),
      planBonus: fromKopeks(planBonusK),
      manualBonus: fromKopeks(manualBonusK),
      bonus: fromKopeks(combinedBonusK),
      penalty: fromKopeks(penaltyK),
      adjustmentComment,
      totalPayout: fromKopeks(sellerPayoutK),
      categories: categoriesSummary,
      shifts: workedShifts,
      receipts: sortedReceipts,
      items: sortedItems,
    });

    totalShiftsCount += shiftsCount;
    totalShiftPayK += shiftPayK;
    totalGrossRevenueK += acc.grossRevenueK;
    totalReturnedRevenueK += acc.returnedRevenueK;
    totalNetRevenueK += acc.netRevenueK;
    totalCommissionK += acc.totalCommissionK;
    totalRefundDeductionK += acc.refundDeductionK;
    totalPlanBonusK += planBonusK;
    totalBonusK += combinedBonusK;
    totalPenaltyK += penaltyK;
    totalPayoutK += sellerPayoutK;
  }

  knownStaff.sort((a, b) => a.sellerName.localeCompare(b.sellerName, 'ru-RU'));

  sellers.sort((a, b) => {
    if (b.totalPayout !== a.totalPayout) return b.totalPayout - a.totalPayout;
    if (b.netRevenue !== a.netRevenue) return b.netRevenue - a.netRevenue;
    return a.sellerName.localeCompare(b.sellerName, 'ru-RU');
  });

  allEvaluatedItems.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const payrollSharePct =
    denomRevenueK > 0 && totalPayoutK > 0
      ? Number(((totalPayoutK / denomRevenueK) * 100).toFixed(1))
      : 0;

  return {
    sellers,
    flatItems: allEvaluatedItems,
    knownStaff,
    planStatus: {
      enabled: planEnabled,
      periodTargetRub: periodPlanTargetRub,
      actualRevenueRub: fromKopeks(denomRevenueK),
      completionPct: planCompletionPct,
      achieved: planAchieved,
      bonusPerSellerRub: planBonusPerSellerRub,
    },
    totals: {
      sellersCount: sellers.length,
      excludedSellersCount,
      totalShiftsCount,
      totalShiftPay: fromKopeks(totalShiftPayK),
      totalGrossRevenue: fromKopeks(totalGrossRevenueK),
      totalReturnedRevenue: fromKopeks(totalReturnedRevenueK),
      totalNetRevenue: fromKopeks(totalNetRevenueK),
      totalCommission: fromKopeks(totalCommissionK),
      totalRefundDeduction: fromKopeks(totalRefundDeductionK),
      totalNetCommission: fromKopeks(Math.max(0, totalCommissionK - totalRefundDeductionK)),
      totalPlanBonus: fromKopeks(totalPlanBonusK),
      totalBonus: fromKopeks(totalBonusK),
      totalPenalty: fromKopeks(totalPenaltyK),
      totalPayout: fromKopeks(totalPayoutK),
      payrollSharePct,
    },
  };
}
