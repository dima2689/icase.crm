import type { Schema } from '@pdfme/common';
import { formatDateTime, formatMoney } from '../../utils/format';
import { printDocuments, type PrintDocumentsResult } from './printEngine';
import type { PrintDataMap, PrintTemplateRecord } from './types';

export interface InventoryPrintDiscrepancyRow {
  index: number;
  model: string;
  code: string;
  expectedQty: number;
  actualQty: number;
  deltaLabel: string;
  statusLabel: string;
  retailImpactText: string;
}

export interface InventoryActPrintPayload {
  docTitle: string;
  docNumber: string;
  warehouseLabel: string;
  categoryLabel: string;
  auditorName: string;
  startedAt: string;
  printedAt: string;
  expectedTotal: number;
  foundTotal: number;
  shortageCount: number;
  surplusCount: number;
  shortageRetailSum: number;
  surplusRetailSum: number;
  netRetailDiff: number;
  rows: InventoryPrintDiscrepancyRow[];
}

function textField(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  opts?: {
    fontSize?: number;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    color?: string;
    readOnly?: boolean;
    content?: string;
    lineHeight?: number;
  },
): Schema {
  return {
    name,
    type: 'text',
    position: { x, y },
    width,
    height,
    fontSize: opts?.fontSize ?? 8.5,
    fontName: opts?.bold ? 'Montserrat-Bold' : 'Montserrat',
    alignment: opts?.align ?? 'left',
    verticalAlignment: 'top',
    fontColor: opts?.color ?? '#0F172A',
    lineHeight: opts?.lineHeight ?? 1.28,
    content: opts?.content ?? '',
    readOnly: opts?.readOnly ?? false,
    backgroundColor: '',
  } as Schema;
}

function rectField(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  color = '#F8FAFC',
  borderColor = '#CBD5E1',
): Schema {
  return {
    name,
    type: 'rectangle',
    position: { x, y },
    width,
    height,
    borderWidth: 0.3,
    borderColor,
    color,
    readOnly: true,
    content: '',
  } as Schema;
}

function lineField(name: string, x: number, y: number, width: number): Schema {
  return {
    name,
    type: 'line',
    position: { x, y },
    width,
    height: 0.35,
    color: '#CBD5E1',
    readOnly: true,
    content: '',
  } as Schema;
}

const INVENTORY_ACT_TEMPLATE: PrintTemplateRecord = {
  id: 'preset-inventory-act-a4',
  name: 'Акт инвентаризации склада (A4)',
  type: 'document',
  widthMm: 210,
  heightMm: 297,
  isDefault: false,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
  schema: {
    basePdf: {
      width: 210,
      height: 297,
      padding: [10, 12, 10, 12],
    },
    schemas: [
      [
        textField('act_header', 12, 12, 130, 8, {
          fontSize: 13,
          bold: true,
        }),
        textField('page_badge', 148, 13, 50, 6, {
          fontSize: 8.5,
          align: 'right',
          color: '#475569',
        }),
        textField('act_meta_left', 12, 21, 110, 14, {
          fontSize: 8.5,
          color: '#334155',
        }),
        textField('act_meta_right', 124, 21, 74, 14, {
          fontSize: 8.5,
          align: 'right',
          color: '#334155',
        }),
        rectField('kpi_box', 12, 37, 186, 20, '#F8FAFC', '#CBD5E1'),
        textField('kpi_col_1', 16, 40, 44, 14, { fontSize: 8.5, bold: true }),
        textField('kpi_col_2', 62, 40, 44, 14, { fontSize: 8.5, bold: true }),
        textField('kpi_col_3', 108, 40, 44, 14, { fontSize: 8.5, bold: true }),
        textField('kpi_col_4', 152, 40, 42, 14, {
          fontSize: 8.5,
          bold: true,
          align: 'right',
        }),
        textField('section_title', 12, 61, 186, 6, {
          fontSize: 9.5,
          bold: true,
        }),
        lineField('tbl_top_line', 12, 68, 186),
        textField('col_hdr_item', 12, 70, 92, 5, {
          fontSize: 7.5,
          bold: true,
          color: '#475569',
          readOnly: true,
          content: '№ · Позиция / IMEI / S/N',
        }),
        textField('col_hdr_qty', 106, 70, 32, 5, {
          fontSize: 7.5,
          bold: true,
          color: '#475569',
          readOnly: true,
          content: 'База → Факт',
        }),
        textField('col_hdr_status', 140, 70, 28, 5, {
          fontSize: 7.5,
          bold: true,
          color: '#475569',
          readOnly: true,
          content: 'Статус',
        }),
        textField('col_hdr_sum', 170, 70, 28, 5, {
          fontSize: 7.5,
          bold: true,
          align: 'right',
          color: '#475569',
          readOnly: true,
          content: 'Розница',
        }),
        lineField('tbl_hdr_line', 12, 76, 186),
        textField('rows_col_item', 12, 78, 92, 178, {
          fontSize: 8,
          lineHeight: 1.35,
        }),
        textField('rows_col_qty', 106, 78, 32, 178, {
          fontSize: 8,
          lineHeight: 1.35,
        }),
        textField('rows_col_status', 140, 78, 28, 178, {
          fontSize: 8,
          lineHeight: 1.35,
        }),
        textField('rows_col_sum', 170, 78, 28, 178, {
          fontSize: 8,
          align: 'right',
          lineHeight: 1.35,
        }),
        lineField('footer_sep', 12, 260, 186),
        textField('footer_summary', 12, 263, 186, 8, {
          fontSize: 8.5,
          bold: true,
        }),
        textField('sign_left', 12, 276, 88, 10, {
          fontSize: 8.5,
          color: '#334155',
        }),
        textField('sign_right', 110, 276, 88, 10, {
          fontSize: 8.5,
          align: 'right',
          color: '#334155',
        }),
      ],
    ],
  },
};

