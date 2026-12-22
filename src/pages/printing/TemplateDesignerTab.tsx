import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Loader,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import type { Schema, Template } from '@pdfme/common';
import { Designer } from '@pdfme/ui';
import {
  AlertCircle,
  Barcode,
  Eye,
  Plus,
  Printer,
  Save,
  Type,
} from 'lucide-react';
import { useSavePrintTemplate } from '../../api/printTemplates';
import { DEFAULT_SAMPLE_DATA, PRINT_VARIABLES } from '../../features/printing/presets';
import {
  getPdfmeFonts,
  openPdfPreview,
  PDFME_PLUGINS,
  printDocuments,
} from '../../features/printing/printEngine';
import type {
  PrintTemplateRecord,
  PrintTemplateType,
  PrintVariableDef,
} from '../../features/printing/types';

interface TemplateDesignerTabProps {
  templateRecord: PrintTemplateRecord;
  isActive: boolean;
  onSaved: (updated: PrintTemplateRecord) => void;
}

export function TemplateDesignerTab({
  templateRecord,
  isActive,
  onSaved,
}: TemplateDesignerTabProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const designerRef = useRef<Designer | null>(null);
  const latestSchemaRef = useRef<Template>(templateRecord.schema);

  const [name, setName] = useState(templateRecord.name);
  const [type, setType] = useState<PrintTemplateType>(templateRecord.type);
  const [widthMm, setWidthMm] = useState<number>(templateRecord.widthMm);
  const [heightMm, setHeightMm] = useState<number>(templateRecord.heightMm);
  const [loadingFonts, setLoadingFonts] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'save' | 'preview' | 'print' | null>(null);

  const saveMutation = useSavePrintTemplate();

  // Синхронизируем локальные поля формы при смене редактируемого шаблона
  useEffect(() => {
    setName(templateRecord.name);
    setType(templateRecord.type);
    setWidthMm(templateRecord.widthMm);
    setHeightMm(templateRecord.heightMm);
    latestSchemaRef.current = JSON.parse(JSON.stringify(templateRecord.schema)) as Template;
  }, [templateRecord]);

  // Жизненный цикл pdfme Designer с обязательной очисткой designer.destroy() при размонтировании
  useEffect(() => {
    if (!isActive || !containerRef.current) return;
    let cancelled = false;

    const mountDesigner = async () => {
      setLoadingFonts(true);
      setInitError(null);
      try {
        const font = await getPdfmeFonts();
        if (cancelled || !containerRef.current) return;

        // Очищаем предыдущий экземпляр перед пересозданием
        if (designerRef.current) {
          try {
            designerRef.current.destroy();
          } catch {
            // ignore
          }
          designerRef.current = null;
        }
        containerRef.current.innerHTML = '';

        const clonedTemplate = JSON.parse(JSON.stringify(templateRecord.schema)) as Template;
        latestSchemaRef.current = clonedTemplate;

        const instance = new Designer({
          domContainer: containerRef.current,
          template: clonedTemplate,
          plugins: PDFME_PLUGINS,
          options: {
            font,
            lang: 'en',
            theme: {
              token: {
                colorPrimary: '#2563EB',
                fontFamily: "'Montserrat', sans-serif",
              },
            },
          },
        });

        instance.onChangeTemplate((updatedTpl) => {
          latestSchemaRef.current = updatedTpl;
        });

        designerRef.current = instance;
      } catch (err) {
        if (!cancelled) {
          setInitError(
            err instanceof Error ? err.message : 'Не удалось инициализировать визуальный редактор',
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingFonts(false);
        }
      }
    };

    void mountDesigner();

    return () => {
      cancelled = true;
      if (designerRef.current) {
        try {
          designerRef.current.destroy();
        } catch {
          // ignore cleanup errors on rapid tab switching
        }
        designerRef.current = null;
      }
    };
  }, [templateRecord.id, isActive]);

  const applyCanvasSize = (nextW: number, nextH: number) => {
    setWidthMm(nextW);
    setHeightMm(nextH);
    const designer = designerRef.current;
    if (!designer) return;
    const current = designer.getTemplate();
    const basePdf =
      typeof current.basePdf === 'object' && current.basePdf !== null && 'width' in current.basePdf
        ? { ...current.basePdf, width: nextW, height: nextH }
        : { width: nextW, height: nextH, padding: nextW >= 150 ? [12, 12, 12, 12] : [2, 2, 2, 2] };
    const updated: Template = { ...current, basePdf };
    latestSchemaRef.current = updated;
    designer.updateTemplate(updated);
  };

  const getCurrentSchema = (): Template => {
    if (designerRef.current) {
      return designerRef.current.getTemplate();
    }
    return latestSchemaRef.current;
  };

  const buildDraftRecord = (): PrintTemplateRecord => ({
    ...templateRecord,
    name: name.trim() || templateRecord.name,
    type,
    widthMm,
    heightMm,
    schema: getCurrentSchema(),
    updatedAt: new Date().toISOString(),
  });

  const handleSave = async () => {
    setBusyAction('save');
    try {
      const saved = await saveMutation.mutateAsync(buildDraftRecord());
      onSaved(saved);
      notifications.show({
        color: 'teal',
        title: 'Шаблон сохранён',
        message: `${saved.name} (${saved.widthMm}×${saved.heightMm} мм)`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения',
        message: err instanceof Error ? err.message : 'Не удалось сохранить шаблон',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreview = async () => {
    setBusyAction('preview');
    try {
      await openPdfPreview(buildDraftRecord(), [DEFAULT_SAMPLE_DATA]);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка предпросмотра PDF',
        message: err instanceof Error ? err.message : 'Не удалось сформировать PDF',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestPrint = async () => {
    setBusyAction('print');
    try {
      await printDocuments(buildDraftRecord(), [DEFAULT_SAMPLE_DATA]);
    } catch {
      // handled in printDocuments
    } finally {
      setBusyAction(null);
    }
  };

  const handleInsertVariable = (variable: PrintVariableDef) => {
    const designer = designerRef.current;
    if (!designer) return;
    const current = designer.getTemplate();
    const pageIdx = designer.getPageCursor ? designer.getPageCursor() : 0;
    const pages = current.schemas.map((p) => [...p]);
    const targetPage = pages[pageIdx] ?? [];

    const existingNames = new Set(targetPage.map((f) => f.name));
    let fieldName = variable.key;
    if (existingNames.has(fieldName)) {
      let suffix = 2;
      while (existingNames.has(`${variable.key}_${suffix}`)) {
        suffix += 1;
      }
      fieldName = `${variable.key}_${suffix}`;
    }

    const offset = (targetPage.length % 5) * 3;
    const isLarge = widthMm >= 150;
    const posX = Math.min(Math.max(2, (isLarge ? 18 : 3) + offset), Math.max(2, widthMm - 22));
    const posY = Math.min(Math.max(2, (isLarge ? 20 : 4) + offset), Math.max(2, heightMm - 10));

    const newField: Schema = variable.isBarcode
      ? ({
          name: fieldName,
          type: 'code128',
          position: { x: posX, y: posY },
          width: Math.min(variable.defaultWidth ?? 46, Math.max(20, widthMm - 6)),
          height: variable.defaultHeight ?? 10,
          content: variable.sample,
          barColor: '#000000',
          backgroundColor: '#FFFFFF',
          textColor: '#000000',
          includetext: false,
        } as Schema)
      : ({
          name: fieldName,
          type: 'text',
          position: { x: posX, y: posY },
          width: Math.min(isLarge ? 70 : 38, Math.max(16, widthMm - 6)),
          height: isLarge ? 8 : 5.5,
          fontSize: isLarge ? 10 : 7.5,
          fontName: variable.key === 'price' || variable.key === 'model' ? 'Montserrat-Bold' : 'Montserrat',
          alignment: 'left',
          verticalAlignment: 'top',
          fontColor: '#0F172A',
          lineHeight: 1.2,
          content: variable.sample,
          readOnly: false,
        } as Schema);

    targetPage.push(newField);
    pages[pageIdx] = targetPage;

    const updated: Template = { ...current, schemas: pages };
    latestSchemaRef.current = updated;
    designer.updateTemplate(updated);

    notifications.show({
      color: 'blue',
      title: 'Поле добавлено на холст',
      message: `{{${variable.key}}} — ${variable.label}`,
      autoClose: 1800,
    });
  };

  const productVars = PRINT_VARIABLES.filter((v) => v.group === 'product');
  const docVars = PRINT_VARIABLES.filter((v) => v.group === 'document');

  return (
    <Stack gap="sm">
      {/* Верхняя панель параметров шаблона и действий */}
      <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
          <Group align="flex-end" wrap="wrap" gap="xs" style={{ flex: 1, minWidth: 280 }}>
            <TextInput
              label="Название шаблона"
              size="xs"
              style={{ flex: 1, minWidth: 200 }}
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <Select
              label="Тип"
              size="xs"
              w={160}
              value={type}
              onChange={(v) => setType((v as PrintTemplateType) || 'label')}
              data={[
                { value: 'label', label: 'Термоэтикетка' },
                { value: 'price_tag', label: 'Ценник' },
                { value: 'document', label: 'Документ А4' },
              ]}
            />
            <NumberInput
              label="Ширина (мм)"
              size="xs"
              w={95}
              min={15}
              max={420}
              value={widthMm}
              onChange={(v) => applyCanvasSize(Number(v) || 58, heightMm)}
            />
            <NumberInput
              label="Высота (мм)"
              size="xs"
              w={95}
              min={15}
              max={594}
              value={heightMm}
              onChange={(v) => applyCanvasSize(widthMm, Number(v) || 40)}
            />
          </Group>

          <Group gap="xs" wrap="wrap">
            <Button
              variant="default"
              size="xs"
              leftSection={<Eye size={14} />}
              loading={busyAction === 'preview'}
              onClick={() => void handlePreview()}
            >
              Предпросмотр PDF
            </Button>
            <Button
              variant="light"
              color="blue"
              size="xs"
              leftSection={<Printer size={14} />}
              loading={busyAction === 'print'}
              onClick={() => void handleTestPrint()}
            >
              Тестовая печать
            </Button>
            <Button
              color="teal"
              size="xs"
              leftSection={<Save size={14} />}
              loading={busyAction === 'save'}
              onClick={() => void handleSave()}
            >
              Сохранить
            </Button>
          </Group>
        </Group>
      </Paper>

      {initError && (
        <Alert color="red" variant="light" icon={<AlertCircle size={16} />} title="Ошибка редактора">
          {initError}
        </Alert>
      )}

      {/* Основная рабочая область: слева панель переменных, по центру холст pdfme Designer */}
      <Group align="stretch" wrap="nowrap" gap="sm" style={{ minHeight: 'calc(100vh - 280px)' }}>
        <Paper
          p="xs"
          w={230}
          style={{
            flexShrink: 0,
            border: '1px solid #E2E8F0',
            backgroundColor: '#FFFFFF',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Text size="xs" fw={700} tt="uppercase" c="dimmed" px={4} mb={6}>
            Переменные
          </Text>
          <Text size="11px" c="dimmed" px={4} mb="xs">
            Кликните, чтобы добавить поле прямо на холст
          </Text>

          <ScrollArea h="calc(100vh - 360px)" offsetScrollbars>
            <Stack gap={4} pr={4}>
              <Badge size="xs" variant="light" color="blue" mb={2}>
                Товар и IMEI
              </Badge>
              {productVars.map((v) => (
                <Tooltip key={v.key} label={`Пример: ${v.sample}`} position="right" withArrow>
                  <Button
                    variant="subtle"
                    color="dark"
                    size="xs"
                    justify="space-between"
                    fullWidth
                    px={8}
                    leftSection={v.isBarcode ? <Barcode size={13} /> : <Type size={13} />}
                    rightSection={<Plus size={12} />}
                    onClick={() => handleInsertVariable(v)}
                  >
                    <Text size="11px" fw={500} className="mono-imei" truncate>
                      {`{{${v.key}}}`}
                    </Text>
                  </Button>
                </Tooltip>
              ))}

              <Divider my={6} color="#E2E8F0" />

              <Badge size="xs" variant="light" color="indigo" mb={2}>
                Документ / Ремонт
              </Badge>
              {docVars.map((v) => (
                <Tooltip key={v.key} label={`Пример: ${v.sample}`} position="right" withArrow>
                  <Button
                    variant="subtle"
                    color="dark"
                    size="xs"
                    justify="space-between"
                    fullWidth
                    px={8}
                    leftSection={<Type size={13} />}
                    rightSection={<Plus size={12} />}
                    onClick={() => handleInsertVariable(v)}
                  >
                    <Text size="11px" fw={500} className="mono-imei" truncate>
                      {`{{${v.key}}}`}
                    </Text>
                  </Button>
                </Tooltip>
              ))}
            </Stack>
          </ScrollArea>
        </Paper>

        <Paper
          style={{
            flex: 1,
            minWidth: 0,
            position: 'relative',
            overflow: 'hidden',
            border: '1px solid #E2E8F0',
            backgroundColor: '#FFFFFF',
            minHeight: 620,
          }}
        >
          {loadingFonts && (
            <Box
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 10,
                backgroundColor: 'rgba(248, 250, 252, 0.85)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Stack align="center" gap="xs">
                <Loader size="sm" color="blue" />
                <Text size="xs" c="dimmed">
                  Загружаем кириллический шрифт Montserrat и холст конструктора…
                </Text>
              </Stack>
            </Box>
          )}
          <div
            ref={containerRef}
            style={{ width: '100%', height: 'calc(100vh - 280px)', minHeight: 620 }}
          />
        </Paper>
      </Group>
    </Stack>
  );
}
