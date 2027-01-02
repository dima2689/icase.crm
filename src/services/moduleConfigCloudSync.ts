import { z } from 'zod';
import { supabase } from '../api/client';
import {
  loadModuleConfig,
  mergeCrmModuleConfigs,
  normalizeCrmModuleConfig,
  saveModuleConfig,
  type CrmModuleConfigV1,
} from '../core/config/moduleConfig';
import { createStorageSlot } from '../core/storage/createStorageSlot';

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
});

export type CloudConfigEnvelope = z.infer<typeof CloudConfigEnvelopeSchema>;

export function getModuleConfigSyncMeta(): ModuleConfigSyncMeta {
  return moduleConfigSyncMetaSlot.read();
}

/**
 * Публикует текущие настройки разделов (`crm_module_config_v1`) в облачное хранилище CRM,
 * чтобы остальные кассы и рабочие места могли подтянуть единый интерфейс в 1 клик.
 */
export async function publishModuleConfigToAllTerminals(
  updatedBy?: string,
): Promise<{ ok: boolean; updatedAt?: string; message: string }> {
  try {
    const current = loadModuleConfig();
    const updatedAt = new Date().toISOString();
    const envelope: CloudConfigEnvelope = {
      schemaVersion: 1,
      updatedAt,
      updatedBy: updatedBy?.trim() || 'Владелец',
      config: current,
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
      message: 'Настройки разделов опубликованы для всех касс и точек',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Ошибка публикации настроек',
    };
  }
}

/**
 * Загружает опубликованные настройки разделов с сервера и применяет их на текущей кассе.
 * В режиме `onlyIfNewer` обновляет локальный конфиг только если серверная версия свежее.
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

    const { updatedAt, updatedBy, config: rawConfig } = envelopeRes.data;
    const prevMeta = moduleConfigSyncMetaSlot.read();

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
