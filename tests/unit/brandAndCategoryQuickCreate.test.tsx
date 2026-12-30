import React from 'react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CategoryRecord, StaffProfile, StorePoint, WarehouseRecord } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import { PosQuickReceiveModal } from '../../src/components/pos/PosQuickReceiveModal';
import { BulkReceivingModal } from '../../src/components/stock/BulkReceivingModal';
import { QuickCreateModelModal } from '../../src/components/stock/QuickCreateModelModal';
import { loadModuleConfig, moduleConfigSlot } from '../../src/core/config';
import { CreateRepairModal } from '../../src/pages/repairs/CreateRepairModal';

const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
const createdRepairs: Array<Record<string, unknown>> = [];

vi.mock('../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/client')>();
  return {
    ...actual,
    resolveAllowedColumns: vi.fn(async () => ({
      products: actual.SAFE_PRODUCT_COLUMNS,
      units: actual.SAFE_UNIT_COLUMNS,
    })),
    supabase: {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      },
      from: vi.fn((table: string) => {
        const chain: Record<string, unknown> = {};
        let inserted: Record<string, unknown> | null = null;
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.ilike = () => chain;
        chain.or = () => chain;
        chain.in = () => chain;
        chain.order = () => chain;
        chain.range = () => chain;
        chain.limit = () => chain;
        chain.maybeSingle = () => chain;
        chain.single = () => chain;
        chain.insert = (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
          const item = Array.isArray(payload) ? payload[0] : payload;
          inserted = { id: `${table}-created-1`, ...item };
          if (table === 'repairs') {
            createdRepairs.push(inserted);
          }
          return chain;
        };
        chain.then = (onFulfilled?: (v: unknown) => unknown) => {
          if (inserted) {
            return Promise.resolve({ data: inserted, error: null }).then(onFulfilled);
          }
          return Promise.resolve({ data: [], error: null }).then(onFulfilled);
        };
        return chain;
      }),
      rpc: vi.fn(async (fn: string, args?: Record<string, unknown>) => {
        rpcCalls.push({ fn, args: args ?? {} });
        if (fn === 'ensure_catalog_category') {
          const name = String(args?.p_name ?? 'Новая категория').trim();
          return {
            data: {
              id: `cat-uuid-${name.toLowerCase().replace(/\s+/g, '-')}`,
              name,
              parent_id: null,
              is_device: Boolean(args?.p_is_device),
              is_used: Boolean(args?.p_is_used),
            },
            error: null,
          };
        }
        return { data: [], error: null };
      }),
    },
  };
});

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner-bc',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'pt-soyuz',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const STORE_SOYUZ: StorePoint = {
  id: 'pt-soyuz',
  name: 'ТЦ Союз',
  address: 'пр. Циолковского, 76А',
  phone: '+7 (986) 152-52-52',
  cashWh: 'wh-soyuz-cash',
  serviceWh: 'wh-soyuz-svc',
  singleShop: false,
  sort: 1,
  isActive: true,
};

const WAREHOUSES: WarehouseRecord[] = [
  {
    id: 'wh-soyuz-cash',
    name: 'Витрина ТЦ Союз',
    kind: 'retail',
    address: 'пр. Циолковского, 76А',
    pointId: 'pt-soyuz',
    pointName: 'ТЦ Союз',
    isActive: true,
    zone: 'retail',
  },
];

const INITIAL_CATEGORIES: CategoryRecord[] = [
  { id: 'cat-phones', name: 'Смартфоны', parentId: null, isDevice: true, isUsed: false },
  { id: 'cat-cases', name: 'Чехлы', parentId: null, isDevice: false, isUsed: false },
];

function renderWithCrmProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <Notifications />
        <PermissionsProvider staff={OWNER_STAFF}>{ui}</PermissionsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

