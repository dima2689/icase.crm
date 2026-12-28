import React from 'react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfile, StockRow, StorePoint } from '../../src/api/types';
import {
  addModuleCustomField,
  addModuleDictionaryItem,
  appendCustomFieldsToText,
  extractCustomFieldsFromText,
  loadModuleConfig,
  MODULE_CONFIG_STORAGE_KEY,
  moduleConfigSlot,
  setModuleToggle,
} from '../../src/core/config';
import { CreatableSelect } from '../../src/core/ui';
import { WriteOffModal } from '../../src/features/stock/WriteOffModal';
import { CreateRepairModal } from '../../src/pages/repairs/CreateRepairModal';
import { ModuleBuilderSettingsTab } from '../../src/pages/settings/ModuleBuilderSettingsTab';
import {
  applyCrmBackup,
  buildCrmBackupPayload,
  parseAndValidateBackup,
} from '../../src/services/configBackupService';
import { resolveExpenseCategoryMeta } from '../../src/services/cashOutService';

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner-ext',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const SELLER_STAFF: StaffProfile = {
  id: 'staff-seller-ext',
  email: 'seller@icase52.ru',
  fullName: 'Анна Кассир',
  role: 'seller',
  pointId: 'loc-main',
  phone: '+7 (986) 152-00-11',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const TEST_STORE: StorePoint = {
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

const MOCK_STOCK_ROW: StockRow = {
  rowId: 'row-ext-1',
  productId: 'prod-ext-1',
  unitId: null,
  isSerialized: false,
  model: 'Чехол Silicone Case iPhone 16 Pro',
  categoryId: 'cat-acc',
  categoryName: 'Аксессуары',
  brand: 'Apple',
  memory: '',
  color: 'Ultramarine',
  sku: 'CASE-16P-ULT',
  barcode: '',
  imei: '',
  imei2: '',
  serialNo: '',
  codeDisplay: 'CASE-16P-ULT',
  conditionKind: 'new',
  conditionLabel: 'Новый',
  rawCondition: 'Новый',
  batteryHealth: null,
  kit: '',
  diagnostics: '',
  note: '',
  warehouseId: 'wh-cash',
  warehouseName: 'Витрина ТЦ Союз',
  pointId: 'loc-main',
  pointName: 'ТЦ Союз',
  status: 'in_stock',
  qty: 4,
  price: 2500,
  oldPrice: null,
  cost: 900,
  margin: 1600,
  createdAt: '2026-12-27T10:00:00.000Z',
  originRef: '',
};

function renderWithProviders(element: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    React.createElement(
      QueryClientProvider,
      { client: qc },
      React.createElement(MantineProvider, null, element),
    ),
  );
}

