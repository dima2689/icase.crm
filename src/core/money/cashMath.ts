/**
 * Точная целочисленная кассовая математика (в копейках / целых единицах) без погрешностей IEEE-754 (`0.1 + 0.2`):
 * - строгий перевод строк и чисел в целые копейки через десятичное представление без `float * 100`;
 * - расчёт позиций корзины POS, скидок `%` и `₽`, зачёта `Trade-In`, предоплат, сплит-оплаты и сдачи;
 * - жёсткая валидация сплит-оплаты: `Наличные (без учёта сдачи) + Безнал + Зачёт Trade-In === Сумма чека`
 *   и запрет любых отрицательных частей;
 * - сверка наличности в денежном ящике смены.
 */

export type CashDiscountMode = 'rub' | 'percent';

/**
 * Переводит сумму в рублях (число или строку) в точное целое число копеек без дрейфа `0.1 + 0.2` или `19.99 * 100`.
 */
export function moneyToKopeksExact(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;

  let decimalStr: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    decimalStr = value.toFixed(2);
  } else {
    const cleaned = String(value)
      .replace(/[\u00A0\u202F\s]+/g, '')
      .replace(/[₽$€£]/g, '')
      .replace(/руб\.?|р\.?$/gi, '')
      .replace(',', '.')
      .trim();
    if (!cleaned || cleaned === '-' || cleaned === '+') return 0;
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) return 0;
    decimalStr = parsed.toFixed(2);
  }

  const negative = decimalStr.startsWith('-');
  const unsigned = negative ? decimalStr.slice(1) : decimalStr;
  const [rubPartRaw = '0', kopPartRaw = '00'] = unsigned.split('.');
  const rubles = Number.parseInt(rubPartRaw || '0', 10);
  const kopeks = Number.parseInt(kopPartRaw.padEnd(2, '0').slice(0, 2) || '0', 10);
  if (!Number.isFinite(rubles) || !Number.isFinite(kopeks)) return 0;

  const total = rubles * 100 + kopeks;
  if (total === 0) return 0;
  return negative ? -total : total;
}

/**
 * Переводит целые копейки обратно в рубли с точностью до 2 знаков без накопления ошибки с плавающей точкой.
 */
export function kopeksToMoneyExact(kopeks: number): number {
  if (!Number.isFinite(kopeks)) return 0;
  const rounded = Math.round(kopeks);
  if (rounded === 0) return 0;
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const rub = Math.trunc(abs / 100);
  const kop = abs % 100;
  if (kop === 0) {
    return Number(`${sign}${rub}`);
  }
  return Number(`${sign}${rub}.${String(kop).padStart(2, '0')}`);
}

/**
 * Складывает произвольное количество денежных сумм в рублях строго через целые копейки (`0.1 + 0.2 === 0.3`).
 */
export function addMoneyExact(...amounts: Array<number | string | null | undefined>): number {
  let sumKopeks = 0;
  for (const amt of amounts) {
    sumKopeks += moneyToKopeksExact(amt);
  }
  return kopeksToMoneyExact(sumKopeks);
}

/**
 * Вычисляет сумму скидки на строку чека в целых копейках с ограничением `[0, grossKopeks]`.
 */
export function computeExactLineDiscountKopeks(
  unitPriceRub: number | string,
  qty: number,
  discountMode: CashDiscountMode,
  discountValue: number | string,
): number {
  const safeQty = Math.max(1, Math.trunc(Number(qty) || 1));
  const unitKopeks = Math.max(0, moneyToKopeksExact(unitPriceRub));
  const grossKopeks = unitKopeks * safeQty;
  const rawVal = Number(discountValue);
  if (!Number.isFinite(rawVal) || rawVal <= 0) return 0;

  if (discountMode === 'percent') {
    const clampedPctBp = Math.min(10_000, Math.max(0, Math.round(rawVal * 100)));
    return Math.min(grossKopeks, Math.round((grossKopeks * clampedPctBp) / 10_000));
  }

  return Math.min(grossKopeks, Math.max(0, moneyToKopeksExact(rawVal)));
}

