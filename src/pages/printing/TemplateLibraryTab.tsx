import { useRef, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Modal,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  Copy,
  Download,
  Edit3,
  Plus,
  Printer,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  exportPrintTemplatesJson,
  useDeletePrintTemplate,
  useDuplicatePrintTemplate,
  useImportPrintTemplates,
  useSavePrintTemplate,
  useSetDefaultPrintTemplate,
} from '../../api/printTemplates';
import {
  createEmptyTemplate,
  DEFAULT_SAMPLE_DATA,
  getPresetSizeOptions,
} from '../../features/printing/presets';
import { printDocuments } from '../../features/printing/printEngine';
import {
  PRINT_TEMPLATE_TYPE_LABELS,
  type PrintTemplateRecord,
  type PrintTemplateType,
} from '../../features/printing/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { useResponsive } from '../../hooks/useResponsive';
import { formatDateTime, generateUuid } from '../../utils/format';

interface TemplateLibraryTabProps {
  templates: PrintTemplateRecord[];
  onEditTemplate: (template: PrintTemplateRecord) => void;
}

const PRESET_OPTIONS = getPresetSizeOptions();

export function TemplateLibraryTab({ templates, onEditTemplate }: TemplateLibraryTabProps) {
  const { isMobile } = useResponsive();
  const { canEditPrintTemplates } = usePermissions();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [createOpened, setCreateOpened] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPreset, setNewPreset] = useState<string>('label-58x40');
  const [newType, setNewType] = useState<PrintTemplateType>('label');
  const [newWidth, setNewWidth] = useState<number>(58);
  const [newHeight, setNewHeight] = useState<number>(40);
  const [printingId, setPrintingId] = useState<string | null>(null);

  const saveMutation = useSavePrintTemplate();
  const setDefaultMutation = useSetDefaultPrintTemplate();
  const duplicateMutation = useDuplicatePrintTemplate();
  const deleteMutation = useDeletePrintTemplate();
  const importMutation = useImportPrintTemplates();

  const handlePresetChange = (val: string | null) => {
    const key = val || 'label-58x40';
    setNewPreset(key);
    const matched = PRESET_OPTIONS.find((p) => p.value === key);
    if (matched) {
      setNewType(matched.type);
      setNewWidth(matched.widthMm);
      setNewHeight(matched.heightMm);
    }
  };

  const handleCreate = async () => {
    const trimmed = newName.trim() || `Новый шаблон (${newWidth}×${newHeight} мм)`;
    try {
      const created = await saveMutation.mutateAsync({
        id: generateUuid(),
        name: trimmed,
        type: newType,
        widthMm: newWidth,
        heightMm: newHeight,
        isDefault: false,
        schema: createEmptyTemplate(newWidth, newHeight, trimmed),
      });
      setCreateOpened(false);
      setNewName('');
      notifications.show({
        color: 'teal',
        title: 'Шаблон создан',
        message: `Открыт в визуальном конструкторе: ${created.name}`,
      });
      onEditTemplate(created);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка создания',
        message: err instanceof Error ? err.message : 'Не удалось создать шаблон',
      });
    }
  };

  const handleTestPrint = async (tpl: PrintTemplateRecord) => {
    setPrintingId(tpl.id);
    try {
      await printDocuments(tpl, [DEFAULT_SAMPLE_DATA]);
    } catch {
      // Уведомление об ошибке уже показано printDocuments
    } finally {
      setPrintingId(null);
    }
  };

  const handleExportJson = () => {
    const json = exportPrintTemplatesJson(templates);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `icase-print-templates-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    notifications.show({
      color: 'teal',
      title: 'Экспорт выполнен',
      message: `Выгружено шаблонов: ${templates.length}`,
    });
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const raw = await file.text();
      const count = await importMutation.mutateAsync(raw);
      notifications.show({
        color: 'teal',
        title: 'Импорт завершён',
        message: `Добавлено шаблонов: ${count}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка импорта JSON',
        message: err instanceof Error ? err.message : 'Проверьте формат файла шаблонов',
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <Text size="sm" c="dimmed">
          Всего шаблонов: <b className="tabular-nums">{templates.length}</b>. Активный шаблон по
          умолчанию для каждого типа используется при печати в 1 клик из Склада, Приёмки и Кассы.
        </Text>

        <Group gap="xs" wrap="wrap">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(e) => void handleImportFile(e.currentTarget.files?.[0])}
          />
          <RequirePermission permission="canEditPrintTemplates">
            <Button
              variant="default"
              size="sm"
              leftSection={<Upload size={15} />}
              loading={importMutation.isPending}
              onClick={() => fileInputRef.current?.click()}
            >
              Импорт JSON
            </Button>
          </RequirePermission>
          <Button
            variant="default"
            size="sm"
            leftSection={<Download size={15} />}
            onClick={handleExportJson}
          >
            Экспорт JSON
          </Button>
          <RequirePermission permission="canEditPrintTemplates">
            <Button
              color="blue"
              size="sm"
              leftSection={<Plus size={16} />}
              onClick={() => setCreateOpened(true)}
            >
              + Создать шаблон
            </Button>
          </RequirePermission>
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
        {templates.map((tpl) => {
          const typeInfo = PRINT_TEMPLATE_TYPE_LABELS[tpl.type];
          return (
            <Paper
              key={tpl.id}
              p="md"
              style={{
                border: tpl.isDefault ? '1px solid #93C5FD' : '1px solid #E2E8F0',
                backgroundColor: '#FFFFFF',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <Stack gap="xs">
                <Group justify="space-between" align="flex-start" gap="xs" wrap="nowrap">
                  <Group gap={6} wrap="wrap">
                    <Badge color={typeInfo.color} variant="light" size="sm">
                      {typeInfo.shortLabel}
                    </Badge>
                    {tpl.isDefault && (
                      <Badge
                        color="teal"
                        variant="filled"
                        size="sm"
                        leftSection={<Star size={11} />}
                      >
                        По умолчанию
                      </Badge>
                    )}
                  </Group>
                  <Badge variant="outline" color="gray" size="sm" className="tabular-nums">
                    {tpl.widthMm}×{tpl.heightMm} мм
                  </Badge>
                </Group>

                <Box>
                  <Text fw={700} size="sm" lineClamp={2}>
                    {tpl.name}
                  </Text>
                  <Text size="xs" c="dimmed" mt={4} className="tabular-nums">
                    Обновлён: {formatDateTime(tpl.updatedAt)} · Полей:{' '}
                    {tpl.schema.schemas.flat().length}
                  </Text>
                </Box>
              </Stack>

              <Stack gap="xs">
                {canEditPrintTemplates && !tpl.isDefault && (
                  <Button
                    variant="subtle"
                    color="teal"
                    size="xs"
                    leftSection={<Star size={13} />}
                    loading={setDefaultMutation.isPending}
                    onClick={async () => {
                      await setDefaultMutation.mutateAsync(tpl.id);
                      notifications.show({
                        color: 'teal',
                        title: 'Назначен шаблон по умолчанию',
                        message: `${typeInfo.shortLabel}: ${tpl.name}`,
                      });
                    }}
                  >
                    Сделать по умолчанию
                  </Button>
                )}

                <Group justify="space-between" wrap="nowrap" gap={6}>
                  {canEditPrintTemplates && (
                    <Button
                      size="xs"
                      color="blue"
                      variant="light"
                      leftSection={<Edit3 size={14} />}
                      style={{ flex: 1 }}
                      onClick={() => onEditTemplate(tpl)}
                    >
                      Редактировать
                    </Button>
                  )}

                  <Tooltip label="Тестовая печать" withArrow>
                    <ActionIcon
                      variant="default"
                      size="md"
                      loading={printingId === tpl.id}
                      onClick={() => void handleTestPrint(tpl)}
                      aria-label="Тестовая печать шаблона"
                    >
                      <Printer size={15} />
                    </ActionIcon>
                  </Tooltip>

                  {canEditPrintTemplates && (
                    <>
                      <Tooltip label="Дублировать" withArrow>
                    <ActionIcon
                      variant="default"
                      size="md"
                      onClick={async () => {
                        const copy = await duplicateMutation.mutateAsync(tpl.id);
                        notifications.show({
                          color: 'blue',
                          title: 'Шаблон продублирован',
                          message: copy.name,
                        });
                      }}
                      aria-label="Дублировать шаблон"
                    >
                      <Copy size={15} />
                    </ActionIcon>
                  </Tooltip>

                  <Tooltip label="Удалить шаблон" withArrow>
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      size="md"
                      disabled={templates.length <= 1}
                      onClick={async () => {
                        await deleteMutation.mutateAsync(tpl.id);
                        notifications.show({
                          color: 'gray',
                          title: 'Шаблон удалён',
                          message: tpl.name,
                        });
                      }}
                      aria-label="Удалить шаблон"
                    >
                      <Trash2 size={15} />
                    </ActionIcon>
                      </Tooltip>
                    </>
                  )}
                </Group>
              </Stack>
            </Paper>
          );
        })}
      </SimpleGrid>

      <Modal
        opened={createOpened}
        onClose={() => setCreateOpened(false)}
        title="Создание нового шаблона печати"
        fullScreen={isMobile}
        centered
        size="md"
      >
        <Box className="crm-modal-form">
          <Stack gap="sm" className="crm-modal-body">
          <TextInput
            label="Название шаблона"
            placeholder="Например: Термоэтикетка акция 58×40"
            value={newName}
            onChange={(e) => setNewName(e.currentTarget.value)}
            data-autofocus
          />

          <Select
            label="Пресет размера"
            data={PRESET_OPTIONS.map((p) => ({ value: p.value, label: p.label }))}
            value={newPreset}
            onChange={handlePresetChange}
          />

          <Select
            label="Тип шаблона"
            value={newType}
            onChange={(v) => setNewType((v as PrintTemplateType) || 'label')}
            data={[
              { value: 'label', label: 'Термоэтикетка (IMEI / штрихкод)' },
              { value: 'price_tag', label: 'Ценник на витрину' },
              { value: 'document', label: 'Документ А4 (гарантия / акт)' },
            ]}
          />

          <Group grow>
            <NumberInput
              label="Ширина (мм)"
              min={15}
              max={420}
              value={newWidth}
              onChange={(v) => setNewWidth(Number(v) || 58)}
            />
            <NumberInput
              label="Высота (мм)"
              min={15}
              max={594}
              value={newHeight}
              onChange={(v) => setNewHeight(Number(v) || 40)}
            />
          </Group>

          </Stack>
          <Box className="crm-sticky-modal-footer">
            <Group justify="flex-end" grow={isMobile} gap="xs">
              <Button
                variant="default"
                className="crm-touch-btn"
                onClick={() => setCreateOpened(false)}
              >
                Отмена
              </Button>
              <Button
                color="blue"
                className="crm-touch-btn"
                loading={saveMutation.isPending}
                onClick={() => void handleCreate()}
              >
                Создать и открыть
              </Button>
            </Group>
          </Box>
        </Box>
      </Modal>
    </Stack>
  );
}
