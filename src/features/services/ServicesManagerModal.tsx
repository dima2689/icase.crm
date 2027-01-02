import { useEffect } from 'react';
import {
  Box,
  Button,
  Group,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { Pin, Save, Trash2, Wrench } from 'lucide-react';
import type { StaffProfile } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { recordStaffAudit } from '../../core/telemetry';
import { useResponsive } from '../../hooks/useResponsive';
import {
  deleteServiceItem,
  inferDefaultServiceScope,
  SERVICE_CATEGORIES,
  SERVICE_SCOPE_LABELS,
  SERVICE_SCOPES,
  upsertServiceItem,
  type ServiceCategory,
  type ServiceItem,
  type ServiceScope,
} from '../../services/servicesCatalog';

export const ServiceFormSchema = z.object({
  name: z.string().trim().min(2, 'Введите название услуги (минимум 2 символа)'),
  category: z.enum(SERVICE_CATEGORIES),
  scope: z.enum(SERVICE_SCOPES).optional(),
  price: z
    .number({ invalid_type_error: 'Укажите цену услуги' })
    .min(0, 'Цена не может быть отрицательной (0 ₽ — подарок)'),
  costPrice: z.number().min(0, 'Себестоимость не может быть отрицательной').nullable().optional(),
  isPinned: z.boolean(),
  isActive: z.boolean(),
  description: z.string().optional(),
});

export type ServiceFormValues = z.infer<typeof ServiceFormSchema>;

export interface ServicesManagerModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  editingService?: ServiceItem | null;
  defaultPinned?: boolean;
  onSaved?: (saved: ServiceItem) => void;
  onDeleted?: (deletedId: string) => void;
}

