/**
 * Аппаратная защита 2D/1D USB & Bluetooth HID-сканеров для розничной кассы и склада:
 * 1. Очистка управляющих ASCII/GS1 символов ([\x00-\x1F\x7F]), BOM/ZWSP и лишних Tab / \r / \n.
 * 2. Автоконвертация русской раскладки ОС (ЙЦУКЕН -> QWERTY) для быстрых сканов.
 * 3. Срезание заводских префиксов коробок Apple / Dyson:
 *    - ведущий 'S' у 11- и 13-символьных серийных номеров (S + 10/12 символов S/N, не трогая Samsung SM-...);
 *    - ведущий '1P' у MPN / Part Number (например, 1PMTUW3ZP/A -> MTUW3ZP/A).
 * 4. Перехват сканера при фокусе на <button>, чтобы завершающий Enter со сканера
 *    никогда случайно не нажимал сфокусированные кнопки «Оплатить», «Пробить чек» или «Списать».
 */

import {
  convertRuToEnKeymap,
  hasCyrillicScannerChars,
  SCANNER_MAX_INTER_KEY_MS,
} from '../../utils/scannerNormalizer';

export type HardwareScanTargetField = 'auto' | 'serial' | 'mpn' | 'imei' | 'ean' | 'raw';

export interface CleanHardwareScanOptions {
  /** Целевое поле для контекстного срезания заводских префиксов S / 1P */
  field?: HardwareScanTargetField;
  /** Интервал между символами (мс); при < 45 мс принудительно включает ЙЦУКЕН -> QWERTY */
  interKeyMs?: number;
  /** Признак строго латинского поля (S/N, MPN, IMEI, SKU, штрихкод) */
  strictLatinField?: boolean;
}

// eslint-disable-next-line no-control-regex
const CONTROL_AND_ZERO_WIDTH_RE = /[\x00-\x1F\x7F\u200B-\u200D\uFEFF]+/g;

/**
 * Удаляет все управляющие ASCII/GS1 символы (GS \x1D, RS \x1E, EOT \x04, Tab \t, \r, \n, DEL \x7F)
 * и невидимые zero-width / BOM маркеры.
 */
export function stripScannerControlChars(raw: string | null | undefined): string {
  if (raw == null) return '';
  return String(raw).replace(CONTROL_AND_ZERO_WIDTH_RE, '').trim();
}

/**
 * Проверяет, является ли строка 11- или 13-символьным штрихкодом серийного номера Apple / Dyson
 * с заводским префиксом 'S' (Code 128 AIM/GS1 'S' + 10 или 12 алфавитно-цифровых символов S/N),
 * исключая артикулы Samsung ('SM-S928...', 'SMS928...') и текстовый префикс 'SN...'.
 */
export function stripAppleFactorySerialPrefix(
  code: string,
  explicitSerialField = false,
): string {
  const compact = code.replace(/\s+/g, '');
  if (compact.length !== 11 && compact.length !== 13) {
    return code;
  }
  if (!/^S[A-Z0-9]+$/i.test(compact)) {
    return code;
  }
  const upper = compact.toUpperCase();
  // Не срезаем 'S' у моделей Samsung (SM-S928B / SMS928B / SMA556E)
  if (/^SM[A-Z]\d{3}/.test(upper)) {
    return code;
  }
  const tail = upper.slice(1);
  if (explicitSerialField) {
    return tail;
  }
  // В режиме auto требуем наличие хотя бы одной буквы и одной цифры в хвосте S/N
  if (/[A-Z]/.test(tail) && /\d/.test(tail) && !/^N\d{9,11}$/.test(tail)) {
    return tail;
  }
  return code;
}

/**
 * Срезает заводской префикс '1P' у штрихкодов MPN / Part Number коробок Apple / Dyson / Samsung
 * (например: 1PMTUW3ZP/A -> MTUW3ZP/A, 1PMTUW3LL/A -> MTUW3LL/A).
 */
