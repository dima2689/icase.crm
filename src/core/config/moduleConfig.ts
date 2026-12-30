import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';

export const MODULE_CONFIG_STORAGE_KEY = 'crm_module_config_v1';
export const MODULE_CONFIG_UPDATED_EVENT = 'crm-module-config-updated';
const BACKUP_APPLIED_EVENT = 'crm-config-backup-applied';

export type ModuleSectionKey =
  | 'repairs'
  | 'stock'
  | 'pos'
  | 'tradeIn'
  | 'clientsPreorders';

export type CustomFieldType = 'text' | 'number' | 'boolean' | 'select';

export const DictionaryOptionItemSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  hidden: z.boolean().optional(),
});
export type DictionaryOptionItem = z.infer<typeof DictionaryOptionItemSchema>;

export const PricedDictionaryItemSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  price: z.number().min(0).finite(),
  hidden: z.boolean().optional(),
});
export type PricedDictionaryItem = z.infer<typeof PricedDictionaryItemSchema>;

export const OffsetDictionaryItemSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  offsetDays: z.number().int().min(0).max(365),
  hidden: z.boolean().optional(),
});
export type OffsetDictionaryItem = z.infer<typeof OffsetDictionaryItemSchema>;

export const CustomFieldDefinitionSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  type: z.enum(['text', 'number', 'boolean', 'select']),
  options: z.array(z.string().trim().min(1)).optional(),
  required: z.boolean().optional(),
  hidden: z.boolean().optional(),
});
export type CustomFieldDefinition = z.infer<typeof CustomFieldDefinitionSchema>;

export const DEFAULT_REPAIR_BRAND_LABELS = [
  'Apple',
  'Samsung',
  'Xiaomi',
  'Redmi',
  'Poco',
  'Dyson',
  'Honor',
  'Huawei',
  'Realme',
  'OnePlus',
  'Google',
  'Nothing',
  'ASUS',
  'Lenovo',
  'Sony',
  'Nintendo',
  'Garmin',
  'JBL',
] as const;

export const DEFAULT_REPAIR_CATEGORY_LABELS = [
  'Смартфоны',
  'Планшеты',
  'Ноутбуки',
  'Смарт-часы',
  'Наушники',
  'Фены и стайлеры',
  'Пылесосы',
  'Игровые приставки',
  'Колонки и аудио',
  'Другая техника',
] as const;

export const DEFAULT_STOCK_BRAND_LABELS = [
  'Apple',
  'Samsung',
  'Xiaomi',
  'Redmi',
  'Poco',
  'Dyson',
  'Honor',
  'Huawei',
  'Google',
  'Realme',
  'OnePlus',
  'Nothing',
  'Sony',
  'ASUS',
  'Lenovo',
  'Garmin',
  'JBL',
  'Nintendo',
  'Valve',
  'DJI',
  'Whoop',
  'Pitaka',
  'Remax',
  'Baseus',
  'Hoco',
  'Ugreen',
  'Anker',
] as const;

function buildEarlySlugOptList(prefix: string, labels: readonly string[]): DictionaryOptionItem[] {
  return labels.map((label, idx) => ({
    id: `${prefix}_${idx + 1}`,
    label,
  }));
}

