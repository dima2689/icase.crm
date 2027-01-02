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
function review(name: string, reason: string) {
  const note = name + ' — ' + reason;
  fs.appendFileSync('ui-results/review.md', '- ' + note + '\n');
  console.log('::notice::' + note);
}
async function capture(page: Page, name: string) {
  await page.mouse.move(0,0);
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => { await document.fonts.ready; });
  // Wait for table measurement, lazy PDF designer and chart rendering.
  await page.waitForTimeout(/printing|analytics|summary|receive/.test(name) ? 2500 : 1100);
  await expect(page.locator('body')).not.toContainText(/Invalid Date|\bNaN\b|\bundefined\b|\[object Object\]/);
  const style = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    // Chromium 131 does not enumerate custom properties in computed style.
    const sizes = ['xs','sm','md','lg','xl'];
    const names = ['font-family','font-family-monospace','headings-font-family',
      'headings-font-weight','radius-default','primary-color-filled','primary-color-light',
      'color-body','color-text','color-dimmed','color-white','color-black','line-height',
      ...['radius','shadow','spacing','font-size','line-height'].flatMap(k => sizes.map(size => k + '-' + size)),
      ...[1,2,3,4,5,6].flatMap(level => ['font-size','font-weight','line-height'].map(k => 'h' + level + '-' + k)),
      ...['dark','gray','red','pink','grape','violet','indigo','blue','cyan','teal','green','lime','yellow','orange']
        .flatMap(c => Array.from({length:10},(_,i) => 'color-' + c + '-' + i)),
    ];
    const tokens = names.map(k => [k,root.getPropertyValue('--mantine-' + k).trim()])
      .filter(([,value]) => Boolean(value));
    const theme = {
      tokens, font: body.fontFamily, size: body.fontSize, weight: body.fontWeight,
      color: body.color, background: body.backgroundColor, lineHeight: body.lineHeight,
    };
    const colours = new Set<string>();
    const fonts = new Set<string>();
    for (const element of document.body.querySelectorAll('*')) {
      if (element.localName !== 'stop' && !element.getClientRects().length) continue;
      const s = getComputedStyle(element);
      fonts.add(s.fontFamily);
      for (const value of [s.color,s.backgroundColor,s.borderColor,s.fill,s.stroke,s.boxShadow,s.textShadow]) {
        colours.add(value.replace(/^(url\("#):r[a-z0-9]+:(?=-)/i,'$1:react:'));
      }
      if (element.localName === 'stop') colours.add(s.stopColor + '/' + s.stopOpacity);
    }
    const overflow = Math.max(0, document.documentElement.scrollWidth - innerWidth);
    return { theme, overflow, colours: [...colours].sort(), fonts: [...fonts].sort() };
  });
  const file = '/' + name + '.json';
  fs.writeFileSync('ui-results/' + pass + file, JSON.stringify(style,null,2));
  expect(style.theme.tokens.length, 'Mantine theme missing').toBeGreaterThan(0);
  const known = fs.existsSync('ui-results/expected' + file);
  if (pass === 'actual') {
    const baseline = known ? file : '/owner-pos.json';
    const before = JSON.parse(fs.readFileSync('ui-results/expected' + baseline,'utf8'));
    expect.soft(style.theme, name + ' global theme').toEqual(before.theme);
    expect.soft(style.overflow, name + ' horizontal overflow').toBeLessThanOrEqual(known ? before.overflow : 0);
    if (!known) review(name, 'новый экран или вкладка');
    else {
      if (style.colours.some(c => !before.colours.includes(c))) review(name, 'проверить новые оттенки и тени');
      if (style.fonts.some(font => !before.fonts.includes(font))) review(name, 'проверить локальные шрифты');
    }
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
  if (pass === 'actual' && known) {
    expect(fs.existsSync('ui-results/expected/' + png)).toBe(true);
    try {
      expect(image).toMatchSnapshot(png, { threshold: 0.1, maxDiffPixels: 0 });
    } catch (error) {
      // Only a completed image comparison is advisory. Infrastructure failures stay fatal.
      if (!(error instanceof Error) || !/pixels? .*are different|Expected an image/.test(error.message)) throw error;
      review(name, 'изменился снимок, сравнить expected и actual');
    }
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
