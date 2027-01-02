import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { useModuleConfig, useTraineeMode } from '../../core/config';
import { HorizontalPillBar, SafeSelect, SavedViewsBar, SectionSettingsButton, TableColumnsDesignerButton, type HorizontalPillItem } from '../../core/ui';
import { applyTableColumnsLayout, useTableColumnsConfig } from '../../core/config';
import { useFeatureFlag } from '../../core/flags/featureFlags';
import {
  filterVisibleWarehouses,
  useVisibleLocations,
} from '../../hooks/useVisibleLocations';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  CopyButton,
  Group,
  Menu,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  MantineReactTable,
  useMantineReactTable,
  type MRT_ColumnDef,
  type MRT_Localization,
  type MRT_PaginationState,
  type MRT_RowSelectionState,
  type MRT_SortingState,
} from 'mantine-react-table';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  BatteryCharging,
  Bookmark,
  BookmarkX,
  Calculator,
  Camera,
  Check,
  CheckSquare,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  FileCode2,
  FileSpreadsheet,
  Globe,
  History,
  Layers,
  MapPin,
  PackageMinus,
  PackagePlus,
  Pencil,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShoppingCart,
  SlidersHorizontal,
  Tag,
  Trash2,
  TrendingUp,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { stockRowToPrintData } from '../../services/printing/presets';
import { CrmErrorBoundary } from '../CrmErrorBoundary';
import { printByTemplateType } from '../../services/printing/printEngine';
import { useSetStockUnitStatus, useStockDocumentsCount, useStockList } from '../../api/stock';
import { canonicalCategoryMergeKey, normalizeCatalogCategoryLabel } from '../../utils/categoryLabel';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { clearPersistedState, usePersistedState } from '../../hooks/usePersistedState';
import { useUrlEntityId } from '../../hooks/useUrlEntityId';
import {
  RESPONSIVE_MRT_CONTAINER_PROPS,
  useResponsive,
  useResponsiveMrtState,
} from '../../hooks/useResponsive';
import {
  STOCK_STATUS_LABELS,
  type PendingPriceMonitorReceiveDraft,
  type StaffProfile,
  type StockRow,
  type StorePoint,
} from '../../api/types';
import { exportStockToExcel } from '../../utils/excelExport';
import { formatMoney, toKopeks } from '../../utils/format';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { buildLayoutVariants } from '../../utils/search';
import {
  cleanScannedSerialOrImei,
  normalizeSerialComparisonKey,
} from '../../services/posSerialPromptConfig';
import {
  formatDaysInStock,
  getDaysInStock,
  getStockAgeStatus,
} from '../../utils/stockAge';
import type { BulkReceivingPreset } from './BulkReceivingModal';
import { ImeiHistoryDrawer } from './ImeiHistoryDrawer';
import { downloadAvitoXmlFeed } from '../../features/marketing/avitoXmlGenerator';
import {
  isStockRowPublishedToTelegram,
  loadMarketingConfig,
  MARKETING_CONFIG_STORAGE_KEY,
  MARKETING_UPDATED_EVENT,
  type MarketingExportConfig,
} from '../../services/marketingConfig';
import { EditStockItemModal } from '../../features/stock/EditStockItemModal';

const LazyBatchPriceTagModal = lazyWithRetry(() =>
  import('../../features/printing/BatchPriceTagModal').then((m) => ({
    default: m.BatchPriceTagModal,
  })),
);
const LazyPriceTagPrintModal = lazyWithRetry(() =>
  import('../../features/printing/PriceTagPrintModal').then((m) => ({
    default: m.PriceTagPrintModal,
  })),
);
const LazyPublishTelegramModal = lazyWithRetry(() =>
  import('../../features/marketing/PublishTelegramModal').then((m) => ({
    default: m.PublishTelegramModal,
  })),
);
const LazyBatchRepriceModal = lazyWithRetry(() =>
  import('../../features/stock/BatchRepriceModal').then((m) => ({
    default: m.BatchRepriceModal,
  })),
);
const LazyImportPriceListModal = lazyWithRetry(() =>
  import('../../features/stock/ImportPriceListModal').then((m) => ({
    default: m.ImportPriceListModal,
  })),
);
import { ReserveItemModal } from '../../features/stock/ReserveItemModal';
import { StockServicesPanel } from '../../features/services/StockServicesPanel';
import { StockDocumentsPanel } from '../../features/stock/StockDocumentsPanel';
import { useServicesCatalog } from '../../services/servicesCatalog';
import {
  getUsedItemPhotoSummarySync,
  useUsedPhotosMetaMap,
} from '../../services/stock/stockPhotoStorage';
import {
  findReservationForStockRow,
  formatReserveUntilBadge,
  loadStockReservationsMap,
  removeStockReservation,
  STOCK_RESERVATIONS_STORAGE_KEY,
  STOCK_RESERVATIONS_UPDATED_EVENT,
  type StockReservationsMap,
} from '../../services/stock/stockReservations';
import { WriteOffModal } from '../../features/stock/WriteOffModal';
import { preloadGsmaTacDatabase } from '../../services/stock/tacDatabase';
import { syncServerDeviceHints } from '../../services/stock/serverDeviceLookup';
const LazyBulkReceivingModal = lazyWithRetry(() =>
  import('./BulkReceivingModal').then((m) => ({
    default: m.BulkReceivingModal,
  })),
);
const LazyTradeInCalculatorModal = lazyWithRetry(() =>
  import('../../features/tradein/TradeInCalculatorModal').then((m) => ({
    default: m.TradeInCalculatorModal,
  })),
);
import { StockMobileCardList } from './StockMobileCardList';
import { QuickTransferModal } from '../../features/stock/QuickTransferModal';
import { TransferStockModal } from './TransferStockModal';

export interface StockScreenProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
  onSendToPos: (row: StockRow) => void;
  onSendToRepair?: (row: StockRow) => void;
  onOpenInventory?: () => void;
  pendingAgeFilter?: DeadStockAgeFilter | null;
  onConsumePendingAgeFilter?: () => void;
  pendingOpenReceive?: boolean;
  onConsumePendingOpenReceive?: () => void;
  pendingMarketReceive?: PendingPriceMonitorReceiveDraft | null;
  onConsumePendingMarketReceive?: () => void;
  pendingSpotlightRowId?: string | null;
  pendingSpotlightSearch?: string | null;
  onConsumePendingSpotlightTarget?: () => void;
}

export type DeadStockAgeFilter = 'all' | 'aging_30' | 'dead_60';

