import { describe, expect, it } from 'vitest';
import { Workbook } from 'exceljs';
import { parsePriceFile } from '../../src/features/stock/priceImportParser';
import { CustomItemSchema } from '../../src/validators/sale.schema';
import { OpenShiftSchema } from '../../src/validators/shift.schema';
import { StaffCreateSchema } from '../../src/validators/settings.schema';
import {
  createDefaultCrmModuleConfig,
  CrmModuleConfigSchema,
  PricedDictionaryItemSchema,
} from '../../src/core/config/moduleConfig';

describe('Совместимость обновлённых библиотек с документами CRM', () => {
  it('сохраняет числовой ввод, начальные значения и ошибки кассы', () => {
    expect(CustomItemSchema.parse({ name: ' Работа ', price: '123.45', qty: '1' })).toEqual({
      name: 'Работа', price: 123.45, qty: 1, customKind: 'service', trackSerial: false,
    });
    expect(OpenShiftSchema.parse({ openCash: '100' })).toEqual({ openCash: 100, note: '' });
    const invalid = CustomItemSchema.safeParse({ name: 'Работа', price: 'нет', qty: '0' });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.error.issues.map(issue => [issue.path[0], issue.message])).toEqual([
        ['price', 'Укажите цену'],
        ['qty', 'Количество должно быть не меньше 1'],
      ]);
    }
  });

  it('не пропускает сотрудника без выбранной роли', () => {
    const parsed = StaffCreateSchema.safeParse({
      fullName: 'Тест CRM', email: 'qa@ci.icase.test', mode: 'invite', password: '', pointId: '', phone: '',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues).toContainEqual(
      expect.objectContaining({ path: ['role'], message: 'Выберите роль сотрудника' }),
    );
  });

  it('сохраняет конфигурацию и нормализует старый справочник услуг', () => {
    const config = createDefaultCrmModuleConfig();
    expect(CrmModuleConfigSchema.parse(JSON.parse(JSON.stringify(config)))).toEqual(config);
    expect(PricedDictionaryItemSchema.parse({ id: 'qa', name: ' Услуга ', defaultPrice: 70 }))
      .toMatchObject({ label: 'Услуга', name: 'Услуга', price: 70, defaultPrice: 70 });
  });

  it('читает сохранённый XLSX через импорт прайс-листа с повторяющимися колонками', async () => {
    const book = new Workbook();
    const sheet = book.addWorksheet('Прайс');
    sheet.addRow(['Модель', 'Цена', 'Цена']);
    sheet.addRow(['Тестовый товар', 123.45, 70]);
    const data = await book.xlsx.writeBuffer();
    const file = new File([], 'прайс.xlsx');
    Object.defineProperty(file, 'arrayBuffer', { value: async () => data });
    const result = await parsePriceFile(file);
    expect(result.fileType).toBe('xlsx');
    expect(result.headers).toEqual(['Модель', 'Цена', 'Цена (2)']);
    expect(result.rows).toEqual([{ Модель: 'Тестовый товар', Цена: '123.45', 'Цена (2)': '70' }]);
  });
});
