import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button, MantineProvider, Text } from '@mantine/core';
import { importPrintTemplatesJson } from '../../src/api/printTemplates';
import { CrmErrorBoundary } from '../../src/components/CrmErrorBoundary';
import {
  applyCrmBackup,
  buildCrmBackupPayload,
  getCurrentLocalSettingsOverview,
  parseAndValidateBackup,
} from '../../src/features/settings/configBackupService';

function CrashableWidget({ shouldCrash }: { shouldCrash: boolean }) {
  if (shouldCrash) {
    throw new Error('Тестовый сбой рендера виджета');
  }
  return <Text>Модуль работает штатно</Text>;
}

function RecoveryHarness() {
  const [crashing, setCrashing] = useState(true);
  return (
    <MantineProvider>
      <Button onClick={() => setCrashing(false)}>Починить источник</Button>
      <CrmErrorBoundary
        sectionTitle="Конструктор ценников"
        onReset={() => setCrashing(false)}
      >
        <CrashableWidget shouldCrash={crashing} />
      </CrmErrorBoundary>
    </MantineProvider>
  );
}

describe('Защита от белого экрана (CrmErrorBoundary)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('перехватывает сбой рендеринга, копирует диагностический отчёт и восстанавливает экран по кнопке «Обновить экран»', async () => {
    const user = userEvent.setup();
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    try {
      render(<RecoveryHarness />);

      expect(
        screen.getByText(/Не удалось отобразить модуль «Конструктор ценников»/i),
      ).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(/Тестовый сбой рендера виджета/i);

      await user.click(screen.getByRole('button', { name: /Скопировать текст ошибки/i }));
      expect(writeTextMock).toHaveBeenCalledTimes(1);
      const copiedReport = String(writeTextMock.mock.calls[0]?.[0] ?? '');
      expect(copiedReport).toContain('Раздел: Конструктор ценников');
      expect(copiedReport).toContain('Тестовый сбой рендера виджета');

      await user.click(screen.getByRole('button', { name: /Обновить экран/i }));
      expect(screen.getByText('Модуль работает штатно')).toBeInTheDocument();
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

describe('100% резервное копирование всех настроек CRM и устойчивость к битому JSON в localStorage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('экспортирует и без потерь восстанавливает все 29 постоянных ключей localStorage кассы и склада', () => {
    window.localStorage.setItem('icase_point', 'loc-soyuz');
    window.localStorage.setItem('crm_scanner_sound_enabled_v1', '0');
    window.localStorage.setItem('crm_receive_autoprint_v1', '1');
    window.localStorage.setItem(
      'icase_qz_settings_v1',
      JSON.stringify({
        enabled: true,
        printers: { label: 'Xprinter-58', price_tag: 'HP-Laser', receipt: '', document: 'HP-Laser' },
        priceTagFormat: 'showcase',
        siteUrl: 'https://icase52.ru',
      }),
    );
    window.localStorage.setItem('icase_qz_routing_v1', JSON.stringify({ legacyPrinter: 'XP-365B' }));
    window.localStorage.setItem(
      'crm_learned_ean_map_v1',
      JSON.stringify({
        '195949821899': {
          code: '195949821899',
          codeType: 'ean',
          modelId: 'prod-16-pro',
          modelName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
          categoryId: 'cat-phones',
          brand: 'Apple',
          storage: '256GB',
          color: 'Natural Titanium',
          updatedAt: '2026-12-24T10:00:00.000Z',
        },
      }),
    );
    window.localStorage.setItem(
      'crm_learned_tac_map_v1',
      JSON.stringify({
        '35987654': {
          tac: '35987654',
          modelId: 'prod-16-pro',
          modelName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
          brand: 'Apple',
          storage: '256GB',
          color: 'Natural Titanium',
          updatedAt: '2026-12-24T10:00:00.000Z',
        },
      }),
    );
    window.localStorage.setItem(
      'stock_custom_tac_map',
      JSON.stringify({
        '35112233': {
          tac: '35112233',
          brand: 'Apple',
          model: 'iPhone 15',
          updatedAt: '2026-12-24T09:00:00.000Z',
        },
      }),
    );
    window.localStorage.setItem(
      'stock_quick_receive_memory',
      JSON.stringify({
        'iphone 16 pro': {
          retailPrice: 119990,
          purchasePrice: 95000,
          updatedAt: '2026-12-24T09:00:00.000Z',
        },
      }),
    );
    window.localStorage.setItem(
      'crm_payroll_rules_v1',
      JSON.stringify({ shiftBaseRub: 2000, adjustments: {} }),
    );
    window.localStorage.setItem(
      'crm_telegram_alerts_config',
      JSON.stringify({ enabled: true, botToken: '12345:ABC', chatId: '-100999' }),
    );
    window.localStorage.setItem(
      'crm_marketing_export_config_v1',
      JSON.stringify({ channelId: '@icase52', avitoAddress: 'Дзержинск, пр. Циолковского, 76А' }),
    );
    window.localStorage.setItem(
      'crm_sbp_settings_v1',
      JSON.stringify({ enabled: true, bankName: 'Т-Банк', merchantToken: 'sbp-sec' }),
    );
    window.localStorage.setItem(
      'crm_warranty_defaults',
      JSON.stringify({ newDeviceDays: 365, usedDeviceDays: 45 }),
    );
    window.localStorage.setItem(
      'icase_tradein_checklist_v1',
      JSON.stringify([{ id: 'face_id', label: 'Face ID', deductionRub: 8000 }]),
    );
    window.localStorage.setItem(
      'icase_messenger_templates_v1',
      JSON.stringify([{ id: 'repair_ready', title: 'Ремонт готов', body: 'Готово' }]),
    );
    window.localStorage.setItem(
      'crm_locations_config_v1',
      JSON.stringify({ archivedIds: ['loc-old'], defaultLocationId: 'loc-soyuz', overrides: {} }),
    );
    window.localStorage.setItem(
      'crm_stock_reservations_v1',
      JSON.stringify({
        'unit:u-1': {
          rowId: 'r-1',
          unitId: 'u-1',
          productId: 'p-1',
          customerName: 'Иван',
          customerPhone: '+79990001122',
          reservedAt: '2026-12-24T10:00:00.000Z',
          expiresAt: '2026-12-25T10:00:00.000Z',
          durationPreset: '24h',
          comment: '',
        },
      }),
    );
    window.localStorage.setItem(
      'crm_services_catalog_v1',
      JSON.stringify([
        {
          id: 'svc-gift',
          name: 'Наклейка стекла в подарок',
          category: 'Установка защиты',
          price: 0,
          isActive: true,
          isPinnedInPos: true,
        },
      ]),
    );
    window.localStorage.setItem(
      'crm_cash_out_ops_v1',
      JSON.stringify([
        {
          id: 'op-1',
          shiftId: 'sh-1',
          locationId: 'loc-soyuz',
          type: 'expense',
          category: 'consumables',
          categoryLabel: 'Расходники',
          amount: 350,
          comment: 'Скотч',
          staffId: 'st-1',
          staffName: 'Дмитрий',
          createdAt: '2026-12-24T11:00:00.000Z',
        },
      ]),
    );
    window.localStorage.setItem(
      'crm_daily_plan_v1',
      JSON.stringify({
        defaultPlanRub: 180000,
        byLocation: { 'loc-soyuz': 220000 },
        updatedAt: '2026-12-24T08:00:00.000Z',
      }),
    );
    window.localStorage.setItem(
      'crm_wp_media_config_v1',
      JSON.stringify({
        siteUrl: 'https://cms.icase52.ru',
        wpUsername: 'icase_bot',
        wpAppPassword: 'app-password',
        autoSyncUsedPhotos: true,
      }),
    );
    window.localStorage.setItem(
      'crm_used_photos_meta_v1',
      JSON.stringify({
        'unit:u-used-1': {
          itemId: 'unit:u-used-1',
          items: [
            {
              id: 'ph-1',
              name: 'used-front.jpg',
              url: 'https://cms.icase52.ru/wp-content/uploads/1.jpg',
              isSynced: true,
              originalSize: 400000,
              compressedSize: 120000,
              savedPercent: 70,
              createdAt: '2026-12-24T10:00:00.000Z',
            },
          ],
          updatedAt: '2026-12-24T10:00:00.000Z',
        },
      }),
    );
    window.localStorage.setItem(
      'crm_pos_serial_prompt_config_v1',
      JSON.stringify({ enabled: true, excludedCategoryIds: ['cat-cables'] }),
    );
    window.localStorage.setItem(
      'crm_pos_sale_serials_v1',
      JSON.stringify({
        'sale-1': {
          saleId: 'sale-1',
          saleNum: 'S-100',
          pointId: 'loc-soyuz',
          createdAt: '2026-12-24T10:00:00.000Z',
          lines: [{ itemName: 'AirPods 4', serial: 'H4K9L2M8P1', price: 16990 }],
        },
      }),
    );
    window.localStorage.setItem(
      'pos_parked_carts',
      JSON.stringify([
        {
          id: 'park-1',
          locationId: 'loc-soyuz',
          seq: 1,
          createdAt: '2026-12-24T11:30:00.000Z',
          label: 'Чек #1',
          items: [{ lineId: 'l-1', name: 'Чехол MagSafe', qty: 1, price: 1990 }],
          client: { name: '', phone: '' },
          discount: 0,
          totalSum: 1990,
        },
      ]),
    );
    window.localStorage.setItem(
      'crm_pos_active_cart_v1',
      JSON.stringify({ storeId: 'loc-soyuz', formValues: { items: [] } }),
    );
    window.localStorage.setItem(
      'crm_draft_receive_v1',
      JSON.stringify({ batchStreamMode: true, batchQueue: [{ imei: '356914189999776' }] }),
    );
    window.localStorage.setItem(
      'icase_inventory_draft_v1',
      JSON.stringify({ warehouseId: 'wh-cash', scannedCodes: ['356914189999776'] }),
    );
    window.localStorage.setItem(
      'crm_price_monitor_sources_v1',
      JSON.stringify({
        suppliers: [{ id: 'sup-1', name: 'Горбушка Опт', type: 'telegram', url: 'https://t.me/s/test', enabled: true }],
        competitors: [],
      }),
    );

    const payload = buildCrmBackupPayload({ includeSecrets: true });
    const serialized = JSON.stringify(payload);

    window.localStorage.clear();
    expect(window.localStorage.length).toBe(0);

    const validated = parseAndValidateBackup(serialized);
    expect(validated.hasAnySecrets).toBe(true);
    applyCrmBackup(validated.backup, 'replace');

    const expectedRestoredKeys = [
      'icase_print_templates_v1',
      'icase_print_templates_seeded_ids_v1',
      'icase_qz_settings_v1',
      'icase_qz_routing_v1',
      'crm_learned_ean_map_v1',
      'crm_learned_tac_map_v1',
      'stock_custom_tac_map',
      'stock_quick_receive_memory',
      'crm_payroll_rules_v1',
      'crm_telegram_alerts_config',
      'crm_marketing_export_config_v1',
      'crm_sbp_settings_v1',
      'crm_warranty_defaults',
      'icase_tradein_checklist_v1',
      'icase_messenger_templates_v1',
      'crm_locations_config_v1',
      'crm_stock_reservations_v1',
      'crm_services_catalog_v1',
      'crm_cash_out_ops_v1',
      'crm_daily_plan_v1',
      'crm_wp_media_config_v1',
      'crm_used_photos_meta_v1',
      'crm_pos_serial_prompt_config_v1',
      'crm_pos_sale_serials_v1',
      'pos_parked_carts',
      'crm_price_monitor_sources_v1',
      'icase_point',
      'crm_scanner_sound_enabled_v1',
      'crm_receive_autoprint_v1',
      'crm_pos_active_cart_v1',
      'crm_draft_receive_v1',
      'icase_inventory_draft_v1',
    ];

    for (const key of expectedRestoredKeys) {
      expect(window.localStorage.getItem(key), `Ключ ${key} должен восстановиться из бэкапа`).not.toBeNull();
    }
    expect(window.localStorage.getItem('icase_point')).toBe('loc-soyuz');
    expect(window.localStorage.getItem('crm_scanner_sound_enabled_v1')).toBe('false');
    expect(window.localStorage.getItem('crm_receive_autoprint_v1')).toBe('true');
  });

  it('не падает при повреждённом JSON в localStorage и возвращает понятную ошибку при импорте битого шаблона печати', async () => {
    window.localStorage.setItem('crm_services_catalog_v1', '{broken_json');
    window.localStorage.setItem('crm_learned_ean_map_v1', '[[not-valid');
    window.localStorage.setItem('crm_locations_config_v1', '{corrupt');
    window.localStorage.setItem('pos_parked_carts', '{corrupt');

    expect(() => getCurrentLocalSettingsOverview()).not.toThrow();
    expect(() => buildCrmBackupPayload()).not.toThrow();

    await expect(importPrintTemplatesJson('{broken')).rejects.toThrow(
      /Некорректный JSON-файл шаблона печати/i,
    );
  });
});
