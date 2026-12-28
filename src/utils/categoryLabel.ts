/**
 * Нормализует отображаемое название категории каталога/склада:
 * - убирает лишние пробелы;
 * - исправляет распространённые опечатки в пользовательских категориях БД
 *   (например, «Акссесуары» / «Аксесуары» -> «Аксессуары») без мутации схемы БД.
 * Используются Unicode lookbehind/lookahead границы для кириллицы и латиницы.
 */
const CYRILLIC_ACCESSORY_TYPO_RE =
  /(?<![A-Za-zА-Яа-яЁё0-9])(?:акссесуар|аксесуар)(ы|ов|ам|ами|ах|а|у|ом|е)?(?![A-Za-zА-Яа-яЁё0-9])/giu;

export function normalizeCatalogCategoryLabel(rawName: string | null | undefined): string {
  const collapsed = String(rawName ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!collapsed) return '';

  return collapsed.replace(CYRILLIC_ACCESSORY_TYPO_RE, (matched, suffix = '') => {
    const firstChar = matched[0] ?? '';
    const isAllUpper =
      matched.length > 1 && matched === matched.toUpperCase() && matched !== matched.toLowerCase();
    if (isAllUpper) {
      return `АКСЕССУАР${String(suffix).toUpperCase()}`;
    }
    const startsLower =
      firstChar === firstChar.toLowerCase() && firstChar !== firstChar.toUpperCase();
    const base = startsLower ? 'аксессуар' : 'Аксессуар';
    return `${base}${String(suffix)}`;
  });
}

/**
 * Канонический ключ для склейки дублирующихся по названию категорий с разными UUID
 * (например, нескольких строк «iPhone», «iPad» или «Акссесуары» + «Аксессуары»).
 */
export function canonicalCategoryMergeKey(rawName: string | null | undefined): string {
  return normalizeCatalogCategoryLabel(rawName)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .trim();
}
