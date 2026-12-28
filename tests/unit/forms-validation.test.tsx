import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createQuickReceiveSchema,
  createReceivingSchema,
} from '../../src/validators/receiving.schema';
import { ClientFormSchema } from '../../src/validators/client.schema';
import { QuickPreorderFormSchema } from '../../src/validators/preorder.schema';
import { CreateRepairSchema } from '../../src/validators/repair.schema';
import { SaleFormSchema } from '../../src/validators/sale.schema';
import {
  EditStockItemSchema,
  findDuplicateStockCode,
} from '../../src/features/stock/EditStockItemModal';
import { buildUniqueSelectOptions } from '../../src/features/stock/tacDatabase';
import { WriteOffFormSchema, WriteOffModal } from '../../src/features/stock/WriteOffModal';
import { CashOutFormSchema, CashOutModal } from '../../src/features/shifts/CashOutModal';
import { ServiceFormSchema } from '../../src/features/services/ServicesManagerModal';
import { ReserveItemFormSchema } from '../../src/features/stock/ReserveItemModal';
import { BulkReceivingModal } from '../../src/components/stock/BulkReceivingModal';
import type { ShiftRecord, StaffProfile, StockRow, StorePoint } from '../../src/api/types';

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>{ui}</MantineProvider>
    </QueryClientProvider>,
  );
}

