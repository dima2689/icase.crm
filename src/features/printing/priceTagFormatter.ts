import type { StockRow } from '../../api/types';
import type { PrintDataMap } from './types';

export interface PriceTagStoreConfig {
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
  siteUrl?: string;
}

export type PriceTagItemInput =
  | StockRow
  | {
      model?: string | null;
      modelName?: string | null;
      category?: string | null;
      categoryName?: string | null;
      price?: number | string | null;
      sellPrice?: number | string | null;
      retailPrice?: number | string | null;
      oldPrice?: number | string | null;
      old_price?: number | string | null;
      imei?: string | null;
      serialNo?: string | null;
      serialOrImei?: string | null;
      sku?: string | null;
      barcode?: string | null;
      storage?: string | null;
      memory?: string | null;
      color?: string | null;
      conditionKind?: 'new' | 'used' | string | null;
      condition?: string | null;
      rawCondition?: string | null;
      batteryHealth?: number | string | null;
      battery?: number | string | null;
      comment?: string | null;
      note?: string | null;
      kit?: string | null;
      diagnostics?: string | null;
      originRef?: string | null;
      pointName?: string | null;
      storeName?: string | null;
      qty?: number | null;
      warranty?: string | null;
    };

function cleanStr(val: unknown): string {
  if (val === undefined || val === null) return '';
  const s = String(val)
    .replace(/[\u00A0\u202F]/g, ' ')
    .trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (lower === 'undefined' || lower === 'null' || lower === 'nan' || s === '—' || lower === 'без imei') {
    return '';
  }
  return s;
}

