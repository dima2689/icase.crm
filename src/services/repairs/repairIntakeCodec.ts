import type { RepairCustomPartLine, RepairRecord } from '../../api/types';
import { pushCloudUiSetting } from '../cloudConfigSync';
import { fromKopeks, toKopeks } from '../../utils/format';

export interface RepairFaultGroup {
  readonly id: 'screen_body' | 'power' | 'audio_camera_comm' | 'special';
  readonly title: string;
  readonly chips: readonly string[];
}

export const WATER_DAMAGE_CHIP = 'После влаги' as const;
export const NO_POWER_FAULT_CHIP = 'Не включается' as const;
export const NO_POWER_CONDITION_CHIP = 'Не включается (проверка функций невозможна)' as const;
export const PASSCODE_NOT_PROVIDED_LABEL = 'Пароль не предоставлен' as const;
export const NO_SERIAL_PLACEHOLDER = 'БЕЗ S/N' as const;

export const REPAIR_FAULT_GROUPS: readonly RepairFaultGroup[] = [
  {
    id: 'screen_body',
    title: 'Экран / Корпус',
    chips: [
      'Разбит дисплей',
      'Полосы / нет изображения',
      'Разбита задняя крышка',
      'Разбито стекло камеры',
    ],
  },
  {
    id: 'power',
    title: 'Питание',
    chips: [
      'Замена АКБ / быстро садится',
      'Вздулся АКБ',
      'Не заряжается',
      NO_POWER_FAULT_CHIP,
    ],
  },
  {
    id: 'audio_camera_comm',
    title: 'Звук / Камеры / Связь',
    chips: [
      'Чистка / тихий динамик',
      'Не работает микрофон',
      'Не работает Face ID',
      'Камера / фокус',
      'Нет сети / Wi-Fi',
    ],
  },
  {
    id: 'special',
    title: 'Особое',
    chips: [WATER_DAMAGE_CHIP, 'Прошивка / забыт пароль'],
  },
] as const;

export const ALL_REPAIR_FAULT_CHIPS: readonly string[] = REPAIR_FAULT_GROUPS.flatMap(
  (group) => group.chips,
);

export const REPAIR_CONDITION_CHIPS = [
  'Царапины / потёртости',
  'Сколы / вмятины',
  'Следы вскрытия',
  NO_POWER_CONDITION_CHIP,
] as const;

export type RepairConditionChip = string;

export const REPAIR_KIT_CHIPS = [
  'Только устройство',
  'С чехлом',
  'С SIM',
  'С ЗУ/кабелем',
  'Коробка',
] as const;

export type RepairKitChip = string;

export interface RepairDueDatePreset {
  readonly id: string;
  readonly label: string;
  readonly offsetDays: number;
}

export const REPAIR_DUE_DATE_PRESETS: readonly RepairDueDatePreset[] = [
  { id: 'today_1_2h', label: 'Сегодня (1–2 ч)', offsetDays: 0 },
  { id: 'tomorrow', label: 'Завтра', offsetDays: 1 },
  { id: 'days_2_3', label: '2–3 дня', offsetDays: 2 },
  { id: 'diag_3d', label: 'Диагностика (до 3 дн.)', offsetDays: 3 },
] as const;

const LEGACY_KIT_SYNONYMS: Readonly<Record<string, string>> = {
  'только устройство': 'Только устройство',
  'с чехлом': 'С чехлом',
  чехол: 'С чехлом',
  'с sim': 'С SIM',
  'sim-лоток': 'С SIM',
  'сим-карта': 'С SIM',
  'с зу/кабелем': 'С ЗУ/кабелем',
  зарядка: 'С ЗУ/кабелем',
  кабель: 'С ЗУ/кабелем',
  коробка: 'Коробка',
};

function buildFaultChipMap(extraFaultChips?: readonly string[]): Map<string, string> {
  const map = new Map<string, string>(
    ALL_REPAIR_FAULT_CHIPS.map((chip) => [chip.toLowerCase(), chip]),
  );
  if (extraFaultChips) {
    for (const raw of extraFaultChips) {
      const clean = String(raw ?? '').trim();
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    }
  }
  return map;
}

function buildConditionChipMap(extraConditionChips?: readonly string[]): Map<string, string> {
  const map = new Map<string, string>(
    REPAIR_CONDITION_CHIPS.map((chip) => [chip.toLowerCase(), chip]),
  );
  if (extraConditionChips) {
    for (const raw of extraConditionChips) {
      const clean = String(raw ?? '').trim();
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    }
  }
  return map;
}

