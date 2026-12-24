import type { Font, PDFRenderProps, Plugin, Schema, Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { PDFDocument, rgb } from '@pdfme/pdf-lib';
import {
  barcodes,
  ellipse,
  image,
  line,
  multiVariableText,
  rectangle,
  table,
  text,
} from '@pdfme/schemas';
import { PDFME_RU_PLUGIN_NAMES, withRussianPropPanel } from './pdfmeRuLocale';
import {
  A4_HEIGHT_MM,
  A4_WIDTH_MM,
  computeA4GridLayout,
  sanitizeDynamicFieldValue,
  uint8ToPdfBlob,
  type A4GridLayoutMetrics,
} from './printUtils';
import type { PrintDataMap, PrintTemplateRecord } from './types';

function withLocalizedDefaultSchema<S extends Schema, T extends Record<string, unknown>>(
  plugin: Plugin<S>,
  patch: T,
): Plugin<S> {
  if (!plugin || !plugin.propPanel) return plugin;
  return {
    ...plugin,
    propPanel: {
      ...plugin.propPanel,
      defaultSchema: {
        ...plugin.propPanel.defaultSchema,
        ...patch,
      },
    },
  };
}

function renderCleanMultiVariableString(
  rawPattern: string,
  rawJsonValue: string,
): string {
  if (!rawPattern) return '';
  const normalizedPattern = rawPattern.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, '{$1}');
  const placeholders = Array.from(normalizedPattern.matchAll(/\{([^{}]+)\}/g)).map((m) => m[1]);
  if (placeholders.length === 0) {
    return sanitizeDynamicFieldValue(normalizedPattern);
  }

  let parsedMap: Record<string, unknown> = {};
  if (rawJsonValue && rawJsonValue.trim().startsWith('{')) {
    try {
      parsedMap = JSON.parse(rawJsonValue) as Record<string, unknown>;
    } catch {
      parsedMap = {};
    }
  }

  const cleanValues: Record<string, string> = {};
  let nonEmptyCount = 0;

  for (const key of placeholders) {
    let val = sanitizeDynamicFieldValue(parsedMap[key]);
    if (val && key === 'battery') {
      const hasAkbInPattern = /АКБ\s*\{battery\}/i.test(normalizedPattern);
      const hasPctInPattern = /\{battery\}\s*%/i.test(normalizedPattern);
      if (hasAkbInPattern) {
        val = val.replace(/^АКБ\s*/i, '').trim();
      }
      if (hasPctInPattern) {
        val = val.replace(/\s*%$/, '').trim();
      }
    }
    cleanValues[key] = val;
    if (val) {
      nonEmptyCount += 1;
    }
  }

  if (nonEmptyCount === 0) {
    return '';
  }

  let textOut = normalizedPattern;
  for (const key of Array.from(new Set(placeholders))) {
    const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const val = cleanValues[key];
    if (!val) {
      textOut = textOut
        .replace(new RegExp(`\\s*[•·|,-]?\\s*(?:АКБ\\s*)?\\{${esc}\\}\\s*%?`, 'gi'), '')
        .replace(new RegExp(`\\{${esc}\\}\\s*[₽%]?`, 'gi'), '');
    } else {
      textOut = textOut.replace(new RegExp(`\\{${esc}\\}`, 'g'), val);
    }
  }

  return textOut
    .replace(/\s*[•·|]\s*[•·|]\s*/g, ' • ')
    .replace(/^[•·|,\s-]+|[•·|,\s-]+$/g, '')
    .trim();
}

const DEFAULT_TABLE_HEAD = ['Наименование', 'Кол-во', 'Цена', 'Сумма'];
const DEFAULT_TABLE_CONTENT = JSON.stringify([
  ['iPhone 16 Pro 256GB Natural Titanium', '1 шт.', '119 990 ₽', '119 990 ₽'],
  ['Защитное стекло 3D', '1 шт.', '1 500 ₽', '1 500 ₽'],
]);

const baseTextPlugin = withLocalizedDefaultSchema(text, {
  fontName: 'Montserrat',
  content: 'Текст надписи',
});

type TextPluginSchema = typeof baseTextPlugin extends Plugin<infer S> ? S : Schema;

const localizedTextPlugin: Plugin<TextPluginSchema> = {
  ...baseTextPlugin,
  pdf: async (arg: PDFRenderProps<TextPluginSchema>) => {
    const cleanVal = sanitizeDynamicFieldValue(arg.value);
    if (!cleanVal) {
      return;
    }
    await text.pdf({
      ...arg,
      value: cleanVal,
    });
  },
};

