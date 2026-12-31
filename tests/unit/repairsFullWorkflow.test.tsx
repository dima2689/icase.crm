import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import {
  addRepairWorkAction,
  computeRepairPartsPurchaseCost,
  computeRepairTotal,
  deleteRepairWorkAction,
  updateRepairPricingAction,
  updateRepairWorkAction,
} from '../../src/api/repairs';
import { supabase } from '../../src/api/client';
import type { RepairRecord, ShiftRecord, StaffProfile, StorePoint } from '../../src/api/types';
import { CreateRepairModal } from '../../src/pages/repairs/CreateRepairModal';
import { RepairDetailsDrawer } from '../../src/pages/repairs/RepairDetailsDrawer';
import { PayrollConstructorSettingsTab } from '../../src/pages/settings/PayrollConstructorSettingsTab';
import { calculatePayroll } from '../../src/services/analytics/calculatePayroll';
import {
  computeRepairOrderPayrollPreview,
  createDefaultPayrollRules,
  loadStoredPayrollState,
  sanitizePayrollRules,
} from '../../src/services/analytics/payrollRules';
import {
  parseAppearanceField,
  serializeAppearanceField,
} from '../../src/services/repairs/repairIntakeCodec';
import { repairToIntakeActPrintData } from '../../src/services/printing/presets';
import { createCompleteRepairSchema } from '../../src/validators/repair.schema';

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>{ui}</MantineProvider>
    </QueryClientProvider>,
  );
}

