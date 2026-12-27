import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  hydrateBootCachesWithWatchdog,
  resetTemporaryCachesPreservingOutbox,
  ZoneErrorBoundary,
} from '../../src/core/boot';
import { usePersistedState } from '../../src/hooks/usePersistedState';
import { useUrlEntityId } from '../../src/hooks/useUrlEntityId';
import { triggerScanFeedback } from '../../src/pages/stock/inventorySound';
import {
  enqueueOutboxOperation,
  OFFLINE_OUTBOX_STORAGE_KEY,
} from '../../src/services/offlineOutbox';
import {
  getAudioContextCreationCountForTests,
  playScanSuccess,
  resetScannerAudioContextForTests,
} from '../../src/utils/scannerAudio';
import {
  broadcastTabLocationChanged,
  getCurrentTabInstanceId,
  subscribeTabSyncMessages,
} from '../../src/utils/tabSyncChannel';

describe('Системная защита от зависаний, циклов ререндеров и утечек (systemWideStability)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/#stock');
    resetScannerAudioContextForTests();
  });

  it('usePersistedState не уходит в бесконечный цикл ререндеров при передаче inline литералов [] и {} на каждом рендере', () => {
    let renderCount = 0;

    const { rerender } = renderHook(() => {
      renderCount += 1;
      const [items] = usePersistedState<string[]>('crm_stability_inline_arr', []);
      const [filters] = usePersistedState<Record<string, string>>('crm_stability_inline_obj', {
        status: 'all',
      });
      return { items, filters };
    });

    expect(renderCount).toBe(1);
    rerender();
    expect(renderCount).toBe(2);
  });

  it('useUrlEntityId разрывает цикл URL -> state -> URL и не спамит history.pushState при совпадающем ID', () => {
    window.history.replaceState(null, '', '/?repair=rep-77#repairs');
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    const { result } = renderHook(() => useUrlEntityId('repair'));
    expect(result.current[0]).toBe('rep-77');

    // Повторное открытие того же ID не должно вызывать pushState / replaceState
    act(() => {
      result.current[1]('rep-77');
    });
    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).not.toHaveBeenCalled();

    // Закрытие карточки использует replaceState (не засоряет кнопку «Назад»)
    act(() => {
      result.current[2]();
    });
    expect(result.current[0]).toBeNull();
    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).toHaveBeenCalledTimes(1);

    pushSpy.mockRestore();
    replaceSpy.mockRestore();
  });

  it('BroadcastChannel (tabSyncChannel) игнорирует эхо-сообщения со своим TAB_ID и доставляет сообщения соседних вкладок без ретрансляции', () => {
    const FakeChannelInstances: Array<{
      name: string;
      onmessage: ((ev: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    }> = [];

    const OriginalBC = globalThis.BroadcastChannel;
    class MockBroadcastChannel {
      name: string;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      postMessage = vi.fn();
      close = vi.fn();
      constructor(name: string) {
        this.name = name;
        FakeChannelInstances.push(this);
      }
    }
    (globalThis as unknown as { BroadcastChannel: unknown }).BroadcastChannel =
      MockBroadcastChannel;

    try {
      const received: unknown[] = [];
      const unsub = subscribeTabSyncMessages((msg) => {
        received.push(msg);
      });

      expect(FakeChannelInstances).toHaveLength(1);
      const ch = FakeChannelInstances[0];

      // 1. Входящее сообщение с собственным TAB_ID игнорируется
      ch.onmessage?.(
        new MessageEvent('message', {
          data: {
            type: 'location_changed',
            locationId: 'store-self',
            timestamp: Date.now(),
            senderTabId: getCurrentTabInstanceId(),
          },
        }),
      );
      expect(received).toHaveLength(0);

      // 2. Входящее сообщение от другой вкладки принимается, но НЕ ретранслируется обратно
      ch.onmessage?.(
        new MessageEvent('message', {
          data: {
            type: 'location_changed',
            locationId: 'store-other',
            timestamp: Date.now(),
            senderTabId: 'tab_remote_999',
          },
        }),
      );
      expect(received).toHaveLength(1);
      expect(ch.postMessage).not.toHaveBeenCalled();

      // 3. Исходящее сообщение маркируется нашим TAB_ID
      broadcastTabLocationChanged('store-local');
      expect(ch.postMessage).toHaveBeenCalledTimes(1);
      expect(ch.postMessage.mock.calls[0][0]).toMatchObject({
        type: 'location_changed',
        locationId: 'store-local',
        senderTabId: getCurrentTabInstanceId(),
      });

      unsub();
      expect(ch.close).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as unknown as { BroadcastChannel: unknown }).BroadcastChannel = OriginalBC;
    }
  });

  it('Boot Watchdog не зависает на заблокированной гидратации, а аварийный сброс кэша сохраняет 100% очереди crm_offline_outbox_v1 и idempotencyKey', async () => {
    const queued = enqueueOutboxOperation({
      kind: 'supabase_rpc',
      title: 'Продажа чека POS №1042',
      payload: { rpcName: 'pos_sale', args: { total: 54990 } },
    });
    expect(queued.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/i);

    window.localStorage.setItem('crm_rq_cache_v1', '{corrupted_giant_snapshot');
    window.localStorage.setItem('crm_scroll_/pos', '920');
    window.localStorage.setItem('crm_page_stock_filters', '{"q":"iphone"}');

    const neverResolvingIdb = new Promise<void>(() => {
      // намеренно никогда не резолвится
    });

    const startedAt = Date.now();
    const watchdogRes = await hydrateBootCachesWithWatchdog([neverResolvingIdb], {
      timeoutMs: 120,
    });
    const elapsedMs = Date.now() - startedAt;

    expect(watchdogRes.timedOut).toBe(true);
    expect(elapsedMs).toBeLessThan(800);

    await resetTemporaryCachesPreservingOutbox();

    expect(window.localStorage.getItem('crm_rq_cache_v1')).toBeNull();
    expect(window.localStorage.getItem('crm_scroll_/pos')).toBeNull();
    expect(window.localStorage.getItem('crm_page_stock_filters')).toBeNull();

    const rawOutboxAfter = window.localStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY);
    expect(rawOutboxAfter).not.toBeNull();
    const parsedOutbox = JSON.parse(rawOutboxAfter!) as Array<{
      id: string;
      idempotencyKey: string;
      title: string;
    }>;
    expect(
      parsedOutbox.some(
        (op) => op.id === queued.id && op.idempotencyKey === queued.idempotencyKey,
      ),
    ).toBe(true);
  });

  it('ZoneErrorBoundary изолирует сбой одного раздела и по кнопке «Перезапустить раздел» сбрасывает фильтры только этой зоны', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    window.localStorage.setItem('crm_page_repairs_status', '"in_progress"');
    window.localStorage.setItem('crm_page_stock_wh', '"wh-1"');
    window.localStorage.setItem(
      OFFLINE_OUTBOX_STORAGE_KEY,
      JSON.stringify([{ id: 'keep-me', idempotencyKey: 'idem-1', kind: 'pos_sale' }]),
    );

    const qc = new QueryClient();

    function RepairsZoneChild() {
      if (window.localStorage.getItem('crm_page_repairs_status') !== null) {
        throw new Error('Битый фильтр статуса ремонтов');
      }
      return createElement('div', null, 'Раздел Ремонты восстановлен');
    }

    function ZoneHarness() {
      return createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MantineProvider,
          null,
          createElement(
            'div',
            null,
            createElement('div', { 'data-testid': 'shell-nav-alive' }, 'Боковое меню активно'),
            createElement(
              ZoneErrorBoundary,
              { zoneKey: 'repairs', sectionTitle: 'Ремонты' },
              createElement(RepairsZoneChild),
            ),
          ),
        ),
      );
    }

    render(createElement(ZoneHarness));

    expect(screen.getByTestId('shell-nav-alive')).toBeInTheDocument();
    const restartBtn = screen.getByRole('button', { name: /Перезапустить раздел/i });

    fireEvent.click(restartBtn);

    expect(window.localStorage.getItem('crm_page_repairs_status')).toBeNull();
    expect(window.localStorage.getItem('crm_page_stock_wh')).toBe('"wh-1"');
    expect(window.localStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY)).toContain('keep-me');
    expect(screen.getByText('Раздел Ремонты восстановлен')).toBeInTheDocument();

    errSpy.mockRestore();
  });

  it('Единый синглтон Web Audio создаёт ровно 1 AudioContext при 50 быстрых сканированиях штрихкодов и освобождает узлы', () => {
    const disconnectOsc = vi.fn();
    const disconnectGain = vi.fn();

    class FakeAudioContext {
      state: AudioContextState = 'running';
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createOscillator() {
        const osc: {
          type: string;
          frequency: { value: number; setValueAtTime: ReturnType<typeof vi.fn> };
          onended: (() => void) | null;
          connect: ReturnType<typeof vi.fn>;
          disconnect: ReturnType<typeof vi.fn>;
          start: ReturnType<typeof vi.fn>;
          stop: ReturnType<typeof vi.fn>;
        } = {
          type: 'sine',
          frequency: { value: 880, setValueAtTime: vi.fn() },
          onended: null,
          connect: vi.fn(),
          disconnect: disconnectOsc,
          start: vi.fn(),
          stop: vi.fn(() => {
            osc.onended?.();
          }),
        };
        return osc;
      }
      createGain() {
        return {
          gain: {
            value: 0.1,
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          disconnect: disconnectGain,
        };
      }
    }

    const prevAudioCtx = (window as unknown as { AudioContext?: unknown }).AudioContext;
    (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;

    try {
      for (let i = 0; i < 25; i += 1) {
        playScanSuccess();
        triggerScanFeedback(i % 2 === 0 ? 'found' : 'surplus');
      }

      expect(getAudioContextCreationCountForTests()).toBe(1);
      expect(disconnectOsc).toHaveBeenCalled();
      expect(disconnectGain).toHaveBeenCalled();
    } finally {
      resetScannerAudioContextForTests();
      (window as unknown as { AudioContext?: unknown }).AudioContext = prevAudioCtx;
    }
  });
});
