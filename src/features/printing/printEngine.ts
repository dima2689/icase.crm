import { notifications } from '@mantine/notifications';
import type { Font, Plugin, Schema, Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import {
  barcodes,
  image,
  line,
  multiVariableText,
  rectangle,
  table,
  text,
} from '@pdfme/schemas';
import { getDefaultPrintTemplateSync, getPrintTemplateByIdSync } from '../../api/printTemplates';
import { connectQz, loadQzSettings, printPdfViaQz } from './qzService';
import type {
  PrintDataMap,
  PrintTemplateRecord,
  PrintTemplateType,
} from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const PDFME_PLUGINS: Record<string, Plugin<any>> = {
  text,
  multiVariableText,
  code128: barcodes.code128,
  ean13: barcodes.ean13,
  qrcode: barcodes.qrcode,
  image,
  line,
  rectangle,
  table,
};

let cachedFontPromise: Promise<Font> | null = null;

async function fetchFontBuffer(relativePath: string): Promise<ArrayBuffer> {
  const res = await fetch(relativePath);
  if (!res.ok) {
    throw new Error(`Не удалось загрузить шрифт ${relativePath} (HTTP ${res.status})`);
  }
  return res.arrayBuffer();
}

export async function getPdfmeFonts(): Promise<Font> {
  if (!cachedFontPromise) {
    cachedFontPromise = Promise.all([
      fetchFontBuffer('/fonts/Montserrat-Regular.ttf'),
      fetchFontBuffer('/fonts/Montserrat-Bold.ttf'),
    ])
      .then(([regular, bold]) => ({
        Montserrat: {
          data: regular,
          fallback: true,
        },
        'Montserrat-Bold': {
          data: bold,
          fallback: false,
        },
      }))
      .catch((err) => {
        cachedFontPromise = null;
        throw err;
      });
  }
  return cachedFontPromise;
}

/** Собирает словарь входных полей strictly по именам схем шаблона */
function normalizeInputsForTemplate(
  schema: Template,
  itemsData: PrintDataMap[],
): Array<Record<string, string>> {
  const schemaFields: Schema[] = schema.schemas.flat();
  const fieldByName = new Map<string, Schema>();
  for (const field of schemaFields) {
    if (field.name) {
      fieldByName.set(field.name, field);
    }
  }

  return itemsData.map((raw) => {
    const row: Record<string, string> = {};
    for (const [name, field] of fieldByName.entries()) {
      if (field.readOnly) {
        row[name] = typeof field.content === 'string' ? field.content : '';
        continue;
      }
      const supplied = raw[name];
      if (supplied !== undefined) {
        row[name] = String(supplied);
      } else if (typeof field.content === 'string') {
        row[name] = field.content;
      } else {
        row[name] = '';
      }
    }
    return row;
  });
}

/** Генерирует единый PDF Blob (1 элемент массива itemsData = 1 страница) */
export async function generatePdfBlob(
  templateOrRecord: Template | PrintTemplateRecord,
  itemsData: PrintDataMap[],
): Promise<Blob> {
  if (itemsData.length === 0) {
    throw new Error('Нет данных для формирования документа');
  }

  const template: Template =
    'schema' in templateOrRecord && templateOrRecord.schema && typeof templateOrRecord.schema === 'object'
      ? (templateOrRecord as PrintTemplateRecord).schema
      : (templateOrRecord as Template);

  const font = await getPdfmeFonts();
  const inputs = normalizeInputsForTemplate(template, itemsData);

  const pdfBytes = await generate({
    template,
    inputs,
    plugins: PDFME_PLUGINS,
    options: { font },
  });

  // Копируем в ArrayBuffer, чтобы избежать несовместимости SharedArrayBuffer / ArrayBufferLike в TS 5.6
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  return new Blob([copy.buffer], { type: 'application/pdf' });
}

export async function openPdfPreview(
  templateOrRecord: Template | PrintTemplateRecord,
  itemsData: PrintDataMap[],
): Promise<void> {
  const blob = await generatePdfBlob(templateOrRecord, itemsData);
  const url = URL.createObjectURL(blob);
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'icase-preview.pdf';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Печать PDF Blob через скрытый iframe (авто-fallback при отсутствии QZ Tray) */
export function printPdfViaIframe(pdfBlob: Blob): Promise<void> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(pdfBlob);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.src = url;

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
        URL.revokeObjectURL(url);
      }, 1500);
    };

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Если браузер заблокировал печать внутри iframe — открываем вкладку
        window.open(url, '_blank', 'noopener,noreferrer');
      }
      window.setTimeout(() => {
        cleanup();
        resolve();
      }, 1000);
    };

    iframe.onerror = () => {
      cleanup();
      resolve();
    };

    document.body.appendChild(iframe);
    // Страховочная очистка на случай, если iframe не вызвал onload
    window.setTimeout(() => {
      cleanup();
      resolve();
    }, 30_000);
  });
}

