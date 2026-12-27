import { safeStorageSetItem } from '../utils/storageQuotaGuard';
import { useEffect, useRef } from 'react';

const SCROLL_STORAGE_THROTTLE_MS = 200;

function normalizeRouteKey(rawPath?: string): string {
  if (rawPath && rawPath.trim()) {
    const clean = rawPath.trim().replace(/^#\/?/, '').replace(/^\/+/, '');
    return `/${clean || 'pos'}`;
  }
  if (typeof window === 'undefined') return '/pos';
  const hashClean = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
  if (hashClean) return `/${hashClean}`;
  const pathClean = window.location.pathname.replace(/^\/+|\/+$/g, '').trim();
  return `/${pathClean || 'pos'}`;
}

function getStorageScrollKey(pathname: string): string {
  return `crm_scroll_${pathname}`;
}

function readCurrentScrollTop(pathname: string): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0;
  if (pathname === '/pos') {
    const posEl = document.querySelector<HTMLElement>('.pos-catalog-scroll');
    if (posEl) return Math.max(0, Math.round(posEl.scrollTop));
  }
  const winTop =
    window.scrollY ||
    document.documentElement?.scrollTop ||
    document.body?.scrollTop ||
    0;
  return Math.max(0, Math.round(winTop));
}

function applyScrollTop(pathname: string, targetTop: number): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true;
  if (pathname === '/pos') {
    const posEl = document.querySelector<HTMLElement>('.pos-catalog-scroll');
    if (!posEl) return targetTop === 0;
    posEl.scrollTop = targetTop;
    return (
      Math.abs(posEl.scrollTop - targetTop) <= 4 ||
      posEl.scrollHeight <= posEl.clientHeight + targetTop
    );
  }

  window.scrollTo({ top: targetTop, behavior: 'auto' });
  const maxReachable = Math.max(
    0,
    (document.documentElement?.scrollHeight || document.body?.scrollHeight || 0) -
      window.innerHeight,
  );
  const current = window.scrollY || document.documentElement?.scrollTop || 0;
  return (
    Math.abs(current - targetTop) <= 4 ||
    (maxReachable > 0 && targetTop <= maxReachable && Math.abs(current - maxReachable) <= 4)
  );
}

function saveScrollOffsetSafe(pathname: string, scrollTop: number): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getStorageScrollKey(pathname);
    const nextVal = String(Math.max(0, Math.round(scrollTop)));
    if (window.sessionStorage.getItem(key) !== nextVal) {
      safeStorageSetItem(window.sessionStorage, key, nextVal);
    }
  } catch {
    // Безопасно игнорируем ошибки sessionStorage
  }
}

function loadScrollOffsetSafe(pathname: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.sessionStorage.getItem(getStorageScrollKey(pathname));
    if (raw === null) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

/**
 * Сохраняет позицию прокрутки в sessionStorage (`crm_scroll_${pathname}`) строго с throttle (200 мс)
 * и `{ passive: true }` без синхронных `setState` на каждое событие прокрутки.
 */
export function useScrollRestoration(routePath?: string): void {
  const normalizedPath = normalizeRouteKey(routePath);
  const activePathRef = useRef<string>(normalizedPath);
  const latestScrollByPathRef = useRef<Map<string, number>>(new Map());
  const restoringRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    let throttleTimerId: number | null = null;
    let lastFlushedAt = 0;

    const flushScrollToStorage = () => {
      throttleTimerId = null;
      if (restoringRef.current) return;
      lastFlushedAt = Date.now();
      const curPath = activePathRef.current;
      const top = latestScrollByPathRef.current.get(curPath) ?? readCurrentScrollTop(curPath);
      saveScrollOffsetSafe(curPath, top);
    };

    const onScroll = (event: Event) => {
      if (restoringRef.current) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        !target.classList.contains('pos-catalog-scroll') &&
        target !== document.documentElement &&
        target !== document.body
      ) {
        return;
      }
      const curPath = activePathRef.current;
      latestScrollByPathRef.current.set(curPath, readCurrentScrollTop(curPath));

      const elapsed = Date.now() - lastFlushedAt;
      if (elapsed >= SCROLL_STORAGE_THROTTLE_MS) {
        flushScrollToStorage();
      } else if (throttleTimerId === null) {
        throttleTimerId = window.setTimeout(
          flushScrollToStorage,
          SCROLL_STORAGE_THROTTLE_MS - elapsed,
        );
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => {
      if (throttleTimerId !== null) {
        window.clearTimeout(throttleTimerId);
      }
      window.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const prevPath = activePathRef.current;
    if (prevPath !== normalizedPath) {
      const prevTop =
        latestScrollByPathRef.current.get(prevPath) ?? loadScrollOffsetSafe(prevPath);
      saveScrollOffsetSafe(prevPath, prevTop);
      activePathRef.current = normalizedPath;
    }

    const savedTop = loadScrollOffsetSafe(normalizedPath);
    latestScrollByPathRef.current.set(normalizedPath, savedTop);

    if (savedTop <= 0) {
      applyScrollTop(normalizedPath, 0);
      return undefined;
    }

    restoringRef.current = true;
    let cancelled = false;
    let frameId: number | null = null;
    const startedAt = performance.now();
    const MAX_RESTORE_MS = 450;

    const cancelOnUserInput = () => {
      cancelled = true;
      restoringRef.current = false;
    };

    window.addEventListener('wheel', cancelOnUserInput, { passive: true, once: true });
    window.addEventListener('touchmove', cancelOnUserInput, { passive: true, once: true });

    const attemptRestore = () => {
      if (cancelled) return;
      const reached = applyScrollTop(normalizedPath, savedTop);
      if (reached || performance.now() - startedAt >= MAX_RESTORE_MS) {
        restoringRef.current = false;
        return;
      }
      frameId = window.requestAnimationFrame(attemptRestore);
    };

    frameId = window.requestAnimationFrame(attemptRestore);

    return () => {
      cancelled = true;
      restoringRef.current = false;
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      window.removeEventListener('wheel', cancelOnUserInput);
      window.removeEventListener('touchmove', cancelOnUserInput);
    };
  }, [normalizedPath]);
}
