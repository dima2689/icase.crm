import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSectionKey, StaffProfile, StorePoint } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import {
  CrmAppShell,
  isNavSectionActive,
  NAV_SECTIONS,
  normalizeNavRoutePath,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  sidebarCollapsedSlot,
} from '../../src/components/CrmAppShell';
import { crmTheme } from '../../src/theme';

vi.mock('../../src/api/preorders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/preorders')>();
  return {
    ...actual,
    usePreorders: () =>
      useQuery({
        queryKey: ['test-nav-preorders'],
        queryFn: async () => [],
      }),
  };
});

vi.mock('../../src/api/shifts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/shifts')>();
  return {
    ...actual,
    useCurrentShift: () =>
      useQuery({
        queryKey: ['test-nav-shift'],
        queryFn: async () => ({
          id: 'sh-17',
          num: 'С-17',
          pointId: 'pt-soyuz',
          openedAt: '2026-12-28T08:00:00Z',
          openedBy: 'staff-owner-nav',
          openingCash: 5000,
          status: 'open' as const,
        }),
      }),
  };
});

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner-nav',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'pt-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const SELLER_STAFF: StaffProfile = {
  id: 'staff-seller-nav',
  email: 'seller@icase52.ru',
  fullName: 'Иван Продавец',
  role: 'seller',
  pointId: 'pt-soyuz',
  phone: '+79990003344',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const TEST_STORE: StorePoint = {
  id: 'pt-soyuz',
  name: 'ТЦ Союз',
  address: 'Дзержинск, пр-т Циолковского, 76',
  phone: '+79990001122',
  cashWh: 'wh-soyuz-retail',
  serviceWh: 'wh-soyuz-service',
  singleShop: false,
  sort: 1,
  isActive: true,
};

function setMockViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const maxEmMatch = /max-width:\s*([0-9.]+)em/i.exec(query);
    const minEmMatch = /min-width:\s*([0-9.]+)em/i.exec(query);
    let matches = false;
    if (maxEmMatch) {
      matches = width <= Number(maxEmMatch[1]) * 16;
    } else if (minEmMatch) {
      matches = width >= Number(minEmMatch[1]) * 16;
    }
    return {
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });
}