export function parseRubAmount(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const s = cleanStr(raw);
  if (!s) return 0;
  const normalized = s
    .replace(/[^\d.,-]/g, '')
    .replace(',', '.');
  if (!normalized) return 0;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Форматирует сумму в рублях с обычными пробелами и знаком ₽ («84 900 ₽»).
 * Для нулевых и пустых значений возвращает пустую строку "".
 */
export function formatRubPriceTag(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  const rounded = Math.round(amount);
  const grouped = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${grouped} ₽`;
}

function parseBatteryPercent(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return '';
    return String(Math.min(100, Math.round(raw)));
  }
  const s = cleanStr(raw);
  if (!s) return '';
  const match = /(\d{1,3})/.exec(s);
  if (!match) return '';
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0 || num > 100) return '';
  return String(Math.round(num));
}

/**
 * Формирует чистый, защищённый от undefined/null/лишних символов словарь переменных pdfme
 * для печати витринных и термоценников (новых и Б/У устройств).
 */
export function formatPriceTagInputs(
  item: PriceTagItemInput,
  storeConfig: string | PriceTagStoreConfig = 'iCase',
): PrintDataMap {
  const ctx: PriceTagStoreConfig =
    typeof storeConfig === 'string' ? { storeName: storeConfig } : storeConfig ?? {};

  const rec = item as Record<string, unknown>;

  const model = cleanStr(rec.model) || cleanStr(rec.modelName);
  const category = cleanStr(rec.categoryName) || cleanStr(rec.category);
  const storage = cleanStr(rec.storage) || cleanStr(rec.memory);
  const color = cleanStr(rec.color);

  const rawImei =
    cleanStr(rec.imei) || cleanStr(rec.serialNo) || cleanStr(rec.serialOrImei);
  const rawSku = cleanStr(rec.sku) || cleanStr(rec.barcode);
  const primaryCode = rawImei || rawSku;

  const priceNum = parseRubAmount(rec.price ?? rec.sellPrice ?? rec.retailPrice);
  const oldPriceNum = parseRubAmount(rec.oldPrice ?? rec.old_price);

  const priceText = formatRubPriceTag(priceNum);
  const hasValidOldPrice = oldPriceNum > 0 && priceNum > 0 && oldPriceNum > priceNum;
  const oldPriceText = hasValidOldPrice ? formatRubPriceTag(oldPriceNum) : '';
  const discountText = hasValidOldPrice
    ? `-${formatRubPriceTag(oldPriceNum - priceNum)}`
    : '';

  const rawCondKind = cleanStr(rec.conditionKind).toLowerCase();
  const rawCondLabel = cleanStr(rec.rawCondition) || cleanStr(rec.condition);
  const isUsed =
    rawCondKind === 'used' ||
    rawCondLabel.toLowerCase() === 'used' ||
    /б\/у|трейд|trade|витрин/i.test(rawCondLabel);

  const rawBattery = rec.batteryHealth !== undefined && rec.batteryHealth !== null
    ? rec.batteryHealth
    : rec.battery;
  const batteryDigits = parseBatteryPercent(rawBattery);

  const conditionDisplay = isUsed
    ? rawCondLabel && rawCondLabel.toLowerCase() !== 'used' && rawCondLabel.toLowerCase() !== 'б/у'
      ? rawCondLabel
      : 'Б/У • Проверено'
    : 'Новый';

  const rawNote = cleanStr(rec.comment) || cleanStr(rec.note);
  const rawKit = cleanStr(rec.kit);
  const commentParts: string[] = [];
  if (rawNote) {
    commentParts.push(rawNote);
  } else if (
    isUsed &&
    rawCondLabel &&
    rawCondLabel.toLowerCase() !== 'used' &&
    rawCondLabel.toLowerCase() !== 'б/у'
  ) {
    commentParts.push(rawCondLabel);
  }
  if (rawKit && !commentParts.some((p) => p.toLowerCase().includes(rawKit.toLowerCase()))) {
    commentParts.push(rawKit);
  }
  const commentText = commentParts.join(', ');

  const cleanSiteUrl = cleanStr(ctx.siteUrl).replace(/\/+$/, '');
  const hasHttpSite = /^https?:\/\//i.test(cleanSiteUrl);
  const qrValue = hasHttpSite
    ? primaryCode
      ? `${cleanSiteUrl}/?s=${encodeURIComponent(primaryCode)}`
      : cleanSiteUrl
    : primaryCode || 'iCase';

  const barcodeCode =
    primaryCode.replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, '') || '000000000000000';

  const imeiShort =
    rawImei.length > 6
      ? `IMEI •••• ${rawImei.slice(-4)}`
      : rawImei
        ? `S/N: ${rawImei}`
        : rawSku
          ? `SKU: ${rawSku}`
          : '';

  const imeiLine = rawImei
    ? `IMEI/SN: ${rawImei}`
    : rawSku
      ? `SKU: ${rawSku}`
      : '';

  const storePoint = cleanStr(rec.pointName) || cleanStr(rec.storeName);
  const cfgStore = cleanStr(ctx.storeName);
  const storeName = cfgStore || storePoint || 'iCase';
  const storeAddress = cleanStr(ctx.storeAddress);
  const storePhone = cleanStr(ctx.storePhone);
  const warrantyText =
    cleanStr(rec.warranty) || (isUsed ? 'Гарантия 90 дней' : 'Гарантия 1 год');
  const nowStr = new Date().toLocaleDateString('ru-RU');

  const qty = Math.max(1, Number(rec.qty) || 1);
  const singleItemTable = JSON.stringify([
    [
      model || 'Товар',
      `${qty} шт.`,
      priceText || '0 ₽',
      priceText || '0 ₽',
    ],
  ]);

  return {
    model,
    category,
    price: priceText,
    old_price: oldPriceText,
    discount: discountText,
    imei: rawImei,
    imei_short: imeiShort,
    imei_line: imeiLine,
    code_caption: primaryCode,
    barcode_imei: barcodeCode,
    barcode_ean13: cleanStr(rec.barcode) || rawSku,
    qr_code: qrValue,
    storage,
    memory: storage,
    color,
    condition: conditionDisplay,
    battery: batteryDigits,
    sku: rawSku,
    warranty: warrantyText,
    warranty_period: warrantyText,
    comment: commentText,
    store_name: storeName,
    store_address: storeAddress,
    store_phone: storePhone,
    date: nowStr,
    client_name: '',
    client_phone: '',
    client_passport: '',
    doc_number: cleanStr(rec.originRef) || rawSku,
    total_sum: priceText,
    prepayment: '',
    deposit_sum: '',
    deposit_method: '',
    remaining_sum: priceText,
    items_table: singleItemTable,
    defect: cleanStr(rec.diagnostics),
    completeness: rawKit,
    eta_date: '',
    preorder_specs: [storage, color].filter(Boolean).join(' · '),
    preorder_note: rawNote,
  };
}
