import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

test('Отклонённая транзакция не закрывает чек и не запускает старую продажу', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ctrl = await setupMockCrm(page, { role: 'owner' });
  await page.addInitScript(() => {
    localStorage.setItem('crm_feature_flags_v1', JSON.stringify({ __v: 1, data: {
      enableTransactionalDocuments: true, enableOutboxAutoReplay: true,
      enablePosQuickCrossSell: true, enableMarketPriceAdvisor: true, enableRepairSmartIntake: true,
      enableTelegramAutoCloudBackup: true, enableExtendedFlightRecorder: true,
      enableExperimentalTurboBatchScan: false, enableExperimentalCompactPosCards: false,
    } }));
  });
  const ids: string[] = [];
  let previousApiCalls = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && /rpc\/(create_pos_sale_once|preorder_sell|preorder_update)/.test(request.url())) previousApiCalls++;
  });
  await page.route('**/rest/v1/rpc/icase3_checkout*', route => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    ids.push(req.postDataJSON().p_request);
    return route.fulfill({ status: 400, contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ code: '23514', message: 'Сверьте остаток товара' }) });
  });
  await gotoCrmRoute(page, '/pos');
  const before = ctrl.db.sales.length;
  await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Пропустить' }).click();
  const sell = page.getByRole('button', { name: /Пробить чек/i });
  await sell.click();
  await expect(page.getByText('Ошибка проведения продажи')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Отложить чек' })).toBeEnabled();
  await expect(page.getByTestId('offline-sync-pending-badge')).toHaveCount(0);
  await page.reload();
  await sell.click();
  await expect(page.getByText('Ошибка проведения продажи')).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBeTruthy();
  expect(ids[1]).toBe(ids[0]);
  expect(previousApiCalls).toBe(0);
  expect(ctrl.db.sales.length).toBe(before);
  expect(ctrl.pageErrors).toEqual([]);
});

for (const width of [390, 1366]) {
  test('Журнал открывается из истории смен и показывает операцию за первой страницей, ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const ctrl = await setupMockCrm(page, { role: 'owner' });
    const shift = ctrl.db.shifts[0];
    for (let i=0; i<505; i++) {
      ctrl.db.cash_ops.push({ ...ctrl.db.cash_ops[0], id: 'qa-ledger-' + i,
        shift_id: shift.id, point_id: shift.point_id, type: 'sale', method: 'cash',
        ref: 'F-' + i, amount: 0.01, note: 'QA операция ' + i });
    }
    await gotoCrmRoute(page, '/shifts');
    await page.getByRole('tab', { name: 'История смен и операций' }).click();
    await page.getByRole('button', { name: /^Операции \(/ }).first().click();
    const modal = page.getByRole('dialog');
    const filter = modal.getByRole('textbox', { name: 'Поиск по журналу' });
    await expect(filter).toBeVisible();
    await filter.fill('QA операция 504');
    await expect(modal.getByText('QA операция 504', { exact: true })).toHaveCount(1);
    await filter.fill('QA операция 0');
    await expect(modal.getByText('QA операция 0', { exact: true })).toHaveCount(1);
    expect(await modal.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await modal.getByText('Внесения и расходы', { exact: true }).click();
    await expect(modal.getByText('QA операция 0', { exact: true })).toHaveCount(0);
    expect(ctrl.pageErrors).toEqual([]);
  });
}

test('Ссылка на журнал не открывает историю смен продавцу', async ({ page }) => {
  const ctrl = await setupMockCrm(page, { role: 'seller' });
  await gotoCrmRoute(page, '?shift=shift%3A' + ctrl.db.shifts[0].id + '#shifts');
  await expect(page.getByRole('heading', { name: 'Смены и касса' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'История смен и операций' })).toHaveCount(0);
  await expect(page.getByText(/Кассовые операции · Смена/)).toHaveCount(0);
  expect(ctrl.pageErrors).toEqual([]);
});
