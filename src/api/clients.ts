import { queryKeys } from '../core/workspace/queryKeys';
import { withOfflineQueryFallback } from '../utils/offlineCache';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  extractPhone10,
  formatPhoneDisplay,
  fromKopeks,
  toKopeks,
} from '../utils/format';
import { isOwnerOrAdminUser } from '../auth/permissions';
import { normalizeSerialComparisonKey } from '../services/posSerialPromptConfig';
import {
  areSerialOrImeiCodesEquivalent,
  isEsimEidBarcode,
} from '../utils/barcodeClassifier';
import { buildLayoutVariants } from '../utils/keyboardLayout';
import { fetchAllPostgrestRows, mapBackendError, resolveAllowedColumns, safeFetchAllPostgrestRows, supabase } from './client';
import { parsePreorderNote } from './preorders';

export interface PreorderFoldedCreditEntry {
  id: string;
  num: string;
  customerId: string;
  priceKopeks: number;
  depositPaidKopeks: number;
  directSaleId: string;
  fulfilledSaleId: string;
  fulfilledSaleNum: string;
}

export interface PreorderSaleLookup {
  byDirectSaleId: Map<string, PreorderFoldedCreditEntry>;
  byFulfilledSaleId: Map<string, PreorderFoldedCreditEntry>;
  byFulfilledSaleNum: Map<string, PreorderFoldedCreditEntry>;
  byPreorderNum: Map<string, PreorderFoldedCreditEntry>;
}

const PREORDER_NUM_IN_ITEM_RE = /Предзаказ\s*№\s*(ПЗ-[A-Za-zА-Яа-яЁё0-9-]+)/iu;

export function buildPreorderSaleLookup(
  preordersRows: ReadonlyArray<Record<string, unknown>>,
  cashOpsRows: ReadonlyArray<Record<string, unknown>>,
): PreorderSaleLookup {
  const depositByNum = new Map<string, number>();
  for (const op of cashOpsRows) {
    const ref = String(op.ref ?? '').trim();
    if (!ref) continue;
    const type = String(op.type ?? '');
    if (type !== 'prepay' && type !== 'refund') continue;
    const amtK = toKopeks(Number(op.amount ?? 0));
    depositByNum.set(ref, (depositByNum.get(ref) ?? 0) + amtK);
  }

  const byDirectSaleId = new Map<string, PreorderFoldedCreditEntry>();
  const byFulfilledSaleId = new Map<string, PreorderFoldedCreditEntry>();
  const byFulfilledSaleNum = new Map<string, PreorderFoldedCreditEntry>();
  const byPreorderNum = new Map<string, PreorderFoldedCreditEntry>();

  for (const row of preordersRows) {
    const status = String(row.status ?? 'waiting');
    if (status === 'cancelled') continue;

    const id = String(row.id ?? '').trim();
    const num = String(row.num ?? '').trim();
    const customerId = String(row.customer_id ?? '').trim();
    const priceKopeks = Math.max(0, toKopeks(Number(row.price ?? 0)));
    const depositPaidKopeks = Math.max(0, depositByNum.get(num) ?? 0);
    const directSaleId = row.sale_id ? String(row.sale_id).trim() : '';
    const { meta } = parsePreorderNote(String(row.note ?? ''));
    const fulfilledSaleId = meta.fulfilledSaleId ? String(meta.fulfilledSaleId).trim() : '';
    const fulfilledSaleNum = meta.fulfilledSaleNum ? String(meta.fulfilledSaleNum).trim() : '';

    const entry: PreorderFoldedCreditEntry = {
      id,
      num,
      customerId,
      priceKopeks,
      depositPaidKopeks,
      directSaleId,
      fulfilledSaleId,
      fulfilledSaleNum,
    };

    if (num) byPreorderNum.set(num.toUpperCase(), entry);
    if (directSaleId) byDirectSaleId.set(directSaleId, entry);
    if (fulfilledSaleId) byFulfilledSaleId.set(fulfilledSaleId, entry);
    if (fulfilledSaleNum) byFulfilledSaleNum.set(fulfilledSaleNum.toUpperCase(), entry);
  }

  return {
    byDirectSaleId,
    byFulfilledSaleId,
    byFulfilledSaleNum,
    byPreorderNum,
  };
}

/**
 * Восстанавливает зачтённую предоплату предзаказа, если чек выдачи был проведён через
 * `create_pos_sale_once` (где предоплата сворачивается в `line_discount`/`discount`, оставляя `sales.total = 0 ₽`),
 * и строго исключает двойной учёт для `preorder_sell` (где `sales.total` уже включает `method = 'prepaid'`).
 */