function buildKitChipMap(extraKitChips?: readonly string[]): Map<string, string> {
  const map = new Map<string, string>(Object.entries(LEGACY_KIT_SYNONYMS));
  if (extraKitChips) {
    for (const raw of extraKitChips) {
      const clean = String(raw ?? '').trim();
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    }
  }
  return map;
}

function splitSemicolonSegments(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split(/[;\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Разбирает строку описания неисправности (`problem`) на выбранные чипсы матрицы
 * (включая пользовательские чипсы из справочника) и произвольный пользовательский текст.
 */
export interface ParsedProblemField {
  selectedChips: string[];
  customNotes: string;
  hasWaterDamage: boolean;
  hasNoPowerSymptom: boolean;
}

export function parseProblemField(
  rawProblem: string | null | undefined,
  extraFaultChips?: readonly string[],
): ParsedProblemField {
  const faultMap = buildFaultChipMap(extraFaultChips);
  const segments = splitSemicolonSegments(rawProblem);
  const selectedChips: string[] = [];
  const seenChips = new Set<string>();
  const customParts: string[] = [];

  for (const segment of segments) {
    const matchedChip = faultMap.get(segment.toLowerCase());
    if (matchedChip) {
      if (!seenChips.has(matchedChip)) {
        seenChips.add(matchedChip);
        selectedChips.push(matchedChip);
      }
    } else {
      customParts.push(segment);
    }
  }

  const fullText = String(rawProblem ?? '');
  const hasWaterDamage =
    seenChips.has(WATER_DAMAGE_CHIP) ||
    /(?:после\s+влаг|попадани[ея]\s+влаг|утоплен|залит|жидкост|коррози)/iu.test(fullText);
  const hasNoPowerSymptom =
    seenChips.has(NO_POWER_FAULT_CHIP) || /не\s+включаетс/iu.test(fullText);

  return {
    selectedChips,
    customNotes: customParts.join('; '),
    hasWaterDamage,
    hasNoPowerSymptom,
  };
}

/**
 * Переключает чипс неисправности прямо внутри текста `problem`,
 * сохраняя порядок остальных чипсов и любой ручной текст мастера/приёмщика.
 */
export function toggleFaultChipInProblemText(
  currentProblemText: string,
  chipLabel: string,
  extraFaultChips?: readonly string[],
): string {
  const faultMap = buildFaultChipMap(extraFaultChips);
  const canonical = faultMap.get(chipLabel.trim().toLowerCase()) ?? chipLabel.trim();
  if (!canonical) return currentProblemText;

  const segments = splitSemicolonSegments(currentProblemText);
  const targetLower = canonical.toLowerCase();
  const exists = segments.some((seg) => seg.toLowerCase() === targetLower);

  const nextSegments = exists
    ? segments.filter((seg) => seg.toLowerCase() !== targetLower)
    : [...segments, canonical];

  return nextSegments.join('; ');
}

export function serializeProblemField(params: {
  selectedChips: readonly string[];
  customNotes?: string | null;
  extraFaultChips?: readonly string[];
}): string {
  const faultMap = buildFaultChipMap(params.extraFaultChips);
  const dedupedChips: string[] = [];
  const seen = new Set<string>();
  for (const chip of params.selectedChips) {
    const clean = chip.trim();
    if (!clean) continue;
    const canonical = faultMap.get(clean.toLowerCase()) ?? clean;
    if (!seen.has(canonical)) {
      seen.add(canonical);
      dedupedChips.push(canonical);
    }
  }

  const customSegments = splitSemicolonSegments(params.customNotes).filter((seg) => {
    const matched = faultMap.get(seg.toLowerCase());
    return !matched || !seen.has(matched);
  });

  return [...dedupedChips, ...customSegments].join('; ');
}

/**
 * Сериализация и парсинг поля `kit` (комплектация при приёме).
 */
export interface ParsedKitField {
  kitChips: RepairKitChip[];
  customKitNote: string;
}

export function parseKitField(
  rawKit: string | null | undefined,
  extraKitChips?: readonly string[],
): ParsedKitField {
  const text = String(rawKit ?? '').trim();
  if (!text) {
    return { kitChips: ['Только устройство'], customKitNote: '' };
  }

  const kitMap = buildKitChipMap(extraKitChips);
  const tokens = text
    .split(/[,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const kitChips: string[] = [];
  const seen = new Set<string>();
  const customParts: string[] = [];

  for (const tok of tokens) {
    const mapped = kitMap.get(tok.toLowerCase());
    if (mapped) {
      if (!seen.has(mapped)) {
        seen.add(mapped);
        kitChips.push(mapped);
      }
    } else {
      customParts.push(tok);
    }
  }

  if (kitChips.length > 1 && kitChips.includes('Только устройство')) {
    return {
      kitChips: kitChips.filter((c) => c !== 'Только устройство'),
      customKitNote: customParts.join(', '),
    };
  }

  return {
    kitChips: kitChips.length > 0 ? kitChips : customParts.length > 0 ? [] : ['Только устройство'],
    customKitNote: customParts.join(', '),
  };
}

export function toggleKitChipSelection(
  currentChips: readonly string[],
  nextChips: readonly string[],
  extraKitChips?: readonly string[],
): RepairKitChip[] {
  const allowedLower = new Set<string>(
    [...REPAIR_KIT_CHIPS, ...(extraKitChips ?? [])].map((c) => c.trim().toLowerCase()),
  );
  const validNext = nextChips
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && (extraKitChips !== undefined || allowedLower.has(c.toLowerCase())));

  if (
    validNext.includes('Только устройство') &&
    !currentChips.includes('Только устройство')
  ) {
    return ['Только устройство'];
  }
  if (validNext.length > 1 && validNext.includes('Только устройство')) {
    return validNext.filter((c) => c !== 'Только устройство');
  }
  return validNext.length > 0 ? validNext : ['Только устройство'];
}

export function serializeKitField(params: {
  kitChips: readonly string[];
  customKitNote?: string | null;
}): string {
  const cleanChips = params.kitChips
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  const custom = String(params.customKitNote ?? '')
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const effectiveChips =
    custom.length > 0 && cleanChips.length === 1 && cleanChips[0] === 'Только устройство'
      ? []
      : cleanChips;

  const combined = [...effectiveChips, ...custom];
  return combined.length > 0 ? combined.join(', ') : 'Только устройство';
}

/**
 * Сериализация и парсинг поля `devicePass` (код-пароль разблокировки / «Пароль не предоставлен»).
 */
export interface ParsedDevicePassField {
  passcode: string;
  passcodeNotProvided: boolean;
}

export function parseDevicePassField(rawPass: string | null | undefined): ParsedDevicePassField {
  const trimmed = String(rawPass ?? '').trim();
  if (!trimmed) {
    return { passcode: '', passcodeNotProvided: false };
  }
  if (
    trimmed.toLowerCase() === PASSCODE_NOT_PROVIDED_LABEL.toLowerCase() ||
    /^(?:нет\s+пароля|без\s+пароля|не\s+предоставлен)$/iu.test(trimmed)
  ) {
    return { passcode: '', passcodeNotProvided: true };
  }
  return { passcode: trimmed, passcodeNotProvided: false };
}

export function serializeDevicePassField(params: {
  passcode?: string | null;
  passcodeNotProvided?: boolean;
}): string {
  if (params.passcodeNotProvided) {
    return PASSCODE_NOT_PROVIDED_LABEL;
  }
  return String(params.passcode ?? '').trim();
}

/**
 * Сериализация и парсинг поля `appearance` (первичный осмотр, статус FMI, оценка запчастей,
 * предоплата и пресет срока готовности) в чисто читаемый русский текст без изменения схемы БД.
 */
export const REPAIR_SUPPLIERS_STORAGE_KEY = 'crm_repair_suppliers_v1';

export const DEFAULT_REPAIR_SUPPLIERS: readonly string[] = [
  'GreenSpark',
  'Профи (Sirius)',
  'Moba',
  'Таганский ряд',
  'Донор / Разбор',
] as const;

export function loadSavedRepairSuppliers(): string[] {
  if (typeof window === 'undefined') return [...DEFAULT_REPAIR_SUPPLIERS];
  try {
    const raw = window.localStorage.getItem(REPAIR_SUPPLIERS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_REPAIR_SUPPLIERS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_REPAIR_SUPPLIERS];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of [...parsed, ...DEFAULT_REPAIR_SUPPLIERS]) {
      const clean = String(item ?? '').trim();
      if (!clean || seen.has(clean.toLowerCase())) continue;
      seen.add(clean.toLowerCase());
      list.push(clean);
    }
    return list;
  } catch {
    return [...DEFAULT_REPAIR_SUPPLIERS];
  }
}

export function rememberRepairSupplier(name: string): string[] {
  const clean = String(name ?? '').trim();
  const current = loadSavedRepairSuppliers();
  if (!clean) return current;
  if (current.some((s) => s.toLowerCase() === clean.toLowerCase())) {
    return current;
  }
  const next = [clean, ...current].slice(0, 100);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(REPAIR_SUPPLIERS_STORAGE_KEY, JSON.stringify(next));
      pushCloudUiSetting('repair_suppliers', next);
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export function sanitizeCustomPartLines(
  raw: readonly RepairCustomPartLine[] | unknown,
): RepairCustomPartLine[] {
  if (!Array.isArray(raw)) return [];
  const out: RepairCustomPartLine[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = String(rec.name ?? '').trim();
    if (!name) continue;
    const id = String(rec.id ?? '').trim() || `cp-${i + 1}`;
    const supplier = String(rec.supplier ?? '').trim();
    const cost = fromKopeks(Math.max(0, toKopeks(Number(rec.cost) || 0)));
    const clientPrice = fromKopeks(Math.max(0, toKopeks(Number(rec.clientPrice) || 0)));
    const qty = Math.max(1, Math.min(999, Math.round(Number(rec.qty) || 1)));
    out.push({ id, name, supplier, cost, clientPrice, qty });
  }
  return out;
}

export function sumCustomPartsPurchaseCostRub(parts: readonly RepairCustomPartLine[]): number {
  const k = parts.reduce(
    (acc, p) => acc + Math.max(0, toKopeks(p.cost)) * Math.max(1, Number(p.qty) || 1),
    0,
  );
  return fromKopeks(k);
}

export function sumCustomPartsClientPriceRub(parts: readonly RepairCustomPartLine[]): number {
  const k = parts.reduce(
    (acc, p) => acc + Math.max(0, toKopeks(p.clientPrice)) * Math.max(1, Number(p.qty) || 1),
    0,
  );
  return fromKopeks(k);
}

interface InternalRepairMetaPayload {
  ec?: string;
  sid?: string;
  sn?: string;
  cp?: Array<{
    i: string;
    n: string;
    s?: string;
    c: number;
    p?: number;
    q?: number;
  }>;
}

export interface ParsedAppearanceField {
  conditionChips: RepairConditionChip[];
  customAppearanceNote: string;
  fmiDisabled: boolean;
  /** Сумма внешних запчастей для счёта клиента (₽) */
  partsCost: number;
  /** Закупочная себестоимость произвольных запчастей (₽) — вычитается из стоимости ремонта */
  customPartsPurchaseCost: number;
  /** Дополнительная цена произвольных запчастей для клиента (₽) */
  customPartsClientPrice: number;
  /** Список произвольно добавленных запчастей с поставщиком и себестоимостью */
  customParts: RepairCustomPartLine[];
  /** Дополнительный контакт клиента (второй телефон, контакт родственника, @telegram) */
  extraContact: string;
  /** Продавец / приёмщик, оформивший ремонт (для начисления % в ЗП) */
  sellerId: string | null;
  sellerName: string;
  prepayment: number;
  duePresetLabel: string;
  hasNoPowerInspection: boolean;
  /** Чистая строка осмотра для UI и печатного акта без внутренних финансовых тегов и себестоимости */
  cleanAppearanceSummary: string;
}

const FMI_TAG_RE = /\[\s*FMI\s*:\s*отключ[её]н\s*\]/giu;
const PARTS_TAG_RE = /\[\s*Запчасти\s*:\s*([\d\s]+(?:[.,]\d{1,2})?)\s*₽?\s*\]/iu;
const PREPAY_TAG_RE = /\[\s*Предоплата\s*:\s*([\d\s]+(?:[.,]\d{1,2})?)\s*₽?\s*\]/iu;
const DUE_PRESET_TAG_RE = /\[\s*Срок\s*:\s*([^\]]+?)\s*\]/iu;
const EXTRA_CONTACT_TAG_RE = /\[\s*Доп\.?\s*контакт\s*:\s*([^\]]+?)\s*\]/iu;
const META_COMMENT_RE = /<!--icase-rp:([\s\S]*?)-->/iu;

function parseMoneyTagAmount(rawNum: string | undefined): number {
  if (!rawNum) return 0;
  const normalized = rawNum.replace(/\s+/g, '').replace(',', '.');
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return fromKopeks(toKopeks(parsed));
}

export function parseAppearanceField(
  rawAppearance: string | null | undefined,
  extraConditionChips?: readonly string[],
): ParsedAppearanceField {
  const original = String(rawAppearance ?? '').trim();
  if (!original) {
    return {
      conditionChips: [],
      customAppearanceNote: '',
      fmiDisabled: false,
      partsCost: 0,
      customPartsPurchaseCost: 0,
      customPartsClientPrice: 0,
      customParts: [],
      extraContact: '',
      sellerId: null,
      sellerName: '',
      prepayment: 0,
      duePresetLabel: '',
      hasNoPowerInspection: false,
      cleanAppearanceSummary: '',
    };
  }

  const condMap = buildConditionChipMap(extraConditionChips);

  let metaExtraContact = '';
  let sellerId: string | null = null;
  let sellerName = '';
  let customParts: RepairCustomPartLine[] = [];

  const metaMatch = original.match(META_COMMENT_RE);
  if (metaMatch?.[1]) {
    try {
      const parsedMeta = JSON.parse(metaMatch[1]) as InternalRepairMetaPayload;
      if (parsedMeta && typeof parsedMeta === 'object') {
        if (typeof parsedMeta.ec === 'string') metaExtraContact = parsedMeta.ec.trim();
        if (typeof parsedMeta.sid === 'string' && parsedMeta.sid.trim()) {
          sellerId = parsedMeta.sid.trim();
        }
        if (typeof parsedMeta.sn === 'string') sellerName = parsedMeta.sn.trim();
        if (Array.isArray(parsedMeta.cp)) {
          customParts = sanitizeCustomPartLines(
            parsedMeta.cp.map((entry, idx) => ({
              id: entry.i || `cp-${idx + 1}`,
              name: entry.n || '',
              supplier: entry.s || '',
              cost: Number(entry.c) || 0,
              clientPrice: Number(entry.p) || 0,
              qty: Number(entry.q) || 1,
            })),
          );
        }
      }
    } catch {
      // ignore malformed comment tag
    }
  }

  const legacyContactMatch = original.match(EXTRA_CONTACT_TAG_RE);
  const extraContact = metaExtraContact || (legacyContactMatch?.[1]?.trim() ?? '');

  const fmiDisabled = FMI_TAG_RE.test(original);
  FMI_TAG_RE.lastIndex = 0;

  const partsMatch = original.match(PARTS_TAG_RE);
  const tagPartsCost = parseMoneyTagAmount(partsMatch?.[1]);

  const customPartsPurchaseCost = sumCustomPartsPurchaseCostRub(customParts);
  const customPartsClientPrice = sumCustomPartsClientPriceRub(customParts);
  const partsCost = fromKopeks(toKopeks(tagPartsCost) + toKopeks(customPartsClientPrice));

  const prepayMatch = original.match(PREPAY_TAG_RE);
  const prepayment = parseMoneyTagAmount(prepayMatch?.[1]);

  const dueMatch = original.match(DUE_PRESET_TAG_RE);
  const duePresetLabel = dueMatch?.[1]?.trim() ?? '';

  const stripped = original
    .replace(/<!--icase-rp:[\s\S]*?-->/giu, '')
    .replace(FMI_TAG_RE, '')
    .replace(/\s*\[\s*Запчасти\s*:[^\]]*\]/giu, '')
    .replace(/\s*\[\s*Предоплата\s*:[^\]]*\]/giu, '')
    .replace(/\s*\[\s*Срок\s*:[^\]]*\]/giu, '')
    .replace(/\s*\[\s*Доп\.?\s*контакт\s*:[^\]]*\]/giu, '')
    .trim();

  const segments = splitSemicolonSegments(stripped);
  const conditionChips: string[] = [];
  const seen = new Set<string>();
  const customNotesList: string[] = [];

  for (const seg of segments) {
    const matched = condMap.get(seg.toLowerCase());
    if (matched) {
      if (!seen.has(matched)) {
        seen.add(matched);
        conditionChips.push(matched);
      }
    } else {
      customNotesList.push(seg);
    }
  }

  const hasNoPowerInspection =
    seen.has(NO_POWER_CONDITION_CHIP) ||
    /проверка\s+функций\s+невозможн|не\s+включаетс/iu.test(stripped);

  const cleanSegments = [...conditionChips, ...customNotesList];
  return {
    conditionChips,
    customAppearanceNote: customNotesList.join('; '),
    fmiDisabled,
    partsCost,
    customPartsPurchaseCost,
    customPartsClientPrice,
    customParts,
    extraContact,
    sellerId,
    sellerName,
    prepayment,
    duePresetLabel,
    hasNoPowerInspection,
    cleanAppearanceSummary: cleanSegments.join('; '),
  };
}