describe('Расширяемые справочники, произвольные услуги в «Ремонтах» и Конструктор разделов (/settings)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    moduleConfigSlot.clear();
  });

  it('1. Добавляет произвольные услуги с ценой и свою неисправность в CreateRepairModal, сохраняет услугу в crm_module_config_v1 и пересчитывает сумму без циклов ререндеров', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error');
    let parentRenders = 0;

    function TrackedRepairModal() {
      parentRenders += 1;
      return React.createElement(CreateRepairModal, {
        opened: true,
        onClose: vi.fn(),
        staff: OWNER_STAFF,
        currentStore: TEST_STORE,
      });
    }

    renderWithProviders(React.createElement(TrackedRepairModal));

    // Открываем инлайн-форму «+ Произвольная услуга»
    fireEvent.click(await screen.findByTestId('repair-add-arbitrary-service-toggle'));
    expect(screen.getByTestId('repair-arbitrary-service-form')).toBeTruthy();

    const saveCheckbox = screen.getByTestId('repair-arbitrary-service-save') as HTMLInputElement;
    expect(saveCheckbox.checked).toBe(true);

    // 1-я произвольная услуга: «Реболл аудиокодека» за 5 500 ₽
    fireEvent.change(screen.getByTestId('repair-arbitrary-service-name'), {
      target: { value: 'Реболл аудиокодека' },
    });
    fireEvent.change(screen.getByTestId('repair-arbitrary-service-price'), {
      target: { value: '5500' },
    });
    fireEvent.click(screen.getByTestId('repair-arbitrary-service-submit'));

    // 2-я произвольная услуга (без сохранения в справочник): «Восстановление пятаков FPC» за 2 400 ₽
    fireEvent.click(screen.getByTestId('repair-add-arbitrary-service-toggle'));
    fireEvent.click(screen.getByTestId('repair-arbitrary-service-save'));
    fireEvent.change(screen.getByTestId('repair-arbitrary-service-name'), {
      target: { value: 'Восстановление пятаков FPC' },
    });
    fireEvent.change(screen.getByTestId('repair-arbitrary-service-price'), {
      target: { value: '2400' },
    });
    fireEvent.click(screen.getByTestId('repair-arbitrary-service-submit'));

    // Проверяем отображение обеих строк и автоматический пересчёт итога (5500 + 2400 = 7 900 ₽)
    await waitFor(() => {
      const remaining = screen.getByTestId('repair-intake-remaining-due');
      expect(remaining.textContent?.replace(/\s+/g, ' ')).toContain('7 900');
    });

    // Проверяем сохранение 1-й услуги в справочник crm_module_config_v1 и отсутствие 2-й
    const savedServices = loadModuleConfig().repairs.dictionaries.services;
    expect(
      savedServices.some((s) => s.label === 'Реболл аудиокодека' && s.price === 5500),
    ).toBe(true);
    expect(
      savedServices.some((s) => s.label === 'Восстановление пятаков FPC'),
    ).toBe(false);

    // Редактируем цену добавленной услуги на лету: 5500 -> 6000 => итог 8 400 ₽
    const linePriceInput = screen.getByLabelText('Цена услуги Реболл аудиокодека') as HTMLInputElement;
    fireEvent.change(linePriceInput, { target: { value: '6000' } });
    await waitFor(() => {
      const remaining = screen.getByTestId('repair-intake-remaining-due');
      expect(remaining.textContent?.replace(/\s+/g, ' ')).toContain('8 400');
    });

    // Удаляем 2-ю услугу => итог 6 000 ₽
    fireEvent.click(screen.getByLabelText('Удалить услугу Восстановление пятаков FPC'));
    await waitFor(() => {
      const remaining = screen.getByTestId('repair-intake-remaining-due');
      expect(remaining.textContent?.replace(/\s+/g, ' ')).toContain('6 000');
    });

    // Добавляем свою неисправность через чипс «+ Своя»
    fireEvent.click(screen.getByTestId('repair-add-fault-chip-btn'));
    fireEvent.change(screen.getByTestId('repair-custom-fault-input'), {
      target: { value: 'Обрыв шлейфа LiDAR' },
    });
    fireEvent.click(screen.getByTestId('repair-custom-fault-confirm'));

    const problemTextarea = screen.getByPlaceholderText(
      /Выберите чипсы выше или допишите детали/i,
    ) as HTMLTextAreaElement;
    expect(problemTextarea.value).toContain('Обрыв шлейфа LiDAR');
    expect(
      loadModuleConfig().repairs.dictionaries.faultChips.some(
        (f) => f.label === 'Обрыв шлейфа LiDAR',
      ),
    ).toBe(true);

    // Ни одного цикла ререндеров
    const loopWarnings = consoleErrorSpy.mock.calls.filter((args) =>
      args.some((a) => String(a).includes('Maximum update depth exceeded')),
    );
    expect(loopWarnings).toEqual([]);
    expect(parentRenders).toBeLessThanOrEqual(3);
    consoleErrorSpy.mockRestore();
  });

  it('2. CreatableSelect и EditableChipGroup создают новые варианты на лету (цвет, причина списания, категория расхода) и сохраняют в crm_module_config_v1', async () => {
    function ColorHarness() {
      const [val, setVal] = React.useState<string | null>('');
      const cfg = loadModuleConfig();
      return React.createElement(CreatableSelect, {
        label: 'Цвет устройства',
        data: cfg.stock.dictionaries.colors.map((c) => c.label),
        value: val,
        'data-testid': 'test-color-creatable',
        onChange: setVal,
        onCreateOption: (newColor: string) => {
          addModuleDictionaryItem('stock', 'colors', newColor);
        },
      });
    }

    const view = renderWithProviders(React.createElement(ColorHarness));
    const colorInput = screen.getByTestId('test-color-creatable') as HTMLInputElement;
    fireEvent.focus(colorInput);
    fireEvent.change(colorInput, { target: { value: 'Cosmic Emerald' } });

    const createOptionBtn = await screen.findByTestId('test-color-creatable-create-option');
    expect(createOptionBtn.textContent).toContain('+ Добавить «Cosmic Emerald»');
    fireEvent.click(createOptionBtn);

    expect(colorInput.value).toBe('Cosmic Emerald');
    expect(
      loadModuleConfig().stock.dictionaries.colors.some((c) => c.label === 'Cosmic Emerald'),
    ).toBe(true);
    expect(window.localStorage.getItem(MODULE_CONFIG_STORAGE_KEY)).toContain('Cosmic Emerald');
    view.unmount();

    // Проверяем добавление собственной причины списания прямо в WriteOffModal через «+ Своя»
    renderWithProviders(
      React.createElement(WriteOffModal, {
        rows: [MOCK_STOCK_ROW],
        opened: true,
        onClose: vi.fn(),
        staff: OWNER_STAFF,
        currentStore: TEST_STORE,
      }),
    );

    fireEvent.click(await screen.findByTestId('writeoff-reason-chips-add-btn'));
    fireEvent.change(screen.getByTestId('writeoff-reason-chips-input'), {
      target: { value: 'Витринный демо-образец' },
    });
    fireEvent.click(screen.getByTestId('writeoff-reason-chips-confirm'));

    expect(
      loadModuleConfig().stock.dictionaries.writeOffReasons.some(
        (r) => r.label === 'Витринный демо-образец',
      ),
    ).toBe(true);

    // Проверяем маппинг произвольной категории расхода кассы без поломки встроенных ключей
    expect(resolveExpenseCategoryMeta('Пакеты/расходники')).toEqual({
      key: 'consumables',
      label: 'Расходники / пакеты',
    });
    expect(resolveExpenseCategoryMeta('Аренда терминала эквайринга')).toEqual({
      key: 'other',
      label: 'Аренда терминала эквайринга',
    });
  });

  it('3. Конструктор разделов соблюдает RBAC (canManageSettings), скрывает/показывает блоки тумблерами, сериализует произвольные поля и проходит round-trip через configBackupService', async () => {
    // 3a. RBAC: кассир без canManageSettings видит запрет редактирования
    const sellerView = renderWithProviders(
      React.createElement(ModuleBuilderSettingsTab, { staff: SELLER_STAFF }),
    );
    expect(screen.getByTestId('module-builder-rbac-denied')).toBeTruthy();
    expect(screen.queryByTestId('module-builder-settings-tab')).toBeNull();
    sellerView.unmount();

    // 3b. Владелец видит полный конструктор разделов и добавляет услугу + произвольное поле
    const ownerView = renderWithProviders(
      React.createElement(ModuleBuilderSettingsTab, { staff: OWNER_STAFF }),
    );
    expect(screen.getByTestId('module-builder-settings-tab')).toBeTruthy();

    // Отключаем блоки «Комплектация при приёме» и «Обещанный срок готовности» через Switch конструктора
    fireEvent.click(screen.getByTestId('module-toggle-repairs-showKit'));
    fireEvent.click(screen.getByTestId('module-toggle-repairs-showDueDate'));

    expect(loadModuleConfig().repairs.toggles.showKit).toBe(false);
    expect(loadModuleConfig().repairs.toggles.showDueDate).toBe(false);

    // Добавляем произвольное текстовое поле «Номер гарантийной пломбы» через UI конструктора
    fireEvent.click(screen.getByTestId('module-custom-field-open-btn'));
    fireEvent.change(screen.getByTestId('module-custom-field-label'), {
      target: { value: 'Номер гарантийной пломбы' },
    });
    fireEvent.click(screen.getByTestId('module-custom-field-submit'));
    ownerView.unmount();

    const cfgAfterBuilder = loadModuleConfig();
    expect(cfgAfterBuilder.repairs.customFields).toHaveLength(1);
    expect(cfgAfterBuilder.repairs.customFields[0]?.label).toBe('Номер гарантийной пломбы');

    // Проверяем, что в CreateRepairModal отключённые блоки скрыты, а произвольное поле отрендерено
    const modalView = renderWithProviders(
      React.createElement(CreateRepairModal, {
        opened: true,
        onClose: vi.fn(),
        staff: OWNER_STAFF,
        currentStore: TEST_STORE,
      }),
    );
    expect(screen.queryByTestId('repair-kit-section')).toBeNull();
    expect(screen.queryByTestId('repair-due-date-section')).toBeNull();
    expect(screen.getByTestId('repair-custom-fields-block')).toBeTruthy();
    modalView.unmount();

    // 3c. Проверяем round-trip сериализации произвольных полей без поломки существующего текста
    addModuleCustomField('clientsPreorders', {
      label: 'Ник в Telegram',
      type: 'text',
    });
    addModuleCustomField('clientsPreorders', {
      label: 'Корпоративный договор',
      type: 'boolean',
    });
    const clientFieldDefs = loadModuleConfig().clientsPreorders.customFields;
    const serializedNote = appendCustomFieldsToText('Любит доставку курьером', clientFieldDefs, {
      [clientFieldDefs[0]!.id]: '@alex_dzr',
      [clientFieldDefs[1]!.id]: true,
    });
    expect(serializedNote).toBe(
      'Любит доставку курьером [Доп. поля: Ник в Telegram: @alex_dzr; Корпоративный договор: Да]',
    );
    const extractedNote = extractCustomFieldsFromText(serializedNote, clientFieldDefs);
    expect(extractedNote.cleanText).toBe('Любит доставку курьером');
    expect(extractedNote.values[clientFieldDefs[0]!.id]).toBe('@alex_dzr');
    expect(extractedNote.values[clientFieldDefs[1]!.id]).toBe(true);

    // 3d. Полный цикл бэкапа и восстановления (JSON + Telegram payload) через configBackupService
    addModuleDictionaryItem('repairs', 'services', 'Замена контроллера Tristar', {
      price: 4900,
    });
    const backupPayload = buildCrmBackupPayload({ includeSecrets: false });
    expect(backupPayload.sections.moduleConfig).toBeTruthy();

    const parsed = parseAndValidateBackup(JSON.stringify(backupPayload));
    expect(parsed.sectionItems.some((s) => s.key === 'moduleConfig')).toBe(true);

    // Очищаем локальное хранилище и накатываем бэкап в режиме replace
    window.localStorage.clear();
    moduleConfigSlot.clear();
    setModuleToggle('repairs', 'showKit', true);

    const applied = applyCrmBackup(parsed.backup, 'replace');
    expect(applied.appliedSectionsCount).toBeGreaterThan(0);

    const restored = loadModuleConfig();
    expect(restored.repairs.toggles.showKit).toBe(false);
    expect(restored.repairs.toggles.showDueDate).toBe(false);
    expect(
      restored.repairs.dictionaries.services.some(
        (s) => s.label === 'Замена контроллера Tristar' && s.price === 4900,
      ),
    ).toBe(true);
    expect(
      restored.repairs.customFields.some((f) => f.label === 'Номер гарантийной пломбы'),
    ).toBe(true);
  });
});
