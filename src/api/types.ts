import { checkPermissionForStaff, checkSectionAccessForStaff, evaluatePermissions, type RawBackendUserRoleShape } from '../auth/permissions';
export type StaffRole = 'owner' | 'manager' | 'seller' | 'master' | 'storekeeper';

export const ROLE_LABELS: Record<StaffRole, string> = {
  owner: 'Владелец',
  manager: 'Управляющий',
  seller: 'Продавец',
  master: 'Мастер',
  storekeeper: 'Кладовщик',
};

export type AppSectionKey = 'summary' | 'pos' | 'preorders' | 'stock' | 'repairs' | 'shifts' | 'clients' | 'price-monitor' | 'telegram-bot' | 'tradein-bot' | 'analytics' | 'printing' | 'settings';

export interface StaffProfile {
  id: string;
  email: string;
  fullName: string;
  role: StaffRole;
  pointId: string | null;
  phone: string;
  isActive: boolean;
  mustChangePassword: boolean;
  deniedAccess: string[];
  roles?: string[];
  is_owner?: boolean;
  is_admin?: boolean;
  is_superuser?: boolean;
  permissions?: string[];
}

export interface StorePoint {
  id: string;
  name: string;
  address: string;
  phone: string;
  cashWh: string | null;
  serviceWh: string | null;
  singleShop: boolean;
  sort: number;
  isActive: boolean;
}

export type WarehouseZone = 'retail' | 'service' | 'reserve';

export interface WarehouseRecord {
  id: string;
  name: string;
  kind: string;
  address: string;
  pointId: string | null;
  pointName: string;
  isActive: boolean;
  zone?: WarehouseZone;
}

export interface CategoryRecord {
  id: string;
  name: string;
  parentId: string | null;
  isDevice: boolean;
  isUsed: boolean;
}

export interface SupplierRecord {
  id: string;
  name: string;
  phone: string;
  contact: string;
}

export interface ShopSettings {
  shopName: string;
  city: string;
  address: string;
  phone: string;
  inn: string;
  requireShift: boolean;
  receiptFooter: string;
  deviceWarrantyMonths: number;
}

export interface CashOperationRecord {
  id: string;
  shiftId: string | null;
  pointId: string | null;
  type: 'sale' | 'refund' | 'cashin' | 'cashout' | 'prepay' | 'repair' | string;
  method: string;
  amount: number;
  ref: string;
  note: string;
  staffId: string | null;
  staffName: string;
  createdAt: string;
}

export interface ShiftKpiMetrics {
  receiptsCount: number;
  revenueTotal: number;
  averageCheck: number;
  cashSales: number;
  cardSales: number;
  sbpSales: number;
  cashInTotal: number;
  cashOutTotal: number;
  refundsTotal: number;
  cashRefundsTotal: number;
  tradeInTotal: number;
  expectedCashInDrawer: number;
}

export interface ShiftRecord {
  id: string;
  num: string;
  pointId: string;
  pointName?: string;
  status: 'open' | 'closed';
  openedAt: string;
  openedBy: string | null;
  openedByName?: string;
  openCash: number;
  closedAt?: string | null;
  closedBy?: string | null;
  closedByName?: string;
  countedCash?: number | null;
  expectedCash?: number | null;
  diff?: number | null;
  closeNote?: string;
  metrics?: ShiftKpiMetrics;
  manualOps?: CashOperationRecord[];
  operations?: CashOperationRecord[];
}

export type ReceiptPeriodFilter = 'today' | 'shift' | '7d' | 'all';
export type ReceiptPaymentFilter = 'all' | 'cash' | 'card' | 'sbp' | 'split';
export type ReceiptStatusFilter = 'all' | 'paid' | 'refunded';

export interface ReceiptLineItem {
  id: number;
  saleId: string;
  productId: string | null;
  unitId: string | null;
  name: string;
  kind: 'goods' | 'service' | null;
  serial: string;
  qty: number;
  returnedQty: number;
  remainingQty: number;
  price: number;
  lineDiscount: number;
  netTotal: number;
  warrantyMonths: number;
  condition: string;
  batteryHealth: number | null;
}

