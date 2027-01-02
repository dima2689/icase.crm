import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';

export const MODULE_CONFIG_STORAGE_KEY = 'crm_module_config_v1';
export const CRM_MODULE_CONFIG_STORAGE_KEY = MODULE_CONFIG_STORAGE_KEY;
export const MODULE_CONFIG_UPDATED_EVENT = 'crm-module-config-updated';
const BACKUP_APPLIED_EVENT = 'crm-config-backup-applied';

export type ModuleSectionKey =
  | 'repairs'
  | 'stock'
  | 'pos'
  | 'preorders'
  | 'shifts'
  | 'clients'
  | 'tradeIn'
  | 'summary'
  | 'analytics'
  | 'print'
  | 'priceMonitor'
  | 'clientsPreorders';

export type CustomFieldType = 'text' | 'number' | 'boolean' | 'select';

export const DictionaryOptionItemSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  hidden: z.boolean().optional(),
});
export type DictionaryOptionItem = z.infer<typeof DictionaryOptionItemSchema>;

const RawPricedDictionaryItemSchema = z
  .object({
    id: z.string().trim().min(1),
    label: z.string().trim().optional(),
    name: z.string().trim().optional(),
    price: z.number().min(0).finite().optional(),
    defaultPrice: z.number().min(0).finite().optional(),
    hidden: z.boolean().optional(),
  })
  .refine(
    (v) => Boolean((v.label && v.label.trim()) || (v.name && v.name.trim())),
    'Required service label or name',
  )
  .transform((v) => {
    const cleanLabel = (v.label?.trim() || v.name?.trim() || 'Услуга');
    const rawNum = v.price ?? v.defaultPrice ?? 0;
    const cleanPrice = Number.isFinite(rawNum) && rawNum >= 0 ? Math.round(rawNum * 100) / 100 : 0;
    return {
      id: v.id,
      label: cleanLabel,
      name: cleanLabel,
      price: cleanPrice,
      defaultPrice: cleanPrice,
      ...(v.hidden ? { hidden: true } : {}),
    };
  });

export interface PricedDictionaryItem {
  id: string;
  label: string;
  name?: string;
  price: number;
  defaultPrice?: number;
  hidden?: boolean;
}

export const PricedDictionaryItemSchema: z.ZodType<
  PricedDictionaryItem,
  z.ZodTypeDef,
  unknown
> = RawPricedDictionaryItemSchema;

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
  showInPrint: z.boolean().optional(),
  hidden: z.boolean().optional(),
});
export type CustomFieldDefinition = z.infer<typeof CustomFieldDefinitionSchema>;
export type CustomFieldDef = CustomFieldDefinition;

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

export const DEFAULT_REPAIR_STATUS_TEMPLATES = {
  ready:
    'Здравствуйте, {clientName}! Ваш {model} (заказ №{orderNumber}) готов к выдаче. Сумма к оплате: {sum} ₽. Ждём вас в {storeName}!',
  awaitingApproval:
    'Здравствуйте, {clientName}! По вашему {model} (заказ №{orderNumber}) завершена диагностика. Стоимость ремонта: {sum} ₽. Подскажите, запускаем в работу?',
  accepted:
    'Здравствуйте, {clientName}! Ваш {model} принят в ремонт в {storeName} (заказ №{orderNumber}). Предварительная сумма: {sum} ₽. Сообщим по готовности!',
} as const;

function buildEarlySlugOptList(prefix: string, labels: readonly string[]): DictionaryOptionItem[] {
  return labels.map((label, idx) => ({
    id: `${prefix}_${idx + 1}`,
    label,
  }));
}

function makePricedItem(id: string, label: string, price: number, hidden?: boolean): PricedDictionaryItem {
  const safePrice = Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : 0;
  return {
    id,
    label,
    name: label,
    price: safePrice,
    defaultPrice: safePrice,
    ...(hidden ? { hidden: true } : {}),
  };
}

export const RepairsLogicSchema = z.object({
  autoLearnTac: z.boolean().default(true),
  autoPrintA4OnSave: z.boolean().default(false),
  statusMessageTemplates: z
    .object({
      ready: z.string().default(DEFAULT_REPAIR_STATUS_TEMPLATES.ready),
      awaitingApproval: z.string().default(DEFAULT_REPAIR_STATUS_TEMPLATES.awaitingApproval),
      accepted: z.string().default(DEFAULT_REPAIR_STATUS_TEMPLATES.accepted),
    })
    .default(() => ({ ...DEFAULT_REPAIR_STATUS_TEMPLATES })),
});
export type RepairsLogicConfig = z.infer<typeof RepairsLogicSchema>;

