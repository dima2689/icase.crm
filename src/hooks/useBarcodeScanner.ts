import { useEffect, useRef } from 'react';
import type { ReceivingTrackingType } from '../api/types';
import {
  cleanHardwareScan,
  isFocusedInteractiveButton,
  stripScannerControlChars,
  suppressGhostButtonClick,
} from '../core/scanner/cleanHardwareScan';
import { playScanError, playScanSuccess, playScanWarning } from '../utils/scannerAudio';
import { SCANNER_MAX_INTER_KEY_MS } from '../utils/scannerNormalizer';

export interface BarcodeLookupProduct {
  id: string;
  name: string;
  barcode?: string;
  trackSerial?: boolean;
}

export interface ClassifiedScanResult<T extends BarcodeLookupProduct = BarcodeLookupProduct> {
  mode: ReceivingTrackingType;
  cleanCode: string;
  matchedProduct: T | null;
}

/**
 * Короткий звуковой отклик сканера на базе Web Audio API (с учётом настройки вкл/выкл звука).
 */
export function playScannerBeep(kind: 'success' | 'warning' | 'error' = 'success'): void {
  if (kind === 'error') {
    playScanError();
    return;
  }
  if (kind === 'warning') {
    playScanWarning();
    return;
  }
  playScanSuccess();
}

const RU_TO_EN_SCAN_MAP: Readonly<Record<string, string>> = {
  й: 'Q', ц: 'W', у: 'E', к: 'R', е: 'T', н: 'Y', г: 'U', ш: 'I', щ: 'O', з: 'P',
  ф: 'A', ы: 'S', в: 'D', а: 'F', п: 'G', р: 'H', о: 'J', л: 'K', д: 'L',
  я: 'Z', ч: 'X', с: 'C', м: 'V', и: 'B', т: 'N', ь: 'M',
};

/**
 * Извлекает физический ASCII-символ клавиши сканера даже при включённой русской раскладке ОС.
 */
