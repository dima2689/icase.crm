import { useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Popover,
  Stack,
  Switch,
  Text,
} from '@mantine/core';
import { ArrowDown, ArrowUp, Columns3, RotateCcw } from 'lucide-react';
import { useTraineeMode } from '../config/traineeMode';
import {
  useTableColumnsConfig,
  type ConfigurableTableId,
} from '../config/tableColumnsConfig';
import { recordStaffAudit } from '../telemetry/auditLog';

export interface TableColumnsDesignerButtonProps {
  tableId: ConfigurableTableId;
  actorName?: string;
  actorRole?: string;
  hiddenColumnIds?: ReadonlySet<string>;
}

const TABLE_LABELS: Record<ConfigurableTableId, string> = {
  stock: 'Склад',
  repairs: 'Ремонты',
  preorders: 'Предзаказов',
};

export function TableColumnsDesignerButton({
  tableId,
  actorName,
  actorRole,
  hiddenColumnIds,
}: TableColumnsDesignerButtonProps) {
  const { isTraineeMode } = useTraineeMode();
  const { columns, isCustomized, toggleColumn, moveColumn, resetColumns } =
    useTableColumnsConfig(tableId);
  const [opened, setOpened] = useState(false);

  if (isTraineeMode) {
    return null;
  }

  const displayColumns = hiddenColumnIds
    ? columns.filter((c) => !hiddenColumnIds.has(c.id))
    : columns;

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-end"
      withArrow
      shadow="md"
      withinPortal
    >
      <Popover.Target>
        <Button
          type="button"
          size="xs"
          variant={isCustomized ? 'light' : 'default'}
          color={isCustomized ? 'indigo' : 'gray'}
          leftSection={<Columns3 size={14} />}
          data-testid={`table-columns-designer-btn-${tableId}`}
          onClick={() => setOpened((v) => !v)}
        >
          Колонки
          {isCustomized && (
            <Badge size="xs" color="indigo" variant="filled" ml={6}>
              Свой вид
            </Badge>
          )}
        </Button>
      </Popover.Target>

      <Popover.Dropdown p="sm" w={290}>
        <Stack gap={8}>
          <Group justify="space-between" align="center" wrap="nowrap">
            <Text size="xs" fw={700}>
              Колонки таблицы ({TABLE_LABELS[tableId]})
            </Text>
            {isCustomized && (
              <Button
                type="button"
                size="compact-xs"
                variant="subtle"
                color="gray"
                leftSection={<RotateCcw size={11} />}
                data-testid={`table-columns-reset-${tableId}`}
                onClick={() => {
                  resetColumns();
                  recordStaffAudit({
                    actorName,
                    actorRole,
                    category: 'table_layout',
                    summary: `Сброшен порядок колонок таблицы (${TABLE_LABELS[tableId]})`,
                  });
                }}
              >
                Сброс
              </Button>
            )}
          </Group>

          <Divider color="#E2E8F0" />

          <Stack gap={6}>
            {displayColumns.map((col, idx) => {
              const isLastLocked = idx === displayColumns.length - 1 && col.locked;
              const canMoveUp = !isLastLocked && idx > 0;
              const canMoveDown =
                !isLastLocked &&
                idx < displayColumns.length - (displayColumns[displayColumns.length - 1]?.locked ? 2 : 1);

              return (
                <Group
                  key={col.id}
                  justify="space-between"
                  align="center"
                  wrap="nowrap"
                  gap={6}
                >
                  <Box style={{ flex: 1, minWidth: 0 }}>
                    <Switch
                      size="xs"
                      checked={col.visible}
                      disabled={col.locked}
                      data-testid={`table-col-switch-${tableId}-${col.id}`}
                      onChange={(e) => {
                        const nextVis = e.currentTarget.checked;
                        toggleColumn(col.id, nextVis);
                        recordStaffAudit({
                          actorName,
                          actorRole,
                          category: 'table_layout',
                          summary: `${nextVis ? 'Показана' : 'Скрыта'} колонка «${col.label}» (${TABLE_LABELS[tableId]})`,
                        });
                      }}
                      label={
                        <Text size="xs" fw={col.locked ? 600 : 500} lineClamp={1}>
                          {col.label}
                        </Text>
                      }
                    />
                  </Box>

                  <Group gap={2} wrap="nowrap">
                    <ActionIcon
                      type="button"
                      size="xs"
                      variant="subtle"
                      color="gray"
                      disabled={!canMoveUp}
                      aria-label={`Поднять колонку ${col.label}`}
                      data-testid={`table-col-up-${tableId}-${col.id}`}
                      onClick={() => moveColumn(col.id, 'up')}
                    >
                      <ArrowUp size={12} />
                    </ActionIcon>
                    <ActionIcon
                      type="button"
                      size="xs"
                      variant="subtle"
                      color="gray"
                      disabled={!canMoveDown}
                      aria-label={`Опустить колонку ${col.label}`}
                      data-testid={`table-col-down-${tableId}-${col.id}`}
                      onClick={() => moveColumn(col.id, 'down')}
                    >
                      <ArrowDown size={12} />
                    </ActionIcon>
                  </Group>
                </Group>
              );
            })}
          </Stack>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
