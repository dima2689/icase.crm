import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CreatableSelect, SafeModal } from '../../core/ui';
import { getVisibleDictionaryLabels, mergeBrandOptions, useModuleConfig } from '../../core/config';
import {
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { PackagePlus, Search } from 'lucide-react';
import { inferProductCatalogAttributes, useCreateCatalogCategory, useCreateProduct } from '../../api/stock';
import type {
  CategoryRecord,
  ReceivingTrackingType,
  StaffProfile,
  StockListResponse,
} from '../../api/types';
import {
  buildUniqueSelectOptions,
  inferReceivingPresetFromName,
  isAccessoryOrSparePartName,
} from '../../services/stock/tacDatabase';
import { useResponsive } from '../../hooks/useResponsive';

export interface QuickCreateModelModalProps {
  opened: boolean;
  initialName: string;
  initialCategoryId?: string | null;
  initialBrand?: string | null;
  initialRetailPrice?: number;
  initialSerialEnabled?: boolean;
  categories: CategoryRecord[];
  staff: StaffProfile;
  onClose: () => void;
  onCreated: (
    product: StockListResponse['products'][number],
    trackingType: ReceivingTrackingType,
  ) => void;
}

function isDefaultSerializedDevice(
  modelName: string,
  categoryId: string | null,
  categories: CategoryRecord[],
  fallbackSerial = true,
): boolean {
  const cat = categoryId ? categories.find((c) => String(c.id) === String(categoryId)) : undefined;
  const combined = `${cat?.name ?? ''} ${modelName}`.toLowerCase();

  if (isAccessoryOrSparePartName(combined)) {
    return false;
  }

  if (
    cat?.isDevice ||
    /(?<![a-zа-яё0-9])(iphone|ipad|macbook|watch|смартфон|телефон|планшет|часы|ноутбук|samsung|galaxy|xiaomi|redmi|poco|pixel|dyson|playstation|ps5|xbox|airpods)(?![a-zа-яё0-9])/iu.test(
      combined,
    )
  ) {
    return true;
  }

  const inferred = inferReceivingPresetFromName(modelName, categories);
  if (inferred) {
    return inferred.trackingType !== 'quantity';
  }

  return fallbackSerial;
}

export function QuickCreateModelModal({
  opened,
  initialName,
  initialCategoryId = null,
  initialBrand = null,
  initialRetailPrice = 0,
  initialSerialEnabled = true,
  categories,
  staff,
  onClose,
  onCreated,
}: QuickCreateModelModalProps) {
  const { isMobile } = useResponsive();
  const queryClient = useQueryClient();
  const createProductMutation = useCreateProduct(staff);
  const createCategoryMutation = useCreateCatalogCategory();
  const { config: moduleConfig, addOption: addModuleOption } = useModuleConfig();
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [localCategories, setLocalCategories] = useState<CategoryRecord[]>([]);

  const [name, setName] = useState(initialName);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [brand, setBrand] = useState('');
  const [retailPrice, setRetailPrice] = useState<number | string>(
    initialRetailPrice > 0 ? initialRetailPrice : '',
  );
  const [trackSerial, setTrackSerial] = useState<boolean>(initialSerialEnabled);

  const [manualCategoryTouched, setManualCategoryTouched] = useState(false);
  const [manualBrandTouched, setManualBrandTouched] = useState(false);
  const [manualSerialTouched, setManualSerialTouched] = useState(false);
  const [nameError, setNameError] = useState('');

  const mergedCategories = useMemo(() => {
    const map = new Map<string, CategoryRecord>();
    for (const c of categories) map.set(String(c.id), c);
    for (const c of localCategories) map.set(String(c.id), c);
    return Array.from(map.values());
  }, [categories, localCategories]);

  const categoryOptions = useMemo(
    () => buildUniqueSelectOptions(mergedCategories, (c) => c.id, (c) => c.name),
    [mergedCategories],
  );

  const brandOptions = useMemo(
    () =>
      mergeBrandOptions(
        getVisibleDictionaryLabels(moduleConfig.stock.dictionaries.brands),
        getVisibleDictionaryLabels(moduleConfig.repairs.dictionaries.brands),
        brand ? [brand] : undefined,
      ),
    [moduleConfig.stock.dictionaries.brands, moduleConfig.repairs.dictionaries.brands, brand],
  );
  const categoryIdSet = useMemo(
    () => new Set(categoryOptions.map((o) => o.value)),
    [categoryOptions],
  );

  useEffect(() => {
    if (!opened) return;

    const cleanName = initialName.trim();
    const inferred = inferReceivingPresetFromName(cleanName, categories);
    const parsedAttrs = inferProductCatalogAttributes(cleanName);

    const resolvedCategory =
      (initialCategoryId && categoryIdSet.has(String(initialCategoryId))
        ? String(initialCategoryId)
        : null) ||
      (inferred?.matchedCategoryId && categoryIdSet.has(String(inferred.matchedCategoryId))
        ? String(inferred.matchedCategoryId)
        : null);

    const resolvedBrand = (initialBrand?.trim() || parsedAttrs.brand || '').trim();
    const resolvedSerial = isDefaultSerializedDevice(
      cleanName,
      resolvedCategory,
      categories,
      initialSerialEnabled,
    );

    setName(initialName);
    setCategoryId(resolvedCategory);
    setBrand(resolvedBrand);
    setRetailPrice(initialRetailPrice > 0 ? initialRetailPrice : '');
    setTrackSerial(resolvedSerial);
    setManualCategoryTouched(Boolean(initialCategoryId && categoryIdSet.has(String(initialCategoryId))));
    setManualBrandTouched(Boolean(initialBrand?.trim()));
    setManualSerialTouched(false);
    setNameError('');

    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [
    opened,
    initialName,
    initialCategoryId,
    initialBrand,
    initialRetailPrice,
    initialSerialEnabled,
    categories,
    categoryOptions,
    categoryIdSet,
  ]);

  const handleNameChange = (nextVal: string) => {
    setName(nextVal);
    if (nameError) setNameError('');

    const inferred = inferReceivingPresetFromName(nextVal, categories);
    const parsedAttrs = inferProductCatalogAttributes(nextVal);

    let effectiveCat = categoryId;
    if (
      !manualCategoryTouched &&
      inferred?.matchedCategoryId &&
      categoryIdSet.has(String(inferred.matchedCategoryId))
    ) {
      effectiveCat = String(inferred.matchedCategoryId);
      setCategoryId(effectiveCat);
    }

    if (!manualBrandTouched && parsedAttrs.brand) {
      setBrand(parsedAttrs.brand);
    }

    if (!manualSerialTouched) {
      setTrackSerial(isDefaultSerializedDevice(nextVal, effectiveCat, categories, true));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setNameError('Введите название модели (минимум 2 символа)');
      nameInputRef.current?.focus();
      return;
    }
    setNameError('');

    const numericPrice = typeof retailPrice === 'number' ? retailPrice : Number(retailPrice) || 0;
    const inferred = inferReceivingPresetFromName(trimmedName, categories);
    const resolvedTrackingType: ReceivingTrackingType = !trackSerial
      ? 'quantity'
      : inferred?.trackingType === 'serial'
        ? 'serial'
        : 'imei';

    try {
      const created = await createProductMutation.mutateAsync({
        name: trimmedName,
        categoryId: categoryId ? String(categoryId) : null,
        brand: brand.trim() || undefined,
        trackingType: resolvedTrackingType,
        price: numericPrice > 0 ? numericPrice : undefined,
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
        queryClient.invalidateQueries({ queryKey: ['stockList'] }),
        queryClient.invalidateQueries({ queryKey: ['posCatalog'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
      ]);

      notifications.show({
        color: 'teal',
        title: 'Каталог обновлён',
        message: `Модель «${created.name}» добавлена и выбрана`,
      });

      onCreated(
        {
          ...created,
          id: String(created.id),
          categoryId: created.categoryId ? String(created.categoryId) : '',
        },
        resolvedTrackingType,
      );
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось создать модель',
        message: err instanceof Error ? err.message : 'Проверьте права доступа к каталогу',
      });
    }
  };

  const safeCategoryValue =
    categoryId && categoryIdSet.has(String(categoryId)) ? String(categoryId) : null;

  return (
    <SafeModal
      opened={opened}
      onClose={onClose}
      size="sm"
      fullScreen={isMobile}
      centered
      withinPortal
      zIndex={480}
      radius="md"
      padding={isMobile ? 'sm' : 'md'}
      styles={{
        content: {
          width: '100%',
          maxHeight: isMobile ? '100dvh' : 'calc(100dvh - 24px)',
          overflowY: 'auto',
          overflowX: 'hidden',
          border: isMobile ? undefined : '1px solid #E2E8F0',
        },
      }}
      title={
        <Group gap={8} wrap="nowrap">
          <PackagePlus size={18} color="#2563EB" style={{ flexShrink: 0 }} />
          <Text fw={700} size="md" c="#0F172A">
            Создать модель
          </Text>
        </Group>
      }
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        noValidate
        data-testid="quick-create-model-form"
        style={{ display: 'flex', flexDirection: 'column', flex: 1 }}
      >
        <Stack gap="sm" style={{ flex: 1 }}>
          <TextInput
            ref={nameInputRef}
            data-autofocus
            data-testid="quick-create-model-name"
            label="Название модели"
            placeholder="Например: iPhone 17 Pro 256GB Natural Titanium"
            withAsterisk
            size="sm"
            value={name}
            onChange={(e) => handleNameChange(e.currentTarget.value)}
            error={nameError}
          />

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
            <CreatableSelect
              label="Категория"
              aria-label="Категория"
              placeholder="Поиск или новая категория…"
              size="sm"
              clearable
              withinPortal
              zIndex={1100}
              leftSection={<Search size={14} color="#64748B" />}
              data-testid="quick-create-model-category"
              value={safeCategoryValue}
              onChange={(val) => {
                const nextCat = val ? String(val) : null;
                setManualCategoryTouched(true);
                setCategoryId(nextCat);
                if (!manualSerialTouched) {
                  setTrackSerial(
                    isDefaultSerializedDevice(name, nextCat, mergedCategories, trackSerial),
                  );
                }
              }}
              onCreateOption={async (newCatName) => {
                try {
                  const created = await createCategoryMutation.mutateAsync({
                    name: newCatName,
                    isDevice: trackSerial,
                  });
                  setLocalCategories((prev) => [...prev, created]);
                  setManualCategoryTouched(true);
                  setCategoryId(String(created.id));
                  notifications.show({
                    color: 'teal',
                    title: 'Категория добавлена',
                    message: `Создана категория «${created.name}»`,
                  });
                  return String(created.id);
                } catch (err) {
                  notifications.show({
                    color: 'red',
                    title: 'Не удалось создать категорию',
                    message: err instanceof Error ? err.message : 'Проверьте доступ',
                  });
                  return null;
                }
              }}
              creatableLabel={(q) => `+ Добавить новую категорию «${q}»`}
              data={categoryOptions}
            />

            <CreatableSelect
              label="Бренд"
              aria-label="Бренд"
              placeholder="Поиск или новый бренд…"
              size="sm"
              clearable
              withinPortal
              zIndex={1100}
              leftSection={<Search size={14} color="#64748B" />}
              data-testid="quick-create-model-brand"
              value={brand || null}
              onChange={(val) => {
                setManualBrandTouched(true);
                setBrand(val ? String(val) : '');
              }}
              onCreateOption={(newBrand) => {
                addModuleOption('stock', 'brands', newBrand);
                addModuleOption('repairs', 'brands', newBrand);
                setManualBrandTouched(true);
                setBrand(newBrand);
              }}
              creatableLabel={(q) => `+ Добавить новый бренд «${q}»`}
              data={brandOptions}
            />
          </SimpleGrid>

          <NumberInput
            label="Базовая розничная цена (₽)"
            placeholder="0"
            size="sm"
            thousandSeparator=" "
            allowNegative={false}
            min={0}
            decimalScale={2}
            hideControls
            className="tabular-nums"
            data-testid="quick-create-model-price"
            value={retailPrice}
            onChange={setRetailPrice}
          />

          <Paper
            p="xs"
            radius="md"
            style={{
              backgroundColor: '#F8FAFC',
              border: '1px solid #E2E8F0',
            }}
          >
            <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
              <Box style={{ minWidth: 0, flex: 1 }}>
                <Text size="xs" fw={700} c="#0F172A">
                  Серийный товар (IMEI / S/N)
                </Text>
                <Text size="11px" c="dimmed">
                  Обязательный учёт каждого экземпляра по IMEI или серийному номеру
                </Text>
              </Box>
              <Switch
                size="sm"
                color="blue"
                data-testid="quick-create-model-serial-switch"
                checked={trackSerial}
                onChange={(e) => {
                  setManualSerialTouched(true);
                  setTrackSerial(e.currentTarget.checked);
                }}
                aria-label="Серийный товар (IMEI / S/N)"
              />
            </Group>
          </Paper>

          <Group
            justify="flex-end"
            gap="xs"
            wrap="nowrap"
            className="crm-sticky-modal-footer"
          >
            <Button
              type="button"
              variant="default"
              size="sm"
              className="crm-touch-btn"
              style={{ flex: isMobile ? 1 : undefined }}
              onClick={onClose}
            >
              Отмена
            </Button>
            <Button
              type="submit"
              color="blue"
              size="sm"
              className="crm-touch-btn"
              style={{ flex: isMobile ? 1 : undefined }}
              data-testid="quick-create-model-submit"
              loading={createProductMutation.isPending}
            >
              Создать модель
            </Button>
          </Group>
        </Stack>
      </form>
    </SafeModal>
  );
}
