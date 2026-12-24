/**
 * Классификатор отсканированных кодов (EAN-13 / UPC-A, Apple & Samsung MPN, IMEI, S/N)
 * и строгий валидатор контрольной цифры 15-значного IMEI по алгоритму Луна (Luhn).
 */

export type BarcodeCodeType = 'imei' | 'ean' | 'mpn' | 'serial' | 'unknown';

export interface ClassifiedBarcode {
  type: BarcodeCodeType;
  /** Очищенное каноническое значение кода */
  value: string;
  /** Исходная строка со сканера или из буфера обмена */
  raw: string;
  /** Первые 8 цифр TAC (только для type === 'imei') */
  tac?: string;
  /** Результат проверки контрольной цифры по алгоритму Луна (только для type === 'imei') */
  luhnValid?: boolean;
}

const RU_SCANNER_TO_EN: Readonly<Record<string, string>> = {
  й: 'Q', ц: 'W', у: 'E', к: 'R', е: 'T', н: 'Y', г: 'U', ш: 'I', щ: 'O', з: 'P',
  ф: 'A', ы: 'S', в: 'D', а: 'F', п: 'G', р: 'H', о: 'J', л: 'K', д: 'L',
  я: 'Z', ч: 'X', с: 'C', м: 'V', и: 'B', т: 'N', ь: 'M',
};

/**
 * Строгая проверка 15-значного IMEI по алгоритму Луна (ISO/IEC 7812 / 3GPP TS 23.003).
 */
export function isValidImeiLuhn(imei: string): boolean {
  const trimmed = String(imei ?? '').trim();
  if (!/^\d{15}$/.test(trimmed)) {
    return false;
  }

  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let digit = trimmed.charCodeAt(i) - 48;
    // Для 15-значного IMEI удваиваются нечётные индексы (1, 3, 5, ..., 13 — каждая вторая цифра слева)
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
  }

  return sum % 10 === 0;
}

