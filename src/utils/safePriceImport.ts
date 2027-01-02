/**
 * Защита импорта прайс-листов поставщиков от битых кодировок, разных разделителей и опасных опечаток в ценах:
 * 1. Автоопределение кодировки `UTF-8` (с BOM и без BOM) и автоматический откат на `Windows-1251` (1С / Excel RU)
 *    при обнаружении символов замены `\uFFFD` или битых байтовых последовательностей кириллицы.
 * 2. Автоопределение разделителя CSV (`;`, `,`, `\t`) с учётом экранированных кавычек.
 * 3. Безопасная очистка строк с ценами (`"74 990 ₽"` -> `74990`, `"0 ₽"` -> `0`).
 * 4. Защита от опечатки в прайсе: блокировка автоматической перезаписи товара, если новая розничная цена
 *    упала более чем на заданный процент от текущей розничной цены ИЛИ равна `0 ₽`, до явного подтверждения галочкой.
 */

export type SafeCsvEncoding = 'UTF-8' | 'windows-1251';
export type SafeCsvDelimiter = ';' | ',' | '\t';

export const DANGEROUS_PRICE_DROP_RATIO = 0.4;

export interface DecodedPriceBufferResult {
  text: string;
  detectedEncoding: SafeCsvEncoding;
  hadUtf8Bom: boolean;
}

/**
 * Декодирует бинарный буфер CSV/TXT-прайса:
 * - снимает UTF-8 BOM (`EF BB BF` / `\uFEFF`);
 * - при `preferredEncoding = 'windows-1251'` сразу декодирует в `windows-1251`;
 * - при `preferredEncoding = 'auto'` или `'UTF-8'` проверяет декодированный UTF-8 на наличие `\uFFFD`
 *   (битые байты кириллицы из 1С/Excel) и автоматически переключается на `windows-1251`.
 */
export function decodePriceCsvBuffer(
  input: ArrayBuffer | Uint8Array,
  preferredEncoding: 'auto' | SafeCsvEncoding = 'auto',
): DecodedPriceBufferResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const hadUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const payload = hadUtf8Bom ? bytes.subarray(3) : bytes;

  if (preferredEncoding === 'windows-1251' && !hadUtf8Bom) {
    const winDecoder = new TextDecoder('windows-1251');
    return {
      text: winDecoder.decode(payload).replace(/^\uFEFF/, ''),
      detectedEncoding: 'windows-1251',
      hadUtf8Bom: false,
    };
  }

  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
  const utf8Text = utf8Decoder.decode(payload).replace(/^\uFEFF/, '');

  if (!utf8Text.includes('\uFFFD')) {
    return {
      text: utf8Text,
      detectedEncoding: 'UTF-8',
      hadUtf8Bom,
    };
  }

  // Автоматический фолбэк на Windows-1251 при обнаружении битых не-UTF-8 байт кириллицы
  try {
    const winDecoder = new TextDecoder('windows-1251');
    return {
      text: winDecoder.decode(payload).replace(/^\uFEFF/, ''),
      detectedEncoding: 'windows-1251',
      hadUtf8Bom: false,
    };
  } catch {
    return {
      text: utf8Text,
      detectedEncoding: 'UTF-8',
      hadUtf8Bom,
    };
  }
}

function countDelimiterOutsideQuotes(line: string, delimiter: SafeCsvDelimiter): number {
  let inQuotes = false;
  let count = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && ch === delimiter) {
      count += 1;
    }
  }
  return count;
}

/**
 * Автоматически определяет разделитель колонок (`;`, `,`, `\t`) по первым непустым строкам файла.
 */
export function detectSafeCsvDelimiter(csvText: string): SafeCsvDelimiter {
  const sampleLines = String(csvText ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 10);

  if (sampleLines.length === 0) return ';';

  const candidates: readonly SafeCsvDelimiter[] = [';', '\t', ','];
  let bestDelimiter: SafeCsvDelimiter = ';';
  let bestScore = -1;

  for (const cand of candidates) {
    const counts = sampleLines.map((line) => countDelimiterOutsideQuotes(line, cand));
    const nonZeroLines = counts.filter((c) => c > 0);
    if (nonZeroLines.length === 0) continue;

    const total = counts.reduce((acc, c) => acc + c, 0);
    const allConsistent =
      counts.length > 1 && counts.every((c) => c > 0 && c === counts[0]);
    const score = total * 10 + nonZeroLines.length * 5 + (allConsistent ? 100 : 0);

    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = cand;
    }
  }

  return bestDelimiter;
}

/**
 * Очищает и парсит цену из строки прайс-листа:
 * `"74 990 ₽"` -> `74990`, `"84,990.00"` -> `84990`, `"74 990,50 руб."` -> `74990.5`, `"0 ₽"` -> `0`.
 */
export function sanitizePriceCellValue(
  raw: string | number | null | undefined,
): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : null;
  }

  const str = String(raw)
    .replace(/[\u00A0\u202F\s]+/g, '')
    .replace(/[₽$€£]/g, '')
    .replace(/руб\.?|р\.?$/gi, '')
    .trim();

  if (!str) return null;

  const cleaned = str.replace(/[^0-9.,-]/g, '');
  if (!cleaned || !/\d/.test(cleaned)) return null;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastDot > lastComma) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    }
  } else if (hasComma) {
    if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
}

export interface DangerousPriceDropCheck {
  isDangerous: boolean;
  reason: 'zero_price' | 'steep_drop' | null;
  dropPercent: number;
  warningMessage: string | null;
}

/**
 * Проверяет новую розничную цену на критическую опечатку поставщика:
 * - цена равна `0 ₽` (`<= 0`);
 * - цена упала более чем на `maxDropRatio` (по умолчанию `40%`) относительно текущей розничной цены в CRM.
 */
export function evaluateDangerousPriceDrop(
  oldRetailPrice: number,
  newRetailPrice: number | null | undefined,
  maxDropRatio: number = DANGEROUS_PRICE_DROP_RATIO,
): DangerousPriceDropCheck {
  if (newRetailPrice == null || !Number.isFinite(newRetailPrice)) {
    return {
      isDangerous: false,
      reason: null,
      dropPercent: 0,
      warningMessage: null,
    };
  }

  if (newRetailPrice <= 0) {
    return {
      isDangerous: true,
      reason: 'zero_price',
      dropPercent: oldRetailPrice > 0 ? 100 : 0,
      warningMessage: 'Цена 0 ₽ — возможна ошибка в прайсе (требуется подтверждение)',
    };
  }

  const safeRatio =
    Number.isFinite(maxDropRatio) && maxDropRatio > 0 && maxDropRatio <= 1
      ? maxDropRatio
      : DANGEROUS_PRICE_DROP_RATIO;

  if (oldRetailPrice > 0 && newRetailPrice < oldRetailPrice) {
    const ratio = (oldRetailPrice - newRetailPrice) / oldRetailPrice;
    const dropPercent = Math.round(ratio * 1000) / 10;
    if (ratio > safeRatio) {
      const limitPct = Math.round(safeRatio * 100);
      return {
        isDangerous: true,
        reason: 'steep_drop',
        dropPercent,
        warningMessage: `Падение цены −${Math.round(ratio * 100)}% (> ${limitPct}%) — проверьте опечатку`,
      };
    }
    return {
      isDangerous: false,
      reason: null,
      dropPercent,
      warningMessage: null,
    };
  }

  return {
    isDangerous: false,
    reason: null,
    dropPercent: 0,
    warningMessage: null,
  };
}
