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
      keywords?: string | null;
      disabled?: boolean;
    };

export interface CreatableSelectProps {
  data: ReadonlyArray<RawCreatableOption>;
  value: string | number | null | undefined;
  onChange: (value: string | null) => void;
  /**
   * Может вернуть созданный `value` (например, UUID новой категории из БД) —
   * синхронно или через Promise. Если возвращает `undefined` / объект,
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
  /**
   * Если `false` (например, для поля «Цвет»), выпадающий список НЕ открывается при простом клике/фокусе,
   * а появляется только когда пользователь начинает печатать первые буквы.
   */
  openOnFocus?: boolean;
  /** Скрыть стрелку шеврона справа (для чистых текстовых полей с автоподсказкой при наборе). */
  hideChevron?: boolean;
  /**
   * Если `true`, ввод текста сразу синхронизируется с `onChange(nextText)` (не сбрасываясь на `onBlur`),
   * а клик по подсказке из выпадающего списка подставляет выбранный канонический вариант.
   */
  commitFreeTextOnChange?: boolean;
  creatableLabel?: (query: string) => string;
  'aria-label'?: string;
  'data-testid'?: string;
  className?: string;
  style?: React.CSSProperties;
  styles?: Record<string, React.CSSProperties>;
}

interface NormalizedOption {
  value: string;
  label: string;
  keywordsLower: string;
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
      openOnFocus = true,
      hideChevron = false,
      commitFreeTextOnChange = false,
      creatableLabel = (q) => `+ Добавить «${q}»`,
      'aria-label': ariaLabel,
      'data-testid': dataTestId,
      className,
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
    const [isFocused, setIsFocused] = useState(false);

    const normalizedOptions = useMemo<NormalizedOption[]>(() => {
      const out: NormalizedOption[] = [];
      const seen = new Set<string>();
      for (const raw of data ?? []) {
        if (raw === null || raw === undefined) continue;
        if (typeof raw === 'string' || typeof raw === 'number') {
          const val = String(raw).trim();
          if (!val || seen.has(val.toLowerCase())) continue;
          seen.add(val.toLowerCase());
          out.push({ value: val, label: val, keywordsLower: val.toLowerCase() });
        } else if (typeof raw === 'object') {
          const val = String(raw.value ?? '').trim();
          if (!val || seen.has(val.toLowerCase())) continue;
          seen.add(val.toLowerCase());
          const lbl =
            raw.label !== null && raw.label !== undefined && String(raw.label).trim()
              ? String(raw.label).trim()
              : val;
          const kw = `${lbl} ${val} ${raw.keywords ?? ''}`.toLowerCase();
          out.push({ value: val, label: lbl, keywordsLower: kw, disabled: raw.disabled });
        }
      }
      return out;
    }, [data]);

    const rawStringValue = value === null || value === undefined ? '' : String(value);
    const normalizedValue = rawStringValue.trim();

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
      if (isCreating) return;
      if (commitFreeTextOnChange && isFocused) {
        if (rawStringValue === '' && search !== '') {
          setSearch('');
        }
        return;
      }
      setSearch(resolvedDisplayLabel);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [resolvedDisplayLabel, rawStringValue, isCreating, commitFreeTextOnChange, isFocused]);

    const trimmedQuery = search.trim();
    const isTypingCustomQuery = commitFreeTextOnChange
      ? trimmedQuery.length > 0
      : trimmedQuery.length > 0 &&
        trimmedQuery.toLowerCase() !== resolvedDisplayLabel.trim().toLowerCase();

    const filteredOptions = useMemo(() => {
      if (!isTypingCustomQuery) return normalizedOptions;
      const qLower = trimmedQuery.toLowerCase();
      const matched: Array<{ opt: NormalizedOption; rank: number; idx: number }> = [];
      normalizedOptions.forEach((opt, idx) => {
        const lblLow = opt.label.toLowerCase();
        const valLow = opt.value.toLowerCase();
        if (lblLow.startsWith(qLower) || valLow.startsWith(qLower)) {
          matched.push({ opt, rank: 0, idx });
        } else if (lblLow.includes(qLower) || valLow.includes(qLower)) {
          matched.push({ opt, rank: 1, idx });
        } else if (opt.keywordsLower.includes(qLower)) {
          matched.push({ opt, rank: 2, idx });
        }
      });
      matched.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
      return matched.map((m) => m.opt);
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

    const showClearButton =
      clearable && Boolean(normalizedValue || (commitFreeTextOnChange && search)) && !disabled;

    const rightSectionNode = isCreating ? (
      <Loader size={13} color="blue" />
    ) : showClearButton ? (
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
          if (openOnFocus) {
            combobox.openDropdown();
          } else {
            combobox.closeDropdown();
          }
        }}
      >
        <X size={13} />
      </ActionIcon>
    ) : hideChevron ? undefined : (
      <ChevronDown size={14} color="#64748B" />
    );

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
            className={className}
            style={style}
            styles={styles}
            leftSection={leftSection}
            leftSectionPointerEvents="none"
            value={search}
            rightSectionPointerEvents={showClearButton && !isCreating ? 'all' : 'none'}
            rightSection={rightSectionNode}
            onClick={() => {
              if (!disabled && !isCreating && openOnFocus) {
                combobox.openDropdown();
              }
            }}
            onFocus={(event) => {
              setIsFocused(true);
              if (!disabled && !isCreating) {
                if (openOnFocus) {
                  combobox.openDropdown();
                }
                if (selectOnFocus && !commitFreeTextOnChange && event.currentTarget.value) {
                  try {
                    event.currentTarget.select();
                  } catch {
                    // ignore in synthetic DOM environments
                  }
                }
              }
            }}
            onBlur={() => {
              setIsFocused(false);
              combobox.closeDropdown();
              if (!isCreating && !commitFreeTextOnChange) {
                setSearch(resolvedDisplayLabel);
              }
            }}
            onChange={(event) => {
              const nextText = event.currentTarget.value;
              setSearch(nextText);
              if (commitFreeTextOnChange) {
                onChange(nextText || null);
              } else if (clearable && nextText === '' && normalizedValue) {
                onChange(null);
              }
              if (!openOnFocus) {
                if (nextText.trim().length > 0) {
                  combobox.openDropdown();
                  combobox.updateSelectedOptionIndex();
                } else {
                  combobox.closeDropdown();
                }
              } else {
                combobox.openDropdown();
                combobox.updateSelectedOptionIndex();
              }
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
                    {!creatableLabel(trimmedQuery).trim().startsWith('+') && (
                      <Plus size={14} color="#2563EB" style={{ flexShrink: 0 }} />
                    )}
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
