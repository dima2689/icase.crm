import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Loader,
  Modal,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Edit3,
  Info,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Users,
  Warehouse,
} from 'lucide-react';
import {
  useCreateStorePoint,
  useSettingsPoints,
  useUpdateStorePoint,
} from '../../api/settings';
import type {
  SettingsPointRecord,
  StaffProfile,
  WarehouseRecord,
} from '../../api/types';
import { useResponsive } from '../../hooks/useResponsive';
import { formatPhoneDisplay } from '../../utils/format';
import {
  PointFormSchema,
  type PointFormValues,
} from '../../validators/settings.schema';

interface PointsSettingsTabProps {
  staff: StaffProfile;
  selectedStoreId: string | null;
  onSelectStore: (storeId: string) => void;
}

interface PointFormModalProps {
  opened: boolean;
  onClose: () => void;
  editingPoint: SettingsPointRecord | null;
  warehouses: WarehouseRecord[];
  staff: StaffProfile;
}

function PointFormModal({
  opened,
  onClose,
  editingPoint,
  warehouses,
  staff,
}: PointFormModalProps) {
  const { isMobile } = useResponsive();
  const createMutation = useCreateStorePoint(staff);
  const updateMutation = useUpdateStorePoint(staff);

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<PointFormValues>({
    resolver: zodResolver(PointFormSchema),
    defaultValues: {
      name: '',
      address: '',
      phone: '',
      patentNo: '',
      evotorStoreId: '',
      cashWh: '',
      serviceWh: '',
      isActive: true,
    },
  });

  useEffect(() => {
    if (!opened) return;
    if (editingPoint) {
      reset({
        name: editingPoint.name,
        address: editingPoint.address,
        phone: editingPoint.phone,
        patentNo: editingPoint.patentNo,
        evotorStoreId: editingPoint.evotorStoreId,
        cashWh: editingPoint.cashWh ?? '',
        serviceWh: editingPoint.serviceWh ?? '',
        isActive: editingPoint.isActive,
      });
    } else {
      reset({
        name: '',
        address: '',
        phone: '',
        patentNo: '',
        evotorStoreId: '',
        cashWh: '',
        serviceWh: '',
        isActive: true,
      });
    }
  }, [opened, editingPoint, reset]);

  const warehouseOptions = useMemo(
    () =>
      warehouses
        .filter(
          (w) =>
            w.isActive ||
            w.id === editingPoint?.cashWh ||
            w.id === editingPoint?.serviceWh,
        )
        .map((w) => ({
          value: w.id,
          label: `${w.name} (${w.pointName})`,
        })),
    [warehouses, editingPoint],
  );

  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const onSubmit = handleSubmit(async (values) => {
    try {
      if (editingPoint) {
        await updateMutation.mutateAsync({
          id: editingPoint.id,
          existing: editingPoint,
          input: {
            name: values.name,
            address: values.address,
            phone: values.phone,
            patentNo: values.patentNo,
            evotorStoreId: values.evotorStoreId,
            cashWh: values.cashWh || null,
            serviceWh: values.serviceWh || null,
            isActive: values.isActive,
          },
        });
        notifications.show({
          color: 'teal',
          title: 'Точка обновлена',
          message: `Изменения для «${values.name.trim()}» сохранены`,
        });
      } else {
        await createMutation.mutateAsync({
          name: values.name,
          address: values.address,
          phone: values.phone,
          patentNo: values.patentNo,
          evotorStoreId: values.evotorStoreId,
          isActive: values.isActive,
        });
        notifications.show({
          color: 'teal',
          title: 'Торговая точка создана',
          message: `Точка «${values.name.trim()}», кассовый и сервисный склады созданы`,
        });
      }
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить точку',
        message: err instanceof Error ? err.message : 'Ошибка обращения к серверу',
      });
    }
  });

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      title={
        <Text fw={700} size="md">
          {editingPoint
            ? `Редактировать точку «${editingPoint.name}»`
            : 'Новая торговая точка'}
        </Text>
      }
    >
      <form onSubmit={onSubmit}>
        <Stack gap="sm">
          {!editingPoint && (
            <Alert color="blue" variant="light" icon={<Info size={16} />}>
              При создании точки сервер автоматически создаст и привяжет два склада:{' '}
              <b>основной склад кассы (POS)</b> и <b>склад сервисного центра</b>.
            </Alert>
          )}

          {editingPoint?.singleShop && (
            <Alert color="blue" variant="light" icon={<Info size={16} />}>
              Активирован режим единого магазина: отключение точки и смена привязанных складов
              заблокированы политикой базы данных.
            </Alert>
          )}

          <TextInput
            label="Название точки"
            placeholder="Например: ТЦ Кристалл, 1 этаж"
            withAsterisk
            {...register('name')}
            error={errors.name?.message}
          />

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label="Адрес"
              placeholder="г. Дзержинск, пр-т Циолковского, 61"
              {...register('address')}
              error={errors.address?.message}
            />
            <TextInput
              label="Телефон точки"
              placeholder="+7 (900) 000-00-00"
              {...register('phone')}
              error={errors.phone?.message}
            />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label="Номер патента / ККТ (необязательно)"
              placeholder="Для печатных документов"
              {...register('patentNo')}
              error={errors.patentNo?.message}
            />
            <TextInput
              label="ID магазина Эвотор (необязательно)"
              placeholder="UUID магазина Эвотор"
              {...register('evotorStoreId')}
              error={errors.evotorStoreId?.message}
            />
          </SimpleGrid>

          {editingPoint && (
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Controller
                name="cashWh"
                control={control}
                render={({ field }) => (
                  <Select
                    label="Склад кассы (POS)"
                    placeholder="Выберите склад"
                    data={warehouseOptions}
                    value={field.value || null}
                    onChange={(v) => field.onChange(v ?? '')}
                    disabled={editingPoint.singleShop}
                    searchable
                    error={errors.cashWh?.message}
                  />
                )}
              />
              <Controller
                name="serviceWh"
                control={control}
                render={({ field }) => (
                  <Select
                    label="Склад сервисного центра"
                    placeholder="Выберите сервисный склад"
                    data={warehouseOptions}
                    value={field.value || null}
                    onChange={(v) => field.onChange(v ?? '')}
                    disabled={editingPoint.singleShop}
                    searchable
                    error={errors.serviceWh?.message}
                  />
                )}
              />
            </SimpleGrid>
          )}

          <Controller
            name="isActive"
            control={control}
            render={({ field }) => (
              <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                <Switch
                  label="Точка активна (доступна для открытия смен, продаж и приёма в ремонт)"
                  checked={field.value}
                  onChange={(e) => field.onChange(e.currentTarget.checked)}
                  disabled={Boolean(editingPoint?.singleShop)}
                />
              </Paper>
            )}
          />

          <Box className="crm-sticky-modal-footer">
            <Group justify="flex-end" gap="sm">
              <Button variant="default" onClick={onClose} disabled={isSubmitting}>
                Отмена
              </Button>
              <Button type="submit" loading={isSubmitting}>
                {editingPoint ? 'Сохранить изменения' : 'Создать точку'}
              </Button>
            </Group>
          </Box>
        </Stack>
      </form>
    </Modal>
  );
}