export interface PrintDocumentsResult {
  channel: 'qz' | 'iframe';
  pages: number;
  printerName?: string;
}

export async function printDocuments(
  templateRecord: PrintTemplateRecord,
  itemsData: PrintDataMap[],
  options?: { silentNotifications?: boolean },
): Promise<PrintDocumentsResult> {
  const silent = Boolean(options?.silentNotifications);

  try {
    const pdfBlob = await generatePdfBlob(templateRecord, itemsData);
    const qzSettings = loadQzSettings();
    const targetPrinter = qzSettings.printers[templateRecord.type];

    if (qzSettings.enabled && targetPrinter) {
      const qzReady = await connectQz();
      if (qzReady) {
        await printPdfViaQz(targetPrinter, pdfBlob, {
          widthMm: templateRecord.widthMm,
          heightMm: templateRecord.heightMm,
        });
        if (!silent) {
          notifications.show({
            color: 'teal',
            title: 'Отправлено на принтер (QZ Tray)',
            message: `${templateRecord.name} · ${itemsData.length} стр. → ${targetPrinter}`,
          });
        }
        return { channel: 'qz', pages: itemsData.length, printerName: targetPrinter };
      }
    }

    await printPdfViaIframe(pdfBlob);
    if (!silent) {
      notifications.show({
        color: 'blue',
        title: 'Документ отправлен на печать',
        message: `${templateRecord.name} · ${itemsData.length} стр. (браузер)`,
      });
    }
    return { channel: 'iframe', pages: itemsData.length };
  } catch (err) {
    if (!silent) {
      notifications.show({
        color: 'red',
        title: 'Ошибка печати',
        message: err instanceof Error ? err.message : 'Не удалось сформировать PDF для печати',
      });
    }
    throw err;
  }
}

export async function printByTemplateType(
  type: PrintTemplateType,
  itemsData: PrintDataMap[],
  options?: { silentNotifications?: boolean },
): Promise<PrintDocumentsResult> {
  const tpl = getDefaultPrintTemplateSync(type);
  return printDocuments(tpl, itemsData, options);
}

export async function printRepairActA4(
  itemsData: PrintDataMap[],
  options?: { silentNotifications?: boolean },
): Promise<PrintDocumentsResult> {
  const tpl =
    getPrintTemplateByIdSync('preset-repair-act-a4') ?? getDefaultPrintTemplateSync('document');
  return printDocuments(tpl, itemsData, options);
}

export async function printTradeInContractA4(
  itemsData: PrintDataMap[],
  options?: { silentNotifications?: boolean },
): Promise<PrintDocumentsResult> {
  const tpl =
    getPrintTemplateByIdSync('preset-tradein-contract-a4') ??
    getDefaultPrintTemplateSync('document');
  return printDocuments(tpl, itemsData, options);
}

export async function printPreorderReceiptA4(
  itemsData: PrintDataMap[],
  options?: { silentNotifications?: boolean },
): Promise<PrintDocumentsResult> {
  const tpl =
    getPrintTemplateByIdSync('preset-preorder-receipt-a4') ??
    getDefaultPrintTemplateSync('document');
  return printDocuments(tpl, itemsData, options);
}
