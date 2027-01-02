import Fuse from 'fuse.js';
import rawExpandedTacJson from '../../data/tacDatabase.json';
import { isValidImeiLuhn as strictImeiLuhn } from '../../utils/barcodeClassifier';

export interface TacLookupResult {
  tac: string;
  brand: string;
  model: string;
  source: 'custom' | 'builtin';
  customModelId?: string;
  customCategoryId?: string;
  lastPurchasePrice?: number;
  lastRetailPrice?: number;
  storage?: string;
  color?: string;
}

export interface CustomTacEntry {
  tac: string;
  brand: string;
  modelName: string;
  modelId?: string;
  categoryId?: string;
  storage?: string;
  color?: string;
  updatedAt: string;
}

export interface QuickReceiveMemoryRecord {
  modelId: string;
  modelName?: string;
  categoryId: string;
  lastPurchasePrice: number;
  lastRetailPrice: number;
  storage: string;
  color?: string;
  updatedAt: string;
}

export interface ServerDeviceHintRecord {
  key: string; // 'tac:35449533' | 'part:MTUV3'
  brand: string;
  modelName: string;
  modelId?: string;
  storage?: string;
  color?: string;
  hits: number;
}

export const CUSTOM_TAC_STORAGE_KEY = 'stock_custom_tac_map';
export const QUICK_RECEIVE_MEMORY_KEY = 'stock_quick_receive_memory';

export const STORAGE_CHIP_OPTIONS = [
  { value: '64GB', label: '64' },
  { value: '128GB', label: '128' },
  { value: '256GB', label: '256' },
  { value: '512GB', label: '512' },
  { value: '1TB', label: '1TB' },
  { value: '2TB', label: '2TB' },
] as const;

export interface StorageOrColorDropdownOption {
  value: string;
  label: string;
  keywords: string;
}

const STORAGE_KEYWORD_HINTS: Record<string, string> = {
  '64gb': '64 64gb 64гб 64 гб',
  '128gb': '128 128gb 128гб 128 гб',
  '256gb': '256 256gb 256гб 256 гб',
  '512gb': '512 512gb 512гб 512 гб',
  '1tb': '1tb 1тб 1 тб терабайт один терабайт 1024',
  '2tb': '2tb 2тб 2 тб два терабайта 2 терабайта 2048',
};

export function buildStorageDropdownOptions(
  items: ReadonlyArray<{ value: string; label?: string } | string>,
): StorageOrColorDropdownOption[] {
  const out: StorageOrColorDropdownOption[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const val = (typeof raw === 'string' ? raw : raw.value).trim();
    if (!val) continue;
    const lower = val.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    const lbl = typeof raw === 'string' ? val : raw.label?.trim() || val;
    const hint = STORAGE_KEYWORD_HINTS[lower] ?? `${lbl} ${val} гб тб gb tb`;
    out.push({
      value: val,
      label: val,
      keywords: `${lbl} ${hint}`,
    });
  }
  return out;
}

const BILINGUAL_COLOR_KEYWORD_HINTS: Record<string, string> = {
  black: 'черный чёрный midnight темная ночь',
  'черный': 'black midnight space black',
  white: 'белый starlight сияющая звезда silver',
  'белый': 'white starlight silver',
  'natural titanium': 'натуральный титан природный',
  'натуральный титан': 'natural titanium',
  'desert titanium': 'пустынный титан песочный золотой',
  'пустынный титан': 'desert titanium gold',
  'black titanium': 'черный титан чёрный титан',
  'черный титан': 'black titanium',
  'white titanium': 'белый титан',
  'белый титан': 'white titanium',
  'blue titanium': 'синий титан титановый синий',
  'синий титан': 'blue titanium',
  'cosmic orange': 'космический оранжевый оранжевый',
  'космический оранжевый': 'cosmic orange orange',
  'deep blue': 'насыщенный синий темно-синий',
  'насыщенный синий': 'deep blue blue',
  ultramarine: 'ультрамарин синий',
  'ультрамарин': 'ultramarine blue',
  teal: 'бирюзовый зеленый зелёный',
  'бирюзовый': 'teal green',
  pink: 'розовый',
  'розовый': 'pink',
  blue: 'синий голубой',
  'синий': 'blue',
  green: 'зеленый зелёный',
  'зеленый': 'green',
  yellow: 'желтый жёлтый',
  'желтый': 'yellow',
  red: 'красный product red',
  'красный': 'red',
  silver: 'серебристый белый',
  'серебристый': 'silver',
  gold: 'золотой',
  'золотой': 'gold',
  purple: 'фиолетовый пурпурный',
  'фиолетовый': 'purple deep purple',
  'deep purple': 'темно-фиолетовый фиолетовый',
  'темно-фиолетовый': 'deep purple purple',
  midnight: 'темная ночь черный чёрный',
  'темная ночь': 'midnight black',
  starlight: 'сияющая звезда белый',
  'сияющая звезда': 'starlight white',
  'space black': 'космический черный чёрный',
  'космический черный': 'space black black',
  'space gray': 'серый космос графитовый серый',
  'серый космос': 'space gray gray graphite',
  graphite: 'графитовый серый',
  'графитовый': 'graphite space gray',
};

const DEFAULT_FALLBACK_COLOR_SUGGESTIONS = [
  'Черный',
  'Белый',
  'Натуральный титан',
  'Пустынный титан',
  'Черный титан',
  'Белый титан',
  'Синий титан',
  'Космический черный',
  'Космический оранжевый',
  'Насыщенный синий',
  'Синий',
  'Ультрамарин',
  'Бирюзовый',
  'Розовый',
  'Зеленый',
  'Фиолетовый',
  'Серебристый',
  'Золотой',
  'Серый космос',
  'Темная ночь',
  'Сияющая звезда',
] as const;

export function buildBilingualColorSuggestOptions(params: {
  officialColors?: ReadonlyArray<string> | null;
  configuredColors?: ReadonlyArray<string> | null;
  catalogColors?: ReadonlyArray<string | null | undefined> | null;
}): StorageOrColorDropdownOption[] {
  const rawPool: string[] = [];
  if (params.officialColors && params.officialColors.length > 0) {
    rawPool.push(...params.officialColors);
  }
  if (params.configuredColors && params.configuredColors.length > 0) {
    rawPool.push(...params.configuredColors);
  }
  if (params.catalogColors && params.catalogColors.length > 0) {
    for (const c of params.catalogColors) {
      if (c && c.trim()) rawPool.push(c.trim());
    }
  }
  rawPool.push(...DEFAULT_FALLBACK_COLOR_SUGGESTIONS);

  const seen = new Set<string>();
  const out: StorageOrColorDropdownOption[] = [];
  for (const c of rawPool) {
    const clean = c.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push({
      value: clean,
      label: clean,
      keywords: BILINGUAL_COLOR_KEYWORD_HINTS[lower] ?? '',
    });
  }
  return out;
}

interface BuiltinTacRecord {
  brand: string;
  model: string;
}

/* ── Лениво распаковываемый полный справочник GSMA TAC (78 000+ реальных кодов) ── */
let unpackedGsmaTacMap: Map<string, BuiltinTacRecord> | null = null;
let gsmaLoadPromise: Promise<number> | null = null;

/* ── Официальные заводские спецификации памяти и цветов (синхронизируются с public.apple_models) ── */
export interface OfficialModelSpec {
  memories: string[];
  colors: string[];
}