export const RepairsSectionConfigSchema = z.object({
  toggles: z.object({
    showImeiLookup: z.boolean().default(true),
    showPasscode: z.boolean().default(true),
    showFmiCheck: z.boolean().default(true),
    showConditionChips: z.boolean().default(true),
    showEquipmentChips: z.boolean().default(true),
    showDeadlineChips: z.boolean().default(true),
    showPartsCost: z.boolean().default(true),
    showPrepayment: z.boolean().default(true),
    showKit: z.boolean().default(true),
    showDueDate: z.boolean().default(true),
    showAppearance: z.boolean().default(true),
    showPhotos: z.boolean().default(true),
    showCustomFields: z.boolean().default(true),
  }),
  logic: RepairsLogicSchema.default(() => ({
    autoLearnTac: true,
    autoPrintA4OnSave: false,
    statusMessageTemplates: { ...DEFAULT_REPAIR_STATUS_TEMPLATES },
  })),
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
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type RepairsSectionConfig = z.infer<typeof RepairsSectionConfigSchema>;

export const StockLogicSchema = z.object({
  defaultAutoAddOnScan: z.boolean().default(false),
  staleDaysWarning: z.number().int().min(1).max(3650).default(30),
  staleDaysCritical: z.number().int().min(2).max(3650).default(60),
  maxPriceDropPercent: z.number().min(1).max(99).default(40),
});
export type StockLogicConfig = z.infer<typeof StockLogicSchema>;

export const StockSectionConfigSchema = z.object({
  toggles: z.object({
    showCostColumn: z.boolean().default(true),
    showMarginColumn: z.boolean().default(true),
    showSupplierColumn: z.boolean().default(false),
    showTurnoverFilter: z.boolean().default(true),
    showPricePreviewInReceive: z.boolean().default(true),
    showSupplierInReceive: z.boolean().default(true),
    showSimType: z.boolean().default(true),
    showExtraSupplierBlock: z.boolean().default(true),
    showUsedChecklist: z.boolean().default(true),
    showCustomFields: z.boolean().default(true),
  }),
  logic: StockLogicSchema.default(() => ({
    defaultAutoAddOnScan: false,
    staleDaysWarning: 30,
    staleDaysCritical: 60,
    maxPriceDropPercent: 40,
  })),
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
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type StockSectionConfig = z.infer<typeof StockSectionConfigSchema>;

export const PosLogicSchema = z.object({
  requireImeiForSerial: z.boolean().default(true),
  scannerSoundEnabled: z.boolean().default(true),
  autoPrintAfterSale: z.boolean().default(false),
  requireCustomerOnSale: z.boolean().default(false),
  maxSellerDiscountPct: z.number().min(0).max(100).default(0),
  hideOutOfStockInCatalog: z.boolean().default(true),
});
export type PosLogicConfig = z.infer<typeof PosLogicSchema>;

export const PosSectionConfigSchema = z.object({
  toggles: z.object({
    showCrossSellChips: z.boolean().default(true),
    showQuickServices: z.boolean().default(true),
    showPreorderBtn: z.boolean().default(true),
    showArbitraryItemBtn: z.boolean().default(true),
    showTradeInOffset: z.boolean().default(true),
    showDiscountReasons: z.boolean().default(true),
    showCrossSell: z.boolean().default(true),
    showCustomFields: z.boolean().default(true),
  }),
  logic: PosLogicSchema.default(() => ({
    requireImeiForSerial: true,
    scannerSoundEnabled: true,
    autoPrintAfterSale: false,
    requireCustomerOnSale: false,
    maxSellerDiscountPct: 0,
    hideOutOfStockInCatalog: true,
  })),
  dictionaries: z.object({
    quickServices: z.array(PricedDictionaryItemSchema),
    discountReasons: z.array(DictionaryOptionItemSchema),
    expenseCategories: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type PosSectionConfig = z.infer<typeof PosSectionConfigSchema>;

export const DEFAULT_AVITO_FOOTER_TEXT =
  'Гарантия 1 год • Перенос данных в подарок • ТЦ Союз';

export const TradeInLogicSchema = z.object({
  blockBuybackWithoutFmiOff: z.boolean().default(true),
  avitoDefaultFooterText: z.string().default(DEFAULT_AVITO_FOOTER_TEXT),
  autoCreateStockDraft: z.boolean().default(true),
  defaultMarginPercent: z.number().min(0).max(95).default(15),
});
export type TradeInLogicConfig = z.infer<typeof TradeInLogicSchema>;

export const TradeInSectionConfigSchema = z.object({
  toggles: z.object({
    showBatteryHealth: z.boolean().default(true),
    showFmiWarning: z.boolean().default(true),
    showAvitoGenerator: z.boolean().default(true),
    showDeductionsChecklist: z.boolean().default(true),
    showInspectionChecklist: z.boolean().default(true),
    showSellerPassport: z.boolean().default(true),
    showCustomFields: z.boolean().default(true),
  }),
  logic: TradeInLogicSchema.default(() => ({
    blockBuybackWithoutFmiOff: true,
    avitoDefaultFooterText: DEFAULT_AVITO_FOOTER_TEXT,
    autoCreateStockDraft: true,
    defaultMarginPercent: 15,
  })),
  dictionaries: z.object({
    checklistItems: z.array(PricedDictionaryItemSchema),
    conditionGrades: z.array(DictionaryOptionItemSchema),
    kitOptions: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type TradeInSectionConfig = z.infer<typeof TradeInSectionConfigSchema>;

export const PreordersLogicSchema = z.object({
  requirePrepaymentOnCreate: z.boolean().default(false),
  highlightOverdueDays: z.number().int().min(0).max(365).default(1),
  defaultPreorderReserveDays: z.number().int().min(1).max(180).default(7),
  requirePreorderPhone: z.boolean().default(true),
});
export type PreordersLogicConfig = z.infer<typeof PreordersLogicSchema>;

export const PreordersSectionConfigSchema = z.object({
  toggles: z.object({
    showPrepayment: z.boolean().default(true),
    showExpectedDate: z.boolean().default(true),
    showSupplierNote: z.boolean().default(true),
    showLeadSource: z.boolean().default(true),
    showPreorderCancelChips: z.boolean().default(true),
    showCustomFields: z.boolean().default(true),
  }),
  logic: PreordersLogicSchema.default(() => ({
    requirePrepaymentOnCreate: false,
    highlightOverdueDays: 1,
    defaultPreorderReserveDays: 7,
    requirePreorderPhone: true,
  })),
  dictionaries: z.object({
    leadSources: z.array(DictionaryOptionItemSchema),
    cancelReasons: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type PreordersSectionConfig = z.infer<typeof PreordersSectionConfigSchema>;

export const ShiftsLogicSchema = z.object({
  warnMidnightOpenShift: z.boolean().default(true),
  blockSalesWithoutOpenShift: z.boolean().default(true),
});
export type ShiftsLogicConfig = z.infer<typeof ShiftsLogicSchema>;

export const ShiftsSectionConfigSchema = z.object({
  toggles: z.object({
    showEncashmentBlock: z.boolean().default(true),
    showExpensesBlock: z.boolean().default(true),
    showReturnsBlock: z.boolean().default(true),
    showCashReconciliation: z.boolean().default(true),
    showCustomFields: z.boolean().default(true),
  }),
  logic: ShiftsLogicSchema.default(() => ({
    warnMidnightOpenShift: true,
    blockSalesWithoutOpenShift: true,
  })),
  dictionaries: z.object({
    expenseCategories: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type ShiftsSectionConfig = z.infer<typeof ShiftsSectionConfigSchema>;

export const ClientsLogicSchema = z.object({
  autoApplyTagDiscount: z.boolean().default(false),
  tagDiscounts: z.record(z.string(), z.number().min(0).max(99)).default(() => ({
    VIP: 5,
    'Постоянный': 3,
    'Опт': 7,
  })),
});
export type ClientsLogicConfig = z.infer<typeof ClientsLogicSchema>;

export const ClientsSectionConfigSchema = z.object({
  toggles: z.object({
    showPurchaseHistoryCol: z.boolean().default(true),
    showRepairsHistoryCol: z.boolean().default(true),
    showTotalSpentCol: z.boolean().default(true),
    showQuickMessengers: z.boolean().default(true),
    showClientBirthdayEmail: z.boolean().default(true),
    showClientTags: z.boolean().default(true),
    showBlacklistSection: z.boolean().default(true),
    showCustomFields: z.boolean().default(true),
  }),
  logic: ClientsLogicSchema.default(() => ({
    autoApplyTagDiscount: false,
    tagDiscounts: { VIP: 5, 'Постоянный': 3, 'Опт': 7 },
  })),
  dictionaries: z.object({
    clientTags: z.array(DictionaryOptionItemSchema),
    leadSources: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type ClientsSectionConfig = z.infer<typeof ClientsSectionConfigSchema>;

export const SummaryAnalyticsLogicSchema = z.object({
  defaultPeriod: z.enum(['today', '7d', '30d']).default('today'),
  dailyRevenueTarget: z.number().min(0).max(100_000_000).default(0),
  monthlyRevenueTarget: z.number().min(0).max(1_000_000_000).default(0),
  deductExpensesFromNetProfit: z.boolean().default(true),
});
export type SummaryAnalyticsLogicConfig = z.infer<typeof SummaryAnalyticsLogicSchema>;

export const SummaryAnalyticsSectionConfigSchema = z.object({
  toggles: z.object({
    showRevenueWidget: z.boolean().default(true),
    showMarginWidget: z.boolean().default(true),
    showTopSalesWidget: z.boolean().default(true),
    showStockValueWidget: z.boolean().default(true),
    showActiveRepairsWidget: z.boolean().default(true),
  }),
  logic: SummaryAnalyticsLogicSchema.default(() => ({
    defaultPeriod: 'today' as const,
    dailyRevenueTarget: 0,
    monthlyRevenueTarget: 0,
    deductExpensesFromNetProfit: true,
  })),
  dictionaries: z.object({}).default(() => ({})),
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type SummaryAnalyticsSectionConfig = z.infer<typeof SummaryAnalyticsSectionConfigSchema>;

export const PrintPriceMonitorLogicSchema = z.object({
  defaultLabelTemplateId: z.string().default(''),
  defaultPriceTagTemplateId: z.string().default(''),
  defaultA4TemplateId: z.string().default(''),
  priceDiffAlertPercent: z.number().min(1).max(99).default(5),
});
export type PrintPriceMonitorLogicConfig = z.infer<typeof PrintPriceMonitorLogicSchema>;

export const PrintPriceMonitorSectionConfigSchema = z.object({
  toggles: z.object({
    showPrintPreviewBeforePrint: z.boolean().default(true),
    showCompetitorDiffBadge: z.boolean().default(true),
  }),
  logic: PrintPriceMonitorLogicSchema.default(() => ({
    defaultLabelTemplateId: '',
    defaultPriceTagTemplateId: '',
    defaultA4TemplateId: '',
    priceDiffAlertPercent: 5,
  })),
  dictionaries: z.object({
    markupPresets: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type PrintPriceMonitorSectionConfig = z.infer<typeof PrintPriceMonitorSectionConfigSchema>;

export const ClientsPreordersLogicSchema = z.object({
  defaultPreorderReserveDays: z.number().int().min(1).max(180).default(7),
  requirePreorderPhone: z.boolean().default(true),
});
export type ClientsPreordersLogicConfig = z.infer<typeof ClientsPreordersLogicSchema>;

export const ClientsPreordersSectionConfigSchema = z.object({
  toggles: z.object({
    showClientBirthdayEmail: z.boolean().default(true),
    showClientTags: z.boolean().default(true),
    showBlacklistSection: z.boolean().default(true),
    showPreorderCancelChips: z.boolean().default(true),
    showCustomFields: z.boolean().default(true),
  }),
  logic: ClientsPreordersLogicSchema.default(() => ({
    defaultPreorderReserveDays: 7,
    requirePreorderPhone: true,
  })),
  dictionaries: z.object({
    leadSources: z.array(DictionaryOptionItemSchema),
    clientTags: z.array(DictionaryOptionItemSchema),
    cancelReasons: z.array(DictionaryOptionItemSchema),
  }),
  customFields: z.array(CustomFieldDefinitionSchema).default([]),
});
export type ClientsPreordersSectionConfig = z.infer<typeof ClientsPreordersSectionConfigSchema>;

export const CrmModuleConfigSchema = z.object({
  repairs: RepairsSectionConfigSchema,
  stock: StockSectionConfigSchema,
  pos: PosSectionConfigSchema,
  preorders: PreordersSectionConfigSchema,
  shifts: ShiftsSectionConfigSchema,
  clients: ClientsSectionConfigSchema,
  tradeIn: TradeInSectionConfigSchema,
  summary: SummaryAnalyticsSectionConfigSchema,
  analytics: SummaryAnalyticsSectionConfigSchema,
  print: PrintPriceMonitorSectionConfigSchema,
  priceMonitor: PrintPriceMonitorSectionConfigSchema,
  clientsPreorders: ClientsPreordersSectionConfigSchema,
  updatedAt: z.string(),
});
export const moduleConfigSchema = CrmModuleConfigSchema;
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
        showImeiLookup: true,
        showPasscode: true,
        showFmiCheck: true,
        showConditionChips: true,
        showEquipmentChips: true,
        showDeadlineChips: true,
        showPartsCost: true,
        showPrepayment: true,
        showKit: true,
        showDueDate: true,
        showAppearance: true,
        showPhotos: true,
        showCustomFields: true,
      },
      logic: {
        autoLearnTac: true,
        autoPrintA4OnSave: false,
        statusMessageTemplates: { ...DEFAULT_REPAIR_STATUS_TEMPLATES },
      },
      dictionaries: {
        brands: toOptList('rbrand', DEFAULT_REPAIR_BRAND_LABELS),
        deviceCategories: toOptList('rcat', DEFAULT_REPAIR_CATEGORY_LABELS),
        services: [
          makePricedItem('rep_svc_diag', 'Диагностика', 0),
          makePricedItem('rep_svc_display', 'Замена дисплея', 6500),
          makePricedItem('rep_svc_battery', 'Замена аккумулятора', 3500),
          makePricedItem('rep_svc_backglass', 'Замена задней крышки', 4500),
          makePricedItem('rep_svc_port', 'Замена разъёма зарядки', 2900),
          makePricedItem('rep_svc_board', 'Ремонт материнской платы', 8500),
          makePricedItem('rep_svc_modem', 'Восстановление сети', 6000),
          makePricedItem('rep_svc_water', 'Чистка после влаги', 3900),
          makePricedItem('rep_svc_data', 'Перенос данных', 1500),
          makePricedItem('rep_svc_flash', 'Прошивка / сброс', 2000),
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
        showCostColumn: true,
        showMarginColumn: true,
        showSupplierColumn: false,
        showTurnoverFilter: true,
        showPricePreviewInReceive: true,
        showSupplierInReceive: true,
        showSimType: true,
        showExtraSupplierBlock: true,
        showUsedChecklist: true,
        showCustomFields: true,
      },
      logic: {
        defaultAutoAddOnScan: false,
        staleDaysWarning: 30,
        staleDaysCritical: 60,
        maxPriceDropPercent: 40,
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
        showCrossSellChips: true,
        showQuickServices: true,
        showPreorderBtn: true,
        showArbitraryItemBtn: true,
        showTradeInOffset: true,
        showDiscountReasons: true,
        showCrossSell: true,
        showCustomFields: true,
      },
      logic: {
        requireImeiForSerial: true,
        scannerSoundEnabled: true,
        autoPrintAfterSale: false,
        requireCustomerOnSale: false,
        maxSellerDiscountPct: 0,
        hideOutOfStockInCatalog: true,
      },
      dictionaries: {
        quickServices: [
          makePricedItem('pos_qs_glass', 'Наклейка защитного стекла', 500),
          makePricedItem('pos_qs_film', 'Гидрогелевая плёнка', 990),
          makePricedItem('pos_qs_transfer', 'Перенос данных', 1500),
          makePricedItem('pos_qs_setup', 'Настройка нового устройства', 1000),
          makePricedItem('pos_qs_clean', 'Чистка динамиков и разъёма', 500),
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
    preorders: {
      toggles: {
        showPrepayment: true,
        showExpectedDate: true,
        showSupplierNote: true,
        showLeadSource: true,
        showPreorderCancelChips: true,
        showCustomFields: true,
      },
      logic: {
        requirePrepaymentOnCreate: false,
        highlightOverdueDays: 1,
        defaultPreorderReserveDays: 7,
        requirePreorderPhone: true,
      },
      dictionaries: {
        leadSources: toOptList('plsrc', [
          'Авито',
          'Сайт',
          'ТЦ Союз',
          'Рекомендация',
          'Магазин',
          'Telegram',
          'ВКонтакте',
          '2ГИС / Карты',
        ]),
        cancelReasons: toOptList('pcancel', [
          'Передумал',
          'Долго ждать',
          'Нашёл дешевле',
          'Нет у поставщика',
          'Изменилась модель / цвет',
        ]),
      },
      customFields: [],
    },
    shifts: {
      toggles: {
        showEncashmentBlock: true,
        showExpensesBlock: true,
        showReturnsBlock: true,
        showCashReconciliation: true,
        showCustomFields: true,
      },
      logic: {
        warnMidnightOpenShift: true,
        blockSalesWithoutOpenShift: true,
      },
      dictionaries: {
        expenseCategories: toOptList('sexp', [
          'Аренда',
          'Курьер',
          'Упаковка / расходники',
          'Хозтовары',
          'Реклама',
          'Прочее',
        ]),
      },
      customFields: [],
    },
    clients: {
      toggles: {
        showPurchaseHistoryCol: true,
        showRepairsHistoryCol: true,
        showTotalSpentCol: true,
        showQuickMessengers: true,
        showClientBirthdayEmail: true,
        showClientTags: true,
        showBlacklistSection: true,
        showCustomFields: true,
      },
      logic: {
        autoApplyTagDiscount: false,
        tagDiscounts: {
          VIP: 5,
          'Постоянный': 3,
          'Опт': 7,
        },
      },
      dictionaries: {
        clientTags: toOptList('ctag', [
          'VIP',
          'Постоянный',
          'Опт',
          'Проблемный',
        ]),
        leadSources: toOptList('clsrc', [
          'Авито',
          'Сайт',
          'ТЦ Союз',
          'Рекомендация',
          'Магазин',
          'Telegram',
          'ВКонтакте',
          '2ГИС / Карты',
        ]),
      },
      customFields: [],
    },
    tradeIn: {
      toggles: {
        showBatteryHealth: true,
        showFmiWarning: true,
        showAvitoGenerator: true,
        showDeductionsChecklist: true,
        showInspectionChecklist: true,
        showSellerPassport: true,
        showCustomFields: true,
      },
      logic: {
        blockBuybackWithoutFmiOff: true,
        avitoDefaultFooterText: DEFAULT_AVITO_FOOTER_TEXT,
        autoCreateStockDraft: true,
        defaultMarginPercent: 15,
      },
      dictionaries: {
        checklistItems: [
          makePricedItem('bat_under_85', 'АКБ ниже 85%', 3000),
          makePricedItem('bat_under_80', 'АКБ ниже 80% / требует замены', 5000),
          makePricedItem('screen_scratches', 'Царапины / потёртости на экране', 3000),
          makePricedItem('cracked_glass_body', 'Трещина стекла / сколы корпуса', 8000),
          makePricedItem(
            'replaced_display',
            'Менялся дисплей (не оригинал / True Tone не работает)',
            6000,
          ),
          makePricedItem('face_touch_id_dead', 'Не работает Face ID / Touch ID', 10000),
          makePricedItem('missing_box_cable', 'Нет коробки / кабеля', 1000),
        ],
        conditionGrades: toOptList('ugrade', [
          'Идеал',
          'Хорошее',
          'Есть следы использования',
          'Требует ремонта',
        ]),
        kitOptions: toOptList('ukit', [
          'Только устройство',
          'Коробка',
          'Кабель',
          'Полный комплект',
        ]),
      },
      customFields: [],
    },
    summary: {
      toggles: {
        showRevenueWidget: true,
        showMarginWidget: true,
        showTopSalesWidget: true,
        showStockValueWidget: true,
        showActiveRepairsWidget: true,
      },
      logic: {
        defaultPeriod: 'today',
        dailyRevenueTarget: 0,
        monthlyRevenueTarget: 0,
        deductExpensesFromNetProfit: true,
      },
      dictionaries: {},
      customFields: [],
    },
    analytics: {
      toggles: {
        showRevenueWidget: true,
        showMarginWidget: true,
        showTopSalesWidget: true,
        showStockValueWidget: true,
        showActiveRepairsWidget: true,
      },
      logic: {
        defaultPeriod: 'today',
        dailyRevenueTarget: 0,
        monthlyRevenueTarget: 0,
        deductExpensesFromNetProfit: true,
      },
      dictionaries: {},
      customFields: [],
    },
    print: {
      toggles: {
        showPrintPreviewBeforePrint: true,
        showCompetitorDiffBadge: true,
      },
      logic: {
        defaultLabelTemplateId: '',
        defaultPriceTagTemplateId: '',
        defaultA4TemplateId: '',
        priceDiffAlertPercent: 5,
      },
      dictionaries: {
        markupPresets: toOptList('mkp', [
          '+10%',
          '+15%',
          '+20%',
          '+3000 ₽',
          '+5000 ₽',
        ]),
      },
      customFields: [],
    },
    priceMonitor: {
      toggles: {
        showPrintPreviewBeforePrint: true,
        showCompetitorDiffBadge: true,
      },
      logic: {
        defaultLabelTemplateId: '',
        defaultPriceTagTemplateId: '',
        defaultA4TemplateId: '',
        priceDiffAlertPercent: 5,
      },
      dictionaries: {
        markupPresets: toOptList('mkp', [
          '+10%',
          '+15%',
          '+20%',
          '+3000 ₽',
          '+5000 ₽',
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
      logic: {
        defaultPreorderReserveDays: 7,
        requirePreorderPhone: true,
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
export const DEFAULT_MODULE_CONFIG: CrmModuleConfigV1 = DEFAULT_CRM_MODULE_CONFIG;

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
      const lbl = String(entry.label ?? entry.name ?? '').trim();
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
    const numPrice = Number(entry.price ?? entry.defaultPrice ?? entry.deductionRub ?? 0);
    const safePrice = Number.isFinite(numPrice) && numPrice >= 0 ? Math.round(numPrice * 100) / 100 : 0;
    out.push(makePricedItem(id, lbl, safePrice, entry.hidden === true));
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
    const lbl = String(entry.label ?? entry.name ?? '').trim();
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
    const lbl = String(entry.label ?? entry.name ?? '').trim();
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
      ...(entry.showInPrint === true ? { showInPrint: true } : {}),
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

function syncRepairsToggleAliases(
  rawToggles: unknown,
  normalized: RepairsSectionConfig['toggles'],
): RepairsSectionConfig['toggles'] {
  const raw = isPlainObj(rawToggles) ? rawToggles : {};
  const equipment =
    typeof raw.showEquipmentChips === 'boolean'
      ? raw.showEquipmentChips
      : typeof raw.showKit === 'boolean'
        ? raw.showKit
        : normalized.showEquipmentChips;
  const condition =
    typeof raw.showConditionChips === 'boolean'
      ? raw.showConditionChips
      : typeof raw.showAppearance === 'boolean'
        ? raw.showAppearance
        : normalized.showConditionChips;
  const deadline =
    typeof raw.showDeadlineChips === 'boolean'
      ? raw.showDeadlineChips
      : typeof raw.showDueDate === 'boolean'
        ? raw.showDueDate
        : normalized.showDeadlineChips;
  return {
    ...normalized,
    showEquipmentChips: equipment,
    showKit: equipment,
    showConditionChips: condition,
    showAppearance: condition,
    showDeadlineChips: deadline,
    showDueDate: deadline,
  };
}

function syncStockToggleAliases(
  rawToggles: unknown,
  normalized: StockSectionConfig['toggles'],
): StockSectionConfig['toggles'] {
  const raw = isPlainObj(rawToggles) ? rawToggles : {};
  const supInReceive =
    typeof raw.showSupplierInReceive === 'boolean'
      ? raw.showSupplierInReceive
      : typeof raw.showExtraSupplierBlock === 'boolean'
        ? raw.showExtraSupplierBlock
        : normalized.showSupplierInReceive;
  return {
    ...normalized,
    showSupplierInReceive: supInReceive,
    showExtraSupplierBlock: supInReceive,
  };
}

function syncPosToggleAliases(
  rawToggles: unknown,
  normalized: PosSectionConfig['toggles'],
): PosSectionConfig['toggles'] {
  const raw = isPlainObj(rawToggles) ? rawToggles : {};
  const crossSell =
    typeof raw.showCrossSellChips === 'boolean'
      ? raw.showCrossSellChips
      : typeof raw.showCrossSell === 'boolean'
        ? raw.showCrossSell
        : normalized.showCrossSellChips;
  return {
    ...normalized,
    showCrossSellChips: crossSell,
    showCrossSell: crossSell,
  };
}

function normalizeRepairsLogic(raw: unknown, fallback: RepairsLogicConfig): RepairsLogicConfig {
  if (!isPlainObj(raw)) {
    return {
      ...fallback,
      statusMessageTemplates: { ...fallback.statusMessageTemplates },
    };
  }
  const tplRaw = isPlainObj(raw.statusMessageTemplates) ? raw.statusMessageTemplates : {};
  return {
    autoLearnTac:
      typeof raw.autoLearnTac === 'boolean' ? raw.autoLearnTac : fallback.autoLearnTac,
    autoPrintA4OnSave:
      typeof raw.autoPrintA4OnSave === 'boolean'
        ? raw.autoPrintA4OnSave
        : fallback.autoPrintA4OnSave,
    statusMessageTemplates: {
      ready:
        typeof tplRaw.ready === 'string' && tplRaw.ready.trim()
          ? tplRaw.ready.trim()
          : fallback.statusMessageTemplates.ready,
      awaitingApproval:
        typeof tplRaw.awaitingApproval === 'string' && tplRaw.awaitingApproval.trim()
          ? tplRaw.awaitingApproval.trim()
          : fallback.statusMessageTemplates.awaitingApproval,
      accepted:
        typeof tplRaw.accepted === 'string' && tplRaw.accepted.trim()
          ? tplRaw.accepted.trim()
          : fallback.statusMessageTemplates.accepted,
    },
  };
}

function normalizeStockLogic(raw: unknown, fallback: StockLogicConfig): StockLogicConfig {
  if (!isPlainObj(raw)) return { ...fallback };
  const rawWarn = Number(raw.staleDaysWarning);
  const warn =
    Number.isFinite(rawWarn) && rawWarn >= 1 && rawWarn <= 3650
      ? Math.round(rawWarn)
      : fallback.staleDaysWarning;
  const rawCrit = Number(raw.staleDaysCritical);
  const crit =
    Number.isFinite(rawCrit) && rawCrit >= warn + 1 && rawCrit <= 3650
      ? Math.round(rawCrit)
      : Math.max(warn + 1, fallback.staleDaysCritical);
  const rawDrop = Number(raw.maxPriceDropPercent);
  const maxDrop =
    Number.isFinite(rawDrop) && rawDrop >= 1 && rawDrop <= 99
      ? Math.round(rawDrop * 10) / 10
      : fallback.maxPriceDropPercent;
  return {
    defaultAutoAddOnScan:
      typeof raw.defaultAutoAddOnScan === 'boolean'
        ? raw.defaultAutoAddOnScan
        : fallback.defaultAutoAddOnScan,
    staleDaysWarning: warn,
    staleDaysCritical: crit,
    maxPriceDropPercent: maxDrop,
  };
}

function normalizePosLogic(raw: unknown, fallback: PosLogicConfig): PosLogicConfig {
  if (!isPlainObj(raw)) return { ...fallback };
  return {
    requireImeiForSerial:
      typeof raw.requireImeiForSerial === 'boolean'
        ? raw.requireImeiForSerial
        : fallback.requireImeiForSerial,
    scannerSoundEnabled:
      typeof raw.scannerSoundEnabled === 'boolean'
        ? raw.scannerSoundEnabled
        : fallback.scannerSoundEnabled,
    autoPrintAfterSale:
      typeof raw.autoPrintAfterSale === 'boolean'
        ? raw.autoPrintAfterSale
        : fallback.autoPrintAfterSale,
    requireCustomerOnSale:
      typeof raw.requireCustomerOnSale === 'boolean'
        ? raw.requireCustomerOnSale
        : fallback.requireCustomerOnSale,
    maxSellerDiscountPct:
      typeof raw.maxSellerDiscountPct === 'number' &&
      Number.isFinite(raw.maxSellerDiscountPct) &&
      raw.maxSellerDiscountPct >= 0 &&
      raw.maxSellerDiscountPct <= 100
        ? Math.round(raw.maxSellerDiscountPct)
        : fallback.maxSellerDiscountPct,
    hideOutOfStockInCatalog:
      typeof raw.hideOutOfStockInCatalog === 'boolean'
        ? raw.hideOutOfStockInCatalog
        : fallback.hideOutOfStockInCatalog,
  };
}

function sanitizeNoInstallmentText(raw: string): string {
  return raw.replace(/\u0440\u0430\u0441\u0441\u0440\u043e\u0447\u043a[\u0430-\u044f\u0451]*/giu, '').replace(/\s{2,}/g, ' ').trim();
}

function normalizeTradeInLogic(raw: unknown, fallback: TradeInLogicConfig): TradeInLogicConfig {
  if (!isPlainObj(raw)) return { ...fallback };
  const rawPct = Number(raw.defaultMarginPercent);
  const rawFooter =
    typeof raw.avitoDefaultFooterText === 'string'
      ? sanitizeNoInstallmentText(raw.avitoDefaultFooterText)
      : '';
  return {
    blockBuybackWithoutFmiOff:
      typeof raw.blockBuybackWithoutFmiOff === 'boolean'
        ? raw.blockBuybackWithoutFmiOff
        : fallback.blockBuybackWithoutFmiOff,
    avitoDefaultFooterText: rawFooter || fallback.avitoDefaultFooterText,
    autoCreateStockDraft:
      typeof raw.autoCreateStockDraft === 'boolean'
        ? raw.autoCreateStockDraft
        : fallback.autoCreateStockDraft,
    defaultMarginPercent:
      Number.isFinite(rawPct) && rawPct >= 0 && rawPct <= 95
        ? Math.round(rawPct * 10) / 10
        : fallback.defaultMarginPercent,
  };
}

function normalizePreordersLogic(
  raw: unknown,
  fallback: PreordersLogicConfig,
): PreordersLogicConfig {
  if (!isPlainObj(raw)) return { ...fallback };
  const rawOverdue = Number(raw.highlightOverdueDays);
  const rawDays = Number(raw.defaultPreorderReserveDays);
  return {
    requirePrepaymentOnCreate:
      typeof raw.requirePrepaymentOnCreate === 'boolean'
        ? raw.requirePrepaymentOnCreate
        : fallback.requirePrepaymentOnCreate,
    highlightOverdueDays:
      Number.isFinite(rawOverdue) && rawOverdue >= 0 && rawOverdue <= 365
        ? Math.round(rawOverdue)
        : fallback.highlightOverdueDays,
    defaultPreorderReserveDays:
      Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 180
        ? Math.round(rawDays)
        : fallback.defaultPreorderReserveDays,
    requirePreorderPhone:
      typeof raw.requirePreorderPhone === 'boolean'
        ? raw.requirePreorderPhone
        : fallback.requirePreorderPhone,
  };
}

function normalizeShiftsLogic(raw: unknown, fallback: ShiftsLogicConfig): ShiftsLogicConfig {
  if (!isPlainObj(raw)) return { ...fallback };
  return {
    warnMidnightOpenShift:
      typeof raw.warnMidnightOpenShift === 'boolean'
        ? raw.warnMidnightOpenShift
        : fallback.warnMidnightOpenShift,
    blockSalesWithoutOpenShift:
      typeof raw.blockSalesWithoutOpenShift === 'boolean'
        ? raw.blockSalesWithoutOpenShift
        : fallback.blockSalesWithoutOpenShift,
  };
}

function normalizeClientsLogic(raw: unknown, fallback: ClientsLogicConfig): ClientsLogicConfig {
  if (!isPlainObj(raw)) {
    return {
      ...fallback,
      tagDiscounts: { ...fallback.tagDiscounts },
    };
  }
  const nextDiscounts: Record<string, number> = {};
  if (isPlainObj(raw.tagDiscounts)) {
    for (const [k, v] of Object.entries(raw.tagDiscounts)) {
      const key = k.trim();
      const num = Number(v);
      if (key && Number.isFinite(num) && num >= 0 && num <= 99) {
        nextDiscounts[key] = Math.round(num * 10) / 10;
      }
    }
  } else {
    Object.assign(nextDiscounts, fallback.tagDiscounts);
  }
  return {
    autoApplyTagDiscount:
      typeof raw.autoApplyTagDiscount === 'boolean'
        ? raw.autoApplyTagDiscount
        : fallback.autoApplyTagDiscount,
    tagDiscounts: nextDiscounts,
  };
}

function normalizeSummaryAnalyticsLogic(
  raw: unknown,
  fallback: SummaryAnalyticsLogicConfig,
): SummaryAnalyticsLogicConfig {
  if (!isPlainObj(raw)) return { ...fallback };
  const period =
    raw.defaultPeriod === 'today' || raw.defaultPeriod === '7d' || raw.defaultPeriod === '30d'
      ? raw.defaultPeriod
      : fallback.defaultPeriod;
  const daily = Number(raw.dailyRevenueTarget);
  const monthly = Number(raw.monthlyRevenueTarget);
  return {
    defaultPeriod: period,
    dailyRevenueTarget:
      Number.isFinite(daily) && daily >= 0 && daily <= 100_000_000
        ? Math.round(daily)
        : fallback.dailyRevenueTarget,
    monthlyRevenueTarget:
      Number.isFinite(monthly) && monthly >= 0 && monthly <= 1_000_000_000
        ? Math.round(monthly)
        : fallback.monthlyRevenueTarget,
    deductExpensesFromNetProfit:
      typeof raw.deductExpensesFromNetProfit === 'boolean'
        ? raw.deductExpensesFromNetProfit
        : fallback.deductExpensesFromNetProfit,
  };
}

function normalizePrintPriceMonitorLogic(
  raw: unknown,
  fallback: PrintPriceMonitorLogicConfig,
): PrintPriceMonitorLogicConfig {
  if (!isPlainObj(raw)) return { ...fallback };
  const alertPct = Number(raw.priceDiffAlertPercent);
  return {
    defaultLabelTemplateId:
      typeof raw.defaultLabelTemplateId === 'string'
        ? raw.defaultLabelTemplateId.trim()
        : fallback.defaultLabelTemplateId,
    defaultPriceTagTemplateId:
      typeof raw.defaultPriceTagTemplateId === 'string'
        ? raw.defaultPriceTagTemplateId.trim()
        : fallback.defaultPriceTagTemplateId,
    defaultA4TemplateId:
      typeof raw.defaultA4TemplateId === 'string'
        ? raw.defaultA4TemplateId.trim()
        : fallback.defaultA4TemplateId,
    priceDiffAlertPercent:
      Number.isFinite(alertPct) && alertPct >= 1 && alertPct <= 99
        ? Math.round(alertPct * 10) / 10
        : fallback.priceDiffAlertPercent,
  };
}

function normalizeClientsPreordersLogic(
  raw: unknown,
  fallback: ClientsPreordersLogicConfig,
): ClientsPreordersLogicConfig {
  if (!isPlainObj(raw)) return { ...fallback };
  const rawDays = Number(raw.defaultPreorderReserveDays);
  return {
    defaultPreorderReserveDays:
      Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 180
        ? Math.round(rawDays)
        : fallback.defaultPreorderReserveDays,
    requirePreorderPhone:
      typeof raw.requirePreorderPhone === 'boolean'
        ? raw.requirePreorderPhone
        : fallback.requirePreorderPhone,
  };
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

  const pre = isPlainObj(raw.preorders) ? raw.preorders : {};
  const preDict = isPlainObj(pre.dictionaries) ? pre.dictionaries : {};

  const shf = isPlainObj(raw.shifts) ? raw.shifts : {};
  const shfDict = isPlainObj(shf.dictionaries) ? shf.dictionaries : {};

  const cli = isPlainObj(raw.clients) ? raw.clients : {};
  const cliDict = isPlainObj(cli.dictionaries) ? cli.dictionaries : {};

  const sumRaw = isPlainObj(raw.summary)
    ? raw.summary
    : isPlainObj(raw.analytics)
      ? raw.analytics
      : {};
  const anaRaw = isPlainObj(raw.analytics) ? raw.analytics : sumRaw;

  const prnRaw = isPlainObj(raw.print)
    ? raw.print
    : isPlainObj(raw.priceMonitor)
      ? raw.priceMonitor
      : {};
  const prnDict = isPlainObj(prnRaw.dictionaries) ? prnRaw.dictionaries : {};
  const pmRaw = isPlainObj(raw.priceMonitor) ? raw.priceMonitor : prnRaw;
  const pmDict = isPlainObj(pmRaw.dictionaries) ? pmRaw.dictionaries : prnDict;

  const normalizedPreorders: PreordersSectionConfig = {
    toggles: normalizeToggles(
      isPlainObj(pre.toggles) ? pre.toggles : clp.toggles,
      def.preorders.toggles,
    ),
    logic: normalizePreordersLogic(
      isPlainObj(pre.logic) ? pre.logic : clp.logic,
      def.preorders.logic,
    ),
    dictionaries: {
      leadSources: normalizeOptionArray(
        preDict.leadSources ?? clpDict.leadSources,
        def.preorders.dictionaries.leadSources,
        'plsrc',
      ),
      cancelReasons: normalizeOptionArray(
        preDict.cancelReasons ?? clpDict.cancelReasons,
        def.preorders.dictionaries.cancelReasons,
        'pcancel',
      ),
    },
    customFields: normalizeCustomFields(pre.customFields),
  };

  const normalizedShifts: ShiftsSectionConfig = {
    toggles: normalizeToggles(shf.toggles, def.shifts.toggles),
    logic: normalizeShiftsLogic(shf.logic, def.shifts.logic),
    dictionaries: {
      expenseCategories: normalizeOptionArray(
        shfDict.expenseCategories ?? posDict.expenseCategories,
        def.shifts.dictionaries.expenseCategories,
        'sexp',
      ),
    },
    customFields: normalizeCustomFields(shf.customFields),
  };

  const normalizedClients: ClientsSectionConfig = {
    toggles: normalizeToggles(
      isPlainObj(cli.toggles) ? cli.toggles : clp.toggles,
      def.clients.toggles,
    ),
    logic: normalizeClientsLogic(cli.logic, def.clients.logic),
    dictionaries: {
      clientTags: normalizeOptionArray(
        cliDict.clientTags ?? clpDict.clientTags,
        def.clients.dictionaries.clientTags,
        'ctag',
      ),
      leadSources: normalizeOptionArray(
        cliDict.leadSources ?? clpDict.leadSources,
        def.clients.dictionaries.leadSources,
        'clsrc',
      ),
    },
    customFields: normalizeCustomFields(
      Array.isArray(cli.customFields) ? cli.customFields : clp.customFields,
    ),
  };

  const normalizedSummary: SummaryAnalyticsSectionConfig = {
    toggles: normalizeToggles(sumRaw.toggles, def.summary.toggles),
    logic: normalizeSummaryAnalyticsLogic(sumRaw.logic, def.summary.logic),
    dictionaries: {},
    customFields: normalizeCustomFields(sumRaw.customFields),
  };

  const normalizedAnalytics: SummaryAnalyticsSectionConfig = {
    toggles: normalizeToggles(anaRaw.toggles, normalizedSummary.toggles),
    logic: normalizeSummaryAnalyticsLogic(anaRaw.logic, normalizedSummary.logic),
    dictionaries: {},
    customFields: normalizeCustomFields(anaRaw.customFields),
  };

  const normalizedPrint: PrintPriceMonitorSectionConfig = {
    toggles: normalizeToggles(prnRaw.toggles, def.print.toggles),
    logic: normalizePrintPriceMonitorLogic(prnRaw.logic, def.print.logic),
    dictionaries: {
      markupPresets: normalizeOptionArray(
        prnDict.markupPresets,
        def.print.dictionaries.markupPresets,
        'mkp',
      ),
    },
    customFields: normalizeCustomFields(prnRaw.customFields),
  };

  const normalizedPriceMonitor: PrintPriceMonitorSectionConfig = {
    toggles: normalizeToggles(pmRaw.toggles, normalizedPrint.toggles),
    logic: normalizePrintPriceMonitorLogic(pmRaw.logic, normalizedPrint.logic),
    dictionaries: {
      markupPresets: normalizeOptionArray(
        pmDict.markupPresets,
        normalizedPrint.dictionaries.markupPresets,
        'mkp',
      ),
    },
    customFields: normalizeCustomFields(pmRaw.customFields),
  };

  return {
    repairs: {
      toggles: syncRepairsToggleAliases(
        rep.toggles,
        normalizeToggles(rep.toggles, def.repairs.toggles),
      ),
      logic: normalizeRepairsLogic(rep.logic, def.repairs.logic),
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
      toggles: syncStockToggleAliases(
        stk.toggles,
        normalizeToggles(stk.toggles, def.stock.toggles),
      ),
      logic: normalizeStockLogic(stk.logic, def.stock.logic),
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
      toggles: syncPosToggleAliases(
        pos.toggles,
        normalizeToggles(pos.toggles, def.pos.toggles),
      ),
      logic: normalizePosLogic(pos.logic, def.pos.logic),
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
    preorders: normalizedPreorders,
    shifts: normalizedShifts,
    clients: normalizedClients,
    tradeIn: {
      toggles: normalizeToggles(trd.toggles, def.tradeIn.toggles),
      logic: normalizeTradeInLogic(trd.logic, def.tradeIn.logic),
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
    summary: normalizedSummary,
    analytics: normalizedAnalytics,
    print: normalizedPrint,
    priceMonitor: normalizedPriceMonitor,
    clientsPreorders: {
      toggles: normalizeToggles(clp.toggles, def.clientsPreorders.toggles),
      logic: normalizeClientsPreordersLogic(clp.logic, def.clientsPreorders.logic),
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

export function notifyModuleConfigUpdated(detail?: { fromCloud?: boolean }): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(MODULE_CONFIG_UPDATED_EVENT, {
        detail: detail ?? {},
      }),
    );
  }
}

export function saveModuleConfig(
  next: CrmModuleConfigV1,
  options?: { fromCloud?: boolean; preserveUpdatedAt?: boolean },
): CrmModuleConfigV1 {
  const normalized = normalizeCrmModuleConfig({
    ...next,
    updatedAt:
      options?.preserveUpdatedAt && next.updatedAt ? next.updatedAt : new Date().toISOString(),
  });
  moduleConfigSlot.write(normalized);
  notifyModuleConfigUpdated({ fromCloud: options?.fromCloud });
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
      logic: {
        ...a.repairs.logic,
        ...b.repairs.logic,
        statusMessageTemplates: {
          ...a.repairs.logic.statusMessageTemplates,
          ...b.repairs.logic.statusMessageTemplates,
        },
      },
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
      logic: { ...a.stock.logic, ...b.stock.logic },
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
      logic: { ...a.pos.logic, ...b.pos.logic },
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
    preorders: {
      toggles: { ...a.preorders.toggles, ...b.preorders.toggles },
      logic: { ...a.preorders.logic, ...b.preorders.logic },
      dictionaries: {
        leadSources: mergeByLabel(a.preorders.dictionaries.leadSources, b.preorders.dictionaries.leadSources),
        cancelReasons: mergeByLabel(a.preorders.dictionaries.cancelReasons, b.preorders.dictionaries.cancelReasons),
      },
      customFields: mergeByLabel(a.preorders.customFields, b.preorders.customFields),
    },
    shifts: {
      toggles: { ...a.shifts.toggles, ...b.shifts.toggles },
      logic: { ...a.shifts.logic, ...b.shifts.logic },
      dictionaries: {
        expenseCategories: mergeByLabel(
          a.shifts.dictionaries.expenseCategories,
          b.shifts.dictionaries.expenseCategories,
        ),
      },
      customFields: mergeByLabel(a.shifts.customFields, b.shifts.customFields),
    },
    clients: {
      toggles: { ...a.clients.toggles, ...b.clients.toggles },
      logic: {
        ...a.clients.logic,
        ...b.clients.logic,
        tagDiscounts: {
          ...a.clients.logic.tagDiscounts,
          ...b.clients.logic.tagDiscounts,
        },
      },
      dictionaries: {
        clientTags: mergeByLabel(a.clients.dictionaries.clientTags, b.clients.dictionaries.clientTags),
        leadSources: mergeByLabel(a.clients.dictionaries.leadSources, b.clients.dictionaries.leadSources),
      },
      customFields: mergeByLabel(a.clients.customFields, b.clients.customFields),
    },
    tradeIn: {
      toggles: { ...a.tradeIn.toggles, ...b.tradeIn.toggles },
      logic: { ...a.tradeIn.logic, ...b.tradeIn.logic },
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
    summary: {
      toggles: { ...a.summary.toggles, ...b.summary.toggles },
      logic: { ...a.summary.logic, ...b.summary.logic },
      dictionaries: {},
      customFields: mergeByLabel(a.summary.customFields, b.summary.customFields),
    },
    analytics: {
      toggles: { ...a.analytics.toggles, ...b.analytics.toggles },
      logic: { ...a.analytics.logic, ...b.analytics.logic },
      dictionaries: {},
      customFields: mergeByLabel(a.analytics.customFields, b.analytics.customFields),
    },
    print: {
      toggles: { ...a.print.toggles, ...b.print.toggles },
      logic: { ...a.print.logic, ...b.print.logic },
      dictionaries: {
        markupPresets: mergeByLabel(a.print.dictionaries.markupPresets, b.print.dictionaries.markupPresets),
      },
      customFields: mergeByLabel(a.print.customFields, b.print.customFields),
    },
    priceMonitor: {
      toggles: { ...a.priceMonitor.toggles, ...b.priceMonitor.toggles },
      logic: { ...a.priceMonitor.logic, ...b.priceMonitor.logic },
      dictionaries: {
        markupPresets: mergeByLabel(
          a.priceMonitor.dictionaries.markupPresets,
          b.priceMonitor.dictionaries.markupPresets,
        ),
      },
      customFields: mergeByLabel(a.priceMonitor.customFields, b.priceMonitor.customFields),
    },
    clientsPreorders: {
      toggles: { ...a.clientsPreorders.toggles, ...b.clientsPreorders.toggles },
      logic: { ...a.clientsPreorders.logic, ...b.clientsPreorders.logic },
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
  const nextVal = Boolean(enabled);
  const nextToggles: Record<string, boolean> = {
    ...(current[section].toggles as Record<string, boolean>),
    [String(toggleKey)]: nextVal,
  };

  if (section === 'repairs') {
    if (toggleKey === 'showEquipmentChips' || toggleKey === 'showKit') {
      nextToggles.showEquipmentChips = nextVal;
      nextToggles.showKit = nextVal;
    } else if (toggleKey === 'showConditionChips' || toggleKey === 'showAppearance') {
      nextToggles.showConditionChips = nextVal;
      nextToggles.showAppearance = nextVal;
    } else if (toggleKey === 'showDeadlineChips' || toggleKey === 'showDueDate') {
      nextToggles.showDeadlineChips = nextVal;
      nextToggles.showDueDate = nextVal;
    }
  } else if (section === 'stock') {
    if (toggleKey === 'showSupplierInReceive' || toggleKey === 'showExtraSupplierBlock') {
      nextToggles.showSupplierInReceive = nextVal;
      nextToggles.showExtraSupplierBlock = nextVal;
    }
  } else if (section === 'pos') {
    if (toggleKey === 'showCrossSellChips' || toggleKey === 'showCrossSell') {
      nextToggles.showCrossSellChips = nextVal;
      nextToggles.showCrossSell = nextVal;
    }
  }

  const nextSection = {
    ...current[section],
    toggles: nextToggles as CrmModuleConfigV1[S]['toggles'],
  };
  const nextConfig: CrmModuleConfigV1 = {
    ...current,
    [section]: nextSection,
  };
  if (section === 'summary' || section === 'analytics') {
    nextConfig.summary = { ...nextConfig.summary, toggles: nextToggles as SummaryAnalyticsSectionConfig['toggles'] };
    nextConfig.analytics = { ...nextConfig.analytics, toggles: nextToggles as SummaryAnalyticsSectionConfig['toggles'] };
  } else if (section === 'print' || section === 'priceMonitor') {
    nextConfig.print = { ...nextConfig.print, toggles: nextToggles as PrintPriceMonitorSectionConfig['toggles'] };
    nextConfig.priceMonitor = { ...nextConfig.priceMonitor, toggles: nextToggles as PrintPriceMonitorSectionConfig['toggles'] };
  }
  return saveModuleConfig(nextConfig);
}

export function setModuleLogic<S extends ModuleSectionKey>(
  section: S,
  patch: Partial<CrmModuleConfigV1[S]['logic']>,
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  const mergedLogic = {
    ...(current[section].logic as Record<string, unknown>),
    ...(patch as Record<string, unknown>),
  };
  if (
    section === 'repairs' &&
    isPlainObj((patch as Partial<RepairsLogicConfig>).statusMessageTemplates)
  ) {
    mergedLogic.statusMessageTemplates = {
      ...current.repairs.logic.statusMessageTemplates,
      ...(patch as Partial<RepairsLogicConfig>).statusMessageTemplates,
    };
  }
  if (
    section === 'clients' &&
    isPlainObj((patch as Partial<ClientsLogicConfig>).tagDiscounts)
  ) {
    mergedLogic.tagDiscounts = {
      ...(patch as Partial<ClientsLogicConfig>).tagDiscounts,
    };
  }
  const nextConfig: CrmModuleConfigV1 = {
    ...current,
    [section]: {
      ...current[section],
      logic: mergedLogic as CrmModuleConfigV1[S]['logic'],
    },
  };
  if (section === 'summary' || section === 'analytics') {
    nextConfig.summary = { ...nextConfig.summary, logic: mergedLogic as SummaryAnalyticsLogicConfig };
    nextConfig.analytics = { ...nextConfig.analytics, logic: mergedLogic as SummaryAnalyticsLogicConfig };
  } else if (section === 'print' || section === 'priceMonitor') {
    nextConfig.print = { ...nextConfig.print, logic: mergedLogic as PrintPriceMonitorLogicConfig };
    nextConfig.priceMonitor = { ...nextConfig.priceMonitor, logic: mergedLogic as PrintPriceMonitorLogicConfig };
  }
  return saveModuleConfig(nextConfig);
}

export function addModuleDictionaryItem<S extends ModuleSectionKey>(
  section: S,
  dictionaryKey: keyof CrmModuleConfigV1[S]['dictionaries'] & string,
  labelInput: string,
  extra?: { price?: number; defaultPrice?: number; offsetDays?: number },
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
    (item) =>
      String(item.label ?? item.name ?? '')
        .trim()
        .toLowerCase() === cleanLabel.toLowerCase(),
  );

  const rawPrice = extra?.price ?? extra?.defaultPrice;

  if (existingIdx >= 0) {
    const updated: Record<string, unknown> = {
      ...list[existingIdx],
      label: cleanLabel,
      ...(isPriced ? { name: cleanLabel } : {}),
    };
    delete updated.hidden;
    if (isPriced && rawPrice !== undefined && Number.isFinite(rawPrice)) {
      const safeP = Math.max(0, Math.round(rawPrice * 100) / 100);
      updated.price = safeP;
      updated.defaultPrice = safeP;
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
      const safeP =
        rawPrice !== undefined && Number.isFinite(rawPrice)
          ? Math.max(0, Math.round(rawPrice * 100) / 100)
          : 0;
      newItem.name = cleanLabel;
      newItem.price = safeP;
      newItem.defaultPrice = safeP;
    }
    if (isOffset) {
      newItem.offsetDays =
        extra?.offsetDays !== undefined && Number.isFinite(extra.offsetDays)
          ? Math.max(0, Math.trunc(extra.offsetDays))
          : 1;
    }
    list.push(newItem);
  }

  const nextDicts = {
    ...sectionObj.dictionaries,
    [dictionaryKey]: list,
  };
  const nextConfig: CrmModuleConfigV1 = {
    ...current,
    [section]: {
      ...sectionObj,
      dictionaries: nextDicts,
    },
  };
  if (section === 'print' || section === 'priceMonitor') {
    nextConfig.print = { ...nextConfig.print, dictionaries: nextDicts as PrintPriceMonitorSectionConfig['dictionaries'] };
    nextConfig.priceMonitor = { ...nextConfig.priceMonitor, dictionaries: nextDicts as PrintPriceMonitorSectionConfig['dictionaries'] };
  }
  return saveModuleConfig(nextConfig);
}

export function updateModuleDictionaryItem<S extends ModuleSectionKey>(
  section: S,
  dictionaryKey: keyof CrmModuleConfigV1[S]['dictionaries'] & string,
  itemId: string,
  patch: {
    label?: string;
    name?: string;
    price?: number;
    defaultPrice?: number;
    offsetDays?: number;
    hidden?: boolean;
  },
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  const sectionObj = current[section];
  const dicts = sectionObj.dictionaries as Record<string, Array<Record<string, unknown>>>;
  const list = Array.isArray(dicts[dictionaryKey]) ? [...dicts[dictionaryKey]] : [];

  const isPriced =
    (section === 'repairs' && dictionaryKey === 'services') ||
    (section === 'pos' && dictionaryKey === 'quickServices') ||
    (section === 'tradeIn' && dictionaryKey === 'checklistItems');

  const nextList = list.map((item) => {
    if (String(item.id) !== String(itemId)) return item;
    const nextItem: Record<string, unknown> = { ...item };
    const nextLbl = (patch.label ?? patch.name)?.trim();
    if (nextLbl) {
      nextItem.label = nextLbl;
      if (isPriced) {
        nextItem.name = nextLbl;
      }
    }
    const rawPrice = patch.price ?? patch.defaultPrice;
    if (rawPrice !== undefined && Number.isFinite(rawPrice)) {
      const safeP = Math.max(0, Math.round(rawPrice * 100) / 100);
      nextItem.price = safeP;
      if (isPriced) {
        nextItem.defaultPrice = safeP;
      }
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
  const nextConfig: CrmModuleConfigV1 = {
    ...current,
    [section]: defaults[section],
  };
  if (section === 'summary' || section === 'analytics') {
    nextConfig.summary = defaults.summary;
    nextConfig.analytics = defaults.analytics;
  } else if (section === 'print' || section === 'priceMonitor') {
    nextConfig.print = defaults.print;
    nextConfig.priceMonitor = defaults.priceMonitor;
  }
  return saveModuleConfig(nextConfig);
}

export function resetAllModuleSections(): CrmModuleConfigV1 {
  return saveModuleConfig(createDefaultCrmModuleConfig());
}

export function addModuleCustomField<S extends ModuleSectionKey>(
  section: S,
  input: {
    label: string;
    type: CustomFieldType;
    options?: string[];
    required?: boolean;
    showInPrint?: boolean;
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
    ...(input.showInPrint ? { showInPrint: true } : {}),
  };

  return saveModuleConfig({
    ...current,
    [section]: {
      ...current[section],
      customFields: [...existing, newField],
    },
  });
}

export function updateModuleCustomField<S extends ModuleSectionKey>(
  section: S,
  fieldId: string,
  patch: {
    label?: string;
    type?: CustomFieldType;
    options?: string[];
    required?: boolean;
    hidden?: boolean;
  },
): CrmModuleConfigV1 {
  const current = loadModuleConfig();
  const nextFields = current[section].customFields.map((f) => {
    if (f.id !== fieldId) return f;
    const nextType = patch.type ?? f.type;
    const cleanOpts =
      patch.options !== undefined
        ? Array.from(new Set(patch.options.map((o) => o.trim()).filter(Boolean)))
        : f.options;
    const nextField: CustomFieldDefinition = {
      id: f.id,
      label: patch.label?.trim() || f.label,
      type: nextType,
      ...(nextType === 'select' && cleanOpts && cleanOpts.length > 0
        ? { options: cleanOpts }
        : {}),
      ...((patch.required ?? f.required) ? { required: true } : {}),
      ...((patch.hidden ?? f.hidden) ? { hidden: true } : {}),
    };
    return nextField;
  });

  return saveModuleConfig({
    ...current,
    [section]: {
      ...current[section],
      customFields: nextFields,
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

export interface UseModuleConfigBaseResult {
  config: CrmModuleConfigV1;
  refresh: () => void;
  setToggle: typeof setModuleToggle;
  setLogic: typeof setModuleLogic;
  addOption: typeof addModuleDictionaryItem;
  updateOption: typeof updateModuleDictionaryItem;
  removeOption: typeof removeModuleDictionaryItem;
  resetDictionary: typeof resetModuleDictionary;
  resetSection: typeof resetModuleSection;
  resetAllSections: typeof resetAllModuleSections;
  addCustomField: typeof addModuleCustomField;
  updateCustomField: typeof updateModuleCustomField;
  removeCustomField: typeof removeModuleCustomField;
  toggleCustomFieldHidden: typeof toggleModuleCustomFieldHidden;
}

export interface UseModuleSectionConfigResult<S extends ModuleSectionKey>
  extends UseModuleConfigBaseResult {
  sectionConfig: CrmModuleConfigV1[S];
}

export function useModuleConfig(): UseModuleConfigBaseResult;
export function useModuleConfig<S extends ModuleSectionKey>(
  sectionKey: S,
): UseModuleSectionConfigResult<S>;
export function useModuleConfig<S extends ModuleSectionKey>(
  sectionKey?: S,
): UseModuleConfigBaseResult | UseModuleSectionConfigResult<S> {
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
    const unsubSlot = moduleConfigSlot.subscribe((nextVal) => {
      setConfig(normalizeCrmModuleConfig(nextVal));
    });
    window.addEventListener(MODULE_CONFIG_UPDATED_EVENT, refresh);
    window.addEventListener(BACKUP_APPLIED_EVENT, refresh);
    window.addEventListener('storage', handleStorage);
    return () => {
      unsubSlot();
      window.removeEventListener(MODULE_CONFIG_UPDATED_EVENT, refresh);
      window.removeEventListener(BACKUP_APPLIED_EVENT, refresh);
      window.removeEventListener('storage', handleStorage);
    };
  }, [refresh]);

  return useMemo(() => {
    const base: UseModuleConfigBaseResult = {
      config,
      refresh,
      setToggle: setModuleToggle,
      setLogic: setModuleLogic,
      addOption: addModuleDictionaryItem,
      updateOption: updateModuleDictionaryItem,
      removeOption: removeModuleDictionaryItem,
      resetDictionary: resetModuleDictionary,
      resetSection: resetModuleSection,
      resetAllSections: resetAllModuleSections,
      addCustomField: addModuleCustomField,
      updateCustomField: updateModuleCustomField,
      removeCustomField: removeModuleCustomField,
      toggleCustomFieldHidden: toggleModuleCustomFieldHidden,
    };
    if (sectionKey) {
      return {
        ...base,
        sectionConfig: config[sectionKey],
      };
    }
    return base;
  }, [config, refresh, sectionKey]);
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

export const crmModuleConfigSlot = moduleConfigSlot;

export interface PosSaleRuleCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Проверяет настраиваемые без кода бизнес-правила Кассы (POS) перед проведением чека:
 * 1) Обязательность телефона клиента (`requireCustomerOnSale`);
 * 2) Максимальный % скидки для продавца (`maxSellerDiscountPct`, 0 = без лимита).
 */
export function evaluatePosSaleRules(params: {
  logic: Pick<PosLogicConfig, 'requireCustomerOnSale' | 'maxSellerDiscountPct'>;
  customerPhone?: string | null;
  baseGrossKopeks: number;
  totalMarkdownKopeks: number;
  canBypassDiscountLimit: boolean;
}): PosSaleRuleCheckResult {
  if (params.logic.requireCustomerOnSale) {
    const digits = String(params.customerPhone ?? '').replace(/\D+/g, '');
    if (digits.length < 10) {
      return {
        allowed: false,
        reason: 'По правилам магазина укажите номер телефона клиента перед закрытием чека.',
      };
    }
  }

  const maxPct = Number(params.logic.maxSellerDiscountPct) || 0;
  if (
    maxPct > 0 &&
    !params.canBypassDiscountLimit &&
    params.baseGrossKopeks > 0 &&
    params.totalMarkdownKopeks > 0
  ) {
    const actualPct = (params.totalMarkdownKopeks / params.baseGrossKopeks) * 100;
    if (actualPct > maxPct + 0.01) {
      return {
        allowed: false,
        reason: `Скидка ${actualPct.toFixed(1)}% превышает лимит для продавца (${maxPct}%). Обратитесь к администратору или уменьшите скидку.`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Возвращает только пользовательские поля, отмеченные флагом «Печатать в чеке / документе».
 */
export function formatPrintableCustomFields(
  defs: ReadonlyArray<CustomFieldDefinition>,
  values: CustomFieldValuesMap,
): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [];
  for (const def of defs) {
    if (def.hidden || !def.showInPrint) continue;
    const val = values[def.id];
    if (val === undefined || val === null || val === '' || val === false) continue;
    out.push({
      label: def.label,
      value: def.type === 'boolean' ? 'Да' : String(val).trim(),
    });
  }
  return out;
}
