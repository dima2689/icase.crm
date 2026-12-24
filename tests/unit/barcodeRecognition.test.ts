import { beforeEach, describe, expect, it } from 'vitest';
import type { CategoryRecord } from '../../src/api/types';
import type { CatalogProduct } from '../../src/features/stock/deviceRecognitionDb';
import {
  applyCrmBackup,
  buildCrmBackupPayload,
  parseAndValidateBackup,
} from '../../src/features/settings/configBackupService';
import {
  getBuiltinRecognitionStats,
  LEARNED_EAN_STORAGE_KEY,
  LEARNED_TAC_STORAGE_KEY,
  learnDeviceFromReceipt,
  lookupDeviceByCode,
  lookupExpandedTac,
  parseBuiltinMpn,
} from '../../src/features/stock/deviceRecognitionDb';
import {
  classifyScannedCode,
  isValidImeiLuhn,
} from '../../src/utils/barcodeClassifier';

const SAMPLE_CATEGORIES: CategoryRecord[] = [
  { id: '101', name: 'Смартфоны Apple iPhone', parentId: null, isDevice: true, isUsed: false },
  { id: '102', name: 'Смартфоны Samsung Galaxy', parentId: null, isDevice: true, isUsed: false },
  { id: '103', name: 'Аксессуары', parentId: null, isDevice: false, isUsed: false },
];

const SAMPLE_CATALOG: CatalogProduct[] = [
  {
    id: '501',
    name: 'Apple iPhone 16 Pro 128GB Black Titanium',
    brand: 'Apple',
    model: 'iPhone 16 Pro',
    memory: '128GB',
    color: 'Black Titanium',
    barcode: '',
    categoryId: '101',
    price: 94990,
    cost: 84000,
    trackSerial: true,
    onSite: true,
  },
  {
    id: '502',
    name: 'Apple iPhone 16 Pro 256GB Natural Titanium',
    brand: 'Apple',
    model: 'iPhone 16 Pro',
    memory: '256GB',
    color: 'Natural Titanium',
    barcode: '',
    categoryId: '101',
    price: 103990,
    cost: 92900,
    trackSerial: true,
    onSite: true,
  },
  {
    id: '601',
    name: 'Samsung Galaxy S24 Ultra 256GB Black',
    brand: 'Samsung',
    model: 'Galaxy S24 Ultra',
    memory: '256GB',
    color: 'Black',
    barcode: '',
    categoryId: '102',
    price: 89990,
    cost: 78500,
    trackSerial: true,
    onSite: true,
  },
];

