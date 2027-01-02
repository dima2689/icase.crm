import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

test.describe('Модальные окна, правые шторки и валидация форм', () => {
  test('Склад: Приёмка с авто-распознаванием TAC, Редактирование (из строки и из правой шторки), Списание, Переоценка и Резерв', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    // 1. Приёмка товара: проверка ошибки невалидного IMEI и автоподстановки модели по TAC
    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const receiveDialog = page.getByRole('dialog').last();
    await expect(receiveDialog).toBeVisible();

    const imeiInput = receiveDialog.locator('[data-scanner-input="true"]').first();
    await expect(imeiInput).toBeVisible();
    await imeiInput.fill('123');
    await receiveDialog.getByRole('button', { name: /Принять на склад/i }).click();
    await expect(receiveDialog).toContainText(/15 цифр|IMEI|модель|цен/i);

    // Сценарий «2 скана»: Скан №1 (Part Number коробки Apple 1PMYNK3ZP/A) -> зелёный бейдж Скана 1 + автозаполнение модели и 256GB
    const smartBoxInput = receiveDialog.getByTestId('smart-box-scan-input');
    await smartBoxInput.fill('1PMYNK3ZP/A');
    await smartBoxInput.press('Enter');
    await expect(receiveDialog.getByTestId('scan1-matched-badge')).toContainText(/iPhone 16 Pro.*MPN найден/i);

    // Скан №2 с опечаткой в контрольной цифре IMEI -> жёлтое Luhn-предупреждение, затем валидный IMEI
    await imeiInput.fill('356914189999777');
    await expect(receiveDialog.getByTestId('imei-luhn-warning')).toContainText(/Контрольная цифра IMEI \(Luhn\) не совпадает/i);
    await imeiInput.fill('356914189999776');
    await expect(receiveDialog.getByTestId('imei-luhn-warning')).toHaveCount(0);
    await expect(receiveDialog).toContainText(/iPhone 16 Pro/i);
    await page.keyboard.press('Escape');
    await expect(receiveDialog).toBeHidden();

    // 2. Редактирование товара из строки таблицы: пустое имя -> ошибка, дубль IMEI -> алерт, валидное сохранение -> закрытие
    await page.locator('[aria-label="Редактировать"]').first().click();
    const editDialog = page.getByRole('dialog', { name: /Редактировать товар на складе/i });
    await expect(editDialog).toBeVisible();

    const modelInput = editDialog.getByLabel(/Название \/ Модель/i);
    const originalModelName = await modelInput.inputValue();
    await modelInput.fill('');
    await editDialog.getByRole('button', { name: /Сохранить изменения/i }).click();
    await expect(editDialog).toContainText('Введите название модели (минимум 2 символа)');

    // Проверка дубля IMEI другого активного товара на складе
    const editImeiInput = editDialog.getByLabel(/^IMEI$/i);
    if (await editImeiInput.isVisible().catch(() => false)) {
      const originalImei = await editImeiInput.inputValue();
      const otherActiveImei =
        originalImei === '352433809999888' ? '356914180000129' : '352433809999888';
      await editImeiInput.fill(otherActiveImei);
      await expect(editDialog).toContainText(/уже числится на складе/i);
      await expect(
        editDialog.getByRole('button', { name: /Сохранить изменения/i }),
      ).toBeDisabled();
      await editImeiInput.fill(originalImei);
    }

    await modelInput.fill(originalModelName || 'Apple iPhone 16 Pro 256GB Natural Titanium');
    await editDialog.getByRole('button', { name: /Сохранить изменения/i }).click();
    await expect(editDialog).toBeHidden();

    // 3. Открытие EditStockItemModal из правой шторки товара (ImeiHistoryDrawer)
    await page.locator('[aria-label="Открыть историю IMEI"]').first().click();
    const historyDrawer = page.getByRole('dialog').last();
    await expect(historyDrawer).toBeVisible();
    const drawerEditBtn = historyDrawer
      .locator('button:has-text("Редактировать"), [aria-label*="Редактировать"]')
      .first();
    await drawerEditBtn.click();
    await expect(
      page.getByRole('dialog', { name: /Редактировать товар на складе/i }),
    ).toBeVisible();
    await page
      .getByRole('dialog', { name: /Редактировать товар на складе/i })
      .getByRole('button', { name: 'Отмена' })
      .click();
    await page.keyboard.press('Escape');

    // 4. Списание товара (WriteOffModal): пустая отправка -> 2 ошибки -> валидное заполнение -> закрытие
    await page.locator('[aria-label="Списать"]').first().click();
    const writeOffDialog = page.getByRole('dialog', { name: /Списание товара со склада/i });
    await expect(writeOffDialog).toBeVisible();

    await writeOffDialog.getByRole('button', { name: /Подтвердить списание/i }).click();
    await expect(writeOffDialog).toContainText('Выберите причину списания');
    await expect(writeOffDialog).toContainText('Комментарий должен содержать минимум 3 символа');

    await writeOffDialog.getByRole('button', { name: 'Брак', exact: true }).click();
    await writeOffDialog
      .getByLabel(/Комментарий к акту списания/i)
      .fill('Заводской дефект дисплейного шлейфа');
    await writeOffDialog.getByRole('button', { name: /Подтвердить списание/i }).click();
    await expect(writeOffDialog).toBeHidden();

    // 5. Резерв товара (ReserveItemModal): пустое имя -> ошибка -> валидное имя -> закрытие
    await page.locator('[aria-label="В резерв"]').first().click();
    const reserveDialog = page.getByRole('dialog', { name: /Быстрый резерв под клиента/i });
    await expect(reserveDialog).toBeVisible();

    await reserveDialog.getByRole('button', { name: /Поставить в резерв/i }).click();
    await expect(reserveDialog).toContainText('Укажите имя клиента для резерва');

    await reserveDialog.getByLabel(/Имя клиента/i).fill('Сергей Клиент');
    await reserveDialog.getByRole('button', { name: /Поставить в резерв/i }).click();
    await expect(reserveDialog).toBeHidden();

    // 6. Массовая переоценка (BatchRepriceModal)
    const rowCheckboxes = page.locator('main table tbody input[type="checkbox"]');
    if ((await rowCheckboxes.count()) > 0) {
      await rowCheckboxes.first().check({ force: true });
      const repriceBtn = page.getByRole('button', { name: /Переоценить/i });
      await expect(repriceBtn).toBeVisible();
      await repriceBtn.click();

      const repriceDialog = page.getByRole('dialog', { name: /Массовая переоценка/i });
      await expect(repriceDialog).toBeVisible();
      await expect(repriceDialog).toContainText('Предпросмотр «Было → Стало»');
      await repriceDialog.getByRole('button', { name: /Применить цены/i }).click();
      await expect(repriceDialog).toBeHidden();
    }
  });

  test('Услуги: создание и валидация модалки ServicesManagerModal (разрешает 0 ₽, блокирует пустое имя и минус)', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/stock');

    await page.locator('main label:has-text("Услуги (")').first().click();
    await expect(page.locator('main')).toContainText('Справочник услуг магазина и сервиса');

    await page.locator('main button:has-text("Добавить услугу"), main button:has-text("Новая услуга")').first().click();
    const svcDialog = page.getByRole('dialog', { name: /Новая услуга/i });
    await expect(svcDialog).toBeVisible();

    // Пустое имя -> ошибка
    await svcDialog.getByRole('button', { name: /Добавить услугу/i }).click();
    await expect(svcDialog).toContainText('Введите название услуги (минимум 2 символа)');

    // Отрицательная цена -> ошибка
    await svcDialog.getByLabel(/Название услуги/i).fill('Чистка динамиков');
    const priceInput = svcDialog.getByLabel(/Розничная цена/i);
    await priceInput.fill('-200');
    await svcDialog.getByRole('button', { name: /Добавить услугу/i }).click();
    await expect(svcDialog).toContainText('Цена не может быть отрицательной');

    // Подарок 0 ₽ -> успешно сохраняется!
    await priceInput.fill('0');
    await svcDialog.getByRole('button', { name: /Добавить услугу/i }).click();
    await expect(svcDialog).toBeHidden();
    await expect(page.locator('main')).toContainText('Чистка динамиков');
  });

  test('POS-касса: модалка ввода IMEI/S/N (ввод номера, «Пропустить», пропуск для Услуг и категорий-исключений)', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin', excludedPosCategoryIds: ['cat-acc'] });
    await gotoCrmRoute(page, '/pos');
    await expect(page.locator('main')).toContainText('Адаптер питания Apple 20W USB-C');

    // 1. Товар без серийника НЕ из исключений (cat-power) -> открывает PosSerialInputModal -> вводим номер
    await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
    const serialModal = page.getByRole('dialog', { name: /Указать IMEI или серийный номер/i });
    await expect(serialModal).toBeVisible();

    await serialModal.getByLabel('IMEI или серийный номер').fill('SN20W778899');
    await serialModal.getByRole('button', { name: /Добавить с номером/i }).click();
    await expect(serialModal).toBeHidden();
    await expect(page.locator('main')).toContainText('SN20W778899');

    // 2. Повторное добавление -> сценарий «Пропустить»
    await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
    await expect(serialModal).toBeVisible();
    await serialModal.getByRole('button', { name: 'Пропустить' }).click();
    await expect(serialModal).toBeHidden();

    // 3. Товар из категории-исключения (cat-acc: Чехол Silicone Case MagSafe iPhone 16 Pro) -> НЕ открывает модалку!
    await page
      .locator('main')
      .getByText('Чехол Silicone Case MagSafe iPhone 16 Pro')
      .first()
      .click();
    await page.waitForTimeout(250);
    await expect(serialModal).toBeHidden();

    // 4. Быстрая услуга -> НЕ открывает модалку!
    const quickServiceBtn = page
      .locator('main')
      .getByText(/Поклейка гидрогелевой плёнки/i)
      .first();
    if (await quickServiceBtn.isVisible().catch(() => false)) {
      await quickServiceBtn.click();
      await page.waitForTimeout(200);
      await expect(serialModal).toBeHidden();
    }
  });

  test('Смены (CashOutModal), Быстрый предзаказ, Проверка гарантии (F9) и Глобальный поиск (Ctrl+K)', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });

    // 1. Инкассация и расход из кассы (CashOutModal)
    await gotoCrmRoute(page, '/shifts');
    await page.getByRole('button', { name: /\+ Расход из кассы|Инкассация \/ Расход/i }).first().click();
    const cashDialog = page.getByRole('dialog', { name: /Инкассация и расход из кассы/i });
    await expect(cashDialog).toBeVisible();

    // Переключаем на «Расход из кассы» и пробуем пустую отправку
    await cashDialog.locator('label:has-text("Расход из кассы")').click();
    await cashDialog.getByRole('button', { name: /Записать расход/i }).click();
    await expect(cashDialog).toContainText('Сумма должна быть строго больше 0 ₽');
    await expect(cashDialog).toContainText('Для хозрасхода укажите комментарий (минимум 3 символа)');

    // Превышение остатка наличных в ящике
    const sumInput = cashDialog.getByRole('textbox', { name: /Сумма/i });
    await sumInput.fill('999000');
    await expect(cashDialog).toContainText('Сумма превышает остаток наличных в кассе');

    // Валидное сохранение расхода
    await sumInput.fill('350');
    await cashDialog.getByLabel(/Комментарий/i).fill('Вода для клиентов');
    await cashDialog.getByRole('button', { name: /Записать расход/i }).click();
    await expect(cashDialog).toBeHidden();

    // 2. Быстрый предзаказ (QuickPreorderModal)
    await gotoCrmRoute(page, '/preorders');
    await page
      .locator('main button:has-text("Предзаказ"), main button:has-text("Оформить"), main button:has-text("Новый")')
      .first()
      .click();
    const poDialog = page.getByRole('dialog').last();
    await expect(poDialog).toBeVisible();

    // Попытка пустой отправки -> ошибки валидации
    await poDialog.locator('button[type="submit"]').click();
    await expect(poDialog).toContainText(/модель|цен|телефон|имя/i);
    await page.keyboard.press('Escape');
    await expect(poDialog).toBeHidden();

    // Открытие и редактирование карточки существующего предзаказа по клику на строку таблицы (EditPreorderModal)
    const firstPreorderRow = page.locator('tbody tr').first();
    await expect(firstPreorderRow).toBeVisible();
    await firstPreorderRow.click();
    const editPoModal = page.getByRole('dialog').last();
    await expect(editPoModal).toBeVisible();
    await expect(editPoModal.getByTestId('edit-preorder-form')).toBeVisible();
    await editPoModal.getByLabel('Цвет').fill('Natural Titanium');
    await editPoModal.getByLabel('Комментарий к предзаказу').fill('Позвонить сразу по приходу');
    await editPoModal.getByTestId('edit-preorder-save-btn').click();
    await expect(editPoModal).toBeHidden();
    await expect(page.locator('tbody tr').first()).toContainText('Natural Titanium');

    // 3. Проверка гарантии по хоткею F9 (поиск проданного IMEI 350185491112228)
    await page.keyboard.press('F9');
    const warrantyDialog = page.getByRole('dialog').last();
    await expect(warrantyDialog).toBeVisible();
    await expect(warrantyDialog).toContainText(/Гаранти/i);

    const warrantySearch = warrantyDialog.locator('input').first();
    await warrantySearch.fill('350185491112228');
    const findBtn = warrantyDialog.locator('button[type="submit"], button:has-text("Проверить"), button:has-text("Найти")').first();
    if (await findBtn.isVisible().catch(() => false)) {
      await findBtn.click();
    } else {
      await warrantySearch.press('Enter');
    }
    await expect(warrantyDialog).toContainText(/S-1001|iPhone 16 Pro/i);
    await page.keyboard.press('Escape');

    // 4. Глобальный поиск Spotlight (кнопка Поиск / Ctrl+K)
    const headerSearchBtn = page.locator('header button:has-text("Поиск")').first();
    if (await headerSearchBtn.isVisible().catch(() => false)) {
      await headerSearchBtn.click();
    } else {
      await page.keyboard.press('Control+k');
    }
    const spotlightInput = page.locator('input[placeholder*="Поиск"], .mantine-Spotlight-search').last();
    await expect(spotlightInput).toBeVisible();
    await spotlightInput.fill('iPhone 16 Pro');
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
  });

  test('Клиенты, Ремонты, Чеки и Мониторинг цен: валидация модалок и открытие правых шторок (Drawers)', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });

    // 1. Правая шторка чека (ReceiptDrawer) на /shifts
    await gotoCrmRoute(page, '/shifts');
    await page.locator('main').getByText(/S-1001/).first().click();
    const receiptDrawer = page.getByRole('dialog').last();
    await expect(receiptDrawer).toBeVisible();
    await expect(receiptDrawer).toContainText(/S-1001|350185491112228/i);
    await page.keyboard.press('Escape');

    // 2. Модалка приёмки в ремонт (CreateRepairModal) + правая шторка ремонта (RepairDetailsDrawer)
    await gotoCrmRoute(page, '/repairs');
    await page
      .locator('main button:has-text("Принять"), main button:has-text("Новый заказ")')
      .first()
      .click();
    const repairModal = page.getByRole('dialog').last();
    await expect(repairModal).toBeVisible();
    await repairModal.locator('button[type="submit"]').click();
    await expect(repairModal).toContainText(/имя|телефон|устройств|неисправност/i);
    await page.keyboard.press('Escape');
    await expect(repairModal).toBeHidden();

    await page.locator('main').getByText(/R-501/).first().click();
    const repairDrawer = page.getByRole('dialog').last();
    await expect(repairDrawer).toBeVisible();
    await expect(repairDrawer).toContainText(/R-501|iPhone 14 Pro/i);
    await page.keyboard.press('Escape');

    // 3. Модалка клиента (ClientFormModal) + правая шторка клиента (ClientDetailsDrawer)
    await gotoCrmRoute(page, '/clients');
    await page
      .locator('main button:has-text("Клиент"), main button:has-text("Добавить")')
      .first()
      .click();
    const clientModal = page.getByRole('dialog').last();
    await expect(clientModal).toBeVisible();
    await clientModal.locator('button[type="submit"]').click();
    await expect(clientModal).toContainText(/имя|телефон/i);
    await page.keyboard.press('Escape');
    await expect(clientModal).toBeHidden();

    await page.locator('main').getByText('Алексей Морозов').first().click();
    const clientDrawer = page.getByRole('dialog').last();
    await expect(clientDrawer).toBeVisible();
    await expect(clientDrawer).toContainText('Алексей Морозов');
    await page.keyboard.press('Escape');

    // 4. Мониторинг цен: SourcesManagerModal и модалка обновления цены CRM
    await gotoCrmRoute(page, '/price-monitor');
    await page.getByRole('button', { name: /Источники/i }).first().click();
    const sourcesModal = page.getByRole('dialog').last();
    await expect(sourcesModal).toBeVisible();
    await expect(sourcesModal).toContainText(/GorbushkaN135|iphoriya/i);
    await page.keyboard.press('Escape');
    await expect(sourcesModal).toBeHidden();

    const changePriceBtn = page.locator('main button:has-text("Изменить цену")').first();
    if (await changePriceBtn.isVisible().catch(() => false)) {
      await changePriceBtn.click();
      const priceModal = page.getByRole('dialog').last();
      await expect(priceModal).toBeVisible();
      await expect(priceModal).toContainText(/990|Нов|цен/i);
      await page.keyboard.press('Escape');
    }
  });

  test('Приёмка нового товара «Наушники Samsung Buds4 Pro» в 1 шаг при каталоге >1000 позиций: авто-режим «По кол-ву» и отображение на Складе и в Кассе', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin', extraCatalogProductsCount: 1100 });
    await gotoCrmRoute(page, '/stock');

    await page.getByRole('button', { name: /\+ Приёмка товара/i }).click();
    const receiveDialog = page.getByRole('dialog').last();
    await expect(receiveDialog).toBeVisible();

    // Вводим «Наушники Samsung Buds4 Pro» прямо в умное поле модели (или даже в поле сканера — переносится автоматически!)
    const modelField = receiveDialog.getByRole('textbox', { name: 'Модель' });
    await modelField.fill('Наушники Samsung Buds4 Pro');

    // Проверяем, что режим учёта автоматически переключился с IMEI на «По кол-ву (шт.)» и появилось поле «Кол-во (шт.)»
    const qtyField = receiveDialog.getByLabel('Кол-во (шт.)');
    await expect(qtyField).toBeVisible();
    await qtyField.fill('2');

    // Проверяем появление живой подсказки Мониторинга цен (Лучший закуп 14 500 ₽ и Мин. конкурент 19 490 ₽) и подстановку цен в 1 клик!
    const advisorCard = receiveDialog.getByTestId('receiving-market-advisor');
    await expect(advisorCard).toBeVisible();
    await expect(advisorCard).toContainText(/Лучший закуп:/i);
    await expect(advisorCard).toContainText(/14\s*500/);
    await expect(advisorCard).toContainText(/Мин\. конкурент:/i);
    await expect(advisorCard).toContainText(/19\s*490/);

    await advisorCard.getByRole('button', { name: /В закупку:/i }).click();
    await advisorCard.getByRole('button', { name: /Конкурент − 500 ₽/i }).click();
    await expect(advisorCard).toContainText(/Маржа:/i);

    await receiveDialog.getByRole('button', { name: /Принять на склад/i }).click();

    await expect(receiveDialog).toContainText('Принято за сессию: 2 шт.');
    await receiveDialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(receiveDialog).toBeHidden();

    // 1. Проверяем, что Samsung Buds4 Pro отображается на Складе даже при >1100 карточках в products
    const stockSearch = page.getByPlaceholder(/Поиск(?::| по) модел/i);
    await stockSearch.fill('Buds4');
    await expect(page.locator('main')).toContainText('Наушники Samsung Buds4 Pro');
    await expect(page.locator('main')).toContainText(/18\s*990/);

    // 2. Проверяем, что Samsung Buds4 Pro сразу отображается и доступен к продаже в POS-кассе
    await gotoCrmRoute(page, '/pos');
    const posSearch = page.locator('main input[placeholder*="Поиск"], main input[placeholder*="модел"], main input[placeholder*="IMEI"]').first();
    if (await posSearch.isVisible().catch(() => false)) {
      await posSearch.fill('Buds4');
    }
    await expect(page.locator('main')).toContainText('Наушники Samsung Buds4 Pro');
  });

  test('POS Быстрое добавление серийного товара (обязательный S/N без «Пропустить») и поиск в F9 по префиксу IMEI: и хвосту из 5 цифр', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'owner' });
    await gotoCrmRoute(page, '/pos');

    // 1. Открываем «Произвольная позиция» -> Товар -> включаем «Серийный товар (IMEI / S/N обязателен)»
    await page.getByRole('button', { name: /Свой товар|Произвольная позиция|\+ Своя/i }).first().click();
    const customDialog = page.getByRole('dialog', { name: /Произвольная позиция/i });
    await expect(customDialog).toBeVisible();

    await customDialog.locator('.mantine-SegmentedControl-root').getByText('Товар', { exact: true }).click();
    await customDialog.getByLabel(/Название/i).fill('Apple Watch Ultra 2 Black');
    await customDialog.getByLabel(/Цена/i).fill('74990');
    await customDialog.getByText('Серийный товар (IMEI / S/N обязателен)').click();
    await customDialog.getByRole('button', { name: 'Добавить в чек' }).click();

    // 2. Должно открыться окно ввода IMEI / S/N БЕЗ кнопки «Пропустить» и с бейджем «Обязательно»
    const serialDialog = page.getByRole('dialog', { name: /Указать IMEI или серийный номер/i });
    await expect(serialDialog).toBeVisible();
    await expect(serialDialog).toContainText('Обязательно');
    await expect(serialDialog.getByRole('button', { name: 'Пропустить' })).toHaveCount(0);
    await expect(serialDialog.getByRole('button', { name: 'Добавить с номером' })).toBeDisabled();

    await serialDialog.getByLabel('IMEI или серийный номер').fill('S/N: f2l-ultra2');
    await serialDialog.getByRole('button', { name: 'Добавить с номером' }).click();
    await expect(serialDialog).toBeHidden();
    await expect(page.locator('main')).toContainText('Apple Watch Ultra 2 Black');
    await expect(page.locator('main')).toContainText('F2L-ULTRA2');

    // 3. Проверка гарантии F9 находит устройство и с префиксом «IMEI: ...» и дефисами, и по последним 5 цифрам
    await page.keyboard.press('F9');
    const warrantyDialog = page.getByRole('dialog').last();
    await expect(warrantyDialog).toBeVisible();
    await expect(warrantyDialog).toContainText(/Гаранти/i);
    const warrantyInput = warrantyDialog.locator('input').first();
    const submitWarranty = async (q: string) => {
      await warrantyInput.fill(q);
      const findBtn = warrantyDialog.locator('button[type="submit"], button:has-text("Проверить"), button:has-text("Найти")').first();
      if (await findBtn.isVisible().catch(() => false)) {
        await findBtn.click();
      } else {
        await warrantyInput.press('Enter');
      }
    };

    await submitWarranty('IMEI: 350185-49-1112-228');
    await expect(warrantyDialog).toContainText(/S-1001|iPhone 16 Pro/i);

    await submitWarranty('12228');
    await expect(warrantyDialog).toContainText(/S-1001|iPhone 16 Pro/i);
  });

  test('Поточная приёмка партии + Web Audio toggle + авто-печать pdfme + мобильная вёрстка 375px', async ({
    page,
  }) => {
    // 1. Проверка под ролью admin на мобильном экране 375x812 (без горизонтального скролла + очередь + авто-печать)
    await page.setViewportSize({ width: 375, height: 812 });
    await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    await page.getByRole('button', { name: /Приёмка/i }).first().click();
    const receiveDialog = page.getByRole('dialog').last();
    await expect(receiveDialog).toBeVisible();

    // Включаем «Поточная приёмка (партия)» и проверяем переключатель звука сканера
    await receiveDialog.getByText('Поточная партия').click();
    await expect(receiveDialog.getByTestId('batch-lock-badge')).toBeVisible();
    await expect(receiveDialog.getByTestId('batch-queue-panel')).toContainText('Очередь партии (0 шт.)');

    const soundBtn = receiveDialog.getByTestId('scanner-sound-toggle');
    await expect(soundBtn).toBeVisible();
    await soundBtn.click();
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('crm_scanner_sound_enabled_v1')))
      .toBe('false');
    await soundBtn.click();
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('crm_scanner_sound_enabled_v1')))
      .toBe('true');

    // Скан 1 (артикул коробки Apple) -> закрепляет параметры партии
    const smartBoxInput = receiveDialog.getByTestId('smart-box-scan-input');
    await smartBoxInput.fill('1PMYNK3ZP/A');
    await smartBoxInput.press('Enter');
    await expect(receiveDialog.getByTestId('scan1-matched-badge')).toContainText(/iPhone 16 Pro/i);

    const imeiInput = receiveDialog.locator('[data-scanner-input="true"]').first();

    // Скан валидного нового IMEI №1
    await imeiInput.fill('356914189999776');
    await imeiInput.press('Enter');
    await expect(receiveDialog.getByTestId('batch-queue-panel')).toContainText('Очередь партии (1 шт.)');
    await expect(receiveDialog.getByTestId('batch-queue-row-0')).toContainText('356914189999776');

    // Повторный скан того же IMEI -> красная вспышка рамки и блокировка дубля
    await imeiInput.fill('356914189999776');
    await imeiInput.press('Enter');
    await expect(imeiInput).toHaveAttribute('data-scan-flash', 'error');
    await expect(receiveDialog.getByTestId('batch-queue-panel')).toContainText('Очередь партии (1 шт.)');

    // Скан IMEI №2 с несовпадением Луна -> попадает в очередь с жёлтым бейджем Luhn ⚠
    await imeiInput.fill('356914188888115');
    await imeiInput.press('Enter');
    await expect(receiveDialog.getByTestId('batch-queue-panel')).toContainText('Очередь партии (2 шт.)');
    await expect(receiveDialog.getByTestId('batch-queue-luhn-badge-1')).toBeVisible();

    // Включаем авто-печать ценников pdfme в закреплённом футере
    await receiveDialog.getByText(/Сразу открыть печать ценников/i).click();
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('crm_receive_autoprint_v1')))
      .toBe('true');

    // Проверяем отсутствие горизонтального скролла на мобильном экране 375px с очередью партии и футером
    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);

    const submitBatchBtn = receiveDialog.getByTestId('batch-receive-submit-btn');
    await expect(submitBatchBtn).toContainText('Принять партию (2 шт.)');
    await submitBatchBtn.click();

    // Сразу после сохранения партии автоматически открывается модалка пакетной печати ценников pdfme ровно на 2 позиции
    const batchPrintDialog = page.getByRole('dialog', { name: /Массовая печать ценников/i });
    await expect(batchPrintDialog).toBeVisible();
    await expect(batchPrintDialog).toContainText('Позиций: 2 · Копий: 2');
    await batchPrintDialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(batchPrintDialog).toBeHidden();
    await receiveDialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(receiveDialog).toBeHidden();

  });

  test('Быстрые чипсы Б/У (без затирания ручной приписки) + баннер активного предзаказа при приёмке с резервом и WhatsApp/Telegram (375px)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    // 1. Открываем приёмку, переключаем в «Б/У» и проверяем чипсы + сохранение ручного текста
    await page.getByRole('button', { name: /Приёмка/i }).first().click();
    const receiveDialog = page.getByRole('dialog').last();
    await expect(receiveDialog).toBeVisible();

    await receiveDialog.locator('.mantine-SegmentedControl-root').getByText('Б/У', { exact: true }).click();
    const usedChips = receiveDialog.getByTestId('used-condition-chips');
    await expect(usedChips).toBeVisible();

    await usedChips.getByRole('button', { name: 'Отличное' }).click();
    await usedChips.getByRole('button', { name: 'Коробка + кабель' }).click();
    await usedChips.getByRole('button', { name: '95%' }).click();

    const usedCommentInput = receiveDialog.getByLabel(/Комментарий Б\/У/i);
    await expect(usedCommentInput).toHaveValue('Состояние: Отличное • Комплект: Коробка + кабель');

    // Дописываем ручную приписку и переключаем чипс состояния -> ручная приписка сохраняется!
    await usedCommentInput.fill(
      'Состояние: Отличное • Комплект: Коробка + кабель, царапина на рамке сверху',
    );
    await usedChips.getByRole('button', { name: 'Микроцарапины' }).click();
    await expect(usedCommentInput).toHaveValue(
      'Состояние: Микроцарапины • Комплект: Коробка + кабель • царапина на рамке сверху',
    );

    // 2. Скан коробки iPhone 16 Pro 256GB -> появляется баннер активного предзаказа P-301
    const smartBoxInput = receiveDialog.getByTestId('smart-box-scan-input');
    await smartBoxInput.fill('1PMYNK3ZP/A');
    await smartBoxInput.press('Enter');

    const preorderBanner = receiveDialog.getByTestId('preorder-match-banner');
    await expect(preorderBanner).toBeVisible();
    await expect(preorderBanner).toContainText('Эту модель ждёт клиент по предзаказу');
    await expect(preorderBanner).toContainText('P-301');

    // Проверяем отсутствие горизонтального скролла на мобильном 375px при одновременно открытых чипсах Б/У и баннере предзаказа
    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);

    // Включаем резервирование под предзаказ и принимаем новый валидный IMEI
    await preorderBanner
      .getByText('Сразу отложить в резерв под этот предзаказ и перевести в «Готов к выдаче»')
      .click();

    const imeiInput = receiveDialog.locator('[data-scanner-input="true"]').first();
    await imeiInput.fill('356914189999776');

    // Попытка сохранить Б/У без подтверждённого FMI Off автоматически раскрывает чек-лист с красным Alert
    await receiveDialog.getByRole('button', { name: /Принять на склад/i }).click();
    await expect(receiveDialog.getByTestId('inspection-fmi-alert')).toBeVisible();
    await expect(receiveDialog.getByTestId('inspection-fmi-alert')).toContainText(
      'не подтверждён выход из iCloud / FMI Off',
    );

    // Нажимаем «Отметить все как OK», затем вручную подтверждаем FMI Off и Сверку IMEI
    await receiveDialog.getByTestId('inspection-mark-all-ok').click();
    await receiveDialog.getByTestId('inspection-fmi_off-ok').click();
    await receiveDialog.getByTestId('inspection-imei_match-ok').click();
    await expect(receiveDialog.getByTestId('inspection-fmi-alert')).toBeHidden();

    await receiveDialog.getByRole('button', { name: /Принять на склад/i }).click();

    // Появляется уведомление с кнопками в 1 клик WhatsApp и Telegram + запись резерва в crm_stock_reservations_v1
    await expect(page.getByRole('link', { name: /Написать в WhatsApp/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Написать в Telegram/i })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const raw = window.localStorage.getItem('crm_stock_reservations_v1');
          return raw && raw.includes('P-301');
        }),
      )
      .toBe(true);

    await receiveDialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(receiveDialog).toBeHidden();

    // 3. Проверяем наличие UsedConditionChips в модалке редактирования товара (EditStockItemModal) при выборе Б/У
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('[aria-label="Редактировать"]').first().click();
    const editDialog = page.getByRole('dialog', { name: /Редактировать товар на складе/i });
    await expect(editDialog).toBeVisible();
    await editDialog.locator('.mantine-SegmentedControl-root').getByText('Б/У', { exact: true }).click();
    await expect(editDialog.getByTestId('used-condition-chips')).toBeVisible();
    await editDialog.getByRole('button', { name: 'Отмена' }).click();
  });

  test('Сквозной Trade-In → Склад Б/У → Акт выкупа pdfme → Зачёт в POS с чек-листом диагностики Б/У и проверкой FMI Off (в т.ч. 375px)', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });

    // 1. Проверка мобильного вьюпорта 375px: полноэкранная модалка Trade-In без горизонтального скролла
    await page.setViewportSize({ width: 375, height: 812 });
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    await page.getByTestId('stock-operations-menu-btn').click();
    await page.getByRole('menuitem', { name: /Калькулятор Trade-In/i }).click();
    const mobileTradeInModal = page.getByRole('dialog').last();
    await expect(mobileTradeInModal).toBeVisible();
    await expect(mobileTradeInModal.getByTestId('used-inspection-checklist')).toBeVisible();

    const mobileOverflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(mobileOverflowPx).toBeLessThanOrEqual(1);
    await mobileTradeInModal.getByRole('button', { name: 'Закрыть' }).click();
    await expect(mobileTradeInModal).toBeHidden();

    // 2. Переходим в POS на десктопе, добавляем смартфон в чек и открываем сквозной Trade-In
    await page.setViewportSize({ width: 1366, height: 860 });
    await gotoCrmRoute(page, '/pos');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    // Добавляем несерийный аксессуар или серийный смартфон в корзину POS
    await page.locator('main').getByText('Адаптер питания Apple 20W USB-C').first().click();
    const serialModal = page.getByRole('dialog', { name: /Указать IMEI или серийный номер/i });
    await expect(serialModal).toBeVisible();
    await serialModal.getByRole('button', { name: 'Пропустить' }).click();
    await expect(serialModal).toBeHidden();

    await page.getByLabel('Открыть калькулятор Trade-In').click();
    const tradeInDialog = page.getByRole('dialog').filter({
      has: page.getByTestId('tradein-imei-input'),
    });
    await expect(tradeInDialog).toBeVisible();

    // Вводим валидный по Луну 15-значный IMEI, модель, память, дефект в чек-листе и сумму выкупа 42 000 ₽
    await tradeInDialog.getByTestId('tradein-imei-input').fill('356914189999776');
    await tradeInDialog.getByTestId('tradein-model-input').fill('Apple iPhone 14 Pro');
    await tradeInDialog.getByTestId('tradein-color-input').fill('Space Black');
    await tradeInDialog.getByRole('button', { name: '128', exact: true }).click();
    await tradeInDialog.getByTestId('inspection-biometrics-defect').click();

    await expect(tradeInDialog.getByTestId('tradein-used-comment-input')).toHaveValue(
      /Дефекты: Face ID \/ Touch ID/,
    );
    await expect(tradeInDialog.getByTestId('inspection-progress-badge')).toContainText(
      'Проверено 1/11 • Дефектов: 1',
    );

    const buybackInput = tradeInDialog.getByTestId('tradein-buyback-price-input');
    await buybackInput.fill('42000');

    // Попытка оформить обмен без FMI Off блокируется красным предупреждением
    await tradeInDialog.getByTestId('tradein-exchange-pos-btn').click();
    await expect(tradeInDialog.getByTestId('inspection-fmi-alert')).toBeVisible();
    await expect(tradeInDialog.getByTestId('inspection-fmi-alert')).toContainText(
      'не подтверждён выход из iCloud / FMI Off',
    );

    // Кнопка «Отметить все как OK» НЕ отмечает FMI Off и Сверку IMEI автоматически
    await tradeInDialog.getByTestId('inspection-mark-all-ok').click();
    await expect(tradeInDialog.getByTestId('inspection-progress-badge')).toContainText(
      'Проверено 9/11 • Дефектов: 1',
    );
    await expect(tradeInDialog.getByTestId('inspection-fmi-alert')).toBeVisible();

    // Вручную подтверждаем FMI Off и Сверку IMEI -> предупреждение снимается
    await tradeInDialog.getByTestId('inspection-fmi_off-ok').click();
    await tradeInDialog.getByTestId('inspection-imei_match-ok').click();
    await expect(tradeInDialog.getByTestId('inspection-progress-badge')).toContainText(
      'Проверено 11/11 • Дефектов: 1',
    );
    await expect(tradeInDialog.getByTestId('inspection-fmi-alert')).toBeHidden();

    // Оформляем обмен (в Склад + зачесть в POS)
    await tradeInDialog.getByTestId('tradein-exchange-pos-btn').click();
    await expect(tradeInDialog).toBeHidden();

    // Проверяем уведомление с кнопкой «Печать Акта выкупа (PDF)»
    await expect(page.getByTestId('toast-print-buyout-act-btn')).toBeVisible();

    // При включённом предпросмотре расчёт доступен после закрытия акта выкупа.
    const preview = page.getByRole('dialog', { name: /Акт выкупа.*Trade-In/i });
    await expect(preview).toBeVisible({ timeout: 15000 });
    await expect(preview.getByRole('button', { name: 'Скачать PDF' })).toBeVisible();
    await preview.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await expect(preview).toBeHidden();

    // В корзине POS сумма выкупа (42 000 ₽) превышает цену адаптера (2 490 ₽) -> итог к оплате 0 ₽ (не уходит в минус!)
    const posSummaryRow = page.getByTestId('pos-tradein-summary-row');
    await expect(posSummaryRow).toBeVisible();
    await expect(posSummaryRow).toContainText(
      'Зачёт Trade-In (Apple iPhone 14 Pro 128GB Space Black, IMEI 356914189999776):',
    );
    await expect(posSummaryRow).toContainText('−42 000');

    // Пробиваем чек и убеждаемся, что выкупленный Б/У телефон сразу числится на складе точки
    await page.getByRole('button', { name: /Пробить чек/i }).click();
    await expect(page.getByText(/Чек №.*проведён/i).first()).toBeVisible();

    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 14 Pro 128GB Space Black');
    await expect(page.locator('main')).toContainText('356914189999776');
  });

  test('Генератор карточек для Авито (HTML5 Canvas) из правой шторки Б/У товара: форматы 1200×900 и 1080×1080, 375px без скролла и передача в пост Telegram', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });
    await page.setViewportSize({ width: 375, height: 812 });
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    // 1. Для НОВОГО товара кнопка «Карточка для Авито» не отображается
    await page.locator('main').getByText('Apple iPhone 16 Pro 256GB').first().click();
    const newDrawer = page.getByRole('dialog').last();
    await expect(newDrawer).toBeVisible();
    await expect(newDrawer.getByTestId('open-avito-card-generator-btn')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(newDrawer).toBeHidden();

    // 2. Для Б/У товара в правой шторке отображается кнопка «Карточка для Авито»
    await page
      .locator('main')
      .getByText('Apple iPhone 15 Pro 128GB Blue Titanium (Б/У)')
      .first()
      .click();
    const usedDrawer = page.getByRole('dialog').last();
    await expect(usedDrawer).toBeVisible();
    const avitoBtn = usedDrawer.getByTestId('open-avito-card-generator-btn');
    await expect(avitoBtn).toBeVisible();
    await avitoBtn.click();

    const avitoModal = page.getByRole('dialog').last();
    await expect(avitoModal).toBeVisible();
    const canvas = avitoModal.getByTestId('avito-card-canvas');
    await expect(canvas).toBeVisible();

    // Проверка мобильной вёрстки 375px в 1 колонку: 0px горизонтального скролла
    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);

    // Проверка формата по умолчанию 1200×900 (Авито 4:3) и непустой отрисовки HTML5 Canvas
    const dims43 = await canvas.evaluate((el: HTMLCanvasElement) => ({
      width: el.width,
      height: el.height,
      pngLen: el.toDataURL('image/png').length,
    }));
    expect(dims43.width).toBe(1200);
    expect(dims43.height).toBe(900);
    expect(dims43.pngLen).toBeGreaterThan(5000);

    // Переключение на «Квадрат (1:1)» перестраивает холст в 1080×1080
    await avitoModal
      .getByTestId('avito-format-control')
      .getByText('Квадрат (1:1)', { exact: true })
      .click();
    await expect
      .poll(() =>
        canvas.evaluate((el: HTMLCanvasElement) => `${el.width}x${el.height}`),
      )
      .toBe('1080x1080');

    // Кнопка «В пост Telegram» передаёт сгенерированный PNG-файл в PublishTelegramModal
    await avitoModal.getByTestId('avito-send-telegram-btn').click();
    const tgModal = page.getByRole('dialog').last();
    await expect(tgModal).toBeVisible();
    await expect(tgModal).toContainText(/Telegram/i);
    await expect(tgModal.locator('img').first()).toBeVisible();
  });

  test('POS чипсы допродаж Cross-Sell (1 клик, 375px без горизонтального скролла) и быстрое перемещение по IMEI QuickTransferModal (Shift+T и шторка товара)', async ({
    page,
  }) => {
    await setupMockCrm(page, { role: 'admin' });

    // 1. POS на мобильном 375×812: добавляем iPhone 16 Pro -> чипсы допродаж скроллятся внутри карточки без распирания экрана
    await page.setViewportSize({ width: 375, height: 812 });
    await gotoCrmRoute(page, '/pos');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');

    await page.locator('main').getByText('Apple iPhone 16 Pro 256GB').first().click();
    await page.getByRole('button', { name: 'Оплата' }).click();

    const cartDrawer = page.getByRole('dialog').last();
    await expect(cartDrawer).toBeVisible();

    const crossSellBlock = cartDrawer.getByTestId('pos-cross-sell-chips');
    await expect(crossSellBlock).toHaveCount(1);
    await expect(crossSellBlock).toContainText('Добавить к покупке:');

    const posOverflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(posOverflowPx).toBeLessThanOrEqual(1);

    // Клик по чипсу чехла мгновенно добавляет реальный чехол из наличия точки, блокирует повторный клик (disabled) и НЕ плодит чипсы под чехлом
    const caseChip = crossSellBlock.getByTestId('cross-sell-chip-case');
    await expect(caseChip).toContainText('Чехол Silicone Case MagSafe');
    await caseChip.click();
    await expect(caseChip).toBeDisabled();
    await expect(cartDrawer).toContainText('Чехол Silicone Case MagSafe iPhone 16 Pro');
    await expect(cartDrawer.getByTestId('pos-cross-sell-chips')).toHaveCount(1);

    await cartDrawer.getByLabel('Закрыть шторку чека').click();

    // 2. Склад (/stock): открытие QuickTransferModal по горячей клавише Shift+T + проверка на мобильном 375px
    await gotoCrmRoute(page, '/stock');
    await expect(page.locator('main')).toContainText('Apple iPhone 16 Pro 256GB');
    await page.getByTestId('stock-operations-menu-btn').click();
    await expect(page.getByTestId('open-quick-transfer-btn')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.keyboard.press('Shift+T');
    const transferModal = page.getByRole('dialog').last();
    await expect(transferModal).toBeVisible();
    await expect(transferModal).toContainText('Быстрое перемещение по скану IMEI');

    const transferOverflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(transferOverflowPx).toBeLessThanOrEqual(1);

    const scanInput = transferModal.getByTestId('quick-transfer-scan-input');

    // Несуществующий IMEI -> красное предупреждение
    await scanInput.fill('350000000000000');
    await scanInput.press('Enter');
    await expect(transferModal.getByTestId('quick-transfer-error-alert')).toContainText(
      /не найден в наличии/i,
    );

    // Валидный IMEI со склада отправления -> добавляется в очередь, поле очищается
    await scanInput.fill('356914180000129');
    await scanInput.press('Enter');
    await expect(scanInput).toHaveValue('');
    await expect(transferModal.getByTestId('quick-transfer-total-badge')).toContainText(
      'Всего к перемещению: 1 шт.',
    );

    // Повторное сканирование того же IMEI -> ошибка дубликата
    await scanInput.fill('356914180000129');
    await scanInput.press('Enter');
    await expect(transferModal.getByTestId('quick-transfer-error-alert')).toContainText(
      /Дубликат/i,
    );

    // Выполнение перемещения
    await transferModal.getByTestId('quick-transfer-submit-btn').click();
    await expect(transferModal).toBeHidden();
    await expect(page.getByText(/Успешно перемещено 1 товаров на точку/i)).toBeVisible();

    // 3. Шторка товара -> кнопка «Переместить на другую точку» открывает QuickTransferModal с предзаполненным устройством
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('[aria-label="Открыть историю IMEI"]').first().click();
    const itemDrawer = page.getByRole('dialog').last();
    await expect(itemDrawer).toBeVisible();
    await itemDrawer.getByTestId('drawer-quick-transfer-btn').click();

    const seededTransferModal = page.getByRole('dialog').last();
    await expect(seededTransferModal).toBeVisible();
    await expect(seededTransferModal.getByTestId('quick-transfer-total-badge')).toContainText(
      'Всего к перемещению: 1 шт.',
    );
  });

  test('Быстрое создание модели «+ Создать модель» в приёмке: nothingFoundMessage, мини-модалка поверх приёмки на 375px без скролла, автовыбор String(id) и самообучение EAN/TAC', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const mock = await setupMockCrm(page, { role: 'admin' });
    await gotoCrmRoute(page, '/stock');

    await page.getByRole('button', { name: /Приёмка/i }).first().click();
    const receiveDialog = page.getByRole('dialog').last();
    await expect(receiveDialog).toBeVisible();

    // 1. Сканируем новый незнакомый EAN коробки (4601234567893 — валидный EAN-13) для проверки последующего автообучения
    const smartScanner = receiveDialog.getByTestId('smart-box-scan-input');
    await smartScanner.fill('4601234567893');
    await smartScanner.press('Enter');
    await expect(receiveDialog.getByTestId('scan1-new-code-hint')).toBeVisible();

    // 2. Вводим новую модель в поиск -> в nothingFoundMessage появляется кликабельная кнопка «+ Создать модель «iPhone 17 Air 256GB»»
    const modelField = receiveDialog.getByRole('textbox', { name: 'Модель' });
    await modelField.click();
    await modelField.fill('iPhone 17 Air 256GB');

    const createFromEmptyBtn = page.getByTestId('quick-create-model-empty-btn');
    await expect(createFromEmptyBtn).toBeVisible();
    await expect(createFromEmptyBtn).toContainText('Создать модель «iPhone 17 Air 256GB»');
    await createFromEmptyBtn.click();

    // 3. Мини-модалка открывается поверх окна приёмки на мобильном 375×812 без обрезания и без горизонтального скролла
    const quickCreateModal = page.getByRole('dialog', { name: /Создать модель/i });
    await expect(quickCreateModal).toBeVisible();

    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);

    const submitBtn = quickCreateModal.getByTestId('quick-create-model-submit');
    const modalBox = await quickCreateModal.boundingBox();
    const submitBox = await submitBtn.boundingBox();
    expect(modalBox).not.toBeNull();
    expect(submitBox).not.toBeNull();
    if (modalBox && submitBox) {
      expect(modalBox.x).toBeGreaterThanOrEqual(0);
      expect(modalBox.x + modalBox.width).toBeLessThanOrEqual(376);
      expect(submitBox.y + submitBox.height).toBeLessThanOrEqual(813);
    }

    await expect(quickCreateModal.getByLabel(/Название модели/i)).toHaveValue('iPhone 17 Air 256GB');
    await expect(quickCreateModal.getByLabel(/Бренд/i)).toHaveValue('Apple');

    // Указываем базовую розничную цену 119 990 ₽ и создаём модель
    await quickCreateModal.getByLabel(/Базовая розничная цена/i).fill('119990');
    await submitBtn.click();

    // 4. Мини-модалка закрылась, уведомление показано, модель и базовая цена автоматически подставлены в форму приёмки
    await expect(quickCreateModal).toBeHidden();
    await expect(page.getByText('Модель «iPhone 17 Air 256GB» добавлена и выбрана')).toBeVisible();
    await expect(modelField).toHaveValue('iPhone 17 Air 256GB');
    await expect(receiveDialog.getByLabel(/Розничная цена/i)).toHaveValue(/119\s*990/);

    // 5. Сканируем валидный 15-значный IMEI и принимаем на склад -> проверяем сохранение связки EAN в самообучаемый кэш
    const imeiInput = receiveDialog.locator('[data-scanner-input="true"]').first();
    await imeiInput.fill('356914189999776');
    await receiveDialog.getByRole('button', { name: /Принять на склад/i }).click();

    await expect(receiveDialog).toContainText('Принято за сессию: 1 шт.');
    const learnedEanSaved = await page.evaluate(() => {
      const raw = window.localStorage.getItem('crm_learned_ean_map_v1') || '';
      return raw.includes('4601234567893') && raw.includes('iPhone 17 Air 256GB');
    });
    expect(learnedEanSaved).toBe(true);
    expect(mock.db.products.some((p) => p.name === 'iPhone 17 Air 256GB')).toBe(true);
  });
});
