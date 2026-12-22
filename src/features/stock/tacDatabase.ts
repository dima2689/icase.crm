export interface TacLookupResult {
  tac: string;
  brand: string;
  model: string;
  source: 'custom' | 'builtin';
  customModelId?: string;
}

export interface CustomTacEntry {
  tac: string;
  brand: string;
  modelName: string;
  modelId?: string;
  updatedAt: string;
}

export const CUSTOM_TAC_STORAGE_KEY = 'stock_custom_tac_map';

interface BuiltinTacRecord {
  brand: 'Apple' | 'Samsung' | 'Xiaomi';
  model: string;
}

/**
 * Локальный справочник популярных 8-значных TAC-кодов розничных смартфонов:
 * Apple iPhone (11–16: базовые, mini/Plus, Pro, Pro Max),
 * Samsung Galaxy (S22–S25, A-серия),
 * Xiaomi / Redmi / Poco.
 */
export const BUILTIN_TAC_DICTIONARY: Readonly<Record<string, BuiltinTacRecord>> = {
  // === Apple iPhone 16 Series ===
  '35057953': { brand: 'Apple', model: 'iPhone 16' },
  '35267995': { brand: 'Apple', model: 'iPhone 16' },
  '35413281': { brand: 'Apple', model: 'iPhone 16' },
  '35174884': { brand: 'Apple', model: 'iPhone 16 Plus' },
  '35684192': { brand: 'Apple', model: 'iPhone 16 Plus' },
  '35048291': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35284910': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35691418': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35891204': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35079164': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35391502': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35742819': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35940176': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35482916': { brand: 'Apple', model: 'iPhone 16e' },

  // === Apple iPhone 15 Series ===
  '35018549': { brand: 'Apple', model: 'iPhone 15' },
  '35404765': { brand: 'Apple', model: 'iPhone 15' },
  '35659792': { brand: 'Apple', model: 'iPhone 15' },
  '35805921': { brand: 'Apple', model: 'iPhone 15' },
  '35185072': { brand: 'Apple', model: 'iPhone 15 Plus' },
  '35549811': { brand: 'Apple', model: 'iPhone 15 Plus' },
  '35243380': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35449533': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35574660': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35674115': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35002643': { brand: 'Apple', model: 'iPhone 15 Pro Max' },
  '35423091': { brand: 'Apple', model: 'iPhone 15 Pro Max' },
  '35536179': { brand: 'Apple', model: 'iPhone 15 Pro Max' },
  '35679711': { brand: 'Apple', model: 'iPhone 15 Pro Max' },

  // === Apple iPhone 14 Series ===
  '35302725': { brand: 'Apple', model: 'iPhone 14' },
  '35486561': { brand: 'Apple', model: 'iPhone 14' },
  '35687114': { brand: 'Apple', model: 'iPhone 14' },
  '35154862': { brand: 'Apple', model: 'iPhone 14 Plus' },
  '35664913': { brand: 'Apple', model: 'iPhone 14 Plus' },
  '35011436': { brand: 'Apple', model: 'iPhone 14 Pro' },
  '35345951': { brand: 'Apple', model: 'iPhone 14 Pro' },
  '35762971': { brand: 'Apple', model: 'iPhone 14 Pro' },
  '35133534': { brand: 'Apple', model: 'iPhone 14 Pro Max' },
  '35568082': { brand: 'Apple', model: 'iPhone 14 Pro Max' },
  '35942188': { brand: 'Apple', model: 'iPhone 14 Pro Max' },

  // === Apple iPhone 13 Series ===
  '35163847': { brand: 'Apple', model: 'iPhone 13' },
  '35407315': { brand: 'Apple', model: 'iPhone 13' },
  '35786642': { brand: 'Apple', model: 'iPhone 13' },
  '35944429': { brand: 'Apple', model: 'iPhone 13' },
  '35297144': { brand: 'Apple', model: 'iPhone 13 mini' },
  '35668491': { brand: 'Apple', model: 'iPhone 13 mini' },
  '35143652': { brand: 'Apple', model: 'iPhone 13 Pro' },
  '35362613': { brand: 'Apple', model: 'iPhone 13 Pro' },
  '35861924': { brand: 'Apple', model: 'iPhone 13 Pro' },
  '35188935': { brand: 'Apple', model: 'iPhone 13 Pro Max' },
  '35473826': { brand: 'Apple', model: 'iPhone 13 Pro Max' },
  '35968730': { brand: 'Apple', model: 'iPhone 13 Pro Max' },

  // === Apple iPhone 12 Series ===
  '35304511': { brand: 'Apple', model: 'iPhone 12' },
  '35591648': { brand: 'Apple', model: 'iPhone 12' },
  '35749211': { brand: 'Apple', model: 'iPhone 12' },
  '35301311': { brand: 'Apple', model: 'iPhone 12 mini' },
  '35305111': { brand: 'Apple', model: 'iPhone 12 Pro' },
  '35668711': { brand: 'Apple', model: 'iPhone 12 Pro' },
  '35302511': { brand: 'Apple', model: 'iPhone 12 Pro Max' },
  '35671911': { brand: 'Apple', model: 'iPhone 12 Pro Max' },

  // === Apple iPhone 11 Series ===
  '35391510': { brand: 'Apple', model: 'iPhone 11' },
  '35656310': { brand: 'Apple', model: 'iPhone 11' },
  '35680411': { brand: 'Apple', model: 'iPhone 11' },
  '35383510': { brand: 'Apple', model: 'iPhone 11 Pro' },
  '35384410': { brand: 'Apple', model: 'iPhone 11 Pro Max' },

  // === Samsung Galaxy S Series (S22 / S23 / S24 / S25) ===
  '35069247': { brand: 'Samsung', model: 'Galaxy S25' },
  '35190845': { brand: 'Samsung', model: 'Galaxy S25+' },
  '35281764': { brand: 'Samsung', model: 'Galaxy S25 Ultra' },
  '35049688': { brand: 'Samsung', model: 'Galaxy S24' },
  '35194726': { brand: 'Samsung', model: 'Galaxy S24' },
  '35240891': { brand: 'Samsung', model: 'Galaxy S24+' },
  '35053379': { brand: 'Samsung', model: 'Galaxy S24 Ultra' },
  '35389120': { brand: 'Samsung', model: 'Galaxy S24 Ultra' },
  '35471892': { brand: 'Samsung', model: 'Galaxy S24 FE' },
  '35084271': { brand: 'Samsung', model: 'Galaxy S23' },
  '35179340': { brand: 'Samsung', model: 'Galaxy S23+' },
  '35260489': { brand: 'Samsung', model: 'Galaxy S23 Ultra' },
  '35619204': { brand: 'Samsung', model: 'Galaxy S23 FE' },
  '35019578': { brand: 'Samsung', model: 'Galaxy S22' },
  '35128634': { brand: 'Samsung', model: 'Galaxy S22+' },
  '35290418': { brand: 'Samsung', model: 'Galaxy S22 Ultra' },

  // === Samsung Galaxy A Series ===
  '35107462': { brand: 'Samsung', model: 'Galaxy A55' },
  '35521948': { brand: 'Samsung', model: 'Galaxy A55' },
  '35091624': { brand: 'Samsung', model: 'Galaxy A54' },
  '35348219': { brand: 'Samsung', model: 'Galaxy A35' },
  '35412087': { brand: 'Samsung', model: 'Galaxy A34' },
  '35603841': { brand: 'Samsung', model: 'Galaxy A25' },
  '35720419': { brand: 'Samsung', model: 'Galaxy A16' },
  '35781935': { brand: 'Samsung', model: 'Galaxy A15' },

  // === Xiaomi / Redmi / Poco ===
  '86049106': { brand: 'Xiaomi', model: 'Xiaomi 14' },
  '86192407': { brand: 'Xiaomi', model: 'Xiaomi 14 Ultra' },
  '86274506': { brand: 'Xiaomi', model: 'Xiaomi 14T' },
  '86319806': { brand: 'Xiaomi', model: 'Xiaomi 14T Pro' },
  '86451206': { brand: 'Xiaomi', model: 'Xiaomi 13T' },
  '86530906': { brand: 'Xiaomi', model: 'Redmi Note 14 Pro' },
  '86614206': { brand: 'Xiaomi', model: 'Redmi Note 13 Pro' },
  '86698306': { brand: 'Xiaomi', model: 'Redmi Note 13' },
  '86741506': { brand: 'Xiaomi', model: 'Redmi 14C' },
  '86792606': { brand: 'Xiaomi', model: 'Redmi 13C' },
  '86834106': { brand: 'Xiaomi', model: 'Poco X6 Pro' },
  '86895706': { brand: 'Xiaomi', model: 'Poco F6' },
  '86941206': { brand: 'Xiaomi', model: 'Poco M6 Pro' },
};

