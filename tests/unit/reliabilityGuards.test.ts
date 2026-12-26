import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfile } from '../../src/api/types';
import {
  hydratePrintTemplatesFromIdb,
  listPrintTemplatesSync,
  PRINT_TEMPLATES_IDB_KEY,
} from '../../src/api/printTemplates';
import { loadMarketingConfig } from '../../src/features/marketing/marketingConfig';
import { loadTelegramAlertsConfig } from '../../src/features/notifications/telegramBotService';
import { loadWpMediaConfig } from '../../src/features/woocommerce/wpMediaConfig';
import {
  dismissOutboxItem,
  enqueueOutboxOperation,
  flushOutbox,
  getOutboxSnapshot,
  OFFLINE_OUTBOX_STORAGE_KEY,
  registerOutboxExecutor,
  resetOutboxForTests,
  resumeOutboxAfterAuth,
} from '../../src/services/offlineOutbox';
import { classifyScannedCode } from '../../src/utils/barcodeClassifier';
import {
  enforceClientSecretHygiene,
  enforceClientSecretHygieneForStaff,
  performSafeLogoutCleanup,
} from '../../src/utils/clientSecretHygiene';
import {
  CHUNK_RELOAD_TS_KEY,
  isChunkLoadError,
  triggerGuardedChunkReload,
} from '../../src/utils/lazyWithRetry';
import { idbGet } from '../../src/utils/offlineCache';
import {
  convertRuToEnKeymap,
  normalizeScannerCode,
  ScannerBurstDetector,
} from '../../src/utils/scannerNormalizer';
import {
  requestPersistentBrowserStorage,
  safeStorageSetItem,
} from '../../src/utils/storageQuotaGuard';

const SELLER_PROFILE: StaffProfile = {
  id: 'staff-seller-1',
  email: 'seller@icase.local',
  fullName: 'Продавец Кассы',
  role: 'seller',
  pointId: 'loc-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const OWNER_PROFILE: StaffProfile = {
  id: 'staff-owner-1',
  email: 'owner@icase.local',
  fullName: 'Владелец Магазина',
  role: 'owner',
  pointId: null,
  phone: '+79990000001',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
  is_owner: true,
};

describe('1. Post-deploy chunk reload guard (lazyWithRetry)', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('detects dynamic chunk load errors and prevents infinite reload loops within 30s', () => {
    expect(
      isChunkLoadError(
        new TypeError(
          'Failed to fetch dynamically imported module: https://crm.icase-dzr.ru/js/StockScreen-OLD.js',
        ),
      ),
    ).toBe(true);
    expect(isChunkLoadError(new Error('Обычная бизнес-ошибка валидации'))).toBe(false);

    const reloadSpy = vi.fn();
    const first = triggerGuardedChunkReload({ nowMs: 100_000, reloadFn: reloadSpy });
    expect(first).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_TS_KEY)).toBe('100000');

    // Повторная ошибка через 5 секунд (< 30с) блокируется защитой от цикла
    const second = triggerGuardedChunkReload({ nowMs: 105_000, reloadFn: reloadSpy });
    expect(second).toBe(false);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Спустя > 30 секунд новая выкатка релиза снова разрешает однократный reload
    const third = triggerGuardedChunkReload({ nowMs: 135_000, reloadFn: reloadSpy });
    expect(third).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(2);
  });
});

