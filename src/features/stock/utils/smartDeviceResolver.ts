import { z } from 'zod';
import type { CategoryRecord, StockListResponse, StockRow } from '../../../api/types';
import { cleanHardwareScan } from '../../../core/scanner/cleanHardwareScan';
import { createStorageSlot } from '../../../core/storage/createStorageSlot';
import {
  extractSimTypeFromText,
  inferSimTypeFromMpnOrModel,
  learnDeviceFromReceipt,
  learnedEanStorageSlot,
  learnedTacStorageSlot,
  loadLearnedEanMap,
  loadLearnedTacMap,
  lookupDeviceByCode,
  type CatalogProduct,
  type DeviceSimType,
  type LearnedEanMap,
  type LearnedTacMap,
} from '../../../services/stock/deviceRecognitionDb';
import {
  areColorsEquivalent,
  extractColorFromText,
  extractStorageFromText,
  findMatchingSerializedDeviceProducts,
  formatSuggestedTacProductName,
  getOfficialModelSpecs,
  inferBrandFromModelName,
  inferReceivingPresetFromName,
  isAccessoryOrSparePartName,
  lookupTacModel,
  resolveBestCategoryForDevice,
} from '../../../services/stock/tacDatabase';
import { classifyScannedCode } from '../../../utils/barcodeClassifier';
import { cleanImeiDigits } from '../../../utils/format';
import {
  normalizeTrackingCode,
  type ReceivingTrackingType,
} from '../../../validators/receiving.schema';

export type { DeviceSimType, LearnedEanMap, LearnedTacMap };
export {
  extractSimTypeFromText,
  inferSimTypeFromMpnOrModel,
  learnedEanStorageSlot,
  learnedTacStorageSlot,
};

export const RECEIVE_AUTO_ADD_STORAGE_KEY = 'crm_receive_auto_add_v1';

export const receiveAutoAddSlot = createStorageSlot<boolean>({
  key: RECEIVE_AUTO_ADD_STORAGE_KEY,
  schema: z.boolean(),
  fallback: false,
  version: 1,
});

export const SIM_TYPE_SELECT_OPTIONS: ReadonlyArray<{ value: DeviceSimType; label: string }> = [
  { value: 'SIM + eSIM', label: 'SIM + eSIM' },
  { value: 'eSIM', label: 'eSIM' },
  { value: 'Dual SIM', label: 'Dual SIM' },
];

export type SmartRecognitionSource =
  | 'stock_history'
  | 'learned_ean'
  | 'catalog_barcode'
  | 'builtin_mpn'
  | 'learned_tac'
  | 'builtin_tac'
  | 'unmatched';

export type SmartRecognitionBadgeLabel =
  | 'Распознано по истории CRM'
  | 'Распознано по MPN'
  | 'Распознано по EAN'
  | 'Распознано по IMEI/TAC'
  | 'Новое устройство';

export interface SmartDeviceResolverContext {
  categories: ReadonlyArray<CategoryRecord>;
  models?: ReadonlyArray<StockListResponse['products'][number]>;
  stockHistory?: ReadonlyArray<StockRow>;
  learnedTacMap?: LearnedTacMap;
  learnedEanMap?: LearnedEanMap;
  condition?: 'new' | 'used';
}

export interface ResolvedDeviceScanResult {
  rawCode: string;
  cleanedCode: string;
  codeType: 'imei' | 'mpn' | 'ean' | 'serial' | 'unknown';
  luhnValid: boolean;
  tac: string | null;
  recognized: boolean;
  source: SmartRecognitionSource;
  statusBadgeLabel: SmartRecognitionBadgeLabel;
  alreadyInStock: boolean;
  brand: string;
  modelId: string | null;
  modelName: string;
  /** Строго null, если устройство не распознано или подходящая категория отсутствует */
  categoryId: string | null;
  trackingType: ReceivingTrackingType;
  conditionHint?: 'new' | 'used';
  batteryHint?: number | null;
  storage: string;
  color: string;
  simType: DeviceSimType | '';
  purchasePrice: number | null;
  retailPrice: number | null;
  matchedModel: CatalogProduct | null;
  boxEan?: string;
  boxMpn?: string;
}

