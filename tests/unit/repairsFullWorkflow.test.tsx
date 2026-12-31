import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import {
  addRepairWorkAction,
  computeRepairTotal,
  updateRepairPricingAction,
  updateRepairWorkAction,
} from '../../src/api/repairs';
import { supabase } from '../../src/api/client';
import type { RepairRecord, ShiftRecord, StaffProfile, StorePoint } from '../../src/api/types';
import { CreateRepairModal } from '../../src/pages/repairs/CreateRepairModal';
import { RepairDetailsDrawer } from '../../src/pages/repairs/RepairDetailsDrawer';
import { serializeAppearanceField } from '../../src/services/repairs/repairIntakeCodec';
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

describe('Полноценный цикл раздела «Ремонты»: работы, редактирование заказа и управление стоимостью', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('1. computeRepairTotal единообразно считает работы (price * qty), складские и внешние запчасти, согласованную сумму и итоговую стоимость', () => {
    const appearanceWithExtParts = serializeAppearanceField({
      conditionChips: [],
      manualNotes: '',
      passcode: '',
      fmiDisabled: false,
      workSummary: '',
      partsCost: 2300,
      isDiagnosticPricing: false,
    });

    // Работы (2 * 1500 = 3000) + внешние запчасти (2300) = 5300 ₽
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

    // Если есть активная складская запчасть (!returned), внешняя метка не дублируется
    expect(
      computeRepairTotal({
        status: 'work',
        finalPrice: 0,
        approvedSum: null,
        estimate: 0,
        appearance: appearanceWithExtParts,
        services: [{ id: 1, repairId: 'r1', serviceId: null, name: 'Замена АКБ', price: 2000, qty: 1 }],
        parts: [
          {
            id: 10,
            repairId: 'r1',
            productId: 'p1',
            warehouseId: 'wh1',
            name: 'АКБ iPhone 15 Pro',
            qty: 1,
            price: 3900,
            returned: false,
          },
        ],
      }),
    ).toBe(5900);

    // Без строк работ/запчастей берётся approvedSum, иначе estimate
    expect(
      computeRepairTotal({
        status: 'diag',
        finalPrice: 0,
        approvedSum: 6500,
        estimate: 4500,
        appearance: '',
        services: [],
        parts: [],
      }),
    ).toBe(6500);

    // Для закрытого заказа (done) приоритет у finalPrice
    expect(
      computeRepairTotal({
        status: 'done',
        finalPrice: 5400,
        approvedSum: 6000,
        estimate: 6000,
        appearance: '',
        services: [{ id: 1, repairId: 'r1', serviceId: null, name: 'Работа', price: 6000, qty: 1 }],
        parts: [],
      }),
    ).toBe(5400);
  });

  it('2. createCompleteRepairSchema поддерживает произвольную итоговую стоимость (включая «По диагностике» и возврат переплаты) и контролирует права на скидку', () => {
    const diagSchema = createCompleteRepairSchema({
      baseTotal: 0,
      alreadyPaid: 0,
      allowDiscount: false,
    });
    const diagParsed = diagSchema.safeParse({
      finalPrice: 4500,
      discount: 0,
      paymentMode: 'card',
      warrantyDays: 90,
    });
    expect(diagParsed.success).toBe(true);

    const sellerSchema = createCompleteRepairSchema({
      baseTotal: 10000,
      alreadyPaid: 2000,
      allowDiscount: false,
    });
    const sellerDiscountAttempt = sellerSchema.safeParse({
      finalPrice: 8500,
      discount: 1500,
      paymentMode: 'cash',
      warrantyDays: 90,
    });
    expect(sellerDiscountAttempt.success).toBe(false);

    const managerRefundSchema = createCompleteRepairSchema({
      baseTotal: 5000,
      alreadyPaid: 4000,
      allowDiscount: true,
    });
    const refundParsed = managerRefundSchema.safeParse({
      finalPrice: 3500,
      discount: 1500,
      paymentMode: 'cash',
      warrantyDays: 90,
    });
    expect(refundParsed.success).toBe(true);

    const invalidRefundSplit = managerRefundSchema.safeParse({
      finalPrice: 3500,
      discount: 1500,
      paymentMode: 'split',
      warrantyDays: 90,
    });
    expect(invalidRefundSplit.success).toBe(false);
  });

  it('3. addRepairWorkAction автоматически повторяет вставку с service_id=null при ошибке внешнего ключа 23503 (локальный пресет услуги) и updateRepairWorkAction обновляет строку работы in-place', async () => {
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
                  error: {
                    code: '23503',
                    message:
                      'insert or update on table "repair_services" violates foreign key constraint "repair_services_service_id_fkey"',
                  },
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
            return {
              select: () => ({
                single: resolveInsert,
                maybeSingle: resolveInsert,
              }),
            };
          },
          update: (patch: Record<string, unknown>) => {
            updatedPayloads.push(patch);
            return {
              eq: async () => ({
                data: null,
                error: null,
              }),
            };
          },
          select: () => ({
            eq: async () => ({
              data: [{ price: 3200, qty: 2 }],
              error: null,
            }),
          }),
        };
      }
      if (table === 'repairs') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 'rep-test-101',
                  status: 'work',
                  appearance: '',
                  estimate: 1000,
                  approved_sum: null,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({ eq: async () => ({ data: [], error: null }) }),
      };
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
      expect(insertedPayloads[0]?.service_id).toBe('11111111-2222-4333-8444-555555555555');
      expect(insertedPayloads[1]?.service_id).toBeNull();
      expect(insertedPayloads[1]?.price).toBe(5900);

      await updateRepairWorkAction({
        workLineId: 777,
        repairId: 'rep-test-101',
        name: 'Переклейка стекла + поляризатор',
        price: 3200,
        qty: 2,
      });

      expect(updatedPayloads).toHaveLength(1);
      expect(updatedPayloads[0]).toEqual({
        name: 'Переклейка стекла + поляризатор',
        price: 3200,
        qty: 2,
      });
      // Сразу синхронизируется estimate ремонта (3200 * 2 = 6400 ₽)
      expect(
        rpcCalls.some(
          (c) =>
            c.fn === 'repair_update' &&
            (c.args as { p?: { estimate?: number } }).p?.estimate === 6400,
        ),
      ).toBe(true);

      await updateRepairPricingAction({
        repairId: 'rep-test-101',
        estimate: 7500,
        approved: true,
        approvedSum: 7500,
        warrantyDays: 120,
      });

      expect(
        rpcCalls.some(
          (c) =>
            c.fn === 'repair_update' &&
            (c.args as { p?: { estimate?: number; approved?: boolean; warranty_days?: number } }).p
              ?.estimate === 7500 &&
            (c.args as { p?: { warranty_days?: number } }).p?.warranty_days === 120,
        ),
      ).toBe(true);
    } finally {
      rpcSpy.mockRestore();
      fromSpy.mockRestore();
    }
  });

  it('4. EditRepairModal (CreateRepairModal в режиме редактирования): отображает строки работ с прямым редактированием цены/количества/названия и блок управления статусом, мастером, диагностикой и гарантией', async () => {
    const sample = buildSampleRepair();
    renderWithProviders(
      <CreateRepairModal
        opened
        onClose={vi.fn()}
        staff={OWNER_STAFF}
        currentStore={STORE_POINT}
        editingRepair={sample}
      />,
    );

    expect(await screen.findByTestId('repair-work-lines-list')).toBeTruthy();
    expect(screen.getByTestId('repair-edit-order-workflow-card')).toBeTruthy();

    const nameInput = screen.getByLabelText(
      'Название услуги Замена дисплея Original',
    ) as HTMLInputElement;
    expect(nameInput.value).toBe('Замена дисплея Original');

    const qtyInput = screen.getByLabelText(
      'Количество услуги Замена дисплея Original',
    ) as HTMLInputElement;
    const priceInput = screen.getByLabelText(
      'Цена услуги Замена дисплея Original',
    ) as HTMLInputElement;

    fireEvent.change(qtyInput, { target: { value: '2' } });
    fireEvent.change(priceInput, { target: { value: '8000' } });

    // Сумма работ 2 * 8000 = 16 000 ₽ + внешние запчасти 1 500 ₽ - предоплата 2 000 ₽ = 15 500 ₽ к доплате
    await waitFor(() => {
      const remaining = screen.getByTestId('repair-intake-remaining-due');
      expect(remaining.textContent?.replace(/\s+/g, ' ')).toContain('15 500');
    });
  });

  it('5. RepairDetailsDrawer: открывает инлайн-редактирование работы, редактирование заказа, блок стоимости/согласования, форму предоплаты и модалку выдачи с редактируемой итоговой стоимостью', async () => {
    const sample = buildSampleRepair();

    renderWithProviders(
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

    expect(await screen.findByTestId('repair-works-section')).toBeTruthy();
    expect(screen.getByTestId('repair-pricing-section')).toBeTruthy();

    // Открытие инлайн-редактора строки работы (название + кол-во + цена)
    fireEvent.click(screen.getByTestId('repair-edit-work-btn-501'));
    expect(screen.getByTestId('repair-inline-work-editor')).toBeTruthy();
    expect(
      (screen.getByTestId('repair-edit-work-name-input') as HTMLInputElement).value,
    ).toBe('Замена дисплея Original');
    expect(
      (screen.getByTestId('repair-edit-work-price-input') as HTMLInputElement).value.replace(/\s+/g, ''),
    ).toBe('14500');

    // Открытие формы приёма предоплаты
    fireEvent.click(screen.getByTestId('repair-open-prepay-btn'));
    expect(screen.getByTestId('repair-prepay-amount-input')).toBeTruthy();

    // Открытие модалки выдачи и проверка редактируемого поля итоговой стоимости
    fireEvent.click(screen.getByTestId('repair-open-checkout-btn'));
    const finalPriceInput = (await screen.findByTestId(
      'complete-repair-final-price',
    )) as HTMLInputElement;
    expect(finalPriceInput.value.replace(/\s+/g, '')).toBe('16000');
  });
});
