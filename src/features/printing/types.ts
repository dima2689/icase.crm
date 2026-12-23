import type { Template } from '@pdfme/common';

export type PrintTemplateType = 'label' | 'price_tag' | 'document' | 'receipt';

export type PrintTemplatePurpose =
  | 'price_new'
  | 'price_used'
  | 'imei_label'
  | 'warranty_card'
  | 'tradein_contract'
  | 'preorder_receipt'
  | 'sales_receipt'
  | 'repair_act'
  | 'custom';

export type PriceTagPreferredFormat = 'thermal' | 'showcase';

export const PRINT_TEMPLATE_TYPE_LABELS: Record<
  PrintTemplateType,
  { label: string; shortLabel: string; color: string }
> = {
  label: { label: 'Термоэтикетка', shortLabel: 'Этикетка', color: 'blue' },
  price_tag: { label: 'Ценник на витрину', shortLabel: 'Ценник', color: 'teal' },
  receipt: { label: 'Товарный чек / лента', shortLabel: 'Чек', color: 'orange' },
  document: { label: 'Документ А4 / А5', shortLabel: 'Документ', color: 'indigo' },
};

export const PRINT_TEMPLATE_PURPOSE_LABELS: Record<PrintTemplatePurpose, string> = {
  price_new: 'Ценник новый',
  price_used: 'Ценник Б/У',
  imei_label: 'Этикетка IMEI',
  warranty_card: 'Гарантийный талон',
  tradein_contract: 'Договор Trade-In',
  preorder_receipt: 'Бланк предзаказа',
  sales_receipt: 'Товарный чек',
  repair_act: 'Акт приёма в ремонт',
  custom: 'Универсальный шаблон',
};

export interface PrintA4GridConfig {
  enabled: boolean;
  marginMm: number;
  gapMm: number;
  cutMarks: boolean;
}

export interface PrintTemplateRecord {
  id: string;
  name: string;
  type: PrintTemplateType;
  purpose?: PrintTemplatePurpose;
  widthMm: number;
  heightMm: number;
  paddingMm?: number;
  a4Grid?: PrintA4GridConfig;
  isDefault: boolean;
  schema: Template;
  createdAt: string;
  updatedAt: string;
}

export type PrintVariableGroup = 'product' | 'used' | 'barcode' | 'store' | 'document';

export type PrintVariableFieldKind =
  | 'text'
  | 'bold_text'
  | 'strike_text'
  | 'code128'
  | 'ean13'
  | 'qrcode'
  | 'table';

export interface PrintVariableDef {
  key: string;
  group: PrintVariableGroup;
  label: string;
  sample: string;
  hint?: string;
  fieldKind?: PrintVariableFieldKind;
  isBarcode?: boolean;
  defaultWidth?: number;
  defaultHeight?: number;
  defaultFontSize?: number;
}

export type PrintDataMap = Record<string, string>;

export interface QzRoutingSettings {
  enabled: boolean;
  printers: Record<PrintTemplateType, string>;
  priceTagFormat?: PriceTagPreferredFormat;
  siteUrl?: string;
}