const BUILTIN_OFFICIAL_MODEL_SPECS: Record<string, OfficialModelSpec> = {
  'iphone 11': { memories: ['64GB', '128GB', '256GB'], colors: ['Черный', 'Белый', 'Фиолетовый', 'Желтый', 'Зеленый', 'Red'] },
  'iphone 11 pro': { memories: ['64GB', '256GB', '512GB'], colors: ['Темно-зеленый', 'Серый космос', 'Серебристый', 'Золотой'] },
  'iphone 11 pro max': { memories: ['64GB', '256GB', '512GB'], colors: ['Темно-зеленый', 'Серый космос', 'Серебристый', 'Золотой'] },
  'iphone se 2020': { memories: ['64GB', '128GB', '256GB'], colors: ['Черный', 'Белый', 'Red'] },
  'iphone 12 mini': { memories: ['64GB', '128GB', '256GB'], colors: ['Черный', 'Белый', 'Синий', 'Зеленый', 'Фиолетовый', 'Red'] },
  'iphone 12': { memories: ['64GB', '128GB', '256GB'], colors: ['Черный', 'Белый', 'Синий', 'Зеленый', 'Фиолетовый', 'Red'] },
  'iphone 12 pro': { memories: ['128GB', '256GB', '512GB'], colors: ['Графитовый', 'Серебристый', 'Золотой', 'Тихоокеанский синий'] },
  'iphone 12 pro max': { memories: ['128GB', '256GB', '512GB'], colors: ['Графитовый', 'Серебристый', 'Золотой', 'Тихоокеанский синий'] },
  'iphone 13 mini': { memories: ['128GB', '256GB', '512GB'], colors: ['Темная ночь', 'Сияющая звезда', 'Синий', 'Розовый', 'Зеленый', 'Red'] },
  'iphone 13': { memories: ['128GB', '256GB', '512GB'], colors: ['Темная ночь', 'Сияющая звезда', 'Синий', 'Розовый', 'Зеленый', 'Red'] },
  'iphone 13 pro': { memories: ['128GB', '256GB', '512GB', '1TB'], colors: ['Графитовый', 'Серебристый', 'Золотой', 'Небесно-голубой', 'Альпийский зеленый'] },
  'iphone 13 pro max': { memories: ['128GB', '256GB', '512GB', '1TB'], colors: ['Графитовый', 'Серебристый', 'Золотой', 'Небесно-голубой', 'Альпийский зеленый'] },
  'iphone se 2022': { memories: ['64GB', '128GB', '256GB'], colors: ['Темная ночь', 'Сияющая звезда', 'Red'] },
  'iphone 14': { memories: ['128GB', '256GB', '512GB'], colors: ['Темная ночь', 'Сияющая звезда', 'Синий', 'Фиолетовый', 'Желтый', 'Red'] },
  'iphone 14 plus': { memories: ['128GB', '256GB', '512GB'], colors: ['Темная ночь', 'Сияющая звезда', 'Синий', 'Фиолетовый', 'Желтый', 'Red'] },
  'iphone 14 pro': { memories: ['128GB', '256GB', '512GB', '1TB'], colors: ['Космический черный', 'Серебристый', 'Золотой', 'Темно-фиолетовый'] },
  'iphone 14 pro max': { memories: ['128GB', '256GB', '512GB', '1TB'], colors: ['Космический черный', 'Серебристый', 'Золотой', 'Темно-фиолетовый'] },
  'iphone 15': { memories: ['128GB', '256GB', '512GB'], colors: ['Черный', 'Синий', 'Зеленый', 'Желтый', 'Розовый'] },
  'iphone 15 plus': { memories: ['128GB', '256GB', '512GB'], colors: ['Черный', 'Синий', 'Зеленый', 'Желтый', 'Розовый'] },
  'iphone 15 pro': { memories: ['128GB', '256GB', '512GB', '1TB'], colors: ['Черный титан', 'Белый титан', 'Синий титан', 'Натуральный титан'] },
  'iphone 15 pro max': { memories: ['256GB', '512GB', '1TB'], colors: ['Черный титан', 'Белый титан', 'Синий титан', 'Натуральный титан'] },
  'iphone 16': { memories: ['128GB', '256GB', '512GB'], colors: ['Черный', 'Белый', 'Розовый', 'Бирюзовый', 'Ультрамарин'] },
  'iphone 16 plus': { memories: ['128GB', '256GB', '512GB'], colors: ['Черный', 'Белый', 'Розовый', 'Бирюзовый', 'Ультрамарин'] },
  'iphone 16e': { memories: ['128GB', '256GB', '512GB'], colors: ['Черный', 'Белый'] },
  'iphone 16 pro': { memories: ['128GB', '256GB', '512GB', '1TB'], colors: ['Черный титан', 'Белый титан', 'Натуральный титан', 'Пустынный титан'] },
  'iphone 16 pro max': { memories: ['256GB', '512GB', '1TB'], colors: ['Черный титан', 'Белый титан', 'Натуральный титан', 'Пустынный титан'] },
  'iphone 17': { memories: ['256GB', '512GB'], colors: ['Черный', 'Белый', 'Туманно-синий', 'Шалфейный', 'Лавандовый'] },
  'iphone air': { memories: ['256GB', '512GB', '1TB'], colors: ['Космический черный', 'Облачно-белый', 'Светло-золотой', 'Небесно-голубой'] },
  'iphone 17 air': { memories: ['256GB', '512GB', '1TB'], colors: ['Космический черный', 'Облачно-белый', 'Светло-золотой', 'Небесно-голубой'] },
  'iphone 17 pro': { memories: ['256GB', '512GB', '1TB'], colors: ['Космический оранжевый', 'Насыщенный синий', 'Серебристый'] },
  'iphone 17 pro max': { memories: ['256GB', '512GB', '1TB', '2TB'], colors: ['Космический оранжевый', 'Насыщенный синий', 'Серебристый'] },
  'galaxy s24': { memories: ['128GB', '256GB', '512GB'], colors: ['Черный', 'Серый', 'Фиолетовый', 'Желтый'] },
  'galaxy s24 plus': { memories: ['256GB', '512GB'], colors: ['Черный', 'Серый', 'Фиолетовый', 'Желтый'] },
  'galaxy s24 ultra': { memories: ['256GB', '512GB', '1TB'], colors: ['Черный титан', 'Серый титан', 'Фиолетовый титан', 'Желтый титан'] },
  'galaxy s25': { memories: ['128GB', '256GB', '512GB'], colors: ['Синий', 'Голубой', 'Мятный', 'Серебристый'] },
  'galaxy s25 plus': { memories: ['256GB', '512GB'], colors: ['Синий', 'Голубой', 'Мятный', 'Серебристый'] },
  'galaxy s25 ultra': { memories: ['256GB', '512GB', '1TB'], colors: ['Черный титан', 'Серый титан', 'Синий титан', 'Серебристый титан'] },
  'galaxy z fold 6': { memories: ['256GB', '512GB', '1TB'], colors: ['Серебристый', 'Синий', 'Розовый'] },
  'galaxy z fold 7': { memories: ['256GB', '512GB', '1TB'], colors: ['Черный', 'Серебристый', 'Синий'] },
  'galaxy z flip 6': { memories: ['256GB', '512GB'], colors: ['Синий', 'Серебристый', 'Мятный', 'Желтый'] },
  'galaxy z flip 7': { memories: ['256GB', '512GB'], colors: ['Черный', 'Синий', 'Мятный'] },
};

const serverAppleModelSpecsMap = new Map<string, OfficialModelSpec>();

export function registerServerAppleModels(
  rows: ReadonlyArray<{ name: string; memories?: string[] | null; colors?: string[] | null }>,
): void {
  for (const row of rows) {
    const core = normalizeModelCore(String(row.name ?? ''), true);
    if (!core) continue;
    const memories = (row.memories ?? [])
      .map((m) => extractStorageFromText(m))
      .filter((m): m is string => Boolean(m));
    const colors = (row.colors ?? [])
      .map((c) => String(c ?? '').trim())
      .filter(Boolean);
    if (memories.length > 0 || colors.length > 0) {
      serverAppleModelSpecsMap.set(core, { memories, colors });
    }
  }
}

export function getOfficialModelSpecs(modelName: string | null | undefined): OfficialModelSpec | null {
  const raw = String(modelName ?? '').trim();
  if (!raw) return null;
  const core = normalizeModelCore(raw, true);
  if (!core) return null;
  const withoutSamsung = core.replace(/^samsung\s+/, '').trim();
  return (
    serverAppleModelSpecsMap.get(core) ??
    serverAppleModelSpecsMap.get(withoutSamsung) ??
    BUILTIN_OFFICIAL_MODEL_SPECS[core] ??
    BUILTIN_OFFICIAL_MODEL_SPECS[withoutSamsung] ??
    null
  );
}

/**
 * Жёсткий фильтр аксессуаров, защитных стёкол, чехлов, кабелей, запчастей и услуг.
 * Гарантирует, что распознавание смартфона/планшета по IMEI НИКОГДА не выберет
 * «Защитное стекло Remax iPhone 15 Pro Max» или категорию «Стекла».
 */
