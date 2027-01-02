import { test, expect, type Page } from '@playwright/test';
import { setupMockCrm, gotoCrmRoute } from './frozen/e2e/helpers/mockApi';
import fs from 'node:fs';

const owner = ['pos','summary','preorders','stock','stock/inventory','repairs','shifts',
  'clients','price-monitor','telegram-bot','tradein-bot','analytics','printing','settings'];
const roles = {
  owner,
  guest: ['customer-display'],
  seller: ['pos','summary','preorders','stock','repairs','shifts','clients','printing'],
  manager: ['summary','stock','analytics'],
  master: ['repairs','clients'],
  storekeeper: ['stock','price-monitor'],
};
const pass = process.env.UI_PASS!;
async function capture(page: Page, name: string) {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(500);
  await expect(page.locator('body')).not.toContainText(/Invalid Date|\bNaN\b|\bundefined\b|\[object Object\]/);
  const png = name + '.png';
  const options = { animations: 'disabled', caret: 'hide', fullPage: true } as const;
  if (pass === 'actual') {
    expect(fs.existsSync('ui-results/expected/' + png)).toBe(true);
    await expect.soft(page).toHaveScreenshot(png, { ...options, threshold: 0, maxDiffPixels: 0, timeout: 4000 });
  }
  await page.screenshot({ ...options, path: 'ui-results/' + pass + '/' + png });
}
async function start(page: Page, role: string, route: string) {
  await page.clock.setFixedTime(new Date('2026-12-24T10:00:00Z'));
  const ctrl = await setupMockCrm(page, {
    role: role === 'seller' ? 'seller' : 'admin', rawEmployeePatch: { role },
  });
  if (route === 'customer-display') {
    await page.goto('http://icase.test/customer-display');
    await expect(page.getByText(/Добро пожаловать/).first()).toBeVisible();
  } else {
    await gotoCrmRoute(page, '/' + route);
    await expect(page.locator('main').first()).toHaveText(/\S/);
    await expect.poll(() => new URL(page.url()).hash.split('?')[0]).toBe('#' + route);
  }
  return ctrl;
}
for (const [role, routes] of Object.entries(roles)) {
  for (const route of routes) {
    test(role + ' / ' + route, async ({page}) => {
      const ctrl = await start(page, role, route);
      const key = role + '-' + route.replace('/', '-');
      await capture(page, key);
      if (role === 'owner') {
        const tabs = page.locator('main [role="tab"]:visible');
        const count = await tabs.count();
        if (route === 'settings') expect(count).toBeGreaterThanOrEqual(10);
        for (let i=0; i<count; i++) {
          const tab = tabs.nth(i);
          if (await tab.isDisabled()) continue;
          await tab.click();
          await expect(tab).toHaveAttribute('aria-selected', 'true');
          await capture(page, key + '-tab-' + i);
        }
      }
      expect(ctrl.pageErrors).toEqual([]);
      expect(ctrl.failedAssetResponses).toEqual([]);
    });
  }
}
const dialogs: [string,string,string][] = [
  ['warranty','pos','F9'],
  ['receive','stock','main button:has-text("Приёмка товара")'],
  ['repair','repairs','main button:has-text("Принять"), main button:has-text("Новый заказ")'],
  ['preorder','preorders','main button:has-text("Предзаказ"), main button:has-text("Оформить"), main button:has-text("Новый")'],
  ['client','clients','main button:has-text("Клиент"), main button:has-text("Добавить")'],
  ['receipt','shifts','main :text("S-1001"):visible'],
  ['details','repairs','main :text("R-501"):visible'],
];
for (const [name,route,selector] of dialogs) {
  test('dialog / ' + name, async ({page}) => {
    const ctrl = await start(page,'owner',route);
    if (selector === 'F9') await page.keyboard.press('F9');
    else await page.locator(selector.split(', ').map(s=>s+':visible').join(', ')).first().click();
    await expect(page.getByRole('dialog').last()).toBeVisible();
    await capture(page,'dialog-' + name);
    expect(ctrl.pageErrors).toEqual([]);
    expect(ctrl.failedAssetResponses).toEqual([]);
  });
}
