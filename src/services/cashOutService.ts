import { useCallback, useEffect, useMemo, useState } from 'react';
import { performCashOperationAction } from '../api/shifts';
import {
  canPerformCashOut,
  type CashOperationRecord,
  type ShiftRecord,
  type StaffProfile,
} from '../api/types';
import {
  createOperationId,
  executeIdempotentOperation,
} from '../core/api/idempotencyGuard';
import {
  computeExactShiftDrawerBalanceKopeks,
  kopeksToMoneyExact,
  moneyToKopeksExact,
} from '../core/money/cashMath';
import { recordStaffAudit } from '../core/telemetry/auditLog';
import { generateUuid } from '../utils/format';
import { classifyOutboxServerError } from './offlineOutbox';

export const CASH_OUT_OPS_STORAGE_KEY = 'crm_cash_out_ops_v1';
export const CASH_OUT_OPS_UPDATED_EVENT = 'icase-cash-out-ops-updated';

export type CashOutOperationType = 'encashment' | 'expense';

export type CashExpenseCategoryKey =
  | 'consumables'
  | 'delivery'
  | 'water_coffee'
  | 'advance'
  | 'other';

export interface CashExpenseCategoryOption {
  key: CashExpenseCategoryKey;
  label: string;
  chipLabel: string;
}

export const CASH_EXPENSE_CATEGORIES: readonly CashExpenseCategoryOption[] = [
  { key: 'consumables', label: 'Расходники / пакеты', chipLabel: 'Пакеты/расходники' },
  { key: 'delivery', label: 'Курьер / доставка', chipLabel: 'Доставка/курьер' },
  { key: 'water_coffee', label: 'Вода / кофе', chipLabel: 'Вода/кофе' },
  { key: 'advance', label: 'Аванс / зарплата', chipLabel: 'Аванс' },
  { key: 'other', label: 'Хознужды / прочее', chipLabel: 'Прочее' },
] as const;

export const ENCASHMENT_RECIPIENT_CHIPS = ['Владельцу', 'В сейф', 'Управляющему'] as const;

export interface CashOutOperationRecord {
  id: string;
  opCode: string;
  shiftId: string;
  locationId: string;
  type: CashOutOperationType;
  category: CashExpenseCategoryKey | 'encashment';
  categoryLabel: string;
  amount: number;
  comment: string;
  staffId: string;
  staffName: string;
  createdAt: string;
  syncedToServer?: boolean;
}

export interface ShiftDrawerCashSummary {
  openCash: number;
  cashSales: number;
  cashInTotal: number;
  cashRefundsTotal: number;
  encashmentTotal: number;
  expensesTotal: number;
  legacyOutTotal: number;
  totalCashOut: number;
  currentCashInDrawer: number;
  operations: CashOutOperationRecord[];
}

const VALID_EXPENSE_KEYS = new Set<string>(CASH_EXPENSE_CATEGORIES.map((c) => c.key));

export function resolveExpenseCategoryMeta(rawKeyOrLabel: string): {
  key: CashExpenseCategoryKey;
  label: string;
} {
  const clean = String(rawKeyOrLabel ?? '').trim();
  const low = clean.toLowerCase();
  const found = CASH_EXPENSE_CATEGORIES.find(
    (c) =>
      c.key === low ||
      c.label.toLowerCase() === low ||
      c.chipLabel.toLowerCase() === low,
  );
  if (found) {
    return { key: found.key, label: found.label };
  }
  return { key: 'other', label: clean || 'Хознужды / прочее' };
}

export function getExpenseCategoryLabel(key: CashExpenseCategoryKey | string): string {
  return resolveExpenseCategoryMeta(key).label;
}

