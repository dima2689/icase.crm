import { z } from 'zod';
import { supabase } from '../api/client';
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
} from '../core/config/tableColumnsConfig';
import {
  loadRolePolicyOverrides,
  normalizeRolePolicyOverrides,
  saveRolePolicyOverrides,
} from '../core/rbac/rolePolicyMatrix';
import { createStorageSlot } from '../core/storage/createStorageSlot';
import {
  getStaffAuditEntries,
  mergeStaffAuditEntries,
  recordStaffAudit,
} from '../core/telemetry/auditLog';

export const MODULE_CONFIG_CLOUD_BUCKET = 'doc-photos';
export const MODULE_CONFIG_CLOUD_PATH = 'system-config/crm-module-config-v1.json';
export const MODULE_CONFIG_SYNC_META_KEY = 'crm_module_config_sync_meta_v1';

const SyncMetaSchema = z.object({
  lastPublishedAt: z.string().nullable().default(null),
  lastPulledAt: z.string().nullable().default(null),
  lastPublishedBy: z.string().nullable().default(null),
  remoteUpdatedAt: z.string().nullable().default(null),
});

export type ModuleConfigSyncMeta = z.infer<typeof SyncMetaSchema>;

export const moduleConfigSyncMetaSlot = createStorageSlot<ModuleConfigSyncMeta>({
  key: MODULE_CONFIG_SYNC_META_KEY,
  version: 1,
  schema: SyncMetaSchema,
  fallback: {
    lastPublishedAt: null,
    lastPulledAt: null,
    lastPublishedBy: null,
    remoteUpdatedAt: null,
  },
});

const CloudConfigEnvelopeSchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.string(),
  updatedBy: z.string().optional(),
  config: z.unknown(),
  savedViews: z.unknown().optional(),
  rolePolicies: z.unknown().optional(),
  tableColumns: z.unknown().optional(),
  guideNotes: z.unknown().optional(),
  auditLog: z.unknown().optional(),
});

export type CloudConfigEnvelope = z.infer<typeof CloudConfigEnvelopeSchema>;

export function getModuleConfigSyncMeta(): ModuleConfigSyncMeta {
  return moduleConfigSyncMetaSlot.read();
}

/**
 * Публикует единую конфигурацию всех касс (`crm_module_config_v1`, сохранённые виды,
 * матрицу прав ролей, колонки таблиц и журнал действий) в облачное хранилище CRM.
 */
export async function publishModuleConfigToAllTerminals(
  updatedBy?: string,
): Promise<{ ok: boolean; updatedAt?: string; message: string }> {
  try {
    const actor = updatedBy?.trim() || 'Владелец';
    recordStaffAudit({
      actorName: actor,
      actorRole: 'owner',
      category: 'cloud_sync',
      summary: 'Опубликована единая конфигурация разделов, прав и таблиц на все кассы',
    });

    const current = loadModuleConfig();
    const updatedAt = new Date().toISOString();
    const envelope: CloudConfigEnvelope = {
      schemaVersion: 1,
      updatedAt,
      updatedBy: actor,
      config: current,
      savedViews: loadCustomSavedViews(),
      rolePolicies: loadRolePolicyOverrides(),
      tableColumns: loadTableColumnsState(),
      guideNotes: loadSectionGuideNotes(),
      auditLog: getStaffAuditEntries().slice(0, 150),
    };

    const blob = new Blob([JSON.stringify(envelope, null, 2)], {
      type: 'application/json',
    });

    const { error } = await supabase.storage
      .from(MODULE_CONFIG_CLOUD_BUCKET)
      .upload(MODULE_CONFIG_CLOUD_PATH, blob, {
        upsert: true,
        contentType: 'application/json',
        cacheControl: '0',
      });

    if (error) {
      return {
        ok: false,
        message: `Не удалось сохранить конфиг в облаке: ${error.message}`,
      };
    }

    const prevMeta = moduleConfigSyncMetaSlot.read();
    moduleConfigSyncMetaSlot.write({
      ...prevMeta,
      lastPublishedAt: updatedAt,
      lastPublishedBy: envelope.updatedBy ?? null,
      remoteUpdatedAt: updatedAt,
    });

    return {
      ok: true,
      updatedAt,
      message: 'Настройки разделов, права ролей и виды опубликованы для всех касс',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Ошибка публикации настроек',
    };
  }
}