export function resolveSalePreorderFoldedDepositKopeks(params: {
  saleId: string;
  saleNum?: string;
  saleTotalKopeks: number;
  saleDiscountKopeks?: number;
  tradeInKopeks?: number;
  saleItems?: ReadonlyArray<Record<string, unknown>>;
  lookup: PreorderSaleLookup;
}): {
  foldedDepositKopeks: number;
  matchedPreorder: PreorderFoldedCreditEntry | null;
} {
  const {
    saleId,
    saleNum = '',
    saleTotalKopeks,
    saleDiscountKopeks = 0,
    tradeInKopeks = 0,
    saleItems = [],
    lookup,
  } = params;

  const cleanSaleId = saleId.trim();
  const cleanSaleNum = saleNum.trim().toUpperCase();

  let itemMatchedPo: PreorderFoldedCreditEntry | null = null;
  let totalLineDiscountKopeks = 0;
  for (const it of saleItems) {
    totalLineDiscountKopeks += Math.max(0, toKopeks(Number(it.line_discount ?? 0)));
    if (!itemMatchedPo) {
      const m = PREORDER_NUM_IN_ITEM_RE.exec(String(it.name ?? ''));
      if (m && m[1]) {
        itemMatchedPo = lookup.byPreorderNum.get(m[1].toUpperCase()) ?? null;
      }
    }
  }

  const directPo = cleanSaleId ? lookup.byDirectSaleId.get(cleanSaleId) ?? null : null;
  const notePo =
    (cleanSaleId ? lookup.byFulfilledSaleId.get(cleanSaleId) ?? null : null) ||
    (cleanSaleNum ? lookup.byFulfilledSaleNum.get(cleanSaleNum) ?? null : null);

  const po = directPo || notePo || itemMatchedPo;
  if (!po) {
    return { foldedDepositKopeks: 0, matchedPreorder: null };
  }

  const foldedDiscountSumKopeks = totalLineDiscountKopeks + Math.max(0, saleDiscountKopeks);

  // В сценарии RPC `preorder_sell` (directSaleId === saleId) чек создаётся с полной ценой и без свёрнутой скидки
  if (
    directPo &&
    directPo.directSaleId === cleanSaleId &&
    foldedDiscountSumKopeks === 0 &&
    saleTotalKopeks >= po.priceKopeks
  ) {
    return { foldedDepositKopeks: 0, matchedPreorder: po };
  }

  const priceGapKopeks = Math.max(0, po.priceKopeks - saleTotalKopeks - Math.max(0, tradeInKopeks));
  if (po.depositPaidKopeks > 0) {
    // Если в чеке уже учтена полная стоимость предзаказа без свёрнутой скидки — ничего не добавляем
    if (foldedDiscountSumKopeks === 0 && priceGapKopeks === 0 && saleTotalKopeks >= po.depositPaidKopeks) {
      return { foldedDepositKopeks: 0, matchedPreorder: po };
    }
    return { foldedDepositKopeks: po.depositPaidKopeks, matchedPreorder: po };
  }

  if (foldedDiscountSumKopeks > 0 && po.priceKopeks > 0) {
    return {
      foldedDepositKopeks: Math.min(foldedDiscountSumKopeks, po.priceKopeks),
      matchedPreorder: po,
    };
  }

  return {
    foldedDepositKopeks: priceGapKopeks,
    matchedPreorder: po,
  };
}

import {
  canEditClientDiscount,
  canManageClient,
  type ClientFilterSegment,
  type ClientHistoryData,
  type ClientPurchaseItemRecord,
  type ClientPurchaseReceiptRecord,
  type ClientRecord,
  type ClientRepairHistoryRecord,
  type ClientTradeInRecord,
  type ClientWarrantyStatus,
  type RepairStatusKey,
  type StaffProfile,
  type StorePoint,
  type UpsertClientInput,
} from './types';

const CUSTOMER_FULL_COLUMNS =
  'id,name,phone,phone2,email,birthday,source,discount,tags,blacklisted,black_reason,note,point_id,merged_into,created_at,updated_at';
const CUSTOMER_FALLBACK_COLUMNS =
  'id,name,phone,phone2,email,birthday,source,discount,tags,blacklisted,black_reason,note,merged_into,created_at,updated_at';

const SAFE_SALE_ITEM_COLUMNS =
  'id,sale_id,product_id,unit_id,name,kind,serial,qty,price,line_discount,warranty_months,condition,battery_health';
const MINIMAL_SALE_ITEM_COLUMNS =
  'id,sale_id,product_id,name,kind,serial,qty,price,line_discount,warranty_months';

const DEAL_STATUS_META: Record<string, { label: string; color: string }> = {
  open: { label: 'На складе', color: 'blue' },
  sold: { label: 'Продан · к выплате', color: 'orange' },
  paid: { label: 'Выплачено', color: 'teal' },
  done: { label: 'Завершён', color: 'teal' },
  returned: { label: 'Возвращён клиенту', color: 'gray' },
  cancelled: { label: 'Отменён', color: 'gray' },
};

async function safeRows(
  run: () => PromiseLike<{ data: unknown[] | null; error: unknown }>,
): Promise<Array<Record<string, unknown>>> {
  try {
    const { data, error } = await run();
    if (error || !Array.isArray(data)) return [];
    return data as Array<Record<string, unknown>>;
  } catch {
    return [];
  }
}

function addMonthsIso(iso: string, months: number): Date | null {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts) || months <= 0) return null;
  const d = new Date(ts);
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) {
    d.setDate(0);
  }
  d.setHours(23, 59, 59, 999);
  return d;
}

function addDaysIso(iso: string, days: number): Date | null {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts) || days <= 0) return null;
  const d = new Date(ts);
  d.setDate(d.getDate() + days);
  d.setHours(23, 59, 59, 999);
  return d;
}

function normalizeRepairStatus(raw: unknown): RepairStatusKey {
  const s = String(raw ?? 'new');
  if (
    s === 'new' ||
    s === 'diag' ||
    s === 'approve' ||
    s === 'work' ||
    s === 'parts' ||
    s === 'ready' ||
    s === 'done' ||
    s === 'cancel'
  ) {
    return s;
  }
  return 'new';
}

function mapBaseCustomerRow(raw: Record<string, unknown>): Omit<
  ClientRecord,
  | 'purchasesCount'
  | 'repairsCount'
  | 'tradeInCount'
  | 'returnsCount'
  | 'totalPurchasesAmount'
  | 'totalRepairsAmount'
  | 'ltvAmount'
  | 'lastVisitAt'
  | 'deviceCodes'
> {
  const rawPhone = String(raw.phone ?? '').trim();
  const phone10 = extractPhone10(rawPhone) || rawPhone;
  const rawPhone2 = String(raw.phone2 ?? '').trim();
  const phone2Key = extractPhone10(rawPhone2) || rawPhone2;

  const tags = Array.isArray(raw.tags)
    ? (raw.tags as unknown[]).map((t) => String(t).trim()).filter(Boolean)
    : [];

  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? 'Без имени').trim() || 'Без имени',
    phone: phone10,
    phoneDisplay: phone10 ? formatPhoneDisplay(phone10) : '',
    phone2: phone2Key,
    phone2Display: phone2Key ? formatPhoneDisplay(phone2Key) : '',
    email: String(raw.email ?? '').trim(),
    birthday: raw.birthday ? String(raw.birthday).slice(0, 10) : null,
    source: String(raw.source ?? '').trim(),
    discount: Math.max(0, Math.min(100, Number(raw.discount ?? 0) || 0)),
    tags,
    blacklisted: Boolean(raw.blacklisted),
    blackReason: String(raw.black_reason ?? '').trim(),
    note: String(raw.note ?? '').trim(),
    pointId: raw.point_id ? String(raw.point_id) : null,
    createdAt: String(raw.created_at ?? ''),
    updatedAt: String(raw.updated_at ?? raw.created_at ?? ''),
  };
}

