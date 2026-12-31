import path from 'node:path';
import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

const SCREENSHOT_DIR = process.env.REPAIRS_SCREENSHOT_DIR || '';

test.describe('Раздел «Ремонты»: полный цикл работ, редактирования заказа и управления стоимостью', () => {
  test('Редактирование заказа из таблицы, добавление и in-place редактирование работ, изменение стоимости, предоплата и выдача с кастомной ценой', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 860 });
    const controller = await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/repairs');

    // 1. Таблица ремонтов отображает сводку, заказ R-501, бейдж количества работ и быстрые действия
    await expect(page.locator('main')).toContainText('Ремонты');
    await expect(page.locator('main')).toContainText('R-501');
    await expect(page.locator('main')).toContainText('iPhone 14 Pro 256GB Space Black');
    await expect(page.locator('main')).toContainText('Работ: 1');

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'repairs-desktop-table.png'),
      });
    }

    // 2. Прямое редактирование заказа в 1 клик из строки таблицы (repair-row-edit-rep-501)
    await page.getByTestId('repair-row-edit-rep-501').click();
    const editDialog = page.getByRole('dialog').last();
    await expect(editDialog).toBeVisible();
    await expect(editDialog).toContainText('Редактирование заказа');

    // Меняем модель устройства и добавляем произвольную работу прямо в модалке редактирования заказа
    const deviceInput = editDialog.getByPlaceholder('iPhone 15 Pro, Dyson…');
    await deviceInput.fill('iPhone 14 Pro 512GB Space Black');

    await editDialog.getByTestId('repair-add-arbitrary-service-toggle').click();
    await editDialog.getByTestId('repair-arbitrary-service-name').fill('Проклейка влагозащиты корпуса');
    await editDialog.getByTestId('repair-arbitrary-service-price').fill('1500');
    await editDialog.getByTestId('repair-arbitrary-service-submit').click();

    await expect(
      editDialog.getByLabel('Название услуги Проклейка влагозащиты корпуса'),
    ).toHaveValue('Проклейка влагозащиты корпуса');

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'repairs-edit-modal.png'),
      });
    }

    await editDialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(editDialog).toBeHidden();

    // В таблице сразу обновились устройство, количество работ (Работ: 2) и сумма (14 500 + 1 500 = 16 000 ₽)
    await expect(page.locator('main')).toContainText('iPhone 14 Pro 512GB Space Black');
    await expect(page.locator('main')).toContainText('Работ: 2');
    await expect(page.locator('main')).toContainText(/16[\s\u00a0]000/);

    // 3. Открываем карточку ремонта (RepairDetailsDrawer): добавляем работу с кол-вом 2, редактируем работу in-place
    await page.getByTestId('repair-row-open-rep-501').click();
    const drawer = page.getByRole('dialog').last();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('repair-works-section')).toBeVisible();

    // Добавляем произвольную работу с количеством 2 шт. по 800 ₽ (1 600 ₽)
    await drawer.getByTestId('repair-drawer-custom-work-name').fill('Замена винтов pentalobe');
    await drawer.getByTestId('repair-drawer-custom-work-qty').fill('2');
    await drawer.getByTestId('repair-drawer-custom-work-price').fill('800');
    await drawer.getByTestId('repair-drawer-custom-work-submit').click();

    await expect(drawer.getByTestId('repair-works-section')).toContainText('Замена винтов pentalobe');

    // Редактируем существующую работу #501 in-place: меняем цену с 14 500 ₽ на 15 000 ₽ и название
    await drawer.getByTestId('repair-edit-work-btn-501').click();
    await drawer
      .getByTestId('repair-edit-work-name-input')
      .fill('Замена дисплейного модуля Original + TrueTone');
    await drawer.getByTestId('repair-edit-work-price-input').fill('15000');
    await drawer.getByTestId('repair-save-work-btn').click();

    await expect(drawer.getByTestId('repair-works-section')).toContainText(
      'Замена дисплейного модуля Original + TrueTone',
    );
    // Новая сумма работ: 15 000 + 1 500 + (2 * 800) = 18 100 ₽
    await expect(drawer.getByTestId('repair-drawer-total-due')).toContainText(/18[\s\u00a0]100/);

    // 4. Добавляем стоимость внешних запчастей (1 900 ₽) -> итого 20 000 ₽
    await drawer.getByTestId('repair-external-parts-cost-input').fill('1900');
    await drawer.getByTestId('repair-save-external-parts-btn').click();
    await expect(drawer.getByTestId('repair-drawer-total-due')).toContainText(/20[\s\u00a0]000/);

    if (SCREENSHOT_DIR) {
      await drawer.getByTestId('repair-pricing-section').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'repairs-drawer-works-pricing.png'),
      });
    }

    // 5. Вносим предоплату 5 000 ₽ прямо из карточки ремонта -> остаток к доплате 15 000 ₽
    await drawer.getByTestId('repair-open-prepay-btn').click();
    await drawer.getByTestId('repair-prepay-amount-input').fill('5000');
    await drawer.getByTestId('repair-submit-prepay-btn').click();
    await expect(drawer.getByTestId('repair-drawer-total-due')).toContainText(/15[\s\u00a0]000/);

    // 6. Выдача ремонта с установкой кастомной итоговой стоимости 19 000 ₽ (скидка 1 000 ₽ -> к доплате 14 000 ₽)
    await drawer.getByTestId('repair-open-checkout-btn').click();
    const checkoutDialog = page.getByRole('dialog').last();
    await expect(checkoutDialog).toBeVisible();

    const finalInput = checkoutDialog.getByTestId('complete-repair-final-price');
    await finalInput.fill('19000');
    await expect(checkoutDialog).toContainText(/14[\s\u00a0]000/);
    await checkoutDialog.getByRole('button', { name: /Подтвердить выдачу/i }).click();

    await expect(drawer).toContainText('Выдан');

    // 7. Проверяем мобильный вьюпорт (375×812) без горизонтального переполнения
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 375, height: 812 });
    await gotoCrmRoute(page, '/repairs');
    await expect(page.locator('main')).toContainText('R-501');

    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'repairs-mobile-cards.png'),
      });
    }

    expect(controller.pageErrors).toEqual([]);
    expect(controller.consoleErrors).toEqual([]);
  });
});
