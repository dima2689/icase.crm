import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyCrmBackup,
  buildCrmBackupPayload,
  parseAndValidateBackup,
} from '../../src/features/settings/configBackupService';
import {
  addScannedCodeToBatchQueue,
  isReceiveAutoPrintEnabled,
  RECEIVE_AUTOPRINT_STORAGE_KEY,
  removeBatchQueueItem,
  setReceiveAutoPrintEnabled,
  type BatchStreamQueueItem,
} from '../../src/features/stock/batchReceiveQueue';
import {
  isScannerSoundEnabled,
  playScanError,
  playScanSuccess,
  playScanWarning,
  resetScannerAudioContextForTests,
  SCANNER_SOUND_STORAGE_KEY,
  setScannerSoundEnabled,
  toggleScannerSound,
} from '../../src/utils/scannerAudio';

describe('scannerAudio: Web Audio API отбивка сканера и флаг звука', () => {
  const originalAudioContext = globalThis.window?.AudioContext;

  beforeEach(() => {
    window.localStorage.clear();
    resetScannerAudioContextForTests();
  });

  afterEach(() => {
    if (globalThis.window) {
      Object.defineProperty(window, 'AudioContext', {
        configurable: true,
        writable: true,
        value: originalAudioContext,
      });
    }
    resetScannerAudioContextForTests();
    vi.restoreAllMocks();
  });

  it('не падает при отсутствии AudioContext в headless-среде и уважает флаг выключения звука', () => {
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    expect(isScannerSoundEnabled()).toBe(true);
    expect(() => playScanSuccess()).not.toThrow();
    expect(() => playScanError()).not.toThrow();
    expect(() => playScanWarning()).not.toThrow();

    expect(toggleScannerSound()).toBe(false);
    expect(isScannerSoundEnabled()).toBe(false);
    expect(window.localStorage.getItem(SCANNER_SOUND_STORAGE_KEY)).toBe('false');

    expect(setScannerSoundEnabled(true)).toBe(true);
    expect(isScannerSoundEnabled()).toBe(true);
  });

  it('генерирует корректные частоты Web Audio для success (~1200 Гц), error (280+220 Гц) и блокирует звук при mute', () => {
    const frequencies: number[] = [];
    const createOscillatorMock = vi.fn(() => ({
      type: 'sine',
      frequency: {
        setValueAtTime: vi.fn((hz: number) => {
          frequencies.push(hz);
        }),
      },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }));
    const createGainMock = vi.fn(() => ({
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    }));

    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      createOscillator = createOscillatorMock;
      createGain = createGainMock;
      resume = vi.fn().mockResolvedValue(undefined);
    }

    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: FakeAudioContext,
    });

    playScanSuccess();
    expect(frequencies).toEqual([1200]);

    frequencies.length = 0;
    playScanError();
    expect(frequencies).toEqual([280, 220]);

    frequencies.length = 0;
    playScanWarning();
    expect(frequencies).toEqual([600]);

    // Выключаем звук -> новые осцилляторы не создаются
    setScannerSoundEnabled(false);
    const callsBeforeMute = createOscillatorMock.mock.calls.length;
    playScanSuccess();
    playScanError();
    playScanWarning();
    expect(createOscillatorMock.mock.calls.length).toBe(callsBeforeMute);
  });
});