describe('Поисковые поля Категории и Бренда с мгновенным добавлением (Приёмка, Ремонт, Касса)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    moduleConfigSlot.clear();
    rpcCalls.length = 0;
    createdRepairs.length = 0;
  });

  afterEach(() => {
    cleanup();
  });

  it('1. Приём в ремонт (CreateRepairModal): поиск существующих и плашки «+ Добавить новую категорию» / «+ Добавить новый бренд» с сохранением в справочник', async () => {
    renderWithCrmProviders(
      <CreateRepairModal
        opened
        onClose={() => {}}
        staff={OWNER_STAFF}
        currentStore={STORE_SOYUZ}
      />,
    );

    const catInput = (await screen.findByTestId('repair-category-select')) as HTMLInputElement;
    const brandInput = (await screen.findByTestId('repair-brand-select')) as HTMLInputElement;

    // По умолчанию поля пустые и работают как поисковик + ввод
    expect(catInput.value).toBe('');
    expect(brandInput.value).toBe('');

    // Вводим новую категорию «Кофемашины» -> появляется плашка «+ Добавить новую категорию «Кофемашины»»
    fireEvent.focus(catInput);
    fireEvent.change(catInput, { target: { value: 'Кофемашины' } });

    const createCatOption = await screen.findByTestId('repair-category-select-create-option');
    expect(createCatOption.textContent).toContain('+ Добавить новую категорию «Кофемашины»');
    fireEvent.click(createCatOption);

    expect(catInput.value).toBe('Кофемашины');

    // Вводим новый бренд «DeLonghi» -> появляется плашка «+ Добавить новый бренд «DeLonghi»»
    fireEvent.focus(brandInput);
    fireEvent.change(brandInput, { target: { value: 'DeLonghi' } });

    const createBrandOption = await screen.findByTestId('repair-brand-select-create-option');
    expect(createBrandOption.textContent).toContain('+ Добавить новый бренд «DeLonghi»');
    fireEvent.click(createBrandOption);

    expect(brandInput.value).toBe('DeLonghi');

    // Оба новых значения сохранены в единую конфигурацию CRM (доступны при следующих приёмках и в Настройках)
    const savedCfg = loadModuleConfig();
    expect(
      savedCfg.repairs.dictionaries.deviceCategories.some((c) => c.label === 'Кофемашины'),
    ).toBe(true);
    expect(savedCfg.repairs.dictionaries.brands.some((b) => b.label === 'DeLonghi')).toBe(true);
    expect(savedCfg.stock.dictionaries.brands.some((b) => b.label === 'DeLonghi')).toBe(true);
  });

  it('2. Приёмка товара на склад (BulkReceivingModal): находит похожие варианты в списке, а при отсутствии создаёт категорию в БД (ensure_catalog_category) и бренд в 1 клик', async () => {
    renderWithCrmProviders(
      <BulkReceivingModal
        opened
        onClose={() => {}}
        staff={OWNER_STAFF}
        currentStore={STORE_SOYUZ}
        defaultWarehouseId="wh-soyuz-cash"
        warehouses={WAREHOUSES}
        categories={INITIAL_CATEGORIES}
        suppliers={[]}
        existingProducts={[]}
        existingRows={[]}
        activeImeis={[]}
      />,
    );

    const catInput = (await screen.findByTestId('receive-category-select')) as HTMLInputElement;
    const brandInput = (await screen.findByTestId('receive-brand-select')) as HTMLInputElement;

    // 1) При вводе «Смарт» находит существующую категорию «Смартфоны» в выпадающем списке
    fireEvent.focus(catInput);
    fireEvent.change(catInput, { target: { value: 'Смарт' } });
    expect(await screen.findByText('Смартфоны')).toBeTruthy();

    // 2) При вводе несуществующей категории «Умные очки» показывает плашку и создаёт запись в БД
    fireEvent.change(catInput, { target: { value: 'Умные очки' } });
    const addCatBanner = await screen.findByTestId('receive-category-select-create-option');
    expect(addCatBanner.textContent).toContain('+ Добавить новую категорию «Умные очки»');
    fireEvent.click(addCatBanner);

    await waitFor(() => {
      expect(rpcCalls.some((c) => c.fn === 'ensure_catalog_category')).toBe(true);
    });
    expect(catInput.value).toBe('Умные очки');

    // 3) Вводим новый бренд «Ray-Ban» -> плашка «+ Добавить новый бренд «Ray-Ban»» -> мгновенный выбор
    fireEvent.focus(brandInput);
    fireEvent.change(brandInput, { target: { value: 'Ray-Ban' } });
    const addBrandBanner = await screen.findByTestId('receive-brand-select-create-option');
    expect(addBrandBanner.textContent).toContain('+ Добавить новый бренд «Ray-Ban»');
    fireEvent.click(addBrandBanner);

    expect(brandInput.value).toBe('Ray-Ban');
    expect(loadModuleConfig().stock.dictionaries.brands.some((b) => b.label === 'Ray-Ban')).toBe(
      true,
    );
  });

  it('3. Быстрая приёмка из кассы (PosQuickReceiveModal) и создание модели (QuickCreateModelModal) поддерживают создание категории и бренда по клику и клавише Enter', async () => {
    renderWithCrmProviders(
      <PosQuickReceiveModal
        opened
        onClose={() => {}}
        staff={OWNER_STAFF}
        currentStore={STORE_SOYUZ}
        currentShift={null}
        catalogItems={[]}
        canSellImmediately={false}
        onCompletedAddToCart={() => {}}
        onCompletedInstantSale={async () => {}}
      />,
    );

    const posCatInput = (await screen.findByTestId(
      'pos-quick-receive-category-select',
    )) as HTMLInputElement;
    const posBrandInput = (await screen.findByTestId(
      'pos-quick-receive-brand-select',
    )) as HTMLInputElement;

    // Создание нового бренда нажатием Enter без лишних кликов мышью
    fireEvent.focus(posBrandInput);
    fireEvent.change(posBrandInput, { target: { value: 'CMF by Nothing' } });
    expect(
      (await screen.findByTestId('pos-quick-receive-brand-select-create-option')).textContent,
    ).toContain('+ Добавить новый бренд «CMF by Nothing»');
    fireEvent.keyDown(posBrandInput, { key: 'Enter', code: 'Enter' });
    expect(posBrandInput.value).toBe('CMF by Nothing');

    // Создание новой категории из экспресс-приёмки кассы
    fireEvent.focus(posCatInput);
    fireEvent.change(posCatInput, { target: { value: 'Экшн-камеры' } });
    const posCatCreate = await screen.findByTestId(
      'pos-quick-receive-category-select-create-option',
    );
    expect(posCatCreate.textContent).toContain('+ Добавить новую категорию «Экшн-камеры»');
    fireEvent.click(posCatCreate);

    await waitFor(() => {
      expect(posCatInput.value).toBe('Экшн-камеры');
    });

    cleanup();

    // Проверка QuickCreateModelModal
    renderWithCrmProviders(
      <QuickCreateModelModal
        opened
        initialName="Insta360 X4"
        categories={INITIAL_CATEGORIES}
        staff={OWNER_STAFF}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );

    const qcmBrandInput = (await screen.findByTestId(
      'quick-create-model-brand',
    )) as HTMLInputElement;
    fireEvent.focus(qcmBrandInput);
    fireEvent.change(qcmBrandInput, { target: { value: 'Insta360' } });
    const qcmBrandCreate = await screen.findByTestId('quick-create-model-brand-create-option');
    expect(qcmBrandCreate.textContent).toContain('+ Добавить новый бренд «Insta360»');
    fireEvent.click(qcmBrandCreate);
    expect(qcmBrandInput.value).toBe('Insta360');
  });
});
