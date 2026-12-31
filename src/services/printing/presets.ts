import type { Schema, Template } from '@pdfme/common';
import type {
  CreatedSaleReceipt,
  PreorderRecord,
  ReceiveStockLineInput,
  RepairRecord,
  StockRow,
} from '../../api/types';
import { PREORDER_PAYMENT_METHOD_LABELS } from '../../api/types';
import {
  extractColorFromText,
  extractStorageFromText,
  isAccessoryOrSparePartName,
} from '../stock/tacDatabase';
import { formatDateTime, formatMoney, fromKopeks, toKopeks } from '../../utils/format';
import {
  buildRepairLegalDisclaimer,
  parseAppearanceField,
  parseDevicePassField,
} from '../repairs/repairIntakeCodec';
import {
  dedupeStoreBrandPrefix,
  formatPriceTagInputs,
  formatWarrantyDaysLabel,
  readConfiguredWarrantyDays,
  type PriceTagStoreConfig,
} from './priceTagFormatter';
import type {
  PrintDataMap,
  PrintTemplateRecord,
  PrintTemplateType,
  PrintVariableDef,
} from './types';

export const PRINT_VARIABLES: PrintVariableDef[] = [
  // 1. Товар и цена
  {
    key: 'price',
    group: 'product',
    label: 'Цена',
    sample: '119 990 ₽',
    hint: 'Крупная розничная цена (по умолчанию Montserrat-Bold 18 пт)',
    fieldKind: 'bold_text',
    defaultFontSize: 18,
    defaultHeight: 9,
  },
  {
    key: 'old_price',
    group: 'product',
    label: 'Старая цена',
    sample: '129 990 ₽',
    hint: 'Зачёркнутая цена — автоматически скрывается, если скидки нет',
    fieldKind: 'strike_text',
    defaultFontSize: 10,
  },
  {
    key: 'discount',
    group: 'product',
    label: 'Скидка (−₽)',
    sample: '−10 000 ₽',
    hint: 'Выгода в рублях, печатается только при указанной старой цене',
    fieldKind: 'bold_text',
    defaultFontSize: 9,
  },
  {
    key: 'model',
    group: 'product',
    label: 'Модель',
    sample: 'iPhone 16 Pro 256GB',
    hint: 'Название модели товара (по умолчанию Montserrat-Bold 12 пт)',
    fieldKind: 'bold_text',
    defaultFontSize: 12,
    defaultHeight: 7,
  },
  {
    key: 'category',
    group: 'product',
    label: 'Категория',
    sample: 'Смартфоны Apple',
    hint: 'Категория товара на складе',
    defaultFontSize: 8,
  },
  {
    key: 'storage',
    group: 'product',
    label: 'Память',
    sample: '256 GB',
    hint: 'Объём накопителя (64GB / 128GB / 256GB / 512GB / 1TB)',
    defaultFontSize: 9,
  },
  {
    key: 'color',
    group: 'product',
    label: 'Цвет',
    sample: 'Natural Titanium',
    hint: 'Цвет корпуса или аксессуара',
    defaultFontSize: 9,
  },
  {
    key: 'sku',
    group: 'product',
    label: 'Артикул (SKU)',
    sample: 'IP16P-256-NAT',
    hint: 'Внутренний артикул позиции',
    defaultFontSize: 8,
  },
  {
    key: 'warranty',
    group: 'product',
    label: 'Гарантия',
    sample: 'Гарантия 1 год',
    hint: 'Срок гарантии для ценника или талона (8 пт)',
    defaultFontSize: 8,
  },

  // 2. Б/У и АКБ
  {
    key: 'battery',
    group: 'used',
    label: 'АКБ %',
    sample: '96',
    hint: 'АКБ % — автоматически скрывается у новых товаров',
    fieldKind: 'bold_text',
    defaultFontSize: 10,
  },
  {
    key: 'condition',
    group: 'used',
    label: 'Состояние (Новый / Б/У)',
    sample: 'Б/У • Проверено',
    hint: 'Показывает «Новый» или «Б/У • Проверено»',
    fieldKind: 'bold_text',
    defaultFontSize: 9,
  },
  {
    key: 'comment',
    group: 'used',
    label: 'Комментарий / комплектация',
    sample: 'Отличное состояние, полный комплект',
    hint: 'Описание состояния и комплекта из карточки товара (8 пт)',
    defaultFontSize: 8,
  },
  {
    key: 'imei',
    group: 'used',
    label: 'IMEI / S/N',
    sample: '356789012345678',
    hint: 'Полный 15-значный IMEI или серийный номер устройства',
    defaultFontSize: 8,
  },

  // 3. Штрихкод и QR
  {
    key: 'qr_code',
    group: 'barcode',
    label: 'QR-код товара / проверки',
    sample: 'https://icase52.ru',
    hint: 'Квадратный QR-код 20×20 мм со ссылкой или кодом IMEI',
    fieldKind: 'qrcode',
    isBarcode: true,
    defaultWidth: 20,
    defaultHeight: 20,
  },
  {
    key: 'barcode_imei',
    group: 'barcode',
    label: 'Штрихкод IMEI (Code128)',
    sample: '356789012345678',
    hint: 'Линейный штрихкод Code128 для USB-сканера на кассе',
    fieldKind: 'code128',
    isBarcode: true,
    defaultWidth: 48,
    defaultHeight: 11,
  },
  {
    key: 'barcode_ean13',
    group: 'barcode',
    label: 'Штрихкод товара (EAN-13)',
    sample: '4607001234562',
    hint: 'Товарный 13-значный штрихкод EAN-13 с цифрами',
    fieldKind: 'ean13',
    isBarcode: true,
    defaultWidth: 40,
    defaultHeight: 14,
  },

  // 4. Магазин
  {
    key: 'store_name',
    group: 'store',
    label: 'Название магазина',
    sample: 'iCase · ТЦ Союз',
    hint: 'Бренд и название текущей торговой точки',
    fieldKind: 'bold_text',
    defaultFontSize: 10,
  },
  {
    key: 'store_address',
    group: 'store',
    label: 'Адрес точки',
    sample: 'г. Дзержинск, пр. Циолковского, 76А',
    hint: 'Адрес магазина мелким аккуратным шрифтом (8 пт)',
    defaultFontSize: 8,
  },
  {
    key: 'store_phone',
    group: 'store',
    label: 'Телефон магазина',
    sample: '+7 (986) 152-52-52',
    hint: 'Контактный телефон точки (8 пт)',
    defaultFontSize: 8,
  },
  {
    key: 'date',
    group: 'store',
    label: 'Дата печати / документа',
    sample: '23.12.2026',
    hint: 'Текущая дата оформления (8 пт)',
    defaultFontSize: 8,
  },

  // 5. Клиент и документ
  {
    key: 'doc_number',
    group: 'document',
    label: '№ документа / чека',
    sample: 'ЧС-2026-0412',
    hint: 'Номер чека, гарантийного талона или акта ремонта',
    fieldKind: 'bold_text',
    defaultFontSize: 11,
  },
  {
    key: 'items_table',
    group: 'document',
    label: 'Таблица позиций',
    sample: JSON.stringify([
      ['iPhone 16 Pro 256GB Natural Titanium', '1 шт.', '119 990 ₽', '119 990 ₽'],
      ['Защитное стекло 3D', '1 шт.', '1 500 ₽', '1 500 ₽'],
    ]),
    hint: 'Готовая таблица товаров и услуг для документов А4 и чеков',
    fieldKind: 'table',
    defaultWidth: 174,
    defaultHeight: 28,
  },
  {
    key: 'total_sum',
    group: 'document',
    label: 'Итоговая сумма',
    sample: '119 990 ₽',
    hint: 'Итого к оплате по чеку или договору',
    fieldKind: 'bold_text',
    defaultFontSize: 12,
  },
  {
    key: 'client_name',
    group: 'document',
    label: 'ФИО клиента',
    sample: 'Алексей Смирнов',
    hint: 'Имя покупателя или заказчика ремонта',
    defaultFontSize: 9,
  },
  {
    key: 'client_phone',
    group: 'document',
    label: 'Телефон клиента',
    sample: '+7 (900) 123-45-67',
    hint: 'Контактный номер клиента',
    defaultFontSize: 9,
  },
  {
    key: 'client_passport',
    group: 'document',
    label: 'Паспорт (для Trade-In)',
    sample: '22 18 № 654321, выдан ГУ МВД России по Нижегородской обл.',
    hint: 'Паспортные данные продавца Б/У устройства в договоре выкупа',
    defaultFontSize: 8,
  },
  {
    key: 'prepayment',
    group: 'document',
    label: 'Предоплата',
    sample: '10 000 ₽',
    hint: 'Внесённый задаток по предзаказу',
    defaultFontSize: 9,
  },
  {
    key: 'remaining_sum',
    group: 'document',
    label: 'Остаток к доплате',
    sample: '109 990 ₽',
    hint: 'Сумма доплаты при выдаче предзаказа',
    fieldKind: 'bold_text',
    defaultFontSize: 10,
  },
  {
    key: 'defect',
    group: 'document',
    label: 'Неисправность / диагностика',
    sample: 'Замена дисплея, проверка Face ID',
    hint: 'Заявленный дефект в акте приёма в ремонт',
    defaultFontSize: 8,
  },
  {
    key: 'completeness',
    group: 'document',
    label: 'Комплектность',
    sample: 'Устройство, коробка, кабель USB-C',
    hint: 'Принятый комплект в акте ремонта или Trade-In',
    defaultFontSize: 8,
  },
];

export const PRESET_PRICE_TAG_IDS = {
  showcaseNew: 'preset-showcase-new-75x120',
  thermalNew: 'preset-thermal-new-58x40',
  showcaseUsed: 'preset-showcase-used-75x120',
  thermalUsed: 'preset-thermal-used-58x40',
  legacyShowcase70x40: 'preset-price-tag-70x40',
} as const;

export const DEFAULT_SAMPLE_DATA: PrintDataMap = (() => {
  const map = PRINT_VARIABLES.reduce<PrintDataMap>((acc, v) => {
    acc[v.key] = v.sample;
    return acc;
  }, {});
  // Обратная совместимость со старыми ключами пресетов и ценников
  map.memory = map.storage;
  map.warranty_period = map.warranty;
  map.deposit_sum = map.prepayment;
  map.deposit_method = '(СБП)';
  map.eta_date = '25.12.2026';
  map.preorder_specs = '256 GB · Natural Titanium · Новый';
  map.preorder_note = 'Позвонить по приходу';
  map.imei_short = 'IMEI •••• 5678';
  map.imei_line = 'IMEI/SN: 356789012345678';
  map.code_caption = '356789012345678';
  return map;
})();

