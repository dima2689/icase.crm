import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type HorizontalPillAccent = 'dark' | 'blue' | 'teal' | 'orange' | 'red';

export interface HorizontalPillItem {
  value: string | number;
  label: React.ReactNode;
  count?: number | null;
  icon?: React.ReactNode;
  disabled?: boolean;
  accent?: HorizontalPillAccent;
}

export interface HorizontalPillBarProps {
  items: ReadonlyArray<HorizontalPillItem>;
  value: string | number | null | undefined;
  onChange: (value: string) => void;
  ariaLabel?: string;
  accent?: HorizontalPillAccent;
  pillTestIdPrefix?: string;
  className?: string;
  style?: React.CSSProperties;
  'data-testid'?: string;
}

interface NormalizedHorizontalPillItem {
  value: string;
  label: React.ReactNode;
  count?: number | null;
  icon?: React.ReactNode;
  disabled?: boolean;
  accent?: HorizontalPillAccent;
}

export function HorizontalPillBar({
  items,
  value,
  onChange,
  ariaLabel,
  accent = 'dark',
  pillTestIdPrefix,
  className,
  style,
  'data-testid': dataTestId,
}: HorizontalPillBarProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const pillRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const prevValueRef = useRef<string | null>(null);

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const normalizedItems = useMemo<NormalizedHorizontalPillItem[]>(() => {
    if (!Array.isArray(items) || items.length === 0) return [];
    const seen = new Set<string>();
    const out: NormalizedHorizontalPillItem[] = [];
    for (const raw of items) {
      if (!raw || raw.value === null || raw.value === undefined) continue;
      const val = String(raw.value).trim();
      if (!val || seen.has(val)) continue;
      seen.add(val);
      out.push({
        value: val,
        label: raw.label,
        count: typeof raw.count === 'number' && Number.isFinite(raw.count) ? raw.count : null,
        icon: raw.icon,
        disabled: raw.disabled,
        accent: raw.accent,
      });
    }
    return out;
  }, [items]);

  const normalizedValue = value === null || value === undefined ? '' : String(value).trim();

  const updateScrollEdges = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScrollLeft - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    updateScrollEdges();
    const el = viewportRef.current;
    if (!el) return;

    const handleScroll = () => updateScrollEdges();
    el.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updateScrollEdges());
      observer.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
      observer?.disconnect();
    };
  }, [normalizedItems.length, updateScrollEdges]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const delta = event.deltaY;
      const atStart = el.scrollLeft <= 0 && delta < 0;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && delta > 0;
      if (atStart || atEnd) return;
      event.preventDefault();
      el.scrollLeft += delta;
      updateScrollEdges();
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [updateScrollEdges]);

  useEffect(() => {
    if (prevValueRef.current === null) {
      prevValueRef.current = normalizedValue;
      return;
    }
    if (prevValueRef.current === normalizedValue) {
      return;
    }
    prevValueRef.current = normalizedValue;
    const targetBtn = pillRefs.current.get(normalizedValue);
    if (targetBtn && typeof targetBtn.scrollIntoView === 'function') {
      targetBtn.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [normalizedValue]);

  const scrollByDirection = (dir: -1 | 1) => {
    const el = viewportRef.current;
    if (!el) return;
    const step = Math.max(160, Math.round(el.clientWidth * 0.65)) * dir;
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: step, behavior: 'smooth' });
    } else {
      el.scrollLeft += step;
    }
    updateScrollEdges();
  };

  if (normalizedItems.length === 0) {
    return null;
  }

  return (
    <div
      className={className ? `crm-pill-bar ${className}` : 'crm-pill-bar'}
      style={style}
      role="group"
      aria-label={ariaLabel}
      data-testid={dataTestId}
    >
      {canScrollLeft && (
        <div className="crm-pill-bar__edge crm-pill-bar__edge--left">
          <button
            type="button"
            className="crm-pill-bar__arrow"
            aria-label="Прокрутить влево"
            data-testid="pill-bar-scroll-left"
            onClick={() => scrollByDirection(-1)}
          >
            ‹
          </button>
        </div>
      )}

      <div
        ref={viewportRef}
        className="crm-pill-bar__viewport crm-scroll-strip"
        data-can-scroll-left={canScrollLeft ? 'true' : 'false'}
        data-can-scroll-right={canScrollRight ? 'true' : 'false'}
        data-testid={dataTestId ? `${dataTestId}-viewport` : undefined}
      >
        {normalizedItems.map((item) => {
          const isActive = item.value === normalizedValue;
          const resolvedAccent = item.accent ?? accent;
          return (
            <button
              key={item.value}
              ref={(node) => {
                if (node) {
                  pillRefs.current.set(item.value, node);
                } else {
                  pillRefs.current.delete(item.value);
                }
              }}
              type="button"
              disabled={item.disabled}
              aria-pressed={isActive}
              data-active={isActive ? 'true' : 'false'}
              data-accent={resolvedAccent}
              data-pill-value={item.value}
              data-testid={pillTestIdPrefix ? `${pillTestIdPrefix}-${item.value}` : undefined}
              className="crm-pill-bar__pill"
              onClick={() => {
                if (item.disabled) return;
                onChange(item.value);
              }}
            >
              {item.icon && <span className="crm-pill-bar__icon">{item.icon}</span>}
              <span>{item.label}</span>
              {item.count !== null && item.count !== undefined && (
                <span className="crm-pill-bar__count tabular-nums">{item.count}</span>
              )}
            </button>
          );
        })}
      </div>

      {canScrollRight && (
        <div className="crm-pill-bar__edge crm-pill-bar__edge--right">
          <button
            type="button"
            className="crm-pill-bar__arrow"
            aria-label="Прокрутить вправо"
            data-testid="pill-bar-scroll-right"
            onClick={() => scrollByDirection(1)}
          >
            ›
          </button>
        </div>
      )}
    </div>
  );
}
