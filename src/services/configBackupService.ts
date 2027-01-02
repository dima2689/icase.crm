import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { createStorageSlot } from '../core/storage/createStorageSlot';
import {
  loadModuleConfig,
  mergeCrmModuleConfigs,
  normalizeCrmModuleConfig,
  saveModuleConfig,
  type CrmModuleConfigV1,
} from '../core/config/moduleConfig';
import {
  loadCustomSavedViews,
  normalizeSavedViewsState,
  saveCustomSavedViews,
  type SavedViewsStateV1,
} from '../core/config/savedViews';
import {
  loadSectionGuideNotes,
  normalizeSectionGuideNotes,
  saveSectionGuideNotes,
} from '../core/config/sectionGuides';
import {
  loadTableColumnsState,
  normalizeTableColumnsState,
  saveTableColumnsState,
  type TableColumnsStateV1,
} from '../core/config/tableColumnsConfig';
import {
  loadRolePolicyOverrides,
  normalizeRolePolicyOverrides,
  saveRolePolicyOverrides,
  type RolePolicyOverridesV1,
} from '../core/rbac/rolePolicyMatrix';
import {
  clearStaffAuditEntries,
  getStaffAuditEntries,
  mergeStaffAuditEntries,
  type StaffAuditEntry,
} from '../core/telemetry/auditLog';
import {
  listPrintTemplatesSync,
  replaceAllPrintTemplatesInStorage,
} from '../api/printTemplates';
import {
  MESSENGER_TEMPLATES_STORAGE_KEY,
  type MessengerTemplateRecord,
} from '../utils/messengerLinks';
import {
  isScannerSoundEnabled,
  SCANNER_SOUND_STORAGE_KEY,
  setScannerSoundEnabled,
} from '../utils/scannerAudio';
import {
  isReceiveAutoPrintEnabled,
  RECEIVE_AUTOPRINT_STORAGE_KEY,
  setReceiveAutoPrintEnabled,
} from './stock/batchReceiveQueue';
import {
  PARKED_CARTS_STORAGE_KEY,
  type ParkedCartRecord,
} from '../hooks/useParkedCarts';
import { PAYROLL_STORAGE_KEY, type StoredPayrollStateV1 } from './analytics/payrollRules';
import {
  DAILY_PLAN_STORAGE_KEY,
  DAILY_PLAN_UPDATED_EVENT,
  normalizeDailyRevenuePlan,
  type DailyRevenuePlanStateV1,
} from './dailyPlanStorage';
import {
  LOCATIONS_CONFIG_STORAGE_KEY,
  normalizeLocationsConfig,
  notifyLocationsConfigUpdated,
  type LocationsConfigV1,
} from '../hooks/useVisibleLocations';
import {
  LOCAL_PRICE_MONITOR_SOURCES_KEY,
  type MarketPriceSourceConfig,
  type MarketSourcesConfig,
} from './marketPricesService';
import {
  loadMarketingConfig,
  MARKETING_CONFIG_STORAGE_KEY,
  MARKETING_UPDATED_EVENT,
  saveMarketingConfig,
  type MarketingExportConfig,
} from './marketingConfig';
import {
  getExtProxyAuthHeaders,
  isServerExtProxyPreferred,
} from '../utils/extProxyAuth';
import {
  escapeTelegramHtml,
  EXT_TELEGRAM_PROXY_BASE,
  loadTelegramAlertsConfig,
  saveTelegramAlertsConfig,
  TELEGRAM_ALERTS_STORAGE_KEY,
  TELEGRAM_ALERTS_UPDATED_EVENT,
  validateTelegramChatTargets,
  type TelegramAlertsConfig,
} from './telegramBotService';
import type { PrintTemplateRecord, QzRoutingSettings } from './printing/types';
import {
  CASH_OUT_OPS_STORAGE_KEY,
  CASH_OUT_OPS_UPDATED_EVENT,
  normalizeCashOutOperations,
  type CashOutOperationRecord,
} from './cashOutService';
import {
  LEARNED_EAN_STORAGE_KEY,
  LEARNED_TAC_STORAGE_KEY,
  normalizeLearnedEanMap,
  normalizeLearnedTacMap,
  type LearnedEanMap,
  type LearnedTacMap,
} from './stock/deviceRecognitionDb';
import {
  CUSTOM_TAC_STORAGE_KEY,
  QUICK_RECEIVE_MEMORY_KEY,
  type CustomTacEntry,
  type QuickReceiveMemoryRecord,
} from './stock/tacDatabase';
import {
  STOCK_RESERVATIONS_STORAGE_KEY,
  STOCK_RESERVATIONS_UPDATED_EVENT,
  type StockReservationsMap,
} from './stock/stockReservations';
import {
  normalizeServicesCatalog,
  SERVICES_CATALOG_STORAGE_KEY,
  SERVICES_CATALOG_UPDATED_EVENT,
  type ServiceItem,
} from './servicesCatalog';
import { TRADEIN_CHECKLIST_STORAGE_KEY } from './tradeInChecklist';
import {
  loadUsedPhotosMetaMap,
  normalizeUsedPhotosMetaMap,
  saveUsedPhotosMetaMap,
  type UsedPhotosMetaMap,
} from './stock/stockPhotoStorage';
import {
  WARRANTY_DEFAULTS_STORAGE_KEY,
  type WarrantyDefaultsConfig,
} from '../hooks/useWarrantyLookup';
import {
  normalizePosSerialPromptConfig,
  normalizeRecordedPosSaleSerialsMap,
  POS_SALE_SERIALS_STORAGE_KEY,
  POS_SALE_SERIALS_UPDATED_EVENT,
  POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY,
  POS_SERIAL_PROMPT_CONFIG_UPDATED_EVENT,
  type PosSerialPromptConfig,
  type RecordedPosSaleSerialsMap,
} from './posSerialPromptConfig';
import {
  normalizeWpMediaConfig,
  WP_MEDIA_CONFIG_STORAGE_KEY,
  WP_MEDIA_CONFIG_UPDATED_EVENT,
  type WpMediaClientConfig,
} from './woocommerce/wpMediaConfig';

export const CRM_BACKUP_SCHEMA_VERSION = 1 as const;
export const CRM_BACKUP_APP_ID = 'crm-pos' as const;
export const CRM_CONFIG_BACKUP_APPLIED_EVENT = 'crm-config-backup-applied';

const PRINT_TEMPLATES_SEEDED_KEY = 'icase_print_templates_seeded_ids_v1';
const QZ_SETTINGS_STORAGE_KEY = 'icase_qz_settings_v1';
const QZ_ROUTING_LEGACY_KEY = 'icase_qz_routing_v1';
const SBP_SETTINGS_STORAGE_KEY = 'crm_sbp_settings_v1';
const DEFAULT_POINT_STORAGE_KEY = 'icase_point';
const POS_ACTIVE_CART_DRAFT_KEY = 'crm_pos_active_cart_v1';
const RECEIVE_ACTIVE_DRAFT_KEY = 'crm_draft_receive_v1';
const INVENTORY_ACTIVE_DRAFT_KEY = 'icase_inventory_draft_v1';

export interface ActiveDraftsBackupSection {
  posActiveCart?: Record<string, unknown> | null;
  receiveDraft?: Record<string, unknown> | null;
  inventoryDraft?: Record<string, unknown> | null;
}

export interface PdfmeTemplatesBackupSection {
  templates: PrintTemplateRecord[];
  seededPresetIds?: string[];
}

export interface TacMemoryBackupSection {
  customTacMap: Record<string, CustomTacEntry>;
  quickReceiveMemory: Record<string, QuickReceiveMemoryRecord>;
  learnedEanMap?: LearnedEanMap;
  learnedTacMap?: LearnedTacMap;
}

export interface LearnedDevicesBackupSection {
  learnedEanMap: LearnedEanMap;
  learnedTacMap: LearnedTacMap;
}

export interface PrintersBackupSection {
  qzSettings: QzRoutingSettings | null;
  qzRoutingLegacy?: unknown;
}

export interface SbpBackupSection {
  enabled?: boolean;
  phone?: string;
  bankName?: string;
  recipientName?: string;
  qrStaticPayload?: string;
  merchantId?: string;
  apiKey?: string;
  secretKey?: string;
  merchantToken?: string;
  [key: string]: unknown;
}

export interface WorkstationBackupSection {
  defaultPointId: string | null;
  scannerSoundEnabled?: boolean | null;
  receiveAutoPrint?: boolean | null;
}

export interface CrmConfigBackupSections {
  pdfmeTemplates?: PdfmeTemplatesBackupSection | null;
  printers?: PrintersBackupSection | null;
  tacMemory?: TacMemoryBackupSection | null;
  learnedDevices?: LearnedDevicesBackupSection | null;
  payrollRules?: StoredPayrollStateV1 | null;
  telegram?: Partial<TelegramAlertsConfig> | null;
  marketing?: Partial<MarketingExportConfig> | null;
  sbp?: SbpBackupSection | null;
  warranty?: Partial<WarrantyDefaultsConfig> | null;
  tradeInChecklist?: unknown[] | null;
  messengerTemplates?: MessengerTemplateRecord[] | null;
  locations?: LocationsConfigV1 | null;
  stockReservations?: StockReservationsMap | null;
  servicesCatalog?: ServiceItem[] | null;
  cashOutOps?: CashOutOperationRecord[] | null;
  dailyPlan?: DailyRevenuePlanStateV1 | null;
  wpMedia?: Partial<WpMediaClientConfig> | null;
  usedPhotosMeta?: UsedPhotosMetaMap | null;
  posSerialPrompt?: Partial<PosSerialPromptConfig> | null;
  posSaleSerials?: RecordedPosSaleSerialsMap | null;
  posParkedCarts?: ParkedCartRecord[] | null;
  priceMonitorSources?: MarketSourcesConfig | null;
  workstation?: WorkstationBackupSection | null;
  activeDrafts?: ActiveDraftsBackupSection | null;
  uiPreferences?: Record<string, string> | null;
  moduleConfig?: CrmModuleConfigV1 | null;
  savedViews?: SavedViewsStateV1 | null;
  rolePolicies?: RolePolicyOverridesV1 | null;
  tableColumns?: TableColumnsStateV1 | null;
  guideNotes?: Record<string, string> | null;
  staffAuditLog?: StaffAuditEntry[] | null;
}

export interface CrmConfigBackupV1 {
  schemaVersion: 1;
  exportedAt: string;
  app: 'crm-pos';
  includesSecrets?: boolean;
  sections: CrmConfigBackupSections;
}

export type BackupRestoreMode = 'merge' | 'replace';

export interface BackupSectionSummaryItem {
  key: keyof CrmConfigBackupSections;
  label: string;
  detail: string;
  containsSecret?: boolean;
}

export interface ParsedBackupValidationResult {
  backup: CrmConfigBackupV1;
  summaryText: string;
  sectionItems: BackupSectionSummaryItem[];
  hasAnySecrets: boolean;
}

export interface LocalSettingsOverview {
  pdfmeTemplatesCount: number;
  tacEntriesCount: number;
  quickReceiveEntriesCount: number;
  hasPayrollRules: boolean;
  hasTelegramConfig: boolean;
  hasTelegramToken: boolean;
  hasMarketingConfig: boolean;
  hasWarrantyDefaults: boolean;
  hasQzPrinters: boolean;
  archivedLocationsCount: number;
  locationOverridesCount: number;
}

