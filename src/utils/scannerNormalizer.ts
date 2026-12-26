/**
 * Нормализатор ввода USB/Bluetooth HID-сканеров и полей строго латинского ввода
 * (IMEI / S/N, EAN / MPN / SKU в POS-кассе, Приёмке и Перемещении по IMEI).
 *
 * Исправляет включённую русскую раскладку ОС (`ЙЦУКЕН → QWERTY`), например:
 * - "А2Д..." -> "F2L..."
 * - "ЬЕГЦ3" -> "MTUW3"
 * - "1ЗЬНТЛ3ЯЗ.Ф" / "1ЗЬНТЛ3ЯЗ/Ф" -> "1PMYNK3ZP/A"
 */

export const SCANNER_MAX_INTER_KEY_MS = 45;

const RU_TO_EN_KEYMAP: Readonly<Record<string, string>> = {
  й: 'Q',
  ц: 'W',
  у: 'E',
  к: 'R',
  е: 'T',
  н: 'Y',
  г: 'U',
  ш: 'I',
  щ: 'O',
  з: 'P',
  х: '[',
  ъ: ']',
  ф: 'A',
  ы: 'S',
  в: 'D',
  а: 'F',
  п: 'G',
  р: 'H',
  о: 'J',
  л: 'K',
  д: 'L',
  ж: ';',
  э: "'",
  я: 'Z',
  ч: 'X',
  с: 'C',
  м: 'V',
  и: 'B',
  т: 'N',
  ь: 'M',
  б: ',',
  ю: '.',
  ё: '`',
  '№': '#',
};

const CYRILLIC_RE = /[а-яё№]/i;

export function hasCyrillicScannerChars(value: string): boolean {
  return CYRILLIC_RE.test(value);
}

/**
 * Посимвольная конвертация клавиш `ЙЦУКЕН → QWERTY` с восстановлением слэша `/A` у Apple MPN
 * (на русской раскладке Windows физическая клавиша `/` печатает точку `.`).
 */
export function convertRuToEnKeymap(input: string): string {
  const cleaned = String(input ?? '')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]+/g, '')
    .trim();
  if (!cleaned) return '';

  const hadCyrillic = CYRILLIC_RE.test(cleaned);
  let mapped = '';
  for (const ch of cleaned) {
    const lower = ch.toLowerCase();
    const replacement = RU_TO_EN_KEYMAP[lower];
    mapped += replacement !== undefined ? replacement : ch;
  }

  let upper = mapped.trim().toUpperCase();

  // На русской раскладке Windows клавиша '/' рядом с правым Shift вводит '.' (например 1ЗЬНТЛ3ЯЗ.Ф -> 1PMYNK3ZP.A)
  if (
    hadCyrillic &&
    /^(?:1P)?[MFNP35][A-Z0-9]{4}[A-Z]{1,2}\.[A-Z0-9]$/.test(upper)
  ) {
    const dotIdx = upper.lastIndexOf('.');
    upper = `${upper.slice(0, dotIdx)}/${upper.slice(dotIdx + 1)}`;
  }

  return upper;
}

export interface NormalizeScannerCodeOptions {
  /** Измеренный интервал между нажатиями клавиш (мс) */
  interKeyMs?: number;
  /** Принудительно считать поле строго латинским (IMEI / S/N / EAN / MPN / SKU), по умолчанию true */
  strictLatinField?: boolean;
}

/**
 * Нормализует строку со сканера или из строго латинского поля (`IMEI / S/N`, `EAN / MPN / SKU`):
 * - если скорость ввода соответствует сканеру (`interKeyMs < 45` мс)
 * - ИЛИ в строго латинское поле попали кириллические символы (`ЙЦУКЕН`)
 * конвертирует по карте клавиш `RU → EN` и применяет `.trim().toUpperCase()`.
 */
export function normalizeScannerCode(
  raw: string,
  options?: NormalizeScannerCodeOptions,
): string {
  const sanitized = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]+/g, '')
    .trim();
  if (!sanitized) return '';

  const strictLatin = options?.strictLatinField ?? true;
  const isFastScannerBurst =
    typeof options?.interKeyMs === 'number' &&
    Number.isFinite(options.interKeyMs) &&
    options.interKeyMs >= 0 &&
    options.interKeyMs < SCANNER_MAX_INTER_KEY_MS;

  if (isFastScannerBurst || (strictLatin && hasCyrillicScannerChars(sanitized))) {
    return convertRuToEnKeymap(sanitized);
  }

  return strictLatin ? sanitized.toUpperCase() : sanitized;
}

/**
 * Трекер скорости посимвольного ввода для текстовых инпутов:
 * фиксирует интервалы `< 45 мс` между клавишами USB-сканера.
 */
export class ScannerBurstDetector {
  private lastKeyTs = 0;

  private fastCharsCount = 0;

  recordKeystroke(nowMs: number = performance.now()): number {
    const delta = this.lastKeyTs > 0 ? nowMs - this.lastKeyTs : Infinity;
    this.lastKeyTs = nowMs;
    if (delta < SCANNER_MAX_INTER_KEY_MS) {
      this.fastCharsCount += 1;
    } else {
      this.fastCharsCount = 0;
    }
    return delta;
  }

  isScannerSpeedActive(nowMs: number = performance.now()): boolean {
    if (this.fastCharsCount < 2) return false;
    return nowMs - this.lastKeyTs <= SCANNER_MAX_INTER_KEY_MS * 3;
  }

  normalizeInput(raw: string, strictLatinField = true, nowMs: number = performance.now()): string {
    const interKeyMs = this.isScannerSpeedActive(nowMs) ? 10 : undefined;
    return normalizeScannerCode(raw, { interKeyMs, strictLatinField });
  }

  reset(): void {
    this.lastKeyTs = 0;
    this.fastCharsCount = 0;
  }
}
