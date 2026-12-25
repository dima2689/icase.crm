import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

const CORE_LAYOUT_ROUTES = [
  '/summary',
  '/pos',
  '/stock',
  '/shifts',
  '/repairs',
  '/clients',
  '/preorders',
  '/analytics',
  '/print',
  '/price-monitor',
  '/settings',
] as const;

async function assertNoHorizontalOverflow(
  page: import('@playwright/test').Page,
  contextLabel: string,
) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Горизонтальный скролл на ${contextLabel}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function assertButtonsInsideViewport(
  page: import('@playwright/test').Page,
  dialog: import('@playwright/test').Locator,
  buttonNames: RegExp[],
  viewport: { width: number; height: number },
  contextLabel: string,
) {
  for (const namePattern of buttonNames) {
    const btn = dialog.getByRole('button', { name: namePattern }).first();
    await expect(btn, `Кнопка ${namePattern} не видна в ${contextLabel}`).toBeVisible();
    const box = await btn.boundingBox();
    expect(box, `Нет boundingBox у кнопки ${namePattern} в ${contextLabel}`).not.toBeNull();
    if (box) {
      expect(box.x, `Кнопка ${namePattern} вылезает влево (${contextLabel})`).toBeGreaterThanOrEqual(
        -1,
      );
      expect(box.y, `Кнопка ${namePattern} вылезает вверх (${contextLabel})`).toBeGreaterThanOrEqual(
        -1,
      );
      expect(
        box.x + box.width,
        `Кнопка ${namePattern} обрезана справа (${contextLabel})`,
      ).toBeLessThanOrEqual(viewport.width + 2);
      expect(
        box.y + box.height,
        `Кнопка ${namePattern} в футере модалки обрезана снизу (${contextLabel})`,
      ).toBeLessThanOrEqual(viewport.height + 2);
    }
  }
}

