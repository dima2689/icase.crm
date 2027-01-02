import { isFeatureEnabled } from '../core/flags/featureFlags';
import { queryKeys, invalidateChange } from '../core/workspace/queryKeys';
import {
  cleanScannedSerialOrImei,
  recordPosSaleManualSerials,
} from '../services/posSerialPromptConfig';
import { normalizeCatalogCategoryLabel } from '../utils/categoryLabel';
import {
  classifyOutboxServerError,
  invokeIdempotentRpcWithOutbox,
  type OutboxDeferredCustomer,
} from '../services/offlineOutbox';
import { withOfflineQueryFallback } from '../utils/offlineCache';
import { encodePreorderNote, parsePreorderNote } from './preorders';
import { triggerWooSyncInBackground } from './woo';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { checkPermissionForStaff } from '../auth/permissions';
import {
  cleanImeiDigits,
  extractPhone10,
  formatPhoneDisplay,
  toKopeks,
} from '../utils/format';
import { mapPointRow, type RawPointRow } from './auth';
import {
  fetchAllPostgrestRows,
  mapBackendError,
  resolveAllowedColumns,
  SAFE_PRODUCT_COLUMNS,
  SAFE_UNIT_COLUMNS,
  supabase,
} from './client';
import type {
  CatalogFilterGroup,
  CatalogItem,
  CreatedSaleReceipt,
  CreateSaleInput,
  CustomerRecord,
  ProductUnit,
  ShopSettings,
  StaffProfile,
  StockStatusKey,
  StorePoint,
} from './types';

async function readPosProtectedCostMap(
  fnName: 'costs_products' | 'costs_units',
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const { data, error } = await supabase.rpc(fnName);
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{ id?: string; cost?: number | null }>) {
        if (row.id && row.cost != null) {
          map.set(String(row.id), Number(row.cost));
        }
      }
    }
  } catch {
    // Безопасный fallback при отсутствии доступа к себестоимости
  }
  return map;
}

export function parseWarrantyMonthsFromComment(comment?: string | null): number {
  const text = String(comment ?? '').trim().toLowerCase();
  if (!text || /без\s+гарант/i.test(text)) return 0;

  const yearMatch = /(\d+)\s*(?:год|года|лет|г(?:\.|(?![a-zа-яё0-9])))/iu.exec(text);
  if (yearMatch) {
    return Math.min(120, Math.max(0, Number(yearMatch[1]) * 12));
  }

  const monthMatch = /(\d+)\s*мес/i.exec(text);
  if (monthMatch) {
    return Math.min(120, Math.max(0, Number(monthMatch[1])));
  }

  const dayMatch = /(\d+)\s*дн/i.exec(text);
  if (dayMatch) {
    const days = Number(dayMatch[1]);
    return days > 0 ? Math.max(1, Math.round(days / 30)) : 0;
  }

  return 0;
}

export async function fetchStores(): Promise<StorePoint[]> {
  const { data, error } = await supabase
    .from('points')
    .select('*')
    .eq('is_active', true)
    .order('sort', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw mapBackendError(error, 'points');
  return ((data as RawPointRow[]) ?? []).map(mapPointRow);
}

export const POS_SHOP_SETTINGS_COLUMNS =
  'shop_name,city,address,phone,inn,require_shift,receipt_footer,device_warranty_months';

export async function fetchShopSettings(): Promise<ShopSettings> {
  const { data, error } = await supabase
    .from('settings')
    .select(POS_SHOP_SETTINGS_COLUMNS)
    .limit(1)
    .maybeSingle();
  if (error) throw mapBackendError(error, 'settings');
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    shopName: String(row.shop_name ?? 'iCase'),
    city: String(row.city ?? ''),
    address: String(row.address ?? ''),
    phone: String(row.phone ?? ''),
    inn: String(row.inn ?? ''),
    requireShift: row.require_shift !== false,
    receiptFooter: String(row.receipt_footer ?? 'Спасибо за покупку!'),
    deviceWarrantyMonths: Number(row.device_warranty_months ?? 0),
  };
}



