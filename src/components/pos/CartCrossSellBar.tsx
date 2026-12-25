import { memo, useMemo, useState } from 'react';
import { ActionIcon, Badge, Box, Button, Group, Text } from '@mantine/core';
import { ChevronDown, ChevronUp, Plus, Sparkles, Wrench } from 'lucide-react';
import type { CatalogItem } from '../../api/types';
import { formatMoney } from '../../utils/format';
import type { SaleLineItemForm } from '../../validators/sale.schema';

export interface QuickServicePreset {
  name: string;
  price: number;
}

const ACCESSORY_BUCKETS = [
  { key: 'glass', patterns: ['стекл', 'пленк', 'плёнк', 'glass'] },
  { key: 'case', patterns: ['чехол', 'чехл', 'case', 'magsafe', 'силикон'] },
  { key: 'charger', patterns: ['блок', 'адаптер', 'сзу', 'заряд', '20w', '35w'] },
  { key: 'cable', patterns: ['кабел', 'шнур', 'lightning', 'type-c', 'usb-c'] },
] as const;

const DEFAULT_QUICK_SERVICES: readonly QuickServicePreset[] = [
  { name: 'Поклейка стекла', price: 1000 },
  { name: 'Перенос данных', price: 1500 },
];

export interface CartCrossSellBarProps {
  cartItems: SaleLineItemForm[];
  catalogItems: CatalogItem[];
  onAddCatalogAccessory: (item: CatalogItem) => void;
  onAddQuickService: (service: QuickServicePreset) => void;
  quickServices?: readonly QuickServicePreset[];
}

type CrossSellChip =
  | {
      id: string;
      kind: 'accessory';
      label: string;
      price: number;
      inCartQty: number;
      catalogItem: CatalogItem;
    }
  | {
      id: string;
      kind: 'service';
      label: string;
      price: number;
      inCartQty: number;
      service: QuickServicePreset;
    };

function extractDeviceModelHints(cartItems: SaleLineItemForm[]): string[] {
  const hints = new Set<string>();
  const modelRegex =
    /\b(?:iphone|ipad|watch|galaxy|redmi|poco|pixel)?\s*(\d{2}\s*(?:pro\s*max|pro|plus|mini|ultra|fe|air|e)?)\b/gi;

  for (const line of cartItems) {
    if (!line.trackSerial && !/iphone|samsung|galaxy|ipad|xiaomi|pixel|macbook/i.test(line.name)) {
      continue;
    }
    const lower = line.name.toLowerCase();
    let match = modelRegex.exec(lower);
    while (match) {
      const cleaned = match[1].trim().replace(/\s+/g, ' ');
      if (cleaned.length >= 2) {
        hints.add(cleaned);
      }
      match = modelRegex.exec(lower);
    }
    modelRegex.lastIndex = 0;
  }

  return Array.from(hints);
}

function shortenAccessoryLabel(rawName: string): string {
  const trimmed = rawName.trim();
  if (trimmed.length <= 28) return trimmed;
  return `${trimmed.slice(0, 26).trimEnd()}…`;
}