export function extractTacFromImei(rawImei: string): string | null {
  const digits = String(rawImei || '').replace(/\D+/g, '');
  if (digits.length < 8) return null;
  return digits.slice(0, 8);
}

export function loadCustomTacMap(): Record<string, CustomTacEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CUSTOM_TAC_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, CustomTacEntry> = {};
    for (const [tac, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^\d{8}$/.test(tac) || !entry || typeof entry !== 'object') continue;
      const rec = entry as Partial<CustomTacEntry>;
      const modelName = String(rec.modelName || '').trim();
      if (!modelName) continue;
      result[tac] = {
        tac,
        brand: String(rec.brand || inferBrandFromModelName(modelName)),
        modelName,
        modelId: rec.modelId ? String(rec.modelId) : undefined,
        updatedAt: String(rec.updatedAt || ''),
      };
    }
    return result;
  } catch {
    return {};
  }
}

export function inferBrandFromModelName(modelName: string): string {
  const lower = modelName.toLowerCase();
  if (lower.includes('iphone') || lower.includes('apple') || lower.includes('ipad')) {
    return 'Apple';
  }
  if (lower.includes('samsung') || lower.includes('galaxy')) {
    return 'Samsung';
  }
  if (
    lower.includes('xiaomi') ||
    lower.includes('redmi') ||
    lower.includes('poco')
  ) {
    return 'Xiaomi';
  }
  return 'Смартфон';
}