function classifyProductGroup(
  condition: string,
  category?: { name: string; is_device: boolean; is_used: boolean },
  units: ProductUnit[] = [],
  trackSerial = false,
): { filterGroup: CatalogFilterGroup; conditionLabel: 'Новый' | 'Б/У' } {
  const condLower = condition.trim().toLowerCase();
  const unitUsed =
    units.length > 0 &&
    units.every((u) => {
      const uc = u.condition.trim().toLowerCase();
      return uc.startsWith('б/у') || uc.includes('восстанов') || uc.includes('запчаст');
    });

  const isUsed =
    Boolean(category?.is_used) ||
    condLower.startsWith('б/у') ||
    condLower.includes('бу') ||
    condLower.includes('восстанов') ||
    condLower.includes('запчаст') ||
    unitUsed;

  if (isUsed) {
    return { filterGroup: 'used', conditionLabel: 'Б/У' };
  }

  const catName = (category?.name ?? '').toLowerCase();
  const isAccessoryCategory =
    catName.includes('аксессуар') ||
    catName.includes('чехл') ||
    catName.includes('чехол') ||
    catName.includes('стекл') ||
    catName.includes('кабел') ||
    catName.includes('заряд') ||
    catName.includes('адаптер') ||
    catName.includes('пленк') ||
    catName.includes('плёнк') ||
    catName.includes('ремеш');

  if (isAccessoryCategory || (!category?.is_device && !trackSerial && units.length === 0)) {
    return { filterGroup: 'accessories', conditionLabel: 'Новый' };
  }

  return { filterGroup: 'new', conditionLabel: 'Новый' };
}