export function normalizeCashOutOperations(raw: unknown): CashOutOperationRecord[] {
  if (!Array.isArray(raw)) return [];
  const list: CashOutOperationRecord[] = [];
  const seenIds = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Partial<CashOutOperationRecord>;
    const id = String(rec.id ?? '').trim();
    const shiftId = String(rec.shiftId ?? '').trim();
    const locationId = String(rec.locationId ?? '').trim();
    const amountNum = Number(rec.amount ?? 0);
    if (!id || !shiftId || !Number.isFinite(amountNum) || amountNum <= 0) continue;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const type: CashOutOperationType = rec.type === 'expense' ? 'expense' : 'encashment';
    const rawCat = String(rec.category ?? '');
    const category: CashExpenseCategoryKey | 'encashment' =
      type === 'encashment'
        ? 'encashment'
        : VALID_EXPENSE_KEYS.has(rawCat)
          ? (rawCat as CashExpenseCategoryKey)
          : 'other';

    const categoryLabel =
      type === 'encashment'
        ? 'Инкассация'
        : String(rec.categoryLabel ?? '').trim() || getExpenseCategoryLabel(category);

    const opCode =
      String(rec.opCode ?? '').trim() || `CO-${id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase()}`;

    list.push({
      id,
      opCode,
      shiftId,
      locationId,
      type,
      category,
      categoryLabel,
      amount: kopeksToMoneyExact(moneyToKopeksExact(amountNum)),
      comment: String(rec.comment ?? '').trim(),
      staffId: String(rec.staffId ?? ''),
      staffName: String(rec.staffName ?? 'Сотрудник').trim() || 'Сотрудник',
      createdAt: String(rec.createdAt ?? new Date().toISOString()),
      syncedToServer: Boolean(rec.syncedToServer),
    });
  }

  return list.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}

export function loadCashOutOperations(): CashOutOperationRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CASH_OUT_OPS_STORAGE_KEY);
    if (!raw) return [];
    return normalizeCashOutOperations(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function persistCashOutOperations(records: CashOutOperationRecord[]): CashOutOperationRecord[] {
  const normalized = normalizeCashOutOperations(records);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CASH_OUT_OPS_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(new CustomEvent(CASH_OUT_OPS_UPDATED_EVENT));
    } catch {
      // ignore storage quota errors
    }
  }
  return normalized;
}

function buildServerCashOpNote(record: {
  opCode: string;
  type: CashOutOperationType;
  categoryLabel: string;
  comment: string;
}): string {
  const tag = `[#${record.opCode}]`;
  if (record.type === 'encashment') {
    return `[ИНКАССАЦИЯ] ${record.comment || 'В сейф'} ${tag}`.trim();
  }
  return `[РАСХОД: ${record.categoryLabel}] ${record.comment} ${tag}`.trim();
}

