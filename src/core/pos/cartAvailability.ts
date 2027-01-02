import type { CatalogItem } from '../../api/types';
import type { SaleLineItemForm } from '../../validators/sale.schema';

// Build all indexes from the same cart snapshot. Serialized items are counted by unit.
export function indexCart(items: readonly SaleLineItemForm[]) {
  const selectedUnitIds = new Set<string>();
  const existingCartSerials: Array<{ code: string; itemName: string; lineId: string }> = [];
  const byProduct = new Map<string, number>();
  const byService = new Map<string, number>();
  for (const line of items) {
    if (line.unitId) selectedUnitIds.add(line.unitId);
    const code = String(line.imei || line.serialNo || '').trim();
    if (code) existingCartSerials.push({ code, itemName: line.name, lineId: line.lineId });
    const q = Number(line.qty) || 0;
    if (q <= 0) continue;
    if (!line.isCustom && line.kind === 'product' && line.productId) {
      byProduct.set(line.productId, (byProduct.get(line.productId) ?? 0) + q);
    } else if (line.kind === 'service') {
      const key = line.name.trim().toLowerCase();
      byService.set(key, (byService.get(key) ?? 0) + q);
    }
  }
  return { selectedUnitIds, existingCartSerials, cartQtyMaps: { byProduct, byService } };
}

export type CartIndex = ReturnType<typeof indexCart>;

export function catalogAvailability(item: CatalogItem, { selectedUnitIds, cartQtyMaps }: CartIndex) {
  const inCartQty = item.kind === 'product'
    ? cartQtyMaps.byProduct.get(item.productId ?? '') ?? 0
    : cartQtyMaps.byService.get(item.name.trim().toLowerCase()) ?? 0;
  const remaining = item.units.length
    ? item.units.filter(unit => !selectedUnitIds.has(unit.id)).length
    : Math.max(0, item.availableQty - inCartQty);
  return { inCartQty, remaining };
}

export function preorderFromCatalog(item: CatalogItem) {
  const price = item.price > 0 ? item.price : undefined;
  return {
    model: { productId: item.productId, name: item.name, memory: item.memory, color: item.color, price },
    price,
  };
}
