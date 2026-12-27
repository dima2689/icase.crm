import imageCompression, { type Options } from 'browser-image-compression';
import { supabase } from '../api/client';
import type { UploadedDevicePhoto } from '../api/types';
import { generateUuid } from './format';

export const IOS_SAFE_IMAGE_ACCEPT_STRING = 'image/jpeg,image/png,image/webp';
export const IOS_SAFE_IMAGE_ACCEPT_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type ImageCompressionPreset = 'stock' | 'telegram';

export interface CompressionPresetConfig {
  maxSizeMB: number;
  maxWidthOrHeight: number;
  useWebWorker: boolean;
  fileType: 'image/jpeg';
  initialQuality: number;
}

const IMAGE_COMPRESSION_PRESETS: Record<ImageCompressionPreset, CompressionPresetConfig> = {
  stock: {
    maxSizeMB: 0.34,
    maxWidthOrHeight: 1600,
    useWebWorker: true,
    fileType: 'image/jpeg',
    initialQuality: 0.84,
  },
  telegram: {
    maxSizeMB: 0.4,
    maxWidthOrHeight: 1920,
    useWebWorker: true,
    fileType: 'image/jpeg',
    initialQuality: 0.85,
  },
};

const FALLBACK_MAX_ORIGINAL_BYTES = 10 * 1024 * 1024; // 10 МБ

export interface CompressedPhotoResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  savedPercent: number;
  wasCompressed: boolean;
  fallbackUsed?: boolean;
}

export interface BatchCompressionResult {
  results: CompressedPhotoResult[];
  totalOriginalSize: number;
  totalCompressedSize: number;
  totalSavedPercent: number;
  failedFiles: Array<{ name: string; reason: string }>;
}

/**
 * Форматирует размер файла в читаемый вид на русском (например, "4.8 МБ", "210 КБ").
 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  if (bytes < 1024) return `${Math.round(bytes)} Б`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${Math.round(kb)} КБ`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(1)} МБ`;
}

function buildCleanJpegFilename(originalName: string): string {
  const base = (originalName || 'device-photo')
    .replace(/\.[^.]+$/, '')
    .replace(/[^\wа-яА-ЯёЁ-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `${base || 'device-photo'}.jpg`;
}

function isJpegFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg') return true;
  return /\.(jpe?g)$/i.test(file.name || '');
}

export function isHeicOrHeifFile(file: Pick<File, 'name' | 'type'>): boolean {
  const type = (file.type || '').toLowerCase();
  if (type === 'image/heic' || type === 'image/heif') return true;
  return /\.(hei[cf])$/i.test(file.name || '');
}

/**
 * Сжимает одно фото устройства в JPEG с сохранением корректной EXIF-ориентации.
 * При передаче неподдерживаемого HEIC/HEIF без автоконвертации iOS выбрасывает понятную ошибку без зависания формы.
 */
