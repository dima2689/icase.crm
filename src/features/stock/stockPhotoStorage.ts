import type { StockRow } from '../../api/types';
import { idbDel, idbGet, idbSet } from '../../utils/offlineCache';
import type { CompressedPhotoResult } from '../../utils/imageCompression';

export const STOCK_PHOTOS_UPDATED_EVENT = 'crm-stock-photos-updated';
export const MAX_STOCK_DEVICE_PHOTOS = 10;

export interface StoredStockPhotoRecord {
  id: string;
  name: string;
  blob: Blob;
  originalSize: number;
  compressedSize: number;
  savedPercent: number;
  createdAt: string;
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

export async function loadStockItemPhotos(itemId: string): Promise<StoredStockPhotoRecord[]> {
  if (!itemId) return [];
  try {
    const raw = await idbGet<StoredStockPhotoRecord[]>(getStockPhotosIdbKey(itemId));
    if (!Array.isArray(raw)) return [];
    return raw.filter((item) => item && item.id && item.blob instanceof Blob);
  } catch {
    return [];
  }
}

export async function saveStockItemPhotos(
  itemId: string,
  items: StoredStockPhotoRecord[],
): Promise<void> {
  if (!itemId) return;
  const key = getStockPhotosIdbKey(itemId);
  if (items.length === 0) {
    await idbDel(key);
  } else {
    await idbSet(key, items.slice(0, MAX_STOCK_DEVICE_PHOTOS));
  }
  notifyStockPhotosUpdated(itemId);
}

export async function appendStockItemPhotos(
  itemId: string,
  compressedResults: CompressedPhotoResult[],
): Promise<StoredStockPhotoRecord[]> {
  const existing = await loadStockItemPhotos(itemId);
  const slotsLeft = Math.max(0, MAX_STOCK_DEVICE_PHOTOS - existing.length);
  const nowIso = new Date().toISOString();

  const additions: StoredStockPhotoRecord[] = compressedResults
    .slice(0, slotsLeft)
    .map((res, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      name: res.file.name || `device-photo-${existing.length + idx + 1}.jpg`,
      blob: res.file,
      originalSize: res.originalSize,
      compressedSize: res.compressedSize,
      savedPercent: res.savedPercent,
      createdAt: nowIso,
    }));

  const next = [...existing, ...additions];
  await saveStockItemPhotos(itemId, next);
  return next;
}

export async function deleteStockItemPhoto(
  itemId: string,
  photoId: string,
): Promise<StoredStockPhotoRecord[]> {
  const existing = await loadStockItemPhotos(itemId);
  const next = existing.filter((p) => p.id !== photoId);
  await saveStockItemPhotos(itemId, next);
  return next;
}

export function storedStockPhotosToFiles(
  records: StoredStockPhotoRecord[],
): Array<{
  id: string;
  file: File;
  originalSize: number;
  compressedSize: number;
}> {
  return records.map((rec) => ({
    id: rec.id,
    file:
      rec.blob instanceof File
        ? rec.blob
        : new File([rec.blob], rec.name || 'device-photo.jpg', {
            type: rec.blob.type || 'image/jpeg',
            lastModified: Date.parse(rec.createdAt) || Date.now(),
          }),
    originalSize: rec.originalSize || rec.blob.size,
    compressedSize: rec.compressedSize || rec.blob.size,
  }));
}
