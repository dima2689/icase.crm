import { pushCloudUiSetting } from '../services/cloudConfigSync';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { mapPointRow, type RawPointRow } from '../api/auth';
import { mapBackendError, supabase } from '../api/client';
import type { StorePoint, WarehouseRecord, WarehouseZone } from '../api/types';
import { withOfflineQueryFallback } from '../utils/offlineCache';

export const LOCATIONS_CONFIG_STORAGE_KEY = 'crm_locations_config_v1';
export const LOCATIONS_CONFIG_UPDATED_EVENT = 'crm-locations-config-updated';

export interface LocationOverrideFields {
  displayName?: string;
  address?: string;
  phone?: string;
}

export interface LocationsConfigV1 {
  /** Список ID скрытых / тестовых точек и складов */
  archivedIds: string[];
  /** Основная торговая точка по умолчанию */
  defaultLocationId: string | null;
  /** Локальные реквизиты точки (подставляются в ценники pdfme, чеки и шаблоны Telegram) */
  overrides: Record<string, LocationOverrideFields>;
}

export interface VisibleLocationPoint extends StorePoint {
  isDefault: boolean;
  rawName: string;
  rawAddress: string;
  rawPhone: string;
  hasOverride: boolean;
}

export interface ManagedLocationPoint extends VisibleLocationPoint {
  isArchived: boolean;
  isBackendInactive: boolean;
  isLocallyArchived: boolean;
  override: LocationOverrideFields;
}

const DEFAULT_LOCATIONS_CONFIG: LocationsConfigV1 = {
  archivedIds: [],
  defaultLocationId: null,
  overrides: {},
};

function sanitizeOverride(raw: unknown): LocationOverrideFields | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const displayName =
    typeof obj.displayName === 'string' && obj.displayName.trim()
      ? obj.displayName.trim()
      : undefined;
  const address =
    typeof obj.address === 'string' && obj.address.trim() ? obj.address.trim() : undefined;
  const phone =
    typeof obj.phone === 'string' && obj.phone.trim() ? obj.phone.trim() : undefined;

  if (!displayName && !address && !phone) return null;
  return {
    ...(displayName ? { displayName } : {}),
    ...(address ? { address } : {}),
    ...(phone ? { phone } : {}),
  };
}

export function normalizeLocationsConfig(raw: unknown): LocationsConfigV1 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      archivedIds: [],
      defaultLocationId: null,
      overrides: {},
    };
  }

  const obj = raw as Record<string, unknown>;
  const archivedIds = Array.isArray(obj.archivedIds)
    ? Array.from(
        new Set(
          obj.archivedIds
            .map((id) => String(id ?? '').trim())
            .filter(Boolean),
        ),
      )
    : [];

  const defaultLocationId =
    typeof obj.defaultLocationId === 'string' && obj.defaultLocationId.trim()
      ? obj.defaultLocationId.trim()
      : null;

  const overrides: Record<string, LocationOverrideFields> = {};
  if (obj.overrides && typeof obj.overrides === 'object' && !Array.isArray(obj.overrides)) {
    for (const [key, val] of Object.entries(obj.overrides as Record<string, unknown>)) {
      const cleanId = key.trim();
      if (!cleanId) continue;
      const cleanOv = sanitizeOverride(val);
      if (cleanOv) {
        overrides[cleanId] = cleanOv;
      }
    }
  }

  return {
    archivedIds,
    defaultLocationId,
    overrides,
  };
}

export function loadLocationsConfig(): LocationsConfigV1 {
  if (typeof window === 'undefined') return { ...DEFAULT_LOCATIONS_CONFIG, overrides: {} };
  try {
    const raw = window.localStorage.getItem(LOCATIONS_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOCATIONS_CONFIG, overrides: {} };
    return normalizeLocationsConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_LOCATIONS_CONFIG, overrides: {} };
  }
}

export function notifyLocationsConfigUpdated(config?: LocationsConfigV1): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent<LocationsConfigV1>(LOCATIONS_CONFIG_UPDATED_EVENT, {
        detail: config ?? loadLocationsConfig(),
      }),
    );
  } catch {
    // ignore event dispatch errors
  }
}

export function saveLocationsConfig(next: LocationsConfigV1): LocationsConfigV1 {
  const normalized = normalizeLocationsConfig(next);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        LOCATIONS_CONFIG_STORAGE_KEY,
        JSON.stringify(normalized),
      );
    } catch {
      // ignore storage quota errors
    }
    notifyLocationsConfigUpdated(normalized);
    pushCloudUiSetting('locations_config', normalized);
  }
  return normalized;
}

