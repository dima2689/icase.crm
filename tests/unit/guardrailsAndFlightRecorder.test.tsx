import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditModuleBoundaries,
  detectRuntimeImportCycles,
} from '../../scripts/arch-guard.mjs';
import { ZoneErrorBoundary } from '../../src/core/boot/ZoneErrorBoundary';
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAGS_STORAGE_KEY,
  resetAllFeatureFlags,
  setFeatureFlag,
  useFeatureFlag,
} from '../../src/core/flags';
import {
  buildDiagnosticReportText,
  clearFlightRecorderIncidents,
  FLIGHT_RECORDER_STORAGE_KEY,
  getFlightRecorderIncidents,
  MAX_FLIGHT_RECORDER_INCIDENTS,
  recordFlightIncident,
  redactDiagnosticSecrets,
  sanitizeDiagnosticUrl,
  sendDiagnosticReportToOwnerTelegram,
  setFlightRecorderUserRole,
} from '../../src/core/telemetry';
import { crmTheme } from '../../src/theme';

function ThrowingCrashWidget(): JSX.Element {
  throw new Error(
    `Тестовый сбой рендера с секретом Bearer ${['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiJ0ZXN0LXVzZXIifQ', 'sig123456'].join('.')}`,
  );
}

describe('Контур защиты от регрессий: границы модулей, DFS циклов, Feature Flags и Flight Recorder', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAllFeatureFlags();
    clearFlightRecorderIncidents();
    setFlightRecorderUserRole('owner');
  });

  it('arch-guard: блокирует прямые перекрёстные импорты pages<A>->pages<B>, features<A>->features<B> и импорты из общих слоёв в features', () => {
    const virtualFiles = {
      'src/pages/pos/PosPage.tsx': "import { StockHelper } from '../stock/StockPage';\nexport const x = StockHelper;",
      'src/pages/stock/StockPage.tsx': 'export const StockHelper = 1;',
      'src/features/pos/PosWidget.ts': "import { y } from '../repairs/RepairWidget';\nexport const z = y;",
      'src/features/repairs/RepairWidget.ts': 'export const y = 2;',
      'src/services/badShared.ts': "import { y } from '../features/repairs/RepairWidget';\nexport const b = y;",
      'src/services/cleanShared.ts': 'export const ok = true;',
    };

    const violations = auditModuleBoundaries(virtualFiles);
    expect(violations).toHaveLength(3);
    expect(violations.every((v: { rule: string }) => v.rule === 'no-cross-domain-import')).toBe(
      true,
    );
  });

  it('arch-guard: DFS-детектор находит циклический runtime-импорт A -> B -> C -> A, но разрешает чистые import type', () => {
    const filesWithRuntimeCycle = {
      'src/services/a.ts': "import { b } from './b';\nexport const a = b + 1;",
      'src/services/b.ts': "import { c } from './c';\nexport const b = c + 1;",
      'src/services/c.ts': "import { a } from './a';\nexport const c = a + 1;",
    };
    const runtimeCycles = detectRuntimeImportCycles(filesWithRuntimeCycle);
    expect(runtimeCycles).toHaveLength(1);
    expect(runtimeCycles[0]?.rule).toBe('no-circular-runtime-import');

    const filesWithTypeOnlyCycle = {
      'src/services/a.ts': "import type { B } from './b';\nexport interface A { b: B }",
      'src/services/b.ts': "import { type A } from './a';\nexport interface B { a: A }",
    };
    expect(detectRuntimeImportCycles(filesWithTypeOnlyCycle)).toEqual([]);
  });

  it('Feature Flags: переключает флаги реактивно через createStorageSlot и сбрасывает к заводским значениям', () => {
    const { result } = renderHook(() =>
      useFeatureFlag('enableExperimentalTurboBatchScan'),
    );
    expect(result.current).toBe(false);

    act(() => {
      setFeatureFlag('enableExperimentalTurboBatchScan', true);
    });
    expect(result.current).toBe(true);

    const storedEnvelope = JSON.parse(
      window.localStorage.getItem(FEATURE_FLAGS_STORAGE_KEY) || '{}',
    ) as { __v?: number; data?: Record<string, boolean> };
    expect(storedEnvelope.__v).toBe(1);
    expect(storedEnvelope.data?.enableExperimentalTurboBatchScan).toBe(true);

    act(() => {
      resetAllFeatureFlags();
    });
    expect(result.current).toBe(
      DEFAULT_FEATURE_FLAGS.enableExperimentalTurboBatchScan,
    );
  });

  it('Flight Recorder: держит кольцевой буфер 30 инцидентов, вырезает токены/пароли и отправляет отчёт из ZoneErrorBoundary', async () => {
    // 1. Проверка вырезания секретов из текста и URL
    const dirtyText =
      'Auth failed: Bearer secret_jwt_token_1234567890 bot=712345678:AAH_super_secret_telegram_bot_token_12345 password="MyPassword123" ck_1234567890abcdef123456';
    const cleanText = redactDiagnosticSecrets(dirtyText);
    expect(cleanText).not.toContain('secret_jwt_token_1234567890');
    expect(cleanText).not.toContain('AAH_super_secret_telegram_bot_token_12345');
    expect(cleanText).not.toContain('MyPassword123');
    expect(cleanText).not.toContain('ck_1234567890abcdef123456');

    const dirtyUrl =
      'https://crm.icase-dzr.ru/?item=u1&access_token=my_secret_tok&apikey=supa_secret#stock';
    const cleanUrl = sanitizeDiagnosticUrl(dirtyUrl);
    expect(cleanUrl).toContain('item=u1');
    expect(cleanUrl).not.toContain('my_secret_tok');
    expect(cleanUrl).not.toContain('supa_secret');

    // 2. Кольцевой буфер ровно на 30 инцидентов
    for (let i = 0; i < 36; i += 1) {
      recordFlightIncident({
        source: 'window.onerror',
        message: `Тестовая ошибка #${i}`,
        url: `/#pos?step=${i}`,
      });
    }
    const incidents = getFlightRecorderIncidents();
    expect(incidents).toHaveLength(MAX_FLIGHT_RECORDER_INCIDENTS);
    expect(incidents[0]?.message).toBe('Тестовая ошибка #6');
    expect(incidents[29]?.message).toBe('Тестовая ошибка #35');

    const rawRecorder = JSON.parse(
      window.localStorage.getItem(FLIGHT_RECORDER_STORAGE_KEY) || '{}',
    ) as { __v?: number };
    expect(rawRecorder.__v).toBe(1);

    // 3. Срабатывание ZoneErrorBoundary: записывает инцидент без JWT и рендерит обе кнопки диагностики
    window.localStorage.setItem(
      'crm_telegram_alerts_config',
      JSON.stringify({
        enabled: true,
        botToken: '12345678:AAH_test_owner_bot_token_abcdef123456',
        chatId: '987654321',
      }),
    );

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
          <ZoneErrorBoundary zoneKey="stock" sectionTitle="Склад">
            <ThrowingCrashWidget />
          </ZoneErrorBoundary>
        </MantineProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('copy-diagnostic-report-btn')).toHaveTextContent(
      'Скопировать диагностический отчёт',
    );
    const tgBtn = screen.getByTestId('send-diagnostic-telegram-btn');
    expect(tgBtn).toHaveTextContent('Отправить отчёт в Telegram владельцу');
    expect(tgBtn).not.toBeDisabled();

    const reportText = buildDiagnosticReportText();
    expect(reportText).toContain('FLIGHT RECORDER');
    expect(reportText).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');

    const sentPayloads: Array<{ url: string; body: unknown }> = [];
    const res = await sendDiagnosticReportToOwnerTelegram({
      sectionTitle: 'Склад',
      fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
        sentPayloads.push({ url: String(input), body: init?.body });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });
    expect(res.ok).toBe(true);
    expect(sentPayloads[0]?.url).toContain('/sendDocument');
    expect(sentPayloads[0]?.body).toBeInstanceOf(FormData);

    await act(async () => {
      fireEvent.click(screen.getByTestId('copy-diagnostic-report-btn'));
    });
    errSpy.mockRestore();
  });
});
