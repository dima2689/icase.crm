import type { StockRow } from '../../api/types';
import { getUsedItemPhotoSummarySync } from '../../services/stock/stockPhotoStorage';
import { areColorsEquivalent, extractColorFromText } from '../../services/stock/tacDatabase';
import {
  extractDeviceSpecs,
  loadMarketingConfig,
  type MarketingExportConfig,
} from '../../services/marketingConfig';

const AVITO_TITLE_MAX_LEN = 50;

/**
 * Строго экранирует XML-спецсимволы (&, <, >, ", ') и удаляет недопустимые управляющие байты XML 1.0.
 */
export function escapeXml(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapXmlCdata(rawText: string): string {
  const sanitized = String(rawText ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/]]>/g, ']]]]><![CDATA[>');
  return `<![CDATA[${sanitized}]]>`;
}

export interface AvitoCategoryMapping {
  category:
    | 'Телефоны'
    | 'Товары для компьютера'
    | 'Аудио и видео'
    | 'Бытовая техника';
  goodsType: string;
}

export function resolveAvitoCategoryAndGoodsType(
  row: Pick<StockRow, 'model' | 'categoryName'>,
): AvitoCategoryMapping {
  const combined = `${row.categoryName ?? ''} ${row.model ?? ''}`.toLowerCase();

  // 1. Бытовая техника и уход (Dyson, фены, стайлеры, пылесосы)
  if (
    combined.includes('dyson') ||
    combined.includes('стайлер') ||
    combined.includes('фен') ||
    combined.includes('выпрямител') ||
    combined.includes('пылесос') ||
    combined.includes('увлажнител') ||
    combined.includes('бытов')
  ) {
    const goodsType = combined.includes('пылесос')
      ? 'Пылесосы'
      : 'Для индивидуального ухода';
    return {
      category: 'Бытовая техника',
      goodsType,
    };
  }

  // 2. Аудио и видео (наушники, AirPods, колонки, Яндекс Станции, ТВ, камеры)
  if (
    combined.includes('airpods') ||
    combined.includes('наушник') ||
    combined.includes('колонк') ||
    combined.includes('яндекс станц') ||
    combined.includes('акустик') ||
    combined.includes('саундбар') ||
    combined.includes('телевизор') ||
    combined.includes('проектор') ||
    combined.includes('gopro') ||
    combined.includes('экшн-камер') ||
    combined.includes('аудио') ||
    combined.includes('видео')
  ) {
    const goodsType =
      combined.includes('airpods') || combined.includes('наушник')
        ? 'Наушники'
        : combined.includes('колонк') || combined.includes('яндекс станц') || combined.includes('акустик')
          ? 'Акустика, колонки, сабвуферы'
          : 'Аксессуары';
    return {
      category: 'Аудио и видео',
      goodsType,
    };
  }

  // 3. Компьютерная техника, ноутбуки, планшеты, периферия
  if (
    combined.includes('macbook') ||
    combined.includes('imac') ||
    combined.includes('mac mini') ||
    combined.includes('ноутбук') ||
    combined.includes('компьютер') ||
    combined.includes('монитор') ||
    combined.includes('клавиатур') ||
    combined.includes('мышь') ||
    combined.includes('роутер') ||
    combined.includes('ssd') ||
    combined.includes('ipad') ||
    combined.includes('планшет')
  ) {
    return {
      category: 'Товары для компьютера',
      goodsType: 'Аксессуары',
    };
  }

  // 4. Аксессуары к смартфонам -> категория «Телефоны», GoodsType «Аксессуары»
  if (
    combined.includes('чехол') ||
    combined.includes('стекло') ||
    combined.includes('пленк') ||
    combined.includes('плёнк') ||
    combined.includes('кабель') ||
    combined.includes('заряд') ||
    combined.includes('адаптер') ||
    combined.includes('блок питан') ||
    combined.includes('ремешок') ||
    combined.includes('держател') ||
    combined.includes('powerbank') ||
    combined.includes('повербанк') ||
    combined.includes('картхолдер') ||
    combined.includes('аксессуар')
  ) {
    return {
      category: 'Телефоны',
      goodsType: 'Аксессуары',
    };
  }

  // 5. Смартфоны и мобильные телефоны -> определяем бренд для <GoodsType>
  let brand = 'Другой';
  if (/\b(?:iphone|apple)\b/i.test(combined)) brand = 'iPhone';
  else if (/\b(?:samsung|galaxy)\b/i.test(combined)) brand = 'Samsung';
  else if (/\b(?:xiaomi|redmi|poco)\b/i.test(combined)) brand = 'Xiaomi';
  else if (/\b(?:google|pixel)\b/i.test(combined)) brand = 'Google';
  else if (/\bhonor\b/i.test(combined)) brand = 'Honor';
  else if (/\bhuawei\b/i.test(combined)) brand = 'Huawei';
  else if (/\brealme\b/i.test(combined)) brand = 'Realme';
  else if (/\boneplus\b/i.test(combined)) brand = 'OnePlus';
  else if (/\bnothing\b/i.test(combined)) brand = 'Nothing';
  else if (/\basus\b/i.test(combined)) brand = 'ASUS';
  else if (/\bsony\b/i.test(combined)) brand = 'Sony';

  return {
    category: 'Телефоны',
    goodsType: brand,
  };
}