export const RepairsSectionConfigSchema = z.object({
  toggles: z.object({
    showKit: z.boolean(),
    showDueDate: z.boolean(),
    showAppearance: z.boolean(),
    showPhotos: z.boolean(),
    showCustomFields: z.boolean(),
  }),
  dictionaries: z.object({
    brands: z
      .array(DictionaryOptionItemSchema)
      .default(() => buildEarlySlugOptList('rbrand', DEFAULT_REPAIR_BRAND_LABELS)),
    deviceCategories: z
      .array(DictionaryOptionItemSchema)
      .default(() => buildEarlySlugOptList('rcat', DEFAULT_REPAIR_CATEGORY_LABELS)),
    services: z.array(PricedDictionaryItemSchema),
    faultChips: z.array(DictionaryOptionItemSchema),
    conditionChips: z.array(DictionaryOptionItemSchema),
    equipmentChips: z.array(DictionaryOptionItemSchema),
    deadlinePresets: z.array(OffsetDictionaryItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema),
});
export type RepairsSectionConfig = z.infer<typeof RepairsSectionConfigSchema>;

export const StockSectionConfigSchema = z.object({
  toggles: z.object({
    showSimType: z.boolean(),
    showExtraSupplierBlock: z.boolean(),
    showUsedChecklist: z.boolean(),
    showCustomFields: z.boolean(),
  }),
  dictionaries: z.object({
    brands: z
      .array(DictionaryOptionItemSchema)
      .default(() => buildEarlySlugOptList('sbrand', DEFAULT_STOCK_BRAND_LABELS)),
    memories: z.array(DictionaryOptionItemSchema),
    colors: z.array(DictionaryOptionItemSchema),
    simTypes: z.array(DictionaryOptionItemSchema),
    writeOffReasons: z.array(DictionaryOptionItemSchema),
    suppliers: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema),
});
export type StockSectionConfig = z.infer<typeof StockSectionConfigSchema>;

export const PosSectionConfigSchema = z.object({
  toggles: z.object({
    showQuickServices: z.boolean(),
    showDiscountReasons: z.boolean(),
    showCrossSell: z.boolean(),
    showCustomFields: z.boolean(),
  }),
  dictionaries: z.object({
    quickServices: z.array(PricedDictionaryItemSchema),
    discountReasons: z.array(DictionaryOptionItemSchema),
    expenseCategories: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema),
});
export type PosSectionConfig = z.infer<typeof PosSectionConfigSchema>;

export const TradeInSectionConfigSchema = z.object({
  toggles: z.object({
    showDeductionsChecklist: z.boolean(),
    showInspectionChecklist: z.boolean(),
    showSellerPassport: z.boolean(),
    showCustomFields: z.boolean(),
  }),
  dictionaries: z.object({
    checklistItems: z.array(PricedDictionaryItemSchema),
    conditionGrades: z.array(DictionaryOptionItemSchema),
    kitOptions: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema),
});
export type TradeInSectionConfig = z.infer<typeof TradeInSectionConfigSchema>;

export const ClientsPreordersSectionConfigSchema = z.object({
  toggles: z.object({
    showClientBirthdayEmail: z.boolean(),
    showClientTags: z.boolean(),
    showBlacklistSection: z.boolean(),
    showPreorderCancelChips: z.boolean(),
    showCustomFields: z.boolean(),
  }),
  dictionaries: z.object({
    leadSources: z.array(DictionaryOptionItemSchema),
    clientTags: z.array(DictionaryOptionItemSchema),
    cancelReasons: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema),
});
export type ClientsPreordersSectionConfig = z.infer<typeof ClientsPreordersSectionConfigSchema>;

export const CrmModuleConfigSchema = z.object({
  repairs: RepairsSectionConfigSchema,
  stock: StockSectionConfigSchema,
  pos: PosSectionConfigSchema,
  tradeIn: TradeInSectionConfigSchema,
  clientsPreorders: ClientsPreordersSectionConfigSchema,
  updatedAt: z.string(),
});
export type CrmModuleConfigV1 = z.infer<typeof CrmModuleConfigSchema>;

function makeSlugId(prefix: string, label: string, index?: number): string {
  const clean = label
    .trim()
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/giu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const suffix = index !== undefined ? `_${index}` : `_${Math.random().toString(36).slice(2, 7)}`;
  return `${prefix}_${clean || 'item'}${suffix}`;
}

function toOptList(prefix: string, labels: readonly string[]): DictionaryOptionItem[] {
  return labels.map((label, idx) => ({
    id: makeSlugId(prefix, label, idx + 1),
    label,
  }));
}

export function createDefaultCrmModuleConfig(): CrmModuleConfigV1 {
  return {
    repairs: {
      toggles: {
        showKit: true,
        showDueDate: true,
        showAppearance: true,
        showPhotos: true,
        showCustomFields: true,
      },
      dictionaries: {
        brands: toOptList('rbrand', DEFAULT_REPAIR_BRAND_LABELS),
        deviceCategories: toOptList('rcat', DEFAULT_REPAIR_CATEGORY_LABELS),
        services: [
          { id: 'rep_svc_diag', label: 'Диагностика', price: 0 },
          { id: 'rep_svc_display', label: 'Замена дисплея', price: 6500 },
          { id: 'rep_svc_battery', label: 'Замена аккумулятора', price: 3500 },
          { id: 'rep_svc_backglass', label: 'Замена задней крышки', price: 4500 },
          { id: 'rep_svc_port', label: 'Замена разъёма зарядки', price: 2900 },
          { id: 'rep_svc_board', label: 'Ремонт материнской платы', price: 8500 },
          { id: 'rep_svc_modem', label: 'Восстановление сети / модема', price: 6000 },
          { id: 'rep_svc_water', label: 'Чистка после влаги', price: 3900 },
          { id: 'rep_svc_data', label: 'Перенос данных', price: 1500 },
          { id: 'rep_svc_flash', label: 'Прошивка / сброс', price: 2000 },
        ],
        faultChips: toOptList('fault', [
          'Разбит дисплей',
          'Полосы / нет изображения',
          'Разбита задняя крышка',
          'Разбито стекло камеры',
          'Замена аккумулятора',
          'Замена АКБ / быстро садится',
          'Вздулся АКБ',
          'Не работает материнская плата',
          'Нет сети',
          'Нет сети / Wi-Fi',
          'Не заряжается',
          'Не включается',
          'После влаги',
          'Не работает Face ID',
          'Проблема с камерой',
          'Камера / фокус',
          'Тихий динамик / микрофон',
          'Чистка / тихий динамик',
          'Не работает микрофон',
          'Прошивка / забыт пароль',
        ]),
        conditionChips: toOptList('rcond', [
          'Царапины / потёртости',
          'Сколы / вмятины',
          'Следы вскрытия',
          'Не включается (проверка функций невозможна)',
        ]),
        equipmentChips: toOptList('rkit', [
          'Только устройство',
          'С чехлом',
          'С SIM',
          'С ЗУ/кабелем',
          'Коробка',
        ]),
        deadlinePresets: [
          { id: 'today_1_2h', label: 'Сегодня (1–2 ч)', offsetDays: 0 },
          { id: 'tomorrow', label: 'Завтра', offsetDays: 1 },
          { id: 'days_2_3', label: '2–3 дня', offsetDays: 2 },
          { id: 'diag_3d', label: 'Диагностика (до 3 дн.)', offsetDays: 3 },
          { id: 'order_7d', label: 'Под заказ (5–7 дн.)', offsetDays: 7 },
        ],
      },
      customFields: [],
    },
    stock: {
      toggles: {
        showSimType: true,
        showExtraSupplierBlock: true,
        showUsedChecklist: true,
        showCustomFields: true,
      },
      dictionaries: {
        brands: toOptList('sbrand', DEFAULT_STOCK_BRAND_LABELS),
        memories: toOptList('mem', ['64GB', '128GB', '256GB', '512GB', '1TB', '2TB']),
        colors: toOptList('col', [
          'Black',
          'White',
          'Natural Titanium',
          'Desert Titanium',
          'Black Titanium',
          'White Titanium',
          'Ultramarine',
          'Teal',
          'Pink',
          'Midnight',
          'Starlight',
          'Silver',
          'Space Black',
        ]),
        simTypes: toOptList('sim', ['SIM + eSIM', 'eSIM', 'Dual SIM', 'Nano-SIM', 'Wi-Fi']),
        writeOffReasons: toOptList('woff', [
          'Брак',
          'Разбор на запчасти',
          'Утеря / Недостача',
          'Возврат поставщику',
          'Нужды магазина / Подарок',
        ]),
        suppliers: toOptList('sup', [
          'Основной поставщик',
          'Опт / Москва',
          'Дистрибьютор',
          'Выкуп у клиента',
        ]),
      },
      customFields: [],
    },
    pos: {
      toggles: {
        showQuickServices: true,
        showDiscountReasons: true,
        showCrossSell: true,
        showCustomFields: true,
      },
      dictionaries: {
        quickServices: [
          { id: 'pos_qs_glass', label: 'Наклейка защитного стекла', price: 500 },
          { id: 'pos_qs_film', label: 'Гидрогелевая плёнка', price: 990 },
          { id: 'pos_qs_transfer', label: 'Перенос данных', price: 1500 },
          { id: 'pos_qs_setup', label: 'Настройка нового устройства', price: 1000 },
          { id: 'pos_qs_clean', label: 'Чистка динамиков и разъёма', price: 500 },
        ],
        discountReasons: toOptList('disc', [
          'Гарантия 1 год',
          'Гарантия 6 мес.',
          'Без коробки',
          'Подарок: стекло',
          'Постоянный клиент',
          'Комплект с аксессуарами',
        ]),
        expenseCategories: toOptList('exp', [
          'Пакеты/расходники',
          'Доставка/курьер',
          'Вода/кофе',
          'Аванс',
          'Связь / интернет',
          'Прочее',
        ]),
      },
      customFields: [],
    },
    tradeIn: {
      toggles: {
        showDeductionsChecklist: true,
        showInspectionChecklist: true,
        showSellerPassport: true,
        showCustomFields: true,
      },
      dictionaries: {
        checklistItems: [
          { id: 'bat_under_85', label: 'АКБ ниже 85%', price: 3000 },
          { id: 'bat_under_80', label: 'АКБ ниже 80% / требует замены', price: 5000 },
          { id: 'screen_scratches', label: 'Царапины / потёртости на экране', price: 3000 },
          { id: 'cracked_glass_body', label: 'Трещина стекла / сколы корпуса', price: 8000 },
          {
            id: 'replaced_display',
            label: 'Менялся дисплей (не оригинал / True Tone не работает)',
            price: 6000,
          },
          { id: 'face_touch_id_dead', label: 'Не работает Face ID / Touch ID', price: 10000 },
          { id: 'missing_box_cable', label: 'Нет коробки / кабеля', price: 1000 },
        ],
        conditionGrades: toOptList('ugrade', [
          'Идеал',
          'Отличное',
          'Микроцарапины',
          'Следы эксплуатации',
        ]),
        kitOptions: toOptList('ukit', [
          'Полный комплект',
          'Коробка + кабель',
          'Только устройство',
          'Есть чек',
          'Защитное стекло',
        ]),
      },
      customFields: [],
    },
    clientsPreorders: {
      toggles: {
        showClientBirthdayEmail: true,
        showClientTags: true,
        showBlacklistSection: true,
        showPreorderCancelChips: true,
        showCustomFields: true,
      },
      dictionaries: {
        leadSources: toOptList('lsrc', [
          'Магазин',
          'ТЦ Союз',
          'Авито',
          'Сайт',
          'Рекомендация',
          'Telegram',
          'ВКонтакте',
          '2ГИС / Карты',
        ]),
        clientTags: toOptList('ctag', [
          'Постоянный',
          'VIP',
          'Скидка',
          'Оптовик',
          'Корпоративный',
        ]),
        cancelReasons: toOptList('pcancel', [
          'Отказ клиента',
          'Нет у поставщика',
          'Купил в другом месте',
          'Изменилась модель / цвет',
          'Истёк срок резерва',
        ]),
      },
      customFields: [],
    },
    updatedAt: '2026-12-28T00:00:00.000Z',
  };
}

export const DEFAULT_CRM_MODULE_CONFIG: CrmModuleConfigV1 = createDefaultCrmModuleConfig();

function isPlainObj(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function normalizeOptionArray(
  raw: unknown,
  fallback: DictionaryOptionItem[],
  prefix: string,
): DictionaryOptionItem[] {
  if (!Array.isArray(raw)) return fallback.map((x) => ({ ...x }));
  const out: DictionaryOptionItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry === 'string') {
      const lbl = entry.trim();
      if (!lbl || seen.has(lbl.toLowerCase())) continue;
      seen.add(lbl.toLowerCase());
      out.push({ id: makeSlugId(prefix, lbl, i + 1), label: lbl });
      continue;
    }
    if (isPlainObj(entry)) {
      const lbl = String(entry.label ?? '').trim();
      if (!lbl || seen.has(lbl.toLowerCase())) continue;
      seen.add(lbl.toLowerCase());
      const id = String(entry.id ?? '').trim() || makeSlugId(prefix, lbl, i + 1);
      out.push({
        id,
        label: lbl,
        ...(entry.hidden === true ? { hidden: true } : {}),
      });
    }
  }
  return out;
}

function normalizePricedArray(
  raw: unknown,
  fallback: PricedDictionaryItem[],
  prefix: string,
): PricedDictionaryItem[] {
  if (!Array.isArray(raw)) return fallback.map((x) => ({ ...x }));
  const out: PricedDictionaryItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isPlainObj(entry)) continue;
    const lbl = String(entry.label ?? entry.name ?? '').trim();
    if (!lbl || seen.has(lbl.toLowerCase())) continue;
    seen.add(lbl.toLowerCase());
    const id = String(entry.id ?? '').trim() || makeSlugId(prefix, lbl, i + 1);
    const numPrice = Number(entry.price ?? entry.deductionRub ?? 0);
    const safePrice = Number.isFinite(numPrice) && numPrice >= 0 ? Math.round(numPrice * 100) / 100 : 0;
    out.push({
      id,
      label: lbl,
      price: safePrice,
      ...(entry.hidden === true ? { hidden: true } : {}),
    });
  }
  return out;
}

function normalizeOffsetArray(
  raw: unknown,
  fallback: OffsetDictionaryItem[],
  prefix: string,
): OffsetDictionaryItem[] {
  if (!Array.isArray(raw)) return fallback.map((x) => ({ ...x }));
  const out: OffsetDictionaryItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isPlainObj(entry)) continue;
    const lbl = String(entry.label ?? '').trim();
    if (!lbl || seen.has(lbl.toLowerCase())) continue;
    seen.add(lbl.toLowerCase());
    const id = String(entry.id ?? '').trim() || makeSlugId(prefix, lbl, i + 1);
    const days = Math.max(0, Math.min(365, Math.trunc(Number(entry.offsetDays ?? 0) || 0)));
    out.push({
      id,
      label: lbl,
      offsetDays: days,
      ...(entry.hidden === true ? { hidden: true } : {}),
    });
  }
  return out;
}

function normalizeCustomFields(raw: unknown): CustomFieldDefinition[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomFieldDefinition[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isPlainObj(entry)) continue;
    const lbl = String(entry.label ?? '').trim();
    if (!lbl || seen.has(lbl.toLowerCase())) continue;
    seen.add(lbl.toLowerCase());
    const rawType = String(entry.type ?? 'text');
    const type: CustomFieldType =
      rawType === 'number' || rawType === 'boolean' || rawType === 'select' ? rawType : 'text';
    const id = String(entry.id ?? '').trim() || makeSlugId('cf', lbl, i + 1);
    const options = Array.isArray(entry.options)
      ? Array.from(
          new Set(
            entry.options
              .map((o) => String(o ?? '').trim())
              .filter((o) => o.length > 0),
          ),
        )
      : undefined;
    out.push({
      id,
      label: lbl,
      type,
      ...(options && options.length > 0 ? { options } : {}),
      ...(entry.required === true ? { required: true } : {}),
      ...(entry.hidden === true ? { hidden: true } : {}),
    });
  }
  return out;
}