export async function compressDevicePhoto(
  file: File,
  preset: ImageCompressionPreset,
): Promise<CompressedPhotoResult> {
  const originalSize = file.size;
  const cfg = IMAGE_COMPRESSION_PRESETS[preset];
  const targetBytes = cfg.maxSizeMB * 1024 * 1024;

  // Если файл уже JPEG и меньше целевого порога — не пережимаем повторно
  if (isJpegFile(file) && originalSize > 0 && originalSize <= targetBytes) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savedPercent: 0,
      wasCompressed: false,
    };
  }

  const options: Options = {
    maxSizeMB: cfg.maxSizeMB,
    maxWidthOrHeight: cfg.maxWidthOrHeight,
    useWebWorker: cfg.useWebWorker,
    fileType: cfg.fileType,
    initialQuality: cfg.initialQuality,
    exifOrientation: undefined,
  };

  let compressedBlob: Blob | null = null;
  try {
    compressedBlob = await imageCompression(file, options);
  } catch {
    // Fallback без Web Worker (актуально для некоторых WebView / строгих CSP)
    try {
      compressedBlob = await imageCompression(file, { ...options, useWebWorker: false });
    } catch {
      compressedBlob = null;
    }
  }

  if (!compressedBlob) {
    if (isHeicOrHeifFile(file)) {
      throw new Error(
        `Файл «${file.name}» в формате HEIC/HEIF не поддерживается напрямую. Выберите фото через кнопку загрузки (iOS сконвертирует его в JPEG) или сохраните снимок в JPEG/PNG.`,
      );
    }
    if (originalSize <= FALLBACK_MAX_ORIGINAL_BYTES) {
      return {
        file,
        originalSize,
        compressedSize: originalSize,
        savedPercent: 0,
        wasCompressed: false,
        fallbackUsed: true,
      };
    }
    throw new Error(
      `Не удалось сжать «${file.name}» (${formatFileSize(originalSize)}). Попробуйте пересохранить фото в JPEG.`,
    );
  }

  const cleanName = buildCleanJpegFilename(file.name);
  const compressedFile = new File([compressedBlob], cleanName, {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });

  if (isJpegFile(file) && file.size > 0 && file.size < compressedFile.size) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savedPercent: 0,
      wasCompressed: false,
    };
  }

  const compressedSize = compressedFile.size;
  const savedPercent =
    originalSize > 0
      ? Math.max(0, Math.round((1 - compressedSize / originalSize) * 100))
      : 0;

  return {
    file: compressedFile,
    originalSize,
    compressedSize,
    savedPercent,
    wasCompressed: true,
  };
}

/**
 * Единая функция сжатия и загрузки фото устройства/ремонта в бакет Supabase Storage
 * с безопасным локальным превью-fallback, если бакет закрыт для текущей роли.
 */
export async function uploadCompressedPhotoToBucket(
  file: File,
  bucket: string,
): Promise<UploadedDevicePhoto> {
  const { file: compressed } = await compressDevicePhoto(file, 'stock');
  const previewUrl = URL.createObjectURL(compressed);
  const storagePath = `intake/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;

  try {
    const { error } = await supabase.storage
      .from(bucket)
      .upload(storagePath, compressed, { contentType: 'image/jpeg', upsert: false });

    if (error) {
      return {
        id: generateUuid(),
        storagePath: previewUrl,
        previewUrl,
        name: compressed.name,
        sizeBytes: compressed.size,
      };
    }
  } catch {
    return {
      id: generateUuid(),
      storagePath: previewUrl,
      previewUrl,
      name: compressed.name,
      sizeBytes: compressed.size,
    };
  }

  return {
    id: generateUuid(),
    storagePath,
    previewUrl,
    name: compressed.name,
    sizeBytes: compressed.size,
  };
}

/**
 * Последовательно сжимает массив фотографий с прогрессом и подсчётом общей экономии веса.
 */
export async function compressMultiplePhotos(
  files: File[],
  preset: ImageCompressionPreset,
  onProgress?: (done: number, total: number) => void,
): Promise<BatchCompressionResult> {
  const results: CompressedPhotoResult[] = [];
  const failedFiles: Array<{ name: string; reason: string }> = [];
  const total = files.length;

  let totalOriginalSize = 0;
  let totalCompressedSize = 0;

  for (let i = 0; i < total; i += 1) {
    const file = files[i];
    onProgress?.(i, total);
    try {
      const res = await compressDevicePhoto(file, preset);
      results.push(res);
      totalOriginalSize += res.originalSize;
      totalCompressedSize += res.compressedSize;
    } catch (err) {
      failedFiles.push({
        name: file.name,
        reason: err instanceof Error ? err.message : 'Ошибка сжатия изображения',
      });
    }
    onProgress?.(i + 1, total);
  }

  const totalSavedPercent =
    totalOriginalSize > 0
      ? Math.max(0, Math.round((1 - totalCompressedSize / totalOriginalSize) * 100))
      : 0;

  return {
    results,
    totalOriginalSize,
    totalCompressedSize,
    totalSavedPercent,
    failedFiles,
  };
}
