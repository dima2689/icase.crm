import { z } from 'zod';
import type { RepairRecord } from '../../../api/types';
import { formatDate } from '../../../core/format';
import {
  cleanHardwareScan,
  type CleanHardwareScanOptions,
} from '../../../core/scanner/cleanHardwareScan';
import { createStorageSlot } from '../../../core/storage/createStorageSlot';
import type { WarrantyDossier } from '../../../hooks/useWarrantyLookup';
import {
  findRecordedPosSaleSerialMatches,
  normalizeSerialComparisonKey,
} from '../../../services/posSerialPromptConfig';
import { LEARNED_TAC_STORAGE_KEY } from '../../../services/stock/deviceRecognitionDb';
import {
  extractTacFromImei,
  formatSuggestedTacProductName,
  inferBrandFromModelName,
  isAccessoryOrSparePartName,
  lookupTacModel,
  rememberCustomTacModel,
  stripRecognizedColorsFromText,
} from '../../../services/stock/tacDatabase';
import {
  areSerialOrImeiCodesEquivalent,
  classifyScannedCode,
  isEsimEidBarcode,
  isValidImeiLuhn,
} from '../../../utils/barcodeClassifier';
import { cleanImeiDigits, formatPhoneDisplay } from '../../../utils/format';
import { NO_SERIAL_PLACEHOLDER, parseProblemField } from './repairIntakeCodec';

export const REPAIR_LEARNED_TAC_STORAGE_KEY = LEARNED_TAC_STORAGE_KEY;
const POSSIBLE_WARRANTY_MAX_DAYS = 365;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface LearnedRepairTacEntry {
  tac: string;
  modelId: string;
  modelName: string;
  categoryId: string;
  brand: string;
  storage?: string;
  color?: string;
  lastRetailPrice?: number;
  lastPurchasePrice?: number;
  updatedAt: string;
}

export type LearnedRepairTacMap = Record<string, LearnedRepairTacEntry>;

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function coerceLearnedTacMap(raw: unknown): LearnedRepairTacMap {
  const unwrapped =
    isPlainRecord(raw) && typeof raw.__v === 'number' && isPlainRecord(raw.data)
      ? raw.data
      : raw;
  if (!isPlainRecord(unwrapped)) return {};

  const out: LearnedRepairTacMap = {};
  for (const [key, val] of Object.entries(unwrapped)) {
    if (!isPlainRecord(val)) continue;
    const tac = String(val.tac ?? key).replace(/\D+/g, '').slice(0, 8);
    const modelName = String(val.modelName ?? val.model ?? '').trim();
    if (tac.length !== 8 || !modelName) continue;
    out[tac] = {
      tac,
      modelId: val.modelId != null ? String(val.modelId).trim() : '',
      modelName,
      categoryId: val.categoryId != null ? String(val.categoryId).trim() : '',
      brand: String(val.brand ?? inferBrandFromModelName(modelName)).trim(),
      storage: val.storage != null ? String(val.storage).trim() || undefined : undefined,
      color: val.color != null ? String(val.color).trim() || undefined : undefined,
      lastRetailPrice:
        typeof val.lastRetailPrice === 'number' && Number.isFinite(val.lastRetailPrice)
          ? val.lastRetailPrice
          : undefined,
      lastPurchasePrice:
        typeof val.lastPurchasePrice === 'number' && Number.isFinite(val.lastPurchasePrice)
          ? val.lastPurchasePrice
          : undefined,
      updatedAt: String(val.updatedAt ?? new Date().toISOString()),
    };
  }
  return out;
}

const LearnedRepairTacEntrySchema: z.ZodType<LearnedRepairTacEntry> = z.object({
  tac: z.string().regex(/^\d{8}$/),
  modelId: z.string(),
  modelName: z.string().min(1),
  categoryId: z.string(),
  brand: z.string(),
  storage: z.string().optional(),
  color: z.string().optional(),
  lastRetailPrice: z.number().finite().optional(),
  lastPurchasePrice: z.number().finite().optional(),
  updatedAt: z.string(),
});

const LearnedRepairTacMapSchema: z.ZodType<LearnedRepairTacMap, z.ZodTypeDef, unknown> = z.preprocess(
  (raw) => coerceLearnedTacMap(raw),
  z.record(z.string(), LearnedRepairTacEntrySchema),
);

