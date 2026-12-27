import {
  filterOperationalWarehouses,
  useVisibleLocations,
} from '../../features/locations/useVisibleLocations';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  CopyButton,
  Divider,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  MantineReactTable,
  useMantineReactTable,
  type MRT_ColumnDef,
  type MRT_Localization,
} from 'mantine-react-table';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  CloudUpload,
  Copy,
  Download,
  FileCheck2,
  FileSpreadsheet,
  Play,
  Plus,
  Printer,
  RotateCcw,
  ScanBarcode,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useStockList, useSubmitInventoryAudit } from '../../api/stock';
import { lookupTacModel } from '../../features/stock/tacDatabase';
import {
  STOCK_STATUS_LABELS,
  type CategoryRecord,
  type InventoryServerLineInput,
  type StaffProfile,
  type StockRow,
  type StorePoint,
  type WarehouseRecord,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  printInventoryDiscrepancyAct,
  type InventoryPrintDiscrepancyRow,
} from '../../features/printing/inventoryActPrint';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import { navigateBack } from '../../hooks/useUrlEntityId';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
  classifyScannedCode,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { exportInventoryToExcel } from '../../utils/excelExport';
import {
  cleanImeiDigits,
  formatDateTime,
  formatMoney,
  generateUuid,
  toKopeks,
} from '../../utils/format';
import {
  CameraScannerModal,
  type LastCameraScanStatus,
} from './CameraScannerModal';
import { triggerScanFeedback } from './inventorySound';

export const INVENTORY_DRAFT_STORAGE_KEY = 'icase_inventory_draft_v1';

export type InventoryCategoryScope =
  | 'all'
  | 'smartphones'
  | 'dyson_tech'
  | 'accessories'
  | `cat:${string}`;

export interface InventoryExpectedItem {
  rowId: string;
  kind: 'serial' | 'quantity';
  unitId: string | null;
  productId: string;
  model: string;
  categoryId: string;
  categoryName: string;
  conditionLabel: string;
  imei: string;
  imei2: string;
  serialNo: string;
  barcode: string;
  sku: string;
  unitStatus: 'in_stock' | 'reserved';
  price: number;
  cost: number | null;
  expectedQty: number;
  countedQty: number;
  found: boolean;
  manualMark: boolean;
  matchedCode: string | null;
  scannedAt: string | null;
}

export interface InventorySurplusItem {
  id: string;
  scannedCode: string;
  model: string;
  categoryName: string;
  originKind: 'other_warehouse' | 'non_stock_status' | 'unknown';
  registeredLocation: string;
  price: number;
  qty: number;
  scannedAt: string;
}

export interface InventoryDraftSession {
  id: string;
  warehouseId: string;
  warehouseName: string;
  pointName: string;
  categoryScope: InventoryCategoryScope;
  categoryLabel: string;
  startedAt: string;
  updatedAt: string;
  startedByName: string;
  items: InventoryExpectedItem[];
  surplusItems: InventorySurplusItem[];
  serverDocId: string | null;
  serverDocNum: string | null;
  serverCountRevision: number;
}

type InventoryResultTab = 'all' | 'found' | 'shortage' | 'surplus';

interface InventoryTableRow {
  id: string;
  sourceType: 'expected' | 'foreign_surplus';
  kind: 'serial' | 'quantity' | 'foreign';
  model: string;
  subtitle: string;
  code: string;
  expectedQty: number;
  countedQty: number;
  price: number;
  cost: number | null;
  statusKind: 'found' | 'shortage' | 'surplus';
  statusLabel: string;
  manualMark: boolean;
  unitStatus?: 'in_stock' | 'reserved';
  expectedItem?: InventoryExpectedItem;
  surplusItem?: InventorySurplusItem;
}

const MRT_RU_LOCALIZATION: Partial<MRT_Localization> = {
  noRecordsToDisplay: 'В выбранной вкладке нет позиций',
  rowsPerPage: 'Строк на странице',
  of: 'из',
  search: 'Поиск',
  showHideColumns: 'Колонки',
  toggleDensity: 'Плотность строк',
  sortByColumnAsc: 'Сортировать по возрастанию',
  sortByColumnDesc: 'Сортировать по убыванию',
  clearSort: 'Сбросить сортировку',
};

const PRESET_CATEGORY_LABELS: Record<string, string> = {
  all: 'Весь склад',
  smartphones: 'Смартфоны',
  dyson_tech: 'Dyson и техника',
  accessories: 'Аксессуары',
};

function matchesCategoryScope(
  row: StockRow,
  scope: InventoryCategoryScope,
  categoryMap: Map<string, CategoryRecord>,
): boolean {
  if (scope === 'all') return true;
  if (scope.startsWith('cat:')) {
    const targetCatId = scope.slice(4);
    const cat = categoryMap.get(row.categoryId);
    return row.categoryId === targetCatId || cat?.parentId === targetCatId;
  }

  const hay = `${row.categoryName} ${row.model}`.toLowerCase();
  const cat = categoryMap.get(row.categoryId);

  const isAccessoryText =
    /аксессуар|чехол|чехлы|кабел|стекл|пленк|плёнк|заряд|адаптер|блок питан|ремеш|держател|переходник|кард|стилус/i.test(
      hay,
    );
  const isDysonOrTechText =
    /dyson|дайсон|стайлер|фен|пылесос|выпрямител|ipad|планшет|macbook|ноутбук|imac|watch|часы|airpods|наушник|колонк|яндекс|станци|playstation|ps5|xbox|steam deck|nintendo|очки|vision/i.test(
      hay,
    );
  const isSmartphoneText =
    /смартфон|телефон|iphone|айфон|samsung|galaxy|xiaomi|redmi|poco|pixel|nothing|honor|huawei|realme|oneplus/i.test(
      hay,
    );

  if (scope === 'accessories') {
    if (!row.isSerialized) return true;
    return isAccessoryText;
  }

  if (scope === 'dyson_tech') {
    return isDysonOrTechText;
  }

  if (scope === 'smartphones') {
    if (isDysonOrTechText || isAccessoryText) return false;
    if (isSmartphoneText) return true;
    return Boolean(row.isSerialized && (cat?.isDevice ?? true));
  }

  return true;
}

function readDraftFromStorage(): InventoryDraftSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(INVENTORY_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<InventoryDraftSession>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.id ||
      !parsed.warehouseId ||
      !Array.isArray(parsed.items)
    ) {
      return null;
    }
    return {
      id: String(parsed.id),
      warehouseId: String(parsed.warehouseId),
      warehouseName: String(parsed.warehouseName ?? 'Склад'),
      pointName: String(parsed.pointName ?? 'Точка'),
      categoryScope: (parsed.categoryScope as InventoryCategoryScope) || 'all',
      categoryLabel: String(parsed.categoryLabel ?? 'Весь склад'),
      startedAt: String(parsed.startedAt ?? new Date().toISOString()),
      updatedAt: String(parsed.updatedAt ?? new Date().toISOString()),
      startedByName: String(parsed.startedByName ?? 'Сотрудник'),
      items: parsed.items,
      surplusItems: Array.isArray(parsed.surplusItems) ? parsed.surplusItems : [],
      serverDocId: parsed.serverDocId ?? null,
      serverDocNum: parsed.serverDocNum ?? null,
      serverCountRevision: Number(parsed.serverCountRevision ?? 0),
    };
  } catch {
    return null;
  }
}

function writeDraftToStorage(draft: InventoryDraftSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!draft) {
      localStorage.removeItem(INVENTORY_DRAFT_STORAGE_KEY);
    } else {
      localStorage.setItem(INVENTORY_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    }
  } catch {
    // ignore quota errors
  }
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (/[";\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function normalizeScanToken(raw: string): string {
  return raw.trim().replace(/\s+/g, '');
}

export interface InventoryPageProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
  onBackToStock: () => void;
}