function renderShell(options: {
  staff?: StaffProfile;
  activeSection?: AppSectionKey;
  currentRoutePath?: string;
  onSelectSection?: (sec: AppSectionKey) => void;
}) {
  const staff = options.staff ?? OWNER_STAFF;
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onSelectSection = options.onSelectSection ?? vi.fn();

  const view = render(
    <QueryClientProvider client={qc}>
      <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
        <PermissionsProvider staff={staff} isLoading={false}>
          <CrmAppShell
            staff={staff}
            stores={[TEST_STORE]}
            selectedStoreId={TEST_STORE.id}
            onSelectStore={vi.fn()}
            activeSection={options.activeSection ?? 'pos'}
            currentRoutePath={options.currentRoutePath ?? `/${options.activeSection ?? 'pos'}`}
            onSelectSection={onSelectSection}
            onSignOut={vi.fn(async () => undefined)}
          >
            {() => (<div data-testid="shell-main-view">Рабочая область</div>) as React.ReactNode}
          </CrmAppShell>
        </PermissionsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

  return { ...view, onSelectSection };
}

describe('Боковое меню навигации AppShell.Navbar (отсутствие дублей с шапкой, ScrollArea minHeight: 0, RBAC и мобильный режим)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    sidebarCollapsedSlot.write(false);
    window.history.replaceState({}, '', '/#pos');
    setMockViewport(1280, 650);
  });

  it('1. Нет дублирующегося футера (смены, статуса Онлайн, профиля, кнопки Выйти) в сайдбаре, вся высота отдана ScrollArea с minHeight: 0, а «Касса (POS)» строго первая', async () => {
    expect(NAV_SECTIONS[0]?.key).toBe('pos');

    renderShell({ staff: OWNER_STAFF, activeSection: 'pos', currentRoutePath: '/pos' });

    const navbar = screen.getByTestId('crm-app-navbar');
    const topSection = screen.getByTestId('sidebar-top-section');
    const scrollSection = screen.getByTestId('sidebar-nav-scroll');

    expect(navbar.className).toContain('crm-app-navbar');
    expect(topSection.style.flexShrink).toBe('0');
    expect(scrollSection.className).toContain('crm-app-navbar-scroll');
    expect(scrollSection.className).toContain('mantine-ScrollArea-root');
    expect(['0', '0px']).toContain(scrollSection.style.minHeight);
    expect(scrollSection.querySelector('.mantine-ScrollArea-viewport')).toBeTruthy();

    // Нижний футер и дубли точки/смены/онлайна/профиля/выхода удалены из AppShell.Navbar (живут только в AppShell.Header)
    expect(screen.queryByTestId('sidebar-bottom-section')).toBeNull();
    expect(screen.queryByTestId('sidebar-logout-btn')).toBeNull();
    expect(within(navbar).queryByText(/ТЦ Союз/i)).toBeNull();
    expect(within(navbar).queryByText(/Дмитрий Владелец/i)).toBeNull();
    expect(within(navbar).queryByText('Онлайн')).toBeNull();
    expect(within(navbar).queryByText(/С-17/i)).toBeNull();

    // В верхней шапке AppShell.Header профиль, статус Онлайн, смена и выход остаются на месте
    expect(screen.getByTestId('header-user-profile')).toHaveTextContent('Дмитрий Владелец');
    expect(screen.getByTestId('crm-online-status-badge')).toHaveTextContent('Онлайн');
    await waitFor(() => {
      expect(document.querySelector('header')?.textContent).toContain('№С-17');
    });

    // Порядок пунктов: первый пункт в навигации — строго «Касса (POS)» (/pos), под owner доступны все 13 пунктов вплоть до «Настройки»
    const navLinks = Array.from(
      scrollSection.querySelectorAll<HTMLAnchorElement>('[data-testid^="sidebar-nav-link-"]'),
    );
    expect(navLinks).toHaveLength(14);
    expect(navLinks[0]?.getAttribute('data-testid')).toBe('sidebar-nav-link-pos');
    expect(navLinks[0]).toHaveTextContent('Касса (POS)');
    expect(navLinks[1]?.getAttribute('data-testid')).toBe('sidebar-nav-link-summary');
    expect(navLinks[8]?.getAttribute('data-testid')).toBe('sidebar-nav-link-telegram-bot');
    expect(navLinks[9]?.getAttribute('data-testid')).toBe('sidebar-nav-link-tradein-bot');
    expect(navLinks[12]?.getAttribute('data-testid')).toBe('sidebar-nav-link-help');
    expect(navLinks[13]?.getAttribute('data-testid')).toBe('sidebar-nav-link-settings');
  });

  it('2. RBAC через usePermissions(): под owner видны все 13 пунктов (включая Telegram-бот и Trade-in · бот), под seller и manager закрытые разделы скрыты', () => {
    const { unmount } = renderShell({ staff: OWNER_STAFF });
    expect(screen.getByTestId('sidebar-nav-link-analytics')).toBeTruthy();
    expect(screen.getByTestId('sidebar-nav-link-price-monitor')).toBeTruthy();
    expect(screen.getByTestId('sidebar-nav-link-telegram-bot')).toBeTruthy();
    expect(screen.getByTestId('sidebar-nav-link-tradein-bot')).toBeTruthy();
    expect(screen.getByTestId('sidebar-nav-link-settings')).toBeTruthy();
    unmount();

    const managerRender = renderShell({ staff: { ...OWNER_STAFF, id: 'staff-mgr-nav', role: 'manager' } });
    expect(screen.getByTestId('sidebar-nav-link-analytics')).toBeTruthy();
    expect(screen.queryByTestId('sidebar-nav-link-telegram-bot')).toBeNull();
    expect(screen.queryByTestId('sidebar-nav-link-tradein-bot')).toBeNull();
    managerRender.unmount();

    renderShell({ staff: SELLER_STAFF });
    expect(screen.getByTestId('sidebar-nav-link-pos')).toBeTruthy();
    expect(screen.getByTestId('sidebar-nav-link-stock')).toBeTruthy();
    expect(screen.queryByTestId('sidebar-nav-link-analytics')).toBeNull();
    expect(screen.queryByTestId('sidebar-nav-link-price-monitor')).toBeNull();
    expect(screen.queryByTestId('sidebar-nav-link-telegram-bot')).toBeNull();
    expect(screen.queryByTestId('sidebar-nav-link-tradein-bot')).toBeNull();
    expect(screen.queryByTestId('sidebar-nav-link-settings')).toBeNull();
  });

  it('3. Корректная подсветка active: / и /pos подсвечивают только «Кассу», а вложенный /stock/inventory подсвечивает «Склад»', () => {
    expect(normalizeNavRoutePath('/')).toBe('/pos');
    expect(normalizeNavRoutePath('/#stock/inventory?item=123')).toBe('/stock/inventory');
    expect(normalizeNavRoutePath('/print')).toBe('/printing');
    expect(normalizeNavRoutePath('/tg-bot')).toBe('/telegram-bot');
    expect(normalizeNavRoutePath('/tradein')).toBe('/tradein-bot');

    expect(isNavSectionActive('pos', '/')).toBe(true);
    expect(isNavSectionActive('summary', '/')).toBe(false);
    expect(isNavSectionActive('stock', '/pos')).toBe(false);
    expect(isNavSectionActive('stock', '/stock/inventory')).toBe(true);
    expect(isNavSectionActive('pos', '/stock/inventory')).toBe(false);

    const { onSelectSection } = renderShell({
      staff: OWNER_STAFF,
      activeSection: 'stock',
      currentRoutePath: '/stock/inventory',
    });

    const stockLink = screen.getByTestId('sidebar-nav-link-stock');
    const posLink = screen.getByTestId('sidebar-nav-link-pos');
    expect(stockLink.getAttribute('aria-current')).toBe('page');
    expect(posLink.getAttribute('aria-current')).toBeNull();

    // Клик по «Складу» из вложенного подроута /stock/inventory возвращает в основной список /stock
    fireEvent.click(stockLink);
    expect(onSelectSection).toHaveBeenCalledWith('stock');
  });

  it('4. Мобильный режим 375×667: нет дубля «ТЦ Союз» и второго крестика X внутри меню, Burger >= 40×40, автозакрытие по клику/фону/Esc и сохранение ?item=ID', async () => {
    setMockViewport(375, 667);
    window.history.replaceState({}, '', '/?item=unit-keep-77#stock');

    const onSelectSection = vi.fn();
    renderShell({
      staff: OWNER_STAFF,
      activeSection: 'stock',
      currentRoutePath: '/stock',
      onSelectSection,
    });

    const burger = screen.getByTestId('crm-mobile-burger');
    expect(Number.parseInt(burger.style.minWidth, 10)).toBeGreaterThanOrEqual(40);
    expect(Number.parseInt(burger.style.minHeight, 10)).toBeGreaterThanOrEqual(40);
    expect(burger.getAttribute('aria-expanded')).toBe('false');

    // 1. Открываем мобильное меню: внутри него НЕТ верхней шапки с «ТЦ Союз», НЕТ второго крестика X и НЕТ нижнего футера
    fireEvent.click(burger);
    expect(burger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('crm-mobile-navbar-backdrop')).toBeTruthy();

    const navbar = screen.getByTestId('crm-app-navbar');
    expect(screen.queryByTestId('sidebar-top-section')).toBeNull();
    expect(screen.queryByTestId('sidebar-mobile-close-btn')).toBeNull();
    expect(screen.queryByTestId('sidebar-bottom-section')).toBeNull();
    expect(within(navbar).queryByText(/ТЦ Союз/i)).toBeNull();

    // Клик по уже активному пункту «Склад» закрывает меню, сохраняя ?item=unit-keep-77
    fireEvent.click(screen.getByTestId('sidebar-nav-link-stock'));
    expect(onSelectSection).not.toHaveBeenCalled();
    expect(window.location.search).toContain('item=unit-keep-77');
    await waitFor(() => {
      expect(screen.queryByTestId('crm-mobile-navbar-backdrop')).toBeNull();
      expect(burger.getAttribute('aria-expanded')).toBe('false');
    });

    // 2. Открываем меню и кликаем по другому разделу («Настройки») -> вызывает переход и мгновенно закрывает меню
    fireEvent.click(burger);
    expect(screen.getByTestId('crm-mobile-navbar-backdrop')).toBeTruthy();
    fireEvent.click(screen.getByTestId('sidebar-nav-link-settings'));
    expect(onSelectSection).toHaveBeenCalledWith('settings');
    await waitFor(() => {
      expect(screen.queryByTestId('crm-mobile-navbar-backdrop')).toBeNull();
    });

    // 3. Закрытие по клику на затемнённый backdrop и по клавише Escape
    fireEvent.click(burger);
    fireEvent.click(screen.getByTestId('crm-mobile-navbar-backdrop'));
    expect(screen.queryByTestId('crm-mobile-navbar-backdrop')).toBeNull();

    fireEvent.click(burger);
    expect(screen.getByTestId('crm-mobile-navbar-backdrop')).toBeTruthy();
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByTestId('crm-mobile-navbar-backdrop')).toBeNull();
  });

  it('5. Десктопное сворачивание в иконки (Rail mode): сохраняет состояние в createStorageSlot (crm_sidebar_collapsed_v1)', () => {
    setMockViewport(1280, 800);
    renderShell({ staff: OWNER_STAFF, activeSection: 'pos', currentRoutePath: '/pos' });

    const toggleBtn = screen.getByTestId('sidebar-collapse-toggle');
    expect(screen.getByText('Разделы CRM')).toBeTruthy();

    fireEvent.click(toggleBtn);

    const rawStored = JSON.parse(
      window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) || '{}',
    ) as { __v?: number; data?: boolean };
    expect(rawStored.__v).toBe(1);
    expect(rawStored.data).toBe(true);
    expect(screen.queryByText('Разделы CRM')).toBeNull();
    expect(screen.getByTestId('sidebar-nav-link-pos').getAttribute('aria-label')).toBe(
      'Касса (POS)',
    );

    // Повторный клик разворачивает меню обратно
    fireEvent.click(screen.getByTestId('sidebar-collapse-toggle'));
    const restored = JSON.parse(
      window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) || '{}',
    ) as { __v?: number; data?: boolean };
    expect(restored.data).toBe(false);
    expect(screen.getByText('Разделы CRM')).toBeTruthy();
  });

  it('6. Смысловая группировка левого меню (Торговля, Сервис, Управление): подзаголовки адаптивны к RBAC, мобильному 375×667 и Rail-режиму', () => {
    setMockViewport(1280, 800);
    const ownerView = renderShell({ staff: OWNER_STAFF, activeSection: 'pos', currentRoutePath: '/pos' });

    expect(screen.getByTestId('sidebar-group-heading-retail')).toHaveTextContent('Торговля');
    expect(screen.getByTestId('sidebar-group-heading-service')).toHaveTextContent('Сервис');
    expect(screen.getByTestId('sidebar-group-heading-management')).toHaveTextContent('Управление');

    // В Rail-режиме текстовые заголовки скрываются, вместо них появляются компактные разделители
    fireEvent.click(screen.getByTestId('sidebar-collapse-toggle'));
    expect(screen.queryByTestId('sidebar-group-heading-retail')).toBeNull();
    expect(screen.queryByTestId('sidebar-group-heading-service')).toBeNull();
    expect(screen.queryByTestId('sidebar-group-heading-management')).toBeNull();
    expect(screen.getByTestId('sidebar-rail-divider-service')).toBeTruthy();
    expect(screen.getByTestId('sidebar-rail-divider-management')).toBeTruthy();

    sidebarCollapsedSlot.write(false);
    ownerView.unmount();

    // Если у сотрудника через RBAC закрыты все пункты блока «Управление» (включая Инструкции и Шаблоны), пустой заголовок не висит
    const restrictedSeller: StaffProfile = {
      ...SELLER_STAFF,
      deniedAccess: ['view:printing', 'view:help'],
    };
    const sellerView = renderShell({ staff: restrictedSeller });
    expect(screen.getByTestId('sidebar-group-heading-retail')).toHaveTextContent('Торговля');
    expect(screen.getByTestId('sidebar-group-heading-service')).toHaveTextContent('Сервис');
    expect(screen.queryByTestId('sidebar-group-heading-management')).toBeNull();
    sellerView.unmount();
  });
});