export function getLocationOverrideById(
  locationId: string | null | undefined,
): LocationOverrideFields | null {
  const clean = String(locationId ?? '').trim();
  if (!clean) return null;
  const cfg = loadLocationsConfig();
  return cfg.overrides[clean] ?? null;
}

export function setDefaultLocationInConfig(locationId: string | null): LocationsConfigV1 {
  const cur = loadLocationsConfig();
  const cleanId = locationId?.trim() || null;
  const nextArchived = cleanId
    ? cur.archivedIds.filter((id) => id !== cleanId)
    : cur.archivedIds;
  return saveLocationsConfig({
    ...cur,
    archivedIds: nextArchived,
    defaultLocationId: cleanId,
  });
}

export function setLocationArchivedInConfig(
  targetId: string,
  archived: boolean,
): LocationsConfigV1 {
  const cleanId = targetId.trim();
  const cur = loadLocationsConfig();
  if (!cleanId) return cur;

  const set = new Set(cur.archivedIds);
  if (archived) {
    set.add(cleanId);
  } else {
    set.delete(cleanId);
  }

  const nextDefault =
    archived && cur.defaultLocationId === cleanId ? null : cur.defaultLocationId;

  return saveLocationsConfig({
    ...cur,
    archivedIds: Array.from(set),
    defaultLocationId: nextDefault,
  });
}

export function setLocationOverrideInConfig(
  locationId: string,
  override: LocationOverrideFields | null,
): LocationsConfigV1 {
  const cleanId = locationId.trim();
  const cur = loadLocationsConfig();
  if (!cleanId) return cur;

  const nextOverrides = { ...cur.overrides };
  const cleanOv = sanitizeOverride(override);
  if (cleanOv) {
    nextOverrides[cleanId] = cleanOv;
  } else {
    delete nextOverrides[cleanId];
  }

  return saveLocationsConfig({
    ...cur,
    overrides: nextOverrides,
  });
}

export async function fetchAllStoreLocations(): Promise<StorePoint[]> {
  const { data, error } = await supabase
    .from('points')
    .select('id,name,address,phone,cash_wh,service_wh,single_shop,sort,is_active')
    .order('sort', { ascending: true })
    .order('id', { ascending: true });

  if (error) throw mapBackendError(error, 'points');
  return ((data as RawPointRow[]) ?? []).map(mapPointRow);
}

/**
 * Реактивный хук подписки на `crm_locations_config_v1` (включая импорт из JSON-бэкапа и другие вкладки).
 */
