import { describe, expect, it } from 'vitest';
import { formatTradeInTelegramHtml } from '../../src/features/notifications/telegramBotService';
import {
  buildDefaultPrintTemplates,
  tradeInToContractPrintData,
} from '../../src/features/printing/presets';
import { buildUsedComment } from '../../src/features/stock/UsedConditionChips';
import {
  createInitialInspectionState,
  formatInspectionSummaryForAct,
  getInspectionDefectLabels,
  getInspectionValidation,
  markTechnicalInspectionItemsOk,
  syncInspectionDefectsIntoComment,
  USED_INSPECTION_ITEMS,
} from '../../src/features/stock/UsedInspectionChecklist';
import { calculateReceiptTotals, SaleFormSchema } from '../../src/validators/sale.schema';

describe('UsedInspectionChecklist: getInspectionValidation и защита FMI Off', () => {
  it('содержит 11 пунктов (3 критичных с обязательной проверкой и 8 технических)', () => {
    expect(USED_INSPECTION_ITEMS).toHaveLength(11);
    const critical = USED_INSPECTION_ITEMS.filter((i) => i.critical);
    const technical = USED_INSPECTION_ITEMS.filter((i) => !i.critical);
    expect(critical.map((i) => i.id)).toEqual(['fmi_off', 'factory_reset', 'imei_match']);
    expect(technical).toHaveLength(8);
  });

  it('предупреждает/блокирует выкуп без подтверждённого FMI Off даже после нажатия «Отметить все как OK»', () => {
    const initial = createInitialInspectionState();
    const initCheck = getInspectionValidation(initial);
    expect(initCheck.hasCriticalWarning).toBe(true);
    expect(initCheck.isValidWithoutOverride).toBe(false);
    expect(initCheck.fmiNotConfirmed).toBe(true);
    expect(initCheck.checkedCount).toBe(0);
    expect(initCheck.warningMessage).toContain('не подтверждён выход из iCloud / FMI Off');

    // «Отметить все как OK» заполняет технические тесты и factory_reset, но НЕ проставляет FMI Off и Сверку IMEI
    const afterQuickFill = markTechnicalInspectionItemsOk(initial);
    expect(afterQuickFill.fmi_off).toBe('unchecked');
    expect(afterQuickFill.imei_match).toBe('unchecked');
    expect(afterQuickFill.factory_reset).toBe('ok');
    expect(afterQuickFill.biometrics).toBe('ok');
    expect(afterQuickFill.sensors_buttons).toBe('ok');

    const quickCheck = getInspectionValidation(afterQuickFill);
    expect(quickCheck.checkedCount).toBe(9);
    expect(quickCheck.hasCriticalWarning).toBe(true);
    expect(quickCheck.fmiNotConfirmed).toBe(true);
    expect(quickCheck.unconfirmedCriticalIds).toEqual(['fmi_off', 'imei_match']);

    // Если FMI Off отмечен как Дефект — блокировка также активна
    const withFmiDefect = {
      ...afterQuickFill,
      fmi_off: 'defect' as const,
      imei_match: 'ok' as const,
    };
    const defectCheck = getInspectionValidation(withFmiDefect);
    expect(defectCheck.hasCriticalWarning).toBe(true);
    expect(defectCheck.fmiNotConfirmed).toBe(true);
    expect(defectCheck.defectCount).toBe(1);

    // После ручного подтверждения FMI Off и Сверки IMEI критичное предупреждение снимается
    const allConfirmed = {
      ...afterQuickFill,
      fmi_off: 'ok' as const,
      imei_match: 'ok' as const,
    };
    const passedCheck = getInspectionValidation(allConfirmed);
    expect(passedCheck.hasCriticalWarning).toBe(false);
    expect(passedCheck.isValidWithoutOverride).toBe(true);
    expect(passedCheck.fmiNotConfirmed).toBe(false);
    expect(passedCheck.checkedCount).toBe(11);
    expect(passedCheck.defectCount).toBe(0);
    expect(passedCheck.warningMessage).toBe('');
  });
});