/**
 * Динамический подбор `categoryId` по названию и бренду распознанного устройства:
 * 1) Точное совпадение модельной категории («iPhone 15 Pro» -> «iPhone 15 Pro»), со строгой блокировкой соседних моделей («iPhone 16 Pro Max»);
 * 2) Общая семейная/брендовая категория без конфликтующих номеров поколений («iPhone», «Смартфоны Apple», «AirPods», «Dyson»);
 * 3) Если устройство пустое или не распознано — строго `null` (никаких `categories[0]`).
 */
export function matchDynamicCategoryForDevice(params: {
  brand?: string | null;
  modelName?: string | null;
  preferredCategoryId?: string | null;
  condition?: 'new' | 'used';
  categories: ReadonlyArray<CategoryRecord>;
}): string | null {
  const { brand, modelName, preferredCategoryId, condition = 'new', categories } = params;
  if (categories.length === 0) return null;

  const validCategoryIds = new Set(categories.map((c) => String(c.id)));
  if (preferredCategoryId && validCategoryIds.has(String(preferredCategoryId))) {
    return String(preferredCategoryId);
  }

  const cleanModel = String(modelName ?? '').trim();
  const cleanBrand = String(brand ?? '').trim();
  if (!cleanModel && !cleanBrand) {
    return null;
  }

  const matched = resolveBestCategoryForDevice({
    brand: cleanBrand,
    modelName: cleanModel,
    condition,
    categories,
  });

  return matched && validCategoryIds.has(String(matched)) ? String(matched) : null;
}

function findBestModelVariantInCatalog(params: {
  brand: string;
  modelName: string;
  storage: string;
  color: string;
  simType: string;
  preferredModelId?: string | null;
  models: ReadonlyArray<CatalogProduct>;
  categories: ReadonlyArray<CategoryRecord>;
}): CatalogProduct | null {
  const { brand, modelName, storage, color, simType, preferredModelId, models, categories } = params;
  if (models.length === 0 || !modelName.trim()) return null;

  if (preferredModelId) {
    const byId = models.find((m) => String(m.id) === String(preferredModelId));
    if (byId) {
      const cardMem = extractStorageFromText(byId.memory) || extractStorageFromText(byId.name);
      if (!storage || !cardMem || cardMem === storage) {
        return byId;
      }
    }
  }

  if (isAccessoryOrSparePartName(modelName)) {
    const lowerTarget = modelName.trim().toLowerCase();
    return models.find((m) => m.name.trim().toLowerCase() === lowerTarget) ?? null;
  }

  const candidates = findMatchingSerializedDeviceProducts(
    {
      tac: '00000000',
      brand,
      model: modelName,
      source: 'builtin',
      storage: storage || undefined,
      color: color || undefined,
    },
    models,
    categories,
  );

  if (candidates.length === 0) return null;

  const filtered = candidates.filter((cand) => {
    const candStorage = extractStorageFromText(cand.memory) || extractStorageFromText(cand.name);
    if (storage) {
      if (!candStorage || candStorage !== storage) return false;
    }
    if (color) {
      const candColor = cand.color || extractColorFromText(cand.name);
      const nameHasColor = cand.name.toLowerCase().includes(color.toLowerCase());
      if (!nameHasColor && (!candColor || !areColorsEquivalent(candColor, color))) {
        return false;
      }
    }
    return true;
  });

  if (filtered.length === 0) return null;

  if (simType && filtered.length > 1) {
    const withExactSim = filtered.find((cand) => extractSimTypeFromText(cand.name) === simType);
    if (withExactSim) return withExactSim;
  }

  if (filtered.length === 1 || (storage && color)) {
    return filtered[0];
  }

  return null;
}

/**
 * Умный резолвер приёмки устройства по отсканированному штрихкоду / IMEI / S/N / Part Number:
 * 1) Очищает скан через `cleanHardwareScan` (`S` / `1P` префиксы, `ЙЦУКЕН → QWERTY`, проверка Луна для 15-значного IMEI).
 * 2) Приоритет 1: Точное совпадение `IMEI / S/N` в истории склада/продаж CRM (`stockHistory`).
 * 3) Приоритет 2: Точное совпадение `EAN / MPN` (Part Number) с автоопределением памяти, цвета и типа SIM по региональному суффиксу (`LL/A` -> `eSIM`, `CH/A` / `ZA/A` -> `Dual SIM`, остальные -> `SIM + eSIM`).
 * 4) Приоритет 3: Совпадение `TAC` (первые 8 цифр IMEI) в самообучаемом словаре `crm_learned_tac_map_v1` и встроенной базе GSMA TAC.
 */