describe('barcodeClassifier: валидатор Луна (isValidImeiLuhn) и классификация штрихкодов', () => {
  it('корректно проверяет 15-значные IMEI Apple и Samsung по алгоритму Луна', () => {
    // Валидные IMEI Apple (TAC 35691418) и Samsung (TAC 35053379)
    expect(isValidImeiLuhn('356914180000129')).toBe(true);
    expect(isValidImeiLuhn('356914189999776')).toBe(true);
    expect(isValidImeiLuhn('350533791234566')).toBe(true);

    // Опечатка в контрольной (последней) цифре -> false
    expect(isValidImeiLuhn('356914180000120')).toBe(false);
    expect(isValidImeiLuhn('356914189999777')).toBe(false);
    expect(isValidImeiLuhn('350533791234561')).toBe(false);

    // Некорректная длина или буквы -> false
    expect(isValidImeiLuhn('35691418000012')).toBe(false);
    expect(isValidImeiLuhn('3569141800001299')).toBe(false);
    expect(isValidImeiLuhn('35691418000012A')).toBe(false);
  });

  it('классифицирует EAN-13 / UPC-A, Apple MPN (включая 1P), Samsung MPN, IMEI с префиксом и 10/12-значные S/N', () => {
    // 1. EAN-13 и UPC-A (12–13 цифр)
    expect(classifyScannedCode('0195949821899')).toEqual({
      type: 'ean',
      value: '0195949821899',
      raw: '0195949821899',
    });
    expect(classifyScannedCode('195949821899')).toEqual({
      type: 'ean',
      value: '195949821899',
      raw: '195949821899',
    });

    // 2. Apple MPN (обычный и со штрихкода коробки с префиксом 1P)
    expect(classifyScannedCode('MYND3ZP/A')).toEqual({
      type: 'mpn',
      value: 'MYND3ZP/A',
      raw: 'MYND3ZP/A',
    });
    expect(classifyScannedCode('1PMTUX3LL/A')).toEqual({
      type: 'mpn',
      value: 'MTUX3LL/A',
      raw: '1PMTUX3LL/A',
    });

    // 3. Samsung MPN
    expect(classifyScannedCode('SM-S928BZKDSER')).toEqual({
      type: 'mpn',
      value: 'SM-S928BZKDSER',
      raw: 'SM-S928BZKDSER',
    });
    expect(classifyScannedCode('SM-A556E/DS')).toEqual({
      type: 'mpn',
      value: 'SM-A556E/DS',
      raw: 'SM-A556E/DS',
    });

    // 4. IMEI с префиксом IMEI:, пробелами и дефисами
    const validImei = classifyScannedCode('IMEI: 356914-18-0000-129');
    expect(validImei).toEqual({
      type: 'imei',
      value: '356914180000129',
      raw: 'IMEI: 356914-18-0000-129',
      tac: '35691418',
      luhnValid: true,
    });

    const badLuhnImei = classifyScannedCode('IMEI1: 356914 18 0000 123');
    expect(badLuhnImei.type).toBe('imei');
    expect(badLuhnImei.luhnValid).toBe(false);

    // 5. 10-значный и 12-значный серийный номер Apple / Dyson (включая префикс коробки S и S/N:)
    expect(classifyScannedCode('F2LXK901Q2')).toEqual({
      type: 'serial',
      value: 'F2LXK901Q2',
      raw: 'F2LXK901Q2',
    });
    expect(classifyScannedCode('SF2LXK901Q2')).toEqual({
      type: 'serial',
      value: 'F2LXK901Q2',
      raw: 'SF2LXK901Q2',
    });
    expect(classifyScannedCode('S/N: c02zk123md6m')).toEqual({
      type: 'serial',
      value: 'C02ZK123MD6M',
      raw: 'S/N: c02zk123md6m',
    });
  });
});

