import { forwardRef, useMemo } from 'react';
import {
  MultiSelect,
  Select,
  type ComboboxItem,
  type ComboboxItemGroup,
  type MultiSelectProps,
  type SelectProps,
} from '@mantine/core';

export type RawSafeSelectItem =
  | string
  | number
  | null
  | undefined
  | {
      value: string | number | null | undefined;
      label?: string | number | null;
      disabled?: boolean;
    }
  | {
      group: string;
      items: ReadonlyArray<
        | string
        | number
        | null
        | undefined
        | {
            value: string | number | null | undefined;
            label?: string | number | null;
            disabled?: boolean;
          }
      >;
    };

export function normalizeSafeComboboxData(
  rawData: ReadonlyArray<RawSafeSelectItem> | undefined | null,
): Array<ComboboxItem | ComboboxItemGroup<ComboboxItem>> {
  if (!Array.isArray(rawData) || rawData.length === 0) return [];
  const seen = new Set<string>();
  const out: Array<ComboboxItem | ComboboxItemGroup<ComboboxItem>> = [];

  const toItem = (entry: unknown): ComboboxItem | null => {
    if (entry === null || entry === undefined) return null;
    if (typeof entry === 'string' || typeof entry === 'number') {
      const val = String(entry).trim();
      if (!val || seen.has(val)) return null;
      seen.add(val);
      return { value: val, label: val };
    }
    if (typeof entry === 'object' && 'value' in (entry as Record<string, unknown>)) {
      const rec = entry as {
        value: string | number | null | undefined;
        label?: string | number | null;
        disabled?: boolean;
      };
      const val = rec.value === null || rec.value === undefined ? '' : String(rec.value).trim();
      if (!val || seen.has(val)) return null;
      seen.add(val);
      const rawLabel =
        rec.label !== undefined && rec.label !== null && String(rec.label).trim() !== ''
          ? String(rec.label)
          : val;
      return {
        value: val,
        label: rawLabel,
        ...(rec.disabled !== undefined ? { disabled: Boolean(rec.disabled) } : {}),
      };
    }
    return null;
  };

  for (const raw of rawData) {
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'object' && 'group' in raw && Array.isArray(raw.items)) {
      const groupItems: ComboboxItem[] = [];
      for (const sub of raw.items) {
        const normalized = toItem(sub);
        if (normalized) groupItems.push(normalized);
      }
      if (groupItems.length > 0) {
        out.push({
          group: String(raw.group || 'Группа'),
          items: groupItems,
        });
      }
      continue;
    }
    const single = toItem(raw);
    if (single) out.push(single);
  }

  return out;
}

export interface SafeSelectProps extends Omit<SelectProps, 'data' | 'value'> {
  data?: ReadonlyArray<RawSafeSelectItem> | null;
  value?: string | number | null | undefined;
}

/**
 * Защищённая обёртка над Mantine `Select`:
 * - принимает любые ID (`number | string | null | undefined`),
 * - приводит `value` и все `data[].value` к `String(...)`,
 * - отфильтровывает пустые значения и автоматически удаляет дубликаты `value`.
 */
export const SafeSelect = forwardRef<HTMLInputElement, SafeSelectProps>(function SafeSelect(
  { data, value, ...rest },
  ref,
) {
  const normalizedData = useMemo(() => normalizeSafeComboboxData(data), [data]);
  const normalizedValue = useMemo(() => {
    if (value === null || value === undefined) return null;
    const str = String(value).trim();
    return str === '' ? null : str;
  }, [value]);

  return <Select ref={ref} data={normalizedData} value={normalizedValue} {...rest} />;
});

export interface SafeMultiSelectProps extends Omit<MultiSelectProps, 'data' | 'value'> {
  data?: ReadonlyArray<RawSafeSelectItem> | null;
  value?: ReadonlyArray<string | number | null | undefined> | null;
}

/**
 * Защищённая обёртка над Mantine `MultiSelect` с авто-приведением к строкам и дедупликацией опций и выбранных ID.
 */
export const SafeMultiSelect = forwardRef<HTMLInputElement, SafeMultiSelectProps>(
  function SafeMultiSelect({ data, value, ...rest }, ref) {
    const normalizedData = useMemo(() => normalizeSafeComboboxData(data), [data]);
    const normalizedValue = useMemo(() => {
      if (!Array.isArray(value)) return [];
      const seen = new Set<string>();
      const clean: string[] = [];
      for (const v of value) {
        if (v === null || v === undefined) continue;
        const s = String(v).trim();
        if (!s || seen.has(s)) continue;
        seen.add(s);
        clean.push(s);
      }
      return clean;
    }, [value]);

    return <MultiSelect ref={ref} data={normalizedData} value={normalizedValue} {...rest} />;
  },
);
