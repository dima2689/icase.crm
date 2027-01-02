import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';

export const FEATURE_FLAGS_STORAGE_KEY = 'crm_feature_flags_v1';

export type FeatureFlagName =
  | 'enablePosQuickCrossSell'
  | 'enableMarketPriceAdvisor'
  | 'enableRepairSmartIntake'
  | 'enableTelegramAutoCloudBackup'
  | 'enableExtendedFlightRecorder'
  | 'enableExperimentalTurboBatchScan'
  | 'enableExperimentalCompactPosCards'
  | 'enableSavedViews'
  | 'enableTableColumnDesigner'
  | 'enableStaffAuditLog';

export interface FeatureFlagDefinition {
  readonly name: FeatureFlagName;
  readonly label: string;
  readonly description: string;
  readonly defaultValue: boolean;
  readonly experimental?: boolean;
}

export const FEATURE_FLAG_DEFINITIONS: readonly FeatureFlagDefinition[] = [
  {
    name: 'enablePosQuickCrossSell',
    label: 'Быстрые рекомендации аксессуаров в чеке POS',
    description:
      'Показывает совместимые стёкла, чехлы и блоки питания одним кликом при добавлении смартфона в чек.',
    defaultValue: true,
  },
  {
    name: 'enableMarketPriceAdvisor',
    label: 'Подсказки рыночных цен поставщиков при приёмке',
    description:
      'Сверяет закупочную и розничную цену принимаемого устройства со свежей сводкой мониторинга цен.',
    defaultValue: true,
  },
  {
    name: 'enableRepairSmartIntake',
    label: 'Умная Bento-приёмка в ремонт по IMEI/TAC с чипсами симптомов',
    description:
      'Включает 2-колоночную форму приёмки с автоопределением клиента/гарантии по IMEI, матрицей неисправностей и юридическим чек-листом осмотра.',
    defaultValue: true,
  },
  {
    name: 'enableTelegramAutoCloudBackup',
    label: 'Облачный бэкап и диагностика в Telegram в 1 клик',
    description:
      'Разрешает мгновенную выгрузку резервной копии настроек кассы и отчётов Чёрного ящика в Telegram владельца.',
    defaultValue: true,
  },
  {
    name: 'enableExtendedFlightRecorder',
    label: 'Запись инцидентов Чёрного ящика (Flight Recorder)',
    description:
      'Сохраняет кольцевой буфер последних 30 ошибок интерфейса для мгновенной локализации сбоев на кассе.',
    defaultValue: true,
  },
  {
    name: 'enableExperimentalTurboBatchScan',
    label: 'Турбо-режим поточного сканирования крупных партий',
    description:
      'Отключает промежуточные анимации карточек при скоростном сканировании партий от 30 серийных устройств.',
    defaultValue: false,
    experimental: true,
  },
  {
    name: 'enableExperimentalCompactPosCards',
    label: 'Уплотнённая сетка карточек каталога на кассе',
    description:
      'Уменьшает вертикальные отступы карточек товаров в левой колонке POS для небольших экранов моноблоков.',
    defaultValue: false,
    experimental: true,
  },
  {
    name: 'enableSavedViews',
    label: 'Сохранённые виды и быстрые фильтры (Saved Views)',
    description:
      'Позволяет сохранять собственные комбинации фильтров и поиска в Складе и Ремонтах как вкладки в 1 клик.',
    defaultValue: true,
  },
  {
    name: 'enableTableColumnDesigner',
    label: 'Конструктор колонок таблиц без кода',
    description:
      'Включает кнопку настройки видимости и порядка колонок над таблицами Склада, Ремонтов и Предзаказов.',
    defaultValue: true,
  },
  {
    name: 'enableStaffAuditLog',
    label: 'Журнал действий сотрудников (Audit Log)',
    description:
      'Фиксирует массовые переоценки, изменения прав ролей, справочника услуг и правил разделов во вкладке «Журнал действий».',
    defaultValue: true,
  },
] as const;

export type FeatureFlagsState = Record<FeatureFlagName, boolean>;