const ACCESSORY_OR_PART_REGEX =
  /(?:^|[\s/,(\-_«"])(?:защитн[а-яё]*|стекл[аоыуе]?|стёкл[аоы]?|чехол|чехл[аыуеов]?|пленк[аиуе]?|плёнк[аиуе]?|гидрогел[а-яё]*|линз[аыу]?|бампер[аы]?|накладк[аи]?|ремеш[а-яё]*|браслет[а-яё]*|кабел[ьяюией]?|шнур[аы]?|заряд[а-яё]*|адаптер[аы]?|блок\s+питан[а-яё]*|держател[ьяи]?|подставк[аи]?|кольц[оа]|картхолдер[а-яё]*|кошелек|кошелёк|аккумулятор[аы]?|акб|батаре[яий]|диспле[йяюи]|экран[аы]?|тачскрин[а-яё]*|шлейф[аы]?|корпус[аы]?|крышк[аи]|динамик[аи]?|разъем[аы]?|разъём[аы]?|стилус[аы]?|переходник[аи]?|повербанк[а-яё]*|powerbank|magsafe|case|glass|protector|cover|film|strap|band|cable|charger|adapter|holder|wallet|remax|baseus|hoco|borofone|ugreen|spigen|pitaka|depa|uniscend|услуг[аи]?|поклейк[аи]?|ремонт[аы]?|замен[аы]?)(?=$|[\s/,.)\-_»"])/iu;

export function isAccessoryOrSparePartName(rawText: string | null | undefined): boolean {
  const text = String(rawText ?? '').trim();
  if (!text) return false;
  return ACCESSORY_OR_PART_REGEX.test(text);
}

/* ── Кэш серверного обучения `public.device_hints` из PostgreSQL ── */
const serverTacHintsMap = new Map<string, ServerDeviceHintRecord>();
const serverPartHintsMap = new Map<string, ServerDeviceHintRecord>();

export function registerServerDeviceHints(hints: ReadonlyArray<ServerDeviceHintRecord>): void {
  for (const hint of hints) {
    const rawKey = String(hint.key ?? '').trim();
    const modelName = String(hint.modelName ?? '').trim();
    if (!rawKey || !modelName) continue;
    if (rawKey.startsWith('tac:')) {
      const tac = rawKey.slice(4).replace(/\D+/g, '').slice(0, 8);
      if (tac.length === 8) {
        serverTacHintsMap.set(tac, {
          ...hint,
          brand: hint.brand?.trim() || inferBrandFromModelName(modelName),
          modelName,
        });
      }
    } else if (rawKey.startsWith('part:')) {
      const part = rawKey.slice(5).trim().toUpperCase();
      if (part.length >= 4) {
        serverPartHintsMap.set(part, {
          ...hint,
          brand: hint.brand?.trim() || inferBrandFromModelName(modelName),
          modelName,
        });
      }
    }
  }
}

export function lookupServerTacHint(rawTacOrImei: string): ServerDeviceHintRecord | null {
  const tac = extractTacFromImei(rawTacOrImei);
  if (!tac) return null;
  return serverTacHintsMap.get(tac) ?? null;
}

export function lookupServerPartHint(rawPartOrMpn: string): ServerDeviceHintRecord | null {
  const cleaned = String(rawPartOrMpn ?? '')
    .trim()
    .toUpperCase()
    .replace(/^1P/, '')
    .replace(/[^A-Z0-9]/g, '');
  if (cleaned.length < 5) return null;
  const stem5 = cleaned.slice(0, 5);
  return serverPartHintsMap.get(stem5) ?? serverPartHintsMap.get(cleaned) ?? null;
}

export function isGsmaTacDatabaseLoaded(): boolean {
  return unpackedGsmaTacMap !== null && unpackedGsmaTacMap.size > 0;
}

export function getLoadedGsmaTacCount(): number {
  return unpackedGsmaTacMap?.size ?? 0;
}

export function lookupGsmaPackedTac(rawTacOrImei: string): {
  tac: string;
  brand: string;
  model: string;
} | null {
  const tac = extractTacFromImei(rawTacOrImei);
  if (!tac || !unpackedGsmaTacMap) return null;
  const hit = unpackedGsmaTacMap.get(tac);
  if (!hit) return null;
  return { tac, brand: hit.brand, model: hit.model };
}

/**
 * Лениво подгружает и распаковывает в память полный офлайн-индекс GSMA TAC (~78 000 реальных TAC-кодов).
 * Вызывается при открытии экрана Склада, Приёмки или Trade-In и не увеличивает стартовый бандл `/pos`.
 */
export function preloadGsmaTacDatabase(): Promise<number> {
  if (unpackedGsmaTacMap) {
    return Promise.resolve(unpackedGsmaTacMap.size);
  }
  if (gsmaLoadPromise) {
    return gsmaLoadPromise;
  }
  gsmaLoadPromise = import('../../data/tacGsmaPacked.json')
    .then((mod) => {
      const packed = (mod.default ?? mod) as Record<string, string>;
      const nextMap = new Map<string, BuiltinTacRecord>();
      for (const [brandModel, tacChain] of Object.entries(packed)) {
        if (typeof tacChain !== 'string' || tacChain.length < 8) continue;
        const sepIdx = brandModel.indexOf('|');
        if (sepIdx <= 0) continue;
        const brand = brandModel.slice(0, sepIdx).trim();
        const model = brandModel.slice(sepIdx + 1).trim();
        if (!brand || !model) continue;
        const rec: BuiltinTacRecord = { brand, model };
        for (let i = 0; i + 8 <= tacChain.length; i += 8) {
          nextMap.set(tacChain.slice(i, i + 8), rec);
        }
      }
      unpackedGsmaTacMap = nextMap;
      return nextMap.size;
    })
    .catch(() => {
      gsmaLoadPromise = null;
      return 0;
    });
  return gsmaLoadPromise;
}

/**
 * Базовый синхронный справочник популярных 8-значных TAC-кодов розничных смартфонов
 * (доступен мгновенно до завершения фоновой подгрузки `tacGsmaPacked.json`).
 */
export const BUILTIN_TAC_DICTIONARY: Readonly<Record<string, BuiltinTacRecord>> = {
  // === Apple iPhone 16 Series ===
  '35057953': { brand: 'Apple', model: 'iPhone 16' },
  '35267995': { brand: 'Apple', model: 'iPhone 16' },
  '35413281': { brand: 'Apple', model: 'iPhone 16' },
  '35638190': { brand: 'Apple', model: 'iPhone 16' },
  '35174884': { brand: 'Apple', model: 'iPhone 16 Plus' },
  '35684192': { brand: 'Apple', model: 'iPhone 16 Plus' },
  '35792041': { brand: 'Apple', model: 'iPhone 16 Plus' },
  '35048291': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35284910': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35691418': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35891204': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35910482': { brand: 'Apple', model: 'iPhone 16 Pro' },
  '35079164': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35391502': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35742819': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35940176': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35834912': { brand: 'Apple', model: 'iPhone 16 Pro Max' },
  '35482916': { brand: 'Apple', model: 'iPhone 16e' },

  // === Apple iPhone 15 Series ===
  '35018549': { brand: 'Apple', model: 'iPhone 15' },
  '35404765': { brand: 'Apple', model: 'iPhone 15' },
  '35659792': { brand: 'Apple', model: 'iPhone 15' },
  '35805921': { brand: 'Apple', model: 'iPhone 15' },
  '35920415': { brand: 'Apple', model: 'iPhone 15' },
  '35185072': { brand: 'Apple', model: 'iPhone 15 Plus' },
  '35549811': { brand: 'Apple', model: 'iPhone 15 Plus' },
  '35710482': { brand: 'Apple', model: 'iPhone 15 Plus' },
  '35243380': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35449533': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35574660': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35674115': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35841209': { brand: 'Apple', model: 'iPhone 15 Pro' },
  '35002643': { brand: 'Apple', model: 'iPhone 15 Pro Max' },
  '35423091': { brand: 'Apple', model: 'iPhone 15 Pro Max' },
  '35536179': { brand: 'Apple', model: 'iPhone 15 Pro Max' },
  '35679711': { brand: 'Apple', model: 'iPhone 15 Pro Max' },
  '35897412': { brand: 'Apple', model: 'iPhone 15 Pro Max' },

  // === Apple iPhone 14 Series ===
  '35302725': { brand: 'Apple', model: 'iPhone 14' },
  '35486561': { brand: 'Apple', model: 'iPhone 14' },
  '35687114': { brand: 'Apple', model: 'iPhone 14' },
  '35819402': { brand: 'Apple', model: 'iPhone 14' },
  '35154862': { brand: 'Apple', model: 'iPhone 14 Plus' },
  '35664913': { brand: 'Apple', model: 'iPhone 14 Plus' },
  '35781204': { brand: 'Apple', model: 'iPhone 14 Plus' },
  '35011436': { brand: 'Apple', model: 'iPhone 14 Pro' },
  '35345951': { brand: 'Apple', model: 'iPhone 14 Pro' },
  '35762971': { brand: 'Apple', model: 'iPhone 14 Pro' },
  '35912840': { brand: 'Apple', model: 'iPhone 14 Pro' },
  '35133534': { brand: 'Apple', model: 'iPhone 14 Pro Max' },
  '35568082': { brand: 'Apple', model: 'iPhone 14 Pro Max' },
  '35942188': { brand: 'Apple', model: 'iPhone 14 Pro Max' },
  '35820194': { brand: 'Apple', model: 'iPhone 14 Pro Max' },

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
  '35674011': { brand: 'Apple', model: 'iPhone 12 mini' },
  '35305111': { brand: 'Apple', model: 'iPhone 12 Pro' },
  '35668711': { brand: 'Apple', model: 'iPhone 12 Pro' },
  '35302511': { brand: 'Apple', model: 'iPhone 12 Pro Max' },
  '35671911': { brand: 'Apple', model: 'iPhone 12 Pro Max' },

  // === Apple iPhone 11 & SE Series ===
  '35391510': { brand: 'Apple', model: 'iPhone 11' },
  '35656310': { brand: 'Apple', model: 'iPhone 11' },
  '35680411': { brand: 'Apple', model: 'iPhone 11' },
  '35298811': { brand: 'Apple', model: 'iPhone 11' },
  '35383510': { brand: 'Apple', model: 'iPhone 11 Pro' },
  '35384410': { brand: 'Apple', model: 'iPhone 11 Pro Max' },
  '35649510': { brand: 'Apple', model: 'iPhone SE 2020' },
  '35115349': { brand: 'Apple', model: 'iPhone SE 2022' },

  // === Samsung Galaxy S Series (S21–S25) ===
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
  '35871412': { brand: 'Samsung', model: 'Galaxy S21' },
  '35901212': { brand: 'Samsung', model: 'Galaxy S21 Ultra' },
  '35924812': { brand: 'Samsung', model: 'Galaxy S21 FE' },

  // === Samsung Galaxy A Series ===
  '35149208': { brand: 'Samsung', model: 'Galaxy A56' },
  '35107462': { brand: 'Samsung', model: 'Galaxy A55' },
  '35521948': { brand: 'Samsung', model: 'Galaxy A55' },
  '35091624': { brand: 'Samsung', model: 'Galaxy A54' },
  '35219084': { brand: 'Samsung', model: 'Galaxy A36' },
  '35348219': { brand: 'Samsung', model: 'Galaxy A35' },
  '35412087': { brand: 'Samsung', model: 'Galaxy A34' },
  '35603841': { brand: 'Samsung', model: 'Galaxy A25' },
  '35648102': { brand: 'Samsung', model: 'Galaxy A24' },
  '35720419': { brand: 'Samsung', model: 'Galaxy A16' },
  '35781935': { brand: 'Samsung', model: 'Galaxy A15' },
  '35812049': { brand: 'Samsung', model: 'Galaxy A14' },

  // === Xiaomi / Redmi / Poco ===
  '86018407': { brand: 'Xiaomi', model: 'Xiaomi 15' },
  '86029107': { brand: 'Xiaomi', model: 'Xiaomi 15 Pro' },
  '86049106': { brand: 'Xiaomi', model: 'Xiaomi 14' },
  '86192407': { brand: 'Xiaomi', model: 'Xiaomi 14 Ultra' },
  '86274506': { brand: 'Xiaomi', model: 'Xiaomi 14T' },
  '86319806': { brand: 'Xiaomi', model: 'Xiaomi 14T Pro' },
  '86412006': { brand: 'Xiaomi', model: 'Xiaomi 13' },
  '86451206': { brand: 'Xiaomi', model: 'Xiaomi 13T' },
  '86478906': { brand: 'Xiaomi', model: 'Xiaomi 13T Pro' },
  '86530906': { brand: 'Xiaomi', model: 'Redmi Note 14 Pro' },
  '86549106': { brand: 'Xiaomi', model: 'Redmi Note 14 Pro+' },
  '86571206': { brand: 'Xiaomi', model: 'Redmi Note 14' },
  '86614206': { brand: 'Xiaomi', model: 'Redmi Note 13 Pro' },
  '86638406': { brand: 'Xiaomi', model: 'Redmi Note 13 Pro+' },
  '86698306': { brand: 'Xiaomi', model: 'Redmi Note 13' },
  '86712005': { brand: 'Xiaomi', model: 'Redmi Note 12 Pro' },
  '86729405': { brand: 'Xiaomi', model: 'Redmi Note 12' },
  '86741506': { brand: 'Xiaomi', model: 'Redmi 14C' },
  '86792606': { brand: 'Xiaomi', model: 'Redmi 13C' },
  '86810407': { brand: 'Xiaomi', model: 'Poco X7 Pro' },
  '86834106': { brand: 'Xiaomi', model: 'Poco X6 Pro' },
  '86851906': { brand: 'Xiaomi', model: 'Poco X6' },
  '86895706': { brand: 'Xiaomi', model: 'Poco F6' },
  '86910406': { brand: 'Xiaomi', model: 'Poco F6 Pro' },
  '86941206': { brand: 'Xiaomi', model: 'Poco M6 Pro' },

  // === Свежие модели 2025–2026 (Apple / Samsung / Xiaomi / Google) ===
  '35271700': { brand: 'Apple', model: 'iPhone 17' },
  '35271701': { brand: 'Apple', model: 'iPhone 17' },
  '35271800': { brand: 'Apple', model: 'iPhone 17 Air' },
  '35271801': { brand: 'Apple', model: 'iPhone 17 Air' },
  '35271900': { brand: 'Apple', model: 'iPhone 17 Pro' },
  '35271901': { brand: 'Apple', model: 'iPhone 17 Pro' },
  '35272000': { brand: 'Apple', model: 'iPhone 17 Pro Max' },
  '35272001': { brand: 'Apple', model: 'iPhone 17 Pro Max' },
  '35273100': { brand: 'Apple', model: 'iPad Air M3' },
  '35273200': { brand: 'Apple', model: 'iPad Pro M4' },
  '35274100': { brand: 'Apple', model: 'Apple Watch Series 11' },
  '35274200': { brand: 'Apple', model: 'Apple Watch Ultra 3' },
  '35390150': { brand: 'Samsung', model: 'Galaxy S25 Edge' },
  '35390250': { brand: 'Samsung', model: 'Galaxy Z Fold7' },
  '35390350': { brand: 'Samsung', model: 'Galaxy Z Flip7' },
  '86039507': { brand: 'Xiaomi', model: 'Xiaomi 15 Ultra' },
  '35481020': { brand: 'Google', model: 'Pixel 9a' },
  '35481120': { brand: 'Google', model: 'Pixel 10' },
  '35481220': { brand: 'Google', model: 'Pixel 10 Pro' },
};

/**
 * Проверка контрольной суммы 15-значного IMEI по алгоритму Луна (Luhn).
 * Используется для неблокирующего предупреждения о возможной опечатке.
 */
export function isValidImeiLuhn(rawImei: string): boolean {
  const digits = String(rawImei ?? '').replace(/\D+/g, '');
  return strictImeiLuhn(digits);
}

/**
 * Гарантированно приводит `id` к непустой строке и убирает любые дублирующиеся `value`
 * для безопасной передачи в `Mantine Select`.
 */
export function buildUniqueSelectOptions<T>(
  items: readonly T[],
  getId: (item: T) => string | number | null | undefined,
  getLabel: (item: T) => string,
): Array<{ value: string; label: string }> {
  const seen = new Set<string>();
  const options: Array<{ value: string; label: string }> = [];
  for (const item of items) {
    const rawId = getId(item);
    if (rawId === null || rawId === undefined) continue;
    const value = String(rawId).trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    const label = String(getLabel(item) || value).trim() || value;
    options.push({ value, label });
  }
  return options;
}

/**
 * Извлекает канонический объём памяти (`64GB | 128GB | 256GB | 512GB | 1TB`)
 * из названия модели или поля `memory`.
 */
export function extractStorageFromText(rawText: string | null | undefined): string {
  const text = String(rawText ?? '').trim();
  if (!text) return '';

  // 1TB / 1 ТБ / 1024GB
  if (/(?:^|[\s/,(\-_])(?:1\s*(?:tb|тб)|1024\s*(?:gb|гб)?)(?=$|[\s/,)\-_])/i.test(text)) {
    return '1TB';
  }

  // Формат RAM/ROM вроде 8/256, 12/512, 6/128, 4/64
  const ramRomMatch = /(?:^|[\s,(])\d{1,2}\s*\/\s*(64|128|256|512|1024)(?:\s*(?:gb|гб))?(?=$|[\s,)])/i.exec(
    text,
  );
  if (ramRomMatch) {
    return ramRomMatch[1] === '1024' ? '1TB' : `${ramRomMatch[1]}GB`;
  }

  // Стандартный формат 64GB, 128 ГБ, 256Gb, 512 гб или точное значение чипса
  const explicitMatch = /(?:^|[\s/,(\-_])(64|128|256|512)\s*(?:gb|гб)(?=$|[\s/,)\-_])/i.exec(text);
  if (explicitMatch) {
    return `${explicitMatch[1]}GB`;
  }

  const standaloneExact = /^(64|128|256|512)(?:gb|гб)?$/i.exec(text);
  if (standaloneExact) {
    return `${standaloneExact[1]}GB`;
  }

  return '';
}

/**
 * Определяет минимальный заводской объём памяти для моделей, где базовый объём однозначен
 * (например, iPhone 15/16/17/18 Pro Max и Galaxy S24/S25/S26 Ultra выпускаются от 256GB,
 * а базовые линейки iPhone 13–17 и Galaxy S22–S26 — от 128GB).
 */
export function inferCanonicalBaseStorageForModel(
  brand: string | null | undefined,
  modelName: string | null | undefined,
): string {
  const fromText = extractStorageFromText(modelName);
  if (fromText) return fromText;

  const text = `${brand ?? ''} ${modelName ?? ''}`.toLowerCase();
  if (!text.trim()) return '';

  // Планшеты/часы без явного объёма в названии оставляем пустыми или 128GB для современных iPad Air/Pro
  if (/\bwatch\b|часы/.test(text)) {
    return '';
  }

  // Флагманы, стартующие строго от 256GB (128GB у них физически не существует)
  if (
    /\biphone\s+(?:15|16|17|18)\s+pro\s+max\b/.test(text) ||
    /\biphone\s+(?:17|18)\s+pro\b/.test(text) ||
    /\biphone\s+(?:17\s+)?air\b/.test(text) ||
    /\bgalaxy\s+s(?:24|25|26)\s+ultra\b/.test(text) ||
    /\bgalaxy\s+z\s+fold\s*[4567]\b/.test(text) ||
    /\bgalaxy\s+z\s+flip\s*[67]\b/.test(text)
  ) {
    return '256GB';
  }

  // Линейки смартфонов и планшетов, стартующие от 128GB
  if (
    /\biphone\s+(?:13|14|15|16|17|18)(?:\s+(?:mini|plus|pro|e))?\b/.test(text) ||
    /\bipad\s+(?:air|pro)\b.*\b(?:m2|m3|m4)\b/.test(text) ||
    /\bipad\s+(?:11|\(11th|\(a16\))\b/.test(text) ||
    /\bgalaxy\s+s(?:21|22|23|24|25|26)(?:\+|\s+plus|\s+fe|\s+ultra|\s+edge)?\b/.test(text) ||
    /\bgalaxy\s+z\s+flip\s*[345]\b/.test(text) ||
    /\bgalaxy\s+a(?:24|25|26|34|35|36|54|55|56)\b/.test(text) ||
    /\bpixel\s+(?:7|8|9|10)(?:a|\s+pro|\s+pro\s+xl)?\b/.test(text) ||
    /\bxiaomi\s+(?:13|14|15)/.test(text) ||
    /\bredmi\s+note\s+(?:12|13|14)/.test(text) ||
    /\bpoco\s+[xfm][567]/.test(text)
  ) {
    return '128GB';
  }

  // Классические модели от 64GB
  if (/\biphone\s+(?:11|12|xr|xs|se)\b/.test(text)) {
    return '64GB';
  }

  return '';
}

const KNOWN_COLOR_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /natural\s+titanium|натуральн[а-яё]*\s+титан[а-яё]*/iu, label: 'Natural Titanium' },
  { pattern: /desert\s+titanium|пустынн[а-яё]*\s+титан[а-яё]*/iu, label: 'Desert Titanium' },
  { pattern: /black\s+titanium|ч[её]рн[а-яё]*\s+титан[а-яё]*/iu, label: 'Black Titanium' },
  { pattern: /white\s+titanium|бел[а-яё]*\s+титан[а-яё]*/iu, label: 'White Titanium' },
  { pattern: /blue\s+titanium|син[а-яё]*\s+титан[а-яё]*/iu, label: 'Blue Titanium' },
  { pattern: /titanium\s+gr[ae]y|сер[а-яё]*\s+титан[а-яё]*/iu, label: 'Titanium Gray' },
  { pattern: /titanium\s+silver(?:blue)?|серебрист[а-яё]*\s+титан[а-яё]*/iu, label: 'Titanium Silverblue' },
  { pattern: /titanium\s+violet|фиолетов[а-яё]*\s+титан[а-яё]*/iu, label: 'Titanium Violet' },
  { pattern: /titanium\s+yellow|ж[её]лт[а-яё]*\s+титан[а-яё]*/iu, label: 'Titanium Yellow' },
  { pattern: /cosmic\s+orange|космическ[а-яё]*\s+оранжев[а-яё]*/iu, label: 'Cosmic Orange' },
  { pattern: /deep\s+blue|насыщенн[а-яё]*\s+син[а-яё]*/iu, label: 'Deep Blue' },
  { pattern: /mist\s+blue|туманно[\s\-]*син[а-яё]*/iu, label: 'Mist Blue' },
  { pattern: /cloud\s+white|облачно[\s\-]*бел[а-яё]*/iu, label: 'Cloud White' },
  { pattern: /light\s+gold|светло[\s\-]*золот[а-яё]*/iu, label: 'Light Gold' },
  { pattern: /space\s+black|космическ[а-яё]*\s+ч[её]рн[а-яё]*/iu, label: 'Space Black' },
  { pattern: /space\s+gr[ae]y|сер[а-яё]*\s+космос/iu, label: 'Space Gray' },
  { pattern: /deep\s+purple|т[её]мно[\s\-]*фиолетов[а-яё]*/iu, label: 'Deep Purple' },
  { pattern: /pacific\s+blue|тихоокеанск[а-яё]*\s+син[а-яё]*/iu, label: 'Pacific Blue' },
  { pattern: /(?:sierra|sky)\s+blue|небесно[\s\-]*голуб[а-яё]*/iu, label: 'Sierra Blue' },
  { pattern: /alpine\s+green|альпийск[а-яё]*\s+зел[её]н[а-яё]*/iu, label: 'Alpine Green' },
  { pattern: /midnight\s+green|т[её]мно[\s\-]*зел[её]н[а-яё]*/iu, label: 'Midnight Green' },
  { pattern: /\bmidnight\b|т[её]мн[а-яё]*\s+ночь/iu, label: 'Midnight' },
  { pattern: /\bstarlight\b|сияющ[а-яё]*\s+звезд[а-яё]*/iu, label: 'Starlight' },
  { pattern: /\bultramarine\b|ультрамарин[а-яё]*/iu, label: 'Ultramarine' },
  { pattern: /\bteal\b|бирюзов[а-яё]*/iu, label: 'Teal' },
  { pattern: /\bsage\b|шалфейн[а-яё]*/iu, label: 'Sage' },
  { pattern: /\blavender\b|лавандов[а-яё]*/iu, label: 'Lavender' },
  { pattern: /\bmint\b|мятн[а-яё]*/iu, label: 'Mint' },
  { pattern: /\bgraphite\b|графит[а-яё]*/iu, label: 'Graphite' },
  { pattern: /\bsilver\b|серебрист[а-яё]*/iu, label: 'Silver' },
  { pattern: /\bgold\b|золот[а-яё]*/iu, label: 'Gold' },
  { pattern: /\bpink\b|розов[а-яё]*/iu, label: 'Pink' },
  { pattern: /\bpurple\b|фиолетов[а-яё]*/iu, label: 'Purple' },
  { pattern: /\borange\b|оранжев[а-яё]*/iu, label: 'Orange' },
  { pattern: /\bblue\b|син[а-яё]+|голуб[а-яё]+/iu, label: 'Blue' },
  { pattern: /\bgreen\b|зел[её]н[а-яё]+/iu, label: 'Green' },
  { pattern: /\byellow\b|ж[её]лт[а-яё]+/iu, label: 'Yellow' },
  { pattern: /\bred\b|красн[а-яё]+/iu, label: 'Red' },
  { pattern: /\bgr[ae]y\b|сер[а-яё]+/iu, label: 'Gray' },
  { pattern: /\bblack\b|ч[её]рн[а-яё]+/iu, label: 'Black' },
  { pattern: /\bwhite\b|бел[а-яё]+/iu, label: 'White' },
];