const OWNER_STAFF: StaffProfile = {
  id: '11111111-1111-4111-8111-000000000099',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const STORE_POINT: StorePoint = {
  id: 'loc-main',
  name: 'ТЦ Союз',
  address: 'пр. Циолковского, 76А',
  phone: '+7 (986) 152-52-52',
  cashWh: 'wh-cash',
  serviceWh: 'wh-service',
  singleShop: false,
  sort: 1,
  isActive: true,
};

const OPEN_SHIFT: ShiftRecord = {
  id: 'shift-open-1',
  pointId: 'loc-main',
  pointName: 'ТЦ Союз',
  openedBy: OWNER_STAFF.id,
  openedByName: OWNER_STAFF.fullName,
  openedAt: '2026-12-31T08:00:00.000Z',
  closedAt: null,
  closedBy: null,
  openingCash: 5000,
  closingCash: null,
  expectedCash: null,
  status: 'open',
  note: '',
};

function buildSampleRepair(overrides: Partial<RepairRecord> = {}): RepairRecord {
  const appearance = serializeAppearanceField({
    conditionChips: ['Потёртости'],
    manualNotes: 'Без сколов',
    passcode: '2580',
    fmiDisabled: true,
    workSummary: 'Замена дисплея Original',
    partsCost: 1500,
    extraContact: '+7 (920) 036-67-73 (муж Андрей)',
    sellerId: 'staff-seller-2',
    sellerName: 'Виктория Продавец',
    customParts: [
      {
        id: 'cp-1',
        name: 'Дисплей iPhone 15 Pro Original',
        supplier: 'GreenSpark',
        cost: 6000,
        clientPrice: 0,
        qty: 1,
      },
    ],
    isDiagnosticPricing: false,
  });
  return {
    id: 'rep-test-101',
    num: 'R-101',
    pointId: 'loc-main',
    pointName: 'ТЦ Союз',
    customerId: 'cust-1',
    customerName: 'Алексей Петров',
    customerPhone: '+7 (999) 123-45-67',
    device: 'iPhone 15 Pro 256GB Natural Titanium',
    imei: '356914180000129',
    problem: 'Разбит экран после падения',
    kit: 'Только устройство',
    appearance,
    devicePass: '2580',
    status: 'work',
    masterId: OWNER_STAFF.id,
    masterName: OWNER_STAFF.fullName,
    diagnosis: 'Замена дисплейного модуля + проклейка влагозащиты',
    estimate: 16000,
    approved: true,
    approvedSum: 16000,
    finalPrice: 0,
    computedTotal: 16000,
    paidAmount: 2000,
    dueDate: '2026-12-31',
    readyAt: null,
    closedAt: null,
    warrantyDays: 90,
    cancelReason: '',
    createdAt: '2026-12-30T10:00:00.000Z',
    services: [
      {
        id: 501,
        repairId: 'rep-test-101',
        serviceId: null,
        name: 'Замена дисплея Original',
        price: 14500,
        qty: 1,
      },
    ],
    parts: [],
    ...overrides,
  };
}

describe('Полноценный цикл раздела «Ремонты» и Конструктора зарплат', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('1. Кодек ремонта: сохраняет доп. контакт, произвольные запчасти с поставщиком/себестоимостью и продавца, не раскрывая закуп в печатной квитанции клиента', () => {
    const sample = buildSampleRepair();
    const parsed = parseAppearanceField(sample.appearance);

    expect(parsed.extraContact).toBe('+7 (920) 036-67-73 (муж Андрей)');
    expect(parsed.sellerId).toBe('staff-seller-2');
    expect(parsed.sellerName).toBe('Виктория Продавец');
    expect(parsed.customParts).toHaveLength(1);
    expect(parsed.customParts[0]?.supplier).toBe('GreenSpark');
    expect(parsed.customPartsPurchaseCost).toBe(6000);
    expect(computeRepairPartsPurchaseCost({ appearance: sample.appearance, parts: [] })).toBe(6000);

    // В чистом осмотре и на квитанции клиента нет поставщика и закупочной себестоимости, а доп. контакт виден рядом с телефоном
    expect(parsed.cleanAppearanceSummary).not.toContain('GreenSpark');
    expect(parsed.cleanAppearanceSummary).not.toContain('6000');
    const printData = repairToIntakeActPrintData(sample, 'ТЦ Союз');
    expect(printData.client_phone).toContain('+7 (920) 036-67-73');
    expect(printData.defect).not.toContain('GreenSpark');
  });

  it('2. computeRepairTotal и createCompleteRepairSchema корректно считают стоимость для клиента и возврат переплаты', () => {
    const appearanceWithExtParts = serializeAppearanceField({
      conditionChips: [],
      manualNotes: '',
      partsCost: 2300,
    });

    expect(
      computeRepairTotal({
        status: 'work',
        finalPrice: 0,
        approvedSum: 4000,
        estimate: 4000,
        appearance: appearanceWithExtParts,
        services: [{ id: 1, repairId: 'r1', serviceId: null, name: 'Пайка шлейфа', price: 1500, qty: 2 }],
        parts: [],
      }),
    ).toBe(5300);

    const sellerSchema = createCompleteRepairSchema({
      baseTotal: 10000,
      alreadyPaid: 2000,
      allowDiscount: false,
    });
    expect(
      sellerSchema.safeParse({
        finalPrice: 8500,
        discount: 1500,
        paymentMode: 'cash',
        warrantyDays: 90,
      }).success,
    ).toBe(false);
  });

  it('3. Автоматический вычет себестоимости запчастей из стоимости ремонта и расчёт зарплаты Мастеру и Продавцу', () => {
    const rules = sanitizePayrollRules({
      ...createDefaultPayrollRules(),
      shiftFixRate: 2000,
      deductRepairPartsCost: true,
      repairSellerPercent: 5,
      repairSellerDeductPartsCost: true,
      categories: {
        ...createDefaultPayrollRules().categories,
        accessories: {
          ...createDefaultPayrollRules().categories.accessories,
          mode: 'percent_revenue',
          value: 15,
        },
        new_devices: {
          ...createDefaultPayrollRules().categories.new_devices,
          mode: 'percent_revenue',
          value: 2,
        },
        repairs: {
          ...createDefaultPayrollRules().categories.repairs,
          mode: 'percent_margin',
          value: 40,
        },
      },
    });

    // Ремонт 10 000 ₽ − запчасть 3 000 ₽ = чистая база 7 000 ₽ -> Мастеру 40% (2 800 ₽), Продавцу 5% (350 ₽)
    const preview = computeRepairOrderPayrollPreview({
      rules,
      grossRepairRub: 10_000,
      partsPurchaseCostRub: 3_000,
      masterId: 'master-1',
      sellerId: 'seller-1',
    });
    expect(preview.netAfterPartsRub).toBe(7_000);
    expect(preview.masterPayRub).toBe(2_800);
    expect(preview.sellerPayRub).toBe(350);

    // Проверяем сквозной расчёт ведомости calculatePayroll без задвоения выручки магазина!
    const payroll = calculatePayroll({
      rules,
      adjustments: {},
      shifts: [],
      receipts: [
        {
          id: 'sale-1',
          num: 'П-101',
          sourceType: 'sale',
          createdAt: '2026-12-31T10:00:00.000Z',
          pointId: 'loc-main',
          pointName: 'ТЦ Союз',
          sellerId: 'seller-1',
          sellerName: 'Виктория Продавец',
          grossTotal: 83_000,
          returnedTotal: 0,
          items: [
            {
              id: 'si-1',
              name: 'iPhone 16 128GB',
              category: 'new_devices',
              qty: 1,
              returnedQty: 0,
              grossRevenue: 80_000,
              returnedRevenue: 0,
              unitCost: 68_000,
            },
            {
              id: 'si-2',
              name: 'Чехол MagSafe',
              category: 'accessories',
              qty: 1,
              returnedQty: 0,
              grossRevenue: 3_000,
              returnedRevenue: 0,
              unitCost: 700,
            },
          ],
        },
        {
          id: 'repair-r1',
          num: 'Р-501',
          sourceType: 'repair',
          repairRole: 'master',
          createdAt: '2026-12-31T12:00:00.000Z',
          pointId: 'loc-main',
          pointName: 'ТЦ Союз',
          sellerId: 'master-1',
          sellerName: 'Игорь Мастер',
          grossTotal: 10_000,
          returnedTotal: 0,
          items: [
            {
              id: 'rl-1',
              name: 'Ремонт: iPhone 14 Pro',
              category: 'repairs',
              qty: 1,
              returnedQty: 0,
              grossRevenue: 10_000,
              returnedRevenue: 0,
              unitCost: 3_000,
            },
          ],
        },
        {
          id: 'repair-seller-r1',
          num: 'Р-501',
          sourceType: 'repair',
          repairRole: 'repair_seller',
          excludeFromStoreRevenue: true,
          createdAt: '2026-12-31T12:00:00.000Z',
          pointId: 'loc-main',
          pointName: 'ТЦ Союз',
          sellerId: 'seller-1',
          sellerName: 'Виктория Продавец',
          grossTotal: 10_000,
          returnedTotal: 0,
          items: [
            {
              id: 'rsl-1',
              name: 'Приём ремонта: iPhone 14 Pro',
              category: 'repairs',
              qty: 1,
              returnedQty: 0,
              grossRevenue: 10_000,
              returnedRevenue: 0,
              unitCost: 3_000,
            },
          ],
        },
      ],
    });

    // Общая выручка магазина = 83 000 + 10 000 = 93 000 ₽ (без задвоения 10 000 ₽!)
    expect(payroll.totals.totalNetRevenue).toBe(93_000);
    const sellerSummary = payroll.sellers.find((s) => s.sellerId === 'seller-1')!;
    const masterSummary = payroll.sellers.find((s) => s.sellerId === 'master-1')!;

    // Продавец: 2% от 80 000 (1 600) + 15% от 3 000 (450) + 5% от чистой базы ремонта 7 000 (350) = 2 400 ₽ комиссии + 2 000 выход
    expect(sellerSummary.netCommission).toBe(2_400);
    // Мастер: 40% от чистой базы ремонта 7 000 = 2 800 ₽ комиссии + 2 000 выход
    expect(masterSummary.netCommission).toBe(2_800);
  });

  it('4. addRepairWorkAction устойчив к ошибке FK 23503 и updateRepairWorkAction обновляет работу in-place', async () => {
    const insertedPayloads: Array<Record<string, unknown>> = [];
    const updatedPayloads: Array<Record<string, unknown>> = [];
    const rpcCalls: Array<{ fn: string; args: unknown }> = [];

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockImplementation((async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args });
      return { data: null, error: null };
    }) as unknown as typeof supabase.rpc);

    let insertAttempt = 0;
    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
      if (table === 'repair_services') {
        return {
          insert: (payload: Record<string, unknown>) => {
            insertedPayloads.push(payload);
            insertAttempt += 1;
            const resolveInsert = async () => {
              if (insertAttempt === 1 && payload.service_id) {
                return {
                  data: null,
                  error: { code: '23503', message: 'foreign key constraint' },
                };
              }
              return {
                data: {
                  id: 777,
                  repair_id: payload.repair_id,
                  service_id: payload.service_id,
                  name: payload.name,
                  price: payload.price,
                  qty: payload.qty,
                },
                error: null,
              };
            };
            return { select: () => ({ single: resolveInsert, maybeSingle: resolveInsert }) };
          },
          update: (patch: Record<string, unknown>) => {
            updatedPayloads.push(patch);
            return { eq: async () => ({ data: null, error: null }) };
          },
          select: () => ({ eq: async () => ({ data: [{ price: 3200, qty: 2 }], error: null }) }),
        };
      }
      if (table === 'repairs') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: 'rep-test-101', status: 'work', appearance: '', estimate: 1000 },
                error: null,
              }),
            }),
          }),
        };
      }
      return { select: () => ({ eq: async () => ({ data: [], error: null }) }) };
    }) as unknown as typeof supabase.from);

    try {
      await addRepairWorkAction({
        repairId: 'rep-test-101',
        name: 'Переклейка стекла дисплея',
        price: 5900,
        qty: 1,
        serviceId: '11111111-2222-4333-8444-555555555555',
      });
      expect(insertedPayloads).toHaveLength(2);
      expect(insertedPayloads[1]?.service_id).toBeNull();

      await updateRepairWorkAction({
        workLineId: 777,
        repairId: 'rep-test-101',
        name: 'Переклейка стекла + поляризатор',
        price: 3200,
        qty: 2,
      });
      expect(updatedPayloads[0]).toEqual({
        name: 'Переклейка стекла + поляризатор',
        price: 3200,
        qty: 2,
      });

      await updateRepairPricingAction({
        repairId: 'rep-test-101',
        estimate: 7500,
        approved: true,
        approvedSum: 7500,
        warrantyDays: 120,
      });
      expect(rpcCalls.some((c) => c.fn === 'repair_update')).toBe(true);
    } finally {
      rpcSpy.mockRestore();
      fromSpy.mockRestore();
    }
  });

  it('5. UI карточка ремонта, модалка заказа и Конструктор зарплат отображают доп. контакт, запчасть с поставщиком, вычет себестоимости и сохраняют проценты ЗП', async () => {
    const sample = buildSampleRepair();

    // 5.1 CreateRepairModal / EditRepairModal содержит доп. контакт, блок запчастей и выбор Мастера + Продавца
    const modalView = renderWithProviders(
      <CreateRepairModal
        opened
        onClose={vi.fn()}
        staff={OWNER_STAFF}
        currentStore={STORE_POINT}
        editingRepair={sample}
      />,
    );

    expect(
      ((await screen.findByTestId('repair-extra-contact-input')) as HTMLInputElement).value,
    ).toBe('+7 (920) 036-67-73 (муж Андрей)');
    expect(screen.getByTestId('repair-intake-custom-parts-block')).toBeTruthy();
    expect(screen.getByTestId('repair-staff-payroll-card')).toBeTruthy();
    modalView.unmount();

    // 5.2 RepairDetailsDrawer показывает доп. контакт, поставщика GreenSpark, вычет себестоимости (16 000 - 6 000 = 10 000 ₽) и расчёт ЗП
    const drawerView = renderWithProviders(
      <RepairDetailsDrawer
        repairId={sample.id}
        fallbackRepair={sample}
        onClose={vi.fn()}
        staff={OWNER_STAFF}
        points={[STORE_POINT]}
        currentShift={OPEN_SHIFT}
        onRequestOpenShift={vi.fn()}
      />,
    );

    expect(await screen.findByTestId('repair-extra-contact-card')).toBeTruthy();
    expect(screen.getByText('+7 (920) 036-67-73 (муж Андрей)')).toBeTruthy();
    expect(screen.getByText('GreenSpark')).toBeTruthy();
    expect(
      screen.getByTestId('repair-net-after-parts-value').textContent?.replace(/\s+/g, ' '),
    ).toContain('10 000');
    drawerView.unmount();

    // 5.3 PayrollConstructorSettingsTab сохраняет проценты аксессуаров, ремонтов и продавца ремонта
    renderWithProviders(<PayrollConstructorSettingsTab staff={OWNER_STAFF} />);
    expect(await screen.findByTestId('payroll-constructor-tab')).toBeTruthy();

    fireEvent.click(screen.getByText('40% (минус запчасти)'));
    await waitFor(() => {
      const saved = loadStoredPayrollState();
      expect(saved.rules.categories.repairs.mode).toBe('percent_margin');
      expect(saved.rules.categories.repairs.value).toBe(40);
      expect(saved.rules.deductRepairPartsCost).toBe(true);
    });
  });

  it('6. repair_work_add / repair_work_update / repair_work_delete выполняются атомарно через RPC без прямой записи в таблицу repair_services', async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    let directTableWrites = 0;

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockImplementation((async (
      fn: string,
      args: Record<string, unknown>,
    ) => {
      rpcCalls.push({ fn, args });
      if (fn === 'repair_work_add') {
        return {
          data: {
            id: 901,
            repair_id: args.p_repair,
            service_id: '00000000-0000-4000-8000-000000000901',
            name: args.p_name,
            price: args.p_price,
            qty: args.p_qty,
          },
          error: null,
        };
      }
      if (fn === 'repair_work_update') {
        return {
          data: {
            id: args.p_line_id,
            repair_id: args.p_repair,
            service_id: '00000000-0000-4000-8000-000000000901',
            name: args.p_name,
            price: args.p_price,
            qty: args.p_qty,
          },
          error: null,
        };
      }
      if (fn === 'repair_work_delete') {
        return { data: null, error: null };
      }
      return { data: null, error: null };
    }) as unknown as typeof supabase.rpc);

    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
      if (table === 'repair_services') {
        return {
          insert: () => {
            directTableWrites += 1;
            throw new Error('Старая вкладка. Запрос отклонён.');
          },
          update: () => {
            directTableWrites += 1;
            throw new Error('Старая вкладка. Запрос отклонён.');
          },
          delete: () => {
            directTableWrites += 1;
            throw new Error('Старая вкладка. Запрос отклонён.');
          },
          select: () => ({ eq: async () => ({ data: [{ price: 6000, qty: 1 }], error: null }) }),
        };
      }
      if (table === 'repairs') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: 'rep-rpc-5250', status: 'work', appearance: '', estimate: 0 },
                error: null,
              }),
            }),
          }),
        };
      }
      return { select: () => ({ eq: async () => ({ data: [], error: null }) }) };
    }) as unknown as typeof supabase.from);

    try {
      await addRepairWorkAction({
        repairId: 'rep-rpc-5250',
        name: 'Восстановление сети / модема',
        price: 6000,
        qty: 1,
        persistToServicesCatalog: true,
      });

      await updateRepairWorkAction({
        workLineId: 901,
        repairId: 'rep-rpc-5250',
        name: 'Восстановление сети / модема iPhone',
        price: 6500,
        qty: 1,
      });

      await deleteRepairWorkAction({
        workLineId: 901,
        repairId: 'rep-rpc-5250',
      });

      expect(directTableWrites).toBe(0);
      expect(rpcCalls.find((c) => c.fn === 'repair_work_add')?.args).toEqual({
        p_repair: 'rep-rpc-5250',
        p_name: 'Восстановление сети / модема',
        p_price: 6000,
        p_qty: 1,
        p_service: null,
        p_persist_catalog: true,
      });
      expect(rpcCalls.find((c) => c.fn === 'repair_work_update')?.args).toEqual({
        p_line_id: 901,
        p_repair: 'rep-rpc-5250',
        p_name: 'Восстановление сети / модема iPhone',
        p_price: 6500,
        p_qty: 1,
      });
      expect(rpcCalls.find((c) => c.fn === 'repair_work_delete')?.args).toEqual({
        p_line_id: 901,
        p_repair: 'rep-rpc-5250',
      });
    } finally {
      rpcSpy.mockRestore();
      fromSpy.mockRestore();
    }
  });
});
