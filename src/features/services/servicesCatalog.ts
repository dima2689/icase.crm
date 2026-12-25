import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../api/client';
import { generateUuid } from '../../utils/format';
import {
  getCachedCloudServicesMeta,
  hydrateSharedStoreConfigFromSupabase,
  pushCloudUiSetting,
  type CloudServicesMetaMap,
} from '../settings/cloudConfigSync';

export const SERVICES_CATALOG_STORAGE_KEY = 'crm_services_catalog_v1';
export const SERVICES_CATALOG_UPDATED_EVENT = 'crm-services-catalog-updated';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SERVICE_CATEGORIES = [
  'Плёнки и стёкла',
  'Настройка и ПО',
  'Ремонт и диагностика',
  'Прочее',
] as const;

export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

export interface ServiceItem {
  id: string;
  name: string;
  category: ServiceCategory;
  price: number;
  costPrice?: number;
  isPinned?: boolean;
  isActive: boolean;
  description?: string;
}

export const DEFAULT_SERVICES_PRESETS: readonly ServiceItem[] = [
  {
    id: '00000000-0000-4000-8000-000000000101',
    name: 'Поклейка гидрогелевой плёнки',
    category: 'Плёнки и стёкла',
    price: 1000,
    costPrice: 150,
    isPinned: true,
    isActive: true,
    description: 'Вырез на плоттере и установка на экран или заднюю панель',
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
    name: 'Поклейка полиуретановой плёнки',
    category: 'Плёнки и стёкла',
    price: 1500,
    costPrice: 250,
    isPinned: true,
    isActive: true,
    description: 'Усиленная бронеплёнка с олеофобным покрытием',
  },
  {
    id: '00000000-0000-4000-8000-000000000103',
    name: 'Наклейка защитного стекла',
    category: 'Плёнки и стёкла',
    price: 900,
    costPrice: 120,
    isPinned: true,
    isActive: true,
    description: 'Профессиональная установка стекла без пыли',
  },
  {
    id: '00000000-0000-4000-8000-000000000104',
    name: 'Перенос данных (в подарок — 0 ₽)',
    category: 'Настройка и ПО',
    price: 0,
    costPrice: 0,
    isPinned: true,
    isActive: true,
    description: 'Полный перенос фото, контактов и приложений при покупке смартфона',
  },
  {
    id: '00000000-0000-4000-8000-000000000105',
    name: 'Настройка нового устройства',
    category: 'Настройка и ПО',
    price: 1500,
    costPrice: 0,
    isPinned: true,
    isActive: true,
    description: 'Apple ID / Google-аккаунт, банковские приложения и резервная копия',
  },
  {
    id: '00000000-0000-4000-8000-000000000106',
    name: 'Разблокировка / сброс',
    category: 'Настройка и ПО',
    price: 2000,
    costPrice: 0,
    isPinned: false,
    isActive: true,
    description: 'Восстановление прошивки через ПК / Mac и сброс пароля экрана',
  },
  {
    id: '00000000-0000-4000-8000-000000000107',
    name: 'Диагностика устройства',
    category: 'Ремонт и диагностика',
    price: 0,
    costPrice: 0,
    isPinned: false,
    isActive: true,
    description: 'Проверка контроллера питания, АКБ, дисплея и модулей связи',
  },
];

function isValidCategory(val: unknown): val is ServiceCategory {
  return typeof val === 'string' && (SERVICE_CATEGORIES as readonly string[]).includes(val);
}

function mapDbGroupToServiceCategory(rawGrp: unknown): ServiceCategory {
  const clean = String(rawGrp ?? '').trim();
  if (isValidCategory(clean)) return clean;
  const lower = clean.toLowerCase();
  if (/пл[её]нк|стекл|брон/i.test(lower)) return 'Плёнки и стёкла';
  if (/настройк|перенос|по|прошив|разблок/i.test(lower)) return 'Настройка и ПО';
  if (/ремонт|диагност|замен|чистк|пайк/i.test(lower)) return 'Ремонт и диагностика';
  return 'Прочее';
}