function readJsonFromLocalStorage<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonToLocalStorage(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error(`Переполнено локальное хранилище браузера при записи ключа «${key}»`);
  }
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function stripSecretsFromRecord<T extends Record<string, unknown>>(obj: T): T {
  const clone: Record<string, unknown> = { ...obj };
  for (const key of Object.keys(clone)) {
    if (/token|secret|apikey|api_key|password|privatekey/i.test(key)) {
      clone[key] = '';
    }
  }
  return clone as T;
}

function formatBackupFilenameTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `crm-backup-${yyyy}-${mm}-${dd}-${hh}${min}.json`;
}

/**
 * Возвращает живую сводку текущих локальных настроек кассы в браузере.
 */
export function getCurrentLocalSettingsOverview(): LocalSettingsOverview {
  const templates = listPrintTemplatesSync();
  const customTac = readJsonFromLocalStorage<Record<string, CustomTacEntry>>(
    CUSTOM_TAC_STORAGE_KEY,
  );
  const quickMem = readJsonFromLocalStorage<Record<string, QuickReceiveMemoryRecord>>(
    QUICK_RECEIVE_MEMORY_KEY,
  );
  const payroll = readJsonFromLocalStorage<StoredPayrollStateV1>(PAYROLL_STORAGE_KEY);
  const telegram = readJsonFromLocalStorage<Partial<TelegramAlertsConfig>>(
    TELEGRAM_ALERTS_STORAGE_KEY,
  );
  const marketing = readJsonFromLocalStorage<Partial<MarketingExportConfig>>(
    MARKETING_CONFIG_STORAGE_KEY,
  );
  const warranty = readJsonFromLocalStorage<Partial<WarrantyDefaultsConfig>>(
    WARRANTY_DEFAULTS_STORAGE_KEY,
  );
  const qz = readJsonFromLocalStorage<Partial<QzRoutingSettings>>(QZ_SETTINGS_STORAGE_KEY);
  const locCfg = normalizeLocationsConfig(readJsonFromLocalStorage<unknown>(LOCATIONS_CONFIG_STORAGE_KEY));

  const hasTelegramToken = Boolean(
    String(telegram?.botToken ?? '').trim() || String(marketing?.customBotToken ?? '').trim(),
  );

  const hasQzPrinters = Boolean(
    qz?.enabled ||
      qz?.printers?.label ||
      qz?.printers?.price_tag ||
      qz?.printers?.receipt ||
      qz?.printers?.document,
  );

  return {
    pdfmeTemplatesCount: templates.length,
    tacEntriesCount: customTac && isPlainRecord(customTac) ? Object.keys(customTac).length : 0,
    quickReceiveEntriesCount:
      quickMem && isPlainRecord(quickMem) ? Object.keys(quickMem).length : 0,
    hasPayrollRules: Boolean(payroll),
    hasTelegramConfig: Boolean(telegram?.chatId || telegram?.botToken || telegram?.enabled),
    hasTelegramToken,
    hasMarketingConfig: Boolean(marketing?.channelId || marketing?.avitoAddress),
    hasWarrantyDefaults: Boolean(warranty),
    hasQzPrinters,
    archivedLocationsCount: locCfg.archivedIds.length,
    locationOverridesCount: Object.keys(locCfg.overrides).length,
  };
}

/**
 * Собирает объект полного JSON-бэкапа всех локальных настроек рабочего места кассы.
 */
export function buildCrmBackupPayload(options?: { includeSecrets?: boolean }): CrmConfigBackupV1 {
  const includeSecrets = options?.includeSecrets ?? true;

  // 1. Шаблоны pdfme (гарантированно инициализирует дефолты + кастомные шаблоны)
  const templates = listPrintTemplatesSync();
  const seededIds =
    readJsonFromLocalStorage<string[]>(PRINT_TEMPLATES_SEEDED_KEY) ??
    templates.map((t) => t.id);

  // 2. Принтеры и QZ Tray
  const qzSettings = readJsonFromLocalStorage<QzRoutingSettings>(QZ_SETTINGS_STORAGE_KEY);
  const qzRoutingLegacy = readJsonFromLocalStorage<unknown>(QZ_ROUTING_LEGACY_KEY);

  // 3. Самообучаемая база TAC, EAN/MPN коробок и память быстрой приёмки
  const learnedEanMap = normalizeLearnedEanMap(
    readJsonFromLocalStorage<unknown>(LEARNED_EAN_STORAGE_KEY),
  );
  const learnedTacMap = normalizeLearnedTacMap(
    readJsonFromLocalStorage<unknown>(LEARNED_TAC_STORAGE_KEY),
  );
  const customTacMap =
    readJsonFromLocalStorage<Record<string, CustomTacEntry>>(CUSTOM_TAC_STORAGE_KEY) ?? {};
  const quickReceiveMemory =
    readJsonFromLocalStorage<Record<string, QuickReceiveMemoryRecord>>(
      QUICK_RECEIVE_MEMORY_KEY,
    ) ?? {};

  // 4. Правила зарплаты и мотивации
  const payrollRules = readJsonFromLocalStorage<StoredPayrollStateV1>(PAYROLL_STORAGE_KEY);

  // 5. Telegram-уведомления владельцу
  const rawTelegram = readJsonFromLocalStorage<Partial<TelegramAlertsConfig>>(
    TELEGRAM_ALERTS_STORAGE_KEY,
  );
  const telegram = rawTelegram
    ? includeSecrets
      ? { ...rawTelegram }
      : { ...rawTelegram, botToken: '' }
    : null;

  // 6. Telegram-канал и Авито XML
  const rawMarketing = readJsonFromLocalStorage<Partial<MarketingExportConfig>>(
    MARKETING_CONFIG_STORAGE_KEY,
  );
  const marketing = rawMarketing
    ? includeSecrets
      ? { ...rawMarketing }
      : { ...rawMarketing, customBotToken: '' }
    : null;

  // 7. Локальные настройки СБП (если заданы на рабочем месте)
  const rawSbp = readJsonFromLocalStorage<SbpBackupSection>(SBP_SETTINGS_STORAGE_KEY);
  const sbp = rawSbp ? (includeSecrets ? { ...rawSbp } : stripSecretsFromRecord(rawSbp)) : null;

  // 8. Сроки гарантии по умолчанию (Новые / Б/У)
  const warranty = readJsonFromLocalStorage<Partial<WarrantyDefaultsConfig>>(
    WARRANTY_DEFAULTS_STORAGE_KEY,
  );

  // 9. Чек-лист Trade-In и шаблоны сообщений WhatsApp / Telegram
  const tradeInChecklist = readJsonFromLocalStorage<unknown[]>(TRADEIN_CHECKLIST_STORAGE_KEY);
  const messengerTemplates = readJsonFromLocalStorage<MessengerTemplateRecord[]>(
    MESSENGER_TEMPLATES_STORAGE_KEY,
  );

  // 9b. Видимость, архив и реквизиты точек/складов (crm_locations_config_v1)
  const rawLocations = readJsonFromLocalStorage<unknown>(LOCATIONS_CONFIG_STORAGE_KEY);
  const locations = rawLocations ? normalizeLocationsConfig(rawLocations) : null;

  // 9c. Активные резервы IMEI / товаров под клиентов (crm_stock_reservations_v1)
  const stockReservations = readJsonFromLocalStorage<StockReservationsMap>(
    STOCK_RESERVATIONS_STORAGE_KEY,
  );
  const rawServicesCatalog = readJsonFromLocalStorage<unknown>(SERVICES_CATALOG_STORAGE_KEY);
  const servicesCatalog = Array.isArray(rawServicesCatalog)
    ? normalizeServicesCatalog(rawServicesCatalog)
    : null;

  // 9d. Инкассации и мелкие хозрасходы по сменам (crm_cash_out_ops_v1)
  const rawCashOutOps = readJsonFromLocalStorage<unknown>(CASH_OUT_OPS_STORAGE_KEY);
  const cashOutOps = Array.isArray(rawCashOutOps)
    ? normalizeCashOutOperations(rawCashOutOps)
    : null;

  // 9e. Дневной план выручки (crm_daily_plan_v1)
  const rawDailyPlan = readJsonFromLocalStorage<unknown>(DAILY_PLAN_STORAGE_KEY);
  const dailyPlan = rawDailyPlan ? normalizeDailyRevenuePlan(rawDailyPlan) : null;

  // 9f. Настройки загрузки медиа в WordPress / WooCommerce (crm_wp_media_config_v1)
  const rawWpMedia = readJsonFromLocalStorage<unknown>(WP_MEDIA_CONFIG_STORAGE_KEY);
  const normWpMedia = rawWpMedia ? normalizeWpMediaConfig(rawWpMedia) : null;
  const wpMedia =
    normWpMedia &&
    (normWpMedia.siteUrl ||
      normWpMedia.wpUsername ||
      normWpMedia.wpAppPassword ||
      normWpMedia.wcConsumerKey)
      ? includeSecrets
        ? { ...normWpMedia }
        : {
            ...normWpMedia,
            wpAppPassword: '',
            wcConsumerKey: '',
            wcConsumerSecret: '',
          }
      : null;

  // 9g. Синхронизированные ссылки и метаданные фото Б/У устройств (IndexedDB + кэш памяти)
  const normUsedPhotosMeta = loadUsedPhotosMetaMap();
  const usedPhotosMeta =
    Object.keys(normUsedPhotosMeta).length > 0 ? normUsedPhotosMeta : null;

  // 9h. Настройки запроса IMEI / S/N в POS-кассе (crm_pos_serial_prompt_config_v1) и журнал введённых серийников (crm_pos_sale_serials_v1)
  const rawPosSerialPrompt = readJsonFromLocalStorage<unknown>(
    POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY,
  );
  const posSerialPrompt = rawPosSerialPrompt
    ? normalizePosSerialPromptConfig(rawPosSerialPrompt)
    : null;

  const rawPosSaleSerials = readJsonFromLocalStorage<unknown>(POS_SALE_SERIALS_STORAGE_KEY);
  const normPosSaleSerials = rawPosSaleSerials
    ? normalizeRecordedPosSaleSerialsMap(rawPosSaleSerials)
    : {};
  const posSaleSerials =
    Object.keys(normPosSaleSerials).length > 0 ? normPosSaleSerials : null;

  // 9i. Источники мониторинга цен поставщиков и конкурентов (crm_price_monitor_sources_v1)
  const rawPriceSources = readJsonFromLocalStorage<unknown>(LOCAL_PRICE_MONITOR_SOURCES_KEY);
  const priceMonitorSources =
    isPlainRecord(rawPriceSources) &&
    (Array.isArray(rawPriceSources.suppliers) || Array.isArray(rawPriceSources.competitors))
      ? {
          suppliers: Array.isArray(rawPriceSources.suppliers)
            ? (rawPriceSources.suppliers as MarketPriceSourceConfig[])
            : [],
          competitors: Array.isArray(rawPriceSources.competitors)
            ? (rawPriceSources.competitors as MarketPriceSourceConfig[])
            : [],
        }
      : null;

  // 10. Привязка точки на ПК + звук сканера + автопечать ценников при приёмке
  const defaultPointId =
    typeof window !== 'undefined'
      ? window.localStorage.getItem(DEFAULT_POINT_STORAGE_KEY)
      : null;
  const hasScannerSoundKey =
    typeof window !== 'undefined' &&
    window.localStorage.getItem(SCANNER_SOUND_STORAGE_KEY) !== null;
  const scannerSoundEnabled = hasScannerSoundKey ? isScannerSoundEnabled() : null;
  const hasReceiveAutoPrintKey =
    typeof window !== 'undefined' &&
    window.localStorage.getItem(RECEIVE_AUTOPRINT_STORAGE_KEY) !== null;
  const receiveAutoPrint = hasReceiveAutoPrintKey ? isReceiveAutoPrintEnabled() : null;
  const rawParkedCarts = readJsonFromLocalStorage<unknown>(PARKED_CARTS_STORAGE_KEY);
  const posParkedCarts =
    Array.isArray(rawParkedCarts) && rawParkedCarts.length > 0
      ? (rawParkedCarts.filter(
          (c): c is ParkedCartRecord =>
            isPlainRecord(c) && typeof c.id === 'string' && Array.isArray(c.items),
        ))
      : null;

  return {
    schemaVersion: CRM_BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    app: CRM_BACKUP_APP_ID,
    includesSecrets: includeSecrets,
    sections: {
      pdfmeTemplates: {
        templates,
        seededPresetIds: Array.isArray(seededIds) ? seededIds : [],
      },
      printers:
        qzSettings || qzRoutingLegacy !== null
          ? {
              qzSettings,
              ...(qzRoutingLegacy !== null ? { qzRoutingLegacy } : {}),
            }
          : null,
      tacMemory: {
        customTacMap: isPlainRecord(customTacMap) ? customTacMap : {},
        quickReceiveMemory: isPlainRecord(quickReceiveMemory) ? quickReceiveMemory : {},
        learnedEanMap,
        learnedTacMap,
      },
      learnedDevices:
        Object.keys(learnedEanMap).length > 0 || Object.keys(learnedTacMap).length > 0
          ? { learnedEanMap, learnedTacMap }
          : null,
      payrollRules: payrollRules ?? null,
      telegram,
      marketing,
      sbp,
      warranty: warranty ?? null,
      tradeInChecklist: Array.isArray(tradeInChecklist) ? tradeInChecklist : null,
      messengerTemplates: Array.isArray(messengerTemplates) ? messengerTemplates : null,
      locations,
      stockReservations,
      servicesCatalog,
      cashOutOps,
      dailyPlan,
      wpMedia,
      usedPhotosMeta,
      posSerialPrompt,
      posSaleSerials,
      posParkedCarts: posParkedCarts && posParkedCarts.length > 0 ? posParkedCarts : null,
      priceMonitorSources,
      moduleConfig: loadModuleConfig(),
      savedViews: loadCustomSavedViews(),
      rolePolicies: loadRolePolicyOverrides(),
      tableColumns: loadTableColumnsState(),
      guideNotes: loadSectionGuideNotes(),
      staffAuditLog: getStaffAuditEntries(),
      workstation:
        defaultPointId || scannerSoundEnabled !== null || receiveAutoPrint !== null
          ? {
              defaultPointId: defaultPointId ?? null,
              ...(scannerSoundEnabled !== null ? { scannerSoundEnabled } : {}),
              ...(receiveAutoPrint !== null ? { receiveAutoPrint } : {}),
            }
          : null,
      activeDrafts: (() => {
        const posActiveCart = readJsonFromLocalStorage<Record<string, unknown>>(POS_ACTIVE_CART_DRAFT_KEY);
        const receiveDraft = readJsonFromLocalStorage<Record<string, unknown>>(RECEIVE_ACTIVE_DRAFT_KEY);
        const inventoryDraft = readJsonFromLocalStorage<Record<string, unknown>>(INVENTORY_ACTIVE_DRAFT_KEY);
        const safePos = isPlainRecord(posActiveCart) ? posActiveCart : null;
        const safeRec = isPlainRecord(receiveDraft) ? receiveDraft : null;
        const safeInv = isPlainRecord(inventoryDraft) ? inventoryDraft : null;
        if (!safePos && !safeRec && !safeInv) return null;
        return {
          ...(safePos ? { posActiveCart: safePos } : {}),
          ...(safeRec ? { receiveDraft: safeRec } : {}),
          ...(safeInv ? { inventoryDraft: safeInv } : {}),
        };
      })(),
      uiPreferences: (() => {
        if (typeof window === 'undefined') return null;
        const prefs: Record<string, string> = {};
        try {
          for (let i = 0; i < window.localStorage.length; i += 1) {
            const k = window.localStorage.key(i);
            if (k && k.startsWith('crm_page_')) {
              const v = window.localStorage.getItem(k);
              if (v !== null) prefs[k] = v;
            }
          }
        } catch {
          return null;
        }
        return Object.keys(prefs).length > 0 ? prefs : null;
      })(),
    },
  };
}

