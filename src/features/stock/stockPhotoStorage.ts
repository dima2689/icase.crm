import { useEffect, useState } from 'react';
import type { StockRow } from '../../api/types';
import type { CompressedPhotoResult } from '../../utils/imageCompression';
import { idbDel, idbGet, idbSet } from '../../utils/offlineCache';
import { safeStorageSetItem } from '../../utils/storageQuotaGuard';

export const STOCK_PHOTOS_UPDATED_EVENT = 'crm-stock-photos-updated';
export const USED_PHOTOS_META_STORAGE_KEY = 'crm_used_photos_meta_v1';
export const USED_PHOTOS_META_IDB_KEY = 'idb_used_photos_meta_v1';

let inMemoryUsedPhotosMeta: UsedPhotosMetaMap | null = null;
let usedPhotosIdbLoaded = false;
export const MAX_STOCK_DEVICE_PHOTOS = 10;

export interface StoredStockPhotoRecord {
  id: string;
  name: string;
  blob: Blob;
  localBlobKey?: string;
  wpMediaId?: number;
  url?: string;
  isSynced?: boolean;
  originalSize: number;
  compressedSize: number;
  savedPercent: number;
  createdAt: string;
}

export interface StockPhotoMetaItem {
  id: string;
  name: string;
  localBlobKey?: string;
  wpMediaId?: number;
  url?: string;
  isSynced: boolean;
  originalSize: number;
  compressedSize: number;
  savedPercent: number;
  createdAt: string;
}

export interface UsedItemPhotosMetaRecord {
  itemId: string;
  imei?: string;
  sku?: string;
  wcProductId?: number | null;
  coverThumbDataUrl?: string;
  galleryOrderSynced?: boolean;
  lastSyncedAt?: string | null;
  updatedAt: string;
  items: StockPhotoMetaItem[];
}

export type UsedPhotosMetaMap = Record<string, UsedItemPhotosMetaRecord>;

export interface UnifiedStockPhotoEntry {
  id: string;
  name: string;
  localBlobKey?: string;
  blob: Blob | null;
  wpMediaId?: number;
  url?: string;
  isSynced: boolean;
  originalSize: number;
  compressedSize: number;
  savedPercent: number;
  createdAt: string;
}

export interface UsedItemPhotoSummary {
  count: number;
  syncedCount: number;
  allSynced: boolean;
  coverUrl: string | null;
  publicUrls: string[];
  wcProductId: number | null;
}

export function getStockPhotoItemId(
  row: Pick<StockRow, 'unitId' | 'productId' | 'rowId'>,
): string {
  return row.unitId || row.productId || row.rowId;
}

export function getStockPhotosIdbKey(itemId: string): string {
  return `stock_photos_${itemId}`;
}

function notifyStockPhotosUpdated(itemId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(STOCK_PHOTOS_UPDATED_EVENT, { detail: { itemId } }));
  } catch {
    // ignore
  }
}

