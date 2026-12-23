import Fuse from 'fuse.js';
import type { StockRow } from '../../api/types';
import { parsePriceNumber, type DetectedPriceColumns } from './priceImportParser';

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

  // Индекс точного поиска по SKU
  const skuIndex = new Map<string, CrmProductAggregate>();
  for (const prod of catalog) {
    const norm = normalizeSku(prod.sku);
    if (norm && !skuIndex.has(norm)) {
      skuIndex.set(norm, prod);
    }
  }

  // Fuse.js индекс для нечёткого поиска по названию модели (порог 0.25)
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

    // 1. Точное совпадение по SKU
    let foundProduct: CrmProductAggregate | null = null;
    let matchType: 'sku' | 'fuzzy' = 'sku';
    let matchScore = 0;

    if (sourceSku) {
      const exact = skuIndex.get(normalizeSku(sourceSku));
      if (exact) {
        foundProduct = exact;
        matchType = 'sku';
        matchScore = 0;
      }
    }

    // 2. Нечёткий поиск по модели через Fuse.js (threshold: 0.25)
    if (!foundProduct && sourceModel) {
      const normalized = normalizeModelName(sourceModel);
      if (normalized.length >= 3) {
        const res = fuse.search(sourceModel, { limit: 1 });
        if (res.length > 0 && (res[0].score ?? 1) <= 0.25) {
          foundProduct = res[0].item;
          matchType = 'fuzzy';
          matchScore = res[0].score ?? 0;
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

    // Если один и тот же товар встретился в прайсе дважды — приоритет более точному совпадению (SKU > fuzzy)
    const prev = matchedByProductId.get(foundProduct.productId);
    if (!prev || (prev.matchType === 'fuzzy' && matchType === 'sku')) {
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