export function extractColorFromText(rawText: string | null | undefined): string {
  const text = String(rawText ?? '').trim();
  if (!text) return '';
  for (const entry of KNOWN_COLOR_PATTERNS) {
    if (entry.pattern.test(text)) {
      return entry.label;
    }
  }
  return '';
}

export function stripRecognizedColorsFromText(rawText: string | null | undefined): string {
  let text = String(rawText ?? '').trim();
  if (!text) return '';
  for (const entry of KNOWN_COLOR_PATTERNS) {
    const flags = entry.pattern.flags.includes('g')
      ? entry.pattern.flags
      : `${entry.pattern.flags}g`;
    text = text.replace(new RegExp(entry.pattern.source, flags), ' ');
  }
  return text.replace(/\s+/g, ' ').trim();
}

export function areColorsEquivalent(
  colorA: string | null | undefined,
  colorB: string | null | undefined,
): boolean {
  const a = String(colorA ?? '').trim();
  const b = String(colorB ?? '').trim();
  if (!a || !b) return false;
  if (a.toLowerCase() === b.toLowerCase()) return true;
  const canonA = extractColorFromText(a);
  const canonB = extractColorFromText(b);
  return Boolean(canonA && canonB && canonA.toLowerCase() === canonB.toLowerCase());
}