export function serializeAppearanceField(params: {
  conditionChips: readonly string[];
  customAppearanceNote?: string | null;
  /** Алиас manualNotes для обратной совместимости вызовов */
  manualNotes?: string | null;
  fmiDisabled?: boolean;
  partsCost?: number;
  customParts?: readonly RepairCustomPartLine[];
  extraContact?: string | null;
  sellerId?: string | null;
  sellerName?: string | null;
  prepayment?: number;
  duePresetLabel?: string | null;
  extraConditionChips?: readonly string[];
  passcode?: string;
  workSummary?: string;
  isDiagnosticPricing?: boolean;
}): string {
  const condMap = buildConditionChipMap(params.extraConditionChips);
  const chips: string[] = [];
  const seen = new Set<string>();
  for (const rawChip of params.conditionChips) {
    const clean = rawChip.trim();
    if (!clean) continue;
    const matched = condMap.get(clean.toLowerCase()) ?? (params.extraConditionChips ? clean : undefined);
    if (matched && !seen.has(matched)) {
      seen.add(matched);
      chips.push(matched);
    }
  }

  const noteSource =
    params.customAppearanceNote !== undefined ? params.customAppearanceNote : params.manualNotes;
  const customNotes = splitSemicolonSegments(noteSource).filter((seg) => {
    const matched = condMap.get(seg.toLowerCase());
    return !matched || !seen.has(matched);
  });

  const cleanCustomParts = sanitizeCustomPartLines(params.customParts);
  const customClientPriceRub = sumCustomPartsClientPriceRub(cleanCustomParts);
  const rawPartsRub = fromKopeks(Math.max(0, toKopeks(Number(params.partsCost) || 0)));
  // Чтобы не задваивать клиентскую цену произвольных запчастей, в теге [Запчасти: X ₽] храним только разницу сверх customPartsClientPrice
  const tagPartsRub =
    cleanCustomParts.length > 0
      ? fromKopeks(Math.max(0, toKopeks(rawPartsRub) - toKopeks(customClientPriceRub)))
      : rawPartsRub;

  const prepayRub = fromKopeks(Math.max(0, toKopeks(Number(params.prepayment) || 0)));
  const duePreset = String(params.duePresetLabel ?? '').trim();
  const cleanExtraContact = String(params.extraContact ?? '').trim();
  const cleanSellerId = String(params.sellerId ?? '').trim();
  const cleanSellerName = String(params.sellerName ?? '').trim();

  const metaTags: string[] = [];
  if (params.fmiDisabled) {
    metaTags.push('[FMI: отключён]');
  }
  if (tagPartsRub > 0) {
    metaTags.push(`[Запчасти: ${tagPartsRub} ₽]`);
  }
  if (prepayRub > 0) {
    metaTags.push(`[Предоплата: ${prepayRub} ₽]`);
  }
  if (duePreset) {
    metaTags.push(`[Срок: ${duePreset}]`);
  }

  const baseText = [...chips, ...customNotes, ...metaTags].join('; ');

  const metaPayload: InternalRepairMetaPayload = {};
  if (cleanExtraContact) metaPayload.ec = cleanExtraContact;
  if (cleanSellerId) metaPayload.sid = cleanSellerId;
  if (cleanSellerName) metaPayload.sn = cleanSellerName;
  if (cleanCustomParts.length > 0) {
    metaPayload.cp = cleanCustomParts.map((cp) => ({
      i: cp.id,
      n: cp.name,
      ...(cp.supplier ? { s: cp.supplier } : {}),
      c: cp.cost,
      ...(cp.clientPrice > 0 ? { p: cp.clientPrice } : {}),
      ...(cp.qty !== 1 ? { q: cp.qty } : {}),
    }));
  }

  if (Object.keys(metaPayload).length === 0) {
    return baseText;
  }
  const serializedMeta = `<!--icase-rp:${JSON.stringify(metaPayload)}-->`;
  return baseText ? `${baseText} ${serializedMeta}` : serializedMeta;
}

