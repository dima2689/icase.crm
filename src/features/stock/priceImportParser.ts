import Papa from 'papaparse';

export type PriceFileEncoding = 'UTF-8' | 'windows-1251';

export interface ParsedPriceFileResult {
  headers: string[];
  rows: Record<string, string>[];
  fileType: 'csv' | 'xlsx';
  detectedDelimiter?: string;
}

export interface DetectedPriceColumns {
  sku: string | null;
  model: string | null;
  purchasePrice: string | null;
  retailPrice: string | null;
  discountPrice: string | null;
}

/**
 * Читает текстовый файл (CSV/TXT) в заданной кодировке (UTF-8 или windows-1251).
 */
function readFileAsTextWithEncoding(file: File, encoding: PriceFileEncoding): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      // Снимаем UTF-8 BOM при наличии
      resolve(raw.replace(/^\uFEFF/, ''));
    };
    reader.onerror = () => {
      reject(new Error('Не удалось прочитать файл прайса'));
    };
    reader.readAsText(file, encoding);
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
        .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text?: unknown }).text ?? '') : ''))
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
        // Обрезаем пустые хвостовые колонки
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

  // CSV / TXT через papaparse с автоопределением разделителя (, ; \t)
  const text = await readFileAsTextWithEncoding(file, encoding);
  if (!text.trim()) {
    return { headers: [], rows: [], fileType: 'csv' };
  }

  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
    delimitersToGuess: [';', ',', '\t', '|'],
    transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
  });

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
    detectedDelimiter: parsed.meta.delimiter,
  };
}

/**
 * Очищает и парсит цену из произвольной строки прайса:
 * "84 990 ₽", "84,990.00", "84990р.", "84 990,50 руб." -> 84990 / 84990.5
 */
export function parsePriceNumber(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : null;
  }

  const str = String(raw)
    .replace(/[\u00A0\u202F\s]+/g, '')
    .replace(/[₽$€£]/g, '')
    .replace(/руб\.?|р\.?$/gi, '')
    .trim();

  if (!str) return null;

  // Оставляем только цифры, точку, запятую и минус
  const cleaned = str.replace(/[^0-9.,-]/g, '');
  if (!cleaned || !/\d/.test(cleaned)) return null;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    // Пример: "84,990.00" (американский формат) или "84.990,00" (европейский)
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastDot > lastComma) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    }
  } else if (hasComma) {
    // Если после запятой ровно 3 цифры и до неё 1-3 цифры (напр. "84,990") — это разделитель тысяч
    if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      // Десятичный разделитель (напр. "84990,50")
      normalized = cleaned.replace(',', '.');
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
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

  const sku = findByKeywords(['артикул', 'sku', 'код товара', 'код', 'vendor code', 'article'], used);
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
    ['закупка', 'цена закупки', 'себестоимость', 'опт', 'оптовая', 'вход', 'входная', 'cost', 'purchase', 'wholesale'],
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
