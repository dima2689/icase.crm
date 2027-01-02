import { normalizeUserRole } from '../../auth/permissions';
import { useEffect, useMemo, useState } from 'react';
import { SafeModal, SafeSelect } from '../../core/ui';

const ALL_POINTS_SENTINEL = '__all_points__';
import {
  ActionIcon,
  Alert,
  Avatar,
  Badge,
  Box,
  Button,
  Checkbox,
  Collapse,
  CopyButton,
  Divider,
  Group,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  MantineReactTable,
  useMantineReactTable,
  type MRT_ColumnDef,
  type MRT_Localization,
} from 'mantine-react-table';
import { Controller, useForm } from 'react-hook-form';
import {
  AlertCircle,
  Check,
  Copy,
  Edit3,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import {
  useCreateStaffMember,
  useSettingsStaff,
  useUpdateStaffMember,
} from '../../api/settings';
import {
  ROLE_LABELS,
  type SettingsStaffRecord,
  type StaffProfile,
  type StaffRole,
  type StorePoint,
} from '../../api/types';
import {
  PERMISSIONS,
  RequirePermission,
  resolveRolePermissionWithPolicy,
  resolveRoleSectionWithPolicy,
  usePermissions,
  useRolePolicyOverrides,
  type EditablePolicyRole,
  type PermissionKey,
} from '../../auth/permissions';
import { recordStaffAudit } from '../../core/telemetry';
import type { AppSectionKey } from '../../api/types';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import { formatDateTime, formatPhoneDisplay } from '../../utils/format';
import {
  generateTemporaryPassword,
  StaffCreateSchema,
  StaffEditSchema,
  type StaffCreateFormValues,
  type StaffEditFormValues,
} from '../../validators/settings.schema';

const MRT_RU_LOCALIZATION: Partial<MRT_Localization> = {
  noRecordsToDisplay: 'Сотрудники по выбранным фильтрам не найдены',
  rowsPerPage: 'Строк на странице',
  of: 'из',
  search: 'Поиск',
  showHideColumns: 'Колонки',
  toggleDensity: 'Плотность строк',
  sortByColumnAsc: 'Сортировать по возрастанию',
  sortByColumnDesc: 'Сортировать по убыванию',
  clearSort: 'Сбросить сортировку',
};

const ROLE_BADGE_COLORS: Record<StaffRole, string> = {
  owner: 'violet',
  manager: 'blue',
  storekeeper: 'cyan',
  seller: 'teal',
  master: 'orange',
};

const MATRIX_ROLES: StaffRole[] = ['owner', 'manager', 'storekeeper', 'seller', 'master'];
const MATRIX_KEYS: PermissionKey[] = [
  'canViewCostPrice',
  'canManageStock',
  'canEditStock',
  'canWriteOffStock',
  'canReceiveStock',
  'canTransferStock',
  'canRefundReceipt',
  'canPerformCashOut',
  'canManageShifts',
  'canManageClients',
  'canEditClientDiscount',
  'canInstallRepairParts',
  'canViewAnalytics',
  'canEditPrintTemplates',
  'canManageSettings',
  'canManageStaff',
];

const MATRIX_SECTIONS: Array<{
  key: AppSectionKey;
  label: string;
  defaultRoles: readonly StaffRole[];
  ownerOnly?: boolean;
}> = [
  { key: 'pos', label: 'Касса (POS)', defaultRoles: ['owner', 'manager', 'seller'] },
  { key: 'summary', label: 'Сводка дня', defaultRoles: ['owner', 'manager', 'seller', 'master', 'storekeeper'] },
  { key: 'stock', label: 'Склад и товары', defaultRoles: ['owner', 'manager', 'storekeeper', 'seller'] },
  { key: 'repairs', label: 'Ремонты и сервис', defaultRoles: ['owner', 'manager', 'seller', 'master'] },
  { key: 'preorders', label: 'Предзаказы', defaultRoles: ['owner', 'manager', 'seller'] },
  { key: 'shifts', label: 'Смены и касса', defaultRoles: ['owner', 'manager', 'seller'] },
  { key: 'clients', label: 'Клиенты', defaultRoles: ['owner', 'manager', 'seller', 'master'] },
  { key: 'printing', label: 'Печать ценников и актов', defaultRoles: ['owner', 'manager', 'seller', 'master', 'storekeeper'] },
  { key: 'help', label: 'Инструкции и регламенты', defaultRoles: ['owner', 'manager', 'seller', 'master', 'storekeeper'] },
  { key: 'price-monitor', label: 'Мониторинг цен', defaultRoles: ['owner', 'manager'] },
  { key: 'analytics', label: 'Аналитика руководителя', defaultRoles: ['owner', 'manager'] },
  { key: 'settings', label: 'Настройки CRM', defaultRoles: ['owner', 'manager'] },
  { key: 'telegram-bot', label: 'Telegram-бот (только Владелец)', defaultRoles: ['owner'], ownerOnly: true },
  { key: 'tradein-bot', label: 'Trade-in · бот (только Владелец)', defaultRoles: ['owner'], ownerOnly: true },
];

const GRANULAR_DENY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'cost', label: 'Скрыть себестоимость и закупочные цены' },
  { value: 'ret', label: 'Запретить оформление возвратов по чекам' },
  { value: 'receive', label: 'Запретить приёмку товара на склад' },
  { value: 'transfer', label: 'Запретить перемещения между складами' },
  { value: 'cashout', label: 'Запретить выемку / инкассацию наличных' },
  { value: 'price', label: 'Запретить ручное изменение цены в кассе' },
  { value: 'settings', label: 'Закрыть доступ к разделу «Настройки»' },
];

function getInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'СТ';
  return words
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

interface StaffSettingsTabProps {
  staff: StaffProfile;
  stores: StorePoint[];
}

interface CreateStaffModalProps {
  opened: boolean;
  onClose: () => void;
  currentStaff: StaffProfile;
  stores: StorePoint[];
}

function CreateStaffModal({
  opened,
  onClose,
  currentStaff,
  stores,
}: CreateStaffModalProps) {
  const { isMobile } = useResponsive();
  const createMutation = useCreateStaffMember(currentStaff);
  const [createdCreds, setCreatedCreds] = useState<{
    fullName: string;
    email: string;
    password?: string;
    mode: 'create' | 'invite';
  } | null>(null);

  const defaultPointId = useMemo(
    () => stores.find((s) => s.isActive)?.id ?? stores[0]?.id ?? '',
    [stores],
  );

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<StaffCreateFormValues>({
    resolver: zodResolver(StaffCreateSchema),
    defaultValues: {
      fullName: '',
      email: '',
      role: 'seller',
      pointId: defaultPointId,
      phone: '',
      mode: 'create',
      password: generateTemporaryPassword(),
    },
  });

  useEffect(() => {
    if (!opened) return;
    setCreatedCreds(null);
    reset({
      fullName: '',
      email: '',
      role: 'seller',
      pointId: defaultPointId,
      phone: '',
      mode: 'create',
      password: generateTemporaryPassword(),
    });
  }, [opened, defaultPointId, reset]);

  const selectedRole = watch('role');
  const selectedMode = watch('mode');
  const currentPassword = watch('password');

  const pointOptions = useMemo(() => {
    const active = stores
      .filter((s) => s.isActive)
      .map((s) => ({ value: String(s.id), label: s.name }));
    if (selectedRole === 'manager') {
      return [{ value: ALL_POINTS_SENTINEL, label: 'Все торговые точки сети' }, ...active];
    }
    return active;
  }, [stores, selectedRole]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      await createMutation.mutateAsync({
        fullName: values.fullName,
        email: values.email,
        role: values.role,
        pointId: values.pointId || null,
        phone: values.phone,
        mode: values.mode,
        password: values.mode === 'create' ? values.password.trim() : undefined,
      });

      notifications.show({
        color: 'teal',
        title:
          values.mode === 'create'
            ? 'Сотрудник создан'
            : 'Приглашение отправлено',
        message: `Учётная запись ${values.email.trim()} добавлена в систему`,
      });

      if (values.mode === 'create') {
        setCreatedCreds({
          fullName: values.fullName.trim(),
          email: values.email.trim().toLowerCase(),
          password: values.password.trim(),
          mode: 'create',
        });
      } else {
        onClose();
      }
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка создания сотрудника',
        message: err instanceof Error ? err.message : 'Не удалось создать сотрудника',
      });
    }
  });

  return (
    <SafeModal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      title={
        <Text fw={700} size="md">
          Новый сотрудник
        </Text>
      }
    >
      {createdCreds ? (
        <Stack gap="md">
          <Alert color="teal" icon={<Check size={16} />} title="Доступ успешно создан">
            Передайте сотруднику данные для первого входа. При авторизации CRM предложит сменить
            временный пароль на постоянный.
          </Alert>

          <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
            <Stack gap="xs">
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Сотрудник
                </Text>
                <Text size="sm" fw={600}>
                  {createdCreds.fullName}
                </Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Логин (Email)
                </Text>
                <Text size="sm" fw={600} className="mono-imei">
                  {createdCreds.email}
                </Text>
              </Group>
              {createdCreds.password && (
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Временный пароль
                  </Text>
                  <Text size="sm" fw={700} className="mono-imei" c="blue">
                    {createdCreds.password}
                  </Text>
                </Group>
              )}
            </Stack>
          </Paper>

          <Group justify="space-between" wrap="wrap" gap="sm">
            <CopyButton
              value={`CRM iCase\nЛогин: ${createdCreds.email}\nВременный пароль: ${createdCreds.password ?? ''}`}
            >
              {({ copied, copy }) => (
                <Button
                  variant="light"
                  color={copied ? 'teal' : 'blue'}
                  leftSection={copied ? <Check size={15} /> : <Copy size={15} />}
                  onClick={copy}
                >
                  {copied ? 'Данные скопированы' : 'Скопировать логин и пароль'}
                </Button>
              )}
            </CopyButton>

            <Button onClick={onClose}>Готово</Button>
          </Group>
        </Stack>
      ) : (
        <form onSubmit={onSubmit}>
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="Имя и фамилия"
                placeholder="Иван Петров"
                withAsterisk
                {...register('fullName')}
                error={errors.fullName?.message}
              />
              <TextInput
                label="Email (логин для входа)"
                placeholder="seller@icase-dzr.ru"
                withAsterisk
                {...register('email')}
                error={errors.email?.message}
              />
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Controller
                name="role"
                control={control}
                render={({ field }) => (
                  <SafeSelect
                    label="Роль в CRM"
                    withAsterisk
                    data={[
                      { value: 'seller', label: 'Продавец (касса, клиенты, без себестоимости)' },
                      { value: 'master', label: 'Мастер СЦ (ремонты, запчасти, без себестоимости)' },
                      { value: 'storekeeper', label: 'Кладовщик (склад, приёмка, перемещения)' },
                      { value: 'manager', label: 'Управляющий (все точки, отчёты, настройки)' },
                    ]}
                    value={field.value}
                    onChange={(v) => {
                      const nextRole = (v as StaffCreateFormValues['role']) || 'seller';
                      field.onChange(nextRole);
                      if (nextRole !== 'manager' && !watch('pointId') && defaultPointId) {
                        setValue('pointId', defaultPointId);
                      }
                    }}
                    error={errors.role?.message}
                  />
                )}
              />

              <Controller
                name="pointId"
                control={control}
                render={({ field }) => (
                  <SafeSelect
                    label="Привязанная торговая точка"
                    withAsterisk={selectedRole !== 'manager'}
                    placeholder="Выберите точку"
                    data={pointOptions}
                    value={field.value ? String(field.value) : selectedRole === 'manager' ? ALL_POINTS_SENTINEL : null}
                    onChange={(v) => field.onChange(!v || v === ALL_POINTS_SENTINEL ? '' : v)}
                    error={errors.pointId?.message}
                  />
                )}
              />
            </SimpleGrid>

            <TextInput
              label="Телефон (необязательно)"
              placeholder="+7 (900) 000-00-00"
              {...register('phone')}
              error={errors.phone?.message}
            />

            <Box>
              <Text size="xs" fw={600} mb={4}>
                Способ выдачи доступа
              </Text>
              <Controller
                name="mode"
                control={control}
                render={({ field }) => (
                  <SegmentedControl
                    fullWidth
                    value={field.value}
                    onChange={(v) => field.onChange(v as 'create' | 'invite')}
                    data={[
                      { value: 'create', label: 'Задать временный пароль' },
                      { value: 'invite', label: 'Отправить письмо-приглашение' },
                    ]}
                  />
                )}
              />
            </Box>

            {selectedMode === 'create' && (
              <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                <Group align="flex-end" gap="xs" wrap="wrap">
                  <TextInput
                    style={{ flex: 1, minWidth: 200 }}
                    label="Временный пароль (минимум 8 символов)"
                    leftSection={<KeyRound size={15} />}
                    {...register('password')}
                    error={errors.password?.message}
                  />
                  <Button
                    type="button"
                    variant="default"
                    leftSection={<Sparkles size={14} />}
                    onClick={() =>
                      setValue('password', generateTemporaryPassword(), {
                        shouldValidate: true,
                      })
                    }
                  >
                    Сгенерировать
                  </Button>
                  <CopyButton value={currentPassword}>
                    {({ copied, copy }) => (
                      <Tooltip label={copied ? 'Скопировано' : 'Скопировать пароль'}>
                        <ActionIcon
                          size="lg"
                          variant="light"
                          color={copied ? 'teal' : 'blue'}
                          onClick={copy}
                          aria-label="Скопировать временный пароль"
                        >
                          {copied ? <Check size={16} /> : <Copy size={16} />}
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </CopyButton>
                </Group>
              </Paper>
            )}

            <Box className="crm-sticky-modal-footer">
              <Group justify="flex-end" gap="sm">
                <Button
                  variant="default"
                  onClick={onClose}
                  disabled={createMutation.isPending}
                >
                  Отмена
                </Button>
                <Button type="submit" loading={createMutation.isPending}>
                  {selectedMode === 'create' ? 'Создать сотрудника' : 'Отправить приглашение'}
                </Button>
              </Group>
            </Box>
          </Stack>
        </form>
      )}
    </SafeModal>
  );
}

interface EditStaffModalProps {
  opened: boolean;
  onClose: () => void;
  target: SettingsStaffRecord | null;
  currentStaff: StaffProfile;
  stores: StorePoint[];
}

function EditStaffModal({
  opened,
  onClose,
  target,
  currentStaff,
  stores,
}: EditStaffModalProps) {
  const { isMobile } = useResponsive();
  const updateMutation = useUpdateStaffMember(currentStaff);

  const {
    register,
    control,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<StaffEditFormValues>({
    resolver: zodResolver(StaffEditSchema),
    defaultValues: {
      fullName: '',
      phone: '',
      role: 'seller',
      pointId: '',
      isActive: true,
      deniedAccess: [],
    },
  });

  useEffect(() => {
    if (!opened || !target) return;
    reset({
      fullName: target.fullName,
      phone: target.phone,
      role: target.role,
      pointId: target.pointId ?? '',
      isActive: target.isActive,
      deniedAccess: target.deniedAccess,
    });
  }, [opened, target, reset]);

  const watchedRole = watch('role');
  const isTargetOwner = normalizeUserRole(target) === 'owner';

  const pointOptions = useMemo(() => {
    const base = stores.map((s) => ({
      value: String(s.id),
      label: s.isActive ? s.name : `${s.name} (закрыта)`,
    }));
    if (watchedRole === 'owner' || watchedRole === 'manager') {
      return [{ value: ALL_POINTS_SENTINEL, label: 'Все торговые точки сети' }, ...base];
    }
    return base;
  }, [stores, watchedRole]);

  const onSubmit = handleSubmit(async (values) => {
    if (!target) return;
    try {
      await updateMutation.mutateAsync({
        existing: target,
        input: {
          id: target.id,
          fullName: values.fullName,
          phone: values.phone,
          role: isTargetOwner ? 'owner' : values.role,
          pointId: values.pointId || null,
          isActive: isTargetOwner ? true : values.isActive,
          deniedAccess: isTargetOwner ? [] : values.deniedAccess,
        },
      });
      notifications.show({
        color: 'teal',
        title: 'Профиль обновлён',
        message: `Права и параметры сотрудника «${values.fullName.trim()}» сохранены`,
      });
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось обновить профиль',
        message: err instanceof Error ? err.message : 'Ошибка сохранения',
      });
    }
  });

  return (
    <SafeModal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      title={
        <Text fw={700} size="md">
          {target ? `Настройка доступа: ${target.fullName}` : 'Редактирование сотрудника'}
        </Text>
      }
    >
      {target && (
        <form onSubmit={onSubmit}>
          <Stack gap="sm">
            {isTargetOwner && (
              <Alert color="violet" variant="light" icon={<ShieldCheck size={16} />}>
                Учётная запись владельца защищена триггером БД от блокировки и понижения роли.
                Доступно обновление контактных данных.
              </Alert>
            )}

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="Имя и фамилия"
                withAsterisk
                {...register('fullName')}
                error={errors.fullName?.message}
              />
              <TextInput
                label="Телефон"
                placeholder="+7 (900) 000-00-00"
                {...register('phone')}
                error={errors.phone?.message}
              />
            </SimpleGrid>

            {!isTargetOwner && (
              <>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <Controller
                    name="role"
                    control={control}
                    render={({ field }) => (
                      <SafeSelect
                        label="Роль сотрудника"
                        data={[
                          { value: 'manager', label: 'Управляющий' },
                          { value: 'storekeeper', label: 'Кладовщик' },
                          { value: 'seller', label: 'Продавец' },
                          { value: 'master', label: 'Мастер СЦ' },
                        ]}
                        value={field.value}
                        onChange={(v) =>
                          field.onChange((v as StaffEditFormValues['role']) || 'seller')
                        }
                        error={errors.role?.message}
                      />
                    )}
                  />

                  <Controller
                    name="pointId"
                    control={control}
                    render={({ field }) => (
                      <SafeSelect
                        label="Привязанная торговая точка"
                        withAsterisk={['seller', 'master', 'storekeeper'].includes(watchedRole)}
                        data={pointOptions}
                        value={field.value ? String(field.value) : watchedRole === 'owner' || watchedRole === 'manager' ? ALL_POINTS_SENTINEL : null}
                        onChange={(v) => field.onChange(!v || v === ALL_POINTS_SENTINEL ? '' : v)}
                        error={errors.pointId?.message}
                      />
                    )}
                  />
                </SimpleGrid>

                <Controller
                  name="isActive"
                  control={control}
                  render={({ field }) => (
                    <Paper
                      p="sm"
                      style={{
                        border: '1px solid #E2E8F0',
                        backgroundColor: field.value ? '#F8FAFC' : '#FEF2F2',
                      }}
                    >
                      <Switch
                        color={field.value ? 'teal' : 'red'}
                        label={
                          field.value
                            ? 'Активен — вход в CRM разрешён'
                            : 'Заблокирован — сессия и вход в CRM закрыты'
                        }
                        checked={field.value}
                        onChange={(e) => field.onChange(e.currentTarget.checked)}
                      />
                    </Paper>
                  )}
                />

                <Divider label="Индивидуальные ограничения прав (RBAC)" labelPosition="left" />

                <Controller
                  name="deniedAccess"
                  control={control}
                  render={({ field }) => (
                    <Checkbox.Group
                      value={field.value}
                      onChange={field.onChange}
                      description="Отмеченные пункты принудительно отключают право даже если оно разрешено базовой ролью"
                    >
                      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" mt="xs">
                        {GRANULAR_DENY_OPTIONS.map((opt) => (
                          <Checkbox key={opt.value} value={opt.value} label={opt.label} size="xs" />
                        ))}
                      </SimpleGrid>
                    </Checkbox.Group>
                  )}
                />
              </>
            )}

            <Box className="crm-sticky-modal-footer">
              <Group justify="flex-end" gap="sm">
                <Button
                  variant="default"
                  onClick={onClose}
                  disabled={updateMutation.isPending}
                >
                  Отмена
                </Button>
                <Button type="submit" loading={updateMutation.isPending}>
                  Сохранить
                </Button>
              </Group>
            </Box>
          </Stack>
        </form>
      )}
    </SafeModal>
  );
}

