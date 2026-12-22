import { useMemo } from 'react';
import { Badge, Box, Button, Combobox, Group, ScrollArea, Text, TextInput, useCombobox } from '@mantine/core';
import { Plus, Sparkles } from 'lucide-react';
import type { StockListResponse } from '../../api/types';

type CatalogProduct = StockListResponse['products'][number];

export interface ModelTacBadgeHint {
  tac: string;
  brand: string;
  suggestedModelName: string;
  matchedCatalog: boolean;
}

interface ModelComboboxProps {
  label?: string;
  placeholder?: string;
  value: string;
  products: CatalogProduct[];
  error?: string;
  style?: React.CSSProperties;
  tacHint?: ModelTacBadgeHint | null;
  onChange: (value: string) => void;
  onSelectProduct: (product: CatalogProduct) => void;
  onCreateNew: (query: string) => void;
}

export function ModelCombobox({
  label = 'Модель',
  placeholder = 'Поиск модели или товара…',
  value,
  products,
  error,
  style,
  tacHint,
  onChange,
  onSelectProduct,
  onCreateNew,
}: ModelComboboxProps) {
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  const normalizedQuery = value.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    if (!normalizedQuery) return products.slice(0, 40);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(normalizedQuery) ||
          (p.barcode && p.barcode.toLowerCase().includes(normalizedQuery)),
      )
      .slice(0, 40);
  }, [products, normalizedQuery]);

  const hasExactMatch = useMemo(() => {
    if (!normalizedQuery) return true;
    return products.some((p) => p.name.trim().toLowerCase() === normalizedQuery);
  }, [products, normalizedQuery]);

  const suggestedCreateName =
    tacHint && !tacHint.matchedCatalog && tacHint.suggestedModelName.trim()
      ? tacHint.suggestedModelName.trim()
      : '';

  return (
    <Box style={style}>
      <Group justify="space-between" align="center" mb={3} gap={6} wrap="wrap">
        <Text size="xs" fw={500}>
          {label}
        </Text>
        {tacHint?.matchedCatalog && (
          <Badge
            size="xs"
            color="teal"
            variant="light"
            leftSection={<Sparkles size={10} />}
          >
            Определено по TAC
          </Badge>
        )}
      </Group>

      <Combobox
        store={combobox}
        withinPortal
        onOptionSubmit={(val) => {
          if (val === '__create_tac_suggested__' && suggestedCreateName) {
            onCreateNew(suggestedCreateName);
            combobox.closeDropdown();
            return;
          }
          if (val === '__create_new__') {
            onCreateNew(value.trim());
            combobox.closeDropdown();
            return;
          }
          const selected = products.find((p) => p.id === val);
          if (selected) {
            onSelectProduct(selected);
          }
          combobox.closeDropdown();
        }}
      >
        <Combobox.Target>
          <TextInput
            size="xs"
            aria-label={label}
            placeholder={placeholder}
            value={value}
            onChange={(e) => {
              onChange(e.currentTarget.value);
              combobox.openDropdown();
              combobox.updateSelectedOptionIndex();
            }}
            onClick={() => combobox.openDropdown()}
            onFocus={() => combobox.openDropdown()}
            onBlur={() => combobox.closeDropdown()}
            rightSection={<Combobox.Chevron />}
            rightSectionPointerEvents="none"
            error={error}
          />
        </Combobox.Target>

        <Combobox.Dropdown style={{ zIndex: 350 }}>
          <Combobox.Options>
            <ScrollArea.Autosize mah={220} type="scroll">
              {suggestedCreateName && (
                <Combobox.Option
                  value="__create_tac_suggested__"
                  style={{
                    backgroundColor: '#F0FDF4',
                    borderBottom: '1px solid #BBF7D0',
                    color: '#0D9488',
                    fontWeight: 700,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Plus size={14} />
                    <span>+ Создать «{suggestedCreateName}» (TAC {tacHint?.tac})</span>
                  </span>
                </Combobox.Option>
              )}

              {filteredProducts.length === 0 && !normalizedQuery && !suggestedCreateName && (
                <Combobox.Empty>Нет моделей в каталоге</Combobox.Empty>
              )}
              {filteredProducts.map((prod) => (
                <Combobox.Option value={prod.id} key={prod.id}>
                  <Text size="xs" fw={500} lineClamp={1}>
                    {prod.name}
                  </Text>
                  {prod.barcode && (
                    <Text size="10px" c="dimmed" className="mono-imei">
                      EAN: {prod.barcode}
                    </Text>
                  )}
                </Combobox.Option>
              ))}

              {normalizedQuery.length > 0 && !hasExactMatch && (
                <Combobox.Option
                  value="__create_new__"
                  style={{
                    borderTop: filteredProducts.length > 0 ? '1px solid #E2E8F0' : undefined,
                    color: '#2563EB',
                    fontWeight: 600,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Plus size={14} />
                    <span>Создать новую модель «{value.trim()}»</span>
                  </span>
                </Combobox.Option>
              )}
            </ScrollArea.Autosize>
          </Combobox.Options>
        </Combobox.Dropdown>
      </Combobox>

      {suggestedCreateName && (
        <Button
          type="button"
          size="compact-xs"
          variant="light"
          color="teal"
          mt={4}
          leftSection={<Plus size={12} />}
          onClick={() => onCreateNew(suggestedCreateName)}
        >
          + Создать «{suggestedCreateName}»
        </Button>
      )}
    </Box>
  );
}