function truncateLine(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export async function printInventoryDiscrepancyAct(
  payload: InventoryActPrintPayload,
): Promise<PrintDocumentsResult> {
  const ROWS_PER_PAGE = 22;
  const sourceRows =
    payload.rows.length > 0
      ? payload.rows
      : [
          {
            index: 1,
            model: 'Расхождений не выявлено (все позиции совпали с базой)',
            code: '—',
            expectedQty: payload.expectedTotal,
            actualQty: payload.foundTotal,
            deltaLabel: '0',
            statusLabel: 'Совпадает',
            retailImpactText: formatMoney(0),
          },
        ];

  const chunks: InventoryPrintDiscrepancyRow[][] = [];
  for (let i = 0; i < sourceRows.length; i += ROWS_PER_PAGE) {
    chunks.push(sourceRows.slice(i, i + ROWS_PER_PAGE));
  }

  const totalPages = chunks.length;
  const pages: PrintDataMap[] = chunks.map((chunk, pageIdx) => {
    const itemLines: string[] = [];
    const qtyLines: string[] = [];
    const statusLines: string[] = [];
    const sumLines: string[] = [];

    for (const r of chunk) {
      const codePart = r.code && r.code !== '—' ? ` [${r.code}]` : '';
      itemLines.push(truncateLine(`${r.index}. ${r.model}${codePart}`, 56));
      qtyLines.push(`${r.expectedQty} → ${r.actualQty} (${r.deltaLabel})`);
      statusLines.push(truncateLine(r.statusLabel, 17));
      sumLines.push(r.retailImpactText);
    }

    const netSign = payload.netRetailDiff > 0 ? '+' : '';

    return {
      act_header: `${payload.docTitle} № ${payload.docNumber}`,
      page_badge: `Стр. ${pageIdx + 1} из ${totalPages}`,
      act_meta_left: `Склад / точка: ${payload.warehouseLabel}\nКатегория: ${payload.categoryLabel}`,
      act_meta_right: `Начата: ${formatDateTime(payload.startedAt)}\nПечать: ${formatDateTime(payload.printedAt)}`,
      kpi_col_1: `По базе: ${payload.expectedTotal} шт.\nНайдено: ${payload.foundTotal} шт.`,
      kpi_col_2: `Недостача: ${payload.shortageCount} шт.\n${formatMoney(payload.shortageRetailSum)}`,
      kpi_col_3: `Излишки: ${payload.surplusCount} шт.\n${formatMoney(payload.surplusRetailSum)}`,
      kpi_col_4: `Баланс розницы:\n${netSign}${formatMoney(payload.netRetailDiff)}`,
      section_title:
        payload.rows.length > 0
          ? `Ведомость расхождений и внеучётных позиций (${payload.rows.length} поз.)`
          : 'Результат инвентаризации: расхождений нет',
      rows_col_item: itemLines.join('\n'),
      rows_col_qty: qtyLines.join('\n'),
      rows_col_status: statusLines.join('\n'),
      rows_col_sum: sumLines.join('\n'),
      footer_summary: `Проверил: ${payload.auditorName}   |   Недостача: ${formatMoney(payload.shortageRetailSum)}   |   Излишки: ${formatMoney(payload.surplusRetailSum)}`,
      sign_left: 'Сдал / Проверил: _______________________',
      sign_right: 'Принял / Управляющий: ___________________',
    };
  });

  return printDocuments(INVENTORY_ACT_TEMPLATE, pages);
}
