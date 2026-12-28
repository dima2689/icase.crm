import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPreorderSaleLookup,
  resolveSalePreorderFoldedDepositKopeks,
} from '../../src/api/clients';
import { encodePreorderNote } from '../../src/api/preorders';
import type { StaffProfile, StorePoint } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import { CrmAppShell } from '../../src/components/CrmAppShell';
import { CashOutModal } from '../../src/features/shifts/CashOutModal';
import { DailySummaryPage } from '../../src/pages/dashboard/DailySummaryPage';
import { crmTheme } from '../../src/theme';
import {
  canonicalCategoryMergeKey,
  normalizeCatalogCategoryLabel,
} from '../../src/utils/categoryLabel';
import { fromKopeks, toKopeks } from '../../src/utils/format';

vi.mock('../../src/api/preorders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/preorders')>();
  return {
    ...actual,
    usePreorders: () =>
      useQuery({
        queryKey: ['qa-fix-preorders'],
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
        queryKey: ['qa-fix-shift'],
        queryFn: async () => ({
          id: 'sh-17',
          num: 'С-17',
          pointId: 'pt-soyuz',
          openedAt: '2026-12-28T09:34:00Z',
          openedBy: 'staff-owner',
          openingCash: 0,
          status: 'open' as const,
        }),
      }),
  };
});

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner',
  email: 'owner@icase52.ru',
  fullName: 'Владелец',
  role: 'owner',
  pointId: 'pt-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const STORE_SOYUZ: StorePoint = {
  id: 'pt-soyuz',
  name: 'ТЦ СОЮЗ',
  address: 'Дзержинск',
  phone: '+79990001122',
  cashWh: 'wh-soyuz',
  serviceWh: 'wh-service',
  singleShop: false,
  sort: 1,
  isActive: true,
};

