import { useMemo, useState } from 'react';
import { ActionIcon, Button, Group, TextInput, type MantineColor } from '@mantine/core';
import { Check, Plus, X } from 'lucide-react';

export interface EditableChipGroupSingleProps {
  multiple?: false;
  options: ReadonlyArray<string>;
  value: string;
  onChange: (nextValue: string) => void;
  onCreateOption?: (newLabel: string) => void;
  allowDeselect?: boolean;
  activeColor?: MantineColor;
  addButtonLabel?: string;
  inputPlaceholder?: string;
  disabled?: boolean;
  'data-testid'?: string;
  chipTestIdPrefix?: string;
}

export interface EditableChipGroupMultiProps {
  multiple: true;
  options: ReadonlyArray<string>;
  value: ReadonlyArray<string>;
  onChange: (nextValues: string[]) => void;
  onCreateOption?: (newLabel: string) => void;
  activeColor?: MantineColor;
  addButtonLabel?: string;
  inputPlaceholder?: string;
  disabled?: boolean;
  'data-testid'?: string;
  chipTestIdPrefix?: string;
}

export type EditableChipGroupProps =
  | EditableChipGroupSingleProps
  | EditableChipGroupMultiProps;

export function EditableChipGroup(props: EditableChipGroupProps) {
  const {
    options,
    onCreateOption,
    activeColor = 'blue',
    addButtonLabel = 'Свой',
    inputPlaceholder = 'Новый вариант…',
    disabled = false,
    'data-testid': dataTestId,
    chipTestIdPrefix,
  } = props;

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  const mergedOptions = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const pushUnique = (raw: string) => {
      const clean = String(raw ?? '').trim();
      if (!clean || seen.has(clean.toLowerCase())) return;
      seen.add(clean.toLowerCase());
      out.push(clean);
    };
    for (const opt of options) pushUnique(opt);
    if (props.multiple) {
      for (const selected of props.value) pushUnique(selected);
    } else if (props.value) {
      pushUnique(props.value);
    }
    return out;
  }, [options, props.multiple, props.value]);

  const isChipSelected = (label: string): boolean => {
    const low = label.toLowerCase();
    if (props.multiple) {
      return props.value.some((v) => v.trim().toLowerCase() === low);
    }
    return props.value.trim().toLowerCase() === low;
  };

  const handleToggleChip = (label: string) => {
    if (disabled) return;
    if (props.multiple) {
      const low = label.toLowerCase();
      const exists = props.value.some((v) => v.trim().toLowerCase() === low);
      const next = exists
        ? props.value.filter((v) => v.trim().toLowerCase() !== low)
        : [...props.value, label];
      props.onChange(next);
    } else {
      const already = props.value.trim().toLowerCase() === label.toLowerCase();
      if (already && props.allowDeselect) {
        props.onChange('');
      } else {
        props.onChange(label);
      }
    }
  };

  const handleCommitNewChip = () => {
    const clean = draft.trim();
    if (!clean) {
      setAdding(false);
      return;
    }
    onCreateOption?.(clean);
    if (props.multiple) {
      const exists = props.value.some((v) => v.trim().toLowerCase() === clean.toLowerCase());
      if (!exists) {
        props.onChange([...props.value, clean]);
      }
    } else {
      props.onChange(clean);
    }
    setDraft('');
    setAdding(false);
  };

  const cleanButtonLabel = addButtonLabel.replace(/^\+\s*/, '').trim() || 'Свой';

  return (
    <Group gap={6} wrap="wrap" align="center" data-testid={dataTestId}>
      {mergedOptions.map((opt) => {
        const active = isChipSelected(opt);
        return (
          <Button
            key={opt}
            type="button"
            size="compact-xs"
            radius="xl"
            disabled={disabled}
            color={active ? activeColor : 'gray'}
            variant={active ? 'filled' : 'default'}
            aria-pressed={active}
            data-testid={chipTestIdPrefix ? `${chipTestIdPrefix}-${opt}` : undefined}
            onClick={() => handleToggleChip(opt)}
          >
            {opt}
          </Button>
        );
      })}

      {!disabled &&
        (adding ? (
          <Group gap={4} wrap="nowrap" align="center">
            <TextInput
              size="xs"
              w={155}
              autoFocus
              placeholder={inputPlaceholder}
              value={draft}
              data-testid={dataTestId ? `${dataTestId}-input` : 'editable-chip-add-input'}
              onChange={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleCommitNewChip();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setDraft('');
                  setAdding(false);
                }
              }}
            />
            <ActionIcon
              type="button"
              size="sm"
              color="teal"
              variant="filled"
              aria-label="Сохранить новый чипс"
              data-testid={dataTestId ? `${dataTestId}-confirm` : 'editable-chip-add-confirm'}
              onClick={handleCommitNewChip}
            >
              <Check size={13} />
            </ActionIcon>
            <ActionIcon
              type="button"
              size="sm"
              color="gray"
              variant="subtle"
              aria-label="Отменить добавление чипса"
              onClick={() => {
                setDraft('');
                setAdding(false);
              }}
            >
              <X size={13} />
            </ActionIcon>
          </Group>
        ) : (
          <Button
            type="button"
            size="compact-xs"
            radius="xl"
            variant="light"
            color="blue"
            leftSection={<Plus size={12} />}
            data-testid={dataTestId ? `${dataTestId}-add-btn` : 'editable-chip-add-btn'}
            onClick={() => setAdding(true)}
          >
            {cleanButtonLabel}
          </Button>
        ))}
    </Group>
  );
}