function normalizeScannerAscii(input: string): string {
  // Убираем невидимые управляющие символы сканеров (GS, RS, EOT, ZWSP, BOM)
  const printable = String(input ?? '').replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]+/g, '').trim();
  if (!printable) return '';

  // Сначала срезаем текстовые префиксы этикеток (включая русские «С/Н:», «ИМЕЙ:»)
  const withoutLabel = printable
    .replace(
      /^(?:(?:imei\s*[12]?|имей\s*[12]?|s\/n|с\/н|sn|сн|mpn|p\/n|part\s*(?:no\.?|number)?|ean|upc|gtin|ser(?:ial)?(?:\s*no\.?|\s*number)?)\s*[:#\-=]?\s*)/i,
      '',
    )
    .trim();

  // Если сканер работал при включённой русской раскладке ОС (без пробелов внутри токена) — транслитерируем по клавишам
  const converted = !/\s/.test(withoutLabel) && /[а-яё]/i.test(withoutLabel)
    ? Array.from(withoutLabel)
        .map((ch) => RU_SCANNER_TO_EN[ch.toLowerCase()] ?? ch)
        .join('')
    : withoutLabel;

  return converted.toUpperCase();
}

function tryNormalizeAppleMpn(candidate: string): string | null {
  // Убираем пробелы и дефисы, но оставляем прямой слэш для регионального суффикса /A, /B
  let compact = candidate.replace(/[\s\-–—]+/g, '');
  // Штрихкод коробки Apple (Code 128) предваряет Part Number префиксом "1P" (например, 1PMYND3ZP/A)
  if (compact.startsWith('1P') && compact.length >= 9) {
    const stripped = compact.slice(2);
    if (/^[MFNP35][A-Z0-9]{4}[A-Z]{1,2}(?:\/[A-Z0-9])?$/.test(stripped)) {
      compact = stripped;
    }
  }

  // Классический Apple Part Number с суффиксом /A (MYND3ZP/A, MTUX3LL/A, MC8K4CH/A, MU793RU/A, MD0G4ZP/A)
  if (/^[MFNP35][A-Z0-9]{4}[A-Z]{1,2}\/[A-Z0-9]$/.test(compact)) {
    return compact;
  }

  // Вариант без слэша, если сканер/пользователь опустил "/A", но сохранил 5-символьную базу Apple MPN (буква M/F/N/P + 3 алфавитно-цифровых + цифра поколения + 2 буквы региона + A)
  if (/^[MFNP][A-Z0-9]{3}\d[A-Z]{1,2}A$/.test(compact) && (compact.length === 7 || compact.length === 8)) {
    return `${compact.slice(0, -1)}/${compact.slice(-1)}`;
  }

  return null;
}

function tryNormalizeSamsungMpn(candidate: string): string | null {
  let cleaned = candidate.replace(/\s+/g, '');
  if (cleaned.startsWith('1P') && /^1PSM[-]?[A-Z]\d{3}/i.test(cleaned)) {
    cleaned = cleaned.slice(2);
  }

  // Формат Samsung: SM-S928B/DS, SM-S928BZKDSER, SM-A556EZKACAU, SM-F956BZSDSER, SM-R630NZAA
  const match = cleaned.match(/^SM-?([A-Z]\d{3}[A-Z0-9/\-]{0,14})$/);
  if (!match) return null;

  const rest = match[1].replace(/^-+|-+$/g, '');
  return `SM-${rest}`;
}

/**
 * Классифицирует отсканированный или введённый код:
 * - 'imei': ровно 15 цифр (+ tac и проверка Luhn)
 * - 'ean': 12–13 цифр (UPC-A / EAN-13 штрихкод коробки)
 * - 'mpn': Part Number производителя (Apple MYND3ZP/A, Samsung SM-S928B...)
 * - 'serial': серийный номер Apple / Dyson (10 или 12 алфавитно-цифровых символов)
 * - 'unknown': всё остальное
 */
export function classifyScannedCode(raw: string): ClassifiedBarcode {
  const rawStr = String(raw ?? '');
  const normalized = normalizeScannerAscii(rawStr);

  if (!normalized) {
    return { type: 'unknown', value: '', raw: rawStr };
  }

  // 1. Проверка чисто цифровых кодов (допускаются пробелы, дефисы, тире между группами цифр)
  if (/^[\d\s\-–—]+$/.test(normalized)) {
    const digits = normalized.replace(/\D+/g, '');

    if (digits.length === 15) {
      return {
        type: 'imei',
        value: digits,
        raw: rawStr,
        tac: digits.slice(0, 8),
        luhnValid: isValidImeiLuhn(digits),
      };
    }

    if (digits.length === 12 || digits.length === 13) {
      return {
        type: 'ean',
        value: digits,
        raw: rawStr,
      };
    }

    // GTIN-14 с ведущим нулём транспортной упаковки (0 + 13 цифр EAN-13)
    if (digits.length === 14 && digits.startsWith('0')) {
      return {
        type: 'ean',
        value: digits.slice(1),
        raw: rawStr,
      };
    }
  }

  // 2. Проверка Part Number / MPN (Apple вида MYND3ZP/A или 1PMYND3ZP/A, Samsung вида SM-S928B...)
  const samsungMpn = tryNormalizeSamsungMpn(normalized);
  if (samsungMpn) {
    return {
      type: 'mpn',
      value: samsungMpn,
      raw: rawStr,
    };
  }

  const appleMpn = tryNormalizeAppleMpn(normalized);
  if (appleMpn) {
    return {
      type: 'mpn',
      value: appleMpn,
      raw: rawStr,
    };
  }

  // 3. Проверка серийного номера Apple / Dyson (10 или 12 алфавитно-цифровых символов, плюс штрихкод коробки с ведущим 'S')
  let alnum = normalized.replace(/[\s\-–—]+/g, '');
  if (/^1P[A-Z0-9]{10,12}$/.test(alnum)) {
    alnum = alnum.slice(2);
  } else if (
    alnum.startsWith('S') &&
    (alnum.length === 11 || alnum.length === 13) &&
    /^[A-Z0-9]+$/.test(alnum) &&
    /[A-Z]/.test(alnum.slice(1)) &&
    /\d/.test(alnum.slice(1))
  ) {
    // На коробках Apple штрихкод серийного номера кодируется с префиксом GS1/AIM 'S' + 10 (или 12) символов S/N
    alnum = alnum.slice(1);
  }

  if (
    (alnum.length === 10 || alnum.length === 12) &&
    /^[A-Z0-9]+$/.test(alnum) &&
    /[A-Z]/.test(alnum)
  ) {
    return {
      type: 'serial',
      value: alnum,
      raw: rawStr,
    };
  }

  return {
    type: 'unknown',
    value: alnum || normalized,
    raw: rawStr,
  };
}
