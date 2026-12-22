import type { Template } from '@pdfme/common';

export type PrintTemplateType = 'label' | 'price_tag' | 'document';

export const PRINT_TEMPLATE_TYPE_LABELS: Record<
  PrintTemplateType,
  { label: string; shortLabel: string; color: string }
> = {
  label: { label: 'Термоэтикетка', shortLabel: 'Этикетка', color: 'blue' },
  price_tag: { label: 'Ценник на витрину', shortLabel: 'Ценник', color: 'teal' },
  document: { label: 'Документ А4', shortLabel: 'Документ А4', color: 'indigo' },
};

export interface PrintTemplateRecord {
  id: string;
  name: string;
  type: PrintTemplateType;
  widthMm: number;
  heightMm: number;
  isDefault: boolean;
  schema: Template;
  createdAt: string;
  updatedAt: string;
}

export interface PrintVariableDef {
  key: string;
  group: 'product' | 'document';
  label: string;
  sample: string;
  isBarcode?: boolean;
  defaultWidth?: number;
  defaultHeight?: number;
}

export type PrintDataMap = Record<string, string>;

export interface QzRoutingSettings {
  enabled: boolean;
  printers: Record<PrintTemplateType, string>;
}