function normalizeToggles<T extends Record<string, boolean>>(
  raw: unknown,
  fallback: T,
): T {
  const result: Record<string, boolean> = { ...fallback };
  if (!isPlainObj(raw)) return result as T;
  for (const key of Object.keys(fallback)) {
    if (typeof raw[key] === 'boolean') {
      result[key] = raw[key] as boolean;
    }
  }
  return result as T;
}

export function normalizeCrmModuleConfig(raw: unknown): CrmModuleConfigV1 {
  const def = createDefaultCrmModuleConfig();
  if (!isPlainObj(raw)) return def;

  const rep = isPlainObj(raw.repairs) ? raw.repairs : {};
  const repDict = isPlainObj(rep.dictionaries) ? rep.dictionaries : {};

  const stk = isPlainObj(raw.stock) ? raw.stock : {};
  const stkDict = isPlainObj(stk.dictionaries) ? stk.dictionaries : {};

  const pos = isPlainObj(raw.pos) ? raw.pos : {};
  const posDict = isPlainObj(pos.dictionaries) ? pos.dictionaries : {};

  const trd = isPlainObj(raw.tradeIn) ? raw.tradeIn : {};
  const trdDict = isPlainObj(trd.dictionaries) ? trd.dictionaries : {};

  const clp = isPlainObj(raw.clientsPreorders) ? raw.clientsPreorders : {};
  const clpDict = isPlainObj(clp.dictionaries) ? clp.dictionaries : {};

  return {
    repairs: {
      toggles: normalizeToggles(rep.toggles, def.repairs.toggles),
      dictionaries: {
        brands: normalizeOptionArray(repDict.brands, def.repairs.dictionaries.brands, 'rbrand'),
        deviceCategories: normalizeOptionArray(
          repDict.deviceCategories,
          def.repairs.dictionaries.deviceCategories,
          'rcat',
        ),
        services: normalizePricedArray(repDict.services, def.repairs.dictionaries.services, 'rep_svc'),
        faultChips: normalizeOptionArray(repDict.faultChips, def.repairs.dictionaries.faultChips, 'fault'),
        conditionChips: normalizeOptionArray(
          repDict.conditionChips,
          def.repairs.dictionaries.conditionChips,
          'rcond',
        ),
        equipmentChips: normalizeOptionArray(
          repDict.equipmentChips,
          def.repairs.dictionaries.equipmentChips,
          'rkit',
        ),
        deadlinePresets: normalizeOffsetArray(
          repDict.deadlinePresets,
          def.repairs.dictionaries.deadlinePresets,
          'rdue',
        ),
      },
      customFields: normalizeCustomFields(rep.customFields),
    },
    stock: {
      toggles: normalizeToggles(stk.toggles, def.stock.toggles),
      dictionaries: {
        brands: normalizeOptionArray(stkDict.brands, def.stock.dictionaries.brands, 'sbrand'),
        memories: normalizeOptionArray(stkDict.memories, def.stock.dictionaries.memories, 'mem'),
        colors: normalizeOptionArray(stkDict.colors, def.stock.dictionaries.colors, 'col'),
        simTypes: normalizeOptionArray(stkDict.simTypes, def.stock.dictionaries.simTypes, 'sim'),
        writeOffReasons: normalizeOptionArray(
          stkDict.writeOffReasons,
          def.stock.dictionaries.writeOffReasons,
          'woff',
        ),
        suppliers: normalizeOptionArray(stkDict.suppliers, def.stock.dictionaries.suppliers, 'sup'),
      },
      customFields: normalizeCustomFields(stk.customFields),
    },
    pos: {
      toggles: normalizeToggles(pos.toggles, def.pos.toggles),
      dictionaries: {
        quickServices: normalizePricedArray(
          posDict.quickServices,
          def.pos.dictionaries.quickServices,
          'pos_qs',
        ),
        discountReasons: normalizeOptionArray(
          posDict.discountReasons,
          def.pos.dictionaries.discountReasons,
          'disc',
        ),
        expenseCategories: normalizeOptionArray(
          posDict.expenseCategories,
          def.pos.dictionaries.expenseCategories,
          'exp',
        ),
      },
      customFields: normalizeCustomFields(pos.customFields),
    },
    tradeIn: {
      toggles: normalizeToggles(trd.toggles, def.tradeIn.toggles),
      dictionaries: {
        checklistItems: normalizePricedArray(
          trdDict.checklistItems,
          def.tradeIn.dictionaries.checklistItems,
          'trd_chk',
        ),
        conditionGrades: normalizeOptionArray(
          trdDict.conditionGrades,
          def.tradeIn.dictionaries.conditionGrades,
          'ugrade',
        ),
        kitOptions: normalizeOptionArray(
          trdDict.kitOptions,
          def.tradeIn.dictionaries.kitOptions,
          'ukit',
        ),
      },
      customFields: normalizeCustomFields(trd.customFields),
    },
    clientsPreorders: {
      toggles: normalizeToggles(clp.toggles, def.clientsPreorders.toggles),
      dictionaries: {
        leadSources: normalizeOptionArray(
          clpDict.leadSources,
          def.clientsPreorders.dictionaries.leadSources,
          'lsrc',
        ),
        clientTags: normalizeOptionArray(
          clpDict.clientTags,
          def.clientsPreorders.dictionaries.clientTags,
          'ctag',
        ),
        cancelReasons: normalizeOptionArray(
          clpDict.cancelReasons,
          def.clientsPreorders.dictionaries.cancelReasons,
          'pcancel',
        ),
      },
      customFields: normalizeCustomFields(clp.customFields),
    },
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim()
        : new Date().toISOString(),
  };
}