export async function fetchPointCatalogAndStock(
  pointId: string,
  cashWhId: string | null,
  allowCost = false,
): Promise<CatalogItem[]> {
  if (!pointId || !cashWhId) return [];

  const cols = await resolveAllowedColumns();
  const productSelect = cols.products || SAFE_PRODUCT_COLUMNS;
  const unitSelect = cols.units || SAFE_UNIT_COLUMNS;

  const [catRes, prodRowsData, stockRowsData, unitRowsData, svcRes, holdsRes, prodCosts, unitCosts] =
    await Promise.all([
      supabase
        .from('categories')
        .select('id,name,parent_id,is_device,is_used')
        .order('id', { ascending: true }),
      fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('products')
            .select(productSelect)
            .eq('is_archived', false)
            .order('name', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 25_000, context: 'products' },
      ),
      fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('stock')
            .select('product_id,warehouse_id,qty')
            .eq('warehouse_id', cashWhId)
            .gt('qty', 0)
            .order('product_id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 25_000, context: 'stock' },
      ),
      fetchAllPostgrestRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('units')
            .select(unitSelect)
            .eq('warehouse_id', cashWhId)
            .in('status', ['in_stock', 'reserved'])
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        { maxRows: 25_000, context: 'units' },
      ),
      supabase.from('services').select('id,name,grp,price').order('name', { ascending: true }),
      supabase.rpc('retail_holds').then(
        (res) =>
          Array.isArray(res.data)
            ? (res.data as Array<{ product_id: string; qty: number }>)
            : [],
        () => [] as Array<{ product_id: string; qty: number }>,
      ),
      allowCost
        ? readPosProtectedCostMap('costs_products')
        : Promise.resolve(new Map<string, number>()),
      allowCost
        ? readPosProtectedCostMap('costs_units')
        : Promise.resolve(new Map<string, number>()),
    ]);

  if (catRes.error) throw mapBackendError(catRes.error, 'categories');
  if (svcRes.error) throw mapBackendError(svcRes.error, 'services');

  const categoryMap = new Map<
    string,
    { id: string; name: string; parent_id: string; is_device: boolean; is_used: boolean }
  >();
  for (const raw of (catRes.data ?? []) as Array<Record<string, unknown>>) {
    categoryMap.set(String(raw.id), {
      id: String(raw.id),
      name: normalizeCatalogCategoryLabel(String(raw.name ?? '')),
      parent_id: raw.parent_id != null ? String(raw.parent_id) : '',
      is_device: Boolean(raw.is_device),
      is_used: Boolean(raw.is_used),
    });
  }

  const stockMap = new Map<string, number>();
  for (const row of stockRowsData) {
    stockMap.set(String(row.product_id), Number(row.qty ?? 0));
  }

  const holdsMap = new Map<string, number>();
  for (const h of holdsRes) {
    holdsMap.set(String(h.product_id), Number(h.qty ?? 0));
  }

  const unitsByProduct = new Map<string, ProductUnit[]>();
  for (const raw of unitRowsData) {
    const pid = String(raw.product_id ?? '');
    if (!pid) continue;
    const uid = String(raw.id);
    const attrs = (raw.attrs && typeof raw.attrs === 'object' ? raw.attrs : {}) as {
      photos?: string[];
      cost_override?: number;
    };
    const attrCostOverride =
      attrs.cost_override != null && Number.isFinite(Number(attrs.cost_override))
        ? Number(attrs.cost_override)
        : null;
    const resolvedUnitCost = allowCost
      ? (attrCostOverride ?? unitCosts.get(uid) ?? prodCosts.get(pid) ?? null)
      : null;

    const unit: ProductUnit = {
      id: uid,
      productId: pid,
      imei: String(raw.imei ?? ''),
      imei2: String(raw.imei2 ?? ''),
      serialNo: String(raw.serial_no ?? ''),
      warehouseId: String(raw.warehouse_id ?? ''),
      status: String(raw.status ?? 'in_stock') as StockStatusKey,
      condition: String(raw.condition ?? ''),
      batteryHealth: raw.battery_health != null ? Number(raw.battery_health) : null,
      kit: String(raw.kit ?? ''),
      diagnostics: String(raw.diagnostics ?? ''),
      note: String(raw.note ?? ''),
      cost: resolvedUnitCost,
      price: raw.price != null && raw.price !== '' ? Number(raw.price) : null,
      photoPaths: Array.isArray(attrs.photos) ? attrs.photos.map(String) : [],
      originRef: String(raw.origin_ref ?? ''),
      lastRef: String(raw.last_ref ?? ''),
      createdAt: String(raw.created_at ?? ''),
    };
    const arr = unitsByProduct.get(pid) ?? [];
    arr.push(unit);
    unitsByProduct.set(pid, arr);
  }

  const catalog: CatalogItem[] = [];

  for (const raw of prodRowsData) {
    const pid = String(raw.id);
    const rawTrackSerial = Boolean(raw.track_serial);
    const units = unitsByProduct.get(pid) ?? [];
    const rawStockQty = stockMap.get(pid) ?? 0;
    const holdQty = holdsMap.get(pid) ?? 0;
    const trackSerial = rawTrackSerial && (units.length > 0 || rawStockQty <= 0);

    const availableQty = trackSerial
      ? Math.min(units.length, Math.max(0, rawStockQty - holdQty) || units.length)
      : Math.max(0, rawStockQty - holdQty);

    const descText = String(raw.description ?? '');
    if (availableQty <= 0 && descText.startsWith('Trade-in по ')) continue;

    const categoryId = String(raw.category_id ?? '');
    const cat = categoryMap.get(categoryId);
    const rawCondition = String(raw.condition ?? (units[0]?.condition || 'Новый'));
    const { filterGroup, conditionLabel } = classifyProductGroup(
      rawCondition,
      cat,
      units,
      trackSerial,
    );

    if (availableQty <= 0 && filterGroup === 'used') continue;

    const productPrice = Number(raw.price ?? 0);
    const effectivePrice =
      productPrice > 0
        ? productPrice
        : (units.find((u) => u.price != null && u.price > 0)?.price ?? 0);

    const effectiveCost = allowCost
      ? (prodCosts.get(pid) ?? units.find((u) => u.cost != null)?.cost ?? null)
      : null;

    const batteryHealth =
      raw.battery_health != null
        ? Number(raw.battery_health)
        : units.length === 1 && units[0].batteryHealth != null
          ? units[0].batteryHealth
          : null;

    const imeis = Array.from(
      new Set(
        [
          String(raw.serial ?? ''),
          ...units.flatMap((u) => [u.imei, u.imei2, u.serialNo]),
        ].filter(Boolean),
      ),
    );

    catalog.push({
      key: `product:${pid}`,
      kind: 'product',
      filterGroup,
      productId: pid,
      serviceId: null,
      name: String(raw.name ?? 'Товар'),
      brand: String(raw.brand ?? ''),
      model: String(raw.model ?? ''),
      memory: String(raw.memory ?? ''),
      color: String(raw.color ?? ''),
      sku: String(raw.sku ?? ''),
      barcode: String(raw.barcode ?? ''),
      categoryId,
      parentCategoryId: cat?.parent_id || '',
      categoryName: cat?.name || 'Товары',
      conditionLabel,
      rawCondition,
      batteryHealth,
      trackSerial,
      availableQty,
      price: effectivePrice,
      cost: effectiveCost,
      units,
      imeis,
      imeisText: imeis.join(' '),
    });
  }

  for (const svc of (svcRes.data ?? []) as Array<Record<string, unknown>>) {
    const sid = String(svc.id);
    const price = Number(svc.price ?? 0);
    if (price <= 0) continue;
    catalog.push({
      key: `service:${sid}`,
      kind: 'service',
      filterGroup: 'services',
      productId: null,
      serviceId: sid,
      name: String(svc.name ?? 'Услуга'),
      brand: '',
      model: '',
      memory: '',
      color: '',
      sku: '',
      barcode: '',
      categoryId: '',
      parentCategoryId: '',
      categoryName: String(svc.grp || 'Услуги'),
      conditionLabel: 'Услуга',
      rawCondition: 'Услуга',
      batteryHealth: null,
      trackSerial: false,
      availableQty: 999,
      price,
      cost: null,
      units: [],
      imeis: [],
      imeisText: '',
    });
  }

  catalog.sort((a, b) => {
    const aInStock = a.kind === 'service' ? 1 : a.availableQty > 0 ? 2 : 0;
    const bInStock = b.kind === 'service' ? 1 : b.availableQty > 0 ? 2 : 0;
    if (aInStock !== bInStock) return bInStock - aInStock;
    return a.name.localeCompare(b.name, 'ru');
  });

  return catalog;
}

