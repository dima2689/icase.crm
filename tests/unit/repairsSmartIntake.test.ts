import React from 'react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairRecord, StaffProfile, StorePoint } from '../../src/api/types';
import {
  learnRepairTacFromSavedOrder,
  normalizeRepairScanInput,
  REPAIR_LEARNED_TAC_STORAGE_KEY,
  repairLearnedTacSlot,
  resolveRepairImeiRecognition,
} from '../../src/features/repairs/utils/repairImeiLookup';
import {
  buildRepairLegalDisclaimer,
  calculateRepairIntakeTotals,
  NO_POWER_CONDITION_CHIP,
  parseAppearanceField,
  parseProblemField,
  parseRepairRecordToIntakeSnapshot,
  PASSCODE_NOT_PROVIDED_LABEL,
  serializeAppearanceField,
  serializeDevicePassField,
  serializeKitField,
  toggleFaultChipInProblemText,
  WATER_DAMAGE_CHIP,
} from '../../src/features/repairs/utils/repairIntakeCodec';
import { CreateRepairModal } from '../../src/pages/repairs/CreateRepairModal';
import { RepairDetailsDrawer } from '../../src/pages/repairs/RepairDetailsDrawer';
import { repairToIntakeActPrintData } from '../../src/services/printing/presets';
import { isValidImeiLuhn } from '../../src/utils/barcodeClassifier';
import {
  DEFAULT_MESSENGER_TEMPLATES,
  renderMessengerTemplate,
} from '../../src/utils/messengerLinks';

