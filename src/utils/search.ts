import Fuse from 'fuse.js';

const EN_CHARS = "`qwertyuiop[]asdfghjkl;'zxcvbnm,./~QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>?";
const RU_CHARS = 'ёйцукенгшщзхъфывапролджэячсмитьбю.ЁЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,';

const EN_TO_RU = new Map<string, string>();
const RU_TO_EN = new Map<string, string>();

for (let i = 0; i < EN_CHARS.length; i += 1) {
  EN_TO_RU.set(EN_CHARS[i], RU_CHARS[i]);
  RU_TO_EN.set(RU_CHARS[i], EN_CHARS[i]);
}

export function swapKeyboardLayout(input: string, direction: 'enToRu' | 'ruToEn'): string {
  const table = direction === 'enToRu' ? EN_TO_RU : RU_TO_EN;
  let changed = false;
  let out = '';
  for (const ch of input) {
    const mapped = table.get(ch);
    if (mapped !== undefined) {
      out += mapped;
      if (mapped !== ch) changed = true;
    } else {
      out += ch;
    }
  }
  return changed ? out : input;
}

export function buildLayoutVariants(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const variants = new Set<string>([trimmed]);
  variants.add(swapKeyboardLayout(trimmed, 'enToRu'));
  variants.add(swapKeyboardLayout(trimmed, 'ruToEn'));
  return Array.from(variants).filter(Boolean);
}

export interface SearchableCatalogEntry {
  key: string;
  name: string;
  barcode: string;
  sku: string;
  model: string;
  imeisText: string;
  imeis: string[];
}

export function createCatalogFuse<T extends SearchableCatalogEntry>(items: T[]): Fuse<T> {
  return new Fuse(items, {
    threshold: 0.35,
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

export function searchCatalogEntries<T extends SearchableCatalogEntry>(
  items: T[],
  fuse: Fuse<T>,
  rawQuery: string,
): T[] {
  const q = rawQuery.trim();
  if (!q) return items;

  const digitsOnly = q.replace(/\D+/g, '');
  const bestScores = new Map<string, { item: T; score: number }>();

  if (digitsOnly.length >= 4) {
    for (const item of items) {
      const barcodeMatch = item.barcode && item.barcode.includes(digitsOnly);
      const imeiMatch = item.imeis.some((im) => im.includes(digitsOnly));
      if (barcodeMatch || imeiMatch) {
        bestScores.set(item.key, { item, score: 0 });
      }
    }
  }

  for (const variant of buildLayoutVariants(q)) {
    const lower = variant.toLowerCase();
    for (const item of items) {
      if (
        item.name.toLowerCase().includes(lower) ||
        item.sku.toLowerCase().includes(lower) ||
        item.barcode.toLowerCase().includes(lower)
      ) {
        const prev = bestScores.get(item.key);
        if (!prev || prev.score > 0.05) {
          bestScores.set(item.key, { item, score: 0.05 });
        }
      }
    }

    const hits = fuse.search(variant);
    for (const hit of hits) {
      const score = hit.score ?? 0.35;
      const prev = bestScores.get(hit.item.key);
      if (!prev || score < prev.score) {
        bestScores.set(hit.item.key, { item: hit.item, score });
      }
    }
  }

  return Array.from(bestScores.values())
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.item);
}
