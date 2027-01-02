import { notifications } from '@mantine/notifications';
import { generateUuid } from '../utils/format';
import {
  isClientSecretAccessBlocked,
  purgeIntegrationSecretsFromLocalStorage,
} from '../utils/clientSecretHygiene';
import { supabase } from '../api/client';
import {
  loadModuleConfig,
  mergeCrmModuleConfigs,
  MODULE_CONFIG_STORAGE_KEY,
  MODULE_CONFIG_UPDATED_EVENT,
  normalizeCrmModuleConfig,
  saveModuleConfig,
} from '../core/config/moduleConfig';
import type { RecordedPosSaleSerialRecord } from './posSerialPromptConfig';
import type { StockReservationRecord, StockReservationsMap } from './stock/stockReservations';

export type CloudUiConfigSlot =
  | 'services_meta'
  | 'pos_serial_prompt'
  | 'daily_plan'
  | 'locations_config'
  | 'marketing_config'
  | 'telegram_alerts'
  | 'warranty_defaults'
  | 'payroll_rules'
  | 'analytics_settings'
  | 'repair_suppliers'
  | 'module_config';

export interface CloudServiceMetaEntry {
  category?: string;
  costPrice?: number;
  isPinned?: boolean;
  description?: string;
}

export type CloudServicesMetaMap = Record<string, CloudServiceMetaEntry>;

const SLOT_TO_LOCAL_KEY_AND_EVENT: Record<
  Exclude<CloudUiConfigSlot, 'services_meta' | 'module_config'>,
  { storageKey: string; eventName: string }
> = {
  pos_serial_prompt: {
    storageKey: 'crm_pos_serial_prompt_config_v1',
    eventName: 'crm-pos-serial-prompt-config-updated',
  },
  daily_plan: {
    storageKey: 'crm_daily_plan_v1',
    eventName: 'icase-daily-plan-updated',
  },
  locations_config: {
    storageKey: 'crm_locations_config_v1',
    eventName: 'crm-locations-config-updated',
  },
  marketing_config: {
    storageKey: 'crm_marketing_export_config_v1',
    eventName: 'crm-marketing-config-updated',
  },
  telegram_alerts: {
    storageKey: 'crm_telegram_alerts_config',
    eventName: 'crm-telegram-alerts-config-updated',
  },
  warranty_defaults: {
    storageKey: 'crm_warranty_defaults',
    eventName: 'crm-warranty-defaults-updated',
  },
  repair_suppliers: {
    storageKey: 'crm_repair_suppliers_v1',
    eventName: 'crm-repair-suppliers-updated',
  },
  payroll_rules: {
    storageKey: 'crm_payroll_rules_v1',
    eventName: 'crm-payroll-rules-updated',
  },
  analytics_settings: {
    storageKey: 'crm_analytics_settings_v1',
    eventName: 'crm-analytics-settings-updated',
  },
};

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Гарантирует, что сырые токены Telegram-ботов (`botToken`, `customBotToken`) никогда не попадут
 * в открытый JSON `public.settings.fin_config.crm_ui` (доступный на чтение всем кассирам).
 * Секреты хранятся исключительно в AES-256-GCM поле `settings.site_fields._ext_proxy_encrypted_creds`.
 */
export function sanitizeCloudSlotPayload(slot: CloudUiConfigSlot, payload: unknown): unknown {
  if (!isPlainRecord(payload)) return payload;

  if (slot === 'telegram_alerts') {
    const rawToken = typeof payload.botToken === 'string' ? payload.botToken.trim() : '';
    return {
      ...payload,
      botToken: '',
      hasServerBotToken: Boolean(payload.hasServerBotToken || rawToken),
    };
  }

  if (slot === 'marketing_config') {
    const rawCustomToken =
      typeof payload.customBotToken === 'string' ? payload.customBotToken.trim() : '';
    return {
      ...payload,
      customBotToken: '',
      hasServerBotToken: Boolean(payload.hasServerBotToken || rawCustomToken),
    };
  }

  return payload;
}