describe('2. RU-to-EN USB scanner normalizer (ЙЦУКЕН → QWERTY)', () => {
  it('converts Cyrillic ЙЦУКЕН scans for Apple serial numbers and MPNs to uppercase QWERTY', () => {
    // Примеры Apple S/N и MPN с включённой русской раскладкой ОС
    expect(normalizeScannerCode('  а2д4567890  ')).toBe('F2L4567890');
    expect(normalizeScannerCode('ьегц3')).toBe('MTUW3');
    expect(convertRuToEnKeymap('1зьнтл3яз.ф')).toBe('1PMYNK3ZP/A');
    expect(convertRuToEnKeymap('ЬЕГЦ3ДД/Ф')).toBe('MTUW3LL/A');

    // Полная сквозная классификация штрихкода коробки Apple, отсканированного на русской раскладке
    const mpnClassified = classifyScannedCode('1ЗЬНТЛ3ЯЗ.Ф');
    expect(mpnClassified.type).toBe('mpn');
    expect(mpnClassified.value).toBe('MYNK3ZP/A');

    const snClassified = classifyScannedCode('А2Д9876543');
    expect(snClassified.type).toBe('serial');
    expect(snClassified.value).toBe('F2L9876543');
  });

  it('detects hardware scanner speed (< 45 ms between keys) via ScannerBurstDetector', () => {
    const detector = new ScannerBurstDetector();
    detector.recordKeystroke(1000);
    detector.recordKeystroke(1012);
    detector.recordKeystroke(1025);
    expect(detector.isScannerSpeedActive(1035)).toBe(true);
    expect(detector.normalizeInput('а2д7788990', false, 1035)).toBe('F2L7788990');
  });
});

describe('3. Offline Outbox 401/403 auth pause & 409/400 conflict handling', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetOutboxForTests();
  });

  afterEach(() => {
    resetOutboxForTests();
  });

  it('pauses queue on 401 without losing or failing items and auto-flushes after re-login', async () => {
    let tokenExpired = true;
    const processedPayloads: Array<Record<string, unknown>> = [];

    registerOutboxExecutor('test_pos_sale', async (item) => {
      if (tokenExpired) {
        throw { status: 401, message: 'JWT expired' };
      }
      processedPayloads.push(item.payload);
      return { ok: true };
    });

    enqueueOutboxOperation({
      id: 'sale-op-1',
      kind: 'test_pos_sale',
      title: 'Продажа iPhone 16 Pro 256GB',
      payload: { imei: '356914189999776', total: 119990 },
    });
    enqueueOutboxOperation({
      id: 'sale-op-2',
      kind: 'test_pos_sale',
      title: 'Продажа Apple 20W USB-C',
      payload: { productId: 'prod-20w', total: 2490 },
    });

    const firstFlush = await flushOutbox({ silentNotifications: true });
    expect(firstFlush.pausedForAuth).toBe(true);
    expect(firstFlush.sentCount).toBe(0);

    const pausedSnap = getOutboxSnapshot();
    expect(pausedSnap.unsentTotalCount).toBe(2);
    expect(pausedSnap.isPausedAuth).toBe(true);
    expect(pausedSnap.items.every((it) => it.status === 'paused_auth')).toBe(true);
    expect(pausedSnap.items.some((it) => it.status === 'failed')).toBe(false);

    // После повторного входа токен валиден — resumeOutboxAfterAuth отправляет обе сохранённые операции
    tokenExpired = false;
    const resumedFlush = await resumeOutboxAfterAuth({ silentNotifications: true });
    expect(resumedFlush.sentCount).toBe(2);
    expect(resumedFlush.remainingCount).toBe(0);
    expect(processedPayloads).toHaveLength(2);
    expect(getOutboxSnapshot().unsentTotalCount).toBe(0);
  });

  it('marks item as conflict on 409 with server response while sending subsequent non-conflicting items', async () => {
    const succeededIds: string[] = [];

    registerOutboxExecutor('test_sale_conflict', async (item) => {
      if (item.payload.imei === '356914189999776') {
        throw {
          status: 409,
          message: 'Устройство с IMEI 356914189999776 уже продано по чеку №418',
          response: { conflictSaleNum: '418', imei: '356914189999776' },
        };
      }
      succeededIds.push(item.id);
      return { ok: true };
    });

    enqueueOutboxOperation({
      id: 'op-conflict-1',
      kind: 'test_sale_conflict',
      title: 'Чек: iPhone 16 Pro (356914189999776)',
      payload: { imei: '356914189999776' },
    });
    enqueueOutboxOperation({
      id: 'op-clean-2',
      kind: 'test_sale_conflict',
      title: 'Чек: Защитное стекло 3D',
      payload: { sku: 'GLASS-16P' },
    });

    const res = await flushOutbox({ silentNotifications: true });
    expect(res.newConflictsCount).toBe(1);
    expect(res.sentCount).toBe(1);
    expect(succeededIds).toEqual(['op-clean-2']);

    const snap = getOutboxSnapshot();
    expect(snap.conflictCount).toBe(1);
    expect(snap.items).toHaveLength(1);
    expect(snap.items[0].status).toBe('conflict');
    expect(snap.items[0].lastStatusCode).toBe(409);
    expect(snap.items[0].serverError).toContain('уже продано');
    expect(snap.items[0].serverResponse).toEqual({
      conflictSaleNum: '418',
      imei: '356914189999776',
    });

    // Пользователь отменяет дубль из OfflineSyncBadge
    dismissOutboxItem('op-conflict-1');
    expect(getOutboxSnapshot().conflictCount).toBe(0);
    expect(getOutboxSnapshot().unsentTotalCount).toBe(0);
  });
});