export function normalizeUsedPhotosMetaMap(raw: unknown): UsedPhotosMetaMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: UsedPhotosMetaMap = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || !val || typeof val !== 'object' || Array.isArray(val)) continue;
    const rec = val as Record<string, unknown>;
    const rawItems = Array.isArray(rec.items) ? rec.items : [];
    const cleanItems: StockPhotoMetaItem[] = [];

    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object') continue;
      const it = entry as Record<string, unknown>;
      const id = String(it.id ?? '').trim();
      if (!id) continue;
      const wpMediaId =
        typeof it.wpMediaId === 'number' && Number.isFinite(it.wpMediaId) && it.wpMediaId > 0
          ? Math.trunc(it.wpMediaId)
          : undefined;
      const url = typeof it.url === 'string' && it.url.trim() ? it.url.trim() : undefined;
      const isSynced = Boolean(it.isSynced && (wpMediaId || url));
      cleanItems.push({
        id,
        name: typeof it.name === 'string' && it.name.trim() ? it.name.trim() : 'used-photo.jpg',
        localBlobKey:
          typeof it.localBlobKey === 'string' && it.localBlobKey.trim()
            ? it.localBlobKey.trim()
            : undefined,
        wpMediaId,
        url,
        isSynced,
        originalSize: Math.max(0, Number(it.originalSize) || 0),
        compressedSize: Math.max(0, Number(it.compressedSize) || 0),
        savedPercent: Math.max(0, Number(it.savedPercent) || 0),
        createdAt:
          typeof it.createdAt === 'string' && it.createdAt
            ? it.createdAt
            : new Date().toISOString(),
      });
    }

    if (cleanItems.length === 0 && rec.wcProductId == null) continue;

    result[key] = {
      itemId: String(rec.itemId || key),
      imei: typeof rec.imei === 'string' && rec.imei.trim() ? rec.imei.trim() : undefined,
      sku: typeof rec.sku === 'string' && rec.sku.trim() ? rec.sku.trim() : undefined,
      wcProductId:
        typeof rec.wcProductId === 'number' && Number.isFinite(rec.wcProductId) && rec.wcProductId > 0
          ? Math.trunc(rec.wcProductId)
          : null,
      coverThumbDataUrl:
        typeof rec.coverThumbDataUrl === 'string' && rec.coverThumbDataUrl.startsWith('data:image/')
          ? rec.coverThumbDataUrl
          : undefined,
      galleryOrderSynced:
        typeof rec.galleryOrderSynced === 'boolean' ? rec.galleryOrderSynced : undefined,
      lastSyncedAt: typeof rec.lastSyncedAt === 'string' ? rec.lastSyncedAt : null,
      updatedAt:
        typeof rec.updatedAt === 'string' && rec.updatedAt
          ? rec.updatedAt
          : new Date().toISOString(),
      items: cleanItems.slice(0, MAX_STOCK_DEVICE_PHOTOS),
    };
  }
  return result;
}

function stripBase64ThumbsFromPhotosMeta(map: UsedPhotosMetaMap): UsedPhotosMetaMap {
  const light: UsedPhotosMetaMap = {};
  for (const [k, rec] of Object.entries(map)) {
    const { coverThumbDataUrl: _omitThumb, ...rest } = rec;
    void _omitThumb;
    light[k] = rest;
  }
  return light;
}

export async function hydrateUsedPhotosMetaFromIdb(): Promise<UsedPhotosMetaMap> {
  if (typeof window === 'undefined') return {};
  try {
    const idbRaw = await idbGet<unknown>(USED_PHOTOS_META_IDB_KEY);
    const idbMap = idbRaw ? normalizeUsedPhotosMetaMap(idbRaw) : {};

    let localMap: UsedPhotosMetaMap = {};
    let localHadBase64 = false;
    try {
      const rawLocal = window.localStorage.getItem(USED_PHOTOS_META_STORAGE_KEY);
      if (rawLocal) {
        if (rawLocal.includes('data:image/')) {
          localHadBase64 = true;
        }
        localMap = normalizeUsedPhotosMetaMap(JSON.parse(rawLocal));
      }
      // Прозрачно переносим устаревшие ключи черновиков фото Б/У из localStorage в IndexedDB
      const legacyDraftKeys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && /^crm_used_photo_draft/i.test(k)) {
          legacyDraftKeys.push(k);
        }
      }
      for (const dk of legacyDraftKeys) {
        const val = window.localStorage.getItem(dk);
        if (val) {
          await idbSet(`migrated_${dk}`, val);
        }
        window.localStorage.removeItem(dk);
      }
    } catch {
      localMap = {};
    }

    const merged: UsedPhotosMetaMap = { ...localMap, ...idbMap };
    for (const [k, locRec] of Object.entries(localMap)) {
      const cur = merged[k];
      if (!cur || (locRec.updatedAt || '') > (cur.updatedAt || '')) {
        merged[k] = locRec;
      } else if (!cur.coverThumbDataUrl && locRec.coverThumbDataUrl) {
        merged[k] = { ...cur, coverThumbDataUrl: locRec.coverThumbDataUrl };
      }
    }

    inMemoryUsedPhotosMeta = merged;
    usedPhotosIdbLoaded = true;
    await idbSet(USED_PHOTOS_META_IDB_KEY, merged);
    if (localHadBase64 && Object.keys(merged).length > 0) {
      safeStorageSetItem(
        window.localStorage,
        USED_PHOTOS_META_STORAGE_KEY,
        JSON.stringify(stripBase64ThumbsFromPhotosMeta(merged)),
      );
    }
    notifyStockPhotosUpdated('');
    return merged;
  } catch {
    return loadUsedPhotosMetaMap();
  }
}

