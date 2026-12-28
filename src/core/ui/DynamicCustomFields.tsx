import { Box, Checkbox, Paper, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import type {
  CustomFieldDefinition,
  CustomFieldValuesMap,
} from '../config/moduleConfig';
import { CreatableSelect } from './CreatableSelect';
import { SafeNumberInput } from './SafeNumberInput';

export interface DynamicCustomFieldsProps {
  fields: ReadonlyArray<CustomFieldDefinition>;
  values: CustomFieldValuesMap;
  onChange: (nextValues: CustomFieldValuesMap) => void;
  title?: string;
  size?: 'xs' | 'sm';
  'data-testid'?: string;
}

export function DynamicCustomFields({
  fields,
  values,
  onChange,
  title = 'Дополнительные поля',
  size = 'xs',
  'data-testid': dataTestId = 'dynamic-custom-fields',
}: DynamicCustomFieldsProps) {
  const visibleFields = fields.filter((f) => !f.hidden);
  if (visibleFields.length === 0) return null;

  const setFieldValue = (fieldId: string, nextVal: string | number | boolean) => {
    onChange({
      ...values,
      [fieldId]: nextVal,
    });
  };

  return (
    <Paper
      p="xs"
      radius="md"
      withBorder
      data-testid={dataTestId}
      style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
    >
      <Stack gap={6}>
        {title && (
          <Text size="11px" fw={700} c="dimmed" tt="uppercase">
            {title}
          </Text>
        )}
        <SimpleGrid cols={{ base: 1, sm: visibleFields.length > 1 ? 2 : 1 }} spacing="xs">
          {visibleFields.map((field) => {
            const rawVal = values[field.id];
            if (field.type === 'boolean') {
              return (
                <Box key={field.id} pt={4}>
                  <Checkbox
                    size={size}
                    label={field.label}
                    checked={Boolean(rawVal)}
                    data-testid={`custom-field-${field.id}`}
                    onChange={(e) => setFieldValue(field.id, e.currentTarget.checked)}
                  />
                </Box>
              );
            }

            if (field.type === 'number') {
              return (
                <SafeNumberInput
                  key={field.id}
                  size={size}
                  label={field.label}
                  withAsterisk={field.required}
                  placeholder="0"
                  hideControls
                  data-testid={`custom-field-${field.id}`}
                  value={typeof rawVal === 'number' ? rawVal : ''}
                  onChange={(num) => setFieldValue(field.id, num)}
                />
              );
            }

            if (field.type === 'select') {
              return (
                <CreatableSelect
                  key={field.id}
                  size={size}
                  label={field.label}
                  withAsterisk={field.required}
                  clearable
                  data={field.options ?? []}
                  data-testid={`custom-field-${field.id}`}
                  value={typeof rawVal === 'string' ? rawVal : ''}
                  onChange={(val) => setFieldValue(field.id, val ?? '')}
                />
              );
            }

            return (
              <TextInput
                key={field.id}
                size={size}
                label={field.label}
                withAsterisk={field.required}
                placeholder={`Введите «${field.label}»…`}
                data-testid={`custom-field-${field.id}`}
                value={typeof rawVal === 'string' ? rawVal : ''}
                onChange={(e) => setFieldValue(field.id, e.currentTarget.value)}
              />
            );
          })}
        </SimpleGrid>
      </Stack>
    </Paper>
  );
}