const baseMvtPlugin = withLocalizedDefaultSchema(multiVariableText, {
  fontName: 'Montserrat',
  text: '{model} • {storage}',
  variables: ['model', 'storage'],
  content: JSON.stringify({ model: 'iPhone 16 Pro', storage: '256 GB' }),
});

type MvtPluginSchema = typeof baseMvtPlugin extends Plugin<infer S> ? S : Schema;

const localizedMvtPlugin: Plugin<MvtPluginSchema> = {
  ...baseMvtPlugin,
  pdf: async (arg: PDFRenderProps<MvtPluginSchema>) => {
    const schemaObj = arg.schema as Schema & { text?: string };
    const finalString = renderCleanMultiVariableString(
      typeof schemaObj.text === 'string' ? schemaObj.text : '',
      typeof arg.value === 'string' ? arg.value : '',
    );
    if (!finalString) {
      return;
    }
    await text.pdf({
      ...(arg as unknown as PDFRenderProps<TextPluginSchema>),
      value: finalString,
    });
  },
};

const baseTableDefault = (table.propPanel?.defaultSchema ?? {}) as Record<string, unknown>;
const baseHeadStyles =
  baseTableDefault.headStyles && typeof baseTableDefault.headStyles === 'object'
    ? (baseTableDefault.headStyles as Record<string, unknown>)
    : {};
const baseBodyStyles =
  baseTableDefault.bodyStyles && typeof baseTableDefault.bodyStyles === 'object'
    ? (baseTableDefault.bodyStyles as Record<string, unknown>)
    : {};

const localizedTablePlugin = withLocalizedDefaultSchema(table, {
  head: DEFAULT_TABLE_HEAD,
  headWidthPercentages: [46, 14, 20, 20],
  content: DEFAULT_TABLE_CONTENT,
  headStyles: {
    ...baseHeadStyles,
    fontName: 'Montserrat-Bold',
    fontSize: 8.5,
    backgroundColor: '#1E3A8A',
    fontColor: '#FFFFFF',
  },
  bodyStyles: {
    ...baseBodyStyles,
    fontName: 'Montserrat',
    fontSize: 8.5,
    alternateBackgroundColor: '#F8FAFC',
  },
});

const localizedCode128Plugin = withLocalizedDefaultSchema(barcodes.code128, {
  content: '356789012345678',
});

const localizedEan13Plugin = withLocalizedDefaultSchema(barcodes.ean13, {
  content: '4607001234562',
});

const localizedQrPlugin = withLocalizedDefaultSchema(barcodes.qrcode, {
  content: 'https://icase52.ru',
});

/**
 * Полный русифицированный реестр плагинов @pdfme/schemas (загружается лениво только при печати или открытии конструктора).
 */
function asGenericPlugin<S extends Schema>(p: Plugin<S>): Plugin<Schema> {
  return p as unknown as Plugin<Schema>;
}

export const PDFME_PLUGINS: Record<string, Plugin<Schema>> = {
  [PDFME_RU_PLUGIN_NAMES.text]: asGenericPlugin(withRussianPropPanel(localizedTextPlugin)),
  [PDFME_RU_PLUGIN_NAMES.multiVariableText]: asGenericPlugin(withRussianPropPanel(localizedMvtPlugin)),
  [PDFME_RU_PLUGIN_NAMES.table]: asGenericPlugin(withRussianPropPanel(localizedTablePlugin)),
  [PDFME_RU_PLUGIN_NAMES.code128]: asGenericPlugin(withRussianPropPanel(localizedCode128Plugin)),
  [PDFME_RU_PLUGIN_NAMES.ean13]: asGenericPlugin(withRussianPropPanel(localizedEan13Plugin)),
  [PDFME_RU_PLUGIN_NAMES.qrcode]: asGenericPlugin(withRussianPropPanel(localizedQrPlugin)),
  [PDFME_RU_PLUGIN_NAMES.image]: asGenericPlugin(withRussianPropPanel(image)),
  [PDFME_RU_PLUGIN_NAMES.line]: asGenericPlugin(withRussianPropPanel(line)),
  [PDFME_RU_PLUGIN_NAMES.rectangle]: asGenericPlugin(withRussianPropPanel(rectangle)),
  [PDFME_RU_PLUGIN_NAMES.ellipse]: asGenericPlugin(withRussianPropPanel(ellipse)),
};

let cachedFontPromise: Promise<Font> | null = null;

