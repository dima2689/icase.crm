import { useMemo, useState } from 'react';
import { SafeSelect } from '../../core/ui';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { Pencil, Pin, Plus, Search, Trash2, Wrench, X } from 'lucide-react';
import type { StaffProfile } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney } from '../../utils/format';
import { ServicesManagerModal } from './ServicesManagerModal';
import {
  SERVICE_CATEGORIES,
  SERVICE_SCOPE_LABELS,
  useServicesCatalog,
  type ServiceItem,
  type ServiceScope,
} from '../../services/servicesCatalog';

export interface StockServicesPanelProps {
  staff: StaffProfile;
}

const CATEGORY_COLORS: Record<string, string> = {
  'Плёнки и стёкла': 'blue',
  'Настройка и ПО': 'violet',
  'Ремонт и диагностика': 'orange',
  'Прочее': 'gray',
};

const SCOPE_COLORS: Record<ServiceScope, string> = {
  pos: 'teal',
  repair: 'orange',
  both: 'indigo',
};

export function StockServicesPanel({ staff }: StockServicesPanelProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const canManage = perms.canViewCostPrice || perms.canManageSettings;
  const showCost = perms.canViewCostPrice;

  const { services, upsertService, deleteService } = useServicesCatalog();
  const [search, setSearch] = usePersistedState<string>('crm_page_stock_services_search', '');
  const [debouncedServiceSearch] = useDebouncedValue(search, 160);
  const [instantServiceSearch, setInstantServiceSearch] = useState<string | null>(null);
  const effectiveServiceSearch =
    search === ''
      ? ''
      : instantServiceSearch !== null && instantServiceSearch === search
        ? instantServiceSearch
        : debouncedServiceSearch;
  const [categoryFilter, setCategoryFilter] = usePersistedState<string>('crm_page_stock_services_category', 'all');
  const [scopeFilter, setScopeFilter] = usePersistedState<string>('crm_page_stock_services_scope', 'all');
  const [modalOpened, setModalOpened] = useState(false);
  const [editingService, setEditingService] = useState<ServiceItem | null>(null);

  const [visibleServicesCount, setVisibleServicesCount] = useState(60);
  const filteredServices = useMemo(() => {
    const q = effectiveServiceSearch.trim().toLowerCase();
    return services.filter((svc) => {
      if (!canManage && !svc.isActive) return false;
      if (categoryFilter !== 'all' && svc.category !== categoryFilter) return false;
      if (scopeFilter === 'pos' && svc.scope !== 'pos' && svc.scope !== 'both') return false;
      if (scopeFilter === 'repair' && svc.scope !== 'repair' && svc.scope !== 'both') return false;
      if (!q) return true;
      return (
        svc.name.toLowerCase().includes(q) ||
        svc.category.toLowerCase().includes(q) ||
        (svc.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [services, effectiveServiceSearch, categoryFilter, scopeFilter, canManage]);

  const handleOpenCreate = () => {
    setEditingService(null);
    setModalOpened(true);
  };

  const handleOpenEdit = (svc: ServiceItem) => {
    setEditingService(svc);
    setModalOpened(true);
  };

  const handleTogglePin = (svc: ServiceItem) => {
    if (!canManage) return;
    upsertService({
      ...svc,
      isPinned: !svc.isPinned,
    });
    notifications.show({
      color: 'blue',
      title: !svc.isPinned ? 'Закреплено в быстром доступе POS' : 'Откреплено из быстрого доступа POS',
      message: svc.name,
      autoClose: 1600,
    });
  };

  const handleDelete = (svc: ServiceItem) => {
    if (!canManage) return;
    deleteService(svc.id);
    notifications.show({
      color: 'gray',
      title: 'Услуга удалена',
      message: svc.name,
    });
  };

  const categoryFilterData = [
    { value: 'all', label: 'Все категории' },
    ...SERVICE_CATEGORIES.map((c) => ({ value: String(c), label: String(c) })),
  ];

  return (
    <Stack gap="md">
      <Paper
        p="md"
        withBorder
        radius="md"
        style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
      >
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box>
              <Group gap="xs" align="center">
                <Wrench size={18} color="#2563EB" />
                <Text fw={700} size="md">
                  Справочник услуг магазина и сервиса
                </Text>
                <Badge variant="light" color="blue" className="tabular-nums">
                  {filteredServices.length} поз.
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Единый прайс работ для быстрого добавления в POS-кассу (в 1 касание) и заказы на ремонт
              </Text>
            </Box>

            {canManage && (
              <Button
                color="blue"
                size={isMobile ? 'md' : 'sm'}
                style={{ width: isMobile ? '100%' : 'auto' }}
                leftSection={<Plus size={16} />}
                onClick={handleOpenCreate}
              >
                Добавить услугу
              </Button>
            )}
          </Group>

          <Group gap="sm" wrap="wrap" align="center">
            <TextInput
              placeholder="Поиск услуги по названию или описанию..."
              size="sm"
              style={{ flex: '1 1 240px', minWidth: 0 }}
              leftSection={<Search size={15} />}
              rightSection={
                search ? (
                  <ActionIcon size="sm" variant="subtle" onClick={() => setSearch('')}>
                    <X size={14} />
                  </ActionIcon>
                ) : undefined
              }
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setInstantServiceSearch(e.currentTarget.value);
                }
              }}
            />

            {isMobile ? (
              <SafeSelect
                size="sm"
                style={{ width: '100%' }}
                allowDeselect={false}
                data={categoryFilterData}
                value={categoryFilter}
                onChange={(v) => setCategoryFilter(v || 'all')}
              />
            ) : (
              <SegmentedControl
                size="sm"
                radius="md"
                value={categoryFilter}
                onChange={setCategoryFilter}
                data={categoryFilterData}
              />
            )}

            <SegmentedControl
              size="sm"
              radius="md"
              value={scopeFilter}
              onChange={setScopeFilter}
              data={[
                { value: 'all', label: 'Все модули' },
                { value: 'pos', label: 'Касса' },
                { value: 'repair', label: 'Ремонты' },
              ]}
            />
          </Group>
        </Stack>
      </Paper>

      {filteredServices.length === 0 ? (
        <Paper
          p="xl"
          withBorder
          radius="md"
          style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
        >
          <Stack align="center" gap="xs">
            <Wrench size={32} color="#94A3B8" />
            <Text fw={600} size="sm">
              По текущему фильтру услуги не найдены
            </Text>
            {(search || categoryFilter !== 'all') && (
              <Button
                size="xs"
                variant="light"
                onClick={() => {
                  setSearch('');
                  setCategoryFilter('all');
                }}
              >
                Сбросить фильтр
              </Button>
            )}
          </Stack>
        </Paper>
      ) : isMobile ? (
        <Stack gap="sm">
          {filteredServices.slice(0, visibleServicesCount).map((svc) => (
            <Paper
              key={svc.id}
              p="md"
              withBorder
              radius="md"
              style={{
                borderColor: '#E2E8F0',
                backgroundColor: svc.isActive ? '#FFFFFF' : '#F8FAFC',
                opacity: svc.isActive ? 1 : 0.72,
              }}
            >
              <Stack gap="xs">
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                  <Box style={{ minWidth: 0, flex: 1 }}>
                    <Text fw={700} size="sm">
                      {svc.name}
                    </Text>
                    {svc.description && (
                      <Text size="xs" c="dimmed" mt={2}>
                        {svc.description}
                      </Text>
                    )}
                  </Box>
                  <Text fw={700} size="sm" c={svc.price === 0 ? 'teal.7' : 'dark'} className="tabular-nums">
                    {svc.price === 0 ? '0 ₽ · Подарок' : formatMoney(svc.price)}
                  </Text>
                </Group>

                <Group gap={6} wrap="wrap">
                  <Badge size="xs" variant="light" color={CATEGORY_COLORS[svc.category] || 'gray'}>
                    {svc.category}
                  </Badge>
                  <Badge size="xs" variant="outline" color={SCOPE_COLORS[svc.scope] || 'gray'}>
                    {SERVICE_SCOPE_LABELS[svc.scope]}
                  </Badge>
                  {svc.isPinned && (
                    <Badge size="xs" variant="light" color="blue">
                      Быстрый чипс POS
                    </Badge>
                  )}
                  {!svc.isActive && (
                    <Badge size="xs" variant="light" color="gray">
                      Скрыта
                    </Badge>
                  )}
                  {showCost && svc.costPrice != null && svc.costPrice > 0 && (
                    <Badge size="xs" variant="outline" color="gray" className="tabular-nums">
                      Себест.: {formatMoney(svc.costPrice)}
                    </Badge>
                  )}
                </Group>

                {canManage && (
                  <Group gap="xs" grow pt={4}>
                    <Button
                      size="xs"
                      variant="light"
                      color="blue"
                      leftSection={<Pencil size={13} />}
                      onClick={() => handleOpenEdit(svc)}
                    >
                      Редактировать
                    </Button>
                    <Button
                      size="xs"
                      variant={svc.isPinned ? 'filled' : 'default'}
                      color="blue"
                      leftSection={<Pin size={13} />}
                      onClick={() => handleTogglePin(svc)}
                    >
                      {svc.isPinned ? 'В POS' : 'Закрепить'}
                    </Button>
                  </Group>
                )}
              </Stack>
            </Paper>
          ))}
          {filteredServices.length > visibleServicesCount && (
            <Button
              variant="light"
              color="gray"
              size="xs"
              fullWidth
              onClick={() => setVisibleServicesCount((prev) => prev + 60)}
            >
              Показать ещё ({Math.min(60, filteredServices.length - visibleServicesCount)} из{' '}
              {filteredServices.length - visibleServicesCount})
            </Button>
          )}
        </Stack>
      ) : (
        <Paper
          withBorder
          radius="md"
          style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', overflow: 'hidden' }}
        >
          <Table.ScrollContainer minWidth={640}>
          <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md">
            <Table.Thead style={{ backgroundColor: '#F8FAFC' }}>
              <Table.Tr>
                <Table.Th>Услуга</Table.Th>
                <Table.Th>Категория</Table.Th>
                <Table.Th>Область</Table.Th>
                <Table.Th>Цена (₽)</Table.Th>
                {showCost && <Table.Th>Себестоимость</Table.Th>}
                <Table.Th>Быстрый доступ POS</Table.Th>
                <Table.Th>Статус</Table.Th>
                {canManage && <Table.Th ta="right">Действия</Table.Th>}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {filteredServices.slice(0, visibleServicesCount).map((svc) => (
                <Table.Tr key={svc.id} style={{ opacity: svc.isActive ? 1 : 0.65 }}>
                  <Table.Td>
                    <Text size="sm" fw={600}>
                      {svc.name}
                    </Text>
                    {svc.description && (
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {svc.description}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Badge size="sm" variant="light" color={CATEGORY_COLORS[svc.category] || 'gray'}>
                      {svc.category}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Badge size="xs" variant="outline" color={SCOPE_COLORS[svc.scope] || 'gray'}>
                      {SERVICE_SCOPE_LABELS[svc.scope]}
                    </Badge>
                  </Table.Td>
                  <Table.Td className="tabular-nums">
                    {svc.price === 0 ? (
                      <Badge size="sm" variant="light" color="teal">
                        0 ₽ (Подарок)
                      </Badge>
                    ) : (
                      <Text size="sm" fw={700}>
                        {formatMoney(svc.price)}
                      </Text>
                    )}
                  </Table.Td>
                  {showCost && (
                    <Table.Td className="tabular-nums">
                      <Text size="sm" c="dimmed">
                        {svc.costPrice != null ? formatMoney(svc.costPrice) : '—'}
                      </Text>
                    </Table.Td>
                  )}
                  <Table.Td>
                    {canManage ? (
                      <Button
                        size="compact-xs"
                        variant={svc.isPinned ? 'light' : 'subtle'}
                        color={svc.isPinned ? 'blue' : 'gray'}
                        leftSection={<Pin size={12} />}
                        onClick={() => handleTogglePin(svc)}
                      >
                        {svc.isPinned ? 'Закреплена в POS' : 'Закрепить'}
                      </Button>
                    ) : svc.isPinned ? (
                      <Badge size="xs" variant="light" color="blue">
                        В быстром доступе
                      </Badge>
                    ) : (
                      <Text size="xs" c="dimmed">
                        —
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Badge size="xs" variant="light" color={svc.isActive ? 'teal' : 'gray'}>
                      {svc.isActive ? 'Активна' : 'Скрыта'}
                    </Badge>
                  </Table.Td>
                  {canManage && (
                    <Table.Td>
                      <Group gap={4} justify="flex-end" wrap="nowrap">
                        <Tooltip label="Редактировать услугу">
                          <ActionIcon
                            variant="subtle"
                            color="blue"
                            size="sm"
                            aria-label="Редактировать услугу"
                            onClick={() => handleOpenEdit(svc)}
                          >
                            <Pencil size={15} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label="Удалить услугу">
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            size="sm"
                            aria-label="Удалить услугу"
                            onClick={() => handleDelete(svc)}
                          >
                            <Trash2 size={15} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          </Table.ScrollContainer>
          {filteredServices.length > visibleServicesCount && (
            <Group justify="center" p="sm" style={{ borderTop: '1px solid #E2E8F0' }}>
              <Button
                variant="light"
                color="blue"
                size="xs"
                onClick={() => setVisibleServicesCount((prev) => prev + 60)}
              >
                Показать ещё ({Math.min(60, filteredServices.length - visibleServicesCount)} из{' '}
                {filteredServices.length - visibleServicesCount})
              </Button>
            </Group>
          )}
        </Paper>
      )}

      {canManage && (
        <ServicesManagerModal
          opened={modalOpened}
          onClose={() => setModalOpened(false)}
          staff={staff}
          editingService={editingService}
        />
      )}
    </Stack>
  );
}
