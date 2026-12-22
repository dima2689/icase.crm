import { useEffect } from 'react';
import {
  Button,
  Chip,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { PackagePlus, Wrench } from 'lucide-react';
import {
  CustomItemSchema,
  type CustomItemFormValues,
  type CustomItemKind,
} from '../../validators/sale.schema';

const SERVICE_PRESETS = [
  'Поклейка стекла',
  'Перенос данных',
  'Настройка устройства',
  'Чистка',
  'Доставка',
] as const;

const DEFAULT_CUSTOM_ITEM: CustomItemFormValues = {
  customKind: 'service',
  name: '',
  price: 0,
  qty: 1,
};

interface CustomItemModalProps {
  opened: boolean;
  onClose: () => void;
  onAdd: (values: CustomItemFormValues) => void;
}

export function CustomItemModal({ opened, onClose, onAdd }: CustomItemModalProps) {
  const isMobile = useMediaQuery('(max-width: 48em)');

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<CustomItemFormValues>({
    resolver: zodResolver(CustomItemSchema),
    defaultValues: DEFAULT_CUSTOM_ITEM,
    mode: 'onSubmit',
  });

  const watchedName = watch('name');
  const watchedKind = watch('customKind');

  useEffect(() => {
    if (opened) {
      reset(DEFAULT_CUSTOM_ITEM);
    }
  }, [opened, reset]);

  const handleClose = () => {
    reset(DEFAULT_CUSTOM_ITEM);
    onClose();
  };

  const handleValid = (values: CustomItemFormValues) => {
    onAdd({
      customKind: values.customKind,
      name: values.name.trim(),
      price: Number(values.price),
      qty: Math.max(1, Math.round(Number(values.qty) || 1)),
    });
    handleClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      fullScreen={Boolean(isMobile)}
      centered
      size="md"
      title={
        <Group gap="xs" wrap="nowrap">
          {watchedKind === 'goods' ? (
            <PackagePlus size={18} color="#2563EB" />
          ) : (
            <Wrench size={18} color="#7C3AED" />
          )}
          <Text fw={700} size="md">
            Произвольная позиция
          </Text>
        </Group>
      }
    >
      <form onSubmit={handleSubmit(handleValid)}>
        <Stack gap="md">
          <Controller
            control={control}
            name="customKind"
            render={({ field }) => (
              <SegmentedControl
                fullWidth
                size="sm"
                radius="md"
                color={field.value === 'goods' ? 'blue' : 'grape'}
                value={field.value}
                onChange={(val) => field.onChange(val as CustomItemKind)}
                data={[
                  { label: 'Услуга', value: 'service' },
                  { label: 'Товар', value: 'goods' },
                ]}
              />
            )}
          />

          <Stack gap={6}>
            <Text size="xs" fw={600} c="dimmed">
              Быстрый выбор
            </Text>
            <Group gap={6} wrap="wrap">
              {SERVICE_PRESETS.map((preset) => (
                <Chip
                  key={preset}
                  size="xs"
                  variant="light"
                  color="grape"
                  checked={watchedName.trim().toLowerCase() === preset.toLowerCase()}
                  onChange={() => {
                    setValue('name', preset, { shouldValidate: true });
                    setValue('customKind', 'service');
                  }}
                >
                  {preset}
                </Chip>
              ))}
            </Group>
          </Stack>

          <TextInput
            label="Название"
            placeholder={
              watchedKind === 'goods'
                ? 'Например: Чехол силиконовый (универсальный)'
                : 'Например: Поклейка защитного стекла'
            }
            withAsterisk
            data-autofocus
            {...register('name')}
            error={errors.name?.message}
          />

          <SimpleGrid cols={2} spacing="sm">
            <Controller
              control={control}
              name="price"
              render={({ field }) => (
                <NumberInput
                  label="Цена (₽)"
                  placeholder="0"
                  withAsterisk
                  thousandSeparator=" "
                  allowNegative={false}
                  min={0}
                  decimalScale={2}
                  hideControls
                  inputMode="decimal"
                  value={field.value === 0 ? '' : field.value}
                  onChange={(val) => field.onChange(val === '' ? 0 : Number(val))}
                  error={errors.price?.message}
                />
              )}
            />

            <Controller
              control={control}
              name="qty"
              render={({ field }) => (
                <NumberInput
                  label="Количество"
                  withAsterisk
                  allowNegative={false}
                  allowDecimal={false}
                  min={1}
                  max={999}
                  inputMode="numeric"
                  value={field.value}
                  onChange={(val) => field.onChange(val === '' ? 1 : Number(val))}
                  error={errors.qty?.message}
                />
              )}
            />
          </SimpleGrid>

          <Text size="xs" c="dimmed">
            Позиция добавляется в чек без списания со склада (<code>product_id: null</code>, тип{' '}
            <code>{watchedKind}</code>).
          </Text>

          <Group justify="flex-end" mt="xs" grow={Boolean(isMobile)}>
            <Button variant="default" onClick={handleClose} mih={42}>
              Отмена
            </Button>
            <Button type="submit" color="blue" mih={42}>
              Добавить в чек
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
