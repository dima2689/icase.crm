import { kopeksToMoneyExact, moneyToKopeksExact } from '../money/cashMath';

const rubFormatterInt = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 0,
});

const rubFormatterFrac = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function parseStrictFiniteNumber(value: unknown): number | null {
  if (value === undefined || value === null || typeof value === 'boolean') {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[\s\u00A0\u202F]+/g, '').replace(',', '.');
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function toKopeks(value: number | string | null | undefined): number {
  const num = parseStrictFiniteNumber(value);
  return num !== null ? moneyToKopeksExact(num) : 0;
}

export function fromKopeks(kopeks: number): number {
  return kopeksToMoneyExact(kopeks);
}

/**
 * Безопасное форматирование денежной суммы (₽).
 * На любых битых данных (`undefined`, `null`, `NaN`, `Infinity`, `""`, нечисловая строка)
 * возвращает аккуратный прочерк `'—'` — никогда не выводит `NaN ₽` или `undefined`.
 */
export function formatMoney(value: unknown): string {
  const num = parseStrictFiniteNumber(value);
  if (num === null) return '—';
  const kopeks = moneyToKopeksExact(num);
  const normalizedKopeks = Object.is(kopeks, -0) ? 0 : kopeks;
  const exactRub = kopeksToMoneyExact(normalizedKopeks);
  const formatted =
    normalizedKopeks % 100 === 0
      ? rubFormatterInt.format(exactRub)
      : rubFormatterFrac.format(exactRub);
  return `${formatted}\u00A0₽`;
}

/**
 * Безопасное форматирование процентов.
 * На любых битых входных данных возвращает `'—'`.
 */
export function formatPercent(
  value: unknown,
  options?: { decimals?: number; signed?: boolean },
): string {
  const num = parseStrictFiniteNumber(value);
  if (num === null) return '—';
  const decimals = Math.max(0, Math.min(4, options?.decimals ?? 1));
  const rounded = Number(num.toFixed(decimals));
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const prefix = options?.signed && normalized > 0 ? '+' : '';
  const text = Number.isInteger(normalized)
    ? String(normalized)
    : normalized.toFixed(decimals).replace(/\.?0+$/, '');
  return `${prefix}${text}%`;
}

export function isValidDateValue(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

export function parseSafeDate(raw: unknown): Date | null {
  if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') {
    return null;
  }
  if (raw instanceof Date) {
    return !Number.isNaN(raw.getTime()) ? raw : null;
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    const d = new Date(raw);
    return !Number.isNaN(d.getTime()) ? d : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const d = new Date(trimmed);
    return !Number.isNaN(d.getTime()) ? d : null;
  }
  return null;
}

/**
 * Безопасное форматирование даты (`ДД.ММ.ГГГГ`) или даты-времени.
 * На любых невалидных входных данных возвращает `'—'` (никогда не `'Invalid Date'`).
 */
export function formatDate(
  input: unknown,
  options?: { includeTime?: boolean },
): string {
  if (options?.includeTime) {
    return formatDateTime(input);
  }
  return formatDateShort(input);
}

export function formatDateTime(iso: unknown): string {
  const d = parseSafeDate(iso);
  if (!d) return '—';
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateShort(iso: unknown): string {
  if (typeof iso === 'string') {
    const trimmed = iso.trim();
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dateOnlyMatch) {
      const year = Number(dateOnlyMatch[1]);
      const month = Number(dateOnlyMatch[2]);
      const day = Number(dateOnlyMatch[3]);
      const probe = new Date(Date.UTC(year, month - 1, day));
      if (
        !Number.isNaN(probe.getTime()) &&
        probe.getUTCFullYear() === year &&
        probe.getUTCMonth() === month - 1 &&
        probe.getUTCDate() === day
      ) {
        return `${dateOnlyMatch[3]}.${dateOnlyMatch[2]}.${dateOnlyMatch[1]}`;
      }
      return '—';
    }
  }
  const d = parseSafeDate(iso);
  if (!d) return '—';
  return d.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Гарантирует 100% валидный массив опций для Mantine v7 `Select` / `MultiSelect` / `SegmentedControl`:
 * - приводит `value` строго к `String(...)`,
 * - отфильтровывает пустые значения (`""`),
 * - дедуплицирует элементы по `value` (раз и навсегда исключая падение Combobox при дублях ID).
 */
export function dedupeSelectOptions<
  T extends { value: string | number | null | undefined; label?: string },
>(
  items: readonly T[],
): Array<Omit<T, 'value' | 'label'> & { value: string; label: string }> {
  const seen = new Set<string>();
  const out: Array<Omit<T, 'value' | 'label'> & { value: string; label: string }> = [];
  for (const item of items) {
    if (!item) continue;
    const val = item.value === null || item.value === undefined ? '' : String(item.value).trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    const label =
      item.label !== undefined && item.label !== null && String(item.label).trim() !== ''
        ? String(item.label)
        : val;
    out.push({
      ...item,
      value: val,
      label,
    });
  }
  return out;
}
