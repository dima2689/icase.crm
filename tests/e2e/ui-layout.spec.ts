import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

const CORE_LAYOUT_ROUTES = [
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

async function assertNoUiTextGarbage(
  page: import('@playwright/test').Page,
  contextLabel: string,
) {
  const issues = await page.evaluate(() => {
    const text = document.body?.innerText || '';
    const found: string[] = [];
    if (/\b(?:undefined|NaN|Invalid Date)\b/.test(text)) {
      found.push('Обнаружен undefined / NaN / Invalid Date');
    }
    if (/(?:^|[\s:(])null(?:$|[\s),.])/i.test(text)) {
      found.push('Обнаружен сырой null в тексте');
    }
    if (/(?:SKU|S\/N|SN):\s*$/m.test(text)) {
      found.push('Обнаружен пустой ярлык SKU:/S/N:');
    }
    return found;
  });
  expect(issues, `Мусор в тексте интерфейса на ${contextLabel}`).toEqual([]);
}

async function assertButtonsInsideViewport(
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

test.describe('UI/UX, геометрия вёрстки, дизайн-система и консоль (1440×900, 1280×800 и 375×812)', () => {
  test('Десктоп 1280×800 и 1440×900: ноль ошибок консоли и 404, ноль горизонтального скролла, ровные тулбары (<= 4px), единый стиль карточек и видимые футеры модалок', async ({
    page,
  }) => {
    const ctrl = await setupMockCrm(page, { role: 'owner' });

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      const vpLabel = `Desktop ${viewport.width}×${viewport.height}`;

      for (const route of CORE_LAYOUT_ROUTES) {
        await gotoCrmRoute(page, route);
        await page.waitForTimeout(200);
        await assertNoHorizontalOverflow(page, `${vpLabel} ${route}`);
        await assertNoUiTextGarbage(page, `${vpLabel} ${route}`);
      }

      // Проверка выравнивания высот контролов в верхней шапке AppShell (все 36px, разница <= 2px)
      await gotoCrmRoute(page, '/summary');
      const headerControlHeights = await page.evaluate(() => {
        const controls = Array.from(
          document.querySelectorAll<HTMLElement>(
            'header button, header input.mantine-Input-input',
          ),
        ).filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height >= 28);
        if (controls.length < 2) return { count: controls.length, maxDiff: 0, heights: [] };
        const top0 = controls[0].getBoundingClientRect().top;
        const sameRow = controls.filter(
          (el) => Math.abs(el.getBoundingClientRect().top - top0) <= 10,
        );
        const heights = sameRow.map((el) => Math.round(el.getBoundingClientRect().height));
        const maxDiff = Math.max(...heights) - Math.min(...heights);
        return { count: sameRow.length, maxDiff, heights };
      });
      expect(headerControlHeights.count).toBeGreaterThanOrEqual(3);
      expect(
        headerControlHeights.maxDiff,
        `Разная высота контролов в верхней шапке (${vpLabel}): ${JSON.stringify(headerControlHeights)}`,
      ).toBeLessThanOrEqual(2);

      // Проверка единой дизайн-системы: фон #F8FAFC, карточки #FFFFFF с border 1px solid #E2E8F0, radius 8px, шрифт Montserrat
      const designTokens = await page.evaluate(() => {
        const bodyStyle = window.getComputedStyle(document.body);
        const card = document.querySelector<HTMLElement>('main .mantine-Paper-root');
        const cardStyle = card ? window.getComputedStyle(card) : null;
        return {
          bodyBg: bodyStyle.backgroundColor,
          fontFamily: bodyStyle.fontFamily,
          cardBg: cardStyle?.backgroundColor ?? null,
          cardBorderColor: cardStyle?.borderTopColor ?? null,
          cardRadius: cardStyle?.borderTopLeftRadius ?? null,
        };
      });
      expect(designTokens.bodyBg).toBe('rgb(248, 250, 252)');
      expect(designTokens.fontFamily.toLowerCase()).toContain('montserrat');
      expect(designTokens.cardBg).toBe('rgb(255, 255, 255)');
      expect(designTokens.cardBorderColor).toBe('rgb(226, 232, 240)');
      expect(designTokens.cardRadius).toBe('8px');
    }

    // Детальная проверка тулбара и модалок на 1280×800
    const desktopVp = { width: 1280, height: 800 };
    await page.setViewportSize(desktopVp);
    await gotoCrmRoute(page, '/stock');

    const filterInputsHeights = await page.evaluate(() => {
      const inputs = Array.from(
        document.querySelectorAll<HTMLElement>(
          'main .mantine-SimpleGrid-root input.mantine-Input-input',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (inputs.length < 2) return { count: inputs.length, maxDiff: 0 };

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

    // Проверка видимости кнопок в закреплённом футере EditStockItemModal под ролью owner на 1280×800
    await page.locator('[aria-label="Редактировать"]').first().click();
    const editModal = page.getByRole('dialog', { name: /Редактировать товар на складе/i });
    await expect(editModal).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Desktop EditStockItemModal');
    await assertButtonsInsideViewport(
      editModal,
      [/Отмена/i, /Сохранить изменения/i],
      desktopVp,
      'Desktop EditStockItemModal footer',
    );
    await editModal.getByRole('button', { name: 'Отмена' }).click();

    // Проверка 2-колоночной Bento-модалки приёмки на 1280×800
    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const desktopReceiveModal = page.getByRole('dialog').last();
    await expect(desktopReceiveModal).toBeVisible();
    await expect(desktopReceiveModal.getByTestId('receiving-tag-preview-card')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Desktop 1280×800 BulkReceivingModal');
    await assertButtonsInsideViewport(
      desktopReceiveModal,
      [/Отмена/i, /Принять на склад/i],
      desktopVp,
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

  test('Мобильный 375×812: все 12 экранов без горизонтального скролла, карточки не распирает, модалки fullScreen с закреплённым футером', async ({
    page,
  }) => {
    const viewport = { width: 375, height: 812 };
    await page.setViewportSize(viewport);
    const ctrl = await setupMockCrm(page, { role: 'owner', excludedPosCategoryIds: ['cat-acc'] });

    for (const route of CORE_LAYOUT_ROUTES) {
      await gotoCrmRoute(page, route);
      await page.waitForTimeout(220);
      await assertNoHorizontalOverflow(page, `Mobile 375×812 ${route}`);
      await assertNoUiTextGarbage(page, `Mobile 375×812 ${route}`);

      // Проверяем, что видимые кнопки в основном контенте (кроме горизонтальных scroll-strip чипсов) не вылезают за 375px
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
            bad.push(
              `${(btn.innerText || btn.getAttribute('aria-label') || 'btn').trim()} (right=${Math.round(rect.right)} > ${vw})`,
            );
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
      cashModal,
      [/Отмена/i, /Провести инкассацию/i],
      viewport,
      'Mobile CashOutModal footer',
    );
    await cashModal.getByRole('button', { name: 'Отмена' }).click();

    // Проверка мобильной fullScreen модалки EditStockItemModal + BulkReceivingModal + вложенной QuickCreateModelModal
    await gotoCrmRoute(page, '/stock');
    await page.locator('[aria-label="Редактировать"]').first().click();
    const mobileEditModal = page.getByRole('dialog', { name: /Редактировать товар на складе/i });
    await expect(mobileEditModal).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile 375×812 EditStockItemModal');
    await assertButtonsInsideViewport(
      mobileEditModal,
      [/Отмена/i, /Сохранить изменения/i],
      viewport,
      'Mobile 375×812 EditStockItemModal footer',
    );
    await mobileEditModal.getByRole('button', { name: 'Отмена' }).click();

    await page.getByRole('button', { name: /Приёмка/i }).first().click();
    const mobileReceiveModal = page.getByRole('dialog').last();
    await expect(mobileReceiveModal).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile 375×812 BulkReceivingModal');
    await assertButtonsInsideViewport(
      mobileReceiveModal,
      [/Отмена/i, /Принять на склад/i],
      viewport,
      'Mobile 375×812 BulkReceivingModal footer',
    );

    // Открываем QuickCreateModelModal на 375×812 и проверяем fullScreen + закреплённый футер
    await mobileReceiveModal.getByTestId('quick-create-model-btn').click();
    const quickCreateModal = page.getByRole('dialog', { name: /Создать модель/i });
    await expect(quickCreateModal).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile 375×812 QuickCreateModelModal');
    await assertButtonsInsideViewport(
      quickCreateModal,
      [/Отмена/i, /Создать модель/i],
      viewport,
      'Mobile 375×812 QuickCreateModelModal footer',
    );
    await quickCreateModal.getByRole('button', { name: 'Отмена' }).click();
    await mobileReceiveModal.getByRole('button', { name: 'Отмена' }).click();

    expect(ctrl.pageErrors).toEqual([]);
    expect(ctrl.consoleErrors).toEqual([]);
    expect(ctrl.failedAssetResponses).toEqual([]);
  });
});
