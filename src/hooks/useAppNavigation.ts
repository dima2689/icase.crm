import { useCallback, useEffect, useState } from 'react';
import { notifications } from '@mantine/notifications';
import type { StaffProfile, AppSectionKey } from '../api/types';
import { isDisplayLocation, parseRoute, resolveRoute, routePath, SECTION_LABELS,
  type ParsedUrlRoute } from '../core/navigation/routes';
import { useLastRouteRestoration } from './useLastRouteRestoration';
import { useScrollRestoration } from './useScrollRestoration';
import {
  ENTITY_QUERY_PARAM_KEYS,
  pushSpaHistoryUrl,
  readMergedSearchString,
  replaceSpaHistoryUrl,
} from './useUrlEntityId';

export function isCustomerDisplayRoute(): boolean {
  return typeof window !== 'undefined' && isDisplayLocation(window.location);
}

export function readRouteFromUrl(): ParsedUrlRoute | null {
  return typeof window === 'undefined' ? null : parseRoute(window.location);
}

interface SyncUrlRouteOptions {
  push?: boolean;
  entityParam?: { key: string; value: string } | null;
}

export function syncUrlWithRoute(
  section: AppSectionKey,
  stockSubView: 'list' | 'inventory' = 'list',
  options?: SyncUrlRouteOptions,
): void {
  if (typeof window === 'undefined') return;
  try {
    const currentParsed = readRouteFromUrl();
    const isRouteChanged =
      !currentParsed ||
      currentParsed.section !== section ||
      currentParsed.stockSubView !== stockSubView;

    const cleanPath =
      window.location.pathname && window.location.pathname !== '/'
        ? '/'
        : window.location.pathname || '/';
    const hashTarget = routePath({ section, stockSubView }).slice(1);

    const params = new URLSearchParams(readMergedSearchString());
    if (options?.push && isRouteChanged) {
      // При переходе в новый раздел очищаем entity-параметры открытой шторки предыдущего раздела
      // (в предыдущей записи истории браузера они остаются нетронутыми для кнопки «Назад»!).
      for (const entityKey of ENTITY_QUERY_PARAM_KEYS) {
        params.delete(entityKey);
      }
    }
    if (options?.entityParam) {
      params.set(options.entityParam.key, options.entityParam.value);
    }

    const searchPart = params.toString();
    const targetUrl = `${cleanPath}${searchPart ? `?${searchPart}` : ''}#${hashTarget}`;
    const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;

    if (currentFull !== targetUrl) {
      if (options?.push && isRouteChanged) {
        pushSpaHistoryUrl(targetUrl);
      } else {
        replaceSpaHistoryUrl(targetUrl);
      }
    }
  } catch {
    // ignore history API errors in restricted environments
  }
}

export function useAppRoute() {
  const [route, setRoute] = useState<ParsedUrlRoute>(() =>
    readRouteFromUrl() ?? { section: 'pos', stockSubView: 'list' });
  const currentRouteKey = routePath(route);
  useScrollRestoration(currentRouteKey);
  useLastRouteRestoration(currentRouteKey);

  const applyGuardedRoute = useCallback((
    profile: StaffProfile, requested: ParsedUrlRoute | null, notifyOnDeny: boolean,
    routeOptions?: SyncUrlRouteOptions,
  ) => {
    const { route: next, denied } = resolveRoute(profile, requested);
    setRoute(previous => previous.section === next.section && previous.stockSubView === next.stockSubView
      ? previous : next);
    syncUrlWithRoute(next.section, next.stockSubView, requested && !denied ? routeOptions : { push: false });
    if (denied && notifyOnDeny && requested) {
      notifications.show({
        color: 'orange', title: 'Доступ ограничен',
        message: denied === 'inventory'
          ? 'Инвентаризация склада доступна только владельцу, управляющему и кладовщику'
          : `У вашей роли нет прав для открытия раздела «${SECTION_LABELS[requested.section]}»`,
      });
    }
  }, []);
  return { route, applyGuardedRoute };
}

export type ApplyGuardedRoute = ReturnType<typeof useAppRoute>['applyGuardedRoute'];

export function useSectionAccess(
  staff: StaffProfile | null, bootstrapping: boolean, requestedRoute: ParsedUrlRoute,
  applyGuardedRoute: ApplyGuardedRoute,
) {
  // Защита от прямого перехода по URL (#summary, /summary, #analytics, /analytics, #settings и др.)
  // + перехват внешних ссылок /telegram-price-bot/nav.js внутри SPA без ухода из оболочки CRM
  useEffect(() => {
    if (!staff) return;
    const handleLocationChange = () => {
      const requested = readRouteFromUrl();
      if (requested) {
        applyGuardedRoute(staff, requested, true);
      }
    };
    const handleLegacyBotMenuClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target.closest('a') : null;
      if (!target) return;
      if (target.id === 'icase-bot-menu') {
        event.preventDefault();
        applyGuardedRoute(staff, { section: 'telegram-bot', stockSubView: 'list' }, true, { push: true });
      } else if (target.id === 'icase-tradein-menu') {
        event.preventDefault();
        applyGuardedRoute(staff, { section: 'tradein-bot', stockSubView: 'list' }, true, { push: true });
      }
    };
    window.addEventListener('hashchange', handleLocationChange);
    window.addEventListener('popstate', handleLocationChange);
    document.addEventListener('click', handleLegacyBotMenuClick, true);
    return () => {
      window.removeEventListener('hashchange', handleLocationChange);
      window.removeEventListener('popstate', handleLocationChange);
      document.removeEventListener('click', handleLegacyBotMenuClick, true);
    };
  }, [staff, applyGuardedRoute]);

  const decision = staff ? resolveRoute(staff, requestedRoute) : null;
  const denied = decision?.denied;
  useEffect(() => {
    if (staff && !bootstrapping && denied) applyGuardedRoute(staff, null, false);
  }, [staff, bootstrapping, denied, applyGuardedRoute]);

  const handleSelectSection = (
    nextSection: AppSectionKey,
    entityParam?: { key: string; value: string } | null,
  ) => {
    if (!staff) return;
    applyGuardedRoute(staff, { section: nextSection, stockSubView: 'list' }, true, {
      push: true,
      entityParam,
    });
  };

  const handleOpenInventory = () => {
    if (!staff) return;
    applyGuardedRoute(staff, { section: 'stock', stockSubView: 'inventory' }, true, {
      push: true,
    });
  };

  const effective = decision?.route ?? requestedRoute;
  return { effectiveSection: effective.section, effectiveStockSubView: effective.stockSubView,
    handleSelectSection, handleOpenInventory };
}
