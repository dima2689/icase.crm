import type ExcelJS from 'exceljs';
import {
  STOCK_STATUS_LABELS,
  type ReceiptRecord,
  type ShiftRecord,
  type StockRow,
} from '../api/types';
import type {
  InventoryDraftSession,
} from '../pages/stock/InventoryPage';
import { formatDateTime } from './format';
import { getDaysInStock, getStockAgeStatus } from './stockAge';

const CURRENCY_FMT = '#,##0 "₽"';
const INTEGER_FMT = '#,##0';
const TEXT_FMT = '@';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: 'FF94A3B8' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const HEADER_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
};

const TOTAL_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAFC' },
};

const STATUS_STYLES = {
  found: {
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } } as ExcelJS.FillPattern,
    font: { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF166534' } },
  },
  shortage: {
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } } as ExcelJS.FillPattern,
    font: { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF991B1B' } },
  },
  surplus: {
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } } as ExcelJS.FillPattern,
    font: { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF92400E' } },
  },
  aging: {
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEDD5' } } as ExcelJS.FillPattern,
    font: { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFC2410C' } },
  },
  dead: {
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } } as ExcelJS.FillPattern,
    font: { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFB91C1C' } },
  },
};

async function loadExcelJs(): Promise<typeof ExcelJS> {
  const mod = await import('exceljs');
  if ('Workbook' in mod && typeof mod.Workbook === 'function') {
    return mod as unknown as typeof ExcelJS;
  }
  const fallback = (mod as unknown as { default?: typeof ExcelJS }).default;
  if (fallback && typeof fallback.Workbook === 'function') {
    return fallback;
  }
  return mod as unknown as typeof ExcelJS;
}

function colIndexToLetter(colIndex1Based: number): string {
  let n = colIndex1Based;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function setExplicitTextCell(cell: ExcelJS.Cell, rawValue: string | null | undefined): void {
  const str = String(rawValue ?? '').trim() || '—';
  cell.value = str;
  cell.numFmt = TEXT_FMT;
}

function styleTitleBanner(
  sheet: ExcelJS.Worksheet,
  title: string,
  subtitle: string,
  totalCols: number,
): number {
  const titleRow = sheet.addRow([title]);
  titleRow.height = 24;
  sheet.mergeCells(titleRow.number, 1, titleRow.number, totalCols);
  const titleCell = titleRow.getCell(1);
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };

  const subRow = sheet.addRow([subtitle]);
  subRow.height = 18;
  sheet.mergeCells(subRow.number, 1, subRow.number, totalCols);
  const subCell = subRow.getCell(1);
  subCell.font = { name: 'Calibri', size: 10, color: { argb: 'FF475569' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left' };

  sheet.addRow([]);
  return sheet.rowCount;
}

function styleHeaderRow(row: ExcelJS.Row, colCount: number): void {
  row.height = 26;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.fill = HEADER_FILL;
    cell.border = THIN_BORDER;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  }
}

function styleDataRow(row: ExcelJS.Row, colCount: number): void {
  row.height = 20;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.border = THIN_BORDER;
    if (!cell.font) {
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
    }
    if (!cell.alignment) {
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    }
  }
}

function styleTotalsRow(row: ExcelJS.Row, colCount: number): void {
  row.height = 23;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.fill = TOTAL_FILL;
    cell.border = TOTAL_BORDER;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
  }
}

function autoFitColumns(
  sheet: ExcelJS.Worksheet,
  fromRow: number,
  colCount: number,
  overrides?: Partial<Record<number, { min?: number; max?: number }>>,
): void {
  for (let c = 1; c <= colCount; c += 1) {
    let maxLen = 10;
    for (let r = fromRow; r <= sheet.rowCount; r += 1) {
      const row = sheet.getRow(r);
      const cell = row.getCell(c);
      const val = cell.value;
      let text = '';
      if (val == null) {
        text = '';
      } else if (typeof val === 'string') {
        text = val;
      } else if (typeof val === 'number') {
        text = cell.numFmt === CURRENCY_FMT ? `${val.toLocaleString('ru-RU')} ₽` : String(val);
      } else if (typeof val === 'object' && 'formula' in val) {
        const res = (val as ExcelJS.CellFormulaValue).result;
        text =
          typeof res === 'number'
            ? `${res.toLocaleString('ru-RU')} ₽`
            : String(res ?? '');
      } else {
        text = String(val);
      }
      const lineMax = text
        .split('\n')
        .reduce((acc, part) => Math.max(acc, part.length), 0);
      if (lineMax > maxLen) maxLen = lineMax;
    }
    const minW = overrides?.[c]?.min ?? 11;
    const maxW = overrides?.[c]?.max ?? 44;
    sheet.getColumn(c).width = Math.min(maxW, Math.max(minW, Math.ceil(maxLen * 1.18) + 3));
  }
}

