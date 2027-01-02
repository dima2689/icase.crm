import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';

export const SAVED_VIEWS_STORAGE_KEY = 'crm_saved_views_v1';
export const SAVED_VIEWS_UPDATED_EVENT = 'crm-saved-views-updated';

export type SavedViewScope = 'stock' | 'repairs' | 'preorders';

export interface StockSavedViewFilters {
  search?: string;
  categoryFilter?: string;
  conditionFilter?: 'all' | 'new' | 'used';
  statusFilter?: string;
  ageFilter?: string;
  warehouseFilter?: string;
}

export interface RepairsSavedViewFilters {
  searchQuery?: string;
  statusTab?: string;
  pointFilter?: string;
}

export interface PreordersSavedViewFilters {
  searchQuery?: string;
  activeTab?: string;
}

export type SavedViewFiltersMap = {
  stock: StockSavedViewFilters;
  repairs: RepairsSavedViewFilters;
  preorders: PreordersSavedViewFilters;
};

export interface SavedViewRecord<S extends SavedViewScope = SavedViewScope> {
  id: string;
  scope: S;
  name: string;
  filters: SavedViewFiltersMap[S];
  isBuiltin?: boolean;
  createdAt: string;
}

export interface SavedViewsStateV1 {
  stock: Array<SavedViewRecord<'stock'>>;
  repairs: Array<SavedViewRecord<'repairs'>>;
  preorders: Array<SavedViewRecord<'preorders'>>;
}

