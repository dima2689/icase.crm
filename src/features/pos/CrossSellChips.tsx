import { memo, useMemo, useState } from 'react';
import { Box, Button, Group, Text } from '@mantine/core';
import Fuse from 'fuse.js';
import {
  Check,
  Copy,
  Plus,
  ShieldCheck,
  SmartphoneCharging,
  Zap,
} from 'lucide-react';
import type { CatalogItem } from '../../api/types';
import { formatMoney } from '../../utils/format';
import { playScanSuccess } from '../../utils/scannerAudio';
import type { SaleLineItemForm } from '../../validators/sale.schema';

export type CrossSellCategoryKey =
  | 'glass'
  | 'case'
  | 'charger'
  | 'data_transfer'
  | 'camera_lens';

export interface CrossSellSuggestion {
  id: string;
  category: CrossSellCategoryKey;
  /** Короткая подпись для компактного чипса */
  label: string;
  /** Полное наименование позиции для добавления в чек */
  itemName: string;
  price: number;
  /** Привязка к реальной позиции склада/услуг точки (высший приоритет) */
  catalogItem: CatalogItem | null;
  productId: string | null;
  sku: string;
  availableQty: number | null;
  /** Тип fallback-позиции, если точного товара нет на остатках точки */
  fallbackKind: 'goods' | 'service';
}

import { stripRecognizedColorsFromText } from '../../services/stock/tacDatabase';