function mergeHydratedSlotWithLocalSecrets(
  slotKey: string,
  remoteVal: unknown,
  rawLocal: string | null,
): unknown {
  if (!isPlainRecord(remoteVal)) return remoteVal;

  const secretBlocked = isClientSecretAccessBlocked();
  const localObj = safeJsonParse<Record<string, unknown> | null>(rawLocal, null);

  if (slotKey === 'telegram_alerts') {
    const preservedBotToken =
      !secretBlocked && localObj && typeof localObj.botToken === 'string'
        ? localObj.botToken.trim()
        : '';
    const mergedEvents = {
      ...(isPlainRecord(localObj?.events) ? localObj.events : {}),
      ...(isPlainRecord(remoteVal.events) ? remoteVal.events : {}),
    };
    return {
      ...(localObj ?? {}),
      ...remoteVal,
      events: mergedEvents,
      botToken: preservedBotToken,
      hasServerBotToken: Boolean(
        remoteVal.hasServerBotToken || localObj?.hasServerBotToken || preservedBotToken,
      ),
    };
  }

  if (slotKey === 'marketing_config') {
    const preservedCustomToken =
      !secretBlocked && localObj && typeof localObj.customBotToken === 'string'
        ? localObj.customBotToken.trim()
        : '';
    const mergedPublishedMap = {
      ...(isPlainRecord(localObj?.publishedTelegramMap) ? localObj.publishedTelegramMap : {}),
      ...(isPlainRecord(remoteVal.publishedTelegramMap) ? remoteVal.publishedTelegramMap : {}),
    };
    return {
      ...(localObj ?? {}),
      ...remoteVal,
      publishedTelegramMap: mergedPublishedMap,
      customBotToken: preservedCustomToken,
      hasServerBotToken: Boolean(
        remoteVal.hasServerBotToken || localObj?.hasServerBotToken || preservedCustomToken,
      ),
    };
  }

  return remoteVal;
}

let pendingSlotUpdates: Partial<Record<CloudUiConfigSlot, unknown>> = {};
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let cachedServicesMeta: CloudServicesMetaMap = {};

export function getCachedCloudServicesMeta(): CloudServicesMetaMap {
  return cachedServicesMeta;
}

type JsonMap = Record<string, unknown>;
let generation = 0;
let flushing: Promise<void> = Promise.resolve();
let observed: JsonMap | undefined;
const queuedBase = new Map<string, unknown>();
const pending = (key: string) => Object.prototype.hasOwnProperty.call(pendingSlotUpdates, key);
const asObject = (value: unknown): JsonMap => isPlainRecord(value) ? value : {};

export function resetCloudConfigSession(): void {
  generation++;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  pendingSlotUpdates = {};
  cachedServicesMeta = {};
  observed = undefined;
  queuedBase.clear();
  flushing = Promise.resolve();
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  if (!isPlainRecord(a) || !isPlainRecord(b)) return false;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
}

// Независимые поля сливаются. Конкурентное изменение одного поля требует сверки.
// Массива с неизвестным смыслом не касаемся по индексам.
export function mergeConfigValue(base: unknown, local: unknown, remote: unknown): unknown {
  if (sameValue(local, remote) || sameValue(base, remote)) return local;
  if (sameValue(base, local)) return remote;
  if ((base === undefined || isPlainRecord(base)) && isPlainRecord(local) && isPlainRecord(remote)) {
    const before = asObject(base);
    const merged: JsonMap = {};
    for (const k of new Set([...Object.keys(before), ...Object.keys(local), ...Object.keys(remote)])) {
      if (k === '__proto__') continue;
      const value = k === 'updatedAt' && typeof remote[k] === 'string' && typeof local[k] === 'string'
        ? [remote[k], local[k]].sort()[1] : mergeConfigValue(before[k], local[k], remote[k]);
      if (value !== undefined) merged[k] = value;
    }
    return merged;
  }
  throw new Error('conflicting-setting');
}

