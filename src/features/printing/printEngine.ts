import { notifications } from '@mantine/notifications';
import type { Font, Template } from '@pdfme/common';
import {
  getDefaultPrintTemplateSync,
  getPrintTemplateByIdSync,
  listPrintTemplatesSync,
} from '../../api/printTemplates';
import { PRESET_PRICE_TAG_IDS } from './presets';
import {
  formatPriceTagInputs,
  type PriceTagItemInput,
  type PriceTagStoreConfig,
} from './priceTagFormatter';
import {
  connectQz,
  loadQzSettings,
  printPdfViaQz,
  resolvePreferredPriceTagFormat,
} from './qzService';
import {
  A4_HEIGHT_MM,
  A4_WIDTH_MM,
  computeA4GridLayout,
  sanitizeDynamicFieldValue,
  uint8ToPdfBlob,
  type A4GridLayoutMetrics,
} from './printUtils';
import type {
  PriceTagPreferredFormat,
  PrintDataMap,
  PrintTemplatePurpose,
  PrintTemplateRecord,
  PrintTemplateType,
  QzRoutingSettings,
} from './types';

export {
  computeA4GridLayout,
  formatPriceTagInputs,
  sanitizeDynamicFieldValue,
  uint8ToPdfBlob,
  type A4GridLayoutMetrics,
  type PriceTagItemInput,
  type PriceTagStoreConfig,
};

export async function getPdfmeFonts(): Promise<Font> {
  const core = await import('./printEngineCore');
  return core.getPdfmeFontsCore();
}

export async function imposePdfOnA4Grid(
  singlePdfBytes: Uint8Array,
  metrics: A4GridLayoutMetrics,
  options?: { cutMarks?: boolean; fillSingleSheet?: boolean },
): Promise<Uint8Array> {
  const core = await import('./printEngineCore');
  return core.imposePdfOnA4GridCore(singlePdfBytes, metrics, options);
}

export async function generateRawPdfBytes(
  templateOrRecord: Template | PrintTemplateRecord,
  itemsData: PrintDataMap[],
): Promise<Uint8Array> {
  const core = await import('./printEngineCore');
  return core.generateRawPdfBytesCore(templateOrRecord, itemsData);
}

export async function generatePdfBlob(
  templateOrRecord: Template | PrintTemplateRecord,
  itemsData: PrintDataMap[],
  options?: { forceA4Grid?: boolean; fillA4Sheet?: boolean },
): Promise<Blob> {
  const core = await import('./printEngineCore');
  return core.generatePdfBlobCore(templateOrRecord, itemsData, options);
}

export async function dispatchPdfBytesToPrinter(
  pdfBytes: Uint8Array,
  options: {
    routeType: PrintTemplateType;
    widthMm: number;
    heightMm: number;
    jobTitle: string;
    pagesCount: number;
    silentNotifications?: boolean;
  },
): Promise<PrintDocumentsResult> {
  const silent = Boolean(options.silentNotifications);
  const pdfBlob = uint8ToPdfBlob(pdfBytes);
  const qzSettings = loadQzSettings();
  const targetPrinter =
    qzSettings.printers[options.routeType] || qzSettings.printers.document;

  if (qzSettings.enabled && targetPrinter) {
    const qzReady = await connectQz();
    if (qzReady) {
      await printPdfViaQz(targetPrinter, pdfBlob, {
        widthMm: options.widthMm,
        heightMm: options.heightMm,
      });
      if (!silent) {
        notifications.show({
          color: 'teal',
          title: 'Отправлено на принтер (QZ Tray)',
          message: `${options.jobTitle} → ${targetPrinter}`,
        });
      }
      return {
        channel: 'qz',
        pages: options.pagesCount,
        printerName: targetPrinter,
      };
    }
  }

  await printPdfViaIframe(pdfBlob);
  if (!silent) {
    notifications.show({
      color: 'blue',
      title: 'Ценники отправлены на печать',
      message: `${options.jobTitle} (диалог печати)`,
    });
  }
  return {
    channel: 'iframe',
    pages: options.pagesCount,
  };
}

