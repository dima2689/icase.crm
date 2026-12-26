import Fuse from 'fuse.js';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
} from './barcodeClassifier';
import {
  cleanScannedSerialOrImei,
  normalizeSerialComparisonKey,
} from '../features/pos/posSerialPromptConfig';
import {
  buildLayoutVariants,
  convertKeyboardLayout,
  swapKeyboardLayout,
} from './keyboardLayout';

export { buildLayoutVariants, convertKeyboardLayout, swapKeyboardLayout };

export interface SearchableCatalogEntry {
  key: string;
  name: string;
  barcode: string;
  sku: string;
  model: string;
  imeisText: string;
  imeis: string[];
}

export interface CatalogSearchOutcome<T> {
  items: T[];
  /** Сконвертированный запрос, если результаты найдены благодаря исправлению раскладки */
  correctedQuery: string | null;
}

export function createCatalogFuse<T extends SearchableCatalogEntry>(items: T[]): Fuse<T> {
  return new Fuse(items, {
    threshold: 0.32,
    ignoreLocation: true,
    includeScore: true,
    minMatchCharLength: 2,
    keys: [
      { name: 'imeisText', weight: 2.2 },
      { name: 'barcode', weight: 2.0 },
      { name: 'name', weight: 1.5 },
      { name: 'model', weight: 1.2 },
      { name: 'sku', weight: 1.1 },
    ],
  });
}

function scoreSingleQuery<T extends SearchableCatalogEntry>(
  items: T[],
  fuse: Fuse<T>,
  query: string,
): { scores: Map<string, { item: T; score: number }>; directHits: number } {
  const scores = new Map<string, { item: T; score: number }>();
  const trimmed = query.trim();
  if (!trimmed) return { scores, directHits: 0 };

  const lower = trimmed.toLowerCase();
  const wordTokens = lower.split(/\s+/).filter((t) => t.length >= 2);
  let directHits = 0;

  for (const item of items) {
    const haystack = `${item.name} ${item.model} ${item.sku} ${item.barcode}`.toLowerCase();
    const fullSubstring = haystack.includes(lower);
    const allTokensMatch =
      wordTokens.length > 0 && wordTokens.every((tok) => haystack.includes(tok));

    if (fullSubstring || allTokensMatch) {
      directHits += 1;
      const hitScore = fullSubstring ? 0.03 : 0.06;
      scores.set(item.key, { item, score: hitScore });
    }
  }

  // Если в запросе есть буквенные слова (например, "шзрщту 15"), не даём Fuse.js цепляться только за цифры "15"
  const alphaTokens = wordTokens.filter((t) => /[a-zа-яё]/i.test(t));

  for (const hit of fuse.search(trimmed)) {
    const score = hit.score ?? 0.32;
    if (alphaTokens.length > 0) {
      const textOnly = `${hit.item.name} ${hit.item.model} ${hit.item.sku}`.toLowerCase();
      const scriptMatches = alphaTokens.some((tok) =>
        /[а-яё]/i.test(tok) ? /[а-яё]/i.test(textOnly) : /[a-z]/i.test(textOnly),
      );
      if (!scriptMatches) continue;
    }

    const prev = scores.get(hit.item.key);
    if (!prev || score < prev.score) {
      scores.set(hit.item.key, { item: hit.item, score });
    }
  }

  return { scores, directHits };
}