async function savePending(session: number): Promise<void> {
  const patch = { ...pendingSlotUpdates };
  const names = Object.keys(patch) as CloudUiConfigSlot[];
  if (!names.length || generation !== session) return;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const read = await supabase.from('settings').select('fin_config').eq('id', 1).maybeSingle();
      if (generation !== session) return;
      if (read.error || !read.data) throw new Error('read');
      const current = asObject(read.data.fin_config);
      const ui = asObject(current.crm_ui);
      const changes: JsonMap = {};
      for (const name of names) {
        if (!queuedBase.has(name)) queuedBase.set(name, ui[name]);
        const before = queuedBase.get(name);
        const local = name === 'services_meta' ? { ...asObject(before), ...asObject(patch[name]) } : patch[name];
        changes[name] = sanitizeCloudSlotPayload(name, mergeConfigValue(before, local, ui[name]));
      }
      // Одна условная запись. В URL нет JSON с данными магазина.
      const revision = generateUuid();
      const update = supabase.from('settings').update({
        fin_config: { ...current, ...changes, crm_ui: { ...ui, ...changes }, crm_ui_revision: revision },
      }).eq('id', 1);
      const guarded = current.crm_ui_revision == null
        ? update.is('fin_config->>crm_ui_revision', null)
        : update.eq('fin_config->>crm_ui_revision', String(current.crm_ui_revision));
      const write = await guarded.select('id').maybeSingle();
      if (generation !== session) return;
      if (write.error) throw new Error('write');
      if (!write.data) continue;
      // База для следующей правки — значения, которые реально видел редактор.
      // Слитые поля другой кассы появятся в форме только после гидратации.
      const editor = { ...(observed ?? ui) };
      for (const name of names) {
        editor[name] = name === 'services_meta'
          ? { ...asObject(queuedBase.get(name)), ...asObject(patch[name]) }
          : patch[name];
      }
      observed = editor;
      for (const name of names) {
        if (pendingSlotUpdates[name] === patch[name]) {
          delete pendingSlotUpdates[name];
          queuedBase.delete(name);
        } else {
          queuedBase.set(name, editor[name]);
        }
      }
      return;
    }
    throw new Error('conflicting-setting');
  } catch (error) {
    if (generation !== session) return;
    const conflict = error instanceof Error && error.message === 'conflicting-setting';
    notifications.show({ id: 'cloud-settings-state', color: 'orange', autoClose: false,
      title: conflict ? 'Настройки изменились в другом окне' : 'Изменения не отправлены',
      message: conflict
        ? 'Облачная запись остановлена. Сверьте изменения перед повторным сохранением.'
        : 'Проверьте подключение и доступ. Изменения ожидают повторной отправки в этом сеансе.',
    });
  }
}

function flushPendingSlotUpdates(): Promise<void> {
  const session = generation;
  flushing = flushing.then(() => savePending(session));
  return flushing;
}

export async function flushPendingCloudUiSettings(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await flushPendingSlotUpdates();
}

/**
 * Асинхронно сохраняет общий раздел настроек магазина в `public.settings.fin_config.crm_ui`
 * без срабатывания триггера полной перевыгрузки сайта `trg_site_fields`.
 */
let moduleConfigCloudListenerInstalled = false;

function ensureModuleConfigCloudListener(): void {
  if (typeof window === 'undefined' || moduleConfigCloudListenerInstalled) return;
  moduleConfigCloudListenerInstalled = true;
  window.addEventListener(MODULE_CONFIG_UPDATED_EVENT, (evt: Event) => {
    const detail = (evt as CustomEvent<{ fromCloud?: boolean }>).detail;
    if (detail?.fromCloud) return;
    pushCloudUiSetting('module_config', loadModuleConfig());
  });
}

export function pushCloudUiSetting(slot: CloudUiConfigSlot, payload: unknown): void {
  if (typeof window === 'undefined') return;
  const sanitizedPayload = sanitizeCloudSlotPayload(slot, payload);
  if (slot === 'services_meta' && sanitizedPayload && typeof sanitizedPayload === 'object') {
    cachedServicesMeta = {
      ...cachedServicesMeta,
      ...(sanitizedPayload as CloudServicesMetaMap),
    };
  }
  if (observed && !queuedBase.has(slot)) queuedBase.set(slot, observed[slot]);
  pendingSlotUpdates[slot] = slot === 'services_meta'
    ? { ...asObject(pendingSlotUpdates[slot]), ...asObject(sanitizedPayload) } : sanitizedPayload;
  if (flushTimer) {
    clearTimeout(flushTimer);
  }
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushPendingSlotUpdates();
  }, 250);
}

/**
 * Сохраняет резерв количественного товара в общую таблицу `public.tasks` (`ref_type = 'stock_reservation'`),
 * доступную всем ролям (`owner`, `manager`, `storekeeper`, `seller`, `master`) со всех компьютеров.
 */
export async function pushStockReservationToCloud(
  storageKey: string,
  record: StockReservationRecord,
): Promise<void> {
  try {
    const dueDate = record.expiresAt ? record.expiresAt.slice(0, 10) : null;
    await supabase.from('tasks').upsert(
      {
        auto_key: `stock_res:${storageKey}`,
        ref_type: 'stock_reservation',
        ref_id: storageKey,
        title: `Резерв: ${record.model || record.productId} (${record.customerName})`,
        note: JSON.stringify(record),
        due_date: dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null,
        status: 'open',
      },
      { onConflict: 'auto_key' },
    );
  } catch {
    // ignore offline / mock environments without tasks endpoint
  }
}

