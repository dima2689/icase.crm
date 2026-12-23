import { useCallback, useEffect, useState } from 'react';
import { generateUuid } from '../../utils/format';

export const SERVICES_CATALOG_STORAGE_KEY = 'crm_services_catalog_v1';
export const SERVICES_CATALOG_UPDATED_EVENT = 'crm-services-catalog-updated';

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
    id: 'svc-preset-hydrogel',
    name: 'Поклейка гидрогелевой плёнки',
    category: 'Плёнки и стёкла',
    price: 1000,
    costPrice: 150,
    isPinned: true,
    isActive: true,
    description: 'Вырез на плоттере и установка на экран или заднюю панель',
  },
  {
    id: 'svc-preset-polyurethane',
    name: 'Поклейка полиуретановой плёнки',
    category: 'Плёнки и стёкла',
    price: 1500,
    costPrice: 250,
    isPinned: true,
    isActive: true,
    description: 'Усиленная бронеплёнка с олеофобным покрытием',
  },
  {
    id: 'svc-preset-glass',
    name: 'Наклейка защитного стекла',
    category: 'Плёнки и стёкла',
    price: 900,
    costPrice: 120,
    isPinned: true,
    isActive: true,
    description: 'Профессиональная установка стекла без пыли',
  },
  {
    id: 'svc-preset-transfer-free',
    name: 'Перенос данных (в подарок — 0 ₽)',
    category: 'Настройка и ПО',
    price: 0,
    costPrice: 0,
    isPinned: true,
    isActive: true,
    description: 'Полный перенос фото, контактов и приложений при покупке смартфона',
  },
  {
    id: 'svc-preset-setup',
    name: 'Настройка нового устройства',
    category: 'Настройка и ПО',
    price: 1500,
    costPrice: 0,
    isPinned: true,
    isActive: true,
    description: 'Apple ID / Google-аккаунт, банковские приложения и резервная копия',
  },
  {
    id: 'svc-preset-unlock',
    name: 'Разблокировка / сброс',
    category: 'Настройка и ПО',
    price: 2000,
    costPrice: 0,
    isPinned: false,
    isActive: true,
    description: 'Восстановление прошивки через ПК / Mac и сброс пароля экрана',
  },
  {
    id: 'svc-preset-diagnostics',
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
      category: isValidCategory(rec.category) ? rec.category : 'Прочее',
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

export function saveServicesCatalog(items: ServiceItem[]): ServiceItem[] {
  const normalized = normalizeServicesCatalog(items);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SERVICES_CATALOG_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore quota errors
    }
    notifyServicesCatalogUpdated();
  }
  return normalized;
}

export function upsertServiceItem(
  input: Omit<ServiceItem, 'id'> & { id?: string },
): { item: ServiceItem; list: ServiceItem[] } {
  const current = loadServicesCatalog();
  const cleanId = input.id?.trim() || generateUuid();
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

  const idx = current.findIndex((s) => s.id === cleanId);
  const nextList =
    idx >= 0
      ? current.map((s, i) => (i === idx ? nextItem : s))
      : [nextItem, ...current];

  const saved = saveServicesCatalog(nextList);
  return { item: nextItem, list: saved };
}

export function deleteServiceItem(id: string): ServiceItem[] {
  const current = loadServicesCatalog();
  return saveServicesCatalog(current.filter((s) => s.id !== id));
}

export function useServicesCatalog() {
  const [services, setServices] = useState<ServiceItem[]>(() => loadServicesCatalog());

  const refresh = useCallback(() => {
    setServices(loadServicesCatalog());
  }, []);

  useEffect(() => {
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
  }, [refresh]);

  return {
    services,
    activeServices: services.filter((s) => s.isActive),
    pinnedServices: services.filter((s) => s.isActive && s.isPinned),
    refresh,
    upsertService: upsertServiceItem,
    deleteService: deleteServiceItem,
    saveAllServices: saveServicesCatalog,
  };
}
