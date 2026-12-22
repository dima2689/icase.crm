import { useMemo } from 'react';
import { Combobox, ScrollArea, Text, TextInput, useCombobox } from '@mantine/core';
import { Plus } from 'lucide-react';
import type { StockListResponse } from '../../api/types';

type CatalogProduct = StockListResponse['products'][number];

interface ModelComboboxProps {
  label?: string;
  placeholder?: string;
  value: string;
  products: CatalogProduct[];
  error?: string;
  style?: React.CSSProperties;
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

  return (
    <Combobox
      store={combobox}
      withinPortal
      onOptionSubmit={(val) => {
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
          label={label}
          placeholder={placeholder}
          style={style}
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
            {filteredProducts.length === 0 && !normalizedQuery && (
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
  );
}
