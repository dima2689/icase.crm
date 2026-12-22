import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Collapse,
  Divider,
  Drawer,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import type { Schema, Template } from '@pdfme/common';
import { Designer } from '@pdfme/ui';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpToLine,
  Barcode,
  Bold,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Grid,
  ImagePlus,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Strikethrough,
  Table2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { useShopSettings } from '../../api/pos';
import {
  exportPrintTemplatesJson,
  isBuiltinPresetTemplateId,
  useDuplicatePrintTemplate,
  useImportPrintTemplates,
  useResetSinglePresetTemplate,
  useSavePrintTemplate,
} from '../../api/printTemplates';
import { useStockList } from '../../api/stock';
import type { StaffProfile, StockRow, StorePoint } from '../../api/types';
import { PDFME_RU_LABELS, resolvePdfmeBaseLang } from '../../features/printing/pdfmeRuLocale';
import {
  createEmptyTemplate,
  DEFAULT_SAMPLE_DATA,
  getPresetSizeOptions,
  PRINT_VARIABLES,
  stockRowToPrintData,
} from '../../features/printing/presets';
import {
  computeA4GridLayout,
  generatePdfBlob,
  getPdfmeFonts,
  openPdfPreview,
  PDFME_PLUGINS,
  printDocuments,
} from '../../features/printing/printEngine';
import {
  PRINT_TEMPLATE_PURPOSE_LABELS,
  type PrintA4GridConfig,
  type PrintDataMap,
  type PrintTemplatePurpose,
  type PrintTemplateRecord,
  type PrintTemplateType,
  type PrintVariableDef,
} from '../../features/printing/types';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney, generateUuid } from '../../utils/format';

export interface TemplateDesignerTabProps {
  templateRecord: PrintTemplateRecord;
  templates?: PrintTemplateRecord[];
  staff?: StaffProfile | null;
  currentStore?: StorePoint | null;
  isActive: boolean;
  onSelectTemplate?: (tpl: PrintTemplateRecord) => void;
  onSaved: (updated: PrintTemplateRecord) => void;
}

const SIZE_PRESET_OPTIONS = [
  ...getPresetSizeOptions(),
  {
    value: 'custom',
    label: 'Свой размер (мм)',
    type: 'price_tag' as PrintTemplateType,
    widthMm: 58,
    heightMm: 40,
  },
];

