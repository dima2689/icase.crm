import { type HorizontalPillItem } from '../../core/ui';
import { canonicalCategoryMergeKey, normalizeCatalogCategoryLabel } from '../../utils/categoryLabel';
import { useEffect, useMemo, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import type { CatalogItem } from '../../api/types';
import { createCatalogFuse, searchCatalogEntriesWithHint } from '../../utils/search';
import { isPrimaryDeviceForCrossSell } from '../../features/pos/CrossSellChips';
import { type ServiceItem } from '../../services/servicesCatalog';

export type QuickFilterValue = 'all' | 'new' | 'used' | 'accessories' | 'services';

interface CatalogViewInput {
  stock: CatalogItem[] | undefined;
  localActiveServices: readonly ServiceItem[];
  canViewCostPrice: boolean;
  searchQuery: string;
  quickFilter: QuickFilterValue;
  selectedCategory: string;
  setSelectedCategory: (value: string) => void;
}

export function usePosCatalogView({
  stock, localActiveServices, canViewCostPrice, searchQuery, quickFilter, selectedCategory, setSelectedCategory,
}: CatalogViewInput) {
  const catalogItems = useMemo<CatalogItem[]>(() => {
    const base = stock ?? [];
    const localIds = new Set(localActiveServices.map((svc) => String(svc.id)));
    const localNames = new Set(
      localActiveServices.map((svc) => svc.name.trim().toLowerCase()),
    );
    const withoutOverriddenDbServices = base.filter(
      (it) =>
        it.kind !== 'service' ||
        (!localIds.has(String(it.serviceId ?? '')) &&
          !localNames.has(it.name.trim().toLowerCase())),
    );
    const localCatalogServices: CatalogItem[] = localActiveServices.map((svc: ServiceItem) => ({
      key: `local-service:${svc.id}`,
      kind: 'service',
      filterGroup: 'services',
      productId: null,
      serviceId: svc.id,
      name: svc.name,
      brand: '',
      model: svc.description || '',
      memory: '',
      color: '',
      sku: '',
      barcode: '',
      categoryId: '',
      parentCategoryId: '',
      categoryName: svc.category,
      conditionLabel: 'Услуга',
      rawCondition: 'Услуга',
      batteryHealth: null,
      trackSerial: false,
      availableQty: 999,
      price: svc.price,
      cost: canViewCostPrice ? (svc.costPrice ?? null) : null,
      units: [],
      imeis: [],
      imeisText: '',
    }));
    return [...withoutOverriddenDbServices, ...localCatalogServices];
  }, [stock, localActiveServices, canViewCostPrice]);
  const [debouncedSearchQuery] = useDebouncedValue(searchQuery, 150);
  const [instantSubmittedPosQuery, setInstantSubmittedPosQuery] = useState<string | null>(null);
  const effectiveCatalogSearchQuery =
    searchQuery === ''
      ? ''
      : instantSubmittedPosQuery !== null && instantSubmittedPosQuery === searchQuery
        ? instantSubmittedPosQuery
        : debouncedSearchQuery;
  const catalogFuse = useMemo(() => createCatalogFuse(catalogItems), [catalogItems]);

  const posCategoryModel = useMemo(() => {
    const groups: Array<{ primaryId: string; label: string }> = [];
    const primaryByKey = new Map<string, string>();
    const memberIdsByPrimary = new Map<string, Set<string>>();
    const primaryByMember = new Map<string, string>();
    const countsByPrimary = new Map<string, number>();
    let totalCount = 0;

    for (const it of catalogItems) {
      if (it.kind !== 'product') continue;
      const cid = String(it.categoryId ?? '').trim();
      const cname = normalizeCatalogCategoryLabel(it.categoryName);
      if (cid && cname) {
        const key = canonicalCategoryMergeKey(cname) || cid;
        let primaryId = primaryByKey.get(key);
        if (!primaryId) {
          primaryId = cid;
          primaryByKey.set(key, primaryId);
          memberIdsByPrimary.set(primaryId, new Set([cid]));
          groups.push({ primaryId, label: cname });
        } else {
          memberIdsByPrimary.get(primaryId)?.add(cid);
        }
        primaryByMember.set(cid, primaryId);
      }

      if (quickFilter !== 'all' && it.filterGroup !== quickFilter) continue;
      const units = Math.max(1, it.availableQty ?? 1);
      totalCount += units;
      if (cid) {
        const pId = primaryByMember.get(cid) ?? cid;
        countsByPrimary.set(pId, (countsByPrimary.get(pId) ?? 0) + units);
      }
    }

    const activePrimarySelection =
      selectedCategory === 'all'
        ? 'all'
        : (primaryByMember.get(selectedCategory) ?? selectedCategory);

    const pills: HorizontalPillItem[] = [
      { value: 'all', label: 'Все', count: totalCount },
      ...groups
        .map((g) => ({
          value: g.primaryId,
          label: g.label,
          count: countsByPrimary.get(g.primaryId) ?? 0,
        }))
        .filter((opt) => opt.count > 0 || opt.value === activePrimarySelection),
    ];

    return {
      options: pills,
      memberIdsByPrimary,
      primaryByMember,
    };
  }, [catalogItems, quickFilter, selectedCategory]);

  const posCategoryOptions = posCategoryModel.options;

  useEffect(() => {
    if (selectedCategory === 'all' || posCategoryOptions.length <= 1) return;
    const mappedPrimary = posCategoryModel.primaryByMember.get(selectedCategory);
    if (mappedPrimary && mappedPrimary !== selectedCategory) {
      setSelectedCategory(mappedPrimary);
      return;
    }
    if (!posCategoryOptions.some((opt) => opt.value === selectedCategory)) {
      setSelectedCategory('all');
    }
  }, [posCategoryModel.primaryByMember, posCategoryOptions, selectedCategory, setSelectedCategory]);

  const catalogSearchOutcome = useMemo(() => {
    const outcome = searchCatalogEntriesWithHint(catalogItems, catalogFuse, effectiveCatalogSearchQuery);
    const byTab =
      quickFilter === 'all'
        ? outcome.items
        : outcome.items.filter((item) => item.filterGroup === quickFilter);
    const activeCatSet =
      selectedCategory !== 'all'
        ? posCategoryModel.memberIdsByPrimary.get(selectedCategory) ?? null
        : null;
    const filtered =
      selectedCategory === 'all' || quickFilter === 'services'
        ? byTab
        : byTab.filter((item) => {
            const itemCid = String(item.categoryId ?? '');
            return activeCatSet ? activeCatSet.has(itemCid) : itemCid === String(selectedCategory);
          });
    return {
      items: filtered,
      correctedQuery: filtered.length > 0 ? outcome.correctedQuery : null,
    };
  }, [catalogItems, catalogFuse, effectiveCatalogSearchQuery, quickFilter, selectedCategory, posCategoryModel.memberIdsByPrimary]);

  const visibleCatalog = catalogSearchOutcome.items;
  const correctedSearchQuery = catalogSearchOutcome.correctedQuery;

  const crossSellCatalogPool = useMemo(
    () =>
      catalogItems.filter(
        (it) =>
          (it.kind === 'service' && it.price >= 0) ||
          (it.kind === 'product' &&
            it.availableQty > 0 &&
            it.price > 0 &&
            !isPrimaryDeviceForCrossSell({
              name: it.name,
              kind: it.kind,
              categoryName: it.categoryName,
            })),
      ),
    [catalogItems],
  );

  return {
    catalogItems, posCategoryOptions, visibleCatalog, correctedSearchQuery,
    effectiveCatalogSearchQuery, setInstantSubmittedPosQuery, crossSellCatalogPool,
  };
}