export interface ReceiptReturnSummary {
  id: string;
  num: string;
  amount: number;
  method: string;
  reason: string;
  note: string;
  isDefect: boolean;
  createdAt: string;
}

export interface ReceiptRecord {
  id: string;
  num: string;
  createdAt: string;
  pointId: string | null;
  pointName: string;
  warehouseId: string;
  shiftId: string | null;
  status: 'done' | 'partial' | 'returned';
  subtotal: number;
  discount: number;
  total: number;
  returnedAmountTotal: number;
  tradeInDevice: string;
  tradeInImei: string;
  tradeInAmount: number;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  cashierId: string | null;
  cashierName: string;
  paymentSummaryMode: 'cash' | 'card' | 'sbp' | 'split';
  payments: Array<{ method: string; amount: number }>;
  items: ReceiptLineItem[];
  itemsSummary: string;
  allImeisText: string;
  returns: ReceiptReturnSummary[];
}

export interface ProductUnit {
  id: string;
  productId: string;
  imei: string;
  imei2: string;
  serialNo: string;
  warehouseId: string;
  status: StockStatusKey;
  condition: string;
  batteryHealth: number | null;
  kit: string;
  diagnostics: string;
  note: string;
  cost: number | null;
  price: number | null;
  photoPaths: string[];
  originRef: string;
  lastRef: string;
  createdAt: string;
}

export type CatalogFilterGroup = 'new' | 'used' | 'accessories' | 'services';

export interface CatalogItem {
  key: string;
  kind: 'product' | 'service';
  filterGroup: CatalogFilterGroup;
  productId: string | null;
  serviceId: string | null;
  name: string;
  brand: string;
  model: string;
  memory: string;
  color: string;
  sku: string;
  barcode: string;
  categoryId?: string;
  parentCategoryId?: string;
  categoryName: string;
  conditionLabel: 'Новый' | 'Б/У' | 'Услуга';
  rawCondition: string;
  batteryHealth: number | null;
  trackSerial: boolean;
  availableQty: number;
  price: number;
  cost?: number | null;
  units: ProductUnit[];
  imeis: string[];
  imeisText: string;
}

export type StockStatusKey = 'in_stock' | 'reserved' | 'in_repair' | 'sold' | 'in_transit';

export const STOCK_STATUS_LABELS: Record<StockStatusKey, { label: string; color: string }> = {
  in_stock: { label: 'В наличии', color: 'teal' },
  reserved: { label: 'В резерве', color: 'blue' },
  in_repair: { label: 'В ремонте', color: 'orange' },
  in_transit: { label: 'В пути', color: 'yellow' },
  sold: { label: 'Продано', color: 'gray' },
};

export interface StockRow {
  inheritsCatalogPrice?: boolean;
  rowId: string;
  isSerialized: boolean;
  unitId: string | null;
  productId: string;
  model: string;
  sku: string;
  barcode: string;
  imei: string;
  imei2?: string;
  serialNo: string;
  codeDisplay: string;
  conditionKind: 'new' | 'used';
  conditionLabel: 'Новый' | 'Б/У';
  rawCondition: string;
  batteryHealth: number | null;
  status: StockStatusKey;
  warehouseId: string;
  warehouseName: string;
  pointId: string | null;
  pointName: string;
  categoryId: string;
  categoryName: string;
  cost: number | null;
  price: number;
  oldPrice?: number | null;
  qty: number;
  note: string;
  kit: string;
  diagnostics: string;
  photoPaths: string[];
  originRef: string;
  lastRef: string;
  createdAt: string;
  brand?: string;
  memory?: string;
  color?: string;
  onSite?: boolean;
  warehouseZone?: WarehouseZone;
  wcProductId?: number | null;
}