async function downloadWorkbook(workbook: ExcelJS.Workbook, filename: string): Promise<void> {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function buildDateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

/* ============================================================================
 * 1. Экспорт складских остатков (Склад и серийный учёт IMEI)
 * ========================================================================== */

export interface ExportStockExcelOptions {
  canViewCostPrice: boolean;
  storeLabel?: string;
  filterSummary?: string;
}

export async function exportStockToExcel(
  rows: StockRow[],
  options: ExportStockExcelOptions,
): Promise<void> {
  const Excel = await loadExcelJs();
  const workbook = new Excel.Workbook();
  workbook.creator = 'iCase CRM';
  workbook.created = new Date();

  const showCost = Boolean(options.canViewCostPrice);
  const sheet = workbook.addWorksheet('Остатки склада', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const headers = [
    'Точка',
    'Модель',
    'Категория',
    'IMEI / S/N',
    'Состояние',
    'АКБ',
    'Статус',
    'Дней на складе',
    'Кол-во',
    'Розничная цена',
    ...(showCost ? ['Себестоимость', 'Потенциальная маржа'] : []),
  ];

  const colCount = headers.length;
  const generatedAt = formatDateTime(new Date().toISOString());
  const subtitleParts = [
    `Сформировано: ${generatedAt}`,
    options.storeLabel ? `Точка: ${options.storeLabel}` : '',
    options.filterSummary || '',
    `Позиций: ${rows.length}`,
  ].filter(Boolean);

  styleTitleBanner(
    sheet,
    'iCase CRM — Отчёт по остаткам склада и серийному учёту IMEI',
    subtitleParts.join(' · '),
    colCount,
  );

  const headerRow = sheet.addRow(headers);
  styleHeaderRow(headerRow, colCount);
  const headerRowIdx = headerRow.number;
  const firstDataRow = headerRowIdx + 1;

  let sumQty = 0;
  let sumRetail = 0;
  let sumCost = 0;
  let sumMargin = 0;

  for (const r of rows) {
    const days = getDaysInStock(r.createdAt);
    const isActiveUnit = r.status !== 'sold' && r.qty > 0;
    const ageStatus = isActiveUnit ? getStockAgeStatus(days) : 'fresh';
    const statusLabel = STOCK_STATUS_LABELS[r.status]?.label ?? r.status;
    const imeiOrCode = r.imei || r.serialNo || r.barcode || '—';

    const effectiveQty = Math.max(0, Number(r.qty) || 0);
    const lineRetail = (Number(r.price) || 0) * (r.isSerialized ? 1 : effectiveQty);
    const unitOrLineCost =
      showCost && r.cost != null
        ? (Number(r.cost) || 0) * (r.isSerialized ? 1 : effectiveQty)
        : null;
    const lineMargin =
      showCost && unitOrLineCost != null ? lineRetail - unitOrLineCost : null;

    sumQty += effectiveQty;
    sumRetail += lineRetail;
    if (showCost && unitOrLineCost != null) {
      sumCost += unitOrLineCost;
    }
    if (showCost && lineMargin != null) {
      sumMargin += lineMargin;
    }

    const rowValues: Array<string | number | null> = [
      r.pointName || '—',
      r.model,
      r.categoryName || '—',
      imeiOrCode,
      r.conditionLabel,
      r.batteryHealth != null ? `${r.batteryHealth}%` : '—',
      statusLabel,
      days != null ? days : null,
      effectiveQty,
      lineRetail,
      ...(showCost ? [unitOrLineCost, lineMargin] : []),
    ];

    const excelRow = sheet.addRow(rowValues);
    styleDataRow(excelRow, colCount);

    // Строго текстовый формат '@' для IMEI / S/N (защита от 3.56E+14)
    setExplicitTextCell(excelRow.getCell(4), imeiOrCode);

    // АКБ по центру
    excelRow.getCell(6).alignment = { vertical: 'middle', horizontal: 'center' };

    // Дней на складе + подсветка Dead Stock (30+ и 60+ дней)
    const daysCell = excelRow.getCell(8);
    if (days != null) {
      daysCell.numFmt = INTEGER_FMT;
      daysCell.alignment = { vertical: 'middle', horizontal: 'right' };
      if (ageStatus === 'dead') {
        daysCell.fill = STATUS_STYLES.dead.fill;
        daysCell.font = STATUS_STYLES.dead.font;
      } else if (ageStatus === 'aging') {
        daysCell.fill = STATUS_STYLES.aging.fill;
        daysCell.font = STATUS_STYLES.aging.font;
      }
    } else {
      daysCell.value = '—';
      daysCell.alignment = { vertical: 'middle', horizontal: 'center' };
    }

    // Кол-во
    const qtyCell = excelRow.getCell(9);
    qtyCell.numFmt = INTEGER_FMT;
    qtyCell.alignment = { vertical: 'middle', horizontal: 'right' };

    // Розничная цена (сумма позиции)
    const retailCell = excelRow.getCell(10);
    retailCell.numFmt = CURRENCY_FMT;
    retailCell.alignment = { vertical: 'middle', horizontal: 'right' };

    if (showCost) {
      const costCell = excelRow.getCell(11);
      if (unitOrLineCost != null) {
        costCell.numFmt = CURRENCY_FMT;
        costCell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else {
        costCell.value = 0;
        costCell.numFmt = CURRENCY_FMT;
        costCell.alignment = { vertical: 'middle', horizontal: 'right' };
      }

      const marginCell = excelRow.getCell(12);
      if (lineMargin != null) {
        marginCell.numFmt = CURRENCY_FMT;
        marginCell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else {
        marginCell.value = 0;
        marginCell.numFmt = CURRENCY_FMT;
        marginCell.alignment = { vertical: 'middle', horizontal: 'right' };
      }
    }
  }

  const lastDataRow = Math.max(firstDataRow, sheet.rowCount);
  const totalRow = sheet.addRow(new Array(colCount).fill(''));
  totalRow.getCell(1).value = 'ИТОГО';

  if (rows.length > 0) {
    const qtyCol = colIndexToLetter(9);
    const retailCol = colIndexToLetter(10);
    totalRow.getCell(9).value = {
      formula: `SUM(${qtyCol}${firstDataRow}:${qtyCol}${lastDataRow})`,
      result: sumQty,
    };
    totalRow.getCell(9).numFmt = INTEGER_FMT;
    totalRow.getCell(9).alignment = { vertical: 'middle', horizontal: 'right' };

    totalRow.getCell(10).value = {
      formula: `SUM(${retailCol}${firstDataRow}:${retailCol}${lastDataRow})`,
      result: sumRetail,
    };
    totalRow.getCell(10).numFmt = CURRENCY_FMT;
    totalRow.getCell(10).alignment = { vertical: 'middle', horizontal: 'right' };

    if (showCost) {
      const costCol = colIndexToLetter(11);
      const marginCol = colIndexToLetter(12);
      totalRow.getCell(11).value = {
        formula: `SUM(${costCol}${firstDataRow}:${costCol}${lastDataRow})`,
        result: sumCost,
      };
      totalRow.getCell(11).numFmt = CURRENCY_FMT;
      totalRow.getCell(11).alignment = { vertical: 'middle', horizontal: 'right' };

      totalRow.getCell(12).value = {
        formula: `SUM(${marginCol}${firstDataRow}:${marginCol}${lastDataRow})`,
        result: sumMargin,
      };
      totalRow.getCell(12).numFmt = CURRENCY_FMT;
      totalRow.getCell(12).alignment = { vertical: 'middle', horizontal: 'right' };
    }
  }

  styleTotalsRow(totalRow, colCount);
  autoFitColumns(sheet, headerRowIdx, colCount, {
    2: { min: 22, max: 44 },
    4: { min: 19, max: 26 },
  });

  await downloadWorkbook(workbook, `icase-stock-${buildDateStamp()}.xlsx`);
}

/* ============================================================================
 * 2. Экспорт истории чеков и смен (Смены и касса)
 * ========================================================================== */

const RECEIPT_PAYMENT_LABELS: Record<ReceiptRecord['paymentSummaryMode'], string> = {
  cash: 'Наличные',
  card: 'Карта',
  sbp: 'СБП',
  split: 'Сплит',
};

const RECEIPT_STATUS_LABELS: Record<ReceiptRecord['status'], string> = {
  done: 'Оплачен',
  partial: 'Частичный возврат',
  returned: 'Возврат',
};

export interface ExportReceiptsExcelOptions {
  storeLabel?: string;
  periodLabel?: string;
}

export async function exportReceiptsToExcel(
  receipts: ReceiptRecord[],
  options?: ExportReceiptsExcelOptions,
): Promise<void> {
  const Excel = await loadExcelJs();
  const workbook = new Excel.Workbook();
  workbook.creator = 'iCase CRM';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('История чеков', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const headers = [
    '№ чека',
    'Дата',
    'Точка',
    'Кассир',
    'Клиент',
    'Телефон',
    'Состав / IMEI',
    'Способ оплаты',
    'Статус',
    'Возврат',
    'Сумма',
  ];
  const colCount = headers.length;

  const subtitle = [
    `Сформировано: ${formatDateTime(new Date().toISOString())}`,
    options?.storeLabel ? `Точка: ${options.storeLabel}` : '',
    options?.periodLabel ? `Период: ${options.periodLabel}` : '',
    `Чеков: ${receipts.length}`,
  ]
    .filter(Boolean)
    .join(' · ');

  styleTitleBanner(sheet, 'iCase CRM — Реестр кассовых чеков', subtitle, colCount);

  const headerRow = sheet.addRow(headers);
  styleHeaderRow(headerRow, colCount);
  const headerRowIdx = headerRow.number;
  const firstDataRow = headerRowIdx + 1;

  let sumRefunds = 0;
  let sumTotal = 0;

  for (const rec of receipts) {
    const refundAmt = Number(rec.returnedAmountTotal) || 0;
    const totalAmt = Number(rec.total) || 0;
    sumRefunds += refundAmt;
    sumTotal += totalAmt;

    const composition = [rec.itemsSummary, rec.allImeisText]
      .filter((s) => Boolean(s && s.trim()))
      .join(' · ');

    const row = sheet.addRow([
      String(rec.num || '—'),
      formatDateTime(rec.createdAt),
      rec.pointName || options?.storeLabel || '—',
      rec.cashierName || '—',
      rec.customerName || 'Розничный клиент',
      rec.customerPhone || '—',
      composition || '—',
      RECEIPT_PAYMENT_LABELS[rec.paymentSummaryMode] ?? rec.paymentSummaryMode,
      RECEIPT_STATUS_LABELS[rec.status] ?? rec.status,
      refundAmt,
      totalAmt,
    ]);
    styleDataRow(row, colCount);

    setExplicitTextCell(row.getCell(1), rec.num ? `№${rec.num}` : '—');
    setExplicitTextCell(row.getCell(6), rec.customerPhone || '—');
    setExplicitTextCell(row.getCell(7), composition || '—');

    row.getCell(10).numFmt = CURRENCY_FMT;
    row.getCell(10).alignment = { vertical: 'middle', horizontal: 'right' };
    row.getCell(11).numFmt = CURRENCY_FMT;
    row.getCell(11).alignment = { vertical: 'middle', horizontal: 'right' };
  }

  const lastDataRow = Math.max(firstDataRow, sheet.rowCount);
  const totalRow = sheet.addRow(new Array(colCount).fill(''));
  totalRow.getCell(1).value = 'ИТОГО';

  if (receipts.length > 0) {
    const refundCol = colIndexToLetter(10);
    const amountCol = colIndexToLetter(11);

    totalRow.getCell(10).value = {
      formula: `SUM(${refundCol}${firstDataRow}:${refundCol}${lastDataRow})`,
      result: sumRefunds,
    };
    totalRow.getCell(10).numFmt = CURRENCY_FMT;
    totalRow.getCell(10).alignment = { vertical: 'middle', horizontal: 'right' };

    totalRow.getCell(11).value = {
      formula: `SUM(${amountCol}${firstDataRow}:${amountCol}${lastDataRow})`,
      result: sumTotal,
    };
    totalRow.getCell(11).numFmt = CURRENCY_FMT;
    totalRow.getCell(11).alignment = { vertical: 'middle', horizontal: 'right' };
  }

  styleTotalsRow(totalRow, colCount);
  autoFitColumns(sheet, headerRowIdx, colCount, {
    6: { min: 17, max: 22 },
    7: { min: 24, max: 48 },
  });

  await downloadWorkbook(workbook, `icase-receipts-${buildDateStamp()}.xlsx`);
}

export async function exportShiftsToExcel(
  shifts: ShiftRecord[],
  options?: { storeLabel?: string },
): Promise<void> {
  const Excel = await loadExcelJs();
  const workbook = new Excel.Workbook();
  workbook.creator = 'iCase CRM';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('История смен', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const headers = [
    '№ смены',
    'Статус',
    'Точка',
    'Кассир',
    'Открыта',
    'Закрыта',
    'Чеков',
    'Наличные продажи',
    'Безнал (Карта + СБП)',
    'Возвраты',
    'Выручка смены',
    'Расхождение Z-отчёта',
  ];
  const colCount = headers.length;

  const subtitle = [
    `Сформировано: ${formatDateTime(new Date().toISOString())}`,
    options?.storeLabel ? `Точка: ${options.storeLabel}` : '',
    `Смен: ${shifts.length}`,
  ]
    .filter(Boolean)
    .join(' · ');

  styleTitleBanner(sheet, 'iCase CRM — История кассовых смен (Z-отчёты)', subtitle, colCount);

  const headerRow = sheet.addRow(headers);
  styleHeaderRow(headerRow, colCount);
  const headerRowIdx = headerRow.number;
  const firstDataRow = headerRowIdx + 1;

  let sumReceipts = 0;
  let sumCash = 0;
  let sumNonCash = 0;
  let sumRefunds = 0;
  let sumRevenue = 0;
  let sumDiff = 0;

  for (const sh of shifts) {
    const m = sh.metrics;
    const receiptsCount = Number(m?.receiptsCount) || 0;
    const cashSales = Number(m?.cashSales) || 0;
    const nonCashSales = (Number(m?.cardSales) || 0) + (Number(m?.sbpSales) || 0);
    const refunds = Number(m?.refundsTotal) || 0;
    const revenue = Number(m?.revenueTotal) || 0;
    const diff = sh.status === 'open' ? 0 : Number(sh.diff) || 0;

    sumReceipts += receiptsCount;
    sumCash += cashSales;
    sumNonCash += nonCashSales;
    sumRefunds += refunds;
    sumRevenue += revenue;
    sumDiff += diff;

    const row = sheet.addRow([
      sh.num ? `№${sh.num}` : 'Смена',
      sh.status === 'open' ? 'Открыта' : 'Закрыта',
      sh.pointName || options?.storeLabel || '—',
      sh.openedByName || 'Сотрудник',
      formatDateTime(sh.openedAt),
      sh.closedAt ? formatDateTime(sh.closedAt) : 'В работе',
      receiptsCount,
      cashSales,
      nonCashSales,
      refunds,
      revenue,
      diff,
    ]);
    styleDataRow(row, colCount);
    setExplicitTextCell(row.getCell(1), sh.num ? `№${sh.num}` : 'Смена');

    row.getCell(7).numFmt = INTEGER_FMT;
    row.getCell(7).alignment = { vertical: 'middle', horizontal: 'right' };
    for (const moneyColIdx of [8, 9, 10, 11, 12]) {
      row.getCell(moneyColIdx).numFmt = CURRENCY_FMT;
      row.getCell(moneyColIdx).alignment = { vertical: 'middle', horizontal: 'right' };
    }
  }

  const lastDataRow = Math.max(firstDataRow, sheet.rowCount);
  const totalRow = sheet.addRow(new Array(colCount).fill(''));
  totalRow.getCell(1).value = 'ИТОГО';

  if (shifts.length > 0) {
    const totalsMap: Array<[number, number, string]> = [
      [7, sumReceipts, INTEGER_FMT],
      [8, sumCash, CURRENCY_FMT],
      [9, sumNonCash, CURRENCY_FMT],
      [10, sumRefunds, CURRENCY_FMT],
      [11, sumRevenue, CURRENCY_FMT],
      [12, sumDiff, CURRENCY_FMT],
    ];
    for (const [colIdx, totalVal, fmt] of totalsMap) {
      const letter = colIndexToLetter(colIdx);
      totalRow.getCell(colIdx).value = {
        formula: `SUM(${letter}${firstDataRow}:${letter}${lastDataRow})`,
        result: totalVal,
      };
      totalRow.getCell(colIdx).numFmt = fmt;
      totalRow.getCell(colIdx).alignment = { vertical: 'middle', horizontal: 'right' };
    }
  }

  styleTotalsRow(totalRow, colCount);
  autoFitColumns(sheet, headerRowIdx, colCount);

  await downloadWorkbook(workbook, `icase-shifts-${buildDateStamp()}.xlsx`);
}

/* ============================================================================
 * 3. Экспорт акта инвентаризации (2 листа: «Сводка и расхождения» + «Полный список»)
 * ========================================================================== */

export interface InventoryExcelMetrics {
  expectedUnits: number;
  foundMatchedUnits: number;
  actualTotalUnits: number;
  shortageUnits: number;
  surplusUnits: number;
  shortageRetailRub: number;
  surplusRetailRub: number;
  netRetailDiffRub: number;
}

export interface ExportInventoryExcelOptions {
  canViewCostPrice: boolean;
}

interface NormalizedInventoryExportRow {
  statusKind: 'found' | 'shortage' | 'surplus';
  statusLabel: string;
  model: string;
  categoryAndInfo: string;
  code: string;
  expectedQty: number;
  actualQty: number;
  diffQty: number;
  retailUnitPrice: number;
  retailDiffRub: number;
  actualRetailRub: number;
  costUnitPrice: number | null;
  costDiffRub: number | null;
}

function buildNormalizedInventoryRows(
  draft: InventoryDraftSession,
  showCost: boolean,
): NormalizedInventoryExportRow[] {
  const list: NormalizedInventoryExportRow[] = [];

  for (const it of draft.items) {
    const code =
      it.kind === 'serial'
        ? it.imei || it.serialNo || it.imei2 || '—'
        : it.barcode || it.sku || '—';
    const actualQty = it.kind === 'serial' ? (it.found ? 1 : 0) : it.countedQty;
    const expectedQty = it.expectedQty;
    const diffQty = actualQty - expectedQty;

    let statusKind: NormalizedInventoryExportRow['statusKind'] = 'found';
    let statusLabel = 'Найдено';

    if (it.kind === 'serial') {
      if (it.found) {
        statusKind = 'found';
        statusLabel = it.manualMark ? 'Найдено (вручную)' : 'Найдено';
      } else {
        statusKind = 'shortage';
        statusLabel = 'Недостача';
      }
    } else if (diffQty === 0) {
      statusKind = 'found';
      statusLabel = 'Найдено';
    } else if (diffQty < 0) {
      statusKind = 'shortage';
      statusLabel = `Недостача (${diffQty} шт.)`;
    } else {
      statusKind = 'surplus';
      statusLabel = `Излишек (+${diffQty} шт.)`;
    }

    const unitPrice = Number(it.price) || 0;
    const unitCost = showCost && it.cost != null ? Number(it.cost) || 0 : null;

    list.push({
      statusKind,
      statusLabel,
      model: it.model,
      categoryAndInfo: `${it.categoryName} · ${it.conditionLabel}`,
      code,
      expectedQty,
      actualQty,
      diffQty,
      retailUnitPrice: unitPrice,
      retailDiffRub: diffQty * unitPrice,
      actualRetailRub: actualQty * unitPrice,
      costUnitPrice: unitCost,
      costDiffRub: unitCost != null ? diffQty * unitCost : null,
    });
  }

  for (const s of draft.surplusItems) {
    const qty = Math.max(1, Number(s.qty) || 1);
    const unitPrice = Number(s.price) || 0;
    const originText =
      s.originKind === 'other_warehouse'
        ? `Излишек (числится: ${s.registeredLocation})`
        : s.originKind === 'non_stock_status'
          ? `Излишек (${s.registeredLocation})`
          : 'Излишек (нет в базе)';

    list.push({
      statusKind: 'surplus',
      statusLabel: originText,
      model: s.model,
      categoryAndInfo: s.categoryName || s.registeredLocation || 'Внеплановый скан',
      code: s.scannedCode || '—',
      expectedQty: 0,
      actualQty: qty,
      diffQty: qty,
      retailUnitPrice: unitPrice,
      retailDiffRub: qty * unitPrice,
      actualRetailRub: qty * unitPrice,
      costUnitPrice: showCost ? 0 : null,
      costDiffRub: showCost ? 0 : null,
    });
  }

  return list;
}

function populateInventoryTable(
  sheet: ExcelJS.Worksheet,
  rows: NormalizedInventoryExportRow[],
  showCost: boolean,
): { headerRowIdx: number; colCount: number } {
  const headers = [
    'Статус сверки',
    'Модель',
    'Категория / Состояние',
    'IMEI / S/N / Штрихкод',
    'По учёту (шт.)',
    'По факту (шт.)',
    'Отклонение (шт.)',
    'Розничная цена',
    'Сумма по факту',
    'Отклонение в рознице',
    ...(showCost ? ['Себестоимость (ед.)', 'Отклонение по закупке'] : []),
  ];
  const colCount = headers.length;

  const headerRow = sheet.addRow(headers);
  styleHeaderRow(headerRow, colCount);
  const headerRowIdx = headerRow.number;
  const firstDataRow = headerRowIdx + 1;

  let sumExpected = 0;
  let sumActual = 0;
  let sumDiffQty = 0;
  let sumActualRetail = 0;
  let sumRetailDiff = 0;
  let sumCostDiff = 0;

  for (const r of rows) {
    sumExpected += r.expectedQty;
    sumActual += r.actualQty;
    sumDiffQty += r.diffQty;
    sumActualRetail += r.actualRetailRub;
    sumRetailDiff += r.retailDiffRub;
    if (showCost && r.costDiffRub != null) {
      sumCostDiff += r.costDiffRub;
    }

    const excelRow = sheet.addRow([
      r.statusLabel,
      r.model,
      r.categoryAndInfo,
      r.code,
      r.expectedQty,
      r.actualQty,
      r.diffQty,
      r.retailUnitPrice,
      r.actualRetailRub,
      r.retailDiffRub,
      ...(showCost ? [r.costUnitPrice ?? 0, r.costDiffRub ?? 0] : []),
    ]);
    styleDataRow(excelRow, colCount);

    // Цветовая подсветка ячейки статуса (Найдено / Недостача / Излишек)
    const statusCell = excelRow.getCell(1);
    const st = STATUS_STYLES[r.statusKind];
    statusCell.fill = st.fill;
    statusCell.font = st.font;

    // Строгий текстовый формат '@' для IMEI / S/N / штрихкода
    setExplicitTextCell(excelRow.getCell(4), r.code);

    for (const qtyCol of [5, 6, 7]) {
      excelRow.getCell(qtyCol).numFmt = INTEGER_FMT;
      excelRow.getCell(qtyCol).alignment = { vertical: 'middle', horizontal: 'right' };
    }
    for (const moneyCol of [8, 9, 10]) {
      excelRow.getCell(moneyCol).numFmt = CURRENCY_FMT;
      excelRow.getCell(moneyCol).alignment = { vertical: 'middle', horizontal: 'right' };
    }
    if (showCost) {
      excelRow.getCell(11).numFmt = CURRENCY_FMT;
      excelRow.getCell(11).alignment = { vertical: 'middle', horizontal: 'right' };
      excelRow.getCell(12).numFmt = CURRENCY_FMT;
      excelRow.getCell(12).alignment = { vertical: 'middle', horizontal: 'right' };
    }
  }

  const lastDataRow = Math.max(firstDataRow, sheet.rowCount);
  const totalRow = sheet.addRow(new Array(colCount).fill(''));
  totalRow.getCell(1).value = 'ИТОГО';

  if (rows.length > 0) {
    const sumSpecs: Array<[number, number, string]> = [
      [5, sumExpected, INTEGER_FMT],
      [6, sumActual, INTEGER_FMT],
      [7, sumDiffQty, INTEGER_FMT],
      [9, sumActualRetail, CURRENCY_FMT],
      [10, sumRetailDiff, CURRENCY_FMT],
      ...(showCost ? ([[12, sumCostDiff, CURRENCY_FMT]] as Array<[number, number, string]>) : []),
    ];

    for (const [colIdx, val, fmt] of sumSpecs) {
      const letter = colIndexToLetter(colIdx);
      totalRow.getCell(colIdx).value = {
        formula: `SUM(${letter}${firstDataRow}:${letter}${lastDataRow})`,
        result: val,
      };
      totalRow.getCell(colIdx).numFmt = fmt;
      totalRow.getCell(colIdx).alignment = { vertical: 'middle', horizontal: 'right' };
    }
  }

  styleTotalsRow(totalRow, colCount);
  return { headerRowIdx, colCount };
}

export async function exportInventoryToExcel(
  draft: InventoryDraftSession,
  metrics: InventoryExcelMetrics,
  options: ExportInventoryExcelOptions,
): Promise<void> {
  const Excel = await loadExcelJs();
  const workbook = new Excel.Workbook();
  workbook.creator = 'iCase CRM';
  workbook.created = new Date();

  const showCost = Boolean(options.canViewCostPrice);
  const allRows = buildNormalizedInventoryRows(draft, showCost);
  const discrepancyRows = allRows.filter((r) => r.statusKind !== 'found');

  const metaSubtitle = [
    `Точка: ${draft.pointName}`,
    `Склад: ${draft.warehouseName}`,
    `Категория: ${draft.categoryLabel}`,
    `Ответственный: ${draft.startedByName}`,
    `Начата: ${formatDateTime(draft.startedAt)}`,
    draft.serverDocNum ? `Документ: ${draft.serverDocNum}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  // ── Лист 1: «Сводка и расхождения» ──────────────────────────────────────────
  const sheetSummary = workbook.addWorksheet('Сводка и расхождения');
  const totalCols = showCost ? 12 : 10;

  styleTitleBanner(
    sheetSummary,
    'iCase CRM — Итоги инвентаризации и Акт расхождений',
    metaSubtitle,
    totalCols,
  );

  // Компактный блок сводных KPI
  const kpiHeader = sheetSummary.addRow(['Показатель сверки', 'Количество (шт.)', 'Сумма в рознице']);
  styleHeaderRow(kpiHeader, 3);

  const kpiEntries: Array<{
    label: string;
    qty: number;
    rub: number | null;
    tone?: 'found' | 'shortage' | 'surplus';
  }> = [
    { label: 'Ожидалось по учёту CRM', qty: metrics.expectedUnits, rub: null },
    { label: 'Найдено и совпало по факту', qty: metrics.foundMatchedUnits, rub: null, tone: 'found' },
    {
      label: 'Недостача (не найдено)',
      qty: metrics.shortageUnits,
      rub: -Math.abs(metrics.shortageRetailRub),
      tone: metrics.shortageUnits > 0 ? 'shortage' : undefined,
    },
    {
      label: 'Излишки (сверх учёта / чужой склад)',
      qty: metrics.surplusUnits,
      rub: metrics.surplusRetailRub,
      tone: metrics.surplusUnits > 0 ? 'surplus' : undefined,
    },
    {
      label: 'Фактически на полке (с учётом излишков)',
      qty: metrics.actualTotalUnits,
      rub: metrics.netRetailDiffRub,
    },
  ];

  for (const entry of kpiEntries) {
    const r = sheetSummary.addRow([
      entry.label,
      entry.qty,
      entry.rub != null ? entry.rub : '—',
    ]);
    styleDataRow(r, 3);
    r.getCell(2).numFmt = INTEGER_FMT;
    r.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };
    if (entry.rub != null) {
      r.getCell(3).numFmt = CURRENCY_FMT;
      r.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };
    } else {
      r.getCell(3).alignment = { vertical: 'middle', horizontal: 'center' };
    }
    if (entry.tone) {
      r.getCell(1).fill = STATUS_STYLES[entry.tone].fill;
      r.getCell(1).font = STATUS_STYLES[entry.tone].font;
    }
  }

  sheetSummary.addRow([]);
  const sectionTitleRow = sheetSummary.addRow([
    discrepancyRows.length > 0
      ? `Позиции с расхождениями (недостачи и излишки): ${discrepancyRows.length} поз.`
      : 'Расхождений не обнаружено — все позиции склада совпали с учётом CRM',
  ]);
  sectionTitleRow.getCell(1).font = {
    name: 'Calibri',
    size: 11,
    bold: true,
    color: { argb: 'FF0F172A' },
  };

  const summaryTableInfo = populateInventoryTable(
    sheetSummary,
    discrepancyRows,
    showCost,
  );
  autoFitColumns(sheetSummary, summaryTableInfo.headerRowIdx, summaryTableInfo.colCount, {
    1: { min: 20, max: 36 },
    2: { min: 24, max: 44 },
    4: { min: 19, max: 26 },
  });

  // ── Лист 2: «Полный список» ────────────────────────────────────────────────
  const sheetFull = workbook.addWorksheet('Полный список', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  styleTitleBanner(
    sheetFull,
    'iCase CRM — Полная ведомость инвентаризации склада',
    `${metaSubtitle} · Всего строк: ${allRows.length}`,
    totalCols,
  );

  const fullTableInfo = populateInventoryTable(sheetFull, allRows, showCost);
  autoFitColumns(sheetFull, fullTableInfo.headerRowIdx, fullTableInfo.colCount, {
    1: { min: 20, max: 36 },
    2: { min: 24, max: 44 },
    4: { min: 19, max: 26 },
  });

  const docSuffix = draft.serverDocNum ? `-${draft.serverDocNum}` : '';
  await downloadWorkbook(
    workbook,
    `icase-inventory${docSuffix}-${buildDateStamp()}.xlsx`,
  );
}