/**
 * Экспортирует все локальные настройки кассы в единый файл `crm-backup-YYYY-MM-DD-HHmm.json`.
 */
export function exportCrmBackup(options?: { includeSecrets?: boolean }): {
  backup: CrmConfigBackupV1;
  filename: string;
} {
  const backup = buildCrmBackupPayload(options);
  const filename = formatBackupFilenameTimestamp(new Date());
  const jsonText = JSON.stringify(backup, null, 2);

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  recordCrmBackupCompleted();
  return { backup, filename };
}

function pluralizeRu(count: number, one: string, few: string, many: string): string {
  const mod100 = Math.abs(count) % 100;
  const mod10 = mod100 % 10;
  if (mod100 > 10 && mod100 < 20) return many;
  if (mod10 > 1 && mod10 < 5) return few;
  if (mod10 === 1) return one;
  return many;
}

/**
 * Проверяет JSON-файл резервной копии, версию схемы и формирует понятную сводку перед импортом.
 */
export function parseAndValidateBackup(fileText: string): ParsedBackupValidationResult {
  const trimmed = String(fileText ?? '').trim();
  if (!trimmed) {
    throw new Error('Выбранный файл пуст. Загрузите корректный JSON-файл резервной копии кассы.');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    throw new Error('Файл повреждён или не является валидным JSON.');
  }

  if (!isPlainRecord(raw)) {
    throw new Error('Некорректный формат резервной копии: корневой элемент должен быть JSON-объектом.');
  }

  const version = Number(raw.schemaVersion);
  if (version !== CRM_BACKUP_SCHEMA_VERSION) {
    throw new Error(
      `Неподдерживаемая версия схемы резервной копии (schemaVersion: ${String(raw.schemaVersion ?? 'не указана')}). Ожидается версия ${CRM_BACKUP_SCHEMA_VERSION}.`,
    );
  }

  if (raw.app !== undefined && raw.app !== 'crm-pos' && raw.app !== 'icase-crm') {
    throw new Error(
      `Файл создан другим приложением (${String(raw.app)}). Ожидается резервная копия кассы (app: "crm-pos").`,
    );
  }

  if (!isPlainRecord(raw.sections)) {
    throw new Error('В файле отсутствует обязательный раздел "sections" с настройками кассы.');
  }

  const sections = raw.sections as CrmConfigBackupSections;
  const summaryParts: string[] = [];
  const sectionItems: BackupSectionSummaryItem[] = [];
  let hasAnySecrets = false;

  // 1. pdfmeTemplates
  if (
    sections.pdfmeTemplates &&
    Array.isArray(sections.pdfmeTemplates.templates) &&
    sections.pdfmeTemplates.templates.length > 0
  ) {
    const count = sections.pdfmeTemplates.templates.length;
    const phrase = `${count} ${pluralizeRu(count, 'шаблон', 'шаблона', 'шаблонов')} pdfme`;
    summaryParts.push(phrase);
    sectionItems.push({
      key: 'pdfmeTemplates',
      label: 'Шаблоны печати pdfme',
      detail: `${count} шт. (ценники, этикетки IMEI, чеки, акты и талоны)`,
    });
  }

  // 2. tacMemory
  if (sections.tacMemory && isPlainRecord(sections.tacMemory)) {
    const tacCount = isPlainRecord(sections.tacMemory.customTacMap)
      ? Object.keys(sections.tacMemory.customTacMap).length
      : 0;
    const memCount = isPlainRecord(sections.tacMemory.quickReceiveMemory)
      ? Object.keys(sections.tacMemory.quickReceiveMemory).length
      : 0;
    const totalTac = tacCount + memCount;
    if (totalTac > 0) {
      summaryParts.push(
        `${totalTac} ${pluralizeRu(totalTac, 'запись', 'записи', 'записей')} TAC`,
      );
      sectionItems.push({
        key: 'tacMemory',
        label: 'Самообучаемая база TAC и память приёмки',
        detail: `Кодов TAC: ${tacCount}, карточек автоподстановки цен: ${memCount}`,
      });
    }
  }

  // 3. printers
  if (sections.printers?.qzSettings) {
    summaryParts.push('маршрутизация принтеров QZ Tray');
    const p = sections.printers.qzSettings.printers;
    const boundCount = [p?.label, p?.price_tag, p?.receipt, p?.document].filter(Boolean).length;
    sectionItems.push({
      key: 'printers',
      label: 'Принтеры и QZ Tray',
      detail:
        boundCount > 0
          ? `Назначено принтеров по ролям: ${boundCount}`
          : 'Параметры прямой печати и формата ценников',
    });
  }

  // 4. payrollRules
  if (sections.payrollRules && isPlainRecord(sections.payrollRules)) {
    summaryParts.push('правила зарплаты');
    const adjCount = isPlainRecord(sections.payrollRules.adjustments)
      ? Object.keys(sections.payrollRules.adjustments).length
      : 0;
    sectionItems.push({
      key: 'payrollRules',
      label: 'Зарплата и мотивация продавцов',
      detail:
        adjCount > 0
          ? `Ставки по 5 категориям + ${adjCount} записей премий/штрафов`
          : 'Ставка за выход и комиссии по 5 категориям',
    });
  }

  // 5. telegram
  if (sections.telegram && isPlainRecord(sections.telegram)) {
    const hasToken = Boolean(String(sections.telegram.botToken ?? '').trim());
    if (hasToken) hasAnySecrets = true;
    summaryParts.push('настройки Telegram');
    sectionItems.push({
      key: 'telegram',
      label: 'Telegram-уведомления владельцу',
      detail: hasToken
        ? 'Включая Bot Token, Chat ID и триггеры антифрода'
        : 'Chat ID и триггеры антифрода (без секретного токена)',
      containsSecret: hasToken,
    });
  }

  // 6. marketing
  if (sections.marketing && isPlainRecord(sections.marketing)) {
    const hasToken = Boolean(String(sections.marketing.customBotToken ?? '').trim());
    if (hasToken) hasAnySecrets = true;
    summaryParts.push('шаблоны канала и Авито');
    sectionItems.push({
      key: 'marketing',
      label: 'Публикация в Telegram-канал и Авито XML',
      detail: hasToken
        ? 'Шаблоны постов, реквизиты Авито и отдельный токен бота'
        : 'Шаблоны постов Новое/Б/У, контакты и реквизиты Авито',
      containsSecret: hasToken,
    });
  }

  // 7. sbp
  if (sections.sbp && isPlainRecord(sections.sbp) && Object.keys(sections.sbp).length > 0) {
    const hasToken = Object.entries(sections.sbp).some(
      ([k, v]) => /token|secret|apikey|api_key/i.test(k) && Boolean(String(v ?? '').trim()),
    );
    if (hasToken) hasAnySecrets = true;
    summaryParts.push('настройки СБП');
    sectionItems.push({
      key: 'sbp',
      label: 'Настройки СБП',
      detail: hasToken ? 'Реквизиты СБП и ключи терминала' : 'Параметры оплаты СБП',
      containsSecret: hasToken,
    });
  }

  // 8. warranty
  if (sections.warranty && isPlainRecord(sections.warranty)) {
    summaryParts.push('сроки гарантии');
    const newD = sections.warranty.newDeviceDays ?? 365;
    const usedD = sections.warranty.usedDeviceDays ?? 30;
    sectionItems.push({
      key: 'warranty',
      label: 'Сроки гарантии по умолчанию',
      detail: `Новые: ${newD} дн., Б/У: ${usedD} дн.`,
    });
  }

  // 9. tradeInChecklist
  if (Array.isArray(sections.tradeInChecklist) && sections.tradeInChecklist.length > 0) {
    sectionItems.push({
      key: 'tradeInChecklist',
      label: 'Чек-лист диагностики Trade-In',
      detail: `Пунктов проверки: ${sections.tradeInChecklist.length}`,
    });
  }

  // 10. messengerTemplates
  if (Array.isArray(sections.messengerTemplates) && sections.messengerTemplates.length > 0) {
    sectionItems.push({
      key: 'messengerTemplates',
      label: 'Шаблоны быстрых сообщений WhatsApp / Telegram',
      detail: `Шаблонов: ${sections.messengerTemplates.length}`,
    });
  }

  // 10b. locations (crm_locations_config_v1)
  if (sections.locations && isPlainRecord(sections.locations)) {
    const cleanLoc = normalizeLocationsConfig(sections.locations);
    const archCnt = cleanLoc.archivedIds.length;
    const ovCnt = Object.keys(cleanLoc.overrides).length;
    if (archCnt > 0 || ovCnt > 0 || cleanLoc.defaultLocationId) {
      summaryParts.push('настройки точек и складов');
      sectionItems.push({
        key: 'locations',
        label: 'Точки и склады (архив и реквизиты)',
        detail: `Скрыто в архив: ${archCnt}, переопределено реквизитов: ${ovCnt}`,
      });
    }
  }

  // 10c. stockReservations (crm_stock_reservations_v1)
  if (
    sections.stockReservations &&
    isPlainRecord(sections.stockReservations) &&
    Object.keys(sections.stockReservations).length > 0
  ) {
    const cnt = Object.keys(sections.stockReservations).length;
    sectionItems.push({
      key: 'stockReservations',
      label: 'Резервы IMEI на складе',
      detail: `Активных записей резерва: ${cnt}`,
    });
  }

  // 10d. servicesCatalog (crm_services_catalog_v1)
  if (Array.isArray(sections.servicesCatalog) && sections.servicesCatalog.length > 0) {
    sectionItems.push({
      key: 'servicesCatalog',
      label: 'Справочник услуг POS и сервиса',
      detail: `Услуг в каталоге: ${sections.servicesCatalog.length}`,
    });
  }

  // 10e. cashOutOps (crm_cash_out_ops_v1)
  if (Array.isArray(sections.cashOutOps) && sections.cashOutOps.length > 0) {
    summaryParts.push('журнал инкассаций и расходов');
    sectionItems.push({
      key: 'cashOutOps',
      label: 'Инкассации и хозрасходы по сменам',
      detail: `Записей операций: ${sections.cashOutOps.length}`,
    });
  }

  // 10f. dailyPlan (crm_daily_plan_v1)
  if (sections.dailyPlan && isPlainRecord(sections.dailyPlan)) {
    const normPlan = normalizeDailyRevenuePlan(sections.dailyPlan);
    summaryParts.push('дневной план выручки');
    sectionItems.push({
      key: 'dailyPlan',
      label: 'Дневной план выручки (Сводка дня)',
      detail: `Базовый план: ${normPlan.defaultPlanRub.toLocaleString('ru-RU')} ₽`,
    });
  }

  // 10g. wpMedia (crm_wp_media_config_v1)
  if (sections.wpMedia && isPlainRecord(sections.wpMedia)) {
    const normWp = normalizeWpMediaConfig(sections.wpMedia);
    const hasWpSecret = Boolean(
      normWp.wpAppPassword || normWp.wcConsumerKey || normWp.wcConsumerSecret,
    );
    if (hasWpSecret) hasAnySecrets = true;
    if (normWp.siteUrl || normWp.wpUsername || hasWpSecret) {
      summaryParts.push('доступ WordPress Media');
      sectionItems.push({
        key: 'wpMedia',
        label: 'Медиабиблиотека WordPress (фото Б/У)',
        detail: hasWpSecret
          ? `URL, логин (${normWp.wpUsername || '—'}) и Пароль приложения WP`
          : `URL и логин WP (${normWp.wpUsername || '—'}, без секретного пароля)`,
        containsSecret: hasWpSecret,
      });
    }
  }

  // 10h. usedPhotosMeta (crm_used_photos_meta_v1)
  if (sections.usedPhotosMeta && isPlainRecord(sections.usedPhotosMeta)) {
    const cleanMeta = normalizeUsedPhotosMetaMap(sections.usedPhotosMeta);
    const cnt = Object.keys(cleanMeta).length;
    if (cnt > 0) {
      summaryParts.push('метаданные фото Б/У');
      sectionItems.push({
        key: 'usedPhotosMeta',
        label: 'Галереи и ссылки фото Б/У товаров на сайте',
        detail: `Устройств с привязанными фото: ${cnt}`,
      });
    }
  }

  // 10i. posSerialPrompt (crm_pos_serial_prompt_config_v1)
  if (sections.posSerialPrompt && isPlainRecord(sections.posSerialPrompt)) {
    const cleanPrompt = normalizePosSerialPromptConfig(sections.posSerialPrompt);
    summaryParts.push('запрос IMEI/S/N в POS');
    sectionItems.push({
      key: 'posSerialPrompt',
      label: 'Запрос IMEI / S/N и категории-исключения в POS-кассе',
      detail: cleanPrompt.enabled
        ? `Включён, категорий-исключений: ${cleanPrompt.excludedCategoryIds.length}`
        : `Выключен (сохранено исключений: ${cleanPrompt.excludedCategoryIds.length})`,
    });
  }

  // 10j. posSaleSerials (crm_pos_sale_serials_v1)
  if (sections.posSaleSerials && isPlainRecord(sections.posSaleSerials)) {
    const cleanSaleSerials = normalizeRecordedPosSaleSerialsMap(sections.posSaleSerials);
    const cnt = Object.keys(cleanSaleSerials).length;
    if (cnt > 0) {
      sectionItems.push({
        key: 'posSaleSerials',
        label: 'Журнал введённых в POS серийных номеров и IMEI',
        detail: `Чеков с серийными номерами: ${cnt}`,
      });
    }
  }

  // 10j2. posParkedCarts (pos_parked_carts)
  if (Array.isArray(sections.posParkedCarts) && sections.posParkedCarts.length > 0) {
    const validCarts = sections.posParkedCarts.filter(
      (c): c is ParkedCartRecord =>
        isPlainRecord(c) && typeof c.id === 'string' && Array.isArray(c.items),
    );
    if (validCarts.length > 0) {
      sections.posParkedCarts = validCarts;
      sectionItems.push({
        key: 'posParkedCarts',
        label: 'Отложенные чеки POS-кассы',
        detail: `Припаркованных чеков: ${validCarts.length}`,
      });
    }
  }

  // 10k. priceMonitorSources
  if (sections.priceMonitorSources && isPlainRecord(sections.priceMonitorSources)) {
    const supList = Array.isArray(sections.priceMonitorSources.suppliers)
      ? sections.priceMonitorSources.suppliers.filter(
          (x: unknown): x is MarketPriceSourceConfig => isPlainRecord(x) && typeof x.id === 'string',
        )
      : [];
    const compList = Array.isArray(sections.priceMonitorSources.competitors)
      ? sections.priceMonitorSources.competitors.filter(
          (x: unknown): x is MarketPriceSourceConfig => isPlainRecord(x) && typeof x.id === 'string',
        )
      : [];
    const totalSrc = supList.length + compList.length;
    if (totalSrc > 0) {
      sections.priceMonitorSources = { suppliers: supList, competitors: compList };
      sectionItems.push({
        key: 'priceMonitorSources',
        label: 'Источники мониторинга цен',
        detail: `Поставщиков: ${supList.length}, Конкурентов: ${compList.length}`,
      });
    }
  }

  // 10l. learnedDevices (crm_learned_ean_map_v1 + crm_learned_tac_map_v1)
  if (sections.learnedDevices && isPlainRecord(sections.learnedDevices)) {
    const cleanEan = normalizeLearnedEanMap(sections.learnedDevices.learnedEanMap);
    const cleanTac = normalizeLearnedTacMap(sections.learnedDevices.learnedTacMap);
    const totalLearned = Object.keys(cleanEan).length + Object.keys(cleanTac).length;
    if (totalLearned > 0) {
      sections.learnedDevices = { learnedEanMap: cleanEan, learnedTacMap: cleanTac };
      sectionItems.push({
        key: 'learnedDevices',
        label: 'Самообучаемая база штрихкодов коробок (EAN/MPN) и TAC',
        detail: `EAN/MPN: ${Object.keys(cleanEan).length}, TAC: ${Object.keys(cleanTac).length}`,
      });
    }
  }

  // 10m. moduleConfig (crm_module_config_v1)
  if (sections.moduleConfig && isPlainRecord(sections.moduleConfig)) {
    const cleanModuleCfg = normalizeCrmModuleConfig(sections.moduleConfig);
    sections.moduleConfig = cleanModuleCfg;
    const customFieldsCount =
      cleanModuleCfg.repairs.customFields.length +
      cleanModuleCfg.stock.customFields.length +
      cleanModuleCfg.pos.customFields.length +
      cleanModuleCfg.preorders.customFields.length +
      cleanModuleCfg.shifts.customFields.length +
      cleanModuleCfg.clients.customFields.length +
      cleanModuleCfg.tradeIn.customFields.length +
      cleanModuleCfg.summary.customFields.length +
      cleanModuleCfg.print.customFields.length;
    summaryParts.push('конструктор разделов и справочники');
    sectionItems.push({
      key: 'moduleConfig',
      label: 'Конструктор разделов, справочники и произвольные поля',
      detail: `9 разделов CRM · доп. полей: ${customFieldsCount}`,
    });
  }

  if (sections.savedViews && isPlainRecord(sections.savedViews)) {
    const cleanViews = normalizeSavedViewsState(sections.savedViews);
    sections.savedViews = cleanViews;
    const viewsTotal = cleanViews.stock.length + cleanViews.repairs.length + cleanViews.preorders.length;
    if (viewsTotal > 0) {
      sectionItems.push({
        key: 'savedViews',
        label: 'Пользовательские сохранённые виды таблиц',
        detail: `Видов: ${viewsTotal}`,
      });
    }
  }

  if (sections.rolePolicies && isPlainRecord(sections.rolePolicies)) {
    const cleanPolicies = normalizeRolePolicyOverrides(sections.rolePolicies);
    sections.rolePolicies = cleanPolicies;
    const overridesCount =
      Object.keys(cleanPolicies.permissions).length + Object.keys(cleanPolicies.sections).length;
    if (overridesCount > 0) {
      sectionItems.push({
        key: 'rolePolicies',
        label: 'Матрица прав ролей и доступа к разделам',
        detail: `Переопределений ролей: ${overridesCount}`,
      });
    }
  }

  if (sections.tableColumns && isPlainRecord(sections.tableColumns)) {
    const cleanCols = normalizeTableColumnsState(sections.tableColumns);
    sections.tableColumns = cleanCols;
    sectionItems.push({
      key: 'tableColumns',
      label: 'Настройка видимости и порядка колонок таблиц',
      detail: 'Склад, Ремонты, Предзаказы',
    });
  }

  if (sections.guideNotes && isPlainRecord(sections.guideNotes)) {
    const cleanNotes = normalizeSectionGuideNotes(sections.guideNotes);
    sections.guideNotes = cleanNotes;
    const notesCount = Object.keys(cleanNotes).length;
    if (notesCount > 0) {
      sectionItems.push({
        key: 'guideNotes',
        label: 'Внутренние регламенты магазина по разделам',
        detail: `Разделов с регламентом: ${notesCount}`,
      });
    }
  }

  if (Array.isArray(sections.staffAuditLog) && sections.staffAuditLog.length > 0) {
    sectionItems.push({
      key: 'staffAuditLog',
      label: 'Журнал действий сотрудников',
      detail: `Записей: ${sections.staffAuditLog.length}`,
    });
  }

  // 11. workstation
  if (
    sections.workstation &&
    isPlainRecord(sections.workstation) &&
    (sections.workstation.defaultPointId ||
      typeof sections.workstation.scannerSoundEnabled === 'boolean' ||
      typeof sections.workstation.receiveAutoPrint === 'boolean')
  ) {
    sectionItems.push({
      key: 'workstation',
      label: 'Параметры рабочего места и сканера приёмки',
      detail: 'Точка по умолчанию, звук сканера и авто-печать ценников',
    });
  }

  if (sectionItems.length === 0) {
    throw new Error('В выбранном JSON-файле не найдено ни одной секции настроек для импорта.');
  }

  if (sections.activeDrafts && isPlainRecord(sections.activeDrafts)) {
    const draftLabels: string[] = [];
    if (isPlainRecord(sections.activeDrafts.posActiveCart)) draftLabels.push('корзина POS');
    if (isPlainRecord(sections.activeDrafts.receiveDraft)) draftLabels.push('черновик приёмки');
    if (isPlainRecord(sections.activeDrafts.inventoryDraft)) draftLabels.push('сессия инвентаризации');
    if (draftLabels.length > 0) {
      summaryParts.push('черновики незавершённых операций');
      sectionItems.push({
        key: 'activeDrafts',
        label: 'Незавершённые черновики (POS / Приёмка / Инвентаризация)',
        detail: draftLabels.join(', '),
      });
    }
  }

  const summaryText =
    summaryParts.length > 0
      ? `Найдено: ${summaryParts.join(', ')}`
      : `Найдено секций настроек: ${sectionItems.length}`;

  const validatedBackup: CrmConfigBackupV1 = {
    schemaVersion: 1,
    exportedAt:
      typeof raw.exportedAt === 'string' && raw.exportedAt
        ? raw.exportedAt
        : new Date().toISOString(),
    app: 'crm-pos',
    includesSecrets: Boolean(raw.includesSecrets ?? hasAnySecrets),
    sections,
  };

  return {
    backup: validatedBackup,
    summaryText,
    sectionItems,
    hasAnySecrets,
  };
}