/**
 * Загружает опубликованные настройки разделов, виды, матрицу прав и журнал действий с сервера.
 */
export async function pullModuleConfigFromCloud(options?: {
  onlyIfNewer?: boolean;
  mergeWithLocal?: boolean;
}): Promise<{
  ok: boolean;
  applied: boolean;
  updatedAt?: string;
  updatedBy?: string;
  message: string;
}> {
  try {
    const { data, error } = await supabase.storage
      .from(MODULE_CONFIG_CLOUD_BUCKET)
      .download(MODULE_CONFIG_CLOUD_PATH);

    if (error || !data) {
      return {
        ok: false,
        applied: false,
        message: 'Опубликованный общий конфиг на сервере пока не найден',
      };
    }

    const rawText = await data.text();
    const parsedJson = JSON.parse(rawText) as unknown;
    const envelopeRes = CloudConfigEnvelopeSchema.safeParse(parsedJson);
    if (!envelopeRes.success) {
      return {
        ok: false,
        applied: false,
        message: 'Файл облачных настроек повреждён или имеет несовместимый формат',
      };
    }

    const {
      updatedAt,
      updatedBy,
      config: rawConfig,
      savedViews: rawViews,
      rolePolicies: rawPolicies,
      tableColumns: rawColumns,
      guideNotes: rawGuideNotes,
      auditLog: rawAudit,
    } = envelopeRes.data;
    const prevMeta = moduleConfigSyncMetaSlot.read();

    if (rawAudit !== undefined) {
      mergeStaffAuditEntries(rawAudit);
    }

    if (
      options?.onlyIfNewer &&
      prevMeta.remoteUpdatedAt &&
      Date.parse(updatedAt) <= Date.parse(prevMeta.remoteUpdatedAt)
    ) {
      return {
        ok: true,
        applied: false,
        updatedAt,
        updatedBy,
        message: 'Локальные настройки уже актуальны',
      };
    }

    const normalizedRemote: CrmModuleConfigV1 = normalizeCrmModuleConfig(rawConfig);
    const nextConfig = options?.mergeWithLocal
      ? mergeCrmModuleConfigs(loadModuleConfig(), normalizedRemote)
      : normalizedRemote;

    saveModuleConfig(nextConfig);

    if (rawViews !== undefined) {
      saveCustomSavedViews(normalizeSavedViewsState(rawViews));
    }
    if (rawPolicies !== undefined) {
      saveRolePolicyOverrides(normalizeRolePolicyOverrides(rawPolicies));
    }
    if (rawColumns !== undefined) {
      saveTableColumnsState(normalizeTableColumnsState(rawColumns));
    }
    if (rawGuideNotes !== undefined) {
      saveSectionGuideNotes(normalizeSectionGuideNotes(rawGuideNotes));
    }

    moduleConfigSyncMetaSlot.write({
      ...prevMeta,
      lastPulledAt: new Date().toISOString(),
      remoteUpdatedAt: updatedAt,
      lastPublishedBy: updatedBy ?? prevMeta.lastPublishedBy,
    });

    return {
      ok: true,
      applied: true,
      updatedAt,
      updatedBy,
      message: `Настройки разделов обновлены с сервера (${updatedBy || 'общий профиль'})`,
    };
  } catch (err) {
    return {
      ok: false,
      applied: false,
      message: err instanceof Error ? err.message : 'Ошибка загрузки общих настроек',
    };
  }
}