export function loadUsedPhotosMetaMap(): UsedPhotosMetaMap {
  if (typeof window === 'undefined') return {};
  try {
    const hasLocalKey = window.localStorage.getItem(USED_PHOTOS_META_STORAGE_KEY) !== null;
    if (inMemoryUsedPhotosMeta && (usedPhotosIdbLoaded || hasLocalKey)) {
      return inMemoryUsedPhotosMeta;
    }
    const raw = window.localStorage.getItem(USED_PHOTOS_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = normalizeUsedPhotosMetaMap(JSON.parse(raw));
    inMemoryUsedPhotosMeta = parsed;
    if (raw.includes('data:image/')) {
      void idbSet(USED_PHOTOS_META_IDB_KEY, parsed);
      safeStorageSetItem(
        window.localStorage,
        USED_PHOTOS_META_STORAGE_KEY,
        JSON.stringify(stripBase64ThumbsFromPhotosMeta(parsed)),
      );
    }
    return parsed;
  } catch {
    return {};
  }
}

export function saveUsedPhotosMetaMap(nextMap: UsedPhotosMetaMap, changedItemId = ''): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeUsedPhotosMetaMap(nextMap);
  inMemoryUsedPhotosMeta = normalized;
  usedPhotosIdbLoaded = true;
  void idbSet(USED_PHOTOS_META_IDB_KEY, normalized);
  try {
    if (Object.keys(normalized).length === 0) {
      window.localStorage.removeItem(USED_PHOTOS_META_STORAGE_KEY);
    } else {
      safeStorageSetItem(
        window.localStorage,
        USED_PHOTOS_META_STORAGE_KEY,
        JSON.stringify(stripBase64ThumbsFromPhotosMeta(normalized)),
      );
    }
  } catch {
    // Полная карта с base64-превью уже сохранена в IndexedDB и оперативной памяти
  }
  notifyStockPhotosUpdated(changedItemId);
}

/**
 * Генерирует компактное превью 48x48 (~1 КБ) первого кадра Б/У устройства для мгновенного рендера в таблице Склада.
 */
async function buildCoverThumbDataUrl(blob: Blob | null | undefined): Promise<string | undefined> {
  if (!blob || typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return undefined;
  }
  try {
    const bmp = await createImageBitmap(blob);
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return undefined;
    }
    const minSide = Math.min(bmp.width, bmp.height);
    const sx = Math.max(0, Math.floor((bmp.width - minSide) / 2));
    const sy = Math.max(0, Math.floor((bmp.height - minSide) / 2));
    ctx.drawImage(bmp, sx, sy, minSide, minSide, 0, 0, size, size);
    bmp.close();
    return canvas.toDataURL('image/jpeg', 0.68);
  } catch {
    return undefined;
  }
}

export function getUsedItemMetaRecord(
  itemId: string,
  imei?: string,
  metaMap?: UsedPhotosMetaMap,
): UsedItemPhotosMetaRecord | null {
  const map = metaMap ?? loadUsedPhotosMetaMap();
  if (itemId && map[itemId]) return map[itemId];
  const cleanImei = String(imei ?? '').trim();
  if (cleanImei) {
    for (const rec of Object.values(map)) {
      if (rec.imei && rec.imei === cleanImei) return rec;
    }
  }
  return null;
}