export const moduleConfigSlot = createStorageSlot<CrmModuleConfigV1>({
  key: MODULE_CONFIG_STORAGE_KEY,
  version: 1,
  schema: CrmModuleConfigSchema,
  fallback: DEFAULT_CRM_MODULE_CONFIG,
  migrate: (oldData) => normalizeCrmModuleConfig(oldData),
});

export function loadModuleConfig(): CrmModuleConfigV1 {
  return normalizeCrmModuleConfig(moduleConfigSlot.read());
}

export function notifyModuleConfigUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(MODULE_CONFIG_UPDATED_EVENT));
  }
}

export function saveModuleConfig(next: CrmModuleConfigV1): CrmModuleConfigV1 {
  const normalized = normalizeCrmModuleConfig({
    ...next,
    updatedAt: new Date().toISOString(),
  });
  moduleConfigSlot.write(normalized);
  notifyModuleConfigUpdated();
  return normalized;
}

function mergeByLabel<T extends { label: string }>(local: T[], incoming: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of local) {
    map.set(item.label.trim().toLowerCase(), item);
  }
  for (const inc of incoming) {
    map.set(inc.label.trim().toLowerCase(), inc);
  }
  return Array.from(map.values());
}

export function mergeCrmModuleConfigs(
  localCfg: CrmModuleConfigV1,
  incomingCfg: CrmModuleConfigV1,
): CrmModuleConfigV1 {
  const a = normalizeCrmModuleConfig(localCfg);
  const b = normalizeCrmModuleConfig(incomingCfg);
  return normalizeCrmModuleConfig({
    repairs: {
      toggles: { ...a.repairs.toggles, ...b.repairs.toggles },
      dictionaries: {
        brands: mergeByLabel(a.repairs.dictionaries.brands, b.repairs.dictionaries.brands),
        deviceCategories: mergeByLabel(
          a.repairs.dictionaries.deviceCategories,
          b.repairs.dictionaries.deviceCategories,
        ),
        services: mergeByLabel(a.repairs.dictionaries.services, b.repairs.dictionaries.services),
        faultChips: mergeByLabel(a.repairs.dictionaries.faultChips, b.repairs.dictionaries.faultChips),
        conditionChips: mergeByLabel(
          a.repairs.dictionaries.conditionChips,
          b.repairs.dictionaries.conditionChips,
        ),
        equipmentChips: mergeByLabel(
          a.repairs.dictionaries.equipmentChips,
          b.repairs.dictionaries.equipmentChips,
        ),
        deadlinePresets: mergeByLabel(
          a.repairs.dictionaries.deadlinePresets,
          b.repairs.dictionaries.deadlinePresets,
        ),
      },
      customFields: mergeByLabel(a.repairs.customFields, b.repairs.customFields),
    },
    stock: {
      toggles: { ...a.stock.toggles, ...b.stock.toggles },
      dictionaries: {
        brands: mergeByLabel(a.stock.dictionaries.brands, b.stock.dictionaries.brands),
        memories: mergeByLabel(a.stock.dictionaries.memories, b.stock.dictionaries.memories),
        colors: mergeByLabel(a.stock.dictionaries.colors, b.stock.dictionaries.colors),
        simTypes: mergeByLabel(a.stock.dictionaries.simTypes, b.stock.dictionaries.simTypes),
        writeOffReasons: mergeByLabel(
          a.stock.dictionaries.writeOffReasons,
          b.stock.dictionaries.writeOffReasons,
        ),
        suppliers: mergeByLabel(a.stock.dictionaries.suppliers, b.stock.dictionaries.suppliers),
      },
      customFields: mergeByLabel(a.stock.customFields, b.stock.customFields),
    },
    pos: {
      toggles: { ...a.pos.toggles, ...b.pos.toggles },
      dictionaries: {
        quickServices: mergeByLabel(a.pos.dictionaries.quickServices, b.pos.dictionaries.quickServices),
        discountReasons: mergeByLabel(
          a.pos.dictionaries.discountReasons,
          b.pos.dictionaries.discountReasons,
        ),
        expenseCategories: mergeByLabel(
          a.pos.dictionaries.expenseCategories,
          b.pos.dictionaries.expenseCategories,
        ),
      },
      customFields: mergeByLabel(a.pos.customFields, b.pos.customFields),
    },
    tradeIn: {
      toggles: { ...a.tradeIn.toggles, ...b.tradeIn.toggles },
      dictionaries: {
        checklistItems: mergeByLabel(
          a.tradeIn.dictionaries.checklistItems,
          b.tradeIn.dictionaries.checklistItems,
        ),
        conditionGrades: mergeByLabel(
          a.tradeIn.dictionaries.conditionGrades,
          b.tradeIn.dictionaries.conditionGrades,
        ),
        kitOptions: mergeByLabel(a.tradeIn.dictionaries.kitOptions, b.tradeIn.dictionaries.kitOptions),
      },
      customFields: mergeByLabel(a.tradeIn.customFields, b.tradeIn.customFields),
    },
    clientsPreorders: {
      toggles: { ...a.clientsPreorders.toggles, ...b.clientsPreorders.toggles },
      dictionaries: {
        leadSources: mergeByLabel(
          a.clientsPreorders.dictionaries.leadSources,
          b.clientsPreorders.dictionaries.leadSources,
        ),
        clientTags: mergeByLabel(
          a.clientsPreorders.dictionaries.clientTags,
          b.clientsPreorders.dictionaries.clientTags,
        ),
        cancelReasons: mergeByLabel(
          a.clientsPreorders.dictionaries.cancelReasons,
          b.clientsPreorders.dictionaries.cancelReasons,
        ),
      },
      customFields: mergeByLabel(a.clientsPreorders.customFields, b.clientsPreorders.customFields),
    },
    updatedAt: new Date().toISOString(),
  });
}

