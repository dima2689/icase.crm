import {
  stripAppleFactorySerialPrefix,
  stripFactoryMpnPrefix,
  stripScannerControlChars,
} from '../core/scanner/cleanHardwareScan';
import { convertRuToEnKeymap } from './scannerNormalizer';
/**
 * Классификатор отсканированных кодов (EAN-13 / UPC-A, Apple & Samsung MPN, IMEI, S/N, eSIM EID)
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

/**
 * Распознаёт 32-значный идентификатор eSIM EID на коробках Apple / Samsung (`89...`, 32 цифры),
 * который часто расположен над штрихкодом IMEI и случайно захватывается лучом сканера.
 */
export function isEsimEidBarcode(raw: string | null | undefined): boolean {
  const printable = stripScannerControlChars(raw);
  if (!printable) return false;

  const withoutLabel = printable
    .replace(/^(?:(?:eid|еид)\s*[:#\-=]?\s*)/i, '')
    .trim();

  if (!/^[\d\s\-–—]+$/.test(withoutLabel)) return false;
  const digits = withoutLabel.replace(/\D+/g, '');
  return digits.length === 32 && digits.startsWith('89');
}

function normalizeScannerAscii(input: string): string {
  // Убираем невидимые управляющие символы сканеров (GS, RS, EOT, Tab, \r, \n, ZWSP, BOM)
  const printable = stripScannerControlChars(input);
  if (!printable) return '';

  // Срезаем текстовые префиксы этикеток (включая «IMEI/MEID», «(S) Serial No.», русские «С/Н:», «ИМЕЙ:»)
  const withoutLabel = printable
    .replace(
      /^(?:(?:\(s\)\s*)?(?:imei(?:\s*\/\s*meid)?\s*[12]?|имей\s*[12]?|meid|s\/n|с\/н|sn|сн|mpn|p\/n|part\s*(?:no\.?|number)?|ean|upc|gtin|ser(?:ial)?(?:\s*no\.?|\s*number)?)\s*[:#\-=]?\s*)/i,
      '',
    )
    .trim();

  // Если сканер работал при включённой русской раскладке ОС — транслитерируем ЙЦУКЕН -> QWERTY
  if (!/\s/.test(withoutLabel) && /[а-яё№]/i.test(withoutLabel)) {
    return convertRuToEnKeymap(withoutLabel);
  }
  return withoutLabel.toUpperCase();
}

function tryNormalizeAppleMpn(candidate: string): string | null {
  // Убираем пробелы и дефисы, но оставляем прямой слэш для регионального суффикса /A, /B
  let compact = candidate.replace(/[\s\-–—]+/g, '');
  // Штрихкод коробки Apple (Code 128) предваряет Part Number префиксом "1P" (например, 1PMYND3ZP/A, 1PMTUW3LL/A)
  if (compact.startsWith('1P') && compact.length >= 7) {
    const stripped = stripFactoryMpnPrefix(compact, true);
    if (/^[MFNP35][A-Z0-9]{4}[A-Z]{1,2}(?:\/[A-Z0-9])?$/.test(stripped)) {
      compact = stripped;
    }
  }

  // Классический Apple Part Number с суффиксом /A (MYND3ZP/A, MTUX3LL/A, MC8K4CH/A, MU793RU/A, MD0G4ZP/A)
  if (/^[MFNP35][A-Z0-9]{4}[A-Z]{1,2}\/[A-Z0-9]$/.test(compact)) {
    return compact;
  }

  // Вариант без слэша, если сканер/пользователь опустил "/A", но сохранил 5-символьную базу Apple MPN
  if (
    /^[MFNP][A-Z0-9]{3}\d[A-Z]{1,2}A$/.test(compact) &&
    (compact.length === 7 || compact.length === 8)
  ) {
    return `${compact.slice(0, -1)}/${compact.slice(-1)}`;
  }

  return null;
}

function tryNormalizeSamsungMpn(candidate: string): string | null {
  let cleaned = candidate.replace(/\s+/g, '');
  if (cleaned.startsWith('1P') && /^1PSM[-]?[A-Z]\d{3}/i.test(cleaned)) {
    cleaned = stripFactoryMpnPrefix(cleaned, true);
  }

  // Формат Samsung: SM-S928B/DS, SM-S928BZKDSER, SM-A556EZKACAU, SM-F956BZSDSER, SM-R630NZAA
  const match = cleaned.match(/^SM-?([A-Z]\d{3}[A-Z0-9/\-]{0,14})$/);
  if (!match) return null;

  const rest = match[1].replace(/^-+|-+$/g, '');
  return `SM-${rest}`;
}

/**
 * Приводит 12-значный UPC-A, 13-значный EAN-13 и 14-значный GTIN-14 с ведущим нулём
 * к единому 13-значному каноническому GTIN-13 (например `194252099469` -> `0194252099469`).
 */
export function canonicalizeEanOrUpc(raw: string | null | undefined): string | null {
  const cleaned = stripScannerControlChars(raw);
  if (!cleaned || !/^[\d\s\-–—]+$/.test(cleaned)) return null;
  const digits = cleaned.replace(/\D+/g, '');
  if (digits.length === 12) {
    return `0${digits}`;
  }
  if (digits.length === 13) {
    return digits;
  }
  if (digits.length === 14 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return null;
}

/**
 * Классифицирует отсканированный или введённый код:
 * - 'imei': ровно 15 цифр (+ tac и проверка Luhn)
 * - 'ean': 12–13 цифр (UPC-A / EAN-13 штрихкод коробки)
 * - 'mpn': Part Number производителя (Apple MYND3ZP/A, Samsung SM-S928B..., заводской префикс 1P...)
 * - 'serial': серийный номер Apple / Dyson (10 или 12 алфавитно-цифровых символов, со срезанием префикса 'S')
 * - 'unknown': всё остальное (с очисткой управляющих символов и префикса '1P')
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

  // Заводской префикс '1P' у произвольного MPN / Part Number (например, 1PMTUW3, 1PHD07-EU)
  const compactNoSpaces = normalized.replace(/\s+/g, '');
  if (
    /^1P[A-Z0-9][A-Z0-9/\-._]{3,}$/.test(compactNoSpaces) &&
    !/^1P[A-Z0-9]{10}$/.test(compactNoSpaces) &&
    !/^1P[A-Z0-9]{12}$/.test(compactNoSpaces)
  ) {
    return {
      type: 'mpn',
      value: stripFactoryMpnPrefix(compactNoSpaces, true),
      raw: rawStr,
    };
  }

  // 3. Проверка серийного номера Apple / Dyson (10 или 12 алфавитно-цифровых символов, плюс штрихкод коробки с ведущим 'S')
  let alnum = normalized.replace(/[\s\-–—]+/g, '');
  if (/^1P[A-Z0-9]{10,12}$/.test(alnum)) {
    alnum = alnum.slice(2);
  } else {
    alnum = stripAppleFactorySerialPrefix(alnum, false);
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

  const fallbackClean = compactNoSpaces.startsWith('1P')
    ? stripFactoryMpnPrefix(compactNoSpaces, false)
    : alnum || normalized;

  return {
    type: 'unknown',
    value: fallbackClean,
    raw: rawStr,
  };
}

/**
 * Проверяет эквивалентность двух серийных кодов (IMEI / IMEI2 / S/N) с учётом:
 * - русской раскладки сканера (`ЙЦУКЕН → QWERTY`),
 * - префикса `S` штрихкодов серийных номеров Apple (`SDX3FRDHNN73F` ↔ `DX3FRDHNN73F`),
 * - текстовых префиксов (`IMEI:`, `(S) Serial No.`) и дефисов.
 */
export function areSerialOrImeiCodesEquivalent(
  scannedRaw: string | null | undefined,
  storedRaw: string | null | undefined,
): boolean {
  const a = classifyScannedCode(String(scannedRaw ?? ''));
  const b = classifyScannedCode(String(storedRaw ?? ''));
  if (!a.value || !b.value || a.value.length < 4 || b.value.length < 4) return false;
  if (a.type === 'imei' || b.type === 'imei') {
    return a.type === 'imei' && b.type === 'imei' && a.value === b.value;
  }
  return a.value === b.value;
}

/**
 * Проверяет эквивалентность двух товарных штрихкодов / артикулов (EAN-13 ↔ UPC-A, MPN с `1P`, внутренний SKU)
 * с учётом русской раскладки сканера (`ЙЦУКЕН → QWERTY`).
 */
export function areProductBarcodesEquivalent(
  scannedRaw: string | null | undefined,
  storedRaw: string | null | undefined,
): boolean {
  const rawA = String(scannedRaw ?? '').trim();
  const rawB = String(storedRaw ?? '').trim();
  if (!rawA || !rawB) return false;

  const eanA = canonicalizeEanOrUpc(rawA);
  const eanB = canonicalizeEanOrUpc(rawB);
  if (eanA && eanB) {
    return eanA === eanB;
  }

  const classA = classifyScannedCode(rawA);
  const classB = classifyScannedCode(rawB);
  if (!classA.value || !classB.value || classA.value.length < 3 || classB.value.length < 3) {
    return false;
  }

  const classEanA = canonicalizeEanOrUpc(classA.value);
  const classEanB = canonicalizeEanOrUpc(classB.value);
  if (classEanA && classEanB) {
    return classEanA === classEanB;
  }

  return classA.value === classB.value;
}