function mergeTemplatesArray(
  localList: PrintTemplateRecord[],
  incomingList: PrintTemplateRecord[],
): PrintTemplateRecord[] {
  const byId = new Map<string, PrintTemplateRecord>();
  for (const item of localList) {
    if (item?.id) byId.set(item.id, item);
  }
  for (const inc of incomingList) {
    if (!inc?.id) continue;
    const existing = byId.get(inc.id);
    if (!existing) {
      byId.set(inc.id, inc);
      continue;
    }
    const existingTime = Date.parse(existing.updatedAt || '') || 0;
    const incomingTime = Date.parse(inc.updatedAt || '') || 0;
    if (incomingTime >= existingTime) {
      byId.set(inc.id, inc);
    }
  }
  return Array.from(byId.values());
}

function mergeUpdatedAtDictionary<T extends { updatedAt?: string }>(
  localDict: Record<string, T>,
  incomingDict: Record<string, T>,
): Record<string, T> {
  const merged: Record<string, T> = { ...localDict };
  for (const [key, inc] of Object.entries(incomingDict)) {
    if (!inc || typeof inc !== 'object') continue;
    const cur = merged[key];
    if (!cur) {
      merged[key] = inc;
      continue;
    }
    const curTs = Date.parse(cur.updatedAt || '') || 0;
    const incTs = Date.parse(inc.updatedAt || '') || 0;
    if (incTs >= curTs) {
      merged[key] = inc;
    }
  }
  return merged;
}