/**
 * Синхронная сводка по фото Б/У товара для таблицы Склада, мобильных карточек и генератора XML Авито.
 * Для новых товаров (`conditionKind !== 'used'`) всегда возвращает пустую сводку.
 */
export function getUsedItemPhotoSummarySync(
  row: Pick<
    StockRow,
    'unitId' | 'productId' | 'rowId' | 'imei' | 'conditionKind' | 'photoPaths'
  >,
  metaMap?: UsedPhotosMetaMap,
): UsedItemPhotoSummary {
  if (row.conditionKind !== 'used') {
    return {
      count: 0,
      syncedCount: 0,
      allSynced: false,
      coverUrl: null,
      publicUrls: [],
      wcProductId: null,
    };
  }

  const itemId = getStockPhotoItemId(row);
  const rec = getUsedItemMetaRecord(itemId, row.imei, metaMap);

  if (rec && rec.items.length > 0) {
    const publicUrls: string[] = [];
    let syncedCount = 0;
    for (const it of rec.items) {
      if (it.url && /^https?:\/\/\S+$/i.test(it.url)) {
        publicUrls.push(it.url);
      }
      if (it.isSynced && (it.wpMediaId || it.url)) {
        syncedCount += 1;
      }
    }
    const firstUrl = rec.items[0]?.url;
    const coverUrl =
      rec.coverThumbDataUrl ||
      (firstUrl && /^https?:\/\/\S+$/i.test(firstUrl) ? firstUrl : null) ||
      publicUrls[0] ||
      null;

    return {
      count: rec.items.length,
      syncedCount,
      allSynced:
        syncedCount === rec.items.length &&
        rec.items.length > 0 &&
        rec.galleryOrderSynced !== false,
      coverUrl,
      publicUrls,
      wcProductId: rec.wcProductId ?? null,
    };
  }

  const fallbackHttpUrls = (Array.isArray(row.photoPaths) ? row.photoPaths : []).filter((p) =>
    /^https?:\/\/\S+$/i.test(String(p ?? '').trim()),
  );

  return {
    count: fallbackHttpUrls.length,
    syncedCount: fallbackHttpUrls.length,
    allSynced: fallbackHttpUrls.length > 0,
    coverUrl: fallbackHttpUrls[0] ?? null,
    publicUrls: fallbackHttpUrls,
    wcProductId: rec?.wcProductId ?? null,
  };
}

export async function loadStockItemPhotos(itemId: string): Promise<StoredStockPhotoRecord[]> {
  if (!itemId) return [];
  try {
    const raw = await idbGet<StoredStockPhotoRecord[]>(getStockPhotosIdbKey(itemId));
    if (!Array.isArray(raw)) return [];
    const valid = raw.filter((item) => item && item.id && item.blob instanceof Blob);

    // Если в IndexedDB уже есть фото (например, загруженные до обновления), индексируем их в localStorage
    if (valid.length > 0) {
      const map = loadUsedPhotosMetaMap();
      if (!map[itemId] || map[itemId].items.length === 0) {
        const thumb = await buildCoverThumbDataUrl(valid[0]?.blob);
        map[itemId] = {
          itemId,
          coverThumbDataUrl: thumb,
          galleryOrderSynced: false,
          updatedAt: new Date().toISOString(),
          items: valid.map((v) => ({
            id: v.id,
            name: v.name,
            localBlobKey: `${getStockPhotosIdbKey(itemId)}:${v.id}`,
            wpMediaId: v.wpMediaId,
            url: v.url,
            isSynced: Boolean(v.isSynced && (v.wpMediaId || v.url)),
            originalSize: v.originalSize || v.blob.size,
            compressedSize: v.compressedSize || v.blob.size,
            savedPercent: v.savedPercent || 0,
            createdAt: v.createdAt,
          })),
        };
        saveUsedPhotosMetaMap(map, itemId);
      }
    }

    return valid;
  } catch {
    return [];
  }
}

