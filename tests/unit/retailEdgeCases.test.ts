import * as fs from 'node:fs';
import * as path from 'node:path';
import { QueryClient } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShiftRecord, StockRow } from '../../src/api/types';
import {
  COMPLETED_OPERATIONS_STORAGE_KEY,
  createOperationId,
  DuplicateOperationError,
  executeIdempotentOperation,
  getCompletedOperationsRegistry,
  isOperationCompleted,
  MAX_COMPLETED_OPERATIONS,
  resetIdempotencyRegistryForTests,
} from '../../src/core/api/idempotencyGuard';
import { createTimedFetch } from '../../src/core/api/serverClock';
import {
  formatLocalCalendarDay,
  invalidateMidnightRolloverQueries,
  isOpenShiftFromPreviousDay,
  pruneStaleInactiveQueryCaches,
  YESTERDAY_SHIFT_BANNER_TEXT,
} from '../../src/core/boot/useLongRunningSessionGuard';
import { fromKopeks, toKopeks } from '../../src/core/format';
import {
  addMoneyExact,
  computeExactLineDiscountKopeks,
  computeExactPosReceiptTotals,
  computeExactShiftDrawerBalanceKopeks,
  kopeksToMoneyExact,
  moneyToKopeksExact,
} from '../../src/core/money/cashMath';
import {
  cleanHardwareScan,
  isFocusedInteractiveButton,
} from '../../src/core/scanner/cleanHardwareScan';
import {
  BACKUP_REMINDER_INTERVAL_MS,
  CRM_BACKUP_REMINDER_STORAGE_KEY,
  evaluateWeeklyBackupReminder,
  loadBackupReminderState,
  recordCrmBackupCompleted,
  sendCrmBackupToOwnerTelegram,
} from '../../src/features/settings/configBackupService';
import { LEARNED_EAN_STORAGE_KEY } from '../../src/features/stock/deviceRecognitionDb';
import {
  exportCanvasToPngBlob,
  releaseCanvasMemory,
} from '../../src/features/stock/avitoCardCanvas';
import { matchAndCalculatePriceImport } from '../../src/features/stock/priceImportMatcher';
import { autoDetectColumns, parsePriceFile } from '../../src/features/stock/priceImportParser';
import { useBarcodeScanner } from '../../src/hooks/useBarcodeScanner';
import { classifyScannedCode } from '../../src/utils/barcodeClassifier';
import {
  IOS_SAFE_IMAGE_ACCEPT_MIMES,
  IOS_SAFE_IMAGE_ACCEPT_STRING,
  isHeicOrHeifFile,
} from '../../src/utils/imageCompression';
import {
  decodePriceCsvBuffer,
  detectSafeCsvDelimiter,
  evaluateDangerousPriceDrop,
  sanitizePriceCellValue,
} from '../../src/utils/safePriceImport';
import { calculateReceiptTotals, SaleFormSchema } from '../../src/validators/sale.schema';

/**
 * Кодирует кириллическую строку в однобайтовый буфер Windows-1251 (CP1251) для проверки прайсов из 1С / Excel RU.
 */
function encodeWindows1251(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code === 0x0401) {
      bytes.push(0xa8); // Ё
    } else if (code === 0x0451) {
      bytes.push(0xb8); // ё
    } else if (code === 0x2116) {
      bytes.push(0xb9); // №
    } else if (code >= 0x0410 && code <= 0x044f) {
      bytes.push(code - 0x0410 + 0xc0); // А..я -> 0xC0..0xFF
    } else if (code === 0x20bd) {
      // Символ ₽ в CP1251 отсутствует — в 1С заменяется на "руб."
      bytes.push(0xf0, 0xf3, 0xe1, 0x2e);
    } else {
      bytes.push(0x20);
    }
  }
  return new Uint8Array(bytes);
}

