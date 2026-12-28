import { usePermissions } from '../../auth/permissions';
import { useEffect, useMemo } from 'react';
import { SafeModal, SafeSelect } from '../../core/ui';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  NumberInput,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useResponsive } from '../../hooks/useResponsive';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { AlertTriangle, ShieldAlert, UserPlus } from 'lucide-react';
import { useCreateClient, useUpdateClient } from '../../api/clients';
import {
  type ClientRecord,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import { extractPhone10, formatPhoneDisplay } from '../../utils/format';
import {
  CLIENT_SOURCE_OPTIONS,
  ClientFormSchema,
  type ClientFormValues,
} from '../../validators/client.schema';

const QUICK_TAG_PRESETS = ['Постоянный', 'VIP', 'Скидка', 'Оптовик', 'Корпоративный'] as const;

const DEFAULT_FORM_VALUES: ClientFormValues = {
  name: '',
  phone: '',
  phone2: '',
  email: '',
  birthday: '',
  discount: 0,
  source: 'Магазин',
  tagsText: '',
  note: '',
  blacklisted: false,
  blackReason: '',
};

interface ClientFormModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  currentStore: StorePoint | null;
  editingClient: ClientRecord | null;
  existingClients: ClientRecord[];
  onSaved?: (client: ClientRecord) => void;
  onSelectDuplicate?: (client: ClientRecord) => void;
}