export function searchCatalogEntriesWithHint<T extends SearchableCatalogEntry>(
  items: T[],
  fuse: Fuse<T>,
  rawQuery: string,
): CatalogSearchOutcome<T> {
  const rawTrimmed = rawQuery.trim();
  if (!rawTrimmed) return { items, correctedQuery: null };

  const hasExplicitSerialLabel = /^(?:\(s\)\s*)?(?:s\/n|с\/н|imei|имей|sn|сн|ser(?:ial)?)(?![a-zа-яё0-9])/iu.test(rawTrimmed);
  const strippedSerialQuery = cleanScannedSerialOrImei(rawTrimmed);
  const q = hasExplicitSerialLabel && strippedSerialQuery ? strippedSerialQuery : rawTrimmed;
  const serialKey = normalizeSerialComparisonKey(rawTrimmed);
  const isSingleSerialLikeToken =
    serialKey.length >= 4 &&
    (hasExplicitSerialLabel || !/\s/.test(rawTrimmed) || /^[\d\s\-–—/]+$/.test(rawTrimmed));

  const digitsOnly = q.replace(/\D+/g, '');
  const hasLetters = /[a-zа-яё[\];'`,.~{}:"<>]/i.test(q);
  const bestScores = new Map<string, { item: T; score: number }>();

  if (isSingleSerialLikeToken) {
    for (const item of items) {
      const barcodeNorm = item.barcode ? normalizeSerialComparisonKey(item.barcode) : '';
      const skuNorm = item.sku ? normalizeSerialComparisonKey(item.sku) : '';
      const barcodeMatch = Boolean(
        (barcodeNorm && barcodeNorm.includes(serialKey)) ||
          areProductBarcodesEquivalent(rawTrimmed, item.barcode),
      );
      const skuMatch = Boolean(
        (skuNorm && skuNorm.includes(serialKey)) ||
          areProductBarcodesEquivalent(rawTrimmed, item.sku),
      );
      const imeiMatch = item.imeis.some(
        (im) =>
          normalizeSerialComparisonKey(im).includes(serialKey) ||
          areSerialOrImeiCodesEquivalent(rawTrimmed, im),
      );
      if (barcodeMatch || skuMatch || imeiMatch) {
        bestScores.set(item.key, { item, score: 0 });
      }
    }
  }

  if (digitsOnly.length >= 4 && !hasLetters) {
    for (const item of items) {
      const barcodeMatch = Boolean(item.barcode && item.barcode.replace(/\D+/g, '').includes(digitsOnly));
      const imeiMatch = item.imeis.some((im) => im.replace(/\D+/g, '').includes(digitsOnly));
      if (barcodeMatch || imeiMatch) {
        bestScores.set(item.key, { item, score: 0 });
      }
    }
  } else if (digitsOnly.length >= 6) {
    for (const item of items) {
      const barcodeMatch = Boolean(item.barcode && item.barcode.replace(/\D+/g, '').includes(digitsOnly));
      const imeiMatch = item.imeis.some((im) => im.replace(/\D+/g, '').includes(digitsOnly));
      if (barcodeMatch || imeiMatch) {
        bestScores.set(item.key, { item, score: 0 });
      }
    }
  }

  const rawEval = scoreSingleQuery(items, fuse, q);
  for (const [key, entry] of rawEval.scores) {
    const prev = bestScores.get(key);
    if (!prev || entry.score < prev.score) {
      bestScores.set(key, entry);
    }
  }

  const converted = convertKeyboardLayout(q).trim();
  const isDifferentLayout = Boolean(converted && converted.toLowerCase() !== q.toLowerCase());
  let convDirectHits = 0;
  let convTotalHits = 0;

  // Если прямой запрос уже дал уверенные точные совпадения (>= 5), пропускаем тяжёлые повторные прогоны Fuse по альтернативным раскладкам
  if (rawEval.directHits < 5) {
    if (isDifferentLayout) {
      const convEval = scoreSingleQuery(items, fuse, converted);
      convDirectHits = convEval.directHits;
      convTotalHits = convEval.scores.size;
      for (const [key, entry] of convEval.scores) {
        const prev = bestScores.get(key);
        if (!prev || entry.score < prev.score) {
          bestScores.set(key, entry);
        }
      }
    }

    if (rawEval.directHits === 0 && convDirectHits === 0) {
      for (const variant of buildLayoutVariants(q)) {
        if (variant === q || variant === converted) continue;
        const varEval = scoreSingleQuery(items, fuse, variant);
        for (const [key, entry] of varEval.scores) {
          const prev = bestScores.get(key);
          if (!prev || entry.score < prev.score) {
            bestScores.set(key, entry);
          }
        }
      }
    }
  }

  const sortedItems = Array.from(bestScores.values())
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.item);

  const usedLayoutCorrection =
    isDifferentLayout &&
    sortedItems.length > 0 &&
    ((rawEval.scores.size === 0 && convTotalHits > 0) ||
      (rawEval.directHits === 0 && convDirectHits > 0));

  return {
    items: sortedItems,
    correctedQuery: usedLayoutCorrection ? converted : null,
  };
}

