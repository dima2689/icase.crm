import { PDFDocument, type PDFEmbeddedPage, rgb } from '@pdfme/pdf-lib';

export const MM_TO_PT = 2.83465;
export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const A4_WIDTH_PT = 595.28;
export const A4_HEIGHT_PT = 841.89;

export interface A4GridOptions {
  /** Поля листа А4 в мм (по умолчанию 8 мм) */
  marginMm?: number;
  /** Зазор между соседними ценниками в мм (по умолчанию 3 мм) */
  gapMm?: number;
  /** Рисовать ли тонкий пунктирный контур реза (#CBD5E1, 0.5 pt) вокруг ценников (по умолчанию true) */
  drawCutLines?: boolean;
  /** Ориентация листа А4 (по умолчанию 'portrait') */
  orientation?: 'portrait' | 'landscape';
}

export interface A4GridStats {
  cols: number;
  rows: number;
  perPage: number;
  totalPages: number;
}

function clampNumber(val: number | undefined, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

/**
 * Чистый расчёт параметров раскладки ценников на листе А4 (210×297 мм)
 * для мгновенного отображения в интерфейсе («4 шт. на листе • Всего листов А4: 2»).
 */
export function calculateA4GridStats(
  labelWidthMm: number,
  labelHeightMm: number,
  totalCopies: number,
  options: A4GridOptions = {},
): A4GridStats {
  const orientation = options.orientation ?? 'portrait';
  const sheetWidthMm = orientation === 'landscape' ? A4_HEIGHT_MM : A4_WIDTH_MM;
  const sheetHeightMm = orientation === 'landscape' ? A4_WIDTH_MM : A4_HEIGHT_MM;

  const marginMm = clampNumber(options.marginMm, 8, 0, 40);
  const gapMm = clampNumber(options.gapMm, 3, 0, 30);
  const safeLabelW = Math.max(10, Number(labelWidthMm) || 58);
  const safeLabelH = Math.max(10, Number(labelHeightMm) || 40);

  const usableW = Math.max(safeLabelW, sheetWidthMm - 2 * marginMm);
  const usableH = Math.max(safeLabelH, sheetHeightMm - 2 * marginMm);

  const cols = Math.max(1, Math.floor((usableW + gapMm + 1e-4) / (safeLabelW + gapMm)));
  const rows = Math.max(1, Math.floor((usableH + gapMm + 1e-4) / (safeLabelH + gapMm)));
  const perPage = cols * rows;

  const safeCopies = Math.max(0, Math.floor(Number(totalCopies) || 0));
  const totalPages = safeCopies === 0 ? 0 : Math.ceil(safeCopies / perPage);

  return {
    cols,
    rows,
    perPage,
    totalPages,
  };
}

interface EmbeddedLabelEntry {
  embedded: PDFEmbeddedPage;
  widthPt: number;
  heightPt: number;
}

/**
 * Векторная раскладка массива PDF-буферов ценников/этикеток сеткой на листы А4 (595.28 × 841.89 pt).
 * Использует a4Doc.embedPage(srcPage), сохраняя 100% векторную чёткость шрифтов Montserrat, Code128 и QR-кодов.
 */
export async function imposeLabelsOnA4(
  labelPdfBuffers: Uint8Array[],
  options: A4GridOptions = {},
): Promise<Uint8Array> {
  if (labelPdfBuffers.length === 0) {
    throw new Error('Очередь печати пуста — выберите хотя бы один ценник');
  }

  const orientation = options.orientation ?? 'portrait';
  const sheetWidthPt = orientation === 'landscape' ? A4_HEIGHT_PT : A4_WIDTH_PT;
  const sheetHeightPt = orientation === 'landscape' ? A4_WIDTH_PT : A4_HEIGHT_PT;

  const marginMm = clampNumber(options.marginMm, 8, 0, 40);
  const gapMm = clampNumber(options.gapMm, 3, 0, 30);
  const drawCutLines = options.drawCutLines !== false;

  const marginPt = marginMm * MM_TO_PT;
  const gapPt = gapMm * MM_TO_PT;

  const a4Doc = await PDFDocument.create();

  // Кэшируем встраивание по ссылке на Uint8Array: если у аксессуара 20 копий, страница встраивается 1 раз
  const cacheByBuffer = new Map<Uint8Array, EmbeddedLabelEntry[]>();
  const cells: EmbeddedLabelEntry[] = [];

  for (const buf of labelPdfBuffers) {
    let cached = cacheByBuffer.get(buf);
    if (!cached) {
      const srcDoc = await PDFDocument.load(buf);
      const srcPages = srcDoc.getPages();
      cached = [];
      for (const srcPage of srcPages) {
        const { width, height } = srcPage.getSize();
        const embedded = await a4Doc.embedPage(srcPage);
        cached.push({ embedded, widthPt: width, heightPt: height });
      }
      cacheByBuffer.set(buf, cached);
    }
    for (const entry of cached) {
      cells.push(entry);
    }
  }

  if (cells.length === 0) {
    throw new Error('В переданных PDF-буферах не найдено страниц для раскладки');
  }

  // Читаем реальный размер первой страницы этикетки (width, height в pt)
  const cellW = Math.max(20, Math.min(sheetWidthPt, cells[0].widthPt));
  const cellH = Math.max(20, Math.min(sheetHeightPt, cells[0].heightPt));

  const usableWPt = Math.max(cellW, sheetWidthPt - 2 * marginPt);
  const usableHPt = Math.max(cellH, sheetHeightPt - 2 * marginPt);

  // Небольшой допуск +0.2 pt компенсирует округление перевода мм -> pt в генераторе PDF
  const cols = Math.max(1, Math.floor((usableWPt + gapPt + 0.2) / (cellW + gapPt)));
  const rows = Math.max(1, Math.floor((usableHPt + gapPt + 0.2) / (cellH + gapPt)));
  const perPage = cols * rows;

  const totalGridW = cols * cellW + Math.max(0, cols - 1) * gapPt;
  const startX = Math.max(marginPt, (sheetWidthPt - totalGridW) / 2);
  const topYOffset = marginPt;

  // Цвет пунктирной линии реза #CBD5E1 (203, 213, 225)
  const cutLineColor = rgb(203 / 255, 213 / 255, 225 / 255);

  for (let offset = 0; offset < cells.length; offset += perPage) {
    const a4Page = a4Doc.addPage([sheetWidthPt, sheetHeightPt]);
    const pageChunk = cells.slice(offset, offset + perPage);

    pageChunk.forEach((cell, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);

      const x = startX + col * (cellW + gapPt);
      const y = sheetHeightPt - topYOffset - (row + 1) * cellH - row * gapPt;

      // Масштабируем пропорционально внутрь ячейки, если в очереди встретился шаблон иного размера
      const scale = Math.min(cellW / cell.widthPt, cellH / cell.heightPt);
      const drawW = cell.widthPt * scale;
      const drawH = cell.heightPt * scale;
      const drawX = x + (cellW - drawW) / 2;
      const drawY = y + (cellH - drawH) / 2;

      a4Page.drawPage(cell.embedded, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
      });

      if (drawCutLines) {
        a4Page.drawRectangle({
          x,
          y,
          width: cellW,
          height: cellH,
          borderColor: cutLineColor,
          borderWidth: 0.5,
          borderDashArray: [3, 3],
        });
      }
    });
  }

  return a4Doc.save();
}