async function fetchFontBuffer(relativePath: string): Promise<ArrayBuffer> {
  const res = await fetch(relativePath);
  if (!res.ok) {
    throw new Error(`Не удалось загрузить шрифт ${relativePath} (HTTP ${res.status})`);
  }
  return res.arrayBuffer();
}

export async function getPdfmeFontsCore(): Promise<Font> {
  if (!cachedFontPromise) {
    cachedFontPromise = Promise.all([
      fetchFontBuffer('/fonts/Montserrat-Regular.ttf'),
      fetchFontBuffer('/fonts/Montserrat-Bold.ttf'),
      fetchFontBuffer('/fonts/Montserrat-Italic.ttf').catch(() => null),
    ])
      .then(([regular, bold, italic]) => {
        const fonts: Font = {
          Montserrat: {
            data: regular,
            fallback: true,
          },
          'Montserrat-Bold': {
            data: bold,
            fallback: false,
          },
        };
        if (italic) {
          fonts['Montserrat-Italic'] = {
            data: italic,
            fallback: false,
          };
        }
        return fonts;
      })
      .catch((err) => {
        cachedFontPromise = null;
        throw err;
      });
  }
  return cachedFontPromise;
}

function withVariableAliases(raw: PrintDataMap): PrintDataMap {
  const out: PrintDataMap = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = sanitizeDynamicFieldValue(v);
  }
  if (!out.storage && out.memory) out.storage = out.memory;
  if (!out.memory && out.storage) out.memory = out.storage;
  if (!out.warranty && out.warranty_period) out.warranty = out.warranty_period;
  if (!out.warranty_period && out.warranty) out.warranty_period = out.warranty;
  if (!out.prepayment && out.deposit_sum) out.prepayment = out.deposit_sum;
  if (!out.deposit_sum && out.prepayment) out.deposit_sum = out.prepayment;
  if (!out.comment && out.preorder_note && out.preorder_note !== '—') {
    out.comment = out.preorder_note;
  }
  if (!out.code_caption) {
    out.code_caption = out.imei || out.sku || '';
  }
  if (!out.imei_short) {
    out.imei_short =
      out.imei && out.imei.length > 6
        ? `IMEI •••• ${out.imei.slice(-4)}`
        : out.imei
          ? `S/N: ${out.imei}`
          : out.sku
            ? `SKU: ${out.sku}`
            : '';
  }
  if (!out.imei_line) {
    out.imei_line = out.imei
      ? `IMEI/SN: ${out.imei}`
      : out.sku
        ? `SKU: ${out.sku}`
        : '';
  }
  return out;
}

function stripBaseKeySuffix(fieldName: string): string {
  return fieldName.replace(/_\d+$/, '');
}

function ensureValidEan13(candidate: string): string {
  const digits = candidate.replace(/\D+/g, '');
  if (digits.length === 12 || digits.length === 13) {
    const d12 = digits.slice(0, 12);
    let sum = 0;
    for (let i = 0; i < 12; i += 1) {
      sum += Number(d12[i]) * (i % 2 === 0 ? 1 : 3);
    }
    const check = (10 - (sum % 10)) % 10;
    return `${d12}${check}`;
  }
  return '4607001234562';
}

