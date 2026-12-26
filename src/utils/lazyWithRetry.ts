import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export const CHUNK_RELOAD_TS_KEY = 'crm_chunk_reload_ts';
export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

const CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /ChunkLoadError/i,
  /Loading chunk [\w-]+ failed/i,
  /Loading CSS chunk [\w-]+ failed/i,
  /Unable to preload CSS/i,
  /Failed to load module script/i,
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message)
        : String(error);
  const combined = `${name} ${message}`;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(combined));
}

/**
 * Выполняет мягкую перезагрузку страницы не чаще 1 раза в 30 секунд (`crm_chunk_reload_ts` в sessionStorage),
 * полностью сохраняя текущий URL (`?item=ID`, `#section`, фильтры) и все данные в `localStorage`.
 */
export function triggerGuardedChunkReload(
  options?: { nowMs?: number; reloadFn?: () => void },
): boolean {
  if (typeof window === 'undefined') return false;
  const now = options?.nowMs ?? Date.now();

  try {
    const rawLast = window.sessionStorage.getItem(CHUNK_RELOAD_TS_KEY);
    const lastTs = rawLast ? Number(rawLast) : 0;
    if (Number.isFinite(lastTs) && lastTs > 0 && now - lastTs < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_TS_KEY, String(now));
  } catch {
    // Если sessionStorage недоступен — не уходим в потенциально бесконечный цикл reload
    return false;
  }

  const doReload = options?.reloadFn ?? (() => window.location.reload());
  doReload();
  return true;
}

let vitePreloadHandlerInstalled = false;

/**
 * Глобальный перехватчик события `vite:preloadError` (срабатывает при ненайденном хеше JS/CSS чанка после деплоя).
 */
export function installVitePreloadErrorHandler(reloadFn?: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  if (vitePreloadHandlerInstalled && !reloadFn) return () => {};
  vitePreloadHandlerInstalled = true;

  const handler = (event: Event) => {
    const reloaded = triggerGuardedChunkReload({ reloadFn });
    if (reloaded) {
      event.preventDefault();
    }
  };

  window.addEventListener('vite:preloadError', handler);
  return () => {
    window.removeEventListener('vite:preloadError', handler);
    if (!reloadFn) {
      vitePreloadHandlerInstalled = false;
    }
  };
}

/**
 * Обёртка над `React.lazy(...)` с защитой от падения SPA после выкатки нового релиза на сервер.
 * При `ChunkLoadError` / `Failed to fetch dynamically imported module`:
 * 1) делает 1 быстрый повторный `importFn()` с обходом транзиентного сетевого сбоя;
 * 2) если чанк удалён новым деплоем — выполняет защищённый `window.location.reload()` (не чаще 1 раза в 30 сек).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  importFn: () => Promise<{ default: T }>,
  options?: { reloadFn?: () => void },
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await importFn();
    } catch (firstErr) {
      if (!isChunkLoadError(firstErr)) {
        throw firstErr;
      }

      // Короткий повтор на случай секундного мигания Wi-Fi
      try {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 180);
        });
        return await importFn();
      } catch (retryErr) {
        if (isChunkLoadError(retryErr)) {
          const reloaded = triggerGuardedChunkReload({ reloadFn: options?.reloadFn });
          if (reloaded) {
            // Пока браузер перезагружает вкладку, держим Suspense в ожидании без вспышки экрана ошибки
            return new Promise<{ default: T }>(() => {});
          }
        }
        throw retryErr;
      }
    }
  });
}