export const CartCrossSellBar = memo(function CartCrossSellBar({
  cartItems,
  catalogItems,
  onAddCatalogAccessory,
  onAddQuickService,
  quickServices,
}: CartCrossSellBarProps) {
  const [collapsed, setCollapsed] = useState(false);

  const hasDeviceInCart = useMemo(
    () =>
      cartItems.some(
        (it) =>
          it.trackSerial ||
          /iphone|ipad|macbook|apple\s*watch|airpods|dyson|galaxy|xiaomi|pixel/i.test(it.name),
      ),
    [cartItems],
  );

  const chips = useMemo<CrossSellChip[]>(() => {
    if (cartItems.length === 0) return [];

    const inCartProductQty = new Map<string, number>();
    const inCartCustomServiceQty = new Map<string, number>();

    for (const line of cartItems) {
      const qty = Number(line.qty) || 0;
      if (qty <= 0) continue;
      if (!line.isCustom && line.kind === 'product' && line.productId) {
        inCartProductQty.set(line.productId, (inCartProductQty.get(line.productId) ?? 0) + qty);
      }
      if (line.kind === 'service') {
        const key = line.name.trim().toLowerCase();
        inCartCustomServiceQty.set(key, (inCartCustomServiceQty.get(key) ?? 0) + qty);
      }
    }

    const modelHints = extractDeviceModelHints(cartItems);

    const candidateAccessories: Array<{
      item: CatalogItem;
      bucket: string;
      score: number;
      inCartQty: number;
    }> = [];

    for (const item of catalogItems) {
      if (item.kind !== 'product' || item.trackSerial || item.units.length > 0 || item.price <= 0) {
        continue;
      }
      const inCart = inCartProductQty.get(item.productId ?? '') ?? 0;
      if (item.availableQty - inCart <= 0) continue;

      const haystack = `${item.name} ${item.categoryName} ${item.model}`.toLowerCase();
      let matchedBucket: string | null = null;
      for (const bucket of ACCESSORY_BUCKETS) {
        if (bucket.patterns.some((pat) => haystack.includes(pat))) {
          matchedBucket = bucket.key;
          break;
        }
      }

      if (!matchedBucket) continue;

      let score = Math.min(20, item.availableQty);
      if (modelHints.length > 0 && modelHints.some((hint) => haystack.includes(hint))) {
        score += 100;
      }
      if (inCart === 0) {
        score += 10;
      }

      candidateAccessories.push({
        item: bestItemRef(item),
        bucket: matchedBucket,
        score,
        inCartQty: inCart,
      });
    }

    candidateAccessories.sort((a, b) => b.score - a.score);

    const pickedAccessories: Array<{ item: CatalogItem; inCartQty: number }> = [];
    const usedIds = new Set<string>();

    // Сначала берём по 1 лучшему аксессуару из разных категорий (стекло, чехол, блок, кабель)
    for (const bucket of ACCESSORY_BUCKETS) {
      if (pickedAccessories.length >= 3) break;
      const bestInBucket = candidateAccessories.find(
        (c) => c.bucket === bucket.key && !usedIds.has(c.item.key),
      );
      if (bestInBucket) {
        usedIds.add(bestInBucket.item.key);
        pickedAccessories.push({
          item: bestInBucket.item,
          inCartQty: bestInBucket.inCartQty,
        });
      }
    }

    // Добираем до 3 реальных аксессуаров точки, если какие-то категории отсутствуют
    for (const cand of candidateAccessories) {
      if (pickedAccessories.length >= 3) break;
      if (usedIds.has(cand.item.key)) continue;
      usedIds.add(cand.item.key);
      pickedAccessories.push({
        item: cand.item,
        inCartQty: cand.inCartQty,
      });
    }

    if (pickedAccessories.length === 0 && !hasDeviceInCart) {
      return [];
    }

    const result: CrossSellChip[] = pickedAccessories.map(({ item, inCartQty }) => ({
      id: `acc-${item.key}`,
      kind: 'accessory',
      label: shortenAccessoryLabel(item.name),
      price: item.price,
      inCartQty,
      catalogItem: item,
    }));

    const activePresets =
      quickServices && quickServices.length > 0 ? quickServices : DEFAULT_QUICK_SERVICES;

    // Добавляем 1–2 быстрые услуги из закреплённых услуг справочника или дефолтных пресетов
    for (const preset of activePresets) {
      if (result.length >= 5) break;
      const presetKey = preset.name.toLowerCase();
      const catalogSvc =
        quickServices && quickServices.length > 0
          ? null
          : catalogItems.find(
              (c) =>
                c.kind === 'service' &&
                c.price >= 0 &&
                (c.name.toLowerCase().includes('поклейк') || c.name.toLowerCase().includes('наклейк')
                  ? presetKey.includes('поклейк')
                  : c.name.toLowerCase().includes(presetKey)),
            );
      const effectivePrice = catalogSvc ? catalogSvc.price : preset.price;
      const inCart = inCartCustomServiceQty.get(presetKey) ?? 0;

      result.push({
        id: `svc-${preset.name}`,
        kind: 'service',
        label: shortenAccessoryLabel(preset.name),
        price: effectivePrice,
        inCartQty: inCart,
        service: {
          name: preset.name,
          price: effectivePrice,
        },
      });
    }

    return result.slice(0, 5);
  }, [cartItems, catalogItems, hasDeviceInCart, quickServices]);

  if (cartItems.length === 0 || chips.length === 0) {
    return null;
  }

  return (
    <Box className="pos-cross-sell-bar">
      <Group justify="space-between" align="center" wrap="nowrap" gap={6} mb={collapsed ? 0 : 5}>
        <Group gap={5} wrap="nowrap" style={{ minWidth: 0 }}>
          <Sparkles size={13} color="#2563EB" />
          <Text size="11px" fw={700} c="dimmed" lineClamp={1}>
            {hasDeviceInCart ? 'К устройству (1 клик)' : 'Быстрые допродажи'}
          </Text>
        </Group>

        <ActionIcon
          type="button"
          variant="subtle"
          color="gray"
          size="xs"
          aria-label={collapsed ? 'Развернуть допродажи' : 'Свернуть допродажи'}
          onClick={() => setCollapsed((prev) => !prev)}
        >
          {collapsed ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </ActionIcon>
      </Group>

      {!collapsed && (
        <div className="pos-cross-sell-scroll">
          <Group gap={6} wrap="nowrap">
            {chips.map((chip) => {
              const isService = chip.kind === 'service';
              return (
                <Button
                  key={chip.id}
                  type="button"
                  size="compact-xs"
                  radius="xl"
                  variant="light"
                  color={isService ? 'grape' : 'blue'}
                  leftSection={isService ? <Wrench size={11} /> : <Plus size={11} />}
                  style={{ flexShrink: 0 }}
                  title={`${chip.kind === 'accessory' ? chip.catalogItem.name : chip.service.name} — ${formatMoney(chip.price)}`}
                  onClick={() => {
                    if (chip.kind === 'accessory') {
                      onAddCatalogAccessory(chip.catalogItem);
                    } else {
                      onAddQuickService(chip.service);
                    }
                  }}
                >
                  <Group gap={5} wrap="nowrap">
                    <Text component="span" size="11px" fw={600}>
                      {chip.label}
                    </Text>
                    <Text component="span" size="11px" fw={700} className="tabular-nums">
                      {formatMoney(chip.price)}
                    </Text>
                    {chip.inCartQty > 0 && (
                      <Badge
                        size="xs"
                        radius="xl"
                        variant="filled"
                        color={isService ? 'grape' : 'blue'}
                        className="tabular-nums"
                      >
                        ×{chip.inCartQty}
                      </Badge>
                    )}
                  </Group>
                </Button>
              );
            })}
          </Group>
        </div>
      )}
    </Box>
  );
});

function bestItemRef(item: CatalogItem): CatalogItem {
  return item;
}