export function normalizeServicesCatalog(raw: unknown): ServiceItem[] {
  if (!Array.isArray(raw)) return [];
  const result: ServiceItem[] = [];
  const seenIds = new Set<string>();

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const name = String(rec.name ?? '').trim();
    if (!name) continue;

    const rawId = String(rec.id ?? '').trim() || generateUuid();
    const id = seenIds.has(rawId) ? generateUuid() : rawId;
    seenIds.add(id);

    const priceNum = Number(rec.price ?? 0);
    const price = Number.isFinite(priceNum) && priceNum >= 0 ? Math.round(priceNum * 100) / 100 : 0;

    let costPrice: number | undefined;
    if (rec.costPrice !== undefined && rec.costPrice !== null && rec.costPrice !== '') {
      const cNum = Number(rec.costPrice);
      if (Number.isFinite(cNum) && cNum >= 0) {
        costPrice = Math.round(cNum * 100) / 100;
      }
    }

    result.push({
      id,
      name,
      category: isValidCategory(rec.category)
        ? rec.category
        : mapDbGroupToServiceCategory(rec.category),
      price,
      costPrice,
      isPinned: Boolean(rec.isPinned),
      isActive: rec.isActive === undefined ? true : Boolean(rec.isActive),
      description: rec.description ? String(rec.description).trim() : undefined,
    });
  }

  return result;
}