export interface ClientSearchMatch {
  matched: boolean;
  matchedCode: string | null;
}

/**
 * Поиск клиента по имени/ФИО (в любом порядке слов),
 * телефону в любом формате (+7 (999) 123-45-67, 89991234567, 999-123, последние 4 цифры)
 * и IMEI / серийному номеру купленных, сданных в ремонт или Trade-In устройств.
 */
export function matchClientQuery(client: ClientRecord, rawQuery: string): ClientSearchMatch {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { matched: true, matchedCode: null };
  }

  // 32-значный EID чипа eSIM никогда не должен матчиться на хвосты телефонов или IMEI
  if (isEsimEidBarcode(trimmed)) {
    return { matched: false, matchedCode: null };
  }

  const phoneKeys = [extractPhone10(client.phone) || client.phone.replace(/\D+/g, '')];
  if (client.phone2) {
    phoneKeys.push(extractPhone10(client.phone2) || client.phone2.replace(/\D+/g, ''));
  }
  const validPhoneVariants = phoneKeys
    .filter(Boolean)
    .flatMap((p) => (p.length === 10 ? [p, `7${p}`, `8${p}`] : [p]));

  const textHaystack = [
    client.name,
    client.email,
    client.note,
    client.source,
    client.tags.join(' '),
    client.phoneDisplay,
    client.phone2Display,
  ]
    .join(' ')
    .toLowerCase();

  const queryVariants = buildLayoutVariants(trimmed);

  for (const qVariant of queryVariants) {
    const qLower = qVariant.toLowerCase();
    const qDigits = qVariant.replace(/\D+/g, '');
    const qAlnumUpper = qVariant.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const qSerialKey = normalizeSerialComparisonKey(qVariant);
    const isPhoneOrDigitsOnly = /^[+\d\s().\-]+$/.test(qVariant);

    // 1. Точный (включая коробочный S+Serial / 1P MPN / IMEI2) и частичный поиск по кодам устройств клиента
    if (qSerialKey.length >= 4 || qAlnumUpper.length >= 4 || qDigits.length >= 5) {
      for (const code of client.deviceCodes) {
        if (areSerialOrImeiCodesEquivalent(qVariant, code)) {
          return { matched: true, matchedCode: code };
        }
        const codeCleanUpper = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        const codeSerialKey = normalizeSerialComparisonKey(code);
        const codeDigits = code.replace(/\D+/g, '');
        if (
          (qDigits.length >= 5 && codeDigits.includes(qDigits)) ||
          (!isPhoneOrDigitsOnly &&
            ((qSerialKey.length >= 4 &&
              (codeCleanUpper.includes(qSerialKey) || codeSerialKey.includes(qSerialKey))) ||
              (qAlnumUpper.length >= 4 && codeCleanUpper.includes(qAlnumUpper))))
        ) {
          return { matched: true, matchedCode: code };
        }
      }
    }

    // 2. Поиск по телефону в любом формате (+7..., 8..., скобки, дефисы, без префикса)
    if (isPhoneOrDigitsOnly && qDigits.length >= 3) {
      if (qDigits.length <= 11 && validPhoneVariants.some((variant) => variant.includes(qDigits))) {
        return { matched: true, matchedCode: null };
      }
      if (qDigits.length >= 4) {
        for (const code of client.deviceCodes) {
          if (code.replace(/\D+/g, '').includes(qDigits)) {
            return { matched: true, matchedCode: code };
          }
        }
      }
      continue;
    }

    // 3. Полнотекстовый поиск по ФИО, заметке, email, источнику, тегам + смешанный запрос («Иван 4567» / «Bdfy SDX3FRDHNN73F»)
    const tokens = qLower.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;

    let matchedDeviceCode: string | null = null;
    const allTokensMatch = tokens.every((token) => {
      if (textHaystack.includes(token)) return true;
      const tokenDigits = token.replace(/\D+/g, '');
      if (
        tokenDigits.length >= 3 &&
        tokenDigits.length <= 11 &&
        validPhoneVariants.some((variant) => variant.includes(tokenDigits))
      ) {
        return true;
      }
      const tokenSerialKey = normalizeSerialComparisonKey(token);
      const tokenAlnum = token.replace(/[^a-z0-9]/gi, '').toUpperCase();
      if (tokenSerialKey.length >= 4 || tokenAlnum.length >= 4) {
        const hit = client.deviceCodes.find((c) => {
          if (areSerialOrImeiCodesEquivalent(token, c)) return true;
          const cUpper = c.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
          const cKey = normalizeSerialComparisonKey(c);
          return (
            (tokenSerialKey.length >= 4 &&
              (cUpper.includes(tokenSerialKey) || cKey.includes(tokenSerialKey))) ||
            (tokenAlnum.length >= 4 && cUpper.includes(tokenAlnum))
          );
        });
        if (hit) {
          matchedDeviceCode = hit;
          return true;
        }
      }
      return false;
    });

    if (allTokensMatch) {
      return {
        matched: true,
        matchedCode: matchedDeviceCode,
      };
    }
  }

  return { matched: false, matchedCode: null };
}