export const DEFAULT_FEATURE_FLAGS: Readonly<FeatureFlagsState> = {
  enablePosQuickCrossSell: true,
  enableMarketPriceAdvisor: true,
  enableRepairSmartIntake: true,
  enableTelegramAutoCloudBackup: true,
  enableExtendedFlightRecorder: true,
  enableExperimentalTurboBatchScan: false,
  enableExperimentalCompactPosCards: false,
  enableSavedViews: true,
  enableTableColumnDesigner: true,
  enableStaffAuditLog: true,
};

const FeatureFlagsStateSchema: z.ZodType<FeatureFlagsState, z.ZodTypeDef, unknown> = z.object({
  enablePosQuickCrossSell: z.boolean(),
  enableMarketPriceAdvisor: z.boolean(),
  enableRepairSmartIntake: z.boolean().default(true),
  enableTelegramAutoCloudBackup: z.boolean(),
  enableExtendedFlightRecorder: z.boolean(),
  enableExperimentalTurboBatchScan: z.boolean(),
  enableExperimentalCompactPosCards: z.boolean(),
  enableSavedViews: z.boolean().default(true),
  enableTableColumnDesigner: z.boolean().default(true),
  enableStaffAuditLog: z.boolean().default(true),
});

function normalizeFeatureFlagsRecord(raw: unknown): FeatureFlagsState {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    enablePosQuickCrossSell:
      typeof src.enablePosQuickCrossSell === 'boolean'
        ? src.enablePosQuickCrossSell
        : DEFAULT_FEATURE_FLAGS.enablePosQuickCrossSell,
    enableMarketPriceAdvisor:
      typeof src.enableMarketPriceAdvisor === 'boolean'
        ? src.enableMarketPriceAdvisor
        : DEFAULT_FEATURE_FLAGS.enableMarketPriceAdvisor,
    enableRepairSmartIntake:
      typeof src.enableRepairSmartIntake === 'boolean'
        ? src.enableRepairSmartIntake
        : DEFAULT_FEATURE_FLAGS.enableRepairSmartIntake,
    enableTelegramAutoCloudBackup:
      typeof src.enableTelegramAutoCloudBackup === 'boolean'
        ? src.enableTelegramAutoCloudBackup
        : DEFAULT_FEATURE_FLAGS.enableTelegramAutoCloudBackup,
    enableExtendedFlightRecorder:
      typeof src.enableExtendedFlightRecorder === 'boolean'
        ? src.enableExtendedFlightRecorder
        : DEFAULT_FEATURE_FLAGS.enableExtendedFlightRecorder,
    enableExperimentalTurboBatchScan:
      typeof src.enableExperimentalTurboBatchScan === 'boolean'
        ? src.enableExperimentalTurboBatchScan
        : DEFAULT_FEATURE_FLAGS.enableExperimentalTurboBatchScan,
    enableExperimentalCompactPosCards:
      typeof src.enableExperimentalCompactPosCards === 'boolean'
        ? src.enableExperimentalCompactPosCards
        : DEFAULT_FEATURE_FLAGS.enableExperimentalCompactPosCards,
    enableSavedViews:
      typeof src.enableSavedViews === 'boolean'
        ? src.enableSavedViews
        : DEFAULT_FEATURE_FLAGS.enableSavedViews,
    enableTableColumnDesigner:
      typeof src.enableTableColumnDesigner === 'boolean'
        ? src.enableTableColumnDesigner
        : DEFAULT_FEATURE_FLAGS.enableTableColumnDesigner,
    enableStaffAuditLog:
      typeof src.enableStaffAuditLog === 'boolean'
        ? src.enableStaffAuditLog
        : DEFAULT_FEATURE_FLAGS.enableStaffAuditLog,
  };
}

const featureFlagsSlot = createStorageSlot<FeatureFlagsState>({
  key: FEATURE_FLAGS_STORAGE_KEY,
  version: 1,
  schema: FeatureFlagsStateSchema,
  fallback: () => ({ ...DEFAULT_FEATURE_FLAGS }),
  migrate: (oldData) => normalizeFeatureFlagsRecord(oldData),
});

let cachedSnapshotJson = '';
let cachedSnapshotObj: FeatureFlagsState = { ...DEFAULT_FEATURE_FLAGS };

