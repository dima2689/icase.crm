import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../src/api/client';
import { addRepairWorkAction } from '../../src/api/repairs';
import { operationErrorMessage } from '../../src/core/api/operationError';
import { repairLineTotals, repairQuote } from '../../src/core/money/repairPricing';
import { repairBalance, settlementPayments } from '../../src/core/money/settlement';
import { createCompleteRepairSchema } from '../../src/validators/repair.schema';

const split = { paymentMode: 'split' as const, splitCash: 0.1, splitCard: 0.2, splitSbp: 0 };
const schema = createCompleteRepairSchema({ baseTotal: 10, alreadyPaid: 9.7, allowDiscount: true });

describe('Расчёт кассы и сервиса', () => {
  it('передаёт в кассу только положительные части смешанной оплаты с точностью до копейки', () => {
    const data = schema.parse({ finalPrice: 10, ...split });
    const { netDueKopeks } = repairBalance(data.finalPrice, 9.7);
    expect(netDueKopeks).toBe(30);
    expect(settlementPayments(data, netDueKopeks)).toEqual([
      { method: 'cash', amount: 0.1 }, { method: 'card', amount: 0.2 },
    ]);
  });

  it('отклоняет недоплату в одну копейку и отрицательную часть', () => {
    expect(schema.safeParse({ ...split, finalPrice: 10.01 }).success).toBe(false);
    expect(() => settlementPayments(split, 31)).toThrow();
    expect(() => settlementPayments({ ...split, splitCard: -0.1, splitCash: 0.4 }, 30)).toThrow();
  });

  it('после полного аванса не отправляет оплату со старых полей формы', () => {
    expect(settlementPayments(split, repairBalance(10, 10).netDueKopeks)).toEqual([]);
  });

  it('направляет переплату на возврат одним выбранным способом', () => {
    expect(schema.safeParse({ ...split, finalPrice: 8 }).success).toBe(false);
    const balance = repairBalance(8, 9.7);
    expect(balance).toMatchObject({ dueKopeks: 0, refundKopeks: 170 });
    expect(settlementPayments({ ...split, paymentMode: 'sbp' }, balance.netDueKopeks))
      .toEqual([{ method: 'sbp', amount: -1.7 }]);
  });

  it('исключает снятые запчасти и учитывает внешние детали один раз', () => {
    const parts = [{ price: 99, returned: true }, { price: 20.25, qty: 2 }];
    const lines = repairLineTotals([{ price: 10.1, qty: 3 }], parts, 60.5, 2000);
    expect(lines).toMatchObject({ worksTotalK: 3030, partsTotalK: 4050, intakePartsOnlyK: 2000, linesSumK: 9080 });
    expect(repairQuote(lines.linesSumK, 55, 33)).toBe(90.8);
    expect(repairLineTotals([], [], 60.5, 2000).linesSumK).toBe(6050);
    expect(repairQuote(0, 55, 33)).toBe(55);
    expect(repairQuote(0, null, 33)).toBe(33);
  });
});

describe('Сообщения об отказе', () => {
  it('сохраняет понятную причину и переводит транспортные ошибки', () => {
    expect(operationErrorMessage(new Error('Смена уже закрыта'), 'Ошибка')).toBe('Смена уже закрыта');
    expect(operationErrorMessage({ message: 'Failed to fetch' }, 'Ошибка')).toContain('Нет связи');
    expect(operationErrorMessage({ status: 401 }, 'Ошибка')).toContain('Сессия истекла');
  });

  it('не показывает служебные поля и секреты в уведомлениях', () => {
    for (const value of [null, {}, new Error('device_pass=example'), { message: 'Bearer example' }]) {
      expect(operationErrorMessage(value, 'Сверьте чек')).toBe('Сверьте чек');
    }
  });
});

describe('Синхронизация сметы после добавления работы', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(['repair_parts', 'repair_services', 'none'])('проверяет полноту ответа, сбой в %s', async failed => {
    const rpc = vi.spyOn(supabase, 'rpc').mockResolvedValue({
      data: { id: 1, price: 90.01, name: 'QA', qty: 1 }, error: null,
    } as never);
    const from = vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
      const response = {
        select: () => response, eq: () => response,
        maybeSingle: async () => ({ data: { id: 'rep', estimate: 200 }, error: null }),
        data: table === failed ? null : [{ price: table === 'repair_services' ? 90.01 : 60, qty: 1 }],
        error: table === failed ? { message: 'offline' } : null,
      };
      return response;
    }) as never);
    await addRepairWorkAction({ repairId: 'rep', name: 'QA', price: 90.01 });
    expect(from.mock.calls.map(args => args[0])).toEqual(['repairs', 'repair_services', 'repair_parts']);
    expect(rpc.mock.calls[0][0]).toBe('repair_work_add');
    if (failed === 'none') {
      expect(rpc).toHaveBeenLastCalledWith('repair_update', { p_id: 'rep', p: { estimate: 150.01 } });
    } else {
      expect(rpc).toHaveBeenCalledTimes(1);
    }
  });
});