/**
 * Загружает объединённую галерею фото Б/У товара (локальные сжатые Blob из IndexedDB + синхронизированные метаданные WP/WC).
 */
export async function loadUnifiedStockItemPhotos(
  row: Pick<
    StockRow,
    'unitId' | 'productId' | 'rowId' | 'imei' | 'sku' | 'photoPaths' | 'conditionKind'
  >,
): Promise<UnifiedStockPhotoEntry[]> {
  const itemId = getStockPhotoItemId(row);
  if (!itemId) return [];

  const idbRecords = await loadStockItemPhotos(itemId);
  const idbById = new Map<string, StoredStockPhotoRecord>(idbRecords.map((r) => [r.id, r]));
  const metaRec = getUsedItemMetaRecord(itemId, row.imei);

  const unified: UnifiedStockPhotoEntry[] = [];
  const usedIds = new Set<string>();

  if (metaRec && metaRec.items.length > 0) {
    for (const m of metaRec.items) {
      const idbMatch = idbById.get(m.id);
      if (!idbMatch && !m.url) continue;
      usedIds.add(m.id);
      const wpMediaId = m.wpMediaId ?? idbMatch?.wpMediaId;
      const url = m.url ?? idbMatch?.url;
      unified.push({
        id: m.id,
        name: m.name || idbMatch?.name || 'used-photo.jpg',
        localBlobKey:
          m.localBlobKey ||
          (idbMatch ? `${getStockPhotosIdbKey(itemId)}:${idbMatch.id}` : undefined),
        blob: idbMatch?.blob ?? null,
        wpMediaId,
        url,
        isSynced: Boolean((m.isSynced || idbMatch?.isSynced) && (wpMediaId || url)),
        originalSize: m.originalSize || idbMatch?.originalSize || idbMatch?.blob.size || 0,
        compressedSize: m.compressedSize || idbMatch?.compressedSize || idbMatch?.blob.size || 0,
        savedPercent: m.savedPercent || idbMatch?.savedPercent || 0,
        createdAt: m.createdAt || idbMatch?.createdAt || new Date().toISOString(),
      });
    }
  }

  for (const rec of idbRecords) {
    if (usedIds.has(rec.id)) continue;
    usedIds.add(rec.id);
    unified.push({
      id: rec.id,
      name: rec.name,
      localBlobKey: rec.localBlobKey || `${getStockPhotosIdbKey(itemId)}:${rec.id}`,
      blob: rec.blob,
      wpMediaId: rec.wpMediaId,
      url: rec.url,
      isSynced: Boolean(rec.isSynced && (rec.wpMediaId || rec.url)),
      originalSize: rec.originalSize || rec.blob.size,
      compressedSize: rec.compressedSize || rec.blob.size,
      savedPercent: rec.savedPercent || 0,
      createdAt: rec.createdAt,
    });
  }

  if (unified.length === 0 && row.conditionKind === 'used' && Array.isArray(row.photoPaths)) {
    const remoteUrls = row.photoPaths.filter((u) => /^https?:\/\/\S+$/i.test(String(u ?? '').trim()));
    remoteUrls.forEach((remoteUrl, idx) => {
      unified.push({
        id: `remote-${idx}-${remoteUrl.slice(-16).replace(/[^a-zA-Z0-9]/g, '')}`,
        name: `site-photo-${idx + 1}.jpg`,
        blob: null,
        url: remoteUrl.trim(),
        isSynced: true,
        originalSize: 0,
        compressedSize: 0,
        savedPercent: 0,
        createdAt: new Date().toISOString(),
      });
    });
  }

  return unified.slice(0, MAX_STOCK_DEVICE_PHOTOS);
}

