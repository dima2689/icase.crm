export type StockAgeStatus = 'fresh' | 'aging' | 'dead';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Вычисляет количество полных дней с даты поступления/создания позиции на складе до текущего момента.
 * Возвращает null, если дата не задана или некорректна.
 */
export function getDaysInStock(
  receivedAt?: string | null,
  nowDate: Date = new Date()
): number | null {
  if (!receivedAt || !String(receivedAt).trim()) return null;

  const parsed = new Date(receivedAt);
  const ts = parsed.getTime();
  if (!Number.isFinite(ts)) return null;

  const diffMs = nowDate.getTime() - ts;
  if (diffMs < 0) return 0;

  return Math.floor(diffMs / MS_PER_DAY);
}

/**
 * Определяет статус залежалости остатка с учётом настраиваемых порогов раздела «Склад»:
 * - < warningDays (по умолчанию 30 дней, или null) -> 'fresh'
 * - warningDays .. (criticalDays - 1) -> 'aging' (оранжевый бейдж)
 * - >= criticalDays (по умолчанию 60 дней) -> 'dead' (красный бейдж)
 */
export function getStockAgeStatus(
  days: number | null,
  warningDays = 30,
  criticalDays = 60,
): StockAgeStatus {
  const safeWarning = Number.isFinite(warningDays) && warningDays > 0 ? warningDays : 30;
  const safeCritical =
    Number.isFinite(criticalDays) && criticalDays > safeWarning
      ? criticalDays
      : Math.max(safeWarning + 1, 60);

  if (days == null || !Number.isFinite(days) || days < safeWarning) {
    return 'fresh';
  }
  if (days >= safeCritical) {
    return 'dead';
  }
  return 'aging';
}

export function formatDaysInStock(days: number | null): string {
  if (days == null || !Number.isFinite(days)) return '—';
  if (days === 0) return 'Сегодня';
  return `${days} дн.`;
}