function textSchema(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  opts?: {
    fontSize?: number;
    fontName?: 'Montserrat' | 'Montserrat-Bold';
    alignment?: 'left' | 'center' | 'right';
    verticalAlignment?: 'top' | 'middle' | 'bottom';
    fontColor?: string;
    content?: string;
    readOnly?: boolean;
    lineHeight?: number;
    backgroundColor?: string;
    strikethrough?: boolean;
    dynamicFontSize?: { min: number; max: number; fit: 'horizontal' | 'vertical' };
  },
): Schema {
  return {
    name,
    type: 'text',
    position: { x, y },
    width,
    height,
    rotate: 0,
    opacity: 1,
    fontSize: opts?.fontSize ?? 9,
    fontName: opts?.fontName ?? 'Montserrat',
    alignment: opts?.alignment ?? 'left',
    verticalAlignment: opts?.verticalAlignment ?? 'top',
    fontColor: opts?.fontColor ?? '#0F172A',
    lineHeight: opts?.lineHeight ?? 1.2,
    content: opts?.content ?? '',
    readOnly: opts?.readOnly ?? false,
    backgroundColor: opts?.backgroundColor ?? '',
    ...(opts?.strikethrough ? { strikethrough: true } : {}),
    ...(opts?.dynamicFontSize ? { dynamicFontSize: opts.dynamicFontSize } : {}),
  } as Schema;
}

function mvtSchema(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  textPattern: string,
  sampleVars: Record<string, string>,
  opts?: {
    fontSize?: number;
    fontName?: 'Montserrat' | 'Montserrat-Bold';
    alignment?: 'left' | 'center' | 'right';
    verticalAlignment?: 'top' | 'middle' | 'bottom';
    fontColor?: string;
    backgroundColor?: string;
    lineHeight?: number;
  },
): Schema {
  const normalizedPattern = textPattern.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, '{$1}');
  return {
    name,
    type: 'multiVariableText',
    position: { x, y },
    width,
    height,
    rotate: 0,
    opacity: 1,
    text: normalizedPattern,
    variables: Object.keys(sampleVars),
    content: JSON.stringify(sampleVars),
    fontSize: opts?.fontSize ?? 8.5,
    fontName: opts?.fontName ?? 'Montserrat-Bold',
    alignment: opts?.alignment ?? 'center',
    verticalAlignment: opts?.verticalAlignment ?? 'middle',
    fontColor: opts?.fontColor ?? '#0F172A',
    backgroundColor: opts?.backgroundColor ?? '',
    lineHeight: opts?.lineHeight ?? 1.15,
    readOnly: false,
  } as unknown as Schema;
}

function rectSchema(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  opts?: { borderColor?: string; borderWidth?: number; color?: string; radius?: number },
): Schema {
  return {
    name,
    type: 'rectangle',
    position: { x, y },
    width,
    height,
    rotate: 0,
    opacity: 1,
    borderWidth: opts?.borderWidth ?? 0.3,
    borderColor: opts?.borderColor ?? '#CBD5E1',
    color: opts?.color ?? '',
    ...(opts?.radius ? { radius: opts.radius } : {}),
    readOnly: true,
    content: '',
  } as Schema;
}

function lineSchema(
  name: string,
  x: number,
  y: number,
  width: number,
  color = '#CBD5E1',
  height = 0.35,
): Schema {
  return {
    name,
    type: 'line',
    position: { x, y },
    width,
    height,
    rotate: 0,
    opacity: 1,
    color,
    readOnly: true,
    content: '',
  } as Schema;
}

function barcodeCode128Schema(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  sampleContent = '356789012345678',
): Schema {
  return {
    name,
    type: 'code128',
    position: { x, y },
    width,
    height,
    rotate: 0,
    opacity: 1,
    content: sampleContent,
    barColor: '#000000',
    backgroundColor: '#FFFFFF',
    textColor: '#000000',
    includetext: false,
  } as Schema;
}

function qrCodeSchema(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  sampleContent = '356789012345678',
): Schema {
  return {
    name,
    type: 'qrcode',
    position: { x, y },
    width,
    height,
    rotate: 0,
    opacity: 1,
    content: sampleContent,
    barColor: '#000000',
    backgroundColor: '#FFFFFF',
  } as Schema;
}

export function createEmptyTemplate(
  widthMm: number,
  heightMm: number,
  name = 'Новый шаблон',
): Template {
  return {
    basePdf: {
      width: widthMm,
      height: heightMm,
      padding: widthMm >= 150 ? [12, 12, 12, 12] : [2, 2, 2, 2],
    },
    schemas: [
      [
        textSchema('model', widthMm >= 150 ? 14 : 3, widthMm >= 150 ? 16 : 3, Math.max(20, widthMm - (widthMm >= 150 ? 28 : 6)), 10, {
          fontSize: widthMm >= 150 ? 14 : 8,
          fontName: 'Montserrat-Bold',
          content: name,
        }),
      ],
    ],
  };
}

