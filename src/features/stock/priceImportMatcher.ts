import Fuse from 'fuse.js';
import type { StockRow } from '../../api/types';
import { areProductBarcodesEquivalent, canonicalizeEanOrUpc } from '../../utils/barcodeClassifier';
import { parsePriceNumber, type DetectedPriceColumns } from './priceImportParser';
import {
  areColorsEquivalent,
  extractColorFromText,
  extractStorageFromText,
  isAccessoryOrSparePartName,
  stripRecognizedColorsFromText,
} from './tacDatabase';

export type PriceImportMode = 'retail_from_file' | 'cost_plus_markup' | 'cost_only';
export type MarkupType = 'percent' | 'fixed';
export type SmartRoundingMode = 'none' | 'round_100' | 'round_90' | 'round_990';

export interface PriceImportRules {
  mode: PriceImportMode;
  preferDiscountPrice: boolean;
  markupType: MarkupType;
  markupValue: number;
  rounding: SmartRoundingMode;
}

export interface CrmProductAggregate {
  productId: string;
  model: string;
  sku: string;
  barcode?: string;
  memory?: string;
  color?: string;
  conditionKind?: 'new' | 'used';
  categoryName: string;
  currentRetailPrice: number;
  currentPurchasePrice: number | null;
  unitIds: string[];
  rowsCount: number;
}

export interface MatchedPriceImportRow {
  rowIndex: number;
  matchType: 'sku' | 'fuzzy';
  matchScore: number;
  product: CrmProductAggregate;
  sourceSku: string;
  sourceModel: string;
  oldPurchasePrice: number | null;
  newPurchasePrice: number | null;
  purchaseDelta: number | null;
  oldRetailPrice: number;
  newRetailPrice: number;
  retailDelta: number;
  usedDiscountPrice: boolean;
  hasChanged: boolean;
  selected: boolean;
}

export interface UnmatchedPriceImportRow {
  rowIndex: number;
  sourceSku: string;
  sourceModel: string;
  parsedPurchasePrice: number | null;
  parsedRetailPrice: number | null;
  reason: string;
}

export interface PriceImportMatchResult {
  matched: MatchedPriceImportRow[];
  unmatched: UnmatchedPriceImportRow[];
  changedCount: number;
}

const DEVICE_TIER_MODIFIERS = [
  'pro',
  'max',
  'plus',
  'ultra',
  'mini',
  'air',
  'fe',
  'se',
  'lite',
  'fold',
  'flip',
  'edge',
  'slim',
] as const;

const USED_MARKER_RE = /(?:^|[\s(/\-.,])(?:б\/у|бу|used|pre[-\s]?owned|витрин)/i;

export function applySmartPriceRounding(price: number, mode: SmartRoundingMode): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (mode === 'none') return Math.round(price);
  if (mode === 'round_100') {
    return Math.max(100, Math.round(price / 100) * 100);
  }
  if (mode === 'round_90') {
    // Например: 84 950 -> 84 990
    const base = Math.round(price / 100) * 100;
    return Math.max(90, base - 10);
  }
  if (mode === 'round_990') {
    // Например: 85 120 -> 84 990
    const base = Math.round(price / 1000) * 1000;
    return Math.max(990, base - 10);
  }
  return Math.round(price);
}

function normalizeSku(raw: string): string {
  return raw.toLowerCase().replace(/[\s\-_]+/g, '').trim();
}