export function getVisibleDictionaryLabels(
  items: ReadonlyArray<{ label: string; hidden?: boolean }>,
): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (!it.hidden && it.label.trim()) {
      out.push(it.label.trim());
    }
  }
  return out;
}

export function getVisibleDictionaryItems<T extends { label: string; hidden?: boolean }>(
  items: ReadonlyArray<T>,
): T[] {
  return items.filter((it) => !it.hidden && it.label.trim().length > 0);
}

export function setModuleToggle<S extends ModuleSectionKey>(
  section: S,
  toggleKey: keyof CrmModuleConfigV1[S]['toggles'],
  enabled: boolean,
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  const nextSection = {
    ...current[section],
    toggles: {
      ...current[section].toggles,
      [toggleKey]: Boolean(enabled),
    },
  };
  return saveModuleConfig({
    ...current,
    [section]: nextSection,
  });
}

export function addModuleDictionaryItem<S extends ModuleSectionKey>(
  section: S,
  dictionaryKey: keyof CrmModuleConfigV1[S]['dictionaries'] & string,
  labelInput: string,
  extra?: { price?: number; offsetDays?: number },
): CrmModuleConfigV1 {
  const cleanLabel = String(labelInput ?? '').trim();
  const current = loadModuleConfig();
  if (!cleanLabel) return current;

  const sectionObj = current[section];
  const dicts = sectionObj.dictionaries as Record<string, Array<Record<string, unknown>>>;
  const list = Array.isArray(dicts[dictionaryKey]) ? [...dicts[dictionaryKey]] : [];

  const isPriced =
    (section === 'repairs' && dictionaryKey === 'services') ||
    (section === 'pos' && dictionaryKey === 'quickServices') ||
    (section === 'tradeIn' && dictionaryKey === 'checklistItems');
  const isOffset = section === 'repairs' && dictionaryKey === 'deadlinePresets';

  const existingIdx = list.findIndex(
    (item) => String(item.label ?? '').trim().toLowerCase() === cleanLabel.toLowerCase(),
  );

  if (existingIdx >= 0) {
    const updated: Record<string, unknown> = { ...list[existingIdx], label: cleanLabel };
    delete updated.hidden;
    if (isPriced && extra?.price !== undefined && Number.isFinite(extra.price)) {
      updated.price = Math.max(0, Math.round(extra.price * 100) / 100);
    }
    if (isOffset && extra?.offsetDays !== undefined && Number.isFinite(extra.offsetDays)) {
      updated.offsetDays = Math.max(0, Math.trunc(extra.offsetDays));
    }
    list[existingIdx] = updated;
  } else {
    const newItem: Record<string, unknown> = {
      id: makeSlugId(dictionaryKey.slice(0, 6), cleanLabel),
      label: cleanLabel,
    };
    if (isPriced) {
      newItem.price =
        extra?.price !== undefined && Number.isFinite(extra.price)
          ? Math.max(0, Math.round(extra.price * 100) / 100)
          : 0;
    }
    if (isOffset) {
      newItem.offsetDays =
        extra?.offsetDays !== undefined && Number.isFinite(extra.offsetDays)
          ? Math.max(0, Math.trunc(extra.offsetDays))
          : 1;
    }
    list.push(newItem);
  }

  return saveModuleConfig({
    ...current,
    [section]: {
      ...sectionObj,
      dictionaries: {
        ...sectionObj.dictionaries,
        [dictionaryKey]: list,
      },
    },
  });
}

