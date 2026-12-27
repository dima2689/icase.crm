import type { StockRow } from '../../api/types';
import { cleanImeiDigits } from '../../utils/format';
import { parseUsedComment } from '../../components/stock/UsedConditionChips';

export type AvitoCardFormat = 'avito_4_3' | 'square_1_1';

export interface AvitoCardDimensions {
  width: number;
  height: number;
  label: string;
}

export const AVITO_CARD_FORMATS: Readonly<Record<AvitoCardFormat, AvitoCardDimensions>> = {
  avito_4_3: {
    width: 1200,
    height: 900,
    label: 'Авито (4:3)',
  },
  square_1_1: {
    width: 1080,
    height: 1080,
    label: 'Квадрат (1:1)',
  },
} as const;

export const AVITO_CARD_PALETTE = {
  canvasBg: '#F8FAFC',
  surfaceWhite: '#FFFFFF',
  borderSubtle: '#E2E8F0',
  borderMuted: '#CBD5E1',
  limeAccent: '#A3E635',
  limeBorder: '#84CC16',
  limeSoftBg: '#F7FEE7',
  limeSoftBorder: '#BEF264',
  blueAccent: '#2563EB',
  blueSoftBg: '#EFF6FF',
  blueSoftBorder: '#BFDBFE',
  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',
} as const;

export interface AvitoCardRenderOptions {
  format: AvitoCardFormat;
  title: string;
  priceRub: number;
  batteryPercent?: number | string | null;
  conditionBadge?: string | null;
  subtitle?: string | null;
  image?: HTMLImageElement | ImageBitmap | null;
  showWarranty: boolean;
  showDataTransfer: boolean;
  showAddress: boolean;
  showBatteryBadge: boolean;
  addressText?: string;
}

const CYRILLIC_TO_SLUG: Readonly<Record<string, string>> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

/**
 * Форматирует цену для плашки Авито-карточки (например, 74990 -> "74 990 ₽").
 */