export async function fetchClientsList(): Promise<ClientRecord[]> {
  let customerRows: Array<Record<string, unknown>>;
  try {
    customerRows = await fetchAllPostgrestRows<Record<string, unknown>>(
      (from, to) =>
        supabase
          .from('customers')
          .select(CUSTOMER_FULL_COLUMNS)
          .is('merged_into', null)
          .order('updated_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
      { maxRows: 25_000, context: 'customers' },
    );
  } catch {
    customerRows = await fetchAllPostgrestRows<Record<string, unknown>>(
      (from, to) =>
        supabase
          .from('customers')
          .select(CUSTOMER_FALLBACK_COLUMNS)
          .is('merged_into', null)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
      { maxRows: 25_000, context: 'customers' },
    );
  }
  if (customerRows.length === 0) return [];

  // Параллельно загружаем сводную статистику, предзаказы и индекс IMEI с чанковой пагинацией >1000 строк
  const [salesRows, saleItemsRows, returnsRows, repairsRows, dealsRows, preordersRows, preorderCashRows] = await Promise.all([
    (async () => {
      try {
        return await fetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
          supabase
            .from('sales')
            .select('id,num,customer_id,status,discount,total,tradein_device,tradein_imei,tradein_amount,created_at')
            .not('customer_id', 'is', null)
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        );
      } catch {
        return safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
          supabase
            .from('sales')
            .select('id,customer_id,total,tradein_device,tradein_imei,tradein_amount,created_at')
            .not('customer_id', 'is', null)
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        );
      }
    })(),
    (async () => {
      try {
        return await fetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
          supabase
            .from('sale_items')
            .select('sale_id,unit_id,serial,name,line_discount')
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        );
      } catch {
        return safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
          supabase
            .from('sale_items')
            .select('sale_id,serial')
            .not('serial', 'is', null)
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
        );
      }
    })(),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('returns')
        .select('id,sale_id,customer_id,amount')
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('repairs')
        .select('id,customer_id,imei,status,final_price,created_at')
        .not('customer_id', 'is', null)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('buy_deals')
        .select('id,customer_id,imei,created_at')
        .not('customer_id', 'is', null)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('preorders')
        .select('id,num,customer_id,price,status,sale_id,note,created_at')
        .neq('status', 'cancelled')
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
    safeFetchAllPostgrestRows<Record<string, unknown>>((from, to) =>
      supabase
        .from('cash_ops')
        .select('id,ref,type,amount')
        .in('type', ['prepay', 'refund'])
        .not('ref', 'is', null)
        .order('id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ),
  ]);

  const preorderLookup = buildPreorderSaleLookup(preordersRows, preorderCashRows);
  const saleItemsBySaleId = new Map<string, Array<Record<string, unknown>>>();
  for (const item of saleItemsRows) {
    const sid = String(item.sale_id ?? '');
    if (!sid) continue;
    const arr = saleItemsBySaleId.get(sid) ?? [];
    arr.push(item);
    saleItemsBySaleId.set(sid, arr);
  }

  interface AggBucket {
    purchasesCount: number;
    repairsCount: number;
    tradeInCount: number;
    returnsCount: number;
    salesKopeks: number;
    returnsKopeks: number;
    repairsKopeks: number;
    lastVisitAt: string;
    codes: Set<string>;
  }

  const buckets = new Map<string, AggBucket>();
  const ensureBucket = (cid: string): AggBucket => {
    let b = buckets.get(cid);
    if (!b) {
      b = {
        purchasesCount: 0,
        repairsCount: 0,
        tradeInCount: 0,
        returnsCount: 0,
        salesKopeks: 0,
        returnsKopeks: 0,
        repairsKopeks: 0,
        lastVisitAt: '',
        codes: new Set<string>(),
      };
      buckets.set(cid, b);
    }
    return b;
  };

  const bumpDate = (b: AggBucket, iso: string) => {
    if (iso && (!b.lastVisitAt || iso > b.lastVisitAt)) {
      b.lastVisitAt = iso;
    }
  };

  const saleToCustomer = new Map<string, string>();
  for (const s of salesRows) {
    const sid = String(s.id ?? '');
    const cid = s.customer_id ? String(s.customer_id) : '';
    if (!sid || !cid) continue;
    saleToCustomer.set(sid, cid);
    const b = ensureBucket(cid);
    const saleStatus = String(s.status ?? 'done');
    if (saleStatus !== 'returned') {
      b.purchasesCount += 1;
    }
    const rawSaleTotalK = toKopeks(Number(s.total ?? 0));
    const { foldedDepositKopeks } = resolveSalePreorderFoldedDepositKopeks({
      saleId: sid,
      saleNum: String(s.num ?? ''),
      saleTotalKopeks: rawSaleTotalK,
      saleDiscountKopeks: toKopeks(Number(s.discount ?? 0)),
      tradeInKopeks: toKopeks(Number(s.tradein_amount ?? 0)),
      saleItems: saleItemsBySaleId.get(sid) ?? [],
      lookup: preorderLookup,
    });
    b.salesKopeks += rawSaleTotalK + foldedDepositKopeks;
    const tiDevice = String(s.tradein_device ?? '').trim();
    const tiImei = String(s.tradein_imei ?? '').trim();
    const tiAmt = Number(s.tradein_amount ?? 0);
    if (tiDevice || tiAmt > 0) {
      b.tradeInCount += 1;
    }
    if (tiImei) {
      b.codes.add(tiImei);
    }
    bumpDate(b, String(s.created_at ?? ''));
  }

  const soldUnitToCustomer = new Map<string, string>();
  for (const item of saleItemsRows) {
    const sid = String(item.sale_id ?? '');
    const cid = saleToCustomer.get(sid);
    if (!cid) continue;
    const serial = String(item.serial ?? '').trim();
    if (serial) {
      ensureBucket(cid).codes.add(serial);
    }
    const uid = item.unit_id ? String(item.unit_id).trim() : '';
    if (uid) {
      soldUnitToCustomer.set(uid, cid);
    }
  }

  // Обогащаем коды устройств клиента вторым IMEI (eSIM/Dual-SIM) и S/N из таблицы units
  if (soldUnitToCustomer.size > 0) {
    try {
      const allowedCols = await resolveAllowedColumns();
      const unitCols = allowedCols.units?.includes('imei2')
        ? 'id,imei,imei2,serial_no'
        : 'id,imei,serial_no';
      const soldUnitIds = Array.from(soldUnitToCustomer.keys());
      const CHUNK_SIZE = 400;
      const chunks: string[][] = [];
      for (let i = 0; i < soldUnitIds.length; i += CHUNK_SIZE) {
        chunks.push(soldUnitIds.slice(i, i + CHUNK_SIZE));
      }
      const unitChunks = await Promise.all(
        chunks.map((chunk) =>
          safeRows(() => supabase.from('units').select(unitCols).in('id', chunk)),
        ),
      );
      for (const rowsChunk of unitChunks) {
        for (const u of rowsChunk) {
          const uid = String(u.id ?? '').trim();
          const cid = soldUnitToCustomer.get(uid);
          if (!cid) continue;
          const bucket = ensureBucket(cid);
          const imei1 = String(u.imei ?? '').trim();
          const imei2 = String(u.imei2 ?? '').trim();
          const sn = String(u.serial_no ?? '').trim();
          if (imei1) bucket.codes.add(imei1);
          if (imei2) bucket.codes.add(imei2);
          if (sn) bucket.codes.add(sn);
        }
      }
    } catch {
      // В оффлайн-режиме или при ограниченной схеме остаются основные коды из sale_items.serial
    }
  }

  for (const ret of returnsRows) {
    const sid = ret.sale_id ? String(ret.sale_id) : '';
    const cid =
      (ret.customer_id ? String(ret.customer_id) : '') || (sid ? saleToCustomer.get(sid) ?? '' : '');
    if (!cid) continue;
    const b = ensureBucket(cid);
    b.returnsCount += 1;
    b.returnsKopeks += toKopeks(Number(ret.amount ?? 0));
  }

  for (const rep of repairsRows) {
    const cid = rep.customer_id ? String(rep.customer_id) : '';
    if (!cid) continue;
    const b = ensureBucket(cid);
    b.repairsCount += 1;
    const st = String(rep.status ?? '');
    if (st === 'done' || st === 'cancel') {
      b.repairsKopeks += toKopeks(Number(rep.final_price ?? 0));
    }
    const imei = String(rep.imei ?? '').trim();
    if (imei) {
      b.codes.add(imei);
    }
    bumpDate(b, String(rep.created_at ?? ''));
  }

  for (const deal of dealsRows) {
    const cid = deal.customer_id ? String(deal.customer_id) : '';
    if (!cid) continue;
    const b = ensureBucket(cid);
    b.tradeInCount += 1;
    const imei = String(deal.imei ?? '').trim();
    if (imei) {
      b.codes.add(imei);
    }
    bumpDate(b, String(deal.created_at ?? ''));
  }

  const mapped: ClientRecord[] = customerRows.map((row) => {
    const base = mapBaseCustomerRow(row);
    const b = buckets.get(base.id);
    const netPurchasesKopeks = b ? Math.max(0, b.salesKopeks - b.returnsKopeks) : 0;
    const repairsKopeks = b ? Math.max(0, b.repairsKopeks) : 0;
    const lastVisitAt = (b && b.lastVisitAt) || base.updatedAt || base.createdAt;

    return {
      ...base,
      purchasesCount: b?.purchasesCount ?? 0,
      repairsCount: b?.repairsCount ?? 0,
      tradeInCount: b?.tradeInCount ?? 0,
      returnsCount: b?.returnsCount ?? 0,
      totalPurchasesAmount: fromKopeks(netPurchasesKopeks),
      totalRepairsAmount: fromKopeks(repairsKopeks),
      ltvAmount: fromKopeks(netPurchasesKopeks + repairsKopeks),
      lastVisitAt,
      deviceCodes: b ? Array.from(b.codes) : [],
    };
  });

  mapped.sort((a, b) => String(b.lastVisitAt).localeCompare(String(a.lastVisitAt)));
  return mapped;
}

