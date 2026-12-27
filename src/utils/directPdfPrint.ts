import { useSyncExternalStore } from 'react';

export interface QuickPrintPreviewState {
  opened: boolean;
  blobUrl: string | null;
  pdfBytes: Uint8Array | null;
  title: string;
  fileName: string;
  sizeBytes: number;
}

const INITIAL_PREVIEW_STATE: QuickPrintPreviewState = {
  opened: false,
  blobUrl: null,
  pdfBytes: null,
  title: 'Документ PDF',
  fileName: 'icase-document.pdf',
  sizeBytes: 0,
};

let previewState: QuickPrintPreviewState = INITIAL_PREVIEW_STATE;
const previewListeners = new Set<() => void>();
const activePrintCleanupFns = new Set<() => void>();
let unloadHookInstalled = false;

function installPrintUnloadCleanupOnce(): void {
  if (unloadHookInstalled || typeof window === 'undefined') return;
  unloadHookInstalled = true;
  const disposeAll = () => {
    for (const fn of Array.from(activePrintCleanupFns)) {
      fn();
    }
    if (previewState.blobUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewState.blobUrl);
      previewState = INITIAL_PREVIEW_STATE;
    }
  };
  window.addEventListener('pagehide', disposeAll);
  window.addEventListener('beforeunload', disposeAll);
}

function emitPreviewChange(): void {
  for (const listener of previewListeners) {
    listener();
  }
}

function subscribeQuickPrintPreview(listener: () => void): () => void {
  previewListeners.add(listener);
  return () => {
    previewListeners.delete(listener);
  };
}

function getQuickPrintPreviewSnapshot(): QuickPrintPreviewState {
  return previewState;
}

export function useQuickPrintPreviewState(): QuickPrintPreviewState {
  return useSyncExternalStore(
    subscribeQuickPrintPreview,
    getQuickPrintPreviewSnapshot,
    getQuickPrintPreviewSnapshot,
  );
}

export function buildSafePdfFileName(title?: string): string {
  const cleaned = (title ?? 'icase-document')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .slice(0, 80);
  if (!cleaned) return 'icase-document.pdf';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function pdfBytesToBlob(pdfBytes: Uint8Array): Blob {
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  return new Blob([copy.buffer], { type: 'application/pdf' });
}

export function isMobilePrintEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/iPhone|iPad|iPod|Android|Mobile/i.test(ua)) {
    return true;
  }
  if (
    /Macintosh/i.test(ua) &&
    typeof navigator !== 'undefined' &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1
  ) {
    return true;
  }
  if (typeof window.matchMedia === 'function') {
    if (window.matchMedia('(max-width: 767px)')?.matches) {
      return true;
    }
  }
  return false;
}

export function openQuickPdfPreviewInPlace(pdfBytes: Uint8Array, title?: string): void {
  if (typeof window === 'undefined') return;
  installPrintUnloadCleanupOnce();
  if (previewState.blobUrl) {
    if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(previewState.blobUrl);
  }
  const blob = pdfBytesToBlob(pdfBytes);
  const blobUrl = URL.createObjectURL(blob);
  const resolvedTitle = (title ?? '').trim() || 'Документ PDF';
  previewState = {
    opened: true,
    blobUrl,
    pdfBytes,
    title: resolvedTitle,
    fileName: buildSafePdfFileName(resolvedTitle),
    sizeBytes: pdfBytes.byteLength,
  };
  emitPreviewChange();
}

export function closeQuickPdfPreview(): void {
  const oldUrl = previewState.blobUrl;
  previewState = INITIAL_PREVIEW_STATE;
  emitPreviewChange();
  if (oldUrl) {
    window.setTimeout(() => {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(oldUrl);
    }, 250);
  }
}

/**
 * Печать PDF на ПК через невидимый iframe без навигации и без закрытия открытых карточек/шторок.
 * Гарантирует удаление DOM-элемента `<iframe>`, очистку всех страховочных таймеров и `URL.revokeObjectURL`.
 */
export function printPdfBytesViaDesktopIframe(
  pdfBytes: Uint8Array,
  options?: { cleanupDelayMs?: number; onPrintErrorFallback?: () => void },
): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      resolve();
      return;
    }

    installPrintUnloadCleanupOnce();

    const cleanupDelayMs = options?.cleanupDelayMs ?? 1500;
    const blob = pdfBytesToBlob(pdfBytes);
    const url = URL.createObjectURL(blob);

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('data-icase-print-iframe', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.src = url;

    let cleaned = false;
    let disposedNow = false;
    let resolved = false;
    let onloadTimerId: number | null = null;
    let safetyTimerId: number | null = null;
    let delayedDisposeTimerId: number | null = null;

    const clearPendingTimers = () => {
      if (onloadTimerId !== null) {
        window.clearTimeout(onloadTimerId);
        onloadTimerId = null;
      }
      if (safetyTimerId !== null) {
        window.clearTimeout(safetyTimerId);
        safetyTimerId = null;
      }
      if (delayedDisposeTimerId !== null) {
        window.clearTimeout(delayedDisposeTimerId);
        delayedDisposeTimerId = null;
      }
    };

    const disposeNow = () => {
      if (disposedNow) return;
      disposedNow = true;
      clearPendingTimers();
      activePrintCleanupFns.delete(disposeNow);
      iframe.onload = null;
      iframe.onerror = null;
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    };

    activePrintCleanupFns.add(disposeNow);

    const finishResolve = () => {
      if (resolved) return;
      resolved = true;
      resolve();
    };

    const scheduleCleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (onloadTimerId !== null) {
        window.clearTimeout(onloadTimerId);
        onloadTimerId = null;
      }
      if (safetyTimerId !== null) {
        window.clearTimeout(safetyTimerId);
        safetyTimerId = null;
      }
      delayedDisposeTimerId = window.setTimeout(disposeNow, cleanupDelayMs);
    };

    iframe.onload = () => {
      try {
        const contentWin = iframe.contentWindow;
        if (!contentWin || typeof contentWin.print !== 'function') {
          throw new Error('Print API unavailable in iframe');
        }
        const onAfterPrint = () => {
          contentWin.removeEventListener('afterprint', onAfterPrint);
          scheduleCleanup();
          finishResolve();
        };
        contentWin.addEventListener('afterprint', onAfterPrint);
        contentWin.focus();
        contentWin.print();
      } catch {
        options?.onPrintErrorFallback?.();
      }
      onloadTimerId = window.setTimeout(() => {
        scheduleCleanup();
        finishResolve();
      }, 1000);
    };

    iframe.onerror = () => {
      options?.onPrintErrorFallback?.();
      scheduleCleanup();
      finishResolve();
    };

    document.body.appendChild(iframe);

    safetyTimerId = window.setTimeout(() => {
      scheduleCleanup();
      finishResolve();
    }, 30_000);
  });
}

export async function printPdfBlobInPlace(pdfBytes: Uint8Array, title?: string): Promise<void> {
  if (typeof window === 'undefined') return;

  if (isMobilePrintEnvironment()) {
    openQuickPdfPreviewInPlace(pdfBytes, title);
    return;
  }

  await printPdfBytesViaDesktopIframe(pdfBytes, {
    onPrintErrorFallback: () => {
      openQuickPdfPreviewInPlace(pdfBytes, title);
    },
  });
}
