import { forwardRef, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Combobox,
  Group,
  InputBase,
  Loader,
  ScrollArea,
  Text,
  useCombobox,
  type MantineSize,
} from '@mantine/core';
import { Check, ChevronDown, Plus, X } from 'lucide-react';

export type RawCreatableOption =
  | string
  | number
  | null
  | undefined
  | {
      value: string | number | null | undefined;
      label?: string | number | null;
      disabled?: boolean;
    };

export interface CreatableSelectProps {
  data: ReadonlyArray<RawCreatableOption>;
  value: string | number | null | undefined;
  onChange: (value: string | null) => void;
  /**
   * Может вернуть созданный `value` (например, UUID новой категории из БД) —
   * синхронно или через Promise. Если возвращает `undefined` / `void`,
   * в `onChange` передаётся введённый `newLabel`.
   */
  onCreateOption?: (newLabel: string) => unknown;
  label?: React.ReactNode;
  description?: React.ReactNode;
  placeholder?: string;
  error?: React.ReactNode;
  size?: MantineSize;
  clearable?: boolean;
  disabled?: boolean;
  withAsterisk?: boolean;
  withinPortal?: boolean;
  zIndex?: number;
  leftSection?: React.ReactNode;
  selectOnFocus?: boolean;
  creatableLabel?: (query: string) => string;
  'aria-label'?: string;
  'data-testid'?: string;
  style?: React.CSSProperties;
  styles?: Record<string, React.CSSProperties>;
}

interface NormalizedOption {
  value: string;
  label: string;
  disabled?: boolean;
}

const CREATE_SENTINEL_PREFIX = '__create_option__:';