/**
 * Применяет проверенный JSON-бэкап в `localStorage` в режиме объединения (`merge`) или полной перезаписи (`replace`).
 */
export function applyCrmBackup(
  backup: CrmConfigBackupV1,
  mode: BackupRestoreMode,
  options?: { queryClient?: QueryClient },
): { appliedSectionsCount: number } {
  const { sections } = backup;
  let appliedSectionsCount = 0;

  // 1. Шаблоны pdfme
  if (sections.pdfmeTemplates && Array.isArray(sections.pdfmeTemplates.templates)) {
    const incomingTemplates = sections.pdfmeTemplates.templates;
    const incomingSeeded = Array.isArray(sections.pdfmeTemplates.seededPresetIds)
      ? sections.pdfmeTemplates.seededPresetIds
      : incomingTemplates.map((t) => t.id);

    if (mode === 'replace') {
      replaceAllPrintTemplatesInStorage(incomingTemplates, incomingSeeded);
    } else {
      const localTemplates = listPrintTemplatesSync();
      const localSeeded = readJsonFromLocalStorage<string[]>(PRINT_TEMPLATES_SEEDED_KEY) ?? [];
      const mergedTemplates = mergeTemplatesArray(localTemplates, incomingTemplates);
      const mergedSeeded = Array.from(new Set([...localSeeded, ...incomingSeeded]));
      replaceAllPrintTemplatesInStorage(mergedTemplates, mergedSeeded);
    }
    appliedSectionsCount += 1;
  }

  // 2. Самообучаемая база TAC и память быстрой приёмки
  if (sections.tacMemory && isPlainRecord(sections.tacMemory)) {
    const incTac = isPlainRecord(sections.tacMemory.customTacMap)
      ? (sections.tacMemory.customTacMap as Record<string, CustomTacEntry>)
      : {};
    const incQuick = isPlainRecord(sections.tacMemory.quickReceiveMemory)
      ? (sections.tacMemory.quickReceiveMemory as Record<string, QuickReceiveMemoryRecord>)
      : {};

    if (mode === 'replace') {
      writeJsonToLocalStorage(CUSTOM_TAC_STORAGE_KEY, incTac);
      writeJsonToLocalStorage(QUICK_RECEIVE_MEMORY_KEY, incQuick);
    } else {
      const curTac =
        readJsonFromLocalStorage<Record<string, CustomTacEntry>>(CUSTOM_TAC_STORAGE_KEY) ?? {};
      const curQuick =
        readJsonFromLocalStorage<Record<string, QuickReceiveMemoryRecord>>(
          QUICK_RECEIVE_MEMORY_KEY,
        ) ?? {};
      writeJsonToLocalStorage(
        CUSTOM_TAC_STORAGE_KEY,
        mergeUpdatedAtDictionary(isPlainRecord(curTac) ? curTac : {}, incTac),
      );
      writeJsonToLocalStorage(
        QUICK_RECEIVE_MEMORY_KEY,
        mergeUpdatedAtDictionary(isPlainRecord(curQuick) ? curQuick : {}, incQuick),
      );
    }
    appliedSectionsCount += 1;
  }

  // 3. Принтеры и QZ Tray
  if (sections.printers) {
    if (sections.printers.qzSettings) {
      if (mode === 'replace') {
        writeJsonToLocalStorage(QZ_SETTINGS_STORAGE_KEY, sections.printers.qzSettings);
      } else {
        const curQz = readJsonFromLocalStorage<QzRoutingSettings>(QZ_SETTINGS_STORAGE_KEY);
        const incQz = sections.printers.qzSettings;
        const mergedQz: QzRoutingSettings = curQz
          ? {
              enabled: incQz.enabled ?? curQz.enabled,
              printers: {
                label: incQz.printers?.label || curQz.printers?.label || '',
                price_tag: incQz.printers?.price_tag || curQz.printers?.price_tag || '',
                receipt: incQz.printers?.receipt || curQz.printers?.receipt || '',
                document: incQz.printers?.document || curQz.printers?.document || '',
              },
              priceTagFormat: incQz.priceTagFormat ?? curQz.priceTagFormat,
              siteUrl: incQz.siteUrl || curQz.siteUrl || '',
            }
          : incQz;
        writeJsonToLocalStorage(QZ_SETTINGS_STORAGE_KEY, mergedQz);
      }
    }
    if (sections.printers.qzRoutingLegacy !== undefined) {
      writeJsonToLocalStorage(QZ_ROUTING_LEGACY_KEY, sections.printers.qzRoutingLegacy);
    }
    appliedSectionsCount += 1;
  }

  // 4. Правила зарплаты и мотивации
  if (sections.payrollRules && isPlainRecord(sections.payrollRules)) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(PAYROLL_STORAGE_KEY, sections.payrollRules);
    } else {
      const curPayroll = readJsonFromLocalStorage<StoredPayrollStateV1>(PAYROLL_STORAGE_KEY);
      const mergedAdjustments = {
        ...(isPlainRecord(curPayroll?.adjustments) ? curPayroll.adjustments : {}),
        ...(isPlainRecord(sections.payrollRules.adjustments)
          ? sections.payrollRules.adjustments
          : {}),
      };
      writeJsonToLocalStorage(PAYROLL_STORAGE_KEY, {
        ...sections.payrollRules,
        adjustments: mergedAdjustments,
      });
    }
    appliedSectionsCount += 1;
  }

  // 5. Telegram-уведомления владельцу
  if (sections.telegram && isPlainRecord(sections.telegram)) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(TELEGRAM_ALERTS_STORAGE_KEY, sections.telegram);
    } else {
      const curTg =
        readJsonFromLocalStorage<Partial<TelegramAlertsConfig>>(TELEGRAM_ALERTS_STORAGE_KEY) ?? {};
      const incToken = String(sections.telegram.botToken ?? '').trim();
      writeJsonToLocalStorage(TELEGRAM_ALERTS_STORAGE_KEY, {
        ...curTg,
        ...sections.telegram,
        botToken: incToken || String(curTg.botToken ?? '').trim(),
      });
    }
    saveTelegramAlertsConfig(loadTelegramAlertsConfig());
    appliedSectionsCount += 1;
  }

  // 6. Публикация в Telegram-канал и Авито XML
  if (sections.marketing && isPlainRecord(sections.marketing)) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(MARKETING_CONFIG_STORAGE_KEY, sections.marketing);
    } else {
      const curMkt =
        readJsonFromLocalStorage<Partial<MarketingExportConfig>>(MARKETING_CONFIG_STORAGE_KEY) ??
        {};
      const incToken = String(sections.marketing.customBotToken ?? '').trim();
      const mergedPublished = {
        ...(isPlainRecord(curMkt.publishedTelegramMap) ? curMkt.publishedTelegramMap : {}),
        ...(isPlainRecord(sections.marketing.publishedTelegramMap)
          ? sections.marketing.publishedTelegramMap
          : {}),
      };
      writeJsonToLocalStorage(MARKETING_CONFIG_STORAGE_KEY, {
        ...curMkt,
        ...sections.marketing,
        customBotToken: incToken || String(curMkt.customBotToken ?? '').trim(),
        publishedTelegramMap: mergedPublished,
      });
    }
    saveMarketingConfig(loadMarketingConfig());
    appliedSectionsCount += 1;
  }

  // 7. СБП
  if (sections.sbp && isPlainRecord(sections.sbp)) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(SBP_SETTINGS_STORAGE_KEY, sections.sbp);
    } else {
      const curSbp = readJsonFromLocalStorage<SbpBackupSection>(SBP_SETTINGS_STORAGE_KEY) ?? {};
      const mergedSbp: Record<string, unknown> = { ...curSbp, ...sections.sbp };
      for (const key of Object.keys(curSbp)) {
        if (
          /token|secret|apikey|api_key/i.test(key) &&
          !String(sections.sbp[key] ?? '').trim() &&
          String(curSbp[key] ?? '').trim()
        ) {
          mergedSbp[key] = curSbp[key];
        }
      }
      writeJsonToLocalStorage(SBP_SETTINGS_STORAGE_KEY, mergedSbp);
    }
    appliedSectionsCount += 1;
  }

  // 8. Сроки гарантии по умолчанию
  if (sections.warranty && isPlainRecord(sections.warranty)) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(WARRANTY_DEFAULTS_STORAGE_KEY, sections.warranty);
    } else {
      const curWarranty =
        readJsonFromLocalStorage<Partial<WarrantyDefaultsConfig>>(WARRANTY_DEFAULTS_STORAGE_KEY) ??
        {};
      writeJsonToLocalStorage(WARRANTY_DEFAULTS_STORAGE_KEY, {
        ...(isPlainRecord(curWarranty) ? curWarranty : {}),
        ...sections.warranty,
      });
    }
    appliedSectionsCount += 1;
  }

  // 9. Чек-лист Trade-In
  if (Array.isArray(sections.tradeInChecklist)) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(TRADEIN_CHECKLIST_STORAGE_KEY, sections.tradeInChecklist);
    } else {
      const curList = readJsonFromLocalStorage<Array<{ id?: string }>>(
        TRADEIN_CHECKLIST_STORAGE_KEY,
      );
      if (Array.isArray(curList)) {
        const byId = new Map<string, unknown>();
        for (const it of curList) {
          if (it?.id) byId.set(String(it.id), it);
        }
        for (const inc of sections.tradeInChecklist as Array<{ id?: string }>) {
          if (inc?.id) byId.set(String(inc.id), inc);
        }
        writeJsonToLocalStorage(TRADEIN_CHECKLIST_STORAGE_KEY, Array.from(byId.values()));
      } else {
        writeJsonToLocalStorage(TRADEIN_CHECKLIST_STORAGE_KEY, sections.tradeInChecklist);
      }
    }
    appliedSectionsCount += 1;
  }

  // 10. Шаблоны сообщений мессенджеров
  if (Array.isArray(sections.messengerTemplates)) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(MESSENGER_TEMPLATES_STORAGE_KEY, sections.messengerTemplates);
    } else {
      const curMsgs = readJsonFromLocalStorage<MessengerTemplateRecord[]>(
        MESSENGER_TEMPLATES_STORAGE_KEY,
      );
      if (Array.isArray(curMsgs)) {
        const byId = new Map<string, MessengerTemplateRecord>();
        for (const m of curMsgs) {
          if (m?.id) byId.set(m.id, m);
        }
        for (const inc of sections.messengerTemplates) {
          if (inc?.id) byId.set(inc.id, inc);
        }
        writeJsonToLocalStorage(MESSENGER_TEMPLATES_STORAGE_KEY, Array.from(byId.values()));
      } else {
        writeJsonToLocalStorage(MESSENGER_TEMPLATES_STORAGE_KEY, sections.messengerTemplates);
      }
    }
    appliedSectionsCount += 1;
  }

  // 10b. Настройки точек и складов (crm_locations_config_v1)
  if (sections.locations && isPlainRecord(sections.locations)) {
    const incLoc = normalizeLocationsConfig(sections.locations);
    if (mode === 'replace') {
      writeJsonToLocalStorage(LOCATIONS_CONFIG_STORAGE_KEY, incLoc);
      notifyLocationsConfigUpdated(incLoc);
    } else {
      const curLoc = normalizeLocationsConfig(
        readJsonFromLocalStorage<unknown>(LOCATIONS_CONFIG_STORAGE_KEY),
      );
      const mergedLoc: LocationsConfigV1 = {
        archivedIds: Array.from(new Set([...curLoc.archivedIds, ...incLoc.archivedIds])),
        defaultLocationId: incLoc.defaultLocationId || curLoc.defaultLocationId || null,
        overrides: {
          ...curLoc.overrides,
          ...incLoc.overrides,
        },
      };
      writeJsonToLocalStorage(LOCATIONS_CONFIG_STORAGE_KEY, mergedLoc);
      notifyLocationsConfigUpdated(mergedLoc);
    }
    appliedSectionsCount += 1;
  }

  // 10c. Резервы товаров на складе (crm_stock_reservations_v1)
  if (sections.stockReservations && isPlainRecord(sections.stockReservations)) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(STOCK_RESERVATIONS_STORAGE_KEY, sections.stockReservations);
    } else {
      const curRes =
        readJsonFromLocalStorage<StockReservationsMap>(STOCK_RESERVATIONS_STORAGE_KEY) ?? {};
      writeJsonToLocalStorage(STOCK_RESERVATIONS_STORAGE_KEY, {
        ...curRes,
        ...sections.stockReservations,
      });
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(STOCK_RESERVATIONS_UPDATED_EVENT));
    }
    appliedSectionsCount += 1;
  }

  // 10d. Справочник услуг магазина и сервиса (crm_services_catalog_v1)
  if (Array.isArray(sections.servicesCatalog)) {
    const incomingServices = normalizeServicesCatalog(sections.servicesCatalog);
    if (mode === 'replace') {
      writeJsonToLocalStorage(SERVICES_CATALOG_STORAGE_KEY, incomingServices);
    } else {
      const curServices = normalizeServicesCatalog(
        readJsonFromLocalStorage<unknown>(SERVICES_CATALOG_STORAGE_KEY) ?? [],
      );
      const byId = new Map<string, ServiceItem>();
      for (const item of curServices) byId.set(item.id, item);
      for (const inc of incomingServices) byId.set(inc.id, inc);
      writeJsonToLocalStorage(SERVICES_CATALOG_STORAGE_KEY, Array.from(byId.values()));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(SERVICES_CATALOG_UPDATED_EVENT));
    }
    appliedSectionsCount += 1;
  }

  // 10e. Инкассации и мелкие хозрасходы по сменам (crm_cash_out_ops_v1)
  if (Array.isArray(sections.cashOutOps)) {
    const incomingOps = normalizeCashOutOperations(sections.cashOutOps);
    if (mode === 'replace') {
      writeJsonToLocalStorage(CASH_OUT_OPS_STORAGE_KEY, incomingOps);
    } else {
      const curOps = normalizeCashOutOperations(
        readJsonFromLocalStorage<unknown>(CASH_OUT_OPS_STORAGE_KEY) ?? [],
      );
      const byId = new Map<string, CashOutOperationRecord>();
      for (const item of curOps) byId.set(item.id, item);
      for (const inc of incomingOps) byId.set(inc.id, inc);
      writeJsonToLocalStorage(
        CASH_OUT_OPS_STORAGE_KEY,
        normalizeCashOutOperations(Array.from(byId.values())),
      );
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(CASH_OUT_OPS_UPDATED_EVENT));
    }
    appliedSectionsCount += 1;
  }

  // 10f. Дневной план выручки (crm_daily_plan_v1)
  if (sections.dailyPlan && isPlainRecord(sections.dailyPlan)) {
    const incomingPlan = normalizeDailyRevenuePlan(sections.dailyPlan);
    if (mode === 'replace') {
      writeJsonToLocalStorage(DAILY_PLAN_STORAGE_KEY, incomingPlan);
    } else {
      const curPlan = normalizeDailyRevenuePlan(
        readJsonFromLocalStorage<unknown>(DAILY_PLAN_STORAGE_KEY),
      );
      writeJsonToLocalStorage(DAILY_PLAN_STORAGE_KEY, {
        defaultPlanRub: incomingPlan.defaultPlanRub || curPlan.defaultPlanRub,
        byLocation: {
          ...curPlan.byLocation,
          ...incomingPlan.byLocation,
        },
        updatedAt: incomingPlan.updatedAt,
      });
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(DAILY_PLAN_UPDATED_EVENT));
    }
    appliedSectionsCount += 1;
  }

  // 10g. Настройки Медиабиблиотеки WordPress (crm_wp_media_config_v1)
  if (sections.wpMedia && isPlainRecord(sections.wpMedia)) {
    const incWp = normalizeWpMediaConfig(sections.wpMedia);
    if (mode === 'replace') {
      writeJsonToLocalStorage(WP_MEDIA_CONFIG_STORAGE_KEY, incWp);
    } else {
      const curWp = normalizeWpMediaConfig(
        readJsonFromLocalStorage<unknown>(WP_MEDIA_CONFIG_STORAGE_KEY),
      );
      writeJsonToLocalStorage(WP_MEDIA_CONFIG_STORAGE_KEY, {
        ...curWp,
        ...incWp,
        siteUrl: incWp.siteUrl || curWp.siteUrl,
        wpUsername: incWp.wpUsername || curWp.wpUsername,
        wpAppPassword: incWp.wpAppPassword || curWp.wpAppPassword,
        wcConsumerKey: incWp.wcConsumerKey || curWp.wcConsumerKey,
        wcConsumerSecret: incWp.wcConsumerSecret || curWp.wcConsumerSecret,
      });
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(WP_MEDIA_CONFIG_UPDATED_EVENT));
    }
    appliedSectionsCount += 1;
  }

  // 10h. Метаданные фото Б/У товаров (IndexedDB + лёгкий индекс в localStorage)
  if (sections.usedPhotosMeta && isPlainRecord(sections.usedPhotosMeta)) {
    const incPhotos = normalizeUsedPhotosMetaMap(sections.usedPhotosMeta);
    if (mode === 'replace') {
      saveUsedPhotosMetaMap(incPhotos);
    } else {
      const curPhotos = loadUsedPhotosMetaMap();
      saveUsedPhotosMetaMap(mergeUpdatedAtDictionary(curPhotos, incPhotos));
    }
    appliedSectionsCount += 1;
  }

  // 10i. Настройки запроса IMEI / S/N в POS-кассе (crm_pos_serial_prompt_config_v1)
  if (sections.posSerialPrompt && isPlainRecord(sections.posSerialPrompt)) {
    const incPrompt = normalizePosSerialPromptConfig(sections.posSerialPrompt);
    if (mode === 'replace') {
      writeJsonToLocalStorage(POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY, incPrompt);
    } else {
      const curRaw = readJsonFromLocalStorage<unknown>(POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY);
      if (!curRaw) {
        writeJsonToLocalStorage(POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY, incPrompt);
      } else {
        const curPrompt = normalizePosSerialPromptConfig(curRaw);
        writeJsonToLocalStorage(POS_SERIAL_PROMPT_CONFIG_STORAGE_KEY, {
          enabled: incPrompt.enabled,
          excludedCategoryIds: Array.from(
            new Set([...curPrompt.excludedCategoryIds, ...incPrompt.excludedCategoryIds]),
          ),
        });
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(POS_SERIAL_PROMPT_CONFIG_UPDATED_EVENT));
    }
    appliedSectionsCount += 1;
  }

  // 10j. Журнал введённых в POS серийных номеров (crm_pos_sale_serials_v1)
  if (sections.posSaleSerials && isPlainRecord(sections.posSaleSerials)) {
    const incSerials = normalizeRecordedPosSaleSerialsMap(sections.posSaleSerials);
    if (mode === 'replace') {
      writeJsonToLocalStorage(POS_SALE_SERIALS_STORAGE_KEY, incSerials);
    } else {
      const curSerials = normalizeRecordedPosSaleSerialsMap(
        readJsonFromLocalStorage<unknown>(POS_SALE_SERIALS_STORAGE_KEY),
      );
      writeJsonToLocalStorage(POS_SALE_SERIALS_STORAGE_KEY, {
        ...curSerials,
        ...incSerials,
      });
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(POS_SALE_SERIALS_UPDATED_EVENT));
    }
    appliedSectionsCount += 1;
  }

  // 10j2. Отложенные чеки POS-кассы (pos_parked_carts)
  if (Array.isArray(sections.posParkedCarts)) {
    const incomingCarts = sections.posParkedCarts.filter(
      (c): c is ParkedCartRecord =>
        isPlainRecord(c) && typeof c.id === 'string' && Array.isArray(c.items),
    );
    if (mode === 'replace') {
      writeJsonToLocalStorage(PARKED_CARTS_STORAGE_KEY, incomingCarts);
    } else {
      const curCarts = readJsonFromLocalStorage<ParkedCartRecord[]>(PARKED_CARTS_STORAGE_KEY);
      const byId = new Map<string, ParkedCartRecord>();
      for (const item of Array.isArray(curCarts) ? curCarts : []) {
        if (item?.id) byId.set(item.id, item);
      }
      for (const inc of incomingCarts) {
        if (inc?.id) byId.set(inc.id, inc);
      }
      writeJsonToLocalStorage(PARKED_CARTS_STORAGE_KEY, Array.from(byId.values()));
    }
    appliedSectionsCount += 1;
  }

  // 10k. Источники мониторинга цен (crm_price_monitor_sources_v1)
  if (sections.priceMonitorSources && isPlainRecord(sections.priceMonitorSources)) {
    const incSup = Array.isArray(sections.priceMonitorSources.suppliers)
      ? sections.priceMonitorSources.suppliers
      : [];
    const incComp = Array.isArray(sections.priceMonitorSources.competitors)
      ? sections.priceMonitorSources.competitors
      : [];
    if (mode === 'replace') {
      writeJsonToLocalStorage(LOCAL_PRICE_MONITOR_SOURCES_KEY, {
        suppliers: incSup,
        competitors: incComp,
      });
    } else {
      const curCfg = readJsonFromLocalStorage<MarketSourcesConfig>(LOCAL_PRICE_MONITOR_SOURCES_KEY);
      const mergeById = (
        cur: MarketPriceSourceConfig[] | undefined,
        inc: MarketPriceSourceConfig[],
      ): MarketPriceSourceConfig[] => {
        const byId = new Map<string, MarketPriceSourceConfig>();
        for (const item of Array.isArray(cur) ? cur : []) {
          if (item?.id) byId.set(item.id, item);
        }
        for (const item of inc) {
          if (item?.id) byId.set(item.id, item);
        }
        return Array.from(byId.values());
      };
      writeJsonToLocalStorage(LOCAL_PRICE_MONITOR_SOURCES_KEY, {
        suppliers: mergeById(curCfg?.suppliers, incSup),
        competitors: mergeById(curCfg?.competitors, incComp),
      });
    }
    appliedSectionsCount += 1;
  }

  // 10l. Самообучаемая база EAN/MPN и TAC (crm_learned_ean_map_v1 + crm_learned_tac_map_v1)
  const incomingLearnedEan = normalizeLearnedEanMap(
    sections.learnedDevices?.learnedEanMap ?? sections.tacMemory?.learnedEanMap,
  );
  const incomingLearnedTac = normalizeLearnedTacMap(
    sections.learnedDevices?.learnedTacMap ?? sections.tacMemory?.learnedTacMap,
  );
  if (
    sections.learnedDevices ||
    Object.keys(incomingLearnedEan).length > 0 ||
    Object.keys(incomingLearnedTac).length > 0
  ) {
    if (mode === 'replace') {
      writeJsonToLocalStorage(LEARNED_EAN_STORAGE_KEY, incomingLearnedEan);
      writeJsonToLocalStorage(LEARNED_TAC_STORAGE_KEY, incomingLearnedTac);
    } else {
      const curEan = normalizeLearnedEanMap(
        readJsonFromLocalStorage<unknown>(LEARNED_EAN_STORAGE_KEY),
      );
      const curTac = normalizeLearnedTacMap(
        readJsonFromLocalStorage<unknown>(LEARNED_TAC_STORAGE_KEY),
      );
      writeJsonToLocalStorage(
        LEARNED_EAN_STORAGE_KEY,
        mergeUpdatedAtDictionary(curEan, incomingLearnedEan),
      );
      writeJsonToLocalStorage(
        LEARNED_TAC_STORAGE_KEY,
        mergeUpdatedAtDictionary(curTac, incomingLearnedTac),
      );
    }
    if (sections.learnedDevices) {
      appliedSectionsCount += 1;
    }
  }

  // 10m. Конструктор разделов, справочники и произвольные поля (crm_module_config_v1)
  if (sections.moduleConfig && isPlainRecord(sections.moduleConfig)) {
    const incomingModuleCfg = normalizeCrmModuleConfig(sections.moduleConfig);
    if (mode === 'replace') {
      saveModuleConfig(incomingModuleCfg);
    } else {
      saveModuleConfig(mergeCrmModuleConfigs(loadModuleConfig(), incomingModuleCfg));
    }
    appliedSectionsCount += 1;
  }

  if (sections.savedViews && isPlainRecord(sections.savedViews)) {
    const incomingViews = normalizeSavedViewsState(sections.savedViews);
    if (mode === 'replace') {
      saveCustomSavedViews(incomingViews);
    } else {
      const cur = loadCustomSavedViews();
      saveCustomSavedViews({
        stock: [...cur.stock, ...incomingViews.stock],
        repairs: [...cur.repairs, ...incomingViews.repairs],
        preorders: [...cur.preorders, ...incomingViews.preorders],
      });
    }
    appliedSectionsCount += 1;
  }

  if (sections.rolePolicies && isPlainRecord(sections.rolePolicies)) {
    const incomingPolicies = normalizeRolePolicyOverrides(sections.rolePolicies);
    if (mode === 'replace') {
      saveRolePolicyOverrides(incomingPolicies);
    } else {
      const cur = loadRolePolicyOverrides();
      saveRolePolicyOverrides(
        normalizeRolePolicyOverrides({
          permissions: { ...cur.permissions, ...incomingPolicies.permissions },
          sections: { ...cur.sections, ...incomingPolicies.sections },
        }),
      );
    }
    appliedSectionsCount += 1;
  }

  if (sections.tableColumns && isPlainRecord(sections.tableColumns)) {
    saveTableColumnsState(normalizeTableColumnsState(sections.tableColumns));
    appliedSectionsCount += 1;
  }

  if (sections.guideNotes && isPlainRecord(sections.guideNotes)) {
    const incomingNotes = normalizeSectionGuideNotes(sections.guideNotes);
    if (mode === 'replace') {
      saveSectionGuideNotes(incomingNotes);
    } else {
      saveSectionGuideNotes({ ...loadSectionGuideNotes(), ...incomingNotes });
    }
    appliedSectionsCount += 1;
  }

  if (Array.isArray(sections.staffAuditLog) && sections.staffAuditLog.length > 0) {
    if (mode === 'replace') {
      clearStaffAuditEntries();
    }
    mergeStaffAuditEntries(sections.staffAuditLog);
    appliedSectionsCount += 1;
  }

  // 11. Привязка точки на ПК + звук сканера + автопечать ценников
  if (sections.workstation && isPlainRecord(sections.workstation) && typeof window !== 'undefined') {
    let appliedWs = false;
    if (sections.workstation.defaultPointId) {
      const existingPoint = window.localStorage.getItem(DEFAULT_POINT_STORAGE_KEY);
      if (mode === 'replace' || !existingPoint) {
        try {
          window.localStorage.setItem(
            DEFAULT_POINT_STORAGE_KEY,
            sections.workstation.defaultPointId,
          );
        } catch {
          // ignore
        }
      }
      appliedWs = true;
    }
    if (typeof sections.workstation.scannerSoundEnabled === 'boolean') {
      const hasExistingSound = window.localStorage.getItem(SCANNER_SOUND_STORAGE_KEY) !== null;
      if (mode === 'replace' || !hasExistingSound) {
        setScannerSoundEnabled(sections.workstation.scannerSoundEnabled);
      }
      appliedWs = true;
    }
    if (typeof sections.workstation.receiveAutoPrint === 'boolean') {
      const hasExistingAutoPrint = window.localStorage.getItem(RECEIVE_AUTOPRINT_STORAGE_KEY) !== null;
      if (mode === 'replace' || !hasExistingAutoPrint) {
        setReceiveAutoPrintEnabled(sections.workstation.receiveAutoPrint);
      }
      appliedWs = true;
    }
    if (appliedWs) {
      appliedSectionsCount += 1;
    }
  }

  // 12. Незавершённые черновики POS, Приёмки и Инвентаризации
  if (sections.activeDrafts && isPlainRecord(sections.activeDrafts)) {
    let appliedDraft = false;
    const draftPairs: Array<[string, unknown]> = [
      [POS_ACTIVE_CART_DRAFT_KEY, sections.activeDrafts.posActiveCart],
      [RECEIVE_ACTIVE_DRAFT_KEY, sections.activeDrafts.receiveDraft],
      [INVENTORY_ACTIVE_DRAFT_KEY, sections.activeDrafts.inventoryDraft],
    ];
    for (const [storageKey, draftVal] of draftPairs) {
      if (!isPlainRecord(draftVal)) continue;
      const existing = readJsonFromLocalStorage<unknown>(storageKey);
      if (mode === 'replace' || !isPlainRecord(existing)) {
        writeJsonToLocalStorage(storageKey, draftVal);
      }
      appliedDraft = true;
    }
    if (appliedDraft) {
      appliedSectionsCount += 1;
    }
  }

  // 13. Пользовательские фильтры, сортировки и выбранные вкладки экранов (crm_page_*)
  if (
    sections.uiPreferences &&
    isPlainRecord(sections.uiPreferences) &&
    typeof window !== 'undefined'
  ) {
    let appliedUiPrefs = false;
    for (const [prefKey, prefVal] of Object.entries(sections.uiPreferences)) {
      if (!prefKey.startsWith('crm_page_') || typeof prefVal !== 'string') continue;
      try {
        const existing = window.localStorage.getItem(prefKey);
        if (mode === 'replace' || existing === null) {
          window.localStorage.setItem(prefKey, prefVal);
        }
        appliedUiPrefs = true;
      } catch {
        // ignore storage quota errors
      }
    }
    if (appliedUiPrefs) {
      appliedSectionsCount += 1;
    }
  }

  // Синхронизируем живые подписчики интерфейса без перезагрузки вкладки
  if (options?.queryClient) {
    void options.queryClient.invalidateQueries({ queryKey: ['printTemplates'] });
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new Event('storage'));
      window.dispatchEvent(new Event(TELEGRAM_ALERTS_UPDATED_EVENT));
      window.dispatchEvent(new Event(MARKETING_UPDATED_EVENT));
      window.dispatchEvent(
        new CustomEvent(CRM_CONFIG_BACKUP_APPLIED_EVENT, { detail: { mode } }),
      );
    } catch {
      // ignore event dispatch errors
    }
  }

  return { appliedSectionsCount };
}