export async function clearStockReservationsInCloud(storageKeys: string[]): Promise<void> {
  if (storageKeys.length === 0) return;
  try {
    const autoKeys = storageKeys.map((k) => `stock_res:${k}`);
    await supabase
      .from('tasks')
      .update({ status: 'done', done_at: new Date().toISOString() })
      .eq('ref_type', 'stock_reservation')
      .in('auto_key', autoKeys);
  } catch {
    // ignore offline / mock environments
  }
}

/**
 * Сохраняет введённые на кассе серийные номера несерийных аксессуаров в `public.tasks` (`ref_type = 'sale_serial'`),
 * чтобы Проверка гарантии (F9) находила их с любого рабочего места.
 */
export async function pushPosSaleSerialRecordToCloud(
  record: RecordedPosSaleSerialRecord,
): Promise<void> {
  if (!record.saleId || record.lines.length === 0) return;
  try {
    const serialSummary = record.lines.map((l) => l.serial.toUpperCase()).join(' ');
    await supabase.from('tasks').upsert(
      {
        auto_key: `sale_serial:${record.saleId}`,
        ref_type: 'sale_serial',
        ref_id: record.saleId,
        title: `S/N чека ${record.saleNum}: ${serialSummary}`.slice(0, 240),
        note: JSON.stringify(record),
        status: 'done',
      },
      { onConflict: 'auto_key' },
    );
  } catch {
    // ignore offline / mock environments
  }
}

/**
 * Загружает из Supabase и гидрирует локальный L1-кэш:
 * 1) общие настройки `settings.fin_config.crm_ui` (включая метаданные услуг, Telegram-алерты и шаблоны канала),
 * 2) активные резервы количественных товаров (`tasks.ref_type = 'stock_reservation'`),
 * 3) серийные номера аксессуаров по чекам (`tasks.ref_type = 'sale_serial'`).
 */