/**
 * Детерминированный расчёт стоимости ремонта при приёмке (в копейках, строго без NaN и без циклов useEffect).
 */
export interface RepairIntakeFinancialTotals {
  servicesSumRub: number;
  partsCostRub: number;
  totalEstimateRub: number;
  prepaymentRub: number;
  remainingDueRub: number;
  isOverpaid: boolean;
}

export function calculateRepairIntakeTotals(input: {
  servicesSum: number;
  partsCost: number;
  prepayment: number;
}): RepairIntakeFinancialTotals {
  const servicesK = Math.max(0, toKopeks(Number.isFinite(input.servicesSum) ? input.servicesSum : 0));
  const partsK = Math.max(0, toKopeks(Number.isFinite(input.partsCost) ? input.partsCost : 0));
  const totalK = servicesK + partsK;
  const prepayK = Math.max(0, toKopeks(Number.isFinite(input.prepayment) ? input.prepayment : 0));
  const remainingK = Math.max(0, totalK - prepayK);

  return {
    servicesSumRub: fromKopeks(servicesK),
    partsCostRub: fromKopeks(partsK),
    totalEstimateRub: fromKopeks(totalK),
    prepaymentRub: fromKopeks(prepayK),
    remainingDueRub: fromKopeks(remainingK),
    isOverpaid: totalK > 0 && prepayK > totalK,
  };
}