export const CRM_BACKUP_REMINDER_STORAGE_KEY = 'crm_backup_reminder_state_v1';
export const BACKUP_REMINDER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export interface CrmBackupReminderStateV1 {
  lastBackupAt: string | null;
  lastBackedUpLearnedCount: number;
  lastReminderAt: string | null;
}

/**
 * Подсчитывает общее число обученных записей сканера (EAN/MPN + TAC + память быстрой приёмки).
 */
export function countTotalLearnedScannerRecords(): number {
  const learnedEan = normalizeLearnedEanMap(
    readJsonFromLocalStorage<unknown>(LEARNED_EAN_STORAGE_KEY),
  );
  const learnedTac = normalizeLearnedTacMap(
    readJsonFromLocalStorage<unknown>(LEARNED_TAC_STORAGE_KEY),
  );
  const customTac = readJsonFromLocalStorage<Record<string, CustomTacEntry>>(
    CUSTOM_TAC_STORAGE_KEY,
  );
  const quickMem = readJsonFromLocalStorage<Record<string, QuickReceiveMemoryRecord>>(
    QUICK_RECEIVE_MEMORY_KEY,
  );

  const eanCount = Object.keys(learnedEan).length;
  const tacCount = Object.keys(learnedTac).length;
  const customCount = customTac && isPlainRecord(customTac) ? Object.keys(customTac).length : 0;
  const quickCount = quickMem && isPlainRecord(quickMem) ? Object.keys(quickMem).length : 0;

  return eanCount + tacCount + customCount + quickCount;
}