export async function fetchClientHistory(clientId: string): Promise<ClientHistoryData> {
  if (!clientId) {
    return {
      bonusBalance: 0,
      activeWarrantiesCount: 0,
      purchases: [],
      repairs: [],
      tradeIns: [],
    };
  }

  const colsPromise = resolveAllowedColumns();

  const [settingsRes, bonusRes, salesRows, repairsRows, dealsRows, preordersRows, allowedCols] =
    await Promise.all([
      supabase
        .from('settings')
        .select('device_warranty_months,repair_warranty_days')
        .limit(1)
        .maybeSingle()
        .then(
          (r) => r.data as Record<string, unknown> | null,
          () => null,
        ),
      supabase
        .rpc('bonus_balance', { p_customer: clientId })
        .then(
          (r) => (!r.error && r.data != null ? Number(r.data) || 0 : 0),
          () => 0,
        ),
      safeRows(() =>
        supabase
          .from('sales')
          .select(
            'id,num,customer_id,status,subtotal,discount,tradein_device,tradein_imei,tradein_amount,total,created_at',
          )
          .eq('customer_id', clientId)
          .order('created_at', { ascending: false })
          .limit(500),
      ),
      safeRows(() =>
        supabase
          .from('repairs')
          .select(
            'id,num,customer_id,device,imei,problem,diagnosis,status,estimate,final_price,warranty_days,closed_at,ready_at,created_at',
          )
          .eq('customer_id', clientId)
          .order('created_at', { ascending: false })
          .limit(500),
      ),
      safeRows(() =>
        supabase
          .from('buy_deals')
          .select(
            'id,num,kind,customer_id,device,imei,amount,price,status,note,created_at',
          )
          .eq('customer_id', clientId)
          .order('created_at', { ascending: false })
          .limit(300),
      ),
      safeRows(() =>
        supabase
          .from('preorders')
          .select('id,num,customer_id,price,status,sale_id,note,created_at')
          .eq('customer_id', clientId)
          .neq('status', 'cancelled')
          .limit(300),
      ),
      colsPromise,
    ]);

  const clientPoNums = Array.from(
    new Set(preordersRows.map((p) => String(p.num ?? '').trim()).filter(Boolean)),
  );
  const clientPoCashRows =
    clientPoNums.length > 0
      ? await safeRows(() =>
          supabase
            .from('cash_ops')
            .select('id,ref,type,amount')
            .in('ref', clientPoNums)
            .in('type', ['prepay', 'refund']),
        )
      : [];
  const clientPreorderLookup = buildPreorderSaleLookup(preordersRows, clientPoCashRows);

  const defaultDeviceWarrantyMonths = Math.max(
    0,
    Number(settingsRes?.device_warranty_months ?? 0) || 0,
  );
  const defaultRepairWarrantyDays = Math.max(
    0,
    Number(settingsRes?.repair_warranty_days ?? 90) || 0,
  );

  const saleIds = salesRows.map((s) => String(s.id ?? '')).filter(Boolean);

  let saleItemsRows: Array<Record<string, unknown>> = [];
  let returnsRows: Array<Record<string, unknown>> = [];
  let returnItemsRows: Array<Record<string, unknown>> = [];
  const unitSerialFallback = new Map<string, string>();

  if (saleIds.length > 0) {
    const preferredItemCols = allowedCols.sale_items || SAFE_SALE_ITEM_COLUMNS;
    const [fetchedItems, fetchedReturns] = await Promise.all([
      safeRows(async () => {
        const first = await supabase
          .from('sale_items')
          .select(preferredItemCols)
          .in('sale_id', saleIds)
          .order('id', { ascending: true });
        if (!first.error) return first;
        return supabase
          .from('sale_items')
          .select(MINIMAL_SALE_ITEM_COLUMNS)
          .in('sale_id', saleIds)
          .order('id', { ascending: true });
      }),
      safeRows(() =>
        supabase.from('returns').select('id,sale_id,amount').in('sale_id', saleIds),
      ),
    ]);

    saleItemsRows = fetchedItems;
    returnsRows = fetchedReturns;

    const returnIds = returnsRows.map((r) => String(r.id ?? '')).filter(Boolean);
    const missingSerialUnitIds = Array.from(
      new Set(
        saleItemsRows
          .filter((i) => !String(i.serial ?? '').trim() && i.unit_id)
          .map((i) => String(i.unit_id)),
      ),
    );

    const [fetchedReturnItems, fetchedUnits] = await Promise.all([
      returnIds.length > 0
        ? safeRows(() =>
            supabase
              .from('return_items')
              .select('return_id,sale_item_id,qty')
              .in('return_id', returnIds),
          )
        : Promise.resolve([]),
      missingSerialUnitIds.length > 0
        ? safeRows(() =>
            supabase
              .from('units')
              .select(
                allowedCols.units?.includes('imei2')
                  ? 'id,imei,imei2,serial_no'
                  : 'id,imei,serial_no',
              )
              .in('id', missingSerialUnitIds),
          )
        : Promise.resolve([]),
    ]);

    returnItemsRows = fetchedReturnItems;
    for (const u of fetchedUnits) {
      const uid = String(u.id ?? '');
      const code = String(u.imei || u.imei2 || u.serial_no || '').trim();
      if (uid && code) unitSerialFallback.set(uid, code);
    }
  }

  const returnedAmountBySale = new Map<string, number>();
  for (const r of returnsRows) {
    const sid = String(r.sale_id ?? '');
    if (!sid) continue;
    returnedAmountBySale.set(
      sid,
      (returnedAmountBySale.get(sid) ?? 0) + toKopeks(Number(r.amount ?? 0)),
    );
  }

  const returnedQtyByItem = new Map<number, number>();
  for (const ri of returnItemsRows) {
    const itemId = Number(ri.sale_item_id ?? 0);
    if (!itemId) continue;
    returnedQtyByItem.set(itemId, (returnedQtyByItem.get(itemId) ?? 0) + Number(ri.qty ?? 0));
  }

  const itemsBySale = new Map<string, Array<Record<string, unknown>>>();
  for (const row of saleItemsRows) {
    const sid = String(row.sale_id ?? '');
    if (!sid) continue;
    const list = itemsBySale.get(sid) ?? [];
    list.push(row);
    itemsBySale.set(sid, list);
  }

  const nowMs = Date.now();
  let activeWarrantiesCount = 0;

  const purchases: ClientPurchaseReceiptRecord[] = salesRows.map((s) => {
    const saleId = String(s.id ?? '');
    const saleNum = String(s.num ?? 'Чек');
    const soldAt = String(s.created_at ?? '');
    const statusRaw = String(s.status ?? 'done');
    const saleStatus: 'done' | 'partial' | 'returned' =
      statusRaw === 'returned' ? 'returned' : statusRaw === 'partial' ? 'partial' : 'done';

    const rawItems = itemsBySale.get(saleId) ?? [];
    const rawSaleTotalKopeks = toKopeks(Number(s.total ?? 0));
    const rawSaleSubtotalKopeks = toKopeks(Number(s.subtotal ?? 0));
    const rawSaleDiscountKopeks = toKopeks(Number(s.discount ?? 0));
    const rawTradeInKopeks = toKopeks(Number(s.tradein_amount ?? 0));
    const { foldedDepositKopeks, matchedPreorder } = resolveSalePreorderFoldedDepositKopeks({
      saleId,
      saleNum,
      saleTotalKopeks: rawSaleTotalKopeks,
      saleDiscountKopeks: rawSaleDiscountKopeks,
      tradeInKopeks: rawTradeInKopeks,
      saleItems: rawItems,
      lookup: clientPreorderLookup,
    });
    let remainingFoldedItemCreditK = foldedDepositKopeks;

    const items: ClientPurchaseItemRecord[] = rawItems.map((it, idx) => {
      const itemId = Number(it.id ?? 0);
      const unitId = it.unit_id ? String(it.unit_id) : null;
      const serial =
        String(it.serial ?? '').trim() || (unitId ? unitSerialFallback.get(unitId) ?? '' : '');
      const qty = Math.max(1, Number(it.qty ?? 1));
      const returnedQty = Math.min(qty, returnedQtyByItem.get(itemId) ?? 0);
      const rawPrice = Number(it.price ?? 0);
      const rawLineDiscount = Number(it.line_discount ?? 0);
      const rawLineDiscountK = Math.max(0, toKopeks(rawLineDiscount));
      const itemNameStr = String(it.name ?? 'Позиция');
      const isPreorderLine =
        remainingFoldedItemCreditK > 0 &&
        (rawItems.length === 1 ||
          PREORDER_NUM_IN_ITEM_RE.test(itemNameStr) ||
          (matchedPreorder !== null && idx === 0));

      let restoredLineCreditK = 0;
      if (isPreorderLine && remainingFoldedItemCreditK > 0) {
        restoredLineCreditK = remainingFoldedItemCreditK;
        remainingFoldedItemCreditK = 0;
      }

      const effectiveLineDiscountK = Math.max(0, rawLineDiscountK - restoredLineCreditK);
      const rawGrossK = toKopeks(rawPrice) * qty;
      const effectiveGrossK =
        restoredLineCreditK > 0 && rawGrossK < restoredLineCreditK
          ? rawGrossK + restoredLineCreditK
          : rawGrossK;
      const price = qty > 0 ? fromKopeks(Math.round(effectiveGrossK / qty)) : rawPrice;
      const lineDiscount = fromKopeks(effectiveLineDiscountK);
      const netAmount = fromKopeks(Math.max(0, effectiveGrossK - effectiveLineDiscountK));

      const rawWarranty = Number(it.warranty_months ?? 0) || 0;
      const warrantyMonths =
        rawWarranty > 0 ? rawWarranty : serial ? defaultDeviceWarrantyMonths : 0;

      let warrantyUntil: string | null = null;
      let warrantyStatus: ClientWarrantyStatus = 'none';

      if (saleStatus === 'returned' || returnedQty >= qty) {
        warrantyStatus = 'returned';
      } else if (warrantyMonths > 0) {
        const expDate = addMonthsIso(soldAt, warrantyMonths);
        if (expDate) {
          warrantyUntil = expDate.toISOString();
          if (expDate.getTime() >= nowMs) {
            warrantyStatus = 'active';
            activeWarrantiesCount += 1;
          } else {
            warrantyStatus = 'expired';
          }
        }
      }

      return {
        id: itemId,
        saleId,
        saleNum,
        soldAt,
        productId: it.product_id ? String(it.product_id) : null,
        unitId,
        name: String(it.name ?? 'Позиция'),
        serial,
        qty,
        returnedQty,
        price,
        lineDiscount,
        netAmount,
        condition: String(it.condition ?? '').trim(),
        batteryHealth:
          it.battery_health != null && it.battery_health !== ''
            ? Number(it.battery_health)
            : null,
        warrantyMonths,
        warrantyUntil,
        warrantyStatus,
      };
    });

    return {
      id: saleId,
      num: saleNum,
      createdAt: soldAt,
      status: saleStatus,
      subtotal: fromKopeks(rawSaleSubtotalKopeks + foldedDepositKopeks),
      discount: fromKopeks(Math.max(0, rawSaleDiscountKopeks)),
      tradeInDevice: String(s.tradein_device ?? '').trim(),
      tradeInImei: String(s.tradein_imei ?? '').trim(),
      tradeInAmount: Number(s.tradein_amount ?? 0),
      total: fromKopeks(rawSaleTotalKopeks + foldedDepositKopeks),
      returnedAmount: fromKopeks(returnedAmountBySale.get(saleId) ?? 0),
      items,
    };
  });

  const repairs: ClientRepairHistoryRecord[] = repairsRows.map((r) => {
    const status = normalizeRepairStatus(r.status);
    const estimate = Number(r.estimate ?? 0);
    const finalPrice = Number(r.final_price ?? 0);
    const displayAmount =
      status === 'done' || finalPrice > 0 ? finalPrice : estimate;
    const warrantyDays =
      r.warranty_days != null ? Number(r.warranty_days) || 0 : defaultRepairWarrantyDays;
    const closedAt = r.closed_at
      ? String(r.closed_at)
      : r.ready_at
        ? String(r.ready_at)
        : null;

    let warrantyUntil: string | null = null;
    let warrantyActive = false;
    if (status === 'done' && warrantyDays > 0) {
      const anchor = closedAt || String(r.created_at ?? '');
      const exp = addDaysIso(anchor, warrantyDays);
      if (exp) {
        warrantyUntil = exp.toISOString();
        warrantyActive = exp.getTime() >= nowMs;
        if (warrantyActive) {
          activeWarrantiesCount += 1;
        }
      }
    }

    return {
      id: String(r.id ?? ''),
      num: String(r.num ?? 'Р-?'),
      createdAt: String(r.created_at ?? ''),
      closedAt,
      device: String(r.device ?? 'Устройство'),
      imei: String(r.imei ?? '').trim(),
      problem: String(r.problem ?? ''),
      diagnosis: String(r.diagnosis ?? '').trim(),
      status,
      estimate,
      finalPrice,
      displayAmount,
      warrantyDays,
      warrantyUntil,
      warrantyActive,
    };
  });

  const tradeIns: ClientTradeInRecord[] = [];

  for (const s of salesRows) {
    const device = String(s.tradein_device ?? '').trim();
    const amount = Number(s.tradein_amount ?? 0);
    if (!device && amount <= 0) continue;
    tradeIns.push({
      id: `sale-ti:${String(s.id ?? '')}`,
      sourceKind: 'pos_tradein',
      refNum: String(s.num ?? 'Чек'),
      createdAt: String(s.created_at ?? ''),
      device: device || 'Устройство по Trade-In',
      imei: String(s.tradein_imei ?? '').trim(),
      amount,
      salePrice: null,
      statusLabel: 'Зачёт в чеке',
      statusColor: 'teal',
      note: `Сдано при покупке по чеку ${String(s.num ?? '')}`,
    });
  }

  for (const d of dealsRows) {
    const kind = String(d.kind ?? 'buyout') === 'commission' ? 'commission' : 'buyout';
    const rawStatus = String(d.status ?? 'open');
    const statusMeta = DEAL_STATUS_META[rawStatus] ?? { label: rawStatus, color: 'gray' };
    tradeIns.push({
      id: `deal:${String(d.id ?? '')}`,
      sourceKind: kind,
      refNum: String(d.num ?? 'Договор'),
      createdAt: String(d.created_at ?? ''),
      device: String(d.device ?? 'Устройство'),
      imei: String(d.imei ?? '').trim(),
      amount: Number(d.amount ?? 0),
      salePrice: d.price != null ? Number(d.price) : null,
      statusLabel:
        kind === 'buyout' && rawStatus === 'open' ? 'Выкуплен, на складе' : statusMeta.label,
      statusColor: statusMeta.color,
      note: String(d.note ?? '').trim(),
    });
  }

  tradeIns.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  return {
    bonusBalance: bonusRes,
    activeWarrantiesCount,
    purchases,
    repairs,
    tradeIns,
  };
}