export interface StockListResponse {
  rows: StockRow[];
  warehouses: WarehouseRecord[];
  categories: CategoryRecord[];
  suppliers: SupplierRecord[];
  products: Array<{
    id: string;
    name: string;
    categoryId: string;
    brand?: string;
    model?: string;
    memory?: string;
    color?: string;
    trackSerial: boolean;
    barcode: string;
    condition: string;
    price: number;
    cost: number | null;
    onSite?: boolean;
  }>;
  activeImeis: string[];
}

export interface ImeiTimelineEvent {
  id: string;
  kind: 'receive' | 'transfer' | 'repair' | 'sale' | 'status' | 'return' | 'reserve';
  title: string;
  subtitle: string;
  timestamp: string;
  ref: string;
  badge?: string;
}

export interface ImeiHistoryDetails {
  incomplete?: boolean;
  events: ImeiTimelineEvent[];
  photoUrls: string[];
  saleInfo: {
    saleId: string;
    saleNum: string;
    soldAt: string;
    price: number;
    warrantyMonths: number;
    warrantyUntil: string | null;
  } | null;
}

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  discount: number;
}

export interface SalePaymentPayload {
  method: 'cash' | 'card' | 'sbp' | 'transfer';
  amount: number;
}

export interface CreateSaleInput {
  requestId: string;
  point: StorePoint;
  shiftId: string | null;
  requireShift: boolean;
  customerPhone: string;
  customerName: string;
  items: Array<{
    kind: 'product' | 'service';
    isCustom?: boolean;
    customKind?: 'service' | 'goods';
    productId: string | null;
    unitId: string | null;
    name: string;
    imei: string;
    qty: number;
    basePrice?: number;
    price: number;
    discount: number;
    discountMode?: 'rub' | 'percent';
    discountInput?: number;
    comment?: string;
    condition?: string;
    batteryHealth?: number | null;
    warrantyMonths?: number;
  }>;
  payments: SalePaymentPayload[];
  tradeIn: {
    enabled: boolean;
    device: string;
    imei: string;
    amount: number;
    alreadyReceivedToStock?: boolean;
  };
  total: number;
  subtotal: number;
  lineDiscountTotal: number;
  cashReceived: number | null;
  changeAmount: number;
  preorderCheckout?: PendingPreorderCheckoutContext | null;
}

export interface CreatedSaleReceipt {
  preorderWarning?: string;
  saleId: string;
  saleNum: string;
  createdAt: string;
  storeName: string;
  storeAddress: string;
  cashierName: string;
  customerName: string;
  customerPhone: string;
  items: CreateSaleInput['items'];
  payments: SalePaymentPayload[];
  tradeIn: CreateSaleInput['tradeIn'] | null;
  subtotal: number;
  lineDiscountTotal: number;
  total: number;
  cashReceived: number | null;
  changeAmount: number;
  prepaidDeposit?: {
    preorderId: string;
    preorderNum: string;
    amount: number;
  } | null;
}

export interface UploadedDevicePhoto {
  id: string;
  storagePath: string;
  previewUrl: string;
  name: string;
  sizeBytes: number;
}

export type ReceivingTrackingType = 'imei' | 'serial' | 'quantity';

export interface CreateCatalogCategoryInput {
  name: string;
  isDevice?: boolean;
  isUsed?: boolean;
}

export interface CreateProductInput {
  name: string;
  categoryId: string | null;
  trackingType: ReceivingTrackingType;
  brand?: string;
  barcode?: string;
  price?: number;
  onSite?: boolean;
}

export interface ReceiveStockLineInput {
  modelName: string;
  productId?: string | null;
  categoryId?: string | null;
  brand?: string;
  trackingType: ReceivingTrackingType;
  serialOrImei: string;
  quantity: number;
  imei?: string;
  imei2?: string;
  condition: 'new' | 'used';
  batteryHealth?: number | null;
  storage?: string;
  color?: string;
  simType?: string;
  note?: string;
  diagnostics?: string;
  boxEan?: string;
  boxMpn?: string;
  purchasePrice: number;
  retailPrice: number;
  photoPaths?: string[];
  expectedUnitId?: string | null;
  expectedUnitStatus?: string | null;
  expectedSaleItemId?: string | number | null;
}