export function resolveDeviceFromScan(
  rawInput: string,
  context: SmartDeviceResolverContext,
): ResolvedDeviceScanResult {
  const {
    categories,
    models = [],
    stockHistory = [],
    learnedTacMap,
    learnedEanMap,
    condition = 'new',
  } = context;

  const hardwareCleaned = cleanHardwareScan(rawInput);
  const classified = classifyScannedCode(hardwareCleaned);

  const cleanedCode = classified.value || hardwareCleaned;
  const codeType = classified.type;
  const luhnValid = codeType === 'imei' ? Boolean(classified.luhnValid) : true;
  const tac = codeType === 'imei' && cleanedCode.length === 15 ? cleanedCode.slice(0, 8) : null;

  const emptyUnmatched = (
    partial?: Partial<Pick<ResolvedDeviceScanResult, 'simType' | 'trackingType' | 'boxEan' | 'boxMpn'>>,
  ): ResolvedDeviceScanResult => ({
    rawCode: rawInput,
    cleanedCode,
    codeType,
    luhnValid,
    tac,
    recognized: false,
    source: 'unmatched',
    statusBadgeLabel: 'Новое устройство',
    alreadyInStock: false,
    brand: '',
    modelId: null,
    modelName: '',
    categoryId: null,
    trackingType:
      partial?.trackingType ??
      (codeType === 'serial' ? 'serial' : 'imei'),
    storage: '',
    color: '',
    simType: partial?.simType ?? '',
    purchasePrice: null,
    retailPrice: null,
    matchedModel: null,
    boxEan: partial?.boxEan,
    boxMpn: partial?.boxMpn,
  });

  if (!cleanedCode || codeType === 'unknown') {
    // Проверяем прямое совпадение с нестандартным штрихкодом аксессуара в каталоге
    const fallbackBarcodeHit =
      cleanedCode.length >= 4
        ? models.find(
            (m) => m.barcode && m.barcode.trim().toUpperCase() === cleanedCode.toUpperCase(),
          )
        : undefined;
    if (!fallbackBarcodeHit) {
      return emptyUnmatched();
    }
    const catId = matchDynamicCategoryForDevice({
      brand: fallbackBarcodeHit.brand,
      modelName: fallbackBarcodeHit.name,
      preferredCategoryId: fallbackBarcodeHit.categoryId,
      condition,
      categories,
    });
    return {
      rawCode: rawInput,
      cleanedCode,
      codeType: 'ean',
      luhnValid: true,
      tac: null,
      recognized: true,
      source: 'catalog_barcode',
      statusBadgeLabel: 'Распознано по EAN',
      alreadyInStock: false,
      brand: fallbackBarcodeHit.brand || inferBrandFromModelName(fallbackBarcodeHit.name),
      modelId: String(fallbackBarcodeHit.id),
      modelName: fallbackBarcodeHit.name,
      categoryId: catId,
      trackingType: fallbackBarcodeHit.trackSerial === false ? 'quantity' : 'serial',
      storage: extractStorageFromText(fallbackBarcodeHit.memory) || extractStorageFromText(fallbackBarcodeHit.name) || '',
      color: fallbackBarcodeHit.color || extractColorFromText(fallbackBarcodeHit.name) || '',
      simType: extractSimTypeFromText(fallbackBarcodeHit.name),
      purchasePrice: fallbackBarcodeHit.cost != null && fallbackBarcodeHit.cost > 0 ? fallbackBarcodeHit.cost : null,
      retailPrice: fallbackBarcodeHit.price > 0 ? fallbackBarcodeHit.price : null,
      matchedModel: fallbackBarcodeHit,
      boxEan: cleanedCode,
    };
  }

  // ═══ ПРИОРИТЕТ 1: Точное совпадение IMEI / S/N в истории склада и продаж CRM ═══
  if (codeType === 'imei' || codeType === 'serial') {
    const historyHit = stockHistory.find((row) => {
      if (codeType === 'imei') {
        if (isAccessoryOrSparePartName(row.model)) return false;
        return (
          cleanImeiDigits(row.imei) === cleanedCode ||
          cleanImeiDigits(row.imei2) === cleanedCode
        );
      }
      return Boolean(row.serialNo && normalizeTrackingCode(row.serialNo) === normalizeTrackingCode(cleanedCode));
    });

    if (historyHit) {
      const alreadyInStock = historyHit.status !== 'sold' && historyHit.qty > 0;
      const brand = historyHit.brand || inferBrandFromModelName(historyHit.model);
      const storage =
        extractStorageFromText(historyHit.memory) ||
        extractStorageFromText(historyHit.model) ||
        '';
      const color =
        historyHit.color?.trim() ||
        extractColorFromText(historyHit.model) ||
        '';
      const simType =
        extractSimTypeFromText(historyHit.model) ||
        extractSimTypeFromText(historyHit.note) ||
        extractSimTypeFromText(historyHit.sku) ||
        inferSimTypeFromMpnOrModel({
          mpnOrCode: historyHit.sku,
          modelName: historyHit.model,
          brand,
        });

      const matchedModel =
        (historyHit.productId
          ? models.find((m) => String(m.id) === String(historyHit.productId)) ?? null
          : null) ||
        findBestModelVariantInCatalog({
          brand,
          modelName: historyHit.model,
          storage,
          color,
          simType,
          models,
          categories,
        });

      const effectiveCondition: 'new' | 'used' = alreadyInStock
        ? historyHit.conditionKind
        : 'used';

      const categoryId = matchDynamicCategoryForDevice({
        brand,
        modelName: matchedModel?.name || historyHit.model,
        preferredCategoryId: historyHit.categoryId || matchedModel?.categoryId,
        condition: effectiveCondition,
        categories,
      });

      return {
        rawCode: rawInput,
        cleanedCode,
        codeType,
        luhnValid,
        tac,
        recognized: true,
        source: 'stock_history',
        statusBadgeLabel: 'Распознано по истории CRM',
        alreadyInStock,
        brand,
        modelId: matchedModel ? String(matchedModel.id) : null,
        modelName: matchedModel?.name || historyHit.model,
        categoryId,
        trackingType: codeType === 'imei' ? 'imei' : 'serial',
        conditionHint: effectiveCondition,
        batteryHint:
          historyHit.batteryHealth ?? (effectiveCondition === 'used' ? 90 : null),
        storage,
        color,
        simType,
        purchasePrice:
          historyHit.cost != null && historyHit.cost > 0
            ? historyHit.cost
            : matchedModel?.cost != null && matchedModel.cost > 0
              ? matchedModel.cost
              : null,
        retailPrice:
          historyHit.price > 0
            ? historyHit.price
            : matchedModel && matchedModel.price > 0
              ? matchedModel.price
              : null,
        matchedModel,
      };
    }
  }

  // ═══ ПРИОРИТЕТ 2: Точное совпадение EAN / MPN (Part Number коробки) ═══
  if (codeType === 'ean' || codeType === 'mpn') {
    const activeLearnedEan = learnedEanMap ?? loadLearnedEanMap();
    const customLearnedHit = activeLearnedEan[cleanedCode];

    if (customLearnedHit) {
      const brand = customLearnedHit.brand || inferBrandFromModelName(customLearnedHit.modelName);
      const simType =
        (extractSimTypeFromText(customLearnedHit.simType) ||
          inferSimTypeFromMpnOrModel({
            mpnOrCode: codeType === 'mpn' ? cleanedCode : undefined,
            modelName: customLearnedHit.modelName,
            brand,
          })) as DeviceSimType | '';

      const matchedModel = findBestModelVariantInCatalog({
        brand,
        modelName: customLearnedHit.modelName,
        storage: customLearnedHit.storage,
        color: customLearnedHit.color,
        simType,
        preferredModelId: customLearnedHit.modelId || null,
        models,
        categories,
      });

      const resolvedModelName = matchedModel?.name || customLearnedHit.modelName;
      const categoryId = matchDynamicCategoryForDevice({
        brand,
        modelName: resolvedModelName,
        preferredCategoryId: customLearnedHit.categoryId || matchedModel?.categoryId,
        condition,
        categories,
      });

      const inferredPreset = inferReceivingPresetFromName(resolvedModelName, categories);
      const isNonSerial =
        (matchedModel && (!matchedModel.trackSerial || isAccessoryOrSparePartName(matchedModel.name))) ||
        isAccessoryOrSparePartName(resolvedModelName);
      const trackingType: ReceivingTrackingType = isNonSerial
        ? 'quantity'
        : inferredPreset?.trackingType === 'serial'
          ? 'serial'
          : 'imei';

      return {
        rawCode: rawInput,
        cleanedCode,
        codeType,
        luhnValid: true,
        tac: null,
        recognized: true,
        source: 'learned_ean',
        statusBadgeLabel: codeType === 'mpn' ? 'Распознано по MPN' : 'Распознано по EAN',
        alreadyInStock: false,
        brand,
        modelId: matchedModel ? String(matchedModel.id) : customLearnedHit.modelId || null,
        modelName: resolvedModelName,
        categoryId,
        trackingType,
        storage:
          customLearnedHit.storage ||
          extractStorageFromText(resolvedModelName) ||
          '',
        color:
          customLearnedHit.color ||
          extractColorFromText(resolvedModelName) ||
          '',
        simType: isNonSerial ? '' : simType,
        purchasePrice:
          customLearnedHit.lastPurchasePrice != null && customLearnedHit.lastPurchasePrice > 0
            ? customLearnedHit.lastPurchasePrice
            : matchedModel?.cost != null && matchedModel.cost > 0
              ? matchedModel.cost
              : null,
        retailPrice:
          customLearnedHit.lastRetailPrice != null && customLearnedHit.lastRetailPrice > 0
            ? customLearnedHit.lastRetailPrice
            : matchedModel && matchedModel.price > 0
              ? matchedModel.price
              : null,
        matchedModel,
        boxEan: codeType === 'ean' ? cleanedCode : undefined,
        boxMpn: codeType === 'mpn' ? cleanedCode : undefined,
      };
    }

    const dbMatch = lookupDeviceByCode(classified, models, categories);
    if (dbMatch) {
      const nonSerial =
        (dbMatch.matchedProduct &&
          (!dbMatch.matchedProduct.trackSerial ||
            isAccessoryOrSparePartName(dbMatch.matchedProduct.name))) ||
        isAccessoryOrSparePartName(dbMatch.modelName);

      const inferredPreset = inferReceivingPresetFromName(dbMatch.modelName, categories);
      const trackingType: ReceivingTrackingType = nonSerial
        ? 'quantity'
        : inferredPreset?.trackingType === 'serial'
          ? 'serial'
          : 'imei';

      const simType = nonSerial
        ? ''
        : (extractSimTypeFromText(dbMatch.simType) ||
            inferSimTypeFromMpnOrModel({
              mpnOrCode: codeType === 'mpn' ? cleanedCode : undefined,
              modelName: dbMatch.modelName,
              brand: dbMatch.brand,
            }));

      const variantModel =
        dbMatch.matchedProduct ??
        findBestModelVariantInCatalog({
          brand: dbMatch.brand,
          modelName: dbMatch.modelName,
          storage: dbMatch.storage,
          color: dbMatch.color,
          simType,
          models,
          categories,
        });

      const resolvedCategoryId = matchDynamicCategoryForDevice({
        brand: dbMatch.brand,
        modelName: variantModel?.name || dbMatch.modelName,
        preferredCategoryId: variantModel?.categoryId || dbMatch.categoryId,
        condition,
        categories,
      });

      return {
        rawCode: rawInput,
        cleanedCode,
        codeType,
        luhnValid: true,
        tac: null,
        recognized: true,
        source:
          dbMatch.source === 'catalog_barcode'
            ? 'catalog_barcode'
            : dbMatch.source === 'learned_ean'
              ? 'learned_ean'
              : 'builtin_mpn',
        statusBadgeLabel: codeType === 'mpn' ? 'Распознано по MPN' : 'Распознано по EAN',
        alreadyInStock: false,
        brand: dbMatch.brand,
        modelId: variantModel ? String(variantModel.id) : dbMatch.modelId,
        modelName: variantModel?.name || dbMatch.modelName,
        categoryId: resolvedCategoryId,
        trackingType,
        storage: dbMatch.storage || '',
        color: dbMatch.color || '',
        simType,
        purchasePrice:
          dbMatch.purchasePrice ??
          (variantModel?.cost != null && variantModel.cost > 0 ? variantModel.cost : null),
        retailPrice:
          dbMatch.retailPrice ??
          (variantModel && variantModel.price > 0 ? variantModel.price : null),
        matchedModel: variantModel,
        boxEan: codeType === 'ean' ? cleanedCode : undefined,
        boxMpn: codeType === 'mpn' ? cleanedCode : undefined,
      };
    }

    // Даже для ещё не известного MPN Apple определяем SIM по региональному суффиксу (LL/A -> eSIM, CH/A / ZA/A -> Dual SIM)
    const regionalSimHint: DeviceSimType | '' =
      codeType === 'mpn'
        ? /(?:LL\/A|[A-Z0-9]{5}LL)$/i.test(cleanedCode)
          ? 'eSIM'
          : /(?:(?:CH|ZA)\/A|[A-Z0-9]{5}(?:CH|ZA))$/i.test(cleanedCode)
            ? 'Dual SIM'
            : /^[A-Z0-9]{5}[A-Z]{1,2}\/A$/i.test(cleanedCode)
              ? 'SIM + eSIM'
              : ''
        : '';

    return emptyUnmatched({
      simType: regionalSimHint,
      boxEan: codeType === 'ean' ? cleanedCode : undefined,
      boxMpn: codeType === 'mpn' ? cleanedCode : undefined,
    });
  }

  // ═══ ПРИОРИТЕТ 3: 15-значный IMEI -> Самообучаемый словарь TAC + Встроенная база TAC ═══
  if (codeType === 'imei' && tac) {
    const activeLearnedTac = learnedTacMap ?? loadLearnedTacMap();
    const learnedTacHit = activeLearnedTac[tac];

    if (learnedTacHit && !isAccessoryOrSparePartName(learnedTacHit.modelName)) {
      const brand = learnedTacHit.brand || inferBrandFromModelName(learnedTacHit.modelName);
      const storage =
        extractStorageFromText(learnedTacHit.storage) ||
        extractStorageFromText(learnedTacHit.modelName) ||
        '';
      const color =
        learnedTacHit.color?.trim() ||
        extractColorFromText(learnedTacHit.modelName) ||
        '';
      const simType =
        extractSimTypeFromText(learnedTacHit.simType) ||
        inferSimTypeFromMpnOrModel({
          modelName: learnedTacHit.modelName,
          brand,
        });

      const matchedModel = findBestModelVariantInCatalog({
        brand,
        modelName: learnedTacHit.modelName,
        storage,
        color,
        simType,
        preferredModelId: learnedTacHit.modelId || null,
        models,
        categories,
      });

      const resolvedModelName = matchedModel?.name || learnedTacHit.modelName;
      const categoryId = matchDynamicCategoryForDevice({
        brand,
        modelName: resolvedModelName,
        preferredCategoryId: learnedTacHit.categoryId || matchedModel?.categoryId,
        condition,
        categories,
      });

      return {
        rawCode: rawInput,
        cleanedCode,
        codeType: 'imei',
        luhnValid,
        tac,
        recognized: true,
        source: 'learned_tac',
        statusBadgeLabel: 'Распознано по IMEI/TAC',
        alreadyInStock: false,
        brand,
        modelId: matchedModel ? String(matchedModel.id) : learnedTacHit.modelId || null,
        modelName: resolvedModelName,
        categoryId,
        trackingType: 'imei',
        storage:
          storage ||
          (matchedModel
            ? extractStorageFromText(matchedModel.memory) || extractStorageFromText(matchedModel.name) || ''
            : ''),
        color:
          color ||
          (matchedModel
            ? matchedModel.color?.trim() || extractColorFromText(matchedModel.name) || ''
            : ''),
        simType,
        purchasePrice:
          learnedTacHit.lastPurchasePrice != null && learnedTacHit.lastPurchasePrice > 0
            ? learnedTacHit.lastPurchasePrice
            : matchedModel?.cost != null && matchedModel.cost > 0
              ? matchedModel.cost
              : null,
        retailPrice:
          learnedTacHit.lastRetailPrice != null && learnedTacHit.lastRetailPrice > 0
            ? learnedTacHit.lastRetailPrice
            : matchedModel && matchedModel.price > 0
              ? matchedModel.price
              : null,
        matchedModel,
      };
    }

    const tacHit = lookupTacModel(cleanedCode);
    if (tacHit && !isAccessoryOrSparePartName(tacHit.model)) {
      const officialSpecs = getOfficialModelSpecs(tacHit.model);
      const hasMultipleFactoryVariants =
        Boolean(officialSpecs) &&
        ((officialSpecs?.memories.length ?? 0) > 1 || (officialSpecs?.colors.length ?? 0) > 1);

      const cleanBaseModelName = hasMultipleFactoryVariants
        ? formatSuggestedTacProductName({
            brand: tacHit.brand,
            model: tacHit.model
              .replace(/(?<![a-zа-яё0-9])(?:64|128|256|512|1024)\s*(?:gb|гб)(?![a-zа-яё0-9])/giu, '')
              .replace(/(?<![a-zа-яё0-9])[12]\s*(?:tb|тб)(?![a-zа-яё0-9])/giu, '')
              .replace(/\s+/g, ' ')
              .trim(),
          })
        : formatSuggestedTacProductName(tacHit);

      const simType = inferSimTypeFromMpnOrModel({
        modelName: cleanBaseModelName,
        brand: tacHit.brand,
      });

      const deviceMatches = findMatchingSerializedDeviceProducts(tacHit, models, categories);
      const genericDeviceCard =
        deviceMatches.find(
          (p) =>
            !extractStorageFromText(p.name) &&
            !extractStorageFromText(p.memory) &&
            !extractColorFromText(p.name) &&
            !String(p.color ?? '').trim(),
        ) ?? null;

      const uniqueSingleVariantCard =
        !hasMultipleFactoryVariants && deviceMatches.length === 1 ? deviceMatches[0] : null;
      const chosenCard = genericDeviceCard ?? uniqueSingleVariantCard;

      const resolvedCategoryId = matchDynamicCategoryForDevice({
        brand: tacHit.brand,
        modelName: chosenCard?.name || cleanBaseModelName,
        preferredCategoryId: tacHit.customCategoryId || chosenCard?.categoryId,
        condition,
        categories,
      });

      const resolvedStorage = chosenCard
        ? genericDeviceCard
          ? ''
          : extractStorageFromText(chosenCard.memory) || extractStorageFromText(chosenCard.name) || ''
        : hasMultipleFactoryVariants
          ? ''
          : extractStorageFromText(tacHit.storage) || '';

      const resolvedColor = chosenCard
        ? genericDeviceCard
          ? ''
          : chosenCard.color?.trim() || extractColorFromText(chosenCard.name) || ''
        : hasMultipleFactoryVariants
          ? ''
          : tacHit.color?.trim() || '';

      return {
        rawCode: rawInput,
        cleanedCode,
        codeType: 'imei',
        luhnValid,
        tac,
        recognized: true,
        source: tacHit.source === 'custom' ? 'learned_tac' : 'builtin_tac',
        statusBadgeLabel: 'Распознано по IMEI/TAC',
        alreadyInStock: false,
        brand: tacHit.brand,
        modelId: chosenCard ? String(chosenCard.id) : null,
        modelName: chosenCard ? chosenCard.name : cleanBaseModelName,
        categoryId: resolvedCategoryId,
        trackingType: 'imei',
        storage: resolvedStorage,
        color: resolvedColor,
        simType,
        purchasePrice:
          chosenCard?.cost != null && chosenCard.cost > 0
            ? chosenCard.cost
            : !hasMultipleFactoryVariants && tacHit.lastPurchasePrice && tacHit.lastPurchasePrice > 0
              ? tacHit.lastPurchasePrice
              : null,
        retailPrice:
          chosenCard && chosenCard.price > 0
            ? chosenCard.price
            : !hasMultipleFactoryVariants && tacHit.lastRetailPrice && tacHit.lastRetailPrice > 0
              ? tacHit.lastRetailPrice
              : null,
        matchedModel: chosenCard,
      };
    }
  }

  return emptyUnmatched();
}