export function InventoryPage({
  staff,
  currentStore,
  onBackToStock,
}: InventoryPageProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;
  const canPostDiscrepancies = perms.isOwnerOrAdmin;

  const stockQuery = useStockList(staff);
  const submitServerMutation = useSubmitInventoryAudit(staff);

  const {
    locations: visibleLocations,
    defaultLocation,
    archivedIdsSet,
    allPointIdsSet,
  } = useVisibleLocations();

  const rawWarehouses = stockQuery.data?.warehouses ?? [];
  const warehouses = useMemo(
    () =>
      filterOperationalWarehouses(
        rawWarehouses,
        visibleLocations,
        archivedIdsSet,
        allPointIdsSet,
      ),
    [rawWarehouses, visibleLocations, archivedIdsSet, allPointIdsSet],
  );
  const categories = stockQuery.data?.categories ?? [];
  const rawStockRows = stockQuery.data?.rows ?? [];
  const allStockRows = useMemo(
    () =>
      rawStockRows.filter(
        (r) =>
          (!r.warehouseId || !archivedIdsSet.has(r.warehouseId)) &&
          (!r.pointId || !archivedIdsSet.has(r.pointId)),
      ),
    [rawStockRows, archivedIdsSet],
  );

  const categoryMap = useMemo(
    () => new Map<string, CategoryRecord>(categories.map((c) => [c.id, c])),
    [categories],
  );

  const [draft, setDraft] = useState<InventoryDraftSession | null>(() => readDraftFromStorage());
  // Если в браузере уже есть активный черновик (например, после F5 при сканировании 200 устройств),
  // сразу открываем режим сверки, но также даём кнопку возврата к экрану старта.
  const [viewMode, setViewMode] = useState<'setup' | 'audit'>(() =>
    readDraftFromStorage() ? 'audit' : 'setup',
  );

  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  const [selectedCategoryScope, setSelectedCategoryScope] =
    useState<InventoryCategoryScope>('all');

  const [activeTab, setActiveTab] = useState<InventoryResultTab>('all');
  const [tableSearch, setTableSearch] = useState('');
  const [scanInput, setScanInput] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [cameraOpened, setCameraOpened] = useState(false);
  const [finishModalOpened, setFinishModalOpened] = useState(false);
  const [postImmediatelyOnServer, setPostImmediatelyOnServer] = useState(false);
  const [printingAct, setPrintingAct] = useState(false);

  const scanInputRef = useRef<HTMLInputElement | null>(null);

  // Автовыбор склада текущей точки на экране старта
  useEffect(() => {
    if (selectedWarehouseId && warehouses.some((w) => w.id === selectedWarehouseId)) {
      return;
    }
    const preferred =
      (currentStore?.cashWh && warehouses.find((w) => w.id === currentStore.cashWh)?.id) ||
      (defaultLocation?.cashWh && warehouses.find((w) => w.id === defaultLocation.cashWh)?.id) ||
      (currentStore?.id && warehouses.find((w) => w.pointId === currentStore.id)?.id) ||
      warehouses[0]?.id ||
      '';
    if (preferred) {
      setSelectedWarehouseId(preferred);
    }
  }, [warehouses, currentStore, selectedWarehouseId]);

  // Синхронное сохранение каждого изменения сессии в localStorage
  const updateDraft = useCallback(
    (updater: (prev: InventoryDraftSession) => InventoryDraftSession) => {
      setDraft((prev) => {
        if (!prev) return null;
        const next = updater(prev);
        const stamped: InventoryDraftSession = {
          ...next,
          updatedAt: new Date().toISOString(),
        };
        writeDraftToStorage(stamped);
        return stamped;
      });
    },
    [],
  );

  const focusScanInput = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.requestAnimationFrame(() => {
      scanInputRef.current?.focus();
    });
  }, []);

  useEffect(() => {
    if (viewMode === 'audit' && !cameraOpened && !finishModalOpened) {
      focusScanInput();
    }
  }, [viewMode, cameraOpened, finishModalOpened, focusScanInput]);

  const warehouseSelectOptions = useMemo(
    () =>
      warehouses.map((w: WarehouseRecord) => ({
        value: String(w.id),
        label:
          w.pointName && w.pointName !== w.name
            ? `${w.pointName} — ${w.name}`
            : w.name,
      })),
    [warehouses],
  );

  const categorySelectOptions = useMemo(() => {
    const presets = [
      { value: 'all', label: 'Весь склад' },
      { value: 'smartphones', label: 'Смартфоны' },
      { value: 'dyson_tech', label: 'Dyson и техника' },
      { value: 'accessories', label: 'Аксессуары' },
    ];
    if (categories.length === 0) return presets;
    return [
      { group: 'Быстрый фильтр сверки', items: presets },
      {
        group: 'Категории каталога',
        items: categories.map((c) => ({
          value: `cat:${c.id}`,
          label: c.name,
        })),
      },
    ];
  }, [categories]);

  const resolveCategoryScopeLabel = useCallback(
    (scope: InventoryCategoryScope): string => {
      if (PRESET_CATEGORY_LABELS[scope]) return PRESET_CATEGORY_LABELS[scope];
      if (scope.startsWith('cat:')) {
        return categoryMap.get(scope.slice(4))?.name ?? 'Выбранная категория';
      }
      return 'Весь склад';
    },
    [categoryMap],
  );

  // Предпросмотр количества позиций перед стартом новой сессии
  const setupPreviewRows = useMemo(() => {
    if (!selectedWarehouseId) return [];
    return allStockRows.filter(
      (r) =>
        r.warehouseId === selectedWarehouseId &&
        (r.status === 'in_stock' || r.status === 'reserved') &&
        (r.isSerialized || r.qty > 0) &&
        matchesCategoryScope(r, selectedCategoryScope, categoryMap),
    );
  }, [allStockRows, selectedWarehouseId, selectedCategoryScope, categoryMap]);

  const setupPreviewStats = useMemo(() => {
    let serialUnits = 0;
    let quantPositions = 0;
    let quantUnits = 0;
    for (const r of setupPreviewRows) {
      if (r.isSerialized) {
        serialUnits += 1;
      } else {
        quantPositions += 1;
        quantUnits += Math.max(0, r.qty);
      }
    }
    return {
      totalPositions: setupPreviewRows.length,
      serialUnits,
      quantPositions,
      quantUnits,
      totalExpectedUnits: serialUnits + quantUnits,
    };
  }, [setupPreviewRows]);

  const handleStartNewSession = async () => {
    if (!selectedWarehouseId) {
      notifications.show({
        color: 'yellow',
        title: 'Выберите склад',
        message: 'Укажите точку и склад для запуска инвентаризации',
      });
      return;
    }

    const freshRes = await stockQuery.refetch();
    const freshData = freshRes.data ?? stockQuery.data;
    const targetWh = freshData?.warehouses.find((w) => w.id === selectedWarehouseId);
    if (!freshData || !targetWh) {
      notifications.show({
        color: 'red',
        title: 'Не удалось загрузить остатки',
        message: 'Проверьте подключение к серверу и повторите попытку',
      });
      return;
    }

    const freshCatMap = new Map<string, CategoryRecord>(
      freshData.categories.map((c) => [c.id, c]),
    );

    const matchingRows = freshData.rows.filter(
      (r) =>
        r.warehouseId === selectedWarehouseId &&
        (r.status === 'in_stock' || r.status === 'reserved') &&
        (r.isSerialized || r.qty > 0) &&
        matchesCategoryScope(r, selectedCategoryScope, freshCatMap),
    );

    const expectedItems: InventoryExpectedItem[] = matchingRows.map((r) => ({
      rowId: r.rowId,
      kind: r.isSerialized ? 'serial' : 'quantity',
      unitId: r.unitId,
      productId: r.productId,
      model: r.model,
      categoryId: r.categoryId,
      categoryName: r.categoryName,
      conditionLabel: r.conditionLabel,
      imei: r.imei,
      imei2: r.imei2 ?? '',
      serialNo: r.serialNo,
      barcode: r.barcode,
      sku: r.sku,
      unitStatus: r.status === 'reserved' ? 'reserved' : 'in_stock',
      price: r.price,
      cost: showCost ? r.cost : null,
      expectedQty: r.isSerialized ? 1 : Math.max(0, Math.trunc(r.qty)),
      countedQty: 0,
      found: false,
      manualMark: false,
      matchedCode: null,
      scannedAt: null,
    }));

    const nowIso = new Date().toISOString();
    const newSession: InventoryDraftSession = {
      id: generateUuid(),
      warehouseId: targetWh.id,
      warehouseName: targetWh.name,
      pointName: targetWh.pointName || targetWh.name,
      categoryScope: selectedCategoryScope,
      categoryLabel: resolveCategoryScopeLabel(selectedCategoryScope),
      startedAt: nowIso,
      updatedAt: nowIso,
      startedByName: staff.fullName,
      items: expectedItems,
      surplusItems: [],
      serverDocId: null,
      serverDocNum: null,
      serverCountRevision: 0,
    };

    writeDraftToStorage(newSession);
    setDraft(newSession);
    setActiveTab('all');
    setViewMode('audit');

    notifications.show({
      color: 'teal',
      title: 'Сессия инвентаризации запущена',
      message: `${targetWh.name}: загружено позиций — ${expectedItems.length}. Черновик автосохраняется в браузере.`,
    });
  };

  const handleClearDraft = () => {
    writeDraftToStorage(null);
    setDraft(null);
    setFinishModalOpened(false);
    setViewMode('setup');
    notifications.show({
      color: 'blue',
      title: 'Черновик инвентаризации очищен',
      message: 'Можно настроить и начать новую сверку склада',
    });
  };

  /**
   * Главный обработчик сканирования (USB/Bluetooth-сканер + камера html5-qrcode).
   */
  const processScannedCode = useCallback(
    (rawInput: string): LastCameraScanStatus | undefined => {
      const cleanedRaw = normalizeScannerCode(rawInput.trim());
      if (!cleanedRaw || !draft) return undefined;

      if (isEsimEidBarcode(cleanedRaw)) {
        triggerScanFeedback('duplicate', soundEnabled);
        notifications.show({
          color: 'orange',
          title: 'Отсканирован EID (eSIM, 32 цифры)',
          message: 'Это идентификатор eSIM, а не IMEI. Наведите сканер на штрихкод IMEI (15 цифр) или S/N.',
        });
        return {
          code: cleanedRaw,
          label: 'Пропущен EID (нужен IMEI / S/N)',
          color: 'yellow',
        };
      }

      const classified = classifyScannedCode(cleanedRaw);
      const compactUpper = (classified.value || normalizeScanToken(cleanedRaw)).toUpperCase();
      const digitsOnly = cleanImeiDigits(compactUpper);
      const is15DigitImei =
        classified.type === 'imei' ||
        /^\d{15}$/.test(compactUpper) ||
        (digitsOnly.length === 15 && /^\d+$/.test(compactUpper));
      const nowIso = new Date().toISOString();

      // 1. Поиск среди ожидаемых серийных устройств выбранного склада (IMEI, IMEI2, S/N)
      const serialIndex = draft.items.findIndex((item) => {
        if (item.kind !== 'serial') return false;
        const im1 = item.imei.trim().toUpperCase();
        const im2 = item.imei2.trim().toUpperCase();
        const sn = item.serialNo.trim().replace(/\s+/g, '').toUpperCase();
        if (im1 && (im1 === compactUpper || (is15DigitImei && im1 === digitsOnly) || areSerialOrImeiCodesEquivalent(cleanedRaw, im1))) return true;
        if (im2 && (im2 === compactUpper || (is15DigitImei && im2 === digitsOnly) || areSerialOrImeiCodesEquivalent(cleanedRaw, im2))) return true;
        if (sn && (sn === compactUpper || areSerialOrImeiCodesEquivalent(cleanedRaw, sn))) return true;
        return false;
      });

      if (serialIndex >= 0) {
        const matchedItem = draft.items[serialIndex];
        if (matchedItem.found) {
          triggerScanFeedback('duplicate', soundEnabled);
          notifications.show({
            color: 'yellow',
            title: 'Уже отсканировано',
            message: `${matchedItem.model} (${matchedItem.imei || matchedItem.serialNo}) уже отмечен как найденный`,
          });
          return {
            code: cleanedRaw,
            label: 'Уже отсканировано',
            color: 'yellow',
          };
        }

        const canonicalMatchedCode =
          (matchedItem.imei &&
          (matchedItem.imei.toUpperCase() === compactUpper || matchedItem.imei === digitsOnly)
            ? matchedItem.imei
            : matchedItem.imei2 &&
                (matchedItem.imei2.toUpperCase() === compactUpper ||
                  matchedItem.imei2 === digitsOnly)
              ? matchedItem.imei2
              : matchedItem.serialNo) || cleanedRaw;

        updateDraft((prev) => ({
          ...prev,
          items: prev.items.map((it, idx) =>
            idx === serialIndex
              ? {
                  ...it,
                  found: true,
                  countedQty: 1,
                  manualMark: false,
                  matchedCode: canonicalMatchedCode,
                  scannedAt: nowIso,
                }
              : it,
          ),
        }));

        triggerScanFeedback('found', soundEnabled);
        notifications.show({
          color: 'teal',
          title: 'Найдено на складе',
          message: `${matchedItem.model} · ${canonicalMatchedCode}`,
        });
        return {
          code: canonicalMatchedCode,
          label: `Найдено: ${matchedItem.model}`,
          color: 'teal',
        };
      }

      // 2. Поиск среди количественных товаров этого склада по штрихкоду (EAN-13 <-> UPC-A) или артикулу (инкремент +1)
      const quantIndex = draft.items.findIndex((item) => {
        if (item.kind !== 'quantity') return false;
        const bc = item.barcode.trim().replace(/\s+/g, '').toUpperCase();
        const sku = item.sku.trim().replace(/\s+/g, '').toUpperCase();
        return (
          (bc && (bc === compactUpper || areProductBarcodesEquivalent(cleanedRaw, bc))) ||
          (sku && sku === compactUpper)
        );
      });

      if (quantIndex >= 0) {
        const quantItem = draft.items[quantIndex];
        const nextCount = quantItem.countedQty + 1;
        const isOverExpected = nextCount > quantItem.expectedQty;

        updateDraft((prev) => ({
          ...prev,
          items: prev.items.map((it, idx) =>
            idx === quantIndex
              ? {
                  ...it,
                  countedQty: nextCount,
                  found: nextCount >= it.expectedQty,
                  scannedAt: nowIso,
                }
              : it,
          ),
        }));

        if (isOverExpected) {
          triggerScanFeedback('surplus', soundEnabled);
          notifications.show({
            color: 'yellow',
            title: `Излишек по количеству (+${nextCount - quantItem.expectedQty} шт.)`,
            message: `${quantItem.model}: факт ${nextCount} шт. при остатке по базе ${quantItem.expectedQty} шт.`,
          });
          return {
            code: cleanedRaw,
            label: `Излишек (${nextCount}/${quantItem.expectedQty} шт.)`,
            color: 'yellow',
          };
        }

        triggerScanFeedback('found', soundEnabled);
        notifications.show({
          color: 'teal',
          title: 'Количественный товар (+1)',
          message: `${quantItem.model}: посчитано ${nextCount} из ${quantItem.expectedQty} шт.`,
        });
        return {
          code: cleanedRaw,
          label: `${quantItem.model} (${nextCount}/${quantItem.expectedQty})`,
          color: 'teal',
        };
      }

      // 2b. Защита от сканирования общего EAN/UPC-штрихкода коробки вместо IMEI/S/N серийного устройства
      const serialModelByBarcode = draft.items.find((item) => {
        if (item.kind !== 'serial') return false;
        const bc = item.barcode.trim().replace(/\s+/g, '').toUpperCase();
        return Boolean(bc && (bc === compactUpper || areProductBarcodesEquivalent(cleanedRaw, bc)));
      });

      if (serialModelByBarcode) {
        triggerScanFeedback('duplicate', soundEnabled);
        notifications.show({
          color: 'yellow',
          title: 'Отсканируйте IMEI или S/N устройства',
          message: `Код ${cleanedRaw} — это общий штрихкод модели «${serialModelByBarcode.model}». Наведите сканер на штрихкод IMEI / Serial.`,
        });
        return {
          code: cleanedRaw,
          label: 'Нужен IMEI / S/N вместо EAN',
          color: 'yellow',
        };
      }

      // 3. Позиции нет на проверяемом складе — ищем по всей базе CRM (другие точки, ремонты, проданные, в т.ч. S+Serial / IMEI2 / UPC-A)
      const foreignMatch = allStockRows.find((r) => {
        const im1 = r.imei.trim().toUpperCase();
        const im2 = (r.imei2 ?? '').trim().toUpperCase();
        const sn = r.serialNo.trim().replace(/\s+/g, '').toUpperCase();
        const bc = r.barcode.trim().replace(/\s+/g, '').toUpperCase();
        const sku = r.sku.trim().replace(/\s+/g, '').toUpperCase();
        if (
          im1 &&
          (im1 === compactUpper ||
            (is15DigitImei && im1 === digitsOnly) ||
            areSerialOrImeiCodesEquivalent(cleanedRaw, im1))
        ) {
          return true;
        }
        if (
          im2 &&
          (im2 === compactUpper ||
            (is15DigitImei && im2 === digitsOnly) ||
            areSerialOrImeiCodesEquivalent(cleanedRaw, im2))
        ) {
          return true;
        }
        if (
          r.isSerialized &&
          sn &&
          (sn === compactUpper || areSerialOrImeiCodesEquivalent(cleanedRaw, sn))
        ) {
          return true;
        }
        if (
          !r.isSerialized &&
          ((bc && (bc === compactUpper || areProductBarcodesEquivalent(cleanedRaw, bc))) ||
            (sku && sku === compactUpper))
        ) {
          return true;
        }
        return false;
      });

      let originKind: InventorySurplusItem['originKind'] = 'unknown';
      let modelLabel = 'Неизвестное устройство / товар';
      let categoryName = 'Вне каталога';
      let registeredLocation = 'Не числится в базе CRM';
      let price = 0;

      if (foreignMatch) {
        modelLabel = foreignMatch.model;
        categoryName = foreignMatch.categoryName;
        price = foreignMatch.price;
        const stInfo = STOCK_STATUS_LABELS[foreignMatch.status]?.label ?? foreignMatch.status;
        if (
          foreignMatch.warehouseId &&
          foreignMatch.warehouseId !== draft.warehouseId &&
          (foreignMatch.status === 'in_stock' || foreignMatch.status === 'reserved')
        ) {
          originKind = 'other_warehouse';
          registeredLocation = `Числится на: ${foreignMatch.pointName} (${stInfo})`;
        } else {
          originKind = 'non_stock_status';
          registeredLocation = `${foreignMatch.pointName} · Статус в базе: ${stInfo}`;
        }
      } else if (is15DigitImei && digitsOnly.length === 15) {
        // Честная подсказка семейства модели по базе GSMA TAC без выдумывания памяти, цвета или цены
        const tacHit = lookupTacModel(digitsOnly);
        if (tacHit) {
          const brandPrefix = tacHit.brand ? `${tacHit.brand} ` : '';
          const cleanTacTitle = tacHit.model.toLowerCase().startsWith(brandPrefix.trim().toLowerCase())
            ? tacHit.model.trim()
            : `${brandPrefix}${tacHit.model}`.trim();
          if (cleanTacTitle) {
            modelLabel = cleanTacTitle;
            categoryName = 'Распознано по IMEI TAC';
            registeredLocation = 'Не оприходовано в базе CRM (найдено по TAC)';
          }
        }
      }

      const isSerializedSurplus = Boolean(
        foreignMatch?.isSerialized || is15DigitImei || classified.type === 'serial',
      );
      const matchesSurplusEntry = (s: InventorySurplusItem): boolean =>
        s.scannedCode.toUpperCase() === compactUpper ||
        (isSerializedSurplus && areSerialOrImeiCodesEquivalent(cleanedRaw, s.scannedCode));

      const existingSurplus = draft.surplusItems.find(matchesSurplusEntry);

      if (existingSurplus && isSerializedSurplus) {
        triggerScanFeedback('duplicate', soundEnabled);
        notifications.show({
          color: 'yellow',
          title: 'Уже добавлено в излишки',
          message: `${modelLabel} (${cleanedRaw}) — ${registeredLocation}`,
        });
        return {
          code: cleanedRaw,
          label: 'Уже в излишках',
          color: 'yellow',
        };
      }

      updateDraft((prev) => {
        const idx = prev.surplusItems.findIndex(matchesSurplusEntry);
        if (idx >= 0) {
          return {
            ...prev,
            surplusItems: prev.surplusItems.map((s, i) =>
              i === idx ? { ...s, qty: s.qty + 1, scannedAt: nowIso } : s,
            ),
          };
        }
        const nextEntry: InventorySurplusItem = {
          id: generateUuid(),
          scannedCode: cleanedRaw,
          model: modelLabel,
          categoryName,
          originKind,
          registeredLocation,
          price,
          qty: 1,
          scannedAt: nowIso,
        };
        return {
          ...prev,
          surplusItems: [nextEntry, ...prev.surplusItems],
        };
      });

      triggerScanFeedback('surplus', soundEnabled);
      notifications.show({
        color: 'orange',
        title: foreignMatch ? 'Чужой склад / вне остатка точки' : 'Излишек (код не найден в базе)',
        message: `${modelLabel} (${cleanedRaw}) — ${registeredLocation}`,
      });

      return {
        code: cleanedRaw,
        label: foreignMatch ? `Чужая точка: ${foreignMatch.warehouseName}` : 'Излишек (нет в базе)',
        color: 'orange',
      };
    },
    [draft, allStockRows, soundEnabled, updateDraft],
  );

  const handleScanFormSubmit = () => {
    const val = scanInput.trim();
    if (!val) {
      focusScanInput();
      return;
    }
    processScannedCode(val);
    setScanInput('');
    focusScanInput();
  };

  const handleToggleManualSerialFound = useCallback(
    (rowId: string) => {
      const nowIso = new Date().toISOString();
      updateDraft((prev) => ({
        ...prev,
        items: prev.items.map((it) => {
          if (it.rowId !== rowId || it.kind !== 'serial') return it;
          const nextFound = !it.found;
          const fallbackCode = it.imei || it.serialNo || it.imei2 || null;
          return {
            ...it,
            found: nextFound,
            countedQty: nextFound ? 1 : 0,
            manualMark: nextFound,
            matchedCode: nextFound ? it.matchedCode || fallbackCode : null,
            scannedAt: nextFound ? nowIso : null,
          };
        }),
      }));
    },
    [updateDraft],
  );

  const handleChangeQuantitativeCount = useCallback(
    (rowId: string, nextVal: number) => {
      const safeQty = Math.max(0, Math.trunc(Number.isFinite(nextVal) ? nextVal : 0));
      const nowIso = new Date().toISOString();
      updateDraft((prev) => ({
        ...prev,
        items: prev.items.map((it) => {
          if (it.rowId !== rowId || it.kind !== 'quantity') return it;
          return {
            ...it,
            countedQty: safeQty,
            found: safeQty >= it.expectedQty,
            scannedAt: nowIso,
          };
        }),
      }));
    },
    [updateDraft],
  );

  const handleRemoveSurplusEntry = useCallback(
    (surplusId: string) => {
      updateDraft((prev) => ({
        ...prev,
        surplusItems: prev.surplusItems.filter((s) => s.id !== surplusId),
      }));
    },
    [updateDraft],
  );

  // Расчёт сводных метрик прогресса и акта расхождений (в копейках для точности)
  const metrics = useMemo(() => {
    if (!draft) {
      return {
        expectedUnits: 0,
        foundMatchedUnits: 0,
        actualTotalUnits: 0,
        shortageUnits: 0,
        surplusUnits: 0,
        shortageRetailRub: 0,
        surplusRetailRub: 0,
        netRetailDiffRub: 0,
        progressPct: 0,
        foundRowsCount: 0,
        shortageRowsCount: 0,
        surplusRowsCount: 0,
      };
    }

    let expectedUnits = 0;
    let foundMatchedUnits = 0;
    let shortageUnits = 0;
    let quantOverUnits = 0;
    let shortageKopeks = 0;
    let surplusKopeks = 0;
    let foundRowsCount = 0;
    let shortageRowsCount = 0;
    let quantSurplusRowsCount = 0;

    for (const it of draft.items) {
      expectedUnits += it.expectedQty;
      if (it.kind === 'serial') {
        if (it.found) {
          foundMatchedUnits += 1;
          foundRowsCount += 1;
        } else {
          shortageUnits += 1;
          shortageRowsCount += 1;
          shortageKopeks += toKopeks(it.price);
        }
      } else {
        const matched = Math.min(it.expectedQty, it.countedQty);
        foundMatchedUnits += matched;
        if (it.countedQty < it.expectedQty) {
          const diff = it.expectedQty - it.countedQty;
          shortageUnits += diff;
          shortageRowsCount += 1;
          shortageKopeks += toKopeks(it.price) * diff;
        } else if (it.countedQty === it.expectedQty) {
          foundRowsCount += 1;
        } else {
          foundRowsCount += 1;
          const over = it.countedQty - it.expectedQty;
          quantOverUnits += over;
          quantSurplusRowsCount += 1;
          surplusKopeks += toKopeks(it.price) * over;
        }
      }
    }

    let foreignUnits = 0;
    for (const s of draft.surplusItems) {
      foreignUnits += s.qty;
      surplusKopeks += toKopeks(s.price) * s.qty;
    }

    const surplusUnits = quantOverUnits + foreignUnits;
    const progressPct =
      expectedUnits > 0 ? Math.min(100, Math.round((foundMatchedUnits / expectedUnits) * 100)) : 100;

    return {
      expectedUnits,
      foundMatchedUnits,
      actualTotalUnits: foundMatchedUnits + surplusUnits,
      shortageUnits,
      surplusUnits,
      shortageRetailRub: shortageKopeks / 100,
      surplusRetailRub: surplusKopeks / 100,
      netRetailDiffRub: (surplusKopeks - shortageKopeks) / 100,
      progressPct,
      foundRowsCount,
      shortageRowsCount,
      surplusRowsCount: draft.surplusItems.length + quantSurplusRowsCount,
    };
  }, [draft]);

  // Построение строк таблицы по выбранной вкладке
  const tableRows = useMemo<InventoryTableRow[]>(() => {
    if (!draft) return [];

    const expectedMapped: InventoryTableRow[] = draft.items.map((it) => {
      const code =
        it.kind === 'serial'
          ? it.imei || it.serialNo || it.imei2 || '—'
          : it.barcode || it.sku || 'Без штрихкода';

      let statusKind: InventoryTableRow['statusKind'] = 'shortage';
      let statusLabel = 'Недостача';
      if (it.kind === 'serial') {
        if (it.found) {
          statusKind = 'found';
          statusLabel = it.manualMark ? 'Найдено (вручную)' : 'Найдено';
        }
      } else if (it.countedQty === it.expectedQty) {
        statusKind = 'found';
        statusLabel = 'Совпадает';
      } else if (it.countedQty > it.expectedQty) {
        statusKind = 'surplus';
        statusLabel = `Излишек (+${it.countedQty - it.expectedQty} шт.)`;
      } else {
        statusKind = 'shortage';
        statusLabel = `Недостача (−${it.expectedQty - it.countedQty} шт.)`;
      }

      return {
        id: it.rowId,
        sourceType: 'expected',
        kind: it.kind,
        model: it.model,
        subtitle: `${it.categoryName} · ${it.conditionLabel}${it.unitStatus === 'reserved' ? ' · В резерве' : ''}`,
        code,
        expectedQty: it.expectedQty,
        countedQty: it.kind === 'serial' ? (it.found ? 1 : 0) : it.countedQty,
        price: it.price,
        cost: showCost ? it.cost : null,
        statusKind,
        statusLabel,
        manualMark: it.manualMark,
        unitStatus: it.unitStatus,
        expectedItem: it,
      };
    });

    const foreignMapped: InventoryTableRow[] = draft.surplusItems.map((s) => ({
      id: `surplus:${s.id}`,
      sourceType: 'foreign_surplus',
      kind: 'foreign',
      model: s.model,
      subtitle: s.registeredLocation,
      code: s.scannedCode,
      expectedQty: 0,
      countedQty: s.qty,
      price: s.price,
      cost: null,
      statusKind: 'surplus',
      statusLabel:
        s.originKind === 'other_warehouse'
          ? 'Чужая точка'
          : s.originKind === 'non_stock_status'
            ? 'Вне остатка'
            : 'Излишек',
      manualMark: false,
      surplusItem: s,
    }));

    let baseList: InventoryTableRow[];
    if (activeTab === 'found') {
      baseList = expectedMapped.filter(
        (r) => r.statusKind === 'found' || (r.kind === 'quantity' && r.countedQty >= r.expectedQty),
      );
    } else if (activeTab === 'shortage') {
      baseList = expectedMapped.filter((r) => r.statusKind === 'shortage');
    } else if (activeTab === 'surplus') {
      baseList = [
        ...foreignMapped,
        ...expectedMapped.filter((r) => r.statusKind === 'surplus'),
      ];
    } else {
      baseList = [...expectedMapped, ...foreignMapped];
    }

    const q = tableSearch.trim().toLowerCase();
    if (!q) return baseList;
    return baseList.filter(
      (r) =>
        r.model.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.subtitle.toLowerCase().includes(q),
    );
  }, [draft, activeTab, tableSearch, showCost]);

  const mrtState = useResponsiveMrtState(
    {
      price: false,
    },
    isMobile,
  );

  const columns = useMemo<MRT_ColumnDef<InventoryTableRow>[]>(
    () => [
      {
        accessorKey: 'model',
        header: 'Модель / Принадлежность',
        size: 250,
        Cell: ({ row }) => {
          const item = row.original;
          return (
            <Box>
              <Text fw={600} size="sm" lineClamp={2} lh={1.3}>
                {item.model}
              </Text>
              <Text
                size="xs"
                c={item.sourceType === 'foreign_surplus' ? 'orange.8' : 'dimmed'}
                fw={item.sourceType === 'foreign_surplus' ? 600 : 400}
                mt={2}
              >
                {item.subtitle}
              </Text>
            </Box>
          );
        },
      },
      {
        accessorKey: 'code',
        header: 'IMEI / S/N / Код',
        size: 190,
        Cell: ({ row }) => {
          const code = row.original.code;
          if (!code || code === '—' || code === 'Без штрихкода') {
            return (
              <Text size="xs" c="dimmed">
                {code || '—'}
              </Text>
            );
          }
          return (
            <Group gap={6} wrap="nowrap">
              <Text size="xs" fw={600} className="mono-imei">
                {code}
              </Text>
              <CopyButton value={code} timeout={1500}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? 'Скопировано' : 'Скопировать код'} withArrow>
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      color={copied ? 'teal' : 'gray'}
                      onClick={copy}
                      aria-label="Скопировать IMEI или серийный номер"
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </ActionIcon>
                  </Tooltip>
                )}
              </CopyButton>
            </Group>
          );
        },
      },
      {
        id: 'quantities',
        header: 'По базе / Факт',
        size: 210,
        Cell: ({ row }) => {
          const item = row.original;
          if (item.kind === 'quantity') {
            return (
              <Group gap="xs" wrap="nowrap" align="center">
                <Badge size="sm" variant="outline" color="gray" className="tabular-nums">
                  База: {item.expectedQty} шт.
                </Badge>
                <NumberInput
                  size="xs"
                  min={0}
                  max={99999}
                  step={1}
                  allowDecimal={false}
                  value={item.countedQty}
                  onChange={(val) =>
                    handleChangeQuantitativeCount(item.id, Number(val) || 0)
                  }
                  aria-label={`Фактический остаток ${item.model}`}
                  styles={{
                    input: {
                      width: 76,
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                    },
                  }}
                />
                <Tooltip label="Добавить +1 шт.">
                  <ActionIcon
                    size="sm"
                    variant="light"
                    color="blue"
                    onClick={() =>
                      handleChangeQuantitativeCount(item.id, item.countedQty + 1)
                    }
                    aria-label="Добавить 1 штуку"
                  >
                    <Plus size={13} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            );
          }

          return (
            <Text size="xs" fw={600} className="tabular-nums">
              {item.expectedQty} шт. →{' '}
              <Text
                span
                fw={700}
                c={
                  item.statusKind === 'found'
                    ? 'teal.7'
                    : item.statusKind === 'surplus'
                      ? 'orange.7'
                      : 'red.7'
                }
              >
                {item.countedQty} шт.
              </Text>
            </Text>
          );
        },
      },
      {
        accessorKey: 'price',
        header: 'Цена (розница)',
        size: 135,
        Cell: ({ row }) => (
          <Text size="xs" fw={600} className="tabular-nums">
            {row.original.price > 0 ? formatMoney(row.original.price) : '—'}
          </Text>
        ),
      },
      {
        id: 'status',
        header: 'Статус',
        size: 155,
        Cell: ({ row }) => {
          const item = row.original;
          const color =
            item.statusKind === 'found'
              ? 'teal'
              : item.statusKind === 'surplus'
                ? 'yellow'
                : 'red';
          return (
            <Badge size="sm" variant="light" color={color}>
              {item.statusLabel}
            </Badge>
          );
        },
      },
      {
        id: 'actions',
        header: 'Действие',
        size: 150,
        enableSorting: false,
        enableHiding: false,
        Cell: ({ row }) => {
          const item = row.original;
          if (item.kind === 'serial') {
            return (
              <Button
                size="compact-xs"
                variant={item.countedQty > 0 ? 'subtle' : 'light'}
                color={item.countedQty > 0 ? 'gray' : 'teal'}
                leftSection={item.countedQty > 0 ? <RotateCcw size={12} /> : <Check size={12} />}
                onClick={() => handleToggleManualSerialFound(item.id)}
              >
                {item.countedQty > 0 ? 'Снять отметку' : 'Найден'}
              </Button>
            );
          }

          if (item.kind === 'quantity') {
            const isMatched = item.countedQty === item.expectedQty;
            return (
              <Button
                size="compact-xs"
                variant={isMatched ? 'subtle' : 'light'}
                color={isMatched ? 'gray' : 'teal'}
                leftSection={<Check size={12} />}
                disabled={isMatched}
                onClick={() => handleChangeQuantitativeCount(item.id, item.expectedQty)}
              >
                Найден ({item.expectedQty})
              </Button>
            );
          }

          if (item.surplusItem) {
            return (
              <Button
                size="compact-xs"
                variant="subtle"
                color="red"
                leftSection={<Trash2 size={12} />}
                onClick={() => handleRemoveSurplusEntry(item.surplusItem!.id)}
              >
                Удалить
              </Button>
            );
          }
          return null;
        },
      },
    ],
    [
      handleChangeQuantitativeCount,
      handleRemoveSurplusEntry,
      handleToggleManualSerialFound,
    ],
  );

  const table = useMantineReactTable({
    columns,
    data: tableRows,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableStickyHeader: true,
    localization: MRT_RU_LOCALIZATION,
    mantineTableContainerProps: RESPONSIVE_MRT_CONTAINER_PROPS,
    mantinePaperProps: {
      shadow: 'none',
      style: {
        border: '1px solid #E2E8F0',
        backgroundColor: '#FFFFFF',
      },
    },
    initialState: {
      pagination: { pageSize: 25, pageIndex: 0 },
    },
    state: {
      density: mrtState.density,
      columnVisibility: mrtState.columnVisibility,
    },
    onDensityChange: mrtState.onDensityChange,
    onColumnVisibilityChange: mrtState.onColumnVisibilityChange,
  });

  // Строки расхождений для печати A4-акта и экспорта CSV
  const discrepancyPrintRows = useMemo<InventoryPrintDiscrepancyRow[]>(() => {
    if (!draft) return [];
    const list: InventoryPrintDiscrepancyRow[] = [];
    let idx = 1;

    for (const it of draft.items) {
      const actual = it.kind === 'serial' ? (it.found ? 1 : 0) : it.countedQty;
      const delta = actual - it.expectedQty;
      if (delta === 0) continue;
      list.push({
        index: idx++,
        model: it.model,
        code:
          it.kind === 'serial'
            ? it.imei || it.serialNo || it.imei2 || '—'
            : it.barcode || it.sku || '—',
        expectedQty: it.expectedQty,
        actualQty: actual,
        deltaLabel: delta > 0 ? `+${delta}` : String(delta),
        statusLabel: delta < 0 ? 'Недостача' : 'Излишек',
        retailImpactText: `${delta > 0 ? '+' : '−'}${formatMoney(Math.abs(delta) * it.price)}`,
      });
    }

    for (const s of draft.surplusItems) {
      list.push({
        index: idx++,
        model: `${s.model} (${s.registeredLocation})`,
        code: s.scannedCode,
        expectedQty: 0,
        actualQty: s.qty,
        deltaLabel: `+${s.qty}`,
        statusLabel: s.originKind === 'other_warehouse' ? 'Чужая точка' : 'Излишек',
        retailImpactText: s.price > 0 ? `+${formatMoney(s.price * s.qty)}` : '—',
      });
    }

    return list;
  }, [draft]);

  const [exportingActExcel, setExportingActExcel] = useState(false);

  const handleExportActExcel = async () => {
    if (!draft) return;
    setExportingActExcel(true);
    try {
      await exportInventoryToExcel(draft, metrics, {
        canViewCostPrice: showCost,
      });
      notifications.show({
        color: 'teal',
        title: 'Акт инвентаризации выгружен в Excel (.xlsx)',
        message: 'Сформированы листы «Сводка и расхождения» и «Полный список»',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка формирования Excel',
        message: err instanceof Error ? err.message : 'Не удалось сформировать .xlsx отчёт',
      });
    } finally {
      setExportingActExcel(false);
    }
  };

  const handleExportActCsv = () => {
    if (!draft) return;

    const headers = [
      'Тип записи',
      'Модель',
      'Категория / Примечание по базе',
      'IMEI / S/N / Штрихкод',
      'По базе (шт.)',
      'Факт (шт.)',
      'Отклонение (шт.)',
      'Статус сверки',
      ...(showCost ? ['Себестоимость ед. (₽)'] : []),
      'Розничная цена ед. (₽)',
      'Сумма отклонения в рознице (₽)',
    ];

    const lines: string[] = [
      [
        'АКТ ИНВЕНТАРИЗАЦИИ',
        draft.serverDocNum || `ЧЕРНОВИК-${draft.id.slice(0, 8).toUpperCase()}`,
        `${draft.pointName} (${draft.warehouseName})`,
        `Категория: ${draft.categoryLabel}`,
        `По базе: ${metrics.expectedUnits}`,
        `Найдено: ${metrics.foundMatchedUnits}`,
        `Недостача: ${metrics.shortageUnits}`,
        `Излишки: ${metrics.surplusUnits}`,
      ]
        .map(escapeCsvCell)
        .join(';'),
      headers.map(escapeCsvCell).join(';'),
    ];

    for (const it of draft.items) {
      const actual = it.kind === 'serial' ? (it.found ? 1 : 0) : it.countedQty;
      const delta = actual - it.expectedQty;
      const statusText =
        delta === 0
          ? it.manualMark
            ? 'Найдено (вручную)'
            : 'Найдено'
          : delta < 0
            ? 'Недостача'
            : 'Излишек';
      const diffRub = (toKopeks(it.price) * delta) / 100;
      const code =
        it.kind === 'serial'
          ? it.imei || it.serialNo || it.imei2 || '—'
          : it.barcode || it.sku || '—';

      const rowCells: Array<string | number> = [
        it.kind === 'serial' ? 'Серийное устройство' : 'Количественный товар',
        it.model,
        it.categoryName,
        code,
        it.expectedQty,
        actual,
        delta,
        statusText,
        ...(showCost ? [it.cost != null ? it.cost : ''] : []),
        it.price,
        diffRub,
      ];
      lines.push(rowCells.map(escapeCsvCell).join(';'));
    }

    for (const s of draft.surplusItems) {
      const diffRub = (toKopeks(s.price) * s.qty) / 100;
      const rowCells: Array<string | number> = [
        'Вне остатка точки',
        s.model,
        s.registeredLocation,
        s.scannedCode,
        0,
        s.qty,
        s.qty,
        s.originKind === 'other_warehouse' ? 'Чужая точка' : 'Излишек',
        ...(showCost ? [''] : []),
        s.price,
        diffRub,
      ];
      lines.push(rowCells.map(escapeCsvCell).join(';'));
    }

    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `icase-inventory-act-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    notifications.show({
      color: 'teal',
      title: 'Акт расхождений выгружен в CSV',
      message: `Файл icase-inventory-act-${dateStamp}.csv сохранён`,
    });
  };

  const handlePrintAct = async () => {
    if (!draft) return;
    setPrintingAct(true);
    try {
      await printInventoryDiscrepancyAct({
        docTitle: 'Акт инвентаризации склада',
        docNumber: draft.serverDocNum || draft.id.slice(0, 8).toUpperCase(),
        warehouseLabel: `${draft.pointName} (${draft.warehouseName})`,
        categoryLabel: draft.categoryLabel,
        auditorName: draft.startedByName,
        startedAt: draft.startedAt,
        printedAt: new Date().toISOString(),
        expectedTotal: metrics.expectedUnits,
        foundTotal: metrics.foundMatchedUnits,
        shortageCount: metrics.shortageUnits,
        surplusCount: metrics.surplusUnits,
        shortageRetailSum: metrics.shortageRetailRub,
        surplusRetailSum: metrics.surplusRetailRub,
        netRetailDiff: metrics.netRetailDiffRub,
        rows: discrepancyPrintRows,
      });
    } finally {
      setPrintingAct(false);
    }
  };

  const handleSendToServer = async () => {
    if (!draft) return;

    // Группируем все ожидаемые позиции сессии по productId в соответствии с контрактом save_stock_document (0061_inventory_counts.sql)
    const grouped = new Map<string, InventoryServerLineInput>();

    for (const it of draft.items) {
      const existing = grouped.get(it.productId) ?? {
        productId: it.productId,
        isSerialized: it.kind === 'serial',
        expected: 0,
        counted: 0,
        cost: it.cost ?? 0,
        salePrice: it.price,
        unitIds: [],
        foundCodes: [],
      };

      if (it.kind === 'serial') {
        existing.expected += 1;
        if (it.unitId) {
          existing.unitIds.push(it.unitId);
        }
        if (it.found) {
          const codeForServer = (it.matchedCode || it.imei || it.serialNo || it.imei2).trim();
          if (codeForServer) {
            existing.foundCodes.push(codeForServer);
            existing.counted += 1;
          }
        }
      } else {
        existing.expected += it.expectedQty;
        existing.counted += it.countedQty;
      }

      grouped.set(it.productId, existing);
    }

    const serverLines = Array.from(grouped.values());
    if (serverLines.length === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Нет складских строк для документа',
        message: 'Выбранный склад пуст — используйте экспорт CSV или печать акта',
      });
      return;
    }

    const canPostFull =
      postImmediatelyOnServer && canPostDiscrepancies && draft.categoryScope === 'all';

    try {
      const res = await submitServerMutation.mutateAsync({
        requestId: generateUuid(),
        existingDocId: draft.serverDocId,
        countRevision: draft.serverCountRevision,
        warehouseId: draft.warehouseId,
        note: `Инвентаризация (${draft.categoryLabel}) · Найдено ${metrics.foundMatchedUnits}/${metrics.expectedUnits}, недостача ${metrics.shortageUnits}, излишки ${metrics.surplusUnits}`,
        postImmediately: canPostFull,
        lines: serverLines,
      });

      updateDraft((prev) => ({
        ...prev,
        serverDocId: res.docId || prev.serverDocId,
        serverDocNum: res.docNum || prev.serverDocNum,
        serverCountRevision: res.countRevision,
      }));

      notifications.show({
        color: 'teal',
        title: res.posted
          ? `Документ ${res.docNum} проведён`
          : `Документ ${res.docNum} сохранён на сервере`,
        message: res.posted
          ? 'Остатки склада скорректированы по результатам инвентаризации'
          : 'Акт инвентаризации записан в журнал складских документов (stock_docs)',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка отправки документа на сервер',
        message: err instanceof Error ? err.message : 'Не удалось сохранить документ инвентаризации',
      });
    }
  };

  /* ── ШАГ 1. ЭКРАН СТАРТА И ВОССТАНОВЛЕНИЯ ЧЕРНОВИКА ───────────────────────── */
  if (viewMode === 'setup' || !draft) {
    return (
      <Stack gap="md" className="crm-page-shell">
        <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box>
              <Group gap="xs" align="center" wrap="wrap">
                <ClipboardCheck size={22} color="#2563EB" />
                <Title order={3}>Инвентаризация склада</Title>
                <Badge variant="light" color="blue">
                  IMEI · S/N · Аксессуары
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={4}>
                Потоковая сверка остатков с USB/Bluetooth-сканером или камерой смартфона,
                автосохранением черновика в браузере и формированием акта расхождений.
              </Text>
            </Box>

            <Button
              variant="default"
              leftSection={<ArrowLeft size={16} />}
              onClick={() => navigateBack(onBackToStock)}
            >
              Назад к складу
            </Button>
          </Group>
        </Paper>

        {draft && (
          <Paper
            p="md"
            style={{
              border: '1px solid #0D9488',
              backgroundColor: '#F0FDFA',
            }}
          >
            <Group justify="space-between" align="center" wrap="wrap" gap="md">
              <Box style={{ flex: 1, minWidth: 240 }}>
                <Group gap="xs" align="center" wrap="wrap">
                  <Badge color="teal" variant="filled">
                    Сохранённый черновик в памяти браузера
                  </Badge>
                  {draft.serverDocNum && (
                    <Badge color="blue" variant="light">
                      Документ {draft.serverDocNum}
                    </Badge>
                  )}
                </Group>
                <Text fw={700} size="md" mt={6}>
                  {draft.pointName} — {draft.warehouseName} ({draft.categoryLabel})
                </Text>
                <Text size="xs" c="dimmed" mt={2} className="tabular-nums">
                  Начата: {formatDateTime(draft.startedAt)} · Найдено {metrics.foundMatchedUnits} из{' '}
                  {metrics.expectedUnits} шт. · Излишков: {metrics.surplusUnits} шт.
                </Text>
              </Box>

              <Group gap="xs" wrap="wrap" style={{ width: isMobile ? '100%' : 'auto' }}>
                <Button
                  color="teal"
                  leftSection={<Play size={16} />}
                  style={{ flex: isMobile ? 1 : undefined }}
                  onClick={() => setViewMode('audit')}
                >
                  Продолжить незавершённую сверку
                </Button>
                <Button
                  variant="subtle"
                  color="red"
                  leftSection={<Trash2 size={15} />}
                  onClick={handleClearDraft}
                >
                  Очистить черновик
                </Button>
              </Group>
            </Group>
          </Paper>
        )}

        <Paper p="lg" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="md">
            <Box>
              <Text fw={700} size="md">
                Параметры новой сверки остатков
              </Text>
              <Text size="xs" c="dimmed">
                Выберите проверяемый склад и область товаров. Система зафиксирует текущий снимок
                остатков базы для потокового сканирования.
              </Text>
            </Box>

            {stockQuery.isLoading ? (
              <Group gap="sm" py="md">
                <Loader size="sm" />
                <Text size="sm" c="dimmed">
                  Загрузка складов и актуальных остатков…
                </Text>
              </Group>
            ) : (
              <>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                  <Select
                    label="Точка / Склад"
                    placeholder="Выберите склад для пересчёта"
                    data={warehouseSelectOptions}
                    value={selectedWarehouseId || null}
                    onChange={(v) => setSelectedWarehouseId(v || '')}
                    searchable
                    withAsterisk
                  />

                  <Select
                    label="Категория сверки"
                    data={categorySelectOptions}
                    value={selectedCategoryScope}
                    onChange={(v) =>
                      setSelectedCategoryScope((v as InventoryCategoryScope) || 'all')
                    }
                    searchable
                  />
                </SimpleGrid>

                <Paper
                  p="md"
                  style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}
                >
                  <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                    <Box>
                      <Text size="xs" c="dimmed">
                        Серийных устройств (IMEI / S/N)
                      </Text>
                      <Text fw={700} size="lg" className="tabular-nums">
                        {setupPreviewStats.serialUnits} шт.
                      </Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">
                        Количественных товаров
                      </Text>
                      <Text fw={700} size="lg" className="tabular-nums">
                        {setupPreviewStats.quantPositions} наим. ({setupPreviewStats.quantUnits}{' '}
                        шт.)
                      </Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">
                        Всего единиц к проверке
                      </Text>
                      <Text fw={700} size="lg" c="blue" className="tabular-nums">
                        {setupPreviewStats.totalExpectedUnits} шт.
                      </Text>
                    </Box>
                  </SimpleGrid>
                </Paper>

                {draft && (
                  <Alert color="yellow" variant="light" icon={<AlertTriangle size={16} />}>
                    Запуск новой сверки перезапишет текущий сохранённый черновик в этом браузере.
                  </Alert>
                )}

                <Group justify="flex-end">
                  <Button
                    size="md"
                    color="blue"
                    leftSection={<ScanBarcode size={18} />}
                    loading={stockQuery.isFetching}
                    disabled={!selectedWarehouseId}
                    onClick={() => void handleStartNewSession()}
                    fullWidth={isMobile}
                  >
                    Начать сверку
                  </Button>
                </Group>
              </>
            )}
          </Stack>
        </Paper>
      </Stack>
    );
  }

  /* ── ШАГ 2 И ШАГ 3. ПОТОКОВОЕ СКАНИРОВАНИЕ И АКТ РАСХОЖДЕНИЙ ──────────────── */
  return (
    <Stack gap="md" className="crm-page-shell">
      {/* Закреплённая сверху панель прогресса */}
      <Paper
        p="sm"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 25,
          border: '1px solid #CBD5E1',
          backgroundColor: '#FFFFFF',
          boxShadow: '0 2px 8px rgba(15, 23, 42, 0.05)',
        }}
      >
        <Stack gap="xs">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Group gap="xs" wrap="wrap" align="center">
              <ActionIcon
                variant="default"
                size="md"
                onClick={() => navigateBack(onBackToStock)}
                aria-label="Вернуться к складу"
              >
                <ArrowLeft size={16} />
              </ActionIcon>
              <Box>
                <Group gap={6} wrap="wrap" align="center">
                  <Text fw={700} size="sm">
                    {draft.pointName} · {draft.warehouseName}
                  </Text>
                  <Badge size="xs" variant="outline" color="blue">
                    {draft.categoryLabel}
                  </Badge>
                  {draft.serverDocNum && (
                    <Badge size="xs" variant="filled" color="teal">
                      {draft.serverDocNum}
                    </Badge>
                  )}
                </Group>
              </Box>
            </Group>

            <Group gap={6} wrap="wrap">
              <Badge
                size="md"
                color="teal"
                variant="light"
                className="tabular-nums"
              >
                Найдено: {metrics.foundMatchedUnits} / {metrics.expectedUnits}
              </Badge>
              <Badge
                size="md"
                color="red"
                variant="light"
                className="tabular-nums"
              >
                Недостача: {metrics.shortageUnits}
              </Badge>
              <Badge
                size="md"
                color="yellow"
                variant="light"
                className="tabular-nums"
              >
                Излишек / Не с этой точки: {metrics.surplusUnits}
              </Badge>
            </Group>

            <Group gap="xs" wrap="wrap" style={{ width: isMobile ? '100%' : 'auto' }}>
              <Button
                size="xs"
                variant="default"
                onClick={() => setViewMode('setup')}
              >
                Склад / Новая
              </Button>
              <Button
                size="xs"
                color="blue"
                leftSection={<FileCheck2 size={15} />}
                style={{ flex: isMobile ? 1 : undefined }}
                onClick={() => setFinishModalOpened(true)}
              >
                Завершить и сформировать акт
              </Button>
            </Group>
          </Group>

          <Progress
            value={metrics.progressPct}
            color={metrics.progressPct >= 100 ? 'teal' : 'blue'}
            size="md"
            radius="xl"
          />
        </Stack>
      </Paper>

      {/* Поле быстрого потокового сканирования (USB/Bluetooth + Камера) */}
      <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="xs">
          <Group align="stretch" gap="xs" wrap="wrap">
            <TextInput
              ref={scanInputRef}
              autoFocus={!isMobile}
              value={scanInput}
              onChange={(e) => setScanInput(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleScanFormSubmit();
                }
              }}
              placeholder="Отсканируйте IMEI, S/N или штрихкод и нажмите Enter…"
              leftSection={<ScanBarcode size={18} color="#2563EB" />}
              rightSection={
                scanInput ? (
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    onClick={() => {
                      setScanInput('');
                      focusScanInput();
                    }}
                    aria-label="Очистить поле сканирования"
                  >
                    <X size={14} />
                  </ActionIcon>
                ) : null
              }
              style={{ flex: 1, minWidth: isMobile ? '100%' : 280 }}
              styles={{
                input: {
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                  fontWeight: 600,
                },
              }}
            />

            <Group gap="xs" wrap="nowrap" style={{ width: isMobile ? '100%' : 'auto' }}>
              <Button
                variant="light"
                color="blue"
                onClick={handleScanFormSubmit}
                style={{ flex: isMobile ? 1 : undefined }}
              >
                Проверить код
              </Button>

              <Button
                variant="filled"
                color="teal"
                leftSection={<Camera size={16} />}
                onClick={() => setCameraOpened(true)}
                style={{ flex: isMobile ? 1 : undefined }}
              >
                Камера
              </Button>

              <Tooltip label={soundEnabled ? 'Звук сканера включён' : 'Звук сканера выключен'}>
                <ActionIcon
                  variant="default"
                  size="lg"
                  onClick={() => setSoundEnabled((v) => !v)}
                  aria-label="Переключить звуковой сигнал"
                >
                  {soundEnabled ? <Volume2 size={17} /> : <VolumeX size={17} />}
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>

          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Text size="xs" c="dimmed">
              Черновик автоматически сохраняется в <code>localStorage</code> после каждого скана
              (обновлён: {formatDateTime(draft.updatedAt)}).
            </Text>

            <TextInput
              size="xs"
              placeholder="Фильтр в таблице результатов…"
              leftSection={<Search size={13} />}
              rightSection={
                tableSearch ? (
                  <ActionIcon
                    size="xs"
                    variant="subtle"
                    onClick={() => setTableSearch('')}
                    aria-label="Сбросить фильтр таблицы"
                  >
                    <X size={12} />
                  </ActionIcon>
                ) : null
              }
              value={tableSearch}
              onChange={(e) => setTableSearch(e.currentTarget.value)}
              style={{ width: isMobile ? '100%' : 250 }}
            />
          </Group>
        </Stack>
      </Paper>

      {/* Вкладки результатов над таблицей mantine-react-table */}
      <Tabs
        value={activeTab}
        onChange={(v) => setActiveTab((v as InventoryResultTab) || 'all')}
        variant="outline"
        radius="md"
      >
        <Box className="crm-scroll-strip" mb="sm">
          <Tabs.List style={{ flexWrap: 'nowrap' }}>
            <Tabs.Tab value="all">
              Все позиции ({draft.items.length + draft.surplusItems.length})
            </Tabs.Tab>
            <Tabs.Tab
              value="found"
              rightSection={
                <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                  {metrics.foundRowsCount}
                </Badge>
              }
            >
              Найдено
            </Tabs.Tab>
            <Tabs.Tab
              value="shortage"
              rightSection={
                <Badge size="xs" color="red" variant="light" className="tabular-nums">
                  {metrics.shortageRowsCount}
                </Badge>
              }
            >
              Недостача
            </Tabs.Tab>
            <Tabs.Tab
              value="surplus"
              rightSection={
                <Badge size="xs" color="yellow" variant="light" className="tabular-nums">
                  {metrics.surplusRowsCount}
                </Badge>
              }
            >
              Излишки / Чужая точка
            </Tabs.Tab>
          </Tabs.List>
        </Box>
      </Tabs>

      <MantineReactTable table={table} />

      {/* Модалка сканера камеры html5-qrcode */}
      <CameraScannerModal
        opened={cameraOpened}
        onClose={() => {
          setCameraOpened(false);
          focusScanInput();
        }}
        onDetected={processScannedCode}
      />

      {/* Итоговая модалка формирования Акта расхождений */}
      <Modal
      closeOnClickOutside={false}
        opened={finishModalOpened}
        onClose={() => setFinishModalOpened(false)}
        fullScreen={isMobile}
        size="lg"
        title={
          <Group gap="xs" align="center">
            <FileCheck2 size={19} color="#2563EB" />
            <Text fw={700} size="md">
              Итоги инвентаризации и Акт расхождений
            </Text>
          </Group>
        }
      >
        <Stack gap="md">
          <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Box>
                <Text size="xs" c="dimmed">
                  Склад / Точка
                </Text>
                <Text fw={700} size="sm">
                  {draft.pointName} — {draft.warehouseName} ({draft.categoryLabel})
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Статус серверного документа
                </Text>
                <Badge
                  size="sm"
                  variant="light"
                  color={draft.serverDocNum ? 'teal' : 'gray'}
                >
                  {draft.serverDocNum
                    ? `Сохранено в БД: ${draft.serverDocNum}`
                    : 'Локальный черновик'}
                </Badge>
              </Box>
            </Group>
          </Paper>

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
              <Text size="xs" c="dimmed" fw={600}>
                Проверено / Найдено из базы
              </Text>
              <Group gap="xs" align="baseline" mt={4}>
                <Text fw={700} size="xl" c="teal.7" className="tabular-nums">
                  {metrics.foundMatchedUnits} / {metrics.expectedUnits} шт.
                </Text>
                <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                  {metrics.progressPct}%
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={2} className="tabular-nums">
                Всего фактически учтено (включая излишки): {metrics.actualTotalUnits} шт.
              </Text>
            </Paper>

            <Paper p="md" style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
              <Text size="xs" c="dimmed" fw={600}>
                Баланс расхождений (в розничных ценах)
              </Text>
              <Text
                fw={700}
                size="xl"
                mt={4}
                c={
                  metrics.netRetailDiffRub === 0
                    ? 'teal.7'
                    : metrics.netRetailDiffRub < 0
                      ? 'red.7'
                      : 'orange.7'
                }
                className="tabular-nums"
              >
                {metrics.netRetailDiffRub > 0 ? '+' : ''}
                {formatMoney(metrics.netRetailDiffRub)}
              </Text>
              <Text size="xs" c="dimmed" mt={2}>
                Строк в ведомости отклонений: {discrepancyPrintRows.length}
              </Text>
            </Paper>

            <Paper p="md" style={{ border: '1px solid #FECACA', backgroundColor: '#FEF2F2' }}>
              <Text size="xs" c="red.8" fw={600}>
                Недостача (не найдено на точке)
              </Text>
              <Text fw={700} size="lg" c="red.8" mt={4} className="tabular-nums">
                {metrics.shortageUnits} шт. · {formatMoney(metrics.shortageRetailRub)}
              </Text>
            </Paper>

            <Paper p="md" style={{ border: '1px solid #FDE68A', backgroundColor: '#FFFBEB' }}>
              <Text size="xs" c="orange.9" fw={600}>
                Излишки и устройства чужих точек
              </Text>
              <Text fw={700} size="lg" c="orange.9" mt={4} className="tabular-nums">
                {metrics.surplusUnits} шт. · {formatMoney(metrics.surplusRetailRub)}
              </Text>
            </Paper>
          </SimpleGrid>

          {metrics.shortageUnits === 0 && metrics.surplusUnits === 0 && (
            <Alert color="teal" variant="light" icon={<CheckCircle2 size={16} />}>
              Все позиции склада полностью совпали с учётными данными CRM! Расхождений нет.
            </Alert>
          )}

          <Divider label="Серверный документ инвентаризации (stock_docs)" labelPosition="left" />

          <Paper p="sm" style={{ border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
            <Stack gap="xs">
              <Text size="xs" c="dimmed">
                Кнопка <b>«Отправить на сервер»</b> создаёт или обновляет складской документ{' '}
                <code>type=&apos;inventory&apos;</code> (<code>ИН-…</code>) через штатный RPC{' '}
                <code>save_stock_document</code>.
              </Text>

              {canPostDiscrepancies && draft.categoryScope === 'all' && (
                <Switch
                  size="xs"
                  checked={postImmediatelyOnServer}
                  onChange={(e) => setPostImmediatelyOnServer(e.currentTarget.checked)}
                  label="Сразу провести документ и скорректировать остатки склада по факту (только для Владельца / Управляющего)"
                />
              )}
              {draft.categoryScope !== 'all' && (
                <Checkbox
                  size="xs"
                  checked={false}
                  disabled
                  label="Частичная сверка по категории сохраняется на сервере как черновик акта без списания остальных категорий"
                />
              )}
            </Stack>
          </Paper>

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
            <Button
              variant="light"
              color="green"
              leftSection={<FileSpreadsheet size={16} />}
              loading={exportingActExcel}
              onClick={() => void handleExportActExcel()}
            >
              Экспорт Excel (.xlsx)
            </Button>

            <Button
              variant="default"
              leftSection={<Download size={16} />}
              onClick={handleExportActCsv}
            >
              Экспорт акта в CSV
            </Button>

            <Button
              variant="light"
              color="blue"
              leftSection={<Printer size={16} />}
              loading={printingAct}
              onClick={() => void handlePrintAct()}
            >
              Печать акта (A4 PDF)
            </Button>

            <Button
              color="teal"
              leftSection={<CloudUpload size={16} />}
              loading={submitServerMutation.isPending}
              disabled={draft.items.length === 0}
              onClick={() => void handleSendToServer()}
            >
              Отправить на сервер
            </Button>

            <Button
              variant="subtle"
              color="red"
              leftSection={<Trash2 size={16} />}
              onClick={handleClearDraft}
            >
              Очистить черновик
            </Button>
          </SimpleGrid>

          <Box className="crm-sticky-modal-footer">
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setFinishModalOpened(false)}>
                Продолжить сверку
              </Button>
            </Group>
          </Box>
        </Stack>
      </Modal>
    </Stack>
  );
}
