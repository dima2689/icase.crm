import { employeeScope, allowedPoint } from './core/workspace/identity';
import { invalidateChange, getQueryScope } from './core/workspace/queryKeys';
import { switchOfflineSession, hydrateOfflineQueryCache } from './utils/offlineCache';
import { bindOutbox, getOutboxSnapshot } from './services/offlineOutbox';
import { flushPendingCloudUiSettings, resetCloudConfigSession } from './services/cloudConfigSync';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { syncServicesCatalogFromSupabase } from './services/servicesCatalog';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Button, Center, Loader, Stack, Text } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { fetchStartupAuthContext, signOutStaff } from './api/auth';
import { supabase } from './api/client';
import { setStockUnitStatus } from './api/stock';
import {
  canAccessSection,
  type AppSectionKey,
  type ClientRecord,
  type PendingClientContext,
  type PendingPosCartItem,
  type PendingPreorderCheckoutContext,
  type PendingPriceMonitorReceiveDraft,
  type ReceiptRecord,
  type RepairRecord,
  type StaffProfile,
  type StockRow,
  type StorePoint,
} from './api/types';
import {
  checkPermissionForStaff,
  checkSectionAccessForStaff,
  evaluatePermissions,
  PermissionsProvider,
  RequirePermission,
} from './auth/permissions';
import { CrmAppShell } from './components/CrmAppShell';
import { CrmErrorBoundary } from './components/CrmErrorBoundary';
import { QuickPrintPreviewModal } from './components/QuickPrintPreviewModal';
import { RouteLoadingSkeleton } from './components/RouteLoadingSkeleton';
import {
  loadLocationsConfig,
  useVisibleLocations,
} from './hooks/useVisibleLocations';
import { LoginScreen } from './components/LoginScreen';
import type { DeadStockAgeFilter } from './components/stock/StockScreen';
import type { OpenWarrantyReceiptTarget } from './features/warranty/WarrantyCheckerModal';
import { GlobalSpotlight, openGlobalSpotlight } from './features/spotlight/GlobalSpotlight';
import { AUTH_BOOT_TIMEOUT_MS, withHardTimeout } from './core/api';
import { setFlightRecorderUserRole } from './core/telemetry';
import {
  BOOT_EMERGENCY_BUTTON_DELAY_MS,
  resetTemporaryCachesPreservingOutbox,
  ZoneErrorBoundary,
} from './core/boot';
import { useLastRouteRestoration } from './hooks/useLastRouteRestoration';
import { useScrollRestoration } from './hooks/useScrollRestoration';
import { useSupabaseRealtimeSync } from './hooks/useSupabaseRealtimeSync';
import {
  enforceClientSecretHygieneForStaff,
  performSafeLogoutCleanup,
} from './utils/clientSecretHygiene';
import {
  broadcastTabLogout,
  subscribeTabSyncMessages,
} from './utils/tabSyncChannel';
import {
  ENTITY_QUERY_PARAM_KEYS,
  pushSpaHistoryUrl,
  readMergedSearchString,
  replaceSpaHistoryUrl,
} from './hooks/useUrlEntityId';
import type { PendingWarrantyRepairDraft } from './hooks/useWarrantyLookup';

