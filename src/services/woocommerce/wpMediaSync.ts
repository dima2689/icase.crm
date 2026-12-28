import type { StockRow } from '../../api/types';
import { getExtProxyAuthHeaders } from '../../utils/extProxyAuth';
import { compressMultiplePhotos } from '../../utils/imageCompression';
import {
  getStockPhotoItemId,
  getStockPhotosIdbKey,
  getUsedItemMetaRecord,
  saveUnifiedStockItemPhotos,
  type UnifiedStockPhotoEntry,
} from '../stock/stockPhotoStorage';
import {
  EXT_WC_PROXY_BASE,
  EXT_WP_MEDIA_PROXY_BASE,
  encodeBasicAuthHeader,
  isExtProxyDefaultEnabled,
  isExtProxyMissingServerSecrets,
  isExtProxyRouteUnavailable,
  loadWpMediaConfig,
  normalizeWpSiteUrl,
  translateWpRestError,
  type WpMediaClientConfig,
} from './wpMediaConfig';

export interface StockPhotoItem {
  id: string;
  name?: string;
  localBlobKey?: string;
  blob?: Blob | null;
  file?: File | null;
  wpMediaId?: number;
  url?: string;
  isSynced: boolean;
  originalSize?: number;
  compressedSize?: number;
  savedPercent?: number;
  createdAt?: string;
}

export interface UsedStockSyncTarget {
  id?: string;
  rowId?: string;
  unitId?: string | null;
  productId?: string;
  model: string;
  condition?: 'used' | 'new' | string;
  conditionKind?: 'used' | 'new';
  conditionLabel?: string;
  sku?: string;
  imei?: string;
  serialNo?: string;
  wcProductId?: number | null;
}

export interface WpUploadedMediaResult {
  wpMediaId: number;
  url: string;
  viaProxy?: boolean;
}

export interface SyncUsedItemPhotosResult {
  wcProductId: number;
  uploadedNewCount: number;
  totalGalleryCount: number;
  coverUrl: string | null;
  photos: UnifiedStockPhotoEntry[];
}

const WP_UPLOAD_TIMEOUT_MS = 35_000;
const WC_API_TIMEOUT_MS = 20_000;
const MAX_COMPRESSED_WP_BYTES = 360 * 1024; // страховочный порог ~350 КБ

/**
 * Жёсткий предикат защиты каталога: синхронизация живых фото разрешена СТРОГО для Б/У (`used`).
 * Любой новый товар (`new`, `Новый`, пустое или неизвестное состояние) блокируется.
 */
export function isStrictlyUsedStockItem(item: UsedStockSyncTarget | null | undefined): boolean {
  if (!item) return false;
  if (item.condition !== undefined) {
    const raw = String(item.condition).trim().toLowerCase();
    if (raw === 'new' || raw === 'новый' || raw === 'новое') return false;
    if (raw === 'used' || raw === 'б/у' || raw === 'бу') return true;
    return false;
  }
  if (item.conditionKind !== undefined) {
    return item.conditionKind === 'used';
  }
  return false;
}

function sanitizeAsciiSlug(raw: string | undefined | null, fallback = 'device'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^0-9a-zA-Z_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return cleaned || fallback;
}

function resolveSyncTargetItemId(item: UsedStockSyncTarget): string {
  return (
    String(item.unitId || '').trim() ||
    String(item.id || '').trim() ||
    String(item.productId || '').trim() ||
    String(item.rowId || '').trim()
  );
}