export async function lookupCustomerByPhone(phoneInput: string): Promise<CustomerRecord | null> {
  const key = extractPhone10(phoneInput);
  if (key.length !== 10) return null;

  const { data, error } = await supabase
    .from('customers')
    .select('id,name,phone,discount')
    .is('merged_into', null)
    .eq('phone', key)
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    phone: formatPhoneDisplay(String(row.phone ?? key)),
    discount: Number(row.discount ?? 0),
  };
}

async function resolveOrCreateCustomer(
  phoneInput: string,
  nameInput: string,
): Promise<{ customerId: string | null; deferredCustomer: OutboxDeferredCustomer | null }> {
  const key = extractPhone10(phoneInput);
  const trimmedName = nameInput.trim();
  if (!key && !trimmedName) {
    return { customerId: null, deferredCustomer: null };
  }

  try {
    if (key.length === 10) {
      const existing = await lookupCustomerByPhone(key);
      if (existing) {
        if (trimmedName && (!existing.name || existing.name === 'Без имени')) {
          await supabase.from('customers').update({ name: trimmedName }).eq('id', existing.id);
        }
        return { customerId: existing.id, deferredCustomer: null };
      }
    }

    const { data, error } = await supabase
      .from('customers')
      .insert({
        name: trimmedName || 'Без имени',
        phone: key.length === 10 ? key : null,
        source: 'Магазин',
      })
      .select('id')
      .single();

    if (error) {
      if (classifyOutboxServerError(error).category === 'network') {
        return {
          customerId: null,
          deferredCustomer: { phone: key, name: trimmedName },
        };
      }
      throw mapBackendError(error, 'customers');
    }
    return { customerId: String((data as { id: string }).id), deferredCustomer: null };
  } catch (err) {
    if (classifyOutboxServerError(err).category === 'network') {
      return {
        customerId: null,
        deferredCustomer: { phone: key, name: trimmedName },
      };
    }
    throw err;
  }
}