const LazyPosScreen = lazyWithRetry(() =>
  import('./components/pos/PosScreen').then((m) => ({ default: m.PosScreen })),
);
const LazyStockScreen = lazyWithRetry(() =>
  import('./components/stock/StockScreen').then((m) => ({ default: m.StockScreen })),
);
const LazyDailySummaryPage = lazyWithRetry(() =>
  import('./pages/dashboard/DailySummaryPage').then((m) => ({ default: m.DailySummaryPage })),
);
const LazyPreordersPage = lazyWithRetry(() =>
  import('./pages/preorders/PreordersPage').then((m) => ({ default: m.PreordersPage })),
);
const LazyInventoryPage = lazyWithRetry(() =>
  import('./pages/stock/InventoryPage').then((m) => ({ default: m.InventoryPage })),
);
const LazyRepairsPage = lazyWithRetry(() =>
  import('./pages/repairs/RepairsPage').then((m) => ({ default: m.RepairsPage })),
);
const LazyShiftsScreen = lazyWithRetry(() =>
  import('./components/shifts/ShiftsScreen').then((m) => ({ default: m.ShiftsScreen })),
);
const LazyClientsPage = lazyWithRetry(() =>
  import('./pages/clients/ClientsPage').then((m) => ({ default: m.ClientsPage })),
);
const LazyPriceMonitorPage = lazyWithRetry(() =>
  import('./pages/market/PriceMonitorPage').then((m) => ({ default: m.PriceMonitorPage })),
);
const LazyTelegramBotPage = lazyWithRetry(() =>
  import('./pages/bots/TelegramBotPage').then((m) => ({ default: m.TelegramBotPage })),
);
const LazyTradeInBotPage = lazyWithRetry(() =>
  import('./pages/bots/TradeInBotPage').then((m) => ({ default: m.TradeInBotPage })),
);
const LazyAnalyticsPage = lazyWithRetry(() => import('./pages/analytics/AnalyticsPage'));
const LazyPrintingPage = lazyWithRetry(() =>
  import('./pages/printing/PrintingPage').then((m) => ({ default: m.PrintingPage })),
);
const LazySettingsPage = lazyWithRetry(() =>
  import('./pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const LazyCustomerDisplayPage = lazyWithRetry(() => import('./pages/pos/CustomerDisplayPage'));
const LazyWarrantyCheckerModal = lazyWithRetry(() =>
  import('./features/warranty/WarrantyCheckerModal').then((m) => ({
    default: m.WarrantyCheckerModal,
  })),
);
const LazyQuickPreorderModal = lazyWithRetry(() =>
  import('./features/preorders/QuickPreorderModal').then((m) => ({
    default: m.QuickPreorderModal,
  })),
);

const STORE_STORAGE_KEY = 'icase_point';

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

const SECTION_LABELS: Record<AppSectionKey, string> = {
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

interface ParsedUrlRoute {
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

function isCustomerDisplayRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const hashSeg = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  if (hashSeg === 'customer-display') return true;
  const pathSeg = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0]?.trim().toLowerCase();
  return pathSeg === 'customer-display';
}

function readRouteFromUrl(): ParsedUrlRoute | null {
  if (typeof window === 'undefined') return null;

  const hashRaw = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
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

  const pathParts = window.location.pathname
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

interface SyncUrlRouteOptions {
  push?: boolean;
  entityParam?: { key: string; value: string } | null;
}

function syncUrlWithRoute(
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
    const hashTarget =
      section === 'stock' && stockSubView === 'inventory' ? 'stock/inventory' : section;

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

function resolveDefaultSectionForProfile(profile: StaffProfile): AppSectionKey {
  const fallbackOrder: AppSectionKey[] = [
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
  return fallbackOrder.find((key) => checkSectionAccessForStaff(profile, key)) ?? 'printing';
}

function readPersistedStoreId(profile: StaffProfile): string | null {
  try {
    return localStorage.getItem(STORE_STORAGE_KEY + ':' + employeeScope(profile))
      ?? localStorage.getItem(STORE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistStoreId(profile: StaffProfile, storeId: string): void {
  try {
    localStorage.setItem(STORE_STORAGE_KEY + ':' + employeeScope(profile), storeId);
  } catch {
    // ignore storage errors
  }
}

function RedirectToDefaultSection({
  onRedirect,
}: {
  onRedirect: () => void;
}) {
  useEffect(() => {
    onRedirect();
  }, [onRedirect]);
  return null;
}

export function App() {
  const queryClient = useQueryClient();
  const [bootstrapping, setBootstrapping] = useState(true);
  const [showEmergencyBootRecovery, setShowEmergencyBootRecovery] = useState(false);
  const [recoveringBoot, setRecoveringBoot] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [initialStores, setInitialStores] = useState<StorePoint[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const sessionAttempt = useRef(0);
  const activeAuthId = useRef<string | null>(null);
  const [activeSection, setActiveSection] = useState<AppSectionKey>(
    () => readRouteFromUrl()?.section ?? 'pos',
  );
  const [stockSubView, setStockSubView] = useState<'list' | 'inventory'>(
    () => readRouteFromUrl()?.stockSubView ?? 'list',
  );
  const currentRouteKey =
    activeSection === 'stock' && stockSubView === 'inventory'
      ? '/stock/inventory'
      : `/${activeSection}`;
  useScrollRestoration(currentRouteKey);
  useLastRouteRestoration(currentRouteKey);
  const [pendingStockAgeFilter, setPendingStockAgeFilter] =
    useState<DeadStockAgeFilter | null>(null);
  const [pendingPosItem, setPendingPosItem] = useState<PendingPosCartItem | null>(null);
  const [pendingPosCustomer, setPendingPosCustomer] = useState<PendingClientContext | null>(null);
  const [pendingPreorderCheckout, setPendingPreorderCheckout] =
    useState<PendingPreorderCheckoutContext | null>(null);
  const [pendingRepairCustomer, setPendingRepairCustomer] = useState<PendingClientContext | null>(
    null,
  );
  const [pendingOpenRepairId, setPendingOpenRepairId] = useState<string | null>(null);
  const [warrantyCheckerOpened, setWarrantyCheckerOpened] = useState(false);
  const [pendingWarrantyRepair, setPendingWarrantyRepair] =
    useState<PendingWarrantyRepairDraft | null>(null);
  const [pendingOpenReceipt, setPendingOpenReceipt] =
    useState<OpenWarrantyReceiptTarget | null>(null);
  const [warrantyInitialCode, setWarrantyInitialCode] = useState<string | null>(null);
  const [spotlightPreorderOpen, setSpotlightPreorderOpen] = useState(false);
  const [pendingOpenStockReceive, setPendingOpenStockReceive] = useState(false);
  const [pendingMarketReceive, setPendingMarketReceive] =
    useState<PendingPriceMonitorReceiveDraft | null>(null);
  const [pendingSpotlightStockRowId, setPendingSpotlightStockRowId] = useState<string | null>(null);
  const [pendingSpotlightStockSearch, setPendingSpotlightStockSearch] = useState<string | null>(null);
  const [pendingOpenClientId, setPendingOpenClientId] = useState<string | null>(null);
  const [pendingOpenCreateRepair, setPendingOpenCreateRepair] = useState(false);

  // Автосинхронизация справочника Услуг, резервов, серийников аксессуаров и общих настроек между всеми ПК через Supabase
  useEffect(() => {
    setFlightRecorderUserRole(staff?.role ?? null);
  }, [staff?.role]);

  useEffect(() => {
    if (!staff) return;
    void syncServicesCatalogFromSupabase();
    const onFocus = () => {
      void syncServicesCatalogFromSupabase();
    };
    const retrySettings = () => { void flushPendingCloudUiSettings(); };
    window.addEventListener('online', retrySettings);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('online', retrySettings);
      window.removeEventListener('focus', onFocus);
    };
  }, [staff]);

  // Глобальный хоткей F9 — открывает/закрывает Гарантийный чекер с любого экрана (в т.ч. из полей ввода)
  useHotkeys(
    [
      [
        'F9',
        () => {
          if (staff && !isCustomerDisplayRoute()) {
            setWarrantyCheckerOpened((prev) => !prev);
          }
        },
      ],
    ],
    [],
  );

  const applyGuardedRoute = useCallback(
    (
      profile: StaffProfile,
      requested: ParsedUrlRoute | null,
      notifyOnDeny: boolean,
      routeOptions?: SyncUrlRouteOptions,
    ) => {
      const defaultAllowed = resolveDefaultSectionForProfile(profile);
      if (!requested) {
        setActiveSection(defaultAllowed);
        setStockSubView('list');
        syncUrlWithRoute(defaultAllowed, 'list', { push: false });
        return;
      }

      if (!checkSectionAccessForStaff(profile, requested.section)) {
        setActiveSection(defaultAllowed);
        setStockSubView('list');
        syncUrlWithRoute(defaultAllowed, 'list', { push: false });
        if (notifyOnDeny) {
          notifications.show({
            color: 'orange',
            title: 'Доступ ограничен',
            message: `У вашей роли нет прав для открытия раздела «${SECTION_LABELS[requested.section]}»`,
          });
        }
        return;
      }

      if (
        requested.section === 'stock' &&
        requested.stockSubView === 'inventory' &&
        !checkPermissionForStaff(profile, 'canManageStock')
      ) {
        setActiveSection(defaultAllowed);
        setStockSubView('list');
        syncUrlWithRoute(defaultAllowed, 'list', { push: false });
        if (notifyOnDeny) {
          notifications.show({
            color: 'orange',
            title: 'Доступ ограничен',
            message: 'Инвентаризация склада доступна только владельцу, управляющему и кладовщику',
          });
        }
        return;
      }

      setActiveSection(requested.section);
      setStockSubView(requested.section === 'stock' ? requested.stockSubView : 'list');
      syncUrlWithRoute(
        requested.section,
        requested.section === 'stock' ? requested.stockSubView : 'list',
        routeOptions,
      );
    },
    [],
  );

  const resolveInitialSelection = useCallback(
    (profile: StaffProfile, points: StorePoint[]) => {
      const locCfg = loadLocationsConfig();
      const archivedSet = new Set(locCfg.archivedIds);
      const visiblePts = points.filter((p) => p.isActive && !archivedSet.has(p.id));
      const pool = visiblePts.length > 0 ? visiblePts : points;
      const saved = readPersistedStoreId(profile);
      const assigned = profile.pointId;
      const cfgDefault =
        locCfg.defaultLocationId && pool.some((p) => p.id === locCfg.defaultLocationId)
          ? locCfg.defaultLocationId
          : null;
      const profilePerms = evaluatePermissions(profile);
      const preferred =
        profilePerms.isBoundToAssignedPoint && assigned && pool.some((p) => p.id === assigned)
          ? assigned
          : (saved && pool.some((p) => p.id === saved) ? saved : null) ||
            cfgDefault ||
            (assigned && pool.some((p) => p.id === assigned) ? assigned : null) ||
            pool[0]?.id ||
            null;

      if (preferred) {
        setSelectedStoreId(preferred);
        persistStoreId(profile, preferred);
      }

      const urlRequested = readRouteFromUrl();
      applyGuardedRoute(profile, urlRequested, Boolean(urlRequested));
    },
    [applyGuardedRoute],
  );

  const endSession = useCallback((invalidate = true) => {
    if (invalidate) ++sessionAttempt.current;
    activeAuthId.current = null;
    bindOutbox(null);
    resetCloudConfigSession();
    switchOfflineSession(queryClient, '');
    setStaff(null);
    setInitialStores([]);
    setSelectedStoreId(null);
    setWarrantyCheckerOpened(false);
    setSpotlightPreorderOpen(false);
    setPendingOpenStockReceive(false);
    setPendingOpenCreateRepair(false);
    setPendingMarketReceive(null);
    setPendingPosItem(null);
    setPendingPosCustomer(null);
    setPendingPreorderCheckout(null);
    setPendingRepairCustomer(null);
    setPendingOpenRepairId(null);
    setPendingWarrantyRepair(null);
    setPendingOpenReceipt(null);
    setWarrantyInitialCode(null);
    setPendingSpotlightStockRowId(null);
    setPendingSpotlightStockSearch(null);
    setPendingOpenClientId(null);
    setBootstrapping(false);
  }, [queryClient]);

  const hydrateSession = useCallback(async () => {
    const attempt = ++sessionAttempt.current;
    setBootstrapping(true);
    try {
      const { data, error } = await withHardTimeout(
        supabase.auth.getSession(),
        AUTH_BOOT_TIMEOUT_MS,
        'auth-get-session',
      );
      if (attempt !== sessionAttempt.current) return;
      if (error || !data.session?.user) {
        endSession();
        return;
      }
      const ctx = await fetchStartupAuthContext(data.session.user);
      if (attempt !== sessionAttempt.current) return;
      const scope = employeeScope(ctx.staff);
      if (scope !== getQueryScope()) {
        if (getQueryScope()) {
          endSession(false);
          setBootstrapping(true);
        }
        switchOfflineSession(queryClient, scope);
        await hydrateOfflineQueryCache(queryClient);
        if (attempt !== sessionAttempt.current) return;
      }
      enforceClientSecretHygieneForStaff(ctx.staff);
      activeAuthId.current = data.session.user.id;
      setStaff(ctx.staff);
      setInitialStores(ctx.points);
      setAuthError(null);
      resolveInitialSelection(ctx.staff, ctx.points);
    } catch (err) {
      if (attempt !== sessionAttempt.current) return;
      endSession();
      setAuthError(err instanceof Error ? err.message : 'Ошибка проверки доступа');
    } finally {
      if (attempt === sessionAttempt.current) setBootstrapping(false);
    }
  }, [resolveInitialSelection, queryClient, endSession]);

  useEffect(() => {
    void hydrateSession();

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session?.user) {
        endSession();
        return;
      }
      // Повторное уведомление при возврате фокуса не должно размонтировать открытую форму.
      if (event === 'SIGNED_IN' && activeAuthId.current !== session.user.id) {
        if (activeAuthId.current) endSession();
        void hydrateSession();
      }
    });

    return () => {
      subscription.subscription.unsubscribe();
    };
  }, [hydrateSession, endSession]);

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

  const visibleLocationsState = useVisibleLocations(initialStores);
  const boundPoint = staff && evaluatePermissions(staff).isBoundToAssignedPoint ? staff.pointId : null;
  const stores = staff ? visibleLocationsState.locations.filter(store =>
    (!boundPoint || store.id === boundPoint) && initialStores.some(s => s.id === store.id && s.isActive)
  ) : [];
  const defaultVisibleLocation = visibleLocationsState.defaultLocation;

  // Защита от «зависшей» тестовой точки: если выбранную точку отправили в архив — сразу переключаем на основную
  useEffect(() => {
    if (!staff || stores.length === 0) return;
    const stillVisible = Boolean(selectedStoreId && stores.some((s) => s.id === selectedStoreId));
    if (!stillVisible) {
      const nextId = stores.find(store => store.id === defaultVisibleLocation?.id)?.id ?? stores[0].id;
      setSelectedStoreId(nextId);
      persistStoreId(staff, nextId);
    }
  }, [staff, stores, selectedStoreId, defaultVisibleLocation]);

  // Синхронная защита закрытых маршрутов на 0-м кадре рендера (без мелькания контента или пустых экранов)
  const defaultAllowedSection = staff ? resolveDefaultSectionForProfile(staff) : 'pos';
  const isSectionDenied = Boolean(staff && !checkSectionAccessForStaff(staff, activeSection));
  const isInventoryDenied = Boolean(
    staff &&
      activeSection === 'stock' &&
      stockSubView === 'inventory' &&
      !checkPermissionForStaff(staff, 'canManageStock'),
  );
  const effectiveSection: AppSectionKey =
    isSectionDenied || isInventoryDenied ? defaultAllowedSection : activeSection;
  const effectiveStockSubView: 'list' | 'inventory' =
    isSectionDenied || isInventoryDenied || effectiveSection !== 'stock' ? 'list' : stockSubView;

  useEffect(() => {
    if (!staff || bootstrapping) return;
    if (isSectionDenied || isInventoryDenied) {
      setActiveSection(defaultAllowedSection);
      setStockSubView('list');
      syncUrlWithRoute(defaultAllowedSection, 'list');
    }
  }, [staff, bootstrapping, isSectionDenied, isInventoryDenied, defaultAllowedSection]);

  const handleSelectStore = (storeId: string): boolean => {
    if (!staff || !allowedPoint(storeId, stores, boundPoint)) return false;
    if (storeId === selectedStoreId) return true;
    const queue = getOutboxSnapshot();
    if (queryClient.isMutating() || queue.isFlushing || queue.unsentTotalCount > 0) {
      notifications.show({ color: 'orange', title: 'Смена точки приостановлена',
        message: 'Сначала завершите сохранение и проверьте очередь операций.' });
      return false;
    }
    if (document.querySelector('[role="dialog"] form')) {
      notifications.show({ color: 'orange', title: 'Открыт документ',
        message: 'Сохраните или закройте документ перед сменой точки.' });
      return false;
    }
    setSelectedStoreId(storeId);
    persistStoreId(staff, storeId);
    return true;
  };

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

  const handleNavigateToDeadStock = (locationId?: string) => {
    if (!staff) return;
    if (locationId && locationId !== 'all' && stores.some((s) => s.id === locationId)) {
      if (!handleSelectStore(locationId)) return;
    }
    setPendingStockAgeFilter('aging_30');
    applyGuardedRoute(staff, { section: 'stock', stockSubView: 'list' }, true, {
      push: true,
    });
  };

  const handleSignOut = async () => {
    try {
      await signOutStaff();
    } finally {
      await performSafeLogoutCleanup();
      broadcastTabLogout();
      endSession();
    }
  };

  // Межтерминальная синхронизация через WebSocket supabase_realtime (с дебаунсом 350 мс)
  useSupabaseRealtimeSync(Boolean(staff && !bootstrapping));

  // Соседняя вкладка может обновить данные, но не переключает рабочее место кассира.
  useEffect(() => subscribeTabSyncMessages(msg => {
    if (msg.type === 'logout') {
      endSession();
      void performSafeLogoutCleanup();
    } else if (msg.type === 'shift_changed' && staff) {
      invalidateChange(queryClient, 'shift');
    }
  }), [staff, queryClient, endSession]);

  useEffect(() => {
    if (!bootstrapping) {
      setShowEmergencyBootRecovery(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowEmergencyBootRecovery(true);
    }, BOOT_EMERGENCY_BUTTON_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [bootstrapping]);

  if (isCustomerDisplayRoute()) {
    return (
      <CrmErrorBoundary sectionTitle="Экран покупателя">
        <Suspense
          fallback={
            <Center mih="100dvh" style={{ backgroundColor: '#F8FAFC' }}>
              <Loader color="blue" size="md" />
            </Center>
          }
        >
          <LazyCustomerDisplayPage />
        </Suspense>
      </CrmErrorBoundary>
    );
  }

  if (bootstrapping) {
    return (
      <Center mih="100vh" px="md" style={{ backgroundColor: '#F8FAFC' }}>
        <Stack align="center" gap="sm" maw={420}>
          <Loader color="blue" size="md" />
          <Text size="sm" c="dimmed" ta="center">
            Проверяем сессию и загружаем рабочее место…
          </Text>
          {showEmergencyBootRecovery && (
            <Stack align="center" gap={6} mt="xs">
              <Text size="xs" c="dimmed" ta="center">
                Запуск занимает дольше обычного (возможна блокировка локального кэша браузера).
              </Text>
              <Button
                size="xs"
                variant="light"
                color="orange"
                loading={recoveringBoot}
                onClick={() => {
                  setRecoveringBoot(true);
                  void resetTemporaryCachesPreservingOutbox({ queryClient })
                    .finally(() => {
                      setRecoveringBoot(false);
                      setShowEmergencyBootRecovery(false);
                      setBootstrapping(false);
                      void hydrateSession();
                    });
                }}
              >
                Восстановить запуск (сбросить временный кэш)
              </Button>
            </Stack>
          )}
        </Stack>
      </Center>
    );
  }


  if (!staff) {
    return <LoginScreen authError={authError} onSuccess={() => void hydrateSession()} />;
  }

  const staffPerms = evaluatePermissions(staff);
  const resolvedCurrentStore =
    stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null;

  const handleSendStockRowToPos = (row: StockRow, currentStore: StorePoint | null) => {
    if (!canAccessSection(staff, 'pos')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к кассе',
        message: 'Ваша роль не предусматривает работу в разделе POS-кассы',
      });
      return;
    }

    const matchingStore =
      stores.find((s) => s.cashWh === row.warehouseId) ||
      (row.pointId ? stores.find((s) => s.id === row.pointId) : undefined);

    if (matchingStore && currentStore?.id !== matchingStore.id) {
      const sellerLocked = staffPerms.isBoundToAssignedPoint;
      if (sellerLocked && staff.pointId !== matchingStore.id) {
        notifications.show({
          color: 'orange',
          title: 'Товар находится на другой точке',
          message: `Позиция числится на складе «${row.pointName}». Оформите перемещение перед продажей.`,
        });
        return;
      }
      if (matchingStore.cashWh && matchingStore.cashWh !== row.warehouseId) {
        notifications.show({
          color: 'orange',
          title: 'Товар на сервисном складе',
          message: `Сначала переместите позицию со склада «${row.warehouseName}» на кассовый склад точки.`,
        });
        return;
      }
      if (!handleSelectStore(matchingStore.id)) return;
    } else if (currentStore?.cashWh && row.warehouseId !== currentStore.cashWh) {
      notifications.show({
        color: 'orange',
        title: 'Позиция не на кассовом складе точки',
        message: `Товар числится на складе «${row.pointName}». Для продажи переместите его на кассовый склад текущей точки.`,
      });
      return;
    }

    setPendingPosItem({
      productId: row.productId,
      unitId: row.unitId,
      name: row.model,
      imei: row.imei,
      serialNo: row.serialNo,
      trackSerial: row.isSerialized,
      price: row.price,
      maxQty: row.isSerialized ? 1 : Math.max(1, row.qty),
      categoryId: row.categoryId,
    });
    handleSelectSection('pos');
  };

  const handleStartPosSaleForClient = (client: PendingClientContext) => {
    if (!canAccessSection(staff, 'pos')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к кассе',
        message: 'Ваша роль не предусматривает работу в разделе POS-кассы',
      });
      return;
    }
    setPendingPosCustomer(client);
    handleSelectSection('pos');
  };

  const handleStartRepairForClient = (client: PendingClientContext) => {
    if (!canAccessSection(staff, 'repairs')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к сервису',
        message: 'Ваша роль не предусматривает работу в разделе Ремонты',
      });
      return;
    }
    setPendingRepairCustomer(client);
    handleSelectSection('repairs');
  };

  const handleStartWarrantyRepair = (draft: PendingWarrantyRepairDraft) => {
    if (!canAccessSection(staff, 'repairs')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к сервису',
        message: 'Ваша роль не предусматривает работу в разделе Ремонты',
      });
      return;
    }
    setPendingWarrantyRepair(draft);
    handleSelectSection('repairs');
  };

  const handleOpenWarrantySaleReceipt = (target: OpenWarrantyReceiptTarget) => {
    if (!canAccessSection(staff, 'shifts')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к истории чеков',
        message: 'Ваша роль не предусматривает просмотр раздела «Смены и касса»',
      });
      return;
    }
    if (
      target.pointId &&
      stores.some((s) => s.id === target.pointId) &&
      (!staffPerms.isBoundToAssignedPoint || !staff.pointId || staff.pointId === target.pointId)
    ) {
      if (!handleSelectStore(target.pointId)) return;
    }
    setPendingOpenReceipt(target);
    handleSelectSection('shifts', target.saleId ? { key: 'shift', value: target.saleId } : null);
  };

  const handleSendStockRowToRepair = async (row: StockRow, store: StorePoint | null) => {
    if (!canAccessSection(staff, 'repairs')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к разделу «Ремонты»',
        message: 'Ваша роль не предусматривает создание заявок на ремонт',
      });
      return;
    }

    if (row.isSerialized && row.unitId) {
      try {
        await setStockUnitStatus({
          unitId: row.unitId,
          status: 'in_repair',
          note: 'Предпродажный ремонт со склада',
        });
        void queryClient.invalidateQueries({ queryKey: ['stock'] });
        void queryClient.invalidateQueries({ queryKey: ['stockList'] });
        void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      } catch {
        // Если статус не удалось обновить офлайн — всё равно открываем карточку ремонта
      }
    }

    const condDetails = [
      row.conditionLabel,
      row.memory,
      row.color,
      row.batteryHealth != null ? `АКБ ${row.batteryHealth}%` : '',
    ]
      .filter(Boolean)
      .join(', ');

    setPendingWarrantyRepair({
      imei: row.imei || row.serialNo || '',
      device: row.model,
      customerName: 'Склад (предпродажный ремонт)',
      customerPhone: store?.phone || '',
      kit: row.kit || '',
      warrantyNote: `Предпродажный ремонт со склада (${condDetails || row.conditionLabel}) · ${row.warehouseName}`,
    });

    notifications.show({
      color: 'orange',
      title: 'Товар переведён в ремонт',
      message: `«${row.model}» помечен статусом «В ремонте» и заблокирован от продажи на кассе.`,
    });
    handleSelectSection('repairs');
  };

  const handleOpenRepairOrder = (repairId: string) => {
    if (!canAccessSection(staff, 'repairs')) return;
    setPendingOpenRepairId(repairId);
    handleSelectSection('repairs', { key: 'repair', value: repairId });
  };

  const handleIssuePreorderInPos = (ctx: PendingPreorderCheckoutContext) => {
    if (!canAccessSection(staff, 'pos')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к кассе',
        message: 'Ваша роль не предусматривает работу в разделе POS-кассы',
      });
      return;
    }
    setPendingPreorderCheckout(ctx);
    handleSelectSection('pos');
  };

  return (
    <PermissionsProvider staff={staff} isLoading={bootstrapping}>
      <CrmAppShell
        staff={staff}
        stores={stores}
        selectedStoreId={selectedStoreId}
        onSelectStore={handleSelectStore}
        activeSection={effectiveSection}
        currentRoutePath={
          effectiveSection === 'stock' && effectiveStockSubView === 'inventory'
            ? '/stock/inventory'
            : `/${effectiveSection}`
        }
        onSelectSection={handleSelectSection}
        onSignOut={handleSignOut}
        onOpenWarrantyChecker={() => setWarrantyCheckerOpened(true)}
        onOpenSpotlight={openGlobalSpotlight}
      >
        {({ currentStore, currentShift, onRequestOpenShift }) => {
          const wrapRouteView = (node: React.ReactNode, title: string = SECTION_LABELS[effectiveSection]) => (
            <ZoneErrorBoundary
              zoneKey={effectiveSection}
              resetKey={`${effectiveSection}:${effectiveStockSubView}:${selectedStoreId ?? ''}`}
              sectionTitle={title}
            >
              <Suspense fallback={<RouteLoadingSkeleton title={title} />}>
                {node}
              </Suspense>
            </ZoneErrorBoundary>
          );

          if (effectiveSection === 'summary' && staffPerms.canAccessSection('summary')) {
            return wrapRouteView(
              <LazyDailySummaryPage
                staff={staff}
                stores={stores}
                currentStore={currentStore}
                currentShift={currentShift}
                onSelectStore={handleSelectStore}
                onRequestOpenShift={onRequestOpenShift}
                onOpenPos={() => handleSelectSection('pos')}
                onOpenStockReceive={() => {
                  setPendingOpenStockReceive(true);
                  handleSelectSection('stock');
                }}
                onOpenWarrantyChecker={() => setWarrantyCheckerOpened(true)}
                onIssuePreorderInPos={handleIssuePreorderInPos}
                onOpenRepairOrder={handleOpenRepairOrder}
                onOpenStockItem={(row, fallbackSearch) => {
                  if (row) {
                    setPendingSpotlightStockRowId(row.rowId);
                    setPendingSpotlightStockSearch(row.imei || row.serialNo || row.model);
                    handleSelectSection('stock', { key: 'item', value: row.unitId || row.rowId });
                  } else {
                    if (fallbackSearch) {
                      setPendingSpotlightStockSearch(fallbackSearch);
                    }
                    handleSelectSection('stock');
                  }
                }}
              />,
            );
          }

          if (effectiveSection === 'pos' && staffPerms.canAccessSection('pos')) {
            return wrapRouteView(
              <LazyPosScreen
                staff={staff}
                currentStore={currentStore}
                currentShift={currentShift}
                onRequestOpenShift={onRequestOpenShift}
                pendingPosItem={pendingPosItem}
                onConsumePendingPosItem={() => setPendingPosItem(null)}
                pendingCustomer={pendingPosCustomer}
                onConsumePendingCustomer={() => setPendingPosCustomer(null)}
                pendingPreorderCheckout={pendingPreorderCheckout}
                onConsumePendingPreorderCheckout={() => setPendingPreorderCheckout(null)}
                onNavigateToPreorders={() => handleSelectSection('preorders')}
              />,
            );
          }

          if (effectiveSection === 'preorders' && staffPerms.canAccessSection('preorders')) {
            return wrapRouteView(
              <LazyPreordersPage
                staff={staff}
                currentStore={currentStore}
                currentShift={currentShift}
                onRequestOpenShift={onRequestOpenShift}
                onIssueInPos={handleIssuePreorderInPos}
              />,
            );
          }

          if (effectiveSection === 'stock' && staffPerms.canAccessSection('stock')) {
            if (effectiveStockSubView === 'inventory') {
              return (
                <RequirePermission permission="canManageStock">
                  {wrapRouteView(
                    <LazyInventoryPage
                      staff={staff}
                      currentStore={currentStore}
                      onBackToStock={() =>
                        applyGuardedRoute(staff, { section: 'stock', stockSubView: 'list' }, false, { push: true })
                      }
                    />,
                    'Инвентаризация склада',
                  )}
                </RequirePermission>
              );
            }

            return wrapRouteView(
              <LazyStockScreen
                staff={staff}
                currentStore={currentStore}
                onSendToPos={(row) => handleSendStockRowToPos(row, currentStore)}
                onSendToRepair={(row) => void handleSendStockRowToRepair(row, currentStore)}
                onOpenInventory={handleOpenInventory}
                pendingAgeFilter={pendingStockAgeFilter}
                onConsumePendingAgeFilter={() => setPendingStockAgeFilter(null)}
                pendingOpenReceive={pendingOpenStockReceive}
                onConsumePendingOpenReceive={() => setPendingOpenStockReceive(false)}
                pendingMarketReceive={pendingMarketReceive}
                onConsumePendingMarketReceive={() => setPendingMarketReceive(null)}
                pendingSpotlightRowId={pendingSpotlightStockRowId}
                pendingSpotlightSearch={pendingSpotlightStockSearch}
                onConsumePendingSpotlightTarget={() => {
                  setPendingSpotlightStockRowId(null);
                  setPendingSpotlightStockSearch(null);
                }}
              />,
            );
          }

          if (effectiveSection === 'repairs' && staffPerms.canAccessSection('repairs')) {
            return wrapRouteView(
              <LazyRepairsPage
                staff={staff}
                stores={stores}
                currentStore={currentStore}
                currentShift={currentShift}
                onRequestOpenShift={onRequestOpenShift}
                pendingCustomer={pendingRepairCustomer}
                onConsumePendingCustomer={() => setPendingRepairCustomer(null)}
                pendingOpenRepairId={pendingOpenRepairId}
                onConsumePendingOpenRepairId={() => setPendingOpenRepairId(null)}
                pendingWarrantyRepair={pendingWarrantyRepair}
                onConsumePendingWarrantyRepair={() => setPendingWarrantyRepair(null)}
                onOpenWarrantyChecker={() => setWarrantyCheckerOpened(true)}
                pendingOpenCreate={pendingOpenCreateRepair}
                onConsumePendingOpenCreate={() => setPendingOpenCreateRepair(false)}
              />,
            );
          }

          if (effectiveSection === 'shifts' && staffPerms.canAccessSection('shifts')) {
            return wrapRouteView(
              <LazyShiftsScreen
                staff={staff}
                currentStore={currentStore}
                pendingOpenReceipt={pendingOpenReceipt}
                onConsumePendingOpenReceipt={() => setPendingOpenReceipt(null)}
              />,
            );
          }

          if (effectiveSection === 'price-monitor') {
            if (!canAccessSection(staff, 'price-monitor')) {
              return (
                <RedirectToDefaultSection
                  onRedirect={() => {
                    const target = resolveDefaultSectionForProfile(staff);
                    applyGuardedRoute(staff, { section: target, stockSubView: 'list' }, false);
                  }}
                />
              );
            }
            return wrapRouteView(
              <LazyPriceMonitorPage
                staff={staff}
                onStartReceiveFromMarket={(draft) => {
                  setPendingMarketReceive(draft);
                  applyGuardedRoute(staff, { section: 'stock', stockSubView: 'list' }, true, { push: true });
                }}
              />,
            );
          }

          if (effectiveSection === 'telegram-bot') {
            if (!canAccessSection(staff, 'telegram-bot')) {
              return (
                <RedirectToDefaultSection
                  onRedirect={() => {
                    const target = resolveDefaultSectionForProfile(staff);
                    applyGuardedRoute(staff, { section: target, stockSubView: 'list' }, false);
                  }}
                />
              );
            }
            return wrapRouteView(
              <LazyTelegramBotPage
                staff={staff}
                currentStore={currentStore}
                onStartReceiveFromMarket={(draft) => {
                  setPendingMarketReceive(draft);
                  applyGuardedRoute(staff, { section: 'stock', stockSubView: 'list' }, true, { push: true });
                }}
                onStartPosForClient={handleStartPosSaleForClient}
                onOpenPreorders={() => handleSelectSection('preorders')}
              />,
              'Telegram-бот',
            );
          }

          if (effectiveSection === 'tradein-bot') {
            if (!canAccessSection(staff, 'tradein-bot')) {
              return (
                <RedirectToDefaultSection
                  onRedirect={() => {
                    const target = resolveDefaultSectionForProfile(staff);
                    applyGuardedRoute(staff, { section: target, stockSubView: 'list' }, false);
                  }}
                />
              );
            }
            return wrapRouteView(
              <LazyTradeInBotPage
                staff={staff}
                currentStore={currentStore}
                onOpenPos={() => handleSelectSection('pos')}
              />,
              'Trade-in · бот',
            );
          }

          if (effectiveSection === 'analytics') {
            return (
              <RequirePermission
                permission="canViewAnalytics"
                fallback={
                  <RedirectToDefaultSection
                    onRedirect={() => {
                      const target = resolveDefaultSectionForProfile(staff);
                      applyGuardedRoute(staff, { section: target, stockSubView: 'list' }, false);
                    }}
                  />
                }
              >
                {wrapRouteView(
                  <LazyAnalyticsPage
                    staff={staff}
                    stores={stores}
                    onNavigateToDeadStock={handleNavigateToDeadStock}
                  />,
                  'Аналитика и графики',
                )}
              </RequirePermission>
            );
          }

          if (effectiveSection === 'printing' && staffPerms.canAccessSection('printing')) {
            return wrapRouteView(
              <LazyPrintingPage staff={staff} currentStore={currentStore} onNavigateBack={() => handleSelectSection(defaultAllowedSection)} />,
            );
          }

          if (effectiveSection === 'clients' && staffPerms.canAccessSection('clients')) {
            return wrapRouteView(
              <LazyClientsPage
                staff={staff}
                currentStore={currentStore}
                onStartPosSaleForClient={handleStartPosSaleForClient}
                onStartRepairForClient={handleStartRepairForClient}
                onOpenRepairOrder={handleOpenRepairOrder}
                pendingOpenClientId={pendingOpenClientId}
                onConsumePendingOpenClientId={() => setPendingOpenClientId(null)}
              />,
            );
          }

          if (effectiveSection === 'settings') {
            return (
              <RequirePermission
                permission="canManageSettings"
                fallback={
                  <RedirectToDefaultSection
                    onRedirect={() => {
                      const target = resolveDefaultSectionForProfile(staff);
                      applyGuardedRoute(staff, { section: target, stockSubView: 'list' }, false);
                    }}
                  />
                }
              >
                {wrapRouteView(
                  <LazySettingsPage
                    staff={staff}
                    stores={stores}
                    selectedStoreId={selectedStoreId}
                    onSelectStore={handleSelectStore}
                  />,
                )}
              </RequirePermission>
            );
          }

          return wrapRouteView(
            <LazyPrintingPage staff={staff} currentStore={currentStore} onNavigateBack={() => handleSelectSection(defaultAllowedSection)} />,
          );
        }}
      </CrmAppShell>

      {warrantyCheckerOpened && (
        <CrmErrorBoundary compact sectionTitle="Проверка гарантии и истории (F9)">
          <Suspense fallback={null}>
            <LazyWarrantyCheckerModal
              opened={warrantyCheckerOpened}
              onClose={() => setWarrantyCheckerOpened(false)}
              staff={staff}
              stores={stores}
              currentStore={resolvedCurrentStore}
              canAccessRepairs={canAccessSection(staff, 'repairs')}
              canAccessShifts={canAccessSection(staff, 'shifts')}
              onStartWarrantyRepair={handleStartWarrantyRepair}
              onOpenSaleReceipt={handleOpenWarrantySaleReceipt}
              initialCode={warrantyInitialCode}
              onConsumeInitialCode={() => setWarrantyInitialCode(null)}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}

      {spotlightPreorderOpen && (
        <CrmErrorBoundary compact sectionTitle="Быстрый предзаказ">
          <Suspense fallback={null}>
            <LazyQuickPreorderModal
              opened={spotlightPreorderOpen}
              onClose={() => setSpotlightPreorderOpen(false)}
              currentStore={resolvedCurrentStore}
              currentShift={null}
              requireShift={false}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}

      <CrmErrorBoundary compact sectionTitle="Глобальный поиск Spotlight">
      <GlobalSpotlight
        staff={staff}
        stores={stores}
        currentStore={resolvedCurrentStore}
        onNavigate={(section) => handleSelectSection(section)}
        onOpenStockReceive={() => {
          setPendingOpenStockReceive(true);
          handleSelectSection('stock');
        }}
        onOpenQuickPreorder={() => {
          setSpotlightPreorderOpen(true);
        }}
        onOpenWarrantyChecker={(initialCode) => {
          if (initialCode) {
            setWarrantyInitialCode(initialCode);
          }
          setWarrantyCheckerOpened(true);
        }}
        onOpenCreateRepair={() => {
          setPendingOpenCreateRepair(true);
          handleSelectSection('repairs');
        }}
        onOpenStockItem={(row: StockRow) => {
          setPendingSpotlightStockRowId(row.rowId);
          setPendingSpotlightStockSearch(row.imei || row.serialNo || row.model);
          handleSelectSection('stock', { key: 'item', value: row.unitId || row.rowId });
        }}
        onOpenClient={(client: ClientRecord) => {
          setPendingOpenClientId(client.id);
          handleSelectSection('clients', { key: 'client', value: client.id });
        }}
        onOpenReceipt={(receipt: ReceiptRecord) => {
          handleOpenWarrantySaleReceipt({
            saleId: receipt.id,
            saleNum: receipt.num,
            pointId: receipt.pointId,
          });
        }}
        onOpenRepair={(repair: RepairRecord) => {
          handleOpenRepairOrder(repair.id);
        }}
      />
      </CrmErrorBoundary>

      <QuickPrintPreviewModal />
    </PermissionsProvider>
  );
}