async function ensureCompressedJpegFile(
  source: File | Blob,
  filenameHint: string,
): Promise<{ file: File; originalSize: number; compressedSize: number; savedPercent: number }> {
  const asFile =
    source instanceof File
      ? source
      : new File([source], filenameHint || 'used-device.jpg', {
          type: source.type || 'image/jpeg',
          lastModified: Date.now(),
        });

  const isAlreadyCompactJpeg =
    (asFile.type === 'image/jpeg' || /\.jpe?g$/i.test(asFile.name)) &&
    asFile.size > 0 &&
    asFile.size <= MAX_COMPRESSED_WP_BYTES;

  if (isAlreadyCompactJpeg) {
    return {
      file: asFile,
      originalSize: asFile.size,
      compressedSize: asFile.size,
      savedPercent: 0,
    };
  }

  const batch = await compressMultiplePhotos([asFile], 'stock');
  const first = batch.results[0];
  if (!first) {
    const reason = batch.failedFiles[0]?.reason || 'Не удалось сжать фотографию перед выгрузкой.';
    throw new Error(reason);
  }
  return {
    file: first.file,
    originalSize: first.originalSize,
    compressedSize: first.compressedSize,
    savedPercent: first.savedPercent,
  };
}

/**
 * Загружает сжатый JPEG в Медиабиблиотеку WordPress:
 * - через серверный Zero-CORS прокси `POST /ext/wp-media/media` (ключи подставляет Nginx, в браузере секреты не нужны);
 * - либо напрямую `POST {siteUrl}/wp-json/wp/v2/media` с плавным автоматическим fallback в обе стороны.
 */
