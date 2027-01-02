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

for (const width of [360, 375, 390]) {
  test(`Касса и склад на ${width}px — доступны поиск, быстрые действия и настройки`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await setupMockCrm(page, { role: 'owner' });
    for (const section of ['pos', 'stock'] as const) {
      await gotoCrmRoute(page, `/${section}`);
      const settings = page.getByTestId(`section-settings-btn-${section}`);
      await expect(settings).toBeInViewport({ ratio: 1 });
      if (section === 'pos') {
        const tools = page.getByTestId('pos-catalog-top-toolbar');
        const search = tools.getByRole('textbox');
        await expect(search).toBeInViewport({ ratio: 1 });
        await expect.poll(() => search.evaluate((el) => el.clientWidth)).toBeGreaterThan(160);
        const actions = tools.getByRole('button');
        await expect(actions).toHaveCount(5);
        for (const action of await actions.all()) {
          await expect(action).toBeInViewport({ ratio: 1 });
        }
        await expect(tools.getByTestId('pos-open-quick-receive-btn')).toBeEnabled();
      }

      await settings.click();
      const title = section === 'pos' ? 'Касса' : 'Склад и Приёмка';
      const drawerTitle = page.getByText(`Настройки раздела «${title}»`, { exact: true });
      await expect(drawerTitle).toBeVisible();
      await page.getByTestId('section-settings-done-btn').click();
      await expect(drawerTitle).toBeHidden();
      await assertNoHorizontalOverflow(page, `${section} ${width}px`);
    }
  });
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
      const topRow = document.querySelector<HTMLElement>('[data-testid="stock-filter-top-row"]');
      const dropRow = document.querySelector<HTMLElement>('[data-testid="stock-filter-dropdowns-row"]');
      if (!topRow || !dropRow) {
        return { count: 0, maxDiff: 99, selectDropdowns: 0, dropdownTopDiff: 99 };
      }
      const topControls = Array.from(
        topRow.querySelectorAll<HTMLElement>('input.mantine-Input-input, button, .mantine-SegmentedControl-root'),
      ).filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height >= 30);
      const dropInputs = Array.from(
        dropRow.querySelectorAll<HTMLElement>('input.mantine-Select-input'),
      ).filter((el) => el.offsetParent !== null);
      const allHeights = [...topControls, ...dropInputs].map((el) =>
        Math.round(el.getBoundingClientRect().height),
      );
      const maxDiff = allHeights.length >= 2 ? Math.max(...allHeights) - Math.min(...allHeights) : 0;
      const dropTops = dropInputs.map((el) => Math.round(el.getBoundingClientRect().top));
      const dropdownTopDiff =
        dropTops.length >= 2 ? Math.max(...dropTops) - Math.min(...dropTops) : 0;
      return {
        count: topControls.length,
        maxDiff,
        heights: allHeights,
        selectDropdowns: dropInputs.length,
        dropdownTopDiff,
      };
    });
    expect(filterInputsHeights.count).toBeGreaterThanOrEqual(2);
    expect(filterInputsHeights.selectDropdowns).toBeGreaterThanOrEqual(3);
    expect(filterInputsHeights.dropdownTopDiff).toBeLessThanOrEqual(1);
    expect(
      filterInputsHeights.maxDiff,
      `Разъехались высоты контролов фильтра на /stock: ${JSON.stringify(filterInputsHeights)}`,
    ).toBeLessThanOrEqual(2);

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

  test('Пиксельная геометрия 36px: шапка Онлайн без наложения, тулбар /stock в одну линию, базовые линии Категория/Модель и строка сканера в ReceiveStockModal, тулбар /pos без двойных плюсов', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'owner' });
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. Шапка CRM: точка и текст в crm-online-status-badge не перекрывают друг друга
    await gotoCrmRoute(page, '/stock');
    await expect(page.getByTestId('crm-online-status-badge')).toBeVisible();
    await expect(page.getByTestId('stock-toolbar-actions')).toBeVisible();

    const onlineBadgeGeometry = await page.evaluate(() => {
      const badge = document.querySelector<HTMLElement>('[data-testid="crm-online-status-badge"]');
      if (!badge || badge.children.length < 2) return null;
      const dotRect = (badge.children[0] as HTMLElement).getBoundingClientRect();
      const textRect = (badge.children[1] as HTMLElement).getBoundingClientRect();
      return {
        dotWidth: Math.round(dotRect.width),
        dotHeight: Math.round(dotRect.height),
        gapPx: Math.round(textRect.left - dotRect.right),
        text: (badge.children[1] as HTMLElement).innerText.trim(),
      };
    });
    expect(onlineBadgeGeometry).not.toBeNull();
    expect(onlineBadgeGeometry!.dotWidth).toBe(8);
    expect(onlineBadgeGeometry!.dotHeight).toBe(8);
    expect(onlineBadgeGeometry!.gapPx).toBeGreaterThanOrEqual(5);
    expect(onlineBadgeGeometry!.text).toBe('Онлайн');

    // 2. Тулбар Склада (/stock): [Операции] [Выгрузка / Импорт] [↻] [+ Приёмка товара] в одну строку 36px
    const stockToolbarGeometry = await page.evaluate(() => {
      const group = document.querySelector<HTMLElement>('[data-testid="stock-toolbar-actions"]');
      if (!group) return null;
      const buttons = Array.from(group.querySelectorAll<HTMLElement>('button')).filter(
        (b) => b.offsetParent !== null,
      );
      return buttons.map((b) => {
        const r = b.getBoundingClientRect();
        return {
          label: (b.innerText || b.getAttribute('aria-label') || '').trim(),
          top: Math.round(r.top),
          height: Math.round(r.height),
          left: Math.round(r.left),
          width: Math.round(r.width),
        };
      });
    });
    expect(stockToolbarGeometry).not.toBeNull();
    expect(stockToolbarGeometry!.length).toBe(4);
    const stockTop0 = stockToolbarGeometry![0].top;
    for (const btn of stockToolbarGeometry!) {
      expect(Math.abs(btn.top - stockTop0)).toBeLessThanOrEqual(1);
      expect(Math.abs(btn.height - 36)).toBeLessThanOrEqual(1);
    }
    expect(stockToolbarGeometry![0].label).toContain('Операции');
    expect(stockToolbarGeometry![1].label).toContain('Выгрузка / Импорт');
    expect(stockToolbarGeometry![3].label).toContain('+ Приёмка товара');
    expect(stockToolbarGeometry![3].left).toBeGreaterThan(stockToolbarGeometry![2].left);
    expect(stockToolbarGeometry![3].width).toBeLessThan(240);

    // 3. Модалка «Приёмка товара»: строка сканера + Камера в один ряд, Категория и Модель без ступеньки, левая и правая колонки вровень сверху
    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const receiveModal = page.getByRole('dialog').last();
    await expect(receiveModal).toBeVisible();
    await expect(receiveModal.getByTestId('smart-box-scan-input')).toBeVisible();

    const receiveGeometry = await page.evaluate(() => {
      const scanInput = document.querySelector<HTMLElement>('[data-testid="smart-box-scan-input"]');
      const cameraBtn = document.querySelector<HTMLElement>(
        '[data-testid="receive-camera-scan-btn"]',
      );
      const catInput = document.querySelector<HTMLElement>(
        '[role="dialog"] input[aria-label="Категория"]',
      );
      const modelInput = document.querySelector<HTMLElement>(
        '[role="dialog"] input[aria-label="Модель"]',
      );
      const previewCard = document.querySelector<HTMLElement>(
        '[data-testid="receiving-tag-preview-card"]',
      );
      const leftCard = catInput?.closest('.mantine-Paper-root') as HTMLElement | null;
      if (!scanInput || !cameraBtn || !catInput || !modelInput || !previewCard || !leftCard) {
        return null;
      }
      const sRect = scanInput.getBoundingClientRect();
      const cRect = cameraBtn.getBoundingClientRect();
      const catRect = catInput.getBoundingClientRect();
      const modRect = modelInput.getBoundingClientRect();
      const prevRect = previewCard.getBoundingClientRect();
      const leftRect = leftCard.getBoundingClientRect();
      return {
        scanTopDiff: Math.abs(Math.round(sRect.top - cRect.top)),
        scanHeight: Math.round(sRect.height),
        cameraHeight: Math.round(cRect.height),
        cameraRightOfScan: cRect.left >= sRect.right - 2,
        categoryModelTopDiff: Math.abs(Math.round(catRect.top - modRect.top)),
        categoryHeight: Math.round(catRect.height),
        modelHeight: Math.round(modRect.height),
        columnsTopDiff: Math.abs(Math.round(leftRect.top - prevRect.top)),
      };
    });
    expect(receiveGeometry).not.toBeNull();
    expect(receiveGeometry!.scanTopDiff).toBeLessThanOrEqual(1);
    expect(Math.abs(receiveGeometry!.scanHeight - 36)).toBeLessThanOrEqual(1);
    expect(Math.abs(receiveGeometry!.cameraHeight - 36)).toBeLessThanOrEqual(1);
    expect(receiveGeometry!.cameraRightOfScan).toBe(true);
    expect(receiveGeometry!.categoryModelTopDiff).toBeLessThanOrEqual(1);
    expect(Math.abs(receiveGeometry!.categoryHeight - 36)).toBeLessThanOrEqual(1);
    expect(Math.abs(receiveGeometry!.modelHeight - 36)).toBeLessThanOrEqual(1);
    expect(receiveGeometry!.columnsTopDiff).toBeLessThanOrEqual(2);

    // Ряд 2 приёмки (Память + Цвет + SIM / eSIM): единая базовая линия 36px, 0 серых кнопок снизу, выпадающая память и подсказки цвета с первых букв
    const receiveSpecsRow = await page.evaluate(() => {
      const st = document.querySelector<HTMLElement>('[data-testid="receive-storage-select"]');
      const col = document.querySelector<HTMLElement>('[data-testid="receive-color-input"]');
      const sim = document.querySelector<HTMLElement>('[data-testid="receive-sim-type-select"]');
      const oldChips = document.querySelector('[data-testid="official-color-chips"]');
      if (!st || !col || !sim) return null;
      const r1 = st.getBoundingClientRect();
      const r2 = col.getBoundingClientRect();
      const r3 = sim.getBoundingClientRect();
      return {
        topDiff12: Math.abs(Math.round(r1.top - r2.top)),
        topDiff23: Math.abs(Math.round(r2.top - r3.top)),
        h1: Math.round(r1.height),
        h2: Math.round(r2.height),
        h3: Math.round(r3.height),
        hasOldChips: Boolean(oldChips),
      };
    });
    expect(receiveSpecsRow).not.toBeNull();
    expect(receiveSpecsRow!.topDiff12).toBeLessThanOrEqual(1);
    expect(receiveSpecsRow!.topDiff23).toBeLessThanOrEqual(1);
    expect(Math.abs(receiveSpecsRow!.h1 - 36)).toBeLessThanOrEqual(1);
    expect(Math.abs(receiveSpecsRow!.h2 - 36)).toBeLessThanOrEqual(1);
    expect(Math.abs(receiveSpecsRow!.h3 - 36)).toBeLessThanOrEqual(1);
    expect(receiveSpecsRow!.hasOldChips).toBe(false);

    await receiveModal.getByRole('button', { name: 'Отмена' }).click();

    // 3b. Модалка «Быстрая приёмка устройства в ремонт»: блок «2. Устройство и комплектация» без переноса лейбла «Модель устройства *»
    await gotoCrmRoute(page, '/repairs');
    await page.getByRole('button', { name: /Принять в ремонт/i }).first().click();
    const repairModal = page.getByRole('dialog').last();
    await expect(repairModal).toBeVisible();
    const repairDeviceGeometry = await page.evaluate(() => {
      const cat = document.querySelector<HTMLElement>('[data-testid="repair-category-select"]');
      const br = document.querySelector<HTMLElement>('[data-testid="repair-brand-select"]');
      const dev = document.querySelector<HTMLElement>(
        '[role="dialog"] input[placeholder*="iPhone 15 Pro"]',
      );
      const kitBtn = document.querySelector<HTMLElement>('[data-testid="repair-add-kit-chip-btn"]');
      if (!cat || !br || !dev || !kitBtn) return null;
      const catR = cat.getBoundingClientRect();
      const brR = br.getBoundingClientRect();
      const devR = dev.getBoundingClientRect();
      const devLabel = dev.closest('.mantine-Autocomplete-root')?.querySelector('label');
      const labelR = devLabel ? devLabel.getBoundingClientRect() : null;
      return {
        catBrandTopDiff: Math.abs(Math.round(catR.top - brR.top)),
        deviceBelowRow1: Math.round(devR.top - catR.bottom) >= 16,
        deviceFullRowWidth: Math.round(devR.width) >= Math.round(catR.width + brR.width),
        deviceLabelHeight: labelR ? Math.round(labelR.height) : 0,
      };
    });
    expect(repairDeviceGeometry).not.toBeNull();
    expect(repairDeviceGeometry!.catBrandTopDiff).toBeLessThanOrEqual(1);
    expect(repairDeviceGeometry!.deviceBelowRow1).toBe(true);
    expect(repairDeviceGeometry!.deviceFullRowWidth).toBe(true);
    expect(repairDeviceGeometry!.deviceLabelHeight).toBeLessThanOrEqual(24);
    await repairModal.getByRole('button', { name: 'Отмена' }).click();

    // 4. POS-касса (/pos): контролы тулбара каталога 36px в один ряд и нет двойных плюсов "+ + Своя услуга"
    await gotoCrmRoute(page, '/pos');
    await expect(page.getByTestId('pos-catalog-top-toolbar')).toBeVisible();
    const posGeometry = await page.evaluate(() => {
      const topToolbar = document.querySelector<HTMLElement>(
        '[data-testid="pos-catalog-top-toolbar"]',
      );
      const searchInput = topToolbar?.querySelector<HTMLElement>('input.mantine-Input-input');
      const topButtons = topToolbar
        ? Array.from(topToolbar.querySelectorAll<HTMLElement>('button')).filter(
            (b) => b.offsetParent !== null && b.getBoundingClientRect().height >= 30,
          )
        : [];
      const customServiceBtn = Array.from(document.querySelectorAll<HTMLElement>('main button')).find(
        (b) => b.innerText.includes('Своя услуга'),
      );
      const bodyText = document.body.innerText;
      const sTop = searchInput ? Math.round(searchInput.getBoundingClientRect().top) : 0;
      const maxTopDiff = topButtons.reduce(
        (acc, b) => Math.max(acc, Math.abs(Math.round(b.getBoundingClientRect().top) - sTop)),
        0,
      );
      return {
        searchHeight: searchInput ? Math.round(searchInput.getBoundingClientRect().height) : 0,
        topButtonsCount: topButtons.length,
        maxTopDiff,
        topButtonHeights: topButtons.map((b) => Math.round(b.getBoundingClientRect().height)),
        customServiceHeight: customServiceBtn
          ? Math.round(customServiceBtn.getBoundingClientRect().height)
          : 0,
        customServiceText: customServiceBtn ? customServiceBtn.innerText.trim() : '',
        hasDoublePlusText: /\+\s*\+/.test(bodyText),
      };
    });
    expect(Math.abs(posGeometry.searchHeight - 36)).toBeLessThanOrEqual(1);
    expect(posGeometry.topButtonsCount).toBeGreaterThanOrEqual(2);
    expect(posGeometry.maxTopDiff).toBeLessThanOrEqual(1);
    for (const h of posGeometry.topButtonHeights) {
      expect(Math.abs(h - 36)).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(posGeometry.customServiceHeight - 36)).toBeLessThanOrEqual(1);
    expect(posGeometry.customServiceText).toBe('Своя услуга');
    expect(posGeometry.hasDoublePlusText).toBe(false);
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

    // Проверка мобильной панели фильтров /stock (скролл-меню категорий + раскрытие кнопки «Фильтры») и fullScreen модалок
    await gotoCrmRoute(page, '/stock');
    await expect(page.getByTestId('stock-category-pills')).toBeVisible();
    const mobileFiltersBtn = page.getByTestId('stock-mobile-filters-toggle-btn');
    await expect(mobileFiltersBtn).toBeVisible();
    await expect(mobileFiltersBtn).toHaveAttribute('aria-expanded', 'false');
    await mobileFiltersBtn.click();
    await expect(mobileFiltersBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('stock-mobile-filters-collapse')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Mobile 375×812 Stock expanded filters');
    await mobileFiltersBtn.click();
    await expect(mobileFiltersBtn).toHaveAttribute('aria-expanded', 'false');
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
