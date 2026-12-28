import {
  getVisibleDictionaryItems,
  loadModuleConfig,
  MODULE_CONFIG_STORAGE_KEY,
  resetModuleDictionary,
  saveModuleConfig,
} from '../core/config';

export const TRADEIN_CHECKLIST_STORAGE_KEY = 'icase_tradein_checklist_v1';

export interface TradeInChecklistPresetItem {
  id: string;
  label: string;
  /** Сумма вычета по умолчанию в рублях (положительное число, вычитается из базовой цены) */
  deductionRub: number;
}

export const DEFAULT_TRADEIN_CHECKLIST: readonly TradeInChecklistPresetItem[] = [
  {
    id: 'bat_under_85',
    label: 'АКБ ниже 85%',
    deductionRub: 3000,
  },
  {
    id: 'bat_under_80',
    label: 'АКБ ниже 80% / требует замены',
    deductionRub: 5000,
  },
  {
    id: 'screen_scratches',
    label: 'Царапины / потёртости на экране',
    deductionRub: 3000,
  },
  {
    id: 'cracked_glass_body',
    label: 'Трещина стекла / сколы корпуса',
    deductionRub: 8000,
  },
  {
    id: 'replaced_display',
    label: 'Менялся дисплей (не оригинал / True Tone не работает)',
    deductionRub: 6000,
  },
  {
    id: 'face_touch_id_dead',
    label: 'Не работает Face ID / Touch ID',
    deductionRub: 10000,
  },
  {
    id: 'missing_box_cable',
    label: 'Нет коробки / кабеля',
    deductionRub: 1000,
  },
];

function isValidPresetItem(raw: unknown): raw is TradeInChecklistPresetItem {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.trim().length > 0 &&
    typeof obj.label === 'string' &&
    obj.label.trim().length > 0 &&
    typeof obj.deductionRub === 'number' &&
    Number.isFinite(obj.deductionRub) &&
    obj.deductionRub >= 0
  );
}

export function loadTradeInChecklistPresets(): TradeInChecklistPresetItem[] {
  if (typeof window === 'undefined') {
    return DEFAULT_TRADEIN_CHECKLIST.map((item) => ({ ...item }));
  }

  try {
    // Если конфигурация разделов уже инициализирована — берём актуальный список вычетов из единого реестра
    if (window.localStorage.getItem(MODULE_CONFIG_STORAGE_KEY)) {
      const cfgItems = getVisibleDictionaryItems(loadModuleConfig().tradeIn.dictionaries.checklistItems);
      if (cfgItems.length > 0) {
        return cfgItems.map((it) => ({
          id: it.id,
          label: it.label,
          deductionRub: it.price,
        }));
      }
    }

    const raw = window.localStorage.getItem(TRADEIN_CHECKLIST_STORAGE_KEY);
    if (!raw) {
      const defaults = DEFAULT_TRADEIN_CHECKLIST.map((item) => ({ ...item }));
      window.localStorage.setItem(TRADEIN_CHECKLIST_STORAGE_KEY, JSON.stringify(defaults));
      return defaults;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return DEFAULT_TRADEIN_CHECKLIST.map((item) => ({ ...item }));
    }

    const valid = parsed.filter(isValidPresetItem);
    return valid.length > 0 ? valid : DEFAULT_TRADEIN_CHECKLIST.map((item) => ({ ...item }));
  } catch {
    return DEFAULT_TRADEIN_CHECKLIST.map((item) => ({ ...item }));
  }
}

export function saveTradeInChecklistPresets(items: TradeInChecklistPresetItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    const sanitized = items
      .filter((item) => item.label.trim().length > 0)
      .map((item) => ({
        id: item.id,
        label: item.label.trim(),
        deductionRub: Math.max(0, Math.round(Number(item.deductionRub) || 0)),
      }));
    if (sanitized.length > 0) {
      window.localStorage.setItem(TRADEIN_CHECKLIST_STORAGE_KEY, JSON.stringify(sanitized));
      const curCfg = loadModuleConfig();
      const hiddenExisting = curCfg.tradeIn.dictionaries.checklistItems.filter((x) => x.hidden);
      saveModuleConfig({
        ...curCfg,
        tradeIn: {
          ...curCfg.tradeIn,
          dictionaries: {
            ...curCfg.tradeIn.dictionaries,
            checklistItems: [
              ...sanitized.map((s) => ({
                id: s.id,
                label: s.label,
                price: s.deductionRub,
              })),
              ...hiddenExisting,
            ],
          },
        },
      });
    }
  } catch {
    // Безопасный fallback при переполнении localStorage
  }
}

export function resetTradeInChecklistPresets(): TradeInChecklistPresetItem[] {
  const defaults = DEFAULT_TRADEIN_CHECKLIST.map((item) => ({ ...item }));
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TRADEIN_CHECKLIST_STORAGE_KEY, JSON.stringify(defaults));
      resetModuleDictionary('tradeIn', 'checklistItems');
    } catch {
      // ignore
    }
  }
  return defaults;
}