export function StaffSettingsTab({ staff, stores }: StaffSettingsTabProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions();
  const staffQuery = useSettingsStaff(staff, stores);
  const allStaff = staffQuery.data ?? [];

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [showMatrix, setShowMatrix] = useState(false);
  const [matrixMode, setMatrixMode] = useState<'permissions' | 'sections'>('permissions');
  const { hasOverrides: hasPolicyOverrides, setPermission, setSection, resetAll: resetPolicies } =
    useRolePolicyOverrides();
  const [createOpened, setCreateOpened] = useState(false);
  const [editingMember, setEditingMember] = useState<SettingsStaffRecord | null>(null);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allStaff.filter((member) => {
      if (roleFilter !== 'all' && normalizeUserRole(member) !== roleFilter) return false;
      if (!q) return true;
      return (
        member.fullName.toLowerCase().includes(q) ||
        member.email.toLowerCase().includes(q) ||
        member.phone.toLowerCase().includes(q) ||
        member.pointName.toLowerCase().includes(q)
      );
    });
  }, [allStaff, search, roleFilter]);

  const mrtState = useResponsiveMrtState(
    {
      phone: false,
      lastSeenAt: false,
    },
    isMobile,
  );

  const columns = useMemo<MRT_ColumnDef<SettingsStaffRecord>[]>(() => {
    const cols: MRT_ColumnDef<SettingsStaffRecord>[] = [
      {
        accessorKey: 'fullName',
        header: 'Сотрудник',
        size: 230,
        Cell: ({ row }) => {
          const item = row.original;
          const isSelf = item.id === staff.id;
          return (
            <Group gap="sm" wrap="nowrap">
              <Avatar
                size={32}
                radius="xl"
                color={ROLE_BADGE_COLORS[item.role] || 'blue'}
                variant="light"
              >
                {getInitials(item.fullName)}
              </Avatar>
              <Box style={{ minWidth: 0 }}>
                <Group gap={6} wrap="wrap">
                  <Text size="sm" fw={600} lineClamp={1}>
                    {item.fullName}
                  </Text>
                  {isSelf && (
                    <Badge size="xs" variant="outline" color="blue">
                      Вы
                    </Badge>
                  )}
                </Group>
                {item.deniedAccess.length > 0 && (
                  <Text size="xs" c="orange">
                    Ограничений: {item.deniedAccess.length}
                  </Text>
                )}
              </Box>
            </Group>
          );
        },
      },
      {
        accessorKey: 'email',
        header: 'Логин / Email',
        size: 210,
        Cell: ({ row }) => {
          const email = row.original.email;
          if (!email) {
            return (
              <Text size="xs" c="dimmed">
                —
              </Text>
            );
          }
          return (
            <Group gap={6} wrap="nowrap">
              <Text size="xs" className="mono-imei" lineClamp={1}>
                {email}
              </Text>
              <CopyButton value={email} timeout={1500}>
                {({ copied, copy }) => (
                  <ActionIcon
                    size="xs"
                    variant="subtle"
                    color={copied ? 'teal' : 'gray'}
                    onClick={copy}
                    aria-label="Скопировать email"
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                  </ActionIcon>
                )}
              </CopyButton>
            </Group>
          );
        },
      },
      {
        accessorKey: 'role',
        header: 'Роль',
        size: 140,
        Cell: ({ row }) => {
          const r = row.original.role;
          return (
            <Badge size="sm" variant="light" color={ROLE_BADGE_COLORS[r] || 'gray'}>
              {ROLE_LABELS[r] ?? r}
            </Badge>
          );
        },
      },
      {
        accessorKey: 'pointName',
        header: 'Торговая точка',
        size: 180,
        Cell: ({ row }) => (
          <Text size="xs" fw={500}>
            {row.original.pointName}
          </Text>
        ),
      },
      {
        accessorKey: 'phone',
        header: 'Телефон',
        size: 150,
        Cell: ({ row }) => (
          <Text size="xs" c={row.original.phone ? 'dark' : 'dimmed'} className="tabular-nums">
            {row.original.phone ? formatPhoneDisplay(row.original.phone) : '—'}
          </Text>
        ),
      },
      {
        id: 'status',
        accessorFn: (row) => (row.isActive ? 'active' : 'blocked'),
        header: 'Статус',
        size: 155,
        Cell: ({ row }) => {
          const item = row.original;
          if (!item.isActive || item.banned) {
            return (
              <Badge size="sm" color="red" variant="light">
                Заблокирован
              </Badge>
            );
          }
          if (item.mustChangePassword) {
            return (
              <Badge size="sm" color="yellow" variant="light">
                Временный пароль
              </Badge>
            );
          }
          if (item.invited) {
            return (
              <Badge size="sm" color="blue" variant="light">
                Приглашён
              </Badge>
            );
          }
          return (
            <Badge size="sm" color="teal" variant="light">
              Активен
            </Badge>
          );
        },
      },
      {
        accessorKey: 'lastSeenAt',
        header: 'Последний вход',
        size: 155,
        Cell: ({ row }) => (
          <Text size="xs" c="dimmed" className="tabular-nums">
            {formatDateTime(row.original.lastSeenAt)}
          </Text>
        ),
      },
    ];

    if (perms.canManageStaff) {
      cols.push({
        id: 'actions',
        header: 'Действия',
        size: 120,
        enableSorting: false,
        enableHiding: false,
        Cell: ({ row }) => (
          <Button
            size="compact-xs"
            variant="light"
            leftSection={<Edit3 size={12} />}
            onClick={() => setEditingMember(row.original)}
          >
            Изменить
          </Button>
        ),
      });
    }

    return cols;
  }, [staff.id, perms.canManageStaff]);

  const table = useMantineReactTable({
    columns,
    data: filteredStaff,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableStickyHeader: true,
    localization: MRT_RU_LOCALIZATION,
    mantineTableContainerProps: RESPONSIVE_MRT_CONTAINER_PROPS,
    mantinePaperProps: {
      shadow: 'none',
      style: {
        border: '1px solid #E2E8F0',
        backgroundColor: '#FFFFFF',
      },
    },
    initialState: {
      pagination: { pageSize: 25, pageIndex: 0 },
    },
    state: {
      isLoading: staffQuery.isLoading,
      showProgressBars: staffQuery.isFetching,
      density: mrtState.density,
      columnVisibility: mrtState.columnVisibility,
    },
    onDensityChange: mrtState.onDensityChange,
    onColumnVisibilityChange: mrtState.onColumnVisibilityChange,
  });

  return (
    <Stack gap="md">
      {!perms.canManageStaff && (
        <Alert color="blue" variant="light" icon={<Lock size={16} />}>
          Справочник открыт в режиме чтения: согласно политике RLS базы данных создание учётных
          записей, смена ролей и блокировка сотрудников доступны только <b>Владельцу</b>.
        </Alert>
      )}

      <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Group gap="xs" wrap="wrap" style={{ flex: 1, minWidth: 220 }}>
              <TextInput
                placeholder="Поиск по имени, email, телефону или точке…"
                leftSection={<Search size={15} />}
                rightSection={
                  search ? (
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      onClick={() => setSearch('')}
                      aria-label="Очистить поиск"
                    >
                      <X size={14} />
                    </ActionIcon>
                  ) : null
                }
                value={search}
                onChange={(e) => setSearch(e.currentTarget.value)}
                style={{ flex: 1, minWidth: 220, maxWidth: 380 }}
              />

              <SafeSelect
                size="sm"
                value={roleFilter}
                onChange={(v) => setRoleFilter(v || 'all')}
                data={[
                  { value: 'all', label: 'Все роли' },
                  { value: 'owner', label: 'Владелец' },
                  { value: 'manager', label: 'Управляющий' },
                  { value: 'storekeeper', label: 'Кладовщик' },
                  { value: 'seller', label: 'Продавец' },
                  { value: 'master', label: 'Мастер СЦ' },
                ]}
                style={{ width: isMobile ? '100%' : 180 }}
              />
            </Group>

            <Group gap="xs" wrap="wrap">
              <Button
                size="xs"
                variant="subtle"
                leftSection={<ShieldCheck size={14} />}
                onClick={() => setShowMatrix((v) => !v)}
              >
                {showMatrix ? 'Скрыть матрицу прав' : 'Матрица прав ролей'}
              </Button>

              <Button
                size="xs"
                variant="default"
                leftSection={<RefreshCw size={14} />}
                loading={staffQuery.isFetching}
                onClick={() => void staffQuery.refetch()}
              >
                Обновить
              </Button>

              <RequirePermission permission="canManageStaff">
                <Button
                  size="xs"
                  leftSection={<UserPlus size={15} />}
                  onClick={() => setCreateOpened(true)}
                >
                  Добавить сотрудника
                </Button>
              </RequirePermission>
            </Group>
          </Group>

          <Collapse in={showMatrix}>
            <Paper
              p="sm"
              mt="xs"
              data-testid="directus-rbac-policy-matrix"
              style={{
                border: '1px solid #E2E8F0',
                backgroundColor: '#F8FAFC',
                overflowX: 'auto',
              }}
            >
              <Group justify="space-between" align="center" mb="xs" wrap="wrap" gap="xs">
                <Box>
                  <Text size="xs" fw={700}>
                    Визуальная матрица прав по ролям (действия, поля себестоимости/маржи и разделы)
                  </Text>
                  <Text size="11px" c="dimmed">
                    {perms.isOwner
                      ? 'Владелец защищён от самоблокировки. Переключайте права остальных ролей в 1 клик без правки кода.'
                      : 'Просмотр текущих политик доступа по ролям (изменение доступно только Владельцу).'}
                  </Text>
                </Box>

                <Group gap="xs" wrap="wrap">
                  <SegmentedControl
                    size="xs"
                    value={matrixMode}
                    onChange={(v) => setMatrixMode(v as 'permissions' | 'sections')}
                    data={[
                      { value: 'permissions', label: 'Действия и поля (16)' },
                      { value: 'sections', label: 'Разделы меню (14)' },
                    ]}
                  />
                  {perms.isOwner && hasPolicyOverrides && (
                    <Button
                      type="button"
                      size="compact-xs"
                      variant="light"
                      color="orange"
                      data-testid="rbac-matrix-reset-btn"
                      onClick={() => {
                        resetPolicies();
                        recordStaffAudit({
                          actorName: staff.fullName || staff.email,
                          actorRole: perms.roleLabel,
                          category: 'rbac_policy',
                          summary: 'Сброшена матрица прав ролей к заводским настройкам',
                        });
                        notifications.show({
                          color: 'blue',
                          title: 'Матрица прав сброшена',
                          message: 'Восстановлены стандартные права всех ролей',
                        });
                      }}
                    >
                      Сбросить к стандарту
                    </Button>
                  )}
                </Group>
              </Group>

              {matrixMode === 'permissions' ? (
                <Table withTableBorder withColumnBorders striped fz="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Действие / поле данных</Table.Th>
                      {MATRIX_ROLES.map((r) => (
                        <Table.Th key={r} style={{ textAlign: 'center', minWidth: 96 }}>
                          {ROLE_LABELS[r]}
                        </Table.Th>
                      ))}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {MATRIX_KEYS.map((permKey) => {
                      const rule = PERMISSIONS[permKey];
                      return (
                        <Table.Tr key={permKey}>
                          <Table.Td fw={500}>{rule.label}</Table.Td>
                          {MATRIX_ROLES.map((r) => {
                            const isOwnerCol = r === 'owner';
                            const defaultAllowed = rule.allowedRoles.includes(r);
                            const allowed = resolveRolePermissionWithPolicy(
                              r,
                              permKey,
                              defaultAllowed,
                            );
                            return (
                              <Table.Td key={r} style={{ textAlign: 'center' }}>
                                {isOwnerCol || !perms.isOwner ? (
                                  <Badge
                                    size="xs"
                                    variant="light"
                                    color={allowed ? 'teal' : 'gray'}
                                  >
                                    {allowed ? 'Да' : 'Нет'}
                                  </Badge>
                                ) : (
                                  <Group justify="center">
                                    <Switch
                                      size="xs"
                                      color="teal"
                                      checked={allowed}
                                      data-testid={`rbac-switch-${r}-${permKey}`}
                                      aria-label={`${rule.label} для ${ROLE_LABELS[r]}`}
                                      onChange={(e) => {
                                        const nextVal = e.currentTarget.checked;
                                        setPermission(r as EditablePolicyRole, permKey, nextVal);
                                        recordStaffAudit({
                                          actorName: staff.fullName || staff.email,
                                          actorRole: perms.roleLabel,
                                          category: 'rbac_policy',
                                          summary: `${nextVal ? 'Разрешено' : 'Закрыто'} «${rule.label}» для роли «${ROLE_LABELS[r]}»`,
                                        });
                                      }}
                                    />
                                  </Group>
                                )}
                              </Table.Td>
                            );
                          })}
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              ) : (
                <Table withTableBorder withColumnBorders striped fz="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Раздел бокового меню</Table.Th>
                      {MATRIX_ROLES.map((r) => (
                        <Table.Th key={r} style={{ textAlign: 'center', minWidth: 96 }}>
                          {ROLE_LABELS[r]}
                        </Table.Th>
                      ))}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {MATRIX_SECTIONS.map((sec) => (
                      <Table.Tr key={sec.key}>
                        <Table.Td fw={500}>{sec.label}</Table.Td>
                        {MATRIX_ROLES.map((r) => {
                          const isOwnerCol = r === 'owner';
                          const defaultAllowed = sec.defaultRoles.includes(r);
                          const allowed = resolveRoleSectionWithPolicy(
                            r,
                            sec.key,
                            defaultAllowed,
                          );
                          return (
                            <Table.Td key={r} style={{ textAlign: 'center' }}>
                              {isOwnerCol || sec.ownerOnly || !perms.isOwner ? (
                                <Badge
                                  size="xs"
                                  variant="light"
                                  color={allowed ? 'teal' : 'gray'}
                                >
                                  {allowed ? 'Да' : 'Нет'}
                                </Badge>
                              ) : (
                                <Group justify="center">
                                  <Switch
                                    size="xs"
                                    color="blue"
                                    checked={allowed}
                                    data-testid={`rbac-section-switch-${r}-${sec.key}`}
                                    aria-label={`Раздел ${sec.label} для ${ROLE_LABELS[r]}`}
                                    onChange={(e) => {
                                      const nextVal = e.currentTarget.checked;
                                      setSection(r as EditablePolicyRole, sec.key, nextVal);
                                      recordStaffAudit({
                                        actorName: staff.fullName || staff.email,
                                        actorRole: perms.roleLabel,
                                        category: 'rbac_policy',
                                        summary: `${nextVal ? 'Открыт' : 'Скрыт'} раздел «${sec.label}» для роли «${ROLE_LABELS[r]}»`,
                                      });
                                    }}
                                  />
                                </Group>
                              )}
                            </Table.Td>
                          );
                        })}
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Paper>
          </Collapse>
        </Stack>
      </Paper>

      {staffQuery.isError && (
        <Alert color="red" icon={<AlertCircle size={16} />} title="Ошибка загрузки сотрудников">
          {staffQuery.error instanceof Error
            ? staffQuery.error.message
            : 'Не удалось загрузить список сотрудников'}
        </Alert>
      )}

      <MantineReactTable table={table} />

      <CreateStaffModal
        opened={createOpened}
        onClose={() => setCreateOpened(false)}
        currentStaff={staff}
        stores={stores}
      />

      <EditStaffModal
        opened={Boolean(editingMember)}
        onClose={() => setEditingMember(null)}
        target={editingMember}
        currentStaff={staff}
        stores={stores}
      />
    </Stack>
  );
}
