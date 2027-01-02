import { chromium, expect } from '@playwright/test';
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { pointName, taskName, repairName, productName } from './server.mjs';

const crm = 'https://crm.icase.localhost';
const api = 'https://api.icase.localhost';
const button = (root, name) => root.getByRole('button', { name, exact: true });
const header = 'Операционная панель точки «' + pointName + '»';
const flags = {
  enableOperationsCenter: true, enableTransactionalDocuments: false, enableOutboxAutoReplay: false,
  enablePosQuickCrossSell: true, enableMarketPriceAdvisor: false, enableRepairSmartIntake: true,
  enableTelegramAutoCloudBackup: false, enableExtendedFlightRecorder: true,
  enableExperimentalTurboBatchScan: false, enableExperimentalCompactPosCards: false,
};

async function forLocalStack(route) {
  const u = new URL(route.request().url());
  if ((u.origin === crm && !/^\/(ext|api|price-monitor)(\/|$)/.test(u.pathname)) ||
      (u.origin === api && /^\/(auth|rest|realtime|storage)\/v1\//.test(u.pathname))) {
    return route.continue();
  }
  return route.abort('blockedbyclient');
}

async function pointOptions(page) {
  const name = 'Выбор торговой точки для сводки дня';
  await page.getByRole('textbox', { name, exact: true }).click();
  const options = page.getByRole('listbox', { name, exact: true });
  await expect(options).toBeVisible();
  return options;
}

async function selectPoint(page, name) {
  const label = page.getByText('Операционная панель точки «' + name + '»', { exact: true });
  if (!await label.isVisible()) {
    const options = await pointOptions(page);
    await options.getByRole('option', { name, exact: true }).click();
  }
  await expect(label).toBeVisible();
}

async function checkLayout(dialog, page, label, stage) {
  await expect.poll(() => dialog.evaluate(root => {
    const controls = [...root.querySelectorAll('button,input,textarea')].filter(el => el.clientWidth > 0);
    const fits = el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= -1 && rect.right <= innerWidth + 1;
    };
    return fits(root) && root.scrollWidth <= root.clientWidth + 1 && controls.every(fits);
  })).toBe(true);
  await page.screenshot({ path: 'stage6-results/' + stage + '-' + label + '.png', animations: 'disabled' });
}