const CrmBackupReminderStateSchema = z.object({
  lastBackupAt: z.string().nullable(),
  lastBackedUpLearnedCount: z.number().int().min(0),
  lastReminderAt: z.string().nullable(),
});

const DEFAULT_BACKUP_REMINDER_STATE: CrmBackupReminderStateV1 = {
  lastBackupAt: null,
  lastBackedUpLearnedCount: 0,
  lastReminderAt: null,
};

function normalizeBackupReminderPayload(raw: unknown): CrmBackupReminderStateV1 {
  if (!raw || typeof raw !== 'object') return DEFAULT_BACKUP_REMINDER_STATE;
  const obj = raw as Partial<CrmBackupReminderStateV1>;
  return {
    lastBackupAt: typeof obj.lastBackupAt === 'string' ? obj.lastBackupAt : null,
    lastBackedUpLearnedCount: Math.max(0, Math.trunc(Number(obj.lastBackedUpLearnedCount) || 0)),
    lastReminderAt: typeof obj.lastReminderAt === 'string' ? obj.lastReminderAt : null,
  };
}

const backupReminderSlot = createStorageSlot<CrmBackupReminderStateV1>({
  key: CRM_BACKUP_REMINDER_STORAGE_KEY,
  version: 1,
  schema: CrmBackupReminderStateSchema,
  fallback: DEFAULT_BACKUP_REMINDER_STATE,
  migrate: (oldData) => normalizeBackupReminderPayload(oldData),
});