export function updateModuleDictionaryItem<S extends ModuleSectionKey>(
  section: S,
  dictionaryKey: keyof CrmModuleConfigV1[S]['dictionaries'] & string,
  itemId: string,
  patch: { label?: string; price?: number; offsetDays?: number; hidden?: boolean },
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  const sectionObj = current[section];
  const dicts = sectionObj.dictionaries as Record<string, Array<Record<string, unknown>>>;
  const list = Array.isArray(dicts[dictionaryKey]) ? [...dicts[dictionaryKey]] : [];

  const nextList = list.map((item) => {
    if (String(item.id) !== String(itemId)) return item;
    const nextItem: Record<string, unknown> = { ...item };
    if (patch.label !== undefined && patch.label.trim()) {
      nextItem.label = patch.label.trim();
    }
    if (patch.price !== undefined && Number.isFinite(patch.price)) {
      nextItem.price = Math.max(0, Math.round(patch.price * 100) / 100);
    }
    if (patch.offsetDays !== undefined && Number.isFinite(patch.offsetDays)) {
      nextItem.offsetDays = Math.max(0, Math.trunc(patch.offsetDays));
    }
    if (patch.hidden !== undefined) {
      if (patch.hidden) {
        nextItem.hidden = true;
      } else {
        delete nextItem.hidden;
      }
    }
    return nextItem;
  });

  return saveModuleConfig({
    ...current,
    [section]: {
      ...sectionObj,
      dictionaries: {
        ...sectionObj.dictionaries,
        [dictionaryKey]: nextList,
      },
    },
  });
}

export function removeModuleDictionaryItem<S extends ModuleSectionKey>(
  section: S,
  dictionaryKey: keyof CrmModuleConfigV1[S]['dictionaries'] & string,
  itemId: string,
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  const sectionObj = current[section];
  const dicts = sectionObj.dictionaries as Record<string, Array<Record<string, unknown>>>;
  const list = Array.isArray(dicts[dictionaryKey]) ? dicts[dictionaryKey] : [];
  const nextList = list.filter((item) => String(item.id) !== String(itemId));

  return saveModuleConfig({
    ...current,
    [section]: {
      ...sectionObj,
      dictionaries: {
        ...sectionObj.dictionaries,
        [dictionaryKey]: nextList,
      },
    },
  });
}

