import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

for (const role of ['owner', 'seller'] as const) {
  test('Прямой вход в печать и возврат в доступную кассу, ' + role, async ({ page }) => {
    await page.setViewportSize({ width: role === 'owner' ? 1366 : 390, height: 900 });
    const ctrl = await setupMockCrm(page, { role });
    await gotoCrmRoute(page, '/print');
    await page.getByTestId(/^printing-(designer-)?back-btn$/).click();
    await expect(page).toHaveURL(/#pos$/);
    await expect(page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first()).toBeVisible();
    expect(ctrl.pageErrors).toEqual([]);
  });
}

test('Черновик ремонта со склада сохраняет IMEI, не меняет заметку и не обещает блокировку', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const ctrl = await setupMockCrm(page, { role: 'owner' });
  const unit = ctrl.db.units.find(u => u.id === 'unit-16pro-1')!;
  unit.note = 'QA заметка склада';
  const before = ctrl.db.repairs.length;
  const writes: string[] = [];
  page.on('request', request => {
    if (['PATCH', 'POST', 'DELETE'].includes(request.method()) &&
        /\/rest\/v1\/(units|repairs|rpc\/(repair_create|icase3_intake))(\?|$)/.test(request.url())) {
      writes.push(request.method());
    }
  });
  await gotoCrmRoute(page, '/stock');
  const row = page.getByRole('row').filter({ hasText: unit.imei });
  await row.getByRole('button', { name: 'В ремонт', exact: true }).click();
  await expect(page).toHaveURL(/#repairs$/);
  const draft = page.getByRole('dialog').filter({ hasText: 'Устройство со склада' });
  await expect(draft.getByLabel('IMEI / Серийный номер', { exact: true })).toHaveValue(unit.imei);
  await expect(draft).toContainText('Открытие формы не блокирует продажу');
  await expect(draft).not.toContainText('Гарантийное обращение из чекера');
  await page.keyboard.press('Escape');
  await expect(draft).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(ctrl.db.repairs).toHaveLength(before);
  expect(unit.note).toBe('QA заметка склада');
  expect(unit.status).toBe('in_stock');
  expect(ctrl.pageErrors).toEqual([]);
});