const MOCK_ADMIN_STAFF: StaffProfile = {
  id: 'staff-owner-1',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const MOCK_STORE: StorePoint = {
  id: 'loc-main',
  name: 'ТЦ Союз',
  address: 'пр. Циолковского, 76А',
  phone: '+7 (986) 152-52-52',
  cashWh: 'wh-cash',
  serviceWh: 'wh-service',
  singleShop: false,
  sort: 1,
  isActive: true,
};

describe('Валидация форм: Приёмка и Редактирование товара', () => {
  it('отклоняет пустое название модели, нулевую/отрицательную розничную цену и отрицательный закуп при приёмке', () => {
    const schema = createQuickReceiveSchema(new Set());

    const emptyModel = schema.safeParse({
      warehouseId: 'wh-cash',
      trackingType: 'quantity',
      modelName: '   ',
      quantity: 2,
      purchasePrice: 500,
      retailPrice: 1500,
    });
    expect(emptyModel.success).toBe(false);

    const negativeRetail = schema.safeParse({
      warehouseId: 'wh-cash',
      trackingType: 'quantity',
      modelName: 'Адаптер 20W',
      quantity: 1,
      purchasePrice: 500,
      retailPrice: -100,
    });
    expect(negativeRetail.success).toBe(false);

    const negativePurchase = schema.safeParse({
      warehouseId: 'wh-cash',
      trackingType: 'quantity',
      modelName: 'Адаптер 20W',
      quantity: 1,
      purchasePrice: -50,
      retailPrice: 1500,
    });
    expect(negativePurchase.success).toBe(false);
  });

  it('отклоняет дубль IMEI / S/N на складе и внутри одной накладной', () => {
    const activeOnStock = new Set(['356914180000129', 'SN-APPLE-999']);
    const queuedInBatch = new Set(['352433801111227']);
    const quickSchema = createQuickReceiveSchema(activeOnStock, queuedInBatch);

    const dupOnStock = quickSchema.safeParse({
      warehouseId: 'wh-cash',
      trackingType: 'imei',
      serialOrImei: '356914 180000 129',
      modelName: 'iPhone 16 Pro 256GB',
      retailPrice: 103990,
    });
    expect(dupOnStock.success).toBe(false);
    if (!dupOnStock.success) {
      expect(dupOnStock.error.issues[0]?.message).toContain('уже числится');
    }

    const dupInQueue = quickSchema.safeParse({
      warehouseId: 'wh-cash',
      trackingType: 'imei',
      serialOrImei: '352433801111227',
      modelName: 'iPhone 15 Pro 128GB',
      retailPrice: 79990,
    });
    expect(dupInQueue.success).toBe(false);
    if (!dupInQueue.success) {
      expect(dupInQueue.error.issues[0]?.message).toContain('уже добавлен');
    }

    const invoiceSchema = createReceivingSchema(activeOnStock);
    const dupLines = invoiceSchema.safeParse({
      warehouseId: 'wh-cash',
      sourceKind: 'purchase',
      lines: [
        {
          lineKey: 'l1',
          modelName: 'iPhone 16',
          trackingType: 'imei',
          serialOrImei: '350579530000115',
          retailPrice: 74990,
        },
        {
          lineKey: 'l2',
          modelName: 'iPhone 16',
          trackingType: 'imei',
          serialOrImei: '350579530000115',
          retailPrice: 74990,
        },
      ],
    });
    expect(dupLines.success).toBe(false);
  });

  it('EditStockItemSchema и buildUniqueSelectOptions приводят числовые ID категорий к строкам String(id) и проверяют дубли IMEI/SKU', () => {
    const options = buildUniqueSelectOptions(
      [
        { id: 101, name: 'Смартфоны' },
        { id: '101', name: 'Дубль смартфонов' },
        { id: 202, name: 'Аксессуары' },
      ],
      (c) => c.id,
      (c) => c.name,
    );
    expect(options).toEqual([
      { value: '101', label: 'Смартфоны' },
      { value: '202', label: 'Аксессуары' },
    ]);

    const validEdit = EditStockItemSchema.safeParse({
      model: 'iPhone 16 Pro 256GB',
      categoryId: 101,
      conditionLabel: 'Новый',
      price: 103990,
      cost: 92900,
    });
    expect(validEdit.success).toBe(true);
    if (validEdit.success) {
      expect(validEdit.data.categoryId).toBe('101');
    }

    const emptyEdit = EditStockItemSchema.safeParse({
      model: ' ',
      categoryId: null,
      conditionLabel: 'Новый',
      price: -1,
    });
    expect(emptyEdit.success).toBe(false);

    const dupMsg = findDuplicateStockCode({
      row: { rowId: 'r-1', productId: 'p-1', unitId: 'u-1', isSerialized: true },
      canEditProtected: true,
      imei: '356914180000129',
      allRows: [
        {
          rowId: 'r-2',
          productId: 'p-2',
          unitId: 'u-2',
          model: 'iPhone 16 Pro',
          sku: 'SKU-2',
          imei: '356914180000129',
          serialNo: '',
          status: 'in_stock',
        },
      ],
    });
    expect(dupMsg).toContain('IMEI 356914180000129 уже числится');
  });
});

describe('Валидация форм: Списание товара (WriteOffModal)', () => {
  it('требует выбор причины и комментарий минимум из 3 непробельных символов', () => {
    expect(WriteOffFormSchema.safeParse({ reason: '', comment: 'Разбит экран' }).success).toBe(
      false,
    );
    expect(WriteOffFormSchema.safeParse({ reason: 'Брак', comment: '  аб ' }).success).toBe(false);
    expect(
      WriteOffFormSchema.safeParse({ reason: 'Брак', comment: 'Заводской дефект шлейфа' }).success,
    ).toBe(true);
  });

  it('показывает ошибки причины и комментария при попытке отправить пустую форму WriteOffModal', async () => {
    const user = userEvent.setup();
    const mockRow: StockRow = {
      rowId: 'row-1',
      productId: 'prod-1',
      unitId: null,
      isSerialized: false,
      model: 'Кабель USB-C',
      categoryId: 'cat-acc',
      categoryName: 'Аксессуары',
      brand: 'Apple',
      memory: '',
      color: 'White',
      sku: 'CBL-1',
      barcode: '',
      imei: '',
      imei2: '',
      serialNo: '',
      codeDisplay: 'CBL-1',
      conditionKind: 'new',
      conditionLabel: 'Новый',
      rawCondition: 'Новый',
      batteryHealth: null,
      kit: '',
      diagnostics: '',
      note: '',
      warehouseId: 'wh-cash',
      warehouseName: 'Основной склад',
      pointId: 'loc-main',
      pointName: 'ТЦ Союз',
      status: 'in_stock',
      qty: 3,
      price: 1500,
      oldPrice: null,
      cost: 500,
      margin: 1000,
      createdAt: '2026-12-20T10:00:00.000Z',
      originRef: '',
    };

    renderWithProviders(
      <WriteOffModal
        rows={[mockRow]}
        opened
        onClose={() => undefined}
        staff={MOCK_ADMIN_STAFF}
        currentStore={MOCK_STORE}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Подтвердить списание/i }));
    expect(await screen.findByText('Выберите причину списания')).toBeInTheDocument();
    expect(
      await screen.findByText('Комментарий должен содержать минимум 3 символа'),
    ).toBeInTheDocument();
  });
});