describe('Сборка строки дефектов для комментария приёмки Б/У и Акта выкупа pdfme', () => {
  it('автоматически синхронизирует выбранные дефекты с комментарием Б/У, не затирая чипсы состояния, комплекта и ручной текст', () => {
    const baseComment = buildUsedComment({
      condition: 'Отличное',
      kit: ['Коробка + кабель'],
      currentComment: 'царапина на нижней грани',
    });
    expect(baseComment).toBe(
      'Состояние: Отличное • Комплект: Коробка + кабель • царапина на нижней грани',
    );

    const stateWithDefects = {
      ...markTechnicalInspectionItemsOk(createInitialInspectionState()),
      fmi_off: 'ok' as const,
      imei_match: 'ok' as const,
      biometrics: 'defect' as const,
      display_truetone: 'defect' as const,
    };

    expect(getInspectionDefectLabels(stateWithDefects)).toEqual([
      'Face ID / Touch ID',
      'True Tone / Экран (засветы, битые пиксели)',
    ]);

    const commentWithDefects = syncInspectionDefectsIntoComment(baseComment, stateWithDefects);
    expect(commentWithDefects).toBe(
      'Состояние: Отличное • Комплект: Коробка + кабель • царапина на нижней грани • Дефекты: Face ID / Touch ID, True Tone / Экран (засветы, битые пиксели)',
    );

    // Снятие статуса Дефект аккуратно удаляет авто-сегмент «Дефекты: ...», оставляя ручной текст и чипсы
    const clearedState = {
      ...stateWithDefects,
      biometrics: 'ok' as const,
      display_truetone: 'ok' as const,
    };
    const restoredComment = syncInspectionDefectsIntoComment(commentWithDefects, clearedState);
    expect(restoredComment).toBe(
      'Состояние: Отличное • Комплект: Коробка + кабель • царапина на нижней грани',
    );

    // Сводка для печатного Акта выкупа pdfme и Telegram-уведомления
    const actSummary = formatInspectionSummaryForAct(stateWithDefects, 'Состояние: Отличное');
    expect(actSummary).toContain('Дефекты по чек-листу: Face ID / Touch ID');
    expect(actSummary).toContain('FMI Off / iCloud отвязан');

    const presets = buildDefaultPrintTemplates();
    const tradeInPreset = presets.find((p) => p.id === 'preset-tradein-contract-a4');
    expect(tradeInPreset?.name).toBe('Акт выкупа / Trade-In (А4)');

    const printPayload = tradeInToContractPrintData({
      docNumber: 'АВ-20261224-1200',
      storeName: 'ТЦ Союз',
      model: 'Apple iPhone 14 Pro',
      memoryColor: '256GB Space Black',
      imeiOrSerial: '356914189999776',
      batteryPercent: 88,
      completeness: 'Коробка + кабель',
      checkedDefectsSummary: actSummary,
      basePriceRub: 45000,
      finalPriceRub: 42000,
      sellerName: 'Петров Пётр Сергеевич',
      sellerPhone: '+7 (900) 111-22-33',
      passportSeriesNumber: '2218 654321',
    });
    expect(printPayload.store_name).toBe('iCase • ТЦ Союз');
    expect(printPayload.doc_number).toBe('Акт №АВ-20261224-1200');
    expect(printPayload.model).toBe('Apple iPhone 14 Pro 256GB Space Black');
    expect(printPayload.imei).toBe('356914189999776');
    expect(printPayload.battery).toBe('АКБ: 88%');
    expect(printPayload.defect).toContain('Face ID / Touch ID');

    const tgHtml = formatTradeInTelegramHtml({
      storeName: 'ТЦ Союз',
      cashierName: 'Анна Смирнова',
      receiptNum: 'ПН-1042',
      deviceModel: 'Apple iPhone 14 Pro 256GB',
      imei: '356914189999776',
      tradeInAmountRub: 42000,
    });
    expect(tgHtml).toContain('♻️ <b>Trade-In • ТЦ Союз</b>');
    expect(tgHtml).toContain('356914189999776');
  });
});

describe('POS-касса: расчёт итоговой суммы к доплате с учётом зачёта Trade-In', () => {
  it('корректно вычитает сумму выкупа Trade-In из корзины и не уходит в минус (0 ₽), если сумма выкупа превышает сумму корзины', () => {
    const partialCreditTotals = calculateReceiptTotals({
      items: [
        {
          lineId: 'line-1',
          kind: 'product',
          productId: 'prod-16pro',
          unitId: 'unit-1',
          name: 'Apple iPhone 16 Pro 256GB',
          imei: '356914180000129',
          serialNo: '',
          trackSerial: true,
          maxQty: 1,
          qty: 1,
          price: 103990,
          discount: 0,
        },
      ],
      tradeIn: {
        enabled: true,
        device: 'Apple iPhone 14 Pro 256GB',
        imei: '356914189999776',
        amount: 42000,
        alreadyReceivedToStock: true,
      },
      paymentMode: 'card',
      cashReceived: '',
      splitCash: 0,
      splitCard: 0,
      splitSbp: 0,
    });

    expect(partialCreditTotals.subtotalKopeks).toBe(103990 * 100);
    expect(partialCreditTotals.tradeInKopeks).toBe(42000 * 100);
    expect(partialCreditTotals.totalKopeks).toBe(61990 * 100);

    // Сценарий: сумма выкупа Trade-In (60 000 ₽) БОЛЬШЕ суммы покупки в корзине (45 000 ₽)
    const exceedCartInput = {
      items: [
        {
          lineId: 'line-2',
          kind: 'product' as const,
          productId: 'prod-13',
          unitId: 'unit-2',
          name: 'Apple iPhone 13 128GB',
          imei: '356914180000129',
          serialNo: '',
          trackSerial: true,
          maxQty: 1,
          qty: 1,
          price: 45000,
          discount: 0,
        },
      ],
      customerPhone: '',
      customerName: '',
      tradeIn: {
        enabled: true,
        device: 'Apple iPhone 15 Pro 256GB',
        imei: '356914189999776',
        amount: 60000,
        alreadyReceivedToStock: true,
      },
      prepaidDeposit: 0,
      paymentMode: 'cash' as const,
      cashReceived: '',
      splitCash: 0,
      splitCard: 0,
      splitSbp: 0,
    };

    const exceedTotals = calculateReceiptTotals(exceedCartInput);
    expect(exceedTotals.subtotalKopeks).toBe(45000 * 100);
    expect(exceedTotals.tradeInKopeks).toBe(60000 * 100);
    expect(exceedTotals.totalKopeks).toBe(0);

    const parsedForm = SaleFormSchema.safeParse(exceedCartInput);
    expect(parsedForm.success).toBe(true);
  });
});