async function assertUniqueCustomerPhone(phone10: string, excludeId?: string): Promise<void> {
  let query = supabase
    .from('customers')
    .select('id,name,phone')
    .is('merged_into', null)
    .eq('phone', phone10)
    .limit(1);

  if (excludeId) {
    query = query.neq('id', excludeId);
  }

  const { data } = await query.maybeSingle();
  if (data) {
    const existingName = String((data as { name?: string }).name ?? 'Без имени');
    throw new Error(`Этот номер телефона уже привязан к клиенту «${existingName}»`);
  }
}

function buildCustomerDbPayload(
  input: UpsertClientInput,
  staff: StaffProfile,
  options: { isCreate: boolean; currentStore: StorePoint | null },
): Record<string, unknown> {
  if (!canManageClient(staff)) {
    throw new Error(
      'Операция запрещена индивидуальными правами сотрудника. Обратитесь к владельцу.',
    );
  }

  const name = input.name.trim();
  if (!name) {
    throw new Error('Введите имя или ФИО клиента');
  }

  const phone10 = extractPhone10(input.phone);
  if (phone10.length !== 10) {
    throw new Error('Введите полный номер телефона из 11 цифр (+7 XXX XXX-XX-XX)');
  }

  const phone2Raw = (input.phone2 ?? '').trim();
  const phone2Digits = phone2Raw.replace(/\D+/g, '');
  const phone2Key = phone2Digits.length > 0 ? extractPhone10(phone2Raw) : '';
  if (phone2Digits.length > 0 && phone2Key.length !== 10) {
    throw new Error('Дополнительный телефон должен содержать 11 цифр');
  }

  const blacklisted = Boolean(input.blacklisted);
  const payload: Record<string, unknown> = {
    name,
    phone: phone10,
    phone2: phone2Key || null,
    email: (input.email ?? '').trim() || null,
    birthday: (input.birthday ?? '').trim() || null,
    source: (input.source ?? '').trim() || 'Магазин',
    tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
    note: (input.note ?? '').trim() || null,
    blacklisted,
    black_reason: blacklisted ? (input.blackReason ?? '').trim() || null : null,
  };

  if (canEditClientDiscount(staff) && input.discount !== undefined) {
    payload.discount = Math.max(0, Math.min(100, Number(input.discount) || 0));
  }

  // Для продавца и мастера point_id заполняется БД автоматически через DEFAULT my_point() (RLS point_clients).
  // Для владельца/управляющего без привязанной точки привязываем нового клиента к выбранной точке.
  if (
    options.isCreate &&
    isOwnerOrAdminUser(staff) &&
    !staff.pointId &&
    options.currentStore?.id
  ) {
    payload.point_id = options.currentStore.id;
  }

  return payload;
}