function prepareTemplateAndInputs(
  rawTemplate: Template,
  itemsData: PrintDataMap[],
): { template: Template; inputs: Array<Record<string, string>> } {
  const template = JSON.parse(JSON.stringify(rawTemplate)) as Template;

  for (const page of template.schemas) {
    for (const field of page) {
      if (field.type === 'multiVariableText') {
        const mvt = field as Schema & { text?: string; variables?: string[] };
        if (typeof mvt.text === 'string' && mvt.text.includes('{{')) {
          mvt.text = mvt.text.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, '{$1}');
        }
        if (typeof mvt.text === 'string') {
          const vars = Array.from(mvt.text.matchAll(/\{([^{}]+)\}/g)).map((m) => m[1]);
          mvt.variables = Array.from(new Set(vars));
        }
      }
    }
  }

  const schemaFields: Schema[] = template.schemas.flat();
  const fieldByName = new Map<string, Schema>();
  for (const field of schemaFields) {
    if (field.name) {
      fieldByName.set(field.name, field);
    }
  }

  const inputs = itemsData.map((rawItem) => {
    const aliased = withVariableAliases(rawItem);
    const row: Record<string, string> = {};

    for (const [name, field] of fieldByName.entries()) {
      if (field.readOnly) {
        row[name] = typeof field.content === 'string' ? field.content : '';
        continue;
      }

      const baseKey = stripBaseKeySuffix(name);
      const hasDirectKey = Object.prototype.hasOwnProperty.call(aliased, name);
      const hasBaseKey = Object.prototype.hasOwnProperty.call(aliased, baseKey);
      const suppliedRaw = hasDirectKey
        ? aliased[name]
        : hasBaseKey
          ? aliased[baseKey]
          : undefined;

      if (field.type === 'table') {
        if (suppliedRaw && suppliedRaw.trim().startsWith('[')) {
          row[name] = suppliedRaw;
        } else if (aliased.items_table && aliased.items_table.trim().startsWith('[')) {
          row[name] = aliased.items_table;
        } else if (typeof field.content === 'string' && field.content.trim().startsWith('[')) {
          row[name] = field.content;
        } else {
          row[name] = DEFAULT_TABLE_CONTENT;
        }
        continue;
      }

      if (field.type === 'multiVariableText') {
        const mvt = field as Schema & { text?: string; variables?: string[] };
        const vars = Array.isArray(mvt.variables) ? mvt.variables : [];
        let sampleObj: Record<string, string> = {};
        if (typeof field.content === 'string' && field.content.trim().startsWith('{')) {
          try {
            sampleObj = JSON.parse(field.content) as Record<string, string>;
          } catch {
            sampleObj = {};
          }
        }
        const resolvedMap: Record<string, string> = {};
        for (const vKey of vars) {
          const hasInAliased = Object.prototype.hasOwnProperty.call(aliased, vKey);
          resolvedMap[vKey] = hasInAliased
            ? sanitizeDynamicFieldValue(aliased[vKey])
            : sanitizeDynamicFieldValue(sampleObj[vKey]);
        }
        row[name] = JSON.stringify(resolvedMap);
        continue;
      }

      if (field.type === 'image') {
        const imgVal = suppliedRaw || (typeof field.content === 'string' ? field.content : '');
        row[name] = imgVal.startsWith('data:image/')
          ? imgVal
          : typeof field.content === 'string'
            ? field.content
            : '';
        continue;
      }

      if (field.type === 'ean13') {
        const candidate =
          suppliedRaw ||
          aliased.sku ||
          aliased.barcode_imei ||
          (typeof field.content === 'string' ? field.content : '');
        row[name] = ensureValidEan13(candidate);
        continue;
      }

      if (field.type === 'code128') {
        const candidate =
          (suppliedRaw || aliased.barcode_imei || aliased.imei || aliased.sku || '')
            .replace(/[^\x20-\x7E]/g, '')
            .trim() ||
          (typeof field.content === 'string' && field.content.trim()
            ? field.content.trim()
            : '000000000000000');
        row[name] = candidate;
        continue;
      }

      if (field.type === 'qrcode') {
        const candidate =
          suppliedRaw ||
          aliased.qr_code ||
          aliased.imei ||
          aliased.sku ||
          (typeof field.content === 'string' && field.content.trim()
            ? field.content.trim()
            : 'https://icase52.ru');
        row[name] = candidate;
        continue;
      }

      if (suppliedRaw !== undefined) {
        let cleaned = sanitizeDynamicFieldValue(suppliedRaw);
        if (baseKey === 'battery' && cleaned && /^\d{1,3}$/.test(cleaned)) {
          cleaned = `АКБ ${cleaned}%`;
        }
        row[name] = cleaned;
      } else if (typeof field.content === 'string') {
        row[name] = sanitizeDynamicFieldValue(field.content);
      } else {
        row[name] = '';
      }
    }

    return row;
  });

  return { template, inputs };
}

const MM_TO_PT = 72 / 25.4;

