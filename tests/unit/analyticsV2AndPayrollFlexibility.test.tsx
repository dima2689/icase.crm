import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultAnalyticsSettings,
  formatReceiptsCountRu,
  formatRepairsCountRu,
  formatShiftsCountRu,
  loadStoredAnalyticsSettings,
  pluralizeRu,
  sanitizeAnalyticsSettings,
  saveStoredAnalyticsSettings,
} from '../../src/services/analytics/analyticsSettings';
import {
  createDefaultPayrollRules,
  sanitizePayrollRules,
  upsertPeriodAdjustment,
} from '../../src/services/analytics/payrollRules';
import {
  calculatePayroll,
  type PayrollReceiptInput,
  type PayrollShiftInput,
} from '../../src/services/analytics/calculatePayroll';
import {
  getPeriodWindow,
  getPreviousPeriodWindow,
} from '../../src/api/analytics';
import { PayrollTab } from '../../src/pages/analytics/PayrollTab';
import { AnalyticsPage } from '../../src/pages/analytics/AnalyticsPage';
import { supabase } from '../../src/api/client';
import type { StaffProfile } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';

vi.mock('../../src/services/cloudConfigSync', () => ({
  pushCloudUiSetting: vi.fn(),
}));

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner-1',
  email: 'owner@icase52.ru',
  fullName: 'Владелец',
  role: 'owner',
  pointId: null,
  phone: '+79001112233',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

