import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Combobox,
  Group,
  InputBase,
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
  onCreateOption?: (newLabel: string) => void;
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
  creatableLabel?: (query: string) => string;
  'aria-label'?: string;
  'data-testid'?: string;
  style?: React.CSSProperties;
}

interface NormalizedOption {
  value: string;
  label: string;
  disabled?: boolean;
}

const CREATE_SENTINEL_PREFIX = '__create_option__:';

export function CreatableSelect({
  data,
  value,
  onChange,
  onCreateOption,
  label,
  description,
  placeholder = 'Выберите или введите свой вариант…',
  error,
  size = 'sm',
  clearable = false,
  disabled = false,
  withAsterisk,
  withinPortal = true,
  zIndex = 1000,
  creatableLabel = (q) => `+ Добавить «${q}»`,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
  style,
}: CreatableSelectProps) {
  const combobox = useCombobox({
    onDropdownClose: () => {
      combobox.resetSelectedOption();
    },
  });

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
          opt.value === normalizedValue || opt.value.toLowerCase() === normalizedValue.toLowerCase(),
      ) ?? null,
    [normalizedOptions, normalizedValue],
  );

  const resolvedDisplayLabel = selectedOption ? selectedOption.label : normalizedValue;
  const [search, setSearch] = useState<string>(resolvedDisplayLabel);

  useEffect(() => {
    setSearch(resolvedDisplayLabel);
  }, [resolvedDisplayLabel]);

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

  const exactOptionExists = useMemo(() => {
    if (!trimmedQuery) return true;
    const qLower = trimmedQuery.toLowerCase();
    return normalizedOptions.some(
      (opt) => opt.label.toLowerCase() === qLower || opt.value.toLowerCase() === qLower,
    );
  }, [normalizedOptions, trimmedQuery]);

  const canCreateQuery = trimmedQuery.length > 0 && !exactOptionExists;

  const handleOptionSubmit = (submittedVal: string) => {
    if (submittedVal.startsWith(CREATE_SENTINEL_PREFIX)) {
      const createdText = submittedVal.slice(CREATE_SENTINEL_PREFIX.length).trim();
      if (createdText) {
        onCreateOption?.(createdText);
        onChange(createdText);
        setSearch(createdText);
      }
      combobox.closeDropdown();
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
          label={label}
          description={description}
          placeholder={placeholder}
          error={error}
          size={size}
          disabled={disabled}
          withAsterisk={withAsterisk}
          aria-label={ariaLabel}
          data-testid={dataTestId}
          style={style}
          value={search}
          rightSectionPointerEvents={clearable && normalizedValue ? 'all' : 'none'}
          rightSection={
            clearable && normalizedValue && !disabled ? (
              <ActionIcon
                type="button"
                size="xs"
                variant="subtle"
                color="gray"
                aria-label="Очистить выбор"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(null);
                  setSearch('');
                }}
              >
                <X size={13} />
              </ActionIcon>
            ) : (
              <ChevronDown size={14} color="#64748B" />
            )
          }
          onClick={() => {
            if (!disabled) combobox.openDropdown();
          }}
          onFocus={() => {
            if (!disabled) combobox.openDropdown();
          }}
          onBlur={() => {
            combobox.closeDropdown();
            setSearch(resolvedDisplayLabel);
          }}
          onChange={(event) => {
            const nextText = event.currentTarget.value;
            setSearch(nextText);
            combobox.openDropdown();
            combobox.updateSelectedOptionIndex();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && canCreateQuery && filteredOptions.length === 0) {
              event.preventDefault();
              handleOptionSubmit(`${CREATE_SENTINEL_PREFIX}${trimmedQuery}`);
            }
          }}
        />
      </Combobox.Target>

      <Combobox.Dropdown>
        <Combobox.Options>
          <ScrollArea.Autosize mah={240} type="scroll">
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
                style={{
                  backgroundColor: '#EFF6FF',
                  borderTop: filteredOptions.length > 0 ? '1px solid #BFDBFE' : undefined,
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
}