/**
 * Собирает каноническое полное название серийного устройства («Модель + Память + Цвет»)
 * без дублирования объёма памяти и двуязычных названий цвета, чтобы разные модификации
 * (например, 256GB Натуральный титан и 512GB Синий титан) никогда не сливались в одну карточку.
 */
export function composeCanonicalDeviceProductName(
  modelName: string | null | undefined,
  storage?: string | null,
  color?: string | null,
): string {
  const base = String(modelName ?? '').replace(/\s+/g, ' ').trim();
  if (!base) return '';

  const parts = [base];
  const rawStorage = String(storage ?? '').trim();
  if (rawStorage) {
    const normStorage = extractStorageFromText(rawStorage) || rawStorage;
    const existingStorage = extractStorageFromText(base);
    if (
      normStorage &&
      existingStorage !== normStorage &&
      !base.toLowerCase().includes(normStorage.toLowerCase())
    ) {
      parts.push(normStorage);
    }
  }

  const rawColor = String(color ?? '').replace(/\s+/g, ' ').trim();
  if (rawColor) {
    const lowerBase = parts.join(' ').toLowerCase();
    const alreadyHasLiteral = lowerBase.includes(rawColor.toLowerCase());
    const canonTarget = extractColorFromText(rawColor);
    const canonExisting = extractColorFromText(base);
    const alreadyHasCanonical = Boolean(
      canonTarget && canonExisting && canonTarget.toLowerCase() === canonExisting.toLowerCase(),
    );
    if (!alreadyHasLiteral && !alreadyHasCanonical) {
      parts.push(rawColor);
    }
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function extractTacFromImei(rawImei: string): string | null {
  const digits = String(rawImei || '').replace(/\D+/g, '');
  if (digits.length < 8) return null;
  return digits.slice(0, 8);
}

export function inferBrandFromModelName(modelName: string): string {
  const lower = String(modelName ?? '').toLowerCase();
  if (
    lower.includes('iphone') ||
    lower.includes('apple') ||
    lower.includes('ipad') ||
    lower.includes('airpods') ||
    lower.includes('macbook')
  ) {
    return 'Apple';
  }
  if (lower.includes('samsung') || lower.includes('galaxy')) {
    return 'Samsung';
  }
  if (lower.includes('xiaomi') || lower.includes('redmi') || lower.includes('poco')) {
    return 'Xiaomi';
  }
  if (lower.includes('pixel') || lower.includes('google')) {
    return 'Google';
  }
  if (lower.includes('honor')) {
    return 'Honor';
  }
  if (lower.includes('huawei')) {
    return 'Huawei';
  }
  if (lower.includes('realme')) {
    return 'Realme';
  }
  if (lower.includes('oneplus')) {
    return 'OnePlus';
  }
  if (lower.includes('nothing') || lower.includes('cmf')) {
    return 'Nothing';
  }
  if (lower.includes('oppo')) {
    return 'Oppo';
  }
  if (lower.includes('vivo')) {
    return 'Vivo';
  }
  if (lower.includes('tecno')) {
    return 'Tecno';
  }
  if (lower.includes('infinix')) {
    return 'Infinix';
  }
  if (lower.includes('motorola') || lower.includes('moto ')) {
    return 'Motorola';
  }
  if (lower.includes('asus') || lower.includes('zenfone') || lower.includes('rog phone')) {
    return 'Asus';
  }
  if (lower.includes('sony') || lower.includes('xperia')) {
    return 'Sony';
  }
  if (lower.includes('dyson')) {
    return 'Dyson';
  }
  return 'Смартфон';
}

export function loadQuickReceiveMemory(): Record<string, QuickReceiveMemoryRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(QUICK_RECEIVE_MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, QuickReceiveMemoryRecord> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const rec = val as Partial<QuickReceiveMemoryRecord>;
      const modelId = String(rec.modelId ?? '').trim();
      if (!modelId && !rec.modelName) continue;
      out[key] = {
        modelId,
        modelName: rec.modelName ? String(rec.modelName) : undefined,
        categoryId: String(rec.categoryId ?? '').trim(),
        lastPurchasePrice: Math.max(0, Number(rec.lastPurchasePrice) || 0),
        lastRetailPrice: Math.max(0, Number(rec.lastRetailPrice) || 0),
        storage: extractStorageFromText(rec.storage) || String(rec.storage ?? '').trim(),
        color: rec.color ? String(rec.color).trim() : undefined,
        updatedAt: String(rec.updatedAt ?? ''),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function lookupQuickReceiveMemoryByTac(rawImei: string): QuickReceiveMemoryRecord | null {
  const tac = extractTacFromImei(rawImei);
  if (!tac) return null;
  const store = loadQuickReceiveMemory();
  return store[tac] ?? null;
}

export function lookupQuickReceiveMemoryByModelId(
  modelId: string | null | undefined,
): QuickReceiveMemoryRecord | null {
  const cleanId = String(modelId ?? '').trim();
  if (!cleanId) return null;
  const store = loadQuickReceiveMemory();
  return store[`model:${cleanId}`] ?? null;
}

/**
 * Сохраняет самообучаемую память приёмки в `localStorage` (`stock_quick_receive_memory`):
 * - по первым 8 цифрам IMEI (`tac -> { modelId, categoryId, lastPurchasePrice, lastRetailPrice, storage }`)
 * - по `model:<modelId>` для мгновенного автозаполнения закупочной и розничной цены следующей коробки той же модели.
 */
export function saveQuickReceiveMemory(input: {
  imei?: string | null;
  modelId: string;
  modelName?: string;
  categoryId?: string | null;
  lastPurchasePrice?: number | null;
  lastRetailPrice?: number | null;
  storage?: string | null;
  color?: string | null;
}): void {
  if (typeof window === 'undefined') return;
  const cleanModelId = String(input.modelId ?? '').trim();
  const cleanModelName = String(input.modelName ?? '').trim();
  const storeKey = cleanModelId
    ? `model:${cleanModelId}`
    : cleanModelName
      ? `name:${cleanModelName.toLowerCase()}`
      : '';
  if (!storeKey) return;

  try {
    const store = loadQuickReceiveMemory();
    const prevModelRec = store[storeKey];
    const purchase =
      input.lastPurchasePrice != null && Number(input.lastPurchasePrice) > 0
        ? Number(input.lastPurchasePrice)
        : (prevModelRec?.lastPurchasePrice ?? 0);
    const retail =
      input.lastRetailPrice != null && Number(input.lastRetailPrice) > 0
        ? Number(input.lastRetailPrice)
        : (prevModelRec?.lastRetailPrice ?? 0);
    const normalizedStorage =
      extractStorageFromText(input.storage) ||
      extractStorageFromText(input.modelName) ||
      prevModelRec?.storage ||
      '';
    const cleanCategoryId = String(input.categoryId ?? prevModelRec?.categoryId ?? '').trim();
    const cleanColor =
      String(input.color ?? '').trim() ||
      extractColorFromText(input.modelName) ||
      prevModelRec?.color ||
      undefined;
    const nowIso = new Date().toISOString();

    const record: QuickReceiveMemoryRecord = {
      modelId: cleanModelId,
      modelName: cleanModelName || prevModelRec?.modelName,
      categoryId: cleanCategoryId,
      lastPurchasePrice: purchase,
      lastRetailPrice: retail,
      storage: normalizedStorage,
      color: cleanColor,
      updatedAt: nowIso,
    };

    store[storeKey] = record;

    const tac = input.imei ? extractTacFromImei(input.imei) : null;
    if (tac) {
      store[tac] = record;
    }

    window.localStorage.setItem(QUICK_RECEIVE_MEMORY_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }

  if (input.imei && cleanModelName) {
    rememberCustomTacModel(input.imei, {
      modelId: cleanModelId || undefined,
      modelName: cleanModelName,
      categoryId: input.categoryId ?? undefined,
      storage: input.storage ?? undefined,
      color: input.color ?? undefined,
    });
  }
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
        categoryId: rec.categoryId ? String(rec.categoryId) : undefined,
        storage: rec.storage ? String(rec.storage) : undefined,
        color: rec.color ? String(rec.color) : undefined,
        updatedAt: String(rec.updatedAt || ''),
      };
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Определяет бренд и модель устройства по первым 8 цифрам IMEI (TAC).
 * Приоритет:
 * 1) `stock_quick_receive_memory` (с последними ценами закупки/розницы, категорией и памятью);
 * 2) `stock_custom_tac_map` и `crm_learned_tac_map_v1`;
 * 3) Серверная история приёмок магазина `public.device_hints` из PostgreSQL;
 * 4) Курируемый словарь `tacDatabase.json` + `BUILTIN_TAC_DICTIONARY`;
 * 5) Полный справочник GSMA TAC (`tacGsmaPacked.json` — 78 000+ реальных TAC).
 */
