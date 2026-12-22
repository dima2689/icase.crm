import type { Schema, Template } from '@pdfme/common';
import type {
  CreatedSaleReceipt,
  PreorderRecord,
  ReceiveStockLineInput,
  RepairRecord,
  StockRow,
} from '../../api/types';
import { PREORDER_PAYMENT_METHOD_LABELS } from '../../api/types';
import { formatDateTime, formatMoney, toKopeks } from '../../utils/format';
import type {
  PrintDataMap,
  PrintTemplateRecord,
  PrintTemplateType,
  PrintVariableDef,
} from './types';

export const PRINT_VARIABLES: PrintVariableDef[] = [
  // 1. Товар и ценник
  {
    key: 'model',
    group: 'product',
    label: 'Модель',
    sample: 'iPhone 16 Pro 256GB',
    fieldKind: 'bold_text',
  },
  {
    key: 'category',
    group: 'product',
    label: 'Категория',
    sample: 'Смартфоны Apple',
  },
  {
    key: 'price',
    group: 'product',
    label: 'Цена',
    sample: '119 990 ₽',
    fieldKind: 'bold_text',
    defaultFontSize: 12,
  },
  {
    key: 'old_price',
    group: 'product',
    label: 'Старая цена',
    sample: '129 990 ₽',
    fieldKind: 'strike_text',
  },
  {
    key: 'discount',
    group: 'product',
    label: 'Скидка',
    sample: '−10 000 ₽',
  },
  {
    key: 'imei',
    group: 'product',
    label: 'IMEI / S/N',
    sample: '356789012345678',
  },
  {
    key: 'barcode_imei',
    group: 'product',
    label: 'Штрихкод IMEI (Code128)',
    sample: '356789012345678',
    fieldKind: 'code128',
    isBarcode: true,
    defaultWidth: 48,
    defaultHeight: 11,
  },
  {
    key: 'storage',
    group: 'product',
    label: 'Память',
    sample: '256 GB',
  },
  {
    key: 'color',
    group: 'product',
    label: 'Цвет',
    sample: 'Natural Titanium',
  },
  {
    key: 'condition',
    group: 'product',
    label: 'Состояние (Новый/Б/У)',
    sample: 'Новый',
  },
  {
    key: 'battery',
    group: 'product',
    label: 'АКБ %',
    sample: 'АКБ 96%',
  },
  {
    key: 'sku',
    group: 'product',
    label: 'Штрихкод / SKU',
    sample: 'IP16P-256-NAT',
  },
  {
    key: 'barcode_ean13',
    group: 'product',
    label: 'Штрихкод товара (EAN-13)',
    sample: '4607001234562',
    fieldKind: 'ean13',
    isBarcode: true,
    defaultWidth: 40,
    defaultHeight: 14,
  },
  {
    key: 'qr_code',
    group: 'product',
    label: 'QR-код товара / проверки',
    sample: 'https://icase52.ru',
    fieldKind: 'qrcode',
    isBarcode: true,
    defaultWidth: 22,
    defaultHeight: 22,
  },
  {
    key: 'warranty',
    group: 'product',
    label: 'Гарантия',
    sample: 'Гарантия 1 год',
  },
  {
    key: 'comment',
    group: 'product',
    label: 'Комментарий',
    sample: 'Ростест / Оригинал',
  },

  // 2. Магазин
  {
    key: 'store_name',
    group: 'store',
    label: 'Название магазина',
    sample: 'iCase · ТЦ Союз',
    fieldKind: 'bold_text',
  },
  {
    key: 'store_address',
    group: 'store',
    label: 'Адрес точки',
    sample: 'г. Дзержинск, пр. Циолковского, 76А',
  },
  {
    key: 'store_phone',
    group: 'store',
    label: 'Телефон магазина',
    sample: '+7 (986) 152-52-52',
  },
  {
    key: 'date',
    group: 'store',
    label: 'Дата и время',
    sample: '22.12.2026 14:30',
  },

  // 3. Клиент и документ
  {
    key: 'client_name',
    group: 'document',
    label: 'ФИО клиента',
    sample: 'Алексей Смирнов',
  },
  {
    key: 'client_phone',
    group: 'document',
    label: 'Телефон клиента',
    sample: '+7 (900) 123-45-67',
  },
  {
    key: 'client_passport',
    group: 'document',
    label: 'Паспорт',
    sample: '22 18 № 654321, выдан ГУ МВД России по Нижегородской обл.',
  },
  {
    key: 'doc_number',
    group: 'document',
    label: '№ документа / чека',
    sample: 'ЧС-2026-0412',
    fieldKind: 'bold_text',
  },
  {
    key: 'total_sum',
    group: 'document',
    label: 'Итоговая сумма',
    sample: '119 990 ₽',
    fieldKind: 'bold_text',
  },
  {
    key: 'prepayment',
    group: 'document',
    label: 'Предоплата',
    sample: '10 000 ₽',
  },
  {
    key: 'remaining_sum',
    group: 'document',
    label: 'Остаток',
    sample: '109 990 ₽',
    fieldKind: 'bold_text',
  },
  {
    key: 'items_table',
    group: 'document',
    label: 'Таблица позиций',
    sample: JSON.stringify([
      ['iPhone 16 Pro 256GB Natural Titanium', '1 шт.', '119 990 ₽', '119 990 ₽'],
      ['Защитное стекло 3D', '1 шт.', '1 500 ₽', '1 500 ₽'],
    ]),
    fieldKind: 'table',
    defaultWidth: 174,
    defaultHeight: 28,
  },
  {
    key: 'defect',
    group: 'document',
    label: 'Неисправность / состояние',
    sample: 'Замена дисплея, проверка Face ID',
  },
  {
    key: 'completeness',
    group: 'document',
    label: 'Комплектность',
    sample: 'Устройство, коробка, кабель USB-C',
  },
];

