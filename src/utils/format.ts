export {
  dedupeSelectOptions,
  formatDate,
  formatDateShort,
  formatDateTime,
  formatMoney,
  formatPercent,
  fromKopeks,
  isValidDateValue,
  parseSafeDate,
  toKopeks,
} from '../core/format';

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
