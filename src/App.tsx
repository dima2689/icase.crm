import { routePath, resolveDefaultSectionForProfile, SECTION_LABELS } from './core/navigation/routes';
import { isCustomerDisplayRoute, useAppRoute, useSectionAccess } from './hooks/useAppNavigation';
import { useWorkspaceSession } from './hooks/useWorkspaceSession';
import { useWorkspaceHandoffs } from './components/workspace/useWorkspaceHandoffs';
import { createWorkspaceActions } from './components/workspace/workspaceActions';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { Suspense, useEffect, useState } from 'react';
import { Button, Center, Loader, Stack, Text } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { canAccessSection, type ClientRecord, type ReceiptRecord, type RepairRecord, type StockRow } from './api/types';
import { evaluatePermissions, PermissionsProvider, RequirePermission } from './auth/permissions';
import { CrmAppShell } from './components/CrmAppShell';
import { CrmErrorBoundary } from './components/CrmErrorBoundary';
import { QuickPrintPreviewModal } from './components/QuickPrintPreviewModal';
import { RouteLoadingSkeleton } from './components/RouteLoadingSkeleton';
import { LoginScreen } from './components/LoginScreen';
import { GlobalSpotlight, openGlobalSpotlight } from './features/spotlight/GlobalSpotlight';
import {
  BOOT_EMERGENCY_BUTTON_DELAY_MS,
  resetTemporaryCachesPreservingOutbox,
  ZoneErrorBoundary,
} from './core/boot';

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
  const { route, applyGuardedRoute } = useAppRoute();
  const handoffs = useWorkspaceHandoffs();
  const { staff, stores, bootstrapping, authError, selectedStoreId, handleSelectStore,
    handleSignOut, hydrateSession, setBootstrapping } = useWorkspaceSession(applyGuardedRoute, handoffs.resetHandoffs);
  const {
    effectiveSection, effectiveStockSubView, handleSelectSection, handleOpenInventory,
  } = useSectionAccess(staff, bootstrapping, route, applyGuardedRoute);
  const [showEmergencyBootRecovery, setShowEmergencyBootRecovery] = useState(false);
  const [recoveringBoot, setRecoveringBoot] = useState(false);
  const {
    pendingStockAgeFilter, setPendingStockAgeFilter,
    pendingPosItem, setPendingPosItem,
    pendingPosCustomer, setPendingPosCustomer,
    pendingPreorderCheckout, setPendingPreorderCheckout,
    pendingRepairCustomer, setPendingRepairCustomer,
    pendingOpenRepairId, setPendingOpenRepairId,
    warrantyCheckerOpened, setWarrantyCheckerOpened,
    pendingWarrantyRepair, setPendingWarrantyRepair,
    pendingOpenReceipt, setPendingOpenReceipt,
    warrantyInitialCode, setWarrantyInitialCode,
    spotlightPreorderOpen, setSpotlightPreorderOpen,
    pendingOpenStockReceive, setPendingOpenStockReceive,
    pendingMarketReceive, setPendingMarketReceive,
    pendingSpotlightStockRowId, setPendingSpotlightStockRowId,
    pendingSpotlightStockSearch, setPendingSpotlightStockSearch,
    pendingOpenClientId, setPendingOpenClientId,
    pendingOpenCreateRepair, setPendingOpenCreateRepair,
  } = handoffs;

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

  const {
    handleNavigateToDeadStock, handleSendStockRowToPos, handleStartPosSaleForClient,
    handleStartRepairForClient, handleStartWarrantyRepair, handleOpenWarrantySaleReceipt,
    handleSendStockRowToRepair, handleOpenRepairOrder, handleIssuePreorderInPos,
  } = createWorkspaceActions(staff, stores, handleSelectStore, handleSelectSection, handoffs);

  return (
    <PermissionsProvider staff={staff} isLoading={bootstrapping}>
      <CrmAppShell
        staff={staff}
        stores={stores}
        selectedStoreId={selectedStoreId}
        onSelectStore={handleSelectStore}
        activeSection={effectiveSection}
        currentRoutePath={routePath({ section: effectiveSection, stockSubView: effectiveStockSubView })}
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