export async function createPosSale(
  input: CreateSaleInput,
  staff: StaffProfile,
): Promise<CreatedSaleReceipt> {
  if (!input.point.cashWh) {
    throw new Error('Для выбранной торговой точки не назначен склад кассы');
  }
  if (input.requireShift && !input.shiftId) {
    throw new Error('Откройте кассовую смену перед оформлением продажи');
  }

  const atomic = isFeatureEnabled('enableTransactionalDocuments');
  const { customerId, deferredCustomer } = atomic || input.preorderCheckout
    ? { customerId: null, deferredCustomer: null }
    : await resolveOrCreateCustomer(input.customerPhone, input.customerName);
  const saleOutboxTitle = `Продажа на сумму ${Math.round(input.total)} ₽`;
  const canOverrideCatalogPriceDirectly = checkPermissionForStaff(staff, 'canManageStock');

  const pItems = input.items.map((item) => {
    const priceKopeks = Math.max(0, toKopeks(item.price));
    const discKopeks = Math.max(0, toKopeks(item.discount));
    const cleanComment = (item.comment ?? '').trim();
    const cleanSerial = cleanScannedSerialOrImei(item.imei || '');

    if (!item.isCustom && item.kind === 'product' && item.productId) {
      const baseKopeks =
        item.basePrice != null ? Math.max(0, toKopeks(item.basePrice)) : priceKopeks;

      // Для роли продавца (seller) БД требует передавать снижение цены складского товара через поле discount
      // (см. create_sale в 0066_restore_sale.sql). Итоговая сумма строки совпадает до копейки.
      if (!canOverrideCatalogPriceDirectly && priceKopeks < baseKopeks) {
        const foldedDiscountKopeks = (baseKopeks - priceKopeks) * item.qty + discKopeks;
        return {
          product_id: item.productId,
          unit_id: item.unitId || null,
          serial: cleanSerial || null,
          qty: item.qty,
          price: baseKopeks / 100,
          discount: foldedDiscountKopeks / 100,
        };
      }

      return {
        product_id: item.productId,
        unit_id: item.unitId || null,
        serial: cleanSerial || null,
        qty: item.qty,
        price: priceKopeks / 100,
        discount: discKopeks / 100,
      };
    }

    const baseName = item.name.trim();
    const persistedName = cleanComment ? `${baseName} (${cleanComment})` : baseName;

    return {
      product_id: null,
      name: persistedName,
      kind:
        item.customKind === 'goods' || (!item.customKind && item.kind === 'product')
          ? 'goods'
          : 'service',
      serial: cleanSerial || null,
      qty: item.qty,
      price: priceKopeks / 100,
      discount: discKopeks / 100,
      cost: 0,
      warranty: parseWarrantyMonthsFromComment(cleanComment),
    };
  });

  const pPayments = input.payments
    .filter((p) => toKopeks(p.amount) > 0)
    .map((p) => ({
      method: p.method,
      amount: toKopeks(p.amount) / 100,
    }));

  const cleanTiImei = input.tradeIn.enabled ? cleanImeiDigits(input.tradeIn.imei) : '';
  const poCtx = input.preorderCheckout ?? null;
  let saleId = '';
  let preorderWarning: string | undefined;

  if (atomic) {
    const index = poCtx ? input.items.findIndex(item =>
      !item.isCustom && item.productId === poCtx.productId &&
      (item.unitId || null) === (poCtx.unitId || null) && item.qty === 1) : -1;
    if (poCtx && index < 0) throw new Error('Проверьте позицию и серийный номер предзаказа.');
    const payload = {
      p_wh: input.point.cashWh, p_items: pItems, p_payments: pPayments, p_discount: 0,
      p_tradein_device: input.tradeIn.enabled && !input.tradeIn.alreadyReceivedToStock
        ? input.tradeIn.device.trim() || null : null,
      p_tradein_amount: input.tradeIn.enabled ? toKopeks(input.tradeIn.amount) / 100 : 0,
      p_tradein_imei: input.tradeIn.enabled && !input.tradeIn.alreadyReceivedToStock ? cleanTiImei || null : null,
      customer: { phone: extractPhone10(input.customerPhone), name: input.customerName.trim() },
      preorder: poCtx ? {
        index, id: poCtx.preorderId, customer_id: poCtx.customerId, product_id: poCtx.productId,
        unit_id: poCtx.unitId || null, price: toKopeks(poCtx.agreedPrice) / 100,
        deposit: toKopeks(poCtx.depositPaid) / 100,
      } : null,
    };
    const { data, error } = await invokeIdempotentRpcWithOutbox<string>({
      requestId: input.requestId, rpcName: 'icase3_checkout', title: saleOutboxTitle,
      args: { p_request: input.requestId, p_point: input.point.id, p_shift: input.shiftId, p: payload },
    });
    if (error) throw mapBackendError(error, 'icase3_checkout');
    saleId = String(data ?? '');
  } else if (poCtx) {
    const { data: livePo, error: readError } = await supabase.from('preorders')
      .select('id,point_id,customer_id,status,price,unit_id,product_id,note,sale_id')
      .eq('id', poCtx.preorderId).maybeSingle();
    if (readError || !livePo) {
      throw new Error('Не удалось проверить предзаказ. Обновите данные перед выдачей.');
    }
    const liveStatus = String(livePo.status);
    const livePoPrice = Number(livePo.price);
    const parsedNote = parsePreorderNote(String(livePo.note ?? ''));
    if (!['waiting', 'arrived'].includes(liveStatus) || livePo.sale_id ||
        parsedNote.meta.fulfilledSaleId || parsedNote.meta.fulfilledSaleNum ||
        livePo.point_id !== input.point.id || livePo.customer_id !== poCtx.customerId ||
        (livePo.product_id ?? '') !== (poCtx.productId || '') ||
        (livePo.unit_id ?? null) !== (poCtx.unitId || null) ||
        !Number.isFinite(livePoPrice) || toKopeks(livePoPrice) !== toKopeks(poCtx.agreedPrice)) {
      throw new Error('Предзаказ изменён или уже закрыт. Проверьте его перед выдачей.');
    }
    const poItemIdx = input.items.findIndex(it =>
      !it.isCustom && it.productId === poCtx.productId && (it.unitId || null) === (poCtx.unitId || null));
    if (liveStatus === 'arrived' && poItemIdx < 0) {
      throw new Error('Проверьте товар и серийный номер поступившего предзаказа.');
    }

    if (liveStatus === 'arrived' && poItemIdx >= 0 && !input.tradeIn.enabled) {
      if (input.items.length === 1 && toKopeks(input.items[0]?.discount ?? 0) === 0) {
        const { data: poSaleUuid, error: poSellErr } = await supabase.rpc('preorder_sell', {
          p_id: poCtx.preorderId,
          p_payments: pPayments,
          p_wh: input.point.cashWh,
        });
        if (poSellErr) throw mapBackendError(poSellErr, 'preorder_sell');
        saleId = String(poSaleUuid ?? '');
      } else {
        // В чеке есть допродажи вместе с приехавшим предзаказом:
        // 1) выдаём предзаказ через preorder_sell на остаток по предзаказу
        // 2) пробиваем остальные позиции через create_pos_sale_once
        let poNeedKopeks = Math.max(0, toKopeks(livePoPrice) - toKopeks(poCtx.depositPaid));
        const poPayments: Array<{ method: 'cash' | 'card' | 'sbp' | 'transfer'; amount: number }> = [];
        const extraPayments: Array<{ method: 'cash' | 'card' | 'sbp' | 'transfer'; amount: number }> = [];

        for (const p of pPayments) {
          const pKopeks = toKopeks(p.amount);
          if (poNeedKopeks > 0) {
            const take = Math.min(poNeedKopeks, pKopeks);
            if (take > 0) poPayments.push({ method: p.method, amount: take / 100 });
            poNeedKopeks -= take;
            const left = pKopeks - take;
            if (left > 0) extraPayments.push({ method: p.method, amount: left / 100 });
          } else if (pKopeks > 0) {
            extraPayments.push(p);
          }
        }

        const { data: poSaleUuid, error: poSellErr } = await supabase.rpc('preorder_sell', {
          p_id: poCtx.preorderId,
          p_payments: poPayments,
          p_wh: input.point.cashWh,
        });
        if (poSellErr) throw mapBackendError(poSellErr, 'preorder_sell');
        saleId = String(poSaleUuid ?? '');

        const extraPItems = pItems.filter((_, idx) => idx !== poItemIdx);
        if (extraPItems.length > 0) {
          const extraPayload = {
            p_wh: input.point.cashWh,
            p_customer: customerId || poCtx.customerId,
            p_items: extraPItems,
            p_payments: extraPayments,
            p_discount: 0,
            p_tradein_device: null,
            p_tradein_amount: 0,
            p_tradein_imei: null,
          };
          const { data: extraUuid, error: extraErr } = await invokeIdempotentRpcWithOutbox<string>({
            requestId: input.requestId,
            rpcName: 'create_pos_sale_once',
            title: saleOutboxTitle,
            deferredCustomer,
            args: {
              p_request: input.requestId,
              p_point: input.point.id,
              p_shift: input.shiftId,
              p: extraPayload,
              p_bonus: 0,
            },
          });
          if (extraErr || !extraUuid) {
            throw new Error('Предзаказ уже выдан. Допродажа не подтверждена. Сверьте чеки и очередь кассы перед повтором.');
          }
          saleId = String(extraUuid);
        }
      }
    } else {
      // Если в корзине есть допродажи или товар выдаётся до складского прихода (dbStatus = waiting),
      // учитываем ранее внесённую предоплату как зачёт суммы без повторного прихода в cash_ops.
      const depositKopeks = Math.max(0, toKopeks(poCtx.depositPaid));
      let remainingDepositToFold = depositKopeks;
      const adjustedItems = pItems.map((pi) => {
        if (remainingDepositToFold <= 0) return pi;
        const lineNetKopeks =
          toKopeks(Number(pi.price ?? 0)) * Number(pi.qty ?? 1) -
          toKopeks(Number(pi.discount ?? 0));
        if (lineNetKopeks <= 0) return pi;
        const fold = Math.min(remainingDepositToFold, lineNetKopeks);
        remainingDepositToFold -= fold;
        return {
          ...pi,
          discount: (toKopeks(Number(pi.discount ?? 0)) + fold) / 100,
        };
      });

      const payload = {
        p_wh: input.point.cashWh,
        p_customer: customerId || poCtx.customerId,
        p_items: adjustedItems,
        p_payments: pPayments,
        p_discount: remainingDepositToFold > 0 ? remainingDepositToFold / 100 : 0,
        p_tradein_device:
          input.tradeIn.enabled &&
          !input.tradeIn.alreadyReceivedToStock &&
          input.tradeIn.device.trim()
            ? input.tradeIn.device.trim()
            : null,
        p_tradein_amount: input.tradeIn.enabled ? toKopeks(input.tradeIn.amount) / 100 : 0,
        p_tradein_imei: !input.tradeIn.alreadyReceivedToStock ? cleanTiImei || null : null,
      };

      const { data: saleUuid, error } = await invokeIdempotentRpcWithOutbox<string>({
        requestId: input.requestId,
        rpcName: 'create_pos_sale_once',
        title: saleOutboxTitle,
        deferredCustomer,
        args: {
          p_request: input.requestId,
          p_point: input.point.id,
          p_shift: input.shiftId,
          p: payload,
          p_bonus: 0,
        },
      });
      if (error) throw mapBackendError(error, 'create_pos_sale_once');
      saleId = String(saleUuid ?? '');

      if (!saleId) throw new Error('Сверьте историю продаж. Сервер не подтвердил чек.');
      // The sale has committed. A failed note update must not invite the cashier to sell it twice.
      try {
        const { data: saleNumRow } = await supabase.from('sales').select('num').eq('id', saleId).maybeSingle();
        const updatedNote = encodePreorderNote(parsedNote.cleanComment, {
          ...parsedNote.meta,
          manualReady: undefined,
          fulfilledSaleId: saleId,
          fulfilledSaleNum: String(saleNumRow?.num ?? saleId.slice(0, 8)),
        });
        const result = await supabase.rpc('preorder_update', {
          p_id: poCtx.preorderId, p: { note: updatedNote },
        });
        if (result.error) throw result.error;
      } catch {
        preorderWarning = 'Предзаказ №' + poCtx.preorderNum +
          ' не удалось отметить выданным. Сверьте документы. Не пробивайте чек повторно.';
      }
    }
  } else {
    const payload = {
      p_wh: input.point.cashWh,
      p_customer: customerId,
      p_items: pItems,
      p_payments: pPayments,
      p_discount: 0,
      p_tradein_device:
        input.tradeIn.enabled &&
        !input.tradeIn.alreadyReceivedToStock &&
        input.tradeIn.device.trim()
          ? input.tradeIn.device.trim()
          : null,
      p_tradein_amount: input.tradeIn.enabled ? toKopeks(input.tradeIn.amount) / 100 : 0,
      p_tradein_imei: !input.tradeIn.alreadyReceivedToStock ? cleanTiImei || null : null,
    };

    const { data: saleUuid, error } = await invokeIdempotentRpcWithOutbox<string>({
      requestId: input.requestId,
      rpcName: 'create_pos_sale_once',
      title: saleOutboxTitle,
      deferredCustomer,
      args: {
        p_request: input.requestId,
        p_point: input.point.id,
        p_shift: input.shiftId,
        p: payload,
        p_bonus: 0,
      },
    });

    if (error) throw mapBackendError(error, 'create_pos_sale_once');
    saleId = String(saleUuid ?? '');
  }
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(saleId)) {
    throw new Error('Сервер не вернул подтверждение проведения чека. Проверьте историю продаж');
  }

  let saleNum = saleId.slice(0, 8).toUpperCase();
  let createdAt = new Date().toISOString();
  const { data: saleMeta } = await supabase
    .from('sales')
    .select('num,created_at')
    .eq('id', saleId)
    .maybeSingle()
    .then(result => result, () => ({ data: null }));
  if (saleMeta) {
    const row = saleMeta as { num?: string; created_at?: string };
    if (row.num) saleNum = row.num;
    if (row.created_at) createdAt = row.created_at;
  }

  const formattedCustomerPhone = extractPhone10(input.customerPhone)
    ? formatPhoneDisplay(input.customerPhone)
    : '';

  // Фиксируем введённые вручную IMEI / S/N для несерийных товаров (unitId === null),
  // чтобы они отображались в истории чеков, гарантийном талоне pdfme и Гарантийном чекере (F9) без модификации БД.
  const manualSerialLines = input.items
    .filter((it) => it.kind === 'product' && Boolean(cleanScannedSerialOrImei(it.imei || '')))
    .map((it) => ({
      productId: it.productId ?? null,
      name: it.name,
      serial: cleanScannedSerialOrImei(it.imei || ''),
      qty: it.qty,
      price: it.price,
      discount: it.discount,
    }));

  if (manualSerialLines.length > 0) {
    recordPosSaleManualSerials({
      saleId,
      saleNum,
      soldAt: createdAt,
      pointId: input.point.id,
      pointName: input.point.name,
      cashierName: staff.fullName,
      customerName: input.customerName.trim(),
      customerPhone: formattedCustomerPhone,
      total: input.total,
      lines: manualSerialLines,
    });

    // Best-effort попытка записать serial в sale_items для позиций без unit_id (если RLS разрешает UPDATE; при отказе игнорируется)
    const nonUnitManual = manualSerialLines.filter((l) => Boolean(l.productId));
    if (!atomic && nonUnitManual.length > 0) {
      try {
        const { data: createdRows } = await supabase
          .from('sale_items')
          .select('id,product_id,serial')
          .eq('sale_id', saleId)
          .order('id', { ascending: true });
        if (Array.isArray(createdRows) && createdRows.length > 0) {
          const usedRowIds = new Set<number>();
          for (const line of nonUnitManual) {
            const targetRow = (
              createdRows as Array<{ id?: number; product_id?: string | null; serial?: string | null }>
            ).find(
              (r) =>
                r.id != null &&
                !usedRowIds.has(Number(r.id)) &&
                String(r.product_id ?? '') === String(line.productId ?? '') &&
                !String(r.serial ?? '').trim(),
            );
            if (targetRow?.id != null) {
              usedRowIds.add(Number(targetRow.id));
              await supabase
                .from('sale_items')
                .update({ serial: line.serial })
                .eq('id', Number(targetRow.id));
            }
          }
        }
      } catch {
        // sale_items может быть append-only по RLS — локальный индекс crm_pos_sale_serials_v1 уже сохранён
      }
    }
  }

  return {
    saleId,
    saleNum,
    ...(preorderWarning ? { preorderWarning } : {}),
    createdAt,
    storeName: input.point.name,
    storeAddress: input.point.address,
    cashierName: staff.fullName,
    customerName: input.customerName.trim(),
    customerPhone: formattedCustomerPhone,
    items: input.items,
    payments: pPayments,
    tradeIn:
      input.tradeIn.enabled && toKopeks(input.tradeIn.amount) > 0
        ? {
            enabled: true,
            device: input.tradeIn.device.trim(),
            imei: cleanTiImei,
            amount: toKopeks(input.tradeIn.amount) / 100,
          }
        : null,
    subtotal: input.subtotal,
    lineDiscountTotal: input.lineDiscountTotal,
    total: input.total,
    cashReceived: input.cashReceived,
    changeAmount: input.changeAmount,
    prepaidDeposit:
      poCtx && toKopeks(poCtx.depositPaid) > 0
        ? {
            preorderId: poCtx.preorderId,
            preorderNum: poCtx.preorderNum,
            amount: poCtx.depositPaid,
          }
        : null,
  };
}