export const BUILTIN_STOCK_VIEWS: ReadonlyArray<SavedViewRecord<'stock'>> = [
  {
    id: 'builtin_stock_in_stock',
    scope: 'stock',
    name: 'Все в наличии',
    filters: {
      search: '',
      categoryFilter: 'all',
      conditionFilter: 'all',
      statusFilter: 'in_stock',
      ageFilter: 'all',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_stock_used',
    scope: 'stock',
    name: 'Б/У техника',
    filters: {
      search: '',
      categoryFilter: 'all',
      conditionFilter: 'used',
      statusFilter: 'in_stock',
      ageFilter: 'all',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_stock_new',
    scope: 'stock',
    name: 'Новые устройства',
    filters: {
      search: '',
      categoryFilter: 'all',
      conditionFilter: 'new',
      statusFilter: 'in_stock',
      ageFilter: 'all',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_stock_stale',
    scope: 'stock',
    name: 'Залежалые 30+ дн.',
    filters: {
      search: '',
      categoryFilter: 'all',
      conditionFilter: 'all',
      statusFilter: 'in_stock',
      ageFilter: 'stale',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_stock_reserved',
    scope: 'stock',
    name: 'В резерве',
    filters: {
      search: '',
      categoryFilter: 'all',
      conditionFilter: 'all',
      statusFilter: 'reserved',
      ageFilter: 'all',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export const BUILTIN_REPAIRS_VIEWS: ReadonlyArray<SavedViewRecord<'repairs'>> = [
  {
    id: 'builtin_repairs_all',
    scope: 'repairs',
    name: 'Все активные и архив',
    filters: {
      searchQuery: '',
      statusTab: 'all',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_repairs_ready',
    scope: 'repairs',
    name: 'Готовы к выдаче',
    filters: {
      searchQuery: '',
      statusTab: 'ready',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_repairs_in_work',
    scope: 'repairs',
    name: 'В работе',
    filters: {
      searchQuery: '',
      statusTab: 'work',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_repairs_waiting',
    scope: 'repairs',
    name: 'Ожидают запчасть',
    filters: {
      searchQuery: '',
      statusTab: 'parts',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export const BUILTIN_PREORDERS_VIEWS: ReadonlyArray<SavedViewRecord<'preorders'>> = [
  {
    id: 'builtin_preorders_all',
    scope: 'preorders',
    name: 'Все предзаказы',
    filters: {
      searchQuery: '',
      activeTab: 'all',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_preorders_waiting',
    scope: 'preorders',
    name: 'В пути / Ожидают',
    filters: {
      searchQuery: '',
      activeTab: 'waiting',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_preorders_arrived',
    scope: 'preorders',
    name: 'Готовы к выдаче',
    filters: {
      searchQuery: '',
      activeTab: 'arrived',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin_preorders_done',
    scope: 'preorders',
    name: 'Выданные',
    filters: {
      searchQuery: '',
      activeTab: 'done',
    },
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const StockFiltersSchema = z.object({
  search: z.string().optional(),
  categoryFilter: z.string().optional(),
  conditionFilter: z.enum(['all', 'new', 'used']).optional(),
  statusFilter: z.string().optional(),
  ageFilter: z.string().optional(),
  warehouseFilter: z.string().optional(),
});

const RepairsFiltersSchema = z.object({
  searchQuery: z.string().optional(),
  statusTab: z.string().optional(),
  pointFilter: z.string().optional(),
});

const PreordersFiltersSchema = z.object({
  searchQuery: z.string().optional(),
  activeTab: z.string().optional(),
});

const StockViewRecordSchema = z.object({
  id: z.string().trim().min(1),
  scope: z.literal('stock'),
  name: z.string().trim().min(1).max(60),
  filters: StockFiltersSchema,
  isBuiltin: z.boolean().optional(),
  createdAt: z.string(),
});

const RepairsViewRecordSchema = z.object({
  id: z.string().trim().min(1),
  scope: z.literal('repairs'),
  name: z.string().trim().min(1).max(60),
  filters: RepairsFiltersSchema,
  isBuiltin: z.boolean().optional(),
  createdAt: z.string(),
});

const PreordersViewRecordSchema = z.object({
  id: z.string().trim().min(1),
  scope: z.literal('preorders'),
  name: z.string().trim().min(1).max(60),
  filters: PreordersFiltersSchema,
  isBuiltin: z.boolean().optional(),
  createdAt: z.string(),
});

const SavedViewsStateSchema: z.ZodType<SavedViewsStateV1, z.ZodTypeDef, unknown> = z.object({
  stock: z.array(StockViewRecordSchema).default([]),
  repairs: z.array(RepairsViewRecordSchema).default([]),
  preorders: z.array(PreordersViewRecordSchema).default([]),
});

export function normalizeSavedViewsState(raw: unknown): SavedViewsStateV1 {
  if (!raw || typeof raw !== 'object') {
    return { stock: [], repairs: [], preorders: [] };
  }
  const obj = raw as Record<string, unknown>;
  const stockParsed = z.array(StockViewRecordSchema).safeParse(obj.stock);
  const repairsParsed = z.array(RepairsViewRecordSchema).safeParse(obj.repairs);
  const preordersParsed = z.array(PreordersViewRecordSchema).safeParse(obj.preorders);
  return {
    stock: stockParsed.success ? stockParsed.data.filter((v) => !v.isBuiltin).slice(0, 30) : [],
    repairs: repairsParsed.success
      ? repairsParsed.data.filter((v) => !v.isBuiltin).slice(0, 30)
      : [],
    preorders: preordersParsed.success
      ? preordersParsed.data.filter((v) => !v.isBuiltin).slice(0, 30)
      : [],
  };
}

const savedViewsSlot = createStorageSlot<SavedViewsStateV1>({
  key: SAVED_VIEWS_STORAGE_KEY,
  version: 1,
  schema: SavedViewsStateSchema,
  fallback: () => ({ stock: [], repairs: [], preorders: [] }),
  migrate: (old) => normalizeSavedViewsState(old),
});

function notifySavedViewsUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(SAVED_VIEWS_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function loadCustomSavedViews(): SavedViewsStateV1 {
  return normalizeSavedViewsState(savedViewsSlot.read());
}

export function saveCustomSavedViews(next: SavedViewsStateV1): SavedViewsStateV1 {
  const normalized = normalizeSavedViewsState(next);
  savedViewsSlot.write(normalized);
  notifySavedViewsUpdated();
  return normalized;
}

export function listSavedViews<S extends SavedViewScope>(
  scope: S,
): Array<SavedViewRecord<S>> {
  const custom = loadCustomSavedViews();
  if (scope === 'stock') {
    return [
      ...(BUILTIN_STOCK_VIEWS as Array<SavedViewRecord<S>>),
      ...(custom.stock as Array<SavedViewRecord<S>>),
    ];
  }
  if (scope === 'preorders') {
    return [
      ...(BUILTIN_PREORDERS_VIEWS as Array<SavedViewRecord<S>>),
      ...(custom.preorders as Array<SavedViewRecord<S>>),
    ];
  }
  return [
    ...(BUILTIN_REPAIRS_VIEWS as Array<SavedViewRecord<S>>),
    ...(custom.repairs as Array<SavedViewRecord<S>>),
  ];
}

export function addCustomSavedView<S extends SavedViewScope>(
  scope: S,
  name: string,
  filters: SavedViewFiltersMap[S],
): SavedViewRecord<S> | null {
  const cleanName = String(name ?? '').trim().slice(0, 60);
  if (!cleanName) return null;

  const current = loadCustomSavedViews();
  const id = `view_${scope}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const createdAt = new Date().toISOString();

  if (scope === 'stock') {
    const rec: SavedViewRecord<'stock'> = {
      id,
      scope: 'stock',
      name: cleanName,
      filters: filters as StockSavedViewFilters,
      isBuiltin: false,
      createdAt,
    };
    const filtered = current.stock.filter(
      (v) => v.name.toLowerCase() !== cleanName.toLowerCase(),
    );
    saveCustomSavedViews({
      ...current,
      stock: [...filtered, rec].slice(-30),
    });
    return rec as SavedViewRecord<S>;
  }

  if (scope === 'preorders') {
    const rec: SavedViewRecord<'preorders'> = {
      id,
      scope: 'preorders',
      name: cleanName,
      filters: filters as PreordersSavedViewFilters,
      isBuiltin: false,
      createdAt,
    };
    const filtered = current.preorders.filter(
      (v) => v.name.toLowerCase() !== cleanName.toLowerCase(),
    );
    saveCustomSavedViews({
      ...current,
      preorders: [...filtered, rec].slice(-30),
    });
    return rec as SavedViewRecord<S>;
  }

  const rec: SavedViewRecord<'repairs'> = {
    id,
    scope: 'repairs',
    name: cleanName,
    filters: filters as RepairsSavedViewFilters,
    isBuiltin: false,
    createdAt,
  };
  const filtered = current.repairs.filter(
    (v) => v.name.toLowerCase() !== cleanName.toLowerCase(),
  );
  saveCustomSavedViews({
    ...current,
    repairs: [...filtered, rec].slice(-30),
  });
  return rec as SavedViewRecord<S>;
}

export function deleteCustomSavedView(scope: SavedViewScope, viewId: string): void {
  const current = loadCustomSavedViews();
  if (scope === 'stock') {
    saveCustomSavedViews({
      ...current,
      stock: current.stock.filter((v) => v.id !== viewId),
    });
  } else if (scope === 'preorders') {
    saveCustomSavedViews({
      ...current,
      preorders: current.preorders.filter((v) => v.id !== viewId),
    });
  } else {
    saveCustomSavedViews({
      ...current,
      repairs: current.repairs.filter((v) => v.id !== viewId),
    });
  }
}

export function isSavedViewMatchingFilters<S extends SavedViewScope>(
  view: SavedViewRecord<S>,
  currentFilters: SavedViewFiltersMap[S],
): boolean {
  const vf = view.filters as Record<string, unknown>;
  const cf = currentFilters as Record<string, unknown>;
  for (const [key, expected] of Object.entries(vf)) {
    if (expected === undefined) continue;
    const actual = cf[key] ?? '';
    if (String(actual).trim() !== String(expected).trim()) {
      return false;
    }
  }
  return true;
}

export function useSavedViews<S extends SavedViewScope>(scope: S) {
  const [customState, setCustomState] = useState<SavedViewsStateV1>(() => loadCustomSavedViews());

  const refresh = useCallback(() => {
    setCustomState(loadCustomSavedViews());
  }, []);

  useEffect(() => {
    const unsubSlot = savedViewsSlot.subscribe(() => refresh());
    window.addEventListener(SAVED_VIEWS_UPDATED_EVENT, refresh);
    return () => {
      unsubSlot();
      window.removeEventListener(SAVED_VIEWS_UPDATED_EVENT, refresh);
    };
  }, [refresh]);

  const views = useMemo<Array<SavedViewRecord<S>>>(() => {
    if (scope === 'stock') {
      return [
        ...(BUILTIN_STOCK_VIEWS as Array<SavedViewRecord<S>>),
        ...(customState.stock as Array<SavedViewRecord<S>>),
      ];
    }
    if (scope === 'preorders') {
      return [
        ...(BUILTIN_PREORDERS_VIEWS as Array<SavedViewRecord<S>>),
        ...(customState.preorders as Array<SavedViewRecord<S>>),
      ];
    }
    return [
      ...(BUILTIN_REPAIRS_VIEWS as Array<SavedViewRecord<S>>),
      ...(customState.repairs as Array<SavedViewRecord<S>>),
    ];
  }, [scope, customState]);

  const saveView = useCallback(
    (name: string, filters: SavedViewFiltersMap[S]) => addCustomSavedView(scope, name, filters),
    [scope],
  );

  const removeView = useCallback(
    (viewId: string) => deleteCustomSavedView(scope, viewId),
    [scope],
  );

  return {
    views,
    saveView,
    removeView,
    refresh,
  };
}