test.describe('UI/UX, геометрия вёрстки, шрифты и консоль (1280×800 и 375×812)', () => {
  test('Десктоп 1280×800: ноль ошибок консоли и 404, ноль горизонтального скролла, ровные тулбары (<= 4px) и видимые футеры модалок', async ({
    page,
  }) => {
    const viewport = { width: 1280, height: 800 };
    await page.setViewportSize(viewport);
    const ctrl = await setupMockCrm(page, { role: 'admin' });

    for (const route of CORE_LAYOUT_ROUTES) {
      await gotoCrmRoute(page, route);
      await page.waitForTimeout(250);
      await assertNoHorizontalOverflow(page, `Desktop 1280×800 ${route}`);
    }

    // Проверка выравнивания высот соседних контролов в тулбаре фильтров Склада (разница <= 4px)
    await gotoCrmRoute(page, '/stock');
    const filterInputsHeights = await page.evaluate(() => {
      const inputs = Array.from(
        document.querySelectorAll<HTMLElement>(
          'main .mantine-SimpleGrid-root input.mantine-Input-input',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (inputs.length < 2) return { count: inputs.length, maxDiff: 0 };

      // Берём элементы, стоящие на одной горизонтальной линии (разница top <= 12px)
      const firstTop = inputs[0].getBoundingClientRect().top;
      const sameRow = inputs.filter(
        (el) => Math.abs(el.getBoundingClientRect().top - firstTop) <= 12,
      );
      const heights = sameRow.map((el) => el.getBoundingClientRect().height);
      const maxDiff = Math.max(...heights) - Math.min(...heights);
      return { count: sameRow.length, maxDiff, heights };
    });
    expect(filterInputsHeights.count).toBeGreaterThanOrEqual(2);
    expect(
      filterInputsHeights.maxDiff,
      `Разъехались высоты соседних полей фильтра на /stock: ${JSON.stringify(filterInputsHeights)}`,
    ).toBeLessThanOrEqual(4);

    // Проверка видимости кнопок в закреплённом футере EditStockItemModal на 1280×800
    await page.locator('[aria-label="Редактировать"]').first().click();
    const editModal = page.getByRole('dialog', { name: /Редактировать товар на складе/i });
    await expect(editModal).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Desktop EditStockItemModal');
    await assertButtonsInsideViewport(
      page,
      editModal,
      [/Отмена/i, /Сохранить изменения/i],
      viewport,
      'Desktop EditStockItemModal footer',
    );
    await editModal.getByRole('button', { name: 'Отмена' }).click();

    // Проверка новой 2-колоночной Bento-модалки приёмки (1080px) на 1280×800: 0px горизонтального скролла и видимый футер
    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const desktopReceiveModal = page.getByRole('dialog').last();
    await expect(desktopReceiveModal).toBeVisible();
    await expect(desktopReceiveModal.getByTestId('receiving-tag-preview-card')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Desktop 1280×800 BulkReceivingModal');
    await assertButtonsInsideViewport(
      page,
      desktopReceiveModal,
      [/Отмена/i, /Принять на склад/i],
      viewport,
      'Desktop 1280×800 BulkReceivingModal footer',
    );
    await desktopReceiveModal.getByRole('button', { name: 'Отмена' }).click();

    // Проверка шрифтов Montserrat в /print (0 ответов 404/500)
    await gotoCrmRoute(page, '/print');
    await page.getByRole('tab', { name: /Визуальный конструктор/i }).click();
    await page.waitForTimeout(400);

    expect(ctrl.pageErrors, 'Обнаружены необработанные JS-исключения (pageerror)').toEqual([]);
    expect(ctrl.consoleErrors, 'Обнаружены ошибки console.error').toEqual([]);
    expect(
      ctrl.failedAssetResponses,
      'Обнаружены ответы 404/500 на шрифты, CSS или JS-чанки',
    ).toEqual([]);
  });

  test('Мобильный 375×812: карточная адаптация без вылезания кнопок, ноль горизонтального скролла и видимые футеры модалок', async ({
    page,
  }) => {
    const viewport = { width: 375, height: 812 };
    await page.setViewportSize(viewport);
    const ctrl = await setupMockCrm(page, { role: 'admin', excludedPosCategoryIds: ['cat-acc'] });

    for (const route of CORE_LAYOUT_ROUTES) {
      await gotoCrmRoute(page, route);
      await page.waitForTimeout(250);
      await assertNoHorizontalOverflow(page, `Mobile 375×812 ${route}`);

      // Проверяем, что видимые кнопки в основном контенте (кроме горизонтальных scroll-strip чипсов) не вылезают за правый край экрана
      const overflowingButtons = await page.evaluate(() => {
        const vw = window.innerWidth;
        const buttons = Array.from(document.querySelectorAll<HTMLElement>('main button'));
        const bad: string[] = [];
        for (const btn of buttons) {
          if (!btn.offsetParent) continue;
          if (btn.closest('.crm-scroll-strip, .mantine-ScrollArea-viewport, [role="tablist"]')) {
            continue;
          }
          const rect = btn.getBoundingClientRect();
          if (rect.width > 0 && rect.right > vw + 2) {
            bad.push(`${(btn.innerText || btn.getAttribute('aria-label') || 'btn').trim()} (right=${Math.round(rect.right)} > ${vw})`);
          }
        }
        return bad;
      });
      expect(
        overflowingButtons,
        `Кнопки вылезают за правый край 375px на экране ${route}`,
      ).toEqual([]);
    }

    // Проверка мобильной модалки PosSerialInputModal («Пропустить» и «Добавить с номером» внутри экрана 375×812)
    await gotoCrmRoute(page, '/pos');
    await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
    const posSerialModal = page.getByRole('dialog', { name: /Указать IMEI или серийный номер/i });
    await expect(posSerialModal).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile PosSerialInputModal');
    await assertButtonsInsideViewport(
      page,
      posSerialModal,
      [/Пропустить/i, /Добавить с номером/i],
      viewport,
      'Mobile PosSerialInputModal footer',
    );
    await posSerialModal.getByRole('button', { name: 'Пропустить' }).click();

    // Проверка мобильной модалки CashOutModal («Отмена» и «Провести инкассацию» внутри экрана 375×812)
    await gotoCrmRoute(page, '/shifts');
    await page
      .getByRole('button', { name: /\+ Инкассация|Инкассация \/ Расход/i })
      .first()
      .click();
    const cashModal = page.getByRole('dialog', { name: /Инкассация и расход из кассы/i });
    await expect(cashModal).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile CashOutModal');
    await assertButtonsInsideViewport(
      page,
      cashModal,
      [/Отмена/i, /Провести инкассацию/i],
      viewport,
      'Mobile CashOutModal footer',
    );
    await cashModal.getByRole('button', { name: 'Отмена' }).click();

    // Проверка мобильной fullScreen Bento-модалки приёмки на 375×812: 0px горизонтального скролла и видимый футер
    await gotoCrmRoute(page, '/stock');
    await page.getByRole('button', { name: /Приёмка/i }).first().click();
    const mobileReceiveModal = page.getByRole('dialog').last();
    await expect(mobileReceiveModal).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile 375×812 BulkReceivingModal');
    await assertButtonsInsideViewport(
      page,
      mobileReceiveModal,
      [/Отмена/i, /Принять на склад/i],
      viewport,
      'Mobile 375×812 BulkReceivingModal footer',
    );
    await mobileReceiveModal.getByRole('button', { name: 'Отмена' }).click();

    expect(ctrl.pageErrors).toEqual([]);
    expect(ctrl.consoleErrors).toEqual([]);
    expect(ctrl.failedAssetResponses).toEqual([]);
  });
});