export function lookupTacModel(imei: string): TacLookupResult | null {
  const tac = extractTacFromImei(imei);
  if (!tac) return null;

  const quickMem = lookupQuickReceiveMemoryByTac(tac);
  if (quickMem && (quickMem.modelId || quickMem.modelName)) {
    const modelLabel = quickMem.modelName || '';
    return {
      tac,
      brand: inferBrandFromModelName(modelLabel),
      model: modelLabel,
      source: 'custom',
      customModelId: quickMem.modelId || undefined,
      customCategoryId: quickMem.categoryId || undefined,
      lastPurchasePrice: quickMem.lastPurchasePrice,
      lastRetailPrice: quickMem.lastRetailPrice,
      storage: quickMem.storage || undefined,
      color: quickMem.color,
    };
  }

  const customMap = loadCustomTacMap();
  const customHit = customMap[tac];
  if (customHit) {
    return {
      tac,
      brand: customHit.brand,
      model: customHit.modelName,
      source: 'custom',
      customModelId: customHit.modelId,
      customCategoryId: customHit.categoryId,
      storage: customHit.storage,
      color: customHit.color,
    };
  }

  if (typeof window !== 'undefined') {
    try {
      const learnedRaw = window.localStorage.getItem('crm_learned_tac_map_v1');
      if (learnedRaw) {
        const learnedMap = JSON.parse(learnedRaw) as Record<
          string,
          {
            modelName?: string;
            brand?: string;
            modelId?: string;
            categoryId?: string;
            storage?: string;
            color?: string;
            lastPurchasePrice?: number;
            lastRetailPrice?: number;
          }
        >;
        const learnedHit = learnedMap?.[tac];
        if (learnedHit?.modelName) {
          return {
            tac,
            brand: learnedHit.brand || inferBrandFromModelName(learnedHit.modelName),
            model: learnedHit.modelName,
            source: 'custom',
            customModelId: learnedHit.modelId || undefined,
            customCategoryId: learnedHit.categoryId || undefined,
            lastPurchasePrice: learnedHit.lastPurchasePrice,
            lastRetailPrice: learnedHit.lastRetailPrice,
            storage: learnedHit.storage || undefined,
            color: learnedHit.color || undefined,
          };
        }
      }
    } catch {
      // ignore invalid localStorage JSON
    }
  }

  const serverHint = serverTacHintsMap.get(tac);
  if (serverHint) {
    return {
      tac,
      brand: serverHint.brand,
      model: serverHint.modelName,
      source: 'custom',
      customModelId: serverHint.modelId,
      storage: serverHint.storage,
      color: serverHint.color,
    };
  }

  const expandedJsonMap = rawExpandedTacJson as Readonly<
    Record<string, { brand: string; model: string }>
  >;
  const expandedHit = expandedJsonMap[tac];
  if (expandedHit) {
    return {
      tac,
      brand: expandedHit.brand,
      model: expandedHit.model,
      source: 'builtin',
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

  const gsmaHit = unpackedGsmaTacMap?.get(tac);
  if (gsmaHit) {
    return {
      tac,
      brand: gsmaHit.brand,
      model: gsmaHit.model,
      source: 'builtin',
    };
  }

  return null;
}

export function rememberCustomTacModel(
  imei: string,
  payload: {
    modelName: string;
    modelId?: string | null;
    categoryId?: string | null;
    storage?: string | null;
    color?: string | null;
    brand?: string;
  },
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
      categoryId: payload.categoryId ? String(payload.categoryId) : current[tac]?.categoryId,
      storage: payload.storage ? String(payload.storage) : current[tac]?.storage,
      color: payload.color ? String(payload.color) : current[tac]?.color,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(CUSTOM_TAC_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore storage quota errors
  }
}

export function formatSuggestedTacProductName(hit: {
  brand: string;
  model: string;
}): string {
  const trimmedModel = String(hit.model ?? '').trim();
  const trimmedBrand = String(hit.brand ?? '').trim();
  if (!trimmedModel) return trimmedBrand;
  const lowerModel = trimmedModel.toLowerCase();
  const lowerBrand = trimmedBrand.toLowerCase();
  if (
    (lowerBrand && lowerModel.startsWith(lowerBrand)) ||
    lowerModel.startsWith('iphone') ||
    lowerModel.startsWith('ipad') ||
    lowerModel.startsWith('airpods') ||
    lowerModel.startsWith('redmi') ||
    lowerModel.startsWith('poco')
  ) {
    return trimmedModel;
  }
  if (trimmedBrand === 'Apple' && lowerModel.startsWith('watch')) {
    return `Apple ${trimmedModel}`;
  }
  if (trimmedBrand === 'Samsung' && lowerModel.startsWith('galaxy')) {
    return `Samsung ${trimmedModel}`;
  }
  return trimmedBrand ? `${trimmedBrand} ${trimmedModel}`.trim() : trimmedModel;
}

const NOISE_TOKENS = new Set([
  'смартфон',
  'телефон',
  'мобильный',
  'сотовый',
  'apple',
  'ростест',
  'eac',
  'global',
  'глобал',
  'dual',
  'sim',
  'esim',
  'nano',
  '5g',
  '4g',
  'lte',
  'новый',
  'бу',
]);

function stripColorPhrases(raw: string): string {
  let out = raw;
  for (const entry of KNOWN_COLOR_PATTERNS) {
    out = out.replace(new RegExp(entry.pattern.source, 'giu'), ' ');
  }
  return out.replace(/(?:^|\s)(?:титан[а-яё]*|titanium)(?:$|\s)/giu, ' ');
}

function normalizeGenerationAliases(raw: string): string {
  return raw
    .replace(/\biphone\s+se\s*(?:\(?\s*(?:2nd|2-го)\s*(?:gen|поколения)?\s*\)?|(?<![a-zа-яё0-9])2020(?![a-zа-яё0-9]))/giu, 'iphone se 2020')
    .replace(/\biphone\s+se\s*(?:\(?\s*(?:3rd|3-го)\s*(?:gen|поколения)?\s*\)?|(?<![a-zа-яё0-9])2022(?![a-zа-яё0-9]))/giu, 'iphone se 2022')
    .replace(/\bz\s*fold(\d+)\b/giu, 'z fold $1')
    .replace(/\bz\s*flip(\d+)\b/giu, 'z flip $1');
}

function normalizeModelCore(raw: string, stripColors = false): string {
  let prepared = normalizeGenerationAliases(
    raw
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/б\/у/g, ' бу ')
      .replace(/\+/g, ' plus '),
  )
    .replace(/(?:^|[\s,(])\d{1,2}\s*\/\s*(?:64|128|256|512|1024)\s*(?:gb|гб)?(?=$|[\s,)])/giu, ' ')
    .replace(/(?:^|[\s/,(\-_])(?:64|128|256|512|1024)\s*(?:gb|гб)(?=$|[\s/,)\-_])/giu, ' ')
    .replace(/(?:^|[\s/,(\-_])1\s*(?:tb|тб)(?=$|[\s/,)\-_])/giu, ' ');

  if (stripColors) {
    prepared = stripColorPhrases(prepared);
  }

  const tokens = prepared
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !NOISE_TOKENS.has(tok));

  return tokens.join(' ');
}

const VARIANT_MODIFIERS = ['pro', 'max', 'plus', 'mini', 'ultra', 'fe', 'note', 'se', 'air', 'edge'] as const;

function hasWordToken(normalizedCore: string, token: string): boolean {
  return new RegExp(`(?:^|\\s)${token}(?:$|\\s)`, 'i').test(normalizedCore);
}

function extractModelNumbers(normalizedCore: string): string[] {
  const matches = normalizedCore.match(/\b(?:[sa]\d{2}|202[02]|\d{1,2}[a-z]?)\b/gi);
  return matches ? matches.map((m) => m.toLowerCase()) : [];
}

function passesStrictVariantParity(targetCore: string, candidateCore: string): boolean {
  for (const mod of VARIANT_MODIFIERS) {
    if (hasWordToken(targetCore, mod) !== hasWordToken(candidateCore, mod)) {
      return false;
    }
  }
  const targetNums = extractModelNumbers(targetCore);
  if (targetNums.length > 0) {
    const candidateNums = new Set(extractModelNumbers(candidateCore));
    for (const num of targetNums) {
      if (!candidateNums.has(num)) return false;
    }
  }
  return true;
}

/**
 * Ищет подходящую модель в каталоге CRM по результату TAC-поиска с использованием `fuse.js`:
 * 1) по сохранённому `customModelId`;
 * 2) по нормализованному совпадению (без `Apple`, `Смартфон`, памяти и цвета);
 * 3) через нечёткий поиск `Fuse` со строгой проверкой модификаторов (`Pro` vs `Pro Max`, `Plus`, `Ultra`, поколение).
 */
/**
 * Возвращает ТОЛЬКО реальные серийные устройства каталога, соответствующие модели из базы IMEI (TAC).
 * Жёстко отсекает любые аксессуары («Защитное стекло Remax iPhone 15 Pro Max», чехлы, кабели, запчасти),
 * несерийные товары (`trackSerial === false`) и категории аксессуаров (`isDevice === false` / «Стекла»).
 */
export function findMatchingSerializedDeviceProducts<
  T extends { id: string; name: string; trackSerial?: boolean; categoryId?: string },
>(
  hit: TacLookupResult,
  products: readonly T[],
  categories: ReadonlyArray<{ id: string; name: string; isDevice?: boolean }> = [],
): T[] {
  if (products.length === 0) return [];

  const categoryById = new Map(categories.map((c) => [String(c.id), c]));
  const hasExplicitDeviceCategories = categories.some((c) => c.isDevice === true);

  const targetIsAccessory = isAccessoryOrSparePartName(hit.model);
  const isEligibleDeviceProduct = (product: T): boolean => {
    if (targetIsAccessory) return true;
    if (product.trackSerial === false) return false;
    if (isAccessoryOrSparePartName(product.name)) return false;
    if (product.categoryId && categoryById.size > 0) {
      const cat = categoryById.get(String(product.categoryId));
      if (cat) {
        if (isAccessoryOrSparePartName(cat.name)) return false;
        if (hasExplicitDeviceCategories && cat.isDevice === false) return false;
      }
    }
    return true;
  };

  if (hit.customModelId) {
    const targetId = String(hit.customModelId);
    const byId = products.find((p) => String(p.id) === targetId && isEligibleDeviceProduct(p));
    if (byId) return [byId];
  }

  const targetCore = normalizeModelCore(hit.model || formatSuggestedTacProductName(hit), true);
  if (!targetCore) return [];

  const targetWithoutGalaxy = targetCore.replace(/\bgalaxy\b/g, '').replace(/\s+/g, ' ').trim();
  const brandLower = String(hit.brand ?? '').trim().toLowerCase();
  const targetWithBrand =
    brandLower && !targetCore.startsWith(brandLower) ? `${brandLower} ${targetCore}` : targetCore;

  const eligibleIndexed = products
    .filter(isEligibleDeviceProduct)
    .map((product) => ({
      product,
      core: normalizeModelCore(product.name, true),
    }));

  if (eligibleIndexed.length === 0) return [];

  // Строгое равенство очищенного ядра модели (исключает чужие префиксы брендов аксессуаров вроде "remax iphone 15 pro max")
  const exactCoreMatches = eligibleIndexed.filter(
    (entry) =>
      passesStrictVariantParity(targetCore, entry.core) &&
      (entry.core === targetCore ||
        entry.core === targetWithBrand ||
        (targetWithoutGalaxy.length >= 2 &&
          (entry.core === targetWithoutGalaxy ||
            entry.core === `${brandLower} ${targetWithoutGalaxy}`.trim()))),
  );

  const preferredStorage = hit.storage ? extractStorageFromText(hit.storage) : '';
  const preferredColor = hit.color ? hit.color.trim().toLowerCase() : '';

  const sortMatches = (list: Array<{ product: T; core: string }>): T[] =>
    [...list]
      .sort((a, b) => {
        if (preferredStorage) {
          const aHasStorage = extractStorageFromText(a.product.name) === preferredStorage ? 0 : 1;
          const bHasStorage = extractStorageFromText(b.product.name) === preferredStorage ? 0 : 1;
          if (aHasStorage !== bHasStorage) return aHasStorage - bHasStorage;
        }
        if (preferredColor) {
          const aCol = extractColorFromText(a.product.name).toLowerCase();
          const bCol = extractColorFromText(b.product.name).toLowerCase();
          const aHasColor =
            a.product.name.toLowerCase().includes(preferredColor) || aCol === preferredColor ? 0 : 1;
          const bHasColor =
            b.product.name.toLowerCase().includes(preferredColor) || bCol === preferredColor ? 0 : 1;
          if (aHasColor !== bHasColor) return aHasColor - bHasColor;
        }
        const aSerial = a.product.trackSerial === true ? 0 : 1;
        const bSerial = b.product.trackSerial === true ? 0 : 1;
        if (aSerial !== bSerial) return aSerial - bSerial;
        return a.product.name.length - b.product.name.length;
      })
      .map((e) => e.product);

  if (exactCoreMatches.length > 0) {
    return sortMatches(exactCoreMatches);
  }

  // Строгий нечёткий fallback только среди серийных устройств с тем же набором модификаторов и близкой длиной ядра
  const parityPool = eligibleIndexed.filter(
    (entry) =>
      passesStrictVariantParity(targetCore, entry.core) &&
      Math.abs(entry.core.split(/\s+/).length - targetCore.split(/\s+/).length) <= 1,
  );
  if (parityPool.length === 0) return [];

  const fuse = new Fuse(parityPool, {
    keys: ['core'],
    threshold: 0.24,
    ignoreLocation: true,
    includeScore: true,
  });

  const fuseHits = fuse.search(targetCore);
  if (fuseHits.length === 0 && targetWithoutGalaxy) {
    const altHits = fuse.search(targetWithoutGalaxy);
    return altHits.map((h) => h.item.product);
  }

  return fuseHits.map((h) => h.item.product);
}