describe('4. Client secret hygiene for seller role & safe logout outbox preservation', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetOutboxForTests();
    enforceClientSecretHygiene(true);
  });

  afterEach(() => {
    enforceClientSecretHygiene(true);
    resetOutboxForTests();
  });

  it('purges WooCommerce ck_/cs_, WordPress Media password, and Telegram bot tokens from localStorage under seller role', async () => {
    window.localStorage.setItem(
      'crm_wp_media_config_v1',
      JSON.stringify({
        siteUrl: 'https://icase52.ru',
        wpUsername: 'icase_admin',
        wpAppPassword: 'xxxx yyyy zzzz wwww',
        wcConsumerKey: 'ck_9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1098',
        wcConsumerSecret: 'cs_1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b',
        autoSyncUsedPhotos: true,
      }),
    );
    window.localStorage.setItem(
      'crm_telegram_alerts_config',
      JSON.stringify({
        enabled: true,
        botToken: '7123456789:AAF9x8y7z6w5v4u3t2s1r0q9p8o7n6m5l4k',
        chatId: '-100123456789',
      }),
    );
    window.localStorage.setItem(
      'crm_marketing_export_config_v1',
      JSON.stringify({
        channelId: '@iCase152',
        customBotToken: '7987654321:BBG1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p',
      }),
    );

    enqueueOutboxOperation({
      id: 'pending-seller-op',
      kind: 'supabase_rpc',
      title: 'Продажа чехла MagSafe',
      payload: { rpcName: 'create_sale' },
    });

    // Активация сессии продавца (seller, !canManageSettings)
    const hygiene = enforceClientSecretHygieneForStaff(SELLER_PROFILE);
    expect(hygiene.blocked).toBe(true);
    expect(hygiene.purgedCount).toBeGreaterThanOrEqual(3);

    // 1. В самом localStorage секретные поля физически вычищены (через F12 прочитать невозможно)
    const rawWp = window.localStorage.getItem('crm_wp_media_config_v1') ?? '';
    expect(rawWp).not.toContain('ck_9f8e7d6c');
    expect(rawWp).not.toContain('cs_1a2b3c4d');
    expect(rawWp).not.toContain('xxxx yyyy');

    const rawTg = window.localStorage.getItem('crm_telegram_alerts_config') ?? '';
    expect(rawTg).not.toContain('AAF9x8y7z6');

    const rawMkt = window.localStorage.getItem('crm_marketing_export_config_v1') ?? '';
    expect(rawMkt).not.toContain('BBG1a2b3c4');

    // 2. Функции чтения конфигов под seller возвращают пустые токены
    expect(loadWpMediaConfig().wcConsumerKey).toBe('');
    expect(loadWpMediaConfig().wcConsumerSecret).toBe('');
    expect(loadWpMediaConfig().wpAppPassword).toBe('');
    expect(loadTelegramAlertsConfig().botToken).toBe('');
    expect(loadMarketingConfig().customBotToken).toBe('');

    // 3. При выходе из аккаунта (logout) неотправленная очередь offlineOutbox полностью сохраняется
    window.localStorage.setItem('sb-icase-auth-token', '{"access_token":"secret-jwt"}');
    await performSafeLogoutCleanup();
    expect(window.localStorage.getItem('sb-icase-auth-token')).toBeNull();
    expect(window.localStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY)).toContain('pending-seller-op');

    // Под владельцем блокировка чтения снимается
    const ownerHygiene = enforceClientSecretHygieneForStaff(OWNER_PROFILE);
    expect(ownerHygiene.blocked).toBe(false);
  });
});

