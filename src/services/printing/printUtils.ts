import type { PrintA4GridConfig } from './types';

/**
 * Очищает динамическое значение от артефактов undefined / null / NaN, неразрывных пробелов
 * и пустых символов валюты или процента.
 */
export function sanitizeDynamicFieldValue(rawValue: unknown): string {
  if (rawValue === undefined || rawValue === null) return '';
  const str = String(rawValue)
    .replace(/[\u00A0\u202F]/g, ' ')
    .trim();
  if (!str) return '';
  const lower = str.toLowerCase();
  if (lower === 'undefined' || lower === 'null' || lower === 'nan') return '';
  if (/^(?:undefined|null|nan)\s*[%₽]$/i.test(str)) return '';
  if (/^АКБ\s*(?:undefined|null|nan)?\s*%?$/i.test(str)) return '';
  if (str === '%' || str === '₽' || str === '- ₽' || str === '— ₽') return '';
  return str;
}

export interface A4GridLayoutMetrics {
  cols: number;
  rows: number;
  perPage: number;
  marginMm: number;
  gapMm: number;
  itemWidthMm: number;
  itemHeightMm: number;
}

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;

/**
 * Вычисляет автоматическую сетку раскладки ценников / этикеток на листе А4 (210×297 мм).
 */
export function computeA4GridLayout(
  itemWidthMm: number,
  itemHeightMm: number,
  grid?: Partial<PrintA4GridConfig>,
): A4GridLayoutMetrics {
  const safeW = Math.max(15, Math.min(200, Number(itemWidthMm) || 58));
  const safeH = Math.max(15, Math.min(285, Number(itemHeightMm) || 40));
  const marginMm = Math.max(0, Math.min(25, Number(grid?.marginMm ?? 6)));
  const gapMm = Math.max(0, Math.min(20, Number(grid?.gapMm ?? 2)));

  const usableW = Math.max(safeW, A4_WIDTH_MM - 2 * marginMm);
  const usableH = Math.max(safeH, A4_HEIGHT_MM - 2 * marginMm);

  const cols = Math.max(1, Math.floor((usableW + gapMm) / (safeW + gapMm)));
  const rows = Math.max(1, Math.floor((usableH + gapMm) / (safeH + gapMm)));

  return {
    cols,
    rows,
    perPage: cols * rows,
    marginMm,
    gapMm,
    itemWidthMm: safeW,
    itemHeightMm: safeH,
  };
}

export function uint8ToPdfBlob(pdfBytes: Uint8Array): Blob {
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  return new Blob([copy.buffer], { type: 'application/pdf' });
}