export interface ReceiveStockInput {
  requestId: string;
  warehouseId: string;
  sourceKind: 'purchase' | 'buyout';
  supplierId?: string | null;
  comment?: string;
  uploadedPhotoPaths?: string[];
  lines: ReceiveStockLineInput[];
}

export interface TransferStockItemInput {
  rowId: string;
  productId: string;
  unitId: string | null;
  model: string;
  imei: string;
  qty: number;
}

export interface TransferStockInput {
  requestId: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  comment?: string;
  items: TransferStockItemInput[];
}

export interface PendingPosCartItem {
  productId: string;
  unitId: string | null;
  name: string;
  imei: string;
  serialNo: string;
  trackSerial: boolean;
  price: number;
  cost?: number | null;
  maxQty: number;
  categoryId?: string;
}

export function canAccessSection(staff: StaffProfile, section: AppSectionKey): boolean {
  return checkSectionAccessForStaff(staff, section);
}

/** Себестоимость строго закрыта для продавца (seller) и мастера (master) */
export function canViewCost(staff: StaffProfile): boolean {
  return checkPermissionForStaff(staff, 'canViewCostPrice');
}

export function canReceiveStock(staff: StaffProfile): boolean {
  return checkPermissionForStaff(staff, 'canManageStock');
}

export function canEditStock(staff: StaffProfile): boolean {
  return checkPermissionForStaff(staff, 'canEditStock');
}

export function canTransferStock(staff: StaffProfile): boolean {
  return checkPermissionForStaff(staff, 'canTransferStock');
}

export function canPerformCashOut(staff: StaffProfile): boolean {
  return checkPermissionForStaff(staff, 'canPerformCashOut');
}

export function canRefundReceipt(staff: StaffProfile, hasTradeIn = false): boolean {
  return evaluatePermissions(staff).canRefundSpecificReceipt(hasTradeIn);
}

export type RepairStatusKey =
  | 'new'
  | 'diag'
  | 'approve'
  | 'work'
  | 'parts'
  | 'ready'
  | 'done'
  | 'cancel';

export const REPAIR_STATUS_META: Record<
  RepairStatusKey,
  { label: string; color: string }
> = {
  new: { label: 'Принят', color: 'blue' },
  diag: { label: 'Диагностика', color: 'cyan' },
  approve: { label: 'Согласование', color: 'grape' },
  work: { label: 'В работе', color: 'indigo' },
  parts: { label: 'Ждёт запчасть', color: 'orange' },
  ready: { label: 'Готов', color: 'teal' },
  done: { label: 'Выдан', color: 'green' },
  cancel: { label: 'Отменён', color: 'gray' },
};

export interface RepairServiceLine {
  id: number;
  repairId: string;
  serviceId: string | null;
  name: string;
  price: number;
  qty: number;
}

export interface RepairCustomPartLine {
  id: string;
  name: string;
  supplier: string;
  /** Закупочная себестоимость за 1 шт. (₽) — вычитается из стоимости ремонта при расчёте прибыли и ЗП */
  cost: number;
  /** Дополнительная цена запчасти для клиента за 1 шт. (₽). 0 = уже включена в стоимость ремонта/работ */
  clientPrice: number;
  qty: number;
}

export interface RepairPartLine {
  id: number;
  repairId: string;
  productId: string;
  warehouseId: string;
  name: string;
  qty: number;
  price: number;
  cost?: number;
  returned: boolean;
}

export interface RepairPhotoItem {
  id: string;
  path: string;
  url: string;
  kind: 'intake' | 'work' | 'issue' | string;
  createdAt: string;
}

