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
  // iPadOS 13+ маскируется под Macintosh, но имеет мультитач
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
 * Автоматически очищает DOM-элемент iframe и освобождает ObjectURL.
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
    let resolved = false;

    const finishResolve = () => {
      if (resolved) return;
      resolved = true;
      resolve();
    };

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
        if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
      }, cleanupDelayMs);
    };

    iframe.onload = () => {
      try {
        const contentWin = iframe.contentWindow;
        if (!contentWin || typeof contentWin.print !== 'function') {
          throw new Error('Print API unavailable in iframe');
        }
        const onAfterPrint = () => {
          contentWin.removeEventListener('afterprint', onAfterPrint);
          cleanup();
          finishResolve();
        };
        contentWin.addEventListener('afterprint', onAfterPrint);
        contentWin.focus();
        contentWin.print();
      } catch {
        options?.onPrintErrorFallback?.();
      }
      // Безопасное завершение промиса, чтобы UI-кнопки не зависали в состоянии loading
      window.setTimeout(() => {
        cleanup();
        finishResolve();
      }, 1000);
    };

    iframe.onerror = () => {
      options?.onPrintErrorFallback?.();
      cleanup();
      finishResolve();
    };

    document.body.appendChild(iframe);

    // Страховочный таймер очистки на случай блокировки onload PDF-плагином браузера
    window.setTimeout(() => {
      cleanup();
      finishResolve();
    }, 30_000);
  });
}

/**
 * Единый сервис печати PDF «на месте» (in-place) без ухода со страницы и без закрытия шторок/модалок:
 * - На ПК: печатает через скрытый <iframe> с автоочисткой DOM и URL.revokeObjectURL;
 * - На мобильном (iOS / Android / узкий экран): открывает компактную QuickPrintPreviewModal
 *   поверх текущей карточки с кнопками «Открыть PDF / Печать» и «Скачать PDF».
 */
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
