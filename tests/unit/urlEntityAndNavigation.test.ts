import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  navigateBack,
  pushSpaHistoryUrl,
  useUrlEntityId,
} from '../../src/hooks/useUrlEntityId';
import {
  buildSafePdfFileName,
  closeQuickPdfPreview,
  openQuickPdfPreviewInPlace,
  printPdfBlobInPlace,
  useQuickPrintPreviewState,
} from '../../src/utils/directPdfPrint';

describe('useUrlEntityId & SPA History Navigation', () => {
  beforeEach(() => {
    window.history.replaceState({ icaseSpaDepth: 0 }, '', '/#stock');
  });

  afterEach(() => {
    cleanup();
    closeQuickPdfPreview();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('opens an entity in URL while preserving sibling query parameters and hash route', () => {
    window.history.replaceState(
      { icaseSpaDepth: 0 },
      '',
      '/?warehouse=wh-main&condition=used#stock',
    );

    const { result } = renderHook(() => useUrlEntityId('item'));
    expect(result.current[0]).toBeNull();

    act(() => {
      result.current[1]('unit-16pro-256');
    });

    expect(result.current[0]).toBe('unit-16pro-256');
    const params = new URLSearchParams(window.location.search);
    expect(params.get('item')).toBe('unit-16pro-256');
    expect(params.get('warehouse')).toBe('wh-main');
    expect(params.get('condition')).toBe('used');
    expect(window.location.hash).toBe('#stock');
  });

  it('closes an entity by removing only its parameter and keeping sibling filters intact', () => {
    window.history.replaceState(
      { icaseSpaDepth: 1 },
      '',
      '/?status=waiting&search=iPhone&preorder=po-42#preorders',
    );

    const { result } = renderHook(() => useUrlEntityId('preorder'));
    expect(result.current[0]).toBe('po-42');

    act(() => {
      result.current[2]();
    });

    expect(result.current[0]).toBeNull();
    const params = new URLSearchParams(window.location.search);
    expect(params.has('preorder')).toBe(false);
    expect(params.get('status')).toBe('waiting');
    expect(params.get('search')).toBe('iPhone');
    expect(window.location.hash).toBe('#preorders');
  });

  it('hydrates entityId on page reload (F5) and supports query params embedded inside hash', () => {
    window.history.replaceState({ icaseSpaDepth: 0 }, '', '/#repairs?repair=rep-9001');

    const { result } = renderHook(() => useUrlEntityId('repair'));
    expect(result.current[0]).toBe('rep-9001');

    act(() => {
      result.current[2]();
    });

    expect(result.current[0]).toBeNull();
    expect(window.location.hash).toBe('#repairs');
    expect(window.location.search).toBe('');
  });

  it('reacts to browser Back / Forward (popstate) events synchronously', () => {
    window.history.replaceState({ icaseSpaDepth: 0 }, '', '/?segment=vip#clients');

    const { result } = renderHook(() => useUrlEntityId('client'));
    expect(result.current[0]).toBeNull();

    act(() => {
      result.current[1]('cli-501');
    });
    expect(result.current[0]).toBe('cli-501');

    // Симуляция нажатия кнопки «Назад» в браузере (возврат к URL до открытия шторки)
    act(() => {
      window.history.replaceState({ icaseSpaDepth: 0 }, '', '/?segment=vip#clients');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(result.current[0]).toBeNull();
    expect(new URLSearchParams(window.location.search).get('segment')).toBe('vip');
  });

  it('navigateBack uses window.history.back() when in-app history exists and fallback on cold entry', () => {
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const fallbackSpy = vi.fn();

    // Холодный вход (icaseSpaDepth === 0) — должен сработать безопасный fallback внутри CRM
    window.history.replaceState({ icaseSpaDepth: 0 }, '', '/#printing');
    navigateBack(fallbackSpy);
    expect(backSpy).not.toHaveBeenCalled();
    expect(fallbackSpy).toHaveBeenCalledTimes(1);

    // Внутренний переход из /stock?item=unit-7 в /stock/inventory (icaseSpaDepth > 0)
    window.history.replaceState({ icaseSpaDepth: 1 }, '', '/?item=unit-7#stock');
    pushSpaHistoryUrl('/#stock/inventory');
    navigateBack(fallbackSpy);
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(fallbackSpy).toHaveBeenCalledTimes(1);
  });
});

describe('directPdfPrint in-place printing service', () => {
  beforeEach(() => {
    if (typeof URL.createObjectURL !== 'function') {
      Object.defineProperty(URL, 'createObjectURL', {
        value: vi.fn(),
        writable: true,
        configurable: true,
      });
    }
    if (typeof URL.revokeObjectURL !== 'function') {
      Object.defineProperty(URL, 'revokeObjectURL', {
        value: vi.fn(),
        writable: true,
        configurable: true,
      });
    }
  });

  afterEach(() => {
    cleanup();
    closeQuickPdfPreview();
    document
      .querySelectorAll('iframe[data-icase-print-iframe="true"]')
      .forEach((node) => node.remove());
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('prints via hidden iframe on desktop and automatically cleans up iframe and ObjectURL', async () => {
    vi.useFakeTimers();
    const createUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:https://crm.icase.local/test-doc');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/125.0',
      configurable: true,
    });
    Object.defineProperty(window.navigator, 'maxTouchPoints', {
      value: 0,
      configurable: true,
    });

    const samplePdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const printPromise = printPdfBlobInPlace(samplePdf, 'Ценник iPhone 16 Pro');

    const iframe = document.querySelector(
      'iframe[data-icase-print-iframe="true"]',
    ) as HTMLIFrameElement | null;
    expect(iframe).not.toBeNull();
    expect(createUrlSpy).toHaveBeenCalledTimes(1);

    const focusMock = vi.fn();
    const printMock = vi.fn();
    Object.defineProperty(iframe!, 'contentWindow', {
      value: {
        focus: focusMock,
        print: printMock,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      configurable: true,
    });

    iframe!.onload?.(new Event('load'));
    expect(focusMock).toHaveBeenCalledTimes(1);
    expect(printMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(3000);
      await printPromise;
    });

    expect(document.querySelector('iframe[data-icase-print-iframe="true"]')).toBeNull();
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:https://crm.icase.local/test-doc');
  });

  it('opens QuickPrintPreviewModal state in place on mobile without navigating away', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:https://crm.icase.local/mobile-doc');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 Safari/604.1',
      configurable: true,
    });

    const { result } = renderHook(() => useQuickPrintPreviewState());
    expect(result.current.opened).toBe(false);

    const samplePdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    await act(async () => {
      await printPdfBlobInPlace(samplePdf, 'Акт приёма №1042');
    });

    expect(result.current.opened).toBe(true);
    expect(result.current.title).toBe('Акт приёма №1042');
    expect(result.current.fileName).toBe(buildSafePdfFileName('Акт приёма №1042'));
    expect(document.querySelector('iframe[data-icase-print-iframe="true"]')).toBeNull();

    // Повторный предпросмотр освобождает предыдущий ObjectURL
    act(() => {
      openQuickPdfPreviewInPlace(samplePdf, 'Бланк предзаказа №205');
    });
    expect(revokeSpy).toHaveBeenCalledWith('blob:https://crm.icase.local/mobile-doc');
    expect(result.current.title).toBe('Бланк предзаказа №205');
  });
});
