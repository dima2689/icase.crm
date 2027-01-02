import { notifications } from '@mantine/notifications';
import type { Font, Template } from '@pdfme/common';
import {
  getDefaultPrintTemplateSync,
  getPrintTemplateByIdSync,
  listPrintTemplatesSync,
} from '../../api/printTemplates';
import {
  isMobilePrintEnvironment,
  openQuickPdfPreviewInPlace,
  printPdfBlobInPlace,
} from '../../utils/directPdfPrint';
import { loadModuleConfig } from '../../core/config/moduleConfig';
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

  await printPdfBlobInPlace(pdfBytes, options.jobTitle);
  if (!silent && !isMobilePrintEnvironment()) {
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
  options?: { forceA4Grid?: boolean; fillA4Sheet?: boolean; title?: string },
): Promise<void> {
  const blob = await generatePdfBlob(templateOrRecord, itemsData, options);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const title =
    options?.title ||
    ('name' in templateOrRecord && typeof templateOrRecord.name === 'string'
      ? templateOrRecord.name
      : 'Предпросмотр PDF');
  openQuickPdfPreviewInPlace(bytes, title);
}

/** Печать PDF Blob на месте через directPdfPrint (скрытый iframe на ПК / QuickPrintPreviewModal на мобильном) */
export async function printPdfViaIframe(pdfBlob: Blob, title?: string): Promise<void> {
  const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
  await printPdfBlobInPlace(bytes, title);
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

    const pdfBytes = new Uint8Array(await pdfBlob.arrayBuffer());
    const printTitle = `${templateRecord.name}${useA4Grid ? ' (сетка А4)' : ''}`;
    const printCfg = loadModuleConfig().print;
    if (printCfg.toggles.showPrintPreviewBeforePrint) {
      openQuickPdfPreviewInPlace(pdfBytes, printTitle);
      return { channel: 'iframe', pages: itemsData.length };
    }
    await printPdfBlobInPlace(pdfBytes, printTitle);
    if (!silent && !isMobilePrintEnvironment()) {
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

export function resolveConfiguredDefaultTemplate(type: PrintTemplateType): PrintTemplateRecord {
  const logic = loadModuleConfig().print.logic;
  const preferredId =
    type === 'label'
      ? logic.defaultLabelTemplateId
      : type === 'price_tag'
        ? logic.defaultPriceTagTemplateId
        : type === 'document'
          ? logic.defaultA4TemplateId
          : '';
  if (preferredId) {
    const found = getPrintTemplateByIdSync(preferredId);
    if (found) return found;
  }
  return getDefaultPrintTemplateSync(type);
}

export async function printByTemplateType(
  type: PrintTemplateType,
  itemsData: PrintDataMap[],
  options?: { silentNotifications?: boolean },
): Promise<PrintDocumentsResult> {
  const tpl = resolveConfiguredDefaultTemplate(type);
  return printDocuments(tpl, itemsData, options);
}

export async function printSalesReceipt80mm(
  itemsData: PrintDataMap[],
  options?: { silentNotifications?: boolean },
): Promise<PrintDocumentsResult> {
  const tpl =
    getPrintTemplateByIdSync('preset-sales-receipt-80x150') ??
    getDefaultPrintTemplateSync('receipt');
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