export interface RepairRecord {
  id: string;
  num: string;
  pointId: string | null;
  pointName: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  device: string;
  imei: string;
  problem: string;
  kit: string;
  appearance: string;
  devicePass: string;
  status: RepairStatusKey;
  masterId: string | null;
  masterName: string;
  diagnosis: string;
  estimate: number;
  approved: boolean | null;
  approvedSum: number | null;
  finalPrice: number;
  computedTotal: number;
  paidAmount: number;
  dueDate: string | null;
  readyAt: string | null;
  closedAt: string | null;
  warrantyDays: number;
  cancelReason: string;
  createdAt: string;
  extraContact?: string;
  sellerId?: string | null;
  sellerName?: string;
  customParts?: RepairCustomPartLine[];
  partsPurchaseCost?: number;
  services?: RepairServiceLine[];
  parts?: RepairPartLine[];
  photos?: RepairPhotoItem[];
}

export interface AvailableServicePart {
  productId: string;
  warehouseId: string;
  warehouseName: string;
  name: string;
  sku: string;
  qty: number;
  price: number;
  cost?: number;
}

export function canManageClient(
  staff: RawBackendUserRoleShape | StaffProfile | null | undefined,
): boolean {
  return checkPermissionForStaff(staff, 'canManageClients');
}

export function canEditClientDiscount(
  staff: RawBackendUserRoleShape | StaffProfile | null | undefined,
): boolean {
  return checkPermissionForStaff(staff, 'canEditClientDiscount');
}

export type ClientFilterSegment = 'all' | 'with_purchases' | 'with_repairs' | 'with_tradein';

export interface PendingClientContext {
  id: string;
  name: string;
  phone: string;
  discount: number;
}

export interface ClientRecord {
  id: string;
  name: string;
  phone: string;
  phoneDisplay: string;
  phone2: string;
  phone2Display: string;
  email: string;
  birthday: string | null;
  source: string;
  discount: number;
  tags: string[];
  blacklisted: boolean;
  blackReason: string;
  note: string;
  pointId: string | null;
  createdAt: string;
  updatedAt: string;
  purchasesCount: number;
  repairsCount: number;
  tradeInCount: number;
  returnsCount: number;
  totalPurchasesAmount: number;
  totalRepairsAmount: number;
  ltvAmount: number;
  lastVisitAt: string;
  deviceCodes: string[];
}

export type ClientWarrantyStatus = 'active' | 'expired' | 'none' | 'returned';

export interface ClientPurchaseItemRecord {
  id: number;
  saleId: string;
  saleNum: string;
  soldAt: string;
  productId: string | null;
  unitId: string | null;
  name: string;
  serial: string;
  qty: number;
  returnedQty: number;
  price: number;
  lineDiscount: number;
  netAmount: number;
  condition: string;
  batteryHealth: number | null;
  warrantyMonths: number;
  warrantyUntil: string | null;
  warrantyStatus: ClientWarrantyStatus;
}

export interface ClientPurchaseReceiptRecord {
  id: string;
  num: string;
  createdAt: string;
  status: 'done' | 'partial' | 'returned';
  subtotal: number;
  discount: number;
  tradeInDevice: string;
  tradeInImei: string;
  tradeInAmount: number;
  total: number;
  returnedAmount: number;
  items: ClientPurchaseItemRecord[];
}

export interface ClientRepairHistoryRecord {
  id: string;
  num: string;
  createdAt: string;
  closedAt: string | null;
  device: string;
  imei: string;
  problem: string;
  diagnosis: string;
  status: RepairStatusKey;
  estimate: number;
  finalPrice: number;
  displayAmount: number;
  warrantyDays: number;
  warrantyUntil: string | null;
  warrantyActive: boolean;
}

export interface ClientTradeInRecord {
  id: string;
  sourceKind: 'pos_tradein' | 'buyout' | 'commission';
  refNum: string;
  createdAt: string;
  device: string;
  imei: string;
  amount: number;
  salePrice: number | null;
  statusLabel: string;
  statusColor: string;
  note: string;
}

export interface ClientHistoryData {
  bonusBalance: number;
  activeWarrantiesCount: number;
  purchases: ClientPurchaseReceiptRecord[];
  repairs: ClientRepairHistoryRecord[];
  tradeIns: ClientTradeInRecord[];
}