const TEST_STAFF: StaffProfile = {
  id: 'staff-master-1',
  email: 'master@icase52.ru',
  fullName: 'Игорь Мастер',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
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

function computeLuhnCheckDigit(first14Digits: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    let d = Number(first14Digits[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return String((10 - (sum % 10)) % 10);
}

function buildValid15DigitImei(tac8: string, serial6 = '123456'): string {
  const stem14 = `${tac8.slice(0, 8)}${serial6.slice(0, 6)}`;
  const check = computeLuhnCheckDigit(stem14);
  const full = `${stem14}${check}`;
  if (!isValidImeiLuhn(full)) {
    throw new Error(`Generated invalid IMEI: ${full}`);
  }
  return full;
}

function renderInCrmProviders(node: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    React.createElement(
      QueryClientProvider,
      { client: qc },
      React.createElement(MantineProvider, null, node),
    ),
  );
}

describe('Умная Bento-приёмка ремонтов: IMEI/TAC, история продаж/ремонтов, кодек чипсов и защита от ререндеров', () => {
  beforeEach(() => {
    window.localStorage.clear();
    repairLearnedTacSlot.clear();
  });

  it('1. Очищает сканы через cleanHardwareScan (префиксы S/1P, ASCII, ЙЦУКЕН, EID), распознаёт модель по TAC и обучает слот crm_learned_tac_map_v1', () => {
    // Срезание заводского префикса S у 11-символьного серийного номера Apple + управляющие символы GS1
    const appleSerialScan = normalizeRepairScanInput('\x1DSF2LKN990Q1\r\n');
    expect(appleSerialScan.normalizedCode).toBe('F2LKN990Q1');
    expect(appleSerialScan.isEsimEid).toBe(false);

    // Автоконвертация быстрого скана в русской раскладке ЙЦУКЕН -> QWERTY (S + F2LKN990Q1)
    const ruBurstScan = normalizeRepairScanInput('ЫА2ДЛТ990Й1', { interKeyMs: 12 });
    expect(ruBurstScan.normalizedCode).toBe('F2LKN990Q1');

    // Срезание заводского префикса 1P у Part Number
    const mpnScan = normalizeRepairScanInput('1PMYNF3ZP/A\t');
    expect(mpnScan.normalizedCode).toBe('MYNF3ZP/A');

    // Отсечение 32-значного EID eSIM
    const eidScan = normalizeRepairScanInput('89049032005008882600058714448546');
    expect(eidScan.isEsimEid).toBe(true);
    expect(eidScan.normalizedCode).toBe('');

    // Встроенный TAC (35691418 -> iPhone 16 Pro) без выдумывания памяти и цвета
    const builtinImei = buildValid15DigitImei('35691418', '000012');
    const builtinRec = resolveRepairImeiRecognition(builtinImei);
    expect(builtinRec.scan.luhnValid).toBe(true);
    expect(builtinRec.autoFillModel).toMatch(/iPhone 16 Pro/i);
    expect(builtinRec.autoFillModel).not.toMatch(/\b(?:128|256|512)\s*GB\b/i);

    // Новый неизвестный TAC (99887766) -> автообучение при сохранении ремонта без записи памяти/цвета в TAC
    const novelImei = buildValid15DigitImei('99887766', '543210');
    const beforeLearn = resolveRepairImeiRecognition(novelImei);
    expect(beforeLearn.tacMatch).toBeNull();

    const learnRes = learnRepairTacFromSavedOrder({
      imei: novelImei,
      deviceModel: 'Nothing Phone 2a 256GB Black',
    });
    expect(learnRes.learned).toBe(true);
    expect(learnRes.tac).toBe('99887766');
    expect(learnRes.modelName).toBe('Nothing Phone 2a');

    // Проверяем запись в createStorageSlot('crm_learned_tac_map_v1')
    const slotSnapshot = repairLearnedTacSlot.read();
    expect(slotSnapshot['99887766']?.modelName).toBe('Nothing Phone 2a');
    expect(window.localStorage.getItem(REPAIR_LEARNED_TAC_STORAGE_KEY)).toContain(
      'Nothing Phone 2a',
    );

    // Следующий ремонт любого устройства с тем же TAC мгновенно подтягивает обученную модель
    const secondUnitSameTac = buildValid15DigitImei('99887766', '999888');
    const afterLearn = resolveRepairImeiRecognition(secondUnitSameTac);
    expect(afterLearn.tacMatch?.source).toBe('learned');
    expect(afterLearn.autoFillModel).toBe('Nothing Phone 2a');
  });

  it('2. Подтягивает клиента, модель и бейдж гарантии (< 365 дней) из истории продаж, а также плашку повторного обращения из прошлых ремонтов', () => {
    const now = new Date('2026-12-27T12:00:00Z');
    const warrantyImei = buildValid15DigitImei('35449533', '112233');

    // Покупка 120 дней назад (< 365 дней -> возможна гарантия)
    const saleRec = resolveRepairImeiRecognition(warrantyImei, {
      now,
      salesHistory: [
        {
          saleId: 'sale-101',
          saleNum: 'S-701',
          soldAt: '2026-08-29T10:00:00Z',
          serialOrImei: warrantyImei,
          model: 'Apple iPhone 15 Pro 256GB Natural Titanium',
          customerName: 'Мария Соколова',
          customerPhone: '79005554433',
        },
      ],
    });

    expect(saleRec.saleMatch).not.toBeNull();
    expect(saleRec.saleMatch?.isPossibleWarranty).toBe(true);
    expect(saleRec.saleMatch?.badgeText).toBe('Покупался у нас 29.08.2026');
    expect(saleRec.autoFillModel).toBe('Apple iPhone 15 Pro 256GB Natural Titanium');
    expect(saleRec.autoFillCustomerName).toBe('Мария Соколова');
    expect(saleRec.autoFillCustomerPhone).toBe('+7 (900) 555-44-33');

    // Покупка более 365 дней назад -> бейдж покупки без гарантийной подсветки + повторное обращение по ремонту
    const pastRepairRecord: RepairRecord = {
      id: 'rep-old-1',
      num: 'Р-402',
      pointId: 'loc-main',
      pointName: 'ТЦ Союз',
      customerId: 'cust-1',
      customerName: 'Павел Громов',
      customerPhone: '+7 (910) 111-22-33',
      device: 'Apple iPhone 13 Pro',
      imei: 'F2LKN990Q1',
      problem: 'Разбит дисплей; Чистка сетки слухового динамика',
      kit: 'Только устройство',
      appearance: 'Царапины / потёртости',
      devicePass: 'Пароль не предоставлен',
      status: 'done',
      masterId: null,
      masterName: 'Игорь Мастер',
      diagnosis: 'Заменён дисплейный модуль',
      estimate: 12500,
      approved: true,
      approvedSum: 12500,
      finalPrice: 12500,
      computedTotal: 12500,
      paidAmount: 12500,
      dueDate: null,
      readyAt: '2026-10-12T15:00:00Z',
      closedAt: '2026-10-12T16:00:00Z',
      warrantyDays: 90,
      cancelReason: '',
      createdAt: '2026-10-10T11:00:00Z',
      services: [],
      parts: [],
    };

    const repeatRec = resolveRepairImeiRecognition('SF2LKN990Q1', {
      now,
      salesHistory: [
        {
          saleId: 'sale-old',
          saleNum: 'S-105',
          soldAt: '2024-05-01T10:00:00Z',
          serialOrImei: 'F2LKN990Q1',
          model: 'Apple iPhone 13 Pro',
          customerName: 'Павел Громов',
          customerPhone: '79101112233',
        },
      ],
      pastRepairs: [pastRepairRecord],
    });

    expect(repeatRec.saleMatch?.isPossibleWarranty).toBe(false);
    expect(repeatRec.repeatRepairMatch).not.toBeNull();
    expect(repeatRec.repeatRepairMatch?.bannerText).toContain('Повторное обращение');
    expect(repeatRec.repeatRepairMatch?.bannerText).toContain('10.10.2026');
    expect(repeatRec.repeatRepairMatch?.bannerText).toContain('Разбит дисплей');
  });

  it('3. Сериализует и парсит обратно чипсы неисправностей, осмотр, пароль/FMI и финансы без потери ручного текста + формирует дисклеймер и маскирует ПИН', () => {
    // Тумблер чипсов неисправностей с сохранением произвольного текста приёмщика
    let problemText = 'Периодически пропадает звук при записи видео';
    problemText = toggleFaultChipInProblemText(problemText, 'Не работает микрофон');
    problemText = toggleFaultChipInProblemText(problemText, WATER_DAMAGE_CHIP);
    expect(problemText).toBe(
      'Периодически пропадает звук при записи видео; Не работает микрофон; После влаги',
    );

    // Снятие одного чипса не затрагивает ни ручной текст, ни второй чипс
    const toggledOff = toggleFaultChipInProblemText(problemText, 'Не работает микрофон');
    const parsedProb = parseProblemField(toggledOff);
    expect(parsedProb.selectedChips).toEqual([WATER_DAMAGE_CHIP]);
    expect(parsedProb.customNotes).toBe('Периодически пропадает звук при записи видео');
    expect(parsedProb.hasWaterDamage).toBe(true);

    // Полный цикл сериализации осмотра, комплектации, кода-пароля, FMI и финансов
    const serializedAppearance = serializeAppearanceField({
      conditionChips: ['Царапины / потёртости', NO_POWER_CONDITION_CHIP],
      customAppearanceNote: 'Вмятина у разъёма Type-C',
      fmiDisabled: true,
      partsCost: 3400,
      prepayment: 1500,
      duePresetLabel: 'Диагностика (до 3 дн.)',
    });
    const serializedPass = serializeDevicePassField({
      passcode: '258085',
      passcodeNotProvided: false,
    });
    const serializedKit = serializeKitField({
      kitChips: ['С чехлом', 'С SIM'],
      customKitNote: 'Синий силиконовый чехол',
    });

    const parsedApp = parseAppearanceField(serializedAppearance);
    expect(parsedApp.conditionChips).toEqual([
      'Царапины / потёртости',
      NO_POWER_CONDITION_CHIP,
    ]);
    expect(parsedApp.customAppearanceNote).toBe('Вмятина у разъёма Type-C');
    expect(parsedApp.fmiDisabled).toBe(true);
    expect(parsedApp.partsCost).toBe(3400);
    expect(parsedApp.prepayment).toBe(1500);
    expect(parsedApp.duePresetLabel).toBe('Диагностика (до 3 дн.)');
    expect(parsedApp.cleanAppearanceSummary).not.toContain('[Запчасти:');

    const savedRepairMock: RepairRecord = {
      id: 'rep-777',
      num: 'Р-777',
      pointId: 'loc-main',
      pointName: 'ТЦ Союз',
      customerId: 'cust-777',
      customerName: 'Елена Кузнецова',
      customerPhone: '+7 (920) 777-88-99',
      device: 'Apple iPhone 15 Pro',
      imei: buildValid15DigitImei('35449533', '777888'),
      problem: toggledOff,
      kit: serializedKit,
      appearance: serializedAppearance,
      devicePass: serializedPass,
      status: 'ready',
      masterId: null,
      masterName: 'Игорь Мастер',
      diagnosis: 'Чистка в УЗВ и восстановление шлейфа',
      estimate: 5900,
      approved: true,
      approvedSum: null,
      finalPrice: 0,
      computedTotal: 5900,
      paidAmount: 1500,
      dueDate: '2026-12-30',
      readyAt: '2026-12-28T10:00:00Z',
      closedAt: null,
      warrantyDays: 90,
      cancelReason: '',
      createdAt: '2026-12-27T10:00:00Z',
      services: [],
      parts: [],
    };

    const snapshot = parseRepairRecordToIntakeSnapshot(savedRepairMock);
    expect(snapshot.selectedFaultChips).toEqual([WATER_DAMAGE_CHIP]);
    expect(snapshot.customProblemNotes).toBe('Периодически пропадает звук при записи видео');
    expect(snapshot.conditionChips).toEqual([
      'Царапины / потёртости',
      NO_POWER_CONDITION_CHIP,
    ]);
    expect(snapshot.customAppearanceNote).toBe('Вмятина у разъёма Type-C');
    expect(snapshot.kitChips).toEqual(['С чехлом', 'С SIM']);
    expect(snapshot.customKitNote).toBe('Синий силиконовый чехол');
    expect(snapshot.passcode).toBe('258085');
    expect(snapshot.passcodeNotProvided).toBe(false);
    expect(snapshot.fmiDisabled).toBe(true);
    expect(snapshot.servicesSumRub).toBe(2500);
    expect(snapshot.partsCostRub).toBe(3400);
    expect(snapshot.prepaymentRub).toBe(1500);
    expect(snapshot.remainingDueRub).toBe(4400);

    // Проверка юридического дисклеймера и защиты ПИН-кода в печатной квитанции
    const legal = buildRepairLegalDisclaimer({
      problem: savedRepairMock.problem,
      appearance: savedRepairMock.appearance,
    });
    expect(legal.requiresSpecialDisclaimer).toBe(true);
    expect(legal.hasWaterDamage).toBe(true);
    expect(legal.hasNoPower).toBe(true);

    const printData = repairToIntakeActPrintData(savedRepairMock, 'ТЦ Союз');
    expect(printData.defect).toContain('ОСОБАЯ ОТМЕТКА');
    expect(printData.defect).toContain('FMI отключён');
    expect(printData.defect).toContain('Код доступа предоставлен');
    // Секретный ПИН клиента никогда не печатается открытым текстом на бумажном бланке
    expect(printData.defect).not.toContain('258085');
    expect(String(printData.total_sum).replace(/\s+/g, ' ')).toContain('4 400');

    // Проверка готового вежливого шаблона уведомления клиента в WhatsApp / Telegram
    const readyTpl = DEFAULT_MESSENGER_TEMPLATES.find((t) => t.id === 'repair_ready')!;
    const readyMessage = renderMessengerTemplate(readyTpl.body, {
      clientName: savedRepairMock.customerName,
      model: savedRepairMock.device,
      orderNumber: savedRepairMock.num,
      sum: snapshot.remainingDueRub,
      storeName: 'iCase (ТЦ Союз)',
    });
    expect(readyMessage).toContain('Здравствуйте, Елена Кузнецова!');
    expect(readyMessage).toContain('Apple iPhone 15 Pro');
    expect(readyMessage).toContain('готов к выдаче');
    expect(readyMessage).toContain('4 400 ₽');

    // Проверка скрытия пароля под глазиком в карточке ремонта RepairDetailsDrawer
    renderInCrmProviders(
      React.createElement(RepairDetailsDrawer, {
        repairId: savedRepairMock.id,
        fallbackRepair: savedRepairMock,
        onClose: vi.fn(),
        staff: TEST_STAFF,
        points: [TEST_STORE],
        currentShift: null,
        onRequestOpenShift: vi.fn(),
      }),
    );

    const passBadge = screen.getByTestId('repair-passcode-badge');
    expect(passBadge.textContent).toBe('••••••');
    fireEvent.click(screen.getByTestId('repair-passcode-toggle'));
    expect(passBadge.textContent).toBe('258085');
  });

  it('4. Не создаёт циклов ререндеров при переключении чипсов неисправностей, осмотра, пароля и пересчёте стоимости в CreateRepairModal', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error');
    let parentRenderCount = 0;

    function TrackedHarness() {
      parentRenderCount += 1;
      return React.createElement(CreateRepairModal, {
        opened: true,
        onClose: vi.fn(),
        staff: TEST_STAFF,
        currentStore: TEST_STORE,
      });
    }

    renderInCrmProviders(React.createElement(TrackedHarness));

    const problemArea = (await screen.findByPlaceholderText(
      /Выберите чипсы выше или допишите детали/i,
    )) as HTMLTextAreaElement;

    fireEvent.change(problemArea, {
      target: { value: 'После падения с высоты стола' },
    });

    fireEvent.click(screen.getByTestId('repair-fault-chip-Разбит дисплей'));
    fireEvent.click(screen.getByTestId(`repair-fault-chip-${WATER_DAMAGE_CHIP}`));

    expect(problemArea.value).toBe(
      'После падения с высоты стола; Разбит дисплей; После влаги',
    );
    expect(screen.getByTestId('repair-legal-disclaimer-alert')).toBeTruthy();

    // Переключаем чипс «Разбит дисплей» обратно -> ручной текст и «После влаги» остаются на месте
    fireEvent.click(screen.getByTestId('repair-fault-chip-Разбит дисплей'));
    expect(problemArea.value).toBe('После падения с высоты стола; После влаги');

    // Переключаем «Пароль не предоставлен» и чекбокс FMI
    fireEvent.click(screen.getByTestId('repair-passcode-not-provided-chip'));
    const passInput = screen.getByLabelText('Код-пароль устройства') as HTMLInputElement;
    expect(passInput.disabled).toBe(true);
    expect(passInput.placeholder).toBe(PASSCODE_NOT_PROVIDED_LABEL);

    fireEvent.click(screen.getByTestId('repair-fmi-disabled-checkbox'));

    // Проверяем детерминированную математику работ + запчастей − предоплаты
    const worksInput = screen.getByLabelText('Работы / услуги') as HTMLInputElement;
    const partsInput = screen.getByLabelText('Запчасти') as HTMLInputElement;
    const prepayInput = screen.getByLabelText('Предоплата') as HTMLInputElement;

    fireEvent.change(worksInput, { target: { value: '4500' } });
    fireEvent.change(partsInput, { target: { value: '3000' } });
    fireEvent.change(prepayInput, { target: { value: '1500' } });

    await waitFor(() => {
      const remainingEl = screen.getByTestId('repair-intake-remaining-due');
      expect(remainingEl.textContent?.replace(/\s+/g, ' ')).toContain('6 000');
    });

    const mathCheck = calculateRepairIntakeTotals({
      servicesSum: Number.NaN,
      partsCost: 3000,
      prepayment: 1500,
    });
    expect(Number.isNaN(mathCheck.remainingDueRub)).toBe(false);
    expect(mathCheck.remainingDueRub).toBe(1500);

    // Ни одного предупреждения React Maximum update depth exceeded и строго ограниченный счётчик рендеров оболочки
    const reactLoopErrors = consoleErrorSpy.mock.calls.filter((args) =>
      args.some((a) => String(a).includes('Maximum update depth exceeded')),
    );
    expect(reactLoopErrors).toEqual([]);
    expect(parentRenderCount).toBeLessThanOrEqual(3);

    consoleErrorSpy.mockRestore();
  });
});