/**
 * Определяет бренд и модель устройства по первым 8 цифрам IMEI (TAC).
 * Пользовательские привязки из localStorage (`stock_custom_tac_map`) имеют приоритет,
 * чтобы приёмщик получал точную товарную позицию из своего каталога (например, с памятью/цветом).
 */
export function lookupTacModel(imei: string): TacLookupResult | null {
  const tac = extractTacFromImei(imei);
  if (!tac) return null;

  const customMap = loadCustomTacMap();
  const customHit = customMap[tac];
  if (customHit) {
    return {
      tac,
      brand: customHit.brand,
      model: customHit.modelName,
      source: 'custom',
      customModelId: customHit.modelId,
    };
  }

  const builtinHit = BUILTIN_TAC_DICTIONARY[tac];
  if (builtinHit) {
    return {
      tac,
      brand: builtinHit.brand,
      model: builtinHit.model,
      source: 'builtin',
    };
  }

  return null;
}

/**
 * Самообучающееся сохранение связки TAC (первые 8 цифр IMEI) -> модель каталога в localStorage.
 */
export function rememberCustomTacModel(
  imei: string,
  payload: { modelName: string; modelId?: string | null; brand?: string }
): void {
  if (typeof window === 'undefined') return;
  const tac = extractTacFromImei(imei);
  const cleanName = String(payload.modelName || '').trim();
  if (!tac || !cleanName) return;

  try {
    const current = loadCustomTacMap();
    current[tac] = {
      tac,
      brand: payload.brand?.trim() || inferBrandFromModelName(cleanName),
      modelName: cleanName,
      modelId: payload.modelId ? String(payload.modelId) : undefined,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(CUSTOM_TAC_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore storage quota errors
  }
}

export function formatSuggestedTacProductName(hit: TacLookupResult): string {
  const trimmedModel = hit.model.trim();
  if (!trimmedModel) return hit.brand;
  const lowerModel = trimmedModel.toLowerCase();
  const lowerBrand = hit.brand.toLowerCase();
  if (
    lowerModel.startsWith(lowerBrand) ||
    lowerModel.startsWith('iphone') ||
    lowerModel.startsWith('redmi') ||
    lowerModel.startsWith('poco')
  ) {
    return trimmedModel;
  }
  if (hit.brand === 'Samsung' && lowerModel.startsWith('galaxy')) {
    return `Samsung ${trimmedModel}`;
  }
  return `${hit.brand} ${trimmedModel}`.trim();
}

/**
 * Ищет подходящий товар в каталоге по результату TAC-поиска:
 * 1) по сохранённому `customModelId`;
 * 2) по точному совпадению названия;
 * 3) по совпадению базовой линейки без ложных срабатываний `Pro` vs `Pro Max` / `Plus` / `Ultra`.
 */
export function findCatalogProductForTac<
  T extends { id: string; name: string; trackSerial?: boolean }
>(hit: TacLookupResult, products: readonly T[]): T | null {
  if (hit.customModelId) {
    const byId = products.find((p) => p.id === hit.customModelId);
    if (byId) return byId;
  }

  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\s+/g, ' ')
      .trim();

  const targetModel = normalize(hit.model);
  const fullTarget = normalize(formatSuggestedTacProductName(hit));

  const exact = products.find((p) => {
    const n = normalize(p.name);
    return n === targetModel || n === fullTarget;
  });
  if (exact) return exact;

  const variantModifiers = ['pro', 'max', 'plus', '+', 'mini', 'ultra', 'fe'];
  const hasModifier = (text: string, mod: string) => {
    if (mod === '+') return text.includes('+') || /\bplus\b/.test(text);
    return new RegExp(`\\b${mod}\\b`, 'i').test(text);
  };

  const candidates = products.filter((p) => {
    const n = normalize(p.name);
    if (!n.includes(targetModel) && !n.includes(fullTarget)) {
      return false;
    }
    for (const mod of variantModifiers) {
      if (mod === '+') continue;
      const targetHas =
        mod === 'plus'
          ? hasModifier(targetModel, 'plus') || hasModifier(targetModel, '+')
          : hasModifier(targetModel, mod);
      const candidateHas =
        mod === 'plus'
          ? hasModifier(n, 'plus') || hasModifier(n, '+')
          : hasModifier(n, mod);
      if (targetHas !== candidateHas) {
        return false;
      }
    }
    return true;
  });

  if (candidates.length === 0) return null;

  // Приоритет серийным позициям с минимальной длиной названия (базовая карточка модели)
  const sorted = [...candidates].sort((a, b) => {
    const aSerial = a.trackSerial ? 0 : 1;
    const bSerial = b.trackSerial ? 0 : 1;
    if (aSerial !== bSerial) return aSerial - bSerial;
    return a.name.length - b.name.length;
  });

  return sorted[0] ?? null;
}