export function decodePhysicalScannerChar(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>,
): string | null {
  const { key, code, shiftKey } = event;
  if (!key || key.length !== 1) return null;

  // Управляющие ASCII-коды (GS1 \x1D, \x1E, \t, \r, \n) отфильтровываются без сброса буфера
  const charCode = key.charCodeAt(0);
  if (charCode <= 0x1f || charCode === 0x7f) {
    return '';
  }

  // Сохраняем '/' (включая Shift+Digit7 на русской раскладке ОС) и '-'/'_' без искажения в цифру
  if (key === '/' || key === '-' || key === '_') {
    return key;
  }

  if (code) {
    if (!shiftKey && /^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (code === 'Minus' || code === 'NumpadSubtract') return '-';
    if (code === 'Slash' || code === 'NumpadDivide') return '/';
    if (code === 'Period' || code === 'NumpadDecimal') return '.';
  }

  const lower = key.toLowerCase();
  if (RU_TO_EN_SCAN_MAP[lower]) {
    return RU_TO_EN_SCAN_MAP[lower];
  }
  return key;
}

/**
 * Очищает отсканированную строку от пробелов, переносов и невидимых символов сканера.
 */
export function sanitizeScannedRawCode(raw: string): string {
  return stripScannerControlChars(raw);
}

/**
 * Авто-определение режима приёмки по отсканированному коду:
 * 1) Точное совпадение со штрихкодом (EAN-13 / EAN-8 / UPC / внутренний штрихкод) товара в каталоге -> 'quantity'
 * 2) Ровно 15 цифр -> 'imei'
 * 3) Буквенно-цифровой код 6–24 символов -> 'serial' (S/N Apple, Dyson, MacBook и т.д. со срезанием префиксов S / 1P)
 */
export function classifyScannedCode<T extends BarcodeLookupProduct>(
  rawCode: string,
  products: readonly T[],
): ClassifiedScanResult<T> | null {
  const sanitized = sanitizeScannedRawCode(rawCode);
  if (!sanitized) return null;

  const compactUpper = cleanHardwareScan(sanitized.replace(/\s+/g, ''), {
    field: 'auto',
    strictLatinField: true,
  });
  if (!compactUpper) return null;

  const digitsOnly = compactUpper.replace(/\D+/g, '');
  const onlyDigitsAndHyphens = /^[\d\-]+$/.test(compactUpper);

  // 1. Проверяем совпадение по штрихкоду аксессуара / товара в каталоге (EAN-13, EAN-8, UPC-A и др.)
  const barcodeMatch = products.find((p) => {
    if (!p.barcode) return false;
    const normBarcode = cleanHardwareScan(p.barcode.replace(/\s+/g, ''), {
      field: 'auto',
      strictLatinField: true,
    });
    return normBarcode.length > 0 && normBarcode === compactUpper;
  });
  if (barcodeMatch && !barcodeMatch.trackSerial) {
    return {
      mode: 'quantity',
      cleanCode: barcodeMatch.barcode?.trim() || compactUpper,
      matchedProduct: barcodeMatch,
    };
  }

  // 2. Ровно 15 цифр (включая формат с дефисами/пробелами с коробки) -> IMEI
  if (onlyDigitsAndHyphens && digitsOnly.length === 15) {
    return {
      mode: 'imei',
      cleanCode: digitsOnly,
      matchedProduct: barcodeMatch ?? null,
    };
  }

  // 3. Штрихкод EAN-13 / EAN-8 / UPC-A (8, 12, 13, 14 цифр), если совпал с любым товаром или выглядит как EAN-13
  if (barcodeMatch) {
    return {
      mode: 'quantity',
      cleanCode: barcodeMatch.barcode?.trim() || compactUpper,
      matchedProduct: barcodeMatch,
    };
  }
  if (/^\d{8}$|^\d{12,14}$/.test(compactUpper)) {
    return {
      mode: 'quantity',
      cleanCode: compactUpper,
      matchedProduct: null,
    };
  }

  // 4. Буквенно-цифровой серийный номер S/N (6–24 символов) со срезанием заводского S / 1P
  const cleanSerial = cleanHardwareScan(compactUpper, {
    field: 'serial',
    strictLatinField: true,
  });
  if (
    cleanSerial.length >= 6 &&
    cleanSerial.length <= 24 &&
    /^[A-Z0-9][A-Z0-9\-_./]*$/.test(cleanSerial)
  ) {
    return {
      mode: 'serial',
      cleanCode: cleanSerial,
      matchedProduct: null,
    };
  }

  return null;
}

export interface UseBarcodeScannerOptions {
  enabled: boolean;
  onScan: (code: string) => void;
  /** Максимальный интервал между нажатиями аппаратного сканера (мс), по умолчанию 45мс */
  maxInterKeyMs?: number;
  /** Минимальная длина штрихкода / S/N / IMEI, по умолчанию 6 символов */
  minLength?: number;
}

function rollbackLeakedInputSuffix(el: Element | null, leakedRaw: string): void {
  if (!el || !leakedRaw) return;
  if (el.getAttribute('data-scanner-input') === 'true') return;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  const nonTextTypes = new Set(['button', 'checkbox', 'radio', 'submit', 'reset', 'file']);
  if (el instanceof HTMLInputElement && nonTextTypes.has(el.type)) return;

  const currentVal = el.value;
  if (!currentVal || currentVal.length < leakedRaw.length) return;
  if (currentVal.toLowerCase().endsWith(leakedRaw.toLowerCase())) {
    const restored = currentVal.slice(0, currentVal.length - leakedRaw.length);
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor?.set) {
      descriptor.set.call(el, restored);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      el.value = restored;
    }
  }
}

/**
 * Глобальный перехватчик USB / Bluetooth HID-сканера штрихкодов.
 * Активен при `enabled = true`, перехватывает серии быстрых нажатий (< 45мс) + Enter
 * независимо от того, где находится фокус, и гарантированно защищает сфокусированные
 * кнопки (`<button>`, «Оплатить», «Пробить чек», «Списать») от случайного нажатия.
 */