export interface UpsertClientInput {
  name: string;
  phone: string;
  phone2?: string;
  email?: string;
  birthday?: string | null;
  discount?: number;
  source?: string;
  tags?: string[];
  note?: string;
  blacklisted?: boolean;
  blackReason?: string;
}

export interface SettingsPointRecord extends StorePoint {
  patentNo: string;
  evotorStoreId: string;
  cashWhName: string;
  serviceWhName: string;
  staffCount: number;
  createdAt: string;
}

export interface UpsertPointInput {
  name: string;
  address?: string;
  phone?: string;
  patentNo?: string;
  evotorStoreId?: string;
  cashWh?: string | null;
  serviceWh?: string | null;
  isActive: boolean;
}

export interface SettingsStaffRecord {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: StaffRole;
  pointId: string | null;
  pointName: string;
  isActive: boolean;
  banned: boolean;
  invited: boolean;
  mustChangePassword: boolean;
  deniedAccess: string[];
  lastSeenAt: string | null;
  createdAt: string;
}

export interface CreateStaffInput {
  fullName: string;
  email: string;
  role: Exclude<StaffRole, 'owner'>;
  pointId: string | null;
  phone?: string;
  mode: 'create' | 'invite';
  password?: string;
  deniedAccess?: string[];
}

export interface UpdateStaffInput {
  id: string;
  fullName: string;
  phone?: string;
  role: StaffRole;
  pointId: string | null;
  isActive: boolean;
  deniedAccess: string[];
}

export interface InventoryServerLineInput {
  productId: string;
  isSerialized: boolean;
  expected: number;
  counted: number;
  cost: number;
  salePrice: number;
  unitIds: string[];
  foundCodes: string[];
}

export interface SubmitInventoryAuditInput {
  requestId: string;
  existingDocId?: string | null;
  countRevision?: number;
  warehouseId: string;
  note: string;
  postImmediately: boolean;
  lines: InventoryServerLineInput[];
}

export interface SubmitInventoryAuditResult {
  docId: string;
  docNum: string;
  posted: boolean;
  countRevision: number;
}

export type PreorderDbStatusKey = 'waiting' | 'arrived' | 'done' | 'cancelled';
export type PreorderEffectiveStatusKey = 'waiting' | 'arrived' | 'done' | 'cancelled';
export type PreorderDepositMethod = 'cash' | 'card' | 'sbp';

export const PREORDER_STATUS_META: Record<
  PreorderEffectiveStatusKey,
  { label: string; shortLabel: string; color: string }
> = {
  waiting: { label: 'В пути / Ожидает', shortLabel: 'Ожидает', color: 'orange' },
  arrived: { label: 'Готов к выдаче', shortLabel: 'Готов к выдаче', color: 'teal' },
  done: { label: 'Выдан', shortLabel: 'Выдан', color: 'blue' },
  cancelled: { label: 'Отменён', shortLabel: 'Отменён', color: 'gray' },
};

export const PREORDER_PAYMENT_METHOD_LABELS: Record<PreorderDepositMethod, string> = {
  cash: 'Наличные',
  card: 'Карта',
  sbp: 'СБП',
};

export interface PreorderNoteMetadata {
  memory?: string;
  color?: string;
  customModelLabel?: string;
  pointIdOverride?: string;
  manualReady?: boolean;
  depositMethod?: PreorderDepositMethod;
  fulfilledSaleId?: string;
  fulfilledSaleNum?: string;
}

export interface PreorderAvailableUnitOption {
  unitId: string;
  productId?: string;
  imei: string;
  imei2?: string;
  serialNo: string;
  status: 'reserved' | 'in_stock';
  warehouseId: string;
  price: number | null;
}