export async function uploadImageToWordPress(
  file: File,
  meta: { title: string; altText: string; imei?: string },
  options?: {
    configOverride?: Partial<WpMediaClientConfig>;
    fetcher?: typeof fetch;
  },
): Promise<WpUploadedMediaResult> {
  const fetcher: typeof fetch =
    options?.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const savedCfg = loadWpMediaConfig();
  const siteUrl = normalizeWpSiteUrl(options?.configOverride?.siteUrl ?? savedCfg.siteUrl);
  const wpUsername = String(options?.configOverride?.wpUsername ?? savedCfg.wpUsername).trim();
  const wpAppPassword = String(
    options?.configOverride?.wpAppPassword ?? savedCfg.wpAppPassword,
  ).trim();
  const preferProxy = Boolean(
    options?.configOverride?.useServerProxy ??
      savedCfg.useServerProxy ??
      isExtProxyDefaultEnabled(),
  );
  const hasDirect = Boolean(siteUrl && wpUsername && wpAppPassword);

  const prepared = await ensureCompressedJpegFile(file, file.name);
  const safeImei = sanitizeAsciiSlug(meta.imei, 'item');
  const timestamp = Date.now();
  const attachmentFilename = `used-${safeImei}-${timestamp}.jpg`;
  const directAuthHeader = hasDirect ? encodeBasicAuthHeader(wpUsername, wpAppPassword) : '';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WP_UPLOAD_TIMEOUT_MS);

  const postMedia = async (
    baseUrl: string,
    authHeader?: string,
  ): Promise<{ res: Response; rawText: string }> => {
    const isProxy = baseUrl.startsWith('/');
    const proxyHeaders = isProxy ? await getExtProxyAuthHeaders() : {};
    const headers: Record<string, string> = {
      'Content-Type': 'image/jpeg',
      'Content-Disposition': `attachment; filename="${attachmentFilename}"`,
      Accept: 'application/json',
      ...proxyHeaders,
    };
    if (authHeader) {
      headers.Authorization = authHeader;
    }
    const res = await fetcher(`${baseUrl}/media`, {
      method: 'POST',
      headers,
      body: prepared.file,
      signal: controller.signal,
    });
    const rawText = await res.text();
    return { res, rawText };
  };

  try {
    let usedProxy = false;
    let outcome: { res: Response; rawText: string } | null = null;

    if (preferProxy || !hasDirect) {
      try {
        const proxyTry = await postMedia(EXT_WP_MEDIA_PROXY_BASE);
        if (!isExtProxyRouteUnavailable(proxyTry.res, proxyTry.rawText)) {
          if (!(isExtProxyMissingServerSecrets(proxyTry.res, proxyTry.rawText) && hasDirect)) {
            outcome = proxyTry;
            usedProxy = true;
          }
        }
      } catch {
        // Если локальный прокси ещё не поднят и есть прямые ключи — ниже выполним fallback
      }

      if (!outcome && !hasDirect) {
        if (!siteUrl) {
          throw new Error(
            'Не указан URL сайта WordPress в Настройках → WooCommerce / Сайт (и серверный прокси /ext/wp-media ещё не активирован).',
          );
        }
        throw new Error(
          'Укажите логин и Пароль приложения WordPress в разделе Настройки → Сайт (либо активируйте серверный прокси /ext/wp-media в Nginx).',
        );
      }
    }

    if (!outcome && hasDirect) {
      try {
        outcome = await postMedia(`${siteUrl}/wp-json/wp/v2`, directAuthHeader);
        usedProxy = false;
      } catch (directErr) {
        // Если браузер заблокировал прямой запрос из-за CORS — прозрачно повторяем через /ext/wp-media
        try {
          const proxyFallback = await postMedia(EXT_WP_MEDIA_PROXY_BASE);
          if (!isExtProxyRouteUnavailable(proxyFallback.res, proxyFallback.rawText)) {
            outcome = proxyFallback;
            usedProxy = true;
          }
        } catch {
          // ignore fallback error, rethrow original
        }
        if (!outcome) {
          throw directErr;
        }
      }
    }

    if (!outcome) {
      throw new Error('Не удалось загрузить фото в WordPress REST API.');
    }

    const { res: uploadRes, rawText } = outcome;
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    if (!uploadRes.ok) {
      const apiMsg =
        (typeof parsed.message === 'string' && parsed.message.trim()) ||
        (typeof parsed.error === 'string' && parsed.error.trim()) ||
        '';
      throw new Error(translateWpRestError(null, uploadRes.status, apiMsg));
    }

    const wpMediaId = Number(parsed.id);
    const guidObj =
      parsed.guid && typeof parsed.guid === 'object'
        ? (parsed.guid as Record<string, unknown>)
        : null;
    const url = String(parsed.source_url || guidObj?.rendered || '').trim();

    if (!Number.isFinite(wpMediaId) || wpMediaId <= 0 || !url) {
      throw new Error('WordPress не вернул ID или публичный URL загруженного изображения.');
    }

    // Дополняем SEO-заголовок и alt-текст медиафайла (не прерывая процесс, если эндпоинт метаданных ограничен)
    if (meta.title.trim() || meta.altText.trim()) {
      const metaBaseUrl = usedProxy ? EXT_WP_MEDIA_PROXY_BASE : `${siteUrl}/wp-json/wp/v2`;
      const proxyMetaHeaders = usedProxy ? await getExtProxyAuthHeaders() : {};
      const metaHeaders: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
        Accept: 'application/json',
        ...proxyMetaHeaders,
      };
      if (!usedProxy && directAuthHeader) {
        metaHeaders.Authorization = directAuthHeader;
      }
      void fetcher(`${metaBaseUrl}/media/${wpMediaId}`, {
        method: 'POST',
        headers: metaHeaders,
        body: JSON.stringify({
          title: meta.title.trim(),
          alt_text: meta.altText.trim(),
        }),
      }).catch(() => undefined);
    }

    return { wpMediaId, url, viaProxy: usedProxy };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('WordPress') ||
        err.message.includes('Доступ') ||
        err.message.includes('Эндпоинт') ||
        err.message.includes('Браузер') ||
        err.message.includes('Не указан URL') ||
        err.message.includes('Укажите логин'))
    ) {
      throw err;
    }
    throw new Error(translateWpRestError(err));
  } finally {
    clearTimeout(timer);
  }
}

function buildWooAuthCandidates(cfg: WpMediaClientConfig): string[] {
  const candidates: string[] = [];
  if (cfg.wcConsumerKey.trim() && cfg.wcConsumerSecret.trim()) {
    candidates.push(encodeBasicAuthHeader(cfg.wcConsumerKey.trim(), cfg.wcConsumerSecret.trim()));
  }
  if (cfg.wpUsername.trim() && cfg.wpAppPassword.trim()) {
    candidates.push(encodeBasicAuthHeader(cfg.wpUsername.trim(), cfg.wpAppPassword.trim()));
  }
  return Array.from(new Set(candidates));
}

