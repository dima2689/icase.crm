import { expect, test, type Locator, type Page } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

async function launch(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('crm_feature_flags_v1', JSON.stringify({ __v: 1, data: {
      enableOperationsCenter: true, enableTransactionalDocuments: false, enableOutboxAutoReplay: true,
      enablePosQuickCrossSell: true, enableMarketPriceAdvisor: true, enableRepairSmartIntake: true,
      enableTelegramAutoCloudBackup: true, enableExtendedFlightRecorder: true,
      enableExperimentalTurboBatchScan: false, enableExperimentalCompactPosCards: false,
    } }));
  });
  await gotoCrmRoute(page, '/summary');
  await page.getByRole('button', { name: 'Центр управления', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Центр управления' });
  await expect(dialog.getByText('Мои задачи', { exact: true })).toBeVisible();
  return dialog;
}

function button(root: Locator, name: string) {
  return root.getByRole('button', { name, exact: true });
}

async function fits(dialog: Locator) {
  await expect.poll(() => dialog.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const controls = Array.from(el.querySelectorAll('button, input, textarea')).filter(n => n.clientWidth);
    return rect.width <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1 &&
      controls.every(n => n.getBoundingClientRect().right <= innerWidth + 1 && n.getBoundingClientRect().left >= -1);
  })).toBe(true);
}

test('Сводка с выключенным центром не читает задачи и закупки', async ({ page }) => {
  await setupMockCrm(page, { role: 'owner' });
  let calls = 0;
  page.on('request', r => { if (/rest\/v1\/(tasks|fin_ops|purchase_orders)\?/.test(r.url())) calls++; });
  await gotoCrmRoute(page, '/summary');
  await expect(page.getByText(/Операционная панель точки/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Центр управления' })).toHaveCount(0);
  expect(calls).toBe(0);
});

test('360 · продавец создаёт и завершает свою задачу без запроса финансов', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const { db } = await setupMockCrm(page, { role: 'seller' });
  let privileged = 0;
  page.on('request', r => { if (/rest\/v1\/(fin_ops|debts|purchase_orders|fin_categories)\?/.test(r.url())) privileged++; });
  const d = await launch(page);
  for (const name of ['Закупки', 'Финансы', 'Аналитика']) await expect(button(d, name)).toHaveCount(0);
  await d.getByLabel('Поручение').fill('Сверить резерв');
  await fits(d);
  await button(d, 'Добавить задачу').click();
  await expect(d.getByText('Сверить резерв')).toBeVisible();
  expect(db.tasks[0]).toMatchObject({ status: 'open', point_id: 'loc-main', assignee: db.activeEmployee.id });
  await button(d, 'Выполнено').click();
  await expect(d.getByText('Сверить резерв')).toHaveCount(0);
  await d.getByLabel('Показать закрытые').check();
  await expect(d.getByText('Сверить резерв')).toBeVisible();
  expect(db.tasks[0]).toMatchObject({ status: 'done', done_by: db.activeEmployee.id });
  expect(privileged).toBe(0);
});

test('390 · текст о поступлении, защита от дубля и контроль ремонта без проведения документов', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { db } = await setupMockCrm(page, { role: 'owner' });
  db.preorders[0].status = 'arrived';
  db.repairs[0].status = 'ready';
  db.repair_services.splice(0);
  const initial = db.sales.length;
  const d = await launch(page);
  await button(d, 'Продажи').click();
  await button(d, 'Текст для клиента').click();
  await expect(d.getByRole('textbox', { name: 'Текст для клиента' })).toHaveValue(/P-301/);
  await expect(button(d, 'К выдаче в кассе')).toBeVisible();
  await button(d, 'В мои задачи').click();
  await expect(button(d, 'Уже в задачах')).toBeDisabled();
  await fits(d);
  await button(d, 'Ремонты').click();
  await expect(d.getByText(/Нет работ/)).toBeVisible();
  await fits(d);
  await button(d, 'Состояние').click();
  await expect(d.getByText(/Ремонты с замечаниями · 1/)).toBeVisible();
  await fits(d);
  expect(db.tasks).toHaveLength(1);
  expect(db.sales).toHaveLength(initial);
  expect(db.repairs[0].status).toBe('ready');
  await button(d, 'К проверке ремонта').click();
  await button(d, 'Открыть ремонт').click();
  await expect(d).toHaveCount(0);
  await expect(page).toHaveURL(/repair/);
});