export function stripFactoryMpnPrefix(
  code: string,
  explicitMpnField = false,
): string {
  const trimmed = code.trim();
  if (!/^1P/i.test(trimmed)) {
    return trimmed;
  }
  const rest = trimmed.slice(2).trim();
  if (rest.length < 4) {
    return trimmed;
  }
  if (explicitMpnField) {
    return rest;
  }
  if (/^[A-Z0-9][A-Z0-9/\-._]{3,}$/i.test(rest) && /[A-Z]/i.test(rest)) {
    return rest;
  }
  return trimmed;
}

/**
 * Комплексная нормализация входящего скана 2D/1D-сканера.
 */
export function cleanHardwareScan(
  raw: string | null | undefined,
  options?: CleanHardwareScanOptions,
): string {
  const field = options?.field ?? 'auto';
  const strictLatin = options?.strictLatinField ?? field !== 'raw';
  const stripped = stripScannerControlChars(raw);
  if (!stripped) return '';

  const isFastBurst =
    typeof options?.interKeyMs === 'number' &&
    Number.isFinite(options.interKeyMs) &&
    options.interKeyMs >= 0 &&
    options.interKeyMs < SCANNER_MAX_INTER_KEY_MS;

  let normalized: string;
  if (isFastBurst || (strictLatin && hasCyrillicScannerChars(stripped))) {
    normalized = convertRuToEnKeymap(stripped);
  } else {
    normalized = strictLatin ? stripped.toUpperCase() : stripped;
  }

  if (field === 'raw') {
    return normalized;
  }

  if (field === 'imei' || field === 'ean') {
    return normalized.replace(/\D+/g, '') || normalized;
  }

  if (field === 'mpn') {
    return stripFactoryMpnPrefix(normalized.replace(/\s+/g, ''), true);
  }

  if (field === 'serial') {
    const noMpnPrefix = /^1P[A-Z0-9]{10,12}$/.test(normalized)
      ? normalized.slice(2)
      : normalized;
    return stripAppleFactorySerialPrefix(noMpnPrefix, true);
  }

  // Режим 'auto': сначала проверяем 1P (Part Number), затем 11/13-символьный S-префикс S/N
  if (/^1P[A-Z0-9][A-Z0-9/\-._]{3,}$/.test(normalized) && /[A-Z]/.test(normalized.slice(2))) {
    return stripFactoryMpnPrefix(normalized, false);
  }

  return stripAppleFactorySerialPrefix(normalized, false);
}

/**
 * Определяет, находится ли фокус на кнопке или интерактивном элементе с ролью button,
 * клик по которому от завершающего Enter со сканера необходимо заблокировать.
 */
export function isFocusedInteractiveButton(el: Element | null): boolean {
  if (!el) return false;

  const tag = el.tagName.toUpperCase();
  if (tag === 'BUTTON') {
    return true;
  }

  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || '').toLowerCase();
    return type === 'button' || type === 'submit' || type === 'reset';
  }

  if (tag === 'TEXTAREA' || tag === 'SELECT') {
    return false;
  }

  if ((el as HTMLElement).isContentEditable) {
    return false;
  }

  const role = (el.getAttribute('role') || '').toLowerCase();
  if (role === 'button') {
    return true;
  }

  if (typeof el.closest === 'function') {
    const parentButton = el.closest('button, [role="button"]');
    if (parentButton) {
      return true;
    }
  }

  return false;
}

/**
 * Кратковременно блокирует синтетический click/submit на сфокусированной кнопке,
 * который браузер может сгенерировать вслед за аппаратным Enter / Space со сканера.
 */
export function suppressGhostButtonClick(buttonEl: Element | null, durationMs = 140): void {
  if (!buttonEl || typeof window === 'undefined') return;
  const target =
    typeof buttonEl.closest === 'function'
      ? (buttonEl.closest('button, [role="button"]') ?? buttonEl)
      : buttonEl;

  const blockClick = (ev: Event) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (typeof ev.stopImmediatePropagation === 'function') {
      ev.stopImmediatePropagation();
    }
  };

  target.addEventListener('click', blockClick, { capture: true });
  window.setTimeout(() => {
    target.removeEventListener('click', blockClick, { capture: true });
  }, durationMs);
}
