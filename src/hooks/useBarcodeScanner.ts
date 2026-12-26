import { useEffect, useRef } from 'react';
import type { ReceivingTrackingType } from '../api/types';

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

import { playScanError, playScanSuccess, playScanWarning } from '../utils/scannerAudio';
import {
  normalizeScannerCode,
  SCANNER_MAX_INTER_KEY_MS,
} from '../utils/scannerNormalizer';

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
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]+/g, '')
    .trim();
}

/**
 * Авто-определение режима приёмки по отсканированному коду:
 * 1) Точное совпадение со штрихкодом (EAN-13 / EAN-8 / UPC / внутренний штрихкод) товара в каталоге -> 'quantity'
 * 2) Ровно 15 цифр -> 'imei'
 * 3) Буквенно-цифровой код 6–20 символов -> 'serial' (S/N Apple, Dyson, MacBook и т.д.)
 */
export function classifyScannedCode<T extends BarcodeLookupProduct>(
  rawCode: string,
  products: readonly T[],
): ClassifiedScanResult<T> | null {
  const sanitized = sanitizeScannedRawCode(rawCode);
  if (!sanitized) return null;

  const compactUpper = normalizeScannerCode(sanitized.replace(/\s+/g, ''), { strictLatinField: true });

  const digitsOnly = compactUpper.replace(/\D+/g, '');
  const onlyDigitsAndHyphens = /^[\d\-]+$/.test(compactUpper);

  // 1. Проверяем совпадение по штрихкоду аксессуара / товара в каталоге (EAN-13, EAN-8, UPC-A и др.)
  const barcodeMatch = products.find((p) => {
    if (!p.barcode) return false;
    const normBarcode = p.barcode.replace(/\s+/g, '').toUpperCase();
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

  // 3. Штрихкод EAN-13 / EAN-8 / UPC-A (8, 12, 13, 14 цифр), если совпал с любым товаром или выглядит как EAN-13 (460..., 190..., 194..., 693...)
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

  // 4. Буквенно-цифровой серийный номер S/N (6–20 символов, также допускаем до 30 для длинных S/N)
  const cleanSerial = compactUpper.replace(/^1P(?=[A-Z0-9]{8,})/, '');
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
  /** Максимальный интервал между нажатиями аппаратного сканера (мс), по умолчанию 50мс */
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
 * Активен при `enabled = true`, перехватывает серии быстрых нажатий (< 50мс) + Enter
 * независимо от того, где находится фокус, не мешая обычному ручному вводу в полях.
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

      const now = typeof event.timeStamp === 'number' && event.timeStamp > 0 ? event.timeStamp : performance.now();

      if (event.key === 'Shift' || event.key === 'CapsLock') {
        return;
      }

      if (event.key === 'Enter' || event.key === 'Tab') {
        const delta = lastTs > 0 ? now - lastTs : Infinity;
        const candidate = normalizeScannerCode(decodedBuffer, { interKeyMs: 10, strictLatinField: true });
        const leakedRaw = rawTypedBuffer;
        resetBuffer();

        const activeEl = document.activeElement;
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
      if (!ch) {
        resetBuffer();
        return;
      }

      const delta = lastTs > 0 ? now - lastTs : 0;
      if (decodedBuffer.length === 0 || delta <= maxInterKeyMs) {
        decodedBuffer += ch;
        rawTypedBuffer += event.key;
        lastTs = now;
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