describe('Analytics 2.0 & Flexible Payroll Suite', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('pluralizeRu correctly inflects Russian nouns for shifts, receipts, and repairs', () => {
    expect(formatShiftsCountRu(1)).toBe('1 смена');
    expect(formatShiftsCountRu(2)).toBe('2 смены');
    expect(formatShiftsCountRu(5)).toBe('5 смен');
    expect(formatShiftsCountRu(11)).toBe('11 смен');
    expect(formatShiftsCountRu(14)).toBe('14 смен');
    expect(formatShiftsCountRu(21)).toBe('21 смена');
    expect(formatReceiptsCountRu(1)).toBe('1 чек');
    expect(formatReceiptsCountRu(34)).toBe('34 чека');
    expect(formatReceiptsCountRu(36)).toBe('36 чеков');
    expect(formatRepairsCountRu(1)).toBe('1 ремонт');
    expect(formatRepairsCountRu(3)).toBe('3 ремонта');
    expect(pluralizeRu(0, 'смена', 'смены', 'смен')).toBe('смен');
  });

  it('sanitizes and persists AnalyticsSettingsConfig with Dead Stock guardrails and OPEX items', () => {
    const defaults = createDefaultAnalyticsSettings();
    expect(defaults.zeroCostMode).toBe('auto_fallback');
    expect(defaults.widgets.showPnlBlock).toBe(true);
    expect(defaults.widgets.showTopProductsAbc).toBe(true);

    const sanitized = sanitizeAnalyticsSettings({
      monthlyRevenueTargetRub: 2_400_000,
      targetMarginPct: 25,
      deadStockWarnDays: 45,
      deadStockCritDays: 30, // must auto-clamp above warnDays
      cardAcquiringPct: 2.1,
      sbpAcquiringPct: 0.4,
      zeroCostMode: 'strict_exclude',
      fixedMonthlyExpenses: [
        { id: 'rent', name: 'Аренда ТЦ Союз', monthlyAmountRub: 60_000, enabled: true },
        { id: 'empty', name: '   ', monthlyAmountRub: 10_000, enabled: true },
      ],
      widgets: {
        showPnlBlock: true,
        showTopProductsAbc: false,
      },
    });

    expect(sanitized.deadStockWarnDays).toBe(45);
    expect(sanitized.deadStockCritDays).toBeGreaterThan(45);
    expect(sanitized.zeroCostMode).toBe('strict_exclude');
    expect(sanitized.fixedMonthlyExpenses).toHaveLength(1);
    expect(sanitized.fixedMonthlyExpenses[0].name).toBe('Аренда ТЦ Союз');
    expect(sanitized.widgets.showTopProductsAbc).toBe(false);
    expect(sanitized.widgets.showDynamicsChart).toBe(true);

    saveStoredAnalyticsSettings(sanitized);
    const loaded = loadStoredAnalyticsSettings();
    expect(loaded.monthlyRevenueTargetRub).toBe(2_400_000);
    expect(loaded.fixedMonthlyExpenses[0].monthlyAmountRub).toBe(60_000);
  });

  it('computes custom date windows (including reversed from > to) and matching previous windows', () => {
    const refNow = new Date(2026, 11, 29, 15, 0, 0);
    const customWin = getPeriodWindow(
      'custom',
      { from: '2026-12-25', to: '2026-12-20' }, // reversed order
      refNow,
    );
    expect(customWin.daysCount).toBe(6);
    expect(customWin.periodKey).toBe('custom:2026-12-20..2026-12-25');
    expect(customWin.rangeLabel).toBe('20.12.2026 — 25.12.2026');

    const prevWin = getPreviousPeriodWindow(customWin);
    expect(prevWin.daysCount).toBe(6);
    expect(prevWin.rangeLabel).toBe('14.12.2026 — 19.12.2026');
  });

  it('calculates flexible payroll: Owner exclusion toggle, per-staff custom shift/multiplier rates, and store plan bonus', () => {
    const receipts: PayrollReceiptInput[] = [
      {
        id: 'sale-1',
        num: 'П-5041',
        sourceType: 'sale',
        createdAt: '2026-12-29T10:00:00.000Z',
        pointId: 'pt-1',
        pointName: 'тц союз',
        sellerId: 'staff-owner-1',
        sellerName: 'Владелец',
        isOwnerAccount: true,
        grossTotal: 783_690,
        returnedTotal: 0,
        items: [
          {
            id: 'line-1',
            name: 'iPhone 16 Pro 256GB',
            category: 'new_devices',
            qty: 10,
            returnedQty: 0,
            grossRevenue: 783_690,
            returnedRevenue: 0,
            unitCost: 65_000,
          },
        ],
      },
      {
        id: 'rep-1',
        num: 'Р-1009',
        sourceType: 'repair',
        createdAt: '2026-12-28T14:00:00.000Z',
        pointId: 'pt-1',
        pointName: 'тц союз',
        sellerId: 'staff-master-1',
        sellerName: 'Мастер сервиса',
        isOwnerAccount: false,
        grossTotal: 7_000,
        returnedTotal: 0,
        items: [
          {
            id: 'rep-line-1',
            name: 'Ремонт: iPhone 13 замена дисплея',
            category: 'repairs',
            qty: 1,
            returnedQty: 0,
            grossRevenue: 7_000,
            returnedRevenue: 0,
            unitCost: 2_000,
          },
        ],
      },
    ];

    const shifts: PayrollShiftInput[] = [
      {
        id: 'sh-1',
        num: 'С-101',
        pointId: 'pt-1',
        pointName: 'тц союз',
        openedAt: '2026-12-29T09:00:00.000Z',
        closedAt: null,
        status: 'open',
        staffId: 'staff-owner-1',
        staffName: 'Владелец',
        isOwnerAccount: true,
      },
    ];

    // 1. По умолчанию Владелец включён
    const baseRules = createDefaultPayrollRules();
    const resWithOwner = calculatePayroll({
      receipts,
      shifts,
      rules: baseRules,
      adjustments: {},
      periodKey: 'month:2026-12',
      daysCount: 29,
      storeNetRevenueOverride: 790_690,
    });

    expect(resWithOwner.totals.sellersCount).toBe(2);
    expect(resWithOwner.totals.excludedSellersCount).toBe(0);
    // Владелец: 1 смена (2000) + 10 новых устройств * 500 = 7000; Мастер: 1 выход по чекам (2000) + 10% от 7000 (700) = 2700 -> Итого 9700
    expect(resWithOwner.totals.totalPayout).toBe(9_700);

    // 2. Исключаем Владельца + ставим Мастеру индив. ставку смены 2500 ₽, коэффициент 150% и автопремию 3000 ₽ за план 700 000 ₽
    const customRules = sanitizePayrollRules({
      ...baseRules,
      includeOwnerInPayroll: false,
      monthlyPlanTargetRub: 700_000,
      planCompletionBonusRub: 3_000,
      staffOverrides: {
        'staff-master-1': {
          customShiftFixRate: 2_500,
          commissionMultiplierPct: 150,
          excludedFromPayroll: false,
        },
      },
    });

    const resWithoutOwner = calculatePayroll({
      receipts,
      shifts,
      rules: customRules,
      adjustments: {},
      periodKey: 'month:2026-12',
      daysCount: 29,
      storeNetRevenueOverride: 790_690,
    });

    expect(resWithoutOwner.totals.sellersCount).toBe(1);
    expect(resWithoutOwner.totals.excludedSellersCount).toBe(1);
    expect(resWithoutOwner.planStatus.achieved).toBe(true);

    const master = resWithoutOwner.sellers[0];
    expect(master.sellerName).toBe('Мастер сервиса');
    expect(master.shiftPay).toBe(2_500);
    expect(master.netCommission).toBe(1_050); // 700 * 150%
    expect(master.planBonus).toBe(3_000);
    expect(master.totalPayout).toBe(6_550);

    // 3. Добавляем ручную премию 1 000 ₽ и проверяем, что автопремия и ручная суммируются без дублирования
    const stateWithAdj = upsertPeriodAdjustment(
      { version: 1, rules: customRules, adjustments: {} },
      {
        sellerId: 'staff-master-1',
        periodKey: 'month:2026-12',
        bonus: 1_000,
        penalty: 500,
        comment: 'Срочный ремонт',
      },
    );
    const resWithAdj = calculatePayroll({
      receipts,
      shifts,
      rules: stateWithAdj.rules,
      adjustments: stateWithAdj.adjustments,
      periodKey: 'month:2026-12',
      daysCount: 29,
      storeNetRevenueOverride: 790_690,
    });
    expect(resWithAdj.sellers[0].manualBonus).toBe(1_000);
    expect(resWithAdj.sellers[0].planBonus).toBe(3_000);
    expect(resWithAdj.sellers[0].bonus).toBe(4_000);
    expect(resWithAdj.sellers[0].totalPayout).toBe(7_050);
  });

  it('renders PayrollTab with correct Russian shift pluralization ("1 смена") and live Owner toggle', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider>
          <PermissionsProvider staff={OWNER_STAFF}>
            <PayrollTab
            staff={OWNER_STAFF}
            period="30d"
            onChangePeriod={() => {}}
            locationLabel="тц союз"
            storeNetRevenue={100_000}
            isLoading={false}
            payrollSource={{
              periodKey: 'rolling:30d',
              rangeLabel: '30.11.2026 — 29.12.2026',
              daysCount: 30,
              shifts: [],
              receipts: [
                {
                  id: 'rec-owner',
                  num: 'П-5001',
                  sourceType: 'sale',
                  createdAt: '2026-12-29T10:00:00.000Z',
                  pointId: 'pt-1',
                  pointName: 'тц союз',
                  sellerId: 'staff-owner-1',
                  sellerName: 'Владелец',
                  isOwnerAccount: true,
                  grossTotal: 90_000,
                  returnedTotal: 0,
                  items: [
                    {
                      id: 'i1',
                      name: 'iPhone 15 128GB',
                      category: 'new_devices',
                      qty: 1,
                      returnedQty: 0,
                      grossRevenue: 90_000,
                      returnedRevenue: 0,
                      unitCost: 70_000,
                    },
                  ],
                },
                {
                  id: 'rec-master',
                  num: 'Р-1001',
                  sourceType: 'repair',
                  createdAt: '2026-12-28T10:00:00.000Z',
                  pointId: 'pt-1',
                  pointName: 'тц союз',
                  sellerId: 'staff-master-1',
                  sellerName: 'Мастер сервиса',
                  isOwnerAccount: false,
                  grossTotal: 10_000,
                  returnedTotal: 0,
                  items: [
                    {
                      id: 'i2',
                      name: 'Замена аккумулятора',
                      category: 'repairs',
                      qty: 1,
                      returnedQty: 0,
                      grossRevenue: 10_000,
                      returnedRevenue: 0,
                      unitCost: 2_000,
                    },
                  ],
                },
              ],
            }}
          />
          </PermissionsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    // Должно рендериться «1 смена», а не «1 смен»
    expect(screen.getAllByText('1 смена').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('1 смен')).toBeNull();

    // Выключаем «Владелец в ФОТ» и убеждаемся, что остаётся только наёмный сотрудник
    const ownerToggle = screen.getByLabelText('Учитывать Владельца в ФОТ');
    fireEvent.click(ownerToggle);

    expect(screen.getByText('Скрыто из ФОТ: 1 чел.')).toBeTruthy();
  });

  it('renders AnalyticsPage with zero-cost warehouse fallback, repair reconciliation, P&L, ABC table, and Settings drawer', async () => {
    // Мокаем запросы Supabase для сквозной проверки ядра useAnalyticsData + AnalyticsPage
    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
      const rowsByTable: Record<string, unknown[]> = {
        points: [
          {
            id: 'pt-1',
            name: 'тц союз',
            cash_wh: 'wh-1',
            service_wh: 'wh-svc',
            single_shop: true,
            is_active: true,
          },
        ],
        warehouses: [
          { id: 'wh-1', name: 'Основной склад', kind: 'store', point_id: 'pt-1', is_active: true },
        ],
        settings: [{ site_reserve_wh: null }],
        categories: [
          { id: 'cat-1', name: 'Смартфоны', parent_id: null, is_device: true, is_used: false },
        ],
        suppliers: [],
        products: [
          {
            id: 'prod-1',
            name: 'iPhone 16 128GB Black',
            category_id: 'cat-1',
            condition: 'Новый',
            price: 86_990,
            cost: 65_000,
            track_serial: true,
            is_archived: false,
          },
        ],
        stock: [{ product_id: 'prod-1', warehouse_id: 'wh-1', qty: 1 }],
        units: [],
        sales: [
          {
            id: 'sale-zc-1',
            num: 'П-5040',
            point_id: 'pt-1',
            warehouse_id: 'wh-1',
            shift_id: 'sh-1',
            subtotal: 86_990,
            discount: 0,
            tradein_amount: 0,
            total: 86_990,
            status: 'done',
            staff_id: 'staff-owner-1',
            created_at: new Date().toISOString(),
          },
          {
            id: 'sale-ret-full',
            num: 'П-5039',
            point_id: 'pt-1',
            warehouse_id: 'wh-1',
            shift_id: 'sh-1',
            subtotal: 3_500,
            discount: 0,
            tradein_amount: 0,
            total: 3_500,
            status: 'returned',
            staff_id: 'staff-owner-1',
            created_at: new Date().toISOString(),
          },
        ],
        sale_items: [
          {
            id: 501,
            sale_id: 'sale-zc-1',
            product_id: 'prod-1',
            unit_id: null,
            name: 'iPhone 16 128GB Black',
            kind: 'product',
            serial: '351234567890123',
            condition: 'Новый',
            qty: 1,
            price: 86_990,
            line_discount: 0,
          },
        ],
        sale_payments: [
          { sale_id: 'sale-zc-1', method: 'card', amount: 86_990 },
          { sale_id: 'sale-ret-full', method: 'cash', amount: 3_500 },
        ],
        returns: [
          {
            id: 'ret-1',
            sale_id: 'sale-ret-full',
            amount: 3_500,
            method: 'cash',
            created_at: new Date().toISOString(),
            return_items: [],
          },
        ],
        repairs: [
          {
            id: 'rep-done-1',
            num: 'Р-1055',
            point_id: 'pt-1',
            status: 'done',
            master_id: null,
            master: 'Мастер сервиса',
            device: 'iPhone 14 Pro',
            final_price: 13_010,
            approved_sum: 13_010,
            estimate: 13_010,
            closed_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
        ],
        repair_parts: [],
        shifts: [],
        cash_ops: [
          {
            id: 1,
            shift_id: null,
            type: 'repair',
            method: 'sbp',
            amount: 13_010,
            ref: 'Р-1055',
            note: 'Оплата ремонта',
            created_at: new Date().toISOString(),
          },
        ],
        staff: [{ id: 'staff-owner-1', full_name: 'Владелец', role: 'owner' }],
      };

      const rows = rowsByTable[table] ?? [];
      const chain: Record<string, unknown> = {};
      const passthrough = () => chain;
      chain.select = passthrough;
      chain.eq = passthrough;
      chain.in = passthrough;
      chain.gte = passthrough;
      chain.lt = passthrough;
      chain.order = passthrough;
      chain.limit = passthrough;
      chain.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      chain.range = async () => ({ data: rows, error: null });
      chain.then = (onFulfilled: (v: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(onFulfilled);
      return chain;
    }) as unknown as typeof supabase.from);

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockImplementation((async (fn: string) => {
      if (fn === 'costs_sale_items') {
        // Симулируем баг БД: sale_items.cost = 0 (должен сработать автоподхват 65 000 ₽ из products)
        return { data: [{ id: 501, cost: 0 }], error: null };
      }
      if (fn === 'costs_products') {
        return { data: [{ id: 'prod-1', cost: 65_000 }], error: null };
      }
      return { data: [], error: null };
    }) as unknown as typeof supabase.rpc);

    try {
      const qc = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });

      render(
        <QueryClientProvider client={qc}>
          <MantineProvider>
            <PermissionsProvider staff={OWNER_STAFF}>
              <AnalyticsPage
                staff={OWNER_STAFF}
                stores={[
                  {
                    id: 'pt-1',
                    name: 'тц союз',
                    address: 'Дзержинск',
                    phone: '',
                    cashWh: 'wh-1',
                    serviceWh: 'wh-svc',
                    singleShop: true,
                    isActive: true,
                  },
                ]}
                onNavigateToDeadStock={() => {}}
              />
            </PermissionsProvider>
          </MantineProvider>
        </QueryClientProvider>,
      );

      // Суммарная чистая выручка = 86 990 (чек POS) + 13 010 (выданный ремонт) = 100 000 ₽
      expect(await screen.findByText('Управленческий P&L и чистая прибыль')).toBeTruthy();
      expect(await screen.findByText('Топ товаров и услуг · ABC-анализ')).toBeTruthy();

      // Проверяем, что сработал автоподхват закупки 65 000 ₽ (себестоимость = 65 000 ₽, а не 0 ₽!)
      expect(await screen.findByText(/Автовосстановлено со склада: 1 поз\./)).toBeTruthy();

      // Открываем шторку «Настройки»
      fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
      expect(await screen.findByText('Гибкие настройки аналитики')).toBeTruthy();
    } finally {
      fromSpy.mockRestore();
      rpcSpy.mockRestore();
    }
  });

  it('excludes retail POS shift fix pay for days already covered by retail shifts in the Service slice', () => {
    const rules = createDefaultPayrollRules();
    const res = calculatePayroll({
      receipts: [
        {
          id: 'rep-owner',
          num: 'Р-1010',
          sourceType: 'repair',
          createdAt: '2026-12-28T12:00:00.000Z',
          pointId: 'pt-1',
          pointName: 'тц союз',
          sellerId: 'staff-owner-1',
          sellerName: 'Владелец',
          isOwnerAccount: true,
          grossTotal: 8_500,
          returnedTotal: 0,
          items: [
            {
              id: 'rl-1',
              name: 'Ремонт: iPhone 15',
              category: 'repairs',
              qty: 1,
              returnedQty: 0,
              grossRevenue: 8_500,
              returnedRevenue: 0,
              unitCost: 0,
            },
          ],
        },
        {
          id: 'rep-master',
          num: 'Р-1011',
          sourceType: 'repair',
          createdAt: '2026-12-28T15:00:00.000Z',
          pointId: 'pt-1',
          pointName: 'тц союз',
          sellerId: 'staff-master-1',
          sellerName: 'Мастер сервиса',
          isOwnerAccount: false,
          grossTotal: 7_000,
          returnedTotal: 0,
          items: [
            {
              id: 'rl-2',
              name: 'Ремонт: iPhone 13',
              category: 'repairs',
              qty: 1,
              returnedQty: 0,
              grossRevenue: 7_000,
              returnedRevenue: 0,
              unitCost: 0,
            },
          ],
        },
      ],
      shifts: [],
      rules,
      adjustments: {},
      periodKey: 'rolling:30d',
      daysCount: 30,
      storeNetRevenueOverride: 15_500,
      coveredRetailShiftDaysBySeller: {
        'staff-owner-1': ['2026-12-28'],
      },
    });

    // Владелец уже получил смену в рознице за 2026-12-28 -> в Сервисе только комиссия 850 ₽ (0 смен).
    // Мастер сервиса не открывал розничную кассу -> 1 выход (2 000 ₽) + комиссия 700 ₽ = 2 700 ₽.
    // Итого сервисный ФОТ = 3 550 ₽ (вместо 29 550 ₽ с 13 розничными сменами!)
    expect(res.totals.totalShiftsCount).toBe(1);
    expect(res.totals.totalPayout).toBe(3_550);
  });
});
