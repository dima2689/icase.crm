import Papa from 'papaparse';
import {
  decodePriceCsvBuffer,
  detectSafeCsvDelimiter,
  sanitizePriceCellValue,
} from '../../utils/safePriceImport';

export type PriceFileEncoding = 'UTF-8' | 'windows-1251';

export interface ParsedPriceFileResult {
  headers: string[];
  rows: Record<string, string>[];
  fileType: 'csv' | 'xlsx';
  detectedDelimiter?: string;
  detectedEncoding?: PriceFileEncoding;
}

export interface DetectedPriceColumns {
  sku: string | null;
  model: string | null;
  purchasePrice: string | null;
  retailPrice: string | null;
  discountPrice: string | null;
}

/**
 * Читает текстовый файл (CSV/TXT) с автоопределением UTF-8 (с BOM/без BOM)
 * и автоматическим откатом на Windows-1251 при обнаружении битых символов кириллицы.
 */
async function readFileAsDecodedCsvText(
  file: File,
  preferredEncoding: PriceFileEncoding,
): Promise<{ text: string; detectedEncoding: PriceFileEncoding }> {
  if (typeof file.arrayBuffer === 'function') {
    const buffer = await file.arrayBuffer();
    const decoded = decodePriceCsvBuffer(buffer, preferredEncoding);
    return {
      text: decoded.text,
      detectedEncoding: decoded.detectedEncoding,
    };
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        const decoded = decodePriceCsvBuffer(reader.result, preferredEncoding);
        resolve({
          text: decoded.text,
          detectedEncoding: decoded.detectedEncoding,
        });
        return;
      }
      const raw = typeof reader.result === 'string' ? reader.result : '';
      resolve({
        text: raw.replace(/^\uFEFF/, ''),
        detectedEncoding: preferredEncoding,
      });
    };
    reader.onerror = () => {
      reject(new Error('Не удалось прочитать файл прайса'));
    };
    reader.readAsArrayBuffer(file);
  });
}

function normalizeCellValue(val: unknown): string {
  if (val == null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
  if (typeof val === 'boolean') return val ? 'Да' : 'Нет';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('result' in obj && obj.result != null) {
      return normalizeCellValue(obj.result);
    }
    if ('text' in obj && typeof obj.text === 'string') {
      return obj.text.trim();
    }
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) =>
          part && typeof part === 'object' && 'text' in part
            ? String((part as { text?: unknown }).text ?? '')
            : '',
        )
        .join('')
        .trim();
    }
  }
  return String(val).trim();
}

