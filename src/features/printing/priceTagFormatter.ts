import type { StockRow } from '../../api/types';
import {
  extractColorFromText,
  extractStorageFromText,
  isAccessoryOrSparePartName,
} from '../stock/tacDatabase';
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
      imei2?: string | null;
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

const WARRANTY_DEFAULTS_STORAGE_KEY = 'crm_warranty_defaults';
const DEFAULT_NEW_DEVICE_WARRANTY_DAYS = 365;
const DEFAULT_USED_DEVICE_WARRANTY_DAYS = 30;

function cleanStr(val: unknown): string {
  if (val === undefined || val === null) return '';
  const s = String(val)
    .replace(/[\u00A0\u202F]/g, ' ')
    .trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'nan' ||
    s === '—' ||
    lower === 'без imei'
  ) {
    return '';
  }
  return s;
}

/**
 * Убирает дублирование бренда вида «iCase · iCase ТЦ Союз» -> «iCase ТЦ Союз».
 */
export function dedupeStoreBrandPrefix(rawName: string | null | undefined): string {
  const cleaned = cleanStr(rawName);
  if (!cleaned) return '';
  return cleaned
    .replace(/^(?:iCase\s*[·•|\-–—]\s*)+(?=iCase(?![A-Za-zА-Яа-яЁё0-9]))/iu, '')
    .trim();
}

/**
 * Читает настроенные сроки гарантии магазина из localStorage (`crm_warranty_defaults`)
 * без циклических зависимостей с модулем гарантии.
 */
export function readConfiguredWarrantyDays(): {
  newDeviceDays: number;
  usedDeviceDays: number;
} {
  if (typeof window === 'undefined') {
    return {
      newDeviceDays: DEFAULT_NEW_DEVICE_WARRANTY_DAYS,
      usedDeviceDays: DEFAULT_USED_DEVICE_WARRANTY_DAYS,
    };
  }
  try {
    const raw = window.localStorage.getItem(WARRANTY_DEFAULTS_STORAGE_KEY);
    if (!raw) {
      return {
        newDeviceDays: DEFAULT_NEW_DEVICE_WARRANTY_DAYS,
        usedDeviceDays: DEFAULT_USED_DEVICE_WARRANTY_DAYS,
      };
    }
    const parsed = JSON.parse(raw) as { newDeviceDays?: unknown; usedDeviceDays?: unknown };
    const newDays = Number(parsed.newDeviceDays);
    const usedDays = Number(parsed.usedDeviceDays);
    return {
      newDeviceDays:
        Number.isFinite(newDays) && newDays >= 1 && newDays <= 3650
          ? Math.round(newDays)
          : DEFAULT_NEW_DEVICE_WARRANTY_DAYS,
      usedDeviceDays:
        Number.isFinite(usedDays) && usedDays >= 0 && usedDays <= 1825
          ? Math.round(usedDays)
          : DEFAULT_USED_DEVICE_WARRANTY_DAYS,
    };
  } catch {
    return {
      newDeviceDays: DEFAULT_NEW_DEVICE_WARRANTY_DAYS,
      usedDeviceDays: DEFAULT_USED_DEVICE_WARRANTY_DAYS,
    };
  }
}

/**
 * Форматирует срок гарантии в днях в человекочитаемую русскую строку:
 * - 365 -> «Гарантия 1 год» / «1 год»
 * - 730 -> «Гарантия 2 года» / «2 года»
 * - 180 -> «Гарантия 6 мес.» / «6 мес.»
 * - 30  -> «Гарантия 30 дней» / «30 дней»
 * - 90  -> «Гарантия 90 дней» / «90 дней»
 */
export function formatWarrantyDaysLabel(days: number, withPrefix = true): string {
  if (!Number.isFinite(days) || days <= 0) return 'Без гарантии';
  const rounded = Math.round(days);
  let period: string;
  if (rounded === 365 || rounded === 366) {
    period = '1 год';
  } else if (rounded === 730 || rounded === 731) {
    period = '2 года';
  } else if (rounded === 180) {
    period = '6 мес.';
  } else {
    const mod100 = rounded % 100;
    const mod10 = rounded % 10;
    const word =
      mod100 >= 11 && mod100 <= 14
        ? 'дней'
        : mod10 === 1
          ? 'день'
          : mod10 >= 2 && mod10 <= 4
            ? 'дня'
            : 'дней';
    period = `${rounded} ${word}`;
  }
  return withPrefix ? `Гарантия ${period}` : period;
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
  const isAccessory =
    isAccessoryOrSparePartName(model) || (Boolean(category) && isAccessoryOrSparePartName(category));

  const storage =
    cleanStr(rec.storage) ||
    cleanStr(rec.memory) ||
    (!isAccessory && model ? extractStorageFromText(model) : '');
  const color =
    cleanStr(rec.color) ||
    (!isAccessory && model ? extractColorFromText(model) : '');

  const rawImei =
    cleanStr(rec.imei) ||
    cleanStr(rec.imei2) ||
    cleanStr(rec.serialNo) ||
    cleanStr(rec.serialOrImei);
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
    /б\/у|трейд|trade|витрин/iu.test(rawCondLabel);

  const rawBattery =
    rec.batteryHealth !== undefined && rec.batteryHealth !== null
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
  const storeName = dedupeStoreBrandPrefix(cfgStore || storePoint) || 'iCase';
  const storeAddress = cleanStr(ctx.storeAddress);
  const storePhone = cleanStr(ctx.storePhone);

  const warrantyCfg = readConfiguredWarrantyDays();
  const defaultWarrantyDays = isUsed ? warrantyCfg.usedDeviceDays : warrantyCfg.newDeviceDays;
  const warrantyText =
    cleanStr(rec.warranty) || formatWarrantyDaysLabel(defaultWarrantyDays, true);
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
