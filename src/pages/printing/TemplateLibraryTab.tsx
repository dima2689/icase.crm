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
  Grid,
  Plus,
  Printer,
  RotateCcw,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  exportPrintTemplatesJson,
  isBuiltinPresetTemplateId,
  useDeletePrintTemplate,
  useDuplicatePrintTemplate,
  useImportPrintTemplates,
  useResetSinglePresetTemplate,
  useSavePrintTemplate,
  useSetDefaultPrintTemplate,
} from '../../api/printTemplates';
import {
  createEmptyTemplate,
  DEFAULT_SAMPLE_DATA,
  getPresetSizeOptions,
} from '../../services/printing/presets';
import { computeA4GridLayout, printDocuments } from '../../services/printing/printEngine';
import {
  PRINT_TEMPLATE_PURPOSE_LABELS,
  PRINT_TEMPLATE_TYPE_LABELS,
  type PrintTemplatePurpose,
  type PrintTemplateRecord,
  type PrintTemplateType,
} from '../../services/printing/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { useResponsive } from '../../hooks/useResponsive';
import { formatDateTime, generateUuid } from '../../utils/format';

interface TemplateLibraryTabProps {
  templates: PrintTemplateRecord[];
  onEditTemplate: (template: PrintTemplateRecord) => void;
}

const PRESET_OPTIONS = [
  ...getPresetSizeOptions(),
  {
    value: 'custom',
    label: 'Свой размер (мм)',
    type: 'price_tag' as PrintTemplateType,
    widthMm: 58,
    heightMm: 40,
  },
];

const PURPOSE_SELECT_DATA: Array<{ value: PrintTemplatePurpose; label: string }> = [
  { value: 'price_new', label: 'Ценник новый' },
  { value: 'price_used', label: 'Ценник Б/У' },
  { value: 'imei_label', label: 'Этикетка IMEI' },
  { value: 'warranty_card', label: 'Гарантийный талон' },
  { value: 'tradein_contract', label: 'Договор Trade-In' },
  { value: 'preorder_receipt', label: 'Бланк предзаказа' },
  { value: 'sales_receipt', label: 'Товарный чек' },
  { value: 'repair_act', label: 'Акт приёма в ремонт' },
  { value: 'custom', label: 'Универсальный шаблон' },
];