function extractOpCodeFromServerNote(note: string): string | null {
  const m = /\[#(CO-[A-Za-z0-9]+)\]/i.exec(note || '');
  return m ? m[1].toUpperCase() : null;
}

function parseServerCashOutFallback(op: CashOperationRecord, locationId: string): CashOutOperationRecord {
  const rawNote = String(op.note ?? '').trim();
  const cleanNote = rawNote.replace(/\s*\[#CO-[A-Za-z0-9]+\]\s*/gi, '').trim();
  const isExpense = /^\[РАСХОД/i.test(cleanNote) || /хозрасход|расход из кассы/i.test(cleanNote);
  let categoryLabel = isExpense ? 'Хознужды / прочее' : 'Инкассация';
  let comment = cleanNote;

  const expMatch = /^\[РАСХОД:\s*([^\]]+)\]\s*(.*)$/i.exec(cleanNote);
  if (expMatch) {
    categoryLabel = expMatch[1].trim() || 'Хознужды / прочее';
    comment = expMatch[2].trim();
  } else {
    const encMatch = /^\[ИНКАССАЦИЯ\]\s*(.*)$/i.exec(cleanNote);
    if (encMatch) {
      comment = encMatch[1].trim();
    }
  }

  return {
    id: `srv-${op.id}`,
    opCode: extractOpCodeFromServerNote(rawNote) || `SRV-${op.id}`,
    shiftId: op.shiftId || '',
    locationId: op.pointId || locationId,
    type: isExpense ? 'expense' : 'encashment',
    category: isExpense ? 'other' : 'encashment',
    categoryLabel,
    amount: kopeksToMoneyExact(Math.abs(moneyToKopeksExact(op.amount))),
    comment: comment || (isExpense ? 'Расход из кассы' : 'В сейф'),
    staffId: op.staffId || '',
    staffName: op.staffName || 'Сотрудник',
    createdAt: op.createdAt || new Date().toISOString(),
    syncedToServer: true,
  };
}

/**
 * Рассчитывает точный реальный остаток наличных в ящике без двойного вычитания:
 * Наличные в ящике = Начало смены + Наличные продажи (+ Внесения) − Наличные возвраты − Инкассация − Хозрасходы
 */
export function computeShiftDrawerSummary(
  shift: ShiftRecord | null | undefined,
  allLocalOps: CashOutOperationRecord[],
  locationId?: string | null,
): ShiftDrawerCashSummary {
  if (!shift) {
    return {
      openCash: 0,
      cashSales: 0,
      cashInTotal: 0,
      cashRefundsTotal: 0,
      encashmentTotal: 0,
      expensesTotal: 0,
      legacyOutTotal: 0,
      totalCashOut: 0,
      currentCashInDrawer: 0,
      operations: [],
    };
  }

  const shiftLocalOps = allLocalOps.filter((r) => r.shiftId === shift.id);
  const localOpCodes = new Set(shiftLocalOps.map((r) => r.opCode.toUpperCase()));

  const serverManualOuts = (shift.manualOps ?? []).filter((op) => op.type === 'cashout');

  const extraServerOps: CashOutOperationRecord[] = [];
  let serverCashOutTotalK = 0;

  for (const srvOp of serverManualOuts) {
    const absK = Math.abs(moneyToKopeksExact(srvOp.amount));
    serverCashOutTotalK += absK;
    const code = extractOpCodeFromServerNote(srvOp.note);
    if (code && localOpCodes.has(code)) {
      continue;
    }
    extraServerOps.push(parseServerCashOutFallback(srvOp, shift.pointId || locationId || ''));
  }

  const mergedOperations = [...shiftLocalOps, ...extraServerOps].sort(
    (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0),
  );

  let encashmentK = 0;
  let expensesK = 0;
  for (const op of mergedOperations) {
    const amtK = moneyToKopeksExact(op.amount);
    if (op.type === 'encashment') {
      encashmentK += amtK;
    } else {
      expensesK += amtK;
    }
  }

  const openCash = shift.openCash ?? 0;
  const cashSales = shift.metrics?.cashSales ?? 0;
  const cashInTotal = shift.metrics?.cashInTotal ?? 0;
  const cashRefundsTotal = shift.metrics?.cashRefundsTotal ?? 0;

  const rawExpected = shift.metrics?.expectedCashInDrawer ?? shift.expectedCash ?? openCash;
  const exactDrawer = computeExactShiftDrawerBalanceKopeks({
    openCashRub: openCash,
    cashSalesRub: cashSales,
    cashInRub: cashInTotal,
    cashRefundsRub: cashRefundsTotal,
    encashmentRub: kopeksToMoneyExact(encashmentK),
    expensesRub: kopeksToMoneyExact(expensesK),
    serverExpectedRub: rawExpected,
    serverManualCashOutRub: kopeksToMoneyExact(serverCashOutTotalK),
  });

  return {
    openCash,
    cashSales,
    cashInTotal,
    cashRefundsTotal,
    encashmentTotal: kopeksToMoneyExact(encashmentK),
    expensesTotal: kopeksToMoneyExact(expensesK),
    legacyOutTotal: 0,
    totalCashOut: kopeksToMoneyExact(exactDrawer.totalOutKopeks),
    currentCashInDrawer: exactDrawer.currentDrawerRub,
    operations: mergedOperations,
  };
}

export interface CreateCashOutOperationInput {
  operationId?: string;
  shift: ShiftRecord;
  locationId: string;
  staff: StaffProfile;
  type: CashOutOperationType;
  category: CashExpenseCategoryKey | 'encashment' | string;
  amount: number;
  comment: string;
}

export async function recordCashOutOperation(
  input: CreateCashOutOperationInput,
): Promise<CashOutOperationRecord> {
  const id = input.operationId?.trim() || createOperationId();

  return executeIdempotentOperation(
    id,
    async () => {
      const opCode = `CO-${id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase()}`;
      const cleanAmount = kopeksToMoneyExact(Math.max(1, moneyToKopeksExact(input.amount)));
      const resolvedExpense =
        input.type === 'encashment' ? null : resolveExpenseCategoryMeta(input.category);
      const categoryLabel =
        input.type === 'encashment'
          ? 'Инкассация'
          : resolvedExpense!.label;
      const cleanComment =
        input.comment.trim() || (input.type === 'encashment' ? 'В сейф' : categoryLabel);

      let syncedToServer = false;

      if (canPerformCashOut(input.staff)) {
        try {
          await performCashOperationAction({
            pointId: input.locationId,
            shiftId: input.shift.id,
            kind: 'out',
            amount: cleanAmount,
            note: buildServerCashOpNote({
              opCode,
              type: input.type,
              categoryLabel,
              comment: cleanComment,
            }),
            requestId: id,
          });
          syncedToServer = true;
        } catch (err) {
          const classified = classifyOutboxServerError(err);
          if (classified.category === 'auth' || classified.category === 'conflict') {
            throw err;
          }
          // Безопасный локальный fallback только при сетевом офлайне или недоступном RPC стенда
          syncedToServer = false;
        }
      }

      const created: CashOutOperationRecord = {
        id,
        opCode,
        shiftId: input.shift.id,
        locationId: input.locationId,
        type: input.type,
        category: input.type === 'encashment' ? 'encashment' : resolvedExpense!.key,
        categoryLabel,
        amount: cleanAmount,
        comment: cleanComment,
        staffId: input.staff.id,
        staffName: input.staff.fullName || 'Сотрудник',
        createdAt: new Date().toISOString(),
        syncedToServer,
      };

      const current = loadCashOutOperations();
      persistCashOutOperations([created, ...current]);
      recordStaffAudit({
        actorName: input.staff.fullName || input.staff.email,
        actorRole: input.staff.role,
        category: 'module_config',
        summary: `${categoryLabel} ${cleanAmount} ₽ (${opCode}, смена ${input.shift.num || input.shift.id}${syncedToServer ? '' : ', офлайн'})`,
      });
      return created;
    },
    { kind: 'cash_out', onDuplicate: 'return-cached' },
  );
}

export async function cancelCashOutOperation(params: {
  record: CashOutOperationRecord;
  shift: ShiftRecord | null;
  staff: StaffProfile;
}): Promise<void> {
  const { record, shift, staff } = params;

  if (
    record.syncedToServer &&
    shift &&
    shift.status === 'open' &&
    shift.id === record.shiftId &&
    canPerformCashOut(staff)
  ) {
    const serverHasOp = (shift.manualOps ?? []).some(
      (op) =>
        op.type === 'cashout' &&
        extractOpCodeFromServerNote(op.note) === record.opCode.toUpperCase(),
    );
    if (serverHasOp) {
      try {
        await performCashOperationAction({
          pointId: record.locationId,
          shiftId: shift.id,
          kind: 'in',
          amount: record.amount,
          note: `Отмена операции ${record.opCode} (${record.categoryLabel})`,
          requestId: generateUuid(),
        });
      } catch (err) {
        const classified = classifyOutboxServerError(err);
        if (classified.category === 'auth' || classified.category === 'conflict') {
          throw err;
        }
      }
    }
  }

  const current = loadCashOutOperations();
  const next = current.filter((r) => r.id !== record.id);
  persistCashOutOperations(next);
  recordStaffAudit({
    actorName: staff.fullName || staff.email,
    actorRole: staff.role,
    category: 'module_config',
    summary: `Отмена операции ${record.opCode} (${record.categoryLabel}, ${record.amount} ₽)`,
  });
}

/**
 * Реактивный хук чтения операций инкассации/расходов и реального остатка наличных в ящике текущей смены.
 */
export function useShiftCashOutSummary(
  shift: ShiftRecord | null | undefined,
  locationId?: string | null,
): {
  summary: ShiftDrawerCashSummary;
  allOperations: CashOutOperationRecord[];
  reload: () => void;
} {
  const [allOperations, setAllOperations] = useState<CashOutOperationRecord[]>(() =>
    loadCashOutOperations(),
  );

  const reload = useCallback(() => {
    setAllOperations(loadCashOutOperations());
  }, []);

  useEffect(() => {
    const handleSync = () => setAllOperations(loadCashOutOperations());
    window.addEventListener(CASH_OUT_OPS_UPDATED_EVENT, handleSync);
    window.addEventListener('storage', handleSync);
    window.addEventListener('crm-config-backup-applied', handleSync);
    return () => {
      window.removeEventListener(CASH_OUT_OPS_UPDATED_EVENT, handleSync);
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('crm-config-backup-applied', handleSync);
    };
  }, []);

  const summary = useMemo(
    () => computeShiftDrawerSummary(shift, allOperations, locationId),
    [shift, allOperations, locationId],
  );

  return { summary, allOperations, reload };
}
