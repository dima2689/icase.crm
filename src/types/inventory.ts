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