export async function hydrateSharedStoreConfigFromSupabase(): Promise<CloudServicesMetaMap> {
  if (typeof window === 'undefined') return {};
  ensureModuleConfigCloudListener();

  const session = generation;
  const [settingsRes, reservationsRes, serialsRes] = await Promise.all([
    supabase
      .from('settings')
      .select('fin_config')
      .eq('id', 1)
      .maybeSingle()
      .then(
        (r) => (!r.error && r.data ? (r.data as { fin_config?: unknown }) : null),
        () => null,
      ),
    supabase
      .from('tasks')
      .select('ref_id,note,status')
      .eq('ref_type', 'stock_reservation')
      .eq('status', 'open')
      .limit(500)
      .then(
        (r) => (!r.error && Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : null),
        () => null,
      ),
    supabase
      .from('tasks')
      .select('ref_id,note,created_at')
      .eq('ref_type', 'sale_serial')
      .order('created_at', { ascending: false })
      .limit(300)
      .then(
        (r) => (!r.error && Array.isArray(r.data) ? (r.data as Array<Record<string, unknown>>) : null),
        () => null,
      ),
  ]);

  if (generation !== session) return {};
  let servicesMeta: CloudServicesMetaMap = cachedServicesMeta;

  if (settingsRes?.fin_config && typeof settingsRes.fin_config === 'object') {
    const finObj = settingsRes.fin_config as Record<string, unknown>;
    const crmUi =
      finObj.crm_ui && typeof finObj.crm_ui === 'object'
        ? (finObj.crm_ui as Record<string, unknown>)
        : null;

    observed = crmUi ?? {};
    if (crmUi) {
      if (!pending('services_meta') && crmUi.services_meta && typeof crmUi.services_meta === 'object') {
        servicesMeta = crmUi.services_meta as CloudServicesMetaMap;
        cachedServicesMeta = servicesMeta;
      }

      if (!pending('module_config') && crmUi.module_config && typeof crmUi.module_config === 'object') {
        try {
          const hadLocalModule = window.localStorage.getItem(MODULE_CONFIG_STORAGE_KEY) !== null;
          const remoteModuleCfg = normalizeCrmModuleConfig(crmUi.module_config);
          if (!hadLocalModule) {
            saveModuleConfig(remoteModuleCfg, { fromCloud: true, preserveUpdatedAt: true });
          } else {
            const localModuleCfg = loadModuleConfig();
            const remoteIsNewer = (remoteModuleCfg.updatedAt || '') >= (localModuleCfg.updatedAt || '');
            const mergedModuleCfg = remoteIsNewer
              ? mergeCrmModuleConfigs(localModuleCfg, remoteModuleCfg)
              : mergeCrmModuleConfigs(remoteModuleCfg, localModuleCfg);
            if (JSON.stringify({ ...mergedModuleCfg, updatedAt: '' }) !== JSON.stringify({ ...localModuleCfg, updatedAt: '' })) {
              saveModuleConfig(mergedModuleCfg, { fromCloud: true });
            }
          }
        } catch {
          // ignore storage errors
        }
      } else if (!pending('module_config') && window.localStorage.getItem(MODULE_CONFIG_STORAGE_KEY) !== null) {
        pushCloudUiSetting('module_config', loadModuleConfig());
      }

      for (const [slotKey, meta] of Object.entries(SLOT_TO_LOCAL_KEY_AND_EVENT)) {
        if (pending(slotKey)) continue;
        const remoteVal = crmUi[slotKey];
        if (remoteVal === undefined || remoteVal === null) {
          const existingLocalRaw = window.localStorage.getItem(meta.storageKey);
          if (existingLocalRaw) {
            const parsedExisting = safeJsonParse<unknown>(existingLocalRaw, null);
            if (parsedExisting !== null) {
              pushCloudUiSetting(slotKey as CloudUiConfigSlot, parsedExisting);
            }
          }
          continue;
        }
        try {
          const prev = window.localStorage.getItem(meta.storageKey);
          const mergedVal = mergeHydratedSlotWithLocalSecrets(slotKey, remoteVal, prev);
          const serialized = JSON.stringify(mergedVal);
          if (prev !== serialized) {
            window.localStorage.setItem(meta.storageKey, serialized);
            if (isClientSecretAccessBlocked()) {
              purgeIntegrationSecretsFromLocalStorage();
            }
            window.dispatchEvent(new CustomEvent(meta.eventName));
          }
        } catch {
          // ignore storage errors
        }
      }
    }
  }

  if (reservationsRes) {
    try {
      const mergedMap: StockReservationsMap = {};
      const nowMs = Date.now();
      for (const row of reservationsRes) {
        if (!row.note) continue;
        const parsed = safeJsonParse<StockReservationRecord | null>(String(row.note), null);
        if (!parsed?.customerName || !parsed?.expiresAt) continue;
        const expMs = Date.parse(parsed.expiresAt);
        if (!Number.isNaN(expMs) && expMs <= nowMs) continue;
        const key = String(
          row.ref_id || (parsed.unitId ? `unit:${parsed.unitId}` : `row:${parsed.rowId}`),
        );
        mergedMap[key] = parsed;
      }
      if (Object.keys(mergedMap).length > 0) {
        const rawLocal = window.localStorage.getItem('crm_stock_reservations_v1');
        const parsedLocal = safeJsonParse<StockReservationsMap>(rawLocal, {});
        const localObj =
          parsedLocal && typeof parsedLocal === 'object' && !Array.isArray(parsedLocal)
            ? parsedLocal
            : {};
        const combined = { ...localObj, ...mergedMap };
        const nextStr = JSON.stringify(combined);
        if (rawLocal !== nextStr) {
          window.localStorage.setItem('crm_stock_reservations_v1', nextStr);
          window.dispatchEvent(new CustomEvent('icase-stock-reservations-updated'));
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  if (serialsRes && serialsRes.length > 0) {
    try {
      const rawLocal = window.localStorage.getItem('crm_pos_sale_serials_v1');
      const parsedLocal = safeJsonParse<Record<string, RecordedPosSaleSerialRecord>>(rawLocal, {});
      const localMap: Record<string, RecordedPosSaleSerialRecord> =
        parsedLocal && typeof parsedLocal === 'object' && !Array.isArray(parsedLocal)
          ? { ...parsedLocal }
          : {};
      let changed = false;
      for (const row of serialsRes) {
        if (!row.note) continue;
        const parsed = safeJsonParse<RecordedPosSaleSerialRecord | null>(String(row.note), null);
        if (parsed?.saleId && Array.isArray(parsed.lines) && parsed.lines.length > 0) {
          if (!localMap[parsed.saleId]) {
            localMap[parsed.saleId] = parsed;
            changed = true;
          }
        }
      }
      if (changed) {
        window.localStorage.setItem('crm_pos_sale_serials_v1', JSON.stringify(localMap));
        window.dispatchEvent(new Event('crm-pos-sale-serials-updated'));
      }
    } catch {
      // ignore storage errors
    }
  }

  return servicesMeta;
}