function normalizeModelName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripSpecAndColorNoise(raw: string, extractedColor: string): string {
  let text = stripRecognizedColorsFromText(raw);
  if (extractedColor) {
    const normColor = normalizeModelName(extractedColor);
    if (normColor) {
      text = text.replace(new RegExp(escapeRegExp(normColor), 'giu'), ' ');
    }
  }

  text = normalizeModelName(text)
    .replace(/\+/g, ' plus ')
    .replace(/(?<![a-zа-яё0-9])(?:смартфон|телефон|мобильный|оригинал|новый|new|apple|samsung)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/(?<![a-zа-яё0-9])(?:dual\s*sim|nano[\s-]*sim|2\s*esim|esim|sim\s*\+\s*esim|global|ростест|eac|рст)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/(?<![a-zа-яё0-9])(?:\d{1,2}\s*\/\s*)?(?:32|64|128|256|512|1024)\s*(?:gb|гб)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/(?<![a-zа-яё0-9])[12]\s*(?:tb|тб)(?![a-zа-яё0-9])/giu, ' ')
    .replace(/(?<![a-zа-яё0-9])(?:64|128|256|512|1024|2048)(?![a-zа-яё0-9])/giu, ' ')
    .replace(
      /(?<![a-zа-яё0-9])(?:natural|desert|black|white|blue|cosmic|deep|ultramarine|teal|pink|yellow|green|purple|red|starlight|midnight|graphite|sierra|alpine|space|gray|grey|silver|gold|titanium|orange|violet|mint|navy|icy|shadow|coral|rose|lavender|sage|mist|peach|jet|натуральный|пустынный|черный|белый|синий|голубой|титан|титановый|оранжевый|фиолетовый|зеленый|розовый|желтый|золотой|серебристый|графитовый|серый|коралловый|лаванда|лавандовый|шалфей|ультрамарин|бирюзовый)(?![a-zа-яё0-9])/giu,
      ' ',
    );

  return text
    .replace(/[()[\],./\-–—_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractModelNumbersAndTiers(cleanSignature: string): {
  numbers: string[];
  tiers: Set<string>;
} {
  const tokens = cleanSignature.split(/\s+/).filter(Boolean);
  const numbers: string[] = [];
  const tiers = new Set<string>();

  for (const tok of tokens) {
    if ((DEVICE_TIER_MODIFIERS as readonly string[]).includes(tok)) {
      tiers.add(tok);
      continue;
    }
    // Модельные индексы: 15, 16, 16e, s24, s25, a55, hs05, m2, m3, m4, z, fold6 -> разделяем fold + 6
    const foldFlipMatch = tok.match(/^(fold|flip)(\d+)$/);
    if (foldFlipMatch) {
      tiers.add(foldFlipMatch[1]);
      numbers.push(foldFlipMatch[2]);
      continue;
    }
    if (/^(?:[a-z]{0,2}\d{1,4}[a-z]?)$/.test(tok)) {
      numbers.push(tok);
    }
  }

  return { numbers, tiers };
}

/**
 * Строгий инвариант совместимости строки прайса поставщика и карточки товара CRM:
 * 1) аксессуар/запчасть никогда не матчится на устройство и наоборот;
 * 2) Б/У товар не перезаписывается прайсом нового товара (и наоборот);
 * 3) разные объёмы памяти (`256GB` vs `512GB`) никогда не склеиваются;
 * 4) разные цвета (`Black Titanium` vs `Natural Titanium`) никогда не склеиваются,
 *    но эквивалентные `RU ↔ EN` цвета (`Blue Titanium` ↔ `Синий титан`) разрешены;
 * 5) разные поколения и линейки (`iPhone 15` vs `iPhone 16`, `Pro` vs `Pro Max`) никогда не склеиваются.
 */
export function isCompatibleProductPriceMatch(
  sourceModel: string,
  candidate: CrmProductAggregate,
): boolean {
  const srcIsAccessory = isAccessoryOrSparePartName(sourceModel);
  const candIsAccessory = isAccessoryOrSparePartName(
    `${candidate.model} ${candidate.categoryName}`,
  );
  if (srcIsAccessory !== candIsAccessory) {
    return false;
  }

  const srcIsUsed = USED_MARKER_RE.test(sourceModel);
  const candIsUsed =
    candidate.conditionKind === 'used' ||
    USED_MARKER_RE.test(`${candidate.model} ${candidate.categoryName}`);
  if (srcIsUsed !== candIsUsed) {
    return false;
  }

  const srcStorage = extractStorageFromText(sourceModel);
  const candStorage =
    extractStorageFromText(candidate.model) || extractStorageFromText(candidate.memory ?? '');
  if (srcStorage && candStorage && srcStorage !== candStorage) {
    return false;
  }

  const srcColor = extractColorFromText(sourceModel);
  const candColor =
    extractColorFromText(candidate.model) || extractColorFromText(candidate.color ?? '');
  if (srcColor && candColor && !areColorsEquivalent(srcColor, candColor)) {
    return false;
  }

  if (!srcIsAccessory) {
    const srcSig = stripSpecAndColorNoise(sourceModel, srcColor);
    const candSig = stripSpecAndColorNoise(candidate.model, candColor);
    const srcMeta = extractModelNumbersAndTiers(srcSig);
    const candMeta = extractModelNumbersAndTiers(candSig);

    if (
      srcMeta.numbers.length > 0 &&
      candMeta.numbers.length > 0 &&
      srcMeta.numbers.join('|') !== candMeta.numbers.join('|')
    ) {
      return false;
    }

    if (srcMeta.tiers.size !== candMeta.tiers.size) {
      return false;
    }
    for (const tier of srcMeta.tiers) {
      if (!candMeta.tiers.has(tier)) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Каноническое двуязычное сопоставление устройств (`RU ↔ EN`):
 * позволяет точно сматчить строку прайса `"Apple iPhone 15 Pro Max 256GB Blue Titanium"`
 * с карточкой CRM `"iPhone 15 Pro Max 256GB Синий титан"`, где сырой Fuse.js дал бы промах из-за кириллицы.
 */
function findCanonicalSpecProductMatch(
  sourceModel: string,
  catalog: readonly CrmProductAggregate[],
): CrmProductAggregate | null {
  if (isAccessoryOrSparePartName(sourceModel)) return null;

  const srcStorage = extractStorageFromText(sourceModel);
  const srcColor = extractColorFromText(sourceModel);
  const srcSig = stripSpecAndColorNoise(sourceModel, srcColor);
  if (!srcSig || srcSig.length < 3) return null;

  let bestExact: CrmProductAggregate | null = null;

  for (const cand of catalog) {
    if (!isCompatibleProductPriceMatch(sourceModel, cand)) continue;

    const candStorage =
      extractStorageFromText(cand.model) || extractStorageFromText(cand.memory ?? '');
    const candColor =
      extractColorFromText(cand.model) || extractColorFromText(cand.color ?? '');
    const candSig = stripSpecAndColorNoise(cand.model, candColor);

    if (candSig !== srcSig) continue;

    // Если в прайсе указана память — требуем совпадения памяти у карточки
    if (srcStorage && candStorage !== srcStorage) continue;
    if (!srcStorage && candStorage) continue;

    // Если в прайсе указан цвет — требуем эквивалентного цвета у карточки (RU <-> EN)
    if (srcColor && (!candColor || !areColorsEquivalent(srcColor, candColor))) continue;
    if (!srcColor && candColor) continue;

    bestExact = cand;
    break;
  }

  return bestExact;
}

/**
 * Агрегирует строки склада по productId, чтобы импорт обновлял существующий товар
 * и все его активные экземпляры без создания дублей.
 */
export function buildCrmProductCatalog(stockRows: StockRow[]): CrmProductAggregate[] {
  const map = new Map<string, CrmProductAggregate>();

  for (const row of stockRows) {
    if (row.status === 'sold') continue;
    const existing = map.get(row.productId);
    if (!existing) {
      map.set(row.productId, {
        productId: row.productId,
        model: row.model,
        sku: row.sku || '',
        barcode: row.barcode || '',
        memory: row.memory || '',
        color: row.color || '',
        conditionKind: row.conditionKind,
        categoryName: row.categoryName,
        currentRetailPrice: row.price,
        currentPurchasePrice: row.cost,
        unitIds: row.isSerialized && row.unitId ? [row.unitId] : [],
        rowsCount: 1,
      });
    } else {
      existing.rowsCount += 1;
      if (!existing.sku && row.sku) {
        existing.sku = row.sku;
      }
      if (!existing.barcode && row.barcode) {
        existing.barcode = row.barcode;
      }
      if (!existing.memory && row.memory) {
        existing.memory = row.memory;
      }
      if (!existing.color && row.color) {
        existing.color = row.color;
      }
      if (existing.conditionKind === 'used' && row.conditionKind === 'new') {
        existing.conditionKind = 'new';
      }
      if (existing.currentPurchasePrice == null && row.cost != null) {
        existing.currentPurchasePrice = row.cost;
      }
      if (row.isSerialized && row.unitId && !existing.unitIds.includes(row.unitId)) {
        existing.unitIds.push(row.unitId);
      }
    }
  }

  return Array.from(map.values());
}

/**
 * Сопоставляет строки прайса с существующими товарами CRM и рассчитывает новые цены.
 */
export function matchAndCalculatePriceImport(
  fileRows: Record<string, string>[],
  mapping: DetectedPriceColumns,
  stockRows: StockRow[],
  rules: PriceImportRules,
): PriceImportMatchResult {
  const catalog = buildCrmProductCatalog(stockRows);

  // Индекс точного поиска по SKU и каноническому EAN-13 / UPC-A штрихкоду
  const skuIndex = new Map<string, CrmProductAggregate>();
  const eanIndex = new Map<string, CrmProductAggregate>();
  for (const prod of catalog) {
    const norm = normalizeSku(prod.sku);
    if (norm && !skuIndex.has(norm)) {
      skuIndex.set(norm, prod);
    }
    const normBc = prod.barcode ? normalizeSku(prod.barcode) : '';
    if (normBc && !skuIndex.has(normBc)) {
      skuIndex.set(normBc, prod);
    }
    const eanFromBc = canonicalizeEanOrUpc(prod.barcode);
    if (eanFromBc && !eanIndex.has(eanFromBc)) {
      eanIndex.set(eanFromBc, prod);
    }
    const eanFromSku = canonicalizeEanOrUpc(prod.sku);
    if (eanFromSku && !eanIndex.has(eanFromSku)) {
      eanIndex.set(eanFromSku, prod);
    }
  }

  // Fuse.js индекс для нечёткого поиска по названию модели (порог 0.25 + строгий пост-фильтр совместимости)
  const fuse = new Fuse(catalog, {
    keys: [
      { name: 'model', weight: 0.85 },
      { name: 'sku', weight: 0.15 },
    ],
    threshold: 0.25,
    ignoreLocation: true,
    includeScore: true,
    minMatchCharLength: 3,
  });

  const matchedByProductId = new Map<string, MatchedPriceImportRow>();
  const unmatched: UnmatchedPriceImportRow[] = [];

  fileRows.forEach((rawRow, idx) => {
    const sourceSku = mapping.sku ? (rawRow[mapping.sku] ?? '').trim() : '';
    const sourceModel = mapping.model ? (rawRow[mapping.model] ?? '').trim() : '';
    const parsedCost = mapping.purchasePrice ? parsePriceNumber(rawRow[mapping.purchasePrice]) : null;
    const parsedRetail = mapping.retailPrice ? parsePriceNumber(rawRow[mapping.retailPrice]) : null;
    const parsedDiscount = mapping.discountPrice ? parsePriceNumber(rawRow[mapping.discountPrice]) : null;

    if (!sourceSku && !sourceModel) {
      return;
    }

    // 1. Точное совпадение по SKU / EAN / UPC / Apple MPN
    let foundProduct: CrmProductAggregate | null = null;
    let matchType: 'sku' | 'fuzzy' = 'sku';
    let matchScore = 0;

    if (sourceSku) {
      const exact =
        skuIndex.get(normalizeSku(sourceSku)) ??
        (canonicalizeEanOrUpc(sourceSku)
          ? eanIndex.get(canonicalizeEanOrUpc(sourceSku) ?? '')
          : undefined) ??
        catalog.find(
          (p) =>
            areProductBarcodesEquivalent(sourceSku, p.sku) ||
            areProductBarcodesEquivalent(sourceSku, p.barcode),
        );
      if (exact) {
        foundProduct = exact;
        matchType = 'sku';
        matchScore = 0;
      }
    }

    // 2a. Двуязычное каноническое сопоставление спецификаций устройства (модель + память + цвет RU <-> EN)
    if (!foundProduct && sourceModel) {
      const canonicalHit = findCanonicalSpecProductMatch(sourceModel, catalog);
      if (canonicalHit) {
        foundProduct = canonicalHit;
        matchType = 'fuzzy';
        matchScore = 0.02;
      }
    }

    // 2b. Нечёткий поиск по модели через Fuse.js (threshold: 0.25) со строгой проверкой памяти, цвета, поколения и типа товара
    if (!foundProduct && sourceModel) {
      const normalized = normalizeModelName(sourceModel);
      if (normalized.length >= 3) {
        const res = fuse.search(sourceModel, { limit: 8 });
        for (const candidateHit of res) {
          if ((candidateHit.score ?? 1) > 0.25) continue;
          if (!isCompatibleProductPriceMatch(sourceModel, candidateHit.item)) continue;
          // Если в прайсе явно указан объём памяти, а в карточке CRM памяти нет вообще — не перезаписываем общую карточку при несовпадении
          const srcStorage = extractStorageFromText(sourceModel);
          const candStorage =
            extractStorageFromText(candidateHit.item.model) ||
            extractStorageFromText(candidateHit.item.memory ?? '');
          if (srcStorage && !candStorage) continue;

          foundProduct = candidateHit.item;
          matchType = 'fuzzy';
          matchScore = candidateHit.score ?? 0;
          break;
        }
      }
    }

    if (!foundProduct) {
      unmatched.push({
        rowIndex: idx + 1,
        sourceSku,
        sourceModel,
        parsedPurchasePrice: parsedCost,
        parsedRetailPrice: parsedDiscount ?? parsedRetail,
        reason: 'Товар не найден в CRM (пропущен без создания дубля)',
      });
      return;
    }

    // Расчёт новых цен согласно выбранному режиму
    const oldRetailPrice = foundProduct.currentRetailPrice;
    const oldPurchasePrice = foundProduct.currentPurchasePrice;
    let newRetailPrice = oldRetailPrice;
    let newPurchasePrice = oldPurchasePrice;
    let usedDiscountPrice = false;

    if (rules.mode === 'retail_from_file') {
      if (rules.preferDiscountPrice && parsedDiscount != null && parsedDiscount > 0) {
        newRetailPrice = parsedDiscount;
        usedDiscountPrice = true;
      } else if (parsedRetail != null && parsedRetail > 0) {
        newRetailPrice = parsedRetail;
      }
      if (parsedCost != null && parsedCost > 0) {
        newPurchasePrice = parsedCost;
      }
    } else if (rules.mode === 'cost_plus_markup') {
      const effectiveCost = parsedCost != null && parsedCost > 0 ? parsedCost : oldPurchasePrice;
      if (effectiveCost != null && effectiveCost > 0) {
        newPurchasePrice = effectiveCost;
        const rawCalculated =
          rules.markupType === 'percent'
            ? effectiveCost * (1 + (Number(rules.markupValue) || 0) / 100)
            : effectiveCost + (Number(rules.markupValue) || 0);
        newRetailPrice = applySmartPriceRounding(rawCalculated, rules.rounding);
      }
    } else if (rules.mode === 'cost_only') {
      if (parsedCost != null && parsedCost > 0) {
        newPurchasePrice = parsedCost;
      }
    }

    const retailDelta = Math.round((newRetailPrice - oldRetailPrice) * 100) / 100;
    const purchaseDelta =
      newPurchasePrice != null && oldPurchasePrice != null
        ? Math.round((newPurchasePrice - oldPurchasePrice) * 100) / 100
        : newPurchasePrice != null && oldPurchasePrice == null
          ? newPurchasePrice
          : null;

    const retailChanged = Math.abs(retailDelta) >= 0.01;
    const purchaseChanged =
      newPurchasePrice !== oldPurchasePrice &&
      (purchaseDelta == null ? false : Math.abs(purchaseDelta) >= 0.01);

    const hasChanged =
      rules.mode === 'cost_only'
        ? purchaseChanged
        : retailChanged || purchaseChanged;

    // Если один и тот же товар встретился в прайсе дважды — приоритет более точному совпадению (SKU > fuzzy с лучшим score)
    const prev = matchedByProductId.get(foundProduct.productId);
    if (
      !prev ||
      (prev.matchType === 'fuzzy' && matchType === 'sku') ||
      (prev.matchType === matchType && matchScore < prev.matchScore)
    ) {
      matchedByProductId.set(foundProduct.productId, {
        rowIndex: idx + 1,
        matchType,
        matchScore,
        product: foundProduct,
        sourceSku,
        sourceModel,
        oldPurchasePrice,
        newPurchasePrice,
        purchaseDelta,
        oldRetailPrice,
        newRetailPrice,
        retailDelta,
        usedDiscountPrice,
        hasChanged,
        selected: hasChanged,
      });
    }
  });

  const matched = Array.from(matchedByProductId.values()).sort((a, b) => {
    if (a.hasChanged !== b.hasChanged) return a.hasChanged ? -1 : 1;
    return a.product.model.localeCompare(b.product.model, 'ru');
  });

  const changedCount = matched.filter((m) => m.hasChanged).length;

  return {
    matched,
    unmatched,
    changedCount,
  };
}
