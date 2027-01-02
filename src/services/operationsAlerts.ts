import type {
  PreorderEffectiveStatusKey,
  PreorderRecord,
  RepairRecord,
  RepairStatusKey,
  StockRow,
} from '../api/types';

export interface StaleRepairAlertItem {
  repair: RepairRecord;
  daysElapsed: number;
  kind: 'in_progress_overdue' | 'ready_unclaimed';
}

export interface MatchedPreorderStockAlertItem {
  preorder: PreorderRecord;
  matchedStockRows: StockRow[];
  totalAvailableQty: number;
}

export interface OperationsControlAlerts {
  staleInProgressRepairs: StaleRepairAlertItem[];
  unclaimedReadyRepairs: StaleRepairAlertItem[];
  matchedPreordersInStock: MatchedPreorderStockAlertItem[];
  totalAlertsCount: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const CLOSED_REPAIR_STATUSES = new Set<string>([
  'done' satisfies RepairStatusKey,
  'cancel' satisfies RepairStatusKey,
  'issued',
  'cancelled',
  'completed',
]);

const CLOSED_PREORDER_STATUSES = new Set<string>([
  'done' satisfies PreorderEffectiveStatusKey,
  'cancelled' satisfies PreorderEffectiveStatusKey,
  'issued',
  'completed',
]);

function normalizeMatchText(raw: string | null | undefined): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/giu, ' ')
    .trim();
}

function getAgeInDays(isoDate: string | null | undefined, nowMs: number): number {
  if (!isoDate) return 0;
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts) || ts > nowMs) return 0;
  return Math.floor((nowMs - ts) / DAY_MS);
}

/**
 * Вычисляет операционные сигналы контроля для дашборда:
 * 1) Ремонты в работе дольше `inProgressThresholdDays` (по умолчанию 3 дня)
 * 2) Готовые ремонты, которые клиент не забирает дольше `readyUnclaimedDays` (по умолчанию 7 дней)
 * 3) Активные предзаказы, по которым на складе уже есть свободные устройства (`qty > 0`)
 */
export function computeOperationsControlAlerts(params: {
  repairs: readonly RepairRecord[];
  preorders: readonly PreorderRecord[];
  stockRows: readonly StockRow[];
  nowMs?: number;
  inProgressThresholdDays?: number;
  readyUnclaimedDays?: number;
}): OperationsControlAlerts {
  const nowMs = params.nowMs ?? Date.now();
  const inProgressThreshold = params.inProgressThresholdDays ?? 3;
  const readyUnclaimedThreshold = params.readyUnclaimedDays ?? 7;

  const staleInProgressRepairs: StaleRepairAlertItem[] = [];
  const unclaimedReadyRepairs: StaleRepairAlertItem[] = [];

  for (const rep of params.repairs) {
    const status = String(rep.status ?? '').trim().toLowerCase();
    if (!status || CLOSED_REPAIR_STATUSES.has(status)) {
      continue;
    }

    if (status === 'ready') {
      const daysReady = getAgeInDays(rep.readyAt || rep.createdAt, nowMs);
      if (daysReady >= readyUnclaimedThreshold) {
        unclaimedReadyRepairs.push({
          repair: rep,
          daysElapsed: daysReady,
          kind: 'ready_unclaimed',
        });
      }
      continue;
    }

    const daysInWork = getAgeInDays(rep.createdAt, nowMs);
    if (daysInWork >= inProgressThreshold) {
      staleInProgressRepairs.push({
        repair: rep,
        daysElapsed: daysInWork,
        kind: 'in_progress_overdue',
      });
    }
  }

  staleInProgressRepairs.sort((a, b) => b.daysElapsed - a.daysElapsed);
  unclaimedReadyRepairs.sort((a, b) => b.daysElapsed - a.daysElapsed);

  const availableStock = params.stockRows
    .filter((row) => (Number(row.qty) || 0) > 0 && String(row.status ?? 'in_stock') === 'in_stock')
    .map((row) => ({
      row,
      normName: normalizeMatchText(
        [row.model, row.brand, row.memory, row.color].filter(Boolean).join(' '),
      ),
    }));

  const matchedPreordersInStock: MatchedPreorderStockAlertItem[] = [];

  for (const preorder of params.preorders) {
    const status = String(preorder.status ?? '').trim().toLowerCase();
    if (!status || CLOSED_PREORDER_STATUSES.has(status)) {
      continue;
    }

    const availableUnitIds = new Set(
      (preorder.availableUnits ?? []).map((u) => u.unitId).filter(Boolean),
    );

    let matchedRows: StockRow[] = [];
    if (availableUnitIds.size > 0) {
      matchedRows = availableStock
        .filter((item) => item.row.unitId != null && availableUnitIds.has(item.row.unitId))
        .map((item) => item.row);
    }

    if (matchedRows.length === 0) {
      const wantedRaw = [
        preorder.displayModelName || preorder.productName,
        preorder.memory,
        preorder.color,
      ]
        .filter(Boolean)
        .join(' ');
      const wantedNorm = normalizeMatchText(wantedRaw);
      if (wantedNorm.length >= 4) {
        const tokens = wantedNorm.split(' ').filter((t) => t.length >= 2);
        if (tokens.length > 0) {
          matchedRows = availableStock
            .filter((item) => tokens.every((tok) => item.normName.includes(tok)))
            .map((item) => item.row);
        }
      }
    }

    const totalAvailableQty =
      matchedRows.length > 0
        ? matchedRows.reduce((sum, r) => sum + (Number(r.qty) || 0), 0)
        : Math.max(0, Number(preorder.availableStockQty) || 0);

    if (totalAvailableQty > 0) {
      matchedPreordersInStock.push({
        preorder,
        matchedStockRows: matchedRows,
        totalAvailableQty,
      });
    }
  }

  return {
    staleInProgressRepairs,
    unclaimedReadyRepairs,
    matchedPreordersInStock,
    totalAlertsCount:
      staleInProgressRepairs.length +
      unclaimedReadyRepairs.length +
      matchedPreordersInStock.length,
  };
}
