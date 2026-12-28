import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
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
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, ShieldAlert, UserPlus } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { useCreateClient, useUpdateClient } from '../../api/clients';
import {
  type ClientRecord,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { MaskedTextInput } from '../../components/MaskedTextInput';
import {
  appendCustomFieldsToText,
  extractCustomFieldsFromText,
  getVisibleDictionaryLabels,
  useModuleConfig,
  type CustomFieldValuesMap,
} from '../../core/config';
import {
  CreatableSelect,
  DynamicCustomFields,
  EditableChipGroup,
  SafeModal,
} from '../../core/ui';
import { useResponsive } from '../../hooks/useResponsive';
import { extractPhone10, formatPhoneDisplay } from '../../utils/format';
import {
  ClientFormSchema,
  type ClientFormValues,
} from '../../validators/client.schema';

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
  const { config: moduleConfig, addOption } = useModuleConfig();
  const clientsCfg = moduleConfig.clientsPreorders;

  const visibleLeadSources = useMemo(
    () => getVisibleDictionaryLabels(clientsCfg.dictionaries.leadSources),
    [clientsCfg.dictionaries.leadSources],
  );
  const visibleClientTags = useMemo(
    () => getVisibleDictionaryLabels(clientsCfg.dictionaries.clientTags),
    [clientsCfg.dictionaries.clientTags],
  );

  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldValuesMap>({});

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
      const extracted = extractCustomFieldsFromText(
        editingClient.note,
        clientsCfg.customFields,
      );
      reset({
        name: editingClient.name === 'Без имени' ? '' : editingClient.name,
        phone: editingClient.phone ? formatPhoneDisplay(editingClient.phone) : '',
        phone2: editingClient.phone2 ? formatPhoneDisplay(editingClient.phone2) : '',
        email: editingClient.email || '',
        birthday: editingClient.birthday || '',
        discount: editingClient.discount ?? 0,
        source: editingClient.source || 'Магазин',
        tagsText: editingClient.tags.join(', '),
        note: extracted.cleanText,
        blacklisted: editingClient.blacklisted,
        blackReason: editingClient.blackReason || '',
      });
      setCustomFieldValues(extracted.values);
    } else {
      reset(DEFAULT_FORM_VALUES);
      setCustomFieldValues({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

    const finalNote = clientsCfg.toggles.showCustomFields
      ? appendCustomFieldsToText(values.note, clientsCfg.customFields, customFieldValues)
      : values.note;

    try {
      const payload = {
        name: values.name,
        phone: values.phone,
        phone2: values.phone2,
        email: clientsCfg.toggles.showClientBirthdayEmail ? values.email : editingClient?.email ?? '',
        birthday: clientsCfg.toggles.showClientBirthdayEmail
          ? values.birthday || null
          : editingClient?.birthday || null,
        discount: values.discount,
        source: values.source || 'Магазин',
        tags,
        note: finalNote,
        blacklisted: clientsCfg.toggles.showBlacklistSection
          ? values.blacklisted
          : editingClient?.blacklisted ?? false,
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
    const list: string[] = [...visibleLeadSources];
    if (current && !list.some((x) => x.toLowerCase() === current.toLowerCase())) {
      list.unshift(current);
    }
    return list;
  }, [editingClient?.source, visibleLeadSources]);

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

          <SimpleGrid
            cols={{
              base: 1,
              sm: clientsCfg.toggles.showClientBirthdayEmail ? 3 : 2,
            }}
            spacing="sm"
          >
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
                <CreatableSelect
                  label="Откуда узнал"
                  data={sourceSelectData}
                  value={field.value || 'Магазин'}
                  onChange={(val) => field.onChange(val || 'Магазин')}
                  onCreateOption={(newSrc) => addOption('clientsPreorders', 'leadSources', newSrc)}
                  error={errors.source?.message}
                  data-testid="client-source-select"
                />
              )}
            />

            {clientsCfg.toggles.showClientBirthdayEmail && (
              <TextInput
                label="Дата рождения"
                type="date"
                error={errors.birthday?.message}
                {...register('birthday')}
              />
            )}
          </SimpleGrid>

          <SimpleGrid
            cols={{
              base: 1,
              sm: clientsCfg.toggles.showClientBirthdayEmail ? 2 : 1,
            }}
            spacing="sm"
          >
            {clientsCfg.toggles.showClientBirthdayEmail && (
              <TextInput
                label="Email"
                type="email"
                placeholder="client@example.ru"
                error={errors.email?.message}
                {...register('email')}
              />
            )}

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

          {clientsCfg.toggles.showClientTags && (
            <Stack gap={6}>
              <TextInput
                label="Метки (через запятую)"
                placeholder="Постоянный, VIP, оптовик"
                error={errors.tagsText?.message}
                {...register('tagsText')}
              />
              <EditableChipGroup
                multiple
                options={visibleClientTags}
                value={activeTags}
                activeColor="blue"
                addButtonLabel="+ Своя"
                inputPlaceholder="Новая метка…"
                onChange={(nextTags) =>
                  setValue('tagsText', nextTags.join(', '), { shouldDirty: true })
                }
                onCreateOption={(newTag) =>
                  addOption('clientsPreorders', 'clientTags', newTag)
                }
                data-testid="client-tags-chips"
              />
            </Stack>
          )}

          <Textarea
            label="Заметка / комментарий"
            placeholder="Например: постоянный клиент, предпочитает оригинальные аксессуары Apple, индивидуальные договорённости…"
            minRows={3}
            autosize
            maxRows={6}
            error={errors.note?.message}
            {...register('note')}
          />

          {clientsCfg.toggles.showCustomFields && (
            <DynamicCustomFields
              fields={clientsCfg.customFields}
              values={customFieldValues}
              onChange={setCustomFieldValues}
            />
          )}

          {clientsCfg.toggles.showBlacklistSection && (
            <>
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
            </>
          )}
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
