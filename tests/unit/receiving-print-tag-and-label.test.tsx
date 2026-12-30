import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  BulkReceivingModal,
  RECEIVE_PRINT_KIND_STORAGE_KEY,
} from '../../src/components/stock/BulkReceivingModal';
import { BatchPriceTagModal } from '../../src/features/printing/BatchPriceTagModal';
import { buildDefaultPrintTemplates } from '../../src/services/printing/presets';
import type { StaffProfile, StockRow, StorePoint } from '../../src/api/types';

vi.mock('../../src/api/printTemplates', () => ({
  usePrintTemplates: () => ({
    data: buildDefaultPrintTemplates(),
    isLoading: false,
  }),
}));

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

const MOCK_STAFF: StaffProfile = {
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

function makeMockStockRow(overrides: Partial<StockRow> = {}): StockRow {
  return {
    rowId: 'row-1',
    isSerialized: true,
    unitId: 'unit-1',
    productId: 'prod-1',
    model: 'iPhone 16 Pro 256GB Natural Titanium',
    sku: 'IP16P-256-NT',
    barcode: '195949773488',
    imei: '353915101234567',
    serialNo: '',
    codeDisplay: '353915101234567',
    conditionKind: 'new',
    conditionLabel: 'Новый',
    rawCondition: 'Новый',
    batteryHealth: null,
    status: 'in_stock',
    warehouseId: 'wh-cash',
    warehouseName: 'Витрина ТЦ Союз',
    pointId: 'loc-main',
    pointName: 'ТЦ Союз',
    categoryId: 'cat-1',
    categoryName: 'Смартфоны Apple',
    cost: 89000,
    price: 109990,
    qty: 1,
    note: '',
    kit: '',
    diagnostics: '',
    photoPaths: [],
    originRef: 'ПН-001',
    lastRef: 'ПН-001',
    createdAt: '2026-12-30T10:00:00.000Z',
    brand: 'Apple',
    memory: '256GB',
    color: 'Natural Titanium',
    ...overrides,
  };
}

describe('Печать ценника и этикетки при приёмке товара', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('выводит кнопку «Напечатать ценник» в приёмке, сохраняет выбор «Ценник / Этикетка / Ценник + этикетка» и открывает модалку печати с нужными шаблонами', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <BulkReceivingModal
        opened
        onClose={() => undefined}
        staff={MOCK_STAFF}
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
        existingProducts={[
          {
            id: 'prod-16pro',
            name: 'iPhone 16 Pro 256GB Natural Titanium',
            brand: 'Apple',
            model: 'iPhone 16 Pro',
            memory: '256GB',
            color: 'Natural Titanium',
            categoryId: 'cat-1',
            price: 109990,
            cost: 89000,
            barcode: '195949773488',
            trackSerial: true,
          },
        ]}
        existingRows={[]}
        activeImeis={[]}
        initialPreset={{
          modelQuery: 'iPhone 16 Pro 256GB Natural Titanium',
          suggestedRetailPrice: 109990,
        }}
      />,
    );

    const previewPrintBtn = screen.getByTestId('receive-preview-print-btn');
    const footerPrintBtn = screen.getByTestId('receive-open-print-btn');
    expect(previewPrintBtn.textContent).toContain('Напечатать ценник');
    expect(footerPrintBtn.textContent).toContain('Напечатать ценник');

    // Переключаем режим на «Этикетка» прямо в карточке приёмки
    const printKindSegmented = screen.getByTestId('receive-print-kind-segmented');
    await user.click(within(printKindSegmented).getByText('Этикетка'));

    expect(window.localStorage.getItem(RECEIVE_PRINT_KIND_STORAGE_KEY)).toBe('"label"');
    expect(previewPrintBtn.textContent).toContain('Напечатать этикетку');
    expect(footerPrintBtn.textContent).toContain('Напечатать этикетку');

    // Нажимаем кнопку печати из приёмки и проверяем открытие модалки с шаблоном этикетки IMEI
    await user.click(previewPrintBtn);

    const printDialog = await screen.findByRole('dialog', {
      name: /Печать этикетки на товар/i,
    });
    expect(printDialog).toBeTruthy();
    expect(
      within(printDialog).getByTestId('label-tpl-card-preset-label-imei-58x40'),
    ).toBeTruthy();
    expect(
      within(printDialog).queryByTestId('price-tag-tpl-card-preset-showcase-new-75x120'),
    ).toBeNull();

    // Переключаем внутри модалки печати на «Ценник + этикетка» — должны быть доступны оба шаблона одновременно
    const modalTargetSegmented = within(printDialog).getByTestId('print-target-kind-segmented');
    await user.click(within(modalTargetSegmented).getByText('Ценник + этикетка'));

    expect(
      within(printDialog).getByTestId('price-tag-tpl-card-preset-showcase-new-75x120'),
    ).toBeTruthy();
    expect(
      within(printDialog).getByTestId('label-tpl-card-preset-label-imei-58x40'),
    ).toBeTruthy();
    expect(within(printDialog).getByTestId('confirm-print-tag-btn').textContent).toContain(
      'Печатать ценник и этикетку',
    );
  });

  it('поддерживает выбор «Ценники / Этикетки / Ценник + этикетка» в модалке массовой печати BatchPriceTagModal с сохранением заголовка диалога', async () => {
    const user = userEvent.setup();
    const rows = [
      makeMockStockRow({ rowId: 'r-1', imei: '353915101234567' }),
      makeMockStockRow({
        rowId: 'r-2',
        model: 'iPhone 15 128GB Black',
        conditionKind: 'used',
        imei: '353915109998887',
      }),
    ];

    renderWithProviders(
      <BatchPriceTagModal
        opened
        initialRows={rows}
        currentStore={MOCK_STORE}
        initialPrintKind="label"
        onClose={() => undefined}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: /Массовая печать ценников/i });
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByText('Позиций: 2 · Копий: 2')).toBeTruthy();

    // В режиме initialPrintKind="label" доступен селектор шаблона этикетки и кнопка «Печатать этикетки (2 шт.)»
    expect(within(dialog).getByText(/Шаблон этикетки \(штрихкод \/ IMEI\)/i)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Печатать этикетки \(2 шт\.\)/i })).toBeTruthy();

    // Переключаем на «Ценник + этикетка» — отображаются и «Шаблон ценника», и «Шаблон этикетки»
    const targetKind = within(dialog).getByTestId('batch-print-target-kind');
    await user.click(within(targetKind).getByText('Ценник + этикетка'));

    expect(within(dialog).getByText('Шаблон ценника')).toBeTruthy();
    expect(within(dialog).getByText(/Шаблон этикетки \(штрихкод \/ IMEI\)/i)).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: /Печатать комплекты \(2 шт\.\)/i }),
    ).toBeTruthy();
  });
});