export function buildDefaultPrintTemplates(): PrintTemplateRecord[] {
  const now = new Date().toISOString();

  // 1. Термоэтикетка IMEI (58×40 мм)
  const labelTemplate: Template = {
    basePdf: { width: 58, height: 40, padding: [1.5, 1.5, 1.5, 1.5] },
    schemas: [
      [
        textSchema('store_name', 2.5, 1.8, 35, 3.6, {
          fontSize: 6,
          fontName: 'Montserrat-Bold',
          fontColor: '#475569',
          content: 'iCase',
        }),
        textSchema('date', 38, 1.8, 17.5, 3.6, {
          fontSize: 5.5,
          alignment: 'right',
          fontColor: '#64748B',
        }),
        textSchema('model', 2.5, 5.4, 53, 7.6, {
          fontSize: 8,
          fontName: 'Montserrat-Bold',
          lineHeight: 1.15,
        }),
        textSchema('condition', 2.5, 13.2, 34, 4, {
          fontSize: 6.5,
          fontColor: '#334155',
        }),
        textSchema('battery', 37.5, 13.2, 18, 4, {
          fontSize: 6.5,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
          fontColor: '#0F172A',
        }),
        barcodeCode128Schema('barcode_imei', 4, 17.8, 50, 9.5),
        textSchema('imei', 2.5, 27.6, 53, 3.8, {
          fontSize: 6.8,
          alignment: 'center',
          fontColor: '#0F172A',
        }),
        lineSchema('sep_price', 2.5, 31.8, 53, '#0F172A', 0.35),
        textSchema('price_label', 2.5, 32.8, 18, 5.5, {
          fontSize: 6.5,
          fontColor: '#475569',
          verticalAlignment: 'middle',
          content: 'ЦЕНА:',
          readOnly: true,
        }),
        textSchema('price', 20, 32.2, 35.5, 6.2, {
          fontSize: 12,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
          verticalAlignment: 'middle',
        }),
      ],
    ],
  };

  // 2. Ценник на витрину (70×40 мм)
  const priceTagTemplate: Template = {
    basePdf: { width: 70, height: 40, padding: [1.5, 1.5, 1.5, 1.5] },
    schemas: [
      [
        rectSchema('frame', 1.2, 1.2, 67.6, 37.6, { borderColor: '#0F172A', borderWidth: 0.45 }),
        textSchema('store_name', 3.5, 2.5, 42, 4, {
          fontSize: 6.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#2563EB',
          content: 'iCase Store',
        }),
        textSchema('warranty_period', 45, 2.5, 21.5, 4, {
          fontSize: 6,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
          fontColor: '#0F766E',
          content: 'Гарантия 1 год',
        }),
        textSchema('model', 3.5, 7, 63, 8, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
          lineHeight: 1.12,
        }),
        textSchema('condition', 3.5, 15.2, 40, 4.2, {
          fontSize: 7,
          fontColor: '#334155',
        }),
        textSchema('battery', 44, 15.2, 22.5, 4.2, {
          fontSize: 7,
          alignment: 'right',
          fontColor: '#334155',
        }),
        textSchema('imei', 3.5, 19.6, 63, 3.8, {
          fontSize: 6.2,
          fontColor: '#64748B',
        }),
        lineSchema('sep_tag', 3.5, 24.2, 63, '#CBD5E1', 0.35),
        textSchema('price', 3.5, 25.4, 46, 10.5, {
          fontSize: 19,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
        }),
        textSchema('old_price', 50, 27.2, 16.5, 5, {
          fontSize: 7.5,
          alignment: 'right',
          fontColor: '#94A3B8',
        }),
        textSchema('warranty_note', 3.5, 34.4, 63, 3.4, {
          fontSize: 5.5,
          fontColor: '#475569',
          content: 'Официальная проверка · Trade-In · Гарантия магазина',
          readOnly: true,
        }),
      ],
    ],
  };

  // 3. Гарантийный талон (210×297 мм, А4)
  const warrantyTemplate: Template = {
    basePdf: { width: 210, height: 297, padding: [12, 14, 12, 14] },
    schemas: [
      [
        textSchema('store_name', 16, 14, 115, 10, {
          fontSize: 18,
          fontName: 'Montserrat-Bold',
          fontColor: '#0F172A',
        }),
        textSchema('doc_title', 16, 26, 125, 10, {
          fontSize: 15,
          fontName: 'Montserrat-Bold',
          fontColor: '#2563EB',
          content: 'ГАРАНТИЙНЫЙ ТАЛОН',
          readOnly: true,
        }),
        textSchema('doc_number', 132, 15, 62, 7, {
          fontSize: 10,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),
        textSchema('date', 132, 23, 62, 6, {
          fontSize: 9.5,
          alignment: 'right',
          fontColor: '#475569',
        }),
        lineSchema('hdr_line', 16, 38, 178, '#0F172A', 0.6),

        rectSchema('device_box', 16, 44, 178, 52, { borderColor: '#CBD5E1', borderWidth: 0.4 }),
        textSchema('lbl_dev_section', 20, 47, 170, 6, {
          fontSize: 9,
          fontName: 'Montserrat-Bold',
          fontColor: '#64748B',
          content: 'СВЕДЕНИЯ ОБ УСТРОЙСТВЕ',
          readOnly: true,
        }),
        textSchema('lbl_model', 20, 55, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Модель:',
          readOnly: true,
        }),
        textSchema('model', 64, 55, 126, 7, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('lbl_imei', 20, 64, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'IMEI / S/N:',
          readOnly: true,
        }),
        textSchema('imei', 64, 64, 126, 6.5, {
          fontSize: 10,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('lbl_cond', 20, 72.5, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Состояние / АКБ:',
          readOnly: true,
        }),
        textSchema('condition', 64, 72.5, 80, 6, { fontSize: 9.5 }),
        textSchema('battery', 148, 72.5, 40, 6, { fontSize: 9.5, alignment: 'right' }),
        textSchema('lbl_price', 20, 81, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Стоимость:',
          readOnly: true,
        }),
        textSchema('price', 64, 81, 58, 7, {
          fontSize: 12,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('lbl_warranty', 124, 81, 34, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Срок гарантии:',
          readOnly: true,
        }),
        textSchema('warranty_period', 158, 81, 32, 7, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
          fontColor: '#0F766E',
        }),
        textSchema('lbl_client', 20, 89, 42, 5.5, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Покупатель:',
          readOnly: true,
        }),
        textSchema('client_name', 64, 89, 68, 5.5, { fontSize: 9.5 }),
        textSchema('client_phone', 134, 89, 56, 5.5, { fontSize: 9.5, alignment: 'right' }),

        barcodeCode128Schema('barcode_imei', 16, 102, 72, 13),

        textSchema('terms_title', 16, 123, 178, 7, {
          fontSize: 11,
          fontName: 'Montserrat-Bold',
          content: 'Условия гарантийного обслуживания',
          readOnly: true,
        }),
        textSchema('terms_body', 16, 132, 178, 106, {
          fontSize: 9,
          lineHeight: 1.48,
          fontColor: '#334155',
          readOnly: true,
          content:
            '1. Магазин предоставляет гарантию на техническую исправность приобретённого устройства на срок, указанный в настоящем талоне (по умолчанию — 1 год с даты продажи).\n\n' +
            '2. Гарантийное обслуживание включает бесплатную диагностику и устранение заводских либо скрытых производственных недостатков, не связанных с нарушением правил эксплуатации.\n\n' +
            '3. Гарантия не распространяется на механические повреждения (сколы, трещины, вмятины, следы падения), попадание влаги и жидкостей внутрь корпуса, следы неквалифицированного вскрытия/ремонта, а также естественный износ аккумуляторной батареи и аксессуаров.\n\n' +
            '4. Перед передачей устройства в сервис покупатель обязан отключить блокировки учётных записей (iCloud / Google FRP) и выполнить резервное копирование личных данных. Магазин не несёт ответственности за сохранность данных при диагностике и перепрошивке.\n\n' +
            '5. Устройство проверено при покупателе: внешний вид, дисплей, камеры, динамики, микрофоны, датчики, зарядка и связь работают штатно. Претензий к внешнему виду и комплектности не имею.',
        }),

        lineSchema('sig_line_seller', 16, 260, 74, '#0F172A', 0.4),
        textSchema('sig_seller_lbl', 16, 262, 74, 8, {
          fontSize: 8.5,
          fontColor: '#475569',
          content: 'Продавец (подпись / расшифровка)',
          readOnly: true,
        }),
        lineSchema('sig_line_client', 120, 260, 74, '#0F172A', 0.4),
        textSchema('sig_client_lbl', 120, 262, 74, 8, {
          fontSize: 8.5,
          fontColor: '#475569',
          content: 'Покупатель (с условиями ознакомлен)',
          readOnly: true,
        }),
        textSchema('footer_note', 16, 279, 178, 8, {
          fontSize: 8,
          alignment: 'center',
          fontColor: '#64748B',
          content: 'Сохраняйте гарантийный талон в течение всего срока гарантийного обслуживания.',
          readOnly: true,
        }),
      ],
    ],
  };

  // 4. Акт приёма в ремонт (210×297 мм, А4)
  const repairActTemplate: Template = {
    basePdf: { width: 210, height: 297, padding: [12, 14, 12, 14] },
    schemas: [
      [
        textSchema('store_name', 16, 14, 115, 9, {
          fontSize: 16,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('doc_title', 16, 24, 125, 9, {
          fontSize: 14,
          fontName: 'Montserrat-Bold',
          fontColor: '#2563EB',
          content: 'АКТ ПРИЁМА В РЕМОНТ',
          readOnly: true,
        }),
        textSchema('doc_number', 132, 15, 62, 7, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),
        textSchema('date', 132, 23, 62, 6, {
          fontSize: 9.5,
          alignment: 'right',
          fontColor: '#475569',
        }),
        lineSchema('rep_hdr_line', 16, 36, 178, '#0F172A', 0.6),

        rectSchema('rep_client_box', 16, 42, 178, 24, { borderColor: '#CBD5E1', borderWidth: 0.4 }),
        textSchema('rep_lbl_client', 20, 46, 38, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Клиент:',
          readOnly: true,
        }),
        textSchema('client_name', 60, 46, 128, 6.5, {
          fontSize: 10,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('rep_lbl_phone', 20, 55, 38, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Телефон:',
          readOnly: true,
        }),
        textSchema('client_phone', 60, 55, 128, 6.5, {
          fontSize: 10,
          fontName: 'Montserrat-Bold',
        }),

        rectSchema('rep_dev_box', 16, 70, 178, 70, { borderColor: '#CBD5E1', borderWidth: 0.4 }),
        textSchema('rep_lbl_model', 20, 74, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Устройство:',
          readOnly: true,
        }),
        textSchema('model', 64, 74, 126, 7, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('rep_lbl_imei', 20, 82.5, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'IMEI / S/N:',
          readOnly: true,
        }),
        textSchema('imei', 64, 82.5, 126, 6.5, { fontSize: 10, fontName: 'Montserrat-Bold' }),
        textSchema('rep_lbl_defect', 20, 91, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Неисправность:',
          readOnly: true,
        }),
        textSchema('defect', 64, 91, 126, 23, {
          fontSize: 9,
          lineHeight: 1.25,
          dynamicFontSize: { min: 7, max: 9.5, fit: 'vertical' },
        }),
        textSchema('rep_lbl_comp', 20, 116, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Комплектность:',
          readOnly: true,
        }),
        textSchema('completeness', 64, 116, 126, 8, { fontSize: 9.2 }),
        textSchema('rep_lbl_sum', 20, 127, 52, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Ориент. стоимость:',
          readOnly: true,
        }),
        textSchema('total_sum', 74, 127, 116, 8, {
          fontSize: 11,
          fontName: 'Montserrat-Bold',
          dynamicFontSize: { min: 8.5, max: 12, fit: 'horizontal' },
        }),

        barcodeCode128Schema('barcode_imei', 16, 142, 72, 13),

        textSchema('rep_terms_title', 16, 162, 178, 7, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
          content: 'Условия приёма на диагностику и ремонт',
          readOnly: true,
        }),
        textSchema('rep_terms_body', 16, 171, 178, 66, {
          fontSize: 9,
          lineHeight: 1.45,
          fontColor: '#334155',
          readOnly: true,
          content:
            '1. Сервисный центр принимает оборудование с заявленной неисправностью для проведения диагностики и согласования итоговой стоимости работ.\n\n' +
            '2. Ориентировочная стоимость является предварительной. При обнаружении скрытых дефектов или повреждений, вызванных влагой/ударом, цена и сроки согласуются с клиентом дополнительно.\n\n' +
            '3. Выдача готового устройства производится по предъявлении настоящего акта либо по номеру телефона, указанному при сдаче в ремонт.\n\n' +
            '4. Сервисный центр не несёт ответственности за сохранность пользовательских данных в памяти устройства.',
        }),

        lineSchema('rep_sig_line_master', 16, 258, 74, '#0F172A', 0.4),
        textSchema('rep_sig_master_lbl', 16, 260, 74, 8, {
          fontSize: 8.5,
          fontColor: '#475569',
          content: 'Принял (мастер / приёмщик)',
          readOnly: true,
        }),
        lineSchema('rep_sig_line_client', 120, 258, 74, '#0F172A', 0.4),
        textSchema('rep_sig_client_lbl', 120, 260, 74, 8, {
          fontSize: 8.5,
          fontColor: '#475569',
          content: 'Сдал (клиент)',
          readOnly: true,
        }),
      ],
    ],
  };

  return [
    {
      id: PRESET_PRICE_TAG_IDS.showcaseNew,
      name: 'Витринный ценник — Новая техника (75×120 мм)',
      type: 'price_tag',
      purpose: 'price_new',
      widthMm: 75,
      heightMm: 120,
      paddingMm: 1.5,
      a4Grid: { enabled: true, marginMm: 8, gapMm: 4, cutMarks: true },
      isDefault: true,
      schema: buildShowcaseNew75x120Template(),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: PRESET_PRICE_TAG_IDS.thermalNew,
      name: 'Термоценник — Новая техника (58×40 мм)',
      type: 'price_tag',
      purpose: 'price_new',
      widthMm: 58,
      heightMm: 40,
      paddingMm: 1,
      a4Grid: { enabled: false, marginMm: 6, gapMm: 2, cutMarks: true },
      isDefault: false,
      schema: buildThermalNew58x40Template(),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: PRESET_PRICE_TAG_IDS.showcaseUsed,
      name: 'Витринный ценник — Б/У техника (75×120 мм)',
      type: 'price_tag',
      purpose: 'price_used',
      widthMm: 75,
      heightMm: 120,
      paddingMm: 1.5,
      a4Grid: { enabled: true, marginMm: 8, gapMm: 4, cutMarks: true },
      isDefault: false,
      schema: buildShowcaseUsed75x120Template(),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: PRESET_PRICE_TAG_IDS.thermalUsed,
      name: 'Термоценник — Б/У техника (58×40 мм)',
      type: 'price_tag',
      purpose: 'price_used',
      widthMm: 58,
      heightMm: 40,
      paddingMm: 1,
      a4Grid: { enabled: false, marginMm: 6, gapMm: 2, cutMarks: true },
      isDefault: false,
      schema: buildThermalUsed58x40Template(),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset-label-imei-58x40',
      name: 'Термоэтикетка IMEI (58×40 мм)',
      type: 'label',
      purpose: 'imei_label',
      widthMm: 58,
      heightMm: 40,
      paddingMm: 1.5,
      isDefault: true,
      schema: labelTemplate,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset-price-tag-70x40',
      name: 'Ценник на витрину (70×40 мм)',
      type: 'price_tag',
      purpose: 'price_new',
      widthMm: 70,
      heightMm: 40,
      paddingMm: 1.5,
      isDefault: false,
      schema: priceTagTemplate,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset-sales-receipt-80x150',
      name: 'Товарный чек (80×150 мм)',
      type: 'receipt',
      purpose: 'sales_receipt',
      widthMm: 80,
      heightMm: 150,
      paddingMm: 3,
      isDefault: true,
      schema: buildSalesReceipt80x150Template(),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset-warranty-a4',
      name: 'Гарантийный талон (А4)',
      type: 'document',
      purpose: 'warranty_card',
      widthMm: 210,
      heightMm: 297,
      paddingMm: 12,
      isDefault: true,
      schema: warrantyTemplate,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset-repair-act-a4',
      name: 'Акт приёма в ремонт (А4)',
      type: 'document',
      purpose: 'repair_act',
      widthMm: 210,
      heightMm: 297,
      paddingMm: 12,
      isDefault: false,
      schema: repairActTemplate,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset-tradein-contract-a4',
      name: 'Акт выкупа / Trade-In (А4)',
      type: 'document',
      purpose: 'tradein_contract',
      widthMm: 210,
      heightMm: 297,
      paddingMm: 12,
      isDefault: false,
      schema: buildTradeInContractA4Template(),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset-preorder-receipt-a4',
      name: 'Бланк предзаказа (А4)',
      type: 'document',
      purpose: 'preorder_receipt',
      widthMm: 210,
      heightMm: 297,
      paddingMm: 12,
      isDefault: false,
      schema: buildPreorderReceiptA4Template(),
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function buildShowcaseNew75x120Template(): Template {
  return {
    basePdf: { width: 75, height: 120, padding: [1.5, 1.5, 1.5, 1.5] },
    schemas: [
      [
        rectSchema('showcase_new_card', 1.8, 1.8, 71.4, 116.4, {
          color: '#FFFFFF',
          borderColor: '#CBD5E1',
          borderWidth: 0.35,
          radius: 2,
        }),
        textSchema('store_name', 5, 4.5, 41, 6.5, {
          fontSize: 11.5,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: 'iCase',
        }),
        rectSchema('badge_new_bg', 48, 4.4, 22, 6.6, {
          color: '#A3E635',
          borderColor: '#84CC16',
          borderWidth: 0.35,
          radius: 1.5,
        }),
        textSchema('badge_new_lbl', 48, 4.4, 22, 6.6, {
          fontSize: 7.5,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: 'НОВЫЙ',
          readOnly: true,
        }),
        rectSchema('hdr_lime_bar', 5, 12.8, 65, 1.4, {
          color: '#84CC16',
          borderColor: '#84CC16',
          borderWidth: 0,
        }),
        textSchema('category', 5, 16.5, 65, 4.2, {
          fontSize: 6.8,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#64748B',
          content: 'Смартфоны Apple',
        }),
        textSchema('model', 5, 21.5, 65, 15.5, {
          fontSize: 14,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          lineHeight: 1.15,
          fontColor: '#0F172A',
          content: 'iPhone 16 Pro',
          dynamicFontSize: { min: 9.5, max: 14, fit: 'vertical' },
        }),
        mvtSchema(
          'specs_new',
          5,
          38,
          65,
          5.5,
          '{storage} • {color}',
          { storage: '256 GB', color: 'Natural Titanium' },
          {
            fontSize: 8.5,
            fontName: 'Montserrat-Bold',
            alignment: 'center',
            verticalAlignment: 'middle',
            fontColor: '#334155',
          },
        ),
        rectSchema('price_box_new', 5, 46, 65, 27, {
          color: '#F8FAFC',
          borderColor: '#E2E8F0',
          borderWidth: 0.35,
          radius: 2,
        }),
        textSchema('old_price', 8, 48.2, 59, 5.2, {
          fontSize: 9.2,
          fontName: 'Montserrat',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#94A3B8',
          strikethrough: true,
        }),
        textSchema('price', 6, 54, 63, 16.5, {
          fontSize: 22,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: '119 990 ₽',
          dynamicFontSize: { min: 14, max: 22, fit: 'horizontal' },
        }),
        rectSchema('perks_box_new', 5, 76, 65, 19, {
          color: '#F7FEE7',
          borderColor: '#84CC16',
          borderWidth: 0.55,
          radius: 1.8,
        }),
        rectSchema('perks_accent_new', 5, 76, 2.2, 19, {
          color: '#84CC16',
          borderColor: '#84CC16',
          borderWidth: 0,
        }),
        textSchema('perk_1_new', 9.5, 78.2, 58, 6.5, {
          fontSize: 7.8,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: '✓ ГАРАНТИЯ 1 ГОД',
          readOnly: true,
        }),
        textSchema('perk_2_new', 9.5, 86, 58, 6.5, {
          fontSize: 7.2,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: '✓ ПЕРЕНОС ДАННЫХ В ПОДАРОК',
          readOnly: true,
        }),
        lineSchema('ftr_sep_new', 5, 98, 65, '#E2E8F0', 0.3),
        textSchema('store_address', 5, 100.5, 46, 8.5, {
          fontSize: 6,
          lineHeight: 1.2,
          fontColor: '#475569',
        }),
        textSchema('sku', 5, 110, 46, 5, {
          fontSize: 6,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
          fontColor: '#64748B',
        }),
        qrCodeSchema('qr_code', 54.5, 100, 15.5, 15.5, 'https://icase52.ru'),
      ],
    ],
  };
}

function buildThermalNew58x40Template(): Template {
  return {
    basePdf: { width: 58, height: 40, padding: [1, 1, 1, 1] },
    schemas: [
      [
        textSchema('model', 2, 1.5, 42, 7.4, {
          fontSize: 8.4,
          fontName: 'Montserrat-Bold',
          lineHeight: 1.1,
          fontColor: '#000000',
          content: 'iPhone 16 Pro',
          dynamicFontSize: { min: 6.5, max: 8.6, fit: 'vertical' },
        }),
        rectSchema('th_new_pill_bg', 45, 1.8, 11, 4.4, {
          color: '#000000',
          borderColor: '#000000',
          borderWidth: 0,
        }),
        textSchema('th_new_pill_txt', 45, 1.8, 11, 4.4, {
          fontSize: 5.4,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#FFFFFF',
          content: 'НОВЫЙ',
          readOnly: true,
        }),
        mvtSchema(
          'th_specs_new',
          2,
          9.1,
          54,
          3.5,
          '{storage} • {color}',
          { storage: '256 GB', color: 'Natural Titanium' },
          {
            fontSize: 6.2,
            fontName: 'Montserrat-Bold',
            alignment: 'left',
            verticalAlignment: 'middle',
            fontColor: '#000000',
          },
        ),
        lineSchema('th_sep_new', 2, 13, 54, '#000000', 0.35),
        textSchema('old_price', 34, 13.4, 22, 3.0, {
          fontSize: 5.8,
          alignment: 'right',
          verticalAlignment: 'middle',
          fontColor: '#000000',
          strikethrough: true,
        }),
        textSchema('price', 2, 16.6, 54, 8.3, {
          fontSize: 15,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#000000',
          content: '119 990 ₽',
          dynamicFontSize: { min: 10.5, max: 15.5, fit: 'horizontal' },
        }),
        rectSchema('th_perk_frame', 2, 25.3, 54, 4, {
          color: '#FFFFFF',
          borderColor: '#000000',
          borderWidth: 0.35,
        }),
        textSchema('th_perk_lbl', 2.5, 25.3, 53, 4, {
          fontSize: 5.1,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#000000',
          content: 'Гарантия 1 год • Перенос данных в подарок',
          readOnly: true,
        }),
        barcodeCode128Schema('barcode_imei', 4, 30, 50, 5.4),
        textSchema('code_caption', 2, 35.6, 54, 3, {
          fontSize: 5.2,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#000000',
        }),
      ],
    ],
  };
}

function buildShowcaseUsed75x120Template(): Template {
  return {
    basePdf: { width: 75, height: 120, padding: [1.5, 1.5, 1.5, 1.5] },
    schemas: [
      [
        rectSchema('showcase_used_card', 1.8, 1.8, 71.4, 116.4, {
          color: '#FFFFFF',
          borderColor: '#CBD5E1',
          borderWidth: 0.35,
          radius: 2,
        }),
        textSchema('store_name', 5, 4.5, 30, 6.5, {
          fontSize: 11.5,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: 'iCase',
        }),
        rectSchema('badge_used_bg', 36.5, 4.3, 33.5, 6.8, {
          color: '#0F172A',
          borderColor: '#84CC16',
          borderWidth: 0.4,
          radius: 1.5,
        }),
        textSchema('badge_used_lbl', 36.5, 4.3, 33.5, 6.8, {
          fontSize: 6.8,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#A3E635',
          content: 'Б/У • ПРОВЕРЕНО',
          readOnly: true,
        }),
        rectSchema('used_hdr_bar', 5, 12.8, 65, 1.4, {
          color: '#84CC16',
          borderColor: '#84CC16',
          borderWidth: 0,
        }),
        textSchema('model', 5, 16, 65, 14, {
          fontSize: 13.5,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          lineHeight: 1.14,
          fontColor: '#0F172A',
          content: 'iPhone 15 Pro',
          dynamicFontSize: { min: 9.5, max: 14, fit: 'vertical' },
        }),
        mvtSchema(
          'specs_used',
          5,
          30.5,
          65,
          5.2,
          '{storage} • {color}',
          { storage: '256 GB', color: 'Blue Titanium' },
          {
            fontSize: 8.4,
            fontName: 'Montserrat-Bold',
            alignment: 'center',
            verticalAlignment: 'middle',
            fontColor: '#334155',
          },
        ),
        rectSchema('used_state_box', 5, 37.5, 65, 23.5, {
          color: '#F8FAFC',
          borderColor: '#84CC16',
          borderWidth: 0.55,
          radius: 1.8,
        }),
        mvtSchema(
          'battery_pill_used',
          7,
          39.5,
          27,
          9.5,
          'АКБ {{battery}}%',
          { battery: '94' },
          {
            fontSize: 10,
            fontName: 'Montserrat-Bold',
            alignment: 'center',
            verticalAlignment: 'middle',
            fontColor: '#0F172A',
            backgroundColor: '#A3E635',
          },
        ),
        textSchema('condition', 36, 39.5, 32, 9.5, {
          fontSize: 8.2,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: 'Отличное состояние',
        }),
        textSchema('comment', 7, 50.5, 61, 8.8, {
          fontSize: 7.2,
          lineHeight: 1.2,
          fontColor: '#334155',
          content: 'Отличное состояние, полный комплект',
        }),
        textSchema('old_price', 8, 63, 59, 5, {
          fontSize: 9,
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#94A3B8',
          strikethrough: true,
        }),
        textSchema('price', 5, 68.5, 65, 16, {
          fontSize: 21.5,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: '84 900 ₽',
          dynamicFontSize: { min: 14, max: 21.5, fit: 'horizontal' },
        }),
        rectSchema('used_perk_box', 5, 86.5, 65, 7.5, {
          color: '#F7FEE7',
          borderColor: '#84CC16',
          borderWidth: 0.45,
          radius: 1.4,
        }),
        textSchema('used_perk_lbl', 6, 86.5, 63, 7.5, {
          fontSize: 6.8,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
          content: '✓ Гарантия • Перенос данных в подарок',
          readOnly: true,
        }),
        lineSchema('used_ftr_sep', 5, 96, 65, '#E2E8F0', 0.3),
        textSchema('used_imei_hdr', 5, 98, 45, 3.8, {
          fontSize: 6,
          fontName: 'Montserrat-Bold',
          fontColor: '#64748B',
          content: 'ПРОВЕРЕНО ПО БАЗАМ:',
          readOnly: true,
        }),
        textSchema('imei_short', 5, 102, 45, 5, {
          fontSize: 7.6,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
          fontColor: '#0F172A',
        }),
        textSchema('store_address', 5, 107.8, 45, 7.5, {
          fontSize: 5.8,
          lineHeight: 1.18,
          fontColor: '#475569',
        }),
        qrCodeSchema('qr_code', 53.5, 98, 16.5, 16.5, '356789012345678'),
      ],
    ],
  };
}

function buildThermalUsed58x40Template(): Template {
  return {
    basePdf: { width: 58, height: 40, padding: [1, 1, 1, 1] },
    schemas: [
      [
        textSchema('model', 2, 1.5, 40, 7.4, {
          fontSize: 8.2,
          fontName: 'Montserrat-Bold',
          lineHeight: 1.1,
          fontColor: '#000000',
          content: 'iPhone 15 Pro',
          dynamicFontSize: { min: 6.5, max: 8.5, fit: 'vertical' },
        }),
        textSchema('storage', 42.5, 1.5, 13.5, 7.4, {
          fontSize: 7,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
          verticalAlignment: 'top',
          fontColor: '#000000',
          content: '256 GB',
        }),
        lineSchema('th_used_top_sep', 2, 9.5, 54, '#000000', 0.35),
        textSchema('old_price', 2, 10.5, 34.5, 3.2, {
          fontSize: 5.8,
          verticalAlignment: 'middle',
          fontColor: '#000000',
          strikethrough: true,
        }),
        textSchema('price', 2, 14, 34.5, 8.6, {
          fontSize: 13.5,
          fontName: 'Montserrat-Bold',
          verticalAlignment: 'middle',
          fontColor: '#000000',
          content: '84 900 ₽',
          dynamicFontSize: { min: 9.5, max: 14, fit: 'horizontal' },
        }),
        textSchema('comment', 2, 23.2, 34.5, 8.8, {
          fontSize: 5.8,
          fontName: 'Montserrat-Bold',
          lineHeight: 1.15,
          fontColor: '#000000',
          content: 'Отличное состояние',
        }),
        mvtSchema(
          'battery_inv_used',
          38,
          10.5,
          18,
          6,
          'АКБ {{battery}}%',
          { battery: '94' },
          {
            fontSize: 6.8,
            fontName: 'Montserrat-Bold',
            alignment: 'center',
            verticalAlignment: 'middle',
            fontColor: '#FFFFFF',
            backgroundColor: '#000000',
          },
        ),
        qrCodeSchema('qr_code', 40.5, 17.8, 13.8, 13.8, '356789012345678'),
        lineSchema('th_used_btm_sep', 2, 32.6, 54, '#000000', 0.35),
        textSchema('imei_line', 2, 33.4, 54, 4.8, {
          fontSize: 6.3,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
          verticalAlignment: 'middle',
          fontColor: '#000000',
        }),
      ],
    ],
  };
}

function buildTradeInContractA4Template(): Template {
  return {
    basePdf: { width: 210, height: 297, padding: [12, 14, 12, 14] },
    schemas: [
      [
        textSchema('store_name', 16, 13, 115, 8, {
          fontSize: 15,
          fontName: 'Montserrat-Bold',
          fontColor: '#0F172A',
        }),
        textSchema('ti_doc_title', 16, 22, 125, 11, {
          fontSize: 12.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#2563EB',
          lineHeight: 1.2,
          content: 'АКТ ВЫКУПА / ДОГОВОР КУПЛИ-ПРОДАЖИ УСТРОЙСТВА (TRADE-IN)',
          readOnly: true,
        }),
        textSchema('doc_number', 134, 14, 60, 7, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),
        textSchema('date', 134, 22, 60, 6, {
          fontSize: 9.5,
          alignment: 'right',
          fontColor: '#475569',
        }),
        lineSchema('ti_hdr_line', 16, 35, 178, '#0F172A', 0.6),

        // Раздел 1: Сведения о Продавце
        rectSchema('ti_seller_box', 16, 40, 178, 34, { borderColor: '#CBD5E1', borderWidth: 0.4 }),
        textSchema('ti_seller_sec', 20, 43, 170, 5.5, {
          fontSize: 8.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#64748B',
          content: '1. СВЕДЕНИЯ О ПРОДАВЦЕ (СОБСТВЕННИКЕ УСТРОЙСТВА)',
          readOnly: true,
        }),
        textSchema('ti_lbl_fio', 20, 50, 38, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'ФИО Продавца:',
          readOnly: true,
        }),
        textSchema('client_name', 58, 50, 82, 6, {
          fontSize: 9.5,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('client_phone', 142, 50, 48, 6, {
          fontSize: 9.5,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),
        textSchema('ti_lbl_pass', 20, 58, 38, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Паспорт РФ:',
          readOnly: true,
        }),
        textSchema('client_passport', 58, 58, 132, 13, {
          fontSize: 9,
          lineHeight: 1.28,
        }),

        // Раздел 2: Предмет договора
        rectSchema('ti_device_box', 16, 79, 178, 65, { borderColor: '#CBD5E1', borderWidth: 0.4 }),
        textSchema('ti_dev_sec', 20, 82, 170, 5.5, {
          fontSize: 8.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#64748B',
          content: '2. ПРЕДМЕТ ДОГОВОРА И РЕЗУЛЬТАТЫ ПРОВЕРКИ СОСТОЯНИЯ',
          readOnly: true,
        }),
        textSchema('ti_lbl_model', 20, 89, 40, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Устройство:',
          readOnly: true,
        }),
        textSchema('model', 62, 89, 128, 6.5, {
          fontSize: 10,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('ti_lbl_imei', 20, 97, 40, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'IMEI / S/N:',
          readOnly: true,
        }),
        textSchema('imei', 62, 97, 74, 6, {
          fontSize: 9.5,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('battery', 138, 97, 52, 6, {
          fontSize: 9,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),
        textSchema('ti_lbl_kit', 20, 105, 40, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Комплектность:',
          readOnly: true,
        }),
        textSchema('completeness', 62, 105, 128, 6, {
          fontSize: 9,
        }),
        textSchema('ti_lbl_defects', 20, 113, 40, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Состояние / чек-лист:',
          readOnly: true,
        }),
        textSchema('defect', 62, 113, 128, 28, {
          fontSize: 8.8,
          lineHeight: 1.3,
        }),

        // Раздел 3: Согласованная сумма выкупа + штрихкод IMEI
        rectSchema('ti_sum_box', 16, 149, 178, 18, {
          borderColor: '#93C5FD',
          borderWidth: 0.5,
          color: '#F8FAFC',
        }),
        textSchema('ti_lbl_sum', 20, 154, 102, 8, {
          fontSize: 10,
          fontName: 'Montserrat-Bold',
          content: '3. СОГЛАСОВАННАЯ СУММА ВЫКУПА (ЗАЧЁТА):',
          readOnly: true,
        }),
        textSchema('total_sum', 124, 153, 66, 9, {
          fontSize: 14,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
          fontColor: '#0F172A',
        }),

        barcodeCode128Schema('barcode_imei', 16, 171, 68, 11),

        // Раздел 4: Юридические заверения и гарантии Продавца
        textSchema('ti_terms_title', 16, 186, 178, 6, {
          fontSize: 10,
          fontName: 'Montserrat-Bold',
          content: '4. ГАРАНТИИ СОБСТВЕННОСТИ И УСЛОВИЯ ВЫКУПА',
          readOnly: true,
        }),
        textSchema('ti_terms_body', 16, 193, 178, 56, {
          fontSize: 8.5,
          lineHeight: 1.4,
          fontColor: '#334155',
          readOnly: true,
          content: [
            '1. Продавец передаёт в собственность Покупателя (Магазина), а Покупатель принимает и оплачивает бывшее в употреблении устройство, указанное в разделе 2 настоящего Договора, по согласованной сторонами цене.',
            '2. Продавец гарантирует и подтверждает, что является единственным законным собственником передаваемого устройства; на момент подписания настоящего Договора устройство никому не продано, не подарено, не заложено, не обременено кредитными или лизинговыми обязательствами, в споре, под арестом и в розыске не состоит.',
            '3. Устройство полностью отвязано Продавцом от личных учётных записей Apple ID (iCloud / функция «Найти iPhone»), Google-аккаунта (FRP), Mi Account и сброшено до заводских настроек.',
            '4. Денежные средства (либо зачёт стоимости устройства по программе Trade-In в счёт новой покупки) получены Продавцом в полном объёме при подписании настоящего Договора. Финансовых и имущественных претензий стороны друг к другу не имеют.',
          ].join('\n\n'),
        }),

        // Подписи сторон
        lineSchema('ti_sig_seller_line', 16, 262, 76, '#0F172A', 0.4),
        textSchema('ti_sig_seller_lbl', 16, 264, 76, 8, {
          fontSize: 8.5,
          fontColor: '#475569',
          content: 'Продавец (подпись / расшифровка ФИО)',
          readOnly: true,
        }),
        lineSchema('ti_sig_store_line', 118, 262, 76, '#0F172A', 0.4),
        textSchema('ti_sig_store_lbl', 118, 264, 76, 8, {
          fontSize: 8.5,
          fontColor: '#475569',
          content: 'Представитель магазина (подпись / ФИО)',
          readOnly: true,
        }),
        textSchema('ti_footer', 16, 276, 178, 7, {
          fontSize: 7.5,
          alignment: 'center',
          fontColor: '#64748B',
          content: 'Договор составлен в двух экземплярах, имеющих равную юридическую силу, по одному для каждой из Сторон.',
          readOnly: true,
        }),
      ],
    ],
  };
}

function buildSalesReceipt80x150Template(): Template {
  return {
    basePdf: { width: 80, height: 150, padding: [3, 3, 3, 3] },
    schemas: [
      [
        textSchema('store_name', 4, 4, 72, 6, {
          fontSize: 11,
          fontName: 'Montserrat-Bold',
          alignment: 'center',
        }),
        textSchema('store_address', 4, 10.5, 72, 4.5, {
          fontSize: 7,
          alignment: 'center',
          fontColor: '#475569',
        }),
        textSchema('doc_number', 4, 16, 44, 5, {
          fontSize: 8.5,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('date', 48, 16, 28, 5, {
          fontSize: 7.5,
          alignment: 'right',
          fontColor: '#475569',
        }),
        lineSchema('rcpt_sep_top', 4, 22, 72, '#0F172A', 0.35),
        {
          name: 'items_table',
          type: 'table',
          position: { x: 4, y: 24 },
          width: 72,
          height: 46,
          content: JSON.stringify([
            ['iPhone 16 Pro 256GB', '1', '119 990 ₽'],
            ['Защитное стекло 3D', '1', '1 500 ₽'],
          ]),
          showHead: true,
          repeatHead: false,
          head: ['Товар / услуга', 'Шт', 'Сумма'],
          headWidthPercentages: [56, 14, 30],
          tableStyles: { borderColor: '#CBD5E1', borderWidth: 0.25 },
          headStyles: {
            fontName: 'Montserrat-Bold',
            fontSize: 7,
            characterSpacing: 0,
            alignment: 'left',
            verticalAlignment: 'middle',
            lineHeight: 1.15,
            fontColor: '#0F172A',
            borderColor: '#CBD5E1',
            backgroundColor: '#F1F5F9',
            borderWidth: { top: 0, right: 0, bottom: 0.25, left: 0 },
            padding: { top: 1.2, right: 1.2, bottom: 1.2, left: 1.2 },
          },
          bodyStyles: {
            fontName: 'Montserrat',
            fontSize: 7,
            characterSpacing: 0,
            alignment: 'left',
            verticalAlignment: 'middle',
            lineHeight: 1.15,
            fontColor: '#0F172A',
            borderColor: '#E2E8F0',
            backgroundColor: '#FFFFFF',
            alternateBackgroundColor: '#F8FAFC',
            borderWidth: { top: 0, right: 0, bottom: 0.2, left: 0 },
            padding: { top: 1.2, right: 1.2, bottom: 1.2, left: 1.2 },
          },
          columnStyles: {
            alignment: { 0: 'left', 1: 'center', 2: 'right' },
          },
        } as unknown as Schema,
        lineSchema('rcpt_sep_btm', 4, 114, 72, '#0F172A', 0.35),
        textSchema('rcpt_total_lbl', 4, 116, 30, 6, {
          fontSize: 9,
          fontName: 'Montserrat-Bold',
          content: 'ИТОГО:',
          readOnly: true,
        }),
        textSchema('total_sum', 34, 115.5, 42, 7, {
          fontSize: 11,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),
        barcodeCode128Schema('barcode_imei', 10, 126, 60, 10),
        textSchema('rcpt_thanks', 4, 139, 72, 5, {
          fontSize: 7.5,
          alignment: 'center',
          fontColor: '#64748B',
          content: 'Спасибо за покупку в iCase!',
          readOnly: true,
        }),
      ],
    ],
  };
}

export function getPresetSizeOptions(): Array<{
  value: string;
  label: string;
  type: PrintTemplateType;
  widthMm: number;
  heightMm: number;
}> {
  return [
    { value: 'label-58x40', label: 'Ценник / этикетка 58×40 мм', type: 'label', widthMm: 58, heightMm: 40 },
    { value: 'tag-58x30', label: 'Малый ценник 58×30 мм', type: 'price_tag', widthMm: 58, heightMm: 30 },
    { value: 'label-43x25', label: 'Мини-этикетка 43×25 мм', type: 'label', widthMm: 43, heightMm: 25 },
    { value: 'tag-70x40', label: 'Витринный ценник 70×40 мм', type: 'price_tag', widthMm: 70, heightMm: 40 },
    { value: 'tag-75x120', label: 'Крупный ценник 75×120 мм', type: 'price_tag', widthMm: 75, heightMm: 120 },
    { value: 'receipt-80x150', label: 'Чековая лента 80×150 мм', type: 'receipt', widthMm: 80, heightMm: 150 },
    { value: 'doc-a4', label: 'Документ А4 (210×297 мм)', type: 'document', widthMm: 210, heightMm: 297 },
    { value: 'doc-a5', label: 'Документ А5 (148×210 мм)', type: 'document', widthMm: 148, heightMm: 210 },
  ];
}

/* ── Мапперы доменных сущностей CRM в переменные pdfme ────────────────────── */

export type StockPrintStoreContext = PriceTagStoreConfig;

export function stockRowToPrintData(
  row: StockRow,
  fallbackStoreOrCtx: string | StockPrintStoreContext = 'iCase',
): PrintDataMap {
  return formatPriceTagInputs(row, fallbackStoreOrCtx);
}

export function receivedLineToPrintData(
  line: ReceiveStockLineInput,
  storeName = 'iCase',
  docNum = '',
): PrintDataMap {
  const rawSerialCode = (line.serialOrImei || line.imei || line.imei2 || '').trim();
  const rawEan = (line.boxEan ?? '').trim();
  const primaryCode = rawSerialCode || rawEan;
  const code =
    primaryCode.replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, '') || '000000000000000';
  const today = new Date().toLocaleDateString('ru-RU');
  const isAccessory = isAccessoryOrSparePartName(line.modelName);
  const resolvedMemory =
    (line.storage ?? '').trim() ||
    (!isAccessory ? extractStorageFromText(line.modelName) : '');
  const resolvedColor =
    (line.color ?? '').trim() ||
    (!isAccessory ? extractColorFromText(line.modelName) : '');
  const isUsed = line.condition === 'used';
  const warrantyCfg = readConfiguredWarrantyDays();
  const warrantyDays = isUsed ? warrantyCfg.usedDeviceDays : warrantyCfg.newDeviceDays;
  const imeiShort =
    rawSerialCode.length > 6
      ? `IMEI •••• ${rawSerialCode.slice(-4)}`
      : rawSerialCode
        ? `S/N: ${rawSerialCode}`
        : rawEan
          ? `EAN: ${rawEan}`
          : '';
  const imeiLine = rawSerialCode
    ? `IMEI/SN: ${rawSerialCode}`
    : rawEan
      ? `EAN: ${rawEan}`
      : '';
  const cleanStoreName = dedupeStoreBrandPrefix(storeName) || 'iCase';

  return {
    ...DEFAULT_SAMPLE_DATA,
    model: line.modelName,
    storage: resolvedMemory,
    memory: resolvedMemory,
    color: resolvedColor,
    condition: isUsed ? 'Б/У отличное' : 'Новый',
    battery:
      isUsed && line.batteryHealth != null
        ? `АКБ ${line.batteryHealth}%`
        : '',
    imei: rawSerialCode || code,
    imei_short: imeiShort,
    imei_line: imeiLine,
    code_caption: primaryCode,
    barcode_imei: code,
    barcode_ean13: rawEan,
    qr_code: primaryCode || 'iCase',
    sku: (line.boxMpn ?? '').trim() || rawEan,
    price: formatMoney(line.retailPrice),
    old_price: '',
    discount: '',
    comment: (line.note ?? '').trim(),
    defect: (line.diagnostics ?? '').trim(),
    store_name: cleanStoreName,
    date: today,
    doc_number: docNum || 'ПН',
    warranty: formatWarrantyDaysLabel(warrantyDays, true),
    warranty_period: formatWarrantyDaysLabel(warrantyDays, false),
    preorder_specs: [resolvedMemory, resolvedColor].filter(Boolean).join(' · '),
    preorder_note: (line.note ?? '').trim(),
    total_sum: formatMoney(line.retailPrice),
  };
}

function formatWarrantyMonthsLabel(months: number): string {
  const m = Math.round(months);
  if (m <= 0) return 'Без гарантии';
  if (m === 12) return '1 год';
  if (m === 24) return '2 года';
  if (m === 36) return '3 года';
  return `${m} мес.`;
}

function isUsedReceiptItem(item?: CreatedSaleReceipt['items'][number]): boolean {
  if (!item) return false;
  const cond = String(item.condition ?? '').trim();
  const name = String(item.name ?? '').trim();
  const usedRe =
    /(?<![a-zа-яё0-9])(?:б\/у|б\.у|бу|used|трейд[\s\-]*ин|trade[\s\-]*in|отличн|хорош|идеал|витрин)/iu;
  if (cond) {
    const low = cond.toLowerCase();
    if (low === 'new' || low === 'новый' || low === 'новое' || low === 'новая') {
      return usedRe.test(name);
    }
    if (usedRe.test(cond)) return true;
  }
  return usedRe.test(name);
}

export function receiptToWarrantyPrintData(
  receipt: CreatedSaleReceipt,
  warrantyPeriod?: string,
): PrintDataMap {
  const serialItem = receipt.items.find((it) => Boolean(it.imei)) ?? receipt.items[0];
  const modelsSummary =
    receipt.items.length === 1
      ? receipt.items[0].name
      : receipt.items
          .map((it) => (it.qty > 1 ? `${it.name} ×${it.qty}` : it.name))
          .join(', ');
  const rawSerial = (serialItem?.imei ?? '').trim();
  const imeiText = rawSerial || '—';
  const barcodeRaw = (rawSerial || receipt.saleNum || '').replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, '');
  const barcodeVal = barcodeRaw || '000000000000000';
  const itemNet = serialItem
    ? (toKopeks(serialItem.price) * serialItem.qty - toKopeks(serialItem.discount)) / 100
    : receipt.total;

  const isUsed = isUsedReceiptItem(serialItem);
  const primaryTitle = serialItem?.name || modelsSummary || '';
  const isAccessory = isAccessoryOrSparePartName(primaryTitle);
  const extractedMemory = !isAccessory ? extractStorageFromText(primaryTitle) : '';
  const extractedColor = !isAccessory ? extractColorFromText(primaryTitle) : '';

  const itemComments = receipt.items
    .map((it) => (it.comment ?? '').trim())
    .filter(Boolean);
  const warrantyComment = itemComments.find((c) =>
    /(?:гарант|без\s+гарант|мес|год|лет|дн)/iu.test(c),
  );

  const warrantyCfg = readConfiguredWarrantyDays();
  const defaultConfiguredWarranty = formatWarrantyDaysLabel(
    isUsed ? warrantyCfg.usedDeviceDays : warrantyCfg.newDeviceDays,
    false,
  );
  const recordedMonths = Number(serialItem?.warrantyMonths ?? 0);
  const explicitOverride = (warrantyPeriod ?? '').trim();

  const resolvedWarranty =
    warrantyComment ||
    (Number.isFinite(recordedMonths) && recordedMonths > 0
      ? formatWarrantyMonthsLabel(recordedMonths)
      : '') ||
    explicitOverride ||
    defaultConfiguredWarranty;

  const warrantyWithPrefix = /гарант/iu.test(resolvedWarranty)
    ? resolvedWarranty
    : `Гарантия ${resolvedWarranty}`;

  const completenessNotes =
    itemComments.length > 0
      ? `Стандартная комплектация · ${itemComments.join(' · ')}`
      : 'Стандартная комплектация';

  const conditionDisplay = isUsed
    ? serialItem?.condition &&
      serialItem.condition.trim().toLowerCase() !== 'used' &&
      serialItem.condition.trim().toLowerCase() !== 'б/у'
      ? `${serialItem.condition.trim()} • Проверено при продаже`
      : 'Б/У • Проверено при продаже'
    : 'Новый • Проверено при продаже';

  const batteryDisplay =
    isUsed && serialItem?.batteryHealth != null && serialItem.batteryHealth > 0
      ? `АКБ ${Math.round(serialItem.batteryHealth)}%`
      : '';

  const imeiShort =
    rawSerial.length > 6
      ? `IMEI •••• ${rawSerial.slice(-4)}`
      : rawSerial
        ? `S/N: ${rawSerial}`
        : '';

  return {
    ...DEFAULT_SAMPLE_DATA,
    model: modelsSummary || 'Устройство',
    storage: extractedMemory,
    memory: extractedMemory,
    color: extractedColor,
    condition: conditionDisplay,
    battery: batteryDisplay,
    imei: imeiText,
    imei_short: imeiShort,
    imei_line: rawSerial ? `IMEI/SN: ${rawSerial}` : '',
    code_caption: rawSerial || receipt.saleNum,
    barcode_imei: barcodeVal,
    qr_code: rawSerial || receipt.saleNum || 'iCase',
    price: formatMoney(receipt.total || itemNet),
    old_price: '',
    discount: '',
    store_name:
      dedupeStoreBrandPrefix(
        receipt.storeName.toLowerCase().includes('icase')
          ? receipt.storeName
          : `iCase · ${receipt.storeName}`,
      ) || 'iCase',
    date: formatDateTime(receipt.createdAt),
    doc_number: `Чек №${receipt.saleNum}`,
    client_name: receipt.customerName || 'Частный покупатель',
    client_phone: receipt.customerPhone || '—',
    warranty: warrantyWithPrefix,
    warranty_period: resolvedWarranty,
    defect: '—',
    completeness: completenessNotes,
    preorder_specs: [extractedMemory, extractedColor].filter(Boolean).join(' · '),
    total_sum: formatMoney(receipt.total),
  };
}

export function receiptToThermalPrintData(receipt: CreatedSaleReceipt): PrintDataMap {
  const rows: string[][] = receipt.items.map((it) => {
    const net = (toKopeks(it.price) * it.qty - toKopeks(it.discount)) / 100;
    const title = it.imei ? `${it.name}\nIMEI/SN: ${it.imei}` : it.name;
    return [title, String(it.qty), formatMoney(net)];
  });
  if (receipt.tradeIn && receipt.tradeIn.amount > 0) {
    rows.push([
      `Зачёт Trade-In (${receipt.tradeIn.device || 'Б/У'})`,
      '1',
      `−${formatMoney(receipt.tradeIn.amount)}`,
    ]);
  }
  const serialItem = receipt.items.find((it) => Boolean(it.imei)) ?? receipt.items[0];
  const rawBarcode = (receipt.saleNum || serialItem?.imei || '1001').replace(/[^0-9A-Za-z-]/g, '');
  const barcodeSafe = rawBarcode.length >= 3 ? rawBarcode : `RC-${rawBarcode || '1001'}`;

  return {
    ...DEFAULT_SAMPLE_DATA,
    store_name: receipt.storeName.toLowerCase().includes('icase')
      ? receipt.storeName
      : `iCase · ${receipt.storeName}`,
    store_address: receipt.storeAddress || '',
    doc_number: `Чек №${receipt.saleNum}`,
    date: formatDateTime(receipt.createdAt),
    items_table: JSON.stringify(
      rows.length > 0 ? rows : [['Продажа по чеку', '1', formatMoney(receipt.total)]],
    ),
    total_sum: formatMoney(receipt.total),
    price: formatMoney(receipt.total),
    client_name: receipt.customerName || 'Частный покупатель',
    client_phone: receipt.customerPhone || '—',
    barcode_imei: barcodeSafe,
  };
}

export function repairToIntakeActPrintData(
  repair: Pick<
    RepairRecord,
    | 'num'
    | 'createdAt'
    | 'pointName'
    | 'customerName'
    | 'customerPhone'
    | 'device'
    | 'imei'
    | 'problem'
    | 'kit'
    | 'appearance'
    | 'estimate'
    | 'computedTotal'
  > & {
    devicePass?: string;
    paidAmount?: number;
    dueDate?: string | null;
  },
  fallbackStoreName = 'iCase',
): PrintDataMap {
  const rawImei = (repair.imei || '').trim();
  const isNoSerial = !rawImei || rawImei.toUpperCase() === 'БЕЗ S/N';
  const barcodeCandidate = (!isNoSerial ? rawImei : repair.num || '000000000000000')
    .replace(/[^0-9A-Za-z-]/g, '')
    .trim();

  const parsedApp = parseAppearanceField(repair.appearance);
  const parsedPass = parseDevicePassField(repair.devicePass);
  const legal = buildRepairLegalDisclaimer({
    problem: repair.problem,
    appearance: repair.appearance,
  });

  const baseSumRub =
    repair.computedTotal > 0
      ? repair.computedTotal
      : repair.estimate > 0
        ? repair.estimate
        : 0;
  const prepayRub =
    repair.paidAmount && repair.paidAmount > 0
      ? repair.paidAmount
      : parsedApp.prepayment;
  const remainingRub = fromKopeks(
    Math.max(0, toKopeks(baseSumRub) - toKopeks(prepayRub)),
  );

  let displaySum = 'По диагностике';
  if (baseSumRub > 0 && prepayRub > 0) {
    displaySum = `${formatMoney(baseSumRub)} (аванс ${formatMoney(prepayRub)}, к оплате ${formatMoney(remainingRub)})`;
  } else if (baseSumRub > 0) {
    displaySum = formatMoney(baseSumRub);
  } else if (prepayRub > 0) {
    displaySum = `По диагностике (аванс ${formatMoney(prepayRub)})`;
  }

  const accessMarks: string[] = [];
  if (parsedPass.passcodeNotProvided) {
    accessMarks.push('Пароль не предоставлен');
  } else if (parsedPass.passcode) {
    accessMarks.push('Код доступа предоставлен');
  }
  if (parsedApp.fmiDisabled) {
    accessMarks.push('FMI отключён');
  }

  const defectFull = [
    repair.problem,
    parsedApp.cleanAppearanceSummary
      ? `Осмотр: ${parsedApp.cleanAppearanceSummary}`
      : '',
    accessMarks.length > 0 ? `Доступ: ${accessMarks.join(', ')}` : '',
    legal.requiresSpecialDisclaimer ? legal.shortActNotice : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const completenessWithDue = [
    repair.kit || 'Только устройство',
    parsedApp.duePresetLabel
      ? `Срок: ${parsedApp.duePresetLabel}`
      : repair.dueDate
        ? `Срок: до ${new Date(`${repair.dueDate}T00:00:00`).toLocaleDateString('ru-RU')}`
        : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    ...DEFAULT_SAMPLE_DATA,
    store_name: `iCase · ${repair.pointName || fallbackStoreName}`,
    doc_number: `Заказ №${repair.num}`,
    date: formatDateTime(repair.createdAt),
    client_name: repair.customerName || 'Клиент',
    client_phone:
      repair.customerPhone && parsedApp.extraContact
        ? `${repair.customerPhone} (доп.: ${parsedApp.extraContact})`
        : repair.customerPhone || parsedApp.extraContact || '—',
    model: repair.device,
    imei: isNoSerial ? (rawImei ? 'Без S/N' : '—') : rawImei,
    barcode_imei: barcodeCandidate || '000000000000000',
    defect: defectFull || 'Диагностика',
    completeness: completenessWithDue || 'Только устройство',
    total_sum: displaySum,
    price: baseSumRub > 0 ? formatMoney(baseSumRub) : 'По диагностике',
    prepayment: prepayRub > 0 ? formatMoney(prepayRub) : '0 ₽',
    remaining_sum: baseSumRub > 0 ? formatMoney(remainingRub) : 'По диагностике',
    warranty_period: '90 дней',
  };
}

export function repairToWarrantyPrintData(
  repair: RepairRecord,
  finalPrice: number,
  warrantyDays = 90,
): PrintDataMap {
  const code = (repair.imei || repair.num || '000000000000000').trim();
  const worksSummary = [
    ...(repair.services ?? []).map((s) => s.name),
    ...(repair.parts ?? []).filter((p) => !p.returned).map((p) => p.name),
  ].join(', ');

  return {
    ...DEFAULT_SAMPLE_DATA,
    store_name: `iCase · ${repair.pointName || 'Сервис'}`,
    doc_number: `Ремонт №${repair.num}`,
    date: formatDateTime(repair.closedAt || new Date().toISOString()),
    client_name: repair.customerName || 'Клиент',
    client_phone: repair.customerPhone || '—',
    model: worksSummary ? `${repair.device} (${worksSummary})` : repair.device,
    imei: repair.imei || '—',
    barcode_imei: code.replace(/\s+/g, '') || '000000000000000',
    condition: 'Выдан после ремонта',
    battery: '',
    price: formatMoney(finalPrice),
    total_sum: formatMoney(finalPrice),
    warranty_period: warrantyDays > 0 ? `${warrantyDays} дн.` : 'Без гарантии',
  };
}

export interface TradeInContractPrintInput {
  docNumber: string;
  storeName: string;
  model: string;
  memoryColor?: string;
  imeiOrSerial?: string;
  batteryPercent?: number | null;
  completeness?: string;
  checkedDefectsSummary: string;
  basePriceRub: number;
  finalPriceRub: number;
  sellerName?: string;
  sellerPhone?: string;
  passportSeriesNumber?: string;
  passportIssuedBy?: string;
}

export function tradeInToContractPrintData(input: TradeInContractPrintInput): PrintDataMap {
  const fullModel = [input.model.trim(), (input.memoryColor ?? '').trim()]
    .filter(Boolean)
    .join(' ');
  const code = (input.imeiOrSerial ?? '').trim() || '—';
  const barcodeSafe = code.replace(/[^0-9A-Za-z-]/g, '') || '000000000000000';
  const passportFull = [
    (input.passportSeriesNumber ?? '').trim(),
    (input.passportIssuedBy ?? '').trim() ? `выдан: ${(input.passportIssuedBy ?? '').trim()}` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const rawStore = input.storeName.trim();
  const formattedStoreName =
    !rawStore || rawStore.toLowerCase() === 'icase'
      ? 'iCase • ТЦ Союз'
      : rawStore.toLowerCase().includes('icase')
        ? rawStore.replace(/\s*[·•]\s*/g, ' • ')
        : `iCase • ${rawStore}`;

  return {
    ...DEFAULT_SAMPLE_DATA,
    store_name: formattedStoreName,
    doc_number: `Акт №${input.docNumber}`,
    date: formatDateTime(new Date().toISOString()),
    client_name: (input.sellerName ?? '').trim() || '___________________________',
    client_phone: (input.sellerPhone ?? '').trim() || '—',
    client_passport:
      passportFull || 'Серия ______ № __________, выдан ____________________________________',
    model: fullModel || 'Устройство',
    imei: code,
    barcode_imei: barcodeSafe,
    condition: 'Б/У (выкуп Trade-In)',
    battery:
      input.batteryPercent != null && Number.isFinite(input.batteryPercent)
        ? `АКБ: ${Math.round(input.batteryPercent)}%`
        : 'АКБ: проверена',
    completeness: (input.completeness ?? '').trim() || 'Только устройство',
    defect: input.checkedDefectsSummary.trim() || 'Дефектов по чек-листу не выявлено',
    price: formatMoney(input.basePriceRub),
    total_sum: formatMoney(input.finalPriceRub),
  };
}

function buildPreorderReceiptA4Template(): Template {
  return {
    basePdf: { width: 210, height: 297, padding: [12, 14, 12, 14] },
    schemas: [
      [
        textSchema('store_name', 16, 13, 115, 8, {
          fontSize: 15,
          fontName: 'Montserrat-Bold',
          fontColor: '#0F172A',
        }),
        textSchema('po_doc_title', 16, 22, 128, 11, {
          fontSize: 12,
          fontName: 'Montserrat-Bold',
          fontColor: '#2563EB',
          lineHeight: 1.2,
          content: 'БЛАНК ПРЕДЗАКАЗА И РАСПИСКА О ПРЕДОПЛАТЕ',
          readOnly: true,
        }),
        textSchema('doc_number', 136, 14, 58, 7, {
          fontSize: 11,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),
        textSchema('date', 136, 22, 58, 6, {
          fontSize: 9.5,
          alignment: 'right',
          fontColor: '#475569',
        }),
        lineSchema('po_hdr_line', 16, 35, 178, '#0F172A', 0.6),

        // Раздел 1: Сведения о Покупателе
        rectSchema('po_client_box', 16, 40, 178, 25, { borderColor: '#CBD5E1', borderWidth: 0.4 }),
        textSchema('po_client_sec', 20, 43, 170, 5.5, {
          fontSize: 8.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#64748B',
          content: '1. СВЕДЕНИЯ О ПОКУПАТЕЛЕ (ЗАКАЗЧИКЕ)',
          readOnly: true,
        }),
        textSchema('po_lbl_fio', 20, 51, 36, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'ФИО клиента:',
          readOnly: true,
        }),
        textSchema('client_name', 56, 51, 74, 6, {
          fontSize: 9.8,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('po_lbl_phone', 132, 51, 20, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Тел.:',
          readOnly: true,
        }),
        textSchema('client_phone', 148, 51, 42, 6, {
          fontSize: 9.5,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),

        // Раздел 2: Заказанный товар и срок поставки
        rectSchema('po_item_box', 16, 70, 178, 56, { borderColor: '#CBD5E1', borderWidth: 0.4 }),
        textSchema('po_item_sec', 20, 73, 170, 5.5, {
          fontSize: 8.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#64748B',
          content: '2. ПАРАМЕТРЫ ТОВАРА И ОРИЕНТИРОВОЧНЫЙ СРОК ПОСТАВКИ',
          readOnly: true,
        }),
        textSchema('po_lbl_model', 20, 81, 44, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Модель / товар:',
          readOnly: true,
        }),
        textSchema('model', 66, 81, 124, 7, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('po_lbl_specs', 20, 90, 44, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Характеристики:',
          readOnly: true,
        }),
        textSchema('preorder_specs', 66, 90, 124, 6, {
          fontSize: 9.5,
        }),
        textSchema('po_lbl_eta', 20, 99, 44, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Срок поставки:',
          readOnly: true,
        }),
        textSchema('eta_date', 66, 99, 124, 6, {
          fontSize: 9.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#0F766E',
        }),
        textSchema('po_lbl_note', 20, 108, 44, 6, {
          fontSize: 9,
          fontColor: '#475569',
          content: 'Комментарий:',
          readOnly: true,
        }),
        textSchema('preorder_note', 66, 108, 124, 14, {
          fontSize: 8.8,
          lineHeight: 1.28,
        }),

        // Раздел 3: Финансовый расчёт (цена, предоплата, способ оплаты, остаток)
        rectSchema('po_fin_box', 16, 131, 178, 44, {
          borderColor: '#93C5FD',
          borderWidth: 0.5,
          color: '#F8FAFC',
        }),
        textSchema('po_fin_sec', 20, 134, 170, 5.5, {
          fontSize: 8.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#1E40AF',
          content: '3. СОГЛАСОВАННАЯ СТОИМОСТЬ И РАСЧЁТ ПРЕДОПЛАТЫ',
          readOnly: true,
        }),
        textSchema('po_lbl_price', 20, 142, 95, 6, {
          fontSize: 9.5,
          fontColor: '#334155',
          content: 'Согласованная стоимость товара:',
          readOnly: true,
        }),
        textSchema('price', 120, 142, 70, 6, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
        }),
        textSchema('po_lbl_deposit', 20, 150, 68, 6, {
          fontSize: 9.5,
          fontColor: '#334155',
          content: 'Внесённая предоплата:',
          readOnly: true,
        }),
        textSchema('deposit_method', 89, 150, 46, 6, {
          fontSize: 8.8,
          fontColor: '#475569',
          alignment: 'right',
        }),
        textSchema('deposit_sum', 137, 150, 53, 6, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#0F766E',
          alignment: 'right',
        }),
        lineSchema('po_fin_sep', 20, 159, 170, '#CBD5E1', 0.35),
        textSchema('po_lbl_rem', 20, 162, 108, 8, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
          fontColor: '#0F172A',
          content: 'ОСТАТОК К ДОПЛАТЕ ПРИ ПОЛУЧЕНИИ:',
          readOnly: true,
        }),
        textSchema('remaining_sum', 128, 161, 62, 9, {
          fontSize: 14,
          fontName: 'Montserrat-Bold',
          alignment: 'right',
          fontColor: '#2563EB',
        }),

        barcodeCode128Schema('barcode_imei', 16, 180, 66, 11),

        // Раздел 4: Условия бронирования и получения
        textSchema('po_terms_title', 16, 196, 178, 6, {
          fontSize: 10,
          fontName: 'Montserrat-Bold',
          content: '4. УСЛОВИЯ ПРЕДЗАКАЗА И ПОРЯДОК ВЫДАЧИ ТОВАРА',
          readOnly: true,
        }),
        textSchema('po_terms_body', 16, 203, 178, 44, {
          fontSize: 8.5,
          lineHeight: 1.4,
          fontColor: '#334155',
          readOnly: true,
          content: [
            '1. Настоящий бланк подтверждает бронирование указанного в разделе 2 товара за Покупателем и приём Магазином суммы предоплаты, отражённой в разделе 3.',
            '2. По поступлении товара на склад торговой точки Магазин уведомляет Покупателя по указанному номеру телефона (звонком либо сообщением в WhatsApp / Telegram). Резерв сохраняется за Покупателем в течение 5 (пяти) календарных дней с момента уведомления о готовности к выдаче.',
            '3. При получении товара Покупатель проверяет внешний вид, комплектацию и работоспособность устройства и оплачивает остаток стоимости. Внесённая предоплата засчитывается в счёт полной оплаты товара.',
          ].join('\n\n'),
        }),

        // Подписи сторон
        lineSchema('po_sig_client_line', 16, 262, 76, '#0F172A', 0.4),
        textSchema('po_sig_client_lbl', 16, 264, 76, 8, {
          fontSize: 8.5,
          fontColor: '#475569',
          content: 'Покупатель (подпись / расшифровка ФИО)',
          readOnly: true,
        }),
        lineSchema('po_sig_store_line', 118, 262, 76, '#0F172A', 0.4),
        textSchema('po_sig_store_lbl', 118, 264, 76, 8, {
          fontSize: 8.5,
          fontColor: '#475569',
          content: 'Представитель магазина (подпись / ФИО)',
          readOnly: true,
        }),
        textSchema('po_footer', 16, 276, 178, 7, {
          fontSize: 7.5,
          alignment: 'center',
          fontColor: '#64748B',
          content: 'Пожалуйста, сохраняйте бланк предзаказа до момента получения устройства на кассе магазина.',
          readOnly: true,
        }),
      ],
    ],
  };
}

export function preorderToReceiptPrintData(
  preorder: Pick<
    PreorderRecord,
    | 'num'
    | 'createdAt'
    | 'pointName'
    | 'customerName'
    | 'customerPhoneDisplay'
    | 'displayModelName'
    | 'memory'
    | 'color'
    | 'specsSummary'
    | 'price'
    | 'depositPaid'
    | 'depositMethod'
    | 'remainingAmount'
    | 'dueDate'
    | 'comment'
  >,
  fallbackStoreName = 'iCase',
): PrintDataMap {
  const digitsOnly = preorder.num.replace(/[^0-9A-Za-z-]/g, '');
  const barcodeSafe = digitsOnly.length >= 3 ? digitsOnly : `PO-${preorder.num.replace(/[^0-9]/g, '') || '1001'}`;
  const formattedEta = preorder.dueDate
    ? new Date(`${preorder.dueDate}T00:00:00`).toLocaleDateString('ru-RU')
    : 'По поступлении (уточняется)';
  const methodLabel =
    preorder.depositPaid > 0 && preorder.depositMethod
      ? `(${PREORDER_PAYMENT_METHOD_LABELS[preorder.depositMethod]})`
      : preorder.depositPaid > 0
        ? '(в кассу)'
        : '(без предоплаты)';

  const specs =
    preorder.specsSummary ||
    [preorder.memory, preorder.color, 'Новый'].filter(Boolean).join(' · ') ||
    'Стандартная комплектация · Новый';

  return {
    ...DEFAULT_SAMPLE_DATA,
    store_name: preorder.pointName
      ? preorder.pointName.toLowerCase().includes('icase')
        ? preorder.pointName
        : `iCase · ${preorder.pointName}`
      : fallbackStoreName,
    doc_number: `Предзаказ №${preorder.num}`,
    date: formatDateTime(preorder.createdAt),
    client_name: preorder.customerName || 'Покупатель',
    client_phone: preorder.customerPhoneDisplay || '—',
    model: preorder.displayModelName,
    memory: preorder.memory || '',
    color: preorder.color || '',
    preorder_specs: specs,
    eta_date: formattedEta,
    preorder_note: preorder.comment || '—',
    price: formatMoney(preorder.price),
    deposit_sum: formatMoney(preorder.depositPaid),
    deposit_method: methodLabel,
    remaining_sum: formatMoney(preorder.remainingAmount),
    total_sum: formatMoney(preorder.remainingAmount),
    barcode_imei: barcodeSafe,
  };
}
