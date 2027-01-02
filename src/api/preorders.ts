import { queryKeys } from '../core/workspace/queryKeys';
import { normalizeSerialComparisonKey } from '../services/posSerialPromptConfig';
import { normalizeApiPreorder } from '../core/api';
import {
  areColorsEquivalent,
  extractColorFromText,
  extractStorageFromText,
  findMatchingSerializedDeviceProducts,
  inferBrandFromModelName,
  isAccessoryOrSparePartName,
  stripRecognizedColorsFromText,
} from '../services/stock/tacDatabase';
import {
  areSerialOrImeiCodesEquivalent,
  isEsimEidBarcode,
} from '../utils/barcodeClassifier';
import { buildLayoutVariants } from '../utils/keyboardLayout';
import { withOfflineQueryFallback } from '../utils/offlineCache';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { extractPhone10, formatPhoneDisplay, fromKopeks, toKopeks } from '../utils/format';
import {
  fetchAllPostgrestRows,
  mapBackendError,
  resolveAllowedColumns,
  SAFE_PRODUCT_COLUMNS,
  SAFE_UNIT_COLUMNS,
  supabase,
} from './client';
import type {
  CancelPreorderInput,
  CreatePreorderInput,
  UpdatePreorderInput,
  CustomerRecord,
  PreorderAvailableUnitOption,
  PreorderCatalogModelOption,
  PreorderDbStatusKey,
  PreorderDepositMethod,
  PreorderEffectiveStatusKey,
  PreorderNoteMetadata,
  PreorderRecord,
} from './types';

const META_MARKER_PREFIX = '<!--icase-po:';
const META_MARKER_SUFFIX = '-->';

export function parsePreorderNote(rawNote: string | null | undefined): {
  cleanComment: string;
  meta: PreorderNoteMetadata;
} {
  const source = String(rawNote ?? '');
  const idx = source.lastIndexOf(META_MARKER_PREFIX);
  if (idx < 0) {
    return { cleanComment: source.trim(), meta: {} };
  }
  const endIdx = source.indexOf(META_MARKER_SUFFIX, idx + META_MARKER_PREFIX.length);
  if (endIdx < 0) {
    return { cleanComment: source.trim(), meta: {} };
  }

  const jsonPart = source.slice(idx + META_MARKER_PREFIX.length, endIdx).trim();
  const cleanComment = `${source.slice(0, idx)}${source.slice(endIdx + META_MARKER_SUFFIX.length)}`.trim();

  try {
    const parsed = JSON.parse(jsonPart) as Record<string, unknown>;
    const meta: PreorderNoteMetadata = {};
    if (typeof parsed.m === 'string' && parsed.m.trim()) meta.memory = parsed.m.trim();
    if (typeof parsed.c === 'string' && parsed.c.trim()) meta.color = parsed.c.trim();
    if (typeof parsed.l === 'string' && parsed.l.trim()) meta.customModelLabel = parsed.l.trim();
    if (typeof parsed.pt === 'string' && parsed.pt.trim()) meta.pointIdOverride = parsed.pt.trim();
    if (typeof parsed.r === 'boolean') meta.manualReady = parsed.r;
    if (parsed.pm === 'cash' || parsed.pm === 'card' || parsed.pm === 'sbp') {
      meta.depositMethod = parsed.pm;
    }
    if (typeof parsed.fsi === 'string' && parsed.fsi.trim()) meta.fulfilledSaleId = parsed.fsi.trim();
    if (typeof parsed.fsn === 'string' && parsed.fsn.trim()) meta.fulfilledSaleNum = parsed.fsn.trim();
    return { cleanComment, meta };
  } catch {
    return { cleanComment: source.trim(), meta: {} };
  }
}

export function encodePreorderNote(
  cleanComment: string | null | undefined,
  meta: PreorderNoteMetadata,
): string {
  const trimmedComment = String(cleanComment ?? '').trim();
  const compact: Record<string, unknown> = {};
  if (meta.memory?.trim()) compact.m = meta.memory.trim();
  if (meta.color?.trim()) compact.c = meta.color.trim();
  if (meta.customModelLabel?.trim()) compact.l = meta.customModelLabel.trim();
  if (meta.pointIdOverride?.trim()) compact.pt = meta.pointIdOverride.trim();
  if (meta.manualReady === true) compact.r = true;
  if (meta.depositMethod) compact.pm = meta.depositMethod;
  if (meta.fulfilledSaleId?.trim()) compact.fsi = meta.fulfilledSaleId.trim();
  if (meta.fulfilledSaleNum?.trim()) compact.fsn = meta.fulfilledSaleNum.trim();

  if (Object.keys(compact).length === 0) {
    return trimmedComment;
  }
  const trailer = `${META_MARKER_PREFIX}${JSON.stringify(compact)}${META_MARKER_SUFFIX}`;
  return trimmedComment ? `${trimmedComment}\n${trailer}` : trailer;
}

export function normalizeMemoryLabel(raw: string | null | undefined): string {
  const clean = String(raw ?? '').trim().toUpperCase();
  if (!clean) return '';
  if (clean === '1TB' || clean === '1 TB' || clean === '1ТБ' || clean === '1024' || clean === '1024GB') {
    return '1TB';
  }
  if (clean === '2TB' || clean === '2 TB' || clean === '2ТБ' || clean === '2048' || clean === '2048GB') {
    return '2TB';
  }
  const digits = clean.replace(/[^0-9]/g, '');
  if (digits === '64' || digits === '128' || digits === '256' || digits === '512') {
    return `${digits}GB`;
  }
  return String(raw ?? '').trim();
}

