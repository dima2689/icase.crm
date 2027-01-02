import type { AppSectionKey, StaffProfile } from '../../api/types';
import { checkPermissionForStaff, checkSectionAccessForStaff } from '../rbac/permissions';

const ALL_SECTIONS: readonly AppSectionKey[] = [
  'pos',
  'summary',
  'preorders',
  'stock',
  'repairs',
  'shifts',
  'clients',
  'price-monitor',
  'telegram-bot',
  'tradein-bot',
  'analytics',
  'printing',
  'settings',
];

export const SECTION_LABELS: Record<AppSectionKey, string> = {
  summary: 'Сводка дня',
  pos: 'Касса (POS)',
  preorders: 'Предзаказы',
  stock: 'Склад',
  repairs: 'Ремонты',
  shifts: 'Смены и касса',
  clients: 'Клиенты',
  'price-monitor': 'Мониторинг цен',
  'telegram-bot': 'Telegram-бот',
  'tradein-bot': 'Trade-in · бот',
  analytics: 'Аналитика',
  printing: 'Редактор шаблонов',
  settings: 'Настройки',
};

export interface ParsedUrlRoute {
  section: AppSectionKey;
  stockSubView: 'list' | 'inventory';
}

function isValidSection(raw: string): raw is AppSectionKey {
  return (ALL_SECTIONS as readonly string[]).includes(raw);
}

function normalizeSectionAlias(raw: string): string {
  if (raw === 'print') return 'printing';
  if (raw === 'dashboard') return 'summary';
  if (raw === 'market' || raw === 'prices') return 'price-monitor';
  if (raw === 'tg-bot' || raw === 'telegram-price-bot' || raw === 'publish') return 'telegram-bot';
  if (raw === 'tradein') return 'tradein-bot';
  return raw;
}


type RouteLocation = Pick<Location, 'pathname' | 'hash'>;

export function isDisplayLocation(location: RouteLocation): boolean {
  const hashSeg = location.hash.replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  if (hashSeg === 'customer-display') return true;
  const pathSeg = location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0]?.trim().toLowerCase();
  return pathSeg === 'customer-display';
}

export function parseRoute(location: RouteLocation): ParsedUrlRoute | null {

  const hashRaw = location.hash.replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  if (hashRaw) {
    const [rawSeg0, seg1] = hashRaw.split('/').filter(Boolean);
    const seg0 = rawSeg0 ? normalizeSectionAlias(rawSeg0) : '';
    if (seg0 && isValidSection(seg0)) {
      return {
        section: seg0,
        stockSubView: seg0 === 'stock' && seg1 === 'inventory' ? 'inventory' : 'list',
      };
    }
  }

  const pathParts = location.pathname
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (pathParts.length > 0) {
    const seg0 = normalizeSectionAlias(pathParts[0]);
    if (isValidSection(seg0)) {
      return {
        section: seg0,
        stockSubView:
          seg0 === 'stock' && pathParts[1] === 'inventory' ? 'inventory' : 'list',
      };
    }
  }

  return null;
}

export function resolveDefaultSectionForProfile(profile: StaffProfile): AppSectionKey {
  return ALL_SECTIONS.find(section => checkSectionAccessForStaff(profile, section)) ?? 'printing';
}

interface Decision {
  route: ParsedUrlRoute;
  denied: 'section' | 'inventory' | null;
}

// Use the same decision for direct links, button navigation and the first render after a role change.
export function resolveRoute(profile: StaffProfile, requested: ParsedUrlRoute | null): Decision {
  const fallback = (): ParsedUrlRoute => ({
    section: resolveDefaultSectionForProfile(profile), stockSubView: 'list',
  });
  if (!requested) return { route: fallback(), denied: null };
  if (!checkSectionAccessForStaff(profile, requested.section)) {
    return { route: fallback(), denied: 'section' };
  }
  if (requested.section === 'stock' && requested.stockSubView === 'inventory' &&
      !checkPermissionForStaff(profile, 'canManageStock')) {
    return { route: fallback(), denied: 'inventory' };
  }
  return {
    route: { section: requested.section, stockSubView: requested.section === 'stock' ? requested.stockSubView : 'list' },
    denied: null,
  };
}

export function routePath(route: ParsedUrlRoute): string {
  return route.section === 'stock' && route.stockSubView === 'inventory'
    ? '/stock/inventory' : '/' + route.section;
}
