const rubFormatterInt = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 0,
});

const rubFormatterFrac = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function toKopeks(value: number | string | null | undefined): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value * 100) : 0;
  }
  const raw = String(value ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(',', '.');
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

export function fromKopeks(kopeks: number): number {
  if (!Number.isFinite(kopeks)) return 0;
  return Math.round(kopeks) / 100;
}

export function formatMoney(value: number | null | undefined): string {
  const kopeks = toKopeks(value ?? 0);
  const formatted =
    kopeks % 100 === 0
      ? rubFormatterInt.format(kopeks / 100)
      : rubFormatterFrac.format(kopeks / 100);
  return `${formatted}\u00A0₽`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '—';
  return new Date(ts).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const trimmed = String(iso).trim();
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    return `${dateOnlyMatch[3]}.${dateOnlyMatch[2]}.${dateOnlyMatch[1]}`;
  }
  const ts = Date.parse(trimmed);
  if (Number.isNaN(ts)) return '—';
  return new Date(ts).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function extractPhone10(maskedOrRaw: string | null | undefined): string {
  const digits = String(maskedOrRaw ?? '').replace(/\D+/g, '');
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    return digits.slice(1);
  }
  if (digits.length === 10) {
    return digits;
  }
  return '';
}

export function formatPhoneDisplay(raw: string | null | undefined): string {
  const key = extractPhone10(raw);
  if (key.length !== 10) return String(raw ?? '').trim();
  return `+7 (${key.slice(0, 3)}) ${key.slice(3, 6)}-${key.slice(6, 8)}-${key.slice(8, 10)}`;
}

export function cleanImeiDigits(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D+/g, '').slice(0, 15);
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => {
    const n = Number(c);
    const rnd =
      typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
        ? crypto.getRandomValues(new Uint8Array(1))[0]
        : Math.floor(Math.random() * 256);
    return (n ^ ((rnd & 15) >> (n / 4))).toString(16);
  });
}