/**
 * Формирует заголовок объявления для Авито (строго до 50 символов с аккуратной обрезкой по словам).
 */
export function buildAvitoTitle(row: StockRow): string {
  const specs = extractDeviceSpecs(row);
  let base = String(row.model ?? '')
    .replace(/\s+/g, ' ')
    .trim();

  const lowerBase = base.toLowerCase();
  if (
    specs.storageDisplay &&
    !lowerBase.includes(specs.storageDisplay.toLowerCase().replace(/\s+/g, '')) &&
    !/(?<![a-zа-яё0-9])(32|64|128|256|512|1024)\s*(gb|гб)(?![a-zа-яё0-9])/iu.test(base) &&
    !/(?<![a-zа-яё0-9])[12]\s*(tb|тб)(?![a-zа-яё0-9])/iu.test(base)
  ) {
    base = `${base} ${specs.storageDisplay}`.trim();
  }

  const existingBaseColor = extractColorFromText(base);
  const alreadyHasEquivalentColor =
    lowerBase.includes(specs.colorDisplay.toLowerCase()) ||
    (Boolean(existingBaseColor) &&
      Boolean(specs.colorDisplay) &&
      areColorsEquivalent(existingBaseColor, specs.colorDisplay));

  if (
    specs.colorDisplay &&
    !alreadyHasEquivalentColor &&
    base.length + 1 + specs.colorDisplay.length <= AVITO_TITLE_MAX_LEN
  ) {
    base = `${base} ${specs.colorDisplay}`.trim();
  }

  if (!base) {
    base = 'Устройство из каталога магазина';
  }

  if (base.length <= AVITO_TITLE_MAX_LEN) {
    return base;
  }

  const sliced = base.slice(0, AVITO_TITLE_MAX_LEN);
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace >= 24) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

function buildAvitoDescription(row: StockRow, config: MarketingExportConfig): string {
  const specs = extractDeviceSpecs(row);
  const lines: string[] = [row.model.trim()];

  const specParts = [
    specs.avitoMemorySize && `Память: ${specs.avitoMemorySize}`,
    specs.avitoColor && `Цвет: ${specs.avitoColor}`,
  ].filter(Boolean);
  if (specParts.length > 0) {
    lines.push(specParts.join(' • '));
  }

  lines.push('');

  if (row.conditionKind === 'used') {
    const cond =
      row.rawCondition && row.rawCondition.toLowerCase() !== 'used'
        ? row.rawCondition
        : 'Отличное, полностью проверено';
    lines.push(`• Состояние: Б/У (${cond})`);
    if (row.batteryHealth != null && row.batteryHealth > 0) {
      lines.push(`• Остаточная ёмкость аккумулятора (АКБ): ${Math.round(row.batteryHealth)}%`);
    }
    if (row.kit && row.kit.trim()) {
      lines.push(`• Комплект: ${row.kit.trim()}`);
    }
    if (row.diagnostics && row.diagnostics.trim()) {
      lines.push(`• Проверка сервиса: ${row.diagnostics.trim()}`);
    }
  } else {
    lines.push('• Состояние: Новое устройство, 100% оригинал, не активировано');
  }

  if (row.note && row.note.trim()) {
    lines.push(`• Дополнительно: ${row.note.trim()}`);
  }

  lines.push('');
  lines.push('Преимущества покупки в нашем магазине:');
  lines.push('✓ Гарантия 1 год от магазина с выдачей чека и гарантийного талона');
  lines.push('✓ Бесплатный перенос всех данных и настройка устройства в подарок');
  lines.push('✓ Выгодный Trade-In — примем ваше старое устройство в зачёт стоимости');
  lines.push('');
  lines.push(`Магазин ${config.storeName}: ${config.storeAddress || config.avitoAddress}`);
  lines.push('Звоните или пишите в чат Авито — забронируем устройство за вами!');

  return lines.join('\n');
}