describe('Валидация форм: Инкассация и хозрасходы (CashOutModal)', () => {
  it('отклоняет 0 и отрицательную сумму, а для хозрасхода требует комментарий >= 3 символов', () => {
    expect(
      CashOutFormSchema.safeParse({
        type: 'encashment',
        category: 'consumables',
        amount: 0,
        comment: 'В сейф',
      }).success,
    ).toBe(false);

    expect(
      CashOutFormSchema.safeParse({
        type: 'expense',
        category: 'consumables',
        amount: -250,
        comment: 'Пакеты',
      }).success,
    ).toBe(false);

    expect(
      CashOutFormSchema.safeParse({
        type: 'expense',
        category: 'water_coffee',
        amount: 350,
        comment: 'аб',
      }).success,
    ).toBe(false);

    expect(
      CashOutFormSchema.safeParse({
        type: 'expense',
        category: 'water_coffee',
        amount: 350,
        comment: 'Вода в кулер',
      }).success,
    ).toBe(true);
  });

  it('показывает предупреждение в CashOutModal при вводе суммы выше остатка наличных в ящике', async () => {
    const user = userEvent.setup();
    const shift: ShiftRecord = {
      id: 'sh-1',
      num: 'C-10',
      pointId: 'loc-main',
      status: 'open',
      openedAt: '2026-12-24T08:00:00.000Z',
      openedBy: MOCK_ADMIN_STAFF.id,
      openedByName: MOCK_ADMIN_STAFF.fullName,
      openCash: 3000,
      expectedCash: 5000,
      metrics: {
        receiptsCount: 1,
        revenueTotal: 2000,
        averageCheck: 2000,
        cashSales: 2000,
        cardSales: 0,
        sbpSales: 0,
        cashInTotal: 0,
        cashOutTotal: 0,
        refundsTotal: 0,
        cashRefundsTotal: 0,
        tradeInTotal: 0,
        expectedCashInDrawer: 5000,
      },
      manualOps: [],
    };

    renderWithProviders(
      <CashOutModal
        opened
        onClose={() => undefined}
        store={MOCK_STORE}
        shift={shift}
        staff={MOCK_ADMIN_STAFF}
      />,
    );

    const amountInput = screen.getByLabelText(/Сумма/i);
    await user.clear(amountInput);
    await user.type(amountInput, '8500');

    expect(
      await screen.findByText(/Сумма превышает остаток наличных в кассе/i),
    ).toBeInTheDocument();
  });
});

describe('Валидация форм: Услуги, Клиенты, Предзаказы, Ремонты, Резерв и Чек POS', () => {
  it('ServiceFormSchema разрешает 0 ₽ (бесплатная услуга / подарок), но отклоняет пустое имя и отрицательную цену', () => {
    const freeGift = ServiceFormSchema.safeParse({
      name: 'Перенос данных в подарок',
      category: 'Настройка и ПО',
      price: 0,
      costPrice: 0,
      isPinned: true,
      isActive: true,
    });
    expect(freeGift.success).toBe(true);

    const emptyName = ServiceFormSchema.safeParse({
      name: ' ',
      category: 'Прочее',
      price: 500,
      isPinned: false,
      isActive: true,
    });
    expect(emptyName.success).toBe(false);

    const negativePrice = ServiceFormSchema.safeParse({
      name: 'Наклейка стекла',
      category: 'Плёнки и стёкла',
      price: -100,
      isPinned: true,
      isActive: true,
    });
    expect(negativePrice.success).toBe(false);
  });

  it('проверяет телефоны клиентов, предоплату предзаказа, обязательность имени резерва и сбалансированность чека POS', () => {
    expect(
      ClientFormSchema.safeParse({
        name: 'Иван Петров',
        phone: '+7 (999) 12',
        phone2: '',
        email: 'bad-email',
        birthday: '',
        discount: 0,
        source: 'Магазин',
        tagsText: '',
        note: '',
        blacklisted: false,
        blackReason: '',
      }).success,
    ).toBe(false);

    expect(
      QuickPreorderFormSchema.safeParse({
        modelName: 'iPhone 16 Pro',
        price: 100000,
        deposit: 120000, // предоплата больше цены!
        customerPhone: '+7 (999) 123-45-67',
        customerName: 'Алексей',
      }).success,
    ).toBe(false);

    expect(
      CreateRepairSchema.safeParse({
        customerPhone: '+7 (999) 123-45-67',
        customerName: 'Алексей',
        device: 'iPhone 14 Pro',
        problem: '   ',
      }).success,
    ).toBe(false);

    expect(ReserveItemFormSchema.safeParse({ customerName: '   ' }).success).toBe(false);

    expect(
      SaleFormSchema.safeParse({
        items: [
          {
            lineId: 'l1',
            kind: 'product',
            productId: 'p1',
            unitId: null,
            name: 'Адаптер 20W',
            qty: 1,
            price: 2490,
            discount: 0,
          },
        ],
        tradeIn: { enabled: true, device: '', imei: '', amount: 1000 }, // Trade-In без модели!
        paymentMode: 'cash',
      }).success,
    ).toBe(false);
  });
});