export function findCatalogProductForTac<
  T extends { id: string; name: string; trackSerial?: boolean; categoryId?: string },
>(
  hit: TacLookupResult,
  products: readonly T[],
  categories: ReadonlyArray<{ id: string; name: string; isDevice?: boolean }> = [],
): T | null {
  const matches = findMatchingSerializedDeviceProducts(hit, products, categories);
  return matches[0] ?? null;
}

/**
 * При клике на чипс памяти (`64 | 128 | 256 | 512 | 1TB`) ищет соседнюю карточку той же модели
 * в каталоге с выбранным объёмом памяти, чтобы автоматически переключить SKU и розничную цену.
 */
export function findSiblingProductForStorage<
  T extends { id: string; name: string; categoryId?: string },
>(currentProduct: T | null, targetStorage: string, products: readonly T[]): T | null {
  if (!currentProduct) return null;
  const canonicalTarget = extractStorageFromText(targetStorage);
  if (!canonicalTarget) return null;

  if (extractStorageFromText(currentProduct.name) === canonicalTarget) {
    return currentProduct;
  }

  const baseWithColor = normalizeModelCore(currentProduct.name, false);
  const baseDeviceOnly = normalizeModelCore(currentProduct.name, true);
  if (!baseDeviceOnly) return null;

  // 1. Сначала ищем ту же модель и ТОТ ЖЕ цвет с новым объёмом памяти
  const sameColorMatch = products.find((candidate) => {
    if (String(candidate.id) === String(currentProduct.id)) return false;
    if (extractStorageFromText(candidate.name) !== canonicalTarget) return false;
    const candWithColor = normalizeModelCore(candidate.name, false);
    return (
      candWithColor === baseWithColor &&
      passesStrictVariantParity(baseWithColor, candWithColor)
    );
  });
  if (sameColorMatch) return sameColorMatch;

  // 2. Иначе любую карточку этой же базовой модели с выбранной памятью (без ложных Pro vs Pro Max)
  const sameModelMatch = products.find((candidate) => {
    if (String(candidate.id) === String(currentProduct.id)) return false;
    if (extractStorageFromText(candidate.name) !== canonicalTarget) return false;
    const candDeviceOnly = normalizeModelCore(candidate.name, true);
    return (
      candDeviceOnly === baseDeviceOnly &&
      passesStrictVariantParity(baseDeviceOnly, candDeviceOnly)
    );
  });

  return sameModelMatch ?? null;
}

export interface InferredReceivingPreset {
  trackingType: 'imei' | 'serial' | 'quantity';
  matchedCategoryId: string | null;
  reasonLabel: string;
}

/**
 * Подбирает наиболее точную категорию склада для распознанного устройства с учётом бренда,
 * типа устройства (смартфон / планшет / часы) и состояния (`new` vs `used` / `Б/У`).
 */
type DeviceProductFamily =
  | 'iphone'
  | 'ipad'
  | 'mac'
  | 'watch'
  | 'airpods'
  | 'dyson'
  | 'console'
  | 'audio'
  | 'phone'
  | 'tablet'
  | 'laptop'
  | 'other';

function detectDeviceProductFamily(rawText: string): DeviceProductFamily {
  const lower = rawText.toLowerCase().replace(/ё/g, 'е');
  if (/\biphone\b|айфон/iu.test(lower)) return 'iphone';
  if (/\bipad\b|айпад/iu.test(lower)) return 'ipad';
  if (/\bmacbook\b|\bimac\b|\bmac\s*(?:mini|studio|pro)\b|макбук/iu.test(lower)) return 'mac';
  if (/\bwatch\b|(?<![а-яa-z])час[ыао]/iu.test(lower)) return 'watch';
  if (/\bairpods\b|\bearpods\b/iu.test(lower)) return 'airpods';
  if (/\bdyson\b|дайсон|\bairwrap\b|\bsupersonic\b|\bairstrait\b/iu.test(lower)) return 'dyson';
  if (/playstation|\bps[45]\b|\bxbox\b|\bnintendo\b|steam\s*deck|консол|приставк/iu.test(lower)) {
    return 'console';
  }
  if (/\bbuds\b|наушник|гарнитур|marshall|\bjbl\b|freebuds|homepod|колонк/iu.test(lower)) {
    return 'audio';
  }
  if (/планшет|\btab\b|\bpad\b/iu.test(lower)) return 'tablet';
  if (/ноутбук|ультрабук/iu.test(lower)) return 'laptop';
  if (
    /смартфон|телефон|galaxy\s*[sazmf]|z\s*fold|z\s*flip|pixel|xiaomi|redmi|poco|realme|oneplus|honor|huawei|nothing|cmf|oppo|vivo|tecno|infinix|motorola|zenfone|xperia/iu.test(
      lower,
    )
  ) {
    return 'phone';
  }
  return 'other';
}

const SPECIFIC_FAMILY_SET = new Set<DeviceProductFamily>([
  'iphone',
  'ipad',
  'mac',
  'watch',
  'airpods',
  'dyson',
  'console',
]);

/**
 * Оценивает релевантность категории для конкретного распознанного устройства.
 * Строго блокирует ложные совпадения соседних поколений и модификаций
 * (например, категория «iPhone 16 Pro Max» получает -1 для «iPhone 15 Pro» или «iPhone 13»).
 */