/**
 * Вычисляет дату `YYYY-MM-DD` в локальном часовом поясе точки для чипсов срока готовности.
 */
export function computeRepairDueDateIso(offsetDays: number, baseDate: Date = new Date()): string {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
  d.setDate(d.getDate() + Math.max(0, Math.round(offsetDays)));
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Юридический дисклеймер для печатной приёмной квитанции при приёме утопленного
 * или не включающегося устройства.
 */
export function buildRepairLegalDisclaimer(params: {
  problem: string | null | undefined;
  appearance: string | null | undefined;
}): {
  requiresSpecialDisclaimer: boolean;
  hasWaterDamage: boolean;
  hasNoPower: boolean;
  shortActNotice: string;
  fullLegalClause: string;
} {
  const parsedProblem = parseProblemField(params.problem);
  const parsedAppearance = parseAppearanceField(params.appearance);
  const hasWaterDamage = parsedProblem.hasWaterDamage;
  const hasNoPower =
    parsedProblem.hasNoPowerSymptom || parsedAppearance.hasNoPowerInspection;
  const requiresSpecialDisclaimer = hasWaterDamage || hasNoPower;

  if (!requiresSpecialDisclaimer) {
    return {
      requiresSpecialDisclaimer: false,
      hasWaterDamage: false,
      hasNoPower: false,
      shortActNotice: '',
      fullLegalClause: '',
    };
  }

  const reasons: string[] = [];
  if (hasWaterDamage) reasons.push('после попадания влаги');
  if (hasNoPower) reasons.push('в не включающемся состоянии без возможности проверки функций');

  const shortActNotice = `ОСОБАЯ ОТМЕТКА: принято ${reasons.join(' и ')}; клиент согласен с рисками скрытых дефектов при диагностике.`;
  const fullLegalClause =
    `Устройство принято ${reasons.join(' и ')}. Первичная проверка всех модулей до разборки невозможна. ` +
    'Клиент уведомлён и согласен с риском выявления скрытой электрохимической коррозии, обрывов цепей питания и возможной полной утраты работоспособности устройства в процессе диагностики и восстановительных работ.';

  return {
    requiresSpecialDisclaimer: true,
    hasWaterDamage,
    hasNoPower,
    shortActNotice,
    fullLegalClause,
  };
}

/**
 * Полный структурированный снимок приёмки карточки ремонта (для редактирования и отображения в шторке).
 */
export interface ParsedRepairIntakeSnapshot {
  selectedFaultChips: string[];
  customProblemNotes: string;
  hasWaterDamage: boolean;
  hasNoPower: boolean;
  kitChips: RepairKitChip[];
  customKitNote: string;
  conditionChips: RepairConditionChip[];
  customAppearanceNote: string;
  cleanAppearanceSummary: string;
  fmiDisabled: boolean;
  passcode: string;
  passcodeNotProvided: boolean;
  extraContact: string;
  sellerId: string | null;
  sellerName: string;
  customParts: RepairCustomPartLine[];
  customPartsPurchaseCostRub: number;
  warehousePartsPurchaseCostRub: number;
  totalPartsPurchaseCostRub: number;
  servicesSumRub: number;
  partsCostRub: number;
  prepaymentRub: number;
  totalEstimateRub: number;
  netMarginEstimateRub: number;
  remainingDueRub: number;
  duePresetLabel: string;
}

export interface IntakeSnapshotExtraDictionaries {
  extraFaultChips?: readonly string[];
  extraKitChips?: readonly string[];
  extraConditionChips?: readonly string[];
}

export function parseRepairRecordToIntakeSnapshot(
  repair: Pick<
    RepairRecord,
    | 'problem'
    | 'kit'
    | 'appearance'
    | 'devicePass'
    | 'estimate'
    | 'computedTotal'
    | 'paidAmount'
    | 'services'
    | 'parts'
  >,
  extraDicts?: IntakeSnapshotExtraDictionaries,
): ParsedRepairIntakeSnapshot {
  const prob = parseProblemField(repair.problem, extraDicts?.extraFaultChips);
  const kit = parseKitField(repair.kit, extraDicts?.extraKitChips);
  const app = parseAppearanceField(repair.appearance, extraDicts?.extraConditionChips);
  const pass = parseDevicePassField(repair.devicePass);

  const dbServicesK = (repair.services ?? []).reduce(
    (acc, s) => acc + toKopeks(s.price) * (Number(s.qty) || 1),
    0,
  );
  const activeDbParts = (repair.parts ?? []).filter((p) => !p.returned);
  const dbPartsK = activeDbParts.reduce(
    (acc, p) => acc + toKopeks(p.price) * (Number(p.qty) || 1),
    0,
  );
  const warehousePartsPurchaseK = activeDbParts.reduce(
    (acc, p) => acc + toKopeks(Number(p.cost ?? 0)) * (Number(p.qty) || 1),
    0,
  );
  const warehousePartsPurchaseCostRub = fromKopeks(warehousePartsPurchaseK);
  const totalPartsPurchaseCostRub = fromKopeks(
    warehousePartsPurchaseK + toKopeks(app.customPartsPurchaseCost),
  );

  const partsCostRub =
    dbPartsK > 0 ? fromKopeks(dbPartsK + toKopeks(app.customPartsClientPrice)) : app.partsCost;

  const rawEstimateK = Math.max(0, toKopeks(repair.estimate ?? 0));
  const servicesSumRub =
    dbServicesK > 0
      ? fromKopeks(dbServicesK)
      : fromKopeks(Math.max(0, rawEstimateK - toKopeks(partsCostRub)));

  const effectivePrepaymentRub =
    repair.paidAmount && repair.paidAmount > 0 ? repair.paidAmount : app.prepayment;

  const totals = calculateRepairIntakeTotals({
    servicesSum: servicesSumRub,
    partsCost: partsCostRub,
    prepayment: effectivePrepaymentRub,
  });

  const netMarginEstimateRub = fromKopeks(
    toKopeks(totals.totalEstimateRub) - toKopeks(totalPartsPurchaseCostRub),
  );

  return {
    selectedFaultChips: prob.selectedChips,
    customProblemNotes: prob.customNotes,
    hasWaterDamage: prob.hasWaterDamage,
    hasNoPower: prob.hasNoPowerSymptom || app.hasNoPowerInspection,
    kitChips: kit.kitChips,
    customKitNote: kit.customKitNote,
    conditionChips: app.conditionChips,
    customAppearanceNote: app.customAppearanceNote,
    cleanAppearanceSummary: app.cleanAppearanceSummary,
    fmiDisabled: app.fmiDisabled,
    passcode: pass.passcode,
    passcodeNotProvided: pass.passcodeNotProvided,
    extraContact: app.extraContact,
    sellerId: app.sellerId,
    sellerName: app.sellerName,
    customParts: app.customParts,
    customPartsPurchaseCostRub: app.customPartsPurchaseCost,
    warehousePartsPurchaseCostRub,
    totalPartsPurchaseCostRub,
    servicesSumRub: totals.servicesSumRub,
    partsCostRub: totals.partsCostRub,
    prepaymentRub: totals.prepaymentRub,
    totalEstimateRub: totals.totalEstimateRub,
    netMarginEstimateRub,
    remainingDueRub: totals.remainingDueRub,
    duePresetLabel: app.duePresetLabel,
  };
}
