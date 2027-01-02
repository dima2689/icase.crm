import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';

export const TABLE_COLUMNS_STORAGE_KEY = 'crm_table_columns_v1';
export const TABLE_COLUMNS_UPDATED_EVENT = 'crm-table-columns-updated';

export type ConfigurableTableId = 'stock' | 'repairs' | 'preorders';

export interface TableColumnSchemaItem {
  readonly id: string;
  readonly label: string;
  readonly locked?: boolean;
}

export interface TableColumnLayoutEntry {
  id: string;
  label: string;
  visible: boolean;
  locked: boolean;
}

export interface StoredTableLayout {
  order: string[];
  hidden: string[];
}

export type TableColumnsStateV1 = Record<ConfigurableTableId, StoredTableLayout>;

export const DEFAULT_TABLE_COLUMN_SCHEMAS: Record<
  ConfigurableTableId,
  readonly TableColumnSchemaItem[]
> = {
  stock: [
    { id: 'model', label: 'Товар / Модель', locked: true },
    { id: 'codeDisplay', label: 'IMEI / Серийный №' },
    { id: 'conditionLabel', label: 'Состояние и АКБ' },
    { id: 'pointName', label: 'Точка / Склад' },
    { id: 'cost', label: 'Закуп' },
    { id: 'margin', label: 'Маржа' },
    { id: 'supplier', label: 'Поставщик' },
    { id: 'price', label: 'Цена продажи' },
    { id: 'qty', label: 'Остаток' },
    { id: 'rowActions', label: 'Действия', locked: true },
  ],
  repairs: [
    { id: 'num', label: '№ заказа', locked: true },
    { id: 'customerName', label: 'Клиент' },
    { id: 'device', label: 'Устройство / IMEI' },
    { id: 'problem', label: 'Неисправность и работы' },
    { id: 'status', label: 'Статус' },
    { id: 'computedTotal', label: 'Сумма / Оплата' },
    { id: 'masterName', label: 'Мастер' },
    { id: 'actions', label: 'Действия', locked: true },
  ],
  preorders: [
    { id: 'numDate', label: '№ / Дата', locked: true },
    { id: 'client', label: 'Клиент' },
    { id: 'product', label: 'Товар' },
    { id: 'price', label: 'Цена' },
    { id: 'deposit', label: 'Предоплата' },
    { id: 'remaining', label: 'К доплате' },
    { id: 'status', label: 'Статус' },
    { id: 'actions', label: 'Действия', locked: true },
  ],
};

const StoredTableLayoutSchema = z.object({
  order: z.array(z.string()).default([]),
  hidden: z.array(z.string()).default([]),
});

const TableColumnsStateSchema: z.ZodType<TableColumnsStateV1, z.ZodTypeDef, unknown> = z.object({
  stock: StoredTableLayoutSchema.default({ order: [], hidden: [] }),
  repairs: StoredTableLayoutSchema.default({ order: [], hidden: [] }),
  preorders: StoredTableLayoutSchema.default({ order: [], hidden: [] }),
});

function createDefaultLayout(tableId: ConfigurableTableId): StoredTableLayout {
  return {
    order: DEFAULT_TABLE_COLUMN_SCHEMAS[tableId].map((c) => c.id),
    hidden: [],
  };
}

function normalizeSingleTableLayout(
  tableId: ConfigurableTableId,
  raw: unknown,
): StoredTableLayout {
  const schema = DEFAULT_TABLE_COLUMN_SCHEMAS[tableId];
  const validIds = new Set(schema.map((c) => c.id));
  const lockedIds = new Set(schema.filter((c) => c.locked).map((c) => c.id));

  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawOrder = Array.isArray(obj.order) ? obj.order.map(String) : [];
  const rawHidden = Array.isArray(obj.hidden) ? obj.hidden.map(String) : [];

  const order: string[] = [];
  const seen = new Set<string>();
  for (const id of rawOrder) {
    if (validIds.has(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const item of schema) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      order.push(item.id);
    }
  }

  // Закреплённая колонка действий всегда остаётся последней
  const trailingLocked = schema[schema.length - 1];
  if (trailingLocked?.locked) {
    const idx = order.indexOf(trailingLocked.id);
    if (idx >= 0 && idx !== order.length - 1) {
      order.splice(idx, 1);
      order.push(trailingLocked.id);
    }
  }

  const hidden = Array.from(
    new Set(rawHidden.filter((id) => validIds.has(id) && !lockedIds.has(id))),
  );

  return { order, hidden };
}

export function normalizeTableColumnsState(raw: unknown): TableColumnsStateV1 {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    stock: normalizeSingleTableLayout('stock', obj.stock),
    repairs: normalizeSingleTableLayout('repairs', obj.repairs),
    preorders: normalizeSingleTableLayout('preorders', obj.preorders),
  };
}

const tableColumnsSlot = createStorageSlot<TableColumnsStateV1>({
  key: TABLE_COLUMNS_STORAGE_KEY,
  version: 1,
  schema: TableColumnsStateSchema,
  fallback: () => ({
    stock: createDefaultLayout('stock'),
    repairs: createDefaultLayout('repairs'),
    preorders: createDefaultLayout('preorders'),
  }),
  migrate: (old) => normalizeTableColumnsState(old),
});

function notifyTableColumnsUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(TABLE_COLUMNS_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function loadTableColumnsState(): TableColumnsStateV1 {
  return normalizeTableColumnsState(tableColumnsSlot.read());
}

export function saveTableColumnsState(next: TableColumnsStateV1): TableColumnsStateV1 {
  const normalized = normalizeTableColumnsState(next);
  tableColumnsSlot.write(normalized);
  notifyTableColumnsUpdated();
  return normalized;
}

export function getResolvedTableColumns(
  tableId: ConfigurableTableId,
  state?: TableColumnsStateV1,
): TableColumnLayoutEntry[] {
  const s = (state ?? loadTableColumnsState())[tableId];
  const schemaMap = new Map(
    DEFAULT_TABLE_COLUMN_SCHEMAS[tableId].map((item) => [item.id, item]),
  );
  const hiddenSet = new Set(s.hidden);

  return s.order
    .map((id) => {
      const meta = schemaMap.get(id);
      if (!meta) return null;
      return {
        id: meta.id,
        label: meta.label,
        locked: Boolean(meta.locked),
        visible: meta.locked ? true : !hiddenSet.has(meta.id),
      };
    })
    .filter((entry): entry is TableColumnLayoutEntry => entry !== null);
}

export function toggleTableColumnVisibility(
  tableId: ConfigurableTableId,
  columnId: string,
  visible: boolean,
): TableColumnsStateV1 {
  const current = loadTableColumnsState();
  const tableLayout = current[tableId];
  const schemaItem = DEFAULT_TABLE_COLUMN_SCHEMAS[tableId].find((c) => c.id === columnId);
  if (!schemaItem || schemaItem.locked) return current;

  const hiddenSet = new Set(tableLayout.hidden);
  if (visible) hiddenSet.delete(columnId);
  else hiddenSet.add(columnId);

  return saveTableColumnsState({
    ...current,
    [tableId]: {
      ...tableLayout,
      hidden: Array.from(hiddenSet),
    },
  });
}

export function moveTableColumnOrder(
  tableId: ConfigurableTableId,
  columnId: string,
  direction: 'up' | 'down',
): TableColumnsStateV1 {
  const current = loadTableColumnsState();
  const order = [...current[tableId].order];
  const schema = DEFAULT_TABLE_COLUMN_SCHEMAS[tableId];
  const trailingLockedId = schema[schema.length - 1]?.locked ? schema[schema.length - 1].id : null;
  if (columnId === trailingLockedId) return current;

  const idx = order.indexOf(columnId);
  if (idx < 0) return current;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  const maxMovableIdx = trailingLockedId ? order.length - 2 : order.length - 1;
  if (targetIdx < 0 || targetIdx > maxMovableIdx) return current;

  const [moved] = order.splice(idx, 1);
  order.splice(targetIdx, 0, moved);

  return saveTableColumnsState({
    ...current,
    [tableId]: {
      ...current[tableId],
      order,
    },
  });
}

export function resetTableColumnsLayout(tableId: ConfigurableTableId): TableColumnsStateV1 {
  const current = loadTableColumnsState();
  return saveTableColumnsState({
    ...current,
    [tableId]: createDefaultLayout(tableId),
  });
}

/**
 * Применяет пользовательский порядок и видимость колонок (в стиле NocoBase)
 * к массиву колонок `MantineReactTable` или обычной таблицы.
 */
export function applyTableColumnsLayout<T>(
  columns: readonly T[],
  getColumnId: (col: T) => string,
  entries: readonly TableColumnLayoutEntry[],
): T[] {
  if (entries.length === 0) return [...columns];
  const orderWeight = new Map<string, number>();
  const hiddenSet = new Set<string>();
  entries.forEach((entry, index) => {
    orderWeight.set(entry.id, index);
    if (!entry.visible && !entry.locked) {
      hiddenSet.add(entry.id);
    }
  });

  return columns
    .filter((col) => !hiddenSet.has(getColumnId(col)))
    .slice()
    .sort((a, b) => {
      const wa = orderWeight.get(getColumnId(a)) ?? 999;
      const wb = orderWeight.get(getColumnId(b)) ?? 999;
      return wa - wb;
    });
}

export function useTableColumnsConfig(tableId: ConfigurableTableId) {
  const [state, setState] = useState<TableColumnsStateV1>(() => loadTableColumnsState());

  const refresh = useCallback(() => {
    setState(loadTableColumnsState());
  }, []);

  useEffect(() => {
    const unsub = tableColumnsSlot.subscribe(() => refresh());
    window.addEventListener(TABLE_COLUMNS_UPDATED_EVENT, refresh);
    return () => {
      unsub();
      window.removeEventListener(TABLE_COLUMNS_UPDATED_EVENT, refresh);
    };
  }, [refresh]);

  const columns = useMemo(
    () => getResolvedTableColumns(tableId, state),
    [tableId, state],
  );

  const visibleIdSet = useMemo(
    () => new Set(columns.filter((c) => c.visible).map((c) => c.id)),
    [columns],
  );

  const isCustomized = useMemo(() => {
    const defaultOrder = DEFAULT_TABLE_COLUMN_SCHEMAS[tableId].map((c) => c.id).join(',');
    return (
      state[tableId].hidden.length > 0 ||
      state[tableId].order.join(',') !== defaultOrder
    );
  }, [tableId, state]);

  return {
    columns,
    visibleIdSet,
    isCustomized,
    toggleColumn: useCallback(
      (colId: string, visible: boolean) =>
        toggleTableColumnVisibility(tableId, colId, visible),
      [tableId],
    ),
    moveColumn: useCallback(
      (colId: string, dir: 'up' | 'down') =>
        moveTableColumnOrder(tableId, colId, dir),
      [tableId],
    ),
    resetColumns: useCallback(() => resetTableColumnsLayout(tableId), [tableId]),
  };
}
