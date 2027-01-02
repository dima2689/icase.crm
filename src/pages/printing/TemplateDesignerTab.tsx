import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Divider,
  Drawer,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Paper,
  Popover,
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
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Grid,
  ImagePlus,
  Maximize2,
  Minus,
  Minus as MinusLineIcon,
  Monitor,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  PenTool,
  Plus,
  Printer,
  QrCode,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Ruler,
  Save,
  Search,
  Square,
  Strikethrough,
  Table2,
  Type,
  Undo2,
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
import { PDFME_RU_LABELS, resolvePdfmeBaseLang } from '../../services/printing/pdfmeRuLocale';
import {
  createEmptyTemplate,
  DEFAULT_SAMPLE_DATA,
  getPresetSizeOptions,
  PRINT_VARIABLES,
  stockRowToPrintData,
} from '../../services/printing/presets';
import {
  computeA4GridLayout,
  generatePdfBlob,
  getPdfmeFonts,
  openPdfPreview,
  printDocuments,
} from '../../services/printing/printEngine';
import { PDFME_PLUGINS } from '../../services/printing/printEngineCore';
import {
  PRINT_TEMPLATE_PURPOSE_LABELS,
  type PrintA4GridConfig,
  type PrintDataMap,
  type PrintTemplatePurpose,
  type PrintTemplateRecord,
  type PrintTemplateType,
  type PrintVariableDef,
} from '../../services/printing/types';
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

const MAX_HISTORY_SNAPSHOTS = 35;

function detectPresetKey(w: number, h: number): string {
  const direct = getPresetSizeOptions().find(
    (p) => (p.widthMm === w && p.heightMm === h) || (p.widthMm === h && p.heightMm === w),
  );
  return direct ? direct.value : 'custom';
}

function extractPaddingMm(
  template: Template,
  fallbackWidth: number,
  savedPadding?: number,
): number {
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

function cloneTemplate(tpl: Template): Template {
  return JSON.parse(JSON.stringify(tpl)) as Template;
}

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
      const nextFieldHeight = Math.min(Math.max(0.4, Number(field.height) || 5), maxInnerH);
      const maxX = Math.max(padMm, nextW - padMm - nextFieldWidth);
      const maxY = Math.max(padMm, nextH - padMm - nextFieldHeight);
      const nextX =
        Math.round(Math.min(Math.max(padMm, Number(field.position?.x) || padMm), maxX) * 100) /
        100;
      const nextY =
        Math.round(Math.min(Math.max(padMm, Number(field.position?.y) || padMm), maxY) * 100) /
        100;

      return {
        ...field,
        width: Math.round(nextFieldWidth * 100) / 100,
        height: Math.round(nextFieldHeight * 100) / 100,
        position: { x: nextX, y: nextY },
      };
    }),
  );
}