export function resetModuleDictionary<S extends ModuleSectionKey>(
  section: S,
  dictionaryKey: keyof CrmModuleConfigV1[S]['dictionaries'] & string,
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  const defaults = createDefaultCrmModuleConfig();
  const sectionObj = current[section];
  const defaultDictList = (defaults[section].dictionaries as Record<string, unknown>)[dictionaryKey];

  return saveModuleConfig({
    ...current,
    [section]: {
      ...sectionObj,
      dictionaries: {
        ...sectionObj.dictionaries,
        [dictionaryKey]: defaultDictList,
      },
    },
  });
}

export function resetModuleSection<S extends ModuleSectionKey>(section: S): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  const defaults = createDefaultCrmModuleConfig();
  return saveModuleConfig({
    ...current,
    [section]: defaults[section],
  });
}

export function addModuleCustomField<S extends ModuleSectionKey>(
  section: S,
  input: {
    label: string;
    type: CustomFieldType;
    options?: string[];
    required?: boolean;
  },
): CrmModuleConfigV1 {
  const cleanLabel = String(input.label ?? '').trim();
  const current = loadModuleConfig();
  if (!cleanLabel) return current;

  const existing = current[section].customFields;
  if (existing.some((f) => f.label.toLowerCase() === cleanLabel.toLowerCase())) {
    return current;
  }

  const cleanOptions = Array.isArray(input.options)
    ? Array.from(new Set(input.options.map((o) => o.trim()).filter(Boolean)))
    : undefined;

  const newField: CustomFieldDefinition = {
    id: makeSlugId('cf', cleanLabel),
    label: cleanLabel,
    type: input.type,
    ...(input.type === 'select' && cleanOptions && cleanOptions.length > 0
      ? { options: cleanOptions }
      : {}),
    ...(input.required ? { required: true } : {}),
  };

  return saveModuleConfig({
    ...current,
    [section]: {
      ...current[section],
      customFields: [...existing, newField],
    },
  });
}

export function removeModuleCustomField<S extends ModuleSectionKey>(
  section: S,
  fieldId: string,
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  return saveModuleConfig({
    ...current,
    [section]: {
      ...current[section],
      customFields: current[section].customFields.filter((f) => f.id !== fieldId),
    },
  });
}

export function toggleModuleCustomFieldHidden<S extends ModuleSectionKey>(
  section: S,
  fieldId: string,
  hidden: boolean,
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  return saveModuleConfig({
    ...current,
    [section]: {
      ...current[section],
      customFields: current[section].customFields.map((f) =>
        f.id === fieldId ? { ...f, ...(hidden ? { hidden: true } : { hidden: undefined }) } : f,
      ),
    },
  });
}

export type CustomFieldValuesMap = Record<string, string | number | boolean>;

const CUSTOM_FIELDS_MARKER_REGEX = /\s*\[Доп\.\s*поля:\s*([^\]]+)\]\s*$/iu;

/**
 * Сериализует значения произвольных полей раздела в конец существующего текстового поля
 * (заметка / комментарий / описание), не меняя схему БД и сохраняя обратную совместимость.
 */
export function appendCustomFieldsToText(
  baseText: string,
  defs: ReadonlyArray<CustomFieldDefinition>,
  values: CustomFieldValuesMap,
): string {
  const cleanBase = String(baseText ?? '').replace(CUSTOM_FIELDS_MARKER_REGEX, '').trim();
  const pairs: string[] = [];
  for (const def of defs) {
    if (def.hidden) continue;
    const val = values[def.id];
    if (val === undefined || val === null || val === '' || val === false) continue;
    if (def.type === 'boolean') {
      pairs.push(`${def.label}: Да`);
    } else {
      pairs.push(`${def.label}: ${String(val).trim()}`);
    }
  }
  if (pairs.length === 0) return cleanBase;
  const suffix = `[Доп. поля: ${pairs.join('; ')}]`;
  return cleanBase ? `${cleanBase} ${suffix}` : suffix;
}

export function extractCustomFieldsFromText(
  rawText: string | null | undefined,
  defs: ReadonlyArray<CustomFieldDefinition>,
): { cleanText: string; values: CustomFieldValuesMap } {
  const source = String(rawText ?? '');
  const match = CUSTOM_FIELDS_MARKER_REGEX.exec(source);
  if (!match) {
    return { cleanText: source.trim(), values: {} };
  }
  const cleanText = source.slice(0, match.index).trim();
  const body = match[1] ?? '';
  const values: CustomFieldValuesMap = {};
  const byLabel = new Map<string, CustomFieldDefinition>(
    defs.map((d) => [d.label.trim().toLowerCase(), d]),
  );

  for (const chunk of body.split(';')) {
    const colonIdx = chunk.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawLabel = chunk.slice(0, colonIdx).trim().toLowerCase();
    const rawVal = chunk.slice(colonIdx + 1).trim();
    const def = byLabel.get(rawLabel);
    if (!def || !rawVal) continue;
    if (def.type === 'boolean') {
      values[def.id] = /^(?:да|true|1)$/iu.test(rawVal);
    } else if (def.type === 'number') {
      const n = Number(rawVal);
      if (Number.isFinite(n)) values[def.id] = n;
    } else {
      values[def.id] = rawVal;
    }
  }

  return { cleanText, values };
}