export function persistSmartLearnedDevice(params: {
  ean?: string | null;
  mpn?: string | null;
  imei?: string | null;
  modelId?: string | null;
  modelName: string;
  categoryId?: string | null;
  brand?: string | null;
  storage?: string | null;
  color?: string | null;
  simType?: string | null;
  retailPrice?: number | null;
  purchasePrice?: number | null;
}): void {
  learnDeviceFromReceipt(params);
}

export type AutoAddMissingFieldKey =
  | 'code'
  | 'category'
  | 'model'
  | 'retailPrice'
  | 'fmiChecklist'
  | 'externalImeiLock';

export interface AutoAddReadinessCheck {
  ready: boolean;
  missingKeys: AutoAddMissingFieldKey[];
  missingLabels: string[];
  firstMissingKey: AutoAddMissingFieldKey | null;
}

/**
 * Проверяет, достаточно ли данных после сканирования для мгновенного автодобавления позиции
 * в список приёмки без ручного нажатия кнопки.
 */
export function evaluateAutoAddReadiness(params: {
  trackingType: ReceivingTrackingType;
  serialOrImei: string;
  luhnValid: boolean;
  isDuplicate: boolean;
  categoryId: string | null | undefined;
  validCategoryIds: ReadonlySet<string>;
  modelName: string | null | undefined;
  retailPrice: number | string | null | undefined;
  condition: 'new' | 'used';
  hasUnconfirmedFmiWarning?: boolean;
  externalImeiFmiStatus?: 'ON' | 'OFF' | 'UNKNOWN' | null;
  externalImeiSimLock?: 'UNLOCKED' | 'LOCKED' | 'UNKNOWN' | null;
  externalImeiPending?: boolean;
}): AutoAddReadinessCheck {
  const missingKeys: AutoAddMissingFieldKey[] = [];
  const missingLabels: string[] = [];

  const cleanCode = String(params.serialOrImei ?? '').trim();
  if (params.trackingType === 'imei') {
    const digits = cleanImeiDigits(cleanCode);
    if (digits.length !== 15 || !params.luhnValid || params.isDuplicate) {
      missingKeys.push('code');
      missingLabels.push('IMEI (15 цифр)');
    }
  } else if (params.trackingType === 'serial') {
    const norm = normalizeTrackingCode(cleanCode);
    if (norm.length < 6 || params.isDuplicate) {
      missingKeys.push('code');
      missingLabels.push('Серийный номер (S/N)');
    }
  }

  const catStr = String(params.categoryId ?? '').trim();
  if (!catStr || (params.validCategoryIds.size > 0 && !params.validCategoryIds.has(catStr))) {
    missingKeys.push('category');
    missingLabels.push('Категория');
  }

  const modelStr = String(params.modelName ?? '').trim();
  if (modelStr.length < 2) {
    missingKeys.push('model');
    missingLabels.push('Модель');
  }

  const retailNum =
    typeof params.retailPrice === 'number'
      ? params.retailPrice
      : Number(String(params.retailPrice ?? '').replace(/\s+/g, '').replace(',', '.')) || 0;
  if (retailNum <= 0) {
    missingKeys.push('retailPrice');
    missingLabels.push('Розничная цена');
  }

  if (
    params.trackingType !== 'quantity' &&
    params.condition === 'used' &&
    params.hasUnconfirmedFmiWarning
  ) {
    missingKeys.push('fmiChecklist');
    missingLabels.push('Чек-лист Б/У (FMI Off)');
  }

  if (params.externalImeiPending) {
    missingKeys.push('externalImeiLock');
    missingLabels.push('Ожидание проверки IMEI-API (FMI / SIM-Lock)');
  } else if (params.externalImeiFmiStatus === 'ON' || params.externalImeiSimLock === 'LOCKED') {
    missingKeys.push('externalImeiLock');
    const lockReasons: string[] = [];
    if (params.externalImeiFmiStatus === 'ON') {
      lockReasons.push('включён Найти iPhone (FMI ON)');
    }
    if (params.externalImeiSimLock === 'LOCKED') {
      lockReasons.push('SIM-Lock оператора');
    }
    missingLabels.push(`Блокировка IMEI-API: ${lockReasons.join(', ')}`);
  }

  return {
    ready: missingKeys.length === 0,
    missingKeys,
    missingLabels,
    firstMissingKey: missingKeys[0] ?? null,
  };
}