function computeFitZoomLevel(
  widthMm: number,
  heightMm: number,
  containerEl: HTMLElement | null,
): number {
  const mmToPx = 3.7795275591;
  const pagePxW = Math.max(80, widthMm * mmToPx);
  const pagePxH = Math.max(80, heightMm * mmToPx);
  const availW = Math.max(260, (containerEl?.clientWidth ?? 820) - 340);
  const availH = Math.max(260, (containerEl?.clientHeight ?? 560) - 90);
  const fit = Math.min(availW / pagePxW, availH / pagePxH);
  return Math.max(0.5, Math.min(2.5, Math.round(fit * 20) / 20));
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
  const latestSchemaRef = useRef<Template>(cloneTemplate(templateRecord.schema));
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const logoFileRef = useRef<HTMLInputElement | null>(null);
  const insertStepRef = useRef<number>(0);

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

  const [sizePopoverOpen, setSizePopoverOpen] = useState(false);
  const [renameModalOpen, setRenameModalOpen] = useState(false);

  const [varsPanelOpen, setVarsPanelOpen] = useState(true);
  const [mobileVarsDrawerOpen, setMobileVarsDrawerOpen] = useState(false);
  const [varSearch, setVarSearch] = useState('');
  const [selectedStockRowId, setSelectedStockRowId] = useState<string>('__auto__');
  const [previewRefreshNonce, setPreviewRefreshNonce] = useState(0);

  // Отслеживание несохранённых правок + Undo / Redo + Zoom
  const [isDirty, setIsDirty] = useState(false);
  const [pendingSwitchTemplate, setPendingSwitchTemplate] =
    useState<PrintTemplateRecord | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const historyRef = useRef<{ stack: Template[]; index: number; ignoreNextChange: boolean }>({
    stack: [cloneTemplate(templateRecord.schema)],
    index: 0,
    ignoreNextChange: false,
  });
  const [historyMeta, setHistoryMeta] = useState<{ index: number; length: number }>({
    index: 0,
    length: 1,
  });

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

  const pushHistorySnapshot = (tpl: Template, markDirty = true) => {
    const cloned = cloneTemplate(tpl);
    const cur = historyRef.current;
    const truncated = cur.stack.slice(0, cur.index + 1);
    truncated.push(cloned);
    if (truncated.length > MAX_HISTORY_SNAPSHOTS) {
      truncated.shift();
    }
    cur.stack = truncated;
    cur.index = truncated.length - 1;
    setHistoryMeta({ index: cur.index, length: cur.stack.length });
    if (markDirty) {
      setIsDirty(true);
    }
  };

  // Синхронизация состояния при переключении шаблона
  useEffect(() => {
    setName(templateRecord.name);
    setType(templateRecord.type);
    const resolvedPurpose =
      templateRecord.purpose ??
      (templateRecord.type === 'price_tag'
        ? 'price_new'
        : templateRecord.type === 'label'
          ? 'imei_label'
          : templateRecord.type === 'receipt'
            ? 'sales_receipt'
            : 'custom');
    setPurpose(resolvedPurpose);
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
    const freshSchema = cloneTemplate(templateRecord.schema);
    latestSchemaRef.current = freshSchema;
    historyRef.current = {
      stack: [freshSchema],
      index: 0,
      ignoreNextChange: false,
    };
    setHistoryMeta({ index: 0, length: 1 });
    insertStepRef.current = 0;
    setIsDirty(false);
    setSelectedStockRowId('__auto__');
  }, [templateRecord]);

  // Автоподбор первого реального товара со склада подходящего типа (Новый / Б/У)
  const autoMatchedStockRow: StockRow | null = useMemo(() => {
    if (stockRows.length === 0) return null;
    if (purpose === 'price_used') {
      return stockRows.find((r) => r.conditionKind === 'used') ?? stockRows[0];
    }
    if (purpose === 'price_new') {
      return stockRows.find((r) => r.conditionKind === 'new') ?? stockRows[0];
    }
    return stockRows[0];
  }, [stockRows, purpose]);

  const effectiveSelectedStockRowId = useMemo(() => {
    if (selectedStockRowId === '__sample__') return '__sample__';
    if (selectedStockRowId !== '__auto__') {
      const exists = stockRows.some((r) => r.rowId === selectedStockRowId);
      if (exists) return selectedStockRowId;
    }
    return autoMatchedStockRow ? autoMatchedStockRow.rowId : '__sample__';
  }, [selectedStockRowId, stockRows, autoMatchedStockRow]);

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

        const clonedTemplate = cloneTemplate(latestSchemaRef.current);
        latestSchemaRef.current = clonedTemplate;
        const initialZoom = computeFitZoomLevel(widthMm, heightMm, containerRef.current);
        setZoomLevel(initialZoom);

        const instance = new Designer({
          domContainer: containerRef.current,
          template: clonedTemplate,
          plugins: PDFME_PLUGINS,
          options: {
            font,
            lang: resolvePdfmeBaseLang() as 'en',
            labels: PDFME_RU_LABELS,
            zoomLevel: initialZoom,
            maxZoom: 300,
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
          if (historyRef.current.ignoreNextChange) {
            historyRef.current.ignoreNextChange = false;
            return;
          }
          pushHistorySnapshot(updatedTpl, true);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateRecord.id, isActive, shouldRenderCanvas]);

  const getCurrentSchema = (): Template => {
    if (designerRef.current) {
      const live = designerRef.current.getTemplate();
      latestSchemaRef.current = live;
      return live;
    }
    return latestSchemaRef.current;
  };

  const applyZoomLevel = (targetZoom: number) => {
    const clamped = Math.max(0.25, Math.min(3, Math.round(targetZoom * 20) / 20));
    const prevZoom = zoomLevel;
    setZoomLevel(clamped);

    if (designerRef.current) {
      try {
        const curOpts = designerRef.current.getOptions();
        designerRef.current.updateOptions({
          ...curOpts,
          zoomLevel: clamped,
        });
      } catch {
        // ignore
      }
    }

    // Дополнительно синхронизируем внутренний Zoom контрол @pdfme/ui, если он смонтирован в DOM
    if (containerRef.current) {
      const zoomBtns = containerRef.current.querySelectorAll<HTMLButtonElement>(
        '.pdfme-ui-zoom button',
      );
      if (zoomBtns.length >= 2) {
        const diffSteps = Math.round((clamped - prevZoom) / 0.25);
        if (diffSteps > 0) {
          for (let i = 0; i < Math.min(diffSteps, 8); i += 1) zoomBtns[1]?.click();
        } else if (diffSteps < 0) {
          for (let i = 0; i < Math.min(-diffSteps, 8); i += 1) zoomBtns[0]?.click();
        }
      }
    }
  };

  const handleUndo = () => {
    const cur = historyRef.current;
    if (cur.index <= 0) return;
    cur.index -= 1;
    const snapshot = cloneTemplate(cur.stack[cur.index]);
    latestSchemaRef.current = snapshot;
    setHistoryMeta({ index: cur.index, length: cur.stack.length });
    setIsDirty(cur.index > 0);
    if (designerRef.current) {
      cur.ignoreNextChange = true;
      designerRef.current.updateTemplate(snapshot);
    }
  };

  const handleRedo = () => {
    const cur = historyRef.current;
    if (cur.index >= cur.stack.length - 1) return;
    cur.index += 1;
    const snapshot = cloneTemplate(cur.stack[cur.index]);
    latestSchemaRef.current = snapshot;
    setHistoryMeta({ index: cur.index, length: cur.stack.length });
    setIsDirty(true);
    if (designerRef.current) {
      cur.ignoreNextChange = true;
      designerRef.current.updateTemplate(snapshot);
    }
  };

  const selectFieldOnCanvasByName = (fieldName: string) => {
    window.setTimeout(() => {
      if (!containerRef.current) return;
      const escaped = fieldName.replace(/"/g, '\\"');
      const targetEl =
        containerRef.current.querySelector<HTMLElement>(`[title="${escaped}"]`) ??
        Array.from(containerRef.current.querySelectorAll<HTMLElement>('[id]')).find(
          (el) => el.getAttribute('title') === fieldName,
        );
      if (targetEl) {
        targetEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        targetEl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        targetEl.click();
      }
    }, 80);
  };

  const commitCanvasTemplateUpdate = (updated: Template, selectFieldName?: string) => {
    latestSchemaRef.current = updated;
    pushHistorySnapshot(updated, true);
    if (designerRef.current) {
      historyRef.current.ignoreNextChange = true;
      designerRef.current.updateTemplate(updated);
    }
    if (selectFieldName) {
      selectFieldOnCanvasByName(selectFieldName);
    }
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
    setIsDirty(true);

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

    commitCanvasTemplateUpdate({
      ...current,
      basePdf,
      schemas: clampedSchemas,
    });
  };

  const handleRotateOrientation = () => {
    applyCanvasGeometry(heightMm, widthMm, paddingMm);
    notifications.show({
      color: 'blue',
      title: heightMm > widthMm ? 'Альбомная ориентация' : 'Книжная ориентация',
      message: `Размер листа: ${heightMm}×${widthMm} мм`,
      autoClose: 1600,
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

  const selectedStockRow: StockRow | null = useMemo(() => {
    if (effectiveSelectedStockRowId === '__sample__') return null;
    return stockRows.find((r) => r.rowId === effectiveSelectedStockRowId) ?? null;
  }, [effectiveSelectedStockRowId, stockRows]);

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
      storeName: currentStore?.name
        ? `iCase · ${currentStore.name}`
        : shopSettingsQuery.data?.shopName || 'iCase',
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

  // Живая генерация PDF при переключении в «Предпросмотр PDF», смене товара или нажатии «Обновить превью»
  useEffect(() => {
    if (editorMode !== 'preview' || !isActive) return;
    let cancelled = false;

    const buildPreview = async () => {
      setPreviewGenerating(true);
      try {
        const draft = buildDraftRecord();
        const blob = await generatePdfBlob(draft, [activePreviewData], {
          forceA4Grid: Boolean(canUseA4Grid && a4Grid.enabled),
          fillA4Sheet: true,
        });
        if (cancelled) return;
        const nextUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(nextUrl);
          return;
        }
        setPreviewPdfUrl((prev) => {
          if (prev && prev !== nextUrl) URL.revokeObjectURL(prev);
          return nextUrl;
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
    effectiveSelectedStockRowId,
    activePreviewData,
    widthMm,
    heightMm,
    paddingMm,
    a4Grid.enabled,
    a4Grid.marginMm,
    a4Grid.gapMm,
    a4Grid.cutMarks,
    templateRecord.id,
    previewRefreshNonce,
  ]);

  useEffect(() => {
    return () => {
      if (previewPdfUrl) {
        URL.revokeObjectURL(previewPdfUrl);
      }
    };
  }, [previewPdfUrl]);

  const handleSave = async (): Promise<PrintTemplateRecord | null> => {
    setBusyAction('save');
    try {
      const saved = await saveMutation.mutateAsync(buildDraftRecord());
      setIsDirty(false);
      onSaved(saved);
      notifications.show({
        color: 'teal',
        title: 'Шаблон сохранён',
        message: `${saved.name} (${saved.widthMm}×${saved.heightMm} мм)`,
      });
      return saved;
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения',
        message: err instanceof Error ? err.message : 'Не удалось сохранить шаблон',
      });
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const requestSwitchTemplate = (nextTpl: PrintTemplateRecord) => {
    if (nextTpl.id === templateRecord.id) return;
    if (isDirty) {
      setPendingSwitchTemplate(nextTpl);
      return;
    }
    onSelectTemplate?.(nextTpl);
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

  const handleTestPrint = async (mode: 'single' | 'a4_grid') => {
    setBusyAction('print');
    try {
      const useGrid = mode === 'a4_grid' && canUseA4Grid;
      const draft = buildDraftRecord();
      if (useGrid) {
        draft.a4Grid = { ...a4Grid, enabled: true };
      } else if (draft.a4Grid) {
        draft.a4Grid = { ...draft.a4Grid, enabled: false };
      }
      await printDocuments(draft, [activePreviewData], {
        forceA4Grid: useGrid,
        fillA4Sheet: useGrid,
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
      setIsDirty(false);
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
    const list =
      templates.length > 0 ? templates.map((t) => (t.id === draft.id ? draft : t)) : [draft];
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
      const fresh = cloneTemplate(restored.schema);
      latestSchemaRef.current = fresh;
      historyRef.current = { stack: [fresh], index: 0, ignoreNextChange: true };
      setHistoryMeta({ index: 0, length: 1 });
      setIsDirty(false);
      if (designerRef.current) {
        designerRef.current.updateTemplate(fresh);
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
      setIsDirty(false);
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

  // Вычисляет свободные координаты со ступенчатым смещением, чтобы элементы не накладывались в (0, 0)
  const computeNextCascadePosition = (fieldW: number, fieldH: number) => {
    const minCoord = Math.max(1.5, paddingMm);
    const step = insertStepRef.current % 8;
    insertStepRef.current += 1;

    const isLarge = widthMm >= 140;
    const baseX = isLarge ? minCoord + 4 : minCoord + 1;
    const baseY = isLarge ? minCoord + 6 : minCoord + 1.5;
    const dx = step * (isLarge ? 5 : 2.8);
    const dy = step * (isLarge ? 6 : 3.2);

    const maxX = Math.max(minCoord, widthMm - minCoord - fieldW);
    const maxY = Math.max(minCoord, heightMm - minCoord - fieldH);

    return {
      x: Math.round(Math.min(Math.max(minCoord, baseX + dx), maxX) * 100) / 100,
      y: Math.round(Math.min(Math.max(minCoord, baseY + dy), maxY) * 100) / 100,
    };
  };

  // Умная вставка переменной в 1 клик со стилем по умолчанию и авто-выделением на холсте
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

    const isLarge = widthMm >= 140;
    const minCoord = Math.max(1.5, paddingMm);
    const kind = variable.fieldKind ?? (variable.isBarcode ? 'code128' : 'text');

    let newField: Schema;

    if (kind === 'table') {
      const tblW = Math.min(
        variable.defaultWidth ?? widthMm - minCoord * 2,
        Math.max(36, widthMm - minCoord * 2),
      );
      const tblH = Math.min(variable.defaultHeight ?? 28, Math.max(16, heightMm - minCoord * 2));
      const pos = computeNextCascadePosition(tblW, tblH);

      newField = {
        name: fieldName,
        type: 'table',
        position: { x: minCoord, y: pos.y },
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
      const qrSize = Math.min(
        variable.defaultWidth ?? 20,
        Math.max(10, Math.min(widthMm, heightMm) - minCoord * 2 - 2),
      );
      const pos = computeNextCascadePosition(qrSize, qrSize);
      newField = {
        name: fieldName,
        type: 'qrcode',
        position: pos,
        width: qrSize,
        height: qrSize,
        content: variable.sample,
        barColor: '#000000',
        backgroundColor: '#FFFFFF',
      } as Schema;
    } else if (kind === 'ean13') {
      const bw = Math.min(variable.defaultWidth ?? 38, Math.max(18, widthMm - minCoord * 2));
      const bh = Math.min(variable.defaultHeight ?? 12, Math.max(8, heightMm - minCoord * 2));
      const pos = computeNextCascadePosition(bw, bh);
      newField = {
        name: fieldName,
        type: 'ean13',
        position: pos,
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
      const pos = computeNextCascadePosition(bw, bh);
      newField = {
        name: fieldName,
        type: 'code128',
        position: pos,
        width: bw,
        height: bh,
        content: variable.sample,
        barColor: '#000000',
        backgroundColor: '#FFFFFF',
        textColor: '#000000',
        includetext: false,
      } as Schema;
    } else {
      const fontSize = variable.defaultFontSize ?? (kind === 'bold_text' ? 12 : 8);
      const estimatedHeight =
        variable.defaultHeight ?? Math.max(4.5, Math.round(fontSize * 0.52 * 10) / 10);
      const tw = Math.min(
        variable.defaultWidth ?? (isLarge ? 76 : 44),
        Math.max(14, widthMm - minCoord * 2),
      );
      const th = Math.min(estimatedHeight, Math.max(4, heightMm - minCoord * 2));
      const pos = computeNextCascadePosition(tw, th);
      const isBold = kind === 'bold_text';
      const isStrike = kind === 'strike_text';

      newField = {
        name: fieldName,
        type: 'text',
        position: pos,
        width: tw,
        height: th,
        fontSize,
        fontName: isBold ? 'Montserrat-Bold' : 'Montserrat',
        strikethrough: isStrike,
        alignment: 'left',
        verticalAlignment: 'middle',
        fontColor: isStrike ? '#64748B' : '#0F172A',
        lineHeight: 1.15,
        content: variable.sample,
        readOnly: false,
      } as Schema;
    }

    targetPage.push(newField);
    pages[pageIdx] = targetPage;

    if (editorMode === 'preview') {
      setEditorMode('designer');
    }
    setMobileVarsDrawerOpen(false);
    commitCanvasTemplateUpdate({ ...current, schemas: pages }, fieldName);
  };

  // Умная вставка фигур (Рамка, Разделительная линия, Цветная плашка) со смещением и авто-выделением
  const handleInsertShape = (shapeKind: 'frame' | 'divider' | 'badge_box') => {
    const current = getCurrentSchema();
    const pageIdx =
      designerRef.current && designerRef.current.getPageCursor
        ? designerRef.current.getPageCursor()
        : 0;
    const pages = current.schemas.map((p) => [...p]);
    const targetPage = pages[pageIdx] ?? [];
    const existing = new Set(targetPage.map((f) => f.name));
    const minCoord = Math.max(1.5, paddingMm);

    let baseKey = shapeKind === 'frame' ? 'frame_border' : shapeKind === 'divider' ? 'divider_line' : 'accent_box';
    let fieldName = baseKey;
    let n = 2;
    while (existing.has(fieldName)) {
      fieldName = `${baseKey}_${n}`;
      n += 1;
    }

    let shapeField: Schema;
    if (shapeKind === 'frame') {
      const fw = Math.max(12, widthMm - minCoord * 2 - 1);
      const fh = Math.max(10, heightMm - minCoord * 2 - 1);
      shapeField = {
        name: fieldName,
        type: 'rectangle',
        position: { x: minCoord + 0.5, y: minCoord + 0.5 },
        width: Math.round(fw * 100) / 100,
        height: Math.round(fh * 100) / 100,
        borderWidth: 0.4,
        borderColor: '#0F172A',
        color: '',
        readOnly: true,
      } as unknown as Schema;
    } else if (shapeKind === 'divider') {
      const lw = Math.max(12, widthMm - minCoord * 2 - 4);
      const pos = computeNextCascadePosition(lw, 1);
      shapeField = {
        name: fieldName,
        type: 'line',
        position: pos,
        width: Math.round(lw * 100) / 100,
        height: 0.4,
        color: '#CBD5E1',
        readOnly: true,
      } as unknown as Schema;
    } else {
      const bw = Math.min(34, Math.max(12, widthMm - minCoord * 2));
      const bh = Math.min(10, Math.max(5, heightMm - minCoord * 2));
      const pos = computeNextCascadePosition(bw, bh);
      shapeField = {
        name: fieldName,
        type: 'rectangle',
        position: pos,
        width: bw,
        height: bh,
        borderWidth: 0,
        borderColor: '#EFF6FF',
        color: '#EFF6FF',
        readOnly: true,
      } as unknown as Schema;
    }

    if (shapeKind === 'frame') {
      targetPage.unshift(shapeField);
    } else {
      targetPage.push(shapeField);
    }
    pages[pageIdx] = targetPage;

    if (editorMode === 'preview') setEditorMode('designer');
    setMobileVarsDrawerOpen(false);
    commitCanvasTemplateUpdate({ ...current, schemas: pages }, fieldName);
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
      const pos = computeNextCascadePosition(logoW, logoH);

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
        position: pos,
        width: logoW,
        height: logoH,
        content: dataUrl,
        readOnly: true,
      } as Schema);
      pages[pageIdx] = targetPage;

      setMobileVarsDrawerOpen(false);
      commitCanvasTemplateUpdate({ ...current, schemas: pages }, logoName);
    };
    reader.readAsDataURL(file);
    if (logoFileRef.current) logoFileRef.current.value = '';
  };

  const mutateLastElement = (mutator: (page: Schema[]) => Schema[] | null) => {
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
    commitCanvasTemplateUpdate({ ...current, schemas: pages });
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
    });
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
    });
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
    commitCanvasTemplateUpdate({ ...current, schemas: pages });
  };

  // Группированный список шаблонов: Ценники / Документы А4 / Чеки
  const groupedTemplateOptions = useMemo(() => {
    const list = templates.length > 0 ? templates : [templateRecord];
    const priceTags = list.filter((t) => t.type === 'price_tag' || t.type === 'label');
    const docs = list.filter((t) => t.type === 'document');
    const receipts = list.filter((t) => t.type === 'receipt');

    const toItems = (arr: PrintTemplateRecord[]) =>
      arr.map((t) => ({
        value: String(t.id),
        label: `${t.id === templateRecord.id ? name : t.name} (${t.id === templateRecord.id ? `${widthMm}×${heightMm}` : `${t.widthMm}×${t.heightMm}`})`,
      }));

    const groups: Array<{ group: string; items: Array<{ value: string; label: string }> }> = [];
    if (priceTags.length > 0) groups.push({ group: 'Ценники', items: toItems(priceTags) });
    if (docs.length > 0) groups.push({ group: 'Документы А4', items: toItems(docs) });
    if (receipts.length > 0) groups.push({ group: 'Чеки', items: toItems(receipts) });
    return groups;
  }, [templates, templateRecord, name, widthMm, heightMm]);

  const filteredVariables = useMemo(() => {
    const q = varSearch.trim().toLowerCase();
    if (!q) return PRINT_VARIABLES;
    return PRINT_VARIABLES.filter(
      (v) =>
        v.label.toLowerCase().includes(q) ||
        v.key.toLowerCase().includes(q) ||
        (v.hint ?? '').toLowerCase().includes(q),
    );
  }, [varSearch]);

  const productVars = filteredVariables.filter((v) => v.group === 'product');
  const usedVars = filteredVariables.filter((v) => v.group === 'used');
  const barcodeVars = filteredVariables.filter((v) => v.group === 'barcode');
  const storeVars = filteredVariables.filter((v) => v.group === 'store');
  const docVars = filteredVariables.filter((v) => v.group === 'document');
  const showShapesGroup =
    !varSearch.trim() ||
    /рамк|лини|плашк|фигур|лого/i.test(varSearch.trim());

  const stockSelectOptions = useMemo(() => {
    const items = stockRows.slice(0, 200).map((row) => {
      const codePart = row.imei ? ` · IMEI ${row.imei}` : row.sku ? ` · ${row.sku}` : '';
      const batPart = row.batteryHealth != null ? ` · АКБ ${row.batteryHealth}%` : '';
      const pricePart = row.price > 0 ? ` · ${formatMoney(row.price)}` : '';
      return {
        value: String(row.rowId),
        label: `${row.model} (${row.conditionLabel}${batPart})${codePart}${pricePart}`,
      };
    });
    return [
      ...items,
      { value: '__sample__', label: 'Демо-образец (тестовые значения без склада)' },
    ];
  }, [stockRows]);

  const isBuiltinPreset = isBuiltinPresetTemplateId(templateRecord.id);

  const renderVariableIcon = (v: PrintVariableDef) => {
    const kind = v.fieldKind ?? (v.isBarcode ? 'code128' : 'text');
    if (kind === 'table') return <Table2 size={14} />;
    if (kind === 'qrcode') return <QrCode size={14} />;
    if (kind === 'code128' || kind === 'ean13') return <Barcode size={14} />;
    if (kind === 'strike_text') return <Strikethrough size={14} />;
    if (kind === 'bold_text') return <Bold size={14} />;
    return <Type size={14} />;
  };

  const renderVariableItemButton = (v: PrintVariableDef) => (
    <Paper
      key={v.key}
      p={6}
      radius="sm"
      withBorder
      onClick={() => handleInsertVariable(v)}
      style={{
        cursor: 'pointer',
        borderColor: '#E2E8F0',
        backgroundColor: '#FFFFFF',
      }}
    >
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
        <Group gap={6} align="flex-start" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
          <Box mt={2} c="blue.6" style={{ flexShrink: 0 }}>
            {renderVariableIcon(v)}
          </Box>
          <Box style={{ minWidth: 0, flex: 1 }}>
            <Text size="xs" fw={600} lh={1.25}>
              {v.label}
            </Text>
            {v.hint && (
              <Text size="10px" c="dimmed" lh={1.25} mt={2}>
                {v.hint}
              </Text>
            )}
          </Box>
        </Group>
        <Plus size={13} color="#2563EB" style={{ flexShrink: 0, marginTop: 2 }} />
      </Group>
    </Paper>
  );

  const renderVariablesCatalogContent = (maxScrollHeight: string | number) => (
    <Stack gap={6} style={{ flex: 1, minHeight: 0 }}>
      <TextInput
        size="xs"
        placeholder="Поиск поля (цена, АКБ, QR, магазин)…"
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
        <Stack gap={6} pr={4}>
          {productVars.length > 0 && (
            <Stack gap={4}>
              <Badge size="xs" variant="light" color="blue">
                Товар и цена
              </Badge>
              {productVars.map(renderVariableItemButton)}
            </Stack>
          )}

          {usedVars.length > 0 && (
            <Stack gap={4} mt={2}>
              <Badge size="xs" variant="light" color="orange">
                Б/У и АКБ
              </Badge>
              {usedVars.map(renderVariableItemButton)}
            </Stack>
          )}

          {barcodeVars.length > 0 && (
            <Stack gap={4} mt={2}>
              <Badge size="xs" variant="light" color="dark">
                Штрихкод и QR
              </Badge>
              {barcodeVars.map(renderVariableItemButton)}
            </Stack>
          )}

          {storeVars.length > 0 && (
            <Stack gap={4} mt={2}>
              <Badge size="xs" variant="light" color="teal">
                Магазин
              </Badge>
              {storeVars.map(renderVariableItemButton)}
            </Stack>
          )}

          {docVars.length > 0 && (
            <Stack gap={4} mt={2}>
              <Badge size="xs" variant="light" color="indigo">
                Клиент и документ
              </Badge>
              {docVars.map(renderVariableItemButton)}
            </Stack>
          )}

          {showShapesGroup && (
            <Stack gap={4} mt={2}>
              <Badge size="xs" variant="light" color="grape">
                Фигуры и логотип
              </Badge>

              <Paper
                p={6}
                radius="sm"
                withBorder
                onClick={() => logoFileRef.current?.click()}
                style={{ cursor: 'pointer', borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
              >
                <Group justify="space-between" wrap="nowrap" gap={6}>
                  <Group gap={6} wrap="nowrap">
                    <ImagePlus size={14} color="#7C3AED" />
                    <Box>
                      <Text size="xs" fw={600} lh={1.2}>
                        Логотип магазина
                      </Text>
                      <Text size="10px" c="dimmed">
                        Загрузить PNG или JPG на макет
                      </Text>
                    </Box>
                  </Group>
                  <Plus size={13} color="#7C3AED" />
                </Group>
              </Paper>

              <Paper
                p={6}
                radius="sm"
                withBorder
                onClick={() => handleInsertShape('frame')}
                style={{ cursor: 'pointer', borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
              >
                <Group justify="space-between" wrap="nowrap" gap={6}>
                  <Group gap={6} wrap="nowrap">
                    <Square size={14} color="#7C3AED" />
                    <Box>
                      <Text size="xs" fw={600} lh={1.2}>
                        Рамка вокруг ценника
                      </Text>
                      <Text size="10px" c="dimmed">
                        Тонкая контурная рамка по размеру листа
                      </Text>
                    </Box>
                  </Group>
                  <Plus size={13} color="#7C3AED" />
                </Group>
              </Paper>

              <Paper
                p={6}
                radius="sm"
                withBorder
                onClick={() => handleInsertShape('divider')}
                style={{ cursor: 'pointer', borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
              >
                <Group justify="space-between" wrap="nowrap" gap={6}>
                  <Group gap={6} wrap="nowrap">
                    <MinusLineIcon size={14} color="#7C3AED" />
                    <Box>
                      <Text size="xs" fw={600} lh={1.2}>
                        Разделительная линия
                      </Text>
                      <Text size="10px" c="dimmed">
                        Горизонтальная черта между блоками
                      </Text>
                    </Box>
                  </Group>
                  <Plus size={13} color="#7C3AED" />
                </Group>
              </Paper>

              <Paper
                p={6}
                radius="sm"
                withBorder
                onClick={() => handleInsertShape('badge_box')}
                style={{ cursor: 'pointer', borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
              >
                <Group justify="space-between" wrap="nowrap" gap={6}>
                  <Group gap={6} wrap="nowrap">
                    <Square size={14} color="#2563EB" />
                    <Box>
                      <Text size="xs" fw={600} lh={1.2}>
                        Цветная плашка под цену
                      </Text>
                      <Text size="10px" c="dimmed">
                        Светлая подложка для выделения цены или АКБ
                      </Text>
                    </Box>
                  </Group>
                  <Plus size={13} color="#2563EB" />
                </Group>
              </Paper>
            </Stack>
          )}
        </Stack>
      </ScrollArea>
    </Stack>
  );

  return (
    <Stack gap="xs" style={{ minWidth: 0, maxWidth: '100%' }}>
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
        accept="image/jpeg,image/png,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => handleUploadLogoFile(e.currentTarget.files?.[0])}
      />

      {/* КОМПАКТНАЯ ВЕРХНЯЯ ПАНЕЛЬ (1 строка на десктопе, без нагромождения над холстом) */}
      <Paper px="sm" py={8} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          {/* Левая часть: Выбор шаблона с группировкой + индикатор правок + Размер листа Popover */}
          <Group gap="xs" wrap="wrap" align="center" style={{ flex: '1 1 360px', minWidth: 0 }}>
            <Select
              size="xs"
              aria-label="Активный шаблон"
              w={{ base: '100%', sm: 270 }}
              value={String(templateRecord.id)}
              allowDeselect={false}
              searchable
              data={groupedTemplateOptions}
              onChange={(id) => {
                const found = templates.find((t) => String(t.id) === String(id));
                if (found) requestSwitchTemplate(found);
              }}
            />

            {isDirty && (
              <Badge
                size="sm"
                color="orange"
                variant="light"
                style={{ flexShrink: 0 }}
              >
                ● Есть изменения
              </Badge>
            )}

            {/* Компактный Popover «Размер листа» */}
            <Popover
              opened={sizePopoverOpen}
              onChange={setSizePopoverOpen}
              position="bottom-start"
              width={340}
              withArrow
              shadow="md"
            >
              <Popover.Target>
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<Ruler size={13} />}
                  rightSection={<ChevronDown size={12} />}
                  onClick={() => setSizePopoverOpen((o) => !o)}
                  className="tabular-nums"
                >
                  Размер листа: {widthMm}×{heightMm} мм
                </Button>
              </Popover.Target>

              <Popover.Dropdown>
                <Stack gap="xs">
                  <Text size="xs" fw={700}>
                    Параметры листа и раскладки А4
                  </Text>

                  <Select
                    size="xs"
                    label="Готовый пресет формата"
                    allowDeselect={false}
                    value={sizePresetKey}
                    data={SIZE_PRESET_OPTIONS.map((p) => ({ value: p.value, label: p.label }))}
                    onChange={handleSizePresetChange}
                    comboboxProps={{ withinPortal: false }}
                  />

                  <SimpleGrid cols={3} spacing="xs">
                    <NumberInput
                      size="xs"
                      label="Ширина (мм)"
                      min={20}
                      max={400}
                      className="tabular-nums"
                      value={widthMm}
                      onChange={(v) => applyCanvasGeometry(Number(v) || 58, heightMm, paddingMm)}
                    />
                    <NumberInput
                      size="xs"
                      label="Высота (мм)"
                      min={20}
                      max={400}
                      className="tabular-nums"
                      value={heightMm}
                      onChange={(v) => applyCanvasGeometry(widthMm, Number(v) || 40, paddingMm)}
                    />
                    <NumberInput
                      size="xs"
                      label="Поля (мм)"
                      min={0}
                      max={30}
                      step={0.5}
                      decimalScale={1}
                      className="tabular-nums"
                      value={paddingMm}
                      onChange={(v) => applyCanvasGeometry(widthMm, heightMm, Number(v) || 0)}
                    />
                  </SimpleGrid>

                  <Button
                    size="xs"
                    variant="light"
                    color="blue"
                    fullWidth
                    leftSection={<RotateCw size={13} />}
                    onClick={handleRotateOrientation}
                  >
                    Повернуть ({widthMm >= heightMm ? 'Альбомная → Книжная' : 'Книжная → Альбомная'})
                  </Button>

                  {canUseA4Grid && (
                    <>
                      <Divider color="#E2E8F0" />
                      <Switch
                        size="xs"
                        color="indigo"
                        checked={a4Grid.enabled}
                        onChange={(e) => {
                          setA4Grid((prev) => ({ ...prev, enabled: e.currentTarget.checked }));
                          setIsDirty(true);
                        }}
                        label={
                          <Text size="xs" fw={600}>
                            Печать сеткой на А4 ({a4GridMetrics.cols}×{a4GridMetrics.rows} ={' '}
                            {a4GridMetrics.perPage} шт.)
                          </Text>
                        }
                      />

                      {a4Grid.enabled && (
                        <SimpleGrid cols={2} spacing="xs">
                          <NumberInput
                            size="xs"
                            label="Поля края А4 (мм)"
                            min={0}
                            max={25}
                            value={a4Grid.marginMm}
                            onChange={(v) => {
                              setA4Grid((prev) => ({ ...prev, marginMm: Number(v) ?? 6 }));
                              setIsDirty(true);
                            }}
                          />
                          <NumberInput
                            size="xs"
                            label="Зазор (мм)"
                            min={0}
                            max={20}
                            value={a4Grid.gapMm}
                            onChange={(v) => {
                              setA4Grid((prev) => ({ ...prev, gapMm: Number(v) ?? 2 }));
                              setIsDirty(true);
                            }}
                          />
                        </SimpleGrid>
                      )}

                      {a4Grid.enabled && (
                        <Checkbox
                          size="xs"
                          label="Печатать тонкие линии отреза"
                          checked={a4Grid.cutMarks}
                          onChange={(e) => {
                            setA4Grid((prev) => ({ ...prev, cutMarks: e.currentTarget.checked }));
                            setIsDirty(true);
                          }}
                        />
                      )}
                    </>
                  )}
                </Stack>
              </Popover.Dropdown>
            </Popover>
          </Group>

          {/* Правая часть: Переключатель Конструктор | Предпросмотр PDF + Сохранить + Новый + Ещё */}
          <Group gap={6} wrap="wrap" align="center">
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

            <Button
              size="xs"
              color="blue"
              leftSection={<Save size={14} />}
              loading={busyAction === 'save'}
              onClick={() => void handleSave()}
            >
              Сохранить
            </Button>

            <Button
              size="xs"
              variant="light"
              color="blue"
              leftSection={<Plus size={14} />}
              onClick={() => setCreateModalOpen(true)}
            >
              Новый
            </Button>

            <Menu position="bottom-end" withArrow shadow="md">
              <Menu.Target>
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<MoreHorizontal size={14} />}
                >
                  Ещё
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  leftSection={<Pencil size={14} />}
                  onClick={() => setRenameModalOpen(true)}
                >
                  Название и назначение…
                </Menu.Item>
                <Menu.Item
                  leftSection={<Copy size={14} />}
                  onClick={() => void handleDuplicateCurrent()}
                >
                  Дублировать шаблон
                </Menu.Item>
                {isBuiltinPreset && (
                  <Menu.Item
                    color="orange"
                    leftSection={<RotateCcw size={14} />}
                    onClick={() => setResetConfirmOpen(true)}
                  >
                    Сбросить к стандарту
                  </Menu.Item>
                )}
                <Menu.Divider />
                <Menu.Item
                  leftSection={<Download size={14} />}
                  onClick={handleExportCurrentOrAllJson}
                >
                  Экспорт JSON
                </Menu.Item>
                <Menu.Item
                  leftSection={<Upload size={14} />}
                  onClick={() => importFileRef.current?.click()}
                >
                  Импорт JSON
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </Paper>

      {initError && (
        <Alert color="red" variant="light" icon={<AlertCircle size={16} />} title="Ошибка редактора">
          {initError}
        </Alert>
      )}

      {/* ===================================================================== */}
      {/* РЕЖИМ 1: МГНОВЕННЫЙ ПРЕДПРОСМОТР PDF НА РЕАЛЬНОМ ТОВАРЕ СО СКЛАДА     */}
      {/* ===================================================================== */}
      {editorMode === 'preview' ? (
        <Paper
          p="sm"
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            minHeight: 'calc(100dvh - 180px)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Stack gap="xs" style={{ flex: 1, minHeight: 0 }}>
            <Group justify="space-between" align="flex-end" wrap="wrap" gap="xs">
              <Select
                size="xs"
                searchable
                label="Пример товара со склада"
                placeholder="Выберите товар со склада…"
                style={{ flex: '1 1 300px', minWidth: 0 }}
                value={effectiveSelectedStockRowId}
                allowDeselect={false}
                data={stockSelectOptions}
                onChange={(val) => setSelectedStockRowId(val || '__sample__')}
              />

              <Group gap={6} wrap="wrap">
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<RefreshCw size={13} />}
                  loading={previewGenerating}
                  onClick={() => setPreviewRefreshNonce((n) => n + 1)}
                >
                  Обновить превью
                </Button>

                <Button
                  size="xs"
                  variant="default"
                  leftSection={<ExternalLink size={13} />}
                  loading={busyAction === 'preview'}
                  onClick={() => void handleOpenExternalPreview()}
                >
                  В новой вкладке
                </Button>

                {canUseA4Grid ? (
                  <Menu position="bottom-end" withArrow shadow="md">
                    <Menu.Target>
                      <Button
                        size="xs"
                        color="teal"
                        leftSection={<Printer size={13} />}
                        rightSection={<ChevronDown size={12} />}
                        loading={busyAction === 'print'}
                      >
                        Тестовая печать
                      </Button>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item
                        leftSection={<Printer size={14} />}
                        onClick={() => void handleTestPrint('single')}
                      >
                        1 шт. (одиночный макет {widthMm}×{heightMm} мм)
                      </Menu.Item>
                      <Menu.Item
                        leftSection={<Grid size={14} />}
                        onClick={() => void handleTestPrint('a4_grid')}
                      >
                        Сетка на А4 ({a4GridMetrics.perPage} шт. на листе)
                      </Menu.Item>
                    </Menu.Dropdown>
                  </Menu>
                ) : (
                  <Button
                    size="xs"
                    color="teal"
                    leftSection={<Printer size={13} />}
                    loading={busyAction === 'print'}
                    onClick={() => void handleTestPrint('single')}
                  >
                    Тестовая печать
                  </Button>
                )}
              </Group>
            </Group>

            {previewGenerating ? (
              <Box
                style={{
                  flex: 1,
                  minHeight: 460,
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
                    Формируем PDF-предпросмотр на реальном товаре…
                  </Text>
                </Stack>
              </Box>
            ) : previewPdfUrl ? (
              <Box
                style={{
                  flex: 1,
                  width: '100%',
                  height: isMobile ? 460 : 'calc(100dvh - 255px)',
                  minHeight: 440,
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
          title="Визуальный холст оптимизирован для компьютера и планшета"
        >
          <Stack gap="sm" mt={4}>
            <Text size="xs" c="dark.6">
              Шаблон <b>«{name}»</b> ({widthMm}×{heightMm} мм). Вы можете посмотреть готовый PDF на
              реальном товаре со склада или открыть холст конструктора на экране смартфона.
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
                onClick={() => void handleTestPrint('single')}
              >
                Тестовая печать
              </Button>
            </Group>
          </Stack>
        </Alert>
      ) : (
        /* =================================================================== */
        /* РЕЖИМ 2: 2-ПАНЕЛЬНЫЙ КОНСТРУКТОР («ДОБАВИТЬ ПОЛЕ» + ХОЛСТ PDFME)    */
        /* =================================================================== */
        <Box
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'stretch',
            gap: 10,
            height: 'calc(100dvh - 176px)',
            minHeight: 540,
            minWidth: 0,
            maxWidth: '100%',
          }}
        >
          {/* Сворачиваемая левая панель «Добавить поле» */}
          {!isTablet && !isMobile && varsPanelOpen && (
            <Paper
              p="xs"
              w={264}
              style={{
                flexShrink: 0,
                border: '1px solid #E2E8F0',
                backgroundColor: '#FFFFFF',
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
              }}
            >
              <Group justify="space-between" align="center" px={2} mb={6}>
                <Text size="xs" fw={700}>
                  Добавить поле (1 клик)
                </Text>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Свернуть панель полей"
                  onClick={() => setVarsPanelOpen(false)}
                >
                  <PanelLeftClose size={14} />
                </ActionIcon>
              </Group>

              {renderVariablesCatalogContent('calc(100dvh - 265px)')}
            </Paper>
          )}

          {/* Центральная область: мини-тулбар управления холстом + холст pdfme */}
          <Paper
            style={{
              flex: 1,
              minWidth: 0,
              maxWidth: '100%',
              display: 'flex',
              flexDirection: 'column',
              border: '1px solid #E2E8F0',
              backgroundColor: '#FFFFFF',
              overflow: 'hidden',
            }}
          >
            {/* Мини-панель управления холстом */}
            <Group
              justify="space-between"
              align="center"
              px="xs"
              py={6}
              wrap="wrap"
              gap={6}
              style={{
                borderBottom: '1px solid #E2E8F0',
                backgroundColor: '#F8FAFC',
                flexShrink: 0,
              }}
            >
              <Group gap={4} wrap="wrap">
                {isTablet || isMobile ? (
                  <Button
                    size="compact-xs"
                    variant="light"
                    color="blue"
                    leftSection={<Plus size={13} />}
                    onClick={() => setMobileVarsDrawerOpen(true)}
                  >
                    Добавить поле
                  </Button>
                ) : (
                  !varsPanelOpen && (
                    <Button
                      size="compact-xs"
                      variant="light"
                      color="blue"
                      leftSection={<PanelLeftOpen size={13} />}
                      onClick={() => setVarsPanelOpen(true)}
                    >
                      Добавить поле
                    </Button>
                  )
                )}

                <Button
                  size="compact-xs"
                  variant="default"
                  leftSection={<Maximize2 size={12} />}
                  onClick={() =>
                    applyZoomLevel(computeFitZoomLevel(widthMm, heightMm, containerRef.current))
                  }
                >
                  Вписать в экран
                </Button>

                <Group gap={2} wrap="nowrap">
                  <ActionIcon
                    size={24}
                    variant="default"
                    aria-label="Уменьшить масштаб"
                    onClick={() => applyZoomLevel(zoomLevel - 0.25)}
                  >
                    <Minus size={12} />
                  </ActionIcon>
                  <Button
                    size="compact-xs"
                    variant="default"
                    px={8}
                    className="tabular-nums"
                    onClick={() => applyZoomLevel(1)}
                  >
                    {Math.round(zoomLevel * 100)}%
                  </Button>
                  <ActionIcon
                    size={24}
                    variant="default"
                    aria-label="Увеличить масштаб"
                    onClick={() => applyZoomLevel(zoomLevel + 0.25)}
                  >
                    <Plus size={12} />
                  </ActionIcon>
                </Group>

                <Divider orientation="vertical" h={18} mx={2} />

                <Button
                  size="compact-xs"
                  variant="default"
                  leftSection={<Undo2 size={12} />}
                  disabled={historyMeta.index <= 0}
                  onClick={handleUndo}
                >
                  Отменить
                </Button>
                <Button
                  size="compact-xs"
                  variant="default"
                  leftSection={<Redo2 size={12} />}
                  disabled={historyMeta.index >= historyMeta.length - 1}
                  onClick={handleRedo}
                >
                  Повторить
                </Button>
              </Group>

              <Group gap={4} wrap="wrap">
                <Tooltip label="Жирное начертание (Montserrat-Bold)">
                  <ActionIcon
                    size={24}
                    variant="default"
                    aria-label="Жирный"
                    onClick={handleToggleLastTextBold}
                  >
                    <Bold size={12} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="Зачёркнутый текст (для старой цены)">
                  <ActionIcon
                    size={24}
                    variant="default"
                    aria-label="Зачёркнутый"
                    onClick={handleToggleLastTextStrike}
                  >
                    <Strikethrough size={12} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="На передний план">
                  <ActionIcon
                    size={24}
                    variant="default"
                    aria-label="На передний план"
                    onClick={() => handleMoveLayer('front')}
                  >
                    <ArrowUpToLine size={12} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="На задний план">
                  <ActionIcon
                    size={24}
                    variant="default"
                    aria-label="На задний план"
                    onClick={() => handleMoveLayer('back')}
                  >
                    <ArrowDownToLine size={12} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            </Group>

            {/* Холст pdfme */}
            <Box style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'auto' }}>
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
                      Загружаем шрифты Montserrat и холст макета…
                    </Text>
                  </Stack>
                </Box>
              )}
              <div
                ref={containerRef}
                data-testid="template-designer"
                style={{ width: '100%', height: '100%', minHeight: 490 }}
              />
            </Box>
          </Paper>
        </Box>
      )}

      {/* Мобильный Drawer «Добавить поле» */}
      <Drawer
        opened={mobileVarsDrawerOpen}
        onClose={() => setMobileVarsDrawerOpen(false)}
        title="Добавить поле (в 1 клик)"
        position="left"
        size="sm"
        zIndex={360}
      >
        {renderVariablesCatalogContent('calc(100dvh - 140px)')}
      </Drawer>

      {/* Модалка переименования и назначения шаблона (из меню «Ещё») */}
      <Modal
      closeOnClickOutside={false}
        opened={renameModalOpen}
        onClose={() => setRenameModalOpen(false)}
        title="Название и назначение шаблона"
        fullScreen={isMobile}
        centered
        size="sm"
      >
        <Stack gap="sm">
          <TextInput
            label="Название шаблона"
            value={name}
            onChange={(e) => {
              setName(e.currentTarget.value);
              setIsDirty(true);
            }}
          />
          <Select
            label="Назначение шаблона"
            value={purpose}
            allowDeselect={false}
            data={PURPOSE_OPTIONS}
            onChange={(v) => {
              setPurpose((v as PrintTemplatePurpose) || 'custom');
              setIsDirty(true);
            }}
          />
          <Select
            label="Категория принтера"
            value={type}
            allowDeselect={false}
            data={[
              { value: 'price_tag', label: 'Ценник на витрину' },
              { value: 'label', label: 'Термоэтикетка IMEI' },
              { value: 'receipt', label: 'Товарный чек / лента' },
              { value: 'document', label: 'Документ А4 / А5' },
            ]}
            onChange={(v) => {
              setType((v as PrintTemplateType) || 'label');
              setIsDirty(true);
            }}
          />
          <Group justify="flex-end" className="crm-sticky-modal-footer">
            <Button color="blue" size="sm" fullWidth={isMobile} onClick={() => setRenameModalOpen(false)}>
              Готово
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Модалка создания нового шаблона */}
      <Modal
      closeOnClickOutside={false}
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

          <Group justify="flex-end" gap="xs" className="crm-sticky-modal-footer">
            <Button variant="default" size="sm" onClick={() => setCreateModalOpen(false)}>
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

      {/* Защита от случайной потери правок при переключении шаблона */}
      <Modal
      closeOnClickOutside={false}
        opened={Boolean(pendingSwitchTemplate)}
        onClose={() => setPendingSwitchTemplate(null)}
        title="Сохранить изменения перед переключением?"
        fullScreen={isMobile}
        centered
        size="sm"
      >
        <Stack gap="sm">
          <Text size="sm">
            В шаблоне <b>«{name}»</b> есть несохранённые правки. Сохранить их перед переходом к{' '}
            <b>«{pendingSwitchTemplate?.name}»</b>?
          </Text>
          <Group justify="flex-end" gap="xs" wrap="wrap" className="crm-sticky-modal-footer">
            <Button variant="default" size="sm" onClick={() => setPendingSwitchTemplate(null)}>
              Отмена
            </Button>
            <Button
              variant="light"
              color="red"
              onClick={() => {
                const next = pendingSwitchTemplate;
                setPendingSwitchTemplate(null);
                setIsDirty(false);
                if (next) onSelectTemplate?.(next);
              }}
            >
              Без сохранения
            </Button>
            <Button
              color="blue"
              loading={busyAction === 'save'}
              onClick={async () => {
                const next = pendingSwitchTemplate;
                const saved = await handleSave();
                if (saved && next) {
                  setPendingSwitchTemplate(null);
                  onSelectTemplate?.(next);
                }
              }}
            >
              Сохранить и переключить
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Подтверждение сброса встроенного пресета к стандарту */}
      <Modal
      closeOnClickOutside={false}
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
          <Group justify="flex-end" gap="xs" className="crm-sticky-modal-footer">
            <Button variant="default" size="sm" onClick={() => setResetConfirmOpen(false)}>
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