export function useModuleConfig() {
  const [config, setConfig] = useState<CrmModuleConfigV1>(() => loadModuleConfig());

  const refresh = useCallback(() => {
    setConfig(loadModuleConfig());
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleStorage = (event: StorageEvent) => {
      if (!event.key || event.key === MODULE_CONFIG_STORAGE_KEY) {
        refresh();
      }
    };
    window.addEventListener(MODULE_CONFIG_UPDATED_EVENT, refresh);
    window.addEventListener(BACKUP_APPLIED_EVENT, refresh);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(MODULE_CONFIG_UPDATED_EVENT, refresh);
      window.removeEventListener(BACKUP_APPLIED_EVENT, refresh);
      window.removeEventListener('storage', handleStorage);
    };
  }, [refresh]);

  return useMemo(
    () => ({
      config,
      refresh,
      setToggle: setModuleToggle,
      addOption: addModuleDictionaryItem,
      updateOption: updateModuleDictionaryItem,
      removeOption: removeModuleDictionaryItem,
      resetDictionary: resetModuleDictionary,
      resetSection: resetModuleSection,
      addCustomField: addModuleCustomField,
      removeCustomField: removeModuleCustomField,
      toggleCustomFieldHidden: toggleModuleCustomFieldHidden,
    }),
    [config, refresh],
  );
}

/**
 * Объединяет справочники брендов из настроек CRM и реальные бренды из карточек БД без дублей.
 */
export function mergeBrandOptions(
  ...sources: ReadonlyArray<ReadonlyArray<string | null | undefined> | undefined>
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const src of sources) {
    if (!src) continue;
    for (const raw of src) {
      const clean = String(raw ?? '').replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (lower === 'all' || lower === 'все' || lower === 'все бренды') continue;
      if (seen.has(lower)) continue;
      seen.add(lower);
      out.push(clean);
    }
  }
  return out;
}

const KNOWN_BRAND_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![a-zа-яё0-9])(?:apple|iphone|ipad|macbook|airpods|apple watch|imac|mac mini)(?![a-zа-яё0-9])/iu, 'Apple'],
  [/(?<![a-zа-яё0-9])(?:samsung|galaxy)(?![a-zа-яё0-9])/iu, 'Samsung'],
  [/(?<![a-zа-яё0-9])redmi(?![a-zа-яё0-9])/iu, 'Redmi'],
  [/(?<![a-zа-яё0-9])poco(?![a-zа-яё0-9])/iu, 'Poco'],
  [/(?<![a-zа-яё0-9])(?:xiaomi|mi)(?![a-zа-яё0-9])/iu, 'Xiaomi'],
  [/(?<![a-zа-яё0-9])(?:dyson|airwrap|supersonic|airstrait)(?![a-zа-яё0-9])/iu, 'Dyson'],
  [/(?<![a-zа-яё0-9])(?:google|pixel)(?![a-zа-яё0-9])/iu, 'Google'],
  [/(?<![a-zа-яё0-9])honor(?![a-zа-яё0-9])/iu, 'Honor'],
  [/(?<![a-zа-яё0-9])huawei(?![a-zа-яё0-9])/iu, 'Huawei'],
  [/(?<![a-zа-яё0-9])realme(?![a-zа-яё0-9])/iu, 'Realme'],
  [/(?<![a-zа-яё0-9])oneplus(?![a-zа-яё0-9])/iu, 'OnePlus'],
  [/(?<![a-zа-яё0-9])(?:nothing|cmf)(?![a-zа-яё0-9])/iu, 'Nothing'],
  [/(?<![a-zа-яё0-9])(?:sony|playstation|ps5|ps4|dualsense|xperia)(?![a-zа-яё0-9])/iu, 'Sony'],
  [/(?<![a-zа-яё0-9])(?:asus|vivobook|zenbook|rog)(?![a-zа-яё0-9])/iu, 'ASUS'],
  [/(?<![a-zа-яё0-9])(?:lenovo|thinkpad|ideapad)(?![a-zа-яё0-9])/iu, 'Lenovo'],
  [/(?<![a-zа-яё0-9])(?:nintendo|switch)(?![a-zа-яё0-9])/iu, 'Nintendo'],
  [/(?<![a-zа-яё0-9])(?:valve|steam deck)(?![a-zа-яё0-9])/iu, 'Valve'],
  [/(?<![a-zа-яё0-9])garmin(?![a-zа-яё0-9])/iu, 'Garmin'],
  [/(?<![a-zа-яё0-9])jbl(?![a-zа-яё0-9])/iu, 'JBL'],
  [/(?<![a-zа-яё0-9])dji(?![a-zа-яё0-9])/iu, 'DJI'],
  [/(?<![a-zа-яё0-9])whoop(?![a-zа-яё0-9])/iu, 'Whoop'],
  [/(?<![a-zа-яё0-9])pitaka(?![a-zа-яё0-9])/iu, 'Pitaka'],
  [/(?<![a-zа-яё0-9])remax(?![a-zа-яё0-9])/iu, 'Remax'],
  [/(?<![a-zа-яё0-9])baseus(?![a-zа-яё0-9])/iu, 'Baseus'],
  [/(?<![a-zа-яё0-9])hoco(?![a-zа-яё0-9])/iu, 'Hoco'],
  [/(?<![a-zа-яё0-9])ugreen(?![a-zа-яё0-9])/iu, 'Ugreen'],
  [/(?<![a-zа-яё0-9])anker(?![a-zа-яё0-9])/iu, 'Anker'],
];

/**
 * Честно определяет бренд из текста модели (включая добавленные пользователем бренды)
 * и возвращает `null`, если бренд неизвестен (НИКОГДА не возвращает «Смартфон»).
 */
export function detectKnownBrandFromText(
  rawText: string | null | undefined,
  knownBrands?: ReadonlyArray<string>,
): string | null {
  const clean = String(rawText ?? '').trim();
  if (clean.length < 2) return null;

  for (const [rx, canonical] of KNOWN_BRAND_PATTERNS) {
    if (rx.test(clean)) return canonical;
  }

  if (knownBrands && knownBrands.length > 0) {
    const lowerText = clean.toLowerCase();
    for (const candidate of knownBrands) {
      const cb = candidate.trim();
      if (cb.length < 2) continue;
      const lowerBrand = cb.toLowerCase();
      if (lowerBrand === 'смартфон' || lowerBrand === 'другой') continue;
      const escaped = lowerBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const boundaryRx = new RegExp(`(?<![a-zа-яё0-9])${escaped}(?![a-zа-яё0-9])`, 'iu');
      if (boundaryRx.test(lowerText)) {
        return cb;
      }
    }
  }

  return null;
}