export function useLocationsConfig(): {
  config: LocationsConfigV1;
  updateConfig: (updater: (prev: LocationsConfigV1) => LocationsConfigV1) => LocationsConfigV1;
} {
  const [config, setConfig] = useState<LocationsConfigV1>(() => loadLocationsConfig());

  useEffect(() => {
    const sync = () => setConfig(loadLocationsConfig());
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === LOCATIONS_CONFIG_STORAGE_KEY) {
        sync();
      }
    };
    window.addEventListener(LOCATIONS_CONFIG_UPDATED_EVENT, sync);
    window.addEventListener('crm-config-backup-applied', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LOCATIONS_CONFIG_UPDATED_EVENT, sync);
      window.removeEventListener('crm-config-backup-applied', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateConfig = useCallback(
    (updater: (prev: LocationsConfigV1) => LocationsConfigV1): LocationsConfigV1 => {
      const next = saveLocationsConfig(updater(loadLocationsConfig()));
      setConfig(next);
      return next;
    },
    [],
  );

  return { config, updateConfig };
}

function mergeInitialAndFetchedPoints(
  fetched: StorePoint[] | undefined,
  initial?: StorePoint[],
): StorePoint[] {
  if (fetched && fetched.length > 0) {
    return fetched;
  }
  return initial && initial.length > 0 ? initial : [];
}

/**
 * Возвращает ВСЕ торговые точки из БД (и активные, и неактивные/архивные)
 * с наложенными `overrides`, статусом архива и признаком `isDefault`.
 * Используется на экране Настроек («Точки и склады»).
 */
export function useAllLocations(initialStores?: StorePoint[], enabled = true) {
  const queryClient = useQueryClient();
  const { config, updateConfig } = useLocationsConfig();

  const allQueryKey = ['stores', 'all'] as const;
  const query = useQuery({
    queryKey: allQueryKey,
    enabled,
    queryFn: () =>
      withOfflineQueryFallback(queryClient, allQueryKey, async () => {
        try {
          return await fetchAllStoreLocations();
        } catch (err) {
          // Если активный кэш ['stores'] уже гидратирован из IndexedDB — отдаём его в офлайне
          const fallbackActive = queryClient.getQueryData<StorePoint[]>(['stores']);
          if (fallbackActive && fallbackActive.length > 0) {
            return fallbackActive;
          }
          throw err;
        }
      }),
    initialData: initialStores && initialStores.length > 0 ? initialStores : undefined,
    staleTime: 30_000,
    networkMode: 'offlineFirst',
  });

  const rawPoints = useMemo(
    () => mergeInitialAndFetchedPoints(query.data, initialStores),
    [query.data, initialStores],
  );

  const archivedIdsSet = useMemo(() => new Set(config.archivedIds), [config.archivedIds]);

  const effectiveDefaultId = useMemo(() => {
    const nonArchived = rawPoints.filter((pt) => pt.isActive && !archivedIdsSet.has(pt.id));
    if (
      config.defaultLocationId &&
      nonArchived.some((pt) => pt.id === config.defaultLocationId)
    ) {
      return config.defaultLocationId;
    }
    return nonArchived[0]?.id ?? rawPoints[0]?.id ?? null;
  }, [rawPoints, archivedIdsSet, config.defaultLocationId]);

  const locations = useMemo<ManagedLocationPoint[]>(() => {
    return rawPoints.map((pt) => {
      const ov = config.overrides[pt.id] ?? {};
      const isBackendInactive = !pt.isActive;
      const isLocallyArchived = archivedIdsSet.has(pt.id);
      const isArchived = isBackendInactive || isLocallyArchived;
      const hasOverride = Boolean(ov.displayName || ov.address || ov.phone);

      return {
        ...pt,
        name: ov.displayName?.trim() || pt.name,
        address: ov.address?.trim() || pt.address,
        phone: ov.phone?.trim() || pt.phone,
        rawName: pt.name,
        rawAddress: pt.address,
        rawPhone: pt.phone,
        hasOverride,
        override: ov,
        isArchived,
        isBackendInactive,
        isLocallyArchived,
        isDefault: !isArchived && pt.id === effectiveDefaultId,
      };
    });
  }, [rawPoints, config.overrides, archivedIdsSet, effectiveDefaultId]);

  return {
    locations,
    rawPoints,
    config,
    archivedIdsSet,
    effectiveDefaultId,
    updateConfig,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

/**
 * Возвращает ТОЛЬКО активные (неархивные) точки с применёнными `overrides` и пометкой `isDefault`.
 * Защищает CRM от пустого списка: если в localStorage по ошибке скрыли вообще все точки,
 * автоматически оставляет доступной первую активную точку БД.
 */
export function useVisibleLocations(initialStores?: StorePoint[], enabled = true) {
  const all = useAllLocations(initialStores, enabled);

  const visibleLocations = useMemo<VisibleLocationPoint[]>(() => {
    const active = all.locations.filter((loc) => !loc.isArchived);
    let list: ManagedLocationPoint[] = active;

    // Защита от блокировки интерфейса, если все активные точки БД попали в archivedIds
    if (list.length === 0 && all.locations.length > 0) {
      const fallback =
        all.locations.find((l) => !l.isBackendInactive) ?? all.locations[0];
      list = [{ ...fallback, isArchived: false, isDefault: true }];
    }

    const sorted = [...list].sort((a, b) => {
      if (a.isDefault && !b.isDefault) return -1;
      if (!a.isDefault && b.isDefault) return 1;
      return a.sort - b.sort || a.name.localeCompare(b.name, 'ru');
    });

    return sorted.map((loc) => ({
      id: loc.id,
      name: loc.name,
      address: loc.address,
      phone: loc.phone,
      cashWh: loc.cashWh,
      serviceWh: loc.serviceWh,
      singleShop: loc.singleShop,
      sort: loc.sort,
      isActive: true,
      isDefault: loc.isDefault,
      rawName: loc.rawName,
      rawAddress: loc.rawAddress,
      rawPhone: loc.rawPhone,
      hasOverride: loc.hasOverride,
    }));
  }, [all.locations]);

  // Множество всех скрытых ID (и из localStorage, и с is_active = false в БД + их привязанных складов)
  const effectiveArchivedIdsSet = useMemo(() => {
    const visibleIds = new Set(visibleLocations.map((v) => v.id));
    const hidden = new Set<string>(all.config.archivedIds);
    for (const loc of all.locations) {
      if (!visibleIds.has(loc.id)) {
        hidden.add(loc.id);
        if (loc.cashWh) hidden.add(loc.cashWh);
        if (loc.serviceWh) hidden.add(loc.serviceWh);
      } else {
        // Если точка принудительно оставлена как единственная fallback-точка — не блокируем её
        hidden.delete(loc.id);
      }
    }
    return hidden;
  }, [all.config.archivedIds, all.locations, visibleLocations]);

  const defaultLocation = useMemo(
    () => visibleLocations.find((l) => l.isDefault) ?? visibleLocations[0] ?? null,
    [visibleLocations],
  );

  const allPointIdsSet = useMemo(
    () => new Set(all.locations.map((l) => l.id)),
    [all.locations],
  );

  return {
    locations: visibleLocations,
    defaultLocation,
    archivedIdsSet: effectiveArchivedIdsSet,
    allPointIdsSet,
    config: all.config,
    isLoading: all.isLoading,
    isFetching: all.isFetching,
    refetch: all.refetch,
  };
}

/**
 * Фильтрует список складов по активным видимым точкам и списку архивных ID,
 * подставляя переопределённое имя точки (`displayName`).
 */
export function classifyWarehouseZone(
  wh: Pick<WarehouseRecord, 'id' | 'name' | 'kind' | 'zone'>,
  context?: {
    siteReserveWhId?: string | null;
    cashWhIds?: ReadonlySet<string>;
    serviceWhIds?: ReadonlySet<string>;
  },
): WarehouseZone {
  if (wh.zone === 'retail' || wh.zone === 'service' || wh.zone === 'reserve') {
    return wh.zone;
  }
  const id = String(wh.id ?? '');
  const kind = String(wh.kind ?? '').trim();
  const name = String(wh.name ?? '').trim();

  if (
    (context?.siteReserveWhId && id === context.siteReserveWhId) ||
    kind === 'Резерв' ||
    /резерв.*сайт|^резерв$/i.test(name)
  ) {
    return 'reserve';
  }
  if (
    context?.serviceWhIds?.has(id) ||
    kind === 'Сервис' ||
    /сервис|запчаст|ремонт/i.test(name)
  ) {
    return 'service';
  }
  if (context?.cashWhIds?.has(id)) {
    return 'retail';
  }
  return 'retail';
}

export function formatOperationalWarehouseLabel(wh: WarehouseRecord): string {
  const zone = classifyWarehouseZone(wh);
  const base =
    wh.pointName && wh.pointName !== wh.name
      ? `${wh.pointName} — ${wh.name}`
      : wh.name;
  if (zone === 'service') {
    return /сервис|запчаст/i.test(base) ? base : `${base} (Запчасти сервиса)`;
  }
  if (zone === 'reserve') {
    return /резерв/i.test(base) ? base : `${base} (Резерв сайта)`;
  }
  return base;
}

export function filterVisibleWarehouses(
  warehouses: WarehouseRecord[],
  visibleLocations: ReadonlyArray<Pick<StorePoint, 'id' | 'name'>>,
  archivedIdsSet: ReadonlySet<string>,
  allKnownPointIds?: ReadonlySet<string>,
  options?: { excludeReserve?: boolean; sortRetailFirst?: boolean },
): WarehouseRecord[] {
  const visibleNameById = new Map<string, string>(
    visibleLocations.map((pt) => [pt.id, pt.name]),
  );

  const result = warehouses
    .map((wh) => {
      const zone = classifyWarehouseZone(wh);
      const nextPointName =
        wh.pointId && visibleNameById.has(wh.pointId)
          ? visibleNameById.get(wh.pointId) || wh.pointName
          : wh.pointName;
      return {
        ...wh,
        zone,
        pointName: nextPointName,
      };
    })
    .filter((wh) => {
      if (!wh.isActive) return false;
      if (options?.excludeReserve && wh.zone === 'reserve') return false;
      if (archivedIdsSet.has(wh.id)) return false;
      if (wh.pointId) {
        if (archivedIdsSet.has(wh.pointId)) return false;
        if (
          allKnownPointIds &&
          allKnownPointIds.size > 0 &&
          allKnownPointIds.has(wh.pointId) &&
          !visibleNameById.has(wh.pointId)
        ) {
          return false;
        }
      }
      return true;
    });

  if (options?.sortRetailFirst) {
    const rank: Record<WarehouseZone, number> = { retail: 0, service: 1, reserve: 2 };
    result.sort((a, b) => rank[a.zone ?? 'retail'] - rank[b.zone ?? 'retail']);
  }

  return result;
}

/**
 * Возвращает только операционные склады для ручных складских документов
 * (исключает системный «Резерв сайта», запрещённый триггером guard_shop_receipt,
 * и ставит розничные витрины cash_wh выше склада запчастей сервиса service_wh).
 */
export function filterOperationalWarehouses(
  warehouses: WarehouseRecord[],
  visibleLocations: ReadonlyArray<Pick<StorePoint, 'id' | 'name'>>,
  archivedIdsSet: ReadonlySet<string>,
  allKnownPointIds?: ReadonlySet<string>,
): WarehouseRecord[] {
  return filterVisibleWarehouses(warehouses, visibleLocations, archivedIdsSet, allKnownPointIds, {
    excludeReserve: true,
    sortRetailFirst: true,
  });
}