export function extractMemoryChipFromText(text: string): string {
  const upper = text.toUpperCase();
  if (/(?<![A-ZА-ЯЁ0-9])2\s*(?:TB|ТБ)(?![A-ZА-ЯЁ0-9])/iu.test(upper)) return '2TB';
  if (/(?<![A-ZА-ЯЁ0-9])1\s*(?:TB|ТБ)(?![A-ZА-ЯЁ0-9])/iu.test(upper)) return '1TB';
  const match = /(?<![A-ZА-ЯЁ0-9])(64|128|256|512)(?:\s*(?:GB|ГБ))?(?![A-ZА-ЯЁ0-9])/iu.exec(upper);
  return match ? match[1] : '';
}

export function composePreorderModelTitle(
  baseName: string,
  memoryRaw?: string | null,
  colorRaw?: string | null,
): string {
  let cleanBase = baseName.trim().replace(/\s+/g, ' ');
  if (!cleanBase) return 'Устройство';
  const memLabel = normalizeMemoryLabel(memoryRaw);
  const colorLabel = String(colorRaw ?? '').trim();

  // Если в базовом названии зашит ДРУГОЙ объём памяти (например выбрали карточку 256GB и переключили чипс на 512GB) — заменяем старый токен памяти
  if (memLabel) {
    const existingChip = extractMemoryChipFromText(cleanBase);
    const existingNorm = normalizeMemoryLabel(existingChip);
    if (existingNorm && existingNorm !== memLabel) {
      cleanBase = cleanBase
        .replace(/(?<![a-zа-яё0-9])(?:64|128|256|512|1024|2048)(?:\s*(?:gb|гб))?(?![a-zа-яё0-9])/giu, ' ')
        .replace(/(?<![a-zа-яё0-9])[12]\s*(?:tb|тб)(?![a-zа-яё0-9])/giu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }

  // Если в базовом названии зашит ДРУГОЙ цвет, а продавец явно выбрал новый цвет — убираем старый цвет из базы
  if (colorLabel) {
    const existingColor = extractColorFromText(cleanBase);
    if (existingColor && !areColorsEquivalent(existingColor, colorLabel)) {
      cleanBase = stripRecognizedColorsFromText(cleanBase);
    }
  }

  const lowerBase = cleanBase.toLowerCase();
  const parts: string[] = [cleanBase];

  if (memLabel) {
    const rawDigits = memLabel.replace(/GB$/i, '').toLowerCase();
    const alreadyHasMem =
      lowerBase.includes(memLabel.toLowerCase()) ||
      (rawDigits.length >= 2 &&
        new RegExp(`(?<![a-zа-яё0-9])${rawDigits}(?:\\s*(?:gb|гб))?(?![a-zа-яё0-9])`, 'iu').test(
          lowerBase,
        )) ||
      (memLabel === '1TB' && /(?<![a-zа-яё0-9])1\s*(?:tb|тб)(?![a-zа-яё0-9])/iu.test(lowerBase)) ||
      (memLabel === '2TB' && /(?<![a-zа-яё0-9])2\s*(?:tb|тб)(?![a-zа-яё0-9])/iu.test(lowerBase));
    if (!alreadyHasMem) {
      parts.push(memLabel);
    }
  }

  if (colorLabel) {
    const existingColorAfter = extractColorFromText(cleanBase);
    const alreadyHasColor =
      lowerBase.includes(colorLabel.toLowerCase()) ||
      (Boolean(existingColorAfter) && areColorsEquivalent(existingColorAfter, colorLabel));
    if (!alreadyHasColor) {
      parts.push(colorLabel);
    }
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}


export interface PreorderUnitCandidateProduct {
  id: string;
  name: string;
  memory?: string;
  color?: string;
  condition?: string;
  trackSerial?: boolean;
  units: PreorderAvailableUnitOption[];
}

function isUsedConditionMarker(text: string | null | undefined): boolean {
  const s = String(text ?? '').trim();
  if (!s) return false;
  return /(?<![a-zа-яё0-9])(?:б\/у|бу|used|трейд[\s\-]*ин|trade[\s\-]*in|витрин)/iu.test(s);
}

/**
 * Подбирает реальные свободные экземпляры склада (`units`) под ожидающий предзаказ,
 * включая кросс-вариантные карточки (например, предзаказ был создан до прихода на «iPhone 16 Pro 256GB Пустынный титан»,
 * а на склад принят канонический вариант «Apple iPhone 16 Pro 256GB Desert Titanium»).
 * Строго блокирует аксессуары, Б/У на новый предзаказ, чужую память (128GB vs 256GB) и чужой цвет.
 */
export function matchCompatibleUnitsForPreorder(
  params: {
    primaryProductId?: string | null;
    displayModelName: string;
    memory?: string | null;
    color?: string | null;
    reservedUnitId?: string | null;
    reservedUnit?: PreorderAvailableUnitOption | null;
  },
  catalogProducts: readonly PreorderUnitCandidateProduct[],
): PreorderAvailableUnitOption[] {
  const targetTitle = String(params.displayModelName ?? '').trim();
  const primaryPid = String(params.primaryProductId ?? '').trim();
  const reservedUid = String(params.reservedUnitId ?? '').trim();

  const targetIsAccessory = isAccessoryOrSparePartName(targetTitle);
  const targetIsUsed = isUsedConditionMarker(targetTitle);
  const targetStorage =
    normalizeMemoryLabel(params.memory) ||
    normalizeMemoryLabel(extractStorageFromText(targetTitle));
  const targetColor = (String(params.color ?? '').trim() || extractColorFromText(targetTitle)).trim();

  const out: PreorderAvailableUnitOption[] = [];
  const seenUnitIds = new Set<string>();

  const pushUnit = (u: PreorderAvailableUnitOption, fallbackProductId: string) => {
    if (!u.unitId || seenUnitIds.has(u.unitId)) return;
    if (u.status !== 'in_stock' && u.unitId !== reservedUid) return;
    seenUnitIds.add(u.unitId);
    out.push({
      ...u,
      productId: u.productId || fallbackProductId,
    });
  };

  // Явно зарезервированный в БД экземпляр под этот предзаказ всегда идёт первым
  if (params.reservedUnit && reservedUid && params.reservedUnit.unitId === reservedUid) {
    pushUnit(params.reservedUnit, params.reservedUnit.productId || primaryPid);
  }

  const isProductSpecCompatible = (
    prod: PreorderUnitCandidateProduct,
    isDirectProduct: boolean,
  ): boolean => {
    if (!targetIsAccessory && prod.trackSerial === false) return false;
    if (isAccessoryOrSparePartName(prod.name) !== targetIsAccessory) return false;

    const prodIsUsed = isUsedConditionMarker(prod.condition) || isUsedConditionMarker(prod.name);
    if (prodIsUsed !== targetIsUsed) return false;

    const prodStorage =
      normalizeMemoryLabel(prod.memory) ||
      normalizeMemoryLabel(extractStorageFromText(prod.name));
    if (targetStorage) {
      if (prodStorage) {
        if (prodStorage !== targetStorage) return false;
      } else if (!isDirectProduct) {
        return false;
      }
    } else if (prodStorage && !isDirectProduct) {
      return false;
    }

    const prodColor = (String(prod.color ?? '').trim() || extractColorFromText(prod.name)).trim();
    if (targetColor) {
      if (prodColor) {
        const sameColor =
          prodColor.toLowerCase() === targetColor.toLowerCase() ||
          areColorsEquivalent(targetColor, prodColor);
        if (!sameColor) return false;
      } else if (!isDirectProduct) {
        return false;
      }
    }

    return true;
  };

  // 1. Сначала проверяем прямо привязанный product_id (если его характеристики не противоречат чипсам предзаказа)
  if (primaryPid) {
    const directProd = catalogProducts.find((p) => p.id === primaryPid);
    if (directProd && isProductSpecCompatible(directProd, true)) {
      for (const u of directProd.units) {
        pushUnit(u, directProd.id);
      }
    }
  }

  // 2. Кросс-вариантный поиск по серийным моделям с тем же семейством/модификатором (Pro/Max/Ultra), памятью и билингвальным цветом
  if (targetTitle.length >= 2 && catalogProducts.length > 0) {
    const matchedModels = targetIsAccessory
      ? catalogProducts.filter(
          (p) =>
            p.name.trim().replace(/\s+/g, ' ').toLowerCase() ===
            targetTitle.replace(/\s+/g, ' ').toLowerCase(),
        )
      : findMatchingSerializedDeviceProducts(
          {
            tac: '',
            source: 'builtin',
            brand: inferBrandFromModelName(targetTitle) || 'Apple',
            model: targetTitle,
            storage: targetStorage || undefined,
            color: targetColor || undefined,
          },
          catalogProducts,
        );

    for (const candProd of matchedModels) {
      if (candProd.id === primaryPid) continue;
      if (!isProductSpecCompatible(candProd, false)) continue;
      for (const u of candProd.units) {
        pushUnit(u, candProd.id);
      }
    }
  }

  return out;
}

/**
 * Мгновенный подбор конкретного экземпляра предзаказа по скану штрихкода коробки
 * (IMEI, IMEI 2, Apple S+Serial, русская раскладка ЙЦУКЕН и защита от 32-значного eSIM EID).
 */
export function findMatchingPreorderUnitByScan(
  units: readonly PreorderAvailableUnitOption[],
  rawScan: string,
  allowPartial = false,
): PreorderAvailableUnitOption | null {
  const trimmed = rawScan.trim();
  if (!trimmed || units.length === 0) return null;
  if (isEsimEidBarcode(trimmed)) return null;

  const variants = buildLayoutVariants(trimmed);

  // Проход 1: точное эквивалентное совпадение штрихкода (безопасно срабатывает сразу на onChange сканера)
  for (const variant of variants) {
    for (const u of units) {
      const codes = [u.imei, u.imei2 ?? '', u.serialNo].filter(Boolean);
      if (codes.some((code) => areSerialOrImeiCodesEquivalent(variant, code))) {
        return u;
      }
    }
  }

  if (!allowPartial) return null;

  // Проход 2: однозначное совпадение по хвосту от 4 символов (по Enter)
  for (const variant of variants) {
    const serialKey = normalizeSerialComparisonKey(variant);
    const digits = variant.replace(/\D+/g, '');
    if (serialKey.length < 4 && digits.length < 4) continue;

    const hits = units.filter((u) => {
      const codes = [u.imei, u.imei2 ?? '', u.serialNo].filter(Boolean);
      return codes.some((code) => {
        const cKey = normalizeSerialComparisonKey(code);
        const cDigits = code.replace(/\D+/g, '');
        return (
          (serialKey.length >= 4 && cKey.includes(serialKey)) ||
          (digits.length >= 4 && cDigits.includes(digits))
        );
      });
    });

    if (hits.length === 1) {
      return hits[0];
    }
  }

  return null;
}

/**
 * Поиск предзаказа по № ПЗ, ФИО, телефону, модели, зарезервированному/доступному IMEI, IMEI 2, S+Serial
 * с автоматической конвертацией русской раскладки ЙЦУКЕН и защитой от 32-значного EID.
 */
export function matchPreorderQuery(order: PreorderRecord, rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;
  if (isEsimEidBarcode(trimmed)) return false;

  const phone10 = extractPhone10(order.customerPhone) || order.customerPhone.replace(/\D+/g, '');
  const phoneVariants = phone10
    ? phone10.length === 10
      ? [phone10, `7${phone10}`, `8${phone10}`]
      : [phone10]
    : [];

  const allCodes = [
    order.reservedImei,
    order.reservedSerialNo,
    ...order.availableUnits.flatMap((u) => [u.imei, u.imei2 ?? '', u.serialNo]),
  ].filter(Boolean);

  const haystack = [
    order.num,
    order.customerName,
    order.customerPhoneDisplay,
    order.displayModelName,
    order.productName,
    order.specsSummary,
    order.comment,
    ...allCodes,
  ]
    .join(' ')
    .toLowerCase();

  for (const variant of buildLayoutVariants(trimmed)) {
    const qLower = variant.toLowerCase();
    const digits = variant.replace(/\D+/g, '');
    const serialKey = normalizeSerialComparisonKey(variant);

    if (haystack.includes(qLower)) return true;

    if (
      digits.length >= 3 &&
      digits.length <= 11 &&
      phoneVariants.some((pv) => pv.includes(digits))
    ) {
      return true;
    }

    if (serialKey.length >= 4) {
      const codeHit = allCodes.some(
        (code) =>
          areSerialOrImeiCodesEquivalent(variant, code) ||
          normalizeSerialComparisonKey(code).includes(serialKey),
      );
      if (codeHit) return true;
    }

    const tokens = qLower.split(/\s+/).filter(Boolean);
    if (
      tokens.length > 1 &&
      tokens.every((tok) => {
        if (haystack.includes(tok)) return true;
        const tokDigits = tok.replace(/\D+/g, '');
        if (
          tokDigits.length >= 3 &&
          tokDigits.length <= 11 &&
          phoneVariants.some((pv) => pv.includes(tokDigits))
        ) {
          return true;
        }
        return allCodes.some((code) => areSerialOrImeiCodesEquivalent(tok, code));
      })
    ) {
      return true;
    }
  }

  return false;
}

function normalizeDbStatus(raw: unknown): PreorderDbStatusKey {
  const s = String(raw ?? 'waiting').trim().toLowerCase();
  if (s === 'arrived' || s === 'done' || s === 'cancelled') return s;
  return 'waiting';
}

export async function fetchPreorderCatalogModels(
  cashWhId?: string | null,
): Promise<PreorderCatalogModelOption[]> {
  const cols = await resolveAllowedColumns();
  const productSelect = cols.products || SAFE_PRODUCT_COLUMNS;

  const [prodRowsData, stockRowsData] = await Promise.all([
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
    cashWhId
      ? fetchAllPostgrestRows<Record<string, unknown>>(
          (from, to) =>
            supabase
              .from('stock')
              .select('product_id,qty')
              .eq('warehouse_id', cashWhId)
              .gt('qty', 0)
              .order('product_id', { ascending: true })
              .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
          { maxRows: 25_000, context: 'stock' },
        )
      : Promise.resolve([] as Array<Record<string, unknown>>),
  ]);

  const stockByProduct = new Map<string, number>();
  for (const row of stockRowsData) {
    stockByProduct.set(String(row.product_id ?? ''), Number(row.qty ?? 0));
  }

  const out: PreorderCatalogModelOption[] = [];
  for (const raw of prodRowsData) {
    const id = String(raw.id ?? '');
    const name = String(raw.name ?? '').trim();
    if (!id || !name) continue;
    const desc = String(raw.description ?? '');
    if (desc.startsWith('Trade-in по ')) continue;

    out.push({
      id,
      name,
      brand: String(raw.brand ?? ''),
      model: String(raw.model ?? ''),
      memory: String(raw.memory ?? ''),
      color: String(raw.color ?? ''),
      condition: String(raw.condition ?? 'Новый'),
      trackSerial: Boolean(raw.track_serial),
      price: Math.max(0, Number(raw.price ?? 0)),
      availableQty: Math.max(0, stockByProduct.get(id) ?? 0),
    });
  }

  return out;
}

export async function searchCustomersForPreorder(query: string): Promise<CustomerRecord[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const digits = trimmed.replace(/\D+/g, '');
  let builder = supabase
    .from('customers')
    .select('id,name,phone,discount')
    .is('merged_into', null)
    .order('updated_at', { ascending: false })
    .limit(12);

  if (digits.length >= 3) {
    const tail = digits.length > 10 ? digits.slice(-10) : digits;
    builder = builder.ilike('phone', `%${tail}%`);
  } else {
    const safeName = trimmed.replace(/[%_,]/g, '');
    builder = builder.ilike('name', `%${safeName}%`);
  }

  const { data, error } = await builder;
  if (error || !Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => {
    const rawPhone = String(row.phone ?? '');
    return {
      id: String(row.id),
      name: String(row.name ?? 'Без имени'),
      phone: rawPhone ? formatPhoneDisplay(rawPhone) : '',
      discount: Number(row.discount ?? 0),
    };
  });
}

async function resolveOrCreatePreorderCustomer(input: {
  customerId: string | null;
  customerPhone: string;
  customerName: string;
}): Promise<string> {
  const phone10 = extractPhone10(input.customerPhone);
  const cleanName = input.customerName.trim();

  if (input.customerId && input.customerId.trim()) {
    if (cleanName) {
      await supabase
        .from('customers')
        .update({ name: cleanName })
        .eq('id', input.customerId.trim())
        .eq('name', 'Без имени');
    }
    return input.customerId.trim();
  }

  if (phone10.length === 10) {
    const { data: existing } = await supabase
      .from('customers')
      .select('id,name')
      .is('merged_into', null)
      .eq('phone', phone10)
      .limit(1)
      .maybeSingle();

    if (existing) {
      const row = existing as { id: string; name?: string | null };
      if (cleanName && (!row.name || row.name === 'Без имени')) {
        await supabase.from('customers').update({ name: cleanName }).eq('id', row.id);
      }
      return String(row.id);
    }
  }

  const { data: created, error } = await supabase
    .from('customers')
    .insert({
      name: cleanName || 'Покупатель',
      phone: phone10.length === 10 ? phone10 : null,
      source: 'Предзаказ',
    })
    .select('id')
    .single();

  if (error) throw mapBackendError(error, 'customers');
  return String((created as { id: string }).id);
}

export async function fetchPreorders(
  pointId?: string | null,
  cashWhId?: string | null,
): Promise<PreorderRecord[]> {
  let query = supabase
    .from('preorders')
    .select(
      'id,num,point_id,customer_id,product_id,unit_id,price,status,due_date,note,sale_id,cancel_reason,created_at,arrived_at,closed_at',
    )
    .order('created_at', { ascending: false })
    .limit(500);

  if (pointId) {
    query = query.eq('point_id', pointId);
  }

  const { data, error } = await query;
  if (error) throw mapBackendError(error, 'preorders');

  const rawOrders = (data ?? []) as Array<Record<string, unknown>>;
  if (rawOrders.length === 0) return [];

  const customerIds = Array.from(
    new Set(rawOrders.map((r) => String(r.customer_id ?? '')).filter(Boolean)),
  );
  const productIds = Array.from(
    new Set(rawOrders.map((r) => String(r.product_id ?? '')).filter(Boolean)),
  );
  const pointIds = Array.from(
    new Set(
      rawOrders
        .flatMap((r) => {
          const parsedMeta = parsePreorderNote(String(r.note ?? '')).meta;
          return [String(r.point_id ?? ''), String(parsedMeta.pointIdOverride ?? '')];
        })
        .filter(Boolean),
    ),
  );
  const preorderNums = Array.from(
    new Set(rawOrders.map((r) => String(r.num ?? '')).filter(Boolean)),
  );

  const cols = await resolveAllowedColumns();
  const productSelect = cols.products || SAFE_PRODUCT_COLUMNS;
  const unitSelect = cols.units || SAFE_UNIT_COLUMNS;
  const hasActiveOrders = rawOrders.some((r) => {
    const s = normalizeDbStatus(r.status);
    return s === 'waiting' || s === 'arrived';
  });

  const [custRes, prodRes, ptsRes, unitsRes, extraInStockUnitsRes, stockRes, cashRes] =
    await Promise.all([
      customerIds.length > 0
        ? supabase.from('customers').select('id,name,phone').in('id', customerIds)
        : Promise.resolve({ data: [], error: null }),
      productIds.length > 0
        ? supabase.from('products').select(productSelect).in('id', productIds)
        : Promise.resolve({ data: [], error: null }),
      pointIds.length > 0
        ? supabase.from('points').select('id,name').in('id', pointIds)
        : Promise.resolve({ data: [], error: null }),
      productIds.length > 0
        ? supabase
            .from('units')
            .select(unitSelect)
            .in('product_id', productIds)
            .in('status', ['reserved', 'in_stock'])
        : Promise.resolve({ data: [], error: null }),
      hasActiveOrders
        ? (async () => {
            try {
              let q = supabase
                .from('units')
                .select(unitSelect)
                .eq('status', 'in_stock')
                .limit(1000);
              if (cashWhId) {
                q = q.eq('warehouse_id', cashWhId);
              }
              return await q;
            } catch {
              return { data: [], error: null };
            }
          })()
        : Promise.resolve({ data: [], error: null }),
      productIds.length > 0
        ? supabase
            .from('stock')
            .select('product_id,warehouse_id,qty')
            .in('product_id', productIds)
            .gt('qty', 0)
        : Promise.resolve({ data: [], error: null }),
      preorderNums.length > 0
        ? supabase
            .from('cash_ops')
            .select('ref,type,method,amount,created_at')
            .in('ref', preorderNums)
            .in('type', ['prepay', 'refund'])
            .order('created_at', { ascending: true })
        : Promise.resolve({ data: [], error: null }),
    ]);

  const extraUnitRows = (extraInStockUnitsRes.data ?? []) as unknown as Array<
    Record<string, unknown>
  >;
  const missingExtraProdIds = Array.from(
    new Set(
      extraUnitRows
        .map((u) => String(u.product_id ?? ''))
        .filter((pid) => Boolean(pid) && !productIds.includes(pid)),
    ),
  );

  let extraProdRows: Array<Record<string, unknown>> = [];
  if (missingExtraProdIds.length > 0) {
    try {
      const { data: epData } = await supabase
        .from('products')
        .select(productSelect)
        .eq('is_archived', false)
        .in('id', missingExtraProdIds);
      if (Array.isArray(epData)) {
        extraProdRows = epData as unknown as Array<Record<string, unknown>>;
      }
    } catch {
      extraProdRows = [];
    }
  }

  const customerMap = new Map<string, { name: string; phone: string }>();
  for (const c of (custRes.data ?? []) as Array<Record<string, unknown>>) {
    customerMap.set(String(c.id), {
      name: String(c.name ?? 'Покупатель'),
      phone: String(c.phone ?? ''),
    });
  }

  const productMap = new Map<
    string,
    {
      name: string;
      memory: string;
      color: string;
      condition: string;
      trackSerial: boolean;
    }
  >();
  for (const p of [
    ...((prodRes.data ?? []) as unknown as Array<Record<string, unknown>>),
    ...extraProdRows,
  ]) {
    const id = String(p.id ?? '');
    if (!id) continue;
    productMap.set(id, {
      name: String(p.name ?? 'Устройство'),
      memory: String(p.memory ?? ''),
      color: String(p.color ?? ''),
      condition: String(p.condition ?? 'Новый'),
      trackSerial: Boolean(p.track_serial),
    });
  }

  const pointMap = new Map<string, string>();
  for (const pt of (ptsRes.data ?? []) as Array<Record<string, unknown>>) {
    pointMap.set(String(pt.id), String(pt.name ?? 'Точка'));
  }

  const unitsById = new Map<string, PreorderAvailableUnitOption & { productId: string }>();
  const unitsByProduct = new Map<string, PreorderAvailableUnitOption[]>();
  const seenFetchedUnitIds = new Set<string>();
  for (const u of [
    ...((unitsRes.data ?? []) as unknown as Array<Record<string, unknown>>),
    ...extraUnitRows,
  ]) {
    const uid = String(u.id ?? '');
    const pid = String(u.product_id ?? '');
    const whId = String(u.warehouse_id ?? '');
    const st = String(u.status ?? 'in_stock') === 'reserved' ? 'reserved' : 'in_stock';
    if (!uid || !pid || seenFetchedUnitIds.has(uid)) continue;
    seenFetchedUnitIds.add(uid);

    const unitOpt: PreorderAvailableUnitOption = {
      unitId: uid,
      productId: pid,
      imei: String(u.imei ?? ''),
      imei2: u.imei2 ? String(u.imei2) : '',
      serialNo: String(u.serial_no ?? ''),
      status: st,
      warehouseId: whId,
      price: u.price != null && u.price !== '' ? Number(u.price) : null,
    };
    unitsById.set(uid, { ...unitOpt, productId: pid });

    if (!cashWhId || !whId || whId === cashWhId || st === 'reserved') {
      const list = unitsByProduct.get(pid) ?? [];
      list.push(unitOpt);
      unitsByProduct.set(pid, list);
    }
  }

  const candidateCatalogProducts: PreorderUnitCandidateProduct[] = [];
  for (const [candPid, candProd] of productMap.entries()) {
    const prodUnits = unitsByProduct.get(candPid) ?? [];
    if (prodUnits.length === 0) continue;
    candidateCatalogProducts.push({
      id: candPid,
      name: candProd.name,
      memory: candProd.memory,
      color: candProd.color,
      condition: candProd.condition,
      trackSerial: candProd.trackSerial,
      units: prodUnits,
    });
  }

  const stockQtyByProduct = new Map<string, number>();
  for (const s of (stockRes.data ?? []) as Array<Record<string, unknown>>) {
    const pid = String(s.product_id ?? '');
    const whId = String(s.warehouse_id ?? '');
    if (cashWhId && whId !== cashWhId) continue;
    stockQtyByProduct.set(pid, (stockQtyByProduct.get(pid) ?? 0) + Number(s.qty ?? 0));
  }

  const depositSumKopeksByRef = new Map<string, number>();
  const depositMethodByRef = new Map<string, PreorderDepositMethod>();
  for (const op of (cashRes.data ?? []) as Array<Record<string, unknown>>) {
    const ref = String(op.ref ?? '');
    if (!ref) continue;
    const amtKopeks = toKopeks(Number(op.amount ?? 0));
    depositSumKopeksByRef.set(ref, (depositSumKopeksByRef.get(ref) ?? 0) + amtKopeks);
    const m = String(op.method ?? '');
    if (op.type === 'prepay' && (m === 'cash' || m === 'card' || m === 'sbp')) {
      depositMethodByRef.set(ref, m);
    }
  }

  return rawOrders.map((row): PreorderRecord => {
    const id = String(row.id);
    const num = String(row.num ?? '');
    const pid = String(row.product_id ?? '');
    const cid = String(row.customer_id ?? '');
    const rawNote = String(row.note ?? '');
    const { cleanComment, meta } = parsePreorderNote(rawNote);
    const ptId = meta.pointIdOverride
      ? String(meta.pointIdOverride)
      : row.point_id
        ? String(row.point_id)
        : null;
    const unitId = row.unit_id ? String(row.unit_id) : null;

    const cust = customerMap.get(cid);
    const prod = productMap.get(pid);
    const reservedUnit = unitId ? unitsById.get(unitId) : undefined;

    const memory = meta.memory || prod?.memory || '';
    const color = meta.color || prod?.color || '';
    const baseProdName = meta.customModelLabel || prod?.name || 'Устройство';
    const displayModelName = composePreorderModelTitle(baseProdName, memory, color);

    const specsParts = [normalizeMemoryLabel(memory), color.trim()].filter(Boolean);
    const price = Math.max(0, Number(row.price ?? 0));
    const paidKopeks = Math.max(0, depositSumKopeksByRef.get(num) ?? 0);
    const depositPaid = fromKopeks(paidKopeks);
    const remainingAmount = fromKopeks(Math.max(0, toKopeks(price) - paidKopeks));
    const depositMethod = depositMethodByRef.get(num) ?? meta.depositMethod ?? null;

    const dbStatus = normalizeDbStatus(row.status);
    let effectiveStatus: PreorderEffectiveStatusKey = dbStatus;
    if (dbStatus === 'waiting' && meta.fulfilledSaleNum) {
      effectiveStatus = 'done';
    } else if (dbStatus === 'waiting' && meta.manualReady) {
      effectiveStatus = 'arrived';
    }

    const candidateUnits =
      effectiveStatus === 'waiting' || effectiveStatus === 'arrived'
        ? matchCompatibleUnitsForPreorder(
            {
              primaryProductId: pid,
              displayModelName,
              memory,
              color,
              reservedUnitId: unitId,
              reservedUnit: reservedUnit ?? null,
            },
            candidateCatalogProducts,
          )
        : (unitsByProduct.get(pid) ?? []).filter(
            (u) => u.status === 'in_stock' || u.unitId === unitId,
          );

    const rawPhone = cust?.phone ?? '';

    return normalizeApiPreorder({
      id,
      num,
      pointId: ptId,
      pointName: (ptId && pointMap.get(ptId)) || 'Магазин iCase',
      customerId: cid,
      customerName: cust?.name || 'Покупатель',
      customerPhone: rawPhone,
      customerPhoneDisplay: rawPhone ? formatPhoneDisplay(rawPhone) : '—',
      productId: pid,
      productName: prod?.name || displayModelName,
      displayModelName,
      memory: normalizeMemoryLabel(memory),
      color,
      specsSummary: specsParts.join(' · '),
      trackSerial: prod?.trackSerial ?? true,
      unitId,
      reservedImei: reservedUnit?.imei ?? '',
      reservedSerialNo: reservedUnit?.serialNo ?? '',
      availableUnits: candidateUnits,
      availableStockQty: Math.max(
        candidateUnits.length,
        stockQtyByProduct.get(pid) ?? 0,
      ),
      price,
      depositPaid,
      depositMethod,
      remainingAmount,
      dbStatus,
      status: effectiveStatus,
      manualReady: Boolean(meta.manualReady),
      dueDate: row.due_date ? String(row.due_date) : null,
      comment: cleanComment,
      rawNote,
      saleId: row.sale_id ? String(row.sale_id) : meta.fulfilledSaleId ?? null,
      fulfilledSaleNum: meta.fulfilledSaleNum ?? '',
      cancelReason: String(row.cancel_reason ?? ''),
      createdAt: String(row.created_at ?? new Date().toISOString()),
      arrivedAt: row.arrived_at ? String(row.arrived_at) : null,
      closedAt: row.closed_at ? String(row.closed_at) : null,
    });
  });
}

export async function createPreorder(
  input: CreatePreorderInput,
  cashWhId?: string | null,
): Promise<PreorderRecord> {
  const customerId = await resolveOrCreatePreorderCustomer({
    customerId: input.customerId,
    customerPhone: input.customerPhone,
    customerName: input.customerName,
  });

  const priceRub = fromKopeks(Math.max(1, toKopeks(input.price)));
  const depositRub = fromKopeks(
    Math.min(toKopeks(priceRub), Math.max(0, toKopeks(input.deposit))),
  );

  const composedTitle = composePreorderModelTitle(input.modelName, input.memory, input.color);

  const encodedNote = encodePreorderNote(input.comment, {
    memory: normalizeMemoryLabel(input.memory) || undefined,
    color: input.color.trim() || undefined,
    customModelLabel: composedTitle,
    depositMethod: depositRub > 0 ? input.depositMethod : undefined,
  });

  let resolvedProductId: string | null = input.productId ? input.productId.trim() : null;

  // Если товар не выбран явно из каталога, проверяем точное совпадение в products перед вызовом preorder_manual_create
  if (!resolvedProductId) {
    const normalizedLower = composedTitle.toLowerCase();
    const { data: exactProd } = await supabase
      .from('products')
      .select('id,name')
      .eq('is_archived', false)
      .ilike('name', composedTitle.replace(/[%_]/g, ''))
      .limit(5);

    if (Array.isArray(exactProd)) {
      const hit = (exactProd as Array<{ id: string; name?: string }>).find(
        (r) => String(r.name ?? '').trim().replace(/\s+/g, ' ').toLowerCase() === normalizedLower,
      );
      if (hit) {
        resolvedProductId = String(hit.id);
      }
    }
  }

  const basePayload: Record<string, unknown> = {
    point_id: input.pointId || null,
    customer_id: customerId,
    price: priceRub,
    deposit: depositRub,
    method: input.depositMethod,
    due_date: input.dueDate && input.dueDate.trim() ? input.dueDate.trim() : null,
    note: encodedNote || null,
  };

  let createdId = '';

  if (resolvedProductId) {
    const { data, error } = await supabase.rpc('preorder_create', {
      p: {
        ...basePayload,
        product_id: resolvedProductId,
      },
    });
    if (error) throw mapBackendError(error, 'preorder_create');
    createdId = String(data ?? '');
  } else {
    const { data, error } = await supabase.rpc('preorder_manual_create', {
      p: {
        ...basePayload,
        device_name: composedTitle.slice(0, 180),
      },
    });
    if (error) throw mapBackendError(error, 'preorder_manual_create');
    createdId = String(data ?? '');
  }

  const all = await fetchPreorders(input.pointId, cashWhId);
  const found = all.find((o) => o.id === createdId);
  if (found) return found;

  const fallbackAll = await fetchPreorders(null, cashWhId);
  const fallbackFound = fallbackAll.find((o) => o.id === createdId);
  if (fallbackFound) return fallbackFound;

  throw new Error('Предзаказ сохранён, но не удалось загрузить карточку заказа');
}

export async function setPreorderManualReadyStatus(params: {
  preorder: Pick<PreorderRecord, 'id' | 'rawNote' | 'comment'>;
  ready: boolean;
}): Promise<void> {
  const { cleanComment, meta } = parsePreorderNote(params.preorder.rawNote);
  const nextNote = encodePreorderNote(cleanComment, {
    ...meta,
    manualReady: params.ready ? true : undefined,
  });

  const { error } = await supabase.rpc('preorder_update', {
    p_id: params.preorder.id,
    p: { note: nextNote },
  });
  if (error) throw mapBackendError(error, 'preorder_update');
}

export async function updatePreorderOrder(input: UpdatePreorderInput): Promise<void> {
  const { preorder } = input;
  const cleanCustomerName = input.customerName.trim();
  const phone10 = extractPhone10(input.customerPhone);

  // 1. Обновление имени и телефона клиента в таблице customers (при наличии права)
  if (input.canEditClient && preorder.customerId) {
    const prevPhone10 = extractPhone10(preorder.customerPhone);
    const customerPatch: Record<string, unknown> = {};
    if (cleanCustomerName && cleanCustomerName !== preorder.customerName) {
      customerPatch.name = cleanCustomerName;
    }
    if (phone10.length === 10 && phone10 !== prevPhone10) {
      customerPatch.phone = phone10;
    }
    if (Object.keys(customerPatch).length > 0) {
      const { error: custErr } = await supabase
        .from('customers')
        .update(customerPatch)
        .eq('id', preorder.customerId);
      if (custErr) throw mapBackendError(custErr, 'customers');
    }
  }

  // 2. Сборка обновлённого note с сохранением существующих метаданных
  const { meta: prevMeta } = parsePreorderNote(preorder.rawNote);
  const normMem = normalizeMemoryLabel(input.memory);
  const cleanColor = input.color.trim();
  const cleanBaseModel = input.modelName.trim() || preorder.productName || 'Устройство';
  const nextPointId = input.pointId ? String(input.pointId).trim() : null;

  const isManualReady =
    input.status === 'arrived'
      ? preorder.dbStatus === 'arrived'
        ? Boolean(prevMeta.manualReady)
        : true
      : false;

  const nextNote = encodePreorderNote(input.comment, {
    ...prevMeta,
    memory: normMem || undefined,
    color: cleanColor || undefined,
    customModelLabel: cleanBaseModel,
    pointIdOverride: nextPointId || undefined,
    manualReady: isManualReady ? true : undefined,
    depositMethod:
      input.additionalDeposit > 0
        ? input.depositMethod
        : prevMeta.depositMethod ?? preorder.depositMethod ?? undefined,
  });

  const rpcPayload: Record<string, unknown> = {
    due_date: input.dueDate && input.dueDate.trim() ? input.dueDate.trim() : '',
    note: nextNote,
  };

  const nextPrice = fromKopeks(Math.max(1, toKopeks(input.price)));
  const priceChanged = Math.abs(nextPrice - preorder.price) >= 0.01;
  if (input.canEditPrice && priceChanged) {
    rpcPayload.price = nextPrice;
  }

  const { error: updErr } = await supabase.rpc('preorder_update', {
    p_id: preorder.id,
    p: rpcPayload,
  });
  if (updErr) throw mapBackendError(updErr, 'preorder_update');

  // Best-effort обновление point_id напрямую (если политика разрешает; иначе действует pointIdOverride в метаданных)
  if (nextPointId && nextPointId !== preorder.pointId) {
    try {
      await supabase.from('preorders').update({ point_id: nextPointId }).eq('id', preorder.id);
    } catch {
      // RLS на preorders может быть read-only — pointIdOverride уже сохранён через preorder_update
    }
  }

  // 3. Доплата предоплаты через кассовый RPC preorder_pay (если аванс увеличен)
  const extraDeposit = fromKopeks(Math.max(0, toKopeks(input.additionalDeposit)));
  if (extraDeposit > 0) {
    const { error: payErr } = await supabase.rpc('preorder_pay', {
      p_id: preorder.id,
      p_amount: extraDeposit,
      p_method: input.depositMethod,
    });
    if (payErr) throw mapBackendError(payErr, 'preorder_pay');
  }
}

export async function cancelPreorderOrder(input: CancelPreorderInput): Promise<void> {
  const refund = fromKopeks(Math.max(0, toKopeks(input.refundAmount)));
  const { error } = await supabase.rpc('preorder_cancel', {
    p_id: input.preorderId,
    p_refund: refund,
    p_method: input.refundMethod,
    p_reason: input.reason.trim() || 'Отмена предзаказа',
  });
  if (error) throw mapBackendError(error, 'preorder_cancel');
}

export function usePreorders(pointId?: string | null, cashWhId?: string | null) {
  return useQuery({
    queryKey: queryKeys.preorders(pointId, cashWhId),
    queryFn: () => fetchPreorders(pointId, cashWhId),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function usePreorderCatalogModels(cashWhId?: string | null, enabled = true) {
  const queryClient = useQueryClient();
  const queryKey = ['preorderCatalogModels', cashWhId ?? 'any'] as const;
  return useQuery({
    queryKey,
    queryFn: () =>
      withOfflineQueryFallback(queryClient, queryKey, () => fetchPreorderCatalogModels(cashWhId)),
    enabled,
    staleTime: 30_000,
    networkMode: 'offlineFirst',
  });
}

export function usePreorderCustomerSearch(query: string, enabled = true) {
  const queryClient = useQueryClient();
  const trimmed = query.trim();
  const queryKey = queryKeys.preorderSearch(trimmed);
  return useQuery({
    queryKey,
    queryFn: () =>
      withOfflineQueryFallback(queryClient, queryKey, () => searchCustomersForPreorder(trimmed)),
    enabled: enabled && trimmed.length >= 2,
    staleTime: 15_000,
    networkMode: 'offlineFirst',
  });
}

function invalidatePreorderRelatedQueries(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['preorders'] });
  void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
  void queryClient.invalidateQueries({ queryKey: ['stock'] });
  void queryClient.invalidateQueries({ queryKey: ['stockList'] });
  void queryClient.invalidateQueries({ queryKey: ['shift'] });
  void queryClient.invalidateQueries({ queryKey: ['shifts'] });
  void queryClient.invalidateQueries({ queryKey: ['currentShift'] });
  void queryClient.invalidateQueries({ queryKey: ['clients'] });
  void queryClient.invalidateQueries({ queryKey: ['analytics-dashboard-raw'] });
}

export function useCreatePreorder(cashWhId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePreorderInput) => createPreorder(input, cashWhId),
    onSuccess: () => {
      invalidatePreorderRelatedQueries(queryClient);
    },
  });
}

export function useTogglePreorderReady() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: setPreorderManualReadyStatus,
    onSuccess: () => {
      invalidatePreorderRelatedQueries(queryClient);
    },
  });
}

export function useUpdatePreorder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updatePreorderOrder,
    onSuccess: () => {
      invalidatePreorderRelatedQueries(queryClient);
    },
  });
}

export function useCancelPreorder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: cancelPreorderOrder,
    onSuccess: () => {
      invalidatePreorderRelatedQueries(queryClient);
    },
  });
}