function collectHttpImageUrls(
  row: StockRow,
  extraUrlsByRowId?: Record<string, string[]>,
): string[] {
  const syncedUsedUrls =
    row.conditionKind === 'used' ? getUsedItemPhotoSummarySync(row).publicUrls : [];
  const candidates = [
    ...syncedUsedUrls,
    ...(Array.isArray(row.photoPaths) ? row.photoPaths : []),
    ...(extraUrlsByRowId?.[row.rowId] ?? []),
  ];
  const valid: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const trimmed = String(raw ?? '').trim();
    if (/^https?:\/\/\S+$/i.test(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      valid.push(trimmed);
    }
  }
  return valid.slice(0, 10);
}

export interface GenerateAvitoXmlOptions {
  photoUrlsByRowId?: Record<string, string[]>;
}

/**
 * Генерирует валидный XML-фид стандарта Авито Автозагрузка v3 (<Ads formatVersion="3" target="Avito.ru">).
 */
export function generateAvitoXml(
  items: StockRow[],
  config?: MarketingExportConfig,
  options?: GenerateAvitoXmlOptions,
): string {
  const cfg = config ?? loadMarketingConfig();
  const usedIds = new Set<string>();

  const adBlocks: string[] = [];

  for (const row of items) {
    const baseIdRaw = (
      row.imei ||
      row.serialNo ||
      row.sku ||
      row.unitId ||
      row.rowId ||
      row.productId
    )
      .trim()
      .replace(/\s+/g, '-');

    let uniqueId = baseIdRaw || `item-${adBlocks.length + 1}`;
    let dupCounter = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${baseIdRaw}-${dupCounter}`;
      dupCounter += 1;
    }
    usedIds.add(uniqueId);

    const { category, goodsType } = resolveAvitoCategoryAndGoodsType(row);
    const specs = extractDeviceSpecs(row);
    const title = buildAvitoTitle(row);
    const description = buildAvitoDescription(row, cfg);
    const conditionText =
      row.conditionKind === 'used' ? cfg.avitoConditionUsed : cfg.avitoConditionNew;
    const integerPrice = Math.max(0, Math.round(Number(row.price) || 0));
    const imageUrls = collectHttpImageUrls(row, options?.photoUrlsByRowId);

    const tags: string[] = [
      `    <Id>${escapeXml(uniqueId)}</Id>`,
      `    <ListingFee>${escapeXml(cfg.avitoListingFee)}</ListingFee>`,
      `    <AdType>Товар приобретен на продажу</AdType>`,
      `    <Category>${escapeXml(category)}</Category>`,
      `    <GoodsType>${escapeXml(goodsType)}</GoodsType>`,
      `    <Condition>${escapeXml(conditionText)}</Condition>`,
      `    <Title>${escapeXml(title)}</Title>`,
      `    <Description>${wrapXmlCdata(description)}</Description>`,
      `    <Price>${integerPrice}</Price>`,
      `    <Address>${escapeXml(cfg.avitoAddress)}</Address>`,
      `    <ContactPhone>${escapeXml(cfg.avitoContactPhone)}</ContactPhone>`,
      `    <ManagerName>${escapeXml(cfg.avitoManagerName)}</ManagerName>`,
    ];

    if (specs.avitoMemorySize) {
      tags.push(`    <MemorySize>${escapeXml(specs.avitoMemorySize)}</MemorySize>`);
    }
    if (specs.avitoColor) {
      tags.push(`    <Color>${escapeXml(specs.avitoColor)}</Color>`);
    }
    if (imageUrls.length > 0) {
      const imageChildren = imageUrls
        .map((url) => `      <Image url="${escapeXml(url)}"/>`)
        .join('\n');
      tags.push(`    <Images>\n${imageChildren}\n    </Images>`);
    }

    adBlocks.push(`  <Ad>\n${tags.join('\n')}\n  </Ad>`);
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Ads formatVersion="3" target="Avito.ru">',
    ...adBlocks,
    '</Ads>',
  ].join('\n');
}

export function downloadAvitoXmlFeed(
  items: StockRow[],
  config?: MarketingExportConfig,
): { xml: string; filename: string; count: number } {
  const xml = generateAvitoXml(items, config);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `avito-feed-${dateStamp}.xml`;

  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);

  return {
    xml,
    filename,
    count: items.length,
  };
}
