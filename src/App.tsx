import { useCallback, useEffect, useState } from 'react';
import { Center, Loader, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Settings, Users, Wrench } from 'lucide-react';
import {
  canAccessSection,
  fetchStartupAuthContext,
  signOutStaff,
  supabase,
  useStores,
  type AppSectionKey,
  type PendingPosCartItem,
  type StaffProfile,
  type StockRow,
  type StorePoint,
} from './api';
import { CrmAppShell } from './components/CrmAppShell';
import { LoginScreen } from './components/LoginScreen';
import { PlaceholderScreen } from './components/PlaceholderScreen';
import { PosScreen } from './components/pos/PosScreen';
import { StockScreen } from './components/stock/StockScreen';
import { PrintingPage } from './pages/printing/PrintingPage';

const STORE_STORAGE_KEY = 'icase_point';

function readPersistedStoreId(): string | null {
  try {
    return localStorage.getItem(STORE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistStoreId(storeId: string): void {
  try {
    localStorage.setItem(STORE_STORAGE_KEY, storeId);
  } catch {
    // ignore storage errors
  }
}

export function App() {
  const queryClient = useQueryClient();
  const [bootstrapping, setBootstrapping] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [initialStores, setInitialStores] = useState<StorePoint[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(() => readPersistedStoreId());
  const [activeSection, setActiveSection] = useState<AppSectionKey>('pos');
  const [pendingPosItem, setPendingPosItem] = useState<PendingPosCartItem | null>(null);

  const resolveInitialSelection = useCallback((profile: StaffProfile, points: StorePoint[]) => {
    const saved = readPersistedStoreId();
    const assigned = profile.pointId;
    const preferred =
      profile.role === 'seller' && assigned
        ? assigned
        : (saved && points.some((p) => p.id === saved) ? saved : null) ||
          (assigned && points.some((p) => p.id === assigned) ? assigned : null) ||
          points[0]?.id ||
          null;

    if (preferred) {
      setSelectedStoreId(preferred);
      persistStoreId(preferred);
    }

    if (!canAccessSection(profile, 'pos')) {
      const fallbackOrder: AppSectionKey[] = ['stock', 'repairs', 'shifts', 'clients', 'settings'];
      const firstAllowed = fallbackOrder.find((key) => canAccessSection(profile, key));
      if (firstAllowed) setActiveSection(firstAllowed);
    } else {
      setActiveSection('pos');
    }
  }, []);

  const hydrateSession = useCallback(async () => {
    setBootstrapping(true);
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session?.user) {
        setStaff(null);
        setInitialStores([]);
        return;
      }
      const ctx = await fetchStartupAuthContext(data.session.user);
      setStaff(ctx.staff);
      setInitialStores(ctx.points);
      setAuthError(null);
      resolveInitialSelection(ctx.staff, ctx.points);
    } catch (err) {
      setStaff(null);
      setAuthError(err instanceof Error ? err.message : 'Ошибка проверки доступа');
    } finally {
      setBootstrapping(false);
    }
  }, [resolveInitialSelection]);

  useEffect(() => {
    void hydrateSession();

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session?.user) {
        setStaff(null);
        setInitialStores([]);
        queryClient.clear();
        return;
      }
      if (event === 'SIGNED_IN') {
        void hydrateSession();
      }
    });

    return () => {
      subscription.subscription.unsubscribe();
    };
  }, [hydrateSession, queryClient]);

  const storesQuery = useStores(initialStores);
  const stores = staff ? (storesQuery.data ?? initialStores) : [];

  const handleSelectStore = (storeId: string) => {
    setSelectedStoreId(storeId);
    persistStoreId(storeId);
  };

  const handleSignOut = async () => {
    await signOutStaff();
    setStaff(null);
    queryClient.clear();
  };

  if (bootstrapping) {
    return (
      <Center mih="100vh" style={{ backgroundColor: '#F8FAFC' }}>
        <Stack align="center" gap="xs">
          <Loader color="blue" size="md" />
          <Text size="sm" c="dimmed">
            Проверяем сессию и загружаем рабочее место…
          </Text>
        </Stack>
      </Center>
    );
  }

  if (!staff) {
    return <LoginScreen authError={authError} onSuccess={() => void hydrateSession()} />;
  }

  const handleSendStockRowToPos = (row: StockRow, currentStore: StorePoint | null) => {
    if (!canAccessSection(staff, 'pos')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к кассе',
        message: 'Ваша роль не предусматривает работу в разделе POS-кассы',
      });
      return;
    }

    // Проверяем соответствие склада позиции и кассового склада выбранной точки
    const matchingStore =
      stores.find((s) => s.cashWh === row.warehouseId) ||
      (row.pointId ? stores.find((s) => s.id === row.pointId) : undefined);

    if (matchingStore && currentStore?.id !== matchingStore.id) {
      const sellerLocked = Boolean(staff.role === 'seller' && staff.pointId);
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
      handleSelectStore(matchingStore.id);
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
    });
    setActiveSection('pos');
  };

  return (
    <CrmAppShell
      staff={staff}
      stores={stores}
      selectedStoreId={selectedStoreId}
      onSelectStore={handleSelectStore}
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      onSignOut={handleSignOut}
    >
      {({ currentStore, currentShift, onRequestOpenShift }) => {
        if (activeSection === 'pos' && canAccessSection(staff, 'pos')) {
          return (
            <PosScreen
              staff={staff}
              currentStore={currentStore}
              currentShift={currentShift}
              onRequestOpenShift={onRequestOpenShift}
              pendingPosItem={pendingPosItem}
              onConsumePendingPosItem={() => setPendingPosItem(null)}
            />
          );
        }

        if (activeSection === 'stock' && canAccessSection(staff, 'stock')) {
          return (
            <StockScreen
              staff={staff}
              currentStore={currentStore}
              onSendToPos={(row) => handleSendStockRowToPos(row, currentStore)}
            />
          );
        }

        if (activeSection === 'repairs') {
          return (
            <PlaceholderScreen
              title="Ремонты и сервисный центр"
              subtitle="Канбан-доска заказ-нарядов, согласование стоимости с клиентом и учёт запчастей."
              icon={<Wrench size={24} />}
              features={[
                'Приёмка устройств в ремонт с фотофиксацией и чек-листом',
                'Статусы диагностики, ожидания запчастей и готовности',
                'Онлайн-согласование сметы клиентом по ссылке',
                'Печать акта приёма и гарантийного талона',
              ]}
              currentStore={currentStore}
              onNavigatePrimary={() => setActiveSection('pos')}
            />
          );
        }

        if (activeSection === 'shifts') {
          return (
            <PlaceholderScreen
              title="Смены и кассовые операции"
              subtitle="Контроль наличности в денежном ящике, внесения, изъятия и Z-сверка при закрытии смены."
              icon={<ArrowLeftRight size={24} />}
              features={[
                'Открытие и закрытие смен с пересчётом фактической наличности',
                'Внесения размена и инкассация выручки',
                'История чеков и оформление возвратов по смене',
                'Сверка безналичных оплат (Карта / СБП)',
              ]}
              currentStore={currentStore}
              onNavigatePrimary={() => setActiveSection('pos')}
            />
          );
        }

        if (activeSection === 'printing' && canAccessSection(staff, 'printing')) {
          return <PrintingPage />;
        }

        if (activeSection === 'clients') {
          return (
            <PlaceholderScreen
              title="Клиенты и лояльность"
              subtitle="Единая база покупателей, история покупок и ремонтов, персональные скидки и бонусы."
              icon={<Users size={24} />}
              features={[
                'Мгновенный поиск по телефону и объединение дубликатов',
                'Полная история купленных IMEI, Trade-In и обращений в сервис',
                'Персональные скидки и бонусный баланс',
                'Предзаказы и лист ожидания дефицитных моделей',
              ]}
              currentStore={currentStore}
              onNavigatePrimary={() => setActiveSection('pos')}
            />
          );
        }

        return (
          <PlaceholderScreen
            title="Настройки системы"
            subtitle="Управление торговыми точками, складами, правами сотрудников и внешними интеграциями."
            icon={<Settings size={24} />}
            features={[
              'Торговые точки, склады кассы и сервисные склады',
              'Роли сотрудников и точечные ограничения доступа',
              'Синхронизация каталога и заказов с витриной Next.js / CMS',
              'Шаблоны печатных документов и кассовых чеков',
            ]}
            currentStore={currentStore}
            onNavigatePrimary={() => setActiveSection('pos')}
          />
        );
      }}
    </CrmAppShell>
  );
}