export async function openPdfPreview(
  templateOrRecord: Template | PrintTemplateRecord,
  itemsData: PrintDataMap[],
  options?: { forceA4Grid?: boolean; fillA4Sheet?: boolean },
): Promise<void> {
  const blob = await generatePdfBlob(templateOrRecord, itemsData, options);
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
  options?: { silentNotifications?: boolean; forceA4Grid?: boolean; fillA4Sheet?: boolean },
): Promise<PrintDocumentsResult> {
  const silent = Boolean(options?.silentNotifications);
  const useA4Grid =
    options?.forceA4Grid !== undefined
      ? options.forceA4Grid
      : Boolean(
          templateRecord.a4Grid?.enabled &&
            templateRecord.widthMm < 200 &&
            templateRecord.heightMm < 280,
        );

  try {
    const pdfBlob = await generatePdfBlob(templateRecord, itemsData, {
      forceA4Grid: useA4Grid,
      fillA4Sheet: options?.fillA4Sheet ?? false,
    });
    const qzSettings = loadQzSettings();
    const effectiveRouteType: PrintTemplateType = useA4Grid ? 'document' : templateRecord.type;
    const targetPrinter = qzSettings.printers[effectiveRouteType] || qzSettings.printers.document;

    if (qzSettings.enabled && targetPrinter) {
      const qzReady = await connectQz();
      if (qzReady) {
        await printPdfViaQz(targetPrinter, pdfBlob, {
          widthMm: useA4Grid ? A4_WIDTH_MM : templateRecord.widthMm,
          heightMm: useA4Grid ? A4_HEIGHT_MM : templateRecord.heightMm,
        });
        if (!silent) {
          notifications.show({
            color: 'teal',
            title: 'Отправлено на принтер (QZ Tray)',
            message: `${templateRecord.name}${useA4Grid ? ' (сетка А4)' : ''} → ${targetPrinter}`,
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
        message: `${templateRecord.name}${useA4Grid ? ' · сетка ценников на А4' : ''} (диалог печати)`,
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

export function isShowcasePriceTagTemplate(tpl: PrintTemplateRecord): boolean {
  return Boolean(tpl.a4Grid?.enabled || tpl.heightMm >= 85 || tpl.widthMm >= 72);
}

/**
 * Автоматически подбирает шаблон ценника по состоянию товара (Новый -> price_new, Б/У -> price_used)
 * и формату принтера из Настроек (thermal 58×40 или showcase 75×120 сеткой на А4).
 */
export function resolveAutoPriceTagTemplate(
  conditionKind: 'new' | 'used',
  templates: PrintTemplateRecord[] = listPrintTemplatesSync(),
  qzSettings: QzRoutingSettings = loadQzSettings(),
): PrintTemplateRecord {
  const targetPurpose: PrintTemplatePurpose =
    conditionKind === 'used' ? 'price_used' : 'price_new';
  const preferredFormat: PriceTagPreferredFormat = resolvePreferredPriceTagFormat(qzSettings);

  const priceTags = templates.filter(
    (t) =>
      t.type === 'price_tag' ||
      t.purpose === 'price_new' ||
      t.purpose === 'price_used',
  );

  const targetBuiltinId =
    conditionKind === 'used'
      ? preferredFormat === 'thermal'
        ? PRESET_PRICE_TAG_IDS.thermalUsed
        : PRESET_PRICE_TAG_IDS.showcaseUsed
      : preferredFormat === 'thermal'
        ? PRESET_PRICE_TAG_IDS.thermalNew
        : PRESET_PRICE_TAG_IDS.showcaseNew;

  const matchesFormat = (t: PrintTemplateRecord) =>
    preferredFormat === 'showcase'
      ? isShowcasePriceTagTemplate(t)
      : !isShowcasePriceTagTemplate(t);

  const customDefault = priceTags.find(
    (t) => t.purpose === targetPurpose && matchesFormat(t) && t.isDefault,
  );
  if (customDefault) return customDefault;

  const exactBuiltin = priceTags.find((t) => t.id === targetBuiltinId);
  if (exactBuiltin) return exactBuiltin;

  const byPurposeAndFormat = priceTags.find(
    (t) => t.purpose === targetPurpose && matchesFormat(t),
  );
  if (byPurposeAndFormat) return byPurposeAndFormat;

  const byPurposeOnly = priceTags.find((t) => t.purpose === targetPurpose);
  if (byPurposeOnly) return byPurposeOnly;

  return getDefaultPrintTemplateSync('price_tag');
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

export async function printWarrantyCardA4(
  itemsData: PrintDataMap[],
  options?: { silentNotifications?: boolean },
): Promise<PrintDocumentsResult> {
  const tpl =
    getPrintTemplateByIdSync('preset-warranty-a4') ??
    getDefaultPrintTemplateSync('document');
  return printDocuments(tpl, itemsData, options);
}
