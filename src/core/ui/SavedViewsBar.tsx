import { useState } from 'react';
import {
  ActionIcon,
  Box,
  Button,
  Group,
  Popover,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { Bookmark, Plus, X } from 'lucide-react';
import {
  isSavedViewMatchingFilters,
  useSavedViews,
  type SavedViewFiltersMap,
  type SavedViewRecord,
  type SavedViewScope,
} from '../config/savedViews';
import { useTraineeMode } from '../config/traineeMode';
import { recordStaffAudit } from '../telemetry/auditLog';

export interface SavedViewsBarProps<S extends SavedViewScope> {
  scope: S;
  currentFilters: SavedViewFiltersMap[S];
  onApplyView: (filters: SavedViewFiltersMap[S], view: SavedViewRecord<S>) => void;
  actorName?: string;
  actorRole?: string;
}

const SCOPE_LABELS: Record<SavedViewScope, string> = {
  stock: 'Склад',
  repairs: 'Ремонты',
  preorders: 'Предзаказы',
};

export function SavedViewsBar<S extends SavedViewScope>({
  scope,
  currentFilters,
  onApplyView,
  actorName,
  actorRole,
}: SavedViewsBarProps<S>) {
  const { isTraineeMode } = useTraineeMode();
  const { views, saveView, removeView } = useSavedViews(scope);
  const [popoverOpened, setPopoverOpened] = useState(false);
  const [draftName, setDraftName] = useState('');

  if (isTraineeMode) {
    return null;
  }

  const handleSave = () => {
    const clean = draftName.trim();
    if (!clean) return;
    const created = saveView(clean, currentFilters);
    if (created) {
      recordStaffAudit({
        actorName,
        actorRole,
        category: 'saved_view',
        summary: `Сохранён фильтр-вид «${created.name}» (${SCOPE_LABELS[scope]})`,
      });
    }
    setDraftName('');
    setPopoverOpened(false);
  };

  return (
    <Box className="crm-scroll-strip" data-testid={`saved-views-bar-${scope}`}>
      <Group gap={6} wrap="nowrap" align="center">
        <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }} mr={2}>
          <Bookmark size={13} color="#64748B" />
          <Text size="11px" fw={600} c="dimmed">
            Виды:
          </Text>
        </Group>

        {views.map((view) => {
          const isActive = isSavedViewMatchingFilters(view, currentFilters);
          return (
            <Group
              key={view.id}
              gap={2}
              wrap="nowrap"
              style={{ flexShrink: 0 }}
            >
              <Button
                type="button"
                size="compact-xs"
                radius="xl"
                variant={isActive ? 'filled' : 'default'}
                color={isActive ? 'blue' : 'gray'}
                data-testid={`saved-view-pill-${view.id}`}
                onClick={() => onApplyView(view.filters, view)}
              >
                {view.name}
              </Button>
              {!view.isBuiltin && (
                <Tooltip label={`Удалить вид «${view.name}»`} withArrow>
                  <ActionIcon
                    type="button"
                    size="xs"
                    radius="xl"
                    variant="subtle"
                    color="gray"
                    aria-label={`Удалить вид ${view.name}`}
                    data-testid={`saved-view-delete-${view.id}`}
                    onClick={() => {
                      removeView(view.id);
                      recordStaffAudit({
                        actorName,
                        actorRole,
                        category: 'saved_view',
                        summary: `Удалён пользовательский вид «${view.name}» (${SCOPE_LABELS[scope]})`,
                      });
                    }}
                  >
                    <X size={11} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>
          );
        })}

        <Popover
          opened={popoverOpened}
          onChange={setPopoverOpened}
          position="bottom-start"
          withArrow
          shadow="md"
          withinPortal
        >
          <Popover.Target>
            <Button
              type="button"
              size="compact-xs"
              radius="xl"
              variant="light"
              color="blue"
              style={{ flexShrink: 0 }}
              leftSection={<Plus size={12} />}
              data-testid={`saved-views-add-btn-${scope}`}
              onClick={() => setPopoverOpened((v) => !v)}
            >
              Сохранить вид
            </Button>
          </Popover.Target>
          <Popover.Dropdown p="xs" w={250}>
            <Text size="xs" fw={700} mb={6}>
              Сохранить текущие фильтры
            </Text>
            <TextInput
              size="xs"
              placeholder="Напр.: iPhone 16 Pro в пути"
              value={draftName}
              data-testid={`saved-views-name-input-${scope}`}
              onChange={(e) => setDraftName(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSave();
                }
              }}
            />
            <Group justify="flex-end" gap={6} mt={8}>
              <Button
                type="button"
                size="compact-xs"
                variant="default"
                onClick={() => setPopoverOpened(false)}
              >
                Отмена
              </Button>
              <Button
                type="button"
                size="compact-xs"
                color="blue"
                disabled={!draftName.trim()}
                data-testid={`saved-views-confirm-btn-${scope}`}
                onClick={handleSave}
              >
                Сохранить
              </Button>
            </Group>
          </Popover.Dropdown>
        </Popover>
      </Group>
    </Box>
  );
}
