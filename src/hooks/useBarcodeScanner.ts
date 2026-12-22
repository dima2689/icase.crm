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

let sharedAudioCtx: AudioContext | null = null;

/**
 * Короткий звуковой отклик сканера на базе Web Audio API (без внешних аудиофайлов).
 */
export function playScannerBeep(kind: 'success' | 'warning' = 'success'): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => undefined);
    }

    const ctx = sharedAudioCtx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(1174.66, now + 0.045);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.075, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.start(now);
      osc.stop(now + 0.115);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.setValueAtTime(240, now + 0.06);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
      osc.start(now);
      osc.stop(now + 0.155);
    }
  } catch {
    // Игнорируем ограничения автовоспроизведения браузера
  }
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
  event: Pick<KeyboardEvent, 'key' | 'code'>,
): string | null {
  const { key, code } = event;
  if (!key || key.length !== 1) return null;

  if (code) {
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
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

  const compactUpper = sanitized
    .replace(/\s+/g, '')
    .split('')
    .map((ch) => RU_TO_EN_SCAN_MAP[ch.toLowerCase()] ?? ch.toUpperCase())
    .join('');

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
  maxInterKeyMs = 50,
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
        const candidate = sanitizeScannedRawCode(decodedBuffer);
        const leakedRaw = rawTypedBuffer;
        resetBuffer();

        if (candidate.length >= minLength && delta <= Math.max(maxInterKeyMs * 2.2, 95)) {
          event.preventDefault();
          event.stopPropagation();
          rollbackLeakedInputSuffix(document.activeElement, leakedRaw);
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
