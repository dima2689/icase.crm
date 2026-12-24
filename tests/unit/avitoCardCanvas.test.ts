import { describe, expect, it } from 'vitest';
import {
  AVITO_CARD_FORMATS,
  buildAvitoCardFilename,
  extractAvitoConditionBadge,
  extractAvitoSubtitleFromRow,
  formatAvitoBatteryBadge,
  formatAvitoCardPrice,
  wrapLines,
} from '../../src/features/stock/avitoCardCanvas';

describe('avitoCardCanvas: форматирование цены, АКБ, имени файла и перенос строк wrapLines', () => {
  it('поддерживает оба целевых формата холста: avito_4_3 (1200×900) и square_1_1 (1080×1080)', () => {
    expect(AVITO_CARD_FORMATS.avito_4_3).toEqual({
      width: 1200,
      height: 900,
      label: 'Авито (4:3)',
    });
    expect(AVITO_CARD_FORMATS.square_1_1).toEqual({
      width: 1080,
      height: 1080,
      label: 'Квадрат (1:1)',
    });
  });

  it('форматирует цену карточки с разрядами тысяч и символом ₽', () => {
    expect(formatAvitoCardPrice(74990)).toBe('74 990 ₽');
    expect(formatAvitoCardPrice(129990)).toBe('129 990 ₽');
    expect(formatAvitoCardPrice(9500)).toBe('9 500 ₽');
    expect(formatAvitoCardPrice(0)).toBe('По запросу');
    expect(formatAvitoCardPrice(-500)).toBe('По запросу');
  });

  it('скрывает плашку АКБ при пустом значении, нуле или выключенном тумблере', () => {
    expect(formatAvitoBatteryBadge(94, true)).toBe('АКБ 94%');
    expect(formatAvitoBatteryBadge('88', true)).toBe('АКБ 88%');
    expect(formatAvitoBatteryBadge(94, false)).toBeNull();
    expect(formatAvitoBatteryBadge(null, true)).toBeNull();
    expect(formatAvitoBatteryBadge(undefined, true)).toBeNull();
    expect(formatAvitoBatteryBadge('', true)).toBeNull();
    expect(formatAvitoBatteryBadge(0, true)).toBeNull();
    expect(formatAvitoBatteryBadge(120, true)).toBeNull();
  });

  it('генерирует детерминированное имя PNG-файла icase-avito-{slug}-{imeiLast4}.png', () => {
    expect(
      buildAvitoCardFilename(
        'iPhone 15 Pro 256GB Natural Titanium',
        '356914180009876',
      ),
    ).toBe('icase-avito-iphone-15-pro-256gb-natural-titanium-9876.png');

    // Транслитерация кириллицы + серийный номер без цифр или пустой IMEI
    expect(buildAvitoCardFilename('Смартфон Apple iPhone 14 Синий', 'F2LXK901')).toBe(
      'icase-avito-smartfon-apple-iphone-14-siniy-k901.png',
    );
    expect(buildAvitoCardFilename('iPhone 13 128GB', '')).toBe(
      'icase-avito-iphone-13-128gb-used.png',
    );
  });

  it('переносит длинные названия моделей на 2–3 строки без выхода за maxWidth и аккуратно ставит многоточие', () => {
    // Детерминированная метрика ширины: 1 символ = 10px
    const measure = (s: string) => s.length * 10;

    // 220px = максимум 22 символа в строке
    const twoThreeLines = wrapLines(
      'iPhone 15 Pro 256GB Natural Titanium',
      220,
      measure,
      3,
    );
    expect(twoThreeLines).toEqual([
      'iPhone 15 Pro 256GB',
      'Natural Titanium',
    ]);
    for (const line of twoThreeLines) {
      expect(measure(line)).toBeLessThanOrEqual(220);
    }

    // Проверка ограничения maxLines=2 с многоточием
    const clampedLines = wrapLines(
      'Комплект: Коробка + оригинальный кабель USB-C, чек покупки, защитное стекло и чехол MagSafe',
      260,
      measure,
      2,
    );
    expect(clampedLines).toHaveLength(2);
    expect(clampedLines[1]?.endsWith('…')).toBe(true);
    for (const line of clampedLines) {
      expect(measure(line)).toBeLessThanOrEqual(260);
    }
  });

  it('корректно извлекает бейдж состояния и строку комплекта/комментария из карточки Б/У товара', () => {
    expect(
      extractAvitoConditionBadge(
        'Состояние: Идеал • Комплект: Полный комплект',
        'Б/у отличное',
      ),
    ).toBe('Идеал');
    expect(extractAvitoConditionBadge('', 'Б/у отличное')).toBe('Отличное');

    expect(
      extractAvitoSubtitleFromRow({
        kit: '',
        note: 'Состояние: Отличное • Комплект: Коробка + кабель • Без вскрытий и ремонтов',
        diagnostics: '',
      }),
    ).toBe('Комплект: Коробка + кабель • Без вскрытий и ремонтов');
  });
});