export async function imposePdfOnA4GridCore(
  singlePdfBytes: Uint8Array,
  metrics: A4GridLayoutMetrics,
  options?: { cutMarks?: boolean; fillSingleSheet?: boolean },
): Promise<Uint8Array> {
  const srcDoc = await PDFDocument.load(singlePdfBytes);
  const srcPageCount = srcDoc.getPageCount();
  if (srcPageCount === 0) return singlePdfBytes;

  const outDoc = await PDFDocument.create();
  const pageIndices = Array.from({ length: srcPageCount }, (_, i) => i);
  const embeddedPages = await outDoc.embedPdf(srcDoc, pageIndices);

  const fillSheet = Boolean(options?.fillSingleSheet) && embeddedPages.length === 1;
  const cellsToPlace = fillSheet
    ? Array.from({ length: metrics.perPage }, () => embeddedPages[0])
    : embeddedPages;

  const a4W = A4_WIDTH_MM * MM_TO_PT;
  const a4H = A4_HEIGHT_MM * MM_TO_PT;
  const cellW = metrics.itemWidthMm * MM_TO_PT;
  const cellH = metrics.itemHeightMm * MM_TO_PT;
  const gapPt = metrics.gapMm * MM_TO_PT;

  const totalGridW = metrics.cols * cellW + Math.max(0, metrics.cols - 1) * gapPt;
  const totalGridH = metrics.rows * cellH + Math.max(0, metrics.rows - 1) * gapPt;
  const startX = Math.max(metrics.marginMm * MM_TO_PT, (a4W - totalGridW) / 2);
  const topOffset = Math.max(metrics.marginMm * MM_TO_PT, (a4H - totalGridH) / 2);

  const drawCutBorder = options?.cutMarks !== false;

  for (let offset = 0; offset < cellsToPlace.length; offset += metrics.perPage) {
    const sheet = outDoc.addPage([a4W, a4H]);
    const chunk = cellsToPlace.slice(offset, offset + metrics.perPage);

    chunk.forEach((embedded, idx) => {
      const col = idx % metrics.cols;
      const row = Math.floor(idx / metrics.cols);
      const x = startX + col * (cellW + gapPt);
      const y = a4H - topOffset - (row + 1) * cellH - row * gapPt;

      sheet.drawPage(embedded, {
        x,
        y,
        width: cellW,
        height: cellH,
      });

      if (drawCutBorder) {
        sheet.drawRectangle({
          x,
          y,
          width: cellW,
          height: cellH,
          borderColor: rgb(0.8, 0.84, 0.88),
          borderWidth: 0.4,
        });
      }
    });
  }

  return outDoc.save();
}

export async function generateRawPdfBytesCore(
  templateOrRecord: Template | PrintTemplateRecord,
  itemsData: PrintDataMap[],
): Promise<Uint8Array> {
  if (itemsData.length === 0) {
    throw new Error('Нет данных для формирования ценника');
  }
  const isRecord =
    'schema' in templateOrRecord &&
    templateOrRecord.schema &&
    typeof templateOrRecord.schema === 'object';

  const rawTemplate: Template = isRecord
    ? (templateOrRecord as PrintTemplateRecord).schema
    : (templateOrRecord as Template);

  const font = await getPdfmeFontsCore();
  const { template, inputs } = prepareTemplateAndInputs(rawTemplate, itemsData);

  return generate({
    template,
    inputs,
    plugins: PDFME_PLUGINS,
    options: { font },
  });
}

export async function generatePdfBlobCore(
  templateOrRecord: Template | PrintTemplateRecord,
  itemsData: PrintDataMap[],
  options?: { forceA4Grid?: boolean; fillA4Sheet?: boolean },
): Promise<Blob> {
  if (itemsData.length === 0) {
    throw new Error('Нет данных для формирования документа');
  }

  const isRecord =
    'schema' in templateOrRecord &&
    templateOrRecord.schema &&
    typeof templateOrRecord.schema === 'object';

  const rawTemplate: Template = isRecord
    ? (templateOrRecord as PrintTemplateRecord).schema
    : (templateOrRecord as Template);

  const font = await getPdfmeFontsCore();
  const { template, inputs } = prepareTemplateAndInputs(rawTemplate, itemsData);

  const pdfBytes = await generate({
    template,
    inputs,
    plugins: PDFME_PLUGINS,
    options: { font },
  });

  const record = isRecord ? (templateOrRecord as PrintTemplateRecord) : null;
  const useA4Grid =
    options?.forceA4Grid !== undefined
      ? options.forceA4Grid
      : Boolean(record?.a4Grid?.enabled && record.widthMm < 200 && record.heightMm < 280);

  if (useA4Grid) {
    const wMm =
      record?.widthMm ??
      (typeof rawTemplate.basePdf === 'object' &&
      rawTemplate.basePdf !== null &&
      'width' in rawTemplate.basePdf
        ? Number(rawTemplate.basePdf.width)
        : 58);
    const hMm =
      record?.heightMm ??
      (typeof rawTemplate.basePdf === 'object' &&
      rawTemplate.basePdf !== null &&
      'height' in rawTemplate.basePdf
        ? Number(rawTemplate.basePdf.height)
        : 40);
    const metrics = computeA4GridLayout(wMm, hMm, record?.a4Grid);
    const imposedBytes = await imposePdfOnA4GridCore(pdfBytes, metrics, {
      cutMarks: record?.a4Grid?.cutMarks ?? true,
      fillSingleSheet: options?.fillA4Sheet ?? false,
    });
    return uint8ToPdfBlob(imposedBytes);
  }

  return uint8ToPdfBlob(pdfBytes);
}