const MRT_RU_LOCALIZATION: Partial<MRT_Localization> = {
  actions: 'Действия',
  and: 'и',
  cancel: 'Отменить',
  clearFilter: 'Очистить фильтр',
  clearSearch: 'Очистить поиск',
  clearSelection: 'Снять выделение',
  clearSort: 'Сбросить сортировку',
  clickToCopy: 'Нажмите, чтобы скопировать',
  columnActions: 'Действия колонки',
  copiedToClipboard: 'Скопировано в буфер обмена',
  copy: 'Копировать',
  goToFirstPage: 'Первая страница',
  goToLastPage: 'Последняя страница',
  goToNextPage: 'Следующая страница',
  goToPreviousPage: 'Предыдущая страница',
  hideAll: 'Скрыть все',
  hideColumn: 'Скрыть колонку {column}',
  noRecordsToDisplay: 'По выбранным фильтрам остатки не найдены',
  noResultsFound: 'Ничего не найдено',
  of: 'из',
  or: 'или',
  rowActions: 'Действия',
  rowsPerPage: 'Строк на странице',
  search: 'Поиск',
  select: 'Выбрать',
  selectedCountOfRowCountRowsSelected: 'Выбрано позиций: {selectedCount} из {rowCount}',
  showAll: 'Показать все',
  showAllColumns: 'Показать все колонки',
  showHideColumns: 'Колонки',
  showHideFilters: 'Фильтры колонок',
  sortByColumnAsc: 'Сортировать {column} по возрастанию',
  sortByColumnDesc: 'Сортировать {column} по убыванию',
  sortedByColumnAsc: 'По возрастанию ({column})',
  sortedByColumnDesc: 'По убыванию ({column})',
  toggleDensity: 'Плотность строк',
  toggleFullScreen: 'Во весь экран',
  toggleSelectAll: 'Выбрать все доступные строки',
  toggleSelectRow: 'Выбрать позицию',
  toggleVisibility: 'Видимость колонок',
};

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (str.includes(';') || str.includes('"')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function StockScreen({
  staff,
  currentStore,
  onSendToPos,
  onSendToRepair,
  onOpenInventory,
  pendingAgeFilter,
  onConsumePendingAgeFilter,
  pendingOpenReceive,
  onConsumePendingOpenReceive,
  pendingMarketReceive,
  onConsumePendingMarketReceive,
  pendingSpotlightRowId,
  pendingSpotlightSearch,
  onConsumePendingSpotlightTarget,
}: StockScreenProps) {
  useEffect(() => {
    void preloadGsmaTacDatabase();
    void syncServerDeviceHints();
  }, []);
  const { isMobile } = useResponsive();
  const { sectionConfig: stockCfg } = useModuleConfig('stock');
  const staleWarnDays = stockCfg.logic.staleDaysWarning;
  const staleCritDays = stockCfg.logic.staleDaysCritical;
  const stockQuery = useStockList(staff);

  const [search, setSearch] = usePersistedState<string>('crm_page_stock_search', '');
  const [debouncedSearchRaw] = useDebouncedValue(search, 180);
  const [instantSubmittedSearch, setInstantSubmittedSearch] = useState<string | null>(null);
  const debouncedSearch =
    search === ''
      ? ''
      : instantSubmittedSearch !== null && instantSubmittedSearch === search
        ? instantSubmittedSearch
        : debouncedSearchRaw;
  const [warehouseFilter, setWarehouseFilter] = usePersistedState<string>('crm_page_stock_warehouse', 'all');
  const [categoryFilter, setCategoryFilter] = usePersistedState<string>('crm_page_stock_category', 'all');
  const [conditionFilter, setConditionFilter] = usePersistedState<'all' | 'new' | 'used'>('crm_page_stock_condition', 'all');
  const [statusFilter, setStatusFilter] = usePersistedState<string>('crm_page_stock_status', 'in_stock');
  const [ageFilter, setAgeFilter] = usePersistedState<DeadStockAgeFilter>(
    'crm_page_stock_age',
    () => pendingAgeFilter ?? 'all',
  );
  const [sorting, setSorting] = usePersistedState<MRT_SortingState>('crm_page_stock_sorting', [
    { id: 'model', desc: false },
  ]);
  const [pagination, setPagination] = usePersistedState<MRT_PaginationState>(
    'crm_page_stock_pagination',
    { pageIndex: 0, pageSize: 25 },
  );

  useEffect(() => {
    if (pendingAgeFilter) {
      setAgeFilter(pendingAgeFilter);
      setStatusFilter('in_stock');
      onConsumePendingAgeFilter?.();
    }
  }, [pendingAgeFilter, onConsumePendingAgeFilter]);
  const [exportingExcel, setExportingExcel] = useState(false);

  const [rowSelection, setRowSelection] = useState<MRT_RowSelectionState>({});
  const [receivingOpened, setReceivingOpened] = useState(false);
  const [receivingPreset, setReceivingPreset] = useState<BulkReceivingPreset | null>(null);
  const [showZeroCatalog, setShowZeroCatalog] = usePersistedState<boolean>('crm_page_stock_show_zero', false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);
  const [tradeInCalcOpened, setTradeInCalcOpened] = useState(false);
  const [transferModalState, setTransferModalState] = useState<{
    opened: boolean;
    seedRows: StockRow[];
  }>({ opened: false, seedRows: [] });
  const [quickTransferState, setQuickTransferState] = useState<{
    opened: boolean;
    seedRows: StockRow[];
  }>({ opened: false, seedRows: [] });
  const [urlItemId, openItemInUrl, closeItemInUrl] = useUrlEntityId('item');
  const [cachedHistoryRow, setCachedHistoryRow] = useState<StockRow | null>(null);
  const setHistoryRow = useCallback(
    (nextRow: StockRow | null) => {
      if (nextRow) {
        setCachedHistoryRow(nextRow);
        openItemInUrl(nextRow.unitId || nextRow.rowId);
      } else {
        setCachedHistoryRow(null);
        closeItemInUrl();
      }
    },
    [openItemInUrl, closeItemInUrl],
  );
  const historyRow = useMemo(() => {
    if (!urlItemId) return null;
    const allStockRows = stockQuery.data?.rows ?? [];
    const found = allStockRows.find(
      (r) =>
        r.rowId === urlItemId ||
        (r.unitId && String(r.unitId) === urlItemId) ||
        String(r.productId) === urlItemId ||
        (r.imei && r.imei === urlItemId) ||
        (r.serialNo && r.serialNo === urlItemId),
    );
    if (found) return found;
    if (
      !stockQuery.isSuccess &&
      cachedHistoryRow &&
      (cachedHistoryRow.rowId === urlItemId ||
        (cachedHistoryRow.unitId && String(cachedHistoryRow.unitId) === urlItemId))
    ) {
      return cachedHistoryRow;
    }
    return null;
  }, [urlItemId, stockQuery.data?.rows, stockQuery.isSuccess, cachedHistoryRow]);

  useEffect(() => {
    if (!urlItemId) return;
    if (stockQuery.isLoading || stockQuery.isFetching || !stockQuery.isSuccess) return;
    if (!historyRow) {
      setCachedHistoryRow(null);
      closeItemInUrl();
    }
  }, [
    urlItemId,
    stockQuery.isLoading,
    stockQuery.isFetching,
    stockQuery.isSuccess,
    historyRow,
    closeItemInUrl,
  ]);
  const [priceImportOpened, setPriceImportOpened] = useState(false);
  const [stockTab, setStockTab] = usePersistedState<'products' | 'services' | 'documents'>('crm_page_stock_tab', 'products');
  const stockDocsCountQuery = useStockDocumentsCount(true);
  const { services: allCatalogServices } = useServicesCatalog();
  const [telegramPublishRow, setTelegramPublishRow] = useState<StockRow | null>(null);
  const [telegramInjectedFile, setTelegramInjectedFile] = useState<File | null>(null);
  const [editItemRow, setEditItemRow] = useState<StockRow | null>(null);
  const [writeOffRows, setWriteOffRows] = useState<StockRow[]>([]);
  const [batchRepriceOpened, setBatchRepriceOpened] = useState<boolean>(false);
  const [reserveItemRow, setReserveItemRow] = useState<StockRow | null>(null);
  const usedPhotosMetaMap = useUsedPhotosMetaMap();
  const [reservationsMap, setReservationsMap] = useState<StockReservationsMap>(() =>
    loadStockReservationsMap(),
  );
  const unitStatusMutation = useSetStockUnitStatus();
  const [marketingConfig, setMarketingConfig] = useState<MarketingExportConfig>(() =>
    loadMarketingConfig(),
  );
  const [priceTagRows, setPriceTagRows] = useState<StockRow[]>([]);
  const [batchPriceModalOpened, setBatchPriceModalOpened] = useState(false);
  const [printingBatch, setPrintingBatch] = useState(false);

  useEffect(() => {
    const refreshMarketing = () => setMarketingConfig(loadMarketingConfig());
    const onStorage = (e: StorageEvent) => {
      if (e.key === MARKETING_CONFIG_STORAGE_KEY) refreshMarketing();
      if (e.key === STOCK_RESERVATIONS_STORAGE_KEY) refreshReservations();
    };
    const refreshReservations = () => setReservationsMap(loadStockReservationsMap());
    window.addEventListener(STOCK_RESERVATIONS_UPDATED_EVENT, refreshReservations);
    window.addEventListener(MARKETING_UPDATED_EVENT, refreshMarketing);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(STOCK_RESERVATIONS_UPDATED_EVENT, refreshReservations);
      window.removeEventListener(MARKETING_UPDATED_EVENT, refreshMarketing);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  const hasInventoryDraft = useMemo(() => {
    try {
      return Boolean(localStorage.getItem('icase_inventory_draft_v1'));
    } catch {
      return false;
    }
  }, []);

  const handlePrintRows = async (targetRows: StockRow[], kind: 'label' | 'price_tag') => {
    if (targetRows.length === 0) return;
    if (kind === 'price_tag') {
      setPriceTagRows(targetRows);
      return;
    }
    setPrintingBatch(true);
    try {
      const storeCtx = {
        storeName: currentStore?.name ? `iCase · ${currentStore.name}` : 'iCase',
        storeAddress: currentStore?.address || '',
        storePhone: currentStore?.phone || '',
      };
      await printByTemplateType(
        kind,
        targetRows.map((r) => stockRowToPrintData(r, storeCtx)),
      );
    } catch {
      // уведомление уже показано printDocuments
    } finally {
      setPrintingBatch(false);
    }
  };

  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;
  const allowReceive = perms.canManageStock;
  const allowTransfer = perms.canManageStock && perms.canTransferStock;
  const allowQuickTransfer = (perms.canManageStock || perms.canManageSettings) && perms.canTransferStock;
  const allowWriteOff = perms.canWriteOffStock;

  useEffect(() => {
    if (!pendingOpenReceive) return;
    if (allowReceive) {
      setReceivingOpened(true);
    }
    onConsumePendingOpenReceive?.();
  }, [pendingOpenReceive, allowReceive, onConsumePendingOpenReceive]);

  useEffect(() => {
    if (!pendingMarketReceive) return;
    if (!allowReceive) {
      onConsumePendingMarketReceive?.();
      return;
    }
    const allProds = stockQuery.data?.products ?? [];
    const matchedProd = pendingMarketReceive.productId
      ? (allProds.find((p) => String(p.id) === String(pendingMarketReceive.productId)) ?? null)
      : null;
    setStockTab('products');
    setReceivingPreset({
      product: matchedProd,
      modelQuery: matchedProd ? undefined : pendingMarketReceive.modelQuery,
      suggestedPurchasePrice: pendingMarketReceive.suggestedPurchasePrice ?? null,
      suggestedRetailPrice: pendingMarketReceive.suggestedRetailPrice ?? null,
      suggestedSupplierName: pendingMarketReceive.suggestedSupplierName ?? null,
    });
    setReceivingOpened(true);
    onConsumePendingMarketReceive?.();
  }, [pendingMarketReceive, allowReceive, stockQuery.data?.products, onConsumePendingMarketReceive]);

  useEffect(() => {
    if (!pendingSpotlightRowId && !pendingSpotlightSearch) return;
    if (pendingSpotlightSearch) {
      setSearch(pendingSpotlightSearch);
    }
    if (pendingSpotlightRowId && stockQuery.data?.rows?.length) {
      const targetRow = stockQuery.data.rows.find((r) => r.rowId === pendingSpotlightRowId);
      if (targetRow) {
        setHistoryRow(targetRow);
      }
      onConsumePendingSpotlightTarget?.();
    } else if (!pendingSpotlightRowId) {
      onConsumePendingSpotlightTarget?.();
    }
  }, [
    pendingSpotlightRowId,
    pendingSpotlightSearch,
    stockQuery.data?.rows,
    onConsumePendingSpotlightTarget,
  ]);

  const handleReleaseReserve = async (targetRow: StockRow) => {
    removeStockReservation({
      rowId: targetRow.rowId,
      unitId: targetRow.unitId,
      productId: targetRow.productId,
    });
    if (targetRow.isSerialized && targetRow.unitId && targetRow.status === 'reserved') {
      try {
        await unitStatusMutation.mutateAsync({
          unitId: targetRow.unitId,
          status: 'in_stock',
          note: '',
        });
      } catch {
        // Локальный резерв уже снят
      }
    }
    notifications.show({
      color: 'teal',
      title: 'Резерв снят',
      message: `Товар «${targetRow.model}» снова доступен в свободной продаже.`,
    });
  };
  const allowPos = perms.canAccessSection('pos');

  const {
    locations: visibleLocations,
    archivedIdsSet,
    allPointIdsSet,
  } = useVisibleLocations();

  const rawWarehouses = stockQuery.data?.warehouses ?? [];
  const warehouses = useMemo(() => {
    const filtered = filterVisibleWarehouses(
      rawWarehouses,
      visibleLocations,
      archivedIdsSet,
      allPointIdsSet,
    );
    if (filtered.length > 0) return filtered;
    if (currentStore?.cashWh) {
      return [
        {
          id: String(currentStore.cashWh),
          name: 'Основной склад',
          kind: 'cash',
          address: currentStore.address || '',
          pointId: String(currentStore.id),
          pointName: currentStore.name || 'Текущая точка',
          isActive: true,
        },
      ];
    }
    return filtered;
  }, [rawWarehouses, visibleLocations, archivedIdsSet, allPointIdsSet, currentStore]);

  const visiblePointNameMap = useMemo(
    () => new Map(visibleLocations.map((pt) => [pt.id, pt.name])),
    [visibleLocations],
  );

  const rawRows = stockQuery.data?.rows ?? [];
  const rows = useMemo(() => {
    return rawRows
      .filter((r) => {
        if (r.warehouseId && archivedIdsSet.has(r.warehouseId)) return false;
        if (r.pointId) {
          if (archivedIdsSet.has(r.pointId)) return false;
          if (
            allPointIdsSet.size > 0 &&
            allPointIdsSet.has(r.pointId) &&
            !visiblePointNameMap.has(r.pointId)
          ) {
            return false;
          }
        }
        return true;
      })
      .map((r) =>
        r.pointId && visiblePointNameMap.has(r.pointId)
          ? { ...r, pointName: visiblePointNameMap.get(r.pointId) || r.pointName }
          : r,
      );
  }, [rawRows, archivedIdsSet, allPointIdsSet, visiblePointNameMap]);

  useEffect(() => {
    if (
      warehouseFilter !== 'all' &&
      warehouses.length > 0 &&
      !warehouses.some((w) => w.id === warehouseFilter)
    ) {
      setWarehouseFilter('all');
    }
  }, [warehouseFilter, warehouses]);
  const categories = stockQuery.data?.categories ?? [];
  const suppliers = stockQuery.data?.suppliers ?? [];
  const products = stockQuery.data?.products ?? [];
  const activeImeis = stockQuery.data?.activeImeis ?? [];

  const categoryNameById = useMemo(
    () => new Map(categories.map((c) => [String(c.id), c.name])),
    [categories],
  );

  // Карточки из каталога (products), у которых сейчас 0 шт. и нет активных/проданных строк на складе
  const mergedCategoryGroups = useMemo(() => {
    const list: Array<{ primaryId: string; label: string }> = [];
    const primaryByKey = new Map<string, string>();
    const idsByPrimary = new Map<string, Set<string>>();
    const primaryByMember = new Map<string, string>();

    for (const c of categories) {
      const cid = String(c.id ?? '').trim();
      const label = normalizeCatalogCategoryLabel(c.name) || 'Категория';
      if (!cid) continue;
      const key = canonicalCategoryMergeKey(label) || cid;
      let primaryId = primaryByKey.get(key);
      if (!primaryId) {
        primaryId = cid;
        primaryByKey.set(key, primaryId);
        idsByPrimary.set(primaryId, new Set([cid]));
        list.push({ primaryId, label });
      } else {
        idsByPrimary.get(primaryId)?.add(cid);
      }
      primaryByMember.set(cid, primaryId);
    }

    return { list, idsByPrimary, primaryByMember };
  }, [categories]);

  const zeroStockProducts = useMemo(() => {
    const activeProductIds = new Set<string>();
    for (const r of rows) {
      if (r.status !== 'sold' && r.qty > 0) {
        activeProductIds.add(String(r.productId));
      }
    }
    return products.filter((p) => {
      if (!p.id || !p.name || activeProductIds.has(String(p.id))) return false;
      if (p.name.startsWith('Trade-in по ')) return false;
      if (
        categoryFilter !== 'all' &&
        !(mergedCategoryGroups.idsByPrimary.get(categoryFilter)?.has(String(p.categoryId)) ?? String(p.categoryId) === categoryFilter)
      ) {
        return false;
      }
      return true;
    });
  }, [products, rows, categoryFilter, mergedCategoryGroups]);

  const matchingZeroStockProducts = useMemo(() => {
    const q = debouncedSearch.trim();
    if (!q && !showZeroCatalog) return [];
    if (!q) return zeroStockProducts.slice(0, 60);
    const variants = buildLayoutVariants(q).map((v) => v.toLowerCase());
    const singleToken = !/\s/.test(q) && q.length >= 4;
    return zeroStockProducts
      .filter((p) => {
        const hay = `${p.name} ${p.brand} ${p.model} ${p.barcode}`.toLowerCase();
        if (variants.some((v) => hay.includes(v))) return true;
        if (
          singleToken &&
          areProductBarcodesEquivalent(q, p.barcode)
        ) {
          return true;
        }
        return false;
      })
      .slice(0, 40);
  }, [debouncedSearch, showZeroCatalog, zeroStockProducts]);

  const defaultWarehouseId = useMemo(() => {
    if (warehouseFilter !== 'all' && warehouses.some((w) => w.id === warehouseFilter)) {
      return warehouseFilter;
    }
    if (currentStore?.cashWh && warehouses.some((w) => w.id === currentStore.cashWh)) {
      return currentStore.cashWh;
    }
    return warehouses[0]?.id ?? null;
  }, [warehouseFilter, currentStore, warehouses]);

  const showWarehousePills = useMemo(() => {
    if (warehouses.length <= 1) return false;
    if (warehouseFilter !== 'all') return true;
    const distinctRealPoints = new Set(
      warehouses
        .filter((w) => w.zone !== 'reserve')
        .map((w) => String(w.pointId || w.pointName || '').trim())
        .filter(Boolean),
    );
    if (distinctRealPoints.size > 1) return true;
    const populatedWarehouses = new Set<string>();
    for (const r of rows) {
      if (r.warehouseId) populatedWarehouses.add(String(r.warehouseId));
      if (populatedWarehouses.size > 1) return true;
    }
    return false;
  }, [warehouses, warehouseFilter, rows]);

  const warehousePillItems = useMemo<HorizontalPillItem[]>(() => {
    const countsByWh = new Map<string, number>();
    let totalCount = 0;
    for (const r of rows) {
      if (
        categoryFilter !== 'all' &&
        !(mergedCategoryGroups.idsByPrimary.get(categoryFilter)?.has(String(r.categoryId)) ?? String(r.categoryId) === categoryFilter)
      ) {
        continue;
      }
      if (conditionFilter !== 'all' && r.conditionKind !== conditionFilter) continue;
      if (statusFilter !== 'all' && String(r.status) !== statusFilter) continue;
      const units = r.status === 'in_stock' ? Math.max(0, r.qty) : Math.max(1, r.qty);
      totalCount += units;
      const wid = String(r.warehouseId);
      countsByWh.set(wid, (countsByWh.get(wid) ?? 0) + units);
    }

    const visibleWhList = warehouses.filter((w) => {
      const wid = String(w.id);
      if (wid === warehouseFilter) return true;
      if (w.zone === 'reserve' && (countsByWh.get(wid) ?? 0) === 0) return false;
      return true;
    });

    const pointCounts = new Map<string, number>();
    for (const w of visibleWhList) {
      const key = String(w.pointName || '').trim();
      if (key) {
        pointCounts.set(key, (pointCounts.get(key) ?? 0) + 1);
      }
    }
    const distinctPointCount = pointCounts.size;

    return [
      { value: 'all', label: 'Все точки', count: totalCount },
      ...visibleWhList.map((w) => {
        const pName = String(w.pointName || '').trim();
        const wName = String(w.name || '').trim();
        const hasSiblingOnSamePoint = (pointCounts.get(pName) ?? 0) > 1;
        const nameAlreadyIncludesPoint =
          Boolean(pName) && wName.toLowerCase().includes(pName.toLowerCase());
        const label = !pName
          ? wName
          : !hasSiblingOnSamePoint
            ? pName
            : distinctPointCount <= 1 || nameAlreadyIncludesPoint
              ? wName
              : `${pName} · ${wName}`;
        return {
          value: String(w.id),
          label,
          count: countsByWh.get(String(w.id)) ?? 0,
        };
      }),
    ];
  }, [warehouses, warehouseFilter, rows, categoryFilter, conditionFilter, statusFilter, mergedCategoryGroups]);

  const categoryPillItems = useMemo<HorizontalPillItem[]>(() => {
    const countsByPrimary = new Map<string, number>();
    let totalCount = 0;
    for (const r of rows) {
      if (warehouseFilter !== 'all' && r.warehouseId !== warehouseFilter) continue;
      if (conditionFilter !== 'all' && r.conditionKind !== conditionFilter) continue;
      if (statusFilter !== 'all' && String(r.status) !== statusFilter) continue;
      const units = r.status === 'in_stock' ? Math.max(0, r.qty) : Math.max(1, r.qty);
      totalCount += units;
      const cid = String(r.categoryId);
      const primaryId = mergedCategoryGroups.primaryByMember.get(cid) ?? cid;
      countsByPrimary.set(primaryId, (countsByPrimary.get(primaryId) ?? 0) + units);
    }

    const activePrimarySelection =
      categoryFilter === 'all'
        ? 'all'
        : (mergedCategoryGroups.primaryByMember.get(categoryFilter) ?? categoryFilter);

    return [
      { value: 'all', label: 'Все', count: totalCount },
      ...mergedCategoryGroups.list
        .map((g) => ({
          value: g.primaryId,
          label: g.label,
          count: countsByPrimary.get(g.primaryId) ?? 0,
        }))
        .filter((opt) => showZeroCatalog || opt.count > 0 || opt.value === activePrimarySelection),
    ];
  }, [
    mergedCategoryGroups,
    rows,
    warehouseFilter,
    conditionFilter,
    statusFilter,
    showZeroCatalog,
    categoryFilter,
  ]);

  const statusPillItems = useMemo<HorizontalPillItem[]>(() => {
    const counts: Record<string, number> = {
      in_stock: 0,
      reserved: 0,
      sold: 0,
      written_off: 0,
      in_repair: 0,
      in_transit: 0,
      all: 0,
    };
    const activeCatSet = categoryFilter !== 'all' ? mergedCategoryGroups.idsByPrimary.get(categoryFilter) : null;
    for (const r of rows) {
      if (warehouseFilter !== 'all' && r.warehouseId !== warehouseFilter) continue;
      if (
        categoryFilter !== 'all' &&
        !(activeCatSet ? activeCatSet.has(String(r.categoryId)) : String(r.categoryId) === categoryFilter)
      ) {
        continue;
      }
      if (conditionFilter !== 'all' && r.conditionKind !== conditionFilter) continue;
      const st = String(r.status);
      const units = st === 'in_stock' ? Math.max(0, r.qty) : Math.max(1, r.qty);
      counts.all += units;
      counts[st] = (counts[st] ?? 0) + units;
    }

    const pills: HorizontalPillItem[] = [
      { value: 'in_stock', label: 'В наличии', count: counts.in_stock, accent: 'teal' },
      { value: 'reserved', label: 'Резерв', count: counts.reserved, accent: 'blue' },
      { value: 'sold', label: 'Продано', count: counts.sold },
      { value: 'written_off', label: 'Списано', count: counts.written_off },
    ];
    if (counts.in_repair > 0 || statusFilter === 'in_repair') {
      pills.push({ value: 'in_repair', label: 'В ремонте', count: counts.in_repair, accent: 'orange' });
    }
    if (counts.in_transit > 0 || statusFilter === 'in_transit') {
      pills.push({ value: 'in_transit', label: 'В пути', count: counts.in_transit, accent: 'orange' });
    }
    pills.push({ value: 'all', label: 'Все', count: counts.all });
    return pills;
  }, [rows, warehouseFilter, categoryFilter, conditionFilter, statusFilter, mergedCategoryGroups]);



  // Базовая фильтрация без учёта чипов Dead Stock (чтобы счётчики 30+ / 60+ всегда показывали точное число)
  const baseFilteredRows = useMemo(() => {
    const rawTrimmed = debouncedSearch.trim();
    const hasExplicitSerialLabel = /^(?:\(s\)\s*)?(?:s\/n|с\/н|imei|имей|sn|сн|ser(?:ial)?)(?![a-zа-яё0-9])/iu.test(rawTrimmed);
    const strippedSerialQuery = cleanScannedSerialOrImei(rawTrimmed);
    const effectiveTextQuery =
      hasExplicitSerialLabel && strippedSerialQuery ? strippedSerialQuery : debouncedSearch;
    const queryVariants = buildLayoutVariants(effectiveTextQuery).map((v) => v.toLowerCase());
    const serialNormQuery = normalizeSerialComparisonKey(rawTrimmed);
    const digitsQuery = effectiveTextQuery.replace(/\D+/g, '');

    return rows.filter((row) => {
      if (warehouseFilter !== 'all' && row.warehouseId !== warehouseFilter) {
        return false;
      }
      if (
        categoryFilter !== 'all' &&
        !(mergedCategoryGroups.idsByPrimary.get(categoryFilter)?.has(String(row.categoryId)) ?? row.categoryId === categoryFilter)
      ) {
        return false;
      }
      if (conditionFilter !== 'all' && row.conditionKind !== conditionFilter) {
        return false;
      }
      if (statusFilter !== 'all' && String(row.status) !== statusFilter) {
        return false;
      }

      if (queryVariants.length > 0) {
        const haystack = [
          row.model,
          row.sku,
          row.barcode,
          row.imei,
          row.imei2 ?? '',
          row.serialNo,
          row.categoryName,
          row.pointName,
          row.note,
        ]
          .join(' ')
          .toLowerCase();

        const textMatched = queryVariants.some((variant) => haystack.includes(variant));
        const serialMatched =
          serialNormQuery.length >= 4 &&
          ((row.imei && normalizeSerialComparisonKey(row.imei).includes(serialNormQuery)) ||
            (row.imei2 && normalizeSerialComparisonKey(row.imei2).includes(serialNormQuery)) ||
            (row.serialNo && normalizeSerialComparisonKey(row.serialNo).includes(serialNormQuery)) ||
            (row.barcode && normalizeSerialComparisonKey(row.barcode).includes(serialNormQuery)) ||
            (row.sku && normalizeSerialComparisonKey(row.sku).includes(serialNormQuery)) ||
            (!/\s/.test(rawTrimmed) &&
              (areSerialOrImeiCodesEquivalent(rawTrimmed, row.imei) ||
                areSerialOrImeiCodesEquivalent(rawTrimmed, row.imei2) ||
                areSerialOrImeiCodesEquivalent(rawTrimmed, row.serialNo) ||
                areProductBarcodesEquivalent(rawTrimmed, row.barcode) ||
                areProductBarcodesEquivalent(rawTrimmed, row.sku))));
        const digitMatched =
          digitsQuery.length >= 4 &&
          ((row.imei && row.imei.replace(/\D+/g, '').includes(digitsQuery)) ||
            (row.imei2 && row.imei2.replace(/\D+/g, '').includes(digitsQuery)) ||
            (row.barcode && row.barcode.replace(/\D+/g, '').includes(digitsQuery)) ||
            (row.serialNo && row.serialNo.replace(/\D+/g, '').includes(digitsQuery)));

        if (!textMatched && !serialMatched && !digitMatched) {
          return false;
        }
      }

      return true;
    });
  }, [rows, warehouseFilter, categoryFilter, conditionFilter, statusFilter, debouncedSearch, mergedCategoryGroups]);

  const deadStockCounts = useMemo(() => {
    let aging30Count = 0;
    let dead60Count = 0;
    for (const row of baseFilteredRows) {
      if (row.status === 'sold' || row.qty <= 0) continue;
      const days = getDaysInStock(row.createdAt);
      if (days == null) continue;
      if (days >= staleWarnDays) aging30Count += 1;
      if (days >= staleCritDays) dead60Count += 1;
    }
    return { aging30Count, dead60Count };
  }, [baseFilteredRows, staleWarnDays, staleCritDays]);

  const activePrimaryCategoryValue = useMemo(
    () =>
      categoryFilter === 'all'
        ? 'all'
        : (mergedCategoryGroups.primaryByMember.get(categoryFilter) ?? categoryFilter),
    [categoryFilter, mergedCategoryGroups],
  );

  const categorySelectMetaMap = useMemo(() => {
    const map = new Map<string, { plainTitle: string; count: number; badgeColor: string }>();
    for (const item of categoryPillItems) {
      const title = String(item.value) === 'all' ? 'Все категории' : String(item.label ?? '');
      map.set(String(item.value), {
        plainTitle: title,
        count: item.count ?? 0,
        badgeColor: 'blue',
      });
    }
    return map;
  }, [categoryPillItems]);

  const categorySelectData = useMemo(
    () =>
      categoryPillItems.map((item) => {
        const val = String(item.value);
        if (val === 'all') {
          return { value: 'all', label: 'Все категории' };
        }
        const title = String(item.label ?? '');
        return {
          value: val,
          label: `${title} (${item.count ?? 0})`,
        };
      }),
    [categoryPillItems],
  );

  const statusDotColorByValue: Record<string, string> = useMemo(
    () => ({
      in_stock: '#10B981',
      reserved: '#2563EB',
      in_repair: '#F59E0B',
      in_transit: '#F59E0B',
      sold: '#64748B',
      written_off: '#94A3B8',
      all: '#475569',
    }),
    [],
  );

  const statusSelectMetaMap = useMemo(() => {
    const map = new Map<
      string,
      { plainTitle: string; count: number; badgeColor: string; dotColor: string }
    >();
    for (const item of statusPillItems) {
      const title = String(item.value) === 'all' ? 'Все статусы' : String(item.label ?? '');
      const badgeColor =
        item.value === 'in_stock'
          ? 'teal'
          : item.value === 'reserved'
            ? 'blue'
            : item.value === 'in_repair' || item.value === 'in_transit'
              ? 'orange'
              : 'gray';
      map.set(String(item.value), {
        plainTitle: title,
        count: item.count ?? 0,
        badgeColor,
        dotColor: statusDotColorByValue[String(item.value)] ?? '#64748B',
      });
    }
    return map;
  }, [statusPillItems, statusDotColorByValue]);

  const statusSelectData = useMemo(
    () =>
      statusPillItems.map((item) => {
        const title = String(item.value) === 'all' ? 'Все статусы' : String(item.label ?? '');
        return {
          value: String(item.value),
          label: `${title} (${item.count ?? 0})`,
        };
      }),
    [statusPillItems],
  );

  const warehouseSelectMetaMap = useMemo(() => {
    const map = new Map<string, { plainTitle: string; count: number; badgeColor: string }>();
    for (const item of warehousePillItems) {
      map.set(String(item.value), {
        plainTitle: String(item.label ?? ''),
        count: item.count ?? 0,
        badgeColor: 'blue',
      });
    }
    return map;
  }, [warehousePillItems]);

  const warehouseSelectData = useMemo(
    () =>
      warehousePillItems.map((item) => {
        const val = String(item.value);
        if (val === 'all') {
          return { value: 'all', label: 'Все точки' };
        }
        return {
          value: val,
          label: `${String(item.label ?? '')} (${item.count ?? 0})`,
        };
      }),
    [warehousePillItems],
  );

  const ageSelectMetaMap = useMemo(() => {
    const map = new Map<string, { plainTitle: string; count?: number; badgeColor: string }>();
    map.set('all', { plainTitle: 'Все сроки хранения', badgeColor: 'gray' });
    map.set('aging_30', {
      plainTitle: `Залежавшиеся (${staleWarnDays}+ дн.)`,
      count: deadStockCounts.aging30Count,
      badgeColor: 'orange',
    });
    map.set('dead_60', {
      plainTitle: `Критично (${staleCritDays}+ дн.)`,
      count: deadStockCounts.dead60Count,
      badgeColor: 'red',
    });
    return map;
  }, [deadStockCounts, staleWarnDays, staleCritDays]);

  const ageSelectData = useMemo(
    () => [
      { value: 'all', label: 'Оборачиваемость: все' },
      {
        value: 'aging_30',
        label: `Залежавшиеся ${staleWarnDays}+ дн. (${deadStockCounts.aging30Count})`,
      },
      {
        value: 'dead_60',
        label: `Критично ${staleCritDays}+ дн. (${deadStockCounts.dead60Count})`,
      },
    ],
    [deadStockCounts, staleWarnDays, staleCritDays],
  );

  const activeMobileHiddenFiltersCount =
    (conditionFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'in_stock' ? 1 : 0) +
    (warehouseFilter !== 'all' ? 1 : 0) +
    (ageFilter !== 'all' ? 1 : 0) +
    (showZeroCatalog ? 1 : 0);

  const getDesktopFilterInputStyle = (
    isActive: boolean,
    tone: 'blue' | 'teal' | 'orange' | 'red' = 'blue',
  ): React.CSSProperties => {
    if (!isActive) {
      return {
        height: 36,
        minHeight: 36,
        fontWeight: 500,
        borderColor: '#CBD5E1',
        backgroundColor: '#FFFFFF',
        color: '#0F172A',
      };
    }
    const palette =
      tone === 'red'
        ? { border: '#FCA5A5', bg: '#FEF2F2', text: '#991B1B' }
        : tone === 'orange'
          ? { border: '#FDBA74', bg: '#FFF7ED', text: '#9A3412' }
          : tone === 'teal'
            ? { border: '#6EE7B7', bg: '#ECFDF5', text: '#065F46' }
            : { border: '#93C5FD', bg: '#EFF6FF', text: '#1E3A8A' };
    return {
      height: 36,
      minHeight: 36,
      fontWeight: 600,
      borderColor: palette.border,
      backgroundColor: palette.bg,
      color: palette.text,
    };
  };

  const filteredRows = useMemo(() => {
    if (!stockCfg.toggles.showTurnoverFilter || ageFilter === 'all') return baseFilteredRows;
    const minDays = ageFilter === 'dead_60' ? staleCritDays : staleWarnDays;
    return baseFilteredRows.filter((row) => {
      if (row.status === 'sold' || row.qty <= 0) return false;
      const days = getDaysInStock(row.createdAt);
      return days != null && days >= minDays;
    });
  }, [baseFilteredRows, ageFilter, stockCfg.toggles.showTurnoverFilter, staleWarnDays, staleCritDays]);

  const rowById = useMemo(() => new Map(rows.map((r) => [r.rowId, r])), [rows]);

  const selectedRows = useMemo(() => {
    const list: StockRow[] = [];
    for (const [id, checked] of Object.entries(rowSelection)) {
      if (!checked) continue;
      const found = rowById.get(id);
      if (found) {
        list.push(found);
      }
    }
    return list;
  }, [rowSelection, rowById]);

  const selectedTransferableRows = useMemo(
    () => selectedRows.filter((r) => r.status === 'in_stock' && r.qty > 0),
    [selectedRows],
  );

  // Горячая клавиша Shift+T (а также Ctrl+Alt+T) для мгновенного открытия быстрого перемещения по IMEI
  useEffect(() => {
    if (!allowQuickTransfer) return;

    const handleQuickTransferHotkey = (event: KeyboardEvent) => {
      if (quickTransferState.opened) return;
      if (document.querySelector('[role="dialog"]')) return;

      const isTKey =
        event.code === 'KeyT' ||
        event.key === 'T' ||
        event.key === 't' ||
        event.key === 'Е' ||
        event.key === 'е';
      if (!isTKey) return;

      const isCtrlAltT = (event.ctrlKey || event.metaKey) && event.altKey;
      const isShiftT =
        event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;

      if (!isShiftT && !isCtrlAltT) return;

      if (isShiftT) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target?.isContentEditable
        ) {
          return;
        }
      }

      event.preventDefault();
      setQuickTransferState({
        opened: true,
        seedRows: selectedTransferableRows,
      });
    };

    window.addEventListener('keydown', handleQuickTransferHotkey);
    return () => window.removeEventListener('keydown', handleQuickTransferHotkey);
  }, [allowQuickTransfer, quickTransferState.opened, selectedTransferableRows]);

  const handleToggleSingleRow = (rowId: string, checked: boolean) => {
    setRowSelection((prev) => {
      const next = { ...prev };
      if (checked) {
        next[rowId] = true;
      } else {
        delete next[rowId];
      }
      return next;
    });
  };

  const handleToggleManyRows = (rowIds: string[], checked: boolean) => {
    setRowSelection((prev) => {
      const next = { ...prev };
      for (const id of rowIds) {
        if (checked) {
          next[id] = true;
        } else {
          delete next[id];
        }
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    const next: MRT_RowSelectionState = {};
    for (const r of filteredRows) {
      next[r.rowId] = true;
    }
    setRowSelection(next);
  };

  const allInStockRows = useMemo(
    () => rows.filter((r) => r.status === 'in_stock' && r.qty > 0),
    [rows],
  );

  const summaryMetrics = useMemo(() => {
    let totalUnits = 0;
    let imeiCount = 0;
    let retailKopeks = 0;
    let costKopeks = 0;

    for (const r of filteredRows) {
      const effectiveQty = r.status === 'in_stock' ? r.qty : 0;
      totalUnits += effectiveQty;
      if (r.isSerialized && r.status === 'in_stock') {
        imeiCount += 1;
      }
      retailKopeks += toKopeks(r.price) * effectiveQty;
      if (showCost && r.cost != null) {
        costKopeks += toKopeks(r.cost) * effectiveQty;
      }
    }

    return {
      totalUnits,
      imeiCount,
      retailRub: retailKopeks / 100,
      costRub: costKopeks / 100,
    };
  }, [filteredRows, showCost]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    warehouseFilter !== 'all' ||
    categoryFilter !== 'all' ||
    conditionFilter !== 'all' ||
    statusFilter !== 'in_stock' ||
    ageFilter !== 'all' ||
    showZeroCatalog;

  const handleResetFilters = () => {
    setSearch('');
    setInstantSubmittedSearch(null);
    setWarehouseFilter('all');
    setCategoryFilter('all');
    setConditionFilter('all');
    setStatusFilter('in_stock');
    setAgeFilter('all');
    setShowZeroCatalog(false);
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
    clearPersistedState('crm_page_stock_mobile_page', 'session');
  };

  // Защита сохранённого индекса страницы при сужении выборки фильтрами
  useEffect(() => {
    if (stockQuery.isLoading) return;
    const pageSize = Math.max(1, pagination.pageSize || 25);
    const maxPageIndex = Math.max(0, Math.ceil(filteredRows.length / pageSize) - 1);
    if (pagination.pageIndex > maxPageIndex) {
      setPagination((prev) => ({ ...prev, pageIndex: maxPageIndex }));
    }
  }, [filteredRows.length, pagination.pageIndex, pagination.pageSize, setPagination, stockQuery.isLoading]);

  const handleExportExcel = async () => {
    if (filteredRows.length === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Нет данных для экспорта',
        message: 'По текущим фильтрам список остатков пуст',
      });
      return;
    }

    setExportingExcel(true);
    try {
      const ageLabel =
        ageFilter === 'dead_60'
          ? `Критично (${staleCritDays}+ дн.)`
          : ageFilter === 'aging_30'
            ? `Залежавшиеся (${staleWarnDays}+ дн.)`
            : '';
      await exportStockToExcel(filteredRows, {
        canViewCostPrice: showCost,
        storeLabel: currentStore?.name,
        filterSummary: ageLabel,
      });
      notifications.show({
        color: 'teal',
        title: 'Excel (.xlsx) выгружен',
        message: `Экспортировано позиций: ${filteredRows.length}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка формирования Excel',
        message: err instanceof Error ? err.message : 'Не удалось сформировать .xlsx отчёт',
      });
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportCsv = () => {
    if (filteredRows.length === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Нет данных для экспорта',
        message: 'По текущим фильтрам список остатков пуст',
      });
      return;
    }

    const headers = [
      'Модель',
      'Категория',
      'IMEI / Серийный номер',
      'Состояние',
      'АКБ (%)',
      'Точка / Склад',
      'Статус',
      'Дней на складе',
      ...(showCost ? ['Себестоимость (₽)'] : []),
      'Цена продажи (₽)',
      'Остаток (шт.)',
    ];

    const csvLines = [
      headers.map(escapeCsvCell).join(';'),
      ...filteredRows.map((r) => {
        const statusLabel = STOCK_STATUS_LABELS[r.status]?.label ?? r.status;
        const days = getDaysInStock(r.createdAt);
        const cells: Array<string | number> = [
          r.model,
          r.categoryName,
          r.imei || r.serialNo || '—',
          r.conditionLabel,
          r.batteryHealth != null ? `${r.batteryHealth}%` : '',
          r.pointName,
          statusLabel,
          days != null ? days : '',
          ...(showCost ? [r.cost != null ? r.cost : ''] : []),
          r.price,
          r.qty,
        ];
        return cells.map(escapeCsvCell).join(';');
      }),
    ];

    const blob = new Blob([`\uFEFF${csvLines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `icase-stock-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    notifications.show({
      color: 'teal',
      title: 'CSV выгружен',
      message: `Экспортировано позиций: ${filteredRows.length}`,
    });
  };

  const handleExportAvitoXml = (targetRows: StockRow[], mode: 'selected' | 'filtered') => {
    const activeOnly =
      mode === 'filtered'
        ? targetRows.filter((r) => r.status !== 'sold' && r.qty > 0)
        : targetRows;
    const rowsToExport = activeOnly.length > 0 ? activeOnly : targetRows;

    if (rowsToExport.length === 0) {
      notifications.show({
        color: 'yellow',
        title: 'Нет товаров для выгрузки на Авито',
        message: 'Выберите позиции галочками или измените фильтры склада',
      });
      return;
    }

    try {
      const freshCfg = loadMarketingConfig();
      const { filename, count } = downloadAvitoXmlFeed(rowsToExport, freshCfg);
      notifications.show({
        color: 'teal',
        title: 'XML-фид Авито сформирован',
        message: `Файл ${filename} (${count} объявл.) скачан`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка генерации XML Авито',
        message: err instanceof Error ? err.message : 'Не удалось сформировать XML-фид',
      });
    }
  };

  const columns = useMemo<MRT_ColumnDef<StockRow>[]>(() => {
    const list: MRT_ColumnDef<StockRow>[] = [
      {
        accessorKey: 'model',
        header: 'Модель',
        size: 225,
        Cell: ({ row }) => {
          const item = row.original;
          const isUsed = item.conditionKind === 'used';
          const photoSummary = isUsed
            ? getUsedItemPhotoSummarySync(item, usedPhotosMetaMap)
            : null;

          return (
            <Group gap="xs" wrap="nowrap" align="center">
              {isUsed && photoSummary && photoSummary.count > 0 && (
                <Tooltip
                  label={
                    photoSummary.allSynced
                      ? `Б/У отфотографировано: ${photoSummary.count} фото (выгружено на сайт)`
                      : `Б/У отфотографировано: ${photoSummary.count} фото (локально, ещё не на сайте)`
                  }
                  withArrow
                >
                  <Box
                    pos="relative"
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      overflow: 'hidden',
                      border: photoSummary.allSynced
                        ? '1.5px solid #0D9488'
                        : '1px solid #CBD5E1',
                      backgroundColor: '#F1F5F9',
                      flexShrink: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {photoSummary.coverUrl ? (
                      <img
                        src={photoSummary.coverUrl}
                        alt={item.model}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <Camera size={15} color="#0D9488" />
                    )}
                  </Box>
                </Tooltip>
              )}

              <Box style={{ minWidth: 0, flex: 1 }}>
                <Text fw={600} size="sm" lineClamp={2} lh={1.3}>
                  {item.model}
                </Text>
                <Group gap={6} mt={2} wrap="wrap">
                  <Text size="xs" c="dimmed">
                    {item.categoryName}
                  </Text>
                  {item.sku && (
                    <Text size="xs" c="dimmed" className="mono-imei">
                      · {item.sku}
                    </Text>
                  )}
                  {isUsed && photoSummary && (
                    photoSummary.count > 0 ? (
                      <Tooltip
                        label={
                          photoSummary.allSynced
                            ? 'Все фото Б/У синхронизированы с сайтом'
                            : 'Фото сохранены в карточке (нажмите «Отправить фото на сайт» в шторке)'
                        }
                        withArrow
                      >
                        <Badge
                          size="xs"
                          variant="light"
                          color={photoSummary.allSynced ? 'teal' : 'blue'}
                          leftSection={<Camera size={10} />}
                          className="tabular-nums"
                        >
                          {photoSummary.count} фото{photoSummary.allSynced ? ' · сайт' : ''}
                        </Badge>
                      </Tooltip>
                    ) : (
                      <Tooltip label="Б/У устройство ещё без реальных фотографий" withArrow>
                        <Badge
                          size="xs"
                          variant="outline"
                          color="gray"
                          leftSection={<Camera size={10} />}
                        >
                          Без фото
                        </Badge>
                      </Tooltip>
                    )
                  )}
                  {item.onSite && (
                    <Tooltip label="Опубликован на витрине сайта icase52.ru" withArrow>
                      <Badge
                        size="xs"
                        variant="light"
                        color="teal"
                        leftSection={<Globe size={10} />}
                      >
                        На сайте
                      </Badge>
                    </Tooltip>
                  )}
                  {item.warehouseZone === 'service' && (
                    <Badge size="xs" variant="outline" color="orange">
                      Сервис
                    </Badge>
                  )}
                  {isStockRowPublishedToTelegram(item, marketingConfig.publishedTelegramMap) && (
                    <Badge size="xs" variant="light" color="teal">
                      Опубликовано в TG
                    </Badge>
                  )}
                </Group>
              </Box>
            </Group>
          );
        },
      },
      {
        accessorKey: 'codeDisplay',
        header: 'IMEI / S/N',
        size: 165,
        Cell: ({ row }) => {
          const item = row.original;
          const copyValue = item.imei || item.serialNo;
          if (!copyValue) {
            return (
              <Text size="xs" c="dimmed">
                Без серийного учёта
              </Text>
            );
          }
          return (
            <Group
              gap={6}
              wrap="nowrap"
              onClick={(e) => {
                e.stopPropagation();
              }}
            >
              <Text size="xs" fw={600} className="mono-imei">
                {copyValue}
              </Text>
              <CopyButton value={copyValue} timeout={1500}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? 'Скопировано' : 'Копировать IMEI'} withArrow>
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      color={copied ? 'teal' : 'gray'}
                      onClick={(e) => {
                        e.stopPropagation();
                        copy();
                      }}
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
        accessorKey: 'conditionLabel',
        header: 'Состояние',
        size: 125,
        Cell: ({ row }) => {
          const item = row.original;
          return (
            <Group gap={6} wrap="wrap">
              <Badge
                size="sm"
                variant="light"
                color={item.conditionKind === 'used' ? 'blue' : 'teal'}
              >
                {item.conditionLabel}
              </Badge>
              {item.batteryHealth != null && (
                <Badge
                  size="sm"
                  variant="outline"
                  color={item.batteryHealth >= 85 ? 'teal' : 'orange'}
                  leftSection={<BatteryCharging size={11} />}
                  className="tabular-nums"
                >
                  {item.batteryHealth}%
                </Badge>
              )}
            </Group>
          );
        },
      },
      {
        accessorKey: 'pointName',
        header: 'Точка',
        size: 145,
        Cell: ({ row }) => {
          const item = row.original;
          const st = STOCK_STATUS_LABELS[item.status];
          const reservation = findReservationForStockRow(item, reservationsMap);
          const isReserved = item.status === 'reserved' || Boolean(reservation);
          return (
            <Stack gap={4}>
              <Text size="xs" fw={500} lineClamp={1}>
                {item.pointName}
              </Text>
              <Group gap={4} wrap="wrap">
                {isReserved && reservation ? (
                  <Tooltip
                    label={`Клиент: ${reservation.customerName}${reservation.customerPhone ? ` (${reservation.customerPhone})` : ''}${reservation.comment ? ` · ${reservation.comment}` : ''}`}
                    withArrow
                  >
                    <Badge size="xs" variant="light" color="yellow">
                      {formatReserveUntilBadge(reservation.expiresAt)}
                    </Badge>
                  </Tooltip>
                ) : (
                  <Badge size="xs" variant="light" color={st.color}>
                    {st.label}
                  </Badge>
                )}
              </Group>
            </Stack>
          );
        },
      },
      {
        id: 'daysInStock',
        header: 'На складе',
        size: 105,
        accessorFn: (row) => {
          if (row.status === 'sold' || row.qty <= 0) return -1;
          return getDaysInStock(row.createdAt) ?? -1;
        },
        Cell: ({ row }) => {
          const item = row.original;
          if (item.status === 'sold' || item.qty <= 0) {
            return (
              <Text size="xs" c="dimmed">
                —
              </Text>
            );
          }
          const days = getDaysInStock(item.createdAt);
          const status = getStockAgeStatus(days, staleWarnDays, staleCritDays);
          if (status === 'dead') {
            return (
              <Tooltip label={`Критично: товар лежит на складе ${staleCritDays}+ дней`} withArrow>
                <Badge
                  size="sm"
                  color="red"
                  variant="light"
                  leftSection={<AlertTriangle size={11} />}
                  className="tabular-nums"
                >
                  {formatDaysInStock(days)}
                </Badge>
              </Tooltip>
            );
          }
          if (status === 'aging') {
            return (
              <Tooltip label={`Залежавшийся остаток: на складе ${staleWarnDays}+ дней`} withArrow>
                <Badge
                  size="sm"
                  color="orange"
                  variant="light"
                  leftSection={<Clock size={11} />}
                  className="tabular-nums"
                >
                  {formatDaysInStock(days)}
                </Badge>
              </Tooltip>
            );
          }
          return (
            <Text size="xs" c="dimmed" className="tabular-nums">
              {formatDaysInStock(days)}
            </Text>
          );
        },
      },
    ];

    // Себестоимость, маржа и поставщик строго скрыты для продавца (seller) и мастера (master)
    if (showCost && stockCfg.toggles.showCostColumn) {
      list.push({
        accessorKey: 'cost',
        header: 'Себестоимость',
        size: 115,
        Cell: ({ row }) => (
          <Text size="sm" c="dimmed" fw={500} className="tabular-nums">
            {row.original.cost != null ? formatMoney(row.original.cost) : '—'}
          </Text>
        ),
      });
    }

    if (showCost && stockCfg.toggles.showMarginColumn) {
      list.push({
        id: 'margin',
        header: 'Маржа',
        size: 110,
        accessorFn: (row) => (row.cost != null ? row.price - row.cost : null),
        Cell: ({ row }) => {
          const cost = row.original.cost;
          if (cost == null) {
            return (
              <Text size="xs" c="dimmed">
                —
              </Text>
            );
          }
          const diff = row.original.price - cost;
          return (
            <Text
              size="sm"
              fw={600}
              c={diff > 0 ? 'teal.7' : diff < 0 ? 'red.7' : 'dimmed'}
              className="tabular-nums"
            >
              {formatMoney(diff)}
            </Text>
          );
        },
      });
    }

    if (showCost && stockCfg.toggles.showSupplierColumn) {
      list.push({
        id: 'supplier',
        header: 'Поставщик',
        size: 130,
        accessorFn: (row) => {
          const m = /(?:Поставщик|Supplier):\s*([^·;\r\n]+)/i.exec(row.note || '');
          return m?.[1]?.trim() || '';
        },
        Cell: ({ row }) => {
          const m = /(?:Поставщик|Supplier):\s*([^·;\r\n]+)/i.exec(row.original.note || '');
          const sup = m?.[1]?.trim();
          return (
            <Text size="xs" c={sup ? 'dark.7' : 'dimmed'} lineClamp={1}>
              {sup || '—'}
            </Text>
          );
        },
      });
    }

    list.push(
      {
        accessorKey: 'price',
        header: 'Цена продажи',
        size: 120,
        Cell: ({ row }) => (
          <Text size="sm" fw={700} className="tabular-nums">
            {formatMoney(row.original.price)}
          </Text>
        ),
      },
      {
        accessorKey: 'qty',
        header: 'Остаток',
        size: 90,
        Cell: ({ row }) => {
          const qty = row.original.qty;
          return (
            <Badge
              size="md"
              variant="light"
              color={qty > 0 ? 'teal' : 'gray'}
              className="tabular-nums"
            >
              {qty} шт.
            </Badge>
          );
        },
      },
      {
        id: 'rowActions',
        header: 'Действия',
        size: 250,
        enableSorting: false,
        enableColumnFilter: false,
        Cell: ({ row }) => {
          const item = row.original;
          const inStock = item.status === 'in_stock' && item.qty > 0;
          const res = findReservationForStockRow(item, reservationsMap);
          const isReserved = Boolean(res) || item.status === 'reserved';
          return (
            <Group
              gap={4}
              wrap="nowrap"
              onClick={(e) => {
                e.stopPropagation();
              }}
            >
              {allowPos && inStock && (
                <Tooltip label="Отправить в POS-кассу" withArrow>
                  <ActionIcon
                    variant="light"
                    color="blue"
                    size="md"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSendToPos(item);
                    }}
                    aria-label="Отправить в кассу"
                  >
                    <ShoppingCart size={15} />
                  </ActionIcon>
                </Tooltip>
              )}

              {allowTransfer && inStock && (
                <Tooltip label="Переместить между точками" withArrow>
                  <ActionIcon
                    variant="light"
                    color="indigo"
                    size="md"
                    onClick={(e) => {
                      e.stopPropagation();
                      setTransferModalState({ opened: true, seedRows: [item] });
                    }}
                    aria-label="Переместить устройство"
                  >
                    <ArrowLeftRight size={15} />
                  </ActionIcon>
                </Tooltip>
              )}

              <Tooltip label="Печать этикетки IMEI" withArrow>
                <ActionIcon
                  variant="subtle"
                  color="blue"
                  size="md"
                  loading={printingBatch}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handlePrintRows([item], 'label');
                  }}
                  aria-label="Печать этикетки"
                >
                  <Printer size={15} />
                </ActionIcon>
              </Tooltip>

              <Tooltip label="Печать ценника" withArrow>
                <ActionIcon
                  variant="subtle"
                  color="teal"
                  size="md"
                  loading={printingBatch}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handlePrintRows([item], 'price_tag');
                  }}
                  aria-label="Печать ценника"
                >
                  <Tag size={15} />
                </ActionIcon>
              </Tooltip>

              <Tooltip label="В Telegram" withArrow>
                <ActionIcon
                  variant="subtle"
                  color="cyan"
                  size="md"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTelegramPublishRow(item);
                  }}
                  aria-label="В Telegram"
                >
                  <Send size={15} />
                </ActionIcon>
              </Tooltip>

              <Tooltip label="Редактировать" withArrow>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="md"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditItemRow(item);
                  }}
                  aria-label="Редактировать"
                >
                  <Pencil size={15} />
                </ActionIcon>
              </Tooltip>

              {isReserved ? (
                <Tooltip label="Снять резерв" withArrow>
                  <ActionIcon
                    variant="light"
                    color="yellow"
                    size="md"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleReleaseReserve(item);
                    }}
                    aria-label="Снять резерв"
                  >
                    <BookmarkX size={15} />
                  </ActionIcon>
                </Tooltip>
              ) : (
                inStock && (
                  <Tooltip label="В резерв" withArrow>
                    <ActionIcon
                      variant="subtle"
                      color="yellow"
                      size="md"
                      onClick={(e) => {
                        e.stopPropagation();
                        setReserveItemRow(item);
                      }}
                      aria-label="В резерв"
                    >
                      <Bookmark size={15} />
                    </ActionIcon>
                  </Tooltip>
                )
              )}

              {onSendToRepair && inStock && (
                <Tooltip label="Отправить в ремонт" withArrow>
                  <ActionIcon
                    variant="subtle"
                    color="orange"
                    size="md"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSendToRepair(item);
                    }}
                    aria-label="В ремонт"
                  >
                    <Wrench size={15} />
                  </ActionIcon>
                </Tooltip>
              )}

              {allowWriteOff && inStock && (
                <Tooltip label="Списать товар" withArrow>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    size="md"
                    onClick={(e) => {
                      e.stopPropagation();
                      setWriteOffRows([item]);
                    }}
                    aria-label="Списать"
                  >
                    <Trash2 size={15} />
                  </ActionIcon>
                </Tooltip>
              )}

              <Tooltip label="История и карточка IMEI" withArrow>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="md"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHistoryRow(item);
                  }}
                  aria-label="Открыть историю IMEI"
                >
                  <History size={15} />
                </ActionIcon>
              </Tooltip>
            </Group>
          );
        },
      },
    );

    return list;
  }, [showCost, stockCfg.toggles.showCostColumn, stockCfg.toggles.showMarginColumn, stockCfg.toggles.showSupplierColumn, staleWarnDays, staleCritDays, allowPos, allowTransfer, allowWriteOff, onSendToPos, onSendToRepair, printingBatch, marketingConfig.publishedTelegramMap, reservationsMap, usedPhotosMetaMap]);

  const mobileHiddenColumns = useMemo(
    () => ({
      pointName: false,
      conditionLabel: false,
      ...(showCost ? { cost: false } : {}),
    }),
    [showCost],
  );
  const savedViewsEnabled = useFeatureFlag('enableSavedViews');
  const { isTraineeMode } = useTraineeMode();
  const columnDesignerEnabled = useFeatureFlag('enableTableColumnDesigner');
  const { columns: stockColLayout } = useTableColumnsConfig('stock');
  const configuredColumns = useMemo(
    () =>
      columnDesignerEnabled
        ? applyTableColumnsLayout(
            columns,
            (col) => String(col.id ?? col.accessorKey ?? ''),
            stockColLayout,
          )
        : columns,
    [columnDesignerEnabled, columns, stockColLayout],
  );
  const sellerHiddenColSet = useMemo(
    () => (showCost ? undefined : new Set(['cost', 'margin', 'supplier'])),
    [showCost],
  );
  const mrtState = useResponsiveMrtState(mobileHiddenColumns, isMobile);

  const table = useMantineReactTable({
    columns: configuredColumns,
    data: filteredRows,
    localization: MRT_RU_LOCALIZATION,
    getRowId: (row) => row.rowId,
    enableRowSelection: true,
    selectAllMode: 'page',
    autoResetPageIndex: false,
    onRowSelectionChange: setRowSelection,
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    onDensityChange: mrtState.onDensityChange,
    onColumnVisibilityChange: mrtState.onColumnVisibilityChange,
    enableGlobalFilter: false,
    enableColumnFilters: false,
    enableDensityToggle: !isTraineeMode,
    enableFullScreenToggle: false,
    enableHiding: !isTraineeMode,
    enableStickyHeader: !isMobile,
    positionToolbarAlertBanner: 'top',
    initialState: {
      density: isMobile ? 'xs' : 'md',
    },
    state: {
      rowSelection,
      sorting,
      pagination,
      density: mrtState.density,
      columnVisibility: mrtState.columnVisibility,
      isLoading: stockQuery.isLoading,
      showProgressBars: stockQuery.isFetching,
    },
    mantinePaperProps: {
      shadow: 'none',
      radius: 'md',
      withBorder: true,
      style: {
        borderColor: '#E2E8F0',
        backgroundColor: '#FFFFFF',
        maxWidth: '100%',
      },
    },
    mantineTableContainerProps: {
      style: {
        ...RESPONSIVE_MRT_CONTAINER_PROPS.style,
        maxHeight: isMobile ? undefined : 'calc(100vh - 340px)',
      },
    },
    mantineTableProps: {
      highlightOnHover: true,
      striped: false,
      withColumnBorders: false,
    },
    mantineTableBodyRowProps: ({ row }) => ({
      className: 'crm-mrt-row',
      onClick: (event) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, input, a, [role="checkbox"]')) {
          return;
        }
        setHistoryRow(row.original);
      },
      style: {
        cursor: 'pointer',
      },
    }),
    renderTopToolbarCustomActions: () => (
      <Group gap="xs" wrap="wrap" align="center">
        <Badge variant="light" color="blue" size="lg" className="tabular-nums">
          Позиций: {filteredRows.length}
        </Badge>
        <Badge variant="light" color="teal" size="lg" className="tabular-nums">
          IMEI в наличии: {summaryMetrics.imeiCount}
        </Badge>
        {!isTraineeMode && filteredRows.length > 0 && selectedRows.length < filteredRows.length && (
          <Button
            size="xs"
            variant="subtle"
            color="teal"
            leftSection={<CheckSquare size={14} />}
            onClick={handleSelectAllFiltered}
            className="tabular-nums"
          >
            Выбрать все ({filteredRows.length})
          </Button>
        )}
        {columnDesignerEnabled && (
          <TableColumnsDesignerButton
            tableId="stock"
            actorName={staff.fullName || staff.email}
            actorRole={perms.roleLabel}
            hiddenColumnIds={sellerHiddenColSet}
          />
        )}
      </Group>
    ),
  });

  return (
    <Stack gap="md" pb={isMobile && stockTab === 'products' && selectedRows.length > 0 ? 88 : 0}>
      {/* Верхний переключатель: Товары на складе | Услуги */}
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <SegmentedControl
          size={isMobile ? 'xs' : 'sm'}
          radius="md"
          color="blue"
          style={{ width: isMobile ? '100%' : 'auto' }}
          value={stockTab}
          onChange={(val) => setStockTab(val as 'products' | 'services' | 'documents')}
          data={[
            {
              value: 'products',
              label: `Товары на складе (${summaryMetrics.totalUnits})`,
            },
            {
              value: 'services',
              label: `Услуги (${allCatalogServices.filter((x) => x.isActive).length})`,
            },
            {
              value: 'documents',
              label:
                stockDocsCountQuery.data !== undefined
                  ? `Накладные (${stockDocsCountQuery.data})`
                  : 'Накладные',
            },
          ]}
        />
      </Group>

      {stockTab === 'services' ? (
        <StockServicesPanel staff={staff} />
      ) : stockTab === 'documents' ? (
        <StockDocumentsPanel staff={staff} currentStore={currentStore} />
      ) : (
        <>
      {/* Шапка экрана Склада + сводные показатели + главные кнопки действий */}
      <Paper p="md">
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Box>
            <Group gap="xs" align="center">
              <Title order={3}>Склад и серийный учёт IMEI</Title>
              <Badge variant="light" color="gray" className="tabular-nums">
                {summaryMetrics.totalUnits} шт. в наличии
              </Badge>
            </Group>
            <Group gap="md" mt={4} wrap="wrap">
              <Text size="xs" c="dimmed" className="tabular-nums">
                Розничная оценка выборки:{' '}
                <Text span fw={700} c="dark">
                  {formatMoney(summaryMetrics.retailRub)}
                </Text>
              </Text>
              <RequirePermission permission="canViewCostPrice">
                <Text size="xs" c="dimmed" className="tabular-nums">
                  Закупочная себестоимость:{' '}
                  <Text span fw={700} c="dark">
                    {formatMoney(summaryMetrics.costRub)}
                  </Text>
                </Text>
              </RequirePermission>
            </Group>
          </Box>

          <Group
            gap="xs"
            align="center"
            wrap={isMobile ? 'wrap' : 'nowrap'}
            justify={isMobile ? 'stretch' : 'flex-end'}
            data-testid="stock-toolbar-actions"
            style={{ width: isMobile ? '100%' : 'auto', flexShrink: 0 }}
          >
            <Group
              gap="xs"
              align="center"
              wrap="nowrap"
              style={{ width: isMobile ? '100%' : 'auto', flexShrink: 0 }}
            >
              {!isTraineeMode && (
                <>
              <Menu withinPortal position="bottom-end" shadow="md" width={240}>
                <Menu.Target>
                  <Button
                    variant="default"
                    size="sm"
                    h={36}
                    px={isMobile ? 10 : 'sm'}
                    style={{ flex: isMobile ? '1.15 1 0%' : '0 0 auto', minWidth: 0 }}
                    rightSection={<ChevronDown size={14} />}
                    data-testid="stock-operations-menu-btn"
                  >
                    Операции
                  </Button>
                </Menu.Target>
                <Menu.Dropdown>
                  {allowQuickTransfer && (
                    <Menu.Item
                      leftSection={<ArrowLeftRight size={15} color="#2563EB" />}
                      data-testid="open-quick-transfer-btn"
                      onClick={() =>
                        setQuickTransferState({
                          opened: true,
                          seedRows: selectedTransferableRows,
                        })
                      }
                    >
                      Переместить по IMEI
                      {selectedTransferableRows.length > 0
                        ? ` (${selectedTransferableRows.length})`
                        : ''}
                    </Menu.Item>
                  )}
                  {perms.canManageStock && onOpenInventory && (
                    <Menu.Item
                      leftSection={<ClipboardCheck size={15} color="#4F46E5" />}
                      rightSection={
                        hasInventoryDraft ? (
                          <Badge size="xs" color="yellow" variant="filled">
                            Черновик
                          </Badge>
                        ) : undefined
                      }
                      onClick={onOpenInventory}
                    >
                      Инвентаризация
                    </Menu.Item>
                  )}
                  <Menu.Item
                    leftSection={<Calculator size={15} color="#0891B2" />}
                    onClick={() => setTradeInCalcOpened(true)}
                  >
                    Калькулятор Trade-In
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>

              <Menu withinPortal position="bottom-end" shadow="md" width={235}>
                <Menu.Target>
                  <Button
                    variant="default"
                    size="sm"
                    h={36}
                    px={isMobile ? 10 : 'sm'}
                    style={{ flex: isMobile ? '1 1 0%' : '0 0 auto', minWidth: 0 }}
                    loading={exportingExcel}
                    rightSection={<ChevronDown size={14} />}
                    data-testid="stock-export-import-menu-btn"
                  >
                    {isMobile ? 'Экспорт' : 'Выгрузка / Импорт'}
                  </Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item
                    leftSection={<FileSpreadsheet size={15} color="#16A34A" />}
                    onClick={() => void handleExportExcel()}
                  >
                    Экспорт Excel (.xlsx)
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<FileCode2 size={15} color="#7C3AED" />}
                    onClick={() => handleExportAvitoXml(filteredRows, 'filtered')}
                  >
                    Выгрузить XML (Авито)
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<Download size={15} color="#475569" />}
                    onClick={handleExportCsv}
                  >
                    Экспорт CSV
                  </Menu.Item>
                  {perms.canManageStock && showCost && (
                    <>
                      <Menu.Divider />
                      <Menu.Item
                        leftSection={<Upload size={15} color="#0D9488" />}
                        onClick={() => setPriceImportOpened(true)}
                      >
                        Импорт прайса
                      </Menu.Item>
                    </>
                  )}
                </Menu.Dropdown>
              </Menu>
                </>
              )}

              <Tooltip label="Обновить остатки со склада" withArrow>
                <ActionIcon
                  variant="default"
                  size={36}
                  w={36}
                  h={36}
                  radius="md"
                  style={{ flexShrink: 0 }}
                  onClick={() => void stockQuery.refetch()}
                  loading={stockQuery.isFetching}
                  aria-label="Обновить данные склада"
                >
                  <RefreshCw size={16} />
                </ActionIcon>
              </Tooltip>

              <SectionSettingsButton section="stock" staff={staff} />
            </Group>

            <RequirePermission permission="canManageStock">
              {allowReceive && (
                <Button
                  color="teal"
                  size="sm"
                  h={36}
                  fullWidth={isMobile}
                  style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                  leftSection={<PackagePlus size={16} />}
                  onClick={() => {
                    setReceivingPreset(null);
                    setReceivingOpened(true);
                  }}
                >
                  + Приёмка товара
                </Button>
              )}
            </RequirePermission>
          </Group>
        </Group>
      </Paper>

      {/* Ошибка загрузки с кнопкой повтора */}
      {stockQuery.isError && (
        <Alert
          color="red"
          variant="light"
          icon={<AlertCircle size={18} />}
          title="Не удалось загрузить складские остатки"
        >
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Text size="sm">
              {stockQuery.error instanceof Error
                ? stockQuery.error.message
                : 'Проверьте соединение с сервером и попробуйте ещё раз.'}
            </Text>
            <Button
              size="xs"
              color="red"
              variant="light"
              leftSection={<RefreshCw size={14} />}
              onClick={() => void stockQuery.refetch()}
            >
              Повторить
            </Button>
          </Group>
        </Alert>
      )}

      {/* Компактная панель фильтров Склада: на ПК — 2 ровные строки с выпадающими списками, на телефоне — скролл-категории + кнопка «Фильтры» */}
      <Paper
        p={isMobile ? 'sm' : 'md'}
        radius="md"
        withBorder
        data-testid="stock-compact-filter-panel"
        style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
      >
        {isMobile ? (
          <Stack gap={8}>
            {/* Мобильная строка 1: Поиск + кнопка «Фильтры» со счётчиком + быстрый сброс */}
            <Group gap={6} wrap="nowrap" align="center" data-testid="stock-filter-top-row">
              <TextInput
                size="sm"
                className="crm-stock-search-input"
                style={{ flex: 1, minWidth: 0 }}
                styles={{ input: { height: 36, minHeight: 36 } }}
                placeholder="Поиск: модель, IMEI…"
                leftSection={<Search size={16} />}
                data-testid="stock-search-input"
                value={search}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  if (isEsimEidBarcode(val)) {
                    notifications.show({
                      color: 'orange',
                      title: 'Отсканирован EID (eSIM, 32 цифры)',
                      message:
                        'Для поиска на складе отсканируйте штрихкод IMEI (15 цифр), S/N или EAN/UPC',
                    });
                    setSearch('');
                    return;
                  }
                  setSearch(val);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setInstantSubmittedSearch(e.currentTarget.value);
                  }
                }}
                rightSection={
                  search ? (
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      color="gray"
                      onClick={() => setSearch('')}
                      aria-label="Очистить поиск"
                    >
                      <X size={14} />
                    </ActionIcon>
                  ) : null
                }
              />

              {!isTraineeMode && (
              <Button
                type="button"
                size="sm"
                h={36}
                px={10}
                radius="md"
                variant={
                  mobileFiltersOpen || activeMobileHiddenFiltersCount > 0 ? 'light' : 'default'
                }
                color={mobileFiltersOpen || activeMobileHiddenFiltersCount > 0 ? 'blue' : 'gray'}
                style={{ flexShrink: 0 }}
                leftSection={<SlidersHorizontal size={15} />}
                rightSection={
                  <ChevronDown
                    size={14}
                    style={{
                      transform: mobileFiltersOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 160ms ease',
                    }}
                  />
                }
                aria-expanded={mobileFiltersOpen}
                data-testid="stock-mobile-filters-toggle-btn"
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
              >
                <Group gap={5} wrap="nowrap" align="center">
                  <span>Фильтры</span>
                  {activeMobileHiddenFiltersCount > 0 && (
                    <Badge
                      size="xs"
                      circle
                      variant="filled"
                      color="blue"
                      className="tabular-nums"
                      data-testid="stock-mobile-filters-badge"
                    >
                      {activeMobileHiddenFiltersCount}
                    </Badge>
                  )}
                </Group>
              </Button>
              )}

              {hasActiveFilters && (
                <Tooltip label="Сбросить все фильтры" withArrow>
                  <ActionIcon
                    type="button"
                    variant="light"
                    color="red"
                    size={36}
                    w={36}
                    h={36}
                    radius="md"
                    style={{ flexShrink: 0 }}
                    onClick={handleResetFilters}
                    aria-label="Сбросить фильтры"
                    data-testid="stock-reset-filters-btn"
                  >
                    <RotateCcw size={15} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>

            {/* Мобильная строка 2: Горизонтальное скролл-меню категорий */}
            {categoryPillItems.length > 1 && (
              <HorizontalPillBar
                items={categoryPillItems}
                value={activePrimaryCategoryValue}
                onChange={(val) => setCategoryFilter(val || 'all')}
                ariaLabel="Фильтр по категории"
                data-testid="stock-category-pills"
                pillTestIdPrefix="stock-category-pill"
              />
            )}

            {/* Мобильная раскрывающаяся карточка остальных фильтров */}
            <Collapse in={mobileFiltersOpen}>
              <Paper
                p="sm"
                radius="md"
                data-testid="stock-mobile-filters-collapse"
                style={{
                  backgroundColor: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                }}
              >
                <Stack gap={10}>
                  <Box>
                    <Text size="xs" fw={600} c="#475569" mb={4}>
                      Состояние товара
                    </Text>
                    <SegmentedControl
                      fullWidth
                      size="xs"
                      radius="md"
                      data-testid="stock-condition-segmented"
                      value={conditionFilter}
                      onChange={(val) => setConditionFilter(val as 'all' | 'new' | 'used')}
                      data={[
                        { value: 'all', label: 'Все' },
                        { value: 'new', label: 'Новые' },
                        { value: 'used', label: 'Б/У' },
                      ]}
                    />
                  </Box>

                  <SimpleGrid cols={{ base: 1, xs: 2 }} spacing={8}>
                    <SafeSelect
                      size="sm"
                      label="Статус наличия"
                      aria-label="Статус наличия"
                      data-testid="stock-status-select"
                      allowDeselect={false}
                      className="tabular-nums"
                      comboboxProps={{ withinPortal: true, zIndex: 500 }}
                      leftSection={
                        <Box
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 999,
                            backgroundColor: statusDotColorByValue[statusFilter] ?? '#10B981',
                          }}
                        />
                      }
                      value={statusFilter}
                      onChange={(val) => setStatusFilter((val || 'in_stock') as typeof statusFilter)}
                      data={statusSelectData}
                      renderOption={({ option, checked }) => {
                        const meta = statusSelectMetaMap.get(option.value);
                        return (
                          <Group justify="space-between" gap="xs" wrap="nowrap" w="100%">
                            <Group gap={7} wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                              <Box
                                style={{
                                  width: 7,
                                  height: 7,
                                  borderRadius: 999,
                                  flexShrink: 0,
                                  backgroundColor: meta?.dotColor ?? '#64748B',
                                }}
                              />
                              <Text size="xs" fw={checked ? 700 : 500} lineClamp={1}>
                                {meta?.plainTitle ?? option.label}
                              </Text>
                            </Group>
                            <Group gap={6} wrap="nowrap">
                              <Badge
                                size="xs"
                                radius="xl"
                                variant={checked ? 'filled' : 'light'}
                                color={meta?.badgeColor ?? 'gray'}
                                className="tabular-nums"
                              >
                                {meta?.count ?? 0}
                              </Badge>
                              {checked && <Check size={13} color="#2563EB" />}
                            </Group>
                          </Group>
                        );
                      }}
                    />

                    {showWarehousePills && (
                      <SafeSelect
                        size="sm"
                        label="Точка / склад"
                        aria-label="Точка или склад"
                        data-testid="stock-warehouse-select"
                        allowDeselect={false}
                        className="tabular-nums"
                        comboboxProps={{ withinPortal: true, zIndex: 500 }}
                        leftSection={<MapPin size={14} color="#64748B" />}
                        value={warehouseFilter}
                        onChange={(val) => setWarehouseFilter(val || 'all')}
                        data={warehouseSelectData}
                        renderOption={({ option, checked }) => {
                          const meta = warehouseSelectMetaMap.get(option.value);
                          return (
                            <Group justify="space-between" gap="xs" wrap="nowrap" w="100%">
                              <Text
                                size="xs"
                                fw={checked ? 700 : 500}
                                lineClamp={1}
                                style={{ flex: 1 }}
                              >
                                {meta?.plainTitle ?? option.label}
                              </Text>
                              <Group gap={6} wrap="nowrap">
                                {option.value !== 'all' && (
                                  <Badge
                                    size="xs"
                                    radius="xl"
                                    variant={checked ? 'filled' : 'light'}
                                    color="blue"
                                    className="tabular-nums"
                                  >
                                    {meta?.count ?? 0}
                                  </Badge>
                                )}
                                {checked && <Check size={13} color="#2563EB" />}
                              </Group>
                            </Group>
                          );
                        }}
                      />
                    )}

                    {stockCfg.toggles.showTurnoverFilter && (
                    <SafeSelect
                      size="sm"
                      label="Оборачиваемость"
                      aria-label="Оборачиваемость"
                      data-testid="stock-age-select"
                      allowDeselect={false}
                      className="tabular-nums"
                      comboboxProps={{ withinPortal: true, zIndex: 500 }}
                      leftSection={
                        <Clock
                          size={14}
                          color={
                            ageFilter === 'dead_60'
                              ? '#DC2626'
                              : ageFilter === 'aging_30'
                                ? '#EA580C'
                                : '#64748B'
                          }
                        />
                      }
                      value={ageFilter}
                      onChange={(val) => setAgeFilter((val || 'all') as typeof ageFilter)}
                      data={ageSelectData}
                      renderOption={({ option, checked }) => {
                        const meta = ageSelectMetaMap.get(option.value);
                        return (
                          <Group justify="space-between" gap="xs" wrap="nowrap" w="100%">
                            <Text
                              size="xs"
                              fw={checked ? 700 : 500}
                              lineClamp={1}
                              style={{ flex: 1 }}
                            >
                              {meta?.plainTitle ?? option.label}
                            </Text>
                            <Group gap={6} wrap="nowrap">
                              {meta?.count !== undefined && (
                                <Badge
                                  size="xs"
                                  radius="xl"
                                  variant={checked ? 'filled' : 'light'}
                                  color={meta.badgeColor}
                                  className="tabular-nums"
                                >
                                  {meta.count}
                                </Badge>
                              )}
                              {checked && <Check size={13} color="#2563EB" />}
                            </Group>
                          </Group>
                        );
                      }}
                    />
                    )}
                  </SimpleGrid>

                  {!isTraineeMode && zeroStockProducts.length > 0 && (
                    <Button
                      type="button"
                      size="xs"
                      radius="md"
                      fullWidth
                      color={showZeroCatalog ? 'blue' : 'gray'}
                      variant={showZeroCatalog ? 'filled' : 'default'}
                      data-testid="stock-zero-catalog-btn"
                      rightSection={
                        <Badge
                          size="xs"
                          color={showZeroCatalog ? 'dark' : 'blue'}
                          variant={showZeroCatalog ? 'white' : 'light'}
                          className="tabular-nums"
                        >
                          {zeroStockProducts.length}
                        </Badge>
                      }
                      onClick={() => setShowZeroCatalog((prev) => !prev)}
                    >
                      В каталоге 0 шт.
                    </Button>
                  )}

                  <Group
                    justify="space-between"
                    align="center"
                    pt={6}
                    style={{ borderTop: '1px solid #E2E8F0' }}
                  >
                    {hasActiveFilters ? (
                      <Button
                        type="button"
                        size="compact-xs"
                        variant="subtle"
                        color="red"
                        leftSection={<RotateCcw size={13} />}
                        onClick={handleResetFilters}
                      >
                        Сбросить всё
                      </Button>
                    ) : (
                      <Text size="11px" c="dimmed">
                        Показаны актуальные остатки
                      </Text>
                    )}

                    <Button
                      type="button"
                      size="compact-xs"
                      radius="md"
                      variant="light"
                      color="blue"
                      onClick={() => setMobileFiltersOpen(false)}
                    >
                      Готово
                    </Button>
                  </Group>
                </Stack>
              </Paper>
            </Collapse>
          </Stack>
        ) : (
          <Stack gap={8}>
            {/* Десктоп строка 1 (36px): Поиск + Состояние (Все / Новые / Б/У) + В каталоге 0 шт. + Сбросить */}
            <Group gap={8} wrap="nowrap" align="center" data-testid="stock-filter-top-row">
              <TextInput
                size="sm"
                className="crm-stock-search-input"
                style={{ flex: 1, minWidth: 200 }}
                styles={{ input: { height: 36, minHeight: 36 } }}
                placeholder="Поиск: модель, SKU, IMEI..."
                leftSection={<Search size={16} />}
                data-testid="stock-search-input"
                value={search}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  if (isEsimEidBarcode(val)) {
                    notifications.show({
                      color: 'orange',
                      title: 'Отсканирован EID (eSIM, 32 цифры)',
                      message:
                        'Для поиска на складе отсканируйте штрихкод IMEI (15 цифр), S/N или EAN/UPC',
                    });
                    setSearch('');
                    return;
                  }
                  setSearch(val);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setInstantSubmittedSearch(e.currentTarget.value);
                  }
                }}
                rightSection={
                  search ? (
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      color="gray"
                      onClick={() => setSearch('')}
                      aria-label="Очистить поиск"
                    >
                      <X size={14} />
                    </ActionIcon>
                  ) : null
                }
              />

              <SegmentedControl
                size="xs"
                radius="md"
                styles={{
                  root: {
                    height: 36,
                    padding: 3,
                    backgroundColor: '#F1F5F9',
                    flexShrink: 0,
                  },
                  label: {
                    paddingInline: 12,
                    fontWeight: 600,
                    lineHeight: '22px',
                  },
                }}
                data-testid="stock-condition-segmented"
                value={conditionFilter}
                onChange={(val) => setConditionFilter(val as 'all' | 'new' | 'used')}
                data={[
                  { value: 'all', label: 'Все' },
                  { value: 'new', label: 'Новые' },
                  { value: 'used', label: 'Б/У' },
                ]}
              />

              {zeroStockProducts.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  h={36}
                  px={12}
                  radius="md"
                  color={showZeroCatalog ? 'blue' : 'gray'}
                  variant={showZeroCatalog ? 'light' : 'default'}
                  style={{
                    flexShrink: 0,
                    borderColor: showZeroCatalog ? '#93C5FD' : '#CBD5E1',
                  }}
                  data-testid="stock-zero-catalog-btn"
                  rightSection={
                    <Badge
                      size="xs"
                      radius="xl"
                      color="blue"
                      variant={showZeroCatalog ? 'filled' : 'light'}
                      className="tabular-nums"
                    >
                      {zeroStockProducts.length}
                    </Badge>
                  }
                  onClick={() => setShowZeroCatalog((prev) => !prev)}
                >
                  В каталоге 0 шт.
                </Button>
              )}

              {hasActiveFilters && (
                <Button
                  type="button"
                  size="sm"
                  h={36}
                  px={12}
                  radius="md"
                  variant="light"
                  color="red"
                  style={{ flexShrink: 0 }}
                  leftSection={<RotateCcw size={14} />}
                  data-testid="stock-reset-filters-btn"
                  onClick={handleResetFilters}
                >
                  Сбросить
                </Button>
              )}
            </Group>

            {isTraineeMode ? (
              categoryPillItems.length > 1 && (
                <HorizontalPillBar
                  items={categoryPillItems}
                  value={activePrimaryCategoryValue}
                  onChange={(val) => setCategoryFilter(val || 'all')}
                  ariaLabel="Фильтр по категории"
                  data-testid="stock-trainee-category-pills"
                  pillTestIdPrefix="stock-category-pill"
                />
              )
            ) : (
              <Box
              data-testid="stock-filter-dropdowns-row"
              style={{
                display: 'grid',
                gridTemplateColumns: showWarehousePills
                  ? 'repeat(4, minmax(0, 1fr))'
                  : 'repeat(3, minmax(0, 1fr))',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <SafeSelect
                size="sm"
                aria-label="Фильтр по категории"
                data-testid="stock-category-select"
                placeholder="Все категории"
                searchable
                allowDeselect={false}
                nothingFoundMessage="Категория не найдена"
                className="tabular-nums"
                comboboxProps={{ withinPortal: true, zIndex: 400 }}
                leftSection={
                  <Layers
                    size={15}
                    color={activePrimaryCategoryValue !== 'all' ? '#2563EB' : '#64748B'}
                  />
                }
                styles={{
                  input: getDesktopFilterInputStyle(activePrimaryCategoryValue !== 'all', 'blue'),
                }}
                value={activePrimaryCategoryValue}
                onChange={(val) => setCategoryFilter(val || 'all')}
                data={categorySelectData}
                renderOption={({ option, checked }) => {
                  const meta = categorySelectMetaMap.get(option.value);
                  return (
                    <Group justify="space-between" gap="xs" wrap="nowrap" w="100%">
                      <Text size="xs" fw={checked ? 700 : 500} lineClamp={1} style={{ flex: 1 }}>
                        {meta?.plainTitle ?? option.label}
                      </Text>
                      <Group gap={6} wrap="nowrap">
                        {option.value !== 'all' && (
                          <Badge
                            size="xs"
                            radius="xl"
                            variant={checked ? 'filled' : 'light'}
                            color="blue"
                            className="tabular-nums"
                          >
                            {meta?.count ?? 0}
                          </Badge>
                        )}
                        {checked && <Check size={13} color="#2563EB" />}
                      </Group>
                    </Group>
                  );
                }}
              />

              <SafeSelect
                size="sm"
                aria-label="Фильтр по статусу устройства"
                data-testid="stock-status-select"
                allowDeselect={false}
                className="tabular-nums"
                comboboxProps={{ withinPortal: true, zIndex: 400 }}
                leftSection={
                  <Box
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 999,
                      backgroundColor: statusDotColorByValue[statusFilter] ?? '#10B981',
                    }}
                  />
                }
                styles={{
                  input: getDesktopFilterInputStyle(statusFilter !== 'in_stock', 'blue'),
                }}
                value={statusFilter}
                onChange={(val) => setStatusFilter((val || 'in_stock') as typeof statusFilter)}
                data={statusSelectData}
                renderOption={({ option, checked }) => {
                  const meta = statusSelectMetaMap.get(option.value);
                  return (
                    <Group justify="space-between" gap="xs" wrap="nowrap" w="100%">
                      <Group gap={7} wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                        <Box
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: 999,
                            flexShrink: 0,
                            backgroundColor: meta?.dotColor ?? '#64748B',
                          }}
                        />
                        <Text size="xs" fw={checked ? 700 : 500} lineClamp={1}>
                          {meta?.plainTitle ?? option.label}
                        </Text>
                      </Group>
                      <Group gap={6} wrap="nowrap">
                        <Badge
                          size="xs"
                          radius="xl"
                          variant={checked ? 'filled' : 'light'}
                          color={meta?.badgeColor ?? 'gray'}
                          className="tabular-nums"
                        >
                          {meta?.count ?? 0}
                        </Badge>
                        {checked && <Check size={13} color="#2563EB" />}
                      </Group>
                    </Group>
                  );
                }}
              />

              {showWarehousePills && (
                <SafeSelect
                  size="sm"
                  aria-label="Фильтр по точке или складу"
                  data-testid="stock-warehouse-select"
                  allowDeselect={false}
                  className="tabular-nums"
                  comboboxProps={{ withinPortal: true, zIndex: 400 }}
                  leftSection={
                    <MapPin size={15} color={warehouseFilter !== 'all' ? '#2563EB' : '#64748B'} />
                  }
                  styles={{
                    input: getDesktopFilterInputStyle(warehouseFilter !== 'all', 'blue'),
                  }}
                  value={warehouseFilter}
                  onChange={(val) => setWarehouseFilter(val || 'all')}
                  data={warehouseSelectData}
                  renderOption={({ option, checked }) => {
                    const meta = warehouseSelectMetaMap.get(option.value);
                    return (
                      <Group justify="space-between" gap="xs" wrap="nowrap" w="100%">
                        <Text size="xs" fw={checked ? 700 : 500} lineClamp={1} style={{ flex: 1 }}>
                          {meta?.plainTitle ?? option.label}
                        </Text>
                        <Group gap={6} wrap="nowrap">
                          {option.value !== 'all' && (
                            <Badge
                              size="xs"
                              radius="xl"
                              variant={checked ? 'filled' : 'light'}
                              color="blue"
                              className="tabular-nums"
                            >
                              {meta?.count ?? 0}
                            </Badge>
                          )}
                          {checked && <Check size={13} color="#2563EB" />}
                        </Group>
                      </Group>
                    );
                  }}
                />
              )}

              {stockCfg.toggles.showTurnoverFilter && (
              <SafeSelect
                size="sm"
                aria-label="Контроль оборачиваемости"
                data-testid="stock-age-select"
                allowDeselect={false}
                className="tabular-nums"
                comboboxProps={{ withinPortal: true, zIndex: 400 }}
                leftSection={
                  <Clock
                    size={15}
                    color={
                      ageFilter === 'dead_60'
                        ? '#DC2626'
                        : ageFilter === 'aging_30'
                          ? '#EA580C'
                          : '#64748B'
                    }
                  />
                }
                styles={{
                  input: getDesktopFilterInputStyle(
                    ageFilter !== 'all',
                    ageFilter === 'dead_60'
                      ? 'red'
                      : ageFilter === 'aging_30'
                        ? 'orange'
                        : 'blue',
                  ),
                }}
                value={ageFilter}
                onChange={(val) => setAgeFilter((val || 'all') as typeof ageFilter)}
                data={ageSelectData}
                renderOption={({ option, checked }) => {
                  const meta = ageSelectMetaMap.get(option.value);
                  return (
                    <Group justify="space-between" gap="xs" wrap="nowrap" w="100%">
                      <Text size="xs" fw={checked ? 700 : 500} lineClamp={1} style={{ flex: 1 }}>
                        {meta?.plainTitle ?? option.label}
                      </Text>
                      <Group gap={6} wrap="nowrap">
                        {meta?.count !== undefined && (
                          <Badge
                            size="xs"
                            radius="xl"
                            variant={checked ? 'filled' : 'light'}
                            color={meta.badgeColor}
                            className="tabular-nums"
                          >
                            {meta.count}
                          </Badge>
                        )}
                        {checked && <Check size={13} color="#2563EB" />}
                      </Group>
                    </Group>
                  );
                }}
              />
              )}
            </Box>
            )}
          </Stack>
        )}
      </Paper>

      {/* Карточки из каталога без остатка (0 шт.) — находятся поиском или по чипу «В каталоге 0 шт.» */}
      {matchingZeroStockProducts.length > 0 && (
        <Paper
          p="sm"
          radius="md"
          withBorder
          style={{ borderColor: '#BFDBFE', backgroundColor: '#F8FAFC' }}
        >
          <Stack gap="xs">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs" align="center">
                <Badge color="blue" variant="light" className="tabular-nums">
                  В каталоге (0 шт.): {matchingZeroStockProducts.length}
                </Badge>
                <Text size="xs" c="dimmed">
                  Карточка уже создана в номенклатуре, но на складе пока 0 шт. — оприходуйте остаток в 1 клик:
                </Text>
              </Group>
              {showZeroCatalog && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => setShowZeroCatalog(false)}
                >
                  Скрыть список
                </Button>
              )}
            </Group>

            <Stack gap={6}>
              {matchingZeroStockProducts.map((prod) => (
                <Paper
                  key={prod.id}
                  px="sm"
                  py={8}
                  radius="md"
                  withBorder
                  style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
                >
                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Box style={{ minWidth: 0, flex: '1 1 220px' }}>
                      <Group gap={6} align="center" wrap="wrap">
                        <Text size="xs" fw={700} lineClamp={1}>
                          {prod.name}
                        </Text>
                        <Badge size="xs" variant="outline" color="gray">
                          0 шт.
                        </Badge>
                        {prod.categoryId && categoryNameById.get(String(prod.categoryId)) && (
                          <Badge size="xs" variant="light" color="gray">
                            {categoryNameById.get(String(prod.categoryId))}
                          </Badge>
                        )}
                      </Group>
                      <Text size="11px" c="dimmed" className="tabular-nums">
                        {prod.price > 0
                          ? `Цена в каталоге: ${formatMoney(prod.price)}`
                          : 'Розничная цена ещё не задана'}
                        {prod.barcode ? ` · EAN: ${prod.barcode}` : ''}
                      </Text>
                    </Box>

                    {allowReceive && (
                      <Button
                        size="xs"
                        color="teal"
                        leftSection={<PackagePlus size={14} />}
                        onClick={() => {
                          setReceivingPreset({ product: prod });
                          setReceivingOpened(true);
                        }}
                      >
                        + Оприходовать
                      </Button>
                    )}
                  </Group>
                </Paper>
              ))}
            </Stack>
          </Stack>
        </Paper>
      )}

      {/* Если по поисковому запросу нет ни остатков, ни карточки в каталоге — быстрое добавление в 1 клик */}
      {allowReceive &&
        debouncedSearch.trim().length >= 2 &&
        filteredRows.length === 0 &&
        matchingZeroStockProducts.length === 0 && (
          <Paper
            p="md"
            radius="md"
            withBorder
            style={{ borderColor: '#99F6E4', backgroundColor: '#F0FDFA' }}
          >
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Box style={{ minWidth: 0 }}>
                <Text size="sm" fw={700}>
                  Позиция «{debouncedSearch.trim()}» пока не числится на складе
                </Text>
                <Text size="xs" c="dimmed">
                  Нажмите кнопку справа — название и режим учёта подставятся автоматически, останется указать цену.
                </Text>
              </Box>
              <Button
                color="teal"
                size="sm"
                leftSection={<PackagePlus size={16} />}
                onClick={() => {
                  setReceivingPreset({ modelQuery: debouncedSearch.trim() });
                  setReceivingOpened(true);
                }}
              >
                + Принять «{debouncedSearch.trim()}»
              </Button>
            </Group>
          </Paper>
        )}

      {/* Панель массовых действий над таблицей (десктоп) */}
      {!isMobile && selectedRows.length > 0 && (
        <Paper
          px="md"
          py="xs"
          radius="md"
          style={{
            position: 'sticky',
            top: 8,
            zIndex: 40,
            border: '1.5px solid #0D9488',
            backgroundColor: '#F0FDFA',
            boxShadow: '0 6px 18px rgba(15, 23, 42, 0.08)',
          }}
        >
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Group gap="xs" align="center" wrap="wrap">
              <Badge variant="filled" color="teal" size="lg" className="tabular-nums">
                Выбрано: {selectedRows.length}
              </Badge>
              <Button
                size="xs"
                color="teal"
                leftSection={<Printer size={15} />}
                onClick={() => setBatchPriceModalOpened(true)}
                className="tabular-nums"
              >
                Печать ценников ({selectedRows.length})
              </Button>
              <Button
                size="xs"
                color="violet"
                variant="light"
                leftSection={<FileCode2 size={15} />}
                onClick={() => handleExportAvitoXml(selectedRows, 'selected')}
                className="tabular-nums"
              >
                Выгрузить XML (Авито)
              </Button>
              {showCost && (
                <Button
                  size="xs"
                  color="blue"
                  variant="light"
                  leftSection={<TrendingUp size={15} />}
                  onClick={() => setBatchRepriceOpened(true)}
                  className="tabular-nums"
                >
                  Переоценить ({selectedRows.length})
                </Button>
              )}
              {allowWriteOff && selectedTransferableRows.length > 0 && (
                <Button
                  size="xs"
                  color="red"
                  variant="light"
                  leftSection={<PackageMinus size={15} />}
                  onClick={() => setWriteOffRows(selectedTransferableRows)}
                  className="tabular-nums"
                >
                  Списать ({selectedTransferableRows.length})
                </Button>
              )}
              <Button
                size="xs"
                color="blue"
                variant="light"
                loading={printingBatch}
                leftSection={<Tag size={14} />}
                onClick={() => void handlePrintRows(selectedRows, 'label')}
                className="tabular-nums"
              >
                Печать этикеток ({selectedRows.length})
              </Button>
              {allowTransfer && selectedTransferableRows.length > 0 && (
                <Button
                  size="xs"
                  color="indigo"
                  variant="light"
                  leftSection={<ArrowLeftRight size={14} />}
                  onClick={() =>
                    setTransferModalState({ opened: true, seedRows: selectedTransferableRows })
                  }
                  className="tabular-nums"
                >
                  Переместить ({selectedTransferableRows.length})
                </Button>
              )}
            </Group>

            <Button
              size="xs"
              color="gray"
              variant="subtle"
              leftSection={<X size={14} />}
              onClick={() => setRowSelection({})}
            >
              Снять выделение
            </Button>
          </Group>
        </Paper>
      )}

      {/* Десктопная таблица mantine-react-table / мобильные карточки склада с чекбоксами */}
      {isMobile ? (
        <StockMobileCardList
          rows={filteredRows}
          isLoading={stockQuery.isLoading}
          showCost={showCost}
          allowPos={allowPos}
          allowTransfer={allowTransfer}
          allowWriteOff={allowWriteOff}
          rowSelection={rowSelection}
          publishedTelegramMap={marketingConfig.publishedTelegramMap}
          reservationsMap={reservationsMap}
          usedPhotosMetaMap={usedPhotosMetaMap}
          onToggleRow={handleToggleSingleRow}
          onTogglePageRows={handleToggleManyRows}
          onSelectAllFiltered={handleSelectAllFiltered}
          onOpenHistory={(targetRow) => setHistoryRow(targetRow)}
          onPrintPriceTag={(targetRow) => setPriceTagRows([targetRow])}
          onPublishTelegram={(targetRow) => setTelegramPublishRow(targetRow)}
          onSendToPos={(targetRow) => onSendToPos(targetRow)}
          onTransferRow={(targetRow) =>
            setTransferModalState({ opened: true, seedRows: [targetRow] })
          }
          onEditItem={(targetRow) => setEditItemRow(targetRow)}
          onWriteOff={(targetRow) => setWriteOffRows([targetRow])}
          onReserveItem={(targetRow) => setReserveItemRow(targetRow)}
          onReleaseReserve={(targetRow) => void handleReleaseReserve(targetRow)}
          onSendToRepair={(targetRow) => onSendToRepair?.(targetRow)}
        />
      ) : (
        <Stack gap="xs">
          {savedViewsEnabled && (
            <SavedViewsBar
              scope="stock"
              actorName={staff.fullName || staff.email}
              actorRole={perms.roleLabel}
              currentFilters={{
                search,
                categoryFilter,
                conditionFilter,
                statusFilter,
                ageFilter,
                warehouseFilter,
              }}
              onApplyView={(f) => {
                if (f.search !== undefined) setSearch(f.search);
                if (f.categoryFilter !== undefined) setCategoryFilter(f.categoryFilter);
                if (f.conditionFilter !== undefined) setConditionFilter(f.conditionFilter);
                if (f.statusFilter !== undefined) setStatusFilter(f.statusFilter);
                if (f.ageFilter !== undefined) setAgeFilter(f.ageFilter as DeadStockAgeFilter);
                if (f.warehouseFilter !== undefined) setWarehouseFilter(f.warehouseFilter);
              }}
            />
          )}
          <MantineReactTable table={table} />
        </Stack>
      )}

      {/* Закреплённая снизу панель массовых действий (мобильная версия) */}
      {isMobile && selectedRows.length > 0 && (
        <Paper
          p="xs"
          radius="md"
          style={{
            position: 'fixed',
            left: 12,
            right: 12,
            bottom: 12,
            zIndex: 150,
            border: '1.5px solid #0D9488',
            backgroundColor: '#FFFFFF',
            boxShadow: '0 10px 28px rgba(15, 23, 42, 0.18)',
          }}
        >
          <Stack gap={6}>
            <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
              <Badge variant="filled" color="teal" size="md" className="tabular-nums">
                Выбрано: {selectedRows.length}
              </Badge>
              <Button
                size="compact-xs"
                variant="subtle"
                color="gray"
                onClick={() => setRowSelection({})}
              >
                Снять выделение
              </Button>
            </Group>
            <Group gap={6} wrap="wrap">
              <Button
                size="xs"
                color="teal"
                style={{ flex: '1 1 130px' }}
                className="crm-touch-btn tabular-nums"
                leftSection={<Printer size={14} />}
                onClick={() => setBatchPriceModalOpened(true)}
              >
                Печать ценников
              </Button>
              <Button
                size="xs"
                color="violet"
                variant="light"
                style={{ flex: '1 1 130px' }}
                className="crm-touch-btn tabular-nums"
                leftSection={<FileCode2 size={14} />}
                onClick={() => handleExportAvitoXml(selectedRows, 'selected')}
              >
                Выгрузить XML (Авито)
              </Button>
              {showCost && (
                <Button
                  size="xs"
                  color="blue"
                  variant="light"
                  style={{ flex: '1 1 130px' }}
                  className="crm-touch-btn tabular-nums"
                  leftSection={<TrendingUp size={14} />}
                  onClick={() => setBatchRepriceOpened(true)}
                >
                  Переоценить ({selectedRows.length})
                </Button>
              )}
              {allowWriteOff && selectedTransferableRows.length > 0 && (
                <Button
                  size="xs"
                  color="red"
                  variant="light"
                  style={{ flex: '1 1 130px' }}
                  className="crm-touch-btn tabular-nums"
                  leftSection={<PackageMinus size={14} />}
                  onClick={() => setWriteOffRows(selectedTransferableRows)}
                >
                  Списать ({selectedTransferableRows.length})
                </Button>
              )}
            </Group>
          </Stack>
        </Paper>
      )}

      {/* Модалка массовой приёмки по IMEI + фото Б/У */}
      {allowReceive && receivingOpened && (
      <CrmErrorBoundary compact sectionTitle="Приёмка товара на склад">
        <Suspense fallback={null}>
      <LazyBulkReceivingModal
        opened={receivingOpened}
        onClose={() => {
          setReceivingOpened(false);
          setReceivingPreset(null);
        }}
        staff={staff}
        currentStore={currentStore}
        defaultWarehouseId={defaultWarehouseId}
        warehouses={warehouses}
        categories={categories}
        suppliers={suppliers}
        existingProducts={products}
        existingRows={rows}
        activeImeis={activeImeis}
        initialPreset={receivingPreset}
        onReceived={(info) => {
          if (statusFilter !== 'all' && statusFilter !== 'in_stock') {
            setStatusFilter('in_stock');
          }
          if (warehouseFilter !== 'all' && warehouseFilter !== info.warehouseId) {
            setWarehouseFilter(info.warehouseId);
          }
          if (conditionFilter !== 'all' && !info.conditions.includes(conditionFilter)) {
            setConditionFilter('all');
          }
          if (
            categoryFilter !== 'all' &&
            (info.categoryIds.length === 0 || !info.categoryIds.includes(categoryFilter))
          ) {
            setCategoryFilter('all');
          }
          if (ageFilter !== 'all') {
            setAgeFilter('all');
          }
        }}
      />
        </Suspense>
      </CrmErrorBoundary>
      )}

      {/* Скоростная модалка перемещения между точками по скану IMEI (Shift+T) */}
      {allowQuickTransfer && (
        <QuickTransferModal
          opened={quickTransferState.opened}
          onClose={() => setQuickTransferState({ opened: false, seedRows: [] })}
          staff={staff}
          currentStore={currentStore}
          initialRows={quickTransferState.seedRows}
          allInStockRows={allInStockRows}
          warehouses={warehouses}
          defaultFromWarehouseId={defaultWarehouseId}
          onTransferred={() => setRowSelection({})}
        />
      )}

      {/* Модалка перемещения между точками */}
      {allowTransfer && (
        <TransferStockModal
          opened={transferModalState.opened}
          onClose={() => setTransferModalState({ opened: false, seedRows: [] })}
          staff={staff}
          initialRows={transferModalState.seedRows}
          allInStockRows={allInStockRows}
          warehouses={warehouses}
          defaultFromWarehouseId={defaultWarehouseId}
          onTransferred={() => setRowSelection({})}
        />
      )}

      {/* Правая шторка истории и таймлайна IMEI */}
      <ImeiHistoryDrawer
        row={historyRow}
        staff={staff}
        currentStore={currentStore}
        isPublishedToTelegram={
          historyRow
            ? isStockRowPublishedToTelegram(historyRow, marketingConfig.publishedTelegramMap)
            : false
        }
        onClose={() => setHistoryRow(null)}
        onSendToPos={(targetRow) => {
          onSendToPos(targetRow);
        }}
        onOpenTransfer={(targetRow) => {
          setTransferModalState({ opened: true, seedRows: [targetRow] });
        }}
        onQuickTransfer={(targetRow) => {
          setQuickTransferState({ opened: true, seedRows: [targetRow] });
        }}
        reservation={historyRow ? findReservationForStockRow(historyRow, reservationsMap) : null}
        onPublishTelegram={(targetRow, injectedFile) => {
          setTelegramInjectedFile(injectedFile ?? null);
          setTelegramPublishRow(targetRow);
        }}
        onEditItem={(targetRow) => setEditItemRow(targetRow)}
        onWriteOff={(targetRow) => setWriteOffRows([targetRow])}
        onReserveItem={(targetRow) => setReserveItemRow(targetRow)}
        onReleaseReserve={(targetRow) => void handleReleaseReserve(targetRow)}
        onSendToRepair={onSendToRepair}
      />

      {Boolean(telegramPublishRow) && (
        <CrmErrorBoundary compact sectionTitle="Публикация в Telegram">
          <Suspense fallback={null}>
            <LazyPublishTelegramModal
              row={telegramPublishRow}
              opened={Boolean(telegramPublishRow)}
              initialInjectedPhotoFile={telegramInjectedFile}
              onClose={() => {
                setTelegramPublishRow(null);
                setTelegramInjectedFile(null);
              }}
              onPublished={() => setMarketingConfig(loadMarketingConfig())}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}

      {tradeInCalcOpened && (
        <CrmErrorBoundary compact sectionTitle="Калькулятор выкупа Trade-In">
          <Suspense fallback={null}>
            <LazyTradeInCalculatorModal
              opened={tradeInCalcOpened}
              onClose={() => setTradeInCalcOpened(false)}
              staff={staff}
              currentStore={currentStore}
              storeName={currentStore?.name || 'ТЦ Союз'}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}

      {priceTagRows.length > 0 && (
        <CrmErrorBoundary compact sectionTitle="Печать ценников">
          <Suspense fallback={null}>
            <LazyPriceTagPrintModal
              opened={priceTagRows.length > 0}
              rows={priceTagRows}
              currentStore={currentStore}
              onClose={() => setPriceTagRows([])}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}

      {batchPriceModalOpened && (
        <CrmErrorBoundary compact sectionTitle="Пакетная печать ценников">
          <Suspense fallback={null}>
            <LazyBatchPriceTagModal
              opened={batchPriceModalOpened}
              initialRows={selectedRows}
              allAvailableRows={allInStockRows}
              currentStore={currentStore}
              onClose={() => setBatchPriceModalOpened(false)}
              onClearSelection={() => setRowSelection({})}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}
      <EditStockItemModal
        row={editItemRow}
        opened={Boolean(editItemRow)}
        onClose={() => setEditItemRow(null)}
        staff={staff}
        categories={categories}
        allRows={rows}
      />

      {allowWriteOff && (
        <WriteOffModal
          rows={writeOffRows}
          opened={writeOffRows.length > 0}
          onClose={() => setWriteOffRows([])}
          staff={staff}
          currentStore={currentStore}
          onWrittenOff={() => {
            setRowSelection({});
            setHistoryRow(null);
          }}
        />
      )}

      {showCost && perms.canManageStock && priceImportOpened && (
        <CrmErrorBoundary compact sectionTitle="Импорт прайс-листа">
          <Suspense fallback={null}>
            <LazyImportPriceListModal
              opened={priceImportOpened}
              onClose={() => setPriceImportOpened(false)}
              staff={staff}
              stockRows={stockQuery.data?.rows ?? []}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}

      {showCost && perms.canManageStock && batchRepriceOpened && (
        <CrmErrorBoundary compact sectionTitle="Массовая переоценка">
          <Suspense fallback={null}>
            <LazyBatchRepriceModal
              rows={selectedRows}
              opened={batchRepriceOpened}
              onClose={() => setBatchRepriceOpened(false)}
              staff={staff}
              onApplied={() => setRowSelection({})}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}

      <ReserveItemModal
        row={reserveItemRow}
        opened={Boolean(reserveItemRow)}
        onClose={() => setReserveItemRow(null)}
        staff={staff}
      />
        </>
      )}
    </Stack>
  );
}