export async function inspect(stage, version) {
  const browser = await chromium.launch({
    args: ['--host-resolver-rules=MAP crm.icase.localhost 127.0.0.1, MAP api.icase.localhost 127.0.0.1, MAP * ~NOTFOUND'],
  });
  const errors = [];
  const failures = new Set();
  let step = 'startup';
  try {
    mkdirSync('stage6-results', { recursive: true });
    const width = { before: 1366, upgrade: 1366, restored: 360, rollback: 390 }[stage];
    const context = await browser.newContext({
      viewport: { width, height: 900 }, serviceWorkers: 'block', locale: 'ru-RU', timezoneId: 'Europe/Moscow',
    });
    await context.route('**/*', forLocalStack);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', err => errors.push(err.name));
    page.on('response', r => {
      const url = new URL(r.url());
      if (url.origin === api && r.status() >= 400) {
        failures.add(r.status() + ' ' + url.pathname.split('/').slice(0, 5).join('/'));
      }
    });
    step = 'HTTPS login';
    const premature = [];
    let signedIn = false;
    page.on('request', request => {
      if (!signedIn && request.url().startsWith(api + '/rest/v1/points?')) premature.push('points');
    });
    page.on('response', r => {
      if (r.url().startsWith(api + '/auth/v1/token') && r.ok()) signedIn = true;
    });
    await page.goto(crm + '/#summary', { waitUntil: 'domcontentloaded' });
    await page.locator('input[type=email]').waitFor();
    assert.equal(await page.evaluate(() => window.ICASE_CONFIG.supabaseUrl), api);
    assert.equal(await page.evaluate(() => window.ICASE_CONFIG.version), version);
    await page.locator('input[type=email]').fill(process.env.OWNER_EMAIL);
    await page.locator('input[type=password]').fill(process.env.OWNER_PASSWORD);
    await button(page, 'Войти в систему').click();
    await expect(page.getByText(/Операционная панель точки/)).toBeVisible({ timeout: 20000 });
    await expect(button(page, 'Центр управления')).toHaveCount(0);
    step = 'authenticated location access';
    assert.deepEqual(premature, [], 'Location query before authentication');
    assert.ok(!failures.has('401 /rest/v1/points'));
    step = 'point selection';
    await selectPoint(page, pointName);
    await page.evaluate(data => {
      localStorage.setItem('crm_feature_flags_v1', JSON.stringify({ __v: 1, data }));
    }, flags);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText(header, { exact: true })).toBeVisible({ timeout: 20000 });
    console.log('PASS QA6 HTTPS browser login, default flag off, session and point survived reload');
    const d = page.getByRole('dialog', { name: 'Центр управления' });
    async function openCenter() {
      await button(page, 'Центр управления').click();
      await expect(d.getByText('Мои задачи', { exact: true })).toBeVisible();
    }
    await openCenter();
    step = 'task state';
    if (stage === 'before') {
      await d.getByLabel('Поручение').fill(taskName);
      await button(d, 'Добавить задачу').click();
      await expect(d.getByText(taskName, { exact: true })).toBeVisible();
      await button(d, 'Выполнено').click();
      await expect(d.getByText('В этом списке пока нет задач')).toBeVisible();
    }
    await d.getByLabel('Показать закрытые').check();
    await expect(d.getByText(taskName, { exact: true })).toBeVisible();
    await expect(d.getByText('Выполнено', { exact: true })).toBeVisible();
    await checkLayout(d, page, 'tasks', stage);
    console.log('PASS QA6 completed task through authenticated UI');
    step = 'sales';
    await button(d, 'Продажи').click();
    await expect(d.getByText(productName, { exact: false }).first()).toBeVisible();
    await expect(d.getByText(/Аванс 20\s*₽ · остаток 103,45/)).toBeVisible();
    await checkLayout(d, page, step, stage);
    step = 'repairs';
    await button(d, 'Ремонты').click();
    await expect(d.getByText(repairName, { exact: false })).toBeVisible();
    await checkLayout(d, page, step, stage);
    step = 'purchases';
    await button(d, 'Закупки').click();
    await expect(d.getByText(/Документов 1 ·/)).toBeVisible();
    await checkLayout(d, page, step, stage);
    step = 'finance';
    await button(d, 'Финансы').click();
    await expect(d.getByText('Расчётный результат')).toBeVisible({ timeout: 15000 });
    await expect(d.getByText('Выручка после возвратов').locator('..')).toContainText(/123,45\s*₽/);
    await expect(d.getByText('Себестоимость с запчастями').locator('..')).toContainText(/70\s*₽/);
    await expect(d.getByText('Маржа', { exact: true }).locator('..')).toContainText(/53,45\s*₽/);
    await expect(d.getByText('Изменение по журналу')).toBeVisible();
    await checkLayout(d, page, step, stage);
    step = 'analytics';
    await button(d, 'Аналитика').click();
    await button(d, '7 дней').click();
    await expect(d.getByText('Топ-30 по выручке')).toBeVisible({ timeout: 15000 });
    await checkLayout(d, page, step, stage);
    step = 'health';
    await button(d, 'Состояние').click();
    await expect(d.getByText(/Не отправлено · 0/)).toBeVisible();
    await expect(d.getByText(/Расхождения закрытых смен за 30 дней · 0/)).toBeVisible();
    await checkLayout(d, page, step, stage);
    console.log('PASS QA6 seven areas, advances, receipt, revenue 123.45, cost 70, margin 53.45, layout ' + width);
    step = 'point isolation';
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    const options = await pointOptions(page);
    const other = options.getByRole('option', { name: /^Smoke-точка-/ }).first();
    const otherName = await other.innerText();
    await other.click();
    await expect(page.getByText('Операционная панель точки «' + otherName.trim() + '»')).toBeVisible();
    await openCenter();
    await d.getByLabel('Показать закрытые').check();
    await expect(d.getByText('В этом списке пока нет задач')).toBeVisible();
    await expect(d.getByText(taskName)).toHaveCount(0);
    await button(d, 'Ремонты').click();
    await expect(d.getByText('Нет ремонтов по фильтру')).toBeVisible();
    await expect(d.getByText(repairName, { exact: false })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await selectPoint(page, pointName);
    await openCenter();
    step = 'repair navigation';
    await button(d, 'Ремонты').click();
    await button(d, 'Открыть ремонт').click();
    await expect(page).toHaveURL(/repair/);
    await expect(page.getByRole('dialog').getByText(repairName, { exact: false }).first()).toBeVisible({ timeout: 15000 });
    assert.equal(errors.length, 0, 'Uncaught page errors');
    assert.ok(!failures.has('401 /rest/v1/points'), 'Unauthenticated location request on reload');
    console.log('PASS QA6 two-point isolation, repair handoff and no uncaught browser errors');
  } catch (error) {
    // Limit diagnostics to the failing step and synthetic business values. No HTTP headers or page dumps.
    console.error('QA6 browser step:', step);
    if (step === 'HTTPS login') throw new Error('Unable to verify login or test version');
    throw error;
  } finally {
    if (failures.size) console.log('QA6 API responses for review:', [...failures].join(', '));
    await browser.close();
  }
}