export function formatAvitoCardPrice(priceRub: number): string {
  const num = Number(priceRub);
  if (!Number.isFinite(num) || num <= 0) {
    return 'По запросу';
  }
  const rounded = Math.round(num);
  const grouped = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${grouped} ₽`;
}

/**
 * Формирует текст плашки АКБ или возвращает `null`, если АКБ пустой / скрыт тумблером.
 */
export function formatAvitoBatteryBadge(
  batteryPercent: number | string | null | undefined,
  showBatteryBadge = true,
): string | null {
  if (!showBatteryBadge) return null;
  if (batteryPercent === null || batteryPercent === undefined || batteryPercent === '') {
    return null;
  }
  const pct = Math.round(Number(batteryPercent));
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
    return null;
  }
  return `АКБ ${pct}%`;
}

/**
 * Определяет аккуратный бейдж состояния Б/У устройства (Идеал / Отличное / Микроцарапины / Б/У).
 */
export function extractAvitoConditionBadge(
  commentOrCondition?: string | null,
  fallbackRawCondition?: string | null,
): string {
  const parsed = parseUsedComment(commentOrCondition);
  if (parsed.condition) {
    return parsed.condition;
  }
  const raw = `${commentOrCondition ?? ''} ${fallbackRawCondition ?? ''}`.toLowerCase();
  if (raw.includes('идеал')) return 'Идеал';
  if (raw.includes('отличн')) return 'Отличное';
  if (raw.includes('микроцарапин')) return 'Микроцарапины';
  if (raw.includes('хорош')) return 'Хорошее';
  return 'Б/У • Оригинал';
}

/**
 * Собирает краткую строку комплектации / комментария из карточки Б/У товара без дублирования состояния.
 */
export function extractAvitoSubtitleFromRow(
  row: Pick<StockRow, 'kit' | 'note' | 'diagnostics'>,
): string {
  const source = (row.note || row.kit || '').trim();
  const parsed = parseUsedComment(source);
  const parts: string[] = [];
  if (parsed.kit.length > 0) {
    parts.push(`Комплект: ${parsed.kit.join(', ')}`);
  }
  if (parsed.manualText) {
    parts.push(parsed.manualText);
  }
  if (parts.length === 0 && row.diagnostics?.trim()) {
    parts.push(row.diagnostics.trim());
  }
  return parts.join(' • ');
}

/**
 * Генерирует безопасное имя файла `icase-avito-{slug}-{imeiLast4}.png`.
 */
export function buildAvitoCardFilename(
  modelTitle: string,
  imeiOrSerial?: string | null,
): string {
  const rawLower = String(modelTitle ?? '')
    .trim()
    .toLowerCase();

  const transliterated = Array.from(rawLower)
    .map((ch) => CYRILLIC_TO_SLUG[ch] ?? ch)
    .join('');

  const slug =
    transliterated
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-{2,}/g, '-')
      .slice(0, 60)
      .replace(/-+$/g, '') || 'device';

  const cleanCode = String(imeiOrSerial ?? '').trim();
  const hasLetters = /[a-zA-Z]/.test(cleanCode);
  const digits = cleanImeiDigits(cleanCode);
  const alnum = cleanCode.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const last4 =
    !hasLetters && digits.length >= 4
      ? digits.slice(-4)
      : alnum.length >= 4
        ? alnum.slice(-4)
        : 'used';

  return `icase-avito-${slug}-${last4}.png`;
}

/**
 * Чистая функция переноса длинного текста по ширине `maxWidth` с ограничением числа строк `maxLines`
 * и аккуратным многоточием на последней строке.
 */
export function wrapLines(
  text: string,
  maxWidth: number,
  measureWidth: (sample: string) => number,
  maxLines = 3,
): string[] {
  const normalized = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized || maxLines <= 0 || maxWidth <= 0) {
    return [];
  }

  const words = normalized.split(' ');
  const rawLines: string[] = [];
  let currentLine = '';

  const splitOversizedWord = (word: string): string[] => {
    const chunks: string[] = [];
    let buf = '';
    for (const ch of Array.from(word)) {
      const next = buf + ch;
      if (buf.length > 0 && measureWidth(next) > maxWidth) {
        chunks.push(buf);
        buf = ch;
      } else {
        buf = next;
      }
    }
    if (buf) chunks.push(buf);
    return chunks;
  };

  for (const word of words) {
    if (!currentLine) {
      if (measureWidth(word) <= maxWidth) {
        currentLine = word;
      } else {
        const parts = splitOversizedWord(word);
        for (let i = 0; i < parts.length - 1; i += 1) {
          rawLines.push(parts[i]);
        }
        currentLine = parts[parts.length - 1] ?? '';
      }
      continue;
    }

    const candidate = `${currentLine} ${word}`;
    if (measureWidth(candidate) <= maxWidth) {
      currentLine = candidate;
    } else {
      rawLines.push(currentLine);
      if (measureWidth(word) <= maxWidth) {
        currentLine = word;
      } else {
        const parts = splitOversizedWord(word);
        for (let i = 0; i < parts.length - 1; i += 1) {
          rawLines.push(parts[i]);
        }
        currentLine = parts[parts.length - 1] ?? '';
      }
    }
  }

  if (currentLine) {
    rawLines.push(currentLine);
  }

  if (rawLines.length <= maxLines) {
    return rawLines;
  }

  const kept = rawLines.slice(0, maxLines);
  const overflowRemainder = [kept[maxLines - 1], ...rawLines.slice(maxLines)].join(' ');
  let trimmedLast = overflowRemainder;

  while (trimmedLast.length > 1 && measureWidth(`${trimmedLast}…`) > maxWidth) {
    const lastSpace = trimmedLast.lastIndexOf(' ');
    if (lastSpace > 0 && measureWidth(`${trimmedLast.slice(0, lastSpace)}…`) <= maxWidth) {
      trimmedLast = trimmedLast.slice(0, lastSpace);
      break;
    }
    trimmedLast = trimmedLast.slice(0, -1).trimEnd();
  }

  kept[maxLines - 1] = `${trimmedLast.replace(/[.,;•·\s-]+$/, '')}…`;
  return kept;
}

export interface RoundedRectStyle {
  fill?: string;
  stroke?: string;
  lineWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetY?: number;
}

function buildRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Отрисовка скруглённого прямоугольника с заливкой, тенью и обводкой.
 */
export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  style: RoundedRectStyle = {},
): void {
  ctx.save();
  buildRoundedRectPath(ctx, x, y, width, height, radius);

  if (style.fill) {
    if (style.shadowColor) {
      ctx.shadowColor = style.shadowColor;
      ctx.shadowBlur = style.shadowBlur ?? 18;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = style.shadowOffsetY ?? 6;
    }
    ctx.fillStyle = style.fill;
    ctx.fill();
  }

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  if (style.stroke && (style.lineWidth ?? 1) > 0) {
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.lineWidth ?? 1;
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Отрисовка фото внутри скруглённого фрейма в режиме `object-fit: cover` с аккуратным центрированием.
 */
export function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement | ImageBitmap,
  x: number,
  y: number,
  width: number,
  height: number,
  radius = 24,
): void {
  const srcW =
    'naturalWidth' in image && image.naturalWidth > 0 ? image.naturalWidth : image.width;
  const srcH =
    'naturalHeight' in image && image.naturalHeight > 0 ? image.naturalHeight : image.height;
  if (srcW <= 0 || srcH <= 0) return;

  const targetRatio = width / height;
  const sourceRatio = srcW / srcH;

  let cropW = srcW;
  let cropH = srcH;
  let cropX = 0;
  let cropY = 0;

  if (sourceRatio > targetRatio) {
    cropW = srcH * targetRatio;
    cropX = (srcW - cropW) / 2;
  } else if (sourceRatio < targetRatio) {
    cropH = srcW / targetRatio;
    cropY = (srcH - cropH) / 2;
  }

  ctx.save();
  buildRoundedRectPath(ctx, x, y, width, height, radius);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, cropX, cropY, cropW, cropH, x, y, width, height);
  ctx.restore();
}

/**
 * Отрисовка многострочного текста с автопереносом и возвратом итоговой нижней координаты.
 */
export function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 3,
): { lines: string[]; bottomY: number; height: number } {
  const lines = wrapLines(text, maxWidth, (sample) => ctx.measureText(sample).width, maxLines);
  ctx.save();
  ctx.textBaseline = 'top';
  lines.forEach((line, index) => {
    ctx.fillText(line, x, y + index * lineHeight);
  });
  ctx.restore();
  const totalHeight = lines.length * lineHeight;
  return {
    lines,
    bottomY: y + totalHeight,
    height: totalHeight,
  };
}

/**
 * CORS-безопасная загрузка изображения для HTML5 Canvas:
 * - если передан локальный `Blob` / `File` (из IndexedDB или FileButton) — грузит через `URL.createObjectURL`;
 * - если передан внешний HTTP(S) URL — обязательно включает `img.crossOrigin = 'anonymous'`.
 */
function loadImageFromBlobOrUrl(
  resolvedSrc: string,
  useAnonymousCors: boolean,
  tempObjectUrlToRevoke?: string | null,
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const cleanup = () => {
      if (tempObjectUrlToRevoke) {
        URL.revokeObjectURL(tempObjectUrlToRevoke);
      }
    };
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new Error('Не удалось загрузить фотографию для отрисовки карточки'));
    };
    if (useAnonymousCors) {
      img.crossOrigin = 'anonymous';
    }
    img.src = resolvedSrc;
  });
}

export async function loadCorsSafeImage(source: Blob | string): Promise<HTMLImageElement> {
  if (source instanceof Blob) {
    const tempObjectUrl = URL.createObjectURL(source);
    return loadImageFromBlobOrUrl(tempObjectUrl, false, tempObjectUrl);
  }

  const cleanUrl = String(source ?? '').trim();
  if (!cleanUrl) {
    throw new Error('Пустой адрес фотографии');
  }

  if (cleanUrl.startsWith('data:') || cleanUrl.startsWith('blob:')) {
    return loadImageFromBlobOrUrl(cleanUrl, false, null);
  }

  // Для внешних HTTP(S) ссылок сначала скачиваем Blob по CORS, исключая Tainted Canvas SecurityError
  if (/^https?:\/\//i.test(cleanUrl) && typeof globalThis.fetch === 'function') {
    try {
      const response = await globalThis.fetch(cleanUrl, {
        mode: 'cors',
        credentials: 'omit',
      });
      if (response.ok) {
        const fetchedBlob = await response.blob();
        if (fetchedBlob.size > 0) {
          const blobUrl = URL.createObjectURL(fetchedBlob);
          return await loadImageFromBlobOrUrl(blobUrl, false, blobUrl);
        }
      }
    } catch {
      // Переходим к прямой загрузке с crossOrigin = 'anonymous'
    }
  }

  return loadImageFromBlobOrUrl(cleanUrl, true, null);
}

function drawPhotoPlaceholder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  drawRoundedRect(ctx, x, y, width, height, radius, {
    fill: '#F1F5F9',
    stroke: AVITO_CARD_PALETTE.borderSubtle,
    lineWidth: 2,
  });

  const phoneW = Math.round(Math.min(width, height) * 0.24);
  const phoneH = Math.round(phoneW * 1.88);
  const phoneX = Math.round(x + (width - phoneW) / 2);
  const phoneY = Math.round(y + (height - phoneH) / 2 - 22);

  drawRoundedRect(ctx, phoneX, phoneY, phoneW, phoneH, 26, {
    fill: '#FFFFFF',
    stroke: '#CBD5E1',
    lineWidth: 3,
  });

  // Dynamic Island
  drawRoundedRect(
    ctx,
    Math.round(phoneX + phoneW * 0.33),
    phoneY + 14,
    Math.round(phoneW * 0.34),
    10,
    5,
    { fill: '#94A3B8' },
  );

  ctx.save();
  ctx.fillStyle = AVITO_CARD_PALETTE.textMuted;
  ctx.font = '600 20px Montserrat, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('Выберите или загрузите фото устройства', x + width / 2, phoneY + phoneH + 24);
  ctx.restore();
}

/**
 * Главный рендерер фирменной карточки Б/У товара для Авито / Telegram на HTML5 `<canvas>`.
 */
export async function renderAvitoCardToCanvas(
  canvas: HTMLCanvasElement,
  options: AvitoCardRenderOptions,
): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // продолжаем с доступным системным fallback при нестандартном окружении
    }
  }

  const dims = AVITO_CARD_FORMATS[options.format] ?? AVITO_CARD_FORMATS.avito_4_3;
  const W = dims.width;
  const H = dims.height;
  const isSquare = options.format === 'square_1_1';

  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, W, H);

  // 1. Светлый фон карточки (#F8FAFC) + мягкое декоративное свечение в правом верхнем углу
  ctx.fillStyle = AVITO_CARD_PALETTE.canvasBg;
  ctx.fillRect(0, 0, W, H);

  const pad = isSquare ? 34 : 36;
  const gap = isSquare ? 24 : 28;
  const innerW = W - pad * 2;
  const innerH = H - pad * 2;

  // Левая колонка (~55% ширины) под живое фото, правая (~45% ширины) под Bento-инфопанель
  const photoW = Math.round((innerW - gap) * 0.545);
  const photoH = innerH;
  const photoX = pad;
  const photoY = pad;
  const frameRadius = 24;

  // 2. Левая колонка: фото Б/У устройства в скруглённой рамке (border-radius: 24px, object-fit: cover)
  drawRoundedRect(ctx, photoX, photoY, photoW, photoH, frameRadius, {
    fill: AVITO_CARD_PALETTE.surfaceWhite,
    shadowColor: 'rgba(15, 23, 42, 0.06)',
    shadowBlur: 22,
    shadowOffsetY: 8,
  });

  if (options.image) {
    drawCoverImage(ctx, options.image, photoX, photoY, photoW, photoH, frameRadius);
    drawRoundedRect(ctx, photoX, photoY, photoW, photoH, frameRadius, {
      stroke: 'rgba(15, 23, 42, 0.08)',
      lineWidth: 2,
    });
  } else {
    drawPhotoPlaceholder(ctx, photoX, photoY, photoW, photoH, frameRadius);
  }

  // Плашки поверх фото в левом верхнем углу: кислотно-зелёная «АКБ XX%» + бейдж состояния
  const batteryText = formatAvitoBatteryBadge(options.batteryPercent, options.showBatteryBadge);
  const conditionText = (options.conditionBadge ?? '').trim();
  let badgeCursorX = photoX + 20;
  const badgeY = photoY + 20;
  const overlayPillH = 44;

  if (batteryText) {
    ctx.save();
    ctx.font = '700 19px Montserrat, sans-serif';
    const textW = Math.ceil(ctx.measureText(batteryText).width);
    const pillW = textW + 34;

    drawRoundedRect(ctx, badgeCursorX, badgeY, pillW, overlayPillH, 22, {
      fill: AVITO_CARD_PALETTE.limeAccent,
      stroke: AVITO_CARD_PALETTE.limeBorder,
      lineWidth: 1.5,
      shadowColor: 'rgba(15, 23, 42, 0.18)',
      shadowBlur: 12,
      shadowOffsetY: 4,
    });

    ctx.fillStyle = AVITO_CARD_PALETTE.textPrimary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(batteryText, badgeCursorX + pillW / 2, badgeY + overlayPillH / 2 + 1);
    ctx.restore();

    badgeCursorX += pillW + 10;
  }

  if (conditionText) {
    ctx.save();
    ctx.font = '700 18px Montserrat, sans-serif';
    const maxCondW = Math.max(120, photoW - (badgeCursorX - photoX) - 20);
    const condLines = wrapLines(
      conditionText,
      maxCondW - 32,
      (s) => ctx.measureText(s).width,
      1,
    );
    const label = condLines[0] ?? conditionText;
    const textW = Math.ceil(ctx.measureText(label).width);
    const pillW = textW + 32;

    drawRoundedRect(ctx, badgeCursorX, badgeY, pillW, overlayPillH, 22, {
      fill: 'rgba(255, 255, 255, 0.95)',
      stroke: AVITO_CARD_PALETTE.borderSubtle,
      lineWidth: 1.5,
      shadowColor: 'rgba(15, 23, 42, 0.14)',
      shadowBlur: 12,
      shadowOffsetY: 4,
    });

    ctx.fillStyle = AVITO_CARD_PALETTE.textPrimary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, badgeCursorX + pillW / 2, badgeY + overlayPillH / 2 + 1);
    ctx.restore();
  }

  // 3. Правая колонка (~45% ширины): чистая белая Bento-панель
  const rightX = photoX + photoW + gap;
  const rightW = W - pad - rightX;
  const rightY = pad;
  const rightH = innerH;
  const inPad = isSquare ? 26 : 30;
  const contentX = rightX + inPad;
  const contentW = rightW - inPad * 2;

  drawRoundedRect(ctx, rightX, rightY, rightW, rightH, frameRadius, {
    fill: AVITO_CARD_PALETTE.surfaceWhite,
    stroke: AVITO_CARD_PALETTE.borderSubtle,
    lineWidth: 1.5,
    shadowColor: 'rgba(15, 23, 42, 0.04)',
    shadowBlur: 18,
    shadowOffsetY: 6,
  });

  let cursorY = rightY + inPad;

  // 3.1 Верхняя строка: логотип «iCase» (#2563EB) + гео-плашка «Дзержинск • ТЦ «Союз», 1 этаж»
  const logoW = 104;
  const logoH = 38;
  drawRoundedRect(ctx, contentX, cursorY, logoW, logoH, 12, {
    fill: AVITO_CARD_PALETTE.blueAccent,
  });

  ctx.save();
  ctx.font = '700 21px Montserrat, sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('iCase', contentX + logoW / 2, cursorY + logoH / 2 + 1);
  ctx.restore();

  if (options.showAddress) {
    const geoText = (options.addressText ?? '').trim() || 'Дзержинск • ТЦ «Союз», 1 этаж';
    const geoX = contentX + logoW + 10;
    const availGeoW = Math.max(120, contentW - logoW - 10);

    ctx.save();
    ctx.font = '700 13.5px Montserrat, sans-serif';
    const fittedGeo =
      wrapLines(geoText, availGeoW - 22, (s) => ctx.measureText(s).width, 1)[0] ?? geoText;
    const geoPillW = Math.min(availGeoW, Math.ceil(ctx.measureText(fittedGeo).width) + 24);

    drawRoundedRect(ctx, geoX, cursorY, geoPillW, logoH, 12, {
      fill: AVITO_CARD_PALETTE.blueSoftBg,
      stroke: AVITO_CARD_PALETTE.blueSoftBorder,
      lineWidth: 1.2,
    });

    ctx.fillStyle = AVITO_CARD_PALETTE.blueAccent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fittedGeo, geoX + geoPillW / 2, cursorY + logoH / 2 + 1);
    ctx.restore();
  }

  cursorY += logoH + (isSquare ? 26 : 24);

  // 3.2 Заголовок модели: крупно Montserrat Bold (автоперенос на 2–3 строки без вылезания)
  const cleanTitle = options.title.trim() || 'Устройство Apple Б/У';
  const titleFontSize = cleanTitle.length > 44 ? 32 : isSquare ? 35 : 37;
  const titleLineHeight = Math.round(titleFontSize * 1.24);

  ctx.save();
  ctx.font = `700 ${titleFontSize}px Montserrat, sans-serif`;
  ctx.fillStyle = AVITO_CARD_PALETTE.textPrimary;
  const titleDrawn = drawWrappedText(
    ctx,
    cleanTitle,
    contentX,
    cursorY,
    contentW,
    titleLineHeight,
    3,
  );
  ctx.restore();

  cursorY = titleDrawn.bottomY + (isSquare ? 24 : 22);

  // 3.3 Блок цены в контрастной кислотно-зелёной плашке (#A3E635 + тёмный текст #0F172A)
  const priceBoxH = isSquare ? 112 : 106;
  drawRoundedRect(ctx, contentX, cursorY, contentW, priceBoxH, 20, {
    fill: AVITO_CARD_PALETTE.limeAccent,
    stroke: AVITO_CARD_PALETTE.limeBorder,
    lineWidth: 1.5,
  });

  ctx.save();
  ctx.fillStyle = AVITO_CARD_PALETTE.textPrimary;
  ctx.font = '700 13px Montserrat, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText('ЦЕНА ПО АКЦИИ / В НАЛИЧИИ', contentX + 22, cursorY + 16);

  const formattedPrice = formatAvitoCardPrice(options.priceRub);
  let priceFontSize = isSquare ? 46 : 48;
  ctx.font = `700 ${priceFontSize}px Montserrat, sans-serif`;
  while (priceFontSize > 30 && ctx.measureText(formattedPrice).width > contentW - 44) {
    priceFontSize -= 2;
    ctx.font = `700 ${priceFontSize}px Montserrat, sans-serif`;
  }
  ctx.fillText(formattedPrice, contentX + 22, cursorY + 38);
  ctx.restore();

  cursorY += priceBoxH + (isSquare ? 22 : 18);

  // 3.4 Ключевые преимущества (2 фирменные плашки)
  const benefitBoxH = isSquare ? 72 : 66;

  if (options.showWarranty) {
    drawRoundedRect(ctx, contentX, cursorY, contentW, benefitBoxH, 16, {
      fill: AVITO_CARD_PALETTE.limeSoftBg,
      stroke: AVITO_CARD_PALETTE.limeSoftBorder,
      lineWidth: 1.5,
    });

    // Круглый кислотно-зелёный маркер галочки
    const iconSize = 36;
    const iconX = contentX + 16;
    const iconY = Math.round(cursorY + (benefitBoxH - iconSize) / 2);
    drawRoundedRect(ctx, iconX, iconY, iconSize, iconSize, 18, {
      fill: AVITO_CARD_PALETTE.limeAccent,
    });

    ctx.save();
    ctx.fillStyle = AVITO_CARD_PALETTE.textPrimary;
    ctx.font = '700 20px Montserrat, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✓', iconX + iconSize / 2, iconY + iconSize / 2 + 1);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '700 18.5px Montserrat, sans-serif';
    ctx.fillStyle = AVITO_CARD_PALETTE.textPrimary;
    ctx.fillText('ГАРАНТИЯ 1 ГОД', iconX + iconSize + 14, cursorY + 13);

    ctx.font = '500 13.5px Montserrat, sans-serif';
    ctx.fillStyle = AVITO_CARD_PALETTE.textSecondary;
    ctx.fillText('Официальный чек и гарантийный талон магазина', iconX + iconSize + 14, cursorY + 38);
    ctx.restore();

    cursorY += benefitBoxH + 12;
  }

  if (options.showDataTransfer) {
    drawRoundedRect(ctx, contentX, cursorY, contentW, benefitBoxH, 16, {
      fill: AVITO_CARD_PALETTE.blueSoftBg,
      stroke: AVITO_CARD_PALETTE.blueSoftBorder,
      lineWidth: 1.5,
    });

    const iconSize = 36;
    const iconX = contentX + 16;
    const iconY = Math.round(cursorY + (benefitBoxH - iconSize) / 2);
    drawRoundedRect(ctx, iconX, iconY, iconSize, iconSize, 18, {
      fill: AVITO_CARD_PALETTE.blueAccent,
    });

    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 18px Montserrat, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', iconX + iconSize / 2, iconY + iconSize / 2 + 1);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '700 17px Montserrat, sans-serif';
    ctx.fillStyle = AVITO_CARD_PALETTE.textPrimary;
    const giftHeader =
      wrapLines(
        '🎁 ПЕРЕНОС ДАННЫХ В ПОДАРОК',
        contentW - (iconSize + 44),
        (s) => ctx.measureText(s).width,
        1,
      )[0] ?? '🎁 ПЕРЕНОС ДАННЫХ В ПОДАРОК';
    ctx.fillText(giftHeader, iconX + iconSize + 14, cursorY + 13);

    ctx.font = '500 13.5px Montserrat, sans-serif';
    ctx.fillStyle = AVITO_CARD_PALETTE.textSecondary;
    ctx.fillText('Перенесём фото, контакты и настроим iCloud', iconX + iconSize + 14, cursorY + 38);
    ctx.restore();

    cursorY += benefitBoxH + 12;
  }

  // 3.5 Нижний блок: комплектация/комментарий (1–2 строки) и подпись «Проверка перед покупкой • Trade-In»
  const footerLineY = rightY + rightH - inPad - 24;
  const cleanSubtitle = (options.subtitle ?? '').trim();

  if (cleanSubtitle) {
    ctx.save();
    ctx.font = '500 15px Montserrat, sans-serif';
    const subLines = wrapLines(
      cleanSubtitle,
      contentW - 28,
      (s) => ctx.measureText(s).width,
      2,
    );
    const subLineH = 21;
    const subBoxH = subLines.length * subLineH + 22;
    const maxSubY = footerLineY - subBoxH - 14;
    const subBoxY = Math.max(cursorY + 4, maxSubY);

    if (subBoxY + subBoxH <= footerLineY - 8) {
      drawRoundedRect(ctx, contentX, subBoxY, contentW, subBoxH, 14, {
        fill: AVITO_CARD_PALETTE.canvasBg,
        stroke: AVITO_CARD_PALETTE.borderSubtle,
        lineWidth: 1,
      });

      ctx.fillStyle = AVITO_CARD_PALETTE.textSecondary;
      ctx.textBaseline = 'top';
      subLines.forEach((line, idx) => {
        ctx.fillText(line, contentX + 14, subBoxY + 11 + idx * subLineH);
      });
    }
    ctx.restore();
  }

  // Тонкая разделительная линия и финальная строка доверия
  ctx.save();
  ctx.strokeStyle = AVITO_CARD_PALETTE.borderSubtle;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(contentX, footerLineY - 8);
  ctx.lineTo(contentX + contentW, footerLineY - 8);
  ctx.stroke();

  ctx.fillStyle = AVITO_CARD_PALETTE.blueAccent;
  ctx.beginPath();
  ctx.arc(contentX + 6, footerLineY + 10, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '700 14.5px Montserrat, sans-serif';
  ctx.fillStyle = AVITO_CARD_PALETTE.textMuted;
  ctx.textBaseline = 'top';
  ctx.fillText('Проверка перед покупкой • Trade-In', contentX + 18, footerLineY + 2);
  ctx.restore();
}

/**
 * Освобождает видеопамять и буфер HTML5 `<canvas>` при закрытии модалки.
 */
export function releaseCanvasMemory(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    const ctx = canvas.getContext('2d');
    if (ctx && canvas.width > 0 && canvas.height > 0) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Игнорируем ошибки освобождения холста в headless окружениях
  }
}

function canvasToBlobRaw(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Не удалось сформировать PNG-изображение из Canvas'));
        }
      }, 'image/png');
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Экспортирует текущий `<canvas>` в `Blob` (`image/png`) с защитой от `SecurityError` (Tainted Canvas):
 * если внешнее изображение вызвало CORS-блокировку чтения пикселей, автоматически перерисовывает
 * карточку в чистый fallback-макет без внешнего фото и возвращает валидный PNG без падения.
 */
export async function exportCanvasToPngBlob(
  canvas: HTMLCanvasElement,
  fallbackOptions?: AvitoCardRenderOptions,
): Promise<Blob> {
  try {
    return await canvasToBlobRaw(canvas);
  } catch (err) {
    const isSecurityErr =
      err instanceof Error &&
      (err.name === 'SecurityError' || /tainted|security|cross-origin/i.test(err.message));
    if (isSecurityErr && fallbackOptions) {
      await renderAvitoCardToCanvas(canvas, {
        ...fallbackOptions,
        image: null,
      });
      return canvasToBlobRaw(canvas);
    }
    throw err;
  }
}
