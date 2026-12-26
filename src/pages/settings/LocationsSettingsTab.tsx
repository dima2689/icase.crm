import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  CopyButton,
  Divider,
  Group,
  Loader,
  Modal,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Info,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Star,
  Warehouse,
} from 'lucide-react';
import { supabase } from '../../api/client';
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
import { RequirePermission, usePermissions } from '../../auth/permissions';
import {
  setDefaultLocationInConfig,
  setLocationArchivedInConfig,
  setLocationOverrideInConfig,
  useAllLocations,
  type ManagedLocationPoint,
} from '../../features/locations/useVisibleLocations';
import { useResponsive } from '../../hooks/useResponsive';
import { formatPhoneDisplay } from '../../utils/format';

export interface LocationsSettingsTabProps {
  staff: StaffProfile;
  selectedStoreId: string | null;
  onSelectStore: (storeId: string) => void;
}

export function LocationsSettingsTab({
  staff,
  selectedStoreId,
  onSelectStore,
}: LocationsSettingsTabProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const queryClient = useQueryClient();

  const allLocations = useAllLocations();
  const settingsPointsQuery = useSettingsPoints();
  const createPointMutation = useCreateStorePoint(staff);
  const updatePointMutation = useUpdateStorePoint(staff);

  const settingsPointsMap = useMemo(() => {
    const map = new Map<string, SettingsPointRecord>();
    for (const pt of settingsPointsQuery.data?.points ?? []) {
      map.set(pt.id, pt);
    }
    return map;
  }, [settingsPointsQuery.data?.points]);

  const warehouses = settingsPointsQuery.data?.warehouses ?? [];
  const isSingleShop = settingsPointsQuery.data?.isSingleShop ?? false;

  const [requisitesTarget, setRequisitesTarget] = useState<ManagedLocationPoint | null>(null);
  const [reqDisplayName, setReqDisplayName] = useState('');
  const [reqAddress, setReqAddress] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [savingRequisites, setSavingRequisites] = useState(false);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPatentNo, setNewPatentNo] = useState('');
  const [newIsActive, setNewIsActive] = useState(true);

  const [togglingArchiveId, setTogglingArchiveId] = useState<string | null>(null);
  const [warehousesExpanded, setWarehousesExpanded] = useState(false);

  useEffect(() => {
    if (!requisitesTarget) return;
    setReqDisplayName(requisitesTarget.name);
    setReqAddress(requisitesTarget.address);
    setReqPhone(requisitesTarget.phone);
  }, [requisitesTarget]);

  const locations = allLocations.locations;
  const activeLocationsCount = useMemo(
    () => locations.filter((loc) => !loc.isArchived).length,
    [locations],
  );
  const archivedLocationsCount = locations.length - activeLocationsCount;

  const visibleWarehousesCount = useMemo(
    () =>
      warehouses.filter(
        (w) =>
          w.isActive &&
          !allLocations.archivedIdsSet.has(w.id) &&
          (!w.pointId || !allLocations.archivedIdsSet.has(w.pointId)),
      ).length,
    [warehouses, allLocations.archivedIdsSet],
  );

  if (!perms.canManageSettings) {
    return null;
  }

  const handleRefreshAll = async () => {
    await Promise.allSettled([allLocations.refetch(), settingsPointsQuery.refetch()]);
  };

  const handleMakeDefault = (loc: ManagedLocationPoint) => {
    setDefaultLocationInConfig(loc.id);
    onSelectStore(loc.id);
    notifications.show({
      color: 'teal',
      title: 'Основная точка назначена',
      message: `«${loc.name}» выбрана точкой по умолчанию на этом рабочем месте.`,
    });
  };

  const handleTogglePointArchive = async (loc: ManagedLocationPoint) => {
    const nextArchived = !loc.isArchived;

    if (nextArchived && activeLocationsCount <= 1) {
      notifications.show({
        color: 'orange',
        title: 'Действие заблокировано',
        message: 'Нельзя отправить в архив последнюю оставшуюся активную точку.',
      });
      return;
    }

    setTogglingArchiveId(loc.id);
    try {
      // 1. Мгновенный клиентский слой фильтрации (crm_locations_config_v1)
      setLocationArchivedInConfig(loc.id, nextArchived);
      if (loc.cashWh) {
        setLocationArchivedInConfig(loc.cashWh, nextArchived);
      }
      if (loc.serviceWh) {
        setLocationArchivedInConfig(loc.serviceWh, nextArchived);
      }

      // Если текущая выбранная в шапке точка отправлена в архив — сразу переключаем на основную / первую активную
      if (nextArchived && selectedStoreId === loc.id) {
        const remaining = locations.filter((item) => !item.isArchived && item.id !== loc.id);
        const fallback = remaining.find((item) => item.isDefault) ?? remaining[0];
        if (fallback) {
          onSelectStore(fallback.id);
        }
      }

      // 2. Приоритетная синхронизация флага is_active в БД (если не заблокировано single_shop или триггером остатков)
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      if (isOnline && !loc.singleShop) {
        const { error } = await supabase
          .from('points')
          .update({ is_active: !nextArchived })
          .eq('id', loc.id);

        if (!error) {
          await Promise.allSettled([
            queryClient.invalidateQueries({ queryKey: ['stores'] }),
            queryClient.invalidateQueries({ queryKey: ['settings', 'points'] }),
          ]);
        }
      }

      notifications.show({
        color: nextArchived ? 'gray' : 'teal',
        title: nextArchived ? 'Точка отправлена в архив' : 'Точка возвращена из архива',
        message: nextArchived
          ? `«${loc.name}» скрыта из кассы, склада, приёмки, смен, ремонтов, предзаказов и аналитики.`
          : `«${loc.name}» снова доступна во всех рабочих разделах CRM.`,
      });
    } finally {
      setTogglingArchiveId(null);
    }
  };

  const handleToggleWarehouseArchive = (wh: WarehouseRecord) => {
    const isArchived = allLocations.archivedIdsSet.has(wh.id);
    setLocationArchivedInConfig(wh.id, !isArchived);
    notifications.show({
      color: !isArchived ? 'gray' : 'teal',
      title: !isArchived ? 'Склад скрыт в архив' : 'Склад возвращён из архива',
      message: !isArchived
        ? `Склад «${wh.name}» скрыт из фильтров склада, приёмки и инвентаризации.`
        : `Склад «${wh.name}» снова отображается в рабочих списках.`,
    });
  };

  const handleSaveRequisites = async () => {
    if (!requisitesTarget) return;
    const cleanName = reqDisplayName.trim();
    if (!cleanName) {
      notifications.show({
        color: 'red',
        title: 'Укажите название точки',
        message: 'Название торговой точки не может быть пустым.',
      });
      return;
    }

    setSavingRequisites(true);
    try {
      const cleanAddress = reqAddress.trim();
      const cleanPhone = reqPhone.trim();

      // 1. Сохраняем локальные реквизиты в crm_locations_config_v1 (мгновенно для pdfme, чеков и Telegram)
      setLocationOverrideInConfig(requisitesTarget.id, {
        displayName: cleanName,
        address: cleanAddress,
        phone: cleanPhone,
      });

      // 2. Если есть сеть и запись в БД — синхронизируем реквизиты на сервере
      const existingSettingsPt = settingsPointsMap.get(requisitesTarget.id);
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      if (isOnline && existingSettingsPt) {
        try {
          await updatePointMutation.mutateAsync({
            id: requisitesTarget.id,
            existing: existingSettingsPt,
            input: {
              name: cleanName,
              address: cleanAddress,
              phone: cleanPhone,
              patentNo: existingSettingsPt.patentNo,
              evotorStoreId: existingSettingsPt.evotorStoreId,
              cashWh: existingSettingsPt.cashWh,
              serviceWh: existingSettingsPt.serviceWh,
              isActive: existingSettingsPt.isActive,
            },
          });
        } catch {
          // Локальные реквизиты уже применены даже при ограничении БД
        }
      }

      notifications.show({
        color: 'teal',
        title: 'Реквизиты точки сохранены',
        message: `Название, адрес и телефон «${cleanName}» обновлены для чеков, ценников pdfme и постов Telegram.`,
      });
      setRequisitesTarget(null);
    } finally {
      setSavingRequisites(false);
    }
  };

  const handleResetLocalOverride = () => {
    if (!requisitesTarget) return;
    setLocationOverrideInConfig(requisitesTarget.id, null);
    notifications.show({
      color: 'blue',
      title: 'Локальное переопределение сброшено',
      message: `Возвращены исходные реквизиты из базы данных для «${requisitesTarget.rawName}».`,
    });
    setRequisitesTarget(null);
  };

  const handleCreateNewPoint = async () => {
    const cleanName = newName.trim();
    if (!cleanName) {
      notifications.show({
        color: 'red',
        title: 'Введите название точки',
        message: 'Например: ТЦ Союз, 1 этаж',
      });
      return;
    }

    try {
      await createPointMutation.mutateAsync({
        name: cleanName,
        address: newAddress.trim(),
        phone: newPhone.trim(),
        patentNo: newPatentNo.trim(),
        evotorStoreId: '',
        isActive: newIsActive,
      });
      await allLocations.refetch();
      setCreateModalOpen(false);
      setNewName('');
      setNewAddress('');
      setNewPhone('');
      setNewPatentNo('');
      setNewIsActive(true);
      notifications.show({
        color: 'teal',
        title: 'Торговая точка создана',
        message: `Точка «${cleanName}» и привязанные склады кассы и сервиса добавлены.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось создать точку',
        message: err instanceof Error ? err.message : 'Проверьте соединение с сервером',
      });
    }
  };

  const renderActionButtons = (loc: ManagedLocationPoint, fullWidthMobile = false) => {
    const isLastActive = !loc.isArchived && activeLocationsCount <= 1;

    return (
      <Group gap={6} wrap="wrap" grow={fullWidthMobile}>
        <Tooltip
          label={
            loc.isDefault
              ? 'Эта точка уже выбрана основной'
              : loc.isArchived
                ? 'Сначала верните точку из архива'
                : 'Сделать основной точкой по умолчанию'
          }
          withArrow
        >
          <Box component="span" style={{ display: 'inline-flex' }}>
            <Button
              size="xs"
              variant={loc.isDefault ? 'filled' : 'light'}
              color="yellow"
              disabled={loc.isDefault || loc.isArchived}
              leftSection={<Star size={13} />}
              fullWidth={fullWidthMobile}
              onClick={() => handleMakeDefault(loc)}
            >
              {loc.isDefault ? 'Основная' : 'Сделать основной'}
            </Button>
          </Box>
        </Tooltip>

        <Button
          size="xs"
          variant="default"
          leftSection={<Edit3 size={13} />}
          fullWidth={fullWidthMobile}
          onClick={() => setRequisitesTarget(loc)}
        >
          Реквизиты
        </Button>

        <Tooltip
          disabled={!isLastActive}
          label="Нельзя отправить в архив последнюю оставшуюся активную точку"
          withArrow
        >
          <Box component="span" style={{ display: 'inline-flex' }}>
            <Button
              size="xs"
              variant={loc.isArchived ? 'light' : 'subtle'}
              color={loc.isArchived ? 'teal' : 'gray'}
              loading={togglingArchiveId === loc.id}
              disabled={isLastActive}
              leftSection={
                loc.isArchived ? <ArchiveRestore size={14} /> : <Archive size={14} />
              }
              fullWidth={fullWidthMobile}
              onClick={() => void handleTogglePointArchive(loc)}
            >
              {loc.isArchived ? 'Вернуть из архива' : 'В архив (скрыть)'}
            </Button>
          </Box>
        </Tooltip>
      </Group>
    );
  };

  return (
    <RequirePermission permission="canManageSettings">
      <Stack gap="md">
        {/* 1. Сводные карточки */}
        <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }} spacing="sm">
          <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
            <Text size="xs" c="dimmed" fw={600}>
              Активные точки
            </Text>
            <Text fw={700} size="xl" c="teal.7" mt={4} className="tabular-nums">
              {activeLocationsCount}
            </Text>
            <Text size="xs" c="dimmed" mt={2} className="tabular-nums">
              Всего в базе: {locations.length}
            </Text>
          </Paper>

          <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
            <Text size="xs" c="dimmed" fw={600}>
              В архиве / скрыто
            </Text>
            <Text fw={700} size="xl" c="gray.7" mt={4} className="tabular-nums">
              {archivedLocationsCount}
            </Text>
            <Text size="xs" c="dimmed" mt={2}>
              Исключены из кассы, склада и KPI
            </Text>
          </Paper>

          <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
            <Text size="xs" c="dimmed" fw={600}>
              Видимых складов
            </Text>
            <Text fw={700} size="xl" c="blue.7" mt={4} className="tabular-nums">
              {visibleWarehousesCount}
            </Text>
            <Text size="xs" c="dimmed" mt={2} className="tabular-nums">
              Всего складов в БД: {warehouses.length}
            </Text>
          </Paper>

          <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
            <Text size="xs" c="dimmed" fw={600}>
              Основная точка
            </Text>
            <Text fw={700} size="sm" mt={6} lineClamp={1}>
              {locations.find((l) => l.isDefault)?.name || 'Не выбрана'}
            </Text>
            <Text size="xs" c="dimmed" mt={4}>
              {isSingleShop ? 'Режим единого магазина' : 'Мультиточечная сеть'}
            </Text>
          </Paper>
        </SimpleGrid>

        {/* 2. Шапка управления точками */}
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box style={{ minWidth: 0 }}>
              <Group gap="xs" align="center" wrap="wrap">
                <Building2 size={18} color="#2563EB" />
                <Text fw={700} size="md">
                  Точки и склады
                </Text>
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Отправьте тестовые точки или склады в архив, чтобы мгновенно скрыть их из POS-кассы,
                приёмки, фильтров склада, смен, ремонтов, предзаказов и расчёта общей выручки.
              </Text>
            </Box>

            <Group gap="xs" wrap="wrap" style={{ width: isMobile ? '100%' : 'auto' }}>
              <Button
                variant="default"
                size="xs"
                className="crm-touch-btn"
                leftSection={<RefreshCw size={14} />}
                loading={allLocations.isFetching || settingsPointsQuery.isFetching}
                onClick={() => void handleRefreshAll()}
              >
                Обновить
              </Button>

              <Tooltip
                disabled={!isSingleShop}
                label="В БД включён режим single_shop — создание новых филиалов ограничено"
                withArrow
              >
                <Box component="span" style={{ display: 'inline-flex', flex: isMobile ? 1 : undefined }}>
                  <Button
                    size="xs"
                    color="blue"
                    fullWidth={isMobile}
                    className="crm-touch-btn"
                    leftSection={<Plus size={15} />}
                    disabled={isSingleShop}
                    onClick={() => setCreateModalOpen(true)}
                  >
                    + Добавить точку
                  </Button>
                </Box>
              </Tooltip>
            </Group>
          </Group>
        </Paper>

        {allLocations.isError && (
          <Alert color="red" variant="light" icon={<AlertCircle size={16} />} title="Ошибка загрузки точек">
            {allLocations.error instanceof Error
              ? allLocations.error.message
              : 'Не удалось загрузить список точек'}
          </Alert>
        )}

        {/* 3. Список всех точек: карточки на мобильном, таблица на десктопе */}
        {allLocations.isLoading ? (
          <Paper p="xl" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
            <Group justify="center" gap="sm">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                Загрузка точек и складов…
              </Text>
            </Group>
          </Paper>
        ) : isMobile ? (
          <Stack gap="sm">
            {locations.map((loc) => {
              const ext = settingsPointsMap.get(loc.id);
              return (
                <Paper
                  key={loc.id}
                  p="md"
                  style={{
                    border: loc.isDefault ? '1px solid #2563EB' : '1px solid #E2E8F0',
                    backgroundColor: loc.isArchived ? '#F8FAFC' : '#FFFFFF',
                    opacity: loc.isArchived ? 0.86 : 1,
                  }}
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} align="center" wrap="wrap">
                          <Text fw={700} size="sm">
                            {loc.name}
                          </Text>
                          {loc.isDefault && (
                            <Badge
                              size="xs"
                              color="yellow"
                              variant="light"
                              leftSection={<Star size={10} />}
                            >
                              Основная
                            </Badge>
                          )}
                          <Badge
                            size="xs"
                            color={loc.isArchived ? 'gray' : 'teal'}
                            variant="light"
                          >
                            {loc.isArchived ? 'В архиве / Скрыта' : 'Активна'}
                          </Badge>
                        </Group>

                        <Group gap={4} mt={4} align="center">
                          <Text size="11px" c="dimmed" className="mono-imei">
                            ID: {loc.id.slice(0, 8)}…
                          </Text>
                          <CopyButton value={loc.id} timeout={1500}>
                            {({ copied, copy }) => (
                              <ActionIcon
                                size="xs"
                                variant="subtle"
                                color={copied ? 'teal' : 'gray'}
                                onClick={copy}
                                aria-label="Копировать ID точки"
                              >
                                {copied ? <Check size={11} /> : <Copy size={11} />}
                              </ActionIcon>
                            )}
                          </CopyButton>
                        </Group>
                      </Box>
                    </Group>

                    <Stack gap={3}>
                      <Group gap={6} wrap="nowrap" align="flex-start">
                        <MapPin size={13} color="#64748B" style={{ marginTop: 2, flexShrink: 0 }} />
                        <Text size="xs" c={loc.address ? undefined : 'dimmed'}>
                          {loc.address || 'Адрес не указан'}
                        </Text>
                      </Group>
                      <Group gap={6} wrap="nowrap">
                        <Phone size={13} color="#64748B" style={{ flexShrink: 0 }} />
                        <Text size="xs" c={loc.phone ? undefined : 'dimmed'} className="tabular-nums">
                          {loc.phone ? formatPhoneDisplay(loc.phone) : 'Телефон не указан'}
                        </Text>
                      </Group>
                      {ext && (
                        <Group gap={6} wrap="wrap" mt={2}>
                          <Badge size="xs" variant="outline" color="blue">
                            POS: {ext.cashWhName}
                          </Badge>
                          <Badge size="xs" variant="outline" color="indigo">
                            СЦ: {ext.serviceWhName}
                          </Badge>
                        </Group>
                      )}
                    </Stack>

                    <Divider color="#E2E8F0" />

                    {renderActionButtons(loc, true)}
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        ) : (
          <Paper p={0} style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF', overflow: 'hidden' }}>
            <Box style={{ overflowX: 'auto' }}>
              <Table verticalSpacing="sm" horizontalSpacing="md" highlightOnHover>
                <Table.Thead style={{ backgroundColor: '#F8FAFC' }}>
                  <Table.Tr>
                    <Table.Th>Название и склады</Table.Th>
                    <Table.Th>ID точки</Table.Th>
                    <Table.Th>Адрес и телефон</Table.Th>
                    <Table.Th>Статус</Table.Th>
                    <Table.Th style={{ textAlign: 'right' }}>Быстрые действия</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {locations.map((loc) => {
                    const ext = settingsPointsMap.get(loc.id);
                    return (
                      <Table.Tr
                        key={loc.id}
                        style={{
                          backgroundColor: loc.isArchived ? '#F8FAFC' : undefined,
                          opacity: loc.isArchived ? 0.85 : 1,
                        }}
                      >
                        <Table.Td>
                          <Stack gap={3}>
                            <Group gap={6} align="center" wrap="wrap">
                              <Text fw={700} size="sm">
                                {loc.name}
                              </Text>
                              {loc.isDefault && (
                                <Badge
                                  size="xs"
                                  color="yellow"
                                  variant="light"
                                  leftSection={<Star size={10} />}
                                >
                                  Основная
                                </Badge>
                              )}
                              {loc.hasOverride && (
                                <Badge size="xs" color="blue" variant="outline">
                                  Свои реквизиты
                                </Badge>
                              )}
                            </Group>
                            {loc.name !== loc.rawName && (
                              <Text size="11px" c="dimmed">
                                В БД: {loc.rawName}
                              </Text>
                            )}
                            {ext && (
                              <Group gap={6} wrap="wrap">
                                <Text size="11px" c="dimmed">
                                  Касса: <b>{ext.cashWhName}</b> · Сервис: <b>{ext.serviceWhName}</b>
                                </Text>
                              </Group>
                            )}
                          </Stack>
                        </Table.Td>

                        <Table.Td>
                          <Group gap={4} wrap="nowrap">
                            <Text size="xs" c="dimmed" className="mono-imei">
                              {loc.id.slice(0, 8)}…
                            </Text>
                            <CopyButton value={loc.id} timeout={1500}>
                              {({ copied, copy }) => (
                                <Tooltip
                                  label={
                                    copied
                                      ? 'UUID скопирован'
                                      : `Копировать полный UUID (${loc.id})`
                                  }
                                  withArrow
                                >
                                  <ActionIcon
                                    size="xs"
                                    variant="subtle"
                                    color={copied ? 'teal' : 'gray'}
                                    onClick={copy}
                                    aria-label="Копировать UUID точки"
                                  >
                                    {copied ? <Check size={12} /> : <Copy size={12} />}
                                  </ActionIcon>
                                </Tooltip>
                              )}
                            </CopyButton>
                          </Group>
                        </Table.Td>

                        <Table.Td>
                          <Stack gap={2}>
                            <Text size="xs" c={loc.address ? undefined : 'dimmed'} lineClamp={1}>
                              {loc.address || 'Адрес не указан'}
                            </Text>
                            <Text
                              size="xs"
                              c="dimmed"
                              className="tabular-nums"
                            >
                              {loc.phone ? formatPhoneDisplay(loc.phone) : 'Телефон не указан'}
                            </Text>
                          </Stack>
                        </Table.Td>

                        <Table.Td>
                          <Badge
                            size="sm"
                            color={loc.isArchived ? 'gray' : 'teal'}
                            variant="light"
                          >
                            {loc.isArchived ? 'В архиве / Скрыта' : 'Активна'}
                          </Badge>
                        </Table.Td>

                        <Table.Td>
                          <Group justify="flex-end" gap={6} wrap="nowrap">
                            {renderActionButtons(loc, false)}
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Box>
          </Paper>
        )}

        {/* 4. Управление отдельными складами контура */}
        {warehouses.length > 0 && (
          <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
            <Stack gap="sm">
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Group gap="xs" align="center">
                  <ThemeIcon size={28} radius="md" color="indigo" variant="light">
                    <Warehouse size={15} />
                  </ThemeIcon>
                  <Box>
                    <Text fw={600} size="sm">
                      Все склады в базе данных ({warehouses.length})
                    </Text>
                    <Text size="11px" c="dimmed">
                      При архивации точки её склады скрываются автоматически; здесь можно скрыть
                      отдельный неиспользуемый или тестовый склад.
                    </Text>
                  </Box>
                </Group>

                <Button
                  size="xs"
                  variant="subtle"
                  color="gray"
                  rightSection={
                    warehousesExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                  }
                  onClick={() => setWarehousesExpanded((prev) => !prev)}
                >
                  {warehousesExpanded ? 'Свернуть склады' : 'Показать список складов'}
                </Button>
              </Group>

              <Collapse in={warehousesExpanded}>
                <Divider color="#E2E8F0" mb="sm" />
                <Stack gap="xs">
                  {warehouses.map((wh) => {
                    const whHidden =
                      !wh.isActive ||
                      allLocations.archivedIdsSet.has(wh.id) ||
                      Boolean(wh.pointId && allLocations.archivedIdsSet.has(wh.pointId));
                    const parentArchived = Boolean(
                      wh.pointId &&
                        locations.find((l) => l.id === wh.pointId)?.isArchived,
                    );

                    return (
                      <Paper
                        key={wh.id}
                        p="xs"
                        style={{
                          border: '1px solid #E2E8F0',
                          backgroundColor: whHidden ? '#F8FAFC' : '#FFFFFF',
                        }}
                      >
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                          <Box style={{ minWidth: 0 }}>
                            <Group gap={6} align="center" wrap="wrap">
                              <Text size="xs" fw={700}>
                                {wh.name}
                              </Text>
                              <Badge size="xs" variant="outline" color="gray">
                                {wh.pointName}
                              </Badge>
                              <Badge
                                size="xs"
                                variant="light"
                                color={whHidden ? 'gray' : 'teal'}
                              >
                                {whHidden ? 'В архиве / Скрыт' : 'Активен'}
                              </Badge>
                            </Group>
                            <Group gap={4} mt={2}>
                              <Text size="11px" c="dimmed" className="mono-imei">
                                ID: {wh.id}
                              </Text>
                              <CopyButton value={wh.id} timeout={1500}>
                                {({ copied, copy }) => (
                                  <ActionIcon
                                    size="xs"
                                    variant="subtle"
                                    color={copied ? 'teal' : 'gray'}
                                    onClick={copy}
                                    aria-label="Копировать ID склада"
                                  >
                                    {copied ? <Check size={11} /> : <Copy size={11} />}
                                  </ActionIcon>
                                )}
                              </CopyButton>
                            </Group>
                          </Box>

                          <Tooltip
                            disabled={!parentArchived}
                            label="Склад скрыт вместе с архивной точкой. Верните точку из архива."
                            withArrow
                          >
                            <Box component="span" style={{ display: 'inline-flex' }}>
                              <Button
                                size="compact-xs"
                                variant="default"
                                disabled={parentArchived || !wh.isActive}
                                leftSection={
                                  allLocations.archivedIdsSet.has(wh.id) ? (
                                    <ArchiveRestore size={12} />
                                  ) : (
                                    <Archive size={12} />
                                  )
                                }
                                onClick={() => handleToggleWarehouseArchive(wh)}
                              >
                                {allLocations.archivedIdsSet.has(wh.id)
                                  ? 'Вернуть склад'
                                  : 'В архив'}
                              </Button>
                            </Box>
                          </Tooltip>
                        </Group>
                      </Paper>
                    );
                  })}
                </Stack>
              </Collapse>
            </Stack>
          </Paper>
        )}

        {/* Модалка редактирования реквизитов точки */}
        <Modal
      closeOnClickOutside={false}
          opened={Boolean(requisitesTarget)}
          onClose={() => {
            if (!savingRequisites) setRequisitesTarget(null);
          }}
          fullScreen={isMobile}
          centered
          size="md"
          title={
            <Text fw={700} size="md">
              Реквизиты точки «{requisitesTarget?.name ?? ''}»
            </Text>
          }
        >
          {requisitesTarget && (
            <Stack gap="sm">
              <Alert color="blue" variant="light" icon={<Info size={16} />}>
                <Text size="xs">
                  Указанные название, адрес и телефон автоматически подставляются в ценники{' '}
                  <b>pdfme</b>, кассовые чеки, гарантийные талоны и посты <b>Telegram</b>.
                </Text>
              </Alert>

              <TextInput
                label="Отображаемое название точки"
                placeholder="Например: iCase · ТЦ Союз"
                withAsterisk
                value={reqDisplayName}
                onChange={(e) => setReqDisplayName(e.currentTarget.value)}
              />

              <TextInput
                label="Адрес точки"
                placeholder="г. Дзержинск, пр. Циолковского, 76А, 1 этаж"
                value={reqAddress}
                onChange={(e) => setReqAddress(e.currentTarget.value)}
              />

              <TextInput
                label="Телефон точки"
                placeholder="+7 (986) 152-52-52"
                value={reqPhone}
                onChange={(e) => setReqPhone(e.currentTarget.value)}
              />

              <Group justify="space-between" wrap="wrap" gap="xs" mt="xs">
                {requisitesTarget.hasOverride ? (
                  <Button
                    variant="subtle"
                    color="gray"
                    size="xs"
                    leftSection={<RotateCcw size={14} />}
                    disabled={savingRequisites}
                    onClick={handleResetLocalOverride}
                  >
                    Сбросить к значениям БД
                  </Button>
                ) : (
                  <span />
                )}

                <Group gap="xs" grow={isMobile} style={{ flex: isMobile ? '1 1 100%' : undefined }} className="crm-sticky-modal-footer">
                  <Button
                    variant="default"
                    disabled={savingRequisites}
                    onClick={() => setRequisitesTarget(null)}
                  >
                    Отмена
                  </Button>
                  <Button
                    color="blue"
                    loading={savingRequisites}
                    onClick={() => void handleSaveRequisites()}
                  >
                    Сохранить реквизиты
                  </Button>
                </Group>
              </Group>
            </Stack>
          )}
        </Modal>

        {/* Модалка создания новой торговой точки (+ Добавить точку) */}
        <Modal
      closeOnClickOutside={false}
          opened={createModalOpen}
          onClose={() => {
            if (!createPointMutation.isPending) setCreateModalOpen(false);
          }}
          fullScreen={isMobile}
          centered
          size="md"
          title={
            <Text fw={700} size="md">
              Новая торговая точка
            </Text>
          }
        >
          <Stack gap="sm">
            <Alert color="blue" variant="light" icon={<Info size={16} />}>
              <Text size="xs">
                Сервер автоматически создаст и привяжет к точке два склада:{' '}
                <b>основной склад кассы (POS)</b> и <b>изолированный склад сервиса</b>.
              </Text>
            </Alert>

            <TextInput
              label="Название точки"
              placeholder="Например: ТЦ Кристалл, 1 этаж"
              withAsterisk
              value={newName}
              onChange={(e) => setNewName(e.currentTarget.value)}
            />

            <TextInput
              label="Адрес"
              placeholder="г. Дзержинск, пр. Циолковского, 61"
              value={newAddress}
              onChange={(e) => setNewAddress(e.currentTarget.value)}
            />

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <TextInput
                label="Телефон"
                placeholder="+7 (986) 152-52-52"
                value={newPhone}
                onChange={(e) => setNewPhone(e.currentTarget.value)}
              />
              <TextInput
                label="Номер патента / ККТ (опционально)"
                placeholder="Для печатных актов"
                value={newPatentNo}
                onChange={(e) => setNewPatentNo(e.currentTarget.value)}
              />
            </SimpleGrid>

            <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
              <Switch
                checked={newIsActive}
                onChange={(e) => setNewIsActive(e.currentTarget.checked)}
                label="Сразу сделать точку активной"
              />
            </Paper>

            <Group justify="flex-end" grow={isMobile} gap="xs" className="crm-sticky-modal-footer">
              <Button
                variant="default"
                disabled={createPointMutation.isPending}
                onClick={() => setCreateModalOpen(false)}
              >
                Отмена
              </Button>
              <Button
                color="blue"
                loading={createPointMutation.isPending}
                leftSection={<Plus size={15} />}
                onClick={() => void handleCreateNewPoint()}
              >
                Создать точку
              </Button>
            </Group>
          </Stack>
        </Modal>
      </Stack>
    </RequirePermission>
  );
}