export interface PreorderRecord {
  id: string;
  num: string;
  pointId: string | null;
  pointName: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerPhoneDisplay: string;
  productId: string;
  productName: string;
  displayModelName: string;
  memory: string;
  color: string;
  specsSummary: string;
  trackSerial: boolean;
  unitId: string | null;
  reservedImei: string;
  reservedSerialNo: string;
  availableUnits: PreorderAvailableUnitOption[];
  availableStockQty: number;
  price: number;
  depositPaid: number;
  depositMethod: PreorderDepositMethod | null;
  remainingAmount: number;
  dbStatus: PreorderDbStatusKey;
  status: PreorderEffectiveStatusKey;
  manualReady: boolean;
  dueDate: string | null;
  comment: string;
  rawNote: string;
  saleId: string | null;
  fulfilledSaleNum: string;
  cancelReason: string;
  createdAt: string;
  arrivedAt: string | null;
  closedAt: string | null;
}

export interface PreorderCatalogModelOption {
  id: string;
  name: string;
  brand: string;
  model: string;
  memory: string;
  color: string;
  condition: string;
  trackSerial: boolean;
  price: number;
  availableQty: number;
}

export interface CreatePreorderInput {
  pointId: string | null;
  productId: string | null;
  modelName: string;
  memory: string;
  color: string;
  price: number;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  deposit: number;
  depositMethod: PreorderDepositMethod;
  dueDate: string | null;
  comment: string;
}

export interface UpdatePreorderInput {
  preorder: PreorderRecord;
  canEditPrice: boolean;
  canEditClient: boolean;
  customerName: string;
  customerPhone: string;
  modelName: string;
  memory: string;
  color: string;
  pointId: string | null;
  price: number;
  additionalDeposit: number;
  depositMethod: PreorderDepositMethod;
  dueDate: string | null;
  status: 'waiting' | 'arrived';
  comment: string;
}

export interface CancelPreorderInput {
  preorderId: string;
  refundAmount: number;
  refundMethod: PreorderDepositMethod;
  reason: string;
}

export interface PendingPreorderCheckoutContext {
  preorderId: string;
  preorderNum: string;
  dbStatus: PreorderDbStatusKey;
  rawNote: string;
  cleanComment: string;
  noteMeta: PreorderNoteMetadata;
  productId: string;
  productName: string;
  unitId: string | null;
  imei: string;
  serialNo: string;
  trackSerial: boolean;
  availableStockQty: number;
  agreedPrice: number;
  depositPaid: number;
  customerId: string;
  customerName: string;
  customerPhone: string;
}

export type StockDocTypeKey = 'in' | 'transfer' | 'writeoff' | 'inventory' | 'supret';

export interface StockDocumentUnitSnapshot {
  code: string;
  trackingType: 'imei' | 'serial';
  condition: 'new' | 'used';
  batteryHealth: number | null;
  storage: string;
  color: string;
  cost: number | null;
  salePrice: number | null;
}

export interface StockDocumentLineRecord {
  id: number;
  docId: string;
  productId: string;
  productName: string;
  sku: string;
  barcode: string;
  qty: number;
  expected: number | null;
  counted: number | null;
  cost: number | null;
  salePrice: number | null;
  codes: string[];
  unitSnapshots?: StockDocumentUnitSnapshot[];
}

export interface StockDocumentRecord {
  id: string;
  num: string;
  type: StockDocTypeKey;
  status: 'draft' | 'posted' | 'cancelled';
  whFromId: string | null;
  whFromName: string;
  whToId: string | null;
  whToName: string;
  supplierId: string | null;
  supplierName: string;
  invoice: string;
  reason: string;
  note: string;
  createdBy: string | null;
  createdByName: string;
  createdAt: string;
  postedAt: string | null;
  linesCount: number;
  totalQty: number;
  totalCost: number | null;
  lines: StockDocumentLineRecord[];
}

export interface PendingPriceMonitorReceiveDraft {
  modelQuery: string;
  productId?: string | null;
  suggestedPurchasePrice?: number | null;
  suggestedRetailPrice?: number | null;
  suggestedSupplierName?: string | null;
}