function deduplicateHeaders(rawHeaders: string[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.map((raw, idx) => {
    const base = raw.replace(/^\uFEFF/, '').trim() || `Колонка ${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

/**
 * Парсит прайс-лист поставщика (.csv, .txt, .xlsx).
 */
export async function parsePriceFile(
  file: File,
  encoding: PriceFileEncoding = 'UTF-8',
): Promise<ParsedPriceFileResult> {
  const lowerName = file.name.toLowerCase();
  const isXlsx = lowerName.endsWith('.xlsx');

  if (isXlsx) {
    const ExcelJSModule = await import('exceljs');
    const ExcelJS = ExcelJSModule.default ?? ExcelJSModule;
    const workbook = new ExcelJS.Workbook();
    const buffer = await file.arrayBuffer();
    await workbook.xlsx.load(buffer);

    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      return { headers: [], rows: [], fileType: 'xlsx' };
    }

    let headerRowIndex = -1;
    let rawHeaders: string[] = [];

    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (headerRowIndex !== -1) return;
      const values: string[] = [];
      const colCount = Math.max(row.cellCount, worksheet.columnCount);
      for (let c = 1; c <= colCount; c += 1) {
        values.push(normalizeCellValue(row.getCell(c).value));
      }
      if (values.some((v) => v.length > 0)) {
        headerRowIndex = rowNumber;
        let lastNonEmpty = values.length - 1;
        while (lastNonEmpty > 0 && !values[lastNonEmpty]) {
          lastNonEmpty -= 1;
        }
        rawHeaders = values.slice(0, lastNonEmpty + 1);
      }
    });

    if (headerRowIndex === -1 || rawHeaders.length === 0) {
      return { headers: [], rows: [], fileType: 'xlsx' };
    }

    const headers = deduplicateHeaders(rawHeaders);
    const rows: Record<string, string>[] = [];

    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber <= headerRowIndex) return;
      const record: Record<string, string> = {};
      let hasAnyValue = false;
      for (let i = 0; i < headers.length; i += 1) {
        const val = normalizeCellValue(row.getCell(i + 1).value);
        record[headers[i]] = val;
        if (val) hasAnyValue = true;
      }
      if (hasAnyValue) {
        rows.push(record);
      }
    });

    return { headers, rows, fileType: 'xlsx' };
  }

  // CSV / TXT с автоопределением UTF-8 / Windows-1251 и разделителя (; , \t)
  const { text, detectedEncoding } = await readFileAsDecodedCsvText(file, encoding);
  if (!text.trim()) {
    return { headers: [], rows: [], fileType: 'csv', detectedEncoding };
  }

  const fallbackDelimiter = detectSafeCsvDelimiter(text);
  let parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
    delimitersToGuess: [';', ',', '\t', '|'],
    transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
  });

  if ((parsed.meta.fields?.length ?? 0) <= 1 && text.includes(fallbackDelimiter)) {
    parsed = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: 'greedy',
      dynamicTyping: false,
      delimiter: fallbackDelimiter,
      transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
    });
  }

  const rawFields = (parsed.meta.fields ?? []).filter((f) => f && f.trim().length > 0);
  const headers = deduplicateHeaders(rawFields);
  const rows: Record<string, string>[] = [];

  for (const row of parsed.data ?? []) {
    if (!row || typeof row !== 'object') continue;
    const cleaned: Record<string, string> = {};
    let hasAnyValue = false;
    for (const h of headers) {
      const val = normalizeCellValue(row[h]);
      cleaned[h] = val;
      if (val) hasAnyValue = true;
    }
    if (hasAnyValue) {
      rows.push(cleaned);
    }
  }

  return {
    headers,
    rows,
    fileType: 'csv',
    detectedDelimiter: parsed.meta.delimiter || fallbackDelimiter,
    detectedEncoding,
  };
}

/**
 * Очищает и парсит цену из произвольной строки прайса:
 * "74 990 ₽", "84,990.00", "84990р.", "84 990,50 руб.", "0 ₽" -> 74990 / 84990 / 84990.5 / 0
 */
export function parsePriceNumber(raw: string | number | null | undefined): number | null {
  return sanitizePriceCellValue(raw);
}

/**
 * Авто-маппинг колонок прайса по ключевым словам.
 */
export function autoDetectColumns(headers: string[]): DetectedPriceColumns {
  const lowerHeaders = headers.map((h) => ({
    raw: h,
    norm: h.toLowerCase().replace(/ё/g, 'е').trim(),
  }));

  const findByKeywords = (keywords: string[], exclude: Set<string>): string | null => {
    for (const kw of keywords) {
      const exact = lowerHeaders.find((h) => !exclude.has(h.raw) && h.norm === kw);
      if (exact) return exact.raw;
    }
    for (const kw of keywords) {
      const partial = lowerHeaders.find((h) => !exclude.has(h.raw) && h.norm.includes(kw));
      if (partial) return partial.raw;
    }
    return null;
  };

  const used = new Set<string>();

  const sku = findByKeywords(
    ['артикул', 'sku', 'код товара', 'код', 'vendor code', 'article'],
    used,
  );
  if (sku) used.add(sku);

  const model = findByKeywords(
    ['модель', 'наименование', 'название', 'товар', 'номенклатура', 'name', 'title', 'product'],
    used,
  );
  if (model) used.add(model);

  const discountPrice = findByKeywords(
    ['скидка', 'цена со скидкой', 'акция', 'акционная', 'спеццена', 'sale', 'discount', 'promo'],
    used,
  );
  if (discountPrice) used.add(discountPrice);

  const purchasePrice = findByKeywords(
    [
      'закупка',
      'цена закупки',
      'себестоимость',
      'опт',
      'оптовая',
      'вход',
      'входная',
      'cost',
      'purchase',
      'wholesale',
    ],
    used,
  );
  if (purchasePrice) used.add(purchasePrice);

  const retailPrice = findByKeywords(
    ['розница', 'розничная', 'ррц', 'цена продажи', 'цена', 'price', 'retail', 'rrp'],
    used,
  );
  if (retailPrice) used.add(retailPrice);

  return {
    sku,
    model,
    purchasePrice,
    retailPrice,
    discountPrice,
  };
}
