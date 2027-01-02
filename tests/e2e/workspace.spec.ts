import { test, expect } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

test('Предзаказ сохраняет аванс при парковке, переключении и перезагрузке кассы', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ctrl = await setupMockCrm(page, { role: 'owner', excludedPosCategoryIds: ['cat-acc'] });
  ctrl.db.cash_ops.push({ ...ctrl.db.cash_ops[0], id: 'advance-301', type: 'prepay',
    amount: 12500, ref: 'P-301' });
  await gotoCrmRoute(page, '/preorders');
  await page.getByRole('button', { name: 'Выдать в POS' }).first().click();
  const heading = page.getByText('Выдача предзаказа №P-301', { exact: true });
  const pick = page.getByRole('button', { name: 'Перенести в POS-чек' });
  await expect(heading.or(pick).first()).toBeVisible();
  if (await pick.isVisible()) await pick.click();
  const deposit = page.getByText(/Зачтена предоплата: −12\s?500/);
  await expect(heading).toBeVisible();
  await expect(deposit).toBeVisible();
  await page.getByRole('button', { name: 'Отложить чек' }).click();
  await expect(heading).toBeHidden();
  const parked = page.locator('.pos-parked-chip:visible');
  await expect(parked).toHaveCount(1);
  await page.reload();
  await expect(parked).toHaveCount(1);
  await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
  const serial = page.getByRole('dialog', { name: /Указать IMEI или серийный номер/i });
  await expect(serial).toBeVisible();
  await serial.getByRole('button', { name: 'Пропустить' }).click();
  await expect(serial).toBeHidden();
  await expect(page.getByRole('button', { name: 'Отложить чек' })).toBeEnabled();
  await parked.first().click();
  await expect(heading).toBeVisible();
  await expect(deposit).toBeVisible();
  await expect(parked).toHaveCount(1);
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(deposit).toBeVisible();
  await parked.first().click();
  await expect(heading).toBeHidden();
  await expect(deposit).toBeHidden();
  expect(ctrl.pageErrors).toEqual([]);
});

test('Ведомость открывается по прямой ссылке, поддерживает возврат и проверку доступа', async ({ page }) => {
  await setupMockCrm(page, { role: 'owner' });
  await gotoCrmRoute(page, '?analyticsTab=payroll#analytics');
  const payroll = page.getByRole('tab', { name: /Зарплата и KPI/ });
  await expect(payroll).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: /Обзор, P&L/ }).click();
  await expect(payroll).toHaveAttribute('aria-selected', 'false');
  await page.goBack();
  await expect(payroll).toHaveAttribute('aria-selected', 'true');
});

test('Ссылка на вкладку зарплаты не открывает аналитику продавцу', async ({ page }) => {
  await setupMockCrm(page, { role: 'seller' });
  await gotoCrmRoute(page, '?analyticsTab=payroll#analytics');
  await expect(page.getByTestId('pos-catalog-top-toolbar')).toBeVisible();
  await expect(page.getByRole('tab', { name: /Зарплата и KPI/ })).toHaveCount(0);
});

test('Потеря сети после отправки не означает продажу. Очередь переживает перезагрузку', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ctrl = await setupMockCrm(page, { role: 'owner' });
  const ids: string[] = [];
  let offline = true;
  await page.route('**/rest/v1/rpc/create_pos_sale_once*', async route => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    ids.push(req.postDataJSON().p_request);
    if (offline) return route.abort('failed');
    return route.fallback();
  });
  await gotoCrmRoute(page, '/pos');
  await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Пропустить' }).click();
  await page.getByRole('button', { name: /Пробить чек/i }).click();
  await expect(page.getByTestId('offline-sync-pending-badge')).toBeVisible();
  await expect(page.getByText(/Чек №.*проведён/i)).toHaveCount(0);
  expect(ids.length).toBeGreaterThan(0);
  expect(ids[0]).toBeTruthy();
  const salesBefore = ctrl.db.sales.length;
  offline = false;
  await page.reload();
  await expect(page.getByTestId('pos-catalog-top-toolbar')).toBeVisible();
  await expect.poll(() => ctrl.db.sales.length).toBe(salesBefore + 1);
  expect(ids.length).toBeGreaterThan(1);
  expect(new Set(ids).size).toBe(1);
  await expect(page.getByTestId('offline-sync-pending-badge')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Отложить чек' })).toBeDisabled();
});

test('Свой активный чек восстанавливается только на исходном терминале', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ctrl = await setupMockCrm(page, { role: 'owner' });
  await gotoCrmRoute(page, '/pos');
  const park = page.getByRole('button', { name: 'Отложить чек' });
  await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Пропустить' }).click();
  await expect(park).toBeEnabled();
  await page.reload();
  await expect(park).toBeEnabled();
  const original = await page.evaluate(() => {
    const key = 'icase_terminal_v1';
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('Терминал не сохранён');
    localStorage.setItem(key, JSON.stringify({ __v: 1, data: 'bbbcccdd-5555-4444-aaaa-bbbbbbbbbbbb' }));
    return raw;
  });
  await page.reload();
  await expect(page.getByTestId('pos-catalog-top-toolbar')).toBeVisible();
  await expect(park).toBeDisabled();
  await page.evaluate(raw => localStorage.setItem('icase_terminal_v1', raw), original);
  await page.reload();
  await expect(park).toBeEnabled();
  expect(ctrl.pageErrors).toEqual([]);
});

test('Смена закрылась без связи. Сверка склада не удаляет чек и не отправляет его в следующую смену', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ctrl = await setupMockCrm(page, { role: 'owner' });
  let requests = 0;
  await page.route('**/rest/v1/rpc/create_pos_sale_once*', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    requests++;
    return route.abort('failed');
  });
  await gotoCrmRoute(page, '/pos');
  await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Пропустить' }).click();
  await page.getByRole('button', { name: /Пробить чек/i }).click();
  await expect(page.getByTestId('offline-sync-pending-badge')).toBeVisible();
  const before = requests;
  expect(before).toBeGreaterThan(0);
  ctrl.db.shifts[0].id = 'shift-next';
  await page.reload();
  const conflict = page.getByTestId('offline-sync-conflict-badge');
  await conflict.click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByText(/Точка или смена изменилась/)).toBeVisible();
  await modal.getByRole('button', { name: 'Сверить остатки' }).click();
  await expect(page.getByText('Обновление запрошено')).toBeVisible();
  await expect(modal.getByRole('button', { name: 'Отменить дубль' })).toBeVisible();
  await page.reload();
  await expect(conflict).toBeVisible();
  expect(requests).toBe(before);
});
