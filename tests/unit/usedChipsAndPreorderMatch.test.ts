import { describe, expect, it } from 'vitest';
import {
  buildPreorderReadyClientMessage,
  findMatchingPreorders,
  type PreorderMatchCandidate,
} from '../../src/features/stock/PreorderMatchBanner';
import {
  buildUsedComment,
  parseUsedComment,
} from '../../src/features/stock/UsedConditionChips';

describe('UsedConditionChips: умная автосборка комментария Б/У (buildUsedComment)', () => {
  it('собирает аккуратную строку из чипсов состояния и комплектации в каноническом порядке', () => {
    const comment = buildUsedComment({
      condition: 'Отличное',
      kit: ['Есть чек', 'Коробка + кабель'],
      currentComment: '',
    });

    expect(comment).toBe('Состояние: Отличное • Комплект: Коробка + кабель, Есть чек');

    const onlyCondition = buildUsedComment({
      condition: 'Идеал',
      kit: [],
      currentComment: '',
    });
    expect(onlyCondition).toBe('Состояние: Идеал');

    const onlyKit = buildUsedComment({
      condition: null,
      kit: ['Только устройство'],
      currentComment: '',
    });
    expect(onlyKit).toBe('Комплект: Только устройство');
  });

  it('сохраняет произвольную ручную приписку пользователя при повторном переключении чипсов', () => {
    // 1. Собрали базовый комментарий чипсами, затем пользователь дописал вручную «царапина на рамке сверху»
    const initial = buildUsedComment({
      condition: 'Отличное',
      kit: ['Коробка + кабель'],
      currentComment: '',
    });
    const withManualAppend = `${initial}, царапина на рамке сверху`;

    const parsed = parseUsedComment(withManualAppend);
    expect(parsed.condition).toBe('Отличное');
    expect(parsed.kit).toEqual(['Коробка + кабель']);
    expect(parsed.manualText).toBe('царапина на рамке сверху');

    // 2. Переключаем чипс состояния на «Микроцарапины» и добавляем «Защитное стекло» -> ручной текст не затёрт!
    const updated = buildUsedComment({
      condition: 'Микроцарапины',
      kit: ['Коробка + кабель', 'Защитное стекло'],
      currentComment: withManualAppend,
    });
    expect(updated).toBe(
      'Состояние: Микроцарапины • Комплект: Коробка + кабель, Защитное стекло • царапина на рамке сверху',
    );

    // 3. Снимаем все чипсы -> остаётся только ручная приписка без лишних разделителей
    const clearedChips = buildUsedComment({
      condition: null,
      kit: [],
      currentComment: updated,
    });
    expect(clearedChips).toBe('царапина на рамке сверху');
  });

  it('не затирает ручной текст, если пользователь сначала написал заметку, а потом нажал чипсы', () => {
    const manualFirst = 'потёртость у разъёма Type-C';
    const next = buildUsedComment({
      condition: 'Следы эксплуатации',
      kit: ['Только устройство'],
      currentComment: manualFirst,
    });
    expect(next).toBe(
      'Состояние: Следы эксплуатации • Комплект: Только устройство • потёртость у разъёма Type-C',
    );
  });
});