const ACCESSORY_OR_SERVICE_EXCLUSION_REGEX =
  /(?:^|[\s(«"/-])(стекл|пленк|плёнк|гидрогел|hydrogel|чехол|чехл|кейс|case|bumper|накладк|кабел|шнур|провод|адаптер|блок\s*питан|сзу|азу|зарядн|зарядк|charger|power\s*bank|powerbank|повербанк|внешн\S*\s+аккум|ремешок|браслет|наушник|airpods|earpods|galaxy\s*buds|buds\s*\d|гарнитур|переходник|хаб|держател|стилус|apple\s*pencil|airtag|брелок|наклейк|поклейк|установк|перенос\s*данн|настройк|ремонт|замен\S+\s|диагностик|чистк|защит\S*\s+камер|линз)/i;

const PRIMARY_DEVICE_REGEX =
  /(?<![a-zа-яё0-9])(iphone|ipad|macbook|apple\s*watch|watch\s*(?:series|ultra|se|\d{1,2})|galaxy\s*(?:s\d{2}|a\d{2}|m\d{2}|z\s*(?:fold|flip)|fold|flip|tab|watch)|xiaomi|redmi|poco|pixel\s*\d|honor|huawei|matepad|matebook|realme|oneplus|nothing\s*phone|thinkpad|zenbook|смартфон|телефон|планшет|ноутбук|ультрабук|смарт-час|умные\s*час)/iu;

/**
 * Определяет, является ли строка корзины основным устройством
 * (смартфон, планшет, смарт-часы, ноутбук), для которого нужно показать чипсы допродаж.
 * Исключает услуги, кабели, чехлы, стёкла, блоки питания, наушники и прочие аксессуары.
 */
export function isPrimaryDeviceForCrossSell(item: {
  name: string;
  kind?: 'product' | 'service';
  customKind?: 'goods' | 'service';
  categoryName?: string;
}): boolean {
  if (item.kind === 'service' || item.customKind === 'service') {
    return false;
  }

  const cleanName = String(item.name ?? '').trim();
  if (!cleanName) return false;

  const combined = `${cleanName} ${item.categoryName ?? ''}`.trim();
  if (ACCESSORY_OR_SERVICE_EXCLUSION_REGEX.test(cleanName)) {
    return false;
  }
  if (
    item.categoryName &&
    /(?<![a-zа-яё0-9])(аксессуар|услуг|сервис|запчаст|кабел|чехл|чехол|стекл|пленк|плёнк|заряд)/iu.test(
      item.categoryName,
    )
  ) {
    return false;
  }

  return PRIMARY_DEVICE_REGEX.test(combined);
}

const COLOR_AND_META_STRIP_PATTERNS: readonly RegExp[] = [
  /\((?:б\/?у|новый|new|used|витрина|обмен|trade[\s-]?in)[^)]*\)/giu,
  /(?<![a-zа-яё0-9])(?:б\/?у\s*отличное|б\/?у\s*идеал|б\/?у|новый)(?![a-zа-яё0-9])/giu,
  /(?<![a-zа-яё0-9])(?:\d{1,2}\s*\/\s*)?\d{2,4}\s*(?:gb|гб|tb|тб)(?![a-zа-яё0-9])/giu,
  /(?<![a-zа-яё0-9])(?:1|2)\s*(?:tb|тб)(?![a-zа-яё0-9])/giu,
  /(?<![a-zа-яё0-9])(?:dual\s*sim|nano[\s-]*sim|esim|sim\s*\+\s*esim|global|ростест|eac|рст|ru\/a|zp\/a|ll\/a|ch\/a)(?![a-zа-яё0-9])/giu,
  /\b(?:natural|blue|black|white|desert|Titanium|space\s*black|space\s*gray|space\s*grey|midnight|starlight|deep\s*purple|sierra\s*blue|alpine\s*green|pacific\s*blue|graphite|gold|silver|pink|yellow|green|teal|ultramarine|coral|red|purple|phantom\s*black|cream|lavender|violet|gray|grey|beige|orange|mint|sage)\b/gi,
  /(?<![a-zа-яё0-9])(?:натуральн[а-яё]*|пустынн[а-яё]*|титан[а-яё]*|черн[а-яё]*|чёрн[а-яё]*|бел[а-яё]*|син[а-яё]*|голуб[а-яё]*|зелен[а-яё]*|зелён[а-яё]*|фиолетов[а-яё]*|розов[а-яё]*|золот[а-яё]*|серебр[а-яё]*|сер[а-яё]*|бежев[а-яё]*|желт[а-яё]*|жёлт[а-яё]*|красн[а-яё]*|оранжев[а-яё]*|ультрамарин[а-яё]*|лаванд[а-яё]*|шалфей[а-яё]*)(?![a-zа-яё0-9])/giu,
];

/**
 * Извлекает чистое базовое название модели из полного названия товара:
 * - "Apple iPhone 15 Pro 256GB Natural Titanium" -> "iPhone 15 Pro"
 * - "Смартфон Samsung Galaxy S24 Ultra 12/512GB Titanium Black" -> "Galaxy S24 Ultra"
 */
export function extractBaseDeviceModel(rawName: string): string {
  let working = String(rawName ?? '').trim();
  if (!working) return 'Устройство';

  // Убираем общие родовые префиксы
  working = working.replace(
    /^(?:смартфон|телефон|планшет|ноутбук|ультрабук|умные\s+часы|смарт-часы)\s+/i,
    '',
  );

  // Убираем ведущий бренд Apple / Samsung перед узнаваемой линейкой (iPhone, iPad, MacBook, Galaxy)
  working = working.replace(/^apple\s+(?=(?:iphone|ipad|macbook|watch)\b)/i, '');
  working = working.replace(/^samsung\s+(?=galaxy\b)/i, '');

  working = stripRecognizedColorsFromText(working);
  for (const pattern of COLOR_AND_META_STRIP_PATTERNS) {
    working = working.replace(pattern, ' ');
  }

  working = working
    .replace(/\b(?:m[1-4]\s*(?:pro|max|ultra)?)\b.*$/i, (m) => m.trim())
    .replace(/[•·,|/\\()[\]]+/g, ' ')
    .replace(/\s*-\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return working || String(rawName ?? '').trim();
}

interface ParsedModelSignature {
  family: 'iphone' | 'ipad' | 'macbook' | 'watch' | 'galaxy' | 'xiaomi' | 'pixel' | 'other';
  genToken: string;
  hasPro: boolean;
  hasMax: boolean;
  hasPlus: boolean;
  hasUltra: boolean;
  hasMini: boolean;
  hasFe: boolean;
  hasAir: boolean;
}

function parseModelSignature(text: string): ParsedModelSignature | null {
  const lower = text.toLowerCase();
  let family: ParsedModelSignature['family'] = 'other';
  if (lower.includes('iphone')) family = 'iphone';
  else if (lower.includes('ipad')) family = 'ipad';
  else if (lower.includes('macbook')) family = 'macbook';
  else if (lower.includes('watch')) family = 'watch';
  else if (lower.includes('galaxy')) family = 'galaxy';
  else if (/\b(?:xiaomi|redmi|poco)\b/.test(lower)) family = 'xiaomi';
  else if (lower.includes('pixel')) family = 'pixel';
  else return null;

  const genMatch =
    /\b(?:iphone|ipad|macbook|watch|series|galaxy|redmi|poco|xiaomi|pixel)\s*(?:note\s*)?([a-z]?\d{1,2}[a-z]?|se)\b/i.exec(
      lower,
    ) || /\b(s\d{2}|a\d{2}|z\s*fold\s*\d?|z\s*flip\s*\d?|\d{2})\b/i.exec(lower);

  const genToken = (genMatch?.[1] ?? '').replace(/\s+/g, '').toLowerCase();

  return {
    family,
    genToken,
    hasPro: /\bpro\b/.test(lower),
    hasMax: /\bmax\b/.test(lower),
    hasPlus: /\bplus\b|\+/.test(lower),
    hasUltra: /\bultra\b/.test(lower),
    hasMini: /\bmini\b/.test(lower),
    hasFe: /\bfe\b/.test(lower),
    hasAir: /\bair\b/.test(lower),
  };
}

/**
 * Проверяет, не относится ли аксессуар из каталога к ДРУГОЙ модели устройства
 * (например, чехол от iPhone 16 Pro не должен предлагаться к iPhone 15 Pro или iPhone 16 Pro Max).
 * Универсальные аксессуары/услуги без указания чужой модели допускаются.
 */
function isCandidateCompatibleWithModel(
  deviceSig: ParsedModelSignature | null,
  candidateName: string,
  requireExactModelMatch: boolean,
): boolean {
  const candSig = parseModelSignature(candidateName);
  if (!candSig) {
    return !requireExactModelMatch;
  }
  if (!deviceSig) return true;
  if (candSig.family !== deviceSig.family) return false;
  if (deviceSig.genToken && candSig.genToken && candSig.genToken !== deviceSig.genToken) {
    return false;
  }
  if (candSig.hasPro !== deviceSig.hasPro) return false;
  if (candSig.hasMax !== deviceSig.hasMax) return false;
  if (candSig.hasPlus !== deviceSig.hasPlus) return false;
  if (candSig.hasUltra !== deviceSig.hasUltra) return false;
  if (candSig.hasMini !== deviceSig.hasMini) return false;
  if (candSig.hasFe !== deviceSig.hasFe) return false;
  if (candSig.hasAir !== deviceSig.hasAir) return false;
  return true;
}

function shortenChipTitle(raw: string, maxLen = 28): string {
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export interface BuildCrossSellParams {
  deviceName: string;
  deviceCategoryName?: string;
  deviceKind?: 'product' | 'service';
  catalogItems: readonly CatalogItem[];
}

/**
 * Генерирует 5 умных предложений допродаж (стекло, чехол, блок питания, перенос данных, защита камер)
 * с приоритетным поиском реальных позиций в наличии на текущей точке через `fuse.js`.
 */
export function buildCrossSellSuggestions(
  params: BuildCrossSellParams,
): CrossSellSuggestion[] {
  if (
    !isPrimaryDeviceForCrossSell({
      name: params.deviceName,
      kind: params.deviceKind,
      categoryName: params.deviceCategoryName,
    })
  ) {
    return [];
  }

  const baseModel = extractBaseDeviceModel(params.deviceName);
  const deviceSig = parseModelSignature(baseModel);
  const lowerDevice = `${params.deviceName} ${baseModel}`.toLowerCase();
  const isApple =
    /\b(?:apple|iphone|ipad|macbook|watch)\b/.test(lowerDevice) ||
    deviceSig?.family === 'iphone' ||
    deviceSig?.family === 'ipad' ||
    deviceSig?.family === 'macbook';
  const isMacBook = deviceSig?.family === 'macbook' || lowerDevice.includes('macbook');

  const availableProducts = params.catalogItems.filter(
    (it) =>
      it.kind === 'product' &&
      it.availableQty > 0 &&
      it.price > 0 &&
      !isPrimaryDeviceForCrossSell({ name: it.name, kind: it.kind, categoryName: it.categoryName }),
  );

  const availableServices = params.catalogItems.filter(
    (it) => it.kind === 'service' && it.price >= 0,
  );

  const pickedCatalogKeys = new Set<string>();

  const pickBestProductViaFuse = (
    pool: CatalogItem[],
    query: string,
    requireModelMatch: boolean,
  ): CatalogItem | null => {
    const compatible = pool.filter(
      (item) =>
        !pickedCatalogKeys.has(item.key) &&
        isCandidateCompatibleWithModel(deviceSig, item.name, requireModelMatch),
    );
    if (compatible.length === 0) return null;

    const fuse = new Fuse(compatible, {
      keys: [
        { name: 'name', weight: 0.7 },
        { name: 'model', weight: 0.2 },
        { name: 'sku', weight: 0.1 },
      ],
      threshold: 0.55,
      ignoreLocation: true,
      includeScore: true,
    });

    const hits = fuse.search(query);
    if (hits.length > 0 && hits[0]) {
      pickedCatalogKeys.add(hits[0].item.key);
      return hits[0].item;
    }

    // Если в пуле уже отфильтрованы совместимые по категории позиции (например, универсальный адаптер 20W)
    if (!requireModelMatch && compatible.length > 0) {
      pickedCatalogKeys.add(compatible[0].key);
      return compatible[0];
    }
    return null;
  };

  const pickBestServiceViaFuse = (
    pool: CatalogItem[],
    query: string,
  ): CatalogItem | null => {
    const freePool = pool.filter((s) => !pickedCatalogKeys.has(s.key));
    if (freePool.length === 0) return null;
    const fuse = new Fuse(freePool, {
      keys: ['name'],
      threshold: 0.48,
      ignoreLocation: true,
    });
    const hits = fuse.search(query);
    if (hits.length > 0 && hits[0]) {
      pickedCatalogKeys.add(hits[0].item.key);
      return hits[0].item;
    }
    return null;
  };

  const suggestions: CrossSellSuggestion[] = [];

  // 1. Защитное стекло / плёнка на экран
  if (!isMacBook) {
    const glassPool = availableProducts.filter(
      (p) =>
        /стекл|пленк|плёнк|гидрогел|hydrogel/i.test(p.name) &&
        !/камер|линз/i.test(p.name),
    );
    const matchedModelGlass =
      pickBestProductViaFuse(glassPool, `Защитное стекло ${baseModel}`, true) ??
      pickBestProductViaFuse(glassPool, 'Защитное стекло гидрогелевая пленка', false);

    const matchedGlassService = !matchedModelGlass
      ? availableServices.find(
          (s) =>
            !pickedCatalogKeys.has(s.key) &&
            /стекл|пленк|плёнк|гидрогел/i.test(s.name),
        ) ?? null
      : null;

    if (matchedGlassService) {
      pickedCatalogKeys.add(matchedGlassService.key);
    }

    const realGlass = matchedModelGlass ?? matchedGlassService;
    suggestions.push({
      id: `cs-glass-${realGlass?.key ?? baseModel}`,
      category: 'glass',
      label: realGlass
        ? shortenChipTitle(realGlass.name)
        : shortenChipTitle(`Стекло ${baseModel}`),
      itemName: realGlass ? realGlass.name : `Защитное стекло 3D ${baseModel}`,
      price: realGlass ? realGlass.price : 990,
      catalogItem: realGlass,
      productId: realGlass?.productId ?? null,
      sku: realGlass?.sku ?? '',
      availableQty: realGlass?.kind === 'product' ? realGlass.availableQty : null,
      fallbackKind: 'goods',
    });
  }

  // 2. Чехол / MagSafe
  const casePool = availableProducts.filter((p) =>
    /чехол|case|силикон|накладк|кейс|сумк/i.test(p.name),
  );
  const matchedCase = pickBestProductViaFuse(
    casePool,
    `${isApple && !isMacBook ? 'Чехол MagSafe' : 'Чехол'} ${baseModel}`,
    true,
  );
  const fallbackCaseTitle = isMacBook
    ? `Чехол-папка ${baseModel}`
    : isApple && deviceSig?.family === 'iphone'
      ? `Чехол MagSafe ${baseModel}`
      : `Чехол силиконовый ${baseModel}`;
  const fallbackCasePrice = isApple && deviceSig?.family === 'iphone' ? 1490 : 990;

  suggestions.push({
    id: `cs-case-${matchedCase?.key ?? baseModel}`,
    category: 'case',
    label: matchedCase
      ? shortenChipTitle(matchedCase.name)
      : shortenChipTitle(fallbackCaseTitle),
    itemName: matchedCase ? matchedCase.name : fallbackCaseTitle,
    price: matchedCase ? matchedCase.price : fallbackCasePrice,
    catalogItem: matchedCase,
    productId: matchedCase?.productId ?? null,
    sku: matchedCase?.sku ?? '',
    availableQty: matchedCase ? matchedCase.availableQty : null,
    fallbackKind: 'goods',
  });

  // 3. Блок питания 20W / 25W / ЗУ
  const chargerPool = availableProducts.filter((p) =>
    /адаптер|блок\s*питан|зарядн\S*\s*устройств|сзу|\b20w\b|\b25w\b|\b30w\b|\b35w\b|\b45w\b/i.test(
      p.name,
    ),
  );
  const preferredChargerQuery = isApple
    ? 'Адаптер блок питания Apple 20W USB-C'
    : 'Блок питания Samsung 25W USB-C';
  const matchedCharger = pickBestProductViaFuse(chargerPool, preferredChargerQuery, false);
  const fallbackChargerName = isApple
    ? 'Блок питания USB-C 20W'
    : 'Блок питания USB-C 25W';

  suggestions.push({
    id: `cs-charger-${matchedCharger?.key ?? (isApple ? '20w' : '25w')}`,
    category: 'charger',
    label: matchedCharger
      ? shortenChipTitle(matchedCharger.name)
      : shortenChipTitle(fallbackChargerName),
    itemName: matchedCharger ? matchedCharger.name : fallbackChargerName,
    price: matchedCharger ? matchedCharger.price : 1990,
    catalogItem: matchedCharger,
    productId: matchedCharger?.productId ?? null,
    sku: matchedCharger?.sku ?? '',
    availableQty: matchedCharger ? matchedCharger.availableQty : null,
    fallbackKind: 'goods',
  });

  // 4. Услуга «Перенос данных и настройка»
  const transferSvcPool = availableServices.filter((s) =>
    /перенос|настройк|icloud|учетн|учётн/i.test(s.name),
  );
  const matchedTransferSvc =
    pickBestServiceViaFuse(transferSvcPool, 'Перенос данных и настройка') ??
    (transferSvcPool.find((s) => !pickedCatalogKeys.has(s.key)) ?? null);
  if (matchedTransferSvc) {
    pickedCatalogKeys.add(matchedTransferSvc.key);
  }

  suggestions.push({
    id: `cs-transfer-${matchedTransferSvc?.key ?? 'default'}`,
    category: 'data_transfer',
    label: matchedTransferSvc
      ? shortenChipTitle(matchedTransferSvc.name)
      : 'Перенос данных',
    itemName: matchedTransferSvc ? matchedTransferSvc.name : 'Перенос данных и настройка',
    price: matchedTransferSvc ? matchedTransferSvc.price : 990,
    catalogItem: matchedTransferSvc,
    productId: null,
    sku: '',
    availableQty: null,
    fallbackKind: 'service',
  });

  // 5. Защитное стекло камеры / плёнка
  const lensPool = availableProducts.filter((p) =>
    /камер|линз|пленк|плёнк|гидрогел/i.test(p.name),
  );
  const matchedLens =
    pickBestProductViaFuse(lensPool, `Защита камер ${baseModel}`, true) ??
    availableServices.find(
      (s) =>
        !pickedCatalogKeys.has(s.key) &&
        /пленк|плёнк|гидрогел|наклейк|поклейк/i.test(s.name),
    ) ??
    null;

  suggestions.push({
    id: `cs-lens-${matchedLens?.key ?? baseModel}`,
    category: 'camera_lens',
    label: matchedLens ? shortenChipTitle(matchedLens.name) : 'Защита камер',
    itemName: matchedLens ? matchedLens.name : `Защита камер ${baseModel}`,
    price: matchedLens ? matchedLens.price : 490,
    catalogItem: matchedLens,
    productId: matchedLens?.productId ?? null,
    sku: matchedLens?.sku ?? '',
    availableQty: matchedLens?.kind === 'product' ? matchedLens.availableQty : null,
    fallbackKind: 'goods',
  });

  return suggestions.slice(0, 5);
}

function renderCategoryIcon(category: CrossSellCategoryKey, added: boolean) {
  if (added) {
    return <Check size={13} color="#059669" />;
  }
  switch (category) {
    case 'glass':
    case 'camera_lens':
      return <ShieldCheck size={13} />;
    case 'case':
      return <SmartphoneCharging size={13} />;
    case 'charger':
      return <Zap size={13} />;
    case 'data_transfer':
      return <Copy size={13} />;
  }
}

export interface CrossSellChipsProps {
  deviceLine: SaleLineItemForm;
  cartItems: readonly SaleLineItemForm[];
  catalogItems: readonly CatalogItem[];
  onSelectSuggestion: (suggestion: CrossSellSuggestion) => void;
}

export const CrossSellChips = memo(function CrossSellChips({
  deviceLine,
  cartItems,
  catalogItems,
  onSelectSuggestion,
}: CrossSellChipsProps) {
  const [clickedIds, setClickedIds] = useState<Set<string>>(() => new Set());

  const suggestions = useMemo(
    () =>
      buildCrossSellSuggestions({
        deviceName: deviceLine.name,
        deviceKind: deviceLine.kind,
        catalogItems,
      }),
    [deviceLine.name, deviceLine.kind, catalogItems],
  );

  const inCartSignature = cartItems
    .map((item) => `${item.productId ? String(item.productId) : ''}:${item.name.trim().toLowerCase()}`)
    .join('');

  const inCartLookup = useMemo(() => {
    const productIds = new Set<string>();
    const lowerNames = new Set<string>();
    for (const item of cartItems) {
      if (item.productId) {
        productIds.add(String(item.productId));
      }
      lowerNames.add(item.name.trim().toLowerCase());
    }
    return { productIds, lowerNames };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inCartSignature]);

  if (suggestions.length === 0) {
    return null;
  }

  return (
    <Box
      pt={4}
      mt={2}
      data-testid="pos-cross-sell-chips"
      style={{
        borderTop: '1px dashed #E2E8F0',
        minWidth: 0,
        maxWidth: '100%',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <Text size="10px" fw={700} c="dimmed" mb={3}>
        Добавить к покупке:
      </Text>

      <div className="pos-cross-sell-scroll">
        <Group wrap="nowrap" gap={6} py={2}>
          {suggestions.map((suggestion) => {
            const isAdded =
              clickedIds.has(suggestion.id) ||
              Boolean(
                suggestion.productId &&
                  inCartLookup.productIds.has(String(suggestion.productId)),
              ) ||
              inCartLookup.lowerNames.has(suggestion.itemName.trim().toLowerCase());

            const priceTag =
              suggestion.price <= 0 ? 'Подарок' : `+${formatMoney(suggestion.price)}`;

            return (
              <Button
                key={suggestion.id}
                type="button"
                size="compact-xs"
                radius="xl"
                variant={isAdded ? 'light' : 'default'}
                color={isAdded ? 'teal' : 'blue'}
                disabled={isAdded}
                data-testid={`cross-sell-chip-${suggestion.category}`}
                leftSection={renderCategoryIcon(suggestion.category, isAdded)}
                rightSection={!isAdded ? <Plus size={11} /> : undefined}
                onClick={() => {
                  if (isAdded) return;
                  playScanSuccess();
                  setClickedIds((prev) => {
                    const next = new Set(prev);
                    next.add(suggestion.id);
                    return next;
                  });
                  onSelectSuggestion(suggestion);
                }}
                styles={{
                  root: {
                    flexShrink: 0,
                    backgroundColor: isAdded ? '#ECFDF5' : '#FFFFFF',
                    borderColor: isAdded ? '#A7F3D0' : '#E2E8F0',
                    color: isAdded ? '#065F46' : '#0F172A',
                    fontWeight: 600,
                    height: 26,
                    paddingInline: 9,
                  },
                }}
              >
                <span className="tabular-nums">
                  {suggestion.label} · {priceTag}
                </span>
              </Button>
            );
          })}
        </Group>
      </div>
    </Box>
  );
});