describe('Строгая проверка алгоритма Луна для 15-значного IMEI (0065_unit_identity.sql)', () => {
  it('блокирует опечатку в контрольной цифре IMEI в формах приёмки и редактирования товара', () => {
    const quickSchema = createQuickReceiveSchema(new Set());
    const badReceive = quickSchema.safeParse({
      warehouseId: 'wh-cash',
      trackingType: 'imei',
      serialOrImei: '356914180000123', // верная контрольная цифра — 9, а не 3
      modelName: 'iPhone 16 Pro 256GB',
      retailPrice: 103990,
    });
    expect(badReceive.success).toBe(false);
    if (!badReceive.success) {
      expect(badReceive.error.issues[0]?.message).toContain('алгоритм Луна');
    }

    const badEdit = EditStockItemSchema.safeParse({
      model: 'iPhone 16 Pro 256GB',
      categoryId: 'cat-iphone',
      conditionLabel: 'Новый',
      imei: '356914180000123',
      price: 103990,
    });
    expect(badEdit.success).toBe(false);
    if (!badEdit.success) {
      expect(badEdit.error.issues[0]?.message).toContain('алгоритм Луна');
    }
  });
});

describe('POS-касса: строгий запрет продажи серийного товара без IMEI или S/N', () => {
  it('отклоняет оплату чека, если у позиции с trackSerial=true пустые imei и serialNo, и пропускает после ввода номера', () => {
    const withoutSerial = SaleFormSchema.safeParse({
      items: [
        {
          lineId: 'line-serial-1',
          kind: 'product',
          isCustom: true,
          customKind: 'goods',
          productId: null,
          unitId: null,
          name: 'Apple AirPods Pro 2 USB-C',
          imei: '',
          serialNo: '   ',
          trackSerial: true,
          qty: 1,
          price: 21990,
          discount: 0,
        },
      ],
      tradeIn: { enabled: false, device: '', imei: '', amount: 0 },
      paymentMode: 'card',
    });
    expect(withoutSerial.success).toBe(false);
    if (!withoutSerial.success) {
      expect(withoutSerial.error.issues[0]?.message).toContain('Укажите IMEI или серийный номер');
    }

    const withSerial = SaleFormSchema.safeParse({
      items: [
        {
          lineId: 'line-serial-1',
          kind: 'product',
          isCustom: true,
          customKind: 'goods',
          productId: null,
          unitId: null,
          name: 'Apple AirPods Pro 2 USB-C',
          imei: '',
          serialNo: 'F2LXK901',
          trackSerial: true,
          qty: 1,
          price: 21990,
          discount: 0,
        },
      ],
      tradeIn: { enabled: false, device: '', imei: '', amount: 0 },
      paymentMode: 'card',
    });
    expect(withSerial.success).toBe(true);
  });

  it('RBAC: в BulkReceivingModal (включая режим «Поточная приёмка (партия)») под ролью seller поле закупочной цены полностью скрыто из DOM', async () => {
    const user = userEvent.setup();
    const sellerStaff: StaffProfile = {
      ...MOCK_ADMIN_STAFF,
      id: 'staff-seller-1',
      role: 'seller',
    };

    renderWithProviders(
      <BulkReceivingModal
        opened
        onClose={() => undefined}
        staff={sellerStaff}
        currentStore={MOCK_STORE}
        defaultWarehouseId="wh-cash"
        warehouses={[
          {
            id: 'wh-cash',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            pointId: 'loc-main',
            pointName: 'ТЦ Союз',
          },
        ]}
        categories={[
          { id: 'cat-1', name: 'Смартфоны Apple', parentId: null, isDevice: true, isUsed: false },
        ]}
        suppliers={[{ id: 'sup-1', name: 'Горбушка Опт', phone: '', note: '' }]}
        existingProducts={[
          {
            id: 'prod-1',
            name: 'Apple iPhone 16 Pro 256GB Natural Titanium',
            categoryId: 'cat-1',
            brand: 'Apple',
            model: 'iPhone 16 Pro',
            memory: '256GB',
            color: 'Natural Titanium',
            trackSerial: true,
            barcode: '',
            condition: 'Новый',
            price: 103990,
            cost: 92900,
          },
        ]}
        existingRows={[]}
        activeImeis={[]}
      />,
    );

    expect(screen.queryByLabelText(/Цена закупки|Закупка \(₽\)/i)).toBeNull();
    expect(screen.queryByTestId('receiving-margin-badge')).toBeNull();

    // Даже при переключении в Б/У под ролью seller закупочная цена и маржа остаются полностью скрыты
    await user.click(screen.getByText('Б/У'));
    expect(screen.queryByLabelText(/Цена закупки|Закупка \(₽\)/i)).toBeNull();
    expect(screen.queryByTestId('receiving-margin-badge')).toBeNull();

    await user.click(screen.getByText('Поточная партия'));
    expect(screen.getByTestId('batch-lock-badge')).toBeTruthy();
    expect(screen.queryByLabelText(/Цена закупки|Закупка \(₽\)/i)).toBeNull();
    expect(screen.queryByText(/Закуп:/i)).toBeNull();
  });

  it('Bento-приёмка (admin): отображает предпросмотр ценника в «Одиночная + Новое» и автоматический бейдж маржи при вводе цен', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <BulkReceivingModal
        opened
        onClose={() => undefined}
        staff={MOCK_ADMIN_STAFF}
        currentStore={MOCK_STORE}
        defaultWarehouseId="wh-cash"
        warehouses={[
          {
            id: 'wh-cash',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            pointId: 'loc-main',
            pointName: 'ТЦ Союз',
          },
        ]}
        categories={[
          { id: 'cat-1', name: 'Смартфоны Apple', parentId: null, isDevice: true, isUsed: false },
        ]}
        suppliers={[{ id: 'sup-1', name: 'Горбушка Опт', phone: '', note: '' }]}
        existingProducts={[]}
        existingRows={[]}
        activeImeis={[]}
      />,
    );

    expect(screen.getByTestId('receiving-tag-preview-card')).toBeTruthy();
    const costInput = screen.getByLabelText(/Цена закупки/i);
    const retailInput = screen.getByLabelText(/Розничная цена/i);
    await user.clear(costInput);
    await user.type(costInput, '77490');
    await user.clear(retailInput);
    await user.type(retailInput, '89990');

    const marginBadge = screen.getByTestId('receiving-margin-badge');
    expect(marginBadge.textContent).toMatch(/\+12\s*500.*14%/);
  });

  it('Кнопка «+ Создать модель» в селекторе приёмки: открывает QuickCreateModelModal из nothingFoundMessage с предзаполненным именем, брендом, категорией String(id) и флагом серийного товара', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <BulkReceivingModal
        opened
        onClose={() => undefined}
        staff={MOCK_ADMIN_STAFF}
        currentStore={MOCK_STORE}
        defaultWarehouseId="wh-cash"
        warehouses={[
          {
            id: 'wh-cash',
            name: 'Витрина ТЦ Союз',
            kind: 'retail',
            pointId: 'loc-main',
            pointName: 'ТЦ Союз',
          },
        ]}
        categories={[
          { id: 'cat-1', name: 'Смартфоны Apple', parentId: null, isDevice: true, isUsed: false },
        ]}
        suppliers={[]}
        existingProducts={[]}
        existingRows={[]}
        activeImeis={[]}
      />,
    );

    expect(screen.getByTestId('quick-create-model-btn').textContent).toContain('Создать');
    expect(screen.getByTestId('quick-create-model-btn').textContent).not.toContain('+ Создать');

    const modelInput = screen.getByRole('textbox', { name: 'Модель' });
    await user.click(modelInput);
    await user.type(modelInput, 'iPhone 17 Air 256GB');

    const emptyCreateBtn = await screen.findByTestId('quick-create-model-empty-btn');
    expect(emptyCreateBtn.textContent).toContain('Создать модель «iPhone 17 Air 256GB»');

    await user.click(emptyCreateBtn);

    const modalNameInput = (await screen.findByTestId('quick-create-model-name')).querySelector('input') ?? (screen.getByLabelText(/Название модели/i) as HTMLInputElement);
    expect((modalNameInput as HTMLInputElement).value).toBe('iPhone 17 Air 256GB');

    const brandInput = screen.getByLabelText(/Бренд/i) as HTMLInputElement;
    expect(brandInput.value).toBe('Apple');

    const serialSwitch = screen.getByRole('switch', { name: /Серийный товар \(IMEI \/ S\/N\)/i }) as HTMLInputElement;
    expect(serialSwitch.checked).toBe(true);
  });
});