export const CreatableSelect = forwardRef<HTMLInputElement, CreatableSelectProps>(
  function CreatableSelect(
    {
      data,
      value,
      onChange,
      onCreateOption,
      label,
      description,
      placeholder = 'Поиск или ввод своего варианта…',
      error,
      size = 'sm',
      clearable = false,
      disabled = false,
      withAsterisk,
      withinPortal = true,
      zIndex = 1000,
      leftSection,
      selectOnFocus = true,
      creatableLabel = (q) => `+ Добавить «${q}»`,
      'aria-label': ariaLabel,
      'data-testid': dataTestId,
      style,
      styles,
    }: CreatableSelectProps,
    ref,
  ) {
    const combobox = useCombobox({
      onDropdownClose: () => {
        combobox.resetSelectedOption();
      },
    });

    const [isCreating, setIsCreating] = useState(false);

    const normalizedOptions = useMemo<NormalizedOption[]>(() => {
      const out: NormalizedOption[] = [];
      const seen = new Set<string>();
      for (const raw of data ?? []) {
        if (raw === null || raw === undefined) continue;
        if (typeof raw === 'string' || typeof raw === 'number') {
          const val = String(raw).trim();
          if (!val || seen.has(val.toLowerCase())) continue;
          seen.add(val.toLowerCase());
          out.push({ value: val, label: val });
        } else if (typeof raw === 'object') {
          const val = String(raw.value ?? '').trim();
          if (!val || seen.has(val.toLowerCase())) continue;
          seen.add(val.toLowerCase());
          const lbl =
            raw.label !== null && raw.label !== undefined && String(raw.label).trim()
              ? String(raw.label).trim()
              : val;
          out.push({ value: val, label: lbl, disabled: raw.disabled });
        }
      }
      return out;
    }, [data]);

    const normalizedValue = value === null || value === undefined ? '' : String(value).trim();

    const selectedOption = useMemo(
      () =>
        normalizedOptions.find(
          (opt) =>
            opt.value === normalizedValue ||
            opt.value.toLowerCase() === normalizedValue.toLowerCase() ||
            opt.label.toLowerCase() === normalizedValue.toLowerCase(),
        ) ?? null,
      [normalizedOptions, normalizedValue],
    );

    const resolvedDisplayLabel = selectedOption ? selectedOption.label : normalizedValue;
    const [search, setSearch] = useState<string>(resolvedDisplayLabel);

    useEffect(() => {
      if (!isCreating) {
        setSearch(resolvedDisplayLabel);
      }
    }, [resolvedDisplayLabel, isCreating]);

    const trimmedQuery = search.trim();
    const isTypingCustomQuery =
      trimmedQuery.length > 0 &&
      trimmedQuery.toLowerCase() !== resolvedDisplayLabel.trim().toLowerCase();

    const filteredOptions = useMemo(() => {
      if (!isTypingCustomQuery) return normalizedOptions;
      const qLower = trimmedQuery.toLowerCase();
      return normalizedOptions.filter(
        (opt) =>
          opt.label.toLowerCase().includes(qLower) || opt.value.toLowerCase().includes(qLower),
      );
    }, [isTypingCustomQuery, normalizedOptions, trimmedQuery]);

    const exactOptionMatch = useMemo(() => {
      if (!trimmedQuery) return null;
      const qLower = trimmedQuery.toLowerCase();
      return (
        normalizedOptions.find(
          (opt) => opt.label.toLowerCase() === qLower || opt.value.toLowerCase() === qLower,
        ) ?? null
      );
    }, [normalizedOptions, trimmedQuery]);

    const exactOptionExists = trimmedQuery.length === 0 || Boolean(exactOptionMatch);
    const canCreateQuery = trimmedQuery.length > 0 && !exactOptionExists;

    const handleOptionSubmit = (submittedVal: string) => {
      if (submittedVal.startsWith(CREATE_SENTINEL_PREFIX)) {
        const createdText = submittedVal.slice(CREATE_SENTINEL_PREFIX.length).trim();
        combobox.closeDropdown();
        if (!createdText || isCreating) {
          return;
        }

        if (!onCreateOption) {
          onChange(createdText);
          setSearch(createdText);
          return;
        }

        setSearch(createdText);
        let outcome: unknown;
        try {
          outcome = onCreateOption(createdText);
        } catch {
          setSearch(resolvedDisplayLabel);
          return;
        }

        if (outcome && typeof (outcome as Promise<unknown>).then === 'function') {
          setIsCreating(true);
          void (outcome as Promise<unknown>)
            .then((resolvedId) => {
              if (typeof resolvedId === 'string' && resolvedId.trim()) {
                onChange(resolvedId.trim());
                setSearch(createdText);
              } else if (resolvedId === null) {
                setSearch(resolvedDisplayLabel);
              } else {
                onChange(createdText);
                setSearch(createdText);
              }
            })
            .catch(() => {
              setSearch(resolvedDisplayLabel);
            })
            .finally(() => {
              setIsCreating(false);
            });
          return;
        }

        if (typeof outcome === 'string' && outcome.trim()) {
          onChange(outcome.trim());
          setSearch(createdText);
        } else if (outcome === null) {
          setSearch(resolvedDisplayLabel);
        } else {
          onChange(createdText);
          setSearch(createdText);
        }
        return;
      }

      const found = normalizedOptions.find((o) => o.value === submittedVal);
      onChange(submittedVal);
      setSearch(found ? found.label : submittedVal);
      combobox.closeDropdown();
    };

    return (
      <Combobox
        store={combobox}
        withinPortal={withinPortal}
        zIndex={zIndex}
        onOptionSubmit={handleOptionSubmit}
      >
        <Combobox.Target>
          <InputBase
            ref={ref}
            label={label}
            description={description}
            placeholder={placeholder}
            error={error}
            size={size}
            disabled={disabled || isCreating}
            withAsterisk={withAsterisk}
            aria-label={ariaLabel}
            data-testid={dataTestId}
            style={style}
            styles={styles}
            leftSection={leftSection}
            leftSectionPointerEvents="none"
            value={search}
            rightSectionPointerEvents={clearable && normalizedValue && !isCreating ? 'all' : 'none'}
            rightSection={
              isCreating ? (
                <Loader size={13} color="blue" />
              ) : clearable && normalizedValue && !disabled ? (
                <ActionIcon
                  type="button"
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Очистить выбор"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(null);
                    setSearch('');
                    combobox.openDropdown();
                  }}
                >
                  <X size={13} />
                </ActionIcon>
              ) : (
                <ChevronDown size={14} color="#64748B" />
              )
            }
            onClick={() => {
              if (!disabled && !isCreating) combobox.openDropdown();
            }}
            onFocus={(event) => {
              if (!disabled && !isCreating) {
                combobox.openDropdown();
                if (selectOnFocus && event.currentTarget.value) {
                  try {
                    event.currentTarget.select();
                  } catch {
                    // ignore in synthetic DOM environments without selection support
                  }
                }
              }
            }}
            onBlur={() => {
              combobox.closeDropdown();
              if (!isCreating) {
                setSearch(resolvedDisplayLabel);
              }
            }}
            onChange={(event) => {
              const nextText = event.currentTarget.value;
              setSearch(nextText);
              if (clearable && nextText === '' && normalizedValue) {
                onChange(null);
              }
              combobox.openDropdown();
              combobox.updateSelectedOptionIndex();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                if (exactOptionMatch && isTypingCustomQuery) {
                  event.preventDefault();
                  handleOptionSubmit(exactOptionMatch.value);
                  return;
                }
                if (canCreateQuery && filteredOptions.length === 0) {
                  event.preventDefault();
                  handleOptionSubmit(`${CREATE_SENTINEL_PREFIX}${trimmedQuery}`);
                  return;
                }
                if (filteredOptions.length === 1 && !canCreateQuery) {
                  event.preventDefault();
                  handleOptionSubmit(filteredOptions[0].value);
                }
              }
            }}
          />
        </Combobox.Target>

        <Combobox.Dropdown>
          <Combobox.Options>
            <ScrollArea.Autosize mah={248} type="scroll">
              {filteredOptions.map((item) => {
                const active =
                  item.value === normalizedValue ||
                  item.value.toLowerCase() === normalizedValue.toLowerCase();
                return (
                  <Combobox.Option
                    key={item.value}
                    value={item.value}
                    disabled={item.disabled}
                    active={active}
                  >
                    <Group justify="space-between" gap="xs" wrap="nowrap">
                      <Text size="xs" fw={active ? 700 : 500} lineClamp={1} style={{ flex: 1 }}>
                        {item.label}
                      </Text>
                      {active && <Check size={13} color="#2563EB" />}
                    </Group>
                  </Combobox.Option>
                );
              })}

              {canCreateQuery && (
                <Combobox.Option
                  value={`${CREATE_SENTINEL_PREFIX}${trimmedQuery}`}
                  data-testid={
                    dataTestId ? `${dataTestId}-create-option` : 'creatable-select-add-option'
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  style={{
                    backgroundColor: '#EFF6FF',
                    borderRadius: 6,
                    marginTop: filteredOptions.length > 0 ? 4 : 0,
                    border: '1px solid #BFDBFE',
                  }}
                >
                  <Group gap={6} wrap="nowrap">
                    <Plus size={14} color="#2563EB" style={{ flexShrink: 0 }} />
                    <Text size="xs" fw={700} c="blue.8" lineClamp={1}>
                      {creatableLabel(trimmedQuery)}
                    </Text>
                  </Group>
                </Combobox.Option>
              )}

              {filteredOptions.length === 0 && !canCreateQuery && (
                <Combobox.Empty>Список пуст — начните ввод, чтобы добавить вариант</Combobox.Empty>
              )}
            </ScrollArea.Autosize>
          </Combobox.Options>
        </Combobox.Dropdown>
      </Combobox>
    );
  },
);
