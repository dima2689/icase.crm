import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  ScrollArea,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { ClipboardCheck, Search, Trash2, X } from 'lucide-react';
import type { StaffProfile } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  STAFF_AUDIT_CATEGORIES,
  STAFF_AUDIT_CATEGORY_LABELS,
  useStaffAuditLog,
  type StaffAuditCategory,
} from '../../core/telemetry';
import { useResponsive } from '../../hooks/useResponsive';
import { formatDateTime } from '../../utils/format';

const CATEGORY_COLORS: Record<StaffAuditCategory, string> = {
  reprice: 'orange',
  rbac_policy: 'violet',
  module_config: 'blue',
  service_catalog: 'teal',
  cloud_sync: 'indigo',
  table_layout: 'cyan',
  saved_view: 'grape',
};

export interface AuditLogSettingsTabProps {
  staff: StaffProfile;
}

export function AuditLogSettingsTab({ staff }: AuditLogSettingsTabProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const { entries, clearAll } = useStaffAuditLog();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.summary.toLowerCase().includes(q) ||
        entry.actorName.toLowerCase().includes(q) ||
        (entry.details ?? '').toLowerCase().includes(q)
      );
    });
  }, [entries, search, categoryFilter]);

  if (!perms.canManageSettings) {
    return null;
  }

  return (
    <Stack gap="md" data-testid="audit-log-settings-tab">
      <Paper p="md" withBorder radius="md" style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box>
              <Group gap="xs" align="center">
                <ClipboardCheck size={18} color="#2563EB" />
                <Text fw={700} size="md">
                  Журнал действий сотрудников
                </Text>
                <Badge color="blue" variant="light" className="tabular-nums">
                  {filtered.length} зап.
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Фиксация массовых переоценок, изменений матрицы прав ролей, справочника услуг, колонок таблиц и синхронизации касс.
              </Text>
            </Box>

            {perms.isOwner && entries.length > 0 && (
              <Button
                type="button"
                size="xs"
                variant="subtle"
                color="red"
                leftSection={<Trash2 size={14} />}
                data-testid="audit-log-clear-btn"
                onClick={() => {
                  clearAll();
                  notifications.show({
                    color: 'gray',
                    title: 'Журнал очищен',
                    message: 'История локальных записей аудита очищена',
                  });
                }}
              >
                Очистить журнал
              </Button>
            )}
          </Group>

          <Group gap="sm" wrap="wrap" align="center">
            <TextInput
              size="sm"
              style={{ flex: '1 1 240px', minWidth: 0 }}
              placeholder="Поиск по сотруднику или действию…"
              leftSection={<Search size={15} />}
              rightSection={
                search ? (
                  <ActionIcon size="sm" variant="subtle" onClick={() => setSearch('')}>
                    <X size={14} />
                  </ActionIcon>
                ) : null
              }
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
            />

            {!isMobile && (
              <SegmentedControl
                size="xs"
                radius="md"
                value={categoryFilter}
                onChange={setCategoryFilter}
                data={[
                  { value: 'all', label: 'Все' },
                  ...STAFF_AUDIT_CATEGORIES.map((cat) => ({
                    value: cat,
                    label: STAFF_AUDIT_CATEGORY_LABELS[cat],
                  })),
                ]}
              />
            )}
          </Group>
        </Stack>
      </Paper>

      <Paper p={0} withBorder radius="md" style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', overflow: 'hidden' }}>
        {filtered.length === 0 ? (
          <Box p="xl" ta="center">
            <Text size="sm" fw={600}>
              Записей пока нет
            </Text>
            <Text size="xs" c="dimmed" mt={4}>
              Новые действия (переоценка, правки прав доступа, услуг и настроек) появятся здесь автоматически.
            </Text>
          </Box>
        ) : (
          <ScrollArea.Autosize mah={520}>
            <Table verticalSpacing="xs" horizontalSpacing="sm" highlightOnHover>
              <Table.Thead style={{ backgroundColor: '#F8FAFC' }}>
                <Table.Tr>
                  <Table.Th style={{ width: 155 }}>Дата и время</Table.Th>
                  <Table.Th style={{ width: 170 }}>Сотрудник</Table.Th>
                  <Table.Th style={{ width: 150 }}>Категория</Table.Th>
                  <Table.Th>Действие</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {filtered.map((entry) => (
                  <Table.Tr key={entry.id}>
                    <Table.Td>
                      <Text size="xs" c="dimmed" className="tabular-nums">
                        {formatDateTime(entry.timestamp)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600} lineClamp={1}>
                        {entry.actorName}
                      </Text>
                      <Text size="10px" c="dimmed">
                        {entry.actorRole}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge
                        size="xs"
                        variant="light"
                        color={CATEGORY_COLORS[entry.category] ?? 'gray'}
                      >
                        {STAFF_AUDIT_CATEGORY_LABELS[entry.category] ?? entry.category}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={500}>
                        {entry.summary}
                      </Text>
                      {entry.details && (
                        <Text size="11px" c="dimmed" mt={2}>
                          {entry.details}
                        </Text>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
        )}
      </Paper>
    </Stack>
  );
}