describe('5. Storage QuotaExceededError guard & IndexedDB pdfme base64 migration', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('evicts stale crm_scroll_* keys and retries without throwing on QuotaExceededError', () => {
    window.sessionStorage.setItem('crm_scroll_/stock', '840');
    window.sessionStorage.setItem('crm_scroll_/pos', '320');

    const origSetItem = Storage.prototype.setItem;
    let callCount = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      val: string,
    ) {
      callCount += 1;
      if (callCount === 1) {
        const quotaErr = new DOMException('Setting the value exceeded the quota', 'QuotaExceededError');
        throw quotaErr;
      }
      return origSetItem.call(this, key, val);
    });

    const ok = safeStorageSetItem(window.sessionStorage, 'crm_page_stock_search', '"iPhone"');
    expect(ok).toBe(true);
    expect(window.sessionStorage.getItem('crm_scroll_/stock')).toBeNull();
    expect(window.sessionStorage.getItem('crm_page_stock_search')).toBe('"iPhone"');
  });

  it('migrates heavy base64 pdfme templates from localStorage to IndexedDB and calls navigator.storage.persist()', async () => {
    const persistMock = vi.fn().mockResolvedValue(true);
    Object.defineProperty(window.navigator, 'storage', {
      value: { persist: persistMock },
      configurable: true,
    });
    await expect(requestPersistentBrowserStorage()).resolves.toBe(true);
    expect(persistMock).toHaveBeenCalledTimes(1);

    const heavyBase64Logo = `data:image/png;base64,${'A'.repeat(2400)}`;
    const legacyHeavyTemplate = {
      id: 'custom-heavy-tag',
      name: 'Витринный ценник с логотипом Base64',
      type: 'price_tag',
      widthMm: 75,
      heightMm: 120,
      isDefault: false,
      schema: {
        basePdf: { width: 75, height: 120, padding: [2, 2, 2, 2] },
        schemas: [[{ name: 'logo', type: 'image', position: { x: 2, y: 2 }, width: 20, height: 10, content: heavyBase64Logo }]],
      },
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    };

    window.localStorage.setItem('icase_print_templates_v1', JSON.stringify([legacyHeavyTemplate]));

    await hydratePrintTemplatesFromIdb();

    // Полный шаблон с тяжёлым base64 перенесён в IndexedDB и доступен синхронно из памяти
    const idbTemplates = await idbGet<Array<{ id: string; schema: unknown }>>(PRINT_TEMPLATES_IDB_KEY);
    expect(JSON.stringify(idbTemplates)).toContain(heavyBase64Logo);
    expect(JSON.stringify(listPrintTemplatesSync())).toContain(heavyBase64Logo);

    // А из localStorage тяжёлая base64-строка выгружена, чтобы не забивать лимит 5 МБ
    const lightLocal = window.localStorage.getItem('icase_print_templates_v1') ?? '';
    expect(lightLocal).toContain('custom-heavy-tag');
    expect(lightLocal).not.toContain(heavyBase64Logo);
  });
});
