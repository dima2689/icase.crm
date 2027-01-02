import { afterEach, expect, it, vi } from 'vitest';
import { supabase } from '../../src/api/client';
import { flushPendingCloudUiSettings, pushCloudUiSetting, resetCloudConfigSession } from '../../src/services/cloudConfigSync';

afterEach(() => {
  resetCloudConfigSession();
  vi.restoreAllMocks();
});

it('конкурентная запись повторно читает настройки и сохраняет изменения другой кассы', async () => {
  const versions = [
    { crm_ui: { daily_plan: { goal: 10 } }, unrelated: true },
    { crm_ui: { daily_plan: { goal: 10 }, payroll_rules: { rate: 90 } },
      unrelated: true, crm_ui_revision: 'other' },
  ];
  const updates: Array<{fin_config: Record<string, unknown>}> = [];
  const checks: unknown[] = [];
  vi.spyOn(supabase, 'from').mockImplementation((() => {
    let writing = false;
    const query = {
      select: () => query,
      eq: (field: string, value: unknown) => {
        if (field !== 'id') checks.push([field, value]);
        return query;
      },
      is: (field: string, value: unknown) => { checks.push([field, value]); return query; },
      update: (data: typeof updates[number]) => {
        updates.push(data);
        writing = true;
        return query;
      },
      maybeSingle: async () => writing
        ? { data: updates.length === 1 ? null : { id: 1 }, error: null }
        : { data: { fin_config: versions.shift() }, error: null },
    };
    return query;
  }) as never);

  pushCloudUiSetting('daily_plan', { goal: 12 });
  await flushPendingCloudUiSettings();
  expect(updates).toHaveLength(2);
  expect(checks).toEqual([['fin_config->>crm_ui_revision', null], ['fin_config->>crm_ui_revision', 'other']]);
  expect(updates[1].fin_config).toMatchObject({
    unrelated: true,
    crm_ui: { payroll_rules: { rate: 90 }, daily_plan: { goal: 12 } },
  });
  await flushPendingCloudUiSettings();
  expect(updates).toHaveLength(2);
});

it('ошибка чтения оставляет пакет на повтор, выход отменяет отложенную отправку', async () => {
  const read = vi.fn(async () => ({ data: null, error: { message: 'offline' } }));
  vi.spyOn(supabase, 'from').mockImplementation((() => {
    const query = { select: () => query, eq: () => query, maybeSingle: read };
    return query;
  }) as never);
  pushCloudUiSetting('daily_plan', { goal: 15 });
  await flushPendingCloudUiSettings();
  await flushPendingCloudUiSettings();
  expect(read).toHaveBeenCalledTimes(2);
  resetCloudConfigSession();
  await flushPendingCloudUiSettings();
  expect(read).toHaveBeenCalledTimes(2);
});