const PURPOSE_OPTIONS: Array<{ value: PrintTemplatePurpose; label: string }> = [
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

const FALLBACK_STAFF_FOR_STOCK: StaffProfile = {
  id: 'print-preview',
  email: '',
  fullName: 'Сотрудник',
  role: 'owner',
  pointId: null,
  phone: '',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

function detectPresetKey(w: number, h: number): string {
  const direct = getPresetSizeOptions().find(
    (p) => (p.widthMm === w && p.heightMm === h) || (p.widthMm === h && p.heightMm === w),
  );
  return direct ? direct.value : 'custom';
}

function extractPaddingMm(template: Template, fallbackWidth: number, savedPadding?: number): number {
  if (typeof savedPadding === 'number' && Number.isFinite(savedPadding) && savedPadding >= 0) {
    return savedPadding;
  }
  if (
    typeof template.basePdf === 'object' &&
    template.basePdf !== null &&
    'padding' in template.basePdf &&
    Array.isArray(template.basePdf.padding)
  ) {
    const first = Number(template.basePdf.padding[0]);
    if (Number.isFinite(first) && first >= 0) return first;
  }
  return fallbackWidth >= 140 ? 12 : 2;
}

/**
 * Аккуратно вписывает все элементы в новые границы холста при повороте или уменьшении ширины/высоты/отступов,
 * чтобы @pdfme/ui никогда не выдавал ошибку выхода элемента за поля листа.
 */
function clampSchemasIntoCanvas(
  schemas: Schema[][],
  nextW: number,
  nextH: number,
  padMm: number,
): Schema[][] {
  const maxInnerW = Math.max(8, nextW - padMm * 2);
  const maxInnerH = Math.max(6, nextH - padMm * 2);

  return schemas.map((page) =>
    page.map((field) => {
      const nextFieldWidth = Math.min(Math.max(4, Number(field.width) || 20), maxInnerW);
      const nextFieldHeight = Math.min(Math.max(1, Number(field.height) || 5), maxInnerH);
      const maxX = Math.max(padMm, nextW - padMm - nextFieldWidth);
      const maxY = Math.max(padMm, nextH - padMm - nextFieldHeight);
      const nextX = Math.round(Math.min(Math.max(padMm, Number(field.position?.x) || padMm), maxX) * 100) / 100;
      const nextY = Math.round(Math.min(Math.max(padMm, Number(field.position?.y) || padMm), maxY) * 100) / 100;

      return {
        ...field,
        width: Math.round(nextFieldWidth * 100) / 100,
        height: Math.round(nextFieldHeight * 100) / 100,
        position: { x: nextX, y: nextY },
      };
    }),
  );
}

export function TemplateDesignerTab({
  templateRecord,
  templates = [],
  staff = null,
  currentStore = null,
  isActive,
  onSelectTemplate,
  onSaved,
}: TemplateDesignerTabProps) {
  const { isMobile, isTablet } = useResponsive();
  const [forceMobileEditor, setForceMobileEditor] = useState(false);
  const [editorMode, setEditorMode] = useState<'designer' | 'preview'>('designer');
  const shouldRenderCanvas = editorMode === 'designer' && (!isMobile || forceMobileEditor);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const designerRef = useRef<Designer | null>(null);
  const latestSchemaRef = useRef<Template>(templateRecord.schema);
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const logoFileRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState(templateRecord.name);
  const [type, setType] = useState<PrintTemplateType>(templateRecord.type);
  const [purpose, setPurpose] = useState<PrintTemplatePurpose>(
    templateRecord.purpose ?? (templateRecord.type === 'price_tag' ? 'price_new' : 'custom'),
  );
  const [widthMm, setWidthMm] = useState<number>(templateRecord.widthMm);
  const [heightMm, setHeightMm] = useState<number>(templateRecord.heightMm);
  const [paddingMm, setPaddingMm] = useState<number>(() =>
    extractPaddingMm(templateRecord.schema, templateRecord.widthMm, templateRecord.paddingMm),
  );
  const [sizePresetKey, setSizePresetKey] = useState<string>(() =>
    detectPresetKey(templateRecord.widthMm, templateRecord.heightMm),
  );
  const [a4Grid, setA4Grid] = useState<PrintA4GridConfig>(() => ({
    enabled: Boolean(templateRecord.a4Grid?.enabled),
    marginMm: templateRecord.a4Grid?.marginMm ?? 6,
    gapMm: templateRecord.a4Grid?.gapMm ?? 2,
    cutMarks: templateRecord.a4Grid?.cutMarks ?? true,
  }));
  const [a4SettingsOpen, setA4SettingsOpen] = useState(false);

  const [varsPanelOpen, setVarsPanelOpen] = useState(true);
  const [mobileVarsDrawerOpen, setMobileVarsDrawerOpen] = useState(false);
  const [varSearch, setVarSearch] = useState('');
  const [selectedStockRowId, setSelectedStockRowId] = useState<string>('__sample__');

  const [loadingFonts, setLoadingFonts] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'save' | 'preview' | 'print' | null>(null);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [previewGenerating, setPreviewGenerating] = useState(false);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplType, setNewTplType] = useState<PrintTemplateType>('price_tag');
  const [newTplPurpose, setNewTplPurpose] = useState<PrintTemplatePurpose>('price_new');
  const [newTplPreset, setNewTplPreset] = useState<string>('label-58x40');
  const [newTplW, setNewTplW] = useState<number>(58);
  const [newTplH, setNewTplH] = useState<number>(40);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const saveMutation = useSavePrintTemplate();
  const duplicateMutation = useDuplicatePrintTemplate();
  const importMutation = useImportPrintTemplates();
  const resetPresetMutation = useResetSinglePresetTemplate();

  const shopSettingsQuery = useShopSettings();
  const stockListQuery = useStockList(staff ?? FALLBACK_STAFF_FOR_STOCK);
  const stockRows = useMemo(
    () => (stockListQuery.data?.rows ?? []).filter((r) => r.status === 'in_stock' || r.qty > 0),
    [stockListQuery.data?.rows],
  );

  // Синхронизация состояния при переключении шаблона
  useEffect(() => {
    setName(templateRecord.name);
    setType(templateRecord.type);
    setPurpose(
      templateRecord.purpose ??
        (templateRecord.type === 'price_tag'
          ? 'price_new'
          : templateRecord.type === 'label'
            ? 'imei_label'
            : templateRecord.type === 'receipt'
              ? 'sales_receipt'
              : 'custom'),
    );
    setWidthMm(templateRecord.widthMm);
    setHeightMm(templateRecord.heightMm);
    const pad = extractPaddingMm(
      templateRecord.schema,
      templateRecord.widthMm,
      templateRecord.paddingMm,
    );
    setPaddingMm(pad);
    setSizePresetKey(detectPresetKey(templateRecord.widthMm, templateRecord.heightMm));
    setA4Grid({
      enabled: Boolean(templateRecord.a4Grid?.enabled),
      marginMm: templateRecord.a4Grid?.marginMm ?? 6,
      gapMm: templateRecord.a4Grid?.gapMm ?? 2,
      cutMarks: templateRecord.a4Grid?.cutMarks ?? true,
    });
    latestSchemaRef.current = JSON.parse(JSON.stringify(templateRecord.schema)) as Template;
  }, [templateRecord]);

  // Жизненный цикл русифицированного pdfme Designer
  useEffect(() => {
    if (!isActive || !shouldRenderCanvas || !containerRef.current) return;
    let cancelled = false;

    const mountDesigner = async () => {
      setLoadingFonts(true);
      setInitError(null);
      try {
        const font = await getPdfmeFonts();
        if (cancelled || !containerRef.current) return;

        if (designerRef.current) {
          try {
            designerRef.current.destroy();
          } catch {
            // ignore
          }
          designerRef.current = null;
        }
        containerRef.current.innerHTML = '';

        const clonedTemplate = JSON.parse(JSON.stringify(latestSchemaRef.current)) as Template;
        latestSchemaRef.current = clonedTemplate;

        const instance = new Designer({
          domContainer: containerRef.current,
          template: clonedTemplate,
          plugins: PDFME_PLUGINS,
          options: {
            font,
            lang: resolvePdfmeBaseLang() as 'en',
            labels: PDFME_RU_LABELS,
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
          // ignore
        }
        designerRef.current = null;
      }
    };
  }, [templateRecord.id, isActive, shouldRenderCanvas]);

  const getCurrentSchema = (): Template => {
    if (designerRef.current) {
      const live = designerRef.current.getTemplate();
      latestSchemaRef.current = live;
      return live;
    }
    return latestSchemaRef.current;
  };

  const applyCanvasGeometry = (nextW: number, nextH: number, nextPad = paddingMm) => {
    const safeW = Math.max(20, Math.min(400, Math.round(Number(nextW) || 58)));
    const safeH = Math.max(20, Math.min(400, Math.round(Number(nextH) || 40)));
    const maxAllowedPad = Math.max(0, Math.floor(Math.min(safeW, safeH) / 4));
    const safePad = Math.max(0, Math.min(maxAllowedPad, Number(nextPad) || 0));

    setWidthMm(safeW);
    setHeightMm(safeH);
    setPaddingMm(safePad);
    setSizePresetKey(detectPresetKey(safeW, safeH));

    const current = getCurrentSchema();
    const clampedSchemas = clampSchemasIntoCanvas(current.schemas, safeW, safeH, safePad);
    const basePdf =
      typeof current.basePdf === 'object' && current.basePdf !== null && 'width' in current.basePdf
        ? {
            ...current.basePdf,
            width: safeW,
            height: safeH,
            padding: [safePad, safePad, safePad, safePad] as [number, number, number, number],
          }
        : {
            width: safeW,
            height: safeH,
            padding: [safePad, safePad, safePad, safePad] as [number, number, number, number],
          };

    const updated: Template = {
      ...current,
      basePdf,
      schemas: clampedSchemas,
    };
    latestSchemaRef.current = updated;
    if (designerRef.current) {
      designerRef.current.updateTemplate(updated);
    }
  };

  const handleRotateOrientation = () => {
    applyCanvasGeometry(heightMm, widthMm, paddingMm);
    notifications.show({
      color: 'blue',
      title: heightMm > widthMm ? 'Альбомная ориентация' : 'Книжная ориентация',
      message: `Размер макета обновлён: ${heightMm}×${widthMm} мм`,
      autoClose: 1800,
    });
  };

  const handleSizePresetChange = (val: string | null) => {
    const key = val || 'custom';
    setSizePresetKey(key);
    if (key === 'custom') return;
    const found = getPresetSizeOptions().find((p) => p.value === key);
    if (found) {
      setType(found.type);
      const nextDefaultPad = found.widthMm >= 140 ? 12 : 2;
      applyCanvasGeometry(found.widthMm, found.heightMm, nextDefaultPad);
    }
  };

  // Активные данные для предпросмотра и тестовой печати (демо или реальный товар со склада)
  const selectedStockRow: StockRow | null = useMemo(() => {
    if (selectedStockRowId === '__sample__') return null;
    return stockRows.find((r) => r.rowId === selectedStockRowId) ?? null;
  }, [selectedStockRowId, stockRows]);

  const activePreviewData: PrintDataMap = useMemo(() => {
    if (!selectedStockRow) {
      const isUsedPreset = purpose === 'price_used';
      const isNewPreset = purpose === 'price_new';
      return {
        ...DEFAULT_SAMPLE_DATA,
        ...(isUsedPreset
          ? {
              model: 'iPhone 15 Pro',
              storage: '256 GB',
              memory: '256 GB',
              color: 'Blue Titanium',
              price: '84 900 ₽',
              old_price: '92 900 ₽',
              condition: 'Отличное состояние',
              comment: 'Отличное состояние, полный комплект',
              battery: '94',
              qr_code: '356789012345678',
            }
          : isNewPreset
            ? {
                model: 'iPhone 16 Pro',
                storage: '256 GB',
                memory: '256 GB',
                color: 'Natural Titanium',
                price: '119 990 ₽',
                old_price: '',
                condition: 'Новый',
                comment: '',
                battery: '',
              }
            : {}),
        store_name: currentStore?.name
          ? `iCase · ${currentStore.name}`
          : DEFAULT_SAMPLE_DATA.store_name,
        store_address:
          currentStore?.address ||
          shopSettingsQuery.data?.address ||
          DEFAULT_SAMPLE_DATA.store_address,
        store_phone:
          currentStore?.phone || shopSettingsQuery.data?.phone || DEFAULT_SAMPLE_DATA.store_phone,
      };
    }

    return stockRowToPrintData(selectedStockRow, {
      storeName: currentStore?.name ? `iCase · ${currentStore.name}` : shopSettingsQuery.data?.shopName || 'iCase',
      storeAddress: currentStore?.address || shopSettingsQuery.data?.address || '',
      storePhone: currentStore?.phone || shopSettingsQuery.data?.phone || '',
    });
  }, [selectedStockRow, currentStore, shopSettingsQuery.data, purpose]);

  const canUseA4Grid = widthMm < 200 && heightMm < 280;
  const a4GridMetrics = useMemo(
    () => computeA4GridLayout(widthMm, heightMm, a4Grid),
    [widthMm, heightMm, a4Grid],
  );

  const buildDraftRecord = (): PrintTemplateRecord => ({
    ...templateRecord,
    name: name.trim() || templateRecord.name,
    type,
    purpose,
    widthMm,
    heightMm,
    paddingMm,
    a4Grid: canUseA4Grid ? a4Grid : { ...a4Grid, enabled: false },
    schema: getCurrentSchema(),
    updatedAt: new Date().toISOString(),
  });

  // Живая генерация PDF при переключении в режим «Предпросмотр PDF» или смене реального товара со склада
  useEffect(() => {
    if (editorMode !== 'preview' || !isActive) return;
    let cancelled = false;
    let createdUrl: string | null = null;

    const buildPreview = async () => {
      setPreviewGenerating(true);
      try {
        const draft = buildDraftRecord();
        const blob = await generatePdfBlob(draft, [activePreviewData], {
          forceA4Grid: Boolean(canUseA4Grid && a4Grid.enabled),
          fillA4Sheet: true,
        });
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setPreviewPdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
      } catch (err) {
        if (!cancelled) {
          notifications.show({
            color: 'red',
            title: 'Ошибка формирования предпросмотра',
            message: err instanceof Error ? err.message : 'Проверьте поля макета',
          });
        }
      } finally {
        if (!cancelled) {
          setPreviewGenerating(false);
        }
      }
    };

    void buildPreview();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    editorMode,
    isActive,
    selectedStockRowId,
    activePreviewData,
    widthMm,
    heightMm,
    paddingMm,
    a4Grid.enabled,
    a4Grid.marginMm,
    a4Grid.gapMm,
    a4Grid.cutMarks,
    templateRecord.id,
  ]);

  useEffect(() => {
    return () => {
      if (previewPdfUrl) {
        URL.revokeObjectURL(previewPdfUrl);
      }
    };
  }, [previewPdfUrl]);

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

  const handleOpenExternalPreview = async () => {
    setBusyAction('preview');
    try {
      await openPdfPreview(buildDraftRecord(), [activePreviewData], {
        forceA4Grid: Boolean(canUseA4Grid && a4Grid.enabled),
        fillA4Sheet: true,
      });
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
      await printDocuments(buildDraftRecord(), [activePreviewData], {
        forceA4Grid: Boolean(canUseA4Grid && a4Grid.enabled),
        fillA4Sheet: true,
      });
    } catch {
      // уведомление показывает printDocuments
    } finally {
      setBusyAction(null);
    }
  };

  const handleDuplicateCurrent = async () => {
    try {
      await saveMutation.mutateAsync(buildDraftRecord());
      const copy = await duplicateMutation.mutateAsync(templateRecord.id);
      onSelectTemplate?.(copy);
      onSaved(copy);
      notifications.show({
        color: 'blue',
        title: 'Шаблон продублирован',
        message: `Открыта копия: ${copy.name}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось продублировать шаблон',
        message: err instanceof Error ? err.message : 'Ошибка копирования шаблона',
      });
    }
  };

  const handleExportCurrentOrAllJson = () => {
    const draft = buildDraftRecord();
    const list = templates.length > 0
      ? templates.map((t) => (t.id === draft.id ? draft : t))
      : [draft];
    const json = exportPrintTemplatesJson(list);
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
      title: 'Экспорт JSON выполнен',
      message: `Сохранено шаблонов: ${list.length}`,
    });
  };

  const handleImportJsonFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const textContent = await file.text();
      const count = await importMutation.mutateAsync(textContent);
      notifications.show({
        color: 'teal',
        title: 'Импорт JSON завершён',
        message: `Загружено шаблонов: ${count}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка импорта JSON',
        message: err instanceof Error ? err.message : 'Некорректный файл шаблонов',
      });
    } finally {
      if (importFileRef.current) importFileRef.current.value = '';
    }
  };

  const handleResetToFactory = async () => {
    try {
      const restored = await resetPresetMutation.mutateAsync(templateRecord.id);
      latestSchemaRef.current = JSON.parse(JSON.stringify(restored.schema)) as Template;
      if (designerRef.current) {
        designerRef.current.updateTemplate(latestSchemaRef.current);
      }
      onSaved(restored);
      setResetConfirmOpen(false);
      notifications.show({
        color: 'teal',
        title: 'Шаблон сброшен к стандарту',
        message: `Восстановлен заводской макет «${restored.name}»`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сброса',
        message: err instanceof Error ? err.message : 'Не удалось сбросить шаблон',
      });
    }
  };

  const handleCreateNewTemplate = async () => {
    const safeW = Math.max(20, Math.min(400, Number(newTplW) || 58));
    const safeH = Math.max(20, Math.min(400, Number(newTplH) || 40));
    const cleanName =
      newTplName.trim() || `${PRINT_TEMPLATE_PURPOSE_LABELS[newTplPurpose]} (${safeW}×${safeH} мм)`;

    try {
      const created = await saveMutation.mutateAsync({
        id: generateUuid(),
        name: cleanName,
        type: newTplType,
        purpose: newTplPurpose,
        widthMm: safeW,
        heightMm: safeH,
        paddingMm: safeW >= 140 ? 12 : 2,
        isDefault: false,
        schema: createEmptyTemplate(safeW, safeH, cleanName),
      });
      setCreateModalOpen(false);
      setNewTplName('');
      onSelectTemplate?.(created);
      onSaved(created);
      setEditorMode('designer');
      notifications.show({
        color: 'teal',
        title: 'Новый шаблон создан',
        message: created.name,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка создания шаблона',
        message: err instanceof Error ? err.message : 'Не удалось создать шаблон',
      });
    }
  };

  // Быстрая вставка переменной в 1 клик (текст / жирный / зачёркнутый / штрихкоды / QR / таблица)
  const handleInsertVariable = (variable: PrintVariableDef) => {
    const current = getCurrentSchema();
    const pageIdx =
      designerRef.current && designerRef.current.getPageCursor
        ? designerRef.current.getPageCursor()
        : 0;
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

    const offset = (targetPage.length % 6) * 2.5;
    const isLarge = widthMm >= 140;
    const minCoord = Math.max(1.5, paddingMm);
    const kind = variable.fieldKind ?? (variable.isBarcode ? 'code128' : 'text');

    let newField: Schema;

    if (kind === 'table') {
      const tblW = Math.min(variable.defaultWidth ?? (widthMm - minCoord * 2), Math.max(36, widthMm - minCoord * 2));
      const tblH = Math.min(variable.defaultHeight ?? 28, Math.max(16, heightMm - minCoord * 2));
      const posX = minCoord;
      const posY = Math.min(Math.max(minCoord, (isLarge ? 26 : 8) + offset), Math.max(minCoord, heightMm - minCoord - tblH));

      newField = {
        name: fieldName,
        type: 'table',
        position: { x: posX, y: posY },
        width: tblW,
        height: tblH,
        content: variable.sample,
        showHead: true,
        repeatHead: false,
        head: ['Наименование', 'Кол-во', 'Цена', 'Сумма'],
        headWidthPercentages: [46, 14, 20, 20],
        tableStyles: { borderColor: '#CBD5E1', borderWidth: 0.3 },
        headStyles: {
          fontName: 'Montserrat-Bold',
          fontSize: isLarge ? 8.5 : 6.5,
          characterSpacing: 0,
          alignment: 'left',
          verticalAlignment: 'middle',
          lineHeight: 1.2,
          fontColor: '#FFFFFF',
          borderColor: '#1E3A8A',
          backgroundColor: '#1E3A8A',
          borderWidth: { top: 0, right: 0, bottom: 0, left: 0 },
          padding: { top: 1.5, right: 1.5, bottom: 1.5, left: 1.5 },
        },
        bodyStyles: {
          fontName: 'Montserrat',
          fontSize: isLarge ? 8.5 : 6.5,
          characterSpacing: 0,
          alignment: 'left',
          verticalAlignment: 'middle',
          lineHeight: 1.2,
          fontColor: '#0F172A',
          borderColor: '#E2E8F0',
          backgroundColor: '#FFFFFF',
          alternateBackgroundColor: '#F8FAFC',
          borderWidth: { top: 0, right: 0, bottom: 0.2, left: 0 },
          padding: { top: 1.5, right: 1.5, bottom: 1.5, left: 1.5 },
        },
        columnStyles: {
          alignment: { 0: 'left', 1: 'center', 2: 'right', 3: 'right' },
        },
      } as unknown as Schema;
    } else if (kind === 'qrcode') {
      const qrSize = Math.min(variable.defaultWidth ?? 20, Math.max(10, Math.min(widthMm, heightMm) - minCoord * 2 - 2));
      const posX = Math.min(Math.max(minCoord, minCoord + offset), Math.max(minCoord, widthMm - minCoord - qrSize));
      const posY = Math.min(Math.max(minCoord, minCoord + offset), Math.max(minCoord, heightMm - minCoord - qrSize));
      newField = {
        name: fieldName,
        type: 'qrcode',
        position: { x: posX, y: posY },
        width: qrSize,
        height: qrSize,
        content: variable.sample,
        barColor: '#000000',
        backgroundColor: '#FFFFFF',
      } as Schema;
    } else if (kind === 'ean13') {
      const bw = Math.min(variable.defaultWidth ?? 38, Math.max(18, widthMm - minCoord * 2));
      const bh = Math.min(variable.defaultHeight ?? 12, Math.max(8, heightMm - minCoord * 2));
      const posX = Math.min(Math.max(minCoord, minCoord + offset), Math.max(minCoord, widthMm - minCoord - bw));
      const posY = Math.min(Math.max(minCoord, minCoord + offset), Math.max(minCoord, heightMm - minCoord - bh));
      newField = {
        name: fieldName,
        type: 'ean13',
        position: { x: posX, y: posY },
        width: bw,
        height: bh,
        content: variable.sample,
        barColor: '#000000',
        backgroundColor: '#FFFFFF',
        textColor: '#000000',
        includetext: true,
      } as Schema;
    } else if (kind === 'code128') {
      const bw = Math.min(variable.defaultWidth ?? 46, Math.max(18, widthMm - minCoord * 2));
      const bh = Math.min(variable.defaultHeight ?? 10, Math.max(7, heightMm - minCoord * 2));
      const posX = Math.min(Math.max(minCoord, minCoord + offset), Math.max(minCoord, widthMm - minCoord - bw));
      const posY = Math.min(Math.max(minCoord, minCoord + offset), Math.max(minCoord, heightMm - minCoord - bh));
      newField = {
        name: fieldName,
        type: 'code128',
        position: { x: posX, y: posY },
        width: bw,
        height: bh,
        content: variable.sample,
        barColor: '#000000',
        backgroundColor: '#FFFFFF',
        textColor: '#000000',
        includetext: false,
      } as Schema;
    } else {
      const tw = Math.min(isLarge ? 72 : 38, Math.max(14, widthMm - minCoord * 2));
      const th = Math.min(isLarge ? 8 : 5.5, Math.max(4, heightMm - minCoord * 2));
      const posX = Math.min(Math.max(minCoord, (isLarge ? 16 : 3) + offset), Math.max(minCoord, widthMm - minCoord - tw));
      const posY = Math.min(Math.max(minCoord, (isLarge ? 18 : 4) + offset), Math.max(minCoord, heightMm - minCoord - th));
      const isBold = kind === 'bold_text';
      const isStrike = kind === 'strike_text';

      newField = {
        name: fieldName,
        type: 'text',
        position: { x: posX, y: posY },
        width: tw,
        height: th,
        fontSize: variable.defaultFontSize ?? (isLarge ? 10 : isBold ? 9.5 : 7.5),
        fontName: isBold ? 'Montserrat-Bold' : 'Montserrat',
        strikethrough: isStrike,
        alignment: 'left',
        verticalAlignment: 'top',
        fontColor: isStrike ? '#64748B' : '#0F172A',
        lineHeight: 1.2,
        content: variable.sample,
        readOnly: false,
      } as Schema;
    }

    targetPage.push(newField);
    pages[pageIdx] = targetPage;

    const updated: Template = { ...current, schemas: pages };
    latestSchemaRef.current = updated;
    if (designerRef.current) {
      designerRef.current.updateTemplate(updated);
    }
    if (editorMode === 'preview') {
      setEditorMode('designer');
    }
    setMobileVarsDrawerOpen(false);

    notifications.show({
      color: 'blue',
      title: `Поле «${variable.label}» добавлено на макет`,
      message: `Ключ переменной: ${fieldName}`,
      autoClose: 1800,
    });
  };

  // Быстрая вставка логотипа PNG/JPG на холст
  const handleUploadLogoFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl.startsWith('data:image/')) return;
      const current = getCurrentSchema();
      const pageIdx =
        designerRef.current && designerRef.current.getPageCursor
          ? designerRef.current.getPageCursor()
          : 0;
      const pages = current.schemas.map((p) => [...p]);
      const targetPage = pages[pageIdx] ?? [];
      const minCoord = Math.max(1.5, paddingMm);
      const logoW = Math.min(widthMm >= 140 ? 36 : 18, Math.max(10, widthMm - minCoord * 2));
      const logoH = Math.min(widthMm >= 140 ? 14 : 8, Math.max(6, heightMm - minCoord * 2));

      let logoName = 'store_logo';
      let n = 2;
      const existing = new Set(targetPage.map((f) => f.name));
      while (existing.has(logoName)) {
        logoName = `store_logo_${n}`;
        n += 1;
      }

      targetPage.push({
        name: logoName,
        type: 'image',
        position: { x: minCoord, y: minCoord },
        width: logoW,
        height: logoH,
        content: dataUrl,
        readOnly: true,
      } as Schema);
      pages[pageIdx] = targetPage;

      const updated: Template = { ...current, schemas: pages };
      latestSchemaRef.current = updated;
      designerRef.current?.updateTemplate(updated);
      notifications.show({
        color: 'teal',
        title: 'Логотип добавлен на макет',
        message: 'Переместите картинку в нужный угол ценника или документа',
      });
    };
    reader.readAsDataURL(file);
    if (logoFileRef.current) logoFileRef.current.value = '';
  };

  // Быстрые операции над последним добавленным / активным текстовым элементом макета
  const mutateLastElement = (
    mutator: (page: Schema[]) => Schema[] | null,
    toastTitle: string,
  ) => {
    const current = getCurrentSchema();
    const pageIdx =
      designerRef.current && designerRef.current.getPageCursor
        ? designerRef.current.getPageCursor()
        : 0;
    const pages = current.schemas.map((p) => [...p]);
    const targetPage = pages[pageIdx] ?? [];
    if (targetPage.length === 0) return;

    const nextPage = mutator([...targetPage]);
    if (!nextPage) return;

    pages[pageIdx] = nextPage;
    const updated: Template = { ...current, schemas: pages };
    latestSchemaRef.current = updated;
    designerRef.current?.updateTemplate(updated);
    notifications.show({
      color: 'blue',
      title: toastTitle,
      message: `Обновлён элемент «${nextPage[nextPage.length - 1]?.name ?? ''}»`,
      autoClose: 1400,
    });
  };

  const handleToggleLastTextBold = () => {
    mutateLastElement((page) => {
      for (let i = page.length - 1; i >= 0; i -= 1) {
        if (page[i].type === 'text' || page[i].type === 'multiVariableText') {
          const curFont = String((page[i] as Record<string, unknown>).fontName ?? 'Montserrat');
          const nextFont = curFont === 'Montserrat-Bold' ? 'Montserrat' : 'Montserrat-Bold';
          page[i] = { ...page[i], fontName: nextFont } as Schema;
          return page;
        }
      }
      return null;
    }, 'Изменено жирное начертание (Montserrat)');
  };

  const handleToggleLastTextStrike = () => {
    mutateLastElement((page) => {
      for (let i = page.length - 1; i >= 0; i -= 1) {
        if (page[i].type === 'text') {
          const cur = Boolean((page[i] as Record<string, unknown>).strikethrough);
          page[i] = { ...page[i], strikethrough: !cur } as Schema;
          return page;
        }
      }
      return null;
    }, 'Переключено зачёркивание текста');
  };

  const handleMoveLayer = (direction: 'front' | 'back') => {
    const current = getCurrentSchema();
    const pageIdx =
      designerRef.current && designerRef.current.getPageCursor
        ? designerRef.current.getPageCursor()
        : 0;
    const pages = current.schemas.map((p) => [...p]);
    const targetPage = [...(pages[pageIdx] ?? [])];
    if (targetPage.length < 2) return;

    if (direction === 'back') {
      const last = targetPage.pop()!;
      targetPage.unshift(last);
    } else {
      const first = targetPage.shift()!;
      targetPage.push(first);
    }
    pages[pageIdx] = targetPage;
    const updated: Template = { ...current, schemas: pages };
    latestSchemaRef.current = updated;
    designerRef.current?.updateTemplate(updated);
    notifications.show({
      color: 'gray',
      title: direction === 'front' ? 'Слой перемещён на передний план' : 'Слой перемещён на задний план',
      message: 'Порядок наложения элементов обновлён',
      autoClose: 1400,
    });
  };

  const filteredVariables = useMemo(() => {
    const q = varSearch.trim().toLowerCase();
    if (!q) return PRINT_VARIABLES;
    return PRINT_VARIABLES.filter(
      (v) => v.label.toLowerCase().includes(q) || v.key.toLowerCase().includes(q),
    );
  }, [varSearch]);

  const productVars = filteredVariables.filter((v) => v.group === 'product');
  const storeVars = filteredVariables.filter((v) => v.group === 'store');
  const docVars = filteredVariables.filter((v) => v.group === 'document');

  const stockSelectOptions = useMemo(() => {
    const base = [{ value: '__sample__', label: 'Демо-образец (тестовые значения)' }];
    const items = stockRows.slice(0, 200).map((row) => {
      const codePart = row.imei ? ` · IMEI ${row.imei}` : row.sku ? ` · ${row.sku}` : '';
      const batPart = row.batteryHealth != null ? ` · АКБ ${row.batteryHealth}%` : '';
      const pricePart = row.price > 0 ? ` · ${formatMoney(row.price)}` : '';
      return {
        value: row.rowId,
        label: `${row.model} (${row.conditionLabel}${batPart})${codePart}${pricePart}`,
      };
    });
    return [...base, ...items];
  }, [stockRows]);

  const isBuiltinPreset = isBuiltinPresetTemplateId(templateRecord.id);

  const renderVariableIcon = (v: PrintVariableDef) => {
    const kind = v.fieldKind ?? (v.isBarcode ? 'code128' : 'text');
    if (kind === 'table') return <Table2 size={13} />;
    if (kind === 'qrcode') return <QrCode size={13} />;
    if (kind === 'code128' || kind === 'ean13') return <Barcode size={13} />;
    if (kind === 'strike_text') return <Strikethrough size={13} />;
    if (kind === 'bold_text') return <Bold size={13} />;
    return <Type size={13} />;
  };

  const renderVariablesCatalogContent = (maxScrollHeight: string | number) => (
    <Stack gap={6}>
      <TextInput
        size="xs"
        placeholder="Поиск поля (цена, IMEI, магазин)…"
        leftSection={<Search size={13} />}
        rightSection={
          varSearch ? (
            <ActionIcon size="xs" variant="subtle" onClick={() => setVarSearch('')}>
              <X size={12} />
            </ActionIcon>
          ) : undefined
        }
        value={varSearch}
        onChange={(e) => setVarSearch(e.currentTarget.value)}
      />

      <ScrollArea h={maxScrollHeight} offsetScrollbars>
        <Stack gap={4} pr={4}>
          {productVars.length > 0 && (
            <>
              <Badge size="xs" variant="light" color="blue" mt={2}>
                Товар и ценник
              </Badge>
              {productVars.map((v) => (
                <Tooltip
                  key={v.key}
                  label={`Нажмите для вставки · Пример: ${v.sample.slice(0, 60)}`}
                  position="right"
                  withArrow
                >
                  <Button
                    variant="subtle"
                    color="dark"
                    size="xs"
                    justify="space-between"
                    fullWidth
                    px={8}
                    leftSection={renderVariableIcon(v)}
                    rightSection={<Plus size={12} />}
                    onClick={() => handleInsertVariable(v)}
                  >
                    <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                      <Text size="xs" fw={600} truncate>
                        {v.label}
                      </Text>
                    </Group>
                  </Button>
                </Tooltip>
              ))}
            </>
          )}

          {storeVars.length > 0 && (
            <>
              <Divider my={4} color="#E2E8F0" />
              <Badge size="xs" variant="light" color="teal">
                Магазин
              </Badge>
              {storeVars.map((v) => (
                <Tooltip
                  key={v.key}
                  label={`Нажмите для вставки · Пример: ${v.sample}`}
                  position="right"
                  withArrow
                >
                  <Button
                    variant="subtle"
                    color="dark"
                    size="xs"
                    justify="space-between"
                    fullWidth
                    px={8}
                    leftSection={renderVariableIcon(v)}
                    rightSection={<Plus size={12} />}
                    onClick={() => handleInsertVariable(v)}
                  >
                    <Text size="xs" fw={600} truncate>
                      {v.label}
                    </Text>
                  </Button>
                </Tooltip>
              ))}
            </>
          )}

          {docVars.length > 0 && (
            <>
              <Divider my={4} color="#E2E8F0" />
              <Badge size="xs" variant="light" color="indigo">
                Клиент и документ
              </Badge>
              {docVars.map((v) => (
                <Tooltip
                  key={v.key}
                  label={`Нажмите для вставки · Ключ: ${v.key}`}
                  position="right"
                  withArrow
                >
                  <Button
                    variant="subtle"
                    color="dark"
                    size="xs"
                    justify="space-between"
                    fullWidth
                    px={8}
                    leftSection={renderVariableIcon(v)}
                    rightSection={<Plus size={12} />}
                    onClick={() => handleInsertVariable(v)}
                  >
                    <Text size="xs" fw={600} truncate>
                      {v.label}
                    </Text>
                  </Button>
                </Tooltip>
              ))}
            </>
          )}
        </Stack>
      </ScrollArea>
    </Stack>
  );

  return (
    <Stack gap="sm" style={{ minWidth: 0, maxWidth: '100%' }}>
      <input
        ref={importFileRef}
        type="file"
        accept="application/json,.json"
        style={{ display: 'none' }}
        onChange={(e) => void handleImportJsonFile(e.currentTarget.files?.[0])}
      />
      <input
        ref={logoFileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => handleUploadLogoFile(e.currentTarget.files?.[0])}
      />

      {/* ПАНЕЛЬ 1: Переключатель режима, шаблон, название, назначение и управление шаблонами */}
      <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Stack gap="xs">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <SegmentedControl
              size="xs"
              radius="md"
              color="blue"
              value={editorMode}
              onChange={(val) => setEditorMode(val as 'designer' | 'preview')}
              data={[
                {
                  value: 'designer',
                  label: (
                    <Group gap={5} wrap="nowrap" px={4}>
                      <PenTool size={13} />
                      <span>Конструктор</span>
                    </Group>
                  ),
                },
                {
                  value: 'preview',
                  label: (
                    <Group gap={5} wrap="nowrap" px={4}>
                      <Eye size={13} />
                      <span>Предпросмотр PDF</span>
                    </Group>
                  ),
                },
              ]}
            />

            <Group gap={6} wrap="wrap">
              <Button
                size="xs"
                variant="light"
                color="blue"
                leftSection={<Plus size={14} />}
                onClick={() => setCreateModalOpen(true)}
              >
                + Новый шаблон
              </Button>
              <Button
                size="xs"
                variant="default"
                leftSection={<Copy size={13} />}
                loading={duplicateMutation.isPending}
                onClick={() => void handleDuplicateCurrent()}
              >
                Дублировать
              </Button>
              <Button
                size="xs"
                variant="default"
                leftSection={<Download size={13} />}
                onClick={handleExportCurrentOrAllJson}
              >
                Экспорт JSON
              </Button>
              <Button
                size="xs"
                variant="default"
                leftSection={<Upload size={13} />}
                loading={importMutation.isPending}
                onClick={() => importFileRef.current?.click()}
              >
                Импорт JSON
              </Button>
              {isBuiltinPreset && (
                <Button
                  size="xs"
                  variant="subtle"
                  color="orange"
                  leftSection={<RotateCcw size={13} />}
                  onClick={() => setResetConfirmOpen(true)}
                >
                  Сбросить к стандарту
                </Button>
              )}
              <Button
                size="xs"
                color="teal"
                leftSection={<Save size={14} />}
                loading={busyAction === 'save'}
                onClick={() => void handleSave()}
              >
                Сохранить
              </Button>
            </Group>
          </Group>

          <SimpleGrid cols={{ base: 1, sm: templates.length > 1 ? 4 : 3 }} spacing="xs">
            {templates.length > 1 && (
              <Select
                size="xs"
                label="Активный шаблон"
                value={templateRecord.id}
                allowDeselect={false}
                data={templates.map((t) => ({
                  value: String(t.id),
                  label: `${t.name} (${t.widthMm}×${t.heightMm})`,
                }))}
                onChange={(id) => {
                  const found = templates.find((t) => String(t.id) === String(id));
                  if (found) onSelectTemplate?.(found);
                }}
              />
            )}

            <TextInput
              size="xs"
              label="Название шаблона"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />

            <Select
              size="xs"
              label="Назначение шаблона"
              value={purpose}
              allowDeselect={false}
              data={PURPOSE_OPTIONS}
              onChange={(v) => setPurpose((v as PrintTemplatePurpose) || 'custom')}
            />

            <Select
              size="xs"
              label="Категория принтера"
              value={type}
              allowDeselect={false}
              data={[
                { value: 'price_tag', label: 'Ценник на витрину' },
                { value: 'label', label: 'Термоэтикетка IMEI' },
                { value: 'receipt', label: 'Товарный чек / лента' },
                { value: 'document', label: 'Документ А4 / А5' },
              ]}
              onChange={(v) => setType((v as PrintTemplateType) || 'label')}
            />
          </SimpleGrid>
        </Stack>
      </Paper>

      {/* ПАНЕЛЬ 2: Формат листа, ширина/высота мм, Повернуть, отступы, печать сеткой на А4 и подстановка товара со склада */}
      <Paper p="sm" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Stack gap="xs">
          <Group align="flex-end" wrap="wrap" gap="xs">
            <Select
              size="xs"
              label="Пресет размера листа / этикетки"
              w={{ base: '100%', sm: 245 }}
              allowDeselect={false}
              value={sizePresetKey}
              data={SIZE_PRESET_OPTIONS.map((p) => ({ value: p.value, label: p.label }))}
              onChange={handleSizePresetChange}
            />

            <NumberInput
              size="xs"
              label="Ширина (мм)"
              w={96}
              min={20}
              max={400}
              className="tabular-nums"
              value={widthMm}
              onChange={(v) => applyCanvasGeometry(Number(v) || 58, heightMm, paddingMm)}
            />

            <NumberInput
              size="xs"
              label="Высота (мм)"
              w={96}
              min={20}
              max={400}
              className="tabular-nums"
              value={heightMm}
              onChange={(v) => applyCanvasGeometry(widthMm, Number(v) || 40, paddingMm)}
            />

            <Tooltip
              label={`Повернуть лист (${widthMm >= heightMm ? 'сейчас Альбомная → сделать Книжной' : 'сейчас Книжная → сделать Альбомной'})`}
            >
              <Button
                type="button"
                size="xs"
                variant="default"
                leftSection={<RotateCw size={14} />}
                onClick={handleRotateOrientation}
              >
                Повернуть ({widthMm >= heightMm ? 'Альбомная' : 'Книжная'})
              </Button>
            </Tooltip>

            <NumberInput
              size="xs"
              label="Отступы (мм)"
              w={98}
              min={0}
              max={30}
              step={0.5}
              decimalScale={1}
              className="tabular-nums"
              value={paddingMm}
              onChange={(v) => applyCanvasGeometry(widthMm, heightMm, Number(v) || 0)}
            />

            {canUseA4Grid && (
              <Paper
                px="xs"
                py={5}
                style={{
                  backgroundColor: a4Grid.enabled ? '#EEF2FF' : '#F8FAFC',
                  border: a4Grid.enabled ? '1px solid #A5B4FC' : '1px solid #E2E8F0',
                }}
              >
                <Group gap="xs" wrap="wrap" align="center">
                  <Switch
                    size="xs"
                    color="indigo"
                    checked={a4Grid.enabled}
                    onChange={(e) =>
                      setA4Grid((prev) => ({ ...prev, enabled: e.currentTarget.checked }))
                    }
                    label={
                      <Text size="xs" fw={600}>
                        Сеткой на листе А4
                      </Text>
                    }
                  />
                  <Badge
                    size="xs"
                    color={a4Grid.enabled ? 'indigo' : 'gray'}
                    variant="light"
                    leftSection={<Grid size={10} />}
                    className="tabular-nums"
                    style={{ cursor: 'pointer' }}
                    onClick={() => setA4SettingsOpen((v) => !v)}
                  >
                    {a4GridMetrics.cols}×{a4GridMetrics.rows} ({a4GridMetrics.perPage} шт.)
                  </Badge>
                </Group>
              </Paper>
            )}
          </Group>

          {canUseA4Grid && (
            <Collapse in={a4SettingsOpen || a4Grid.enabled}>
              <Paper p="xs" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                <Group gap="sm" wrap="wrap" align="flex-end">
                  <Text size="xs" fw={600} c="indigo.8">
                    Авто-раскладка ценников на офисном принтере А4 ({a4GridMetrics.cols} по
                    горизонтали × {a4GridMetrics.rows} по вертикали = {a4GridMetrics.perPage} шт. на
                    листе):
                  </Text>
                  <NumberInput
                    size="xs"
                    label="Поля края А4 (мм)"
                    w={125}
                    min={0}
                    max={25}
                    value={a4Grid.marginMm}
                    onChange={(v) =>
                      setA4Grid((prev) => ({ ...prev, marginMm: Number(v) ?? 6 }))
                    }
                  />
                  <NumberInput
                    size="xs"
                    label="Зазор между ценниками (мм)"
                    w={165}
                    min={0}
                    max={20}
                    value={a4Grid.gapMm}
                    onChange={(v) => setA4Grid((prev) => ({ ...prev, gapMm: Number(v) ?? 2 }))}
                  />
                  <Checkbox
                    size="xs"
                    pb={6}
                    label="Тонкие линии отреза"
                    checked={a4Grid.cutMarks}
                    onChange={(e) =>
                      setA4Grid((prev) => ({ ...prev, cutMarks: e.currentTarget.checked }))
                    }
                  />
                </Group>
              </Paper>
            </Collapse>
          )}

          <Divider color="#E2E8F0" />

          {/* Строка подстановки реального товара со склада + быстрые инструменты + Тестовая печать */}
          <Group justify="space-between" align="flex-end" wrap="wrap" gap="xs">
            <Select
              size="xs"
              searchable
              label="Подставить реальный товар со склада (для проверки и печати)"
              placeholder="Выберите позицию со склада…"
              style={{ flex: '1 1 280px', minWidth: 0 }}
              value={selectedStockRowId}
              allowDeselect={false}
              data={stockSelectOptions}
              onChange={(val) => setSelectedStockRowId(val || '__sample__')}
            />

            <Group gap={6} wrap="wrap">
              {editorMode === 'designer' && (
                <>
                  {isTablet || isMobile ? (
                    <Button
                      size="xs"
                      variant="light"
                      color="blue"
                      leftSection={<Plus size={13} />}
                      onClick={() => setMobileVarsDrawerOpen(true)}
                    >
                      Переменные
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="default"
                      leftSection={
                        varsPanelOpen ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />
                      }
                      onClick={() => setVarsPanelOpen((v) => !v)}
                    >
                      {varsPanelOpen ? 'Скрыть поля' : 'Поля и переменные'}
                    </Button>
                  )}

                  <Tooltip label="Переключить жирный шрифт (Montserrat-Bold)">
                    <Button
                      size="xs"
                      variant="default"
                      px={8}
                      leftSection={<Bold size={13} />}
                      onClick={handleToggleLastTextBold}
                    >
                      Жирный
                    </Button>
                  </Tooltip>

                  <Tooltip label="Переключить зачёркивание (для старой цены)">
                    <Button
                      size="xs"
                      variant="default"
                      px={8}
                      leftSection={<Strikethrough size={13} />}
                      onClick={handleToggleLastTextStrike}
                    >
                      Зачёркнутый
                    </Button>
                  </Tooltip>

                  <Tooltip label="Загрузить логотип магазина (PNG / JPG)">
                    <Button
                      size="xs"
                      variant="default"
                      px={8}
                      leftSection={<ImagePlus size={13} />}
                      onClick={() => logoFileRef.current?.click()}
                    >
                      Логотип
                    </Button>
                  </Tooltip>

                  <Tooltip label="Переместить слой на передний план">
                    <ActionIcon
                      size={30}
                      variant="default"
                      aria-label="На передний план"
                      onClick={() => handleMoveLayer('front')}
                    >
                      <ArrowUpToLine size={14} />
                    </ActionIcon>
                  </Tooltip>

                  <Tooltip label="Переместить слой на задний план">
                    <ActionIcon
                      size={30}
                      variant="default"
                      aria-label="На задний план"
                      onClick={() => handleMoveLayer('back')}
                    >
                      <ArrowDownToLine size={14} />
                    </ActionIcon>
                  </Tooltip>
                </>
              )}

              <Button
                size="xs"
                color="blue"
                variant="filled"
                leftSection={<Printer size={14} />}
                loading={busyAction === 'print'}
                onClick={() => void handleTestPrint()}
              >
                Тестовая печать
              </Button>
            </Group>
          </Group>
        </Stack>
      </Paper>

      {initError && (
        <Alert color="red" variant="light" icon={<AlertCircle size={16} />} title="Ошибка редактора">
          {initError}
        </Alert>
      )}

      {/* РЕЖИМ 1: ПРЕДПРОСМОТР PDF НА РЕАЛЬНЫХ ДАННЫХ */}
      {editorMode === 'preview' ? (
        <Paper
          p="sm"
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            minHeight: 620,
          }}
        >
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs" wrap="wrap">
                <Badge color="teal" variant="light">
                  {selectedStockRow
                    ? `Товар со склада: ${selectedStockRow.model}`
                    : 'Демо-образец данных'}
                </Badge>
                {canUseA4Grid && a4Grid.enabled && (
                  <Badge color="indigo" variant="filled" className="tabular-nums">
                    Лист А4 · сетка {a4GridMetrics.cols}×{a4GridMetrics.rows} (
                    {a4GridMetrics.perPage} шт.)
                  </Badge>
                )}
              </Group>

              <Group gap="xs" wrap="wrap">
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<ExternalLink size={13} />}
                  loading={busyAction === 'preview'}
                  onClick={() => void handleOpenExternalPreview()}
                >
                  Открыть в новой вкладке
                </Button>
                <Button
                  size="xs"
                  color="teal"
                  leftSection={<Printer size={13} />}
                  loading={busyAction === 'print'}
                  onClick={() => void handleTestPrint()}
                >
                  Распечатать этот PDF
                </Button>
              </Group>
            </Group>

            {previewGenerating ? (
              <Box
                style={{
                  minHeight: 540,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#F8FAFC',
                  borderRadius: 8,
                }}
              >
                <Stack align="center" gap="xs">
                  <Loader size="sm" color="blue" />
                  <Text size="xs" c="dimmed">
                    Формируем PDF-макет со шрифтом Montserrat и штрихкодами…
                  </Text>
                </Stack>
              </Box>
            ) : previewPdfUrl ? (
              <Box
                style={{
                  width: '100%',
                  height: isMobile ? 480 : 'calc(100vh - 300px)',
                  minHeight: 520,
                  border: '1px solid #CBD5E1',
                  borderRadius: 8,
                  overflow: 'hidden',
                  backgroundColor: '#475569',
                }}
              >
                <iframe
                  title="Живой предпросмотр PDF"
                  src={previewPdfUrl}
                  style={{ width: '100%', height: '100%', border: 0 }}
                />
              </Box>
            ) : (
              <Text size="xs" c="dimmed">
                Нет данных для предпросмотра.
              </Text>
            )}
          </Stack>
        </Paper>
      ) : isMobile && !forceMobileEditor ? (
        <Alert
          color="blue"
          variant="light"
          icon={<Monitor size={18} />}
          title="Холст конструктора оптимизирован для компьютера и планшета"
        >
          <Stack gap="sm" mt={4}>
            <Text size="xs" c="dark.6">
              Шаблон <b>«{name}»</b> ({widthMm}×{heightMm} мм). Вы можете открыть каталог
              переменных, посмотреть готовый PDF на реальном товаре со склада или развернуть холст
              редактора на экране смартфона.
            </Text>
            <Group gap="xs" wrap="wrap">
              <Button
                size="xs"
                color="blue"
                leftSection={<PenTool size={14} />}
                onClick={() => setForceMobileEditor(true)}
              >
                Открыть холст на смартфоне
              </Button>
              <Button
                size="xs"
                variant="default"
                leftSection={<Eye size={14} />}
                onClick={() => setEditorMode('preview')}
              >
                Предпросмотр PDF
              </Button>
              <Button
                size="xs"
                variant="light"
                color="teal"
                leftSection={<Printer size={14} />}
                onClick={() => void handleTestPrint()}
              >
                Тестовая печать
              </Button>
            </Group>
          </Stack>
        </Alert>
      ) : (
        /* РЕЖИМ 2: ВИЗУАЛЬНЫЙ КОНСТРУКТОР + КАТАЛОГ ПЕРЕМЕННЫХ */
        <Box
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'stretch',
            gap: 12,
            minHeight: 'calc(100vh - 280px)',
            minWidth: 0,
            maxWidth: '100%',
          }}
        >
          {!isTablet && !isMobile && varsPanelOpen && (
            <Paper
              p="xs"
              w={248}
              style={{
                flexShrink: 0,
                border: '1px solid #E2E8F0',
                backgroundColor: '#FFFFFF',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <Group justify="space-between" align="center" px={4} mb={4}>
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  Переменные (1 клик)
                </Text>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Свернуть каталог переменных"
                  onClick={() => setVarsPanelOpen(false)}
                >
                  <PanelLeftClose size={13} />
                </ActionIcon>
              </Group>
              <Text size="11px" c="dimmed" px={4} mb={6}>
                Нажмите на поле — готовый блок сразу появится на макете
              </Text>

              {renderVariablesCatalogContent('calc(100vh - 380px)')}
            </Paper>
          )}

          <Paper
            style={{
              flex: 1,
              minWidth: 0,
              maxWidth: '100%',
              position: 'relative',
              overflowX: 'auto',
              overflowY: 'hidden',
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
                  backgroundColor: 'rgba(248, 250, 252, 0.88)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Stack align="center" gap="xs">
                  <Loader size="sm" color="blue" />
                  <Text size="xs" c="dimmed">
                    Загружаем шрифты Montserrat и визуальный холст макета…
                  </Text>
                </Stack>
              </Box>
            )}
            <div
              ref={containerRef}
              style={{ width: '100%', height: 'calc(100vh - 280px)', minHeight: 620 }}
            />
          </Paper>
        </Box>
      )}

      {/* Выдвижной каталог переменных для планшетов и смартфонов */}
      <Drawer
        opened={mobileVarsDrawerOpen}
        onClose={() => setMobileVarsDrawerOpen(false)}
        title="Каталог переменных (вставка в 1 клик)"
        position="left"
        size="sm"
        zIndex={360}
      >
        {renderVariablesCatalogContent('calc(100dvh - 140px)')}
      </Drawer>

      {/* Модалка создания нового шаблона прямо из конструктора */}
      <Modal
        opened={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="Новый шаблон печати"
        fullScreen={isMobile}
        centered
        size="md"
      >
        <Stack gap="sm">
          <TextInput
            label="Название шаблона"
            placeholder="Например: Ценник Б/У с АКБ 58×40"
            value={newTplName}
            onChange={(e) => setNewTplName(e.currentTarget.value)}
            data-autofocus
          />

          <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
            <Select
              label="Тип шаблона"
              allowDeselect={false}
              value={newTplType}
              onChange={(v) => setNewTplType((v as PrintTemplateType) || 'price_tag')}
              data={[
                { value: 'price_tag', label: 'Ценник' },
                { value: 'label', label: 'Этикетка' },
                { value: 'document', label: 'Документ А4 / А5' },
                { value: 'receipt', label: 'Чек / лента' },
              ]}
            />
            <Select
              label="Назначение"
              allowDeselect={false}
              value={newTplPurpose}
              onChange={(v) => setNewTplPurpose((v as PrintTemplatePurpose) || 'price_new')}
              data={PURPOSE_OPTIONS}
            />
          </SimpleGrid>

          <Select
            label="Формат листа / этикетки"
            allowDeselect={false}
            value={newTplPreset}
            data={SIZE_PRESET_OPTIONS.map((p) => ({ value: p.value, label: p.label }))}
            onChange={(val) => {
              const key = val || 'custom';
              setNewTplPreset(key);
              if (key === 'custom') return;
              const hit = getPresetSizeOptions().find((p) => p.value === key);
              if (hit) {
                setNewTplType(hit.type);
                setNewTplW(hit.widthMm);
                setNewTplH(hit.heightMm);
              }
            }}
          />

          <Group grow>
            <NumberInput
              label="Ширина (мм)"
              min={20}
              max={400}
              value={newTplW}
              onChange={(v) => {
                setNewTplPreset('custom');
                setNewTplW(Number(v) || 58);
              }}
            />
            <NumberInput
              label="Высота (мм)"
              min={20}
              max={400}
              value={newTplH}
              onChange={(v) => {
                setNewTplPreset('custom');
                setNewTplH(Number(v) || 40);
              }}
            />
          </Group>

          <Group justify="flex-end" gap="xs" mt="xs">
            <Button variant="default" onClick={() => setCreateModalOpen(false)}>
              Отмена
            </Button>
            <Button
              color="blue"
              loading={saveMutation.isPending}
              onClick={() => void handleCreateNewTemplate()}
            >
              Создать шаблон
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Подтверждение сброса встроенного пресета к стандарту */}
      <Modal
        opened={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        title="Сбросить шаблон к стандарту"
        fullScreen={isMobile}
        centered
        size="sm"
      >
        <Stack gap="sm">
          <Text size="sm">
            Вернуть заводскую разметку для шаблона <b>«{templateRecord.name}»</b>? Текущие правки на
            холсте будут заменены стандартным макетом.
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setResetConfirmOpen(false)}>
              Отмена
            </Button>
            <Button
              color="orange"
              loading={resetPresetMutation.isPending}
              onClick={() => void handleResetToFactory()}
            >
              Подтвердить сброс
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