test('Отклонение записи сохраняет ввод, нет ложного подтверждения', async ({ page }) => {
  const { db } = await setupMockCrm(page, { role: 'owner' });
  await page.route('**/rest/v1/tasks*', route => route.request().method() !== 'POST' ? route.fallback() :
    route.fulfill({ status: 403, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ code: '42501', message: 'Отказ' }) }));
  const d = await launch(page);
  await d.getByLabel('Поручение').fill('Проверить оплату');
  await button(d, 'Добавить задачу').click();
  await expect(d.getByText(/Запись не подтверждена/)).toBeVisible();
  await expect(d.getByLabel('Поручение')).toHaveValue('Проверить оплату');
  await expect(d.getByText('Задача сохранена')).toHaveCount(0);
  expect(db.tasks).toHaveLength(0);
});

for (const width of [360, 1366]) {
  test(width + ' · сверка поставок, финансов и аналитики владельца', async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    const { db } = await setupMockCrm(page, { role: 'admin' });
    Object.assign(db.suppliers[0], { price_updated_at: null });
    db.stock_docs[0].po_id = 'po-1';
    db.sale_items.forEach((s, i) => { s.id = String(i + 1); });
    Object.assign(db, {
      purchase_orders: [{ id: 'po-1', num: 'ЗП-12', wh_id: 'wh-cash', status: 'partial',
        supplier_id: 'sup-1', expected_date: '2021-01-01' }],
      purchase_order_lines: [{ id: 1, po_id: 'po-1', product_id: 'prod-16pro-256', qty: 3, cost: 50, received: 1 }],
      debts: [{ id: 'd', kind: 'supplier', direction: 'out', doc_id: 'doc-seed-1', amount: 50, status: 'open' }],
      fin_ops: [{ id: 'o', debt_id: 'd', amount: 20, cancelled_at: null, kind: 'out', point_id: 'loc-main',
        op_date: new Date().toISOString().slice(0, 10), category_id: null }],
      fin_categories: [],
    });
    const d = await launch(page);
    await button(d, 'Закупки').click();
    await expect(d.getByText(/Осталось получить 2/)).toBeVisible();
    await expect(d.getByText(/остаток по долгам 30/)).toBeVisible();
    await fits(d);
    await button(d, 'Финансы').click();
    await expect(d.getByText('Расчётный результат')).toBeVisible();
    await expect(d.getByText(/Расход · Без статьи · 20/)).toBeVisible();
    await fits(d);
    await button(d, 'Аналитика').click();
    await button(d, '7 дней').click();
    await expect(d.getByText('Топ-30 по выручке')).toBeVisible();
    await fits(d);
    await page.route('**/rest/v1/sale_payments*', route => route.request().method() !== 'GET' ? route.fallback() :
      route.fulfill({ status: 500, headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json', body: JSON.stringify({ message: 'test' }) }));
    await button(d, '90 дней').click();
    await expect(d.getByText(/Не удалось сверить все документы/)).toBeVisible();
    await expect(d.getByText('Топ-30 по выручке')).toHaveCount(0);
  });
}

test('Стоимость запчасти 251-го ремонта включена в отчёт, запросы ограничены по длине', async ({ page }) => {
  const { db } = await setupMockCrm(page, { role: 'admin' });
  db.sales.length = 0;
  const seed = db.repairs[0];
  const closed = new Date().toISOString();
  db.repairs.splice(0, 1, ...Array.from({ length: 251 }, (_, i) => ({
    ...seed, id: 'rep-' + i, num: 'Р-' + i, status: 'done', closed_at: closed, final_price: 50,
  })));
  db.repair_parts.push({ id: 777, repair_id: 'rep-250', product_id: 'prod-16pro-256', qty: 2, returned: false });
  await page.route('**/rest/v1/rpc/costs_repair_parts*', route => route.request().method() !== 'POST' ? route.fallback() :
    route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify([{ id: 777, cost: 17 }]) }));
  const d = await launch(page);
  const lengths: number[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.method() === 'GET' && url.pathname.endsWith('/repair_parts') &&
        url.searchParams.get('select') === 'id,repair_id,product_id,qty,returned') {
      lengths.push((url.searchParams.get('repair_id') ?? '').split(',').length);
    }
  });
  await button(d, 'Финансы').click();
  await expect(d.getByText('Себестоимость с запчастями').locator('..')).toContainText(/34\s*₽/);
  expect(lengths).toEqual([80, 80, 80, 11]);
});
