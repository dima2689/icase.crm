import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

test.describe('Архитектурное выравнивание Этапы 1–3 (БД инварианты, Supabase Услуги и сквозной конвейер)', () => {
  test('Этап 1: скрывает системный «Резерв сайта» из приёмки, блокирует невалидный по Луну IMEI и проводит ручную правку количества через save_stock_document', async ({
    page,
  }) => {
    const mock = await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/stock');

    // 1. В окне приёмки должен быть выбран розничный склад, а «Резерв · сайт» скрыт из ручного выбора
    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const receiveDialog = page.getByRole('dialog').last();
    await expect(receiveDialog).toBeVisible();

    const whSelect = receiveDialog.getByLabel('Точка приёмки');
    await whSelect.click();
    await expect(page.getByRole('option', { name: /Основной склад ТЦ Союз/i })).toBeVisible();
    await expect(page.getByRole('option', { name: /Резерв · сайт/i })).toHaveCount(0);
    // Закрываем выпадающий список кликом по заголовку окна (Escape закрыл бы всю модалку)
    await receiveDialog.getByText('Приёмка товара').click();

    // 2. Ввод 15-значного IMEI с битой контрольной суммой Луна (356914189999777 вместо ...776) блокирует приёмку до отправки в БД
    const imeiInput = receiveDialog.locator('[data-scanner-input="true"]').first();
    await imeiInput.fill('356914189999777');
    await receiveDialog.getByRole('button', { name: /Принять на склад/i }).click();
    await expect(receiveDialog).toContainText(/Контрольная сумма IMEI \(алгоритм Луна\)/i);

    await receiveDialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(receiveDialog).toBeHidden();

    // 3. Редактирование количества несерийного товара («Адаптер питания Apple 20W») проводит документ корректировки save_stock_document (а не прямой PATCH /stock, заблокированный RLS 403)
    const searchInput = page.getByPlaceholder(/Поиск(?::| по) модел/i);
    await searchInput.fill('20W');
    await expect(page.locator('main')).not.toContainText('iPhone 16 Pro');
    await expect(page.locator('main')).toContainText('Apple 20W USB-C');

    await page.locator('[aria-label="Редактировать"]').first().click();
    const editDialog = page.getByRole('dialog', { name: /Редактировать товар на складе/i });
    await expect(editDialog).toBeVisible();

    const qtyInput = editDialog.getByLabel(/Количество на складе/i);
    await qtyInput.fill('19');
    await editDialog.getByRole('button', { name: /Сохранить изменения/i }).click();
    await expect(editDialog).toBeHidden();

    // Проверяем, что в БД создалась проводка stock_docs и остаток реально обновился без ошибок RLS
    expect(mock.db.stock_docs.length).toBeGreaterThan(1);
    const powerStock = mock.db.stock.find((s) => s.product_id === 'prod-adapter-20w');
    expect(powerStock?.qty).toBe(19);
    expect(mock.consoleErrors).toEqual([]);
    expect(mock.pageErrors).toEqual([]);
  });

  test('Этап 2: вкладка «Услуги» синхронизируется с реальной таблицей public.services в Supabase между разными браузерами', async ({
    page,
  }) => {
    const mock = await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/stock');

    await page.locator('main label:has-text("Услуги (")').first().click();
    await page
      .locator('main button:has-text("Добавить услугу"), main button:has-text("Новая услуга")')
      .first()
      .click();

    const svcDialog = page.getByRole('dialog', { name: /Новая услуга/i });
    await expect(svcDialog).toBeVisible();
    await svcDialog.getByLabel(/Название услуги/i).fill('Чистка динамиков и порта зарядки');
    await svcDialog.getByLabel(/Розничная цена/i).fill('1200');
    await svcDialog.getByRole('button', { name: /Добавить услугу/i }).click();
    await expect(svcDialog).toBeHidden();

    // Дожидаемся фонового сохранения в public.services
    await expect
      .poll(() => mock.db.services.some((s) => s.name === 'Чистка динамиков и порта зарядки'))
      .toBe(true);

    // Имитируем вход с другого компьютера (например, кассы в ТЦ «Союз») с полностью пустым localStorage и холодным стартом страницы
    await page.evaluate(() => {
      window.localStorage.removeItem('crm_services_catalog_v1');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await gotoCrmRoute(page, '/pos');
    await expect(page.locator('main')).toContainText('Чистка динамиков и порта зарядки');
  });

  test('Этап 3: приёмка новинки в 1 клик из Мониторинга цен, тумблер «На сайте» и журнал «Накладные» без горизонтального скролла', async ({
    page,
  }) => {
    const mock = await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/price-monitor');

    // 1. В Мониторинге цен у отсутствующей в CRM модели Galaxy Buds4 Pro доступна кнопка «+ Принять в CRM»
    const quickReceiveBtn = page.getByRole('button', { name: /\+ Принять в CRM/i }).first();
    await expect(quickReceiveBtn).toBeVisible();
    await quickReceiveBtn.click();

    // Автоматически переходим на Склад с открытой модалкой Быстрой приёмки и предзаполненным закупом 14 500 ₽
    const receiveDialog = page.getByRole('dialog').last();
    await expect(receiveDialog).toBeVisible();
    const modelField = receiveDialog.getByRole('textbox', { name: 'Модель' });
    await expect(modelField).toHaveValue(/Galaxy Buds4 Pro/i);
    await expect(receiveDialog).toContainText(/14[\s\u00A0]?500/);

    await receiveDialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(receiveDialog).toBeHidden();

    // 2. Переключаемся на вкладку «Накладные» и проверяем отображение истории поставок + шторку документа + мобильный адаптив 375x812
    await page.locator('main label:has-text("Накладные (")').first().click();
    await expect(page.locator('main')).toContainText('ПН-2026-0101');
    await expect(page.locator('main')).toContainText('Горбушка Опт №135');

    // Открываем состав накладной
    await page.getByText('ПН-2026-0101').first().click();
    const docDrawer = page.getByRole('dialog').last();
    await expect(docDrawer).toBeVisible();
    await expect(docDrawer).toContainText('Apple iPhone 16 Pro 256GB');
    await expect(docDrawer.getByRole('button', { name: /Печать ценников по поставке/i })).toBeVisible();
    await page.keyboard.press('Escape');

    // Проверяем мобильное разрешение 375x812 на вкладке «Накладные» (0 горизонтального скролла)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(150);
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalOverflow).toBe(false);
    expect(mock.consoleErrors).toEqual([]);
    expect(mock.pageErrors).toEqual([]);
  });
});
