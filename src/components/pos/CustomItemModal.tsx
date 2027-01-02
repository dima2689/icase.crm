import { useEffect } from 'react';
import {
  Box,
  Button,
  Chip,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { useResponsive } from '../../hooks/useResponsive';
import { zodResolver } from '@hookform/resolvers/zod';
import type { input as FormInput } from 'zod';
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
  trackSerial: false,
};

interface CustomItemModalProps {
  opened: boolean;
  onClose: () => void;
  onAdd: (values: CustomItemFormValues) => void;
}

export function CustomItemModal({ opened, onClose, onAdd }: CustomItemModalProps) {
  const { isMobile } = useResponsive();
  const isTouchDevice =
    isMobile ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<FormInput<typeof CustomItemSchema>, unknown, CustomItemFormValues>({
    resolver: zodResolver(CustomItemSchema),
    defaultValues: DEFAULT_CUSTOM_ITEM,
    mode: 'onSubmit',
  });

  const watchedName = watch('name');
  const watchedKind = watch('customKind');
  const watchedTrackSerial = watch('trackSerial');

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
    const isSerialGoods = values.customKind === 'goods' && Boolean(values.trackSerial);
    onAdd({
      customKind: values.customKind,
      name: values.name.trim(),
      price: Number(values.price),
      qty: isSerialGoods ? 1 : Math.max(1, Math.round(Number(values.qty) || 1)),
      trackSerial: isSerialGoods,
    });
    handleClose();
  };

  return (
    <Modal
      closeOnClickOutside={false}
      opened={opened}
      onClose={handleClose}
      fullScreen={isMobile}
      trapFocus={!isTouchDevice}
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
      <form onSubmit={handleSubmit(handleValid)} noValidate>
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
                onChange={(val) => {
                  const nextKind = val as CustomItemKind;
                  field.onChange(nextKind);
                  if (nextKind === 'service') {
                    setValue('trackSerial', false);
                  }
                }}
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
                    setValue('trackSerial', false);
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
            {...(!isTouchDevice ? { 'data-autofocus': true } : {})}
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
                  max={watchedKind === 'goods' && watchedTrackSerial ? 1 : 999}
                  disabled={watchedKind === 'goods' && Boolean(watchedTrackSerial)}
                  inputMode="numeric"
                  value={watchedKind === 'goods' && watchedTrackSerial ? 1 : field.value}
                  onChange={(val) => field.onChange(val === '' ? 1 : Number(val))}
                  error={errors.qty?.message}
                />
              )}
            />
          </SimpleGrid>

          {watchedKind === 'goods' && (
            <Controller
              control={control}
              name="trackSerial"
              render={({ field }) => (
                <Switch
                  size="sm"
                  color="blue"
                  checked={Boolean(field.value)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    field.onChange(checked);
                    if (checked) {
                      setValue('qty', 1);
                    }
                  }}
                  label="Серийный товар (IMEI / S/N обязателен)"
                  description="После нажатия «Добавить в чек» откроется обязательное окно ввода серийного номера без возможности пропуска"
                />
              )}
            />
          )}

          <Text size="xs" c="dimmed">
            Позиция добавляется в чек без списания со склада (<code>product_id: null</code>, тип{' '}
            <code>{watchedKind}</code>).
          </Text>

          <Box className="crm-sticky-modal-footer">
            <Group justify="flex-end" grow={isMobile} gap="xs">
              <Button variant="default" onClick={handleClose} mih={42}>
                Отмена
              </Button>
              <Button type="submit" color="blue" mih={42}>
                Добавить в чек
              </Button>
            </Group>
          </Box>
        </Stack>
      </form>
    </Modal>
  );
}
