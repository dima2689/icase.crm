import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

const ALL_CRM_ROUTES = [
  '/summary',
  '/pos',
  '/stock',
  '/stock/inventory',
  '/shifts',
  '/repairs',
  '/clients',
  '/preorders',
  '/analytics',
  '/print',
  '/price-monitor',
  '/settings',
] as const;

const FORBIDDEN_TEXT_PATTERN = /\bundefined\b|\bNaN\b|Invalid Date|\[object Object\]/;

async function assertCleanScreenContent(page: import('@playwright/test').Page, contextLabel: string) {
  const mainText = await page.locator('main').innerText();
  expect(
    mainText,
    `Обнаружен мусорный текст (undefined / NaN / Invalid Date / [object Object]) на экране: ${contextLabel}`,
  ).not.toMatch(FORBIDDEN_TEXT_PATTERN);
}

test.describe('Навигация по всем экранам и переключение всех вкладок', () => {
  test('обходит все 12 роутов CRM без ошибок рендера и без undefined / NaN / Invalid Date', async ({
    page,
  }) => {
    const ctrl = await setupMockCrm(page, { role: 'admin' });

    for (const route of ALL_CRM_ROUTES) {
      await gotoCrmRoute(page, route);
      await page.waitForTimeout(250);
      await assertCleanScreenContent(page, route);

      // Переключаем все видимые вкладки [role="tab"] на текущем экране
      const tabs = page.locator('main [role="tab"]:visible');
      const tabCount = await tabs.count();
      for (let i = 0; i < tabCount; i += 1) {
        const tab = tabs.nth(i);
        if (await tab.isVisible().catch(() => false)) {
          const tabLabel = ((await tab.innerText().catch(() => '')) || `tab-${i}`).trim();
          await tab.click();
          await page.waitForTimeout(200);
          await assertCleanScreenContent(page, `${route} -> вкладка «${tabLabel}»`);
        }
      }
    }

    expect(ctrl.pageErrors).toEqual([]);
    expect(ctrl.failedAssetResponses).toEqual([]);
  });

  test('переключает SegmentedControl «Товары на складе / Услуги» на Складе и «Конструктор / Предпросмотр PDF» в Печати', async ({
    page,
  }) => {
    const ctrl = await setupMockCrm(page, { role: 'admin' });

    // 1. Склад: Товары на складе <-> Услуги
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');
    await assertCleanScreenContent(page, '/stock (Товары на складе)');

    await page.locator('main label:has-text("Услуги (")').first().click();
    await expect(page.locator('main')).toContainText('Справочник услуг магазина и сервиса');
    await expect(page.locator('main')).toContainText('Поклейка гидрогелевой плёнки');
    await assertCleanScreenContent(page, '/stock (Услуги)');

    await page.locator('main label:has-text("Товары на складе (")').first().click();
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    // 2. Печать и шаблоны: Визуальный конструктор -> Конструктор <-> Предпросмотр PDF
    await gotoCrmRoute(page, '/print');
    await page.getByRole('tab', { name: /Визуальный конструктор/i }).click();
    await expect(page.locator('main')).toContainText('Конструктор');
    await assertCleanScreenContent(page, '/print (Конструктор)');

    const pdfPreviewToggle = page.locator('main label:has-text("Предпросмотр PDF")').first();
    await pdfPreviewToggle.click();
    await page.waitForTimeout(450);
    await assertCleanScreenContent(page, '/print (Предпросмотр PDF)');

    await page.locator('main label:has-text("Конструктор")').first().click();
    await page.waitForTimeout(250);
    await assertCleanScreenContent(page, '/print (возврат в Конструктор)');

    expect(ctrl.pageErrors).toEqual([]);
  });
});