/**
 * Сохраняет массив фото Б/У товара синхронно в мета-индекс `localStorage` и сжатые `Blob` в `IndexedDB`.
 */
export async function saveUnifiedStockItemPhotos(
  itemId: string,
  entries: UnifiedStockPhotoEntry[],
  options?: {
    imei?: string;
    sku?: string;
    wcProductId?: number | null;
    galleryOrderSynced?: boolean;
    lastSyncedAt?: string | null;
  },
): Promise<UnifiedStockPhotoEntry[]> {
  if (!itemId) return [];
  const bounded = entries.slice(0, MAX_STOCK_DEVICE_PHOTOS);
  const idbKey = getStockPhotosIdbKey(itemId);

  const blobRecords: StoredStockPhotoRecord[] = bounded
    .filter((e): e is UnifiedStockPhotoEntry & { blob: Blob } => e.blob instanceof Blob)
    .map((e) => ({
      id: e.id,
      name: e.name,
      blob: e.blob,
      localBlobKey: e.localBlobKey || `${idbKey}:${e.id}`,
      wpMediaId: e.wpMediaId,
      url: e.url,
      isSynced: e.isSynced,
      originalSize: e.originalSize || e.blob.size,
      compressedSize: e.compressedSize || e.blob.size,
      savedPercent: e.savedPercent || 0,
      createdAt: e.createdAt,
    }));

  if (blobRecords.length === 0) {
    await idbDel(idbKey);
  } else {
    await idbSet(idbKey, blobRecords);
  }

  const map = loadUsedPhotosMetaMap();
  const prevMeta = map[itemId];

  if (bounded.length === 0) {
    delete map[itemId];
    saveUsedPhotosMetaMap(map, itemId);
    return [];
  }

  const coverThumbDataUrl =
    bounded[0]?.blob instanceof Blob
      ? await buildCoverThumbDataUrl(bounded[0].blob)
      : undefined;

  map[itemId] = {
    itemId,
    imei: options?.imei?.trim() || prevMeta?.imei,
    sku: options?.sku?.trim() || prevMeta?.sku,
    wcProductId:
      options?.wcProductId !== undefined
        ? options.wcProductId
        : (prevMeta?.wcProductId ?? null),
    coverThumbDataUrl,
    galleryOrderSynced:
      options?.galleryOrderSynced !== undefined
        ? options.galleryOrderSynced
        : Boolean(
            bounded.length > 0 &&
              bounded.every((b) => b.isSynced && (b.wpMediaId || b.url)) &&
              prevMeta?.galleryOrderSynced,
          ),
    lastSyncedAt:
      options?.lastSyncedAt !== undefined
        ? options.lastSyncedAt
        : (prevMeta?.lastSyncedAt ?? null),
    updatedAt: new Date().toISOString(),
    items: bounded.map((e) => ({
      id: e.id,
      name: e.name,
      localBlobKey: e.blob ? e.localBlobKey || `${idbKey}:${e.id}` : undefined,
      wpMediaId: e.wpMediaId,
      url: e.url,
      isSynced: Boolean(e.isSynced && (e.wpMediaId || e.url)),
      originalSize: e.originalSize,
      compressedSize: e.compressedSize,
      savedPercent: e.savedPercent,
      createdAt: e.createdAt,
    })),
  };

  saveUsedPhotosMetaMap(map, itemId);
  return bounded;
}


