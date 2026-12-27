import { forwardRef, useState } from 'react';
import { NumberInput, type NumberInputProps } from '@mantine/core';

export function coerceSafeNumericValue(
  raw: number | string | null | undefined,
  options?: { min?: number; max?: number; fallback?: number },
): number {
  const minVal =
    typeof options?.min === 'number' && Number.isFinite(options.min) ? options.min : undefined;
  const maxVal =
    typeof options?.max === 'number' && Number.isFinite(options.max) ? options.max : undefined;
  const defaultFallback =
    options?.fallback !== undefined && Number.isFinite(options.fallback)
      ? options.fallback
      : minVal !== undefined && minVal >= 0
        ? minVal
        : 0;

  let num: number;
  if (typeof raw === 'number') {
    num = Number.isFinite(raw) ? raw : defaultFallback;
  } else if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/[\s\u00A0\u202F]+/g, '').replace(',', '.');
    if (!cleaned) {
      num = defaultFallback;
    } else {
      const parsed = Number(cleaned);
      num = Number.isFinite(parsed) ? parsed : defaultFallback;
    }
  } else {
    num = defaultFallback;
  }

  if (minVal !== undefined && num < minVal) {
    num = minVal;
  }
  if (maxVal !== undefined && num > maxVal) {
    num = maxVal;
  }
  return Object.is(num, -0) ? 0 : num;
}

export interface SafeNumberInputProps extends Omit<NumberInputProps, 'value' | 'onChange'> {
  value?: number | string | null | undefined;
  /** Гарантированно вызывается с конечным числом (`number`, никогда не `NaN` и `>= min` при `min >= 0`) */
  onChange?: (value: number) => void;
  fallbackValue?: number;
}

/**
 * Защищённая обёртка над Mantine `NumberInput`:
 * - всегда передаёт в `onChange` конечное число (`number`, никогда не `NaN` и не строку `""`),
 * - зажимает отрицательные значения при `min >= 0`,
 * - комфортно переживает полную очистку поля пользователем во время ввода без скачка курсора на `"0"`.
 */
export const SafeNumberInput = forwardRef<HTMLInputElement, SafeNumberInputProps>(
  function SafeNumberInput(
    { value, onChange, min, max, fallbackValue, onBlur, allowNegative, ...rest },
    ref,
  ) {
    const [clearedWhileFocused, setClearedWhileFocused] = useState(false);

    const effectiveAllowNegative =
      allowNegative !== undefined
        ? allowNegative
        : !(typeof min === 'number' && min >= 0);

    const resolvedDisplayValue: number | string =
      clearedWhileFocused && (value === 0 || value === '' || value == null)
        ? ''
        : value === '' || value === null || value === undefined
          ? ''
          : coerceSafeNumericValue(value, { min, max, fallback: fallbackValue });

    return (
      <NumberInput
        ref={ref}
        min={min}
        max={max}
        allowNegative={effectiveAllowNegative}
        value={resolvedDisplayValue}
        onChange={(rawNext) => {
          const isEmpty = rawNext === '' || rawNext === null || rawNext === undefined;
          setClearedWhileFocused(isEmpty);
          const safeNum = coerceSafeNumericValue(rawNext, {
            min,
            max,
            fallback: fallbackValue,
          });
          onChange?.(safeNum);
        }}
        onBlur={(event) => {
          setClearedWhileFocused(false);
          onBlur?.(event);
        }}
        {...rest}
      />
    );
  },
);

export interface MoneyInputProps extends SafeNumberInputProps {
  currencySymbol?: string;
}

/**
 * Безопасное денежное поле ввода (`min >= 0`, разделитель тысяч, `tabular-nums`, никогда не возвращает `NaN` или минус).
 */
export const MoneyInput = forwardRef<HTMLInputElement, MoneyInputProps>(function MoneyInput(
  { min = 0, thousandSeparator = ' ', decimalScale = 2, className, currencySymbol, rightSection, ...rest },
  ref,
) {
  const combinedClass = className ? `tabular-nums ${className}` : 'tabular-nums';
  return (
    <SafeNumberInput
      ref={ref}
      min={Math.max(0, min)}
      allowNegative={false}
      thousandSeparator={thousandSeparator}
      decimalScale={decimalScale}
      className={combinedClass}
      rightSection={rightSection ?? (currencySymbol ? <span>{currencySymbol}</span> : undefined)}
      {...rest}
    />
  );
});