/**
 * Склеивает массив векторных PDF-этикеток в единый многостраничный PDF в точном размере этикетки
 * для потоковой печати на термопринтере (по 1 этикетке на страницу).
 */
export async function mergeThermalLabelBuffers(
  labelPdfBuffers: Uint8Array[],
): Promise<{
  pdfBytes: Uint8Array;
  widthMm: number;
  heightMm: number;
  pageCount: number;
}> {
  if (labelPdfBuffers.length === 0) {
    throw new Error('Очередь печати пуста — выберите хотя бы один ценник');
  }

  const outDoc = await PDFDocument.create();
  const cacheByBuffer = new Map<Uint8Array, EmbeddedLabelEntry[]>();
  let firstWidthPt = 58 * MM_TO_PT;
  let firstHeightPt = 40 * MM_TO_PT;
  let pageCount = 0;

  for (const buf of labelPdfBuffers) {
    let cached = cacheByBuffer.get(buf);
    if (!cached) {
      const srcDoc = await PDFDocument.load(buf);
      cached = [];
      for (const srcPage of srcDoc.getPages()) {
        const { width, height } = srcPage.getSize();
        const embedded = await outDoc.embedPage(srcPage);
        cached.push({ embedded, widthPt: width, heightPt: height });
      }
      cacheByBuffer.set(buf, cached);
    }

    for (const entry of cached) {
      if (pageCount === 0) {
        firstWidthPt = entry.widthPt;
        firstHeightPt = entry.heightPt;
      }
      const page = outDoc.addPage([entry.widthPt, entry.heightPt]);
      page.drawPage(entry.embedded, {
        x: 0,
        y: 0,
        width: entry.widthPt,
        height: entry.heightPt,
      });
      pageCount += 1;
    }
  }

  return {
    pdfBytes: await outDoc.save(),
    widthMm: Math.round(firstWidthPt / MM_TO_PT),
    heightMm: Math.round(firstHeightPt / MM_TO_PT),
    pageCount,
  };
}