export function ClientFormModal({
  opened,
  onClose,
  staff,
  currentStore,
  editingClient,
  existingClients,
  onSaved,
  onSelectDuplicate,
}: ClientFormModalProps) {
  const { isMobile } = useResponsive();
  const { canEditClientDiscount: allowDiscountEdit } = usePermissions(staff);

  const createMutation = useCreateClient(staff, currentStore);
  const updateMutation = useUpdateClient(staff);
  const isPending = createMutation.isPending || updateMutation.isPending;

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<ClientFormValues>({
    resolver: zodResolver(ClientFormSchema),
    defaultValues: DEFAULT_FORM_VALUES,
  });

  useEffect(() => {
    if (!opened) return;
    if (editingClient) {
      reset({
        name: editingClient.name === 'Без имени' ? '' : editingClient.name,
        phone: editingClient.phone ? formatPhoneDisplay(editingClient.phone) : '',
        phone2: editingClient.phone2 ? formatPhoneDisplay(editingClient.phone2) : '',
        email: editingClient.email || '',
        birthday: editingClient.birthday || '',
        discount: editingClient.discount ?? 0,
        source: editingClient.source || 'Магазин',
        tagsText: editingClient.tags.join(', '),
        note: editingClient.note || '',
        blacklisted: editingClient.blacklisted,
        blackReason: editingClient.blackReason || '',
      });
    } else {
      reset(DEFAULT_FORM_VALUES);
    }
  }, [opened, editingClient, reset]);

  const watchedPhone = watch('phone');
  const watchedTagsText = watch('tagsText');
  const watchedBlacklisted = watch('blacklisted');

  const duplicateClient = useMemo(() => {
    const key = extractPhone10(watchedPhone);
    if (key.length !== 10) return null;
    return (
      existingClients.find(
        (c) => c.id !== editingClient?.id && extractPhone10(c.phone) === key,
      ) ?? null
    );
  }, [watchedPhone, existingClients, editingClient?.id]);

  const activeTags = useMemo(
    () =>
      watchedTagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    [watchedTagsText],
  );

  const toggleTagPreset = (tag: string) => {
    const exists = activeTags.some((t) => t.toLowerCase() === tag.toLowerCase());
    const next = exists
      ? activeTags.filter((t) => t.toLowerCase() !== tag.toLowerCase())
      : [...activeTags, tag];
    setValue('tagsText', next.join(', '), { shouldDirty: true });
  };

  const onValid = async (values: ClientFormValues) => {
    if (isPending) return;
    if (duplicateClient) {
      notifications.show({
        color: 'orange',
        title: 'Дубликат номера телефона',
        message: `Номер уже закреплён за клиентом «${duplicateClient.name}»`,
      });
      return;
    }

    const tags = values.tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const payload = {
        name: values.name,
        phone: values.phone,
        phone2: values.phone2,
        email: values.email,
        birthday: values.birthday || null,
        discount: values.discount,
        source: values.source || 'Магазин',
        tags,
        note: values.note,
        blacklisted: values.blacklisted,
        blackReason: values.blacklisted ? values.blackReason : '',
      };

      const saved = editingClient
        ? await updateMutation.mutateAsync({ id: editingClient.id, input: payload })
        : await createMutation.mutateAsync(payload);

      notifications.show({
        color: 'teal',
        title: editingClient ? 'Карточка обновлена' : 'Клиент добавлен',
        message: `${saved.name} · ${saved.phoneDisplay}`,
      });

      onSaved?.(saved);
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить клиента',
        message: err instanceof Error ? err.message : 'Проверьте заполненные поля',
      });
    }
  };

  const sourceSelectData = useMemo(() => {
    const current = (editingClient?.source ?? '').trim();
    const list: string[] = [...CLIENT_SOURCE_OPTIONS];
    if (current && !list.includes(current)) {
      list.unshift(current);
    }
    return list;
  }, [editingClient?.source]);

  return (
    <SafeModal
      opened={opened}
      onClose={() => {
        if (!isPending) onClose();
      }}
      fullScreen={isMobile}
      size="lg"
      zIndex={350}
      centered
      title={
        <Group gap="xs">
          <UserPlus size={18} color="#2563EB" />
          <Text fw={700} size="md">
            {editingClient ? 'Редактирование клиента' : 'Новый клиент'}
          </Text>
        </Group>
      }
    >
      <form onSubmit={handleSubmit(onValid)} noValidate className="crm-modal-form">
        <Stack gap="md" className="crm-modal-body">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label="Имя / ФИО"
              placeholder="Иванов Алексей Сергеевич"
              withAsterisk
              data-autofocus
              error={errors.name?.message}
              {...register('name')}
            />

            <Controller
              control={control}
              name="phone"
              render={({ field }) => (
                <MaskedTextInput
                  label="Телефон"
                  placeholder="+7 (999) 000-00-00"
                  maskPattern="+7 (000) 000-00-00"
                  normalizeLeadingEight
                  withAsterisk
                  value={field.value}
                  onChange={(masked) => field.onChange(masked)}
                  error={errors.phone?.message}
                />
              )}
            />
          </SimpleGrid>

          {duplicateClient && (
            <Alert
              color="orange"
              variant="light"
              icon={<AlertTriangle size={16} />}
              title="Клиент с таким телефоном уже есть в базе"
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text size="xs">
                  Карточка: <b>{duplicateClient.name}</b> ({duplicateClient.phoneDisplay})
                </Text>
                {onSelectDuplicate && (
                  <Button
                    size="compact-xs"
                    variant="light"
                    color="orange"
                    onClick={() => {
                      onClose();
                      onSelectDuplicate(duplicateClient);
                    }}
                  >
                    Открыть карточку
                  </Button>
                )}
              </Group>
            </Alert>
          )}

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <Controller
              control={control}
              name="discount"
              render={({ field }) => (
                <NumberInput
                  label="Персональная скидка, %"
                  placeholder="0"
                  min={0}
                  max={100}
                  decimalScale={1}
                  disabled={!allowDiscountEdit}
                  value={field.value}
                  onChange={(val) => field.onChange(typeof val === 'number' ? val : 0)}
                  error={errors.discount?.message}
                />
              )}
            />

            <Controller
              control={control}
              name="source"
              render={({ field }) => (
                <SafeSelect
                  label="Откуда узнал"
                  data={sourceSelectData}
                  value={field.value || 'Магазин'}
                  onChange={(val) => field.onChange(val || 'Магазин')}
                  error={errors.source?.message}
                />
              )}
            />

            <TextInput
              label="Дата рождения"
              type="date"
              error={errors.birthday?.message}
              {...register('birthday')}
            />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label="Email"
              type="email"
              placeholder="client@example.ru"
              error={errors.email?.message}
              {...register('email')}
            />

            <Controller
              control={control}
              name="phone2"
              render={({ field }) => (
                <MaskedTextInput
                  label="Доп. телефон"
                  placeholder="+7 (999) 000-00-00"
                  maskPattern="+7 (000) 000-00-00"
                  normalizeLeadingEight
                  value={field.value}
                  onChange={(masked) => field.onChange(masked)}
                  error={errors.phone2?.message}
                />
              )}
            />
          </SimpleGrid>

          <Stack gap={6}>
            <TextInput
              label="Метки (через запятую)"
              placeholder="Постоянный, VIP, оптовик"
              error={errors.tagsText?.message}
              {...register('tagsText')}
            />
            <Group gap={6}>
              {QUICK_TAG_PRESETS.map((tag) => {
                const selected = activeTags.some((t) => t.toLowerCase() === tag.toLowerCase());
                return (
                  <Badge
                    key={tag}
                    variant={selected ? 'filled' : 'light'}
                    color={selected ? 'blue' : 'gray'}
                    style={{ cursor: 'pointer', userSelect: 'none' }}
                    onClick={() => toggleTagPreset(tag)}
                  >
                    {selected ? '✓ ' : '+ '}
                    {tag}
                  </Badge>
                );
              })}
            </Group>
          </Stack>

          <Textarea
            label="Заметка / комментарий"
            placeholder="Например: постоянный клиент, предпочитает оригинальные аксессуары Apple, индивидуальные договорённости…"
            minRows={3}
            autosize
            maxRows={6}
            error={errors.note?.message}
            {...register('note')}
          />

          <Divider color="#E2E8F0" />

          <Stack gap="xs">
            <Controller
              control={control}
              name="blacklisted"
              render={({ field }) => (
                <Switch
                  color="red"
                  checked={field.value}
                  onChange={(e) => field.onChange(e.currentTarget.checked)}
                  label={
                    <Group gap={6}>
                      <ShieldAlert size={15} color={field.value ? '#DC2626' : '#64748B'} />
                      <Text size="sm" fw={500}>
                        Чёрный список (предупреждать кассира и мастера)
                      </Text>
                    </Group>
                  }
                />
              )}
            />

            {watchedBlacklisted && (
              <TextInput
                label="Причина внесения в чёрный список"
                placeholder="Например: конфликт при выдаче / невыкуп заказов"
                error={errors.blackReason?.message}
                {...register('blackReason')}
              />
            )}
          </Stack>

        </Stack>

        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end" grow={isMobile} gap="sm">
            <Button
              variant="default"
              className="crm-touch-btn"
              onClick={onClose}
              disabled={isPending}
            >
              Отмена
            </Button>
            <Button
              type="submit"
              color="blue"
              className="crm-touch-btn"
              loading={isPending}
              disabled={Boolean(duplicateClient)}
            >
              {editingClient ? 'Сохранить изменения' : 'Создать клиента'}
            </Button>
          </Group>
        </Box>
      </form>
    </SafeModal>
  );
}
