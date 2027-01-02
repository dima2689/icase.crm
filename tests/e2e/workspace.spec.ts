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