function toExtWcRelativePath(wpJsonPath: string): string {
  const stripped = wpJsonPath.replace(/^\/wp-json\/wc\/v3\b/i, '');
  return `${EXT_WC_PROXY_BASE}${stripped.startsWith('/') ? stripped : `/${stripped}`}`;
}

async function wooRestRequest<T>(params: {
  siteUrl: string;
  authHeaders: string[];
  preferProxy: boolean;
  method: 'GET' | 'PUT';
  path: string;
  body?: unknown;
  fetcher: typeof fetch;
}): Promise<T> {
  const invokeFetch = params.fetcher;
  const hasDirect = Boolean(params.siteUrl && params.authHeaders.length > 0);

  const tryProxyOnce = async (): Promise<{ matched: boolean; data?: T }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WC_API_TIMEOUT_MS);
    try {
      const proxyAuth = await getExtProxyAuthHeaders();
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...proxyAuth,
      };
      let payloadBody: string | undefined;
      if (params.body !== undefined && params.method !== 'GET') {
        headers['Content-Type'] = 'application/json; charset=utf-8';
        payloadBody = JSON.stringify(params.body);
      }

      const res = await invokeFetch(toExtWcRelativePath(params.path), {
        method: params.method,
        headers,
        body: payloadBody,
        signal: controller.signal,
      });
      const rawText = await res.text();
      if (
        isExtProxyRouteUnavailable(res, rawText) ||
        (isExtProxyMissingServerSecrets(res, rawText) && hasDirect)
      ) {
        return { matched: false };
      }

      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (!res.ok) {
        const rec = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
        const apiMsg =
          (rec && typeof rec.message === 'string' && rec.message.trim()) ||
          (rec && typeof rec.error === 'string' && rec.error.trim()) ||
          '';
        throw new Error(translateWpRestError(null, res.status, apiMsg));
      }

      return { matched: true, data: parsed as T };
    } finally {
      clearTimeout(timer);
    }
  };

  if (params.preferProxy || !hasDirect) {
    let proxyErr: Error | null = null;
    try {
      const proxyRes = await tryProxyOnce();
      if (proxyRes.matched) {
        return proxyRes.data as T;
      }
    } catch (err) {
      proxyErr = err instanceof Error ? err : new Error(translateWpRestError(err));
      if (!hasDirect) {
        throw proxyErr;
      }
    }

    if (!hasDirect) {
      throw new Error(
        'Не настроены ключи авторизации WordPress / WooCommerce (активируйте серверный прокси /ext/wc в Nginx или заполните Пароль приложения WordPress в Настройках).',
      );
    }
  }

  let lastError: Error | null = null;

  for (let idx = 0; idx < params.authHeaders.length; idx += 1) {
    const auth = params.authHeaders[idx];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WC_API_TIMEOUT_MS);

    try {
      const headers: Record<string, string> = {
        Authorization: auth,
        Accept: 'application/json',
      };
      let payloadBody: string | undefined;
      if (params.body !== undefined && params.method !== 'GET') {
        headers['Content-Type'] = 'application/json; charset=utf-8';
        payloadBody = JSON.stringify(params.body);
      }

      const res = await invokeFetch(`${params.siteUrl}${params.path}`, {
        method: params.method,
        headers,
        body: payloadBody,
        signal: controller.signal,
      });

      const rawText = await res.text();
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (!res.ok) {
        const apiMsg =
          parsed && typeof parsed === 'object' && 'message' in parsed
            ? String((parsed as { message?: unknown }).message)
            : '';
        lastError = new Error(translateWpRestError(null, res.status, apiMsg));
        // Если первая пара ключей вернула 401/403 и есть резервная Basic-авторизация — пробуем её
        if ((res.status === 401 || res.status === 403) && idx + 1 < params.authHeaders.length) {
          continue;
        }
        throw lastError;
      }

      return parsed as T;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(translateWpRestError(err));
      if (idx + 1 >= params.authHeaders.length) {
        // Автоматический fallback на серверный прокси /ext/wc при блокировке прямого запроса CORS
        if (!params.preferProxy) {
          try {
            const proxyFallback = await tryProxyOnce();
            if (proxyFallback.matched) {
              return proxyFallback.data as T;
            }
          } catch {
            // ignore fallback failure, throw original error
          }
        }
        throw lastError;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('Ошибка обращения к WooCommerce REST API.');
}

async function resolveWooProductIdForUsedItem(params: {
  item: UsedStockSyncTarget;
  itemId: string;
  siteUrl: string;
  authHeaders: string[];
  preferProxy: boolean;
  fetcher: typeof fetch;
}): Promise<number> {
  const { item, itemId, siteUrl, authHeaders, preferProxy, fetcher } = params;

  // 1. Явно переданный или ранее сохранённый wcProductId данного Б/У экземпляра
  const cachedMeta = getUsedItemMetaRecord(itemId, item.imei);
  const directWcId =
    typeof item.wcProductId === 'number' && item.wcProductId > 0
      ? Math.trunc(item.wcProductId)
      : cachedMeta?.wcProductId && cachedMeta.wcProductId > 0
        ? Math.trunc(cachedMeta.wcProductId)
        : null;

  if (directWcId) {
    return directWcId;
  }

  // 2. Поиск в WooCommerce по приоритетным артикулам Б/У экземпляра: U-{IMEI} -> IMEI -> SKU -> U-{S/N} -> S/N
  const cleanImei = String(item.imei ?? '').trim();
  const cleanSku = String(item.sku ?? '').trim();
  const cleanSerial = String(item.serialNo ?? '').trim();

  const skuCandidates = Array.from(
    new Set(
      [
        cleanImei ? `U-${cleanImei}` : '',
        cleanImei,
        cleanSku,
        cleanSerial ? `U-${cleanSerial}` : '',
        cleanSerial,
      ].filter(Boolean),
    ),
  );

  if (skuCandidates.length === 0) {
    throw new Error(
      'У Б/У товара не заполнены IMEI, S/N или Артикул (SKU) для сопоставления с карточкой WooCommerce.',
    );
  }

  for (const candidate of skuCandidates) {
    const found = await wooRestRequest<Array<{ id?: number; sku?: string }>>({
      siteUrl,
      authHeaders,
      preferProxy,
      method: 'GET',
      path: `/wp-json/wc/v3/products?sku=${encodeURIComponent(candidate)}&per_page=5`,
      fetcher,
    });

    if (Array.isArray(found) && found.length > 0) {
      const exact =
        found.find(
          (p) =>
            typeof p.id === 'number' &&
            String(p.sku ?? '')
              .trim()
              .toLowerCase() === candidate.toLowerCase(),
        ) ?? found.find((p) => typeof p.id === 'number' && p.id > 0);

      if (exact?.id && exact.id > 0) {
        return Math.trunc(exact.id);
      }
    }
  }

  throw new Error(
    `Карточка Б/У товара не найдена на сайте WooCommerce по кодам (${skuCandidates.join(', ')}). Проверьте SKU товара на сайте.`,
  );
}

/**
 * Загружает новые сжатые фото Б/У товара в WordPress Media и обновляет обложку + галерею карточки в WooCommerce (`PUT /products/{id}`).
 * Поддерживает как серверный Zero-CORS прокси Nginx (`/ext/wp-media` + `/ext/wc`), так и прямые ключи с fallback.
 * ЖЁСТКОЕ ПРАВИЛО: если товар НЕ является Б/У (`condition !== 'used'`) — немедленно прерывает выполнение без единого запроса к сайту.
 */
export async function syncUsedItemPhotosToWooCommerce(
  item: UsedStockSyncTarget,
  photos: StockPhotoItem[],
  options?: {
    configOverride?: Partial<WpMediaClientConfig>;
    fetcher?: typeof fetch;
    onProgress?: (info: { phase: 'upload' | 'bind'; done: number; total: number }) => void;
  },
): Promise<SyncUsedItemPhotosResult> {
  // ── ЖЁСТКАЯ ЗАЩИТА НОВЫХ ТОВАРОВ В ПЕРВОЙ СТРОКЕ ──
  if (!isStrictlyUsedStockItem(item)) {
    throw new Error(
      'Операция заблокирована: синхронизация живых фотографий с сайтом разрешена исключительно для товаров в состоянии «Б/У». Стандартные фото новых товаров в WooCommerce защищены от перезаписи.',
    );
  }

  if (!Array.isArray(photos) || photos.length === 0) {
    throw new Error('Добавьте хотя бы одну фотографию Б/У устройства перед отправкой на сайт.');
  }

  const fetcher: typeof fetch =
    options?.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const savedCfg = loadWpMediaConfig();
  const mergedCfg: WpMediaClientConfig = {
    ...savedCfg,
    ...(options?.configOverride ?? {}),
    siteUrl: normalizeWpSiteUrl(options?.configOverride?.siteUrl ?? savedCfg.siteUrl),
  };
  const preferProxy = Boolean(mergedCfg.useServerProxy ?? isExtProxyDefaultEnabled());
  const itemId = resolveSyncTargetItemId(item);
  const authHeaders = buildWooAuthCandidates(mergedCfg);

  // 1. Находим карточку Б/У товара в WooCommerce (через /ext/wc или прямой REST API с fallback)
  const wcProductId = await resolveWooProductIdForUsedItem({
    item,
    itemId,
    siteUrl: mergedCfg.siteUrl,
    authHeaders,
    preferProxy,
    fetcher,
  });

  // 2. Загружаем в WordPress все фото, у которых ещё нет wpMediaId
  const workingList: UnifiedStockPhotoEntry[] = photos.map((p, idx) => ({
    id: p.id || `photo-${Date.now()}-${idx}`,
    name: p.name || p.file?.name || `used-photo-${idx + 1}.jpg`,
    localBlobKey:
      p.localBlobKey ||
      (itemId && (p.blob || p.file)
        ? `${getStockPhotosIdbKey(itemId)}:${p.id || idx}`
        : undefined),
    blob: p.file ?? p.blob ?? null,
    wpMediaId: p.wpMediaId,
    url: p.url,
    isSynced: Boolean(p.isSynced && (p.wpMediaId || p.url)),
    originalSize: p.originalSize ?? p.file?.size ?? p.blob?.size ?? 0,
    compressedSize: p.compressedSize ?? p.file?.size ?? p.blob?.size ?? 0,
    savedPercent: p.savedPercent ?? 0,
    createdAt: p.createdAt || new Date().toISOString(),
  }));

  const needUploadCount = workingList.filter((p) => !p.wpMediaId && p.blob).length;
  let uploadedNewCount = 0;

  for (let idx = 0; idx < workingList.length; idx += 1) {
    const entry = workingList[idx];
    if (entry.wpMediaId && entry.wpMediaId > 0) {
      entry.isSynced = true;
      continue;
    }

    if (!entry.blob) {
      if (entry.url && /^https?:\/\/\S+$/i.test(entry.url)) {
        entry.isSynced = true;
        continue;
      }
      throw new Error(`Отсутствует локальный файл для фото №${idx + 1}. Перезагрузите снимок.`);
    }

    options?.onProgress?.({
      phase: 'upload',
      done: uploadedNewCount,
      total: Math.max(1, needUploadCount),
    });

    const fileToUpload =
      entry.blob instanceof File
        ? entry.blob
        : new File([entry.blob], entry.name || `used-${idx + 1}.jpg`, {
            type: entry.blob.type || 'image/jpeg',
            lastModified: Date.now(),
          });

    const codeLabel = item.imei || item.serialNo || item.sku || '';
    const titleLabel = [item.model, 'Б/У', codeLabel ? `(${codeLabel})` : '', `фото ${idx + 1}`]
      .filter(Boolean)
      .join(' ');
    const altLabel = `${item.model} Б/У — реальное фото устройства ${idx + 1}`;

    const uploaded = await uploadImageToWordPress(
      fileToUpload,
      {
        title: titleLabel,
        altText: altLabel,
        imei: item.imei || item.serialNo || item.sku || itemId,
      },
      {
        configOverride: mergedCfg,
        fetcher,
      },
    );

    entry.wpMediaId = uploaded.wpMediaId;
    entry.url = uploaded.url;
    entry.isSynced = true;
    uploadedNewCount += 1;

    options?.onProgress?.({
      phase: 'upload',
      done: uploadedNewCount,
      total: Math.max(1, needUploadCount),
    });

    // Сохраняем промежуточный wpMediaId сразу, чтобы при обрыве сети не дублировать медиа в WP
    if (itemId) {
      await saveUnifiedStockItemPhotos(itemId, workingList, {
        imei: item.imei,
        sku: item.sku,
        wcProductId,
        galleryOrderSynced: false,
      });
    }
  }

  // 3. Привязываем отсортированную галерею к карточке Б/У товара в WooCommerce (position: 0 — главное фото)
  options?.onProgress?.({
    phase: 'bind',
    done: uploadedNewCount,
    total: Math.max(1, needUploadCount),
  });

  const wcImagesPayload = workingList.map((entry, idx) =>
    entry.wpMediaId && entry.wpMediaId > 0
      ? { id: entry.wpMediaId, position: idx }
      : { src: entry.url, position: idx },
  );

  const updatedProduct = await wooRestRequest<{
    id?: number;
    images?: Array<{ id?: number; src?: string }>;
  }>({
    siteUrl: mergedCfg.siteUrl,
    authHeaders,
    preferProxy,
    method: 'PUT',
    path: `/wp-json/wc/v3/products/${wcProductId}`,
    body: {
      images: wcImagesPayload,
    },
    fetcher,
  });

  // Подхватываем финальные публичные ссылки из ответа WooCommerce (если CDN/WP нормализовал URL)
  if (Array.isArray(updatedProduct?.images)) {
    updatedProduct.images.forEach((remoteImg, idx) => {
      if (!workingList[idx]) return;
      if (typeof remoteImg.id === 'number' && remoteImg.id > 0) {
        workingList[idx].wpMediaId = remoteImg.id;
      }
      if (typeof remoteImg.src === 'string' && remoteImg.src.trim()) {
        workingList[idx].url = remoteImg.src.trim();
      }
      workingList[idx].isSynced = true;
    });
  }

  const nowIso = new Date().toISOString();
  const savedPhotos = itemId
    ? await saveUnifiedStockItemPhotos(itemId, workingList, {
        imei: item.imei,
        sku: item.sku,
        wcProductId,
        galleryOrderSynced: true,
        lastSyncedAt: nowIso,
      })
    : workingList;

  return {
    wcProductId,
    uploadedNewCount,
    totalGalleryCount: savedPhotos.length,
    coverUrl: savedPhotos[0]?.url ?? null,
    photos: savedPhotos,
  };
}

export function stockRowToUsedSyncTarget(
  row: StockRow,
  overrides?: Partial<Pick<UsedStockSyncTarget, 'condition' | 'sku' | 'imei' | 'serialNo' | 'model'>>,
): UsedStockSyncTarget {
  return {
    id: getStockPhotoItemId(row),
    rowId: row.rowId,
    unitId: row.unitId,
    productId: row.productId,
    model: overrides?.model ?? row.model,
    condition: overrides?.condition ?? row.conditionKind,
    conditionKind:
      overrides?.condition !== undefined
        ? overrides.condition === 'used' || overrides.condition === 'Б/У'
          ? 'used'
          : 'new'
        : row.conditionKind,
    conditionLabel: row.conditionLabel,
    sku: overrides?.sku ?? row.sku,
    imei: overrides?.imei ?? row.imei,
    serialNo: overrides?.serialNo ?? row.serialNo,
    wcProductId: row.wcProductId ?? null,
  };
}