export const DEFAULT_SAMPLE_DATA: PrintDataMap = (() => {
  const map = PRINT_VARIABLES.reduce<PrintDataMap>((acc, v) => {
    acc[v.key] = v.sample;
    return acc;
  }, {});
  // Обратная совместимость со старыми ключами пресетов
  map.memory = map.storage;
  map.warranty_period = map.warranty;
  map.deposit_sum = map.prepayment;
  map.deposit_method = '(СБП)';
  map.eta_date = '25.12.2026';
  map.preorder_specs = '256 GB · Natural Titanium · Новый';
  map.preorder_note = 'Позвонить по приходу';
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
  },
): Schema {
  return {
    name,
    type: 'text',
    position: { x, y },
    width,
    height,
    fontSize: opts?.fontSize ?? 9,
    fontName: opts?.fontName ?? 'Montserrat',
    alignment: opts?.alignment ?? 'left',
    verticalAlignment: opts?.verticalAlignment ?? 'top',
    fontColor: opts?.fontColor ?? '#0F172A',
    lineHeight: opts?.lineHeight ?? 1.2,
    content: opts?.content ?? '',
    readOnly: opts?.readOnly ?? false,
    backgroundColor: opts?.backgroundColor ?? '',
  } as Schema;
}

function rectSchema(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  opts?: { borderColor?: string; borderWidth?: number; color?: string },
): Schema {
  return {
    name,
    type: 'rectangle',
    position: { x, y },
    width,
    height,
    borderWidth: opts?.borderWidth ?? 0.3,
    borderColor: opts?.borderColor ?? '#CBD5E1',
    color: opts?.color ?? '',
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
    content: sampleContent,
    barColor: '#000000',
    backgroundColor: '#FFFFFF',
    textColor: '#000000',
    includetext: false,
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
          content: 'Официальная проверка · Trade-In · Рассрочка · Гарантия магазина',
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

        rectSchema('rep_dev_box', 16, 72, 178, 62, { borderColor: '#CBD5E1', borderWidth: 0.4 }),
        textSchema('rep_lbl_model', 20, 77, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Устройство:',
          readOnly: true,
        }),
        textSchema('model', 64, 77, 126, 7, {
          fontSize: 10.5,
          fontName: 'Montserrat-Bold',
        }),
        textSchema('rep_lbl_imei', 20, 86, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'IMEI / S/N:',
          readOnly: true,
        }),
        textSchema('imei', 64, 86, 126, 6.5, { fontSize: 10, fontName: 'Montserrat-Bold' }),
        textSchema('rep_lbl_defect', 20, 95, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Неисправность:',
          readOnly: true,
        }),
        textSchema('defect', 64, 95, 126, 14, { fontSize: 9.5, lineHeight: 1.3 }),
        textSchema('rep_lbl_comp', 20, 111, 42, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Комплектность:',
          readOnly: true,
        }),
        textSchema('completeness', 64, 111, 126, 8, { fontSize: 9.5 }),
        textSchema('rep_lbl_sum', 20, 122, 52, 6, {
          fontSize: 9.5,
          fontColor: '#475569',
          content: 'Ориент. стоимость:',
          readOnly: true,
        }),
        textSchema('total_sum', 74, 122, 116, 7, {
          fontSize: 12,
          fontName: 'Montserrat-Bold',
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
      isDefault: true,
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
      name: 'Договор выкупа Trade-In (А4)',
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
          content: 'ДОГОВОР КУПЛИ-ПРОДАЖИ (ВЫКУПА) УСТРОЙСТВА',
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
          content: 'Состояние / вычеты:',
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

export interface StockPrintStoreContext {
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
}

export function stockRowToPrintData(
  row: StockRow,
  fallbackStoreOrCtx: string | StockPrintStoreContext = 'iCase',
): PrintDataMap {
  const ctx: StockPrintStoreContext =
    typeof fallbackStoreOrCtx === 'string'
      ? { storeName: fallbackStoreOrCtx }
      : fallbackStoreOrCtx;

  const cleanText = (v: unknown): string => {
    if (v === undefined || v === null) return '';
    const s = String(v).trim();
    if (!s || s === 'undefined' || s === 'null' || s === 'NaN') return '';
    return s;
  };

  const rawImei = cleanText(row.imei) || cleanText(row.serialNo);
  const rawSku = cleanText(row.sku) || cleanText(row.barcode);
  const barcodeCode = (rawImei || rawSku || '000000000000000').replace(/\s+/g, '');
  const nowStr = new Date().toLocaleDateString('ru-RU');

  const validBattery =
    row.batteryHealth != null &&
    Number.isFinite(Number(row.batteryHealth)) &&
    Number(row.batteryHealth) > 0
      ? `АКБ ${Math.round(Number(row.batteryHealth))}%`
      : '';

  const storageVal = cleanText(row.memory);
  const colorVal = cleanText(row.color);
  const priceText = row.price > 0 ? formatMoney(row.price) : '';
  const warrantyText = row.conditionKind === 'used' ? 'Гарантия 90 дней' : 'Гарантия 1 год';
  const resolvedStoreName = cleanText(row.pointName) || cleanText(ctx.storeName) || 'iCase';

  const singleItemTable = JSON.stringify([
    [
      cleanText(row.model) || 'Товар',
      `${Math.max(1, Number(row.qty) || 1)} шт.`,
      priceText || '0 ₽',
      priceText || '0 ₽',
    ],
  ]);

  return {
    model: cleanText(row.model),
    category: cleanText(row.categoryName),
    price: priceText,
    old_price: '',
    discount: '',
    imei: rawImei,
    barcode_imei: barcodeCode || '000000000000000',
    barcode_ean13: cleanText(row.barcode) || rawSku,
    qr_code: 'https://icase52.ru',
    storage: storageVal,
    memory: storageVal,
    color: colorVal,
    condition: row.conditionKind === 'used' ? cleanText(row.rawCondition) || 'Б/У' : 'Новый',
    battery: validBattery,
    sku: rawSku,
    warranty: warrantyText,
    warranty_period: warrantyText,
    comment: cleanText(row.note),
    store_name: resolvedStoreName,
    store_address: cleanText(ctx.storeAddress),
    store_phone: cleanText(ctx.storePhone),
    date: nowStr,
    client_name: '',
    client_phone: '',
    client_passport: '',
    doc_number: cleanText(row.originRef) || rawSku,
    total_sum: priceText,
    prepayment: '',
    deposit_sum: '',
    deposit_method: '',
    remaining_sum: priceText,
    items_table: singleItemTable,
    defect: cleanText(row.diagnostics),
    completeness: cleanText(row.kit),
    eta_date: '',
    preorder_specs: [storageVal, colorVal].filter(Boolean).join(' · '),
    preorder_note: cleanText(row.note),
  };
}

export function receivedLineToPrintData(
  line: ReceiveStockLineInput,
  storeName = 'iCase',
  docNum = '',
): PrintDataMap {
  const code = (line.serialOrImei || line.imei || '').trim() || '000000000000000';
  const today = new Date().toLocaleDateString('ru-RU');
  return {
    ...DEFAULT_SAMPLE_DATA,
    model: line.modelName,
    memory: '',
    color: '',
    condition: line.condition === 'used' ? 'Б/У отличное' : 'Новый',
    battery:
      line.condition === 'used' && line.batteryHealth != null
        ? `АКБ ${line.batteryHealth}%`
        : '',
    imei: code,
    barcode_imei: code,
    price: formatMoney(line.retailPrice),
    old_price: '',
    store_name: storeName,
    date: today,
    doc_number: docNum || 'ПН',
    warranty_period: '1 год',
    total_sum: formatMoney(line.retailPrice),
  };
}

export function receiptToWarrantyPrintData(
  receipt: CreatedSaleReceipt,
  warrantyPeriod = '1 год',
): PrintDataMap {
  const serialItem = receipt.items.find((it) => Boolean(it.imei)) ?? receipt.items[0];
  const modelsSummary =
    receipt.items.length === 1
      ? receipt.items[0].name
      : receipt.items
          .map((it) => (it.qty > 1 ? `${it.name} ×${it.qty}` : it.name))
          .join(', ');
  const imeiText = serialItem?.imei || '—';
  const barcodeVal = serialItem?.imei || receipt.saleNum || '000000000000000';
  const itemNet = serialItem
    ? (toKopeks(serialItem.price) * serialItem.qty - toKopeks(serialItem.discount)) / 100
    : receipt.total;

  const itemComments = receipt.items
    .map((it) => (it.comment ?? '').trim())
    .filter(Boolean);
  const warrantyComment = itemComments.find((c) => /гарант|мес|год|лет|дн/i.test(c));
  const resolvedWarranty = warrantyComment || warrantyPeriod;
  const completenessNotes =
    itemComments.length > 0
      ? `Стандартная комплектация · ${itemComments.join(' · ')}`
      : 'Стандартная комплектация';

  return {
    ...DEFAULT_SAMPLE_DATA,
    model: modelsSummary || 'Устройство',
    memory: '',
    color: '',
    condition: 'Проверено при продаже',
    battery: '',
    imei: imeiText,
    barcode_imei: barcodeVal.replace(/\s+/g, '') || '000000000000000',
    price: formatMoney(receipt.total || itemNet),
    old_price: '',
    store_name: `iCase · ${receipt.storeName}`,
    date: formatDateTime(receipt.createdAt),
    doc_number: `Чек №${receipt.saleNum}`,
    client_name: receipt.customerName || 'Частный покупатель',
    client_phone: receipt.customerPhone || '—',
    warranty_period: resolvedWarranty,
    defect: '—',
    completeness: completenessNotes,
    total_sum: formatMoney(receipt.total),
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
  >,
  fallbackStoreName = 'iCase',
): PrintDataMap {
  const code = (repair.imei || repair.num || '000000000000000').trim();
  const displaySum =
    repair.computedTotal > 0
      ? formatMoney(repair.computedTotal)
      : repair.estimate > 0
        ? formatMoney(repair.estimate)
        : 'По диагностике';
  const defectFull = [
    repair.problem,
    repair.appearance ? `Внешний вид: ${repair.appearance}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    ...DEFAULT_SAMPLE_DATA,
    store_name: `iCase · ${repair.pointName || fallbackStoreName}`,
    doc_number: `Заказ №${repair.num}`,
    date: formatDateTime(repair.createdAt),
    client_name: repair.customerName || 'Клиент',
    client_phone: repair.customerPhone || '—',
    model: repair.device,
    imei: repair.imei || '—',
    barcode_imei: code.replace(/\s+/g, '') || '000000000000000',
    defect: defectFull || 'Диагностика',
    completeness: repair.kit || 'Только устройство',
    total_sum: displaySum,
    price: displaySum,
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

  return {
    ...DEFAULT_SAMPLE_DATA,
    store_name: input.storeName.trim() || 'iCase',
    doc_number: `Договор №${input.docNumber}`,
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