function setMobileViewport() {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: 375,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: 667,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const maxEmMatch = /max-width:\s*([0-9.]+)em/i.exec(query);
    const minEmMatch = /min-width:\s*([0-9.]+)em/i.exec(query);
    let matches = false;
    if (maxEmMatch) {
      matches = 375 <= Number(maxEmMatch[1]) * 16;
    } else if (minEmMatch) {
      matches = 375 >= Number(minEmMatch[1]) * 16;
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

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
        <PermissionsProvider staff={OWNER_STAFF} isLoading={false}>
          {ui}
        </PermissionsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

describe('Регрессионные тесты по 4 дефектам живого QA-обхода (V20261228-996BEAB)', () => {
  it('1. Клиенты (Сумма покупок базы): восстанавливает 100%-ю и частичную предоплату предзаказа в чеках create_pos_sale_once без двойного учёта в preorder_sell', () => {
    const notePathB = encodePreorderNote('', {
      fulfilledSaleId: 'sale-5019',
      fulfilledSaleNum: 'П-5019',
    });

    const lookup = buildPreorderSaleLookup(
      [
        {
          id: 'po-1006',
          num: 'ПЗ-1006',
          customer_id: 'cust-artem',
          price: 119990,
          status: 'waiting',
          sale_id: null,
          note: notePathB,
        },
        {
          id: 'po-1007',
          num: 'ПЗ-1007',
          customer_id: 'cust-dmitry',
          price: 100000,
          status: 'waiting',
          sale_id: null,
          note: '',
        },
        {
          id: 'po-1005',
          num: 'ПЗ-1005',
          customer_id: 'cust-rpc',
          price: 89990,
          status: 'done',
          sale_id: 'sale-rpc-full',
          note: '',
        },
      ],
      [
        { ref: 'ПЗ-1006', type: 'prepay', amount: 119990 },
        { ref: 'ПЗ-1007', type: 'prepay', amount: 30000 },
        { ref: 'ПЗ-1005', type: 'prepay', amount: 89990 },
      ],
    );

    // Сценарий Артёма (Чек П-5019, 100% предоплата свёрнута в line_discount -> sales.total = 0 ₽)
    const artemRes = resolveSalePreorderFoldedDepositKopeks({
      saleId: 'sale-5019',
      saleNum: 'П-5019',
      saleTotalKopeks: 0,
      saleItems: [
        {
          name: 'Samsung Galaxy s26 Ultra 256Gb Black (Предзаказ №ПЗ-1006)',
          price: 119990,
          line_discount: 119990,
        },
      ],
      lookup,
    });
    expect(fromKopeks(artemRes.foldedDepositKopeks)).toBe(119990);

    // Сценарий частичной предоплаты 30 000 ₽ + доплата 70 000 ₽ на кассе (матч по названию позиции Предзаказ №ПЗ-1007)
    const partialRes = resolveSalePreorderFoldedDepositKopeks({
      saleId: 'sale-partial',
      saleNum: 'П-5020',
      saleTotalKopeks: toKopeks(70000),
      saleItems: [
        {
          name: 'iPhone 17 Pro 256GB (Предзаказ №ПЗ-1007)',
          price: 100000,
          line_discount: 30000,
        },
      ],
      lookup,
    });
    expect(fromKopeks(toKopeks(70000) + partialRes.foldedDepositKopeks)).toBe(100000);

    // Сценарий штатного RPC preorder_sell (sales.total уже равен полной цене 89 990 ₽, line_discount = 0) — 0 двойного учёта
    const rpcRes = resolveSalePreorderFoldedDepositKopeks({
      saleId: 'sale-rpc-full',
      saleNum: 'П-5010',
      saleTotalKopeks: toKopeks(89990),
      saleItems: [{ name: 'iPhone 16 128GB', price: 89990, line_discount: 0 }],
      lookup,
    });
    expect(rpcRes.foldedDepositKopeks).toBe(0);

    // Обычная розничная продажа со скидкой без предзаказа — скидка не трогается
    const regularSale = resolveSalePreorderFoldedDepositKopeks({
      saleId: 'sale-regular',
      saleNum: 'П-5039',
      saleTotalKopeks: toKopeks(25000),
      saleItems: [{ name: 'Apple Watch Ultra 2', price: 27000, line_discount: 2000 }],
      lookup,
    });
    expect(regularSale.foldedDepositKopeks).toBe(0);
  });

  it('2. Категории POS и Склада: исправляет опечатку «Акссесуары» -> «Аксессуары» и склеивает дублирующиеся категории по каноническому ключу', () => {
    expect(normalizeCatalogCategoryLabel('Акссесуары')).toBe('Аксессуары');
    expect(normalizeCatalogCategoryLabel('  акссесуары  ')).toBe('аксессуары');
    expect(normalizeCatalogCategoryLabel('Аксесуары')).toBe('Аксессуары');
    expect(normalizeCatalogCategoryLabel('iPhone 17 Pro Max')).toBe('iPhone 17 Pro Max');

    expect(canonicalCategoryMergeKey('Акссесуары')).toBe(canonicalCategoryMergeKey('Аксессуары'));
    expect(canonicalCategoryMergeKey('iPhone')).toBe(canonicalCategoryMergeKey('  iphone '));
  });

  it('3. Мобильное меню AppShell.Navbar (375×667): позиционировано строго от --app-shell-header-offset с безопасным верхним отступом списка разделов >= 12px', () => {
    setMobileViewport();
    renderWithProviders(
      <CrmAppShell
        staff={OWNER_STAFF}
        stores={[STORE_SOYUZ]}
        selectedStoreId={STORE_SOYUZ.id}
        onSelectStore={vi.fn()}
        activeSection="pos"
        currentRoutePath="/pos"
        onSelectSection={vi.fn()}
        onSignOut={vi.fn(async () => undefined)}
      >
        {() => <div>Контент POS</div>}
      </CrmAppShell>,
    );

    const navbar = screen.getByTestId('crm-app-navbar');
    expect(navbar.style.top).toContain('--app-shell-header-offset');

    const firstLink = screen.getByTestId('sidebar-nav-link-pos');
    const stackEl = firstLink.parentElement;
    expect(stackEl).toBeTruthy();
    expect(stackEl?.style.paddingTop).toBe('calc(0.75rem * var(--mantine-scale))');
  });

  it('4. Модалка CashOutModal на мобильном (375×667): кнопка «Провести инкассацию» получает flex: 1 1 auto, а «Отмена» — flex: 0 0 auto без сжатия пополам', () => {
    setMobileViewport();
    renderWithProviders(
      <CashOutModal
        opened
        onClose={vi.fn()}
        store={STORE_SOYUZ}
        shift={{
          id: 'sh-17',
          num: 'С-17',
          pointId: 'pt-soyuz',
          openedAt: '2026-12-28T09:34:00Z',
          openedBy: 'staff-owner',
          openingCash: 0,
          status: 'open',
        }}
        currentDrawerCash={173890}
        initialType="encashment"
      />,
    );

    const cancelBtn = screen.getByRole('button', { name: 'Отмена' });
    const submitBtn = screen.getByRole('button', { name: 'Провести инкассацию' });

    expect(cancelBtn.style.flex).toBe('0 0 auto');
    expect(submitBtn.style.flex).toBe('1 1 auto');
    expect(submitBtn.textContent).toBe('Провести инкассацию');
  });

  it('5. Сводка дня (/summary) на мобильном (375×667): все 4 заголовка KPI-карточек (включая «Наличные в кассе») рендерятся без lineClamp-обрезки', () => {
    setMobileViewport();
    renderWithProviders(
      <DailySummaryPage
        staff={OWNER_STAFF}
        stores={[STORE_SOYUZ]}
        currentStore={STORE_SOYUZ}
        currentShift={{
          id: 'sh-17',
          num: 'С-17',
          pointId: 'pt-soyuz',
          openedAt: '2026-12-28T09:34:00Z',
          openedBy: 'staff-owner',
          openingCash: 0,
          status: 'open',
        }}
        onSelectStore={vi.fn()}
        onRequestOpenShift={vi.fn()}
        onOpenPos={vi.fn()}
        onOpenStockReceive={vi.fn()}
        onOpenWarrantyChecker={vi.fn()}
        onIssuePreorderInPos={vi.fn()}
        onOpenRepairOrder={vi.fn()}
        onOpenStockItem={vi.fn()}
      />,
    );

    for (const heading of [
      'Выручка сегодня',
      'Чеки сегодня',
      'Наличные в кассе',
      'Горящие задачи',
    ]) {
      const el = screen.getByText(heading);
      expect(el).toBeTruthy();
      expect(el.getAttribute('data-line-clamp')).toBeNull();
      expect(el.style.WebkitLineClamp || '').toBe('');
    }
  });
});