export function notifyServicesCatalogUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(SERVICES_CATALOG_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function loadServicesCatalog(): ServiceItem[] {
  if (typeof window === 'undefined') {
    return DEFAULT_SERVICES_PRESETS.map((item) => ({ ...item }));
  }

  try {
    const rawStr = window.localStorage.getItem(SERVICES_CATALOG_STORAGE_KEY);
    if (rawStr === null) {
      const seeded = DEFAULT_SERVICES_PRESETS.map((item) => ({ ...item }));
      window.localStorage.setItem(SERVICES_CATALOG_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }

    const parsed: unknown = JSON.parse(rawStr);
    const normalized = normalizeServicesCatalog(parsed);
    if (normalized.length === 0 && (!Array.isArray(parsed) || parsed.length > 0)) {
      const seeded = DEFAULT_SERVICES_PRESETS.map((item) => ({ ...item }));
      window.localStorage.setItem(SERVICES_CATALOG_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    return normalized;
  } catch {
    return DEFAULT_SERVICES_PRESETS.map((item) => ({ ...item }));
  }
}

export function saveServicesCatalog(items: ServiceItem[], skipCloudPush = false): ServiceItem[] {
  const normalized = normalizeServicesCatalog(items);
  if (typeof window !== 'undefined') {
    const nextJson = JSON.stringify(normalized);
    let changed = true;
    try {
      const prevJson = window.localStorage.getItem(SERVICES_CATALOG_STORAGE_KEY);
      changed = prevJson !== nextJson;
      if (changed) {
        window.localStorage.setItem(SERVICES_CATALOG_STORAGE_KEY, nextJson);
      }
    } catch {
      // ignore quota errors
    }
    if (!skipCloudPush) {
      const metaPatch: CloudServicesMetaMap = {};
      for (const svc of normalized) {
        metaPatch[svc.id] = {
          costPrice: svc.costPrice,
          isPinned: svc.isPinned,
          description: svc.description,
        };
      }
      pushCloudUiSetting('services_meta', metaPatch);
    }
    if (changed) {
      notifyServicesCatalogUpdated();
    }
  }
  return normalized;
}

/**
 * Загружает единый справочник услуг из таблицы `public.services` в Supabase
 * и объединяет с метаданными (`costPrice`, `isPinned`, `description`) из `settings.fin_config`.
 */
export async function syncServicesCatalogFromSupabase(): Promise<ServiceItem[]> {
  try {
    const [svcRes, cloudMeta] = await Promise.all([
      supabase
        .from('services')
        .select('id,name,grp,price,is_active')
        .order('name', { ascending: true }),
      hydrateSharedStoreConfigFromSupabase(),
    ]);

    if (svcRes.error || !Array.isArray(svcRes.data)) {
      return loadServicesCatalog();
    }

    const dbRows = svcRes.data as Array<Record<string, unknown>>;
    if (dbRows.length === 0) {
      return loadServicesCatalog();
    }

    const localById = new Map<string, ServiceItem>();
    const localByName = new Map<string, ServiceItem>();
    for (const loc of loadServicesCatalog()) {
      localById.set(loc.id, loc);
      localByName.set(loc.name.trim().toLowerCase(), loc);
    }
    for (const preset of DEFAULT_SERVICES_PRESETS) {
      if (!localByName.has(preset.name.trim().toLowerCase())) {
        localByName.set(preset.name.trim().toLowerCase(), preset);
      }
    }

    const metaMap: CloudServicesMetaMap = {
      ...getCachedCloudServicesMeta(),
      ...cloudMeta,
    };

    const mergedFromDb: ServiceItem[] = dbRows.map((row) => {
      const id = String(row.id ?? '').trim();
      const name = String(row.name ?? '').trim();
      const meta = metaMap[id] ?? localById.get(id) ?? localByName.get(name.toLowerCase());
      return {
        id,
        name,
        category: mapDbGroupToServiceCategory(row.grp ?? meta?.category),
        price: Math.max(0, Math.round((Number(row.price) || 0) * 100) / 100),
        costPrice: meta?.costPrice,
        isPinned: Boolean(meta?.isPinned),
        isActive: row.is_active !== false,
        description: meta?.description,
      };
    });

    return saveServicesCatalog(mergedFromDb, true);
  } catch {
    return loadServicesCatalog();
  }
}

export function upsertServiceItem(
  input: Omit<ServiceItem, 'id'> & { id?: string },
): { item: ServiceItem; list: ServiceItem[] } {
  const current = loadServicesCatalog();
  const rawInputId = input.id?.trim() || '';
  const cleanId = UUID_REGEX.test(rawInputId) ? rawInputId : generateUuid();

  const nextItem: ServiceItem = {
    id: cleanId,
    name: input.name.trim(),
    category: isValidCategory(input.category) ? input.category : 'Прочее',
    price: Math.max(0, Math.round((Number(input.price) || 0) * 100) / 100),
    costPrice:
      input.costPrice != null && Number.isFinite(input.costPrice) && input.costPrice >= 0
        ? Math.round(Number(input.costPrice) * 100) / 100
        : undefined,
    isPinned: Boolean(input.isPinned),
    isActive: Boolean(input.isActive),
    description: input.description?.trim() || undefined,
  };

  const idx = current.findIndex(
    (s) => s.id === cleanId || (rawInputId && s.id === rawInputId),
  );
  const nextList =
    idx >= 0
      ? current.map((s, i) => (i === idx ? nextItem : s))
      : [nextItem, ...current];

  const saved = saveServicesCatalog(nextList);

  void supabase
    .from('services')
    .upsert(
      {
        id: nextItem.id,
        name: nextItem.name,
        grp: nextItem.category,
        price: nextItem.price,
        is_active: nextItem.isActive,
      },
      { onConflict: 'id' },
    )
    .then(
      () => undefined,
      () => undefined,
    );

  return { item: nextItem, list: saved };
}

export function deleteServiceItem(id: string): ServiceItem[] {
  const current = loadServicesCatalog();
  const saved = saveServicesCatalog(current.filter((s) => s.id !== id));

  if (UUID_REGEX.test(id)) {
    void (async () => {
      try {
        const delRes = await supabase.from('services').delete().eq('id', id);
        if (delRes.error) {
          await supabase.from('services').update({ is_active: false }).eq('id', id);
        }
      } catch {
        // ignore offline errors
      }
    })();
  }

  return saved;
}

let lastCloudSyncAt = 0;

export function useServicesCatalog() {
  const [services, setServices] = useState<ServiceItem[]>(() => {
    const hasLocal =
      typeof window !== 'undefined' &&
      window.localStorage.getItem(SERVICES_CATALOG_STORAGE_KEY) !== null;
    if (!hasLocal) {
      lastCloudSyncAt = 0;
    }
    return loadServicesCatalog();
  });

  const applyIfChanged = useCallback((nextList: ServiceItem[]) => {
    setServices((prev) =>
      JSON.stringify(prev) === JSON.stringify(nextList) ? prev : nextList,
    );
  }, []);

  const refresh = useCallback(() => {
    applyIfChanged(loadServicesCatalog());
  }, [applyIfChanged]);

  const syncFromCloud = useCallback(async () => {
    lastCloudSyncAt = Date.now();
    const synced = await syncServicesCatalogFromSupabase();
    applyIfChanged(synced);
  }, [applyIfChanged]);

  useEffect(() => {
    if (Date.now() - lastCloudSyncAt > 1500) {
      void syncFromCloud();
    }
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === SERVICES_CATALOG_STORAGE_KEY) {
        refresh();
      }
    };
    window.addEventListener(SERVICES_CATALOG_UPDATED_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SERVICES_CATALOG_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, [refresh, syncFromCloud]);

  const activeServices = useMemo(() => services.filter((s) => s.isActive), [services]);
  const pinnedServices = useMemo(
    () => services.filter((s) => s.isActive && s.isPinned),
    [services],
  );

  return {
    services,
    activeServices,
    pinnedServices,
    refresh,
    syncFromCloud,
    upsertService: upsertServiceItem,
    deleteService: deleteServiceItem,
    saveAllServices: saveServicesCatalog,
  };
}
