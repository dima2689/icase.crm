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
  await page.mouse.move(0,0);
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => { await document.fonts.ready; });
  // Wait for table measurement, lazy PDF designer and chart rendering.
  await page.waitForTimeout(/printing|analytics|summary|receive/.test(name) ? 2500 : 1100);
  await expect(page.locator('body')).not.toContainText(/Invalid Date|\bNaN\b|\bundefined\b|\[object Object\]/);
  // Pixel comparison tolerates minor raster colour noise. Check exact CSS colours separately.
  const palette = await page.evaluate(() => {
    const colours = new Set<string>();
    for (const element of document.body.querySelectorAll('*')) {
      if (element.localName !== 'stop' && !element.getClientRects().length) continue;
      const s = getComputedStyle(element);
      for (const value of [s.color,s.backgroundColor,s.borderTopColor,s.borderRightColor,
        s.borderBottomColor,s.borderLeftColor,s.fill,s.stroke,s.boxShadow,s.textShadow]) {
        // React useId varies with render order. Keep the gradient name and compare its stops.
        colours.add(value.replace(/^(url\("#):r[a-z0-9]+:(?=-)/i,'$1:react:'));
      }
      if (element.localName === 'stop') colours.add(s.stopColor + '/' + s.stopOpacity);
    }
    return [...colours].sort();
  });
  const paletteFile = '/' + name + '.json';
  fs.writeFileSync('ui-results/' + pass + paletteFile, JSON.stringify(palette,null,2));
  if (pass === 'actual') {
    expect.soft(palette, name + ' CSS colours').toEqual(
      JSON.parse(fs.readFileSync('ui-results/expected' + paletteFile,'utf8')));
  }
  // Two captures of the same Locations panel showed up to 48 raster pixels of noise.
  // Check visible content, SVG paths, computed styles and layout independently here.
  const locations = name === 'owner-settings' || name === 'owner-settings-tab-0';
  if (locations) {
    const layout = await page.locator('main').first().evaluate(root => ({
      text: root.innerText,
      nodes: [...root.querySelectorAll('*')].filter(el => el.getClientRects().length).map(el => {
        const s = getComputedStyle(el);
        const b = el.getBoundingClientRect();
        return [el.localName,b.x,b.y,b.width,b.height,el.getAttribute('d'),el.getAttribute('src'),
          el.getAttribute('aria-label'),s.color,s.backgroundColor,s.border,s.font,s.boxShadow,
          s.padding,s.margin,s.borderRadius,s.opacity,s.stroke,s.fill];
      }),
    }));
    const layoutFile = '/' + name + '-layout.json';
    fs.writeFileSync('ui-results/' + pass + layoutFile, JSON.stringify(layout,null,2));
    if (pass === 'actual') expect.soft(layout, name + ' layout').toEqual(
      JSON.parse(fs.readFileSync('ui-results/expected' + layoutFile,'utf8')));
  }
  const png = name + '.png';
  const options = { animations: 'disabled', caret: 'hide', fullPage: true } as const;
  let image = await page.screenshot(options);
  let stable = 0;
  for (let i=0; i<12 && stable<2; i++) {
    await page.waitForTimeout(200);
    const next = await page.screenshot(options);
    stable = next.equals(image) ? stable + 1 : 0;
    image = next;
  }
  fs.writeFileSync('ui-results/' + pass + '/' + png, image);
  expect(stable, 'Unstable screenshot: ' + name).toBe(2);
  if (pass === 'actual') {
    expect(fs.existsSync('ui-results/expected/' + png)).toBe(true);
    expect.soft(image).toMatchSnapshot(png, { threshold: 0.1, maxDiffPixels: 0 });
  }
}
async function start(page: Page, role: string, route: string) {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const css = document.createElement('style');
      css.textContent = '*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;scroll-behavior:auto!important}';
      document.head.appendChild(css);
    });
  });
  await page.clock.setFixedTime(new Date('2026-12-24T10:00:00Z'));
  const ctrl = await setupMockCrm(page, {
    role: role === 'seller' ? 'seller' : 'admin', rawEmployeePatch: { role },
  });
  if (route === 'settings') {
    // Let the mock request span the Mantine loader transition, as on a network.
    await page.route(/\/rest\/v1\/(points|warehouses)(\?|$)/, async request => {
      await new Promise(resolve => setTimeout(resolve, 350));
      await request.fallback();
    });
  }
  if (route === 'customer-display') {
    await page.goto('http://icase.test/customer-display');
    await expect(page.getByText(/Добро пожаловать/).first()).toBeVisible();
  } else {
    await gotoCrmRoute(page, '/' + route);
    await expect(page.locator('main').first()).toHaveText(/\S/);
    if (route === 'settings') {
      const refresh = page.locator('main').getByRole('button', { name: 'Обновить', exact: true }).first();
      await expect(refresh).toBeEnabled();
      await refresh.click();
      await expect(refresh).toBeDisabled();
      await expect(refresh).toBeEnabled();
      await expect(refresh.locator('.mantine-Loader-root')).toHaveCount(0);
    }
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