export async function createClient(
  input: UpsertClientInput,
  staff: StaffProfile,
  currentStore: StorePoint | null,
): Promise<ClientRecord> {
  const payload = buildCustomerDbPayload(input, staff, {
    isCreate: true,
    currentStore,
  });
  await assertUniqueCustomerPhone(String(payload.phone));

  const { data, error } = await supabase
    .from('customers')
    .insert(payload)
    .select(CUSTOMER_FALLBACK_COLUMNS)
    .single();

  if (error) throw mapBackendError(error, 'customers');
  const base = mapBaseCustomerRow((data ?? {}) as Record<string, unknown>);
  return {
    ...base,
    purchasesCount: 0,
    repairsCount: 0,
    tradeInCount: 0,
    returnsCount: 0,
    totalPurchasesAmount: 0,
    totalRepairsAmount: 0,
    ltvAmount: 0,
    lastVisitAt: base.createdAt || new Date().toISOString(),
    deviceCodes: [],
  };
}

export async function updateClient(
  clientId: string,
  input: UpsertClientInput,
  staff: StaffProfile,
): Promise<ClientRecord> {
  if (!clientId) throw new Error('Не указан идентификатор клиента');
  const payload = buildCustomerDbPayload(input, staff, {
    isCreate: false,
    currentStore: null,
  });
  await assertUniqueCustomerPhone(String(payload.phone), clientId);

  const { data, error } = await supabase
    .from('customers')
    .update(payload)
    .eq('id', clientId)
    .select(CUSTOMER_FALLBACK_COLUMNS)
    .single();

  if (error) throw mapBackendError(error, 'customers');
  const base = mapBaseCustomerRow((data ?? {}) as Record<string, unknown>);
  return {
    ...base,
    purchasesCount: 0,
    repairsCount: 0,
    tradeInCount: 0,
    returnsCount: 0,
    totalPurchasesAmount: 0,
    totalRepairsAmount: 0,
    ltvAmount: 0,
    lastVisitAt: base.updatedAt || base.createdAt || new Date().toISOString(),
    deviceCodes: [],
  };
}

