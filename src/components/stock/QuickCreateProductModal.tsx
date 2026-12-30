import { useEffect, useMemo, useState } from 'react';
import { CreatableSelect, SafeModal } from '../../core/ui';
import { getVisibleDictionaryLabels, mergeBrandOptions, useModuleConfig } from '../../core/config';
import {
  Badge,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { Check, Globe, PackagePlus, Search, Sparkles } from 'lucide-react';
import { inferProductCatalogAttributes, useCreateCatalogCategory, useCreateProduct, useReceiveStock } from '../../api/stock';
import type {
  CategoryRecord,
  ReceivingTrackingType,
  StaffProfile,
  StockListResponse,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import {
  findMarketBenchmarkForReceiving,
  useMarketPricesQuery,
} from '../../services/marketPricesService';
import { ReceivingMarketPriceAdvisor } from '../../features/market/ReceivingMarketPriceAdvisor';
import {
  buildUniqueSelectOptions,
  inferReceivingPresetFromName,
} from '../../services/stock/tacDatabase';
import { useResponsive } from '../../hooks/useResponsive';
import {
  classifyScannedCode,
  isEsimEidBarcode,
  isValidImeiLuhn,
} from '../../utils/barcodeClassifier';
import { generateUuid } from '../../utils/format';
import { normalizeScannerCode } from '../../utils/scannerNormalizer';

interface QuickCreateProductModalProps {
  opened: boolean;
  initialName: string;
  initialCategoryId?: string | null;
  initialRetailPrice?: number;
  initialPurchasePrice?: number;
  initialTrackingType?: ReceivingTrackingType;
  defaultWarehouseId?: string | null;
  categories: CategoryRecord[];
  staff: StaffProfile;
  onClose: () => void;
  onCreated: (
    product: StockListResponse['products'][number],
    trackingType: ReceivingTrackingType,
  ) => void;
  onCreatedAndReceived?: (docNum: string, productName: string, qty: number) => void;
}

export function QuickCreateProductModal({
  opened,
  initialName,
  initialCategoryId = null,
  initialRetailPrice = 0,
  initialPurchasePrice = 0,
  initialTrackingType = 'imei',
  defaultWarehouseId = null,
  categories,
  staff,
  onClose,
  onCreated,
  onCreatedAndReceived,
}: QuickCreateProductModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;
  const canViewMarket = perms.canViewCostPrice || perms.canViewAnalytics;

  const { config: moduleConfig, addOption: addModuleOption } = useModuleConfig();
  const [name, setName] = useState(initialName);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [brand, setBrand] = useState<string>('');
  const [manualBrandTouched, setManualBrandTouched] = useState(false);
  const [localCategories, setLocalCategories] = useState<CategoryRecord[]>([]);
  const [trackingType, setTrackingType] = useState<ReceivingTrackingType>(initialTrackingType);
  const [manualTrackingTouched, setManualTrackingTouched] = useState(false);
  const [manualCategoryTouched, setManualCategoryTouched] = useState(false);
  const [autoHint, setAutoHint] = useState<string | null>(null);
  const [price, setPrice] = useState<number | string>(initialRetailPrice > 0 ? initialRetailPrice : '');
  const [costPrice, setCostPrice] = useState<number | string>(
    initialPurchasePrice > 0 ? initialPurchasePrice : '',
  );
  const [initialQty, setInitialQty] = useState<number | string>(1);
  const [barcode, setBarcode] = useState('');
  const [publishOnSite, setPublishOnSite] = useState(true);
  const [nameError, setNameError] = useState('');
  const [priceError, setPriceError] = useState('');

  const marketPricesQuery = useMarketPricesQuery(opened && canViewMarket);
  const marketBenchmark = useMemo(
    () =>
      canViewMarket
        ? findMarketBenchmarkForReceiving({
            modelName: name,
            marketItems: marketPricesQuery.data?.items ?? [],
          })
        : null,
    [canViewMarket, name, marketPricesQuery.data?.items],
  );

  const createProductMutation = useCreateProduct(staff);
  const createCategoryMutation = useCreateCatalogCategory();
  const receiveStockMutation = useReceiveStock(staff);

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
    if (opened) {
      const cleanInitName = initialName.trim();
      const inferred = inferReceivingPresetFromName(cleanInitName, categories);
      setName(initialName);
      setTrackingType(inferred?.trackingType ?? initialTrackingType);
      setManualTrackingTouched(false);
      const initParsed = inferProductCatalogAttributes(cleanInitName);
      setBrand(initParsed.brand || '');
      setManualBrandTouched(false);
      setManualCategoryTouched(false);
      setAutoHint(inferred?.reasonLabel ?? null);
      setPrice(initialRetailPrice > 0 ? initialRetailPrice : '');
      setCostPrice(initialPurchasePrice > 0 ? initialPurchasePrice : '');
      setInitialQty(1);
      setBarcode('');
      setNameError('');
      setPriceError('');

      const preferredCat =
        (initialCategoryId && categoryIdSet.has(String(initialCategoryId))
          ? String(initialCategoryId)
          : null) ||
        (inferred?.matchedCategoryId && categoryIdSet.has(String(inferred.matchedCategoryId))
          ? String(inferred.matchedCategoryId)
          : null);

      if (preferredCat) {
        setCategoryId(preferredCat);
      } else {
        setCategoryId(null);
      }
    }
  }, [
    opened,
    initialName,
    initialCategoryId,
    initialRetailPrice,
    initialPurchasePrice,
    initialTrackingType,
    categories,
    categoryOptions,
    categoryIdSet,
  ]);

  const handleNameChange = (nextVal: string) => {
    setName(nextVal);
    if (nameError) setNameError('');

    const parsedBrand = inferProductCatalogAttributes(nextVal).brand;
    if (!manualBrandTouched && parsedBrand) {
      setBrand(parsedBrand);
    }
    const inferred = inferReceivingPresetFromName(nextVal, mergedCategories);
    if (inferred) {
      setAutoHint(inferred.reasonLabel);
      if (!manualTrackingTouched) {
        setTrackingType(inferred.trackingType);
      }
      if (
        !manualCategoryTouched &&
        inferred.matchedCategoryId &&
        categoryIdSet.has(String(inferred.matchedCategoryId))
      ) {
        setCategoryId(String(inferred.matchedCategoryId));
      }
    } else {
      setAutoHint(null);
    }
  };

  const handleSubmit = async (receiveImmediately: boolean) => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Укажите название модели');
      return;
    }
    setNameError('');

    const numericPrice = typeof price === 'number' ? price : Number(price) || 0;
    const numericCost = typeof costPrice === 'number' ? costPrice : Number(costPrice) || 0;
    const numericQty = Math.max(1, Math.trunc(Number(initialQty) || 1));

    if (receiveImmediately && numericPrice <= 0) {
      setPriceError('Укажите розничную цену больше 0 ₽ для приёмки на склад');
      return;
    }
    setPriceError('');

    try {
      const created = await createProductMutation.mutateAsync({
        name: trimmed,
        categoryId: categoryId ? String(categoryId) : null,
        brand: brand.trim() || undefined,
        trackingType,
        barcode: barcode.trim() || undefined,
        price: numericPrice > 0 ? numericPrice : undefined,
      });

      if (receiveImmediately && defaultWarehouseId && trackingType === 'quantity') {
        const res = await receiveStockMutation.mutateAsync({
          requestId: generateUuid(),
          warehouseId: String(defaultWarehouseId),
          sourceKind: 'purchase',
          supplierId: null,
          comment: 'Быстрое создание и приёмка',
          uploadedPhotoPaths: [],
          lines: [
            {
              modelName: created.name,
              productId: created.id,
              categoryId: categoryId ? String(categoryId) : null,
              trackingType: 'quantity',
              serialOrImei: barcode.trim(),
              quantity: numericQty,
              imei: '',
              condition: 'new',
              batteryHealth: null,
              purchasePrice: showCost ? Math.max(0, numericCost) : 0,
              retailPrice: numericPrice,
              photoPaths: [],
            },
          ],
        });

        notifications.show({
          color: 'teal',
          title: `Принято на склад: ${created.name}`,
          message: `Док. №${res.docNum} · ${numericQty} шт. сразу доступны на складе и в кассе`,
        });

        onCreatedAndReceived?.(res.docNum, created.name, numericQty);
        onClose();
        return;
      }

      notifications.show({
        color: 'teal',
        title: 'Модель добавлена в каталог',
        message: `«${created.name}» выбрана — нажмите «Принять на склад», чтобы зачислить остаток`,
      });

      onCreated(created, trackingType);
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить товар',
        message: err instanceof Error ? err.message : 'Проверьте права доступа к каталогу',
      });
    }
  };

  const safeCategoryValue =
    categoryId && categoryIdSet.has(String(categoryId)) ? String(categoryId) : null;

  const canInstantReceive = Boolean(defaultWarehouseId) && trackingType === 'quantity';
  const isBusy = createProductMutation.isPending || receiveStockMutation.isPending;

  return (
    <SafeModal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="md"
      zIndex={450}
      title={
        <Group gap="xs">
          <PackagePlus size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Новая модель в каталог
          </Text>
        </Group>
      }
    >
      <Box className="crm-modal-form">
        <Stack gap="sm" className="crm-modal-body">
          <TextInput
            label="Название модели / товара"
            placeholder="Например: Наушники Samsung Buds4 Pro или iPhone 16 Pro 256GB"
            withAsterisk
            data-autofocus
            value={name}
            onChange={(e) => handleNameChange(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSubmit(canInstantReceive && (Number(price) || 0) > 0);
              }
            }}
            error={nameError}
          />

          {autoHint && (
            <Badge
              size="sm"
              variant="light"
              color="teal"
              leftSection={<Sparkles size={12} />}
              styles={{ root: { textTransform: 'none', alignSelf: 'flex-start' } }}
            >
              {autoHint}
            </Badge>
          )}

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
            <CreatableSelect
              label="Категория"
              aria-label="Категория"
              placeholder="Поиск или новая категория…"
              clearable
              withinPortal
              zIndex={1000}
              leftSection={<Search size={14} color="#64748B" />}
              value={safeCategoryValue}
              onChange={(val) => {
                setManualCategoryTouched(true);
                setCategoryId(val ? String(val) : null);
              }}
              onCreateOption={async (newCatName) => {
                try {
                  const created = await createCategoryMutation.mutateAsync({
                    name: newCatName,
                    isDevice: trackingType !== 'quantity',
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
              clearable
              withinPortal
              zIndex={1000}
              leftSection={<Search size={14} color="#64748B" />}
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

          <div>
            <Text size="sm" fw={500} mb={4}>
              Тип учёта
            </Text>
            <SegmentedControl
              fullWidth
              size="xs"
              color="blue"
              value={trackingType}
              onChange={(val) => {
                setManualTrackingTouched(true);
                setTrackingType(val as ReceivingTrackingType);
              }}
              data={[
                { label: 'По IMEI', value: 'imei' },
                { label: 'По S/N', value: 'serial' },
                { label: 'По кол-ву (шт.)', value: 'quantity' },
              ]}
            />
          </div>

          <SimpleGrid cols={{ base: 1, sm: showCost ? 2 : 1 }} spacing="xs">
            {showCost && (
              <NumberInput
                label="Закупка (₽, опц.)"
                placeholder="0"
                thousandSeparator=" "
                allowNegative={false}
                min={0}
                hideControls
                className="tabular-nums"
                value={costPrice}
                onChange={setCostPrice}
              />
            )}

            <NumberInput
              label="Розничная цена (₽)"
              placeholder="Например: 19 990"
              thousandSeparator=" "
              allowNegative={false}
              min={0}
              hideControls
              className="tabular-nums"
              value={price}
              onChange={(v) => {
                setPrice(v);
                if (priceError) setPriceError('');
              }}
              error={priceError}
            />
          </SimpleGrid>

          <ReceivingMarketPriceAdvisor
            benchmark={marketBenchmark}
            showCost={showCost}
            canViewMarket={canViewMarket}
            currentPurchasePrice={Number(costPrice) || 0}
            currentRetailPrice={Number(price) || 0}
            onApplyPurchasePrice={(priceVal) => setCostPrice(priceVal)}
            onApplyRetailPrice={(priceVal) => {
              setPrice(priceVal);
              if (priceError) setPriceError('');
            }}
          />

          {canInstantReceive && (
            <Paper
              p="xs"
              radius="md"
              style={{ backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0' }}
            >
              <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <Text size="xs" fw={700} c="#0F172A">
                    Количество для мгновенной приёмки
                  </Text>
                  <Text size="11px" c="dimmed">
                    Сразу зачислит товар на выбранный склад без второго шага
                  </Text>
                </Box>
                <NumberInput
                  size="xs"
                  w={96}
                  min={1}
                  allowNegative={false}
                  allowDecimal={false}
                  className="tabular-nums"
                  aria-label="Количество для приёмки"
                  value={initialQty}
                  onChange={setInitialQty}
                />
              </Group>
            </Paper>
          )}

          <TextInput
            label="Штрихкод EAN (опционально)"
            placeholder="Для быстрого сканирования коробки на кассе"
            value={barcode}
            onChange={(e) => {
              const raw = e.currentTarget.value;
              if (isEsimEidBarcode(raw)) {
                notifications.show({
                  color: 'orange',
                  title: 'Отсканирован EID (eSIM, 32 цифры)',
                  message: 'Отсканируйте общий штрихкод модели (EAN-13 / UPC-A), а не EID экземпляра',
                });
                setBarcode('');
                return;
              }
              const norm = normalizeScannerCode(raw);
              const classified = classifyScannedCode(norm);
              if (classified.type === 'imei' && isValidImeiLuhn(classified.value)) {
                notifications.show({
                  color: 'orange',
                  title: 'Это индивидуальный IMEI устройства',
                  message:
                    'В карточку модели сохраняется только общий штрихкод EAN/UPC или Part Number. IMEI сканируется при приёмке экземпляра.',
                });
                setBarcode('');
                return;
              }
              setBarcode(classified.type === 'mpn' ? classified.value : norm);
            }}
          />

          <Paper p="xs" radius="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}>
            <Group justify="space-between" align="center" wrap="nowrap">
              <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                <Globe size={16} color="#0F766E" style={{ flexShrink: 0 }} />
                <Box style={{ minWidth: 0 }}>
                  <Text size="xs" fw={700}>
                    Выгружать на витрину сайта icase52.ru
                  </Text>
                  <Text size="11px" c="dimmed">
                    Сразу отметит товар для синхронизации остатка и цены с сайтом
                  </Text>
                </Box>
              </Group>
              <Switch
                size="sm"
                color="teal"
                checked={publishOnSite}
                onChange={(e) => setPublishOnSite(e.currentTarget.checked)}
                aria-label="Выгружать на витрину сайта"
              />
            </Group>
          </Paper>
        </Stack>

        <Box className="crm-sticky-modal-footer">
          <Group justify="flex-end" grow={isMobile} gap="xs" wrap="wrap">
            <Button variant="default" className="crm-touch-btn" onClick={onClose}>
              Отмена
            </Button>
            <Button
              variant={canInstantReceive ? 'light' : 'filled'}
              color="blue"
              className="crm-touch-btn"
              loading={isBusy}
              onClick={() => void handleSubmit(false)}
            >
              Создать и выбрать
            </Button>
            {canInstantReceive && (
              <Button
                color="teal"
                className="crm-touch-btn"
                leftSection={<Check size={16} />}
                loading={isBusy}
                onClick={() => void handleSubmit(true)}
              >
                Создать и принять ({Math.max(1, Math.trunc(Number(initialQty) || 1))} шт.)
              </Button>
            )}
          </Group>
        </Box>
      </Box>
    </SafeModal>
  );
}