export function useShopSettings() {
  const queryClient = useQueryClient();
  const queryKey = ['shopSettings'] as const;
  return useQuery({
    queryKey,
    queryFn: () => withOfflineQueryFallback(queryClient, queryKey, fetchShopSettings),
    staleTime: 120_000,
    networkMode: 'offlineFirst',
  });
}

export { useCurrentShift, useOpenShift } from './shifts';

export interface PosCategoryOption {
  id: string;
  name: string;
  parentId: string | null;
}

export async function fetchPosCategories(): Promise<PosCategoryOption[]> {
  const { data, error } = await supabase
    .from('categories')
    .select('id,name,parent_id')
    .order('name', { ascending: true });
  if (error) throw mapBackendError(error, 'categories');
  return ((data ?? []) as Array<Record<string, unknown>>)
    .map((row) => ({
      id: String(row.id ?? '').trim(),
      name: normalizeCatalogCategoryLabel(String(row.name ?? '')),
      parentId: row.parent_id != null && String(row.parent_id).trim() ? String(row.parent_id).trim() : null,
    }))
    .filter((cat) => cat.id.length > 0 && cat.name.length > 0);
}

export function usePosCategories(enabled = true) {
  const queryClient = useQueryClient();
  const queryKey = ['posCategories'] as const;
  return useQuery({
    queryKey,
    queryFn: () => withOfflineQueryFallback(queryClient, queryKey, fetchPosCategories),
    enabled,
    staleTime: 60_000,
    networkMode: 'offlineFirst',
  });
}

