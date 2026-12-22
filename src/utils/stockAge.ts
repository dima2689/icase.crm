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
 * Определяет статус залежалости остатка:
 * - < 30 дней (или null) -> 'fresh' (свежий остаток)
 * - 30..59 дней -> 'aging' (оранжевый бейдж 30+ дн.)
 * - >= 60 дней -> 'dead' (красный бейдж 60+ дн.)
 */
export function getStockAgeStatus(days: number | null): StockAgeStatus {
  if (days == null || !Number.isFinite(days) || days < 30) {
    return 'fresh';
  }
  if (days >= 60) {
    return 'dead';
  }
  return 'aging';
}

export function formatDaysInStock(days: number | null): string {
  if (days == null || !Number.isFinite(days)) return '—';
  if (days === 0) return 'Сегодня';
  return `${days} дн.`;
}