/**
 * Версионированный и валидируемый через Zod слот самообучаемой базы TAC (`crm_learned_tac_map_v1`).
 * Хранит чистый словарь без лишней обёртки для обратной совместимости с приёмкой склада и бэкапом,
 * одновременно поддерживая чтение как плоского JSON, так и конверта `{ __v, data }`.
 */
export const repairLearnedTacSlot = createStorageSlot<LearnedRepairTacMap>({
  key: REPAIR_LEARNED_TAC_STORAGE_KEY,
  schema: LearnedRepairTacMapSchema,
  fallback: () => ({}),
});

/**
 * Очищает название модели из TAC от объёмов памяти (64GB/128GB/256GB/512GB/1TB) и цветов,
 * чтобы автоопределение по первым 8 цифрам IMEI никогда не выдумывало память и цвет корпуса.
 */
export function stripStorageAndColorForTacModel(rawModel: string): string {
  const withoutColors = stripRecognizedColorsFromText(rawModel);
  return withoutColors
    .replace(/(?:^|[\s/,(\-_])(?:64|128|256|512|1024)\s*(?:gb|гб)(?=$|[\s/,)\-_])/giu, ' ')
    .replace(/(?:^|[\s/,(\-_])(?:1|2)\s*(?:tb|тб)(?=$|[\s/,)\-_])/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface NormalizedRepairScanResult {
  normalizedCode: string;
  isEsimEid: boolean;
  isNoSerialPlaceholder: boolean;
  imeiDigits: string;
  is15DigitImei: boolean;
  luhnValid: boolean | null;
  tac: string | null;
}

/**
 * Пропускает ввод или скан поля `IMEI / Серийный номер` через `cleanHardwareScan`
 * (срезание заводских префиксов `S` / `1P`, удаление управляющих символов, `ЙЦУКЕН → QWERTY`),
 * отсекает 32-значный EID eSIM и проверяет контрольную сумму Luhn для 15-значного IMEI.
 */
export function normalizeRepairScanInput(
  rawInput: string | null | undefined,
  scanOptions?: Pick<CleanHardwareScanOptions, 'interKeyMs'>,
): NormalizedRepairScanResult {
  const rawTrimmed = String(rawInput ?? '').trim();
  if (!rawTrimmed) {
    return {
      normalizedCode: '',
      isEsimEid: false,
      isNoSerialPlaceholder: false,
      imeiDigits: '',
      is15DigitImei: false,
      luhnValid: null,
      tac: null,
    };
  }

  if (rawTrimmed.toUpperCase() === NO_SERIAL_PLACEHOLDER) {
    return {
      normalizedCode: NO_SERIAL_PLACEHOLDER,
      isEsimEid: false,
      isNoSerialPlaceholder: true,
      imeiDigits: '',
      is15DigitImei: false,
      luhnValid: null,
      tac: null,
    };
  }

  const cleaned = cleanHardwareScan(rawTrimmed, {
    field: 'auto',
    interKeyMs: scanOptions?.interKeyMs,
    strictLatinField: true,
  });

  if (isEsimEidBarcode(rawTrimmed) || isEsimEidBarcode(cleaned)) {
    return {
      normalizedCode: '',
      isEsimEid: true,
      isNoSerialPlaceholder: false,
      imeiDigits: '',
      is15DigitImei: false,
      luhnValid: null,
      tac: null,
    };
  }

  const compact = cleaned.replace(/[\s\-–—]+/g, '');
  const classified = classifyScannedCode(compact);
  const canonical =
    classified.type === 'imei' || classified.type === 'serial'
      ? classified.value
      : compact;

  const onlyDigits = cleanImeiDigits(canonical);
  const isPureDigitsOrFormattedImei = /^[\d\s\-/]+$/.test(cleaned) && onlyDigits.length === 15;
  const is15DigitImei = /^\d{15}$/.test(canonical) || isPureDigitsOrFormattedImei;
  const imeiDigits = is15DigitImei ? onlyDigits.slice(0, 15) : '';
  const luhnValid = is15DigitImei ? isValidImeiLuhn(imeiDigits) : null;
  const tac = is15DigitImei ? imeiDigits.slice(0, 8) : null;

  return {
    normalizedCode: is15DigitImei ? imeiDigits : canonical,
    isEsimEid: false,
    isNoSerialPlaceholder: false,
    imeiDigits,
    is15DigitImei,
    luhnValid,
    tac,
  };
}

export interface LocalSaleHistoryCandidate {
  saleId?: string;
  saleNum?: string;
  soldAt: string;
  serialOrImei: string;
  model: string;
  customerName?: string | null;
  customerPhone?: string | null;
  isRefunded?: boolean;
}

export interface LocalStockUnitCandidate {
  imei?: string | null;
  imei2?: string | null;
  serialNo?: string | null;
  model: string;
}

export interface RepairSaleRecognitionMatch {
  saleNum: string;
  soldAt: string;
  soldDateLabel: string;
  daysSinceSale: number | null;
  isPossibleWarranty: boolean;
  badgeText: string;
  model: string;
  customerName: string;
  customerPhone: string;
}

export interface RepairRepeatRecognitionMatch {
  repairId: string;
  repairNum: string;
  createdAt: string;
  dateLabel: string;
  problemSummary: string;
  bannerText: string;
  device: string;
  customerName: string;
  customerPhone: string;
}

export interface RepairTacRecognitionMatch {
  tac: string;
  brand: string;
  model: string;
  displayModel: string;
  source: 'learned' | 'builtin';
}

export interface RepairImeiRecognitionResult {
  scan: NormalizedRepairScanResult;
  saleMatch: RepairSaleRecognitionMatch | null;
  stockModelMatch: string | null;
  repeatRepairMatch: RepairRepeatRecognitionMatch | null;
  tacMatch: RepairTacRecognitionMatch | null;
  /** Итоговые поля для безопасной автоподстановки */
  autoFillModel: string;
  autoFillBrand: string;
  autoFillCustomerName: string;
  autoFillCustomerPhone: string;
  recognizedBadgeText: string | null;
}

function isRealCustomerName(rawName: string | null | undefined): boolean {
  const clean = String(rawName ?? '').trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  return (
    lower !== 'без имени' &&
    lower !== 'розничный покупатель' &&
    lower !== 'частный покупатель' &&
    lower !== 'клиент'
  );
}

function computeDaysSinceDate(isoDate: string, nowMs: number): number | null {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return null;
  return Math.floor((nowMs - parsed) / MS_PER_DAY);
}

function codesMatchStrict(targetCode: string, candidateCode: string | null | undefined): boolean {
  const cleanCandidate = String(candidateCode ?? '').trim();
  if (!targetCode || !cleanCandidate) return false;
  if (areSerialOrImeiCodesEquivalent(targetCode, cleanCandidate)) {
    return true;
  }
  const keyA = normalizeSerialComparisonKey(targetCode);
  const keyB = normalizeSerialComparisonKey(cleanCandidate);
  return keyA.length >= 6 && keyA === keyB;
}

/**
 * Трёхступенчатое распознавание устройства и клиента по отсканированному / введённому `IMEI / S/N`:
 * 1. История продаж и склад CRM (`warrantyDossier` + локальный журнал чеков POS + остатки склада);
 * 2. История прошлых ремонтов (`/repairs`);
 * 3. База TAC по первым 8 цифрам 15-значного IMEI (`crm_learned_tac_map_v1` + справочник GSMA TAC).
 */
export function resolveRepairImeiRecognition(
  rawInput: string | null | undefined,
  options?: {
    interKeyMs?: number;
    now?: Date;
    excludeRepairId?: string | null;
    warrantyDossier?: WarrantyDossier | null;
    pastRepairs?: readonly RepairRecord[];
    salesHistory?: readonly LocalSaleHistoryCandidate[];
    stockUnits?: readonly LocalStockUnitCandidate[];
  },
): RepairImeiRecognitionResult {
  const scan = normalizeRepairScanInput(rawInput, { interKeyMs: options?.interKeyMs });
  const emptyResult: RepairImeiRecognitionResult = {
    scan,
    saleMatch: null,
    stockModelMatch: null,
    repeatRepairMatch: null,
    tacMatch: null,
    autoFillModel: '',
    autoFillBrand: '',
    autoFillCustomerName: '',
    autoFillCustomerPhone: '',
    recognizedBadgeText: null,
  };

  if (
    !scan.normalizedCode ||
    scan.isEsimEid ||
    scan.isNoSerialPlaceholder ||
    scan.normalizedCode.length < 5
  ) {
    return emptyResult;
  }

  const code = scan.normalizedCode;
  const nowMs = (options?.now ?? new Date()).getTime();

  // ── 1. История продаж и склад CRM ───────────────────────────────────────────
  let saleMatch: RepairSaleRecognitionMatch | null = null;
  let stockModelMatch: string | null = null;

  const dossier = options?.warrantyDossier;
  if (
    dossier &&
    dossier.status !== 'not_found' &&
    codesMatchStrict(code, dossier.normalizedCode)
  ) {
    const dossierModel = String(dossier.device?.model ?? '').trim();
    if (dossierModel && !isAccessoryOrSparePartName(dossierModel)) {
      stockModelMatch = dossierModel;
    }

    if (dossier.sale && !dossier.sale.isRefunded) {
      const soldDateLabel = formatDate(dossier.sale.soldAt);
      const daysSinceSale = computeDaysSinceDate(dossier.sale.soldAt, nowMs);
      const isPossibleWarranty =
        daysSinceSale !== null && daysSinceSale >= 0 && daysSinceSale < POSSIBLE_WARRANTY_MAX_DAYS;
      saleMatch = {
        saleNum: dossier.sale.saleNum,
        soldAt: dossier.sale.soldAt,
        soldDateLabel,
        daysSinceSale,
        isPossibleWarranty,
        badgeText: `Покупался у нас ${soldDateLabel}`,
        model: stockModelMatch || '',
        customerName: isRealCustomerName(dossier.sale.customerName)
          ? dossier.sale.customerName.trim()
          : '',
        customerPhone: dossier.sale.customerPhone
          ? formatPhoneDisplay(dossier.sale.customerPhone)
          : '',
      };
    }
  }

  // Дополнительный поиск по переданной истории продаж (кэш / фикстуры)
  if (!saleMatch && options?.salesHistory && options.salesHistory.length > 0) {
    const matchedSales = options.salesHistory
      .filter((s) => !s.isRefunded && codesMatchStrict(code, s.serialOrImei))
      .sort((a, b) => (Date.parse(b.soldAt) || 0) - (Date.parse(a.soldAt) || 0));

    const latestSale = matchedSales[0];
    if (latestSale) {
      const soldDateLabel = formatDate(latestSale.soldAt);
      const daysSinceSale = computeDaysSinceDate(latestSale.soldAt, nowMs);
      const isPossibleWarranty =
        daysSinceSale !== null && daysSinceSale >= 0 && daysSinceSale < POSSIBLE_WARRANTY_MAX_DAYS;
      const cleanModel = !isAccessoryOrSparePartName(latestSale.model)
        ? latestSale.model.trim()
        : '';
      saleMatch = {
        saleNum: String(latestSale.saleNum ?? ''),
        soldAt: latestSale.soldAt,
        soldDateLabel,
        daysSinceSale,
        isPossibleWarranty,
        badgeText: `Покупался у нас ${soldDateLabel}`,
        model: cleanModel,
        customerName: isRealCustomerName(latestSale.customerName)
          ? String(latestSale.customerName).trim()
          : '',
        customerPhone: latestSale.customerPhone
          ? formatPhoneDisplay(latestSale.customerPhone)
          : '',
      };
    }
  }

  // Дополнительный поиск в локальном журнале пробитых чеков POS (localStorage)
  if (!saleMatch) {
    const localPosHits = findRecordedPosSaleSerialMatches(code).filter((hit) =>
      codesMatchStrict(code, hit.line.serial),
    );
    const topPosHit = localPosHits[0];
    if (topPosHit) {
      const soldDateLabel = formatDate(topPosHit.record.soldAt);
      const daysSinceSale = computeDaysSinceDate(topPosHit.record.soldAt, nowMs);
      const isPossibleWarranty =
        daysSinceSale !== null && daysSinceSale >= 0 && daysSinceSale < POSSIBLE_WARRANTY_MAX_DAYS;
      const cleanModel = !isAccessoryOrSparePartName(topPosHit.line.name)
        ? topPosHit.line.name.trim()
        : '';
      saleMatch = {
        saleNum: topPosHit.record.saleNum,
        soldAt: topPosHit.record.soldAt,
        soldDateLabel,
        daysSinceSale,
        isPossibleWarranty,
        badgeText: `Покупался у нас ${soldDateLabel}`,
        model: cleanModel,
        customerName: isRealCustomerName(topPosHit.record.customerName)
          ? topPosHit.record.customerName.trim()
          : '',
        customerPhone: topPosHit.record.customerPhone
          ? formatPhoneDisplay(topPosHit.record.customerPhone)
          : '',
      };
    }
  }

  // Поиск на складе CRM (если не был продан, но числится на складе)
  if (!stockModelMatch && options?.stockUnits && options.stockUnits.length > 0) {
    const matchedUnit = options.stockUnits.find(
      (u) =>
        codesMatchStrict(code, u.imei) ||
        codesMatchStrict(code, u.imei2) ||
        codesMatchStrict(code, u.serialNo),
    );
    if (matchedUnit && !isAccessoryOrSparePartName(matchedUnit.model)) {
      stockModelMatch = matchedUnit.model.trim();
    }
  }

  // ── 2. История прошлых ремонтов (`/repairs`) ────────────────────────────────
  let repeatRepairMatch: RepairRepeatRecognitionMatch | null = null;
  const excludeId = options?.excludeRepairId ? String(options.excludeRepairId) : null;

  if (options?.pastRepairs && options.pastRepairs.length > 0) {
    const matchingRepairs = options.pastRepairs
      .filter((r) => {
        if (excludeId && String(r.id) === excludeId) return false;
        return Boolean(r.imei && codesMatchStrict(code, r.imei));
      })
      .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));

    const prev = matchingRepairs[0];
    if (prev) {
      const dateLabel = formatDate(prev.createdAt);
      const parsedProb = parseProblemField(prev.problem);
      const cleanSummary =
        [...parsedProb.selectedChips, parsedProb.customNotes]
          .filter(Boolean)
          .join('; ') ||
        prev.problem.trim() ||
        'Диагностика';
      const shortProblem =
        cleanSummary.length > 64 ? `${cleanSummary.slice(0, 61)}…` : cleanSummary;

      repeatRepairMatch = {
        repairId: prev.id,
        repairNum: prev.num,
        createdAt: prev.createdAt,
        dateLabel,
        problemSummary: shortProblem,
        bannerText: `Повторное обращение (прошлый ремонт: ${dateLabel}, ${shortProblem})`,
        device: prev.device.trim(),
        customerName: isRealCustomerName(prev.customerName) ? prev.customerName.trim() : '',
        customerPhone: prev.customerPhone ? formatPhoneDisplay(prev.customerPhone) : '',
      };
    }
  }

  if (
    !repeatRepairMatch &&
    dossier &&
    codesMatchStrict(code, dossier.normalizedCode) &&
    dossier.repairs.length > 0
  ) {
    const matchingDossierRepairs = dossier.repairs
      .filter((r) => !excludeId || String(r.id) !== excludeId)
      .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));

    const prev = matchingDossierRepairs[0];
    if (prev) {
      const dateLabel = formatDate(prev.createdAt);
      const parsedProb = parseProblemField(prev.problem);
      const cleanSummary =
        [...parsedProb.selectedChips, parsedProb.customNotes]
          .filter(Boolean)
          .join('; ') ||
        prev.problem.trim() ||
        'Диагностика';
      const shortProblem =
        cleanSummary.length > 64 ? `${cleanSummary.slice(0, 61)}…` : cleanSummary;

      repeatRepairMatch = {
        repairId: prev.id,
        repairNum: prev.num,
        createdAt: prev.createdAt,
        dateLabel,
        problemSummary: shortProblem,
        bannerText: `Повторное обращение (прошлый ремонт: ${dateLabel}, ${shortProblem})`,
        device: prev.device.trim(),
        customerName: dossier.sale && isRealCustomerName(dossier.sale.customerName)
          ? dossier.sale.customerName.trim()
          : '',
        customerPhone: dossier.sale?.customerPhone
          ? formatPhoneDisplay(dossier.sale.customerPhone)
          : '',
      };
    }
  }

  // ── 3. База TAC по первым 8 цифрам 15-значного IMEI ─────────────────────────
  let tacMatch: RepairTacRecognitionMatch | null = null;
  if (scan.is15DigitImei && scan.tac) {
    const learnedMap = repairLearnedTacSlot.read();
    const slotHit = learnedMap[scan.tac];
    if (slotHit && !isAccessoryOrSparePartName(slotHit.modelName)) {
      const pureModel = stripStorageAndColorForTacModel(slotHit.modelName);
      const brand = slotHit.brand || inferBrandFromModelName(pureModel);
      const displayModel = formatSuggestedTacProductName({ brand, model: pureModel });
      if (displayModel) {
        tacMatch = {
          tac: scan.tac,
          brand,
          model: pureModel,
          displayModel,
          source: 'learned',
        };
      }
    }

    if (!tacMatch) {
      const rawTacHit = lookupTacModel(scan.imeiDigits);
      if (rawTacHit && !isAccessoryOrSparePartName(rawTacHit.model)) {
        const pureModel = stripStorageAndColorForTacModel(rawTacHit.model);
        const brand = rawTacHit.brand || inferBrandFromModelName(pureModel);
        const displayModel = formatSuggestedTacProductName({ brand, model: pureModel });
        if (displayModel) {
          tacMatch = {
            tac: scan.tac,
            brand,
            model: pureModel,
            displayModel,
            source: rawTacHit.source === 'custom' ? 'learned' : 'builtin',
          };
        }
      }
    }
  }

  const autoFillModel =
    saleMatch?.model || stockModelMatch || tacMatch?.displayModel || '';
  const autoFillBrand =
    tacMatch?.brand || (autoFillModel ? inferBrandFromModelName(autoFillModel) : '');
  const autoFillCustomerName = saleMatch?.customerName || '';
  const autoFillCustomerPhone = saleMatch?.customerPhone || '';

  let recognizedBadgeText: string | null = null;
  if (saleMatch) {
    recognizedBadgeText = saleMatch.isPossibleWarranty
      ? `${saleMatch.badgeText} · Возможна гарантия`
      : saleMatch.badgeText;
  } else if (stockModelMatch) {
    recognizedBadgeText = `Найдено в базе CRM: ${stockModelMatch}`;
  } else if (tacMatch) {
    recognizedBadgeText =
      tacMatch.source === 'learned'
        ? `Модель по обученному TAC ${tacMatch.tac}: ${tacMatch.displayModel}`
        : `Модель определена по TAC ${tacMatch.tac}: ${tacMatch.displayModel}`;
  }

  return {
    scan,
    saleMatch,
    stockModelMatch,
    repeatRepairMatch,
    tacMatch,
    autoFillModel,
    autoFillBrand,
    autoFillCustomerName,
    autoFillCustomerPhone,
    recognizedBadgeText,
  };
}