export function usePosCatalog(
  pointId: string | null,
  cashWhId: string | null,
  allowCost = false,
) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.catalog(pointId, cashWhId, allowCost);
  return useQuery({
    queryKey,
    queryFn: () =>
      withOfflineQueryFallback(queryClient, queryKey, () =>
        fetchPointCatalogAndStock(pointId!, cashWhId, allowCost),
      ),
    enabled: Boolean(pointId && cashWhId),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    networkMode: 'offlineFirst',
  });
}

export function useCustomerLookup(phone: string) {
  const queryClient = useQueryClient();
  const phoneKey = extractPhone10(phone);
  const queryKey = queryKeys.lookup(phoneKey);
  return useQuery({
    queryKey,
    queryFn: () =>
      withOfflineQueryFallback(queryClient, queryKey, () => lookupCustomerByPhone(phoneKey)),
    enabled: phoneKey.length === 10,
    staleTime: 30_000,
    networkMode: 'offlineFirst',
  });
}

export function useCreateSale(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateSaleInput) => createPosSale(input, staff),
    onSuccess: (_receipt, variables) => {
      const soldProductIds = Array.from(
        new Set(
          variables.items
            .map((it) => it.productId)
            .filter((pid): pid is string => Boolean(pid)),
        ),
      );
      triggerWooSyncInBackground({
        reason: 'pos_sale',
        productIds: soldProductIds,
      });
      invalidateChange(queryClient, 'sale');
    },
  });
}