function makeStockRow(overrides: Partial<StockRow>): StockRow {
  return {
    rowId: overrides.rowId ?? 'row-1',
    isSerialized: overrides.isSerialized ?? true,
    unitId: overrides.unitId ?? 'unit-1',
    productId: overrides.productId ?? 'prod-1',
    model: overrides.model ?? 'Apple iPhone 16 Pro 256GB Natural Titanium',
    sku: overrides.sku ?? 'MTUW3ZP/A',
    barcode: overrides.barcode ?? '0195949821899',
    memory: overrides.memory ?? '256GB',
    color: overrides.color ?? 'Natural Titanium',
    categoryId: overrides.categoryId ?? '101',
    categoryName: overrides.categoryName ?? 'Смартфоны Apple',
    conditionKind: overrides.conditionKind ?? 'new',
    conditionLabel: overrides.conditionLabel ?? 'Новый',
    rawCondition: overrides.rawCondition ?? 'Новый',
    imei: overrides.imei ?? '356914180000129',
    imei2: overrides.imei2 ?? '',
    serialNo: overrides.serialNo ?? 'F2LX8K9Q12',
    codeDisplay: overrides.codeDisplay ?? '356914180000129',
    warehouseId: overrides.warehouseId ?? 'wh-1',
    warehouseName: overrides.warehouseName ?? 'ТЦ Союз',
    pointId: overrides.pointId ?? 'pt-1',
    pointName: overrides.pointName ?? 'ТЦ Союз',
    status: overrides.status ?? 'in_stock',
    qty: overrides.qty ?? 1,
    price: overrides.price ?? 119990,
    oldPrice: overrides.oldPrice ?? null,
    cost: overrides.cost ?? 98000,
    batteryHealth: overrides.batteryHealth ?? null,
    kit: overrides.kit ?? '',
    note: overrides.note ?? '',
    onSite: overrides.onSite ?? true,
    wooId: overrides.wooId ?? null,
    createdAt: overrides.createdAt ?? '2026-12-20T10:00:00Z',
  };
}