export async function appendUnifiedStockItemPhotos(
  row: Pick<
    StockRow,
    'unitId' | 'productId' | 'rowId' | 'imei' | 'sku' | 'photoPaths' | 'conditionKind'
  >,
  compressedResults: CompressedPhotoResult[],
): Promise<UnifiedStockPhotoEntry[]> {
  const itemId = getStockPhotoItemId(row);
  const existing = await loadUnifiedStockItemPhotos(row);
  const slotsLeft = Math.max(0, MAX_STOCK_DEVICE_PHOTOS - existing.length);
  const nowIso = new Date().toISOString();
  const idbKey = getStockPhotosIdbKey(itemId);

  const additions: UnifiedStockPhotoEntry[] = compressedResults
    .slice(0, slotsLeft)
    .map((res, idx) => {
      const id = `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
      return {
        id,
        name: res.file.name || `used-photo-${existing.length + idx + 1}.jpg`,
        localBlobKey: `${idbKey}:${id}`,
        blob: res.file,
        isSynced: false,
        originalSize: res.originalSize,
        compressedSize: res.compressedSize,
        savedPercent: res.savedPercent,
        createdAt: nowIso,
      };
    });

  const next = [...existing, ...additions];
  return saveUnifiedStockItemPhotos(itemId, next, {
    imei: row.imei,
    sku: row.sku,
    galleryOrderSynced: false,
  });
}


export async function deleteUnifiedStockItemPhoto(
  row: Pick<
    StockRow,
    'unitId' | 'productId' | 'rowId' | 'imei' | 'sku' | 'photoPaths' | 'conditionKind'
  >,
  photoId: string,
): Promise<UnifiedStockPhotoEntry[]> {
  const itemId = getStockPhotoItemId(row);
  const existing = await loadUnifiedStockItemPhotos(row);
  const next = existing.filter((p) => p.id !== photoId);
  return saveUnifiedStockItemPhotos(itemId, next, {
    imei: row.imei,
    sku: row.sku,
    galleryOrderSynced: false,
  });
}


export async function setPrimaryUnifiedStockPhoto(
  row: Pick<
    StockRow,
    'unitId' | 'productId' | 'rowId' | 'imei' | 'sku' | 'photoPaths' | 'conditionKind'
  >,
  photoId: string,
): Promise<UnifiedStockPhotoEntry[]> {
  const itemId = getStockPhotoItemId(row);
  const existing = await loadUnifiedStockItemPhotos(row);
  const targetIdx = existing.findIndex((p) => p.id === photoId);
  if (targetIdx <= 0) return existing;

  const target = existing[targetIdx];
  const rest = existing.filter((_, idx) => idx !== targetIdx);
  const next = [target, ...rest];
  return saveUnifiedStockItemPhotos(itemId, next, {
    imei: row.imei,
    sku: row.sku,
    galleryOrderSynced: false,
  });
}

export async function moveUnifiedStockPhoto(
  row: Pick<
    StockRow,
    'unitId' | 'productId' | 'rowId' | 'imei' | 'sku' | 'photoPaths' | 'conditionKind'
  >,
  photoId: string,
  direction: 'left' | 'right',
): Promise<UnifiedStockPhotoEntry[]> {
  const itemId = getStockPhotoItemId(row);
  const existing = await loadUnifiedStockItemPhotos(row);
  const idx = existing.findIndex((p) => p.id === photoId);
  if (idx === -1) return existing;

  const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= existing.length) return existing;

  const next = [...existing];
  const tmp = next[idx];
  next[idx] = next[swapIdx];
  next[swapIdx] = tmp;

  return saveUnifiedStockItemPhotos(itemId, next, {
    imei: row.imei,
    sku: row.sku,
    galleryOrderSynced: false,
  });
}


export function useUsedPhotosMetaMap(): UsedPhotosMetaMap {
  const [metaMap, setMetaMap] = useState<UsedPhotosMetaMap>(() => loadUsedPhotosMetaMap());

  useEffect(() => {
    const refresh = () => setMetaMap(loadUsedPhotosMetaMap());
    const onStorage = (ev: StorageEvent) => {
      if (!ev.key || ev.key === USED_PHOTOS_META_STORAGE_KEY) {
        refresh();
      }
    };
    window.addEventListener(STOCK_PHOTOS_UPDATED_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(STOCK_PHOTOS_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return metaMap;
}