export function loadBackupReminderState(): CrmBackupReminderStateV1 {
  return backupReminderSlot.read();
}

export function recordCrmBackupCompleted(nowMs: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  const nowIso = new Date(nowMs).toISOString();
  const nextState: CrmBackupReminderStateV1 = {
    lastBackupAt: nowIso,
    lastBackedUpLearnedCount: countTotalLearnedScannerRecords(),
    lastReminderAt: nowIso,
  };
  backupReminderSlot.write(nextState);
}

export interface WeeklyBackupReminderEvaluation {
  shouldRemind: boolean;
  currentLearnedCount: number;
  addedLearnedCount: number;
  daysSinceLastBackup: number | null;
}

/**
 * Тихое напоминание раз в 7 дней о необходимости сделать резервную копию,
 * если база обученных штрихкодов / TAC выросла с момента последнего бэкапа.
 */
export function evaluateWeeklyBackupReminder(
  nowMs: number = Date.now(),
): WeeklyBackupReminderEvaluation {
  const state = loadBackupReminderState();
  const currentLearnedCount = countTotalLearnedScannerRecords();
  const addedLearnedCount = Math.max(0, currentLearnedCount - state.lastBackedUpLearnedCount);

  const lastBackupMs = state.lastBackupAt ? Date.parse(state.lastBackupAt) : NaN;
  const lastReminderMs = state.lastReminderAt ? Date.parse(state.lastReminderAt) : NaN;

  const daysSinceLastBackup = Number.isFinite(lastBackupMs)
    ? Math.max(0, Math.floor((nowMs - lastBackupMs) / (24 * 60 * 60 * 1000)))
    : null;

  if (addedLearnedCount <= 0) {
    return {
      shouldRemind: false,
      currentLearnedCount,
      addedLearnedCount: 0,
      daysSinceLastBackup,
    };
  }

  const backupDue =
    !Number.isFinite(lastBackupMs) || nowMs - lastBackupMs >= BACKUP_REMINDER_INTERVAL_MS;
  const reminderDue =
    !Number.isFinite(lastReminderMs) || nowMs - lastReminderMs >= BACKUP_REMINDER_INTERVAL_MS;

  return {
    shouldRemind: backupDue && reminderDue,
    currentLearnedCount,
    addedLearnedCount,
    daysSinceLastBackup,
  };
}

export function markWeeklyBackupReminderShown(nowMs: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  const prev = loadBackupReminderState();
  const next: CrmBackupReminderStateV1 = {
    ...prev,
    lastReminderAt: new Date(nowMs).toISOString(),
  };
  backupReminderSlot.write(next);
}

export function isOwnerTelegramBackupConfigured(): boolean {
  const tg = loadTelegramAlertsConfig();
  const { validIds } = validateTelegramChatTargets(tg.chatId);
  if (validIds.length === 0) return false;
  const marketing = loadMarketingConfig();
  const hasDirectToken = Boolean(
    tg.botToken.trim() || marketing.customBotToken.trim(),
  );
  return Boolean(hasDirectToken || tg.hasServerBotToken || isServerExtProxyPreferred());
}

export interface SendBackupToTelegramOptions {
  includeSecrets?: boolean;
  storeName?: string;
  fetcher?: typeof fetch;
}

export interface SendBackupToTelegramResult {
  ok: boolean;
  filename: string;
  sentCount: number;
  error?: string;
}

function isProxyRouteUnavailable(res: Response, rawBody: string): boolean {
  const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
  const trimmed = rawBody.trim();
  if (ct.includes('text/html') || /^<!doctype\s+html/i.test(trimmed) || /^<html/i.test(trimmed)) {
    return true;
  }
  if (res.status === 405 || res.status === 502 || res.status === 503 || res.status === 504) {
    return true;
  }
  if (res.status === 404 && !(trimmed.startsWith('{') && trimmed.includes('"error_code"'))) {
    return true;
  }
  return false;
}

/**
 * Отправляет полный JSON-файл резервной копии настроек кассы и обученной базы сканера
 * в личный чат владельца в Telegram через метод `sendDocument` (1-Click Cloud Backup).
 */
export async function sendCrmBackupToOwnerTelegram(
  options?: SendBackupToTelegramOptions,
): Promise<SendBackupToTelegramResult> {
  const includeSecrets = options?.includeSecrets ?? true;
  const fetcher = options?.fetcher ?? globalThis.fetch;
  const tg = loadTelegramAlertsConfig();
  const marketing = loadMarketingConfig();

  const { validIds } = validateTelegramChatTargets(tg.chatId);
  if (validIds.length === 0) {
    return {
      ok: false,
      filename: '',
      sentCount: 0,
      error: 'Не указан Chat ID владельца в разделе «Настройки → Telegram».',
    };
  }

  const token = (tg.botToken.trim() || marketing.customBotToken.trim());
  const preferProxy = isServerExtProxyPreferred();
  const directBase = token ? `https://api.telegram.org/bot${token}` : '';
  const baseCandidates =
    preferProxy || !directBase
      ? [EXT_TELEGRAM_PROXY_BASE, ...(directBase ? [directBase] : [])]
      : [directBase, EXT_TELEGRAM_PROXY_BASE];

  const backup = buildCrmBackupPayload({ includeSecrets });
  const now = new Date();
  const filename = formatBackupFilenameTimestamp(now);
  const jsonText = JSON.stringify(backup, null, 2);
  const learnedTotal = countTotalLearnedScannerRecords();
  const templatesTotal = backup.sections.pdfmeTemplates?.templates.length ?? 0;

  const storeLine = options?.storeName?.trim()
    ? `\n📍 Точка: <b>${escapeTelegramHtml(options.storeName.trim())}</b>`
    : '';
  const secretsLine = includeSecrets
    ? '🔑 Секретные токены: <b>включены</b>'
    : '🔒 Секретные токены: <b>скрыты</b>';
  const caption =
    `🗄 <b>Резервная копия настроек iCase CRM</b>${storeLine}` +
    `\n📄 Файл: <code>${escapeTelegramHtml(filename)}</code>` +
    `\n🧠 Обученная база сканера (EAN/TAC): <b>${learnedTotal} зап.</b>` +
    `\n🖨 Шаблоны печати pdfme: <b>${templatesTotal} шт.</b>` +
    `\n${secretsLine}`;

  let sentCount = 0;
  let lastError = 'Не удалось отправить файл в Telegram. Проверьте токен бота и Chat ID.';

  for (const chatId of validIds) {
    let deliveredForChat = false;

    for (let idx = 0; idx < baseCandidates.length; idx += 1) {
      const base = baseCandidates[idx];
      const isProxy = base.startsWith('/');

      const formData = new FormData();
      formData.append('chat_id', chatId);
      formData.append('parse_mode', 'HTML');
      formData.append('caption', caption);
      const fileBlob = new Blob([jsonText], { type: 'application/json' });
      formData.append('document', fileBlob, filename);

      try {
        const proxyHeaders = isProxy ? await getExtProxyAuthHeaders() : {};
        const res = await fetcher(`${base}/sendDocument`, {
          method: 'POST',
          ...(Object.keys(proxyHeaders).length > 0 ? { headers: proxyHeaders } : {}),
          body: formData,
        });
        const rawText = await res.text();

        if (
          isProxy &&
          (isProxyRouteUnavailable(res, rawText) ||
            ((res.status === 401 || res.status === 403) && Boolean(token)))
        ) {
          if (idx + 1 < baseCandidates.length) {
            continue;
          }
          if (!token) {
            lastError =
              'Не задан Bot Token в настройках Telegram (и серверный прокси /ext/telegram недоступен).';
            break;
          }
        }

        let parsed: { ok?: boolean; description?: string } = {};
        try {
          parsed = rawText ? (JSON.parse(rawText) as { ok?: boolean; description?: string }) : {};
        } catch {
          parsed = {};
        }

        if (res.ok && parsed.ok) {
          deliveredForChat = true;
          sentCount += 1;
          break;
        }

        lastError = parsed.description
          ? `Ошибка Telegram API: ${parsed.description}`
          : `HTTP ${res.status}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Сетевая ошибка отправки в Telegram';
        if (idx + 1 < baseCandidates.length) {
          continue;
        }
      }
    }

    if (!deliveredForChat && sentCount === 0) {
      break;
    }
  }

  if (sentCount > 0) {
    recordCrmBackupCompleted();
    return {
      ok: true,
      filename,
      sentCount,
    };
  }

  return {
    ok: false,
    filename,
    sentCount: 0,
    error: lastError,
  };
}
