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

  test('сохраняет фильтры Склада (+ «Сбросить фильтры»), корзину POS и черновик приёмки crm_draft_receive_v1 между переходами по страницам', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });

    // 1. Склад: фильтруем список -> видна кнопка «Сбросить фильтры» -> уходим в Смены и возвращаемся -> фильтр сохранён
    await gotoCrmRoute(page, '/stock');
    await expect(page.getByTestId('stock-reset-filters-btn')).toHaveCount(0);

    const stockSearch = page.getByPlaceholder(/Поиск(?::| по) модел/i);
    await stockSearch.fill('20W');
    const resetFiltersBtn = page.getByTestId('stock-reset-filters-btn');
    await expect(resetFiltersBtn).toBeVisible();

    // Открываем приёмку, создаём черновик партии (Поточная партия + 1 IMEI), закрываем без сохранения
    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const receiveDialog = page.getByRole('dialog').last();
    await expect(receiveDialog).toBeVisible();
    await receiveDialog.getByText('Поточная партия').click();

    const smartScan = receiveDialog.getByTestId('smart-box-scan-input');
    await smartScan.fill('1PMYNK3ZP/A');
    await smartScan.press('Enter');
    await smartScan.fill('356914189999776');
    await smartScan.press('Enter');
    await expect(receiveDialog.getByTestId('batch-queue-panel')).toContainText('Очередь партии (1 шт.)');

    // Закрываем модалку («Отмена») — черновик crm_draft_receive_v1 должен остаться в localStorage
    await receiveDialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(receiveDialog).toBeHidden();

    // 2. Переходим в POS, добавляем адаптер 20W в корзину и переключаем вкладку каталога на «Услуги»
    await gotoCrmRoute(page, '/pos');
    await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
    const posSerial = page.getByRole('dialog', { name: /Указать IMEI или серийный номер/i });
    await expect(posSerial).toBeVisible();
    await posSerial.getByRole('button', { name: 'Пропустить' }).click();
    await expect(page.locator('.pos-receipt-header')).toContainText('1 поз.');
    await page.locator('.pos-filter-scroll').getByText('Услуги', { exact: true }).click();

    // 3. Переходим в Смены (переключаем вкладку «Журнал смен»), затем возвращаемся на Склад и в POS
    await gotoCrmRoute(page, '/shifts');
    await page.getByRole('tab', { name: /История смен и операций/i }).click();

    await gotoCrmRoute(page, '/stock');
    await expect(page.getByPlaceholder(/Поиск(?::| по) модел/i)).toHaveValue('20W');
    await expect(page.getByTestId('stock-reset-filters-btn')).toBeVisible();

    // Сбрасываем фильтры в 1 клик
    await page.getByTestId('stock-reset-filters-btn').click();
    await expect(page.getByPlaceholder(/Поиск(?::| по) модел/i)).toHaveValue('');
    await expect(page.getByTestId('stock-reset-filters-btn')).toHaveCount(0);

    // Открываем приёмку снова — черновик партии и очередь из 1 IMEI полностью восстановлены, затем очищаем кнопкой «Очистить форму»
    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const reopenedReceive = page.getByRole('dialog').last();
    await expect(reopenedReceive.getByTestId('batch-queue-panel')).toContainText('Очередь партии (1 шт.)');
    await reopenedReceive.getByTestId('receive-clear-form-btn').click();
    await expect(reopenedReceive.getByTestId('batch-queue-panel')).toHaveCount(0);
    await reopenedReceive.getByRole('button', { name: 'Отмена' }).click();

    // Возвращаемся в POS — корзина (1 поз.) и выбранная вкладка «Услуги» на месте
    await gotoCrmRoute(page, '/pos');
    await expect(page.locator('.pos-receipt-header')).toContainText('1 поз.');
    await expect(page.locator('main')).toContainText('Поклейка гидрогелевой плёнки');

    // Возвращаемся в Смены — активна выбранная ранее вкладка «История смен и операций»
    await gotoCrmRoute(page, '/shifts');
    await expect(page.getByRole('tab', { name: /История смен и операций/i })).toHaveAttribute('aria-selected', 'true');
  });

  test('синхронизирует открытую карточку с URL (?item=ID), восстанавливает её после F5 и возврата «Назад» из /print, печатает на месте и защищает модалки от клика мимо', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    // 1. Клик по строке товара открывает шторку и записывает ?item=... в URL
    await page.locator('main').getByText('Apple iPhone 16 Pro 256GB').first().click();
    const itemDrawer = page.getByRole('dialog').last();
    await expect(itemDrawer).toBeVisible();
    await expect(itemDrawer).toContainText('Apple iPhone 16 Pro 256GB');
    expect(page.url()).toContain('item=');

    // 2. Печать этикетки из карточки выполняется «на месте» — шторка НЕ закрывается и страница НЕ уходит на /print
    await itemDrawer.getByRole('button', { name: 'Печать' }).click();
    await page.getByRole('menuitem', { name: 'Этикетка' }).click();
    await page.waitForTimeout(500);
    await expect(itemDrawer).toBeVisible();
    expect(page.url()).toContain('#stock');
    expect(page.url()).toContain('item=');

    // 3. Перезагрузка страницы (F5) автоматически восстанавливает открытую карточку по ?item=ID
    await page.reload({ waitUntil: 'domcontentloaded' });
    const reloadedDrawer = page.getByRole('dialog').last();
    await expect(reloadedDrawer).toBeVisible();
    await expect(reloadedDrawer).toContainText('Apple iPhone 16 Pro 256GB');

    // 4. Переходим в «Редактор шаблонов» (/print) через Spotlight с открытой карточкой и жмём «Назад» — возвращаемся в ?item=...#stock с открытой карточкой
    await page.keyboard.press('Control+k');
    const spotlightInput = page.getByPlaceholder('Поиск по товарам, IMEI, клиентам, чекам или действиям...');
    await expect(spotlightInput).toBeVisible();
    await spotlightInput.fill('Редактор ценников');
    await page.getByText('Редактор ценников и документов').first().click();
    await expect(page).toHaveURL(/#printing/);
    await page.getByTestId('printing-back-btn').click();
    await expect(page).toHaveURL(/item=.*#stock/);
    await expect(page.getByRole('dialog').last()).toContainText('Apple iPhone 16 Pro 256GB');

    // Закрываем шторку по Esc — параметр item удаляется из URL
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(page.url()).not.toContain('item=');

    // 5. Защита модалок ввода от случайного клика мимо (closeOnClickOutside={false})
    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const receiveModal = page.getByRole('dialog').last();
    await expect(receiveModal).toBeVisible();
    await page.mouse.click(8, 8);
    await page.waitForTimeout(250);
    await expect(receiveModal).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(receiveModal).toBeHidden();

    // 6. Если в URL передан ID удалённого/списанного объекта — параметр чисто очищается без зависаний
    const origin = new URL(page.url()).origin;
    await page.goto(`${origin}/?item=deleted-ghost-99999#stock`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');
    await expect.poll(() => page.url()).not.toContain('item=deleted-ghost-99999');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Боковое меню AppShell.Navbar: реальный скролл на 1280×650 и 375×667, прижатый футер, Rail-режим crm_sidebar_collapsed_v1, закрытие по клику/Esc и сохранение ?item=ID', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'owner' });

    // 1. На 1280×650 нет дублирующегося нижнего футера сайдбара, «Касса» первая, а на компактной высоте 1280×420 секция разделов реально скроллится колесом мыши до «Настройки»
    await page.setViewportSize({ width: 1280, height: 650 });
    await gotoCrmRoute(page, '/pos');
    await expect(page.getByTestId('sidebar-nav-link-pos')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('sidebar-bottom-section')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-logout-btn')).toHaveCount(0);

    await page.setViewportSize({ width: 1280, height: 420 });
    const scrollMetrics = await page.evaluate(() => {
      const scrollRoot = document.querySelector<HTMLElement>('[data-testid="sidebar-nav-scroll"]');
      const viewport = scrollRoot?.querySelector<HTMLElement>('.mantine-ScrollArea-viewport');
      const bottomSec = document.querySelector<HTMLElement>('[data-testid="sidebar-bottom-section"]');
      if (!scrollRoot || !viewport) return null;
      return {
        minHeight: window.getComputedStyle(scrollRoot).minHeight,
        clientHeight: viewport.clientHeight,
        scrollHeight: viewport.scrollHeight,
        hasBottomFooter: Boolean(bottomSec),
      };
    });

    expect(scrollMetrics).not.toBeNull();
    expect(scrollMetrics!.minHeight).toBe('0px');
    expect(scrollMetrics!.hasBottomFooter).toBe(false);
    expect(scrollMetrics!.scrollHeight).toBeGreaterThan(scrollMetrics!.clientHeight);

    // Скроллим сайдбар колесом мыши вниз и кликаем самый нижний пункт «Настройки»
    const navBox = await page.getByTestId('sidebar-nav-scroll').boundingBox();
    expect(navBox).not.toBeNull();
    await page.mouse.move(navBox!.x + navBox!.width / 2, navBox!.y + navBox!.height / 2);
    await page.mouse.wheel(0, 420);
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            document.querySelector<HTMLElement>(
              '[data-testid="sidebar-nav-scroll"] .mantine-ScrollArea-viewport',
            )?.scrollTop ?? 0,
        ),
      )
      .toBeGreaterThan(40);

    await page.getByTestId('sidebar-nav-link-settings').click();
    await expect(page).toHaveURL(/#settings/);
    await expect(page.getByTestId('sidebar-nav-link-settings')).toHaveAttribute(
      'aria-current',
      'page',
    );

    // Вложенный подроут /stock/inventory подсвечивает «Склад»
    await gotoCrmRoute(page, '/stock/inventory');
    await expect(page.getByTestId('sidebar-nav-link-stock')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByTestId('sidebar-nav-link-pos')).not.toHaveAttribute('aria-current');

    // Сворачивание сайдбара на ПК (Rail mode -> crm_sidebar_collapsed_v1) без горизонтального скролла
    await page.getByTestId('sidebar-collapse-toggle').click();
    const storedFlag = await page.evaluate(() =>
      window.localStorage.getItem('crm_sidebar_collapsed_v1'),
    );
    expect(storedFlag).toContain('"data":true');
    const hasHorizOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizOverflow).toBe(false);
    await page.getByTestId('sidebar-collapse-toggle').click();

    // 2. Мобильный вьюпорт 375×667: Burger >= 40×40, сохранение ?item=ID, автозакрытие при переходе, по фону и по Esc
    await page.setViewportSize({ width: 375, height: 667 });
    await gotoCrmRoute(page, '/stock');
    await page.locator('main').getByText('Apple iPhone 16 Pro 256GB').first().click();
    await expect(page).toHaveURL(/item=/);
    await page.keyboard.press('Escape');

    // Открываем карточку снова или передаём ?item= в URL и проверяем, что клик по уже активному «Склад» в мобильном меню не стирает ?item=
    const origin = new URL(page.url()).origin;
    await page.goto(`${origin}/?item=u-16pro-1#stock`, { waitUntil: 'domcontentloaded' });

    const burger = page.getByTestId('crm-mobile-burger');
    const burgerBox = await burger.boundingBox();
    expect(burgerBox!.width).toBeGreaterThanOrEqual(40);
    expect(burgerBox!.height).toBeGreaterThanOrEqual(40);

    // Если открыта карточка товара поверх экрана — её z-index строго выше сайдбара; закроем шторку или проверим клик по Burger при чистом экране
    if ((await page.getByRole('dialog').count()) > 0) {
      const zOrderOk = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('[data-testid="crm-app-navbar"]');
        const drawer = document.querySelector<HTMLElement>('.mantine-Drawer-root, .mantine-Drawer-inner');
        const navZ = Number.parseInt(window.getComputedStyle(nav!).zIndex || '0', 10);
        const drawerZ = Number.parseInt(window.getComputedStyle(drawer!).zIndex || '200', 10);
        return drawerZ > navZ;
      });
      expect(zOrderOk).toBe(true);
      await page.keyboard.press('Escape');
    }

    // Ставим произвольный query-параметр на активном роуте и проверяем, что повторный тап по «Склад» просто закрывает меню без потери query
    await page.evaluate(() => window.history.replaceState({}, '', '/?keep_filter=1#stock'));
    await burger.click();
    await expect(page.getByTestId('crm-mobile-navbar-backdrop')).toBeVisible();
    await page.getByTestId('sidebar-nav-link-stock').click();
    await expect(page.getByTestId('crm-mobile-navbar-backdrop')).toHaveCount(0);
    expect(page.url()).toContain('keep_filter=1');

    // Закрытие по Esc
    await burger.click();
    await expect(page.getByTestId('crm-mobile-navbar-backdrop')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('crm-mobile-navbar-backdrop')).toHaveCount(0);

    // Скролл мобильного сайдбара на 375×667 до нижнего пункта «Настройки», клик -> переход + автозакрытие Navbar
    await burger.click();
    await page.getByTestId('sidebar-nav-link-settings').scrollIntoViewIfNeeded();
    await page.getByTestId('sidebar-nav-link-settings').click();
    await expect(page).toHaveURL(/#settings/);
    await expect(page.getByTestId('crm-mobile-navbar-backdrop')).toHaveCount(0);
  });
});