export interface ExactReceiptLineInput {
  price: number;
  basePrice?: number;
  qty: number;
  discount?: number;
}

export interface ExactPosReceiptInput {
  items: readonly ExactReceiptLineInput[];
  tradeIn: {
    enabled: boolean;
    amount: number;
  };
  prepaidDeposit?: number;
  paymentMode: 'cash' | 'card' | 'sbp' | 'split';
  cashReceived?: number | string;
  splitCash: number;
  splitCard: number;
  splitSbp: number;
}

export interface ExactPosReceiptTotals {
  baseGrossKopeks: number;
  grossKopeks: number;
  lineDiscountKopeks: number;
  totalMarkdownKopeks: number;
  subtotalKopeks: number;
  tradeInKopeks: number;
  effectiveTradeInKopeks: number;
  prepaidDepositKopeks: number;
  effectivePrepaidDepositKopeks: number;
  totalKopeks: number;
  splitCashKopeks: number;
  splitCardKopeks: number;
  splitSbpKopeks: number;
  splitNonCashKopeks: number;
  splitSumKopeks: number;
  splitWithCreditsKopeks: number;
  splitDiffKopeks: number;
  hasNegativeSplitPart: boolean;
  isSplitBalanced: boolean;
  splitBlockHint: string | null;
  cashReceivedKopeks: number;
  changeKopeks: number;
}

function formatRubHintFromKopeks(kopeks: number): string {
  const rub = kopeksToMoneyExact(Math.abs(kopeks));
  return `${rub.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`;
}

/**
 * Полный целочисленный расчёт чека POS со строгим контролем сплит-оплаты:
 * `Наличные (без учёта сдачи) + Безнал (Карта + СБП) + Зачёт Trade-In (+ Предоплата) === Сумма чека`
 * (что эквивалентно `Наличные + Безнал === Итого к доплате`) и блокировкой отрицательных сумм.
 */