export function useBarcodeScanner({
  enabled,
  onScan,
  maxInterKeyMs = SCANNER_MAX_INTER_KEY_MS,
  minLength = 6,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;

    let decodedBuffer = '';
    let rawTypedBuffer = '';
    let lastTs = 0;

    const resetBuffer = () => {
      decodedBuffer = '';
      rawTypedBuffer = '';
      lastTs = 0;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        resetBuffer();
        return;
      }

      const now =
        typeof event.timeStamp === 'number' && event.timeStamp > 0
          ? event.timeStamp
          : performance.now();

      if (event.key === 'Shift' || event.key === 'CapsLock') {
        return;
      }

      // Игнорируем управляющие GS1-символы (FNC1 / GS \x1D / RS \x1E) без сброса накопленного буфера
      if (
        event.key === 'GroupSeparator' ||
        (event.key.length === 1 &&
          (event.key.charCodeAt(0) <= 0x1f || event.key.charCodeAt(0) === 0x7f))
      ) {
        return;
      }

      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const focusedOnButton = isFocusedInteractiveButton(activeEl);

      if (event.key === 'Enter' || event.key === 'Tab') {
        const delta = lastTs > 0 ? now - lastTs : Infinity;
        const burstLen = decodedBuffer.length;
        const candidate = cleanHardwareScan(decodedBuffer, {
          field: 'auto',
          interKeyMs: 10,
          strictLatinField: true,
        });
        const leakedRaw = rawTypedBuffer;
        resetBuffer();

        const isRapidBurst = burstLen >= 2 && delta <= Math.max(maxInterKeyMs * 2.2, 95);

        // Защита от случайного нажатия кнопок («Оплатить», «Пробить чек», «Списать»):
        // любой быстрый пакет символов со сканера + завершающий Enter перехватывается до клика кнопки!
        if (focusedOnButton && isRapidBurst) {
          event.preventDefault();
          event.stopPropagation();
          if (typeof event.stopImmediatePropagation === 'function') {
            event.stopImmediatePropagation();
          }
          suppressGhostButtonClick(activeEl);
          if (candidate.length >= minLength) {
            onScanRef.current(candidate);
          }
          return;
        }

        // Если фокус уже в специализированном поле сканера — оно само обрабатывает полный код без обрезки буфера
        if (
          activeEl &&
          (activeEl.getAttribute('data-testid') === 'smart-box-scan-input' ||
            activeEl.getAttribute('data-scanner-input') === 'true')
        ) {
          return;
        }
        // Защита от отсечения начала кода при быстром вводе в текстовое поле
        if (
          activeEl instanceof HTMLInputElement &&
          !focusedOnButton &&
          activeEl.value.trim().length > candidate.length
        ) {
          return;
        }

        if (candidate.length >= minLength && delta <= Math.max(maxInterKeyMs * 2.2, 95)) {
          event.preventDefault();
          event.stopPropagation();
          rollbackLeakedInputSuffix(activeEl, leakedRaw);
          onScanRef.current(candidate);
        }
        return;
      }

      const ch = decodePhysicalScannerChar(event);
      if (ch === '') {
        return;
      }
      if (!ch) {
        resetBuffer();
        return;
      }

      const delta = lastTs > 0 ? now - lastTs : 0;
      if (decodedBuffer.length === 0 || delta <= maxInterKeyMs) {
        decodedBuffer += ch;
        rawTypedBuffer += event.key;
        lastTs = now;
        // Если во время быстрого скана пришёл пробел на сфокусированной кнопке — блокируем активацию кнопки пробелом
        if (focusedOnButton && ch === ' ' && decodedBuffer.length >= 2) {
          event.preventDefault();
          event.stopPropagation();
        }
      } else {
        decodedBuffer = ch;
        rawTypedBuffer = event.key;
        lastTs = now;
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [enabled, maxInterKeyMs, minLength]);
}