describe('8 эксплуатационных предохранителей розничной торговли (Retail Edge Cases)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetIdempotencyRegistryForTests();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('1. Аппаратная защита 2D-сканера (префиксы S / 1P, GS1 control chars, защита <button>)', () => {
    it('срезает управляющие ASCII/GS1 коды, ведущий S у 11/13-значных S/N Apple и 1P у MPN, сохраняя ЙЦУКЕН -> QWERTY', () => {
      // 11-символьный штрихкод коробки Apple ('S' + 10-значный S/N) с GS1 разделителями и \r\n
      expect(
        cleanHardwareScan('\x1DSF2LX8K9Q12\x1E\r\n', { field: 'serial' }),
      ).toBe('F2LX8K9Q12');

      // 13-символьный штрихкод коробки MacBook/Dyson ('S' + 12-значный S/N) + авто-режим
      expect(cleanHardwareScan('\tSC02ZK123MD6R\n')).toBe('C02ZK123MD6R');

      // MPN с заводским префиксом 1P (включая русскую раскладку ЙЦУКЕН при быстром скане)
      expect(cleanHardwareScan('1PMTUW3ZP/A', { field: 'mpn' })).toBe('MTUW3ZP/A');
      expect(
        cleanHardwareScan('1зьнтл3яз.ф\x04', { field: 'mpn', interKeyMs: 12 }),
      ).toBe('MYNK3ZP/A');

      // Не трогает артикулы Samsung SM-S928B / SMS928BZKDSER (13 символов на 'S', но это Samsung MPN!)
      expect(cleanHardwareScan('SMS928BZKDSER')).toBe('SMS928BZKDSER');
      expect(classifyScannedCode('1PHD07-DYSON')).toEqual({
        type: 'mpn',
        value: 'HD07-DYSON',
        raw: '1PHD07-DYSON',
      });
    });

    it('перехватывает быстрый пакет сканера + Enter на сфокусированном <button>, блокируя случайный клик по «Оплатить»', () => {
      const payButton = document.createElement('button');
      payButton.type = 'button';
      payButton.textContent = 'Оплатить';
      const onPayClick = vi.fn();
      payButton.addEventListener('click', onPayClick);
      document.body.appendChild(payButton);
      payButton.focus();

      expect(document.activeElement).toBe(payButton);
      expect(isFocusedInteractiveButton(document.activeElement)).toBe(true);

      const scannedCodes: string[] = [];
      const { unmount } = renderHook(() =>
        useBarcodeScanner({
          enabled: true,
          onScan: (code) => scannedCodes.push(code),
        }),
      );

      const rawBurst = '1PMTUW3ZP/A';
      let ts = 1000;
      for (const ch of rawBurst) {
        ts += 8;
        const kd = new KeyboardEvent('keydown', {
          key: ch,
          bubbles: true,
          cancelable: true,
        });
        Object.defineProperty(kd, 'timeStamp', { value: ts });
        payButton.dispatchEvent(kd);
      }

      ts += 8;
      const enterEvent = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(enterEvent, 'timeStamp', { value: ts });
      const notCancelled = payButton.dispatchEvent(enterEvent);

      // Даже если браузер пытается диспатчить синтетический click вслед за Enter — он подавлен!
      payButton.click();

      expect(notCancelled).toBe(false);
      expect(enterEvent.defaultPrevented).toBe(true);
      expect(onPayClick).toHaveBeenCalledTimes(0);
      expect(scannedCodes).toEqual(['MTUW3ZP/A']);

      unmount();
    });
  });

  describe('2. Дедупликация operationId и X-Idempotency-Key при моргании сети', () => {
    it('передаёт X-Idempotency-Key, блокирует повторный вызов завершённого operationId и хранит ровно 200 последних ключей', async () => {
      const opId = createOperationId();
      const observedHeaders: Array<string | null> = [];

      const mockBaseFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const hdrs = new Headers(init?.headers);
        observedHeaders.push(hdrs.get('X-Idempotency-Key'));
        return new Response(JSON.stringify({ ok: true, saleNum: 'ЧК-777' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      const timedFetch = createTimedFetch(mockBaseFetch as unknown as typeof fetch);

      // 1-я попытка падает по сетевому таймауту -> operationId НЕ помечается завершённым!
      let shouldFailNetwork = true;
      const mutationFn = vi.fn(async () => {
        if (shouldFailNetwork) {
          throw new Error('NetworkError when attempting to fetch resource');
        }
        const res = await timedFetch('https://crm.example/rest/v1/rpc/pos_sale', {
          method: 'POST',
        });
        return (await res.json()) as { ok: boolean; saleNum: string };
      });

      await expect(
        executeIdempotentOperation(opId, mutationFn, { kind: 'pos_sale' }),
      ).rejects.toThrow(/NetworkError/);
      expect(isOperationCompleted(opId)).toBe(false);

      // 2-я попытка (повторный клик после моргания сети с тем же operationId) проходит успешно
      shouldFailNetwork = false;
      const firstSuccess = await executeIdempotentOperation(opId, mutationFn, {
        kind: 'pos_sale',
      });
      expect(firstSuccess).toEqual({ ok: true, saleNum: 'ЧК-777' });
      expect(observedHeaders).toEqual([opId]);
      expect(isOperationCompleted(opId)).toBe(true);
      expect(mutationFn).toHaveBeenCalledTimes(2);

      // 3-я попытка с тем же operationId жестко блокируется локальным реестром (mutationFn НЕ вызывается!)
      await expect(
        executeIdempotentOperation(opId, mutationFn, { kind: 'pos_sale' }),
      ).rejects.toThrow(DuplicateOperationError);
      expect(mutationFn).toHaveBeenCalledTimes(2);

      // Проверяем ограничение кольцевого буфера в localStorage на 200 записей
      for (let i = 0; i < 215; i += 1) {
        await executeIdempotentOperation(`op-bulk-${i}`, async () => i);
      }
      const registry = getCompletedOperationsRegistry();
      expect(registry).toHaveLength(MAX_COMPLETED_OPERATIONS);
      expect(registry[0]?.id).toBe('op-bulk-15');
      expect(registry[registry.length - 1]?.id).toBe('op-bulk-214');
      expect(window.localStorage.getItem(COMPLETED_OPERATIONS_STORAGE_KEY)).toBeTruthy();
    });
  });

  describe('3. Целочисленная математика чека POS, скидок, Trade-In и сплит-оплаты', () => {
    it('считает без погрешности 0.1 + 0.2 и блокирует сплит-оплату при любом расхождении или отрицательной части', () => {
      expect(addMoneyExact(0.1, 0.2)).toBe(0.3);
      expect(moneyToKopeksExact(19.99)).toBe(1999);
      expect(kopeksToMoneyExact(1999)).toBe(19.99);
      expect(toKopeks(0.1) + toKopeks(0.2)).toBe(30);
      expect(fromKopeks(toKopeks(0.1) + toKopeks(0.2))).toBe(0.3);

      // Целочисленная сверка кассовой смены без дрейфа плавающей точки
      const shiftReconcile = computeExactShiftDrawerBalanceKopeks({
        openCashRub: 5000.1,
        cashSalesRub: 74990.2,
        cashInRub: 1000,
        cashRefundsRub: 990.3,
        encashmentRub: 50000,
        expensesRub: 1500,
      });
      expect(shiftReconcile.currentDrawerKopeks).toBe(2850000);
      expect(shiftReconcile.currentDrawerRub).toBe(28500);

      // Корзина: iPhone 119 990 ₽ (скидка 5% = 5 999.50 ₽) + Чехол 2 шт. по 2 490 ₽ (скидка 480.50 ₽)
      // Итого товаров: 119 990 + 4 980 = 124 970 ₽; скидки = 6 480 ₽ -> subtotal = 118 490 ₽.
      // Trade-In зачёт = 38 490 ₽ -> Итого к доплате = 80 000 ₽.
      const phoneDiscRub = kopeksToMoneyExact(
        computeExactLineDiscountKopeks(119990, 1, 'percent', 5),
      );
      expect(phoneDiscRub).toBe(5999.5);

      const baseCart = {
        items: [
          {
            lineId: 'l1',
            kind: 'product' as const,
            isCustom: false,
            productId: 'p1',
            unitId: 'u1',
            name: 'iPhone 16 Pro 256GB',
            imei: '356914180000129',
            serialNo: '',
            trackSerial: true,
            maxQty: 1,
            qty: 1,
            price: 119990,
            discount: phoneDiscRub,
            discountMode: 'percent' as const,
            discountInput: 5,
            comment: '',
          },
          {
            lineId: 'l2',
            kind: 'product' as const,
            isCustom: false,
            productId: 'p2',
            unitId: null,
            name: 'Чехол MagSafe',
            imei: '',
            serialNo: '',
            trackSerial: false,
            maxQty: 10,
            qty: 2,
            price: 2490,
            discount: 480.5,
            discountMode: 'rub' as const,
            discountInput: 480.5,
            comment: '',
          },
        ],
        customerPhone: '',
        customerName: '',
        tradeIn: {
          enabled: true,
          device: 'iPhone 13 Pro 128GB',
          imei: '356914189999776',
          amount: 38490,
          alreadyReceivedToStock: true,
        },
        prepaidDeposit: 0,
        paymentMode: 'split' as const,
        cashReceived: '',
      };

      // Сбалансированный сплит: Нал 30 000 + Карта 35 000 + СБП 15 000 + Trade-In 38 490 = 118 490 ₽
      const balanced = calculateReceiptTotals({
        ...baseCart,
        splitCash: 30000,
        splitCard: 35000,
        splitSbp: 15000,
      });
      expect(balanced.subtotalKopeks).toBe(118490 * 100);
      expect(balanced.totalKopeks).toBe(80000 * 100);
      expect(balanced.isSplitBalanced).toBe(true);
      expect(balanced.splitBlockHint).toBeNull();
      expect(
        SaleFormSchema.safeParse({
          ...baseCart,
          splitCash: 30000,
          splitCard: 35000,
          splitSbp: 15000,
        }).success,
      ).toBe(true);

      // Расхождение на 100 ₽ (недоплата) -> блокировка кнопки «Пробить чек» с понятной подсказкой
      const underpaid = calculateReceiptTotals({
        ...baseCart,
        splitCash: 29900,
        splitCard: 35000,
        splitSbp: 15000,
      });
      expect(underpaid.isSplitBalanced).toBe(false);
      expect(underpaid.splitBlockHint).toContain('100 ₽');
      expect(
        SaleFormSchema.safeParse({
          ...baseCart,
          splitCash: 29900,
          splitCard: 35000,
          splitSbp: 15000,
        }).success,
      ).toBe(false);

      // Попытка передать отрицательную часть сплита -> блокировка
      const negativeSplit = computeExactPosReceiptTotals({
        ...baseCart,
        splitCash: -5000,
        splitCard: 85000,
        splitSbp: 0,
      });
      expect(negativeSplit.hasNegativeSplitPart).toBe(true);
      expect(negativeSplit.isSplitBalanced).toBe(false);
      expect(negativeSplit.splitBlockHint).toContain('отрицательными');
    });
  });

  describe('4. Безопасный импорт CSV в Windows-1251 и защита от падения цены > 40% или 0 ₽', () => {
    it('автоматически декодирует Windows-1251 с разделителем ";" и блокирует автовыбор при падении цены > 40% или 0 ₽', async () => {
      const csvWin1251Text = [
        'Артикул;Наименование;Закупка;Розница',
        'MTUW3ZP/A;Apple iPhone 16 Pro 256GB Natural Titanium;96 000 руб.;114 990 руб.',
        'MYND3ZP/A;Apple iPhone 15 128GB Black;55 000 руб.;45 000 руб.',
        'MQ9T3ZP/A;Apple AirPods Pro 2 USB-C;18 000 руб.;0 руб.',
      ].join('\r\n');

      const cp1251Bytes = encodeWindows1251(csvWin1251Text);

      // Декодирование буфера при выбранном по умолчанию UTF-8 автоматически переключается на windows-1251
      const decoded = decodePriceCsvBuffer(cp1251Bytes, 'UTF-8');
      expect(decoded.detectedEncoding).toBe('windows-1251');
      expect(decoded.text).toContain('Наименование');
      expect(detectSafeCsvDelimiter(decoded.text)).toBe(';');
      expect(sanitizePriceCellValue('74 990 ₽')).toBe(74990);
      expect(sanitizePriceCellValue('0 ₽')).toBe(0);

      // Полный парсинг File с байтами Windows-1251
      const file = new File([cp1251Bytes], 'supplier_1c_price.csv', { type: 'text/csv' });
      const parsedFile = await parsePriceFile(file, 'UTF-8');
      expect(parsedFile.detectedEncoding).toBe('windows-1251');
      expect(parsedFile.detectedDelimiter).toBe(';');
      expect(parsedFile.rows).toHaveLength(3);

      const columns = autoDetectColumns(parsedFile.headers);
      const stock: StockRow[] = [
        makeStockRow({
          productId: 'p-16pro',
          sku: 'MTUW3ZP/A',
          model: 'Apple iPhone 16 Pro 256GB Natural Titanium',
          price: 119990,
          cost: 98000,
        }),
        makeStockRow({
          rowId: 'row-2',
          unitId: 'unit-2',
          productId: 'p-15',
          sku: 'MYND3ZP/A',
          model: 'Apple iPhone 15 128GB Black',
          price: 84990,
          cost: 68000,
        }),
        makeStockRow({
          rowId: 'row-3',
          unitId: 'unit-3',
          productId: 'p-airpods',
          sku: 'MQ9T3ZP/A',
          model: 'Apple AirPods Pro 2 USB-C',
          categoryName: 'Наушники Apple',
          price: 24990,
          cost: 18500,
        }),
      ];

      const matchRes = matchAndCalculatePriceImport(parsedFile.rows, columns, stock, {
        mode: 'retail_from_file',
        preferDiscountPrice: true,
        markupType: 'percent',
        markupValue: 15,
        rounding: 'none',
      });

      expect(matchRes.matched).toHaveLength(3);
      expect(matchRes.dangerousCount).toBe(2);

      // 1) Обычное снижение цены ~4.2% (119 990 -> 114 990) — безопасно и выбрано по умолчанию
      const safeRow = matchRes.matched.find((r) => r.product.productId === 'p-16pro');
      expect(safeRow?.newRetailPrice).toBe(114990);
      expect(safeRow?.isDangerousPriceDrop).toBe(false);
      expect(safeRow?.selected).toBe(true);

      // 2) Падение цены > 40% (84 990 -> 45 000 = -47.1%) — помечено предупреждением и НЕ выбрано!
      const steepDropRow = matchRes.matched.find((r) => r.product.productId === 'p-15');
      expect(steepDropRow?.isDangerousPriceDrop).toBe(true);
      expect(steepDropRow?.dangerousDropReason).toBe('steep_drop');
      expect(steepDropRow?.selected).toBe(false);

      // 3) Опечатка "0 руб." (24 990 -> 0) — помечено предупреждением и НЕ выбрано!
      const zeroRow = matchRes.matched.find((r) => r.product.productId === 'p-airpods');
      expect(zeroRow?.newRetailPrice).toBe(0);
      expect(zeroRow?.isDangerousPriceDrop).toBe(true);
      expect(zeroRow?.dangerousDropReason).toBe('zero_price');
      expect(zeroRow?.selected).toBe(false);

      expect(evaluateDangerousPriceDrop(100_000, 59_000).isDangerous).toBe(true);
      expect(evaluateDangerousPriceDrop(100_000, 60_000).isDangerous).toBe(false);
    });
  });

  describe('5–8. iOS Safari, 24/7 переход через полночь, Tainted Canvas и 1-Click Бэкап в Telegram', () => {
    it('проверяет CSS-правила iOS Safari (16px, 100dvh, safe-area) и защиту от HEIC', () => {
      const cssPath = path.resolve(process.cwd(), 'src/styles/app.css');
      const cssText = fs.readFileSync(cssPath, 'utf-8');
      expect(cssText).toContain('font-size: 16px !important');
      expect(cssText).toContain('100dvh');
      expect(cssText).toContain('calc(12px + env(safe-area-inset-bottom, 0px))');

      expect(IOS_SAFE_IMAGE_ACCEPT_STRING).toBe('image/jpeg,image/png,image/webp');
      expect(IOS_SAFE_IMAGE_ACCEPT_MIMES).toEqual([
        'image/jpeg',
        'image/png',
        'image/webp',
      ]);
      expect(isHeicOrHeifFile({ name: 'IMG_4021.HEIC', type: 'image/heic' })).toBe(true);
      expect(isHeicOrHeifFile({ name: 'IMG_4021.jpg', type: 'image/jpeg' })).toBe(false);

      for (const relFile of [
        'src/features/stock/StockDevicePhotosBlock.tsx',
        'src/features/stock/AvitoCardGeneratorModal.tsx',
        'src/features/marketing/PublishTelegramModal.tsx',
        'src/pages/printing/TemplateDesignerTab.tsx',
      ]) {
        const src = fs.readFileSync(path.resolve(process.cwd(), relFile), 'utf-8');
        expect(src).toContain('accept="image/jpeg,image/png,image/webp"');
      }
    });

    it('обнаруживает открытую вчерашнюю смену после 00:00, инвалидирует дневные запросы и чистит неактивные кэши', async () => {
      const yesterdayShift: Pick<ShiftRecord, 'status' | 'openedAt'> = {
        status: 'open',
        openedAt: '2026-12-26T09:15:00',
      };
      const todayNoon = new Date('2026-12-27T12:00:00').getTime();
      const sameDayEvening = new Date('2026-12-26T21:30:00').getTime();

      expect(formatLocalCalendarDay(todayNoon)).toBe('2026-12-27');
      expect(isOpenShiftFromPreviousDay(yesterdayShift, todayNoon)).toBe(true);
      expect(isOpenShiftFromPreviousDay(yesterdayShift, sameDayEvening)).toBe(false);
      expect(YESTERDAY_SHIFT_BANNER_TEXT).toBe(
        'Наступил новый день — закройте вчерашнюю смену перед началом продаж',
      );

      const qc = new QueryClient();
      qc.setQueryData(['summary', 'pt-1'], { revenue: 100 });
      qc.setQueryData(['catalog-static'], { items: [] });

      const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
      await invalidateMidnightRolloverQueries(qc);
      expect(invalidateSpy).toHaveBeenCalledTimes(1);

      // Запрос без подписчиков старше 45 минут мягко удаляется из памяти без сброса свежих запросов
      const removed = pruneStaleInactiveQueryCaches(
        qc,
        Date.now() + 60 * 60 * 1000,
        45 * 60 * 1000,
      );
      expect(removed).toBe(2);
    });

    it('обнуляет размеры Canvas при закрытии модалки и защищает экспорт PNG от Tainted Canvas SecurityError', async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 1200;
      const clearRectSpy = vi.fn();
      const stubCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        quadraticCurveTo: vi.fn(),
        closePath: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        clip: vi.fn(),
        arc: vi.fn(),
        fillRect: vi.fn(),
        clearRect: clearRectSpy,
        fillText: vi.fn(),
        drawImage: vi.fn(),
        measureText: (s: string) => ({ width: s.length * 10 }),
        createLinearGradient: () => ({ addColorStop: vi.fn() }),
      } as unknown as CanvasRenderingContext2D;
      canvas.getContext = vi.fn(() => stubCtx) as unknown as typeof canvas.getContext;

      let callCount = 0;
      canvas.toBlob = ((cb: BlobCallback) => {
        callCount += 1;
        if (callCount === 1) {
          const secErr = new Error('The canvas has been tainted by cross-origin data.');
          secErr.name = 'SecurityError';
          throw secErr;
        }
        cb(new Blob(['png-binary'], { type: 'image/png' }));
      }) as typeof canvas.toBlob;

      const fallbackBlob = await exportCanvasToPngBlob(canvas, {
        format: 'avito_4_3',
        title: 'iPhone 15 Pro 256GB',
        priceRub: 79990,
        image: null,
      });
      expect(fallbackBlob).toBeInstanceOf(Blob);
      expect(fallbackBlob.size).toBeGreaterThan(0);
      expect(callCount).toBe(2);

      releaseCanvasMemory(canvas);
      expect(clearRectSpy).toHaveBeenCalled();
      expect(canvas.width).toBe(0);
      expect(canvas.height).toBe(0);
    });

    it('отправляет JSON-бэкап настроек владельцу в Telegram через sendDocument и отслеживает 7-дневное напоминание', async () => {
      window.localStorage.setItem(
        'crm_telegram_alerts_config',
        JSON.stringify({
          enabled: true,
          botToken: '123456:ABCDEF_TEST_TOKEN',
          chatId: '987654321',
          discountThresholdPercent: 10,
          events: {},
        }),
      );
      window.localStorage.setItem(
        LEARNED_EAN_STORAGE_KEY,
        JSON.stringify({
          '0195949821899': {
            code: '0195949821899',
            modelName: 'iPhone 16 Pro 256GB',
            updatedAt: '2026-12-27T10:00:00Z',
          },
        }),
      );

      // До первого бэкапа при наличии новой записи в базе сканера напоминание активно
      const initialReminder = evaluateWeeklyBackupReminder(Date.now());
      expect(initialReminder.shouldRemind).toBe(true);
      expect(initialReminder.addedLearnedCount).toBeGreaterThanOrEqual(1);

      const capturedRequests: Array<{ url: string; init?: RequestInit }> = [];
      const fakeFetch: typeof fetch = async (input, init) => {
        capturedRequests.push({ url: String(input), init });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const sendRes = await sendCrmBackupToOwnerTelegram({
        includeSecrets: false,
        storeName: 'ТЦ Союз',
        fetcher: fakeFetch,
      });

      expect(sendRes.ok).toBe(true);
      expect(sendRes.sentCount).toBe(1);
      expect(sendRes.filename).toMatch(/^crm-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
      expect(capturedRequests[0]?.url).toContain('/sendDocument');
      expect(capturedRequests[0]?.init?.body).toBeInstanceOf(FormData);

      // Сразу после бэкапа напоминание погашено
      const rightAfterBackup = evaluateWeeklyBackupReminder(Date.now());
      expect(rightAfterBackup.shouldRemind).toBe(false);

      // Если база выросла ещё на 1 запись и прошло > 7 дней — напоминание снова срабатывает 1 раз
      recordCrmBackupCompleted(Date.now() - BACKUP_REMINDER_INTERVAL_MS - 60_000);
      window.localStorage.setItem(
        LEARNED_EAN_STORAGE_KEY,
        JSON.stringify({
          '0195949821899': {
            code: '0195949821899',
            modelName: 'iPhone 16 Pro 256GB',
            updatedAt: '2026-12-27T10:00:00Z',
          },
          '0195949821905': {
            code: '0195949821905',
            modelName: 'iPhone 16 Pro Max 256GB',
            updatedAt: '2026-12-27T10:05:00Z',
          },
        }),
      );
      const afterWeekGrowth = evaluateWeeklyBackupReminder(Date.now());
      expect(afterWeekGrowth.shouldRemind).toBe(true);
      expect(afterWeekGrowth.addedLearnedCount).toBe(1);

      // Слот напоминания хранится в версионированном конверте createStorageSlot и самоисцеляется при битом JSON
      const rawSlot = JSON.parse(
        window.localStorage.getItem(CRM_BACKUP_REMINDER_STORAGE_KEY) || '{}',
      ) as { __v?: number; data?: unknown };
      expect(rawSlot.__v).toBe(1);

      window.localStorage.setItem(CRM_BACKUP_REMINDER_STORAGE_KEY, '{corrupted_json');
      expect(loadBackupReminderState()).toEqual({
        lastBackupAt: null,
        lastBackedUpLearnedCount: 0,
        lastReminderAt: null,
      });
    });
  });
});
