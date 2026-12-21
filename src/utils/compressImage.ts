import Compressor from 'compressorjs';

/**
 * Сжимает изображение Б/У устройства на клиенте до отправки в Supabase Storage.
 * Параметры: maxWidth/maxHeight = 1600, quality = 0.78, image/jpeg.
 * При любой ошибке сжатия безопасно возвращает оригинальный File.
 */
export function compressImage(file: File): Promise<File> {
  if (!file || !file.type.startsWith('image/')) {
    return Promise.resolve(file);
  }

  return new Promise<File>((resolve) => {
    try {
      new Compressor(file, {
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.78,
        mimeType: 'image/jpeg',
        convertSize: 0,
        success(result) {
          const baseName = file.name.replace(/\.[^.]+$/, '') || 'device-photo';
          const outFile =
            result instanceof File
              ? result
              : new File([result], `${baseName}.jpg`, {
                  type: 'image/jpeg',
                  lastModified: Date.now(),
                });
          resolve(outFile);
        },
        error() {
          resolve(file);
        },
      });
    } catch {
      resolve(file);
    }
  });
}
