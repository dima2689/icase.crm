/**
 * Двусторонняя конвертация раскладки клавиатуры QWERTY ↔ ЙЦУКЕН для POS-поиска.
 * Поддерживает смешанные запросы с цифрами и моделями:
 * - "шзрщту 15" -> "iphone 15"
 * - "вныщт" -> "dyson"
 * - "xt[jk" -> "чехол"
 */

const EN_LAYOUT = "`qwertyuiop[]asdfghjkl;'zxcvbnm,./~QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>?";
const RU_LAYOUT = 'ёйцукенгшщзхъфывапролджэячсмитьбю.ЁЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,';

const EN_TO_RU_MAP = new Map<string, string>();
const RU_TO_EN_MAP = new Map<string, string>();

for (let i = 0; i < EN_LAYOUT.length; i += 1) {
  EN_TO_RU_MAP.set(EN_LAYOUT[i], RU_LAYOUT[i]);
  RU_TO_EN_MAP.set(RU_LAYOUT[i], EN_LAYOUT[i]);
}

export function swapKeyboardLayout(input: string, direction: 'enToRu' | 'ruToEn'): string {
  const table = direction === 'enToRu' ? EN_TO_RU_MAP : RU_TO_EN_MAP;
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

function detectTokenDirection(token: string, fallback: 'enToRu' | 'ruToEn'): 'enToRu' | 'ruToEn' {
  let ruCount = 0;
  let enCount = 0;

  for (const ch of token) {
    if (/[а-яё]/i.test(ch)) {
      ruCount += 1;
    } else if (/[a-z[\];'`,.~{}:"<>]/i.test(ch)) {
      enCount += 1;
    }
  }

  if (ruCount > enCount) return 'ruToEn';
  if (enCount > ruCount) return 'enToRu';
  return fallback;
}

/**
 * Автоматически конвертирует строку запроса в противоположную раскладку (RU ↔ EN)
 * по каждому слову, сохраняя цифры, пробелы и дефисы.
 */
export function convertKeyboardLayout(query: string): string {
  if (!query) return query;

  let totalRu = 0;
  let totalEn = 0;
  for (const ch of query) {
    if (/[а-яё]/i.test(ch)) {
      totalRu += 1;
    } else if (/[a-z[\];'`,.~{}:"<>]/i.test(ch)) {
      totalEn += 1;
    }
  }

  if (totalRu === 0 && totalEn === 0) {
    return query;
  }

  const globalFallback: 'enToRu' | 'ruToEn' = totalRu >= totalEn ? 'ruToEn' : 'enToRu';

  return query
    .split(/(\s+)/)
    .map((part) => {
      if (!part || /^\s+$/.test(part)) return part;
      const dir = detectTokenDirection(part, globalFallback);
      return swapKeyboardLayout(part, dir);
    })
    .join('');
}

export function buildLayoutVariants(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const variants = new Set<string>([trimmed]);
  const smartConverted = convertKeyboardLayout(trimmed);
  if (smartConverted) variants.add(smartConverted);
  variants.add(swapKeyboardLayout(trimmed, 'enToRu'));
  variants.add(swapKeyboardLayout(trimmed, 'ruToEn'));
  return Array.from(variants).filter(Boolean);
}
