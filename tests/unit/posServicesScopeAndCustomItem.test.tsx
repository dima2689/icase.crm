import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SERVICES_PRESETS,
  inferDefaultServiceScope,
  isServiceVisibleInPos,
  isServiceVisibleInRepairs,
  loadServicesCatalog,
  saveServicesCatalog,
  SERVICES_CATALOG_STORAGE_KEY,
  upsertServiceItem,
} from '../../src/services/servicesCatalog';
import { CustomItemSchema } from '../../src/validators/sale.schema';

describe('Изоляция услуг Кассы и Ремонтов + произвольная услуга POS', () => {
  beforeEach(() => {
    window.localStorage.removeItem(SERVICES_CATALOG_STORAGE_KEY);
  });

  it('услуги ремонта («Ремонт и диагностика» и ремонтные работы) никогда не попадают в Кассу', () => {
    saveServicesCatalog([...DEFAULT_SERVICES_PRESETS], true);
    upsertServiceItem({
      name: 'Замена дисплея iPhone 15 Pro',
      category: 'Ремонт и диагностика',
      price: 18500,
      isPinned: true,
      isActive: true,
    });
    upsertServiceItem({
      name: 'Замена АКБ iPhone 14',
      category: 'Прочее',
      price: 4500,
      isPinned: true,
      isActive: true,
    });

    const all = loadServicesCatalog();
    const posList = all.filter(isServiceVisibleInPos);
    const repairList = all.filter(isServiceVisibleInRepairs);

    // В кассе строго кассовые услуги
    expect(posList.some((s) => s.name.includes('Наклейка защитного стекла'))).toBe(true);
    expect(posList.some((s) => s.name.includes('Чистка сеточек'))).toBe(true);
    expect(posList.some((s) => s.name.includes('Установка приложений'))).toBe(true);

    // В кассе НЕТ ремонтных услуг
    expect(posList.some((s) => s.name.includes('Замена дисплея'))).toBe(false);
    expect(posList.some((s) => s.name.includes('Замена АКБ'))).toBe(false);
    expect(posList.some((s) => s.name.includes('Диагностика устройства'))).toBe(false);

    // В ремонтах есть ремонтные услуги
    expect(repairList.some((s) => s.name.includes('Замена дисплея'))).toBe(true);
    expect(repairList.some((s) => s.name.includes('Замена АКБ'))).toBe(true);
    expect(repairList.some((s) => s.name.includes('Диагностика устройства'))).toBe(true);
  });

  it('переключение scope без правки кода мгновенно меняет видимость услуги в Кассе и Ремонтах', () => {
    const { item } = upsertServiceItem({
      name: 'Ультразвуковая чистка после влаги',
      category: 'Ремонт и диагностика',
      scope: 'repair',
      price: 3000,
      isActive: true,
    });
    expect(isServiceVisibleInPos(item)).toBe(false);
    expect(isServiceVisibleInRepairs(item)).toBe(true);

    // Владелец переключил область видимости на «Везде»
    const { item: updated } = upsertServiceItem({
      ...item,
      scope: 'both',
    });
    expect(isServiceVisibleInPos(updated)).toBe(true);
    expect(isServiceVisibleInRepairs(updated)).toBe(true);
  });

  it('inferDefaultServiceScope корректно разводит кассовые и ремонтные услуги', () => {
    expect(inferDefaultServiceScope('Плёнки и стёкла', 'Поклейка стекла')).toBe('pos');
    expect(inferDefaultServiceScope('Настройка и ПО', 'Установка приложений')).toBe('pos');
    expect(inferDefaultServiceScope('Прочее', 'Чистка сеточек динамика')).toBe('pos');
    expect(inferDefaultServiceScope('Ремонт и диагностика', 'Любая работа')).toBe('repair');
    expect(inferDefaultServiceScope('Прочее', 'Пайка контроллера питания')).toBe('repair');
  });

  it('CustomItemSchema валидирует произвольную услугу в кассе (0 ₽, > 0 ₽, комментарий)', () => {
    const paid = CustomItemSchema.safeParse({
      customKind: 'service',
      name: 'Чистка сеточек динамика',
      price: 500,
      qty: 1,
      comment: 'iPhone 15 Pro',
    });
    expect(paid.success).toBe(true);
    if (paid.success) {
      expect(paid.data.name).toBe('Чистка сеточек динамика');
      expect(paid.data.price).toBe(500);
      expect(paid.data.comment).toBe('iPhone 15 Pro');
    }

    const freeGift = CustomItemSchema.safeParse({
      customKind: 'service',
      name: 'Поклейка стекла в подарок',
      price: 0,
      qty: 1,
    });
    expect(freeGift.success).toBe(true);
  });
});