describe('deviceRecognitionDb: расширенная база TAC/MPN, самообучение и резервное копирование', () => {
  beforeEach(() => {
    window.localStorage.removeItem(LEARNED_EAN_STORAGE_KEY);
    window.localStorage.removeItem(LEARNED_TAC_STORAGE_KEY);
  });

  it('распознаёт Apple iPhone 11–17 / iPad и Samsung Galaxy S21–S26 / Fold / Flip / A15–A56 по TAC и MPN', () => {
    const stats = getBuiltinRecognitionStats();
    expect(stats.tacCount).toBeGreaterThanOrEqual(150);
    expect(stats.appleMpnStemsCount).toBeGreaterThanOrEqual(80);
    expect(stats.samsungMpnPrefixesCount).toBeGreaterThanOrEqual(45);

    expect(lookupExpandedTac('35901717')?.model).toBe('iPhone 17 Pro Max');
    expect(lookupExpandedTac('35102603')?.model).toBe('Galaxy S26 Ultra');
    expect(lookupExpandedTac('35730606')?.model).toBe('Galaxy Z Fold 6');
    expect(lookupExpandedTac('35149208')?.model).toBe('Galaxy A56');

    expect(parseBuiltinMpn('MYNK3ZP/A')).toEqual({
      brand: 'Apple',
      model: 'iPhone 16 Pro',
      storage: '256GB',
      color: 'Natural Titanium',
    });
    expect(parseBuiltinMpn('SM-S928BZKDSER')).toEqual({
      brand: 'Samsung',
      model: 'Galaxy S24 Ultra',
      storage: '256GB',
      color: 'Black',
    });

    // Скан MPN коробки Apple выбирает точную модификацию 256GB Natural Titanium (id '502', а не 128GB '501')
    const appleHit = lookupDeviceByCode('1PMYNK3CH/A', SAMPLE_CATALOG, SAMPLE_CATEGORIES);
    expect(appleHit?.source).toBe('builtin_mpn');
    expect(appleHit?.modelId).toBe('502');
    expect(appleHit?.categoryId).toBe('101');
    expect(appleHit?.storage).toBe('256GB');
    expect(appleHit?.color).toBe('Natural Titanium');
    expect(appleHit?.retailPrice).toBe(103990);
  });

  it('выполняет цикл самообучения (learnDeviceFromReceipt -> lookupDeviceByCode) с высшим приоритетом и сохранением в JSON-бэкап', () => {
    const unknownEan = '0195949771122';
    const customImei = '359988770000116';

    // До обучения новый EAN не знаком системе
    expect(lookupDeviceByCode(unknownEan, SAMPLE_CATALOG, SAMPLE_CATEGORIES)).toBeNull();

    // Кладовщик один раз принимает товар с этим EAN и IMEI
    learnDeviceFromReceipt({
      ean: unknownEan,
      mpn: '1PMYNK3ZP/A',
      imei: customImei,
      modelId: 502,
      modelName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
      categoryId: 101,
      brand: 'Apple',
      storage: '256GB',
      color: 'Natural Titanium',
      retailPrice: 105990,
      purchasePrice: 93500,
    });

    // Повторный скан этого EAN мгновенно возвращает обученные строковые modelId, categoryId, storage, color и цену
    const learnedEanHit = lookupDeviceByCode(unknownEan, SAMPLE_CATALOG, SAMPLE_CATEGORIES);
    expect(learnedEanHit?.source).toBe('learned_ean');
    expect(learnedEanHit?.modelId).toBe('502');
    expect(learnedEanHit?.categoryId).toBe('101');
    expect(learnedEanHit?.storage).toBe('256GB');
    expect(learnedEanHit?.color).toBe('Natural Titanium');
    expect(learnedEanHit?.retailPrice).toBe(105990);

    // Повторный скан другого экземпляра с тем же новым TAC (35998877) распознаёт модель из crm_learned_tac_map_v1
    const learnedTacHit = lookupDeviceByCode('359988779999220', SAMPLE_CATALOG, SAMPLE_CATEGORIES);
    expect(learnedTacHit?.source).toBe('learned_tac');
    expect(learnedTacHit?.modelId).toBe('502');
    expect(learnedTacHit?.categoryId).toBe('101');

    // Проверка включения crm_learned_ean_map_v1 и crm_learned_tac_map_v1 в единый JSON-бэкап configBackupService
    const backupPayload = buildCrmBackupPayload({ includeSecrets: true });
    expect(backupPayload.sections.learnedDevices?.learnedEanMap[unknownEan]?.modelId).toBe('502');
    expect(backupPayload.sections.learnedDevices?.learnedTacMap['35998877']?.modelId).toBe('502');

    const validated = parseAndValidateBackup(JSON.stringify(backupPayload));
    window.localStorage.removeItem(LEARNED_EAN_STORAGE_KEY);
    window.localStorage.removeItem(LEARNED_TAC_STORAGE_KEY);

    applyCrmBackup(validated.backup, 'replace');
    expect(lookupDeviceByCode(unknownEan, SAMPLE_CATALOG, SAMPLE_CATEGORIES)?.modelId).toBe('502');
    expect(lookupDeviceByCode('359988779999220', SAMPLE_CATALOG, SAMPLE_CATEGORIES)?.modelId).toBe('502');
  });
});
