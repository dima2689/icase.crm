import path from 'node:path';
import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

const SCREENSHOT_DIR = process.env.REPAIRS_SCREENSHOT_DIR || '';

test.describe('Раздел «Ремонты» и «Конструктор зарплат»: полный сквозной цикл', () => {
  test('Ровная геометрия без прыжков, доп. контакт, произвольная запчасть с поставщиком и вычетом себестоимости, мастер/продавец и Конструктор зарплат', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 860 });
    const controller = await setupMockCrm(page, { role: 'admin' });

    // 1. Настраиваем ставки в Конструкторе зарплат (/settings -> Конструктор зарплат):
    // Аксессуары 15%, Техника 3%, Ремонт мастеру 40% (за вычетом себестоимости запчастей), Продавцу за приём ремонта 5%
    await gotoCrmRoute(page, '/settings');
    await page.getByTestId('settings-tab-payroll').click();
    await expect(page.getByTestId('payroll-constructor-tab')).toBeVisible();

    await page.getByRole('button', { name: '40% (минус запчасти)' }).click();
    const sellerRepInput = page.getByTestId('payroll-value-repairs-seller');
    await sellerRepInput.fill('5');
    await sellerRepInput.blur();

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'payroll-constructor-desktop.png'),
      });
    }

    // 2. Переходим в Ремонты (/repairs), редактируем заказ R-501: указываем дополнительный контакт и продавца
    await gotoCrmRoute(page, '/repairs');
    await expect(page.locator('main')).toContainText('R-501');

    await page.getByTestId('repair-row-edit-rep-501').click();
    const editDialog = page.getByRole('dialog').last();
    await expect(editDialog).toBeVisible();

    await editDialog
      .getByTestId('repair-extra-contact-input')
      .fill('+7 (920) 036-67-73 (муж Андрей)');

    await editDialog.getByTestId('repair-add-arbitrary-service-toggle').click();
    await editDialog.getByTestId('repair-arbitrary-service-name').fill('Проклейка влагозащиты корпуса');
    await editDialog.getByTestId('repair-arbitrary-service-price').fill('1500');
    await editDialog.getByTestId('repair-arbitrary-service-submit').click();

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'repairs-intake-extra-contact.png'),
      });
    }

    await editDialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(editDialog).toBeHidden();

    // Сумма работ в таблице: 14 500 + 1 500 = 16 000 ₽
    await expect(page.locator('main')).toContainText('Работ: 2');
    await expect(page.locator('main')).toContainText(/16[\s\u00a0]000/);

    // 3. Открываем карточку ремонта (RepairDetailsDrawer): проверяем доп. контакт, добавляем произвольную запчасть с поставщиком и себестоимостью
    await page.getByTestId('repair-row-open-rep-501').click();
    const drawer = page.getByRole('dialog').last();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('repair-extra-contact-card')).toContainText(
      '+7 (920) 036-67-73 (муж Андрей)',
    );

    // Проверяем пиксельное выравнивание нижней линии инпутов «Мастер» и «Продавец» и «Стоимость ремонта» / «Гарантия» (0px перекоса!)
    const masterBox = await drawer
      .getByTestId('repair-master-select')
      .boundingBox();
    const sellerBox = await drawer
      .getByTestId('repair-seller-select')
      .boundingBox();
    if (masterBox && sellerBox) {
      expect(Math.abs(masterBox.y + masterBox.height - (sellerBox.y + sellerBox.height))).toBeLessThanOrEqual(2);
    }

    // Добавляем произвольную запчасть: Дисплей iPhone 14 Pro Original, Поставщик: GreenSpark, Себестоимость: 6 000 ₽
    await drawer.getByTestId('repair-custom-part-name').fill('Дисплей iPhone 14 Pro Original');
    await drawer.getByTestId('repair-custom-part-supplier').fill('GreenSpark');
    await drawer.getByTestId('repair-custom-part-cost').fill('6000');
    await drawer.getByTestId('repair-custom-part-submit').click();

    await expect(drawer.getByTestId('repair-custom-parts-list')).toContainText('GreenSpark');
    // Автоматический вычет себестоимости запчасти из стоимости ремонта: 16 000 ₽ − 6 000 ₽ = 10 000 ₽ чистая база!
    // Мастеру 40% от 10 000 ₽ = 4 000 ₽, Продавцу 5% от 10 000 ₽ = 500 ₽
    await expect(drawer.getByTestId('repair-net-after-parts-value')).toContainText(/10[\s\u00a0]000/);
    await expect(drawer.getByTestId('repair-payroll-preview-value')).toContainText(/4[\s\u00a0]000/);
    await expect(drawer.getByTestId('repair-payroll-preview-value')).toContainText(/500/);

    const priceInputBox = await drawer
      .getByTestId('repair-pricing-lines-sum-input')
      .boundingBox();
    const warrantyInputBox = await drawer
      .getByTestId('repair-pricing-warranty-input')
      .boundingBox();
    if (priceInputBox && warrantyInputBox) {
      expect(
        Math.abs(
          priceInputBox.y + priceInputBox.height - (warrantyInputBox.y + warrantyInputBox.height),
        ),
      ).toBeLessThanOrEqual(2);
    }

    if (SCREENSHOT_DIR) {
      await drawer.getByTestId('repair-pricing-section').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'repairs-drawer-aligned-parts-payroll.png'),
      });
    }

    // 4. Вносим предоплату 4 000 ₽ и выдаём заказ
    await drawer.getByTestId('repair-open-prepay-btn').click();
    await drawer.getByTestId('repair-prepay-amount-input').fill('4000');
    await drawer.getByTestId('repair-submit-prepay-btn').click();
    await expect(drawer.getByTestId('repair-drawer-total-due')).toContainText(/12[\s\u00a0]000/);

    await drawer.getByTestId('repair-open-checkout-btn').click();
    const checkoutDialog = page.getByRole('dialog').last();
    await expect(checkoutDialog).toBeVisible();
    await checkoutDialog.getByRole('button', { name: /Подтвердить выдачу/i }).click();
    await expect(drawer).toContainText('Выдан');

    // 5. Мобильный экран 375×812 без горизонтального переполнения
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 375, height: 812 });
    await gotoCrmRoute(page, '/settings');
    await page.getByTestId('settings-tab-payroll').click();
    await expect(page.getByTestId('payroll-constructor-tab')).toBeVisible();

    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'payroll-constructor-mobile.png'),
      });
    }

    expect(controller.pageErrors).toEqual([]);
    expect(controller.consoleErrors).toEqual([]);
  });
});
