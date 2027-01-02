import { readRouteFromUrl, type ApplyGuardedRoute } from './useAppNavigation';
import { employeeScope, allowedPoint } from '../core/workspace/identity';
import { invalidateChange, getQueryScope } from '../core/workspace/queryKeys';
import { switchOfflineSession, hydrateOfflineQueryCache } from '../utils/offlineCache';
import { bindOutbox, getOutboxSnapshot } from '../services/offlineOutbox';
import { flushPendingCloudUiSettings, resetCloudConfigSession } from '../services/cloudConfigSync';
import { syncServicesCatalogFromSupabase } from '../services/servicesCatalog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { fetchStartupAuthContext, signOutStaff } from '../api/auth';
import { supabase } from '../api/client';
import { type StaffProfile, type StorePoint } from '../api/types';
import { evaluatePermissions } from '../auth/permissions';
import { loadLocationsConfig, useVisibleLocations } from './useVisibleLocations';
import { AUTH_BOOT_TIMEOUT_MS, withHardTimeout } from '../core/api';
import { setFlightRecorderUserRole } from '../core/telemetry';
import { useSupabaseRealtimeSync } from './useSupabaseRealtimeSync';
import { enforceClientSecretHygieneForStaff, performSafeLogoutCleanup } from '../utils/clientSecretHygiene';
import { broadcastTabLogout, subscribeTabSyncMessages } from '../utils/tabSyncChannel';

const STORE_STORAGE_KEY = 'icase_point';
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

export function useWorkspaceSession(applyGuardedRoute: ApplyGuardedRoute, resetHandoffs: () => void) {
  const queryClient = useQueryClient();
  const [bootstrapping, setBootstrapping] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [initialStores, setInitialStores] = useState<StorePoint[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const sessionAttempt = useRef(0);
  const activeAuthId = useRef<string | null>(null);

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
    resetHandoffs();
    setBootstrapping(false);
  }, [queryClient, resetHandoffs]);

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

  const visibleLocationsState = useVisibleLocations(initialStores, Boolean(staff));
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

  return { staff, stores, bootstrapping, authError, selectedStoreId, handleSelectStore,
    handleSignOut, hydrateSession, setBootstrapping };
}