function scoreCategoryForDeviceCandidate(
  cat: { id: string; name: string; isDevice?: boolean; isUsed?: boolean },
  deviceInfo: {
    devCore: string;
    devNums: string[];
    devMods: string[];
    devFamily: DeviceProductFamily;
    brandLower: string;
  },
): number {
  const rawCatLower = cat.name.toLowerCase().replace(/ё/g, 'е').trim();
  if (!rawCatLower) return -1;

  const cleanedCatText = rawCatLower
    .replace(/(?<![a-zа-я0-9])б\/?у(?![a-zа-я0-9])|trade[\s-]*in|комисси[а-я]*/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const catFamily = detectDeviceProductFamily(cleanedCatText);
  const catCore = normalizeModelCore(cleanedCatText, true);
  const catNums = extractModelNumbers(catCore);
  const catMods = VARIANT_MODIFIERS.filter((m) => hasWordToken(catCore, m));
  const isSeriesUmbrella = /сери[яи]|линейк[аи]/iu.test(cleanedCatText);

  // 1. Защита от пересечения продуктовых семейств (iPhone не может попасть в iPad / Watch / AirPods / Dyson)
  if (SPECIFIC_FAMILY_SET.has(catFamily) && catFamily !== deviceInfo.devFamily) {
    return -1;
  }
  if (catFamily === 'tablet' && deviceInfo.devFamily !== 'ipad' && deviceInfo.devFamily !== 'tablet') {
    return -1;
  }
  if (catFamily === 'laptop' && deviceInfo.devFamily !== 'mac' && deviceInfo.devFamily !== 'laptop') {
    return -1;
  }
  if (catFamily === 'audio' && deviceInfo.devFamily !== 'airpods' && deviceInfo.devFamily !== 'audio') {
    return -1;
  }
  if (
    catFamily === 'phone' &&
    deviceInfo.devFamily !== 'iphone' &&
    deviceInfo.devFamily !== 'phone' &&
    deviceInfo.devFamily !== 'other'
  ) {
    return -1;
  }

  // 2. Защита от чужих брендов в названии категории
  const catBrand = inferBrandFromModelName(cleanedCatText).toLowerCase();
  if (
    catBrand &&
    catBrand !== 'смартфон' &&
    deviceInfo.brandLower &&
    deviceInfo.brandLower !== 'смартфон' &&
    catBrand !== deviceInfo.brandLower
  ) {
    return -1;
  }

  // 3. Строгая проверка поколений и модификаторов (блокирует баг «iPhone 16 Pro Max» по .includes('iphone'))
  if (catNums.length > 0) {
    if (deviceInfo.devNums.length === 0) return -1;
    if (!catNums.every((n) => deviceInfo.devNums.includes(n))) return -1;
    if (!isSeriesUmbrella) {
      if (
        catMods.length !== deviceInfo.devMods.length ||
        !catMods.every((m) => deviceInfo.devMods.includes(m))
      ) {
        return -1;
      }
    }
  } else if (catMods.length > 0) {
    // Например, категория «iPad Pro» или «AirPods Max» без номера поколения
    if (!catMods.every((m) => deviceInfo.devMods.includes(m))) {
      return -1;
    }
  }

  const deviceBonus = cat.isDevice === true ? 3 : 0;

  // Tier 1: Точное совпадение модельной категории (например, «iPhone 15 Pro» -> «iPhone 15 Pro»)
  if (catNums.length > 0) {
    const exactFamilyHit =
      catFamily === deviceInfo.devFamily ||
      (deviceInfo.brandLower && cleanedCatText.includes(deviceInfo.brandLower)) ||
      (catCore.length > 0 && deviceInfo.devCore.includes(catCore));
    if (exactFamilyHit) {
      return 130 + catMods.length * 4 + deviceBonus;
    }
  }

  // Tier 2: Точное совпадение подсемейства с модификатором (например, «iPad Pro», «MacBook Air»)
  if (catMods.length > 0 && catFamily === deviceInfo.devFamily) {
    return 105 + catMods.length * 3 + deviceBonus;
  }

  // Tier 3: Семейство или бренд без конфликтующего номера модели («iPhone», «AirPods», «Dyson», «Смартфоны Apple»)
  if (SPECIFIC_FAMILY_SET.has(deviceInfo.devFamily) && catFamily === deviceInfo.devFamily) {
    return 92 + deviceBonus;
  }
  if (deviceInfo.devFamily === 'airpods' && catFamily === 'audio') {
    return 82 + deviceBonus;
  }
  if (deviceInfo.devFamily === 'ipad' && catFamily === 'tablet') {
    return 82 + deviceBonus;
  }
  if (deviceInfo.devFamily === 'mac' && catFamily === 'laptop') {
    return 82 + deviceBonus;
  }
  if (
    deviceInfo.brandLower &&
    deviceInfo.brandLower !== 'смартфон' &&
    cleanedCatText.includes(deviceInfo.brandLower)
  ) {
    if (
      (deviceInfo.devFamily === 'iphone' || deviceInfo.devFamily === 'phone') &&
      /смартфон|телефон|^apple$|^samsung$|^xiaomi$|^google$/iu.test(cleanedCatText)
    ) {
      return 84 + deviceBonus;
    }
    if (cleanedCatText === deviceInfo.brandLower) {
      return 78 + deviceBonus;
    }
  }

  // Tier 4: Общая категория («Смартфоны», «Б/У Смартфоны», «Телефоны», «Планшеты», «Ноутбуки», «Наушники»)
  if (
    (deviceInfo.devFamily === 'iphone' || deviceInfo.devFamily === 'phone') &&
    catFamily === 'phone' &&
    (!catBrand || catBrand === 'смартфон')
  ) {
    return 55 + deviceBonus;
  }
  if (deviceInfo.devFamily === 'audio' && catFamily === 'audio') {
    return 65 + deviceBonus;
  }
  if (deviceInfo.devFamily === 'tablet' && catFamily === 'tablet') {
    return 65 + deviceBonus;
  }
  if (deviceInfo.devFamily === 'laptop' && catFamily === 'laptop') {
    return 65 + deviceBonus;
  }

  return -1;
}

export function resolveBestCategoryForDevice(params: {
  brand?: string | null;
  modelName?: string | null;
  condition?: 'new' | 'used';
  categories: ReadonlyArray<{ id: string; name: string; isDevice?: boolean; isUsed?: boolean }>;
}): string | null {
  const { brand, modelName, condition = 'new', categories } = params;
  if (categories.length === 0) return null;

  const cleanModel = String(modelName ?? '').trim();
  const cleanBrand = String(brand ?? '').trim();
  // Пока устройство не выбрано и не отсканировано — категория строго пустая (null)
  if (!cleanModel && !cleanBrand) return null;

  // 1. Жёстко исключаем категории аксессуаров («Стекла», «Чехлы на iPhone», «Зарядки», «Запчасти», «Услуги»)
  const nonAccessoryCategories = categories.filter((c) => !isAccessoryOrSparePartName(c.name));
  if (nonAccessoryCategories.length === 0) return null;

  const fullText = `${cleanBrand} ${cleanModel}`.trim();
  const devFamily = detectDeviceProductFamily(fullText);
  const devCore = normalizeModelCore(fullText, true);
  const devNums = extractModelNumbers(devCore);
  const devMods = VARIANT_MODIFIERS.filter((m) => hasWordToken(devCore, m));
  const brandLower = (cleanBrand || inferBrandFromModelName(cleanModel)).trim().toLowerCase();

  // Для телефонов/планшетов при наличии явных isDevice-категорий отдаём им приоритет,
  // но для AirPods / Dyson / аудио / консолей не отбрасываем категории с isDevice = false
  const explicitDevices = nonAccessoryCategories.filter((c) => c.isDevice === true);
  const candidateCategories =
    explicitDevices.length > 0 && (devFamily === 'iphone' || devFamily === 'phone')
      ? explicitDevices
      : nonAccessoryCategories;

  const isUsedCat = (c: { name: string; isUsed?: boolean }) =>
    Boolean(c.isUsed) || /(?<![a-zа-яё0-9])б\/?у(?![a-zа-яё0-9])|trade[\s-]*in|комисси/iu.test(c.name);

  const preferredPool =
    condition === 'used'
      ? candidateCategories.filter((c) => isUsedCat(c))
      : candidateCategories.filter((c) => !isUsedCat(c));

  const pools =
    preferredPool.length > 0 && preferredPool.length !== candidateCategories.length
      ? [preferredPool, candidateCategories]
      : [candidateCategories];

  const deviceInfo = { devCore, devNums, devMods, devFamily, brandLower };

  for (const pool of pools) {
    let bestId: string | null = null;
    let bestScore = 0;
    for (const cat of pool) {
      const score = scoreCategoryForDeviceCandidate(cat, deviceInfo);
      if (score > bestScore) {
        bestScore = score;
        bestId = String(cat.id);
      }
    }
    if (bestId && bestScore > 0) {
      return bestId;
    }
  }

  return null;
}

/**
 * Автоматически определяет оптимальный тип учёта (IMEI / S/N / Кол-во) и подходящую категорию
 * по свободно введённому названию товара (например, «наушники samsung buds4 pro» -> Кол-во).
 */
export function inferReceivingPresetFromName(
  rawName: string,
  categories: ReadonlyArray<{ id: string; name: string }> = [],
): InferredReceivingPreset | null {
  const lower = String(rawName ?? '').trim().toLowerCase();
  if (lower.length < 3) return null;

  const findCat = (keywords: string[]): string | null => {
    for (const kw of keywords) {
      const hit = categories.find((c) => c.name.toLowerCase().includes(kw));
      if (hit) return String(hit.id);
    }
    return null;
  };

  // 1. Наушники и персональное аудио -> по умолчанию «По кол-ву» (не требуют 15-значного IMEI)
  if (
    lower.includes('buds') ||
    lower.includes('наушник') ||
    lower.includes('гарнитур') ||
    lower.includes('airpods') ||
    lower.includes('earpods') ||
    lower.includes('marshall') ||
    lower.includes('jbl') ||
    lower.includes('freebuds')
  ) {
    return {
      trackingType: 'quantity',
      matchedCategoryId:
        resolveBestCategoryForDevice({
          brand: inferBrandFromModelName(rawName),
          modelName: rawName,
          condition: 'new',
          categories,
        }) ?? findCat(['наушник', 'аудио', 'аксессуар']),
      reasonLabel: 'Наушники / аудио — учёт по количеству (без 15-значного IMEI)',
    };
  }

  // 2. Чехлы, стёкла, зарядки, кабели, ремешки, аксессуары -> «По кол-ву»
  if (
    lower.includes('чехол') ||
    lower.includes('чехл') ||
    /\bcase\b/i.test(lower) ||
    lower.includes('стекл') ||
    lower.includes('пленк') ||
    lower.includes('плёнк') ||
    lower.includes('кабел') ||
    lower.includes('шнур') ||
    lower.includes('адаптер') ||
    lower.includes('заряд') ||
    lower.includes('блок питан') ||
    /\b\d{2,3}\s*w\b/i.test(lower) ||
    lower.includes('magsafe') ||
    lower.includes('powerbank') ||
    lower.includes('повербанк') ||
    lower.includes('ремеш') ||
    lower.includes('держател') ||
    lower.includes('стилус') ||
    lower.includes('pencil') ||
    lower.includes('airtag') ||
    lower.includes('переходник') ||
    lower.includes('аксессуар')
  ) {
    const catId =
      (lower.includes('адаптер') || lower.includes('заряд') || /\b\d{2,3}\s*w\b/i.test(lower)
        ? findCat(['заряд', 'кабел', 'питани', 'аксессуар'])
        : null) ||
      (lower.includes('чехол') || lower.includes('стекл') || lower.includes('пленк') || lower.includes('плёнк')
        ? findCat(['чехл', 'чехол', 'стекл', 'аксессуар'])
        : null) ||
      findCat(['аксессуар']);
    return {
      trackingType: 'quantity',
      matchedCategoryId: catId,
      reasonLabel: 'Аксессуар — учёт по количеству',
    };
  }

  // 3. Ноутбуки, часы, стайлеры Dyson, приставки, планшеты, колонки -> «По S/N»
  if (
    lower.includes('macbook') ||
    lower.includes('ноутбук') ||
    lower.includes('imac') ||
    lower.includes('mac mini') ||
    lower.includes('watch') ||
    lower.includes('часы') ||
    lower.includes('dyson') ||
    lower.includes('стайлер') ||
    lower.includes('фен') ||
    lower.includes('playstation') ||
    lower.includes('ps5') ||
    lower.includes('xbox') ||
    lower.includes('nintendo') ||
    lower.includes('steam deck') ||
    lower.includes('колонк') ||
    lower.includes('станци') ||
    lower.includes('homepod') ||
    lower.includes('ipad') ||
    lower.includes('планшет')
  ) {
    const catId =
      resolveBestCategoryForDevice({
        brand: inferBrandFromModelName(rawName),
        modelName: rawName,
        condition: 'new',
        categories,
      }) ||
      findCat(['гаджет', 'устройств']);
    return {
      trackingType: 'serial',
      matchedCategoryId: catId,
      reasonLabel: 'Устройство без SIM — учёт по S/N (либо переключите на «Кол-во»)',
    };
  }

  // 4. Смартфоны -> «По IMEI»
  if (
    lower.includes('iphone') ||
    lower.includes('смартфон') ||
    lower.includes('galaxy s') ||
    lower.includes('galaxy a') ||
    lower.includes('galaxy z') ||
    lower.includes('galaxy m') ||
    lower.includes('z fold') ||
    lower.includes('z flip') ||
    lower.includes('xiaomi') ||
    lower.includes('redmi') ||
    lower.includes('poco') ||
    lower.includes('pixel') ||
    lower.includes('honor') ||
    lower.includes('huawei') ||
    lower.includes('realme') ||
    lower.includes('oneplus') ||
    lower.includes('nothing') ||
    lower.includes('cmf') ||
    lower.includes('oppo') ||
    lower.includes('vivo') ||
    lower.includes('tecno') ||
    lower.includes('infinix') ||
    lower.includes('motorola') ||
    lower.includes('zenfone') ||
    lower.includes('rog phone') ||
    lower.includes('xperia')
  ) {
    return {
      trackingType: 'imei',
      matchedCategoryId: resolveBestCategoryForDevice({
        brand: inferBrandFromModelName(rawName),
        modelName: rawName,
        condition: 'new',
        categories,
      }),
      reasonLabel: 'Смартфон — учёт по 15-значному IMEI',
    };
  }

  return null;
}