export function PointsSettingsTab({
  staff,
  selectedStoreId,
  onSelectStore,
}: PointsSettingsTabProps) {
  const pointsQuery = useSettingsPoints();
  const points = pointsQuery.data?.points ?? [];
  const warehouses = pointsQuery.data?.warehouses ?? [];
  const isSingleShop = pointsQuery.data?.isSingleShop ?? false;

  const [modalOpened, setModalOpened] = useState(false);
  const [editingPoint, setEditingPoint] = useState<SettingsPointRecord | null>(null);

  const activeCount = useMemo(() => points.filter((p) => p.isActive).length, [points]);
  const assignedStaffTotal = useMemo(
    () => points.reduce((acc, p) => acc + p.staffCount, 0),
    [points],
  );

  const handleOpenCreate = () => {
    setEditingPoint(null);
    setModalOpened(true);
  };

  const handleOpenEdit = (pt: SettingsPointRecord) => {
    setEditingPoint(pt);
    setModalOpened(true);
  };

  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Text size="xs" c="dimmed" fw={600}>
            Торговых точек
          </Text>
          <Text fw={700} size="xl" mt={4} className="tabular-nums">
            {points.length}
          </Text>
          <Text size="xs" c="dimmed" mt={2}>
            Активных: {activeCount}
          </Text>
        </Paper>

        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Text size="xs" c="dimmed" fw={600}>
            Складов в контуре
          </Text>
          <Text fw={700} size="xl" mt={4} className="tabular-nums">
            {warehouses.filter((w) => w.isActive).length}
          </Text>
          <Text size="xs" c="dimmed" mt={2}>
            Кассовые + сервисные склады
          </Text>
        </Paper>

        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Text size="xs" c="dimmed" fw={600}>
            Привязано сотрудников
          </Text>
          <Text fw={700} size="xl" mt={4} className="tabular-nums">
            {assignedStaffTotal}
          </Text>
          <Text size="xs" c="dimmed" mt={2}>
            Активный линейный персонал
          </Text>
        </Paper>

        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Text size="xs" c="dimmed" fw={600}>
            Режим сети
          </Text>
          <Group gap="xs" mt={6}>
            <Badge color={isSingleShop ? 'blue' : 'teal'} variant="light">
              {isSingleShop ? 'Единый магазин' : 'Мультиточечная сеть'}
            </Badge>
          </Group>
          <Text size="xs" c="dimmed" mt={4}>
            Раздельный учёт кассы и СЦ
          </Text>
        </Paper>
      </SimpleGrid>

      <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box>
            <Text fw={700} size="sm">
              Справочник торговых точек и привязанных складов
            </Text>
            <Text size="xs" c="dimmed">
              Каждая точка имеет собственный склад POS-кассы и изолированный склад запчастей сервиса
            </Text>
          </Box>

          <Group gap="xs" wrap="wrap">
            <Button
              variant="default"
              size="xs"
              leftSection={<RefreshCw size={14} />}
              loading={pointsQuery.isFetching}
              onClick={() => void pointsQuery.refetch()}
            >
              Обновить
            </Button>
            <Button
              size="xs"
              leftSection={<Plus size={15} />}
              onClick={handleOpenCreate}
              disabled={isSingleShop}
            >
              Добавить точку
            </Button>
          </Group>
        </Group>

        {isSingleShop && (
          <Alert mt="sm" color="blue" variant="light" icon={<Info size={16} />}>
            В базе данных включён режим единого магазина (<code>single_shop</code>). Редактирование
            реквизитов текущей точки открыто, создание дополнительных филиалов отключено.
          </Alert>
        )}
      </Paper>

      {pointsQuery.isError && (
        <Alert color="red" icon={<AlertCircle size={16} />} title="Ошибка загрузки точек">
          {pointsQuery.error instanceof Error
            ? pointsQuery.error.message
            : 'Не удалось загрузить список торговых точек'}
        </Alert>
      )}

      {pointsQuery.isLoading ? (
        <Paper p="xl" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Group justify="center" gap="sm">
            <Loader size="sm" />
            <Text size="sm" c="dimmed">
              Загрузка торговых точек и складов…
            </Text>
          </Group>
        </Paper>
      ) : (
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
          {points.map((pt) => {
            const isCurrent = pt.id === selectedStoreId;
            return (
              <Paper
                key={pt.id}
                p="md"
                style={{
                  border: isCurrent ? '1px solid #2563EB' : '1px solid #E2E8F0',
                  backgroundColor: '#FFFFFF',
                }}
              >
                <Stack gap="sm">
                  <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                    <Box style={{ minWidth: 0, flex: 1 }}>
                      <Group gap={8} wrap="wrap" align="center">
                        <Building2 size={17} color="#2563EB" />
                        <Text fw={700} size="md">
                          {pt.name}
                        </Text>
                        <Badge
                          size="sm"
                          variant="light"
                          color={pt.isActive ? 'teal' : 'gray'}
                        >
                          {pt.isActive ? 'Активна' : 'Архив / Закрыта'}
                        </Badge>
                        {isCurrent && (
                          <Badge size="sm" variant="filled" color="blue">
                            Текущая точка
                          </Badge>
                        )}
                      </Group>
                    </Box>

                    <Button
                      size="xs"
                      variant="light"
                      leftSection={<Edit3 size={13} />}
                      onClick={() => handleOpenEdit(pt)}
                    >
                      Изменить
                    </Button>
                  </Group>

                  <Stack gap={6}>
                    <Group gap={8} wrap="nowrap">
                      <MapPin size={14} color="#64748B" style={{ flexShrink: 0 }} />
                      <Text size="xs" c={pt.address ? 'dark' : 'dimmed'}>
                        {pt.address || 'Адрес не указан'}
                      </Text>
                    </Group>
                    <Group gap={8} wrap="nowrap">
                      <Phone size={14} color="#64748B" style={{ flexShrink: 0 }} />
                      <Text size="xs" c={pt.phone ? 'dark' : 'dimmed'} className="tabular-nums">
                        {pt.phone ? formatPhoneDisplay(pt.phone) : 'Телефон не указан'}
                      </Text>
                    </Group>
                  </Stack>

                  <Divider color="#E2E8F0" />

                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                    <Paper
                      p="xs"
                      style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                    >
                      <Group gap={6} wrap="nowrap">
                        <Warehouse size={13} color="#2563EB" />
                        <Text size="xs" c="dimmed" fw={600}>
                          Склад кассы (POS)
                        </Text>
                      </Group>
                      <Text size="xs" fw={600} mt={2} lineClamp={1}>
                        {pt.cashWhName}
                      </Text>
                    </Paper>

                    <Paper
                      p="xs"
                      style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                    >
                      <Group gap={6} wrap="nowrap">
                        <Warehouse size={13} color="#0D9488" />
                        <Text size="xs" c="dimmed" fw={600}>
                          Склад сервиса (СЦ)
                        </Text>
                      </Group>
                      <Text size="xs" fw={600} mt={2} lineClamp={1}>
                        {pt.serviceWhName}
                      </Text>
                    </Paper>
                  </SimpleGrid>

                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Group gap="xs" wrap="wrap">
                      <Badge
                        size="sm"
                        variant="outline"
                        color="gray"
                        leftSection={<Users size={11} />}
                        className="tabular-nums"
                      >
                        Сотрудников: {pt.staffCount}
                      </Badge>
                      {pt.patentNo && (
                        <Badge size="sm" variant="outline" color="blue">
                          Патент: {pt.patentNo}
                        </Badge>
                      )}
                      {pt.evotorStoreId && (
                        <Badge size="sm" variant="outline" color="teal">
                          Эвотор подключён
                        </Badge>
                      )}
                    </Group>

                    {pt.isActive && !isCurrent && (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        leftSection={<CheckCircle2 size={13} />}
                        onClick={() => {
                          onSelectStore(pt.id);
                          notifications.show({
                            color: 'teal',
                            title: 'Точка переключена',
                            message: `Активная точка рабочего места: «${pt.name}»`,
                          });
                        }}
                      >
                        Выбрать активной
                      </Button>
                    )}
                  </Group>
                </Stack>
              </Paper>
            );
          })}
        </SimpleGrid>
      )}

      <PointFormModal
        opened={modalOpened}
        onClose={() => setModalOpened(false)}
        editingPoint={editingPoint}
        warehouses={warehouses}
        staff={staff}
      />
    </Stack>
  );
}