export function TemplateLibraryTab({ templates, onEditTemplate }: TemplateLibraryTabProps) {
  const { isMobile } = useResponsive();
  const { canEditPrintTemplates } = usePermissions();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [createOpened, setCreateOpened] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPreset, setNewPreset] = useState<string>('label-58x40');
  const [newType, setNewType] = useState<PrintTemplateType>('price_tag');
  const [newPurpose, setNewPurpose] = useState<PrintTemplatePurpose>('price_new');
  const [newWidth, setNewWidth] = useState<number>(58);
  const [newHeight, setNewHeight] = useState<number>(40);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [resetConfirmTpl, setResetConfirmTpl] = useState<PrintTemplateRecord | null>(null);

  const saveMutation = useSavePrintTemplate();
  const setDefaultMutation = useSetDefaultPrintTemplate();
  const duplicateMutation = useDuplicatePrintTemplate();
  const deleteMutation = useDeletePrintTemplate();
  const importMutation = useImportPrintTemplates();
  const resetPresetMutation = useResetSinglePresetTemplate();

  const handlePresetChange = (val: string | null) => {
    const key = val || 'label-58x40';
    setNewPreset(key);
    if (key === 'custom') return;
    const matched = PRESET_OPTIONS.find((p) => p.value === key);
    if (matched) {
      setNewType(matched.type);
      setNewWidth(matched.widthMm);
      setNewHeight(matched.heightMm);
    }
  };

  const handleCreate = async () => {
    const safeW = Math.max(20, Math.min(400, Number(newWidth) || 58));
    const safeH = Math.max(20, Math.min(400, Number(newHeight) || 40));
    const trimmed = newName.trim() || `${PRINT_TEMPLATE_PURPOSE_LABELS[newPurpose]} (${safeW}×${safeH} мм)`;
    try {
      const created = await saveMutation.mutateAsync({
        id: generateUuid(),
        name: trimmed,
        type: newType,
        purpose: newPurpose,
        widthMm: safeW,
        heightMm: safeH,
        paddingMm: safeW >= 140 ? 12 : 2,
        isDefault: false,
        schema: createEmptyTemplate(safeW, safeH, trimmed),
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
    link.download = `shablony-pechati-icase-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    notifications.show({
      color: 'teal',
      title: 'Резервная копия выгружена',
      message: `Сохранено шаблонов в файл: ${templates.length}`,
    });
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const raw = await file.text();
      const count = await importMutation.mutateAsync(raw);
      notifications.show({
        color: 'teal',
        title: 'Шаблоны загружены',
        message: `Добавлено шаблонов из файла: ${count}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка загрузки файла шаблонов',
        message: err instanceof Error ? err.message : 'Проверьте формат файла шаблонов',
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleConfirmResetPreset = async () => {
    if (!resetConfirmTpl) return;
    try {
      const restored = await resetPresetMutation.mutateAsync(resetConfirmTpl.id);
      notifications.show({
        color: 'teal',
        title: 'Шаблон восстановлен к стандарту',
        message: restored.name,
      });
      setResetConfirmTpl(null);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сбросить шаблон',
        message: err instanceof Error ? err.message : 'Ошибка сброса шаблона',
      });
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <Text size="sm" c="dimmed">
          Всего шаблонов: <b className="tabular-nums">{templates.length}</b>. Шаблон со статусом
          «По умолчанию» используется при быстрой печати в 1 клик из Склада, Приёмки, Предзаказов и
          Кассы.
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
              Новый шаблон
            </Button>
          </RequirePermission>
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
        {templates.map((tpl) => {
          const typeInfo = PRINT_TEMPLATE_TYPE_LABELS[tpl.type] ?? PRINT_TEMPLATE_TYPE_LABELS.label;
          const purposeLabel = tpl.purpose ? PRINT_TEMPLATE_PURPOSE_LABELS[tpl.purpose] : null;
          const isBuiltin = isBuiltinPresetTemplateId(tpl.id);
          const gridInfo =
            tpl.a4Grid?.enabled && tpl.widthMm < 200 && tpl.heightMm < 280
              ? computeA4GridLayout(tpl.widthMm, tpl.heightMm, tpl.a4Grid)
              : null;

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
                    {purposeLabel && (
                      <Badge color="gray" variant="light" size="sm">
                        {purposeLabel}
                      </Badge>
                    )}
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
                    {gridInfo && (
                      <Badge
                        color="indigo"
                        variant="light"
                        size="sm"
                        leftSection={<Grid size={10} />}
                        className="tabular-nums"
                      >
                        А4: {gridInfo.cols}×{gridInfo.rows}
                      </Badge>
                    )}
                  </Group>
                  <Badge
                    variant="outline"
                    color="gray"
                    size="sm"
                    className="tabular-nums"
                    styles={{
                      root: { flexShrink: 0 },
                      label: { whiteSpace: 'nowrap', overflow: 'visible' },
                    }}
                  >
                    {tpl.widthMm}×{tpl.heightMm} мм
                  </Badge>
                </Group>

                <Box>
                  <Text fw={700} size="sm" lineClamp={2}>
                    {tpl.name}
                  </Text>
                  <Text size="xs" c="dimmed" mt={4} className="tabular-nums">
                    Обновлён: {formatDateTime(tpl.updatedAt)} · Элементов:{' '}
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
                      size="compact-sm"
                      px={10}
                      color="blue"
                      variant="light"
                      leftSection={<Edit3 size={13} />}
                      style={{ flex: 1, minWidth: 0 }}
                      styles={{ label: { whiteSpace: 'nowrap', overflow: 'visible' } }}
                      onClick={() => onEditTemplate(tpl)}
                    >
                      Открыть в редакторе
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
                      <Tooltip label="Дублировать шаблон" withArrow>
                        <ActionIcon
                          variant="default"
                          size="md"
                          onClick={async () => {
                            const copy = await duplicateMutation.mutateAsync(tpl.id);
                            notifications.show({
                              color: 'blue',
                              title: 'Создана копия шаблона',
                              message: copy.name,
                            });
                          }}
                          aria-label="Дублировать шаблон"
                        >
                          <Copy size={15} />
                        </ActionIcon>
                      </Tooltip>

                      {isBuiltin ? (
                        <Tooltip label="Сбросить к стандарту" withArrow>
                          <ActionIcon
                            variant="subtle"
                            color="orange"
                            size="md"
                            onClick={() => setResetConfirmTpl(tpl)}
                            aria-label="Сбросить шаблон к стандарту"
                          >
                            <RotateCcw size={15} />
                          </ActionIcon>
                        </Tooltip>
                      ) : (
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
                      )}
                    </>
                  )}
                </Group>
              </Stack>
            </Paper>
          );
        })}
      </SimpleGrid>

      {/* Модалка создания нового шаблона */}
      <Modal
      closeOnClickOutside={false}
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
              placeholder="Например: Акционный ценник Б/У 58×40"
              value={newName}
              onChange={(e) => setNewName(e.currentTarget.value)}
              data-autofocus
            />

            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
              <Select
                label="Тип шаблона"
                value={newType}
                onChange={(v) => setNewType((v as PrintTemplateType) || 'price_tag')}
                data={[
                  { value: 'price_tag', label: 'Ценник' },
                  { value: 'label', label: 'Этикетка' },
                  { value: 'document', label: 'Документ А4 / А5' },
                  { value: 'receipt', label: 'Чек / лента' },
                ]}
              />

              <Select
                label="Назначение"
                value={newPurpose}
                onChange={(v) => setNewPurpose((v as PrintTemplatePurpose) || 'price_new')}
                data={PURPOSE_SELECT_DATA}
              />
            </SimpleGrid>

            <Select
              label="Формат листа / этикетки"
              data={PRESET_OPTIONS.map((p) => ({ value: p.value, label: p.label }))}
              value={newPreset}
              onChange={handlePresetChange}
            />

            <Group grow>
              <NumberInput
                label="Ширина (мм)"
                min={20}
                max={400}
                value={newWidth}
                onChange={(v) => {
                  setNewPreset('custom');
                  setNewWidth(Number(v) || 58);
                }}
              />
              <NumberInput
                label="Высота (мм)"
                min={20}
                max={400}
                value={newHeight}
                onChange={(v) => {
                  setNewPreset('custom');
                  setNewHeight(Number(v) || 40);
                }}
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

      {/* Модалка подтверждения сброса встроенного пресета */}
      <Modal
      closeOnClickOutside={false}
        opened={Boolean(resetConfirmTpl)}
        onClose={() => setResetConfirmTpl(null)}
        title="Сбросить шаблон к стандарту"
        fullScreen={isMobile}
        centered
        size="sm"
      >
        <Stack gap="sm">
          <Text size="sm">
            Восстановить заводской макет для шаблона <b>«{resetConfirmTpl?.name}»</b>? Все ручные
            изменения в этом шаблоне будут заменены стандартной разметкой.
          </Text>
          <Group justify="flex-end" gap="xs" className="crm-sticky-modal-footer">
            <Button variant="default" size="sm" onClick={() => setResetConfirmTpl(null)}>
              Отмена
            </Button>
            <Button
              color="orange"
              loading={resetPresetMutation.isPending}
              onClick={() => void handleConfirmResetPreset()}
            >
              Сбросить к стандарту
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