export function computeExactPosReceiptTotals(input: ExactPosReceiptInput): ExactPosReceiptTotals {
  let baseGrossKopeks = 0;
  let grossKopeks = 0;
  let lineDiscountKopeks = 0;

  for (const item of input.items) {
    const qty = Math.max(0, Math.trunc(Number(item.qty) || 0));
    const priceK = Math.max(0, moneyToKopeksExact(item.price));
    const baseK = item.basePrice != null ? Math.max(0, moneyToKopeksExact(item.basePrice)) : priceK;
    const discK = Math.max(0, moneyToKopeksExact(item.discount ?? 0));

    baseGrossKopeks += baseK * qty;
    grossKopeks += priceK * qty;
    lineDiscountKopeks += Math.min(priceK * qty, discK);
  }

  const subtotalKopeks = Math.max(0, grossKopeks - lineDiscountKopeks);
  const totalMarkdownKopeks = Math.max(lineDiscountKopeks, baseGrossKopeks - subtotalKopeks);

  const rawTradeInK = input.tradeIn.enabled ? moneyToKopeksExact(input.tradeIn.amount) : 0;
  const rawPrepaidK = moneyToKopeksExact(input.prepaidDeposit ?? 0);

  const tradeInKopeks = input.tradeIn.enabled ? Math.max(0, rawTradeInK) : 0;
  const prepaidDepositKopeks = Math.max(0, rawPrepaidK);

  const effectiveTradeInKopeks = Math.min(subtotalKopeks, tradeInKopeks);
  const effectivePrepaidDepositKopeks = Math.min(
    Math.max(0, subtotalKopeks - effectiveTradeInKopeks),
    prepaidDepositKopeks,
  );
  const totalKopeks = Math.max(
    0,
    subtotalKopeks - effectiveTradeInKopeks - effectivePrepaidDepositKopeks,
  );

  const splitCashKopeks = moneyToKopeksExact(input.splitCash);
  const splitCardKopeks = moneyToKopeksExact(input.splitCard);
  const splitSbpKopeks = moneyToKopeksExact(input.splitSbp);

  const hasNegativeSplitPart =
    splitCashKopeks < 0 ||
    splitCardKopeks < 0 ||
    splitSbpKopeks < 0 ||
    (input.tradeIn.enabled && rawTradeInK < 0) ||
    rawPrepaidK < 0;

  const splitNonCashKopeks = splitCardKopeks + splitSbpKopeks;
  const splitSumKopeks = splitCashKopeks + splitNonCashKopeks;
  const splitWithCreditsKopeks =
    splitCashKopeks +
    splitNonCashKopeks +
    effectiveTradeInKopeks +
    effectivePrepaidDepositKopeks;
  const splitDiffKopeks = totalKopeks - splitSumKopeks;

  const isSplitBalanced =
    !hasNegativeSplitPart &&
    splitDiffKopeks === 0 &&
    splitWithCreditsKopeks === subtotalKopeks;

  let splitBlockHint: string | null = null;
  if (hasNegativeSplitPart) {
    splitBlockHint = 'Суммы оплаты и зачёта Trade-In не могут быть отрицательными';
  } else if (splitDiffKopeks > 0) {
    splitBlockHint = `Сумма Наличные + Безнал + Trade-In меньше итога чека: осталось распределить ${formatRubHintFromKopeks(splitDiffKopeks)}`;
  } else if (splitDiffKopeks < 0) {
    splitBlockHint = `Сумма Наличные + Безнал + Trade-In превышает итог чека на ${formatRubHintFromKopeks(splitDiffKopeks)} (укажите наличные без учёта сдачи)`;
  }

  const cashReceivedStr = String(input.cashReceived ?? '').trim();
  const cashReceivedKopeks =
    cashReceivedStr === '' ? totalKopeks : moneyToKopeksExact(cashReceivedStr);
  const changeKopeks =
    input.paymentMode === 'cash' && cashReceivedStr !== ''
      ? Math.max(0, cashReceivedKopeks - totalKopeks)
      : 0;

  return {
    baseGrossKopeks,
    grossKopeks,
    lineDiscountKopeks,
    totalMarkdownKopeks,
    subtotalKopeks,
    tradeInKopeks,
    effectiveTradeInKopeks,
    prepaidDepositKopeks,
    effectivePrepaidDepositKopeks,
    totalKopeks,
    splitCashKopeks,
    splitCardKopeks,
    splitSbpKopeks,
    splitNonCashKopeks,
    splitSumKopeks,
    splitWithCreditsKopeks,
    splitDiffKopeks,
    hasNegativeSplitPart,
    isSplitBalanced,
    splitBlockHint,
    cashReceivedKopeks,
    changeKopeks,
  };
}

/**
 * Точная целочисленная сверка наличности в денежном ящике смены.
 */
export function computeExactShiftDrawerBalanceKopeks(params: {
  openCashRub: number;
  cashSalesRub: number;
  cashInRub: number;
  cashRefundsRub: number;
  encashmentRub: number;
  expensesRub: number;
  serverExpectedRub?: number | null;
  serverManualCashOutRub?: number;
}): {
  preOutKopeks: number;
  totalOutKopeks: number;
  currentDrawerKopeks: number;
  currentDrawerRub: number;
} {
  const formulaPreOutK =
    moneyToKopeksExact(params.openCashRub) +
    moneyToKopeksExact(params.cashSalesRub) +
    moneyToKopeksExact(params.cashInRub) -
    moneyToKopeksExact(params.cashRefundsRub);

  const serverPreOutK =
    params.serverExpectedRub != null
      ? moneyToKopeksExact(params.serverExpectedRub) +
        moneyToKopeksExact(params.serverManualCashOutRub ?? 0)
      : formulaPreOutK;

  const preOutKopeks = Math.max(formulaPreOutK, serverPreOutK);
  const totalOutKopeks =
    moneyToKopeksExact(params.encashmentRub) + moneyToKopeksExact(params.expensesRub);
  const currentDrawerKopeks = preOutKopeks - totalOutKopeks;

  return {
    preOutKopeks,
    totalOutKopeks,
    currentDrawerKopeks,
    currentDrawerRub: kopeksToMoneyExact(currentDrawerKopeks),
  };
}