function readStableSnapshot(): FeatureFlagsState {
  const current = featureFlagsSlot.read();
  const nextJson = JSON.stringify(current);
  if (nextJson !== cachedSnapshotJson) {
    cachedSnapshotJson = nextJson;
    cachedSnapshotObj = current;
  }
  return cachedSnapshotObj;
}

const localListeners = new Set<() => void>();
let slotSubscriptionInstalled = false;

function ensureSlotSubscription(): void {
  if (slotSubscriptionInstalled) return;
  slotSubscriptionInstalled = true;
  featureFlagsSlot.subscribe(() => {
    for (const listener of localListeners) {
      listener();
    }
  });
}

function notifyFeatureFlagListeners(): void {
  for (const listener of localListeners) {
    listener();
  }
}

export function subscribeFeatureFlags(listener: () => void): () => void {
  ensureSlotSubscription();
  localListeners.add(listener);
  return () => {
    localListeners.delete(listener);
  };
}

export function getFeatureFlags(): FeatureFlagsState {
  return readStableSnapshot();
}

export function isFeatureEnabled(flagName: FeatureFlagName): boolean {
  const flags = readStableSnapshot();
  return Boolean(flags[flagName]);
}

export function setFeatureFlag(
  flagName: FeatureFlagName,
  enabled: boolean,
): FeatureFlagsState {
  const current = featureFlagsSlot.read();
  if (current[flagName] === enabled) {
    return readStableSnapshot();
  }
  const next: FeatureFlagsState = {
    ...current,
    [flagName]: Boolean(enabled),
  };
  featureFlagsSlot.write(next);
  const snap = readStableSnapshot();
  notifyFeatureFlagListeners();
  return snap;
}

export function toggleFeatureFlag(flagName: FeatureFlagName): FeatureFlagsState {
  const current = featureFlagsSlot.read();
  return setFeatureFlag(flagName, !current[flagName]);
}

export function resetAllFeatureFlags(): FeatureFlagsState {
  const defaults: FeatureFlagsState = { ...DEFAULT_FEATURE_FLAGS };
  featureFlagsSlot.write(defaults);
  const snap = readStableSnapshot();
  notifyFeatureFlagListeners();
  return snap;
}

export function getActiveFeatureFlagOverrides(): Partial<FeatureFlagsState> {
  const current = readStableSnapshot();
  const overrides: Partial<FeatureFlagsState> = {};
  for (const def of FEATURE_FLAG_DEFINITIONS) {
    if (current[def.name] !== def.defaultValue) {
      overrides[def.name] = current[def.name];
    }
  }
  return overrides;
}

/**
 * Реактивный хук чтения одного флага функции («рубильника») с межвкладочной синхронизацией.
 */
export function useFeatureFlag(flagName: FeatureFlagName): boolean {
  const snapshot = useSyncExternalStore(
    subscribeFeatureFlags,
    readStableSnapshot,
    () => DEFAULT_FEATURE_FLAGS,
  );
  return Boolean(snapshot[flagName]);
}

/**
 * Полный хук управления всеми Feature Flags для вкладки «Флаги и диагностика».
 */
export function useFeatureFlags() {
  const flags = useSyncExternalStore(
    subscribeFeatureFlags,
    readStableSnapshot,
    () => DEFAULT_FEATURE_FLAGS,
  );

  const setFlag = useCallback((name: FeatureFlagName, enabled: boolean) => {
    setFeatureFlag(name, enabled);
  }, []);

  const toggleFlag = useCallback((name: FeatureFlagName) => {
    toggleFeatureFlag(name);
  }, []);

  const resetFlags = useCallback(() => {
    resetAllFeatureFlags();
  }, []);

  const overriddenCount = useMemo(
    () =>
      FEATURE_FLAG_DEFINITIONS.filter((def) => flags[def.name] !== def.defaultValue).length,
    [flags],
  );

  return {
    flags,
    definitions: FEATURE_FLAG_DEFINITIONS,
    overriddenCount,
    hasOverrides: overriddenCount > 0,
    setFlag,
    toggleFlag,
    resetFlags,
  };
}