describe('batchReceiveQueue: логика очереди поточной приёмки, блокировка дублей и Luhn-предупреждение', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('добавляет уникальные IMEI и S/N, блокирует дубли в очереди и на складе, помечает несовпадение Луна и удаляет из очереди', () => {
    const existingRows = [
      {
        imei: '352433809999888',
        model: 'iPhone 16 Pro 256GB',
        pointName: 'ТЦ ЦУМ',
        status: 'in_stock' as const,
        qty: 1,
      },
      {
        imei: '356914180000129',
        model: 'iPhone 16 Pro 128GB (проданный)',
        pointName: 'ТЦ ЦУМ',
        status: 'sold' as const,
        qty: 0,
      },
    ];

    let queue: BatchStreamQueueItem[] = [];

    // 1. Валидный Luhn IMEI (даже если когда-то был продан status='sold', повторный выкуп Б/У разрешён!)
    const first = addScannedCodeToBatchQueue({
      rawCode: 'IMEI: 356914-18-0000-129',
      currentQueue: queue,
      existingRows,
      idGenerator: () => 'q-1',
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.item.code).toBe('356914180000129');
      expect(first.item.luhnValid).toBe(true);
      expect(first.item.luhnWarning).toBe(false);
      expect(first.item.submitTrackingType).toBe('imei');
      expect(first.sound).toBe('success');
      queue = first.nextQueue;
    }

    // 2. Повторный скан того же IMEI -> блокируется как дубль в очереди партии
    const dupInQueue = addScannedCodeToBatchQueue({
      rawCode: '356914180000129',
      currentQueue: queue,
      existingRows,
    });
    expect(dupInQueue.ok).toBe(false);
    if (!dupInQueue.ok) {
      expect(dupInQueue.reason).toBe('duplicate_in_queue');
      expect(dupInQueue.sound).toBe('error');
      expect(dupInQueue.message).toContain('#1');
      expect(dupInQueue.nextQueue).toHaveLength(1);
    }

    // 3. Скан активного IMEI со склада -> блокируется с указанием модели и точки
    const dupInStock = addScannedCodeToBatchQueue({
      rawCode: '352433809999888',
      currentQueue: queue,
      existingRows,
    });
    expect(dupInStock.ok).toBe(false);
    if (!dupInStock.ok) {
      expect(dupInStock.reason).toBe('duplicate_in_stock');
      expect(dupInStock.sound).toBe('error');
      expect(dupInStock.message).toContain('iPhone 16 Pro 256GB');
      expect(dupInStock.message).toContain('ТЦ ЦУМ');
      expect(dupInStock.nextQueue).toHaveLength(1);
    }

    // 4. 15-значный код с несовпадением контрольной цифры Луна -> добавляется с жёлтым флагом luhnWarning и submitTrackingType='serial'
    const luhnMismatch = addScannedCodeToBatchQueue({
      rawCode: '356914189999777',
      currentQueue: queue,
      existingRows,
      idGenerator: () => 'q-2',
    });
    expect(luhnMismatch.ok).toBe(true);
    if (luhnMismatch.ok) {
      expect(luhnMismatch.item.luhnValid).toBe(false);
      expect(luhnMismatch.item.luhnWarning).toBe(true);
      expect(luhnMismatch.item.submitTrackingType).toBe('serial');
      expect(luhnMismatch.sound).toBe('warning');
      queue = luhnMismatch.nextQueue;
    }

    // 5. Буквенно-цифровой серийный номер Apple S/N
    const serialRes = addScannedCodeToBatchQueue({
      rawCode: 'S/N: c02zk1xjlvdl',
      currentQueue: queue,
      existingRows,
      idGenerator: () => 'q-3',
    });
    expect(serialRes.ok).toBe(true);
    if (serialRes.ok) {
      expect(serialRes.item.code).toBe('C02ZK1XJLVDL');
      expect(serialRes.item.trackingType).toBe('serial');
      expect(serialRes.item.luhnWarning).toBe(false);
      queue = serialRes.nextQueue;
    }

    expect(queue).toHaveLength(3);

    // 6. Удаление элемента из очереди по id и по коду
    queue = removeBatchQueueItem(queue, 'q-2');
    expect(queue.map((i) => i.code)).toEqual(['356914180000129', 'C02ZK1XJLVDL']);

    queue = removeBatchQueueItem(queue, '356914180000129');
    expect(queue.map((i) => i.code)).toEqual(['C02ZK1XJLVDL']);
  });

  it('сохраняет и восстанавливает настройки звука сканера и авто-печати ценников через JSON-бэкап configBackupService', () => {
    expect(isReceiveAutoPrintEnabled()).toBe(false);
    setReceiveAutoPrintEnabled(true);
    setScannerSoundEnabled(false);

    expect(window.localStorage.getItem(RECEIVE_AUTOPRINT_STORAGE_KEY)).toBe('true');
    expect(window.localStorage.getItem(SCANNER_SOUND_STORAGE_KEY)).toBe('false');

    const exported = buildCrmBackupPayload();
    expect(exported.sections.workstation?.scannerSoundEnabled).toBe(false);
    expect(exported.sections.workstation?.receiveAutoPrint).toBe(true);

    const validated = parseAndValidateBackup(JSON.stringify(exported));
    expect(validated.sectionItems.some((s) => s.key === 'workstation')).toBe(true);

    window.localStorage.clear();
    expect(isScannerSoundEnabled()).toBe(true);
    expect(isReceiveAutoPrintEnabled()).toBe(false);

    applyCrmBackup(validated.backup, 'replace');
    expect(isScannerSoundEnabled()).toBe(false);
    expect(isReceiveAutoPrintEnabled()).toBe(true);
  });
});
