import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Fuse from 'fuse.js';
import type React from 'react';
import { parseWarrantyMonthsFromComment } from '../../src/api/pos';
import { inferProductCatalogAttributes } from '../../src/api/stock';
import type { CategoryRecord, StaffProfile, StockRow } from '../../src/api/types';
import { QuickCreateModelModal } from '../../src/components/stock/QuickCreateModelModal';
import { QuickCreateProductModal } from '../../src/components/stock/QuickCreateProductModal';
import { buildAvitoTitle } from '../../src/features/marketing/avitoXmlGenerator';
import { extractDeviceSpecs } from '../../src/features/marketing/marketingConfig';
import {
  extractBaseDeviceModel,
  isPrimaryDeviceForCrossSell,
} from '../../src/features/pos/CrossSellChips';
import { resolveBestCategoryForDevice } from '../../src/features/stock/tacDatabase';
import {
  createCatalogFuse,
  searchCatalogEntriesWithHint,
  type SearchableCatalogEntry,
} from '../../src/utils/search';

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

const OWNER_STAFF: StaffProfile = {
  id: 'owner-pass3',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const CATEGORIES: CategoryRecord[] = [
  { id: 'cat-phones', name: 'Смартфоны Apple', parentId: null, sort: 1, isDevice: true, isUsed: false },
  { id: 'cat-used', name: 'Б/У Смартфоны', parentId: null, sort: 2, isDevice: true, isUsed: false },
  { id: 'cat-acc', name: 'Чехлы и защитные стекла', parentId: null, sort: 3, isDevice: false, isUsed: false },
];

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('Polish Pass #3: Zero Cyrillic RegExp Boundary Bugs, Marketing/CrossSell RU, & Catalog EAN Guard', () => {
  it('enforces zero broken ECMAScript ASCII \\b or \\w boundaries adjacent to Cyrillic across entire src/', () => {
    const srcRoot = path.resolve(__dirname, '../../src');
    const files = collectTsFiles(srcRoot);
    const brokenRegexRe = /\\b(?:\(\?:|\()?[а-яА-ЯёЁ][^/\n]*|[а-яА-ЯёЁ][^/\n|]*?\\b|[а-яА-ЯёЁ]\\w/;
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(srcRoot, file);
      const lines = fs.readFileSync(file, 'utf-8').split('\n');
      lines.forEach((line, i) => {
        if (brokenRegexRe.test(line)) {
          violations.push(`${rel}:${i + 1}: ${line.trim()}`);
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it('CrossSellChips: accurately classifies Russian categories and strips Russian storage/color/condition tokens', () => {
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Смартфон Xiaomi 14T',
        kind: 'product',
        categoryName: 'Смартфоны',
      }),
    ).toBe(true);

    // Аксессуарная категория на русском должна надёжно исключаться даже без ключевого слова в самом имени
    expect(
      isPrimaryDeviceForCrossSell({
        name: 'Pitaka MagEZ Aramid iPhone 16 Pro',
        kind: 'product',
        categoryName: 'Чехлы',
      }),
    ).toBe(false);

    expect(
      extractBaseDeviceModel('Смартфон Apple iPhone 15 Pro 256 ГБ Синий титан (Б/У)'),
    ).toBe('iPhone 15 Pro');
  });

  it('Marketing (Avito XML & Telegram): extracts Russian ГБ/ТБ capacities and Russian colors without duplicating bilingual titles', () => {
    const specsBlue = extractDeviceSpecs({
      model: 'iPhone 15 Pro Max 256 ГБ Синий титан',
      memory: '',
      color: '',
    });
    expect(specsBlue.avitoMemorySize).toBe('256 ГБ');
    expect(specsBlue.avitoColor).toBe('Синий');

    const specsDesert = extractDeviceSpecs({
      model: 'iPhone 16 Pro 1 ТБ Пустынный титан',
      memory: '',
      color: '',
    });
    expect(specsDesert.avitoMemorySize).toBe('1 ТБ');
    expect(specsDesert.avitoColor).toBe('Золотой');

    const fakeRow = {
      model: 'iPhone 15 Pro Max 256 ГБ Синий титан',
      memory: '256GB',
      color: 'Blue Titanium',
    } as StockRow;
    expect(buildAvitoTitle(fakeRow)).toBe('iPhone 15 Pro Max 256 ГБ Синий титан');
  });

  it('stock/pos/tacDatabase Russian boundaries: parses Яндекс brand, 1 г. warranty, and Б/У category names', () => {
    const yandexAttrs = inferProductCatalogAttributes('Умная колонка Яндекс Станция Миди');
    expect(yandexAttrs.brand).toBe('Яндекс');

    const phoneAttrs = inferProductCatalogAttributes('iPhone 16 Pro 256 ГБ');
    expect(phoneAttrs.model).toBe('iPhone 16 Pro');

    expect(parseWarrantyMonthsFromComment('Гарантия 1 г.')).toBe(12);
    expect(parseWarrantyMonthsFromComment('Гарантия 2 г')).toBe(24);

    // Категория «Б/У Смартфоны» с isUsed=false в БД должна определяться по русскому слову «Б/У»
    const usedCatId = resolveBestCategoryForDevice({
      brand: 'Apple',
      modelName: 'iPhone 15 Pro',
      condition: 'used',
      categories: CATEGORIES,
    });
    expect(usedCatId).toBe('cat-used');
  });

  it('POS live catalog search matches UPC-A <-> EAN-13, Russian ЙЦУКЕН Apple box serials, and Cyrillic С/Н: prefixes', () => {
    const items: SearchableCatalogEntry[] = [
      {
        key: 'p-11',
        name: 'Apple iPhone 11 128GB White',
        sku: 'MHDJ3RU/A',
        barcode: '0194252099469',
        categoryName: 'Смартфоны Apple',
        imeis: ['350588700737117', 'DX3FRDHNN73F'],
        imeisText: '350588700737117 DX3FRDHNN73F',
      },
    ];
    const fuse: Fuse<SearchableCatalogEntry> = createCatalogFuse(items);

    // 12-значный UPC коробки против 13-значного EAN-13
    expect(searchCatalogEntriesWithHint(items, fuse, '194252099469').items).toHaveLength(1);
    // Скан коробочного S+Serial на русской раскладке ЙЦУКЕН
    expect(searchCatalogEntriesWithHint(items, fuse, 'ЫВЧ3АКВРТТ73А').items).toHaveLength(1);
    // Русский текстовый префикс С/Н:
    expect(searchCatalogEntriesWithHint(items, fuse, 'С/Н: DX3FRDHNN73F').items).toHaveLength(1);
    // Скан Apple 1P MPN на русской раскладке
    expect(searchCatalogEntriesWithHint(items, fuse, '1ЗЬРВО3КГ.Ф').items).toHaveLength(1);
  });

  it('QuickCreateModelModal & QuickCreateProductModal: disables serial tracking for accessories with iPhone in title and guards model EAN field from unit IMEIs/EIDs', async () => {
    renderWithProviders(
      <QuickCreateModelModal
        opened
        initialName="Защитное стекло Remax iPhone 16 Pro Max"
        categories={CATEGORIES}
        staff={OWNER_STAFF}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    );

    const serialSwitch = (await screen.findByRole('switch')) as HTMLInputElement;
    expect(serialSwitch.checked).toBe(false);

    renderWithProviders(
      <QuickCreateProductModal
        opened
        initialName="Apple iPhone 11 128GB White"
        categories={CATEGORIES}
        staff={OWNER_STAFF}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    );

    const eanInput = (await screen.findByPlaceholderText(
      'Для быстрого сканирования коробки на кассе',
    )) as HTMLInputElement;

    // 1. Случайный скан 32-значного EID блокируется
    fireEvent.change(eanInput, { target: { value: '89049032005008882600058714448546' } });
    expect(eanInput.value).toBe('');

    // 2. Случайный скан индивидуального 15-значного IMEI устройства блокируется в общем поле модели
    fireEvent.change(eanInput, { target: { value: '350588700564529' } });
    expect(eanInput.value).toBe('');

    // 3. Скан коробочного EAN-13 или Apple 1P MPN на русской раскладке принимается и нормализуется
    fireEvent.change(eanInput, { target: { value: '1ЗЬРВО3КГ.Ф' } });
    expect(eanInput.value).toBe('MHDJ3RU/A');

    fireEvent.change(eanInput, { target: { value: '0194252099469' } });
    expect(eanInput.value).toBe('0194252099469');
  });
});