/**
 * Автоматически обучает слот `crm_learned_tac_map_v1` (`TAC → Модель`) при сохранении ремонта
 * с валидным 15-значным IMEI и указанной моделью (если TAC ранее не был известен во встроенном справочнике).
 */
export function learnRepairTacFromSavedOrder(params: {
  imei: string | null | undefined;
  deviceModel: string | null | undefined;
}): { learned: boolean; tac: string | null; modelName: string } {
  const scan = normalizeRepairScanInput(params.imei);
  const rawModel = String(params.deviceModel ?? '').trim();
  if (!scan.is15DigitImei || scan.luhnValid !== true || !scan.tac || !rawModel) {
    return { learned: false, tac: null, modelName: '' };
  }
  if (isAccessoryOrSparePartName(rawModel)) {
    return { learned: false, tac: scan.tac, modelName: '' };
  }

  const cleanModelName = stripStorageAndColorForTacModel(rawModel);
  if (!cleanModelName || cleanModelName.length < 2) {
    return { learned: false, tac: scan.tac, modelName: '' };
  }

  const existingTacHit = lookupTacModel(scan.imeiDigits);
  if (existingTacHit && existingTacHit.source === 'builtin') {
    return { learned: false, tac: scan.tac, modelName: cleanModelName };
  }

  const tac = extractTacFromImei(scan.imeiDigits);
  if (!tac) {
    return { learned: false, tac: null, modelName: '' };
  }

  const brand = inferBrandFromModelName(cleanModelName);
  const currentMap = repairLearnedTacSlot.read();
  const prevEntry = currentMap[tac];

  const nextMap: LearnedRepairTacMap = {
    ...currentMap,
    [tac]: {
      tac,
      modelId: prevEntry?.modelId ?? '',
      modelName: cleanModelName,
      categoryId: prevEntry?.categoryId ?? '',
      brand,
      storage: prevEntry?.storage,
      color: prevEntry?.color,
      lastRetailPrice: prevEntry?.lastRetailPrice,
      lastPurchasePrice: prevEntry?.lastPurchasePrice,
      updatedAt: new Date().toISOString(),
    },
  };

  repairLearnedTacSlot.write(nextMap);
  rememberCustomTacModel(scan.imeiDigits, {
    modelName: cleanModelName,
    brand,
  });

  return { learned: true, tac, modelName: cleanModelName };
}
