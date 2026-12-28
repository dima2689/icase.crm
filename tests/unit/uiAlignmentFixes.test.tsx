import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfile, StorePoint } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import { CrmAppShell } from '../../src/components/CrmAppShell';
import { BulkReceivingModal } from '../../src/components/stock/BulkReceivingModal';
import { crmTheme } from '../../src/theme';

vi.mock('../../src/api/preorders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/preorders')>();
  return {
    ...actual,
    usePreorders: () =>
      useQuery({
        queryKey: ['test-ui-align-preorders'],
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
        queryKey: ['test-ui-align-shift'],
        queryFn: async () => null,
      }),
  };
});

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

const OWNER_WITH_ROLE_NAME: StaffProfile = {
  id: 'staff-owner-dup',
  email: 'owner@icase52.ru',
  fullName: 'Владелец',
  role: 'owner',
  pointId: 'pt-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const OWNER_WITH_PERSONAL_NAME: StaffProfile = {
  ...OWNER_WITH_ROLE_NAME,
  id: 'staff-owner-named',
  fullName: 'Дмитрий Петров',
};

function setMockDesktopViewport() {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: 1440,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: 900,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const maxEmMatch = /max-width:\s*([0-9.]+)em/i.exec(query);
    const minEmMatch = /min-width:\s*([0-9.]+)em/i.exec(query);
    let matches = false;
    if (maxEmMatch) {
      matches = 1440 <= Number(maxEmMatch[1]) * 16;
    } else if (minEmMatch) {
      matches = 1440 >= Number(minEmMatch[1]) * 16;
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

function renderWithProviders(ui: React.ReactElement, staff: StaffProfile = OWNER_WITH_PERSONAL_NAME) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
        <PermissionsProvider staff={staff} isLoading={false}>
          {ui}
        </PermissionsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

describe('UI Alignment & Header/Modal Visual Fixes', () => {
  beforeEach(() => {
    setMockDesktopViewport();
  });

  it('Шапка CRM: бейдж Онлайн рендерится чистым inline-flex контейнером с точкой 8×8 без Mantine variant="dot" наложения', () => {
    renderWithProviders(
      <CrmAppShell
        staff={OWNER_WITH_PERSONAL_NAME}
        stores={[TEST_STORE]}
        selectedStoreId={TEST_STORE.id}
        onSelectStore={vi.fn()}
        activeSection="stock"
        currentRoutePath="/stock"
        onSelectSection={vi.fn()}
        onSignOut={vi.fn(async () => undefined)}
      >
        {() => <div>Контент</div>}
      </CrmAppShell>,
      OWNER_WITH_PERSONAL_NAME,
    );

    const onlineBadge = screen.getByTestId('crm-online-status-badge');
    expect(onlineBadge.textContent).toBe('Онлайн');
    expect(onlineBadge.className).not.toContain('mantine-Badge-root');
    expect(onlineBadge.style.display).toBe('inline-flex');
    expect(onlineBadge.style.whiteSpace).toBe('nowrap');
  });

  it('Шапка CRM: не дублирует вторую строку роли, когда имя сотрудника совпадает с ролью («Владелец»)', () => {
    const { unmount } = renderWithProviders(
      <CrmAppShell
        staff={OWNER_WITH_ROLE_NAME}
        stores={[TEST_STORE]}
        selectedStoreId={TEST_STORE.id}
        onSelectStore={vi.fn()}
        activeSection="pos"
        currentRoutePath="/pos"
        onSelectSection={vi.fn()}
        onSignOut={vi.fn(async () => undefined)}
      >
        {() => <div>Контент</div>}
      </CrmAppShell>,
      OWNER_WITH_ROLE_NAME,
    );

    const dupProfile = screen.getByTestId('header-user-profile');
    expect(within(dupProfile).getAllByText('Владелец')).toHaveLength(1);
    unmount();

    renderWithProviders(
      <CrmAppShell
        staff={OWNER_WITH_PERSONAL_NAME}
        stores={[TEST_STORE]}
        selectedStoreId={TEST_STORE.id}
        onSelectStore={vi.fn()}
        activeSection="pos"
        currentRoutePath="/pos"
        onSelectSection={vi.fn()}
        onSignOut={vi.fn(async () => undefined)}
      >
        {() => <div>Контент</div>}
      </CrmAppShell>,
      OWNER_WITH_PERSONAL_NAME,
    );

    const namedProfile = screen.getByTestId('header-user-profile');
    expect(within(namedProfile).getByText('Дмитрий Петров')).toBeTruthy();
    expect(within(namedProfile).getByText('Владелец')).toBeTruthy();
  });

  it('Модалка «Приёмка товара»: сканер и «Камера» стоят в одной строке nowrap, кнопка «Создать» без двойного плюса', () => {
    renderWithProviders(
      <BulkReceivingModal
        opened
        onClose={() => undefined}
        staff={OWNER_WITH_PERSONAL_NAME}
        currentStore={TEST_STORE}
        defaultWarehouseId="wh-soyuz-retail"
        warehouses={[
          {
            id: 'wh-soyuz-retail',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            pointId: 'pt-soyuz',
            pointName: 'ТЦ Союз',
          },
        ]}
        categories={[
          { id: 'cat-1', name: 'iPhone', parentId: null, isDevice: true, isUsed: false },
        ]}
        suppliers={[]}
        existingProducts={[]}
        existingRows={[]}
        activeImeis={[]}
      />,
      OWNER_WITH_PERSONAL_NAME,
    );

    const scannerRow = screen.getByTestId('receive-scanner-bar-row');
    expect(within(scannerRow).getByTestId('smart-box-scan-input')).toBeTruthy();
    const cameraBtn = within(scannerRow).getByTestId('receive-camera-scan-btn');
    expect(cameraBtn.textContent).toBe('Камера');

    const createModelBtn = screen.getByTestId('quick-create-model-btn');
    expect(createModelBtn.textContent).toBe('Создать');
    expect(createModelBtn.textContent).not.toContain('+');
  });
});