export function ServicesManagerModal({
  opened,
  onClose,
  staff,
  editingService = null,
  defaultPinned = false,
  onSaved,
  onDeleted,
}: ServicesManagerModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const canManage = perms.canViewCostPrice || perms.canManageSettings;

  const {
    control,
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ServiceFormValues>({
    resolver: zodResolver(ServiceFormSchema),
    defaultValues: {
      name: '',
      category: 'Плёнки и стёкла',
      scope: 'pos',
      price: 1000,
      costPrice: null,
      isPinned: defaultPinned,
      isActive: true,
      description: '',
    },
  });

  useEffect(() => {
    if (!opened) return;
    if (editingService) {
      reset({
        name: editingService.name,
        category: editingService.category,
        scope: editingService.scope,
        price: editingService.price,
        costPrice: editingService.costPrice ?? null,
        isPinned: Boolean(editingService.isPinned),
        isActive: editingService.isActive,
        description: editingService.description || '',
      });
    } else {
      reset({
        name: '',
        category: 'Плёнки и стёкла',
        scope: 'pos',
        price: 1000,
        costPrice: null,
        isPinned: defaultPinned,
        isActive: true,
        description: '',
      });
    }
  }, [opened, editingService, defaultPinned, reset]);

  if (!canManage) {
    return null;
  }

  const onSubmit = (values: ServiceFormValues) => {
    const { item } = upsertServiceItem({
      id: editingService?.id,
      name: values.name,
      category: values.category as ServiceCategory,
      scope: (values.scope as ServiceScope | undefined) ?? inferDefaultServiceScope(values.category as ServiceCategory, values.name),
      price: values.price,
      costPrice: values.costPrice ?? undefined,
      isPinned: values.isPinned,
      isActive: values.isActive,
      description: values.description,
    });

    recordStaffAudit({
      actorName: staff.fullName || staff.email,
      actorRole: perms.roleLabel,
      category: 'service_catalog',
      summary: `${editingService ? 'Изменена' : 'Добавлена'} услуга «${item.name}» (${SERVICE_SCOPE_LABELS[item.scope]}, ${item.price} ₽)`,
    });
    notifications.show({
      color: 'teal',
      title: editingService ? 'Услуга обновлена' : 'Услуга добавлена в справочник',
      message: `«${item.name}» · ${item.price === 0 ? '0 ₽ (подарок)' : `${item.price} ₽`}`,
    });
    onSaved?.(item);
    onClose();
  };

  const handleDelete = () => {
    if (!editingService) return;
    deleteServiceItem(editingService.id);
    recordStaffAudit({
      actorName: staff.fullName || staff.email,
      actorRole: perms.roleLabel,
      category: 'service_catalog',
      summary: `Удалена услуга «${editingService.name}»`,
    });
    notifications.show({
      color: 'gray',
      title: 'Услуга удалена',
      message: `«${editingService.name}» удалена из справочника`,
    });
    onDeleted?.(editingService.id);
    onClose();
  };

  return (
    <Modal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="md"
      radius="md"
      title={
        <Group gap="xs" align="center">
          <Wrench size={18} color="#2563EB" />
          <Text fw={700} size="md">
            {editingService ? 'Редактировать услугу' : 'Новая услуга'}
          </Text>
        </Group>
      }
      styles={{ body: { paddingBottom: 0 } }}
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="crm-modal-form">
        <Stack gap="md" pb="sm">
          <TextInput
            label="Название услуги"
            required
            size={isMobile ? 'md' : 'sm'}
            placeholder="Например: Поклейка защитного стекла Remax"
            data-autofocus
            {...register('name')}
            error={errors.name?.message}
          />

          <Controller
            control={control}
            name="category"
            render={({ field }) => (
              <Select
                label="Категория"
                size={isMobile ? 'md' : 'sm'}
                allowDeselect={false}
                data={SERVICE_CATEGORIES.map((c) => ({ value: String(c), label: String(c) }))}
                value={String(field.value)}
                onChange={(val) => {
                  const nextCat = (val as ServiceCategory) || 'Прочее';
                  field.onChange(nextCat);
                  if (!editingService) {
                    setValue('scope', inferDefaultServiceScope(nextCat));
                  }
                }}
              />
            )}
          />

          <Controller
            control={control}
            name="scope"
            render={({ field }) => (
              <Box>
                <Text size="xs" fw={600} mb={6}>
                  Где показывать услугу
                </Text>
                <SegmentedControl
                  fullWidth
                  size={isMobile ? 'md' : 'xs'}
                  value={field.value ?? 'pos'}
                  onChange={(val) => field.onChange(val as ServiceScope)}
                  data={SERVICE_SCOPES.map((sc) => ({
                    value: sc,
                    label: SERVICE_SCOPE_LABELS[sc],
                  }))}
                />
              </Box>
            )}
          />

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Controller
              control={control}
              name="price"
              render={({ field }) => (
                <NumberInput
                  label="Розничная цена (₽)"
                  description="0 ₽ — бесплатная услуга / подарок"
                  required
                  size={isMobile ? 'md' : 'sm'}
                  thousandSeparator=" "
                  suffix=" ₽"
                  classNames={{ input: 'tabular-nums' }}
                  value={field.value}
                  onChange={(val) => field.onChange(val === '' ? 0 : Number(val))}
                  error={errors.price?.message}
                />
              )}
            />

            <Controller
              control={control}
              name="costPrice"
              render={({ field }) => (
                <NumberInput
                  label="Себестоимость (₽, опц.)"
                  description="Расходники / премия мастера"
                  size={isMobile ? 'md' : 'sm'}
                  thousandSeparator=" "
                  suffix=" ₽"
                  classNames={{ input: 'tabular-nums' }}
                  value={field.value ?? ''}
                  onChange={(val) => field.onChange(val === '' ? null : Number(val))}
                  error={errors.costPrice?.message}
                />
              )}
            />
          </SimpleGrid>

          <Textarea
            label="Описание / подсказка (опционально)"
            size={isMobile ? 'md' : 'sm'}
            minRows={2}
            autosize
            placeholder="Краткое пояснение для кассира или мастера..."
            {...register('description')}
          />

          <Paper
            p="sm"
            radius="md"
            withBorder
            style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
          >
            <Stack gap="sm">
              <Controller
                control={control}
                name="isPinned"
                render={({ field }) => (
                  <Switch
                    checked={field.value}
                    onChange={(e) => field.onChange(e.currentTarget.checked)}
                    color="blue"
                    label={
                      <Group gap={6}>
                        <Pin size={14} color="#2563EB" />
                        <Text size="sm" fw={600}>
                          Закрепить в быстром доступе POS
                        </Text>
                      </Group>
                    }
                    description="Показывать кнопкой-чипсом над корзиной кассы для добавления в 1 клик"
                  />
                )}
              />

              <Controller
                control={control}
                name="isActive"
                render={({ field }) => (
                  <Switch
                    checked={field.value}
                    onChange={(e) => field.onChange(e.currentTarget.checked)}
                    color="teal"
                    label={
                      <Text size="sm" fw={600}>
                        Активна (доступна в кассе и ремонтах)
                      </Text>
                    }
                  />
                )}
              />
            </Stack>
          </Paper>
        </Stack>

        <Box className="crm-modal-sticky-footer">
          <Group justify="space-between" wrap="wrap" gap="xs">
            {editingService ? (
              <Button
                type="button"
                variant="light"
                color="red"
                size={isMobile ? 'md' : 'sm'}
                leftSection={<Trash2 size={15} />}
                onClick={handleDelete}
              >
                Удалить
              </Button>
            ) : (
              <Box />
            )}

            <Group gap="xs">
              <Button
                type="button"
                variant="default"
                size={isMobile ? 'md' : 'sm'}
                onClick={onClose}
              >
                Отмена
              </Button>
              <Button
                type="submit"
                color="blue"
                size={isMobile ? 'md' : 'sm'}
                leftSection={<Save size={15} />}
                loading={isSubmitting}
              >
                {editingService ? 'Сохранить' : 'Добавить услугу'}
              </Button>
            </Group>
          </Group>
        </Box>
      </form>
    </Modal>
  );
}
