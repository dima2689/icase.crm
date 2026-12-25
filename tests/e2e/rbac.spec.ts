import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

test.describe('RBAC: строгая изоляция роли Продавец (seller)', () => {
  test('скрывает от продавца Аналитику, Мониторинг цен, Настройки, Инвентаризацию, закупочные цены, маржу, списание и переоценку во всех точках входа и мгновенно редиректит на /pos', async ({
    page,
  }) => {
    const controller = await setupMockCrm(page, { role: 'seller' });
    // Добавляем вторую точку, чтобы проверить, что seller жёстко привязан к своей точке и не может переключать её в шапке
    controller.db.points.push({
      id: 'loc-second',
      name: 'ТЦ Кристалл',
      address: 'г. Дзержинск, ул. Гайдара, 59',
      phone: '+7 (986) 152-00-02',
      patent_no: '52-2026-002',
      evotor_store_id: 'evo-store-2',
      cash_wh: 'wh-cash',
      service_wh: 'wh-service',
      single_shop: false,
      sort: 2,
      is_active: true,
      created_at: '2026-01-02T08:00:00.000Z',
    });

    // 1. Боковое меню и шапка: Аналитика, Мониторинг цен и Настройки полностью отсутствуют, селектор точки заблокирован
    await gotoCrmRoute(page, '/summary');
    const navText = await page.locator('nav').innerText();
    expect(navText).not.toContain('Аналитика');
    expect(navText).not.toContain('Мониторинг цен');
    expect(navText).not.toContain('Настройки');
    await expect(page.locator('header input[aria-label="Текущая торговая точка"]')).toBeDisabled();

    // 2. Сводка дня (/summary): продавец видит выручку, чеки, предзаказы и ремонты, но НЕ видит «Маржа за сегодня» и настройку плана
    const summaryText = await page.locator('main').innerText();
    expect(summaryText).not.toMatch(/Маржа за сегодня/i);
    expect(summaryText).not.toContain('92 900');
    await expect(
      page.locator('main button[aria-label*="план"], main button:has-text("Изменить план")'),
    ).toHaveCount(0);
    await expect(page.locator('main').getByRole('button', { name: /^Приёмка$/i })).toHaveCount(0);

    // 3. Прямой переход seller по закрытым URL мгновенно перенаправляет строго на #pos без мелькания закрытого контента
    for (const restrictedRoute of ['/analytics', '/price-monitor', '/settings', '/stock/inventory']) {
      await page.goto(`http://icase.test/${restrictedRoute.replace(/^\//, '#')}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect
        .poll(() => page.url(), { timeout: 2_500 })
        .toContain('#pos');
      const mainText = await page.locator('main').innerText();
      expect(mainText).not.toMatch(
        /Настройки системы и права доступа|Мониторинг цен поставщиков|Динамика выручки и маржи|Инвентаризация склада/i,
      );
    }

    // 4. Склад (/stock): скрыты Закуп, Маржа, Импорт прайса, Инвентаризация, Списание и Переоценка (и в таблице, и в шторке)
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');
    const stockText = await page.locator('main').innerText();
    expect(stockText).not.toContain('92 900'); // себестоимость iPhone 16 Pro
    expect(stockText).not.toContain('61 000'); // себестоимость Б/У iPhone 15 Pro

    await page.getByTestId('stock-operations-menu-btn').click();
    await expect(page.getByRole('menuitem', { name: /Инвентаризация/i })).toHaveCount(0);
    await expect(page.getByTestId('open-quick-transfer-btn')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByTestId('stock-export-import-menu-btn').click();
    await expect(page.getByRole('menuitem', { name: /Импорт прайса/i })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('[aria-label="Списать"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Переоценить/i })).toHaveCount(0);

    // Открываем правую шторку истории товара (ImeiHistoryDrawer): нет закупочной цены и кнопки «Списать»
    await page.locator('[aria-label="Открыть историю IMEI"]').first().click();
    const historyDrawer = page.getByRole('dialog', { name: /Карточка и история устройства/i });
    await expect(historyDrawer).toBeVisible();
    const drawerText = await historyDrawer.innerText();
    expect(drawerText).not.toContain('92 900');
    expect(drawerText).not.toMatch(/Себестоимость \(закупка\)/i);
    await expect(historyDrawer.getByRole('button', { name: /Списать/i })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(historyDrawer).toBeHidden();

    // 5. Модалка редактирования товара (EditStockItemModal) под продавцом: скрыты «Цена закупки (₽)», «Расчётная маржа» и редактирование IMEI
    await page.locator('[aria-label="Редактировать"]').first().click();
    const editDialog = page.getByRole('dialog', { name: /Редактировать товар на складе/i });
    await expect(editDialog).toBeVisible();
    await expect(editDialog.getByLabel(/Цена закупки/i)).toHaveCount(0);
    await expect(editDialog.getByLabel(/^IMEI$/i)).toHaveCount(0);
    expect(await editDialog.innerText()).not.toMatch(/Расчётная маржа/i);
    await editDialog.getByRole('button', { name: 'Отмена' }).click();

    // 6. Глобальный поиск Spotlight (Ctrl+K) под продавцом: нет переходов в закрытые разделы и нет закупочных цен
    const headerSearchBtn = page.locator('header button:has-text("Поиск")').first();
    if (await headerSearchBtn.isVisible().catch(() => false)) {
      await headerSearchBtn.click();
    } else {
      await page.keyboard.press('Control+k');
    }
    const spotlightDialog = page.getByRole('dialog').last();
    await expect(spotlightDialog).toBeVisible();
    const spotlightText = await spotlightDialog.innerText();
    expect(spotlightText).not.toContain('Мониторинг цен');
    expect(spotlightText).not.toContain('Аналитика');
    expect(spotlightText).not.toContain('Настройки CRM');
    expect(spotlightText).not.toContain('92 900');

    const spotlightInput = spotlightDialog.locator('input').first();
    await spotlightInput.fill('iPhone 16 Pro');
    await page.waitForTimeout(250);
    expect(await spotlightDialog.innerText()).not.toContain('92 900');
    await page.keyboard.press('Escape');

    // 7. Вкладка «Накладные» на Складе под продавцом не показывает колонки и суммы закупа
    const docsTab = page.locator('.mantine-SegmentedControl-root').getByText('Накладные', { exact: true });
    if (await docsTab.isVisible().catch(() => false)) {
      await docsTab.click();
      const docsText = await page.locator('main').innerText();
      expect(docsText).not.toContain('92 900');
      expect(docsText).not.toMatch(/Сумма закупа/i);
    }

    // 8. Под продавцом кнопка «+ Приёмка товара» и быстрое перемещение Shift+T строго скрыты
    const stockItemsTab = page.locator('.mantine-SegmentedControl-root').getByText(/Товары/i).first();
    if (await stockItemsTab.isVisible().catch(() => false)) {
      await stockItemsTab.click();
    }
    await expect(page.getByRole('button', { name: /\+ Приёмка товара/i })).toHaveCount(0);
    await expect(page.getByTestId('open-quick-transfer-btn')).toHaveCount(0);
    await page.keyboard.press('Shift+T');
    await expect(page.getByTestId('quick-transfer-scan-input')).toHaveCount(0);
  });
});

test.describe('RBAC: полные права Владельца (owner / Владелец) и отсутствие ложного «Нет прав» при гидратации', () => {
  test('не показывает ложный экран «Нет прав» во время загрузки профиля и выдаёт владельцу 100% доступ ко всем разделам и операциям склада', async ({
    page,
  }) => {
    const controller = await setupMockCrm(page, {
      role: 'owner',
      startupDelayMs: 220,
      rawEmployeePatch: {
        role: 'Владелец',
        is_owner: true,
        denied_access: ['stock', 'cost', 'settings', 'view:reports'],
      },
      extraCatalogProductsCount: 250,
    });

    // 0. Прямое открытие /settings с задержкой загрузки профиля (220ms): во время гидратации НЕТ ложного «Нет прав / Доступ ограничен»
    await page.goto('http://icase.test/#settings', { waitUntil: 'commit' });
    await page.waitForTimeout(80);
    const hydratingText = await page.locator('body').innerText();
    expect(hydratingText).not.toMatch(/Нет прав|Недостаточно прав|Доступ ограничен/i);

    await expect(page.locator('main')).toContainText('Настройки системы и права доступа');
    expect(await page.locator('body').innerText()).not.toMatch(/Нет прав|Доступ ограничен/i);

    // 1. В шапке и навигации у владельца открыты Аналитика, Мониторинг цен, Настройки и все операции склада
    await gotoCrmRoute(page, '/analytics');
    await expect(page.locator('main')).toContainText('Динамика выручки и маржи');

    await gotoCrmRoute(page, '/price-monitor');
    await expect(page.locator('main')).toContainText('Мониторинг цен поставщиков');

    await gotoCrmRoute(page, '/stock');
    const navText = await page.locator('nav').innerText();
    expect(navText).toContain('Аналитика');
    expect(navText).toContain('Мониторинг цен');
    expect(navText).toContain('Настройки');
    await expect(page.getByRole('button', { name: /\+ Приёмка товара/i })).toBeVisible();
    // Касса — самый первый пункт в боковом меню (выше Сводки дня)
    expect(navText.indexOf('Касса')).toBeGreaterThanOrEqual(0);
    expect(navText.indexOf('Касса')).toBeLessThan(navText.indexOf('Сводка дня'));
    await page.getByTestId('stock-operations-menu-btn').click();
    await expect(page.getByTestId('open-quick-transfer-btn')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[aria-label="Списать"]').first()).toBeVisible();

    // 2. Редактируем серийный Apple iPhone 16 Pro 256GB (изменяем розничную цену и цену закупки)
    const targetRow = page.locator('tr', { hasText: 'Apple iPhone 16 Pro 256GB' }).first();
    await expect(targetRow).toBeVisible();
    await targetRow.locator('[aria-label="Редактировать"]').click();

    const editDialog = page.getByRole('dialog', { name: /Редактировать товар на складе/i });
    await expect(editDialog).toBeVisible();
    await expect(editDialog).not.toContainText(/Нет прав|Недостаточно прав/i);

    const priceInput = editDialog.getByLabel(/Розничная цена/i);
    const costInput = editDialog.getByLabel(/Цена закупки/i);
    await expect(priceInput).toBeVisible();
    await expect(costInput).toBeVisible();

    await priceInput.fill('116990');
    await costInput.fill('93500');
    await editDialog.getByRole('button', { name: /Сохранить изменения/i }).click();

    await expect(editDialog).toBeHidden({ timeout: 5_000 });
    expect(await page.locator('body').innerText()).not.toMatch(
      /Недостаточно прав для операции|Нет прав/i,
    );
    await expect(page.locator('tr', { hasText: 'Apple iPhone 16 Pro 256GB' }).first()).toContainText(
      '116 990',
    );

    // 3. Переходим в POS-кассу (/pos) с 250+ позициями: прогрессивное окно рендерит не более 60 карточек за раз и мгновенно фильтрует поиск без фриза
    await gotoCrmRoute(page, '/pos');
    const searchBox = page.getByPlaceholder(/Модель, штрихкод или IMEI/i);
    await expect(searchBox).toBeVisible();
    const initialCards = await page.locator('.pos-catalog-card').count();
    expect(initialCards).toBeLessThanOrEqual(60);
    expect(initialCards).toBeGreaterThan(10);

    await searchBox.fill('iPhone 16 Pro');
    await expect(page.locator('.pos-catalog-card').first()).toContainText('iPhone 16 Pro');
    await page.locator('.pos-catalog-card').first().click();
    await expect(page.locator('.pos-receipt-col')).toContainText('iPhone 16 Pro');

    expect(controller.pageErrors).toEqual([]);
  });
});
