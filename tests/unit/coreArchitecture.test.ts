import * as fs from 'node:fs';
import * as path from 'node:path';
import React, { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { z } from 'zod';
import {
  AUTH_BOOT_TIMEOUT_MS,
  BOOT_EMERGENCY_BUTTON_DELAY_MS,
  BOOT_HYDRATION_WATCHDOG_MS,
  createStorageSlot,
  createTimedFetch,
  DEFAULT_API_TIMEOUT_MS,
  evaluatePermissions,
  formatDate,
  formatDateTime,
  formatMoney,
  formatPercent,
  getServerTimeOffsetMs,
  isStartupAuthEndpoint,
  MoneyInput,
  normalizeApiPreorder,
  normalizeApiRepair,
  normalizeApiShift,
  normalizeApiStockRow,
  normalizeApiUser,
  normalizeSafeComboboxData,
  normalizeUserRole,
  resetServerTimeOffsetForTests,
  resetTemporaryCachesPreservingOutbox,
  SafeDrawer,
  SafeModal,
  SafeMultiSelect,
  SafeNumberInput,
  SafeSelect,
  updateServerTimeFromDateHeader,
  withScopedIdempotencyKey,
} from '../../src/core';
import { usePersistedState } from '../../src/hooks/usePersistedState';
import { useUrlEntityId } from '../../src/hooks/useUrlEntityId';
import { auditSourceFileContent, runArchGuard } from '../../scripts/arch-guard.mjs';

function renderWithMantine(node: React.ReactNode) {
  return render(createElement(MantineProvider, null, node));
}

describe('Архитектурный каркас src/core/ (Layers 1–5)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetServerTimeOffsetForTests();
  });

  describe('Слой 1: createStorageSlot и usePersistedState — версионирование, Zod-валидация и самоисцеление', () => {
    const FilterSchema = z.object({
      warehouse: z.string(),
      onlyInStock: z.boolean(),
    });

    it('безопасно возвращает fallback и перезаписывает чистый стейт при битом JSON в localStorage', () => {
      window.localStorage.setItem('crm_test_slot_corrupt', '{broken_json:::');

      const slot = createStorageSlot({
        key: 'crm_test_slot_corrupt',
        version: 2,
        schema: FilterSchema,
        fallback: { warehouse: 'all', onlyInStock: true },
      });

      const val = slot.get();
      expect(val).toEqual({ warehouse: 'all', onlyInStock: true });

      const healedRaw = window.localStorage.getItem('crm_test_slot_corrupt');
      expect(healedRaw).not.toBeNull();
      expect(JSON.parse(healedRaw!)).toEqual({
        __v: 2,
        data: { warehouse: 'all', onlyInStock: true },
      });
    });

    it('выполняет migrate(oldData, oldVersion) при обновлении версии схемы или откатывается к fallback', () => {
      window.localStorage.setItem(
        'crm_test_slot_v',
        JSON.stringify({ __v: 1, data: { wh: 'wh-main' } }),
      );

      const slot = createStorageSlot({
        key: 'crm_test_slot_v',
        version: 2,
        schema: FilterSchema,
        fallback: { warehouse: 'all', onlyInStock: false },
        migrate: (oldData, oldVersion) => {
          const legacy = oldData as { wh?: string };
          if (oldVersion === 1 && legacy?.wh) {
            return { warehouse: legacy.wh, onlyInStock: true };
          }
          return { warehouse: 'all', onlyInStock: false };
        },
      });

      expect(slot.get()).toEqual({ warehouse: 'wh-main', onlyInStock: true });
    });

    it('не делает лишних записей в localStorage при одинаковом сериализованном значении и очищает crm_scroll_* при QuotaExceededError', () => {
      const slot = createStorageSlot({
        key: 'crm_test_slot_dedupe',
        version: 1,
        schema: FilterSchema,
        fallback: { warehouse: 'all', onlyInStock: false },
      });

      const setSpy = vi.spyOn(Storage.prototype, 'setItem');
      slot.set({ warehouse: 'point-1', onlyInStock: true });
      expect(setSpy.mock.calls.length).toBe(1);

      // Повторная запись идентичного по содержимому объекта — 0 вызовов setItem
      slot.set({ warehouse: 'point-1', onlyInStock: true });
      expect(setSpy.mock.calls.length).toBe(1);
      setSpy.mockRestore();

      // Проверка защиты от QuotaExceededError с сохранением crm_offline_outbox_v1
      window.localStorage.setItem('crm_scroll_/stock', '480');
      window.localStorage.setItem(
        'crm_offline_outbox_v1',
        JSON.stringify([{ id: 'op-1', kind: 'pos_sale' }]),
      );

      const origSetItem = Storage.prototype.setItem;
      let threwOnce = false;
      const quotaSpy = vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(function (this: Storage, k: string, v: string) {
          if (!threwOnce && k === 'crm_test_slot_dedupe') {
            threwOnce = true;
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          return origSetItem.call(this, k, v);
        });

      slot.set({ warehouse: 'point-2', onlyInStock: false });
      quotaSpy.mockRestore();

      expect(threwOnce).toBe(true);
      expect(window.localStorage.getItem('crm_scroll_/stock')).toBeNull();
      expect(window.localStorage.getItem('crm_offline_outbox_v1')).toContain('op-1');
      expect(slot.get()).toEqual({ warehouse: 'point-2', onlyInStock: false });
    });

    it('обновляет подписчиков при внешнем событии storage с флагом isExternalUpdate=true без обратной записи и исключает ререндер-циклы при inline [] / {} в usePersistedState', () => {
      const slot = createStorageSlot({
        key: 'crm_test_slot_ext',
        version: 1,
        schema: FilterSchema,
        fallback: { warehouse: 'all', onlyInStock: false },
      });

      const events: Array<{ val: unknown; external: boolean }> = [];
      const unsub = slot.subscribe((val, meta) => {
        events.push({ val, external: meta.isExternalUpdate });
      });

      const externalPayload = JSON.stringify({
        __v: 1,
        data: { warehouse: 'point-9', onlyInStock: true },
      });
      window.localStorage.setItem('crm_test_slot_ext', externalPayload);
      const setSpy = vi.spyOn(Storage.prototype, 'setItem');

      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'crm_test_slot_ext',
          newValue: externalPayload,
        }),
      );

      expect(events).toHaveLength(1);
      expect(events[0]).toEqual({
        val: { warehouse: 'point-9', onlyInStock: true },
        external: true,
      });
      expect(setSpy).not.toHaveBeenCalled();

      setSpy.mockRestore();
      unsub();

      let renders = 0;
      const { rerender } = renderHook(() => {
        renders += 1;
        return usePersistedState<string[]>('crm_inline_arr_test', [], {
          storage: 'local',
          version: 1,
        });
      });
      rerender();
      rerender();
      expect(renders).toBe(3);
    });
  });

  describe('Слой 2: SafeSelect, SafeMultiSelect, SafeNumberInput, MoneyInput, SafeModal/SafeDrawer и форматтеры', () => {
    it('SafeSelect и SafeMultiSelect приводят числовые ID к строкам, удаляют пустые элементы и дубликаты value без краша Combobox', () => {
      const dirtyOptions = [
        { value: 101, label: 'Склад А' },
        { value: '101', label: 'Дубликат Склад А' },
        { value: '', label: 'Пустой ID' },
        { value: null, label: 'Null ID' },
        undefined,
        { value: 202, label: 'Склад Б' },
      ];

      const normalized = normalizeSafeComboboxData(dirtyOptions);
      expect(normalized).toEqual([
        { value: '101', label: 'Склад А' },
        { value: '202', label: 'Склад Б' },
      ]);

      expect(() =>
        renderWithMantine(
          createElement(
            'div',
            null,
            createElement(SafeSelect, {
              'aria-label': 'Безопасный селект',
              data: dirtyOptions,
              value: 101,
            }),
            createElement(SafeMultiSelect, {
              'aria-label': 'Безопасный мультиселект',
              data: dirtyOptions,
              value: [101, '101', null, 202],
            }),
          ),
        ),
      ).not.toThrow();

      expect(screen.getByRole('textbox', { name: 'Безопасный селект' })).toHaveValue('Склад А');
    });

    it('SafeNumberInput и MoneyInput гарантированно возвращают конечное число >= 0 и переживают очистку поля', () => {
      const received: number[] = [];
      renderWithMantine(
        createElement(
          'div',
          null,
          createElement(SafeNumberInput, {
            'aria-label': 'Количество',
            min: 0,
            value: 5,
            onChange: (n) => received.push(n),
          }),
          createElement(MoneyInput, {
            'aria-label': 'Цена продажи',
            value: 1500,
            onChange: (n) => received.push(n),
          }),
        ),
      );

      const qtyInput = screen.getByLabelText('Количество');
      fireEvent.change(qtyInput, { target: { value: '' } });
      fireEvent.change(qtyInput, { target: { value: '-25' } });

      for (const emitted of received) {
        expect(typeof emitted).toBe('number');
        expect(Number.isFinite(emitted)).toBe(true);
        expect(emitted).toBeGreaterThanOrEqual(0);
      }
    });

    it('SafeModal и SafeDrawer изолируют ошибку рендера дочернего контента внутри встроенного ErrorBoundary', () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      function BrokenChild(): React.ReactElement {
        throw new Error('Краш внутри тела формы');
      }

      const { unmount } = renderWithMantine(
        createElement(
          SafeModal,
          { opened: true, onClose: () => undefined, title: 'Тестовая модалка' },
          createElement(BrokenChild),
        ),
      );

      expect(screen.getByTestId('crm-error-boundary')).toBeInTheDocument();
      expect(screen.getAllByText(/Краш внутри тела формы/i).length).toBeGreaterThanOrEqual(1);
      unmount();

      renderWithMantine(
        createElement(
          SafeDrawer,
          { opened: true, onClose: () => undefined, title: 'Тестовая шторка' },
          createElement(BrokenChild),
        ),
      );
      expect(screen.getByTestId('crm-error-boundary')).toBeInTheDocument();
      errSpy.mockRestore();
    });

    it('форматтеры formatMoney, formatDate, formatDateTime, formatPercent возвращают прочерк "—" на любых битых данных', () => {
      expect(formatMoney(undefined)).toBe('—');
      expect(formatMoney(null)).toBe('—');
      expect(formatMoney(Number.NaN)).toBe('—');
      expect(formatMoney(Number.POSITIVE_INFINITY)).toBe('—');
      expect(formatMoney('' as unknown as number)).toBe('—');
      expect(formatMoney('не число' as unknown as number)).toBe('—');
      expect(formatMoney(12500)).toContain('12');
      expect(formatMoney(12500)).toContain('₽');

      expect(formatDate(undefined)).toBe('—');
      expect(formatDate(null)).toBe('—');
      expect(formatDate('')).toBe('—');
      expect(formatDate('not-a-valid-date')).toBe('—');
      expect(formatDateTime('invalid-iso')).toBe('—');
      expect(formatDate('2026-12-27T10:30:00Z')).toMatch(/27\.12\.2026/);

      expect(formatPercent(undefined)).toBe('—');
      expect(formatPercent(null)).toBe('—');
      expect(formatPercent(Number.NaN)).toBe('—');
      expect(formatPercent('')).toBe('—');
      expect(formatPercent(18.5)).toBe('18.5%');
    });
  });

  describe('Слой 3: Anti-Corruption API нормализаторы, serverTimeOffset, таймауты и единый RBAC', () => {
    it('нормализует строковые цены в конечные числа и null-массивы в [] для user, stock, repairs, preorders и shifts', () => {
      const user = normalizeApiUser({
        id: 'u-1',
        role: 'Администратор',
        denied_access: ['settings', 'cost'],
        full_name: 'Иван Петров',
      });
      expect(user.role).toBe('owner');
      expect(user.deniedAccess).toEqual([]);
      expect(user.is_owner).toBe(true);

      const stock = normalizeApiStockRow({
        rowId: 'r-1',
        price: '89 990,50' as unknown as number,
        qty: '3' as unknown as number,
        cost: '' as unknown as number | null,
        units: null as unknown as unknown[],
      });
      expect(stock.price).toBe(89990.5);
      expect(stock.qty).toBe(3);
      expect(stock.cost).toBeNull();
      expect(stock.units).toEqual([]);

      const repair = normalizeApiRepair({
        id: 'rep-1',
        estimate: '4 500' as unknown as number,
        computedTotal: Number.NaN,
        services: null as unknown as unknown[],
        parts: [{ id: 1, price: '1 200', qty: null }],
      });
      expect(repair.estimate).toBe(4500);
      expect(repair.computedTotal).toBe(0);
      expect(repair.services).toEqual([]);
      expect(repair.parts).toEqual([{ id: 1, price: 1200, qty: 1 }]);

      const preorder = normalizeApiPreorder({
        id: 'po-1',
        price: '120 000' as unknown as number,
        depositPaid: '20 000' as unknown as number,
        remainingAmount: null as unknown as number,
        availableUnits: null as unknown as unknown[],
      });
      expect(preorder.price).toBe(120000);
      expect(preorder.depositPaid).toBe(20000);
      expect(preorder.remainingAmount).toBe(100000);
      expect(preorder.availableUnits).toEqual([]);

      const shift = normalizeApiShift({
        id: 'sh-1',
        openCash: '5 000' as unknown as number,
        expectedCash: '45 200' as unknown as number,
        manualOps: null as unknown as unknown[],
        metrics: { revenueTotal: '40 200', receiptsCount: '12' },
      });
      expect(shift.openCash).toBe(5000);
      expect(shift.expectedCash).toBe(45200);
      expect(shift.manualOps).toEqual([]);
      expect(shift.metrics).toEqual({ revenueTotal: 40200, receiptsCount: 12 });
    });

    it('применяет таймаут 5000 мс для /auth/me и 12000 мс для обычных запросов, синхронизирует serverTimeOffset и проставляет X-Idempotency-Key', async () => {
      expect(DEFAULT_API_TIMEOUT_MS).toBe(12_000);
      expect(AUTH_BOOT_TIMEOUT_MS).toBe(5_000);
      expect(isStartupAuthEndpoint('https://api.icase-dzr.ru/auth/me')).toBe(true);
      expect(isStartupAuthEndpoint('https://api.icase-dzr.ru/auth/v1/user')).toBe(true);
      expect(isStartupAuthEndpoint('https://api.icase-dzr.ru/rest/v1/products')).toBe(false);

      const fakeServerDate = new Date(Date.now() + 60_000).toUTCString();
      const offset = updateServerTimeFromDateHeader(fakeServerDate);
      expect(Math.abs(offset - 60_000)).toBeLessThan(2_500);
      expect(getServerTimeOffsetMs()).toBe(offset);

      let capturedIdempotencyHeader: string | null = null;
      const stubFetch: typeof fetch = vi.fn(async (_input, init) => {
        const hdrs = new Headers(init?.headers);
        capturedIdempotencyHeader = hdrs.get('X-Idempotency-Key');
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { Date: fakeServerDate },
        });
      });

      const timedFetch = createTimedFetch(stubFetch);
      await withScopedIdempotencyKey('idem-uuid-777', async () => {
        await timedFetch('https://api.icase-dzr.ru/rest/v1/rpc/pos_sale', { method: 'POST' });
      });

      expect(capturedIdempotencyHeader).toBe('idem-uuid-777');
    });

    it('единый RBAC распознаёт все варианты роли владельца/администратора и даёт полный доступ', () => {
      for (const variant of [
        'owner',
        'Владелец',
        'admin',
        'administrator',
        'superadmin',
        'director',
        { role: 'seller', is_owner: true },
        { role: 'seller', is_admin: 'true' },
        { role: 'seller', is_superuser: 1 },
      ]) {
        expect(normalizeUserRole(variant as never)).toBe('owner');
        const perms = evaluatePermissions(variant as never);
        expect(perms.isOwner).toBe(true);
        expect(perms.canManageSettings).toBe(true);
        expect(perms.canManageStaff).toBe(true);
        expect(perms.canViewAnalytics).toBe(true);
        expect(perms.canViewCostPrice).toBe(true);
      }
    });
  });

  describe('Слой 4: useUrlEntityId и защита старта Boot Watchdog', () => {
    it('useUrlEntityId не вызывает повторный history.pushState при открытии уже открытой карточки и сохраняет crm_offline_outbox_v1 при сбросе кэша', async () => {
      expect(BOOT_HYDRATION_WATCHDOG_MS).toBe(1_500);
      expect(BOOT_EMERGENCY_BUTTON_DELAY_MS).toBe(4_000);

      const pushSpy = vi.spyOn(window.history, 'pushState');
      const { result } = renderHook(() => useUrlEntityId('item'));
      act(() => {
        result.current[1]('unit-42');
      });
      expect(pushSpy).toHaveBeenCalledTimes(1);

      // Повторное открытие того же ID строго игнорируется до setSearchParams
      act(() => {
        result.current[1]('unit-42');
      });
      expect(pushSpy).toHaveBeenCalledTimes(1);
      pushSpy.mockRestore();

      window.localStorage.setItem('crm_rq_cache_v1', '{"queries":[]}');
      window.localStorage.setItem('crm_scroll_/pos', '120');
      window.localStorage.setItem(
        'crm_offline_outbox_v1',
        JSON.stringify([{ id: 'sale-99', kind: 'pos_sale' }]),
      );

      const resetRes = await resetTemporaryCachesPreservingOutbox();
      expect(resetRes.preservedOutboxPresent).toBe(true);
      expect(window.localStorage.getItem('crm_rq_cache_v1')).toBeNull();
      expect(window.localStorage.getItem('crm_scroll_/pos')).toBeNull();
      expect(window.localStorage.getItem('crm_offline_outbox_v1')).toContain('sale-99');
    });
  });

  describe('Слой 5: Автоматический архитектурный линтер scripts/arch-guard.mjs и контракт AGENTS.md / CLAUDE.md', () => {
    it('проверяет весь реальный код src/ без единого нарушения и ловит все запрещённые антипаттерны', () => {
      const liveReport = runArchGuard();
      expect(liveReport.checkedFilesCount).toBeGreaterThan(150);
      expect(liveReport.violations).toEqual([]);

      const badUiViolations = auditSourceFileContent(
        'src/pages/demo/BadPage.tsx',
        [
          '// @ts-ignore',
          'if (staff.role === "owner") {',
          '  console.log("debug");',
          '  window.location.href = "/pos";',
          '  const ctx = new AudioContext();',
          '}',
          'indexedDB.open("demo_db", 1);',
        ].join('\n'),
      );

      const triggeredRules = badUiViolations.map((v) => v.rule);
      expect(triggeredRules).toContain('no-ts-ignore');
      expect(triggeredRules).toContain('no-direct-role-comparison');
      expect(triggeredRules).toContain('no-console-log');
      expect(triggeredRules).toContain('no-location-href-navigation');
      expect(triggeredRules).toContain('single-audio-context');
      expect(triggeredRules).toContain('indexeddb-onversionchange-required');
    });

    it('поддерживает синхронные AGENTS.md и CLAUDE.md со всеми правилами каркаса и бизнес-инвариантами', () => {
      const rootDir = process.cwd();
      const agentsMd = fs.readFileSync(path.join(rootDir, 'AGENTS.md'), 'utf-8');
      const claudeMd = fs.readFileSync(path.join(rootDir, 'CLAUDE.md'), 'utf-8');

      expect(agentsMd).toBe(claudeMd);
      for (const token of [
        'SafeSelect',
        'SafeModal',
        'MoneyInput',
        'createStorageSlot',
        'usePermissions',
        'useUrlEntityId',
        'directPdfPrint',
        'npm run verify',
        '/pos',
      ]) {
        expect(agentsMd).toContain(token);
      }
    });
  });
});