export interface UseClientsListParams {
  search?: string;
  segment?: ClientFilterSegment;
}

export function useClientsList(params?: UseClientsListParams) {
  const queryClient = useQueryClient();
  const search = params?.search ?? '';
  const segment = params?.segment ?? 'all';
  const queryKey = queryKeys.clients();

  return useQuery({
    queryKey,
    queryFn: () => withOfflineQueryFallback(queryClient, queryKey, fetchClientsList),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    networkMode: 'offlineFirst',
    select: (rows) => {
      return rows.filter((c) => {
        if (segment === 'with_purchases' && c.purchasesCount === 0) return false;
        if (segment === 'with_repairs' && c.repairsCount === 0) return false;
        if (segment === 'with_tradein' && c.tradeInCount === 0) return false;
        if (!search.trim()) return true;
        return matchClientQuery(c, search).matched;
      });
    },
  });
}

export function useClientHistory(clientId: string | null) {
  return useQuery({
    queryKey: queryKeys.history(clientId),
    queryFn: () => fetchClientHistory(clientId!),
    enabled: Boolean(clientId),
    staleTime: 10_000,
  });
}

export function useCreateClient(staff: StaffProfile, currentStore: StorePoint | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpsertClientInput) => createClient(input, staff, currentStore),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['clients'] }),
        queryClient.invalidateQueries({ queryKey: ['customer-lookup'] }),
      ]);
    },
  });
}

export function useUpdateClient(staff: StaffProfile) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpsertClientInput }) =>
      updateClient(id, input, staff),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['clients'] }),
        queryClient.invalidateQueries({ queryKey: ['customer-lookup'] }),
      ]);
    },
  });
}