describe('PreorderMatchBanner: поиск активных предзаказов (findMatchingPreorders)', () => {
  const SAMPLE_PREORDERS: PreorderMatchCandidate[] = [
    {
      id: 'po-cancelled',
      num: 'ПЗ-1001',
      status: 'cancelled',
      productId: '502',
      displayModelName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
      memory: '256GB',
      customerName: 'Игорь (отменён)',
      customerPhone: '9001112233',
      depositPaid: 5000,
      createdAt: '2026-12-20T10:00:00.000Z',
    },
    {
      id: 'po-issued',
      num: 'ПЗ-1002',
      status: 'issued',
      productId: '502',
      displayModelName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
      memory: '256GB',
      customerName: 'Мария (выдан)',
      customerPhone: '9002223344',
      depositPaid: 10000,
      createdAt: '2026-12-21T10:00:00.000Z',
    },
    {
      id: 'po-completed',
      num: 'ПЗ-1003',
      status: 'completed',
      productId: '502',
      displayModelName: 'Apple iPhone 16 Pro 256GB Black Titanium',
      memory: '256GB',
      customerName: 'Олег (завершён)',
      customerPhone: '9003334455',
      depositPaid: 15000,
      createdAt: '2026-12-21T12:00:00.000Z',
    },
    {
      id: 'po-done-db',
      num: 'ПЗ-1004',
      status: 'done',
      productId: '502',
      displayModelName: 'Apple iPhone 16 Pro 256GB',
      memory: '256GB',
      customerName: 'Павел (done)',
      customerPhone: '9004445566',
      depositPaid: 5000,
      createdAt: '2026-12-21T15:00:00.000Z',
    },
    {
      id: 'po-any-mem',
      num: 'ПЗ-1005',
      status: 'waiting',
      productId: '',
      displayModelName: 'iPhone 16 Pro',
      memory: '',
      customerName: 'Дарья (без памяти)',
      customerPhone: '9105556677',
      depositPaid: 3000,
      createdAt: '2026-12-22T09:00:00.000Z',
    },
    {
      id: 'po-exact-256',
      num: 'ПЗ-1006',
      status: 'waiting',
      productId: '502',
      displayModelName: 'iPhone 16 Pro 256GB Natural Titanium',
      memory: '256GB',
      color: 'Natural Titanium',
      customerName: 'Алексей Смирнов',
      customerPhone: '9861525252',
      depositPaid: 10000,
      createdAt: '2026-12-23T11:00:00.000Z',
    },
    {
      id: 'po-other-mem-512',
      num: 'ПЗ-1007',
      status: 'waiting',
      productId: '503',
      displayModelName: 'iPhone 16 Pro 512GB Black Titanium',
      memory: '512GB',
      customerName: 'Сергей (ждёт 512GB)',
      customerPhone: '9207778899',
      depositPaid: 20000,
      createdAt: '2026-12-23T12:00:00.000Z',
    },
    {
      id: 'po-base-16',
      num: 'ПЗ-1008',
      status: 'waiting',
      productId: '499',
      displayModelName: 'Apple iPhone 16 256GB Ultramarine',
      memory: '256GB',
      customerName: 'Елена (базовый 16)',
      customerPhone: '9200001122',
      depositPaid: 5000,
      createdAt: '2026-12-23T08:00:00.000Z',
    },
  ];

  it('находит активные предзаказы по модели и памяти, отдаёт приоритет полному совпадению памяти и игнорирует выданные/отменённые', () => {
    const matches = findMatchingPreorders(
      {
        modelName: 'apple iphone 16 pro 256gb natural titanium',
        storage: '256GB',
        color: 'Natural Titanium',
      },
      SAMPLE_PREORDERS,
    );

    // Должны вернуться только активные подходящие предзаказы (256GB на 1-м месте, затем общий без памяти)
    expect(matches.map((m) => m.id)).toEqual(['po-exact-256', 'po-any-mem']);

    // Выданные, завершённые, отменённые, 512GB и базовый iPhone 16 исключены
    const ids = new Set(matches.map((m) => m.id));
    expect(ids.has('po-cancelled')).toBe(false);
    expect(ids.has('po-issued')).toBe(false);
    expect(ids.has('po-completed')).toBe(false);
    expect(ids.has('po-done-db')).toBe(false);
    expect(ids.has('po-other-mem-512')).toBe(false);
    expect(ids.has('po-base-16')).toBe(false);
  });

  it('находит активный предзаказ по modelId и формирует готовый текст сообщения для WhatsApp / Telegram', () => {
    const byId = findMatchingPreorders(
      {
        modelId: 503,
        modelName: 'iPhone 16 Pro',
        storage: '512GB',
      },
      SAMPLE_PREORDERS,
    );
    expect(byId[0]?.id).toBe('po-other-mem-512');

    const msg = buildPreorderReadyClientMessage({
      clientName: 'Алексей',
      modelName: 'iPhone 16 Pro 256GB',
      storeName: 'ТЦ Союз',
    });
    expect(msg).toBe(
      'Здравствуйте, Алексей! Ваш iPhone 16 Pro 256GB поступил в магазин iCase (ТЦ Союз), можно забирать',
    );
  });
});
